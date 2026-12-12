/* settings.js — language, account, sync server, sound, backup, danger zone */
"use strict";

const Settings = (() => {

  async function render() {
    const body = document.getElementById('settings-body');
    const s = await getSettings();
    let html = '';

    /* language */
    html += '<div class="panel"><h3 class="panel-title">' + t('language') + '</h3><div class="lang-grid">';
    I18N_LANGS.forEach(l => {
      html += '<button class="lang-btn' + (LANG === l.code ? ' active' : '') + '" data-lang="' + l.code + '">' + Util.esc(l.native) + '</button>';
    });
    html += '</div></div>';

    /* account & server */
    html += '<div class="panel"><h3 class="panel-title">' + t('accountSection') + '</h3>';
    html += '<label class="field"><span>' + t('serverUrlLabel') + '</span>' +
      '<input id="set-server" type="text" placeholder="http://192.168.0.10:3000" value="' + Util.esc(s.serverUrl || '') + '"></label>';
    html += '<p class="hint">' + t('serverHelp') + '</p>';
    html += '<div class="row"><button class="btn" id="set-server-save">' + t('save') + '</button>' +
      '<button class="btn" id="set-server-test">' + t('serverTest') + '</button>' +
      '<span class="sync-status" id="set-server-status"></span></div>';
    html += '<h3 class="panel-title" style="margin-top:1.1rem">' + t('loginSection') + '</h3>';
    if (s.token && s.username) {
      html += '<p class="section-note">' + t('loggedInAs', { name: Util.esc(s.username) }) + '</p>';
      html += '<div class="form-actions"><button class="btn btn-danger" id="set-logout">' + t('logout') + '</button></div>';
    } else {
      html += '<div class="grid2">' +
        '<label class="field"><span>' + t('username') + '</span><input id="set-user" type="text" maxlength="24" autocomplete="username"></label>' +
        '<label class="field"><span>' + t('password') + '</span><input id="set-pass" type="password" maxlength="72" autocomplete="current-password"></label>' +
        '</div>';
      html += '<div class="row" style="margin-top:.7rem">' +
        '<button class="btn btn-gold" id="set-login">' + t('login') + '</button>' +
        '<button class="btn" id="set-register">' + t('register') + '</button>' +
        '<span class="sync-status" id="set-login-status"></span></div>';
    }
    html += '</div>';

    /* preferences */
    html += '<div class="panel"><h3 class="panel-title">' + t('menuSettings') + '</h3>' +
      '<div class="row spread" style="margin-bottom:.9rem"><span>' + t('soundLabel') + '</span>' +
      '<button class="btn btn-sm" id="set-sound">' + (s.sound ? '✓' : '—') + '</button></div>' +
      '<div class="row spread"><span>' + t('invLimitLabel') + '</span>' +
      '<input id="set-invlimit" type="number" min="10" max="500" value="' + (s.invLimitDefault || 20) + '" style="width:92px"></div>' +
      '</div>';

    /* backup */
    html += '<div class="panel"><h3 class="panel-title">' + t('backupSection') + '</h3>' +
      '<div class="row"><button class="btn" id="set-export">' + t('exportAll') + '</button>' +
      '<button class="btn" id="set-import">' + t('importAll') + '</button></div>' +
      '<p class="sync-status" id="set-backup-status" style="margin-top:.5rem"></p></div>';

    /* about */
    html += '<div class="panel"><h3 class="panel-title">' + t('aboutSection') + '</h3>' +
      '<p class="section-note">' + t('aboutText') + '</p></div>';

    /* danger zone */
    html += '<div class="panel" style="border-color:rgba(200,86,74,.4)">' +
      '<h3 class="panel-title" style="color:var(--danger)">' + t('resetSection') + '</h3>' +
      '<button class="btn btn-danger" id="set-reset">' + t('resetAll') + '</button></div>';

    body.innerHTML = html;
    bind(s);
  }

  function bind(s) {
    const body = document.getElementById('settings-body');

    body.querySelectorAll('[data-lang]').forEach(btn => {
      btn.addEventListener('click', async () => {
        await saveSettings({ lang: btn.dataset.lang });
        setLang(btn.dataset.lang);   // fires langchange → screens re-render
      });
    });

    const serverSave = document.getElementById('set-server-save');
    serverSave.addEventListener('click', async () => {
      const url = document.getElementById('set-server').value.trim();
      await saveSettings({ serverUrl: url });
      await Sync.refresh();
      const st = document.getElementById('set-server-status');
      st.textContent = '✓';
      setTimeout(() => { st.textContent = ''; }, 1500);
    });

    document.getElementById('set-server-test').addEventListener('click', async () => {
      const st = document.getElementById('set-server-status');
      const url = document.getElementById('set-server').value.trim();
      if (url) { await saveSettings({ serverUrl: url }); await Sync.refresh(); }
      st.textContent = '…';
      const ok = await Sync.ping();
      st.textContent = ok ? t('serverOk') : t('serverFail');
    });

    const loginBtn = document.getElementById('set-login');
    if (loginBtn) loginBtn.addEventListener('click', () => accountFlow('login'));
    const regBtn = document.getElementById('set-register');
    if (regBtn) regBtn.addEventListener('click', () => accountFlow('register'));
    const logoutBtn = document.getElementById('set-logout');
    if (logoutBtn) logoutBtn.addEventListener('click', async () => {
      await Sync.logout();
      App.state.username = '';
      render();
    });

    document.getElementById('set-sound').addEventListener('click', async () => {
      const cur = await getSettings();
      await saveSettings({ sound: !cur.sound });
      await DiceUI.refreshSettings();
      render();
    });

    document.getElementById('set-invlimit').addEventListener('change', async e => {
      const v = Util.clamp(parseInt(e.target.value, 10) || 20, 10, 500);
      await saveSettings({ invLimitDefault: v });
    });

    document.getElementById('set-export').addEventListener('click', exportAll);
    document.getElementById('set-import').addEventListener('click', importAllFlow);
    document.getElementById('set-reset').addEventListener('click', resetAll);
  }

  async function accountFlow(kind) {
    const st = document.getElementById('set-login-status');
    const user = document.getElementById('set-user').value.trim();
    const pass = document.getElementById('set-pass').value;
    if (!user || !pass) { st.textContent = t('loginFailed'); return; }
    st.textContent = t('syncing');
    try {
      if (kind === 'register') await Sync.register(user, pass);
      else await Sync.login(user, pass);
      App.state.username = user;
      await Sync.refresh();
      if (kind === 'register') App.toast(t('regOk'));
      render();
    } catch (e) {
      st.textContent = t(kind === 'register' ? 'regFailed' : 'loginFailed');
    }
  }

  /* ---------- backup ---------- */
  async function exportAll() {
    const chars = await DB.all('characters');
    const items = await DB.all('items');
    const payload = {
      app: 'dnd-companion', version: 1,
      exportedAt: new Date().toISOString(),
      characters: chars.map(c => { const o = Object.assign({}, c); delete o._d; return o; }),
      items: items.map(i => { const o = Object.assign({}, i); delete o._d; return o; })
    };
    Util.download('dnd-companion-backup.json', JSON.stringify(payload), 'application/json');
  }

  function normalizeItem(raw) {
    const i = raw || {};
    return {
      id: i.id || Util.uid(),
      name: String(i.name || '').slice(0, 80),
      type: String(i.type || 'other'),
      rarity: String(i.rarity || 'common'),
      damage: String(i.damage || ''),
      icon: typeof i.icon === 'string' ? i.icon : '',
      desc: typeof i.desc === 'string' ? i.desc : '',
      sessionId: i.sessionId || null,
      updatedAt: Date.now(),
      _d: true
    };
  }

  async function importAllFlow() {
    const st = document.getElementById('set-backup-status');
    try {
      const f = await App.pickFile('application/json,.json');
      if (!f) return;
      const data = JSON.parse(await f.text());
      if (!data || data.app !== 'dnd-companion') throw new Error('bad');
      for (const c of (data.characters || [])) {
        const n = Session.normalizeChar(Object.assign({}, c));
        n.id = c.id || n.id;
        n.sessionId = c.sessionId || null;
        await DB.put('characters', n);
      }
      for (const i of (data.items || [])) {
        const n = normalizeItem(i);
        await DB.put('items', n);
      }
      await Sync.markDirty('user');
      Sync.scheduleSoon();
      st.textContent = t('importAllOk');
    } catch (e) {
      st.textContent = t('importAllFail');
    }
  }

  async function resetAll() {
    const ok = await App.confirmDialog(t('resetConfirmTitle'), t('resetConfirmText'));
    if (!ok) return;
    await DB.clearAll();
    location.reload();
  }

  return { render };
})();
