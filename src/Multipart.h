#pragma once

#include "Library.h"
#include <esp_http_server.h>

namespace holo {
class Multipart {
 public:
  Multipart(httpd_req_t* request, Library& library) : request_(request), library_(library) {}
  Error receive();
  String value(const char* name) const;
  // Discard the unread body of a rejected upload, up to maxBytes, so browsers that stop
  // reading on a reset (Safari) still receive the error response.
  void drain(size_t maxBytes);
  size_t mediaBytes = 0;
  size_t thumbBytes = 0;
#ifdef HOLOCUBE_MEDIA_TIMING
  int64_t socketReadUs = 0;
  int64_t fileWriteUs = 0;
#endif

 private:
  struct Field { String name, value; };
  int byte();
  bool line(String& value);
  bool part(const String& delimiter, const String& name, fs::File* file, size_t limit, size_t& bytes, bool& final);
  bool flush(fs::File* file, const uint8_t* data, size_t size, String& value);
  bool fail(Error error);

  httpd_req_t* request_;
  Library& library_;
  size_t received_ = 0, cursor_ = 0, available_ = 0;
  size_t limit_ = 0;
  uint32_t started_ = 0;
  Error error_;
  std::vector<Field> fields_;
  uint8_t buffer_[2048];
};
}
