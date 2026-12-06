import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync, brotliDecompressSync } from 'node:zlib';
import { setup, call, boss } from './helpers.js';

// Savdo oynasi sozlamalari, "To'kilgan" → Kompaniya, inventarizatsiya without a warehouse,
// compression of answers.
async function base() {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const post = (url, body, what) => ok(call(app, 'POST', url, b, body), what ?? url);
  const W = async (body) => (await post('/api/erp/warehouses', body)).id;
  const wh = { fin: await W({ name: 'Tayyor', kind: 'finished' }), pack: await W({ name: 'Idish ombori', kind: 'pack' }) };
  const types = (await ok(call(app, 'GET', '/api/erp/warehouse-types', b), 'types')).types;
  await ok(call(app, 'PATCH', `/api/erp/warehouse-types/${types.find((t) => t.product_kinds.includes('pack')).id}`, b, { warehouseId: wh.pack }), 'pack type');
  await ok(call(app, 'PATCH', `/api/erp/warehouse-types/${types.find((t) => t.product_kinds.includes('finished')).id}`, b, { warehouseId: wh.fin }), 'fin type');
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

test('inventory with no warehouse: each line is counted in its own product kind warehouse', async () => {
  const { app, b, ok, post, wh, p, bal } = await base();
  const d = await post('/api/erp/docs', { type: 'inventory', to: 'auto', lines: [{ productId: p.qatiq, qty: 18 }, { productId: p.jar, qty: 101 }] }, 'count');
  assert.equal(d.status, 'draft');
  assert.equal(d.to_name, "Har mahsulot o'z omborida");
  const pv = await ok(call(app, 'GET', `/api/erp/docs/${d.id}/preview`, b), 'preview');
  assert.deepEqual(pv.lines.map((l) => [l.product_id, l.diff]).sort((x, y) => x[0] - y[0]), [[p.jar, 1], [p.qatiq, -2]].sort((x, y) => x[0] - y[0]));
  await post(`/api/erp/docs/${d.id}/post`, { charges: [], surplusCosts: { [p.jar]: 800 } }, 'post');
  assert.deepEqual([bal(wh.fin, p.qatiq), bal(wh.pack, p.jar), bal(wh.fin, p.ayron)], [18, 101, 10]);
  // full mode: what was not counted in the counted warehouses becomes zero
  const f = await post('/api/erp/docs', { type: 'inventory', to: 'auto', mode: 'full', lines: [{ productId: p.qatiq, qty: 18 }] }, 'full');
  await post(`/api/erp/docs/${f.id}/post`, { charges: [] }, 'post full');
  assert.deepEqual([bal(wh.fin, p.ayron), bal(wh.pack, p.jar)], [0, 101], 'only the counted warehouse');
  // a product whose kind has no warehouse is refused
  const loose = (await post('/api/erp/products', { name: 'Boshqa', kind: 'semi', unit: 'kg' })).id;
  assert.equal((await call(app, 'POST', '/api/erp/docs', b, { type: 'inventory', to: 'auto', lines: [{ productId: loose, qty: 1 }] })).status, 400);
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
