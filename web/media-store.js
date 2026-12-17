(function () {
  const DB_NAME = 'holocube_web_os';
  const DB_VERSION = 2;
  const MEDIA_STORE = 'media_items';
  const META_STORE = 'meta';
  const PLAYLIST_STORE = 'playlists';

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error('IndexedDB is not supported in this browser.'));
        return;
      }
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(MEDIA_STORE)) {
          const store = db.createObjectStore(MEDIA_STORE, { keyPath: 'id' });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(META_STORE)) {
          db.createObjectStore(META_STORE, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(PLAYLIST_STORE)) {
          const pStore = db.createObjectStore(PLAYLIST_STORE, { keyPath: 'id' });
          pStore.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB.'));
    });
  }

  function runTx(storeName, mode, operation) {
    return openDb().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let reqResult;
      try {
        const req = operation(store);
        if (req && typeof req === 'object' && 'onsuccess' in req) {
          req.onsuccess = () => { reqResult = req.result; };
        }
      } catch (err) {
        db.close();
        reject(err);
        return;
      }
      tx.oncomplete = () => { db.close(); resolve(reqResult); };
      tx.onerror = () => {
        db.close();
        const err = tx.error;
        if (err && err.name === 'QuotaExceededError') {
          reject(new Error('Bộ nhớ trình duyệt (IndexedDB) đã đầy, không thể lưu thêm media.'));
        } else {
          reject(err || new Error('IndexedDB transaction failed.'));
        }
      };
      tx.onabort = () => {
        db.close();
        const err = tx.error;
        if (err && err.name === 'QuotaExceededError') {
          reject(new Error('Bộ nhớ trình duyệt (IndexedDB) đã đầy, không thể lưu thêm media.'));
        } else {
          reject(err || new Error('IndexedDB transaction aborted.'));
        }
      };
    }));
  }

  function makeId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return `media-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  }

  const storeApi = {
    async list() {
      const items = await runTx(MEDIA_STORE, 'readonly', (store) => store.getAll());
      return (items || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    },
    async get(id) {
      if (!id) return null;
      return (await runTx(MEDIA_STORE, 'readonly', (store) => store.get(id))) || null;
    },
    async add({ name, kind, mimeType, width, height, fps, durationSec, frameCount, thumbnailBlob, blob }) {
      const now = Date.now();
      const record = {
        id: makeId(),
        name: String(name || 'untitled.png').trim() || 'untitled.png',
        kind: kind === 'video' ? 'video' : 'image',
        mimeType: mimeType || blob?.type || 'image/png',
        width: Number(width) || 0,
        height: Number(height) || 0,
        fps: fps ? Number(fps) : null,
        durationSec: durationSec ? Number(durationSec) : null,
        frameCount: frameCount ? Number(frameCount) : null,
        thumbnailBlob: thumbnailBlob || null,
        sizeBytes: Number(blob?.size) || 0,
        createdAt: now,
        updatedAt: now,
        blob
      };
      await runTx(MEDIA_STORE, 'readwrite', (store) => store.put(record));
      return record;
    },
    async rename(id, newName) {
      const cleanName = String(newName || '').trim();
      if (!cleanName) throw new Error('Tên tệp không được để trống.');
      const existing = await this.get(id);
      if (!existing) throw new Error('Không tìm thấy mục media.');
      const updated = { ...existing, name: cleanName, updatedAt: Date.now() };
      await runTx(MEDIA_STORE, 'readwrite', (store) => store.put(updated));
      return updated;
    },
    async update(id, { name, kind, mimeType, width, height, fps, durationSec, frameCount, thumbnailBlob, blob }) {
      const existing = await this.get(id);
      if (!existing) throw Object.assign(new Error('Không tìm thấy mục media.'), { code: 'NOT_FOUND' });
      const updated = {
        ...existing,
        name: name ? String(name).trim() || existing.name : existing.name,
        kind: kind ? (kind === 'video' ? 'video' : 'image') : (existing.kind || 'image'),
        mimeType: mimeType || blob?.type || existing.mimeType,
        width: Number(width) || existing.width,
        height: Number(height) || existing.height,
        fps: fps !== undefined ? (fps ? Number(fps) : null) : (existing.fps ?? null),
        durationSec: durationSec !== undefined ? (durationSec ? Number(durationSec) : null) : (existing.durationSec ?? null),
        frameCount: frameCount !== undefined ? (frameCount ? Number(frameCount) : null) : (existing.frameCount ?? null),
        thumbnailBlob: thumbnailBlob !== undefined ? thumbnailBlob : (existing.thumbnailBlob || null),
        sizeBytes: blob ? Number(blob.size) || 0 : existing.sizeBytes,
        updatedAt: Date.now(),
        blob: blob || existing.blob
      };
      await runTx(MEDIA_STORE, 'readwrite', (store) => store.put(updated));
      return updated;
    },
    async remove(id) {
      await runTx(MEDIA_STORE, 'readwrite', (store) => store.delete(id));
      const activeId = await this.getMeta('activeMediaId');
      if (activeId === id) {
        await this.setMeta('activeMediaId', null);
      }
      const playlists = await this.listPlaylists();
      for (const pl of playlists) {
        const nextItems = (pl.items || []).filter((entry) => entry.mediaId !== id);
        if (nextItems.length !== (pl.items || []).length) {
          await this.savePlaylist({ ...pl, items: nextItems, updatedAt: Date.now() });
        }
      }
    },
    async listPlaylists() {
      const items = await runTx(PLAYLIST_STORE, 'readonly', (store) => store.getAll());
      return (items || []).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    },
    async getPlaylist(id) {
      if (!id) return null;
      return (await runTx(PLAYLIST_STORE, 'readonly', (store) => store.get(id))) || null;
    },
    async savePlaylist(record) {
      const imageDurationSec = record.imageDurationSec ?? 5;
      if (!Number.isInteger(imageDurationSec) || imageDurationSec < 1 || imageDurationSec > 300) {
        throw Object.assign(new Error('Thời lượng ảnh không hợp lệ.'), { code: 'INVALID_REQUEST', status: 400 });
      }
      const now = Date.now();
      const next = {
        id: record.id || makeId(),
        name: String(record.name || 'Playlist mới').trim() || 'Playlist mới',
        imageDurationSec,
        loop: record.loop !== false,
        shuffle: Boolean(record.shuffle),
        items: Array.isArray(record.items)
          ? record.items.map((e) => ({ entryId: e.entryId || makeId(), mediaId: e.mediaId }))
          : [],
        createdAt: record.createdAt || now,
        updatedAt: now
      };
      await runTx(PLAYLIST_STORE, 'readwrite', (store) => store.put(next));
      return next;
    },
    async deletePlaylist(id) {
      await runTx(PLAYLIST_STORE, 'readwrite', (store) => store.delete(id));
      const activePl = await this.getMeta('activePlaylistId');
      if (activePl === id) {
        await this.setMeta('activePlaylistId', null);
      }
    },
    async getMeta(key) {
      const row = await runTx(META_STORE, 'readonly', (store) => store.get(key));
      return row ? row.value : null;
    },
    async setMeta(key, value) {
      await runTx(META_STORE, 'readwrite', (store) => store.put({ key, value }));
      return value;
    }
  };

  window.HoloCubeMediaStore = Object.freeze(storeApi);
})();
