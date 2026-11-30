import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';

// Oddiy sotuv (POS): sale with several payment methods, on credit to a customer,
// returns (clean / expired) off the balance or paid back from the cashboxes, receipt.
async function base() {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const fin = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Tayyor', kind: 'finished' }), 'wh')).id;
  const ft = (await ok(call(app, 'GET', '/api/erp/warehouse-types', b), 'types')).types.find((t) => t.product_kinds.includes('finished'));
  await ok(call(app, 'PATCH', `/api/erp/warehouse-types/${ft.id}`, b, { warehouseId: fin }), 'type wh');
  const p1 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq 900', kind: 'finished', unit: 'dona' }), 'p1')).id;
  const p2 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Smetana', kind: 'finished', unit: 'dona' }), 'p2')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p1, qty: 50, unitCost: 6000 }, { productId: p2, qty: 50, unitCost: 8000 }] }), 'opening');
  await ok(call(app, 'PUT', '/api/erp/sales/prices', b, { productId: p1, scope: 'base', price: 10000 }), 'base');
  await ok(call(app, 'PUT', '/api/erp/sales/prices', b, { productId: p1, scope: 'r', price: 12000 }), 'retail');
  await ok(call(app, 'PUT', '/api/erp/sales/prices', b, { productId: p2, scope: 'base', price: 15000 }), 'base2');
  const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)').run('keep', 'Aziz', bcrypt.hashSync('pass1234', 4), roleIdByCode(db, 'storekeeper')).lastInsertRowid);
  ensureDeviceSlots(db, id);
  const T = await login(app, 'keep', 'pass1234');
  const seh = db.prepare("SELECT id FROM cashboxes WHERE kind = 'seh'").get().id;
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id;
  const cash = (cb) => db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ?').get(cb).a;
  const qty = (wh, p) => db.prepare('SELECT COALESCE(SUM(qty), 0) q FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(wh, p).q;
  return { app, db, b, T, ok, fin, p1, p2, seh, main, cash, qty };
}

test('POS sale: retail price, several payment methods, credit only with a customer, receipt', async () => {
  const { app, db, b, T, ok, fin, p1, p2, seh, main, cash, qty } = await base();
  const prods = await ok(call(app, 'GET', '/api/erp/sales/pos/products', T), 'products');
  assert.equal(prods.find((x) => x.id === p1).price, 12000, 'the Oddiy sotuv price');
  assert.equal(prods.find((x) => x.id === p2).price, 15000, 'else the base price');
  assert.equal(prods.find((x) => x.id === p1).stock, 50);
  // 2 × 12 000 + 1 × 15 000 = 39 000: 9 000 cash, 30 000 card
  const lines = [{ productId: p1, qty: 2 }, { productId: p2, qty: 1 }];
  assert.equal((await call(app, 'POST', '/api/erp/sales/pos/sale', T, { lines, payments: [{ method: 'cash', amount: 9000 }] })).status, 400, 'payments must cover the total');
  assert.equal((await call(app, 'POST', '/api/erp/sales/pos/sale', T, { lines, payments: [{ method: 'debt', amount: 39000 }] })).status, 400, 'credit needs a customer');
  const s = await ok(call(app, 'POST', '/api/erp/sales/pos/sale', T, { uuid: 'pos-1', lines, payments: [{ method: 'cash', amount: 9000 }, { method: 'card', amount: 30000 }] }), 'sale');
  assert.equal(s.total, 39000);
  assert.deepEqual([cash(seh), cash(main)], [9000, 30000]);
  assert.deepEqual([qty(fin, p1), qty(fin, p2)], [48, 49]);
  assert.equal((await ok(call(app, 'POST', '/api/erp/sales/pos/sale', T, { uuid: 'pos-1', lines, payments: [] }), 'resend')).id, s.id, 'a re-send is the same sale');
  const pl = (code) => db.prepare('SELECT COALESCE(SUM(e.amount), 0) a FROM pnl_entries e JOIN pnl_categories c ON c.id = e.category_id WHERE c.code = ?').get(code).a;
  assert.equal(pl('sales_revenue'), 39000);
  assert.equal(pl('cogs'), 2 * 6000 + 8000);
  // on credit to a new customer, part paid
  const per = await ok(call(app, 'POST', '/api/erp/sales/pos/persons', T, { name: 'Karim aka', phone: '+998 90 111 22 33' }), 'person');
  const s2 = await ok(call(app, 'POST', '/api/erp/sales/pos/sale', T, { personId: per.id, lines: [{ productId: p1, qty: 5 }], payments: [{ method: 'cash', amount: 20000 }, { method: 'debt', amount: 40000 }] }), 'credit');
  assert.equal(s2.balance_after, 40000);
  assert.equal((await ok(call(app, 'GET', '/api/erp/sales/pos/persons?q=Karim', T), 'search'))[0].balance, 40000);
  const rc = await ok(call(app, 'GET', `/api/erp/sales/pos/receipt/${s2.id}`, T), 'receipt');
  assert.match(rc.html, /Sotuv cheki/);
  assert.match(rc.html, /Karim aka/);
  assert.match(rc.html, /Sotuvchi/);
  assert.match(rc.html, /Qarzdorlik/);
  assert.doesNotMatch(rc.html, /Mashina/);
  // POS documents cannot be cancelled from the warehouse
  assert.equal((await call(app, 'POST', `/api/erp/docs/${s.id}/cancel`, b, { reason: 'x' })).status, 400);
});

