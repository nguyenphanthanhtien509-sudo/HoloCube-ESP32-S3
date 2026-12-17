const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../web/app.js'), 'utf8');
const start = app.indexOf('let telemetryPollTimerId');
const end = app.indexOf('function switchView(', start);
assert.ok(start >= 0 && end > start);

function harness(getStatus, renderStatus = () => {}) {
  const timers = new Map();
  const visibility = {};
  const windowEvents = {};
  const transportErrors = [];
  const indicators = [];
  let timerId = 0;
  const context = {
    AbortController,
    document: { hidden: false, addEventListener: (name, fn) => { visibility[name] = fn; } },
    window: { addEventListener: (name, fn) => { windowEvents[name] = fn; } },
    overviewView: { hidden: false },
    HoloCubeAdapter: { getStatus, getTransportMode: () => 'rest' },
    renderStatus,
    console: { error: () => {} },
    mediaState: {},
    renderFlashStorageTelemetry: () => {},
    formatBytes: String,
    cancelDashboardMjpegLoad: () => {},
    updateTransportIndicators: (ok, error, _sim, issue) => {
      transportErrors.push(error);
      indicators.push({ ok, issue });
    },
    setTimeout(fn, delay) { const id = ++timerId; timers.set(id, { fn, delay }); return id; },
    clearTimeout(id) { timers.delete(id); }
  };
  vm.runInNewContext(app.slice(start, end), context);
  return {
    context, timers, visibility, windowEvents, transportErrors, indicators,
    async next() {
      assert.equal(timers.size, 1, 'expected exactly one poll timer');
      const [id, {fn}] = timers.entries().next().value;
      timers.delete(id);
      await fn();
    }
  };
}

const fakeStatus = { flash: { firmwareBytes: 1030496 }, thermalState: 'NORMAL' };

test('offline transport stops after three failed polls and explicit retry resumes', async () => {
  let attempts = 0, reachable = false;
  const state = harness(async () => {
    ++attempts;
    if (reachable) return fakeStatus;
    throw Object.assign(Error('Offline'), { code: 'DISCONNECTED' });
  });
  state.context.scheduleTelemetryPolling();
  const backoff = [];
  for (let i = 0; i < 3; ++i) {
    backoff.push([...state.timers.values()][0].delay);
    await state.next();
  }
  assert.equal(attempts, 3);
  assert.deepEqual(backoff, [5000, 10000, 15000]);
  state.context.scheduleTelemetryPolling();
  assert.equal(state.timers.size, 0);
  reachable = true;
  assert.equal(await state.context.resumeTelemetry(), fakeStatus);
  assert.equal(state.timers.size, 1);
  assert.equal(attempts, 4);
});

test('explicit thermal 503 parks passive polling immediately', async () => {
  const state = harness(async () => {
    throw Object.assign(Error('Shutting down'), { code: 'THERMAL_SHUTDOWN', status: 503 });
  });
  state.context.scheduleTelemetryPolling();
  await state.next();
  assert.equal(state.timers.size, 0);
  assert.deepEqual(state.transportErrors, ['Shutting down']);
  assert.deepEqual(state.indicators, [{ ok: false, issue: 'thermal' }]);
});

test('a lone timeout is checking, a valid status recovers, and sustained transport failures are offline', async () => {
  const unavailable = Object.assign(new Error('ESP32 timeout'), { code: 'TIMEOUT' });
  const values = [fakeStatus, unavailable, fakeStatus, unavailable, unavailable];
  const state = harness(async () => {
    const value = values.shift();
    if (value instanceof Error) throw value;
    return value;
  });
  assert.equal(await state.context.refreshStatus(), fakeStatus);
  for (let i = 0; i < 4; ++i) await state.next();
  assert.deepEqual(state.indicators, [
    { ok: true, issue: undefined }, { ok: false, issue: 'checking' },
    { ok: true, issue: undefined }, { ok: false, issue: 'checking' },
    { ok: false, issue: '' }
  ]);
});

test('REST replies and Dashboard exceptions get distinct states', async () => {
  const unavailable = Object.assign(new Error('HTTP 503'), { status: 503, code: 'NETWORK_TRANSITION' });
  const state = harness(async () => { throw unavailable; });
  state.context.scheduleTelemetryPolling();
  await state.next();
  await state.next();
  assert.deepEqual(state.indicators, [{ ok: false, issue: 'api' }, { ok: false, issue: 'api' }]);
  const renderFailure = harness(async () => fakeStatus, () => { throw new ReferenceError('perfSparkline'); });
  assert.equal(await renderFailure.context.refreshStatus(), fakeStatus);
  assert.deepEqual(renderFailure.indicators, [{ ok: true, issue: 'ui' }]);
});

