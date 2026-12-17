#include "Network.h"
#include "Http.h"
#include "Thermal.h"
#include <esp_attr.h>
#include <esp_system.h>
#include <esp_wifi.h>
#include <algorithm>
#ifdef HOLOCUBE_THERMAL_BENCH
#include <esp32-hal-cpu.h>
#endif

namespace holo {
namespace {
constexpr uint32_t CommandGraceMs = 500;
constexpr uint32_t ApRetryMs = 3000;
constexpr uint32_t BootRecoveryWindowMs = 4000;
constexpr uint32_t BootMagic = 0x484f4c41;  // "HOLA"
constexpr uint8_t ApChannel = 6;
const IPAddress ApMask(255, 255, 255, 0);
const Error BadNetwork{400, "INVALID_REQUEST", "Invalid AP settings."};
const Error SaveError{500, "PERSISTENCE_ERROR", "Could not save AP settings."};

RTC_NOINIT_ATTR uint32_t apBootMagic;
RTC_NOINIT_ATTR uint32_t apBootPending;

const char* stateName(NetworkState state) {
  switch (state) {
    case NetworkState::ApStarting: return "AP_STARTING";
    case NetworkState::ApWaitingClient: return "AP_WAITING_CLIENT";
    case NetworkState::ApActive: return "AP_ACTIVE";
    case NetworkState::ApShutdown: return "AP_SHUTDOWN";
    case NetworkState::Offline: return "OFFLINE";
  }
  return "OFFLINE";
}

const char* modeName(NetworkState state) {
  return state == NetworkState::Offline ? "DISPLAY" : "CONFIG";
}

template <size_t Size>
bool setText(char (&target)[Size], const cJSON* value, bool allowEmpty = false) {
  if (!cJSON_IsString(value)) return false;
  const String text(value->valuestring);
  if (text.length() ? !validLabel(text, Size - 1) : !allowEmpty) return false;
  text.toCharArray(target, Size);
  return true;
}

bool validApPsk(const char* value) {
  const size_t length = strlen(value);
  return !length || (length >= 8 && length <= 63);
}

String formatIp(const uint8_t (&ip)[4]) {
  char text[16];
  std::snprintf(text, sizeof(text), "%u.%u.%u.%u", ip[0], ip[1], ip[2], ip[3]);
  return text;
}

IPAddress toIpAddress(const uint8_t (&ip)[4]) {
  return IPAddress(ip[0], ip[1], ip[2], ip[3]);
}

bool validConfig(const Network::ApConfig& cfg) {
  return cfg.magic == Network::ApConfig{}.magic &&
         cfg.ssid[0] && !cfg.ssid[sizeof(cfg.ssid) - 1] &&
         !cfg.password[sizeof(cfg.password) - 1] &&
         validLabel(String(cfg.ssid), 32) &&
         validApPsk(cfg.password) &&
         Network::validApIp(cfg.ip);
}
}  // namespace

bool Network::validApIp(const uint8_t (&ip)[4]) {
  return ip[0] == 192 && ip[1] == 168 && ip[3] > 0 && ip[3] < 255;
}

bool Network::parseApIp(const String& text, uint8_t (&out)[4]) {
  constexpr char Prefix[] = "192.168.";
  if (!text.startsWith(Prefix) || text.length() > 15) return false;
  uint8_t ip[4]{192, 168, 0, 0};
  size_t i = sizeof(Prefix) - 1;
  for (int part = 2; part < 4; ++part) {
    int value = 0, digits = 0;
    while (i < text.length() && text[i] >= '0' && text[i] <= '9') {
      value = value * 10 + (text[i++] - '0');
      if (++digits > 3 || value > 255) return false;
    }
    if (!digits) return false;
    ip[part] = static_cast<uint8_t>(value);
    if (part == 2 && (i == text.length() || text[i++] != '.')) return false;
  }
  if (i != text.length() || !validApIp(ip)) return false;
  memcpy(out, ip, sizeof(ip));
  return true;
}

void Network::dhcpPool(const uint8_t (&ip)[4], uint8_t (&start)[4], uint8_t (&end)[4]) {
  // Arduino SoftAP leases 11 addresses [start..start+10]. Pick .100-.110 unless AP host overlaps it.
  const uint8_t firstHost = (ip[3] >= 100 && ip[3] <= 110) ? 2 : 100;
  for (int i = 0; i < 3; ++i) start[i] = end[i] = ip[i];
  start[3] = firstHost;
  end[3] = static_cast<uint8_t>(firstHost + 10);
}

bool Network::begin(Http& http, std::mutex& mutex) {
  if (thermalShutdownRequested()) return false;
  http_ = &http;
  mutex_ = &mutex;

  const auto reason = esp_reset_reason();
  bootRecovered_ = false;
  bootWindowActive_ = false;
  if (reason == ESP_RST_EXT || reason == ESP_RST_SW) {
    if (apBootMagic == BootMagic && apBootPending == 1) {
      bootRecovered_ = true;
      apBootPending = 0;
      Serial.println("NETMODE double-reset (EN x2 within 4s): restoring default AP config (192.168.4.1)");
    } else {
      apBootMagic = BootMagic;
      apBootPending = 1;
      bootWindowActive_ = true;
      bootStartedAt_ = millis();
    }
  } else {
    apBootMagic = BootMagic;
    apBootPending = 0;
  }

  return xTaskCreatePinnedToCore([](void* context) { static_cast<Network*>(context)->run(); },
                                "holo-net", 6144, this, 1, nullptr, 0) == pdPASS;
}

void Network::run() {
  const auto self = xTaskGetCurrentTaskHandle();
  task_.store(self);
  prefsReady_ = prefs_.begin("holo-network", false);

  config_ = ApConfig{};
  if (bootRecovered_) {
    notice_ = "Đã khôi phục IP & cấu hình AP mặc định (192.168.4.1) qua nhấn EN 2 lần.";
    if (prefsReady_) prefs_.putBytes("ap_cfg", &config_, sizeof(config_));
  } else if (prefsReady_) {
    const size_t apLen = prefs_.getBytesLength("ap_cfg");
    if (apLen > 0) {
      ApConfig restored{};
      const bool loaded = apLen == sizeof(restored) &&
                          prefs_.getBytes("ap_cfg", &restored, sizeof(restored)) == sizeof(restored);
      if (restored.ip[0] == 10 || (restored.ip[0] == 172 && restored.ip[1] >= 16 && restored.ip[1] <= 31)) {
        restored.ip[0] = config_.ip[0];
        restored.ip[1] = config_.ip[1];
      }
      restored.legacyChannelSlot = ApChannel;
      if (loaded && validConfig(restored)) {
        config_ = restored;
      } else {
        notice_ = "Cấu hình AP lưu trước đó không hợp lệ; đã tự động khôi phục mặc định 192.168.4.1.";
        prefs_.putBytes("ap_cfg", &config_, sizeof(config_));
      }
    } else {
      // First upgrade from STA firmware: migrate only legacy AP SSID/pass prefix without reading/erasing STA credentials.
      struct LegacyApPrefix {
        char apSsid[33];
        char apPassword[65];
      };
      const size_t legacyLen = prefs_.getBytesLength("settings");
      if (legacyLen >= sizeof(LegacyApPrefix)) {
        std::vector<uint8_t> raw(legacyLen);
        if (prefs_.getBytes("settings", raw.data(), raw.size()) == raw.size()) {
          LegacyApPrefix prefix{};
          memcpy(&prefix, raw.data(), sizeof(prefix));
          if (prefix.apSsid[0] && !prefix.apSsid[sizeof(prefix.apSsid) - 1] &&
              !prefix.apPassword[sizeof(prefix.apPassword) - 1] &&
              validLabel(String(prefix.apSsid), 32) && validApPsk(prefix.apPassword)) {
            memcpy(config_.ssid, prefix.apSsid, sizeof(config_.ssid));
            memcpy(config_.password, prefix.apPassword, sizeof(config_.password));
          }
        }
      }
    }
  }
  publishSavedApIp();
  WiFi.persistent(false);
  WiFi.setAutoReconnect(false);
  WiFi.onEvent([this, self](WiFiEvent_t event, WiFiEventInfo_t) {
    if (thermalShutdownRequested()) {
      apBootPending = 0;
      xTaskNotifyGive(self);
      return;
    }
    switch (event) {
      case ARDUINO_EVENT_WIFI_AP_STADISCONNECTED:
        ++apLeaves_;
        break;
      case ARDUINO_EVENT_WIFI_AP_STACONNECTED:
        break;
      default: return;
    }
    xTaskNotifyGive(self);
  });

  for (;;) {
    const auto timeout = service();
    ulTaskNotifyTake(pdTRUE, timeout);
  }
}

void Network::wake() const {
  if (const auto task = task_.load()) xTaskNotifyGive(task);
}

#ifndef HOLOCUBE_N16R8
void Network::requestApToggle() {
  // Playback never waits on the network mutex or touches the radio.
  apToggles_.fetch_add(1);
  wake();
}
#endif

int Network::apClients() const {
  if (!apActive_) return 0;
  wifi_sta_list_t stations{};
  return esp_wifi_ap_get_sta_list(&stations) == ESP_OK ? stations.num : -1;
}

void Network::publish() const {
  const auto state = mode_.state();
  const String address = apActive_ ? formatIp(config_.ip) : String();
  Serial.printf("NETMODE mode=%s state=%s reason=%s radio=%u clients=%d ip=%s ch=%u\n",
                modeName(state), stateName(state), mode_.reason(), unsigned(WiFi.getMode()),
                apClients(), address.c_str(), unsigned(ApChannel));
}

void Network::publishSavedApIp() {
  const auto& ip = config_.ip;
  const uint32_t value = (uint32_t(ip[0]) << 24) | (uint32_t(ip[1]) << 16) |
                         (uint32_t(ip[2]) << 8) | uint32_t(ip[3]);
  savedApIp_.store(value, std::memory_order_relaxed);
}

bool Network::startAp(const ApConfig& config) {
  if (thermalShutdownRequested()) return false;
  if (!WiFi.mode(WIFI_AP) || thermalShutdownRequested()) {
    WiFi.mode(WIFI_OFF);
    return false;
  }
  if (!validConfig(config)) {
    WiFi.mode(WIFI_OFF);
    return false;
  }

  const IPAddress ip = toIpAddress(config.ip);
  uint8_t start[4]{}, end[4]{};
  dhcpPool(config.ip, start, end);
  const IPAddress dhcpStart = toIpAddress(start);

  if (!WiFi.softAPConfig(ip, ip, ApMask, dhcpStart) ||
      !WiFi.softAP(config.ssid, config.password[0] ? config.password : nullptr, ApChannel) ||
      WiFi.softAPIP() != ip) {
    WiFi.mode(WIFI_OFF);
    return false;
  }
  WiFi.setTxPower(WIFI_POWER_8_5dBm);
  return true;
}

void Network::goOffline(const char* reason) {
  mode_.set(NetworkState::Offline, reason);
  if (!http_->running() && WiFi.getMode() != WIFI_OFF) WiFi.mode(WIFI_OFF);
}

void Network::step(uint32_t now) {
  if (bootWindowActive_ && now - bootStartedAt_ >= BootRecoveryWindowMs) {
    bootWindowActive_ = false;
    apBootPending = 0;
  }

#ifdef HOLOCUBE_THERMAL_BENCH
  const bool restore = thermalOff_ && now - thermalSince_ >= 35UL * 60 * 1000;
  if (restore || thermalQueued_) {
    const auto request = restore ? WIFI_AP : thermalRequest_;
    http_->accept(false);
    if (!http_->idle() || http_->running()) return;
    thermalQueued_ = false;
    thermalOff_ = request == WIFI_OFF;
    thermalHeldAp_ = request == WIFI_AP;
    thermalSince_ = now;
    if (request != WIFI_OFF) setCpuFrequencyMhz(240);
    WiFi.mode(WIFI_OFF);
    apActive_ = attemptedAp_ = false;
    if (thermalOff_) goOffline("THERMAL_RADIO_OFF");
    else mode_.set(NetworkState::ApStarting, "THERMAL_AP");
    return;
  }
#endif
#ifndef HOLOCUBE_N16R8
  // Finish any accepted AP configuration transaction before consuming gestures.
  if (!apRestart_ && (apToggles_.exchange(0) & 1U)) {
    touchApReady_ = false;
    touchStarting_ = mode_.state() == NetworkState::Offline || manualShutdown_;
    if (touchStarting_) {
      manualShutdown_ = false;
      attemptedAp_ = false;
      mode_.set(NetworkState::ApStarting, "TOUCH_AP_ON");
    } else {
      manualShutdown_ = true;
      mode_.beginShutdown(now, "TOUCH_AP_OFF");
    }
  }
  if (manualShutdown_ && !apRestart_) {
    if (!mode_.apDrainConfirmed(now, http_->idle()) || http_->running()) return;
    if (WiFi.getMode() != WIFI_OFF && !WiFi.mode(WIFI_OFF)) return;
    manualShutdown_ = apActive_ = attemptedAp_ = false;
    goOffline("TOUCH_AP_OFF");
    return;
  }
#endif
  switch (mode_.state()) {
    case NetworkState::ApStarting:
      if (!apActive_ && (!attemptedAp_ || now - lastApAttempt_ >= ApRetryMs)) {
        attemptedAp_ = true;
        lastApAttempt_ = now;
        apActive_ = startAp(config_);
        if (!apActive_) Serial.println("NETMODE AP start failed; retry scheduled");
      }
      if (apActive_ && http_->ready()) {
        apLeavesSeen_ = apLeaves_.load();
        mode_.apReady(now);
#ifndef HOLOCUBE_N16R8
        if (touchStarting_) {
          touchStarting_ = false;
          touchApReady_ = true;
        }
#endif
      }
      return;

    case NetworkState::ApWaitingClient:
    case NetworkState::ApActive:
    case NetworkState::ApShutdown: {
      if (apRestart_) {
        if (now - apChangedAt_ < CommandGraceMs || http_->running()) return;
        if (!WiFi.mode(WIFI_OFF)) return;
        apRestart_ = false;
        const bool started = startAp(apPending_);
        const bool applied = started && save(apPending_);
        if (applied) {
          apActive_ = true;
          notice_ = String("Đã áp dụng và lưu địa chỉ ") + formatIp(config_.ip) + ".";
        } else {
          if (started) WiFi.mode(WIFI_OFF);
          apActive_ = startAp(config_);
          notice_ = apActive_ ? "Không áp dụng được thay đổi. Đã khôi phục Wi-Fi cũ."
                              : "Không áp dụng được thay đổi. Đang thử lại Wi-Fi cũ.";
        }
        attemptedAp_ = false;
        mode_.set(NetworkState::ApStarting, applied ? "AP_SETTINGS_CHANGED" : "AP_ROLLBACK");
        return;
      }
      const auto leaves = apLeaves_.load();
      const bool left = leaves != apLeavesSeen_;
      apLeavesSeen_ = leaves;
#ifdef HOLOCUBE_THERMAL_BENCH
      if (thermalHeldAp_) return;
#endif
      if (!mode_.apCanStop(now, apClients(), left, http_->idle()) || http_->running()) return;
      if (apLeaves_.load() != leaves || apClients() != 0) {
        mode_.apReady(now);
        return;
      }
      if (!WiFi.mode(WIFI_OFF)) return;
      apActive_ = false;
      goOffline("AP_IDLE_TIMEOUT");
      return;
    }

    case NetworkState::Offline:
      if (!http_->running() && WiFi.getMode() != WIFI_OFF) WiFi.mode(WIFI_OFF);
      return;
  }
}

TickType_t Network::serviceThermalStop() {
  apBootPending = 0;
  bootWindowActive_ = false;
  http_->accept(false);
  http_->abortActiveSocket();
  {
    std::unique_lock<std::mutex> lock(*mutex_, std::try_to_lock);
    if (!lock.owns_lock()) return pdMS_TO_TICKS(20);
  }

  if (!http_->idle() || !http_->stop()) return pdMS_TO_TICKS(20);
  if (WiFi.getMode() != WIFI_OFF && !WiFi.mode(WIFI_OFF)) return pdMS_TO_TICKS(20);
  thermalNetworkStopped();
  return portMAX_DELAY;
}

TickType_t Network::service() {
  if (thermalShutdownRequested()) return serviceThermalStop();
  bool start = false, stop = false;
  uint32_t waitMs = 1000;
  {
    std::lock_guard<std::mutex> lock(*mutex_);
    const uint32_t now = millis();
    const auto previous = mode_.state();
    if (thermalShutdownRequested()) return 1;
    step(now);
    const auto state = mode_.state();
    const bool apOpen = apActive_ && (state == NetworkState::ApStarting ||
                        state == NetworkState::ApWaitingClient || state == NetworkState::ApActive);
    const bool restartAp = apRestart_ && now - apChangedAt_ >= CommandGraceMs;
    bool open = apOpen && !restartAp;
#ifdef HOLOCUBE_THERMAL_BENCH
    open = open && !thermalQueued_ && !(thermalOff_ && now - thermalSince_ >= 35UL * 60 * 1000);
#endif
    http_->accept(open && http_->ready());
    start = open && !http_->ready();
    bool canStop = http_->idle();
    if (state == NetworkState::ApShutdown && !restartAp) canStop = mode_.apDrainConfirmed(now, canStop);
#ifdef HOLOCUBE_THERMAL_BENCH
    if (thermalQueued_) canStop = http_->idle();
#endif
    stop = !open && http_->running() && canStop;
    if (previous != state && state != NetworkState::Offline) publish();
    if (state == NetworkState::Offline && WiFi.getMode() == WIFI_OFF && !http_->running() && !bootWindowActive_) {
      if (!offlineLogged_) publish();
      offlineLogged_ = true;
#ifdef HOLOCUBE_THERMAL_BENCH
      if (thermalQueued_) return pdMS_TO_TICKS(100);
      if (thermalOff_) return pdMS_TO_TICKS(1000);
#endif
      return portMAX_DELAY;
    }
    offlineLogged_ = false;
    if (bootWindowActive_) {
      const uint32_t elapsed = now - bootStartedAt_;
      if (elapsed < BootRecoveryWindowMs) waitMs = std::min(waitMs, BootRecoveryWindowMs - elapsed);
    }
    if (const auto remaining = mode_.apRemaining(now)) waitMs = std::min(waitMs, remaining);
    if (state == NetworkState::ApShutdown || apRestart_ ||
        (!open && (http_->running() || state == NetworkState::Offline))) waitMs = std::min(waitMs, uint32_t(100));
  }

  if (stop && http_->stop()) return 1;
  if (start && !thermalShutdownRequested()) {
    if (http_->start()) return 1;
    Serial.println("NETMODE HTTP start failed; retry scheduled");
    waitMs = 1000;
  }
  return std::max<TickType_t>(1, pdMS_TO_TICKS(waitMs));
}

#ifdef HOLOCUBE_THERMAL_BENCH
bool Network::setThermalRadioMode(wifi_mode_t mode) {
  if (thermalShutdownRequested()) return false;
  if (mode != WIFI_OFF && mode != WIFI_AP) return false;
  if (thermalQueued_ || apRestart_ || apClients() != 0) return false;
  thermalRequest_ = mode;
  thermalQueued_ = true;
  wake();
  return true;
}
#endif

Error Network::apConfig(const cJSON* body) {
  if (apRestart_) return {409, "AP_BUSY", "AP change is already pending."};
  if (!cJSON_IsObject(body) || !body->child) return BadNetwork;
  for (const auto* item = body->child; item; item = item->next) {
    if (strcmp(item->string, "ssid") != 0 && strcmp(item->string, "password") != 0 &&
        strcmp(item->string, "ip") != 0) return BadNetwork;
  }
  ApConfig candidate = config_;
  const auto* ssid = field(body, "ssid");
  const auto* password = field(body, "password");
  const auto* ip = field(body, "ip");
  if (ssid && !setText(candidate.ssid, ssid)) return BadNetwork;
  if (password) {
    if (!cJSON_IsString(password)) return BadNetwork;
    if (password->valuestring[0]) {
      if (!setText(candidate.password, password) || !validApPsk(candidate.password)) return BadNetwork;
    } else {
      memset(candidate.password, 0, sizeof(candidate.password));
    }
  }
  if (ip && (!cJSON_IsString(ip) || !parseApIp(String(ip->valuestring), candidate.ip))) {
    return {400, "INVALID_AP_IP", "Use 192.168.X.Y with X from 0 to 255 and Y from 1 to 254."};
  }
  return requestApConfig(candidate);
}

Error Network::apResetIp() {
  if (apRestart_) return {409, "AP_BUSY", "AP change is already pending."};
  const ApConfig defaults{};
  ApConfig candidate = config_;
  memcpy(candidate.ip, defaults.ip, sizeof(candidate.ip));
  return requestApConfig(candidate);
}

Error Network::requestApConfig(const ApConfig& candidate) {
#ifndef HOLOCUBE_N16R8
  if (manualShutdown_) return {503, "NETWORK_TRANSITION", "AP is shutting down."};
#endif
  if (strcmp(candidate.ssid, config_.ssid) == 0 && strcmp(candidate.password, config_.password) == 0 &&
      memcmp(candidate.ip, config_.ip, sizeof(candidate.ip)) == 0) return {};
  if (!apActive_) return {409, "AP_INACTIVE", "Open the Wi-Fi AP before changing its settings."};
  if (!prefsReady_) return SaveError;
  apPending_ = candidate;
  apRestart_ = true;
  apChangedAt_ = millis();
  notice_ = "";
  wake();
  return {};
}

bool Network::save(const ApConfig& candidate) {
  if (thermalShutdownRequested()) return false;
  if (!prefsReady_ || prefs_.putBytes("ap_cfg", &candidate, sizeof(candidate)) != sizeof(candidate)) return false;
  config_ = candidate;
  publishSavedApIp();
  return true;
}

Error Network::command(const String& route, const cJSON* body) {
  if (route == "/ap") return apConfig(body);
  if (route == "/ap/reset") return apResetIp();
  return {404, "NOT_FOUND", "Network route not found."};
}

cJSON* Network::json() const {
  const ApConfig defaults{};
  uint8_t start[4]{}, end[4]{};
  dhcpPool(config_.ip, start, end);

  auto* root = cJSON_CreateObject();
  cJSON_AddBoolToObject(root, "simulation", false);
  const int clients = std::max(0, apClients());
  const uint32_t remaining = mode_.apRemaining(millis());
  addTelemetry(root, clients, remaining);

  auto* ap = cJSON_AddObjectToObject(root, "ap");
  put(ap, "ssid", config_.ssid);
  put(ap, "activeSsid", config_.ssid);
  put(ap, "ip", apActive_ ? formatIp(config_.ip) : String());
  put(ap, "configuredIp", formatIp(config_.ip));
  put(ap, "gateway", formatIp(config_.ip));
  put(ap, "subnetMask", "255.255.255.0");
  put(ap, "dhcpStart", formatIp(start));
  put(ap, "dhcpEnd", formatIp(end));
  put(ap, "defaultIp", formatIp(defaults.ip));
  put(ap, "defaultSsid", defaults.ssid);
  const String mac = apActive_ ? WiFi.softAPmacAddress() : String();
  put(ap, "mac", mac.length() ? mac : String("—"));
  cJSON_AddBoolToObject(ap, "active", apActive_);
  cJSON_AddBoolToObject(ap, "saved", !apRestart_);
  cJSON_AddNumberToObject(ap, "clients", clients);
  cJSON_AddNumberToObject(ap, "timeoutRemainingMs", remaining);
  cJSON_AddBoolToObject(ap, "autoOff", true);
  cJSON_AddBoolToObject(ap, "hasPassword", config_.password[0] != 0);
  cJSON_AddBoolToObject(ap, "pendingRestart", apRestart_);
  optional(ap, "pendingIp", apRestart_ ? formatIp(apPending_.ip) : String());
  optional(ap, "pendingSsid", apRestart_ ? String(apPending_.ssid) : String());
  put(ap, "notice", notice_);
  put(ap, "recoveryHint", String("Nhấn nút EN 2 lần trong 4 giây khi khởi động để khôi phục AP về ") +
                          formatIp(defaults.ip) + " (" + defaults.ssid + ").");
  return root;
}

void Network::addTelemetry(cJSON* o, int clients, uint32_t remaining) const {
  put(o, "networkMode", modeName(mode_.state()));
  put(o, "networkState", stateName(mode_.state()));
  put(o, "networkTransitionReason", mode_.reason());
  cJSON_AddNumberToObject(o, "apClientCount", clients);
  cJSON_AddNumberToObject(o, "apTimeoutRemainingMs", remaining);
  cJSON_AddBoolToObject(o, "wifiRadioOn", WiFi.getMode() != WIFI_OFF);
}

void Network::addStatus(cJSON* o) const {
  addTelemetry(o, std::max(0, apClients()), mode_.apRemaining(millis()));
  const ApConfig defaults{};
  put(o, "ap", config_.ssid);
  optional(o, "apIp", apActive_ ? formatIp(config_.ip) : String());
  put(o, "apConfiguredIp", formatIp(config_.ip));
  put(o, "apDefaultIp", formatIp(defaults.ip));
  cJSON_AddBoolToObject(o, "apPendingRestart", apRestart_);
  const String mac = apActive_ ? WiFi.softAPmacAddress() : String();
  optional(o, "apMac", mac);
}
}
