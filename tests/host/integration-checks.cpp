#include "Http.h"
#include "Thermal.h"
#include "esp_system.h"
#include "esp_wifi.h"

#include <cassert>
#include <fstream>
#include <iostream>
#include <iterator>

namespace {
std::function<bool()> admit;
std::function<void()> finish;
unsigned httpStarts = 0, httpStops = 0, httpAborts = 0, uploadsCancelled = 0, thermalNetAcks = 0;
bool requestHeld = false;

void holdUpload() {
  assert(admit && admit());
  requestHeld = true;
}
void releaseUpload() {
  assert(requestHeld);
  finish();
  requestHeld = false;
}
struct EndScenario {};
}

namespace holo {
LcdDiagnostic::State LcdDiagnostic::tick(bool, bool) { return State::Idle; }
ThermalSample thermalSample() { return {51.2f, 50.8f, true}; }
void thermalNetworkStopped() { ++thermalNetAcks; }

bool Http::start() {
  assert(!running());
  server_ = this;
  ready_ = true;
  admit = [this] {
    if (admission_.enter()) return true;
    admission_.leave();
    return false;
  };
  finish = [this] { admission_.leave(); };
  ++httpStarts;
  return true;
}
bool Http::stop() {
  assert(idle());
  if (running()) ++httpStops;
  accept(false);
  ready_ = false;
  server_ = nullptr;
  return true;
}
void Http::abortActiveSocket() {
  if (!requestHeld) return;
  ++httpAborts;
  ++uploadsCancelled;
  releaseUpload();
}
}

using namespace holo;

