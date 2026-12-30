// Záróvizsga tanulóapp – kiszolgáló Azure App Service-hez.
// Csak akkor ad ki bármit, ha az App Service hitelesítés (GitHub) be van kapcsolva,
// és a belépett felhasználó szerepel az ALLOWED_USERS listában.
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
// A haladás a telepített mappán kívül tárolódik, így az újratelepítés nem törli.
const DATA_DIR = process.env.DATA_DIR || (fs.existsSync('/home/site') ? '/home/data/zv-tanuloapp' : path.join(__dirname, '.data'));
fs.mkdirSync(DATA_DIR, { recursive: true });

function mergeDoc(key, a, b) {
  if (!a) return b; if (!b) return a;
  const [n, o] = (a.u || 0) >= (b.u || 0) ? [a, b] : [b, a];
  if (!n.d || !o.d) return n;
  if (key === 'log') {
    const days = { ...(o.d.days || {}) };
    for (const [k, v] of Object.entries(n.d.days || {})) {
      const w = days[k] || {};
      days[k] = { r: Math.max(v.r || 0, w.r || 0), q: Math.max(v.q || 0, w.q || 0), c: Math.max(v.c || 0, w.c || 0) };
    }
    return { u: n.u, d: { ...n.d, days } };
  }
  if (key.startsWith('t_')) {
    const better = (x, y) => (x.lr || 0) !== (y.lr || 0) ? (x.lr || 0) > (y.lr || 0) : (x.reps || 0) > (y.reps || 0);
    const om = new Map((o.d.cards || []).map(c => [c.id, c]));
    const cards = (n.d.cards || []).map(c => { const p = om.get(c.id); return p && better(p, c) ? p : c; });
    for (const c of o.d.cards || []) if (!cards.some(x => x.id === c.id) && (c.lr || 0) > (n.u || 0)) cards.push(c);
    return { u: n.u, d: { ...n.d, cards } };
  }
  return n;
}
const okKey = k => k === 'meta' || k === 'log' || /^t_[A-Za-z0-9_-]{1,64}$/.test(k);
const fileOf = user => path.join(DATA_DIR, user.replace(/[^a-z0-9_-]/g, '_') + '.json');
function readStore(user) {
  try { return JSON.parse(fs.readFileSync(fileOf(user), 'utf8')); } catch (e) { return { docs: {} }; }
}
const locks = new Map();
function withLock(user, fn) {
  const prev = locks.get(user) || Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(user, next.catch(() => {}));
  return next;
}
function writeStore(user, st) {
  const f = fileOf(user), tmp = f + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(st));
  fs.renameSync(tmp, f);
}
function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function api(req, res, user) {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/api/sync') return json(res, 404, { error: 'not_found' });
  if (req.method === 'GET') {
    const since = +url.searchParams.get('since') || 0;
    const st = readStore(user), docs = {};
    for (const [k, v] of Object.entries(st.docs)) if ((v.s || 0) > since) docs[k] = { u: v.u, d: v.d };
    return json(res, 200, { docs, now: Date.now() });
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'method' });
  let body = '', size = 0;
  req.on('data', ch => { size += ch.length; if (size > 20e6) { req.destroy(); } else body += ch; });
  req.on('end', () => withLock(user, () => {
    let inc;
    try { inc = JSON.parse(body).docs || {}; } catch (e) { return json(res, 400, { error: 'json' }); }
    const st = readStore(user), now = Date.now(), out = {};
    for (const [k, v] of Object.entries(inc)) {
      if (!okKey(k) || !v || typeof v.u !== 'number') continue;
      const m = mergeDoc(k, st.docs[k], { u: v.u, d: v.d === undefined ? null : v.d });
      st.docs[k] = { u: m.u, d: m.d, s: now };
      out[k] = { u: m.u, d: m.d };
    }
    try { writeStore(user, st); } catch (e) { return json(res, 500, { error: 'write' }); }
    json(res, 200, { docs: out, now });
  }));
}
const PORT = process.env.PORT || 8080;
const ALLOWED = (process.env.ALLOWED_USERS || '')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const FILES = new Set(['index.html', 'manifest.json', 'sw.js', 'icon-192.png', 'icon-512.png',
  'zv1.json', 'zv1q.json', 'zv1e.json', 'zv2.json', 'zv5.json', 'zv5c.json']);
