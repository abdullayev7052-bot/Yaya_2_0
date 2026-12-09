import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync, brotliDecompressSync } from 'node:zlib';
import { setup, call, boss } from './helpers.js';

// Savdo oynasi sozlamalari, "To'kilgan" → Kompaniya, inventarizatsiya by warehouse and status, Ko'chirish,
// compression of answers.
async function base() {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const post = (url, body, what) => ok(call(app, 'POST', url, b, body), what ?? url);
  const W = async (body) => (await post('/api/erp/warehouses', body)).id;
  const wh = { fin: db.prepare("SELECT id FROM warehouses WHERE stage_code = 'finished'").get().id, pack: await W({ name: 'Idish ombori', kind: 'pack' }) };
  db.prepare('UPDATE warehouses SET allow_negative = 0 WHERE id = ?').run(wh.fin); // as the old separate warehouse
  await ok(call(app, 'PUT', '/api/erp/settings/washed-warehouse', b, { warehouseId: wh.pack }), 'washed wh');
  const P = async (body) => (await post('/api/erp/products', body)).id;
  const p = {
    jar: await P({ name: 'V idish', kind: 'pack', unit: 'dona' }),
    qatiq: await P({ name: 'Qatiq', kind: 'finished', unit: 'dona' }),
    ayron: await P({ name: 'Ayron', kind: 'finished', unit: 'dona' }),
  };
  await post('/api/erp/docs', { type: 'opening', to: { warehouseId: wh.fin }, lines: [{ productId: p.qatiq, qty: 20, unitCost: 5000 }, { productId: p.ayron, qty: 10, unitCost: 3000 }] });
  await post('/api/erp/docs', { type: 'opening', to: { warehouseId: wh.pack }, lines: [{ productId: p.jar, qty: 100, unitCost: 800 }] });
  const bal = (w, pid) => db.prepare('SELECT COALESCE(ROUND(SUM(qty), 3), 0) q FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(w, pid).q;
  return { app, db, b, ok, post, wh, p, bal };
}

test('Savdo oynasi: layout, tile size and product order are saved and the till lists products in that order', async () => {
  const { app, b, ok, p } = await base();
  const v0 = await ok(call(app, 'GET', '/api/erp/sales/pos-view', b), 'view');
  assert.equal(v0.view.layout, 'grid');
  assert.equal(v0.view.size, 'm');
  assert.ok(v0.products.some((x) => x.id === p.ayron));
  assert.equal((await call(app, 'PUT', '/api/erp/sales/pos-view', b, { layout: 'diagonal' })).status, 400);
  const v = await ok(call(app, 'PUT', '/api/erp/sales/pos-view', b, { layout: 'rows', size: 'xl', photos: false, order: [p.qatiq, p.ayron] }), 'save');
  assert.deepEqual([v.layout, v.size, v.photos, v.stock], ['rows', 'xl', false, true]);
  const till = await ok(call(app, 'GET', '/api/erp/sales/pos/view', b), 'till view');
  assert.equal(till.layout, 'rows');
  const names = (await ok(call(app, 'GET', '/api/erp/sales/pos-view', b), 'view')).products.map((x) => x.id);
  assert.deepEqual(names.slice(0, 2), [p.qatiq, p.ayron], 'ordered first');
  await ok(call(app, 'PUT', '/api/erp/sales/pos-view', b, { order: [p.ayron] }), 'reorder');
  assert.equal((await ok(call(app, 'GET', '/api/erp/sales/pos-view', b), 'view')).products[0].id, p.ayron);
});

test("staff reason 'To'kilgan': Kompaniya goes to the company, a person to that person", async () => {
  const { db, post, wh, p } = await base();
  assert.equal(db.prepare("SELECT COUNT(*) n FROM stock_reasons WHERE name LIKE '%xodim aybi%'").get().n, 0, 'renamed');
  const r = db.prepare("SELECT id FROM stock_reasons WHERE name = 'To''kilgan'").get().id;
  const loss = () => db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM pnl_entries WHERE code = 'writeoff'").get().a;
  const staff = () => db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM party_entries WHERE party_type = 'staff' AND kind = 'writeoff'").get().a;
  await post('/api/erp/docs', { type: 'writeoff', from: { warehouseId: wh.fin }, reasonId: r, chargeCompany: true, lines: [{ productId: p.ayron, qty: 1 }] }, 'company');
  assert.equal(loss(), 3000);
  assert.equal(staff(), 0);
  const u = db.prepare("SELECT id FROM users WHERE login = 'store'").get().id;
  await post('/api/erp/docs', { type: 'writeoff', from: { warehouseId: wh.fin }, reasonId: r, chargeUserId: u, lines: [{ productId: p.ayron, qty: 1 }] }, 'person');
  assert.equal(loss(), 3000);
  assert.ok(Math.abs(staff()) === 3000);
});

const washedQty = (db, w, pid) => db.prepare("SELECT COALESCE(ROUND(SUM(m.qty), 3), 0) q FROM stock_moves m JOIN lots l ON l.id = m.lot_id WHERE m.warehouse_id = ? AND m.product_id = ? AND l.status = 'washed'").get(w, pid).q;

test("inventory: one warehouse per count; each line by status (Yangi / Yuvilgan / Muddati o'tgan)", async () => {
  const { app, db, b, ok, post, wh, p, bal } = await base();
  const parties = () => db.prepare('SELECT COUNT(*) n, COALESCE(SUM(amount), 0) a FROM party_entries').get();
  const before = parties();
  // no warehouse (an old app; the admin keeps none) → refused; a production stage is not counted
  assert.equal((await call(app, 'POST', '/api/erp/docs', b, { type: 'inventory', to: 'auto', lines: [{ productId: p.qatiq, qty: 18 }] })).status, 400);
  const pour = db.prepare("SELECT id FROM warehouses WHERE stage_code = 'pour'").get().id;
  assert.equal((await call(app, 'POST', '/api/erp/docs', b, { type: 'inventory', to: { warehouseId: pour }, lines: [{ productId: p.jar, qty: 1 }] })).status, 400);
  // Idish ombori: 100 new jars on the books; counted 95 new + 7 washed
  const d = await post('/api/erp/docs', { type: 'inventory', to: { warehouseId: wh.pack }, lines: [{ productId: p.jar, qty: 95, status: 'new' }, { productId: p.jar, qty: 7, status: 'washed' }] }, 'count');
  assert.equal(d.status, 'draft');
  assert.equal(d.to_name, 'Idish ombori');
  assert.deepEqual(d.lines.map((l) => [l.status, l.qty]), [['new', 95], ['washed', 7]]);
  const pv = await ok(call(app, 'GET', `/api/erp/docs/${d.id}/preview`, b), 'preview');
  assert.deepEqual(pv.lines.map((l) => [l.status, l.book, l.diff]), [['new', 100, -5], ['washed', 0, 7]]);
  await post(`/api/erp/docs/${d.id}/post`, { charges: [], surplusCosts: { [`${p.jar}:washed`]: 600 } }, 'post');
  assert.deepEqual([bal(wh.pack, p.jar), washedQty(db, wh.pack, p.jar)], [102, 7]);
  // the same product and status twice → refused
  assert.equal((await call(app, 'POST', '/api/erp/docs', b, { type: 'inventory', to: { warehouseId: wh.pack }, lines: [{ productId: p.jar, qty: 1 }, { productId: p.jar, qty: 2, status: 'new' }] })).status, 400);
  // a second count of washed ones only touches the washed ones
  const w2 = await post('/api/erp/docs', { type: 'inventory', to: { warehouseId: wh.pack }, lines: [{ productId: p.jar, qty: 4, status: 'washed' }] }, 'washed count');
  await post(`/api/erp/docs/${w2.id}/post`, { charges: [] }, 'post washed');
  assert.deepEqual([bal(wh.pack, p.jar), washedQty(db, wh.pack, p.jar)], [99, 4]);
  // Tayyor mahsulot ombori: finished goods only "Yangi"
  assert.equal((await call(app, 'POST', '/api/erp/docs', b, { type: 'inventory', to: { warehouseId: wh.fin }, lines: [{ productId: p.qatiq, qty: 1, status: 'expired' }] })).status, 400);
  // full mode there: what was not counted becomes zero; the jars elsewhere stay
  const f = await post('/api/erp/docs', { type: 'inventory', to: { warehouseId: wh.fin }, mode: 'full', lines: [{ productId: p.qatiq, qty: 18 }] }, 'full');
  await post(`/api/erp/docs/${f.id}/post`, { charges: [] }, 'post full');
  assert.deepEqual([bal(wh.fin, p.qatiq), bal(wh.fin, p.ayron), bal(wh.pack, p.jar)], [18, 0, 99]);
  // Vozvrat ombori: finished goods only "Muddati o'tgan"; a surplus comes in as such
  const ret = db.prepare("SELECT id FROM warehouses WHERE stage_code = 'returns'").get().id;
  assert.equal((await call(app, 'POST', '/api/erp/docs', b, { type: 'inventory', to: { warehouseId: ret }, lines: [{ productId: p.qatiq, qty: 2, status: 'new' }] })).status, 400);
  const r = await post('/api/erp/docs', { type: 'inventory', to: { warehouseId: ret }, lines: [{ productId: p.qatiq, qty: 2 }] }, 'returns count');
  assert.equal(r.lines[0].status, 'expired');
  await post(`/api/erp/docs/${r.id}/post`, { charges: [], surplusCosts: { [p.qatiq]: 1000 } }, 'post returns');
  assert.equal(db.prepare("SELECT l.status FROM stock_moves m JOIN lots l ON l.id = m.lot_id WHERE m.warehouse_id = ? AND m.product_id = ? AND m.qty > 0 ORDER BY m.id DESC LIMIT 1").get(ret, p.qatiq).status, 'expired');
  // no balance of anyone changed (the shortages went to the company)
  assert.deepEqual(parties(), before);
});

test("Ko'chirish (admin): warehouse → warehouse at once, cost and status kept; stages, Vozvrat and expired-in-Tayyor refused", async () => {
  const { app, db, b, ok, post, wh, p, bal } = await base();
  const w2 = (await post('/api/erp/warehouses', { name: 'Ikkinchi ombor' })).id;
  const cost = (w, pid) => db.prepare('SELECT COALESCE(ROUND(SUM(cost), 2), 0) c FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(w, pid).c;
  const d = await post('/api/erp/docs', { type: 'transfer', direct: true, from: { warehouseId: wh.pack }, to: { warehouseId: w2 }, lines: [{ productId: p.jar, qty: 30 }] }, 'move');
  assert.equal(d.status, 'posted');
  assert.equal(d.type_label, "Ko'chirish");
  assert.deepEqual([bal(wh.pack, p.jar), bal(w2, p.jar), cost(w2, p.jar)], [70, 30, 24000]);
  // a production stage is not a place to move to / from
  const pour = db.prepare("SELECT id FROM warehouses WHERE stage_code = 'pour'").get().id;
  assert.equal((await call(app, 'POST', '/api/erp/docs', b, { type: 'transfer', direct: true, from: { warehouseId: wh.pack }, to: { warehouseId: pour }, lines: [{ productId: p.jar, qty: 1 }] })).status, 400);
  // finished goods: out of the Tayyor mahsulot ombori to another warehouse is fine, never into the Vozvrat ombori
  const ret = db.prepare("SELECT id FROM warehouses WHERE stage_code = 'returns'").get().id;
  assert.equal((await call(app, 'POST', '/api/erp/docs', b, { type: 'transfer', direct: true, from: { warehouseId: wh.fin }, to: { warehouseId: ret }, lines: [{ productId: p.qatiq, qty: 1 }] })).status, 400);
  await post('/api/erp/docs', { type: 'transfer', direct: true, from: { warehouseId: wh.fin }, to: { warehouseId: w2 }, lines: [{ productId: p.qatiq, qty: 5 }] }, 'fin out');
  assert.deepEqual([bal(wh.fin, p.qatiq), bal(w2, p.qatiq)], [15, 5]);
  // expired goods in an ordinary warehouse may not go to the Tayyor mahsulot ombori
  const c = await post('/api/erp/docs', { type: 'inventory', to: { warehouseId: w2 }, lines: [{ productId: p.qatiq, qty: 2, status: 'expired' }] }, 'expired count');
  await post(`/api/erp/docs/${c.id}/post`, { charges: [], surplusCosts: { [`${p.qatiq}:expired`]: 1000 } }, 'post expired');
  assert.equal((await call(app, 'POST', '/api/erp/docs', b, { type: 'transfer', direct: true, from: { warehouseId: w2 }, to: { warehouseId: wh.fin }, lines: [{ productId: p.qatiq, qty: 2, status: 'expired' }] })).status, 400);
  // more than there is of a status → refused
  assert.equal((await call(app, 'POST', '/api/erp/docs', b, { type: 'transfer', direct: true, from: { warehouseId: w2 }, to: { warehouseId: wh.pack }, lines: [{ productId: p.qatiq, qty: 3, status: 'expired' }] })).status, 400);
  // the new ones go back; the expired stay
  await post('/api/erp/docs', { type: 'transfer', direct: true, from: { warehouseId: w2 }, to: { warehouseId: wh.fin }, lines: [{ productId: p.qatiq, qty: 5, status: 'new' }] }, 'back');
  assert.deepEqual([bal(wh.fin, p.qatiq), bal(w2, p.qatiq)], [20, 2]);
});

test('answers are compressed for clients that accept it', async () => {
  const { app, b } = await base();
  const plain = await app.inject({ method: 'GET', url: '/api/erp/products', headers: b });
  assert.equal(plain.headers['content-encoding'], undefined);
  const gz = await app.inject({ method: 'GET', url: '/api/erp/products', headers: { ...b, 'accept-encoding': 'gzip' } });
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.deepEqual(JSON.parse(gunzipSync(gz.rawPayload).toString()), JSON.parse(plain.payload));
  const br = await app.inject({ method: 'GET', url: '/api/erp/products', headers: { ...b, 'accept-encoding': 'gzip, deflate, br' } });
  assert.equal(br.headers['content-encoding'], 'br');
  assert.deepEqual(JSON.parse(brotliDecompressSync(br.rawPayload).toString()), JSON.parse(plain.payload));
});
