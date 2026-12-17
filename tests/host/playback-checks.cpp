#include "Playback.h"
#include "Network.h"
#include "Thermal.h"
#include <WiFi.h>

#include <cassert>
#include <fstream>
#include <iostream>
#include <iterator>
#include <new>
#include <string>

namespace {
bool failIndexAllocation = false;
holo::ThermalSample hostThermalSample{52.5f, 52.1f, true};
unsigned hostThermalReads = 0;
}

void* operator new[](size_t size, const std::nothrow_t&) noexcept {
  if (failIndexAllocation) return nullptr;
  try { return ::operator new[](size); }
  catch (...) { return nullptr; }
}

using namespace holo;
void Network::requestApToggle() { assert(false && "Unexpected AP gesture"); }
LcdDiagnostic::State LcdDiagnostic::tick(bool, bool) { return State::Idle; }
ThermalSample holo::thermalSample() { ++hostThermalReads; return hostThermalSample; }

static int number(Playback& playback, const char* fieldName) {
  Json state(cJSON_CreateObject());
  playback.addStatus(state.get());
  const auto* value = field(state.get(), fieldName);
  assert(cJSON_IsNumber(value));
  return value->valueint;
}

static void step(Playback& playback, unsigned elapsed) {
  delay(elapsed);
  playback.tick();
}

static String activeMedia(Playback& playback) {
  Json state(cJSON_CreateObject());
  playback.addStatus(state.get());
  return stringValue(field(state.get(), "activeMediaId"));
}

static void testStartupMedia(Library& library, const String& videoId) {
  auto stillFile = library.fs.open(StagedMedia, FILE_WRITE);
  const uint8_t fixture[] = {1, 2, 3};
  assert(stillFile.write(fixture, sizeof(fixture)) == sizeof(fixture));
  stillFile.close();
  Media still;
  still.name = "Startup fixture";
  still.mime = PngMime;
  still.width = still.height = FrameSize;
  still.bytes = sizeof(fixture);
  assert(library.install(still, ""));

  auto& savedPlayback = hostNvs["holo-display"];
  const auto* legacyId = reinterpret_cast<const uint8_t*>(videoId.c_str());
  savedPlayback["lastMedia"] = fs::Bytes(legacyId, legacyId + videoId.length());
  savedPlayback.erase("active_pb");
  const auto writesBeforeLegacyBoot = hostNvsWrites;
  Playback active(library);
  active.begin();
  assert(activeMedia(active) == videoId && hostNvsWrites == writesBeforeLegacyBoot);
  active.clear();
  active.tick();
  assert(!activeMedia(active).length());
  const auto writes = hostNvsWrites;
  active.select(videoId);
  active.select(videoId);
  assert(active.tick() && hostNvsWrites == writes + 1);
  const auto firstFrame = lgfx::hostLastJpegHash;
  step(active, 300);

  Playback reboot(library);
  reboot.begin();
  delay(500);  // Web/network setup can take time between begin and the first loop tick.
  assert(reboot.tick() && activeMedia(reboot) == videoId);
  assert(lgfx::hostLastJpegHash == firstFrame && hostNvsWrites == writes + 1);

  Playlist list;
  list.name = "Startup playlist";
  list.imageSeconds = 1;
  list.items = {{"still", still.id}, {"clip", videoId}};
  assert(library.putPlaylist(list));
  assert(reboot.start(list, 0));
  assert(reboot.tick());
  step(reboot, 1000);
  assert(activeMedia(reboot) == videoId && hostNvsWrites == writes + 2);

  Playback imageBoot(library);
  imageBoot.begin();
  const auto imageDraws = lgfx::hostPngDraws;
  assert(imageBoot.tick() && activeMedia(imageBoot) == still.id);
  assert(lgfx::hostPngDraws == imageDraws + 1 && hostNvsWrites == writes + 2);

  assert(library.fs.remove(still.path()));
  Playback skipMissing(library);
  skipMissing.begin();
  assert(skipMissing.tick() && activeMedia(skipMissing) == videoId);
  imageBoot.select(still.id);
  Playback fileMissing(library);
  fileMissing.begin();
  assert(!fileMissing.tick() && !activeMedia(fileMissing).length());
  assert(library.remove(still.id));
  Playback catalogMissing(library);
  catalogMissing.begin();
  assert(!catalogMissing.tick() && !activeMedia(catalogMissing).length());

  catalogMissing.select(videoId);
  catalogMissing.clear();
  Playback cleared(library);
  cleared.begin();
  assert(!cleared.tick() && !activeMedia(cleared).length());
  std::cout << "PASS: legacy and unified media restore, first MJPEG frame, playlist entry without automatic Flash writes, static image, clear and missing media fallback\n";
}

static bool textDrawn(const char* text) {
  return std::find(lgfx::hostDrawnText.begin(), lgfx::hostDrawnText.end(), text) != lgfx::hostDrawnText.end();
}

