import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import { setup, call, login, boss, putPrice } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';
import { agentIds, priceFor } from '../src/erp/sales.js';
import { migrateAgentPrices, migrateForSale } from '../src/erp/prices.js';
import { dashBalance, dashPnl, dashSales, dashStock } from '../src/erp/dashboard.js';
import { createDoc } from '../src/erp/stock.js';

const localToday = () => new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
const plusDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
// Every waiting order up to today is confirmed (all must fit); a visit's next order.
const confirmAll = async (app, t, ok) => { const r = await ok(call(app, 'POST', '/api/erp/sales/orders/confirm', t, { to: localToday() }), 'confirm'); assert.equal(r.short.length, 0); return r; };
const next = (productId, qty = 1) => ({ lines: [{ productId, qty }] });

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
  // the storekeeper's lists hold every agent, also one with no vehicle (and nobody else)
  add('ag3', 'agent', 'Zafar');
  for (const u of ['loading', 'evening']) assert.deepEqual((await ok(call(app, 'GET', `/api/erp/sales/${u}`, b), u)).agents.map((x) => [x.name, x.vehicle]), [['Ali', 'Damas 1'], ['Vali', 'Labo'], ['Zafar', null]], u);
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
  // a vehicle is never the "Yuvilgan idishlar ombori"
  assert.equal((await call(app, 'PUT', '/api/erp/settings/washed-warehouse', b, { warehouseId: wh.id })).status, 400);
});

test('shops: create, assign, import from Excel, prices by scope', async () => {
  const { app, db, add, b, ok } = await base();
  const a1 = add('ag1', 'agent', 'Ali'); const a0 = add('ag0', 'agent', 'Bobur');
  const tA = (await ok(call(app, 'POST', '/api/erp/sales/shop-types', b, { name: 'Supermarket' }), 'type')).id;
  const s1 = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'Baraka', owner: 'Karim', phone: '+998 90 111-22-33', typeId: tA, region: 'Markaz', lat: 41.3, lng: 69.2, agentId: a0 }), 'shop')).id;
  const s2 = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'Nur', agentId: a0 }), 'shop2')).id;
  assert.match((await call(app, 'POST', '/api/erp/sales/shops', b, { name: 'Agentsiz' })).body.error, /Agentni tanlang/);
  assert.match((await call(app, 'PATCH', `/api/erp/sales/shops/${s1}`, b, { agentId: null })).body.error, /agentsiz qolmaydi/);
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
  const P = `/api/erp/sales/agents/${a1}/prices`;
  const put = (items, t = b) => call(app, 'PUT', P, t, { items });
  assert.equal(priceFor(db, p, { customerId: s2 }), null, 'a new agent has no prices');
  await ok(put([{ productId: p, min: 9500, max: 11000, price2: 10000, onSale2: true }, { productId: p2, price2: 5000, onSale2: false }]), '2-narx');
  assert.equal(priceFor(db, p, { customerId: s2 }).price, 10000);
  assert.equal(priceFor(db, p2, { customerId: s2 }), null, 'not ticked — not offered');
  assert.equal((await put([{ productId: p, price2: 12000 }])).status, 400, 'outside min / max');
  assert.equal((await put([{ productId: p, min: 12000 }])).status, 400, 'min > max');
  assert.equal((await put([{ productId: p2, price1: null, onSale1: true }])).status, 400, 'ticked without a price');
  // 1-narx: of this very agent, apart from the 2-narx and from the price types
  await ok(put([{ productId: p, price1: 9000, onSale1: true }]), '1-narx');
  assert.equal(priceFor(db, p, { agentId: a1 }).price, 9000);
  assert.equal(priceFor(db, p, { customerId: s2 }).price, 10000, 'the fields left out stay');
  const a9 = add('ag9', 'agent', 'Sobir');
  assert.equal(priceFor(db, p, { agentId: a9 }), null, 'another agent — other prices');
  await ok(call(app, 'POST', '/api/erp/sales/price-types', b, { name: 'Agent narx', target: 'layer', targets: ['agents'], items: [{ productId: p, price: 9900, onSale: true }] }), 'the agents at the till');
  assert.equal(priceFor(db, p, { agentId: a1 }).price, 9000, 'Savdo → Narxlar does not touch the loads');
  assert.equal((await call(app, 'POST', '/api/erp/sales/price-types', b, { name: 'Y', target: 'layer', targets: ['agents'] })).status, 400, 'one price type per group');
  assert.equal((await call(app, 'POST', '/api/erp/sales/price-types', b, { name: 'X', target: 'layer', targets: ['staff'], items: [{ productId: p, price: null, onSale: true }] })).status, 400, 'on sale without a price');
  assert.equal((await call(app, 'POST', '/api/erp/sales/price-types', b, { name: 'Z', target: 'layer', targets: ['shops'] })).status, 400, 'shops are not a target');
  // a quyma product is priced only with "Sotuvda mavjud" on in its card
  const semi = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Tvorog KG', kind: 'semi', unit: 'kg' }), 'semi')).id;
  const listed = async () => (await ok(call(app, 'GET', P, b), 'list')).products.some((x) => x.id === semi);
  assert.equal(await listed(), false);
  assert.match((await put([{ productId: semi, price1: 1, onSale1: true }])).body.error, /sotuvda mavjud emas/);
  await ok(call(app, 'PATCH', `/api/erp/products/${semi}`, b, { forSale: true }), 'switch on');
  assert.equal(await listed(), true);
  await ok(put([{ productId: semi, price1: 20000, onSale1: true, price2: 25000, onSale2: true }]), 'priced');
  assert.equal(priceFor(db, semi, { agentId: a1 }).price, 20000);
  await ok(call(app, 'PATCH', `/api/erp/products/${semi}`, b, { forSale: false }), 'switch off');
  assert.deepEqual([priceFor(db, semi, { agentId: a1 }), priceFor(db, semi, { customerId: s2 })], [null, null], 'off everywhere');

  // a manager may run shops but not set prices
  const m = add('man', 'manager', 'Menejer');
  const tm = await login(app, 'man', 'pass1234');
  assert.equal((await put([{ productId: p, price1: 1 }], tm)).status, 403);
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
  await ok(putPrice(app, b, p1, 'a', 7000), '1-narx');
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
  // Yangi (before the lock): only the agent changes it; after the lock the panel does, and the agent sees what changed
  const early = await put(b, { uuid: 'o-2', customerId: shop, deliveryDate: day, lines: [{ productId: p1, qty: 12 }] });
  assert.equal(early.status, 400); assert.match(early.body.error, /faqat agent/);
  const notYet = await ok(call(app, 'POST', '/api/erp/sales/orders/confirm', b, { ids: [o.id] }), 'confirm a Yangi one');
  assert.deepEqual([notYet.confirmed.length, !!notYet.short[0]?.early], [0, true]);
  // the agent moves it to another day and back
  const moved = await ok(call(app, 'POST', '/api/erp/sales/orders/move', T1, { ids: [o.id], day: new Date(Date.parse(day) + 864e5).toISOString().slice(0, 10) }), 'move');
  assert.equal(moved[0].delivery_date, new Date(Date.parse(day) + 864e5).toISOString().slice(0, 10));
  await ok(call(app, 'POST', '/api/erp/sales/orders/move', T1, { ids: [o.id], day }), 'move back');
  await ok(call(app, 'PUT', '/api/erp/sales/settings', b, { order_lock_hours: 72 }), 'lock first');
  const changed = await ok(put(b, { uuid: 'o-2', customerId: shop, deliveryDate: day, lines: [{ productId: p1, qty: 12 }] }), 'panel');
  assert.equal(changed.state, 'plan');
  assert.deepEqual(changed.changes.map((c) => [c.product_id, c.was, c.now]), [[p1, 10, 12]]);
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
  const fin = (await ok(call(app, 'GET', '/api/erp/warehouses', b), 'whs')).find((w) => w.stage_code === 'finished').id; // finished goods: the Tayyor mahsulot ombori
  await ok(call(app, 'PATCH', `/api/erp/warehouses/${fin}`, b, { allowNegative: false }), 'no minus'); // as the old separate warehouse
  const p1 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq 400', kind: 'finished', unit: 'dona' }), 'p1')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p1, qty: 100, unitCost: 5000 }] }), 'opening');
  await ok(putPrice(app, b, p1, 'base', 9000), 'price');
  await ok(putPrice(app, b, p1, 'a', 7000), '1-narx');
  const shop = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'Baraka', agentId: a1, openingBalance: 50000 }), 'shop')).id;
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  // an order delivered today (written earlier by the panel)
  await ok(call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: shop, deliveryDate: today, lines: [{ productId: p1, qty: 20 }] }), 'order');
  // not confirmed: nothing to load; the storekeeper confirms
  assert.deepEqual((await ok(call(app, 'GET', `/api/erp/sales/loading/${a1}?day=${today}`, TK), 'sheet0')).totals, []);
  await confirmAll(app, TK, ok);
  // no vehicle yet
  assert.equal((await call(app, 'POST', '/api/erp/sales/loads', TK, { agentId: a1, crates: 0, lines: [{ productId: p1, orderQty: 20 }] })).status, 400);
  const veh = (await ok(call(app, 'POST', '/api/erp/sales/vehicles', b, { name: 'Damas', agentId: a1 }), 'veh')).id;
  const vwh = db.prepare('SELECT warehouse_id FROM vehicles WHERE id = ?').get(veh).warehouse_id;
  const sheet = await ok(call(app, 'GET', `/api/erp/sales/loading/${a1}?day=${today}`, TK), 'sheet');
  assert.equal(sheet.shops.length, 1);
  assert.equal(sheet.shops[0].total_sum, 180000);
  assert.equal(sheet.totals[0].order_qty, 20);
  assert.equal(sheet.totals[0].stock, 100);
  // too much
  assert.equal((await call(app, 'POST', '/api/erp/sales/loads', TK, { agentId: a1, crates: 0, lines: [{ productId: p1, orderQty: 20, reserveQty: 200 }] })).status, 400);
  const l1 = await ok(call(app, 'POST', '/api/erp/sales/loads', TK, { uuid: 'L1', agentId: a1, crates: 0, lines: [{ productId: p1, orderQty: 20, reserveQty: 5 }] }), 'send');
  assert.equal(l1.status, 'sent');
  assert.equal(l1.total, 25);
  const stockIn = (wh) => db.prepare('SELECT COALESCE(SUM(qty), 0) q FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(wh, p1).q;
  assert.equal(stockIn(vwh), 0, 'nothing moves before the agent accepts');
  // the agent rejects; the storekeeper sends again; the agent accepts
  assert.equal((await ok(call(app, 'GET', '/api/erp/sales/my/loads', TA), 'my')).filter((x) => x.status === 'sent').length, 1);
  await ok(call(app, 'POST', `/api/erp/sales/loads/${l1.id}/reject`, TA, { reason: 'kam' }), 'reject');
  assert.equal(stockIn(fin), 100);
  const l2 = await ok(call(app, 'POST', '/api/erp/sales/loads', TK, { uuid: 'L2', agentId: a1, crates: 0, lines: [{ productId: p1, orderQty: 20, reserveQty: 10 }] }), 'send2');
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
  const fin = (await ok(call(app, 'GET', '/api/erp/warehouses', b), 'whs')).find((w) => w.stage_code === 'finished').id; // finished goods: the Tayyor mahsulot ombori
  await ok(call(app, 'PATCH', `/api/erp/warehouses/${fin}`, b, { allowNegative: false }), 'no minus'); // as the old separate warehouse
  const p1 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq', kind: 'finished', unit: 'dona' }), 'p1')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p1, qty: 100, unitCost: 5000 }] }), 'opening');
  await ok(putPrice(app, b, p1, 'base', 9000), 'price');
  await ok(putPrice(app, b, p1, 'a', 7000), '1-narx');
  const sA = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'A', agentId: a1 }), 'A')).id;
  const sB = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'B', agentId: a1 }), 'B')).id;
  const sC = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'C', agentId: a1 }), 'C')).id;
  await ok(call(app, 'POST', '/api/erp/sales/vehicles', b, { name: 'Damas', agentId: a1 }), 'veh');
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  for (const [s, q] of [[sA, 10], [sB, 20], [sC, 5]]) await ok(call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: s, deliveryDate: today, lines: [{ productId: p1, qty: q }] }), 'order');
  await confirmAll(app, TK, ok);
  const l = await ok(call(app, 'POST', '/api/erp/sales/loads', TK, { agentId: a1, crates: 0, lines: [{ productId: p1, orderQty: 35, reserveQty: 5 }] }), 'load');
  await ok(call(app, 'POST', `/api/erp/sales/loads/${l.id}/accept`, TA, {}), 'accept');
  const visit = (body) => call(app, 'POST', '/api/erp/sales/visits', TA, { nextOrder: next(p1), ...body });
  // A wants 16: 10 ordered + 5 reserve is the most (B and C still need 25 of the 40)
  let r = await visit({ uuid: 'v-a0', customerId: sA, sale: [{ productId: p1, qty: 16 }] });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /ko'pi bilan 15/);
  const va = await ok(visit({ uuid: 'v-a', customerId: sA, sale: [{ productId: p1, qty: 15 }], payment: { cash: 50000, card: 30000 } }), 'visit A');
  assert.equal(va.sale_sum, 135000);
  assert.equal(va.debt_after, 85000, 'the card part waits for the leader');
  assert.equal((await ok(visit({ uuid: 'v-a', customerId: sA, sale: [{ productId: p1, qty: 15 }] }), 'resend')).id, va.id, 'a re-send is the same visit');
  assert.equal((await visit({ uuid: 'v-a2', customerId: sA, sale: [{ productId: p1, qty: 1 }] })).status, 400, 'one visit per shop and day');
  assert.equal(db.prepare('SELECT status FROM sales_orders WHERE customer_id = ?').get(sA).status, 'delivered');
  // money: cash in the agent's cashbox, card in the main one
  const agentBox = db.prepare("SELECT id FROM cashboxes WHERE kind = 'agent' AND user_id = ?").get(a1).id;
  const bal = (id) => db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ?').get(id).a;
  assert.equal(bal(agentBox), 50000);
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id;
  assert.equal(bal(main), 0, 'card money is not in the main cashbox before the leader accepts it');
  const nc = await ok(call(app, 'GET', '/api/erp/sales/noncash?status=sent', b), 'waiting');
  assert.deepEqual(nc.map((x) => [x.shop, x.card, x.bank, x.agent]), [['A', 30000, 0, 'Ali']]);
  assert.equal((await call(app, 'POST', `/api/erp/sales/noncash/${nc[0].id}/accept`, TA, {})).status, 403, 'not the agent');
  await ok(call(app, 'POST', `/api/erp/sales/noncash/${nc[0].id}/accept`, b, {}), 'leader accepts');
  assert.equal(bal(main), 30000);
  assert.equal(db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM party_entries WHERE party_type = 'customer' AND party_id = ?").get(sA).a, 55000);
  assert.match((await call(app, 'POST', `/api/erp/sales/noncash/${nc[0].id}/accept`, b, {})).body.error, /Allaqachon/);
  // a visit is neither finished nor cancelled without the next order
  for (const body of [{ sale: [{ productId: p1, qty: 12 }] }, { skip: true, skipReason: "Do'kon yopiq" }]) {
    r = await visit({ uuid: 'v-n', customerId: sB, nextOrder: undefined, ...body });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /Keyingi tashrif uchun buyurtma yozing/);
  }
  // B takes less (12 of 20): partial; C is closed — its order is cancelled, its goods are free
  const vb = await ok(visit({ uuid: 'v-b', customerId: sB, sale: [{ productId: p1, qty: 12 }] }), 'visit B');
  assert.equal(db.prepare('SELECT status FROM sales_orders WHERE customer_id = ?').get(sB).status, 'partial');
  assert.ok(vb);
  await ok(visit({ uuid: 'v-c', customerId: sC, skip: true, skipReason: "Do'kon yopiq" }), 'skip C');
  assert.deepEqual(db.prepare('SELECT status, delivery_date FROM sales_orders WHERE customer_id = ? ORDER BY id').all(sC), [{ status: 'cancelled', delivery_date: today }, { status: 'new', delivery_date: plusDays(today, 3) }]);
  assert.deepEqual((await ok(call(app, 'GET', '/api/erp/sales/my', TA), 'free')).vehicle.band, {});
  // the vehicle: 40 − 15 − 12 = 13 left
  const vwh = db.prepare('SELECT warehouse_id FROM vehicles WHERE agent_id = ?').get(a1).warehouse_id;
  assert.equal(db.prepare('SELECT SUM(qty) q FROM stock_moves WHERE warehouse_id = ?').get(vwh).q, 13);
  // returns at A on a later visit: at most the 15 sold last time, at last sale's price, into the expired warehouse
  db.prepare("UPDATE sales_visits SET day = '2000-01-01' WHERE customer_id = ?").run(sA);
  db.prepare("UPDATE sales_orders SET delivery_date = '2000-01-01' WHERE customer_id = ? AND status = 'delivered'").run(sA);
  await ok(call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: sA, deliveryDate: today, lines: [{ productId: p1, qty: 1 }], confirm: true }), 'the order of the next visit');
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
  assert.deepEqual(my.shops.find((s) => s.id === sA).last_sale, {}, 'the last visit had no sale');
  assert.equal(my.shops.find((s) => s.id === sB).last_sale[p1].qty, 12);
  // visit documents cannot be cancelled from the warehouse
  assert.equal((await call(app, 'POST', `/api/erp/docs/${va.sale_doc}/cancel`, b, { reason: 'x' })).status, 400);
});

test('evening: the agent sends the vehicle back and the cash; storekeeper / cashier accept or reject; writeoff; statuses; orders fixed after loading', async () => {
  const { app, db, add, b, ok } = await base();
  const a1 = add('ag1', 'agent', 'Ali'); add('keep', 'storekeeper', 'Aziz');
  const TA = await login(app, 'ag1', 'pass1234'); const TK = await login(app, 'keep', 'pass1234');
  const fin = (await ok(call(app, 'GET', '/api/erp/warehouses', b), 'whs')).find((w) => w.stage_code === 'finished').id; // finished goods: the Tayyor mahsulot ombori
  await ok(call(app, 'PATCH', `/api/erp/warehouses/${fin}`, b, { allowNegative: false }), 'no minus'); // as the old separate warehouse
  const p1 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq', kind: 'finished', unit: 'dona' }), 'p1')).id;
  const p2 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Smetana', kind: 'finished', unit: 'dona' }), 'p2')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p1, qty: 100, unitCost: 5000 }, { productId: p2, qty: 100, unitCost: 8000 }] }), 'opening');
  for (const p of [p1, p2]) { await ok(putPrice(app, b, p, 'base', 10000), 'price'); await ok(putPrice(app, b, p, 'a', 7000), '1-narx'); }
  const sA = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'A', agentId: a1 }), 'A')).id;
  await ok(call(app, 'POST', '/api/erp/sales/vehicles', b, { name: 'Damas', agentId: a1 }), 'veh');
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  await ok(call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: sA, deliveryDate: today, lines: [{ productId: p1, qty: 10 }] }), 'order');
  await confirmAll(app, TK, ok);
  await ok(call(app, 'PUT', `/api/erp/sales/agent-settings/${a1}`, b, { returnLimitOff: true }), 'no return limit'); // the shop has no visit yet
  const l = await ok(call(app, 'POST', '/api/erp/sales/loads', TK, { agentId: a1, crates: 0, lines: [{ productId: p1, orderQty: 10, reserveQty: 10 }, { productId: p2, reserveQty: 5 }] }), 'load');
  // once the load is sent, nobody (not even the panel) changes today's order
  const ch = await call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: sA, deliveryDate: today, lines: [{ productId: p1, qty: 12 }] });
  assert.equal(ch.status, 400);
  assert.match(ch.body.error, /yuklama berilgan/);
  await ok(call(app, 'POST', `/api/erp/sales/loads/${l.id}/accept`, TA, {}), 'accept');
  await ok(call(app, 'POST', '/api/erp/sales/visits', TA, { customerId: sA, sale: [{ productId: p1, qty: 10 }], returns: [{ productId: p1, qty: 3 }], payment: { cash: 60000 }, nextOrder: next(p1) }), 'visit');
  const pl = (code) => db.prepare('SELECT COALESCE(SUM(e.amount), 0) a FROM pnl_entries e WHERE e.code = ?').get(code).a;
  // the company sold the load to the agent at the 1-narx; the shop's sale and return are the agent's
  assert.equal(pl('sales_revenue'), 25 * 7000);
  assert.equal(pl('cogs'), 20 * 5000 + 5 * 8000);
  // statuses: the returned goods are "Muddati o'tgan"
  const v = db.prepare('SELECT * FROM vehicles WHERE agent_id = ?').get(a1);
  const st1 = await ok(call(app, 'GET', `/api/erp/stock?warehouseId=${v.expired_warehouse_id}`, b), 'stock');
  assert.equal(st1.rows[0].expired_qty, 3);
  // the agent writes off 1 broken smetana at their own fault: they still owe its 1-narx, nothing more
  const reasons = await ok(call(app, 'GET', '/api/erp/sales/my/reasons', TA), 'reasons');
  const staffReason = reasons.find((r) => r.charge === 'staff');
  await ok(call(app, 'POST', '/api/erp/sales/my/writeoff', TA, { reasonId: staffReason.id, lines: [{ productId: p2, qty: 1, place: 'clean' }] }), 'writeoff');
  const stt = await ok(call(app, 'GET', '/api/erp/sales/my/statement', TA), 'statement');
  assert.equal(stt.balance, 175000);
  // the agent sends everything back; nothing moves until the storekeeper accepts
  const sh = await ok(call(app, 'GET', `/api/erp/sales/evening/${a1}`, TK), 'sheet');
  assert.deepEqual(sh.clean.map((r) => [r.product, r.qty]), [['Qatiq', 10], ['Smetana', 4]]);
  assert.deepEqual(sh.expired.map((r) => [r.product, r.qty]), [['Qatiq', 3]]);
  const r1 = await ok(call(app, 'POST', '/api/erp/sales/my/return', TA, { crates: 0 }), 'return');
  assert.equal(r1.status, 'sent');
  assert.equal((await call(app, 'POST', '/api/erp/sales/my/return', TA, { crates: 0 })).status, 400, 'one waiting return at a time');
  const qty = (wh, p) => db.prepare('SELECT COALESCE(SUM(qty), 0) q FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(wh, p).q;
  assert.equal(qty(fin, p1), 80);
  await ok(call(app, 'POST', `/api/erp/sales/returns/${r1.id}/reject`, TK, { reason: 'qayta sanang' }), 'reject');
  assert.equal(qty(v.warehouse_id, p1), 10, 'rejected: still in the vehicle');
  const r2 = await ok(call(app, 'POST', '/api/erp/sales/my/return', TA, { crates: 0 }), 'return2');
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
  // the account: 25 loaded, 14 clean + 3 expired given back, 60 000 paid (4 000 too much)
  const st3 = await ok(call(app, 'GET', '/api/erp/sales/my/statement', TA), 'statement 2');
  assert.deepEqual(st3.rows.map((r) => r.amount).sort((x, y) => x - y), [-98000, -60000, -21000, 175000]);
  assert.equal(st3.balance, -4000);
  assert.equal(pl('sales_revenue'), 8 * 7000);
  assert.equal(pl('cogs'), 7 * 5000 + 8000);
});

