import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss, putPrice } from './helpers.js';

// Narx turi "Sotuvchi narxni o'zgartira oladi": in Oddiy savdo the seller types a line price within
// the product's min / max (empty = no limit); without the mark the typed price is refused.
test('till price edit follows the price type: allowed, min / max, refused when off', async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const fin = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Tayyor', kind: 'finished' }), 'wh')).id;
  const ft = (await ok(call(app, 'GET', '/api/erp/warehouse-types', b), 'types')).types.find((t) => t.product_kinds.includes('finished'));
  await ok(call(app, 'PATCH', `/api/erp/warehouse-types/${ft.id}`, b, { warehouseId: fin }), 'type wh');
  const p1 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq', kind: 'finished', unit: 'dona' }), 'p1')).id;
  const p2 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Smetana', kind: 'finished', unit: 'dona' }), 'p2')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p1, qty: 50, unitCost: 6000 }, { productId: p2, qty: 50, unitCost: 8000 }] }), 'opening');
  await ok(putPrice(app, b, p1, 'r', 10000), 'p1');
  await ok(putPrice(app, b, p2, 'r', 15000), 'p2');
  const pt = (await ok(call(app, 'GET', '/api/erp/sales/price-types', b), 'list')).list.find((x) => x.target === 'default');
  const sale = (lines) => call(app, 'POST', '/api/erp/sales/pos/sale', b, { lines, payments: [{ method: 'cash', amount: lines.reduce((a, l) => a + l.qty * (l.price ?? (l.productId === p1 ? 10000 : 15000)), 0) }] });

  // off: a typed price is refused, the usual one passes
  assert.equal((await sale([{ productId: p1, qty: 1, price: 9000 }])).status, 400);
  await ok(sale([{ productId: p1, qty: 1, price: 10000 }]), 'same price ok');
  const products = async () => (await ok(call(app, 'GET', '/api/erp/sales/pos/products', b), 'pos'));
  assert.equal((await products()).find((p) => p.id === p1).edit, null);

  // on: Qatiq 9000–11000, Smetana no limits
  await ok(call(app, 'PUT', `/api/erp/sales/price-types/${pt.id}`, b, { name: pt.name, target: 'default', priceEdit: true,
    items: [{ productId: p1, price: 10000, onSale: true, minPrice: 9000, maxPrice: 11000 }, { productId: p2, price: 15000, onSale: true }] }), 'edit on');
  const d = await ok(call(app, 'GET', `/api/erp/sales/price-types/${pt.id}`, b), 'detail');
  assert.equal(d.price_edit, 1);
  assert.deepEqual([d.products.find((p) => p.id === p1).min_price, d.products.find((p) => p.id === p1).max_price], [9000, 11000]);
  assert.deepEqual((await products()).find((p) => p.id === p1).edit, { min: 9000, max: 11000 });
  const s = await ok(sale([{ productId: p1, qty: 2, price: 9500 }, { productId: p2, qty: 1, price: 30000 }]), 'within limits');
  assert.equal(s.total, 2 * 9500 + 30000);
  assert.equal((await sale([{ productId: p1, qty: 1, price: 8000 }])).status, 400, 'below min');
  assert.equal((await sale([{ productId: p1, qty: 1, price: 12000 }])).status, 400, 'above max');
  // min > max refused when saving
  assert.equal((await call(app, 'PUT', `/api/erp/sales/price-types/${pt.id}`, b, { name: pt.name, target: 'default', priceEdit: true,
    items: [{ productId: p1, price: 10000, onSale: true, minPrice: 12000, maxPrice: 11000 }] })).status, 400);
  // offline list carries the rule per type
  const all = await ok(call(app, 'GET', '/api/erp/sales/pos/products?all=1', b), 'all');
  assert.deepEqual(all.find((p) => p.id === p1).edits[pt.id], { min: 9000, max: 11000 });
  assert.ok(db.prepare('SELECT price_edit FROM price_types WHERE id = ?').get(pt.id).price_edit === 1);
});
