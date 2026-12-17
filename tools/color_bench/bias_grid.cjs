// Prototype sweep: RGB565 rounding compensation before JPEG ('none' preset, real decoder).
'use strict';
const scene = require('./scene.cjs');
const P = require('./pipeline.cjs');
const M = require('./roi_metrics.cjs');
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function comp(rgba, { lo, hi, br, bg, bb }) {
  const d = Uint8ClampedArray.from(rgba);
  for (let i = 0; i < d.length; i += 4) {
    const m = Math.max(d[i], d[i + 1], d[i + 2]);
    if (m <= lo) continue;
    const f = smooth(lo, hi, m);
    d[i] += br * f; d[i + 1] += bg * f; d[i + 2] += bb * f; // Uint8ClampedArray rounds and clamps
  }
  return d;
}
(async () => {
  const frames = scene.clip(Number(process.argv[2] || 24));
  const f = (v, d = 2) => (v === null || v === undefined ? '-' : v.toFixed(d));
  const configs = [{ name: 'off', off: true }];
  for (const lo of [2, 3]) for (const hi of [10, 16]) for (const [br, bg] of [[3, 1.5], [4, 2], [5, 2.5]]) configs.push({ name: `lo${lo} hi${hi} b${br}/${bg}`, lo, hi, br, bg, bb: br });
  for (const c of configs) {
    const src = frames.map((fr) => (c.off ? fr.rgba : comp(fr.rgba, c)));
    const j = await P.jpeg(src, 'grid');
    const m = M.evaluate(frames, j.outs);
    const ramp = M.rampReport(frames, j.outs);
    console.log(c.name.padEnd(18), ['hair', 'cloth', 'hand', 'face'].map((k) => `${k} ×${f(m[k].lumaRatio)} clip${f(m[k].blackClipPct, 1)} dE${f(m[k].dE)}`).join(' | '),
      `| bgKeep ${f(m.bg.blackKeepPct)} leak ${f(m.bg.blackLeak, 3)} nb ${f(m.noisyBlack.blackKeepPct)} | ramp first ${ramp.firstVisibleSrcLevel} 16→${ramp.out[16]} 32→${ramp.out[32]} | KB/f ${(j.bytes / frames.length / 1024).toFixed(1)}`);
  }
})();
