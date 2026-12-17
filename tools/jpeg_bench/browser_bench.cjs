// Headless Chromium benchmark of web/media-encoder.js: encode time, JS heap,
// the browser's own 4:2:0 encoder, browser-side decoding of the output and a
// Studio smoke test for the encoder selector.
// Usage: node browser_bench.cjs --decoder <exe> --refdecoder <exe> --out <dir> [--browser <exe>]
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const os = require('os');
const { spawn, execFileSync } = require('child_process');
const sources = require('./sources.cjs');
const S = require('./jpeg_stats.cjs');
const { evaluate } = require('./metrics.cjs');

const argv = process.argv.slice(2);
const arg = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);
const out = arg('out');
const web = path.resolve(__dirname, '../../web');
const browser = arg('browser', path.join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft/Edge/Application/msedge.exe'));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pageBench(clipName, profile) {
  const raw = new Uint8ClampedArray(await (await fetch(`/clip/${clipName}`)).arrayBuffer());
  const frames = raw.length / 230400;
  const canvas = new OffscreenCanvas(240, 240);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const chunks = [];
  const heapStart = performance.memory.usedJSHeapSize;
  let heapPeak = heapStart;
  let ms = 0;
  for (let f = 0; f < frames; f += 1) {
    ctx.putImageData(new ImageData(raw.slice(f * 230400, (f + 1) * 230400), 240, 240), 0, 0);
    const t = performance.now();
    chunks.push(profile === 'browser420'
      ? await window.HoloCubeEncoder.canvasToJpegBytes(canvas, 0.95, ctx, false)
      : await window.HoloCubeEncoder.canvasToJpegBytes(canvas, 0.95, ctx, true, profile));
    ms += performance.now() - t;
    heapPeak = Math.max(heapPeak, performance.memory.usedJSHeapSize);
  }
  // The browser decoder drives the Studio's Before/After preview.
  let sse = 0;
  for (let f = 0; f < frames; f += 12) {
    const bitmap = await createImageBitmap(new Blob([chunks[f]], { type: 'image/jpeg' }));
    ctx.drawImage(bitmap, 0, 0);
    const d = ctx.getImageData(0, 0, 240, 240).data;
    for (let i = 0; i < 230400; i += 1) if (i % 4 !== 3) sse += (d[i] - raw[f * 230400 + i]) ** 2;
  }
  const browserPsnr = 10 * Math.log10((255 * 255 * 172800 * Math.ceil(frames / 12)) / sse);
  const blob = new Blob(chunks);
  const base64 = await new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.readAsDataURL(blob);
  });
  return { msPerFrame: ms / frames, heapStart, heapPeak, browserPsnr, base64 };
}

async function pageStudio() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const errors = [];
  addEventListener('error', (e) => errors.push(e.message));
  addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));
  const select = document.querySelector('#encodeProfileSelect');
  const checkbox = document.querySelector('#encodeChroma444Input');
  document.querySelector('.nav-item[data-view="studio"]')?.click();
  document.querySelector('#studioSampleBtn').click();
  await wait(1500);
  const results = { options: [...select.options].map((o) => o.value), initial: select.value };
  const real = window.HoloCubeEncoder;
  for (const profile of ['aware444', 'aware420', 'classic']) {
    select.value = profile;
    select.dispatchEvent(new Event('change'));
    results[`checkbox_${profile}`] = checkbox.disabled;
    // Same call the Studio image comparison makes.
    await runImageCompare();
    await wait(800);
    results[`state_${profile}`] = encodeState.encoderProfile;
    results[`bytes_${profile}`] = encodeState.encodedSnapshot?.sizeBytes || 0;
  }
  results.frozen = Object.isFrozen(real);
  results.errors = errors;
  return results;
}

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/clip/')) {
      res.end(Buffer.concat(sources.clip(url.pathname.slice(6)).map((f) => Buffer.from(f.buffer))));
      return;
    }
    const file = path.join(web, path.basename(url.pathname === '/' ? 'index.html' : url.pathname));
    if (!fs.existsSync(file)) { res.statusCode = 404; res.end(); return; }
    res.setHeader('content-type', types[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'holo-jpeg-'));
  const child = spawn(browser, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`,
    '--enable-precise-memory-info', '--no-first-run', '--disable-extensions', `${origin}/index.html?transport=mock`], { stdio: 'ignore' });
  try {
    const portFile = path.join(profileDir, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
    const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
    let target;
    for (let i = 0; i < 100 && !target; i++) {
      target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page' && t.url.startsWith(origin));
      if (!target) await sleep(100);
    }
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); };
    const send = (method, params) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
    const evaluateInPage = async (expression) => {
      const m = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (m.result.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || 'page error');
      return m.result.result.value;
    };
    await sleep(2000);
    const version = await send('Browser.getVersion', {});
    const report = { browser: version.result?.product, studio: await evaluateInPage(`(${pageStudio})()`), encode: [] };
    console.log(report.browser, JSON.stringify(report.studio));
    for (const clipName of sources.names) {
      for (const profile of ['browser420', 'classic', 'aware444', 'aware420']) {
        await send('HeapProfiler.collectGarbage', {});
        const r = await evaluateInPage(`(${pageBench})(${JSON.stringify(clipName)}, ${JSON.stringify(profile)})`);
        const stream = Buffer.from(r.base64, 'base64');
        const base = path.join(out, `${clipName}.${profile}`);
        fs.writeFileSync(`${base}.mjpeg`, stream);
        execFileSync(arg('decoder'), [`${base}.mjpeg`, `${base}.rgb565`]);
        execFileSync(arg('refdecoder'), [`${base}.mjpeg`, `${base}.ref.rgb565`]);
        const decoded = fs.readFileSync(`${base}.rgb565`);
        const ref = fs.readFileSync(`${base}.ref.rgb565`);
        let bad = 0;
        for (let i = 0; i < ref.length; i += 2) if (ref[i] !== decoded[i] || ref[i + 1] !== decoded[i + 1]) bad++;
        const quality = evaluate(sources.clip(clipName), decoded);
        fs.unlinkSync(`${base}.rgb565`);
        fs.unlinkSync(`${base}.ref.rgb565`);
        const row = {
          clip: clipName, profile, msPerFrame: r.msPerFrame, heapDeltaMB: (r.heapPeak - r.heapStart) / 1048576,
          heapPeakMB: r.heapPeak / 1048576, browserPsnr: r.browserPsnr, bytes: stream.length,
          sampling: S.analyzeStream(stream)[0].sampling.toString(16), corruptPx: bad / sources.FRAMES, ...quality
        };
        report.encode.push(row);
        console.log(clipName, profile, row.sampling, `${row.msPerFrame.toFixed(1)}ms/f`, `heap+${row.heapDeltaMB.toFixed(1)}MB`,
          `${(row.bytes / 84 / 1024).toFixed(1)}KB`, `browserPSNR=${row.browserPsnr.toFixed(2)}`, `devicePSNR=${row.psnr.toFixed(2)}`,
          `ssim=${row.ssim.toFixed(4)}`, `dE=${row.dE.toFixed(2)}`, `hue=${row.hueErr.toFixed(1)}`, `bad=${row.corruptPx.toFixed(0)}`);
      }
    }
    fs.writeFileSync(path.join(out, 'browser.json'), JSON.stringify(report, null, 1));
    ws.close();
  } finally {
    child.kill();
    server.close();
    await sleep(500);
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* browser still closing */ }
  }
})().catch((e) => { console.error(e); process.exit(1); });
