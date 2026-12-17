
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '../web', name), 'utf8');
const app = read('app.js');
const start = app.indexOf("let currentApWebUrl = '';");
const end = app.indexOf('async function refreshNetworkView(', start);
assert.ok(start >= 0 && end > start);

function networkUiContext() {
  const makeEl = () => ({
    value: '', dataset: {}, classList: { toggle() {} },
    removeAttribute(name) { delete this[name]; }
  });
  const context = {};
  for (const id of ['netApIp', 'netApCopyUrlBtn', 'netApSsidInput', 'netApIpSubnet', 'netApIpHost', 'netNotice',
    'netApIpFeedback', 'netApSaveBtn', 'netApResetIpBtn', 'netReconnectBanner', 'netReconnectText', 'netPendingUrl']) {
    context[id] = makeEl();
  }
  vm.runInNewContext(app.slice(start, end), context);
  return context;
}

test('Production and Simulator expose a fixed prefix and two mobile-friendly input fields', () => {
  for (const page of ['index.html', 'sim.html']) {
    const html = read(page);
    const network = html.slice(html.indexOf('id="networkView"'), html.indexOf('<footer class="page-footer">'));
    assert.match(network, /<span class="network-ip-prefix">192\.168\.<\/span>/);
    assert.equal((network.match(/inputmode="numeric"/g) || []).length, 2);
    assert.equal((network.match(/<input\b/g) || []).length, 4);
    assert.doesNotMatch(network, /channel|subnet mask|dhcp|gateway|private \/24|contenteditable/i);
  }
});

test('validates both suffix octets, allows empty editing and normalizes leading zeroes', () => {
  const ui = networkUiContext();
  for (const pair of [['4', '1'], ['24', '10'], ['12', '12'], ['1', '1'], ['255', '254'], ['100', '100'], ['0', '1']]) {
    assert.equal(ui.parseApIpSuffix(...pair).ip, '192.168.' + pair.join('.'));
  }
  assert.equal(ui.parseApIpSuffix('01', '08').ip, '192.168.1.8');
  for (const pair of [['', '4'], ['4', ''], ['256', '2'], ['4', '0'], ['4', '255'], ['-4', '4'],
    ['4.1', '1'], ['a', '1'], ['4', '1!'], ['4', '1\n']]) {
    assert.equal(ui.parseApIpSuffix(...pair).valid, false);
  }
  ui.renderNetworkView({ ap: { active: true, configuredIp: '192.168.4.1' } });
  ui.netApIpHost.value = '';
  assert.equal(ui.updateApIpValidationUi().valid, false);
  assert.equal(ui.netApSaveBtn.disabled, true);
});

test('renders confirmed IP and keeps the pending link separate from configured IP', () => {
  const ui = networkUiContext();
  ui.renderNetworkView({
    ap: { ssid: 'OldCube', configuredIp: '192.168.4.1', ip: '192.168.4.1', active: true,
      defaultIp: '192.168.4.1', pendingRestart: true, pendingIp: '192.168.24.10', pendingSsid: 'CubeLab' }
  });
  assert.equal(ui.netApIp.href, 'http://192.168.4.1');
  assert.equal(ui.netApIpSubnet.value, '4');
  assert.equal(ui.netApIpHost.value, '1');
  assert.equal(ui.netApSaveBtn.disabled, true);
  assert.equal(ui.netPendingUrl.href, 'http://192.168.24.10');
  assert.match(ui.netReconnectText.textContent, /CubeLab.*192\.168\.24\.10/);
  assert.doesNotMatch(ui.netReconnectText.textContent, /đã lưu/i);

  ui.renderNetworkView({
    ap: { ssid: 'CubeLab', configuredIp: '192.168.24.10', defaultIp: '192.168.4.1', active: true,
      pendingRestart: false, notice: 'Đã áp dụng và lưu địa chỉ 192.168.24.10.' }
  });
  assert.equal(ui.netApIp.href, 'http://192.168.24.10');
  assert.equal(ui.netApIpSubnet.value, '24');
  assert.equal(ui.netApIpHost.value, '10');
  assert.equal(ui.netApSsidInput.value, 'CubeLab');
  assert.equal(ui.netApSaveBtn.disabled, false);
  assert.equal(ui.netReconnectBanner.hidden, true);

  vm.runInNewContext('networkDraftDirty = true;', ui);
  ui.netApIpSubnet.value = '';
  ui.renderNetworkView({ ap: { ssid: 'CubeLab', configuredIp: '192.168.24.10', active: false } });
  assert.equal(ui.netApIp.href, 'http://192.168.24.10');
  assert.equal(ui.netApIpSubnet.value, '');
});

