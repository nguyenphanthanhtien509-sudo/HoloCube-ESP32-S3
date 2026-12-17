// Sweep of the level-dependent RGB565 compensation  b(v) = b0 - k*v  (preset 'none', real decoder).
'use strict';
const fs = require('fs');
const path = require('path');
const scene = require('./scene.cjs');
const P = require('./pipeline.cjs');
const M = require('./roi_metrics.cjs');
const sources = require('../jpeg_bench/sources.cjs');
const JM = require('../jpeg_bench/metrics.cjs');
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function comp(rgba, { b0, k, gs, kg }) {
  const d = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < d.length; i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], m = Math.max(r, g, b);
    const f = m <= 2 ? 0 : smooth(2, 10, m);
    d[i] = r + (b0 - k * r) * f; d[i + 1] = g + (gs - kg * g) * f; d[i + 2] = b + (b0 - k * b) * f; d[i + 3] = 255;
  }
  return d;
}
(async () => {
  const frames = scene.clip(16);
  const clips = [['holo_object', sources.clip('holo_object', 16)], ['person', sources.clip('holo_person_noisy', 16)], ['fullframe', sources.clip('fullframe_detail', 16)]];
  const f = (v, d = 2) => (v === null || v === undefined ? '-' : v.toFixed(d));
  const cfgs = [{ n: 'off', off: true }];
  for (const b0 of [4.5, 5.0, 5.5]) for (const k of [0.0283, 0.02, 0.012]) cfgs.push({ n: `b0=${b0} k=${k}`, b0, k, gs: b0 / 2, kg: k / 2 });
  for (const c of cfgs) {
    const sc = frames.map((fr) => (c.off ? fr.rgba : comp(fr.rgba, c)));
    const j = await P.jpeg(sc, 'sweep_scene');
    const m = M.evaluate(frames, j.outs);
    const parts = [];
    for (const [name, src] of clips) {
      const e = src.map((r) => (c.off ? r : comp(r, c)));
      await P.jpeg(e, `sweep_${name}`);
      const q = JM.evaluate(src, fs.readFileSync(path.join(P.SP, 'color', `sweep_${name}.rgb565`)));
      parts.push(`${name} psnr ${f(q.psnr)} hi ${f(q.highlightPsnr, 1)} dE ${f(q.dE)} chr ${f(q.chromaPct, 1)}`);
    }
    console.log(c.n.padEnd(18), `hair ×${f(m.hair.lumaRatio)} cloth ×${f(m.cloth.lumaRatio)} face ×${f(m.face.lumaRatio)} hand ×${f(m.hand.lumaRatio)} dE hair ${f(m.hair.dE)} face ${f(m.face.dE)} |`, parts.join(' | '));
  }
})();
