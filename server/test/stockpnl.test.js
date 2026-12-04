import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss } from './helpers.js';

const E = '/api/erp';
const sumLike = (db, like) => db.prepare('SELECT COALESCE(ROUND(SUM(amount), 2), 0) a FROM pnl_entries WHERE line LIKE ?').get(like).a;

test('Xarajat moddasi on a reason and the two inventory marks: on writes to P&L, off does not; switching counts from then on', async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const fin = (await call(app, 'POST', `${E}/warehouses`, b, { name: 'Tayyor', kind: 'finished' })).body.id;
  const p = (await call(app, 'POST', `${E}/products`, b, { name: 'Smetana', kind: 'finished', unit: 'dona' })).body.id;
  await call(app, 'POST', `${E}/docs`, b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p, qty: 100, unitCost: 1000 }] });
  const reason = (await call(app, 'POST', `${E}/reasons`, b, { name: 'Singan banka', charge: 'company' })).body.id;
  const r0 = (await call(app, 'GET', `${E}/reasons?section=warehouse`, b)).body.find((r) => r.id === reason);
  assert.equal(r0.pnl, 1, 'a new reason starts on');
  const wo = (qty) => call(app, 'POST', `${E}/docs`, b, { type: 'writeoff', from: { warehouseId: fin }, reasonId: reason, lines: [{ productId: p, qty }] });
  await wo(2);
  assert.equal(sumLike(db, '%Singan banka'), 2000);
  await call(app, 'PATCH', `${E}/reasons/${reason}`, b, { pnl: false });
  await wo(3);
  assert.equal(sumLike(db, '%Singan banka'), 2000, 'off: not written, the past stays');
  await call(app, 'PATCH', `${E}/reasons/${reason}`, b, { pnl: true });
  await wo(1);
  assert.equal(sumLike(db, '%Singan banka'), 3000);

  // inventory: 94 left; both marks on by default
  assert.deepEqual((await call(app, 'GET', `${E}/stock-pnl`, b)).body, { loss: true, surplus: true });
  const inv = (qty, extra = {}) => call(app, 'POST', `${E}/docs`, b, { type: 'inventory', mode: 'partial', to: { warehouseId: fin }, post: true, charges: [], lines: [{ productId: p, qty }], ...extra });
  assert.equal((await inv(90)).status, 200);
  assert.equal(sumLike(db, 'Inventarizatsiya kamomadi'), 4000);
  await call(app, 'PUT', `${E}/stock-pnl`, b, { loss: false });
  await inv(88);
  assert.equal(sumLike(db, 'Inventarizatsiya kamomadi'), 4000, 'loss mark off');
  assert.equal((await inv(90, { surplusCosts: { [p]: 1000 } })).status, 200);
  assert.equal(sumLike(db, 'Inventarizatsiya ortiqchasi'), 2000, 'surplus mark still on');
  await call(app, 'PUT', `${E}/stock-pnl`, b, { surplus: false });
  await inv(91, { surplusCosts: { [p]: 1000 } });
  assert.equal(sumLike(db, 'Inventarizatsiya ortiqchasi'), 2000);
  assert.deepEqual((await call(app, 'GET', `${E}/stock-pnl`, b)).body, { loss: false, surplus: false });
});