const TYPES = { '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.png': 'image/png' };

function who(req) {
  const idp = String(req.headers['x-ms-client-principal-idp'] || '').toLowerCase();
  const names = new Set();
  const n = req.headers['x-ms-client-principal-name'];
  if (n) names.add(String(n).toLowerCase());
  const id = req.headers['x-ms-client-principal-id'];
  if (id) names.add(String(id).toLowerCase());
  try {
    const p = JSON.parse(Buffer.from(String(req.headers['x-ms-client-principal'] || ''), 'base64').toString('utf8'));
    for (const c of p.claims || []) if (/login|name|nameidentifier/i.test(c.typ || '')) names.add(String(c.val).toLowerCase());
  } catch (e) {}
  return { idp, names: [...names] };
}

function page(res, code, title, body) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<!DOCTYPE html><html lang="hu"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:system-ui;max-width:560px;margin:15vh auto;padding:0 20px;line-height:1.5"><h1>${title}</h1>${body}</body></html>`);
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

http.createServer((req, res) => {
  // Az app telepítéséhez (Android) a manifest és az ikonok belépés nélkül is elérhetők; jegyzetet nem tartalmaznak.
  const PUBLIC = new Set(['/manifest.json', '/icon-192.png', '/icon-512.png']);
  const pth = (req.url || '/').split('?')[0];
  if (PUBLIC.has(pth)) {
    return fs.readFile(path.join(ROOT, pth.slice(1)), (err, data) => {
      if (err) return page(res, 404, 'Nincs ilyen fájl', '');
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(pth)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=3600' });
      res.end(data);
    });
  }
  if (!ALLOWED.length && (req.url || '').startsWith('/api/')) return json(res, 503, { error: 'not_configured' });
  if (!ALLOWED.length) return page(res, 503, 'Még nincs beállítva', '<p>Az ALLOWED_USERS alkalmazásbeállítás hiányzik, ezért az oldal semmit nem szolgál ki.</p>');
  const u = who(req);
  if (!u.idp && (req.url || '').startsWith('/api/')) return json(res, 401, { error: 'login' });
  if (!u.idp) return page(res, 401, 'Bejelentkezés szükséges', '<p>A hitelesítés nincs bekapcsolva, vagy nem vagy bejelentkezve. <a href="/.auth/login/github">Belépés GitHubbal</a></p>');
  const me = u.names.find(n => ALLOWED.includes(n));
  if (!me) { if ((req.url || '').startsWith('/api/')) return json(res, 403, { error: 'forbidden' }); return page(res, 403, 'Nincs hozzáférésed', `<p>Ezzel a fiókkal nem léphetsz be (${esc(u.idp)}: ${esc(u.names[0] || '?')}). <a href="/.auth/logout">Kijelentkezés</a></p>`); }
  if ((req.url || '').startsWith('/api/')) return api(req, res, me);
  let p = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '');
  if (!p) p = 'index.html';
  if (!FILES.has(p)) return page(res, 404, 'Nincs ilyen oldal', '<p><a href="/">Vissza az apphoz</a></p>');
  fs.readFile(path.join(ROOT, p), (err, data) => {
    if (err) return page(res, 500, 'Hiba', '<p>Nem sikerült beolvasni a fájlt.</p>');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream',
      'Cache-Control': p === 'sw.js' || p === 'index.html' ? 'no-cache' : 'public, max-age=300' });
    res.end(data);
  });
}).listen(PORT, () => console.log('zv-tanuloapp listening on ' + PORT));
