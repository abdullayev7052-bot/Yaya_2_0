import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss } from './helpers.js';

// The money is looked at per payment method, and "Manfiyga tushishi mumkin" lifts the check.
test("Kassa: yetarli pul to'lov usuli bo'yicha; manfiyga ruxsat sozlamasi", async () => {
  const { app, db } = setup();
  const b = await boss(app); const F = '/api/erp/finance';
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const o = await ok(call(app, 'GET', `${F}/cash`, b), 'cash');
  const box = o.boxes.find((x) => x.is_main).id; const other = o.boxes.find((x) => !x.is_main)?.id ?? (await ok(call(app, 'POST', `${F}/cashboxes`, b, { name: 'Ikkinchi' }), 'box')).id;
  await ok(call(app, 'POST', `${F}/methods`, b, { name: 'Harajat' }), 'method');
  const mid = (n) => db.prepare('SELECT id FROM payment_methods WHERE name = ?').get(n).id;
  const naqd = mid('Naqd'); const har = mid('Harajat');
  const put = (m, a) => db.prepare("INSERT INTO cash_entries (cashbox_id, amount, method_id, kind, at) VALUES (?, ?, ?, 'opening', ?)").run(box, a, m, new Date().toISOString());
  const bal = (m) => db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ? AND method_id = ?').get(box, m).a;
  const move = (m, a) => call(app, 'POST', `${F}/cash-moves`, b, { fromId: box, toId: other, methodId: m, amount: a });
  put(har, 1211000); put(naqd, -3000000); // the cashbox in all is below zero

  await ok(move(har, 1000000), 'Harajat pays what Harajat holds');
  assert.equal(bal(har), 211000);
  const r = await move(har, 300000);
  assert.ok(r.status >= 400); assert.match(r.body.error, /yetarli pul yo'q: Harajat — 211000/);
  put(naqd, 9000000); // a full method does not cover an empty one
  assert.ok((await move(har, 300000)).status >= 400);

  // a Kirim / Chiqim goes by the same rule
  const type = (await ok(call(app, 'POST', `${F}/cash-types`, b, { name: 'Sinov chiqim', direction: 'out' }), 'type')).id;
  const tx = (a) => call(app, 'POST', `${F}/cash/tx`, b, { direction: 'out', typeId: type, cashboxId: box, methodId: har, amount: a });
  assert.ok((await tx(300000)).status >= 400, 'chiqim refused');
  await ok(tx(11000), 'chiqim');
  assert.equal(bal(har), 200000);

  // off by default, for every cashbox; on: below zero is allowed there
  assert.ok((await ok(call(app, 'GET', `${F}/cash`, b), 'cash')).boxes.every((x) => !x.allow_negative));
  await ok(call(app, 'PATCH', `${F}/cashboxes/${box}`, b, { allowNegative: true }), 'allow');
  await ok(move(har, 300000), 'below zero');
  assert.equal(bal(har), -100000);
  await ok(call(app, 'PATCH', `${F}/cashboxes/${box}`, b, { name: 'Asosiy' }), 'rename keeps the setting');
  assert.equal(db.prepare('SELECT allow_negative n FROM cashboxes WHERE id = ?').get(box).n, 1);
  await ok(call(app, 'PATCH', `${F}/cashboxes/${box}`, b, { allowNegative: false }), 'off');
  assert.ok((await move(har, 1)).status >= 400);
});
