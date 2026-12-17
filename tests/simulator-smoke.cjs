const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

const web = path.resolve(__dirname, '../web');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const production = process.argv.includes('--production');
const missingSmartExport = process.argv.includes('--without-smart-export');
const studioVideo = process.argv.includes('--studio-video');
const desktop = process.argv.includes('--desktop');
const entry = production ? '/index.html' : '/sim.html';
const chrome = process.argv.slice(2).find(arg => !arg.startsWith('--')) ||
  path.join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft/Edge/Application/msedge.exe');

function probeProduction() {
  const errors = [];
  addEventListener('error', event => { if (event.message) errors.push(event.message); });
  addEventListener('unhandledrejection', event => errors.push(String(event.reason)));
  addEventListener('load', () => setTimeout(async () => {
    const adapter = window.HoloCubeAdapter;
    const probe = { errors, mode: adapter.getTransportMode(), smartExport: !!window.HoloCubeSmartExport };
    try {
      document.querySelector('.nav-item[data-view="network"]').click();
      const status = await adapter.getStatus();
      probe.apIp = status.apIp;
      const deadline = performance.now() + 1000;
      while (!document.querySelector('#netApIp').textContent.includes(status.apIp) && performance.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      probe.networkIp = document.querySelector('#netApIp').textContent;
      probe.sidebar = document.querySelector('#apAddress').textContent.includes(status.apIp);
      probe.dashboard = document.querySelector('#overviewApIpValue').textContent === status.apIp;
      probe.footerLink = document.querySelector('#netApIp').getAttribute('href');
      probe.prefix = document.querySelector('.network-ip-prefix').textContent;
    } catch (error) {
      errors.push(String(error));
    }
    probe.banner = document.querySelector('#connectionBanner').hidden
      ? null : document.querySelector('#connectionBannerMsg').textContent;
    probe.live = document.querySelector('#liveModeLabel').textContent;
    document.documentElement.dataset.smoke = encodeURIComponent(JSON.stringify(probe));
  }, 250));
}

function probe() {
  const errors = [];
  addEventListener('error', event => { if (event.message) errors.push(event.message); });
  addEventListener('unhandledrejection', event => errors.push(String(event.reason)));
  addEventListener('load', () => setTimeout(async () => {
    const visited = [];
    const checkView = mode => {
      document.querySelector('.nav-item[data-view="' + mode + '"]')?.click();
      visited.push(document.querySelector('.nav-item.is-active')?.dataset.view);
    };
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const adapter = window.HoloCubeAdapter;
    const info = { errors, visited, width: innerWidth, mode: adapter?.getTransportMode() };
    try {
      const reef = document.querySelector('#aquariumPreview');
      const reefVisible = () => reef.getBoundingClientRect().width > 0;
      info.defaultReef = reefVisible() && document.querySelector('#previewTitle').textContent === 'Hồ cá';
      checkView('studio');
      document.querySelector('#studioSampleBtn').click();
      for (let i = 0; i < 12 && !document.querySelector('#studioFileName')?.textContent.includes('holo-sample'); ++i) {
        await wait(100);
      }
      document.querySelector('#studioSaveMediaBtn').click();
      let saved;
      for (let i = 0; i < 12 && !saved; ++i) {
        await wait(100);
        saved = (await adapter.listMedia()).find(item => item.name.includes('holo-sample'));
      }
      if (!saved) throw new Error('Studio save: ' + document.querySelector('#studioFileName')?.textContent +
        ' / ' + document.querySelector('#toast')?.textContent);
      info.studio = [saved.width, saved.height];
      const blob = await adapter.fetchMediaBlob(saved);
      info.previewBytes = blob?.size || 0;
      await adapter.setBrightness(61);
      await adapter.setFps(35);
      await adapter.setDisplay(false);
      const status = await adapter.getStatus();
      info.display = [status.brightness, status.targetFps, status.displayOn];
      info.thermalLimit = status.thermalShutdownThreshold;
      await adapter.setDisplay(true);
      checkView('media');
      checkView('playlist');
      const playlist = await adapter.createPlaylist({ name: 'RC2 simulator', imageDurationSec: 300 });
      info.playlistDuration = playlist.imageDurationSec;
      await adapter.updatePlaylist(playlist.id, { items: [{ entryId: 'studio', mediaId: saved.id }] });
      const playing = await adapter.startPlaylist(playlist.id);
      info.playlist = playing.activePlaylistId === playlist.id && playing.activeMediaId === saved.id;
      await adapter.stopPlaylist();
      document.querySelector('.nav-item[data-view="overview"]').click();
      const aquarium = document.querySelector('#aquariumButton');
      const title = () => document.querySelector('#previewTitle').textContent;
      const settle = async pressed => {
        for (let i = 0; i < 40 && (aquarium.disabled || aquarium.getAttribute('aria-pressed') !== pressed); ++i) await wait(50);
        const state = await adapter.getStatus();
        return [aquarium.hidden, aquarium.getAttribute('aria-pressed'), state.activeMediaKind, state.activeMediaId === saved.id,
          title() === 'Live Aquarium'];
      };
      await adapter.selectMedia(saved.id);
      aquarium.click();
      info.aquariumOn = await settle('true');
      const frame = reef.toDataURL();
      await wait(250);
      info.reefMoving = reefVisible() && frame !== reef.toDataURL();
      aquarium.click();
      info.aquariumOff = await settle('false');
      info.reefHidden = !reefVisible();
      checkView('media');
      const savedCard = () => document.querySelector(`[data-media-id="${CSS.escape(saved.id)}"]`);
      for (let i = 0; i < 12 && !savedCard(); ++i) await wait(100);
      savedCard()?.querySelector('.media-card-actions .is-danger')?.click();
      savedCard()?.querySelector('.media-inline-box .is-danger')?.click();
      for (let i = 0; i < 12 && savedCard(); ++i) await wait(100);
      info.deleted = !savedCard() && !(await adapter.listMedia()).some(item => item.id === saved.id);
      checkView('network');
      info.apIp = (await adapter.getNetworkState()).ap.ip;
      checkView('overview');
    } catch (error) {
      errors.push(String(error));
    }
    await wait(250);
    info.thermalBadge = document.querySelector("#thermalShutdownThresholdValue")?.textContent;
    info.overflow = document.documentElement.scrollWidth > innerWidth + 1;
    document.documentElement.dataset.smoke = encodeURIComponent(JSON.stringify(info));
  }, 250));
}

function probeStudioVideo() {
  const errors = [];
  addEventListener('error', event => { if (event.message) errors.push(event.message); });
  addEventListener('unhandledrejection', event => errors.push(String(event.reason)));
  addEventListener('load', async () => {
    const results = { errors, formats: [], unsupported: [] };
    const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
    const q = selector => document.querySelector(selector);
    const until = async (check, label, ms = 3500) => {
      const deadline = performance.now() + ms;
      do {
        if (check()) return;
        await delay(40);
      } while (performance.now() < deadline);
      throw new Error(label + ' / ' + q('#toast')?.textContent);
    };
    const record = async (canvas, mime, name) => {
      const stream = canvas.captureStream(20);
      const recorder = new MediaRecorder(stream, { mimeType: mime });
      const chunks = [];
      recorder.ondataavailable = event => chunks.push(event.data);
      const stopped = new Promise((resolve, reject) => {
        recorder.onstop = resolve;
        recorder.onerror = reject;
      });
      recorder.start();
      const ctx = canvas.getContext('2d');
      let index = 0;
      const paint = setInterval(() => {
        ctx.fillStyle = (++index & 1) ? '#ee2828' : '#e92828';
        ctx.fillRect(0, 0, 12, 12); // A new source frame without changing the test pixels.
      }, 35);
      try {
        await delay(500);
        recorder.stop();
        await stopped;
        return new File(chunks, name, { type: mime });
      } finally {
        clearInterval(paint);
        stream.getTracks().forEach(track => track.stop());
      }
    };
    const select = (file, drop = false) => {
      const files = new DataTransfer();
      files.items.add(file);
      if (drop) {
        q('#studioDropzone').dispatchEvent(new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true }));
      } else {
        const input = q('#studioFileInput');
        input.files = files.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        if (input.value) throw new Error('File input was not cleared for reselection');
      }
    };
    const editor = q('#editorCanvas');
    const editorContext = editor.getContext('2d');
    const hasFrame = () => {
      const top = editorContext.getImageData(120, 60, 1, 1).data;
      const bottom = editorContext.getImageData(120, 180, 1, 1).data;
      return top[0] > top[2] + 70 && bottom[2] > bottom[0] + 70;
    };
    try {
      q('.nav-item[data-view="studio"]').click();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 160;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ee2828';
      ctx.fillRect(0, 0, 160, 80);
      ctx.fillStyle = '#2244ee';
      ctx.fillRect(0, 80, 160, 80);
      ctx.fillStyle = '#acacac';
      ctx.fillRect(10, 60, 18, 20);
      for (const [type, name] of [['image/png', 'asymmetric.png'], ['image/jpeg', 'asymmetric.jpg']]) {
        const data = await new Promise(resolve => canvas.toBlob(resolve, type, 0.95));
        select(new File([data], name, { type }), type === 'image/jpeg');
        await until(() => q('#studioFileName').textContent === name && hasFrame(), 'Image canvas ' + name);
        results.formats.push(type);
      }
      const pixel = (x, y) => [...editorContext.getImageData(x, y, 1, 1).data];
      const updateRange = (selector, value) => {
        const el = q(selector);
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      q('#studioRotateRight').click();
      await until(() => pixel(60, 120)[2] > pixel(60, 120)[0] + 70 &&
        pixel(180, 120)[0] > pixel(180, 120)[2] + 70, 'Rotate renders a quarter turn');
      q('#studioRotateLeft').click();
      await until(hasFrame, 'Reverse rotation');
      q('#studioFlipY').click();
      await until(() => pixel(120, 60)[2] > pixel(120, 60)[0] + 70, 'Manual flip changes canvas');
      q('#studioFlipY').click();
      await until(hasFrame, 'Reverse manual flip');

      const baseColor = pixel(120, 60).join(',');
      q('#studioPresetGroup [data-preset="cyan"]').click();
      await until(() => pixel(120, 60).join(',') !== baseColor, 'Color profile changes canvas');
      q('#studioPresetGroup [data-preset="none"]').click();
      await until(() => pixel(120, 60).join(',') === baseColor, 'Reset color profile');
      const edge = () => [...editorContext.getImageData(10, 86, 38, 20).data].join(',');
      const baseEdge = edge();
      updateRange('#studioSharpness', '100');
      await until(() => edge() !== baseEdge, 'Sharpness changes the canvas edge');
      updateRange('#studioSharpness', '0');
      const rgb565 = q('#studioRgb565Toggle');
      rgb565.checked = true;
      rgb565.dispatchEvent(new Event('change', { bubbles: true }));
      await until(() => pixel(120, 60).join(',') !== baseColor, 'RGB565 preview changes canvas');
      rgb565.checked = false;
      rgb565.dispatchEvent(new Event('change', { bubbles: true }));

      const wide = document.createElement('canvas');
      wide.width = 160;
      wide.height = 80;
      wide.getContext('2d').drawImage(canvas, 0, 0, 160, 80);
      const cropSource = await new Promise(resolve => wide.toBlob(resolve, 'image/png'));
      select(new File([cropSource], 'wide.png', { type: 'image/png' }));
      await until(() => q('#studioFileName').textContent === 'wide.png' && pixel(120, 30)[0] < 10 &&
        pixel(120, 100)[0] > 150, 'Contain adds letterbox');
      q('#studioFitGroup [data-fit="cover"]').click();
      await until(() => pixel(120, 30)[0] > 150, 'Cover crops and fills letterbox');
      q('#studioFitGroup [data-fit="contain"]').click();
      results.editorTools = true;

      for (const [mime, name] of [['video/webm;codecs=vp8', 'acceptance.webm'], ['video/mp4', 'acceptance.mp4']]) {
        if (!MediaRecorder.isTypeSupported(mime)) {
          results.unsupported.push(mime);
          continue;
        }
        const source = await record(canvas, mime, name);
        select(source);
        await until(() => q('#studioFileName').textContent === name && hasFrame() &&
          !q('#encodeStartBtn').closest('[hidden]'), 'First paused video frame ' + name);
        const oldSource = editorState.sourceImage;
        select(source);
        await until(() => editorState.sourceImage !== oldSource && q('#studioFileName').textContent === name && hasFrame(),
          'Same file reselected ' + name);
        results.formats.push(mime);
      }
      q('#studioZoom').value = '120';
      q('#studioZoom').dispatchEvent(new Event('input', { bubbles: true }));
      q('#menuButton').click();
      const opened = q('#sidebar').classList.contains('is-open');
      q('#sidebarBackdrop').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
      q('#sidebarBackdrop').click();
      results.sidebar = opened && !q('#sidebar').classList.contains('is-open') && q('#studioZoom').value === '120';
      q('#studioZoom').value = '100';
      q('#studioZoom').dispatchEvent(new Event('input', { bubbles: true }));
      q('#encodeStartBtn').click();
      await until(() => encodeState.result && !encodeState.resultStale && !encodeState.encoding,
        'MJPEG encode', 8000);
      const bytes = new Uint8Array(await encodeState.result.blob.arrayBuffer());
      const frames = window.HoloCubeEncoder.parseMjpegFrames(bytes);
      const image = await createImageBitmap(new Blob([frames[0]], { type: 'image/jpeg' }));
      canvas.width = canvas.height = 240;
      ctx.drawImage(image, 0, 0);
      image.close();
      const exportedTop = ctx.getImageData(120, 60, 1, 1).data;
      const exportedBottom = ctx.getImageData(120, 180, 1, 1).data;
      results.flip = hasFrame() && exportedTop[2] > exportedTop[0] + 70 &&
        exportedBottom[0] > exportedBottom[2] + 70 && window.HoloCubeSmartExport.detectMediaDeviceFlipY(bytes);
      results.frames = frames.length;
      q('#encodeSaveMediaBtn').click();
      const adapter = window.HoloCubeAdapter;
      const started = performance.now();
      let clip;
      while (!clip && performance.now() - started < 3500) {
        clip = (await adapter.listMedia()).find(item => item.kind === 'video');
        if (!clip) await delay(40);
      }
      if (!clip) throw new Error('Save MJPEG / ' + q('#toast')?.textContent);
      results.play = (await adapter.selectMedia(clip.id)).activeMediaId === clip.id;
      await adapter.deleteMedia(clip.id);
      results.deleted = !(await adapter.listMedia()).some(item => item.id === clip.id);
    } catch (error) {
      errors.push(String(error));
    }
    document.documentElement.dataset.smoke = encodeURIComponent(JSON.stringify(results));
  }, { once: true });
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function readProbe(child, profile) {
  let socket, launchError;
  child.once('error', error => { launchError = error; });
  const deadline = Date.now() + (studioVideo ? 30000 : 12000);
  try {
    let debuggerUrl;
    while (!debuggerUrl && Date.now() < deadline) {
      if (launchError || child.exitCode !== null) throw launchError || new Error('Browser exited early');
      try {
        const port = (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0];
        const response = await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(1000) });
        debuggerUrl = (await response.json()).find(item => item.url.endsWith(entry))?.webSocketDebuggerUrl;
      } catch (_) { /* The local browser is still starting. */ }
      if (!debuggerUrl) await delay(100);
    }
    assert.ok(debuggerUrl, 'Browser DevTools target was not available');
    socket = new WebSocket(debuggerUrl);
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('DevTools open timeout')), 2000);
      socket.addEventListener('open', () => { clearTimeout(timeout); resolve(); }, { once: true });
      socket.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('DevTools socket error')); }, { once: true });
    });
    let id = 0;
    while (Date.now() < deadline) {
      const request = ++id;
      const result = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          socket.removeEventListener('message', onMessage);
          reject(new Error('DevTools reply timeout'));
        }, 1500);
        function onMessage(event) {
          const data = JSON.parse(event.data);
          if (data.id !== request) return;
          clearTimeout(timeout);
          socket.removeEventListener('message', onMessage);
          if (data.error) reject(new Error(data.error.message));
          else resolve(data.result.result.value);
        }
        socket.addEventListener('message', onMessage);
        socket.send(JSON.stringify({
          id: request, method: 'Runtime.evaluate',
          params: { expression: 'document.documentElement.dataset.smoke', returnByValue: true }
        }));
      });
      if (result) return JSON.parse(decodeURIComponent(result));
      await delay(100);
    }
    throw new Error('Page did not complete the simulator probe');
  } finally {
    socket?.close();
    child.kill();
  }
}

