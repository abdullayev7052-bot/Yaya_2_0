import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import { setup, call, login, boss, putPrice } from './helpers.js';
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

test('the Agent role: agents are listed and get a cashbox', async () => {
  const { app, db, add, b, ok } = await base();
  const id = add('aziz', 'collector', 'Aziz');
  const t1 = await login(app, 'aziz', 'pass1234');
  assert.ok(!(await ok(call(app, 'GET', '/api/auth/me', t1), 'me')).permissions.includes('sales.agent'));
  assert.equal((await ok(call(app, 'GET', '/api/erp/sales/agents', b), 'none')).length, 0);
  await ok(call(app, 'PATCH', `/api/admin/staff/${id}`, b, { roleId: roleIdByCode(db, 'agent') }), 'agent role');
  const me = await ok(call(app, 'GET', '/api/auth/me', t1), 'me2');
  assert.ok(me.permissions.includes('sales.agent'));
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

  // 2-narx: what shops pay (agent → shop) — min / max / recommended, sold to shops or not
  const p = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq 400', kind: 'finished', unit: 'dona' }), 'product')).id;
  const p2 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Ayron', kind: 'finished', unit: 'dona' }), 'product 2')).id;
  await ok(call(app, 'PUT', '/api/erp/sales/price2', b, { items: [{ productId: p, min: 9500, max: 11000, price: 10000, onSale: true }, { productId: p2, price: 5000, onSale: false }] }), 'price2');
  assert.equal(priceFor(db, p, { customerId: s2 }).price, 10000);
  assert.equal(priceFor(db, p2, { customerId: s2 }), null, 'not sold to shops — not offered');
  assert.equal((await call(app, 'PUT', '/api/erp/sales/price2', b, { items: [{ productId: p, min: 9500, max: 11000, price: 12000, onSale: true }] })).status, 400, 'outside min / max');
  assert.equal((await call(app, 'PUT', '/api/erp/sales/price2', b, { items: [{ productId: p, min: 12000, max: 11000 }] })).status, 400, 'min > max');
  // 1-narx: the price type for agents; one per group; on sale needs a price; shops are not a target any more
  const p1 = await ok(call(app, 'POST', '/api/erp/sales/price-types', b, { name: 'Agent narx', target: 'layer', targets: ['agents'], items: [{ productId: p, price: 9000, onSale: true }] }), '1-narx');
  assert.equal(priceFor(db, p, { agentId: a1 }).price, 9000);
  assert.equal((await call(app, 'POST', '/api/erp/sales/price-types', b, { name: 'Y', target: 'layer', targets: ['agents'] })).status, 400, 'one price type per group');
  assert.equal((await call(app, 'POST', '/api/erp/sales/price-types', b, { name: 'X', target: 'layer', targets: ['staff'], items: [{ productId: p, price: null, onSale: true }] })).status, 400, 'on sale without a price');
  assert.equal((await call(app, 'POST', '/api/erp/sales/price-types', b, { name: 'Z', target: 'layer', targets: ['shops'] })).status, 400, 'shops are not a target');
  // one agent by name beats the agents' group
  const one = await ok(call(app, 'POST', '/api/erp/sales/price-types', b, { name: 'Ali narxi', target: 'customers', targets: [`a:${a1}`], items: [{ productId: p, price: 8800, onSale: true }] }), 'chosen agent');
  assert.equal(priceFor(db, p, { agentId: a1 }).price, 8800);
  await ok(call(app, 'DELETE', `/api/erp/sales/price-types/${one.id}`, b), 'delete');
  assert.equal(priceFor(db, p, { agentId: a1 }).price, 9000);
  assert.equal((await ok(call(app, 'GET', `/api/erp/sales/price-types/${p1.id}`, b), 'detail')).products.find((x) => x.id === p).price, 9000);
  assert.equal((await ok(call(app, 'GET', '/api/erp/sales/price2', b), 'p2 list')).find((x) => x.id === p).price1, 9000, '2-narx page shows the 1-narx');

  // a manager may run shops but not set prices
  const m = add('man', 'manager', 'Menejer');
  const tm = await login(app, 'man', 'pass1234');
  assert.equal((await call(app, 'PUT', '/api/erp/sales/price2', tm, { items: [{ productId: p, price: 1 }] })).status, 403);
  await ok(call(app, 'PATCH', `/api/erp/sales/shops/${s2}`, tm, { note: 'ok' }), 'manager edits shop');
  assert.ok(m);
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

test('orders: agent rules, one order per shop and date, next visit, lock, cancel', async () => {
  const { app, db, add, b, ok } = await base();
  const a1 = add('ag1', 'agent', 'Ali'); add('ag2', 'agent', 'Vali');
  const T1 = await login(app, 'ag1', 'pass1234'); const T2 = await login(app, 'ag2', 'pass1234');
  const shop = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'Baraka', agentId: a1 }), 'shop')).id;
  const p1 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq 400', kind: 'finished', unit: 'dona' }), 'p1')).id;
  const p2 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Tvorog', kind: 'raw', unit: 'kg' }), 'p2')).id;
  await ok(putPrice(app, b, p1, 'base', 9000), 'price');
  const my = await ok(call(app, 'GET', '/api/erp/sales/my', T1), 'my');
  assert.equal(my.shops.length, 1);
  const day = my.defaultDate;
  const put = (t, body) => call(app, 'PUT', '/api/erp/sales/orders', t, body);
  // not my shop; too soon; not for sale
  assert.equal((await put(T2, { uuid: 'x1', customerId: shop, deliveryDate: day, lines: [{ productId: p1, qty: 5 }] })).status, 400);
  assert.equal((await put(T1, { uuid: 'x1', customerId: shop, deliveryDate: my.today, lines: [{ productId: p1, qty: 5 }] })).status, 400);
  assert.equal((await put(T1, { uuid: 'x1', customerId: shop, deliveryDate: day, lines: [{ productId: p2, qty: 5 }] })).status, 400);
  const o = await ok(put(T1, { uuid: 'o-1', customerId: shop, deliveryDate: day, lines: [{ productId: p1, qty: 10, suggested: 8 }] }), 'order');
  assert.equal(o.total, 10);
  assert.equal(o.source, 'app');
  assert.equal(db.prepare('SELECT next_visit FROM customers WHERE id = ?').get(shop).next_visit, day);
  // re-send (offline) — same order; another device, same shop and date — replaces it
  await ok(put(T1, { uuid: 'o-1', customerId: shop, deliveryDate: day, lines: [{ productId: p1, qty: 10 }] }), 'resend');
  await ok(put(b, { uuid: 'o-2', customerId: shop, deliveryDate: day, lines: [{ productId: p1, qty: 12 }] }), 'panel');
  const list = await ok(call(app, 'GET', `/api/erp/sales/orders?from=${day}&to=${day}`, b), 'list');
  assert.equal(list.length, 1);
  assert.equal(list[0].lines[0].qty, 12);
  assert.equal(list[0].lines[0].suggested, null);
  // the lock: 72 hours before the production day — the agent can no longer change it, the panel can
  await ok(call(app, 'PUT', '/api/erp/sales/settings', b, { order_lock_hours: 72 }), 'lock');
  const r = await put(T1, { uuid: 'o-1', customerId: shop, deliveryDate: day, lines: [{ productId: p1, qty: 3 }] });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /muddati/);
  assert.equal((await call(app, 'POST', `/api/erp/sales/orders/${o.id}/cancel`, T1, {})).status, 400);
  await ok(call(app, 'POST', `/api/erp/sales/orders/${o.id}/cancel`, b, { reason: "do'kon yopildi" }), 'cancel');
  assert.equal((await ok(call(app, 'GET', `/api/erp/sales/orders/${o.id}`, b), 'get')).status, 'cancelled');
  assert.equal(db.prepare('SELECT next_visit FROM customers WHERE id = ?').get(shop).next_visit, null);
});

