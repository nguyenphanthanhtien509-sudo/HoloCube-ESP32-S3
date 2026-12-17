#include <Arduino.h>
#include <Arduino_GFX_Library.h>
#include <LovyanGFX.hpp>
#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <driver/gpio.h>
#include <driver/spi_master.h>
#include <esp32-hal-ledc.h>
#include <esp_heap_caps.h>
#include <esp_lcd_panel_io.h>
#include <esp_lcd_panel_ops.h>
#include <esp_lcd_panel_vendor.h>
#include <driver/periph_ctrl.h>
#include <esp_system.h>
#include <esp_task_wdt.h>
#include <esp_timer.h>
#include <soc/gpio_periph.h>
#include <soc/gpio_struct.h>
#include <soc/periph_defs.h>
#include <soc/spi_reg.h>
#include <soc/spi_struct.h>

namespace {

constexpr uint16_t kSize = 240;
constexpr uint16_t kMemoryHeight = 320;
constexpr uint32_t kDefaultSpiHz = HOLOCUBE_LCD_SPI_HZ;  // 4000000
constexpr uint32_t kBacklightHz = 12000;
constexpr uint8_t kBacklightChannel = 0;
constexpr uint8_t kBacklightPercent = 82;
constexpr float kThermalAbortC = 86.0f;  // High safety cap; warns >= 78C

enum class DriverKind { Lgfx, EspLcd, Agfx };
enum class ClockMethod {
  MethodB_AllTarget,          // Init + cmds + pixels all at targetHz
  MethodA_4MInitThenTarget,   // Init at 4 MHz, then raise clock for cmds + pixels
  MethodC_Cmd4M_PixTarget,    // Init 4 MHz; cmds/params at 4 MHz, RGB565 DMA strips at targetHz
  MethodC1_WinOnce_PixTarget  // Init 4 MHz; 1 setWindow@4MHz/frame, all strips@targetHz
};
enum class PatternKind {
  Bars,
  Red,
  Green,
  Blue,
  White,
  Black,
  Gradient,
  Grid1px,
  Checker,
  BlackMotion,
  Anim,
  McuBurst  // Simulates drawJpg 16x16 MCU block non-DMA writes + frequent setWindow
};

class LgfxScreen : public lgfx::LGFX_Device {
 public:
  void configure(uint32_t spiHz, uint8_t spiMode, bool useExtResetDelay, bool syncReadHz) {
    releaseScreen();
    auto bus = bus_.config();
    bus.spi_host = SPI2_HOST;
    bus.spi_mode = spiMode;
    bus.freq_write = spiHz;
    bus.freq_read = syncReadHz ? spiHz : 4000000U;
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
    panel.memory_height = kMemoryHeight;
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
    light.freq = kBacklightHz;
    light.pwm_channel = kBacklightChannel;
    light_.config(light);
    panel_.setLight(&light_);
    setPanel(&panel_);
    extReset_ = useExtResetDelay;
  }

  bool beginScreen() {
    if (extReset_) {
      pinMode(HOLOCUBE_LCD_RST, OUTPUT);
      digitalWrite(HOLOCUBE_LCD_RST, HIGH);
      delay(10);
      digitalWrite(HOLOCUBE_LCD_RST, LOW);
      delay(20);
      digitalWrite(HOLOCUBE_LCD_RST, HIGH);
      delay(150);
      if (!init_without_reset()) return false;
      delay(150);
    } else {
      if (!init()) return false;
    }
    setRotation(0);
    setBrightness((kBacklightPercent * 255U) / 100U);
    inited_ = true;
    return true;
  }

  void setTargetClock(uint32_t hz) { bus_.setClock(hz); }

  uint32_t captureClockRegFor(uint32_t hz) {
    bus_.setClock(hz);
    startWrite();
    const uint32_t regVal = GPSPI2.clock.val;
    endWrite();
    return regVal;
  }

  void releaseScreen() {
    if (inited_) {
      waitDMA();
      releaseBus();
      inited_ = false;
    }
  }

  bool isInited() const { return inited_; }

