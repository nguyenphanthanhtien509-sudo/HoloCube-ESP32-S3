const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function loadSmartExport() {
  const code = fs.readFileSync(path.join(__dirname, '../web/smart-export.js'), 'utf8');
  const context = { window: {} };
  vm.runInNewContext(code, context);
  return context.window.HoloCubeSmartExport;
}

test('exposes 6 Smart Export modes with Balanced as default', () => {
  const se = loadSmartExport();
  assert.equal(se.DEFAULT_MODE, 'balanced');
  assert.equal(se.MODE_LIST.length, 6);
  const ids = [...se.MODE_LIST.map((m) => m.id)];
  assert.deepEqual(ids, ['max_fps', 'high_quality', 'true_color', 'balanced', 'storage_saver', 'custom']);
  for (const mode of se.MODE_LIST) {
    assert.ok(mode.label && mode.description.length > 10, mode.id);
  }
  const resolvedDefault = se.resolveModeParameters({ modeId: 'balanced' });
  assert.equal(resolvedDefault.fps, 20);
  assert.equal(resolvedDefault.quality, 75);
  assert.equal(resolvedDefault.chroma444, true);
});

test('detects matching presets cleanly and switches to custom on manual edits', () => {
  const se = loadSmartExport();
  assert.equal(se.detectMatchingMode({ fps: 30, quality: 68, chroma444: true }), 'max_fps');
  assert.equal(se.detectMatchingMode({ fps: 15, quality: 88, chroma444: true }), 'high_quality');
  assert.equal(se.detectMatchingMode({ fps: 15, quality: 92, chroma444: true }), 'true_color');
  assert.equal(se.detectMatchingMode({ fps: 20, quality: 75, chroma444: true }), 'balanced');
  assert.equal(se.detectMatchingMode({ fps: 10, quality: 58, chroma444: true }), 'storage_saver');
  assert.equal(se.detectMatchingMode({ fps: 20, quality: 76, chroma444: true }), 'custom');
  assert.equal(se.detectMatchingMode({ fps: 20, quality: 75, chroma444: false }), 'custom');
});

test('enforces Web 85% safety budget (1000 KB free -> 850 KB allowed, 150 KB reserve) and keeps firmwareProtected false', () => {
  const se = loadSmartExport();
  const budget = se.computeStorageBudget({
    capacityBytes: 2_000_000,
    usedBytes: 1_000_000,
    freeBytes: 1_000_000,
    maxUploadBytes: 950_000
  });
  assert.equal(budget.known, true);
  assert.equal(budget.allowedUploadBytes, 850_000);
  assert.equal(budget.reserveBytes, 150_000);
  assert.equal(budget.policySource, 'web_85pct_guard');
  assert.equal(budget.firmwareProtected, false);

  // Also respects tighter firmware maxUploadBytes ceiling.
  const tightFw = se.computeStorageBudget({
    capacityBytes: 2_000_000,
    usedBytes: 1_000_000,
    freeBytes: 1_000_000,
    maxUploadBytes: 700_000
  });
  assert.equal(tightFw.allowedUploadBytes, 700_000);
  assert.equal(tightFw.reserveBytes, 300_000);
  assert.equal(tightFw.firmwareProtected, false);
});

test('uses firmware safeUploadBudgetBytes when Codex Storage Protection API provides it', () => {
  const se = loadSmartExport();
  const budget = se.computeStorageBudget({
    capacityBytes: 2_293_760,
    usedBytes: 1_000_000,
    freeBytes: 1_293_760,
    maxUploadBytes: 1_200_000,
    safeUploadBudgetBytes: 980_000
  });
  assert.equal(budget.allowedUploadBytes, 980_000);
  assert.equal(budget.reserveBytes, 313_760);
  assert.equal(budget.policySource, 'firmware_safe_budget');
  assert.equal(budget.firmwareProtected, true);
});