test('orders make the production plan of an earlier day, plus hand-added lines', async () => {
  const { app, b, add, ok } = await base();
  const a1 = add('ag1', 'agent', 'Ali');
  const s1 = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'A', agentId: a1 }), 's1')).id;
  const s2 = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'B', agentId: a1 }), 's2')).id;
  const p1 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq 400', kind: 'finished', unit: 'dona' }), 'p1')).id;
  const p2 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Smetana', kind: 'finished', unit: 'dona' }), 'p2')).id;
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  const plus = (n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const delivery = plus(5); const prodDay = plus(4);
  for (const p of [p1, p2]) await ok(putPrice(app, b, p, 'base', 9000), 'price');
  await ok(call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: s1, deliveryDate: delivery, lines: [{ productId: p1, qty: 10 }] }), 'o1');
  await ok(call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: s2, deliveryDate: delivery, lines: [{ productId: p1, qty: 5 }, { productId: p2, qty: 4 }] }), 'o2');
  let plan = await ok(call(app, 'GET', `/api/erp/prod/plans/${prodDay}`, b), 'plan');
  assert.equal(plan.delivery_day, delivery);
  assert.deepEqual(plan.lines.map((l) => [l.product, l.orders, l.manual, l.qty]), [['Qatiq 400', 15, 0, 15], ['Smetana', 4, 0, 4]]);
  // the admin adds a reserve on top
  await ok(call(app, 'PUT', `/api/erp/prod/plans/${prodDay}`, b, { lines: [{ productId: p1, qty: 6 }] }), 'manual');
  plan = await ok(call(app, 'GET', `/api/erp/prod/plans/${prodDay}`, b), 'plan2');
  assert.equal(plan.lines.find((l) => l.product_id === p1).qty, 21);
  const days = await ok(call(app, 'GET', `/api/erp/prod/plans?from=${today}&to=${plus(10)}`, b), 'list');
  assert.deepEqual(days.map((d) => d.day), [prodDay]);
  // offset 2 days: the same orders move to an earlier production day
  await ok(call(app, 'PUT', '/api/erp/sales/settings', b, { plan_offset_days: 2 }), 'offset');
  assert.equal((await ok(call(app, 'GET', `/api/erp/prod/plans/${plus(3)}`, b), 'p3')).lines.find((l) => l.product_id === p1).orders, 15);
  // switched off: only the hand-added part is left
  await ok(call(app, 'PUT', '/api/erp/sales/settings', b, { orders_to_plan: 0 }), 'off');
  assert.equal((await call(app, 'GET', `/api/erp/prod/plans/${plus(3)}`, b)).status, 404);
  assert.equal((await ok(call(app, 'GET', `/api/erp/prod/plans/${prodDay}`, b), 'p4')).lines[0].qty, 6);
});

