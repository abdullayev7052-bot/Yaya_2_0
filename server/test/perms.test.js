import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, boss, login } from './helpers.js';
import { detachRoles, roleIdByCode } from '../src/db/index.js';
import { PERMISSION_ITEMS, PERMISSIONS, keysOf } from '../src/permissions.js';

test('numbered items cover every permission key exactly once', () => {
  const seen = new Map();
  for (const it of PERMISSION_ITEMS) for (const k of it.keys) { assert.ok(!seen.has(k), `${k} twice (${seen.get(k)}, ${it.no})`); seen.set(k, it.no); }
  for (const p of PERMISSIONS) assert.ok(seen.has(p.key), `${p.key} in no item`);
  assert.deepEqual(keysOf('1.2'), ['collect.edit_own', 'collect.delete_own']);
  assert.ok(keysOf('4.5-4.7').includes('stock.writeoff'));
});

test('no roles: each person has their own permissions; templates only pre-tick; owner keeps everything', async () => {
  const { app, db, ids } = setup();
  const b = await boss(app);
  const items = (await call(app, 'GET', '/api/admin/permission-items', b)).body;
  assert.equal(items.sections.length, 9);
  // a collector who may also hand over stock — no role needed for that
  const r = await call(app, 'POST', '/api/admin/staff', b, { name: 'Vali', login: 'vali', password: 'vali1234', position: "Sut yig'uvchi",
    permissions: ['collect.shift', 'stock.transfer', 'nonsense'] });
  assert.equal(r.status, 200);
  const row = db.prepare('SELECT role_id, permissions, position FROM users WHERE id = ?').get(r.body.id);
  assert.equal(row.role_id, null);
  assert.deepEqual(JSON.parse(row.permissions), ['collect.shift', 'stock.transfer']);
  const me = (await call(app, 'GET', '/api/auth/me', await login(app, 'vali', 'vali1234'))).body;
  assert.deepEqual(me.permissions.sort(), ['collect.shift', 'stock.transfer']);
  assert.equal(me.role, "Sut yig'uvchi");
  // one person's change does not touch anyone else
  await call(app, 'PATCH', `/api/admin/staff/${r.body.id}`, b, { permissions: ['collect.shift'] });
  const v2 = (await call(app, 'GET', '/api/admin/staff', b)).body.find((u) => u.id === r.body.id);
  assert.deepEqual(v2.permissions, ['collect.shift']);
  // a template (older clients send roleId) is copied in and its name becomes the position
  const tex = roleIdByCode(db, 'technologist');
  await call(app, 'PATCH', `/api/admin/staff/${r.body.id}`, b, { roleId: tex });
  const v3 = db.prepare('SELECT role_id, permissions, position FROM users WHERE id = ?').get(r.body.id);
  assert.equal(v3.role_id, null);
  assert.ok(JSON.parse(v3.permissions).includes('prod.work'));
  assert.equal(v3.position, 'Texnolog');
  // editing the template later does not change people who took it
  await call(app, 'PATCH', `/api/admin/roles/${tex}`, b, { permissions: [] });
  assert.ok((await call(app, 'GET', '/api/auth/me', await login(app, 'vali', 'vali1234'))).body.permissions.includes('prod.work'));
  // owner: always everything (but field jobs); the last one cannot lose it
  const boss1 = (await call(app, 'GET', '/api/admin/staff', b)).body.find((u) => u.id === ids.boss);
  assert.equal(boss1.owner, true);
  assert.ok(boss1.permissions.includes('staff.manage') && !boss1.permissions.includes('collect.shift'));
  assert.equal((await call(app, 'PATCH', `/api/admin/staff/${ids.boss}`, b, { owner: false, permissions: [] })).status, 400);
  assert.equal((await call(app, 'PATCH', `/api/admin/staff/${ids.boss}`, b, { permissions: ['reports.view'] })).status, 400, 'an owner has no list to edit');
  // a second owner can be made, and then the first may step down
  await call(app, 'PATCH', `/api/admin/staff/${r.body.id}`, b, { owner: true });
  assert.ok((await call(app, 'GET', '/api/auth/me', await login(app, 'vali', 'vali1234'))).body.owner);
  assert.equal((await call(app, 'PATCH', `/api/admin/staff/${ids.boss}`, b, { owner: false, permissions: ['reports.view'] })).status, 200);
  const bo = (await call(app, 'GET', '/api/auth/me', await login(app, 'boss', 'secret123', { device: 'boss-device-2' }))).body;
  assert.deepEqual(bo.permissions, ['reports.view']);
});

test('an agent is whoever has the agent permission', async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const r = await call(app, 'POST', '/api/admin/staff', b, { name: 'Agent A', login: 'aga', password: 'aga12345', permissions: ['sales.agent'] });
  const agents = (await call(app, 'GET', '/api/erp/sales/agents', b)).body;
  assert.ok(agents.some((a) => a.id === r.body.id));
  assert.ok(db.prepare('SELECT 1 FROM users WHERE id = ?').get(r.body.id));
});

test('start-up: people on a role get its permissions as their own and its name as position', () => {
  const { db } = setup();
  const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)')
    .run('oldone', 'Old', bcrypt.hashSync('x', 4), roleIdByCode(db, 'storekeeper')).lastInsertRowid);
  const owner = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)')
    .run('own2', 'Own', bcrypt.hashSync('x', 4), roleIdByCode(db, 'admin')).lastInsertRowid);
  detachRoles(db);
  const u = db.prepare('SELECT role_id, permissions, position FROM users WHERE id = ?').get(id);
  assert.equal(u.role_id, null);
  assert.equal(u.position, 'Omborchi');
  assert.ok(JSON.parse(u.permissions).includes('stock.transfer'));
  assert.equal(db.prepare('SELECT role_id FROM users WHERE id = ?').get(owner).role_id, roleIdByCode(db, 'admin'), 'the owner stays the owner');
});
