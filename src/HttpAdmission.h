#pragma once

#include "Thermal.h"
#include <atomic>

namespace holo {
class HttpAdmission {
 public:
  void accept(bool enabled) { accepting_.store(enabled); }
  bool idle() const { return active_.load() == 0; }
  bool enter() {
    // Increment before reading the gate so an admitted request is visible during teardown.
    ++active_;
    return accepting_.load() && !thermalShutdownRequested();
  }
  void leave() { --active_; }

 private:
  std::atomic<bool> accepting_{false};
  std::atomic<unsigned> active_{0};
};
}
