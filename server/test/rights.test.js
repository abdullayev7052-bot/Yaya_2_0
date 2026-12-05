import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss, login } from './helpers.js';
import { splitPermissions } from '../src/db/index.js';
import { setKeepers } from '../src/erp/keepers.js';

const F = '/api/erp/finance';
// a person with exactly these ticks (Xodimlar → Ruxsatlar)
async function person(app, b, login1, permissions) {
  const r = await call(app, 'POST', '/api/admin/staff', b, { name: login1, login: login1, password: 'pass1234', permissions });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { id: r.body.id, h: await login(app, login1, 'pass1234') };
}

test('Ruxsatlar split: the new parts follow the old ticks once; seeing every cashbox and the other balances do not', () => {
  const { db } = setup();
  const add = (login1, perms) => Number(db.prepare("INSERT INTO users (login, name, password_hash, permissions) VALUES (?, ?, 'x', ?)").run(login1, login1, JSON.stringify(perms)).lastInsertRowid);
  const pos = add('p1', ['sales.pos']);
  const cash = add('c1', ['finance.cash', 'debts.view']);
  const fin = add('f1', ['finance.view']);
  const st = add('s1', ['stock.transfer', 'stock.cancel', 'prod.pack']);
  db.prepare("DELETE FROM settings WHERE key = 'perm_split_v1'").run();
  assert.equal(splitPermissions(db), 4);
  const P = (id) => new Set(JSON.parse(db.prepare('SELECT permissions FROM users WHERE id = ?').get(id).permissions));
  for (const k of ['sales.pos_return', 'sales.pos_own', 'sales.pos_cancel_own', 'sales.pos_all']) assert.ok(P(pos).has(k), k);
  assert.ok(P(cash).has('finance.cancel') && P(cash).has('finance.cash_in'));
  assert.ok(!P(cash).has('finance.view'), 'Kassa amallari alone no longer shows every cashbox');
  assert.ok(!P(cash).has('balances.vendors'), "the household balances tick does not show the vendors'");
  for (const k of ['finance.pnl', 'balances.vendors', 'balances.customers', 'balances.staff']) assert.ok(P(fin).has(k), k);
  for (const k of ['stock.received', 'stock.docs_own', 'stock.cancel_own', 'prod.pack_store', 'prod.history_own', 'prod.cancel_own']) assert.ok(P(st).has(k), k);
  assert.equal(splitPermissions(db), 0, 'once');
});

test('Oddiy savdo: selling and returning are separate ticks; the history shows own receipts or everyone\'s', async () => {
  const { app, b } = await (async () => { const s = setup(); return { ...s, b: await boss(s.app) }; })();
  const seller = await person(app, b, 'sell', ['sales.pos']);
  const returner = await person(app, b, 'ret', ['sales.pos_return', 'sales.pos_own']);
  assert.equal((await call(app, 'POST', '/api/erp/sales/pos/return', seller.h, {})).status, 403, 'a seller only');
  assert.equal((await call(app, 'POST', '/api/erp/sales/pos/sale', returner.h, {})).status, 403, 'returns only');
  assert.equal((await call(app, 'POST', '/api/erp/sales/pos/return', returner.h, {})).status, 400, 'allowed (the empty return itself is refused)');
  assert.equal((await call(app, 'GET', '/api/erp/sales/pos/docs', seller.h)).status, 403, 'no history tick');
  assert.equal((await call(app, 'GET', '/api/erp/sales/pos/docs', returner.h)).status, 200);
});

test("Kassa: a keeper of the Seh kassa with Kassa amallari no longer sees the Asosiy kassa; a Kirim-only person puts money in and sees only their own; balances by kind", async () => {
  const { app, db, ids } = setup();
  const b = await boss(app);
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id;
  const seh = db.prepare("SELECT id FROM cashboxes WHERE kind = 'seh'").get().id;
  const naqd = db.prepare("SELECT id FROM payment_methods WHERE name = 'Naqd'").get().id;
  const types = (await call(app, 'GET', `${F}/cash-types`, b)).body.types;
  const other = types.find((t) => t.direction === 'in' && !t.role).id;
  const keeper = await person(app, b, 'sehk', ['finance.cash', 'finance.keeper', 'finance.own', 'debts.view']);
  const giver = await person(app, b, 'giver', ['finance.cash_in', 'finance.own']);
  setKeepers(db, 'cashbox', seh, [keeper.id]);
  setKeepers(db, 'cashbox', main, [ids.acc]);
  await call(app, 'POST', `${F}/cash/tx`, b, { typeId: other, cashboxId: main, methodId: naqd, amount: 500000 });
  // the Seh keeper: only Seh, and none of the Asosiy kassa's movements
  const o = (await call(app, 'GET', `${F}/cash`, keeper.h)).body;
  assert.deepEqual(o.boxes.map((x) => x.id), [seh]);
  assert.ok(!(await call(app, 'GET', `${F}/cash/feed`, keeper.h)).body.some((r) => r.cashbox_id === main));
  // the Kirim-only person: no balances; a Kirim into the Asosiy kassa waits for its keeper
  const g = (await call(app, 'GET', `${F}/cash`, giver.h)).body;
  assert.equal(g.own, true);
  assert.equal(g.boxes.length, 0);
  assert.ok(g.targets.in.some((x) => x.id === main && x.balance == null));
  assert.equal(g.targets.out.length, 0);
  const r = (await call(app, 'POST', `${F}/cash/tx`, giver.h, { typeId: other, cashboxId: main, methodId: naqd, amount: 70000 })).body;
  assert.equal(r.status, 'pending');
  const out = types.find((t) => t.direction === 'out' && !t.role).id;
  assert.equal((await call(app, 'POST', `${F}/cash/tx`, giver.h, { typeId: out, cashboxId: main, methodId: naqd, amount: 1 })).status, 403, 'no Chiqim');
  assert.equal((await call(app, 'GET', `${F}/cash/feed`, giver.h)).body.length, 0, "the Asosiy kassa's own movements are not theirs");
  assert.equal((await call(app, 'POST', `${F}/cash/feed/${r.key}/cancel`, keeper.h, { reason: 'x' })).status, 403, 'cancelling is its own tick');
  // balances: households yes, vendors / staff no
  assert.equal((await call(app, 'GET', `${F}/balances/role/household`, keeper.h)).status, 200);
  assert.equal((await call(app, 'GET', `${F}/balances/role/vendor`, keeper.h)).status, 403);
  assert.equal((await call(app, 'GET', `${F}/balances/role/staff`, keeper.h)).status, 403);
  assert.equal((await call(app, 'GET', `${F}/pnl`, keeper.h)).status, 403, 'Foyda-zarar is its own tick');
});