static void testTemperatureGauge(const Library& library) {
  Screen screen;
  StatusDisplay status;
  const auto sampleBefore = hostThermalSample;
  hostThermalSample.valid = false;
  status.open(screen, 40);
  status.update(screen, 0, library);
  const auto track = lgfx::hostGaugePixels;
  const auto trackAt = [&](int x, int y) { return track[y * lgfx::HostPanelSize + x]; };

  const auto solid = trackAt(120, 41);
  assert(solid && trackAt(74, 87) == solid && trackAt(166, 87) == solid);
  assert(trackAt(120, 39) && trackAt(120, 39) != solid && trackAt(120, 39) == trackAt(120, 43));
  assert(trackAt(120, 38) == 0 && trackAt(120, 44) == 0 && trackAt(120, 133) == 0);
  assert(trackAt(85, 117) == solid && trackAt(155, 117) == solid);
  for (int y = 38; y <= 120; ++y) {
    for (int dx = 1; dx <= 49; ++dx) assert(trackAt(120 - dx, y) == trackAt(120 + dx, y));
  }

  hostThermalSample = {52.5f, 52.1f, true};
  status.update(screen, 1000, library);
  assert(textDrawn("52.5") && lgfx::hostRightTextX == 145 && lgfx::hostRightTextY == 74);
  const auto cool = lgfx::hostGaugePixels;
  hostThermalSample = {75.0f, 73.0f, true};
  status.update(screen, 2000, library);
  assert(textDrawn("75.0") && lgfx::hostRightTextX == 145 && lgfx::hostRightTextY == 74);
  assert(lgfx::hostGaugePixels != cool);
  for (size_t i = 0; i < track.size(); ++i) {
    if (track[i] == solid) assert(lgfx::hostGaugePixels[i] != 0);  // No black gap at the join.
  }

  hostThermalSample = {52.5f, 52.1f, true};
  status.update(screen, 3000, library);
  assert(lgfx::hostGaugePixels == cool);  // Shrinking progress restores the exact track pixels.
  status.close(screen);
  status.open(screen, 40);
  status.update(screen, 4000, library);
  assert(lgfx::hostGaugePixels == cool);  // Incremental rendering matches a fresh draw.
  const auto writes = lgfx::hostGaugeWrites;
  status.update(screen, 5000, library);
  assert(lgfx::hostGaugeWrites == writes);
  hostThermalSample = sampleBefore;
  status.close(screen);
  std::cout << "PASS: symmetric rounded gauge, anti-aliased edges, continuous color join, stable text and incremental redraw\n";
}

static void holdStatus(Playback& playback, bool pressed) {
  hostStatusPressed = pressed;
  step(playback, 10);
  step(playback, pressed ? 250 : 40);
}

