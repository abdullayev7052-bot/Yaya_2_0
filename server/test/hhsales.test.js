import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss, putPrice } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';
import { supplierBalance } from '../src/ledger.js';

// The app's Balanslar → a household: what the same person bought from us at the till (the
// counterparty card's "Mijoz") is in the history next to the payments; a sale on credit lowers
// what we owe them, a sale paid in full is shown and changes nothing; a cancelled one is struck out.
test('household history: till sales of the same counterparty next to the payments', async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const fin = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Tayyor', kind: 'finished' }), 'wh')).id;
  const ft = (await ok(call(app, 'GET', '/api/erp/warehouse-types', b), 'types')).types.find((t) => t.product_kinds.includes('finished'));
  await ok(call(app, 'PATCH', `/api/erp/warehouse-types/${ft.id}`, b, { warehouseId: fin }), 'type wh');
  const p1 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq', kind: 'finished', unit: 'dona' }), 'p1')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p1, qty: 50, unitCost: 5000 }] }), 'opening');
  await ok(putPrice(app, b, p1, 'r', 10000), 'price');
  const add = (lg, code, perms) => { const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id, permissions) VALUES (?, ?, ?, ?, ?)').run(lg, lg, bcrypt.hashSync('pass1234', 4), code ? roleIdByCode(db, code) : null, perms ? JSON.stringify(perms) : null).lastInsertRowid); ensureDeviceSlots(db, id); return id; };
  add('keep', 'storekeeper'); add('bux', null, ['debts.view']);
  const T = await login(app, 'keep', 'pass1234'); const B = await login(app, 'bux', 'pass1234');
  await ok(call(app, 'POST', '/api/admin/payments', b, { supplierId: 1, amount: 15000, method: 'cash' }), 'payment');
  // the household also buys: its card gets the Mijoz role
  const cp = db.prepare('SELECT cp_id FROM suppliers WHERE id = 1').get().cp_id;
  assert.ok(cp, 'the household has a counterparty card');
  await ok(call(app, 'POST', `/api/erp/sales/counterparties/cp:${cp}/roles`, b, { role: 'person' }), 'mijoz role');
  const person = db.prepare('SELECT id FROM persons WHERE cp_id = ?').get(cp).id;
  const credit = await ok(call(app, 'POST', '/api/erp/sales/pos/sale', T, { personId: person, lines: [{ productId: p1, qty: 3 }], payments: [{ method: 'debt', amount: 30000 }] }), 'credit sale');
  await ok(call(app, 'POST', '/api/erp/sales/pos/sale', T, { personId: person, lines: [{ productId: p1, qty: 1 }], payments: [{ method: 'cash', amount: 10000 }] }), 'cash sale');
  const gone = await ok(call(app, 'POST', '/api/erp/sales/pos/sale', T, { personId: person, lines: [{ productId: p1, qty: 2 }], payments: [{ method: 'debt', amount: 20000 }] }), 'sale to cancel');
  await ok(call(app, 'POST', `/api/erp/sales/pos/docs/${gone.id}/cancel`, b, { reason: 'xato' }), 'cancel');

  const h = await ok(call(app, 'GET', `/api/erp/finance/balances/household/1`, B), 'history');
  const sales = h.entries.filter((e) => e.kind === 'sale');
  assert.equal(sales.length, 3);
  const c = sales.find((e) => e.number === credit.number);
  assert.deepEqual([c.total, c.debt, c.lines[0].product, c.lines[0].qty, c.lines[0].price], [30000, 30000, 'Qatiq', 3, 10000]);
  assert.equal(sales.filter((e) => e.voided_at).length, 1, 'the cancelled sale is struck out');
  assert.ok(h.entries.some((e) => e.kind === 'payment' && e.amount === 15000), 'payments stay');
  // + = we owe them: the milk balance less what they owe us for the credit sale
  assert.equal(h.balance, Math.round(supplierBalance(db, 1) - 30000));
  assert.equal(h.entries[0].balance, h.balance, 'the newest row carries the balance');
  assert.deepEqual([h.milk_balance, h.buyer_balance, h.buys], [supplierBalance(db, 1), 30000, true]);
});
