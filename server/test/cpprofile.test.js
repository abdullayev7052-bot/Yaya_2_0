import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss, putPrice } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';
import { supplierBalance } from '../src/ledger.js';

test('Kontragent profili: akt, savdo tarixi, mahsulotlar, tolovlar, dashboard', async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const fin = (await ok(call(app, 'GET', '/api/erp/warehouses', b), 'whs')).find((w) => w.stage_code === 'finished').id; // finished goods: the Tayyor mahsulot ombori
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

  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  const p = await ok(call(app, 'GET', `/api/erp/sales/counterparties/cp:${cp}/profile?from=${today}&to=${today}`, b), 'profile');
  // akt: the cancelled sale is left out; the credit sale is a Debit with its products; closing = card balance
  const sale = p.akt.rows.find((r) => r.doc === `S-${credit.number}`);
  assert.ok(sale && sale.debit === 30000 && sale.lines[0].name === 'Qatiq' && sale.lines[0].price === 10000, 'credit sale row with lines');
  assert.ok(!p.akt.rows.some((r) => r.doc === `S-${gone.number}`), 'cancelled sale not in the akt');
  assert.equal(p.akt.closing, p.balance);
  assert.equal(p.akt.rows.find((r) => r.what === "To'lov").debit, 15000, 'our payment to the household is a Debit');
  // trade history: two till sales (the cancelled one gone), with paid / debt
  const tr = p.trades.filter((t) => t.role === 'person');
  assert.equal(tr.length, 2);
  assert.deepEqual(tr.map((t) => [t.total, t.paid, t.debt]).sort((a, b) => a[0] - b[0]), [[10000, 10000, 0], [30000, 0, 30000]]);
  // by product: 4 Qatiq for 40 000
  const q = p.products.find((x) => x.name === 'Qatiq');
  assert.deepEqual([q.qty, q.back, q.sum, q.avg], [4, 0, 40000, 10000]);
  // payments: the household payment (out of our cashbox) and the cash sale (in)
  assert.ok(p.payments.some((r) => r.dir === 'out' && r.amount === 15000), 'household payment listed');
  assert.ok(p.payments.some((r) => r.dir === 'in' && r.amount === 10000), 'cash sale money listed');
  assert.equal(p.paid_in, 10000); assert.equal(p.paid_out, 15000);
  // dashboard
  assert.deepEqual([p.sections.person.count, p.sections.person.gross, p.sections.person.days_since, p.sections.person.avg], [2, 40000, 0, 20000]);
  assert.equal(p.months.length, 12);
  assert.equal(p.months[11].trade, 40000);
  // a period before everything: nothing in it, the opening carries the balance
  const old = await ok(call(app, 'GET', `/api/erp/sales/counterparties/cp:${cp}/profile?from=2020-01-01&to=2020-01-31`, b), 'old period');
  assert.equal(old.akt.rows.length, 0);
});
