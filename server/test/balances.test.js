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
