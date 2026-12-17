// Runs the production upload validator and frame reader on encoded MJPEG files.
// Build (see tests/README.md for cJSON):
//   g++ -std=c++17 -I tests/host -I src -I <cJSON dir> tools/jpeg_bench/mjpeg_firmware_check.cpp
//       src/MediaFormat.cpp <cJSON.o> -lz -o mjpeg_firmware_check
#include <cstdio>
#include <memory>
#include "MediaFormat.h"

int main(int argc, char** argv) {
  int failures = 0;
  for (int i = 1; i < argc; ++i) {
    FILE* in = fopen(argv[i], "rb");
    if (!in) return 2;
    auto bytes = std::make_shared<fs::Bytes>();
    uint8_t chunk[4096];
    for (size_t n; (n = fread(chunk, 1, sizeof(chunk), in)) > 0;) bytes->insert(bytes->end(), chunk, chunk + n);
    fclose(in);
    fs::FS fs;
    fs.files["/m"] = bytes;
    holo::Format format;
    const bool accepted = holo::inspectMedia(fs, "/m", true, false, format);
    holo::MediaReader reader;
    uint32_t frames = 0;
    size_t largest = 0;
    bool readable = reader.open(fs, "/m");
    while (readable && reader.position() < reader.size()) {
      size_t size = 0;
      int w = 0, h = 0;
      readable = reader.jpeg(nullptr, size, w, h) && w == holo::FrameSize && h == holo::FrameSize;
      if (size > largest) largest = size;
      ++frames;
    }
    const bool ok = accepted && readable && frames == format.frames && largest <= holo::MaxJpegBytes;
    printf("%s frames=%u fps=%d maxFrame=%zu %s\n", ok ? "PASS" : "FAIL", frames, format.fps, largest, argv[i]);
    failures += !ok;
  }
  return failures ? 1 : 0;
}
