import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';

// Oxliq: finished products taken from the warehouse become Oxliq at the technologist's
// stage; their containers and labels come back "Yuvilgan" at the last purchase price.
// Pouring takes the Tex karta's container / label, washed or new as the pourer says.
async function base() {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const post = (h, url, body, what) => ok(call(app, 'POST', url, h, body), what ?? url);
  const keep = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)')
    .run('keep', 'Aziz', bcrypt.hashSync('pass1234', 4), roleIdByCode(db, 'storekeeper')).lastInsertRowid);
  ensureDeviceSlots(db, keep);
  const K = await login(app, 'keep', 'pass1234');
  const W = async (body) => (await post(b, '/api/erp/warehouses', body)).id;
  const wh = { fin: await W({ name: 'Tayyor mahsulot ombori', kind: 'finished' }), pack: await W({ name: 'Idish ombori', kind: 'pack' }) };
  const types = (await ok(call(app, 'GET', '/api/erp/warehouse-types', b), 'types')).types;
  await ok(call(app, 'PATCH', `/api/erp/warehouse-types/${types.find((t) => t.product_kinds.includes('pack')).id}`, b, { warehouseId: wh.pack }), 'pack type');
  const P = async (body) => (await post(b, '/api/erp/products', body)).id;
  const p = {
    jar: await P({ name: 'V idish 400 g', kind: 'pack', unit: 'dona' }),
    label: await P({ name: 'Etiketka', kind: 'label', unit: 'dona' }),
    qatiq: await P({ name: '5% qatiq 400 g', kind: 'finished', unit: 'dona', netto_g: 400 }),
    smetana: await P({ name: '25% smetana 400 g', kind: 'finished', unit: 'dona', netto_g: 400 }),
    siyro: await P({ name: '5% siyro', kind: 'semi', unit: 'kg' }),
  };
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: wh.fin }, lines: [{ productId: p.qatiq, qty: 10, unitCost: 5000 }, { productId: p.smetana, qty: 10, unitCost: 7000 }] });
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: wh.pack }, lines: [{ productId: p.jar, qty: 100, unitCost: 800 }, { productId: p.label, qty: 100, unitCost: 260 }] });
  const stages = await ok(call(app, 'GET', '/api/erp/prod/stages', b), 'stages');
  const S = Object.fromEntries(stages.map((s) => [s.code, s.id]));
  const bal = (w, pid) => db.prepare('SELECT COALESCE(ROUND(SUM(qty), 3), 0) q, COALESCE(ROUND(SUM(cost), 2), 0) c FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(w, pid);
  const washed = (w, pid) => db.prepare("SELECT COALESCE(ROUND(SUM(m.qty), 3), 0) q FROM stock_moves m JOIN lots l ON l.id = m.lot_id WHERE m.warehouse_id = ? AND m.product_id = ? AND l.status = 'washed'").get(w, pid).q;
  return { app, db, b, K, keep, ok, post, wh, p, S, bal, washed };
}

