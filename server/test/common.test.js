import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss, grant } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';

// Several warehouses with goods, then switched to one common stock.
async function world() {
  const { app, db } = setup();
  const add = (l, code) => {
    const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)').run(l, l, bcrypt.hashSync('pass1234', 4), roleIdByCode(db, code)).lastInsertRowid);
    ensureDeviceSlots(db, id); return id;
  };
  const u = { pour: add('pour', 'pourer'), keep: add('keep', 'storekeeper'), tech: add('tech', 'technologist') };
  const b = await boss(app);
  const T = {}; for (const k of Object.keys(u)) T[k] = await login(app, k, 'pass1234');
  const ok = async (p, what = '') => { const r = await p; assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`); return r.body; };
  const post = (h, url, body) => ok(call(app, 'POST', url, h, body), url);
  const get = (h, url) => ok(call(app, 'GET', url, h), url);
  const wh = async (name, kind, keepers, allowNegative = true) => (await post(b, '/api/erp/warehouses', { name, kind, keepers, allowNegative })).id;
  const W = { pack: await wh('Idish ombori', 'pack', [u.pour]), label: await wh('Etiketka ombori', 'general', [u.pour]), raw: await wh('Xomashyo ombori', 'raw', [u.tech]), milk: await wh('Sut ombori', 'raw_milk', [u.tech]) };
  const S = Object.fromEntries((await get(b, '/api/erp/prod/stages')).map((x) => [x.code, x.id]));
  for (const [c, k] of [['produce', u.tech], ['pour', u.pour], ['finished', u.keep]]) await ok(call(app, 'PUT', `/api/erp/prod/stages/${S[c]}`, b, { keepers: [k] }), c);
  const P = async (x) => (await post(b, '/api/erp/products', x)).id;
  const p = { milk: await P({ name: 'Sut', kind: 'main_raw', unit: 'kg' }), q: await P({ name: 'Qatiq quyma', kind: 'semi', unit: 'kg' }), jar: await P({ name: 'Idish', kind: 'pack', unit: 'dona' }),
    lab: await P({ name: 'Etiketka', kind: 'label', unit: 'dona' }), dry: await P({ name: 'Zakvaska', kind: 'raw', unit: 'g' }), g: await P({ name: 'Qatiq 400 g', kind: 'finished', unit: 'dona', netto_g: 400 }) };
  const open = (to, productId, qty, unitCost) => post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: to }, lines: [{ productId, qty, unitCost }] });
  await open(W.pack, p.jar, 500, 800); await open(W.pack, p.lab, 300, 50); await open(W.raw, p.dry, 1000, 2); await open(W.raw, p.q, 60, 10000);
  await open(W.milk, p.milk, 200, 5000); await open(S.finished, p.g, 100, 5000); await open(S.returns, p.g, 7, 5000);
  const reason = (await post(b, '/api/erp/reasons', { name: 'Singan', section: 'warehouse', charge: 'company' })).id;
  // labels below zero in their own warehouse while the other one has them
  await post(b, '/api/erp/docs', { type: 'writeoff', from: { warehouseId: W.label }, reasonId: reason, lines: [{ productId: p.lab, qty: 40 }] });
  const cook = await post(b, '/api/erp/prod/recipes', { name: 'Qatiq', kind: 'cook', productId: p.q, lines: [{ productId: p.milk, qty: 100 }] });
  await ok(call(app, 'PUT', `/api/erp/prod/map/${p.g}`, b, { packId: p.jar, stages: ['produce', 'pour', 'finished'].map((c) => ({ stageId: S[c], ...(c === 'produce' ? { recipeId: cook.id } : {}) })) }), 'map');
  const value = () => db.prepare('SELECT ROUND(SUM(cost), 2) c FROM stock_moves').get().c;
  const qty = (pid) => db.prepare('SELECT ROUND(COALESCE(SUM(qty), 0), 3) q FROM stock_moves WHERE product_id = ?').get(pid).q;
  const on = async () => {
    await ok(call(app, 'PUT', '/api/erp/prod/batches/mode', b, { on: true }), 'mode');
    const st = await get(b, '/api/erp/common');
    return ok(call(app, 'PUT', '/api/erp/common', b, { viewers: st.viewers.filter((v) => v.id === u.keep).map((v) => v.id) }), 'common');
  };
  return { app, db, u, b, T, W, S, p, ok, post, get, value, qty, on, reason };
}

test('One common stock: merging keeps every quantity and the value; warehouses are gone; permissions decide who sees it', async () => {
  const x = await world();
  const { app, b, T, p, W, u } = x;
  assert.equal((await call(app, 'PUT', '/api/erp/common', b, {})).status, 400, 'the Partiya mode first');
  const before = Object.fromEntries(Object.entries(p).map(([k, id]) => [k, x.qty(id)])); const v = x.value();
  assert.deepEqual((await x.get(b, '/api/erp/common')).viewers.map((y) => y.id).sort(), [u.pour, u.keep, u.tech].sort());
  await x.on();
  for (const [k, id] of Object.entries(p)) assert.equal(x.qty(id), before[k], k);
  assert.equal(x.value(), v);
  const meta = await x.get(b, '/api/erp/meta');
  assert.deepEqual(meta.warehouses.filter((w) => !w.is_stage).map((w) => w.name), ['Umumiy qoldiq']);
  const rows = (await x.get(b, '/api/erp/stock')).rows;
  assert.equal(rows.length, 6);
  assert.ok(rows.every((r) => r.holder_name === 'Umumiy qoldiq'));
  const lab = rows.find((r) => r.product_id === p.lab);
  assert.deepEqual([lab.qty, lab.lots], [260, 1], 'the minus met the plus');
  assert.deepEqual((({ qty, expired_qty }) => [qty, expired_qty])(rows.find((r) => r.product_id === p.g)), [107, 7]);
  const mv = (await x.get(b, '/api/erp/reports/stock_movement?from=2026-01-01&to=2099-01-01')).rows.find((r) => r.product === 'Etiketka');
  assert.deepEqual([mv.in_qty, mv.out_qty, mv.close_qty], [300, 40, 260], 'settling a minus is not a movement');
  // the storekeeper sees it (ticked), the pourer does not; nobody sees costs
  assert.equal((await x.get(T.keep, '/api/erp/stock')).rows.length, 6);
  assert.equal((await x.get(T.keep, '/api/erp/stock/mine')).warehouses.length, 2);
  assert.equal((await x.get(T.pour, '/api/erp/stock')).rows.filter((r) => r.holder_name === 'Umumiy qoldiq').length, 0);
  assert.equal((await call(app, 'POST', '/api/erp/warehouses', b, { name: 'Yangi', kind: 'raw' })).status, 400);
  assert.equal((await call(app, 'POST', '/api/erp/docs', b, { type: 'transfer', from: { warehouseId: meta.common.store }, to: { warehouseId: x.S.finished }, lines: [{ productId: p.jar, qty: 1 }] })).status, 400);
  assert.equal((await call(app, 'GET', `/api/erp/stock?warehouseId=${W.pack}`, b)).body.error, 'Joy topilmadi');
});

test('Inventory of the whole stock or by product kinds; what open cards used is not a shortage', async () => {
  const x = await world();
  const { app, db, b, T, S, p } = x;
  await x.on();
  // quyma from the old Xomashyo ombori can be poured at once
  const recipe = db.prepare('SELECT recipe_id FROM product_stages WHERE product_id = ? AND stage_id = ?').get(p.g, S.pour).recipe_id;
  const lineId = db.prepare('SELECT id FROM recipe_lines WHERE recipe_id = ? AND product_id = ?').get(recipe, p.q).id;
  const card = await x.post(T.pour, '/api/erp/prod/batches', { stageId: S.pour, productId: p.g, units: 50, lines: [{ lineId, productId: p.q, qty: 20 }] });
  const jars = (await x.get(b, '/api/erp/stock')).rows.find((r) => r.product_id === p.jar);
  assert.deepEqual([jars.qty, jars.reserved], [500, 50]);
  // only containers and labels: 448 jars on the shelf (50 are in the card) → 2 short; labels not counted → 0
  const inv = await x.post(b, '/api/erp/docs', { type: 'inventory', mode: 'full', kinds: ['pack', 'label'], lines: [{ productId: p.jar, status: 'new', qty: 448 }] });
  const pv = await x.get(b, `/api/erp/docs/${inv.id}/preview`);
  assert.deepEqual(pv.lines.map((l) => [l.product_id, l.diff]).sort((a, c) => a[0] - c[0]), [[p.jar, -2], [p.lab, -260]]);
  await x.post(b, `/api/erp/docs/${inv.id}/post`, { charges: [] });
  assert.deepEqual([x.qty(p.jar), x.qty(p.lab), x.qty(p.dry), x.qty(p.g)], [498, 0, 1000, 107], 'other kinds stay');
  await x.post(T.keep, `/api/erp/prod/batches/${card.id}/accept`, { qty: 50 });
  assert.deepEqual([x.qty(p.jar), x.qty(p.q), x.qty(p.g)], [448, 40, 157]);
  // everything, by status: finished Yangi and Muddati o'tgan apart
  await x.post(b, '/api/erp/docs', { type: 'inventory', mode: 'partial', post: true, charges: [], surplusCosts: { [p.q]: 9000, [p.lab]: 50 }, lines: [
    { productId: p.g, status: 'new', qty: 148 }, { productId: p.g, status: 'expired', qty: 5 }, { productId: p.q, qty: 45 }, { productId: p.lab, status: 'washed', qty: 10 }, { productId: p.milk, qty: 190 }] });
  const g = (await x.get(b, '/api/erp/stock')).rows.find((r) => r.product_id === p.g);
  assert.deepEqual([g.qty, g.expired_qty], [153, 5]);
  assert.deepEqual([x.qty(p.q), x.qty(p.milk)], [45, 190]);
  assert.equal((await x.get(b, '/api/erp/stock')).rows.find((r) => r.product_id === p.lab).washed_qty, 10);
  // the whole stock, nothing counted but one line: the rest goes to zero
  await x.post(b, '/api/erp/docs', { type: 'inventory', mode: 'full', post: true, charges: [], lines: [{ productId: p.milk, qty: 190 }] });
  assert.deepEqual(Object.values(p).map(x.qty), [190, 0, 0, 0, 0, 0]);
});

test('Purchases, write-offs and the till work from the common stock without naming a place', async () => {
  const x = await world();
  const { app, db, b, T, p } = x;
  await x.on();
  const v = await x.post(b, '/api/erp/supply/suppliers', { name: 'Idishchi' }).catch(() => null);
  const vendorId = v?.id ?? Number(db.prepare("INSERT INTO vendors (name) VALUES ('Idishchi')").run().lastInsertRowid);
  await x.post(b, '/api/erp/supply/purchases', { vendorId, lines: [{ productId: p.jar, qty: 100, price: 900 }, { productId: p.dry, qty: 50, price: 3 }] });
  assert.deepEqual([x.qty(p.jar), x.qty(p.dry)], [600, 1050]);
  assert.ok((await x.get(b, '/api/erp/stock')).rows.every((r) => r.holder_name === 'Umumiy qoldiq'));
  // a write-off with no place: each product from where it lies
  const d = await x.post(T.keep, '/api/erp/docs', { type: 'writeoff', reasonId: x.reason, lines: [{ productId: p.g, qty: 3, pack: 'with' }, { productId: p.jar, qty: 5 }, { productId: p.milk, qty: 10 }] });
  assert.deepEqual([x.qty(p.g), x.qty(p.jar), x.qty(p.milk)], [104, 595, 190]);
  await x.ok(call(app, 'POST', `/api/erp/docs/${d.id}/cancel`, b, { reason: 'xato' }), 'cancel');
  assert.deepEqual([x.qty(p.g), x.qty(p.jar), x.qty(p.milk)], [107, 600, 200]);
  assert.deepEqual(await x.get(b, '/api/erp/common/missing'), []);
});

test('Goods taken from a stage before the switch, cancelled after it: they come back into the common stock', async () => {
  const x = await world();
  const { app, db, b, p, S } = x;
  await x.post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: S.pour }, lines: [{ productId: p.g, qty: 11, unitCost: 5000 }] });
  const d = await x.post(b, '/api/erp/docs', { type: 'writeoff', from: { warehouseId: S.pour }, reasonId: x.reason, lines: [{ productId: p.g, qty: 11, pack: 'with' }] });
  await x.on();
  const v = x.value();
  await x.ok(call(app, 'POST', `/api/erp/docs/${d.id}/cancel`, b, { reason: 'xato' }), 'cancel');
  const rows = (await x.get(b, '/api/erp/stock')).rows.filter((r) => r.product_id === p.g);
  assert.deepEqual(rows.map((r) => [r.holder_name, r.qty, r.expired_qty]), [['Umumiy qoldiq', 118, 7]]);
  assert.equal(x.value(), v + 55000);
  assert.equal(db.prepare('SELECT COALESCE(SUM(qty), 0) q FROM stock_moves WHERE warehouse_id = ?').get(S.pour).q, 0);
});

test('What the pourer and the packer take from the stock is counted in the common stock, never below zero at their stage; the old minuses move there', async () => {
  const x = await world();
  const { app, db, b, T, S, p, u } = x;
  await x.on();
  await x.ok(call(app, 'PUT', `/api/erp/prod/stages/${S.pack}`, b, { keepers: [u.pour] }), 'packer');
  const P = async (o) => (await x.post(b, '/api/erp/products', o)).id;
  const at = (wh, pid) => db.prepare('SELECT ROUND(COALESCE(SUM(qty), 0), 3) q FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(wh, pid).q;
  const make = async (code, units) => {
    // no technologist on its map: the quyma comes from the stock
    const g = await P({ name: `Tvorog ${code}`, kind: 'finished', unit: 'dona', netto_g: 400 });
    await x.ok(call(app, 'PUT', `/api/erp/prod/map/${g}`, b, { packId: p.jar, stages: [{ stageId: S[code], fillId: p.q }, { stageId: S.finished }] }), 'map');
    const card = await x.post(T.pour, '/api/erp/prod/batches', { stageId: S[code], productId: g, units });
    await x.post(T.keep, `/api/erp/prod/batches/${card.id}/accept`, { qty: units });
    assert.equal(x.qty(g), units);
    assert.equal(at(S[code], p.q), 0, `${code}: nothing at the stage`);
  };
  await make('pack', 50); // 20 of 60 kg
  assert.equal(at(S.produce, p.q), 40);
  await make('pour', 125); // 50 kg, 40 there: below zero in the common stock
  assert.equal(at(S.produce, p.q), -10);
  const rows = async () => (await x.get(b, '/api/erp/stock')).rows.filter((r) => r.product_id === p.q).map((r) => [r.holder_name, r.qty]);
  assert.deepEqual(await rows(), [['Umumiy qoldiq', -10]]);

  // the old way: the minus stood at the packer's stage while the stock had some
  db.prepare("UPDATE stock_moves SET warehouse_id = ? WHERE product_id = ? AND kind = 'consume' AND lot_id IS NULL").run(S.pack, p.q);
  db.prepare('UPDATE neg_links SET warehouse_id = ? WHERE product_id = ?').run(S.pack, p.q);
  await x.post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: S.produce }, lines: [{ productId: p.q, qty: 7, unitCost: 10000 }] });
  assert.deepEqual([at(S.pack, p.q), at(S.produce, p.q)], [-10, 7]);
  const v = x.value(); const pnl = db.prepare('SELECT COUNT(*) n, SUM(amount) a FROM pnl_entries').get();
  const { gatherStageMinus } = await import('../src/erp/common.js');
  assert.equal(gatherStageMinus(db).length, 1);
  assert.deepEqual(await rows(), [['Umumiy qoldiq', -3]]);
  assert.deepEqual([at(S.pack, p.q), x.value()], [0, v]);
  assert.deepEqual(db.prepare('SELECT COUNT(*) n, SUM(amount) a FROM pnl_entries').get(), pnl);
  assert.equal(db.prepare('SELECT ROUND(SUM(open_qty), 3) q FROM neg_links WHERE warehouse_id = ? AND product_id = ?').get(S.produce, p.q).q, 3);
  assert.deepEqual(gatherStageMinus(db), [], 'nothing left to move');
});

test("A product's card in the common stock: Partiya, sale, Yaroqsiz apart; inner moves are not shown", async () => {
  const x = await world();
  const { app, db, b, T, S, p } = x;
  await x.on();
  const recipe = db.prepare('SELECT recipe_id FROM product_stages WHERE product_id = ? AND stage_id = ?').get(p.g, S.pour).recipe_id;
  const lineId = db.prepare('SELECT id FROM recipe_lines WHERE recipe_id = ? AND product_id = ?').get(recipe, p.q).id;
  const card = await x.post(T.pour, '/api/erp/prod/batches', { stageId: S.pour, productId: p.g, units: 50, lines: [{ lineId, productId: p.q, qty: 20 }] });
  await x.post(T.keep, `/api/erp/prod/batches/${card.id}/accept`, { qty: 50 });
  const get = (id, q = '') => x.get(T.keep, `/api/erp/stock/product/${id}?${q}`);
  for (const [id, part] of [[p.g, 'good'], [p.g, 'expired'], [p.jar, 'good'], [p.q, 'good'], [p.lab, 'good']]) {
    const c = await get(id, `part=${part}`);
    assert.equal(c.after, c.qty, `${id} ${part}`);
    assert.equal(Math.round((c.before + c.in - c.out) * 1000), Math.round(c.after * 1000));
  }
  const g = await get(p.g); const made = g.rows.find((r) => r.title === 'Ishlab chiqarildi');
  assert.deepEqual([g.qty, made.qty, /^Partiya P-/.test(made.who)], [150, 50, true]);
  assert.equal((await get(p.g, 'part=expired')).qty, 7);
  const jar = (await get(p.jar)).rows.find((r) => r.qty === -50);
  assert.match(jar.title, /sarflandi/); assert.match(jar.who, /Qatiq 400 g/);
  assert.equal((await call(app, 'GET', '/api/erp/stock/product/99999', b)).status, 400);
});
