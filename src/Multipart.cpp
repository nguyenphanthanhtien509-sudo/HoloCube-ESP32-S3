#include "Multipart.h"
#include "Thermal.h"
#include <algorithm>
#include <lwip/sockets.h>
#ifdef HOLOCUBE_MEDIA_TIMING
#include <esp_timer.h>
#endif

namespace holo {
namespace {
const Error InvalidForm{400, "INVALID_FORMAT", "Invalid multipart form."};
const Error TooLarge{413, "STORAGE_FULL", "Upload exceeds available storage."};
const Error FileError{500, "STORAGE_ERROR", "Could not write upload."};
const Error StopUpload{503, "THERMAL_SHUTDOWN", "Upload cancelled for thermal protection."};
const Error TimedOut{408, "REQUEST_TIMEOUT", "Upload receive timed out."};
constexpr uint32_t UploadReceiveMs = 60000;
constexpr size_t FormOverhead = 8192;
constexpr uint32_t DrainMs = 15000;
constexpr uint32_t DrainIdleMs = 2000;
constexpr size_t MaxFieldBytes = 256;
}

bool Multipart::fail(Error error) {
  error_ = error;
  return false;
}

int Multipart::byte() {
  if (cursor_ == available_) {
    if (thermalShutdownRequested()) { fail(StopUpload); return -1; }
    if (received_ >= request_->content_len) return -1;
    const size_t length = std::min(sizeof(buffer_), request_->content_len - received_);
    if (millis() - started_ >= UploadReceiveMs) {
      fail(TimedOut);
      return -1;
    }
#ifdef HOLOCUBE_MEDIA_TIMING
    const auto readStarted = esp_timer_get_time();
#endif
    const int n = httpd_req_recv(request_, reinterpret_cast<char*>(buffer_), length);
#ifdef HOLOCUBE_MEDIA_TIMING
    socketReadUs += esp_timer_get_time() - readStarted;
#endif
    if (n == HTTPD_SOCK_ERR_TIMEOUT || millis() - started_ >= UploadReceiveMs) {
      fail(TimedOut);
      return -1;
    }
    if (n <= 0) return -1;
    received_ += n;
    cursor_ = 0;
    available_ = n;
  }
  return buffer_[cursor_++];
}

bool Multipart::line(String& value) {
  value = "";
  for (int i = 0; i < 512; ++i) {
    int c = byte();
    if (c < 0 || c == 0 || c == '\n') return false;
    if (c == '\r') return byte() == '\n';
    if (!value.concat(static_cast<char>(c))) return false;
  }
  return false;
}

void Multipart::drain(size_t maxBytes) {
  const size_t total = request_->content_len;
  if (received_ >= total || total - received_ > maxBytes) return;
  const int socket = httpd_req_to_sockfd(request_);
  const uint32_t start = millis();
  uint32_t timeoutMs = 0;
  while (received_ < total && !thermalShutdownRequested()) {
    const uint32_t elapsed = millis() - start;
    if (elapsed >= DrainMs) break;
    // A silent client must not hold the single HTTP task for the 5 s socket timeout, or past
    // the deadline. The caller closes this socket, so the shorter timeout can stay.
    const uint32_t wait = std::min(DrainIdleMs, DrainMs - elapsed);
    if (wait != timeoutMs) {
      timeval timeout{};
      timeout.tv_sec = wait / 1000;
      timeout.tv_usec = (wait % 1000) * 1000;
      setsockopt(socket, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof(timeout));
      timeoutMs = wait;
    }
    const int n = httpd_req_recv(request_, reinterpret_cast<char*>(buffer_), std::min(sizeof(buffer_), total - received_));
    if (n <= 0) return;
    received_ += n;
  }
  cursor_ = available_ = 0;
}

String Multipart::value(const char* name) const {
  for (const auto& field : fields_) if (field.name == name) return field.value;
  return "";
}

bool Multipart::flush(fs::File* file, const uint8_t* data, size_t size, String& value) {
  if (file) {
    if (thermalShutdownRequested()) return fail(StopUpload);
#ifdef HOLOCUBE_MEDIA_TIMING
    const auto writeStarted = esp_timer_get_time();
#endif
    const auto written = file->write(data, size);
#ifdef HOLOCUBE_MEDIA_TIMING
    fileWriteUs += esp_timer_get_time() - writeStarted;
#endif
    if (written != size) return fail(TooLarge);
  } else {
    for (size_t i = 0; i < size; ++i) {
      if (!data[i] || !value.concat(static_cast<char>(data[i]))) return fail(InvalidForm);
    }
  }
  return true;
}

bool Multipart::part(const String& delimiter, const String& name, fs::File* file,
                     size_t limit, size_t& bytes, bool& final) {
  uint8_t output[2048];
  String value;
  size_t buffered = 0;
  auto emit = [&](int c) {
    if (bytes == limit) return fail(file ? TooLarge : InvalidForm);
    output[buffered++] = c;
    ++bytes;
    if (buffered != sizeof(output)) return true;
    const bool ok = flush(file, output, buffered, value);
    buffered = 0;
    return ok;
  };
  size_t matched = 0;
  while (true) {
    const int c = byte();
    if (c < 0) return error_ ? false : fail(InvalidForm);
    if (c == delimiter[matched]) {
      if (++matched != delimiter.length()) continue;
      const int a = byte();
      const int b = byte();
      if ((a == '-' && b == '-') || (a == '\r' && b == '\n')) {
        final = a == '-';
        if (!flush(file, output, buffered, value)) return false;
        if (!file) fields_.push_back({name, value});
        return true;
      }
      if (a < 0 || b < 0) return error_ ? false : fail(InvalidForm);
      for (size_t i = 0; i < matched; ++i) if (!emit(delimiter[i])) return false;
      matched = 0;
      if (b == '\r') {
        if (!emit(a)) return false;
        matched = 1;
      } else if (!emit(a) || !emit(b)) return false;
      continue;
    }
    for (size_t i = 0; i < matched; ++i) if (!emit(delimiter[i])) return false;
    matched = c == '\r' ? 1 : 0;
    if (!matched && !emit(c)) return false;
  }
}

Error Multipart::receive() {
  started_ = millis();
  const auto malformed = [this]() { return error_ ? error_ : InvalidForm; };
  char header[192];
  if (httpd_req_get_hdr_value_str(request_, "Content-Type", header, sizeof(header)) != ESP_OK) return malformed();
  const String contentType(header);
  const int start = contentType.indexOf("boundary=");
  if (!contentType.startsWith("multipart/form-data;") || start < 0) return malformed();
  String boundary = contentType.substring(start + 9);
  boundary.trim();
  if (boundary.startsWith("\"") && boundary.endsWith("\"")) boundary = boundary.substring(1, boundary.length() - 1);
  if (boundary.length() > 70 || !validLabel(boundary, 70) ||
      boundary.indexOf(' ') >= 0 || boundary.indexOf(';') >= 0 || boundary.indexOf('"') >= 0) return malformed();
  limit_ = library_.uploadLimit();
  if (!limit_ || request_->content_len > limit_ + FormOverhead) return TooLarge;

  String text;
  if (!line(text) || text != "--" + boundary) return malformed();
  const String delimiter = "\r\n--" + boundary;
  bool final = false;
  for (int count = 0; !final && count < 10; ++count) {
    String name;
    bool separator = false;
    for (int headers = 0; headers < 6 && line(text); ++headers) {
      if (!text.length()) { separator = true; break; }
      if (!text.startsWith("Content-Disposition:")) continue;
      int from = text.indexOf("; name=\"");
      if (from < 0) return malformed();
      from += 8;
      const int end = text.indexOf('"', from);
      if (end < from) return malformed();
      name = text.substring(from, end);
    }
    if (!separator || !name.length()) return malformed();
    if (name == "file" || name == "thumbnail") {
      size_t& bytes = name == "file" ? mediaBytes : thumbBytes;
      if (bytes) return malformed();
      if (thermalShutdownRequested()) return StopUpload;
      auto file = library_.fs.open(name == "file" ? StagedMedia : StagedThumb, FILE_WRITE);
      if (!file) return FileError;
      size_t allowed = limit_ - mediaBytes - thumbBytes;
      if (name == "thumbnail") allowed = std::min(allowed, MaxThumbBytes);
      if (!part(delimiter, name, &file, allowed, bytes, final)) return error_;
#ifdef HOLOCUBE_MEDIA_TIMING
      const auto closeStarted = esp_timer_get_time();
#endif
      file.close();
#ifdef HOLOCUBE_MEDIA_TIMING
      fileWriteUs += esp_timer_get_time() - closeStarted;
#endif
      if (!bytes) return malformed();
    } else {
      static const char* const keys[] = {
        "name", "kind", "mimeType", "width", "height", "fps", "durationSec", "frameCount"
      };
      if (std::none_of(std::begin(keys), std::end(keys), [&](const char* key) { return name == key; })) return malformed();
      for (const auto& field : fields_) if (field.name == name) return malformed();
      size_t size = 0;
      if (!part(delimiter, name, nullptr, MaxFieldBytes, size, final)) return error_;
    }
  }
  if (!final || !mediaBytes) return malformed();
  const int next = byte();
  if (next < 0) return !error_ && received_ == request_->content_len ? Error{} : malformed();
  if (next != '\r' || byte() != '\n' || byte() >= 0 || received_ != request_->content_len) return malformed();
  return {};
}
}
