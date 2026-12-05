import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss, putPrice } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';

// Dashboard → Savdo: sales, returns split into Toza / Muddati o'tgan, net sales and gross
// profit, each line naming the product, the customer and the seller.
test('Dashboard sales: sold − returned per product, returns by type, gross profit = P&L', async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const fin = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Tayyor', kind: 'finished' }), 'wh')).id;
  const ft = (await ok(call(app, 'GET', '/api/erp/warehouse-types', b), 'types')).types.find((t) => t.product_kinds.includes('finished'));
  await ok(call(app, 'PATCH', `/api/erp/warehouse-types/${ft.id}`, b, { warehouseId: fin }), 'type wh');
  const q = (await ok(call(app, 'POST', '/api/erp/products', b, { name: '1% Qatiq', kind: 'finished', unit: 'dona' }), 'p')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: q, qty: 50, unitCost: 6000 }] }), 'opening');
  await ok(putPrice(app, b, q, 'base', 10000), 'base');
  await ok(putPrice(app, b, q, 'r', 10000), 'retail');
  const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)').run('keep', 'Aziz', bcrypt.hashSync('pass1234', 4), roleIdByCode(db, 'storekeeper')).lastInsertRowid);
  ensureDeviceSlots(db, id);
  const T = await login(app, 'keep', 'pass1234');
  const per = await ok(call(app, 'POST', '/api/erp/sales/pos/persons', T, { name: 'Karim aka' }), 'person');
  // 10 sold to Karim aka on credit, 3 back clean, 2 back expired
  await ok(call(app, 'POST', '/api/erp/sales/pos/sale', T, { personId: per.id, lines: [{ productId: q, qty: 10 }], payments: [{ method: 'debt', amount: 100000 }] }), 'sale');
  await ok(call(app, 'POST', '/api/erp/sales/pos/return', T, { personId: per.id, kind: 'clean', lines: [{ productId: q, qty: 3 }] }), 'clean');
  await ok(call(app, 'POST', '/api/erp/sales/pos/return', T, { personId: per.id, kind: 'expired', lines: [{ productId: q, qty: 2 }] }), 'expired');

  const d = await ok(call(app, 'GET', '/api/erp/dash/sales', b), 'dash sales');
  assert.deepEqual([d.sale.qty, d.sale.sum, d.sale.cost, d.sale.profit], [10, 100000, 60000, 40000]);
  assert.deepEqual([d.returns.clean.qty, d.returns.expired.qty, d.returns.sum], [3, 2, 50000]);
  assert.equal(d.returns.lost, 50000 - 5 * 6000, 'the profit the returns took away');
  assert.deepEqual([d.net.qty, d.net.sum, d.net.profit], [5, 50000, 50000 - 5 * 6000], '10 sold − 3 − 2 returned = 5');
  const line = d.lines.find((x) => x.t === 'return' && x.kind === 'clean');
  assert.deepEqual([line.customer, line.seller, line.product, line.kind_label], ['Karim aka', 'Aziz', '1% Qatiq', 'Toza']);
  const pl = await ok(call(app, 'GET', '/api/erp/dash/pnl', b), 'dash pnl');
  assert.equal(pl.gross, d.gross, 'gross profit: Savdo = Foyda va zarar');
  // the debtor shows in the balance
  const bal = await ok(call(app, 'GET', '/api/erp/dash/balance', b), 'dash balance');
  assert.ok(bal.debtors.some((x) => x.name === 'Karim aka' && x.balance === 50000), JSON.stringify(bal.debtors));
});
