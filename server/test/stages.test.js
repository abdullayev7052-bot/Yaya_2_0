import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss, ali, runShift, grant } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';
import { runChecks } from '../src/erp/watch.js';
import { moveHandsToStages } from '../src/erp/stages.js';
import { addIn, getDoc } from '../src/erp/stock.js';

// A plant on the stage model (stage 10): stages are warehouses run by their keepers;
// every action takes from the previous stage on the product's map.
async function plant() {
  const { app, db, ids } = setup();
  const add = (loginName, code, name) => {
    const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)')
      .run(loginName, name, bcrypt.hashSync('pass1234', 4), roleIdByCode(db, code)).lastInsertRowid);
    ensureDeviceSlots(db, id);
    return id;
  };
  const u = { tech: add('tech', 'technologist', 'Dilnoza'), pour1: add('pour1', 'pourer', 'Malika'), pour2: add('pour2', 'pourer', 'Gulnora'),
    cap: add('cap', 'capper', 'Bobur'), keep: add('keep', 'storekeeper', 'Aziz'), rep: add('rep', 'reprocessor', 'Nodir') };
  const b = await boss(app);
  const L = (n) => login(app, n, 'pass1234');
  const T = { tech: await L('tech'), pour1: await L('pour1'), pour2: await L('pour2'), cap: await L('cap'), keep: await L('keep'), rep: await L('rep') };
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const post = (h, url, body, what) => ok(call(app, 'POST', url, h, body), what ?? url);
  const W = async (body) => (await post(b, '/api/erp/warehouses', body)).id;
  const wh = {
    raw: await W({ name: 'Xom sut ombori', kind: 'raw_milk', keepers: [u.tech] }),
    store: await W({ name: 'Xomashyo ombori', kind: 'raw', keepers: [u.tech, u.keep] }),
    pack: await W({ name: 'Idish ombori', kind: 'pack', keepers: [u.pour1, u.pour2, u.keep] }),
  };
  await ok(call(app, 'PUT', '/api/erp/settings/milk-warehouse', b, { warehouseId: wh.raw }), 'milk warehouse');
  const stages = (await ok(call(app, 'GET', '/api/erp/prod/stages', b), 'stages'));
  const S = Object.fromEntries(stages.map((s) => [s.code, s.id]));
  const keepers = { produce: [u.tech], pour: [u.pour1, u.pour2], incubator: [u.pour1, u.pour2], cold: [u.keep], cap: [u.cap], finished: [u.keep], returns: [u.keep], reprocess_ok: [u.rep], pack: [u.keep] };
  for (const [code, list] of Object.entries(keepers)) await ok(call(app, 'PUT', `/api/erp/prod/stages/${S[code]}`, b, { keepers: list }), `keepers ${code}`);
  for (const id of [u.pour1, u.pour2]) grant(db, id, 'prod.incubator');
  grant(db, u.keep, 'prod.cold', 'prod.pack_store', 'prod.history_own', 'prod.cancel_own');
  const P = async (body) => (await post(b, '/api/erp/products', body)).id;
  const p = {
    milk: await P({ name: 'Xom sut', kind: 'main_raw', unit: 'kg' }),
    cream: await P({ name: 'Toza qaymoq', kind: 'raw', unit: 'kg' }),
    starter: await P({ name: 'Zakvaska', kind: 'raw', unit: 'g', hasVariants: true, variants: '499, 505' }),
    siyro: await P({ name: '5% siyro', kind: 'semi', unit: 'kg' }),
    tvorog: await P({ name: 'Tvorog quyma', kind: 'semi', unit: 'kg' }),
    jar: await P({ name: 'V idish 400 g', kind: 'pack', unit: 'dona' }),
    qatiq: await P({ name: '5% qatiq 400 g', kind: 'finished', unit: 'dona', netto_g: 400 }),
    back: await P({ name: 'Vozvrat qatiq', kind: 'other', unit: 'kg' }),
    sepCream: await P({ name: 'Qaymoq (separatsiya)', kind: 'raw', unit: 'kg' }),
    skim: await P({ name: "Yog'siz sut (separatsiya)", kind: 'main_raw', unit: 'kg' }),
  };
  const v = Object.fromEntries(db.prepare('SELECT variant, id FROM products WHERE parent_id = ?').all(p.starter).map((x) => [x.variant, x.id]));
  // this plant's collected-milk product ("Yog'li sut" in real life)
  db.prepare("INSERT INTO settings (key, value) VALUES ('erp_milk_product', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(p.milk));
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: wh.raw }, lines: [{ productId: p.milk, qty: 1000, unitCost: 5000 }] });
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: wh.store }, lines: [
    { productId: p.cream, qty: 20, unitCost: 40000 }, { productId: v['499'], qty: 100, unitCost: 50 }, { productId: v['505'], qty: 100, unitCost: 80 }] });
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: wh.pack }, lines: [{ productId: p.jar, qty: 500, unitCost: 800 }] });
  const R = async (body) => post(b, '/api/erp/prod/recipes', body);
  const r = {
    r5: await R({ name: '5% siyro', kind: 'cook', productId: p.siyro, outMin: 320, outMax: 335,
      lines: [{ productId: p.milk, qty: 320 }, { productId: p.cream, qty: 6 }, { productId: p.starter, qty: 4.2 }] }),
    tv: await R({ name: 'Tvorog', kind: 'cook', productId: p.tvorog, lines: [{ productId: p.skim, qty: 50 }, { productId: p.starter, qty: 1 }] }),
    sep: await R({ name: 'Separatsiya', kind: 'separation', lines: [{ productId: p.milk, qty: 1000 }],
      outputs: [{ productId: p.sepCream, costMode: 'fixed', costValue: 42000 }, { productId: p.skim, costMode: 'rest' }] }),
  };
  // Tex karta: production makes its quyma with r5; pouring — the container and the "Quyish" wage (no recipe)
  // capping: an extra cost of 90 per jar (Qo'shimcha xarajat on the Tex karta)
  const wt = { pour: (await post(b, '/api/erp/prod/wage-types', { name: 'Quyish', amount: 170 })).id, cap: (await post(b, '/api/erp/prod/wage-types', { name: 'Qopqoq yopish', amount: 90 })).id };
  await ok(call(app, 'PUT', `/api/erp/prod/map/${p.qatiq}`, b, { packId: p.jar, stages: ['produce', 'pour', 'incubator', 'cold', 'cap', 'finished', 'returns']
    .map((c) => ({ stageId: S[c], recipeId: c === 'produce' ? r.r5.id : null, ...(wt[c] ? { wageTypeId: wt[c] } : {}) })) }), 'tex karta');
  r.pour = await texRecipe(app, b, p.qatiq, S.pour);
  const reasons = (await ok(call(app, 'GET', '/api/erp/reasons?section=tech', b), 'reasons'));
  return { app, db, ids, u, b, T, ok, post, wh, S, p, v, r, reasons, wt };
}
// The hidden pouring / packing recipe a Tex karta made.
async function texRecipe(app, b, productId, stageId) {
  const row = (await call(app, 'GET', `/api/erp/prod/map/${productId}`, b)).body.find((s) => s.id === stageId);
  assert.ok(row?.recipe_id, 'the Tex karta made a recipe');
  return (await call(app, 'GET', `/api/erp/prod/recipes/${row.recipe_id}`, b)).body;
}
const bal = (db, whId, productId) => db.prepare('SELECT COALESCE(ROUND(SUM(qty), 3), 0) q, COALESCE(ROUND(SUM(cost), 2), 0) c FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(whId, productId);
const pnl = (db, code) => db.prepare('SELECT COALESCE(ROUND(SUM(e.amount), 2), 0) a FROM pnl_entries e WHERE e.code = ?').get(code).a;
const near = (a, b, what, eps = 0.05) => assert.ok(Math.abs(a - b) < eps, `${what}: ${a} vs ${b}`);

test('stages: the stages in order, stages are warehouses, maps decide the previous stage, a new stage can be placed between two', async () => {
  const { app, db, b, S, p, ok } = await plant();
  const stages = (await call(app, 'GET', '/api/erp/prod/stages', b)).body;
  assert.deepEqual(stages.map((s) => s.code), ['produce', 'pour', 'pack', 'incubator', 'cold', 'cap', 'finished', 'returns', 'reprocess_ok', 'reprocess_bad']);
  const capRow = (await call(app, 'GET', `/api/erp/prod/tex/${p.qatiq}`, b)).body.stages.find((s) => s.code === 'cap');
  assert.equal(capRow.wage_type_id != null, true, 'capping cost is on the Tex karta');
  assert.ok((await call(app, 'GET', '/api/erp/warehouses', b)).body.filter((w) => w.is_stage).every((w) => w.kind_label === 'Bosqich'));
  // a new 'keep' stage between the incubator and the cold room
  const st = await ok(call(app, 'POST', '/api/erp/prod/stages', b, { name: 'Sovutish tunneli', type: 'keep', after: S.incubator }), 'new stage');
  const order = (await call(app, 'GET', '/api/erp/prod/stages', b)).body.map((s) => s.name);
  assert.deepEqual(order.slice(3, 6), ['Issiqxona', 'Sovutish tunneli', 'Sovuqxona']);
  // maps: the stage before the cold room is the incubator; with the incubator off, pouring
  const map = (await call(app, 'GET', `/api/erp/prod/map/${p.qatiq}`, b)).body.map((s) => s.code);
  assert.deepEqual(map, ['produce', 'pour', 'incubator', 'cold', 'cap', 'finished', 'returns']);
  const { prevStage } = await import('../src/erp/stages.js');
  assert.equal(prevStage(db, p.qatiq, S.cold), S.incubator);
  await call(app, 'PUT', `/api/erp/prod/map/${p.qatiq}`, b, { stageIds: [S.produce, S.pour, S.cold, S.cap, S.finished] });
  assert.equal(prevStage(db, p.qatiq, S.cold), S.pour, 'a stage that is off is skipped');
  // a 'keep' stage has no recipe
  assert.equal((await call(app, 'POST', '/api/erp/prod/recipes', b, { name: 'x', kind: 'cook', productId: p.siyro, stageId: st.id, lines: [{ productId: p.milk, qty: 1 }] })).status, 400);
});

test('one product, one recipe per stage; variants are their own products; a parent holds no stock', async () => {
  const { app, db, b, p, v } = await plant();
  const dup = await call(app, 'POST', '/api/erp/prod/recipes', b, { name: 'boshqa 5%', kind: 'cook', productId: p.siyro, lines: [{ productId: p.milk, qty: 100 }] });
  assert.equal(dup.status, 400);
  assert.match(dup.body.error, /bitta mahsulotga bitta tarkib/);
  // variants
  assert.deepEqual(db.prepare('SELECT name FROM products WHERE parent_id = ? ORDER BY id').all(p.starter).map((x) => x.name), ['Zakvaska / 499', 'Zakvaska / 505']);
  assert.equal(db.prepare('SELECT unit FROM products WHERE id = ?').get(v['499']).unit, 'g', 'the parent\'s unit');
  const parentIn = await call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: db.prepare("SELECT id FROM warehouses WHERE kind = 'raw'").get().id }, lines: [{ productId: p.starter, qty: 1, unitCost: 1 }] });
  assert.equal(parentIn.status, 400);
  assert.match(parentIn.body.error, /variantini tanlang/);
  await call(app, 'POST', `/api/erp/products/${p.starter}/variants`, b, { variants: ['510'] });
  await call(app, 'PATCH', `/api/erp/products/${p.starter}`, b, { name: 'Zakvaska DVS' });
  assert.deepEqual(db.prepare('SELECT name FROM products WHERE parent_id = ? ORDER BY id').all(p.starter).map((x) => x.name), ['Zakvaska DVS / 499', 'Zakvaska DVS / 505', 'Zakvaska DVS / 510']);
  // variant-based is chosen at creation only
  assert.equal((await call(app, 'POST', `/api/erp/products/${p.cream}/variants`, b, { variants: ['a'] })).status, 400);
  assert.equal((await call(app, 'POST', '/api/erp/prod/recipes', b, { name: 'x', kind: 'cook', productId: p.starter, lines: [{ productId: p.milk, qty: 1 }] })).status, 400, 'a parent is not an output');
});

