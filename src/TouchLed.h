#pragma once
#ifndef HOLOCUBE_N16R8
#include "TouchStrip.h"
#include <Arduino.h>
#ifdef ARDUINO_ARCH_ESP32
#include <esp32-hal-rmt.h>
#ifndef HOLOCUBE_RGB_PIN
#define HOLOCUBE_RGB_PIN PIN_NEOPIXEL
#endif
#endif

namespace holo {
class TouchLed {
 public:
  bool active() const { return active_; }
  int brightness() const { return level_; }
  unsigned effect() const { return effect_; }

  void update(uint32_t now, TouchStrip::Action action, const TouchStrip& strip) {
    using Action = TouchStrip::Action;
    if (!strip.sliding()) stepped_ = false;
    if (action == Action::TripleTap) {
#ifdef ARDUINO_ARCH_ESP32
      if (!tx_) {
        tx_ = rmtInit(HOLOCUBE_RGB_PIN, RMT_TX_MODE, RMT_MEM_64);
        if (!tx_) return;
        rmtSetTick(tx_, 100);
      }
#endif
      active_ = !active_;
      if (!active_) {
        send(0, 0, 0);
        return;
      }
      if (!level_) level_ = 40;
      last_ = now - 40;
    }
    if (!active_) return;
    if (action == Action::SingleTap) effect_ = (effect_ + 1) % 3;
    if (action == Action::Brightness && !stepped_) {
      stepped_ = true;
      if (strip.brightnessDelta() > 0) {
        if (level_ < 100) level_ += 10;
      } else if (level_) level_ -= 10;
    }
    if (now - last_ < 40) return;
    last_ = now;
    // Smooth triangular pulse, 4 s period. Limit peak channel to 64/255.
    int t = (now % 4000) / 20;
    if (t > 100) t = 200 - t;
    const int wave = t * t * (300 - 2 * t) / 10000;
    const int peak = level_ * 64 / 100;
    const int pulse = peak * (20 + wave * 80 / 100) / 100;
    switch (effect_) {
      case 0: send(0, pulse * 3 / 4, pulse); break;
      case 1: send(peak * wave / 100, peak * (100 - wave) / 100, peak); break;
      case 2: send(pulse, pulse / 3, pulse / 16); break;
    }
  }

 private:
  bool active_ = false, stepped_ = false;
  int level_ = 40;
  unsigned effect_ = 0;
  uint32_t last_ = 0;
#ifdef ARDUINO_ARCH_ESP32
  rmt_obj_t* tx_ = nullptr;
  rmt_data_t bits_[24]{};
#endif
  void send(uint8_t r, uint8_t g, uint8_t b) {
#ifdef ARDUINO_ARCH_ESP32
    const uint32_t grb = (uint32_t(g) << 16) | (uint32_t(r) << 8) | b;
    for (unsigned i = 0; i < 24; ++i) {
      const bool one = grb & (1u << (23 - i));
      bits_[i].level0 = 1;
      bits_[i].duration0 = one ? 8 : 4;
      bits_[i].level1 = 0;
      bits_[i].duration1 = one ? 4 : 8;
    }
    rmtWrite(tx_, bits_, 24);
#endif
  }
};
}
#endif
