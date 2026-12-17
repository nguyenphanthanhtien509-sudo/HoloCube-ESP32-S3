#include <Arduino.h>
#include <JPEGDEC.h>
#include <LittleFS.h>
#include <LovyanGFX.hpp>
#include <algorithm>
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <esp_heap_caps.h>
#include <esp_system.h>
#include <esp_timer.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <freertos/task.h>
#include <soc/spi_struct.h>
#include <vector>

namespace {

constexpr uint16_t kSize = 240;
constexpr uint16_t kStripRows = 16;
constexpr size_t kStripBytes = kSize * kStripRows * sizeof(uint16_t);  // 7,680 B
constexpr size_t kFrameBytes = kSize * kSize * sizeof(uint16_t);       // 115,200 B
constexpr size_t kReadBufferBytes = 4096;
constexpr size_t kMaxJpegBytes = 128 * 1024;
constexpr float kThermalAbortC = 82.0f;

struct Frame {
  uint32_t offset;
  uint32_t size;
};

enum class DecodeMode { PingPongStrip, JpegUsesDma, FullFbSct, LegacyTJpgD };

class Screen : public lgfx::LGFX_Device {
 public:
  bool initScreen(uint32_t spiHz) {
    releaseBus();
    auto bus = bus_.config();
    bus.spi_host = SPI2_HOST;
    bus.spi_mode = 0;
    bus.freq_write = spiHz;
    bus.freq_read = 4000000;
    bus.spi_3wire = false;
    bus.use_lock = true;
    bus.dma_channel = SPI_DMA_CH_AUTO;
    bus.pin_sclk = HOLOCUBE_LCD_SCLK;
    bus.pin_mosi = HOLOCUBE_LCD_MOSI;
    bus.pin_miso = -1;
    bus.pin_dc = HOLOCUBE_LCD_DC;
    bus_.config(bus);
    panel_.setBus(&bus_);

    auto panel = panel_.config();
    panel.pin_cs = HOLOCUBE_LCD_CS;
    panel.pin_rst = HOLOCUBE_LCD_RST;
    panel.pin_busy = -1;
    panel.memory_width = panel.panel_width = kSize;
    panel.memory_height = HOLOCUBE_LCD_HEIGHT;
    panel.panel_height = kSize;
    panel.offset_x = panel.offset_rotation = 0;
    panel.offset_y = 0;
    panel.readable = false;
    panel.invert = true;
    panel.rgb_order = false;
    panel.bus_shared = false;
    panel_.config(panel);

    auto light = light_.config();
    light.pin_bl = HOLOCUBE_LCD_BL;
    light.invert = false;
    light.freq = 12000;
    light.pwm_channel = 0;
    light_.config(light);
    panel_.setLight(&light_);
    setPanel(&panel_);

    if (!init()) return false;
    setRotation(0);
    setColorDepth(16);
    setBrightness((82U * 255U) / 100U);
    inited_ = true;
    return true;
  }

  void setSpiClockSafe(uint32_t hz) {
    if (!inited_) return;
    waitDMA();
    while (GPSPI2.cmd.usr) {}
    bus_.setClock(hz);
    startWrite();
    endWrite();
  }

  void setGammaCurve(uint8_t gamset) {
    if (!inited_) return;
    waitDMA();
    startWrite();
    bus_.writeCommand(0x26, 8);
    bus_.writeData(gamset, 8);
    endWrite();
  }

 private:
  lgfx::Bus_SPI bus_;
  lgfx::Panel_ST7789 panel_;
  lgfx::Light_PWM light_;
  bool inited_ = false;
};

class BufferedFile {
 public:
  bool open(const char* path) {
    close();
    file_ = LittleFS.open(path, "r");
    size_ = file_ ? file_.size() : 0;
    return static_cast<bool>(file_);
  }
  void close() {
    file_.close();
    cursor_ = available_ = position_ = size_ = 0;
  }
  bool seek(uint32_t position) {
    if (!file_ || !file_.seek(position)) return false;
    cursor_ = available_ = 0;
    position_ = position;
    return true;
  }
  uint32_t position() const { return position_; }
  uint32_t size() const { return size_; }
  int byte() {
    if (cursor_ == available_ && !refill()) return -1;
    ++position_;
    return buffer_[cursor_++];
  }
  bool read(uint8_t* dst, size_t length) {
    while (length) {
      if (cursor_ == available_ && !refill()) return false;
      const size_t count = std::min(length, available_ - cursor_);
      memcpy(dst, buffer_ + cursor_, count);
      cursor_ += count;
      position_ += count;
      dst += count;
      length -= count;
    }
    return true;
  }
  bool skip(size_t length) {
    while (length) {
      if (cursor_ == available_ && !refill()) return false;
      const size_t count = std::min(length, available_ - cursor_);
      cursor_ += count;
      position_ += count;
      length -= count;
    }
    return true;
  }

