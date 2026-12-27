import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss, putPrice } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';

// Oddiy sotuv (POS): sale with several payment methods, on credit to a customer,
// returns (clean / expired) off the balance or paid back from the cashboxes, receipt.
async function base() {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const fin = (await ok(call(app, 'GET', '/api/erp/warehouses', b), 'whs')).find((w) => w.stage_code === 'finished').id; // finished goods: the Tayyor mahsulot ombori
  const p1 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq 900', kind: 'finished', unit: 'dona' }), 'p1')).id;
  const p2 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Smetana', kind: 'finished', unit: 'dona' }), 'p2')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p1, qty: 50, unitCost: 6000 }, { productId: p2, qty: 50, unitCost: 8000 }] }), 'opening');
  await ok(putPrice(app, b, p1, 'base', 10000), 'base');
  await ok(putPrice(app, b, p1, 'r', 12000), 'retail');
  await ok(putPrice(app, b, p2, 'base', 15000), 'base2');
  await ok(putPrice(app, b, p2, 'r', 15000), 'retail2');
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
  const pl = (code) => db.prepare('SELECT COALESCE(SUM(e.amount), 0) a FROM pnl_entries e WHERE e.code = ?').get(code).a;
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

test('POS 5.7: semi-finished and reprocessed goods are priced and sold from any warehouse or stage; without 5.7 only the own warehouse', async () => {
  const { app, db, b, ok, fin, p1, qty } = await base();
  const pour = db.prepare("SELECT id FROM warehouses WHERE stage_code = 'pour'").get().id;
  const other = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Ikkinchi ombor', kind: 'general' }), 'wh2')).id;
  const semi = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq quyma', kind: 'semi', unit: 'kg', forSale: true }), 'semi')).id;
  const rec = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qayta ishlangan qatiq', kind: 'recycled', unit: 'kg', forSale: true }), 'rec')).id;
  const types = (await ok(call(app, 'GET', '/api/erp/sales/price-types', b), 'types')).list;
  const pt = types.find((x) => x.target === 'default');
  const detail = await ok(call(app, 'GET', `/api/erp/sales/price-types/${pt.id}`, b), 'detail');
  assert.ok(detail.products.some((x) => x.id === rec), 'Qayta ishlangan is in Narxlar');
  assert.ok(detail.products.some((x) => x.id === semi), 'quyma is in Narxlar');
  await ok(putPrice(app, b, semi, 'r', 9000), 'semi price');
  await ok(putPrice(app, b, rec, 'r', 5000), 'rec price');
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: pour }, lines: [{ productId: semi, qty: 20, unitCost: 4000 }] }), 'semi at the stage');
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: other }, lines: [{ productId: p1, qty: 10, unitCost: 6000 }] }), 'p1 elsewhere');
  const H = (login1, perms) => {
    const id = Number(db.prepare("INSERT INTO users (login, name, password_hash, permissions) VALUES (?, ?, ?, ?)").run(login1, login1, bcrypt.hashSync('pass1234', 4), JSON.stringify(perms)).lastInsertRowid);
    ensureDeviceSlots(db, id);
    return login(app, login1, 'pass1234');
  };
  const plain = await H('s0', ['sales.pos', 'sales.pos_return']);
  const any = await H('s7', ['sales.pos', 'sales.pos_any', 'sales.pos_return']);
  const list0 = await ok(call(app, 'GET', '/api/erp/sales/pos/products', plain), 'list 0');
  assert.ok(!list0.some((x) => x.id === semi), 'without 5.7 the stage stock is not offered');
  assert.equal(list0.find((x) => x.id === p1).stock, 50, 'only the own warehouse');
  const list7 = await ok(call(app, 'GET', '/api/erp/sales/pos/products', any), 'list 7');
  assert.equal(list7.find((x) => x.id === semi).stock, 20);
  assert.equal(list7.find((x) => x.id === p1).stock, 60, 'own + other warehouses');
  assert.equal((await call(app, 'POST', '/api/erp/sales/pos/sale', plain, { lines: [{ productId: semi, qty: 2 }], payments: [{ method: 'cash', amount: 18000 }] })).status, 400, 'no 5.7');
  const s = await ok(call(app, 'POST', '/api/erp/sales/pos/sale', any, { lines: [{ productId: semi, qty: 2 }], payments: [{ method: 'cash', amount: 18000 }] }), 'semi sold');
  assert.equal(qty(pour, semi), 18, 'taken from the stage');
  assert.ok(s.id);
  // the own warehouse first; when it holds too little, the place holding the whole quantity
  await ok(call(app, 'POST', '/api/erp/sales/pos/sale', any, { lines: [{ productId: p1, qty: 45 }], payments: [{ method: 'cash', amount: 45 * 12000 }] }), 'own first');
  assert.deepEqual([qty(fin, p1), qty(other, p1)], [5, 10]);
  await ok(call(app, 'POST', '/api/erp/sales/pos/sale', any, { lines: [{ productId: p1, qty: 8 }], payments: [{ method: 'cash', amount: 8 * 12000 }] }), 'other');
  assert.deepEqual([qty(fin, p1), qty(other, p1)], [5, 2]);
  // a finished product sitting at a production stage is not sold from there, even with 5.7
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: pour }, lines: [{ productId: p1, qty: 30, unitCost: 6000 }] }), 'p1 at the stage');
  assert.equal((await ok(call(app, 'GET', '/api/erp/sales/pos/products', any), 'list 7b')).find((x) => x.id === p1).stock, 7, 'the stage is not counted');
  // too little in the warehouses: as without 5.7, the own warehouse is used (it goes below zero), never the stage
  await ok(call(app, 'POST', '/api/erp/sales/pos/sale', any, { lines: [{ productId: p1, qty: 20 }], payments: [{ method: 'cash', amount: 20 * 12000 }] }), 'short');
  assert.deepEqual([qty(fin, p1), qty(pour, p1)], [-15, 30], 'the stage keeps its goods');
  // a clean return of the stage product goes back where it was sold from
  await ok(call(app, 'POST', '/api/erp/sales/pos/return', any, { kind: 'clean', lines: [{ productId: semi, qty: 1 }], payments: [{ method: 'cash', amount: 9000 }] }), 'return');
  assert.equal(qty(pour, semi), 19);
});

