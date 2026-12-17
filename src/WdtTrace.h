#pragma once

#include <cstdint>

namespace holo {
enum class TraceTask : uint8_t { Loop, Prefetch, Http, Count };
enum class TracePhase : uint8_t {
  SetupStorage = 1, SetupPlayback, SetupNetwork, SetupHttp, LoopMutex, Index, AwaitPrefetch,
  ReadFrame, Decode, DmaWait, NetworkTick, LoopIdle, PrefetchIdle, PrefetchRead, HttpDispatch,
  UploadReceive, UploadInspect, UploadCommit, HttpIdle, SerialDiagnostic, DisplayWork, HttpTemperature
};

#ifdef HOLOCUBE_WDT_TRACE
void traceBoot();
void trace(TraceTask task, TracePhase phase);
#else
inline void traceBoot() {}
inline void trace(TraceTask, TracePhase) {}
#endif
}