 private:
  bool refill() {
    cursor_ = 0;
    available_ = file_.read(buffer_, sizeof(buffer_));
    return available_ != 0;
  }
  File file_;
  uint8_t buffer_[kReadBufferBytes] = {};
  size_t cursor_ = 0, available_ = 0;
  uint32_t position_ = 0, size_ = 0;
};

Screen gScreen;
BufferedFile gInput;
std::vector<Frame> gFrames;
String gLoadedPath;

JPEGDEC* gJpegDec = nullptr;                // Allocated in Internal DMA SRAM (~17.5 KB)
uint8_t* gJpegBuf[2] = {nullptr, nullptr};  // Double JPEG input buffers in PSRAM
uint16_t* gStripDma[2] = {nullptr, nullptr}; // Ping-pong 240x16 Internal DMA strips
uint16_t* gFullFbDma = nullptr;             // Optional 240x240 Internal DMA framebuffer

uint32_t gSpiReqHz = HOLOCUBE_LCD_SPI_HZ;  // Starts at 4 MHz
DecodeMode gActiveMode = DecodeMode::PingPongStrip;
int gStripActive = 0;
uint64_t gWaitAccumUs = 0;
uint32_t gStripPushCount = 0;
uint8_t gGreenGuard = 2;
size_t gLastUploadBytes = 0;

// Prefetch state on Core 0
TaskHandle_t gPrefetchTask = nullptr;
SemaphoreHandle_t gPrefetchReqSem = nullptr;
SemaphoreHandle_t gPrefetchDoneSem = nullptr;
volatile uint32_t gPrefetchTargetIdx = 0;
volatile uint8_t gPrefetchSlot = 0;
volatile size_t gPrefetchBytes = 0;
volatile uint64_t gPrefetchReadUs = 0;
volatile bool gPrefetchOk = false;

bool gLoopPlaying = false;
uint32_t gLoopFrameIdx = 0;
bool gLoopUsePrefetch = true;

char gCmd[192] = {};
size_t gCmdLen = 0;

uint32_t readActualSpiHz() {
  const uint32_t apb = getApbFrequency();
  if (!apb || GPSPI2.clock.clk_equ_sysclk) return apb;
  const uint32_t pre = static_cast<uint32_t>(GPSPI2.clock.clkdiv_pre) + 1U;
  const uint32_t cnt = static_cast<uint32_t>(GPSPI2.clock.clkcnt_n) + 1U;
  return (pre && cnt) ? (apb / (pre * cnt)) : 0;
}

const char* modeName(DecodeMode m) {
  switch (m) {
    case DecodeMode::PingPongStrip: return "pingpong";
    case DecodeMode::JpegUsesDma: return "jpegdma";
    case DecodeMode::FullFbSct: return "fullfb";
    case DecodeMode::LegacyTJpgD: return "tjpgd";
  }
  return "pingpong";
}

bool parseMode(const char* s, DecodeMode& out) {
  if (!s) return false;
  if (strcasecmp(s, "pingpong") == 0) out = DecodeMode::PingPongStrip;
  else if (strcasecmp(s, "jpegdma") == 0 || strcasecmp(s, "dma") == 0) out = DecodeMode::JpegUsesDma;
  else if (strcasecmp(s, "fullfb") == 0) out = DecodeMode::FullFbSct;
  else if (strcasecmp(s, "tjpgd") == 0) out = DecodeMode::LegacyTJpgD;
  else return false;
  return true;
}

bool readFrameJpeg(BufferedFile& reader, uint8_t* data, size_t& bytes, bool copy) {
  const uint32_t start = reader.position();
  auto next = [&]() -> int {
    const int value = reader.byte();
    if (value >= 0 && copy) {
      const uint32_t offset = reader.position() - start - 1;
      if (offset >= kMaxJpegBytes) return -1;
      data[offset] = static_cast<uint8_t>(value);
    }
    return value;
  };
  auto segment = [&](size_t length) {
    const uint32_t offset = reader.position() - start;
    if (offset + length > kMaxJpegBytes) return false;
    if (!copy) return reader.skip(length);
    return reader.read(data + offset, length);
  };
  if (next() != 0xff || next() != 0xd8) return false;
  bool entropy = false;
  bool scan = false;
  while (true) {
    const int markerPrefix = next();
    if (markerPrefix < 0) return false;
    if (markerPrefix != 0xff) {
      if (entropy) continue;
      return false;
    }
    int marker;
    do { marker = next(); } while (marker == 0xff);
    if (marker < 0) return false;
    if (entropy && (marker == 0 || (marker >= 0xd0 && marker <= 0xd7))) continue;
    if (marker == 0xd9) {
      bytes = reader.position() - start;
      return scan;
    }
    if (marker == 0 || marker == 1 || (marker >= 0xd0 && marker <= 0xd8)) return false;
    entropy = false;
    const int hi = next(), lo = next();
    if (hi < 0 || lo < 0 || (hi == 0 && lo < 2)) return false;
    const size_t length = (static_cast<size_t>(hi) << 8 | lo) - 2;
    if (marker == 0xda) scan = true, entropy = true;
    if (!segment(length)) return false;
  }
}

bool ensureIndexed(const char* path) {
  if (gLoadedPath == path && !gFrames.empty()) return true;
  const uint64_t t0 = esp_timer_get_time();
  if (!gInput.open(path)) return false;
  gFrames.clear();
  while (gInput.position() < gInput.size()) {
    const uint32_t off = gInput.position();
    size_t sz = 0;
    if (!readFrameJpeg(gInput, nullptr, sz, false)) {
      gInput.close();
      gLoadedPath = "";
      return false;
    }
    gFrames.push_back({off, static_cast<uint32_t>(sz)});
    if ((gFrames.size() & 15U) == 0) delay(1);
  }
  gLoadedPath = path;
  Serial.printf("INDEX path=%s frames=%u bytes=%u index_ms=%.3f\n", path,
                unsigned(gFrames.size()), unsigned(gInput.size()),
                (esp_timer_get_time() - t0) / 1000.0);
  return !gFrames.empty();
}

bool loadFrameSlot(uint32_t idx, uint8_t slot, size_t& bytes, uint64_t& readUs) {
  if (gFrames.empty() || !gJpegBuf[slot]) return false;
  const Frame& f = gFrames[idx % gFrames.size()];
  const uint64_t t0 = esp_timer_get_time();
  if (!gInput.seek(f.offset) || !readFrameJpeg(gInput, gJpegBuf[slot], bytes, true) || bytes != f.size) {
    return false;
  }
  readUs = esp_timer_get_time() - t0;
  return true;
}

void prefetchTaskFn(void*) {
  while (true) {
    if (xSemaphoreTake(gPrefetchReqSem, portMAX_DELAY) == pdTRUE) {
      size_t bytes = 0;
      uint64_t readUs = 0;
      const bool ok = loadFrameSlot(gPrefetchTargetIdx, gPrefetchSlot, bytes, readUs);
      gPrefetchBytes = bytes;
      gPrefetchReadUs = readUs;
      gPrefetchOk = ok;
      xSemaphoreGive(gPrefetchDoneSem);
    }
  }
}

// Callback Mode 1: Assemble complete 240x16 strip in Internal DMA Ping-Pong Buffer,
// then push full-width strip via LovyanGFX pushImageDMA while CPU decodes next strip!
int jpegDrawPingPongStrip(JPEGDRAW* pDraw) {
  if (!gStripDma[0] || !gStripDma[1]) return 0;
  if (pDraw->y >= kSize || pDraw->x >= kSize) return 1;
  const int w = std::min<int>(pDraw->iWidthUsed, kSize - pDraw->x);
  const int h = std::min<int>(pDraw->iHeight, kSize - pDraw->y);
  uint16_t* dstStrip = gStripDma[gStripActive];
  const uint16_t* src = pDraw->pPixels;

  if (pDraw->x == 0 && w == kSize && pDraw->iWidth == kSize) {
    const size_t n = static_cast<size_t>(kSize) * h;
    if (gGreenGuard == 0) {
      memcpy(dstStrip, src, n * sizeof(uint16_t));
    } else if (gGreenGuard == 1) {
      for (size_t i = 0; i < n; ++i) {
        uint16_t px = src[i];
        if (px == 0x2000 || px == 0x4000 || px == 0x6000 || px == 0x0008) px = 0;
        dstStrip[i] = px;
      }
    } else {
      for (size_t i = 0; i < n; ++i) {
        uint16_t px = src[i];
        if (px == 0x2000 || px == 0x0008) px = 0;
        else if (px == 0x4000) px = 0x4108;
        else if (px == 0x6000) px = 0x6108;
        dstStrip[i] = px;
      }
    }
  } else {
    for (int row = 0; row < h; ++row) {
      uint16_t* drow = dstStrip + static_cast<size_t>(row) * kSize + pDraw->x;
      const uint16_t* srow = src + static_cast<size_t>(row) * pDraw->iWidth;
      for (int col = 0; col < w; ++col) {
        uint16_t px = srow[col];
        if (gGreenGuard == 1 && (px == 0x2000 || px == 0x4000 || px == 0x6000 || px == 0x0008)) px = 0;
        else if (gGreenGuard == 2) {
          if (px == 0x2000 || px == 0x0008) px = 0;
          else if (px == 0x4000) px = 0x4108;
          else if (px == 0x6000) px = 0x6108;
        }
        drow[col] = px;
      }
    }
  }

  // Push once the strip row reaches right edge (240 px)
  if (pDraw->x + pDraw->iWidthUsed >= kSize) {
    const uint64_t w0 = esp_timer_get_time();
    gScreen.waitDMA();
    gWaitAccumUs += (esp_timer_get_time() - w0);
    gScreen.pushImageDMA(0, pDraw->y, kSize, h, reinterpret_cast<const lgfx::swap565_t*>(dstStrip));
    ++gStripPushCount;
    gStripActive ^= 1;
  }
  return 1;
}

// Callback Mode 2: Zero-copy directly from JPEGDEC internal DMA ping-pong buffer (JPEG_USES_DMA)
int jpegDrawDirectDma(JPEGDRAW* pDraw) {
  if (pDraw->y >= kSize || pDraw->x >= kSize) return 1;
  const uint64_t w0 = esp_timer_get_time();
  gScreen.waitDMA();
  gWaitAccumUs += (esp_timer_get_time() - w0);
  gScreen.pushImageDMA(pDraw->x, pDraw->y, pDraw->iWidthUsed, pDraw->iHeight,
                       reinterpret_cast<const lgfx::swap565_t*>(pDraw->pPixels));
  ++gStripPushCount;
  return 1;
}

bool decodeAndDisplayFrame(uint8_t slot, size_t jpegBytes, DecodeMode mode,
                           uint64_t& decodeTotalUs, uint64_t& waitDmaUs) {
  gWaitAccumUs = 0;
  gStripPushCount = 0;
  gStripActive = 0;
  const uint64_t t0 = esp_timer_get_time();

  if (mode == DecodeMode::LegacyTJpgD) {
    const bool ok = gScreen.drawJpg(gJpegBuf[slot], jpegBytes, 0, 0, kSize, kSize);
    decodeTotalUs = esp_timer_get_time() - t0;
    waitDmaUs = 0;
    return ok;
  }

  if (!gJpegDec) return false;
  if (mode == DecodeMode::FullFbSct) {
    if (!gFullFbDma) return false;
    if (!gJpegDec->openRAM(gJpegBuf[slot], static_cast<int>(jpegBytes), nullptr)) return false;
    gJpegDec->setPixelType(RGB565_BIG_ENDIAN);
    gJpegDec->setFramebuffer(gFullFbDma);
    const int ok = gJpegDec->decode(0, 0, 0);
    gJpegDec->close();
    if (!ok) return false;
    const uint64_t w0 = esp_timer_get_time();
    gScreen.startWrite();
    gScreen.pushImageDMA(0, 0, kSize, kSize, reinterpret_cast<const lgfx::swap565_t*>(gFullFbDma));
    gScreen.waitDMA();
    gScreen.endWrite();
    waitDmaUs = esp_timer_get_time() - w0;
    decodeTotalUs = esp_timer_get_time() - t0;
    gStripPushCount = 1;
    return true;
  }

  if (mode == DecodeMode::JpegUsesDma) {
    if (!gJpegDec->openRAM(gJpegBuf[slot], static_cast<int>(jpegBytes), jpegDrawDirectDma)) return false;
    gJpegDec->setPixelType(RGB565_BIG_ENDIAN);
    gJpegDec->setMaxOutputSize(3);  // 48x16 blocks -> exact divisor of 240 (5 chunks/row)
    gScreen.startWrite();
    const int ok = gJpegDec->decode(0, 0, JPEG_USES_DMA);
    const uint64_t w0 = esp_timer_get_time();
    gScreen.waitDMA();
    gWaitAccumUs += (esp_timer_get_time() - w0);
    gScreen.endWrite();
    gJpegDec->close();
    decodeTotalUs = esp_timer_get_time() - t0;
    waitDmaUs = gWaitAccumUs;
    return ok != 0;
  }

  // PingPongStrip (240x16 full-row ping-pong DMA strips)
  if (!gJpegDec->openRAM(gJpegBuf[slot], static_cast<int>(jpegBytes), jpegDrawPingPongStrip)) return false;
  gJpegDec->setPixelType(RGB565_BIG_ENDIAN);
  gJpegDec->setMaxOutputSize(8);  // Up to 128 px/callback -> 2 callbacks assemble full 240x16 row
  gScreen.startWrite();
  const int ok = gJpegDec->decode(0, 0, 0);
  const uint64_t w0 = esp_timer_get_time();
  gScreen.waitDMA();
  gWaitAccumUs += (esp_timer_get_time() - w0);
  gScreen.endWrite();
  gJpegDec->close();
  decodeTotalUs = esp_timer_get_time() - t0;
  waitDmaUs = gWaitAccumUs;
  return ok != 0;
}

void printStatus() {
  Serial.printf(
      "STATUS spi_req=%lu spi_reg=%lu mode=%s loop=%d prefetch=%d frames=%u temp_c=%.1f "
      "sram_free=%u sram_min=%u psram_free=%u reset=%d jpegdec_dma_ptr=%d strip0_dma=%d fb_dma=%d\n",
      static_cast<unsigned long>(gSpiReqHz), static_cast<unsigned long>(readActualSpiHz()),
      modeName(gActiveMode), gLoopPlaying ? 1 : 0, gLoopUsePrefetch ? 1 : 0,
      unsigned(gFrames.size()), double(temperatureRead()),
      unsigned(heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT)),
      unsigned(heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT)),
      unsigned(heap_caps_get_free_size(MALLOC_CAP_SPIRAM)),
      int(esp_reset_reason()),
      gJpegDec ? int(esp_ptr_dma_capable(gJpegDec)) : 0,
      gStripDma[0] ? int(esp_ptr_dma_capable(gStripDma[0])) : 0,
      gFullFbDma ? int(esp_ptr_dma_capable(gFullFbDma)) : 0);
}