test('technologist: tasks straight from the warehouses; variant chosen; limit approval; separation as a step; received milk from collector shifts at their real cost; loss spread by main raw value', async () => {
  const { app, db, u, b, T, ok, post, wh, S, p, v, r, reasons } = await plant();
  // two collector shifts accepted into "Sut ombori": 600 kg at 5 000 and 200 kg at 6 000
  const a = await ali(app);
  for (const [uu, sup, q] of [['cs-1', 1, 600], ['cs-2', 2, 200]]) {
    await runShift(app, a, uu, [{ supplierId: sup, quantity: q }], { close: true });
    await post(b, `/api/admin/shifts/${db.prepare('SELECT id FROM shifts WHERE client_uuid = ?').get(uu).id}/accept`, {});
  }
  assert.equal(bal(db, wh.raw, p.milk).q, 1800, '1000 older + 800 from the collectors');
  // the pourer does not run the production stage
  assert.equal((await call(app, 'POST', '/api/erp/prod/tasks', T.pour1, { recipeId: r.r5.id, milkQty: 320 })).status, 403);
  // 1) a full batch; "Zakvaska" → variant 505 chosen in the app (milk taken FIFO: the older 5 000 milk)
  const t1 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.r5.id, milkQty: 320, lines: [{ lineId: r.r5.lines[2].id, productId: v['505'] }] });
  assert.ok(t1.shift_id, 'the shift opened by itself');
  const d1 = await post(T.tech, `/api/erp/prod/tasks/${t1.id}/complete`, { outputQty: 326 });
  assert.equal(d1.task.outputs[0].cost, undefined, 'the technologist never sees costs');
  assert.equal(bal(db, S.produce, p.siyro).q, 326);
  // 2) over the range → waits for the manager; sent back and cancelled
  const t2 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.r5.id, milkQty: 160 });
  const over = await post(T.tech, `/api/erp/prod/tasks/${t2.id}/complete`, { outputQty: 170 });
  assert.equal(over.needApproval, true);
  assert.deepEqual([over.range.min, over.range.max], [160, 167.5]);
  await post(b, `/api/erp/prod/tasks/${t2.id}/reject`, { note: "Qayta o'lchang" });
  await post(T.tech, `/api/erp/prod/tasks/${t2.id}/cancel`, { reason: 'Kerak emas' });
  // 3) skim milk used before the separation: 350 kg (the raw warehouse goes below zero)
  const t3 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.tv.id, factor: 7 });
  await post(T.tech, `/api/erp/prod/tasks/${t3.id}/complete`, { outputQty: 80 });
  assert.equal(bal(db, wh.store, p.skim).q, -350);
  let sh = (await call(app, 'GET', '/api/erp/prod/shift', T.tech)).body.shift;
  assert.equal(sh.summary.skim_used, 350);
  assert.equal(sh.summary.need_separation, true);
  // no close before separation, and not without the received milk
  assert.equal((await call(app, 'POST', `/api/erp/prod/shifts/${sh.id}/close`, T.tech, { losses: [] })).status, 400);
  // the separator cream, entered any time: 40 kg; it counts in the total at once (milk + skim + cream = 710)
  sh = (await ok(call(app, 'PUT', `/api/erp/prod/shifts/${sh.id}/cream`, T.tech, { outputs: [{ productId: p.sepCream, qty: 40 }] }), 'cream')).shift;
  assert.deepEqual([sh.summary.cream_input, sh.summary.total, sh.summary.need_separation, sh.summary.separated], [40, 710, false, false]);
  assert.equal(bal(db, wh.store, p.skim).q, -350, 'posted only at closing');
  // received milk: the collector shifts (only one is not enough)
  const list = (await call(app, 'GET', '/api/erp/prod/milk-shifts', T.tech)).body;
  assert.deepEqual(list.map((x) => x.qty).sort(), [200, 600]);
  const ids = list.map((x) => x.id);
  sh = (await ok(call(app, 'PUT', `/api/erp/prod/shifts/${sh.id}/milk`, T.tech, { shiftIds: [list.find((x) => x.qty === 600).id] }), 'milk')).shift;
  const short = await call(app, 'POST', `/api/erp/prod/shifts/${sh.id}/close`, T.tech, { losses: [] });
  assert.equal(short.status, 400);
  assert.match(short.body.error, /yana smena tanlang/);
  sh = (await ok(call(app, 'PUT', `/api/erp/prod/shifts/${sh.id}/milk`, T.tech, { shiftIds: ids }), 'milk')).shift;
  assert.deepEqual([sh.summary.received, sh.summary.total, sh.summary.loss_qty], [800, 710, 90]);
  // the loss must be explained in full
  const boil = reasons.find((x) => x.name === 'Qaynatishda').id;
  const spilt = reasons.find((x) => x.name === "To'kildi").id;
  const part = await call(app, 'POST', `/api/erp/prod/shifts/${sh.id}/close`, T.tech, { losses: [{ reasonId: boil, qty: 60 }] });
  assert.equal(part.status, 400);
  assert.match(part.body.error, /to'liq kiriting/);
  const closed = await post(T.tech, `/api/erp/prod/shifts/${sh.id}/close`, { losses: [{ reasonId: boil, qty: 60 }, { reasonId: spilt, qty: 30 }] });
  assert.equal(closed.shift.status, 'closed');
  // closing posted the separation with the entered cream: skim milk made = 350 used; milk = 390 (never a loss)
  assert.deepEqual([closed.shift.summary.cream, closed.shift.summary.sep_milk, closed.shift.summary.total], [40, 390, 710]);
  assert.equal(bal(db, wh.store, p.skim).q, 0, 'skim milk settled');
  // FIFO (user rule 2026-12-06): the shift's 800 kg leave Sut ombori oldest first — the opening milk at
  // 5 000 — whatever collector shifts were chosen (they only count the received milk);
  // separation: cream 40 × 42 000, skim milk the rest; boiling (60 kg) spread by the value of main raw used
  const unit = 5000;
  const skimLot = (390 * unit - 40 * 42000);
  const boilCost = 60 * unit;
  const vMilk = 320 * unit; const vSkim = skimLot;
  near(bal(db, wh.store, p.sepCream).c, 40 * 42000, 'cream keeps its fixed cost');
  near(bal(db, S.produce, p.siyro).c, 320 * unit + 6 * 40000 + 4.2 * 80 + (boilCost * vMilk) / (vMilk + vSkim), 'quyma: real milk cost + its share of boiling');
  near(bal(db, S.produce, p.tvorog).c, 7 * 50 + skimLot + (boilCost * vSkim) / (vMilk + vSkim), 'tvorog: real skim milk cost + its share');
  near(pnl(db, 'production_loss'), 30 * unit, 'spilt milk is an expense, at the real milk cost');
  assert.ok(Math.abs(pnl(db, 'cost_variance')) < 0.05, `no variance: ${pnl(db, 'cost_variance')}`);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM lots WHERE provisional = 1').get().n, 0, 'all final');
  // left in the warehouse: 200 kg of the opening milk and all the collector shifts' milk (600 × 5 000 + 200 × 6 000)
  assert.deepEqual([bal(db, wh.raw, p.milk).q, bal(db, wh.raw, p.milk).c], [1000, 200 * 5000 + 4200000]);
  // the chosen collector shifts cannot be counted again
  const t4 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.r5.id, milkQty: 10 });
  void t4;
  assert.ok((await call(app, 'GET', '/api/erp/prod/milk-shifts', T.tech)).body.every((x) => x.used));
  // the whole value is still there: what came in − the spilt milk
  const total = db.prepare('SELECT ROUND(SUM(cost), 2) c FROM stock_moves').get().c;
  near(total, 1000 * 5000 + 600 * 5000 + 200 * 6000 + 20 * 40000 + 100 * 50 + 100 * 80 + 500 * 800 - 30 * unit, 'value conserved');
  void u;
});

