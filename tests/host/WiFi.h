#pragma once
#include "Arduino.h"
#include "freertos/FreeRTOS.h"

enum wifi_mode_t { WIFI_OFF, WIFI_STA, WIFI_AP, WIFI_AP_STA };
enum { WIFI_POWER_8_5dBm, WIFI_AUTH_OPEN, WIFI_AUTH_WPA2_PSK };
enum WiFiEvent_t {
  ARDUINO_EVENT_WIFI_AP_STADISCONNECTED,
  ARDUINO_EVENT_WIFI_AP_STACONNECTED
};
struct WiFiEventInfo_t {};

struct IPAddress {
  uint32_t value = 0;
  IPAddress() = default;
  IPAddress(unsigned a, unsigned b, unsigned c, unsigned d) : value(a << 24 | b << 16 | c << 8 | d) {}
  bool operator!=(const IPAddress& other) const { return value != other.value; }
  bool operator==(const IPAddress& other) const { return value == other.value; }
  uint8_t operator[](int idx) const { return static_cast<uint8_t>((value >> ((3 - idx) * 8)) & 255); }
  String toString() const {
    char text[18];
    std::snprintf(text, sizeof(text), "%u.%u.%u.%u", value >> 24, (value >> 16) & 255, (value >> 8) & 255, value & 255);
    return text;
  }
};

struct FakeWiFi {
  wifi_mode_t radio = WIFI_OFF;
  String apSsid;
  IPAddress apIp, apGateway, apSubnet, apDhcpStart;
  int apChannel = 6;
  unsigned changes = 0, clients = 0;
  bool failNextSoftAp = false;
  std::function<void(WiFiEvent_t, WiFiEventInfo_t)> callback;
  void persistent(bool) {}
  void setAutoReconnect(bool) {}
  void onEvent(decltype(callback) f) { callback = std::move(f); }
  void emit(WiFiEvent_t event) { if (callback) callback(event, {}); }
  bool mode(wifi_mode_t next) {
    if (next == WIFI_STA || next == WIFI_AP_STA) std::abort();
    if (radio != next) ++changes;
    radio = next;
    return true;
  }
  wifi_mode_t getMode() const { return radio; }
  bool softAPConfig(const IPAddress& ip, const IPAddress& gw, const IPAddress& mask,
                    const IPAddress& dhcpStart = IPAddress()) {
    if (mask != IPAddress(255, 255, 255, 0) || ip != gw) return false;
    const uint8_t host = ip[3];
    if (host == 0 || host == 255) return false;
    const uint8_t dStart = dhcpStart.value ? dhcpStart[3] : static_cast<uint8_t>(host + 1);
    if ((ip.value & 0xffffff00u) != (dhcpStart.value & 0xffffff00u)) return false;
    if (dStart == 0 || dStart + 10 > 254) return false;
    if (host >= dStart && host <= dStart + 10) return false;
    apIp = ip;
    apGateway = gw;
    apSubnet = mask;
    apDhcpStart = dhcpStart;
    return true;
  }
  bool softAP(const char* ssid, const char* pass, int channel) {
    if (failNextSoftAp) {
      failNextSoftAp = false;
      return false;
    }
    apSsid = ssid;
    apChannel = channel;
    return !pass || std::strlen(pass) >= 8;
  }
  String softAPmacAddress() const { return radio == WIFI_AP ? String("A0:B1:C2:D3:E4:F5") : String(); }
  IPAddress softAPIP() const { return radio == WIFI_AP ? apIp : IPAddress{}; }
  void setTxPower(int) {}
};
inline FakeWiFi WiFi;