test('reports: order vs sale, sales by agent / shop / product, debts per agent, shop statement, returns, analytics', async () => {
  const { app, db, add, b, ok } = await base();
  const a1 = add('ag1', 'agent', 'Ali'); add('keep', 'storekeeper', 'Aziz'); add('man', 'manager', 'Menejer');
  const TA = await login(app, 'ag1', 'pass1234'); const TK = await login(app, 'keep', 'pass1234'); const TM = await login(app, 'man', 'pass1234');
  const fin = (await ok(call(app, 'GET', '/api/erp/warehouses', b), 'whs')).find((w) => w.stage_code === 'finished').id; // finished goods: the Tayyor mahsulot ombori
  await ok(call(app, 'PATCH', `/api/erp/warehouses/${fin}`, b, { allowNegative: false }), 'no minus'); // as the old separate warehouse
  const p1 = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq', kind: 'finished', unit: 'dona' }), 'p1')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p1, qty: 100, unitCost: 5000 }] }), 'opening');
  await ok(putPrice(app, b, p1, 'base', 10000), 'price');
  await ok(putPrice(app, b, p1, 'a', 7000), '1-narx');
  const sA = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'A', agentId: a1, creditLimit: 50000 }), 'A')).id;
  const sB = (await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name: 'B', agentId: a1 }), 'B')).id;
  await ok(call(app, 'POST', '/api/erp/sales/vehicles', b, { name: 'Damas', agentId: a1 }), 'veh');
  const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  await ok(call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: sA, deliveryDate: today, lines: [{ productId: p1, qty: 10 }] }), 'oA');
  await ok(call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: sB, deliveryDate: today, lines: [{ productId: p1, qty: 5 }] }), 'oB');
  await confirmAll(app, TK, ok);
  await ok(call(app, 'PUT', `/api/erp/sales/agent-settings/${a1}`, b, { returnLimitOff: true }), 'no return limit');
  const l = await ok(call(app, 'POST', '/api/erp/sales/loads', TK, { agentId: a1, crates: 0, lines: [{ productId: p1, orderQty: 15, reserveQty: 5 }] }), 'load');
  await ok(call(app, 'POST', `/api/erp/sales/loads/${l.id}/accept`, TA, {}), 'accept');
  // A takes 12 (2 more, from the reserve) and returns 2; B takes 3 (2 less) and pays 30 000
  await ok(call(app, 'POST', '/api/erp/sales/visits', TA, { customerId: sA, sale: [{ productId: p1, qty: 12 }], returns: [{ productId: p1, qty: 2 }], nextOrder: next(p1) }), 'vA');
  await ok(call(app, 'POST', '/api/erp/sales/visits', TA, { customerId: sB, sale: [{ productId: p1, qty: 3 }], payment: { cash: 30000 }, nextOrder: next(p1) }), 'vB');
  const q = `from=${today}&to=${today}`;
  const ovs = await ok(call(app, 'GET', `/api/erp/sales/reports/order-vs-sale?${q}`, b), 'ovs');
  assert.deepEqual(ovs.rows.map((r) => [r.shop, r.ordered, r.sold, r.diff]), [['A', 10, 12, 2], ['B', 5, 3, -2]]);
  assert.deepEqual([ovs.agents[0].ordered, ovs.agents[0].sold, ovs.agents[0].more, ovs.agents[0].less], [15, 15, 2, 2]);
  const sales = await ok(call(app, 'GET', `/api/erp/sales/reports/sales?${q}&group=agent`, b), 'sales');
  assert.deepEqual([sales.rows[0].sale, sales.rows[0].ret, sales.rows[0].net, sales.rows[0].paid], [150000, 20000, 130000, 30000]);
  assert.equal(sales.rows[0].profit, 130000 - (15 - 2) * 7000);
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

// ---------------------------------------------------------------- the agent app's rules (2026-12-17)
// One agent with a vehicle, two products (100 each in the warehouse), shops A, B, C.
async function world(stock = 100) {
  const w = await base(); const { app, add, b, ok } = w;
  const a1 = add('ag1', 'agent', 'Ali'); add('keep', 'storekeeper', 'Aziz');
  const TA = await login(app, 'ag1', 'pass1234'); const TK = await login(app, 'keep', 'pass1234');
  const fin = (await ok(call(app, 'GET', '/api/erp/warehouses', b), 'whs')).find((x) => x.stage_code === 'finished').id;
  const p = [];
  for (const name of ['Qatiq', 'Smetana']) {
    const id = (await ok(call(app, 'POST', '/api/erp/products', b, { name, kind: 'finished', unit: 'dona' }), name)).id;
    for (const [s, x] of [['base', 10000], ['r', 10000], ['a', 7000]]) await ok(putPrice(app, b, id, s, x), 'price');
    p.push(id);
  }
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: fin }, lines: p.map((productId) => ({ productId, qty: stock, unitCost: 5000 })) }), 'opening');
  const shops = [];
  for (const name of ['A', 'B', 'C']) shops.push((await ok(call(app, 'POST', '/api/erp/sales/shops', b, { name, agentId: a1 }), name)).id);
  await ok(call(app, 'POST', '/api/erp/sales/vehicles', b, { name: 'Damas', agentId: a1 }), 'veh');
  const today = localToday();
  const bad = async (pr, re) => { const r = await pr; assert.equal(r.status, 400, JSON.stringify(r.body)); assert.match(r.body.error, re); return r.body.error; };
  return { ...w, a1, TA, TK, fin, p, shops, today, bad,
    order: (shop, qty, t = b, more = {}) => call(app, 'PUT', '/api/erp/sales/orders', t, { customerId: shop, deliveryDate: today, lines: [{ productId: p[0], qty }], ...more }),
    visit: (body) => call(app, 'POST', '/api/erp/sales/visits', TA, { nextOrder: next(p[0]), ...body }),
    act: (body) => call(app, 'POST', '/api/erp/sales/actions', TA, body),
    perms: (x) => ok(call(app, 'PUT', `/api/erp/sales/agent-settings/${a1}`, b, { perms: x }), 'perms'),
    load: async (orderQty, reserveQty = 0) => {
      const l = await ok(call(app, 'POST', '/api/erp/sales/loads', TK, { agentId: a1, crates: 0, lines: [{ productId: p[0], orderQty, reserveQty }] }), 'load');
      return ok(call(app, 'POST', `/api/erp/sales/loads/${l.id}/accept`, TA, {}), 'accept');
    },
    qty: (wh, pid) => w.db.prepare('SELECT COALESCE(SUM(qty), 0) q FROM stock_moves WHERE warehouse_id = ? AND product_id = ?').get(wh, pid).q,
    veh: () => w.db.prepare('SELECT * FROM vehicles WHERE agent_id = ?').get(a1),
    debt: (id) => w.db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM party_entries WHERE party_type = 'customer' AND party_id = ?").get(id).a };
}

