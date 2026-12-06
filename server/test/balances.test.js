import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss } from './helpers.js';
import { supplierBalance } from '../src/ledger.js';
import { roleBalance } from '../src/erp/cash.js';

const F = '/api/erp/finance';

test("Balanslar: per-role lists with totals; Balanslarni o'rnatish sets many role balances in one document (+ they owe us), and cancelling puts them back", async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const person = Number(db.prepare("INSERT INTO persons (name, opening_balance) VALUES ('Ali aka', 20000)").run().lastInsertRowid);
  const vendor = (await call(app, 'POST', `${F}/vendors`, b, { name: 'Idish zavodi' })).body.id;

  // the role pages: + they owe us; totals at the top
  const persons = (await call(app, 'GET', `${F}/balances/role/person`, b)).body;
  assert.equal(persons.rows.find((r) => r.id === person).balance, 20000);
  assert.equal(persons.totals.theyOwe, 20000);
  const households = (await call(app, 'GET', `${F}/balances/role/household`, b)).body;
  assert.ok(households.rows.length > 0);
  assert.equal((await call(app, 'GET', `${F}/balances/role/xyz`, b)).status, 400);

  // the search finds every role record by name
  const found = (await call(app, 'GET', `${F}/balance-sets/candidates?q=ali`, b)).body;
  assert.ok(found.some((r) => r.role === 'person' && r.id === person));

  const hBefore = supplierBalance(db, 1);
  const r = await call(app, 'POST', `${F}/balance-sets`, b, { note: "noto'g'ri hisoblangan", lines: [
    { role: 'person', id: person, target: -5000 }, // we owe the customer 5 000
    { role: 'vendor', id: vendor, target: -300000 }, // we owe the vendor 300 000
    { role: 'household', id: 1, target: 12000 }, // the household owes us 12 000
  ] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const d = r.body;
  assert.equal(d.label, 'BO-1');
  assert.deepEqual(d.lines.map((l) => [l.before, l.diff, l.after]), [[20000, -25000, -5000], [0, -300000, -300000], [-hBefore, 12000 + hBefore, 12000]]);
  assert.equal(roleBalance(db, 'person', person), -5000);
  assert.equal(roleBalance(db, 'vendor', vendor), -300000);
  assert.equal(supplierBalance(db, 1), -12000, 'milk ledger: + = we owe, so −12 000');
  // the same record twice in one document is refused; an empty one too
  assert.equal((await call(app, 'POST', `${F}/balance-sets`, b, { lines: [{ role: 'person', id: person, target: 1 }, { role: 'person', id: person, target: 2 }] })).status, 400);
  assert.equal((await call(app, 'POST', `${F}/balance-sets`, b, { lines: [] })).status, 400);
  // the list of documents
  const list = (await call(app, 'GET', `${F}/balance-sets`, b)).body;
  assert.equal(list[0].count, 3);

  // cancel: back to what they were
  assert.equal((await call(app, 'POST', `${F}/balance-sets/${d.id}/cancel`, b, {})).status, 400, 'a reason is needed');
  assert.equal((await call(app, 'POST', `${F}/balance-sets/${d.id}/cancel`, b, { reason: 'xato' })).body.status, 'cancelled');
  assert.equal(roleBalance(db, 'person', person), 20000);
  assert.equal(roleBalance(db, 'vendor', vendor), 0);
  assert.equal(supplierBalance(db, 1), hBefore);
  // the counterparty page sums every role of a counterparty
  const cps = (await call(app, 'GET', `${F}/balances/counterparties`, b)).body;
  assert.equal(cps.rows.find((c) => c.name === 'Ali aka').balance, 20000);
});

test("Ko'rdim: an alert hidden once is not shown to that person again (others still see it)", async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const { addAlert } = await import('../src/erp/stock.js');
  addAlert(db, 'stock.negative', 'Sinov ogohlantirish', {}, null);
  const mine = (await call(app, 'GET', '/api/erp/alerts/mine', b)).body;
  const a = mine.find((x) => x.text === 'Sinov ogohlantirish');
  assert.ok(a);
  assert.equal((await call(app, 'POST', `/api/erp/alerts/${a.id}/seen`, b, {})).status, 200);
  assert.ok(!(await call(app, 'GET', '/api/erp/alerts/mine', b)).body.some((x) => x.id === a.id), 'gone after Ko\'rdim');
  assert.ok((await call(app, 'GET', '/api/erp/alerts', b)).body.some((x) => x.id === a.id), 'still open in the managers\' list');
});

