(function () {
  function readUint16LE(bytes, offset) {
    return bytes[offset] | (bytes[offset + 1] << 8);
  }

  function skipSubBlocks(bytes, offset) {
    let pos = offset;
    while (pos < bytes.length) {
      const size = bytes[pos++];
      if (size === 0) break;
      pos += size;
    }
    return pos;
  }

  function readSubBlocksBytes(bytes, startOffset, endOffset) {
    const chunks = [];
    let total = 0;
    let pos = startOffset;
    while (pos < endOffset && pos < bytes.length) {
      const size = bytes[pos++];
      if (size === 0) break;
      const sliceEnd = Math.min(pos + size, bytes.length);
      chunks.push(bytes.subarray(pos, sliceEnd));
      total += sliceEnd - pos;
      pos = sliceEnd;
    }
    const out = new Uint8Array(total);
    let idx = 0;
    for (const c of chunks) {
      out.set(c, idx);
      idx += c.length;
    }
    return out;
  }

  function lzwDecode(minCodeSize, compressed, pixelCount) {
    const clearCode = 1 << minCodeSize;
    const eoiCode = clearCode + 1;
    let codeSize = minCodeSize + 1;
    let codeMask = (1 << codeSize) - 1;
    let nextCode = eoiCode + 1;

    const prefix = new Int32Array(4096);
    const suffix = new Uint8Array(4096);
    const stack = new Uint8Array(4096);
    for (let i = 0; i < clearCode; i++) {
      prefix[i] = -1;
      suffix[i] = i;
    }

    const output = new Uint8Array(pixelCount);
    let outPos = 0;
    let bitBuf = 0;
    let bitCount = 0;
    let bytePos = 0;
    let oldCode = -1;
    let firstChar = 0;

    const resetTable = () => {
      codeSize = minCodeSize + 1;
      codeMask = (1 << codeSize) - 1;
      nextCode = eoiCode + 1;
      oldCode = -1;
    };

    while (outPos < pixelCount) {
      while (bitCount < codeSize && bytePos < compressed.length) {
        bitBuf |= compressed[bytePos++] << bitCount;
        bitCount += 8;
      }
      if (bitCount < codeSize) break;
      const code = bitBuf & codeMask;
      bitBuf >>= codeSize;
      bitCount -= codeSize;

      if (code === clearCode) {
        resetTable();
        continue;
      }
      if (code === eoiCode) break;

      if (oldCode === -1) {
        if (code < clearCode) {
          output[outPos++] = suffix[code];
          oldCode = code;
          firstChar = code;
        }
        continue;
      }

      let cur = code;
      let stackPos = 0;
      if (cur >= nextCode) {
        if (cur > nextCode) break;
        stack[stackPos++] = firstChar;
        cur = oldCode;
      }
      while (cur >= clearCode && stackPos < 4096) {
        stack[stackPos++] = suffix[cur];
        cur = prefix[cur];
      }
      firstChar = suffix[cur];
      stack[stackPos++] = firstChar;

      for (let s = stackPos - 1; s >= 0 && outPos < pixelCount; s--) {
        output[outPos++] = stack[s];
      }

      if (nextCode < 4096) {
        prefix[nextCode] = oldCode;
        suffix[nextCode] = firstChar;
        nextCode += 1;
        if (nextCode > codeMask && codeSize < 12) {
          codeSize += 1;
          codeMask = (1 << codeSize) - 1;
        }
      }
      oldCode = code;
    }

    return output;
  }

  function parseGif(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 14) {
      throw new Error('Tệp GIF không hợp lệ.');
    }
    const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
    if (sig !== 'GIF87a' && sig !== 'GIF89a') {
      throw new Error('Định dạng không phải GIF87a hoặc GIF89a.');
    }

    const width = readUint16LE(bytes, 6);
    const height = readUint16LE(bytes, 8);
    if (!width || !height) {
      throw new Error('Kích thước GIF không hợp lệ.');
    }
    const packed = bytes[10];
    const hasGct = (packed & 0x80) !== 0;
    const gctSize = hasGct ? (1 << ((packed & 0x07) + 1)) : 0;

    let pos = 13;
    let globalColorTable = null;
    if (hasGct) {
      const gctBytes = gctSize * 3;
      if (pos + gctBytes > bytes.length) throw new Error('Bảng màu GIF bị lỗi.');
      globalColorTable = bytes.subarray(pos, pos + gctBytes);
      pos += gctBytes;
    }

    let gce = { disposal: 0, transparentIndex: -1, delayMs: 100 };
    const frames = [];
    let totalMs = 0;

    while (pos < bytes.length) {
      const blockId = bytes[pos++];
      if (blockId === 0x3b) break; // Trailer

      if (blockId === 0x21) {
        if (pos >= bytes.length) break;
        const label = bytes[pos++];
        if (label === 0xf9 && pos < bytes.length) {
          const blockSize = bytes[pos++];
          if (blockSize === 4 && pos + 4 <= bytes.length) {
            const gcePacked = bytes[pos];
            const disposal = (gcePacked >> 2) & 0x07;
            const hasTrans = (gcePacked & 0x01) !== 0;
            const delayUnits = readUint16LE(bytes, pos + 1);
            const transIdx = bytes[pos + 3];
            gce = {
              disposal,
              transparentIndex: hasTrans ? transIdx : -1,
              delayMs: delayUnits < 2 ? 100 : delayUnits * 10
            };
          }
          pos = skipSubBlocks(bytes, pos + blockSize);
        } else {
          pos = skipSubBlocks(bytes, pos);
        }
        continue;
      }

      if (blockId === 0x2c) {
        if (pos + 9 > bytes.length) break;
        const left = readUint16LE(bytes, pos);
        const top = readUint16LE(bytes, pos + 2);
        const fw = readUint16LE(bytes, pos + 4);
        const fh = readUint16LE(bytes, pos + 6);
        const fPacked = bytes[pos + 8];
        pos += 9;

        const hasLct = (fPacked & 0x80) !== 0;
        const interlaced = (fPacked & 0x40) !== 0;
        const lctSize = hasLct ? (1 << ((fPacked & 0x07) + 1)) : 0;
        let localColorTable = null;
        if (hasLct) {
          const lctBytes = lctSize * 3;
          if (pos + lctBytes > bytes.length) break;
          localColorTable = bytes.subarray(pos, pos + lctBytes);
          pos += lctBytes;
        }

        if (pos >= bytes.length) break;
        const lzwMinCodeSize = bytes[pos++];
        if (lzwMinCodeSize < 2 || lzwMinCodeSize > 11) {
          throw new Error('Dữ liệu LZW trong GIF không hợp lệ.');
        }
        const dataStart = pos;
        pos = skipSubBlocks(bytes, pos);
        const dataEnd = pos;

        const startMs = totalMs;
        totalMs += gce.delayMs;
        frames.push({
          left,
          top,
          width: fw,
          height: fh,
          delayMs: gce.delayMs,
          startMs,
          endMs: totalMs,
          disposal: gce.disposal,
          transparentIndex: gce.transparentIndex,
          interlaced,
          localColorTable,
          lzwMinCodeSize,
          dataStart,
          dataEnd
        });
        gce = { disposal: 0, transparentIndex: -1, delayMs: 100 };
        continue;
      }

      break;
    }

    if (!frames.length) {
      throw new Error('Không tìm thấy frame hợp lệ trong tệp GIF.');
    }

    return {
      width,
      height,
      globalColorTable,
      frames,
      frameCount: frames.length,
      durationMs: totalMs,
      durationSec: totalMs / 1000,
      bytes
    };
  }

  function createGifCompositor(gif) {
    const canvas = document.createElement('canvas');
    canvas.width = gif.width;
    canvas.height = gif.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const patchCanvas = document.createElement('canvas');
    const patchCtx = patchCanvas.getContext('2d');

    let currentIndex = -1;
    let prevSnapshot = null;

    function applyDisposalBeforeNext(prevFrame) {
      if (!prevFrame) return;
      if (prevFrame.disposal === 2) {
        ctx.clearRect(prevFrame.left, prevFrame.top, prevFrame.width, prevFrame.height);
      } else if (prevFrame.disposal === 3 && prevSnapshot) {
        ctx.putImageData(prevSnapshot, 0, 0);
      }
      prevSnapshot = null;
    }

    function drawFrame(index) {
      const f = gif.frames[index];
      if (!f) return;
      if (f.disposal === 3) {
        prevSnapshot = ctx.getImageData(0, 0, gif.width, gif.height);
      }
      if (!f.width || !f.height) return;

      const colorTable = f.localColorTable || gif.globalColorTable;
      if (!colorTable) return;

      const compressed = readSubBlocksBytes(gif.bytes, f.dataStart, f.dataEnd);
      const indices = lzwDecode(f.lzwMinCodeSize, compressed, f.width * f.height);

      patchCanvas.width = f.width;
      patchCanvas.height = f.height;
      const imgData = patchCtx.createImageData(f.width, f.height);
      const dst = imgData.data;

      const drawRow = (srcRow, dstRow) => {
        const srcBase = srcRow * f.width;
        const dstBase = dstRow * f.width * 4;
        for (let x = 0; x < f.width; x++) {
          const cIdx = indices[srcBase + x];
          const p = dstBase + x * 4;
          if (cIdx === f.transparentIndex) {
            dst[p + 3] = 0;
          } else {
            const ci = cIdx * 3;
            dst[p] = colorTable[ci] || 0;
            dst[p + 1] = colorTable[ci + 1] || 0;
            dst[p + 2] = colorTable[ci + 2] || 0;
            dst[p + 3] = 255;
          }
        }
      };

      if (f.interlaced) {
        const passes = [[0, 8], [4, 8], [2, 4], [1, 2]];
        let srcRow = 0;
        for (const [start, step] of passes) {
          for (let y = start; y < f.height && srcRow < f.height; y += step) {
            drawRow(srcRow++, y);
          }
        }
      } else {
        for (let y = 0; y < f.height; y++) {
          drawRow(y, y);
        }
      }

      patchCtx.putImageData(imgData, 0, 0);
      ctx.drawImage(patchCanvas, f.left, f.top);
    }

    function seekToFrame(targetIndex) {
      const clamped = Math.max(0, Math.min(gif.frames.length - 1, targetIndex));
      if (clamped === currentIndex) return canvas;
      if (clamped < currentIndex || currentIndex < 0) {
        ctx.clearRect(0, 0, gif.width, gif.height);
        prevSnapshot = null;
        currentIndex = -1;
      }
      while (currentIndex < clamped) {
        if (currentIndex >= 0) {
          applyDisposalBeforeNext(gif.frames[currentIndex]);
        }
        currentIndex += 1;
        drawFrame(currentIndex);
      }
      return canvas;
    }

    function frameIndexAtMs(ms) {
      const t = Math.max(0, Math.min(gif.durationMs - 0.001, ms));
      let lo = 0;
      let hi = gif.frames.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (gif.frames[mid].endMs <= t) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }

    function dispose() {
      canvas.width = 0;
      canvas.height = 0;
      patchCanvas.width = 0;
      patchCanvas.height = 0;
      prevSnapshot = null;
    }

    return {
      canvas,
      seekToFrame,
      frameIndexAtMs,
      seekToMs(ms) {
        return seekToFrame(frameIndexAtMs(ms));
      },
      dispose
    };
  }

  window.HoloCubeGif = Object.freeze({
    parseGif,
    createGifCompositor
  });
})();
