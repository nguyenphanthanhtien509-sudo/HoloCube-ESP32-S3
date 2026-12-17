// Headless Edge check of the real Studio UI: shadow-mode chips, RGB565 compensation switch, image compare.
//   node browser_studio.cjs [--browser <exe>] [--shot <png>]
'use strict';
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const argv = process.argv.slice(2);
const arg = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);
const web = path.resolve(__dirname, '../../web');
const browser = arg('browser', path.join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft/Edge/Application/msedge.exe'));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pageStudio() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const errors = [];
  addEventListener('error', (e) => errors.push(e.message));
  addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));
  const out = {};
  document.querySelector('.nav-item[data-view="studio"]')?.click();
  document.querySelector('#studioSampleBtn').click();
  await wait(1500);
  out.chips = [...document.querySelectorAll('#studioShadowGroup button')].map((b) => `${b.dataset.shadow}:${b.classList.contains('is-selected')}`);
  out.compChecked = document.querySelector('#encodeRgb565CompInput')?.checked;
  out.defaults = { shadowMode: editorState.shadowMode, rgb565Comp: encodeState.rgb565Comp };
  const darkMean = () => {
    const d = editorCtx.getImageData(0, 0, 240, 240).data;
    let s = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) { const m = Math.max(d[i], d[i + 1], d[i + 2]); if (m > 0 && m < 60) { s += m; n++; } }
    return { mean: n ? s / n : 0, n };
  };
  document.querySelector('#studioPresetGroup [data-preset="holo_deep"]').click();
  flushEditorRender();
  out.holoDeepDetail = darkMean();
  document.querySelector('#studioShadowGroup [data-shadow="classic"]').click();
  flushEditorRender();
  out.holoDeepClassic = darkMean();
  out.chipsAfterClassic = [...document.querySelectorAll('#studioShadowGroup button')].map((b) => `${b.dataset.shadow}:${b.classList.contains('is-selected')}`);
  document.querySelector('#studioShadowGroup [data-shadow="detail"]').click();
  flushEditorRender();
  const comp = document.querySelector('#encodeRgb565CompInput');
  const sizes = {};
  for (const on of [true, false]) {
    comp.checked = on;
    comp.dispatchEvent(new Event('change'));
    await runImageCompare();
    await wait(600);
    sizes[on] = { bytes: encodeState.encodedSnapshot?.sizeBytes || 0, state: encodeState.rgb565Comp, sig: getImageCompareSignature().split('|').slice(-2).join('|') };
  }
  out.compare = sizes;
  comp.checked = true; comp.dispatchEvent(new Event('change'));
  out.errors = errors;
  return out;
}

(async () => {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const file = path.join(web, path.basename(url.pathname === '/' ? 'index.html' : url.pathname));
    if (!fs.existsSync(file)) { res.statusCode = 404; res.end(); return; }
    res.setHeader('content-type', types[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'holo-color-'));
  const child = spawn(browser, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`, '--window-size=1280,1800',
    '--no-first-run', '--disable-extensions', `${origin}/index.html?transport=mock`], { stdio: 'ignore' });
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
    await sleep(2000);
    const m = await send('Runtime.evaluate', { expression: `(${pageStudio})()`, awaitPromise: true, returnByValue: true });
    if (m.result.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || 'page error');
    const res = m.result.result.value;
    console.log(JSON.stringify(res, null, 1));
    const shot = arg('shot');
    if (shot) {
      await send('Runtime.evaluate', { expression: "document.querySelector('#studioShadowGroup').scrollIntoView({block:'center'})" });
      await sleep(300);
      const s = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(shot, Buffer.from(s.result.data, 'base64'));
    }
    const ok = res.chips[0] === 'detail:true' && res.chips[1] === 'classic:false' && res.chipsAfterClassic[1] === 'classic:true' &&
      res.defaults.shadowMode === 'detail' && res.defaults.rgb565Comp === true && res.compChecked === true &&
      res.holoDeepDetail.mean > res.holoDeepClassic.mean && res.compare.true.bytes > 0 && res.compare.false.bytes > 0 &&
      res.compare.true.bytes !== res.compare.false.bytes && res.compare.true.state === true && res.compare.false.state === false && res.errors.length === 0;
    console.log(ok ? 'PASS' : 'FAIL');
    ws.close();
    process.exitCode = ok ? 0 : 1;
  } finally {
    child.kill();
    server.close();
    await sleep(500);
    fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 3 });
  }
})().catch((e) => { console.error(e); process.exit(1); });
