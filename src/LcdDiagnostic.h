#pragma once

#include <Arduino.h>

namespace holo {
class Screen;

class LcdDiagnostic {
 public:
  enum class State { Idle, Active, Released };
  explicit LcdDiagnostic(Screen& screen) : screen_(screen) {}
  State tick(bool playbackAwake, bool statusOwnsLcd = false);
#ifdef HOLOCUBE_THERMAL_BENCH
  enum class ThermalCommand { None, RadioOff, ApOnly, RestoreRadio, Cpu80, Cpu160, Cpu240, Status };
  ThermalCommand takeThermalCommand() {
    const auto command = thermalCommand_;
    thermalCommand_ = ThermalCommand::None;
    return command;
  }
#endif

 private:
  void command(const char* text, bool playbackAwake);
  void drawChart();
  void benchmark();
  void status() const;
  void setBacklight(unsigned percent);

  Screen& screen_;
#ifdef HOLOCUBE_THERMAL_BENCH
  ThermalCommand thermalCommand_ = ThermalCommand::None;
#endif
  char input_[48] = {};
  size_t inputLength_ = 0;
  bool overflow_ = false;
  bool active_ = false;
  bool awake_ = true;
  unsigned offsetY_ = 0;
  unsigned rotation_ = 0;
  unsigned brightness_ = 75;
  bool rgbOrder_ = false;
};
}
