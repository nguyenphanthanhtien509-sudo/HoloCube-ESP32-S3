#include <Arduino.h>
#include <LittleFS.h>
#include <LovyanGFX.hpp>
#include <algorithm>
#include <esp_heap_caps.h>
#include <esp_system.h>
#include <esp_timer.h>
#include <soc/spi_struct.h>
#include <vector>

#ifndef HOLOCUBE_LCD_SCLK
#define HOLOCUBE_LCD_SCLK 12
#define HOLOCUBE_LCD_MOSI 11
#define HOLOCUBE_LCD_RST 9
#define HOLOCUBE_LCD_DC 8
#define HOLOCUBE_LCD_CS 10
#define HOLOCUBE_LCD_BL 7
#define HOLOCUBE_LCD_WIDTH 240
#define HOLOCUBE_LCD_HEIGHT 320
#define HOLOCUBE_LCD_SPI_HZ 40000000
#endif

namespace {
constexpr uint16_t Size = 240;
constexpr size_t ReadBufferBytes = 4096;
constexpr size_t MaxJpegBytes = 128 * 1024;
constexpr float ThermalAbortC = 80.0f;

struct Frame { uint32_t offset; uint32_t size; };

class Screen : public lgfx::LGFX_Device {
 public:
  Screen() {
    auto bus = bus_.config();
    bus.spi_host = SPI2_HOST;
    bus.spi_mode = 0;
    bus.freq_write = HOLOCUBE_LCD_SPI_HZ;
    bus.freq_read = HOLOCUBE_LCD_SPI_HZ;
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
    panel.memory_width = panel.panel_width = Size;
    panel.memory_height = HOLOCUBE_LCD_HEIGHT;
    panel.panel_height = Size;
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
  }

 private:
  lgfx::Bus_SPI bus_;
  lgfx::Panel_ST7789 panel_;
  lgfx::Light_PWM light_;
};

class BufferedFile {
 public:
  bool open(const char* path) {
    close();
    file_ = LittleFS.open(path, "r");
    size_ = file_ ? file_.size() : 0;
    return static_cast<bool>(file_);
  }
  void close() { file_.close(); cursor_ = available_ = position_ = size_ = 0; }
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
  uint8_t buffer_[ReadBufferBytes] = {};
  size_t cursor_ = 0, available_ = 0;
  uint32_t position_ = 0, size_ = 0;
};

Screen screen;
BufferedFile input;
std::vector<Frame> frames;
uint8_t* jpeg = nullptr;

uint32_t readActualSpiHz();
char command[180] = {};
size_t commandLength = 0;

bool readFrame(BufferedFile& reader, uint8_t* data, size_t& bytes, bool copy) {
  const uint32_t start = reader.position();
  auto next = [&]() -> int {
    const int value = reader.byte();
    if (value >= 0 && copy) {
      const uint32_t offset = reader.position() - start - 1;
      if (offset >= MaxJpegBytes) return -1;
      data[offset] = static_cast<uint8_t>(value);
    }
    return value;
  };
  auto segment = [&](size_t length) {
    const uint32_t offset = reader.position() - start;
    if (offset + length > MaxJpegBytes) return false;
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

bool indexFile(const char* path, uint64_t& indexUs) {
  const uint64_t start = esp_timer_get_time();
  if (!input.open(path)) return false;
  frames.clear();
  while (input.position() < input.size()) {
    const uint32_t offset = input.position();
    size_t bytes = 0;
    if (!readFrame(input, nullptr, bytes, false)) return false;
    frames.push_back({offset, static_cast<uint32_t>(bytes)});
    if ((frames.size() & 15U) == 0) delay(1);
  }
  indexUs = esp_timer_get_time() - start;
  return !frames.empty() && input.position() == input.size();
}

bool loadFrame(const Frame& frame, size_t& bytes, uint64_t& readUs) {
  const uint64_t start = esp_timer_get_time();
  if (!input.seek(frame.offset) || !readFrame(input, jpeg, bytes, true) || bytes != frame.size) return false;
  readUs = esp_timer_get_time() - start;
  return true;
}

bool loadSequential(uint32_t target, size_t& bytes, uint64_t& readUs) {
  const uint64_t start = esp_timer_get_time();
  if (!input.seek(0)) return false;
  for (uint32_t i = 0; i <= target; ++i) {
    const bool copy = i == target;
    size_t currentBytes = 0;
    if (!readFrame(input, copy ? jpeg : nullptr, currentBytes, copy)) return false;
    if (copy) bytes = currentBytes;
  }
  readUs = esp_timer_get_time() - start;
  return true;
}

void printMemory(const char* prefix) {
  Serial.printf("%s sram_free=%u sram_min=%u sram_largest=%u psram_free=%u temp_c=%.1f reset=%d\n",
                prefix,
                unsigned(heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT)),
                unsigned(heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT)),
                unsigned(heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT)),
                unsigned(heap_caps_get_free_size(MALLOC_CAP_SPIRAM)),
                double(temperatureRead()), int(esp_reset_reason()));
}

