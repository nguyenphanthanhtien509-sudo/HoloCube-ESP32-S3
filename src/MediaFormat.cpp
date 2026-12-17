#include "MediaFormat.h"
#include <esp_rom_crc.h>
#include <algorithm>

namespace holo {
bool MediaReader::open(fs::FS& fs, const char* path) {
  close();
  file_ = fs.open(path);
  size_ = file_ ? file_.size() : 0;
  return static_cast<bool>(file_);
}

void MediaReader::close() {
  file_.close();
  cursor_ = available_ = position_ = size_ = 0;
}

bool MediaReader::rewind(uint32_t offset) {
  if (!file_ || offset > size_ || !file_.seek(offset)) return false;
  cursor_ = available_ = 0;
  position_ = offset;
  return true;
}

bool MediaReader::refill() {
  cursor_ = 0;
  available_ = file_.read(buffer_, sizeof(buffer_));
  return available_ != 0;
}

int MediaReader::byte() {
  if (cursor_ == available_ && !refill()) return -1;
  ++position_;
  return buffer_[cursor_++];
}

bool MediaReader::read(uint8_t* data, size_t size) {
  while (size) {
    if (cursor_ == available_ && !refill()) return false;
    size_t count = std::min(size, available_ - cursor_);
    if (data) {
      memcpy(data, buffer_ + cursor_, count);
      data += count;
    }
    cursor_ += count;
    position_ += count;
    size -= count;
  }
  return true;
}

bool MediaReader::skip(size_t size) { return read(nullptr, size); }

bool MediaReader::readAt(uint32_t offset, uint8_t* data, size_t size) {
  if (!file_ || !data || offset > size_ || size > size_ - offset) return false;
  // Exhausted scan buffers and prior direct reads leave the file at position_.
  if ((offset != position_ || cursor_ != available_) && !rewind(offset)) return false;
  const size_t count = file_.read(data, size);
  position_ += count;
  return count == size;
}

// Entropy data is most of a frame, so jump to the next 0xFF instead of testing every byte.
bool MediaReader::findMarker(uint8_t* data, uint32_t start) {
  while (true) {
    const size_t used = position_ - start;
    if (used >= MaxJpegBytes || (cursor_ == available_ && !refill())) return false;
    const size_t count = std::min(available_ - cursor_, MaxJpegBytes - used);
    const uint8_t* from = buffer_ + cursor_;
    const auto* found = static_cast<const uint8_t*>(memchr(from, 0xff, count));
    const size_t skipped = found ? found - from : count;
    if (data) memcpy(data + used, from, skipped);
    cursor_ += skipped;
    position_ += skipped;
    if (found) return true;
  }
}

// Walk JPEG segments so FF D9 inside a length-prefixed segment is ignored.
bool MediaReader::jpeg(uint8_t* data, size_t& bytes, int& width, int& height) {
  const uint32_t start = position_;
  auto next = [&]() -> int {
    if (position_ - start >= MaxJpegBytes) return -1;
    const int value = byte();
    if (value >= 0 && data) data[position_ - start - 1] = value;
    return value;
  };
  auto segment = [&](size_t size) {
    const size_t offset = position_ - start;
    return size <= MaxJpegBytes - offset && read(data ? data + offset : nullptr, size);
  };
  width = height = 0;
  if (next() != 0xff || next() != 0xd8) return false;
  bool entropy = false;
  bool scan = false;
  while (true) {
    if (entropy && !findMarker(data, start)) return false;
    if (next() != 0xff) return false;
    int marker;
    do { marker = next(); } while (marker == 0xff);
    if (marker < 0) return false;
    if (entropy && (marker == 0 || (marker >= 0xd0 && marker <= 0xd7))) continue;
    if (marker == 0xd9) {
      bytes = position_ - start;
      return scan && width && height;
    }
    if (marker == 0 || marker == 1 || (marker >= 0xd0 && marker <= 0xd8)) return false;
    entropy = false;
    const int hi = next();
    const int lo = next();
    if (hi < 0 || lo < 0 || (hi == 0 && lo < 2)) return false;
    size_t length = (hi << 8 | lo) - 2;
    if (marker == 0xc0) {
      if (length < 6 || next() != 8) return false;
      const int h1 = next(), h2 = next(), w1 = next(), w2 = next();
      if (h1 < 0 || h2 < 0 || w1 < 0 || w2 < 0) return false;
      height = (h1 << 8) | h2;
      width = (w1 << 8) | w2;
      length -= 5;
    } else if (marker == 0xda) {
      if (!width || !height || length < 6) return false;
      scan = entropy = true;
    } else if (marker >= 0xc1 && marker <= 0xcf && marker != 0xc4) {
      return false;  // The display decoder accepts baseline JPEG.
    }
    if (!segment(length)) return false;
  }
}

static uint32_t bigEndian(const uint8_t* bytes) {
  return (uint32_t(bytes[0]) << 24) | (uint32_t(bytes[1]) << 16) |
         (uint32_t(bytes[2]) << 8) | bytes[3];
}

static bool dimensions(int width, int height, bool thumbnail) {
  if (thumbnail) return width > 0 && height > 0 && width <= FrameSize && height <= FrameSize;
  return width == FrameSize && height == FrameSize;
}

static bool readPng(MediaReader& reader, Format& info, bool thumbnail) {
  const uint8_t signature[] = {137, 80, 78, 71, 13, 10, 26, 10};
  uint8_t header[8], data[256], crcBytes[4];
  if (!reader.read(header, 8) || memcmp(header, signature, 8)) return false;
  bool first = true, hasData = false;
  while (reader.read(header, 8)) {
    const uint32_t size = bigEndian(header);
    const uint8_t* type = header + 4;
    if (uint64_t(size) + 4 > reader.size() - reader.position()) return false;
    const bool ihdr = !memcmp(type, "IHDR", 4);
    const bool end = !memcmp(type, "IEND", 4);
    if (first != ihdr || (ihdr && size != 13) || (end && size)) return false;
    uint32_t crc = esp_rom_crc32_le(0, type, 4);
    for (uint32_t left = size; left;) {
      const size_t count = std::min(size_t(left), sizeof(data));
      if (!reader.read(data, count)) return false;
      crc = esp_rom_crc32_le(crc, data, count);
      if (first) {
        const auto width = bigEndian(data), height = bigEndian(data + 4);
        if (width > FrameSize || height > FrameSize || !dimensions(width, height, thumbnail) ||
            data[8] != 8 || (data[9] != 2 && data[9] != 6 && data[9] != 0 &&
                            data[9] != 3 && data[9] != 4) || data[10] || data[11] || data[12]) return false;
        info.width = width;
        info.height = height;
      }
      left -= count;
    }
    if (!reader.read(crcBytes, 4) || bigEndian(crcBytes) != crc) return false;
    if (!memcmp(type, "IDAT", 4) && size) hasData = true;
    if (end) {
      info.mime = PngMime;
      return hasData && reader.position() == reader.size();
    }
    first = false;
  }
  return false;
}

static bool readVideoHeader(MediaReader& reader, Format& info, bool& hasMetadata) {
  uint8_t prefix[128];
  size_t count = std::min(size_t(reader.size()), sizeof(prefix));
  if (!reader.read(prefix, count) || !reader.rewind() ||
      count < 3 || prefix[0] != 0xff || prefix[1] != 0xd8 || prefix[2] != 0xff) return false;
  info.fps = 20;
  hasMetadata = false;
  for (size_t pos = 2; pos + 3 < count;) {
    if (prefix[pos++] != 0xff) return false;
    while (pos < count && prefix[pos] == 0xff) ++pos;
    if (pos + 2 >= count) break;
    const int marker = prefix[pos++];
    if (marker == 0xda || marker == 0xd9) break;
    size_t length = (prefix[pos] << 8) | prefix[pos + 1];
    if (length < 2) return false;
    pos += 2;
    length -= 2;
    if (marker == 0xfe && length >= 9 && count - pos >= 9 &&
        !memcmp(prefix + pos, "HOLOCUBE|", 9)) {
      if (length > count - pos) return false;
      char text[129];
      memcpy(text, prefix + pos, length);
      text[length] = 0;
      unsigned version, width, height, fps, frames, ms;
      int consumed = 0;
      if (sscanf(text, "HOLOCUBE|v=%u|w=%u|h=%u|fps=%u|frames=%u|ms=%u%n",
                 &version, &width, &height, &fps, &frames, &ms, &consumed) != 6 ||
          size_t(consumed) != length || version != 1 || width != FrameSize || height != FrameSize ||
          fps < MinMediaFps || fps > MaxMediaFps || !frames || !ms ||
          std::abs(double(ms) - double(frames) * 1000 / fps) > 1000.0 / fps + 1) return false;
      hasMetadata = true;
      info.fps = fps;
      info.frames = frames;
      info.durationMs = ms;
      break;
    }
    pos += length;
  }
  return true;
}

bool inspectMedia(fs::FS& fs, const char* path, bool video, bool thumbnail, Format& info) {
  MediaReader reader;
  if (!reader.open(fs, path)) return false;
  if (!video) {
    const int first = reader.byte();
    if (!reader.rewind()) return false;
    if (first != 0xff) return readPng(reader, info, thumbnail);
  }
  bool hasMetadata = false;
  if (video && !readVideoHeader(reader, info, hasMetadata)) return false;
  uint32_t count = 0;
  do {
    size_t bytes = 0;
    if (!reader.jpeg(nullptr, bytes, info.width, info.height) ||
        !dimensions(info.width, info.height, thumbnail)) return false;
    ++count;
    if (!(count % 16)) delay(1);
  } while (video && reader.position() < reader.size());
  if (reader.position() != reader.size() || (hasMetadata && info.frames != count)) return false;
  info.mime = video ? MjpegMime : JpegMime;
  if (video && !hasMetadata) {
    info.frames = count;
    info.durationMs = (uint64_t(count) * 1000 + info.fps / 2) / info.fps;
  }
  return true;
}
}
