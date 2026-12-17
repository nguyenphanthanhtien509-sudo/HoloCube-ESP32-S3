#pragma once

#ifndef HOLOCUBE_N16R8
#include <cstddef>
#include <cstdint>

namespace holo {
class Library;
class Network;
class Screen;

class StatusDisplay {
 public:
  static void drawOverlay(Screen& screen, unsigned percent, bool apNotice);
  void setNetwork(const Network& network) { network_ = &network; }
  void open(Screen& screen, double fps);
  void update(Screen& screen, uint64_t nowMs, const Library& library);
  void close(Screen& screen) const;

 private:
  struct Snapshot {
    int temperatureTenths = INT16_MIN;
    const char* thermalState = "";
    uint32_t apIp = 0;
    size_t sramKiB = SIZE_MAX;
    size_t psramKiB = SIZE_MAX;
    size_t mediaKiB = SIZE_MAX;
    uint64_t uptimeSeconds = 0;
  };
  const Network* network_ = nullptr;
  Snapshot previous_;
  uint64_t nextSampleMs_ = 0;
  bool firstSample_ = true;
  uint8_t playbackRotation_ = 0;
};
}
#endif