test('pouring, the keep stages and capping: who-did-it wages, jars taken automatically, a negative cold room settled at real cost, reprocessing from the returns stage', async () => {
  const { app, db, u, b, T, ok, post, wh, S, p, r } = await plant();
  // quyma: one batch of 326 kg
  const t1 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.r5.id, milkQty: 320 });
  await post(T.tech, `/api/erp/prod/tasks/${t1.id}/complete`, { outputQty: 326 });
  const siyroUnit = (320 * 5000 + 6 * 40000 + 4.2 * 50) / 326;
  // waiting at the pouring stage: the quyma in the production stage
  const board = (await call(app, 'GET', '/api/erp/prod/board', T.pour1)).body.stages;
  const pourBoard = board.find((s) => s.code === 'pour');
  assert.equal(pourBoard.waiting[0].waiting.qty, 326);
  assert.equal(board.find((s) => s.code === 'produce'), undefined, 'only my stages');
  // the capper cannot pour
  assert.equal((await call(app, 'POST', '/api/erp/prod/tasks', T.cap, { recipeId: r.pour.id, units: 100 })).status, 403);
  // 100 jars by Malika and Gulnora: 17 000 split; jars leave the jar warehouse by themselves
  const pt = await post(T.pour1, '/api/erp/prod/tasks', { recipeId: r.pour.id, units: 100 });
  assert.equal(pt.shift_id, null, 'no shift outside production');
  const pd = await post(T.pour1, `/api/erp/prod/tasks/${pt.id}/complete`, { outputQty: 100, workers: [u.pour1, u.pour2] });
  assert.equal(pd.task.wages[0].amount, undefined, 'workers never see sums');
  const W = async (id) => (await call(app, 'GET', `/api/erp/prod/tasks/${id}`, b)).body.wages.map((w) => [w.name, w.amount]).sort();
  assert.deepEqual(await W(pt.id), [['Gulnora', 8500], ['Malika', 8500]]);
  assert.equal(bal(db, wh.pack, p.jar).q, 400);
  assert.equal(bal(db, S.produce, p.siyro).q, 286);
  const u1 = (40 * siyroUnit + 100 * 800 + 17000) / 100;
  near(bal(db, S.pour, p.qatiq).c, 100 * u1, 'poured jars');
  // by default the person doing it is the only worker
  const pt2 = await post(T.pour1, '/api/erp/prod/tasks', { recipeId: r.pour.id, units: 10 });
  const pd2 = await post(T.pour1, `/api/erp/prod/tasks/${pt2.id}/complete`, { outputQty: 10 });
  assert.deepEqual(await W(pt2.id), [['Malika', 1700]]);
  const u2 = (4 * siyroUnit + 10 * 800 + 1700) / 10;
  // keep stages: incubator (pourers) takes 100 of 110, the rest stays at pouring
  await post(T.pour1, '/api/erp/prod/moves', { stageId: S.incubator, productId: p.qatiq, qty: 100 });
  assert.equal(bal(db, S.pour, p.qatiq).q, 10);
  assert.equal((await call(app, 'POST', '/api/erp/prod/moves', T.pour1, { stageId: S.cold, productId: p.qatiq, qty: 10 })).status, 403, 'not their stage');
  await post(T.keep, '/api/erp/prod/moves', { stageId: S.cold, productId: p.qatiq, qty: 100 });
  // the capper caps 110 — 10 more than the cold room holds: it goes below zero and warns
  const cap = await post(T.cap, '/api/erp/prod/moves', { stageId: S.cap, productId: p.qatiq, qty: 110 });
  assert.deepEqual(await W(cap.task.id), [['Bobur', 9900]]);
  assert.equal(bal(db, S.cold, p.qatiq).q, -10);
  assert.ok(db.prepare("SELECT 1 FROM alerts WHERE type = 'stock.negative' AND resolved_at IS NULL").get(), 'the admin is warned');
  // the other 10 jars arrive later: the cold room is settled and the capped jars take their real cost
  await post(T.pour1, '/api/erp/prod/moves', { stageId: S.incubator, productId: p.qatiq, qty: 10 });
  await post(T.keep, '/api/erp/prod/moves', { stageId: S.cold, productId: p.qatiq, qty: 10 });
  assert.equal(bal(db, S.cold, p.qatiq).q, 0);
  near(bal(db, S.cold, p.qatiq).c, 0, 'cold room empty and worth nothing');
  near(bal(db, S.cap, p.qatiq).c, 100 * u1 + 10 * u2 + 9900, 'capped jars at their real cost plus the capping wage');
  assert.ok(Math.abs(pnl(db, 'cost_variance')) < 0.05, `no variance: ${pnl(db, 'cost_variance')}`);
  // finished goods
  await post(T.keep, '/api/erp/prod/moves', { stageId: S.finished, productId: p.qatiq, qty: 110 });
  assert.equal(bal(db, wh.pack, p.jar).q, 500 - 110);
  // a capped move cannot be cancelled once its jars moved on
  assert.equal((await call(app, 'POST', `/api/erp/prod/tasks/${cap.task.id}/cancel`, T.cap, { reason: 'x' })).status, 400);
  // the journal shows who did what at each stage
  const j = (await call(app, 'GET', `/api/erp/prod/journal?stageId=${S.cap}`, b)).body;
  assert.equal(j[0].user_name, 'Bobur');
  // books: stock value = what came in + wages − expenses
  const total = db.prepare('SELECT ROUND(SUM(cost), 2) c FROM stock_moves').get().c;
  const wages = -db.prepare("SELECT ROUND(SUM(amount), 2) a FROM party_entries WHERE kind = 'piece'").get().a;
  const expenses = pnl(db, 'reprocess_loss') + pnl(db, 'container_loss') + pnl(db, 'cost_variance');
  near(total, 1000 * 5000 + 20 * 40000 + 100 * 50 + 100 * 80 + 500 * 800 + wages - expenses, 'books balance');
});

test('packing a bought product (production off), a keep stage without a map entry is refused, and cancelling an untouched move', async () => {
  const { app, db, u, b, T, ok, post, wh, S, p } = await plant();
  const kg = await post(b, '/api/erp/products', { name: 'Smetana (xarid)', kind: 'raw', unit: 'kg' }).then((x) => x.id);
  const box = await post(b, '/api/erp/products', { name: 'Smetana 1 kg', kind: 'finished', unit: 'dona', netto_g: 1000 }).then((x) => x.id);
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: wh.store }, lines: [{ productId: kg, qty: 50, unitCost: 30000 }] });
  // no hand-made packing recipe any more
  assert.equal((await call(app, 'POST', '/api/erp/prod/recipes', b, { name: 'Qadoqlash 1 kg', kind: 'pack', productId: box, lines: [{ productId: kg, qty: 1 }] })).status, 400);
  const packWage = (await post(b, '/api/erp/prod/wage-types', { name: 'Qadoqlash', amount: 100 })).id;
  // without the container the Tex karta is refused
  assert.equal((await call(app, 'PUT', `/api/erp/prod/map/${box}`, b, { packId: null, stages: [{ stageId: S.pack, fillId: kg, wageTypeId: packWage }, { stageId: S.finished }] })).status, 400);
  await ok(call(app, 'PUT', `/api/erp/prod/map/${box}`, b, { packId: p.jar, stages: [{ stageId: S.pack, fillId: kg, wageTypeId: packWage }, { stageId: S.finished }] }), 'map');
  const rp = await texRecipe(app, b, box, S.pack);
  assert.equal(rp.stage_id, S.pack);
  assert.deepEqual(rp.lines.map((l) => [l.product_id, l.qty]), [[kg, 1], [p.jar, 1]]);
  const t = await post(T.keep, '/api/erp/prod/tasks', { recipeId: rp.id, units: 20 });
  const d = await post(T.keep, `/api/erp/prod/tasks/${t.id}/complete`, { outputQty: 20 });
  assert.equal(d.task.status, 'done');
  near(bal(db, S.pack, box).c, 20 * (30000 + 800 + 100), 'packed');
  assert.equal(bal(db, wh.store, kg).q, 30);
  const mv = await post(T.keep, '/api/erp/prod/moves', { stageId: S.finished, productId: box, qty: 20 });
  assert.equal(bal(db, S.finished, box).q, 20);
  // the incubator is not on this product's map
  assert.equal((await call(app, 'POST', '/api/erp/prod/moves', T.pour1, { stageId: S.incubator, productId: box, qty: 1 })).status, 400);
  // an untouched move can be cancelled: the goods go back to the stage they came from
  await post(T.keep, `/api/erp/prod/tasks/${mv.task.id}/cancel`, { reason: 'Xato' });
  assert.equal(bal(db, S.finished, box).q, 0);
  assert.equal(bal(db, S.pack, box).q, 20);
});

