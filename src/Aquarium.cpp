#include "Aquarium.h"
#include <algorithm>
#include <cmath>
#include <cstring>

namespace holo {
namespace {
constexpr float Pi = 3.14159265f;
constexpr float TwoPi = 6.28318531f;

constexpr uint16_t rgb(int r, int g, int b) {
  return static_cast<uint16_t>(((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3));
}

constexpr uint32_t CycleMs = 24000;
constexpr float CoralX[] = {73, 166};
constexpr float CoralY = 221;
constexpr float TipY = CoralY - 26;

enum Color : uint8_t {
  Orange, Gold, Cyan, Aqua, Magenta, Pink, Violet, Lime, Teal, Blue, Sky, White, Coral, Sand, SandDim, Deep, Red, Rose,
  ColorCount
};
constexpr uint16_t Palette[ColorCount] = {
    rgb(255, 130, 20),  rgb(255, 220, 40),  rgb(30, 235, 255),  rgb(40, 255, 190), rgb(255, 50, 210),
    rgb(255, 120, 180), rgb(165, 100, 255), rgb(140, 255, 70),  rgb(0, 190, 140),  rgb(50, 120, 255),
    rgb(120, 200, 255), rgb(235, 250, 255), rgb(255, 90, 110),  rgb(215, 165, 70), rgb(125, 90, 45),
    rgb(25, 80, 160),   rgb(255, 60, 40), rgb(139, 52, 99)};

// Style byte: stroke width in quarter pixels, bit 7 adds a dim halo.
constexpr uint8_t Hair = 3, Thin = 4, Bold = 6, Heavy = 9;
constexpr uint8_t Halo = 0x80;
constexpr int HaloExtra = 28;   // Extra halo width in 1/16 pixel.
constexpr int HaloLevel = 7;    // Out of 32.

// Phase in radians from an integer period, so it stays exact however long the scene runs.
float phase(uint64_t t, uint32_t periodMs, float offset = 0.0f) {
  return static_cast<float>(static_cast<uint32_t>(t % periodMs)) * (TwoPi / static_cast<float>(periodMs)) + offset;
}

uint32_t next(uint32_t& state) {
  state ^= state << 13;
  state ^= state >> 17;
  state ^= state << 5;
  return state;
}
float unit(uint32_t& state) { return static_cast<float>(next(state) >> 8) * (1.0f / 16777216.0f); }

float clampf(float value, float low, float high) { return value < low ? low : value > high ? high : value; }

inline void blend(uint16_t& target, uint16_t color, int alpha) {
  if (alpha <= 0) return;
  if (alpha < 32) {
    uint32_t spread = (color | (static_cast<uint32_t>(color) << 16)) & 0x07E0F81FU;
    spread = ((spread * static_cast<uint32_t>(alpha)) >> 5) & 0x07E0F81FU;
    color = static_cast<uint16_t>(spread | (spread >> 16));
  }
  // Keep the brightest value per channel: crossing neon lines stay clean and order independent.
  const uint16_t old = target;
  const uint16_t r = std::max<uint16_t>(old & 0xF800, color & 0xF800);
  const uint16_t g = std::max<uint16_t>(old & 0x07E0, color & 0x07E0);
  const uint16_t b = std::max<uint16_t>(old & 0x001F, color & 0x001F);
  target = static_cast<uint16_t>(r | g | b);
}

// Anti-aliased thick segment in 16.16 fixed point, clipped to rows [top, top + rows).
void raster(uint16_t* pixels, int top, int x0, int y0, int x1, int y1, int width, uint16_t color, int level) {
  constexpr int Width = Aquarium::Size, Rows = Aquarium::StripRows;
  const int half = width << 11;  // width is in 1/16 pixel.
  int32_t ax = x0 * 4096, ay = y0 * 4096, bx = x1 * 4096, by = y1 * 4096;
  const auto cover = [half](int32_t center, int cell) {
    const int32_t low = std::max<int32_t>(center - half, (cell * 65536) - 0x8000);
    const int32_t high = std::min<int32_t>(center + half, (cell * 65536) + 0x8000);
    return high > low ? static_cast<int>((high - low) >> 11) : 0;  // 0..32
  };
  if (ax == bx && ay == by) {
    for (int y = (ay - half + 0x8000) >> 16; y <= (ay + half + 0x7FFF) >> 16; ++y) {
      if (y < top || y >= top + Rows) continue;
      for (int x = (ax - half + 0x8000) >> 16; x <= (ax + half + 0x7FFF) >> 16; ++x) {
        if (x < 0 || x >= Width) continue;
        blend(pixels[(y - top) * Width + x], color, (cover(ax, x) * cover(ay, y) * level) >> 10);
      }
    }
    return;
  }
  const bool steep = std::abs(by - ay) > std::abs(bx - ax);
  if (steep) { std::swap(ax, ay); std::swap(bx, by); }
  if (ax > bx) { std::swap(ax, bx); std::swap(ay, by); }
  const int32_t slope = bx == ax ? 0 : static_cast<int32_t>((static_cast<int64_t>(by - ay) * 65536) / (bx - ax));
  int first = (ax + 0x8000) >> 16;
  int last = (bx + 0x8000) >> 16;
  // The major axis is clipped to the screen, or to this strip for steep strokes.
  first = std::max(first, steep ? top : 0);
  last = std::min(last, steep ? top + Rows - 1 : Width - 1);
  for (int major = first; major <= last; ++major) {
    const int32_t center = ay + static_cast<int32_t>((static_cast<int64_t>((major << 16) - ax) * slope) >> 16);
    const int from = (center - half + 0x8000) >> 16, to = (center + half + 0x7FFF) >> 16;
    for (int minor = from; minor <= to; ++minor) {
      const int x = steep ? minor : major, y = steep ? major : minor;
      if (x < 0 || x >= Width || y < top || y >= top + Rows) continue;
      blend(pixels[(y - top) * Width + x], color, (cover(center, minor) * level) >> 5);
    }
  }
}

int halfSpan(uint8_t style) {  // Rows a stroke can reach beyond its endpoints, in 1/16 pixel.
  return ((style & ~Halo) * 4 + (style & Halo ? HaloExtra : 0)) / 2 + 16;
}
}  // namespace

Aquarium::Aquarium(uint32_t seed) { buildScenery(seed ? seed : 1); }

void Aquarium::line(float x0, float y0, float x1, float y1, uint8_t color, uint8_t style) {
  auto* list = buildingScenery_ ? scenery_ : moving_;
  size_t& count = buildingScenery_ ? sceneryCount_ : movingCount_;
  if (count >= (buildingScenery_ ? MaxScenery : MaxMoving)) {
    ++overflowed_;
    return;
  }
  const auto fixed = [](float value) { return static_cast<int16_t>(lroundf(clampf(value, -64.0f, 304.0f) * 16.0f)); };
  // Scene coordinates are upright. The panel content is mirrored vertically, as exported media is.
  const Stroke stroke{fixed(x0), fixed(Size - 1 - y0), fixed(x1), fixed(Size - 1 - y1), color, style};
  list[count++] = stroke;
}

void Aquarium::path(const Pose& pose, const float* points, int count, float scale, uint8_t color, uint8_t style,
                    bool closed, bool smooth) {
  const auto at = [&](float u, float v, float& x, float& y) {
    u *= scale * pose.facing;
    v *= scale;
    x = pose.x + u * pose.cosA - v * pose.sinA;
    y = pose.y + u * pose.sinA + v * pose.cosA;
  };
  const int segments = closed && count > 2 ? count : count - 1;
  const auto index = [&](int i) { return closed ? (i + count) % count : std::min(std::max(i, 0), count - 1); };
  for (int i = 0; i < segments; ++i) {
    const float* p1 = points + index(i) * 2;
    const float* p2 = points + index(i + 1) * 2;
    float x0, y0, x1, y1;
    at(p1[0], p1[1], x0, y0);
    at(p2[0], p2[1], x1, y1);
    if (!smooth) {
      line(x0, y0, x1, y1, color, style);
      continue;
    }
    // One Catmull-Rom midpoint per segment is enough to hide the corners at this size.
    const float* p0 = points + index(i - 1) * 2;
    const float* p3 = points + index(i + 2) * 2;
    float mx, my;
    at((9.0f * (p1[0] + p2[0]) - p0[0] - p3[0]) / 16.0f, (9.0f * (p1[1] + p2[1]) - p0[1] - p3[1]) / 16.0f, mx, my);
    line(x0, y0, mx, my, color, style);
    line(mx, my, x1, y1, color, style);
  }
}

void Aquarium::ring(float x, float y, float rx, float ry, float from, float to, int steps, uint8_t color,
                    uint8_t style) {
  float px = x + rx * cosf(from), py = y + ry * sinf(from);
  for (int i = 1; i <= steps; ++i) {
    const float a = from + (to - from) * static_cast<float>(i) / static_cast<float>(steps);
    const float nx = x + rx * cosf(a), ny = y + ry * sinf(a);
    line(px, py, nx, ny, color, style);
    px = nx;
    py = ny;
  }
}

void Aquarium::coral(float x, float y, float angle, float length, int depth, uint8_t color, uint32_t& random) {
  const float nx = x + cosf(angle) * length, ny = y + sinf(angle) * length;
  line(x, y, nx, ny, color, depth > 1 ? Bold : Thin);
  if (!depth) {
    dot(nx, ny, White, Thin);
    return;
  }
  coral(nx, ny, angle - 0.35f - unit(random) * 0.35f, length * 0.76f, depth - 1, color, random);
  coral(nx, ny, angle + 0.35f + unit(random) * 0.35f, length * 0.76f, depth - 1, color, random);
}

void Aquarium::buildScenery(uint32_t seed) {
  buildingScenery_ = true;
  uint32_t random = seed;
  for (float x : CoralX) {
    coral(x, CoralY, -Pi * .5f, 9, 3, Coral, random);
    line(x, CoralY, x + 2, TipY, Coral, Bold);
    dot(x + 2, TipY, White, Thin);
  }
  coral(205, 218, -Pi * 0.55f, 8, 2, Violet, random);
  // Brain coral: nested domes with a few ridges.
  for (int i = 0; i < 3; ++i) {
    ring(96, 219, 22.0f - i * 6.5f, 15.0f - i * 4.5f, Pi, TwoPi, 10 - i * 2, i == 1 ? Gold : Orange, Thin);
  }
  // Tube coral.
  for (int i = 0; i < 4; ++i) {
    const float x = 124.0f + i * 6.0f, height = 9.0f + unit(random) * 12.0f;
    line(x, 219, x - 1.0f, 219 - height, Aqua, Bold);
    ring(x - 1.0f, 219 - height - 1.5f, 2.2f, 1.5f, 0, TwoPi, 6, White, Hair);
  }
  for (int i = 0; i < 110; ++i) {
    const float x = unit(random) * 238.0f + 1.0f;
    const float y = (i % 3 ? 232.f : 218.f) + unit(random) * 5.0f - 2.0f * sinf(x * 0.045f);
    dot(x, y, unit(random) > 0.55f ? Sand : SandDim, unit(random) > 0.8f ? Bold : Thin);
  }
  buildingScenery_ = false;
}

void Aquarium::fishShape(const Pose& pose, int species, float length, float wag, uint8_t body, uint8_t fin,
                         uint8_t accent) {
  // Lateral tail beats change projected length, while the fins follow with a lag.
  const float yaw = (species == 2 ? 1.23f : .98f) * sinf(wag - 1.8f);
  const float span = cosf(yaw) * (1 + .12f * sinf(yaw));
  const float flap = sinf(wag - .5f) * .045f;
  const auto eye = [&](float u, float v, float radius) {
    const float x = u * length * pose.facing, y = v * length;
    const float cx = pose.x + x * pose.cosA - y * pose.sinA, cy = pose.y + x * pose.sinA + y * pose.cosA;
    if (radius > 1.4f) ring(cx, cy, radius, radius, 0, TwoPi, 8, White, Hair);
    dot(cx, cy, White, radius > 1.4f ? Bold : Thin);
  };
  if (species == 0) {  // Rounded reef fish with a split tail.
    const float outline[] = {0.50f, 0.02f,  0.40f, -0.18f, 0.20f, -0.30f, -0.04f, -0.31f, -0.26f, -0.19f, -0.40f, -0.03f,
                             -0.40f, 0.05f, -0.24f, 0.21f,  -0.02f, 0.31f, 0.22f,  0.29f,  0.41f,  0.17f};
    const float tip = -.4f - .30f * span;
    const float tail[] = {-.4f,-.03f, -.4f-.16f*span,-.2f, tip,-.28f, -.4f-.19f*span,0,
                          tip,.3f, -.4f-.16f*span,.22f, -.4f,.05f};
    const float dorsal[] = {0.16f, -0.31f, 0.00f, -0.47f + flap, -0.19f, -0.43f + flap, -0.22f, -0.22f};
    const float pectoral[] = {0.12f, 0.08f, -0.05f, 0.14f + flap, -0.09f, 0.25f + flap, 0.08f, 0.17f};
    const float gill[] = {0.24f, -0.25f, 0.18f, -0.08f, 0.18f, 0.09f, 0.25f, 0.24f};
    const float stripe1[] = {0.04f, -0.29f, -0.03f, -0.10f, -0.03f, 0.12f, 0.04f, 0.28f};
    const float stripe2[] = {-0.17f, -0.22f, -0.23f, -0.02f, -0.17f, 0.22f};
    path(pose, outline, 11, length, body, Bold | Halo, true, true);
    path(pose, tail, 7, length, fin, Thin | Halo);
    path(pose, dorsal, 4, length, fin, Thin);
    path(pose, pectoral, 4, length, fin, Thin, true);
    path(pose, gill, 4, length, accent, Hair, false, true);
    path(pose, stripe1, 4, length, accent, Thin, false, true);
    path(pose, stripe2, 3, length, accent, Thin);
    eye(0.32f, -0.08f, length * 0.062f);
  } else if (species == 1) {  // Angelfish with long trailing fins.
    const float outline[] = {0.40f, 0.02f, 0.24f, -0.22f, 0.04f, -0.41f, -0.14f, -0.30f, -0.30f, -0.07f,
                             -0.30f, 0.07f, -0.14f, 0.30f, 0.04f, 0.41f, 0.24f, 0.22f};
    const float dorsal[] = {0.04f, -0.41f, -0.18f, -0.63f, -0.50f, -0.78f + flap, -0.24f, -0.46f, -0.14f, -0.30f};
    const float anal[] = {0.04f, 0.41f, -0.18f, 0.63f, -0.50f, 0.78f + flap, -0.24f, 0.46f, -0.14f, 0.30f};
    const float tip = -.3f - .28f * span;
    const float tail[] = {-.3f,-.07f, tip,-.22f, -.3f-.2f*span,0, tip,.22f, -.3f,.07f};
    const float feeler[] = {0.12f, 0.33f, 0.02f, 0.55f + flap, -0.12f, 0.70f + flap};
    const float band1[] = {0.10f, -0.35f, 0.04f, -0.12f, 0.04f, 0.14f, 0.10f, 0.35f};
    const float band2[] = {-0.12f, -0.31f, -0.17f, -0.05f, -0.12f, 0.30f};
    path(pose, outline, 9, length, body, Bold | Halo, true, true);
    path(pose, dorsal, 5, length, fin, Thin | Halo, false, true);
    path(pose, anal, 5, length, fin, Thin | Halo, false, true);
    path(pose, tail, 5, length, fin, Thin);
    path(pose, feeler, 3, length, fin, Hair);
    path(pose, band1, 4, length, accent, Thin, false, true);
    path(pose, band2, 3, length, accent, Thin);
    eye(0.24f, -0.06f, length * 0.062f);
  } else {  // Slim schooling fish.
    const float outline[] = {0.50f, 0.0f, 0.26f, -0.18f, -0.08f, -0.17f, -0.36f, -0.02f, -0.08f, 0.16f, 0.26f, 0.17f};
    const float tip = -.36f - .38f * span;
    const float tail[] = {-.36f,-.02f, tip,-.22f, -.36f-.24f*span,0, tip,.2f, -.36f,-.02f};
    const float stripe[] = {0.24f, 0.01f, -0.26f, -0.02f};
    path(pose, outline, 6, length, body, Thin | Halo, true);
    path(pose, tail, 5, length, fin, Thin);
    path(pose, stripe, 2, length, accent, Hair);
    eye(0.28f, -0.04f, length * 0.05f);
  }
}

namespace {
float smooth(float value) {
  const float u = clampf(value, 0, 1);
  return u * u * (3 - 2 * u);
}

float clearance(uint64_t t) {
  return smooth((4500 - fabsf(static_cast<float>(t % CycleMs) - 5000)) / 2000);
}

// Stateless waypoints retain the same position after pause, seek or dropped frames.
float wander(uint64_t t, uint32_t period, uint32_t seed) {
  const auto sample = [seed](uint32_t step) {
    uint32_t state = step * 0x9e3779b9U + seed * 0x85ebca6bU + 1;
    return 2 * unit(state) - 1;
  };
  const uint32_t step = t / period;
  const float mix = smooth(static_cast<float>(t % period) / period);
  return sample(step) * (1 - mix) + sample(step + 1) * mix;
}

struct FishSpec {
  uint8_t species, body, fin, accent;
  float length, x, y, ax, ay;
  uint32_t periodX, periodY, wag;
  float px, py;
};
constexpr FishSpec Fish[] = {
    {0, Orange, Gold, White, 50, 114, 116, 30, 6, 23000, 11300, 760, -.55f, .1f},
    {1, Gold, Magenta, Cyan, 40, 162, 148, 30, 5, 31000, 13700, 920, 2.6f, 4},
    {0, Cyan, Blue, Lime, 33, 203, 38, 11, 8, 15000, 9100, 640, 5.8f, 4},
    {1, Magenta, Violet, White, 25, 54, 163, 15, 8, 25000, 8300, 700, 3, 5.3f},
};
struct Point { float x, y; };

Point reefPosition(uint64_t t, int index) {
  const auto& s = Fish[index];
  const float a = phase(t, s.periodX, s.px) + .7f * wander(t, 5000, index);
  const float b = phase(t, s.periodY, s.py);
  const float drift = wander(t, 4700, index + 8);
  Point p{s.x + s.ax * (sinf(a) + .45f * drift), s.y + s.ay * sinf(b) + 11 * wander(t, 3800, index + 16)};
  if (index < 2) {
    const float lane = index == 0 ? 97 : 177;
    const float weight = clearance(t);
    p.x += (lane + 12 * sinf(a) + 5 * drift - p.x) * weight;
    p.y += (157 + 6 * sinf(b) - p.y) * weight;
  }
  return p;
}

float turtleX(uint64_t t) { return 116 + 80 * sinf(phase(t, 52000, 5.4f)); }

void feed(uint64_t t, int index, Point& p, float& facing, float& pitch) {
  constexpr int order[] = {2, 0, 1, 3};
  const uint64_t lap = t / CycleMs;
  if (index != order[lap % 4]) return;
  const uint32_t delay = 13000 + static_cast<int>(1500 * wander(lap, 1, 63));
  const uint32_t ms = t % CycleMs;
  if (ms < delay || ms > delay + 8000) return;
  const uint64_t start = t - ms + delay;
  const float seconds = (ms - delay) * .001f;
  const bool left = turtleX(start + 4000) > 120;
  const float tip = CoralX[left ? 0 : 1] + 2;
  const float direction = reefPosition(start, index).x > tip ? -1 : 1;
  const float dip = .5f - .5f * cosf(TwoPi * clampf(seconds - 2.8f, 0, 2.4f) / .8f);
  const float angle = .75f + .32f * dip;
  const float reach = Fish[index].length * (Fish[index].species ? .4f : .5f) + 7 * (1 - dip);
  const float weight = smooth(std::min(seconds, 8 - seconds) / 2.8f);
  const float lift = smooth((seconds - 5.2f) / .85f);
  const Point back = reefPosition(start + 8000, index);
  const float exitAngle = atan2f(back.y - TipY, fabsf(back.x - tip) + 4);
  const float exitDirection = back.x > tip ? 1 : -1;
  p.x += (tip - direction * reach * cosf(angle) - p.x) * weight;
  p.y += (TipY - reach * sinf(angle) - p.y) * weight;
  float steer = weight;
  if (index == 2) {
    const float arc = 4 * weight * (1 - weight);
    p.x += (left ? 16 : -35) * arc;
    steer += (1 - steer) * arc;
  }
  facing += (direction + (exitDirection - direction) * lift - facing) * steer;
  pitch += (angle + (exitAngle - angle) * lift - pitch) * steer;
}
}  // namespace

void Aquarium::fish(uint64_t t, int index) {
  const auto& s = Fish[index];
  Point p = reefPosition(t, index);
  const Point before = reefPosition(t > 300 ? t - 300 : 0, index);
  const Point after = reefPosition(t + 300, index);
  const float vx = after.x - before.x;
  float facing = tanhf(vx / 1.65f);
  float pitch = .55f * atan2f(after.y - before.y, fabsf(vx) + 2);
  feed(t, index, p, facing, pitch);
  const float angle = pitch * facing;
  const float width = copysignf(.45f + .55f * fabsf(facing), facing);
  const Pose pose{p.x, p.y, width, cosf(angle), sinf(angle)};
  const float wag = phase(t, s.wag, index) + 1.4f * sinf(phase(t, 5700, index));
  fishShape(pose, s.species, s.length, wag, s.body, s.fin, s.accent);
}

void Aquarium::school(uint64_t t) {
  for (int i = 0; i < 4; ++i) {
    const uint64_t local = t > 260U * i ? t - 260U * i : 0;
    const float spread = 1 - clearance(local);
    const float a = phase(local, 15000, 2.95f) + .45f * wander(local, 5000, 25);
    const float x = 108 + (i - 1.5f) * (11 + 1.5f * sinf(phase(local, 8976, i)))
                    + spread * (34 * sinf(a) + 18 * wander(local, 4000, 26));
    const float y = 83 + (i % 2 ? 6 : -6) + 2 * sinf(phase(local, 7392, i))
                    + spread * (7 * sinf(phase(local, 6614)) + 6 * wander(local, 3000, 27));
    const float facing = copysignf(clampf(fabsf(cosf(a)) * 3, .4f, 1), cosf(a));
    const float tilt = .22f * cosf(phase(local, 6614)) * facing * spread;
    fishShape({x, y, facing, cosf(tilt), sinf(tilt)}, 2, 14, phase(t, 480 + i * 30, i), Sky, Cyan, White);
  }
}


void Aquarium::dolphin(uint64_t t) {
  const float seconds = (t % CycleMs) * .001f;
  const float progress = clampf((seconds - 2) / 6, 0, 1);
  const float travel = TwoPi * (seconds - 2 - progress * 6) / 18;
  const float angle = TwoPi * progress - .62f * sinf(TwoPi * progress);
  const float bank = .5f * (1 - cosf(angle));
  const float beat = phase(t, 1800) + .25f * sinf(2 * travel);
  const float facing = tanhf(3.3f * cosf(travel));
  const float nearSide = facing < 0 ? -1 : 1;
  const float turn = sqrtf(std::max(0.f, 1 - facing * facing));
  const float avoid = clearance(t);
  const float scale = 1 - .18f * avoid;
  const float rotation = angle + facing * (.15f * cosf(3 * travel) * (1 - avoid) + .04f * cosf(beat));
  const Pose pose{108 + 45 * sinf(travel) + 41 * sinf(angle),
                  44 + 4 * sinf(3 * travel) + sinf(beat) + 80 * bank, 1, cosf(rotation), sinf(rotation)};

  // Project each body section along the curved spine, then rotate the whole loop.
  struct Section { float u, radius, belly; };
  static constexpr Section sections[] = {
      {-42, 1.4f, 1}, {-30, 4.5f, .92f}, {-16, 8, .74f}, {0, 11.5f, .6f}, {16, 12.5f, .54f},
      {26, 11.4f, .5f}, {33, 8.4f, .39f}, {38, 3.6f, .18f}, {49, 2.4f, .1f}, {51, 0, 0}};
  constexpr int count = sizeof(sections) / sizeof(sections[0]);
  Point spine[count];
  for (int i = 0; i < count; ++i) {
    const float u = sections[i].u;
    const float heading = tanhf(3.3f * cosf(travel + .002f * u));
    const float dive = sqrtf(std::max(0.f, 1 - heading * heading));
    const float offset = std::min(u, 32.f) - 16;
    const float arch = .0035f * offset * offset - 4 + bank * .004f * u * u;
    const float amplitude = 1 - u / 54;
    const float kick = amplitude * amplitude * 1.6f * sinf(beat + u / 29);
    spine[i] = {u * heading, u * .53f * dive + (arch + kick) * (1 - .85f * dive)};
  }
  const auto tangent = [&](int i) {
    const Point a = spine[i ? i - 1 : 0], b = spine[std::min(i + 1, count - 1)];
    return atan2f(b.y - a.y, b.x - a.x);
  };
  float upper[2 * count], lower[2 * count], belly[2 * count];
  for (int i = 0; i < count; ++i) {
    const float a = tangent(i);
    const float dx = sections[i].radius * sinf(a), dy = sections[i].radius * cosf(a);
    upper[2*i] = spine[i].x + dx;
    upper[2*i+1] = spine[i].y - dy;
    lower[2*i] = spine[i].x - dx;
    lower[2*i+1] = spine[i].y + dy;
    const float offset = nearSide * (.5f + .5f * sections[i].belly);
    belly[2*i] = spine[i].x - dx * offset;
    belly[2*i+1] = spine[i].y + dy * offset;
  }
  if (fabsf(facing) > .6f) {
    path(pose, belly + 2, 7, scale, Rose, 14);
    path(pose, belly + 14, 3, scale, Pink, Hair);
  }
  path(pose, upper, count, scale, Pink, Bold | Halo, false, true);
  path(pose, lower, count, scale, Pink, Bold | Halo, false, true);

  const auto anchor = [&](int i, float tilt) {
    const float x = spine[i].x * scale, y = spine[i].y * scale;
    const float a = rotation + tangent(i) + tilt;
    return Pose{pose.x + x * pose.cosA - y * pose.sinA, pose.y + x * pose.sinA + y * pose.cosA,
                1, cosf(a), sinf(a)};
  };
  const float tail[] = {0,0, -8,-9, -21,-12, -16,-5, -14,0, -16,5, -21,12, -8,9};
  path(anchor(0, .18f * sinf(beat - 2)), tail, 8, scale * (1 - .32f * turn), Pink, Bold, true);
  const float dorsal[] = {-10, -7*facing, -13, -16*facing, -21, -20*facing, -9, -20*facing, 4, -16*facing, 10, -10*facing};
  if (fabsf(facing) > .35f) path(anchor(3, 0), dorsal, 6, scale, Pink, Bold);
  for (int side : {-1, 1}) {
    if (side != nearSide && turn < .85f) continue;
    const float reach = side * (20 + 4 * turn);
    const float fin[] = {0, 5.f*side, -5, reach*.7f, -17, reach, -12, 10.f*side, -10, 6.f*side, -5, 4.f*side};
    path(anchor(4, .09f * sinf(beat - .4f)), fin, 6, scale, Pink, Thin, true);
    const Pose eye = anchor(5, 0);
    const float offset = -side * (3 + 4 * turn) * scale;
    dot(eye.x - offset * eye.sinA, eye.y + offset * eye.cosA, Pink, Heavy);
  }
}

void Aquarium::swordfish(uint64_t t) {
  const uint64_t lap = t / CycleMs;
  const float start = lap ? 14 + 4 * wander(lap, 1, 41) : 10;
  const float progress = ((t % CycleMs) * .001f - start) / 1.5f;
  if (progress < 0 || progress > 1) return;
  const float direction = lap % 2 ? -1 : 1;
  const float rise = lap ? 17 * wander(lap, 1, 43) : -10;
  const float height = lap ? 106 + 25 * wander(lap, 1, 42) : 99;
  const float tilt = direction * atan2f(rise - 8 * Pi * cosf(Pi * progress), 356);
  const Pose pose{120 + direction * (progress - .5f) * 356,
                  height + rise * (progress - .5f) - 8 * sinf(Pi * progress),
                  direction, cosf(tilt), sinf(tilt)};
  const float tip = -25 - 14 * cosf(.88f * sinf(phase(t, 320)));
  const float tail[] = {-25,0, -30,-9, tip,-15, -33,0, tip,15, -30,9};
  const float body[] = {-25,0, -8,-4, 5,-7, 13,-6, 22,-2, 53,-4, 21,0, 11,5, 0,5, -14,2};
  const float dorsal[] = {-7,-4, -8,-10, -13,-16, -2,-13, 9,-5};
  const float fin[] = {7,1, -1,8, -13,11, 1,1};
  path(pose, tail, 6, 1, Blue, Bold, true);
  path(pose, body, 10, 1, Sky, Bold | Halo, true);
  path(pose, dorsal, 5, 1, Blue, Bold);
  path(pose, fin, 4, 1, Blue, Thin, true);
  dot(pose.x + 15 * direction, pose.y - 2 + 15 * direction * pose.sinA, White, Heavy);
}

void Aquarium::crab(uint64_t t, float home, float range, float size, uint32_t period, float offset, uint8_t color) {
  const float travel = phase(t, period, offset), stride = phase(t, 620, offset);
  const float speed = fabsf(cosf(travel));
  const float x = home + range * sinf(travel);
  const float y = 232 + 1.4f * sinf(x / 9) - size * (6 + .6f * speed * cosf(2 * stride));
  ring(x, y, 8 * size, 5 * size, 0, TwoPi, 10, color, Bold);
  for (int side : {-1, 1}) {
    const Pose pose{x, y, static_cast<float>(side), 1, 0};
    for (int i = 0; i < 4; ++i) {
      const float step = stride + i * Pi + side * Pi / 2;
      const float lift = 2 * speed * std::max(0.f, sinf(step));
      const float leg[] = {5.f-i,1, 11-1.9f*i, i-.5f-lift, 14-2.5f*i+side*1.6f*speed*cosf(step),6-lift};
      path(pose, leg, 3, size, color, Thin);
    }
    const float claw = 12 + 1.6f * sinf(phase(t, 3700, offset + side));
    const float arm[] = {7,0, claw,-4, claw-3,-10, claw,-7, claw+3,-12, claw+4,-6, claw,-4};
    path(pose, arm, 7, size, color, Thin);
    line(x + side*3*size, y-4*size, x + side*4*size, y-7*size, color, Thin);
    dot(x + side*4*size, y-7*size, White, Heavy);
  }
}


void Aquarium::jellyfish(uint64_t t, int index) {
  const bool first = index == 0;
  const float radius = first ? 19.0f : 13.0f;
  const uint8_t body = first ? Pink : Violet, inner = first ? Magenta : Sky;
  const float beat = phase(t, first ? 2600 : 2100, first ? 0.0f : 1.9f);
  const float pulse = sinf(beat);
  const float x = (first ? 209.0f : 26.0f) + (first ? 7.0f : 8.0f) * sinf(phase(t, first ? 29000 : 22000, index * 2.0f));
  const float y = (first ? 89.0f : 124.0f) + 10.0f * sinf(phase(t, first ? 17000 : 14300, index * 3.1f)) - 3.0f * pulse;
  const float rx = radius * (1.0f + 0.13f * pulse), ry = radius * (0.82f - 0.12f * pulse);
  ring(x, y, rx, ry, Pi, TwoPi, 12, body, Bold | Halo);
  ring(x, y - 1.0f, rx * 0.62f, ry * 0.60f, Pi * 1.08f, Pi * 1.92f, 7, inner, Thin);
  // Scalloped rim.
  for (int i = 0; i < 4; ++i) {
    const float step = rx * 0.5f, left = x - rx + step * i;
    line(left, y, left + step * 0.5f, y + 3.0f, body, Thin);
    line(left + step * 0.5f, y + 3.0f, left + step, y, body, Thin);
  }
  const int tentacles = first ? 5 : 4;
  for (int i = 0; i < tentacles; ++i) {
    float px = x - rx * 0.72f + rx * 1.44f * i / (tentacles - 1), py = y + 3.0f;
    const float root = px;
    const float reach = radius * (0.30f - 0.025f * pulse) * (i & 1 ? 1.15f : 0.92f);
    for (int k = 1; k <= 7; ++k) {
      const float nx = root + sinf(beat - k * 0.75f + i * 1.3f) * (0.6f + k * 0.55f);
      const float ny = y + 3.0f + reach * k;
      line(px, py, nx, ny, k > 4 ? inner : body, k > 4 ? Hair : Thin);
      px = nx;
      py = ny;
    }
  }
}

void Aquarium::turtle(uint64_t t) {
  const float phx = phase(t, 52000, 5.4f), phy = phase(t, 15700, 0.8f);
  const float heading = cosf(phx);
  float facing = clampf(heading * 4.0f, -1.0f, 1.0f);
  if (std::fabs(facing) < 0.14f) facing = heading < 0 ? -0.14f : 0.14f;
  const float stroke = sinf(phase(t, 2400));
  const float tilt = cosf(phy) * 0.10f * facing;
  const Pose pose{turtleX(t), 190 + 9 * sinf(phy), facing, cosf(tilt), sinf(tilt)};
  constexpr float S = 29.0f;
  const float shell[] = {0.78f, 0.12f, 0.66f, -0.18f, 0.42f, -0.40f, 0.10f, -0.52f, -0.24f, -0.49f,
                         -0.55f, -0.33f, -0.76f, -0.08f, -0.80f, 0.12f, -0.45f, 0.20f, 0.00f, 0.23f, 0.45f, 0.20f};
  const float hex[] = {0.24f, -0.12f, 0.10f, -0.31f, -0.18f, -0.31f, -0.32f, -0.12f, -0.18f, 0.06f, 0.10f, 0.06f};
  const float spoke1[] = {0.24f, -0.12f, 0.66f, -0.17f};
  const float spoke2[] = {0.10f, -0.31f, 0.22f, -0.49f};
  const float spoke3[] = {-0.18f, -0.31f, -0.30f, -0.47f};
  const float spoke4[] = {-0.32f, -0.12f, -0.73f, -0.12f};
  const float spoke5[] = {-0.18f, 0.06f, -0.30f, 0.21f};
  const float spoke6[] = {0.10f, 0.06f, 0.24f, 0.22f};
  const float head[] = {0.79f, 0.02f, 0.98f, -0.16f, 1.18f, -0.17f, 1.32f, -0.03f, 1.27f, 0.12f, 1.05f, 0.18f, 0.78f, 0.14f};
  const float tail[] = {-0.80f, 0.08f, -1.02f, 0.17f, -0.76f, 0.17f};
  const float front[] = {0.52f, 0.20f, 0.46f - stroke * 0.16f, 0.50f + stroke * 0.14f,
                         0.12f - stroke * 0.42f, 0.78f + stroke * 0.10f, 0.20f - stroke * 0.20f, 0.46f, 0.24f, 0.22f};
  const float rear[] = {-0.48f, 0.20f, -0.66f + stroke * 0.12f, 0.46f - stroke * 0.08f,
                        -0.94f + stroke * 0.24f, 0.52f - stroke * 0.12f, -0.70f, 0.18f};
  const float farFront[] = {0.62f, 0.17f, 0.82f + stroke * 0.14f, 0.46f - stroke * 0.12f, 0.50f, 0.22f};
  path(pose, shell, 11, S, Lime, Bold | Halo, true, true);
  path(pose, hex, 6, S, Gold, Thin, true);
  for (const auto* spoke : {spoke1, spoke2, spoke3, spoke4, spoke5, spoke6}) path(pose, spoke, 2, S, Gold, Hair);
  path(pose, head, 7, S, Aqua, Thin | Halo, false, true);
  path(pose, front, 5, S, Aqua, Thin | Halo);
  path(pose, rear, 4, S, Aqua, Thin);
  path(pose, farFront, 3, S, Teal, Thin);
  path(pose, tail, 3, S, Aqua, Hair);
  const float eyeU = 1.15f * S * pose.facing, eyeV = -0.05f * S;
  dot(pose.x + eyeU * pose.cosA - eyeV * pose.sinA, pose.y + eyeU * pose.sinA + eyeV * pose.cosA, White, Bold);
}

void Aquarium::bubbles(uint64_t t) {
  for (int i = 0; i < 14; ++i) {
    // Three vents; every bubble is a fixed slot that rises, vanishes and starts again.
    const float vent = i % 3 == 0 ? 66.0f : i % 3 == 1 ? 150.0f : 218.0f;
    const uint32_t period = 7000 + (i * 977) % 5200;
    const float rise = static_cast<float>(static_cast<uint32_t>((t + i * 1733) % period)) / period;
    if (rise > 0.94f) continue;
    const float y = 224.0f - rise * 220.0f;
    const float x = vent + ((i * 5) % 11 - 5) + 3.5f * sinf(phase(t, 1900 + i * 71, i * 1.3f));
    const float r = 1.2f + (i % 4) * 0.55f + rise * 1.1f;
    ring(x, y, r, r, 0, TwoPi, r > 2.6f ? 8 : 6, Sky, Hair);
    if (r > 2.2f) dot(x - r * 0.35f, y - r * 0.35f, White, Thin);
  }
}

void Aquarium::weeds(uint64_t t) {
  struct Strand { float x, height; uint8_t color; };
  static constexpr Strand strands[] = {{9, 38, Teal}, {23, 28, Lime}, {48, 22, Teal},
                                       {187, 24, Lime}, {222, 42, Teal}, {232, 30, Lime}};
  int index = 0;
  for (const auto& strand : strands) {
    const float sway = phase(t, 4300, index * 1.4f);
    float px = strand.x, py = 219;
    for (int k = 1; k <= 8; ++k) {
      const float h = k / 8.0f;
      const float x = strand.x + sinf(sway + k * 0.62f) * (1.5f + h * 7.0f);
      const float y = 219 - h * strand.height;
      line(px, py, x, y, strand.color, k < 5 ? Bold : Thin);
      if (k == 3 || k == 5) line(x, y, x + (k == 3 ? 6.0f : -5.0f), y - 5.0f, strand.color, Hair);
      px = x;
      py = y;
    }
    ++index;
  }
}

void Aquarium::surface(uint64_t t) {
  const float a = phase(t, 3600), b = phase(t, 2500);
  float previous = 0, previousLow = 0;
  for (int i = 0; i <= 24; ++i) {
    const float x = i * 10.0f;
    const float y = 7.0f + 2.4f * sinf(x * 0.065f + a) + 1.3f * sinf(x * 0.16f - b);
    const float low = 15.0f + 2.0f * sinf(x * 0.052f - a + 1.7f);
    if (i) {
      line(x - 10.0f, previous, x, y, Blue, Thin);
      if (i % 3 != 0) line(x - 10.0f, previousLow, x, low, Deep, Thin);
    }
    previous = y;
    previousLow = low;
  }
}

void Aquarium::update(uint64_t sceneMs) {
  movingCount_ = 0;
  surface(sceneMs);
  weeds(sceneMs);
  for (int i = 0; i < 2; ++i) jellyfish(sceneMs, i);
  turtle(sceneMs);
  for (int i = 0; i < 4; ++i) fish(sceneMs, i);
  school(sceneMs);
  dolphin(sceneMs);
  swordfish(sceneMs);
  crab(sceneMs, 38, 20, .75f, 17000, -.4f, Coral);
  crab(sceneMs, 116, 22, 1, 23000, .3f, Red);
  crab(sceneMs, 202, 18, .82f, 19000, 2.2f, Orange);
  bubbles(sceneMs);
}

void Aquarium::render(int strip, uint16_t* pixels) const {
  const int top = strip * StripRows;
  std::memset(pixels, 0, Size * StripRows * sizeof(uint16_t));
  const auto draw = [&](const Stroke* list, size_t count) {
    for (size_t i = 0; i < count; ++i) {
      const Stroke& s = list[i];
      const int span = halfSpan(s.style);
      if ((std::max(s.y0, s.y1) + span) >> 4 < top || (std::min(s.y0, s.y1) - span) >> 4 >= top + StripRows) continue;
      const uint16_t color = Palette[s.color];
      const int width = (s.style & ~Halo) * 4;
      if (s.style & Halo) raster(pixels, top, s.x0, s.y0, s.x1, s.y1, width + HaloExtra, color, HaloLevel);
      raster(pixels, top, s.x0, s.y0, s.x1, s.y1, width, color, 32);
    }
  };
  draw(scenery_, sceneryCount_);
  draw(moving_, movingCount_);
  for (int i = 0; i < Size * StripRows; ++i) {
    uint16_t value = pixels[i];
    if (!value) continue;
    value = static_cast<uint16_t>((value << 8) | (value >> 8));
    // Same dark-green/dark-red RGB565 trap guard as the JPEG strip path.
    pixels[i] = ((value & 0x9FFFU) == 0 || value == 0x0008U) ? 0 : value;
  }
}
}  // namespace holo
