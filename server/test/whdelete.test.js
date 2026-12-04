import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss } from './helpers.js';

const E = '/api/erp';

test("Ombor o'chirish: only nofaol and empty; unused → removed, with history → hidden", async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const mk = async (name) => (await call(app, 'POST', `${E}/warehouses`, b, { name, kind: 'general' })).body.id;
  const empty = await mk('Bo\'sh ombor');
  const used = await mk('Eski ombor');
  const other = await mk('Asosiy');
  const p = (await call(app, 'POST', `${E}/products`, b, { name: 'Banka', kind: 'finished', unit: 'dona' })).body.id;
  await call(app, 'POST', `${E}/docs`, b, { type: 'opening', to: { warehouseId: used }, lines: [{ productId: p, qty: 5, unitCost: 100 }] });

  assert.equal((await call(app, 'DELETE', `${E}/warehouses/${empty}`, b)).status, 400, 'still active');
  await call(app, 'PATCH', `${E}/warehouses/${empty}`, b, { active: false });
  const r1 = await call(app, 'DELETE', `${E}/warehouses/${empty}`, b);
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.equal(r1.body.hidden, false);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM warehouses WHERE id = ?').get(empty).n, 0);

  // stock inside: cannot even be made inactive; once moved out it can go, but stays for history
  assert.equal((await call(app, 'PATCH', `${E}/warehouses/${used}`, b, { active: false })).status, 400);
  const tr = await call(app, 'POST', `${E}/docs`, b, { type: 'transfer', from: { warehouseId: used }, to: { warehouseId: other }, post: true, lines: [{ productId: p, qty: 5 }] });
  if (tr.body.status === 'sent') await call(app, 'POST', `${E}/docs/${tr.body.id}/accept`, b, {});
  await call(app, 'PATCH', `${E}/warehouses/${used}`, b, { active: false });
  const r2 = await call(app, 'DELETE', `${E}/warehouses/${used}`, b);
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  assert.equal(r2.body.hidden, true);
  assert.ok(!(await call(app, 'GET', `${E}/warehouses`, b)).body.some((w) => w.id === used), 'gone from the list');
  assert.equal(db.prepare('SELECT deleted FROM warehouses WHERE id = ?').get(used).deleted, 1, 'kept for the old documents');
  assert.equal((await call(app, 'DELETE', `${E}/warehouses/${used}`, b)).status, 404);
});