test("The app's Moliya for a balances right: a household's history (7.8) and every cashbox's movements of the day, without cashbox balances", async () => {
  const { login } = await import('./helpers.js');
  const { app, db } = setup();
  const b = await boss(app);
  const mk = async (l, perms) => {
    const r = await call(app, 'POST', '/api/admin/staff', b, { name: l, login: l, password: 'pass1234', permissions: perms });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return login(app, l, 'pass1234');
  };
  const bux = await mk('bux', ['debts.view']);
  const none = await mk('none1', ['stock.transfer']);
  // a payment to the household (from the boss) and an expense: both are today's movements
  const pay = await call(app, 'POST', '/api/admin/payments', b, { supplierId: 1, amount: 15000, method: 'cash' });
  assert.equal(pay.status, 200, JSON.stringify(pay.body));
  const h = await call(app, 'GET', `${F}/balances/household/1`, bux);
  assert.equal(h.status, 200, JSON.stringify(h.body));
  assert.ok(h.body.entries.some((e) => e.kind === 'payment' && e.amount === 15000), 'the payment is in the history');
  assert.equal(h.body.balance, supplierBalance(db, 1));
  assert.equal((await call(app, 'GET', `${F}/balances/household/1`, none)).status, 403);
  assert.equal((await call(app, 'GET', `${F}/balances/role/vendor`, bux)).status, 403, 'only the open groups');
  const day = await call(app, 'GET', `${F}/cash/day`, bux);
  assert.equal(day.status, 200, JSON.stringify(day.body));
  assert.ok(day.body.list.some((r) => r.dir === 'out' && r.amount === 15000), "today's payment is listed");
  assert.equal(day.body.totals.out, 15000);
  assert.equal(day.body.list.some((r) => 'balance' in r), false, 'no cashbox balances');
  assert.equal((await call(app, 'GET', `${F}/cash/day`, none)).status, 403);
  assert.equal((await call(app, 'GET', `${F}/cash`, bux)).status, 403, 'the Kassa itself stays closed');
});

test("The app's To'lov from Balanslar: only the sum — cash from the Asosiy kassa; a re-send is the same payment", async () => {
  const { login } = await import('./helpers.js');
  const { app, db } = setup();
  const b = await boss(app);
  const r0 = await call(app, 'POST', '/api/admin/staff', b, { name: 'bux2', login: 'bux2', password: 'pass1234', permissions: ['debts.view', 'payments.create'] });
  assert.equal(r0.status, 200, JSON.stringify(r0.body));
  const bux = await login(app, 'bux2', 'pass1234');
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id;
  const before = supplierBalance(db, 1);
  const body = { uuid: 'bal-pay-1', supplierId: 1, amount: 20000, method: 'cash' };
  const p1 = await call(app, 'POST', '/api/admin/payments', bux, body);
  assert.equal(p1.status, 200, JSON.stringify(p1.body));
  const p2 = await call(app, 'POST', '/api/admin/payments', bux, body);
  assert.equal(p2.status, 200, JSON.stringify(p2.body));
  assert.equal(p2.body.id, p1.body.id, 'the same payment');
  assert.equal(supplierBalance(db, 1), before - 20000, 'paid once');
  const e = db.prepare("SELECT cashbox_id, amount FROM cash_entries WHERE payment_id = ? AND kind = 'household'").all(p1.body.id);
  assert.deepEqual(e.map((x) => [x.cashbox_id, x.amount]), [[main, -20000]], 'from the Asosiy kassa');
});