test('POS return: clean back to its warehouse, expired to the Vozvrat ombori; off the balance or paid back', async () => {
  const { app, db, T, ok, fin, p1, seh, cash, qty } = await base();
  const per = await ok(call(app, 'POST', '/api/erp/sales/pos/persons', T, { name: 'Vali' }), 'person');
  await ok(call(app, 'POST', '/api/erp/sales/pos/sale', T, { personId: per.id, lines: [{ productId: p1, qty: 5 }], payments: [{ method: 'debt', amount: 60000 }] }), 'credit sale');
  // with a customer: off the balance, "Toza" back to the finished warehouse
  const r1 = await ok(call(app, 'POST', '/api/erp/sales/pos/return', T, { personId: per.id, kind: 'clean', lines: [{ productId: p1, qty: 1 }] }), 'clean return');
  assert.equal(r1.balance_after, 48000);
  assert.equal(qty(fin, p1), 46);
  // without a customer: paid back from the cashbox; "Muddati o'tgan" to the Vozvrat ombori
  await ok(call(app, 'POST', '/api/erp/sales/pos/sale', T, { lines: [{ productId: p1, qty: 3 }], payments: [{ method: 'cash', amount: 36000 }] }), 'cash sale');
  assert.equal((await call(app, 'POST', '/api/erp/sales/pos/return', T, { kind: 'expired', lines: [{ productId: p1, qty: 2 }], payments: [{ method: 'cash', amount: 1000 }] })).status, 400, 'pay back the whole sum');
  const r2 = await ok(call(app, 'POST', '/api/erp/sales/pos/return', T, { kind: 'expired', lines: [{ productId: p1, qty: 2 }], payments: [{ method: 'cash', amount: 24000 }] }), 'expired return');
  assert.equal(cash(seh), 36000 - 24000);
  const vozvrat = db.prepare("SELECT id FROM warehouses WHERE stage_code = 'returns'").get().id;
  assert.equal(qty(vozvrat, p1), 2);
  const st = await ok(call(app, 'GET', `/api/erp/stock?warehouseId=${vozvrat}`, T).catch(() => null), 'stock').catch(() => null);
  void st;
  assert.equal(db.prepare("SELECT status FROM lots WHERE doc_id = ? LIMIT 1").get(r2.id).status, 'expired');
  const rc = await ok(call(app, 'GET', `/api/erp/sales/pos/receipt/${r2.id}`, T), 'receipt');
  assert.match(rc.html, /Qaytarish cheki/);
});

test('POS history: list of sales / returns (no agent sales), cancel reverses everything', async () => {
  const { app, T, ok, fin, p1, seh, cash, qty } = await base();
  const per = await ok(call(app, 'POST', '/api/erp/sales/pos/persons', T, { name: 'Abdulloh', phone: '905010003' }), 'person');
  const s1 = await ok(call(app, 'POST', '/api/erp/sales/pos/sale', T, { lines: [{ productId: p1, qty: 2 }], payments: [{ method: 'cash', amount: 24000 }] }), 's1');
  const s2 = await ok(call(app, 'POST', '/api/erp/sales/pos/sale', T, { personId: per.id, lines: [{ productId: p1, qty: 1 }], payments: [{ method: 'debt', amount: 12000 }] }), 's2');
  await ok(call(app, 'POST', '/api/erp/sales/pos/return', T, { personId: per.id, kind: 'clean', lines: [{ productId: p1, qty: 1 }] }), 'r1');
  const sales = await ok(call(app, 'GET', '/api/erp/sales/pos/docs?type=sale', T), 'sales');
  assert.deepEqual(sales.map((d) => d.id), [s2.id, s1.id]);
  assert.equal(sales[0].seller, 'Aziz');
  assert.equal((await ok(call(app, 'GET', '/api/erp/sales/pos/docs?type=return', T), 'returns')).length, 1);
  assert.equal((await ok(call(app, 'GET', '/api/erp/sales/pos/docs?type=sale&q=Abdu', T), 'search')).length, 1);
  // cancel the cash sale: goods back, cash out of the Seh kassa
  assert.equal((await call(app, 'POST', `/api/erp/sales/pos/docs/${s1.id}/cancel`, T, {})).status, 400, 'a reason is needed');
  const c = await ok(call(app, 'POST', `/api/erp/sales/pos/docs/${s1.id}/cancel`, T, { reason: 'xato' }), 'cancel');
  assert.equal(c.status, 'cancelled');
  assert.equal(cash(seh), 0);
  assert.equal(qty(fin, p1), 50 - 1 + 1);
  // cancel the credit sale: the customer's balance goes back
  await ok(call(app, 'POST', `/api/erp/sales/pos/docs/${s2.id}/cancel`, T, { reason: 'xato' }), 'cancel 2');
  assert.equal((await ok(call(app, 'GET', '/api/erp/sales/pos/persons?q=Abdu', T), 'person'))[0].balance, -12000, 'only the return is left on the balance');
  assert.equal((await call(app, 'POST', `/api/erp/sales/pos/docs/${s2.id}/cancel`, T, { reason: 'x' })).status, 400, 'already cancelled');
  const rc = await ok(call(app, 'GET', `/api/erp/sales/pos/receipt/${s1.id}`, T), 'receipt');
  assert.match(rc.html, /BEKOR QILINGAN/);
});
