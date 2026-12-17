// Image metrics on the RGB565 frames produced by the real decoder, compared with
// the 240x240 RGB source that entered the encoder.
'use strict';
const N = 240 * 240;

// Host harness output is the DMA byte stream: big-endian RGB565.
function expand565(buf, frame) {
  const out = new Uint8Array(N * 3);
  const base = frame * N * 2;
  for (let i = 0; i < N; i++) {
    const v = (buf[base + i * 2] << 8) | buf[base + i * 2 + 1];
    const r = v >> 11, g = (v >> 5) & 63, b = v & 31;
    out[i * 3] = (r << 3) | (r >> 2);
    out[i * 3 + 1] = (g << 2) | (g >> 4);
    out[i * 3 + 2] = (b << 3) | (b >> 2);
  }
  return out;
}

const LIN = Float64Array.from({ length: 256 }, (_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : Math.pow((v / 255 + 0.055) / 1.055, 2.4)));
const f3 = (t) => (t > 0.008856451679 ? Math.cbrt(t) : 7.787037 * t + 16 / 116);
function lab(r, g, b) {
  const R = LIN[r], G = LIN[g], B = LIN[b];
  const x = f3((0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047);
  const y = f3(0.2126729 * R + 0.7151522 * G + 0.072175 * B);
  const z = f3((0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

function deltaE2000(a, b) {
  const rad = Math.PI / 180;
  const c1 = Math.hypot(a[1], a[2]), c2 = Math.hypot(b[1], b[2]);
  const cm7 = Math.pow((c1 + c2) / 2, 7);
  const g = 0.5 * (1 - Math.sqrt(cm7 / (cm7 + 6103515625)));
  const a1 = a[1] * (1 + g), a2 = b[1] * (1 + g);
  const C1 = Math.hypot(a1, a[2]), C2 = Math.hypot(a2, b[2]);
  const h1 = C1 ? (Math.atan2(a[2], a1) / rad + 360) % 360 : 0;
  const h2 = C2 ? (Math.atan2(b[2], a2) / rad + 360) % 360 : 0;
  const dL = b[0] - a[0], dC = C2 - C1;
  let dh = 0;
  if (C1 && C2) {
    dh = h2 - h1;
    if (dh > 180) dh -= 360; else if (dh < -180) dh += 360;
  }
  const dH = 2 * Math.sqrt(C1 * C2) * Math.sin((dh * rad) / 2);
  const Lm = (a[0] + b[0]) / 2, Cm = (C1 + C2) / 2;
  let hm = h1 + h2;
  if (C1 && C2) {
    if (Math.abs(h1 - h2) > 180) hm += hm < 360 ? 360 : -360;
    hm /= 2;
  }
  const T = 1 - 0.17 * Math.cos((hm - 30) * rad) + 0.24 * Math.cos(2 * hm * rad) +
    0.32 * Math.cos((3 * hm + 6) * rad) - 0.2 * Math.cos((4 * hm - 63) * rad);
  const dTheta = 30 * Math.exp(-Math.pow((hm - 275) / 25, 2));
  const Cm7 = Math.pow(Cm, 7);
  const Rc = 2 * Math.sqrt(Cm7 / (Cm7 + 6103515625));
  const L50 = (Lm - 50) * (Lm - 50);
  const Sl = 1 + (0.015 * L50) / Math.sqrt(20 + L50);
  const Sc = 1 + 0.045 * Cm, Sh = 1 + 0.015 * Cm * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt(Math.pow(dL / Sl, 2) + Math.pow(dC / Sc, 2) + Math.pow(dH / Sh, 2) + Rt * (dC / Sc) * (dH / Sh));
}

function luma(rgbLike, stride) {
  const y = new Float64Array(N);
  for (let i = 0; i < N; i++) y[i] = 0.299 * rgbLike[i * stride] + 0.587 * rgbLike[i * stride + 1] + 0.114 * rgbLike[i * stride + 2];
  return y;
}

function ssim(a, b) {
  let sum = 0, count = 0;
  for (let y = 0; y + 8 <= 240; y += 4) {
    for (let x = 0; x + 8 <= 240; x += 4) {
      let ma = 0, mb = 0, aa = 0, bb = 0, ab = 0;
      for (let j = 0; j < 8; j++) {
        for (let i = 0; i < 8; i++) {
          const k = (y + j) * 240 + x + i, p = a[k], q = b[k];
          ma += p; mb += q; aa += p * p; bb += q * q; ab += p * q;
        }
      }
      ma /= 64; mb /= 64;
      const va = aa / 64 - ma * ma, vb = bb / 64 - mb * mb, cov = ab / 64 - ma * mb;
      // Skip windows that are black in both images so a black background cannot inflate the score.
      if (ma < 1 && mb < 1) continue;
      sum += ((2 * ma * mb + 6.5025) * (2 * cov + 58.5225)) / ((ma * ma + mb * mb + 6.5025) * (va + vb + 58.5225));
      count++;
    }
  }
  return count ? sum / count : 1;
}

function percentile(values, p) {
  const s = Float64Array.from(values).sort();
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0;
}

// sources: RGBA frames; decoded: harness output buffer.
function evaluate(sources, decoded) {
  let sse = 0, n = 0, hiSse = 0, hiN = 0, ssimSum = 0, blackN = 0, blackOk = 0, hue = 0, hueN = 0;
  let cSrc = 0, cDec = 0, flick = 0, flickN = 0;
  const dE = [];
  let prevSrcY = null, prevDecY = null;
  for (let f = 0; f < sources.length; f++) {
    const src = sources[f], dec = expand565(decoded, f);
    const sy = luma(src, 4), dy = luma(dec, 3);
    ssimSum += ssim(sy, dy);
    for (let i = 0; i < N; i++) {
      const r = src[i * 4], g = src[i * 4 + 1], b = src[i * 4 + 2];
      const R = dec[i * 3], G = dec[i * 3 + 1], B = dec[i * 3 + 2];
      // Source pixels the panel would show as black anyway.
      if (r < 8 && g < 4 && b < 8) {
        blackN++;
        if (!R && !G && !B) blackOk++;
      }
      const e = (r - R) ** 2 + (g - G) ** 2 + (b - B) ** 2;
      // PSNR over visible content only (source or output not black).
      if (r >= 8 || g >= 4 || b >= 8 || R || G || B) { sse += e; n += 3; }
      if (sy[i] >= 190) { hiSse += e; hiN += 3; }
      if (prevSrcY && Math.abs(sy[i] - prevSrcY[i]) < 0.5) {
        flick += Math.abs(dy[i] - prevDecY[i]); flickN++;
      }
      if (((i + f) & 3) === 0 && (r >= 8 || g >= 4 || b >= 8 || R || G || B)) {
        const a = lab(r, g, b), c = lab(R, G, B);
        dE.push(deltaE2000(a, c));
        const ca = Math.hypot(a[1], a[2]), cc = Math.hypot(c[1], c[2]);
        if (ca > 15 && a[0] > 10) {
          cSrc += ca; cDec += cc;
          let d = Math.abs(Math.atan2(c[2], c[1]) - Math.atan2(a[2], a[1])) * (180 / Math.PI);
          if (d > 180) d = 360 - d;
          hue += d; hueN++;
        }
      }
    }
    prevSrcY = sy; prevDecY = dy;
  }
  const psnr = (s, k) => (k && s ? 10 * Math.log10((255 * 255 * k) / s) : 99);
  return {
    psnr: psnr(sse, n),
    ssim: ssimSum / sources.length,
    dE: dE.reduce((a, b) => a + b, 0) / Math.max(1, dE.length),
    dEp95: percentile(dE, 0.95),
    hueErr: hueN ? hue / hueN : 0,
    chromaPct: cSrc ? (100 * cDec) / cSrc : 100,
    blackPct: blackN ? (100 * blackOk) / blackN : null,
    highlightPsnr: hiN ? psnr(hiSse, hiN) : null,
    flicker: flickN > 500 ? flick / flickN : null
  };
}

module.exports = { evaluate, expand565, percentile };
