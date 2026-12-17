#include "Multipart.h"
#include "HttpAdmission.h"
#include "NetworkMode.h"
#include "HttpCache.h"
#include "FanPolicy.h"

#include <array>
#include <cassert>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <iterator>
#include <string>

using namespace holo;
namespace {
size_t allocation = 0;
size_t failAt = 0;
size_t liveAllocations = 0;

void* allocateOnce(size_t size) {
  if (++allocation == failAt) return nullptr;
  void* ptr = std::malloc(size);
  if (ptr) ++liveAllocations;
  return ptr;
}

void release(void* ptr) {
  if (ptr) {
    assert(liveAllocations > 0);
    --liveAllocations;
    std::free(ptr);
  }
}

struct FailAllocation {
  explicit FailAllocation(size_t ordinal) {
    allocation = liveAllocations = 0;
    failAt = ordinal;
    cJSON_Hooks hooks{allocateOnce, release};
    cJSON_InitHooks(&hooks);
  }
  ~FailAllocation() {
    cJSON_InitHooks(nullptr);
    assert(liveAllocations == 0);
  }
};

void stage(Library& library, const std::string& bytes) {
  auto file = library.fs.open(StagedMedia, FILE_WRITE);
  assert(file.write(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size()) == bytes.size());
}

Media video(unsigned fps, unsigned ms, size_t bytes) {
  Media item;
  item.name = "Video";
  item.mime = MjpegMime;
  item.width = item.height = FrameSize;
  item.fps = fps;
  item.frames = fps;
  item.durationMs = ms;
  item.bytes = bytes;
  return item;
}

void savedPlaylist(Library& library, const Media& item, Playlist& playlist) {
  playlist.name = "Videos";
  playlist.items.push_back({"entry", item.id});
  assert(library.putPlaylist(playlist));
}

void reload(const Library& source, const Media& item, const Playlist& playlist, int fps) {
  Library rebooted;
  rebooted.fs.files = source.fs.files;
  assert(rebooted.begin());
  assert(rebooted.media(item.id) && rebooted.media(item.id)->fps == fps);
  assert(rebooted.playlist(playlist.id) &&
         rebooted.playlist(playlist.id)->items[0].mediaId == item.id);
}

void failSave(size_t ordinal, bool forbidRename, bool failWrite, bool loseBuffered = false) {
  Library library;
  assert(library.begin());
  stage(library, "original bytes");
  auto original = video(35, 1000, 14);
  assert(library.install(original, ""));
  Playlist playlist;
  savedPlaylist(library, original, playlist);
  const auto filePath = original.path().s;
  const auto oldCatalog = *library.fs.files.at("/catalog.json");

  stage(library, "new bytes");
  auto replacement = video(40, 1000, 9);
  fs::rejectCatalogRename = forbidRename;
  fs::maxWrite = failWrite ? 12 : SIZE_MAX;
  fs::loseBufferedCatalogByte = loseBuffered;
  bool saved;
  {
    FailAllocation failure(ordinal);
    saved = library.install(replacement, original.id);
  }
  fs::rejectCatalogRename = false;
  fs::maxWrite = SIZE_MAX;
  fs::loseBufferedCatalogByte = false;
  if (saved) {
    assert(!forbidRename && !failWrite && !loseBuffered && allocation < ordinal);
    reload(library, original, playlist, 40);
  } else {
    assert(*library.fs.files.at("/catalog.json") == oldCatalog);
    assert(library.fs.files.count(filePath) && !library.fs.files.count(replacement.path().s));
    assert(!library.fs.files.count("/catalog.tmp"));
    reload(library, original, playlist, 35);
  }
}

void testReadAt() {
  fs::FS fs;
  auto bytes = std::make_shared<fs::Bytes>(11000);
  for (size_t i = 0; i < bytes->size(); ++i) (*bytes)[i] = i % 251;
  fs.files["/frames"] = bytes;
  // Reproduce the previous indexed-read path with the same two spans.
  MediaReader prior;
  std::array<uint8_t, 5000> oldFrame{};
  assert(prior.open(fs, "/frames"));
  fs::readCalls = fs::requestedBytes = fs::seekCalls = 0;
  assert(prior.rewind(1) && prior.read(oldFrame.data(), oldFrame.size()));
  assert(prior.rewind(5001) && prior.read(oldFrame.data(), 300));
  assert(fs::readCalls == 3 && fs::requestedBytes == 12288 && fs::seekCalls == 2);
  prior.close();

  MediaReader reader;
  assert(reader.open(fs, "/frames"));
  assert(reader.byte() == (*bytes)[0]);  // Leaves scan buffer lookahead in the File.
  fs::readCalls = fs::requestedBytes = fs::seekCalls = 0;
  std::array<uint8_t, 5000> first{};
  assert(reader.readAt(1, first.data(), first.size()));
  assert(std::equal(first.begin(), first.end(), bytes->begin() + 1));
  assert(fs::readCalls == 1 && fs::requestedBytes == first.size() && fs::seekCalls == 1);
  std::array<uint8_t, 300> second{};
  assert(reader.readAt(5001, second.data(), second.size()));
  assert(std::equal(second.begin(), second.end(), bytes->begin() + 5001));
  assert(fs::readCalls == 2 && fs::requestedBytes == 5300 && fs::seekCalls == 1);
  assert(!reader.readAt(10999, second.data(), second.size()));
  assert(!reader.readAt(UINT32_MAX, second.data(), 1));
  assert(!reader.readAt(0, nullptr, 1));
  assert(fs::readCalls == 2);
  fs::maxRead = 4;
  assert(!reader.readAt(20, second.data(), 30) && reader.position() == 24);
  fs::maxRead = SIZE_MAX;
  assert(reader.readAt(24, second.data(), second.size()));
  assert(reader.byte() == (*bytes)[324]);
  reader.close();
  assert(!reader.readAt(0, second.data(), 1));
}

void catalogRoundTrip(int fps) {
  Library library;
  assert(library.begin());
  std::ifstream file("samples/bench/bench-blackmotion-20fps-q75.mjpeg", std::ios::binary);
  auto bytes = std::make_shared<fs::Bytes>(std::istreambuf_iterator<char>(file),
                                          std::istreambuf_iterator<char>());
  assert(!bytes->empty());
  library.fs.files["/fixture"] = bytes;
  MediaReader reader;
  std::array<uint8_t, MaxJpegBytes> buffer{};
  size_t length = 0;
  int width = 0, height = 0;
  assert(reader.open(library.fs, "/fixture") && reader.jpeg(buffer.data(), length, width, height));
  const std::string jpeg(reinterpret_cast<const char*>(buffer.data()), length);
  const std::string meta = "HOLOCUBE|v=1|w=240|h=240|fps=" + std::to_string(fps) +
      "|frames=" + std::to_string(fps) + "|ms=1000";
  std::string clip = jpeg.substr(0, 2) + std::string("\xff\xfe\0", 3) +
      char(meta.size() + 2) + meta + jpeg.substr(2);
  for (int frame = 1; frame < fps; ++frame) clip += jpeg;
  stage(library, clip);
  Format format;
  const bool accepted = inspectMedia(library.fs, StagedMedia, true, false, format);
  assert(accepted == (fps >= MinMediaFps && fps <= MaxMediaFps));
  if (!accepted) return;
  assert(format.fps == fps && format.frames == unsigned(fps));
  auto item = video(format.fps, format.durationMs, clip.size());
  assert(library.install(item, ""));
  Playlist playlist;
  savedPlaylist(library, item, playlist);
  reload(library, item, playlist, fps);
  assert(library.remove(item.id));
  assert(library.playlist(playlist.id)->items.empty());
}

void testMultipart() {
  Library library;
  assert(library.begin());
  const std::string type = "multipart/form-data; boundary=HostTest";
  const std::string header = "--HostTest\r\nContent-Disposition: form-data; name=\"file\"; filename=\"ignored.jpg\"\r\n\r\n";
  const std::string tail = "\r\n--HostTest--\r\n";
  const std::string valid = header + "sample binary" + tail;
  {
    httpd_req_t req{valid.size(), type, valid};
    Multipart upload(&req, library);
    assert(!upload.receive() && upload.mediaBytes == 13);
    assert(library.fs.exists(StagedMedia));
    assert(!library.fs.exists("/ignored.jpg"));
    library.discardUpload();
  }
  {
    httpd_req_t req{valid.size(), type, valid.substr(0, valid.size() - 9)};
    Multipart upload(&req, library);
    assert(upload.receive().status == 400);
    library.discardUpload();
    assert(!library.fs.exists(StagedMedia));
  }
  {
    httpd_req_t req{valid.size(), type, valid.substr(0, valid.size() - 9), 0, 0, HTTPD_SOCK_ERR_TIMEOUT};
    Multipart upload(&req, library);
    assert(upload.receive().status == 408);
    library.discardUpload();
    assert(!library.fs.exists(StagedMedia));
  }
  {
    const auto originalClock = hostClock;
    hostClock = (uint64_t(UINT32_MAX) - 15000) * 1000;
    httpd_req_t req{valid.size(), type, valid, 0, 10000000};
    Multipart upload(&req, library);
    assert(upload.receive().status == 408);
    library.discardUpload();
    assert(!library.fs.exists(StagedMedia));
    hostClock = originalClock;
  }
  {
    const std::string body = header + std::string(2048,'F') + tail;
    httpd_req_t req{body.size(), type, body, 0, 0, 0, [](size_t position) {
      if (position > 256) thermalLatch().store(ThermalReason::Overtemperature);
    }};
    Multipart upload(&req, library);
    assert(upload.receive().status == 503 && req.position < req.content_len);
    library.discardUpload();
    assert(!library.fs.exists(StagedMedia));
    thermalLatch().store(ThermalReason::None);
  }
  {
    httpd_req_t req{library.uploadLimit() + 8193, type, ""};
    Multipart upload(&req, library);
    assert(upload.receive().status == 413 && !library.fs.exists(StagedMedia));
  }
  {
    const auto oldCapacity = fs::hostFsCapacity;
    fs::hostFsCapacity = 1024 * 1024;
    Library spacious;
    assert(spacious.begin());
    assert(spacious.uploadLimit() == 891289);
    const std::string body = header + std::string(spacious.uploadLimit() + 1, 'F') + tail;
    httpd_req_t req{body.size(), type, body};
    Multipart directUpload(&req, spacious);
    assert(directUpload.receive().status == 413);
    spacious.discardUpload();
    assert(!spacious.fs.exists(StagedMedia) && !spacious.fs.exists(StagedThumb));
    spacious.fs.files["/media/existing.bin"] = std::make_shared<fs::Bytes>(fs::hostFsCapacity - 100 * 1024);
    const auto usage = spacious.storageUsage();
    assert(usage.capacity - usage.used == usage.free && usage.free == 100 * 1024);
    assert(usage.uploadLimit == 4 * 1024);  // The 96 KiB minimum reserve is stricter here.
    fs::hostFsCapacity = oldCapacity;
  }
}

void testMultipartDrain() {
  Library library;
  assert(library.begin());
  const std::string type = "multipart/form-data; boundary=HostTest";
  const std::string invalid = "--Wrong\r\n" + std::string(128, 'X');
  {
    httpd_req_t req{invalid.size(), type, invalid};
    Multipart upload(&req, library);
    assert(upload.receive().status == 400 && req.position > 0 && req.position < req.content_len);
    upload.drain(req.content_len - req.position);
    assert(req.position == req.content_len && !library.fs.exists(StagedMedia));
  }
  {
    httpd_req_t req{invalid.size(), type, invalid};
    Multipart upload(&req, library);
    upload.drain(req.content_len - 1);
    assert(req.position == 0);
  }
  {
    const auto before = hostClock;
    httpd_req_t req{invalid.size(), type, invalid, 0, 1900000};
    Multipart upload(&req, library);
    upload.drain(req.content_len);
    // A trickling client is cut off at the deadline, including the read in progress.
    assert(req.position == 7 * 17 && hostClock - before == 15000000);
    hostClock = before;
  }
  {
    const auto before = hostClock;
    httpd_req_t req{invalid.size(), type, invalid, 0, 60000000};
    Multipart upload(&req, library);
    upload.drain(req.content_len);
    // A silent client releases the HTTP task after the idle limit, not the 5 s socket timeout.
    assert(req.position == 0 && hostClock - before == 2000000);
    hostClock = before;
  }
  {
    const auto before = hostClock;
    httpd_req_t req{invalid.size(), type, invalid.substr(0, 17), 0, 1000, HTTPD_SOCK_ERR_TIMEOUT};
    Multipart upload(&req, library);
    upload.drain(req.content_len);
    assert(req.position == 17 && hostClock - before == 2000);
    hostClock = before;
  }
  {
    httpd_req_t req{invalid.size(), type, invalid, 0, 0, 0, [](size_t) {
      thermalLatch().store(ThermalReason::Overtemperature);
    }};
    Multipart upload(&req, library);
    upload.drain(req.content_len);
    assert(req.position == 17 && !library.fs.exists(StagedMedia));
    thermalLatch().store(ThermalReason::None);
  }
}

// Status polling must not rescan the filesystem, and every mutation must be visible afterwards.
void testStorageUsageCache() {
  const auto oldCapacity = fs::hostFsCapacity;
  fs::hostFsCapacity = 1024 * 1024;
  Library library;
  assert(library.begin());
  stage(library, std::string(100, 'a'));
  Media item = video(20, 1000, 100);
  assert(library.install(item, ""));
  const auto first = library.storageUsage();
  const auto queries = fs::usageQueries;
  for (int i = 0; i < 20; ++i) assert(library.storageUsage().used == first.used);
  assert(fs::usageQueries == queries);
  assert(library.rename(item.id, "A much longer media name than before"));
  assert(library.storageUsage().used > first.used && fs::usageQueries == queries + 1);
  stage(library, std::string(5000, 'b'));
  library.discardUpload();
  const auto discarded = library.storageUsage().used;
  assert(fs::usageQueries == queries + 2);
  Playlist playlist;
  savedPlaylist(library, item, playlist);
  const auto listed = library.storageUsage().used;
  assert(listed > discarded);
  assert(library.removePlaylist(playlist.id) && library.storageUsage().used < listed);
  const auto beforeRemove = library.storageUsage().used;
  assert(library.remove(item.id) && library.storageUsage().used + 100 <= beforeRemove);
  fs::hostFsCapacity = oldCapacity;
}

void testHttpCache() {
  Library library;
  assert(library.begin());
  stage(library, std::string(100, 'a'));
  Media item = video(20, 1000, 100);
  assert(library.install(item, ""));
  const Media first = *library.media(item.id);
  assert(uriHasVersion(first.url().c_str(), first.key.c_str()));
  assert(uriHasVersion(first.thumbUrl().c_str(), first.key.c_str()));
  assert(!uriHasVersion(("/api/media/" + first.id + "/file").c_str(), first.key.c_str()));
  assert(!uriHasVersion((first.url() + "0").c_str(), first.key.c_str()));
  // A replaced payload gets a new URL, so a cached copy of the old one is never shown for it.
  stage(library, std::string(100, 'b'));
  Media next = video(20, 1000, 100);
  assert(library.install(next, item.id));
  const Media second = *library.media(item.id);
  assert(second.url() != first.url() && !uriHasVersion(first.url().c_str(), second.key.c_str()));
  assert(library.remove(item.id));

  auto bytes = std::make_shared<fs::Bytes>(fs::Bytes{
      0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0x78, 0x56, 0x34, 0x12, 0x0a, 0, 0, 0});
  fs::File asset(bytes, "/app.js.gz");
  char tag[24], small[8];
  assert(gzipEtag(asset, tag, sizeof(tag)) && std::string(tag) == "\"12345678-a\"");
  uint8_t magic = 0;
  assert(asset.read(&magic, 1) == 1 && magic == 0x1f);  // The body still starts at the beginning.
  assert(!gzipEtag(asset, small, sizeof(small)));
  fs::File truncated(std::make_shared<fs::Bytes>(17), "/x.gz");
  assert(!gzipEtag(truncated, tag, sizeof(tag)));

  // Web OS assets are immutable only under the exact content version the packager stamped.
  assert(uriMatchesEtag("/app.js?v=12345678-a", tag));
  assert(!uriMatchesEtag("/app.js", tag));
  assert(!uriMatchesEtag("/app.js?v=61", tag));
  assert(!uriMatchesEtag("/app.js?v=12345678-a0", tag));
  assert(!uriMatchesEtag("/app.js?v=12345678-", tag));
  assert(!uriMatchesEtag("/app.js?x=12345678-a", tag));
}

void testFanPolicy() {
  static_assert(FanPolicy::Pin == 3, "N4R2 fan PWM must use GPIO3");
  FanPolicy fan;
  assert(fan.update({49.9f, 49.9f, true}) == 0);
  assert(fan.update({50, 50, true}) == 100);
  assert(fan.update({50, 50, true}) == 40);
  assert(fan.update({55, 55, true}) == 58);
  assert(fan.update({60, 60, true}) == 75);
  assert(fan.update({65, 65, true}) == 88);
  assert(fan.update({70, 58, true}) == 100);
  assert(fan.update({65, 70, true}) == 100);
  assert(fan.update({48, 48, true}) == 40);
  assert(fan.update({45, 45, true}) == 0);
  assert(fan.update({48, 48, true}) == 0);
  assert(fan.update({40, 40, false}) == 100);
  assert(fan.update({NAN, NAN, true}) == 100);
  assert(fan.update({40, 40, true}) == 0);
  assert(fan.update({70, 40, true}) == 100);
  std::cout << "PASS: fan start pulse, PWM ramp, hysteresis, hot raw and invalid samples\n";
}

void testThermalPolicy() {
  struct Boundary { float raw; ThermalReason reason; };
  for (const Boundary boundary : {Boundary{80.f, ThermalReason::None},
                                   Boundary{84.9f, ThermalReason::None},
                                   Boundary{85.f, ThermalReason::Overtemperature},
                                   Boundary{85.1f, ThermalReason::Overtemperature}}) {
    ThermalPolicy boot;
    boot.sample(0, boundary.raw);
    assert(boot.valid(0) && boot.reason() == boundary.reason);
    boot.sample(1000, 25.f);
    assert(boot.reason() == boundary.reason);

    ThermalPolicy runtime;
    runtime.sample(0, 25.f);
    runtime.sample(1000, boundary.raw);
    assert(runtime.valid(1000) && runtime.reason() == boundary.reason);
    assert(runtime.filtered() < HOLOCUBE_THERMAL_SHUTDOWN_C);
  }

  ThermalPolicy overtemperature;
  overtemperature.sample(0, 85.f);

  for (const auto failure : {ThermalReason::SensorInit, ThermalReason::SensorRead, ThermalReason::SensorInvalid}) {
    ThermalPolicy policy;
    policy.sample(0, NAN, failure);
    policy.sample(1000, INFINITY, failure);
    assert(!policy.valid(1000) && policy.reason() == ThermalReason::None);
    policy.sample(2000, NAN, failure);
    assert(!policy.valid(2000) && policy.reason() == failure);
  }

  ThermalPolicy recover;
  recover.sample(0, NAN);
  recover.sample(1000, INFINITY);
  recover.sample(2000, 25.f);
  recover.sample(3000, -11.f);
  recover.sample(4000, 101.f);
  assert(!recover.valid(4000) && recover.reason() == ThermalReason::None);
  recover.sample(5000, INFINITY);
  assert(recover.reason() == ThermalReason::SensorInvalid);

  const uint32_t nearWrap = UINT32_MAX - 1000;
  ThermalPolicy stale;
  stale.sample(nearWrap, 26.f);
  stale.checkAge(nearWrap + 3499u);
  assert(stale.valid(nearWrap + 3499u));
  stale.checkAge(nearWrap + 3500u);
  assert(!stale.valid(nearWrap + 3500u) && stale.reason() == ThermalReason::SensorStale);
  assert(!ThermalPolicy::readyForSleep(nearWrap + 3499u, nearWrap, false, true));
  assert(ThermalPolicy::readyForSleep(nearWrap + 3500u, nearWrap, false, false));
  assert(ThermalPolicy::readyForSleep(nearWrap + 1u, nearWrap, true, true));

  for (const auto state : {NetworkState::ApStarting, NetworkState::ApActive, NetworkState::Offline}) {
    HttpAdmission gate;
    gate.accept(state != NetworkState::Offline);
    assert(gate.enter() == (state != NetworkState::Offline));
    gate.leave();
    thermalLatch().store(overtemperature.reason());
    gate.accept(true); // A late network event cannot reopen request admission.
    assert(!gate.enter());
    gate.leave();
    thermalLatch().store(ThermalReason::None);
  }
}

void testBootAndCommitRecovery() {
  const auto unindexed = std::make_shared<fs::Bytes>(12, 0xab);
  Library noCatalog;
  noCatalog.fs.files["/media/recoverable.mjpeg"] = unindexed;
  assert(!noCatalog.begin() && noCatalog.mediaCount() == 0);
  assert(noCatalog.fs.files.at("/media/recoverable.mjpeg") == unindexed);
  assert(!noCatalog.ready);

  Library source;
  assert(source.begin());
  stage(source, "original bytes");
  auto old = video(35, 1000, 14);
  assert(source.install(old, ""));
  Playlist list;
  savedPlaylist(source, old, list);
  const auto catalogBefore = *source.fs.files.at("/catalog.json");

  // Freeze persistent state just before the atomic rename while also tripping thermal protection.
  static Library* active = nullptr;
  static fs::Files beforeRename;
  active = &source;
  fs::hostRenameHook = [](const String&, const String& to) {
    if (to == "/catalog.json") {
      beforeRename = active->fs.files;
      thermalLatch().store(ThermalReason::Overtemperature);
    }
  };
  stage(source, "replacement bytes");
  auto replacement = video(40, 1000, 17);
  assert(source.install(replacement, old.id));
  fs::hostRenameHook = nullptr;
  thermalLatch().store(ThermalReason::None);
  assert(beforeRename.count(replacement.path().s) && beforeRename.count(old.path().s));
  assert(*beforeRename.at("/catalog.json") == catalogBefore);

  Library rebootBeforeCommit;
  rebootBeforeCommit.fs.files = beforeRename;
  assert(rebootBeforeCommit.begin());
  assert(rebootBeforeCommit.media(old.id)->key == old.key);
  assert(rebootBeforeCommit.playlist(list.id)->items[0].mediaId == old.id);
  assert(rebootBeforeCommit.fs.exists(old.path()) && !rebootBeforeCommit.fs.exists(replacement.path()));
  assert(!rebootBeforeCommit.fs.exists("/catalog.tmp"));

  Library rebootAfterCommit;
  rebootAfterCommit.fs.files = source.fs.files;
  assert(rebootAfterCommit.begin());
  assert(rebootAfterCommit.media(old.id)->key == replacement.key);
  assert(rebootAfterCommit.playlist(list.id)->items[0].mediaId == old.id);
  assert(!rebootAfterCommit.fs.exists(old.path()) && rebootAfterCommit.fs.exists(replacement.path()));

  Library brokenPlaylist;
  brokenPlaylist.fs.files = source.fs.files;
  auto raw = source.fs.files.at("/catalog.json");
  const std::string text(raw->begin(), raw->end());
  Json parsed(parse(text.c_str()));
  auto* entries = cJSON_GetObjectItem(cJSON_GetArrayItem(cJSON_GetObjectItem(parsed.get(), "playlists"), 0), "items");
  assert(cJSON_ReplaceItemInObject(cJSON_GetArrayItem(entries, 0), "mediaId", cJSON_CreateString("missing")));
  char* invalid = cJSON_PrintUnformatted(parsed.get());
  assert(invalid);
  brokenPlaylist.fs.files["/catalog.json"] = std::make_shared<fs::Bytes>(invalid, invalid + strlen(invalid));
  cJSON_free(invalid);
  assert(!brokenPlaylist.begin() && brokenPlaylist.mediaCount() == 0 && brokenPlaylist.playlistCount() == 0);
  assert(brokenPlaylist.fs.exists(replacement.path()));

  Library full;
  assert(full.begin());
  full.fs.files["/media/full.bin"] = std::make_shared<fs::Bytes>(full.capacity(), 0x5a);
  const std::string body = "--full\r\n";
  httpd_req_t request{body.size(), "multipart/form-data; boundary=full", body};
  Multipart upload(&request, full);
  assert(upload.receive().status == 413 && !full.fs.exists(StagedMedia));
  assert(full.fs.files.at("/media/full.bin")->size() == full.capacity());
}

void testHttpAdmission() {
  HttpAdmission gate;
  assert(gate.idle());
  assert(!gate.enter());
  gate.leave();
  gate.accept(true);
  assert(gate.enter());
  gate.accept(false);
  assert(!gate.idle());
  assert(!gate.enter());
  gate.leave();
  assert(!gate.idle());
  gate.leave();
  assert(gate.idle());
  gate.accept(true);
  assert(gate.enter());
  gate.leave();
  assert(gate.idle());
}

void testNetworkMode() {
  using State = NetworkState;
  NetworkMode mode;
  assert(mode.state() == State::ApStarting && mode.apRemaining(90000) == 0);
  mode.apReady(250);
  assert(mode.apRemaining(250) == 30000);
  assert(!mode.apCanStop(30249, 1, false, true) && mode.state() == State::ApActive);
  assert(!mode.apCanStop(31000, 2, false, true));
  assert(!mode.apCanStop(32000, 1, true, true) && mode.state() == State::ApActive);
  assert(!mode.apCanStop(33000, 0, true, true) && mode.apRemaining(33000) == 30000);
  assert(!mode.apCanStop(63000, 1, false, true) && mode.state() == State::ApActive);

  // Last departure and a short-lived association observed only through its leave event.
  assert(!mode.apCanStop(64000, 0, false, true));
  assert(!mode.apCanStop(93999, 0, true, true));
  assert(!mode.apCanStop(123999, 0, false, false) && mode.state() == State::ApShutdown);
  assert(!mode.apCanStop(124099, 0, false, false));
  assert(!mode.apCanStop(124100, 1, false, false) && mode.state() == State::ApActive);

  assert(!mode.apCanStop(125000, 0, true, true));
  assert(!mode.apCanStop(155000, -1, false, true));
  assert(!mode.apCanStop(155001, 0, false, false));
  assert(!mode.apCanStop(155100, 0, false, true));
  assert(!mode.apCanStop(155101, 0, false, false));
  assert(mode.apCanStop(155102, 0, false, true));

  mode.set(State::Offline, "AP_IDLE_TIMEOUT");
  assert(mode.state() == State::Offline && mode.apRemaining(300000) == 0);
  const NetworkMode reset;
  assert(reset.state() == State::ApStarting);

  const uint32_t beforeWrap = UINT32_MAX - 1000;
  mode.apReady(beforeWrap);
  assert(mode.apRemaining(beforeWrap + 29999u) == 1);
  assert(!mode.apCanStop(beforeWrap + 30000u, 0, false, true));
  assert(mode.apCanStop(beforeWrap + 30100u, 0, false, true));
}

void testMountAndJson() {
  fs::mountSucceeds = false;
  Library offline;
  offline.fs.files["/media/preserve.bin"] = std::make_shared<fs::Bytes>(1, 42);
  assert(!offline.begin() && !offline.ready && fs::formatCalls == 0);
  assert(offline.fs.files.count("/media/preserve.bin"));
  fs::mountSucceeds = true;
  assert(parse(R"({"name":"literal \\u0000","ok":true})"));
  assert(!parse(R"({"name":"bad\u0000suffix"})"));
  assert(!parse(R"({"name\u0000other":"bad"})"));
  assert(!parse("[[[[[[[[[[[[[0]]]]]]]]]]]]]"));
  Library broken;
  const std::string clean = R"({"media":[],"playlists":[]})";
  broken.fs.files["/catalog.json"] = std::make_shared<fs::Bytes>(clean.begin(), clean.end());
  broken.fs.files["/catalog.json"]->push_back(0);
  broken.fs.files["/catalog.json"]->push_back('x');
  assert(!broken.begin());
}
}

int main() {
  testReadAt();
  testMountAndJson();
  testMultipart();
  testMultipartDrain();
  testStorageUsageCache();
  testHttpCache();
  testNetworkMode();
  testHttpAdmission();
  testThermalPolicy();
  testFanPolicy();
  testBootAndCommitRecovery();
  for (int fps : {9, 10, 20, 30, 35, 40, 41}) catalogRoundTrip(fps);
  for (size_t ordinal = 1; ordinal <= 112; ++ordinal) failSave(ordinal, false, false);
  failSave(0, true, false);
  failSave(0, false, true);
  failSave(0, false, false, true);
  std::cout << "PASS: exact frame reads, 7 FPS cases, 112 allocation points, short write/close/rename rollback, no format on mount failure, JSON limits, fragmented/truncated/timed-out/oversize multipart and bounded rejection drain, AP idle deadline and rollover, HTTP admission/drain, thermal threshold/faults/window, in-flight upload cancellation, full Flash, catalog recovery before/after commit, cached storage usage\n";
}