static void testSystemStatus(Library& library, const String& mediaId) {
  TouchStrip rollover;
  rollover.begin();
  auto held = [&](uint32_t now) {
    assert(rollover.poll(now) == TouchStrip::Action::None);
    return rollover.showingStatus();
  };
  for (int i = 1; i <= 16; ++i) assert(!held(millis() + i * 10));
  hostTouchIdle = 10100;  // Between the 0.75% release and 1.5% press thresholds.
  assert(!held(UINT32_MAX - 100));
  assert(!held(UINT32_MAX - 40));
  hostStatusPressed = true;
  assert(!held(UINT32_MAX - 10));
  assert(!held(229));
  assert(held(239));
  hostStatusPressed = false;
  assert(held(1000) && held(1100));
  hostTouchIdle = 0;
  assert(held(1110) && held(1140));
  assert(!held(1150));
  hostTouchIdle = 10000;

  Playback playback(library);
  playback.begin();
  playback.tick();  // Finish boot restore and frame indexing before timing the contact bounce.
  for (int i = 0; i < 16; ++i) step(playback, 10);
  library.storageUsage();
  const auto writes = hostNvsWrites;
  const auto radioChanges = WiFi.changes;

  // A bouncing input and a short contact never change ownership of the LCD.
  hostStatusPressed = true;
  playback.tick();
  step(playback, 24);
  assert(lgfx::hostRotation == 0);
  hostStatusPressed = false;
  playback.tick();
  step(playback, 25);
  assert(lgfx::hostRotation == 0);

  auto& video = *library.media(mediaId);
  const Media savedVideo = video;
  for (int fps : {20, 30, 35, 40}) {
    library.media(mediaId)->fps = fps;
    library.media(mediaId)->durationMs = (savedVideo.frames * 1000 + fps / 2) / fps;
    playback.setFps(fps);
    step(playback, 1500);  // Settle the explicit Web-like settings change before testing the button.
    playback.select(mediaId);
    playback.tick();
    if (fps == 20) {
      for (int i = 0; i < 21; ++i) step(playback, 50);
    }
    const auto original = lgfx::hostLastJpegHash;
    const auto dropCount = number(playback, "droppedFrames");
    holdStatus(playback, true);
    assert(lgfx::hostRotation == 4 && textDrawn("SYSTEM STATUS"));
    if (fps == 20) assert(textDrawn("20.0"));
    const auto drawsAtHold = lgfx::hostVideoDraws;
    const auto clears = lgfx::hostScreenClears;
    step(playback, fps == 20 ? 600000 : 30000);
    assert(lgfx::hostRotation == 4 && lgfx::hostScreenClears == clears);
    assert(lgfx::hostVideoDraws == drawsAtHold);
    holdStatus(playback, false);
    assert(lgfx::hostRotation == 0 && lgfx::hostVideoDraws == drawsAtHold + 1);
    assert(lgfx::hostLastJpegHash == original && number(playback, "droppedFrames") == dropCount);
    step(playback, (1000 + fps - 1) / fps);
    assert(lgfx::hostVideoDraws == drawsAtHold + 2);
  }
  *library.media(mediaId) = savedVideo;
  assert(hostNvsWrites <= writes + 4);  // At most the four explicit FPS requests above.

  auto stillFile = library.fs.open(StagedMedia, FILE_WRITE);
  const uint8_t fixture[] = {1, 2, 3};
  assert(stillFile.write(fixture, sizeof(fixture)) == sizeof(fixture));
  stillFile.close();
  Media still;
  still.name = "STATUS fixture";
  still.mime = PngMime;
  still.width = still.height = FrameSize;
  still.bytes = sizeof(fixture);
  assert(library.install(still, ""));
  Playlist list;
  list.name = "STATUS playlist";
  list.imageSeconds = 1;
  list.items = {{"still", still.id}, {"clip", mediaId}};
  assert(library.putPlaylist(list));
  assert(playback.start(list, 0));
  playback.tick();
  step(playback, 780);
  const auto stillDraws = lgfx::hostPngDraws;
  lgfx::hostDrawnText.clear();
  holdStatus(playback, true);
  assert(textDrawn("IP") && textDrawn("52.5") && textDrawn("NORMAL"));
  assert(textDrawn("210 KiB") && textDrawn("1600 KiB"));
  const auto reads = hostThermalReads;
  const auto gaugeWrites = lgfx::hostGaugeWrites;
  lgfx::hostDrawnText.clear();
  step(playback, 900);
  assert(hostThermalReads == reads && lgfx::hostDrawnText.empty());
  step(playback, 100);
  assert(hostThermalReads == reads + 1 && lgfx::hostDrawnText.size() == 1 && lgfx::hostGaugeWrites == gaugeWrites);
  hostThermalSample.raw = 67.1f;
  step(playback, 1000);
  assert(textDrawn("67.1") && textDrawn("HOT"));
  lgfx::hostDrawnText.clear();
  hostThermalSample.raw = HOLOCUBE_THERMAL_SHUTDOWN_C - 0.04f;
  step(playback, 1000);
  assert(!textDrawn("CRITICAL"));
  hostThermalSample.raw = HOLOCUBE_THERMAL_SHUTDOWN_C;
  step(playback, 1000);
  assert(textDrawn("CRITICAL"));
  hostThermalSample.valid = false;
  step(playback, 1000);
  assert(textDrawn("NO SAMPLE") && textDrawn("--.-"));
  assert(number(playback, "activePlaylistIndex") == 0 && lgfx::hostPngDraws == stillDraws);
  holdStatus(playback, false);
  assert(number(playback, "activePlaylistIndex") == 0 && lgfx::hostPngDraws == stillDraws + 1);
  step(playback, 240);
  assert(number(playback, "activePlaylistIndex") == 1);
  assert(WiFi.changes == radioChanges);

  auto swipeToG6 = [&] {
    playback.setBrightness(50);
    lgfx::hostDrawnText.clear();
    hostTouchLeft = 12000;
    for (int i = 0; i < 8; ++i) step(playback, 10);
    hostTouchLeft = 10000;
    hostTouchRight = 12000;
    for (int i = 0; i < 15; ++i) step(playback, 10);
    hostTouchRight = 10000;
    assert(number(playback, "brightness") == 70 && lgfx::hostRotation == 0);
  };
  const auto videoDraws = lgfx::hostVideoDraws;
  swipeToG6();
  assert(textDrawn("70%") && lgfx::hostVideoDraws > videoDraws);
  lgfx::hostDrawnText.clear();
  step(playback, 60);
  assert(textDrawn("70%"));
  step(playback, 160);
  assert(playback.start(list, 0));
  playback.play(false);
  playback.tick();
  const auto pngBefore = lgfx::hostPngDraws;
  swipeToG6();
  assert(textDrawn("70%") && lgfx::hostPngDraws == pngBefore);
  lgfx::hostDrawnText.clear();
  step(playback, 10);
  step(playback, 150);
  step(playback, 700);
  assert(!textDrawn("70%") && lgfx::hostPngDraws == pngBefore + 1);
  assert(playback.setAquarium(true));
  const auto pushesBefore = lgfx::hostStripPushes;
  swipeToG6();
  assert(textDrawn("70%") && lgfx::hostStripPushes > pushesBefore);
  step(playback, 10);
  step(playback, 150);
  assert(playback.setAquarium(false));
  playback.play(false);
  playback.setDisplay(false);
  playback.tick();
  const auto wakes = lgfx::hostWakes;
  const auto asleep = lgfx::hostSleeps;
  swipeToG6();
  assert(!textDrawn("70%") && lgfx::hostWakes == wakes);
  step(playback, 10);
  step(playback, 150);
  holdStatus(playback, true);
  assert(lgfx::hostWakes == wakes + 1 && lgfx::hostBrightness == 0);
  step(playback, 129);
  assert(lgfx::hostRotation == 0);
  step(playback, 1);
  assert(lgfx::hostRotation == 4 && lgfx::hostBrightness > 0);
  holdStatus(playback, false);
  assert(lgfx::hostRotation == 0 && lgfx::hostBrightness == 0 && lgfx::hostSleeps == asleep + 1);
  Json state(cJSON_CreateObject());
  playback.addStatus(state.get());
  assert(cJSON_IsFalse(field(state.get(), "playing")) && cJSON_IsFalse(field(state.get(), "displayOn")));

  playback.setDisplay(true);
  playback.tick();
  holdStatus(playback, true);
  const auto beforeTrip = lgfx::hostScreenClears;
  thermalLatch().store(ThermalReason::Diagnostic);
  step(playback, 2000);
  assert(lgfx::hostScreenClears == beforeTrip && playback.thermalStopStep());
  hostStatusPressed = false;
  playback.tick();
  assert(lgfx::hostScreenClears == beforeTrip);
  thermalLatch().store(ThermalReason::None);
  hostThermalSample = {52.5f, 52.1f, true};
  std::cout << "PASS: TOUCH5 hysteresis and debounce, STATUS orientation, 20/30/35/40 FPS resume, playlist, static image, telemetry cadence, manual LCD off, thermal preemption\n";
}

static unsigned pacingSkewUs = 0, pacingDraws = 0;

