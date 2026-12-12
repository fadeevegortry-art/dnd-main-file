/* session.js — co-op sessions (online) + serverless hero transfer (code/file) */
"use strict";

const Session = (() => {

  const CODE_PREFIX = 'DNDC1.';
  let sessionPollTimer = null;
  let sessionsCache = [];

  /* ---------- helpers ---------- */
  function normalizeChar(raw) {
    const c = raw || {};
    const ab = c.abilities || {};
    return {
      id: c.id || Util.uid(),
      name: String(c.name || '').slice(0, 60),
      race: String(c.race || '').slice(0, 40),
      cls: String(c.cls || '').slice(0, 40),
      level: Util.clamp(parseInt(c.level, 10) || 1, 1, 30),
      portrait: typeof c.portrait === 'string' ? c.portrait : '',
      abilities: {
        str: Util.clamp(parseInt(ab.str, 10) || 10, 1, 30),
        dex: Util.clamp(parseInt(ab.dex, 10) || 10, 1, 30),
        con: Util.clamp(parseInt(ab.con, 10) || 10, 1, 30),
        int: Util.clamp(parseInt(ab.int, 10) || 10, 1, 30),
        wis: Util.clamp(parseInt(ab.wis, 10) || 10, 1, 30),
        cha: Util.clamp(parseInt(ab.cha, 10) || 10, 1, 30)
      },
      hpMax: Util.clamp(parseInt(c.hpMax, 10) || 10, 1, 999),
      hpCur: Util.clamp(parseInt(c.hpCur, 10) || 0, 0, 999),
      hpTemp: Util.clamp(parseInt(c.hpTemp, 10) || 0, 0, 999),
      ac: Util.clamp(parseInt(c.ac, 10) || 10, 0, 99),
      speed: Util.clamp(parseInt(c.speed, 10) || 30, 0, 199),
      initiative: parseInt(c.initiative, 10) || 0,
      prof: parseInt(c.prof, 10) || 2,
      desc: typeof c.desc === 'string' ? c.desc : '',
      inventory: Array.isArray(c.inventory) ? c.inventory.filter(x => typeof x === 'string') : [],
      invLimit: Util.clamp(parseInt(c.invLimit, 10) || 20, 0, 10000),
      sessionId: null,
      updatedAt: Date.now(),
      _d: true
    };
  }

  function exportCode(char) {
    const light = Object.assign({}, char);
    delete light._d;
    return CODE_PREFIX + Util.utf8ToB64(JSON.stringify(light));
  }

  async function importCode(codeStr) {
    let raw = String(codeStr || '').trim();
    if (raw.indexOf(CODE_PREFIX) === 0) {
      raw = raw.slice(CODE_PREFIX.length);
      try { raw = Util.b64ToUtf8(raw.replace(/\s+/g, '')); } catch (e) { return null; }
    }
    let obj = null;
    try { obj = JSON.parse(raw); } catch (e) { return null; }
    if (!obj || typeof obj.name !== 'string' || !obj.name) return null;
    const c = normalizeChar(obj);
    c.id = Util.uid();           // fresh local copy
    await DB.put('characters', c);
    Sync.markDirty('user');
    return c;
  }

  /* ---------- main screen ---------- */

  function stepHtml(n) {
    return '<div class="step"><span class="step-num">' + n + '</span><div>' +
      '<b>' + t('guideStep' + n + 'Title') + '</b>' +
      '<p class="section-note">' + t('guideStep' + n + 'Text') + '</p>' +
      '</div></div>';
  }

  function guideLinksHtml() {
    const nodeUrl = (LANG === 'ru') ? 'https://nodejs.org/ru/download' : 'https://nodejs.org/en/download';
    const repoUrl = 'https://github.com/fadeevegortry-art/dnd-main-file';
    const pagesUrl = 'https://fadeevegortry-art.github.io/dnd-main-file/';
    const L = (url, label) =>
      '<a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="' + url + '">' + Util.esc(label) + ' ↗</a>';
    return '<div class="link-row">' +
      L(nodeUrl, t('linkNode')) +
      L('https://render.com', t('linkRender')) +
      L(repoUrl, t('linkRepo')) +
      L(repoUrl + '#readme', t('linkReadme')) +
      L(pagesUrl, t('linkPages')) +
      '</div>';
  }

  async function render() {
    const body = document.getElementById('session-body');
    const actions = document.getElementById('session-actions');
    actions.innerHTML = '';

    if (App.state.openSessionCode) { renderSessionView(); return; }
    stopSessionPolling();

    const online = Sync.enabled();
    let html = '';

    /* --- beginner guide --- */
    const guideOpen = (await DB.meta('guideOpen')) !== false;
    html += '<div class="panel"><details class="guide" id="ss-guide"' + (guideOpen ? ' open' : '') + '>' +
      '<summary>' + t('guideTitle') + '</summary>' +
      '<div class="guide-body">' +
      '<p class="section-note">' + t('guideIntro') + '</p>' +
      stepHtml(1) + stepHtml(2) + stepHtml(3) + stepHtml(4) +
      '<div class="step"><span class="step-num">★</span><div>' +
      '<b>' + t('guideInternetTitle') + '</b>' +
      '<p class="section-note">' + t('guideInternetText') + '</p></div></div>' +
      '<div class="step"><span class="step-num">↔</span><div>' +
      '<b>' + t('guideNoServerTitle') + '</b>' +
      '<p class="section-note">' + t('guideNoServerText') + '</p></div></div>' +
      guideLinksHtml() +
      '<p class="inv-note">' + t('guidePagesHint') + '</p>' +
      '</div></details></div>';

    /* --- serverless transfer --- */
    html += '<div class="panel"><h3 class="panel-title">' + t('offlineTransfer') + '</h3>' +
      '<p class="section-note">' + t('transferHint') + '</p>' +
      '<div class="row" style="margin-top:.6rem">' +
      '<button class="btn" id="tr-send">' + t('transferChar') + '</button>' +
      '<button class="btn" id="tr-receive">' + t('acceptTitle') + '</button>' +
      '</div></div>';

    /* --- online sessions --- */
    html += '<div class="panel"><h3 class="panel-title">' + t('onlineSection') + '</h3>';
    if (!online) {
      html += '<p class="section-note">' + t('onlineHint') + '</p>' +
        '<div class="form-actions"><button class="btn" id="ss-to-settings">' + t('settingsTitle') + '</button></div>';
    } else {
      html += '<p class="sync-status"><span class="sync-dot" id="ss-dot"></span><span id="ss-status-text"></span></p>';
      html += '<div class="grid2" style="margin-top:.4rem">' +
        '<label class="field"><span>' + t('sessionName') + '</span><input id="ss-new-name" type="text" maxlength="40"></label>' +
        '<label class="field"><span>&nbsp;</span><button class="btn btn-gold" id="ss-create" style="width:100%">' + t('createSession') + '</button></label>' +
        '</div>' +
        '<div class="grid2">' +
        '<label class="field"><span>' + t('enterCode') + '</span><input id="ss-join-code" type="text" maxlength="8" style="text-transform:uppercase;letter-spacing:.2em;font-family:var(--font-display)"></label>' +
        '<label class="field"><span>&nbsp;</span><button class="btn" id="ss-join" style="width:100%">' + t('joinSession') + '</button></label>' +
        '</div>' +
        '<h3 class="panel-title" style="margin-top:1rem">' + t('mySessions') + '</h3>' +
        '<div id="ss-list"></div>';
    }
    html += '</div>';

    body.innerHTML = html;

    const guideDet = document.getElementById('ss-guide');
    if (guideDet) guideDet.addEventListener('toggle', () => { DB.setMeta('guideOpen', guideDet.open); });

    document.getElementById('tr-send').addEventListener('click', pickCharToTransfer);
    document.getElementById('tr-receive').addEventListener('click', receiveModal);

    const toSettings = document.getElementById('ss-to-settings');
    if (toSettings) toSettings.addEventListener('click', () => App.showScreen('settings', true));

    const createBtn = document.getElementById('ss-create');
    if (createBtn) createBtn.addEventListener('click', createSessionFlow);
    const joinBtn = document.getElementById('ss-join');
    if (joinBtn) joinBtn.addEventListener('click', joinFlow);

    if (online) {
      refreshSessionsList();
      updateStatusLine();
    }
  }

  function updateStatusLine(state) {
    const dot = document.getElementById('ss-dot');
    const txt = document.getElementById('ss-status-text');
    if (!dot || !txt) return;
    state = state || App.state.syncStatus || 'ok';
    dot.className = 'sync-dot' + (state === 'ok' ? '' : (state === 'off' ? ' off' : ' err'));
    txt.textContent = t(state === 'ok' ? 'loggedInAs' : 'serverOffline',
      state === 'ok' ? { name: App.state.username || '' } : {});
    if (state === 'ok') txt.textContent = t('loggedInAs', { name: App.state.username || '' });
  }

  /* ---------- online: sessions list ---------- */
  async function refreshSessionsList() {
    const box = document.getElementById('ss-list');
    if (!box) return;
    try {
      sessionsCache = await Sync.listSessions();
    } catch (e) { sessionsCache = []; }
    if (!sessionsCache.length) {
      box.innerHTML = '<p class="inv-note">' + t('noSessions') + '</p>';
      return;
    }
    box.innerHTML = '';
    sessionsCache.forEach(s => {
      const row = document.createElement('div');
      row.className = 'row spread';
      row.style.cssText = 'padding:.5rem .2rem;border-bottom:1px dashed rgba(201,168,106,.15)';
      const members = (s.members && s.members.length) || 0;
      row.innerHTML =
        '<div><b style="font-family:var(--font-display);color:var(--gold-hi)">' + Util.esc(s.name || '—') + '</b>' +
        '<div class="inv-note" style="font-family:var(--font-display);letter-spacing:.25em">' + Util.esc(s.code) + ' • ' + members + ' 👤</div></div>' +
        '<button class="btn btn-sm btn-gold">' + t('open') + '</button>';
      row.querySelector('button').addEventListener('click', () => openSession(s.code));
      box.appendChild(row);
    });
  }

  async function createSessionFlow() {
    const nameEl = document.getElementById('ss-new-name');
    const name = (nameEl && nameEl.value.trim()) || 'Session';
    try {
      const r = await Sync.createSession(name);
      App.toast(t('sessionCreated'));
      showCodeModal(r.code, name);
      refreshSessionsList();
    } catch (e) { App.toast(t('serverOffline'), 'err'); }
  }

  async function joinFlow() {
    const codeEl = document.getElementById('ss-join-code');
    const code = (codeEl && codeEl.value.trim().toUpperCase()) || '';
    if (!code) return;
    try {
      await Sync.joinSession(code);
      App.toast(t('joinedOk'));
      refreshSessionsList();
      openSession(code);
    } catch (e) { App.toast(t('serverOffline'), 'err'); }
  }

  function showCodeModal(code, name) {
    const html = '<h3>' + Util.esc(name || '') + '</h3>' +
      '<p class="section-note">' + t('enterCode') + ':</p>' +
      '<div class="session-code">' + Util.esc(code) + '</div>' +
      '<div class="form-actions modal-actions-end">' +
      '<button class="btn" id="sc-copy">' + t('copyCode') + '</button>' +
      '<button class="btn btn-gold" data-close>' + t('confirm') + '</button></div>';
    const m = App.openModal(html);
    m.querySelector('#sc-copy').addEventListener('click', async () => {
      try { await Util.copyToClipboard(code); App.toast(t('copied')); } catch (e) { /* */ }
    });
    m.querySelector('[data-close]').addEventListener('click', App.closeModal);
  }

  /* ---------- session view ---------- */
  async function openSession(code) {
    App.state.openSessionCode = code;
    Sync.setActiveSession(code);
    render();
    try { await Sync.syncSession(code); } catch (e) { /* */ }
    startSessionPolling();
  }

  async function closeSessionView() {
    App.state.openSessionCode = null;
    Sync.setActiveSession(null);
    stopSessionPolling();
    render();
  }

  function startSessionPolling() {
    stopSessionPolling();
    sessionPollTimer = setInterval(async () => {
      if (!Sync.enabled() || !App.state.openSessionCode) return;
      try {
        const r = await Sync.syncSession(App.state.openSessionCode);
        if (r && r.changed) renderSessionView();
      } catch (e) { /* */ }
    }, 6000);
  }
  function stopSessionPolling() {
    if (sessionPollTimer) { clearInterval(sessionPollTimer); sessionPollTimer = null; }
  }

  async function renderSessionView() {
    const body = document.getElementById('session-body');
    const actions = document.getElementById('session-actions');
    const code = App.state.openSessionCode;
    if (!code) { render(); return; }

    let info = null;
    try { info = await Sync.getSessionInfo(code); } catch (e) { /* offline */ }

    actions.innerHTML = '<button class="btn btn-sm" id="sv-exit">' + t('leaveSession') + '</button>';
    document.getElementById('sv-exit').addEventListener('click', closeSessionView);

    const chars = (await Chars.allInScope(code)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const items = (await Items.allInScope(code));

    let memberChips = '';
    if (info && info.members) {
      memberChips = info.members.map(m => {
        const fresh = (Date.now() - (m.lastSeen || 0)) < 60000;
        return '<span class="member-chip' + (m.name === App.state.username ? ' me' : '') + '">' +
          (fresh ? '<span class="sync-dot" style="display:inline-block;margin-inline-end:.35rem"></span>' : '') +
          Util.esc(m.name) + (m.name === App.state.username ? ' (' + t('me') + ')' : '') + '</span>';
      }).join('');
    }

    let charCards = '';
    chars.forEach(c => {
      charCards += '<div class="char-card" data-char="' + c.id + '">' +
        (c.portrait ? '<img class="card-img" src="' + c.portrait + '" alt="">' :
          '<div class="card-img-ph"><svg viewBox="0 0 24 24"><path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12Zm0 2.4c-4 0-7.2 2-7.2 4.8v2.4h14.4v-2.4c0-2.8-3.2-4.8-7.2-4.8Z" fill="currentColor"/></svg></div>') +
        '<span class="card-badge">' + t('sessionTag') + '</span>' +
        '<div class="card-info"><div class="card-name">' + Util.esc(c.name || '—') + '</div>' +
        '<div class="card-sub">' + Util.esc(c.cls || c.race || '') + '</div></div></div>';
    });

    let itemSlots = '';
    items.forEach(i => {
      itemSlots += '<div class="inv-slot" data-item="' + i.id + '" style="--rc:var(--r-' + (i.rarity || 'common') + ')">' +
        (i.icon ? '<img src="' + i.icon + '" alt="">' :
          '<svg class="inv-ph" viewBox="0 0 24 24"><path d="M12 2 2 7l10 5 10-5-10-5Zm0 7.2L4.7 5.6 12 2l7.3 3.6L12 9.2ZM2 12l10 5 10-5M2 17l10 5 10-5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>') +
        '<span class="inv-name">' + Util.esc(i.name || '') + '</span></div>';
    });

    body.innerHTML =
      '<div class="panel">' +
      '<div class="row spread"><h3 class="panel-title" style="margin:0">' + Util.esc((info && info.name) || code) + '</h3>' +
      '<span class="inv-note" style="font-family:var(--font-display);letter-spacing:.25em">' + Util.esc(code) + '</span></div>' +
      (memberChips ? '<div class="session-members">' + memberChips + '</div>' : '') +
      '<div class="row"><button class="btn btn-sm" id="sv-sync">' + t('syncNow') + '</button>' +
      '<span class="sync-status" id="sv-status"></span></div>' +
      '</div>' +
      '<div class="panel"><h3 class="panel-title">' + t('sessionChars') + '</h3>' +
      (charCards ? '<div class="cards-grid">' + charCards + '</div>' : '<p class="inv-note">' + t('pickCharEmpty') + '</p>') +
      '<div class="form-actions"><button class="btn btn-gold" id="sv-add-char">' + t('addCharSession') + '</button></div>' +
      '</div>' +
      '<div class="panel"><h3 class="panel-title">' + t('sessionItems') + '</h3>' +
      (itemSlots ? '<div class="inv-grid">' + itemSlots + '</div>' : '<p class="inv-note">' + t('pickItemEmpty') + '</p>') +
      '<div class="form-actions"><button class="btn" id="sv-add-item">' + t('addItemSession') + '</button></div>' +
      '</div>';

    body.querySelectorAll('[data-char]').forEach(card => {
      card.addEventListener('click', () => Chars.openSheet(card.dataset.char));
    });
    body.querySelectorAll('[data-item]').forEach(slot => {
      slot.addEventListener('click', () => Items.openDetail(slot.dataset.item));
    });

    document.getElementById('sv-sync').addEventListener('click', async () => {
      const st = document.getElementById('sv-status');
      st.textContent = t('syncing');
      try {
        const r = await Sync.syncSession(code);
        st.textContent = t('syncedAt', { time: new Date().toLocaleTimeString() });
        if (r && r.changed) renderSessionView();
      } catch (e) { st.textContent = t('serverOffline'); }
    });

    document.getElementById('sv-add-char').addEventListener('click', () => pickMineToShare(code, 'characters'));
    document.getElementById('sv-add-item').addEventListener('click', () => pickMineToShare(code, 'items'));

    const stEl = document.getElementById('sv-status');
    if (stEl) stEl.textContent = t('syncedAt', { time: new Date().toLocaleTimeString() });
  }

  /* ---------- share to session ---------- */
  async function pickMineToShare(code, kind) {
    const list = kind === 'characters' ? await Chars.allInScope('user') : await Items.allInScope('user');
    if (!list.length) {
      App.toast(t(kind === 'characters' ? 'pickCharEmpty' : 'pickItemEmpty'), 'err');
      return;
    }
    let html = '<h3>' + t(kind === 'characters' ? 'addCharSession' : 'addItemSession') + '</h3><div>';
    list.forEach(e => {
      html += '<div class="row spread" style="padding:.45rem .1rem;border-bottom:1px dashed rgba(201,168,106,.15)" data-share="' + e.id + '">' +
        '<span>' + Util.esc(e.name || '—') + (kind === 'characters' ? ' <span class="inv-note">' + Util.esc(e.cls || '') + '</span>' : '') + '</span>' +
        '<button class="btn btn-sm btn-gold">' + t('shareDone') + '</button></div>';
    });
    html += '</div><div class="form-actions modal-actions-end"><button class="btn" data-close>' + t('cancel') + '</button></div>';
    const m = App.openModal(html);
    m.querySelectorAll('[data-share]').forEach(row => {
      row.querySelector('button').addEventListener('click', async () => {
        App.closeModal();
        await shareToSession(row.dataset.share, kind, code);
      });
    });
    m.querySelector('[data-close]').addEventListener('click', App.closeModal);
  }

  async function shareToSession(id, kind, code) {
    const store = kind === 'characters' ? 'characters' : 'items';
    const e = await DB.get(store, id);
    if (!e) return;
    const copy = Object.assign({}, e, {
      sessionId: code,
      updatedAt: Date.now(),
      _d: true,
      deleted: false
    });
    if (kind === 'characters') { copy.inventory = (e.inventory || []).slice(); }
    await DB.put(store, copy);
    Sync.markDirty(code);
    App.toast(t('shareDone'));
    try { await Sync.syncSession(code); } catch (err) { /* */ }
    renderSessionView();
  }

  async function takeCopy(charId) {
    const c = await DB.get('characters', charId);
    if (!c) return;
    const copy = Object.assign({}, c, { id: Util.uid(), sessionId: null, updatedAt: Date.now(), _d: true });
    await DB.put('characters', copy);
    Sync.markDirty('user');
    App.toast(t('importOk', { name: c.name || '' }));
  }

  /* ---------- serverless transfer ---------- */
  async function pickCharToTransfer() {
    const mine = await Chars.allInScope('user');
    if (!mine.length) { App.toast(t('pickCharEmpty'), 'err'); return; }
    let html = '<h3>' + t('pickCharToShare') + '</h3><div>';
    mine.forEach(c => {
      html += '<div class="row spread" style="padding:.45rem .1rem;border-bottom:1px dashed rgba(201,168,106,.15)" data-tchar="' + c.id + '">' +
        '<span>' + Util.esc(c.name || '—') + ' <span class="inv-note">' + Util.esc(c.cls || '') + '</span></span>' +
        '<button class="btn btn-sm btn-gold">' + t('transferBtn') + '</button></div>';
    });
    html += '</div><div class="form-actions modal-actions-end"><button class="btn" data-close>' + t('cancel') + '</button></div>';
    const m = App.openModal(html);
    m.querySelectorAll('[data-tchar]').forEach(row => {
      row.querySelector('button').addEventListener('click', async () => {
        const c = await DB.get('characters', row.dataset.tchar);
        App.closeModal();
        if (c) transferCodeModal(c);
      });
    });
    m.querySelector('[data-close]').addEventListener('click', App.closeModal);
  }

  function transferCodeModal(char) {
    const code = exportCode(char);
    const html = '<h3>' + Util.esc(char.name || '') + '</h3>' +
      '<p class="section-note">' + t('codeReady') + '</p>' +
      '<textarea class="code-area" id="tc-area" readonly></textarea>' +
      '<div class="form-actions modal-actions-end">' +
      '<button class="btn" id="tc-download">' + t('downloadFile') + '</button>' +
      '<button class="btn btn-gold" id="tc-copy">' + t('copyCode') + '</button>' +
      '<button class="btn" data-close>' + t('close') + '</button></div>';
    const m = App.openModal(html);
    const area = m.querySelector('#tc-area');
    area.value = code;
    m.querySelector('#tc-copy').addEventListener('click', async () => {
      try { await Util.copyToClipboard(code); App.toast(t('copied')); } catch (e) { area.select(); }
    });
    m.querySelector('#tc-download').addEventListener('click', () => {
      const fname = (char.name || 'hero').replace(/[^\w\-а-яА-ЯёЁ]+/g, '_').slice(0, 40) + '.dndhero.json';
      Util.download(fname, JSON.stringify(char, (k, v) => k === '_d' ? undefined : v), 'application/json');
    });
    m.querySelector('[data-close]').addEventListener('click', App.closeModal);
  }

  function receiveModal() {
    const html = '<h3>' + t('acceptTitle') + '</h3>' +
      '<p class="section-note">' + t('acceptHint') + '</p>' +
      '<textarea class="code-area" id="rc-area" placeholder="' + Util.esc(t('pasteCode')) + '"></textarea>' +
      '<div class="form-actions modal-actions-end">' +
      '<button class="btn" id="rc-file">' + t('chooseFile') + '</button>' +
      '<button class="btn btn-gold" id="rc-import">' + t('acceptBtn') + '</button>' +
      '<button class="btn" data-close>' + t('cancel') + '</button></div>';
    const m = App.openModal(html);
    m.querySelector('#rc-file').addEventListener('click', async () => {
      const f = await App.pickFile('application/json,.json');
      if (!f) return;
      const text = await f.text();
      m.querySelector('#rc-area').value = text;
    });
    m.querySelector('#rc-import').addEventListener('click', async () => {
      const c = await importCode(m.querySelector('#rc-area').value);
      if (c) { App.closeModal(); App.toast(t('importOk', { name: c.name })); Chars.renderList(); }
      else App.toast(t('importFail'), 'err');
    });
    m.querySelector('[data-close]').addEventListener('click', App.closeModal);
  }

  /* ---------- transfer from character sheet ---------- */
  async function transferModal(charId) {
    const c = await DB.get('characters', charId);
    if (!c) return;
    transferCodeModal(c);
  }

  /* ---------- init ---------- */
  function init() {
    document.addEventListener('sync-changed', () => {
      if (App.state.openSessionCode) renderSessionView();
    });
    document.addEventListener('sync-status', e => {
      App.state.syncStatus = e.detail.state;
      updateStatusLine(e.detail.state);
    });
  }

  return {
    init, render, openSession, closeSessionView,
    shareToSession, takeCopy, transferModal,
    importCode, exportCode, normalizeChar
  };
})();
