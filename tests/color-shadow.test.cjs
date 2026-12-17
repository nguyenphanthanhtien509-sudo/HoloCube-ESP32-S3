const assert = require('node:assert/strict');
const test = require('node:test');
const { load } = require('../tools/color_bench/studio_loader.cjs');

global.window = {};
require('../web/media-encoder.js');
const { compensateRgb565, canvasToJpegBytes } = window.HoloCubeEncoder;
const studio = load();
const PRESETS = Object.keys(studio.STUDIO_COLOR_PROFILES);
const N = 240 * 240;

function flat(r, g, b) {
  const d = new Uint8ClampedArray(N * 4);
  for (let i = 0; i < N; i++) { d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = 255; }
  return d;
}
function grayLevel(preset, level, mode) {
  const d = flat(level, level, level);
  studio.applyStudioColorProfile(d, studio.STUDIO_COLOR_PROFILES[preset], mode);
  return d[(120 * 240 + 120) * 4];
}

test('exact black stays exact black in every preset and mode', () => {
  for (const preset of PRESETS) {
    for (const mode of ['classic', 'detail']) {
      const d = flat(0, 0, 0);
      studio.applyStudioColorProfile(d, studio.STUDIO_COLOR_PROFILES[preset], mode);
      assert.ok(d.every((v, i) => (i % 4 === 3 ? v === 255 : v === 0)), `${preset}/${mode}`);
    }
  }
  assert.ok(compensateRgb565(flat(0, 0, 0)).every((v, i) => (i % 4 === 3 ? v === 255 : v === 0)));
});

test('tone curves never invert and detail mode never darkens shadows more than classic', () => {
  for (const preset of PRESETS) {
    let prevD = 0, prevC = 0;
    for (let level = 1; level < 256; level++) {
      const detail = grayLevel(preset, level, 'detail');
      const classic = grayLevel(preset, level, 'classic');
      assert.ok(detail >= prevD, `${preset} detail inverts at ${level}`);
      assert.ok(classic >= prevC, `${preset} classic inverts at ${level}`);
      prevD = detail; prevC = classic;
      if (level >= 5 && level <= 60) assert.ok(detail >= classic, `${preset} level ${level}: detail ${detail} < classic ${classic}`);
      if (level >= 160) assert.equal(detail, classic, `${preset} highlights must be identical at ${level}`);
    }
  }
});

test('near-black floor removes isolated noise but keeps dark detail', () => {
  const noise = flat(0, 0, 0);
  const at = (x, y) => (y * 240 + x) * 4;
  noise.set([2, 2, 2, 255], at(100, 100));
  const detail = Uint8ClampedArray.from(noise);
  studio.applyStudioColorProfile(detail, studio.STUDIO_COLOR_PROFILES.holo, 'detail');
  assert.equal(detail[at(100, 100)], 0, 'isolated level-2 pixel is noise');

  // level 4 strand inside level 12-16 hair: classic zeroes it (floor 4), detail keeps it.
  const hair = flat(14, 11, 8);
  hair.set([4, 3, 2, 255], at(100, 100));
  const classic = Uint8ClampedArray.from(hair);
  const detailHair = Uint8ClampedArray.from(hair);
  studio.applyStudioColorProfile(classic, studio.STUDIO_COLOR_PROFILES.holo, 'classic');
  studio.applyStudioColorProfile(detailHair, studio.STUDIO_COLOR_PROFILES.holo, 'detail');
  assert.equal(classic[at(100, 100)], 0);
  assert.ok(detailHair[at(100, 100)] >= 3, `strand lost: ${detailHair[at(100, 100)]}`);
});

test('RGB565 compensation fades in above black, never touches level <= 2, stays bounded', () => {
  const px = new Uint8ClampedArray([0, 0, 0, 255, 1, 2, 2, 255, 2, 2, 2, 255, 16, 16, 16, 255, 64, 64, 64, 255, 200, 200, 200, 255, 255, 255, 255, 255]);
  const out = compensateRgb565(px);
  assert.deepEqual([...out.slice(0, 12)], [0, 0, 0, 255, 1, 2, 2, 255, 2, 2, 2, 255]);
  assert.ok(out[12] >= 20 && out[12] <= 22, `level 16 R -> ${out[12]}`);
  assert.ok(out[13] >= 17 && out[13] <= 19, `level 16 G -> ${out[13]}`);
  assert.ok(out[16] > 64 && out[16] <= 68, `level 64 -> ${out[16]}`);
  assert.ok(Math.abs(out[20] - 200) <= 3, `level 200 -> ${out[20]}`); // offset crosses zero near 250
  assert.ok(out[24] <= 255 && out[24] >= 253, `level 255 -> ${out[24]}`);
  for (let i = 3; i < out.length; i += 4) assert.equal(out[i], 255);
  const random = new Uint8ClampedArray(4096 * 4);
  for (let i = 0; i < random.length; i++) random[i] = (i * 2654435761 >>> 24) & 255;
  const c = compensateRgb565(random);
  for (let i = 0; i < random.length; i += 4) for (let k = 0; k < 3; k++) assert.ok(Math.abs(c[i + k] - random[i + k]) <= 6);
});

test('encoder option changes dark frames only and keeps valid JPEG output', async () => {
  const encode = (rgba, comp) => canvasToJpegBytes({ width: 240, height: 240 }, 0.9, { getImageData: () => ({ data: rgba }) }, true, 'classic', { compensate565: comp });
  const dark = flat(18, 14, 10);
  const off = await encode(dark, false);
  const on = await encode(dark, true);
  assert.deepEqual([off[0], off[1], on[0], on[1]], [0xff, 0xd8, 0xff, 0xd8]);
  assert.deepEqual([off.at(-2), off.at(-1), on.at(-2), on.at(-1)], [0xff, 0xd9, 0xff, 0xd9]);
  assert.notDeepEqual(Buffer.from(off), Buffer.from(on));
  const black = flat(0, 0, 0);
  assert.deepEqual(Buffer.from(await encode(black, false)), Buffer.from(await encode(black, true)));
  // default call (no options) must stay identical to compensation off
  const legacy = await canvasToJpegBytes({ width: 240, height: 240 }, 0.9, { getImageData: () => ({ data: dark }) }, true);
  assert.deepEqual(Buffer.from(legacy), Buffer.from(off));
});