test('"in my hands" is gone: hand-overs to a person are refused; old stock in hands moves to the stage of the role', async () => {
  const { app, db, u, b, wh, S, p } = await plant();
  const r = await call(app, 'POST', '/api/erp/docs', b, { type: 'transfer', from: { warehouseId: wh.raw }, to: { userId: u.tech }, lines: [{ productId: p.milk, qty: 1 }] });
  assert.equal(r.status, 400);
  // stock left in a person's hands from before
  const id = Number(db.prepare("INSERT INTO docs (uuid, type, number, status, doc_date, created_by) VALUES ('old', 'opening', 99, 'posted', ?, 'x')").run(new Date().toISOString()).lastInsertRowid);
  addIn(db, { doc: getDoc(db, id), at: new Date().toISOString(), touched: new Set() }, { productId: p.siyro, h: { userId: u.pour1 }, qty: 7, cost: 7000, lot: { unitCost: 1000, seq: 1 } });
  // and an old hand-over to a person still waiting to be accepted
  const sent = Number(db.prepare("INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, to_user, created_by) VALUES ('old-sent', 'transfer', 98, 'sent', ?, ?, ?, 'x')").run(new Date().toISOString(), wh.raw, u.tech).lastInsertRowid);
  assert.equal(moveHandsToStages(db), 1);
  assert.equal(db.prepare('SELECT status FROM docs WHERE id = ?').get(sent).status, 'cancelled', 'old hand-overs to a person close');
  assert.equal(bal(db, S.pour, p.siyro).q, 7, "the pourer's goods are in the pouring stage");
  assert.equal(db.prepare('SELECT COUNT(*) n FROM (SELECT 1 FROM stock_moves WHERE holder_id IS NOT NULL GROUP BY holder_id, product_id HAVING ABS(SUM(qty)) > 0.0005)').get().n, 0);
});

test('a task past its time limit raises an alert with the worker\'s name; it closes when the task is done', async () => {
  const { app, db, b, T, post, r } = await plant();
  db.prepare('UPDATE recipes SET max_minutes = 30 WHERE id = ?').run(r.pour.id);
  const t1 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.r5.id, milkQty: 320 });
  await post(T.tech, `/api/erp/prod/tasks/${t1.id}/complete`, { outputQty: 326 });
  const t = await post(T.pour1, '/api/erp/prod/tasks', { recipeId: r.pour.id, units: 10 });
  runChecks(db);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM alerts WHERE type = 'task.late'").get().n, 0);
  db.prepare("UPDATE prod_tasks SET created_at = datetime('now', '-40 minutes') WHERE id = ?").run(t.id);
  runChecks(db);
  runChecks(db);
  const late = db.prepare("SELECT * FROM alerts WHERE type = 'task.late'").all();
  assert.equal(late.length, 1, 'raised once');
  assert.match(late[0].text, /Malika/);
  await post(T.pour1, `/api/erp/prod/tasks/${t.id}/complete`, {});
  runChecks(db);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM alerts WHERE type = 'task.late' AND resolved_at IS NULL").get().n, 0);
});

test('overview: production block from the stage tasks, each block only with its permission', async () => {
  const { app, b, T, post, r } = await plant();
  const a = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.r5.id, milkQty: 320 });
  await post(T.tech, `/api/erp/prod/tasks/${a.id}/complete`, { outputQty: 326 });
  const o = (await call(app, 'GET', '/api/erp/overview', b)).body;
  assert.ok(o.milk && o.stock && o.production && o.alerts && Array.isArray(o.pnl));
  assert.equal(o.production.tasks_done, 1);
  assert.equal(o.production.milk_used, 320);
  assert.equal(o.production.open_shifts, 1);
  const mine = (await call(app, 'GET', '/api/erp/overview', T.tech)).body;
  assert.deepEqual(Object.keys(mine), ['day'], 'a technologist sees none of it');
});

test('monoblock: only people marked for it, a PIN only for them, and no two people with the same PIN', async () => {
  const { app, db, u, b } = await plant();
  const T = await login(app, 'tech', 'pass1234');
  assert.equal((await call(app, 'PUT', `/api/kiosk/admin/pin/${u.tech}`, b, { pin: '1234' })).status, 400, 'not marked for the monoblock');
  await call(app, 'PATCH', `/api/admin/staff/${u.tech}`, b, { kiosk: true });
  await call(app, 'PATCH', `/api/admin/staff/${u.pour1}`, b, { kiosk: true });
  assert.equal((await call(app, 'PUT', `/api/kiosk/admin/pin/${u.tech}`, b, { pin: '1234' })).status, 200);
  const same = await call(app, 'PUT', `/api/kiosk/admin/pin/${u.pour1}`, b, { pin: '1234' });
  assert.equal(same.status, 400);
  assert.match(same.body.error, /boshqa xodimda bor/);
  assert.equal((await call(app, 'PUT', `/api/kiosk/admin/pin/${u.pour1}`, b, { pin: '4321' })).status, 200);
  // the monoblock lists only people marked for it
  const staff = (await call(app, 'GET', '/api/kiosk/admin', b)).body.staff;
  assert.equal(staff.find((s) => s.id === u.tech).kiosk, 1);
  // off the monoblock: the PIN goes
  await call(app, 'PATCH', `/api/admin/staff/${u.tech}`, b, { kiosk: false });
  assert.equal(db.prepare('SELECT pin_hash FROM users WHERE id = ?').get(u.tech).pin_hash, null);
  void T;
});

test('three pourers split 170 as 56.67 / 56.67 / 56.66; the recipe base weight', async () => {
  const { app, db, u, b, T, post, wh, S, p, r } = await plant();
  assert.equal(r.r5.base_weight, 326.004);
  assert.equal(r.r5.base_milk, 320);
  const t1 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.r5.id, milkQty: 320 });
  await post(T.tech, `/api/erp/prod/tasks/${t1.id}/complete`, { outputQty: 326 });
  const pt = await post(T.pour1, '/api/erp/prod/tasks', { recipeId: r.pour.id, units: 1 });
  await post(T.pour1, `/api/erp/prod/tasks/${pt.id}/complete`, { outputQty: 1, workers: [u.pour1, u.pour2, u.cap] });
  const w = (await call(app, 'GET', `/api/erp/prod/tasks/${pt.id}`, b)).body.wages.map((x) => x.amount).sort();
  assert.deepEqual(w, [56.66, 56.67, 56.67]);
});

test('Tex karta: only finished products; production names the quyma recipe, pouring the pour recipe; several products from one quyma', async () => {
  const { app, db, u, b, T, ok, post, wh, S, p, r } = await plant();
  // only finished products have a Tex karta
  assert.equal((await call(app, 'PUT', `/api/erp/prod/map/${p.siyro}`, b, { stages: [{ stageId: S.produce }] })).status, 400);
  // the editor offers the right recipes per stage
  const tex = (await call(app, 'GET', `/api/erp/prod/tex/${p.qatiq}`, b)).body;
  assert.deepEqual(tex.stages.find((x) => x.code === 'produce').recipes.map((x) => x.name), ['5% siyro', 'Tvorog'], 'quyma recipes');
  assert.equal(tex.stages.find((x) => x.code === 'produce').recipe_id, r.r5.id);
  assert.equal(tex.stages.find((x) => x.code === 'cold').recipes.length, 0, 'a keep stage has none');
  assert.equal(tex.stages.find((x) => x.code === 'pour').recipes.length, 0, 'pouring has no recipes: the container, label and wage instead');
  assert.equal(tex.stages.find((x) => x.code === 'pour').wage_type_id, tex.wageTypes.find((x) => x.name === 'Quyish').id);
  // a keep stage cannot take a recipe; a recipe of another stage cannot be chosen
  assert.equal((await call(app, 'PUT', `/api/erp/prod/map/${p.qatiq}`, b, { stages: [{ stageId: S.cold, recipeId: r.r5.id }] })).status, 400);
  // two more finished products from the same 5% quyma, poured with a general 800 g recipe
  const bochka = await post(b, '/api/erp/products', { name: 'Qatiq bochka 800 g', kind: 'finished', unit: 'dona', netto_g: 800 }).then((x) => x.id);
  const banka = await post(b, '/api/erp/products', { name: 'Qatiq banka 800 g', kind: 'finished', unit: 'dona', netto_g: 800 }).then((x) => x.id);
  const w800 = (await post(b, '/api/erp/prod/wage-types', { name: 'Quyish 800', amount: 200 })).id;
  for (const pid of [bochka, banka]) await ok(call(app, 'PUT', `/api/erp/prod/map/${pid}`, b, { packId: p.jar, stages: [{ stageId: S.produce, recipeId: r.r5.id }, { stageId: S.pour, wageTypeId: w800 }, { stageId: S.finished }] }), 'tex');
  // the quyma per unit is the netto weight
  assert.deepEqual((await texRecipe(app, b, bochka, S.pour)).lines.map((l) => [l.product_id, l.qty]), [[p.siyro, 0.8], [p.jar, 1]]);
  // one quyma batch; the pouring stage shows three products waiting on the same quyma
  const t1 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.r5.id, milkQty: 320 });
  await post(T.tech, `/api/erp/prod/tasks/${t1.id}/complete`, { outputQty: 326 });
  const pourBoard = (await call(app, 'GET', '/api/erp/prod/board', T.pour1)).body.stages.find((x) => x.code === 'pour');
  assert.deepEqual(pourBoard.waiting.map((w) => [w.product, w.waiting.product, w.waiting.qty]),
    [['5% qatiq 400 g', '5% siyro', 326], ['Qatiq banka 800 g', '5% siyro', 326], ['Qatiq bochka 800 g', '5% siyro', 326]]);
  // the pourer chooses the product: its Tex karta gives the recipe; the output is that product
  const pt = await post(T.pour1, '/api/erp/prod/tasks', { stageId: S.pour, productId: bochka, units: 50 });
  assert.equal(pt.product, 'Qatiq bochka 800 g');
  await post(T.pour1, `/api/erp/prod/tasks/${pt.id}/complete`, { outputQty: 50 });
  assert.equal(bal(db, S.pour, bochka).q, 50);
  assert.equal(bal(db, S.produce, p.siyro).q, 326 - 40);
  // without a Tex karta recipe for that stage: refused
  const lone = await post(b, '/api/erp/products', { name: 'Qatiq kosa', kind: 'finished', unit: 'dona' }).then((x) => x.id);
  assert.equal((await call(app, 'POST', '/api/erp/prod/tasks', T.pour1, { stageId: S.pour, productId: lone, units: 1 })).status, 400);
  void u; void wh;
});

