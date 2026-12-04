import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss } from './helpers.js';

const E = '/api/erp';

test('Inventory surplus: "Oxirgi narx" = the last purchase / production cost (shown, never filled in); the surplus comes in at the cost written', async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const wh = (await call(app, 'POST', `${E}/warehouses`, b, { name: 'Idish ombori', kind: 'general' })).body.id;
  const p = (await call(app, 'POST', `${E}/products`, b, { name: 'Banka', kind: 'finished', unit: 'dona' })).body.id;
  await call(app, 'POST', `${E}/docs`, b, { type: 'opening', to: { warehouseId: wh }, lines: [{ productId: p, qty: 10, unitCost: 500 }] });

  const count = async (qty) => (await call(app, 'POST', `${E}/docs`, b, { type: 'inventory', mode: 'partial', to: { warehouseId: wh }, lines: [{ productId: p, qty }] })).body.id;
  // only an opening so far: no "Oxirgi narx"
  const d1 = await count(12);
  assert.equal((await call(app, 'GET', `${E}/docs/${d1}/preview`, b)).body.lines[0].last_cost, null);
  await call(app, 'POST', `${E}/docs/${d1}/cancel`, b, { reason: 'qayta' });

  // a purchase at 900: that is the last price
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id;
  const v = (await call(app, 'POST', `${E}/finance/vendors`, b, { name: 'Plastik' })).body.id;
  const pu = await call(app, 'POST', `${E}/finance/purchases`, b, { vendorId: v, warehouseId: wh, lines: [{ productId: p, qty: 5, price: 900 }], paid: 0, cashboxId: main });
  assert.equal(pu.status, 200, JSON.stringify(pu.body));
  const d2 = await count(18);
  const line = (await call(app, 'GET', `${E}/docs/${d2}/preview`, b)).body.lines[0];
  assert.equal(line.diff, 3);
  assert.equal(line.last_cost.cost, 900);
  assert.equal(line.last_cost.source, 'Xarid');
  assert.match(line.last_cost.doc, /^XK-\d+$/);

  // a cost must be written; the surplus lot comes in at exactly that cost
  const refused = await call(app, 'POST', `${E}/docs/${d2}/post`, b, { charges: [] });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.details?.needCost, true);
  assert.equal((await call(app, 'POST', `${E}/docs/${d2}/post`, b, { charges: [], surplusCosts: { [p]: 750 } })).status, 200);
  const lot = db.prepare("SELECT l.unit_cost FROM lots l JOIN stock_moves m ON m.lot_id = l.id WHERE m.doc_id = ? AND m.kind = 'surplus'").get(d2);
  assert.equal(lot.unit_cost, 750);
  assert.equal(db.prepare("SELECT ROUND(SUM(cost), 2) c FROM stock_moves WHERE doc_id = ?").get(d2).c, 2250);
});
