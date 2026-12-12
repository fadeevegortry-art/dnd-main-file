/* util.js — shared helpers */
"use strict";

const Util = (() => {

  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function clamp(n, min, max) { n = Number(n) || 0; return Math.min(max, Math.max(min, n)); }

  function randInt(min, max) { // inclusive
    min = Math.ceil(min); max = Math.floor(max);
    return min + Math.floor(Math.random() * (max - min + 1));
  }

  function mod(score) { return Math.floor((Number(score || 10) - 10) / 2); }

  function fmtMod(n) { n = Number(n) || 0; return (n >= 0 ? '+' : '') + n; }

  function debounce(fn, ms) {
    let h = null;
    const d = (...args) => { clearTimeout(h); h = setTimeout(() => fn(...args), ms); };
    d.cancel = () => clearTimeout(h);
    return d;
  }

  function readFileAsDataURL(file) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.readAsDataURL(file);
    });
  }

  /**
   * Compress an image file to a dataURL fitting maxDim.
   * opts.png = true keeps PNG (alpha); otherwise JPEG with quality.
   */
  async function compressImage(file, maxDim, opts) {
    opts = opts || {};
    const raw = await readFileAsDataURL(file);
    try {
      const img = await loadImage(raw);
      let { naturalWidth: w, naturalHeight: h } = img;
      if (!w || !h) return raw;
      const scale = Math.min(1, maxDim / Math.max(w, h));
      w = Math.max(1, Math.round(w * scale));
      h = Math.max(1, Math.round(h * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const type = opts.png ? 'image/png' : 'image/jpeg';
      const quality = opts.quality != null ? opts.quality : 0.82;
      let out = canvas.toDataURL(type, quality);
      // if compression gained nothing and the source is small — keep the original
      if (out.length >= raw.length && raw.length < 500 * 1024) out = raw;
      return out;
    } catch (e) {
      return raw;
    }
  }

  function loadImage(src) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = rej;
      img.src = src;
    });
  }

  function download(filename, text, mime) {
    const blob = new Blob([text], { type: mime || 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }

  function utf8ToB64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    bytes.forEach(b => bin += String.fromCharCode(b));
    return btoa(bin);
  }

  function b64ToUtf8(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise((res, rej) => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        document.execCommand('copy');
        ta.remove(); res();
      } catch (e) { rej(e); }
    });
  }

  function el(tag, attrs, html) {
    const node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(k => node.setAttribute(k, attrs[k]));
    if (html != null) node.innerHTML = html;
    return node;
  }

  return { uid, esc, clamp, randInt, mod, fmtMod, debounce, compressImage, loadImage, download, utf8ToB64, b64ToUtf8, copyToClipboard, el, readFileAsDataURL };
})();
