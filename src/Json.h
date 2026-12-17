#pragma once

#include <Arduino.h>
#include <cJSON.h>
#include <memory>
#include <cmath>
#include <cstring>

namespace holo {
struct JsonDelete {
  void operator()(cJSON* value) const { cJSON_Delete(value); }
};
using Json = std::unique_ptr<cJSON, JsonDelete>;

inline const cJSON* field(const cJSON* object, const char* key) {
  return cJSON_GetObjectItemCaseSensitive(object, key);
}
inline String stringValue(const cJSON* value) {
  return cJSON_IsString(value) ? value->valuestring : "";
}
inline bool integer(const cJSON* value, int min, int max) {
  return cJSON_IsNumber(value) && std::isfinite(value->valuedouble) &&
         value->valuedouble >= min && value->valuedouble <= max &&
         value->valuedouble == value->valueint;
}
inline void put(cJSON* object, const char* key, const String& value) {
  cJSON_AddStringToObject(object, key, value.c_str());
}
inline void optional(cJSON* object, const char* key, const String& value) {
  if (value.length()) put(object, key, value);
  else cJSON_AddNullToObject(object, key);
}
inline bool supportedJsonEnvelope(const char* json) {
  bool quoted = false;
  int depth = 0;
  for (const char* it = json; *it; ++it) {
    if (quoted && *it == '\\' && it[1]) {
      // cJSON stores strings as C strings, so an escaped NUL is ambiguous for callers.
      if (strncmp(it + 1, "u0000", 5) == 0) return false;
      ++it;
    } else if (*it == '"') {
      quoted = !quoted;
    } else if (!quoted) {
      if ((*it == '{' || *it == '[') && ++depth > 12) return false;
      if ((*it == '}' || *it == ']') && --depth < 0) return false;
    }
  }
  return depth == 0 && !quoted;
}

inline Json parse(const char* data) {
  if (!supportedJsonEnvelope(data)) return Json{};
  return Json(cJSON_ParseWithOpts(data, nullptr, true));
}
inline bool validLabel(const String& value, size_t maxLength = 120) {
  if (!value.length() || value.length() > maxLength) return false;
  for (unsigned i = 0; i < value.length(); ++i) {
    if (static_cast<uint8_t>(value[i]) < 32) return false;
  }
  return true;
}
struct Error {
  constexpr Error(int status = 0, const char* code = nullptr, const char* message = nullptr)
      : status(status), code(code), message(message) {}
  int status;
  const char* code;
  const char* message;
  explicit operator bool() const { return status != 0; }
};
}
