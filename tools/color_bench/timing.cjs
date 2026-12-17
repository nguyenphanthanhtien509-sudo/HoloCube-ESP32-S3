'use strict';
const fs = require('fs'), path = require('path');
const scene = require('./scene.cjs');
const studio = require('./studio_loader.cjs');
const oldS = studio.load(process.argv[2]);
const newS = studio.load();
const win = {};
new Function('window', 'document', fs.readFileSync(path.resolve(__dirname, '../../web/media-encoder.js'), 'utf8'))(win, {});
const E = win.HoloCubeEncoder;
const frames = scene.clip(8).map((f) => f.rgba);
const bench = (label, fn, reps = 60) => {
  for (let i = 0; i < 8; i++) fn(frames[i % 8]);
  const t = process.hrtime.bigint();
  for (let i = 0; i < reps; i++) fn(frames[i % 8]);
  const ms = Number(process.hrtime.bigint() - t) / 1e6 / reps;
  console.log(label.padEnd(44), ms.toFixed(3), 'ms/frame');
  return ms;
};
for (const p of ['holo', 'holo_deep', 'holo_rich']) {
  bench(`legacy preset ${p}`, (r) => oldS.applyStudioColorProfile(Uint8ClampedArray.from(r), oldS.STUDIO_COLOR_PROFILES[p]));
  bench(`new classic ${p}`, (r) => newS.applyStudioColorProfile(Uint8ClampedArray.from(r), newS.STUDIO_COLOR_PROFILES[p], 'classic'));
  bench(`new detail ${p}`, (r) => newS.applyStudioColorProfile(Uint8ClampedArray.from(r), newS.STUDIO_COLOR_PROFILES[p], 'detail'));
}
bench('Uint8ClampedArray.from copy only', (r) => Uint8ClampedArray.from(r));
bench('compensateRgb565', (r) => E.compensateRgb565(r));
const enc = async (r, c) => E.canvasToJpegBytes({ width: 240, height: 240 }, 0.95, { getImageData: () => ({ data: r }) }, true, 'classic', { compensate565: c });
(async () => {
  for (const c of [false, true]) {
    for (let i = 0; i < 8; i++) await enc(frames[i], c);
    const t = process.hrtime.bigint();
    for (let i = 0; i < 40; i++) await enc(frames[i % 8], c);
    console.log(`classic JPEG encode, compensation ${c}`.padEnd(44), (Number(process.hrtime.bigint() - t) / 1e6 / 40).toFixed(3), 'ms/frame');
  }
})();
