import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss, putPrice } from './helpers.js';
import { boxText } from '../src/erp/box.js';

const E = '/api/erp';

test('Yashikdagi soni: a whole number ≥ 2 on the card; offered only with "Quti turi bilan ishlash"; receipts write "5 yashik + 3 (58)"', async () => {
  const { app } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const fin = (await ok(call(app, 'POST', `${E}/warehouses`, b, { name: 'Tayyor', kind: 'finished' }), 'wh')).id;
  const ft = (await ok(call(app, 'GET', `${E}/warehouse-types`, b), 'types')).types.find((t) => t.product_kinds.includes('finished'));
  await ok(call(app, 'PATCH', `${E}/warehouse-types/${ft.id}`, b, { warehouseId: fin }), 'type wh');

  assert.equal((await call(app, 'POST', `${E}/products`, b, { name: 'X', kind: 'finished', unit: 'dona', box_qty: 1 })).status, 400, 'a box of 1 is no box');
  assert.equal((await call(app, 'POST', `${E}/products`, b, { name: 'X', kind: 'finished', unit: 'dona', box_qty: 2.5 })).status, 400, 'whole numbers only');
  const p = (await ok(call(app, 'POST', `${E}/products`, b, { name: 'Qatiq 400', kind: 'finished', unit: 'dona', box_qty: 11 }), 'p')).id;
  await ok(call(app, 'POST', `${E}/docs`, b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p, qty: 200, unitCost: 5000 }] }), 'opening');
  await ok(putPrice(app, b, p, 'base', 9000), 'price');
  await ok(putPrice(app, b, p, 'r', 10000), 'retail');

  const box = async () => (await ok(call(app, 'GET', `${E}/sales/pos/products`, b), 'products')).find((x) => x.id === p).box;
  assert.equal(await box(), null, 'mode off: no box offered');
  await ok(call(app, 'PUT', `${E}/sales/settings`, b, { box_mode: 1 }), 'mode on');
  assert.equal(await box(), 11);

  // the sale stores only the total; the receipt shows the boxes
  const s = await ok(call(app, 'POST', `${E}/sales/pos/sale`, b, { uuid: 'box-1', lines: [{ productId: p, qty: 58 }], payments: [{ method: 'cash', amount: 580000 }] }), 'sale');
  const html = (await ok(call(app, 'GET', `${E}/sales/pos/receipt/${s.id}`, b), 'receipt')).html;
  assert.match(html, /5 yashik \+ 3 \(58\)/);

  // emptying the field removes the box size
  await ok(call(app, 'PATCH', `${E}/products/${p}`, b, { box_qty: '' }), 'clear');
  assert.equal(await box(), null);

  assert.equal(boxText(55, 11), '5 yashik (55)');
  assert.equal(boxText(7, 11), '7', 'less than a box: just the number');
  assert.equal(boxText(12.5, 11), '1 yashik + 1.5 (12.5)');
});
