// Writes (1) MJPEG files for hardware verification and (2) comparison PNGs of the
// frames as the real decoder reconstructs them.
// Usage: node make_media.cjs --decoder <exe> --refdecoder <exe>
//          [--media <dir>] [--images <dir>]
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const sources = require('./sources.cjs');
const { expand565 } = require('./metrics.cjs');

const argv = process.argv.slice(2);
const arg = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);
const mediaDir = arg('media', path.join(__dirname, 'media'));
const imageDir = arg('images', path.join(__dirname, 'results'));
fs.mkdirSync(mediaDir, { recursive: true });
fs.mkdirSync(imageDir, { recursive: true });

global.window = {};
eval(fs.readFileSync(path.join(__dirname, '../../web/media-encoder.js'), 'utf8'));
const encode = (rgba, profile) => window.HoloCubeEncoder.canvasToJpegBytes(
  { width: 240, height: 240 }, 0.95, { getImageData: () => ({ data: rgba }) }, true, profile);

// The first frame carries the metadata comment the firmware reads (docs/MEDIA_FORMAT.md).
function withHeader(jpg, frames, fps) {
  const text = Buffer.from(`HOLOCUBE|v=1|w=240|h=240|fps=${fps}|frames=${frames}|ms=${Math.round((frames * 1000) / fps)}`);
  const com = Buffer.concat([Buffer.from([0xff, 0xfe, 0, text.length + 2]), text]);
  return Buffer.concat([jpg.subarray(0, 2), com, jpg.subarray(2)]);
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function png(file, width, height, rgb) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    let c = 0xffffffff;
    for (const b of body) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
    const head = Buffer.alloc(4), tail = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    tail.writeUInt32BE((c ^ 0xffffffff) >>> 0);
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) rgb.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
}

// Places 240x240 RGB panels (optionally a zoomed crop) side by side.
function sheet(file, rows, crop) {
  const size = crop ? crop.size * crop.zoom : 240;
  const gap = 6;
  const width = rows[0].length * (size + gap) - gap;
  const height = rows.length * (size + gap) - gap;
  const out = Buffer.alloc(width * height * 3, 0x60);
  rows.forEach((row, r) => row.forEach((panel, c) => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const sx = crop ? crop.x + Math.floor(x / crop.zoom) : x;
        const sy = crop ? crop.y + Math.floor(y / crop.zoom) : y;
        const o = ((r * (size + gap) + y) * width + c * (size + gap) + x) * 3;
        panel.copy(out, o, (sy * 240 + sx) * 3, (sy * 240 + sx) * 3 + 3);
      }
    }
  }));
  png(file, width, height, out);
}

const rgbOf = (rgba) => Buffer.from(Array.from({ length: 57600 * 3 }, (_, i) => rgba[Math.floor(i / 3) * 4 + (i % 3)]));
const errorOf = (a, b) => Buffer.from(Array.from(a, (v, i) => Math.min(255, Math.abs(v - b[i]) * 8)));

(async () => {
  const profiles = ['classic', 'aware444', 'aware420'];
  for (const name of sources.names) {
    // The full-frame classic clip would not fit the N4R2 media partition at 84 frames.
    const frames = name === 'fullframe_detail' ? 56 : sources.FRAMES;
    const clip = sources.clip(name).slice(0, frames);
    const device = {}, fixed = {};
    for (const profile of profiles) {
      const jpgs = [];
      for (let f = 0; f < frames; f++) {
        const jpg = Buffer.from(await encode(clip[f], profile));
        jpgs.push(f ? jpg : withHeader(jpg, frames, 40));
      }
      const file = path.join(mediaDir, `${name}_${profile}_q95_40fps_${frames}f.mjpeg`);
      fs.writeFileSync(file, Buffer.concat(jpgs));
      for (const [target, exe] of [[device, arg('decoder')], [fixed, arg('refdecoder')]]) {
        execFileSync(exe, [file, `${file}.rgb565`]);
        target[profile] = fs.readFileSync(`${file}.rgb565`);
        fs.unlinkSync(`${file}.rgb565`);
      }
      console.log(path.basename(file), fs.statSync(file).size);
    }
    const f = 20, source = rgbOf(clip[f]);
    const shown = profiles.map((p) => Buffer.from(expand565(device[p], f)));
    // Top: source, classic, aware444, aware420 as decoded on the device path.
    // Bottom: absolute error x8 against the source.
    sheet(path.join(imageDir, `${name}_q95.png`), [[source, ...shown], [Buffer.alloc(source.length), ...shown.map((s) => errorOf(s, source))]]);

    // Locate the 8x8 block where the stock decoder differs most from the fixed one.
    const good = Buffer.from(expand565(fixed.classic, f));
    let worst = { score: -1 };
    for (let y = 0; y < 240; y += 8) {
      for (let x = 0; x < 240; x += 8) {
        let score = 0;
        for (let j = 0; j < 8; j++) {
          for (let i = 0; i < 24; i++) {
            const o = ((y + j) * 240 + x) * 3 + i;
            score += Math.abs(good[o] - shown[0][o]);
          }
        }
        if (score > worst.score) worst = { score, x, y };
      }
    }
    const crop = { x: Math.min(208, Math.max(0, worst.x - 12)), y: Math.min(208, Math.max(0, worst.y - 12)), size: 32, zoom: 8 };
    // source | classic on stock JPEGDEC | same file on refill-fixed JPEGDEC | aware444 on stock
    sheet(path.join(imageDir, `${name}_decoder_bug_zoom.png`), [[source, shown[0], good, shown[1]]], crop);
    console.log(name, 'worst corrupted block at', worst.x, worst.y, 'score', worst.score);
  }
})().catch((e) => { console.error(e); process.exit(1); });
