import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss } from './helpers.js';

const E = '/api/erp';
const pnlSum = (db, kind) => db.prepare("SELECT COALESCE(ROUND(SUM(amount), 2), 0) a FROM pnl_entries WHERE code = 'cost_set' AND kind = ?").get(kind).a;
const value = (db, wh, p) => db.prepare('SELECT ROUND(SUM(cost), 2) c FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(wh, p).c;

test("Mahsulot tannarxini o'zgartirish: company stock (not the agent's vehicle) takes the new cost; P&L only with Ha; cancel puts it back", async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const fin = (await call(app, 'POST', `${E}/warehouses`, b, { name: 'Tayyor', kind: 'finished' })).body.id;
  const car = (await call(app, 'POST', `${E}/warehouses`, b, { name: 'Mashina 1', kind: 'vehicle' })).body.id;
  const p = (await call(app, 'POST', `${E}/products`, b, { name: 'Qatiq', kind: 'finished', unit: 'dona' })).body.id;
  await call(app, 'POST', `${E}/docs`, b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p, qty: 100, unitCost: 1000 }] });
  await call(app, 'POST', `${E}/docs`, b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p, qty: 50, unitCost: 1600 }] });
  const tr = await call(app, 'POST', `${E}/docs`, b, { type: 'transfer', from: { warehouseId: fin }, to: { warehouseId: car }, post: true, lines: [{ productId: p, qty: 10 }] });
  assert.equal(tr.status, 200, JSON.stringify(tr.body));
  assert.equal((await call(app, 'POST', `${E}/docs/${tr.body.id}/accept`, b, {})).status, 200);
  const carValue = value(db, car, p);

  const info = (await call(app, 'GET', `${E}/cost-set/info?productId=${p}`, b)).body;
  assert.equal(info.qty, 140, 'the vehicle is not counted');
  assert.equal(info.total, 170000);
  assert.equal(info.avg, 1214.29);

  // to zero, written to P&L as a loss
  const r = await call(app, 'POST', `${E}/cost-set`, b, { productId: p, newCost: 0, pnl: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.label, 'TO-1');
  assert.equal(r.body.diff, -170000);
  assert.equal(value(db, fin, p), 0);
  assert.equal(value(db, car, p), carValue, "the agent's vehicle keeps its cost");
  assert.equal(pnlSum(db, 'expense'), 170000);
  assert.equal((await call(app, 'GET', `${E}/cost-set/info?productId=${p}`, b)).body.avg, 0);

  // the generic document cancel refuses it; its own cancel puts the old costs back
  assert.equal((await call(app, 'POST', `${E}/docs/${r.body.id}/cancel`, b, { reason: 'x' })).status, 400);
  const c = await call(app, 'POST', `${E}/cost-set/${r.body.id}/cancel`, b, { reason: 'xato' });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(value(db, fin, p), 170000);
  assert.equal(pnlSum(db, 'expense'), 0);
  assert.deepEqual(db.prepare('SELECT unit_cost FROM lots WHERE product_id = ? ORDER BY id').all(p).map((l) => l.unit_cost), [1000, 1600]);

  // higher, without P&L: only the stock value changes
  const up = (await call(app, 'POST', `${E}/cost-set`, b, { productId: p, newCost: 2000, pnl: false })).body;
  assert.equal(up.diff, 110000);
  assert.equal(value(db, fin, p), 280000);
  assert.equal(pnlSum(db, 'income') + pnlSum(db, 'expense'), 0);
  // a sale / write-off after it leaves at the new cost, and the change can no longer be cancelled
  const reason = (await call(app, 'POST', `${E}/reasons`, b, { name: 'Singan', charge: 'company' })).body.id;
  await call(app, 'POST', `${E}/docs`, b, { type: 'writeoff', from: { warehouseId: fin }, reasonId: reason, lines: [{ productId: p, qty: 1 }] });
  assert.equal(value(db, fin, p), 278000);
  assert.equal((await call(app, 'POST', `${E}/cost-set/${up.id}/cancel`, b, { reason: 'xato' })).status, 400);

  // higher with Ha: income
  await call(app, 'POST', `${E}/cost-set`, b, { productId: p, newCost: 2100, pnl: true });
  assert.equal(pnlSum(db, 'income'), 13900);
  assert.equal((await call(app, 'GET', `${E}/cost-set`, b)).body.length, 3);
  assert.equal((await call(app, 'POST', `${E}/cost-set`, b, { productId: p, newCost: -1 })).status, 400);
});