test('no piece wage in production: a quyma recipe cannot have one and "who did it" is not asked; pouring pays; product flags', async () => {
  const { app, db, u, b, T, post, p, r } = await plant();
  const bad = await call(app, 'POST', '/api/erp/prod/recipes', b, { name: 'x', kind: 'cook', productId: p.back, lines: [{ productId: p.milk, qty: 10 }], rates: [{ name: 'Texnolog', amount: 50 }] });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /ishbay haq bo'lmaydi/);
  const t1 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.r5.id, milkQty: 320 });
  const d1 = await post(T.tech, `/api/erp/prod/tasks/${t1.id}/complete`, { outputQty: 326, workers: [u.pour1, u.pour2] });
  assert.deepEqual(d1.task.workers.map((w) => w.id), [u.tech], 'production: only the person doing it, nobody paid');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM party_entries WHERE kind = 'piece'").get().n, 0);
  // product flags: sold by weight too, usable as a raw material
  await call(app, 'PATCH', `/api/erp/products/${p.siyro}`, b, { forSale: true, asRaw: true });
  const s = db.prepare('SELECT for_sale, as_raw FROM products WHERE id = ?').get(p.siyro);
  assert.deepEqual([s.for_sale, s.as_raw], [1, 1]);
});

test('Reja: finished products per day; the technologist sees quyma kg, the pourer products; past days locked; the report; pouring cannot take more quyma than there is', async () => {
  const { app, db, b, T, ok, post, S, p, r, wh } = await plant();
  const bochka = await post(b, '/api/erp/products', { name: 'Qatiq bochka 800 g', kind: 'finished', unit: 'dona', netto_g: 800 }).then((x) => x.id);
  await ok(call(app, 'PUT', `/api/erp/prod/map/${bochka}`, b, { packId: p.jar, stages: [{ stageId: S.produce, recipeId: r.r5.id }, { stageId: S.pour }, { stageId: S.finished }] }), 'tex');
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  // only finished products; a past day cannot be changed
  assert.equal((await call(app, 'PUT', `/api/erp/prod/plans/${today}`, b, { lines: [{ productId: p.siyro, qty: 10 }] })).status, 400);
  assert.equal((await call(app, 'PUT', '/api/erp/prod/plans/2026-01-01', b, { lines: [{ productId: p.qatiq, qty: 10 }] })).status, 400);
  assert.equal((await call(app, 'PUT', `/api/erp/prod/plans/${today}`, T.tech, { lines: [{ productId: p.qatiq, qty: 10 }] })).status, 403, 'the admin sets the plan');
  await ok(call(app, 'PUT', `/api/erp/prod/plans/${today}`, b, { lines: [{ productId: p.qatiq, qty: 100 }, { productId: bochka, qty: 150 }] }), 'plan');
  // the technologist: 100 × 0.4 + 150 × 0.8 = 160 kg of 5% siyro
  const board = (await call(app, 'GET', '/api/erp/prod/board', T.tech)).body;
  assert.deepEqual(board.plan.tech.map((x) => [x.quyma, x.qty, x.recipe_id]), [['5% siyro', 160, r.r5.id]]);
  const t1 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.r5.id, milkQty: 160, extra: [{ productId: p.cream, qty: 1 }] });
  assert.equal(t1.plan.find((l) => l.productId === p.cream && l.qty === 1) != null, true, 'another material added for this batch');
  await post(T.tech, `/api/erp/prod/tasks/${t1.id}/complete`, { outputQty: 163 });
  assert.equal((await call(app, 'GET', '/api/erp/prod/board', T.tech)).body.plan.tech[0].made, 163);
  // the pourer: products by quyma with the plan
  const pb = (await call(app, 'GET', '/api/erp/prod/board', T.pour1)).body.plan.pour;
  assert.deepEqual(pb.map((x) => [x.product, x.plan, x.quyma]).sort(), [['5% qatiq 400 g', 100, '5% siyro'], ['Qatiq bochka 800 g', 150, '5% siyro']]);
  // pouring far more quyma than the units hold is caught by the pouring limit
  const big = await post(T.pour1, '/api/erp/prod/tasks', { stageId: S.pour, productId: bochka, units: 150 });
  const no = await call(app, 'POST', `/api/erp/prod/tasks/${big.id}/complete`, T.pour1, { outputQty: 150, lines: big.plan.map((l) => ({ productId: l.productId, qty: l.productId === p.siyro ? 200 : l.qty })) });
  assert.equal(no.status, 400);
  assert.ok(no.body.details.pourLimit);
  await post(T.pour1, `/api/erp/prod/tasks/${big.id}/complete`, { outputQty: 150 });
  const pt = await post(T.pour1, '/api/erp/prod/tasks', { stageId: S.pour, productId: p.qatiq, units: 40 });
  await post(T.pour1, `/api/erp/prod/tasks/${pt.id}/complete`, { outputQty: 40 });
  // the report: bochka done, qatiq 40 of 100
  const rep = (await call(app, 'GET', `/api/erp/prod/plans/report?from=${today}&to=${today}`, b)).body[0];
  assert.deepEqual(rep.rows.map((x) => [x.product, x.plan, x.made, x.diff, x.pct]).sort(), [['5% qatiq 400 g', 100, 40, -60, 40], ['Qatiq bochka 800 g', 150, 150, 0, 100]]);
  assert.equal(rep.pct, 76, '190 of 250');
  assert.equal(rep.done, false);
  assert.equal((await call(app, 'GET', '/api/erp/prod/plans/report', T.tech)).status, 403);
  // edit and delete today's plan
  await ok(call(app, 'PUT', `/api/erp/prod/plans/${today}`, b, { lines: [{ productId: p.qatiq, qty: 120 }] }), 'edit');
  assert.equal((await call(app, 'GET', `/api/erp/prod/plans/${today}`, b)).body.lines.length, 1);
  await ok(call(app, 'DELETE', `/api/erp/prod/plans/${today}`, b), 'delete');
  void wh; void db;
});

test("each product has its own warehouse by kind: opening by kind, a new kind moves the stock; production takes from it", async () => {
  const { app, db, b, T, post, wh, p, r } = await plant();
  const glue = await post(b, '/api/erp/products', { name: 'Yelim', kind: 'raw', unit: 'kg' });
  const lid = await post(b, '/api/erp/products', { name: 'Qopqoq', kind: 'pack', unit: 'dona' });
  const d = await post(b, '/api/erp/docs', { type: 'opening', to: 'auto', lines: [{ productId: glue.id, qty: 5, unitCost: 100 }, { productId: lid.id, qty: 50, unitCost: 10 }] });
  assert.equal(d.docs.length, 2, 'one document per warehouse');
  assert.equal(bal(db, wh.store, glue.id).q, 5);
  assert.equal(bal(db, wh.pack, lid.id).q, 50);
  // semi-finished goods have no warehouse of their own
  assert.equal((await call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: 'auto', lines: [{ productId: p.siyro, qty: 1, unitCost: 1 }] })).status, 400);
  // the glue becomes packaging: its stock moves to the packaging warehouse at once, value kept
  const ch = await call(app, 'PATCH', `/api/erp/products/${glue.id}`, b, { kind: 'pack' });
  assert.equal(ch.body.moved, 1);
  assert.equal(bal(db, wh.store, glue.id).q, 0);
  assert.deepEqual(bal(db, wh.pack, glue.id), { q: 5, c: 500 });
  // the technologist takes cream from the raw warehouse even without keeping it
  db.prepare('DELETE FROM warehouse_keepers WHERE warehouse_id = ?').run(wh.store);
  const t = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.r5.id, milkQty: 320 });
  await post(T.tech, `/api/erp/prod/tasks/${t.id}/complete`, { outputQty: 326 });
  assert.equal(bal(db, wh.store, p.cream).q, 14);
});

test("piece-wage types (Qo'shimcha xarajatlar): recipes pick them, the rate follows the type, the statement names the product", async () => {
  const { app, db, u, b, T, post, p, r } = await plant();
  // the typed "Quyish 170" of the plant became a type
  const types = (await call(app, 'GET', '/api/erp/prod/wage-types', b)).body;
  const q = types.find((x) => x.name === 'Quyish');
  assert.equal(q.amount, 170);
  assert.equal(q.recipes, 1);
  // the hidden recipe cannot be edited by hand; the rate changes in one place (the type)
  assert.equal((await call(app, 'PUT', `/api/erp/prod/recipes/${r.pour.id}`, b, { name: 'x', kind: 'cook', productId: p.siyro, lines: [{ productId: p.milk, qty: 1 }] })).status, 400);
  await call(app, 'PATCH', `/api/erp/prod/wage-types/${q.id}`, b, { amount: 200 });
  const rec = (await call(app, 'GET', `/api/erp/prod/recipes/${r.pour.id}`, b)).body;
  assert.equal(rec.rate_total, 200);
  // pour 10: 2 000 to Malika, and her statement says which task and product
  const t1 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.r5.id, milkQty: 320 });
  await post(T.tech, `/api/erp/prod/tasks/${t1.id}/complete`, { outputQty: 326 });
  const pt = await post(T.pour1, '/api/erp/prod/tasks', { recipeId: r.pour.id, units: 10 });
  await post(T.pour1, `/api/erp/prod/tasks/${pt.id}/complete`, { outputQty: 10 });
  const e = db.prepare("SELECT amount, note FROM party_entries WHERE kind = 'piece' AND party_id = ?").get(u.pour1);
  assert.equal(e.amount, -2000);
  assert.match(e.note, /5% qatiq 400 g: Quyish 200/);
});

