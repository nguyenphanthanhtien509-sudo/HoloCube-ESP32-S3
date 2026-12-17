#pragma once

#include <cstddef>
#include <cstdint>

namespace holo {
// Procedural neon aquarium. No display, file or RTOS dependency: update() turns a scene time
// into a list of strokes, render() rasterizes one 240x16 strip of that list.
class Aquarium {
 public:
  static constexpr int Size = 240;
  static constexpr int StripRows = 16;
  static constexpr int Strips = Size / StripRows;
  static constexpr size_t MaxScenery = 240;
  static constexpr size_t MaxMoving = 896;

  explicit Aquarium(uint32_t seed = 0x484f4c4fU);
  // The whole frame is a function of the scene time, so any frame can be reproduced.
  void update(uint64_t sceneMs);
  // Writes Size x StripRows pixels in the panel's big-endian RGB565 order.
  void render(int strip, uint16_t* pixels) const;

  size_t sceneryCount() const { return sceneryCount_; }
  size_t movingCount() const { return movingCount_; }
  uint32_t overflowed() const { return overflowed_; }

 private:
  // Endpoints in 1/16 pixel, already mirrored for the Pepper's Ghost prism.
  struct Stroke {
    int16_t x0, y0, x1, y1;
    uint8_t color, style;
  };
  struct Pose {
    float x, y, facing, cosA, sinA;
  };

  void buildScenery(uint32_t seed);
  void coral(float x, float y, float angle, float length, int depth, uint8_t color, uint32_t& random);
  void fish(uint64_t t, int index);
  void school(uint64_t t);
  void dolphin(uint64_t t);
  void swordfish(uint64_t t);
  void crab(uint64_t t, float home, float range, float size, uint32_t period, float offset, uint8_t color);
  void fishShape(const Pose& pose, int species, float length, float wag, uint8_t body, uint8_t fin, uint8_t accent);
  void jellyfish(uint64_t t, int index);
  void turtle(uint64_t t);
  void bubbles(uint64_t t);
  void weeds(uint64_t t);
  void surface(uint64_t t);
  void line(float x0, float y0, float x1, float y1, uint8_t color, uint8_t style);
  void dot(float x, float y, uint8_t color, uint8_t style) { line(x, y, x, y, color, style); }
  void path(const Pose& pose, const float* points, int count, float scale, uint8_t color, uint8_t style,
            bool closed = false, bool smooth = false);
  void ring(float x, float y, float rx, float ry, float from, float to, int steps, uint8_t color, uint8_t style);

  Stroke scenery_[MaxScenery];
  Stroke moving_[MaxMoving];
  size_t sceneryCount_ = 0, movingCount_ = 0;
  uint32_t overflowed_ = 0;
  bool buildingScenery_ = false;
};
}  // namespace holo
