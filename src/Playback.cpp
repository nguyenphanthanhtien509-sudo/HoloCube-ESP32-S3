#include "Playback.h"
#include "Network.h"
#include "Thermal.h"
#include "WdtTrace.h"
#include <algorithm>
#include <esp_heap_caps.h>
#include <esp_system.h>
#include <esp_timer.h>
#include <new>
#include <soc/spi_struct.h>

namespace holo {
static_assert(HOLOCUBE_LCD_WIDTH == FrameSize && Screen::MemoryHeight >= FrameSize, "Wrong LCD dimensions");
constexpr uint32_t PanelSleepSettleMs = 130;
constexpr uint8_t MaxConsecutiveDecodeFailures = 3;
constexpr char LastMediaKey[] = "lastMedia";
constexpr size_t MediaIdLength = 16;

Playback* Playback::activeInstance_ = nullptr;

Screen::Screen() {
  auto bus = bus_.config();
  bus.spi_host = SPI2_HOST;
  bus.spi_mode = 0;
  bus.freq_write = HOLOCUBE_LCD_SPI_HZ;
  bus.freq_read = 4000000;
  bus.spi_3wire = false;
  bus.use_lock = true;
  bus.dma_channel = SPI_DMA_CH_AUTO;
  bus.pin_sclk = HOLOCUBE_LCD_SCLK;
  bus.pin_mosi = HOLOCUBE_LCD_MOSI;
  bus.pin_miso = -1;
  bus.pin_dc = HOLOCUBE_LCD_DC;
  bus_.config(bus);
  panel_.setBus(&bus_);

  auto panel = panel_.config();
  panel.pin_cs = HOLOCUBE_LCD_CS;
  panel.pin_rst = HOLOCUBE_LCD_RST;
  panel.pin_busy = -1;
  panel.memory_width = panel.panel_width = HOLOCUBE_LCD_WIDTH;
  panel.memory_height = MemoryHeight;
  panel.panel_height = FrameSize;
  panel.offset_x = panel.offset_rotation = 0;
  panel.offset_y = DefaultOffsetY;
  panel.readable = false;
  // The 1.54-inch panel displays the RGB565 complements with INVOFF.
  panel.invert = true;
  panel.rgb_order = false;
  panel.bus_shared = false;
  panel_.config(panel);

  auto light = light_.config();
  light.pin_bl = HOLOCUBE_LCD_BL;
  light.invert = false;
  light.freq = BacklightHz;
  light.pwm_channel = BacklightChannel;
  light_.config(light);
  panel_.setLight(&light_);
  setPanel(&panel_);
}

void Screen::configureWindow(int offsetY, int rotation, bool rgbOrder) {
  waitDMA();
  auto panel = panel_.config();
  panel.offset_y = offsetY;
  panel.rgb_order = rgbOrder;
  panel_.config(panel);
  setRotation(rotation);
}

void Screen::applyColorCalibration(uint8_t vcoms, uint8_t vrhs, uint8_t gammaPreset) {
  // Datasheet-bounded ST7789V panel tuning (VCOMS 0xBB: 0x00..0x3F = 0.100..1.675V,
  // VRHS 0xC3: 0x00..0x27 conservative analog driver ceiling). Defaults remain JLX240 until A/B pass.
  static constexpr uint8_t kPvJlx[14] = {0xD0,0x00,0x02,0x07,0x0A,0x28,0x32,0x44,0x42,0x06,0x0E,0x12,0x14,0x17};
  static constexpr uint8_t kNvJlx[14] = {0xD0,0x00,0x02,0x07,0x0A,0x28,0x31,0x54,0x47,0x0E,0x1C,0x17,0x1B,0x1E};
  static constexpr uint8_t kPvTft[14] = {0xD0,0x04,0x0D,0x11,0x13,0x2B,0x3F,0x54,0x4C,0x18,0x0D,0x0B,0x1F,0x23};
  static constexpr uint8_t kNvTft[14] = {0xD0,0x04,0x0C,0x11,0x13,0x2C,0x3F,0x44,0x51,0x2F,0x1F,0x1F,0x20,0x23};
  static constexpr uint8_t kPvWs[14]  = {0xD0,0x08,0x11,0x08,0x0C,0x15,0x39,0x33,0x50,0x36,0x13,0x14,0x29,0x2D};
  static constexpr uint8_t kNvWs[14]  = {0xD0,0x08,0x10,0x08,0x06,0x06,0x39,0x44,0x51,0x0B,0x16,0x14,0x2F,0x31};
  const uint8_t clampedVcoms = (vcoms <= 0x3FU) ? vcoms : 0x3FU;
  const uint8_t clampedVrhs = (vrhs <= 0x27U) ? vrhs : 0x27U;
  const uint8_t* pv = (gammaPreset == 1) ? kPvTft : (gammaPreset == 2 ? kPvWs : kPvJlx);
  const uint8_t* nv = (gammaPreset == 1) ? kNvTft : (gammaPreset == 2 ? kNvWs : kNvJlx);

  waitDMA();
  startWrite();
  bus_.writeCommand(0xBB, 8);
  bus_.writeData(clampedVcoms, 8);
  bus_.writeCommand(0xC3, 8);
  bus_.writeData(clampedVrhs, 8);
  bus_.writeCommand(0xE0, 8);
  for (int i = 0; i < 14; ++i) bus_.writeData(pv[i], 8);
  bus_.writeCommand(0xE1, 8);
  for (int i = 0; i < 14; ++i) bus_.writeData(nv[i], 8);
  endWrite();
}

void Screen::sleepPanel() {
  waitDMA();
  sleep();
  sleepSinceMs_ = millis();
}

void Screen::wakePanel() {
  const uint32_t asleepMs = millis() - sleepSinceMs_;
  if (asleepMs < PanelSleepSettleMs) delay(PanelSleepSettleMs - asleepMs);
  setBrightness(0);
  wakeup();
  // The ST7789 initialization in LovyanGFX also waits 130 ms after SLPOUT.
  delay(PanelSleepSettleMs);
}

#ifndef HOLOCUBE_N16R8
bool Screen::beginStatusWake() {
  if (millis() - sleepSinceMs_ < PanelSleepSettleMs) return false;
  setBrightness(0);
  wakeup();
  return true;
}
#endif

uint32_t Screen::actualSpiHz() const {
  const uint32_t apb = getApbFrequency();
  if (!apb) return 0;
  if (GPSPI2.clock.clk_equ_sysclk) return apb;
  const uint32_t pre = static_cast<uint32_t>(GPSPI2.clock.clkdiv_pre) + 1;
  const uint32_t cnt = static_cast<uint32_t>(GPSPI2.clock.clkcnt_n) + 1;
  return (pre && cnt) ? (apb / (pre * cnt)) : 0;
}

uint64_t Playback::clockMs() { return esp_timer_get_time() / 1000; }

namespace {
constexpr struct FpsPreset {
  const char* name;
  int fps;
} FpsPresets[] = {
    {"eco", 15}, {"balanced", 20}, {"performance", 25}, {"smooth", 35}, {"turbo", 40},
};
}

cJSON* fpsRange() {
  auto* object = cJSON_CreateObject();
  cJSON_AddNumberToObject(object, "min", MinMediaFps);
  cJSON_AddNumberToObject(object, "max", MaxMediaFps);
  auto* presets = cJSON_AddObjectToObject(object, "presets");
  for (const auto& preset : FpsPresets) {
    cJSON_AddNumberToObject(presets, preset.name, preset.fps);
  }
  return object;
}

int fpsForPreset(const String& mode) {
  for (const auto& preset : FpsPresets) {
    if (mode == preset.name) return preset.fps;
  }
  return 0;
}

void Playback::begin() {
  loopTask_ = xTaskGetCurrentTaskHandle();
#ifndef HOLOCUBE_N16R8
  touch_.begin();
#endif
  prefsReady_ = prefs_.begin("holo-display", false);
  if (prefsReady_) {
    const size_t len = prefs_.getBytesLength("settings");
    Settings restored;
    bool loaded = false;
    if (len == sizeof(settings_)) {
      loaded = prefs_.getBytes("settings", &restored, sizeof(restored)) == sizeof(restored);
    } else if (len == 4) {
      // Ignore legacy 2-byte screen timeout prefix in stored NVS settings without erasing NVS.
      uint8_t legacy[4]{};
      if (prefs_.getBytes("settings", legacy, sizeof(legacy)) == sizeof(legacy)) {
        restored.brightness = legacy[2];
        restored.fps = legacy[3];
        loaded = true;
      }
    }
    if (loaded && restored.brightness <= 100 && restored.fps >= 10 && restored.fps <= 40) {
      settings_ = restored;
    }
  }
  jpegDec_ = static_cast<JPEGDEC*>(
      heap_caps_malloc(sizeof(JPEGDEC), MALLOC_CAP_INTERNAL | MALLOC_CAP_DMA));
  if (jpegDec_) new (jpegDec_) JPEGDEC();
  for (int i = 0; i < 2; ++i) {
    jpeg_[i] = static_cast<uint8_t*>(heap_caps_malloc(MaxJpegBytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT));
    if (!jpeg_[i] && i == 0) {
      jpeg_[i] = static_cast<uint8_t*>(heap_caps_malloc(MaxJpegBytes, MALLOC_CAP_8BIT));
    }
    stripDma_[i] = static_cast<uint16_t*>(
        heap_caps_malloc(kStripBytes, MALLOC_CAP_INTERNAL | MALLOC_CAP_DMA));
  }
  if (!jpeg_[0]) Serial.println("No JPEG frame buffer");
  if (!jpeg_[0] || !jpegDec_ || !stripDma_[0] || !stripDma_[1]) {
    if (jpegDec_) {
      jpegDec_->~JPEGDEC();
      heap_caps_free(jpegDec_);
      jpegDec_ = nullptr;
    }
    for (auto*& strip : stripDma_) {
      if (strip) heap_caps_free(strip);
      strip = nullptr;
    }
    Serial.println("JPEGDEC/DMA strip fallback active");
  }
  if (jpeg_[0] && jpeg_[1]) {
    prefetchReqSem_ = xSemaphoreCreateBinary();
    prefetchDoneSem_ = xSemaphoreCreateBinary();
    if (!prefetchReqSem_ || !prefetchDoneSem_ ||
        xTaskCreatePinnedToCore(prefetchTaskEntry, "holo_prefetch", 4096, this, 2, &prefetchTask_, 0) != pdPASS) {
      if (prefetchReqSem_) vSemaphoreDelete(prefetchReqSem_);
      if (prefetchDoneSem_) vSemaphoreDelete(prefetchDoneSem_);
      prefetchReqSem_ = prefetchDoneSem_ = nullptr;
      prefetchTask_ = nullptr;
    }
  }
  if (!prefetchTask_ && jpeg_[1]) {
    heap_caps_free(jpeg_[1]);
    jpeg_[1] = nullptr;
  }
  screenReady_ = screen_.init();
  if (screenReady_) {
    screen_.setBrightness(0);
    screen_.setRotation(0);
    screen_.setColorDepth(16);
    screen_.applyColorCalibration(0x1F, 0x12, 1);
    screen_.fillScreen(TFT_BLACK);
    Serial.println("LCD driver initialized; VCOMS=0x1F VRHS=0x12 gamma=1 (type lcd help for bench commands)");
  } else {
    Serial.println("LCD driver initialization failed");
  }
  lastTick_ = clockMs();
  restoreActive();
  restoreClockPending_ = mediaId_.length() != 0 || aquarium_;
}

void Playback::persistActive() {
  if (!prefsReady_ || thermalShutdownRequested()) return;
  PersistedPlayback target{};
  if (playlistId_.length()) {
    target.mode = 2;
    target.playlistIndex = static_cast<uint16_t>(std::min<size_t>(position_, UINT16_MAX));
    playlistId_.toCharArray(target.playlistId, sizeof(target.playlistId));
    entryId_.toCharArray(target.entryId, sizeof(target.entryId));
    mediaId_.toCharArray(target.mediaId, sizeof(target.mediaId));
  } else if (mediaId_.length()) {
    target.mode = 1;
    mediaId_.toCharArray(target.mediaId, sizeof(target.mediaId));
  } else {
    target.mode = 0;
  }
  if (aquarium_) target.mode = 3;
  if (hasPersistedActive_ && persistedActive_.mode == target.mode &&
      persistedActive_.playlistIndex == target.playlistIndex &&
      strcmp(persistedActive_.mediaId, target.mediaId) == 0 &&
      strcmp(persistedActive_.playlistId, target.playlistId) == 0 &&
      strcmp(persistedActive_.entryId, target.entryId) == 0) return;
  if (prefs_.putBytes("active_pb", &target, sizeof(target)) == sizeof(target)) {
    persistedActive_ = target;
    hasPersistedActive_ = true;
  } else Serial.println("Playback preference write failed");
}

void Playback::restoreActive() {
  if (!prefsReady_ || thermalShutdownRequested()) return;
  const auto available = [this](const String& id) {
    const auto* media = library_.media(id);
    return media && library_.fs.exists(media->path());
  };
  PersistedPlayback restored{};
  if (prefs_.getBytesLength("active_pb") != sizeof(restored) ||
      prefs_.getBytes("active_pb", &restored, sizeof(restored)) != sizeof(restored) ||
      restored.magic != PersistedPlayback{}.magic || restored.mode > 3 ||
      restored.mediaId[sizeof(restored.mediaId) - 1] != '\0' ||
      restored.playlistId[sizeof(restored.playlistId) - 1] != '\0' ||
      restored.entryId[sizeof(restored.entryId) - 1] != '\0') {
    // Older STATUS builds stored a single ID. Keep it until the next explicit selection.
    if (!library_.ready) return;
    char legacyId[MediaIdLength + 1]{};
    if (prefs_.getBytesLength(LastMediaKey) == MediaIdLength &&
        prefs_.getBytes(LastMediaKey, legacyId, MediaIdLength) == MediaIdLength) {
      const String id(legacyId);
      if (id.length() == MediaIdLength && available(id)) {
        activate(id);
        Serial.printf("Playback resumed legacy media=%s\n", id.c_str());
      }
    }
    return;
  }
  persistedActive_ = restored;
  hasPersistedActive_ = true;
  if (restored.mode == 3) {
    // The aquarium needs no media, so it resumes even if the library cannot.
    startAquarium();
    restored.mode = restored.playlistId[0] ? 2 : restored.mediaId[0] ? 1 : 0;
  }
  if (!library_.ready) return;
  if (restored.mode == 2 && restored.playlistId[0]) {
    auto* playlist = library_.playlist(String(restored.playlistId));
    if (!playlist || playlist->items.empty()) return;
    size_t idx = std::min<size_t>(restored.playlistIndex, playlist->items.size() - 1);
    bool matched = false;
    if (restored.entryId[0]) {
      for (size_t i = 0; i < playlist->items.size(); ++i) {
        if (playlist->items[i].id == restored.entryId) { idx = i; matched = true; break; }
      }
    }
    if (!matched && restored.mediaId[0]) {
      for (size_t i = 0; i < playlist->items.size(); ++i) {
        if (playlist->items[i].mediaId == restored.mediaId) { idx = i; break; }
      }
    }
    if (!available(playlist->items[idx].mediaId)) {
      const auto usable = std::find_if(playlist->items.begin(), playlist->items.end(),
                                      [&](const Entry& entry) { return available(entry.mediaId); });
      if (usable == playlist->items.end()) return;
      idx = usable - playlist->items.begin();
    }
    playlistId_ = playlist->id;
    makeOrder(idx);
    entryId_ = playlist->items[idx].id;
    activate(playlist->items[idx].mediaId);
    playing_ = true;
    Serial.printf("Playback resumed playlist=%s item=%s\n", playlist->id.c_str(), mediaId_.c_str());
    return;
  }
  if (restored.mode == 1 && restored.mediaId[0]) {
    const String id(restored.mediaId);
    if (available(id)) {
      activate(id);
      playing_ = true;
      Serial.printf("Playback resumed media=%s\n", id.c_str());
    }
  }
}

void Playback::activity() {
  if (loopTask_ && loopTask_ != xTaskGetCurrentTaskHandle()) xTaskNotifyGive(loopTask_);
}

void Playback::persistLater() {
  settingsPending_ = true;
  saveAt_ = clockMs() + 1500;
}

void Playback::setDisplay(bool enabled) {
  if (on_ != enabled) {
    on_ = enabled;
    dirty_ = true;
    lastTick_ = clockMs();
    resetFps();
  }
  activity();
}
void Playback::setBrightness(int brightness) {
  if (settings_.brightness != brightness) {
    settings_.brightness = brightness;
    persistLater();
  }
}
void Playback::setFps(int fps) {
  if (settings_.fps != fps) {
    settings_.fps = fps;
    nextDrawUs_ = 0;
    resetFps();
    persistLater();
  }
}
void Playback::setPattern(const String& pattern) {
  if (pattern_ == pattern) return;
  pattern_ = pattern;
  dirty_ = true;
  lastTick_ = clockMs();
  resetFps();
}
void Playback::reset() {
  setDisplay(true);
  setBrightness(82);
  setFps(20);
  setPattern("");
}
void Playback::play(bool enabled) {
  if (!aquarium_ && enabled && ended_) {
    if (auto* playlist = library_.playlist(playlistId_)) {
      if (!start(*playlist, order_.empty() ? 0 : order_.front())) clear();
    }
  }
  if (!aquarium_ && enabled && videoFailed_) {
    invalidateReader();
    dirty_ = true;
  }
  if (playing_ != enabled) {
    playing_ = enabled;
    lastTick_ = clockMs();
    resetFps();
  }
}

void Playback::waitPrefetch() {
  completePrefetch(portMAX_DELAY);
}

bool Playback::completePrefetch(TickType_t wait) {
  if (prefetchInFlight_ && prefetchDoneSem_) {
    if (xSemaphoreTake(prefetchDoneSem_, wait) != pdTRUE) return false;
    prefetchInFlight_ = false;
    prefetchReadyValid_ = prefetchOk_;
    prefetchReadyIdx_ = prefetchTargetIdx_;
    prefetchReadySlot_ = prefetchSlot_;
    prefetchReadyBytes_ = prefetchBytes_;
  }
  return true;
}

void Playback::invalidateReader() {
  waitPrefetch();
  prefetchReadyValid_ = false;
  prefetchReadyBytes_ = 0;
  reader_.close();
  openedKey_ = "";
  videoFailed_ = false;
  failedDecodes_ = 0;
  frameCount_ = 0;
  lastRenderedFrame_ = -1;
}

void Playback::markVideoFailed() {
  invalidateReader();
  videoFailed_ = true;
  resetFps();
  screen_.fillRect(0, 0, FrameSize, FrameSize, TFT_BLACK);
}

void Playback::activate(const String& id) {
  restoreClockPending_ = false;
  invalidateReader();
  mediaId_ = id;
  elapsed_ = 0;
  lastTick_ = clockMs();
  videoCycle_ = 0;
  nextDrawUs_ = 0;
  droppedFrames_ = 0;
  ended_ = false;
  dirty_ = true;
  resetFps();
}

void Playback::clearPlaylist() {
  playlistId_ = entryId_ = "";
  order_.clear();
  orderIndex_ = position_ = 0;
  ended_ = false;
}

void Playback::select(const String& media) {
  stopAquarium();
  selectMedia(media);
}
void Playback::selectMedia(const String& media) {
  clearPlaylist();
  activate(media);
  playing_ = true;
  persistActive();
}
void Playback::clear() { select(""); }

void Playback::stop() {
  clearPlaylist();
  persistActive();
}

void Playback::makeOrder(size_t index) {
  auto* playlist = library_.playlist(playlistId_);
  order_.clear();
  orderIndex_ = 0;
  if (!playlist || playlist->items.empty()) return;
  for (size_t i = 0; i < playlist->items.size(); ++i) order_.push_back(i);
  if (playlist->shuffle) {
    std::swap(order_[0], order_[index]);
    for (size_t i = order_.size() - 1; i > 1; --i) std::swap(order_[i], order_[1 + esp_random() % i]);
  } else {
    orderIndex_ = index;
  }
  position_ = index;
}

bool Playback::start(const Playlist& playlist, size_t index) {
  if (index >= playlist.items.size()) return false;
  stopAquarium();
  playlistId_ = playlist.id;
  makeOrder(index);
  entryId_ = playlist.items[index].id;
  activate(playlist.items[index].mediaId);
  playing_ = true;
  persistActive();
  return true;
}

int Playback::nextIndex() const {
  auto* playlist = library_.playlist(playlistId_);
  if (!playlist || order_.empty() || ended_) return -1;
  if (orderIndex_ + 1 < order_.size()) return order_[orderIndex_ + 1];
  return playlist->loop ? int(order_.front()) : -1;
}

void Playback::next(bool previous, bool persist) {
  auto* playlist = library_.playlist(playlistId_);
  if (!playlist || order_.empty()) return;
  if (persist) stopAquarium();  // Only a user request asks to persist.
  if (previous) {
    if (orderIndex_) --orderIndex_;
    else if (playlist->loop) orderIndex_ = order_.size() - 1;
  } else {
    if (nextIndex() < 0) {
      ended_ = true;
      play(false);
      return;
    }
    orderIndex_ = (orderIndex_ + 1) % order_.size();
  }
  position_ = order_[orderIndex_];
  const auto& entry = playlist->items[position_];
  entryId_ = entry.id;
  activate(entry.mediaId);
  if (persist) persistActive();
}

void Playback::prepareFileChange(const String& id) {
  if (id.length() && mediaId_ == id) invalidateReader();
}

void Playback::mediaReplaced(const String& id) {
  if (id.length() && mediaId_ == id) activate(id);
}

void Playback::catalogChanged() {
  auto* playlist = library_.playlist(playlistId_);
  if (!playlist) {
    if (playlistId_.length() || (mediaId_.length() && !library_.media(mediaId_))) selectMedia("");
    return;
  }
  if (playlist->items.empty()) {
    selectMedia("");
    return;
  }
  for (size_t i = 0; i < playlist->items.size(); ++i) {
    const auto& entry = playlist->items[i];
    if (entry.id != entryId_) continue;
    makeOrder(i);
    if (mediaId_ != entry.mediaId) activate(entry.mediaId);
    persistActive();
    return;
  }
  makeOrder(std::min(position_, playlist->items.size() - 1));
  const auto& entry = playlist->items[position_];
  entryId_ = entry.id;
  activate(entry.mediaId);
  persistActive();
}

bool Playback::startAquarium() {
  if (aquarium_) return true;
  if (!stripDma_[0] || !stripDma_[1]) return false;
  void* memory = heap_caps_malloc(sizeof(Aquarium), MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
  if (!memory) memory = heap_caps_malloc(sizeof(Aquarium), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (!memory) return false;
  invalidateReader();  // Stops prefetch and closes the video file.
  aquarium_ = new (memory) Aquarium();
  playing_ = true;
  dirty_ = true;
  nextDrawUs_ = 0;
  droppedFrames_ = 0;
  lastTick_ = clockMs();
  resetFps();
  return true;
}

void Playback::stopAquarium() {
  if (!aquarium_) return;
  // Every frame ends with waitDMA() under the playback mutex, so nothing still reads the strips.
  aquarium_->~Aquarium();
  heap_caps_free(aquarium_);
  aquarium_ = nullptr;
  dirty_ = true;
  nextDrawUs_ = 0;
  resetFps();
}

bool Playback::setAquarium(bool enabled) {
  if (enabled == (aquarium_ != nullptr)) return true;
  if (enabled) {
    if (!startAquarium()) return false;
  } else {
    stopAquarium();
    activate(mediaId_);
    playing_ = true;
  }
  persistActive();
  return true;
}

void Playback::countFrame(uint64_t finishedMs) {
  if (!fpsWindow_) {
    fpsWindow_ = finishedMs;
    return;
  }
  ++framesMeasured_;
  if (finishedMs - fpsWindow_ >= 1000) {
    actualFps_ = 1000.0 * framesMeasured_ / (finishedMs - fpsWindow_);
    framesMeasured_ = 0;
    fpsWindow_ = finishedMs;
  }
}

void Playback::animate() {
  const uint64_t nowUs = static_cast<uint64_t>(esp_timer_get_time());
  const uint64_t periodUs = 1000000ULL / std::max<uint8_t>(1, settings_.fps);
  if (!dirty_ && (!playing_ || nowUs < nextDrawUs_)) return;
  // A full redraw (start, STATUS, LCD wake) restarts the pacing phase instead of counting drops.
  uint64_t target = nowUs + periodUs;
  if (!dirty_ && nextDrawUs_) {
    const uint64_t missed = (nowUs - nextDrawUs_) / periodUs;
    droppedFrames_ += missed;
    target = nextDrawUs_ + (missed + 1) * periodUs;
  }
  trace(TraceTask::Loop, TracePhase::Decode);
  aquarium_->update(aquariumMs_);
#if HOLOCUBE_PERF_LOG
  const int64_t updated = esp_timer_get_time();
  int64_t waited = 0;
  const auto waitDma = [&] {
    const int64_t from = esp_timer_get_time();
    screen_.waitDMA();
    waited += esp_timer_get_time() - from;
  };
#else
  const auto waitDma = [&] { screen_.waitDMA(); };
#endif
  // Every moving frame touches all strips (surface, weeds, bubbles, fish), so all are sent.
  screen_.startWrite();
  for (int strip = 0; strip < Aquarium::Strips && !thermalShutdownRequested(); ++strip) {
    // The other buffer may still be on the wire; this one finished before the previous push.
    uint16_t* pixels = stripDma_[stripActive_];
    aquarium_->render(strip, pixels);
    trace(TraceTask::Loop, TracePhase::DmaWait);
    waitDma();
    trace(TraceTask::Loop, TracePhase::Decode);
    screen_.pushImageDMA(0, strip * Aquarium::StripRows, Aquarium::Size, Aquarium::StripRows,
                         reinterpret_cast<const lgfx::swap565_t*>(pixels));
    stripActive_ ^= 1;
  }
  trace(TraceTask::Loop, TracePhase::DmaWait);
  waitDma();
  screen_.endWrite();
  nextDrawUs_ = target;
  dirty_ = false;
  if (playing_) countFrame(clockMs());
#if HOLOCUBE_PERF_LOG
  const int64_t end = esp_timer_get_time();
  if (playing_) {
    perf_.waitUs += waited;
    perfRecord(updated - static_cast<int64_t>(nowUs), end - updated, end);
  }
#endif
}

void Playback::resetFps() {
  fpsWindow_ = framesMeasured_ = 0;
  actualFps_ = 0;
#if HOLOCUBE_PERF_LOG
  perf_ = PerfWindow();
#endif
}

#if HOLOCUBE_PERF_LOG
void Playback::perfRecord(int64_t readUs, int64_t drawUs, int64_t nowUs) {
  if (!perf_.startUs) perf_.startUs = nowUs;
  if (perf_.lastShowUs) {
    const uint64_t interval = nowUs - perf_.lastShowUs;
    perf_.intervalUs += interval;
    ++perf_.totalIntervals;
    perf_.maxIntervalUs = std::max<uint64_t>(perf_.maxIntervalUs, interval);
    if (perf_.intervalCount < PerfWindow::MaxIntervals) {
      perf_.intervals[perf_.intervalCount++] = std::min<uint64_t>(interval, UINT32_MAX);
    }
  }
  perf_.lastShowUs = nowUs;
  ++perf_.shown;
  perf_.readUs += readUs;
  perf_.drawUs += drawUs;
  perf_.maxDrawUs = std::max<uint64_t>(perf_.maxDrawUs, drawUs);
  const uint64_t span = nowUs - perf_.startUs;
  if (span < 5000000) return;
  const double n = perf_.shown ? perf_.shown : 1;
  const double intervals = perf_.totalIntervals ? perf_.totalIntervals : 1;
  const auto* media = library_.media(mediaId_);
  const size_t count = perf_.intervalCount;
  std::sort(perf_.intervals, perf_.intervals + count);
  const double p50 = count ? perf_.intervals[(50 * count + 99) / 100 - 1] / 1000.0 : 0;
  const double p95 = count ? perf_.intervals[(95 * count + 99) / 100 - 1] / 1000.0 : 0;
  if (aquarium_) {
    const double p99 = count ? perf_.intervals[(99 * count + 99) / 100 - 1] / 1000.0 : 0;
    Serial.printf("PERF aquarium tgt=%dfps interval_fps=%.2f shown=%u dropped=%llu interval_ms n=%u p50=%.1f "
                  "p95=%.1f p99=%.1f max=%.1f update_ms=%.2f render_push_ms mean=%.1f max=%.1f dma_wait_ms=%.1f "
                  "frame_wall=%.0f%% strokes=%u sram_free=%u psram_free=%u\n",
                  settings_.fps, perf_.intervalUs ? perf_.totalIntervals * 1e6 / perf_.intervalUs : 0, perf_.shown,
                  static_cast<unsigned long long>(droppedFrames_), unsigned(count), p50, p95, p99,
                  perf_.maxIntervalUs / 1000.0, perf_.readUs / (1000.0 * n), perf_.drawUs / (1000.0 * n),
                  perf_.maxDrawUs / 1000.0, perf_.waitUs / (1000.0 * n),
                  100.0 * (perf_.readUs + perf_.drawUs) / span,
                  unsigned(aquarium_->sceneryCount() + aquarium_->movingCount()),
                  unsigned(heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT)),
                  unsigned(heap_caps_get_free_size(MALLOC_CAP_SPIRAM)));
    perf_ = PerfWindow();
    perf_.startUs = perf_.lastShowUs = nowUs;
    return;
  }
  Serial.printf("PERF src=%dfps tgt=%dfps interval_fps=%.2f shown=%u skipped_scanned=%u interval_ms "
                "n=%u mean=%.1f p50=%.1f p95=%.1f max=%.1f read_selected_ms=%.2f "
                "decode_push_ms mean=%.1f max=%.1f selected_read_draw_wall=%.0f%%\n",
                media ? media->fps : 0, settings_.fps, perf_.intervalUs ? perf_.totalIntervals * 1e6 / perf_.intervalUs : 0,
                perf_.shown, perf_.skippedScanned, unsigned(count),
                perf_.intervalUs / (1000.0 * intervals), p50, p95, perf_.maxIntervalUs / 1000.0,
                perf_.readUs / (1000.0 * n), perf_.drawUs / (1000.0 * n), perf_.maxDrawUs / 1000.0,
                100.0 * (perf_.readUs + perf_.drawUs) / span);
  perf_ = PerfWindow();
  perf_.startUs = nowUs;
  perf_.lastShowUs = nowUs;
}
#endif

bool Playback::thermalStopStep() {
  std::unique_lock<std::mutex> lock(mutex, std::try_to_lock);
  if (!lock.owns_lock()) return false;
  if (screenReady_) {
    if (screen_.dmaBusy()) return false;
    screen_.sleepPanel();
    screenReady_ = awake_ = false;
  }
  if (prefetchTask_ && !prefetchStopped_.load()) {
    xSemaphoreGive(prefetchReqSem_);
    return false;
  }
  return true;
}

#ifndef HOLOCUBE_N16R8
bool Playback::serviceStatus(bool held, bool& restoreFrame) {
  if (statusPhase_ == StatusPhase::Idle) {
    if (!held || !screenReady_) return false;
    statusPhase_ = StatusPhase::Drain;
  }

  const uint64_t now = clockMs();
  lastTick_ = now;
  if (statusPhase_ == StatusPhase::Waking) {
    if (now < statusWakeAt_) return true;
    awake_ = true;
    appliedBrightness_ = -1;
  }
  if (thermalShutdownRequested()) return true;

  if (!held) {
    restoreFrame = statusPhase_ == StatusPhase::Visible;
    if (restoreFrame) {
      screen_.setBrightness(0);
      statusDisplay_.close(screen_);
      dirty_ = true;
      nextDrawUs_ = 0;
      appliedBrightness_ = -1;
      resetFps();
      if (on_ && videoFailed_ && !pattern_.length()) screen_.fillScreen(TFT_BLACK);
    }
    statusPhase_ = StatusPhase::Idle;
    return false;
  }

  if (statusPhase_ == StatusPhase::Visible) {
    statusDisplay_.update(screen_, now, library_);
    return true;
  }
  if (screen_.dmaBusy() || !completePrefetch(0)) return true;
  if (!awake_) {
    if (screen_.beginStatusWake()) {
      statusWakeAt_ = clockMs() + PanelSleepSettleMs;
      statusPhase_ = StatusPhase::Waking;
    }
    return true;
  }
  screen_.setBrightness(0);
  statusDisplay_.open(screen_, actualFps_);
  statusPhase_ = StatusPhase::Visible;
  statusDisplay_.update(screen_, now, library_);
  if (!thermalShutdownRequested()) {
    const int brightness = settings_.brightness ? settings_.brightness : 40;
    screen_.setBrightness((brightness * 255 + 50) / 100);
  }
  return true;
}
#endif

uint32_t Playback::untilNextWork(bool videoPlaying) const {
  uint64_t wait = kPollMs;
  if (videoPlaying) {
    const uint64_t nowUs = static_cast<uint64_t>(esp_timer_get_time());
    wait = std::min<uint64_t>(wait, nextDrawUs_ > nowUs ? (nextDrawUs_ - nowUs) / 1000 : 0);
  }
  const auto* playlist = library_.playlist(playlistId_);
  const auto* media = library_.media(mediaId_);
  if (playing_ && !pattern_.length() && !aquarium_ && playlist && media && !media->video()) {
    const uint64_t duration = playlist->imageSeconds * 1000;
    wait = std::min<uint64_t>(wait, duration > elapsed_ ? duration - elapsed_ : 0);
  }
  // Always yield at least one RTOS tick, including when decoding is behind.
  return static_cast<uint32_t>(std::max<uint64_t>(1, wait));
}

bool Playback::tick() {
  idleMs_ = kPollMs;
  if (thermalShutdownRequested()) return false;
  trace(TraceTask::Loop, TracePhase::LoopMutex);
#ifndef HOLOCUBE_N16R8
  const auto touchNow = millis();
  const auto action = touch_.poll(touchNow);
  touchLed_.update(touchNow, action, touch_);
  const bool statusHeld = touch_.showingStatus();
  std::unique_lock<std::mutex> lock(mutex, std::defer_lock);
  if (action == TouchStrip::Action::None && (statusHeld || statusPhase_ != StatusPhase::Idle)) {
    if (!lock.try_lock()) return false;
  } else {
    lock.lock();
  }
  bool restoreFrame = false;
  const bool statusOwnsLcd = statusPhase_ != StatusPhase::Idle;
#else
  std::lock_guard<std::mutex> lock(mutex);
  constexpr bool statusOwnsLcd = false;
#endif
  if (thermalShutdownRequested()) return false;
  if (screenReady_) {
    trace(TraceTask::Loop, TracePhase::SerialDiagnostic);
    const auto mode = diagnostic_.tick(awake_, statusOwnsLcd);
    if (mode == LcdDiagnostic::State::Active) {
      lastTick_ = clockMs();
      idleMs_ = 1;
      return true;
    }
    if (mode == LcdDiagnostic::State::Released) {
      awake_ = true;
      dirty_ = true;
      appliedBrightness_ = -1;
      activity();
      resetFps();
      lastTick_ = clockMs();
    }
  }
  if (thermalShutdownRequested()) return false;
#ifndef HOLOCUBE_N16R8
  switch (action) {
    case TouchStrip::Action::Brightness:
      if (touchLed_.active()) break;
      setBrightness(std::max(0, std::min(100, settings_.brightness + touch_.brightnessDelta())));
      break;
    case TouchStrip::Action::Aquarium: setAquarium(!aquarium_); break;
    case TouchStrip::Action::ToggleAp:
      overlayUntil_ = 0;
      if (network_) network_->requestApToggle();
      break;
    case TouchStrip::Action::SingleTap:
    case TouchStrip::Action::TripleTap:
    case TouchStrip::Action::None: break;
  }
  if (!touchLed_.active() && touch_.sliding() && settingsPending_) persistLater();
  if (network_ && network_->takeTouchApReady()) {
    apNotice_ = true;
    overlayUntil_ = clockMs() + 2000;
    overlayPercent_ = -1;
  }
  if (!on_ || statusHeld) {
    overlayUntil_ = 0;
    overlayPercent_ = -1;
  }
  if (serviceStatus(statusHeld, restoreFrame)) return false;
#endif
  trace(TraceTask::Loop, TracePhase::DisplayWork);
  const uint64_t now = clockMs();
  if (restoreClockPending_) {
    restoreClockPending_ = false;
    lastTick_ = now;
  }
  if (playing_ && on_ && !pattern_.length()) {
    const uint64_t delta = now >= lastTick_ ? now - lastTick_ : 0;
    elapsed_ += delta;
    if (aquarium_) aquariumMs_ += delta;
  }
  lastTick_ = now;

  if (settingsPending_ && now >= saveAt_ && !thermalShutdownRequested()) {
    settingsPending_ = false;
    if (prefsReady_ && prefs_.putBytes("settings", &settings_, sizeof(settings_)) != sizeof(settings_)) {
      Serial.println("Display preferences write failed");
    }
  }
  if (!screenReady_) return false;
  if (!on_) {
    if (awake_) {
      screen_.sleepPanel();
      invalidateReader();
      awake_ = false;
    }
    return false;
  }
  if (!awake_) {
    screen_.wakePanel();
    awake_ = true;
    appliedBrightness_ = -1;
  }
  if (playing_ && !pattern_.length() && !aquarium_) {
    auto* playlist = library_.playlist(playlistId_);
    auto* media = library_.media(mediaId_);
    if (playlist && media) {
      const uint32_t duration = media->video() ? media->durationMs : playlist->imageSeconds * 1000;
      if (duration && elapsed_ >= duration) next();
    }
  }
  if (thermalShutdownRequested()) return false;
  int backlight = settings_.brightness;
#ifndef HOLOCUBE_N16R8
  if (!touchLed_.active() && touch_.sliding()) {
    if (apNotice_) overlayPercent_ = -1;
    apNotice_ = false;
    overlayUntil_ = now + 650;
  }
  const bool showOverlay = now < overlayUntil_;
  if (!showOverlay && overlayPercent_ >= 0) {
    // Restore the underlying image even when paused or displaying a still.
    overlayPercent_ = -1;
    dirty_ = true;
    nextDrawUs_ = 0;
    if (videoFailed_ && !pattern_.length() && !aquarium_) screen_.fillScreen(TFT_BLACK);
  }
  const bool redraw = dirty_;
  const auto previousDeadline = nextDrawUs_;
#endif
  const bool videoPlaying = render();
#ifndef HOLOCUBE_N16R8
  if (thermalShutdownRequested()) return false;
  if (showOverlay) {
    if (redraw || previousDeadline != nextDrawUs_ || overlayPercent_ != settings_.brightness) {
      StatusDisplay::drawOverlay(screen_, settings_.brightness, apNotice_);
      overlayPercent_ = settings_.brightness;
    }
    // Keep even 0% readable briefly without changing the saved setting.
    backlight = std::max(5, backlight);
  }
  if (restoreFrame) lastTick_ = clockMs();
#endif
  if (appliedBrightness_ != backlight) {
    screen_.setBrightness((backlight * 255 + 50) / 100);
    appliedBrightness_ = backlight;
  }
  const bool active = videoPlaying || (playing_ && !pattern_.length() && playlistId_.length());
  if (active) idleMs_ = untilNextWork(videoPlaying);
  return active;
}

int Playback::jpegDrawPingPong(JPEGDRAW* pDraw) {
  return activeInstance_ ? activeInstance_->handleJpegDraw(pDraw) : 0;
}

int Playback::handleJpegDraw(JPEGDRAW* pDraw) {
  if (!stripDma_[0] || !stripDma_[1]) return 0;
  if (pDraw->y >= FrameSize || pDraw->x >= FrameSize) return 1;
  const int w = std::min<int>(pDraw->iWidthUsed, FrameSize - pDraw->x);
  const int h = std::min<int>(pDraw->iHeight, FrameSize - pDraw->y);
  uint16_t* dstStrip = stripDma_[stripActive_];
  const uint16_t* src = pDraw->pPixels;

  if (pDraw->x == 0 && w == FrameSize && pDraw->iWidth == FrameSize) {
    const size_t n = static_cast<size_t>(FrameSize) * h;
    for (size_t i = 0; i < n; ++i) {
      const uint16_t px = src[i];
      // Suppress sub-5-bit pure-green/dark-red RGB565 quantization traps on dark transitions.
      dstStrip[i] = ((px & 0x9FFFU) == 0 || px == 0x0008U) ? 0U : px;
    }
  } else {
    for (int row = 0; row < h; ++row) {
      uint16_t* drow = dstStrip + static_cast<size_t>(row) * FrameSize + pDraw->x;
      const uint16_t* srow = src + static_cast<size_t>(row) * pDraw->iWidth;
      for (int col = 0; col < w; ++col) {
        const uint16_t px = srow[col];
        drow[col] = ((px & 0x9FFFU) == 0 || px == 0x0008U) ? 0U : px;
      }
    }
  }

  if (pDraw->x + pDraw->iWidthUsed >= drawLimitX_) {
    trace(TraceTask::Loop, TracePhase::DmaWait);
    screen_.waitDMA();
    trace(TraceTask::Loop, TracePhase::Decode);
    screen_.pushImageDMA(0, pDraw->y, FrameSize, h,
                         reinterpret_cast<const lgfx::swap565_t*>(dstStrip));
    stripActive_ ^= 1;
  }
  return 1;
}

void Playback::prefetchTaskEntry(void* arg) {
  static_cast<Playback*>(arg)->prefetchLoop();
}

void Playback::prefetchLoop() {
  while (true) {
    trace(TraceTask::Prefetch, TracePhase::PrefetchIdle);
    if (xSemaphoreTake(prefetchReqSem_, portMAX_DELAY) == pdTRUE) {
      trace(TraceTask::Prefetch, TracePhase::PrefetchRead);
      size_t bytes = 0;
      const bool ok = !thermalShutdownRequested() && loadFrameDirect(prefetchTargetIdx_, prefetchSlot_, bytes);
      prefetchBytes_ = bytes;
      prefetchOk_ = ok;
      xSemaphoreGive(prefetchDoneSem_);
      if (thermalShutdownRequested()) {
        prefetchStopped_.store(true);
        vTaskDelete(nullptr);
        return;
      }
    }
  }
}

void Playback::startPrefetch(uint32_t frameIdx, uint8_t slot) {
  if (thermalShutdownRequested() || !prefetchTask_ || !prefetchReqSem_ || !prefetchDoneSem_ || prefetchInFlight_ ||
      frameCount_ == 0 || !jpeg_[slot]) {
    return;
  }
  prefetchTargetIdx_ = frameIdx % frameCount_;
  prefetchSlot_ = slot;
  prefetchBytes_ = 0;
  prefetchOk_ = false;
  prefetchInFlight_ = true;
  xSemaphoreGive(prefetchReqSem_);
}

bool Playback::indexVideoFrames(const Media& media) {
  frameCount_ = 0;
  // SOI, minimum SOF0, minimum SOS and EOI occupy at least 24 bytes.
  constexpr uint32_t minJpegBytes = 24;
  if (media.frames == 0 || media.frames > reader_.size() / minJpegBytes) return false;
  if (media.frames > frameCapacity_) {
    auto next = std::unique_ptr<FrameEntry[]>(new (std::nothrow) FrameEntry[media.frames]);
    if (!next) return false;
    frames_ = std::move(next);
    frameCapacity_ = media.frames;
  }
  while (reader_.position() < reader_.size()) {
    const uint32_t offset = reader_.position();
    size_t bytes = 0;
    int width = 0, height = 0;
    if (frameCount_ == media.frames || !reader_.jpeg(nullptr, bytes, width, height) ||
        bytes == 0 || bytes > MaxJpegBytes || width != FrameSize || height != FrameSize) {
      frameCount_ = 0;
      return false;
    }
    frames_[frameCount_++] = {offset, static_cast<uint32_t>(bytes)};
    if ((frameCount_ & 15U) == 0) delay(1);
  }
  return frameCount_ == media.frames;
}

bool Playback::loadFrameDirect(uint32_t frameIdx, uint8_t slot, size_t& bytes) {
  if (frameCount_ == 0 || !jpeg_[slot]) return false;
  const FrameEntry& entry = frames_[frameIdx % frameCount_];
  if (entry.size == 0 || entry.size > MaxJpegBytes) return false;
  if (!reader_.readAt(entry.offset, jpeg_[slot], entry.size)) return false;
  bytes = entry.size;
  return true;
}

bool Playback::decodeJpegPingPong(uint8_t slot, size_t bytes, bool& usedJpegDec) {
  usedJpegDec = false;
  if (!jpeg_[slot] || !bytes) return false;
  if (jpegDec_ && stripDma_[0] && stripDma_[1] &&
      jpegDec_->openRAM(jpeg_[slot], static_cast<int>(bytes), jpegDrawPingPong)) {
    const int decW = jpegDec_->getWidth();
    if (decW == FrameSize && jpegDec_->getHeight() == FrameSize) {
      drawLimitX_ = decW;
      stripActive_ = 0;
      activeInstance_ = this;
      jpegDec_->setPixelType(RGB565_BIG_ENDIAN);
      jpegDec_->setMaxOutputSize(8);
      screen_.startWrite();
      const int ok = jpegDec_->decode(0, 0, 0);
      trace(TraceTask::Loop, TracePhase::DmaWait);
      screen_.waitDMA();
      screen_.endWrite();
      activeInstance_ = nullptr;
      jpegDec_->close();
      if (ok) {
        usedJpegDec = true;
        return true;
      }
    } else {
      jpegDec_->close();
    }
  }
  return screen_.drawJpg(jpeg_[slot], bytes, 0, 0, FrameSize, FrameSize);
}

uint32_t Playback::predictNextFrame(const Media& media, uint64_t cycle, uint32_t currentIdx, uint64_t dtMs) const {
  if (frameCount_ <= 1 || !media.durationMs) return 0;
  const uint32_t frameCount = static_cast<uint32_t>(frameCount_);
  const uint64_t nextElapsed = elapsed_ + dtMs;
  const uint64_t duration = media.durationMs;
  const uint64_t nextTs = playlistId_.length() || !duration ? nextElapsed : (nextElapsed % duration);
  uint32_t nextIdx = static_cast<uint32_t>(std::min<uint64_t>(frameCount - 1, nextTs * media.fps / 1000));
  if (nextIdx == currentIdx && cycle == (playlistId_.length() ? 0 : nextElapsed / duration)) {
    nextIdx = (currentIdx + 1) % frameCount;
  }
  return nextIdx;
}

bool Playback::render() {
  if (pattern_.length()) {
    if (dirty_) {
      invalidateReader();
      screen_.fillRect(0, 0, FrameSize, FrameSize, TFT_BLACK);
      drawPattern();
    }
  } else if (aquarium_) {
    animate();
    return playing_;
  } else if (auto* media = library_.media(mediaId_)) {
    if (media->video()) {
      if (!videoFailed_ && (playing_ || dirty_)) {
        video(*media, clockMs());
        return playing_ && !videoFailed_;
      }
    } else if (dirty_) {
      invalidateReader();
      const String path = media->path();
      auto file = library_.fs.open(path);
      if (file) {
        if (media->mime == PngMime) {
          screen_.fillRect(0, 0, FrameSize, FrameSize, TFT_BLACK);
          screen_.drawPng(&file, 0, 0, FrameSize, FrameSize);
          lastDecoder_ = DecoderKind::Png;
        } else {
          const size_t fileSize = file.size();
          bool drawn = false;
          if (jpeg_[0] && fileSize > 0 && fileSize <= MaxJpegBytes && file.read(jpeg_[0], fileSize) == fileSize) {
            bool usedJpegDec = false;
            drawn = decodeJpegPingPong(0, fileSize, usedJpegDec);
            lastDecoder_ = usedJpegDec ? DecoderKind::JpegDecSimd : DecoderKind::TJpgDFallback;
          } else {
            file.seek(0);
            screen_.fillRect(0, 0, FrameSize, FrameSize, TFT_BLACK);
            drawn = screen_.drawJpg(&file, 0, 0, FrameSize, FrameSize);
            lastDecoder_ = DecoderKind::TJpgDFallback;
          }
          if (!drawn) screen_.fillRect(0, 0, FrameSize, FrameSize, TFT_BLACK);
        }
      } else {
        screen_.fillRect(0, 0, FrameSize, FrameSize, TFT_BLACK);
      }
    }
  } else if (dirty_) {
    invalidateReader();
    screen_.fillRect(0, 0, FrameSize, FrameSize, TFT_BLACK);
    drawDefault();
  }
  dirty_ = false;
  return false;
}

void Playback::video(const Media& media, uint64_t now) {
  if (!jpeg_[0] || !media.frames) {
    markVideoFailed();
    dirty_ = false;
    return;
  }
  if (openedKey_ != media.key) {
    invalidateReader();
    trace(TraceTask::Loop, TracePhase::Index);
    if (!reader_.open(library_.fs, media.path().c_str()) || !indexVideoFrames(media)) {
      markVideoFailed();
      dirty_ = false;
      return;
    }
    openedKey_ = media.key;
    videoCycle_ = 0;
    lastRenderedFrame_ = -1;
    activeSlot_ = 0;
    nextDrawUs_ = 0;
  }
  if (frameCount_ == 0) return;

  const uint32_t frameCount = static_cast<uint32_t>(frameCount_);
  const uint32_t duration = media.durationMs;
  const uint64_t cycle = playlistId_.length() || !duration ? 0 : elapsed_ / duration;
  const uint64_t timestamp = playlistId_.length() || !duration ? elapsed_ : elapsed_ % duration;
  const uint32_t desired = static_cast<uint32_t>(std::min<uint64_t>(frameCount - 1, timestamp * media.fps / 1000));
  const uint64_t nowUs = static_cast<uint64_t>(esp_timer_get_time());
  const uint64_t periodUs = 1000000ULL / std::max<uint8_t>(1, settings_.fps);

  if (!dirty_ && nowUs < nextDrawUs_) {
    if (fpsWindow_ && now - fpsWindow_ > 2500) resetFps();
    return;
  }

  if (!dirty_ && cycle == videoCycle_ && lastRenderedFrame_ >= 0 && static_cast<int32_t>(desired) == lastRenderedFrame_) {
    // The pacer fired before the media timeline advanced. Retry when it does: waiting a whole
    // period here turns a sub-millisecond phase error into repeated frame holds and drops.
    uint64_t changeAt = (uint64_t(desired + 1) * 1000 + media.fps - 1) / media.fps;
    if (!playlistId_.length() && duration && (desired + 1 >= frameCount || changeAt > duration)) changeAt = duration;
    nextDrawUs_ = nowUs + (changeAt > timestamp ? (changeAt - timestamp) * 1000 : periodUs);
    if (frameCount_ > 1 && !prefetchInFlight_ && !prefetchReadyValid_) {
      startPrefetch((desired + 1) % frameCount, activeSlot_);
    }
    if (fpsWindow_ && now - fpsWindow_ > 2500) resetFps();
    return;
  }

  if (!dirty_ && lastRenderedFrame_ >= 0) {
    if (cycle == videoCycle_ && static_cast<int32_t>(desired) > lastRenderedFrame_ + 1) {
      droppedFrames_ += static_cast<uint32_t>(static_cast<int32_t>(desired) - lastRenderedFrame_ - 1);
    } else if (cycle > videoCycle_) {
      const uint64_t cycleGap = (cycle - videoCycle_ - 1) * frameCount;
      const uint32_t tailMissed = (frameCount - 1 > static_cast<uint32_t>(lastRenderedFrame_))
                                      ? (frameCount - 1 - static_cast<uint32_t>(lastRenderedFrame_))
                                      : 0;
      droppedFrames_ += cycleGap + tailMissed + desired;
    }
  }

  trace(TraceTask::Loop, TracePhase::AwaitPrefetch);
  waitPrefetch();
  if (thermalShutdownRequested()) return;

  uint8_t useSlot = activeSlot_;
  size_t bytes = 0;
  bool loaded = false;
#if HOLOCUBE_PERF_LOG
  const int64_t readStart = esp_timer_get_time();
#endif
  if (prefetchReadyValid_ && prefetchReadyIdx_ == desired && prefetchReadyBytes_ > 0) {
    useSlot = prefetchReadySlot_;
    bytes = prefetchReadyBytes_;
    loaded = true;
    prefetchReadyValid_ = false;
  } else {
    prefetchReadyValid_ = false;
    trace(TraceTask::Loop, TracePhase::ReadFrame);
    loaded = loadFrameDirect(desired, useSlot, bytes);
  }
#if HOLOCUBE_PERF_LOG
  const int64_t readUs = esp_timer_get_time() - readStart;
#endif
  if (!loaded) {
    markVideoFailed();
    dirty_ = false;
    return;
  }

  activeSlot_ = jpeg_[useSlot ^ 1] ? static_cast<uint8_t>(useSlot ^ 1) : 0;
  if (frameCount_ > 1 && prefetchTask_ && playing_) {
    const uint32_t nextIdx = predictNextFrame(media, cycle, desired, periodUs / 1000);
    startPrefetch(nextIdx, activeSlot_);
  }

#if HOLOCUBE_PERF_LOG
  const int64_t drawStart = esp_timer_get_time();
#endif
  if (thermalShutdownRequested()) return;
  bool usedJpegDec = false;
  trace(TraceTask::Loop, TracePhase::Decode);
  const bool rendered = decodeJpegPingPong(useSlot, bytes, usedJpegDec);
  lastDecoder_ = usedJpegDec ? DecoderKind::JpegDecSimd : DecoderKind::TJpgDFallback;
#if HOLOCUBE_PERF_LOG
  const int64_t drawEnd = esp_timer_get_time();
  if (rendered && playing_) perfRecord(readUs, drawEnd - drawStart, drawEnd);
#endif

  if (rendered) {
    failedDecodes_ = 0;
  } else {
    if (playing_) ++droppedFrames_;
    // A bad entropy stream can still pass the structural index scan.
    if (++failedDecodes_ >= MaxConsecutiveDecodeFailures) {
      markVideoFailed();
      dirty_ = false;
      return;
    }
  }

  videoCycle_ = cycle;
  lastRenderedFrame_ = static_cast<int32_t>(desired);
  const uint64_t nextTarget = nextDrawUs_ ? (nextDrawUs_ + periodUs) : (nowUs + periodUs);
  nextDrawUs_ = (nextTarget > nowUs) ? nextTarget : nowUs;
  dirty_ = false;

  if (rendered && playing_) countFrame(clockMs());
}

const char* Playback::activeDecoderLabel() const {
  if (aquarium_) return "Procedural (no decode)";
  if (lastDecoder_ == DecoderKind::Png) return "PNG (pngle)";
  if (!jpegDec_ || lastDecoder_ == DecoderKind::TJpgDFallback) return "TJpgD (fallback)";
  return "JPEGDEC 1.8.5 (SIMD)";
}

const char* Playback::activeDmaPipelineLabel() const {
  if (aquarium_) return "Ping-pong 240x16 (Internal SRAM)";
  if (stripDma_[0] && stripDma_[1] && lastDecoder_ == DecoderKind::JpegDecSimd) {
    return "Ping-pong 240x16 (Internal SRAM)";
  }
  return "Direct SPI";
}

void Playback::drawPattern() {
  uint16_t color = TFT_BLACK;
  if (pattern_ == "red") color = TFT_RED;
  else if (pattern_ == "green") color = TFT_GREEN;
  else if (pattern_ == "blue") color = TFT_BLUE;
  else if (pattern_ == "white") color = TFT_WHITE;
  if (pattern_ == "pixel") {
    screen_.drawPixel(FrameSize / 2, FrameSize / 2, TFT_WHITE);
  } else if (pattern_ == "grid") {
    for (int i = 0; i < FrameSize; i += 20) {
      screen_.drawFastVLine(i, 0, FrameSize, TFT_WHITE);
      screen_.drawFastHLine(0, i, FrameSize, TFT_WHITE);
    }
    screen_.drawRect(0, 0, FrameSize, FrameSize, TFT_WHITE);
  } else if (pattern_ == "center") {
    const int c = FrameSize / 2;
    screen_.drawRect(0, 0, FrameSize, FrameSize, TFT_MAGENTA);
    screen_.drawFastVLine(c, 0, FrameSize, TFT_CYAN);
    screen_.drawFastHLine(0, c, FrameSize, TFT_CYAN);
    screen_.drawCircle(c, c, 30, TFT_CYAN);
    screen_.drawCircle(c, c, 75, TFT_CYAN);
    screen_.fillRect(c - 2, c - 2, 4, 4, TFT_WHITE);
  } else if (color != TFT_BLACK) {
    screen_.fillRect(0, 0, FrameSize, FrameSize, color);
  }
}

void Playback::drawDefault() {
  const int x = FrameSize / 2, y = FrameSize / 2;
  screen_.drawEllipse(x, y, 65, 28, TFT_CYAN);
  screen_.drawEllipse(x, y, 28, 65, TFT_BLUE);
  screen_.fillCircle(x, y, 11, TFT_CYAN);
  screen_.fillCircle(x + 65, y, 3, TFT_WHITE);
}

#ifdef HOLOCUBE_THERMAL_BENCH
void Playback::printThermalPlaybackStatus() {
  std::lock_guard<std::mutex> lock(mutex);
  const auto* media = library_.media(mediaId_);
  const char* kind = pattern_.length() ? "pattern" : aquarium_ ? "aquarium" : !media ? "default"
                     : media->video() ? "video" : "image";
  Serial.printf("THERMAL media=%s playing=%d lcd_awake=%d brightness=%u actual_fps=%.3f spi_reg_hz=%u\n",
                kind, playing_, awake_, settings_.brightness, actualFps_, actualSpiHz());
}
#endif

void Playback::addStatus(cJSON* o) const {
  // The aquarium covers the selection: report it instead of the media waiting underneath.
  const String mediaId = aquarium_ ? String() : mediaId_;
  const String playlistId = aquarium_ ? String() : playlistId_;
  auto* media = library_.media(mediaId);
  auto* playlist = library_.playlist(playlistId);
  cJSON_AddBoolToObject(o, "aquariumAvailable", stripDma_[0] && stripDma_[1]);
  cJSON_AddBoolToObject(o, "displayOn", on_);
  cJSON_AddBoolToObject(o, "playing", playing_);
  cJSON_AddNumberToObject(o, "brightness", settings_.brightness);
  cJSON_AddNumberToObject(o, "targetFps", settings_.fps);
  if (actualFps_ > 0) cJSON_AddNumberToObject(o, "actualFps", actualFps_);
  else cJSON_AddNullToObject(o, "actualFps");
  cJSON_AddNumberToObject(o, "spiClockConfiguredHz", screen_.configuredSpiHz());
  const uint32_t actualSpi = actualSpiHz();
  if (actualSpi > 0) cJSON_AddNumberToObject(o, "spiClockActualHz", actualSpi);
  else cJSON_AddNullToObject(o, "spiClockActualHz");
  cJSON_AddNumberToObject(o, "droppedFrames", droppedFrames_);
  put(o, "jpegDecoder", activeDecoderLabel());
  put(o, "dmaPipeline", activeDmaPipelineLabel());
  cJSON_AddBoolToObject(o, "prefetchActive", prefetchTask_ != nullptr && jpeg_[1] != nullptr);
  const char* mode = "custom";
  for (const auto& preset : FpsPresets) {
    if (settings_.fps == preset.fps) {
      mode = preset.name;
      break;
    }
  }
  put(o, "performanceMode", mode);
  cJSON_AddItemToObject(o, "supportedFpsRange", fpsRange());
  optional(o, "lcdTestPattern", pattern_);
  optional(o, "activeMediaId", mediaId);
  put(o, "activeMediaKind", aquarium_ ? "aquarium" : !media ? "default" : media->video() ? "video" : "image");
  put(o, "media", aquarium_ ? String("Live Aquarium") : media ? media->name : String("Default hologram"));
  optional(o, "customImageUrl", media && !media->video() ? media->url() : String());
  if (media && media->video()) {
    cJSON_AddNumberToObject(o, "activeMediaFps", media->fps);
    cJSON_AddNumberToObject(o, "activeMediaDuration", media->durationMs / 1000.0);
    cJSON_AddNumberToObject(o, "activeMediaFrames", media->frames);
  } else {
    cJSON_AddNullToObject(o, "activeMediaFps");
    cJSON_AddNullToObject(o, "activeMediaDuration");
    cJSON_AddNullToObject(o, "activeMediaFrames");
  }
  if (media) cJSON_AddNumberToObject(o, "activeMediaUpdatedAt", media->updatedAt);
  else cJSON_AddNullToObject(o, "activeMediaUpdatedAt");
  optional(o, "activePlaylistId", playlistId);
  optional(o, "activePlaylistName", playlist ? playlist->name : String());
  cJSON_AddNumberToObject(o, "activePlaylistIndex", playlist ? position_ : 0);
  cJSON_AddNumberToObject(o, "activePlaylistTotal", playlist ? playlist->items.size() : 0);
  cJSON_AddBoolToObject(o, "activePlaylistLoop", !playlist || playlist->loop);
  cJSON_AddBoolToObject(o, "activePlaylistShuffle", playlist && playlist->shuffle);
  cJSON_AddNumberToObject(o, "activePlaylistImageDurationSec", playlist ? playlist->imageSeconds : 5);
  const int next = playlist ? nextIndex() : -1;
  auto* nextMedia = playlist && next >= 0 ? library_.media(playlist->items[next].mediaId) : nullptr;
  optional(o, "nextMediaName", nextMedia ? nextMedia->name : String());
}
}