// Frame indexing leaves an arbitrary phase between the pacer and the media timeline.
// No phase may turn timer jitter into repeated holds and drops.
static void testPacingPhase(Library& library, const String& mediaId) {
  const Media saved = *library.media(mediaId);
  library.media(mediaId)->fps = 30;
  library.media(mediaId)->durationMs = (saved.frames * 1000 + 15) / 30;
  for (int target : {30, 40}) {
    for (unsigned phase = 0; phase < 34000; phase += 500) {
      Playback playback(library);
      playback.begin();
      playback.setFps(target);
      playback.select(mediaId);
      pacingSkewUs = phase;
      fs::hostReadHook = [] { hostClock += pacingSkewUs; pacingSkewUs = 0; };
      playback.tick();
      fs::hostReadHook = nullptr;
      lgfx::hostDrawHook = [] { hostClock += 23000 + (++pacingDraws * 7919) % 4000; };  // SPI-bound frame.
      const uint64_t start = hostClock;
      uint64_t shownAt = start, longestGap = 0;
      unsigned draws = lgfx::hostVideoDraws, shown = 0, ticks = 0;
      for (unsigned i = 0; hostClock - start < 3000000; ++i, ++ticks) {
        playback.tick();
        if (lgfx::hostVideoDraws != draws) {
          draws = lgfx::hostVideoDraws;
          if (shown++) longestGap = std::max(longestGap, hostClock - shownAt);
          shownAt = hostClock;
        }
        // Wait like main.cpp: wake on the idleMs()th RTOS tick, with jitter.
        hostClock = (hostClock / 1000 + playback.idleMs()) * 1000 + 10 + (i * 131) % 600;
      }
      lgfx::hostDrawHook = nullptr;
      assert(shown >= 87 && number(playback, "droppedFrames") <= 2);
      assert(longestGap < 50000);
      assert(ticks < 3 * 5 * 30);  // A handful of wakeups per frame instead of one per millisecond.
    }
  }
  *library.media(mediaId) = saved;

  // An image playlist only needs the poll interval, and still changes on time.
  auto stillFile = library.fs.open(StagedMedia, FILE_WRITE);
  const uint8_t fixture[] = {1, 2, 3};
  assert(stillFile.write(fixture, sizeof(fixture)) == sizeof(fixture));
  stillFile.close();
  Media still;
  still.name = "Pacing fixture";
  still.mime = PngMime;
  still.width = still.height = FrameSize;
  still.bytes = sizeof(fixture);
  assert(library.install(still, ""));
  Playlist list;
  list.name = "Pacing playlist";
  list.imageSeconds = 1;
  list.items = {{"a", still.id}, {"b", still.id}};
  assert(library.putPlaylist(list));
  Playback slides(library);
  slides.begin();
  assert(slides.start(list, 0));
  const uint64_t began = hostClock;
  unsigned ticks = 0;
  while (number(slides, "activePlaylistIndex") == 0 || !ticks) {
    assert(slides.tick() && slides.idleMs() >= 1 && slides.idleMs() <= 20);
    hostClock += slides.idleMs() * 1000;
    ++ticks;
  }
  assert(ticks <= 52 && hostClock - began >= 1000000 && hostClock - began <= 1021000);
  slides.play(false);
  assert(!slides.tick() && slides.idleMs() == 20);
  slides.clear();
  assert(library.removePlaylist(list.id) && library.remove(still.id));
  std::cout << "PASS: 30 FPS pacing at every timeline phase with timer and decode jitter, deadline waits and image playlist timing\n";
}

static String activeKind(Playback& playback) {
  Json state(cJSON_CreateObject());
  playback.addStatus(state.get());
  return stringValue(field(state.get(), "activeMediaKind"));
}

static void testAquariumScene() {
  static Aquarium scene, twin;
  static uint16_t pixels[Aquarium::Size * Aquarium::StripRows], other[Aquarium::Size * Aquarium::StripRows];
  assert(scene.sceneryCount() > 0 && !scene.overflowed());
  // Same time, same frame, including after weeks and absurdly long uptimes.
  for (const uint64_t t : {uint64_t(0), uint64_t(5000), uint64_t(10750), uint64_t(12345),
                           uint64_t(17000), uint64_t(86400000) * 40 + 777, uint64_t(1) << 45}) {
    scene.update(t);
    twin.update(t);
    size_t lit = 0;
    for (int strip = 0; strip < Aquarium::Strips; ++strip) {
      scene.render(strip, pixels);
      twin.render(strip, other);
      assert(std::memcmp(pixels, other, sizeof(pixels)) == 0);
      for (const uint16_t value : pixels) {
        if (!value) continue;
        ++lit;
        assert((value & 0x9FFFU) != 0 && value != 0x0008U);  // RGB565 trap guard.
      }
    }
    // Line art on black: visible, but mostly empty.
    assert(lit > 2000 && lit < Aquarium::Size * Aquarium::Size / 4);
  }
  scene.update(1000);
  twin.update(1050);
  scene.render(7, pixels);
  twin.render(7, other);
  assert(std::memcmp(pixels, other, sizeof(pixels)) != 0);
  // The prism mirrors vertically, so the water surface is sent at the panel bottom.
  scene.render(Aquarium::Strips - 1, pixels);
  size_t blue = 0;
  for (const uint16_t raw : pixels) {
    const uint16_t v = static_cast<uint16_t>((raw << 8) | (raw >> 8));
    blue += v && (v & 31) > (v >> 11) * 2;
  }
  assert(blue > 200);
  for (uint64_t i = 0; i < 20000; ++i) scene.update(i * 173);
  assert(!scene.overflowed() && scene.movingCount() <= Aquarium::MaxMoving);
}

