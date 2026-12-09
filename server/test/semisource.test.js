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
  const semiWh = (await post(b, '/api/erp/warehouse-types', { name: 'Yarim tayyor', productKinds: ['semi'], warehouseId: 'new' }, 'semi type')).type.warehouse_id;
  assert.ok(semiWh);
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

  // 60 × 0.4 = 24 kg: no place has enough → the stage before goes below zero, as before
  const t2 = await post(TP, '/api/erp/prod/tasks', { recipeId: pourId, units: 60 });
  await post(TP, `/api/erp/prod/tasks/${t2.id}/complete`, {}, 'pour 60');
  assert.equal(bal(S.produce, tvorog), -24);
  assert.equal(bal(semiWh, tvorog), 20);
});
