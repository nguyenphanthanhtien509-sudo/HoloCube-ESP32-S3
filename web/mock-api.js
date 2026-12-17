(function () {
  const deviceInfo = {
    board: 'ESP32-S3 (SIMULATION)',
    flash: 'Simulated',
    psram: 'Simulated',
    capabilities: {
      maxOutputSize: 240,
      supportedFpsRange: { min: 10, max: 40, presets: { eco: 15, balanced: 20, performance: 25, smooth: 35, turbo: 40 } }
    }
  };

  const SIM_DEFAULT_AP = Object.freeze({
    ssid: 'HOLOCUBE',
    password: 'holocube123',
    ip: '192.168.4.1'
  });
  const SIM_AP_MAC = 'A0:B1:C2:D3:E4:F5';
  const AP_IDLE_MS = 30000;

  const AquariumFields = ['media', 'activeMediaKind', 'activeMediaId', 'customImageUrl', 'activeMediaFps',
    'activeMediaDuration', 'activeMediaFrames', 'activeMediaUpdatedAt', 'activePlaylistId', 'activePlaylistName',
    'activePlaylistIndex', 'activePlaylistTotal'];
  let aquariumUnderlay = null;
  const state = {
    board: deviceInfo.board,
    psram: deviceInfo.psram,
    sramFreeBytes: null,
    sramTotalBytes: null,
    sramUsedBytes: null,
    sramMinFreeBytes: null,
    psramAvailable: null,
    psramFreeBytes: null,
    psramTotalBytes: null,
    psramUsedBytes: null,
    spiClockConfiguredHz: null,
    spiClockActualHz: null,
    flash: null,
    mediaCapacity: 'TBD after firmware build',
    temperature: null,
    temperatureRaw: null,
    temperatureSensorValid: false,
    thermalShutdownThreshold: window.HOLOCUBE_THERMAL_SHUTDOWN_C,
    thermalState: 'NORMAL',
    lastThermalShutdownReason: 'NONE',
    targetFps: 20,
    actualFps: null,
    performanceMode: 'balanced',
    supportedFpsRange: deviceInfo.capabilities.supportedFpsRange,
    lcdTestPattern: null,
    brightness: 82,
    displayOn: true,
    playing: true,
    media: 'orbital-bloom.mjpeg',
    activeMediaId: null,
    activeMediaKind: 'default',
    aquariumAvailable: true,
    activeMediaFps: null,
    activeMediaDuration: null,
    activeMediaFrames: null,
    activeMediaUpdatedAt: null,
    activePlaylistId: null,
    activePlaylistName: null,
    activePlaylistIndex: 0,
    activePlaylistTotal: 0,
    activePlaylistLoop: true,
    activePlaylistShuffle: false,
    activePlaylistImageDurationSec: 5,
    nextMediaName: null,
    customImageUrl: null,
    ap: SIM_DEFAULT_AP.ssid,
    apIp: SIM_DEFAULT_AP.ip,
    apConfiguredIp: SIM_DEFAULT_AP.ip,
    apDefaultIp: SIM_DEFAULT_AP.ip,
    apMac: SIM_AP_MAC,
    networkMode: 'CONFIG',
    networkState: 'AP_ACTIVE',
    networkTransitionReason: 'AP_CLIENT_PRESENT',
    apClientCount: 1,
    wifiRadioOn: true,
    uptimeSeconds: 4 * 86400 + 16 * 3600 + 28 * 60,
    storageUsed: 'TBD',
    simulation: true,
    hardwareConnected: false
  };

  const clone = (value) => JSON.parse(JSON.stringify(value));
  const snapshot = () => clone({ ...state, apTimeoutRemainingMs: apTimeoutRemainingMs() });
  const commit = (changes) => Object.assign(state, changes);
  let activeObjectUrl = null;
  let hydrated = false;

  // In-memory only Offline + AP simulation state (Single Source of Truth matching ESP32 Backend).
  function parseApIp(ip) {
    if (typeof ip !== 'string') return null;
    const match = ip.match(/^192\.168\.(\d{1,3})\.(\d{1,3})$/);
    if (!match) return null;
    const subnet = Number(match[1]), host = Number(match[2]);
    return subnet <= 255 && host >= 1 && host <= 254 ? '192.168.' + subnet + '.' + host : null;
  }

  function computeApDhcpPool(ipText) {
    const oct = ipText.split('.').map(Number);
    const first = (oct[3] >= 100 && oct[3] <= 110) ? 2 : 100;
    const prefix = `${oct[0]}.${oct[1]}.${oct[2]}`;
    return { start: `${prefix}.${first}`, end: `${prefix}.${first + 10}` };
  }

  const networkSim = {
    persisted: { ...SIM_DEFAULT_AP },
    apActive: true,
    apClients: 1,
    pending: null,
    restartTimerId: 0,
    notice: '',
    scenario: 'auto', // 'auto' | 'idle_timeout' | 'ap_start_fail' | 'save_fail'
    idleTimerId: 0,
    idleDeadline: 0
  };

  function apTimeoutRemainingMs() {
    return networkSim.idleDeadline ? Math.max(0, networkSim.idleDeadline - performance.now()) : 0;
  }

  function syncApDeviceState(mode, netState, reason) {
    commit({
      networkMode: mode,
      networkState: netState,
      networkTransitionReason: reason,
      ap: networkSim.persisted.ssid,
      apIp: networkSim.apActive ? networkSim.persisted.ip : null,
      apConfiguredIp: networkSim.persisted.ip,
      apDefaultIp: SIM_DEFAULT_AP.ip,
      apMac: networkSim.apActive ? SIM_AP_MAC : null,
      apClientCount: networkSim.apActive ? networkSim.apClients : 0,
      apPendingRestart: Boolean(networkSim.pending),
      wifiRadioOn: networkSim.apActive
    });
  }

  function clearIdleSimulationTimer() {
    if (networkSim.idleTimerId) clearTimeout(networkSim.idleTimerId);
    networkSim.idleTimerId = 0;
    networkSim.idleDeadline = 0;
  }

  function clearRestartSimulationTimer() {
    if (networkSim.restartTimerId) {
      clearTimeout(networkSim.restartTimerId);
      networkSim.restartTimerId = 0;
    }
  }

  function networkSnapshot() {
    const config = networkSim.persisted;
    const pool = computeApDhcpPool(config.ip);
    const remaining = apTimeoutRemainingMs();
    return {
      simulation: true,
      networkMode: state.networkMode,
      networkState: state.networkState,
      networkTransitionReason: state.networkTransitionReason,
      apClientCount: networkSim.apActive ? networkSim.apClients : 0,
      apTimeoutRemainingMs: remaining,
      wifiRadioOn: networkSim.apActive,
      ap: {
        ssid: networkSim.persisted.ssid,
        activeSsid: config.ssid,
        ip: networkSim.apActive ? config.ip : '',
        configuredIp: networkSim.persisted.ip,
        gateway: config.ip,
        subnetMask: '255.255.255.0',
        dhcpStart: pool.start,
        dhcpEnd: pool.end,
        defaultIp: SIM_DEFAULT_AP.ip,
        defaultSsid: SIM_DEFAULT_AP.ssid,
        mac: networkSim.apActive ? SIM_AP_MAC : '—',
        active: networkSim.apActive,
        saved: !networkSim.pending,
        clients: networkSim.apActive ? networkSim.apClients : 0,
        timeoutRemainingMs: remaining,
        autoOff: true,
        hasPassword: Boolean(networkSim.persisted.password),
        pendingRestart: Boolean(networkSim.pending),
        pendingIp: networkSim.pending?.ip || null,
        pendingSsid: networkSim.pending?.ssid || null,
        notice: networkSim.notice,
        recoveryHint: `Nhấn nút EN 2 lần trong 4 giây khi khởi động để khôi phục AP về ${SIM_DEFAULT_AP.ip} (${SIM_DEFAULT_AP.ssid}).`
      },
      scenario: networkSim.scenario
    };
  }

  function setActiveObjectUrl(url) {
    if (activeObjectUrl && activeObjectUrl !== url) {
      URL.revokeObjectURL(activeObjectUrl);
    }
    activeObjectUrl = url || null;
  }

  function mediaSummary(record) {
    if (!record) return null;
    return {
      id: record.id,
      name: record.name,
      kind: record.kind === 'video' ? 'video' : 'image',
      mimeType: record.mimeType,
      width: record.width,
      height: record.height,
      fps: record.fps || null,
      durationSec: record.durationSec || null,
      frameCount: record.frameCount || null,
      thumbnailBlob: record.thumbnailBlob || null,
      sizeBytes: record.sizeBytes,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      blob: record.blob
    };
  }

  function applyActiveRecord(item) {
    if (!item || !item.blob) return;
    if (item.kind === 'video') {
      setActiveObjectUrl(null);
      commit({
        activeMediaId: item.id,
        activeMediaKind: 'video',
        activeMediaFps: item.fps || 20,
        activeMediaDuration: item.durationSec || null,
        activeMediaFrames: item.frameCount || null,
        activeMediaUpdatedAt: item.updatedAt || Date.now(),
        media: item.name,
        customImageUrl: null
      });
      return;
    }
    const url = URL.createObjectURL(item.blob);
    setActiveObjectUrl(url);
    commit({
      activeMediaId: item.id,
      activeMediaKind: 'image',
      activeMediaFps: null,
      activeMediaDuration: null,
      activeMediaFrames: null,
      activeMediaUpdatedAt: item.updatedAt || Date.now(),
      media: item.name,
      customImageUrl: url
    });
  }

  function clearPlaylistMetaFields() {
    commit({
      activePlaylistId: null,
      activePlaylistName: null,
      activePlaylistIndex: 0,
      activePlaylistTotal: 0,
      nextMediaName: null
    });
  }

  async function resolveValidPlaylistItems(pl) {
    if (!pl || !window.HoloCubeMediaStore) return [];
    const allMedia = await window.HoloCubeMediaStore.list();
    const map = new Map(allMedia.map((m) => [m.id, m]));
    return (pl.items || [])
      .map((entry) => ({ entry, media: map.get(entry.mediaId) }))
      .filter((pair) => Boolean(pair.media && pair.media.blob));
  }

  async function applyPlaylistAt(pl, index) {
    const validPairs = await resolveValidPlaylistItems(pl);
    if (!validPairs.length) {
      clearPlaylistMetaFields();
      setActiveObjectUrl(null);
      commit({
        activeMediaId: null,
        activeMediaKind: 'default',
        activeMediaFps: null,
        activeMediaDuration: null,
        activeMediaFrames: null,
        activeMediaUpdatedAt: null,
        media: 'orbital-bloom.mjpeg',
        customImageUrl: null
      });
      await window.HoloCubeMediaStore.setMeta('activePlaylistId', null);
      await window.HoloCubeMediaStore.setMeta('activeMediaId', null);
      return null;
    }
    const safeIdx = ((index % validPairs.length) + validPairs.length) % validPairs.length;
    const current = validPairs[safeIdx];
    const nextIdx = (safeIdx + 1) % validPairs.length;
    const nextName = validPairs.length > 1 || pl.loop ? validPairs[nextIdx].media.name : null;

    applyActiveRecord(current.media);
    commit({
      activePlaylistId: pl.id,
      activePlaylistName: pl.name,
      activePlaylistIndex: safeIdx,
      activePlaylistTotal: validPairs.length,
      activePlaylistLoop: pl.loop !== false,
      activePlaylistShuffle: Boolean(pl.shuffle),
      activePlaylistImageDurationSec: pl.imageDurationSec || 5,
      nextMediaName: nextName
    });
    await window.HoloCubeMediaStore.setMeta('activePlaylistId', pl.id);
    await window.HoloCubeMediaStore.setMeta('activePlaylistIndex', safeIdx);
    await window.HoloCubeMediaStore.setMeta('activeMediaId', current.media.id);
    return current.media;
  }

  async function hydrateActiveMedia() {
    if (hydrated || !window.HoloCubeMediaStore) return;
    hydrated = true;
    try {
      const savedPlId = await window.HoloCubeMediaStore.getMeta('activePlaylistId');
      if (savedPlId) {
        const pl = await window.HoloCubeMediaStore.getPlaylist(savedPlId);
        if (pl) {
          const savedIdx = Number(await window.HoloCubeMediaStore.getMeta('activePlaylistIndex')) || 0;
          const activated = await applyPlaylistAt(pl, savedIdx);
          if (activated) return;
        }
      }
      const savedId = await window.HoloCubeMediaStore.getMeta('activeMediaId');
      if (!savedId) return;
      const item = await window.HoloCubeMediaStore.get(savedId);
      if (item && item.blob) {
        applyActiveRecord(item);
      } else {
        await window.HoloCubeMediaStore.setMeta('activeMediaId', null);
      }
    } catch (_) {
      // Keep default simulation preview if IndexedDB is unavailable.
    }
  }

  const api = {
    async getInfo() {
      return { ...clone(deviceInfo), simulation: true };
    },
    async getStatus() {
      await hydrateActiveMedia();
      return snapshot();
    },
    async getStorage() {
      let usedBytes = 0;
      let itemCount = 0;
      if (window.HoloCubeMediaStore) {
        try {
          const items = await window.HoloCubeMediaStore.list();
          itemCount = items.length;
          usedBytes = items.reduce((sum, item) => sum + (Number(item.sizeBytes) || 0) + (item.thumbnailBlob?.size || 0), 0);
        } catch (_) {}
      }
      return {
        used: state.storageUsed,
        usedBytes,
        itemCount,
        capacity: state.mediaCapacity,
        capacityBytes: null,
        freeBytes: null,
        maxUploadBytes: null,
        safeUploadBudgetBytes: null,
        simulation: true
      };
    },
    async setBrightness(value) {
      commit({ brightness: Math.max(0, Math.min(100, Number(value))) });
      return snapshot();
    },
    async setFps(value) {
      const { min, max, presets } = state.supportedFpsRange;
      const targetFps = Number(value);
      if (!Number.isInteger(targetFps) || targetFps < min || targetFps > max) {
        throw Object.assign(new Error('FPS không hợp lệ.'), { code: 'INVALID_REQUEST', status: 400 });
      }
      const preset = Object.keys(presets).find(name => presets[name] === targetFps);
      commit({ targetFps, performanceMode: preset || 'custom' });
      return snapshot();
    },
    async setPerformanceMode(mode) {
      const presets = state.supportedFpsRange.presets;
      if (!Object.hasOwn(presets, mode)) {
        throw Object.assign(new Error('Chế độ FPS không hợp lệ.'), { code: 'INVALID_REQUEST', status: 400 });
      }
      return this.setFps(presets[mode]);
    },
    async setLcdTest(pattern) {
      const allowed = ['red', 'green', 'blue', 'white', 'black', 'pixel', 'grid', 'center'];
      commit({ lcdTestPattern: allowed.includes(pattern) ? pattern : null });
      return snapshot();
    },
    async resetDisplaySettings() {
      commit({
        displayOn: true,
        brightness: 82,
        performanceMode: 'balanced',
        targetFps: 20,
        lcdTestPattern: null
      });
      return snapshot();
    },
    async play() {
      commit({ playing: true });
      return snapshot();
    },
    async pause() {
      commit({ playing: false });
      return snapshot();
    },
    async setDisplay(enabled) {
      commit({ displayOn: Boolean(enabled) });
      return snapshot();
    },
    async setAquarium(enabled) {
      const active = state.activeMediaKind === 'aquarium';
      if (enabled && !active) {
        // Like the firmware, keep the selection underneath and report only the aquarium.
        aquariumUnderlay = {};
        for (const key of AquariumFields) aquariumUnderlay[key] = state[key];
        commit({
          media: 'Live Aquarium', activeMediaKind: 'aquarium', activeMediaId: null, customImageUrl: null,
          activeMediaFps: null, activeMediaDuration: null, activeMediaFrames: null, activeMediaUpdatedAt: null,
          activePlaylistId: null, activePlaylistName: null, activePlaylistIndex: 0, activePlaylistTotal: 0,
          playing: true
        });
      } else if (!enabled && active) {
        commit({ activeMediaKind: 'default', media: 'orbital-bloom.mjpeg', ...aquariumUnderlay, playing: true });
        aquariumUnderlay = null;
      }
      return snapshot();
    },
    async clearMediaPreview() {
      setActiveObjectUrl(null);
      clearPlaylistMetaFields();
      if (window.HoloCubeMediaStore) {
        try {
          await window.HoloCubeMediaStore.setMeta('activeMediaId', null);
          await window.HoloCubeMediaStore.setMeta('activePlaylistId', null);
        } catch (_) {}
      }
      commit({
        activeMediaId: null,
        activeMediaKind: 'default',
        activeMediaFps: null,
        activeMediaDuration: null,
        activeMediaFrames: null,
        activeMediaUpdatedAt: null,
        media: 'orbital-bloom.mjpeg',
        customImageUrl: null
      });
      return snapshot();
    },
    async listMedia() {
      if (!window.HoloCubeMediaStore) return [];
      const items = await window.HoloCubeMediaStore.list();
      return items.map(mediaSummary);
    },
    async getMediaItem(id) {
      if (!window.HoloCubeMediaStore) return null;
      return mediaSummary(await window.HoloCubeMediaStore.get(id));
    },
    async importMedia(payload) {
      if (!window.HoloCubeMediaStore) throw new Error('Media store unavailable.');
      const record = await window.HoloCubeMediaStore.add(payload);
      return mediaSummary(record);
    },
    async renameMedia(id, newName) {
      if (!window.HoloCubeMediaStore) throw new Error('Media store unavailable.');
      const updated = await window.HoloCubeMediaStore.rename(id, newName);
      if (state.activeMediaId === id) {
        commit({ media: updated.name });
      }
      return mediaSummary(updated);
    },
    async updateMedia(id, payload) {
      if (!window.HoloCubeMediaStore) throw new Error('Media store unavailable.');
      const updated = await window.HoloCubeMediaStore.update(id, payload);
      if (state.activeMediaId === id && updated.blob) {
        applyActiveRecord(updated);
      }
      return mediaSummary(updated);
    },
    async deleteMedia(id) {
      if (!window.HoloCubeMediaStore) throw new Error('Media store unavailable.');
      await window.HoloCubeMediaStore.remove(id);
      if (state.activePlaylistId) {
        const pl = await window.HoloCubeMediaStore.getPlaylist(state.activePlaylistId);
        if (pl) {
          await applyPlaylistAt(pl, state.activePlaylistIndex);
          return snapshot();
        }
      }
      if (state.activeMediaId === id) {
        setActiveObjectUrl(null);
        commit({
          activeMediaId: null,
          activeMediaKind: 'default',
          activeMediaFps: null,
          activeMediaDuration: null,
          activeMediaFrames: null,
          activeMediaUpdatedAt: null,
          media: 'orbital-bloom.mjpeg',
          customImageUrl: null
        });
      }
      return snapshot();
    },
    async selectMedia(id) {
      if (!window.HoloCubeMediaStore) throw new Error('Media store unavailable.');
      const item = await window.HoloCubeMediaStore.get(id);
      if (!item || !item.blob) throw new Error('Không tìm thấy nội dung trong thư viện.');
      clearPlaylistMetaFields();
      await window.HoloCubeMediaStore.setMeta('activePlaylistId', null);
      applyActiveRecord(item);
      await window.HoloCubeMediaStore.setMeta('activeMediaId', item.id);
      return snapshot();
    },
    async listPlaylists() {
      if (!window.HoloCubeMediaStore) return [];
      return window.HoloCubeMediaStore.listPlaylists();
    },
    async createPlaylist({ name, imageDurationSec }) {
      if (!window.HoloCubeMediaStore) throw new Error('Media store unavailable.');
      return window.HoloCubeMediaStore.savePlaylist({ name, imageDurationSec, items: [] });
    },
    async updatePlaylist(id, patch) {
      if (!window.HoloCubeMediaStore) throw new Error('Media store unavailable.');
      const existing = await window.HoloCubeMediaStore.getPlaylist(id);
      if (!existing) throw new Error('Không tìm thấy playlist.');
      const saved = await window.HoloCubeMediaStore.savePlaylist({ ...existing, ...patch, id });
      if (state.activePlaylistId === id) {
        await applyPlaylistAt(saved, state.activePlaylistIndex);
      }
      return saved;
    },
    async deletePlaylist(id) {
      if (!window.HoloCubeMediaStore) throw new Error('Media store unavailable.');
      await window.HoloCubeMediaStore.deletePlaylist(id);
      if (state.activePlaylistId === id) {
        clearPlaylistMetaFields();
        await this.clearMediaPreview();
      }
      return snapshot();
    },
    async startPlaylist(id, startIndex = 0) {
      if (!window.HoloCubeMediaStore) throw new Error('Media store unavailable.');
      const pl = await window.HoloCubeMediaStore.getPlaylist(id);
      if (!pl) throw new Error('Không tìm thấy playlist.');
      const media = await applyPlaylistAt(pl, startIndex);
      if (!media) throw new Error('Playlist chưa có nội dung hợp lệ để phát.');
      commit({ playing: true });
      return snapshot();
    },
    async stopPlaylist() {
      clearPlaylistMetaFields();
      if (window.HoloCubeMediaStore) {
        await window.HoloCubeMediaStore.setMeta('activePlaylistId', null);
      }
      return snapshot();
    },
    async nextPlaylistItem() {
      if (!state.activePlaylistId || !window.HoloCubeMediaStore) return snapshot();
      const pl = await window.HoloCubeMediaStore.getPlaylist(state.activePlaylistId);
      const validPairs = await resolveValidPlaylistItems(pl);
      if (!pl || !validPairs.length) return this.stopPlaylist();

      let nextIdx;
      if (pl.shuffle && validPairs.length > 1) {
        do {
          nextIdx = Math.floor(Math.random() * validPairs.length);
        } while (nextIdx === state.activePlaylistIndex);
      } else {
        if (!pl.loop && state.activePlaylistIndex >= validPairs.length - 1) {
          commit({ playing: false });
          return snapshot();
        }
        nextIdx = (state.activePlaylistIndex + 1) % validPairs.length;
      }
      await applyPlaylistAt(pl, nextIdx);
      return snapshot();
    },
    async prevPlaylistItem() {
      if (!state.activePlaylistId || !window.HoloCubeMediaStore) return snapshot();
      const pl = await window.HoloCubeMediaStore.getPlaylist(state.activePlaylistId);
      const validPairs = await resolveValidPlaylistItems(pl);
      if (!pl || !validPairs.length) return this.stopPlaylist();
      const prevIdx = (state.activePlaylistIndex - 1 + validPairs.length) % validPairs.length;
      await applyPlaylistAt(pl, prevIdx);
      return snapshot();
    },
    async getNetworkState() {
      return networkSnapshot();
    },
    async setNetworkScenario(scenario) {
      networkSim.scenario = scenario || 'auto';
      clearIdleSimulationTimer();
      if (networkSim.scenario === 'idle_timeout') {
        networkSim.apActive = true;
        networkSim.apClients = 0;
        networkSim.idleDeadline = performance.now() + AP_IDLE_MS;
        networkSim.notice = 'Đang mô phỏng không có client: đếm ngược 30 giây trước khi tắt AP về Offline.';
        syncApDeviceState('CONFIG', 'AP_WAITING_CLIENT', 'AP_READY');
        networkSim.idleTimerId = setTimeout(() => {
          clearIdleSimulationTimer();
          networkSim.apActive = false;
          networkSim.notice = 'AP đã tắt sau 30 giây không có kết nối (Offline + Display). Mô phỏng khởi động lại để bật AP.';
          syncApDeviceState('DISPLAY', 'OFFLINE', 'AP_IDLE_TIMEOUT');
        }, AP_IDLE_MS);
      } else {
        networkSim.apActive = true;
        networkSim.apClients = 1;
        if (networkSim.scenario === 'ap_start_fail') {
          networkSim.notice = 'Kịch bản mô phỏng: Khởi động lại AP mới sẽ thất bại để kiểm tra rollback.';
        } else if (networkSim.scenario === 'save_fail') {
          networkSim.notice = 'Kịch bản mô phỏng: Ghi NVS thất bại, giữ nguyên cấu hình AP cũ.';
        } else {
          networkSim.notice = '';
        }
        syncApDeviceState('CONFIG', 'AP_ACTIVE', 'AP_CLIENT_PRESENT');
      }
      return networkSnapshot();
    },
    async updateApConfig(payload) {
      if (networkSim.pending) throw new Error('AP đang áp dụng thay đổi, vui lòng chờ.');
      const fields = Object.keys(payload || {});
      if (!fields.length || fields.some(key => !['ssid', 'password', 'ip'].includes(key))) {
        throw new Error('Cấu hình Wi-Fi không hợp lệ.');
      }
      const { ssid, password, ip } = payload;
      const old = networkSim.persisted;
      const nextSsid = ssid === undefined ? old.ssid : ssid;
      if (typeof nextSsid !== 'string' || !nextSsid || new TextEncoder().encode(nextSsid).length > 32 ||
          /[\x00-\x1f]/.test(nextSsid)) {
        throw new Error('Tên Wi-Fi phải dài 1–32 byte.');
      }
      const nextPassword = password === undefined ? old.password : password;
      const passwordBytes = typeof nextPassword === 'string' ? new TextEncoder().encode(nextPassword).length : -1;
      if (passwordBytes !== 0 && (passwordBytes < 8 || passwordBytes > 63 || /[\x00-\x1f]/.test(nextPassword))) {
        throw new Error('Mật khẩu Wi-Fi phải dài 8–63 byte.');
      }
      const nextIp = ip === undefined ? old.ip : parseApIp(ip);
      if (!nextIp) throw new Error('Dùng 192.168.X.Y với X từ 0–255 và Y từ 1–254.');
      if (nextSsid === old.ssid && nextPassword === old.password && nextIp === old.ip) return networkSnapshot();
      if (!networkSim.apActive) throw new Error('Bật Wi-Fi trước khi thay đổi cấu hình.');

      networkSim.pending = { ssid: nextSsid, password: nextPassword, ip: nextIp };
      networkSim.notice = '';
      commit({ apPendingRestart: true });
      clearRestartSimulationTimer();
      networkSim.restartTimerId = setTimeout(() => {
        networkSim.restartTimerId = 0;
        const candidate = networkSim.pending;
        networkSim.pending = null;
        if (networkSim.scenario === 'ap_start_fail' || networkSim.scenario === 'save_fail') {
          networkSim.notice = 'Không áp dụng được thay đổi. Đã khôi phục Wi-Fi cũ.';
          syncApDeviceState('CONFIG', 'AP_ACTIVE', 'AP_ROLLBACK');
          return;
        }
        networkSim.persisted = candidate;
        networkSim.apActive = true;
        networkSim.notice = 'Đã áp dụng và lưu địa chỉ ' + candidate.ip + '.';
        syncApDeviceState('CONFIG', 'AP_ACTIVE', 'AP_SETTINGS_CHANGED');
      }, 320);
      return networkSnapshot();
    },
    async resetApDefaultIp() {
      return this.updateApConfig({ ip: SIM_DEFAULT_AP.ip });
    },
    async simulateReboot() {
      clearRestartSimulationTimer();
      clearIdleSimulationTimer();
      networkSim.pending = null;
      networkSim.apActive = true;
      networkSim.apClients = 1;
      networkSim.notice = '';
      syncApDeviceState('CONFIG', 'AP_ACTIVE', 'AP_CLIENT_PRESENT');
      return networkSnapshot();
    }
  };

  window.HoloCubeAPI = Object.freeze(api);
})();
