#pragma once

#include "FS.h"
#include <cstdio>
#include <cstring>

namespace holo {
// A media URL carries the content key, which changes with every saved payload.
// Only that exact URL may be cached for good.
inline bool uriHasVersion(const char* uri, const char* key) {
  const char* query = std::strchr(uri, '?');
  return query && !std::strncmp(query, "?v=", 3) && !std::strcmp(query + 3, key);
}

// A Web OS asset URL is stamped at packaging time with its ETag text (without quotes).
// Only a URL naming the asset's current content may be cached for good.
inline bool uriMatchesEtag(const char* uri, const char* etag) {
  const char* query = std::strchr(uri, '?');
  const size_t length = std::strlen(etag);
  if (!query || std::strncmp(query, "?v=", 3) || length < 3 || etag[0] != '"' || etag[length - 1] != '"') return false;
  const char* version = query + 3;
  return std::strlen(version) == length - 2 && !std::strncmp(version, etag + 1, length - 2);
}

// The gzip trailer already holds the CRC32 and length of the uncompressed asset.
inline bool gzipEtag(fs::File& file, char* out, size_t size) {
  uint8_t trailer[8];
  const size_t length = file.size();
  if (length < 18 || !file.seek(length - sizeof(trailer))) return false;
  const bool read = file.read(trailer, sizeof(trailer)) == sizeof(trailer);
  if (!file.seek(0) || !read) return false;
  const auto word = [&](int at) {
    return uint32_t(trailer[at]) | uint32_t(trailer[at + 1]) << 8 |
           uint32_t(trailer[at + 2]) << 16 | uint32_t(trailer[at + 3]) << 24;
  };
  const int written = std::snprintf(out, size, "\"%08lx-%lx\"",
      static_cast<unsigned long>(word(0)), static_cast<unsigned long>(word(4)));
  return written > 0 && static_cast<size_t>(written) < size;
}
}  // namespace holo
