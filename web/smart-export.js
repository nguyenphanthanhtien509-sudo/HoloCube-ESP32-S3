(function () {
  const INTERFACE_VERSION = 1;
  const OUTPUT_RESOLUTION = Object.freeze({ width: 240, height: 240 });
  const DEVICE_OUTPUT_TRANSFORM = Object.freeze({
    flipY: true,
    label: "Pepper's Ghost Vertical Flip"
  });
  const PNG_ORIENT_KEY = 'holocube.orient';
  const PNG_ORIENT_VAL = 'pepper-ghost-flipy';
  const JPEG_ORIENT_TAG = 'HOLOCUBE_ORIENT|flipY=1';
  const STORAGE_SAFETY_RATIO = 0.85;
  const DEFAULT_MODE = 'balanced';

  const MODE_LIST = Object.freeze([
    Object.freeze({
      id: 'max_fps',
      label: 'Max FPS',
      badge: 'Độ mượt',
      fps: 30,
      quality: 68,
      chroma444: true,
      description: 'Ưu tiên chuyển động mượt với FPS mục tiêu cao (tốc độ phát thực tế phụ thuộc phần cứng ESP32).'
    }),
    Object.freeze({
      id: 'high_quality',
      label: 'High Quality',
      badge: 'Độ nét',
      fps: 15,
      quality: 88,
      chroma444: true,
      description: 'Ưu tiên độ nét, chi tiết biên và vùng tối sạch cho lăng kính.'
    }),
    Object.freeze({
      id: 'true_color',
      label: 'True Color',
      badge: 'Chuẩn màu',
      fps: 15,
      quality: 92,
      chroma444: true,
      description: 'Ưu tiên màu sắc trung thực với video gốc và hạn chế bệt màu tối.'
    }),
    Object.freeze({
      id: 'balanced',
      label: 'Balanced',
      badge: 'Mặc định',
      fps: 20,
      quality: 75,
      chroma444: true,
      description: 'Cân bằng hài hòa giữa độ nét, độ mượt và dung lượng lưu trữ.'
    }),
    Object.freeze({
      id: 'storage_saver',
      label: 'Storage Saver',
      badge: 'Tiết kiệm',
      fps: 10,
      quality: 58,
      chroma444: true,
      description: 'Ưu tiên file gọn nhẹ nhất để lưu được nhiều nội dung hơn.'
    }),
    Object.freeze({
      id: 'custom',
      label: 'Custom',
      badge: 'Thủ công',
      fps: null,
      quality: null,
      chroma444: null,
      description: 'Tùy chỉnh thủ công FPS mục tiêu, chất lượng nén, giữ màu 4:4:4 và bộ mã hóa.'
    })
  ]);

  const MODES = Object.freeze(
    MODE_LIST.reduce((acc, mode) => {
      acc[mode.id] = mode;
      return acc;
    }, {})
  );

  let adaptivePlanner = null;

  function numOrNull(value) {
    if (value == null || value === '') return null;
    const num = Number(value);
    return Number.isFinite(num) && num >= 0 ? num : null;
  }

  function getModeSpec(modeId) {
    return MODES[modeId] || MODES[DEFAULT_MODE];
  }

  function detectMatchingMode({ fps, quality, chroma444 = true }) {
    for (const mode of MODE_LIST) {
      if (mode.id === 'custom' || mode.fps == null) continue;
      if (mode.fps === Number(fps) && mode.quality === Number(quality) && Boolean(chroma444) === Boolean(mode.chroma444)) {
        return mode.id;
      }
    }
    return 'custom';
  }

  /**
   * Extension hook for future Smart Adaptive Encoding (Claude/Codex).
   * Planner receives { modeId, modeSpec, sourceInfo, storageBudget, deviceCaps, currentManual }
   * and may return { fps, quality, chroma444, encoderProfile, reason, badge }.
   */
  function registerAdaptivePlanner(plannerFn) {
    adaptivePlanner = typeof plannerFn === 'function' ? plannerFn : null;
    return Boolean(adaptivePlanner);
  }

  function resolveModeParameters(context = {}) {
    const modeSpec = getModeSpec(context.modeId);
    const currentManual = context.currentManual || {};
    if (typeof adaptivePlanner === 'function' && modeSpec.id !== 'custom') {
      try {
        const planned = adaptivePlanner({ ...context, modeSpec });
        if (planned && Number.isFinite(Number(planned.fps)) && Number.isFinite(Number(planned.quality))) {
          return {
            modeId: modeSpec.id,
            fps: Number(planned.fps),
            quality: Number(planned.quality),
            chroma444: planned.chroma444 != null ? Boolean(planned.chroma444) : Boolean(modeSpec.chroma444),
            encoderProfile: planned.encoderProfile || currentManual.encoderProfile || 'classic',
            strategy: 'adaptive',
            reason: planned.reason || null,
            badge: planned.badge || modeSpec.badge
          };
        }
      } catch (_) {
        // Fall back deterministically to static mode preset on planner failure.
      }
    }

    if (modeSpec.id === 'custom' || modeSpec.fps == null) {
      return {
        modeId: 'custom',
        fps: Number(currentManual.fps) || MODES[DEFAULT_MODE].fps,
        quality: Number(currentManual.quality) || MODES[DEFAULT_MODE].quality,
        chroma444: currentManual.chroma444 != null ? Boolean(currentManual.chroma444) : true,
        encoderProfile: currentManual.encoderProfile || 'classic',
        strategy: 'manual',
        reason: null,
        badge: MODES.custom.badge
      };
    }

    return {
      modeId: modeSpec.id,
      fps: modeSpec.fps,
      quality: modeSpec.quality,
      chroma444: modeSpec.chroma444,
      encoderProfile: currentManual.encoderProfile || 'classic',
      strategy: 'preset',
      reason: null,
      badge: modeSpec.badge
    };
  }

  function computeStorageBudget(storage) {
    if (!storage || typeof storage !== 'object') {
      return {
        known: false,
        capacityBytes: null,
        usedBytes: null,
        freeBytes: null,
        firmwareMaxUploadBytes: null,
        firmwareSafeBudgetBytes: null,
        webSafe85Bytes: null,
        allowedUploadBytes: null,
        reserveBytes: null,
        policySource: 'unknown',
        firmwareProtected: false
      };
    }

    const capacityBytes = numOrNull(storage.capacityBytes ?? storage.mediaFsTotalBytes);
    const usedBytes = numOrNull(storage.usedBytes ?? storage.mediaUsedBytes);
    let freeBytes = numOrNull(storage.freeBytes ?? storage.mediaFreeBytes);
    if (freeBytes == null && capacityBytes != null && usedBytes != null) {
      freeBytes = Math.max(0, capacityBytes - usedBytes);
    }

    const firmwareMaxUploadBytes = numOrNull(storage.maxUploadBytes);
    const firmwareSafeBudgetBytes = numOrNull(storage.safeUploadBudgetBytes);
    const webSafe85Bytes = freeBytes != null ? Math.floor(freeBytes * STORAGE_SAFETY_RATIO) : null;

    let allowedUploadBytes = null;
    let policySource = 'unknown';

    if (firmwareSafeBudgetBytes != null) {
      const floored = Math.floor(firmwareSafeBudgetBytes);
      allowedUploadBytes = firmwareMaxUploadBytes != null ? Math.min(floored, Math.floor(firmwareMaxUploadBytes)) : floored;
      policySource = 'firmware_safe_budget';
    } else if (webSafe85Bytes != null) {
      allowedUploadBytes = firmwareMaxUploadBytes != null ? Math.min(webSafe85Bytes, Math.floor(firmwareMaxUploadBytes)) : webSafe85Bytes;
      policySource = 'web_85pct_guard';
    } else if (firmwareMaxUploadBytes != null) {
      allowedUploadBytes = Math.floor(firmwareMaxUploadBytes);
      policySource = 'firmware_upload_limit_only';
    }

    const reserveBytes = (freeBytes != null && allowedUploadBytes != null)
      ? Math.max(0, freeBytes - allowedUploadBytes)
      : null;

    return {
      known: allowedUploadBytes != null,
      capacityBytes,
      usedBytes,
      freeBytes,
      firmwareMaxUploadBytes: firmwareMaxUploadBytes != null ? Math.floor(firmwareMaxUploadBytes) : null,
      firmwareSafeBudgetBytes: firmwareSafeBudgetBytes != null ? Math.floor(firmwareSafeBudgetBytes) : null,
      webSafe85Bytes,
      allowedUploadBytes,
      reserveBytes,
      policySource,
      firmwareProtected: policySource === 'firmware_safe_budget'
    };
  }

  function computeEstimateRange(estimateResult) {
    if (!estimateResult || !Number.isFinite(Number(estimateResult.estimatedBytes))) return null;
    const est = Math.max(0, Math.round(Number(estimateResult.estimatedBytes)));
    const overhead = Math.max(0, Math.round(Number(estimateResult.overheadBytes) || 56));
    const samples = Array.isArray(estimateResult.sampleSizes)
      ? estimateResult.sampleSizes.map(Number).filter((n) => Number.isFinite(n) && n > 0)
      : [];

    let relStd = 0;
    if (samples.length >= 2) {
      const mean = samples.reduce((s, n) => s + n, 0) / samples.length;
      if (mean > 0) {
        const variance = samples.reduce((s, n) => s + (n - mean) * (n - mean), 0) / (samples.length - 1);
        relStd = Math.sqrt(variance) / mean;
      }
    }

    // Sampling 3-5 frames always carries small structural uncertainty (~6% floor, capped at 45%).
    const marginPct = Math.min(0.45, Math.max(0.06, relStd * 1.35 + 0.04));
    const marginBytes = Math.round(est * marginPct);
    const lowBytes = Math.max(overhead, Math.min(est, est - marginBytes));
    const highBytes = Math.max(est, est + marginBytes);

    return {
      estimatedBytes: est,
      lowBytes,
      highBytes,
      marginPct,
      marginBytes
    };
  }

  function evaluateStorageSafety({ exportBytes, highBytes = null, isExact = false, budget }) {
    const safeBudget = budget || computeStorageBudget(null);
    const allowedLimit = safeBudget.allowedUploadBytes;
    const freeBytes = safeBudget.freeBytes;
    const usedBytes = safeBudget.usedBytes;
    const capacityBytes = safeBudget.capacityBytes;

    const remainingAfterSaveBytes = (freeBytes != null && exportBytes != null) ? (freeBytes - exportBytes) : null;
    const remainingBudgetBytes = (allowedLimit != null && exportBytes != null) ? (allowedLimit - exportBytes) : null;
    const overBudgetBytes = (allowedLimit != null && exportBytes != null) ? Math.max(0, exportBytes - allowedLimit) : 0;
    const overFreeBytes = (freeBytes != null && exportBytes != null) ? Math.max(0, exportBytes - freeBytes) : 0;

    let status = 'unknown';
    let allowed = true;
    let code = 'STORAGE_UNKNOWN';

    if (allowedLimit != null) {
      if (allowedLimit <= 0 || (freeBytes != null && freeBytes <= 0)) {
        status = 'error';
        allowed = false;
        code = 'NO_FREE_SPACE';
      } else if (exportBytes != null && exportBytes > allowedLimit) {
        status = 'error';
        allowed = false;
        code = isExact ? 'EXACT_OVER_BUDGET' : 'ESTIMATE_OVER_BUDGET';
      } else if (exportBytes != null) {
        const ratio = exportBytes / Math.max(1, allowedLimit);
        const upperOver = !isExact && highBytes != null && highBytes > allowedLimit;
        if (upperOver || ratio >= 0.9) {
          status = 'warn';
          code = upperOver ? 'UPPER_RANGE_RISK' : 'NEAR_BUDGET_LIMIT';
        } else {
          status = 'ok';
          code = 'WITHIN_BUDGET';
        }
      } else {
        status = 'ok';
        code = 'READY';
      }
    }

    const totalForBar = capacityBytes && capacityBytes > 0
      ? capacityBytes
      : ((usedBytes != null && freeBytes != null && usedBytes + freeBytes > 0) ? usedBytes + freeBytes : null);

    let segments = { usedPct: 0, exportPct: 0, availablePct: 0, reservePct: 0 };
    if (totalForBar != null && totalForBar > 0 && usedBytes != null) {
      const clampedUsed = Math.min(totalForBar, Math.max(0, usedBytes));
      const freeSlot = Math.max(0, totalForBar - clampedUsed);
      const reserve = safeBudget.reserveBytes != null ? Math.min(freeSlot, safeBudget.reserveBytes) : 0;
      const safeSlot = Math.max(0, freeSlot - reserve);
      const exportShown = exportBytes != null ? Math.min(freeSlot, Math.max(0, exportBytes)) : 0;
      const availableLeft = Math.max(0, safeSlot - exportShown);
      const reserveShown = Math.max(0, freeSlot - exportShown - availableLeft);

      segments = {
        usedPct: (clampedUsed / totalForBar) * 100,
        exportPct: (exportShown / totalForBar) * 100,
        availablePct: (availableLeft / totalForBar) * 100,
        reservePct: (reserveShown / totalForBar) * 100
      };
    }

    return {
      known: safeBudget.known,
      allowed,
      status,
      code,
      overBudgetBytes,
      overFreeBytes,
      remainingAfterSaveBytes,
      remainingBudgetBytes,
      segments
    };
  }

  function buildRecommendations({
    activeBytes,
    budget,
    spanSec,
    fps,
    quality,
    preset,
    avgFrameBytes,
    overheadBytes = 56,
    fpsOptions = [10, 15, 20, 25, 30, 35, 40]
  }) {
    const allowedLimit = budget?.allowedUploadBytes;
    if (allowedLimit == null || activeBytes == null || activeBytes <= allowedLimit) {
      return [];
    }

    const list = [];
    const safeFrames = Math.max(1, Math.round(Math.max(0.1, spanSec) * Math.max(1, fps)));
    const frameBytes = avgFrameBytes && avgFrameBytes > 0
      ? avgFrameBytes
      : Math.max(1, Math.round((activeBytes - overheadBytes) / safeFrames));

    // 1. Recommend switching preset (without auto-applying).
    if (preset !== 'storage_saver') {
      const saverSpec = MODES.storage_saver;
      const saverFrames = Math.max(1, Math.round(spanSec * saverSpec.fps));
      const qFactor = Math.max(0.38, Math.min(0.95, saverSpec.quality / Math.max(30, quality)));
      const projectedBytes = Math.round(frameBytes * qFactor * saverFrames + overheadBytes);
      list.push({
        id: 'apply_storage_saver',
        kind: 'preset',
        label: 'Chuyển sang Storage Saver',
        detail: `${saverSpec.fps} FPS · Q${saverSpec.quality}%`,
        projectedBytes,
        patch: { preset: 'storage_saver', fps: saverSpec.fps, quality: saverSpec.quality, chroma444: saverSpec.chroma444 }
      });
    }

    // 2. Lower discrete FPS keeping current trim and quality.
    const safeBudgetForFrames = Math.max(0, allowedLimit - overheadBytes);
    const lowerFps = fpsOptions
      .filter((f) => f < fps)
      .sort((a, b) => b - a)
      .find((f) => Math.round(frameBytes * Math.max(1, Math.round(spanSec * f)) + overheadBytes) <= allowedLimit);
    if (lowerFps != null) {
      const projBytes = Math.round(frameBytes * Math.max(1, Math.round(spanSec * lowerFps)) + overheadBytes);
      list.push({
        id: 'lower_fps',
        kind: 'fps',
        label: `Hạ FPS xuống ${lowerFps} FPS`,
        detail: `Giữ Q${quality}% · ${spanSec.toFixed(1)}s`,
        projectedBytes: projBytes,
        patch: { fps: lowerFps }
      });
    }

    // 3. Reduce JPEG Quality (never applied automatically without consent).
    if (quality > 45) {
      const ratioNeeded = safeBudgetForFrames / Math.max(1, activeBytes - overheadBytes);
      const suggestedQ = Math.max(40, Math.min(quality - 10, Math.round(quality * Math.max(0.55, Math.min(0.9, ratioNeeded)))));
      list.push({
        id: 'lower_quality',
        kind: 'quality',
        label: `Giảm Quality xuống ${suggestedQ}%`,
        detail: `Giữ ${fps} FPS · ${spanSec.toFixed(1)}s (mức giảm thực tế tùy khung hình)`,
        projectedBytes: null,
        patch: { quality: suggestedQ }
      });
    }

    // 4. Shorten trim duration.
    const rawFitSpan = safeBudgetForFrames / Math.max(1, frameBytes * Math.max(1, fps));
    const fitSpan = Math.floor(rawFitSpan * 10) / 10;
    if (fitSpan >= 0.4 && fitSpan < spanSec - 0.1) {
      const projBytes = Math.round(frameBytes * Math.max(1, Math.round(fitSpan * fps)) + overheadBytes);
      list.push({
        id: 'shorten_duration',
        kind: 'duration',
        label: `Rút thời lượng còn ${fitSpan.toFixed(1)}s`,
        detail: `Giữ ${fps} FPS · Q${quality}%`,
        projectedBytes: projBytes,
        patch: { durationSec: fitSpan }
      });
    }

    return list;
  }

  const CRC32_TABLE = (() => {
    const tbl = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let k = 0; k < 8; k += 1) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      tbl[i] = c >>> 0;
    }
    return tbl;
  })();

  function crc32Bytes(bytes, start = 0, end = bytes.length) {
    let c = 0xffffffff;
    for (let i = start; i < end; i += 1) {
      c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function asciiBytes(text) {
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff;
    return out;
  }

  function matchesAscii(bytes, offset, text) {
    if (offset < 0 || offset + text.length > bytes.length) return false;
    for (let i = 0; i < text.length; i += 1) {
      if (bytes[offset + i] !== (text.charCodeAt(i) & 0xff)) return false;
    }
    return true;
  }

  function isPngSignature(bytes) {
    return bytes && bytes.length >= 8 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  }

  function buildPngChunk(typeText, payload) {
    const type = asciiBytes(typeText);
    const len = payload.length;
    const out = new Uint8Array(12 + len);
    const view = new DataView(out.buffer);
    view.setUint32(0, len, false);
    out.set(type, 4);
    out.set(payload, 8);
    const crc = crc32Bytes(out, 4, 8 + len);
    view.setUint32(8 + len, crc, false);
    return out;
  }

  function concatUint8(parts) {
    const total = parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    for (const p of parts) {
      out.set(p, pos);
      pos += p.length;
    }
    return out;
  }

  function detectPngDeviceOrientation(bytes) {
    if (!isPngSignature(bytes)) return { deviceFlippedY: false };
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 8;
    const targetPrefix = `${PNG_ORIENT_KEY}\0${PNG_ORIENT_VAL}`;
    while (pos + 12 <= bytes.length) {
      const len = view.getUint32(pos, false);
      const next = pos + 12 + len;
      if (next > bytes.length) break;
      if (matchesAscii(bytes, pos + 4, 'tEXt') && len >= targetPrefix.length &&
          matchesAscii(bytes, pos + 8, targetPrefix)) {
        return { deviceFlippedY: true };
      }
      if (matchesAscii(bytes, pos + 4, 'IEND')) break;
      pos = next;
    }
    return { deviceFlippedY: false };
  }

  function tagPngDeviceOrientation(bytes, flippedY = true) {
    if (!isPngSignature(bytes)) return bytes;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const parts = [bytes.subarray(0, 8)];
    const keyPrefix = `${PNG_ORIENT_KEY}\0`;
    let pos = 8;
    let inserted = false;
    while (pos + 12 <= bytes.length) {
      const len = view.getUint32(pos, false);
      const next = pos + 12 + len;
      if (next > bytes.length) return bytes;
      const isOrientText = matchesAscii(bytes, pos + 4, 'tEXt') &&
        len >= keyPrefix.length && matchesAscii(bytes, pos + 8, keyPrefix);
      const isEnd = matchesAscii(bytes, pos + 4, 'IEND');
      if (isEnd && flippedY && !inserted) {
        parts.push(buildPngChunk('tEXt', asciiBytes(`${PNG_ORIENT_KEY}\0${PNG_ORIENT_VAL}`)));
        inserted = true;
      }
      if (!isOrientText) parts.push(bytes.subarray(pos, next));
      pos = next;
      if (isEnd) break;
    }
    return concatUint8(parts);
  }

  async function tagPngBlobDeviceFlipY(blob, flippedY = true) {
    if (!blob) return blob;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const tagged = tagPngDeviceOrientation(bytes, flippedY);
    return new Blob([tagged], { type: 'image/png' });
  }

  function detectJpegDeviceOrientation(bytes) {
    if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
      return { deviceFlippedY: false };
    }
    let pos = 2;
    while (pos + 3 < bytes.length) {
      if (bytes[pos] !== 0xff) break;
      while (pos < bytes.length && bytes[pos] === 0xff) pos += 1;
      if (pos >= bytes.length) break;
      const marker = bytes[pos++];
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
      if (pos + 2 > bytes.length) break;
      const segLen = (bytes[pos] << 8) | bytes[pos + 1];
      if (segLen < 2 || pos + segLen > bytes.length) break;
      if (marker === 0xe2 && segLen - 2 >= JPEG_ORIENT_TAG.length &&
          matchesAscii(bytes, pos + 2, JPEG_ORIENT_TAG)) {
        return { deviceFlippedY: true };
      }
      pos += segLen;
    }
    return { deviceFlippedY: false };
  }

  function tagJpegOrMjpegDeviceOrientation(bytes, flippedY = true) {
    if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
    const already = detectJpegDeviceOrientation(bytes).deviceFlippedY;
    if ((flippedY && already) || !flippedY) return bytes;

    // Insert right after HOLOCUBE| metadata COM marker if present so firmware readVideoHeader hits HOLOCUBE| first.
    let insertAt = 2;
    let pos = 2;
    while (pos + 3 < bytes.length && bytes[pos] === 0xff) {
      let mPos = pos + 1;
      while (mPos < bytes.length && bytes[mPos] === 0xff) mPos += 1;
      if (mPos >= bytes.length) break;
      const marker = bytes[mPos++];
      if (marker === 0xda || marker === 0xd9) break;
      if (mPos + 2 > bytes.length) break;
      const segLen = (bytes[mPos] << 8) | bytes[mPos + 1];
      if (segLen < 2 || mPos + segLen > bytes.length) break;
      const segEnd = mPos + segLen;
      if (marker === 0xfe && segLen - 2 >= 9 && matchesAscii(bytes, mPos + 2, 'HOLOCUBE|')) {
        insertAt = segEnd;
        break;
      }
      if (marker === 0xe0 && insertAt === 2) insertAt = segEnd;
      pos = segEnd;
    }

    const payload = asciiBytes(JPEG_ORIENT_TAG);
    const segLen = payload.length + 2;
    const markerBytes = new Uint8Array(4 + payload.length);
    markerBytes[0] = 0xff;
    markerBytes[1] = 0xe2;
    markerBytes[2] = (segLen >> 8) & 0xff;
    markerBytes[3] = segLen & 0xff;
    markerBytes.set(payload, 4);
    return concatUint8([bytes.subarray(0, insertAt), markerBytes, bytes.subarray(insertAt)]);
  }

  function detectMediaDeviceFlipY(bytes) {
    if (!bytes || !bytes.length) return false;
    if (isPngSignature(bytes)) return detectPngDeviceOrientation(bytes).deviceFlippedY;
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return detectJpegDeviceOrientation(bytes).deviceFlippedY;
    return false;
  }

  window.HoloCubeSmartExport = Object.freeze({
    INTERFACE_VERSION,
    OUTPUT_RESOLUTION,
    DEVICE_OUTPUT_TRANSFORM,
    STORAGE_SAFETY_RATIO,
    DEFAULT_MODE,
    MODE_LIST,
    MODES,
    getModeSpec,
    detectMatchingMode,
    registerAdaptivePlanner,
    resolveModeParameters,
    computeStorageBudget,
    computeEstimateRange,
    evaluateStorageSafety,
    buildRecommendations,
    tagPngDeviceOrientation,
    tagPngBlobDeviceFlipY,
    tagJpegOrMjpegDeviceOrientation,
    detectPngDeviceOrientation,
    detectJpegDeviceOrientation,
    detectMediaDeviceFlipY
  });
})();
