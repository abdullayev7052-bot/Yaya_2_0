import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';

// Yaroqli / Yaroqsiz qayta ishlash: expired products from Vozvrat ombori are taken apart —
// containers and labels back "Yuvilgan" at the last purchase price, the rest of the cost
// becomes the "Qayta ishlangan" product on the Tex karta (kg by netto). Losses go to a
// company expense or to a chosen staff member, never onto the kg product.
async function base() {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const post = (h, url, body, what) => ok(call(app, 'POST', url, h, body), what ?? url);
  const W = async (body) => (await post(b, '/api/erp/warehouses', body)).id;
  const wh = { pack: await W({ name: 'Idish ombori', kind: 'pack' }) };
  await ok(call(app, 'PUT', '/api/erp/settings/washed-warehouse', b, { warehouseId: wh.pack }), 'washed wh');
  const P = async (body) => (await post(b, '/api/erp/products', body)).id;
  const p = {
    jar: await P({ name: '5% idish', kind: 'pack', unit: 'dona' }),
    label: await P({ name: 'Etiketka', kind: 'label', unit: 'dona' }),
    qatiq: await P({ name: 'Qatiq 5% 400 g', kind: 'finished', unit: 'dona', netto_g: 400 }),
    ayran: await P({ name: 'Ayron 1 l', kind: 'finished', unit: 'dona', netto_g: 1000 }),
    suzma: await P({ name: 'Suzma 5%', kind: 'recycled', unit: 'kg' }),
    sour: await P({ name: 'Achigan qatiq', kind: 'recycled', unit: 'kg' }),
  };
  const stages = await ok(call(app, 'GET', '/api/erp/prod/stages', b), 'stages');
  const S = Object.fromEntries(stages.map((s) => [s.code, s.id]));
  // the last purchases: container 800, label 260
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: wh.pack }, lines: [{ productId: p.jar, qty: 100, unitCost: 800 }, { productId: p.label, qty: 100, unitCost: 260 }] });
  // 10 expired qatiq (6000 each) and 5 ayron (9000) wait in Vozvrat
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: S.returns }, lines: [{ productId: p.qatiq, qty: 10, unitCost: 6000 }, { productId: p.ayran, qty: 5, unitCost: 9000 }] });
  const bal = (w, pid) => db.prepare('SELECT COALESCE(ROUND(SUM(qty), 3), 0) q, COALESCE(ROUND(SUM(cost), 2), 0) c FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(w, pid);
  const washed = (w, pid) => db.prepare("SELECT COALESCE(ROUND(SUM(m.qty), 3), 0) q FROM stock_moves m JOIN lots l ON l.id = m.lot_id WHERE m.warehouse_id = ? AND m.product_id = ? AND l.status = 'washed'").get(w, pid).q;
  // Sozlamalar → "Qayta ishlangan mahsulot ombori"
  const recHome = async () => {
    wh.rec = (await post(b, '/api/erp/warehouses', { name: 'Qayta ishlangan', kind: 'recycle' })).id;
    await ok(call(app, 'PUT', '/api/erp/settings/recycled-warehouse', b, { warehouseId: wh.rec }), 'rec wh');
  };
  return { app, db, b, ok, post, wh, p, S, bal, washed, recHome };
}