test('a manager sees the sales pages (any of the view permissions is enough)', async () => {
  const { app, add, ok } = await base();
  add('man', 'manager', 'Menejer');
  const tm = await login(app, 'man', 'pass1234');
  await ok(call(app, 'GET', '/api/erp/sales/shops', tm), 'shops');
  await ok(call(app, 'GET', '/api/erp/sales/price-types', tm), 'prices');
  await ok(call(app, 'GET', '/api/erp/sales/orders', tm), 'orders');
});

test('loading: sheet, send with reserve, agent accepts or rejects, receipts', async () => {
  const { app, db, add, b, ok } = await base();
  const a1 = add('ag1', 'agent', 'Ali'); add('keep', 'storekeeper', 'Aziz');
  const TA = await login(app, 'ag1', 'pass1234'); const TK = await login(app, 'keep', 'pass1234');
  const fin = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Tayyor mahsulot ombori', kind: 'finished' }), 'wh')).id;
  const types = (await ok(call(app, 'GET', '/api/erp/warehouse-types', b), 'types')).types;
  const ft = types.find((t) => t.product_kinds.includes('finished'));
  await ok(call(app, 'PATCH', `/api/erp/warehouse-types/${ft.id}`, b, { warehouseId: fin }), 'type wh');
  const p1 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq 400', kind: 'finished', unit: 'dona' }), 'p1')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p1, qty: 100, unitCost: 5000 }] }), 'opening');
  await ok(putPrice(app, b, p1, 'base', 9000), 'price');
  const shop = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'Baraka', agentId: a1, openingBalance: 50000 }), 'shop')).id;
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  // an order delivered today (written earlier by the panel)
  await ok(call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: shop, deliveryDate: today, lines: [{ productId: p1, qty: 20 }] }), 'order');
  // no vehicle yet
  assert.equal((await call(app, 'POST', '/api/erp/sales/loads', TK, { agentId: a1, lines: [{ productId: p1, orderQty: 20 }] })).status, 400);
  const veh = (await ok(call(app, 'POST', '/api/erp/sales/vehicles', b, { name: 'Damas', agentId: a1 }), 'veh')).id;
  const vwh = db.prepare('SELECT warehouse_id FROM vehicles WHERE id = ?').get(veh).warehouse_id;
  const sheet = await ok(call(app, 'GET', `/api/erp/sales/loading/${a1}?day=${today}`, TK), 'sheet');
  assert.equal(sheet.shops.length, 1);
  assert.equal(sheet.shops[0].total_sum, 180000);
  assert.equal(sheet.totals[0].order_qty, 20);
  assert.equal(sheet.totals[0].stock, 100);
  // too much
  assert.equal((await call(app, 'POST', '/api/erp/sales/loads', TK, { agentId: a1, lines: [{ productId: p1, orderQty: 20, reserveQty: 200 }] })).status, 400);
  const l1 = await ok(call(app, 'POST', '/api/erp/sales/loads', TK, { uuid: 'L1', agentId: a1, lines: [{ productId: p1, orderQty: 20, reserveQty: 5 }] }), 'send');
  assert.equal(l1.status, 'sent');
  assert.equal(l1.total, 25);
  const stockIn = (wh) => db.prepare('SELECT COALESCE(SUM(qty), 0) q FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(wh, p1).q;
  assert.equal(stockIn(vwh), 0, 'nothing moves before the agent accepts');
  // the agent rejects; the storekeeper sends again; the agent accepts
  assert.equal((await ok(call(app, 'GET', '/api/erp/sales/my/loads', TA), 'my')).filter((x) => x.status === 'sent').length, 1);
  await ok(call(app, 'POST', `/api/erp/sales/loads/${l1.id}/reject`, TA, { reason: 'kam' }), 'reject');
  assert.equal(stockIn(fin), 100);
  const l2 = await ok(call(app, 'POST', '/api/erp/sales/loads', TK, { uuid: 'L2', agentId: a1, lines: [{ productId: p1, orderQty: 20, reserveQty: 10 }] }), 'send2');
  await ok(call(app, 'POST', `/api/erp/sales/loads/${l2.id}/accept`, TA, {}), 'accept');
  assert.equal(stockIn(vwh), 30);
  assert.equal(stockIn(fin), 70);
  assert.equal(db.prepare('SELECT status FROM sales_orders WHERE customer_id = ?').get(shop).status, 'loaded');
  // the loaded order can no longer be changed
  assert.equal((await call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: shop, deliveryDate: today, lines: [{ productId: p1, qty: 2 }] })).status, 400);
  const s2 = await ok(call(app, 'GET', `/api/erp/sales/loading/${a1}?day=${today}`, TK), 'sheet2');
  assert.equal(s2.totals[0].loaded, 30);
  assert.deepEqual(s2.loads.map((x) => x.status), ['accepted', 'rejected']);
  // the transfer cannot be cancelled from the warehouse documents
  assert.equal((await call(app, 'POST', `/api/erp/docs/${l2.doc_ids[0]}/cancel`, b, { reason: 'x' })).status, 400);
  // receipts
  const pr = await ok(call(app, 'GET', `/api/erp/sales/print/loading?day=${today}&agentId=${a1}&loadId=${l2.id}`, TK), 'print');
  assert.match(pr.html, /Baraka/);
  assert.match(pr.html, /180 000/);
  assert.match(pr.html, /230 000/, 'debt after = 50 000 + 180 000');
  await ok(call(app, 'PUT', '/api/erp/sales/receipt-settings', b, { width: 58, rows: [{ key: 'title', on: true }, { key: 'items', on: true }, { key: 'debt_before', on: false }] }), 'rs');
  const pr2 = await ok(call(app, 'GET', `/api/erp/sales/print/loading?day=${today}&agentId=${a1}&what=summary`, TK), 'print2');
  assert.match(pr2.html, /58mm/);
  assert.doesNotMatch(pr2.html, /Oldingi qarz/);
});

