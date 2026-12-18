import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss, grant } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';

const F = '/api/erp/finance';
const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };

// 2026-12-09: "Omborda qoldirish" (3.15) — part of a KG quyma waiting at the stage before the
// packing stage goes to Tayyor mahsulot ombori by weight, at its cost, and is on sale.
test('Omborda qoldirish: quyma at the stage before → Tayyor mahsulot ombori by weight, not more than it holds', async () => {
  const { app, db } = setup();
  const add = (loginName, code, name) => {
    const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)')
      .run(loginName, name, bcrypt.hashSync('pass1234', 4), roleIdByCode(db, code)).lastInsertRowid);
    ensureDeviceSlots(db, id);
    return id;
  };
  const packer = add('packer', 'pourer', 'Malika');
  const b = await boss(app);
  const S = Object.fromEntries((await ok(call(app, 'GET', '/api/erp/prod/stages', b), 'stages')).map((x) => [x.code, x.id]));
  const smetana = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Paqir smetana KG', kind: 'semi', unit: 'kg' }), 'product')).id;
  // 40 kg left at the production stage, cost 20 000 / kg
  const op = await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: S.produce }, lines: [{ productId: smetana, qty: 40, unitCost: 20000 }] }), 'opening');
  const bal = (wh) => db.prepare('SELECT ROUND(COALESCE(SUM(qty), 0), 3) q FROM stock_moves WHERE product_id = ? AND warehouse_id = ?').get(smetana, wh).q;
  assert.equal(bal(S.produce), 40);

  const TP = await login(app, 'packer', 'pass1234');
  const body = { stageId: S.pack ?? S.pour, productId: smetana, fromId: S.produce, qty: 15 };
  assert.equal((await call(app, 'POST', '/api/erp/prod/keep-store', TP, body)).status, 403, 'needs 3.15');
  grant(db, packer, 'prod.keep_store');
  const TP2 = TP;
  const big = await call(app, 'POST', '/api/erp/prod/keep-store', TP2, { ...body, qty: 41 });
  assert.equal(big.status, 400, 'not more than the stage holds');
  const r = await ok(call(app, 'POST', '/api/erp/prod/keep-store', TP2, { ...body, uuid: 'k1' }), 'keep 15');
  assert.equal(r.left, 25);
  await ok(call(app, 'POST', '/api/erp/prod/keep-store', TP2, { ...body, uuid: 'k1' }), 'same uuid again');
  assert.equal(bal(S.produce), 25, 'sent twice, kept once');
  assert.equal(bal(S.finished), 15);
  const cost = db.prepare("SELECT ROUND(SUM(cost), 2) c FROM stock_moves WHERE product_id = ? AND warehouse_id = ?").get(smetana, S.finished).c;
  assert.equal(cost, 300000, 'at its cost');
  assert.equal(db.prepare('SELECT for_sale FROM products WHERE id = ?').get(smetana).for_sale, 0, 'on sale only by the switch in its card');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM docs WHERE type = 'keep_store' AND status = 'posted'").get().n, 1);
  // a product that is not a quyma, or a place that is not a stage, is refused
  const wh = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Boshqa', kind: 'general' }), 'wh')).id;
  assert.equal((await call(app, 'POST', '/api/erp/prod/keep-store', TP2, { ...body, fromId: wh, qty: 1 })).status, 400);
});

// 7.13: a cashbox keeper moves money from their own cashbox to any other; balances of the others stay hidden.
test('Kassadan kassaga (7.13): from my own cashbox to any cashbox; the others show names only', async () => {
  const { app, db, ids } = setup();
  const b = await boss(app);
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id;
  const own = (await ok(call(app, 'POST', `${F}/cashboxes`, b, { name: 'Omborchi kassasi', keepers: [ids.store] }), 'own')).id;
  const other = (await ok(call(app, 'POST', `${F}/cashboxes`, b, { name: 'Seh kassa' }), 'other')).id;
  const third = (await ok(call(app, 'POST', `${F}/cashboxes`, b, { name: 'Uchinchi' }), 'third')).id;
  await ok(call(app, 'POST', `${F}/cash-openings`, b, { cashboxId: own, amount: 100000 }), 'open own');
  await ok(call(app, 'POST', `${F}/cash-openings`, b, { cashboxId: other, amount: 500000 }), 'open other');
  const s = await login(app, 'store', 'store123');
  assert.equal((await call(app, 'POST', `${F}/cash-moves`, s, { fromId: own, toId: other, amount: 10000 })).status, 403, 'without 7.13 only to the main one');
  grant(db, ids.store, 'finance.move_own');
  const s2 = s;
  const o = await ok(call(app, 'GET', `${F}/cash`, s2), 'overview');
  assert.deepEqual(o.move.from.map((x) => x.id), [own]);
  assert.equal(o.move.from[0].balance, 100000);
  assert.ok(o.move.to.some((x) => x.id === other) && o.move.to.every((x) => x.balance === undefined), 'other cashboxes: names only');
  assert.ok(!o.boxes.some((x) => x.id === other), "the other cashbox's balance is not shown");
  await ok(call(app, 'POST', `${F}/cash-moves`, s2, { fromId: own, toId: other, amount: 40000 }), 'move to Seh');
  assert.equal((await call(app, 'POST', `${F}/cash-moves`, s2, { fromId: other, toId: third, amount: 1000 })).status, 403, 'not from a cashbox they do not keep');
  assert.equal((await call(app, 'POST', `${F}/cash-moves`, s2, { fromId: own, toId: third, amount: 70000 })).status, 400, 'not more than there is');
  const bal = (id) => db.prepare('SELECT COALESCE(ROUND(SUM(amount), 2), 0) a FROM cash_entries WHERE cashbox_id = ?').get(id).a;
  assert.equal(bal(own), 60000);
  assert.equal(bal(other), 540000);
  assert.equal(bal(main), 0);
});