static void testAquariumPlayback(Library& library, const String& videoId) {
  hostNvs["holo-display"].erase("active_pb");
  hostStatusPressed = false;
  Playback playback(library);
  playback.begin();
  playback.setFps(20);
  playback.select(videoId);
  playback.tick();
  const auto videoDraws = lgfx::hostVideoDraws;
  const auto writes = hostNvsWrites;
  assert(playback.setAquarium(true) && hostNvsWrites == writes + 1);
  assert(playback.setAquarium(true) && hostNvsWrites == writes + 1);
  auto pushes = lgfx::hostStripPushes;
  assert(playback.tick() && lgfx::hostStripPushes == pushes + 15 && lgfx::hostVideoDraws == videoDraws);
  assert(activeKind(playback) == "aquarium" && !activeMedia(playback).length());
  step(playback, 10);
  assert(lgfx::hostStripPushes == pushes + 15);  // Paced: the next frame is not due yet.
  step(playback, 40);
  assert(lgfx::hostStripPushes == pushes + 30);
  for (int i = 0; i < 40; ++i) step(playback, 50);
  assert(number(playback, "actualFps") == 20 && number(playback, "droppedFrames") == 0);
  step(playback, 220);
  assert(number(playback, "droppedFrames") == 3);

  playback.play(false);
  const auto frozen = lgfx::hostStripPanel;
  pushes = lgfx::hostStripPushes;
  step(playback, 700);
  assert(lgfx::hostStripPushes == pushes);
  playback.setDisplay(false);
  playback.tick();
  step(playback, 500);
  playback.setDisplay(true);
  step(playback, 250);
  // Full redraw of the identical scene: the scene clock does not run while paused or dark.
  assert(lgfx::hostStripPushes == pushes + 15 && lgfx::hostStripPanel == frozen);
  playback.play(true);
  step(playback, 60);
  step(playback, 60);
  assert(lgfx::hostStripPushes > pushes + 15 && lgfx::hostStripPanel != frozen);

  playback.setPattern("red");
  pushes = lgfx::hostStripPushes;
  step(playback, 100);
  assert(lgfx::hostStripPushes == pushes);
  playback.setPattern("");
  step(playback, 1);
  assert(lgfx::hostStripPushes == pushes + 15);

#ifndef HOLOCUBE_N16R8
  holdStatus(playback, true);
  step(playback, 200);
  pushes = lgfx::hostStripPushes;
  step(playback, 500);
  assert(lgfx::hostStripPushes == pushes && lgfx::hostRotation != 0);
  holdStatus(playback, false);
  assert(lgfx::hostStripPushes >= pushes + 15 && lgfx::hostRotation == 0);
#endif

  playback.catalogChanged();
  assert(activeKind(playback) == "aquarium");
  const auto running = hostNvsWrites;
  for (int i = 0; i < 200; ++i) step(playback, 50);
  assert(hostNvsWrites == running);  // Animation state is never persisted.
  {
    Playback rebooted(library);
    rebooted.begin();
    assert(activeKind(rebooted) == "aquarium" && hostNvsWrites == running);
    assert(rebooted.setAquarium(false));
    const auto before = lgfx::hostVideoDraws;
    rebooted.tick();
    assert(activeMedia(rebooted) == videoId && lgfx::hostVideoDraws == before + 1);
    assert(rebooted.setAquarium(true));
    rebooted.select(videoId);
    assert(activeKind(rebooted) == "video");
  }

  auto stillFile = library.fs.open(StagedMedia, FILE_WRITE);
  const uint8_t fixture[] = {1, 2, 3};
  assert(stillFile.write(fixture, sizeof(fixture)) == sizeof(fixture));
  stillFile.close();
  Media still;
  still.name = "Aquarium underlay";
  still.mime = PngMime;
  still.width = still.height = FrameSize;
  still.bytes = sizeof(fixture);
  assert(library.install(still, ""));
  Playlist list;
  list.id = Library::id();
  list.name = "Aquarium underlay";
  list.imageSeconds = 3;
  for (const auto* entry : {"one", "two"}) list.items.push_back({entry, still.id});
  assert(library.putPlaylist(list));
  assert(playback.start(*library.playlist(list.id), 0) && activeKind(playback) == "image");
  playback.tick();
  assert(playback.setAquarium(true));
  for (int i = 0; i < 100; ++i) step(playback, 100);
  assert(activeKind(playback) == "aquarium" && playback.idleMs() > 1);  // No advance, no busy loop.
  playback.next(false, true);
  assert(activeKind(playback) == "image" && number(playback, "activePlaylistIndex") == 1);
  assert(playback.setAquarium(true));
  playback.clear();
  assert(activeKind(playback) == "default");
  assert(library.removePlaylist(list.id));
  hostNvs["holo-display"].erase("active_pb");
}

static void testEnclosureTouch() {
  TouchStrip strip;
  strip.begin();
  auto feed = [&](int left, int middle, int right, int count) {
    hostTouchLeft = left;
    hostTouchIdle = middle;
    hostTouchRight = right;
    for (int i = 0; i < count; ++i) {
      delay(20);
      assert(strip.poll(millis()) == TouchStrip::Action::None);
    }
  };
  // 2 mm enclosure. Simulate low spikes during calibration and while idle.
  feed(17658, 14298, 15444, 3);
  feed(18305, 16621, 17420, 13);
  for (int i = 0; i < 50; ++i) {
    feed(18382, 16604, 17416, 5);
    feed(18382, 14298, 15444, 1);
    assert(!strip.showingStatus());
  }
  auto hold = [&](int left, int middle, int right) {
    feed(left, middle, right, 13);
    assert(!strip.showingStatus());
    feed(left, middle, right, 1);
    assert(strip.showingStatus());
    feed(18305, 16621, 17420, 1);
    feed(left, middle, right, 250);
    assert(strip.showingStatus());
    feed(18305, 16621, 17420, 5);
    assert(!strip.showingStatus());
  };
  hold(19085, 16649, 17401);
  hold(18470, 17055, 17730);
  hold(18312, 16859, 17931);
  hold(18305, 16621, 17751);  // 1.9% above idle on GPIO6.
  hostTouchLeft = hostTouchIdle = hostTouchRight = 10000;
  std::cout << "PASS: 2 mm enclosure weak holds, calibration noise, dropout and release\n";
}