test('computes estimate range and evaluates 4-segment storage safety + consent-only recommendations', () => {
  const se = loadSmartExport();
  const range = se.computeEstimateRange({
    estimatedBytes: 900_000,
    sampleSizes: [14_000, 18_000, 22_000, 18_000],
    overheadBytes: 56
  });
  assert.ok(range.lowBytes < 900_000);
  assert.ok(range.highBytes > 900_000);
  assert.ok(range.marginPct >= 0.06 && range.marginPct <= 0.45);

  const budget = se.computeStorageBudget({
    capacityBytes: 2_000_000,
    usedBytes: 1_000_000,
    freeBytes: 1_000_000,
    maxUploadBytes: 1_000_000
  });
  const evalOver = se.evaluateStorageSafety({
    exportBytes: 900_000,
    isExact: true,
    budget
  });
  assert.equal(evalOver.allowed, false);
  assert.equal(evalOver.status, 'error');
  assert.equal(evalOver.overBudgetBytes, 50_000);
  assert.equal(evalOver.remainingAfterSaveBytes, 100_000);

  const evalOk = se.evaluateStorageSafety({
    exportBytes: 400_000,
    isExact: true,
    budget
  });
  assert.equal(evalOk.allowed, true);
  assert.equal(evalOk.status, 'ok');
  const sumPct = evalOk.segments.usedPct + evalOk.segments.exportPct + evalOk.segments.availablePct + evalOk.segments.reservePct;
  assert.ok(Math.abs(sumPct - 100) < 0.01);

  const recs = se.buildRecommendations({
    activeBytes: 900_000,
    budget,
    spanSec: 3.0,
    fps: 20,
    quality: 75,
    preset: 'balanced',
    avgFrameBytes: 15_000
  });
  assert.ok(recs.some((r) => r.kind === 'preset'));
  assert.ok(recs.some((r) => r.kind === 'fps'));
  assert.ok(recs.some((r) => r.kind === 'quality'));
  assert.ok(recs.some((r) => r.kind === 'duration'));
});

test('supports Smart Adaptive Encoding planner hook cleanly with fallback', () => {
  const se = loadSmartExport();
  se.registerAdaptivePlanner((ctx) => ({
    fps: 25,
    quality: 82,
    chroma444: true,
    encoderProfile: 'aware444',
    reason: 'adaptive test for ' + ctx.modeId
  }));
  const adaptive = se.resolveModeParameters({ modeId: 'balanced' });
  assert.equal(adaptive.strategy, 'adaptive');
  assert.equal(adaptive.fps, 25);
  assert.equal(adaptive.quality, 82);
  assert.equal(adaptive.encoderProfile, 'aware444');

  // Custom mode remains manual even with planner registered.
  const custom = se.resolveModeParameters({
    modeId: 'custom',
    currentManual: { fps: 35, quality: 64, chroma444: false }
  });
  assert.equal(custom.strategy, 'manual');
  assert.equal(custom.fps, 35);
  assert.equal(custom.quality, 64);

  // Planner exception falls back deterministically.
  se.registerAdaptivePlanner(() => { throw new Error('boom'); });
  const fallback = se.resolveModeParameters({ modeId: 'balanced' });
  assert.equal(fallback.strategy, 'preset');
  assert.equal(fallback.fps, 20);
  assert.equal(fallback.quality, 75);
});

test('tags and detects Pepper Ghost FlipY metadata cleanly in PNG and JPEG/MJPEG without duplicating', () => {
  const se = loadSmartExport();

  // Minimal valid PNG: signature + IHDR (13B) + IDAT (1B) + IEND (0B)
  const pngSig = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const makeChunk = (type, len) => {
    const out = new Uint8Array(12 + len);
    new DataView(out.buffer).setUint32(0, len, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    return out;
  };
  const legacyPng = Uint8Array.from([...pngSig, ...makeChunk('IHDR', 13), ...makeChunk('IDAT', 2), ...makeChunk('IEND', 0)]);
  assert.equal(se.detectMediaDeviceFlipY(legacyPng), false);

  const taggedPng = se.tagPngDeviceOrientation(legacyPng, true);
  assert.equal(se.detectMediaDeviceFlipY(taggedPng), true);
  // Idempotent re-tagging does not double-insert chunk.
  const retaggedPng = se.tagPngDeviceOrientation(taggedPng, true);
  assert.equal(retaggedPng.length, taggedPng.length);
  assert.equal(se.detectMediaDeviceFlipY(retaggedPng), true);

  // Minimal valid JPEG/MJPEG frame 0 with HOLOCUBE| COM marker before SOS.
  const comPayload = Buffer.from('HOLOCUBE|v=1|w=240|h=240|fps=40|frames=1|ms=25', 'ascii');
  const comLen = comPayload.length + 2;
  const legacyJpg = Uint8Array.from([
    0xff, 0xd8,
    0xff, 0xfe, comLen >> 8, comLen & 0xff, ...comPayload,
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
    0xaa, 0xff, 0xd9
  ]);
  assert.equal(se.detectMediaDeviceFlipY(legacyJpg), false);

  const taggedJpg = se.tagJpegOrMjpegDeviceOrientation(legacyJpg, true);
  assert.equal(se.detectMediaDeviceFlipY(taggedJpg), true);
  // Idempotent re-tagging.
  const retaggedJpg = se.tagJpegOrMjpegDeviceOrientation(taggedJpg, true);
  assert.equal(retaggedJpg.length, taggedJpg.length);
});
