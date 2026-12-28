import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss, putPrice } from './helpers.js';
import { ensureDeviceSlots, grantPosBalance } from '../src/db/index.js';

async function base() {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const fin = (await ok(call(app, 'GET', '/api/erp/warehouses', b), 'whs')).find((w) => w.stage_code === 'finished').id; // finished goods: the Tayyor mahsulot ombori
  const p1 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq', kind: 'finished', unit: 'dona' }), 'p1')).id;
  const p2 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Smetana', kind: 'finished', unit: 'dona' }), 'p2')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p1, qty: 50, unitCost: 6000 }, { productId: p2, qty: 50, unitCost: 8000 }] }), 'opening');
  await ok(putPrice(app, b, p1, 'r', 10000), 'p1 price');
  await ok(putPrice(app, b, p2, 'r', 15000), 'p2 price');
  const user = (lg, perms) => { const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, permissions) VALUES (?, ?, ?, ?)').run(lg, lg, bcrypt.hashSync('pass1234', 4), JSON.stringify(perms)).lastInsertRowid); ensureDeviceSlots(db, id); return id; };
  const qty = (p) => db.prepare('SELECT COALESCE(SUM(qty), 0) q FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(fin, p).q;
  const box = db.prepare("SELECT id FROM cashboxes WHERE kind = 'seh'").get().id;
  const cash = () => db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ?').get(box).a;
  return { app, db, b, ok, fin, p1, p2, user, qty, cash };
}

test('5.9 Tahrirlash: the old receipt is cancelled and the new one made in one step; balance and stock as if only the new one happened', async () => {
  const { app, db, ok, p1, p2, user, qty, cash } = await base();
  user('s1', ['sales.pos', 'sales.pos_return', 'sales.pos_own', 'sales.pos_edit_own', 'sales.pos_balance']);
  user('s2', ['sales.pos', 'sales.pos_own', 'sales.pos_balance']);
  const S1 = await login(app, 's1', 'pass1234'); const S2 = await login(app, 's2', 'pass1234');
  const per = await ok(call(app, 'POST', '/api/erp/sales/pos/persons', S1, { name: 'Vali' }), 'person');
  const s = await ok(call(app, 'POST', '/api/erp/sales/pos/sale', S1, { personId: per.id, lines: [{ productId: p1, qty: 5 }], payments: [{ method: 'cash', amount: 20000 }, { method: 'debt', amount: 30000 }] }), 'sale');
  assert.deepEqual([qty(p1), cash()], [45, 20000]);
  // the price changes later: the edited receipt keeps the old price for Qatiq
  const { putPrice: pp } = await import('./helpers.js');
  await ok(pp(app, await boss(app), p1, 'r', 11000), 'new price');
  assert.equal((await call(app, 'POST', `/api/erp/sales/pos/docs/${s.id}/edit`, S2, { lines: [{ productId: p1, qty: 3 }], payments: [{ method: 'cash', amount: 30000 }] })).status, 403, 'not without 5.9');
  const e = await ok(call(app, 'POST', `/api/erp/sales/pos/docs/${s.id}/edit`, S1, { uuid: 'ed1', personId: per.id,
    lines: [{ productId: p1, qty: 3 }, { productId: p2, qty: 1 }], payments: [{ method: 'cash', amount: 10000 }, { method: 'debt', amount: 35000 }] }), 'edit');
  assert.equal(e.total, 3 * 10000 + 15000, 'old price kept for Qatiq, current for the new product');
  assert.equal(e.edited_from.label, s.label);
  const old = await ok(call(app, 'GET', `/api/erp/sales/pos/docs/${s.id}`, S1), 'old');
  assert.equal(old.status, 'cancelled');
  assert.equal(old.cancel_reason, `Tahrirlandi → ${e.label}`);
  assert.deepEqual([qty(p1), qty(p2), cash()], [47, 49, 10000], 'stock and cash as if only the new receipt happened');
  const bal = (await ok(call(app, 'GET', `/api/erp/sales/customers/${per.id}`, S1), 'customer')).balance;
  assert.equal(bal, 35000, 'only the new debt');
  // a re-send is the same receipt; the cancelled one cannot be edited again
  assert.equal((await ok(call(app, 'POST', `/api/erp/sales/pos/docs/${s.id}/edit`, S1, { uuid: 'ed1', lines: [], payments: [] }), 'resend')).id, e.id);
  assert.equal((await call(app, 'POST', `/api/erp/sales/pos/docs/${s.id}/edit`, S1, { lines: [{ productId: p1, qty: 1 }], payments: [{ method: 'cash', amount: 10000 }] })).status, 400);
  // a bad new receipt changes nothing (payments do not match)
  assert.equal((await call(app, 'POST', `/api/erp/sales/pos/docs/${e.id}/edit`, S1, { personId: per.id, lines: [{ productId: p1, qty: 1 }], payments: [{ method: 'cash', amount: 1 }] })).status, 400);
  assert.equal((await ok(call(app, 'GET', `/api/erp/sales/pos/docs/${e.id}`, S1), 'still')).status, 'posted');
  // a return is edited the same way (its kind stays)
  const r = await ok(call(app, 'POST', '/api/erp/sales/pos/return', S1, { personId: per.id, kind: 'clean', lines: [{ productId: p1, qty: 2 }] }), 'return');
  const r2 = await ok(call(app, 'POST', `/api/erp/sales/pos/docs/${r.id}/edit`, S1, { personId: per.id, lines: [{ productId: p1, qty: 1 }] }), 'edit return');
  assert.deepEqual([r2.type, r2.kind, r2.total], ['return', 'clean', 11000], 'kept the return price');
  assert.equal((await ok(call(app, 'GET', `/api/erp/sales/customers/${per.id}`, S1), 'c2')).balance, 24000);
  assert.equal(qty(p1), 48);
  assert.ok(db.prepare("SELECT 1 FROM docs WHERE id = ? AND status = 'cancelled'").get(r.id));
});

test("5.8: without it the seller never sees a customer's balance (the receipt keeps it); on once for everyone at the till", async () => {
  const { app, db, ok, p1, user } = await base();
  const noBal = user('s3', ['sales.pos', 'sales.pos_own']);
  const S3 = await login(app, 's3', 'pass1234');
  const per = await ok(call(app, 'POST', '/api/erp/sales/pos/persons', S3, { name: 'Karim' }), 'person');
  assert.equal('balance' in per, false);
  const s = await ok(call(app, 'POST', '/api/erp/sales/pos/sale', S3, { personId: per.id, lines: [{ productId: p1, qty: 2 }], payments: [{ method: 'debt', amount: 20000 }] }), 'sale');
  assert.equal('balance_after' in s, false);
  const list = await ok(call(app, 'GET', '/api/erp/sales/pos/persons?q=Karim', S3), 'persons');
  assert.equal('balance' in list[0], false);
  assert.ok(list[0].price_type_id, 'the price type for offline pricing');
  assert.equal((await ok(call(app, 'GET', '/api/erp/sales/pos/docs?type=sale', S3), 'docs')).some((d) => 'balance_after' in d), false);
  assert.match((await ok(call(app, 'GET', `/api/erp/sales/pos/receipt/${s.id}`, S3), 'receipt')).html, /20[\s ,.]?000/);
  // the once-on grant
  db.prepare("DELETE FROM settings WHERE key = 'perm_pos_balance_v1'").run();
  assert.ok(grantPosBalance(db) >= 1);
  assert.ok(JSON.parse(db.prepare('SELECT permissions FROM users WHERE id = ?').get(noBal).permissions).includes('sales.pos_balance'));
  assert.equal(grantPosBalance(db), 0, 'only once');
});

test('till: every price type on the products (offline), the cart receipt before Sotish, auto-print switches', async () => {
  const { app, b, ok, p1, user } = await base();
  user('s4', ['sales.pos', 'sales.pos_return']);
  const S4 = await login(app, 's4', 'pass1234');
  const all = await ok(call(app, 'GET', '/api/erp/sales/pos/products?all=1', S4), 'all');
  const q = all.find((x) => x.id === p1);
  assert.equal(Object.values(q.prices)[0], 10000);
  const pr = await ok(call(app, 'POST', '/api/erp/sales/pos/receipt-preview', S4, { lines: [{ productId: p1, qty: 3 }] }), 'preview');
  assert.match(pr.html, /Dastlabki chek/);
  assert.match(pr.html, /Qatiq/);
  const v0 = await ok(call(app, 'GET', '/api/erp/sales/pos/view', S4), 'view');
  assert.deepEqual([v0.printSale, v0.printReturn], [true, true]);
  await ok(call(app, 'PUT', '/api/erp/sales/pos-view', b, { printSale: false }), 'off');
  const v1 = await ok(call(app, 'GET', '/api/erp/sales/pos/view', S4), 'view 2');
  assert.deepEqual([v1.printSale, v1.printReturn], [false, true]);
});

test('5.9 Tahrirlash keeps the receipt\'s own customer when none is sent; a customer sent on purpose is used; default cashbox setting', async () => {
  const { app, b, ok, p1, user } = await base();
  user('s5', ['sales.pos', 'sales.pos_own', 'sales.pos_edit_own', 'sales.pos_balance']);
  const S5 = await login(app, 's5', 'pass1234');
  const a = await ok(call(app, 'POST', '/api/erp/sales/pos/persons', S5, { name: 'Abduvohid' }), 'a');
  const o = await ok(call(app, 'POST', '/api/erp/sales/pos/persons', S5, { name: 'Orifxon' }), 'o');
  const s = await ok(call(app, 'POST', '/api/erp/sales/pos/sale', S5, { personId: a.id, lines: [{ productId: p1, qty: 2 }], payments: [{ method: 'debt', amount: 20000 }] }), 'sale');
  const e = await ok(call(app, 'POST', `/api/erp/sales/pos/docs/${s.id}/edit`, S5, { lines: [{ productId: p1, qty: 1 }], payments: [{ method: 'debt', amount: 10000 }] }), 'edit');
  assert.equal(e.person.id, a.id, 'no personId → the same customer');
  const e2 = await ok(call(app, 'POST', `/api/erp/sales/pos/docs/${e.id}/edit`, S5, { personId: o.id, lines: [{ productId: p1, qty: 1 }], payments: [{ method: 'debt', amount: 10000 }] }), 'edit 2');
  assert.equal(e2.person.id, o.id, 'a customer chosen on purpose');
  assert.equal((await ok(call(app, 'GET', `/api/erp/sales/customers/${a.id}`, S5), 'ca')).balance, 0);
  // Kirim / to'lov forms: Asosiy kassa first unless set otherwise
  const cash = await ok(call(app, 'GET', '/api/erp/finance/cash', b), 'cash');
  const main = cash.boxes.find((x) => x.is_main);
  assert.equal(cash.defaultCashbox, main.id);
  const seh = cash.boxes.find((x) => x.kind === 'seh');
  await ok(call(app, 'PUT', '/api/erp/finance/default-cashbox', b, { cashboxId: seh.id }), 'set');
  assert.equal((await ok(call(app, 'GET', '/api/erp/finance/cash', b), 'cash 2')).defaultCashbox, seh.id);
  assert.equal((await ok(call(app, 'GET', '/api/erp/finance/pos-cashbox', b), 'pc')).defaultId, seh.id);
});

test("Izoh of a sale: kept, seen in Savdolar, the customer's page, the counterparty, the Kassa and the Dashboard; never on the receipt; an edit keeps or changes it", async () => {
  const { app, b, ok, p1, user } = await base();
  user('s1', ['sales.pos', 'sales.pos_return', 'sales.pos_own', 'sales.pos_edit_own']);
  const S1 = await login(app, 's1', 'pass1234');
  const per = await ok(call(app, 'POST', '/api/erp/sales/pos/persons', S1, { name: 'Vali' }), 'person');
  const sale = (x) => ok(call(app, 'POST', '/api/erp/sales/pos/sale', S1, { personId: per.id, lines: [{ productId: p1, qty: 1 }], payments: [{ method: 'cash', amount: 10000 }], ...x }), 'sale');
  assert.equal((await sale({ note: '   ' })).note, null);
  assert.equal((await sale({ note: 'x'.repeat(400) })).note.length, 300);
  const s = await sale({ note: "  Ertaga olib ketadi <b>  " });
  assert.equal(s.note, 'Ertaga olib ketadi <b>');
  assert.equal((await ok(call(app, 'GET', '/api/erp/sales/pos/docs?type=sale', S1), 'list'))[0].note, s.note);
  assert.equal((await ok(call(app, 'GET', `/api/erp/sales/customers/${per.id}`, b), 'customer')).docs[0].note, s.note);
  const feed = (await ok(call(app, 'GET', '/api/erp/finance/cash/feed', b), 'feed')).find((r) => r.label === s.label);
  assert.deepEqual([feed.type, feed.note], ['Oddiy savdo', s.note]);
  const cp = (await ok(call(app, 'GET', '/api/erp/sales/counterparties?all=1', b), 'cps')).find((c) => c.members.some((m) => m.role === 'person' && m.id === per.id));
  assert.equal((await ok(call(app, 'GET', `/api/erp/sales/counterparties/${cp.key}/profile`, b), 'profile')).trades.find((t) => t.doc_id === s.id).note, s.note);
  assert.ok(!(await ok(call(app, 'GET', `/api/erp/sales/pos/receipt/${s.id}`, S1), 'receipt')).html.includes('Ertaga'));
  // edited: not sent = kept, sent = changed, empty = removed
  const edit = (id, x) => ok(call(app, 'POST', `/api/erp/sales/pos/docs/${id}/edit`, S1, { lines: [{ productId: p1, qty: 1 }], payments: [{ method: 'cash', amount: 10000 }], ...x }), 'edit');
  const e1 = await edit(s.id, {}); assert.equal(e1.note, s.note);
  const e2 = await edit(e1.id, { note: 'Boshqa' }); assert.equal(e2.note, 'Boshqa');
  assert.equal((await edit(e2.id, { note: '' })).note, null);
  // a return's note stays its kind, not an Izoh
  const r = await ok(call(app, 'POST', '/api/erp/sales/pos/return', S1, { kind: 'clean', personId: per.id, lines: [{ productId: p1, qty: 1 }], note: 'x' }), 'return');
  assert.equal(r.note, null);
});
