import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';

// Ta'minot: purchases to the one warehouse chosen for the document (FIFO lots), payments from
// several cashboxes, last price per supplier, returns to the supplier, cancelling.
async function base() {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const W = async (body) => (await ok(call(app, 'POST', '/api/erp/warehouses', b, body), 'wh')).id;
  const wh = { raw: await W({ name: 'Xomashyo ombori', kind: 'raw' }), pack: await W({ name: 'Idish ombori', kind: 'pack' }), label: null };
  wh.label = wh.pack; // bought into the same warehouse as the containers
  const P = async (body) => (await ok(call(app, 'POST', '/api/erp/products', b, body), 'product')).id;
  const p = { starter: await P({ name: 'Zakvaska', kind: 'raw', unit: 'g' }), jar: await P({ name: 'Idish 400', kind: 'pack', unit: 'dona' }), label: await P({ name: 'Etiketka', kind: 'label', unit: 'dona' }) };
  const v = (await ok(call(app, 'POST', '/api/erp/supply/vendors', b, { name: 'Jamshid aka', phone: '+998 90 757 00 07' }), 'vendor')).id;
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id;
  const seh = db.prepare("SELECT id FROM cashboxes WHERE kind = 'seh'").get().id;
  await ok(call(app, 'POST', '/api/erp/finance/cash-openings', b, { cashboxId: main, amount: 1000000 }), 'cash open');
  await ok(call(app, 'POST', '/api/erp/finance/cash-openings', b, { cashboxId: seh, amount: 100000 }), 'cash open seh');
  const qty = (w, pid) => db.prepare('SELECT COALESCE(SUM(qty), 0) q FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(w, pid).q;
  const cash = (id) => db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ?').get(id).a;
  return { app, db, b, ok, wh, p, v, main, seh, qty, cash };
}

test('purchase: the whole document to its one chosen warehouse (any product), payments from two cashboxes, debt, last price, cancel', async () => {
  const { app, db, b, ok, wh, p, v, main, seh, qty, cash } = await base();
  const meta = await ok(call(app, 'GET', `/api/erp/supply/meta?vendorId=${v}`, b), 'meta');
  assert.ok(!meta.products.some((x) => x.kind === 'milk' || x.kind === 'main_raw'), 'no milk');
  // no warehouse chosen → refused; a production stage is not a purchase place
  assert.equal((await call(app, 'POST', '/api/erp/supply/purchases', b, { vendorId: v, lines: [{ productId: p.jar, qty: 1, price: 800 }] })).status, 400);
  const pour = db.prepare("SELECT id FROM warehouses WHERE stage_code = 'pour'").get().id;
  assert.equal((await call(app, 'POST', '/api/erp/supply/purchases', b, { vendorId: v, warehouseId: pour, lines: [{ productId: p.jar, qty: 1, price: 800 }] })).status, 400);
  // too much from the seh cashbox
  assert.equal((await call(app, 'POST', '/api/erp/supply/purchases', b, { vendorId: v, warehouseId: wh.pack, lines: [{ productId: p.jar, qty: 10, price: 800 }], payments: [{ cashboxId: seh, amount: 200000 }] })).status, 400);
  const d = await ok(call(app, 'POST', '/api/erp/supply/purchases', b, { vendorId: v, warehouseId: wh.pack, lines: [
    { productId: p.jar, qty: 1000, price: 800 }, { productId: p.label, qty: 2000, price: 50 }, { productId: p.starter, qty: 500, price: 100 }],
  payments: [{ cashboxId: main, amount: 500000 }, { cashboxId: seh, amount: 50000 }] }), 'purchase');
  assert.equal(d.total, 800000 + 100000 + 50000);
  assert.equal(d.paid, 550000);
  assert.equal(d.balance_after, 400000, 'we owe the rest');
  assert.deepEqual([qty(wh.pack, p.jar), qty(wh.label, p.label), qty(wh.pack, p.starter), qty(wh.raw, p.starter)], [1000, 2000, 500, 0]);
  assert.equal(d.warehouse, 'Idish ombori');
  assert.deepEqual([cash(main), cash(seh)], [500000, 50000]);
  // FIFO: a second, dearer lot; the last price follows the latest purchase
  await ok(call(app, 'POST', '/api/erp/supply/purchases', b, { vendorId: v, warehouseId: wh.pack, lines: [{ productId: p.jar, qty: 100, price: 900 }] }), 'purchase 2');
  const m2 = await ok(call(app, 'GET', `/api/erp/supply/meta?vendorId=${v}`, b), 'meta2');
  assert.equal(m2.products.find((x) => x.id === p.jar).last_price, 900);
  assert.equal(m2.products.find((x) => x.id === p.jar).stock, 1100);
  const lots = db.prepare('SELECT unit_cost FROM lots WHERE product_id = ? ORDER BY id').all(p.jar).map((x) => x.unit_cost);
  assert.deepEqual(lots, [800, 900]);
  // cancel the first purchase: stock out, money back to both cashboxes, balance restored
  await ok(call(app, 'POST', `/api/erp/supply/docs/${d.id}/cancel`, b, { reason: 'xato' }), 'cancel');
  assert.deepEqual([qty(wh.pack, p.jar), qty(wh.label, p.label)], [100, 0]);
  assert.deepEqual([cash(main), cash(seh)], [1000000, 100000]);
  const vend = (await ok(call(app, 'GET', '/api/erp/supply/vendors', b), 'vendors')).find((x) => x.id === v);
  assert.equal(vend.balance, 90000);
  assert.equal(vend.purchases, 1);
  assert.equal(vend.can_delete, false);
  // a purchase whose goods were already used cannot be cancelled
  const d3 = await ok(call(app, 'POST', '/api/erp/supply/purchases', b, { vendorId: v, warehouseId: wh.pack, lines: [{ productId: p.label, qty: 10, price: 50 }] }), 'p3');
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'writeoff', from: { warehouseId: wh.label }, reasonId: db.prepare("SELECT id FROM stock_reasons WHERE section = 'warehouse' AND charge = 'company' LIMIT 1").get().id, lines: [{ productId: p.label, qty: 5 }] }), 'writeoff');
  const c3 = await call(app, 'POST', `/api/erp/supply/docs/${d3.id}/cancel`, b, { reason: 'x' });
  assert.equal(c3.status, 400);
});

