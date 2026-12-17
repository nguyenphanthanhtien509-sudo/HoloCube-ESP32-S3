#pragma once
#include "FS.h"
inline std::map<std::string,std::map<std::string,fs::Bytes>> hostNvs;
inline unsigned hostNvsWrites = 0;
inline bool hostFailNextNvsWrite = false;
class Preferences {
 public:
  std::map<std::string,fs::Bytes>* stored = nullptr;
  bool begin(const char* name,bool) { stored = &hostNvs[name]; return true; }
  bool remove(const char* key) { return stored->erase(key) != 0; }
  size_t getBytesLength(const char* key) { return (*stored)[key].size(); }
  size_t getBytes(const char* key,void* data,size_t n) {
    auto& a=(*stored)[key];
    if (a.size()!=n) return 0;
    std::memcpy(data,a.data(),n);
    return n;
  }
  size_t putBytes(const char* key,const void* data,size_t n) {
    if (hostFailNextNvsWrite) {
      hostFailNextNvsWrite = false;
      return 0;
    }
    auto bytes=static_cast<const uint8_t*>(data);
    (*stored)[key]={bytes,bytes+n};
    ++hostNvsWrites;
    return n;
  }
};
