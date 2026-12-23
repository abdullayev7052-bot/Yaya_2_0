import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss } from './helpers.js';
import { buildApp } from '../src/app.js';
import { createRepeatGuard } from '../src/ratelimit.js';

const F = '/api/erp/finance';
const world = async (app0) => {
  const { app: a, db } = setup();
  const app = app0 ? app0(db) : a;
  const b = await boss(app);
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id;
  const methods = Object.fromEntries(db.prepare('SELECT name, id FROM payment_methods').all().map((m) => [m.name, m.id]));
  const { types } = (await call(app, 'GET', `${F}/cash-types`, b)).body;
  const pay = types.find((t) => t.name === "Mijoz to'lovi").id;
  const person = Number(db.prepare("INSERT INTO persons (name, opening_balance) VALUES ('Shukurjon', 900000)").run().lastInsertRowid);
  const other = Number(db.prepare("INSERT INTO persons (name, opening_balance) VALUES ('Farrux', 900000)").run().lastInsertRowid);
  const tx = (body) => call(app, 'POST', `${F}/cash/tx`, b, { typeId: pay, cashboxId: main, methodId: methods.Naqd, amount: 527000, partyId: person, ...body });
  const count = () => db.prepare("SELECT COUNT(*) n FROM docs WHERE type = 'cash_tx' AND status <> 'cancelled'").get().n;
  return { app, db, b, tx, count, person, other, methods };
};

test('the same payment twice within minutes is refused with the first one named; sent again on purpose it is written; a re-send with the same UUID stays one', async () => {
  const { app, b, tx, count, other, methods } = await world();
  const r1 = await tx({ uuid: 'u-1' });
  assert.equal(r1.status, 200);
  // entered once more (another form, another UUID): refused, nothing written
  const r2 = await tx({ uuid: 'u-2' });
  assert.equal(r2.status, 400);
  assert.match(r2.body.error, /yozilgan: TR-\d+ — Shukurjon, 527 000 so'm .*Ikkinchi marta yozilsinmi/);
  assert.equal(r2.body.details.dup.label, r1.body.label);
  // also by another method: the same person and sum
  assert.equal((await tx({ uuid: 'u-3', methodId: methods.Karta })).status, 400);
  assert.equal(count(), 1);
  // the same document sent again (a dropped connection): no second one, no refusal
  assert.equal((await tx({ uuid: 'u-1' })).status, 200);
  assert.equal(count(), 1);
  // another person or another sum is no repeat
  assert.equal((await tx({ uuid: 'u-4', partyId: other })).status, 200);
  assert.equal((await tx({ uuid: 'u-5', amount: 527500 })).status, 200);
  // the person says yes: written
  assert.equal((await tx({ uuid: 'u-2', force: true })).status, 200);
  assert.equal(count(), 4);
  // a cancelled one does not count
  const { body: t2 } = await tx({ uuid: 'u-6', amount: 10000 });
  await call(app, 'POST', `${F}/cash/feed/${t2.key}/cancel`, b, { reason: 'xato' });
  assert.equal((await tx({ uuid: 'u-7', amount: 10000 })).status, 200);
});

test('a double press: the second identical write within seconds is refused (Qisqa vaqtda ko\'p urinish); a re-send of the same UUID, a refused first try and other writes pass', async () => {
  const { tx, count, person } = await world((db) => buildApp({ db, jwtSecret: 't', rateLimit: false }));
  const a = await tx({ uuid: 'p-1', amount: 1000, partyId: person });
  assert.equal(a.status, 200);
  const twice = await tx({ uuid: 'p-2', amount: 1000, partyId: person });
  assert.equal(twice.status, 429);
  assert.match(twice.body.error, /Qisqa vaqtda ko'p urinish amalga oshiryapsiz/);
  assert.equal((await tx({ uuid: 'p-1', amount: 1000, partyId: person })).status, 200, 'the same document again');
  assert.equal(count(), 1);
  // a refusal does not hold the next try back
  const bad = await tx({ uuid: 'p-3', amount: -5, partyId: person });
  assert.equal(bad.status, 400);
  assert.equal((await tx({ uuid: 'p-4', amount: -5, partyId: person })).status, 400, 'refused again for its own reason, not 429');

  const g = createRepeatGuard({ windowMs: 5000 });
  const k = g.key('t', 'POST', '/x', { uuid: 'a', n: 1 });
  assert.equal(k, g.key('t', 'POST', '/x', { n: 1, uuid: 'b' }), 'the UUID is left out, key order does not matter');
  assert.ok(g.start(k, 'a', 0));
  assert.ok(!g.start(k, 'b', 100), 'while the first is on its way');
  g.end(k, true, 200);
  assert.ok(!g.start(k, 'b', 4000));
  assert.ok(g.start(k, 'a', 4100), 'the same document passes');
  g.end(k, true, 4200);
  assert.ok(g.start(k, 'c', 9300), 'after the window');
});
