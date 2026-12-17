#pragma once
#include "Arduino.h"
#ifndef RTC_NOINIT_ATTR
#define RTC_NOINIT_ATTR
#endif

enum esp_reset_reason_t {
  ESP_RST_UNKNOWN = 0,
  ESP_RST_POWERON = 1,
  ESP_RST_EXT = 2,
  ESP_RST_SW = 3,
  ESP_RST_PANIC = 4,
  ESP_RST_INT_WDT = 5,
  ESP_RST_TASK_WDT = 6,
  ESP_RST_WDT = 7,
  ESP_RST_DEEPSLEEP = 8,
  ESP_RST_BROWNOUT = 9,
  ESP_RST_SDIO = 10
};

inline esp_reset_reason_t hostResetReason = ESP_RST_POWERON;
inline esp_reset_reason_t esp_reset_reason() { return hostResetReason; }
inline uint32_t esp_random() { static uint32_t n = 0; return ++n; }
