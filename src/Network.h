#pragma once

#include "Json.h"
#include "NetworkMode.h"
#include <Preferences.h>
#include <WiFi.h>
#include <atomic>
#include <mutex>

namespace holo {
class Http;
class Network {
 public:
  struct ApConfig {
    uint32_t magic = 0x48415031;  // "HAP1"
    uint8_t ip[4] = {192, 168, 4, 1};
    uint8_t legacyChannelSlot = 6;  // Keep ap_cfg compatible with older firmware.
    char ssid[33] = "HOLOCUBE";
    char password[65] = "holocube123";
  };

  bool begin(Http& http, std::mutex& mutex);
  void requestThermalStop() const { wake(); }
#ifndef HOLOCUBE_N16R8
  void requestApToggle();
  bool takeTouchApReady() { return touchApReady_.exchange(false); }
#endif
#ifdef HOLOCUBE_THERMAL_BENCH
  bool setThermalRadioMode(wifi_mode_t mode);
#endif
  Error command(const String& route, const cJSON* body);
  cJSON* json() const;
  void addStatus(cJSON* json) const;
  // The configured IP for the next boot, with octet 1 in the high byte. Zero while loading.
  uint32_t savedApIp() const { return savedApIp_.load(std::memory_order_relaxed); }

  static bool parseApIp(const String& text, uint8_t (&out)[4]);
  static bool validApIp(const uint8_t (&ip)[4]);
  static void dhcpPool(const uint8_t (&ip)[4], uint8_t (&start)[4], uint8_t (&end)[4]);

 private:
  void run();
  TickType_t service();
  TickType_t serviceThermalStop();
  void step(uint32_t now);
  void wake() const;
  void publish() const;
  void publishSavedApIp();
  void addTelemetry(cJSON* o, int clients, uint32_t remaining) const;
  int apClients() const;
  bool save(const ApConfig& candidate);
  bool startAp(const ApConfig& config);
  void goOffline(const char* reason);
  Error apConfig(const cJSON* body);
  Error apResetIp();
  Error requestApConfig(const ApConfig& candidate);

  Http* http_ = nullptr;
  std::mutex* mutex_ = nullptr;
  std::atomic<TaskHandle_t> task_{nullptr};
  NetworkMode mode_;
#ifndef HOLOCUBE_N16R8
  std::atomic<unsigned> apToggles_{0};
  std::atomic<bool> touchApReady_{false};
  bool touchStarting_ = false;
  bool manualShutdown_ = false;
#endif
  Preferences prefs_;
  ApConfig config_{};
  std::atomic<uint32_t> savedApIp_{0};
  ApConfig apPending_{};
  String notice_;
  bool prefsReady_ = false;
  bool apActive_ = false, apRestart_ = false, attemptedAp_ = false, offlineLogged_ = false;
  bool bootRecovered_ = false, bootWindowActive_ = false;
  uint32_t apChangedAt_ = 0, lastApAttempt_ = 0, bootStartedAt_ = 0;
  size_t apLeavesSeen_ = 0;
  std::atomic<size_t> apLeaves_{0};
#ifdef HOLOCUBE_THERMAL_BENCH
  bool thermalQueued_ = false, thermalHeldAp_ = false, thermalOff_ = false;
  uint32_t thermalSince_ = 0;
  wifi_mode_t thermalRequest_ = WIFI_OFF;
#endif
};
}