void listMedia() {
  File root = LittleFS.open("/media");
  if (!root || !root.isDirectory()) {
    Serial.println("ERR no_media_dir");
    return;
  }
  File f = root.openNextFile();
  while (f) {
    uint8_t sig[12] = {};
    const size_t n = f.read(sig, sizeof(sig));
    Serial.printf("FILE path=%s bytes=%u sig=", f.path(), unsigned(f.size()));
    for (size_t i = 0; i < n; ++i) Serial.printf("%02x", sig[i]);
    Serial.println();
    f = root.openNextFile();
  }
}

void runPlay(const char* path, uint32_t count, DecodeMode mode, bool usePrefetch) {
  if (temperatureRead() >= kThermalAbortC) {
    Serial.printf("ABORT thermal temp_c=%.1f\n", double(temperatureRead()));
    return;
  }
  if (!ensureIndexed(path)) {
    Serial.printf("ERR index_failed path=%s\n", path);
    return;
  }
  if (count == 0) count = gFrames.size();

  uint64_t sumReadUs = 0, sumDecodeUs = 0, sumWaitUs = 0;
  uint64_t maxIntervalUs = 0, minIntervalUs = UINT64_MAX;
  std::vector<uint32_t> intervals;
  intervals.reserve(count);

  uint8_t curSlot = 0;
  size_t curBytes = 0;
  uint64_t firstReadUs = 0;
  if (!loadFrameSlot(0, curSlot, curBytes, firstReadUs)) {
    Serial.println("ERR first_frame_load");
    return;
  }
  sumReadUs += firstReadUs;

  const uint64_t tAll0 = esp_timer_get_time();
  uint64_t prevUs = 0;
  uint32_t shown = 0;

  for (uint32_t i = 0; i < count; ++i) {
    if (usePrefetch && i + 1 < count) {
      gPrefetchTargetIdx = (i + 1) % gFrames.size();
      gPrefetchSlot = curSlot ^ 1;
      xSemaphoreGive(gPrefetchReqSem);
    }

    uint64_t decUs = 0, waitUs = 0;
    if (!decodeAndDisplayFrame(curSlot, curBytes, mode, decUs, waitUs)) {
      Serial.printf("ERR decode_failed frame=%lu\n", static_cast<unsigned long>(i));
      if (usePrefetch && i + 1 < count) xSemaphoreTake(gPrefetchDoneSem, portMAX_DELAY);
      break;
    }
    sumDecodeUs += decUs;
    sumWaitUs += waitUs;

    if (usePrefetch && i + 1 < count) {
      xSemaphoreTake(gPrefetchDoneSem, portMAX_DELAY);
      if (!gPrefetchOk) {
        Serial.printf("ERR prefetch_failed frame=%lu\n", static_cast<unsigned long>(i + 1));
        break;
      }
      curSlot ^= 1;
      curBytes = gPrefetchBytes;
      sumReadUs += gPrefetchReadUs;
    } else if (i + 1 < count) {
      uint64_t rUs = 0;
      if (!loadFrameSlot(i + 1, curSlot, curBytes, rUs)) break;
      sumReadUs += rUs;
    }

    if ((i & 7U) == 7U) vTaskDelay(1);
    const uint64_t nowUs = esp_timer_get_time();
    if (prevUs) {
      const uint32_t dt = static_cast<uint32_t>(nowUs - prevUs);
      intervals.push_back(dt);
      minIntervalUs = std::min<uint64_t>(minIntervalUs, dt);
      maxIntervalUs = std::max<uint64_t>(maxIntervalUs, dt);
    }
    prevUs = nowUs;
    ++shown;
    if ((i & 15U) == 15U && temperatureRead() >= kThermalAbortC) {
      Serial.printf("WARN thermal_stop at frame=%lu temp_c=%.1f\n",
                    static_cast<unsigned long>(shown), double(temperatureRead()));
      break;
    }
  }

  const uint64_t totalUs = esp_timer_get_time() - tAll0;
  std::sort(intervals.begin(), intervals.end());
  const double p50 = intervals.empty() ? 0 : intervals[(intervals.size() * 50) / 100] / 1000.0;
  const double p95 = intervals.empty() ? 0 : intervals[(intervals.size() * 95) / 100] / 1000.0;
  const double fps = totalUs ? (shown * 1e6 / static_cast<double>(totalUs)) : 0.0;
  Serial.printf(
      "BENCH path=%s mode=%s prefetch=%d spi_reg=%lu frames=%lu fps=%.2f "
      "read_ms=%.3f decode_draw_ms=%.3f wait_dma_ms=%.3f p50_ms=%.3f p95_ms=%.3f max_ms=%.3f "
      "temp_c=%.1f sram_free=%u sram_min=%u reset=%d\n",
      path, modeName(mode), usePrefetch ? 1 : 0, static_cast<unsigned long>(readActualSpiHz()),
      static_cast<unsigned long>(shown), fps,
      shown ? (sumReadUs / 1000.0 / shown) : 0.0,
      shown ? (sumDecodeUs / 1000.0 / shown) : 0.0,
      shown ? (sumWaitUs / 1000.0 / shown) : 0.0,
      p50, p95, maxIntervalUs / 1000.0,
      double(temperatureRead()),
      unsigned(heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT)),
      unsigned(heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT)),
      int(esp_reset_reason()));
}

