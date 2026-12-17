#include "TouchStrip.h"
#ifndef HOLOCUBE_N16R8
#include <Arduino.h>
#include <algorithm>

namespace holo {
namespace {
constexpr int Pins[] = {4, 5, 6};  // Electrical order, independent of viewing side.
constexpr bool clearOfLcd(int pin) {
  return pin != HOLOCUBE_LCD_BL && pin != HOLOCUBE_LCD_DC && pin != HOLOCUBE_LCD_RST &&
         pin != HOLOCUBE_LCD_CS && pin != HOLOCUBE_LCD_MOSI && pin != HOLOCUBE_LCD_SCLK;
}
static_assert(clearOfLcd(Pins[0]) && clearOfLcd(Pins[1]) && clearOfLcd(Pins[2]), "Touch overlaps LCD");
constexpr uint32_t SampleMs = 10, ContactMs = 30, ReleaseMs = 40;
constexpr uint32_t SettleMs = 50;
constexpr uint32_t TapWindowMs = 250, ApHoldMs = 400;
constexpr uint32_t StatusHoldMs = 250, DriftingHoldMs = 650;
constexpr uint32_t SlideReleaseMs = 150;
// 2 mm enclosure trace: idle peaks below 0.7%, weakest contact about 2%.
constexpr float Press = 0.015f, Release = 0.0075f;
constexpr int StepDistance = 5;  // 20 percentage points across the 0..100 position range.
constexpr int MaxStepsPerSample = 2;
constexpr int SteadyDistance = 8, SwipeDistance = 15;
}

void TouchStrip::begin() {
  *this = TouchStrip{};
  for (int pin : Pins) touchRead(pin);
  sampledAt_ = millis();
}

TouchStrip::Action TouchStrip::release(uint32_t now) {
  if (!releasing_) {
    releasing_ = true;
    upAt_ = now;
  }
  if (now - upAt_ < (sliding() ? SlideReleaseMs : ReleaseMs)) return Action::None;
  releasing_ = false;
  const bool tap = phase_ == Phase::Tracking && confirmed_ &&
                   upAt_ - downAt_ < (taps_ == 1 ? ApHoldMs : StatusHoldMs);
  phase_ = Phase::Idle;
  taps_ = tap ? taps_ + 1 : 0;
  tapAt_ = upAt_;
  if (taps_ == 3) {
    taps_ = 0;
    return Action::TripleTap;
  }
  return Action::None;
}

TouchStrip::Action TouchStrip::poll(uint32_t now) {
  if (now - sampledAt_ < SampleMs) return Action::None;
  sampledAt_ = now;
#ifdef HOLOCUBE_TOUCH_DIAG
  const auto before = phase_;
  const auto action = sample(now);
  if (before != phase_ || now - loggedAt_ >= 200) trace(now, action);
  return action;
#else
  return sample(now);
#endif
}

#ifdef HOLOCUBE_TOUCH_DIAG
void TouchStrip::trace(uint32_t now, Action action) {
  loggedAt_ = now;
  const char* state = "IDLE";
  switch (phase_) {
    case Phase::Idle: state = action == Action::TripleTap ? "TRIPLE" :
        action == Action::Aquarium ? "DOUBLE" : taps_ ? "TAP" : "IDLE"; break;
    case Phase::Tracking: state = taps_ == 2 ? "THIRD" : taps_ ? "SECOND" : "TRACK"; break;
    case Phase::Slide: state = "SLIDE"; break;
    case Phase::Status: state = "STATUS"; break;
    case Phase::Consumed: state = taps_ == 1 ? "AP" : "CONSUMED"; break;
  }
  auto percent = [](const Pad& pad) {
    return pad.baseline > 0 ? 100.0f * (pad.raw - pad.baseline) / pad.baseline : 0.0f;
  };
  Serial.printf("TOUCH %lu %s G4=%lu/%+.2f%% G5=%lu/%+.2f%% G6=%lu/%+.2f%%\n",
                (unsigned long)now, state,
                (unsigned long)pads_[0].raw, percent(pads_[0]),
                (unsigned long)pads_[1].raw, percent(pads_[1]),
                (unsigned long)pads_[2].raw, percent(pads_[2]));
}
#endif

TouchStrip::Action TouchStrip::sample(uint32_t now) {
  if (phase_ == Phase::Idle && taps_ && now - tapAt_ > TapWindowMs) {
    const auto action = taps_ == 2 ? Action::Aquarium : Action::SingleTap;
    taps_ = 0;
    return action;
  }

  float peak = 0, signal[3] = {};
  for (unsigned i = 0; i < 3; ++i) {
    auto& pad = pads_[i];
    const auto reading = touchRead(Pins[i]);
#ifdef HOLOCUBE_TOUCH_DIAG
    pad.raw = reading;
#endif
    const float raw = reading;
    if (raw <= 0) continue;
    if (pad.samples < CalibrationSamples) {
      pad.startup[pad.samples++] = reading;
      if (pad.samples == CalibrationSamples) {
        // A few startup samples can be more than 10% below the resting count.
        std::sort(pad.startup, pad.startup + CalibrationSamples);
        pad.baseline = (float(pad.startup[CalibrationSamples / 2 - 1]) +
                        pad.startup[CalibrationSamples / 2]) * 0.5f;
      }
      continue;
    }
    // S3 counts increase on contact. Normalize each channel before interpolation.
    const float delta = (raw - pad.baseline) / pad.baseline;
    // Limit downward drift from isolated low readings. Never learn a weak hold.
    if (phase_ == Phase::Idle && delta < Release) {
      pad.baseline += pad.baseline * std::max(delta, -Release) / 128;
    }
    signal[i] = delta;
    peak = std::max(peak, delta);
  }
  if (peak < (phase_ == Phase::Idle ? Press : Release)) {
    motion_ = 0;
    return phase_ == Phase::Idle ? Action::None : release(now);
  }
  // Adjacent copper pads pick up roughly half the peak even at the ends.
  const float floor = peak * 0.55f;
  float total = 0, weighted = 0;
  for (unsigned i = 0; i < 3; ++i) {
    const float weight = std::max(0.0f, signal[i] - floor);
    total += weight;
    weighted += weight * (50 * i);  // Toward GPIO6 increases brightness.
  }
  const int position = int(weighted / total + 0.5f);
  // Re-contact after a gap must not undo a swipe or start a new hold.
  if (sliding() && releasing_ && now - upAt_ >= ReleaseMs) origin_ = position;
  releasing_ = false;
  if (phase_ == Phase::Idle) {
    phase_ = Phase::Tracking;
    downAt_ = now;
    origin_ = position;
    confirmed_ = false;
    return Action::None;
  }
  if (phase_ == Phase::Tracking) {
    if (now - downAt_ < ContactMs) return Action::None;
    confirmed_ = true;
    // A fingertip can cover an adjacent pad before it settles on the center.
    if (now - downAt_ <= SettleMs) origin_ = position;
    const int delta = position - origin_;
    const int direction = delta >= SwipeDistance ? 1 : delta <= -SwipeDistance ? -1 : 0;
    if (direction && direction == motion_) {
      phase_ = Phase::Slide;
    } else {
      motion_ = direction;
      // Open promptly on a steady touch, but give a slow swipe time to develop.
      const auto statusDelay = abs(delta) < SteadyDistance ? StatusHoldMs : DriftingHoldMs;
      if (!direction && now - downAt_ >= (taps_ == 1 ? ApHoldMs : statusDelay)) {
        phase_ = taps_ ? Phase::Consumed : Phase::Status;
        if (taps_ == 1) return Action::ToggleAp;
      }
      return Action::None;
    }
  }
  if (sliding() && abs(position - origin_) >= StepDistance) {
    // Keep 1% precision and catch up on faster swipes without a large jump.
    const int steps = (position - origin_) / StepDistance;
    step_ = std::max(-MaxStepsPerSample, std::min(MaxStepsPerSample, steps));
    origin_ += step_ * StepDistance;
    return Action::Brightness;
  }
  return Action::None;
}
}
#endif
