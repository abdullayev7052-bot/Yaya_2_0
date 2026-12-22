// Avto yangilanish of the Yaya Agent app (2026-12-22), with no paid service: this server is the
// update host of expo-updates (Expo Updates protocol 1).
// - Every deploy builds the app's JS for Android (Dockerfile → AGENT_OTA_DIR: metadata.json, the
//   bundle, its assets, expoconfig.json with runtimeVersion, agent.json). A phone whose APK has the
//   same runtime (the same native parts) gets it on its next start, in the background, and runs it
//   from the start after.
// - A phone with another runtime (its APK lacks a native part the new JS needs) gets nothing and is
//   offered the new APK instead ("Yangi versiya bor"): the GitHub release agent-<runtime>, made by
//   .github/workflows/android-agent.yml, once it exists.
// - The leader can stop sending (off) or send every phone back to the JS inside its APK (embedded).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { getSetting, setSetting } from './settings.js';
import { StockError } from './erp/stock.js';
import { agentIds } from './erp/sales.js';

export const OTA_DIR = () => process.env.AGENT_OTA_DIR ?? '';
const REPO = () => process.env.GITHUB_REPO ?? 'abdullayev7052-bot/Yaya_2_0';
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ttf: 'font/ttf', otf: 'font/otf', json: 'application/json', mp3: 'audio/mpeg', wav: 'audio/wav' };

let cache = { key: null, ota: null };
// the update this deploy carries, or null (no build / built for nothing)
export function currentOta(dir = OTA_DIR()) {
  const meta = dir && join(dir, 'metadata.json');
  if (!meta || !existsSync(meta) || !existsSync(join(dir, 'expoconfig.json'))) return null;
  const key = `${dir}|${statSync(meta).mtimeMs}`;
  if (cache.key === key) return cache.ota;
  let ota = null;
  try {
    const m = JSON.parse(readFileSync(meta, 'utf8')).fileMetadata?.android;
    const config = JSON.parse(readFileSync(join(dir, 'expoconfig.json'), 'utf8'));
    const agent = existsSync(join(dir, 'agent.json')) ? JSON.parse(readFileSync(join(dir, 'agent.json'), 'utf8')) : {};
    if (m?.bundle && config.runtimeVersion) {
      const file = (p, ext) => {
        const path = String(p).split('\\').join('/');
        const buf = readFileSync(join(dir, path));
        return { path, size: buf.length, ext, hash: createHash('sha256').update(buf).digest('base64url'), key: createHash('md5').update(buf).digest('hex') };
      };
      const bundle = file(m.bundle, 'bundle');
      const assets = (m.assets ?? []).map((a) => file(a.path, a.ext));
      const h = createHash('sha256').update(config.runtimeVersion).update(bundle.hash).update(assets.map((a) => a.hash).join()).digest('hex');
      const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
      ota = { id, runtime: config.runtimeVersion, version: config.version ?? agent.version ?? null, versionCode: agent.versionCode ?? null,
        createdAt: new Date(statSync(meta).mtimeMs).toISOString(), bundle, assets, config, size: bundle.size + assets.reduce((s, a) => s + a.size, 0) };
    }
  } catch { ota = null; }
  cache = { key, ota };
  return ota;
}

// 'on' (send it), 'off' (send nothing new), 'embedded' (every phone back to its APK's own JS)
export const otaMode = (db) => { const v = getSetting(db, 'ota_mode'); return ['off', 'embedded'].includes(v) ? v : 'on'; };
export function setOtaMode(db, mode) {
  if (!['on', 'off', 'embedded'].includes(mode)) throw new StockError("Holat noto'g'ri");
  setSetting(db, 'ota_mode', mode);
  if (mode === 'embedded') setSetting(db, 'ota_embedded_at', new Date().toISOString());
  return { mode };
}

const originOf = (req) => `${req.headers['x-forwarded-proto'] ?? req.protocol ?? 'https'}://${req.headers['x-forwarded-host'] ?? req.headers.host}`;
export function manifestOf(ota, origin) {
  const url = (p) => `${origin}/api/updates/agent/files/${p}`;
  // the app reads its settings (apiUrl…) from here after an update: they point to this server
  const expoClient = { ...ota.config, extra: { ...ota.config.extra, apiUrl: origin } };
  return {
    id: ota.id, createdAt: ota.createdAt, runtimeVersion: ota.runtime,
    launchAsset: { hash: ota.bundle.hash, key: ota.bundle.key, contentType: 'application/javascript', fileExtension: '.bundle', url: url(ota.bundle.path) },
    assets: ota.assets.map((a) => ({ hash: a.hash, key: a.key, contentType: TYPES[a.ext] ?? 'application/octet-stream', fileExtension: `.${a.ext}`, url: url(a.path) })),
    metadata: {}, extra: { expoClient },
  };
}

// the phones that asked: by their own id (EAS-Client-ID), what they run and the last crash they had
function seen(db, req, ota) {
  const id = String(req.headers['eas-client-id'] ?? '').slice(0, 64); if (!id) return;
  const fatal = req.headers['expo-fatal-error'] ? String(req.headers['expo-fatal-error']).slice(0, 1024) : null;
  db.prepare(`INSERT INTO ota_clients (client_id, runtime, current_update, embedded_update, offered, fatal, fatal_at, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(client_id) DO UPDATE SET runtime = excluded.runtime, current_update = excluded.current_update, embedded_update = excluded.embedded_update, offered = excluded.offered,
      fatal = COALESCE(excluded.fatal, fatal), fatal_at = COALESCE(excluded.fatal_at, fatal_at), seen_at = excluded.seen_at`)
    .run(id, String(req.headers['expo-runtime-version'] ?? '').slice(0, 80), req.headers['expo-current-update-id'] ?? null, req.headers['expo-embedded-update-id'] ?? null,
      ota?.id ?? null, fatal, fatal ? new Date().toISOString() : null, new Date().toISOString());
}

