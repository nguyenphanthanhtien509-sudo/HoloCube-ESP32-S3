#pragma once

#include "ThermalPolicy.h"
#include <atomic>

namespace holo {
inline std::atomic<ThermalReason>& thermalLatch() {
  static std::atomic<ThermalReason> reason{ThermalReason::None};
  return reason;
}
inline bool thermalShutdownRequested() { return thermalLatch().load() != ThermalReason::None; }

struct ThermalSample {
  float raw;
  float filtered;
  bool valid;
};

void thermalBegin(void (*requestNetworkStop)());
ThermalSample thermalSample();
const char* thermalReasonName(ThermalReason reason);
ThermalReason thermalLastShutdown();
void thermalDisplayStopped();
void thermalNetworkStopped();
#ifdef HOLOCUBE_THERMAL_SHUTDOWN_DIAG
void thermalDiagnosticTrip();
#endif
}
