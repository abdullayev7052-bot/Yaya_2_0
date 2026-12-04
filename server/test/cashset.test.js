import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss } from './helpers.js';

const F = '/api/erp/finance';
const bal = (db, id, m) => db.prepare('SELECT COALESCE(ROUND(SUM(amount), 2), 0) a FROM cash_entries WHERE cashbox_id = ? AND method_id IS ?').get(id, m).a;
const pnlNet = (db) => db.prepare("SELECT COALESCE(ROUND(SUM(CASE kind WHEN 'income' THEN amount ELSE -amount END), 2), 0) a FROM pnl_entries WHERE line = ?").get("Kassa to'g'rilanishi").a;

test("Kassa balansini o'rnatish: per method to the real figure, \"Kassa to'g'rilanishi\" in the feed and P&L; cancel puts it back", async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id;
  const M = Object.fromEntries(db.prepare('SELECT name, id FROM payment_methods').all().map((m) => [m.name, m.id]));
  const { types } = (await call(app, 'GET', `${F}/cash-types`, b)).body;
  const inType = types.find((t) => t.direction === 'in' && !t.role) ?? (await call(app, 'POST', `${F}/cash-types`, b, { name: 'Boshqa kirim', direction: 'in' })).body;
  await call(app, 'POST', `${F}/cash/tx`, b, { typeId: inType.id, cashboxId: main, methodId: M.Naqd, amount: 100000 });
  await call(app, 'POST', `${F}/cash/tx`, b, { typeId: inType.id, cashboxId: main, methodId: M.Karta, amount: 50000 });

  assert.equal((await call(app, 'POST', `${F}/cash/set`, b, { cashboxId: main, lines: [] })).status, 400, 'something must be filled');
  assert.equal((await call(app, 'POST', `${F}/cash/set`, b, { cashboxId: main, lines: [{ methodId: M.Naqd, target: -5 }] })).status, 400, 'no negative cash');
  const r = await call(app, 'POST', `${F}/cash/set`, b, { cashboxId: main, note: 'sanaldi', lines: [{ methodId: M.Naqd, target: 90000 }, { methodId: M.Karta, target: 55000 }, { methodId: M["O'tkazma"], target: '' }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.lines.map((l) => [l.method, l.before, l.diff]), [['Naqd', 100000, -10000], ['Karta', 50000, 5000]]);
  assert.equal(bal(db, main, M.Naqd), 90000);
  assert.equal(bal(db, main, M.Karta), 55000);
  assert.equal(pnlNet(db), -5000);

  const feed = (await call(app, 'GET', `${F}/cash/feed`, b)).body.filter((x) => x.label === r.body.label);
  assert.deepEqual(feed.map((x) => [x.type, x.dir, x.method, x.amount]).sort(), [["Kassa to'g'rilanishi", 'in', 'Karta', 5000], ["Kassa to'g'rilanishi", 'out', 'Naqd', 10000]]);
  const d = (await call(app, 'GET', `${F}/cash/feed/${r.body.key}`, b)).body;
  assert.equal(d.canCancel, true);

  assert.equal((await call(app, 'POST', `${F}/cash/feed/${r.body.key}/cancel`, b, { reason: 'xato' })).status, 200);
  assert.equal(bal(db, main, M.Naqd), 100000);
  assert.equal(bal(db, main, M.Karta), 50000);
  assert.equal(pnlNet(db), 0);
});