static void testLedGestures() {
  TouchStrip strip;
  TouchLed led;
  strip.begin();
  int aquarium = 0;
  auto feed = [&](int pad, int ms) {
    hostTouchLeft = pad == 4 ? 12000 : 10000;
    hostTouchIdle = pad == 5 ? 12000 : 10000;
    hostTouchRight = pad == 6 ? 12000 : 10000;
    for (int t = 0; t < ms; t += 10) {
      delay(10);
      auto action = strip.poll(millis());
      aquarium += action == TouchStrip::Action::Aquarium;
      led.update(millis(), action, strip);
    }
  };
  auto tap = [&] { feed(5, 80); feed(0, 80); };
  feed(0, 300);
  tap(); tap(); tap(); feed(0, 300);
  assert(led.active() && led.effect() == 0 && !aquarium);
  tap(); feed(0, 300);
  assert(led.effect() == 1);
  feed(4, 100); feed(6, 180); feed(0, 90); feed(6, 120); feed(0, 400);
  assert(led.brightness() == 50 && led.effect() == 1);
  feed(6, 100); feed(4, 180); feed(0, 400);
  assert(led.brightness() == 40);
  tap(); tap(); tap(); feed(0, 300);
  assert(!led.active() && !aquarium);
  std::cout << "PASS: LED triple tap, effect, one 10% step per swipe and dropout\n";
}

static void testTouchGestures(Library& library) {
  Playback playback(library);
  playback.begin();
  auto sample = [&](int g4, int g5, int g6, int duration) {
    hostTouchLeft = 10000 + g4;
    hostTouchIdle = 10000 + g5;
    hostTouchRight = 10000 + g6;
    for (int t = 0; t < duration; t += 10) step(playback, 10);
    assert(lgfx::hostRotation == 0);
  };
  auto tap = [&] { sample(0, 2000, 0, 80); sample(0, 0, 0, 80); };
  sample(0, 0, 0, 300);
  const auto initial = number(playback, "brightness");
  const auto kind = activeKind(playback);
  // Contact spreads across GPIO4/5, settles on GPIO5, then briefly jitters.
  sample(1000, 900, 0, 40);
  sample(0, 2000, 0, 160);
  sample(0, 2000, 2000, 10);
  sample(0, 2000, 0, 40);
  step(playback, 10);
  assert(lgfx::hostRotation == 4 && number(playback, "brightness") == initial);
  hostTouchIdle = 10000;
  holdStatus(playback, false);
  assert(lgfx::hostRotation == 0);
  tap();
  sample(0, 0, 0, 400);
  assert(activeKind(playback) == kind && number(playback, "brightness") == initial);
  tap();
  tap();
  assert(activeKind(playback) == kind);
  sample(0, 0, 0, 260);
  assert(activeKind(playback) == "aquarium");
  tap();
  tap();
  sample(0, 0, 0, 260);
  assert(activeKind(playback) == kind);
  playback.setBrightness(42);
  sample(0, 0, 0, 1600);
  const auto writes = hostNvsWrites;
  // Slow drift at the fast hold deadline, then a swipe at the extended deadline.
  sample(0, 0, 2000, 250);
  sample(0, 1450, 2000, 400);
  assert(number(playback, "brightness") == 42);
  sample(0, 2000, 2000, 20);
  assert(number(playback, "brightness") == 40 && textDrawn("40%"));
  sample(0, 2000, 2000, 20);
  assert(number(playback, "brightness") == 37);
  sample(0, 2000, 0, 800);
  assert(number(playback, "brightness") == 32);
  sample(2000, 2000, 0, 40);
  assert(number(playback, "brightness") == 27);
  sample(2000, 0, 0, 1800);
  assert(number(playback, "brightness") == 22 && hostNvsWrites == writes);
  sample(0, 0, 0, 100);
  sample(2000, 0, 0, 800);
  assert(number(playback, "brightness") == 22);
  sample(0, 0, 2000, 120);
  assert(number(playback, "brightness") == 42);
  sample(0, 2000, 0, 80);
  sample(0, 0, 0, 1700);
  assert(number(playback, "brightness") == 32 && hostNvsWrites == writes + 1);
  playback.setBrightness(98);
  sample(2000, 0, 0, 90);
  sample(0, 0, 2000, 160);
  assert(number(playback, "brightness") == 100 && textDrawn("100%"));
  sample(0, 0, 0, 200);
  playback.setBrightness(2);
  sample(0, 0, 2000, 90);
  sample(2000, 0, 0, 160);
  assert(number(playback, "brightness") == 0 && textDrawn("0%") && lgfx::hostBrightness > 0);
  sample(0, 0, 0, 900);
  assert(lgfx::hostBrightness == 0);
  assert(activeKind(playback) == kind);
  for (int direction : {1, -1}) {
    for (int swipe = 1; swipe <= 5; ++swipe) {
      sample(direction > 0 ? 2000 : 0, 0, direction < 0 ? 2000 : 0, 80);
      sample(0, 2000, 0, 80);
      sample(direction < 0 ? 2000 : 0, 0, direction > 0 ? 2000 : 0, 100);
      sample(0, 0, 0, 200);
      const int expected = direction > 0 ? 20 * swipe : 100 - 20 * swipe;
      assert(number(playback, "brightness") == expected);
    }
  }
  std::cout << "PASS: taps, slow swipe, relative 1% steps, bounds, reversal, dropout, coalesced save\n";
}