test('confirmation: the oldest orders first, a short one waits, its goods are kept from the till, the reserve and other orders', async () => {
  const { app, b, ok, TK, TA, p, shops, today, bad, order, load, a1 } = await world(30);
  const ids = [];
  for (const [i, q] of [[0, 12], [1, 10], [2, 15]]) ids.push((await ok(order(shops[i], q), 'order')).id);
  const board = await ok(call(app, 'GET', `/api/erp/sales/orders/confirm?to=${today}`, TK), 'board');
  assert.deepEqual(board.orders.map((o) => [o.shop, o.short, o.lines[0].free, o.lines[0].lack]), [['A', false, 30, 0], ['B', false, 18, 0], ['C', true, 8, 7]]);
  assert.deepEqual(board.products.map((x) => [x.waiting, x.free, x.missing]), [[37, 30, 7]]);
  assert.equal((await call(app, 'POST', '/api/erp/sales/orders/confirm', TA, { to: today })).status, 403, 'the agent does not confirm');
  const r = await ok(call(app, 'POST', '/api/erp/sales/orders/confirm', TK, { to: today }), 'confirm');
  assert.deepEqual(r.confirmed.map((o) => o.shop), ['A', 'B']);
  assert.deepEqual(r.short.map((o) => [o.shop, o.lines[0].free, o.lines[0].lack]), [['C', 8, 7]]);
  // the storekeeper changes the short order by hand: never more than what is free
  await bad(order(shops[2], 9, TK, { confirm: true }), /bo'sh 8/);
  assert.equal((await ok(order(shops[2], 8, TK, { confirm: true }), 'C less')).confirmed, true);
  await bad(order(shops[0], 13, TK), /bo'sh 12/); // a confirmed order, too: only its own 12 are left
  await bad(call(app, 'PUT', '/api/erp/sales/orders', TA, { customerId: shops[0], deliveryDate: today, lines: [{ productId: p[0], qty: 5 }] }), /tasdiqlangan/i);
  // unconfirmed: the goods are free again, for another shop
  await ok(call(app, 'POST', `/api/erp/sales/orders/${ids[1]}/unconfirm`, TK, {}), 'unconfirm');
  // the stock shows the Band part (A 12 + C 8); one order still waits on the storekeeper's first screen
  const seen = (await ok(call(app, 'GET', '/api/erp/stock', b), 'stock')).rows.filter((r) => r.band);
  assert.deepEqual(seen.map((r) => [r.product, r.qty, r.band]), [['Qatiq', 30, 20]]);
  assert.match((await ok(call(app, 'GET', '/api/mobile/today', TK), 'today')).tasks.find((t) => t.go === 'orders').title, /: 1 ta buyurtma tasdiqlanmagan$/);
  const row = async () => (await ok(call(app, 'GET', `/api/erp/sales/loading?day=${today}`, TK), 'day')).agents.find((x) => x.id === a1);
  assert.deepEqual([(await row()).to_load, (await row()).unconfirmed], [2, 1]);
  // the till sells only the free 10
  await bad(call(app, 'POST', '/api/erp/sales/pos/sale', b, { uuid: 'p1', lines: [{ productId: p[0], qty: 11 }], payments: [{ method: 'cash', amount: 110000 }] }), /band/);
  await ok(call(app, 'POST', '/api/erp/sales/pos/sale', b, { uuid: 'p2', lines: [{ productId: p[0], qty: 4 }], payments: [{ method: 'cash', amount: 40000 }] }), 'pos');
  // the load: exactly the confirmed orders; the reserve from what is free (6)
  const send = (orderQty, reserveQty) => call(app, 'POST', '/api/erp/sales/loads', TK, { agentId: a1, crates: 0, lines: [{ productId: p[0], orderQty, reserveQty }] });
  await bad(send(19, 0), /tasdiqlangan buyurtmalar bo'yicha 20/);
  await bad(send(20, 7), /yetarli emas/);
  await load(20, 2);
  const my = await ok(call(app, 'GET', '/api/erp/sales/my', TA), 'my');
  assert.deepEqual([my.vehicle.stock[p[0]], my.vehicle.band[p[0]]], [22, 20]);
  assert.deepEqual(my.open_visits.map((o) => [o.shop, o.status]), [['A', 'loaded'], ['C', 'loaded']], 'B is not confirmed: no visit');
  await bad(order(shops[0], 5), /yuklama berilgan/);
  // a later, second load for the order confirmed afterwards; nobody loads what the first one took
  await ok(order(shops[1], 3, TK, { confirm: true }), 'B less');
  assert.equal((await ok(call(app, 'GET', `/api/erp/sales/loading/${a1}?day=${today}`, TK), 'sheet')).totals[0].left, 3);
  await load(3);
});

test('a load waiting for the agent and other confirmed orders keep their goods from a reserve', async () => {
  const { app, ok, TK, p, shops, today, bad, order, a1 } = await world(20);
  const tomorrow = plusDays(today, 1);
  await ok(order(shops[0], 12, TK, { deliveryDate: tomorrow, confirm: true }), 'tomorrow');
  const send = (reserveQty) => call(app, 'POST', '/api/erp/sales/loads', TK, { agentId: a1, crates: 0, lines: [{ productId: p[0], reserveQty }] });
  await bad(send(9), /band/);
  const l = await ok(send(8), 'reserve 8');
  await bad(order(shops[1], 1, TK, { confirm: true }), /bo'sh 0/);
  await ok(call(app, 'POST', `/api/erp/sales/loads/${l.id}/cancel`, TK, {}), 'cancel the load');
  await ok(order(shops[1], 8, TK, { confirm: true }), 'free again');
});

test('the order date: the standard day, later only with the permission, earlier never; order permissions; the lock at 22:00', async () => {
  const { app, b, db, ok, TA, p, shops, today, bad, perms } = await world();
  const put = (day, qty = 5, uuid = undefined) => call(app, 'PUT', '/api/erp/sales/orders', TA, { uuid, customerId: shops[0], deliveryDate: day, lines: [{ productId: p[0], qty }] });
  await bad(put(plusDays(today, 2)), /oldin bo'lmaydi/);
  await bad(put(plusDays(today, 5)), /ruxsatingiz yo'q/);
  // earlier: from tomorrow up to the standard day, never today; it opens no later day
  await perms({ order_early: true });
  await bad(put(today), /Bugunga buyurtma yozib bo'lmaydi/);
  await bad(put(plusDays(today, 5)), /ruxsatingiz yo'q/);
  const early = async (n, shop) => (await ok(call(app, 'PUT', '/api/erp/sales/orders', TA, { customerId: shop, deliveryDate: plusDays(today, n), lines: [{ productId: p[0], qty: 1 }] }), `+${n}`)).delivery_date;
  assert.deepEqual([await early(1, shops[2]), await early(2, shops[2])], [plusDays(today, 1), plusDays(today, 2)]);
  await perms({ order_early: false, order_date: true });
  await bad(put(plusDays(today, 1)), /oldin bo'lmaydi/);
  const o = await ok(put(plusDays(today, 5)), 'later');
  assert.equal(o.lock_at, `${plusDays(today, 3)} 22:00`);
  await perms({ order_edit: false, order_cancel: false });
  assert.equal((await ok(put(plusDays(today, 5)), 're-send')).id, o.id, 'the same order again is not a change');
  await bad(put(plusDays(today, 5), 6), /o'zgartirishga ruxsatingiz yo'q/);
  await bad(call(app, 'POST', `/api/erp/sales/orders/${o.id}/cancel`, TA, {}), /ruxsatingiz yo'q/);
  // ordinary orders off: only for a shop whose visit is open
  await perms({ order: false });
  const other = (lines) => call(app, 'PUT', '/api/erp/sales/orders', TA, { customerId: shops[1], deliveryDate: plusDays(today, 3), lines });
  await bad(other([{ productId: p[0], qty: 1 }]), /Oddiy buyurtma/);
  await ok(call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: shops[1], deliveryDate: today, lines: [{ productId: p[0], qty: 1 }], confirm: true }), 'a visit today');
  await ok(other([{ productId: p[0], qty: 1 }]), 'the next order of an open visit, before Keldim');
  // and the visit then needs no order of its own
  await ok(call(app, 'POST', '/api/erp/sales/visits', TA, { customerId: shops[1], payment: { cash: 1000 } }), 'visit');
  assert.ok(db.prepare('SELECT next_order_id FROM sales_visits WHERE customer_id = ?').get(shops[1]).next_order_id);
  await bad(call(app, 'POST', '/api/erp/sales/visits', TA, { customerId: shops[2], payment: { cash: 1000 } }), /rejalanmagan/);
});

test('ordinary actions: only Yangi goods, a return without a limit but not with an open visit, any sum; reports count them; switched off by permission', async () => {
  const { app, b, db, ok, TA, TK, p, shops, today, bad, order, load, act, visit, perms, debt } = await world();
  await ok(order(shops[0], 10, TK, { confirm: true }), 'A');
  await load(10, 5);
  await bad(act({ kind: 'sale', customerId: shops[1], lines: [{ productId: p[0], qty: 6 }] }), /band 10; sotish mumkin: 5/);
  const s = await ok(act({ uuid: 's1', kind: 'sale', customerId: shops[1], lines: [{ productId: p[0], qty: 2 }] }), 'sale');
  assert.equal((await ok(act({ uuid: 's1', kind: 'sale', customerId: shops[1], lines: [{ productId: p[0], qty: 2 }] }), 're-send')).id, s.id);
  assert.deepEqual([s.sum, s.debt_before, s.debt_after], [20000, 0, 20000]);
  await ok(act({ kind: 'payment', customerId: shops[1], payment: { cash: 50000 } }), 'more than the debt');
  assert.equal(debt(shops[1]), -30000);
  await ok(act({ kind: 'return', customerId: shops[1], lines: [{ productId: p[0], qty: 40 }] }), 'no limit');
  await bad(act({ kind: 'return', customerId: shops[0], lines: [{ productId: p[0], qty: 1 }] }), /ochiq tashrif/);
  // an ordinary sale never raises the visit's return limit
  await ok(act({ kind: 'sale', customerId: shops[0], lines: [{ productId: p[0], qty: 3 }] }), 'ordinary sale at A');
  await bad(visit({ customerId: shops[0], returns: [{ productId: p[0], qty: 1 }] }), /0 ta sotilgan/);
  await ok(visit({ customerId: shops[0], sale: [{ productId: p[0], qty: 10 }] }), 'visit A');
  const rep = await ok(call(app, 'GET', `/api/erp/sales/reports/sales?from=${today}&to=${today}`, b), 'report');
  assert.deepEqual([rep.rows[0].visits, rep.rows[0].sale, rep.rows[0].ret, rep.rows[0].paid], [1, 150000, 400000, 50000]);
  const ev = await ok(call(app, 'GET', '/api/erp/sales/my/evening', TA), 'evening');
  assert.deepEqual([ev.day_figures.sale, ev.day_figures.returns, ev.day_figures.cash], [150000, 400000, 50000]);
  // the history of one shop; the agent is not told which ones were ordinary
  const h = await ok(call(app, 'GET', `/api/erp/sales/my/history?customerId=${shops[1]}`, TA), 'history');
  assert.deepEqual(h.map((x) => x.kind).sort(), ['payment', 'return', 'sale']);
  assert.ok(h.every((x) => x.source === undefined && /ruxsatingiz/.test(x.block)));
  assert.equal((await ok(call(app, 'GET', `/api/erp/sales/actions?customerId=${shops[1]}`, b), 'panel'))[0].source, 'direct');
  await perms({ sale: false, return: false, payment: false });
  for (const body of [{ kind: 'sale', lines: [{ productId: p[0], qty: 1 }] }, { kind: 'return', lines: [{ productId: p[0], qty: 1 }] }, { kind: 'payment', payment: { cash: 1 } }]) await bad(act({ customerId: shops[1], ...body }), /ruxsatingiz yo'q/);
  // not from the warehouse documents
  await bad(call(app, 'POST', `/api/erp/docs/${s.id}/cancel`, b, { reason: 'x' }), /Amallar tarixidan/);
  assert.equal(db.prepare('SELECT status FROM docs WHERE id = ?').get(s.id).status, 'posted');
});

test('sending goods back: not with an open visit, whole or in part; cancelling by the agent until then, afterwards by the leader', async () => {
  const { app, b, db, ok, TA, TK, p, shops, fin, bad, order, load, act, visit, perms, qty, veh, debt } = await world();
  const box = () => db.prepare("SELECT COALESCE(SUM(e.amount), 0) a FROM cash_entries e JOIN cashboxes c ON c.id = e.cashbox_id WHERE c.kind = 'agent'").get().a;
  const main = () => db.prepare('SELECT COALESCE(SUM(e.amount), 0) a FROM cash_entries e JOIN cashboxes c ON c.id = e.cashbox_id WHERE c.is_main = 1').get().a;
  await ok(order(shops[0], 10, TK, { confirm: true }), 'A');
  await load(10, 10);
  const back = (lines) => call(app, 'POST', '/api/erp/sales/my/return', TA, { crates: 0, lines });
  await bad(back([{ productId: p[0], qty: 1 }]), /yakunlang yoki bekor qiling: A/);
  const v = await ok(visit({ customerId: shops[0], sale: [{ productId: p[0], qty: 10 }], payment: { cash: 60000 } }), 'visit');
  const ret = await ok(act({ kind: 'return', customerId: shops[1], lines: [{ productId: p[0], qty: 4 }] }), 'return');
  // without the permission; with it the goods and the money go back, the shop is to be visited again
  const cancelV = (t, id, reason = 'xato') => call(app, 'POST', `/api/erp/sales/visits/${id}/cancel`, t, { reason });
  await bad(cancelV(TA, v.id), /ruxsatingiz yo'q/);
  await perms({ visit_cancel: true, sale_cancel: true, return_cancel: true, payment_cancel: true });
  await bad(cancelV(TA, v.id, ''), /sababini/);
  await ok(cancelV(TA, v.id), 'cancel the visit');
  assert.deepEqual([qty(veh().warehouse_id, p[0]), box(), debt(shops[0])], [20, 0, 0]);
  const my = await ok(call(app, 'GET', '/api/erp/sales/my', TA), 'my');
  assert.deepEqual([my.vehicle.band[p[0]], my.open_visits.map((o) => o.status)], [10, ['loaded']]);
  const v2 = await ok(visit({ customerId: shops[0], sale: [{ productId: p[0], qty: 10 }], payment: { cash: 60000 } }), 'again');
  // one document of the visit: the payment alone, then a new ordinary one
  await ok(call(app, 'POST', `/api/erp/sales/actions/${v2.pay_doc}/cancel`, TA, { reason: 'summa xato' }), 'cancel the payment');
  assert.deepEqual([box(), debt(shops[0])], [0, 100000]);
  assert.equal(db.prepare('SELECT paid_cash FROM sales_visits WHERE id = ?').get(v2.id).paid_cash, 0);
  const pay = await ok(act({ kind: 'payment', customerId: shops[0], payment: { cash: 70000 } }), 'payment');
  // a part goes back: 3 of the 10 free ones and all 4 returned
  await bad(back([{ productId: p[0], qty: 11 }]), /qaytarish mumkin 10/);
  const r = await ok(back([{ productId: p[0], qty: 3 }, { productId: p[0], qty: 4, place: 'expired' }]), 'part');
  // what is on its way back is not sold meanwhile
  await bad(act({ kind: 'sale', customerId: shops[1], lines: [{ productId: p[0], qty: 8 }] }), /sotish mumkin: 7/);
  await ok(call(app, 'POST', `/api/erp/sales/returns/${r.id}/accept`, TK, {}), 'accept');
  assert.deepEqual([qty(fin, p[0]), qty(veh().warehouse_id, p[0]), qty(veh().expired_warehouse_id, p[0])], [83, 7, 0]);
  const h = await ok(call(app, 'POST', '/api/erp/sales/my/cash', TA, { amount: 70000 }), 'cash');
  await ok(call(app, 'POST', `/api/erp/sales/handovers/${h.id}/accept`, b, {}), 'cash accepted');
  // now only the leader
  const cancelA = (t, id) => call(app, 'POST', `/api/erp/sales/actions/${id}/cancel`, t, { reason: 'rahbar' });
  for (const id of [ret.id, pay.id, v2.sale_doc]) await bad(cancelA(TA, id), /faqat rahbar/);
  await ok(cancelA(b, pay.id), 'the money: from the main cashbox');
  assert.deepEqual([box(), main(), debt(shops[0])], [0, 0, 100000]);
  const vozvrat = db.prepare("SELECT id FROM warehouses WHERE stage_code = 'returns'").get().id;
  assert.equal(qty(vozvrat, p[0]), 4);
  await ok(cancelA(b, ret.id), 'the returned goods: from the warehouse');
  assert.deepEqual([qty(vozvrat, p[0]), qty(veh().expired_warehouse_id, p[0]), debt(shops[1])], [0, 0, 0]);
  await ok(cancelV(b, v2.id), 'the visit: goods back into the vehicle');
  assert.deepEqual([qty(veh().warehouse_id, p[0]), debt(shops[0])], [17, 0]);
  assert.equal(db.prepare('SELECT status FROM sales_orders WHERE id = ?').get(v2.order_id).status, 'cancelled', 'the goods stay Yangi');
  for (const t of ['stock_moves', 'pnl_entries']) assert.ok(Math.abs(db.prepare(`SELECT COALESCE(SUM(${t === 'stock_moves' ? 'cost' : 'amount'}), 0) a FROM ${t} WHERE doc_id IN (SELECT id FROM docs WHERE source IN ('visit', 'direct'))`).get().a) < 0.01, t);
});

test('the return limit is the last visit; the suggestion; shops not visited for days', async () => {
  const { app, b, db, ok, TA, p, shops, today, bad, order, load, visit, TK } = await world();
  // two earlier visits of A: sold 8 then 12
  let n = 0;
  for (const q of [8, 12]) {
    await ok(order(shops[0], q, TK, { confirm: true }), 'order');
    await load(q);
    await ok(visit({ customerId: shops[0], sale: [{ productId: p[0], qty: q }], returns: n ? [{ productId: p[0], qty: 2 }] : [] }), 'visit');
    const back = plusDays(today, n ? -4 : -8); n += 1;
    db.prepare('UPDATE sales_visits SET day = ? WHERE customer_id = ? AND day = ?').run(back, shops[0], today);
    db.prepare("UPDATE sales_orders SET delivery_date = ? WHERE customer_id = ? AND delivery_date = ? AND status = 'delivered'").run(back, shops[0], today);
  }
  const shop = async () => (await ok(call(app, 'GET', '/api/erp/sales/my', TA), 'my')).shops.find((s) => s.id === shops[0]);
  assert.equal((await shop()).last_sale[p[0]].qty, 12, 'not 20');
  assert.equal((await shop()).suggested, null, 'paused: off until it is switched on');
  await ok(call(app, 'PUT', '/api/erp/sales/settings', b, { suggest_on: 1 }), 'on');
  assert.equal((await shop()).suggested[p[0]], 8, '(8 + 12) / 2 − 2');
  await ok(call(app, 'PUT', '/api/erp/sales/settings', b, { suggest_visits: 1 }), 'last visit');
  assert.equal((await shop()).suggested[p[0]], 10);
  await ok(call(app, 'PUT', '/api/erp/sales/settings', b, { suggest_on: 0 }), 'off');
  assert.equal((await shop()).suggested, null);
  await ok(order(shops[0], 1, TK, { confirm: true }), 'today');
  await bad(visit({ customerId: shops[0], returns: [{ productId: p[0], qty: 13 }] }), /12 ta sotilgan/);
  const un = async (days) => (await ok(call(app, 'GET', `/api/erp/sales/reports/unvisited?days=${days}`, b), 'unvisited')).rows.map((r) => [r.shop, r.last_visit]);
  assert.deepEqual((await un(3)).filter((r) => r[1]), [['A', plusDays(today, -4)]]);
  assert.equal((await un(5)).filter((r) => r[1]).length, 0);
  assert.deepEqual((await un(3)).map((r) => r[0]), ['A'], 'B and C were added today');
  db.prepare("UPDATE customers SET created_at = datetime('now', '-6 days') WHERE id = ?").run(shops[1]);
  assert.deepEqual((await un(5)).map((r) => r[0]), ['B'], 'never visited, added six days ago');
});

test('the return limit passes over a cancelled visit; a visit without a sale makes it 0; an empty visit only after the warning', async () => {
  const { app, b, ok, bad, p, shops, today, order, visit, load, db, TK } = await world();
  const shift = (n) => { // the days before: what was done today becomes n days old
    db.prepare("UPDATE sales_visits SET day = date(day, ?) WHERE customer_id = ?").run(`-${n} days`, shops[0]);
    db.prepare("UPDATE sales_orders SET status = 'cancelled' WHERE customer_id = ? AND status = 'new'").run(shops[0]);
    db.prepare("UPDATE sales_orders SET delivery_date = date(delivery_date, ?) WHERE customer_id = ? AND status <> 'new'").run(`-${n} days`, shops[0]);
  };
  const day = async (q) => { await ok(order(shops[0], q, TK, { confirm: true }), 'order'); await load(q); };
  await day(10);
  const v1 = await ok(visit({ customerId: shops[0], sale: [{ productId: p[0], qty: 10 }] }), 'visit 1');
  shift(6);
  // visit 2: given up before it was finished ("Bekor qilish")
  await day(5);
  await ok(visit({ customerId: shops[0], skip: true, skipReason: 'Yopiq' }), 'visit 2, not made');
  shift(3);
  // visit 3: finished, then cancelled
  await day(3);
  await bad(visit({ customerId: shops[0], returns: [{ productId: p[0], qty: 11 }] }), /10 ta sotilgan/);
  const v3 = await ok(visit({ customerId: shops[0], sale: [{ productId: p[0], qty: 3 }] }), 'visit 3');
  await ok(call(app, 'POST', `/api/erp/sales/visits/${v3.id}/cancel`, b, { reason: 'xato' }), 'cancelled');
  shift(3);
  await day(2);
  await bad(visit({ customerId: shops[0], returns: [{ productId: p[0], qty: 11 }] }), /10 ta sotilgan/);
  // nothing in it: the agent must say yes to the warning; then the next limit is 0
  await bad(visit({ customerId: shops[0] }), /ogohlantirishni tasdiqlang/);
  const v4 = await ok(visit({ customerId: shops[0], confirmed: true }), 'empty visit');
  assert.equal(v4.status, 'done');
  shift(3);
  await day(1);
  await bad(visit({ customerId: shops[0], returns: [{ productId: p[0], qty: 1 }] }), /0 ta sotilgan/);
  assert.ok(v1.id && today);
});

test('1-narx: the company sells to the agent; it is fixed while goods are in the vehicle; the agent\'s debt, the dashboard and the report use it, never the 2-narx', async () => {
  const { app, b, db, ok, bad, TA, TK, p, shops, a1, today, act, veh } = await world();
  const F = '/api/erp/finance';
  const debtA = async () => (await ok(call(app, 'GET', '/api/erp/sales/agents', b), 'agents')).find((x) => x.id === a1).balance;
  const pl = (code) => db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM pnl_entries WHERE code = ?').get(code).a;
  const send = (lines) => call(app, 'POST', '/api/erp/sales/loads', TK, { agentId: a1, crates: 0, lines });
  // no 1-narx — no sale to the agent
  await ok(putPrice(app, b, p[1], 'a', null), 'off');
  await bad(send([{ productId: p[1], reserveQty: 1 }]), /1-narx belgilanmagan/);
  await ok(putPrice(app, b, p[1], 'a', 8000), 'on again');
  const l = await ok(send([{ productId: p[0], reserveQty: 20 }]), 'load');
  assert.deepEqual([l.lines[0].price1, l.sum1], [7000, 140000]);
  await bad(putPrice(app, b, p[0], 'a', 7500), /yo'lda mahsulot bor \(Ali\)/); // on its way
  assert.equal(await debtA(), 0);
  await ok(call(app, 'POST', `/api/erp/sales/loads/${l.id}/accept`, TA, {}), 'accept');
  assert.deepEqual([await debtA(), pl('sales_revenue'), pl('cogs')], [140000, 140000, 100000]);
  await bad(putPrice(app, b, p[0], 'a', 7500), /Ali/);
  await bad(call(app, 'POST', `/api/erp/sales/vehicles/${veh().id}/agent`, b, { agentId: null }), /omborga qaytarilsin/);
  await bad(call(app, 'PUT', `/api/erp/sales/agents/${a1}/prices`, b, { items: [{ productId: p[0], onSale1: false }] }), /Ali/);
  assert.equal(priceFor(db, p[0], { agentId: a1 }).price, 7000, 'the refused changes left nothing');
  // what the agent sells at does not matter to the company; card money pays the agent's debt
  await ok(act({ kind: 'sale', customerId: shops[0], lines: [{ productId: p[0], qty: 10 }] }), 'sale');
  const pay = await ok(act({ kind: 'payment', customerId: shops[0], payment: { cash: 40000, card: 30000 } }), 'payment');
  assert.equal(await debtA(), 140000, 'card money waits for the leader');
  const nc = (await ok(call(app, 'GET', '/api/erp/sales/noncash?status=sent', b), 'waiting'))[0];
  await ok(call(app, 'POST', `/api/erp/sales/noncash/${nc.id}/accept`, b, {}), 'card accepted');
  assert.deepEqual([await debtA(), pl('sales_revenue'), pl('cogs')], [110000, 140000, 100000]);
  const ds = dashSales(db, { from: today, to: today });
  assert.deepEqual(ds.lines.map((x) => [x.t, x.customer_type, x.customer, x.sum, x.profit]), [['sale', 'Agent', 'Ali', 140000, 40000]]);
  assert.equal(dashStock(db).total, 180 * 5000, 'what is in the vehicle is sold');
  const db1 = dashBalance(db);
  assert.ok(JSON.stringify(db1).includes('110000') && !JSON.stringify(db1).includes("Do'kon"), 'the agent owes, not the shop');
  const tr = await ok(call(app, 'GET', `/api/erp/sales/reports/agent-trade?from=${today}&to=${today}`, b), 'trade');
  assert.deepEqual([tr.rows[0].label, tr.rows[0].sale, tr.rows[0].cogs, tr.rows[0].profit], ['Ali', 140000, 100000, 40000]);
  const ag = (await ok(call(app, 'GET', `/api/erp/sales/reports/sales?from=${today}&to=${today}&group=agent`, b), 'agent side')).rows[0];
  assert.equal(ag.profit, 10 * 3000, "the agent's own profit: 2-narx − 1-narx");
  // the Kassa: the shop's card money is the agent's payment, by the agent's name
  const feed = await ok(call(app, 'GET', `${F}/cash/feed`, b), 'feed');
  assert.deepEqual([feed[0].type, feed[0].role, feed[0].party, feed[0].dir, feed[0].amount], ["Agent to'lovi", 'agent', 'Ali', 'in', 30000]);
  const fd = await ok(call(app, 'GET', `${F}/cash/feed/${feed[0].key}`, b), 'feed detail');
  assert.ok(!fd.cancel && /Amallar tarixi/.test(fd.hint));
  // an Agent to'lovi of the old till type lowers the debt and the cash they hold
  const type = Number(db.prepare("INSERT INTO cash_types (name, direction, role, active) VALUES ('Agent to''lovi', 'in', 'agent', 1)").run().lastInsertRowid);
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id;
  const naqd = db.prepare("SELECT id FROM payment_methods WHERE name = 'Naqd'").get().id;
  await ok(call(app, 'POST', `${F}/cash/tx`, b, { typeId: type, cashboxId: main, methodId: naqd, amount: 60000, partyId: a1 }), 'tx');
  const box = () => db.prepare("SELECT COALESCE(SUM(e.amount), 0) a FROM cash_entries e JOIN cashboxes c ON c.id = e.cashbox_id WHERE c.kind = 'agent'").get().a;
  assert.deepEqual([await debtA(), box()], [50000, 0], '20 000 of it was their own money');
  // the leader cancels the payment: the card money is owed again
  await ok(call(app, 'POST', `/api/erp/sales/actions/${pay.id}/cancel`, b, { reason: 'xato' }), 'cancel');
  assert.deepEqual([await debtA(), box()], [120000, 0]);
  // a loss the company takes: off the agent's account at the 1-narx, the company's at cost
  const reason = (await ok(call(app, 'GET', '/api/erp/sales/my/reasons', TA), 'reasons')).find((x) => x.charge !== 'staff');
  await ok(call(app, 'POST', '/api/erp/sales/my/writeoff', TA, { reasonId: reason.id, lines: [{ productId: p[0], qty: 2, place: 'clean' }] }), 'writeoff');
  assert.deepEqual([await debtA(), pl('sales_revenue'), pl('cogs')], [106000, 126000, 90000]);
  // the rest goes back: the vehicle is empty, the price may change; the next load is at the new one
  const r = await ok(call(app, 'POST', '/api/erp/sales/my/return', TA, { crates: 0 }), 'return');
  await ok(call(app, 'POST', `/api/erp/sales/returns/${r.id}/accept`, TK, {}), 'accepted');
  assert.deepEqual([await debtA(), pl('sales_revenue'), pl('cogs')], [50000, 70000, 50000]);
  await ok(putPrice(app, b, p[0], 'a', 7500), 'empty now');
  const l2 = await ok(send([{ productId: p[0], reserveQty: 2 }]), 'load 2');
  await ok(call(app, 'POST', `/api/erp/sales/loads/${l2.id}/accept`, TA, {}), 'accept 2');
  const st = await ok(call(app, 'GET', '/api/erp/sales/my/statement', TA), 'statement');
  assert.equal(st.balance, 65000);
  assert.ok(!st.rows.some((x) => x.kind === 'price'), 'a price is no movement of the account');
  assert.deepEqual(st.prices.filter((x) => x.product === 'Qatiq').map((x) => [x.old, x.price]), [[null, 7000], [7000, 7500]]);
  assert.deepEqual(st.rows[st.rows.length - 1].lines, [{ product: 'Qatiq', unit: 'dona', qty: 2, price: 7500 }]);
  assert.equal(st.rows[st.rows.length - 1].balance, 65000);
  // goods do not enter a vehicle past the load
  await bad(call(app, 'POST', '/api/erp/docs', b, { type: 'transfer', from: { warehouseId: 1 }, to: { warehouseId: veh().warehouse_id }, direct: true, lines: [{ productId: p[0], qty: 1 }] }), /yuklama orqali/);
});

test('shop prices: the agent sets them inside the range, the standard price by one button; orders, sales and returns take the price of the moment', async () => {
  const { app, b, db, ok, bad, add, TA, TK, p, shops, a1, today, order, load, visit, act, debt } = await world();
  const url = (id) => `/api/erp/sales/my/shops/${id}/prices`;
  const panelUrl = `/api/erp/sales/agents/${a1}/prices`;
  await bad(call(app, 'PUT', panelUrl, b, { items: [{ productId: p[0], min: 11000, price2: 10000, max: 12000, onSale2: true }] }), /standart narx/);
  await ok(call(app, 'PUT', panelUrl, b, { items: [{ productId: p[0], min: 8000, price2: 10000, max: 12000, onSale2: true }] }), 'range');
  const l0 = await ok(call(app, 'GET', url(shops[0]), TA), 'list');
  // the agent never gets the range: not in the list, not in the refusal
  assert.deepEqual(l0.products.filter((x) => x.id === p[0]).map((x) => [x.price1, x.standard, x.own, x.price]), [[7000, 10000, null, 10000]]);
  assert.ok(l0.products.every((x) => !('min' in x) && !('max' in x) && !('company_standard' in x)));
  const set = (id, price, t = TA) => call(app, 'PUT', url(id), t, { items: [{ productId: p[0], price }] });
  for (const v of [7900, 12001]) assert.doesNotMatch(await bad(set(shops[0], v), /qo'yib bo'lmaydi/), /\d{4}/);
  assert.equal((await call(app, 'PUT', `/api/erp/sales/shops/${shops[0]}/prices`, b, { items: [{ productId: p[0], price: 9000 }] })).status, 404, 'the panel only looks');
  // an order keeps no price: 5 × 10 000, after the change 5 × 12 000
  await ok(order(shops[0], 5, TK, { confirm: true }), 'order');
  const sum = async () => (await ok(call(app, 'GET', '/api/erp/sales/my', TA), 'my')).shops.find((s) => s.id === shops[0]).orders.find((o) => o.delivery_date === today).total_sum;
  assert.equal(await sum(), 50000);
  await ok(set(shops[0], 12000), 'dearer');
  assert.equal(await sum(), 60000);
  await load(5, 5);
  assert.equal((await ok(visit({ customerId: shops[0], sale: [{ productId: p[0], qty: 5 }] }), 'visit')).sale_sum, 60000);
  // another shop keeps the standard price; a return is at the price of now, not of the sale
  assert.equal((await ok(act({ kind: 'sale', customerId: shops[1], lines: [{ productId: p[0], qty: 1 }] }), 'B')).sum, 10000);
  await ok(set(shops[1], 9000), 'cheaper');
  await ok(act({ kind: 'return', customerId: shops[1], lines: [{ productId: p[0], qty: 1 }] }), 'return');
  assert.equal(debt(shops[1]), 1000);
  // the standard price for all, one product by hand; the range moves a price left outside it
  const st = await ok(call(app, 'PUT', url(shops[2]), TA, { standard: true, items: [{ productId: p[1], price: 9500 }] }), 'standard');
  assert.deepEqual(st.products.map((x) => [x.id, x.own]).sort((x, y) => x[0] - y[0]), [[p[0], 10000], [p[1], 9500]]);
  await ok(call(app, 'PUT', panelUrl, b, { items: [{ productId: p[0], min: 8000, price2: 10000, max: 11000, onSale2: true }] }), 'a lower maximum');
  assert.equal(priceFor(db, p[0], { customerId: shops[0] }).price, 11000);
  // back to the standard one; only the shop's own agent; the panel sees the changes
  assert.equal((await ok(set(shops[0], null), 'clear')).products.find((x) => x.id === p[0]).price, 10000);
  add('ag2', 'agent', 'Vali');
  await bad(set(shops[0], 9000, await login(app, 'ag2', 'pass1234')), /biriktirilmagan/);
  const log = (await ok(call(app, 'GET', `/api/erp/sales/shops/${shops[0]}/prices`, b), 'panel')).log;
  assert.deepEqual(log.map((x) => [x.old_price, x.new_price]), [[11000, 10000], [10000, 12000]]);
});

test("the agent's own standard price: for the agent and their shops with no price of their own, inside the hidden range; the panel sees and sets it", async () => {
  const { app, b, db, ok, bad, add, TA, p, shops, a1 } = await world();
  const S = '/api/erp/sales';
  await ok(call(app, 'PUT', `${S}/agents/${a1}/prices`, b, { items: [{ productId: p[0], min: 8000, price2: 10000, max: 12000, onSale2: true }] }), 'range');
  await ok(call(app, 'PUT', `${S}/my/shops/${shops[1]}/prices`, TA, { items: [{ productId: p[0], price: 9000 }] }), 'shop B own');
  const mine = await ok(call(app, 'GET', `${S}/my/prices`, TA), 'my');
  const row = (l) => l.products.find((x) => x.id === p[0]);
  assert.deepEqual([row(mine).price1, row(mine).standard], [7000, 10000]);
  assert.ok(mine.products.every((x) => !('min' in x) && !('max' in x) && !('company_standard' in x)));
  const set = (price, t = TA) => call(app, 'PUT', `${S}/my/prices`, t, { items: [{ productId: p[0], price }] });
  assert.doesNotMatch(await bad(set(12500), /qo'yib bo'lmaydi/), /\d{4}/);
  assert.equal(row(await ok(set(11000), 'mine')).standard, 11000);
  // the shops of the agent with no price of their own follow it; a shop's own price stays
  assert.deepEqual([priceFor(db, p[0], { customerId: shops[0] }).price, priceFor(db, p[0], { customerId: shops[1] }).price], [11000, 9000]);
  assert.equal(row(await ok(call(app, 'GET', `${S}/my/shops/${shops[0]}/prices`, TA), 'shop A')).standard, 11000);
  // the "standard" button gives the shop the agent's standard
  assert.equal(row(await ok(call(app, 'PUT', `${S}/my/shops/${shops[2]}/prices`, TA, { standard: true }), 'std')).own, 11000);
  // another agent has prices of their own: none yet, then filled with the first one's
  const a2 = add('ag2', 'agent', 'Vali');
  const d = (await ok(call(app, 'POST', `${S}/shops`, b, { name: 'D', agentId: a2 }), 'D')).id;
  assert.equal(priceFor(db, p[0], { customerId: d }), null);
  await ok(call(app, 'PUT', `${S}/agents/${a2}/prices`, b, { items: [{ productId: p[0], min: 8000, max: 12000, price2: 9800, onSale2: true }] }), 'Vali');
  assert.equal(priceFor(db, p[0], { customerId: d }).price, 9800);
  assert.equal(priceFor(db, p[0], { customerId: shops[0] }).price, 11000, 'the first agent is as before');
  // the panel sees the range and the log; the standard stays inside the range
  const U = `${S}/agents/${a1}/prices`;
  await bad(call(app, 'PUT', U, b, { items: [{ productId: p[0], max: 10500 }] }), /8000 – 10500/);
  const panel = await ok(call(app, 'PUT', U, b, { items: [{ productId: p[0], max: 10500, price2: 10500 }] }), 'lower max');
  assert.deepEqual([row(panel).min, row(panel).max, row(panel).price2, row(panel).price1], [8000, 10500, 10500, 7000]);
  assert.equal(priceFor(db, p[0], { customerId: shops[0] }).price, 10500);
  assert.deepEqual(panel.log.filter((x) => x.product_id === p[0]).slice(0, 2).map((x) => [x.old_price, x.new_price]), [[11000, 10500], [10000, 11000]]);
  // off sale: not sold, not ordered, not in the app
  await ok(call(app, 'PUT', U, b, { items: [{ productId: p[0], onSale2: false }] }), 'off');
  assert.deepEqual([priceFor(db, p[0], { customerId: shops[0] }), row(await ok(call(app, 'GET', `${S}/my/prices`, TA), 'my'))], [null, undefined]);
  assert.equal((await call(app, 'PUT', U, TA, { items: [] })).status, 403);
});

test("the agent's expenses: accepted by the cashier they lower the cash and the debt and are the company's expense; the agent sees their own profit", async () => {
  const { app, b, db, ok, bad, add, TA, TK, p, shops, a1, today, load, act, perms } = await world();
  const S = '/api/erp/sales';
  await load(0, 20);
  await ok(act({ kind: 'sale', customerId: shops[0], lines: [{ productId: p[0], qty: 10 }] }), 'sale A');
  await ok(act({ kind: 'sale', customerId: shops[1], lines: [{ productId: p[0], qty: 2 }] }), 'sale B');
  await ok(act({ kind: 'return', customerId: shops[1], lines: [{ productId: p[0], qty: 1 }] }), 'return B');
  await ok(act({ kind: 'payment', customerId: shops[0], payment: { cash: 80000 } }), 'payment');
  const box = () => db.prepare("SELECT COALESCE(SUM(e.amount), 0) a FROM cash_entries e JOIN cashboxes c ON c.id = e.cashbox_id WHERE c.kind = 'agent' AND c.user_id = ?").get(a1).a;
  const owes = () => db.prepare("SELECT SUM(amount) a FROM party_entries WHERE party_type = 'agent' AND party_id = ?").get(a1).a;
  const lost = (line) => db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM pnl_entries WHERE kind = 'expense' AND line = ?").get(line).a;
  assert.deepEqual([box(), owes()], [80000, 140000]);

  // the profit: sales 120 000 - return 10 000 - the 1-narx of 11 = 33 000; nothing of the company's cost
  const pr = await ok(call(app, 'GET', `${S}/my/profit?from=${today}&to=${today}`, TA), 'profit');
  assert.deepEqual([pr.total.sale, pr.total.returns, pr.total.net, pr.total.price1, pr.total.profit], [120000, 10000, 110000, 77000, 33000]);
  assert.deepEqual(pr.shops.map((x) => [x.id, x.profit]), [[shops[0], 30000], [shops[1], 3000]]);
  assert.deepEqual([pr.products.map((x) => x.profit), pr.days.map((x) => [x.day, x.profit])], [[33000], [[today, 33000]]]);
  assert.ok(!('cogs' in pr.total));
  await bad(call(app, 'GET', `${S}/my/profit?from=2026-02-02&to=2026-01-01`, TA), /Sana/);

  // the type: fuel is there from the start; another one only when marked, and only an expense
  const types = async () => (await ok(call(app, 'GET', `${S}/my/expenses`, TA), 'types')).types;
  assert.equal((await types()).length, 1);
  const fuel = (await types())[0];
  await ok(call(app, 'POST', `${S}/expense-types`, b, { name: 'Avtoturargoh' }), 'type');
  await ok(call(app, 'POST', '/api/erp/finance/cash-types', b, { name: 'Avtoturargoh', direction: 'out', pnl: true, agent: true }), "the Kassa's own, of the same name");
  await ok(call(app, 'POST', '/api/erp/finance/cash-types', b, { name: 'Maxfiy', direction: 'out', pnl: true }), "the company's");
  assert.deepEqual((await types()).map((x) => x.name), [fuel.name, 'Avtoturargoh']);
  // two lists: the agents' types are not in the Kassa and cannot be used or changed there
  const kassa = (await ok(call(app, 'GET', '/api/erp/finance/cash-types?all=1', b), 'kassa')).types;
  assert.ok(!kassa.some((x) => x.id === fuel.id) && kassa.filter((x) => x.name === 'Avtoturargoh').length === 1);
  await bad(call(app, 'PUT', `/api/erp/finance/cash-types/${fuel.id}`, b, { name: 'X' }), /topilmadi/);
  await bad(call(app, 'POST', `${S}/expense-types`, b, { name: 'Avtoturargoh' }), /./);
  await bad(call(app, 'POST', '/api/erp/finance/cash/tx', b, { typeId: fuel.id, direction: 'out', amount: 1, cashboxId: db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id, methodId: 1 }), /turini/);

  const send = (amount, more = {}) => call(app, 'POST', `${S}/my/expenses`, TA, { typeId: fuel.id, amount, ...more });
  await bad(send(0), /Summani/);
  await bad(send(80001), /Kassangizda bor: 80000/);
  await bad(send(1000, { typeId: 999 }), /turini/);
  const e = await ok(send(50000, { uuid: 'x1', note: '20 litr' }), 'send');
  assert.equal((await ok(send(50000, { uuid: 'x1' }), 'the same again')).id, e.id);
  // nothing moves until the cashier; the sum is held
  assert.deepEqual([e.status, box(), owes(), lost(fuel.name)], ['sent', 80000, 140000, 0]);
  await bad(call(app, 'POST', `${S}/my/cash`, TA, { amount: 30001 }), /topshirish mumkin: 30000/);
  await bad(send(30001), /Kassangizda bor: 30000/);
  for (const t of [TA, TK]) assert.equal((await call(app, 'POST', `${S}/expenses/${e.id}/accept`, t, {})).status, 403);
  const sheet = await ok(call(app, 'GET', `${S}/evening/${a1}`, b), 'sheet');
  assert.deepEqual([sheet.expense_pending, sheet.expenses.map((x) => x.id), sheet.day_figures.expense], [50000, [e.id], 0]);
  await ok(call(app, 'POST', `${S}/expenses/${e.id}/accept`, b, {}), 'accept');
  assert.deepEqual([box(), owes(), lost(fuel.name)], [30000, 90000, 50000]);
  await bad(call(app, 'POST', `${S}/expenses/${e.id}/accept`, b, {}), /yopilgan/);
  // the company's expenses: one line "Agent harajati", its types inside
  const line = (rows) => rows.filter((x) => x.name === 'Agent harajati' || x.name === fuel.name);
  const pnl = await ok(call(app, 'GET', `/api/erp/finance/pnl?from=${today}&to=${today}`, b), 'pnl');
  assert.deepEqual(line(pnl.rows).map((x) => [x.name, x.kind, x.amount, x.parts]), [['Agent harajati', 'expense', 50000, [{ name: fuel.name, amount: 50000 }]]]);
  assert.deepEqual(line((await ok(call(app, 'GET', '/api/erp/overview', b), 'overview')).pnl).map((x) => [x.name, x.amount]), [['Agent harajati', 50000]]);
  assert.deepEqual(dashPnl(db, { from: today, to: today }).rows.filter((x) => x.part).map((x) => [x.line, x.part]), [['Agent harajati', fuel.name]]);
  // the trade's profit is the same; the statement has the line; the company's cashboxes did not move
  const t = await ok(call(app, 'GET', `${S}/my/today`, TA), 'today');
  assert.deepEqual([t.profit, t.cash, t.debt, t.shops_debt], [33000, 30000, 90000, 30000]);
  const st = await ok(call(app, 'GET', `${S}/my/statement`, TA), 'statement');
  assert.deepEqual([st.balance, st.rows.at(-1).kind, st.rows.at(-1).amount], [90000, 'expense', -50000]);
  assert.equal(db.prepare("SELECT COALESCE(SUM(e.amount), 0) a FROM cash_entries e JOIN cashboxes c ON c.id = e.cashbox_id WHERE COALESCE(c.kind, '') <> 'agent'").get().a, 0);

  // rejected: nothing happened; cancelled: the money and the debt are back
  const e2 = await ok(send(5000), 'second');
  assert.equal((await ok(call(app, 'POST', `${S}/expenses/${e2.id}/reject`, b, { reason: 'chek yoq' }), 'reject')).reject_reason, 'chek yoq');
  const rep = await ok(call(app, 'GET', `${S}/reports/expenses?from=${today}&to=${today}`, b), 'report');
  assert.deepEqual([rep.total, rep.waiting, rep.types], [50000, 0, [{ label: fuel.name, amount: 50000 }]]);
  await bad(call(app, 'POST', `${S}/expenses/${e.id}/cancel`, b, {}), /sababini/);
  await ok(call(app, 'POST', `${S}/expenses/${e.id}/cancel`, b, { reason: 'xato' }), 'cancel');
  assert.deepEqual([box(), owes(), lost(fuel.name)], [80000, 140000, 0]);

  // switched off for this agent; another agent does not see these
  await perms({ expense: false });
  await bad(send(1000), /ruxsatingiz yo'q/);
  add('ag3', 'agent', 'Vali');
  const T3 = await login(app, 'ag3', 'pass1234');
  assert.deepEqual((await ok(call(app, 'GET', `${S}/my/expenses`, T3), 'other')).rows, []);
  assert.equal((await ok(call(app, 'GET', `${S}/my/profit?from=${today}&to=${today}`, T3), 'other profit')).total.profit, 0);
});

test("Foydani olish: the agent takes their own profit from their own cashbox; no balance changes; the leader sees it", async () => {
  const { app, b, db, ok, bad, TA, TK, p, shops, a1, today, load, act, visit, order, perms } = await world();
  const S = '/api/erp/sales';
  const box = () => db.prepare("SELECT COALESCE(SUM(e.amount), 0) a FROM cash_entries e JOIN cashboxes c ON c.id = e.cashbox_id WHERE c.kind = 'agent' AND c.user_id = ?").get(a1).a;
  const owes = () => db.prepare("SELECT SUM(amount) a FROM party_entries WHERE party_type = 'agent' AND party_id = ?").get(a1).a;
  const sync = () => ok(call(app, 'GET', `${S}/my/sync`, TA), 'sync');
  const take = (amount, more = {}) => call(app, 'POST', `${S}/my/profit-takes`, TA, { amount, ...more });
  await ok(order(shops[2], 4, TK, { confirm: true }), 'order C');
  await load(4, 20);
  await ok(act({ kind: 'sale', customerId: shops[0], lines: [{ productId: p[0], qty: 10 }] }), 'sale A');
  await ok(visit({ customerId: shops[2], day: today, sale: [{ productId: p[0], qty: 4 }], payment: { cash: 10000 }, confirmed: true }), 'visit C');
  // profit 14 x 3000 = 42 000, the same as in the report; only 10 000 is in the cashbox
  let s = (await sync()).profit;
  assert.deepEqual([s.earned, s.taken, s.left, s.rows], [42000, 0, 42000, []]);
  assert.equal((await ok(call(app, 'GET', `${S}/my/profit?from=${today}&to=${today}`, TA), 'profit')).total.profit, 42000);
  await bad(take(0), /Summani/);
  await bad(take(10001), /Kassangizda bor: 10000/);
  await ok(act({ kind: 'payment', customerId: shops[0], payment: { cash: 70000 } }), 'payment A');
  await bad(take(42001), /Olinmagan foyda: 42000/);
  const before = [owes(), db.prepare('SELECT COUNT(*) n FROM party_entries').get().n, db.prepare('SELECT COUNT(*) n FROM pnl_entries').get().n, db.prepare('SELECT COUNT(*) n FROM docs').get().n];
  const t = await ok(take(30000, { uuid: 't1', note: 'uyga' }), 'take');
  assert.equal((await ok(take(30000, { uuid: 't1' }), 'the same again')).id, t.id);
  assert.deepEqual([t.amount, t.note, t.day, box()], [30000, 'uyga', today, 50000]);
  assert.deepEqual([owes(), db.prepare('SELECT COUNT(*) n FROM party_entries').get().n, db.prepare('SELECT COUNT(*) n FROM pnl_entries').get().n, db.prepare('SELECT COUNT(*) n FROM docs').get().n], before, 'only the cashbox moved');
  s = (await sync()).profit;
  assert.deepEqual([s.taken, s.left, s.rows.map((x) => [x.amount, x.note])], [30000, 12000, [[30000, 'uyga']]]);
  await bad(take(12001), /Olinmagan foyda: 12000/);
  // money promised to the cashier is not free
  await ok(call(app, 'POST', `${S}/my/cash`, TA, { amount: 45000 }), 'cash');
  await bad(take(6000), /Kassangizda bor: 5000/);
  // the leader: the report, the day's sheet; the agent and the storekeeper cannot undo
  const rep = await ok(call(app, 'GET', `${S}/reports/agent-profit?from=${today}&to=${today}`, b), 'report');
  assert.deepEqual([rep.total.earned, rep.total.taken, rep.total.left, rep.rows.length, rep.agents[0].name], [42000, 30000, 12000, 1, 'Ali']);
  assert.equal((await ok(call(app, 'GET', `${S}/reports/agent-profit?from=2026-01-01&to=2026-01-02`, b), 'other days')).total.left, 12000, 'what is left is of all time');
  const sheet = await ok(call(app, 'GET', `${S}/evening/${a1}`, b), 'sheet');
  assert.deepEqual([sheet.day_figures.profit_taken, sheet.takes.length, sheet.profit.left], [30000, 1, 12000]);
  for (const x of [TA, TK]) assert.equal((await call(app, 'POST', `${S}/profit-takes/${t.id}/cancel`, x, { reason: 'x' })).status, 403);
  assert.equal((await call(app, 'GET', `${S}/reports/agent-profit`, TA)).status, 403);
  // the movements of the agent's cashbox: the profit stands there as a minus
  const mv = await ok(call(app, 'GET', `${S}/reports/agent-cash?agentId=${a1}`, b), 'moves');
  assert.deepEqual(mv.rows.map((x) => [x.label, x.amount]).sort((x, y) => x[1] - y[1]), [['Foyda olish', -30000], ["Do'kondan to'lov", 10000], ["Do'kondan to'lov", 70000]]);
  assert.deepEqual([mv.before, mv.after, mv.totals.payments, mv.totals.profit, mv.totals.handed], [0, 50000, 80000, 30000, 0]);
  assert.equal((await call(app, 'GET', `${S}/reports/agent-cash`, TA)).status, 403);
  // goods come back after the profit was taken: less is left, even below zero
  await ok(act({ kind: 'return', customerId: shops[0], lines: [{ productId: p[0], qty: 5 }] }), 'return');
  assert.equal((await sync()).profit.left, -3000);
  await bad(take(100), /Olinmagan foyda: 0/);
  await bad(call(app, 'POST', `${S}/profit-takes/${t.id}/cancel`, b, {}), /sababini/);
  await ok(call(app, 'POST', `${S}/profit-takes/${t.id}/cancel`, b, { reason: 'xato' }), 'cancel');
  await bad(call(app, 'POST', `${S}/profit-takes/${t.id}/cancel`, b, { reason: 'xato' }), /bekor qilingan/);
  assert.deepEqual([box(), (await sync()).profit.left], [80000, 27000]);
  await perms({ profit_take: false });
  await bad(take(100), /ruxsatingiz yo'q/);
});

test('an old database: the visits table learns to be cancelled, nothing is lost', async () => {
  const { db, ok, visit, shops, p, order, TK } = await world();
  await ok(order(shops[0], 1, TK, { confirm: true }), 'order');
  await ok(visit({ customerId: shops[0], payment: { cash: 1000 } }), 'visit');
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'sales_visits'").get().sql;
  db.exec(sql.replace(/CREATE TABLE\s+(IF NOT EXISTS\s+)?"?sales_visits"?/, 'CREATE TABLE old_visits').replace(",'cancelled')", ')'));
  db.exec('INSERT INTO old_visits SELECT * FROM sales_visits; DROP TABLE sales_visits; ALTER TABLE old_visits RENAME TO sales_visits');
  const before = db.prepare('SELECT * FROM sales_visits').all();
  assert.throws(() => db.exec("UPDATE sales_visits SET status = 'cancelled'"));
  const { migrateVisitStatus } = await import('../src/erp/schema.js');
  migrateVisitStatus(db); migrateVisitStatus(db);
  assert.deepEqual(db.prepare('SELECT * FROM sales_visits').all(), before);
  db.exec("UPDATE sales_visits SET status = 'cancelled'");
  assert.ok(p.length);
});

test('crates: a required count on loads and returns, taken with the goods, in the crate section only, never money', async () => {
  const { app, b, db, ok, a1, TA, TK, p, bad } = await world();
  const S = '/api/erp/sales';
  const send = (crates, reserveQty = 5) => call(app, 'POST', `${S}/loads`, TK, { agentId: a1, lines: [{ productId: p[0], reserveQty }], crates });
  const back = (body) => call(app, 'POST', `${S}/my/return`, TA, body);
  const sec = () => ok(call(app, 'GET', `${S}/crates`, b), 'section');
  const nums = async () => { const c = await sec(); return [c.warehouse, c.to_agents, c.at_agents, c.total]; };
  const move = (body) => call(app, 'POST', `${S}/crates/move`, TK, body);
  const money = () => JSON.stringify([db.prepare('SELECT COUNT(*) n, SUM(amount) a FROM party_entries').get(), db.prepare('SELECT COUNT(*) n, SUM(amount) a FROM cash_entries').get(), dashBalance(db)]);
  const before = money();
  await ok(move({ kind: 'in', qty: 100 }), 'new crates');
  await bad(move({ kind: 'out', qty: 1 }), /sababini/);
  await bad(move({ kind: 'out', qty: 101, note: 'singan' }), /100 ta savat bor/);
  await ok(move({ kind: 'out', qty: 10, note: 'singan' }), 'written off');
  assert.equal(money(), before);
  for (const x of [undefined, '', null, -1, 1.5, 'abc']) await bad(send(x), /avat son/);
  // sent: out of the warehouse, not the agent's yet; rejected: back; accepted with the goods
  const l1 = await ok(send(12), 'load');
  assert.deepEqual(await nums(), [78, 12, 0, 90]);
  await ok(call(app, 'POST', `${S}/loads/${l1.id}/reject`, TA, { reason: 'x' }), 'reject');
  assert.deepEqual(await nums(), [90, 0, 0, 90]);
  const l2 = await ok(send(12), 'load 2');
  await ok(call(app, 'POST', `${S}/loads/${l2.id}/cancel`, TK, { reason: 'x' }), 'cancel');
  assert.deepEqual(await nums(), [90, 0, 0, 90]);
  const l3 = await ok(send(12), 'load 3');
  await ok(call(app, 'POST', `${S}/loads/${l3.id}/accept`, TA, {}), 'accept');
  const l4 = await ok(send(0), 'no crates');
  await ok(call(app, 'POST', `${S}/loads/${l4.id}/accept`, TA, {}), 'accept 0');
  assert.deepEqual(await nums(), [78, 0, 12, 90]);
  assert.equal((await ok(call(app, 'GET', `${S}/my`, TA), 'my')).crates, 12);
  assert.equal((await ok(call(app, 'GET', `${S}/agents`, b), 'agents')).find((x) => x.id === a1).crates, 12);
  assert.match((await ok(call(app, 'GET', `${S}/print/loading?agentId=${a1}&loadId=${l3.id}&what=summary`, TK), 'print')).html, /Savat \(narxsiz\)<\/span><b>12 ta/);
  // a return: required too, not more than held; the crates alone have no documents
  await bad(back({ lines: [{ productId: p[0], qty: 1 }] }), /avat son/);
  await bad(back({ lines: [], crates: 13 }), /Sizda 12 ta/);
  await bad(back({ lines: [], crates: 0 }), /kiriting/);
  const m0 = money();
  const r1 = await ok(back({ lines: [], crates: 5 }), 'crates alone');
  assert.deepEqual([r1.status, r1.doc_ids.length, r1.crates], ['sent', 0, 5]);
  await ok(call(app, 'POST', `${S}/returns/${r1.id}/reject`, TK, { reason: 'x' }), 'rejected');
  assert.deepEqual(await nums(), [78, 0, 12, 90]);
  const r2 = await ok(back({ lines: [], crates: 5 }), 'again');
  assert.equal((await ok(call(app, 'POST', `${S}/returns/${r2.id}/accept`, TK, {}), 'accepted')).status, 'accepted');
  assert.equal(money(), m0);
  assert.deepEqual(await nums(), [83, 0, 7, 90]);
  const r3 = await ok(back({ lines: [{ productId: p[0], qty: 2 }], crates: 7 }), 'goods and crates');
  await ok(call(app, 'POST', `${S}/returns/${r3.id}/accept`, TK, {}), 'one accept');
  assert.deepEqual(await nums(), [90, 0, 0, 90]);
  // from the warehouse's own list: the whole load / return with its crates and the debt
  const l5 = await ok(send(4), 'load 5');
  assert.equal((await call(app, 'POST', `/api/erp/docs/${l5.doc_ids[0]}/reject`, TK, { reason: 'x' })).status, 403);
  await ok(call(app, 'POST', `${S}/loads/${l5.id}/accept`, TA, {}), 'accept 5');
  const owed = () => db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM party_entries WHERE party_type = 'agent' AND party_id = ?").get(a1).a;
  const o1 = owed();
  const r4 = await ok(back({ lines: [{ productId: p[0], qty: 5 }], crates: 4 }), 'return 4');
  await ok(call(app, 'POST', `/api/erp/docs/${r4.doc_ids[0]}/accept`, b, {}), 'accepted from the documents');
  assert.ok(owed() < o1, 'the debt goes down');
  assert.equal(db.prepare('SELECT status FROM sales_evenings WHERE id = ?').get(r4.id).status, 'accepted');
  assert.deepEqual(await nums(), [90, 0, 0, 90]);
  // the agent sees only their own moves; the section is not theirs
  assert.ok((await ok(call(app, 'GET', `${S}/my/crates`, TA), 'mine')).history.every((x) => x.agent_id === a1));
  assert.equal((await call(app, 'GET', `${S}/crates`, TA)).status, 403);
  assert.equal((await call(app, 'POST', `${S}/crates/move`, TA, { kind: 'in', qty: 1 })).status, 403);
});

test('a return sent yesterday still waits today and is on the first screen once; load receipts are switched off in the settings', async () => {
  const { app, b, db, ok, a1, TA, TK, p, today } = await world();
  const S = '/api/erp/sales';
  const l = await ok(call(app, 'POST', `${S}/loads`, TK, { agentId: a1, lines: [{ productId: p[0], reserveQty: 5 }], crates: 3 }), 'load');
  await ok(call(app, 'POST', `${S}/loads/${l.id}/accept`, TA, {}), 'accept');
  const r = await ok(call(app, 'POST', `${S}/my/return`, TA, { crates: 3 }), 'return');
  const id = db.prepare('SELECT MAX(id) id FROM sales_evenings').get().id;
  const before = new Date(Date.parse(today) - 864e5).toISOString().slice(0, 10);
  db.prepare('UPDATE sales_evenings SET day = ? WHERE id = ?').run(before, id);
  const sheet = () => ok(call(app, 'GET', `${S}/evening/${a1}?day=${today}`, TK), 'sheet');
  assert.deepEqual((await sheet()).returns.map((x) => [x.id, x.status, x.day, x.crates]), [[id, 'sent', before, 3]]);
  const row = (await ok(call(app, 'GET', `${S}/evening?day=${today}`, TK), 'day')).agents.find((x) => x.id === a1);
  assert.deepEqual(row.return_waiting.map((x) => [x.qty, x.crates]), [[5, 3]]);
  const tasks = async () => (await ok(call(app, 'GET', '/api/mobile/today', TK), 'today')).tasks;
  assert.deepEqual((await tasks()).filter((t) => t.to === 'returns' || t.key === 'inbox').map((t) => [t.go, t.to, t.id]), [['loading', 'returns', a1]]);
  await ok(call(app, 'POST', `${S}/returns/${id}/accept`, TK, {}), 'accept return');
  assert.equal((await sheet()).returns.length, 0);
  assert.ok(!(await tasks()).some((t) => t.to === 'returns'));
  assert.ok(r);
  const rec = async () => (await ok(call(app, 'GET', `${S}/loading/${a1}?day=${today}`, TK), 'loading')).receipts;
  assert.equal(await rec(), true);
  await ok(call(app, 'PUT', `${S}/settings`, b, { load_receipts: 0 }), 'off');
  assert.equal(await rec(), false);
});

test("the storekeeper's agent work: who sees what, free goods for the reserve, tasks per agent, undoing what was accepted", async () => {
  const { app, b, db, ok, bad, add, a1, TA, TK, p, shops, today, order, visit, load } = await world();
  const S = '/api/erp/sales';
  add('kas', 'collector', 'Kassir');
  db.prepare("UPDATE users SET permissions = ? WHERE login = 'kas'").run(JSON.stringify(['sales.cash']));
  const TC = await login(app, 'kas', 'pass1234');
  const tasks = async (t) => (await ok(call(app, 'GET', '/api/mobile/today', t), 'today')).tasks;
  const work = async (t, q = '') => (await ok(call(app, 'GET', `${S}/agent-work${q}`, t), 'work')).rows;
  // one task per agent; the free goods are what no order keeps
  await ok(order(shops[0], 5, TK, { confirm: true }), 'A');
  await ok(order(shops[1], 100000), 'B, far too much');
  const t1 = (await tasks(TK)).filter((t) => t.go === 'orders');
  assert.deepEqual(t1.map((t) => [t.title, t.sub, t.id, t.only]), [['Ali: 1 ta buyurtma tasdiqlanmagan', 'Mahsulot yetmaydi', a1, 'short']]);
  const goods = async () => (await ok(call(app, 'GET', `${S}/loading/${a1}/goods`, TK), 'goods')).find((x) => x.id === p[0]);
  const g = await goods();
  const free = (await ok(call(app, 'GET', `${S}/loading/${a1}?day=${today}`, TK), 'sheet')).totals.find((x) => x.product_id === p[0]).free;
  assert.deepEqual([g.free, g.no_price], [free, false]);
  assert.ok(!('price' in g));
  // a sent load may be taken back, an accepted one may not
  await load(5, 3);
  const r = await work(TK);
  assert.deepEqual(r.map((x) => [x.kind, x.status, x.can_cancel, x.lines.map((l) => [l.order_qty, l.reserve_qty])]), [['load', 'accepted', false, [[5, 3]]]]);
  assert.ok(!JSON.stringify(r).includes('price1'));
  const l2 = await ok(call(app, 'POST', `${S}/loads`, TK, { agentId: a1, lines: [{ productId: p[0], reserveQty: 1 }], crates: 0 }), 'load 2');
  assert.equal((await work(TK)).find((y) => y.id === l2.id).can_cancel, true);
  await ok(call(app, 'POST', `${S}/loads/${l2.id}/cancel`, TK, {}), 'cancel');
  assert.deepEqual((await work(TK)).map((x) => x.status).sort(), ['accepted', 'cancelled']);
  // cash and an expense: only the cashier sees them, with their own decisions marked
  await ok(visit({ customerId: shops[0], sale: [{ productId: p[0], qty: 5 }], payment: { cash: 50000 } }), 'visit');
  const h = await ok(call(app, 'POST', `${S}/my/cash`, TA, { amount: 20000 }), 'cash');
  const x = await ok(call(app, 'POST', `${S}/my/expenses`, TA, { typeId: (await ok(call(app, 'GET', `${S}/my/expenses`, TA), 'types')).types[0].id, amount: 5000 }), 'expense');
  assert.ok(!(await work(TK)).some((y) => ['cash', 'expense'].includes(y.kind)));
  assert.deepEqual((await work(TC)).map((y) => [y.kind, y.status]).sort(), [['cash', 'sent'], ['expense', 'sent']]);
  assert.ok(!(await tasks(TK)).some((t) => t.go === 'agentCash'));
  assert.deepEqual((await tasks(TC)).filter((t) => t.go === 'agentCash').map((t) => [t.title, t.sub]), [['2 ta pul yoki xarajat tasdiq kutmoqda', 'Ali']]);
  await ok(call(app, 'POST', `${S}/handovers/${h.id}/accept`, TC, {}), 'accept');
  await ok(call(app, 'POST', `${S}/expenses/${x.id}/reject`, TC, { reason: "Chek yo'q" }), 'reject');
  assert.deepEqual((await work(TC, '?what=money')).map((y) => [y.kind, y.status, y.mine, y.reason]).sort(), [['cash', 'accepted', true, null], ['expense', 'rejected', true, "Chek yo'q"]]);
  // the agents' own cashbox and profit: not for the storekeeper or the cashier
  for (const t of [TK, TC]) {
    const sh = await ok(call(app, 'GET', `${S}/evening/${a1}`, t), 'sheet');
    assert.ok(!('cash' in sh) && !('profit' in sh) && !('takes' in sh) && !('profit_taken' in sh.day_figures));
    const row = (await ok(call(app, 'GET', `${S}/evening`, t), 'day')).agents[0];
    assert.ok(!('cash_now' in row) && !('profit_taken' in row));
    for (const u of ['agent-profit', 'agent-cash']) assert.equal((await call(app, 'GET', `${S}/reports/${u}`, t)).status, 403);
  }
  db.prepare("UPDATE users SET permissions = ? WHERE login = 'kas'").run(JSON.stringify(['sales.cash', 'sales.agent_money']));
  assert.ok('cash' in await ok(call(app, 'GET', `${S}/evening/${a1}`, TC), 'with 6.6'));
  await ok(call(app, 'GET', `${S}/reports/agent-profit`, TC), 'with 6.6');
  // undoing the accepted cash and return: the leader only, everything as it was before
  const sums = () => [db.prepare("SELECT ROUND(COALESCE(SUM(amount), 0), 2) a FROM party_entries WHERE party_type = 'agent' AND party_id = ?").get(a1).a,
    db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM cash_entries c JOIN cashboxes b ON b.id = c.cashbox_id WHERE b.is_main = 1").get().a,
    db.prepare('SELECT ROUND(COALESCE(SUM(amount), 0), 2) a FROM pnl_entries').get().a,
    db.prepare("SELECT COALESCE(SUM(qty), 0) q FROM stock_moves m JOIN warehouses w ON w.id = m.warehouse_id WHERE w.kind = 'vehicle'").get().q];
  const s1 = sums();
  for (const t of [TK, TC]) assert.equal((await call(app, 'POST', `${S}/handovers/${h.id}/cancel`, t, { reason: 'x' })).status, 403);
  await bad(call(app, 'POST', `${S}/handovers/${h.id}/cancel`, b, {}), /sababini/);
  await ok(call(app, 'POST', `${S}/handovers/${h.id}/cancel`, b, { reason: 'Xato' }), 'undo cash');
  assert.deepEqual(sums(), [s1[0] + 20000, s1[1] - 20000, s1[2], s1[3]]);
  await bad(call(app, 'POST', `${S}/handovers/${h.id}/cancel`, b, { reason: 'x' }), /Faqat qabul/);
  const s2 = sums();
  await ok(call(app, 'POST', `${S}/my/return`, TA, { crates: 0 }), 'return');
  const id = db.prepare('SELECT MAX(id) id FROM sales_evenings').get().id;
  await ok(call(app, 'POST', `${S}/returns/${id}/accept`, TK, {}), 'accept return');
  assert.equal(sums()[3], 0);
  assert.equal((await work(b)).find((y) => y.kind === 'return').can_cancel, true);
  assert.equal((await work(TK)).find((y) => y.kind === 'return').can_cancel, false);
  assert.equal((await call(app, 'POST', `${S}/returns/${id}/cancel`, TK, { reason: 'x' })).status, 403);
  await ok(call(app, 'POST', `${S}/returns/${id}/cancel`, b, { reason: 'Xato' }), 'undo return');
  assert.deepEqual(sums(), s2);
  assert.equal((await work(b)).find((y) => y.kind === 'return').status, 'cancelled');
  // the agent may send it again; goods already gone from the warehouse stay accepted
  await ok(call(app, 'POST', `${S}/my/return`, TA, { crates: 0 }), 'return again');
  const id2 = db.prepare('SELECT MAX(id) id FROM sales_evenings').get().id;
  await ok(call(app, 'POST', `${S}/returns/${id2}/accept`, TK, {}), 'accept again');
  const m = db.prepare("SELECT m.* FROM stock_moves m JOIN docs d ON d.id = m.doc_id WHERE d.source = 'evening' AND d.status = 'posted' AND m.qty > 0 ORDER BY m.id DESC").get();
  db.prepare('INSERT INTO stock_moves (doc_id, product_id, lot_id, warehouse_id, qty, cost, kind, at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)').run(m.doc_id, m.product_id, m.lot_id, m.warehouse_id, -999, 'sale', m.at);
  db.prepare('UPDATE stock_moves SET doc_id = (SELECT MIN(id) FROM docs) WHERE id = (SELECT MAX(id) FROM stock_moves)').run();
  await bad(call(app, 'POST', `${S}/returns/${id2}/cancel`, b, { reason: 'x' }), /chiqib ketgan/);
});

test('statuses: what the agent did not sell comes back Yangi, whatever a shop gave back comes back Muddati o\'tgan', async () => {
  const { app, b, db, ok, TA, TK, p, shops, load, order, visit, act } = await world();
  const spots = () => Object.fromEntries(db.prepare(`SELECT COALESCE(w.stage_code, w.kind) k, l.status st, SUM(m.qty) q FROM stock_moves m JOIN warehouses w ON w.id = m.warehouse_id LEFT JOIN lots l ON l.id = m.lot_id
    WHERE m.product_id = ? GROUP BY 1, 2 HAVING ABS(SUM(m.qty)) > 0.001`).all(p[0]).map((r) => [`${r.k}:${r.st}`, r.q]));
  await ok(order(shops[0], 10, TK, { confirm: true }), 'order');
  await load(10, 20);
  await ok(visit({ customerId: shops[0], sale: [{ productId: p[0], qty: 10 }] }), 'visit');
  // an ordinary return on the very day of the sale is expired too
  await ok(act({ kind: 'return', customerId: shops[0], lines: [{ productId: p[0], qty: 4 }] }), 'return');
  const r = await ok(call(app, 'POST', '/api/erp/sales/my/return', TA, { crates: 0 }), 'all back');
  assert.deepEqual(r.lines.map((l) => [l.kind, l.qty]).sort(), [['clean', 20], ['expired', 4]]);
  await ok(call(app, 'POST', `/api/erp/sales/returns/${r.id}/accept`, TK, {}), 'accept');
  assert.deepEqual(spots(), { 'finished:new': 90, 'returns:expired': 4 });
});

test('the agent adds a shop and changes its phone, place and prices; each is switched off by permission', async () => {
  const { app, b, db, ok, a1, TA, p, shops, bad, perms, add: add2 } = await world();
  const S = '/api/erp/sales';
  const add = (x) => call(app, 'POST', `${S}/my/shops`, TA, { name: 'Yangi', phone: '+998 90 111-22-33', ...x });
  const edit = (id, x) => call(app, 'PATCH', `${S}/my/shops/${id}`, TA, x);
  await bad(add({ name: '' }), /nomi shart/);
  await ok(call(app, 'PUT', `${S}/settings`, b, { shop_phone_required: 1 }), 'phone asked');
  await bad(add({ phone: '' }), /Telefon/);
  await ok(call(app, 'PUT', `${S}/settings`, b, { shop_phone_required: 0 }), 'phone not asked');
  await bad(add({ phone: '123' }), /Telefon/);
  await bad(add({ region: 'Marsda' }), /ro'yxatdan/);
  const { id } = await ok(add({ uuid: 'n1', lat: 40.78, lng: 72.34, address: 'Bobur 5', agentId: 1, openingBalance: 500000, creditLimit: 9, code: 'X', active: 0 }), 'add');
  assert.equal((await ok(add({ uuid: 'n1' }), 're-sent')).id, id);
  await bad(add({ uuid: 'n2' }), /allaqachon mavjud/);
  const row = () => db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  const s = row();
  assert.deepEqual([s.agent_id, s.active, s.opening_balance, s.credit_limit, s.code, s.phone, s.lat], [a1, 1, 0, null, null, '+998901112233', 40.78]);
  assert.ok((await ok(call(app, 'GET', `${S}/my`, TA), 'my')).shops.some((x) => x.id === id));
  await ok(edit(id, { phone: '93 444 55 66', address: 'Navoiy 1', lat: 40.7, lng: 72.3, name: 'Boshqa', owner: 'Karimov Anvar', creditLimit: 5 }), 'edit');
  assert.deepEqual([row().phone, row().address, row().lat, row().name, row().owner, row().credit_limit], ['+998934445566', 'Navoiy 1', 40.7, 'Boshqa', 'Karimov Anvar', null]);
  await bad(edit(id, { lat: 41 }), /Joylashuv/);
  await bad(edit(id, { name: ' ' }), /nomi shart/);
  await bad(edit(id, { creditLimit: 5 }), /O'zgarish yo'q/);
  const other = (await ok(call(app, 'POST', `${S}/shops`, b, { name: 'Begona', agentId: add2('ag7', 'agent', 'Begona agent') }), 'not theirs')).id;
  await bad(edit(other, { phone: '901234567' }), /biriktirilmagan/);
  const price = () => call(app, 'PUT', `${S}/my/shops/${shops[0]}/prices`, TA, { items: [{ productId: p[0], price: 10000 }] });
  await ok(price(), 'price');
  await perms({ shop_phone: false });
  await bad(edit(id, { phone: '901234567' }), /telefonini/);
  await bad(edit(id, { name: 'Yana' }), /nomi, rasmi, egasi/);
  await ok(edit(id, { address: 'Navoiy 2' }), 'the place stays open');
  await perms({ shop_place: false, shop_add: false, shop_price: false });
  await bad(edit(id, { address: 'x' }), /manzilini/);
  await bad(add({ uuid: 'n3', name: 'Z' }), /ruxsatingiz yo'q/);
  await bad(price(), /ruxsatingiz yo'q/);
  await bad(call(app, 'PUT', `${S}/my/prices`, TA, { items: [{ productId: p[0], price: 10000 }] }), /ruxsatingiz yo'q/);
});

test('the route holds only confirmed orders of that very day; notes of money; nobody accepts their own cash; the shop photo and its statement', async () => {
  const { app, b, db, ok, a1, TA, TK, p, shops, today, bad, order, visit, act, load, add: add2 } = await world();
  const S = '/api/erp/sales';
  const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  const tomorrow = plusDays(today, 1);
  const route = async (day) => ok(call(app, 'GET', `${S}/my/route?day=${day}`, TA), 'route');
  const stops = async (day) => (await route(day)).stops.map((x) => [x.shop, x.state]);
  await ok(order(shops[0], 5, TK, { confirm: true }), 'A today');
  await ok(order(shops[1], 5), 'B today, not confirmed');
  await ok(order(shops[2], 5, TK, { deliveryDate: tomorrow, confirm: true }), 'C tomorrow');
  assert.deepEqual([await stops(today), await stops(tomorrow), await stops(plusDays(today, 2))], [[['A', 'open']], [['C', 'planned']], []]);
  await bad(visit({ customerId: shops[1], payment: { cash: 1 } }), /rejalanmagan/);
  // yesterday's open visit never moves to today: it is only named
  db.prepare('UPDATE sales_orders SET delivery_date = ? WHERE customer_id = ?').run(plusDays(today, -1), shops[0]);
  assert.deepEqual(await stops(today), []);
  assert.deepEqual((await route(today)).late.map((x) => x.shop), [], 'not loaded: it is in the archive, no visit');
  db.prepare("UPDATE sales_orders SET status = 'loaded' WHERE customer_id = ?").run(shops[0]);
  assert.deepEqual((await route(today)).late.map((x) => x.shop), ['A'], 'its goods are in the vehicle');
  db.prepare("UPDATE sales_orders SET status = 'new' WHERE customer_id = ?").run(shops[0]);
  db.prepare('UPDATE sales_orders SET delivery_date = ? WHERE customer_id = ?').run(today, shops[0]);
  await load(5);
  // a payment with a note, in the visit and outside it
  await ok(visit({ customerId: shops[0], sale: [{ productId: p[0], qty: 5 }], payment: { cash: 30000, note: 'Yarmini berdi' } }), 'visit');
  assert.deepEqual(await stops(today), [['A', 'done']]);
  await ok(act({ uuid: 'pay1', kind: 'payment', customerId: shops[0], payment: { cash: 5000 }, note: 'Qarzdan' }), 'payment');
  // an order nobody confirmed does not keep the agent from giving back; only a visit does
  assert.deepEqual((await ok(call(app, 'GET', `${S}/my`, TA), 'my')).open_visits, []);
  // the hand-over with a note: the sender never accepts it, not even with the cashier's permission
  const h = await ok(call(app, 'POST', `${S}/my/cash`, TA, { uuid: 'h1', amount: 20000, note: 'Ertalabki pul' }), 'send');
  assert.equal(h.note, 'Ertalabki pul');
  assert.equal((await call(app, 'POST', `${S}/handovers/${h.id}/accept`, TA, {})).status, 403);
  const { decideCash } = await import('../src/erp/evening.js');
  assert.throws(() => decideCash(db, h.id, true, null, { actor: 'user:x', userId: a1 }), /O'zingiz/);
  assert.equal(db.prepare('SELECT status FROM sales_handovers WHERE id = ?').get(h.id).status, 'sent');
  const sheet = await ok(call(app, 'GET', `${S}/evening/${a1}?day=${today}`, b), 'panel');
  assert.equal(sheet.handovers.find((x) => x.id === h.id).note, 'Ertalabki pul');
  await ok(call(app, 'POST', `${S}/handovers/${h.id}/accept`, b, {}), 'accept');
  // the shop's statement: its balance set from the panel, then the period's own start
  const set = await ok(call(app, 'POST', '/api/erp/finance/balance-sets', b, { uuid: 'bs1', lines: [{ role: 'shop', id: shops[0], target: 100000 }] }), 'set');
  const st = (q = '', id = shops[0]) => call(app, 'GET', `${S}/my/shops/${id}/statement${q}`, TA);
  const r = await ok(st(`?from=${today}&to=${today}`), 'statement');
  assert.deepEqual([r.before, r.after], [0, 100000]);
  assert.deepEqual(r.rows.map((x) => [x.kind, x.note]).slice(0, 3), [['sale', null], ['payment', 'Yarmini berdi'], ['payment', 'Qarzdan']]);
  assert.deepEqual([r.rows.at(-1).kind_label, r.rows.at(-1).debit, r.rows.at(-1).doc, r.rows.at(-1).note], ["Balans o'rnatildi", 85000, 'BO-1', null]);
  const later = await ok(st(`?from=${tomorrow}`), 'tomorrow on');
  assert.deepEqual([later.before, later.rows.length, later.after], [100000, 0, 100000]);
  const agentBefore = db.prepare("SELECT COUNT(*) n FROM party_entries WHERE kind = 'balance_set' AND party_type <> 'customer'").get().n;
  assert.equal(agentBefore, 0, 'only the shop changes');
  await ok(call(app, 'POST', `/api/erp/finance/balance-sets/${set.id}/cancel`, b, { reason: 'xato' }), 'undo');
  assert.equal((await ok(st(), 'all')).after, 15000);
  const other = (await ok(call(app, 'POST', `${S}/shops`, b, { name: 'Begona', agentId: add2('ag7', 'agent', 'Begona agent') }), 'not theirs')).id;
  await bad(st('', other), /biriktirilmagan/);
  // the photo: from the agent's phone, seen on the board and the route, taken away in the panel
  const edit = (x) => call(app, 'PATCH', `${S}/my/shops/${shops[0]}`, TA, x);
  await ok(edit({ photo: JPG }), 'photo');
  const key = db.prepare('SELECT photo FROM customers WHERE id = ?').get(shops[0]).photo;
  assert.match(key, /^[0-9a-f]{32}$/);
  assert.equal((await route(today)).stops[0].photo, key);
  assert.equal((await ok(call(app, 'GET', `${S}/my`, TA), 'my')).shops.find((x) => x.id === shops[0]).photo, key);
  await bad(edit({ photo: 'data:text/plain;base64,AAAA' }), /Rasm formati/);
  const added = await ok(call(app, 'POST', `${S}/my/shops`, TA, { name: 'Rasmli', phone: '901112233', photo: JPG }), 'new with a photo');
  assert.ok(db.prepare('SELECT photo FROM customers WHERE id = ?').get(added.id).photo);
  assert.ok(!db.prepare("SELECT details FROM audit_log WHERE action LIKE 'shop.%'").all().some((x) => String(x.details).includes('base64')), 'no picture in the log');
  await ok(call(app, 'PATCH', `${S}/shops/${shops[0]}`, b, { photo: null }), 'removed');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM files WHERE key = ?').get(`img:${key}`).n, 0);
});

test('work sent late from the phone: one action once, removed actions never arrive, the moment and the price of the action stay', async () => {
  const { app, db, ok, a1, TA, TK, p, shops, today, bad, order, load, act, perms } = await world();
  const S = '/api/erp/sales';
  const yesterday = plusDays(today, -1);
  const at = `${yesterday}T09:00:00.000Z`;
  const op = async (id, method, url, payload) => {
    const r = await app.inject({ method, url: S + url, payload, headers: { ...TA, 'x-op-id': id } });
    return { status: r.statusCode, body: r.json(), again: r.headers['x-op-again'] };
  };
  const n = (sql, ...a) => db.prepare(`SELECT COUNT(*) n FROM ${sql}`).get(...a).n;
  // the same number twice: one action, the same answer, also where the request has no uuid
  const price = (v) => ({ items: [{ productId: p[0], price: v }] });
  await ok(op('op-price-1', 'PUT', '/my/prices', price(11000)), 'price');
  await ok(op('op-price-2', 'PUT', '/my/prices', price(12000)), 'newer');
  const late = await op('op-price-1', 'PUT', '/my/prices', price(11000));
  assert.deepEqual([late.status, late.again], [200, '1']);
  assert.equal(db.prepare('SELECT price2 FROM agent_product_prices WHERE agent_id = ? AND product_id = ?').get(a1, p[0]).price2, 12000, 'an old copy does not undo the newer price');
  await ok(op('op-price-3', 'PUT', '/my/prices', price(10000)), 'back');
  await ok(order(shops[1], 5, TK, { confirm: true }), 'B');
  await load(5, 20);
  const sale = { uuid: 's-1', kind: 'sale', customerId: shops[0], lines: [{ productId: p[0], qty: 2 }] };
  const s1 = await ok(op('op-sale-1', 'POST', '/actions', sale), 'sale');
  assert.equal((await ok(op('op-sale-1', 'POST', '/actions', sale), 'copy')).id, s1.id);
  assert.equal((await ok(op('op-sale-x', 'POST', '/actions', sale), 'same uuid, another number')).id, s1.id);
  const two = await Promise.all(['a', 'b', 'c'].map(() => op('op-both-1', 'POST', '/my/shops', { name: 'Parallel', phone: '901234567' })));
  assert.equal(n("customers WHERE name = 'Parallel'"), 1);
  assert.ok(two.every((r) => [200, 503].includes(r.status)), JSON.stringify(two));
  await bad(op('op-sale-1', 'POST', '/my/cash', { amount: 1 }), /boshqa amalda/);
  await bad(op('x', 'POST', '/my/cash', { amount: 1 }), /raqami/);
  // a refused action is not remembered: corrected, it goes with the same number
  await bad(op('op-cash-1', 'POST', '/my/cash', { amount: 5e6 }), /mumkin/);
  await ok(op('op-pay-1', 'POST', '/actions', { uuid: 'p-1', kind: 'payment', customerId: shops[0], payment: { cash: 9000 }, at }), 'payment');
  assert.equal((await ok(op('op-cash-1', 'POST', '/my/cash', { uuid: 'c-1', amount: 5000, at }), 'cash')).day, yesterday);
  // removed on the phone: not arrived → closed for good; arrived → the app is told
  const gone = { uuid: 's-2', kind: 'sale', customerId: shops[0], lines: [{ productId: p[0], qty: 1 }] };
  assert.deepEqual(await ok(call(app, 'POST', `${S}/my/ops/void`, TA, { id: 'op-sale-2' }), 'void'), { done: false });
  assert.equal((await op('op-sale-2', 'POST', '/actions', gone)).status, 409);
  assert.equal(n("docs WHERE uuid = 's-2-d'"), 0);
  const done = await ok(call(app, 'POST', `${S}/my/ops/void`, TA, { id: 'op-sale-1' }), 'void');
  assert.deepEqual([done.done, done.answer.id], [true, s1.id]);
  assert.equal(db.prepare('SELECT status FROM docs WHERE id = ?').get(s1.id).status, 'posted');
  // an order written yesterday: the day is counted from yesterday
  await perms({ order: true, order_date: false });
  const o = await ok(op('op-order-1', 'PUT', '/orders', { uuid: 'o-1', customerId: shops[2], deliveryDate: plusDays(yesterday, 3), lines: [{ productId: p[0], qty: 3 }], at }), 'order');
  assert.equal(o.delivery_date, plusDays(yesterday, 3));
  await bad(op('op-order-2', 'PUT', '/orders', { uuid: 'o-2', customerId: shops[0], deliveryDate: plusDays(yesterday, 3), lines: [{ productId: p[0], qty: 3 }] }), /oldin bo'lmaydi/);
  // a visit finished with no internet, sent after the price has changed
  await ok(op('op-price-4', 'PUT', '/my/prices', price(11500)), 'changed');
  const v = await ok(op('op-visit-1', 'POST', '/visits', { uuid: 'v-1', customerId: shops[1], sale: [{ productId: p[0], qty: 5, price: 10000 }], payment: { cash: 50000 }, nextOrder: next(p[0]) }), 'visit');
  assert.deepEqual([v.sale_sum, v.debt_after], [50000, 0]);
  const unseen = await ok(act({ kind: 'sale', customerId: shops[0], lines: [{ productId: p[0], qty: 1 }] }), 'no price given');
  assert.equal(unseen.sum, 11500);
  db.prepare('UPDATE agent_product_prices SET min_price = 9000, max_price = 12000').run();
  await bad(act({ kind: 'sale', customerId: shops[0], lines: [{ productId: p[0], qty: 1, price: 100 }] }), /ruxsat etilmagan/);
});

test('the Yaya Agent app: one answer with everything, never the price range; notices of what the company decided', async () => {
  const { app, b, ok, TA, TK, p, shops, order, load, a1 } = await world();
  const S = '/api/erp/sales';
  const sync = () => ok(call(app, 'GET', `${S}/my/sync`, TA), 'sync');
  const notes = async () => (await ok(call(app, 'GET', `${S}/my/notices`, TA), 'notices')).notices.map((n) => [n.title, n.go]);
  assert.equal((await call(app, 'GET', `${S}/my/sync`, TK)).status, 403);
  assert.deepEqual(await notes(), []);
  await ok(order(shops[0], 5, TK, { confirm: true }), 'A');
  const l = await ok(call(app, 'POST', `${S}/loads`, TK, { agentId: a1, crates: 3, lines: [{ productId: p[0], orderQty: 5, reserveQty: 10 }] }), 'load');
  const s0 = await sync();
  assert.deepEqual([s0.loads.map((x) => x.id), s0.notices.map((n) => n.title)], [[l.id], ['Yuklama keldi']]);
  assert.ok(!/min_price|max_price|"min":|company_standard|"cogs"/.test(JSON.stringify(s0)), 'no range and no cost');
  await ok(call(app, 'POST', `${S}/loads/${l.id}/accept`, TA, {}), 'accept');
  assert.deepEqual(await notes(), [], 'a load the agent has answered is no news');
  await ok(call(app, 'POST', `${S}/actions`, TA, { uuid: 'x1', kind: 'sale', customerId: shops[1], lines: [{ productId: p[0], qty: 2 }] }), 'sale');
  await ok(call(app, 'POST', `${S}/actions`, TA, { uuid: 'x2', kind: 'payment', customerId: shops[1], payment: { cash: 15000 } }), 'pay');
  const h = await ok(call(app, 'POST', `${S}/my/cash`, TA, { uuid: 'h1', amount: 9000 }), 'cash');
  assert.deepEqual(await notes(), [], 'waiting: nothing to tell');
  await ok(call(app, 'POST', `${S}/handovers/${h.id}/reject`, b, { reason: "Pul kam" }), 'reject');
  const n = (await ok(call(app, 'GET', `${S}/my/notices`, TA), 'n')).notices[0];
  assert.deepEqual([n.title, n.text, n.go], ['Pul qabul qilinmadi', "9 000 so'm: Pul kam", 'cash']);
  const s1 = await sync();
  assert.deepEqual(s1.history.filter((x) => x.kind === 'sale').map((x) => [x.sum, x.lines[0].qty, x.lines[0].price]), [[20000, 2, 10000]]);
  assert.equal(s1.stock.clean[0].free, 8);
});

test('a shop added by an agent waits for the panel when the settings say so; the phone is not asked by default', async () => {
  const { app, b, ok, bad, TA, p, act } = await world();
  const S = '/api/erp/sales';
  const add = (name, more = {}) => call(app, 'POST', `${S}/my/shops`, TA, { name, ...more });
  const free = await ok(add('Telefonsiz', { uuid: 'f1' }), 'no phone');
  assert.equal(free.pending, false);
  await bad(add('Telefonsiz', { uuid: 'f2' }), /allaqachon mavjud/);
  await ok(call(app, 'PUT', `${S}/settings`, b, { shop_approval: 1 }), 'on');
  const w = await ok(add('Kutadi', { uuid: 'w1' }), 'waiting');
  assert.equal(w.pending, true);
  assert.deepEqual(await ok(add('Kutadi', { uuid: 'w1' }), 're-sent'), { ...w, ...(await add('Kutadi', { uuid: 'w1' })).body });
  const sync = () => ok(call(app, 'GET', `${S}/my/sync`, TA), 'sync');
  const s1 = await sync();
  assert.deepEqual([s1.pending_shops.map((x) => x.name), s1.board.shops.some((x) => x.id === w.id)], [['Kutadi'], false]);
  await bad(act({ kind: 'payment', customerId: w.id, payment: { cash: 1000 } }), /./);
  const page = () => ok(call(app, 'GET', `${S}/shops`, b), 'shops');
  assert.deepEqual((await page()).waiting.map((x) => x.id), [w.id]);
  assert.equal((await call(app, 'POST', `${S}/shops/${w.id}/decide`, TA, { ok: true })).status, 403);
  await ok(call(app, 'POST', `${S}/shops/${w.id}/decide`, b, { ok: true }), 'approve');
  await bad(call(app, 'POST', `${S}/shops/${w.id}/decide`, b, { ok: true }), /kutmayapti/);
  const s2 = await sync();
  assert.deepEqual([s2.pending_shops.length, s2.board.shops.some((x) => x.id === w.id), s2.notices.some((n) => n.title === "Do'kon tasdiqlandi")], [0, true, true]);
  const n = await ok(add('Rad', { uuid: 'r1' }), 'another');
  await bad(call(app, 'POST', `${S}/shops/${n.id}/decide`, b, { ok: false }), /sababini/);
  await ok(call(app, 'POST', `${S}/shops/${n.id}/decide`, b, { ok: false, reason: 'takror' }), 'reject');
  const s3 = await sync();
  assert.deepEqual([s3.pending_shops.map((x) => [x.approval, x.approval_note]), s3.board.shops.some((x) => x.id === n.id), (await page()).waiting.length], [[['rejected', 'takror']], false, 0]);
  assert.ok(p.length);
});

test("a shop's balance is set from the panel and by the import; while there is one the agent stays; a new agent's standard is the price", async () => {
  const { app, b, db, ok, bad, add, TA, p, shops, a1, debt } = await world();
  const S = '/api/erp/sales';
  const a2 = add('ag2', 'agent', 'Vali');
  await ok(call(app, 'PUT', `${S}/agents/${a2}/prices`, b, { items: [{ productId: p[0], price2: 9100, onSale2: true }] }), 'Vali 2-narx');
  const set = (lines, uuid) => call(app, 'POST', `${S}/shops/balances`, b, { uuid, lines });
  await ok(set([{ id: shops[0], target: 250000 }, { id: shops[1], target: -30000 }], 'bs1'), 'set');
  assert.deepEqual([debt(shops[0]), debt(shops[1])], [250000, -30000]);
  const my = (await ok(call(app, 'GET', `${S}/my`, TA), 'my')).shops;
  assert.deepEqual([shops[0], shops[1]].map((id) => my.find((x) => x.id === id).balance), [250000, -30000]);
  const alone = Number(db.prepare("INSERT INTO customers (name) VALUES ('Agentsiz')").run().lastInsertRowid); // an old one
  await bad(set([{ id: alone, target: 5 }], 'bs2'), /agent biriktiring/);
  // an agent with a balance stays, whichever way it is tried
  await bad(call(app, 'PATCH', `${S}/shops/${shops[0]}`, b, { agentId: a2 }), /Balans 0/);
  await bad(call(app, 'PATCH', `${S}/shops/${shops[1]}`, b, { agentId: null }), /Balans 0/);
  await bad(call(app, 'POST', `${S}/shops/assign`, b, { ids: [shops[2], shops[0]], agentId: a2 }), /Balans 0/);
  assert.equal(db.prepare('SELECT agent_id FROM customers WHERE id = ?').get(shops[2]).agent_id, a1, 'all or nothing');
  await ok(call(app, 'PATCH', `${S}/shops/${shops[0]}`, b, { note: 'x' }), 'the rest may change');
  await ok(call(app, 'PUT', `${S}/my/shops/${shops[2]}/prices`, TA, { items: [{ productId: p[0], price: 10500 }] }), 'own price');
  await ok(call(app, 'POST', `${S}/shops/assign`, b, { ids: [shops[2]], agentId: a2 }), 'no balance');
  assert.equal(priceFor(db, p[0], { customerId: shops[2] }).price, 9100, "the new agent's standard, not the old agent's price");
  // the import: a balance with the agent, refused without one, the agent of a shop with a balance stays
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Do'konlar");
  ws.addRow(["Do'kon nomi (majburiy)", 'Telefon', 'Agent (ism yoki login)', "Do'kon balansi (so'm: qarzi musbat, haqi minus)"]);
  ws.addRow(['Import 1', '901112233', 'Vali', 70000]);
  ws.addRow(['Import 2', '901112233', 'Vali', -5000]); // two shops of one owner
  ws.addRow(['Import 3', '', '', 100]);
  ws.addRow([db.prepare('SELECT name FROM customers WHERE id = ?').get(shops[0]).name, '', 'Vali', '']);
  const file = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
  const r = await ok(call(app, 'POST', `${S}/shops-import`, b, { file, dryRun: false }), 'import');
  assert.deepEqual([r.summary.created, r.summary.errorRows], [2, 2], JSON.stringify(r));
  const by = (name) => db.prepare('SELECT * FROM customers WHERE name = ?').get(name);
  const owes = (await ok(call(app, 'GET', `${S}/shops`, b), 'shops')).shops;
  const bal = (name) => owes.find((x) => x.name === name).balance;
  assert.deepEqual([bal('Import 1'), bal('Import 2'), by('Import 1').agent_id], [70000, -5000, a2]);
  assert.equal(by('Import 3'), undefined);
  assert.equal(priceFor(db, p[0], { customerId: by('Import 1').id }).price, 9100);
});

test("the agent's balance is their whole account as a counterparty: loads, the till, payments, set balances; agents are not in the staff lists", async () => {
  const { app, b, db, ok, TA, p, a1, load } = await world();
  const S = '/api/erp/sales';
  await load(0, 10); // 10 × 7000
  const today0 = await ok(call(app, 'GET', `${S}/my/today`, TA), 'today');
  assert.equal(today0.debt, 70000);
  // a set balance and a purchase at the till, outside the app
  await ok(call(app, 'POST', '/api/erp/finance/balance-sets', b, { uuid: 'x', lines: [{ role: 'agent', id: a1, target: 500000 }] }), 'set balance');
  const cp = db.prepare('SELECT cp_id FROM users WHERE id = ?').get(a1).cp_id;
  const card = await ok(call(app, 'POST', `${S}/counterparties/cp:${cp}/roles`, b, { role: 'person' }), 'a customer too');
  const person = card.members.find((m) => m.role === 'person').id;
  await ok(putPrice(app, b, p[0], 'r', 11000), 'till price');
  await ok(call(app, 'POST', `${S}/pos/sale`, b, { personId: person, lines: [{ productId: p[0], qty: 3 }], payments: [{ method: 'debt', amount: 33000 }] }), 'bought at the till on credit');
  const st = await ok(call(app, 'GET', `${S}/my/statement`, TA), 'statement');
  const panel = (await ok(call(app, 'GET', `${S}/agents`, b), 'agents')).find((x) => x.id === a1);
  assert.deepEqual([st.balance, st.after, (await ok(call(app, 'GET', `${S}/my/today`, TA), 'today')).debt, panel.balance], Array(4).fill(st.balance));
  assert.equal(st.balance, 500000 + 33000);
  const sale = st.rows.find((x) => x.kind === 'sale');
  assert.deepEqual([sale.amount, sale.lines.map((x) => [x.qty, x.price])], [33000, [[3, 11000]]]);
  const l = st.rows.find((x) => x.kind === 'load');
  assert.deepEqual([l.amount, l.lines], [70000, [{ product: 'Qatiq', unit: 'dona', qty: 10, price: 7000 }]]);
  const staff = (await ok(call(app, 'GET', '/api/erp/meta', b), 'meta')).staff;
  assert.equal(staff.find((x) => x.id === a1).is_staff, 0);
});

test('once, on the old data: quyma goods on sale keep the switch, the others leave; every agent gets the prices they had', async () => {
  const { app, db, add, b, ok } = await base();
  const a1 = add('ag1', 'agent', 'Ali'); const a2 = add('ag2', 'agent', 'Vali');
  const make = async (name, kind) => (await ok(call(app, 'POST', '/api/erp/products', b, { name, kind, unit: 'kg' }), name)).id;
  const [fin, tvorog, qaymoq, quyma, paqir, quti] = [await make('Qatiq', 'finished'), await make('Tvorog KG', 'semi'), await make('Toza qaymoq', 'semi'), await make('Qatiq quyma', 'semi'), await make("Bo'sh paqir", 'pack'), await make('Quti', 'pack')];
  const type = (name, target) => Number(db.prepare('INSERT INTO price_types (name, target) VALUES (?, ?)').run(name, target).lastInsertRowid);
  const item = (t, p, price, on) => db.prepare('INSERT INTO price_type_items (price_type_id, product_id, price, on_sale) VALUES (?, ?, ?, ?)').run(t, p, price, on);
  const t1 = type('Chakana', 'default'); item(t1, tvorog, 30000, 1); item(t1, quyma, 9000, 0); item(t1, paqir, 5000, 1);
  const t2 = type('Agent narx', 'layer'); db.prepare("UPDATE price_types SET targets = '[\"agents\"]' WHERE id = ?").run(t2); item(t2, fin, 7000, 1); item(t2, tvorog, 25000, 0);
  const p2 = db.prepare('INSERT INTO agent_prices (product_id, min_price, max_price, price, on_sale) VALUES (?, ?, ?, ?, ?)'); p2.run(fin, 8000, 12000, 10000, 1); p2.run(qaymoq, null, null, 60000, 1);
  db.prepare('INSERT INTO agent_std_prices (agent_id, product_id, price) VALUES (?, ?, 11000)').run(a1, fin);
  db.prepare("UPDATE products SET for_sale = 1 WHERE id = ?").run(quyma); // switched on earlier by "Omborda qoldirish"
  db.prepare("DELETE FROM settings WHERE key IN ('for_sale_v1', 'agent_prices_v3')").run();
  for (let i = 0; i < 2; i += 1) { migrateForSale(db); migrateAgentPrices(db, agentIds(db)); }
  const on = (id) => db.prepare('SELECT for_sale FROM products WHERE id = ?').get(id).for_sale;
  assert.deepEqual([tvorog, qaymoq, quyma, paqir, quti].map(on), [1, 1, 0, 1, 0]);
  const row = (a, p) => { const r = db.prepare('SELECT * FROM agent_product_prices WHERE agent_id = ? AND product_id = ?').get(a, p); return [r.price1, r.on_sale1, r.min_price, r.max_price, r.price2, r.on_sale2]; };
  assert.deepEqual([row(a1, fin), row(a2, fin)], [[7000, 1, 8000, 12000, 11000, 1], [7000, 1, 8000, 12000, 10000, 1]]);
  assert.deepEqual([row(a1, tvorog), row(a1, qaymoq)], [[25000, 0, null, null, null, 0], [null, 0, null, null, 60000, 1]]);
  const names = (await ok(call(app, 'GET', `/api/erp/sales/price-types/${t1}`, b), 'list')).products.map((x) => x.name);
  assert.ok(names.includes('Tvorog KG') && !names.includes('Qatiq quyma') && !names.includes('Quti'));
});

test('shop import: a phone is taken in any form of cell and shown as it will be saved', async () => {

  const { importShops, shopsXlsx } = await import('../src/erp/sales.js');
  const { db, ids } = setup();
  db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run('["sales.agent"]', ids.ali);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await shopsXlsx(db, { empty: true }));
  const ws = wb.worksheets[0]; ws.spliceRows(2, 1);
  const link = { text: { richText: [{ text: '9012345' }, { text: '64' }] }, hyperlink: 'tel:901234564' };
  for (const [name, phone] of [['Matn', '901234561'], ['Son', 901234562], ["To'liq", '+998 90 123-45-63'], ['Havola', link], ['Kam', '90123456']]) ws.addRow([name, '', '', phone, '', '', '', 'Ali']);
  const r = await importShops(db, await wb.xlsx.writeBuffer(), { dryRun: false });
  assert.deepEqual(r.rows.map((x) => x.phone), ['+998901234561', '+998901234562', '+998901234563', '+998901234564', '90123456']);
  assert.deepEqual(r.rows.map((x) => x.actions.some((a) => /DIQQAT: telefon/.test(a))), [false, false, false, false, true]);
  assert.equal(db.prepare("SELECT phone FROM customers WHERE name = 'Havola'").get().phone, '+998901234564');
});

test("the agent's report: shops, products, growth and filters; the suggestion as a rule for orders", async () => {
  const { app, b, db, ok, bad, TA, p, shops, a1, today, load, act } = await world();
  const S = '/api/erp/sales';
  const dash = (q = '') => ok(call(app, 'GET', `${S}/my/dash?from=${today}&to=${today}${q}`, TA), 'dash');
  assert.deepEqual([(await dash()).total.sale, (await dash()).shops], [0, []]);
  await load(0, 60);
  const sell = (s, q) => ok(act({ kind: 'sale', customerId: s, lines: [{ productId: p[0], qty: q }] }), 'sale');
  // yesterday: 5 to A
  await sell(shops[0], 5);
  db.prepare("UPDATE docs SET meta = json_set(meta, '$.day', ?) WHERE source = 'direct'").run(plusDays(today, -1));
  await sell(shops[0], 10); await sell(shops[1], 2);
  await ok(act({ kind: 'return', customerId: shops[1], lines: [{ productId: p[0], qty: 1 }] }), 'return');
  const d = await dash();
  const was = (await ok(call(app, 'GET', `${S}/my/profit?from=${today}&to=${today}`, TA), 'profit')).total;
  assert.deepEqual([d.total.sale, d.total.returns, d.total.profit, d.total.qty], [was.sale, was.returns, was.profit, 11], 'the same figures as "Foyda"');
  assert.deepEqual(d.shops.map((x) => [x.id, x.sale, x.prev.qty]), [[shops[0], 100000, 5], [shops[1], 20000, 0]]);
  assert.deepEqual(d.products.map((x) => [x.id, x.qty, x.prev.qty]), [[p[0], 11, 5]]);
  assert.deepEqual(d.cells.map((x) => [x.shop, x.qty]).sort(), [[shops[0], 10], [shops[1], 1]].sort());
  assert.deepEqual([d.growth[0].now.sale, d.growth[0].prev.sale, d.days.length, d.days.at(-1).sale], [120000, 50000, 7, 120000]);
  assert.deepEqual([(await dash(`&shopId=${shops[1]}`)).total.sale, (await dash(`&productId=${p[1]}`)).total.sale], [20000, 0]);
  assert.ok(!/cogs|unit_cost|price1/.test(JSON.stringify(d)), "nothing of the company's cost");
  await bad(call(app, 'GET', `${S}/my/dash?from=2026-02-02&to=2026-01-01`, TA), /Sana/);
  assert.equal((await call(app, 'GET', `${S}/my/dash`, b)).status, 403);

  // the suggestion: the panel's settings show it, the order keeps it, the two rules hold only for the agent
  const form = await ok(call(app, 'GET', `${S}/settings`, b), 'settings');
  assert.ok(!JSON.stringify(form).includes('"hidden":true') || !form.defs?.suggest_on?.hidden);
  db.prepare(`INSERT INTO sales_visits (uuid, number, customer_id, agent_id, day, status, sale_doc) SELECT 'sv', 9999, ?, ?, ?, 'done', id FROM docs WHERE source = 'direct' AND type = 'sale' ORDER BY id LIMIT 1`).run(shops[0], a1, plusDays(today, -1));
  await ok(call(app, 'PUT', `${S}/settings`, b, { suggest_on: 1 }), 'on');
  const rules = (perms) => ok(call(app, 'PUT', `${S}/agent-settings/${a1}`, b, { perms }), 'perms');
  const std = plusDays(today, 3);
  const put = (qty, t = TA, more = {}) => call(app, 'PUT', `${S}/orders`, t, { uuid: 'sg', customerId: shops[0], deliveryDate: std, lines: [{ productId: p[0], qty, ...more }] });
  const mine = async () => (await ok(call(app, 'GET', `${S}/my`, TA), 'my')).shops.find((x) => x.id === shops[0]).suggested;
  assert.equal((await mine())[p[0]], 5);
  const free = await ok(put(9, TA, { suggested: 5 }), 'free');
  assert.equal(free.lines[0].suggested, 5);
  await rules({ suggest_min: true, suggest_max: true });
  await bad(put(6), /tavsiya 5, undan ko'p/); await bad(put(4, TA, { suggested: 5 }), /tavsiya 5, undan kam/);
  await ok(put(5), 'exactly'); await ok(put(7, TA, { suggested: 7 }), 'the suggestion seen when written');
  await bad(put(3, b), /faqat agent/); // a Yangi order is the agent's alone
  await ok(call(app, 'PUT', `${S}/settings`, b, { suggest_on: 0 }), 'off'); await ok(put(1), 'off: free');
});

test("a leader undoes an agent's day: the accepted load becomes an ordinary sale of its moment, the whole debt stays", async () => {
  const { app, db, b, ok, bad, a1, TA, TK, fin, p, shops, order, qty, veh, debt, visit } = await world();
  const S = '/api/erp/sales';
  const cp = db.prepare('SELECT cp_id FROM users WHERE id = ?').get(a1).cp_id;
  const card = await ok(call(app, 'POST', `${S}/counterparties/cp:${cp}/roles`, b, { role: 'person' }), 'a customer too');
  const person = card.members.find((m) => m.role === 'person').id;
  await ok(call(app, 'POST', `${S}/pos/sale`, b, { personId: person, lines: [{ productId: p[1], qty: 1 }], payments: [{ method: 'debt', amount: 10000 }] }), 'an older debt');
  for (const [s, q] of [[shops[0], 10], [shops[1], 5]]) await ok(order(s, q), 'order');
  await confirmAll(app, b, ok);
  const sent = await ok(call(app, 'POST', `${S}/loads`, TK, { agentId: a1, crates: 4, lines: [{ productId: p[0], orderQty: 15, reserveQty: 5 }] }), 'load');
  await bad(call(app, 'POST', `${S}/loads/${sent.id}/to-sale`, b, { reason: 'x' }), /qabul qilgan/);
  await ok(call(app, 'POST', `${S}/loads/${sent.id}/accept`, TA, {}), 'accept');
  const at = '2026-01-05T04:47:47.023Z'; // the load's own moment, long ago: nothing may land on today
  db.prepare("UPDATE docs SET posted_at = ? WHERE source = 'load'").run(at);
  for (const t of ['stock_moves', 'party_entries', 'pnl_entries']) db.prepare(`UPDATE ${t} SET at = ? WHERE doc_id IN (SELECT id FROM docs WHERE source = 'load')`).run(at);
  const whole = async () => (await ok(call(app, 'GET', `${S}/counterparties/cp:${cp}`, b), 'card')).balance;
  const owed = await whole();
  assert.equal(owed, 10000 + 20 * 7000);
  const pnl = () => db.prepare("SELECT line, SUM(amount) a FROM pnl_entries GROUP BY line ORDER BY line").all();
  const before = pnl(); const n = db.prepare('SELECT MAX(id) m FROM pnl_entries').get().m;
  const v = await ok(visit({ customerId: shops[0], sale: [{ productId: p[0], qty: 10 }] }), 'visit');
  await bad(call(app, 'POST', `${S}/loads/${sent.id}/to-sale`, b, { reason: 'x' }), /tashriflarni bekor/);
  await ok(call(app, 'POST', `${S}/visits/${v.id}/cancel`, b, { reason: 'x' }), 'visit cancelled');
  assert.equal((await call(app, 'POST', `${S}/loads/${sent.id}/to-sale`, TK, { reason: 'x' })).status, 403);
  await bad(call(app, 'POST', `${S}/loads/${sent.id}/to-sale`, b, {}), /Sababini/);
  const r = await ok(call(app, 'POST', `${S}/loads/${sent.id}/to-sale`, b, { reason: 'agent bugun ilovada ishlamaydi' }), 'to sale');
  assert.deepEqual([r.load.status, r.orders, r.sale.total, r.sale.doc_date, r.sale.person.id, r.sale.created_by_id], ['cancelled', 2, 140000, at, person, sent.created_by_id]);
  assert.deepEqual(r.sale.lines.map((x) => [x.product_id, x.qty, x.price]), [[p[0], 20, 7000]]);
  // the vehicle, its crates, the shops and the agent's account are as before; the whole debt is the same
  assert.deepEqual([qty(veh().warehouse_id, p[0]), qty(fin, p[0]), debt(shops[0]), await whole()], [0, 80, 0, owed]);
  assert.equal((await ok(call(app, 'GET', `${S}/crates/agent/${a1}`, b), 'crates')).crates, 0);
  assert.equal(db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM party_entries WHERE party_type = 'agent' AND party_id = ?").get(a1).a, 0);
  assert.deepEqual(db.prepare('SELECT DISTINCT status FROM sales_orders WHERE delivery_date <= ?').all(localToday()).map((x) => x.status), ['cancelled']);
  assert.deepEqual(pnl(), before);
  assert.deepEqual(db.prepare('SELECT DISTINCT at FROM pnl_entries WHERE id > ?').all(n).map((x) => x.at), [at]);
  await bad(call(app, 'POST', `${S}/loads/${sent.id}/to-sale`, b, { reason: 'x' }), /qabul qilgan/);
});

test('push: kinds found once, words and hours from the panel, off means none, the bell is cleared, own messages, another device, the sound', async () => {
  const { app, db, b, ok, bad, TK, TA, a1, p, shops, today, order, act, load } = await world();
  const { scan } = await import('../src/erp/push.js');
  const { setSetting } = await import('../src/settings.js');
  setSetting(db, 'push_since', new Date(Date.now() - 60e3).toISOString());
  const bell = async (t = TA) => (await ok(call(app, 'GET', '/api/erp/sales/my/sync', t), 'sync')).push.items;
  // the words are changed in the panel; {raqam} is filled in
  await ok(call(app, 'PUT', '/api/erp/sales/push/types/load_sent', b, { text: 'Yuklama №{raqam} keldi' }), 'words');
  await bad(call(app, 'PUT', '/api/erp/sales/push/types/route_tomorrow', b, { at: '25:00' }), /SS:DD/);
  assert.equal((await call(app, 'PUT', '/api/erp/sales/push/types/load_sent', TA, { on: false })).status, 403, 'not the agent');
  await ok(order(shops[0], 5), 'order');
  await ok(call(app, 'POST', '/api/erp/sales/orders/confirm', TK, { to: today }), 'confirm');
  const l = await ok(call(app, 'POST', '/api/erp/sales/loads', TK, { agentId: a1, crates: 0, lines: [{ productId: p[0], orderQty: 5, reserveQty: 10 }] }), 'load');
  scan(db); scan(db);
  let items = await bell();
  assert.deepEqual(items.map((x) => [x.type, x.text, x.go, x.read]).sort(), [['load_sent', `Yuklama №${l.number} keldi`, 'load', false], ['orders_confirmed', "Bugungi barcha buyurtmalaringiz tasdiqlandi, o'zgarishlarni ko'rish uchun \"Buyurtmalar\" bo'limiga kiring", 'route', false]].sort(), 'each once');
  // an hour after the load it is still not accepted
  db.prepare("UPDATE sales_loads SET created_at = datetime('now', '-61 minutes') WHERE id = ?").run(l.id);
  scan(db);
  assert.ok((await bell()).some((x) => x.type === 'load_wait' && x.text === 'Iltimos Yuklamani qabul qiling'));
  db.prepare("UPDATE sales_loads SET created_at = datetime('now') WHERE id = ?").run(l.id);
  await ok(call(app, 'POST', `/api/erp/sales/loads/${l.id}/accept`, TA, {}), 'accept');
  // "Hammasini o'qidim"
  await ok(call(app, 'POST', '/api/erp/sales/my/push/read', TA, { ids: [items[0].id] }), 'read');
  assert.equal((await bell()).find((x) => x.id === items[0].id).read, true);
  await ok(call(app, 'POST', '/api/erp/sales/my/push/clear', TA, {}), 'clear');
  assert.equal((await bell()).length, 0);
  // a kind turned off sends nothing; cash accepted sends "To'lov qabul qilindi"
  await ok(call(app, 'PUT', '/api/erp/sales/push/types/cash_ok', b, { on: false }), 'off');
  await ok(act({ kind: 'sale', customerId: shops[1], lines: [{ productId: p[0], qty: 5 }] }), 'sale');
  await ok(act({ kind: 'payment', customerId: shops[1], payment: { cash: 20000, bank: 10000 } }), 'pay');
  const h = await ok(call(app, 'POST', '/api/erp/sales/my/cash', TA, { amount: 20000 }), 'hand over');
  await ok(call(app, 'POST', `/api/erp/sales/handovers/${h.id}/accept`, b, {}), 'cash accepted');
  const nc = (await ok(call(app, 'GET', '/api/erp/sales/noncash?status=sent', b), 'nc'))[0];
  await bad(call(app, 'POST', `/api/erp/sales/noncash/${nc.id}/reject`, b, {}), /sababini/);
  await ok(call(app, 'POST', `/api/erp/sales/noncash/${nc.id}/reject`, b, { reason: 'Pul kelmadi' }), 'rejected');
  scan(db);
  // (late in the evening the car's reminder comes too)
  assert.deepEqual((await bell()).filter((x) => x.type !== 'car_left').map((x) => [x.type, x.text]), [['noncash_no', "B: 10 000 so'm onlayn to'lov qabul qilinmadi: Pul kelmadi"]]);
  await ok(call(app, 'PUT', '/api/erp/sales/push/types/cash_ok', b, { reset: true }), 'back to default');
  // timed: tomorrow's route at 22:00 (Tashkent), not before
  await ok(call(app, 'PUT', '/api/erp/sales/orders', b, { customerId: shops[2], deliveryDate: plusDays(today, 1), lines: [{ productId: p[0], qty: 3 }] }), 'tomorrow');
  const at = (h2) => Date.parse(`${today}T${h2}:00+05:00`);
  scan(db, at('21:59'));
  assert.ok(!(await bell()).some((x) => x.type === 'route_tomorrow'));
  scan(db, at('22:00')); scan(db, at('22:30'));
  // no morning reminder in the evening: an hour's message goes only in the two hours after it
  scan(db, at('19:38'));
  assert.ok(!(await bell()).some((x) => x.type === 'no_load'));
  assert.deepEqual((await bell()).filter((x) => x.type === 'route_tomorrow').map((x) => x.text), ["Ertaga 1 ta do'kon uchun rejalashtirilgan tashrif bor. Iltimos do'konlarni va omborni ogohlantiring"]);
  // the leader's own message to the chosen agents, now
  await bad(call(app, 'POST', '/api/erp/sales/push/broadcasts', b, { title: 'E\'lon', text: '' }), /Matnni/);
  const br = await ok(call(app, 'POST', '/api/erp/sales/push/broadcasts', b, { title: "E'lon", text: 'Ertaga yig\'ilish', agents: [a1] }), 'broadcast');
  assert.equal(br.sent, 1);
  assert.ok((await bell()).some((x) => x.type === 'news' && x.text === "Ertaga yig'ilish"));
  // every day at its hour; made after today's hour, it starts tomorrow
  await ok(call(app, 'POST', '/api/erp/sales/push/broadcasts', b, { title: 'Har kuni', text: 'Kunlik eslatma', agents: [a1], repeat: 'daily', at: '00:00' }), 'daily');
  scan(db);
  assert.ok(!(await bell()).some((x) => x.text === 'Kunlik eslatma'));
  scan(db, Date.parse(`${plusDays(today, 1)}T00:01:00+05:00`));
  assert.equal((await bell()).filter((x) => x.text === 'Kunlik eslatma').length, 1);
  // another device: the message goes to the other one, not to the new one
  db.prepare('INSERT INTO devices (user_id, name) VALUES (?, ?)').run(a1, 'Qurilma 2');
  const T2 = await login(app, 'ag1', 'pass1234', { device: 'device-new' });
  assert.ok((await bell()).some((x) => x.type === 'login_other'));
  assert.ok(!(await bell(T2)).some((x) => x.type === 'login_other'));
  // the sound: mp3 only
  await bad(call(app, 'PUT', '/api/erp/sales/push/sound', b, { file: Buffer.from('hello').toString('base64'), name: 'a.mp3' }), /mp3/);
  const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(200, 1)]);
  const s = await ok(call(app, 'PUT', '/api/erp/sales/push/sound', b, { file: mp3.toString('base64'), name: 'yaya.mp3' }), 'sound');
  const sync = await ok(call(app, 'GET', '/api/erp/sales/my/sync', TA), 'sync');
  assert.deepEqual([sync.push.sound, sync.push.channel], [s.v, `yaya-${s.v}`]);
  // a sound of its own for one kind; the others keep the general one
  const mp3b = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(300, 2)]);
  await bad(call(app, 'PUT', '/api/erp/sales/push/sound', b, { file: mp3b.toString('base64'), name: 'x.mp3', type: 'nope' }), /turi/);
  const own = await ok(call(app, 'PUT', '/api/erp/sales/push/sound', b, { file: mp3b.toString('base64'), name: 'yuklama.mp3', type: 'load_sent' }), 'own sound');
  const sync2 = await ok(call(app, 'GET', '/api/erp/sales/my/sync', TA), 'sync2');
  assert.deepEqual(sync2.push.channels.map((c) => [c.channel, c.type]).sort(), [[`yaya-${s.v}`, ''], [`yaya-${own.v}`, 'load_sent']].sort());
  assert.ok(sync2.push.items.filter((x) => x.type === 'load_sent').every((x) => x.channel === `yaya-${own.v}`));
  assert.ok(sync2.push.items.filter((x) => x.type !== 'load_sent').every((x) => x.channel === `yaya-${s.v}`));
  const got = await call(app, 'GET', '/api/erp/sales/my/push/sound?type=load_sent', TA);
  assert.equal(got.status, 200); assert.equal(Buffer.from(got.raw.rawPayload).length, mp3b.length);
  await ok(call(app, 'DELETE', '/api/erp/sales/push/sound?type=load_sent', b), 'drop own');
  assert.deepEqual((await ok(call(app, 'GET', '/api/erp/sales/my/sync', TA), 'sync3')).push.channels.map((c) => c.channel), [`yaya-${s.v}`]);
  const panel = await ok(call(app, 'GET', '/api/erp/sales/push', b), 'panel');
  assert.equal(panel.types.find((x) => x.key === 'load_sent').text, 'Yuklama №{raqam} keldi');
  assert.equal(panel.fcm.on, false);
});

test('Hisobdan chiqarish: free goods and crates off the vehicle, the 1-narx off the profit, crates on the debt, cancel puts it all back', async () => {
  const { app, b, db, ok, bad, TA, TK, p, a1 } = await world(50);
  const S = '/api/erp/sales';
  await ok(call(app, 'PUT', `${S}/settings`, b, { crate_price: 15000 }), 'crate price');
  const l = await ok(call(app, 'POST', `${S}/loads`, TK, { agentId: a1, crates: 4, lines: [{ productId: p[0], orderQty: 0, reserveQty: 10 }] }), 'load');
  await ok(call(app, 'POST', `${S}/loads/${l.id}/accept`, TA, {}), 'accept');
  const owes = () => db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM party_entries WHERE party_type = 'agent' AND party_id = ?").get(a1).a;
  const sync = () => ok(call(app, 'GET', `${S}/my/sync`, TA), 'sync');
  const before = await sync(); const debt = owes();
  assert.deepEqual(before.wo.reasons, ["O'zim uchun", 'Shikastlandi', "Yo'qoldi", 'Boshqa']);
  await bad(call(app, 'POST', `${S}/my/wo`, TA, { reason: 'Shikastlangan', lines: [{ productId: p[0], qty: 11 }] }), /mashinada yangi 10/);
  await bad(call(app, 'POST', `${S}/my/wo`, TA, { reason: 'Shikastlangan', crates: 5 }), /4 ta savat/);
  await bad(call(app, 'POST', `${S}/my/wo`, TA, { lines: [{ productId: p[0], qty: 1 }] }), /Sabab/);
  const w = await ok(call(app, 'POST', `${S}/my/wo`, TA, { uuid: 'wo-1', reason: 'Shikastlangan', note: 'yorilgan', lines: [{ productId: p[0], qty: 2, place: 'clean' }], crates: 1 }), 'wo');
  assert.deepEqual([w.goods_sum, w.crate_sum, w.sum, w.crates, w.lines.length], [14000, 15000, 29000, 1, 1]);
  const after = await sync();
  assert.equal(after.profit.left, before.profit.left - 29000);
  assert.equal(owes(), debt + 15000);
  assert.equal(after.board.crates, before.board.crates - 1);
  assert.equal(after.wo.rows[0].id, w.id);
  // the leader's list of reasons
  await ok(call(app, 'PUT', `${S}/wo-reasons`, b, { list: ['Singan', ' Singan ', 'Yo\'qoldi'] }), 'reasons');
  assert.deepEqual((await sync()).wo.reasons, ['Singan', "Yo'qoldi"]);
  // cancel: everything back
  await ok(call(app, 'POST', `${S}/my/wo/${w.id}/cancel`, TA, {}), 'cancel');
  const back = await sync();
  assert.deepEqual([back.profit.left, owes(), back.board.crates], [before.profit.left, debt, before.board.crates]);
  assert.equal(back.wo.rows[0].status, 'cancelled');
});

test('Inventar: the agent asks to put / take one, the leader approves or rejects, the admin sets it directly; filter, report', async () => {
  const { app, b, ok, bad, TA, shops, today } = await world(50);
  const S = '/api/erp/sales';
  const fr = await ok(call(app, 'POST', `${S}/inv/types`, b, { name: 'Xolodilnik', price: 4500000 }), 'type');
  const vi = await ok(call(app, 'POST', `${S}/inv/types`, b, { name: 'Vitrina' }), 'type2');
  await bad(call(app, 'POST', `${S}/inv/types`, b, { name: ' xolodilnik ' }), /allaqachon/);
  const sync = () => ok(call(app, 'GET', `${S}/my/sync`, TA), 'sync');
  let s = await sync();
  assert.deepEqual(s.inv.types.map((t) => t.name), ['Vitrina', 'Xolodilnik']);
  assert.equal(JSON.stringify(s.inv).includes('4500000'), false); // the price never reaches the app
  assert.equal(s.board.shops.find((x) => x.id === shops[0]).inv_type, null);
  await bad(call(app, 'POST', `${S}/my/inv`, TA, { shopId: shops[0], kind: 'take' }), /inventar yo'q/);
  const r1 = await ok(call(app, 'POST', `${S}/my/inv`, TA, { uuid: 'i1', shopId: shops[0], kind: 'put', typeId: fr.id }), 'ask');
  assert.equal((await ok(call(app, 'POST', `${S}/my/inv`, TA, { uuid: 'i1', shopId: shops[0], kind: 'put', typeId: fr.id }), 'again')).id, r1.id);
  await bad(call(app, 'POST', `${S}/my/inv`, TA, { shopId: shops[0], kind: 'put', typeId: vi.id }), /tasdiq kutmoqda/);
  s = await sync();
  assert.equal(s.board.shops.find((x) => x.id === shops[0]).inv_type, null); // not yet
  assert.equal(s.inv.rows[0].status, 'waiting');
  // rejected: nothing changes; then asked again and approved
  await bad(call(app, 'POST', `${S}/inv/requests/${r1.id}/reject`, b, {}), /sababini/);
  await ok(call(app, 'POST', `${S}/inv/requests/${r1.id}/reject`, b, { reason: 'Joy yo\'q' }), 'reject');
  s = await sync();
  assert.equal(s.board.shops.find((x) => x.id === shops[0]).inv_type, null);
  assert.ok(s.notices.some((n) => n.title === 'Inventar rad etildi'));
  const r2 = await ok(call(app, 'POST', `${S}/my/inv`, TA, { shopId: shops[0], kind: 'put', typeId: fr.id }), 'ask2');
  await ok(call(app, 'POST', `${S}/inv/requests/${r2.id}/approve`, b, {}), 'approve');
  s = await sync();
  assert.equal(s.board.shops.find((x) => x.id === shops[0]).inv_type, 'Xolodilnik');
  // the agent may cancel a waiting request
  const r3 = await ok(call(app, 'POST', `${S}/my/inv`, TA, { shopId: shops[0], kind: 'take' }), 'take');
  await ok(call(app, 'POST', `${S}/my/inv/${r3.id}/cancel`, TA, {}), 'cancel');
  // the admin directly: a Vitrina in the second shop
  await ok(call(app, 'PUT', `${S}/inv/shops/${shops[1]}`, b, { typeId: vi.id }), 'set');
  const inv = await ok(call(app, 'GET', `${S}/inv`, b), 'inv');
  assert.deepEqual(inv.shops.map((x) => [x.name, x.type]).sort(), [['A', 'Xolodilnik'], ['B', 'Vitrina']]);
  assert.equal(inv.types.find((t) => t.name === 'Xolodilnik').shops, 1);
  assert.deepEqual((await ok(call(app, 'GET', `${S}/shops?inv=yes`, b), 'f')).shops.map((x) => x.name).sort(), ['A', 'B']);
  assert.deepEqual((await ok(call(app, 'GET', `${S}/shops?inv=no`, b), 'f')).shops.map((x) => x.name), ['C']);
  assert.deepEqual((await ok(call(app, 'GET', `${S}/shops?inv=${vi.id}`, b), 'f')).shops.map((x) => x.name), ['B']);
  // a type in use is only switched off
  assert.deepEqual(await ok(call(app, 'DELETE', `${S}/inv/types/${vi.id}`, b), 'del'), { off: true });
  const rep = await ok(call(app, 'GET', `${S}/inv/report?from=${today}&to=${today}`, b), 'report');
  assert.equal(rep.shops.length, 2); assert.equal(rep.average.shops, 1);
  // removed by the admin
  await ok(call(app, 'PUT', `${S}/inv/shops/${shops[1]}`, b, { typeId: null }), 'remove');
  assert.deepEqual((await ok(call(app, 'GET', `${S}/shops?inv=yes`, b), 'f')).shops.map((x) => x.name), ['A']);
});

test("Ishni to'xtatish: the visit closes without a next order, the leader approves (the shop is stopped) or rejects", async () => {
  const { app, b, ok, bad, TA, p, shops, today, order, load, visit } = await world(30);
  const S = '/api/erp/sales';
  await ok(order(shops[0], 2, b, { confirm: true }), 'o1'); await ok(order(shops[1], 2, b, { confirm: true }), 'o2');
  await load(4);
  // a later order of the first shop goes with the stop
  await ok(call(app, 'PUT', `${S}/orders`, b, { customerId: shops[0], deliveryDate: plusDays(today, 5), lines: [{ productId: p[0], qty: 1 }] }), 'later');
  await bad(visit({ customerId: shops[0], sale: [{ productId: p[0], qty: 2 }], nextOrder: undefined, stop: { reason: ' ' } }), /sababini/);
  await ok(visit({ customerId: shops[0], sale: [{ productId: p[0], qty: 2 }], nextOrder: undefined, stop: { reason: "Do'kon yopildi" } }), 'stop');
  await ok(visit({ customerId: shops[1], skip: true, skipReason: 'Yopiq', nextOrder: undefined, stop: { reason: 'Boshqa' } }), 'skip + stop');
  let s = await ok(call(app, 'GET', `${S}/my/sync`, TA), 'sync');
  assert.deepEqual(s.stops.rows.map((r) => r.status), ['waiting', 'waiting']);
  assert.equal(s.board.shops.find((x) => x.id === shops[0]).orders.filter((o) => o.delivery_date > today).length, 0); // the later order went
  const w = await ok(call(app, 'GET', `${S}/stops?status=waiting`, b), 'list');
  const a = w.find((x) => x.customer_id === shops[0]); const c = w.find((x) => x.customer_id === shops[1]);
  await ok(call(app, 'POST', `${S}/stops/${a.id}/approve`, b, {}), 'approve');
  await bad(call(app, 'POST', `${S}/stops/${c.id}/reject`, b, {}), /sababini/);
  await ok(call(app, 'POST', `${S}/stops/${c.id}/reject`, b, { reason: 'Davom eting' }), 'reject');
  s = await ok(call(app, 'GET', `${S}/my/sync`, TA), 'sync');
  assert.ok(s.board.shops.find((x) => x.id === shops[0]).stopped_at);
  assert.equal(s.board.shops.find((x) => x.id === shops[1]).stopped_at, null);
  assert.ok(s.notices.some((n) => n.title === "Ishni to'xtatish tasdiqlandi"));
  assert.ok(s.notices.some((n) => n.title === "Ishni to'xtatish rad etildi"));
  await ok(call(app, 'POST', `${S}/shops/${shops[0]}/resume`, b, {}), 'resume');
  s = await ok(call(app, 'GET', `${S}/my/sync`, TA), 'sync');
  assert.equal(s.board.shops.find((x) => x.id === shops[0]).stopped_at, null);
});

test("shops: a name is unique among all shops (case and spaces do not count); the phone and place lock", async () => {
  const { app, b, ok, bad, TA, shops, perms } = await world(5);
  const S = '/api/erp/sales';
  await bad(call(app, 'POST', `${S}/my/shops`, TA, { name: '  a ' }), /allaqachon mavjud/); // the panel's shop "A"
  const n = await ok(call(app, 'POST', `${S}/my/shops`, TA, { name: 'Yangi  nom' }), 'add');
  await bad(call(app, 'PATCH', `${S}/my/shops/${n.id}`, TA, { name: 'b' }), /allaqachon mavjud/);
  await ok(call(app, 'PATCH', `${S}/my/shops/${n.id}`, TA, { name: 'YANGI nom' }), 'its own name, other case');
  await perms({ shop_lock: true });
  await bad(call(app, 'PATCH', `${S}/my/shops/${shops[0]}`, TA, { phone: '+998901234567' }), /telefoni va joylashuvini/);
  await bad(call(app, 'PATCH', `${S}/my/shops/${shops[0]}`, TA, { lat: 40.1, lng: 70.1 }), /telefoni va joylashuvini/);
  await ok(call(app, 'PATCH', `${S}/my/shops/${shops[0]}`, TA, { address: 'Navoiy 1', owner: 'Vali' }), 'the rest stays open');
});

test("what is in an agent's vehicle is not the company's stock: not in Qoldiqlar, tannarx list or reports as held; nobody but the agent counts it or writes it off", async () => {
  const { app, b, db, ok, bad, TA, p, load, veh, today, fin, act, shops } = await world();
  await load(0, 20);
  const car = veh().warehouse_id;
  const st = await ok(call(app, 'GET', '/api/erp/stock', b), 'stock');
  const q = st.rows.filter((r) => r.product_id === p[0]);
  assert.deepEqual([q.map((r) => r.holder.warehouseId === car), q.reduce((a, r) => a + r.qty, 0)], [[false], 80]);
  assert.equal(st.totals.cost, 180 * 5000);
  assert.equal((await ok(call(app, 'GET', `/api/erp/stock?warehouseId=${car}`, b), 'the vehicle itself')).rows[0].qty, 20, 'the Agent section still sees it');
  assert.ok(!(await ok(call(app, 'GET', '/api/erp/meta', b), 'meta')).warehouses.some((w) => w.id === car || w.kind === 'vehicle'));
  assert.equal(dashBalance(db).stock, 180 * 5000);
  // the movement of goods: the load went out
  const mv = async () => (await ok(call(app, 'GET', `/api/erp/reports/stock_movement?from=${today}&to=${today}`, b), 'movement')).rows.find((r) => r.product === 'Qatiq');
  assert.deepEqual(((r) => [r.in_qty, r.out_qty, r.close_qty])(await mv()), [100, 20, 80]);
  await ok(act({ kind: 'sale', customerId: shops[0], lines: [{ productId: p[0], qty: 5 }] }), 'sale');
  assert.equal(((r) => r.close_qty)(await mv()), 80, "the agent's sale is not the company's movement");
  // nobody else touches it
  const reason = db.prepare("SELECT id FROM stock_reasons WHERE active = 1 AND charge <> 'staff' LIMIT 1").get()?.id;
  await bad(call(app, 'POST', '/api/erp/docs', b, { type: 'writeoff', from: { warehouseId: car }, reasonId: reason, lines: [{ productId: p[0], qty: 1 }] }), /mashina/i);
  await bad(call(app, 'POST', '/api/erp/docs', b, { type: 'inventory', to: { warehouseId: car }, lines: [{ productId: p[0], qty: 1 }] }), /./);
  assert.throws(() => createDoc(db, { type: 'writeoff', from: { warehouseId: car }, reasonId: reason, lines: [{ productId: p[0], qty: 1 }] }, { actor: 'x' }), /agentniki/);
  // the agent does
  const own = (await ok(call(app, 'GET', '/api/erp/sales/my/reasons', TA), 'reasons')).find((x) => x.charge !== 'staff');
  await ok(call(app, 'POST', '/api/erp/sales/my/writeoff', TA, { reasonId: own.id, lines: [{ productId: p[0], qty: 2, place: 'clean' }] }), 'own write-off');
});