test('visits: returns limited by the last sale, sale only from order + reserve, payments to cashboxes, no visit', async () => {
  const { app, db, add, b, ok } = await base();
  const a1 = add('ag1', 'agent', 'Ali'); add('keep', 'storekeeper', 'Aziz');
  const TA = await login(app, 'ag1', 'pass1234'); const TK = await login(app, 'keep', 'pass1234');
  const fin = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Tayyor', kind: 'finished' }), 'wh')).id;
  const ft = (await ok(call(app, 'GET', '/api/erp/warehouse-types', b), 'types')).types.find((t) => t.product_kinds.includes('finished'));
  await ok(call(app, 'PATCH', `/api/erp/warehouse-types/${ft.id}`, b, { warehouseId: fin }), 'type wh');
  const p1 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq', kind: 'finished', unit: 'dona' }), 'p1')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p1, qty: 100, unitCost: 5000 }] }), 'opening');
  await ok(putPrice(app, b, p1, 'base', 9000), 'price');
  const sA = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'A', agentId: a1 }), 'A')).id;
  const sB = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'B', agentId: a1 }), 'B')).id;
  const sC = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'C', agentId: a1 }), 'C')).id;
  await ok(call(app, 'POST', '/api/erp/sales/vehicles', b, { name: 'Damas', agentId: a1 }), 'veh');
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  for (const [s, q] of [[sA, 10], [sB, 20], [sC, 5]]) await ok(call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: s, deliveryDate: today, lines: [{ productId: p1, qty: q }] }), 'order');
  const l = await ok(call(app, 'POST', '/api/erp/sales/loads', TK, { agentId: a1, lines: [{ productId: p1, orderQty: 35, reserveQty: 5 }] }), 'load');
  await ok(call(app, 'POST', `/api/erp/sales/loads/${l.id}/accept`, TA, {}), 'accept');
  const visit = (body) => call(app, 'POST', '/api/erp/sales/visits', TA, body);
  // A wants 16: 10 ordered + 5 reserve is the most (B and C still need 25 of the 40)
  let r = await visit({ uuid: 'v-a0', customerId: sA, sale: [{ productId: p1, qty: 16 }] });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /ko'pi bilan 15/);
  const va = await ok(visit({ uuid: 'v-a', customerId: sA, sale: [{ productId: p1, qty: 15 }], payment: { cash: 50000, card: 30000 } }), 'visit A');
  assert.equal(va.sale_sum, 135000);
  assert.equal(va.debt_after, 55000);
  assert.equal((await ok(visit({ uuid: 'v-a', customerId: sA, sale: [{ productId: p1, qty: 15 }] }), 'resend')).id, va.id, 'a re-send is the same visit');
  assert.equal((await visit({ uuid: 'v-a2', customerId: sA, sale: [{ productId: p1, qty: 1 }] })).status, 400, 'one visit per shop and day');
  assert.equal(db.prepare('SELECT status FROM sales_orders WHERE customer_id = ?').get(sA).status, 'delivered');
  // money: cash in the agent's cashbox, card in the main one
  const agentBox = db.prepare("SELECT id FROM cashboxes WHERE kind = 'agent' AND user_id = ?").get(a1).id;
  const bal = (id) => db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ?').get(id).a;
  assert.equal(bal(agentBox), 50000);
  assert.equal(bal(db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id), 30000);
  // B takes less (12 of 20): partial; C is closed — its order moves to tomorrow
  const vb = await ok(visit({ uuid: 'v-b', customerId: sB, sale: [{ productId: p1, qty: 12 }] }), 'visit B');
  assert.equal(db.prepare('SELECT status FROM sales_orders WHERE customer_id = ?').get(sB).status, 'partial');
  assert.ok(vb);
  await ok(visit({ uuid: 'v-c', customerId: sC, skip: true, skipReason: "Do'kon yopiq" }), 'skip C');
  const oc = db.prepare('SELECT status, delivery_date FROM sales_orders WHERE customer_id = ?').get(sC);
  assert.equal(oc.status, 'new');
  assert.ok(oc.delivery_date > today);
  // the vehicle: 40 − 15 − 12 = 13 left
  const vwh = db.prepare('SELECT warehouse_id FROM vehicles WHERE agent_id = ?').get(a1).warehouse_id;
  assert.equal(db.prepare('SELECT SUM(qty) q FROM stock_moves WHERE warehouse_id = ?').get(vwh).q, 13);
  // returns at A on a later visit: at most the 15 sold last time, at last sale's price, into the expired warehouse
  db.prepare("UPDATE sales_visits SET day = '2000-01-01' WHERE customer_id = ?").run(sA);
  r = await visit({ uuid: 'v-a3', customerId: sA, returns: [{ productId: p1, qty: 16 }] });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /15/);
  const vr = await ok(visit({ uuid: 'v-a4', customerId: sA, returns: [{ productId: p1, qty: 4 }] }), 'return');
  assert.equal(vr.returns_sum, 36000);
  assert.equal(vr.debt_after, 19000);
  const ew = db.prepare('SELECT expired_warehouse_id FROM vehicles WHERE agent_id = ?').get(a1).expired_warehouse_id;
  assert.equal(db.prepare('SELECT SUM(qty) q, SUM(cost) c FROM stock_moves WHERE warehouse_id = ?').get(ew).q, 4);
  // the board shows it all
  const my = await ok(call(app, 'GET', '/api/erp/sales/my', TA), 'board');
  assert.equal(my.vehicle.stock[p1], 13);
  assert.equal(my.vehicle.expired[p1], 4);
  assert.equal(my.shops.find((s) => s.id === sA).prices[p1], 9000);
  assert.equal(my.shops.find((s) => s.id === sA).last_sale[p1].qty, 15);
  // visit documents cannot be cancelled from the warehouse
  assert.equal((await call(app, 'POST', `/api/erp/docs/${va.sale_doc}/cancel`, b, { reason: 'x' })).status, 400);
});

