import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss } from './helpers.js';
import { setupCash } from '../src/erp/cash.js';
import { posCashbox } from '../src/erp/pos.js';
import { supplierBalance } from '../src/ledger.js';

const F = '/api/erp/finance';
const bal = (db, id) => db.prepare('SELECT COALESCE(ROUND(SUM(amount), 2), 0) a FROM cash_entries WHERE cashbox_id = ?').get(id).a;
const catSum = (db, name) => db.prepare('SELECT COALESCE(ROUND(SUM(amount), 2), 0) a FROM pnl_entries WHERE line = ?').get(name).a;

test('Kassa: Kirim / Chiqim by transaction type — a section changes that counterparty, "Boshqa" is its own P&L line; cancel reverses', async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id;
  const seh = db.prepare("SELECT id FROM cashboxes WHERE kind = 'seh'").get().id;
  const methods = Object.fromEntries(db.prepare('SELECT name, id FROM payment_methods').all().map((m) => [m.name, m.id]));
  await call(app, 'POST', `${F}/cash-openings`, b, { cashboxId: main, amount: 1000000 });
  const { types } = (await call(app, 'GET', `${F}/cash-types`, b)).body;
  const T = (n) => types.find((t) => t.name === n);
  assert.ok(T("Mijoz to'lovi") && T("Xonadonga to'lov") && !T("Agent to'lovi"), 'seeded types; an agent pays from their app only');
  assert.equal((await call(app, 'POST', `${F}/cash-types`, b, { name: 'Agentdan pul', direction: 'in', role: 'agent' })).status, 400);
  assert.equal(T("Mijoz to'lovi").role, 'person');

  // a new "Boshqa" Chiqim type gets its own P&L line named after it
  const rent = (await call(app, 'POST', `${F}/cash-types`, b, { name: 'Ijara', direction: 'out', pnl: true })).body.id;
  assert.ok(!db.prepare('PRAGMA table_info(cash_types)').all().some((c) => c.name === 'category_id'), 'no category on a type');
  assert.equal((await call(app, 'POST', `${F}/cash-types`, b, { name: 'Xato', direction: 'in', role: 'household' })).status, 400, 'household is Chiqim only');
  const r1 = (await call(app, 'POST', `${F}/cash/tx`, b, { typeId: rent, cashboxId: main, methodId: methods.Naqd, amount: 200000, note: 'Dekabr' })).body;
  assert.equal(r1.dir, 'out');
  assert.equal(bal(db, main), 800000);
  assert.equal(catSum(db, 'Ijara'), 200000);
  // not more than the cashbox holds
  assert.equal((await call(app, 'POST', `${F}/cash/tx`, b, { typeId: rent, cashboxId: seh, methodId: methods.Naqd, amount: 1 })).status, 400);

  // Mijoz to'lovi: the customer owes less; the document shows before / change / after
  const person = Number(db.prepare("INSERT INTO persons (name, opening_balance) VALUES ('Ali aka', 50000)").run().lastInsertRowid);
  const parties = (await call(app, 'GET', `${F}/cash/parties?role=person&q=ali`, b)).body;
  assert.equal(parties[0].balance, 50000);
  const r2 = (await call(app, 'POST', `${F}/cash/tx`, b, { typeId: T("Mijoz to'lovi").id, cashboxId: seh, methodId: methods.Karta, amount: 30000, partyId: person })).body;
  assert.deepEqual([r2.balance_before, r2.change, r2.balance_after, r2.party], [50000, -30000, 20000, 'Ali aka']);
  assert.equal((await call(app, 'POST', `${F}/cash/tx`, b, { typeId: T("Mijoz to'lovi").id, cashboxId: seh, methodId: methods.Naqd, amount: 1 })).status, 400, 'a counterparty is required');

  // per method
  const o = (await call(app, 'GET', `${F}/cash`, b)).body;
  const sehBox = o.boxes.find((x) => x.id === seh);
  assert.equal(sehBox.methods.find((m) => m.name === 'Karta').balance, 30000);
  assert.equal(o.total, 830000);
  // the feed: newest first, with type, method and counterparty
  const feed = (await call(app, 'GET', `${F}/cash/feed`, b)).body;
  assert.deepEqual([feed[0].type, feed[0].dir, feed[0].method, feed[0].party], ["Mijoz to'lovi", 'in', 'Karta', 'Ali aka']);
  assert.equal(feed.filter((r) => r.dir === 'out')[0].type, 'Ijara');

  // Xonadonga to'lov: a payment in the milk ledger; voiding it there cancels the transaction
  const before = supplierBalance(db, 1);
  const r3 = (await call(app, 'POST', `${F}/cash/tx`, b, { typeId: T("Xonadonga to'lov").id, cashboxId: main, methodId: methods.Naqd, amount: 40000, partyId: 1 })).body;
  assert.equal(supplierBalance(db, 1), before - 40000);
  assert.equal(r3.change, 40000, 'we owe them less: their balance (owed to us) goes up');
  const pay = db.prepare('SELECT * FROM payments WHERE doc_id = ?').get(r3.doc_id);
  assert.equal(pay.amount, 40000);
  assert.equal((await call(app, 'POST', `/api/admin/payments/${pay.id}/void`, b, { reason: 'xato' })).status, 200);
  assert.equal(supplierBalance(db, 1), before);
  assert.equal(db.prepare('SELECT status FROM docs WHERE id = ?').get(r3.doc_id).status, 'cancelled');
  assert.equal(bal(db, main), 800000);

  // cancel from the Kassa: needs a reason; everything reverses
  assert.equal((await call(app, 'POST', `${F}/cash/feed/${r1.key}/cancel`, b, {})).status, 400);
  const c1 = (await call(app, 'POST', `${F}/cash/feed/${r1.key}/cancel`, b, { reason: 'xato' })).body;
  assert.equal(c1.cancelled, true);
  assert.equal(bal(db, main), 1000000);
  assert.equal(catSum(db, 'Ijara'), 0);
  // a used type is only switched off; an unused one goes
  assert.deepEqual((await call(app, 'DELETE', `${F}/cash-types/${rent}`, b)).body, { archived: true });
  const tmp = (await call(app, 'POST', `${F}/cash-types`, b, { name: 'Vaqtincha', direction: 'in' })).body.id;
  assert.deepEqual((await call(app, 'DELETE', `${F}/cash-types/${tmp}`, b)).body, { deleted: true });
});