test('a media mutation cancels an in-flight status request and pauses new polls', async () => {
  let calls = 0;
  let pendingSignal;
  const state = harness(signal => {
    if (++calls > 1) return Promise.resolve(fakeStatus);
    pendingSignal = signal;
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
  });
  const pending = state.context.refreshStatus();
  assert.equal(state.context.beginMediaMutation(), true);
  assert.equal(state.context.beginMediaMutation(), false);
  assert.equal(pendingSignal.aborted, true);
  assert.equal(await pending, null);
  assert.equal(await state.context.refreshStatus(), null);
  assert.equal(state.timers.size, 0);
  state.context.finishMediaMutation();
  assert.equal(await state.context.refreshStatus(), fakeStatus);
  assert.equal(calls, 2);
  assert.equal(state.timers.size, 1);
});

test('hiding a tab aborts an in-flight poll without counting a failure', async () => {
  let calls = 0, signal;
  const state = harness((inputSignal) => {
    ++calls;
    if (calls > 1) return Promise.resolve(fakeStatus);
    signal = inputSignal;
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
  });
  state.context.scheduleTelemetryPolling();
  const pending = state.next();
  state.context.document.hidden = true;
  state.visibility.visibilitychange();
  await pending;
  assert.equal(signal.aborted, true);
  assert.deepEqual(state.transportErrors, []);
  assert.equal(state.timers.size, 0);
  state.context.document.hidden = false;
  assert.equal(await state.context.resumeTelemetry(), fakeStatus);
  assert.equal(calls, 2);
  assert.equal(state.timers.size, 1);
});

test('real REST adapter propagates shutdown and forwards abort to fetch', async () => {
  const realAdapter = fs.readFileSync(path.join(__dirname, '../web/api-adapter.js'), 'utf8');
  const context = { window: {}, AbortController, FormData, setTimeout, clearTimeout };
  let request;
  context.fetch = async (path, options) => {
    assert.equal(path, '/api/status');
    request = options;
    return new Response(JSON.stringify({ code: 'THERMAL_SHUTDOWN', error: 'Shutting down' }), { status: 503 });
  };
  vm.runInNewContext(realAdapter, context);
  const adapter = context.window.HoloCubeAdapter;
  const state = harness(signal => adapter.getStatus(signal));
  state.context.scheduleTelemetryPolling();
  await state.next();
  assert.equal(request.method, 'GET');
  assert.equal(state.timers.size, 0);
  assert.deepEqual(state.transportErrors, ['Shutting down']);

  context.fetch = (_path, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  });
  const caller = new AbortController();
  const active = adapter.getStatus(caller.signal);
  caller.abort();
  await assert.rejects(active, {name: 'AbortError'});
});

test('same-origin REST adapter distinguishes status schema, JSON, HTTP and transport failures', async () => {
  const realAdapter = fs.readFileSync(path.join(__dirname, '../web/api-adapter.js'), 'utf8');
  const context = { window: {}, AbortController, FormData, setTimeout, clearTimeout };
  const responses = [
    new Response(JSON.stringify({ playing: true, displayOn: true, uptimeSeconds: 1 })),
    new Response('<html>Captive portal</html>'),
    new Response('{"connected":true}'),
    new Response('<html>Service unavailable</html>', { status: 503 }),
    new TypeError('network'),
    new TypeError('network')
  ];
  context.fetch = async (path, { cache }) => {
    assert.equal(path, '/api/status');
    assert.equal(cache, 'no-store');
    const response = responses.shift();
    if (response instanceof Error) throw response;
    return response;
  };
  vm.runInNewContext(realAdapter, context);
  const adapter = context.window.HoloCubeAdapter;
  assert.equal((await adapter.getStatus()).uptimeSeconds, 1);
  await assert.rejects(adapter.getStatus(), { code: 'INVALID_JSON', status: 200 });
  await assert.rejects(adapter.getStatus(), { code: 'INVALID_STATUS', status: 200 });
  await assert.rejects(adapter.getStatus(), { code: 'HTTP_ERROR', status: 503 });
  await assert.rejects(adapter.getStatus(), { code: 'DISCONNECTED' });
  assert.equal(adapter.isHardwareConnected(), true);
  await assert.rejects(adapter.getStatus(), { code: 'DISCONNECTED' });
  assert.equal(adapter.isHardwareConnected(), false);
});

