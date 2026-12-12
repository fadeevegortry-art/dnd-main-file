/* sync.js — client for the sync server: accounts, LWW entity sync, co-op sessions */
"use strict";

const Sync = (() => {

  let settings = { serverUrl: '', token: '', username: '' };
  let timer = null;
  let inFlight = false;
  let activeSession = null;   // session code currently open / followed

  /* ---------- config ---------- */
  async function refresh() {
    settings = await getSettings();
    if (settings.serverUrl && settings.token) startAuto(); else stopAuto();
  }
  function enabled() { return !!(settings.serverUrl && settings.token); }
  function baseUrl() { return String(settings.serverUrl || '').replace(/\/+$/, ''); }
  function username() { return settings.username || ''; }

  async function api(path, opts) {
    opts = opts || {};
    const url = baseUrl() + path;
    const headers = { 'Content-Type': 'application/json' };
    if (opts.auth !== false && settings.token) headers['Authorization'] = 'Bearer ' + settings.token;
    let res;
    try {
      res = await fetch(url, {
        method: opts.method || 'GET',
        headers,
        body: opts.body != null ? JSON.stringify(opts.body) : undefined
      });
    } catch (e) {
      const err = new Error('network');
      err.isNetwork = true;
      throw err;
    }
    if (!res.ok) {
      let msg = 'HTTP ' + res.status;
      try { const j = await res.json(); if (j && j.error) msg = j.error; } catch (e) { /* */ }
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  /* ---------- account ---------- */
  async function ping() {
    try { await api('/api/ping', { auth: false }); return true; }
    catch (e) { return false; }
  }

  async function register(user, pass) {
    const r = await api('/api/register', { method: 'POST', auth: false, body: { username: user, password: pass } });
    await saveSettings({ token: r.token, username: r.username });
    await refresh();
    return r;
  }

  async function login(user, pass) {
    const r = await api('/api/login', { method: 'POST', auth: false, body: { username: user, password: pass } });
    await saveSettings({ token: r.token, username: r.username });
    await refresh();
    return r;
  }

  async function logout() {
    await saveSettings({ token: '', username: '' });
    settings.token = ''; settings.username = '';
    stopAuto();
  }

  /* ---------- dirty flags ---------- */
  async function markDirty(scope) {          // scope: 'user' or session code
    const d = (await DB.meta('dirtyFlags')) || {};
    d[scope] = true;
    await DB.setMeta('dirtyFlags', d);
    scheduleSoon();
  }

  async function clearDirty(scope) {
    const d = (await DB.meta('dirtyFlags')) || {};
    delete d[scope];
    await DB.setMeta('dirtyFlags', d);
  }

  /* ---------- entity helpers ---------- */
  const scopeOf = e => e && e.sessionId ? e.sessionId : 'user';
  const inScope = (arr, scope) => arr.filter(e => scope === 'user' ? !e.sessionId : e.sessionId === scope);

  async function mergeEntities(storeName, incoming) {
    let changed = false;
    for (const e of (incoming || [])) {
      if (!e || !e.id) continue;
      const local = await DB.get(storeName, e.id);
      if (!local || (e.updatedAt || 0) > (local.updatedAt || 0)) {
        const clean = Object.assign({}, e); delete clean._d;
        await DB.put(storeName, clean);
        changed = true;
      }
    }
    return changed;
  }

  /* push everything marked dirty in scope; clear flags after success */
  async function pushAndPull(scope, path) {
    const st = ((await DB.meta('syncState')) || {});
    const stScope = st[scope] || { lastSync: 0 };

    const chars = inScope(await DB.all('characters'), scope);
    const items = inScope(await DB.all('items'), scope);
    const dirtyChars = chars.filter(e => e._d);
    const dirtyItems = items.filter(e => e._d);

    const body = {
      lastSync: stScope.lastSync || 0,
      characters: dirtyChars.map(cloneClean),
      items: dirtyItems.map(cloneClean)
    };
    if (scope !== 'user') body.code = scope;

    const r = await api(path, { method: 'POST', body });

    // clear dirty only for entities that did not change while in flight
    for (const e of dirtyChars) {
      const now = await DB.get('characters', e.id);
      if (now && now.updatedAt === e.updatedAt) { now._d = false; await DB.put('characters', now); }
    }
    for (const e of dirtyItems) {
      const now = await DB.get('items', e.id);
      if (now && now.updatedAt === e.updatedAt) { now._d = false; await DB.put('items', now); }
    }

    const changedChars = await mergeEntities('characters', r.characters);
    const changedItems = await mergeEntities('items', r.items);

    stScope.lastSync = r.serverTime || 0;
    st[scope] = stScope;
    await DB.setMeta('syncState', st);
    await clearDirty(scope);

    return { changed: changedChars || changedItems };
  }

  function cloneClean(e) {
    const c = Object.assign({}, e);
    delete c._d;
    return c;
  }

  /* ---------- user scope ---------- */
  async function syncUser() {
    if (!enabled() || inFlight) return { changed: false };
    inFlight = true;
    try {
      const r = await pushAndPull('user', '/api/sync');
      setStatus('ok');
      if (r.changed) document.dispatchEvent(new CustomEvent('sync-changed'));
      return r;
    } catch (e) {
      setStatus(e.isNetwork ? 'off' : 'err');
      throw e;
    } finally { inFlight = false; }
  }

  /* ---------- sessions ---------- */
  async function createSession(name) {
    const r = await api('/api/sessions', { method: 'POST', body: { name } });
    return r; // { code, name }
  }

  async function joinSession(code) {
    const r = await api('/api/sessions/join', { method: 'POST', body: { code } });
    return r;
  }

  async function leaveSession(code) {
    await api('/api/sessions/leave', { method: 'POST', body: { code } });
  }

  async function deleteSession(code) {
    await api('/api/sessions/delete', { method: 'POST', body: { code } });
  }

  async function listSessions() {
    return await api('/api/sessions'); // [{code,name,owner,members,created}]
  }

  async function getSessionInfo(code) {
    return await api('/api/session/' + encodeURIComponent(code)); // {code,name,owner,members:[{name,lastSeen}]}
  }

  async function syncSession(code) {
    if (!enabled() || !code || inFlight) return { changed: false };
    inFlight = true;
    try {
      const r = await pushAndPull(code, '/api/session/sync');
      setStatus('ok');
      if (r.changed) document.dispatchEvent(new CustomEvent('sync-changed', { detail: { code } }));
      return r;
    } catch (e) {
      setStatus(e.isNetwork ? 'off' : 'err');
      throw e;
    } finally { inFlight = false; }
  }

  function setActiveSession(code) { activeSession = code || null; }

  /* ---------- auto loop ---------- */
  function startAuto() {
    stopAuto();
    timer = setInterval(tick, 20000);
  }
  function stopAuto() { if (timer) { clearInterval(timer); timer = null; } }

  let soonTimer = null;
  function scheduleSoon() {
    if (soonTimer) clearTimeout(soonTimer);
    soonTimer = setTimeout(async () => {
      soonTimer = null;
      if (!enabled()) return;
      try { await syncUser(); if (activeSession) await syncSession(activeSession); } catch (e) { /* */ }
    }, 2500);
  }

  async function tick() {
    if (!enabled() || inFlight || !navigator.onLine) return;
    try {
      await syncUser();
      if (activeSession) await syncSession(activeSession);
    } catch (e) { /* status already set */ }
  }

  function setStatus(state) {
    document.dispatchEvent(new CustomEvent('sync-status', { detail: { state } }));
  }

  return {
    refresh, enabled, api, ping,
    register, login, logout,
    markDirty, syncUser, syncSession,
    createSession, joinSession, leaveSession, deleteSession, listSessions, getSessionInfo,
    setActiveSession,
    startAuto, stopAuto, scheduleSoon
  };
})();
