import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, ali, boss, runShift, grant } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';

// Tuzatish: a finished pouring task / stage move with a wrong count is corrected; the books stay whole
test('Tuzatish: pouring 240 → 239 → 241 and a stage move 240 → 239; containers, wage and P&L follow', async () => {
  const { app, db, ids } = setup();
  const add = (loginName, code, name) => {
    const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)')
      .run(loginName, name, bcrypt.hashSync('pass1234', 4), roleIdByCode(db, code)).lastInsertRowid);
    ensureDeviceSlots(db, id);
    return id;
  };
  const u = { tech: add('tech', 'technologist', 'Dilnoza'), pour: add('pour', 'pourer', 'Malika'), cap: add('cap', 'capper', 'Bobur'),
    rep: add('rep', 'reprocessor', 'Nodir'), keep: add('keep', 'storekeeper', 'Aziz') };
  const b = await boss(app);
  const L = (n) => login(app, n, 'pass1234');
  const T = { tech: await L('tech'), pour: await L('pour'), cap: await L('cap'), rep: await L('rep'), keep: await L('keep') };
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const post = (h, url, body, what) => ok(call(app, 'POST', url, h, body), what ?? url);

  // ---- master data
  const W = async (body) => (await post(b, '/api/erp/warehouses', body)).id;
  const raw = await W({ name: 'Xom sut ombori', kind: 'raw_milk', allowNegative: true, keepers: [u.keep, u.tech] });
  const pack = await W({ name: 'Idish ombori', kind: 'pack', keepers: [u.keep, u.pour] });
  // stages: who runs which
  const S = Object.fromEntries((await ok(call(app, 'GET', '/api/erp/prod/stages', b), 'stages')).map((x) => [x.code, x.id]));
  const runBy = { produce: [u.tech], pour: [u.pour], incubator: [u.pour], cold: [u.keep], cap: [u.cap], finished: [u.keep], returns: [u.keep], reprocess_ok: [u.rep] };
  for (const [code, list] of Object.entries(runBy)) await ok(call(app, 'PUT', `/api/erp/prod/stages/${S[code]}`, b, { keepers: list }), code);
  grant(db, u.pour, 'prod.incubator');
  grant(db, u.keep, 'prod.cold', 'prod.pack_store', 'prod.history_own', 'prod.cancel_own');
  const fin = S.finished;
  await ok(call(app, 'PUT', '/api/erp/settings/milk-warehouse', b, { warehouseId: raw }), 'milk warehouse');
  const P = async (body) => (await post(b, '/api/erp/products', body)).id;
  const p = {
    siyro: await P({ name: '5% siyro', kind: 'semi', unit: 'kg' }),
    jar: await P({ name: 'V idish 400 g (qopqoq bilan)', kind: 'pack', unit: 'dona' }),
    qatiq: await P({ name: '5% qatiq 400 g', kind: 'finished', unit: 'dona', netto_g: 400, dwell_hours: 6 }),
    back: await P({ name: 'Vozvrat qatiq', kind: 'other', unit: 'kg' }),
  };
  await ok(call(app, 'PUT', `/api/erp/prod/map/${p.qatiq}`, b, { stageIds: ['produce', 'pour', 'incubator', 'cold', 'cap', 'finished', 'returns'].map((c) => S[c]) }), 'map');

  // ---- 1. milk collection: 60 + 40 kg yog'li, 20 kg yog'siz → 120 kg "Xom sut"
  const a = await ali(app);
  await runShift(app, a, 'chain-1', [{ supplierId: 1, quantity: 60 }, { supplierId: 2, quantity: 40 }, { supplierId: 1, productId: 2, quantity: 20 }], { close: true });
  const shiftId = db.prepare("SELECT id FROM shifts WHERE client_uuid = 'chain-1'").get().id;
  await post(b, `/api/admin/shifts/${shiftId}/accept`, {}, 'accept shift');
  const milkId = Number(db.prepare("SELECT value FROM settings WHERE key = 'erp_milk_product'").get().value);
  assert.equal(db.prepare('SELECT ROUND(SUM(qty), 3) q FROM stock_moves WHERE product_id = ? AND warehouse_id = ?').get(milkId, raw).q, 120);

  // ---- 2. a vendor sells us jars (a jar and its lid as one pair; half paid)
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id;
  await post(b, '/api/erp/finance/cash-openings', { cashboxId: main, amount: 1000000 });
  const v = (await post(b, '/api/erp/finance/vendors', { name: 'Plastik' })).id;
  await post(b, '/api/erp/finance/purchases', { vendorId: v, warehouseId: pack, lines: [{ productId: p.jar, qty: 300, price: 900 }], paid: 135000, cashboxId: main });

  // ---- 3. production stage: 118 kg milk (straight from "Sut ombori") → 115.64 kg quyma; at the
  // end the collector's shift (120 kg) is chosen as received milk: 2 kg boiled away
  const cook = await post(b, '/api/erp/prod/recipes', { name: '5% siyro', kind: 'cook', productId: p.siyro, outMin: 95, outMax: 101, lines: [{ productId: milkId, qty: 100 }] });
  const t1 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: cook.id, milkQty: 118 });
  await post(T.tech, `/api/erp/prod/tasks/${t1.id}/complete`, { outputQty: 115.64 });
  const boil = db.prepare("SELECT id FROM stock_reasons WHERE section = 'tech' AND name = 'Qaynatishda'").get().id;
  const ts = (await ok(call(app, 'GET', '/api/erp/prod/shift', T.tech), 'my shift')).shift;
  await ok(call(app, 'PUT', `/api/erp/prod/shifts/${ts.id}/milk`, T.tech, { shiftIds: [shiftId] }), 'received milk');
  await post(T.tech, `/api/erp/prod/shifts/${ts.id}/close`, { losses: [{ reasonId: boil, qty: 2 }] }, 'close tech shift');

  // ---- 4. pouring 240 jars (0.4 kg + jar) by two people: the quyma from the production
  // stage and the jars from the jar warehouse are taken by themselves
  // the Tex karta: the quyma recipe, the jar and the "Quyish" wage — the pouring recipe is made from it
  const wq = (await post(b, '/api/erp/prod/wage-types', { name: 'Quyish', amount: 170 })).id;
  const wcap = (await post(b, '/api/erp/prod/wage-types', { name: 'Qopqoq yopish', amount: 90 })).id;
  await ok(call(app, 'PUT', `/api/erp/prod/map/${p.qatiq}`, b, { packId: p.jar, stages: ['produce', 'pour', 'incubator', 'cold', 'cap', 'finished', 'returns']
    .map((c) => ({ stageId: S[c], ...(c === 'produce' ? { recipeId: cook.id } : {}), ...(c === 'pour' ? { wageTypeId: wq } : c === 'cap' ? { wageTypeId: wcap } : {}) })) }), 'tex karta');
  const pourR = { id: (await ok(call(app, 'GET', `/api/erp/prod/map/${p.qatiq}`, b), 'map')).find((x) => x.id === S.pour).recipe_id };
  const t2 = await post(T.pour, '/api/erp/prod/tasks', { recipeId: pourR.id, units: 240 });
  await post(T.pour, `/api/erp/prod/tasks/${t2.id}/complete`, { workers: [u.pour, u.cap] });
  const bal = (wh, pid) => db.prepare('SELECT ROUND(COALESCE(SUM(qty), 0), 3) q FROM stock_moves WHERE product_id = ? AND warehouse_id = ?').get(pid, wh).q;
  const wageOf = (uid) => db.prepare("SELECT ROUND(COALESCE(SUM(amount), 0), 2) a FROM party_entries WHERE party_type = 'staff' AND party_id = ? AND kind IN ('piece', 'reversal')").get(uid).a;
  // every Tuzatish document: stock value change = − P&L − what the workers owe back (nothing appears or disappears)
  const whole = (docId) => {
    const st = db.prepare('SELECT COALESCE(SUM(cost), 0) c FROM stock_moves WHERE doc_id = ?').get(docId).c;
    const pl = db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM pnl_entries WHERE doc_id = ?').get(docId).a;
    const pe = db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM party_entries WHERE doc_id = ?").get(docId).a;
    assert.ok(Math.abs(st + pl + pe) < 0.05, `doc ${docId}: stock ${st}, pnl ${pl}, staff ${pe}`);
  };
  assert.equal(bal(S.pour, p.qatiq), 240);
  assert.equal(bal(pack, p.jar), 60);
  const w0 = wageOf(u.pour) + wageOf(u.cap);
  assert.equal(w0, -240 * 170);
  // someone else may not; the author may
  assert.equal((await call(app, 'POST', `/api/erp/prod/tasks/${t2.id}/correct`, T.keep, { qty: 239 })).status, 403);
  const f1 = await post(T.pour, `/api/erp/prod/tasks/${t2.id}/correct`, { qty: 239, note: 'bittasi ortiqcha yozilgan' }, 'fix 240 → 239');
  assert.equal(f1.final_qty, 239);
  assert.equal(bal(S.pour, p.qatiq), 239);
  assert.equal(bal(pack, p.jar), 61, 'the jar went back');
  assert.equal(wageOf(u.pour) + wageOf(u.cap), -239 * 170, 'the wage of one jar taken back');
  const d1 = f1.fixes[0].docId;
  const fixLine = db.prepare("SELECT ROUND(SUM(amount), 2) a FROM pnl_entries WHERE doc_id = ? AND line = 'Ishlab chiqarish tuzatishi'").get(d1).a;
  assert.ok(fixLine > 0, 'the content of the unit is an expense');
  whole(d1);
  // a stage move: 239 went on, really 238
  const mv = await post(T.pour, '/api/erp/prod/moves', { stageId: S.incubator, productId: p.qatiq, qty: 239 }, 'incubator');
  const f2 = await post(T.pour, `/api/erp/prod/tasks/${mv.task.id}/correct`, { qty: 238 }, 'fix move');
  assert.deepEqual([bal(S.pour, p.qatiq), bal(S.incubator, p.qatiq)], [1, 238], 'one back where it came from');
  whole(f2.fixes[0].docId);
  // the pouring was in fact 241: two more made (two jars used, wage paid), put where they are short (none) → the pouring stage
  const f3 = await post(b, `/api/erp/prod/tasks/${t2.id}/correct`, { qty: 241 }, 'fix 239 → 241 (the leader)');
  assert.equal(f3.final_qty, 241);
  assert.equal(bal(S.pour, p.qatiq), 3);
  assert.equal(bal(pack, p.jar), 59);
  assert.equal(wageOf(u.pour) + wageOf(u.cap), -241 * 170);
  whole(f3.fixes[1].docId);
  assert.equal((await call(app, 'POST', `/api/erp/prod/tasks/${t2.id}/correct`, T.pour, { qty: 241 })).status, 400, 'nothing changed');
  // the alert banner: Tuzatish is its own document type
  assert.equal(db.prepare('SELECT type FROM docs WHERE id = ?').get(d1).type, 'prod_fix');
});
