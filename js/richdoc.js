/* richdoc.js — rich-text editor with inline images + HTML sanitizer */
"use strict";

const RichDoc = (() => {

  const ALLOWED_TAGS = new Set(['P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'UL', 'OL', 'LI', 'DIV', 'IMG']);
  const ALLOWED_ATTRS = { IMG: ['src', 'alt'] };

  function cleanNode(node) {
    const tag = node.tagName;
    if (!ALLOWED_TAGS.has(tag)) {
      Array.from(node.children).forEach(cleanNode);
      const parent = node.parentNode;
      if (!parent) return;
      while (node.firstChild) parent.insertBefore(node.firstChild, node);
      parent.removeChild(node);
      return;
    }
    Array.from(node.attributes).forEach(a => {
      const ok = (ALLOWED_ATTRS[tag] || []).includes(a.name);
      if (!ok) node.removeAttribute(a.name);
    });
    if (tag === 'IMG') {
      const src = node.getAttribute('src') || '';
      if (!/^data:image\//i.test(src)) { node.remove(); return; }
    }
    Array.from(node.children).forEach(cleanNode);
  }

  function sanitize(html) {
    try {
      const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
      Array.from(doc.body.children).forEach(cleanNode);
      return doc.body.innerHTML;
    } catch (e) { return ''; }
  }

  const ICON_BOLD = '<svg viewBox="0 0 24 24"><path d="M7 4h6a4 4 0 0 1 0 8H7zm0 8h7a4 4 0 0 1 0 8H7z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
  const ICON_ITALIC = '<svg viewBox="0 0 24 24"><path d="M10 4h8M6 20h8M14 4l-6 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  const ICON_IMG = '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="8.5" cy="10" r="1.6" fill="currentColor"/><path d="M5 17l5-5 4 4 3-3 4 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>';

  function createEditor(mount, opts) {
    opts = opts || {};
    mount.innerHTML = '';

    const toolbar = document.createElement('div');
    toolbar.className = 'rich-toolbar';

    const ed = document.createElement('div');
    ed.className = 'rich-editor';
    ed.setAttribute('contenteditable', 'true');
    ed.setAttribute('data-placeholder', opts.placeholder || '');

    const bBtn = document.createElement('button');
    bBtn.type = 'button'; bBtn.className = 'icon-btn'; bBtn.title = 'Bold'; bBtn.innerHTML = ICON_BOLD;
    bBtn.addEventListener('click', () => { ed.focus(); document.execCommand('bold'); });

    const iBtn = document.createElement('button');
    iBtn.type = 'button'; iBtn.className = 'icon-btn'; iBtn.title = 'Italic'; iBtn.innerHTML = ICON_ITALIC;
    iBtn.addEventListener('click', () => { ed.focus(); document.execCommand('italic'); });

    const imgBtn = document.createElement('button');
    imgBtn.type = 'button'; imgBtn.className = 'icon-btn'; imgBtn.title = 'Insert image';
    imgBtn.innerHTML = ICON_IMG;

    const fileInput = document.createElement('input');
    fileInput.type = 'file'; fileInput.accept = 'image/*';
    fileInput.style.display = 'none';
    imgBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const f = fileInput.files && fileInput.files[0];
      if (!f) return;
      try {
        const dataUrl = await Util.compressImage(f, 1100, { quality: 0.85 });
        ed.focus();
        document.execCommand('insertImage', false, dataUrl);
      } catch (e) { /* ignore */ }
      fileInput.value = '';
    });

    toolbar.appendChild(bBtn);
    toolbar.appendChild(iBtn);
    toolbar.appendChild(imgBtn);

    mount.appendChild(toolbar);
    mount.appendChild(ed);
    mount.appendChild(fileInput);

    ed.innerHTML = opts.value ? sanitize(opts.value) : '';

    // paste as plain text to keep content clean
    ed.addEventListener('paste', e => {
      e.preventDefault();
      const dt = e.clipboardData || window.clipboardData;
      const text = dt ? dt.getData('text/plain') : '';
      if (text) document.execCommand('insertText', false, text);
    });

    return {
      el: ed,
      getHTML: () => sanitize(ed.innerHTML),
      setHTML: html => { ed.innerHTML = sanitize(html || ''); },
      focus: () => ed.focus()
    };
  }

  return { sanitize, createEditor };
})();
