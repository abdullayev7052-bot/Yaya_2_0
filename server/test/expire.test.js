import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, boss, login } from './helpers.js';
import { ensureDeviceSlots, grantExpire, roleIdByCode } from '../src/db/index.js';
import { stockReport } from '../src/erp/stock.js';

// "Yaroqsizga o'tkazish" (4.12): "Yangi" finished goods of the Tayyor mahsulot ombori whose date
// ran out go to the Vozvrat ombori at once, where they are "Muddati o'tgan". No reason, no note.
test("Yaroqsizga o'tkazish: finished goods move to the Vozvrat ombori as Muddati o'tgan", async () => {
  const { app, db, ids } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`); return r.body; };
  const post = (h, url, body, what) => ok(call(app, 'POST', url, h, body), what ?? url);
  const fin = (await post(b, '/api/erp/warehouses', { name: 'Tayyor', kind: 'finished', keepers: [ids.store] })).id;
  const pack = (await post(b, '/api/erp/warehouses', { name: 'Idish', kind: 'pack', keepers: [ids.store] })).id;
  const qatiq = (await post(b, '/api/erp/products', { name: 'Qatiq', kind: 'finished', unit: 'dona' })).id;
  const jar = (await post(b, '/api/erp/products', { name: 'Idish', kind: 'pack', unit: 'dona' })).id;
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: qatiq, qty: 20, unitCost: 5000 }] });
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: pack }, lines: [{ productId: jar, qty: 10, unitCost: 800 }] });
  const ret = db.prepare("SELECT id FROM warehouses WHERE stage_code = 'returns'").get().id;
  const bal = (w) => db.prepare('SELECT COALESCE(ROUND(SUM(qty), 3), 0) q FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(w, qatiq).q;

  const s = await login(app, 'store', 'store123');
  const view = await ok(call(app, 'GET', '/api/erp/stock/to-expired', s), 'view');
  assert.deepEqual(view.places.map((p) => [p.id, p.rows]), [[fin, [{ product_id: qatiq, qty: 20 }]]], 'only the finished warehouse, its Yangi pieces');

  const d = await post(s, '/api/erp/stock/to-expired', { uuid: 'e1', from: { warehouseId: fin }, lines: [{ productId: qatiq, qty: 5 }] }, 'move');
  assert.equal(d.status, 'posted');
  assert.equal(d.type_label, "Yaroqsizga o'tkazish");
  assert.deepEqual([bal(fin), bal(ret)], [15, 5]);
  const again = await post(s, '/api/erp/stock/to-expired', { uuid: 'e1', from: { warehouseId: fin }, lines: [{ productId: qatiq, qty: 5 }] }, 're-send');
  assert.equal(again.id, d.id, 'a re-send is the same document');
  assert.deepEqual([bal(fin), bal(ret)], [15, 5]);
  const row = (w) => stockReport(db, { holder: { warehouseId: w } }).find((r) => r.product_id === qatiq);
  assert.equal(row(ret).expired_qty, 5, "Muddati o'tgan in the Vozvrat ombori");
  assert.equal(row(fin).expired_qty, 0, 'what stayed is still Yangi');

  // refused: more than there is, not a finished product, not the finished warehouse
  assert.equal((await call(app, 'POST', '/api/erp/stock/to-expired', s, { from: { warehouseId: fin }, lines: [{ productId: qatiq, qty: 16 }] })).status, 400);
  assert.equal((await call(app, 'POST', '/api/erp/stock/to-expired', s, { from: { warehouseId: pack }, lines: [{ productId: jar, qty: 1 }] })).status, 400);
  assert.equal((await call(app, 'POST', '/api/erp/stock/to-expired', s, { from: { warehouseId: fin }, lines: [] })).status, 400);

  // only with 4.12 and for a place one keeps
  const add = (login, code) => { const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)').run(login, login, bcrypt.hashSync('pass1234', 4), roleIdByCode(db, code)).lastInsertRowid); ensureDeviceSlots(db, id); return id; };
  add('pour', 'pourer'); add('keep2', 'storekeeper');
  const pour = await login(app, 'pour', 'pass1234');
  assert.equal((await call(app, 'GET', '/api/erp/stock/to-expired', pour)).status, 403);
  const k2 = await login(app, 'keep2', 'pass1234');
  assert.deepEqual((await ok(call(app, 'GET', '/api/erp/stock/to-expired', k2), 'k2')).places, []);
  assert.equal((await call(app, 'POST', '/api/erp/stock/to-expired', k2, { from: { warehouseId: fin }, lines: [{ productId: qatiq, qty: 1 }] })).status, 403);

  // also from a place kept only partly ("Boshqa joyga o'tkazma"): no quantities shown, the move works
  const filial = (await post(b, '/api/erp/warehouses', { name: 'Filial', kind: 'general', keepers: [{ userId: ids.store, kind: 'partial', actions: ['transfer_out'] }] })).id;
  await post(b, '/api/erp/docs', { type: 'opening', to: { warehouseId: filial }, lines: [{ productId: qatiq, qty: 8, unitCost: 5000 }] });
  const v2 = await ok(call(app, 'GET', '/api/erp/stock/to-expired', s), 'view 2');
  assert.deepEqual(v2.places.map((p) => [p.id, p.rows]), [[fin, [{ product_id: qatiq, qty: 15 }]], [filial, [{ product_id: qatiq, qty: null }]]]);
  await post(s, '/api/erp/stock/to-expired', { from: { warehouseId: filial }, lines: [{ productId: qatiq, qty: 3 }] }, 'from partial');
  assert.deepEqual([bal(filial), bal(ret)], [5, 8]);
  assert.equal((await call(app, 'POST', '/api/erp/stock/to-expired', s, { from: { warehouseId: ret }, lines: [{ productId: qatiq, qty: 1 }] })).status, 403, 'never from the Vozvrat ombori');

  // cancelled like a hand-over: everything goes back
  await post(b, `/api/erp/docs/${d.id}/cancel`, { reason: 'xato' }, 'cancel');
  assert.deepEqual([bal(fin), bal(ret)], [20, 3]);
});

test('4.12 is switched on once for full keepers of a finished warehouse who may write off', async () => {
  const { app, db, ids } = setup();
  const b = await boss(app);
  const fin = (await call(app, 'POST', '/api/erp/warehouses', b, { name: 'Tayyor', kind: 'finished', keepers: [ids.store] })).body.id;
  assert.ok(fin);
  const set = (id, perms) => db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify(perms), id);
  set(ids.store, ['stock.writeoff']);
  set(ids.acc, ['stock.writeoff']); // writes off, keeps no finished warehouse
  db.prepare("DELETE FROM settings WHERE key = 'perm_expire_v1'").run();
  assert.equal(grantExpire(db), 1);
  const perms = (id) => JSON.parse(db.prepare('SELECT permissions FROM users WHERE id = ?').get(id).permissions);
  assert.ok(perms(ids.store).includes('stock.expire'));
  assert.ok(!perms(ids.acc).includes('stock.expire'));
  set(ids.store, ['stock.writeoff']);
  assert.equal(grantExpire(db), 0, 'only once');
});