test('Oxliq: products out, containers and labels back washed at the last price, the rest is Oxliq by weight; cancel', async () => {
  const { app, db, b, K, keep, ok, post, wh, p, S, bal, washed } = await base();
  // without a container on the Tex karta it is refused
  const no = await call(app, 'POST', '/api/erp/oxliq', b, { warehouseId: wh.fin, lines: [{ productId: p.qatiq, qty: 2 }] });
  assert.equal(no.status, 400);
  assert.match(no.body.error, /idishi tanlanmagan/);
  for (const pid of [p.qatiq, p.smetana]) await ok(call(app, 'PUT', `/api/erp/prod/map/${pid}`, b, { stages: [], packId: p.jar, labelId: p.label }), 'tex pack');
  const tex = await ok(call(app, 'GET', `/api/erp/prod/tex/${p.qatiq}`, b), 'tex');
  assert.equal(tex.product.pack_id, p.jar);
  assert.ok(tex.packs.some((x) => x.id === p.jar) && tex.labels.some((x) => x.id === p.label));
  // a label as the container is refused
  assert.equal((await call(app, 'PUT', `/api/erp/prod/map/${p.qatiq}`, b, { stages: [], packId: p.label })).status, 400);

  const d = await post(b, '/api/erp/oxliq', { warehouseId: wh.fin, lines: [{ productId: p.qatiq, qty: 2 }, { productId: p.smetana, qty: 3 }] });
  assert.equal(d.kg, 2);
  assert.equal(d.cost, 25700, '2×(5000−1060) + 3×(7000−1060)');
  assert.equal(d.unit_cost, 12850);
  assert.equal(d.stage_id, S.produce);
  assert.deepEqual([bal(wh.fin, p.qatiq).q, bal(wh.fin, p.smetana).q], [8, 7]);
  const ox = db.prepare("SELECT value FROM settings WHERE key = 'oxliq_product'").get().value;
  assert.deepEqual(bal(S.produce, Number(ox)), { q: 2, c: 25700 });
  assert.deepEqual([bal(wh.pack, p.jar).q, washed(wh.pack, p.jar), washed(wh.pack, p.label)], [105, 5, 5]);
  assert.equal(bal(wh.pack, p.jar).c, 100 * 800 + 5 * 800);
  // the stock report shows the washed ones apart
  const rep = (await ok(call(app, 'GET', `/api/erp/stock?warehouseId=${wh.pack}`, b), 'stock')).rows.find((r) => r.product_id === p.jar);
  assert.equal(rep.washed_qty, 5);

  // the storekeeper is not a keeper of the finished warehouse: refused; partly, with "Oxliqqa berish": allowed, no stock shown
  assert.equal((await call(app, 'POST', '/api/erp/oxliq', K, { warehouseId: wh.fin, lines: [{ productId: p.qatiq, qty: 1 }] })).status, 403);
  await ok(call(app, 'PATCH', `/api/erp/warehouses/${wh.fin}`, b, { keepers: [{ userId: keep, kind: 'partial', actions: ['oxliq_out'] }] }), 'partial keeper');
  const places = await ok(call(app, 'GET', '/api/erp/oxliq/places', K), 'places');
  assert.deepEqual(places.map((x) => [x.id, x.sees]), [[wh.fin, false]]);
  const prods = await ok(call(app, 'GET', `/api/erp/oxliq/products?warehouseId=${wh.fin}`, K), 'products');
  assert.ok(prods.every((x) => x.qty === undefined), 'no stock for a partial keeper');
  const short = await call(app, 'POST', '/api/erp/oxliq', K, { warehouseId: wh.fin, lines: [{ productId: p.qatiq, qty: 50 }] });
  assert.equal(short.body.error, '5% qatiq 400 g: omborda yetarli emas');
  const d2 = await post(K, '/api/erp/oxliq', { warehouseId: wh.fin, lines: [{ productId: p.qatiq, qty: 1 }] });
  assert.equal(d2.cost, undefined, 'staff never see costs');
  // they see only their own documents
  assert.deepEqual((await ok(call(app, 'GET', '/api/erp/oxliq', K), 'list')).map((x) => x.id), [d2.id]);
  // the generic cancel refuses; the Oxliq cancel reverses exactly
  assert.equal((await call(app, 'POST', `/api/erp/docs/${d.id}/cancel`, b, { reason: 'x' })).status, 400);
  await post(b, `/api/erp/oxliq/${d.id}/cancel`, { reason: 'xato' });
  assert.deepEqual([bal(wh.fin, p.qatiq).q, bal(wh.fin, p.smetana).q, washed(wh.pack, p.jar)], [9, 10, 1]);
  assert.equal(bal(S.produce, Number(ox)).q, 0.4);
});

