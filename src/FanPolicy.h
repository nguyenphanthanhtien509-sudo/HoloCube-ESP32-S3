#pragma once

#include "Thermal.h"

namespace holo {
// One update per existing thermal sample. Duty is a power command, not RPM.
class FanPolicy {
 public:
  static constexpr int Pin = 3;  // External 10 kOhm gate pulldown also biases GPIO3 low at reset.
  static constexpr unsigned PwmHz = 100;
  static constexpr float StartC = 50.f, StopC = 45.f, FullC = 70.f;
  static constexpr unsigned MinPercent = 40;
  static constexpr float MidC = 60.f;
  static constexpr unsigned MidPercent = 75;

  unsigned update(const ThermalSample& sample) {
    if (!sample.valid || !std::isfinite(sample.raw) || !std::isfinite(sample.filtered) ||
        sample.raw >= FullC) {
      running_ = true;
      return 100;
    }
    const float t = sample.filtered;
    if (t <= StopC) running_ = false;
    if (!running_) {
      if (t < StartC) return 0;
      running_ = true;
      return 100;  // One full sample period to start the motor.
    }
    if (t <= StartC) return MinPercent;
    if (t >= FullC) return 100;
    if (t < MidC) return ramp(t, StartC, MidC, MinPercent, MidPercent);
    return ramp(t, MidC, FullC, MidPercent, 100);
  }

 private:
  static unsigned ramp(float t, float low, float high, unsigned from, unsigned to) {
    return from + static_cast<unsigned>((t - low) * (to - from) / (high - low) + 0.5f);
  }

  bool running_ = false;
};
}