void printHelp() {
  Serial.println(
      "COMMANDS:\n"
      "  help | status | list\n"
      "  spi <hz>\n"
      "  frame <path> <idx> [pingpong|jpegdma|fullfb|tjpgd]\n"
      "  bench <path> <frames> [pingpong|jpegdma|fullfb|tjpgd] [prefetch:0|1]\n"
      "  loop <on|off> <path> [pingpong|jpegdma|fullfb|tjpgd] [prefetch:0|1]");
}

void handleLine(char* line) {
  char* tok[6] = {};
  int argc = 0;
  for (char* p = strtok(line, " \t"); p && argc < 6; p = strtok(nullptr, " \t")) tok[argc++] = p;
  if (!argc) return;

  if (!strcasecmp(tok[0], "help")) { printHelp(); return; }
  if (!strcasecmp(tok[0], "status")) { printStatus(); return; }
  if (!strcasecmp(tok[0], "list")) { listMedia(); return; }
  if (!strcasecmp(tok[0], "spi") && argc >= 2) {
    gLoopPlaying = false;
    gSpiReqHz = strtoul(tok[1], nullptr, 10);
    if (!gSpiReqHz) gSpiReqHz = 4000000U;
    gScreen.setSpiClockSafe(gSpiReqHz);
    printStatus();
    return;
  }
  if (!strcasecmp(tok[0], "mode") && argc >= 2) {
    gLoopPlaying = false;
    DecodeMode m = gActiveMode;
    if (!parseMode(tok[1], m)) { Serial.println("ERR bad_mode"); return; }
    gActiveMode = m;
    printStatus();
    return;
  }
  if (!strcasecmp(tok[0], "guard") && argc >= 2) {
    gGreenGuard = static_cast<uint8_t>(atoi(tok[1]));
    if (gLastUploadBytes > 0) {
      uint64_t decUs = 0, waitUs = 0;
      const bool ok = decodeAndDisplayFrame(0, gLastUploadBytes, gActiveMode, decUs, waitUs);
      Serial.printf("GUARD=%u repush ok=%d decode_draw_ms=%.3f\n", gGreenGuard, ok ? 1 : 0, decUs / 1000.0);
    } else {
      Serial.printf("GUARD=%u\n", gGreenGuard);
    }
    return;
  }
  if (!strcasecmp(tok[0], "gamma") && argc >= 2) {
    const uint8_t v = static_cast<uint8_t>(strtoul(tok[1], nullptr, 0));
    gScreen.setGammaCurve(v);
    Serial.printf("GAMSET=0x%02X\n", v);
    return;
  }
  if (!strcasecmp(tok[0], "dumpframe") && argc >= 3) {
    gLoopPlaying = false;
    if (!ensureIndexed(tok[1])) { Serial.println("ERR index_failed"); return; }
    const uint32_t idx = strtoul(tok[2], nullptr, 10);
    size_t bytes = 0;
    uint64_t rUs = 0;
    if (!loadFrameSlot(idx, 0, bytes, rUs)) { Serial.println("ERR read_failed"); return; }
    Serial.printf("DUMPFRAME %u\n", unsigned(bytes));
    Serial.flush();
    for (size_t off = 0; off < bytes; off += 256) {
      const size_t n = std::min<size_t>(256, bytes - off);
      Serial.write(gJpegBuf[0] + off, n);
      Serial.flush();
      delay(2);
    }
    Serial.println();
    return;
  }
  if (!strcasecmp(tok[0], "uploadjpeg") && argc >= 2) {
    gLoopPlaying = false;
    const size_t bytes = strtoul(tok[1], nullptr, 10);
    if (!bytes || bytes > kMaxJpegBytes || !gJpegBuf[0]) { Serial.println("ERR bad_size"); return; }
    Serial.println("READY");
    size_t got = 0;
    const uint32_t tStart = millis();
    while (got < bytes && (millis() - tStart) < 4000) {
      const int avail = Serial.available();
      if (avail > 0) {
        const size_t want = std::min<size_t>(static_cast<size_t>(avail), bytes - got);
        got += Serial.readBytes(reinterpret_cast<char*>(gJpegBuf[0] + got), want);
      } else {
        delay(1);
      }
    }
    if (got != bytes) { Serial.printf("ERR rx_incomplete got=%u\n", unsigned(got)); return; }
    gLastUploadBytes = bytes;
    uint64_t decUs = 0, waitUs = 0;
    const bool ok = decodeAndDisplayFrame(0, bytes, gActiveMode, decUs, waitUs);
    Serial.printf("UPLOADJPEG ok=%d bytes=%u mode=%s spi_reg=%lu decode_draw_ms=%.3f temp_c=%.1f\n",
                  ok ? 1 : 0, unsigned(bytes), modeName(gActiveMode),
                  static_cast<unsigned long>(readActualSpiHz()),
                  decUs / 1000.0, double(temperatureRead()));
    return;
  }
  if (!strcasecmp(tok[0], "uploadpng") && argc >= 2) {
    gLoopPlaying = false;
    const size_t bytes = strtoul(tok[1], nullptr, 10);
    if (!bytes || bytes > kMaxJpegBytes || !gJpegBuf[0]) { Serial.println("ERR bad_size"); return; }
    Serial.println("READY");
    size_t got = 0;
    const uint32_t tStart = millis();
    while (got < bytes && (millis() - tStart) < 4000) {
      const int avail = Serial.available();
      if (avail > 0) {
        const size_t want = std::min<size_t>(static_cast<size_t>(avail), bytes - got);
        got += Serial.readBytes(reinterpret_cast<char*>(gJpegBuf[0] + got), want);
      } else {
        delay(1);
      }
    }
    if (got != bytes) { Serial.printf("ERR rx_incomplete got=%u\n", unsigned(got)); return; }
    const uint64_t t0 = esp_timer_get_time();
    gScreen.fillScreen(TFT_BLACK);
    const bool ok = gScreen.drawPng(gJpegBuf[0], bytes, 0, 0, kSize, kSize);
    Serial.printf("UPLOADPNG ok=%d bytes=%u spi_reg=%lu ms=%.3f temp_c=%.1f\n",
                  ok ? 1 : 0, unsigned(bytes), static_cast<unsigned long>(readActualSpiHz()),
                  (esp_timer_get_time() - t0) / 1000.0, double(temperatureRead()));
    return;
  }
  if (!strcasecmp(tok[0], "frame") && argc >= 3) {
    gLoopPlaying = false;
    if (!ensureIndexed(tok[1])) { Serial.println("ERR index_failed"); return; }
    const uint32_t idx = strtoul(tok[2], nullptr, 10);
    DecodeMode m = gActiveMode;
    if (argc >= 4 && !parseMode(tok[3], m)) { Serial.println("ERR bad_mode"); return; }
    size_t bytes = 0;
    uint64_t rUs = 0, decUs = 0, waitUs = 0;
    if (!loadFrameSlot(idx, 0, bytes, rUs)) { Serial.println("ERR read_failed"); return; }
    const bool ok = decodeAndDisplayFrame(0, bytes, m, decUs, waitUs);
    Serial.printf("FRAME ok=%d path=%s idx=%lu mode=%s spi_reg=%lu jpeg_b=%u "
                  "read_ms=%.3f decode_draw_ms=%.3f wait_dma_ms=%.3f pushes=%lu temp_c=%.1f\n",
                  ok ? 1 : 0, tok[1], static_cast<unsigned long>(idx), modeName(m),
                  static_cast<unsigned long>(readActualSpiHz()), unsigned(bytes),
                  rUs / 1000.0, decUs / 1000.0, waitUs / 1000.0,
                  static_cast<unsigned long>(gStripPushCount), double(temperatureRead()));
    return;
  }
  if (!strcasecmp(tok[0], "bench") && argc >= 2) {
    gLoopPlaying = false;
    const uint32_t count = argc >= 3 ? strtoul(tok[2], nullptr, 10) : 60;
    DecodeMode m = gActiveMode;
    if (argc >= 4 && !parseMode(tok[3], m)) { Serial.println("ERR bad_mode"); return; }
    const bool pre = argc >= 5 ? (atoi(tok[4]) != 0) : true;
    runPlay(tok[1], count, m, pre);
    return;
  }
  if (!strcasecmp(tok[0], "loop") && argc >= 2) {
    if (!strcasecmp(tok[1], "off")) {
      gLoopPlaying = false;
      Serial.println("LOOP off");
      return;
    }
    if (!strcasecmp(tok[1], "on") && argc >= 3) {
      if (!ensureIndexed(tok[2])) { Serial.println("ERR index_failed"); return; }
      DecodeMode m = gActiveMode;
      if (argc >= 4 && !parseMode(tok[3], m)) { Serial.println("ERR bad_mode"); return; }
      gActiveMode = m;
      gLoopUsePrefetch = argc >= 5 ? (atoi(tok[4]) != 0) : true;
      gLoopFrameIdx = 0;
      gLoopPlaying = true;
      Serial.printf("LOOP on path=%s mode=%s prefetch=%d spi_reg=%lu\n",
                    tok[2], modeName(gActiveMode), gLoopUsePrefetch ? 1 : 0,
                    static_cast<unsigned long>(readActualSpiHz()));
      return;
    }
  }
  Serial.println("ERR unknown_cmd");
}

}  // namespace