test('pouring: the Tex karta container and label, part washed and part new', async () => {
  const { app, db, b, ok, post, wh, p, S, bal, washed } = await base();
  for (const pid of [p.qatiq]) await ok(call(app, 'PUT', `/api/erp/prod/map/${pid}`, b, { stages: [], packId: p.jar, labelId: p.label }), 'tex pack');
  await post(b, '/api/erp/oxliq', { warehouseId: wh.fin, lines: [{ productId: p.qatiq, qty: 4 }] });
  assert.equal(washed(wh.pack, p.jar), 4);
  // no pouring recipe: the Tex karta (what is poured, the container and label) makes it
  assert.equal((await call(app, 'POST', '/api/erp/prod/recipes', b, { name: 'Quyish', kind: 'pour', stageId: S.pour, lines: [{ productId: p.siyro, qty: 0.4 }] })).status, 400);
  await ok(call(app, 'PUT', `/api/erp/prod/map/${p.qatiq}`, b, { stages: [{ stageId: S.produce }, { stageId: S.pour, fillId: p.siyro }], packId: p.jar, labelId: p.label }), 'map');
  const pour = { id: (await ok(call(app, 'GET', `/api/erp/prod/map/${p.qatiq}`, b), 'map')).find((x) => x.id === S.pour).recipe_id };
  const seen = await ok(call(app, 'GET', `/api/erp/prod/recipes/${pour.id}?productId=${p.qatiq}`, b), 'recipe');
  assert.deepEqual(seen.lines.map((l) => [l.product_id, l.product_kind]), [[p.siyro, 'semi'], [p.jar, 'pack'], [p.label, 'label']]);
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: S.produce }, lines: [{ productId: p.siyro, qty: 10, unitCost: 10000 }] });
  // more washed than there are: refused
  const t0 = await post(b, '/api/erp/prod/tasks', { stageId: S.pour, productId: p.qatiq, units: 10,
    lines: seen.lines.map((l) => ({ lineId: l.id, productId: l.product_id, ...(l.product_kind === 'pack' ? { washed: 6 } : {}) })) });
  const bad = await call(app, 'POST', `/api/erp/prod/tasks/${t0.id}/complete`, b, { outputQty: 10 });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /yuvilgan/);
  await post(b, `/api/erp/prod/tasks/${t0.id}/cancel`, { reason: 'x' });
  const t = await post(b, '/api/erp/prod/tasks', { stageId: S.pour, productId: p.qatiq, units: 10,
    lines: seen.lines.map((l) => ({ lineId: l.id, productId: l.product_id, ...(l.product_kind !== 'semi' ? { washed: 3 } : {}) })) });
  assert.deepEqual(t.plan.filter((l) => l.washed).map((l) => [l.productId, l.washed]), [[p.jar, 3], [p.label, 3]]);
  await post(b, `/api/erp/prod/tasks/${t.id}/complete`, { outputQty: 10 });
  assert.deepEqual([washed(wh.pack, p.jar), washed(wh.pack, p.label)], [1, 1]);
  assert.deepEqual([bal(wh.pack, p.jar).q, bal(wh.pack, p.label).q], [94, 94]);
  // the "Tayyor mahsulot" stage works as the source too
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: S.finished }, lines: [{ productId: p.qatiq, qty: 3, unitCost: 5000 }] });
  assert.ok((await ok(call(app, 'GET', '/api/erp/oxliq/places', b), 'places')).some((x) => x.id === S.finished));
  const d = await post(b, '/api/erp/oxliq', { warehouseId: S.finished, lines: [{ productId: p.qatiq, qty: 3 }] });
  assert.equal(d.kg, 1.2);
  assert.equal(bal(S.finished, p.qatiq).q, 0);
});

