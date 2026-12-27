import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss, grant, putPrice } from './helpers.js';
import { migrateUnitLimits } from '../src/erp/schema.js';
import { openMadeLeftovers } from '../src/erp/batches.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';

// 40 kg of quyma a batch at 10 000, jars at 800, Quyish 170, Qopqoq 50
async function plant({ quyma = 40, jars = 500, on = true } = {}) {
  const { app, db } = setup();
  const add = (l, code) => {
    const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)').run(l, l, bcrypt.hashSync('pass1234', 4), roleIdByCode(db, code)).lastInsertRowid);
    ensureDeviceSlots(db, id);
    return id;
  };
  const u = { pour: add('pour', 'pourer'), inc: add('inc', 'incubator'), cap: add('cap', 'capper'), keep: add('keep', 'storekeeper') };
  grant(db, u.inc, 'prod.incubator');
  const b = await boss(app);
  const T = {}; for (const k of Object.keys(u)) T[k] = await login(app, k, 'pass1234');
  const ok = async (p, what) => { const r = await p; assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`); return r.body; };
  const post = (h, url, body) => ok(call(app, 'POST', url, h, body), url);
  const no = async (h, url, body) => { const r = await call(app, 'POST', url, h, body); assert.equal(r.status, 400, JSON.stringify(r.body)); return r.body; };
  const pack = (await post(b, '/api/erp/warehouses', { name: 'Idish ombori', kind: 'pack', keepers: [u.keep] })).id;
  const S = Object.fromEntries((await ok(call(app, 'GET', '/api/erp/prod/stages', b), 'stages')).map((x) => [x.code, x.id]));
  for (const [c, k] of [['pour', u.pour], ['incubator', u.inc], ['cap', u.cap], ['finished', u.keep]]) await ok(call(app, 'PUT', `/api/erp/prod/stages/${S[c]}`, b, { keepers: [k] }), c);
  const P = async (x) => (await post(b, '/api/erp/products', x)).id;
  const milk = await P({ name: 'Sut', kind: 'main_raw', unit: 'kg' });
  const q = await P({ name: 'Qatiq quyma', kind: 'semi', unit: 'kg' });
  const jar = await P({ name: 'Idish 400', kind: 'pack', unit: 'dona' });
  const g = await P({ name: 'Qatiq 400 g', kind: 'finished', unit: 'dona', netto_g: 400 });
  const cook = await post(b, '/api/erp/prod/recipes', { name: 'Qatiq', kind: 'cook', productId: q, lines: [{ productId: milk, qty: 100 }] });
  const wage = { pour: (await post(b, '/api/erp/prod/wage-types', { name: 'Quyish', amount: 170 })).id, cap: (await post(b, '/api/erp/prod/wage-types', { name: 'Qopqoq', amount: 50 })).id };
  await ok(call(app, 'PUT', `/api/erp/prod/map/${g}`, b, { packId: jar, stages: ['produce', 'pour', 'incubator', 'cap', 'finished']
    .map((c) => ({ stageId: S[c], ...(c === 'produce' ? { recipeId: cook.id } : {}), ...(wage[c] ? { wageTypeId: wage[c] } : {}) })) }), 'map');
  if (quyma) await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: S.produce }, lines: [{ productId: q, qty: quyma, unitCost: 10000 }] });
  if (jars) await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: pack }, lines: [{ productId: jar, qty: jars, unitCost: 800 }] });
  const B = '/api/erp/prod/batches';
  if (on) await ok(call(app, 'PUT', `${B}/mode`, b, { on: true }), 'mode');
  const recipe = db.prepare('SELECT recipe_id FROM product_stages WHERE product_id = ? AND stage_id = ?').get(g, S.pour).recipe_id;
  const line = (kg) => [{ lineId: db.prepare('SELECT id FROM recipe_lines WHERE recipe_id = ? AND product_id = ?').get(recipe, q).id, productId: q, qty: kg }];
  const bal = (wh, pid) => db.prepare('SELECT ROUND(COALESCE(SUM(qty), 0), 3) q, ROUND(COALESCE(SUM(cost), 0), 2) c FROM stock_moves WHERE product_id = ? AND warehouse_id = ?').get(pid, wh);
  const owed = (id) => db.prepare("SELECT ROUND(COALESCE(SUM(amount), 0), 2) a FROM party_entries WHERE party_type = 'staff' AND party_id = ?").get(id).a;
  const pnl = () => db.prepare("SELECT ROUND(COALESCE(SUM(CASE kind WHEN 'expense' THEN amount ELSE -amount END), 0), 2) a FROM pnl_entries").get().a;
  const value = () => db.prepare('SELECT ROUND(COALESCE(SUM(cost), 0), 2) c FROM stock_moves').get().c;
  const empty = () => { for (const c of ['produce', 'pour', 'incubator', 'cap']) assert.deepEqual(bal(S[c], g), { q: 0, c: 0 }, `${c}: nothing stays at the stage`); };
  const pour = (units, kg, x = {}) => post(T.pour, B, { stageId: S.pour, productId: g, units, lines: line(kg), ...x });
  const step = (id, c, qty, x = {}) => post(T[{ incubator: 'inc', cap: 'cap' }[c]], `${B}/${id}/step`, { stageId: S[c], qty, ...x });
  return { app, db, b, u, T, S, B, pack, q, jar, g, post, no, ok, bal, owed, pnl, value, empty, pour, step, line };
}

test('Partiya: only counts until the storekeeper accepts; then the differences are settled and cost and wages are posted', async () => {
  const x = await plant();
  const { app, db, S, T, B, g, u } = x;
  const p = await x.pour(100, 40);
  assert.equal(p.label, 'P-1');
  // nothing moved, nobody paid; the quyma is reserved
  assert.equal(x.bal(S.produce, x.q).q, 40);
  assert.equal(x.owed(u.pour), 0);
  assert.deepEqual(await x.ok(call(app, 'GET', `${B}/free/${x.q}`, T.pour), 'free'), { total: 40, reserved: 40, free: 0 });
  // the capper counts before Issiqxona did: not stopped
  assert.equal((await x.ok(call(app, 'GET', `${B}?stageId=${S.cap}`, T.cap), 'cap list')).length, 1);
  assert.ok((await x.no(T.cap, `${B}/${p.id}/step`, { stageId: S.cap, qty: 98 })).details.askRest);
  await x.step(p.id, 'cap', 98, { rest: 'done' });
  await x.step(p.id, 'incubator', 100);
  assert.equal((await call(app, 'POST', `${B}/${p.id}/step`, T.cap, { stageId: S.incubator, qty: 1 })).status, 403, 'another stage');
  assert.equal((await call(app, 'POST', `${B}/${p.id}/accept`, T.cap, { qty: 97 })).status, 403);
  // 97 counted: both differences are named and nothing is posted
  const e = await x.no(T.keep, `${B}/${p.id}/accept`, { qty: 97, rest: 'done' });
  assert.deepEqual(e.details.settle.map((d) => [d.stageId, d.had, d.now]), [[S.cap, 100, 98], [S.finished, 98, 97]]);
  assert.equal(x.bal(S.finished, g).q, 0);
  // Qopqoq was mistyped (97), three jars were really broken → the company
  const v0 = x.value();
  const uuid = 'accept-1';
  const body = { uuid, qty: 97, counts: [{ stageId: S.cap, qty: 97 }], losses: [{ stageId: S.cap, charge: 'company' }] };
  await x.post(T.keep, `${B}/${p.id}/accept`, body);
  await x.post(T.keep, `${B}/${p.id}/accept`, body); // sent again by the offline queue
  assert.deepEqual(x.bal(S.finished, g), { q: 97, c: 486940 }); // 5 020 each
  assert.equal(x.pnl(), 14910);
  assert.equal(x.owed(u.pour), -17000);
  assert.equal(x.owed(u.cap), -4850);
  assert.equal(x.bal(S.produce, x.q).q, 0);
  assert.equal(x.bal(x.pack, x.jar).q, 400);
  assert.equal(x.value(), v0 + 17000 + 4850 - 14910, 'stock value = before + wages − loss');
  x.empty();
  assert.equal((await x.no(T.cap, `${B}/${p.id}/step`, { stageId: S.cap, qty: 5 })).error, 'Partiya omborga qabul qilingan');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM docs WHERE status NOT IN ('posted', 'cancelled')").get().n, 0);
});

test('Partiya: a loss into the cost, a loss charged to a person, a stage left empty', async () => {
  const x = await plant({ quyma: 80 });
  const { S, T, B, g, u } = x;
  const a = await x.pour(100, 40);
  await x.step(a.id, 'incubator', 100); await x.step(a.id, 'cap', 100);
  await x.post(T.keep, `${B}/${a.id}/accept`, { qty: 98, losses: [{ stageId: S.finished, charge: 'cost' }] });
  // 400 000 + 80 000 + 17 000 + 5 000, all of it on 98
  assert.deepEqual(x.bal(S.finished, g), { q: 98, c: 502000 });
  assert.equal(x.pnl(), 0);
  x.empty();
  // nobody counted at Issiqxona and Qopqoq: no wage there; 2 lost on the pourer
  const c = await x.pour(100, 40);
  await x.no(T.keep, `${B}/${c.id}/accept`, { qty: 98, losses: [{ stageId: S.finished, charge: 'staff' }] });
  const before = { p: x.owed(u.pour), c: x.owed(u.cap) };
  const r = await x.post(T.keep, `${B}/${c.id}/accept`, { qty: 98, losses: [{ stageId: S.incubator, charge: 'staff', userId: u.pour }] });
  assert.ok(r.result.counts.find((y) => y.stageId === S.cap).skipped);
  assert.equal(x.owed(u.cap), before.c, 'not paid');
  assert.equal(x.owed(u.pour), before.p - 17000 + 2 * 4970);
  x.empty();
});

test('Partiya: "Qolgani keyin" splits the card; "Quyma tugadi" puts the rest into the cost', async () => {
  const x = await plant({ quyma: 41 });
  const { S, T, B, g } = x;
  assert.match((await x.no(T.pour, B, { stageId: S.pour, productId: g, units: 50, lines: x.line(20), drain: true })).error, /hali 21 kg/);
  const p = await x.pour(100, 40, { drain: true });
  assert.equal(p.inputs.find((l) => l.productId === x.q).drain, 1);
  const r = await x.step(p.id, 'incubator', 60, { rest: 'later', uuid: 's1' });
  const again = await x.step(p.id, 'incubator', 60, { rest: 'later', uuid: 's1' });
  assert.equal(again.id, p.id);
  const list = await x.ok(call(x.app, 'GET', B, T.keep), 'list');
  assert.deepEqual(list.map((y) => [y.label, y.steps.map((s) => s.qty)]), [['P-1', [60, 60, null]], ['P-1/2', [40, null, null]]]);
  await x.step(p.id, 'cap', 60);
  await x.post(T.keep, `${B}/${p.id}/accept`, { qty: 60 });
  await x.step(r.restId, 'incubator', 40); await x.step(r.restId, 'cap', 40);
  await x.post(T.keep, `${B}/${r.restId}/accept`, { qty: 40 });
  assert.deepEqual(x.bal(S.finished, g), { q: 100, c: 410000 + 80000 + 17000 + 5000 });
  assert.deepEqual(x.bal(S.produce, x.q), { q: 0, c: 0 });
  x.empty();
});

test('Partiya: correcting after acceptance, also when part of it has left already', async () => {
  const x = await plant();
  const { S, T, B, g, u, db } = x;
  const p = await x.pour(100, 40);
  await x.step(p.id, 'incubator', 100); await x.step(p.id, 'cap', 100);
  await x.post(T.keep, `${B}/${p.id}/accept`, { qty: 100 });
  assert.equal(x.bal(S.finished, g).c, 502000);
  const reason = db.prepare("SELECT id FROM stock_reasons WHERE section = 'warehouse' AND charge = 'company' LIMIT 1").get().id;
  await x.post(x.b, '/api/erp/docs', { type: 'writeoff', from: { warehouseId: S.finished }, reasonId: reason, lines: [{ productId: g, qty: 10 }] });
  const total = () => Math.round((x.value() + x.pnl() + x.owed(u.pour) + x.owed(u.cap)) * 100) / 100;
  const t0 = total();
  await x.no(T.keep, `${B}/${p.id}/correct`, { qty: 98 });
  // it was 98 from the start
  const counts = ['pour', 'incubator', 'cap'].map((c) => ({ stageId: S[c], qty: 98 }));
  await x.post(T.keep, `${B}/${p.id}/correct`, { qty: 98, counts, note: 'Xato sanalgan' });
  assert.equal(x.bal(S.finished, g).q, 88);
  assert.equal(x.owed(u.pour), -98 * 170);
  assert.equal(x.owed(u.cap), -98 * 50);
  assert.equal(x.bal(x.pack, x.jar).q, 402);
  const unit = (400000 + 98 * (800 + 170 + 50)) / 98;
  assert.ok(Math.abs(x.bal(S.finished, g).c - 88 * unit) < 0.05, 'the rest at the new cost');
  assert.ok(Math.abs(total() - t0) < 0.02, 'no money appears or is lost');
  x.empty();
  assert.match((await x.no(T.keep, `${B}/${p.id}/correct`, { qty: 5, counts: counts.map((c) => ({ ...c, qty: 5 })), note: 'x' })).error, /kamida 10/);
  assert.equal(x.bal(S.finished, g).q, 88, 'refused: nothing changed');
});

test('Partiya: a quyma or jars not entered yet never stop the work; switching needs empty stages', async () => {
  const x = await plant({ quyma: 0, jars: 0 });
  const { S, T, B, g, db } = x;
  // "Partiya: Ochiq" takes no more than the open partiya holds; "Ombordan" goes on as before
  assert.match((await x.no(T.pour, B, { stageId: S.pour, productId: g, units: 100, lines: x.line(40) })).error, /Ochiq partiyada yetarli mahsulot yo'q/);
  db.prepare("UPDATE products SET batch_from = 'stock' WHERE id = ?").run(g);
  const p = await x.pour(100, 40);
  await x.step(p.id, 'incubator', 100); await x.step(p.id, 'cap', 100);
  await x.post(T.keep, `${B}/${p.id}/accept`, { qty: 100 });
  assert.equal(x.bal(S.finished, g).q, 100);
  // entered later: the goods take the real cost
  await x.post(x.b, '/api/erp/docs', { type: 'opening', to: { warehouseId: S.produce }, lines: [{ productId: x.q, qty: 40, unitCost: 10000 }] });
  assert.equal(x.bal(S.produce, x.q).q, 0);
  assert.equal(x.bal(S.finished, g).c, 422000);
  // the old screens are told to update; an open card is cancelled only by its author or the leader
  assert.match((await x.no(T.cap, '/api/erp/prod/moves', { stageId: S.cap, productId: g, qty: 1 })).error, /yangilang/);
  const c = await x.pour(10, 4);
  assert.equal((await call(x.app, 'POST', `${B}/${c.id}/cancel`, T.cap, { reason: 'x' })).status, 403);
  assert.equal((await call(x.app, 'PUT', `${B}/mode`, x.b, { on: false })).status, 400);
  await x.post(T.pour, `${B}/${c.id}/cancel`, { reason: 'Xato' });
  await x.ok(call(x.app, 'PUT', `${B}/mode`, x.b, { on: false }), 'off');
  await x.post(x.b, '/api/erp/docs', { type: 'opening', to: { warehouseId: S.pour }, lines: [{ productId: g, qty: 3, unitCost: 5000 }] });
  const r = await call(x.app, 'PUT', `${B}/mode`, x.b, { on: true });
  assert.equal(r.status, 400);
  assert.equal(r.body.details.items.length, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM prod_batches WHERE status = 'cancelled'").get().n, 1);
});

test('Partiya: the pouring screens stay (Boshlash → Yakunlash opens the card); the board, Bugun, the plan and own corrections follow', async () => {
  const x = await plant();
  const { app, S, T, B, g, u, db } = x;
  const board = (h) => x.ok(call(app, 'GET', '/api/erp/prod/board', h), 'board');
  const st = (b, id) => b.stages.find((s) => s.id === id);
  const t = await x.post(T.pour, '/api/erp/prod/tasks', { uuid: 'p1', stageId: S.pour, productId: g, units: 50, lines: x.line(20) });
  const d = await x.ok(call(app, 'GET', `/api/erp/prod/tasks/${t.id}`, T.pour), 'task');
  assert.equal(d.batch_mode, true);
  assert.equal(d.fill.free, 40);
  const body = { outputQty: 49, lines: t.plan.map((l) => ({ productId: l.productId, qty: l.productId === x.q ? 20 : 49 })) };
  const r = await x.post(T.pour, `/api/erp/prod/tasks/${t.id}/complete`, body);
  assert.equal((await x.post(T.pour, `/api/erp/prod/tasks/${t.id}/complete`, body)).batch.id, r.batch.id, 'sent twice');
  assert.equal(r.batch.steps[0].qty, 49);
  assert.equal(x.bal(S.produce, x.q).q, 40, 'nothing taken yet');
  // the pourer sees what is free; their own card can be corrected by count alone, materials kept
  let pb = await board(T.pour);
  assert.equal(st(pb, S.pour).waiting[0].waiting.qty, 20);
  assert.deepEqual(pb.batches.mine.map((m) => [m.label, m.qty, m.last]), [['P-1', 49, true]]);
  const written = async (h) => (await x.ok(call(app, 'GET', '/api/erp/prod/journal/mine', h), 'journal/mine')).map((m) => [m.label, m.stage_id, m.qty]);
  assert.deepEqual([await written(T.pour), await written(T.cap)], [[['P-1', S.pour, 49]], []]);
  const e = await x.post(T.pour, B, { batchId: r.batch.id, units: 50 });
  assert.equal(e.inputs.find((l) => l.productId === x.q).qty, 20);
  assert.equal(e.inputs.find((l) => l.productId === x.jar).qty, 50);
  assert.equal((await x.ok(call(app, 'GET', '/api/erp/prod/journal', T.pour), 'journal')).length, 0);
  // Issiqxona has it ready; Qopqoq sees it but not as today's work yet
  assert.equal(st(await board(T.inc), S.incubator).waiting[0].ready, true);
  assert.deepEqual(st(await board(T.cap), S.cap).waiting.map((w) => [w.ready, w.wait_for]), [[false, ['Issiqxona']]]);
  const today = async (h) => (await x.ok(call(app, 'GET', '/api/mobile/today', h), 'today')).tasks.filter((k) => k.batchId);
  assert.equal((await today(T.inc))[0].title, 'Qatiq 400 g: 50 dona');
  assert.equal((await today(T.cap)).length, 0);
  await x.step(r.batch.id, 'incubator', 50); await x.step(r.batch.id, 'cap', 50);
  assert.equal((await today(T.keep)).length, 1);
  await x.post(T.keep, `${B}/${r.batch.id}/accept`, { qty: 50 });
  const kb = await board(T.keep);
  assert.equal(kb.batches.accepted[0].qty, 50);
  assert.equal(st(kb, S.finished).waiting.length, 0);
  // accepted work stays on the worker's own screen
  const mine = (await board(T.cap)).batches;
  assert.deepEqual([mine.mine.length, mine.done.map((m) => [m.label, m.stage_id, m.qty, m.was])], [0, [['P-1', S.cap, 50, null]]]);
  assert.equal((await board(T.pour)).batches.done.length, 1);
  assert.deepEqual(await written(T.pour), [], 'accepted: the posted task below stands for it');
  // the posted tasks show in the worker's history, but are changed only on the card
  const j = await x.ok(call(app, 'GET', '/api/erp/prod/journal', T.cap), 'journal');
  assert.equal(j[0].card, true);
  assert.match((await x.no(x.b, `/api/erp/prod/tasks/${j[0].id}/cancel`, { reason: 'x' })).error, /partiya/);
  const { planView } = await import('../src/erp/plans.js');
  const day = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  const { savePlan } = await import('../src/erp/plans.js');
  savePlan(db, day, [{ productId: g, qty: 60 }], 'boss');
  assert.equal(planView(db, day).pour[0].made, 50, 'counted once');
  assert.ok(u.pour);
});

test('Partiya: the storekeeper (no costs) sees how a difference was settled, so a correction starts from it', async () => {
  const x = await plant();
  const { S, T, B, u } = x;
  const p = await x.pour(100, 40);
  await x.step(p.id, 'incubator', 100); await x.step(p.id, 'cap', 100);
  await x.post(T.keep, `${B}/${p.id}/accept`, { qty: 98, rest: 'done', losses: [{ stageId: S.finished, charge: 'staff', userId: u.cap }] });
  const b = await x.ok(call(x.app, 'GET', `${B}/${p.id}`, T.keep), 'card');
  assert.deepEqual(b.result.counts.at(-1).lost, { qty: 2, charge: 'staff', userId: u.cap });
  // 99 really arrived: the loss stays on the same person, for one jar
  const c = await x.post(T.keep, `${B}/${p.id}/correct`, { qty: 99, note: 'qayta sanaldi' });
  assert.deepEqual(c.result.counts.at(-1).lost, { qty: 1, charge: 'staff', userId: u.cap });
});

test('The one-off clean-up of 2026-12-09 touches only exactly 1 dona, never goods that came since', async () => {
  const { clearStageLeftoversV1 } = await import('../src/erp/stock.js');
  for (const [qty, left] of [[1, 0], [300, 300]]) {
    const x = await plant({ on: false });
    x.db.prepare("UPDATE products SET name = 'Qatiq 5%' WHERE id = ?").run(x.g);
    await x.post(x.b, '/api/erp/docs', { type: 'opening', to: { warehouseId: x.S.incubator }, lines: [{ productId: x.g, qty, unitCost: 5000 }] });
    x.db.prepare("DELETE FROM settings WHERE key = 'fix_stage_leftovers_v1'").run();
    clearStageLeftoversV1(x.db);
    assert.equal(x.bal(x.S.incubator, x.g).q, left);
  }
});

test("Inventory of the technologist's quyma: counted at Ishlab chiqarish, then free to pour", async () => {
  const x = await plant({ quyma: 0 });
  const { S, T, b, q } = x;
  const places = (await x.ok(call(x.app, 'GET', '/api/erp/meta', b), 'meta')).warehouses;
  assert.deepEqual(places.filter((w) => w.is_stage && w.inv).map((w) => w.stage_code).sort(), ['finished', 'produce', 'returns']);
  assert.equal(places.find((w) => w.id === S.produce).count, false, 'not for purchases or moves');
  await x.post(b, '/api/erp/docs', { type: 'inventory', to: { warehouseId: S.produce }, lines: [{ productId: q, qty: 35 }], post: true, charges: [], surplusCosts: { [q]: 10000 } });
  assert.deepEqual(x.bal(S.produce, q), { q: 35, c: 350000 });
  await x.no(b, '/api/erp/docs', { type: 'inventory', to: { warehouseId: S.pour }, lines: [{ productId: q, qty: 1 }] });
  const p = await x.pour(50, 20);
  await x.step(p.id, 'incubator', 50); await x.step(p.id, 'cap', 50);
  await x.post(T.keep, `${x.B}/${p.id}/accept`, { qty: 50 });
  assert.equal(x.bal(S.produce, q).q, 15);
});

test('A weight outside the product\'s own limit waits for the leader: no acceptance before it, rejected goes back to the pourer', async () => {
  const x = await plant();
  const { app, db, b, T, B, S, g } = x;
  const L = '/api/erp/prod/unit-limits';
  await x.ok(call(app, 'PUT', L, b, { items: [{ productId: g, min: 390, max: 420 }] }), 'limit');
  const bad = await x.no(T.pour, B, { stageId: S.pour, productId: g, units: 20, lines: x.line(10) });
  assert.deepEqual(bad.details.pourLimit, { min: 24, max: 25, per: 500 });
  const c = await x.pour(20, 10, { force: true });
  assert.equal(c.limit_state, 'wait');
  const q = async (h) => (await x.ok(call(app, 'GET', '/api/erp/prod/approvals', h), 'approvals')).batches.map((y) => y.label);
  assert.deepEqual(await q(b), ['P-1']);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM alerts WHERE type = 'prod.limit' AND resolved_at IS NULL").get().n, 1);
  // the stages go on counting, the storekeeper has to wait
  await x.step(c.id, 'incubator', 20); await x.step(c.id, 'cap', 20);
  assert.match((await x.no(T.keep, `${B}/${c.id}/accept`, { qty: 20 })).error, /Rahbar tasdiqlagandan keyin/);
  assert.equal((await call(app, 'POST', `${B}/${c.id}/limit-approve`, T.pour, {})).status, 403);
  await x.no(b, `${B}/${c.id}/limit-reject`, {});
  await x.post(b, `${B}/${c.id}/limit-reject`, { note: 'qayta sanang' });
  assert.deepEqual(await q(b), []);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM alerts WHERE type = 'prod.limit' AND resolved_at IS NULL").get().n, 0);
  assert.match((await x.no(T.keep, `${B}/${c.id}/accept`, { qty: 20 })).error, /rad etgan/);
  const today = (await x.ok(call(app, 'GET', '/api/mobile/today', T.pour), 'today')).tasks.find((t) => t.key === `limit-${c.id}`);
  assert.match(today.sub, /qayta sanang/);
  // corrected inside the limit: free at once; outside again and approved: free too
  assert.equal((await x.post(T.pour, B, { batchId: c.id, units: 25 })).limit_state, null);
  assert.equal((await x.post(T.pour, B, { batchId: c.id, units: 20, force: true })).limit_state, 'wait');
  await x.post(b, `${B}/${c.id}/limit-approve`, {});
  await x.post(T.keep, `${B}/${c.id}/accept`, { qty: 20 });
  assert.equal(x.bal(S.finished, g).q, 20);
});

test('The old common range becomes each product\'s own limit, once', async () => {
  const { db, g } = await plant();
  const lim = () => db.prepare('SELECT unit_min_g a, unit_max_g b FROM products WHERE id = ?').get(g);
  migrateUnitLimits(db);
  assert.deepEqual(lim(), { a: null, b: null }, 'already done');
  db.prepare("DELETE FROM settings WHERE key = 'unit_limits'").run();
  db.prepare("INSERT INTO settings (key, value) VALUES ('pour_limit', ?)").run(JSON.stringify({ minus: 5, plus: 10 }));
  migrateUnitLimits(db);
  assert.deepEqual(lim(), { a: 395, b: 410 });
});

// Ishlab chiqarish → Sovuqxona → Tayyor, nothing poured (Bochkaga): 100 kg of milk at 4 000 makes 100 kg
async function barrel(on = true) {
  const x = await plant({ quyma: 0, jars: 0, on });
  const { app, db, b, S, u, post, ok } = x;
  grant(db, u.cap, 'prod.cold');
  await ok(call(app, 'PUT', `/api/erp/prod/stages/${S.cold}`, b, { keepers: [u.cap] }), 'cold');
  const milk = db.prepare("SELECT id FROM products WHERE name = 'Sut'").get().id;
  const w = (await post(b, '/api/erp/warehouses', { name: 'Xom sut', kind: 'raw_milk', keepers: [] })).id;
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('erp_milk_warehouse', ?)").run(String(w));
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: w }, lines: [{ productId: milk, qty: 1000, unitCost: 4000 }] });
  const bk = (await post(b, '/api/erp/products', { name: 'Bochkaga', kind: 'finished', unit: 'kg' })).id;
  const cook = await post(b, '/api/erp/prod/recipes', { name: 'Bochkaga 1%', kind: 'cook', productId: bk, lines: [{ productId: milk, qty: 100 }] });
  await ok(call(app, 'PUT', `/api/erp/prod/map/${bk}`, b, { stages: ['produce', 'cold', 'finished'].map((c) => ({ stageId: S[c], ...(c === 'produce' ? { recipeId: cook.id } : {}) })) }), 'map');
  const make = async (kg) => {
    const t = await post(b, '/api/erp/prod/tasks', { stageId: S.produce, recipeId: cook.id });
    return (await post(b, `/api/erp/prod/tasks/${t.id}/complete`, { outputQty: kg, lines: [{ productId: milk, qty: 100 }] })).task;
  };
  const cards = () => db.prepare("SELECT * FROM prod_batches WHERE status = 'open' ORDER BY id").all();
  return { ...x, bk, make, cards };
}

test('A finished product with no pouring gets its card from the technologist and goes through Sovuqxona to the storekeeper', async () => {
  const x = await barrel();
  const { app, db, b, S, T, B, bk } = x;
  await x.make(100); await x.make(80); // the second is dearer a kg
  const [c1, c2] = x.cards();
  assert.deepEqual([c1.kind, c2.kind, x.bal(S.produce, bk).q, x.bal(S.produce, bk).c], ['made', 'made', 180, 800000]);
  const list = await x.ok(call(app, 'GET', `${B}?stageId=${S.cold}`, T.cap), 'cold list');
  assert.deepEqual(list.map((p) => [p.product, p.current]), [['Bochkaga', 100], ['Bochkaga', 80]]);
  // the second card first: it takes its own goods at their own cost; 78 is what really was made
  await x.post(T.cap, `${B}/${c2.id}/step`, { stageId: S.cold, qty: 78, rest: 'done' });
  await x.post(T.keep, `${B}/${c2.id}/accept`, { qty: 78, counts: [{ stageId: S.produce, qty: 78 }] });
  assert.deepEqual([x.bal(S.finished, bk), x.bal(S.produce, bk), x.bal(S.cold, bk)], [{ q: 78, c: 400000 }, { q: 100, c: 400000 }, { q: 0, c: 0 }]);
  // the first: 4 kg lost, the company pays
  await x.post(T.keep, `${B}/${c1.id}/accept`, { qty: 96, rest: 'done', losses: [{ stageId: S.cold, charge: 'company' }], counts: [{ stageId: S.cold, qty: 96 }] });
  assert.deepEqual([x.bal(S.finished, bk), x.bal(S.produce, bk).q, x.pnl()], [{ q: 174, c: 784000 }, 0, 16000]);
  // corrected afterwards: 79, not 78 — the same cost over more kg; then back again
  for (const q of [79, 78]) {
    await x.post(T.keep, `${B}/${c2.id}/correct`, { qty: q, note: 'xato', counts: [{ stageId: S.produce, qty: q }, { stageId: S.cold, qty: q }] });
    assert.deepEqual([x.bal(S.finished, bk), x.bal(S.produce, bk)], [{ q: 96 + q, c: 784000 }, { q: 0, c: 0 }]);
  }
});

test('A made card: part now and the rest later, more than written, loss into the cost', async () => {
  const x = await barrel();
  const { S, T, B, bk } = x;
  await x.make(100);
  const [c] = x.cards();
  const r = await x.post(T.keep, `${B}/${c.id}/accept`, { qty: 40, rest: 'later' });
  assert.deepEqual([x.bal(S.finished, bk), x.bal(S.produce, bk).q], [{ q: 40, c: 160000 }, 60]);
  await x.post(T.keep, `${B}/${r.restId}/accept`, { qty: 59, counts: [{ stageId: S.cold, qty: 61 }, { stageId: S.produce, qty: 61 }], losses: [{ stageId: S.finished, charge: 'cost' }] });
  assert.deepEqual([x.bal(S.finished, bk), x.bal(S.produce, bk), x.bal(S.cold, bk), x.pnl()], [{ q: 99, c: 400000 }, { q: 0, c: 0 }, { q: 0, c: 0 }, 0]);
});

test('A made card goes with its task: not cancelled apart, cancelled with the task; old leftovers get a card once', async () => {
  const x = await barrel();
  const { app, db, b, S, B, bk } = x;
  const t = await x.make(100);
  const [c] = x.cards();
  assert.match((await x.no(b, `${B}/${c.id}/cancel`, { reason: 'x' })).error, /alohida bekor/);
  await x.post(b, `/api/erp/prod/tasks/${t.id}/cancel`, { reason: 'xato' });
  assert.deepEqual([x.cards().length, x.bal(S.produce, bk).q], [0, 0]);
  // made before such cards existed
  await x.make(90);
  db.prepare("DELETE FROM prod_batch_log WHERE batch_id IN (SELECT id FROM prod_batches WHERE status = 'open')").run();
  db.prepare("DELETE FROM prod_batch_steps WHERE batch_id IN (SELECT id FROM prod_batches WHERE status = 'open')").run();
  db.prepare("DELETE FROM prod_batches WHERE status = 'open'").run();
  db.prepare("DELETE FROM settings WHERE key = 'fix_made_cards_v1'").run();
  openMadeLeftovers(db); openMadeLeftovers(db);
  db.prepare("DELETE FROM settings WHERE key = 'fix_made_cards_v1'").run(); openMadeLeftovers(db); // a lot with a card gets no second one
  assert.deepEqual(x.cards().map((y) => [y.kind, JSON.parse(y.inputs)[0].qty]), [['made', 90]]);
  assert.equal((await x.ok(call(app, 'GET', `${B}?status=open`, b), 'list')).length, 1);
});

test('The old way (cards off): no card for the technologist\'s finished product', async () => {
  const x = await barrel(false);
  await x.make(100);
  assert.equal(x.cards().length, 0);
});

test('The till marks the quyma the technologist passes to the pourers (it warns before selling it); goods packed from the warehouse are not marked', async () => {
  const x = await plant();
  const { app, db, b, ok, q, g, S } = x;
  const cream = (await x.post(b, '/api/erp/products', { name: 'Toza qaymoq', kind: 'semi', unit: 'kg', forSale: true })).id;
  db.prepare('UPDATE products SET for_sale = 1 WHERE id = ?').run(q);
  // poured into jars sometimes too, but nobody cooks it: it comes from the warehouse
  db.prepare("INSERT INTO recipe_lines (recipe_id, product_id, qty) SELECT id, ?, 0.1 FROM recipes WHERE product_id = ? AND kind = 'pour'").run(cream, g);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM recipe_lines WHERE product_id = ?').get(cream).n, 1);
  await x.post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: S.produce }, lines: [{ productId: cream, qty: 5, unitCost: 10000 }] });
  for (const id of [q, cream, g]) await ok(putPrice(app, b, id, 'r', 20000), 'price');
  for (const url of ['', '?all=1']) {
    const list = await ok(call(app, 'GET', `/api/erp/sales/pos/products${url}`, b), 'list');
    const mark = (id) => { const p = list.find((y) => y.id === id); assert.ok(p, `offered ${id}`); return p.quyma; };
    assert.deepEqual([mark(q), mark(cream), mark(g)], [true, undefined, undefined]);
  }
  // only a warning: the sale itself goes through
  await ok(call(app, 'POST', '/api/erp/sales/pos/sale', b, { lines: [{ productId: q, qty: 4 }], payments: [{ method: 'cash', amount: 80000 }] }), 'sale');
  assert.equal(x.bal(S.produce, q).q, 36);
});

test('A correction before the acceptance is never a new job for the next stage; Oxirgi ishlarim and Partiya of a worker', async () => {
  const x = await plant();
  const { app, db, b, T, S, B, g } = x;
  await x.ok(call(app, 'PUT', '/api/erp/prod/unit-limits', b, { items: [{ productId: g, min: 390, max: 420 }] }), 'limit');
  const board = async (h) => x.ok(call(app, 'GET', '/api/erp/prod/board', h), 'board');
  const waits = async (h, c) => (await board(h)).stages.find((s) => s.id === S[c]).waiting.length;
  const jobs = async (h) => (await x.ok(call(app, 'GET', '/api/mobile/today', h), 'today')).tasks.filter((t) => t.batchId).length;
  const cards = async () => (await x.ok(call(app, 'GET', `${B}?status=all`, b), 'all')).map((c) => [c.label, c.steps.map((s) => s.qty)]);
  // 50 poured, 50 at Issiqxona, 51 capped; then the pourer puts 51: the same card, no work for anyone
  const p = await x.pour(50, 20);
  await x.step(p.id, 'incubator', 50); await x.step(p.id, 'cap', 51);
  const e = await x.post(T.pour, B, { batchId: p.id, units: 51, force: true });
  assert.deepEqual(e.inputs.map((l) => [l.productId, l.qty]), [[x.q, 20], [x.jar, 51]], 'the kg stays');
  assert.deepEqual([await waits(T.inc, 'incubator'), await waits(T.cap, 'cap'), await jobs(T.inc), await jobs(T.cap)], [0, 0, 0, 0]);
  await x.step(p.id, 'incubator', 51);
  assert.deepEqual(await cards(), [['P-1', [51, 51, 51]]]);
  // corrected while the next one had the old count on the screen: what they saw counts, nothing is left over
  const p2 = await x.pour(40, 16);
  await x.post(T.pour, B, { batchId: p2.id, units: 41, force: true });
  await x.step(p2.id, 'incubator', 40, { seen: 40 });
  assert.ok((await x.no(T.cap, `${B}/${p2.id}/step`, { stageId: S.cap, qty: 39, seen: 40 })).details.askRest, 'really fewer is still asked');
  await x.step(p2.id, 'cap', 40, { seen: 40 });
  assert.deepEqual((await cards())[0], ['P-2', [41, 40, 40]]);
  assert.deepEqual([await jobs(T.inc), await jobs(T.cap)], [0, 0]);
  // the pourer's own list: kg and the allowed count; the board keeps today's finished work
  const mine = async (h) => x.ok(call(app, 'GET', '/api/erp/prod/journal/mine?all=1', h), 'mine');
  let m = await mine(T.pour);
  assert.deepEqual(m.open.map((c) => [c.label, c.qty, c.kg, c.range.min, c.range.max]).sort(), [['P-1', 51, 20, 48, 51], ['P-2', 41, 16, 39, 41]]);
  assert.deepEqual([m.done.length, m.tasks.length, m.accepted], [0, 0, null]);
  assert.deepEqual((await board(T.pour)).batches.today.map((c) => [c.label, c.qty, c.kg, c.done]).sort(), [['P-1', 51, 20, false], ['P-2', 41, 16, false]]);
  assert.equal((await board(T.cap)).batches.today.every((c) => c.stage_id === S.cap && c.kg === undefined), true);
  await x.post(T.keep, `${B}/${p.id}/accept`, { qty: 51 });
  await x.no(T.pour, B, { batchId: p.id, units: 50, force: true });
  m = await mine(T.pour);
  assert.deepEqual([m.open.map((c) => c.label), m.done.map((c) => [c.label, c.kg]), m.tasks.length], [['P-2'], [['P-1', 20]], 0], 'no TQ papers');
  grant(db, x.u.keep, 'prod.history_own');
  assert.equal((await mine(T.keep)).accepted.items.length, 1);
});

test('"Kim bilan qildingiz": neither an agent nor another login of the same agent', async () => {
  const { app, db, b, ok } = await plant();
  const add = (l, name, code) => Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)').run(l, name, 'x', roleIdByCode(db, code)).lastInsertRowid);
  const ag = add('ag', 'Barkamol', 'agent'); const same = add('col', 'barkamol ', 'collector'); const other = add('oth', 'Zargul', 'pourer');
  const by = Object.fromEntries((await ok(call(app, 'GET', '/api/erp/meta', b), 'meta')).staff.map((u) => [u.id, [u.is_staff, u.worker]]));
  assert.deepEqual([by[ag], by[same], by[other]], [[0, undefined], [1, 0], [1, undefined]]);
});

test('Multi quyish: one kg shared out by the weights inside the limits, a card a product; the open partiya never goes below zero', async () => {
  const x = await plant({ quyma: 60 });
  const { app, db, b, T, S, B, g, q, jar, u } = x;
  const P = async (d) => (await x.post(b, '/api/erp/products', d)).id;
  const cook = db.prepare("SELECT id FROM recipes WHERE name = 'Qatiq'").get().id;
  const wage = db.prepare("SELECT id FROM wage_types WHERE name = 'Quyish'").get().id;
  const tex = (id) => x.ok(call(app, 'PUT', `/api/erp/prod/map/${id}`, b, { packId: jar, stages: ['produce', 'pour', 'finished'].map((c) => ({ stageId: S[c], ...(c === 'produce' ? { recipeId: cook } : c === 'pour' ? { wageTypeId: wage } : {}) })) }), 'map');
  const big = await P({ name: 'Qatiq 1000 g', kind: 'finished', unit: 'dona', netto_g: 1000 }); await tex(big);
  const cup = await P({ name: 'Kosa', kind: 'finished', unit: 'dona', netto_g: 330 }); await tex(cup);
  db.prepare("UPDATE products SET batch_from = 'stock' WHERE id = ?").run(cup);
  await x.ok(call(app, 'PUT', '/api/erp/prod/unit-limits', b, { items: [{ productId: g, min: 390, max: 420 }, { productId: big, min: 990, max: 1020 }] }), 'limits');
  const M = '/api/erp/prod/multi';
  const jarLine = (pid) => db.prepare('SELECT l.id FROM recipe_lines l JOIN product_stages ps ON ps.recipe_id = l.recipe_id WHERE ps.product_id = ? AND ps.stage_id = ? AND l.product_id = ?').get(pid, S.pour, jar)?.id ?? -1;
  const it = (pid, units, washed) => ({ productId: pid, units, lines: washed ? [{ lineId: jarLine(pid), productId: jar, washed }] : [] });
  const fillOf = (c) => c.inputs.find((l) => l.productId === q).qty;
  // refused: one product, more than the open partiya holds, no kg, somebody else
  await x.no(T.pour, M, { stageId: S.pour, qty: 10, items: [it(big, 10)] });
  assert.match((await x.no(T.pour, M, { stageId: S.pour, qty: 61, items: [it(big, 20), it(g, 100)] })).error, /Ochiq partiyada yetarli mahsulot yo'q/);
  await x.no(T.pour, M, { stageId: S.pour, items: [it(big, 20), it(g, 100)] });
  assert.equal((await call(app, 'POST', M, T.cap, { stageId: S.pour, qty: 40, items: [it(big, 20), it(g, 50)] })).status, 403);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM prod_tasks').get().n, 0);
  // 20 x 1000 + 50 x 400 = 40 kg by the standard; 40,6 is shared in proportion; sent twice, made once
  const body = { uuid: 'multi-1', stageId: S.pour, qty: 40.6, items: [it(big, 20, 5), it(g, 50)] };
  const m = await x.post(T.pour, M, body);
  assert.equal((await x.post(T.pour, M, body)).items.length, 2);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM prod_tasks').get().n, 2);
  assert.deepEqual([m.qty, m.paid, m.held, m.fill.free], [40.6, true, true, 60]);
  assert.deepEqual(m.items.map((t) => t.plan.find((l) => l.productId === q).qty), [20.3, 20.3]);
  // finished with other numbers: one card a product, the workers and the washed jars on each
  assert.equal((await call(app, 'POST', `${M}/${m.id}/complete`, T.cap, {})).status, 403);
  await x.no(T.pour, `${M}/${m.id}/complete`, { qty: 61, items: [] });
  const done = { qty: 41, workers: [u.pour, u.cap], items: [{ productId: big, units: 20, washed: 7 }, { productId: g, units: 50, washed: 0 }] };
  const r = await x.post(T.pour, `${M}/${m.id}/complete`, done);
  assert.deepEqual(r.batches.map((c) => c.label), ['P-1', 'P-2']);
  assert.equal(Math.round(r.batches.reduce((a, c) => a + fillOf(c), 0) * 1000), 41000);
  assert.ok(fillOf(r.batches[0]) <= 20.4 && fillOf(r.batches[1]) <= 21, 'each inside its own limit');
  assert.deepEqual(r.batches.map((c) => [c.limit_state, c.steps[0].workers.length, c.inputs.find((l) => l.productId === jar).washed ?? 0]), [[null, 2, 7], [null, 2, 0]]);
  assert.equal((await x.post(T.pour, `${M}/${m.id}/complete`, done)).batches.length, 2);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM prod_batches').get().n, 2);
  // an ordinary acceptance: goods and piece wages of each product
  await x.post(T.keep, `${B}/${r.batches[0].id}/accept`, { qty: 20 });
  assert.equal(x.bal(S.finished, big).q, 20);
  assert.equal(x.owed(u.pour), -1700);
  // out of the limits: every product has its own approval; the "Ombordan" one may stand with an open one
  const m2 = await x.post(T.pour, M, { stageId: S.pour, qty: 19, items: [it(big, 10), it(cup, 20)] });
  const r2 = await x.post(T.pour, `${M}/${m2.id}/complete`, { qty: 19, items: [] });
  assert.equal(r2.batches[0].limit_state, 'wait');
  assert.equal(await x.ok(call(app, 'GET', `${B}/free/${q}`, T.pour), 'free').then((f) => f.free), 0);
  // nothing left: neither one product nor a correction with more kg; dropping a multi drops all of it
  assert.match((await x.no(T.pour, '/api/erp/prod/tasks', { stageId: S.pour, productId: g, units: 1 })).error, /Ochiq partiyada/);
  await x.no(T.pour, B, { batchId: r.batches[1].id, units: 50, lines: [{ lineId: r.batches[1].inputs.find((l) => l.productId === q).lineId, qty: 30 }], force: true });
  await x.post(T.pour, B, { batchId: r.batches[1].id, units: 51, force: true });
  db.prepare("UPDATE products SET batch_from = 'stock' WHERE id = ?").run(big);
  const m3 = await x.post(T.pour, M, { stageId: S.pour, qty: 13, items: [it(big, 10), it(cup, 10)] });
  await x.post(T.pour, `${M}/${m3.id}/cancel`, { reason: 'Xato' });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM prod_tasks WHERE status = 'open'").get().n, 0);
});

test('Multi quyish: the shares add up to the gram and stay inside the limits whenever the total allows it', async () => {
  const { shareFill } = await import('../src/erp/fillshare.js');
  const { readFileSync } = await import('node:fs');
  assert.equal(readFileSync(new URL('../src/erp/fillshare.js', import.meta.url), 'utf8'), readFileSync(new URL('../../mobile/src/fillshare.js', import.meta.url), 'utf8'));
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 4000; i++) {
    const rows = Array.from({ length: 2 + Math.floor(rnd() * 3) }, () => { const g = 200 + Math.floor(rnd() * 9) * 100; return { n: 1 + Math.floor(rnd() * 200), g, lo: rnd() < 0.15 ? null : g - 10, hi: rnd() < 0.15 ? null : g + 20 }; });
    const all = rows.every((x) => x.lo != null && x.hi != null);
    const lo = rows.reduce((a, x) => a + x.n * (x.lo ?? x.g), 0); const hi = rows.reduce((a, x) => a + x.n * (x.hi ?? x.g), 0);
    const kg = Math.round(lo * 0.9 + rnd() * (hi * 1.1 - lo * 0.9)) / 1000;
    const out = shareFill(rows, kg);
    assert.equal(Math.round(out.reduce((a, x) => a + x, 0) * 1000), Math.round(kg * 1000));
    assert.ok(out.every((x) => x > 0));
    if (all && kg * 1000 >= lo && kg * 1000 <= hi) out.forEach((x, k) => assert.ok(x * 1000 >= rows[k].n * rows[k].lo - 0.01 && x * 1000 <= rows[k].n * rows[k].hi + 0.01));
  }
});

test('Sababli: the missing units are written off, moved to Muddati o\'tgan or given to Oxliq from that stage; each stage is paid for its own count; corrected cleanly', async () => {
  for (const common of [false, true]) {
    const x = await plant({ quyma: 200 });
    const { app, db, b, S, T, B, g, u } = x;
    if (common) await x.ok(call(app, 'PUT', '/api/erp/common', b, { viewers: [] }), 'common');
    const ret = db.prepare("SELECT id FROM warehouses WHERE stage_code = 'returns'").get().id;
    const all = (pid) => db.prepare('SELECT ROUND(COALESCE(SUM(qty), 0), 3) q, ROUND(COALESCE(SUM(cost), 0), 2) c FROM stock_moves WHERE product_id = ?').get(pid);
    const ox = () => db.prepare("SELECT id FROM products WHERE name = 'Oxliq'").get()?.id ?? 0;
    for (const action of ['writeoff', 'expired', 'oxliq']) {
      const s0 = { pnl: x.pnl(), pour: x.owed(u.pour), cap: x.owed(u.cap), fin: x.bal(S.finished, g), ret: x.bal(ret, g), jar: all(x.jar), ox: all(ox()), value: x.value() };
      const d = (a, k) => Math.round((a - k) * 100) / 100;
      const p = await x.pour(60, 24); // 4 970 each at Quyish
      await x.step(p.id, 'incubator', 60); await x.step(p.id, 'cap', 59, { rest: 'done' });
      const r = await x.post(T.keep, `${B}/${p.id}/accept`, { qty: 59, losses: [{ stageId: S.cap, action }] });
      assert.deepEqual(r.result.counts.find((c) => c.stageId === S.cap).lost, { qty: 1, action });
      assert.deepEqual([d(x.owed(u.pour), s0.pour), d(x.owed(u.cap), s0.cap)], [-60 * 170, -59 * 50], 'paid for the own count');
      assert.deepEqual([x.bal(S.finished, g).q - s0.fin.q, d(x.bal(S.finished, g).c, s0.fin.c)], [59, 59 * 5020]);
      assert.equal(d(x.pnl(), s0.pnl), action === 'writeoff' ? 4970 : 0);
      assert.deepEqual([x.bal(ret, g).q - s0.ret.q, d(x.bal(ret, g).c, s0.ret.c)], action === 'expired' ? [1, 4970] : [0, 0]);
      assert.deepEqual([d(all(ox()).q, s0.ox.q), d(all(ox()).c, s0.ox.c)], action === 'oxliq' ? [0.4, 4170] : [0, 0]);
      assert.equal(all(x.jar).q - s0.jar.q, action === 'oxliq' ? -59 : -60, 'Oxliq gives the jar back washed');
      x.empty();
      const doc = db.prepare('SELECT * FROM docs WHERE id = ?').get(r.result.docs[0]);
      assert.equal(doc.note, `${p.label}: Qopqoq yopish`);
      const seen = action === 'oxliq' ? (await x.ok(call(app, 'GET', `/api/erp/oxliq/${doc.id}`, b), 'ox')).warehouse : (await x.ok(call(app, 'GET', `/api/erp/docs/${doc.id}`, b), 'doc')).from_name;
      assert.equal(seen, 'Qopqoq yopish');
      // corrected afterwards: nothing was lost, the capper had mistyped
      await x.post(T.keep, `${B}/${p.id}/correct`, { qty: 60, note: 'topildi', counts: [{ stageId: S.cap, qty: 60 }] });
      assert.deepEqual([d(x.pnl(), s0.pnl), d(x.owed(u.cap), s0.cap), x.bal(S.finished, g).q - s0.fin.q, x.bal(ret, g).q - s0.ret.q, d(all(ox()).q, s0.ox.q), all(x.jar).q - s0.jar.q], [0, -3000, 60, 0, 0, -60], `${action} ${common}`);
      x.empty();
      assert.equal(d(x.value(), s0.value), 60 * 170 + 60 * 50);
    }
  }
});

test('Sababli: the pour itself corrected (60 → 59): the cost and the wage are shared over 59; no Oxliq without a weight; used Oxliq stops a correction', async () => {
  const x = await plant({ quyma: 200 });
  const { app, db, b, S, T, B, g, u } = x;
  const p = await x.pour(60, 24);
  await x.step(p.id, 'incubator', 59, { rest: 'done' }); await x.step(p.id, 'cap', 59);
  await x.post(T.keep, `${B}/${p.id}/accept`, { qty: 59, counts: [{ stageId: S.pour, qty: 59 }] });
  assert.equal(x.owed(u.pour), -59 * 170);
  // the whole quyma, the jars of 59, the wages of 59
  assert.equal(x.bal(S.finished, g).q, 59);
  assert.equal(x.bal(S.finished, g).c, 240000 + 59 * 800 + 59 * 170 + 59 * 50);
  const c = await x.pour(60, 24);
  await x.step(c.id, 'incubator', 60); await x.step(c.id, 'cap', 60);
  const last = { qty: 58, losses: [{ stageId: S.finished, action: 'oxliq' }] };
  db.prepare('UPDATE products SET netto_g = NULL WHERE id = ?').run(g);
  assert.match((await x.ok(call(app, 'GET', `${B}/${c.id}`, T.keep), 'card')).oxliq_why, /netto/);
  assert.match((await x.no(T.keep, `${B}/${c.id}/accept`, last)).error, /Oxliqqa berib bo'lmaydi/);
  assert.equal(db.prepare('SELECT status FROM prod_batches WHERE id = ?').get(c.id).status, 'open');
  db.prepare('UPDATE products SET netto_g = 400 WHERE id = ?').run(g);
  await x.no(T.keep, `${B}/${c.id}/accept`, { qty: 58, rest: 'done', losses: [{ stageId: S.finished, action: 'x' }] });
  await x.post(T.keep, `${B}/${c.id}/accept`, last);
  const ox = db.prepare("SELECT id FROM products WHERE name = 'Oxliq'").get().id;
  const wh = db.prepare('SELECT warehouse_id w FROM stock_moves WHERE product_id = ?').get(ox).w;
  await x.post(b, '/api/erp/docs', { type: 'writeoff', from: { warehouseId: wh }, reasonId: db.prepare("SELECT id FROM stock_reasons WHERE section = 'warehouse' AND charge = 'company' LIMIT 1").get().id, lines: [{ productId: ox, qty: 0.5 }] });
  assert.match((await x.no(T.keep, `${B}/${c.id}/correct`, { qty: 60, note: 'x' })).error, /allaqachon ishlatilgan/);
});
