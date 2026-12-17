#pragma once
#include "Arduino.h"
#include <map>
#include <memory>
#include <vector>
#define FILE_WRITE "w"
namespace fs {
using Bytes = std::vector<uint8_t>;
using Files = std::map<std::string,std::shared_ptr<Bytes>>;
inline size_t readCalls = 0;
inline void (*hostReadHook)() = nullptr;
inline void (*hostRenameHook)(const String&, const String&) = nullptr;
inline size_t requestedBytes = 0;
inline size_t seekCalls = 0;
inline size_t maxRead = SIZE_MAX;
inline size_t maxWrite = SIZE_MAX;
inline bool rejectCatalogRename = false;
inline bool loseBufferedCatalogByte = false;
class File {
  std::shared_ptr<Bytes> data;
  std::string name;
  size_t pos = 0;
  std::vector<std::pair<std::string, std::shared_ptr<Bytes>>> children;
  size_t child = 0;
 public:
  File() = default;
  File(std::shared_ptr<Bytes> data,const std::string& name) : data(data), name(name) {}
  explicit operator bool() const { return bool(data); }
  size_t size() const { return data ? data->size() : 0; }
  void close() { data.reset(); }
  bool seek(size_t offset) { ++seekCalls; if (offset > size()) return false; pos = offset; return bool(data); }
  size_t read(uint8_t* bytes,size_t n) {
    if (!data) return 0;
    ++readCalls;
    if (hostReadHook) hostReadHook();
    requestedBytes += n;
    n = std::min({n, size() - pos, maxRead});
    if (n) std::memcpy(bytes,data->data()+pos,n);
    pos += n;
    return n;
  }
  size_t readBytes(char* bytes,size_t n) { return read(reinterpret_cast<uint8_t*>(bytes),n); }
  size_t write(const uint8_t* bytes,size_t n) {
    if (!data) return 0;
    n = std::min(n, maxWrite);
    const size_t persisted = n && loseBufferedCatalogByte && name == "/catalog.tmp" ? n - 1 : n;
    data->insert(data->end(),bytes,bytes+persisted);
    return n;
  }
  const char* path() const { return name.c_str(); }
  void addChild(const std::string& key, const std::shared_ptr<Bytes>& bytes) { children.push_back({key, bytes}); }
  File openNextFile() {
    if (child >= children.size()) return {};
    const auto& entry = children[child++];
    return {entry.second, entry.first};
  }
};
class FS {
 public:
  Files files;
  File open(const String& path,const char* mode="r") {
    if (path == "/media" && *mode == 'r') {
      File directory(std::make_shared<Bytes>(), "/media");
      for (const auto& entry : files) {
        if (entry.first.rfind("/media/", 0) == 0) directory.addChild(entry.first, entry.second);
      }
      return directory;
    }
    if (*mode == 'w') files[path.s] = std::make_shared<Bytes>();
    auto it = files.find(path.s);
    return it==files.end() ? File() : File(it->second,it->first);
  }
  bool exists(const String& path) const { return files.count(path.s); }
  bool mkdir(const String&) { return true; }
  bool remove(const String& path) { return files.erase(path.s); }
  bool rename(const String& from,const String& to) {
    if (hostRenameHook) hostRenameHook(from, to);
    if (!exists(from) || (rejectCatalogRename && to == "/catalog.json")) return false;
    files[to.s] = files[from.s];
    files.erase(from.s);
    return true;
  }
};
}
