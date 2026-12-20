// The real Yaya server, running inside the page on a sample base.
import { Buffer } from 'buffer';
globalThis.Buffer ??= Buffer;
const D = /20\d\d-\d\d-\d\d/g;
const SEED_DAY = '2026-12-20';
const day = () => new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
// the sample's "today" becomes the real today: every date in the base moves by the same days
function shift(db, days) {
  if (!days) return;
  const raw = db.raw; const memo = new Map();
  const mv = (d, n) => { const k = d + n; let v = memo.get(k); if (!v) { const t = Date.parse(`${d}T00:00:00Z`); v = Number.isNaN(t) ? d : new Date(t + n * 864e5).toISOString().slice(0, 10); memo.set(k, v); } return v; };
  const FAR = 14610; // forty years on and back, so that a moved day never meets an unmoved one
  raw.create_function('d_far', (s) => (typeof s === 'string' ? s.replace(D, (d) => mv(d, FAR)) : s));
  raw.create_function('d_back', (s) => (typeof s === 'string' ? s.replace(D, (d) => mv(d, days - FAR)) : s));
  raw.exec('PRAGMA foreign_keys = OFF; BEGIN');
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
    const cols = db.prepare(`PRAGMA table_info("${name}")`).all().filter((c) => /TEXT|CHAR|^$/i.test(c.type)).map((c) => c.name);
    for (const c of cols) { const w = `WHERE "${c}" GLOB '*20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'`; for (const f of ['d_far', 'd_back']) raw.exec(`UPDATE "${name}" SET "${c}" = ${f}("${c}") ${w}`); }
  }
  raw.exec('COMMIT; PRAGMA foreign_keys = ON');
}
let db; let app; let dayNow;
// the changes live in this browser until the day ends or "Qaytadan" is pressed
const idb = (mode, fn) => new Promise((res) => {
  try {
    const o = indexedDB.open('yaya-namuna', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('s');
    o.onerror = () => res(null);
    o.onsuccess = () => { try { const t = o.result.transaction('s', mode); const q = fn(t.objectStore('s')); t.oncomplete = () => { res(q?.result ?? null); o.result.close(); }; t.onerror = () => res(null); t.onabort = () => res(null); } catch { res(null); } };
  } catch { res(null); }
});
let timer = null; let dirty = false;
const save = () => { clearTimeout(timer); timer = setTimeout(async () => { if (!dirty) return; dirty = false; const bytes = db.serialize(); await idb('readwrite', (s) => s.put({ day: dayNow, v: __BUILD__, bytes }, 'db')); }, 2500); };

export async function start(seedBytes, { fresh = false } = {}) {
  const { openDb } = await import('yaya/db/index.js');
  const { buildApp } = await import('yaya/app.js');
  const { runChecks } = await import('yaya/erp/watch.js');
  dayNow = day();
  const kept = fresh ? null : await idb('readonly', (s) => s.get('db'));
  const use = kept && kept.day === dayNow && kept.v === __BUILD__ ? kept.bytes : null;
  if (db) { try { db.close(); } catch { /* gone */ } }
  globalThis.__DEMO_DB = use ?? seedBytes.slice();
  db = openDb(':memory:');
  if (!use) shift(db, Math.round((Date.parse(dayNow) - Date.parse(SEED_DAY)) / 864e5));
  app = buildApp({ db, jwtSecret: 'namuna', rateLimit: false });
  await app.ready();
  clearInterval(start.t); start.t = setInterval(() => { try { runChecks(db); } catch { /* next time */ } }, 60000);
  if (fresh) await idb('readwrite', (s) => s.delete('db'));
  return { kept: !!use };
}
export async function request({ method, url, headers, body }) {
  const r = await app.inject({ method, url, headers, payload: body ?? undefined });
  if (method !== 'GET') { dirty = true; save(); }
  return { status: r.statusCode, headers: r.headers, body: r.rawPayload };
}
export async function signIn(login) {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { login, password: 'namuna', deviceId: `namuna-${login}`, client: 'app' } });
  if (r.statusCode !== 200) throw new Error(r.body);
  return r.json();
}
export const sql = (q) => db.prepare(q).all();
export const errors = () => globalThis.__demoErrors ?? [];
