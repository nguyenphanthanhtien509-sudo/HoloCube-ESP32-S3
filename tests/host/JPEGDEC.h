#pragma once
#include <cstdint>
enum { RGB565_BIG_ENDIAN };
struct JPEGDRAW { int x,y,iWidth,iWidthUsed,iHeight; uint16_t* pPixels; };
class JPEGDEC {
public:
 bool openRAM(const uint8_t*,int,int (*)(JPEGDRAW*)) { return false; }
 int getWidth() { return 240; }
 int getHeight() { return 240; }
 void setPixelType(int) {}
 void setMaxOutputSize(int) {}
 int decode(int,int,int) { return 0; }
 void close() {}
};
