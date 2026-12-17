(function () {
  const DEFAULT_TIMEOUT_MS = 8000;
  const NETWORK_TIMEOUT_MS = 18000;
  const UPLOAD_TIMEOUT_MS = 60000;
  const UPLOAD_BUDGET_MAX_AGE_MS = 5000;

  const connState = {
    connected: false,
    lastError: null,
    lastOkAt: null
  };
  let statusTransportFailures = 0;
  let uploadBudget = null;
  let storageRevision = 0;

  function invalidateUploadBudget() {
    uploadBudget = null;
    ++storageRevision;
  }

  function rememberUploadBudget(data, readAt) {
    if (uploadBudget && uploadBudget.readAt > readAt) return;
    const storage = data?.flash ?? data;
    const limits = [storage?.safeUploadBudgetBytes, storage?.maxUploadBytes]
      .filter(value => Number.isFinite(value) && value >= 0);
    uploadBudget = limits.length ? { limit: Math.floor(Math.min(...limits)), readAt } : null;
  }

  function currentUploadLimit() {
    return uploadBudget && Date.now() - uploadBudget.readAt <= UPLOAD_BUDGET_MAX_AGE_MS
      ? uploadBudget.limit
      : null;
  }

  function formatKb(bytes) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  function hasMockSource() {
    return Boolean(window.HoloCubeAPI && typeof window.HoloCubeAPI.getStatus === 'function');
  }

  function getTransportMode() {
    return hasMockSource() ? 'simulation' : 'rest';
  }

  function createHttpError(message, code, status, isHttpError = false) {
    const err = new Error(message);
    err.code = code || 'API_ERROR';
    err.isHttpError = Boolean(isHttpError);
    if (status) err.status = status;
    return err;
  }

  function readJsonResponse(path, text, ok, status, uploading = false) {
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (_) {
        if (ok) {
          throw createHttpError(`Phản hồi từ ${path} không phải JSON hợp lệ.`, 'INVALID_JSON', status);
        }
      }
    }
    if (!ok) {
      const msg = data?.error || data?.message || `Lỗi HTTP ${status} tại ${path}`;
      const code = data?.code || (uploading && (status === 413 || status === 507) ? 'STORAGE_FULL' : 'HTTP_ERROR');
      throw createHttpError(msg, code, status, true);
    }
    return data;
  }

  function requestAbort(timeoutMs, signal) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, timeoutMs);
    return {
      signal: controller.signal,
      cleanup() {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
      }
    };
  }

  async function requestJson(path, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
    const storageRequest = path === '/api/status' || path === '/api/storage'
      ? { revision: storageRevision, readAt: Date.now() }
      : null;
    const request = requestAbort(timeoutMs, options.signal);
    const fetchOpts = {
      method: options.method || 'GET',
      cache: 'no-store',
      signal: request.signal,
      headers: { Accept: 'application/json', ...(options.headers || {}) }
    };

    const uploading = options.body instanceof FormData;
    if (uploading) {
      fetchOpts.body = options.body;
    } else if (options.body !== undefined) {
      fetchOpts.headers['Content-Type'] = 'application/json';
      fetchOpts.body = JSON.stringify(options.body);
    }

    try {
      const res = await fetch(path, fetchOpts);
      const text = await res.text();
      if (path === '/api/status') statusTransportFailures = 0;
      const data = readJsonResponse(path, text, res.ok, res.status, uploading);
      if (path === '/api/status' &&
          (typeof data?.displayOn !== 'boolean' || typeof data?.playing !== 'boolean' ||
           !Number.isFinite(data.uptimeSeconds))) {
        const msg = 'JSON từ /api/status thiếu các trường trạng thái ESP32 bắt buộc.';
        connState.lastError = msg;
        throw createHttpError(msg, 'INVALID_STATUS', res.status);
      }
      if (storageRequest?.revision === storageRevision) {
        rememberUploadBudget(data, storageRequest.readAt);
      }
      if (path === '/api/status') {
        connState.connected = true;
        connState.lastOkAt = Date.now();
      }
      connState.lastError = null;
      return data;
    } catch (err) {
      if (options.signal?.aborted) throw err;
      if (err?.isHttpError || Number(err?.status) > 0) {
        connState.lastError = err.message;
        if (path === '/api/status' && err.code === 'THERMAL_SHUTDOWN') connState.connected = false;
        throw err;
      }
      const isAbort = err && err.name === 'AbortError';
      const msg = isAbort
        ? 'Hết thời gian chờ phản hồi từ ESP32.'
        : 'Không kết nối được REST API của ESP32.';
      if (path === '/api/status' && ++statusTransportFailures >= 2) connState.connected = false;
      connState.lastError = msg;
      throw createHttpError(msg, isAbort ? 'TIMEOUT' : 'DISCONNECTED', 0, false);
    } finally {
      request.cleanup();
    }
  }

  function uploadFormJson(path, formData, options = {}, timeoutMs = UPLOAD_TIMEOUT_MS) {
    if (typeof XMLHttpRequest === 'undefined') {
      return requestJson(path, { method: 'POST', body: formData, signal: options.signal }, timeoutMs);
    }
    const signal = options.signal;
    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
    if (signal?.aborted) {
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    }

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      let settled = false;
      const finish = (fn, arg) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        fn(arg);
      };
      const onAbort = () => {
        try { xhr.abort(); } catch (_) {}
        finish(reject, new DOMException('Aborted', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      xhr.open('POST', path, true);
      xhr.timeout = timeoutMs;
      xhr.setRequestHeader('Accept', 'application/json');

      if (xhr.upload && onProgress) {
        xhr.upload.addEventListener('progress', (event) => {
          const total = event.lengthComputable && event.total > 0 ? event.total : 0;
          const pct = total > 0 ? Math.min(100, Math.round((event.loaded / total) * 100)) : 0;
          onProgress({ stage: 'upload', loaded: event.loaded, total, pct });
        });
        xhr.upload.addEventListener('load', () => {
          onProgress({ stage: 'validate_save', loaded: 1, total: 1, pct: 100 });
        });
      }

      xhr.addEventListener('load', () => {
        let data;
        try {
          data = readJsonResponse(path, xhr.responseText, xhr.status >= 200 && xhr.status < 300, xhr.status, true);
        } catch (err) {
          connState.lastError = err.message;
          finish(reject, err);
          return;
        }
        connState.lastError = null;
        if (onProgress) onProgress({ stage: 'done', loaded: 1, total: 1, pct: 100 });
        finish(resolve, data);
      });

      xhr.addEventListener('error', () => {
        const msg = 'Mất kết nối REST API của ESP32 trong lúc tải lên.';
        connState.lastError = msg;
        finish(reject, createHttpError(msg, 'DISCONNECTED', 0, false));
      });

      xhr.addEventListener('timeout', () => {
        const msg = 'Hết thời gian chờ ESP32 kiểm tra và lưu file.';
        connState.lastError = msg;
        finish(reject, createHttpError(msg, 'TIMEOUT', 0, false));
      });

      xhr.addEventListener('abort', () => {
        if (signal?.aborted) {
          finish(reject, new DOMException('Aborted', 'AbortError'));
        } else {
          const msg = 'Quá trình tải lên ESP32 đã bị hủy hoặc gián đoạn.';
          finish(reject, createHttpError(msg, 'DISCONNECTED', 0, false));
        }
      });

      xhr.send(formData);
    });
  }

  function buildMediaFormData(payload) {
    const fd = new FormData();
    if (payload.name) fd.append('name', String(payload.name));
    if (payload.kind) fd.append('kind', String(payload.kind));
    if (payload.mimeType) fd.append('mimeType', String(payload.mimeType));
    if (payload.width) fd.append('width', String(payload.width));
    if (payload.height) fd.append('height', String(payload.height));
    if (payload.fps != null) fd.append('fps', String(payload.fps));
    if (payload.durationSec != null) fd.append('durationSec', String(payload.durationSec));
    if (payload.frameCount != null) fd.append('frameCount', String(payload.frameCount));
    if (payload.blob) {
      fd.append('file', payload.blob, payload.name || 'media.bin');
    }
    if (payload.thumbnailBlob) {
      fd.append('thumbnail', payload.thumbnailBlob, 'thumb.jpg');
    }
    return fd;
  }

  async function postMediaForm(path, payload, options) {
    const signal = options?.signal;
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (currentUploadLimit() == null) {
      try {
        await requestJson('/api/storage', { signal });
      } catch (err) {
        if (signal?.aborted || err?.code === 'THERMAL_SHUTDOWN') throw err;
        // The firmware can still validate the upload if the capacity probe is unavailable.
      }
    }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    // Reject known oversize uploads before Safari sends a body that the server may decline to read.
    const limit = currentUploadLimit();
    const bytes = (payload?.blob?.size || 0) + (payload?.thumbnailBlob?.size || 0);
    if (limit != null && bytes > limit) {
      const msg = limit > 0
        ? `Bộ nhớ ESP32 không đủ: file ${formatKb(bytes)} vượt giới hạn tải lên hiện tại ${formatKb(limit)}. Hãy xóa bớt media rồi thử lại.`
        : 'Bộ nhớ ESP32 đã đầy. Hãy xóa bớt media rồi thử lại.';
      connState.lastError = msg;
      throw createHttpError(msg, 'STORAGE_FULL', 413);
    }

    const form = buildMediaFormData(payload);
    try {
      if (typeof options?.onProgress === 'function') {
        return await uploadFormJson(path, form, options);
      }
      return await requestJson(path, { method: 'POST', body: form, signal }, UPLOAD_TIMEOUT_MS);
    } finally {
      // Upload returns media metadata. Changes to LittleFS are reflected by the next storage snapshot.
      invalidateUploadBudget();
    }
  }

  const restSource = {
    getInfo() {
      return requestJson('/api/info');
    },
    getStatus(signal) {
      return requestJson('/api/status', { signal });
    },
    getStorage(signal) {
      return requestJson('/api/storage', { signal });
    },
    setBrightness(value) {
      return requestJson('/api/brightness', {
        method: 'POST',
        body: { brightness: Math.max(0, Math.min(100, Number(value) || 0)) }
      });
    },
    setFps(value) {
      return requestJson('/api/fps', { method: 'POST', body: { fps: Number(value) } });
    },
    setPerformanceMode(mode) {
      return requestJson('/api/display/mode', { method: 'POST', body: { mode } });
    },
    setLcdTest(pattern) {
      return requestJson('/api/display/test', { method: 'POST', body: { pattern: pattern || null } });
    },
    resetDisplaySettings() {
      return requestJson('/api/display/reset', { method: 'POST', body: {} });
    },
    play() {
      return requestJson('/api/play', { method: 'POST', body: {} });
    },
    pause() {
      return requestJson('/api/pause', { method: 'POST', body: {} });
    },
    setDisplay(enabled) {
      return requestJson('/api/display', { method: 'POST', body: { enabled: Boolean(enabled) } });
    },
    setAquarium(enabled) {
      return requestJson('/api/display/aquarium', { method: 'POST', body: { enabled: Boolean(enabled) } });
    },
    clearMediaPreview() {
      return requestJson('/api/media/clear', { method: 'POST', body: {} });
    },
    listMedia() {
      return requestJson('/api/media');
    },
    getMediaItem(id, signal) {
      return requestJson(`/api/media/${encodeURIComponent(id)}`, { signal });
    },
    importMedia(payload, options) {
      return postMediaForm('/api/media', payload, options);
    },
    renameMedia(id, newName) {
      return requestJson(`/api/media/${encodeURIComponent(id)}`, { method: 'PATCH', body: { name: newName } });
    },
    updateMedia(id, payload, options) {
      const path = `/api/media/${encodeURIComponent(id)}`;
      if (payload?.blob || payload?.thumbnailBlob) return postMediaForm(path, payload, options);
      return requestJson(path, { method: 'PATCH', body: payload, signal: options?.signal });
    },
    async deleteMedia(id) {
      const revision = storageRevision;
      let status;
      try {
        status = await requestJson(`/api/media/${encodeURIComponent(id)}`, { method: 'DELETE' });
        return status;
      } finally {
        const current = revision === storageRevision;
        invalidateUploadBudget();
        if (current && status) rememberUploadBudget(status, Date.now());
      }
    },
    selectMedia(id) {
      return requestJson(`/api/media/${encodeURIComponent(id)}/select`, { method: 'POST', body: {} });
    },
    listPlaylists() {
      return requestJson('/api/playlists');
    },
    createPlaylist(payload) {
      return requestJson('/api/playlists', { method: 'POST', body: payload });
    },
    updatePlaylist(id, patch) {
      return requestJson(`/api/playlists/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch });
    },
    deletePlaylist(id) {
      return requestJson(`/api/playlists/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },
    startPlaylist(id, startIndex = 0) {
      return requestJson(`/api/playlists/${encodeURIComponent(id)}/start`, { method: 'POST', body: { startIndex } });
    },
    stopPlaylist() {
      return requestJson('/api/playlists/stop', { method: 'POST', body: {} });
    },
    nextPlaylistItem() {
      return requestJson('/api/playlists/next', { method: 'POST', body: {} });
    },
    prevPlaylistItem() {
      return requestJson('/api/playlists/prev', { method: 'POST', body: {} });
    },
    getNetworkState() {
      return requestJson('/api/network');
    },
    updateApConfig(payload) {
      return requestJson('/api/network/ap', { method: 'POST', body: payload });
    },
    resetApDefaultIp() {
      return requestJson('/api/network/ap/reset', { method: 'POST', body: {} });
    }
  };

  function getSource() {
    // Strictly select source by build/mode; never auto-fallback to Mock API on REST failure.
    return hasMockSource() ? window.HoloCubeAPI : restSource;
  }

  const adapter = {
    getTransportMode,
    getConnectionState() {
      if (hasMockSource()) {
        return { mode: 'simulation', connected: false, lastError: null, lastOkAt: null };
      }
      return { mode: 'rest', ...connState };
    },
    isHardwareConnected() {
      return !hasMockSource() && connState.connected;
    },
    async fetchMediaBlob(item, signal) {
      if (!item) return null;
      if (item.blob instanceof Blob) return item.blob;
      if (hasMockSource() && item.id) {
        const full = await window.HoloCubeAPI.getMediaItem(item.id);
        return full?.blob || null;
      }
      const url = item.fileUrl || (item.id ? `/api/media/${encodeURIComponent(item.id)}/file` : null);
      if (!url) return null;
      const request = requestAbort(UPLOAD_TIMEOUT_MS, signal);
      try {
        // The server's Cache-Control decides: versioned media URLs are reused, others are no-store.
        const res = await fetch(url, { signal: request.signal });
        if (!res.ok) throw createHttpError(`Không thể tải file media (${res.status})`, 'HTTP_ERROR', res.status);
        return await res.blob();
      } finally {
        request.cleanup();
      }
    },
    getInfo() { return getSource().getInfo(); },
    getStatus(signal) { return getSource().getStatus(signal); },
    getStorage(signal) { return getSource().getStorage(signal); },
    setBrightness(value) { return getSource().setBrightness(value); },
    setFps(value) { return getSource().setFps(value); },
    setPerformanceMode(mode) { return getSource().setPerformanceMode(mode); },
    setLcdTest(pattern) { return getSource().setLcdTest(pattern); },
    resetDisplaySettings() { return getSource().resetDisplaySettings(); },
    play() { return getSource().play(); },
    pause() { return getSource().pause(); },
    setDisplay(enabled) { return getSource().setDisplay(enabled); },
    setAquarium(enabled) { return getSource().setAquarium(enabled); },
    clearMediaPreview() { return getSource().clearMediaPreview(); },
    listMedia() { return getSource().listMedia(); },
    getMediaItem(id, signal) { return getSource().getMediaItem(id, signal); },
    importMedia(payload, options) { return getSource().importMedia(payload, options); },
    renameMedia(id, newName) { return getSource().renameMedia(id, newName); },
    updateMedia(id, payload, options) { return getSource().updateMedia(id, payload, options); },
    deleteMedia(id) { return getSource().deleteMedia(id); },
    selectMedia(id) { return getSource().selectMedia(id); },
    listPlaylists() { return getSource().listPlaylists(); },
    createPlaylist(payload) { return getSource().createPlaylist(payload); },
    updatePlaylist(id, patch) { return getSource().updatePlaylist(id, patch); },
    deletePlaylist(id) { return getSource().deletePlaylist(id); },
    startPlaylist(id, startIndex) { return getSource().startPlaylist(id, startIndex); },
    stopPlaylist() { return getSource().stopPlaylist(); },
    nextPlaylistItem() { return getSource().nextPlaylistItem(); },
    prevPlaylistItem() { return getSource().prevPlaylistItem(); },
    getNetworkState() { return getSource().getNetworkState(); },
    setNetworkScenario(scenario) {
      if (!hasMockSource()) return restSource.getNetworkState();
      return window.HoloCubeAPI.setNetworkScenario(scenario);
    },
    updateApConfig(payload) { return getSource().updateApConfig(payload); },
    resetApDefaultIp() { return getSource().resetApDefaultIp(); }
  };

  window.HoloCubeAdapter = Object.freeze(adapter);
})();