void listMedia() {
  File root = LittleFS.open("/media");
  if (!root || !root.isDirectory()) { Serial.println("ERR no_media_dir"); return; }
  File file = root.openNextFile();
  while (file) {
    uint8_t sig[16] = {};
    const size_t saved = file.position();
    file.seek(0);
    const size_t n = file.read(sig, sizeof(sig));
    file.seek(saved);
    Serial.printf("FILE path=%s bytes=%u sig=", file.path(), unsigned(file.size()));
    for (size_t i = 0; i < n; ++i) Serial.printf("%02x", sig[i]);
    Serial.println();
    file = root.openNextFile();
  }
}

void dumpCatalog() {
  File file = LittleFS.open("/catalog.json", "r");
  if (!file) { Serial.println("ERR no_catalog"); return; }
  Serial.println("CATALOG_BEGIN");
  while (file.available()) {
    char buf[128];
    const size_t n = file.readBytes(buf, sizeof(buf) - 1);
    buf[n] = 0;
    Serial.print(buf);
  }
  Serial.println("\nCATALOG_END");
}

void runBench(const char* path, uint32_t count, bool indexed) {
  if (temperatureRead() >= ThermalAbortC) { Serial.println("ABORT thermal_guard"); return; }
  uint64_t indexUs = 0;
  if (!indexFile(path, indexUs)) { Serial.printf("ERR index_failed path=%s\n", path); return; }
  const uint32_t limit = std::min<uint32_t>(count ? count : frames.size(), frames.size());
  Serial.printf("INDEX path=%s frames=%u bytes=%u mode=%s index_ms=%.3f\n", path, unsigned(frames.size()),
                unsigned(input.size()), indexed ? "indexed" : "sequential", indexUs / 1000.0);
  std::vector<uint32_t> intervals;
  intervals.reserve(limit);
  uint64_t sumRead = 0, sumDraw = 0, sumWall = 0;
  uint64_t previous = 0;
  uint32_t shown = 0;
  const uint64_t startAll = esp_timer_get_time();
  for (uint32_t i = 0; i < limit; ++i) {
    const Frame frame = indexed ? frames[i % frames.size()] : frames[i % frames.size()];
    size_t bytes = 0;
    uint64_t readUs = 0;
    const bool loaded = indexed
        ? loadFrame(frame, bytes, readUs)
        : loadSequential(i % frames.size(), bytes, readUs);
    if (!loaded) { Serial.printf("ERR frame=%u load_failed\n", unsigned(i)); break; }
    const uint64_t drawStart = esp_timer_get_time();
    const bool ok = screen.drawJpg(jpeg, bytes, 0, 0, Size, Size);
    const uint64_t end = esp_timer_get_time();
    if (!ok) { Serial.printf("ERR frame=%u draw_failed\n", unsigned(i)); break; }
    const uint64_t drawUs = end - drawStart;
    const uint64_t wallUs = end - (previous ? previous : end);
    if (previous) intervals.push_back(static_cast<uint32_t>(wallUs));
    previous = end;
    sumRead += readUs;
    sumDraw += drawUs;
    sumWall += readUs + drawUs;
    ++shown;
    if ((i & 7U) == 7U) vTaskDelay(1);
    if ((i & 15U) == 15U && temperatureRead() >= ThermalAbortC) { Serial.println("ABORT thermal_guard_midrun"); break; }
  }
  const uint64_t totalUs = esp_timer_get_time() - startAll;
  if (!shown) return;
  std::sort(intervals.begin(), intervals.end());
  auto percentile = [&](unsigned p) -> double {
    if (intervals.empty()) return 0;
    const size_t index = std::min(intervals.size() - 1, (intervals.size() * p + 99) / 100 - 1);
    return intervals[index] / 1000.0;
  };
  const double meanRead = double(sumRead) / shown / 1000.0;
  const double meanDraw = double(sumDraw) / shown / 1000.0;
  const double fps = totalUs ? shown * 1000000.0 / totalUs : 0;
  Serial.printf("RESULT path=%s mode=%s frames=%u fps=%.2f read_mean_ms=%.3f draw_mean_ms=%.3f "
                "wall_work_mean_ms=%.3f interval_p50_ms=%.3f interval_p95_ms=%.3f interval_p99_ms=%.3f "
                "interval_max_ms=%.3f cpu_sync_busy_pct=%.1f spi_hz=%u\n",
                path, indexed ? "indexed" : "sequential", unsigned(shown), fps, meanRead, meanDraw,
                double(sumWall) / shown / 1000.0, percentile(50), percentile(95), percentile(99),
                intervals.empty() ? 0.0 : intervals.back() / 1000.0,
                totalUs ? 100.0 * (sumRead + sumDraw) / totalUs : 0.0,
                unsigned(readActualSpiHz()));
  printMemory("MEMORY");
}

