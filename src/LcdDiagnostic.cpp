#include "LcdDiagnostic.h"
#include "Playback.h"
#include "Thermal.h"
#include <algorithm>
#include <driver/ledc.h>
#include <esp_heap_caps.h>
#include <esp_system.h>
#include <esp_timer.h>
#include <WiFi.h>
#include <soc/soc_memory_types.h>

namespace holo {
namespace {
constexpr int StripRows = 16;
constexpr size_t StripPixels = FrameSize * StripRows;
constexpr unsigned FrameCount = 8;
constexpr uint16_t Bars[] = {0xf800, 0x07e0, 0x001f, 0xffff};
static_assert(FrameSize % StripRows == 0, "Strip height must divide frame height");
static_assert(sizeof(lgfx::swap565_t) == 2, "RGB565 must use two bytes per pixel");

struct DmaFree {
  void operator()(lgfx::swap565_t* pixels) const { heap_caps_free(pixels); }
};
using Strip = std::unique_ptr<lgfx::swap565_t[], DmaFree>;

Strip allocateStrip() {
  const size_t bytes = StripPixels * sizeof(lgfx::swap565_t);
  auto* p = static_cast<lgfx::swap565_t*>(heap_caps_malloc(bytes, MALLOC_CAP_INTERNAL | MALLOC_CAP_DMA));
  if (!p) return Strip();
  Strip strip(p);
  if (!esp_ptr_internal(p) || !esp_ptr_dma_capable(p) || (reinterpret_cast<uintptr_t>(p) & 3)) return Strip();
  std::uninitialized_fill_n(p, StripPixels, lgfx::swap565_t{});
  return strip;
}

void fillBars(lgfx::swap565_t* strip, unsigned shift) {
  // swap565_t stores the high byte first. Matching the panel write type
  // avoids a color conversion before the DMA transfer.
  for (size_t i = 0; i < StripPixels; ++i) {
    const size_t bar = (i % FrameSize) / (FrameSize / 4);
    strip[i] = __builtin_bswap16(Bars[(bar + shift) % 4]);
  }
}

bool argument(const char* input, const char* prefix, unsigned max, unsigned& result) {
  const size_t length = strlen(prefix);
  if (strncmp(input, prefix, length) != 0) return false;
  const char* p = input + length;
  unsigned value = 0;
  if (!*p) return false;
  for (; *p; ++p) {
    if (*p < '0' || *p > '9') return false;
    value = 10 * value + (*p - '0');
    if (value > max) return false;
  }
  result = value;
  return true;
}
}

LcdDiagnostic::State LcdDiagnostic::tick(bool playbackAwake, bool statusOwnsLcd) {
  const bool wasActive = active_;
  // Bound work and handle one complete command per loop.
  for (size_t i = 0; i < sizeof(input_) && Serial.available(); ++i) {
    const int c = Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      if (!overflow_ && inputLength_) {
        input_[inputLength_] = '\0';
        // Read-only telemetry and the opt-in thermal trip do not need the LCD.
        if (!statusOwnsLcd || strcmp(input_, "lcd metrics") == 0 || strcmp(input_, "thermal trip") == 0)
          command(input_, playbackAwake);
      } else if (overflow_) {
        Serial.println("LCD command too long");
      }
      inputLength_ = 0;
      overflow_ = false;
      break;
    }
    if (inputLength_ + 1 < sizeof(input_)) input_[inputLength_++] = c;
    else overflow_ = true;
  }
  return active_ ? State::Active : wasActive ? State::Released : State::Idle;
}

