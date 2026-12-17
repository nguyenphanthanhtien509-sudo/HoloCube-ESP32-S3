// ESTIMATE of ESP32-S3 CPU decode time. NOT a hardware measurement.
//
// Per-operation cycle weights come from reading jpeg.inl; only their ratios
// matter because a linear fit (fixed + scale * variable) is anchored to the two
// bench_jpegdec results at 40 MHz
// (decode_draw_ms - wait_dma_ms). Two anchors, both 4:2:0: treat results as a
// ranking aid and always report the spread over perturbed weights.
'use strict';

const BASE = {
  block: 150, flat: 40, symbol: 30, nonzero: 15, colHalf: 45, colFull: 80,
  row2: 240, row4: 440, row8: 640, px444: 3.5, px420: 2.5
};
const ANCHORS = { bc8a: 25.722 - 13.005, dd6c: 26.140 - 10.426 };
const MHZ = 240000; // cycles per millisecond

function variableMs(s, w) {
  const px = s.sampling === 0x22 ? w.px420 : w.px444;
  return (s.blocks * w.block + s.flatBlocks * w.flat + s.acSymbols * w.symbol + s.acNonzero * w.nonzero +
    s.colHalf * w.colHalf + s.colFull * w.colFull + s.rowBlock2 * w.row2 + s.rowBlock4 * w.row4 +
    s.rowBlock8 * w.row8 + 57600 * px) / MHZ;
}

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

function fit(calib, w) {
  const a = mean(calib.bc8a.map((s) => variableMs(s, w)));
  const b = mean(calib.dd6c.map((s) => variableMs(s, w)));
  const scale = (ANCHORS.dd6c - ANCHORS.bc8a) / (b - a);
  const fixed = ANCHORS.bc8a - scale * a;
  return { scale, fixed, a, b };
}

// Deterministic perturbation: every weight independently x0.5 .. x2. Fits with a
// non-physical result (negative scale or fixed cost) are rejected.
function ensemble(calib, count = 200) {
  let seed = 12345;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const out = [{ w: BASE, ...fit(calib, BASE) }];
  for (let tries = 0; out.length < count && tries < count * 20; tries++) {
    const w = {};
    for (const k of Object.keys(BASE)) w[k] = BASE[k] * Math.pow(2, rnd() * 2 - 1);
    const f = fit(calib, w);
    if (f.scale > 0 && f.fixed >= 0) out.push({ w, ...f });
  }
  return out;
}

const predict = (model, s) => model.fixed + model.scale * variableMs(s, model.w);

module.exports = { BASE, ANCHORS, ensemble, predict, fit, variableMs };