test('evening: the agent sends the vehicle back and the cash; storekeeper / cashier accept or reject; writeoff; statuses; orders fixed after loading', async () => {
  const { app, db, add, b, ok } = await base();
  const a1 = add('ag1', 'agent', 'Ali'); add('keep', 'storekeeper', 'Aziz');
  const TA = await login(app, 'ag1', 'pass1234'); const TK = await login(app, 'keep', 'pass1234');
  const fin = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Tayyor', kind: 'finished' }), 'wh')).id;
  const ft = (await ok(call(app, 'GET', '/api/erp/warehouse-types', b), 'types')).types.find((t) => t.product_kinds.includes('finished'));
  await ok(call(app, 'PATCH', `/api/erp/warehouse-types/${ft.id}`, b, { warehouseId: fin }), 'type wh');
  const p1 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq', kind: 'finished', unit: 'dona' }), 'p1')).id;
  const p2 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Smetana', kind: 'finished', unit: 'dona' }), 'p2')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p1, qty: 100, unitCost: 5000 }, { productId: p2, qty: 100, unitCost: 8000 }] }), 'opening');
  for (const p of [p1, p2]) await ok(putPrice(app, b, p, 'base', 10000), 'price');
  const sA = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'A', agentId: a1 }), 'A')).id;
  await ok(call(app, 'POST', '/api/erp/sales/vehicles', b, { name: 'Damas', agentId: a1 }), 'veh');
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  await ok(call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: sA, deliveryDate: today, lines: [{ productId: p1, qty: 10 }] }), 'order');
  const l = await ok(call(app, 'POST', '/api/erp/sales/loads', TK, { agentId: a1, lines: [{ productId: p1, orderQty: 10, reserveQty: 10 }, { productId: p2, reserveQty: 5 }] }), 'load');
  // once the load is sent, nobody (not even the panel) changes today's order
  const ch = await call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: sA, deliveryDate: today, lines: [{ productId: p1, qty: 12 }] });
  assert.equal(ch.status, 400);
  assert.match(ch.body.error, /yuklama berilgan/);
  await ok(call(app, 'POST', `/api/erp/sales/loads/${l.id}/accept`, TA, {}), 'accept');
  await ok(call(app, 'POST', '/api/erp/sales/visits', TA, { customerId: sA, sale: [{ productId: p1, qty: 10 }], returns: [{ productId: p1, qty: 3 }], payment: { cash: 60000 } }), 'visit');
  const pl = (code) => db.prepare('SELECT COALESCE(SUM(e.amount), 0) a FROM pnl_entries e JOIN pnl_categories c ON c.id = e.category_id WHERE c.code = ?').get(code).a;
  assert.equal(pl('sales_revenue'), 100000 - 30000);
  assert.equal(pl('cogs'), 50000 - 15000);
  // statuses: the returned goods are "Muddati o'tgan"
  const v = db.prepare('SELECT * FROM vehicles WHERE agent_id = ?').get(a1);
  const st1 = await ok(call(app, 'GET', `/api/erp/stock?warehouseId=${v.expired_warehouse_id}`, b), 'stock');
  assert.equal(st1.rows[0].expired_qty, 3);
  // the agent writes off 1 broken smetana (a reason at the worker's fault → the agent's balance)
  const reasons = await ok(call(app, 'GET', '/api/erp/sales/my/reasons', TA), 'reasons');
  const staffReason = reasons.find((r) => r.charge === 'staff') ?? reasons[0];
  await ok(call(app, 'POST', '/api/erp/sales/my/writeoff', TA, { reasonId: staffReason.id, lines: [{ productId: p2, qty: 1, place: 'clean' }] }), 'writeoff');
  const stt = await ok(call(app, 'GET', '/api/erp/sales/my/statement', TA), 'statement');
  assert.equal(stt.balance, staffReason.charge === 'staff' ? 8000 : 0);
  // the agent sends everything back; nothing moves until the storekeeper accepts
  const sh = await ok(call(app, 'GET', `/api/erp/sales/evening/${a1}`, TK), 'sheet');
  assert.deepEqual(sh.clean.map((r) => [r.product, r.qty]), [['Qatiq', 10], ['Smetana', 4]]);
  assert.deepEqual(sh.expired.map((r) => [r.product, r.qty]), [['Qatiq', 3]]);
  const r1 = await ok(call(app, 'POST', '/api/erp/sales/my/return', TA, {}), 'return');
  assert.equal(r1.status, 'sent');
  assert.equal((await call(app, 'POST', '/api/erp/sales/my/return', TA, {})).status, 400, 'one waiting return at a time');
  const qty = (wh, p) => db.prepare('SELECT COALESCE(SUM(qty), 0) q FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(wh, p).q;
  assert.equal(qty(fin, p1), 80);
  await ok(call(app, 'POST', `/api/erp/sales/returns/${r1.id}/reject`, TK, { reason: 'qayta sanang' }), 'reject');
  assert.equal(qty(v.warehouse_id, p1), 10, 'rejected: still in the vehicle');
  const r2 = await ok(call(app, 'POST', '/api/erp/sales/my/return', TA, {}), 'return2');
  await ok(call(app, 'POST', `/api/erp/sales/returns/${r2.id}/accept`, TK, {}), 'accept return');
  assert.equal(qty(fin, p1), 90);
  assert.equal(db.prepare('SELECT COALESCE(SUM(qty), 0) q FROM stock_moves WHERE warehouse_id IN (?, ?)').get(v.warehouse_id, v.expired_warehouse_id).q, 0, 'the vehicle is empty');
  const vozvrat = db.prepare("SELECT id FROM warehouses WHERE stage_code = 'returns'").get().id;
  assert.equal(qty(vozvrat, p1), 3);
  const st2 = await ok(call(app, 'GET', `/api/erp/stock?warehouseId=${vozvrat}`, b), 'stock2');
  assert.equal(st2.rows[0].expired_qty, 3, "in the Vozvrat ombori: Muddati o'tgan");
  // cash: the agent sends 50 000; the cashier rejects; then 60 000 accepted
  assert.equal((await call(app, 'POST', '/api/erp/sales/my/cash', TA, { amount: 70000 })).status, 400);
  const h1 = await ok(call(app, 'POST', '/api/erp/sales/my/cash', TA, { amount: 50000 }), 'cash');
  assert.equal((await call(app, 'POST', '/api/erp/sales/my/cash', TA, { amount: 20000 })).status, 400, 'only what is not already waiting');
  await ok(call(app, 'POST', `/api/erp/sales/handovers/${h1.id}/reject`, b, { reason: 'kam' }), 'reject cash');
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id;
  const bal = (id) => db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ?').get(id).a;
  assert.equal(bal(main), 0);
  const h2 = await ok(call(app, 'POST', '/api/erp/sales/my/cash', TA, { amount: 60000 }), 'cash2');
  const my = await ok(call(app, 'GET', '/api/erp/sales/my', TA), 'board');
  assert.equal(my.handovers.find((h) => h.id === h2.id).status, 'sent');
  assert.equal(my.balance, undefined, 'the balance is not shown with the day');
  await ok(call(app, 'POST', `/api/erp/sales/handovers/${h2.id}/accept`, b, {}), 'accept cash');
  assert.equal(bal(main), 60000);
  const day = await ok(call(app, 'GET', '/api/erp/sales/evening', TK), 'day');
  assert.equal(day.agents[0].return_status, 'accepted');
  assert.equal(day.agents[0].handed, 60000);
});

