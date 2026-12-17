// Regression check on the hologram benchmark clips from jpeg_bench: black level, highlights, chroma, flicker.
//   node extra_clips.cjs --old <old app.js> --calib <dir> --frames 84
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./pipeline.cjs');
const studio = require('./studio_loader.cjs');
const sources = require('../jpeg_bench/sources.cjs');
const JM = require('../jpeg_bench/metrics.cjs');
const JS = require('../jpeg_bench/jpeg_stats.cjs');
const CM = require('../jpeg_bench/cost_model.cjs');

const argv = process.argv.slice(2);
const arg = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);
const frames = Number(arg('frames', 84));
const models = CM.ensemble(Object.fromEntries(['bc8a', 'dd6c'].map((n) => [n, JS.analyzeStream(fs.readFileSync(path.join(arg('calib'), `${n}.mjpeg`)))])));
const oldS = studio.load(arg('old'));
const newS = studio.load();
const win = {};
new Function('window', 'document', fs.readFileSync(path.resolve(__dirname, '../../web/media-encoder.js'), 'utf8'))(win, {});
const comp = win.HoloCubeEncoder.compensateRgb565;

const run = (S, rgba, preset, mode) => { const d = Uint8ClampedArray.from(rgba); const p = S.STUDIO_COLOR_PROFILES[preset]; if (p) S.applyStudioColorProfile(d, p, mode); return d; };
(async () => {
  const rows = [];
  for (const clipName of ['holo_object', 'holo_person_noisy', 'fullframe_detail']) {
    const src = sources.clip(clipName, clipName === 'fullframe_detail' ? 56 : frames);
    for (const preset of ['none', 'holo_deep']) {
      for (const v of [{ id: 'B_legacy', S: oldS, mode: undefined, c: false }, { id: 'C_detail+comp', S: newS, mode: 'detail', c: true }]) {
        if (preset === 'none' && v.id !== 'B_legacy' && false) continue;
        const pre = src.map((r) => run(v.S, r, preset, v.mode));
        const enc = pre.map((d) => (v.c ? comp(d) : d));
        const j = await P.jpeg(enc, `x_${clipName}_${preset}_${v.id}`);
        // metrics.cjs wants the decoder output buffer; rebuild it from the RGB565 file
        const dec = fs.readFileSync(path.join(P.SP, 'color', `x_${clipName}_${preset}_${v.id}.rgb565`));
        const q = JM.evaluate(src, dec);          // against the ORIGINAL source frames
        const stats = JS.analyzeStream(j.stream);
        const cpu = models.map((m) => stats.reduce((a, s) => a + CM.predict(m, s), 0) / stats.length).sort((a, b) => a - b)[Math.floor(models.length / 2)];
        rows.push({ clip: clipName, preset, variant: v.id, kbPerFrame: j.bytes / src.length / 1024, nz: stats.reduce((a, s) => a + s.acNonzero, 0) / stats.length, cpuMs: cpu, ...q });
        console.log(clipName.padEnd(18), preset.padEnd(9), v.id.padEnd(14), `${(j.bytes / src.length / 1024).toFixed(1)}KB nz=${rows.at(-1).nz.toFixed(0)} cpu~${cpu.toFixed(1)}ms psnr=${q.psnr.toFixed(2)} ssim=${q.ssim.toFixed(4)} dE=${q.dE.toFixed(2)} hue=${q.hueErr.toFixed(2)} chr=${q.chromaPct.toFixed(1)} blk=${q.blackPct === null ? '-' : q.blackPct.toFixed(2)} hi=${q.highlightPsnr === null ? '-' : q.highlightPsnr.toFixed(1)} flk=${q.flicker === null ? '-' : q.flicker.toFixed(2)}`);
      }
    }
  }
  fs.writeFileSync(path.join(arg('out', '.'), 'extra_clips.json'), JSON.stringify(rows, null, 1));
})().catch((e) => { console.error(e); process.exit(1); });
