#pragma once

#include "Arduino.h"
#include <algorithm>
#include <cstring>
#include <string>

using esp_err_t = int;
using httpd_err_code_t = int;
using httpd_handle_t = void*;
inline constexpr int ESP_OK = 0;
inline constexpr int HTTPD_SOCK_ERR_TIMEOUT = -3;
struct httpd_req_t {
  size_t content_len;
  std::string contentType;
  std::string body;
  size_t position = 0;
  uint32_t recvUs = 0;
  int endError = 0;
  void (*afterReceive)(size_t) = nullptr;
  uint32_t timeoutUs = 5000000;
};

inline httpd_req_t* hostSocket = nullptr;
inline int httpd_req_to_sockfd(httpd_req_t* req) { hostSocket = req; return 1; }

inline int httpd_req_get_hdr_value_str(httpd_req_t* req, const char* name, char* dst, size_t size) {
  if (std::strcmp(name, "Content-Type") || req->contentType.size() >= size) return -1;
  std::memcpy(dst, req->contentType.c_str(), req->contentType.size() + 1);
  return ESP_OK;
}

inline int httpd_req_recv(httpd_req_t* req, char* dst, size_t size) {
  const size_t count = std::min({size, req->body.size() - req->position, size_t(17)});
  if (req->recvUs > req->timeoutUs) {
    hostClock += req->timeoutUs;
    return HTTPD_SOCK_ERR_TIMEOUT;
  }
  hostClock += req->recvUs;
  if (!count) return req->endError;
  std::memcpy(dst, req->body.data() + req->position, count);
  req->position += count;
  if (req->afterReceive) req->afterReceive(req->position);
  return static_cast<int>(count);
}