test('Yaroqli qayta ishlash: 10 × qatiq → containers and labels back washed, 4 kg suzma at 12 350; less kg → dearer kg, same total; cancel', async () => {
  const { app, db, b, ok, post, wh, p, S, bal, washed, recHome } = await base();
  // the Tex karta: the two stages after Vozvrat, each naming its recycled product
  const tex = await ok(call(app, 'GET', `/api/erp/prod/tex/${p.qatiq}`, b), 'tex');
  assert.ok(tex.stages.find((s) => s.code === 'reprocess_bad')?.reprocess, 'Yaroqsiz qayta ishlash stage exists');
  assert.deepEqual(tex.recycled.map((x) => x.id).sort(), [p.suzma, p.sour].sort());
  assert.equal((await call(app, 'PUT', `/api/erp/prod/map/${p.qatiq}`, b, { stages: [{ stageId: S.reprocess_ok }] })).status, 400, 'a recycled product must be chosen');
  assert.equal((await call(app, 'PUT', `/api/erp/prod/map/${p.qatiq}`, b, { stages: [{ stageId: S.reprocess_ok, fillId: p.jar }] })).status, 400, 'only a "Qayta ishlangan" product');
  for (const pid of [p.qatiq, p.ayran]) {
    await ok(call(app, 'PUT', `/api/erp/prod/map/${pid}`, b, { packId: p.jar, labelId: p.label,
      stages: [{ stageId: S.finished }, { stageId: S.returns }, { stageId: S.reprocess_ok, fillId: p.suzma }, { stageId: S.reprocess_bad, fillId: p.sour }] }), 'map');
  }
  // the finished-goods stage never offers its goods on to Vozvrat
  const board = await ok(call(app, 'GET', '/api/erp/prod/stages/board?all=1', b), 'board').catch(() => null);
  if (board) assert.ok(!board.find((s) => s.stage_code === 'returns')?.waiting?.length);

  // no warehouse for "Qayta ishlangan" yet: shown but not ready
  let prods = await ok(call(app, 'GET', `/api/erp/prod/reprocess/products?stageId=${S.reprocess_ok}`, b), 'products');
  assert.match(prods.find((x) => x.id === p.qatiq).why, /Qayta ishlangan mahsulot ombori/);
  await recHome();
  prods = await ok(call(app, 'GET', `/api/erp/prod/reprocess/products?stageId=${S.reprocess_ok}`, b), 'products 2');
  assert.deepEqual(prods.map((x) => [x.name, x.qty, x.ready, x.fill]), [['Ayron 1 l', 5, true, 'Suzma 5%'], ['Qatiq 5% 400 g', 10, true, 'Suzma 5%']]);

  // 1. Boshlash: more than Vozvrat holds is refused; then all 10 qatiq + 2 ayron move to the stage
  assert.equal((await call(app, 'POST', '/api/erp/prod/reprocess', b, { stageId: S.reprocess_ok, lines: [{ productId: p.qatiq, qty: 11 }] })).status, 400);
  const d = await post(b, '/api/erp/prod/reprocess', { stageId: S.reprocess_ok, lines: [{ productId: p.qatiq, qty: 10 }, { productId: p.ayran, qty: 2 }] });
  assert.equal(d.phase, 'open');
  assert.deepEqual([bal(S.returns, p.qatiq).q, bal(S.reprocess_ok, p.qatiq).q, bal(S.returns, p.ayran).q], [0, 10, 3]);
  const q = d.products.find((x) => x.product_id === p.qatiq);
  assert.deepEqual([q.expect.pack.qty, q.expect.label.qty, q.expect.kg, q.expect.fill], [10, 10, 4, 'Suzma 5%']);
  assert.equal((await ok(call(app, 'GET', '/api/erp/prod/reprocess?phase=open', b), 'open')).length, 1);

  // 2. Yakunlash: qatiq as suggested; ayron gives only 1.8 kg
  const a = d.products.find((x) => x.product_id === p.ayran);
  const f = await post(b, `/api/erp/prod/reprocess/${d.id}/finish`, { lines: [{ lineId: q.line_id }, { lineId: a.line_id, kg: 1.8 }] });
  assert.equal(f.phase, 'done');
  // 60 000 − 10 × 800 − 10 × 260 = 49 400 for 4 kg → 12 350 / kg
  assert.deepEqual(f.products.find((x) => x.product_id === p.qatiq).fill[0], { product_id: p.suzma, product: 'Suzma 5%', unit: 'kg', qty: 4, unit_cost: 12350, cost: 49400, expected: 4 });
  // ayron: 18 000 − 2 × 1060 = 15 880 for 1.8 kg (not 2): the total stays, the kg is dearer; costed apart from the qatiq
  assert.equal(f.products.find((x) => x.product_id === p.ayran).fill[0].cost, 15880);
  assert.deepEqual(bal(wh.rec, p.suzma), { q: 5.8, c: 65280 });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM lots WHERE product_id = ?').get(p.suzma).n, 2, 'one lot per product');
  assert.deepEqual([washed(wh.pack, p.jar), washed(wh.pack, p.label)], [12, 12]);
  assert.equal(bal(wh.pack, p.jar).c, 100 * 800 + 12 * 800, 'the container keeps its last price');
  assert.equal(bal(S.reprocess_ok, p.qatiq).q, 0);
  // only once: sent again (the app's offline queue) it answers the finished one and changes nothing
  const again = await call(app, 'POST', `/api/erp/prod/reprocess/${d.id}/finish`, b, { lines: [] });
  assert.equal(again.status, 200);
  assert.equal(again.body.phase, 'done');
  assert.deepEqual(bal(wh.rec, p.suzma), { q: 5.8, c: 65280 }, 'nothing booked twice');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM lots WHERE product_id = ?').get(p.suzma).n, 2);

  // the generic cancel refuses; the reprocess cancel reverses everything
  assert.equal((await call(app, 'POST', `/api/erp/docs/${d.id}/cancel`, b, { reason: 'x' })).status, 400);
  const c = await post(b, `/api/erp/prod/reprocess/${d.id}/cancel`, { reason: 'Xato' });
  assert.equal(c.phase, 'cancelled');
  assert.deepEqual([bal(S.returns, p.qatiq), bal(wh.rec, p.suzma).q, washed(wh.pack, p.jar)], [{ q: 10, c: 60000 }, 0, 0]);
});

