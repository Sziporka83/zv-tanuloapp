// Záróvizsga tanulóapp – kiszolgáló Azure App Service-hez.
// Csak akkor ad ki bármit, ha az App Service hitelesítés (GitHub) be van kapcsolva,
// és a belépett felhasználó szerepel az ALLOWED_USERS listában.
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = process.env.PORT || 8080;
const ALLOWED = (process.env.ALLOWED_USERS || '')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const FILES = new Set(['index.html', 'manifest.json', 'sw.js', 'icon-192.png', 'icon-512.png',
  'zv1.json', 'zv1q.json', 'zv1e.json', 'zv2.json']);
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
  if (!ALLOWED.length) return page(res, 503, 'Még nincs beállítva', '<p>Az ALLOWED_USERS alkalmazásbeállítás hiányzik, ezért az oldal semmit nem szolgál ki.</p>');
  const u = who(req);
  if (!u.idp) return page(res, 401, 'Bejelentkezés szükséges', '<p>A hitelesítés nincs bekapcsolva, vagy nem vagy bejelentkezve. <a href="/.auth/login/github">Belépés GitHubbal</a></p>');
  if (!u.names.some(n => ALLOWED.includes(n))) return page(res, 403, 'Nincs hozzáférésed', `<p>Ezzel a fiókkal nem léphetsz be (${esc(u.idp)}: ${esc(u.names[0] || '?')}). <a href="/.auth/logout">Kijelentkezés</a></p>`);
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