test('5.7 is switched on once for everyone who may sell at the till', async () => {
  const { grantPosAny } = await import('../src/db/index.js');
  const { db } = setup();
  const add = (l, perms) => Number(db.prepare("INSERT INTO users (login, name, password_hash, permissions) VALUES (?, ?, 'x', ?)").run(l, l, JSON.stringify(perms)).lastInsertRowid);
  const a = add('a1', ['sales.pos']); const c = add('c1', ['stock.transfer']);
  db.prepare("DELETE FROM settings WHERE key = 'perm_pos_any_v1'").run();
  assert.equal(grantPosAny(db), 1);
  const P = (id) => JSON.parse(db.prepare('SELECT permissions FROM users WHERE id = ?').get(id).permissions);
  assert.ok(P(a).includes('sales.pos_any'));
  assert.ok(!P(c).includes('sales.pos_any'));
  db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify(['sales.pos']), a);
  assert.equal(grantPosAny(db), 0, 'once — switching it off stays off');
});

test('Birlashtirish: two cards of one person become one — receipts, payments, waiting kirim, balance, price, old ids', async () => {
  const { app, db, b, T, ok, p1, main } = await base();
  const S = '/api/erp/sales'; const F = '/api/erp/finance';
  const staff = await ok(call(app, 'POST', `${S}/counterparties`, b, { name: 'Shukur (xodim)', phone: '901112233', roles: ['staff', 'person'] }), 'staff');
  const other = await ok(call(app, 'POST', `${S}/counterparties`, b, { name: 'Shukur Fargona', roles: ['person'] }), 'other');
  const [A, B] = [staff, other].map((c) => c.members.find((m) => m.role === 'person').id);
  await ok(call(app, 'POST', `${S}/price-types`, b, { name: 'Ekspeditor', target: 'customers', targets: [other.key], items: [{ productId: p1, price: 9000, onSale: true }] }), 'prices');
  const sale = (personId, qty, sum) => ok(call(app, 'POST', `${S}/pos/sale`, T, { personId, lines: [{ productId: p1, qty }], payments: [{ method: 'debt', amount: sum }] }), 'sale');
  const s1 = await sale(A, 2, 24000);
  const s2 = await sale(B, 3, 27000);
  db.prepare('UPDATE persons SET opening_balance = 1000 WHERE id = ?').run(A);
  db.prepare("INSERT INTO party_entries (party_type, party_id, amount, kind, at) VALUES ('staff', ?, -5000, 'salary', '2026-12-01T10:00:00Z')").run(staff.members.find((m) => m.role === 'staff').id);
  const type = db.prepare("SELECT id FROM cash_types WHERE role = 'person' AND direction = 'in'").get().id;
  const naqd = db.prepare("SELECT id FROM payment_methods WHERE name = 'Naqd'").get().id;
  await ok(call(app, 'POST', `${F}/cash/tx`, b, { typeId: type, cashboxId: main, methodId: naqd, amount: 7000, partyId: B }), 'pay');
  await ok(call(app, 'POST', `${F}/cash/tx`, b, { typeId: type, cashboxId: main, methodId: naqd, amount: 500, partyId: A }), 'pay 2');
  const wait = db.prepare("SELECT id FROM docs WHERE type = 'cash_tx' ORDER BY id DESC LIMIT 1").get();
  const meta = () => JSON.parse(db.prepare('SELECT meta FROM docs WHERE id = ?').get(wait.id).meta);
  db.prepare("UPDATE docs SET meta = json_set(meta, '$.request', json('{\"partyId\":' || ? || '}')) WHERE id = ?").run(A, wait.id);

  const pre = await ok(call(app, 'GET', `${S}/counterparties/${staff.key}/merge?with=${other.key}`, b), 'preview');
  assert.deepEqual([pre.keep.balance, pre.drop.balance, pre.balance], [19500, 20000, 39500]);
  assert.deepEqual([pre.keep.receipts, pre.drop.receipts, pre.drop.payments, pre.drop.priceLists[0].name], [1, 1, 1, 'Ekspeditor']);
  assert.equal((await call(app, 'POST', `${S}/counterparties/${staff.key}/merge`, T, { with: other.key })).status, 403);
  assert.equal((await call(app, 'POST', `${S}/counterparties/${staff.key}/merge`, b, { with: staff.key })).status, 400);
  const m = await ok(call(app, 'POST', `${S}/counterparties/${staff.key}/merge`, b, { with: other.key, name: 'Shukur', usePricesOf: 'drop' }), 'merge');
  assert.deepEqual([m.name, m.phone, m.balance, m.roles.sort().join()], ['Shukur', '901112233', 39500, 'person,staff']);
  assert.equal(m.members.filter((x) => x.role === 'person').length, 1);
  assert.equal((await call(app, 'GET', `${S}/counterparties/${other.key}`, b)).status, 404);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM backups WHERE reason LIKE 'Kontragentlarni%'").get().n, 1);
  const stay = m.members.find((x) => x.role === 'person').id;
  const gone = stay === A ? B : A;
  assert.equal(meta().partyId, stay); assert.equal(meta().request.partyId, stay);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM docs WHERE person_id = ?').get(gone).n, 0);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  // the card shows both histories; the chosen price list applies; cancelling an old receipt still works
  const prof = await ok(call(app, 'GET', `${S}/counterparties/${staff.key}/profile?from=2020-01-01&to=2099-01-01`, b), 'profile');
  assert.deepEqual(prof.trades.map((t) => t.label).sort(), [s1.label, s2.label].sort());
  assert.equal(prof.payments.length, 2);
  // a device that still has the old customer in its queue
  const s3 = await sale(gone, 1, 9000);
  assert.equal(s3.person.id, stay);
  await ok(call(app, 'POST', `${S}/pos/docs/${s1.id}/cancel`, b, { reason: 'x' }), 'cancel');
  assert.equal((await ok(call(app, 'GET', `${S}/counterparties/${staff.key}`, b), 'card')).balance, 39500 + 9000 - 24000);
  // two staff records are never merged
  const st2 = await ok(call(app, 'POST', `${S}/counterparties`, b, { name: 'Boshqa', roles: ['staff'] }), 'staff 2');
  assert.match((await call(app, 'POST', `${S}/counterparties/${staff.key}/merge`, b, { with: st2.key })).body.error, /xodim/);
});

