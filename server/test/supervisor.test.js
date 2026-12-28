import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss, putPrice } from './helpers.js';
import { scan } from '../src/erp/push.js';
import { roleIdByCode, ensureDeviceSlots, openDb } from '../src/db/index.js';

const S = '/api/erp/sales'; const U = `${S}/sup`;
const localToday = () => new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
const plus = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

// Two agents with a vehicle and shops of their own, a supervisor, one product at 7 000 / 10 000.
async function world() {
  const { app, db } = setup();
  const add = (l, code, name) => {
    const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)').run(l, name, bcrypt.hashSync('pass1234', 4), roleIdByCode(db, code)).lastInsertRowid);
    ensureDeviceSlots(db, id); return id;
  };
  const b = await boss(app);
  const ok = async (p, what = 'ok') => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const bad = async (p, re, st = 400) => { const r = await p; assert.equal(r.status, st, JSON.stringify(r.body)); assert.match(r.body.error, re); return r.body; };
  const a1 = add('ag1', 'agent', 'Ali'); const a2 = add('ag2', 'agent', 'Vali'); const sv = add('sup', 'supervisor', 'Bekzod'); add('keep', 'storekeeper', 'Aziz');
  const [TA, TV, TS, TK] = await Promise.all(['ag1', 'ag2', 'sup', 'keep'].map((l) => login(app, l, 'pass1234')));
  const fin = (await ok(call(app, 'GET', '/api/erp/warehouses', b))).find((x) => x.stage_code === 'finished').id;
  const p = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq', kind: 'finished', unit: 'dona' }))).id;
  for (const [s, x] of [['base', 10000], ['a', 7000]]) await ok(putPrice(app, b, p, s, x));
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: fin }, lines: [{ productId: p, qty: 200, unitCost: 5000 }] }));
  const shop = async (name, agentId, x = {}) => (await ok(call(app, 'POST', `${S}/shops`, b, { name, agentId, ...x }), name)).id;
  const A = await shop('Baraka', a1, { phone: '901112233', address: 'Bobur 1', lat: 40.78, lng: 72.34 }); const B = await shop('Nur', a1); const C = await shop('Zamzam', a2);
  await ok(call(app, 'POST', `${S}/vehicles`, b, { name: 'Damas', agentId: a1 })); await ok(call(app, 'POST', `${S}/vehicles`, b, { name: 'Labo', agentId: a2 }));
  const today = localToday();
  return { app, db, add, b, ok, bad, a1, a2, sv, TA, TV, TS, TK, p, A, B, C, today,
    get: (path, t = TS) => ok(call(app, 'GET', `${U}${path}`, t), path), post: (path, body, t = TS) => call(app, 'POST', `${U}${path}`, t, body),
    order: (customerId, qty, day = today) => ok(call(app, 'PUT', `${S}/orders`, b, { customerId, deliveryDate: day, lines: [{ productId: p, qty }] }), 'order'),
    confirm: () => ok(call(app, 'POST', `${S}/orders/confirm`, b, { to: today }), 'confirm'),
    load: async (agentId, orderQty, reserveQty, t) => { const l = await ok(call(app, 'POST', `${S}/loads`, TK, { agentId, crates: 0, lines: [{ productId: p, orderQty, reserveQty }] }), 'load'); if (t) await ok(call(app, 'POST', `${S}/loads/${l.id}/accept`, t, {}), 'accept'); return l; } };
}
const deepKeys = (x, out = new Set()) => { if (Array.isArray(x)) x.forEach((y) => deepKeys(y, out)); else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { out.add(k); deepKeys(v, out); } return out; };

test('the supervisor is a job of its own: no agent, no admin rights; an agent and the admin have no such screens', async () => {
  const { app, db, b, ok, bad, TA, TS, A, p, get } = await world();
  const me = (await ok(call(app, 'GET', '/api/auth/me', TS))).permissions;
  assert.ok(me.includes('sales.supervisor') && me.includes('sup.shop_edit') && !me.includes('sup.order'));
  assert.ok(!me.some((k) => ['sales.agent', 'sales.view', 'sales.manage'].includes(k)));
  assert.ok(!(await ok(call(app, 'GET', '/api/auth/me', b))).permissions.some((k) => k.startsWith('sup.') || k === 'sales.supervisor'));
  for (const t of [TA, b]) assert.equal((await call(app, 'GET', `${U}/home`, t)).status, 403);
  // no sale, return, payment, visit, load; no panel lists
  for (const [m, path, body] of [['POST', '/actions', { kind: 'sale', customerId: A, lines: [{ productId: p, qty: 1 }] }], ['POST', '/visits', { customerId: A }], ['POST', '/my/shops', { name: 'x' }], ['PUT', '/orders', {}], ['GET', '/shops', null], ['GET', '/my/sync', null], ['GET', '/shop-log', null]]) {
    await bad(call(app, m, `${S}${path}`, TS, body ?? undefined), /ruxsat/, 403);
  }
  assert.equal((await get('/agents')).rows.length, 2);
});