(async () => {
  const dir = path.join(__dirname, '../.pio/host-tests');
  await fs.mkdir(dir, { recursive: true });
  const profile = await fs.mkdtemp(path.join(dir, 'simulator-'));
  const firmware = await fs.readFile(path.resolve(__dirname, '../src/Http.cpp'), 'utf8');
  const allowed = new Set(Array.from(firmware.matchAll(/\{"(\/[^"]*)", "\/[^"]+\.gz",/g), match => match[1]));
  const apIp = '192.168.24.10';
  const api = new Map([
    ['/api/status', {
      board: 'ESP32-S3 N4R2', playing: true, displayOn: true, brightness: 82, targetFps: 40,
      actualFps: 35, uptimeSeconds: 42, networkMode: 'CONFIG', apIp, apConfiguredIp: apIp, apClientCount: 1,
      flash: { maxUploadBytes: 1000000, mediaFsTotalBytes: 2000000, mediaFreeBytes: 1100000 }
    }],
    ['/api/media', []],
    ['/api/network', { networkMode: 'CONFIG', ap: { active: true, ip: apIp, configuredIp: apIp, clients: 1 } }]
  ]);
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (production && api.has(url.pathname)) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(api.get(url.pathname)));
        return;
      }
      if (production && (!allowed.has(url.pathname) ||
        (missingSmartExport && url.pathname === '/smart-export.js'))) {
        throw new Error('Asset missing from firmware routes');
      }
      const file = path.resolve(web, '.' + url.pathname);
      if (path.dirname(file) !== web || !types[path.extname(file)]) throw new Error();
      let body = await fs.readFile(file, 'utf8');
      if (url.pathname === entry) {
        const check = studioVideo ? probeStudioVideo : production ? probeProduction : probe;
        body = body.replace('</head>', '<script>(' + check + ')();</script></head>');
      }
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] + '; charset=utf-8' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  try {
    const child = spawn(chrome, [
      '--headless=new', '--disable-gpu',
      ...(process.env.HOLOCUBE_TEST_NO_BROWSER_SANDBOX === '1' ? ['--no-sandbox'] : []),
      '--disable-background-networking', '--no-first-run', desktop ? '--window-size=1440,960' : '--window-size=375,812',
      '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
      '--user-data-dir=' + profile,
      'http://127.0.0.1:' + server.address().port + entry
    ], { windowsHide: true, stdio: 'ignore' });
    const info = await readProbe(child, profile);
    if (studioVideo) {
      assert.deepEqual(info.errors, []);
      assert.ok(info.formats.includes('video/webm;codecs=vp8'));
      assert.ok(info.frames > 0 && info.flip && info.sidebar && info.editorTools && info.play && info.deleted, JSON.stringify(info));
      console.log('PASS Studio video regression:', JSON.stringify(info));
      return;
    }
    if (production) {
      assert.deepEqual(info, { errors: [], mode: 'rest', smartExport: !missingSmartExport, apIp, networkIp: apIp,
        sidebar: true, dashboard: true, footerLink: 'http://' + apIp, prefix: '192.168.',
        banner: null, live: 'ESP32 Live · Online' });
      console.log(missingSmartExport
        ? 'PASS: Production still initializes when the Smart Export script is unavailable'
        : 'PASS: Production REST, Smart Export served, Dashboard and Network Settings with custom AP IP');
      return;
    }
    assert.deepEqual(info.errors, []);
    assert.deepEqual(info.visited, ['studio', 'media', 'playlist', 'media', 'network', 'overview']);
    assert.deepEqual(info.studio, [240, 240]);
    assert.ok(info.previewBytes > 0);
    assert.deepEqual(info.display, [61, 35, false]);
    assert.equal(info.thermalLimit, 85);
    assert.equal(info.thermalBadge, "85 °C (raw)");
    assert.equal(info.playlist, true);
    assert.equal(info.playlistDuration, 300);
    assert.deepEqual(info.aquariumOn, [false, 'true', 'aquarium', false, true]);
    assert.deepEqual(info.aquariumOff, [false, 'false', 'image', true, false]);
    assert.ok(info.defaultReef && info.reefMoving && info.reefHidden, JSON.stringify(info));
    assert.equal(info.deleted, true);
    assert.equal(info.apIp, "192.168.4.1");
    assert.equal(info.mode, 'simulation');
    assert.equal(info.overflow, false);
    console.log('PASS: simulator viewport ' + info.width + ' px, Studio PNG save/preview, Media delete, Display controls, playlist start/stop, Live Aquarium toggle, AP status and thermal threshold, no overflow or JS exception');
  } finally {
    server.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
