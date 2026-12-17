#include "StatusDisplay.h"

#ifndef HOLOCUBE_N16R8
#include "Network.h"
#include "Playback.h"
#include "Thermal.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <esp_heap_caps.h>

namespace holo {
namespace {
constexpr uint16_t rgb(unsigned r, unsigned g, unsigned b) {
  return ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
}
constexpr auto Teal = rgb(60, 238, 219);
constexpr auto Green = rgb(69, 231, 142);
constexpr auto Amber = rgb(255, 202, 83);
constexpr auto Orange = rgb(255, 137, 66);
constexpr auto Red = rgb(255, 69, 87);
constexpr auto Label = rgb(125, 208, 206);
constexpr auto Rule = rgb(19, 100, 104);
constexpr auto Track = rgb(14, 62, 66);
constexpr int NoTemperature = INT16_MIN;
constexpr int GaugeX = FrameSize / 2;
constexpr int GaugeY = 87;
constexpr float GaugeRadius = 46;
constexpr float StrokeRadius = 2.25f;
constexpr float EdgeRadius = StrokeRadius + 0.5f;
constexpr int GaugeExtent = 49;
constexpr float ArcStartDegrees = 140;
constexpr float ArcSweepDegrees = 260;
constexpr float ArcMinC = 25;
constexpr float ThermalLimit = HOLOCUBE_THERMAL_SHUTDOWN_C;
constexpr uint8_t VerticalMirror = 4;  // LovyanGFX's vertical reflection flag.

struct Point { float x, y; };
constexpr Point ArcEnd{0.76604444f, 0.64278761f};  // cos(40°), sin(40°)
constexpr Point ArcStart{-ArcEnd.x, ArcEnd.y};
constexpr int GaugeBottom = GaugeY + static_cast<int>(GaugeRadius * ArcEnd.y + EdgeRadius);
constexpr int TemperatureY = GaugeY - 13;  // Font4 is 26 px high.
constexpr int TemperatureRight = GaugeX + 25;  // A two-digit value with one decimal is 49 px wide.
constexpr int StateY = GaugeBottom + 1;

struct ArcSegment {
  Point end;
  bool major;
  bool visible;
};
constexpr ArcSegment FullArc{ArcEnd, true, true};

enum Metric { Fps, ApIp, Sram, Psram, MediaFree, Uptime };
constexpr const char* MetricLabels[] = {"FPS", "IP", "SRAM FREE", "PSRAM FREE", "MEDIA FREE", "UPTIME"};
constexpr int IpWidth = 15 * 6;  // Font0 advances six pixels per digit or dot.

int metricX(Metric metric) {
  if (metric == ApIp) return FrameSize - 28 - IpWidth;
  return (metric & 1) ? 134 : 28;
}
int metricY(Metric metric) { return 142 + (metric / 2) * 29; }

void text(Screen& screen, const char* value, int x, int y, uint16_t color,
          const lgfx::IFont* font = &lgfx::fonts::Font2) {
  screen.setTextColor(color, TFT_BLACK);
  screen.drawString(value, x, y, font);
}

void centered(Screen& screen, const char* value, int y, uint16_t color,
              const lgfx::IFont* font = &lgfx::fonts::Font2) {
  screen.setTextColor(color, TFT_BLACK);
  screen.drawCenterString(value, FrameSize / 2, y, font);
}

void metricValue(Screen& screen, Metric metric, const char* value, uint16_t color = TFT_WHITE) {
  const int x = metricX(metric), y = metricY(metric) + 13;
  screen.fillRect(x, y, 83, 16, TFT_BLACK);
  text(screen, value, x, y, color);
}

void ipValue(Screen& screen, uint32_t ip) {
  char value[16] = "--";
  if (ip) {
    snprintf(value, sizeof(value), "%u.%u.%u.%u", unsigned(ip >> 24), unsigned((ip >> 16) & 0xff),
             unsigned((ip >> 8) & 0xff), unsigned(ip & 0xff));
  }
  const int x = metricX(ApIp), y = metricY(ApIp) + 13;
  screen.fillRect(x, y, IpWidth, 16, TFT_BLACK);
  screen.setTextSize(1, 1.5f);
  text(screen, value, x, y + 2, Teal, &lgfx::fonts::Font0);
  screen.setTextSize(1);
}

void memoryValue(Screen& screen, Metric metric, size_t kib) {
  char label[20];
  if (kib == SIZE_MAX) metricValue(screen, metric, "--");
  else {
    snprintf(label, sizeof(label), "%lu KiB", static_cast<unsigned long>(kib));
    metricValue(screen, metric, label);
  }
}

uint16_t approaching(uint16_t color, uint16_t next, float c, float boundary) {
  if (c <= boundary - 2.0f) return color;
  const float t = (c - (boundary - 2.0f)) / 2.0f;
  const auto blend = [=](int shift, unsigned mask) {
    const float first = (color >> shift) & mask;
    const float last = (next >> shift) & mask;
    return static_cast<unsigned>(std::lround(first + (last - first) * t));
  };
  return (blend(11, 31) << 11) | (blend(5, 63) << 5) | blend(0, 31);
}

uint16_t gaugeColor(int tenths) {
  if (tenths == NoTemperature) return Label;
  const float c = tenths * 0.1f;
  if (c < 55) return approaching(Teal, Green, c, 55);
  if (c < 65) return approaching(Green, Amber, c, 65);
  if (c < 75) return approaching(Amber, Orange, c, 75);
  if (c < ThermalLimit) return approaching(Orange, Red, c, ThermalLimit);
  return Red;
}

const char* temperatureState(const ThermalSample& sample) {
  if (!sample.valid || !std::isfinite(sample.raw)) return "NO SAMPLE";
  if (sample.raw >= ThermalLimit) return "CRITICAL";
  if (sample.raw >= 65) return "HOT";
  if (sample.raw >= 55) return "WARM";
  return "NORMAL";
}

ArcSegment gaugeSegment(int tenths) {
  if (tenths == NoTemperature || tenths <= ArcMinC * 10) return {{}, false, false};
  if (tenths >= ThermalLimit * 10) return FullArc;
  constexpr float RadiansPerDegree = 0.01745329252f;
  const float sweep = ArcSweepDegrees * (tenths * 0.1f - ArcMinC) / (ThermalLimit - ArcMinC);
  const float angle = (ArcStartDegrees + sweep) * RadiansPerDegree;
  return {{std::cos(angle), std::sin(angle)}, sweep > 180, true};
}

float capDistanceSquared(Point pixel, Point direction) {
  const float dx = pixel.x - GaugeRadius * direction.x;
  const float dy = pixel.y - GaugeRadius * direction.y;
  return dx * dx + dy * dy;
}

unsigned arcCoverage(Point pixel, float radialDistance, const ArcSegment& arc) {
  if (!arc.visible) return 0;
  const bool afterStart = ArcStart.x * pixel.y - ArcStart.y * pixel.x >= 0;
  const bool beforeEnd = pixel.x * arc.end.y - pixel.y * arc.end.x >= 0;
  float distance = radialDistance;
  if (!(arc.major ? (afterStart || beforeEnd) : (afterStart && beforeEnd))) {
    const float squared = std::min(capDistanceSquared(pixel, ArcStart), capDistanceSquared(pixel, arc.end));
    if (squared >= EdgeRadius * EdgeRadius) return 0;
    distance = std::sqrt(squared);
  }
  return static_cast<unsigned>(std::min(1.0f, std::max(0.0f, EdgeRadius - distance)) * 255 + 0.5f);
}

uint16_t gaugePixel(unsigned track, unsigned progress, uint16_t color) {
  const unsigned remaining = track - progress;
  const auto blend = [=](unsigned shift, unsigned mask) {
    return ((((Track >> shift) & mask) * remaining + ((color >> shift) & mask) * progress + 127) / 255) << shift;
  };
  return blend(11, 31) | blend(5, 63) | blend(0, 31);
}

void drawGauge(Screen& screen, int tenths, int previous, bool firstDraw) {
  const ArcSegment current = gaugeSegment(tenths), old = gaugeSegment(previous);
  const uint16_t color = gaugeColor(tenths), oldColor = gaugeColor(previous);
  constexpr float Inner = GaugeRadius - EdgeRadius, Outer = GaugeRadius + EdgeRadius;
  constexpr int Width = 2 * GaugeExtent + 1;
  lgfx::rgb565_t row[Width];
  // Compose the track and progress over black together. SPI cannot read back this LCD for blending.
  for (int y = GaugeY - GaugeExtent; y <= GaugeBottom; ++y) {
    const float dy = static_cast<float>(y - GaugeY);
    int run = -1;
    for (int i = 0; i <= Width; ++i) {
      const float dx = static_cast<float>(i - GaugeExtent);
      const float radiusSquared = dx * dx + dy * dy;
      unsigned track = 0;
      float radialDistance = 0;
      if (i < Width && radiusSquared > Inner * Inner && radiusSquared < Outer * Outer) {
        radialDistance = std::fabs(std::sqrt(radiusSquared) - GaugeRadius);
        track = arcCoverage({dx, dy}, radialDistance, FullArc);
      }
      if (track) {
        const uint16_t pixel = gaugePixel(track, std::min(track, arcCoverage({dx, dy}, radialDistance, current)), color);
        if (firstDraw || pixel != gaugePixel(track, std::min(track, arcCoverage({dx, dy}, radialDistance, old)), oldColor)) {
          row[i].raw = pixel;
          if (run < 0) run = i;
          continue;
        }
      }
      if (run >= 0) {
        screen.pushImage(GaugeX - GaugeExtent + run, y, i - run, 1, row + run);
        run = -1;
      }
    }
  }
}

void drawTemperature(Screen& screen, int tenths) {
  screen.fillRect(GaugeX - 38, TemperatureY, 76, 26, TFT_BLACK);
  const uint16_t color = gaugeColor(tenths);
  if (tenths == NoTemperature) {
    centered(screen, "--.-", TemperatureY, color, &lgfx::fonts::Font4);
    return;
  }
  char value[10];
  snprintf(value, sizeof(value), "%.1f", tenths / 10.0);
  screen.setTextColor(color, TFT_BLACK);
  screen.drawRightString(value, TemperatureRight, TemperatureY, &lgfx::fonts::Font4);
}
}

void StatusDisplay::drawOverlay(Screen& screen, unsigned percent, bool apNotice) {
  char value[5];
  snprintf(value, sizeof(value), "%u%%", percent);
  const auto rotation = screen.getRotation();
  const auto style = screen.getTextStyle();
  screen.setRotation(rotation ^ VerticalMirror);
  screen.setTextSize(1);
  screen.setTextDatum(lgfx::textdatum_t::top_left);
  screen.startWrite();
  screen.fillRect(68, 190, 104, 37, TFT_BLACK);
  if (apNotice) {
    centered(screen, "AP ON", 196, Teal, &lgfx::fonts::Font4);
  } else {
    centered(screen, value, 193, TFT_WHITE, &lgfx::fonts::Font4);
    screen.drawFastHLine(87, 222, 66, Rule);
    if (percent) screen.drawFastHLine(87, 222, (percent * 66 + 50) / 100, Teal);
  }
  screen.endWrite();
  screen.setTextStyle(style);
  screen.setRotation(rotation);
}

void StatusDisplay::open(Screen& screen, double fps) {
  playbackRotation_ = screen.getRotation();
  screen.setRotation(playbackRotation_ ^ VerticalMirror);
  firstSample_ = true;
  nextSampleMs_ = 0;
  previous_ = Snapshot{};

  const auto style = screen.getTextStyle();
  screen.setTextSize(1);
  screen.setTextDatum(lgfx::textdatum_t::top_left);
  screen.startWrite();
  screen.fillScreen(TFT_BLACK);
  centered(screen, "SYSTEM STATUS", 18, Teal);
  screen.drawCircle(GaugeX - 5, GaugeY + 21, 2, Label);
  text(screen, "C", GaugeX - 1, GaugeY + 15, Label);
  screen.drawFastHLine(28, 138, 184, Rule);
  for (unsigned index = 0; index < sizeof(MetricLabels) / sizeof(*MetricLabels); ++index) {
    const auto metric = static_cast<Metric>(index);
    text(screen, MetricLabels[index], metricX(metric), metricY(metric), Label);
  }
  char fpsText[12] = "--";
  if (fps > 0) snprintf(fpsText, sizeof(fpsText), "%.1f", fps);
  metricValue(screen, Fps, fpsText);
  screen.endWrite();
  screen.setTextStyle(style);
}

void StatusDisplay::update(Screen& screen, uint64_t nowMs, const Library& library) {
  if (nowMs < nextSampleMs_ || thermalShutdownRequested()) return;
  nextSampleMs_ = nowMs + HOLOCUBE_THERMAL_SAMPLE_MS;
  const auto sample = thermalSample();
  Snapshot current;
  if (sample.valid && std::isfinite(sample.raw)) current.temperatureTenths = std::lround(sample.raw * 10.0f);
  current.thermalState = temperatureState(sample);
  current.apIp = network_ ? network_->savedApIp() : 0;
  current.sramKiB = heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT) / 1024;
  current.psramKiB = heap_caps_get_free_size(MALLOC_CAP_SPIRAM) / 1024;
  const size_t mediaFree = library.statusFreeBytes();
  current.mediaKiB = mediaFree == SIZE_MAX ? SIZE_MAX : mediaFree / 1024;
  current.uptimeSeconds = nowMs / 1000;
  if (thermalShutdownRequested()) return;

