// Avto yangilanish of Yaya Agent (src/updates.js): the manifest of expo-updates, its files, the
// runtime rule, stop / back to the APK's own JS, what each agent runs, the new APK offer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';
import { apkOffer, currentOta } from '../src/updates.js';

function otaDir() {
  const dir = mkdtempSync(join(tmpdir(), 'ota-'));
  mkdirSync(join(dir, '_expo/static/js/android'), { recursive: true }); mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, '_expo/static/js/android/index-abc.hbc'), 'BUNDLE');
  writeFileSync(join(dir, 'assets/f00d'), 'PNGDATA');
  writeFileSync(join(dir, 'metadata.json'), JSON.stringify({ version: 0, bundler: 'metro', fileMetadata: { android: { bundle: '_expo\\static\\js\\android\\index-abc.hbc', assets: [{ path: 'assets\\f00d', ext: 'png' }] } } }));
  writeFileSync(join(dir, 'expoconfig.json'), JSON.stringify({ name: 'Yaya Agent', version: '1.0.4', runtimeVersion: 'a1-test', extra: { apiUrl: 'https://old.example' } }));
  writeFileSync(join(dir, 'agent.json'), JSON.stringify({ version: '1.0.4', versionCode: 5 }));
  return dir;
}
const H = (rt, more = {}) => ({ 'expo-platform': 'android', 'expo-protocol-version': '1', 'expo-runtime-version': rt, 'eas-client-id': 'phone-1', host: 'yaya.test', 'x-forwarded-proto': 'https', ...more });

test('updates: the manifest for the same runtime only, its files, stop and back to the APK', async () => {
  process.env.AGENT_OTA_DIR = otaDir(); process.env.GITHUB_REPO = ''; // no request to GitHub here
  try {
    const { app, db } = setup();
    const b = await boss(app);
    // the same runtime: the manifest, its files from this server, apiUrl = this server
    const r = await call(app, 'GET', '/api/updates/agent', H('a1-test'));
    assert.equal(r.status, 200);
    assert.equal(r.raw.headers['expo-protocol-version'], '1');
    const m = r.body;
    assert.equal(m.runtimeVersion, 'a1-test');
    assert.match(m.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(m.launchAsset.hash, createHash('sha256').update('BUNDLE').digest('base64url'));
    assert.equal(m.launchAsset.url, 'https://yaya.test/api/updates/agent/files/_expo/static/js/android/index-abc.hbc');
    assert.deepEqual([m.assets[0].contentType, m.assets[0].fileExtension], ['image/png', '.png']);
    assert.equal(m.extra.expoClient.extra.apiUrl, 'https://yaya.test');
    assert.equal(m.id, (await call(app, 'GET', '/api/updates/agent', H('a1-test'))).body.id, 'the same build, the same id');
    const f = await call(app, 'GET', '/api/updates/agent/files/assets/f00d', {});
    assert.equal(f.status, 200); assert.equal(f.raw.body, 'PNGDATA');
    assert.equal((await call(app, 'GET', '/api/updates/agent/files/metadata.json', {})).status, 404, 'only the files it names');
    assert.equal((await call(app, 'GET', '/api/updates/agent/files/../package.json', {})).status, 404);
    // another runtime (an older APK): nothing; it is offered the APK instead
    assert.equal((await call(app, 'GET', '/api/updates/agent', H('a1-old'))).status, 204);
    assert.equal((await call(app, 'GET', '/api/updates/agent', H('a1-test', { 'expo-platform': 'ios' }))).status, 204);
    // the leader stops it; then sends every phone back to its APK's own JS
    const agent = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)').run('ag1', 'Ali', bcrypt.hashSync('pass1234', 4), roleIdByCode(db, 'agent')).lastInsertRowid);
    ensureDeviceSlots(db, agent);
    const T = await login(app, 'ag1', 'pass1234');
    assert.equal((await call(app, 'PUT', '/api/erp/sales/app-updates/mode', T, { mode: 'off' })).status, 403);
    assert.equal((await call(app, 'PUT', '/api/erp/sales/app-updates/mode', b, { mode: 'off' })).status, 200);
    assert.equal((await call(app, 'GET', '/api/updates/agent', H('a1-test'))).status, 204);
    await call(app, 'PUT', '/api/erp/sales/app-updates/mode', b, { mode: 'embedded' });
    const back = await call(app, 'GET', '/api/updates/agent', H('a1-test'));
    assert.match(back.raw.headers['content-type'], /^multipart\/mixed; boundary=/);
    assert.match(back.raw.body, /name="directive"[\s\S]*"type":"rollBackToEmbedded"/);
    await call(app, 'PUT', '/api/erp/sales/app-updates/mode', b, { mode: 'on' });
    assert.equal((await call(app, 'GET', '/api/updates/agent', H('a1-test'))).status, 200);
    assert.equal((await call(app, 'PUT', '/api/erp/sales/app-updates/mode', b, { mode: 'x' })).status, 400);
    // a crash the phone reports is kept
    await call(app, 'GET', '/api/updates/agent', H('a1-test', { 'expo-fatal-error': 'TypeError: x is undefined', 'expo-current-update-id': m.id }));
    // what the agent's app runs, from its sync
    await call(app, 'GET', '/api/erp/sales/my/sync', { ...T, 'x-yaya-app': `1.0.4|a1-test|${m.id}` });
    const p = (await call(app, 'GET', '/api/erp/sales/app-updates', b)).body;
    assert.equal(p.mode, 'on'); assert.equal(p.ota.runtime, 'a1-test');
    assert.deepEqual(p.agents.map((a) => [a.name, a.version, a.state]), [['Ali', '1.0.4', 'new']]);
    assert.equal(p.crashes[0].fatal, 'TypeError: x is undefined');
    assert.equal(p.phones.got, 1);
    // the APK of the runtime: offered only when its release exists
    delete process.env.GITHUB_REPO;
    const asked = [];
    assert.equal((await apkOffer(currentOta(), { fetcher: async (u) => { asked.push(u); return { status: 404 }; } })).url, null);
    assert.equal(asked[0], 'https://github.com/abdullayev7052-bot/Yaya_2_0/releases/download/agent-a1-test/yaya-agent.apk');
    assert.equal((await apkOffer(currentOta(), { fetcher: async () => ({ status: 302 }) })).url, asked[0]);
  } finally { delete process.env.AGENT_OTA_DIR; delete process.env.GITHUB_REPO; }
});

test('updates: no build on this server — nothing is sent', async () => {
  const { app } = setup();
  assert.equal((await call(app, 'GET', '/api/updates/agent', H('a1-test'))).status, 204);
  assert.equal(currentOta(), null);
});