function multipart(reply, name, body) {
  const b = `yaya-${createHash('md5').update(String(Math.random())).digest('hex')}`;
  const text = `--${b}\r\ncontent-type: application/json; charset=utf-8\r\ncontent-disposition: form-data; name="${name}"\r\n\r\n${JSON.stringify(body)}\r\n--${b}--\r\n`;
  return reply.header('content-type', `multipart/mixed; boundary=${b}`).send(text);
}

export default async function updatesRoutes(app, { db }) {
  app.get('/agent', async (req, reply) => {
    const ota = currentOta(); const mode = otaMode(db);
    const runtime = String(req.headers['expo-runtime-version'] ?? '');
    const match = ota && req.headers['expo-platform'] === 'android' && runtime === ota.runtime;
    try { seen(db, req, match && mode === 'on' ? ota : null); } catch { /* the log never stops an update */ }
    reply.header('expo-protocol-version', 1).header('expo-sfv-version', 0).header('cache-control', 'private, max-age=0');
    if (mode === 'embedded') return multipart(reply, 'directive', { type: 'rollBackToEmbedded', parameters: { commitTime: getSetting(db, 'ota_embedded_at') ?? new Date().toISOString() } });
    if (!match || mode === 'off') return reply.code(204).send();
    return reply.header('content-type', 'application/json').send(JSON.stringify(manifestOf(ota, originOf(req))));
  });
  // the files of the update: only those it names
  app.get('/agent/files/*', async (req, reply) => {
    const ota = currentOta(); const p = normalize(String(req.params['*'] ?? '')).split('\\').join('/');
    const f = ota && [ota.bundle, ...ota.assets].find((x) => x.path === p);
    if (!f) return reply.code(404).send({ error: 'Topilmadi' });
    return reply.header('content-type', f.ext === 'bundle' ? 'application/javascript' : TYPES[f.ext] ?? 'application/octet-stream')
      .header('cache-control', 'public, max-age=31536000, immutable').send(readFileSync(join(OTA_DIR(), p)));
  });
}

// ---------------------------------------------------------------- the new APK
// The APK of a runtime is the GitHub release agent-<runtime>; it is offered only once it exists.
let apkCache = { runtime: null, at: 0, url: null };
export async function apkOffer(ota = currentOta(), { fetcher = null } = {}) {
  if (!ota) return null;
  if (!REPO()) return { runtime: ota.runtime, version: ota.version, url: null }; // GITHUB_REPO='' : not asked
  const url = `https://github.com/${REPO()}/releases/download/agent-${ota.runtime}/yaya-agent.apk`;
  if (fetcher || apkCache.runtime !== ota.runtime || Date.now() - apkCache.at > (apkCache.url ? 6 * 3600e3 : 10 * 60e3)) {
    fetcher ??= fetch;
    let ok = false;
    try { const r = await fetcher(url, { method: 'HEAD', redirect: 'manual' }); ok = [200, 301, 302, 303, 307, 308].includes(r.status); } catch { ok = false; }
    apkCache = { runtime: ota.runtime, at: Date.now(), url: ok ? url : null };
  }
  return { runtime: ota.runtime, version: ota.version, url: apkCache.url };
}

// what the agent's app runs, told with every sync (header x-yaya-app: version|runtime|update)
export function noteApp(db, userId, header) {
  if (!header) return;
  const [version, runtime, update] = String(header).slice(0, 200).split('|');
  db.prepare(`INSERT INTO agent_app (user_id, version, runtime, update_id, seen_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET version = excluded.version, runtime = excluded.runtime, update_id = excluded.update_id, seen_at = excluded.seen_at`)
    .run(userId, version || null, runtime || null, update || null, new Date().toISOString());
}

// the panel's page (Agent → Ilova yangilanishlari)
export async function otaPanel(db) {
  const ota = currentOta();
  const ids = agentIds(db);
  const agents = db.prepare(`SELECT u.id, COALESCE(u.name, u.login) name, a.version, a.runtime, a.update_id, a.seen_at FROM users u
      LEFT JOIN agent_app a ON a.user_id = u.id WHERE u.active = 1 AND u.id IN (${ids.map(() => '?').join(',') || 'NULL'}) ORDER BY name`).all(...ids)
    .map((x) => ({ ...x, state: !x.seen_at ? 'old' : !x.runtime ? 'web' : ota && x.runtime !== ota.runtime ? 'apk' : ota && x.update_id === ota.id ? 'new' : 'wait' }));
  const phones = db.prepare('SELECT COUNT(*) n, SUM(current_update = offered) got FROM ota_clients WHERE seen_at > ?').get(new Date(Date.now() - 30 * 864e5).toISOString());
  const crashes = db.prepare('SELECT client_id, runtime, current_update, fatal, fatal_at FROM ota_clients WHERE fatal IS NOT NULL ORDER BY fatal_at DESC LIMIT 10').all();
  return {
    mode: otaMode(db), ota: ota ? { id: ota.id, runtime: ota.runtime, version: ota.version, createdAt: ota.createdAt, size: ota.size } : null,
    apk: await apkOffer(ota), agents, phones: { n: phones.n ?? 0, got: phones.got ?? 0 }, crashes,
  };
}
