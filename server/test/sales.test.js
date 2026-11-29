import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import { setup, call, login, boss } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';
import { priceFor } from '../src/erp/sales.js';

// Stage 11.1: shops, vehicles, agents (with extra roles), prices, settings.
async function base() {
  const { app, db } = setup();
  const add = (loginName, code, name) => {
    const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)')
      .run(loginName, name, bcrypt.hashSync('pass1234', 4), roleIdByCode(db, code)).lastInsertRowid);
    ensureDeviceSlots(db, id);
    return id;
  };
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  return { app, db, add, b, ok };
}

test('extra roles add permissions: an agent who also collects milk', async () => {
  const { app, db, add, b, ok } = await base();
  const id = add('aziz', 'collector', 'Aziz');
  const t1 = await login(app, 'aziz', 'pass1234');
  assert.ok(!(await ok(call(app, 'GET', '/api/auth/me', t1), 'me')).permissions.includes('sales.agent'));
  await ok(call(app, 'PATCH', `/api/admin/staff/${id}`, b, { extraRoleIds: [roleIdByCode(db, 'agent')] }), 'extra role');
  const me = await ok(call(app, 'GET', '/api/auth/me', t1), 'me2');
  assert.ok(me.permissions.includes('sales.agent') && me.permissions.includes('collect.shift'));
  assert.match(me.role, /Agent/);
  const staff = await ok(call(app, 'GET', '/api/admin/staff', b), 'staff');
  assert.deepEqual(staff.find((u) => u.id === id).extra_roles, [roleIdByCode(db, 'agent')]);
  const agents = await ok(call(app, 'GET', '/api/erp/sales/agents', b), 'agents');
  assert.equal(agents.length, 1);
  assert.ok(agents[0].cashbox_id, 'agent gets a cashbox');
  assert.equal(db.prepare('SELECT kind FROM cashboxes WHERE id = ?').get(agents[0].cashbox_id).kind, 'agent');
  // the admin never becomes an agent by default
  assert.ok(!(await ok(call(app, 'GET', '/api/auth/me', b), 'boss')).permissions.includes('sales.agent'));
});

test('vehicles: one agent per vehicle, history kept, agent keeps its warehouse', async () => {
  const { app, db, add, b, ok } = await base();
  const a1 = add('ag1', 'agent', 'Ali'); const a2 = add('ag2', 'agent', 'Vali'); const col = add('col', 'collector', 'Sobir');
  const v1 = (await ok(call(app, 'POST', '/api/erp/sales/vehicles', b, { name: 'Damas 1', plate: '01a123bc', agentId: a1 }), 'v1')).id;
  const v2 = (await ok(call(app, 'POST', '/api/erp/sales/vehicles', b, { name: 'Labo', agentId: a2 }), 'v2')).id;
  const bad = await call(app, 'POST', `/api/erp/sales/vehicles/${v1}/agent`, b, { agentId: col });
  assert.equal(bad.status, 400, 'a collector is not an agent');
  // Vali takes Damas 1 for a day: Ali is off it, Labo has no agent
  await ok(call(app, 'POST', `/api/erp/sales/vehicles/${v1}/agent`, b, { agentId: a2 }), 'swap');
  const list = await ok(call(app, 'GET', '/api/erp/sales/vehicles', b), 'list');
  const d = list.find((x) => x.id === v1); const l = list.find((x) => x.id === v2);
  assert.equal(d.agent_id, a2);
  assert.equal(d.plate, '01A123BC');
  assert.equal(l.agent_id, null);
  assert.equal(d.history.length, 2);
  assert.ok(d.history.find((h) => h.agent === 'Ali').to_at, 'old row closed');
  const wh = db.prepare('SELECT * FROM warehouses WHERE id = ?').get(d.warehouse_id);
  assert.equal(wh.kind, 'vehicle');
  assert.deepEqual(db.prepare('SELECT user_id FROM warehouse_keepers WHERE warehouse_id = ?').all(wh.id).map((x) => x.user_id), [a2]);
  // a vehicle cannot be a warehouse type's warehouse
  const types = (await ok(call(app, 'GET', '/api/erp/warehouse-types', b), 'types')).types;
  const r = await call(app, 'PATCH', `/api/erp/warehouse-types/${types[0].id}`, b, { warehouseId: wh.id });
  assert.equal(r.status, 400);
});

