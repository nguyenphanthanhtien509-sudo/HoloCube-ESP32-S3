const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = name => fs.readFileSync(path.join(__dirname, '../web', name), 'utf8');
const app = source('app.js');
const start = app.indexOf('const dashboardMjpeg =');
const end = app.indexOf('// --- Phase 5:', start);
assert.ok(start >= 0 && end > start);
const section = app.slice(start, end);

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function status(id) {
  return { activeMediaId: id, displayOn: true, playing: true, activeMediaFps: 20, targetFps: 20 };
}

function dashboard() {
  const items = [];
  let blobs = 0;
  const context = vm.createContext({
    AbortController, Uint8Array, Blob,
    overviewView: { hidden: false }, document: { hidden: false },
    previewCustomImage: {},
    performance: { now: () => 0 },
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, PREVIEW_MAX_FPS: 30,
    latestStatusCache: null,
    URL: {
      createObjectURL: () => 'blob:frame',
      revokeObjectURL: () => {}
    },
    window: { HoloCubeEncoder: { parseMjpegFrames: () => [new Uint8Array(1)] } },
    HoloCubeAdapter: {
      getMediaItem(id, signal) {
        const task = deferred();
        items.push({ id, signal, ...task });
        return task.promise;
      },
      fetchMediaBlob() { ++blobs; return new Blob([new Uint8Array(1)]); }
    }
  });
  vm.runInContext(section + '\nthis.state = dashboardMjpeg;', context);
  return { context, items, blobCount: () => blobs };
}

test('changing media aborts the old request and a late rejection cannot evict the new request', async () => {
  const { context, items, blobCount } = dashboard();
  const old = context.syncDashboardMjpeg(status('A'));
  const current = context.syncDashboardMjpeg(status('B'));
  assert.equal(items.length, 2);
  assert.equal(items[0].signal.aborted, true);
  items[0].reject(new Error('late abort'));
  await old;
  await context.syncDashboardMjpeg(status('B'));
  assert.equal(items.length, 2);
  assert.equal(context.state.loadingKey, 'B:0:20');
  items[1].resolve({ id: 'B', fps: 20 });
  await current;
  assert.equal(blobCount(), 1);
  assert.equal(context.state.activeKey, 'B:0:20');
  assert.equal(context.state.loadingKey, null);
});

test('skips hidden previews, cancels on hide and releases state if metadata is missing', async () => {
  const { context, items } = dashboard();
  context.overviewView.hidden = true;
  await context.syncDashboardMjpeg(status('A'));
  assert.equal(items.length, 0);
  context.overviewView.hidden = false;
  const pending = context.syncDashboardMjpeg(status('A'));
  context.document.hidden = true;
  await context.syncDashboardMjpeg(status('A'));
  assert.equal(items[0].signal.aborted, true);
  items[0].resolve(null);
  await pending;
  assert.equal(context.state.loadingKey, null);
  context.document.hidden = false;
  const missing = context.syncDashboardMjpeg(status('A'));
  items[1].resolve(null);
  await missing;
  assert.equal(context.state.loadingKey, null);
});

const bigVideo = {
  id: 'A', fps: 20, sizeBytes: 2000000,
  fileUrl: '/api/media/A/file?v=k', thumbnailUrl: '/api/media/A/thumb?v=k'
};

test('a large uncached video shows its thumbnail and downloads only when requested', async () => {
  const { context, items, blobCount } = dashboard();
  const probes = [];
  context.fetch = async (url, options) => { probes.push([url, options.cache]); return { ok: false }; };
  const first = context.syncDashboardMjpeg(status('A'));
  items[0].resolve(bigVideo);
  await first;
  assert.deepEqual(probes, [['/api/media/A/file?v=k', 'only-if-cached']]);
  assert.equal(blobCount(), 0);
  assert.equal(context.state.posterKey, 'A:0:20');
  assert.equal(context.previewCustomImage.src, '/api/media/A/thumb?v=k');
  await context.syncDashboardMjpeg(status('A'));
  assert.equal(items.length, 1, 'status polls must not refetch while waiting for the user');
  context.state.requestedKey = 'A:0:20';
  const load = context.syncDashboardMjpeg(status('A'));
  items[1].resolve(bigVideo);
  await load;
  assert.equal(blobCount(), 1);
  assert.equal(context.state.activeKey, 'A:0:20');
  assert.equal(context.state.posterKey, null);
});

test('a large video already in the browser cache animates without asking', async () => {
  const { context, items, blobCount } = dashboard();
  context.fetch = async () => ({ ok: true });
  const load = context.syncDashboardMjpeg(status('A'));
  items[0].resolve(bigVideo);
  await load;
  assert.equal(blobCount(), 1);
  assert.equal(context.state.activeKey, 'A:0:20');
});

test('cancels metadata and Blob REST fetch without marking the API disconnected', async () => {
  const pending = [];
  const window = {};
  const context = vm.createContext({
    window, AbortController, DOMException, FormData, Blob, setTimeout, clearTimeout,
    fetch(url, options) {
      if (url === '/api/status') {
        return Promise.resolve(new Response('{"playing":true,"displayOn":true,"uptimeSeconds":1}'));
      }
      return new Promise((_, reject) => {
        pending.push({ url, signal: options.signal });
        options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
      });
    }
  });
  vm.runInContext(source('api-adapter.js'), context);
  const adapter = window.HoloCubeAdapter;
  await adapter.getStatus();
  assert.equal(adapter.isHardwareConnected(), true);
  const cancel = new AbortController();
  const metadata = adapter.getMediaItem('A', cancel.signal);
  const blob = adapter.fetchMediaBlob({ id: 'A' }, cancel.signal);
  cancel.abort();
  await assert.rejects(metadata, { name: 'AbortError' });
  await assert.rejects(blob, { name: 'AbortError' });
  assert.equal(pending.length, 2);
  assert.ok(pending.every(request => request.signal.aborted));
  assert.equal(adapter.isHardwareConnected(), true);
});
