#pragma once
#include "FreeRTOS.h"
#include <functional>
inline TaskHandle_t xTaskGetCurrentTaskHandle() { return nullptr; }
inline void xTaskNotifyGive(TaskHandle_t) {}
inline bool hostAllowPrefetch = false;
inline void (*hostTaskBody)(void*) = nullptr;
inline void* hostTaskArgument = nullptr;
inline bool hostTaskDeleted = false;
inline int xTaskCreatePinnedToCore(void (*body)(void*),const char*,int,void* arg,int,TaskHandle_t* task,int) {
  if (!hostAllowPrefetch) return 0;
  hostTaskBody = body;
  hostTaskArgument = arg;
  if (task) *task = arg;
  return pdPASS;
}
inline void vTaskDelete(TaskHandle_t) { hostTaskDeleted = true; }
inline std::function<void(TickType_t)> hostWait;
inline uint32_t ulTaskNotifyTake(int, TickType_t ticks) {
  if (hostWait) hostWait(ticks);
  return 0;
}
