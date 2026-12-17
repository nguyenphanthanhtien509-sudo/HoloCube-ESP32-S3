#pragma once
#ifndef HOLOCUBE_N16R8
#include <stdint.h>

namespace holo {
class TouchStrip {
 public:
  enum class Action { None, Brightness, Aquarium, ToggleAp, SingleTap, TripleTap };
  void begin();
  Action poll(uint32_t now);
  bool showingStatus() const { return phase_ == Phase::Status; }
  bool sliding() const { return phase_ == Phase::Slide; }
  int brightnessDelta() const { return step_; }

 private:
  enum class Phase { Idle, Tracking, Slide, Status, Consumed };
  static constexpr unsigned CalibrationSamples = 16;
  struct Pad {
    float baseline = 0;
    unsigned samples = 0;
    uint32_t startup[CalibrationSamples];
#ifdef HOLOCUBE_TOUCH_DIAG
    uint32_t raw = 0;
#endif
  } pads_[3];
#ifdef HOLOCUBE_TOUCH_DIAG
  uint32_t loggedAt_ = 0;
  void trace(uint32_t now, Action action);
#endif
  Phase phase_ = Phase::Idle;
  uint32_t sampledAt_ = 0, downAt_ = 0, upAt_ = 0, tapAt_ = 0;
  uint8_t taps_ = 0;
  bool releasing_ = false, confirmed_ = false;
  int origin_ = 0, step_ = 0, motion_ = 0;
  Action release(uint32_t now);
  Action sample(uint32_t now);
};
}
#endif
