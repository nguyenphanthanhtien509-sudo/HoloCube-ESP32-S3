#include "WdtTrace.h"

#ifdef HOLOCUBE_WDT_TRACE
#include <Arduino.h>
#include <esp_attr.h>
#include <esp_system.h>

namespace holo {
namespace {
constexpr uint32_t TraceMagic = 0x484f4c31;  // HOL1, versioned record.
constexpr uint32_t TickMask = 0x00ffffff;
constexpr unsigned TaskCount = static_cast<unsigned>(TraceTask::Count);
RTC_NOINIT_ATTR volatile uint32_t traceMagic;
RTC_NOINIT_ATTR volatile uint32_t traceSlots[TaskCount];
}

void traceBoot() {
  const auto reason = esp_reset_reason();
  Serial0.begin(115200);
  Serial0.printf("HOLOTRACE reset=%d revision=1\n", int(reason));
  if (reason != ESP_RST_POWERON && traceMagic == TraceMagic) {
    constexpr const char* names[] = {"loop", "prefetch", "http"};
    static_assert(sizeof(names) / sizeof(names[0]) == TaskCount);
    for (unsigned i = 0; i < TaskCount; ++i) {
      const uint32_t value = traceSlots[i];
      Serial0.printf("HOLOTRACE previous task=%s phase=%u uptime_ms_mod=%lu\n",
                     names[i], unsigned(value >> 24), static_cast<unsigned long>(value & TickMask));
    }
  }
  for (auto& slot : traceSlots) slot = 0;
  traceMagic = TraceMagic;
}

void trace(TraceTask task, TracePhase phase) {
  // Each slot has one writer. Boot reads old slots before any of those tasks start.
  traceSlots[static_cast<unsigned>(task)] =
      (static_cast<uint32_t>(phase) << 24) | (millis() & TickMask);
}
}
#endif