test('return to the supplier: from the chosen warehouse, at the last price (editable), difference to profit and loss, cancel', async () => {
  const { app, db, b, ok, wh, p, v, qty } = await base();
  await ok(call(app, 'POST', '/api/erp/supply/purchases', b, { vendorId: v, warehouseId: wh.pack, lines: [{ productId: p.jar, qty: 100, price: 800 }] }), 'purchase');
  assert.equal((await call(app, 'POST', '/api/erp/supply/returns', b, { vendorId: v, warehouseId: wh.pack, lines: [{ productId: p.jar, qty: 10 }] })).status, 400, 'a reason is needed');
  const r = await ok(call(app, 'POST', '/api/erp/supply/returns', b, { vendorId: v, warehouseId: wh.pack, reason: 'singan', lines: [{ productId: p.jar, qty: 10 }] }), 'return');
  assert.equal(r.total, 8000, 'at the last price');
  assert.equal(r.balance_after, 80000 - 8000);
  assert.equal(qty(wh.pack, p.jar), 90);
  // at another price: the difference is a gain / loss
  const r2 = await ok(call(app, 'POST', '/api/erp/supply/returns', b, { vendorId: v, warehouseId: wh.pack, reason: 'sifatsiz', lines: [{ productId: p.jar, qty: 10, price: 700 }] }), 'return 2');
  assert.equal(r2.total, 7000);
  const pl = db.prepare("SELECT COALESCE(SUM(e.amount), 0) a FROM pnl_entries e WHERE e.code = 'cost_variance'").get().a;
  assert.equal(pl, 1000);
  await ok(call(app, 'POST', `/api/erp/supply/docs/${r.id}/cancel`, b, { reason: 'xato' }), 'cancel return');
  assert.equal(qty(wh.pack, p.jar), 90);
  const list = await ok(call(app, 'GET', '/api/erp/supply/returns', b), 'list');
  assert.deepEqual(list.map((x) => x.status), ['posted', 'cancelled']);
});

test('suppliers: list with balance and purchases, pay, delete only without history', async () => {
  const { app, db, b, ok, wh, p, v, main, cash } = await base();
  const v2 = (await ok(call(app, 'POST', '/api/erp/supply/vendors', b, { name: 'Bo\'sh' }), 'v2')).id;
  await ok(call(app, 'POST', '/api/erp/supply/purchases', b, { vendorId: v, warehouseId: wh.pack, lines: [{ productId: p.jar, qty: 10, price: 1000 }] }), 'purchase');
  await ok(call(app, 'POST', `/api/erp/supply/vendors/${v}/pay`, b, { cashboxId: main, amount: 4000 }), 'pay');
  assert.equal(cash(main), 996000);
  const det = await ok(call(app, 'GET', `/api/erp/supply/vendors/${v}`, b), 'detail');
  assert.equal(det.balance, 6000);
  assert.equal(det.docs.length, 2);
  assert.equal((await call(app, 'DELETE', `/api/erp/supply/vendors/${v}`, b)).status, 400);
  await ok(call(app, 'DELETE', `/api/erp/supply/vendors/${v2}`, b), 'delete');
  assert.equal(db.prepare('SELECT 1 FROM vendors WHERE id = ?').get(v2), undefined);
  // a collector cannot see supply
  const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)').run('col', 'Col', bcrypt.hashSync('pass1234', 4), roleIdByCode(db, 'collector')).lastInsertRowid);
  ensureDeviceSlots(db, id);
  const tc = await login(app, 'col', 'pass1234');
  assert.equal((await call(app, 'GET', '/api/erp/supply/purchases', tc)).status, 403);
});
