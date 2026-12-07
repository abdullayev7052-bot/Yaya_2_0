// Yaya — the web app's service worker (desktop Yaya.exe, the browser tester).
// Makes the app open and work with no internet, and fast on a slow one:
//  * the app's own files (hashed bundles, fonts, icons) are kept on the device and served
//    from there; the page itself is asked from the server first (2.5 s), else the kept copy;
//  * product / person photos and the logo come from the device, refreshed in the background;
//  * every other GET of the API is asked from the server first; its answer is kept per person,
//    and with no internet (or no answer within 8 s) the last kept answer is shown.
// Documents made with no internet wait in the app's own outbox and go out when it is back.
const VERSION = 'yaya-sw-1';
const SHELL = `${VERSION}-shell`;
const STATIC = `${VERSION}-static`;
const IMG = `${VERSION}-img`;
const API = `${VERSION}-api`;
const KEEP = [SHELL, STATIC, IMG, API];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/app/'])).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const timeout = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms));
// the person a request is made for (from the token), so one person never sees another's kept answers
function who(req) {
  const a = req.headers.get('authorization') || '';
  const t = a.startsWith('Bearer ') ? a.slice(7) : '';
  try { return t ? String(JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).uid ?? 0) : '0'; } catch { return '0'; }
}
const keyOf = (req, u) => `${req.url}${req.url.includes('?') ? '&' : '?'}__u=${u}`;

async function shell(req) {
  const c = await caches.open(SHELL);
  // the page is kept fresh even when the server is slower than 2.5 s: the answer still lands in
  // the cache when it comes (before, a slow server kept the old page — and an old version — forever)
  const net = fetch(req, { cache: 'no-store' }).then((res) => { if (res.ok) c.put('/app/', res.clone()); return res; });
  try {
    return await Promise.race([net, timeout(2500)]);
  } catch {
    return (await c.match('/app/')) || (await c.match(req)) || (await net.catch(() => null)) || Response.error();
  }
}
async function cacheFirst(req, name) {
  const c = await caches.open(name);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) c.put(req, res.clone());
  return res;
}
async function staleWhileRevalidate(req, name) {
  const c = await caches.open(name);
  const hit = await c.match(req);
  const fresh = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => null);
  return hit || (await fresh) || Response.error();
}
async function api(req) {
  const c = await caches.open(API);
  const key = keyOf(req, who(req));
  try {
    const res = await Promise.race([fetch(req), timeout(8000)]);
    if (res.ok && (res.headers.get('content-type') || '').includes('json')) c.put(key, res.clone());
    return res;
  } catch (e) {
    const hit = await c.match(key);
    if (hit) {
      const h = new Headers(hit.headers);
      h.set('x-yaya-offline', '1');
      return new Response(await hit.blob(), { status: hit.status, headers: h });
    }
    throw e;
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const p = url.pathname;
  if (req.mode === 'navigate' && p.startsWith('/app')) { e.respondWith(shell(req)); return; }
  if (p.startsWith('/app/_expo/') || p.startsWith('/app/assets/') || p === '/app/favicon.ico') { e.respondWith(cacheFirst(req, STATIC)); return; }
  if (p.startsWith('/api/public/img/') || p.startsWith('/api/public/logo')) { e.respondWith(staleWhileRevalidate(req, IMG)); return; }
  if (p.startsWith('/api/') && !p.startsWith('/api/auth/')) { e.respondWith(api(req)); }
});
