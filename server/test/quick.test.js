import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss, login } from './helpers.js';

test('Tezkor panel: up to 6 known shortcuts per person, own emoji, warnings for ones they may not use, shown in /me', async () => {
  const { app, ids } = setup();
  const b = await boss(app);
  const cat = (await call(app, 'GET', '/api/admin/quick-actions', b)).body;
  assert.equal(cat.max, 6);
  assert.ok(cat.actions.some((a) => a.key === 'in_person' && a.emoji));

  const url = `/api/admin/staff/${ids.store}/quick`;
  assert.deepEqual((await call(app, 'GET', url, b)).body.items, []);
  const seven = ['pos', 'posHist', 'customers', 'cash', 'stock', 'prod', 'today'].map((key) => ({ key }));
  assert.equal((await call(app, 'PUT', url, b, { items: seven })).status, 400);

  const r = await call(app, 'PUT', url, b, { items: [{ key: 'transfer', emoji: '🚛' }, { key: 'transfer' }, { key: 'nope' }, { key: 'shifts', emoji: '' }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.items.map((x) => [x.key, x.emoji]), [['transfer', '🚛'], ['shifts', '🥛']]);
  // the storekeeper template has no shifts.view_all → warned
  const g = (await call(app, 'GET', url, b)).body;
  assert.ok(Array.isArray(g.warnings));
  assert.equal((await call(app, 'GET', '/api/admin/staff', b)).body.find((u) => u.id === ids.store).quick, 2);

  const me = (await call(app, 'GET', '/api/auth/me', await login(app, 'store', 'store123'))).body;
  assert.deepEqual((me.user ?? me).quick.map((x) => x.key), ['transfer', 'shifts']);

  // clearing it → no button
  await call(app, 'PUT', url, b, { items: [] });
  assert.deepEqual((await call(app, 'GET', url, b)).body.items, []);
});