test('shops: create, assign, import from Excel, prices by scope', async () => {
  const { app, db, add, b, ok } = await base();
  const a1 = add('ag1', 'agent', 'Ali');
  const tA = (await ok(call(app, 'POST', '/api/erp/sales/shop-types', b, { name: 'Supermarket' }), 'type')).id;
  const s1 = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'Baraka', owner: 'Karim', phone: '+998 90 111-22-33', typeId: tA, region: 'Markaz', lat: 41.3, lng: 69.2 }), 'shop')).id;
  const s2 = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'Nur' }), 'shop2')).id;
  assert.equal((await call(app, 'POST', '/api/erp/sales/shops', b, { name: 'X', nextVisit: '12/01/2026' })).status, 400);
  await ok(call(app, 'POST', '/api/erp/sales/shops/assign', b, { ids: [s1, s2], agentId: a1 }), 'assign');
  let shops = (await ok(call(app, 'GET', `/api/erp/sales/shops?agentId=${a1}`, b), 'list')).shops;
  assert.equal(shops.length, 2);
  assert.equal(shops.find((s) => s.id === s1).phone, '+998901112233');

  // Excel: update Baraka by phone, add a new shop with a new type and a debt
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Do'konlar");
  ws.addRow(["Do'kon nomi (majburiy)", 'Kod', 'Egasi', 'Telefon', 'Manzil', 'Hudud', "Do'kon turi", 'Agent (ism yoki login)', 'Keyingi tashrif (YYYY-MM-DD)', "Qarz limiti (so'm)", "Joriy qarz (so'm)"]);
  ws.addRow(['Baraka market', '', '', '+998901112233', '', '', '', 'ag1', '', 500000, '']);
  ws.addRow(['Yangi do\'kon', 'D7', 'Olim', '935556677', 'Chilonzor', 'Chilonzor', 'Kichik', 'Ali', '2026-12-03', '', 120000]);
  ws.addRow(['Xato', '', '', '', '', '', '', 'nobody', '', '', '']);
  const file = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
  const dry = await ok(call(app, 'POST', '/api/erp/sales/shops-import', b, { file, dryRun: true }), 'dry');
  assert.deepEqual([dry.summary.created, dry.summary.updated, dry.summary.errorRows, dry.summary.typesCreated], [1, 1, 1, 1]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM customers').get().n, 2, 'dry run saves nothing');
  await ok(call(app, 'POST', '/api/erp/sales/shops-import', b, { file, dryRun: false }), 'import');
  shops = (await ok(call(app, 'GET', '/api/erp/sales/shops', b), 'list2')).shops;
  assert.equal(shops.length, 3);
  const baraka = shops.find((s) => s.id === s1);
  assert.equal(baraka.name, 'Baraka market');
  assert.equal(baraka.credit_limit, 500000);
  const nw = shops.find((s) => s.code === 'D7');
  assert.equal(nw.balance, 120000);
  assert.equal(nw.agent_id, a1);
  assert.equal(nw.type_name, 'Kichik');

  // prices: shop > shop type > agent > base
  const p = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq 400', kind: 'finished', unit: 'dona' }), 'product')).id;
  const put = (scope, price) => ok(call(app, 'PUT', '/api/erp/sales/prices', b, { productId: p, scope, price }), `price ${scope}`);
  await put('base', 10000);
  assert.equal(priceFor(db, p, { customerId: s2 }).price, 10000);
  await put(`a:${a1}`, 9800);
  assert.equal(priceFor(db, p, { customerId: s2 }).price, 9800);
  await put(`t:${tA}`, 9500);
  assert.equal(priceFor(db, p, { customerId: s1 }).price, 9500);
  await put(`c:${s1}`, 9000);
  assert.equal(priceFor(db, p, { customerId: s1 }).price, 9000);
  await put(`c:${s1}`, null);
  assert.equal(priceFor(db, p, { customerId: s1 }).scope, `t:${tA}`);
  const grid = await ok(call(app, 'GET', '/api/erp/sales/prices', b), 'grid');
  assert.equal(grid.products.find((x) => x.id === p).types[tA], 9500);

  // a manager may run shops but not set prices
  const m = add('man', 'manager', 'Menejer');
  const tm = await login(app, 'man', 'pass1234');
  assert.equal((await call(app, 'PUT', '/api/erp/sales/prices', tm, { productId: p, scope: 'base', price: 1 })).status, 403);
  await ok(call(app, 'PATCH', `/api/erp/sales/shops/${s2}`, tm, { note: 'ok' }), 'manager edits shop');
  assert.ok(m);

  // prices from Excel
  assert.equal((await call(app, 'GET', '/api/erp/sales/prices.xlsx', b)).status, 200);
  const x = new ExcelJS.Workbook();
  const sh = x.addWorksheet('Narxlar');
  sh.addRow(['Mahsulot', 'Birlik', 'Umumiy narx', 'Turi: Supermarket', 'Agent: Ali']);
  sh.addRow(['Qatiq 400', 'dona', 11000, '', '-']);
  const sh2 = x.addWorksheet("Do'kon narxlari");
  sh2.addRow(["Do'kon", 'Mahsulot', 'Narx']);
  sh2.addRow(['Nur', 'Qatiq 400', 8800]);
  const pf = Buffer.from(await x.xlsx.writeBuffer()).toString('base64');
  const pr = await ok(call(app, 'POST', '/api/erp/sales/prices-import', b, { file: pf, dryRun: false }), 'price import');
  assert.deepEqual([pr.summary.set, pr.summary.removed, pr.summary.errorRows], [2, 1, 0]);
  assert.equal(priceFor(db, p, { customerId: s2 }).price, 8800);
  assert.equal(priceFor(db, p, { customerId: s1 }).price, 9500, 'empty cell keeps the type price');
  assert.equal(db.prepare("SELECT 1 FROM product_prices WHERE scope = ?").get(`a:${a1}`), undefined, '"-" removes');
});

test('sales settings: bounds and saved values', async () => {
  const { app, b, ok } = await base();
  const s = await ok(call(app, 'GET', '/api/erp/sales/settings', b), 'get');
  assert.equal(s.values.next_order_days, 3);
  assert.equal(s.values.plan_offset_days, 1);
  assert.equal((await call(app, 'PUT', '/api/erp/sales/settings', b, { min_visit_days: 0 })).status, 400);
  const r = await ok(call(app, 'PUT', '/api/erp/sales/settings', b, { next_order_days: 4, plan_offset_days: 2, order_lock_hours: 10 }), 'put');
  assert.deepEqual([r.values.next_order_days, r.values.plan_offset_days, r.values.order_lock_hours], [4, 2, 10]);
});
