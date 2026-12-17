#pragma once
#include <cstdint>
using TickType_t = uint32_t;
constexpr TickType_t pdMS_TO_TICKS(uint32_t ms) { return ms; }
using TaskHandle_t = void*;
using SemaphoreHandle_t = void*;
inline constexpr int pdPASS = 1, pdTRUE = 1;
inline constexpr uint32_t portMAX_DELAY = 0xffffffff;
