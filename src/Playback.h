#pragma once

#include "Aquarium.h"
#include "Library.h"
#include "LcdDiagnostic.h"
#include "StatusDisplay.h"
#include "TouchStrip.h"
#include "TouchLed.h"
#include <JPEGDEC.h>
#include <LovyanGFX.hpp>
#include <Preferences.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <freertos/task.h>
#include <atomic>
#include <memory>
#include <mutex>
#include <vector>

// Opt-in serial timing of normal playback, without extra decode or SPI transfers.
#ifndef HOLOCUBE_PERF_LOG
#define HOLOCUBE_PERF_LOG 0
#endif

namespace holo {
class Screen : public lgfx::LGFX_Device {
 public:
  Screen();
  static constexpr int MemoryHeight = HOLOCUBE_LCD_HEIGHT;
  // The fitted 240x240 module is centered at row zero in rotation 0.
  static constexpr int DefaultOffsetY = 0;
  static constexpr int BacklightHz = 12000;
  static constexpr int BacklightChannel = 0;
  void configureWindow(int offsetY, int rotation, bool rgbOrder);
  // Panel-level ST7789V register calibration helper for runtime A/B validation;
  // boot defaults remain LovyanGFX JLX240 (0x28, 0x10, 0) until verified on real LCD.
  void applyColorCalibration(uint8_t vcoms = 0x28, uint8_t vrhs = 0x10, uint8_t gammaPreset = 0);
  void sleepPanel();
  void wakePanel();
#ifndef HOLOCUBE_N16R8
  bool beginStatusWake();
#endif
  uint32_t configuredSpiHz() const { return bus_.config().freq_write; }
  uint32_t actualSpiHz() const;
 private:
  lgfx::Panel_ST7789 panel_;
  lgfx::Bus_SPI bus_;
  lgfx::Light_PWM light_;
  uint32_t sleepSinceMs_ = 0;
};

class Playback {
 public:
  explicit Playback(Library& library) : library_(library) {}
#ifndef HOLOCUBE_N16R8
  void setStatusNetwork(Network& network) {
    network_ = &network;
    statusDisplay_.setNetwork(network);
  }
#endif
  void begin();
  bool tick();
  // How long the loop may block after tick(). activity() ends the wait early.
  uint32_t idleMs() const { return idleMs_; }
  bool thermalStopStep();
#ifdef HOLOCUBE_THERMAL_BENCH
  LcdDiagnostic::ThermalCommand takeThermalCommand() { return diagnostic_.takeThermalCommand(); }
  void printThermalPlaybackStatus();
#endif
  void activity();
  void setDisplay(bool enabled);
  void setBrightness(int brightness);
  void setFps(int fps);
  void setPattern(const String& pattern);
  void reset();
  void play(bool enabled);
  void select(const String& media);
  void clear();
  bool start(const Playlist& playlist, size_t index);
  void stop();
  void next(bool previous = false, bool persist = false);
  // Live Aquarium plays over the current selection, which resumes when it is switched off.
  // Returns false when it cannot start (no DMA strips or no memory).
  bool setAquarium(bool enabled);
  void catalogChanged();
  void prepareFileChange(const String& id);
  void mediaReplaced(const String& id);
  void addStatus(cJSON* json) const;
  uint32_t configuredSpiHz() const { return screen_.configuredSpiHz(); }
  uint32_t actualSpiHz() const { return screenReady_ ? screen_.actualSpiHz() : 0; }

  std::mutex mutex;

 private:
  struct FrameEntry {
    uint32_t offset;
    uint32_t size;
  };
  struct Settings {
    uint8_t brightness = 82;
    uint8_t fps = 20;
  };
  struct PersistedPlayback {
    uint32_t magic = 0x48504231;  // "HPB1"
    uint8_t mode = 0;             // 0 = default, 1 = single media, 2 = playlist, 3 = aquarium over those IDs
    uint16_t playlistIndex = 0;
    char mediaId[24] = {};
    char playlistId[24] = {};
    char entryId[65] = {};
  };
  enum class DecoderKind { JpegDecSimd, TJpgDFallback, Png };
  static constexpr uint16_t kStripRows = 16;
  static constexpr size_t kStripBytes = FrameSize * kStripRows * sizeof(uint16_t);
  // Upper bound on a wait, so the STATUS button and serial commands stay polled.
  static constexpr uint32_t kPollMs = 20;