test('Yaroqsiz qayta ishlash: lost containers and labels — company expense or the chosen staff member; the kg cost does not rise; a started one cancels back', async () => {
  const { app, db, b, ok, post, wh, p, S, bal, washed, recHome } = await base();
  await ok(call(app, 'PUT', `/api/erp/prod/map/${p.qatiq}`, b, { packId: p.jar, labelId: p.label,
    stages: [{ stageId: S.returns }, { stageId: S.reprocess_bad, fillId: p.sour }] }), 'map');
  await recHome();
  // not on the Yaroqli stage for this product
  assert.equal((await call(app, 'POST', '/api/erp/prod/reprocess', b, { stageId: S.reprocess_ok, lines: [{ productId: p.qatiq, qty: 1 }] })).status, 400);
  // a reprocessor (prod.reprocess) does it; costs never shown to them
  const uid = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)')
    .run('rep', 'Bobur', bcrypt.hashSync('pass1234', 4), roleIdByCode(db, 'reprocessor')).lastInsertRowid);
  ensureDeviceSlots(db, uid);
  const R = await login(app, 'rep', 'pass1234');
  assert.deepEqual((await ok(call(app, 'GET', '/api/erp/prod/reprocess/stages', R), 'stages')).map((s) => s.code), ['reprocess_ok', 'reprocess_bad']);
  // started, then cancelled: back to Vozvrat
  const x = await post(R, '/api/erp/prod/reprocess', { stageId: S.reprocess_bad, lines: [{ productId: p.qatiq, qty: 3 }] });
  await post(R, `/api/erp/prod/reprocess/${x.id}/cancel`, { reason: "Noto'g'ri tanlandi" });
  assert.deepEqual(bal(S.returns, p.qatiq), { q: 10, c: 60000 });

  const d = await post(R, '/api/erp/prod/reprocess', { stageId: S.reprocess_bad, lines: [{ productId: p.qatiq, qty: 10 }] });
  assert.equal(d.products[0].cost, undefined, 'staff never see costs');
  const reasons = await ok(call(app, 'GET', '/api/erp/reasons?section=reprocess', b), 'reasons');
  const broken = reasons.find((r) => r.name === 'Singan');
  const fault = await post(b, '/api/erp/reasons', { name: 'Xodim sindirdi', section: 'reprocess', effect: 'staff' }, 'staff reason');
  assert.equal((await call(app, 'POST', '/api/erp/reasons', b, { name: 'Tannarxga', section: 'reprocess', effect: 'cost' })).status, 400, 'never onto the cost');
  const line = d.products[0].line_id;
  // 8 containers back: 2 missing must be told; a staff reason needs the person
  const bad1 = await call(app, 'POST', `/api/erp/prod/reprocess/${d.id}/finish`, R, { lines: [{ lineId: line, packs: 8 }] });
  assert.match(bad1.body.error, /2 ta idish chiqmadi/);
  const bad2 = await call(app, 'POST', `/api/erp/prod/reprocess/${d.id}/finish`, R, { lines: [{ lineId: line, packs: 8, losses: [{ part: 'pack', reasonId: fault.id, qty: 2 }] }] });
  assert.match(bad2.body.error, /qaysi xodim/);
  const f = await post(R, `/api/erp/prod/reprocess/${d.id}/finish`, { lines: [{ lineId: line, packs: 8, labels: 9, kg: 3.5,
    losses: [{ part: 'pack', reasonId: broken.id, qty: 1 }, { part: 'pack', reasonId: fault.id, qty: 1, chargeUserId: uid }, { part: 'label', reasonId: broken.id, qty: 1 }] }] });
  assert.equal(f.phase, 'done');
  // the kg product: 60 000 − 10 × 1060 = 49 400 whatever was lost
  assert.deepEqual(bal(wh.rec, p.sour), { q: 3.5, c: 49400 });
  assert.deepEqual([washed(wh.pack, p.jar), washed(wh.pack, p.label)], [8, 9]);
  // one container to the staff member (800), one container + one label to the company (800 + 260)
  assert.equal(db.prepare("SELECT ROUND(SUM(amount), 2) a FROM party_entries WHERE party_type = 'staff' AND party_id = ? AND kind = 'reprocess'").get(uid).a, 800);
  assert.equal(db.prepare('SELECT ROUND(SUM(amount), 2) a FROM pnl_entries WHERE doc_id = ?').get(d.id).a, 1060);
  const full = await ok(call(app, 'GET', `/api/erp/prod/reprocess/${d.id}`, b), 'detail');
  assert.deepEqual(full.products[0].losses.map((l) => [l.part, l.reason, l.qty, l.charge_user]),
    [['pack', 'Singan', 1, null], ['pack', 'Xodim sindirdi', 1, 'Bobur'], ['label', 'Singan', 1, null]]);
  // a finished one: only a manager cancels it
  assert.equal((await call(app, 'POST', `/api/erp/prod/reprocess/${d.id}/cancel`, R, { reason: 'x' })).status, 403);
});

