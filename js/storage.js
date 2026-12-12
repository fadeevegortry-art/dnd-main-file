/* storage.js — IndexedDB storage with localStorage/memory fallback */
"use strict";

const DB = (() => {
  const STORES = ['characters', 'items', 'meta'];
  const LS_PREFIX = 'dndc:';
  let db = null;       // IDBDatabase when available
  let mode = 'mem';    // 'idb' | 'ls' | 'mem'
  const mem = {};      // { store: Map }

  function memStore(s) { if (!mem[s]) mem[s] = new Map(); return mem[s]; }

  function openIDB() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('no idb'));
      let rq;
      try { rq = indexedDB.open('dnd-companion', 1); } catch (e) { return reject(e); }
      const timer = setTimeout(() => reject(new Error('idb open timeout')), 3500);
      rq.onupgradeneeded = () => {
        const d = rq.result;
        STORES.forEach(s => {
          if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' });
        });
      };
      rq.onsuccess = () => { clearTimeout(timer); resolve(rq.result); };
      rq.onerror = () => { clearTimeout(timer); reject(rq.error); };
      rq.onblocked = () => { clearTimeout(timer); reject(new Error('idb blocked')); };
    });
  }

  async function init() {
    try {
      db = await openIDB();
      mode = 'idb';
    } catch (e) {
      try {
        window.localStorage.setItem('dndc:probe', '1');
        window.localStorage.removeItem('dndc:probe');
        mode = 'ls';
      } catch (e2) { mode = 'mem'; }
    }
    return mode;
  }

  function idbReq(req) {
    return new Promise((res, rej) => {
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
  }

  function lsLoad(s) {
    try {
      const raw = localStorage.getItem(LS_PREFIX + s);
      return raw ? new Map(JSON.parse(raw)) : new Map();
    } catch (e) { return new Map(); }
  }
  function lsSave(s, map) {
    try { localStorage.setItem(LS_PREFIX + s, JSON.stringify([...map.entries()])); } catch (e) { /* quota */ }
  }

  async function all(store) {
    if (mode === 'idb') {
      const tx = db.transaction(store, 'readonly');
      return await idbReq(tx.objectStore(store).getAll());
    }
    if (mode === 'ls') return [...lsLoad(store).values()];
    return [...memStore(store).values()];
  }

  async function get(store, id) {
    if (mode === 'idb') {
      const tx = db.transaction(store, 'readonly');
      return await idbReq(tx.objectStore(store).get(id));
    }
    if (mode === 'ls') return lsLoad(store).get(id);
    return memStore(store).get(id);
  }

  async function put(store, obj) {
    if (!obj.id) obj.id = Util.uid();
    if (mode === 'idb') {
      const tx = db.transaction(store, 'readwrite');
      await idbReq(tx.objectStore(store).put(obj));
    } else if (mode === 'ls') {
      const m = lsLoad(store); m.set(obj.id, obj); lsSave(store, m);
    } else {
      memStore(store).set(obj.id, obj);
    }
    return obj;
  }

  async function putMany(store, arr) {
    for (const o of arr) await put(store, o);
  }

  async function del(store, id) {
    if (mode === 'idb') {
      const tx = db.transaction(store, 'readwrite');
      await idbReq(tx.objectStore(store).delete(id));
    } else if (mode === 'ls') {
      const m = lsLoad(store); m.delete(id); lsSave(store, m);
    } else {
      memStore(store).delete(id);
    }
  }

  async function clearStore(store) {
    if (mode === 'idb') {
      const tx = db.transaction(store, 'readwrite');
      await idbReq(tx.objectStore(store).clear());
    } else if (mode === 'ls') {
      lsSave(store, new Map());
    } else {
      memStore(store).clear();
    }
  }

  async function clearAll() {
    for (const s of STORES) await clearStore(s);
  }

  /* ---- meta (settings & sync state), stored in the 'meta' store ---- */
  async function meta(key) {
    const row = await get('meta', key);
    return row ? row.value : undefined;
  }
  async function setMeta(key, value) {
    await put('meta', { id: key, value });
  }

  return { init, all, get, put, putMany, del, clearStore, clearAll, meta, setMeta, STORES, get mode() { return mode; } };
})();

/* -------- default settings -------- */
const DEFAULT_SETTINGS = {
  lang: null,          // auto-detect on first run
  serverUrl: '',
  token: '',
  username: '',
  sound: true,
  invLimitDefault: 20
};

async function getSettings() {
  const s = await DB.meta('settings');
  return Object.assign({}, DEFAULT_SETTINGS, s || {});
}

async function saveSettings(patch) {
  const cur = await getSettings();
  const next = Object.assign({}, cur, patch);
  await DB.setMeta('settings', next);
  return next;
}