test('an adapter timeout keeps its own error code and the existing deadline', async () => {
  const realAdapter = fs.readFileSync(path.join(__dirname, '../web/api-adapter.js'), 'utf8');
  let expire;
  const context = {
    window: {}, AbortController, FormData, clearTimeout() {},
    setTimeout(fn, ms) { assert.equal(ms, 8000); expire = fn; },
    fetch(_path, { signal }) {
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      });
    }
  };
  vm.runInNewContext(realAdapter, context);
  const reply = context.window.HoloCubeAdapter.getStatus();
  expire();
  await assert.rejects(reply, { code: 'TIMEOUT' });
});

test('thermal dashboard displays the device threshold and distinguishes raw from filtered', () => {
  const temperature = {}, threshold = {};
  const elements = { '#temperatureValue': temperature, '#thermalShutdownThresholdValue': threshold };
  const context = { document: { querySelector: selector => elements[selector] } };
  const first = app.indexOf('function renderTemperature(');
  const last = app.indexOf('\nfunction ', first + 1);
  assert.ok(first >= 0 && last > first);
  vm.runInNewContext(app.slice(first, last), context);
  context.renderTemperature({ temperature: 78.2, temperatureRaw: 84.9, thermalShutdownThreshold: 85 });
  assert.equal(temperature.innerHTML, '78.2°<span>C</span>');
  assert.match(temperature.title, /84\.9/);
  assert.equal(threshold.textContent, '85 °C (raw)');

  context.renderTemperature({ temperature: null, temperatureRaw: null, thermalShutdownThreshold: 80 });
  assert.equal(temperature.textContent, 'N/A');
  assert.equal(temperature.title, '');
  assert.equal(threshold.textContent, '80 °C (raw)');
  context.renderTemperature({});
  assert.equal(threshold.textContent, '—');
});

test('the simulator uses the threshold generated from the firmware policy', async () => {
  const policy = fs.readFileSync(path.join(__dirname, '../src/ThermalPolicy.h'), 'utf8');
  const match = policy.match(/^#define HOLOCUBE_N4R2_THERMAL_SHUTDOWN_C ([\d.]+)f\s*$/m);
  assert.ok(match);
  const context = { window: {} };
  for (const file of ['thermal-config.js', 'mock-api.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../web', file), 'utf8'), context);
  }
  const status = await context.window.HoloCubeAPI.getStatus();
  assert.equal(status.thermalShutdownThreshold, Number(match[1]));
  assert.equal(status.temperatureSensorValid, false);
  assert.equal(status.temperature, null);
  assert.equal(status.temperatureRaw, null);
});

test('upload fetch and XHR classify the same HTTP and malformed JSON responses', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../web/api-adapter.js'), 'utf8');
  const paths = [];
  let status, body;
  class MockXhr extends EventTarget {
    open(method, url) { paths.push([method, url]); }
    setRequestHeader() {}
    send(form) {
      assert.ok(form.get('file') instanceof Blob);
      this.status = status;
      this.responseText = body;
      this.dispatchEvent(new Event('load'));
    }
  }
  const context = {
    window: {}, FormData, AbortController, setTimeout, clearTimeout, XMLHttpRequest: MockXhr,
    fetch(url, options) {
      if (url === '/api/storage' && options.method === 'GET') {
        return Promise.resolve(new Response('{"maxUploadBytes":100}'));
      }
      paths.push([options.method, url]);
      assert.ok(options.body.get('file') instanceof Blob);
      return Promise.resolve(new Response(body, { status }));
    }
  };
  vm.runInNewContext(source, context);
  const adapter = context.window.HoloCubeAdapter;
  const media = { name: 'shot.png', blob: new Blob(['png']) };
  const progress = [];
  const upload = { onProgress: event => progress.push(event.stage) };
  status = 413;
  body = '<html>Request too large</html>';
  await assert.rejects(adapter.importMedia(media), { code: 'STORAGE_FULL', status: 413, isHttpError: true });
  await assert.rejects(adapter.updateMedia('clip 1', media, upload), { code: 'STORAGE_FULL', status: 413, isHttpError: true });
  status = 200;
  body = '<html>Unexpected reply</html>';
  await assert.rejects(adapter.importMedia(media), { code: 'INVALID_JSON', status: 200 });
  await assert.rejects(adapter.updateMedia('clip 1', media, upload), { code: 'INVALID_JSON', status: 200 });
  assert.deepEqual(progress, []);
  body = '{"id":"clip 1"}';
  assert.equal((await adapter.updateMedia('clip 1', media, upload)).id, 'clip 1');
  assert.deepEqual(progress, ['done']);
  assert.deepEqual(paths, [
    ['POST', '/api/media'], ['POST', '/api/media/clip%201'],
    ['POST', '/api/media'], ['POST', '/api/media/clip%201'], ['POST', '/api/media/clip%201']
  ]);
});

