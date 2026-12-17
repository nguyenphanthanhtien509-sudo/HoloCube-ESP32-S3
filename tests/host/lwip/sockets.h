#pragma once

#include "../esp_http_server.h"
#include <sys/time.h>

inline constexpr int SOL_SOCKET = 0xfff, SO_RCVTIMEO = 0x1006;

inline int setsockopt(int, int, int, const void* value, size_t) {
  const auto* timeout = static_cast<const timeval*>(value);
  hostSocket->timeoutUs = timeout->tv_sec * 1000000 + timeout->tv_usec;
  return 0;
}
