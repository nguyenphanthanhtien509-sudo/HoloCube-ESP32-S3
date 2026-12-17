// Per-ROI colour/shadow metrics: source RGBA frames vs output RGB888 frames (Uint8 w*h*3).
'use strict';
const fs = require('fs');
const { ROI } = require('./scene.cjs');
const N = 240 * 240;

// jpeg_bench/metrics.cjs does not export Lab/DeltaE2000; evaluate it once more to reach them.
const metricsPath = require.resolve('../jpeg_bench/metrics.cjs');
const shim = new Function('module', 'exports', `${fs.readFileSync(metricsPath, 'utf8')}\nmodule.exports.__lab = lab; module.exports.__de = deltaE2000;`);
const holder = { exports: {} };
shim(holder, holder.exports);
const { __lab: lab, __de: dE00, expand565 } = holder.exports;

const Y = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const roiNames = Object.keys(ROI);
const roiName = (id) => roiNames.find((k) => ROI[k] === id);

function highpass(y) { // luma minus 3x3 box mean
  const o = new Float32Array(N);
  for (let j = 1; j < 239; j++) {
    for (let i = 1; i < 239; i++) {
      let s = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) s += y[(j + dj) * 240 + i + di];
      o[j * 240 + i] = y[j * 240 + i] - s / 9;
    }
  }
  return o;
}
const toY = (a, stride) => {
  const y = new Float32Array(N);
  for (let i = 0; i < N; i++) y[i] = Y(a[i * stride], a[i * stride + 1], a[i * stride + 2]);
  return y;
};

// clipThreshold: source max-channel level that counts as "has image information".
function evaluate(frames, outs, { clipThreshold = 6 } = {}) {
  const acc = {};
  for (const n of roiNames) acc[n] = { n: 0, sy: 0, oy: 0, clip: 0, vis: 0, hs: 0, ho: 0, blk: 0, blkOk: 0, leak: 0, de: [], hue: 0, hueN: 0, cs: 0, co: 0, exc: 0, excN: 0, sse: 0 };
  let prevS = null, prevO = null;
  for (let f = 0; f < frames.length; f++) {
    const { rgba, roi } = frames[f];
    const out = outs[f];
    const sy = toY(rgba, 4), oy = toY(out, 3), hs = highpass(sy), ho = highpass(oy);
    for (let i = 0; i < N; i++) {
      const a = acc[roiName(roi[i])];
      const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
      const R = out[i * 3], G = out[i * 3 + 1], B = out[i * 3 + 2];
      a.n++; a.sy += sy[i]; a.oy += oy[i];
      a.sse += (r - R) ** 2 + (g - G) ** 2 + (b - B) ** 2;
      if (Math.max(r, g, b) >= clipThreshold) { a.vis++; if (R + G + B === 0) a.clip++; }
      if (Math.max(r, g, b) <= 1) { a.blk++; if (R + G + B === 0) a.blkOk++; else a.leak += Math.max(R, G, B); }
      a.hs += hs[i] * hs[i]; a.ho += ho[i] * ho[i];
      if (prevS) { a.exc += Math.abs((oy[i] - prevO[i]) - (sy[i] - prevS[i])); a.excN++; }
      if (((i + f) & 1) === 0 && Math.max(r, g, b) >= 3) {
        const la = lab(r, g, b), lc = lab(R, G, B);
        a.de.push(dE00(la, lc));
        const ca = Math.hypot(la[1], la[2]), cc = Math.hypot(lc[1], lc[2]);
        a.cs += ca; a.co += cc;
        if (ca > 4 && la[0] > 3) {
          let d = Math.abs(Math.atan2(lc[2], lc[1]) - Math.atan2(la[2], la[1])) * 180 / Math.PI;
          if (d > 180) d = 360 - d;
          a.hue += d; a.hueN++;
        }
      }
    }
    prevS = sy; prevO = oy;
  }
  const res = {};
  for (const n of roiNames) {
    const a = acc[n];
    if (!a.n) continue;
    const de = Float64Array.from(a.de).sort();
    res[n] = {
      px: a.n / frames.length,
      blackKeepPct: a.blk ? 100 * a.blkOk / a.blk : null,    // source pure-black pixels that stay pure black
      blackLeak: a.blk ? a.leak / a.blk : null,             // mean max-channel level leaked into source-black pixels
      lumaRatio: a.sy ? a.oy / a.sy : null,                 // <1: darker than the source
      meanLumaDelta: (a.oy - a.sy) / a.n,                   // output - source, in levels
      blackClipPct: a.vis ? 100 * a.clip / a.vis : null,     // visible source pixels that came out pure black
      detailRetention: a.hs ? Math.sqrt(a.ho / a.hs) : null, // high-pass energy ratio (1 = same texture)
      dE: de.length ? de.reduce((x, y) => x + y, 0) / de.length : null,
      dEp95: de.length ? de[Math.floor(0.95 * de.length)] : null,
      hueErr: a.hueN ? a.hue / a.hueN : null,
      chromaPct: a.cs ? 100 * a.co / a.cs : null,
      excessFlicker: a.excN ? a.exc / a.excN : null,        // temporal change added by the pipeline
      psnr: a.sse ? 10 * Math.log10(255 * 255 * a.n * 3 / a.sse) : 99
    };
  }
  return res;
}

// Near-black gradient preservation on the ramp ROI: mean output level per source level.
function rampReport(frames, outs) {
  const bins = new Map();
  for (let f = 0; f < frames.length; f++) {
    const { rgba, roi } = frames[f];
    const out = outs[f];
    for (let i = 0; i < N; i++) {
      if (roi[i] !== ROI.ramp) continue;
      const k = rgba[i * 4];
      const e = bins.get(k) || [0, 0];
      e[0] += Y(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]); e[1]++;
      bins.set(k, e);
    }
  }
  const lv = [...bins.keys()].sort((a, b) => a - b);
  const mean = lv.map((k) => bins.get(k)[0] / bins.get(k)[1]);
  const distinct = new Set(mean.map((v) => Math.round(v))).size;
  let reversals = 0;
  for (let i = 1; i < mean.length; i++) if (mean[i] + 0.01 < mean[i - 1]) reversals++;
  const at = (s) => { const i = lv.indexOf(s); return i < 0 ? null : +mean[i].toFixed(1); };
  const first = lv.find((k, i) => mean[i] >= 1);
  return { distinctOutputLevels: distinct, sourceLevels: lv.length, reversals, firstVisibleSrcLevel: first === undefined ? null : first, out: { 4: at(4), 8: at(8), 12: at(12), 16: at(16), 24: at(24), 32: at(32), 40: at(40) } };
}
module.exports = { evaluate, rampReport, expand565, N };
