import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss, putPrice } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';

// "Sotuvda mavjud" on a pack / raw product (e.g. an empty 4 kg pail): it joins Narxlar, and with a
// price it is sold in Oddiy sotuv and returned like a finished product.
test('a pack product marked for sale is priced, sold in the till and returned', async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const fin = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Tayyor', kind: 'finished' }), 'wh')).id;
  const packWh = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Idish ombori', kind: 'pack' }), 'pack wh')).id;
  const types = (await ok(call(app, 'GET', '/api/erp/warehouse-types', b), 'types')).types;
  await ok(call(app, 'PATCH', `/api/erp/warehouse-types/${types.find((t) => t.product_kinds.includes('finished')).id}`, b, { warehouseId: fin }), 'fin type');
  const pt = types.find((t) => t.product_kinds.includes('pack'));
  if (pt) await ok(call(app, 'PATCH', `/api/erp/warehouse-types/${pt.id}`, b, { warehouseId: packWh }), 'pack type');
  const pail = (await ok(call(app, 'POST', '/api/erp/products', b, { name: "Bo'sh paqir 4 kg", kind: 'pack', unit: 'dona' }), 'pail')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: packWh }, lines: [{ productId: pail, qty: 30, unitCost: 3000 }] }), 'opening');
  await ok(putPrice(app, b, pail, 'r', 1), 'make the type'); // creates the retail type (refused product ignored or set)
  const ptype = (await ok(call(app, 'GET', '/api/erp/sales/price-types', b), 'list')).list.find((x) => x.target === 'default');
  const inList = async () => (await ok(call(app, 'GET', `/api/erp/sales/price-types/${ptype.id}`, b), 'detail')).products.some((x) => x.id === pail);

  await ok(call(app, 'PATCH', `/api/erp/products/${pail}`, b, { forSale: false }), 'off');
  assert.equal(await inList(), false, 'not in Narxlar while off');
  await ok(call(app, 'PATCH', `/api/erp/products/${pail}`, b, { forSale: true }), 'on');
  assert.equal(await inList(), true, 'in Narxlar once marked');
  await ok(putPrice(app, b, pail, 'r', 5000), 'price');

  const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)').run('keep', 'Aziz', bcrypt.hashSync('pass1234', 4), roleIdByCode(db, 'storekeeper')).lastInsertRowid);
  ensureDeviceSlots(db, id);
  const T = await login(app, 'keep', 'pass1234');
  const prods = await ok(call(app, 'GET', '/api/erp/sales/pos/products', T), 'pos products');
  const row = prods.find((x) => x.id === pail);
  assert.ok(row, 'offered in the till');
  assert.equal(row.price, 5000);
  const qty = () => db.prepare('SELECT COALESCE(SUM(qty), 0) q FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(packWh, pail).q;
  await ok(call(app, 'POST', '/api/erp/sales/pos/sale', T, { lines: [{ productId: pail, qty: 2 }], payments: [{ method: 'cash', amount: 10000 }] }), 'sale');
  assert.equal(qty(), 28, 'taken from the pack warehouse');
  await ok(call(app, 'POST', '/api/erp/sales/pos/return', T, { kind: 'clean', lines: [{ productId: pail, qty: 1 }], payments: [{ method: 'cash', amount: 5000 }] }), 'return');
  assert.equal(qty(), 29, 'a clean return goes back to the pack warehouse');
});

test('a pack product marked for sale goes on an agent load, is sold to a shop and returned', async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const add = (lg, code) => { const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)').run(lg, lg, bcrypt.hashSync('pass1234', 4), roleIdByCode(db, code)).lastInsertRowid); ensureDeviceSlots(db, id); return id; };
  const a1 = add('ag1', 'agent'); add('keep', 'storekeeper');
  const TA = await login(app, 'ag1', 'pass1234'); const TK = await login(app, 'keep', 'pass1234');
  const packWh = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Idish ombori', kind: 'pack' }), 'pack wh')).id;
  const pt = (await ok(call(app, 'GET', '/api/erp/warehouse-types', b), 'types')).types.find((t) => t.product_kinds.includes('pack'));
  await ok(call(app, 'PATCH', `/api/erp/warehouse-types/${pt.id}`, b, { warehouseId: packWh }), 'pack type');
  const pail = (await ok(call(app, 'POST', '/api/erp/products', b, { name: "Bo'sh paqir 8 kg", kind: 'pack', unit: 'dona', forSale: true }), 'pail')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: packWh }, lines: [{ productId: pail, qty: 50, unitCost: 4000 }] }), 'opening');
  await ok(putPrice(app, b, pail, 'base', 7000), 'price');
  const shop = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'A', agentId: a1 }), 'shop')).id;
  await ok(call(app, 'POST', '/api/erp/sales/vehicles', b, { name: 'Damas', agentId: a1 }), 'veh');
  const l = await ok(call(app, 'POST', '/api/erp/sales/loads', TK, { agentId: a1, lines: [{ productId: pail, reserveQty: 10 }] }), 'load');
  await ok(call(app, 'POST', `/api/erp/sales/loads/${l.id}/accept`, TA, {}), 'accept');
  const q = (w) => db.prepare('SELECT COALESCE(SUM(qty), 0) q FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(w, pail).q;
  assert.equal(q(packWh), 40, 'loaded from the pack warehouse');
  const v = await ok(call(app, 'POST', '/api/erp/sales/visits', TA, { uuid: 'v1', customerId: shop, sale: [{ productId: pail, qty: 3 }] }), 'sale');
  assert.equal(v.sale_sum, 21000);
  db.prepare("UPDATE sales_visits SET day = '2000-01-01' WHERE customer_id = ?").run(shop);
  const r = await ok(call(app, 'POST', '/api/erp/sales/visits', TA, { uuid: 'v2', customerId: shop, returns: [{ productId: pail, qty: 1 }] }), 'return');
  assert.equal(r.returns_sum, 7000);
});
