/* items.js — artifact library: list, editor (icon, rarity, dice damage), detail, picker */
"use strict";

const Items = (() => {

  const TYPES = ['weapon', 'armor', 'potion', 'wondrous', 'other'];
  const RARITIES = ['common', 'uncommon', 'rare', 'veryRare', 'legendary'];
  let editorRich = null;

  /* ---------- shared CRUD ---------- */
  async function all() { return (await DB.all('items')).filter(i => !i.deleted); }
  async function allInScope(scope) {
    const list = await all();
    return scope === 'user' ? list.filter(i => !i.sessionId) : list.filter(i => i.sessionId === scope);
  }
  async function get(id) { return DB.get('items', id); }

  async function save(item) {
    item.updatedAt = Date.now();
    item._d = true;
    await DB.put('items', item);
    Sync.markDirty(item.sessionId || 'user');
    return item;
  }

  function newItem() {
    return {
      id: Util.uid(),
      name: '', type: 'weapon', rarity: 'common', damage: '',
      icon: '', desc: '',
      sessionId: null,
      updatedAt: 0
    };
  }

  /* ---------- list ---------- */
  async function renderList() {
    const grid = document.getElementById('items-grid');
    const empty = document.getElementById('items-empty');
    const list = (await allInScope('user')).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    grid.innerHTML = '';
    empty.classList.toggle('hidden', list.length > 0);

    list.forEach(i => {
      const card = document.createElement('div');
      card.className = 'item-card';
      card.style.setProperty('--rc', 'var(--r-' + (i.rarity || 'common') + ')');

      const imgHtml = i.icon
        ? '<img class="card-img" src="' + i.icon + '" alt="">'
        : '<div class="card-img-ph"><svg viewBox="0 0 24 24"><path d="M12 2 2 7l10 5 10-5-10-5Zm0 7.2L4.7 5.6 12 2l7.3 3.6L12 9.2ZM2 12l10 5 10-5M2 17l10 5 10-5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg></div>';

      const menu = '<div class="card-menu">' +
        '<button class="icon-btn" data-act="edit" title="' + Util.esc(t('edit')) + '"><svg viewBox="0 0 24 24"><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg></button>' +
        '<button class="icon-btn" data-act="del" title="' + Util.esc(t('delete')) + '"><svg viewBox="0 0 24 24"><path d="M5 7h14M9 7V5h6v2m-8 0 1 13h8l1-13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
        '</div>';

      card.innerHTML = menu + imgHtml +
        '<div class="card-info">' +
        '<div class="card-name">' + Util.esc(i.name || '—') + '</div>' +
        '<div style="margin-top:.25rem">' +
        '<span class="rarity-chip">' + t('rar' + upperFirst(i.rarity || 'common')) + '</span>' +
        (i.damage ? '<span class="dmg-chip">⛶ ' + Util.esc(i.damage.toUpperCase()) + '</span>' : '') +
        '</div>' +
        '</div>';

      card.addEventListener('click', e => {
        const btn = e.target.closest('[data-act]');
        if (btn) {
          e.stopPropagation();
          if (btn.dataset.act === 'edit') openEditor(i.id);
          else remove(i.id);
          return;
        }
        openDetail(i.id);
      });
      grid.appendChild(card);
    });
  }

  function upperFirst(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }

  /* ---------- editor ---------- */
  async function openEditor(id) {
    App.state.editingItemId = id || null;
    const item = id ? (await get(id)) : newItem();
    if (!item) return;

    document.getElementById('ie-title').textContent = id ? t('editItem') : t('newItem');
    document.getElementById('ie-name').value = item.name || '';
    document.getElementById('ie-type').value = TYPES.indexOf(item.type) >= 0 ? item.type : 'weapon';
    document.getElementById('ie-rarity').value = RARITIES.indexOf(item.rarity) >= 0 ? item.rarity : 'common';
    document.getElementById('ie-damage').value = item.damage || '';
    validateDamageField();

    const img = document.getElementById('ie-icon-img');
    if (item.icon) { img.src = item.icon; img.classList.remove('hidden'); }
    else { img.removeAttribute('src'); img.classList.add('hidden'); }

    editorRich = RichDoc.createEditor(document.getElementById('ie-desc-mount'), { value: item.desc || '' });
    App.showScreen('itemEdit');
  }

  function validateDamageField() {
    const input = document.getElementById('ie-damage');
    const status = document.getElementById('ie-damage-status');
    const v = input.value.trim();
    if (!v) { status.textContent = ''; status.className = 'damage-status'; return true; }
    const res = Dice.validate(v);
    if (res.ok) {
      status.textContent = t('damageOk');
      status.className = 'damage-status ok';
      return true;
    }
    status.textContent = t('damageInvalid');
    status.className = 'damage-status err';
    return false;
  }

  async function saveEditor() {
    const id = App.state.editingItemId;
    const item = id ? (await get(id)) : newItem();
    if (!item) return;

    const name = document.getElementById('ie-name').value.trim();
    if (!name) { App.toast(t('nameRequired'), 'err'); return; }
    const damage = document.getElementById('ie-damage').value.trim().toUpperCase();
    if (damage && !Dice.validate(damage).ok) { App.toast(t('damageInvalid'), 'err'); return; }

    item.name = name;
    item.type = document.getElementById('ie-type').value;
    item.rarity = document.getElementById('ie-rarity').value;
    item.damage = damage;
    const img = document.getElementById('ie-icon-img');
    if (!img.classList.contains('hidden')) item.icon = img.getAttribute('src') || '';
    if (editorRich) item.desc = editorRich.getHTML();

    await save(item);
    App.toast(t('itemSaved'));
    App.back();
  }

  async function remove(id) {
    const item = await get(id);
    if (!item) return;
    const ok = await App.confirmDialog(t('deleteItemTitle'), t('deleteItemText', { name: item.name }));
    if (!ok) return;
    item.deleted = true;
    item._d = true;
    item.updatedAt = Date.now();
    item.icon = '';
    item.desc = '';
    await DB.put('items', item);
    Sync.markDirty(item.sessionId || 'user');
    renderList();
  }

  /* ---------- detail modal ---------- */
  async function openDetail(id) {
    const item = await get(id);
    if (!item || item.deleted) return;

    const dmgBtn = item.damage
      ? '<button class="btn btn-gold" id="det-roll">' + t('rollBtn') + ' ' + Util.esc(item.damage) + '</button>'
      : '';

    const html =
      '<h3 style="color:var(--r-' + (item.rarity || 'common') + ')">' + Util.esc(item.name || '') + '</h3>' +
      '<p class="section-note">' + t('rar' + upperFirst(item.rarity || 'common')) + ' • ' +
      t('typ' + upperFirst(item.type || 'other')) +
      (item.damage ? ' • ' + t('fieldDamage') + ': <b>' + Util.esc(item.damage) + '</b>' : '') + '</p>' +
      (item.icon ? '<img src="' + item.icon + '" alt="" style="max-width:180px;max-height:180px;object-fit:contain;border-radius:8px;border:1px solid var(--gold-line);display:block;margin:.4rem auto .8rem">' : '') +
      '<div class="sheet-desc">' + (RichDoc.sanitize(item.desc || '') || '') + '</div>' +
      '<div class="form-actions modal-actions-end">' +
      dmgBtn +
      '<button class="btn" data-close>' + t('close') + '</button>' +
      '</div>';

    const modal = App.openModal(html);
    const rollBtn = modal.querySelector('#det-roll');
    if (rollBtn) rollBtn.addEventListener('click', () => {
      DiceUI.rollExpr(item.damage);
    });
    modal.querySelector('[data-close]').addEventListener('click', App.closeModal);
  }

  /* ---------- picker modal (for inventory) ---------- */
  async function pickModal(onPick) {
    const list = (await allInScope('user')).sort((a, b) => a.name.localeCompare(b.name));
    let html = '<h3>' + t('pickItemTitle') + '</h3>';
    if (!list.length) {
      html += '<p class="section-note">' + t('pickItemEmpty') + '</p>' +
        '<div class="form-actions modal-actions-end"><button class="btn" data-close>' + t('close') + '</button></div>';
      const m = App.openModal(html);
      m.querySelector('[data-close]').addEventListener('click', App.closeModal);
      return;
    }
    html += '<div class="inv-grid" style="grid-template-columns:repeat(auto-fill,minmax(80px,1fr))">';
    list.forEach(i => {
      html += '<div class="inv-slot" data-pick="' + i.id + '" style="--rc:var(--r-' + (i.rarity || 'common') + ')">' +
        (i.icon ? '<img src="' + i.icon + '" alt="">' :
          '<svg class="inv-ph" viewBox="0 0 24 24"><path d="M12 2 2 7l10 5 10-5-10-5Zm0 7.2L4.7 5.6 12 2l7.3 3.6L12 9.2ZM2 12l10 5 10-5M2 17l10 5 10-5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>') +
        '<span class="inv-name">' + Util.esc(i.name || '') + '</span></div>';
    });
    html += '</div><div class="form-actions modal-actions-end"><button class="btn" data-close>' + t('cancel') + '</button></div>';

    const modal = App.openModal(html);
    modal.querySelectorAll('[data-pick]').forEach(slot => {
      slot.addEventListener('click', async () => {
        App.closeModal();
        const item = await get(slot.dataset.pick);
        if (item) onPick(item);
      });
    });
    modal.querySelector('[data-close]').addEventListener('click', App.closeModal);
  }

  /* ---------- init ---------- */
  function init() {
    document.getElementById('btn-add-item').addEventListener('click', () => openEditor(null));
    document.getElementById('item-form').addEventListener('submit', e => { e.preventDefault(); saveEditor(); });

    const dmgInput = document.getElementById('ie-damage');
    dmgInput.addEventListener('input', validateDamageField);
    dmgInput.addEventListener('change', validateDamageField);
    document.getElementById('ie-damage-test').addEventListener('click', () => {
      const v = dmgInput.value.trim();
      if (v && Dice.validate(v).ok) DiceUI.rollExpr(v);
      else App.toast(t('damageInvalid'), 'err');
    });

    const box = document.getElementById('ie-icon-box');
    const file = document.getElementById('ie-icon');
    box.addEventListener('click', () => file.click());
    file.addEventListener('change', async () => {
      if (file.files && file.files[0]) {
        const dataUrl = await Util.compressImage(file.files[0], 300, { png: true });
        const img = document.getElementById('ie-icon-img');
        img.src = dataUrl;
        img.classList.remove('hidden');
      }
      file.value = '';
    });
  }

  return { init, all, allInScope, get, save, remove, renderList, openEditor, openDetail, pickModal, TYPES, RARITIES };
})();
