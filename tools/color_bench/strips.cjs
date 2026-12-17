// Before/after comparison images from the SAME synthetic frame (index 12) through the real JPEGDEC host.
// Columns: A source | B legacy pipeline | C new pipeline.  Rows: full frame, full frame x3 gain, hair/cloth crop x3 gain upscaled x3.
//   node strips.cjs --old <old app.js> --out <dir>
'use strict';
const fs = require('fs');
const path = require('path');
const scene = require('./scene.cjs');
const P = require('./pipeline.cjs');
const studio = require('./studio_loader.cjs');
const { png } = require('./dump_png.cjs');

const argv = process.argv.slice(2);
const arg = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);
const outDir = arg('out');
fs.mkdirSync(outDir, { recursive: true });
const oldS = studio.load(arg('old'));
const newS = studio.load();
const win = {};
new Function('window', 'document', fs.readFileSync(path.resolve(__dirname, '../../web/media-encoder.js'), 'utf8'))(win, {});
const comp = win.HoloCubeEncoder.compensateRgb565;
const FI = 12;

function paste(dst, dw, src, sw, sh, ox, oy) {
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const s = (y * sw + x) * 3, d = ((oy + y) * dw + ox + x) * 3;
    dst[d] = src[s]; dst[d + 1] = src[s + 1]; dst[d + 2] = src[s + 2];
  }
}
const gain = (a, g) => Uint8Array.from(a, (v) => Math.min(255, Math.round(v * g)));
function crop(a, x0, y0, w, h, scale) {
  const o = new Uint8Array(w * scale * h * scale * 3);
  for (let y = 0; y < h * scale; y++) for (let x = 0; x < w * scale; x++) {
    const s = ((y0 + Math.floor(y / scale)) * 240 + x0 + Math.floor(x / scale)) * 3, d = (y * w * scale + x) * 3;
    o[d] = a[s]; o[d + 1] = a[s + 1]; o[d + 2] = a[s + 2];
  }
  return o;
}
(async () => {
  const frames = scene.clip(FI + 1);
  const src = frames[FI].rgba;
  for (const preset of ['none', 'holo_deep', 'holo_rich']) {
    const run = (S, mode) => { const d = Uint8ClampedArray.from(src); const p = S.STUDIO_COLOR_PROFILES[preset]; if (p) S.applyStudioColorProfile(d, p, mode); return d; };
    const b = await P.jpeg([run(oldS, undefined)], `strip_${preset}_B`);
    const c = await P.jpeg([comp(run(newS, 'detail'))], `strip_${preset}_C`);
    const cols = [P.rgbOf(src), b.outs[0], c.outs[0]];
    const CW = 300, W = CW * 3, H = 240 + 240 + 210;
    const img = new Uint8Array(W * H * 3);
    cols.forEach((a, i) => {
      paste(img, W, a, 240, 240, i * CW + 30, 0);
      paste(img, W, gain(a, 3), 240, 240, i * CW + 30, 240);
      paste(img, W, crop(gain(a, 3), 70, 20, 100, 70, 3), 300, 210, i * CW, 480);
    });
    for (let y = 0; y < H; y++) for (const x of [CW - 1, 2 * CW - 1]) { const d = (y * W + x) * 3; img[d] = 90; img[d + 1] = 90; img[d + 2] = 90; }
    fs.writeFileSync(path.join(outDir, `before_after_${preset}.png`), png(W, H, img));
    console.log('wrote', `before_after_${preset}.png`, `bytes B ${b.bytes} C ${c.bytes}`);
  }
})();
