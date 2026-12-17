// Writes MJPEG files (same scene, same frames, FPS 40, JPEG Q95) for hardware A/B by Codex. No flashing here.
//   node make_media.cjs --old <old app.js> [--media <dir>]
'use strict';
const fs = require('fs');
const path = require('path');
const scene = require('./scene.cjs');
const studio = require('./studio_loader.cjs');

const argv = process.argv.slice(2);
const arg = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);
const mediaDir = arg('media', path.join(__dirname, 'media'));
fs.mkdirSync(mediaDir, { recursive: true });
const oldS = studio.load(arg('old'));
const newS = studio.load();
const win = {};
new Function('window', 'document', fs.readFileSync(path.resolve(__dirname, '../../web/media-encoder.js'), 'utf8'))(win, {});
const E = win.HoloCubeEncoder;
const FPS = 40;
function withHeader(jpg, frames) {
  const text = Buffer.from(`HOLOCUBE|v=1|w=240|h=240|fps=${FPS}|frames=${frames}|ms=${Math.round((frames * 1000) / FPS)}`);
  const com = Buffer.concat([Buffer.from([0xff, 0xfe, 0, text.length + 2]), text]);
  return Buffer.concat([jpg.subarray(0, 2), com, jpg.subarray(2)]);
}
(async () => {
  const frames = scene.clip();
  for (const preset of ['none', 'holo_deep', 'holo_rich']) {
    for (const [tag, S, mode, comp] of [['legacy', oldS, undefined, false], ['new', newS, 'detail', true]]) {
      const chunks = [];
      for (const [i, fr] of frames.entries()) {
        const d = Uint8ClampedArray.from(fr.rgba);
        const p = S.STUDIO_COLOR_PROFILES[preset];
        if (p) S.applyStudioColorProfile(d, p, mode);
        const jpg = Buffer.from(await E.canvasToJpegBytes({ width: 240, height: 240 }, 0.95, { getImageData: () => ({ data: d }) }, true, 'classic', { compensate565: comp }));
        chunks.push(i === 0 ? withHeader(jpg, frames.length) : jpg);
      }
      const file = path.join(mediaDir, `shadow_portrait_${preset}_${tag}_q95_40fps.mjpeg`);
      fs.writeFileSync(file, Buffer.concat(chunks));
      console.log(path.basename(file), Buffer.concat(chunks).length);
    }
  }
})();
