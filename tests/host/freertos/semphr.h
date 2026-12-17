#pragma once
#include "FreeRTOS.h"
#include <cstdlib>
inline int hostSemCount = 0;
inline bool hostPrefetchDone = true;
inline void* xSemaphoreCreateBinary() { ++hostSemCount; return std::malloc(1); }
inline void vSemaphoreDelete(void* ptr) { --hostSemCount; std::free(ptr); }
inline int xSemaphoreGive(void*) { return pdTRUE; }
inline int xSemaphoreTake(void*, uint32_t wait) { return wait || hostPrefetchDone ? pdTRUE : 0; }
