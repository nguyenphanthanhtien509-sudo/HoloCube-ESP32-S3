// Entropy-level analysis of baseline JPEG frames, counting exactly the work
// JPEGDEC 1.8.5 performs for each block (see jpeg.inl JPEGDecodeMCU / JPEGIDCT).
'use strict';

const NATURAL = new Uint8Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63
]);

function splitFrames(bytes) {
  const frames = [];
  let i = 0;
  while (i + 4 <= bytes.length && bytes[i] === 0xff && bytes[i + 1] === 0xd8) {
    let c = i + 2;
    while (bytes[c] === 0xff && bytes[c + 1] !== 0xda) c += 2 + ((bytes[c + 2] << 8) | bytes[c + 3]);
    c += 2 + ((bytes[c + 2] << 8) | bytes[c + 3]);
    while (c + 1 < bytes.length && !(bytes[c] === 0xff && bytes[c + 1] === 0xd9)) c++;
    frames.push(bytes.subarray(i, c + 2));
    i = c + 2;
  }
  return frames;
}

function emptyStats() {
  return {
    bytes: 0, blocks: 0, flatBlocks: 0, idctBlocks: 0, colHalf: 0, colFull: 0,
    rowBlock2: 0, rowBlock4: 0, rowBlock8: 0, acSymbols: 0, acNonzero: 0, entropyBits: 0, sampling: 0
  };
}

function analyzeFrame(jpg) {
  const st = emptyStats();
  st.bytes = jpg.length;
  const huff = {};
  let comps = [], width = 0, height = 0, p = 2, scanStart = 0;
  while (p < jpg.length) {
    const marker = jpg[p + 1];
    const len = (jpg[p + 2] << 8) | jpg[p + 3];
    const end = p + 2 + len;
    if (marker === 0xc4) {
      let q = p + 4;
      while (q < end) {
        const id = jpg[q++];
        const counts = jpg.subarray(q, q + 16);
        q += 16;
        const map = new Map();
        let code = 0;
        for (let l = 1; l <= 16; l++) {
          for (let k = 0; k < counts[l - 1]; k++) map.set((l << 16) | code++, jpg[q++]);
          code <<= 1;
        }
        huff[id] = map;
      }
    } else if (marker === 0xc0) {
      height = (jpg[p + 5] << 8) | jpg[p + 6];
      width = (jpg[p + 7] << 8) | jpg[p + 8];
      for (let k = 0; k < jpg[p + 9]; k++) {
        const o = p + 10 + k * 3;
        comps.push({ id: jpg[o], h: jpg[o + 1] >> 4, v: jpg[o + 1] & 15 });
      }
    } else if (marker === 0xda) {
      for (let k = 0; k < jpg[p + 4]; k++) {
        const sel = jpg[p + 6 + k * 2];
        comps[k].dc = huff[sel >> 4];
        comps[k].ac = huff[0x10 | (sel & 15)];
      }
      scanStart = end;
      break;
    }
    p = end;
  }
  st.sampling = (comps[0].h << 4) | comps[0].v;

  let pos = scanStart, buf = 0, cnt = 0;
  const bit = () => {
    if (!cnt) {
      buf = jpg[pos++];
      if (buf === 0xff) pos++;
      cnt = 8;
    }
    st.entropyBits++;
    return (buf >> --cnt) & 1;
  };
  const symbol = (map) => {
    let code = 0;
    for (let l = 1; l <= 16; l++) {
      code = (code << 1) | bit();
      const s = map.get((l << 16) | code);
      if (s !== undefined) return s;
    }
    throw new Error('bad Huffman code');
  };
  const skip = (n) => { while (n--) bit(); };

  const hMax = Math.max(...comps.map((c) => c.h)), vMax = Math.max(...comps.map((c) => c.v));
  const mcus = Math.ceil(width / (8 * hMax)) * Math.ceil(height / (8 * vMax));
  for (let m = 0; m < mcus; m++) {
    for (const c of comps) {
      for (let b = 0; b < c.h * c.v; b++) {
        st.blocks++;
        skip(symbol(c.dc));
        let k = 1, cols = 0, lower = false;
        while (k < 64) {
          const s = symbol(c.ac);
          st.acSymbols++;
          if (!s) break;
          k += s >> 4;
          const size = s & 15;
          if (size) {
            skip(size);
            const n = NATURAL[k];
            cols |= 1 << (n & 7);
            if (n >= 32) lower = true;
            st.acNonzero++;
          }
          k++;
        }
        if (!cols) { st.flatBlocks++; continue; }
        st.idctBlocks++;
        let n = 0;
        for (let x = cols | 1; x; x &= x - 1) n++;
        if (lower) st.colFull += n; else st.colHalf += n;
        if (cols & 0xf0) st.rowBlock8++; else if (cols & 0xfc) st.rowBlock4++; else st.rowBlock2++;
      }
    }
  }
  return st;
}

function analyzeStream(bytes) {
  return splitFrames(bytes).map(analyzeFrame);
}

module.exports = { analyzeStream, analyzeFrame, splitFrames, NATURAL };