test('Simulator stages the same IP contract, rolls back failed apply and restores defaults', async () => {
  const window = {};
  let restart;
  const context = {
    window, TextEncoder,
    setTimeout(fn) { restart = fn; return 1; },
    clearTimeout() { restart = null; }
  };
  vm.runInNewContext(read('mock-api.js'), context);
  const api = window.HoloCubeAPI;
  for (const invalid of ['10.0.0.2', '192.168.256.1', '192.168.1.0', '192.168.1.255', '192.168.4.1\n']) {
    await assert.rejects(api.updateApConfig({ ip: invalid }));
  }
  await assert.rejects(api.updateApConfig({ channel: 11 }));
  const pending = await api.updateApConfig({ ip: '192.168.01.08', ssid: 'CubeLab' });
  assert.equal(pending.ap.saved, false);
  assert.equal(pending.ap.ip, '192.168.4.1');
  assert.equal(pending.ap.configuredIp, '192.168.4.1');
  assert.equal(pending.ap.pendingIp, '192.168.1.8');
  restart();
  const status = await api.getStatus();
  assert.equal(status.apIp, '192.168.1.8');
  assert.equal(status.apConfiguredIp, status.apIp);
  assert.ok(!Object.hasOwn(status, 'apChannel'));
  assert.ok(!Object.hasOwn((await api.getNetworkState()).ap, 'channel'));
  assert.equal((await api.simulateReboot()).ap.configuredIp, '192.168.1.8');

  for (const scenario of ['ap_start_fail', 'save_fail']) {
    await api.setNetworkScenario(scenario);
    assert.equal((await api.updateApConfig({ ip: '192.168.255.254' })).ap.saved, false);
    restart();
    const rolledBack = await api.getNetworkState();
    assert.equal(rolledBack.ap.configuredIp, '192.168.1.8');
    assert.equal(rolledBack.networkTransitionReason, 'AP_ROLLBACK');
  }
  await api.setNetworkScenario('auto');
  assert.equal((await api.resetApDefaultIp()).ap.pendingIp, '192.168.4.1');
  restart();
  assert.equal((await api.getNetworkState()).ap.configuredIp, '192.168.4.1');
  assert.equal((await api.getNetworkState()).ap.ssid, 'CubeLab');
  assert.equal((await api.resetApDefaultIp()).ap.pendingRestart, false);
});

test('Simulator AP idle deadline has one timer and status preserves display and the saved IP', async () => {
  const firmware = fs.readFileSync(path.join(__dirname, '../src/NetworkMode.h'), 'utf8');
  const windowMs = Number(firmware.match(/ApWindowMs = (\d+)/)[1]);
  const timers = new Map();
  let now = 100, nextId = 0;
  const context = {
    window: {}, performance: { now: () => now },
    setTimeout(fn, ms) { const id = ++nextId; timers.set(id, { fn, ms }); return id; },
    clearTimeout(id) { timers.delete(id); }
  };
  vm.runInNewContext(read('mock-api.js'), context);
  const api = context.window.HoloCubeAPI;
  await api.setNetworkScenario('idle_timeout');
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].ms, windowMs);
  now += windowMs / 2;
  const config = await api.getNetworkState();
  assert.equal(config.ap.timeoutRemainingMs, windowMs / 2);
  assert.equal((await api.getStatus()).apTimeoutRemainingMs, config.apTimeoutRemainingMs);
  now += windowMs / 2;
  [...timers.values()][0].fn();
  assert.equal(timers.size, 0);
  const offline = await api.getStatus();
  assert.equal(offline.networkMode, 'DISPLAY');
  assert.equal(offline.wifiRadioOn, false);
  assert.equal(offline.apIp, null);
  assert.equal(offline.apConfiguredIp, config.ap.configuredIp);
  assert.equal(offline.displayOn && offline.playing, true);
  await api.setNetworkScenario('idle_timeout');
  await api.simulateReboot();
  assert.equal(timers.size, 0);
  assert.equal((await api.getStatus()).apClientCount, 1);
});

test('Simulator exposes the firmware FPS presets and marks other valid targets as custom', async () => {
  const firmware = fs.readFileSync(path.join(__dirname, '../src/Playback.cpp'), 'utf8');
  const definitions = firmware.match(/FpsPresets\[\] = \{([\s\S]+?)\n\};/)[1];
  const presets = Object.fromEntries(Array.from(definitions.matchAll(/\{"(\w+)", (\d+)\}/g), m => [m[1], Number(m[2])]));
  assert.equal(Object.keys(presets).length, 5);
  const context = { window: {} };
  vm.runInNewContext(read('mock-api.js'), context);
  const api = context.window.HoloCubeAPI;
  const info = await api.getInfo();
  assert.deepEqual({ ...info.capabilities.supportedFpsRange.presets }, presets);
  for (const [name, fps] of Object.entries(presets)) {
    const status = await api.setPerformanceMode(name);
    assert.equal(status.targetFps, fps);
    assert.equal(status.performanceMode, name);
    assert.equal(status.actualFps, null);
    assert.ok(!Object.hasOwn(status, 'screenTimeoutSec'));
  }
  for (const fps of [10, 13, 30, 39]) assert.equal((await api.setFps(fps)).performanceMode, 'custom');
  await assert.rejects(api.setFps(40.5), { status: 400 });
  await assert.rejects(api.setPerformanceMode('constructor'), { status: 400 });
});