test("A customer's balance at the till is the whole Kontragent balance; who is not a customer is not listed", async () => {
  const { app, db, b, T, ok, p1, main } = await base();
  const S = '/api/erp/sales'; const F = '/api/erp/finance';
  const c = await ok(call(app, 'POST', `${S}/counterparties`, b, { name: 'Orif', phone: '901110022', roles: ['person', 'agent', 'household'] }), 'cp');
  await ok(call(app, 'POST', `${S}/counterparties`, b, { name: 'Orif xodim', roles: ['staff'] }), 'staff only');
  const id = (r) => c.members.find((m) => m.role === r).id;
  db.prepare("INSERT INTO party_entries (party_type, party_id, amount, kind, at) VALUES ('agent', ?, 50000, 'load', '2026-12-01T10:00:00Z')").run(id('agent'));
  db.prepare('UPDATE suppliers SET opening_balance = 20000 WHERE id = ?').run(id('household'));
  const till = async () => ok(call(app, 'GET', `${S}/pos/persons?q=Orif`, T), 'till');
  const card = async () => (await ok(call(app, 'GET', `${S}/counterparties/${c.key}`, b), 'card')).balance;
  let l = await till();
  assert.deepEqual(l.map((x) => [x.name, x.balance]), [['Orif', 30000]], 'the staff-only one is not listed');
  const s1 = await ok(call(app, 'POST', `${S}/pos/sale`, T, { personId: id('person'), lines: [{ productId: p1, qty: 2 }], payments: [{ method: 'debt', amount: 24000 }] }), 'sale');
  assert.deepEqual([s1.balance_before, s1.balance_after], [30000, 54000]);
  const r1 = await ok(call(app, 'POST', `${S}/pos/return`, T, { personId: id('person'), kind: 'clean', lines: [{ productId: p1, qty: 1 }] }), 'return');
  assert.deepEqual([r1.balance_before, r1.balance_after], [54000, 42000]);
  const type = db.prepare("SELECT id FROM cash_types WHERE role = 'person' AND direction = 'in'").get().id;
  const naqd = db.prepare("SELECT id FROM payment_methods WHERE name = 'Naqd'").get().id;
  assert.equal((await ok(call(app, 'GET', `${F}/cash/parties?role=person&q=Orif`, b), 'parties'))[0].balance, 42000);
  await ok(call(app, 'POST', `${F}/cash/tx`, b, { typeId: type, cashboxId: main, methodId: naqd, amount: 2000, partyId: id('person') }), 'kirim');
  const m = JSON.parse(db.prepare("SELECT meta FROM docs WHERE type = 'cash_tx' ORDER BY id DESC LIMIT 1").get().meta);
  assert.deepEqual([m.balance_before, m.balance_after], [42000, 40000]);
  l = await till();
  assert.equal(l[0].balance, 40000); assert.equal(await card(), 40000);
  const d = await ok(call(app, 'GET', `${S}/customers/${id('person')}`, b), 'customer');
  assert.deepEqual([d.balance, d.own_balance, d.entries[0].balance], [40000, 10000, 10000]);
  // Balanslar keeps each section's own part, so nothing is counted twice
  const sec = await ok(call(app, 'GET', `${F}/balances/role/person?q=Orif`, b), 'section');
  assert.match(JSON.stringify(sec), /"balance":10000/);
});