test("Kassa: agent cashboxes are not company cashboxes; an old \"Agent to'lovi\" type is switched off and what waited is still accepted; extra cashboxes close into Asosiy; POS cash goes to the set cashbox", async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id;
  const seh = db.prepare("SELECT id FROM cashboxes WHERE kind = 'seh'").get().id;
  const naqd = db.prepare("SELECT id FROM payment_methods WHERE name = 'Naqd'").get().id;
  const role = Number(db.prepare("INSERT INTO roles (code, name, permissions) VALUES ('agent_t', 'Agent', '[\"sales.agent\"]')").run().lastInsertRowid);
  const agent = Number(db.prepare("INSERT INTO users (login, name, role_id, password_hash, active) VALUES ('agentx', 'Agent X', ?, 'x', 1)").run(role).lastInsertRowid);
  const box = Number(db.prepare("INSERT INTO cashboxes (name, kind, user_id) VALUES ('Agent X — agent kassasi', 'agent', ?)").run(agent).lastInsertRowid);
  db.prepare("INSERT INTO cash_entries (cashbox_id, amount, method_id, kind, at) VALUES (?, 70000, ?, 'sale', datetime('now'))").run(box, naqd);
  db.prepare("INSERT INTO party_entries (party_type, party_id, amount, kind, at) VALUES ('agent', ?, 70000, 'load', datetime('now'))").run(agent);
  assert.ok(!(await call(app, 'GET', `${F}/cashboxes`, b)).body.some((c) => c.id === box), 'not in Kassalar');
  assert.ok(!(await call(app, 'GET', `${F}/cash`, b)).body.boxes.some((c) => c.id === box));
  const ag = (await call(app, 'GET', `${F}/cash/parties?role=agent`, b)).body.find((x) => x.id === agent);
  assert.equal(ag.balance, 70000, 'what they owe for goods; the cash they hold is not added');
  // the type of the time before: used once, then switched off by the setup and never on again
  const type = Number(db.prepare("INSERT INTO cash_types (name, direction, role, active) VALUES ('Agent to''lovi', 'in', 'agent', 1)").run().lastInsertRowid);
  const pay = { typeId: type, cashboxId: main, methodId: naqd, amount: 50000, partyId: agent };
  const r = (await call(app, 'POST', `${F}/cash/tx`, b, pay)).body;
  db.prepare("DELETE FROM settings WHERE key = 'agent_in_types_off'").run();
  setupCash(db);
  assert.equal(db.prepare('SELECT active FROM cash_types WHERE id = ?').get(type).active, 0, 'used: kept for its transaction');
  assert.equal((await call(app, 'POST', `${F}/cash/tx`, b, pay)).status, 400);
  assert.equal((await call(app, 'PUT', `${F}/cash-types/${type}`, b, { name: "Agent to'lovi", direction: 'in', role: 'agent', active: true })).status, 400);
  assert.deepEqual([r.balance_before, r.balance_after], [70000, 20000]);
  assert.equal(bal(db, box), 20000);
  assert.equal(bal(db, main), 50000);

  // an extra company cashbox closes into Asosiy (per method), once
  const extra = Number(db.prepare("INSERT INTO cashboxes (name, kind) VALUES ('Yig''uvchi kassasi', 'other')").run().lastInsertRowid);
  db.prepare("INSERT INTO cash_entries (cashbox_id, amount, method_id, kind, at) VALUES (?, 15000, ?, 'opening', datetime('now'))").run(extra, naqd);
  db.prepare("DELETE FROM settings WHERE key = 'cash_consolidated'").run();
  setupCash(db);
  assert.equal(db.prepare('SELECT active FROM cashboxes WHERE id = ?').get(extra).active, 0);
  assert.equal(bal(db, extra), 0);
  assert.equal(bal(db, main), 65000);
  assert.equal(db.prepare('SELECT active FROM cashboxes WHERE id = ?').get(seh).active, 1, 'Seh stays');
  assert.equal(db.prepare('SELECT active FROM cashboxes WHERE id = ?').get(box).active, 1, 'agent box stays');

  // POS: cash goes to the cashbox set in Savdo sozlamalari (Seh by default)
  assert.equal(posCashbox(db), seh);
  assert.equal((await call(app, 'PUT', `${F}/pos-cashbox`, b, { cashboxId: box })).status, 400, 'not an agent box');
  assert.equal((await call(app, 'PUT', `${F}/pos-cashbox`, b, { cashboxId: main })).status, 200);
  assert.equal(posCashbox(db), main);
  // no cash count any more
  assert.equal((await call(app, 'POST', `${F}/cash-counts`, b, { cashboxId: main, counted: 1 })).status, 404);
});