  const auto style = screen.getTextStyle();
  screen.setTextSize(1);
  screen.setTextDatum(lgfx::textdatum_t::top_left);
  screen.startWrite();
  if (firstSample_ || current.temperatureTenths != previous_.temperatureTenths) {
    drawGauge(screen, current.temperatureTenths, previous_.temperatureTenths, firstSample_);
    drawTemperature(screen, current.temperatureTenths);
  }
  if (firstSample_ || current.thermalState != previous_.thermalState ||
      gaugeColor(current.temperatureTenths) != gaugeColor(previous_.temperatureTenths)) {
    screen.fillRect(76, StateY, 88, 16, TFT_BLACK);
    centered(screen, current.thermalState, StateY, gaugeColor(current.temperatureTenths));
  }
  if (firstSample_ || current.apIp != previous_.apIp) ipValue(screen, current.apIp);
  if (firstSample_ || current.sramKiB != previous_.sramKiB) memoryValue(screen, Sram, current.sramKiB);
  if (firstSample_ || current.psramKiB != previous_.psramKiB) memoryValue(screen, Psram, current.psramKiB);
  if (firstSample_ || current.mediaKiB != previous_.mediaKiB) memoryValue(screen, MediaFree, current.mediaKiB);
  if (firstSample_ || current.uptimeSeconds != previous_.uptimeSeconds) {
    const auto seconds = current.uptimeSeconds;
    char uptime[20];
    if (seconds >= 86400) {
      snprintf(uptime, sizeof(uptime), "%lud %02luh", static_cast<unsigned long>(seconds / 86400),
               static_cast<unsigned long>(seconds / 3600 % 24));
    } else {
      snprintf(uptime, sizeof(uptime), "%02lu:%02lu:%02lu", static_cast<unsigned long>(seconds / 3600),
               static_cast<unsigned long>(seconds / 60 % 60), static_cast<unsigned long>(seconds % 60));
    }
    metricValue(screen, Uptime, uptime);
  }
  screen.endWrite();
  screen.setTextStyle(style);
  previous_ = current;
  firstSample_ = false;
}

void StatusDisplay::close(Screen& screen) const {
  screen.setRotation(playbackRotation_);
}
}
#endif
