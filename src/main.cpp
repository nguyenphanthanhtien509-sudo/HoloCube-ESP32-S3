#include "Http.h"
#include "Thermal.h"
#include "WdtTrace.h"
#include <esp_heap_caps.h>
#include <esp_ota_ops.h>
#include <esp_partition.h>
#include <esp_system.h>
#ifdef HOLOCUBE_THERMAL_BENCH
#include <esp32-hal-cpu.h>
#endif

namespace {
holo::Library library;
holo::Playback playback(library);
holo::Network network;
std::mutex networkMutex;
holo::Http server(library, playback, network, networkMutex);

#ifdef HOLOCUBE_THERMAL_BENCH
using ThermalCommand = holo::LcdDiagnostic::ThermalCommand;
ThermalCommand pendingThermalCommand = ThermalCommand::None;

// Called between frames with networkMutex held. Neither clock nor radio is changed with clients online.
void handleThermalCommand(ThermalCommand command) {
  switch (command) {
    case ThermalCommand::None:
      return;
    case ThermalCommand::Status:
      Serial.printf("THERMAL wifi_mode=%u ap_clients=%u cpu_mhz=%u apb_hz=%u\n",
                    unsigned(WiFi.getMode()), unsigned(WiFi.softAPgetStationNum()),
                    getCpuFrequencyMhz(), getApbFrequency());
      return;
    case ThermalCommand::RadioOff:
    case ThermalCommand::ApOnly:
    case ThermalCommand::RestoreRadio: {
      const auto mode = command == ThermalCommand::RadioOff ? WIFI_OFF : WIFI_AP;
      const bool queued = network.setThermalRadioMode(mode);
      Serial.printf("THERMAL radio_queued=%d requested=%u actual=%u\n", queued,
                    unsigned(mode), unsigned(WiFi.getMode()));
      return;
    }
    case ThermalCommand::Cpu80:
    case ThermalCommand::Cpu160:
    case ThermalCommand::Cpu240: {
      if (WiFi.getMode() != WIFI_OFF) {
        Serial.println("THERMAL switch radio off before changing CPU clock");
        return;
      }
      const unsigned previous = getCpuFrequencyMhz();
      const unsigned requested = command == ThermalCommand::Cpu80 ? 80 :
                                 command == ThermalCommand::Cpu160 ? 160 : 240;
      const unsigned previousApb = getApbFrequency();
      const bool applied = setCpuFrequencyMhz(requested) && getCpuFrequencyMhz() == requested &&
                           getApbFrequency() == previousApb && playback.actualSpiHz() == playback.configuredSpiHz();
      if (!applied && getCpuFrequencyMhz() != previous && !setCpuFrequencyMhz(previous)) ESP.restart();
      Serial.printf("THERMAL clock_ok=%d cpu_mhz=%u apb_hz=%u spi_reg_hz=%u\n",
                    applied, getCpuFrequencyMhz(), getApbFrequency(), playback.actualSpiHz());
      return;
    }
  }
}
#endif

void* allocateJson(size_t bytes) {
  if (void* memory = heap_caps_malloc(bytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT)) return memory;
  return malloc(bytes);
}
}

void setup() {
  Serial.begin(115200);
  holo::traceBoot();
  holo::thermalBegin([] { network.requestThermalStop(); });
  cJSON_Hooks hooks{allocateJson, free};
  cJSON_InitHooks(&hooks);
  holo::trace(holo::TraceTask::Loop, holo::TracePhase::SetupStorage);
  if (!library.begin()) Serial.println("Media partition unavailable");
  holo::trace(holo::TraceTask::Loop, holo::TracePhase::SetupPlayback);
  if (holo::thermalShutdownRequested()) { holo::thermalNetworkStopped(); return; }
#ifndef HOLOCUBE_N16R8
  playback.setStatusNetwork(network);
#endif
  playback.begin();
  if (holo::thermalShutdownRequested()) { holo::thermalNetworkStopped(); return; }
  holo::trace(holo::TraceTask::Loop, holo::TracePhase::SetupNetwork);
  const auto mediaUsage = library.storageUsage();
  holo::trace(holo::TraceTask::Loop, holo::TracePhase::SetupHttp);
  server.mountWeb();
  const bool networkReady = network.begin(server, networkMutex);
  if (!networkReady) holo::thermalNetworkStopped();
  if (!networkReady) Serial.println("Network task failed to start");
  const size_t sramTotal = heap_caps_get_total_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
  const size_t sramFree = heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
  const size_t sramMin = heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
  const size_t psramTotal = psramFound() ? heap_caps_get_total_size(MALLOC_CAP_SPIRAM) : 0;
  const size_t psramFree = psramFound() ? heap_caps_get_free_size(MALLOC_CAP_SPIRAM) : 0;
  const auto* appPart = esp_ota_get_running_partition();
  const auto* webPart = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_DATA_SPIFFS, "web");
  const auto* mediaPart = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_DATA_SPIFFS, "media");
  Serial.printf("HOLOCUBE ready: Flash=%uB FW=%u/%uB WebPart=%uB MediaPart=%uB MediaFS=%u/%uB UploadLim=%uB\n",
                ESP.getFlashChipSize(), ESP.getSketchSize(), appPart ? appPart->size : 0,
                webPart ? webPart->size : 0, mediaPart ? mediaPart->size : 0,
                mediaUsage.used, mediaUsage.capacity, mediaUsage.uploadLimit);
  const auto sample = holo::thermalSample();
  Serial.printf("HOLOCUBE hw: SRAM=%u/%uB (minFree=%uB) PSRAM=%u/%uB SPI=%u/%uHz Temp=%.1fC Reset=%d NetworkTask=%d ThermalLast=%s\n",
                sramFree, sramTotal, sramMin, psramFree, psramTotal,
                playback.configuredSpiHz(), playback.actualSpiHz(), sample.valid ? sample.raw : NAN,
                int(esp_reset_reason()), networkReady ? 1 : 0,
                holo::thermalReasonName(holo::thermalLastShutdown()));
}

void loop() {
  if (holo::thermalShutdownRequested()) {
    static bool displayStopped = false;
    if (!displayStopped && playback.thermalStopStep()) {
      displayStopped = true;
      holo::thermalDisplayStopped();
    }
    delay(20);
    return;
  }
  playback.tick();
#ifdef HOLOCUBE_THERMAL_BENCH
  const auto command = playback.takeThermalCommand();
  if (command != ThermalCommand::None) {
    pendingThermalCommand = command;
    if (command == ThermalCommand::Status) playback.printThermalPlaybackStatus();
  }
  if (pendingThermalCommand != ThermalCommand::None) {
    std::unique_lock<std::mutex> lock(networkMutex, std::try_to_lock);
    if (lock.owns_lock()) {
      handleThermalCommand(pendingThermalCommand);
      pendingThermalCommand = ThermalCommand::None;
    }
  }
#endif
  holo::trace(holo::TraceTask::Loop, holo::TracePhase::LoopIdle);
  // Sleep until the next frame or playlist change is due. Web controls notify the loop.
  ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(playback.idleMs()));
}