test('an old database: the untouched supervisor template is renewed, a changed one stays', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yaya-sup-')); const file = join(dir, 'a.db');
  const perms = (v) => { const db = openDb(file); if (v) db.prepare("UPDATE roles SET permissions = ? WHERE code = 'supervisor'").run(v); const r = db.prepare("SELECT permissions p FROM roles WHERE code = 'supervisor'").get().p; db.close(); return r; };
  perms('["sales.agent","sales.view"]'); assert.ok(perms().includes('sales.supervisor') && !perms().includes('sales.agent'));
  perms('["sales.view"]'); assert.equal(perms(), '["sales.view"]');
  rmSync(dir, { recursive: true, force: true });
});

test('a shop: the supervisor edits any and opens new ones for an agent; same name refused, same phone asked; the agent of a shop stays; every change is in the journal', async () => {
  const { app, db, b, ok, bad, TA, TS, a1, a2, sv, A, B, C, get, post } = await world();
  const edit = (id, x) => call(app, 'PATCH', `${U}/shops/${id}`, TS, x);
  const log = async (q = '') => ok(call(app, 'GET', `${S}/shop-log?${q}`, b), 'log');
  const start = (await log()).total; assert.equal(start, 3, 'the panel opened three');
  const s = await ok(edit(C, { owner: 'Karim', phone: '93 444 55 66', address: 'Navoiy 4', lat: 40.7, lng: 72.3 }), 'edit');
  assert.deepEqual([s.owner, s.phone, s.address, s.missing], ['Karim', '+998934445566', 'Navoiy 4', ['photo']]);
  const row = (await log()).rows[0];
  assert.deepEqual([row.who, row.role, row.action, row.shop, row.agent, row.changes.map((c) => [c.label, c.old, c.new])],
    ['Bekzod', 'supervisor', 'edit', 'Zamzam', 'Vali', [['Telefon', null, '+998934445566'], ['Egasi', null, 'Karim'], ['Manzil', null, 'Navoiy 4'], ['Joylashuv', null, '40.7, 72.3']]]);
  await ok(edit(C, { owner: 'Karim' }), 'nothing new'); assert.equal((await log()).total, start + 1, 'no change, no row');
  await bad(edit(C, { agentId: a1 }), /faqat admin/); await bad(edit(C, { name: ' baraka ' }), /allaqachon mavjud/); await bad(edit(C, { phone: '12' }), /to'liq/); await bad(edit(C, {}), /O'zgarish yo'q/);
  const d = await bad(edit(B, { phone: '901112233' }), /boshqa do'konda bor: Baraka \(Ali\)/); assert.equal(d.details.dup.id, A);
  await ok(edit(B, { phone: '901112233', dupOk: true }), 'one owner, two shops'); assert.match((await log()).rows[0].dup, /Baraka/);
  // a new shop: the agent is a must, it works at once, the same request twice is one shop
  await bad(post('/shops', { name: 'Yangi', phone: '935556677' }), /Agentni tanlang/); await bad(post('/shops', { name: 'NUR', agentId: a2 }), /allaqachon mavjud/);
  await ok(call(app, 'PUT', `${S}/settings`, b, { shop_approval: 1 }), 'only the agents wait for the approval');
  const n = await ok(post('/shops', { uuid: 'u1', name: 'Yangi', phone: '935556677', agentId: a2, creditLimit: 5 }), 'new'); assert.equal((await ok(post('/shops', { uuid: 'u1', name: 'Yangi', agentId: a2 }))).id, n.id);
  assert.deepEqual([db.prepare('SELECT agent_id, active, credit_limit FROM customers WHERE id = ?').get(n.id)], [{ agent_id: a2, active: 1, credit_limit: null }]);
  // the panel and the agent write there, too; the panel is warned the same way
  await bad(call(app, 'POST', `${S}/shops`, b, { name: 'yangi', agentId: a1 }), /allaqachon mavjud/); await bad(call(app, 'POST', `${S}/shops`, b, { name: 'Lola', phone: '935556677', agentId: a1 }), /boshqa do'konda bor/);
  await ok(call(app, 'PATCH', `${S}/my/shops/${A}`, TA, { address: 'Bobur 7' }), 'agent'); await ok(call(app, 'POST', `${S}/shops/assign`, b, { ids: [n.id], agentId: a1 }), 'assign');
  await bad(call(app, 'POST', `${S}/shops/assign`, b, { ids: [n.id], agentId: null }), /agentsiz qolmaydi/);
  const all = await log(); assert.deepEqual(all.rows.slice(0, 3).map((r) => [r.who, r.role, r.action, r.changes[0].old, r.changes[0].new]), [['boss', 'panel', 'edit', 'Vali', 'Ali'], ['Ali', 'agent', 'edit', 'Bobur 1', 'Bobur 7'], ['Bekzod', 'supervisor', 'create', null, 'Yangi']]);
  assert.deepEqual([(await log('role=agent')).total, (await log(`userId=${sv}&action=create`)).total, (await log(`shopId=${A}`)).total, (await log(`from=${plus(localToday(), 1)}`)).total], [1, 1, 2, 0]);
  assert.deepEqual((await get('/log?action=create')).rows.map((r) => [r.shop, r.agent]), [['Yangi', 'Vali']], 'their own rows, the agent of that moment');
  // each right on its own
  const only = (list) => db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify(list), sv);
  only(['sales.supervisor']); await bad(edit(C, { owner: 'X' }), /ruxsatingiz yo'q/); await bad(post('/shops', { name: 'Z', agentId: a1 }), /ruxsatingiz yo'q/); await bad(post('/tasks', {}), /ruxsatingiz yo'q/); await bad(call(app, 'GET', `${U}/shops/${A}/prices`, TS), /ruxsatingiz yo'q/);
  // a deleted shop leaves its trace
  await ok(call(app, 'DELETE', `${S}/shops/${n.id}`, b), 'delete'); assert.deepEqual([(await log()).rows[0].action, (await log()).rows[0].shop], ['delete', 'Yangi']);
});

test('the day of the agents: started = a load accepted, orders by state, the route, the timeline, the goods and the account; never the profit', async () => {
  const { app, db, b, ok, bad, a1, a2, TA, TS, p, A, B, C, sv, today, get, order, confirm, load } = await world();
  const o1 = await order(A, 10); const o2 = await order(B, 5); await order(C, 3); await confirm();
  let h = await get('/home');
  assert.deepEqual([h.sale, h.done, h.orders, h.started, h.agents], [0, 0, 3, 0, 2]);
  const n = (x, k) => x.problems.find((q) => q.key === k)?.n;
  assert.deepEqual([n(h, 'start'), n(h, 'late'), n(h, 'far'), n(h, 'visit'), n(h, 'debt'), n(h, 'data')], [2, 3, undefined, 0, 0, 3]);
  // "Keldim" alone does not start the day
  await ok(call(app, 'POST', `${S}/my/arrive`, TA, { customerId: A, day: today, at: new Date(Date.now() - 20 * 6e4).toISOString() }), 'arrive');
  assert.equal((await get('/agents')).rows[0].started_at, null);
  await load(a1, 15, 10, TA); await load(a2, 3, 0, null);
  const ag = (await get('/agents')).rows; assert.ok(ag[0].started_at); assert.deepEqual([ag[1].started_at, ag[1].load_waiting], [null, true]);
  assert.match((await get('/problem/start')).rows[0].why, /hali qabul qilmagan/);
  // the place comes a little later and does not move the moment
  const at0 = db.prepare('SELECT at FROM visit_marks').get().at;
  await ok(call(app, 'POST', `${S}/my/arrive`, TA, { customerId: A, day: today, lat: 40.79, lng: 72.34 }), 'place');
  const m = db.prepare('SELECT * FROM visit_marks').get(); assert.equal(m.at, at0); assert.ok(m.dist > 1000 && m.dist < 1200, `${m.dist}`);
  const next = { lines: [{ productId: p, qty: 1 }] };
  await ok(call(app, 'POST', `${S}/visits`, TA, { customerId: A, day: today, sale: [{ productId: p, qty: 10 }], payment: { cash: 40000 }, nextOrder: next, place: { lat: 40.78, lng: 72.34 } }), 'visit');
  await ok(call(app, 'POST', `${S}/visits`, TA, { customerId: B, day: today, skip: true, skipReason: "Do'kon yopiq", nextOrder: next }), 'skip');
  await ok(call(app, 'POST', `${S}/actions`, TA, { kind: 'sale', customerId: B, lines: [{ productId: p, qty: 2 }] }), 'direct');
  h = await get('/home'); assert.deepEqual([h.sale, h.done, h.orders, h.started, h.debt, n(h, 'late')], [120000, 1, 3, 1, 80000, 2]);
  assert.deepEqual((await get('/problem/late')).rows.map((r) => [r.name, r.why]), [['Nur', "Borilmadi: Do'kon yopiq"], ['Zamzam', 'Tasdiqlangan, yuklanmagan']]);
  assert.deepEqual((await get('/agents')).rows.map((r) => [r.name, r.sale, r.done, r.orders]), [['Ali', 120000, 1, 2], ['Vali', 0, 0, 1]]);
  const c = await get(`/agents/${a1}`); assert.deepEqual([c.sale, c.done, c.orders, c.on_time, c.shops, c.shops_debt, c.debt], [120000, 1, 2, 1, 2, 80000, 175000]);
  // the orders: every state, the order's own lines
  const os = await get(`/orders?from=${today}&to=${plus(today, 5)}`);
  assert.deepEqual(os.counts, { done: 1, car: 0, toload: 1, wait: 2, cancelled: 1 });
  assert.equal((await get(`/orders?from=${today}&to=${today}&agentId=${a1}&state=done`)).rows[0].sold, 100000);
  const o = await get(`/orders/${o1.id}`); assert.deepEqual([o.shop, o.state, o.lines, o.sum, o.sold], ['Baraka', 'done', [{ product_id: p, product: 'Qatiq', unit: 'dona', qty: 10, price: 10000, sum: 100000 }], 100000, 100000]);
  assert.match((await get(`/orders/${o2.id}`)).cancel_reason, /yopiq/);
  const rt = (await get(`/agents/${a1}/route`)).rows; assert.deepEqual(rt.map((r) => [r.shop, r.state, !!r.start_at, !!r.done_at, r.far]), [['Baraka', 'done', true, true, null], ['Nur', 'skipped', false, false, null]]);
  // the timeline: the load, the visit from "Keldim" to "Yakunlash", the trip that failed; no trade, no profit
  await ok(call(app, 'POST', `${S}/my/cash`, TA, { amount: 30000 }), 'cash');
  const tl = await get(`/agents/${a1}/timeline`); assert.deepEqual(tl.rows.map((r) => r.title).sort(), ['Tashrif', "Kompaniyaga to'lov", 'Nur: borilmadi', 'Yuklama qabul qilindi'].sort());
  const vis = tl.rows.find((r) => r.title === 'Tashrif'); assert.deepEqual([vis.text, vis.shop, vis.at, vis.info.map((i) => i[0])], ['Baraka, 20 daqiqa', 'Baraka', at0, ['Boshlandi', 'Yakunlandi', "Do'konda bo'ldi", 'Sotuv', 'Qaytarish', "To'lov"]]);
  const ld = tl.rows.find((r) => /Yuklama/.test(r.title)); assert.deepEqual([ld.goods, ld.info[0], ld.info[1][0]], [{ n: 1, qty: 25, head: ['Mahsulot', 'Band', 'Yangi', 'Jami'], rows: [['Qatiq', 15, 10, 25]] }, ['Yuborgan omborchi', 'Aziz'], 'Yuborilgan vaqti']);
  assert.deepEqual((await get(`/actions?agentId=${a1}`)).rows.map((r) => r.kind).sort(), ['order', 'order', 'order', 'order', 'sale', 'visit', 'visit']);
  // far away: only once it is switched on
  await ok(call(app, 'PUT', `${S}/supervisor-settings`, b, { far_on: true }), 'far on'); assert.equal((await get('/problem/far')).rows.length, 1); assert.ok((await get(`/agents/${a1}/route`)).rows[0].far > 1000);
  const g = await get(`/agents/${a1}/goods`); assert.deepEqual(g.rows, [{ id: p, product: 'Qatiq', unit: 'dona', load: 25, sold: 12, back: 0, gave_new: 0, gave_exp: 0, gave: 0 }]);
  const st = await get(`/agents/${a1}/statement`); assert.deepEqual([st.after, st.rows.length], [175000, 1]);
  const py = await get(`/agents/${a1}/pays`); assert.deepEqual([py.total, py.waiting], [0, 30000]);
  db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify(['sales.supervisor']), sv);
  for (const x of ['goods', 'statement']) { const keys = deepKeys(await get(`/agents/${a1}/${x}`)); for (const k of ['price', 'amount', 'balance', 'after', 'sum']) assert.ok(!keys.has(k), `${x}: ${k}`); }
  const dash = await get(`/dash?from=${today}&to=${today}`); assert.deepEqual([dash.total.sale, dash.agents.map((x) => [x.name, x.sale]), dash.orders.total, dash.orders.sold, dash.orders.cancelled, dash.orders.confirmed], [120000, [['Ali', 120000], ['Vali', 0]], 3, 1, 1, 3]);
  // of the two orders loaded and accepted one visit took place (the third is not in an accepted load)
  assert.deepEqual([dash.expected, dash.reasons], [{ total: 2, done: 1 }, [{ reason: "Do'kon yopiq", n: 1 }]]); assert.deepEqual((await get(`/dash?agentId=${a2}`)).expected, { total: 0, done: 0 });
  assert.deepEqual([(await get(`/dash?from=${today}&to=${today}&agentId=${a2}`)).total.sale, (await get(`/dash?agentId=${a1}`)).agents], [0, undefined]);
  for (const path of ['/home', '/agents', `/agents/${a1}`, `/agents/${a1}/timeline`, `/actions?agentId=${a1}`, `/dash`, `/shops`, `/orders`]) { const keys = [...deepKeys(await get(path))]; assert.ok(!keys.some((k) => /profit|price1|cogs|unit_cost/.test(k)), `${path}: ${keys}`); }
  await bad(call(app, 'GET', `${U}/agents/${sv}`, TS), /Agent topilmadi/);
});

test('tasks: a push and the agent\'s list; done on the phone, late, cancelled; which shop data is asked and which problems are shown are the panel\'s', async () => {
  const { app, db, b, ok, bad, a1, a2, TA, TV, TS, A, C, today, get, post } = await world();
  await bad(post('/tasks', { agentId: a1, due: today }), /Vazifani yozing/); await bad(post('/tasks', { agentId: a1, text: 'x', due: plus(today, -1) }), /o'tgan kun/); await bad(post('/tasks', { agentId: a1, customerId: C, text: 'x', due: today }), /boshqa agentga/);
  const t = await ok(post('/tasks', { uuid: 't1', agentId: a1, customerId: A, text: 'Rasmini oling', due: today }), 'task'); assert.equal((await ok(post('/tasks', { uuid: 't1', agentId: a1, text: 'x', due: today }))).id, t.id);
  const sync = await ok(call(app, 'GET', `${S}/my/sync`, TA), 'sync');
  assert.deepEqual(sync.tasks.map((x) => [x.text, x.shop, x.by, x.state]), [['Rasmini oling', 'Baraka', 'Bekzod', 'open']]);
  assert.match(sync.push.items.find((x) => x.go === 'tasks').text, /Rasmini oling/);
  await bad(call(app, 'POST', `${S}/my/tasks/${t.id}/done`, TV, {}), /topilmadi/);
  db.prepare('UPDATE sup_tasks SET due = ?').run(plus(today, -2)); assert.equal((await get('/problem/task')).rows.length, 1); assert.equal((await get('/tasks?state=late')).length, 1);
  assert.equal((await ok(call(app, 'POST', `${S}/my/tasks/${t.id}/done`, TA, { note: 'Oldim' }), 'done')).state, 'done'); assert.deepEqual([(await get(`/tasks/${t.id}`)).note, (await get('/tasks?state=open')).length], ['Oldim', 0]);
  const t2 = await ok(post('/tasks', { agentId: a2, text: 'Qarz', due: plus(today, 1) }), 't2'); await bad(post(`/tasks/${t.id}/cancel`, {}), /bajarilgan/); assert.equal((await ok(post(`/tasks/${t2.id}/cancel`, {}))).state, 'cancelled');
  assert.deepEqual((await ok(call(app, 'GET', `${S}/my/sync`, TV))).tasks, []);
  // which fields count as "to'liq": ticked in the panel
  const set = (x) => call(app, 'PUT', `${S}/supervisor-settings`, b, x);
  let d = await get('/data'); assert.deepEqual([d.shops, d.full, d.rows.find((r) => r.name === 'Baraka').missing], [3, 0, ['rasm']]);
  await ok(set({ data: { photo: false } }), 'no photo'); d = await get('/data'); assert.deepEqual([d.full, d.fields.map((f) => f.key), d.rows.map((r) => r.name)], [1, ['phone', 'address', 'place'], ['Nur', 'Zamzam']]);
  assert.deepEqual((await get(`/shops/${A}`)).missing, []);
  await ok(set({ data: { phone: false, address: false, place: false } }), 'none asked'); assert.ok(!(await get('/home')).problems.some((p) => p.key === 'data'));
  await ok(set({ problems: { late: false }, visit_days: 7 }), 'late off'); assert.ok(!(await get('/home')).problems.some((p) => p.key === 'late')); await bad(call(app, 'GET', `${U}/problem/late`, TS), /ro'yxat yo'q/); await bad(set({ visit_days: 0 }), /1 dan 365/);
  assert.equal((await call(app, 'PUT', `${S}/supervisor-settings`, TS, { far_on: true })).status, 403);
});

test('an order by the supervisor only with its right; the panel sees the supervisors\' work and how new shops trade', async () => {
  const { app, db, b, ok, bad, a1, sv, TA, TS, p, today, get, post, load } = await world();
  const n = await ok(post('/shops', { name: 'Yangi', phone: '935556677', agentId: a1 }), 'new');
  const o = { uuid: 'so1', customerId: n.id, deliveryDate: plus(today, 3), lines: [{ productId: p, qty: 4 }] };
  await bad(post('/orders', o), /ruxsatingiz yo'q/);
  db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify(['sales.supervisor', 'sup.order']), sv);
  await bad(post('/orders', { ...o, deliveryDate: today }), /ertadan/); const r = await ok(post('/orders', o), 'order'); assert.deepEqual([r.state, r.agent, r.sum], ['wait', 'Ali', 40000]); assert.equal((await ok(post('/orders', o))).id, r.id);
  await bad(post('/orders', { ...o, uuid: 'so2' }), /buyurtmasi bor/); assert.equal((await get('/order-options')).products.length, 1);
  await load(a1, 0, 10, TA); await ok(call(app, 'POST', `${S}/actions`, TA, { kind: 'sale', customerId: n.id, lines: [{ productId: p, qty: 3 }] }), 'sale');
  const s = await ok(call(app, 'GET', `${S}/supervisors`, b), 'stats'); assert.deepEqual(s.rows.map((x) => [x.name, x.created, x.edited, x.tasks]), [['Bekzod', 1, 0, 0]]);
  const w = await ok(call(app, 'GET', `${S}/reports/new-shops`, b), 'new shops'); const x = w.rows.find((y) => y.id === n.id);
  assert.deepEqual([x.by, x.by_role, x.agent, x.sale, x.balance, x.state, x.change], ['Bekzod', 'supervisor', 'Ali', 30000, 30000, 'live', null]);
  assert.deepEqual([w.total.shops, w.total.live, w.total.none, w.by.map((g) => [g.name, g.shops])], [4, 1, 3, [['boss', 3], ['Bekzod', 1]]]);
});

test('goods given back: clean and expired apart; a visit begun and not ended is one row; the general debt limit, a shop\'s own first', async () => {
  const { app, db, b, ok, a1, TA, TK, p, A, B, C, today, get, load, order, confirm } = await world();
  await order(A, 5); await confirm(); await load(a1, 5, 20, TA);
  await ok(call(app, 'POST', `${S}/my/arrive`, TA, { customerId: A, day: today }), 'arrive');
  let tl = await get(`/agents/${a1}/timeline`); assert.deepEqual(tl.rows.filter((r) => r.title === 'Tashrif').map((r) => [r.text, r.info.length, tl.left.length]), [['Baraka, hali yakunlanmagan', 1, 1]]);
  await ok(call(app, 'POST', `${S}/visits`, TA, { customerId: A, day: today, sale: [{ productId: p, qty: 5 }], nextOrder: { lines: [{ productId: p, qty: 1 }] } }), 'visit');
  await ok(call(app, 'POST', `${S}/actions`, TA, { kind: 'return', customerId: A, lines: [{ productId: p, qty: 2 }] }), 'shop return');
  const r = await ok(call(app, 'POST', `${S}/my/return`, TA, { crates: 0 }), 'back'); await ok(call(app, 'POST', `${S}/returns/${r.id}/accept`, TK, {}), 'accepted');
  const g = (await get(`/agents/${a1}/goods`)).rows[0]; assert.deepEqual([g.load, g.sold, g.back, g.gave_new, g.gave_exp, g.gave], [25, 5, 2, 20, 2, 22]);
  tl = await get(`/agents/${a1}/timeline`); assert.deepEqual(tl.rows.find((x) => x.title === 'Omborga qaytarish').goods.rows, [['Qatiq', 20, 2, 22]]); assert.equal(tl.rows.filter((x) => x.title === 'Tashrif').length, 1);
  // Baraka owes 30 000: nobody is listed until a limit is set
  const debt = async () => (await get('/problem/debt')).rows.map((x) => x.name); const set = (debt_max) => ok(call(app, 'PUT', `${S}/supervisor-settings`, b, { debt_max }), 'limit');
  assert.deepEqual(await debt(), []);
  assert.equal((await set(20000)).values.debt_max, 20000); assert.deepEqual(await debt(), ['Baraka']);
  await ok(call(app, 'PATCH', `${S}/shops/${A}`, b, { creditLimit: 50000 }), 'own'); assert.deepEqual(await debt(), []);
  await ok(call(app, 'PATCH', `${S}/shops/${A}`, b, { creditLimit: 10000 }), 'own'); assert.equal((await set('')).values.debt_max, null); assert.deepEqual(await debt(), ['Baraka']);
  assert.ok(B && C && db);
});

test('the bell of the supervisor: a done task with the agent\'s answer, only to who gave it; the panel changes its words; ready texts of tasks', async () => {
  const { app, add, b, ok, bad, a1, TA, TS, today, get, post } = await world(); add('sup2', 'supervisor', 'Dilshod'); const T2 = await login(app, 'sup2', 'pass1234');
  const items = async (t) => (await get('/push', t)).push.items;
  const t = await ok(post('/tasks', { agentId: a1, text: 'Rasmini oling', due: today }), 'task'); assert.deepEqual(await items(TS), []);
  for (let i = 0; i < 2; i += 1) await ok(call(app, 'POST', `${S}/my/tasks/${t.id}/done`, TA, { note: 'Oldim' }), 'done');
  const l = await items(TS); assert.deepEqual(l.map((x) => [x.type, x.title, x.text, x.go, x.read]), [['task_done', 'Vazifa bajarildi', 'Ali: Rasmini oling. Javobi: Oldim', `task:${t.id}`, false]]); assert.deepEqual(await items(T2), []);
  await ok(call(app, 'POST', `${S}/my/push/read`, TS, { ids: [l[0].id] }), 'read'); assert.equal((await items(TS))[0].read, true);
  await ok(call(app, 'POST', `${S}/my/push/clear`, TS, {}), 'clear'); assert.deepEqual(await items(TS), []);
  assert.equal((await ok(call(app, 'GET', `${S}/push`, b))).types.find((x) => x.key === 'task_done').to, 'supervisor');
  await ok(call(app, 'PUT', `${S}/push/types/task_done`, b, { text: '{agent} bajardi' }), 'words');
  const t2 = await ok(post('/tasks', { agentId: a1, text: 'Ikkinchi', due: today }), 'task'); await ok(call(app, 'POST', `${S}/my/tasks/${t2.id}/done`, TA, {}), 'done'); assert.equal((await items(TS))[0].text, 'Ali bajardi');
  // the leader's own message to the supervisors: no agent gets it
  const bc = await ok(call(app, 'POST', `${S}/push/broadcasts`, b, { title: "E'lon", text: "Yig'ilish 9:00 da", to: 'supervisor' }), 'news'); assert.deepEqual([bc.sent, bc.supervisors], [2, true]);
  assert.equal((await items(T2)).length, 1); assert.ok(!(await ok(call(app, 'GET', `${S}/my/sync`, TA))).push.items.some((x) => x.type === 'news'));
  assert.deepEqual((await get('/task-templates')).rows, []);
  const put = (rows, tk = b) => call(app, 'PUT', `${S}/supervisor-templates`, tk, { rows });
  const a = (await ok(put([{ text: ' Rasmini oling ' }, { text: '' }, { text: 'rasmini oling' }, { text: 'Qarzini undiring' }]), 'save')).rows; assert.deepEqual(a, [{ id: 1, text: 'Rasmini oling' }, { id: 2, text: 'Qarzini undiring' }]);
  assert.deepEqual((await ok(put([{ id: 2, text: 'Qarzini oling' }, { text: 'Uchinchi' }]))).rows, [{ id: 2, text: 'Qarzini oling' }, { id: 3, text: 'Uchinchi' }]); assert.equal((await get('/task-templates')).rows.length, 2);
  await bad(put([], TS), /ruxsat/, 403);
});

test('the supervisor is an employee: Xodim among the counterparties (also after being an agent, with the same balance), may be a customer too; the app says nothing of their own balance', async () => {
  const { app, db, b, ok, a2, sv, TS, TV, load } = await world();
  const card = async (id) => (await ok(call(app, 'GET', `${S}/counterparties?all=1`, b))).find((c) => c.members.some((m) => m.id === id && ['staff', 'agent'].includes(m.role)));
  assert.deepEqual((await card(sv)).roles, ['staff']);
  assert.ok(!('balance' in await ok(call(app, 'GET', '/api/erp/stock/mine', TS))));
  // an agent with goods on their account becomes a supervisor: the "agent" tick left on does not count
  await load(a2, 0, 10, TV);
  assert.deepEqual([(await card(a2)).roles, (await card(a2)).balance], [['agent'], 70000]);
  db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify(['sales.agent', 'sales.supervisor']), a2);
  const c = await card(a2);
  assert.deepEqual([c.roles, c.balance], [['staff'], 70000]);
  const st = await ok(call(app, 'GET', `${S}/counterparties/${c.key}/statement`, b));
  assert.equal(st.entries.length > 0 && st.entries.every((r) => r.role === 'staff'), true);
  assert.equal((await call(app, 'GET', `${S}/my/sync`, TV)).status, 403);
  await ok(call(app, 'POST', `${S}/counterparties/${c.key}/roles`, b, { role: 'person' }));
  assert.deepEqual((await card(a2)).roles.sort(), ['person', 'staff']);
});

test('Inventar by the supervisor: asked in any shop and with a new shop, only the leader changes it; the agent sees it, cancel is for whoever asked; push with the answer', async () => {
  const { app, db, b, ok, bad, a1, sv, TA, TS, TV, A, C, get, post } = await world();
  scan(db); // push begins
  const fr = await ok(call(app, 'POST', `${S}/inv/types`, b, { name: 'Xolodilnik', price: 4500000 }));
  assert.deepEqual((await get('/shops')).inv_types, [{ id: fr.id, name: 'Xolodilnik' }]);
  const ask = (shop, x) => post(`/shops/${shop}/inv`, x);
  await bad(ask(A, { kind: 'take' }), /inventar yo'q/);
  await bad(ask(A, { kind: 'put' }), /turini tanlang/);
  await bad(ask(99999, { kind: 'put', typeId: fr.id }), /topilmadi/);
  const r = await ok(ask(A, { uuid: 'q1', kind: 'put', typeId: fr.id }));
  assert.deepEqual([r.type, r.rows.length, r.rows[0].status, r.rows[0].mine], [null, 1, 'waiting', true]);
  assert.ok(!JSON.stringify(r).includes('4500000'));
  assert.equal((await ok(ask(A, { uuid: 'q1', kind: 'put', typeId: fr.id }))).rows.length, 1);
  // the agent of the shop sees it waiting, may not cancel it or ask again; another agent does not see it
  const seen = (await ok(call(app, 'GET', `${S}/my/sync`, TA))).inv.rows;
  assert.deepEqual(seen.map((x) => [x.customer_id, x.agent, x.mine]), [[A, 'Bekzod', false]]);
  assert.equal((await ok(call(app, 'GET', `${S}/my/sync`, TV))).inv.rows.length, 0);
  await bad(call(app, 'POST', `${S}/my/inv/${r.rows[0].id}/cancel`, TA, {}), /topilmadi/);
  await bad(call(app, 'POST', `${S}/my/inv`, TA, { shopId: A, kind: 'put', typeId: fr.id }), /tasdiq kutmoqda/);
  // the leader
  const w = (await ok(call(app, 'GET', `${S}/inv`, b))).waiting;
  assert.deepEqual([w.length, w[0].agent, w[0].supervisor], [1, 'Bekzod', true]);
  await bad(call(app, 'POST', `${S}/inv/requests/${w[0].id}/approve`, TS, {}), /ruxsat/, 403);
  await ok(call(app, 'POST', `${S}/inv/requests/${w[0].id}/approve`, b, {}));
  assert.equal((await get(`/shops/${A}`)).inv, 'Xolodilnik');
  const t = await ok(ask(A, { kind: 'take' }));
  await ok(call(app, 'POST', `${S}/inv/requests/${t.rows[0].id}/reject`, b, { reason: 'Kerak' }));
  assert.equal((await get(`/shops/${A}/inv`)).type, 'Xolodilnik');
  scan(db); scan(db);
  const push = db.prepare("SELECT agent_id, type, text FROM agent_push WHERE type LIKE 'inv_%' ORDER BY id").all();
  assert.deepEqual(push, [{ agent_id: sv, type: 'inv_ok', text: "Baraka: Xolodilnik qo'yish" }, { agent_id: sv, type: 'inv_no', text: 'Baraka: Xolodilnik yechib olish. Sababi: Kerak' }]);
  // one's own request is cancelled; an agent's is not
  const own = await ok(ask(C, { kind: 'put', typeId: fr.id }));
  assert.equal((await ok(post(`/inv/${own.rows[0].id}/cancel`, {}))).rows[0].status, 'cancelled');
  const ag = await ok(call(app, 'POST', `${S}/my/inv`, TV, { shopId: C, kind: 'put', typeId: fr.id }));
  await bad(post(`/inv/${ag.id}/cancel`, {}), /topilmadi/);
  // with a new shop: opened at once, the inventory waits; a re-send makes nothing more; a wrong type opens nothing
  const n = { name: 'Yangi', agentId: a1, uuid: 'n1', invTypeId: fr.id };
  const shop = await ok(post('/shops', n)); assert.equal((await ok(post('/shops', n))).id, shop.id);
  const inv = await get(`/shops/${shop.id}/inv`);
  assert.deepEqual([shop.inv, inv.rows.map((x) => [x.kind, x.status])], [null, [['put', 'waiting']]]);
  await bad(post('/shops', { name: 'Yana', agentId: a1, invTypeId: 999 }), /turini tanlang/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM customers WHERE name = 'Yana'").get().n, 0);
  // without the right to change shops: only seen
  db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify(['sales.supervisor']), sv);
  await bad(ask(A, { kind: 'take' }), /ruxsat/);
  assert.equal((await get(`/shops/${A}/inv`)).type, 'Xolodilnik');
});
