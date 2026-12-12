/* ============================================================
   server.js — zero-dependency sync server for D&D Companion
   Run:  node server/server.js
   Serves the app (parent folder) on http://0.0.0.0:3000
   and exposes the sync API:
     POST /api/register, /api/login, /api/sync
     POST /api/sessions, /api/sessions/join, /api/sessions/leave, /api/sessions/delete
     GET  /api/sessions, /api/session/:code
     POST /api/session/sync
   ============================================================ */
"use strict";

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = parseInt(process.env.PORT, 10) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_FILE = path.join(__dirname, 'data.json');
const ROOT = path.resolve(__dirname, '..');
const BODY_LIMIT = 12 * 1024 * 1024; // 12 MB (portraits are embedded)

/* ---------- storage ---------- */
let db = { users: {}, tokens: {}, stores: {}, sessions: {} };
try { db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) { /* fresh */ }
if (!db.users) db.users = {};
if (!db.tokens) db.tokens = {};
if (!db.stores) db.stores = {};
if (!db.sessions) db.sessions = {};

let saveTimer = null;
function persist() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try { fs.writeFileSync(DATA_FILE, JSON.stringify(db)); }
    catch (e) { console.error('[data] save failed:', e.message); }
  }, 400);
}
function persistNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try { fs.writeFileSync(DATA_FILE, JSON.stringify(db)); } catch (e) { /* */ }
}
process.on('SIGINT', () => { persistNow(); process.exit(0); });
process.on('SIGTERM', () => { persistNow(); process.exit(0); });

/* ---------- helpers ---------- */
function send(res, status, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(status, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*'
  }, extraHeaders || {}));
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > BODY_LIMIT) { reject(new Error('too_large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (e) { reject(new Error('bad_json')); }
    });
    req.on('error', reject);
  });
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 32).toString('hex');
}

function newToken() {
  return crypto.randomBytes(24).toString('hex');
}

function authUser(req) {
  const h = req.headers['authorization'] || '';
  const m = /^Bearer\s+(.+)$/i.exec(h);
  if (!m) return null;
  const tok = db.tokens[m[1]];
  if (!tok || tok.expires < Date.now()) return null;
  return tok.user;
}

const USERNAME_RE = /^[a-zA-Z0-9_\-.]{3,24}$/;

/* ---------- entity sync (last-write-wins by updatedAt) ---------- */
function validEntity(e) {
  return e && typeof e.id === 'string' && typeof e.updatedAt === 'number';
}

function mergeInto(map, incoming, limit) {
  if (!Array.isArray(incoming)) return;
  let n = 0;
  for (const e of incoming) {
    if (n >= limit) break;
    if (!validEntity(e)) continue;
    n++;
    const cur = map[e.id];
    if (!cur || (e.updatedAt || 0) > (cur.updatedAt || 0)) {
      map[e.id] = e;
    }
  }
}

function changedSince(map, since) {
  return Object.values(map).filter(e => (e.updatedAt || 0) > (since || 0));
}

function ensureStore(user) {
  if (!db.stores[user]) db.stores[user] = { characters: {}, items: {} };
  return db.stores[user];
}

function genSessionCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 6; i++) code += alphabet[crypto.randomInt(alphabet.length)];
  } while (db.sessions[code]);
  return code;
}

function sessionSummary(code) {
  const s = db.sessions[code];
  return {
    code,
    name: s.name,
    owner: s.owner,
    created: s.created,
    members: Object.keys(s.members)
  };
}

