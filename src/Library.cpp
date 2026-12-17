#include "Library.h"
#include <algorithm>
#include <ctime>
#include <esp_system.h>
#ifdef HOLOCUBE_MEDIA_TIMING
#include <esp_timer.h>
#endif

namespace holo {
constexpr char Catalog[] = "/catalog.json";
constexpr char NextCatalog[] = "/catalog.tmp";
constexpr size_t MaxCatalogBytes = 64 * 1024;
constexpr size_t FreeReserve = MaxCatalogBytes + 32 * 1024;

String formatBytes(size_t bytes) {
  if (bytes >= 1024 * 1024) return String(double(bytes) / (1024 * 1024), 1) + " MB";
  if (bytes >= 1024) return String(double(bytes) / 1024, 1) + " KB";
  return String(bytes) + " B";
}

template <class Item>
static auto findId(std::vector<Item>& items, const String& id) -> typename std::vector<Item>::iterator {
  return std::find_if(items.begin(), items.end(), [&](const Item& item) { return item.id == id; });
}

Media* Library::media(const String& id) {
  auto it = findId(media_, id);
  return it == media_.end() ? nullptr : &*it;
}
Playlist* Library::playlist(const String& id) {
  auto it = findId(playlists_, id);
  return it == playlists_.end() ? nullptr : &*it;
}

String Library::id() {
  char value[17];
  snprintf(value, sizeof(value), "%08lx%08lx", static_cast<unsigned long>(esp_random()),
           static_cast<unsigned long>(esp_random()));
  return value;
}

double Library::stamp() {
  const time_t now = time(nullptr);
  const double timestamp = now >= 1700000000 ? double(now) * 1000 : double(millis());
  lastStamp_ = std::max(lastStamp_ + 1, timestamp);
  return lastStamp_;
}

namespace {
bool appendJson(cJSON* array, Json child) {
  if (!child || !cJSON_AddItemToArray(array, child.get())) return false;
  child.release();
  return true;
}

bool jsonString(cJSON* object, const char* key, const String& value) {
  return cJSON_AddStringToObject(object, key, value.c_str()) != nullptr;
}
}

cJSON* Library::json(const Media& item, bool forDisk) {
  Json root(cJSON_CreateObject());
  auto* o = root.get();
  if (!o || !jsonString(o, "id", item.id) || !jsonString(o, "name", item.name) ||
      !cJSON_AddStringToObject(o, "kind", item.video() ? "video" : "image") ||
      !jsonString(o, "mimeType", item.mime) || !cJSON_AddNumberToObject(o, "width", item.width) ||
      !cJSON_AddNumberToObject(o, "height", item.height)) return nullptr;
  if (item.video()) {
    if (!cJSON_AddNumberToObject(o, "fps", item.fps) ||
        !cJSON_AddNumberToObject(o, "durationSec", item.durationMs / 1000.0) ||
        !cJSON_AddNumberToObject(o, "frameCount", item.frames)) return nullptr;
  } else {
    if (!cJSON_AddNullToObject(o, "fps") || !cJSON_AddNullToObject(o, "durationSec") ||
        !cJSON_AddNullToObject(o, "frameCount")) return nullptr;
  }
  if (!cJSON_AddNumberToObject(o, "sizeBytes", item.bytes) ||
      !cJSON_AddNumberToObject(o, "createdAt", item.createdAt) ||
      !cJSON_AddNumberToObject(o, "updatedAt", item.updatedAt)) return nullptr;
  if (forDisk) {
    if (!jsonString(o, "key", item.key) || !jsonString(o, "thumbMime", item.thumbMime)) return nullptr;
  } else {
    if (!jsonString(o, "fileUrl", item.url())) return nullptr;
    if (item.thumbMime.length()) {
      if (!jsonString(o, "thumbnailUrl", item.thumbUrl())) return nullptr;
    } else if (!cJSON_AddNullToObject(o, "thumbnailUrl")) {
      return nullptr;
    }
  }
  return root.release();
}

cJSON* Library::json(const Playlist& item) {
  Json root(cJSON_CreateObject());
  auto* o = root.get();
  if (!o || !jsonString(o, "id", item.id) || !jsonString(o, "name", item.name) ||
      !cJSON_AddNumberToObject(o, "imageDurationSec", item.imageSeconds) ||
      !cJSON_AddBoolToObject(o, "loop", item.loop) || !cJSON_AddBoolToObject(o, "shuffle", item.shuffle) ||
      !cJSON_AddNumberToObject(o, "createdAt", item.createdAt) ||
      !cJSON_AddNumberToObject(o, "updatedAt", item.updatedAt)) return nullptr;
  auto* entries = cJSON_AddArrayToObject(o, "items");
  if (!entries) return nullptr;
  for (const auto& entry : item.items) {
    Json value(cJSON_CreateObject());
    if (!value || !jsonString(value.get(), "entryId", entry.id) ||
        !jsonString(value.get(), "mediaId", entry.mediaId) ||
        !appendJson(entries, std::move(value))) return nullptr;
  }
  return root.release();
}

cJSON* Library::mediaList() const {
  Json list(cJSON_CreateArray());
  if (!list) return nullptr;
  for (const auto& item : media_) {
    if (!appendJson(list.get(), Json(json(item)))) return nullptr;
  }
  return list.release();
}

cJSON* Library::playlistList() const {
  Json list(cJSON_CreateArray());
  if (!list) return nullptr;
  for (const auto& item : playlists_) {
    if (!appendJson(list.get(), Json(json(item)))) return nullptr;
  }
  return list.release();
}

bool Library::begin() {
  ready = fs.begin(false, "/assets", 10, "media");
  if (ready) ready = fs.mkdir("/media") || fs.exists("/media");
  if (!ready) return false;
  capacity_ = fs.totalBytes();
  const bool hasCatalog = fs.exists(Catalog);
  if (hasCatalog && !load()) {
    // A partially parsed catalog cannot be used by playback or exposed in telemetry.
    media_.clear();
    playlists_.clear();
    lastStamp_ = 0;
    ready = false;
    return false;
  }
  if (!hasCatalog) {
    // Preserve unindexed content and refuse writes until a committed catalog can be recovered.
    auto directory = fs.open("/media");
    if (!directory || directory.openNextFile()) {
      ready = false;
      return false;
    }
  }
  discardUpload();
  fs.remove(NextCatalog);
  if (hasCatalog) cleanFiles();
  return ready;
}

static bool isKey(const String& value) {
  if (value.length() != 16) return false;
  for (unsigned i = 0; i < value.length(); ++i) {
    const char c = value[i];
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
  }
  return true;
}

bool Library::load() {
  auto file = fs.open(Catalog);
  if (!file || file.size() > MaxCatalogBytes) return false;
  const size_t size = file.size();
  std::unique_ptr<char[]> data(new (std::nothrow) char[size + 1]);
  if (!data || file.readBytes(data.get(), size) != size || memchr(data.get(), 0, size)) return false;
  data[size] = 0;
  file.close();
  Json root = parse(data.get());
  const auto* mediaArray = field(root.get(), "media");
  const auto* playlists = field(root.get(), "playlists");
  if (!cJSON_IsArray(mediaArray) || !cJSON_IsArray(playlists) ||
      cJSON_GetArraySize(mediaArray) > MaxMedia || cJSON_GetArraySize(playlists) > MaxPlaylists) return false;
  const int maxMediaBytes = static_cast<int>(capacity());
  const cJSON* o;
  cJSON_ArrayForEach(o, mediaArray) {
    Media item;
    item.id = stringValue(field(o, "id"));
    item.name = stringValue(field(o, "name"));
    item.key = stringValue(field(o, "key"));
    item.mime = stringValue(field(o, "mimeType"));
    item.thumbMime = stringValue(field(o, "thumbMime"));
    const auto* width = field(o, "width");
    const auto* height = field(o, "height");
    const auto* bytes = field(o, "sizeBytes");
    if (!integer(width, FrameSize, FrameSize) || !integer(height, FrameSize, FrameSize) ||
        !integer(bytes, 1, maxMediaBytes)) return false;
    item.width = width->valueint;
    item.height = height->valueint;
    item.bytes = bytes->valueint;
    item.createdAt = cJSON_GetNumberValue(field(o, "createdAt"));
    item.updatedAt = cJSON_GetNumberValue(field(o, "updatedAt"));
    if (!isKey(item.key) || !isKey(item.id) || !validLabel(item.name) ||
        (item.mime != PngMime && item.mime != JpegMime && item.mime != MjpegMime) ||
        (item.thumbMime.length() && item.thumbMime != PngMime && item.thumbMime != JpegMime) ||
        !std::isfinite(item.createdAt) || !std::isfinite(item.updatedAt) || media(item.id)) return false;
    if (item.video()) {
      if (!integer(field(o, "fps"), MinMediaFps, MaxMediaFps) ||
          !integer(field(o, "frameCount"), 1, 1000000)) return false;
      const double seconds = cJSON_GetNumberValue(field(o, "durationSec"));
      if (!std::isfinite(seconds) || seconds <= 0 || seconds > 100000) return false;
      item.fps = field(o, "fps")->valueint;
      item.frames = field(o, "frameCount")->valueint;
      item.durationMs = lround(seconds * 1000);
    }
    lastStamp_ = std::max(lastStamp_, item.updatedAt);
    media_.push_back(item);
  }
  cJSON_ArrayForEach(o, playlists) {
    Playlist item;
    item.id = stringValue(field(o, "id"));
    item.name = stringValue(field(o, "name"));
    const auto* duration = field(o, "imageDurationSec");
    const auto* entries = field(o, "items");
    item.createdAt = cJSON_GetNumberValue(field(o, "createdAt"));
    item.updatedAt = cJSON_GetNumberValue(field(o, "updatedAt"));
    if (!isKey(item.id) || !validLabel(item.name) || !integer(duration, MinPlaylistImageSeconds, MaxPlaylistImageSeconds) ||
        !cJSON_IsArray(entries) || cJSON_GetArraySize(entries) > MaxPlaylistItems ||
        !std::isfinite(item.createdAt) || !std::isfinite(item.updatedAt) || playlist(item.id)) return false;
    item.imageSeconds = duration->valueint;
    item.loop = cJSON_IsTrue(field(o, "loop"));
    item.shuffle = cJSON_IsTrue(field(o, "shuffle"));
    const cJSON* entry;
    cJSON_ArrayForEach(entry, entries) {
      Entry e{stringValue(field(entry, "entryId")), stringValue(field(entry, "mediaId"))};
      if (!validLabel(e.id, 64) || !media(e.mediaId)) return false;
      item.items.push_back(e);
    }
    lastStamp_ = std::max(lastStamp_, item.updatedAt);
    playlists_.push_back(item);
  }
  return true;
}

bool Library::save() {
  if (!ready) return false;
  invalidateUsage();
#ifdef HOLOCUBE_MEDIA_TIMING
  const auto started = esp_timer_get_time();
#endif
  Json root(cJSON_CreateObject());
  if (!root) return false;
  auto* mediaArray = cJSON_AddArrayToObject(root.get(), "media");
  auto* playlists = cJSON_AddArrayToObject(root.get(), "playlists");
  if (!mediaArray || !playlists) return false;
  for (const auto& item : media_) {
    if (!appendJson(mediaArray, Json(json(item, true)))) return false;
  }
  for (const auto& item : playlists_) {
    if (!appendJson(playlists, Json(json(item)))) return false;
  }
  char* data = cJSON_PrintUnformatted(root.get());
  if (!data) return false;
  const size_t length = strlen(data);
  bool success = false;
  if (length <= MaxCatalogBytes) {
    auto file = fs.open(NextCatalog, FILE_WRITE);
    if (file) {
      success = file.write(reinterpret_cast<const uint8_t*>(data), length) == length;
      file.close();
      if (success) {
        // File::close() does not report a delayed flush error.
        auto written = fs.open(NextCatalog);
        success = written && written.size() == length;
      }
      success = success && fs.rename(NextCatalog, Catalog);
    }
  }
  cJSON_free(data);
  if (!success) fs.remove(NextCatalog);
#ifdef HOLOCUBE_MEDIA_TIMING
  Serial.printf("MEDIA_TIMING catalog bytes=%u total_us=%lld ok=%d\n",
                unsigned(length), esp_timer_get_time() - started, success);
#endif
  return success;
}

void Library::cleanFiles() {
  auto directory = fs.open("/media");
  for (auto file = directory.openNextFile(); file; file = directory.openNextFile()) {
    const String path = file.path();
    const bool orphan = std::none_of(media_.begin(), media_.end(), [&](const Media& item) {
      return item.path() == path || (item.thumbMime.length() && item.thumbPath() == path);
    });
    file.close();
    if (orphan && path.startsWith("/media/")) fs.remove(path);
  }
}

Library::StorageUsage Library::storageUsage() {
  // usedBytes() traverses every LittleFS block and holds the lock that frame reads need.
  // A mounted filesystem always uses some blocks, so zero also covers a failed query.
  if (ready && !usedBytes_) usedBytes_ = fs.usedBytes();
  const size_t total = capacity(), allocated = ready ? usedBytes_ : 0;
  const size_t free = total > allocated ? total - allocated : 0;
  const size_t ratioLimit = static_cast<uint64_t>(free) * 85 / 100;
  const size_t reserveLimit = free > FreeReserve ? free - FreeReserve : 0;
#ifndef HOLOCUBE_N16R8
  // Reuse normal boot and HTTP telemetry rather than traversing LittleFS from the LCD task.
  statusFreeBytes_.store(total ? free : SIZE_MAX, std::memory_order_relaxed);
#endif
  return {total, allocated, free, std::min(ratioLimit, reserveLimit)};
}

void Library::discardUpload() {
  if (!ready) return;
  invalidateUsage();
  if (fs.exists(StagedMedia)) fs.remove(StagedMedia);
  if (fs.exists(StagedThumb)) fs.remove(StagedThumb);
}

bool Library::install(Media& item, const String& existingId) {
  invalidateUsage();
  auto* existing = media(existingId);
  Media old;
  if (existing) old = *existing;
  item.id = existing ? old.id : id();
  item.key = id();
  item.updatedAt = stamp();
  item.createdAt = existing ? old.createdAt : item.updatedAt;
  if (!fs.rename(StagedMedia, item.path())) return false;
  if (item.thumbMime.length() && !fs.rename(StagedThumb, item.thumbPath())) {
    fs.remove(item.path());
    return false;
  }
  if (existing) *existing = item;
  else media_.push_back(item);
  if (!save()) {
    if (existing) *existing = old;
    else media_.pop_back();
    fs.remove(item.path());
    if (item.thumbMime.length()) fs.remove(item.thumbPath());
    return false;
  }
  if (existing) {
    fs.remove(old.path());
    if (old.thumbMime.length()) fs.remove(old.thumbPath());
  }
  return true;
}

bool Library::rename(const String& id, const String& name) {
  auto* item = media(id);
  if (!item) return false;
  Media old = *item;
  item->name = name;
  item->updatedAt = stamp();
  if (save()) return true;
  *item = old;
  return false;
}

bool Library::remove(const String& id) {
  auto it = findId(media_, id);
  if (it == media_.end()) return false;
  const size_t index = it - media_.begin();
  const Media old = *it;
  auto oldPlaylists = playlists_;
  media_.erase(it);
  for (auto& list : playlists_) {
    const auto before = list.items.size();
    list.items.erase(std::remove_if(list.items.begin(), list.items.end(),
      [&](const Entry& entry) { return entry.mediaId == id; }), list.items.end());
    if (list.items.size() != before) list.updatedAt = stamp();
  }
  if (!save()) {
    media_.insert(media_.begin() + index, old);
    playlists_ = std::move(oldPlaylists);
    return false;
  }
  fs.remove(old.path());
  if (old.thumbMime.length()) fs.remove(old.thumbPath());
  return true;
}

bool Library::putPlaylist(Playlist& item) {
  auto* existing = playlist(item.id);
  Playlist old;
  item.updatedAt = stamp();
  if (existing) {
    old = *existing;
    *existing = item;
  } else {
    item.id = id();
    item.createdAt = item.updatedAt;
    playlists_.push_back(item);
  }
  if (save()) return true;
  if (existing) *existing = old;
  else playlists_.pop_back();
  return false;
}

bool Library::removePlaylist(const String& id) {
  auto it = findId(playlists_, id);
  if (it == playlists_.end()) return false;
  const size_t index = it - playlists_.begin();
  Playlist old = *it;
  playlists_.erase(it);
  if (save()) return true;
  playlists_.insert(playlists_.begin() + index, std::move(old));
  return false;
}
}
