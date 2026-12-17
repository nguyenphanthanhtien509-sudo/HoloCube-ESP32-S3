const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../web/app.js'), 'utf8');

function section(start, end) {
  const first = app.indexOf(start);
  const last = app.indexOf(end, first + 1);
  assert.ok(first >= 0 && last > first);
  return app.slice(first, last);
}

function saveHarness(adapter, savedMediaId = null, allowedUploadBytes = 1000) {
  const events = [];
  const stages = [];
  const result = {
    blob: new Blob(['MJPEG']),
    thumbnailBlob: new Blob(['JPEG']),
    sizeBytes: 5,
    fps: 40,
    frameCount: 84,
    durationSec: 2.11,
    width: 240,
    height: 240
  };
  let save;
  let busy = false;
  const context = {
    encodeState: { result, savedMediaId },
    editorState: { fileName: 'clip.mp4' },
    encodeSaveMediaBtn: { addEventListener: (_name, fn) => { save = fn; } },
    HoloCubeAdapter: adapter,
    mediaState: {},
    mediaView: { hidden: true },
    beginMediaMutation() {
      if (busy) return false;
      busy = true;
      return true;
    },
    finishMediaMutation() { busy = false; },
    SmartExport: null,
    computeNormalizedStorageBudget: () => ({ allowedUploadBytes }),
    refreshEncodeStorageLimit: async () => {},
    formatBytes: String,
    formatBytesExact: String,
    updateEncodeMetrics: () => {},
    setPipelineState: stage => stages.push(stage),
    seedMediaOrientationCache: () => {},
    updateEncodeSaveButtonState: () => {},
    showToast: (message) => events.push(message),
    refreshStatus: () => { events.push('status'); return new Promise(() => {}); }
  };
  vm.runInNewContext(section("encodeSaveMediaBtn.addEventListener('click'", "encodeDownloadBtn.addEventListener"), context);
  return { save, context, events, result, stages };
}

test('encoded save uploads once on double-click and confirms before background refresh', async () => {
  let complete;
  let uploads = 0;
  const state = saveHarness({
    importMedia(payload, { onProgress }) {
      ++uploads;
      assert.equal(payload.thumbnailBlob, state.result.thumbnailBlob);
      onProgress({ stage: 'validate_save' });
      return new Promise(resolve => { complete = resolve; });
    }
  });
  const pending = state.save();
  await state.save();
  assert.equal(uploads, 1);
  complete({ id: 'clip', name: 'clip.mjpeg' });
  await pending;
  assert.match(state.events[0], /Đã lưu/);
  assert.deepEqual(state.events.slice(1), ['status']);
  assert.ok(state.stages.includes('validate'));
  assert.equal(state.stages.at(-1), 'done');
  assert.equal(state.context.encodeState.savedMediaId, 'clip');
});

test('Smart Export checks the combined media and thumbnail budget before upload', async () => {
  const state = saveHarness({
    importMedia() { assert.fail('upload exceeded the storage budget'); }
  }, null, 8);
  await state.save();
  assert.equal(state.stages.at(-1), 'error:upload');
  assert.match(state.events[0], /Thiếu bộ nhớ an toàn/);
});

test('video save reuses the current firmware budget after an adapter preflight rejection', async () => {
  const state = saveHarness({
    async importMedia() {
      throw Object.assign(Error('Budget exceeded'), { code: 'STORAGE_FULL', status: 413, isHttpError: false });
    }
  });
  let budgetReads = 0;
  state.context.refreshEncodeStorageLimit = async () => { ++budgetReads; };
  state.context.encodeState.storageBudget = { firmwareProtected: true, allowedUploadBytes: 8 };
  await state.save();
  assert.equal(state.stages.at(-1), 'error:save');
  assert.deepEqual(state.events, ['Budget exceeded']);
  assert.equal(budgetReads, 1);
});

test('ambiguous timeout or storage failure cannot retry the update as a second upload', async () => {
  for (const code of ['TIMEOUT', 'DISCONNECTED', 'STORAGE_FULL', 'STORAGE_ERROR', 'THERMAL_SHUTDOWN']) {
    const state = saveHarness({
      async updateMedia(id) {
        assert.equal(id, 'clip');
        throw Object.assign(Error(code), { code });
      },
      importMedia() { assert.fail('second upload after ambiguous write'); }
    }, 'clip');
    await state.save();
    assert.deepEqual(state.events, [code]);
    assert.equal(state.context.encodeState.savedMediaId, 'clip');
  }
});

