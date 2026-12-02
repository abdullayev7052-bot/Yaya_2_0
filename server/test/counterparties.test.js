import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, boss } from './helpers.js';
import { priceFor } from '../src/erp/prices.js';

// Kontragentlar: everyone with a balance is a counterparty. Opening a household / customer /
// supplier / staff / agent creates one or picks an existing one; "Kontragentlar" opens one
// with several roles; name / phone / address change on the card only and go everywhere;
// the card shows one statement and one balance.
test('Kontragentlar: every record is one, pick an existing one, several roles, one statement, prices', async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  // a new household makes its counterparty
  const h = (await ok(call(app, 'POST', '/api/admin/suppliers', b, { name: 'Ahmad tog\'a', phone: '901479060', address: 'Toshloq 57' }), 'household')).id;
  const hc = db.prepare('SELECT cp_id FROM suppliers WHERE id = ?').get(h).cp_id;
  assert.ok(hc);
  assert.equal(db.prepare('SELECT address FROM counterparties WHERE id = ?').get(hc).address, 'Toshloq 57');
  // the same person opened as a customer: picked from the list — their data comes with them
  const pick = await ok(call(app, 'GET', '/api/erp/sales/counterparty-pick?q=ahmad&role=person', b), 'pick');
  assert.equal(pick[0].id, hc);
  const person = (await ok(call(app, 'POST', '/api/erp/sales/customers', b, { cpId: hc }), 'customer')).id;
  assert.equal(db.prepare('SELECT name, cp_id FROM persons WHERE id = ?').get(person).cp_id, hc);
  assert.equal((await call(app, 'POST', '/api/erp/sales/customers', b, { cpId: hc })).status, 400, 'one customer per counterparty');
  assert.equal((await ok(call(app, 'GET', '/api/erp/sales/counterparty-pick?q=ahmad&role=person', b), 'pick 2')).length, 0, 'already a customer: not offered');
  // one card: both roles, one balance (owes us 30 000 as a customer, we owe 50 000 for milk)
  db.prepare("INSERT INTO party_entries (party_type, party_id, amount, kind, at) VALUES ('person', ?, 30000, 'sale', '2026-12-01T10:00:00Z')").run(person);
  db.prepare('UPDATE suppliers SET opening_balance = 50000 WHERE id = ?').run(h);
  const card = await ok(call(app, 'GET', `/api/erp/sales/counterparties/cp:${hc}`, b), 'card');
  assert.deepEqual(card.roles.sort(), ['household', 'person']);
  assert.equal(card.balance, -20000);
  const st = await ok(call(app, 'GET', `/api/erp/sales/counterparties/cp:${hc}/statement`, b), 'statement');
  assert.equal(st.entries[0].balance, -20000);
  assert.deepEqual(st.entries.map((e) => e.role).sort(), ['household', 'person']);
  // name and phone change on the card and go to every record
  await ok(call(app, 'PUT', `/api/erp/sales/counterparties/cp:${hc}`, b, { name: 'Ahmad Karimov', phone: '901112244' }), 'edit');
  assert.equal(db.prepare('SELECT name FROM suppliers WHERE id = ?').get(h).name, 'Ahmad Karimov');
  assert.equal(db.prepare('SELECT phone FROM persons WHERE id = ?').get(person).phone, '901112244');
  // a new counterparty from "Kontragentlar" with roles ticked: each section gets it; staff / agent without a login
  const x = await ok(call(app, 'POST', '/api/erp/sales/counterparties', b, { name: 'Xolmurod', phone: '903334455', roles: ['household', 'person', 'staff', 'agent'] }), 'new cp');
  assert.deepEqual(x.roles.sort(), ['agent', 'household', 'person', 'staff']);
  const staff = x.members.find((m) => m.role === 'staff');
  assert.equal(staff.no_login, true);
  const u = db.prepare('SELECT login FROM users WHERE id = ?').get(staff.id);
  // even with a password set behind its back, a record without a login cannot sign in
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync('secret123', 4), staff.id);
  assert.equal((await call(app, 'POST', '/api/auth/login', {}, { login: u.login, password: 'secret123', deviceId: 'device-x1', client: 'app' })).status, 401, 'no login: cannot sign in');
  assert.equal((await call(app, 'POST', `/api/erp/sales/counterparties/${x.key}/roles`, b, { role: 'vendor' })).status, 200, 'another role later');
  assert.equal((await call(app, 'POST', `/api/erp/sales/counterparties/${x.key}/roles`, b, { role: 'vendor' })).status, 400, 'only once');
  // the agent he is (opened from Kontragentlar) — buying at the till as a customer pays the agents' price
  const prod = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq', kind: 'finished', unit: 'dona' }), 'product')).id;
  await ok(call(app, 'POST', '/api/erp/sales/price-types', b, { name: 'Chakana', target: 'default', items: [{ productId: prod, price: 10000, onSale: true }] }), 'default');
  await ok(call(app, 'POST', '/api/erp/sales/price-types', b, { name: 'Agent narx', target: 'layer', targets: ['agents'], items: [{ productId: prod, price: 9000, onSale: true }] }), 'agents');
  const xp = x.members.find((m) => m.role === 'person').id;
  assert.equal(priceFor(db, prod, { personId: xp }).price, 9000);
  assert.equal(priceFor(db, prod, { personId: person }).price, 10000, 'Ahmad is only a household and a customer');
  // a price for one counterparty (the card) by name
  await ok(call(app, 'POST', '/api/erp/sales/price-types', b, { name: 'Ahmad narxi', target: 'customers', targets: [`cp:${hc}`], items: [{ productId: prod, price: 8000, onSale: true }] }), 'card price');
  assert.equal(priceFor(db, prod, { personId: person }).price, 8000);
});