test('settings: a recipe without suggestions, a plan not used as a suggestion', async () => {
  const { app, b, post, r } = await plant();
  const tv = (await call(app, 'GET', `/api/erp/prod/recipes/${r.tv.id}`, b)).body;
  const up = await call(app, 'PUT', `/api/erp/prod/recipes/${r.tv.id}`, b, { name: tv.name, kind: 'cook', productId: tv.product_id, suggest: false,
    lines: tv.lines.map((l) => ({ productId: l.product_id, qty: l.qty })) });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal((await call(app, 'GET', `/api/erp/prod/recipes/${r.tv.id}`, b)).body.suggest, 0);
  const day = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  const qatiq = (await call(app, 'GET', '/api/erp/products?kind=finished', b)).body[0].id;
  await call(app, 'PUT', `/api/erp/prod/plans/${day}`, b, { lines: [{ productId: qatiq, qty: 10 }], suggest: false });
  assert.equal((await call(app, 'GET', `/api/erp/prod/plans/view?day=${day}`, b)).body.suggest, false);
});

test('delete the current production work: pouring first (it used the quyma), then the technologist shift; stock comes back', async () => {
  const { app, db, b, T, post, wh, S, p, r } = await plant();
  const t1 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.r5.id, milkQty: 320 });
  await post(T.tech, `/api/erp/prod/tasks/${t1.id}/complete`, { outputQty: 326 });
  const pt = await post(T.pour1, '/api/erp/prod/tasks', { recipeId: r.pour.id, units: 10 });
  await post(T.pour1, `/api/erp/prod/tasks/${pt.id}/complete`, { outputQty: 10 });
  const open = await post(T.pour1, '/api/erp/prod/tasks', { recipeId: r.pour.id, units: 5 });
  assert.equal((await call(app, 'POST', '/api/erp/prod/delete-active', b, { stage: 'produce', password: 'nope' })).status, 400);
  // the quyma went on to pouring: the technologist's shift cannot go first
  const r1 = await call(app, 'POST', '/api/erp/prod/delete-active', b, { stage: 'produce', password: 'secret123' });
  assert.equal(r1.status, 400);
  assert.match(r1.body.error, /keyingi bosqich/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM prod_shifts WHERE status = 'open'").get().n, 1, 'nothing deleted');
  // pouring: today's and the unfinished task
  const r2 = await call(app, 'POST', '/api/erp/prod/delete-active', b, { stage: 'pour', password: 'secret123' });
  assert.equal(r2.status, 200);
  assert.deepEqual(r2.body.deleted.sort(), [`TQ-${open.number}`, `TQ-${pt.number}`].sort());
  assert.equal(bal(db, wh.pack, p.jar).q, 500);
  // then the technologist's shift: milk and cream back, the shift gone
  const r3 = await call(app, 'POST', '/api/erp/prod/delete-active', b, { stage: 'produce', password: 'secret123' });
  assert.equal(r3.status, 200, JSON.stringify(r3.body));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM prod_shifts').get().n, 0);
  assert.equal(bal(db, wh.raw, p.milk).q, 1000);
  assert.equal(bal(db, S.produce, p.siyro).q, 0);
  assert.equal((await call(app, 'POST', '/api/erp/prod/delete-active', T.tech, { stage: 'produce', password: 'pass1234' })).status, 403);
});

test('Ombor turlari: a type lists product kinds and has one warehouse; moving "Etiketka" to its own type moves its stock', async () => {
  const { app, db, b, post, wh } = await plant();
  const label = await post(b, '/api/erp/products', { name: 'Etiketka 5%', kind: 'label', unit: 'dona' });
  await post(b, '/api/erp/docs', { type: 'opening', to: 'auto', lines: [{ productId: label.id, qty: 300, unitCost: 20 }] });
  assert.equal(bal(db, wh.pack, label.id).q, 300, 'labels start with packaging');
  const { types } = (await call(app, 'GET', '/api/erp/warehouse-types', b)).body;
  const packType = types.find((t) => t.product_kinds.includes('label'));
  assert.equal(packType.warehouse_id, wh.pack);
  // a kind can be in one type only
  assert.equal((await call(app, 'POST', '/api/erp/warehouse-types', b, { name: 'Etiketka ombori', productKinds: ['label'], warehouseId: 'new' })).status, 400);
  // a warehouse serves one type only
  await call(app, 'PATCH', `/api/erp/warehouse-types/${packType.id}`, b, { productKinds: ['pack'] });
  assert.equal((await call(app, 'POST', '/api/erp/warehouse-types', b, { name: 'Etiketka ombori', productKinds: ['label'], warehouseId: wh.pack })).status, 400);
  // its own type with a new warehouse: the labels move there at once
  const r = await post(b, '/api/erp/warehouse-types', { name: 'Etiketka ombori', productKinds: ['label'], warehouseId: 'new' });
  assert.equal(r.moved, 1);
  const lw = r.type.warehouse_id;
  assert.equal(db.prepare('SELECT name FROM warehouses WHERE id = ?').get(lw).name, 'Etiketka ombori');
  assert.equal(bal(db, wh.pack, label.id).q, 0);
  assert.deepEqual(bal(db, lw, label.id), { q: 300, c: 6000 });
  // a new label product goes there too
  const l2 = await post(b, '/api/erp/products', { name: 'Etiketka 10%', kind: 'label', unit: 'dona' });
  await post(b, '/api/erp/docs', { type: 'opening', to: 'auto', lines: [{ productId: l2.id, qty: 10, unitCost: 20 }] });
  assert.equal(bal(db, lw, l2.id).q, 10);
  // a type with kinds cannot be deleted; an empty one can
  assert.equal((await call(app, 'DELETE', `/api/erp/warehouse-types/${r.id}`, b)).status, 400);
});

test("Sotuvga o'tkazish: the technologist sends whole / skim milk straight to the finished-goods warehouse; the close report counts it; skim needs the cream", async () => {
  const { app, db, b, T, ok, post, wh, S, p, r } = await plant();
  // no open shift yet: refused
  assert.equal((await call(app, 'POST', '/api/erp/prod/to-sale', T.tech, { productId: p.milk, qty: 10 })).status, 400);
  const prods = await ok(call(app, 'GET', '/api/erp/prod/to-sale/products', T.tech), 'products');
  assert.deepEqual(prods.map((x) => [x.id, x.skim]), [[p.milk, false], [p.skim, true]]);
  const t1 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.r5.id, milkQty: 320 });
  await post(T.tech, `/api/erp/prod/tasks/${t1.id}/complete`, { outputQty: 326 });
  const milkBefore = bal(db, wh.raw, p.milk).q;
  const a = await post(T.tech, '/api/erp/prod/to-sale', { uuid: 'ts-1', productId: p.milk, qty: 50 });
  assert.equal(a.doc.status, 'posted');
  await post(T.tech, '/api/erp/prod/to-sale', { uuid: 'ts-1', productId: p.milk, qty: 50 }); // a re-send is the same document
  assert.equal(bal(db, wh.raw, p.milk).q, milkBefore - 50);
  assert.equal(bal(db, S.finished, p.milk).q, 50, 'in the finished-goods warehouse, nobody accepts it');
  assert.ok(bal(db, S.finished, p.milk).c > 0, 'at its cost');
  let sh = (await post(T.tech, '/api/erp/prod/to-sale', { productId: p.skim, qty: 20 })).shift;
  assert.equal(bal(db, S.finished, p.skim).q, 20);
  assert.deepEqual([sh.summary.to_sale_milk, sh.summary.to_sale_skim, sh.summary.to_sale, sh.summary.milk_direct], [50, 20, 70, 320]);
  assert.equal(sh.summary.need_separation, true, 'skim milk sent to sale is like skim used');
  sh = (await ok(call(app, 'PUT', `/api/erp/prod/shifts/${sh.id}/cream`, T.tech, { outputs: [{ productId: p.sepCream, qty: 2 }] }), 'cream')).shift;
  assert.equal(sh.summary.total, 320 + 50 + 20 + 2, 'whole + sent whole + sent skim + cream');
  assert.equal(sh.summary.separation_recipe.outputs.find((o) => o.product_id === p.skim).qty, 20, 'the separation makes the skim milk that was sent');
  // Oddiy savdo sells it from the finished-goods warehouse (it is on sale now; the price from the price types)
  await post(b, '/api/erp/sales/price-types', { name: 'Chakana', target: 'default', items: [{ productId: p.milk, price: 9000, onSale: true }] });
  const pos = await ok(call(app, 'GET', '/api/erp/sales/pos/products', b), 'pos');
  assert.equal(pos.find((x) => x.id === p.milk).stock, 50);
  await post(b, '/api/erp/sales/pos/sale', { lines: [{ productId: p.milk, qty: 5 }], payments: [{ method: 'cash', amount: 45000 }] });
  assert.equal(bal(db, S.finished, p.milk).q, 45);
});

