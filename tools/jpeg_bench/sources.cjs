// Deterministic 240x240 RGBA benchmark clips (84 frames = 2.1 s at 40 FPS).
// Synthetic on purpose: lossless, reproducible, and free of personal media.
'use strict';
const W = 240;
const FRAMES = 84;

function hash(x, y, s) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 982451653)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function noise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x, y, s) => 0.55 * noise(x, y, s) + 0.3 * noise(x * 2.1, y * 2.1, s + 1) + 0.15 * noise(x * 4.3, y * 4.3, s + 2);
const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));

function render(shader, t) {
  const out = new Uint8ClampedArray(W * W * 4);
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      // 2x2 supersampling gives video-like anti-aliased edges.
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < 4; k++) {
        const c = shader(x + 0.25 + 0.5 * (k & 1), y + 0.25 + 0.5 * (k >> 1), t);
        r += c[0]; g += c[1]; b += c[2];
      }
      const i = (y * W + x) * 4;
      out[i] = clamp(r / 4); out[i + 1] = clamp(g / 4); out[i + 2] = clamp(b / 4); out[i + 3] = 255;
    }
  }
  return out;
}

// Saturated textured sphere, ring and sharp glyph-like bars on pure black.
function holoObject(x, y, t) {
  const cx = 120 + 8 * Math.sin(t * 0.08), cy = 112;
  const dx = (x - cx) / 62, dy = (y - cy) / 62, d2 = dx * dx + dy * dy;
  if (d2 < 1) {
    const z = Math.sqrt(1 - d2);
    const lon = Math.atan2(dx, z) + t * 0.05, lat = Math.asin(dy);
    const tex = fbm(lon * 6, lat * 6, 7);
    const light = Math.max(0.08, -0.45 * dx - 0.55 * dy + 0.7 * z);
    const spec = Math.pow(Math.max(0, -0.3 * dx - 0.4 * dy + 0.866 * z), 24) * 190;
    const hue = tex > 0.52 ? [40, 220, 255] : [30, 70, 210];
    return [hue[0] * light + spec, hue[1] * light * (0.7 + 0.6 * tex) + spec, hue[2] * light + spec];
  }
  const a = 0.35, rx = (x - cx) * Math.cos(a) + (y - cy) * Math.sin(a), ry = -(x - cx) * Math.sin(a) + (y - cy) * Math.cos(a);
  const ring = Math.abs(Math.hypot(rx / 100, ry / 30) - 1);
  if (ring < 0.045) {
    const f = 0.6 + 0.4 * Math.sin(Math.atan2(ry, rx) * 9 + t * 0.3);
    return [255 * f, 150 * f, 30 * f];
  }
  if (y > 204 && y < 218 && x > 60 && x < 180 && ((x - 60) % 9) < 5 && ((y - 204) % 6) < 4) return [235, 240, 245];
  return [0, 0, 0];
}

// Camera-like subject: skin tones, textured fabric, hair detail, soft edges.
function holoPerson(x, y, t) {
  const sx = x - 120 - 10 * Math.sin(t * 0.07), sy = y - 92 - 3 * Math.sin(t * 0.11);
  const head = Math.hypot(sx / 44, sy / 55);
  if (head < 1) {
    const shade = 1.02 - 0.5 * head * head - 0.002 * sx;
    const pore = (fbm(sx / 3, sy / 3, 11) - 0.5) * 22;
    if (sy < -24 + 8 * Math.sin(sx / 9)) {
      const hair = 30 + 80 * fbm(sx / 1.6, sy / 7, 21);
      return [hair, hair * 0.72, hair * 0.5];
    }
    if (Math.hypot((Math.abs(sx) - 17) / 8, (sy + 8) / 4) < 1) return [25, 18, 16];
    if (Math.hypot(sx / 17, (sy - 24) / (4 + 2 * Math.sin(t * 0.3))) < 1) return [150 * shade, 52 * shade, 56 * shade];
    return [224 * shade + pore, 168 * shade + pore, 136 * shade + pore];
  }
  const by = y - 150;
  if (by > 0 && Math.abs(sx) < 46 + by * 0.9) {
    const weave = (noise((sx + t) / 1.7, y / 1.7, 31) - 0.5) * 46;
    const fold = 0.75 + 0.25 * Math.sin(sx / 13 + y / 29);
    return [(170 + weave) * fold, (28 + weave * 0.4) * fold, (48 + weave * 0.5) * fold];
  }
  return [0, 0, 0];
}

// Worst case: full-frame texture with gradients, no black background.
function fullFrame(x, y, t) {
  const u = x + t * 2.2, v = y + t * 0.7;
  const a = fbm(u / 22, v / 22, 41), b = fbm(u / 5, v / 5, 51), c = noise(u / 70, v / 70, 61);
  return [40 + 190 * a * (0.6 + 0.4 * b), 35 + 150 * c + 55 * b, 60 + 150 * (1 - a) * (0.5 + 0.5 * c)];
}

function addSensorNoise(rgba, t, amp, floor) {
  for (let i = 0; i < W * W; i++) {
    const n = (hash(i, t, 71) + hash(i, t, 72) - 1) * amp;
    for (let c = 0; c < 3; c++) {
      const v = rgba[i * 4 + c];
      // "floor": the background of a keyed source stays exactly black.
      if (v > floor) rgba[i * 4 + c] = clamp(v + n + (hash(i * 3 + c, t, 73) - 0.5) * amp * 0.6);
    }
  }
  return rgba;
}

const CLIPS = {
  holo_object: (t) => render(holoObject, t),
  holo_person_noisy: (t) => addSensorNoise(render(holoPerson, t), t, 7, 0),
  fullframe_detail: (t) => addSensorNoise(render(fullFrame, t), t, 5, -1)
};

const cache = new Map();
function clip(name, frames = FRAMES) {
  const key = `${name}:${frames}`;
  if (!cache.has(key)) cache.set(key, Array.from({ length: frames }, (_, t) => CLIPS[name](t)));
  return cache.get(key);
}

module.exports = { clip, names: Object.keys(CLIPS), W, FRAMES };
