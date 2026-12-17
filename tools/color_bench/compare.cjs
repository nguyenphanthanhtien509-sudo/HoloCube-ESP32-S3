// A/B/C benchmark: A = source, B = legacy pipeline (checkpoint), C = new pipeline.
//   node compare.cjs --old <old app.js> --frames 84 --out <dir> [--presets none,holo,...]
// Every variant runs: source -> Studio preset -> JPEG (classic encoder) -> real JPEGDEC host -> RGB565 -> ROI metrics.
'use strict';
const fs = require('fs');
const path = require('path');
const scene = require('./scene.cjs');
const P = require('./pipeline.cjs');
const M = require('./roi_metrics.cjs');
const studio = require('./studio_loader.cjs');
const { png } = require('./dump_png.cjs');
const JS = require('../jpeg_bench/jpeg_stats.cjs');
const CM = require('../jpeg_bench/cost_model.cjs');
const calibDir = arg2('calib');
function arg2(n) { const a = process.argv.slice(2); return a.includes(`--${n}`) ? a[a.indexOf(`--${n}`) + 1] : null; }
const models = calibDir ? CM.ensemble(Object.fromEntries(['bc8a', 'dd6c'].map((n) => [n, JS.analyzeStream(fs.readFileSync(path.join(calibDir, `${n}.mjpeg`)))]))) : null;

const argv = process.argv.slice(2);
const arg = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);
const frameCount = Number(arg('frames', 84));
const out = arg('out', path.join(P.SP, 'color_out'));
const presets = arg('presets', 'none,natural,vivid,holo,holo_deep,holo_rich,lcd_calibrated').split(',');
const oldStudio = studio.load(arg('old'));
const newStudio = studio.load();
fs.mkdirSync(out, { recursive: true });

const NEW_ENC = require('./pipeline.cjs');
function runPreset(S, rgba, name, mode) {
  const d = Uint8ClampedArray.from(rgba);
  const prof = S.STUDIO_COLOR_PROFILES[name];
  if (prof) S.applyStudioColorProfile(d, prof, mode);
  return d;
}

(async () => {
  const frames = scene.clip(frameCount);
  const rows = [];
  const wanted = arg('variants', '').split(',').filter(Boolean);
  const variants = [
    { id: 'B_legacy', S: oldStudio, mode: undefined, comp: false },
    { id: 'C1_detail', S: newStudio, mode: 'detail', comp: false },
    { id: 'C2_comp', S: newStudio, mode: 'classic', comp: true },
    { id: 'C_detail+comp', S: newStudio, mode: 'detail', comp: true }
  ].filter((v) => !wanted.length || wanted.includes(v.id));
  const compensate = (d) => (global.__enc || (global.__enc = loadEnc())).compensateRgb565(d);
  function loadEnc() {
    const win = {};
    new Function('window', 'document', fs.readFileSync(path.resolve(__dirname, '../../web/media-encoder.js'), 'utf8'))(win, {});
    return win.HoloCubeEncoder;
  }
  // identical-output check: new classic mode must equal the legacy implementation
  let identical = true;
  for (const p of presets) {
    if (p === 'none') continue;
    for (const fr of frames.slice(0, 6)) {
      const a = runPreset(oldStudio, fr.rgba, p, undefined);
      const b = runPreset(newStudio, fr.rgba, p, 'classic');
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { identical = false; break; }
    }
  }
  console.log('classic mode byte-identical to legacy:', identical);

  const srcOuts = frames.map((fr) => P.rgbOf(fr.rgba));
  for (const p of presets) {
    for (const v of variants) {
      if (p === 'none' && v.id === 'C1_detail') continue; // detail mode does not touch preset 'none'
      const pf = frames.map((fr) => runPreset(v.S, fr.rgba, p, v.mode));
      const rgb888 = pf.map((d) => P.rgbOf(d));
      const enc = pf.map((d) => (v.comp ? compensate(d) : d));
      const j = await P.jpeg(enc, `cmp_${p}_${v.id}`);
      const m888 = M.evaluate(frames, rgb888);
      const m565 = M.evaluate(frames, j.outs);
      const ramp = M.rampReport(frames, j.outs);
      const stats = JS.analyzeStream(j.stream);
      const nz = stats.reduce((a, x) => a + x.acNonzero, 0) / stats.length;
      let cpuMs = null;
      if (models) {
        const per = models.map((mod) => stats.reduce((a, x) => a + CM.predict(mod, x), 0) / stats.length).sort((a, b) => a - b);
        cpuMs = { med: per[Math.floor(per.length / 2)], lo: per[Math.floor(per.length * 0.05)], hi: per[Math.floor(per.length * 0.95)] };
      }
      const sizes = j.perFrame.slice().sort((a, b) => a - b);
      rows.push({ preset: p, variant: v.id, bytesPerFrame: j.bytes / frames.length, p95Bytes: sizes[Math.floor(0.95 * sizes.length)], maxBytes: sizes[sizes.length - 1], acNonzero: nz, cpuMs, m888, m565, ramp });
      if (p === arg('png', 'holo_deep') || p === 'none') {
        for (const fi of [12]) {
          const rgb = j.outs[fi];
          fs.writeFileSync(path.join(out, `${p}_${v.id}_f${fi}_x1.png`), png(240, 240, Uint8Array.from(rgb)));
          fs.writeFileSync(path.join(out, `${p}_${v.id}_f${fi}_x4.png`), png(240, 240, Uint8Array.from(rgb, (c) => Math.min(255, c * 4))));
        }
      }
      const f = (x, d = 2) => (x === null || x === undefined ? '-' : x.toFixed(d));
      console.log(`${p.padEnd(14)} ${v.id.padEnd(14)}`, ['hair', 'cloth', 'hand', 'face'].map((k) => `${k} ×${f(m565[k].lumaRatio)} clip${f(m565[k].blackClipPct, 1)} det${f(m565[k].detailRetention)} dE${f(m565[k].dE)}`).join(' | '),
        `| bgKeep ${f(m565.bg.blackKeepPct)} nbKeep ${f(m565.noisyBlack.blackKeepPct)} | ramp ${ramp.distinctOutputLevels} first${ramp.firstVisibleSrcLevel} | ${(j.bytes / frames.length / 1024).toFixed(1)}KB`);
    }
  }
  for (const v of ['source']) {
    const fi = 12;
    fs.writeFileSync(path.join(out, `source_f${fi}_x1.png`), png(240, 240, srcOuts[fi]));
    fs.writeFileSync(path.join(out, `source_f${fi}_x4.png`), png(240, 240, Uint8Array.from(srcOuts[fi], (c) => Math.min(255, c * 4))));
  }
  fs.writeFileSync(path.join(out, 'compare.json'), JSON.stringify({ frames: frameCount, identical, rows }, null, 1));
})().catch((e) => { console.error(e); process.exit(1); });