void handle(char* line) {
  char* args[5] = {};
  int n = 0;
  for (char* p = strtok(line, " \t"); p && n < 5; p = strtok(nullptr, " \t")) args[n++] = p;
  if (!n) return;
  if (!strcmp(args[0], "list")) { listMedia(); return; }
  if (!strcmp(args[0], "catalog")) { dumpCatalog(); return; }
  if (!strcmp(args[0], "mem")) { printMemory("MEMORY"); return; }
  if (!strcmp(args[0], "bench") && n >= 2) {
    const uint32_t count = n >= 3 ? strtoul(args[2], nullptr, 10) : 60;
    const bool indexed = n < 4 || strcmp(args[3], "sequential");
    runBench(args[1], count, indexed);
    return;
  }
  Serial.println("COMMANDS list | catalog | mem | bench <path> [frames] [indexed|sequential]");
}

uint32_t readActualSpiHz() {
  const uint32_t apb = getApbFrequency();
  if (!apb || GPSPI2.clock.clk_equ_sysclk) return apb;
  const uint32_t pre = static_cast<uint32_t>(GPSPI2.clock.clkdiv_pre) + 1;
  const uint32_t cnt = static_cast<uint32_t>(GPSPI2.clock.clkcnt_n) + 1;
  return pre && cnt ? apb / (pre * cnt) : 0;
}
}

void setup() {
  Serial.begin(115200);
  delay(250);
  Serial.println("PLAYBACK_BENCH BOOT");
  jpeg = static_cast<uint8_t*>(heap_caps_malloc(MaxJpegBytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT));
  if (!jpeg) jpeg = static_cast<uint8_t*>(heap_caps_malloc(MaxJpegBytes, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT));
  if (!jpeg || !LittleFS.begin(false, "/assets", 10, "media")) {
    Serial.println("ERR init_failed");
    printMemory("MEMORY");
    return;
  }
  if (!screen.init()) { Serial.println("ERR lcd_init_failed"); return; }
  screen.setRotation(0);
  screen.setColorDepth(16);
  screen.setBrightness(0);
  screen.fillScreen(TFT_BLACK);
  screen.setBrightness(82 * 255 / 100);
  Serial.printf("READY spi_hz=%u jpeg_buf=%u\n", unsigned(readActualSpiHz()), unsigned(MaxJpegBytes));
  listMedia();
  printMemory("MEMORY");
}

void loop() {
  while (Serial.available()) {
    const int c = Serial.read();
    if (c == '\r') continue;
    if (c == '\n') { command[commandLength] = 0; handle(command); commandLength = 0; }
    else if (commandLength + 1 < sizeof(command)) command[commandLength++] = static_cast<char>(c);
  }
  delay(2);
}