/* ---------- API routes ---------- */
async function handleApi(req, res, url) {
  const route = url.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
      'Access-Control-Max-Age': '86400'
    });
    res.end();
    return;
  }

  if (route === '/api/ping' && req.method === 'GET') {
    return send(res, 200, { ok: true, serverTime: Date.now() });
  }

  if (route === '/api/register' && req.method === 'POST') {
    const body = await readBody(req);
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (!USERNAME_RE.test(username)) return send(res, 400, { error: 'bad_username' });
    if (password.length < 4 || password.length > 72) return send(res, 400, { error: 'bad_password' });
    if (db.users[username]) return send(res, 409, { error: 'user_exists' });
    const salt = crypto.randomBytes(16).toString('hex');
    db.users[username] = { salt, hash: hashPassword(password, salt), created: Date.now() };
    const token = newToken();
    db.tokens[token] = { user: username, expires: Date.now() + 90 * 24 * 3600 * 1000 };
    persist();
    return send(res, 200, { token, username });
  }

  if (route === '/api/login' && req.method === 'POST') {
    const body = await readBody(req);
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const u = db.users[username];
    if (!u || hashPassword(password, u.salt) !== u.hash) {
      return send(res, 401, { error: 'bad_credentials' });
    }
    const token = newToken();
    db.tokens[token] = { user: username, expires: Date.now() + 90 * 24 * 3600 * 1000 };
    persist();
    return send(res, 200, { token, username });
  }

  /* everything below requires auth */
  const user = authUser(req);
  if (!user) return send(res, 401, { error: 'unauthorized' });

  if (route === '/api/sync' && req.method === 'POST') {
    const body = await readBody(req);
    const store = ensureStore(user);
    mergeInto(store.characters, body.characters, 2000);
    mergeInto(store.items, body.items, 2000);
    persist();
    return send(res, 200, {
      serverTime: Date.now(),
      characters: changedSince(store.characters, body.lastSync),
      items: changedSince(store.items, body.lastSync)
    });
  }

  if (route === '/api/sessions' && req.method === 'GET') {
    const mine = Object.keys(db.sessions)
      .filter(code => db.sessions[code].members[user])
      .map(sessionSummary);
    return send(res, 200, mine);
  }

  if (route === '/api/sessions' && req.method === 'POST') {
    const body = await readBody(req);
    const name = String(body.name || 'Session').slice(0, 40);
    const code = genSessionCode();
    db.sessions[code] = {
      name, owner: user, created: Date.now(),
      members: {}, entities: { characters: {}, items: {} }
    };
    db.sessions[code].members[user] = { lastSeen: Date.now() };
    persist();
    return send(res, 200, { code, name });
  }

  const joinMatch = route === '/api/sessions/join' && req.method === 'POST';
  if (joinMatch) {
    const body = await readBody(req);
    const code = String(body.code || '').trim().toUpperCase();
    const s = db.sessions[code];
    if (!s) return send(res, 404, { error: 'no_session' });
    s.members[user] = { lastSeen: Date.now() };
    persist();
    return send(res, 200, { code, name: s.name, members: Object.keys(s.members) });
  }

  if (route === '/api/sessions/leave' && req.method === 'POST') {
    const body = await readBody(req);
    const code = String(body.code || '').trim().toUpperCase();
    const s = db.sessions[code];
    if (s && s.members[user]) { delete s.members[user]; persist(); }
    return send(res, 200, { ok: true });
  }

  if (route === '/api/sessions/delete' && req.method === 'POST') {
    const body = await readBody(req);
    const code = String(body.code || '').trim().toUpperCase();
    const s = db.sessions[code];
    if (!s) return send(res, 404, { error: 'no_session' });
    if (s.owner !== user) return send(res, 403, { error: 'not_owner' });
    delete db.sessions[code];
    persist();
    return send(res, 200, { ok: true });
  }

  if (route.indexOf('/api/session/') === 0 && req.method === 'GET') {
    const code = decodeURIComponent(route.slice('/api/session/'.length)).trim().toUpperCase();
    const s = db.sessions[code];
    if (!s) return send(res, 404, { error: 'no_session' });
    if (!s.members[user]) return send(res, 403, { error: 'not_a_member' });
    return send(res, 200, {
      code, name: s.name, owner: s.owner,
      members: Object.keys(s.members).map(name => ({ name, lastSeen: s.members[name].lastSeen }))
    });
  }

  if (route === '/api/session/sync' && req.method === 'POST') {
    const body = await readBody(req);
    const code = String(body.code || '').trim().toUpperCase();
    const s = db.sessions[code];
    if (!s) return send(res, 404, { error: 'no_session' });
    if (!s.members[user]) return send(res, 403, { error: 'not_a_member' });
    s.members[user] = { lastSeen: Date.now() };
    mergeInto(s.entities.characters, body.characters, 2000);
    mergeInto(s.entities.items, body.items, 2000);
    persist();
    return send(res, 200, {
      serverTime: Date.now(),
      characters: changedSince(s.entities.characters, body.lastSync),
      items: changedSince(s.entities.items, body.lastSync)
    });
  }

  return send(res, 404, { error: 'no_route' });
}

/* ---------- static files ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8'
};

function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/' || p === '') p = '/index.html';
  const filePath = path.normalize(path.join(ROOT, p));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      // SPA fallback
      fs.readFile(path.join(ROOT, 'index.html'), (err2, index) => {
        if (err2) { res.writeHead(404); res.end('Not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
        res.end(index);
      });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const cache = ['.html', '.js', '.css', '.webmanifest'].indexOf(ext) >= 0 ? 'no-cache' : 'public, max-age=3600';
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cache });
    res.end(data);
  });
}

/* ---------- server ---------- */
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  if (url.pathname.indexOf('/api/') === 0) {
    handleApi(req, res, url).catch(e => {
      const msg = String(e && e.message || e);
      if (msg === 'too_large') return send(res, 413, { error: 'too_large' });
      if (msg === 'bad_json') return send(res, 400, { error: 'bad_json' });
      console.error('[api]', msg);
      send(res, 500, { error: 'server_error' });
    });
  } else {
    serveStatic(req, res, url);
  }
});

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  D&D Companion sync server');
  console.log('  -------------------------');
  console.log('  App + API:  http://localhost:' + PORT);
  console.log('  On LAN:     http://<this-pc-ip>:' + PORT + '   (for phones at the table)');
  console.log('  Data file:  ' + DATA_FILE);
  console.log('');
});