test('Studio reads one storage snapshot and honors a zero firmware budget', async () => {
  const budgetStart = app.indexOf('function computeNormalizedStorageBudget(');
  const budgetEnd = app.indexOf('\nfunction ', budgetStart + 1);
  const refreshStart = app.indexOf('async function refreshEncodeStorageLimit(');
  const refreshEnd = app.indexOf('\nfunction ', refreshStart + 1);
  assert.ok(budgetStart >= 0 && refreshStart >= 0);
  const storage = { maxUploadBytes: 100, safeUploadBudgetBytes: 0, usedBytes: 500 };
  let requests = 0;
  const context = {
    SmartExport: null,
    HoloCubeAdapter: { async getStorage() { ++requests; return storage; } }
  };
  context.syncEncodeStorageLimit = value => assert.equal(context.computeNormalizedStorageBudget(value).allowedUploadBytes, 0);
  vm.runInNewContext(app.slice(budgetStart, budgetEnd) + '\n' + app.slice(refreshStart, refreshEnd), context);
  assert.equal(await context.refreshEncodeStorageLimit(), storage);
  assert.equal(requests, 1);
});

function restAdapter(fetch) {
  const source = fs.readFileSync(path.join(__dirname, '../web/api-adapter.js'), 'utf8');
  const context = { window: {}, FormData, DOMException, AbortController, setTimeout, clearTimeout, fetch };
  vm.runInNewContext(source, context);
  return context.window.HoloCubeAdapter;
}

test('REST preflight guards image create and binary video update with one combined budget', async () => {
  const requests = [];
  const api = restAdapter(async (url, { method }) => {
    requests.push([method, url]);
    assert.equal(url, '/api/storage');
    return Response.json({ maxUploadBytes: 12, safeUploadBudgetBytes: 8 });
  });
  const image = { name: 'photo.png', blob: new Blob(['123456789']) };
  const video = { name: 'demo.mjpeg', blob: new Blob(['12345']), thumbnailBlob: new Blob(['6789']) };
  await assert.rejects(api.importMedia(image), { code: 'STORAGE_FULL', status: 413, isHttpError: false });
  await assert.rejects(api.updateMedia('clip', video, { onProgress() {} }), { code: 'STORAGE_FULL', status: 413 });
  assert.deepEqual(requests, [['GET', '/api/storage']]);
});

test('REST refreshes upload budget after save and uses delete status instead of an older in-flight read', async () => {
  const requests = [];
  let replyToOldStorage;
  let budget = 10;
  const api = restAdapter(async (url, { method }) => {
    requests.push([method, url]);
    if (method === 'DELETE') return Response.json({ flash: { maxUploadBytes: 10 } });
    if (method === 'POST') {
      budget = 0;
      return Response.json({ id: 'photo' }, { status: 201 });
    }
    assert.equal(url, '/api/storage');
    if (replyToOldStorage === null) return new Promise(resolve => { replyToOldStorage = resolve; });
    return Response.json({ maxUploadBytes: budget });
  });
  const payload = { name: 'photo.png', blob: new Blob(['12345']) };
  assert.equal((await api.importMedia(payload)).id, 'photo');
  await assert.rejects(api.importMedia(payload), { code: 'STORAGE_FULL', status: 413 });
  replyToOldStorage = null;
  const stale = api.getStorage();
  assert.equal((await api.deleteMedia('photo')).flash.maxUploadBytes, 10);
  replyToOldStorage(Response.json({ maxUploadBytes: 0 }));
  await stale;
  assert.equal((await api.importMedia(payload)).id, 'photo');
  assert.deepEqual(requests, [
    ['GET', '/api/storage'], ['POST', '/api/media'], ['GET', '/api/storage'],
    ['GET', '/api/storage'], ['DELETE', '/api/media/photo'], ['POST', '/api/media']
  ]);
});

test('upload uses the firmware response when capacity is unavailable and respects thermal rejection', async () => {
  const calls = [];
  let thermal = false;
  const api = restAdapter(async (url, { method }) => {
    calls.push(method);
    if (url === '/api/storage') {
      return Response.json({ code: thermal ? 'THERMAL_SHUTDOWN' : 'STORAGE_UNAVAILABLE' }, { status: 503 });
    }
    return Response.json({ code: 'STORAGE_FULL', error: 'Device rejected upload' }, { status: 413 });
  });
  const payload = { name: 'photo.png', blob: new Blob(['png']) };
  await assert.rejects(api.importMedia(payload), { code: 'STORAGE_FULL', message: 'Device rejected upload' });
  thermal = true;
  await assert.rejects(api.importMedia(payload), { code: 'THERMAL_SHUTDOWN' });
  assert.deepEqual(calls, ['GET', 'POST', 'GET']);
});