test("Omborda qoldirish: part of the received milk stays in Sut ombori; the next shift takes it in (Ombordan olindi); milk written off in the shift shows in the report", async () => {
  const { app, db, b, T, ok, post, wh, p, r, reasons } = await plant();
  const a = await ali(app);
  const collect = async (uu, sup, q) => {
    await runShift(app, a, uu, [{ supplierId: sup, quantity: q }], { close: true });
    await post(b, `/api/admin/shifts/${db.prepare('SELECT id FROM shifts WHERE client_uuid = ?').get(uu).id}/accept`, {});
    return (await call(app, 'GET', '/api/erp/prod/milk-shifts', T.tech)).body.find((x) => !x.used && !x.selected && x.qty === q).id;
  };
  const spilt = reasons.find((x) => x.name === "To'kildi").id;
  // no shift yet: nothing to keep
  assert.equal((await call(app, 'PUT', '/api/erp/prod/shift/keep', T.tech, { qty: 10 })).status, 400);

  // ---- day 1: 500 kg received; 320 used, 10 written off (Boshqa), 100 left for tomorrow
  const cs1 = await collect('k-1', 1, 500);
  const t1 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.r5.id, milkQty: 320 });
  await post(T.tech, `/api/erp/prod/tasks/${t1.id}/complete`, { outputQty: 326 });
  const other = db.prepare("SELECT id FROM stock_reasons WHERE section = 'warehouse' AND name = 'Boshqa'").get().id;
  await post(T.tech, '/api/erp/docs', { type: 'writeoff', from: { warehouseId: wh.raw }, reasonId: other, lines: [{ productId: p.milk, qty: 10 }] });
  assert.equal((await call(app, 'PUT', '/api/erp/prod/shift/keep', T.tech, { qty: 99999 })).status, 400, 'not more than Sut ombori holds');
  let sh = (await ok(call(app, 'PUT', '/api/erp/prod/shift/keep', T.tech, { qty: 100 }), 'keep')).shift;
  await ok(call(app, 'PUT', `/api/erp/prod/shifts/${sh.id}/milk`, T.tech, { shiftIds: [cs1] }), 'milk');
  sh = (await call(app, 'GET', '/api/erp/prod/shift', T.tech)).body.shift;
  const s1 = sh.summary;
  assert.deepEqual([s1.received, s1.carry_in, s1.written_off, s1.kept, s1.total, s1.loss_qty], [500, 0, 10, 100, 430, 70]);
  assert.deepEqual(s1.writeoffs, [{ reason: 'Boshqa', qty: 10 }]);
  const before = bal(db, wh.raw, p.milk).q;
  const c1 = await post(T.tech, `/api/erp/prod/shifts/${sh.id}/close`, { losses: [{ reasonId: spilt, qty: 70 }] });
  assert.equal(c1.shift.status, 'closed');
  assert.equal(bal(db, wh.raw, p.milk).q, before - 70, 'only the loss leaves; the kept milk stays in Sut ombori');

  // ---- day 2: the next shift takes the 100 kg in automatically
  sh = (await post(T.tech, '/api/erp/prod/shift', {})).shift;
  assert.deepEqual([sh.summary.carry_in, sh.summary.carry_from, sh.summary.received, sh.summary.available], [100, c1.shift.label, 0, 100]);
  const cs2 = await collect('k-2', 2, 200);
  const t2 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.r5.id, milkQty: 280 });
  await post(T.tech, `/api/erp/prod/tasks/${t2.id}/complete`, { outputQty: 285 });
  sh = (await ok(call(app, 'PUT', `/api/erp/prod/shifts/${sh.id}/milk`, T.tech, { shiftIds: [cs2] }), 'milk')).shift;
  assert.deepEqual([sh.summary.received, sh.summary.carry_in, sh.summary.available, sh.summary.total, sh.summary.loss_qty, sh.summary.written_off, sh.summary.kept],
    [200, 100, 300, 280, 20, 0, 0]);
  const c2 = await post(T.tech, `/api/erp/prod/shifts/${sh.id}/close`, { losses: [{ reasonId: spilt, qty: 20 }] });
  assert.equal(c2.shift.status, 'closed');
  assert.equal(c2.shift.close_data.carry_in, 100);
  // taken in once: a third shift gets nothing
  const s3 = (await post(T.tech, '/api/erp/prod/shift', {})).shift;
  assert.equal(s3.summary.carry_in, 0);
});

test('Qadoqlash: produce → pack Tex karta, its own limit, never with pouring; Bugun tasks for what waits; the Qadoqlovchi template', async () => {
  const { app, db, b, T, ok, post, wh, S, p, r } = await plant();
  const box = await post(b, '/api/erp/products', { name: 'Tvorog 500 g', kind: 'finished', unit: 'dona', netto_g: 500 }).then((x) => x.id);
  const packWage = (await post(b, '/api/erp/prod/wage-types', { name: 'Qadoqlash', amount: 90 })).id;
  // a product is poured or packed, never both
  const both = await call(app, 'PUT', `/api/erp/prod/map/${box}`, b, { packId: p.jar, stages: [{ stageId: S.produce, recipeId: r.tv.id }, { stageId: S.pour }, { stageId: S.pack, wageTypeId: packWage }, { stageId: S.finished }] });
  assert.equal(both.status, 400);
  assert.match(both.body.error, /ham Quyish, ham Qadoqlash/);
  await ok(call(app, 'PUT', `/api/erp/prod/map/${box}`, b, { packId: p.jar, stages: [{ stageId: S.produce, recipeId: r.tv.id }, { stageId: S.pack, wageTypeId: packWage }, { stageId: S.finished }] }), 'map');
  const stageTasks = async (h) => (await ok(call(app, 'GET', '/api/mobile/today', h), 'today')).tasks.filter((x) => x.key.startsWith('stage-'));
  // nothing made yet → no task
  assert.equal((await stageTasks(T.keep)).length, 0);
  // 12 kg of tvorog quyma finished in production → a packing task for the packer, unplanned
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: S.produce }, lines: [{ productId: p.tvorog, qty: 12, unitCost: 20000 }] });
  const tk = await stageTasks(T.keep);
  assert.equal(tk.length, 1);
  assert.equal(tk[0].title, 'Tvorog quyma: 12 kg');
  assert.match(tk[0].sub, /^Qadoqlash · .* → Tvorog 500 g$/);
  assert.equal(tk[0].go, 'prod');
  assert.equal((await stageTasks(T.pour1)).length, 0, 'not the pourers');
  // the packing limit (default −10 / +20 g): 12 kg into 20 × 500 g is 600 g a unit → refused
  const rp = await texRecipe(app, b, box, S.pack);
  assert.equal((await ok(call(app, 'GET', `/api/erp/prod/recipes/${rp.id}`, T.keep), 'recipe')).out_netto_g, 500);
  const t = await post(T.keep, '/api/erp/prod/tasks', { stageId: S.pack, productId: box, units: 20 });
  const no = await call(app, 'POST', `/api/erp/prod/tasks/${t.id}/complete`, T.keep, { outputQty: 20, lines: t.plan.map((l) => ({ productId: l.productId, qty: l.productId === p.tvorog ? 12 : l.qty })) });
  assert.equal(no.status, 400);
  assert.ok(no.body.details.pourLimit);
  // its own values: widening packing leaves pouring as it was
  await ok(call(app, 'PUT', '/api/erp/prod/pack-limit', b, { minus: 10, plus: 150 }), 'pack limit');
  assert.equal((await call(app, 'PUT', '/api/erp/prod/pack-limit', T.keep, { minus: 1, plus: 1 })).status, 403);
  assert.deepEqual(await ok(call(app, 'GET', '/api/erp/prod/pour-limit', b), 'pour'), { minus: 10, plus: 20 });
  await post(T.keep, `/api/erp/prod/tasks/${t.id}/complete`, { outputQty: 20, lines: t.plan.map((l) => ({ productId: l.productId, qty: l.productId === p.tvorog ? 12 : l.qty })) });
  assert.equal(bal(db, S.pack, box).q, 20);
  assert.equal(bal(db, wh.pack, p.jar).q, 480, 'the container from the Tex karta, one a unit');
  // the packed goods now wait for the finished-goods warehouse keeper
  const fk = await stageTasks(T.keep);
  assert.deepEqual(fk.map((x) => [x.title, x.action]), [['Tvorog 500 g: 20 dona', 'Ochish']]);
  // the Qadoqlovchi template
  const role = db.prepare("SELECT permissions AS perms FROM roles WHERE code = 'packer'").get();
  assert.ok(role && JSON.parse(role.perms).includes('prod.pack'));
});

test('Issiqxona: counting what came from Quyish with a shortfall writes it off there; cancelling own work brings both back; Oxirgi ishlarim', async () => {
  const { app, db, b, T, ok, post, S, p } = await plant();
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: S.pour }, lines: [{ productId: p.qatiq, qty: 50, unitCost: 3000 }] });
  const r = await post(T.pour1, '/api/erp/prod/moves', { stageId: S.incubator, productId: p.qatiq, qty: 45, lost: 5 });
  assert.equal(bal(db, S.incubator, p.qatiq).q, 45);
  assert.equal(bal(db, S.pour, p.qatiq).q, 0, '5 written off at Quyish');
  const wo = db.prepare("SELECT d.status, r.name FROM docs d JOIN stock_reasons r ON r.id = d.reason_id WHERE d.type = 'writeoff' AND d.uuid LIKE 'lost-%'").get();
  assert.deepEqual([wo.status, wo.name], ['posted', 'Bosqichda kamchilik']);
  // without the Issiqxona tick: refused
  assert.equal((await call(app, 'POST', '/api/erp/prod/moves', T.cap, { stageId: S.incubator, productId: p.qatiq, qty: 1 })).status, 403);
  // Oxirgi ishlarim shows it with the shortfall; cancelling puts all 50 back at Quyish
  const j = await ok(call(app, 'GET', '/api/erp/prod/journal', T.pour1), 'journal');
  assert.equal(j[0].id, r.task.id);
  assert.equal(j[0].result.lost, 5);
  await post(T.pour1, `/api/erp/prod/tasks/${r.task.id}/cancel`, { reason: 'Xato sanadim' });
  assert.equal(bal(db, S.incubator, p.qatiq).q, 0);
  assert.equal(bal(db, S.pour, p.qatiq).q, 50);
});