 private:
  lgfx::Bus_SPI bus_;
  lgfx::Panel_ST7789 panel_;
  lgfx::Light_PWM light_;
  bool extReset_ = false;
  bool inited_ = false;
};

struct EspLcdState {
  esp_lcd_panel_io_handle_t io = nullptr;
  esp_lcd_panel_handle_t panel = nullptr;
  SemaphoreHandle_t doneSem = nullptr;
  bool spiBusActive = false;
};

static bool IRAM_ATTR onEspLcdColorDone(esp_lcd_panel_io_handle_t,
                                         esp_lcd_panel_io_event_data_t*,
                                         void* userCtx) {
  auto* sem = static_cast<SemaphoreHandle_t>(userCtx);
  BaseType_t woken = pdFALSE;
  if (sem) xSemaphoreGiveFromISR(sem, &woken);
  return woken == pdTRUE;
}

LgfxScreen gLgfx;
EspLcdState gEsp;
Arduino_ESP32SPI* gAgfxBus = nullptr;
Arduino_ST7789* gAgfx = nullptr;

DriverKind gDriver = DriverKind::Lgfx;
ClockMethod gMethod = ClockMethod::MethodB_AllTarget;
PatternKind gPattern = PatternKind::Bars;
uint32_t gReqHz = kDefaultSpiHz;
uint32_t gClockReg4M = 0;
uint32_t gClockRegTarget = 0;
uint8_t gSpiMode = 0;
bool gExtReset = false;
uint8_t gDriveCap = 2;  // 0..3 (2=20mA default, 3=40mA max)
uint8_t gDcDelayUs = 0;
bool gBacklightDc = false;
bool gSyncReadHz = false;
uint16_t gStripRows = 16;

uint16_t* gFramePsram = nullptr;
uint16_t* gDmaStrip = nullptr;
uint16_t gDmaStripRows = 0;

bool gLiveEnabled = false;
uint32_t gLiveFpsCap = 30;
uint32_t gLiveFrameIdx = 0;
uint64_t gNextLiveUs = 0;
bool gAsleep = false;

char gCmdBuf[192] = {};
size_t gCmdLen = 0;

inline uint16_t rgb565Be(uint8_t r, uint8_t g, uint8_t b) {
  uint16_t c = ((uint16_t)(r & 0xF8) << 8) | ((uint16_t)(g & 0xFC) << 3) | (b >> 3);
  return __builtin_bswap16(c);
}

inline void switchSpi2ClockReg(uint32_t clockVal) {
  while (GPSPI2.cmd.usr) {}
  GPSPI2.clock.val = clockVal;
  GPSPI2.cmd.update = 1;
  while (GPSPI2.cmd.update) {}
}

uint32_t readActualSpiHz() {
  const uint32_t apb = getApbFrequency();
  if (!apb) return 0;
  if (GPSPI2.clock.clk_equ_sysclk) return apb;
  const uint32_t pre = static_cast<uint32_t>(GPSPI2.clock.clkdiv_pre) + 1U;
  const uint32_t cnt = static_cast<uint32_t>(GPSPI2.clock.clkcnt_n) + 1U;
  return (pre && cnt) ? (apb / (pre * cnt)) : 0;
}

const char* driverName(DriverKind d) {
  switch (d) {
    case DriverKind::Lgfx: return "lgfx";
    case DriverKind::EspLcd: return "esplcd";
    case DriverKind::Agfx: return "agfx";
  }
  return "lgfx";
}

const char* methodName(ClockMethod m) {
  switch (m) {
    case ClockMethod::MethodB_AllTarget: return "B";
    case ClockMethod::MethodA_4MInitThenTarget: return "A";
    case ClockMethod::MethodC_Cmd4M_PixTarget: return "C";
    case ClockMethod::MethodC1_WinOnce_PixTarget: return "C1";
  }
  return "B";
}

const char* patternName(PatternKind p) {
  switch (p) {
    case PatternKind::Bars: return "bars";
    case PatternKind::Red: return "red";
    case PatternKind::Green: return "green";
    case PatternKind::Blue: return "blue";
    case PatternKind::White: return "white";
    case PatternKind::Black: return "black";
    case PatternKind::Gradient: return "gradient";
    case PatternKind::Grid1px: return "grid1px";
    case PatternKind::Checker: return "checker";
    case PatternKind::BlackMotion: return "blackmotion";
    case PatternKind::Anim: return "anim";
    case PatternKind::McuBurst: return "mcuburst";
  }
  return "bars";
}

bool parseDriver(const char* s, DriverKind& out) {
  if (!s) return false;
  if (strcasecmp(s, "lgfx") == 0) out = DriverKind::Lgfx;
  else if (strcasecmp(s, "esplcd") == 0) out = DriverKind::EspLcd;
  else if (strcasecmp(s, "agfx") == 0) out = DriverKind::Agfx;
  else return false;
  return true;
}

bool parseMethod(const char* s, ClockMethod& out) {
  if (!s) return false;
  if (strcasecmp(s, "B") == 0) out = ClockMethod::MethodB_AllTarget;
  else if (strcasecmp(s, "A") == 0) out = ClockMethod::MethodA_4MInitThenTarget;
  else if (strcasecmp(s, "C") == 0) out = ClockMethod::MethodC_Cmd4M_PixTarget;
  else if (strcasecmp(s, "C1") == 0) out = ClockMethod::MethodC1_WinOnce_PixTarget;
  else return false;
  return true;
}

bool parsePattern(const char* s, PatternKind& out) {
  if (!s) return false;
  if (strcasecmp(s, "bars") == 0) out = PatternKind::Bars;
  else if (strcasecmp(s, "red") == 0) out = PatternKind::Red;
  else if (strcasecmp(s, "green") == 0) out = PatternKind::Green;
  else if (strcasecmp(s, "blue") == 0) out = PatternKind::Blue;
  else if (strcasecmp(s, "white") == 0) out = PatternKind::White;
  else if (strcasecmp(s, "black") == 0) out = PatternKind::Black;
  else if (strcasecmp(s, "gradient") == 0) out = PatternKind::Gradient;
  else if (strcasecmp(s, "grid1px") == 0) out = PatternKind::Grid1px;
  else if (strcasecmp(s, "checker") == 0) out = PatternKind::Checker;
  else if (strcasecmp(s, "blackmotion") == 0) out = PatternKind::BlackMotion;
  else if (strcasecmp(s, "anim") == 0) out = PatternKind::Anim;
  else if (strcasecmp(s, "mcuburst") == 0) out = PatternKind::McuBurst;
  else return false;
  return true;
}

void applyPinDriveStrength(uint8_t capVal) {
  const gpio_drive_cap_t cap = static_cast<gpio_drive_cap_t>(std::min<uint8_t>(capVal, 3));
  gpio_set_drive_capability(static_cast<gpio_num_t>(HOLOCUBE_LCD_SCLK), cap);
  gpio_set_drive_capability(static_cast<gpio_num_t>(HOLOCUBE_LCD_MOSI), cap);
  gpio_set_drive_capability(static_cast<gpio_num_t>(HOLOCUBE_LCD_DC), cap);
  gpio_set_drive_capability(static_cast<gpio_num_t>(HOLOCUBE_LCD_CS), cap);
}

void applyBacklight(bool dcFull, uint8_t percent) {
  if (dcFull) {
    ledcDetachPin(HOLOCUBE_LCD_BL);
    pinMode(HOLOCUBE_LCD_BL, OUTPUT);
    digitalWrite(HOLOCUBE_LCD_BL, percent > 0 ? HIGH : LOW);
  } else {
    ledcSetup(kBacklightChannel, kBacklightHz, 8);
    ledcAttachPin(HOLOCUBE_LCD_BL, kBacklightChannel);
    ledcWrite(kBacklightChannel, (static_cast<uint32_t>(percent) * 255U) / 100U);
  }
}

void releaseEspLcd() {
  if (gEsp.panel) { esp_lcd_panel_del(gEsp.panel); gEsp.panel = nullptr; }
  if (gEsp.io) { esp_lcd_panel_io_del(gEsp.io); gEsp.io = nullptr; }
  if (gEsp.spiBusActive) { spi_bus_free(SPI2_HOST); gEsp.spiBusActive = false; }
  if (gEsp.doneSem) { vSemaphoreDelete(gEsp.doneSem); gEsp.doneSem = nullptr; }
}

void releaseAgfx() {
  if (gAgfx || gAgfxBus) {
    delete gAgfx;
    gAgfx = nullptr;
    delete gAgfxBus;
    gAgfxBus = nullptr;
    gpio_reset_pin(static_cast<gpio_num_t>(HOLOCUBE_LCD_SCLK));
    gpio_reset_pin(static_cast<gpio_num_t>(HOLOCUBE_LCD_MOSI));
    gpio_reset_pin(static_cast<gpio_num_t>(HOLOCUBE_LCD_CS));
    gpio_reset_pin(static_cast<gpio_num_t>(HOLOCUBE_LCD_DC));
    periph_module_reset(PERIPH_SPI2_MODULE);
  }
}

bool ensureDmaStrip(uint16_t rows) {
  if (rows == 0 || rows > kSize) rows = 16;
  if (gDmaStrip && gDmaStripRows == rows) return true;
  if (gDmaStrip) {
    heap_caps_free(gDmaStrip);
    gDmaStrip = nullptr;
    gDmaStripRows = 0;
  }
  const size_t bytes = static_cast<size_t>(kSize) * rows * sizeof(uint16_t);
  gDmaStrip = static_cast<uint16_t*>(heap_caps_malloc(bytes, MALLOC_CAP_INTERNAL | MALLOC_CAP_DMA));
  if (!gDmaStrip) return false;
  gDmaStripRows = rows;
  return true;
}

void generateFrame(PatternKind pat, uint32_t frameIdx) {
  if (!gFramePsram) return;
  if (pat == PatternKind::Red || pat == PatternKind::Green ||
      pat == PatternKind::Blue || pat == PatternKind::White ||
      pat == PatternKind::Black) {
    const uint16_t c =
        pat == PatternKind::Red   ? rgb565Be(255, 0, 0) :
        pat == PatternKind::Green ? rgb565Be(0, 255, 0) :
        pat == PatternKind::Blue  ? rgb565Be(0, 0, 255) :
        pat == PatternKind::White ? rgb565Be(255, 255, 255) :
                                    rgb565Be(0, 0, 0);
    std::fill_n(gFramePsram, kSize * kSize, c);
    return;
  }

  if (pat == PatternKind::Bars || pat == PatternKind::McuBurst) {
    static const uint16_t barColors[8] = {
        rgb565Be(255, 255, 255), rgb565Be(255, 255, 0),
        rgb565Be(0, 255, 255),   rgb565Be(0, 255, 0),
        rgb565Be(255, 0, 255),   rgb565Be(255, 0, 0),
        rgb565Be(0, 0, 255),     rgb565Be(0, 0, 0)
    };
    const uint16_t wCol = rgb565Be(255, 255, 255);
    const uint16_t dark = rgb565Be(0, 0, 0);
    for (int y = 0; y < kSize; ++y) {
      uint16_t* row = gFramePsram + y * kSize;
      for (int x = 0; x < kSize; ++x) {
        if (x == 0 || y == 0 || x == kSize - 1 || y == kSize - 1) row[x] = wCol;
        else if (y < 120) row[x] = barColors[(x * 8) / kSize];
        else if (y < 180) {
          const uint8_t v = static_cast<uint8_t>((x * 255) / (kSize - 1));
          row[x] = rgb565Be(v, v, v);
        } else if (x == 120 || y == 210) row[x] = rgb565Be(0, 255, 0);
        else if (x >= 16 && x < 76 && y >= 188 && y < 232) row[x] = ((x ^ y) & 1) ? wCol : dark;
        else if (x >= 164 && x < 224 && y >= 188 && y < 232)
          row[x] = (((x / 4) ^ (y / 4)) & 1) ? rgb565Be(255, 64, 64) : dark;
        else row[x] = dark;
      }
    }
    return;
  }

  if (pat == PatternKind::Gradient) {
    for (int y = 0; y < kSize; ++y) {
      uint16_t* row = gFramePsram + y * kSize;
      const uint8_t g = static_cast<uint8_t>((y * 255) / (kSize - 1));
      for (int x = 0; x < kSize; ++x) {
        const uint8_t r = static_cast<uint8_t>((x * 255) / (kSize - 1));
        const uint8_t b = static_cast<uint8_t>(((x + y) * 255) / (2 * (kSize - 1)));
        row[x] = rgb565Be(r, g, b);
      }
    }
    return;
  }

  if (pat == PatternKind::Grid1px) {
    const uint16_t black = rgb565Be(0, 0, 0);
    const uint16_t white = rgb565Be(255, 255, 255);
    const uint16_t cyan = rgb565Be(0, 255, 255);
    const uint16_t mag = rgb565Be(255, 0, 255);
    for (int y = 0; y < kSize; ++y) {
      uint16_t* row = gFramePsram + y * kSize;
      for (int x = 0; x < kSize; ++x) {
        if (x == 0 || y == 0 || x == kSize - 1 || y == kSize - 1) row[x] = white;
        else if (x == 120 || y == 120) row[x] = mag;
        else if ((x % 16) == 0 || (y % 16) == 0) row[x] = cyan;
        else if (x >= 88 && x < 152 && y >= 88 && y < 152) row[x] = ((x + y) & 1) ? white : black;
        else if (((x & 1) == 0) && (y < 48 || y >= 192)) row[x] = rgb565Be(96, 96, 96);
        else row[x] = black;
      }
    }
    return;
  }

  if (pat == PatternKind::Checker) {
    const uint16_t c1 = rgb565Be(255, 255, 255);
    const uint16_t c2 = rgb565Be(0, 0, 0);
    const uint16_t c3 = rgb565Be(0, 220, 255);
    for (int y = 0; y < kSize; ++y) {
      uint16_t* row = gFramePsram + y * kSize;
      for (int x = 0; x < kSize; ++x) {
        row[x] = (y < 120) ? (((x ^ y) & 1) ? c1 : c2)
                           : ((((x >> 3) ^ (y >> 3)) & 1) ? c3 : c2);
      }
    }
    return;
  }

  if (pat == PatternKind::BlackMotion) {
    const uint16_t black = rgb565Be(0, 0, 0);
    std::fill_n(gFramePsram, kSize * kSize, black);
    const float t = static_cast<float>(frameIdx) * 0.14f;
    const int cx = 120 + static_cast<int>(56.0f * cosf(t));
    const int cy = 120 + static_cast<int>(56.0f * sinf(t * 1.5f));
    const uint16_t ringCol = rgb565Be(0, 235, 255);
    const uint16_t coreCol = rgb565Be(255, 190, 40);
    const int y0 = std::max(0, cy - 34), y1 = std::min<int>(kSize - 1, cy + 34);
    const int x0 = std::max(0, cx - 34), x1 = std::min<int>(kSize - 1, cx + 34);
    for (int y = y0; y <= y1; ++y) {
      uint16_t* row = gFramePsram + y * kSize;
      const int dy = y - cy;
      for (int x = x0; x <= x1; ++x) {
        const int dx = x - cx;
        const int d2 = dx * dx + dy * dy;
        if (d2 <= 16 * 16) row[x] = coreCol;
        else if (d2 >= 26 * 26 && d2 <= 34 * 34) row[x] = ringCol;
      }
    }
    gFramePsram[0] = gFramePsram[kSize - 1] = rgb565Be(255, 255, 255);
    gFramePsram[(kSize - 1) * kSize] = gFramePsram[kSize * kSize - 1] = rgb565Be(255, 255, 255);
    return;
  }

  // Full-frame animation
  const uint8_t shift = static_cast<uint8_t>((frameIdx * 7U) & 0xFFU);
  for (int y = 0; y < kSize; ++y) {
    uint16_t* row = gFramePsram + y * kSize;
    const uint8_t gy = static_cast<uint8_t>((y * 2 + shift) & 0xFFU);
    for (int x = 0; x < kSize; ++x) {
      const uint8_t rx = static_cast<uint8_t>((x * 2 + shift) & 0xFFU);
      const uint8_t b = static_cast<uint8_t>(((x ^ y) + shift) & 0xFFU);
      row[x] = rgb565Be(rx, gy, b);
    }
  }
}

bool pushRectLgfx(uint16_t rx, uint16_t ry, uint16_t rw, uint16_t rh,
                  uint16_t stripRows, bool mcuBurst,
                  uint64_t& outCpuSubmitUs, uint64_t& outWaitUs, uint64_t& outTransferUs) {
  if (!gLgfx.isInited() || !ensureDmaStrip(stripRows) || !gFramePsram) return false;
  outCpuSubmitUs = 0;
  outWaitUs = 0;
  const uint64_t tStart = esp_timer_get_time();

  if (mcuBurst) {
    // Reproduce drawJpg MCU block non-DMA burst: 16x16 blocks with setWindow per block
    uint16_t block[256];
    gLgfx.startWrite();
    if (gMethod == ClockMethod::MethodC_Cmd4M_PixTarget) {
      switchSpi2ClockReg(gClockReg4M);
    }
    for (uint16_t y = ry; y < ry + rh; y += 16) {
      const uint16_t bh = std::min<uint16_t>(16, ry + rh - y);
      for (uint16_t x = rx; x < rx + rw; x += 16) {
        const uint16_t bw = std::min<uint16_t>(16, rx + rw - x);
        for (uint16_t r = 0; r < bh; ++r) {
          memcpy(block + r * bw, gFramePsram + (y + r) * kSize + x, bw * sizeof(uint16_t));
        }
        const uint64_t t0 = esp_timer_get_time();
        if (gMethod == ClockMethod::MethodC_Cmd4M_PixTarget) {
          switchSpi2ClockReg(gClockReg4M);
          if (gDcDelayUs) delayMicroseconds(gDcDelayUs);
          gLgfx.setAddrWindow(x, y, bw, bh);
          switchSpi2ClockReg(gClockRegTarget);
          if (gDcDelayUs) delayMicroseconds(gDcDelayUs);
          gLgfx.writePixels(reinterpret_cast<const lgfx::swap565_t*>(block), bw * bh);
          while (GPSPI2.cmd.usr) {}
          switchSpi2ClockReg(gClockReg4M);
        } else {
          if (gDcDelayUs) delayMicroseconds(gDcDelayUs);
          gLgfx.pushImage(x, y, bw, bh, reinterpret_cast<const lgfx::swap565_t*>(block));
        }
        outCpuSubmitUs += (esp_timer_get_time() - t0);
      }
    }
    while (GPSPI2.cmd.usr) {}
    if (gMethod == ClockMethod::MethodC_Cmd4M_PixTarget ||
        gMethod == ClockMethod::MethodC1_WinOnce_PixTarget) {
      switchSpi2ClockReg(gClockRegTarget);
    }
    gLgfx.endWrite();
    outTransferUs = esp_timer_get_time() - tStart;
    return true;
  }

  gLgfx.startWrite();
  if (gMethod == ClockMethod::MethodC1_WinOnce_PixTarget) {
    // 1x setWindow at 4 MHz per frame, then all DMA pixel strips at targetHz
    switchSpi2ClockReg(gClockReg4M);
    if (gDcDelayUs) delayMicroseconds(gDcDelayUs);
    gLgfx.setAddrWindow(rx, ry, rw, rh);
    if (gDcDelayUs) delayMicroseconds(gDcDelayUs);
    switchSpi2ClockReg(gClockRegTarget);
  }

  for (uint16_t y = ry; y < ry + rh; y += stripRows) {
    const uint16_t h = std::min<uint16_t>(stripRows, ry + rh - y);
    const size_t pxCount = static_cast<size_t>(rw) * h;

    const uint64_t tWait0 = esp_timer_get_time();
    gLgfx.waitDMA();
    if (gMethod == ClockMethod::MethodC_Cmd4M_PixTarget) {
      while (GPSPI2.cmd.usr) {}
    }
    const uint64_t tWait1 = esp_timer_get_time();
    outWaitUs += (tWait1 - tWait0);

    if (rw == kSize) {
      memcpy(gDmaStrip, gFramePsram + static_cast<size_t>(y) * kSize + rx, pxCount * sizeof(uint16_t));
    } else {
      for (uint16_t r = 0; r < h; ++r) {
        memcpy(gDmaStrip + static_cast<size_t>(r) * rw,
               gFramePsram + static_cast<size_t>(y + r) * kSize + rx,
               rw * sizeof(uint16_t));
      }
    }

    if (gMethod == ClockMethod::MethodC_Cmd4M_PixTarget) {
      switchSpi2ClockReg(gClockReg4M);
      if (gDcDelayUs) delayMicroseconds(gDcDelayUs);
      gLgfx.setAddrWindow(rx, y, rw, h);
      switchSpi2ClockReg(gClockRegTarget);
      if (gDcDelayUs) delayMicroseconds(gDcDelayUs);
      gLgfx.writePixelsDMA(reinterpret_cast<const lgfx::swap565_t*>(gDmaStrip), pxCount);
    } else if (gMethod == ClockMethod::MethodC1_WinOnce_PixTarget) {
      gLgfx.writePixelsDMA(reinterpret_cast<const lgfx::swap565_t*>(gDmaStrip), pxCount);
    } else {
      if (gDcDelayUs) delayMicroseconds(gDcDelayUs);
      gLgfx.pushImageDMA(rx, y, rw, h, reinterpret_cast<const lgfx::swap565_t*>(gDmaStrip));
    }
    outCpuSubmitUs += (esp_timer_get_time() - tWait1);
  }

  const uint64_t tFinal0 = esp_timer_get_time();
  gLgfx.waitDMA();
  while (GPSPI2.cmd.usr) {}
  outWaitUs += (esp_timer_get_time() - tFinal0);
  gLgfx.endWrite();
  outTransferUs = esp_timer_get_time() - tStart;
  return true;
}

bool pushRect(uint16_t rx, uint16_t ry, uint16_t rw, uint16_t rh, uint16_t stripRows,
              uint64_t& outCpuSubmitUs, uint64_t& outWaitUs, uint64_t& outTransferUs) {
  if (!ensureDmaStrip(stripRows) || !gFramePsram) return false;
  if (gDriver == DriverKind::Lgfx) {
    return pushRectLgfx(rx, ry, rw, rh, stripRows, gPattern == PatternKind::McuBurst,
                        outCpuSubmitUs, outWaitUs, outTransferUs);
  }

  outCpuSubmitUs = 0;
  outWaitUs = 0;

  if (gDriver == DriverKind::EspLcd) {
    if (!gEsp.panel || !gEsp.doneSem) return false;
    const uint64_t tStart = esp_timer_get_time();
    while (xSemaphoreTake(gEsp.doneSem, 0) == pdTRUE) {}
    for (uint16_t y = ry; y < ry + rh; y += stripRows) {
      const uint16_t h = std::min<uint16_t>(stripRows, ry + rh - y);
      const size_t pxCount = static_cast<size_t>(rw) * h;
      const uint64_t t0 = esp_timer_get_time();
      if (rw == kSize) {
        memcpy(gDmaStrip, gFramePsram + static_cast<size_t>(y) * kSize + rx, pxCount * sizeof(uint16_t));
      } else {
        for (uint16_t r = 0; r < h; ++r) {
          memcpy(gDmaStrip + static_cast<size_t>(r) * rw,
                 gFramePsram + static_cast<size_t>(y + r) * kSize + rx,
                 rw * sizeof(uint16_t));
        }
      }
      esp_lcd_panel_draw_bitmap(gEsp.panel, rx, y, rx + rw, y + h, gDmaStrip);
      const uint64_t tW = esp_timer_get_time();
      outCpuSubmitUs += (tW - t0);
      xSemaphoreTake(gEsp.doneSem, portMAX_DELAY);
      outWaitUs += (esp_timer_get_time() - tW);
    }
    outTransferUs = esp_timer_get_time() - tStart;
    return true;
  }

  // Arduino_GFX path
  if (!gAgfx || !gAgfxBus) return false;
  const uint64_t tStart = esp_timer_get_time();
  gAgfxBus->beginWrite();
  if (gMethod == ClockMethod::MethodC1_WinOnce_PixTarget) {
    switchSpi2ClockReg(gClockReg4M);
    gAgfx->writeAddrWindow(rx, ry, rw, rh);
    switchSpi2ClockReg(gClockRegTarget);
  }
  for (uint16_t y = ry; y < ry + rh; y += stripRows) {
    const uint16_t h = std::min<uint16_t>(stripRows, ry + rh - y);
    const size_t pxCount = static_cast<size_t>(rw) * h;
    const uint64_t t0 = esp_timer_get_time();
    if (rw == kSize) {
      memcpy(gDmaStrip, gFramePsram + static_cast<size_t>(y) * kSize + rx, pxCount * sizeof(uint16_t));
    } else {
      for (uint16_t r = 0; r < h; ++r) {
        memcpy(gDmaStrip + static_cast<size_t>(r) * rw,
               gFramePsram + static_cast<size_t>(y + r) * kSize + rx,
               rw * sizeof(uint16_t));
      }
    }
    if (gMethod == ClockMethod::MethodC_Cmd4M_PixTarget) {
      switchSpi2ClockReg(gClockReg4M);
      gAgfx->writeAddrWindow(rx, y, rw, h);
      switchSpi2ClockReg(gClockRegTarget);
    } else if (gMethod != ClockMethod::MethodC1_WinOnce_PixTarget) {
      gAgfx->writeAddrWindow(rx, y, rw, h);
    }
    gAgfxBus->writeBytes(reinterpret_cast<uint8_t*>(gDmaStrip), pxCount * sizeof(uint16_t));
    outCpuSubmitUs += (esp_timer_get_time() - t0);
  }
  gAgfxBus->endWrite();
  outTransferUs = esp_timer_get_time() - tStart;
  return true;
}

bool initDisplay(DriverKind drv, ClockMethod method, uint32_t targetHz,
                 uint8_t spiMode, bool extReset, uint8_t driveCap) {
  gLgfx.releaseScreen();
  releaseEspLcd();
  releaseAgfx();

  gDriver = drv;
  gMethod = method;
  gReqHz = targetHz;
  gSpiMode = spiMode;
  gExtReset = extReset;
  gDriveCap = std::min<uint8_t>(driveCap, 3);
  gAsleep = false;

  if (drv == DriverKind::Lgfx) {
    const uint32_t initHz = (method == ClockMethod::MethodB_AllTarget) ? targetHz : 4000000U;
    gLgfx.configure(initHz, spiMode, extReset, gSyncReadHz);
    if (!gLgfx.beginScreen()) {
      Serial.println("ERR lgfx_init_failed");
      return false;
    }
    gClockReg4M = gLgfx.captureClockRegFor(4000000U);
    gClockRegTarget = gLgfx.captureClockRegFor(targetHz);
    if (method == ClockMethod::MethodB_AllTarget) {
      gLgfx.setTargetClock(targetHz);
    } else if (method == ClockMethod::MethodA_4MInitThenTarget) {
      gLgfx.setTargetClock(targetHz);
    } else {
      gLgfx.setTargetClock(targetHz);
    }
    gLgfx.startWrite();
    gLgfx.endWrite();
    applyPinDriveStrength(gDriveCap);
    applyBacklight(gBacklightDc, kBacklightPercent);
    return true;
  }

  if (drv == DriverKind::EspLcd) {
    gEsp.doneSem = xSemaphoreCreateBinary();
    spi_bus_config_t buscfg = {};
    buscfg.sclk_io_num = HOLOCUBE_LCD_SCLK;
    buscfg.mosi_io_num = HOLOCUBE_LCD_MOSI;
    buscfg.miso_io_num = -1;
    buscfg.quadwp_io_num = -1;
    buscfg.quadhd_io_num = -1;
    buscfg.max_transfer_sz = kSize * 64 * sizeof(uint16_t);
    if (spi_bus_initialize(SPI2_HOST, &buscfg, SPI_DMA_CH_AUTO) != ESP_OK) {
      Serial.println("ERR esplcd_bus_init_failed");
      releaseEspLcd();
      return false;
    }
    gEsp.spiBusActive = true;

    esp_lcd_panel_io_spi_config_t iocfg = {};
    iocfg.dc_gpio_num = HOLOCUBE_LCD_DC;
    iocfg.cs_gpio_num = HOLOCUBE_LCD_CS;
    iocfg.pclk_hz = targetHz;
    iocfg.lcd_cmd_bits = 8;
    iocfg.lcd_param_bits = 8;
    iocfg.spi_mode = spiMode;
    iocfg.trans_queue_depth = 4;
    iocfg.on_color_trans_done = onEspLcdColorDone;
    iocfg.user_ctx = gEsp.doneSem;
    if (esp_lcd_new_panel_io_spi((esp_lcd_spi_bus_handle_t)SPI2_HOST, &iocfg, &gEsp.io) != ESP_OK) {
      Serial.println("ERR esplcd_io_failed");
      releaseEspLcd();
      return false;
    }

    esp_lcd_panel_dev_config_t pcfg = {};
    pcfg.reset_gpio_num = HOLOCUBE_LCD_RST;
    pcfg.color_space = ESP_LCD_COLOR_SPACE_RGB;
    pcfg.bits_per_pixel = 16;
    if (esp_lcd_new_panel_st7789(gEsp.io, &pcfg, &gEsp.panel) != ESP_OK) {
      Serial.println("ERR esplcd_panel_failed");
      releaseEspLcd();
      return false;
    }
    esp_lcd_panel_reset(gEsp.panel);
    if (extReset) delay(150);
    esp_lcd_panel_init(gEsp.panel);
    esp_lcd_panel_invert_color(gEsp.panel, true);
    esp_lcd_panel_set_gap(gEsp.panel, 0, 0);
    esp_lcd_panel_disp_off(gEsp.panel, false);
    applyPinDriveStrength(gDriveCap);
    applyBacklight(gBacklightDc, kBacklightPercent);
    return true;
  }

  // Arduino_GFX
  const uint32_t initHz = (method == ClockMethod::MethodB_AllTarget) ? targetHz : 4000000U;
  gAgfxBus = new Arduino_ESP32SPI(HOLOCUBE_LCD_DC, HOLOCUBE_LCD_CS, HOLOCUBE_LCD_SCLK,
                                  HOLOCUBE_LCD_MOSI, GFX_NOT_DEFINED, FSPI, true);
  gAgfx = new Arduino_ST7789(gAgfxBus, HOLOCUBE_LCD_RST, 0, true, kSize, kSize, 0, 0, 0, 80);
  if (!gAgfx->begin(initHz)) {
    Serial.println("ERR agfx_init_failed");
    releaseAgfx();
    return false;
  }
  gClockReg4M = spiFrequencyToClockDiv(4000000U);
  gClockRegTarget = spiFrequencyToClockDiv(targetHz);
  gAgfxBus->beginWrite();
  switchSpi2ClockReg(gClockRegTarget);
  // Note Arduino_ST7789 overrides Mode 3 inside begin(); reflect requested mode if 0 forced
  GPSPI2.misc.ck_idle_edge = (spiMode & 2) ? 1 : 0;
  GPSPI2.user.ck_out_edge = (spiMode == 1 || spiMode == 2) ? 1 : 0;
  gAgfxBus->endWrite();
  applyPinDriveStrength(gDriveCap);
  applyBacklight(gBacklightDc, kBacklightPercent);
  return true;
}

uint32_t gpioOutFuncSel(int pin) {
  if (pin < 0 || pin >= GPIO_NUM_MAX) return 999;
  return GPIO.func_out_sel_cfg[pin].func_sel;
}

void printStatus() {
  const uint32_t regHz = readActualSpiHz();
  Serial.printf(
      "STATUS driver=%s method=%s req_hz=%lu reg_hz=%lu clk_pre=%u clk_n=%u clk_h=%u clk_l=%u "
      "mode=%u extrst=%d drv=%u dcdly=%u bldc=%d syncrd=%d strip=%u pattern=%s live=%d "
      "temp_c=%.1f cpu_mhz=%lu sram_free_b=%u sram_min_b=%u psram_free_b=%u reset=%d "
      "func_sclk=%lu func_mosi=%lu func_cs=%lu func_dc=%lu\n",
      driverName(gDriver), methodName(gMethod),
      static_cast<unsigned long>(gReqHz), static_cast<unsigned long>(regHz),
      unsigned(GPSPI2.clock.clkdiv_pre + 1U), unsigned(GPSPI2.clock.clkcnt_n + 1U),
      unsigned(GPSPI2.clock.clkcnt_h + 1U), unsigned(GPSPI2.clock.clkcnt_l + 1U),
      unsigned(gSpiMode), gExtReset ? 1 : 0, unsigned(gDriveCap), unsigned(gDcDelayUs),
      gBacklightDc ? 1 : 0, gSyncReadHz ? 1 : 0, unsigned(gStripRows),
      patternName(gPattern), gLiveEnabled ? 1 : 0, double(temperatureRead()),
      static_cast<unsigned long>(getCpuFrequencyMhz()),
      unsigned(heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT)),
      unsigned(heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT)),
      unsigned(heap_caps_get_free_size(MALLOC_CAP_SPIRAM)),
      int(esp_reset_reason()),
      static_cast<unsigned long>(gpioOutFuncSel(HOLOCUBE_LCD_SCLK)),
      static_cast<unsigned long>(gpioOutFuncSel(HOLOCUBE_LCD_MOSI)),
      static_cast<unsigned long>(gpioOutFuncSel(HOLOCUBE_LCD_CS)),
      static_cast<unsigned long>(gpioOutFuncSel(HOLOCUBE_LCD_DC)));
}

