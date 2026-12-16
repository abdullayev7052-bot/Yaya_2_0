import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss, grant } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';

// A quyma that was bought into the "Yarim tayyor" warehouse is poured from there when the stage
// before has none; only when no place has enough does the stage before go below zero (as before).
test('Quyish: a bought semi-finished product is taken from its warehouse, not the stage before below zero', async () => {
  const { app, db } = setup();
  const add = (loginName, code, name) => {
    const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)')
      .run(loginName, name, bcrypt.hashSync('pass1234', 4), roleIdByCode(db, code)).lastInsertRowid);
    ensureDeviceSlots(db, id);
    return id;
  };
  const u = { tech: add('tech', 'technologist', 'Dilnoza'), pour: add('pour', 'pourer', 'Malika'), keep: add('keep', 'storekeeper', 'Aziz') };
  const b = await boss(app);
  const TP = await login(app, 'pour', 'pass1234');
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const post = (h, url, body, what) => ok(call(app, 'POST', url, h, body), what ?? url);

  const W = async (body) => (await post(b, '/api/erp/warehouses', body)).id;
  const pack = await W({ name: 'Idish ombori', kind: 'pack', keepers: [u.keep, u.pour] });
  const semiWh = await W({ name: 'Yarim tayyor', kind: 'general' }); // any warehouse (no standard one)
  const S = Object.fromEntries((await ok(call(app, 'GET', '/api/erp/prod/stages', b), 'stages')).map((x) => [x.code, x.id]));
  for (const [code, list] of Object.entries({ produce: [u.tech], pour: [u.pour], finished: [u.keep] })) await ok(call(app, 'PUT', `/api/erp/prod/stages/${S[code]}`, b, { keepers: list }), code);
  grant(db, u.pour, 'prod.incubator');
  const P = async (body) => (await post(b, '/api/erp/products', body)).id;
  const milk = await P({ name: 'Sut', kind: 'main_raw', unit: 'kg' });
  const tvorog = await P({ name: 'Tvorog KG', kind: 'semi', unit: 'kg' });
  const jar = await P({ name: 'Idish 400', kind: 'pack', unit: 'dona' });
  const tv400 = await P({ name: 'Tvorog 400 g', kind: 'finished', unit: 'dona', netto_g: 400 });

  // bought: 100 kg Tvorog KG into its own warehouse, 300 jars
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id;
  await post(b, '/api/erp/finance/cash-openings', { cashboxId: main, amount: 5000000 });
  const v = (await post(b, '/api/erp/finance/vendors', { name: 'Ferma' })).id;
  await post(b, '/api/erp/finance/purchases', { vendorId: v, warehouseId: semiWh, lines: [{ productId: tvorog, qty: 100, price: 30000 }], paid: 0, cashboxId: main });
  await post(b, '/api/erp/finance/purchases', { vendorId: v, warehouseId: pack, lines: [{ productId: jar, qty: 300, price: 900 }], paid: 0, cashboxId: main });

  const cook = await post(b, '/api/erp/prod/recipes', { name: 'Tvorog', kind: 'cook', productId: tvorog, lines: [{ productId: milk, qty: 100 }] });
  await ok(call(app, 'PUT', `/api/erp/prod/map/${tv400}`, b, { packId: jar, stages: ['produce', 'pour', 'finished']
    .map((c) => ({ stageId: S[c], ...(c === 'produce' ? { recipeId: cook.id } : {}) })) }), 'tex karta');
  const pourId = (await ok(call(app, 'GET', `/api/erp/prod/map/${tv400}`, b), 'map')).find((x) => x.id === S.pour).recipe_id;
  const bal = (wh, pid) => db.prepare('SELECT ROUND(COALESCE(SUM(qty), 0), 3) q FROM stock_moves WHERE product_id = ? AND warehouse_id = ?').get(pid, wh).q;

  // 200 × 0.4 kg = 80 kg: the production stage has none → from the Yarim tayyor warehouse
  const t1 = await post(TP, '/api/erp/prod/tasks', { recipeId: pourId, units: 200 });
  await post(TP, `/api/erp/prod/tasks/${t1.id}/complete`, {}, 'pour 200');
  assert.equal(bal(semiWh, tvorog), 20);
  assert.equal(bal(S.produce, tvorog), 0, 'the stage before is not pushed below zero');
  const cost = db.prepare("SELECT ROUND(-SUM(cost), 2) c FROM stock_moves WHERE product_id = ? AND warehouse_id = ? AND kind = 'consume'").get(tvorog, semiWh).c;
  assert.equal(cost, 2400000, 'taken at its purchase cost');

  // 60 × 0.4 = 24 kg: nothing came from the stage before and the warehouse has only 20 →
  // from the warehouse (below zero there), never a minus at the stage (2026-12-09)
  const t2 = await post(TP, '/api/erp/prod/tasks', { recipeId: pourId, units: 60 });
  await post(TP, `/api/erp/prod/tasks/${t2.id}/complete`, {}, 'pour 60');
  assert.equal(bal(S.produce, tvorog), 0, 'the stage before stays at zero');
  assert.equal(bal(semiWh, tvorog), -4);

  // a quyma kept in Tayyor mahsulot ombori (Omborda qoldirish / bought there) is packed from there
  const op = await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: S.finished }, lines: [{ productId: tvorog, qty: 10, unitCost: 30000 }] });
  assert.ok(op.id);
  const t3 = await post(TP, '/api/erp/prod/tasks', { recipeId: pourId, units: 20 });
  await post(TP, `/api/erp/prod/tasks/${t3.id}/complete`, {}, 'pour 20');
  assert.equal(bal(S.finished, tvorog), 2);
  assert.equal(bal(S.produce, tvorog), 0);

  // 10 × 0.4 = 4 kg, only 2 kg there: still from there (below zero), not the stage
  db.prepare("UPDATE warehouses SET active = 0 WHERE id = ?").run(semiWh);
  const t4 = await post(TP, '/api/erp/prod/tasks', { recipeId: pourId, units: 10 });
  await post(TP, `/api/erp/prod/tasks/${t4.id}/complete`, {}, 'pour 10');
  assert.equal(bal(S.finished, tvorog), -2);
  assert.equal(bal(S.produce, tvorog), 0);
  // with no place holding any, the stage before goes below zero, as before
  const t5 = await post(TP, '/api/erp/prod/tasks', { recipeId: pourId, units: 5 });
  await post(TP, `/api/erp/prod/tasks/${t5.id}/complete`, {}, 'pour 5');
  assert.equal(bal(S.produce, tvorog), -2);

  // a wrong minus at a stage is wiped out at no cost (nothing to Foyda-zarar)
  const { clearNegative } = await import('../src/erp/stock.js');
  const pnl0 = db.prepare('SELECT COALESCE(ROUND(SUM(amount), 2), 0) a FROM pnl_entries').get().a;
  const r = clearNegative(db, { warehouseId: S.produce, productId: tvorog });
  assert.equal(r.qty, 2);
  assert.equal(bal(S.produce, tvorog), 0);
  const val = db.prepare('SELECT ROUND(COALESCE(SUM(cost), 0), 2) c FROM stock_moves WHERE product_id = ? AND warehouse_id = ?').get(tvorog, S.produce).c;
  assert.equal(val, 0, 'no value left at the stage');
  assert.equal(db.prepare('SELECT COALESCE(ROUND(SUM(amount), 2), 0) a FROM pnl_entries').get().a, pnl0, 'no expense');
  assert.equal(clearNegative(db, { warehouseId: S.produce, productId: tvorog }), null, 'nothing to clear twice');

  // a leftover above zero at a stage is wiped out at no cost as well
  const { clearLeftover } = await import('../src/erp/stock.js');
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: S.pour }, lines: [{ productId: tvorog, qty: 1, unitCost: 30000 }] });
  assert.equal(bal(S.pour, tvorog), 1);
  const pnl1 = db.prepare('SELECT COALESCE(ROUND(SUM(amount), 2), 0) a FROM pnl_entries').get().a;
  assert.equal(clearLeftover(db, { warehouseId: S.pour, productId: tvorog }).qty, -1);
  assert.equal(bal(S.pour, tvorog), 0);
  assert.equal(db.prepare('SELECT ROUND(COALESCE(SUM(cost), 0), 2) c FROM stock_moves WHERE product_id = ? AND warehouse_id = ?').get(tvorog, S.pour).c, 0, 'no value left');
  assert.equal(db.prepare('SELECT COALESCE(ROUND(SUM(amount), 2), 0) a FROM pnl_entries').get().a, pnl1, 'no expense');
  assert.equal(clearLeftover(db, { warehouseId: S.pour, productId: tvorog }), null);

  // admin: the chosen stage leftovers are cleared, the oldest lots first; the rest stays
  for (const q of [5, 3]) await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: S.produce }, lines: [{ productId: tvorog, qty: q, unitCost: 30000 }] });
  const url = '/api/erp/prod/stage-leftovers';
  assert.equal((await call(app, 'GET', url, TP)).status, 403);
  const left = await ok(call(app, 'GET', url, b), 'leftovers');
  const row = left.items.find((x) => x.warehouse_id === S.produce && x.product_id === tvorog);
  assert.equal(row.qty, 8);
  assert.ok(!left.items.some((x) => x.warehouse_id === S.finished), 'Tayyor mahsulot ombori is not a stage');
  const it = { warehouseId: S.produce, productId: tvorog };
  assert.equal((await call(app, 'POST', `${url}/clear`, TP, { items: [{ ...it, expect: 8 }] })).status, 403);
  assert.equal((await call(app, 'POST', `${url}/clear`, b, { items: [{ ...it, expect: 7 }] })).status, 400, 'changed meanwhile');
  assert.equal((await call(app, 'POST', `${url}/clear`, b, { items: [{ warehouseId: S.finished, productId: tv400, expect: 0 }] })).status, 400);
  await post(b, `${url}/clear`, { items: [{ ...it, expect: 8, qty: 5 }] });
  assert.equal(bal(S.produce, tvorog), 3);
  await post(b, `${url}/clear`, { items: [{ ...it, expect: 3 }] });
  assert.equal(bal(S.produce, tvorog), 0);
  assert.equal(db.prepare('SELECT COALESCE(ROUND(SUM(amount), 2), 0) a FROM pnl_entries').get().a, pnl1, 'no expense');
});