test('migration: hand-made pouring recipes become Tex karta entries; reprocessing and its kinds go', async () => {
  const { db, p, S } = await base();
  const { migrateTexV2 } = await import('../src/erp/tex.js');
  // an old database: a cook recipe, a hand-made pouring recipe (quyma + jar + label, "Quyish" 170), the reprocess stage, a "returned" product
  const cook = Number(db.prepare("INSERT INTO recipes (name, kind, product_id, stage_id) VALUES ('5%', 'cook', ?, ?)").run(p.siyro, S.produce).lastInsertRowid);
  const pour = Number(db.prepare("INSERT INTO recipes (name, kind, product_id, stage_id) VALUES ('quyish', 'pour', ?, ?)").run(p.qatiq, S.pour).lastInsertRowid);
  for (const [pid, q] of [[p.siyro, 0.4], [p.jar, 1], [p.label, 1]]) db.prepare('INSERT INTO recipe_lines (recipe_id, product_id, qty) VALUES (?, ?, ?)').run(pour, pid, q);
  const wt = Number(db.prepare("INSERT INTO wage_types (name, amount) VALUES ('Quyish', 170)").run().lastInsertRowid);
  db.prepare("INSERT INTO recipe_rates (recipe_id, name, amount, wage_type_id) VALUES (?, 'Quyish', 170, ?)").run(pour, wt);
  const bad = Number(db.prepare("INSERT INTO warehouses (name, kind, is_stage, stage_code, stage_type) VALUES ('Yaroqsiz qayta ishlash', 'stage', 1, 'reprocess_bad', 'change')").run().lastInsertRowid);
  db.prepare('INSERT INTO product_stages (product_id, stage_id, recipe_id) VALUES (?, ?, ?), (?, ?, ?), (?, ?, NULL)').run(p.qatiq, S.produce, cook, p.qatiq, S.pour, pour, p.qatiq, bad);
  const back = Number(db.prepare("INSERT INTO products (name, kind, unit) VALUES ('Vozvrat', 'returned', 'kg')").run().lastInsertRowid);
  db.prepare("DELETE FROM settings WHERE key = 'tex_v2'").run();
  migrateTexV2(db);
  const prod = db.prepare('SELECT pack_id, label_id FROM products WHERE id = ?').get(p.qatiq);
  assert.deepEqual([prod.pack_id, prod.label_id], [p.jar, p.label]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM recipes WHERE kind = 'pour' AND auto = 0").get().n, 0, 'the hand-made recipe is gone');
  const row = db.prepare('SELECT recipe_id, wage_type_id FROM product_stages WHERE product_id = ? AND stage_id = ?').get(p.qatiq, S.pour);
  assert.equal(row.wage_type_id, wt);
  const auto = db.prepare('SELECT auto FROM recipes WHERE id = ?').get(row.recipe_id);
  assert.equal(auto.auto, 1);
  assert.deepEqual(db.prepare('SELECT product_id, qty FROM recipe_lines WHERE recipe_id = ? ORDER BY sort').all(row.recipe_id).map((l) => [l.product_id, l.qty]), [[p.siyro, 0.4], [p.jar, 1], [p.label, 1]]);
  assert.equal(db.prepare('SELECT wage_type_id FROM recipe_rates WHERE recipe_id = ?').get(row.recipe_id).wage_type_id, wt);
  assert.equal(db.prepare('SELECT 1 FROM warehouses WHERE id = ?').get(bad), undefined, 'the unused reprocess stage is deleted');
  assert.equal(db.prepare('SELECT kind FROM products WHERE id = ?').get(back).kind, 'other');
});

test('Oxliq from a keep stage (Sovuqxona): finished goods there can be given too', async () => {
  const { app, b, ok, post, p, S, bal } = await base();
  await ok(call(app, 'PUT', `/api/erp/prod/map/${p.qatiq}`, b, { stages: [], packId: p.jar, labelId: p.label }), 'tex');
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: S.cold }, lines: [{ productId: p.qatiq, qty: 5, unitCost: 5000 }] });
  const places = await ok(call(app, 'GET', '/api/erp/oxliq/places', b), 'places');
  assert.ok(places.some((x) => x.id === S.cold && x.has));
  assert.ok(!places.some((x) => x.id === S.returns), 'not the returns stage');
  const prods = await ok(call(app, 'GET', `/api/erp/oxliq/products?warehouseId=${S.cold}`, b), 'products');
  assert.deepEqual(prods.map((x) => [x.id, x.qty]), [[p.qatiq, 5]]);
  const d = await post(b, '/api/erp/oxliq', { warehouseId: S.cold, lines: [{ productId: p.qatiq, qty: 2 }] });
  assert.equal(d.kg, 0.8);
  assert.equal(bal(S.cold, p.qatiq).q, 3);
  assert.equal((await call(app, 'POST', '/api/erp/oxliq', b, { warehouseId: S.returns, lines: [{ productId: p.qatiq, qty: 1 }] })).status, 400, 'not from the returns stage');
});

test('Oxliq from a "general" warehouse that Ombor turlari made for finished goods (as in the live data)', async () => {
  const { app, b, ok, post, p, bal } = await base();
  await ok(call(app, 'PUT', `/api/erp/prod/map/${p.qatiq}`, b, { stages: [], packId: p.jar, labelId: p.label }), 'tex');
  const gen = (await post(b, '/api/erp/warehouses', { name: 'Tayyor mahsulot ombori (4)', kind: 'general' })).id;
  const empty = (await post(b, '/api/erp/warehouses', { name: 'Boshqa ombor', kind: 'general' })).id;
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: gen }, lines: [{ productId: p.qatiq, qty: 3, unitCost: 4500 }] });
  const places = await ok(call(app, 'GET', '/api/erp/oxliq/places', b), 'places');
  assert.ok(places.some((x) => x.id === gen && x.has), 'the general warehouse with finished goods is offered');
  assert.ok(!places.some((x) => x.id === empty), 'a warehouse without finished goods is not');
  const prods = await ok(call(app, 'GET', `/api/erp/oxliq/products?warehouseId=${gen}`, b), 'products');
  assert.deepEqual(prods.map((x) => [x.id, x.qty]), [[p.qatiq, 3]]);
  const d = await post(b, '/api/erp/oxliq', { warehouseId: gen, lines: [{ productId: p.qatiq, qty: 3 }] });
  assert.equal(d.kg, 1.2);
  assert.equal(bal(gen, p.qatiq).q, 0);
});