void renderCurrentPatternOnce() {
  generateFrame(gPattern, gLiveFrameIdx);
  uint64_t subUs = 0, waitUs = 0, xferUs = 0;
  pushRect(0, 0, kSize, kSize, gStripRows, subUs, waitUs, xferUs);
  Serial.printf("DRAW driver=%s method=%s pattern=%s req_hz=%lu reg_hz=%lu transfer_ms=%.3f temp_c=%.1f\n",
                driverName(gDriver), methodName(gMethod), patternName(gPattern),
                static_cast<unsigned long>(gReqHz), static_cast<unsigned long>(readActualSpiHz()),
                static_cast<double>(xferUs) / 1000.0, double(temperatureRead()));
}

void runBenchmark(uint32_t frames, uint16_t stripRows, PatternKind pat,
                  uint16_t rx = 0, uint16_t ry = 0, uint16_t rw = kSize, uint16_t rh = kSize) {
  if (frames == 0) frames = 30;
  if (frames > 600) frames = 600;
  const float tStartC = temperatureRead();
  if (tStartC >= kThermalAbortC) {
    Serial.printf("ABORT thermal_guard temp_c=%.1f\n", double(tStartC));
    return;
  }
  const PatternKind prevPat = gPattern;
  gPattern = pat;
  const bool dynamic = (pat == PatternKind::BlackMotion || pat == PatternKind::Anim);
  if (!dynamic) generateFrame(pat, 0);

  uint64_t sumXferUs = 0, minXferUs = UINT64_MAX, maxXferUs = 0;
  uint64_t sumGenUs = 0, sumSubUs = 0, sumWaitUs = 0;
  uint64_t sumIntervalUs = 0, prevFrameUs = 0;
  uint32_t completed = 0;
  const uint64_t benchStartUs = esp_timer_get_time();

  for (uint32_t i = 0; i < frames; ++i) {
    const uint64_t f0 = esp_timer_get_time();
    if (dynamic) generateFrame(pat, i);
    const uint64_t f1 = esp_timer_get_time();
    sumGenUs += (f1 - f0);

    uint64_t subUs = 0, waitUs = 0, xferUs = 0;
    if (!pushRect(rx, ry, rw, rh, stripRows, subUs, waitUs, xferUs)) {
      Serial.println("ERR bench_push_failed");
      gPattern = prevPat;
      return;
    }
    sumSubUs += subUs;
    sumWaitUs += waitUs;
    sumXferUs += xferUs;
    minXferUs = std::min(minXferUs, xferUs);
    maxXferUs = std::max(maxXferUs, xferUs);

    if ((i & 7U) == 7U) vTaskDelay(1);
    const uint64_t nowUs = esp_timer_get_time();
    if (i > 0) sumIntervalUs += (nowUs - prevFrameUs);
    prevFrameUs = nowUs;
    ++completed;
    if ((i & 15U) == 15U && temperatureRead() >= kThermalAbortC) break;
  }
  const uint64_t totalUs = esp_timer_get_time() - benchStartUs;
  const float tEndC = temperatureRead();
  const double meanXferMs = static_cast<double>(sumXferUs) / completed / 1000.0;
  const double fpsXfer = meanXferMs > 0.0 ? 1000.0 / meanXferMs : 0.0;
  const double fpsWall = totalUs > 0 ? completed * 1e6 / static_cast<double>(totalUs) : 0.0;
  Serial.printf(
      "BENCH driver=%s method=%s mode=%u drv=%u dcdly=%u bldc=%d pattern=%s rect=%ux%u strip=%u frames=%lu "
      "req_hz=%lu reg_hz=%lu transfer_min_ms=%.3f transfer_mean_ms=%.3f transfer_max_ms=%.3f "
      "gen_mean_ms=%.3f submit_mean_ms=%.3f wait_mean_ms=%.3f fps_transfer=%.2f fps_wall=%.2f "
      "sram_free_b=%u temp_start_c=%.1f temp_end_c=%.1f reset=%d\n",
      driverName(gDriver), methodName(gMethod), unsigned(gSpiMode), unsigned(gDriveCap),
      unsigned(gDcDelayUs), gBacklightDc ? 1 : 0, patternName(pat), unsigned(rw), unsigned(rh),
      unsigned(stripRows), static_cast<unsigned long>(completed),
      static_cast<unsigned long>(gReqHz), static_cast<unsigned long>(readActualSpiHz()),
      static_cast<double>(minXferUs) / 1000.0, meanXferMs, static_cast<double>(maxXferUs) / 1000.0,
      static_cast<double>(sumGenUs) / completed / 1000.0,
      static_cast<double>(sumSubUs) / completed / 1000.0,
      static_cast<double>(sumWaitUs) / completed / 1000.0,
      fpsXfer, fpsWall,
      unsigned(heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT)),
      double(tStartC), double(tEndC), int(esp_reset_reason()));
  gPattern = prevPat;
}