test('"Oxirgi ishlarim": the reprocessor sees their own works (begun or finished by them), never a cost; without 3.10 nothing', async () => {
  const { app, db, b, ok, post, p, S, recHome } = await base();
  await recHome();
  await ok(call(app, 'PUT', `/api/erp/prod/map/${p.qatiq}`, b, { packId: p.jar, labelId: p.label, stages: [{ stageId: S.finished }, { stageId: S.returns }, { stageId: S.reprocess_ok, fillId: p.suzma }] }), 'map');
  const worker = async (l, perms) => {
    const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id, permissions) VALUES (?, ?, ?, ?, ?)').run(l, l, bcrypt.hashSync('pass1234', 4), roleIdByCode(db, 'storekeeper'), JSON.stringify(perms)).lastInsertRowid);
    ensureDeviceSlots(db, id); return login(app, l, 'pass1234');
  };
  const T1 = await worker('rep1', ['prod.reprocess', 'prod.history_own']); const T2 = await worker('rep2', ['prod.reprocess', 'prod.history_own']); const T3 = await worker('rep3', ['prod.reprocess']);
  const mine = async (t) => (await ok(call(app, 'GET', '/api/erp/prod/journal/mine?all=1', t), 'mine')).reprocess;
  const d = await post(T1, '/api/erp/prod/reprocess', { stageId: S.reprocess_ok, lines: [{ productId: p.qatiq, qty: 4 }] });
  assert.deepEqual((await mine(T1)).map((x) => [x.id, x.phase]), [[d.id, 'open']]);
  assert.deepEqual(await mine(T2), []);
  await post(T2, `/api/erp/prod/reprocess/${d.id}/finish`, { lines: [{ lineId: d.products[0].line_id }] });
  for (const t of [T1, T2]) {
    const l = await mine(t);
    assert.deepEqual(l.map((x) => [x.id, x.phase, x.products[0].fill[0].qty]), [[d.id, 'done', 1.6]]);
    assert.ok(!/cost/.test(JSON.stringify(l)));
  }
  assert.equal((await call(app, 'GET', '/api/erp/prod/journal/mine?all=1', T3)).status, 403);
});
