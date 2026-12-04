import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss, login } from './helpers.js';
import { setKeepers } from '../src/erp/keepers.js';

const F = '/api/erp/finance';
const bal = (db, id) => db.prepare('SELECT COALESCE(ROUND(SUM(amount), 2), 0) a FROM cash_entries WHERE cashbox_id = ?').get(id).a;

test("Kirim into a cashbox you are not a full keeper of waits (Kutilmoqda) for its full keeper: Qabul qilish puts the money in, Bekor qilish nothing", async () => {
  const { app, db, ids } = setup();
  const b = await boss(app);
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id;
  const seh = db.prepare("SELECT id FROM cashboxes WHERE kind = 'seh'").get().id;
  const naqd = db.prepare("SELECT id FROM payment_methods WHERE name = 'Naqd'").get().id;
  // omborchi (store): full keeper of Seh, partial (Kirim) of Asosiy; the accountant (acc): full keeper of Asosiy
  setKeepers(db, 'cashbox', seh, [ids.store]);
  setKeepers(db, 'cashbox', main, [ids.acc, { userId: ids.store, kind: 'partial', actions: ['in'] }]);
  const s = await login(app, 'store', 'store123');
  const a = await login(app, 'acc', 'acc12345');
  const person = Number(db.prepare("INSERT INTO persons (name, opening_balance) VALUES ('Zulxumor', 80000)").run().lastInsertRowid);
  const type = (await call(app, 'GET', `${F}/cash-types`, b)).body.types.find((t) => t.name === "Mijoz to'lovi").id;
  const pay = (h, cashboxId, amount) => call(app, 'POST', `${F}/cash/tx`, h, { typeId: type, cashboxId, methodId: naqd, amount, partyId: person });
  const custBal = async () => (await call(app, 'GET', `${F}/cash/parties?role=person&q=Zul`, b)).body[0].balance;

  const o = (await call(app, 'GET', `${F}/cash`, s)).body;
  assert.deepEqual(o.boxes.map((x) => [x.id, x.my]).sort(), [[main, 'partial'], [seh, 'full']].sort());

  // own cashbox: at once
  const r0 = (await pay(s, seh, 10000)).body;
  assert.deepEqual([r0.status, bal(db, seh), await custBal()], ['done', 10000, 70000]);

  // Asosiy: waits
  const r1 = await pay(s, main, 30000);
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.deepEqual([r1.body.status, r1.body.status_label, bal(db, main), await custBal()], ['pending', 'Kutilmoqda', 0, 70000]);
  assert.equal((await call(app, 'GET', `${F}/cash/feed`, b)).body.some((x) => x.key === r1.body.key), false, 'not in the feed yet');
  // the omborchi sees it as theirs, cannot accept it
  const mine = (await call(app, 'GET', `${F}/cash/pending`, s)).body;
  assert.deepEqual(mine.map((x) => [x.key, x.mine, x.canAccept]), [[r1.body.key, true, false]]);
  assert.equal((await call(app, 'POST', `${F}/cash/feed/${r1.body.key}/accept`, s, {})).status, 403);
  // the accountant gets the request on Bugun and accepts it
  const today = (await call(app, 'GET', '/api/mobile/today', a)).body.tasks.filter((x) => x.go === 'kirim');
  assert.equal(today.length, 1);
  assert.equal((await call(app, 'GET', `${F}/cash/feed/${r1.body.key}`, a)).body.canAccept, true);
  const acc = (await call(app, 'POST', `${F}/cash/feed/${r1.body.key}/accept`, a, {})).body;
  assert.deepEqual([acc.status, acc.status_label, bal(db, main), await custBal()], ['done', 'Bajarilgan', 30000, 40000]);
  assert.equal((await call(app, 'POST', `${F}/cash/feed/${r1.body.key}/accept`, a, {})).status, 400, 'once');

  // refused: nothing happens
  const r2 = (await pay(s, main, 5000)).body;
  const rej = (await call(app, 'POST', `${F}/cash/feed/${r2.key}/reject`, a, { reason: 'pul kelmadi' })).body;
  assert.deepEqual([rej.status, rej.status_label, bal(db, main), await custBal()], ['rejected', 'Qabul qilinmadi', 30000, 40000]);
  assert.equal((await call(app, 'GET', `${F}/cash/pending`, a)).body.length, 0);

  // the owner (Rahbar) posts at once anywhere
  assert.equal((await pay(b, seh, 1000)).body.status, 'done');
});
