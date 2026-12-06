import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss } from './helpers.js';

// Hisobdan chiqarish: a piece product "Idishsiz" gives its container and label back
// "Yuvilgan" at the last purchase price (as in Oxliq) and only the rest is written off;
// "Idishi bilan" (and an old client that does not say) writes off the whole cost.
async function base() {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const post = (url, body, what) => ok(call(app, 'POST', url, b, body), what ?? url);
  const W = async (body) => (await post('/api/erp/warehouses', body)).id;
  const wh = { fin: await W({ name: 'Tayyor', kind: 'finished' }), pack: await W({ name: 'Idish ombori', kind: 'pack' }) };
  const types = (await ok(call(app, 'GET', '/api/erp/warehouse-types', b), 'types')).types;
  await ok(call(app, 'PATCH', `/api/erp/warehouse-types/${types.find((t) => t.product_kinds.includes('pack')).id}`, b, { warehouseId: wh.pack }), 'pack type');
  const P = async (body) => (await post('/api/erp/products', body)).id;
  const p = {
    jar: await P({ name: 'V idish', kind: 'pack', unit: 'dona' }),
    label: await P({ name: 'Etiketka', kind: 'label', unit: 'dona' }),
    qatiq: await P({ name: 'Qatiq 400 g', kind: 'finished', unit: 'dona', netto_g: 400 }),
    siyro: await P({ name: 'Siyro', kind: 'semi', unit: 'kg' }),
  };
  await ok(call(app, 'PUT', `/api/erp/prod/map/${p.qatiq}`, b, { stages: [], packId: p.jar, labelId: p.label }), 'tex');
  await post('/api/erp/docs', { type: 'opening', to: { warehouseId: wh.fin }, lines: [{ productId: p.qatiq, qty: 20, unitCost: 5000 }, { productId: p.siyro, qty: 10, unitCost: 3000 }] });
  await post('/api/erp/docs', { type: 'opening', to: { warehouseId: wh.pack }, lines: [{ productId: p.jar, qty: 100, unitCost: 800 }, { productId: p.label, qty: 100, unitCost: 260 }] });
  const reason = Number(db.prepare("INSERT INTO stock_reasons (name, section) VALUES ('Tokildi', 'warehouse')").run().lastInsertRowid);
  const bal = (w, pid) => db.prepare('SELECT COALESCE(ROUND(SUM(qty), 3), 0) q, COALESCE(ROUND(SUM(cost), 2), 0) c FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(w, pid);
  const washed = (w, pid) => db.prepare("SELECT COALESCE(ROUND(SUM(m.qty), 3), 0) q FROM stock_moves m JOIN lots l ON l.id = m.lot_id WHERE m.warehouse_id = ? AND m.product_id = ? AND l.status = 'washed'").get(w, pid).q;
  const loss = () => db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM pnl_entries WHERE code = 'writeoff'").get().a;
  return { app, db, b, ok, post, wh, p, reason, bal, washed, loss };
}

test("Hisobdan chiqarish 'Idishsiz': container and label back washed at the last price, the rest written off; 'Idishi bilan' whole; cancel puts all back", async () => {
  const { app, db, b, ok, post, wh, p, reason, bal, washed, loss } = await base();
  const d = await post('/api/erp/docs', { type: 'writeoff', from: { warehouseId: wh.fin }, reasonId: reason,
    lines: [{ productId: p.qatiq, qty: 2, pack: 'without' }, { productId: p.qatiq, qty: 1, pack: 'with' }, { productId: p.siyro, qty: 1.5, pack: 'without' }] }, 'writeoff');
  // 2 qatiq without: 2×(5000 − 800 − 260) = 7 880; 1 with: 5 000; siyro (no container) whole: 4 500
  assert.equal(loss(), 7880 + 5000 + 4500);
  assert.deepEqual([bal(wh.fin, p.qatiq).q, bal(wh.fin, p.siyro).q], [17, 8.5]);
  assert.deepEqual(bal(wh.pack, p.jar), { q: 102, c: 100 * 800 + 1600 }, 'two jars back');
  assert.equal(washed(wh.pack, p.jar), 2);
  assert.equal(washed(wh.pack, p.label), 2);
  const det = await ok(call(app, 'GET', `/api/erp/docs/${d.id}`, b), 'detail');
  assert.equal(det.total_cost, 17380, 'the net written off');
  assert.ok(det.lines.some((l) => l.back && l.product_id === p.jar && l.qty === 2));
  assert.equal(det.lines.find((l) => l.product_id === p.siyro).pack, null, 'no container — whole');
  // cancelling reverses everything
  await post(`/api/erp/docs/${d.id}/cancel`, { reason: 'xato' }, 'cancel');
  assert.deepEqual([bal(wh.fin, p.qatiq).q, bal(wh.pack, p.jar).q, bal(wh.pack, p.label).q], [20, 100, 100]);
  assert.equal(loss(), 0);
  // an old client (no pack given) writes off whole, as before
  await post('/api/erp/docs', { type: 'writeoff', from: { warehouseId: wh.fin }, reasonId: reason, lines: [{ productId: p.qatiq, qty: 1 }] }, 'old');
  assert.equal(loss(), 5000);
  assert.equal(bal(wh.pack, p.jar).q, 100);
});

test("'Idishsiz' with a staff reason: the person pays only the rest", async () => {
  const { db, post, wh, p } = await base();
  const staffReason = Number(db.prepare("INSERT INTO stock_reasons (name, section, charge) VALUES ('Singan', 'warehouse', 'staff')").run().lastInsertRowid);
  const u = Number(db.prepare("INSERT INTO users (login, name, password_hash, permissions) VALUES ('w1', 'W1', 'x', '[]')").run().lastInsertRowid);
  const d = await post('/api/erp/docs', { type: 'writeoff', from: { warehouseId: wh.fin }, reasonId: staffReason, chargeUserId: u, lines: [{ productId: p.qatiq, qty: 1, pack: 'without' }] }, 'staff');
  const owed = db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM party_entries WHERE party_type = 'staff' AND party_id = ? AND doc_id = ?").get(u, d.id).a;
  assert.equal(owed, 5000 - 1060);
});
