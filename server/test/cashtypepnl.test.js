import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss } from './helpers.js';

const F = '/api/erp/finance';
const line = (db, name) => db.prepare('SELECT COALESCE(ROUND(SUM(amount), 2), 0) a FROM pnl_entries WHERE line = ?').get(name).a;

test('Tranzaksiya turi: Daromad / Xarajat moddasi — on writes the P&L line, off is cash only; switching counts from then on', async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id;
  const naqd = db.prepare("SELECT id FROM payment_methods WHERE name = 'Naqd'").get().id;
  await call(app, 'POST', `${F}/cash-openings`, b, { cashboxId: main, amount: 1000000 });
  const { types } = (await call(app, 'GET', `${F}/cash-types`, b)).body;
  assert.equal(types.find((t) => t.name === 'Boshqa xarajatlar').pnl, true, 'old types keep writing');
  assert.equal(types.find((t) => t.role).pnl, false, 'a counterparty type has no modda');

  const loan = (await call(app, 'POST', `${F}/cash-types`, b, { name: 'Qarz berildi', direction: 'out' })).body.id;
  const rent = (await call(app, 'POST', `${F}/cash-types`, b, { name: 'Ijara', direction: 'out', pnl: true })).body.id;
  const list = (await call(app, 'GET', `${F}/cash-types`, b)).body.types;
  assert.deepEqual([list.find((t) => t.id === loan).pnl, list.find((t) => t.id === rent).pnl_label], [false, 'Xarajat moddasi']);
  const tx = (typeId, amount) => call(app, 'POST', `${F}/cash/tx`, b, { typeId, cashboxId: main, methodId: naqd, amount });
  await tx(loan, 100000);
  await tx(rent, 50000);
  assert.equal(line(db, 'Qarz berildi'), 0, 'no modda: kassa only');
  assert.equal(line(db, 'Ijara'), 50000);

  // switched off: the next one is not written, the past one stays
  await call(app, 'PUT', `${F}/cash-types/${rent}`, b, { name: 'Ijara', pnl: false });
  await tx(rent, 30000);
  assert.equal(line(db, 'Ijara'), 50000);
  // switched on again: from now on
  await call(app, 'PUT', `${F}/cash-types/${loan}`, b, { name: 'Qarz berildi', pnl: true });
  await tx(loan, 20000);
  assert.equal(line(db, 'Qarz berildi'), 20000);
  const bal = db.prepare('SELECT ROUND(SUM(amount), 2) a FROM cash_entries WHERE cashbox_id = ?').get(main).a;
  assert.equal(bal, 1000000 - 200000, 'the cash moves either way');
});