void printHelp() {
  Serial.println(
      "COMMANDS:\n"
      "  help | status\n"
      "  init <lgfx|esplcd|agfx> <A|B|C|C1> <hz> [mode:0|3] [extrst:0|1] [drv:0..3]\n"
      "  tune <dcdly_us> <bldc:0|1> <syncread:0|1>\n"
      "  pattern <red|green|blue|white|black|bars|gradient|grid1px|checker|blackmotion|anim|mcuburst>\n"
      "  strip <8|16|32>\n"
      "  bench <frames> [strip] [pattern]\n"
      "  partial <w> <h> [frames] [pattern]\n"
      "  live <on|off> [fps_cap]\n"
      "  sleep | wake");
}

void handleLine(char* line) {
  char* tok[8] = {};
  int argc = 0;
  char* p = line;
  while (*p && argc < 8) {
    while (*p && std::isspace(static_cast<unsigned char>(*p))) ++p;
    if (!*p) break;
    tok[argc++] = p;
    while (*p && !std::isspace(static_cast<unsigned char>(*p))) ++p;
    if (*p) *p++ = '\0';
  }
  if (argc == 0) return;

  if (strcasecmp(tok[0], "help") == 0) {
    printHelp();
  } else if (strcasecmp(tok[0], "status") == 0) {
    printStatus();
  } else if (strcasecmp(tok[0], "tune") == 0 && argc >= 4) {
    gDcDelayUs = static_cast<uint8_t>(std::min(atoi(tok[1]), 10));
    gBacklightDc = (atoi(tok[2]) != 0);
    gSyncReadHz = (atoi(tok[3]) != 0);
    applyBacklight(gBacklightDc, kBacklightPercent);
    printStatus();
  } else if (strcasecmp(tok[0], "init") == 0 && argc >= 4) {
    gLiveEnabled = false;
    DriverKind drv;
    ClockMethod meth;
    if (!parseDriver(tok[1], drv) || !parseMethod(tok[2], meth)) {
      Serial.println("ERR bad_driver_or_method");
      return;
    }
    const uint32_t hz = strtoul(tok[3], nullptr, 10);
    const uint8_t mode = (argc >= 5 && atoi(tok[4]) == 3) ? 3 : 0;
    const bool extRst = (argc >= 6 && atoi(tok[5]) != 0);
    const uint8_t drvCap = (argc >= 7) ? static_cast<uint8_t>(atoi(tok[6])) : 2;
    if (initDisplay(drv, meth, hz ? hz : 4000000U, mode, extRst, drvCap)) {
      renderCurrentPatternOnce();
      printStatus();
    }
  } else if (strcasecmp(tok[0], "pattern") == 0 && argc >= 2) {
    PatternKind pat;
    if (!parsePattern(tok[1], pat)) {
      Serial.println("ERR unknown_pattern");
      return;
    }
    gPattern = pat;
    renderCurrentPatternOnce();
  } else if (strcasecmp(tok[0], "strip") == 0 && argc >= 2) {
    const uint16_t s = static_cast<uint16_t>(atoi(tok[1]));
    if (s == 8 || s == 16 || s == 32) {
      gStripRows = s;
      ensureDmaStrip(gStripRows);
      printStatus();
    } else {
      Serial.println("ERR strip_8_16_32");
    }
  } else if (strcasecmp(tok[0], "bench") == 0) {
    const bool wasLive = gLiveEnabled;
    gLiveEnabled = false;
    const uint32_t frames = argc >= 2 ? strtoul(tok[1], nullptr, 10) : 30;
    const uint16_t rows = argc >= 3 ? static_cast<uint16_t>(atoi(tok[2])) : gStripRows;
    PatternKind pat = gPattern;
    if (argc >= 4 && !parsePattern(tok[3], pat)) {
      Serial.println("ERR unknown_pattern");
      return;
    }
    runBenchmark(frames, rows, pat);
    gLiveEnabled = wasLive;
  } else if (strcasecmp(tok[0], "partial") == 0 && argc >= 3) {
    gLiveEnabled = false;
    const uint16_t rw = std::min<uint16_t>(kSize, std::max<uint16_t>(16, atoi(tok[1])));
    const uint16_t rh = std::min<uint16_t>(kSize, std::max<uint16_t>(16, atoi(tok[2])));
    const uint32_t frames = argc >= 4 ? strtoul(tok[3], nullptr, 10) : 60;
    PatternKind pat = gPattern;
    if (argc >= 5 && !parsePattern(tok[4], pat)) {
      Serial.println("ERR unknown_pattern");
      return;
    }
    const uint16_t rx = (kSize - rw) / 2;
    const uint16_t ry = (kSize - rh) / 2;
    runBenchmark(frames, gStripRows, pat, rx, ry, rw, rh);
  } else if (strcasecmp(tok[0], "live") == 0 && argc >= 2) {
    if (strcasecmp(tok[1], "on") == 0) {
      gLiveEnabled = true;
      gLiveFpsCap = (argc >= 3 && atoi(tok[2]) > 0) ? static_cast<uint32_t>(atoi(tok[2])) : 30;
      gNextLiveUs = esp_timer_get_time();
      Serial.printf("LIVE on fps_cap=%lu pattern=%s reg_hz=%lu\n",
                    static_cast<unsigned long>(gLiveFpsCap), patternName(gPattern),
                    static_cast<unsigned long>(readActualSpiHz()));
    } else {
      gLiveEnabled = false;
      Serial.println("LIVE off");
    }
  } else if (strcasecmp(tok[0], "sleep") == 0) {
    gLiveEnabled = false;
    if (gDriver == DriverKind::Lgfx && gLgfx.isInited()) {
      gLgfx.waitDMA();
      applyBacklight(gBacklightDc, 0);
      gLgfx.sleep();
    } else if (gDriver == DriverKind::EspLcd && gEsp.panel) {
      applyBacklight(gBacklightDc, 0);
      esp_lcd_panel_disp_off(gEsp.panel, true);
    } else if (gDriver == DriverKind::Agfx && gAgfx) {
      applyBacklight(gBacklightDc, 0);
      gAgfx->displayOff();
    }
    gAsleep = true;
    Serial.println("LCD asleep");
  } else if (strcasecmp(tok[0], "wake") == 0) {
    if (gDriver == DriverKind::Lgfx && gLgfx.isInited()) {
      gLgfx.wakeup();
      delay(130);
    } else if (gDriver == DriverKind::EspLcd && gEsp.panel) {
      esp_lcd_panel_disp_off(gEsp.panel, false);
      delay(130);
    } else if (gDriver == DriverKind::Agfx && gAgfx) {
      gAgfx->displayOn();
    }
    applyBacklight(gBacklightDc, kBacklightPercent);
    gAsleep = false;
    renderCurrentPatternOnce();
  } else {
    Serial.println("ERR unknown_cmd");
  }
}

}  // namespace

