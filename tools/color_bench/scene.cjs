// Deterministic synthetic "dark portrait on black" clip with real shadow detail:
// hair strands, dark cloth folds, hand/finger shadows, a near-black ramp, specular
// highlights, exact-black hologram background and a noisy video-black strip.
// ROI ids: 0 black bg, 1 hair, 2 cloth, 3 skin(face), 4 hand, 5 ramp, 6 highlight, 7 noisy black.
// Synthetic on purpose: lossless, reproducible, free of personal media.
'use strict';
const W = 240, FRAMES = 84;
const ROI = { bg: 0, hair: 1, cloth: 2, face: 3, hand: 4, ramp: 5, high: 6, noisyBlack: 7 };
function hash(x, y, s) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s, 982451653)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function noise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const ell = (x, y, cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;

function shade(x, y, t) {
  const sway = 3 * Math.sin(t * 0.075);
  const hx = x - sway;
  // near-black ramp 0..48 (continuous gray), y 222..232
  if (y >= 222 && y < 232 && x >= 8 && x < 232) { const v = (x - 8) / 224 * 48; return [v, v, v, ROI.ramp]; }
  // noisy video black strip
  if (x < 18 && y > 96 && y < 200) { const n = Math.floor(hash(x, y, 90 + (t % 3)) * 4); return [n, n, n, ROI.noisyBlack]; }
  // specular highlights (shirt collar + button)
  if (y >= 128 && y < 134 && x > 100 && x < 140) return [244 - 6 * noise(x * 0.8, y * 0.8, 5), 244, 238, ROI.high];
  if (ell(x, y, 86, 175, 3, 3) < 1) return [252, 250, 244, ROI.high];
  // hand with finger gaps
  const he = ell(x, y, 188, 178, 22, 26);
  if (he < 1) {
    const gap = [-9, 0, 9].some((o) => Math.abs((x - 188) - o - 3 * (y - 178) / 26) < 1.1 && y < 180);
    const sh = 0.35 + 0.65 * smooth(-1, 1, -(0.5 * (x - 188) / 22 + 0.6 * (y - 178) / 26) + 0.4);
    const k = gap ? 0.07 + 0.1 * noise(x, y, 31) : sh;
    return [215 * k, 160 * k, 128 * k, ROI.hand];
  }
  // face
  const fe = ell(hx, y, 120, 92, 29, 35);
  if (fe < 1) {
    const sh = 0.30 + 0.70 * smooth(-1.1, 0.9, -(0.55 * (hx - 120) / 29 + 0.5 * (y - 92) / 35));
    const k = sh * (0.95 + 0.1 * noise(hx * 0.5, y * 0.5, 8));
    return [215 * k, 160 * k, 128 * k, ROI.face];
  }
  // hair
  if (ell(hx, y, 120, 62, 42, 46) < 1) {
    const strand = noise(hx * 0.45, y * 0.07, 11);
    const fine = noise(hx * 1.7, y * 0.2, 12);
    let v = 4 + 26 * Math.pow(strand, 1.4) + 6 * fine;
    v += 40 * Math.exp(-(((y - 42) / 4.5) ** 2)) * strand;
    const edge = smooth(0, 0.18, 1 - ell(hx, y, 120, 62, 42, 46));
    v *= edge;
    return [v * 1.0, v * 0.78, v * 0.6, ROI.hair];
  }
  // torso with folds (dark navy)
  if (y > 128 && Math.abs(hx - 120) < 40 + (y - 128) * 0.55) {
    const light = smooth(0, 1, 1 - (0.6 * (hx - 50) / 140 + 0.7 * (y - 128) / 112)) ;
    let L = 6 + 46 * light + 9 * Math.sin(hx * 0.09 + y * 0.06) + 1.6 * noise(x * 1.5, y * 1.5, 3);
    L = Math.max(2, L);
    return [L * 0.78, L * 0.88, L * 1.15, ROI.cloth];
  }
  return [0, 0, 0, ROI.bg];
}

function frame(t) {
  const rgba = new Uint8ClampedArray(W * W * 4);
  const roi = new Uint8Array(W * W);
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0, id = 0;
      const votes = {};
      for (let k = 0; k < 4; k++) {
        const c = shade(x + 0.25 + 0.5 * (k & 1), y + 0.25 + 0.5 * (k >> 1), t);
        r += c[0]; g += c[1]; b += c[2]; votes[c[3]] = (votes[c[3]] || 0) + 1;
      }
      let best = 0;
      for (const [k, v] of Object.entries(votes)) if (v > best) { best = v; id = Number(k); }
      r /= 4; g /= 4; b /= 4;
      const i = y * W + x;
      if (id !== ROI.bg && id !== ROI.noisyBlack && id !== ROI.ramp && r + g + b > 0) {
        // video-like temporal grain (sigma ~0.9 level)
        const n = (hash(x, y, 1000 + t) + hash(x, y, 2000 + t) - 1) * 2.2;
        r += n; g += n * 0.9; b += n * 1.1;
      }
      rgba[i * 4] = Math.round(r); rgba[i * 4 + 1] = Math.round(g); rgba[i * 4 + 2] = Math.round(b); rgba[i * 4 + 3] = 255;
      roi[i] = id;
    }
  }
  return { rgba, roi };
}
const clip = (frames = FRAMES) => Array.from({ length: frames }, (_, t) => frame(t));
module.exports = { clip, ROI, W, FRAMES };