void LcdDiagnostic::command(const char* text, bool playbackAwake) {
#ifdef HOLOCUBE_THERMAL_SHUTDOWN_DIAG
  if (strcmp(text, "thermal trip") == 0) {
    Serial.println("THERMAL diagnostic trip requested; capture shutdown on UART0");
    thermalDiagnosticTrip();
    return;
  }
#endif
#ifdef HOLOCUBE_THERMAL_BENCH
  if (strncmp(text, "thermal ", 8) == 0) {
    const char* operation = text + 8;
    if (strcmp(operation, "off") == 0) thermalCommand_ = ThermalCommand::RadioOff;
    else if (strcmp(operation, "ap") == 0) thermalCommand_ = ThermalCommand::ApOnly;
    else if (strcmp(operation, "restore") == 0) thermalCommand_ = ThermalCommand::RestoreRadio;
    else if (strcmp(operation, "cpu 80") == 0) thermalCommand_ = ThermalCommand::Cpu80;
    else if (strcmp(operation, "cpu 160") == 0) thermalCommand_ = ThermalCommand::Cpu160;
    else if (strcmp(operation, "cpu 240") == 0) thermalCommand_ = ThermalCommand::Cpu240;
    else if (strcmp(operation, "status") == 0) thermalCommand_ = ThermalCommand::Status;
    else Serial.println("THERMAL: thermal off | ap | restore | cpu 80/160/240 | status");
    return;
  }
#endif
  if (strncmp(text, "lcd ", 4) != 0) return;
  if (strcmp(text, "lcd help") == 0) {
    Serial.println("LCD: lcd test | status | offset 0..80 | rotate 0..3 | order 0..1 | tone <vc> <vr> <gam> | tone reset");
    Serial.println("LCD: lcd metrics samples hardware telemetry without entering test mode");
    Serial.println("LCD: lcd brightness 0..100 | sleep | wake | bench | stop (prefix each with lcd)");
    return;
  }
  if (strcmp(text, "lcd tone reset") == 0) {
    screen_.applyColorCalibration(0x28, 0x10, 0);
    Serial.println("LCD tone reset: JLX240 default VCOMS=0x28 VRHS=0x10 gamma=0");
    return;
  }
  if (strncmp(text, "lcd tone ", 9) == 0) {
    unsigned vc = 0x28, vr = 0x10, gp = 0;
    if (sscanf(text + 9, "%x %x %u", &vc, &vr, &gp) == 3 && vc <= 0x3F && vr <= 0x27 && gp <= 2) {
      screen_.applyColorCalibration(static_cast<uint8_t>(vc), static_cast<uint8_t>(vr), static_cast<uint8_t>(gp));
      Serial.printf("LCD tone applied: VCOMS=0x%02X VRHS=0x%02X gamma=%u\n", vc, vr, gp);
    } else {
      Serial.println("LCD: usage lcd tone <vcom_hex 00..3F> <vrh_hex 00..27> <gamma 0..2>");
    }
    return;
  }
  if (strcmp(text, "lcd status") == 0) {
    status();
    return;
  }
  if (strcmp(text, "lcd metrics") == 0) {
    const auto sample = thermalSample();
    const uint32_t internal = MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT;
    Serial.printf("OPT01 uptime_ms=%lu temp_raw_c=%.1f cpu_mhz=%u spi_config_hz=%u "
                  "spi_reg_hz=%u flash_b=%u psram_total_b=%u sram_free_b=%u "
                  "sram_min_b=%u sram_largest_b=%u psram_free_b=%u reset=%d "
                  "wifi_mode=%u ap_enabled=%d ap_clients=%u lcd_awake=%d perf=%d "
                  "temp_valid=%d thermal_threshold_c=%.1f thermal_last=%s\n",
                  static_cast<unsigned long>(millis()), sample.valid ? sample.raw : NAN,
                  unsigned(ESP.getCpuFreqMHz()), unsigned(screen_.configuredSpiHz()),
                  unsigned(screen_.actualSpiHz()), unsigned(ESP.getFlashChipSize()),
                  unsigned(ESP.getPsramSize()), unsigned(heap_caps_get_free_size(internal)),
                  unsigned(heap_caps_get_minimum_free_size(internal)),
                  unsigned(heap_caps_get_largest_free_block(internal)),
                  unsigned(ESP.getFreePsram()), int(esp_reset_reason()),
                  unsigned(WiFi.getMode()), int(bool(WiFi.getMode() & WIFI_MODE_AP)),
                  unsigned(WiFi.softAPgetStationNum()),
                  int(active_ ? awake_ : playbackAwake),
                  HOLOCUBE_PERF_LOG, sample.valid, HOLOCUBE_THERMAL_SHUTDOWN_C,
                  thermalReasonName(thermalLastShutdown()));
    return;
  }
  if (strcmp(text, "lcd test") == 0 && !active_) {
    active_ = true;
    awake_ = true;
    offsetY_ = Screen::DefaultOffsetY;
    rotation_ = 0;
    rgbOrder_ = false;
    brightness_ = 75;
    if (!playbackAwake) screen_.wakePanel();
    drawChart();
    setBacklight(brightness_);
    status();
    return;
  }
  if (!active_) {
    Serial.println("LCD: run lcd test first");
    return;
  }
  if (strcmp(text, "lcd stop") == 0) {
    if (!awake_) screen_.wakePanel();
    screen_.setBrightness(0);
    screen_.fillScreen(TFT_BLACK);
    screen_.configureWindow(Screen::DefaultOffsetY, 0, false);
    active_ = false;
    Serial.println("LCD: playback restored");
    return;
  }
  if (strcmp(text, "lcd sleep") == 0) {
    if (awake_) screen_.sleepPanel();
    awake_ = false;
    Serial.println("LCD sleep command sent");
    status();
    return;
  }
  if (strcmp(text, "lcd wake") == 0) {
    if (!awake_) screen_.wakePanel();
    awake_ = true;
    drawChart();
    setBacklight(brightness_);
    Serial.println("LCD wake command sent; chart redrawn");
    return;
  }
  if (!awake_) {
    Serial.println("LCD: run lcd wake first");
    return;
  }
  unsigned value = 0;
  if (strcmp(text, "lcd test") == 0) {
    drawChart();
    status();
  } else if (strcmp(text, "lcd bench") == 0) {
    benchmark();
  } else if (argument(text, "lcd brightness ", 100, value)) {
    setBacklight(value);
  } else {
    if (argument(text, "lcd offset ", Screen::MemoryHeight - FrameSize, value)) offsetY_ = value;
    else if (argument(text, "lcd rotate ", 3, value)) rotation_ = value;
    else if (argument(text, "lcd order ", 1, value)) rgbOrder_ = value;
    else {
      Serial.println("LCD: invalid command; see lcd help");
      return;
    }
    screen_.fillScreen(TFT_BLACK);
    screen_.configureWindow(offsetY_, rotation_, rgbOrder_);
    drawChart();
    status();
  }
}