int main() {
  Library library;
  assert(library.begin());
  std::ifstream file("samples/bench/bench-blackmotion-20fps-q75.mjpeg", std::ios::binary);
  const std::string bytes{std::istreambuf_iterator<char>(file), {}};
  assert(!bytes.empty());
  auto clip = library.fs.open(StagedMedia, FILE_WRITE);
  assert(clip.write(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size()) == bytes.size());
  clip.close();
  Format inspected;
  assert(inspectMedia(library.fs, StagedMedia, true, false, inspected));
  Media media;
  media.name = "Playback fixture";
  media.mime = inspected.mime;
  media.width = inspected.width;
  media.height = inspected.height;
  media.fps = inspected.fps;
  media.frames = inspected.frames;
  media.durationMs = inspected.durationMs;
  media.bytes = bytes.size();
  assert(library.install(media, ""));

  Playback playback(library);
  playback.begin();
  assert(hostSemCount == 0);  // The simulated prefetch task refused to start.
  playback.select(media.id);
  failIndexAllocation = true;
  playback.tick();
  failIndexAllocation = false;
  step(playback, 100);
  assert(lgfx::hostVideoDraws == 0);
  playback.play(true);  // Retry is explicit.
  playback.tick();
  assert(lgfx::hostVideoDraws == 1);
  playback.select(media.id);
  lgfx::hostVideoDraws = 0;
  playback.tick();              // Frame 0.
  step(playback, 20);           // Still inside the same frame.
  assert(lgfx::hostVideoDraws == 1);
  step(playback, 30);           // Frame 1.
  step(playback, 150);          // Frame 4. Source frames 2 and 3 were missed.
  assert(lgfx::hostVideoDraws == 3 && number(playback, "droppedFrames") == 2);

  lgfx::hostDecodeFailures = 3;
  for (int i = 0; i < 3; ++i) step(playback, 50);
  assert(lgfx::hostVideoDraws == 6 && number(playback, "droppedFrames") == 5);
  step(playback, 400);
  assert(lgfx::hostVideoDraws == 6);  // Index-valid but decoder-rejected frames stop retrying.
  playback.play(true);
  playback.tick();
  assert(lgfx::hostVideoDraws == 7);
  playback.setDisplay(false);
  playback.tick();
  step(playback, 250);
  assert(lgfx::hostVideoDraws == 7);
  playback.setDisplay(true);
  playback.tick();
  assert(lgfx::hostVideoDraws == 8);
  // Advance more than 2^32 frame slots without real-time playback or hardware stress.
  playback.select(media.id);
  assert(playback.tick());
  hostClock += (uint64_t(UINT32_MAX) + 4000) * 1000000 / media.fps;
  assert(playback.tick());
  Json longRun(cJSON_CreateObject());
  playback.addStatus(longRun.get());
  assert(cJSON_GetNumberValue(field(longRun.get(), "droppedFrames")) > UINT32_MAX);

  for (unsigned i = 0; i < 20; ++i) {
    playback.select(media.id);
    playback.setDisplay(false);
    assert(!playback.tick());
    playback.setDisplay(true);
    assert(playback.tick());
  }

  // Display settings survive a boot, with one deferred NVS write for a burst of changes.
  const auto writes = hostNvsWrites;
  for (int brightness = 35; brightness <= 61; ++brightness) {
    playback.setBrightness(brightness);
    step(playback, 10);
  }
  playback.setFps(35);
  step(playback, 1499);
  assert(hostNvsWrites == writes);
  step(playback, 1);
  assert(hostNvsWrites == writes + 1);
  Playback rebooted(library);
  rebooted.begin();
  assert(number(rebooted, "brightness") == 61 && number(rebooted, "targetFps") == 35);

  // Legacy 4-byte NVS layout (uint16_t timeout + brightness + fps) restores brightness/fps without erasing NVS and never auto-offs LCD.
  struct LegacySettings { uint16_t timeout; uint8_t brightness; uint8_t fps; };
  const LegacySettings legacy{15, 55, 30};
  const auto* legacyRaw = reinterpret_cast<const uint8_t*>(&legacy);
  const fs::Bytes legacyBytes(legacyRaw, legacyRaw + sizeof(legacy));
  hostNvs["holo-display"]["settings"] = legacyBytes;
  Playback legacyBoot(library);
  legacyBoot.begin();
  assert(hostNvs["holo-display"]["settings"] == legacyBytes);
  assert(number(legacyBoot, "brightness") == 55 && number(legacyBoot, "targetFps") == 30);
  {
    Json legacyStatus(cJSON_CreateObject());
    legacyBoot.addStatus(legacyStatus.get());
    assert(!field(legacyStatus.get(), "screenTimeoutSec"));
    assert(stringValue(field(legacyStatus.get(), "performanceMode")) == "custom");
    const auto* presets = field(field(legacyStatus.get(), "supportedFpsRange"), "presets");
    const cJSON* preset;
    cJSON_ArrayForEach(preset, presets) {
      assert(fpsForPreset(preset->string) == preset->valueint);
    }
    assert(fpsForPreset("custom") == 0);
    assert(cJSON_IsTrue(field(legacyStatus.get(), "displayOn")));
  }
  legacyBoot.select(media.id);
  const unsigned idleDurationsMs[] = {15000, 15000, 30000, 240000, 60000};
  for (unsigned ms : idleDurationsMs) {
    const auto beforeIdle = lgfx::hostVideoDraws;
    step(legacyBoot, ms);
    Json idleStatus(cJSON_CreateObject());
    legacyBoot.addStatus(idleStatus.get());
    assert(cJSON_IsTrue(field(idleStatus.get(), "displayOn")));
    assert(lgfx::hostVideoDraws > beforeIdle);
  }
  legacyBoot.setDisplay(false);
  legacyBoot.tick();
  {
    Json offStatus(cJSON_CreateObject());
    legacyBoot.addStatus(offStatus.get());
    assert(cJSON_IsFalse(field(offStatus.get(), "displayOn")));
  }
  legacyBoot.setDisplay(true);
  assert(legacyBoot.tick());

  testSystemStatus(library, media.id);
  testTemperatureGauge(library);
  testStartupMedia(library, media.id);
  // Persist active single media and playlist across reset, and fall back safely if removed.
  {
    auto clip2 = library.fs.open(StagedMedia, FILE_WRITE);
    assert(clip2.write(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size()) == bytes.size());
    clip2.close();
    Media second = media;
    second.id = "";
    second.key = "";
    second.name = "Second fixture";
    assert(library.install(second, ""));

    legacyBoot.select(second.id);
    Playback resumedSingle(library);
    resumedSingle.begin();
    {
      Json s(cJSON_CreateObject());
      resumedSingle.addStatus(s.get());
      assert(stringValue(field(s.get(), "activeMediaId")) == second.id);
      assert(stringValue(field(s.get(), "activeMediaKind")) == "video");
      assert(cJSON_IsTrue(field(s.get(), "playing")));
    }
    const auto drawsBeforeResume = lgfx::hostVideoDraws;
    assert(resumedSingle.tick() && lgfx::hostVideoDraws > drawsBeforeResume);

    Playlist pl;
    pl.name = "ResumeList";
    pl.items = {{"e1", media.id}, {"e2", second.id}};
    assert(library.putPlaylist(pl));
    assert(resumedSingle.start(pl, 1));
    Playback resumedPl(library);
    resumedPl.begin();
    {
      Json s(cJSON_CreateObject());
      resumedPl.addStatus(s.get());
      assert(stringValue(field(s.get(), "activePlaylistId")) == pl.id);
      assert(number(resumedPl, "activePlaylistIndex") == 1);
      assert(stringValue(field(s.get(), "activeMediaId")) == second.id);
    }

    // Clear resets persistence back to Default hologram across reboot.
    resumedPl.clear();
    Playback clearedBoot(library);
    clearedBoot.begin();
    {
      Json s(cJSON_CreateObject());
      clearedBoot.addStatus(s.get());
      assert(cJSON_IsNull(field(s.get(), "activeMediaId")));
      assert(stringValue(field(s.get(), "activeMediaKind")) == "default");
    }

    // Deleted persisted media falls back cleanly to Default hologram after reset without crash.
    clearedBoot.select(second.id);
    assert(library.remove(second.id));
    Playback missingBoot(library);
    missingBoot.begin();
    {
      Json s(cJSON_CreateObject());
      missingBoot.addStatus(s.get());
      assert(cJSON_IsNull(field(s.get(), "activeMediaId")));
      assert(stringValue(field(s.get(), "activeMediaKind")) == "default");
    }
    assert(library.removePlaylist(pl.id));
    legacyBoot.select(media.id);
  }

  // Drive the real prefetch worker once and latch while its mock Flash read is active.
  hostAllowPrefetch = true;
  Playback withPrefetch(library);
  withPrefetch.begin();
  for (int i = 0; i < 16; ++i) step(withPrefetch, 10);
  withPrefetch.select(media.id);
  assert(withPrefetch.tick() && hostTaskBody && hostSemCount == 2);
  hostPrefetchDone = false;
  lgfx::hostDmaBusy = true;
  holdStatus(withPrefetch, true);
  assert(lgfx::hostRotation == 0);
  lgfx::hostDmaBusy = false;
  step(withPrefetch, 20);
  assert(lgfx::hostRotation == 0);
  hostPrefetchDone = true;
  holdStatus(withPrefetch, false);
  const int fps = number(withPrefetch, "targetFps");
  const int brightness = number(withPrefetch, "brightness");
  ThermalPolicy warm;
  warm.sample(millis(), 84.9f);
  assert(warm.reason() == ThermalReason::None);
  assert(number(withPrefetch, "targetFps") == fps && number(withPrefetch, "brightness") == brightness);
  fs::hostReadHook = [] { thermalLatch().store(ThermalReason::Overtemperature); };
  hostTaskBody(hostTaskArgument);
  fs::hostReadHook = nullptr;
  assert(hostTaskDeleted && thermalShutdownRequested());

  const auto frames = lgfx::hostVideoDraws;
  const auto sleeps = lgfx::hostSleeps;
  lgfx::hostDmaBusy = true;
  assert(!withPrefetch.thermalStopStep() && lgfx::hostSleeps == sleeps);
  assert(!withPrefetch.tick() && lgfx::hostVideoDraws == frames);
  lgfx::hostDmaBusy = false;
  assert(withPrefetch.thermalStopStep() && lgfx::hostSleeps == sleeps + 1);
  assert(withPrefetch.thermalStopStep() && lgfx::hostSleeps == sleeps + 1);
  thermalLatch().store(ThermalReason::None);
  hostAllowPrefetch = false;
  testPacingPhase(library, media.id);
  testAquariumScene();
  testAquariumPlayback(library, media.id);
  testTouchGestures(library);
  testEnclosureTouch();
  testLedGestures();
  std::cout << "PASS: prefetch resource fallback, index allocation failure, pacing, dropped frames, bounded decode failures, sleep/wake and 20 toggles, Live Aquarium determinism, pacing, pause, STATUS, persistence and exits, long-run dropped counter, NVS write coalescing and reboot, thermal latch during prefetch and DMA drain\n";
}
