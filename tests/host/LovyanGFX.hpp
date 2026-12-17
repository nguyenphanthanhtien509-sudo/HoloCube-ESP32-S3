#pragma once
#include "FS.h"
#include <array>
enum { SPI2_HOST, SPI_DMA_CH_AUTO, TFT_BLACK, TFT_WHITE, TFT_RED, TFT_GREEN, TFT_BLUE, TFT_CYAN, TFT_MAGENTA };
namespace lgfx { using swap565_t = uint16_t; inline unsigned hostVideoDraws = 0, hostDecodeFailures = 0, hostSleeps = 0; inline bool hostDmaBusy = false;
inline unsigned hostWakes = 0, hostScreenClears = 0, hostGaugeWrites = 0, hostPngDraws = 0;
inline uint32_t hostLastJpegHash = 0;
inline void (*hostDrawHook)() = nullptr;  // Lets a test spend decode and push time inside tick().
inline int hostRotation = 0, hostBrightness = 0;
inline unsigned hostStripPushes = 0;
inline std::array<uint16_t, 240 * 240> hostStripPanel{};
inline int hostRightTextX = 0, hostRightTextY = 0;
inline std::vector<std::string> hostDrawnText;
inline constexpr int HostPanelSize = 240;
inline std::array<uint16_t, HostPanelSize * HostPanelSize> hostGaugePixels{};
struct rgb565_t { uint16_t raw = 0; };
struct IFont {};
struct TextStyle {};
enum class textdatum_t { top_left };
namespace fonts { inline constexpr IFont Font0{}, Font2{}, Font4{}; }
struct Bus_SPI {
  struct Config {
    int spi_host, spi_mode, freq_write, freq_read, dma_channel,pin_sclk,pin_mosi,pin_miso,pin_dc;
    bool spi_3wire,use_lock;
  };
  Config config() const {return{};}
  void config(Config){}
  void writeCommand(uint32_t, uint_fast8_t = 8){}
  void writeData(uint32_t, uint_fast8_t = 8){}
};
struct Light_PWM {
  struct Config {int pin_bl,freq,pwm_channel;bool invert;};
  Config config() const {return{};}
  void config(Config){}
  void writeCommand(uint32_t, uint_fast8_t = 8){}
  void writeData(uint32_t, uint_fast8_t = 8){}
};
struct Panel_ST7789 {
  struct Config {
    int pin_cs,pin_rst,pin_busy,memory_width,panel_width,memory_height,panel_height,offset_x,offset_y,offset_rotation;
    bool readable,invert,rgb_order,bus_shared;
  };
  Config config() const {return{};}
  void config(Config){}
  void setBus(Bus_SPI*){}
  void setLight(Light_PWM*){}
};
struct LGFX_Device {
  void setPanel(Panel_ST7789*){}
  bool init(){return true;} void waitDMA(){} bool dmaBusy(){return hostDmaBusy;} void startWrite(){} void endWrite(){} void pushImageDMA(int x,int y,int w,int h,const swap565_t* p){
    if(x||w!=240||y<0||y+h>240)return; ++hostStripPushes; std::copy(p,p+w*h,hostStripPanel.begin()+y*240);}
  int rotation = 0;
  void setBrightness(int value){hostBrightness = value;}
  void setRotation(int value){rotation = hostRotation = value;}
  int getRotation() const {return rotation;}
  void setColorDepth(int){}
  void fillScreen(int){++hostScreenClears; hostGaugePixels.fill(0);}
  void fillRect(int x,int y,int w,int h,int color){
    if (color != TFT_BLACK) return;
    for (int row = std::max(0, y); row < std::min(y + h, HostPanelSize); ++row) {
      for (int col = std::max(0, x); col < std::min(x + w, HostPanelSize); ++col)
        hostGaugePixels[row * HostPanelSize + col] = 0;
    }
  }
  void pushImage(int x,int y,int w,int h,const rgb565_t* pixels){
    ++hostGaugeWrites;
    for (int row = 0; row < h; ++row) {
      for (int col = 0; col < w; ++col)
        hostGaugePixels.at((y + row) * HostPanelSize + x + col) = pixels[row * w + col].raw;
    }
  }
  void sleep(){++hostSleeps;}
  void wakeup(){++hostWakes;}
  bool drawPng(fs::File*,int,int,int,int){++hostPngDraws; return true;}
  bool drawJpg(fs::File*,int,int,int,int){return true;}
  bool drawJpg(uint8_t* bytes,size_t length,int,int,int,int){
    ++hostVideoDraws;
    if (hostDrawHook) hostDrawHook();
    hostLastJpegHash = 2166136261u;
    for (size_t i = 0; i < length; ++i) hostLastJpegHash = (hostLastJpegHash ^ bytes[i]) * 16777619;
    if (!hostDecodeFailures) return true;
    --hostDecodeFailures;
    return false;
  }
  void drawCircle(int,int,int,int){} void drawPixel(int,int,int){}
  void drawFastVLine(int,int,int,int){}
  void drawFastHLine(int,int,int,int){}
  void drawRect(int,int,int,int,int){}
  void drawEllipse(int,int,int,int,int){}
  void fillCircle(int,int,int,int){}
  TextStyle getTextStyle() const {return {};}
  void setTextStyle(TextStyle){}
  void setTextSize(int){}
  void setTextSize(float,float){}
  void setTextDatum(textdatum_t){}
  void setTextColor(int,int){}
  void drawString(const char* text,int,int,const IFont*){hostDrawnText.emplace_back(text);}
  void drawCenterString(const char* text,int,int,const IFont*){hostDrawnText.emplace_back(text);}
  void drawRightString(const char* text,int x,int y,const IFont*){
    hostRightTextX = x;
    hostRightTextY = y;
    hostDrawnText.emplace_back(text);
  }
};
}