  void persistLater();
  void persistActive();
  void restoreActive();
  void clearPlaylist();
  void selectMedia(const String& media);
  bool startAquarium();
  void stopAquarium();
  void animate();
  void countFrame(uint64_t finishedMs);
  bool render();
  uint32_t untilNextWork(bool videoPlaying) const;
  void video(const Media& media, uint64_t now);
  bool indexVideoFrames(const Media& media);
  bool loadFrameDirect(uint32_t frameIdx, uint8_t slot, size_t& bytes);
  bool decodeJpegPingPong(uint8_t slot, size_t bytes, bool& usedJpegDec);
  void startPrefetch(uint32_t frameIdx, uint8_t slot);
  void waitPrefetch();
  bool completePrefetch(TickType_t wait);
  void invalidateReader();
  void markVideoFailed();
  uint32_t predictNextFrame(const Media& media, uint64_t cycle, uint32_t currentIdx, uint64_t dtMs) const;
  int handleJpegDraw(JPEGDRAW* pDraw);
  const char* activeDecoderLabel() const;
  const char* activeDmaPipelineLabel() const;
  static int jpegDrawPingPong(JPEGDRAW* pDraw);
  static void prefetchTaskEntry(void* arg);
  void prefetchLoop();
  void drawPattern();
  void drawDefault();
  void activate(const String& id);
  void makeOrder(size_t index);
  int nextIndex() const;
  void resetFps();
  static uint64_t clockMs();
#ifndef HOLOCUBE_N16R8
  enum class StatusPhase { Idle, Drain, Waking, Visible };
  bool serviceStatus(bool held, bool& restoreFrame);
#endif
#if HOLOCUBE_PERF_LOG
  struct PerfWindow {
    static constexpr size_t MaxIntervals = 128;
    uint64_t startUs = 0, lastShowUs = 0;
    uint64_t readUs = 0, drawUs = 0, intervalUs = 0, maxDrawUs = 0, maxIntervalUs = 0;
    uint32_t intervals[MaxIntervals] = {};
    size_t intervalCount = 0, totalIntervals = 0;
    uint32_t shown = 0, skippedScanned = 0;
    uint64_t waitUs = 0;  // Aquarium only: time blocked on SPI DMA.
  };
  void perfRecord(int64_t readUs, int64_t drawUs, int64_t nowUs);
  PerfWindow perf_;
#endif

  Library& library_;
  Screen screen_;
  LcdDiagnostic diagnostic_{screen_};
#ifndef HOLOCUBE_N16R8
  TouchStrip touch_;
  TouchLed touchLed_;
  Network* network_ = nullptr;
  StatusDisplay statusDisplay_;
  StatusPhase statusPhase_ = StatusPhase::Idle;
  uint64_t statusWakeAt_ = 0;
  uint64_t overlayUntil_ = 0;
  bool apNotice_ = false;
  int overlayPercent_ = -1;
#endif
  Preferences prefs_;
  TaskHandle_t loopTask_ = nullptr;
  MediaReader reader_;
  JPEGDEC* jpegDec_ = nullptr;
  uint8_t* jpeg_[2] = {nullptr, nullptr};
  uint16_t* stripDma_[2] = {nullptr, nullptr};
  Aquarium* aquarium_ = nullptr;  // Allocated only while the aquarium is on.
  uint64_t aquariumMs_ = 0;       // Scene clock: advances only while it is visibly playing.
  int stripActive_ = 0;
  int drawLimitX_ = FrameSize;
  uint8_t activeSlot_ = 0, failedDecodes_ = 0;
  std::unique_ptr<FrameEntry[]> frames_;
  size_t frameCount_ = 0, frameCapacity_ = 0;
  TaskHandle_t prefetchTask_ = nullptr;
  SemaphoreHandle_t prefetchReqSem_ = nullptr;
  SemaphoreHandle_t prefetchDoneSem_ = nullptr;
  std::atomic<bool> prefetchStopped_{false};
  volatile bool prefetchInFlight_ = false;
  volatile uint32_t prefetchTargetIdx_ = 0;
  volatile uint8_t prefetchSlot_ = 1;
  volatile size_t prefetchBytes_ = 0;
  volatile bool prefetchOk_ = false;
  bool prefetchReadyValid_ = false;
  uint32_t prefetchReadyIdx_ = 0;
  uint8_t prefetchReadySlot_ = 1;
  size_t prefetchReadyBytes_ = 0;
  int32_t lastRenderedFrame_ = -1;
  uint64_t droppedFrames_ = 0;
  uint64_t nextDrawUs_ = 0;
  DecoderKind lastDecoder_ = DecoderKind::JpegDecSimd;
  static Playback* activeInstance_;
  Settings settings_;
  String mediaId_, playlistId_, entryId_, pattern_, openedKey_;
  std::vector<size_t> order_;
  size_t orderIndex_ = 0;
  size_t position_ = 0;
  bool on_ = true, awake_ = true, playing_ = true, dirty_ = true, ended_ = false;
  bool screenReady_ = false, videoFailed_ = false;
  bool prefsReady_ = false, settingsPending_ = false, hasPersistedActive_ = false;
  bool restoreClockPending_ = false;
  PersistedPlayback persistedActive_{};
  int appliedBrightness_ = -1;
  uint32_t idleMs_ = kPollMs;  // Loop task only.
  uint32_t framesMeasured_ = 0;
  uint64_t videoCycle_ = 0, fpsWindow_ = 0;
  uint64_t elapsed_ = 0, lastTick_ = 0, saveAt_ = 0;
  double actualFps_ = 0;
}; 
cJSON* fpsRange();
int fpsForPreset(const String& mode);
}