void LcdDiagnostic::status() const {
  Serial.printf("LCD active=%u visible=%dx%d RAM=%dx%d offsetY=%u rotation=%u rgbOrder=%u RGB565=%u\n",
    active_, screen_.width(), screen_.height(), HOLOCUBE_LCD_WIDTH, Screen::MemoryHeight,
    active_ ? offsetY_ : Screen::DefaultOffsetY, active_ ? rotation_ : 0,
    active_ && rgbOrder_, screen_.getColorDepth() == lgfx::rgb565_2Byte);
  Serial.printf("LCD pins SCLK=%d MOSI=%d RST=%d DC=%d CS=%d BL=%d SPI2=%lu Hz DMA=auto\n",
    HOLOCUBE_LCD_SCLK, HOLOCUBE_LCD_MOSI, HOLOCUBE_LCD_RST, HOLOCUBE_LCD_DC, HOLOCUBE_LCD_CS,
    HOLOCUBE_LCD_BL, static_cast<unsigned long>(HOLOCUBE_LCD_SPI_HZ));
  Serial.printf("LCD PWM register frequency=%lu Hz duty=%lu; sleep=%s\n",
    static_cast<unsigned long>(ledc_get_freq(LEDC_LOW_SPEED_MODE, LEDC_TIMER_0)),
    static_cast<unsigned long>(ledc_get_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_0)),
    active_ ? (awake_ ? "no" : "yes") : "playback");
}

void LcdDiagnostic::setBacklight(unsigned percent) {
  brightness_ = percent;
  screen_.setBrightness((percent * 255 + 50) / 100);
  // LEDC latches the new duty at a PWM cycle boundary.
  delayMicroseconds((2 * 1000000 + Screen::BacklightHz - 1) / Screen::BacklightHz);
  Serial.printf("LCD BL request=%u%% register duty=%lu\n", brightness_,
    static_cast<unsigned long>(ledc_get_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_0)));
}