test('one "Tayyor mahsulot ombori": the second one Ombor turlari made merges into the stage', async () => {
  const { app, db, b, keep, ok, post, p, S, bal } = await base();
  const { mergeFinishedWarehouse } = await import('../src/erp/stock.js');
  // as in the live data: the finished type points to a "general" warehouse with stock and a keeper
  const old = (await post(b, '/api/erp/warehouses', { name: 'Tayyor mahsulot ombori (4)', kind: 'general', keepers: [keep] })).id;
  const types = (await ok(call(app, 'GET', '/api/erp/warehouse-types', b), 'types')).types;
  const fin = types.find((t) => t.product_kinds.includes('finished'));
  db.prepare('UPDATE warehouse_types SET warehouse_id = ? WHERE id = ?').run(old, fin.id);
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: old }, lines: [{ productId: p.qatiq, qty: 2, unitCost: 2700 }, { productId: p.smetana, qty: 3, unitCost: 4500 }] });
  db.prepare("DELETE FROM settings WHERE key = 'finished_merged'").run();
  mergeFinishedWarehouse(db);
  assert.equal(db.prepare('SELECT warehouse_id FROM warehouse_types WHERE id = ?').get(fin.id).warehouse_id, S.finished, 'finished goods live in the stage');
  assert.deepEqual([bal(S.finished, p.qatiq), bal(S.finished, p.smetana)], [{ q: 2, c: 5400 }, { q: 3, c: 13500 }], 'stock moved at its cost');
  assert.equal(bal(old, p.qatiq).q, 0);
  const w = db.prepare('SELECT active, name FROM warehouses WHERE id = ?').get(old);
  assert.equal(w.active, 0);
  assert.match(w.name, /birlashtirildi/);
  assert.ok(db.prepare('SELECT 1 FROM warehouse_keepers WHERE warehouse_id = ? AND user_id = ?').get(S.finished, keep), 'its keeper keeps the goods');
  // runs once
  mergeFinishedWarehouse(db);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM docs WHERE note LIKE ?').get('%birlashtirildi%').n, 2);
});

test('every stage on the Tex karta may carry an extra cost; none chosen — the step is free', async () => {
  const { app, db, b, ok, post, p, S, bal } = await base();
  const cap = (await post(b, '/api/erp/prod/wage-types', { name: 'Qopqoq yopish', amount: 90 })).id;
  // qatiq: capping costs 90; smetana: capping without a cost
  await ok(call(app, 'PUT', `/api/erp/prod/map/${p.qatiq}`, b, { stages: [{ stageId: S.cold }, { stageId: S.cap, wageTypeId: cap }] }), 'map qatiq');
  await ok(call(app, 'PUT', `/api/erp/prod/map/${p.smetana}`, b, { stages: [{ stageId: S.cold }, { stageId: S.cap }] }), 'map smetana');
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: S.cold }, lines: [{ productId: p.qatiq, qty: 10, unitCost: 5000 }, { productId: p.smetana, qty: 10, unitCost: 7000 }] });
  const { stageWaiting, getStage } = await import('../src/erp/stages.js');
  const board = { waiting: stageWaiting(db, getStage(db, S.cap)) };
  assert.deepEqual(board.waiting.map((w) => [w.product_id, w.paid]).sort(), [[p.qatiq, true], [p.smetana, false]].sort());
  await post(b, '/api/erp/prod/moves', { stageId: S.cap, productId: p.qatiq, qty: 10 });
  await post(b, '/api/erp/prod/moves', { stageId: S.cap, productId: p.smetana, qty: 10 });
  assert.deepEqual(bal(S.cap, p.qatiq), { q: 10, c: 50900 }, 'the cost rides on the product');
  assert.deepEqual(bal(S.cap, p.smetana), { q: 10, c: 70000 }, 'no extra cost chosen — none');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM party_entries WHERE kind = 'piece'").get().n, 1);
});

test('migration: a keep stage\'s old piece rate becomes a wage type on every map with that stage', async () => {
  const { db, p, S } = await base();
  const { migrateStageRates } = await import('../src/erp/tex.js');
  db.prepare('UPDATE warehouses SET piece_rate = 90 WHERE id = ?').run(S.cap);
  db.prepare('INSERT INTO product_stages (product_id, stage_id) VALUES (?, ?)').run(p.qatiq, S.cap);
  db.prepare("DELETE FROM settings WHERE key = 'stage_rates_v2'").run();
  migrateStageRates(db);
  const w = db.prepare('SELECT w.name, w.amount FROM product_stages ps JOIN wage_types w ON w.id = ps.wage_type_id WHERE ps.product_id = ? AND ps.stage_id = ?').get(p.qatiq, S.cap);
  assert.deepEqual([w.name, w.amount], ['Qopqoq yopish', 90]);
  assert.equal(db.prepare('SELECT piece_rate FROM warehouses WHERE id = ?').get(S.cap).piece_rate, null);
});