test("Ajratish: cream → butter (qat'iy) + buttermilk (qolgan), each output with its own range scaled by what went in; a fixed cost above the input is refused; the main separation is one and never a task", async () => {
  const { app, db, b, T, ok, post, S, p, r } = await plant();
  const P = async (body) => (await post(b, '/api/erp/products', body)).id;
  const butter = await P({ name: "Sariyog'", kind: 'semi', unit: 'kg' });
  const dolta = await P({ name: "Do'lta", kind: 'semi', unit: 'kg' });
  const R = (body) => call(app, 'POST', '/api/erp/prod/recipes', b, body);
  const base = { name: "Sariyog'", kind: 'split', stageId: S.produce, lines: [{ productId: p.cream, qty: 10 }],
    outputs: [{ productId: butter, costMode: 'fixed', costValue: 85000, outMin: 2.8, outMax: 3.2 }, { productId: dolta, costMode: 'rest', outMin: 2.2, outMax: 2.7 }] };
  // two outputs at least, one takes the rest, only at the production stage
  assert.equal((await R({ ...base, outputs: base.outputs.slice(0, 1) })).status, 400);
  assert.equal((await R({ ...base, outputs: base.outputs.map((o) => ({ ...o, costMode: 'fixed', costValue: 1 })) })).status, 400);
  assert.equal((await R({ ...base, stageId: S.pour })).status, 400);
  const sp = await ok(R(base), 'split recipe');
  const rd = (await call(app, 'GET', `/api/erp/prod/recipes/${sp.id}`, b)).body;
  assert.deepEqual([rd.kind_label, rd.outputs[0].out_min, rd.outputs[1].out_max], ['Ajratish', 2.8, 2.7]);
  // the main separation: one only, and it is entered in the shift, never started as a task
  assert.equal((await R({ name: 'Ikkinchi separatsiya', kind: 'separation', outputs: [{ productId: p.sepCream, costMode: 'fixed', costValue: 1 }, { productId: p.skim, costMode: 'rest' }] })).status, 400);
  const sepTask = await call(app, 'POST', '/api/erp/prod/tasks', T.tech, { recipeId: r.sep.id });
  assert.equal(sepTask.status, 400);
  assert.match(sepTask.body.error, /Ajratish/);

  // 1) 8.7 kg cream (40 000/kg = 348 000): butter 2.6 at 85 000 = 221 000, buttermilk the rest 127 000; both inside the scaled ranges
  const t1 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: sp.id });
  const d1 = await post(T.tech, `/api/erp/prod/tasks/${t1.id}/complete`, { lines: [{ productId: p.cream, qty: 8.7 }], outputs: [{ productId: butter, qty: 2.6 }, { productId: dolta, qty: 2.3 }] });
  assert.equal(d1.task.status, 'done');
  // what came out stays at the stage (the Tex karta's next stage takes it from there)
  near(bal(db, S.produce, butter).c, 221000, 'butter at its fixed cost');
  near(bal(db, S.produce, dolta).c, 127000, 'buttermilk takes the rest');
  assert.deepEqual([bal(db, S.produce, butter).q, bal(db, S.produce, dolta).q], [2.6, 2.3]);
  assert.ok(Math.abs(pnl(db, 'cost_variance')) < 0.005, 'no variance');
  // 2) butter 3.5 from 8.7 kg (allowed 2.436–2.784) → the leader approves
  const t2 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: sp.id });
  const over = await post(T.tech, `/api/erp/prod/tasks/${t2.id}/complete`, { lines: [{ productId: p.cream, qty: 8.7 }], outputs: [{ productId: butter, qty: 3.5 }, { productId: dolta, qty: 1 }] });
  assert.equal(over.needApproval, true);
  assert.deepEqual([over.range.min, over.range.max], [2.436, 2.784]);
  await post(b, `/api/erp/prod/tasks/${t2.id}/approve`, {});
  near(bal(db, S.produce, dolta).c, 127000 + (348000 - 3.5 * 85000), 'approved: buttermilk the rest again');
  // 3) the fixed cost above what went in (2 kg cream = 80 000 < 1 × 85 000): refused, nothing written
  const t3 = await post(T.tech, '/api/erp/prod/tasks', { recipeId: sp.id });
  const high = await call(app, 'POST', `/api/erp/prod/tasks/${t3.id}/complete`, T.tech, { lines: [{ productId: p.cream, qty: 2 }], outputs: [{ productId: butter, qty: 1 }, { productId: dolta, qty: 0.5 }] });
  assert.equal(high.status, 400);
  assert.match(high.body.error, /hisobdan chiqaring/);
  // the output that takes the rest must come out
  const noRest = await call(app, 'POST', `/api/erp/prod/tasks/${t3.id}/complete`, T.tech, { lines: [{ productId: p.cream, qty: 2 }], outputs: [{ productId: butter, qty: 0.5 }, { productId: dolta, qty: 0 }] });
  assert.equal(noRest.status, 400);
  assert.equal(db.prepare('SELECT status FROM prod_tasks WHERE id = ?').get(t3.id).status, 'open');
  near(bal(db, S.produce, butter).q, 6.1, 'nothing written by the refused tries', 0.0005);
  assert.ok(Math.abs(pnl(db, 'cost_variance')) < 0.005, 'never a variance');
});

test("Asosiy separatsiya: the cream share of the separated milk against its % limit; outside → the shift close waits for the leader", async () => {
  const { app, db, b, T, ok, post, p, r, reasons } = await plant();
  await ok(call(app, 'PUT', `/api/erp/prod/recipes/${r.sep.id}`, b, { name: 'Separatsiya', kind: 'separation', creamMinPct: 8, creamMaxPct: 12,
    outputs: [{ productId: p.sepCream, costMode: 'fixed', costValue: 42000 }, { productId: p.skim, costMode: 'rest' }] }), 'sep limit');
  const sep = (await call(app, 'GET', `/api/erp/prod/recipes/${r.sep.id}`, b)).body;
  assert.deepEqual([sep.cream_min_pct, sep.cream_max_pct, sep.lines.length], [8, 12, 0], 'no lines: it takes the shift milk');
  const a = await ali(app);
  await runShift(app, a, 'cs-1', [{ supplierId: 1, quantity: 600 }], { close: true });
  await post(b, `/api/admin/shifts/${db.prepare("SELECT id FROM shifts WHERE client_uuid = 'cs-1'").get().id}/accept`, {});
  const t = await post(T.tech, '/api/erp/prod/tasks', { recipeId: r.tv.id, factor: 7 });
  await post(T.tech, `/api/erp/prod/tasks/${t.id}/complete`, { outputQty: 80 });
  let sh = (await call(app, 'GET', '/api/erp/prod/shift', T.tech)).body.shift;
  // 40 kg cream from 350 + 40 = 390 kg → 10.26 % (inside)
  sh = (await ok(call(app, 'PUT', `/api/erp/prod/shifts/${sh.id}/cream`, T.tech, { outputs: [{ productId: p.sepCream, qty: 40 }] }), 'cream')).shift;
  assert.deepEqual([sh.summary.cream_share, sh.summary.cream_outside], [10.26, false]);
  // 10 kg cream from 360 kg → 2.78 % (outside)
  sh = (await ok(call(app, 'PUT', `/api/erp/prod/shifts/${sh.id}/cream`, T.tech, { outputs: [{ productId: p.sepCream, qty: 10 }] }), 'cream')).shift;
  assert.deepEqual([sh.summary.cream_share, sh.summary.cream_outside], [2.78, true]);
  await ok(call(app, 'PUT', `/api/erp/prod/shifts/${sh.id}/milk`, T.tech, { shiftIds: (await call(app, 'GET', '/api/erp/prod/milk-shifts', T.tech)).body.map((x) => x.id) }), 'milk');
  const spilt = reasons.find((x) => x.name === "To'kildi").id;
  const res = await post(T.tech, `/api/erp/prod/shifts/${sh.id}/close`, { losses: [{ reasonId: spilt, qty: 240 }] });
  assert.equal(res.needApproval, true);
  assert.deepEqual([res.creamOff.share, res.creamOff.min, res.creamOff.max], [2.78, 8, 12]);
  assert.ok(db.prepare("SELECT 1 FROM alerts WHERE text LIKE '%qaymoq 2.78%'").get(), 'the leader is told');
  await post(b, `/api/erp/prod/shifts/${sh.id}/approve`, {});
  assert.equal(db.prepare('SELECT status FROM prod_shifts WHERE id = ?').get(sh.id).status, 'closed');
});

test('the recipes table rebuilt for "Ajratish" keeps every column and value (stage, Tex karta flag, suggestions)', async () => {
  const { db, S, r } = await plant();
  const { migrateRecipeKinds } = await import('../src/erp/schema.js');
  db.prepare('UPDATE recipes SET suggest = 0, auto = 1, max_minutes = 45 WHERE id = ?').run(r.r5.id);
  const before = db.prepare('SELECT * FROM recipes ORDER BY id').all();
  // a database from before today: the same table with the old kind list
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'recipes'").get().sql;
  db.pragma('foreign_keys = OFF');
  db.exec(`CREATE TABLE recipes_old AS SELECT * FROM recipes; DROP TABLE recipes;`);
  db.exec(sql.replace(",'split'", ''));
  db.exec('INSERT INTO recipes SELECT * FROM recipes_old; DROP TABLE recipes_old;');
  db.pragma('foreign_keys = ON');
  assert.ok(!db.prepare("SELECT sql FROM sqlite_master WHERE name = 'recipes'").get().sql.includes("'split'"));
  migrateRecipeKinds(db);
  assert.ok(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'recipes'").get().sql.includes("'split'"), 'Ajratish allowed now');
  assert.deepEqual(db.prepare('SELECT * FROM recipes ORDER BY id').all(), before, 'every column and value kept');
  assert.equal(db.prepare('SELECT stage_id FROM recipes WHERE id = ?').get(r.r5.id).stage_id, S.produce);
  assert.deepEqual(db.pragma('foreign_key_check'), []);
});