test('an explicit missing media error may create a new record', async () => {
  const state = saveHarness({
    async updateMedia() { throw Object.assign(Error('missing'), { status: 404, code: 'NOT_FOUND' }); },
    async importMedia() { return { id: 'new', name: 'replacement.mjpeg' }; }
  }, 'old');
  await state.save();
  assert.equal(state.context.encodeState.savedMediaId, 'new');
});

test('image save only creates a replacement after a confirmed missing media response', async () => {
  const state = { fileName: 'photo.png', sourceMediaId: 'old' };
  let rejection;
  let uploads = 0;
  const context = {
    editorState: state,
    EDITOR_SIZE: 240,
    exportCanvasBlob: async () => new Blob(['PNG']),
    HoloCubeAdapter: {
      async updateMedia(id) { assert.equal(id, 'old'); throw rejection; },
      async importMedia() { ++uploads; return { id: 'new', name: 'photo.png' }; }
    },
    studioFileName: {}
  };
  vm.runInNewContext(section('async function saveStudioImageToMedia(', "document.querySelector('#studioApplyBtn')"), context);
  for (const code of ['TIMEOUT', 'STORAGE_FULL', 'INVALID_JSON', 'THERMAL_SHUTDOWN']) {
    rejection = Object.assign(Error(code), { code });
    await assert.rejects(context.saveStudioImageToMedia(), { code });
    assert.equal(state.sourceMediaId, 'old');
  }
  assert.equal(uploads, 0);
  rejection = Object.assign(Error('Missing'), { status: 404 });
  assert.equal((await context.saveStudioImageToMedia()).record.id, 'new');
  assert.equal(uploads, 1);
});

test('media delete reuses its response and updates the library without additional requests', async () => {
  const status = { activeMediaId: 'other', flash: { itemCount: 1 } };
  const calls = [];
  const context = {
    HoloCubeAdapter: {
      async deleteMedia(id) { calls.push(id); return status; }
    },
    mediaState: {
      activeMediaId: 'deleted', selectedId: 'deleted', confirmDeleteId: 'deleted',
      items: [{ id: 'deleted' }, { id: 'other' }]
    },
    applyTelemetryStatus(response) { assert.equal(response, status); calls.push('status'); },
    renderMediaLibrary() { calls.push('render'); },
    showToast() { calls.push('toast'); }
  };
  vm.runInNewContext(section('async function deleteMediaFromLibrary(', 'async function refreshMediaLibrary('), context);
  await context.deleteMediaFromLibrary('deleted');
  assert.deepEqual(calls, ['deleted', 'status', 'render', 'toast']);
  assert.equal(context.mediaState.items.length, 1);
  assert.equal(context.mediaState.selectedId, 'other');
});

test('rerendering the selected preview coalesces reads and stale replies cannot restore old images', async () => {
  const calls = [];
  const revoked = [];
  const context = {
    AbortController, Uint8Array, Blob,
    URL: {
      createObjectURL(blob) { return `blob:${blob.size}`; },
      revokeObjectURL(url) { revoked.push(url); }
    },
    mediaState: {
      items: [{ id: 'A', kind: 'image' }, { id: 'B', kind: 'image' }],
      selectedId: 'A', previewFrameUrls: []
    },
    mediaView: { hidden: false },
    document: { hidden: false },
    mediaMutationActive: false,
    mediaPreviewName: {}, mediaPreviewImg: {}, mediaPreviewPlaceholder: {}, mediaPreviewDetails: {},
    mediaPreviewPlayBtn: {}, mediaPlaySelectedBtn: {}, mediaEditSelectedBtn: {},
    stopMediaPreviewVideo: () => {},
    detectBlobDeviceFlipY: async () => false,
    seedMediaOrientationCache: () => {},
    mediaOrientationCache: new Map(),
    getItemCacheKey: item => item.id,
    formatShortType: () => 'PNG', formatBytes: String,
    HoloCubeAdapter: {
      fetchMediaBlob(item, signal) {
        return new Promise(resolve => calls.push({ id: item.id, signal, resolve }));
      }
    }
  };
  vm.runInNewContext(section('function clearMediaPreviewFrames(', 'function renderMediaLibrary('), context);
  const pendingA = context.updateMediaPreviewPanel();
  await context.updateMediaPreviewPanel();
  assert.equal(calls.length, 1);
  context.mediaState.selectedId = 'B';
  const pendingB = context.updateMediaPreviewPanel();
  calls[1].resolve(new Blob(['BB']));
  await pendingB;
  assert.equal(calls[0].signal.aborted, true);
  calls[0].resolve(new Blob(['A']));
  await pendingA;
  assert.equal(context.mediaPreviewImg.src, 'blob:2');
  context.clearMediaPreviewFrames();
  assert.deepEqual(revoked, ['blob:2']);
});
