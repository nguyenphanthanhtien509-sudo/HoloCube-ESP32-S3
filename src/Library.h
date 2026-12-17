#pragma once

#include "MediaFormat.h"
#include <LittleFS.h>
#ifndef HOLOCUBE_N16R8
#include <atomic>
#endif
#include <vector>

namespace holo {
struct Media {
  String id, name, key, mime, thumbMime;
  int width = 0, height = 0, fps = 0;
  uint32_t frames = 0, durationMs = 0, bytes = 0;
  double createdAt = 0, updatedAt = 0;

  bool video() const { return mime == MjpegMime; }
  String path() const { return "/media/" + key + ".bin"; }
  String thumbPath() const { return "/media/" + key + ".thumb"; }
  String url() const { return "/api/media/" + id + "/file?v=" + key; }
  String thumbUrl() const { return "/api/media/" + id + "/thumb?v=" + key; }
};

struct Entry { String id, mediaId; };

constexpr int MinPlaylistImageSeconds = 1;
constexpr int MaxPlaylistImageSeconds = 300;

struct Playlist {
  String id, name;
  int imageSeconds = 5;
  bool loop = true, shuffle = false;
  double createdAt = 0, updatedAt = 0;
  std::vector<Entry> items;
};

constexpr size_t MaxMedia = 64;
constexpr size_t MaxPlaylists = 12;
constexpr size_t MaxPlaylistItems = 32;
constexpr size_t MaxThumbBytes = 96 * 1024;
constexpr char StagedMedia[] = "/upload.bin";
constexpr char StagedThumb[] = "/upload.thumb";

class Library {
 public:
  bool begin();
  Media* media(const String& id);
  Playlist* playlist(const String& id);
  cJSON* mediaList() const;
  cJSON* playlistList() const;
  static cJSON* json(const Media& media, bool forDisk = false);
  static cJSON* json(const Playlist& playlist);
  static String id();
  double stamp();
  bool install(Media& item, const String& existingId);
  bool rename(const String& id, const String& name);
  bool remove(const String& id);
  bool putPlaylist(Playlist& item);
  bool removePlaylist(const String& id);
  void discardUpload();
  size_t capacity() const { return ready ? capacity_ : 0; }
  struct StorageUsage {
    size_t capacity;
    size_t used;
    size_t free;
    size_t uploadLimit;
  };
  // Cached between library mutations. Call only from setup and the HTTP task.
  StorageUsage storageUsage();
#ifndef HOLOCUBE_N16R8
  size_t statusFreeBytes() const { return statusFreeBytes_.load(std::memory_order_relaxed); }
#endif
  size_t uploadLimit() { return storageUsage().uploadLimit; }
  size_t mediaCount() const { return media_.size(); }
  size_t playlistCount() const { return playlists_.size(); }

  fs::LittleFSFS fs;
  bool ready = false;

 private:
  void invalidateUsage() { usedBytes_ = 0; }
  bool save();
  bool load();
  void cleanFiles();
  std::vector<Media> media_;
  std::vector<Playlist> playlists_;
  size_t capacity_ = 0;
  size_t usedBytes_ = 0;  // Zero means measure on the next query.
#ifndef HOLOCUBE_N16R8
  std::atomic<size_t> statusFreeBytes_{SIZE_MAX};
#endif
  double lastStamp_ = 0;
};

String formatBytes(size_t bytes);
}
