#pragma once

#include "Json.h"
#include <FS.h>

namespace holo {
constexpr int FrameSize = 240;
constexpr int MinMediaFps = 10;
constexpr int MaxMediaFps = 40;
constexpr size_t MaxJpegBytes = 128 * 1024;
constexpr char JpegMime[] = "image/jpeg";
constexpr char PngMime[] = "image/png";
constexpr char MjpegMime[] = "video/x-motion-jpeg";

class MediaReader {
 public:
  bool open(fs::FS& fs, const char* path);
  void close();
  bool rewind(uint32_t offset = 0);
  uint32_t position() const { return position_; }
  uint32_t size() const { return size_; }
  bool read(uint8_t* data, size_t size);
  bool readAt(uint32_t offset, uint8_t* data, size_t size);
  bool skip(size_t size);
  int byte();
  bool jpeg(uint8_t* data, size_t& bytes, int& width, int& height);

 private:
  bool refill();
  bool findMarker(uint8_t* data, uint32_t start);
  fs::File file_;
  uint8_t buffer_[4096];
  size_t cursor_ = 0;
  size_t available_ = 0;
  uint32_t position_ = 0;
  uint32_t size_ = 0;
};

struct Format {
  const char* mime = nullptr;
  int width = 0;
  int height = 0;
  int fps = 0;
  uint32_t frames = 0;
  uint32_t durationMs = 0;
};

bool inspectMedia(fs::FS& fs, const char* path, bool video, bool thumbnail, Format& info);
}