void LcdDiagnostic::drawChart() {
  constexpr int last = FrameSize - 1;
  constexpr int middle = FrameSize / 2;
  screen_.startWrite();
  screen_.fillScreen(TFT_BLACK);
  screen_.drawRect(0, 0, FrameSize, FrameSize, TFT_WHITE);
  screen_.fillRect(0, 0, 14, 14, TFT_RED);
  screen_.fillRect(last - 13, 0, 14, 14, TFT_GREEN);
  screen_.fillRect(0, last - 13, 14, 14, TFT_YELLOW);
  screen_.fillRect(last - 13, last - 13, 14, 14, TFT_BLUE);
  screen_.drawFastHLine(middle - 20, middle, 41, TFT_WHITE);
  screen_.drawFastVLine(middle, middle - 20, 41, TFT_WHITE);
  screen_.drawPixel(middle, middle, TFT_MAGENTA);
  screen_.setTextSize(1);
  screen_.setTextColor(TFT_WHITE, TFT_BLACK);
  screen_.drawString("TOP  (0,0)", 19, 10);
  screen_.drawString("BR (239,239)", 145, 221);
  screen_.drawString("CENTER 120,120", 78, 148);
  screen_.drawString("R         G         B         W", 18, 183);
  char config[32];
  snprintf(config, sizeof(config), "Y=%u ROT=%u ORDER=%u", offsetY_, rotation_, rgbOrder_);
  screen_.drawString(config, 41, 43);
  auto strip = allocateStrip();
  if (strip) {
    fillBars(strip.get(), 0);
    screen_.pushImageDMA(0, 163, FrameSize, StripRows, strip.get());
    screen_.waitDMA();
    screen_.drawFastVLine(0, 163, StripRows, TFT_WHITE);
    screen_.drawFastVLine(last, 163, StripRows, TFT_WHITE);
  } else {
    Serial.println("LCD RGB565 DMA bars unavailable: internal DMA allocation failed");
  }
  screen_.endWrite();
  Serial.println("LCD chart: white border, TL red / TR green / BL yellow / BR blue, center cross");
}

void LcdDiagnostic::benchmark() {
  auto strip = allocateStrip();
  if (!strip) {
    Serial.println("LCD bench: internal DMA allocation failed");
    return;
  }
  const uint8_t* first = reinterpret_cast<const uint8_t*>(strip.get());
  fillBars(strip.get(), 0);
  Serial.printf("LCD DMA strip=%u bytes aligned internal DMA-capable; RGB565 first pixels=%02x%02x %02x%02x %02x%02x %02x%02x\n",
    unsigned(StripPixels * sizeof(lgfx::swap565_t)), first[0], first[1], first[120], first[121],
    first[240], first[241], first[360], first[361]);
  if (screen_.getColorDepth() != lgfx::rgb565_2Byte) {
    Serial.println("LCD bench stopped: RGB565 write mode unavailable");
    return;
  }
  bool dmaBusyObserved = false;
  int64_t totalUs = 0, minUs = INT64_MAX, maxUs = 0;
  const int64_t wallStart = esp_timer_get_time();
  for (unsigned frame = 0; frame < FrameCount; ++frame) {
    fillBars(strip.get(), frame % 4);
    const int64_t start = esp_timer_get_time();
    screen_.startWrite();
    for (int y = 0; y < FrameSize; y += StripRows) {
      screen_.pushImageDMA(0, y, FrameSize, StripRows, strip.get());
      dmaBusyObserved |= screen_.dmaBusy();
      screen_.waitDMA();
    }
    screen_.endWrite();
    const int64_t elapsed = esp_timer_get_time() - start;
    minUs = std::min(minUs, elapsed);
    maxUs = std::max(maxUs, elapsed);
    totalUs += elapsed;
    delay(1);
  }
  const int64_t wallUs = esp_timer_get_time() - wallStart;
  Serial.printf("LCD BENCH frames=%u bytes/frame=%u SPI transfer ms min=%.3f mean=%.3f max=%.3f transfer_fps=%.3f wall_fps=%.3f dma_busy_observed=%u\n",
    FrameCount, unsigned(FrameSize * FrameSize * sizeof(lgfx::swap565_t)),
    minUs / 1000.0, totalUs / (1000.0 * FrameCount), maxUs / 1000.0,
    FrameCount * 1000000.0 / totalUs, FrameCount * 1000000.0 / wallUs, dmaBusyObserved);
  strip.reset();
  drawChart();
}
}
