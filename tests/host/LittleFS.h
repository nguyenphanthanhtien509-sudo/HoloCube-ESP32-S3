#pragma once
#include "FS.h"
namespace fs {
inline Files seededWeb;
inline bool mountSucceeds = true;
inline size_t hostFsCapacity = 256 * 1024;
inline unsigned formatCalls = 0;
inline unsigned usageQueries = 0;
class LittleFSFS : public FS {
 public:
  bool begin(bool,const char*,unsigned,const char* label) {
    if (!std::strcmp(label,"web")) files=seededWeb;
    return mountSucceeds;
  }
  bool format() { ++formatCalls; files.clear(); return true; }
  size_t totalBytes() const { return hostFsCapacity; }
  size_t usedBytes() const {
    ++usageQueries;
    size_t n=0;
    for (const auto& f:files) n += f.second->size();
    return n;
  }
};
}
