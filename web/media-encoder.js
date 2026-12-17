(function () {
  const OUTPUT_SIZE = 240;
  const SHARED_TEXT_ENCODER = new TextEncoder();

  function createEncodeSurface() {
    if (typeof OffscreenCanvas !== 'undefined' && typeof OffscreenCanvas.prototype.convertToBlob === 'function') {
      const canvas = new OffscreenCanvas(OUTPUT_SIZE, OUTPUT_SIZE);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) return { canvas, ctx, isOffscreen: true };
    }
    const canvas = document.createElement('canvas');
    canvas.width = OUTPUT_SIZE;
    canvas.height = OUTPUT_SIZE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    return { canvas, ctx, isOffscreen: false };
  }

  function releaseEncodeSurface(surface) {
    if (!surface || !surface.canvas) return;
    surface.canvas.width = 0;
    surface.canvas.height = 0;
  }

  function buildComSegment(metaText) {
    const payload = SHARED_TEXT_ENCODER.encode(metaText);
    const length = payload.length + 2;
    const segment = new Uint8Array(2 + length);
    segment[0] = 0xff;
    segment[1] = 0xfe;
    segment[2] = (length >> 8) & 0xff;
    segment[3] = length & 0xff;
    segment.set(payload, 4);
    return segment;
  }

  function injectComAfterSoi(jpegBytes, metaText) {
    if (jpegBytes.length < 2 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
      return jpegBytes;
    }
    const com = buildComSegment(metaText);
    const out = new Uint8Array(jpegBytes.length + com.length);
    out.set(jpegBytes.subarray(0, 2), 0);
    out.set(com, 2);
    out.set(jpegBytes.subarray(2), 2 + com.length);
    return out;
  }

  function concatChunks(chunks) {
    const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (let i = 0; i < chunks.length; i += 1) {
      const chunk = chunks[i];
      out.set(chunk, offset);
      offset += chunk.byteLength;
      chunks[i] = null;
    }
    chunks.length = 0;
    return out;
  }

  function waitForSeek(video, targetTime, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      if (Math.abs(video.currentTime - targetTime) < 0.0005 && video.readyState >= 2 && !video.seeking) {
        resolve();
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('Hết thời gian chờ seek frame video.'));
      }, 6000);

      const onSeeked = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error('Lỗi giải mã frame video khi seek.'));
      };
      const onAbort = () => {
        cleanup();
        reject(new DOMException('Aborted', 'AbortError'));
      };
      const cleanup = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        video.removeEventListener('seeked', onSeeked);
        video.removeEventListener('error', onError);
        signal?.removeEventListener('abort', onAbort);
      };

      video.addEventListener('seeked', onSeeked, { once: true });
      video.addEventListener('error', onError, { once: true });
      signal?.addEventListener('abort', onAbort, { once: true });
      video.currentTime = targetTime;
    });
  }

  const J444_ZIGZAG = new Uint8Array([
    0, 1, 5, 6, 14, 15, 27, 28,
    2, 4, 7, 13, 16, 26, 29, 42,
    3, 8, 12, 17, 25, 30, 41, 43,
    9, 11, 18, 24, 31, 40, 44, 53,
    10, 19, 23, 32, 39, 45, 52, 54,
    20, 22, 33, 38, 46, 51, 55, 60,
    21, 34, 37, 47, 50, 56, 59, 61,
    35, 36, 48, 49, 57, 58, 62, 63
  ]);
  const J444_LUMA_Q = [
    16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55,
    14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
    18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92,
    49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99
  ];
  const J444_CHROMA_Q = [
    17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99,
    24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
    99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
    99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99
  ];
  const J444_DC_LUM_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
  const J444_DC_LUM_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const J444_AC_LUM_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
  const J444_AC_LUM_VALS = [
    0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
    0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
    0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
    0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
    0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
    0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
    0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
    0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
    0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
    0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa
  ];
  const J444_DC_CHR_BITS = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
  const J444_DC_CHR_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const J444_AC_CHR_BITS = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
  const J444_AC_CHR_VALS = [
    0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71,
    0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0,
    0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
    0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
    0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
    0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
    0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
    0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
    0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
    0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa
  ];
  const J444_AAN = [1.0, 1.387039845, 1.306562965, 1.175875602, 1.0, 0.785694958, 0.541196100, 0.275899379];

  function buildJpegHuff(bits, vals) {
    const code = new Uint16Array(256);
    const len = new Uint8Array(256);
    let p = 0;
    let c = 0;
    for (let l = 1; l <= 16; l += 1) {
      for (let i = 0; i < bits[l - 1]; i += 1) {
        const v = vals[p++];
        code[v] = c++;
        len[v] = l;
      }
      c <<= 1;
    }
    return { code, len };
  }

  const J444_H_DC_LUM = buildJpegHuff(J444_DC_LUM_BITS, J444_DC_LUM_VALS);
  const J444_H_AC_LUM = buildJpegHuff(J444_AC_LUM_BITS, J444_AC_LUM_VALS);
  const J444_H_DC_CHR = buildJpegHuff(J444_DC_CHR_BITS, J444_DC_CHR_VALS);
  const J444_H_AC_CHR = buildJpegHuff(J444_AC_CHR_BITS, J444_AC_CHR_VALS);
  const j444TmpDct = new Float32Array(64);
  const j444Du = new Int32Array(64);
  const j444BlkY = new Float32Array(64);
  const j444BlkCb = new Float32Array(64);
  const j444BlkCr = new Float32Array(64);

  function makeJ444Quant(base, quality) {
    const q = Math.max(1, Math.min(100, Math.round(quality)));
    const s = q < 50 ? Math.floor(5000 / q) : (200 - 2 * q);
    const qt = new Uint8Array(64);
    const fdt = new Float32Array(64);
    for (let i = 0; i < 64; i += 1) {
      let v = Math.floor((base[i] * s + 50) / 100);
      if (v < 1) v = 1;
      else if (v > 255) v = 255;
      qt[J444_ZIGZAG[i]] = v;
    }
    for (let r = 0, k = 0; r < 8; r += 1) {
      for (let c = 0; c < 8; c += 1, k += 1) {
        fdt[k] = 1.0 / (qt[J444_ZIGZAG[k]] * J444_AAN[r] * J444_AAN[c] * 8.0);
      }
    }
    return { qt, fdt };
  }

  // In-place AAN forward DCT.
  function j444ForwardDct(d) {
    for (let i = 0; i < 64; i += 8) {
      const t0 = d[i] + d[i + 7], t7 = d[i] - d[i + 7];
      const t1 = d[i + 1] + d[i + 6], t6 = d[i + 1] - d[i + 6];
      const t2 = d[i + 2] + d[i + 5], t5 = d[i + 2] - d[i + 5];
      const t3 = d[i + 3] + d[i + 4], t4 = d[i + 3] - d[i + 4];
      const t10 = t0 + t3, t13 = t0 - t3, t11 = t1 + t2, t12 = t1 - t2;
      d[i] = t10 + t11;
      d[i + 4] = t10 - t11;
      const z1 = (t12 + t13) * 0.707106781;
      d[i + 2] = t13 + z1;
      d[i + 6] = t13 - z1;
      const t10b = t4 + t5, t11b = t5 + t6, t12b = t6 + t7;
      const z5 = (t10b - t12b) * 0.382683433;
      const z2 = 0.541196100 * t10b + z5;
      const z4 = 1.306562965 * t12b + z5;
      const z3 = t11b * 0.707106781;
      const z11 = t7 + z3, z13 = t7 - z3;
      d[i + 5] = z13 + z2;
      d[i + 3] = z13 - z2;
      d[i + 1] = z11 + z4;
      d[i + 7] = z11 - z4;
    }
    for (let i = 0; i < 8; i += 1) {
      const t0 = d[i] + d[i + 56], t7 = d[i] - d[i + 56];
      const t1 = d[i + 8] + d[i + 48], t6 = d[i + 8] - d[i + 48];
      const t2 = d[i + 16] + d[i + 40], t5 = d[i + 16] - d[i + 40];
      const t3 = d[i + 24] + d[i + 32], t4 = d[i + 24] - d[i + 32];
      const t10 = t0 + t3, t13 = t0 - t3, t11 = t1 + t2, t12 = t1 - t2;
      d[i] = t10 + t11;
      d[i + 32] = t10 - t11;
      const z1 = (t12 + t13) * 0.707106781;
      d[i + 16] = t13 + z1;
      d[i + 48] = t13 - z1;
      const t10b = t4 + t5, t11b = t5 + t6, t12b = t6 + t7;
      const z5 = (t10b - t12b) * 0.382683433;
      const z2 = 0.541196100 * t10b + z5;
      const z4 = 1.306562965 * t12b + z5;
      const z3 = t11b * 0.707106781;
      const z11 = t7 + z3, z13 = t7 - z3;
      d[i + 40] = z13 + z2;
      d[i + 24] = z13 - z2;
      d[i + 8] = z11 + z4;
      d[i + 56] = z11 - z4;
    }
  }

  function processJ444Unit(block, fdt, dcPrev, dcH, acH, writeBits) {
    j444TmpDct.set(block);
    const d = j444TmpDct;
    j444ForwardDct(d);
    for (let i = 0; i < 64; i += 1) {
      const val = d[i] * fdt[i];
      j444Du[J444_ZIGZAG[i]] = val > 0 ? Math.floor(val + 0.5) : Math.ceil(val - 0.5);
    }
    const diff = j444Du[0] - dcPrev;
    const dc = j444Du[0];
    if (diff === 0) {
      writeBits(dcH.code[0], dcH.len[0]);
    } else {
      const a = diff < 0 ? -diff : diff;
      const nb = 32 - Math.clz32(a);
      writeBits(dcH.code[nb], dcH.len[nb]);
      writeBits(diff < 0 ? (diff + (1 << nb) - 1) : diff, nb);
    }
    let end0 = 63;
    while (end0 > 0 && j444Du[end0] === 0) end0 -= 1;
    if (end0 === 0) {
      writeBits(acH.code[0], acH.len[0]);
      return dc;
    }
    let idx = 1;
    while (idx <= end0) {
      const st = idx;
      while (j444Du[idx] === 0 && idx <= end0) idx += 1;
      let zr = idx - st;
      while (zr >= 16) {
        writeBits(acH.code[0xf0], acH.len[0xf0]);
        zr -= 16;
      }
      const v = j444Du[idx];
      const a = v < 0 ? -v : v;
      const nb = 32 - Math.clz32(a);
      writeBits(acH.code[(zr << 4) | nb], acH.len[(zr << 4) | nb]);
      writeBits(v < 0 ? (v + (1 << nb) - 1) : v, nb);
      idx += 1;
    }
    if (end0 !== 63) writeBits(acH.code[0], acH.len[0]);
    return dc;
  }

  // UI quality (0..1) to the libjpeg-style quality of each table.
  function jpegQualityPair(quality) {
    const qLuma = Math.max(55, Math.min(96, Math.round(52 + quality * 44)));
    return { qLuma, qChroma: Math.min(97, qLuma + 8) };
  }

  function encodeRgbaToJpeg444(rgba, w, h, quality) {
    const { qLuma, qChroma } = jpegQualityPair(quality);
    const lumT = makeJ444Quant(J444_LUMA_Q, qLuma);
    const chrT = makeJ444Quant(J444_CHROMA_Q, qChroma);
    const bytes = [];
    const w8 = (v) => bytes.push(v & 0xff);
    const w16 = (v) => bytes.push((v >> 8) & 0xff, v & 0xff);
    let bitBuf = 0;
    let bitCnt = 0;
    function writeBits(code, n) {
      bitBuf = (bitBuf << n) | (code & ((1 << n) - 1));
      bitCnt += n;
      while (bitCnt >= 8) {
        bitCnt -= 8;
        const b = (bitBuf >>> bitCnt) & 0xff;
        bytes.push(b);
        if (b === 0xff) bytes.push(0x00);
      }
    }
    w16(0xffd8);
    w16(0xffe0);
    w16(16);
    bytes.push(0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0);
    w16(0xffdb);
    w16(132);
    w8(0);
    for (let i = 0; i < 64; i += 1) w8(lumT.qt[i]);
    w8(1);
    for (let i = 0; i < 64; i += 1) w8(chrT.qt[i]);
    w16(0xffc0);
    w16(17);
    w8(8);
    w16(h);
    w16(w);
    w8(3);
    w8(1); w8(0x11); w8(0);
    w8(2); w8(0x11); w8(1);
    w8(3); w8(0x11); w8(1);
    const writeDht = (cls, bits, vals) => {
      w8(cls);
      for (let i = 0; i < 16; i += 1) w8(bits[i]);
      for (let i = 0; i < vals.length; i += 1) w8(vals[i]);
    };
    w16(0xffc4);
    w16(2 + 4 * 17 + J444_DC_LUM_VALS.length + J444_AC_LUM_VALS.length + J444_DC_CHR_VALS.length + J444_AC_CHR_VALS.length);
    writeDht(0x00, J444_DC_LUM_BITS, J444_DC_LUM_VALS);
    writeDht(0x10, J444_AC_LUM_BITS, J444_AC_LUM_VALS);
    writeDht(0x01, J444_DC_CHR_BITS, J444_DC_CHR_VALS);
    writeDht(0x11, J444_AC_CHR_BITS, J444_AC_CHR_VALS);
    w16(0xffda);
    w16(12);
    w8(3); w8(1); w8(0); w8(2); w8(0x11); w8(3); w8(0x11); w8(0); w8(63); w8(0);

    let dcY = 0;
    let dcCb = 0;
    let dcCr = 0;
    for (let my = 0; my < h; my += 8) {
      for (let mx = 0; mx < w; mx += 8) {
        for (let r = 0, p = 0; r < 8; r += 1) {
          const py = Math.min(h - 1, my + r) * w;
          for (let c = 0; c < 8; c += 1, p += 1) {
            const idx = (py + Math.min(w - 1, mx + c)) * 4;
            const R = rgba[idx];
            const G = rgba[idx + 1];
            const B = rgba[idx + 2];
            j444BlkY[p] = 0.299 * R + 0.587 * G + 0.114 * B - 128;
            j444BlkCb[p] = -0.168736 * R - 0.331264 * G + 0.5 * B;
            j444BlkCr[p] = 0.5 * R - 0.418688 * G - 0.081312 * B;
          }
        }
        dcY = processJ444Unit(j444BlkY, lumT.fdt, dcY, J444_H_DC_LUM, J444_H_AC_LUM, writeBits);
        dcCb = processJ444Unit(j444BlkCb, chrT.fdt, dcCb, J444_H_DC_CHR, J444_H_AC_CHR, writeBits);
        dcCr = processJ444Unit(j444BlkCr, chrT.fdt, dcCr, J444_H_DC_CHR, J444_H_AC_CHR, writeBits);
      }
    }
    if (bitCnt > 0) writeBits((1 << (8 - bitCnt)) - 1, 8 - bitCnt);
    w16(0xffd9);
    return new Uint8Array(bytes);
  }

  // ---------------------------------------------------------------------------
  // Decoder-aware encoder (opt-in profiles "aware444" / "aware420").
  // Same baseline JPEG and quality mapping as above, matched to JPEGDEC 1.8.5 on
  // ESP32-S3. Benchmark: tools/jpeg_bench.
  // ---------------------------------------------------------------------------
  const J444_NATURAL = new Uint8Array(64);
  for (let n = 0; n < 64; n += 1) J444_NATURAL[J444_ZIGZAG[n]] = n;

  // JPEGDEC folds the AAN scale into each quantiser step with integer truncation,
  // (q * SCALE[i]) >> 12, so small steps dequantise too low (some become zero).
  const AWARE_SCALE = [
    16384, 22725, 21407, 19266, 16384, 12873, 8867, 4520, 22725, 31521, 29692, 26722, 22725, 17855, 12299, 6270,
    21407, 29692, 27969, 25172, 21407, 16819, 11585, 5906, 19266, 26722, 25172, 22654, 19266, 15137, 10426, 5315,
    16384, 22725, 21407, 19266, 16384, 12873, 8867, 4520, 12873, 17855, 16819, 15137, 12873, 10114, 6967, 3552,
    8867, 12299, 11585, 10426, 8867, 6967, 4799, 2446, 4520, 6270, 5906, 5315, 4520, 3552, 2446, 1247
  ];
  const AWARE_LAMBDA = 0.015; // trellis: distortion (quantiser steps squared) per bit
  const AWARE_SYMBOL_BITS = 4; // decoder work per Huffman symbol, expressed in bits

  const awareStep = (q, i) => (((q * AWARE_SCALE[i]) >> 12) * 4096) / AWARE_SCALE[i];

  function makeAwareQuant(base, quality) {
    const s = quality < 50 ? Math.floor(5000 / quality) : 200 - 2 * quality;
    const zig = new Uint8Array(64);
    const fdt = new Float32Array(64);
    for (let i = 0; i < 64; i += 1) {
      const wanted = Math.max(1, Math.min(255, Math.floor((base[i] * s + 50) / 100)));
      // Pick a nearby step (within about 15%) that survives the truncation, so
      // the browser preview and the device reconstruct nearly the same values.
      const reach = Math.max(1, Math.round(wanted * 0.15));
      let q = wanted;
      let bestError = Infinity;
      for (let c = Math.max(1, wanted - reach); c <= Math.min(255, wanted + reach); c += 1) {
        const error = Math.abs(c - awareStep(c, i)) / c + (0.05 * Math.abs(c - wanted)) / wanted;
        if (error < bestError) {
          bestError = error;
          q = c;
        }
      }
      zig[J444_ZIGZAG[i]] = q;
      // Divide by the step the device will really apply; zero means "never send".
      const step = awareStep(q, i) || 1e9;
      fdt[i] = 1.0 / (step * J444_AAN[i >> 3] * J444_AAN[i & 7] * 8.0);
    }
    return { zig, fdt };
  }

  // Rate-distortion trellis over the AC coefficients of one block.
  const tZero = new Float64Array(65);
  const tCost = new Float64Array(64);
  const tPrev = new Int32Array(64);
  const tLevel = new Int32Array(64);
  const tNodes = new Int32Array(64);
  function trellisBlock(coef, levels, offset, ac) {
    tZero[1] = 0;
    for (let k = 1; k < 64; k += 1) {
      const u = coef[J444_NATURAL[k]];
      tZero[k + 1] = tZero[k] + u * u;
    }
    tNodes[0] = 0;
    tCost[0] = 0;
    let nodes = 1;
    const eob = AWARE_LAMBDA * (ac.len[0] + AWARE_SYMBOL_BITS);
    let best = tZero[64] + eob;
    let bestLast = 0;
    for (let k = 1; k < 64; k += 1) {
      const u = coef[J444_NATURAL[k]];
      const mag = Math.abs(u);
      const top = Math.floor(mag + 0.5);
      if (!top) continue;
      let cost = Infinity;
      for (let v = top; v >= Math.max(1, top - 1); v -= 1) {
        const size = 32 - Math.clz32(v);
        const dist = (mag - v) * (mag - v);
        for (let n = 0; n < nodes; n += 1) {
          const j = tNodes[n];
          const run = k - j - 1;
          const rate = (ac.len[((run & 15) << 4) | size] || 16) + size + AWARE_SYMBOL_BITS +
            (run >> 4) * (ac.len[0xf0] + AWARE_SYMBOL_BITS);
          const c = tCost[j] + (tZero[k] - tZero[j + 1]) + dist + AWARE_LAMBDA * rate;
          if (c < cost) {
            cost = c;
            tPrev[k] = j;
            tLevel[k] = u < 0 ? -v : v;
          }
        }
      }
      tCost[k] = cost;
      tNodes[nodes++] = k;
      const total = cost + (tZero[64] - tZero[k + 1]) + (k < 63 ? eob : 0);
      if (total < best) {
        best = total;
        bestLast = k;
      }
    }
    for (let k = bestLast; k > 0; k = tPrev[k]) levels[offset + k] = tLevel[k];
  }

  // Optimal Huffman table with per-symbol length limits (package-merge).
  // JPEGDEC on a 32-bit CPU refills its bit register before an AC code but not
  // before the extra bits, so decoding is only reliable when
  // codeLength + extraBits <= 17; the Annex K tables break that rule and the
  // device then shows wrong blocks. Its fast tables additionally need DC codes
  // <= 6 bits and AC codes <= 10 bits unless they carry an all-ones prefix.
  function optimalHuffTable(isAc, freq) {
    const deepest = isAc ? 10 : 6;
    const used = [];
    for (let s = 0; s < 256; s += 1) {
      if (freq[s]) used.push({ w: freq[s], s: [s], max: isAc ? Math.min(10, 17 - (s & 15)) : 6 });
    }
    used.push({ w: 0.5, s: [256], max: deepest }); // reserves the all-ones code (ITU T.81 K.2)
    used.sort((a, b) => a.w - b.w || b.s[0] - a.s[0]);
    let list = [];
    for (let depth = deepest; depth >= 1; depth -= 1) {
      const merged = [];
      for (let i = 0; i + 1 < list.length; i += 2) merged.push({ w: list[i].w + list[i + 1].w, s: list[i].s.concat(list[i + 1].s) });
      const leaves = used.filter((leaf) => leaf.max >= depth);
      list = [];
      let a = 0;
      let b = 0;
      while (a < leaves.length || b < merged.length) {
        if (b >= merged.length || (a < leaves.length && leaves[a].w <= merged[b].w)) list.push(leaves[a++]);
        else list.push(merged[b++]);
      }
    }
    const lengths = new Int32Array(257);
    for (let i = 0; i < 2 * used.length - 2; i += 1) for (const s of list[i].s) lengths[s] += 1;
    const vals = [];
    for (let s = 0; s < 256; s += 1) if (lengths[s]) vals.push(s);
    vals.sort((a, b) => lengths[a] - lengths[b] || a - b);
    // The reserved symbol must own the last, longest code. Trading lengths only
    // ever shortens the real symbol, so its limit still holds.
    const longest = vals[vals.length - 1];
    if (lengths[longest] > lengths[256]) {
      const shorter = lengths[256];
      lengths[256] = lengths[longest];
      lengths[longest] = shorter;
      vals.sort((a, b) => lengths[a] - lengths[b] || a - b);
    }
    const bits = new Array(16).fill(0);
    for (const s of vals) bits[lengths[s] - 1] += 1;
    return { bits, vals };
  }

  function encodeRgbaToJpegAware(rgba, w, h, quality, subsample420 = false) {
    const { qLuma, qChroma } = jpegQualityPair(quality);
    const quants = [makeAwareQuant(J444_LUMA_Q, qLuma), makeAwareQuant(J444_CHROMA_Q, qChroma)];
    const sub = subsample420 ? 2 : 1;
    const planes = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
    for (let i = 0; i < w * h; i += 1) {
      const R = rgba[i * 4];
      const G = rgba[i * 4 + 1];
      const B = rgba[i * 4 + 2];
      planes[0][i] = 0.299 * R + 0.587 * G + 0.114 * B - 128;
      planes[1][i] = -0.168736 * R - 0.331264 * G + 0.5 * B;
      planes[2][i] = 0.5 * R - 0.418688 * G - 0.081312 * B;
    }
    const cw = Math.ceil(w / sub);
    const ch = Math.ceil(h / sub);
    if (sub === 2) {
      for (let c = 1; c <= 2; c += 1) {
        const full = planes[c];
        const half = new Float32Array(cw * ch);
        for (let y = 0; y < ch; y += 1) {
          const top = y * 2 * w;
          const bottom = Math.min(h - 1, y * 2 + 1) * w;
          for (let x = 0; x < cw; x += 1) {
            const right = Math.min(w - 1, x * 2 + 1);
            half[y * cw + x] = (full[top + x * 2] + full[top + right] + full[bottom + x * 2] + full[bottom + right]) / 4;
          }
        }
        planes[c] = half;
      }
    }

    // Pass 1: quantised levels (zigzag order) for every block in scan order.
    const mcu = 8 * sub;
    const blockCount = Math.ceil(w / mcu) * Math.ceil(h / mcu) * (sub * sub + 2);
    const levels = new Int16Array(blockCount * 64);
    const components = new Uint8Array(blockCount);
    const block = new Float32Array(64);
    const coef = new Float64Array(64);
    let index = 0;
    const addBlock = (comp, pw, ph, bx, by) => {
      const plane = planes[comp];
      for (let r = 0, p = 0; r < 8; r += 1) {
        const row = Math.min(ph - 1, by + r) * pw;
        for (let c = 0; c < 8; c += 1, p += 1) block[p] = plane[row + Math.min(pw - 1, bx + c)];
      }
      j444ForwardDct(block);
      const quant = quants[comp ? 1 : 0];
      for (let i = 0; i < 64; i += 1) coef[i] = block[i] * quant.fdt[i];
      const offset = index * 64;
      levels[offset] = coef[0] > 0 ? Math.floor(coef[0] + 0.5) : Math.ceil(coef[0] - 0.5);
      trellisBlock(coef, levels, offset, comp ? J444_H_AC_CHR : J444_H_AC_LUM);
      components[index++] = comp;
    };
    for (let my = 0; my < h; my += mcu) {
      for (let mx = 0; mx < w; mx += mcu) {
        for (let v = 0; v < sub; v += 1) {
          for (let u = 0; u < sub; u += 1) addBlock(0, w, h, mx + u * 8, my + v * 8);
        }
        addBlock(1, cw, ch, mx / sub, my / sub);
        addBlock(2, cw, ch, mx / sub, my / sub);
      }
    }

    // Entropy symbols; table order: DC luma, AC luma, DC chroma, AC chroma.
    const forEachSymbol = (emit) => {
      const dc = [0, 0, 0];
      for (let b = 0; b < blockCount; b += 1) {
        const comp = components[b];
        const t = comp ? 2 : 0;
        const offset = b * 64;
        const diff = levels[offset] - dc[comp];
        dc[comp] = levels[offset];
        const dsize = diff ? 32 - Math.clz32(Math.abs(diff)) : 0;
        emit(t, dsize, diff < 0 ? diff + (1 << dsize) - 1 : diff, dsize);
        let end = 63;
        while (end > 0 && !levels[offset + end]) end -= 1;
        let run = 0;
        for (let k = 1; k <= end; k += 1) {
          const v = levels[offset + k];
          if (!v) {
            run += 1;
            continue;
          }
          for (; run >= 16; run -= 16) emit(t + 1, 0xf0, 0, 0);
          const size = 32 - Math.clz32(Math.abs(v));
          emit(t + 1, (run << 4) | size, v < 0 ? v + (1 << size) - 1 : v, size);
          run = 0;
        }
        if (end !== 63) emit(t + 1, 0, 0, 0);
      }
    };
    const freq = [0, 1, 2, 3].map(() => new Uint32Array(256));
    forEachSymbol((t, symbol) => { freq[t][symbol] += 1; });
    const tables = freq.map((f, t) => optimalHuffTable((t & 1) === 1, f));
    const codes = tables.map((t) => buildJpegHuff(t.bits, t.vals));

    // Pass 2: headers and entropy data.
    const bytes = [];
    const w8 = (v) => bytes.push(v & 0xff);
    const w16 = (v) => bytes.push((v >> 8) & 0xff, v & 0xff);
    w16(0xffd8);
    w16(0xffe0);
    w16(16);
    bytes.push(0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0);
    w16(0xffdb);
    w16(132);
    w8(0);
    for (let i = 0; i < 64; i += 1) w8(quants[0].zig[i]);
    w8(1);
    for (let i = 0; i < 64; i += 1) w8(quants[1].zig[i]);
    w16(0xffc0);
    w16(17);
    w8(8);
    w16(h);
    w16(w);
    w8(3);
    w8(1); w8(sub === 2 ? 0x22 : 0x11); w8(0);
    w8(2); w8(0x11); w8(1);
    w8(3); w8(0x11); w8(1);
    w16(0xffc4);
    w16(2 + tables.reduce((sum, t) => sum + 17 + t.vals.length, 0));
    [0x00, 0x10, 0x01, 0x11].forEach((id, t) => {
      w8(id);
      for (let i = 0; i < 16; i += 1) w8(tables[t].bits[i]);
      for (const v of tables[t].vals) w8(v);
    });
    w16(0xffda);
    w16(12);
    w8(3); w8(1); w8(0); w8(2); w8(0x11); w8(3); w8(0x11); w8(0); w8(63); w8(0);
    let bitBuf = 0;
    let bitCnt = 0;
    const writeBits = (code, n) => {
      bitBuf = (bitBuf << n) | (code & ((1 << n) - 1));
      bitCnt += n;
      while (bitCnt >= 8) {
        bitCnt -= 8;
        const b = (bitBuf >>> bitCnt) & 0xff;
        bytes.push(b);
        if (b === 0xff) bytes.push(0x00);
      }
    };
    forEachSymbol((t, symbol, extra, size) => {
      writeBits(codes[t].code[symbol], codes[t].len[symbol]);
      if (size) writeBits(extra, size);
    });
    if (bitCnt > 0) writeBits((1 << (8 - bitCnt)) - 1, 8 - bitCnt);
    w16(0xffd9);
    return new Uint8Array(bytes);
  }

  const ENCODER_PROFILES = Object.freeze(['classic', 'aware444', 'aware420']);

  // RGB565 rounding compensation. The firmware path (JPEGDEC -> RGB565) truncates 8-bit
  // channels to 5/6/5 bits, floor(v / 8) for R and B and floor(v / 4) for G, and the panel
  // expands them back with bit replication (x * 255/31, x * 255/63). Net effect: dark levels
  // are shown about 3.5 / 1.5 levels too dark (-12..-14% on a hair or cloth level of 12..30),
  // while the top of the range is shown slightly too bright. The ideal pre-offset for a channel
  // value v is therefore  b0 - k * v  (positive in shadows, zero near mid-grey, slightly
  // negative in highlights). It is faded in between levels LO..HI of the pixel's brightest
  // channel so exact black and near-black video noise stay exactly 0 (the hologram background is
  // untouched). Only the custom 4:4:4/aware encoders are affected: the browser 4:2:0 path cannot
  // be pre-processed without modifying the canvas. The constants come from a sweep against the
  // real JPEGDEC decoder (tools/color_bench/comp_sweep.cjs): b0 also absorbs the decoder's own
  // ~0.5-level truncation, and k is halved from the pure 5/6/5 model (0.0283) because the sweep
  // preferred it for highlight and chroma fidelity.
  const COMP565 = Object.freeze({ lo: 2, hi: 10, r: 5.0, g: 2.5, b: 5.0, kRb: 0.02, kG: 0.01 });

  function compensateRgb565(rgba) {
    const out = new Uint8ClampedArray(rgba.length);
    const { lo, hi, r: br, g: bg, b: bb, kRb, kG } = COMP565;
    const span = hi - lo;
    for (let i = 0; i < rgba.length; i += 4) {
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const m = r > g ? (r > b ? r : b) : (g > b ? g : b);
      let f = 0;
      if (m > hi) f = 1;
      else if (m > lo) { const t = (m - lo) / span; f = t * t * (3 - 2 * t); }
      out[i] = r + (br - kRb * r) * f;
      out[i + 1] = g + (bg - kG * g) * f;
      out[i + 2] = b + (bb - kRb * b) * f;
      out[i + 3] = rgba[i + 3];
    }
    return out;
  }

  async function canvasToJpegBytes(canvas, quality, ctx = null, chroma444 = true, encoderProfile = 'classic', options = null) {
    const compensate565 = Boolean(options && options.compensate565);
    if (encoderProfile === 'aware444' || encoderProfile === 'aware420') {
      const awareCtx = ctx || canvas.getContext('2d', { willReadFrequently: true });
      if (!awareCtx) throw new Error('Trình duyệt không đọc được pixel để mã hóa JPEG.');
      const img = awareCtx.getImageData(0, 0, canvas.width, canvas.height);
      const px = compensate565 ? compensateRgb565(img.data) : img.data;
      return encodeRgbaToJpegAware(px, canvas.width, canvas.height, quality, encoderProfile === 'aware420');
    }
    if (chroma444) {
      const targetCtx = ctx || canvas.getContext('2d', { willReadFrequently: true });
      if (targetCtx) {
        const img = targetCtx.getImageData(0, 0, canvas.width, canvas.height);
        const px = compensate565 ? compensateRgb565(img.data) : img.data;
        return encodeRgbaToJpeg444(px, canvas.width, canvas.height, quality);
      }
    }
    const blob = typeof canvas.convertToBlob === 'function'
      ? await canvas.convertToBlob({ type: 'image/jpeg', quality })
      : await new Promise((resolve, reject) => {
        canvas.toBlob((b) => {
          if (!b) reject(new Error('Trình duyệt không thể mã hóa frame JPEG.'));
          else resolve(b);
        }, 'image/jpeg', quality);
      });
    if (!blob) throw new Error('Trình duyệt không thể mã hóa frame JPEG.');
    return new Uint8Array(await blob.arrayBuffer());
  }

  function parseHoloCubeHeader(bufferBytes) {
    const bytes = bufferBytes instanceof Uint8Array ? bufferBytes : new Uint8Array(bufferBytes || 0);
    if (bytes.length < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    if (bytes[2] !== 0xff || bytes[3] !== 0xfe) return null;
    const segLen = (bytes[4] << 8) | bytes[5];
    if (segLen < 10 || 4 + segLen > bytes.length) return null;
    const text = new TextDecoder().decode(bytes.subarray(6, 4 + segLen));
    if (!text.startsWith('HOLOCUBE|')) return null;
    const out = { raw: text };
    text.split('|').slice(1).forEach((kv) => {
      const [k, v] = kv.split('=');
      if (k && v !== undefined) out[k] = Number(v);
    });
    return out;
  }

  function findJpegFrameEnd(bytes, offset) {
    let cursor = offset + 2;
    let entropy = false;
    while (cursor < bytes.length) {
      if (entropy) {
        cursor = bytes.indexOf(0xff, cursor);
        if (cursor < 0) return -1;
      } else if (bytes[cursor] !== 0xff) {
        return -1;
      }
      while (bytes[cursor] === 0xff) cursor += 1;
      const marker = bytes[cursor++];
      if (entropy && (marker === 0 || (marker >= 0xd0 && marker <= 0xd7))) continue;
      if (marker === 0xd9) return cursor;
      if (marker === 0 || marker === 1 || (marker >= 0xd0 && marker <= 0xd8) ||
          cursor + 2 > bytes.length) return -1;
      const length = (bytes[cursor] << 8) | bytes[cursor + 1];
      if (length < 2 || cursor + length > bytes.length) return -1;
      entropy = marker === 0xda;
      cursor += length;
    }
    return -1;
  }

  function parseMjpegFrames(bufferBytes) {
    const bytes = bufferBytes instanceof Uint8Array ? bufferBytes : new Uint8Array(bufferBytes || 0);
    const frames = [];
    const len = bytes.length;
    let i = 0;
    while (i < len - 3) {
      if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
        const foundEnd = findJpegFrameEnd(bytes, i);
        if (foundEnd > i) {
          frames.push(bytes.subarray(i, foundEnd));
          i = foundEnd;
          continue;
        }
        // Truncated trailing frame without EOI: stop scanning instead of O(N^2) rescan.
        break;
      }
      i += 1;
    }
    return frames;
  }

  async function encodeVideoSegment({
    objectUrl,
    trimStart,
    trimEnd,
    fps,
    quality,
    chroma444 = true,
    encoderProfile = 'classic',
    rgb565Comp = false,
    renderFrame,
    signal,
    onProgress
  }) {
    const startSec = Math.max(0, Number(trimStart) || 0);
    const endSec = Math.max(startSec + 0.1, Number(trimEnd) || 0.1);
    const spanSec = endSec - startSec;
    const targetFps = [10, 15, 20, 25, 30, 35, 40].includes(Number(fps)) ? Number(fps) : 20;
    const jpegQuality = Math.max(0.2, Math.min(0.95, Number(quality) || 0.75));
    const totalFrames = Math.max(1, Math.round(spanSec * targetFps));

    const offscreenVideo = document.createElement('video');
    offscreenVideo.muted = true;
    offscreenVideo.playsInline = true;
    offscreenVideo.preload = 'auto';
    offscreenVideo.src = objectUrl;

    const surface = createEncodeSurface();
    const offscreenCanvas = surface.canvas;
    const offscreenCtx = surface.ctx;

    const waitReady = () => new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('Hết thời gian chờ nạp video để mã hóa.'));
      }, 10000);
      const onMeta = () => { cleanup(); resolve(); };
      const onErr = () => { cleanup(); reject(new Error('Không thể mở video nguồn để trích xuất frame.')); };
      const onAbort = () => { cleanup(); reject(new DOMException('Aborted', 'AbortError')); };
      const cleanup = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        offscreenVideo.removeEventListener('loadeddata', onMeta);
        offscreenVideo.removeEventListener('error', onErr);
        signal?.removeEventListener('abort', onAbort);
      };
      if (offscreenVideo.readyState >= 2) {
        resolve();
        return;
      }
      offscreenVideo.addEventListener('loadeddata', onMeta, { once: true });
      offscreenVideo.addEventListener('error', onErr, { once: true });
      signal?.addEventListener('abort', onAbort, { once: true });
    });

    const chunks = [];
    let lastProgressAt = 0;

    try {
      await waitReady();
      if (offscreenVideo.duration === Infinity) {
        await waitForSeek(offscreenVideo, 1e10, signal);
      }
      const maxSeekable = Number.isFinite(offscreenVideo.duration) && offscreenVideo.duration > 0.02
        ? offscreenVideo.duration - 0.005
        : endSec;

      for (let i = 0; i < totalFrames; i += 1) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const timestamp = Math.min(maxSeekable, endSec, startSec + i / targetFps);
        await waitForSeek(offscreenVideo, timestamp, signal);
        renderFrame(offscreenVideo, offscreenCtx);

        let jpegBytes = await canvasToJpegBytes(offscreenCanvas, jpegQuality, offscreenCtx, chroma444, encoderProfile, { compensate565: rgb565Comp });
        if (i === 0) {
          const durationMs = Math.round(spanSec * 1000);
          jpegBytes = injectComAfterSoi(
            jpegBytes,
            `HOLOCUBE|v=1|w=${OUTPUT_SIZE}|h=${OUTPUT_SIZE}|fps=${targetFps}|frames=${totalFrames}|ms=${durationMs}`
          );
        }
        chunks.push(jpegBytes);

        const now = performance.now();
        if (onProgress && (i === totalFrames - 1 || now - lastProgressAt >= 90)) {
          lastProgressAt = now;
          onProgress({ current: i + 1, total: totalFrames });
        }
        // Yield to keep UI and Cancel button responsive.
        await new Promise((r) => setTimeout(r, 0));
      }

      const packedBytes = concatChunks(chunks);
      const blob = new Blob([packedBytes], { type: 'video/x-motion-jpeg' });
      return {
        blob,
        bytes: packedBytes,
        sizeBytes: blob.size,
        frameCount: totalFrames,
        fps: targetFps,
        width: OUTPUT_SIZE,
        height: OUTPUT_SIZE,
        durationSec: spanSec,
        quality: jpegQuality
      };
    } finally {
      offscreenVideo.pause();
      offscreenVideo.removeAttribute('src');
      offscreenVideo.load();
      releaseEncodeSurface(surface);
    }
  }

  async function encodeGifSegment({
    gif,
    trimStart,
    trimEnd,
    fps,
    quality,
    chroma444 = true,
    encoderProfile = 'classic',
    rgb565Comp = false,
    renderFrame,
    signal,
    onProgress
  }) {
    if (!window.HoloCubeGif || !gif) {
      throw new Error('Bộ giải mã GIF chưa sẵn sàng.');
    }
    const startSec = Math.max(0, Number(trimStart) || 0);
    const endSec = Math.max(startSec + 0.1, Number(trimEnd) || 0.1);
    const spanSec = endSec - startSec;
    const targetFps = [10, 15, 20, 25, 30, 35, 40].includes(Number(fps)) ? Number(fps) : 20;
    const jpegQuality = Math.max(0.2, Math.min(0.95, Number(quality) || 0.75));
    const totalFrames = Math.max(1, Math.round(spanSec * targetFps));

    const compositor = window.HoloCubeGif.createGifCompositor(gif);
    const surface = createEncodeSurface();
    const offscreenCanvas = surface.canvas;
    const offscreenCtx = surface.ctx;

    const chunks = [];
    let lastProgressAt = 0;

    try {
      for (let i = 0; i < totalFrames; i += 1) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const timestampMs = Math.min(endSec, startSec + i / targetFps) * 1000;
        const frameCanvas = compositor.seekToMs(timestampMs);
        renderFrame(frameCanvas, offscreenCtx);

        let jpegBytes = await canvasToJpegBytes(offscreenCanvas, jpegQuality, offscreenCtx, chroma444, encoderProfile, { compensate565: rgb565Comp });
        if (i === 0) {
          const durationMs = Math.round(spanSec * 1000);
          jpegBytes = injectComAfterSoi(
            jpegBytes,
            `HOLOCUBE|v=1|w=${OUTPUT_SIZE}|h=${OUTPUT_SIZE}|fps=${targetFps}|frames=${totalFrames}|ms=${durationMs}`
          );
        }
        chunks.push(jpegBytes);

        const now = performance.now();
        if (onProgress && (i === totalFrames - 1 || now - lastProgressAt >= 90)) {
          lastProgressAt = now;
          onProgress({ current: i + 1, total: totalFrames });
        }
        await new Promise((r) => setTimeout(r, 0));
      }

      const packedBytes = concatChunks(chunks);
      const blob = new Blob([packedBytes], { type: 'video/x-motion-jpeg' });
      return {
        blob,
        bytes: packedBytes,
        sizeBytes: blob.size,
        frameCount: totalFrames,
        fps: targetFps,
        width: OUTPUT_SIZE,
        height: OUTPUT_SIZE,
        durationSec: spanSec,
        quality: jpegQuality
      };
    } finally {
      compositor.dispose();
      releaseEncodeSurface(surface);
    }
  }

  function computeSampleTimes(startSec, endSec, totalFrames, sampleCount, maxSeekable) {
    const spanSec = Math.max(0.05, endSec - startSec);
    const defaultSamples = totalFrames >= 60 ? 5 : (totalFrames >= 25 ? 4 : 3);
    const desired = sampleCount != null
      ? Math.max(3, Math.min(5, Math.round(Number(sampleCount) || defaultSamples)))
      : defaultSamples;
    const count = Math.max(1, Math.min(totalFrames, desired));
    const cap = Number.isFinite(maxSeekable) ? Math.min(maxSeekable, endSec) : endSec;
    const times = [];
    for (let i = 0; i < count; i += 1) {
      const frac = count === 1 ? 0.5 : (i + 0.5) / count;
      times.push(Math.max(0, Math.min(cap, startSec + frac * spanSec)));
    }
    return times;
  }

  function computeHeaderOverhead(targetFps, totalFrames, spanSec) {
    const durationMs = Math.round(spanSec * 1000);
    return buildComSegment(
      `HOLOCUBE|v=1|w=${OUTPUT_SIZE}|h=${OUTPUT_SIZE}|fps=${targetFps}|frames=${totalFrames}|ms=${durationMs}`
    ).byteLength;
  }

  function waitVideoLoadedData(video, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('Hết thời gian chờ nạp video để xử lý.'));
      }, 10000);
      const onMeta = () => { cleanup(); resolve(); };
      const onErr = () => { cleanup(); reject(new Error('Không thể mở video nguồn để trích xuất frame.')); };
      const onAbort = () => { cleanup(); reject(new DOMException('Aborted', 'AbortError')); };
      const cleanup = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        video.removeEventListener('loadeddata', onMeta);
        video.removeEventListener('error', onErr);
        signal?.removeEventListener('abort', onAbort);
      };
      if (video.readyState >= 2) {
        resolve();
        return;
      }
      video.addEventListener('loadeddata', onMeta, { once: true });
      video.addEventListener('error', onErr, { once: true });
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  async function estimateVideoSize({
    objectUrl,
    trimStart,
    trimEnd,
    fps,
    quality,
    chroma444 = true,
    encoderProfile = 'classic',
    rgb565Comp = false,
    renderFrame,
    sampleCount,
    signal
  }) {
    const startSec = Math.max(0, Number(trimStart) || 0);
    const endSec = Math.max(startSec + 0.1, Number(trimEnd) || 0.1);
    const spanSec = endSec - startSec;
    const targetFps = [10, 15, 20, 25, 30, 35, 40].includes(Number(fps)) ? Number(fps) : 20;
    const jpegQuality = Math.max(0.2, Math.min(0.95, Number(quality) || 0.75));
    const totalFrames = Math.max(1, Math.round(spanSec * targetFps));

    const offscreenVideo = document.createElement('video');
    offscreenVideo.muted = true;
    offscreenVideo.playsInline = true;
    offscreenVideo.preload = 'auto';
    offscreenVideo.src = objectUrl;

    const surface = createEncodeSurface();
    const offscreenCanvas = surface.canvas;
    const offscreenCtx = surface.ctx;

    try {
      await waitVideoLoadedData(offscreenVideo, signal);
      if (offscreenVideo.duration === Infinity) {
        await waitForSeek(offscreenVideo, 1e10, signal);
      }
      const maxSeekable = Number.isFinite(offscreenVideo.duration) && offscreenVideo.duration > 0.02
        ? offscreenVideo.duration - 0.005
        : endSec;
      const sampleTimes = computeSampleTimes(startSec, endSec, totalFrames, sampleCount, maxSeekable);
      const sampleSizes = [];

      for (let i = 0; i < sampleTimes.length; i += 1) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        await waitForSeek(offscreenVideo, sampleTimes[i], signal);
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        renderFrame(offscreenVideo, offscreenCtx);
        const jpegBytes = await canvasToJpegBytes(offscreenCanvas, jpegQuality, offscreenCtx, chroma444, encoderProfile, { compensate565: rgb565Comp });
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        sampleSizes.push(jpegBytes.byteLength);
      }

      const avgFrameBytes = sampleSizes.reduce((s, n) => s + n, 0) / Math.max(1, sampleSizes.length);
      const overheadBytes = computeHeaderOverhead(targetFps, totalFrames, spanSec);
      const estimatedBytes = Math.round(avgFrameBytes * totalFrames + overheadBytes);

      return {
        estimatedBytes,
        avgFrameBytes: Math.round(avgFrameBytes),
        sampleCount: sampleSizes.length,
        sampleSizes,
        frameCount: totalFrames,
        overheadBytes,
        fps: targetFps,
        quality: jpegQuality,
        durationSec: spanSec
      };
    } finally {
      offscreenVideo.pause();
      offscreenVideo.removeAttribute('src');
      offscreenVideo.load();
      releaseEncodeSurface(surface);
    }
  }

  async function estimateGifSize({
    gif,
    trimStart,
    trimEnd,
    fps,
    quality,
    chroma444 = true,
    encoderProfile = 'classic',
    rgb565Comp = false,
    renderFrame,
    sampleCount,
    signal
  }) {
    if (!window.HoloCubeGif || !gif) {
      throw new Error('Bộ giải mã GIF chưa sẵn sàng.');
    }
    const startSec = Math.max(0, Number(trimStart) || 0);
    const endSec = Math.max(startSec + 0.1, Number(trimEnd) || 0.1);
    const spanSec = endSec - startSec;
    const targetFps = [10, 15, 20, 25, 30, 35, 40].includes(Number(fps)) ? Number(fps) : 20;
    const jpegQuality = Math.max(0.2, Math.min(0.95, Number(quality) || 0.75));
    const totalFrames = Math.max(1, Math.round(spanSec * targetFps));

    const compositor = window.HoloCubeGif.createGifCompositor(gif);
    const surface = createEncodeSurface();
    const offscreenCanvas = surface.canvas;
    const offscreenCtx = surface.ctx;

    try {
      const sampleTimes = computeSampleTimes(startSec, endSec, totalFrames, sampleCount, endSec);
      const sampleSizes = [];

      for (let i = 0; i < sampleTimes.length; i += 1) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const frameCanvas = compositor.seekToMs(sampleTimes[i] * 1000);
        renderFrame(frameCanvas, offscreenCtx);
        const jpegBytes = await canvasToJpegBytes(offscreenCanvas, jpegQuality, offscreenCtx, chroma444, encoderProfile, { compensate565: rgb565Comp });
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        sampleSizes.push(jpegBytes.byteLength);
      }

      const avgFrameBytes = sampleSizes.reduce((s, n) => s + n, 0) / Math.max(1, sampleSizes.length);
      const overheadBytes = computeHeaderOverhead(targetFps, totalFrames, spanSec);
      const estimatedBytes = Math.round(avgFrameBytes * totalFrames + overheadBytes);

      return {
        estimatedBytes,
        avgFrameBytes: Math.round(avgFrameBytes),
        sampleCount: sampleSizes.length,
        sampleSizes,
        frameCount: totalFrames,
        overheadBytes,
        fps: targetFps,
        quality: jpegQuality,
        durationSec: spanSec
      };
    } finally {
      compositor.dispose();
      releaseEncodeSurface(surface);
    }
  }

  window.HoloCubeEncoder = Object.freeze({
    OUTPUT_SIZE,
    ENCODER_PROFILES,
    compensateRgb565,
    canvasToJpegBytes,
    encodeVideoSegment,
    encodeGifSegment,
    estimateVideoSize,
    estimateGifSize,
    parseMjpegFrames,
    parseHoloCubeHeader
  });
})();
