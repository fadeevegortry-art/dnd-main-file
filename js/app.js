/* app.js — boot, navigation, main menu, modals, toasts */
"use strict";

const App = (() => {

  const state = {
    stack: ['menu'],
    editingCharId: null,
    sheetCharId: null,
    editingItemId: null,
    openSessionCode: null,
    username: '',
    syncStatus: 'off'
  };

  const RENDERERS = {
    chars: () => Chars.renderList(),
    charSheet: () => Chars.renderSheet(),
    items: () => Items.renderList(),
    session: () => Session.render(),
    settings: () => Settings.render()
  };

  /* ---------- navigation ---------- */
  function rawShow(name) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    const target = document.getElementById('screen-' + name);
    if (!target) return;
    target.classList.add('active');
    document.body.classList.toggle('on-menu', name === 'menu');
    window.scrollTo(0, 0);
    const r = RENDERERS[name];
    if (r) { try { r(); } catch (e) { console.error(e); } }
  }

  function showScreen(name, replaceTop) {
    if (replaceTop && state.stack.length > 1) state.stack[state.stack.length - 1] = name;
    else state.stack.push(name);
    rawShow(name);
  }

  function back() {
    if (state.stack.length > 1) state.stack.pop();
    const prev = state.stack[state.stack.length - 1] || 'menu';
    if (prev === 'session' && state.openSessionCode) {
      // leaving a session view goes back to the session hub
      state.openSessionCode = null;
      Sync.setActiveSession(null);
    }
    rawShow(prev);
  }

  function goMenu(name) {
    state.stack = ['menu'];
    state.openSessionCode = null;
    Sync.setActiveSession(null);
    showScreen(name);
  }

  /* ---------- toasts ---------- */
  function toast(msg, type) {
    const root = document.getElementById('toast-root');
    const el = document.createElement('div');
    el.className = 'toast' + (type === 'err' ? ' err' : '');
    el.textContent = msg;
    root.appendChild(el);
    setTimeout(() => el.remove(), 3100);
  }

  /* ---------- modals ---------- */
  function openModal(html) {
    closeModal();
    const back = document.createElement('div');
    back.className = 'modal-back';
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = html;
    back.appendChild(m);
    back.addEventListener('click', e => { if (e.target === back) back.remove(); });
    document.getElementById('modal-root').appendChild(back);
    return m;
  }

  function closeModal() {
    document.getElementById('modal-root').innerHTML = '';
  }

  function confirmDialog(title, text) {
    return new Promise(resolve => {
      const m = openModal(
        '<h3>' + Util.esc(title) + '</h3>' +
        '<p>' + Util.esc(text) + '</p>' +
        '<div class="form-actions modal-actions-end">' +
        '<button class="btn" id="cd-no">' + t('cancel') + '</button>' +
        '<button class="btn btn-danger" id="cd-yes">' + t('delete') + '</button>' +
        '</div>');
      m.querySelector('#cd-no').addEventListener('click', () => { closeModal(); resolve(false); });
      m.querySelector('#cd-yes').addEventListener('click', () => { closeModal(); resolve(true); });
    });
  }

  /* ---------- file picker ---------- */
  function pickFile(accept) {
    return new Promise(resolve => {
      const input = document.getElementById('hidden-file-input');
      input.value = '';
      input.accept = accept || '';
      const onDone = () => {
        input.removeEventListener('change', onDone);
        resolve(input.files && input.files[0] ? input.files[0] : null);
      };
      input.addEventListener('change', onDone);
      input.click();
    });
  }

  /* ---------- ambient embers ---------- */
  function spawnEmbers() {
    const box = document.getElementById('bg-embers');
    if (!box || box.childElementCount) return;
    const count = window.innerWidth < 640 ? 9 : 16;
    for (let i = 0; i < count; i++) {
      const e = document.createElement('div');
      e.className = 'ember';
      const size = 2 + Math.random() * 4;
      e.style.width = size + 'px';
      e.style.height = size + 'px';
      e.style.left = (Math.random() * 100) + 'vw';
      e.style.setProperty('--dx', ((Math.random() * 80 - 40) | 0) + 'px');
      e.style.animationDuration = (9 + Math.random() * 14) + 's';
      e.style.animationDelay = (-Math.random() * 14) + 's';
      box.appendChild(e);
    }
  }

  /* ---------- click sparks VFX ---------- */
  let reducedMotion = false;
  function checkReducedMotion() {
    try {
      reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) { reducedMotion = false; }
  }

  function spawnSparks(x, y) {
    if (reducedMotion) return;
    const root = document.getElementById('vfx-root');
    if (!root) return;
    const count = 6 + Math.floor(Math.random() * 3);
    for (let i = 0; i < count; i++) {
      const s = document.createElement('span');
      s.className = 'spark';
      const ang = Math.random() * Math.PI * 2;
      const dist = 16 + Math.random() * 34;
      const size = 3 + Math.random() * 4;
      s.style.left = x + 'px';
      s.style.top = y + 'px';
      s.style.width = size + 'px';
      s.style.height = size + 'px';
      s.style.setProperty('--dx', (Math.cos(ang) * dist).toFixed(1) + 'px');
      s.style.setProperty('--dy', (Math.sin(ang) * dist - 14).toFixed(1) + 'px');
      s.style.animationDuration = (0.55 + Math.random() * 0.35).toFixed(2) + 's';
      root.appendChild(s);
      setTimeout(() => s.remove(), 1000);
    }
  }

  /* ---------- language select in menu ---------- */
  function buildLangSelect() {
    const sel = document.getElementById('lang-quick');
    sel.innerHTML = '';
    I18N_LANGS.forEach(l => {
      const o = document.createElement('option');
      o.value = l.code;
      o.textContent = l.native;
      if (l.code === LANG) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener('change', async () => {
      await saveSettings({ lang: sel.value });
      setLang(sel.value);
    });
  }

  /* ---------- exit ---------- */
  function exitFlow() {
    window.close();
    setTimeout(() => {
      const m = openModal(
        '<h3>' + Util.esc(t('exitTitle')) + '</h3>' +
        '<p>' + Util.esc(t('exitText')) + '</p>' +
        '<div class="form-actions modal-actions-end">' +
        '<button class="btn btn-gold" id="ex-back">' + t('exitBack') + '</button>' +
        '</div>');
      m.querySelector('#ex-back').addEventListener('click', closeModal);
    }, 250);
  }

  /* ---------- service worker ---------- */
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    const host = location.hostname;
    if (location.protocol !== 'https:' && host !== 'localhost' && host !== '127.0.0.1') return;
    try { navigator.serviceWorker.register('sw.js').catch(() => {}); } catch (e) { /* */ }
  }

  /* ---------- boot ---------- */
  async function boot() {
    await DB.init();

    let s = await getSettings();
    if (!s.lang) {
      s = await saveSettings({ lang: detectLang() });
    }
    LANG = s.lang;
    applyStaticI18n();
    state.username = s.username || '';

    buildLangSelect();
    spawnEmbers();

    // gold sparks on every tappable element
    checkReducedMotion();
    document.addEventListener('pointerdown', e => {
      const el = e.target.closest('button, .ability-box, .inv-slot, .char-card, .item-card, .lang-btn');
      if (el) spawnSparks(e.clientX, e.clientY);
    }, { passive: true });

    Chars.init();
    Items.init();
    Session.init();
    DiceUI.init();
    await DiceUI.refreshSettings();

    // main menu nav
    document.querySelectorAll('.mm-btn[data-nav]').forEach(btn => {
      btn.addEventListener('click', () => goMenu(btn.dataset.nav));
    });
    document.getElementById('btn-exit').addEventListener('click', exitFlow);

    // back buttons
    document.querySelectorAll('[data-back]').forEach(btn => {
      btn.addEventListener('click', () => back());
    });

    // language switch: re-render whatever is on screen
    document.addEventListener('langchange', async () => {
      buildLangSelect();
      await DiceUI.refreshSettings();
      const cur = state.stack[state.stack.length - 1] || 'menu';
      rawShow(cur);
      populateDatalistsIfOpen();
    });

    Sync.refresh();      // starts the auto-sync loop when server+token are set
    registerSW();
    rawShow('menu');
  }

  function populateDatalistsIfOpen() {
    // refresh datalist suggestions if the character editor is on screen
    if (document.getElementById('screen-charEdit').classList.contains('active')) {
      try {
        const races = RACE_SUGGEST[LANG] || RACE_SUGGEST.en;
        const classes = CLASS_SUGGEST[LANG] || CLASS_SUGGEST.en;
        document.getElementById('race-list').innerHTML = races.map(r => '<option value="' + Util.esc(r) + '">').join('');
        document.getElementById('class-list').innerHTML = classes.map(c => '<option value="' + Util.esc(c) + '">').join('');
      } catch (e) { /* */ }
    }
  }

  document.addEventListener('DOMContentLoaded', boot);

  return {
    state, showScreen, back, goMenu,
    toast, openModal, closeModal, confirmDialog, pickFile
  };
})();
