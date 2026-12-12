/* characters.js — hero list, editor (portrait + stats), character sheet, inventory */
"use strict";

const Chars = (() => {

  const ABILITY_KEYS = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
  let editorRich = null;

  /* ---------- shared CRUD ---------- */
  async function all() { return (await DB.all('characters')).filter(c => !c.deleted); }
  async function allInScope(scope) {
    const list = await all();
    return scope === 'user' ? list.filter(c => !c.sessionId) : list.filter(c => c.sessionId === scope);
  }
  async function get(id) { return DB.get('characters', id); }

  async function save(char) {
    char.updatedAt = Date.now();
    char._d = true;
    await DB.put('characters', char);
    Sync.markDirty(char.sessionId || 'user');
    return char;
  }

  function newCharacter(settings) {
    return {
      id: Util.uid(),
      name: '', race: '', cls: '', level: 1,
      portrait: '',
      abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      hpMax: 10, hpCur: 10, hpTemp: 0, ac: 10, speed: 30, initiative: 0, prof: 2,
      desc: '',
      inventory: [],
      invLimit: (settings && settings.invLimitDefault) || 20,
      sessionId: null,
      updatedAt: 0
    };
  }

  /* ---------- list ---------- */
  async function renderList() {
    const grid = document.getElementById('chars-grid');
    const empty = document.getElementById('chars-empty');
    const list = (await allInScope('user')).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    grid.innerHTML = '';
    empty.classList.toggle('hidden', list.length > 0);

    list.forEach(c => {
      const card = document.createElement('div');
      card.className = 'char-card';

      let imgHtml;
      if (c.portrait) {
        imgHtml = '<img class="card-img" src="' + c.portrait + '" alt="">';
      } else {
        imgHtml = '<div class="card-img-ph"><svg viewBox="0 0 24 24"><path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12Zm0 2.4c-4 0-7.2 2-7.2 4.8v2.4h14.4v-2.4c0-2.8-3.2-4.8-7.2-4.8Z" fill="currentColor"/></svg></div>';
      }

      const menu = '<div class="card-menu">' +
        '<button class="icon-btn" data-act="edit" title="' + Util.esc(t('edit')) + '"><svg viewBox="0 0 24 24"><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg></button>' +
        '<button class="icon-btn" data-act="del" title="' + Util.esc(t('delete')) + '"><svg viewBox="0 0 24 24"><path d="M5 7h14M9 7V5h6v2m-8 0 1 13h8l1-13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
        '</div>';

      card.innerHTML = menu + imgHtml +
        '<div class="card-info">' +
        '<div class="card-name">' + Util.esc(c.name || '—') + '</div>' +
        '<div class="card-sub">' + Util.esc(charSub(c)) + '</div>' +
        '</div>';

      card.addEventListener('click', e => {
        const btn = e.target.closest('[data-act]');
        if (btn) {
          e.stopPropagation();
          if (btn.dataset.act === 'edit') openEditor(c.id);
          else remove(c.id);
          return;
        }
        openSheet(c.id);
      });
      grid.appendChild(card);
    });
  }

  function charSub(c) {
    const parts = [];
    if (c.race) parts.push(c.race);
    if (c.cls) parts.push(c.cls);
    let s = parts.join(' • ');
    if (c.level) s += (s ? ' — ' : '') + t('lvlShort') + ' ' + c.level;
    return s || '';
  }

  /* ---------- editor ---------- */
  async function openEditor(id) {
    App.state.editingCharId = id || null;
    const settings = await getSettings();
    const char = id ? (await get(id)) : newCharacter(settings);
    if (!char) return;

    document.getElementById('ce-title').textContent = id ? t('editCharacter') : t('newCharacter');

    const set = (elId, v) => { document.getElementById(elId).value = v != null ? v : ''; };
    set('ce-name', char.name);
    set('ce-race', char.race);
    set('ce-class', char.cls);
    set('ce-level', char.level || 1);
    set('ce-prof', char.prof != null ? char.prof : 2);
    ABILITY_KEYS.forEach(k => { set('ce-' + k, (char.abilities && char.abilities[k]) || 10); updateAbMod(k); });
    set('ce-hpmax', char.hpMax != null ? char.hpMax : 10);
    set('ce-hpcur', char.hpCur != null ? char.hpCur : 10);
    set('ce-hptemp', char.hpTemp != null ? char.hpTemp : 0);
    set('ce-ac', char.ac != null ? char.ac : 10);
    set('ce-speed', char.speed != null ? char.speed : 30);
    set('ce-init', char.initiative != null ? char.initiative : 0);

    const img = document.getElementById('ce-portrait-img');
    if (char.portrait) { img.src = char.portrait; img.classList.remove('hidden'); }
    else { img.removeAttribute('src'); img.classList.add('hidden'); }

    editorRich = RichDoc.createEditor(document.getElementById('ce-desc-mount'), { value: char.desc || '' });

    populateDatalists();
    App.showScreen('charEdit');
  }

  function populateDatalists() {
    const races = RACE_SUGGEST[LANG] || RACE_SUGGEST.en;
    const classes = CLASS_SUGGEST[LANG] || CLASS_SUGGEST.en;
    document.getElementById('race-list').innerHTML = races.map(r => '<option value="' + Util.esc(r) + '">').join('');
    document.getElementById('class-list').innerHTML = classes.map(c => '<option value="' + Util.esc(c) + '">').join('');
  }

  function updateAbMod(key) {
    const v = parseInt(document.getElementById('ce-' + key).value, 10) || 10;
    document.getElementById('ce-' + key + '-mod').textContent = Util.fmtMod(Util.mod(v));
  }

  async function saveEditor() {
    const id = App.state.editingCharId;
    const settings = await getSettings();
    const char = id ? (await get(id)) : newCharacter(settings);
    if (!char) return;

    const name = document.getElementById('ce-name').value.trim();
    if (!name) { App.toast(t('nameRequired'), 'err'); return; }

    char.name = name;
    char.race = document.getElementById('ce-race').value.trim();
    char.cls = document.getElementById('ce-class').value.trim();
    char.level = Util.clamp(parseInt(document.getElementById('ce-level').value, 10) || 1, 1, 30);
    char.prof = Util.clamp(parseInt(document.getElementById('ce-prof').value, 10) || 0, 0, 15);
    char.abilities = {};
    ABILITY_KEYS.forEach(k => {
      char.abilities[k] = Util.clamp(parseInt(document.getElementById('ce-' + k).value, 10) || 10, 1, 30);
    });
    char.hpMax = Util.clamp(parseInt(document.getElementById('ce-hpmax').value, 10) || 1, 1, 999);
    char.hpCur = Util.clamp(parseInt(document.getElementById('ce-hpcur').value, 10) || 0, 0, char.hpMax);
    char.hpTemp = Util.clamp(parseInt(document.getElementById('ce-hptemp').value, 10) || 0, 0, 999);
    char.ac = Util.clamp(parseInt(document.getElementById('ce-ac').value, 10) || 0, 0, 99);
    char.speed = Util.clamp(parseInt(document.getElementById('ce-speed').value, 10) || 0, 0, 199);
    char.initiative = Util.clamp(parseInt(document.getElementById('ce-init').value, 10) || 0, -9, 99);
    const img = document.getElementById('ce-portrait-img');
    if (!img.classList.contains('hidden')) char.portrait = img.getAttribute('src') || '';
    if (editorRich) char.desc = editorRich.getHTML();

    await save(char);
    App.toast(t('charSaved'));
    App.back();
  }

  async function remove(id) {
    const char = await get(id);
    if (!char) return;
    const ok = await App.confirmDialog(t('deleteCharTitle'), t('deleteCharText', { name: char.name }));
    if (!ok) return;
    char.deleted = true;
    char._d = true;
    char.updatedAt = Date.now();
    char.portrait = '';          // drop heavy image, keep the tombstone light
    char.desc = '';
    await DB.put('characters', char);
    Sync.markDirty(char.sessionId || 'user');
    renderList();
  }

  /* ---------- character sheet ---------- */
  async function openSheet(id) {
    App.state.sheetCharId = id;
    await renderSheet();
    App.showScreen('charSheet');
  }

  async function renderSheet() {
    const id = App.state.sheetCharId;
    const c = await get(id);
    if (!c || c.deleted) { App.back(); return; }
    App.state.currentChar = c;

    const titleEl = document.getElementById('sheet-title');
    titleEl.textContent = (c.name || '—') + (c.sessionId ? ' • ' + t('sessionTag') : '');

    const actions = document.getElementById('sheet-actions');
    actions.innerHTML = '';
    if (c.sessionId) {
      const cp = document.createElement('button');
      cp.className = 'btn btn-sm btn-gold';
      cp.textContent = t('takeCopy');
      cp.addEventListener('click', () => Session.takeCopy(c.id));
      actions.appendChild(cp);
    }
    const editBtn = document.createElement('button');
    editBtn.className = 'btn btn-sm';
    editBtn.textContent = t('edit');
    editBtn.addEventListener('click', () => openEditor(c.id));
    actions.appendChild(editBtn);
    const trBtn = document.createElement('button');
    trBtn.className = 'btn btn-sm';
    trBtn.textContent = t('transferBtn');
    trBtn.addEventListener('click', () => Session.transferModal(c.id));
    actions.appendChild(trBtn);

    document.getElementById('sheet-body').innerHTML = buildSheetHTML(c);
    bindSheetEvents(c);
  }

  function buildSheetHTML(c) {
    const abBoxes = ABILITY_KEYS.map(k => {
      const score = (c.abilities && c.abilities[k]) || 10;
      const m = Util.mod(score);
      return '<div class="ability-box" data-check="' + k + '" title="d20' + Util.fmtMod(m) + '">' +
        '<span class="ab-name">' + t('ab' + k[0].toUpperCase() + k.slice(1)) + '</span>' +
        '<span class="ab-score">' + score + '</span>' +
        '<span class="ab-mod">' + Util.fmtMod(m) + '</span></div>';
    }).join('');

    const hpPct = c.hpMax > 0 ? Util.clamp((c.hpCur / c.hpMax) * 100, 0, 100) : 0;

    const combatChips =
      chip('armorClass', c.ac) +
      chip('speed', c.speed) +
      chip('initiative', Util.fmtMod(c.initiative || 0)) +
      chip('profBonus', Util.fmtMod(c.prof || 0)) +
      chip('hpTemp', c.hpTemp || 0, 'hp-temp-chip');

    let invSlots = '';
    (c.inventory || []).forEach(iid => {
      invSlots += '<div class="inv-slot" data-inv="' + iid + '"><span class="inv-x" data-invdel="' + iid + '">×</span><span class="inv-body"></span></div>';
    });
    for (let i = (c.inventory || []).length; i < (c.invLimit || 20); i++) invSlots += '<div class="inv-empty-slot"></div>';

    const sub = charSub(c);
    return '' +
      '<div class="sheet-grid">' +
        '<div>' +
          '<div class="sheet-portrait-wrap">' +
            (c.portrait
              ? '<img class="sheet-portrait" src="' + c.portrait + '" alt="">'
              : '<img class="sheet-portrait" alt="" style="opacity:.25" src="assets/icon.svg">') +
          '</div>' +
          '<div class="hp-block">' +
            '<div class="hp-bar"><div class="hp-fill" style="width:' + hpPct + '%"></div>' +
            '<div class="hp-text">' + (c.hpCur || 0) + ' / ' + (c.hpMax || 0) + '</div></div>' +
            '<div class="hp-controls">' +
              '<button class="btn btn-sm" data-hp="-5">−5</button>' +
              '<button class="btn btn-sm" data-hp="-1">−1</button>' +
              '<button class="btn btn-sm" data-hp="+1">+1</button>' +
              '<button class="btn btn-sm" data-hp="+5">+5</button>' +
              '<label class="field" style="width:86px"><span>' + t('hpTemp') + '</span><input type="number" id="hp-temp-input" min="0" max="999" value="' + (c.hpTemp || 0) + '"></label>' +
            '</div>' +
          '</div>' +
          '<div class="combat-strip">' + combatChips + '</div>' +
        '</div>' +
        '<div>' +
          '<h1 class="sheet-name">' + Util.esc(c.name || '') + '</h1>' +
          (sub ? '<p class="sheet-sub">' + Util.esc(sub) + '</p>' : '') +
          '<div class="ability-row">' + abBoxes + '</div>' +
          '<div class="panel"><h3 class="panel-title">' + t('descTitle') + '</h3>' +
            '<div class="sheet-desc">' + (RichDoc.sanitize(c.desc || '') || '<span class="inv-note">' + t('invEmpty') + '</span>') + '</div>' +
          '</div>' +
          '<div class="panel"><h3 class="panel-title">' + t('sheetInventory') + '</h3>' +
            '<div class="inventory-head">' +
              '<span class="inv-note">' + (c.inventory || []).length + ' / ' + (c.invLimit || 20) + '</span>' +
              '<button class="btn btn-sm btn-gold" id="inv-add">' + t('addToInventory') + '</button>' +
              '<button class="btn btn-sm" id="inv-more">' + t('moreSlots') + '</button>' +
            '</div>' +
            ((c.inventory || []).length
              ? '<div class="inv-grid">' + invSlots + '</div>'
              : '<p class="inv-note">' + t('invEmpty') + '</p>') +
          '</div>' +
        '</div>' +
      '</div>';
  }

  function chip(labelKey, value, extra) {
    return '<div class="combat-chip ' + (extra || '') + '"><span class="cc-label">' + t(labelKey) + '</span><span class="cc-value">' + Util.esc(value) + '</span></div>';
  }

  async function bindSheetEvents(c) {
    const body = document.getElementById('sheet-body');

    // ability check: d20 + modifier with cube animation
    body.querySelectorAll('.ability-box').forEach(box => {
      box.addEventListener('click', () => {
        const k = box.dataset.check;
        const m = Util.mod((c.abilities && c.abilities[k]) || 10);
        DiceUI.rollExpr('1D20' + (m >= 0 ? '+' : '') + m);
      });
    });

    // hp controls
    body.querySelectorAll('[data-hp]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const delta = parseInt(btn.dataset.hp, 10);
        let cur = Util.clamp((c.hpCur || 0) + delta, 0, c.hpMax || 0);
        c.hpCur = cur;
        await save(c);
        renderSheet();
      });
    });
    const tempInput = body.querySelector('#hp-temp-input');
    if (tempInput) tempInput.addEventListener('change', async () => {
      c.hpTemp = Util.clamp(parseInt(tempInput.value, 10) || 0, 0, 999);
      await save(c);
      renderSheet();
    });

    // inventory
    const addBtn = body.querySelector('#inv-add');
    if (addBtn) addBtn.addEventListener('click', async () => {
      Items.pickModal(async item => {
        const ch = await get(c.id);
        if (!ch) return;
        if (!ch.inventory) ch.inventory = [];
        if (ch.inventory.indexOf(item.id) < 0) {
          ch.inventory.push(item.id);
          await save(ch);
          renderSheet();
        }
      });
    });
    const moreBtn = body.querySelector('#inv-more');
    if (moreBtn) moreBtn.addEventListener('click', async () => {
      const ch = await get(c.id);
      if (!ch) return;
      ch.invLimit = (ch.invLimit || 20) + 10;
      await save(ch);
      renderSheet();
    });

    // inventory slots: fill icons lazily, open item on click, × removes
    const slots = body.querySelectorAll('.inv-slot');
    for (const slot of slots) {
      const iid = slot.dataset.inv;
      const item = await DB.get('items', iid);
      const bodyEl = slot.querySelector('.inv-body');
      if (item && !item.deleted) {
        if (item.icon) bodyEl.innerHTML = '<img src="' + item.icon + '" alt="">';
        else bodyEl.innerHTML = '<svg class="inv-ph" viewBox="0 0 24 24"><path d="M12 2 2 7l10 5 10-5-10-5Zm0 7.2L4.7 5.6 12 2l7.3 3.6L12 9.2ZM2 12l10 5 10-5M2 17l10 5 10-5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';
        slot.style.setProperty('--rc', 'var(--r-' + (item.rarity || 'common') + ')');
        const nameEl = document.createElement('span');
        nameEl.className = 'inv-name';
        nameEl.textContent = item.name || '';
        slot.appendChild(nameEl);
        slot.title = item.name || '';
        if (item.damage) slot.title += ' — ' + item.damage;
      } else {
        slot.classList.add('inv-empty-slot');
        slot.classList.remove('inv-slot');
        continue;
      }
      slot.addEventListener('click', e => {
        if (e.target.closest('.inv-x')) {
          e.stopPropagation();
          (async () => {
            const ch = await get(c.id);
            if (!ch) return;
            ch.inventory = (ch.inventory || []).filter(x => x !== iid);
            await save(ch);
            renderSheet();
          })();
          return;
        }
        Items.openDetail(iid);
      });
    }
  }

  /* ---------- init ---------- */
  function init() {
    document.getElementById('btn-add-char').addEventListener('click', () => openEditor(null));
    document.getElementById('char-form').addEventListener('submit', e => { e.preventDefault(); saveEditor(); });

    const box = document.getElementById('ce-portrait-box');
    const file = document.getElementById('ce-portrait');
    box.addEventListener('click', () => file.click());
    box.addEventListener('dragover', e => { e.preventDefault(); box.style.borderColor = 'var(--gold)'; });
    box.addEventListener('dragleave', () => box.style.borderColor = '');
    box.addEventListener('drop', e => {
      e.preventDefault(); box.style.borderColor = '';
      if (e.dataTransfer.files && e.dataTransfer.files[0]) handlePortrait(e.dataTransfer.files[0]);
    });
    file.addEventListener('change', () => {
      if (file.files && file.files[0]) handlePortrait(file.files[0]);
      file.value = '';
    });

    ABILITY_KEYS.forEach(k => {
      document.getElementById('ce-' + k).addEventListener('input', () => updateAbMod(k));
    });
  }

  async function handlePortrait(f) {
    const dataUrl = await Util.compressImage(f, 1024, { png: true });
    const img = document.getElementById('ce-portrait-img');
    img.src = dataUrl;
    img.classList.remove('hidden');
  }

  return {
    init, all, allInScope, get, save, remove,
    renderList, openEditor, openSheet, renderSheet,
    ABILITY_KEYS
  };
})();
