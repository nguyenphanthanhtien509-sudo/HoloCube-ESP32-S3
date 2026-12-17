#pragma once
#include "WiFi.h"
#ifndef ESP_OK
#define ESP_OK 0
#endif
struct wifi_sta_list_t { int num; };
struct wifi_country_t {
  char cc[3];
  uint8_t schan;
  uint8_t nchan;
};
inline uint8_t hostCountrySchan = 1;
inline uint8_t hostCountryNchan = 11;
inline int esp_wifi_ap_get_sta_list(wifi_sta_list_t* list) { list->num = WiFi.clients; return 0; }
inline int esp_wifi_get_country(wifi_country_t* c) {
  c->cc[0] = '0'; c->cc[1] = '1'; c->cc[2] = '\0';
  c->schan = hostCountrySchan;
  c->nchan = hostCountryNchan;
  return ESP_OK;
}
