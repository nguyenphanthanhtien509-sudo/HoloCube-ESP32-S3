// Shared pipeline: source frames -> Studio preset -> JPEG encoder -> real JPEGDEC host -> RGB565 -> RGB888.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const studio = require('./studio_loader.cjs');
const { expand565 } = require('./roi_metrics.cjs');

const SP = process.env.SCRATCH || path.join(require('os').tmpdir(), 'jpegopt');
const DEC = process.env.JPEGDEC_HOST || `${SP}/jpegdec_host32.exe`;
const TMP = process.env.SCRATCH_OUT || `${SP}/color`;
fs.mkdirSync(TMP, { recursive: true });

function loadEncoder(file = path.resolve(__dirname, '../../web/media-encoder.js')) {
  const win = {};
  new Function('window', 'document', fs.readFileSync(file, 'utf8'))(win, {});
  return win.HoloCubeEncoder;
}
let encoder = loadEncoder();
const setEncoder = (file) => { encoder = loadEncoder(file); };

const S = studio.load();
function applyPreset(rgba, name, extra) { // returns a new RGBA array
  const d = Uint8ClampedArray.from(rgba);
  const prof = S.STUDIO_COLOR_PROFILES[name];
  if (prof) S.applyStudioColorProfile(d, prof);
  if (extra) extra(d);
  return d;
}
async function jpeg(frames, tag, { quality = 0.95, profile = 'classic', chroma444 = true, decoder = DEC } = {}) {
  const jpgs = [];
  for (const rgba of frames) {
    jpgs.push(Buffer.from(await encoder.canvasToJpegBytes({ width: 240, height: 240 }, quality, { getImageData: () => ({ data: rgba }) }, chroma444, profile)));
  }
  const stream = Buffer.concat(jpgs);
  const base = path.join(TMP, tag);
  fs.writeFileSync(`${base}.mjpeg`, stream);
  execFileSync(decoder, [`${base}.mjpeg`, `${base}.rgb565`, '0']);
  const dec = fs.readFileSync(`${base}.rgb565`);
  const outs = frames.map((_, f) => expand565(dec, f));
  return { outs, bytes: stream.length, perFrame: jpgs.map((j) => j.length), stream };
}
const rgbOf = (rgba) => {
  const o = new Uint8Array(240 * 240 * 3);
  for (let i = 0; i < 57600; i++) { o[i * 3] = rgba[i * 4]; o[i * 3 + 1] = rgba[i * 4 + 1]; o[i * 3 + 2] = rgba[i * 4 + 2]; }
  return o;
};
// What the JPEGDEC colour conversion does to a decoded RGB888 pixel: truncate to 5/6/5, then bit-replicate for display.
const trunc565 = (rgb) => {
  const o = new Uint8Array(rgb.length);
  for (let i = 0; i < rgb.length; i += 3) {
    const r = rgb[i] >> 3, g = rgb[i + 1] >> 2, b = rgb[i + 2] >> 3;
    o[i] = (r << 3) | (r >> 2); o[i + 1] = (g << 2) | (g >> 4); o[i + 2] = (b << 3) | (b >> 2);
  }
  return o;
};
module.exports = { applyPreset, jpeg, rgbOf, trunc565, S, setEncoder, DEC, SP };