namespace {
// Legacy persisted STA structures preserved in NVS without erasing.
struct LegacySta { char ssid[33]{}; char password[65]{}; bool hidden = false; };
struct LegacyNetworkConfig {
  char apSsid[33] = "LegacyCube";
  char apPassword[65] = "legacy1234";
  bool apAutoOff = false, autoReconnect = true;
  uint8_t count = 0;
  LegacySta saved[8]{};
};

template <class T>
fs::Bytes bytesOf(const T& item) {
  const auto* first = reinterpret_cast<const uint8_t*>(&item);
  return {first, first + sizeof(T)};
}

String networkValue(Network& network, const char* key) {
  Json root(network.json());
  return stringValue(field(root.get(), key));
}

String apField(Network& network, const char* key) {
  Json root(network.json());
  const auto* ap = field(root.get(), "ap");
  return stringValue(field(ap, key));
}

bool statusTextDrawn(const char* text) {
  return std::find(lgfx::hostDrawnText.begin(), lgfx::hostDrawnText.end(), text) != lgfx::hostDrawnText.end();
}

void holdStatus(Playback& playback, bool pressed) {
  hostStatusPressed = pressed;
  delay(10);
  playback.tick();
  delay(pressed ? 250 : 40);
  playback.tick();
  assert(lgfx::hostRotation == (pressed ? 4 : 0));
}

Media installFixture(Library& library, const std::string& bytes, const char* name) {
  auto clip = library.fs.open(StagedMedia, FILE_WRITE);
  assert(clip.write(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size()) == bytes.size());
  clip.close();
  Format info;
  assert(inspectMedia(library.fs, StagedMedia, true, false, info));
  Media media;
  media.name = name;
  media.mime = info.mime;
  media.width = info.width;
  media.height = info.height;
  media.fps = info.fps;
  media.frames = info.frames;
  media.durationMs = info.durationMs;
  media.bytes = bytes.size();
  assert(library.install(media, ""));
  return media;
}

void runNetwork(Network& network, Http& server, std::mutex& mutex,
                std::function<void(unsigned, TickType_t)> inspect) {
  hostAllowPrefetch = true;
  assert(network.begin(server, mutex));
  hostAllowPrefetch = false;
  unsigned step = 0;
  hostWait = [&](TickType_t wait) { inspect(step++, wait); };
  try {
    hostTaskBody(hostTaskArgument);
    assert(false);
  } catch (const EndScenario&) {}
  hostWait = nullptr;
  WiFi.callback = nullptr;
}

void resetHarness() {
  WiFi = {};
  hostResetReason = ESP_RST_POWERON;
  hostCountrySchan = 1;
  hostCountryNchan = 11;
  hostNvs.clear();
  httpStarts = httpStops = httpAborts = uploadsCancelled = thermalNetAcks = 0;
  thermalLatch().store(ThermalReason::None);
  hostClock = 1000 * (uint64_t(UINT32_MAX) - 10000);
  requestHeld = false;
  hostStatusPressed = false;
}

// 1) Legacy STA NVS preserved, custom AP IP/SSID/Pass + DHCP pool + Rollback + STA route 404 + Offline timeout + Continuous playback.
void offlineApAndCustomIpLifecycle(const std::string& clip) {
  resetHarness();
  LegacyNetworkConfig legacy;
  legacy.count = 1;
  strcpy(legacy.saved[0].ssid, "HomeWiFi");
  strcpy(legacy.saved[0].password, "secretpass");
  LegacySta legacyPending;
  strcpy(legacyPending.ssid, "PendingHome");
  const auto originalLegacySettings = bytesOf(legacy);
  const auto originalPending = bytesOf(legacyPending);
  hostNvs["holo-network"]["settings"] = originalLegacySettings;
  hostNvs["holo-network"]["pending"] = originalPending;

  Library library;
  assert(library.begin());
  const auto first = installFixture(library, clip, "First");
  const auto second = installFixture(library, clip, "Second");
  Playlist list;
  list.name = "OfflineAP";
  list.items = {{"first", first.id}, {"second", second.id}};
  assert(library.putPlaylist(list));
  Network network;
  Playback playback(library);
  playback.setStatusNetwork(network);
  playback.begin();
  for (int i = 0; i < 16; ++i) { delay(10); playback.tick(); }
  assert(playback.start(list, 0));
  assert(playback.tick());
  auto draws = lgfx::hostVideoDraws;

  std::mutex mutex;
  Http server(library, playback, network, mutex);
  runNetwork(network, server, mutex, [&](unsigned step, TickType_t wait) {
    switch (step) {
      case 0:
        assert(WiFi.radio == WIFI_AP && WiFi.apSsid == "LegacyCube" && server.running());
        assert(WiFi.apIp.toString() == "192.168.4.1" && WiFi.apDhcpStart.toString() == "192.168.4.100");
        assert(networkValue(network, "networkState") == "AP_STARTING");
        // Old STA NVS entries remain untouched (never erased).
        assert(hostNvs["holo-network"]["settings"] == originalLegacySettings);
        assert(hostNvs["holo-network"]["pending"] == originalPending);
        delay(1);
        break;
      case 1: {
        assert(networkValue(network, "networkMode") == "CONFIG");
        assert(apField(network, "mac") == "A0:B1:C2:D3:E4:F5");
        // Verify removed STA routes and channel configuration are rejected.
        Json empty(parse("{}"));
        assert(network.command("/scan", empty.get()).status == 404);
        assert(network.command("/connect", empty.get()).status == 404);
        assert(network.command("/sta/reconnect", empty.get()).status == 404);
        Json badIp(parse(R"({"ip":"192.168.4.0"})"));
        assert(network.command("/ap", badIp.get()).status == 400);
        Json badBcast(parse(R"({"ip":"10.0.0.255"})"));
        assert(network.command("/ap", badBcast.get()).status == 400);
        Json badLoopback(parse(R"({"ip":"127.0.0.1"})"));
        assert(network.command("/ap", badLoopback.get()).status == 400);
        Json badCh(parse(R"({"channel":13})"));
        assert(network.command("/ap", badCh.get()).status == 400);
        lgfx::hostDrawnText.clear();
        holdStatus(playback, true);
        assert(statusTextDrawn("IP") && statusTextDrawn("192.168.4.1") && !statusTextDrawn("NETWORK"));
        // Queue a valid custom IP in the .100-.110 host range -> DHCP must shift to .2-.12.
        Json validCfg(parse(R"({"ssid":"CubeCustom","password":"newpass123","ip":"192.168.255.105"})"));
        assert(!network.command("/ap", validCfg.get()));
        Json pending(network.json());
        assert(!field(field(pending.get(), "ap"), "channel") && !cJSON_IsTrue(field(field(pending.get(), "ap"), "saved")));
        assert(server.running() && apField(network, "ip") == "192.168.4.1" && apField(network, "pendingIp") == "192.168.255.105");
        assert(apField(network, "defaultIp") == "192.168.4.1");
        assert(apField(network, "configuredIp") == "192.168.4.1" && apField(network, "dhcpStart") == "192.168.4.100");
        assert(!statusTextDrawn("192.168.255.105"));
        delay(600);
        break;
      }
      case 2:
        // Service finishes stopping HTTP before restart executes on next step.
        delay(100);
        break;
      case 3:
        assert(WiFi.radio == WIFI_AP && WiFi.apSsid == "CubeCustom" && WiFi.apIp.toString() == "192.168.255.105");
        assert(WiFi.apDhcpStart.toString() == "192.168.255.2" && WiFi.apChannel == 6);
        assert(WiFi.apGateway.toString() == "192.168.255.105" && WiFi.apSubnet.toString() == "255.255.255.0");
        assert(apField(network, "ip") == "192.168.255.105" && apField(network, "activeSsid") == "CubeCustom");
        assert(apField(network, "dhcpStart") == "192.168.255.2" && apField(network, "dhcpEnd") == "192.168.255.12");
        delay(1000);
        assert(!playback.tick() && lgfx::hostRotation == 4 && statusTextDrawn("192.168.255.105"));
        holdStatus(playback, false);
        // Verify rollback when next startAp() fails.
        WiFi.failNextSoftAp = true;
        {
          Json failCfg(parse(R"({"ssid":"BrokenAp","ip":"192.168.5.1"})"));
          assert(!network.command("/ap", failCfg.get()));
        }
        delay(600);
        break;
      case 4:
        delay(100);
        break;
      case 5:
        // Rollback restored the previous AP settings in runtime and NVS.
        assert(WiFi.radio == WIFI_AP && WiFi.apSsid == "CubeCustom" && WiFi.apIp.toString() == "192.168.255.105" && WiFi.apChannel == 6);
        assert(apField(network, "configuredIp") == "192.168.255.105" && apField(network, "ssid") == "CubeCustom");
        assert(networkValue(network, "networkTransitionReason") == "AP_ROLLBACK");
        delay(1);
        break;
      case 6:
        // Keep AP alive while upload is held; let 30s idle expire cleanly.
        assert(networkValue(network, "networkState") == "AP_WAITING_CLIENT");
        holdUpload();
        lgfx::hostDrawnText.clear();
        holdStatus(playback, true);
        assert(statusTextDrawn("192.168.255.105") && !statusTextDrawn("192.168.5.1"));
        assert(requestHeld && server.running() && !server.idle() && WiFi.radio == WIFI_AP);
        holdStatus(playback, false);
        assert(requestHeld && server.running());
        delay(30000);  // Cross 32-bit millis rollover too.
        assert(playback.tick() && lgfx::hostVideoDraws > draws);
        break;
      case 7:
        assert(networkValue(network, "networkState") == "AP_SHUTDOWN" && server.running());
        releaseUpload();
        delay(100);
        break;
      case 8:
        delay(100);
        break;
      case 9:
        assert(networkValue(network, "networkMode") == "DISPLAY");
        assert(networkValue(network, "networkState") == "OFFLINE");
        break;
      case 10: {
        assert(wait == portMAX_DELAY && WiFi.radio == WIFI_OFF && !server.running());
        // Legacy STA NVS keys STILL intact after all AP operations & Offline transition!
        assert(hostNvs["holo-network"]["settings"] == originalLegacySettings);
        assert(hostNvs["holo-network"]["pending"] == originalPending);
        // Playback keeps running past 49-day rollover while completely Offline.
        hostClock += 50ULL * 24 * 3600 * 1000000;
        draws = lgfx::hostVideoDraws;
        assert(playback.tick() && lgfx::hostVideoDraws > draws);
        const auto writes = hostNvsWrites;
        const auto wifiChanges = WiFi.changes;
        lgfx::hostDrawnText.clear();
        holdStatus(playback, true);
        assert(statusTextDrawn("192.168.255.105") && !statusTextDrawn("0.0.0.0"));
        holdStatus(playback, false);
        assert(WiFi.radio == WIFI_OFF && WiFi.changes == wifiChanges && hostNvsWrites == writes);
        throw EndScenario{};
      }
      default:
        assert(false);
    }
  });
}

void touchApLifecycle() {
  resetHarness();
  Library library;
  assert(library.begin());
  Network network;
  Playback playback(library);
  playback.setStatusNetwork(network);
  playback.begin();
  std::mutex mutex;
  Http server(library, playback, network, mutex);
  auto contact = [&](bool pressed, int duration) {
    hostStatusPressed = pressed;
    for (int t = 0; t < duration; t += 20) {
      delay(20);
      playback.tick();
      assert(lgfx::hostRotation == 0);
    }
  };
  auto toggle = [&] {
    contact(true, 80);
    contact(false, 100);
    contact(true, 1000);
    contact(false, 100);
  };
  contact(false, 400);
  runNetwork(network, server, mutex, [&](unsigned step, TickType_t wait) {
    switch (step) {
      case 0: WiFi.clients = 1; break;
      case 1: holdUpload(); toggle(); break;
      case 2:
        assert(server.running() && WiFi.radio == WIFI_AP && !admit());
        assert(networkValue(network, "networkTransitionReason") == "TOUCH_AP_OFF");
        delay(150);
        break;
      case 3:
        assert(server.running() && requestHeld && !httpAborts);
        releaseUpload();
        break;
      case 4: assert(!server.running() && httpStops == 1); break;
      case 5:
        assert(wait == portMAX_DELAY && WiFi.radio == WIFI_OFF);
        WiFi.clients = 0;
        toggle();
        break;
      case 6:
        assert(server.running() && WiFi.radio == WIFI_AP && httpStarts == 2);
        playback.tick();
        assert(!statusTextDrawn("AP ON"));
        break;
      case 7:
        assert(networkValue(network, "networkState") == "AP_WAITING_CLIENT");
        playback.tick();
        assert(statusTextDrawn("AP ON") && lgfx::hostRotation == 0);
        lgfx::hostDrawnText.clear();
        contact(false, 2100);
        lgfx::hostDrawnText.clear();
        playback.tick();
        assert(!statusTextDrawn("AP ON"));
        assert(admit());
        finish();
        delay(30000);
        break;
      case 8: delay(100); break;
      case 9: assert(!server.running()); break;
      case 10:
        assert(WiFi.radio == WIFI_OFF && wait == portMAX_DELAY);
        throw EndScenario{};
      default: assert(false);
    }
  });
  std::cout << "PASS: tap-hold AP toggle, upload drain, offline restart and idle timeout\n";
}

void apSaveFailureAndResetIp() {
  resetHarness();
  Network::ApConfig legacy;
  legacy.ip[0] = 10;
  legacy.ip[1] = 88;
  legacy.ip[2] = 12;
  legacy.ip[3] = 12;
  legacy.legacyChannelSlot = 11;
  strcpy(legacy.ssid, "OldCube");
  const auto original = bytesOf(legacy);
  hostNvs["holo-network"]["ap_cfg"] = original;
  const auto writes = hostNvsWrites;
  Library library;
  assert(library.begin());
  Network network;
  Playback playback(library);
  playback.begin();
  std::mutex mutex;
  Http server(library, playback, network, mutex);
  enum class Stage { Queue, Hold, Rollback, Reset };
  Stage stage = Stage::Queue;
  runNetwork(network, server, mutex, [&](unsigned step, TickType_t) {
    assert(step < 20);
    if (stage == Stage::Queue && server.running() && networkValue(network, "networkState") == "AP_WAITING_CLIENT") {
      assert(WiFi.apIp.toString() == "192.168.12.12" && WiFi.apSsid == "OldCube" && WiFi.apChannel == 6);
      assert(hostNvs["holo-network"]["ap_cfg"] == original && hostNvsWrites == writes);
      Json same(parse(R"({"ip":"192.168.012.012"})"));
      assert(!network.command("/ap", same.get()));
      assert(apField(network, "pendingIp").length() == 0 && hostNvsWrites == writes);
      Json changed(parse(R"({"ip":"192.168.100.100"})"));
      assert(!network.command("/ap", changed.get()));
      holdUpload();
      hostFailNextNvsWrite = true;
      stage = Stage::Hold;
      delay(600);
      return;
    }
    if (stage == Stage::Hold) {
      assert(requestHeld && uploadsCancelled == 0 && server.running() && WiFi.apIp.toString() == "192.168.12.12");
      assert(hostNvsWrites == writes);
      releaseUpload();
      stage = Stage::Rollback;
    } else if (stage == Stage::Rollback && networkValue(network, "networkTransitionReason") == "AP_ROLLBACK") {
      assert(WiFi.apIp.toString() == "192.168.12.12" && hostNvs["holo-network"]["ap_cfg"] == original);
      assert(hostNvsWrites == writes);
      assert(!network.command("/ap/reset", nullptr));
      stage = Stage::Reset;
    } else if (stage == Stage::Reset && networkValue(network, "networkTransitionReason") == "AP_SETTINGS_CHANGED") {
      assert(WiFi.apIp.toString() == "192.168.4.1" && WiFi.apSsid == "OldCube" && WiFi.apChannel == 6);
      assert(apField(network, "configuredIp") == "192.168.4.1" && hostNvsWrites == writes + 1);
      throw EndScenario{};
    }
    delay(100);
  });
}

// 2) Saved custom config survives reboot; corrupt AP NVS restores defaults cleanly; EN x2 within 4s restores 192.168.4.1 without erasing STA/Media.
void persistenceCorruptAndDoubleResetRecovery() {
  resetHarness();
  Library library;
  assert(library.begin());
  Playback playback(library);
  playback.begin();

  // First save valid custom AP config via NVS and verify cold reboot loads it.
  {
    Network net1;
    std::mutex m1;
    Http s1(library, playback, net1, m1);
    runNetwork(net1, s1, m1, [&](unsigned step, TickType_t) {
      if (step == 0) {
        Json cfg(parse(R"({"ssid":"StudioNet","ip":"192.168.24.10"})"));
        assert(!net1.command("/ap", cfg.get()));
        delay(600);
        return;
      }
      if (step == 1) { delay(100); return; }
      assert(WiFi.apIp.toString() == "192.168.24.10" && WiFi.apSsid == "StudioNet" && WiFi.apChannel == 6);
      throw EndScenario{};
    });
  }
  assert(WiFi.apIp.toString() == "192.168.24.10");

  // Single EN press -> wait past 4s boot window -> custom IP 192.168.24.10 MUST be preserved.
  WiFi = {};
  hostResetReason = ESP_RST_EXT;
  {
    Network netSingleEn;
    Playback rebooted(library);
    rebooted.setStatusNetwork(netSingleEn);
    rebooted.begin();
    for (int i = 0; i < 16; ++i) { delay(10); rebooted.tick(); }
    std::mutex m2;
    Http s2(library, rebooted, netSingleEn, m2);
    runNetwork(netSingleEn, s2, m2, [&](unsigned step, TickType_t) {
      if (step == 0) {
        assert(WiFi.apIp.toString() == "192.168.24.10" && WiFi.apSsid == "StudioNet");
        lgfx::hostDrawnText.clear();
        holdStatus(rebooted, true);
        assert(statusTextDrawn("192.168.24.10"));
        holdStatus(rebooted, false);
        delay(4500);
        return;
      }
      throw EndScenario{};
    });
  }

  // EN press #1 + EN press #2 within 4s window -> MUST restore default 192.168.4.1!
  WiFi = {};
  hostResetReason = ESP_RST_EXT;
  {
    Network netFirstEn;
    std::mutex m3;
    Http s3(library, playback, netFirstEn, m3);
    runNetwork(netFirstEn, s3, m3, [&](unsigned step, TickType_t) {
      if (step == 0) {
        assert(WiFi.apIp.toString() == "192.168.24.10");
        delay(1000);  // Still inside 4s recovery window!
        throw EndScenario{};
      }
      assert(false);
    });
  }
  WiFi = {};
  hostResetReason = ESP_RST_EXT;
  {
    Network netDoubleEn;
    std::mutex m4;
    Http s4(library, playback, netDoubleEn, m4);
    runNetwork(netDoubleEn, s4, m4, [&](unsigned step, TickType_t) {
      if (step == 0) {
        assert(WiFi.apIp.toString() == "192.168.4.1");
        assert(WiFi.apSsid == "HOLOCUBE" && WiFi.apChannel == 6);
        assert(WiFi.apDhcpStart.toString() == "192.168.4.100");
        throw EndScenario{};
      }
      assert(false);
    });
  }

  // Corrupt ap_cfg blob in NVS -> restores default 192.168.4.1 without touching legacy keys.
  hostNvs["holo-network"]["ap_cfg"] = {0xde, 0xad, 0xbe, 0xef};
  WiFi = {};
  hostResetReason = ESP_RST_POWERON;
  {
    Network netCorrupt;
    std::mutex m5;
    Http s5(library, playback, netCorrupt, m5);
    runNetwork(netCorrupt, s5, m5, [&](unsigned step, TickType_t) {
      if (step == 0) {
        assert(WiFi.apIp.toString() == "192.168.4.1" && WiFi.apSsid == "HOLOCUBE");
        throw EndScenario{};
      }
      assert(false);
    });
  }
}

void thermalStopAndHotBoot() {
  resetHarness();
  Library library;
  Playback playback(library);
  Network network;
  std::mutex mutex;
  Http server(library, playback, network, mutex);
  runNetwork(network, server, mutex, [&](unsigned step, TickType_t wait) {
    if (step == 0) { delay(1); return; }
    if (step == 1) {
      assert(WiFi.radio == WIFI_AP && server.running());
      holdUpload();
      thermalLatch().store(ThermalReason::Overtemperature);
      return;
    }
    assert(step == 2);
    assert(uploadsCancelled == 1 && thermalNetAcks == 1 && wait == portMAX_DELAY);
    assert(WiFi.radio == WIFI_OFF && !server.running() && !admit());
    throw EndScenario{};
  });

  resetHarness();
  ThermalPolicy startup;
  startup.sample(millis(), 85.0f);
  thermalLatch().store(startup.reason());
  assert(!network.begin(server, mutex) && WiFi.radio == WIFI_OFF && !server.running());
}
}  // namespace