void setup() {
  Serial.begin(115200);
  delay(250);
  Serial.println("JPEGDEC_BENCH BOOT");

  gJpegDec = static_cast<JPEGDEC*>(
      heap_caps_malloc(sizeof(JPEGDEC), MALLOC_CAP_INTERNAL | MALLOC_CAP_DMA));
  if (gJpegDec) new (gJpegDec) JPEGDEC();

  for (int i = 0; i < 2; ++i) {
    gJpegBuf[i] = static_cast<uint8_t*>(
        heap_caps_malloc(kMaxJpegBytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT));
    gStripDma[i] = static_cast<uint16_t*>(
        heap_caps_malloc(kStripBytes, MALLOC_CAP_INTERNAL | MALLOC_CAP_DMA));
  }
  gFullFbDma = static_cast<uint16_t*>(
      heap_caps_malloc(kFrameBytes, MALLOC_CAP_INTERNAL | MALLOC_CAP_DMA));

  if (!gJpegDec || !gJpegBuf[0] || !gJpegBuf[1] || !gStripDma[0] || !gStripDma[1] ||
      !LittleFS.begin(false, "/assets", 10, "media") || !gScreen.initScreen(gSpiReqHz)) {
    Serial.println("ERR boot_init_failed");
    return;
  }

  gPrefetchReqSem = xSemaphoreCreateBinary();
  gPrefetchDoneSem = xSemaphoreCreateBinary();
  xTaskCreatePinnedToCore(prefetchTaskFn, "jpg_prefetch", 4096, nullptr, 2, &gPrefetchTask, 0);

  gScreen.fillScreen(TFT_BLACK);
  listMedia();
  printStatus();
  printHelp();
}

void loop() {
  while (Serial.available()) {
    const int c = Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      gCmd[gCmdLen] = '\0';
      handleLine(gCmd);
      gCmdLen = 0;
    } else if (gCmdLen + 1 < sizeof(gCmd)) {
      gCmd[gCmdLen++] = static_cast<char>(c);
    }
  }

  if (gLoopPlaying && !gFrames.empty()) {
    if (temperatureRead() >= kThermalAbortC) {
      gLoopPlaying = false;
      Serial.printf("WARN loop_thermal_stop temp_c=%.1f\n", double(temperatureRead()));
    } else {
      size_t bytes = 0;
      uint64_t rUs = 0, decUs = 0, waitUs = 0;
      if (loadFrameSlot(gLoopFrameIdx, 0, bytes, rUs)) {
        decodeAndDisplayFrame(0, bytes, gActiveMode, decUs, waitUs);
      }
      gLoopFrameIdx = (gLoopFrameIdx + 1) % gFrames.size();
    }
  }

  delay(1);
}
