// Host harness around the exact JPEGDEC version used by the firmware.
// Single translation unit, built with -D__LINUX__ -DNO_SIMD and -I<JPEGDEC/src>,
// so Huffman and IDCT follow the same 32-bit scalar C paths as ESP32-S3. Colour
// conversion differs: the device uses PIE assembly.
// Add -DJPEGDEC_REGISTER_64 to keep the host's 64-bit bit reader for comparison.
//
//   jpegdec_host <in.mjpeg> <out.rgb565> [timing_loops]
//
// Output: one 240x240 frame per JPEG, uint16 exactly as stored in the DMA strip
// (RGB565_BIG_ENDIAN) AFTER the production near-black guard in Playback.cpp.
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>
#include <stdint.h>

// JPEGDEC picks a 64-bit bit reader on x86-64 hosts; the ESP32-S3 has 32-bit
// registers. System headers are already included, so hide the macro from the
// library only.
#ifndef JPEGDEC_REGISTER_64
#undef __x86_64__
#undef _M_X64  // mingw defines it; JPEGDEC.h would restore __x86_64__
#endif
#include "JPEGDEC.cpp"
#ifndef JPEGDEC_REGISTER_64
static_assert(REGISTER_WIDTH == 32, "host decoder must match the 32-bit target");
#endif

static uint16_t frame[240 * 240];

static int draw(JPEGDRAW* d) {
  for (int row = 0; row < d->iHeight; ++row) {
    if (d->y + row >= 240) break;
    const uint16_t* src = d->pPixels + row * d->iWidth;
    for (int col = 0; col < d->iWidthUsed && d->x + col < 240; ++col) {
      const uint16_t px = src[col];
      frame[(d->y + row) * 240 + d->x + col] = ((px & 0x9FFFU) == 0 || px == 0x0008U) ? 0U : px;
    }
  }
  return 1;
}

int main(int argc, char** argv) {
  if (argc < 3) return 2;
  FILE* in = fopen(argv[1], "rb");
  if (!in) return 2;
  fseek(in, 0, SEEK_END);
  std::vector<uint8_t> data(ftell(in));
  fseek(in, 0, SEEK_SET);
  if (fread(data.data(), 1, data.size(), in) != data.size()) return 2;
  fclose(in);

  // Frame boundaries: walk marker segments, then scan entropy data for EOI.
  std::vector<std::pair<size_t, size_t>> frames;
  size_t i = 0;
  while (i + 4 <= data.size() && data[i] == 0xff && data[i + 1] == 0xd8) {
    size_t c = i + 2;
    while (c + 4 <= data.size() && data[c] == 0xff && data[c + 1] != 0xda) c += 2 + ((data[c + 2] << 8) | data[c + 3]);
    c += 2 + ((data[c + 2] << 8) | data[c + 3]);
    while (c + 2 <= data.size() && !(data[c] == 0xff && data[c + 1] == 0xd9)) ++c;
    if (c + 2 > data.size()) return 3;
    frames.push_back({i, c + 2 - i});
    i = c + 2;
  }
  if (frames.empty() || i != data.size()) return 3;

  static JPEGDEC jpeg;
  const int loops = argc > 3 ? atoi(argv[3]) : 0;
  FILE* out = fopen(argv[2], "wb");
  if (!out) return 2;
  double totalUs = 0;
  for (size_t f = 0; f < frames.size(); ++f) {
    for (int pass = 0; pass <= loops; ++pass) {
      const auto start = std::chrono::steady_clock::now();
      if (!jpeg.openRAM(data.data() + frames[f].first, static_cast<int>(frames[f].second), draw)) return 4;
      if (jpeg.getWidth() != 240 || jpeg.getHeight() != 240) return 4;
      jpeg.setPixelType(RGB565_BIG_ENDIAN);
      jpeg.setMaxOutputSize(8);
      const int ok = jpeg.decode(0, 0, 0);
      jpeg.close();
      if (!ok) {
        fprintf(stderr, "decode failed frame %zu error %d\n", f, jpeg.getLastError());
        return 5;
      }
      if (pass > 0) totalUs += std::chrono::duration<double, std::micro>(std::chrono::steady_clock::now() - start).count();
    }
    fwrite(frame, 2, 240 * 240, out);
  }
  fclose(out);
  printf("{\"frames\":%zu,\"hostDecodeUs\":%.2f}\n", frames.size(), loops ? totalUs / (loops * frames.size()) : 0.0);
  return 0;
}
