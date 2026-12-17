#pragma once

#include <cmath>
#include <stdint.h>

#define HOLOCUBE_N4R2_THERMAL_SHUTDOWN_C 85.0f

#ifdef HOLOCUBE_N16R8
#define HOLOCUBE_THERMAL_SHUTDOWN_C 80.0f
#else
#define HOLOCUBE_THERMAL_SHUTDOWN_C HOLOCUBE_N4R2_THERMAL_SHUTDOWN_C
#endif
#define HOLOCUBE_THERMAL_SAMPLE_MS 1000

namespace holo {
enum class ThermalReason : uint8_t {
  None, Overtemperature, SensorInit, SensorRead, SensorInvalid, SensorStale, MonitorUnavailable, Diagnostic
};

class ThermalPolicy {
 public:
  static constexpr uint8_t MaxFailures = 3;
  static constexpr uint32_t MaxAgeMs = 3500;
  static constexpr uint32_t ShutdownMs = 3500;

  void sample(uint32_t now, float raw, ThermalReason error = ThermalReason::None) {
    if (reason_ != ThermalReason::None) return;
    if (error == ThermalReason::None && (!std::isfinite(raw) || raw < -10.0f || raw > 100.0f))
      error = ThermalReason::SensorInvalid;
    valid_ = error == ThermalReason::None;
    if (!valid_) {
      if (++failures_ >= MaxFailures) reason_ = error;
      return;
    }
    raw_ = raw;
    filtered_ = haveSample_ ? 0.75f * filtered_ + 0.25f * raw : raw;
    sampledAt_ = now;
    haveSample_ = true;
    failures_ = 0;
    if (raw >= HOLOCUBE_THERMAL_SHUTDOWN_C) reason_ = ThermalReason::Overtemperature;
  }
  void checkAge(uint32_t now) {
    if (reason_ == ThermalReason::None && haveSample_ && now - sampledAt_ >= MaxAgeMs) {
      valid_ = false;
      reason_ = ThermalReason::SensorStale;
    }
  }
  bool valid(uint32_t now) const { return valid_ && now - sampledAt_ < MaxAgeMs; }
  float raw() const { return raw_; }
  float filtered() const { return filtered_; }
  ThermalReason reason() const { return reason_; }
  static bool readyForSleep(uint32_t now, uint32_t requestedAt, bool display, bool network) {
    return (display && network) || now - requestedAt >= ShutdownMs;
  }

 private:
  ThermalReason reason_ = ThermalReason::None;
  uint8_t failures_ = 0;
  bool valid_ = false, haveSample_ = false;
  uint32_t sampledAt_ = 0;
  float raw_ = 0, filtered_ = 0;
};
}