void setup() {
  Serial.begin(115200);
  delay(250);
  Serial.println("LCDBENCH_V2 BOOT");

  gFramePsram = static_cast<uint16_t*>(
      heap_caps_malloc(static_cast<size_t>(kSize) * kSize * sizeof(uint16_t),
                       MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT));
  if (!gFramePsram) {
    gFramePsram = static_cast<uint16_t*>(
        heap_caps_malloc(static_cast<size_t>(kSize) * kSize * sizeof(uint16_t),
                         MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT));
  }
  ensureDmaStrip(gStripRows);

  initDisplay(DriverKind::Lgfx, ClockMethod::MethodB_AllTarget, kDefaultSpiHz, 0, false, 2);
  gPattern = PatternKind::Bars;
  renderCurrentPatternOnce();
  printStatus();
  printHelp();
}

void loop() {
  while (Serial.available() > 0) {
    const int ch = Serial.read();
    if (ch < 0) break;
    if (ch == '\r' || ch == '\n') {
      if (gCmdLen > 0) {
        gCmdBuf[gCmdLen] = '\0';
        handleLine(gCmdBuf);
        gCmdLen = 0;
      }
    } else if (gCmdLen + 1 < sizeof(gCmdBuf)) {
      gCmdBuf[gCmdLen++] = static_cast<char>(ch);
    }
  }

  if (gLiveEnabled && !gAsleep) {
    if (temperatureRead() >= kThermalAbortC) {
      gLiveEnabled = false;
      Serial.printf("WARN live_thermal_stop temp_c=%.1f\n", double(temperatureRead()));
    } else {
      const uint64_t now = esp_timer_get_time();
      if (now >= gNextLiveUs) {
        generateFrame(gPattern, gLiveFrameIdx++);
        uint64_t s = 0, w = 0, x = 0;
        pushRect(0, 0, kSize, kSize, gStripRows, s, w, x);
        const uint64_t periodUs = gLiveFpsCap ? (1000000ULL / gLiveFpsCap) : 0ULL;
        gNextLiveUs = now + periodUs;
      }
    }
  }

  delay(2);
}