int main() {
  {
    uint8_t ip[4]{}, start[4]{}, end[4]{};
    for (const auto* text : {"192.168.4.1", "192.168.24.10", "192.168.12.12", "192.168.1.1",
                             "192.168.255.254", "192.168.100.100", "192.168.0.1"}) {
      assert(Network::parseApIp(text, ip));
      Network::dhcpPool(ip, start, end);
      assert(start[0] == 192 && start[1] == 168 && start[2] == ip[2] && end[2] == ip[2]);
      assert(end[3] - start[3] == 10 && (ip[3] < start[3] || ip[3] > end[3]));
    }
    assert(Network::parseApIp("192.168.01.08", ip) && ip[2] == 1 && ip[3] == 8);
    for (const auto* text : {"192.168.4.0", "192.168.4.255", "10.0.0.1", "172.16.0.1", "192.168.256.2",
                             "192.168..1", "192.168.4.", "192.168.-4.2", "192.168.4.1.2",
                             "192.168.abc.8", "192.168.4.8 ", "192.168.4.+8"}) {
      assert(!Network::parseApIp(text, ip));
    }
  }

  std::ifstream fixture("samples/bench/bench-blackmotion-20fps-q75.mjpeg", std::ios::binary);
  const std::string clip{std::istreambuf_iterator<char>(fixture), {}};
  assert(!clip.empty());
  offlineApAndCustomIpLifecycle(clip);
  touchApLifecycle();
  apSaveFailureAndResetIp();
  persistenceCorruptAndDoubleResetRecovery();
  thermalStopAndHotBoot();
  std::cout << "PASS: STATUS IP in AP, after change/rollback, during upload, Offline and EN reboot, legacy STA NVS preservation, custom DHCP, EN x2 and corrupt NVS recovery, 30s timeout and thermal shutdown\n";
}
