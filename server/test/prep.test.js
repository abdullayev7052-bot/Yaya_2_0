import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';
import { ensurePrepStage } from '../src/erp/schema.js';

// The stage "Tayyorlash" and the Tex karta setting "Partiya: Ochiq / Ombordan" (2026-12-25),
// on one common stock with the Partiya cards on (as the real system runs).
async function world() {
  const { app, db } = setup();
  const add = (l, code, perms) => {
    const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)').run(l, l, bcrypt.hashSync('pass1234', 4), roleIdByCode(db, code)).lastInsertRowid);
    if (perms) db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify(perms), id);
    ensureDeviceSlots(db, id); return id;
  };
  const u = { tech: add('tech', 'technologist'), pack: add('pack', 'packer'), cook: add('cook', 'pourer', []), other: add('other', 'pourer', []) };
  const b = await boss(app);
  const T = {}; for (const k of Object.keys(u)) T[k] = await login(app, k, 'pass1234');
  const ok = async (p, what = '') => { const r = await p; assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`); return r.body; };
  const post = (h, url, body) => ok(call(app, 'POST', url, h, body), url);
  const get = (h, url) => ok(call(app, 'GET', url, h), url);
  const W = {
    raw: (await post(b, '/api/erp/warehouses', { name: 'Xomashyo ombori', kind: 'raw', keepers: [u.tech] })).id,
    milk: (await post(b, '/api/erp/warehouses', { name: 'Sut ombori', kind: 'raw_milk', keepers: [u.tech] })).id,
  };
  await ok(call(app, 'PUT', '/api/erp/settings/milk-warehouse', b, { warehouseId: W.milk }));
  const S = Object.fromEntries((await get(b, '/api/erp/prod/stages')).map((x) => [x.code, x.id]));
  for (const [c, k] of [['produce', u.tech], ['pack', u.pack], ['prep', u.cook]]) await ok(call(app, 'PUT', `/api/erp/prod/stages/${S[c]}`, b, { keepers: [k] }), c);
  const P = async (name, kind, unit = 'kg', x = {}) => (await post(b, '/api/erp/products', { name, kind, unit, ...x })).id;
  const p = { milk: await P('Sut', 'main_raw'), salt: await P('Tuz', 'raw'), qaymoq: await P('Toza qaymoq', 'semi'), boch: await P('Bochkaga', 'finished'),
    suzma: await P('Suzma KG', 'semi', 'kg', { forSale: true }), sar: await P('Saryoq KG', 'semi', 'kg', { forSale: true }), dol: await P("Do'lta KG", 'semi'), jar: await P('Idish', 'pack', 'dona'),
    s400: await P('Suzma 400 gr', 'finished', 'dona', { netto_g: 400 }), sar200: await P('Saryoq 200 gr', 'finished', 'dona', { netto_g: 200 }) };
  db.prepare("INSERT INTO settings (key, value) VALUES ('erp_milk_product', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(p.milk));
  const open = (to, lines) => post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: to }, lines: lines.map(([productId, qty, unitCost]) => ({ productId, qty, unitCost })) });
  await open(W.raw, [[p.salt, 10, 2000], [p.qaymoq, 200, 40000], [p.jar, 500, 800]]);
  await open(W.milk, [[p.milk, 1000, 5000]]); await open(S.finished, [[p.boch, 300, 9000]]);
  const R = (body) => call(app, 'POST', '/api/erp/prod/recipes', b, body);
  const suzR = (await ok(R({ name: 'Suzma', kind: 'cook', stageId: S.prep, productId: p.suzma, outMin: 30, outMax: 50, lines: [{ productId: p.boch, qty: 100 }, { productId: p.salt, qty: 1 }] }), 'no asosiy xomashyo needed')).id;
  const sarR = (await ok(R({ name: "Saryoq+Do'lta", kind: 'split', stageId: S.prep, lines: [{ productId: p.qaymoq, qty: 100 }],
    outputs: [{ productId: p.sar, costMode: 'fixed', costValue: 82000, outMin: 20, outMax: 60 }, { productId: p.dol, costMode: 'rest', outMin: 20, outMax: 60 }] }), 'split')).id;
  const map = (pid, stages, x = {}) => ok(call(app, 'PUT', `/api/erp/prod/map/${pid}`, b, { packId: p.jar, stages, ...x }), 'map');
  await map(p.s400, [{ stageId: S.prep, recipeId: suzR }, { stageId: S.pack }, { stageId: S.cap }, { stageId: S.finished }]);
  await map(p.sar200, [{ stageId: S.prep }, { stageId: S.pack, fillId: p.sar }, { stageId: S.finished }]);
  await ok(call(app, 'PUT', '/api/erp/prod/batches/mode', b, { on: true }), 'mode');
  await ok(call(app, 'PUT', '/api/erp/common', b, { viewers: [] }), 'common');
  const at = (pid, wh) => db.prepare('SELECT ROUND(COALESCE(SUM(qty), 0), 3) q, ROUND(COALESCE(SUM(cost), 0), 2) c FROM stock_moves WHERE product_id = ? AND warehouse_id = ?').get(pid, wh);
  const start = (recipeId, x = {}, h = T.cook) => call(app, 'POST', '/api/erp/prod/tasks', h, { recipeId, ...x });
  const finish = (id, x, h = T.cook) => call(app, 'POST', `/api/erp/prod/tasks/${id}/complete`, h, x);
  const board = async (h, code) => (await get(h, '/api/erp/prod/board')).stages.find((s) => s.code === code);
  return { app, db, u, b, T, S, W, p, ok, post, get, R, map, at, start, finish, board, suzR, sarR };
}

test('Tayyorlash: anyone responsible works without a shift or a permission; any material may go, change or be added; the quyma enters the stock at its real cost', async () => {
  const x = await world();
  const { app, db, T, S, p, ok, get, at, start, finish, board, suzR } = x;
  assert.deepEqual([(await get(T.cook, '/api/erp/prod/prep/mine')).mine, (await get(T.other, '/api/erp/prod/prep/mine')).mine], [true, false]);
  assert.equal((await start(suzR, {}, T.other)).status, 403);
  assert.deepEqual((await board(T.cook, 'prep')).waiting.map((w) => [w.recipe, w.kind]).sort(), [["Saryoq+Do'lta", 'split'], ['Suzma', 'cook']]);
  const line = Object.fromEntries((await get(T.cook, `/api/erp/prod/recipes/${suzR}`)).lines.map((l) => [l.product_id, l.id]));
  // the first line of the recipe is dropped, the salt changed, cream added by search
  const t0 = await ok(start(suzR, { lines: [{ lineId: line[p.boch], productId: p.boch, qty: 0 }, { lineId: line[p.salt], productId: p.salt, qty: 2 }], extra: [{ productId: p.qaymoq, qty: 5 }] }));
  assert.deepEqual([t0.shift_id, t0.plan.map((l) => l.qty)], [null, [0, 2, 5]]);
  assert.equal(at(p.salt, x.db.prepare("SELECT value FROM settings WHERE key = 'erp_common_store'").get().value).q, 10, 'starting takes nothing');
  await ok(call(app, 'POST', `/api/erp/prod/tasks/${t0.id}/cancel`, T.cook, { reason: 'xato' }));
  const t = await ok(start(suzR));
  assert.equal((await finish(t.id, { lines: [], outputQty: 40 })).status, 400);
  const d = await ok(finish(t.id, { lines: [{ productId: p.boch, qty: 100 }, { productId: p.salt, qty: 1 }], outputQty: 40 }));
  assert.equal(d.task.status, 'done');
  assert.deepEqual(at(p.suzma, S.produce), { q: 40, c: 902000 });
  assert.deepEqual([at(p.boch, S.finished).q, at(p.suzma, S.prep).q, at(p.boch, S.prep).q], [200, 0, 0]);
  assert.equal(db.prepare('SELECT provisional FROM lots WHERE product_id = ?').get(p.suzma).provisional, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM prod_shifts').get().n, 0, 'no shift opened');
  // out of the range → the leader; cancelling gives the goods back
  const t2 = await ok(start(suzR));
  assert.equal((await ok(finish(t2.id, { outputQty: 70 }))).needApproval, true);
  await ok(call(app, 'POST', `/api/erp/prod/tasks/${t2.id}/approve`, x.b, {}));
  assert.equal(at(p.suzma, S.produce).q, 110);
  await ok(call(app, 'POST', `/api/erp/prod/tasks/${t2.id}/cancel`, x.b, { reason: 'xato' }));
  assert.deepEqual([at(p.suzma, S.produce).q, at(p.boch, S.finished).q], [40, 200]);
});

test('Tayyorlash, Ajratish: several outputs, the fixed cost and the rest, from the stock', async () => {
  const { S, p, ok, at, start, finish, sarR, R } = await world();
  const t = await ok(start(sarR));
  await ok(finish(t.id, { outputs: [{ productId: p.sar, qty: 45 }, { productId: p.dol, qty: 50 }] }));
  assert.deepEqual([at(p.sar, S.produce), at(p.dol, S.produce), at(p.qaymoq, S.produce).q], [{ q: 45, c: 3690000 }, { q: 50, c: 310000 }, 100]);
  assert.equal((await R({ name: 'x', kind: 'separation', stageId: S.prep, outputs: [] })).status, 400);
  // Ishlab chiqarish still wants its asosiy xomashyo
  assert.equal((await R({ name: 'y', kind: 'cook', stageId: S.produce, productId: p.dol, lines: [{ productId: p.salt, qty: 1 }] })).status, 400);
});

test('Partiya: Ochiq shows by itself, Ombordan only behind "+ Qo\'shish"; its card goes on to the next stages; the till warns only for an Ochiq one', async () => {
  const x = await world();
  const { app, b, T, S, p, ok, get, map, start, finish, board, suzR, sarR, at } = x;
  await ok(finish((await ok(start(suzR))).id, { outputQty: 40 }));
  await ok(finish((await ok(start(sarR))).id, { outputs: [{ productId: p.sar, qty: 45 }, { productId: p.dol, qty: 50 }] }));
  const row = async (pid) => (await board(T.pack, 'pack')).waiting.find((w) => w.product_id === pid);
  const jobs = async () => (await get(T.pack, '/api/mobile/today')).tasks.filter((t) => t.stageId === S.pack).map((t) => t.title).sort();
  const warned = async (pid) => !!(await get(b, '/api/erp/sales/pos/products?any=1')).find((y) => y.id === pid)?.quyma;
  assert.deepEqual((({ stock, waiting }) => [stock, waiting.qty])(await row(p.s400)), [false, 40]);
  assert.deepEqual((({ stock, waiting }) => [stock, waiting.qty])(await row(p.sar200)), [false, 45]);
  assert.deepEqual(await jobs(), ['Saryoq KG: 45 kg', 'Suzma KG: 40 kg']);
  const tex = await get(b, `/api/erp/prod/tex/${p.s400}`);
  assert.equal(tex.product.batch_from, 'open');
  const stages = tex.stages.filter((s) => s.on).map((s) => ({ stageId: s.id, recipeId: s.recipe_id }));
  assert.equal((await call(app, 'PUT', `/api/erp/prod/map/${p.s400}`, b, { stages, batchFrom: 'x' })).status, 400);
  await map(p.s400, stages, { batchFrom: 'stock' });
  await map(p.s400, stages); // not named: it stays
  assert.deepEqual((({ stock, waiting }) => [stock, waiting.qty])(await row(p.s400)), [true, 40], 'still offered, with the kg in stock');
  assert.deepEqual(await jobs(), ['Saryoq KG: 45 kg']);
  // written from the stock: a card, waiting at the next stage as always
  const t = await ok(call(app, 'POST', '/api/erp/prod/tasks', T.pack, { stageId: S.pack, productId: p.s400, units: 100 }));
  const c = await ok(finish(t.id, { outputQty: 100 }, T.pack));
  assert.ok(c.batch.label);
  assert.deepEqual((await get(b, '/api/erp/prod/board?all=1')).stages.find((s) => s.code === 'cap').waiting.map((w) => [w.product_id, w.qty, w.ready]), [[p.s400, 100, true]]);
  assert.equal(at(p.suzma, S.produce).q, 40, 'written off at the acceptance');
  assert.equal(await (async () => (await row(p.s400)).waiting.qty)(), 0);
  // the till
  const { putPrice } = await import('./helpers.js');
  for (const pid of [p.suzma, p.sar]) await ok(putPrice(app, b, pid, 'r', 50000));
  assert.deepEqual([await warned(p.suzma), await warned(p.sar)], [false, true]);
  await map(p.s400, stages, { batchFrom: 'open' });
  assert.equal(await warned(p.suzma), true);
});

test("Milk used at Tayyorlash is a row of the technologist's shift close, not their loss; counted once", async () => {
  const x = await world();
  const { app, db, b, T, S, p, ok, get, post, R, start, finish } = x;
  const doc = (n, qty) => { // a collector's accepted shift with its milk already in the stock
    const e = db.prepare("SELECT id FROM users WHERE login = 'other'").get().id;
    const sid = Number(db.prepare("INSERT INTO shifts (client_uuid, number, employee_id, status, accepted_at, opened_at) VALUES (?, ?, ?, 'accepted', datetime('now'), datetime('now'))").run(`c${n}`, 900 + n, e).lastInsertRowid);
    const did = Number(db.prepare("INSERT INTO docs (uuid, type, number, status, doc_date, created_by) VALUES (?, 'milk_in', ?, 'posted', datetime('now'), 'test')").run(`shift-c${n}`, 900 + n).lastInsertRowid);
    db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, unit_cost, sort) VALUES (?, ?, ?, 5000, 0)').run(did, p.milk, qty);
    return sid;
  };
  const milky = (await ok(R({ name: 'Sutli', kind: 'cook', stageId: S.prep, productId: p.dol, lines: [{ productId: p.milk, qty: 30 }] }))).id;
  const cook = (await ok(R({ name: 'Qatiq', kind: 'cook', stageId: S.produce, productId: p.suzma, lines: [{ productId: p.milk, qty: 100 }] }))).id;
  const run = async (n, qty, prep) => {
    if (prep) await ok(finish((await ok(start(milky, { lines: [], extra: [] }))).id, { lines: [{ productId: p.milk, qty: prep }], outputQty: prep }));
    const t = await ok(start(cook, {}, T.tech));
    await ok(finish(t.id, { outputQty: 95 }, T.tech));
    const s = (await get(T.tech, '/api/erp/prod/shift')).shift;
    return (await ok(call(app, 'PUT', `/api/erp/prod/shifts/${s.id}/milk`, T.tech, { shiftIds: [doc(n, qty)] }))).shift;
  };
  let s = await run(1, 130, 30);
  assert.deepEqual([s.summary.prep_milk, s.summary.total, s.summary.loss_qty], [30, 130, 0]);
  s = (await post(T.tech, `/api/erp/prod/shifts/${s.id}/close`, { losses: [] })).shift;
  assert.deepEqual([s.status, s.close_data.prep_milk, s.summary.prep_milk], ['closed', 30, 30]);
  // the next shift does not see it again; more milk than was received never blocks the close
  s = await run(2, 100, 0);
  assert.deepEqual([s.summary.prep_milk, s.summary.loss_qty], [0, 0]);
  await post(T.tech, `/api/erp/prod/shifts/${s.id}/close`, { losses: [] });
  s = await run(3, 110, 30);
  assert.deepEqual([s.summary.prep_milk, s.summary.loss_qty], [10, 0]);
  await post(T.tech, `/api/erp/prod/shifts/${s.id}/close`, { losses: [] });
});

test('A system with its stages already made gets Tayyorlash once, right after Ishlab chiqarish', () => {
  const { db } = setup();
  db.prepare("DELETE FROM warehouses WHERE stage_code = 'prep'").run();
  ensurePrepStage(db); ensurePrepStage(db);
  assert.deepEqual(db.prepare('SELECT stage_code c FROM warehouses WHERE is_stage = 1 ORDER BY sort, id LIMIT 3').all().map((r) => r.c), ['produce', 'prep', 'pour']);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM warehouses WHERE stage_code = 'prep'").get().n, 1);
});

test("Tex karta: an Ajratish recipe is chosen by the product it makes, and that product is the quyma", async () => {
  const x = await world();
  const { app, db, b, S, p, ok, get, post, map, start, finish, board, sarR, suzR, T } = x;
  const prep = async (pid) => (await get(b, `/api/erp/prod/tex/${pid}`)).stages.find((s) => s.code === 'prep');
  assert.deepEqual((await prep(p.sar200)).recipes.map((r) => [r.id, r.product, r.split]), [[sarR, 'Saryoq KG', 1], [sarR, "Do'lta KG", 1], [suzR, 'Suzma KG', 0]]);
  const dol = (await post(b, '/api/erp/products', { name: "Do'lta", kind: 'finished', unit: 'dona', netto_g: 200 })).id;
  const put = (pid, stages) => call(app, 'PUT', `/api/erp/prod/map/${pid}`, b, { packId: p.jar, stages });
  // which product: must be said, and be one of the recipe's
  for (const fillId of [undefined, null, p.suzma]) {
    const r = await put(dol, [{ stageId: S.prep, recipeId: sarR, fillId }, { stageId: S.pack }, { stageId: S.finished }]);
    assert.equal(r.status, 400); assert.match(r.body.error, /qaysi mahsulot/);
  }
  // "Nima quyiladi" left empty: each product is packed from its own quyma
  await map(p.sar200, [{ stageId: S.prep, recipeId: sarR, fillId: p.sar }, { stageId: S.pack, fillId: null }, { stageId: S.finished }]);
  await map(dol, [{ stageId: S.prep, recipeId: sarR, fillId: p.dol }, { stageId: S.pack, fillId: null }, { stageId: S.finished }]);
  const quyma = (pid) => db.prepare("SELECT l.product_id id, l.qty FROM recipe_lines l JOIN recipes r ON r.id = l.recipe_id WHERE r.product_id = ? AND r.kind = 'pack' ORDER BY l.sort LIMIT 1").get(pid);
  assert.deepEqual([quyma(p.sar200), quyma(dol)], [{ id: p.sar, qty: 0.2 }, { id: p.dol, qty: 0.2 }]);
  assert.deepEqual([(await prep(dol)).recipe_id, (await prep(dol)).fill_id], [sarR, p.dol]);
  // a save without the choice keeps it; another kind of recipe drops it
  await map(dol, [S.prep, S.pack, S.finished]);
  assert.equal((await prep(dol)).fill_id, p.dol);
  await map(dol, [{ stageId: S.prep, recipeId: suzR }, { stageId: S.pack }, { stageId: S.finished }]);
  assert.deepEqual([(await prep(dol)).fill_id, quyma(dol).id], [null, p.suzma]);
  await map(dol, [{ stageId: S.prep, recipeId: sarR, fillId: p.dol }, { stageId: S.pack }, { stageId: S.finished }]);
  // the work itself: both come to the packer
  const t = await ok(start(sarR));
  await ok(finish(t.id, { lines: [{ productId: p.qaymoq, qty: 100 }], outputs: [{ productId: p.sar, qty: 40 }, { productId: p.dol, qty: 50 }] }));
  assert.deepEqual((await board(T.pack, 'pack')).waiting.filter((w) => w.waiting?.qty > 0).map((w) => [w.product, w.waiting.product, w.waiting.qty]), [["Do'lta", "Do'lta KG", 50], ['Saryoq 200 gr', 'Saryoq KG', 40]]);
});