test('reports: order vs sale, sales by agent / shop / product, debts per agent, shop statement, returns, analytics', async () => {
  const { app, db, add, b, ok } = await base();
  const a1 = add('ag1', 'agent', 'Ali'); add('keep', 'storekeeper', 'Aziz'); add('man', 'manager', 'Menejer');
  const TA = await login(app, 'ag1', 'pass1234'); const TK = await login(app, 'keep', 'pass1234'); const TM = await login(app, 'man', 'pass1234');
  const fin = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Tayyor', kind: 'finished' }), 'wh')).id;
  const ft = (await ok(call(app, 'GET', '/api/erp/warehouse-types', b), 'types')).types.find((t) => t.product_kinds.includes('finished'));
  await ok(call(app, 'PATCH', `/api/erp/warehouse-types/${ft.id}`, b, { warehouseId: fin }), 'type wh');
  const p1 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq', kind: 'finished', unit: 'dona' }), 'p1')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p1, qty: 100, unitCost: 5000 }] }), 'opening');
  await ok(putPrice(app, b, p1, 'base', 10000), 'price');
  const sA = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'A', agentId: a1, creditLimit: 50000 }), 'A')).id;
  const sB = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'B', agentId: a1 }), 'B')).id;
  await ok(call(app, 'POST', '/api/erp/sales/vehicles', b, { name: 'Damas', agentId: a1 }), 'veh');
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  await ok(call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: sA, deliveryDate: today, lines: [{ productId: p1, qty: 10 }] }), 'oA');
  await ok(call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: sB, deliveryDate: today, lines: [{ productId: p1, qty: 5 }] }), 'oB');
  const l = await ok(call(app, 'POST', '/api/erp/sales/loads', TK, { agentId: a1, lines: [{ productId: p1, orderQty: 15, reserveQty: 5 }] }), 'load');
  await ok(call(app, 'POST', `/api/erp/sales/loads/${l.id}/accept`, TA, {}), 'accept');
  // A takes 12 (2 more, from the reserve) and returns 2; B takes 3 (2 less) and pays 30 000
  await ok(call(app, 'POST', '/api/erp/sales/visits', TA, { customerId: sA, sale: [{ productId: p1, qty: 12 }], returns: [{ productId: p1, qty: 2 }] }), 'vA');
  await ok(call(app, 'POST', '/api/erp/sales/visits', TA, { customerId: sB, sale: [{ productId: p1, qty: 3 }], payment: { cash: 30000 } }), 'vB');
  const q = `from=${today}&to=${today}`;
  const ovs = await ok(call(app, 'GET', `/api/erp/sales/reports/order-vs-sale?${q}`, b), 'ovs');
  assert.deepEqual(ovs.rows.map((r) => [r.shop, r.ordered, r.sold, r.diff]), [['A', 10, 12, 2], ['B', 5, 3, -2]]);
  assert.deepEqual([ovs.agents[0].ordered, ovs.agents[0].sold, ovs.agents[0].more, ovs.agents[0].less], [15, 15, 2, 2]);
  const sales = await ok(call(app, 'GET', `/api/erp/sales/reports/sales?${q}&group=agent`, b), 'sales');
  assert.deepEqual([sales.rows[0].sale, sales.rows[0].ret, sales.rows[0].net, sales.rows[0].paid], [150000, 20000, 130000, 30000]);
  assert.equal(sales.rows[0].profit, 130000 - (15 - 2) * 5000);
  const byShop = await ok(call(app, 'GET', `/api/erp/sales/reports/sales?${q}&group=shop`, b), 'by shop');
  assert.equal(byShop.rows.find((r) => r.label === 'A').net, 100000);
  // someone without costs (the storekeeper has reports.view) sees no cost of goods or profit
  const noc = await ok(call(app, 'GET', `/api/erp/sales/reports/sales?${q}&group=product`, TK), 'no cost');
  assert.equal(noc.rows[0].profit, undefined);
  assert.equal(noc.rows[0].cogs, undefined);
  assert.equal(noc.rows[0].net, 130000);
  assert.ok(TM);
  // debts: per agent, total and each shop; A is over its limit (100 000 > 50 000)
  const debts = await ok(call(app, 'GET', '/api/erp/sales/reports/debts', b), 'debts');
  assert.equal(debts.agents[0].total, 100000 + 0);
  assert.deepEqual(debts.agents[0].shops.map((s) => [s.name, s.balance, s.over_limit]), [['A', 100000, true], ['B', 0, false]]);
  // the shop's statement
  const st = await ok(call(app, 'GET', `/api/erp/sales/reports/shop/${sA}`, b), 'statement');
  assert.deepEqual(st.rows.map((r) => [r.kind, r.debit, r.credit, r.balance]), [['return', 0, 20000, -20000], ['sale', 120000, 0, 100000]]);
  const ret = await ok(call(app, 'GET', `/api/erp/sales/reports/returns?${q}`, b), 'returns');
  assert.deepEqual([ret.shops[0].shop, ret.shops[0].returned, ret.shops[0].pct], ['A', 2, 16.7]);
  const an = await ok(call(app, 'GET', `/api/erp/sales/reports/shops?${q}`, b), 'analytics');
  const ra = an.rows.find((r) => r.shop === 'A');
  assert.deepEqual([ra.visits, ra.net, ra.order_pct, ra.over_limit], [1, 100000, 120, true]);
});
