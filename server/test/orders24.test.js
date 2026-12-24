// The desktop batch of 2026-12-24: mass unconfirm, "Buyurtmalar", the agents' money only by 6.3,
// the leader's bot, a product's full card.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss, putPrice } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';
import { handleLeaderUpdate, leaderSweep } from '../src/leaderbot.js';
import { setSetting } from '../src/settings.js';

const day = (n = 0) => new Date(Date.now() + 5 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
const S = '/api/erp/sales';

async function world() {
  const { app, db } = setup();
  const add = (l, code, name) => { const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)').run(l, name, bcrypt.hashSync('pass1234', 4), roleIdByCode(db, code)).lastInsertRowid); ensureDeviceSlots(db, id); return id; };
  const b = await boss(app);
  const ok = async (p, what = '') => { const r = await p; assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`); return r.body; };
  const a1 = add('ag1', 'agent', 'Ali'); const a2 = add('ag2', 'agent', 'Vali'); add('keep', 'storekeeper', 'Aziz');
  db.prepare("UPDATE users SET permissions = ? WHERE login = 'keep'").run(JSON.stringify([...JSON.parse(db.prepare("SELECT permissions FROM roles WHERE code = 'storekeeper'").get().permissions), 'stock.view_all']));
  const TA = await login(app, 'ag1', 'pass1234'); const TK = await login(app, 'keep', 'pass1234');
  const fin = (await ok(call(app, 'GET', '/api/erp/warehouses', b))).find((x) => x.stage_code === 'finished').id;
  const p = [];
  for (const name of ['Qatiq', 'Smetana']) {
    const id = (await ok(call(app, 'POST', '/api/erp/products', b, { name, kind: 'finished', unit: 'dona' }))).id;
    for (const [k, x] of [['base', 10000], ['r', 10000], ['a', 7000]]) await ok(putPrice(app, b, id, k, x));
    p.push(id);
  }
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: fin }, lines: p.map((productId) => ({ productId, qty: 100, unitCost: 5000 })) }));
  const shop = async (name, agentId) => (await ok(call(app, 'POST', `${S}/shops`, b, { name, agentId }))).id;
  const shops = [await shop('A', a1), await shop('B', a1), await shop('C', a2)];
  await ok(call(app, 'POST', `${S}/vehicles`, b, { name: 'Damas', agentId: a1 }));
  const order = (customerId, lines, d = day()) => ok(call(app, 'PUT', `${S}/orders`, b, { customerId, deliveryDate: d, lines: lines.map(([i, qty]) => ({ productId: p[i], qty })) }), 'order');
  return { app, db, b, ok, a1, a2, TA, TK, fin, p, shops, order };
}

test('Barcha tasdiqni olish: only the listed ones, a loaded one stays; the goods are free again', async () => {
  const { app, ok, TA, TK, a1, p, shops, order } = await world();
  const ids = [(await order(shops[0], [[0, 10]])).id, (await order(shops[1], [[0, 5]])).id, (await order(shops[2], [[0, 7]])).id];
  await ok(call(app, 'POST', `${S}/orders/confirm`, TK, { to: day() }));
  assert.equal((await call(app, 'POST', `${S}/orders/unconfirm`, TA, { ids })).status, 403);
  const card = async () => ok(call(app, 'GET', `/api/erp/stock/product/${p[0]}`, TK), 'card');
  assert.equal((await card()).band, 22);
  const r = await ok(call(app, 'POST', `${S}/orders/unconfirm`, TK, { ids: ids.slice(0, 2) }));
  assert.deepEqual([r.unconfirmed.length, r.skipped], [2, 0]);
  assert.deepEqual((await card()).band_for.map((x) => [x.agent, x.qty, x.orders]), [['Vali', 7, 1]]);
  await ok(call(app, 'POST', `${S}/orders/confirm`, TK, { to: day() }));
  await ok(call(app, 'POST', `${S}/loads`, TK, { agentId: a1, crates: 0, lines: [{ productId: p[0], orderQty: 15, reserveQty: 2 }] }), 'load');
  const r2 = await ok(call(app, 'POST', `${S}/orders/unconfirm`, TK, { ids }));
  assert.deepEqual([r2.unconfirmed.map((x) => x.shop), r2.skipped], [['C'], 2]);
});

test('Buyurtmalar: totals per product by the delivery or the production day, one agent or all; no shops, stock only for who sees it', async () => {
  const { app, db, b, ok, TA, TK, a1, a2, shops, order } = await world();
  await order(shops[0], [[0, 10], [1, 4]], day(1)); await order(shops[2], [[0, 7]], day(1)); await order(shops[1], [[0, 3]], day(2));
  const sum = (q, t = TK) => ok(call(app, 'GET', `${S}/orders/summary?${q}`, t), q);
  const names = (r) => r.rows.map((x) => [x.product, x.qty]).sort();
  let r = await sum(`from=${day(1)}&to=${day(1)}`);
  assert.deepEqual([names(r), r.orders, r.agents.map((x) => [x.name, x.orders])], [[['Qatiq', 17], ['Smetana', 4]], 2, [['Ali', 1], ['Vali', 1]]]);
  assert.equal(r.rows.find((x) => x.product === 'Qatiq').stock, 100);
  assert.ok(!/"shop"|"C"|price/.test(JSON.stringify(r)));
  assert.deepEqual(names(await sum(`from=${day(1)}&to=${day(1)}&agentId=${a2}`)), [['Qatiq', 7]]);
  assert.deepEqual(names(await sum(`from=${day(1)}&to=${day(2)}&agentId=${a1}`)), [['Qatiq', 13], ['Smetana', 4]]);
  r = await sum(`from=${day(1)}&to=${day(1)}&by=production`);
  assert.deepEqual([names(r), r.delivery.from], [[['Qatiq', 3]], day(2)]);
  assert.equal((await call(app, 'GET', `${S}/orders/summary?from=${day()}&to=${day()}`, TA)).status, 403);
  assert.equal((await call(app, 'GET', `${S}/orders/summary?from=x&to=${day()}`, b)).status, 400);
  db.prepare("UPDATE users SET permissions = ? WHERE login = 'keep'").run(JSON.stringify(['sales.totals']));
  r = await sum(`from=${day(1)}&to=${day(1)}`);
  assert.ok(!r.sees_stock && r.rows.every((x) => x.stock == null));
});

test("the agents' money needs 6.3 itself: 6.5 is not enough; the leader's bot accepts and rejects", async () => {
  const { app, db, b, ok, TA, a1, p, shops, order } = await world();
  await order(shops[0], [[0, 10]]);
  await ok(call(app, 'POST', `${S}/orders/confirm`, b, { to: day() }));
  const l = await ok(call(app, 'POST', `${S}/loads`, b, { agentId: a1, crates: 0, lines: [{ productId: p[0], orderQty: 10, reserveQty: 0 }] }));
  await ok(call(app, 'POST', `${S}/loads/${l.id}/accept`, TA, {}));
  await ok(call(app, 'POST', `${S}/visits`, TA, { customerId: shops[0], sale: [{ productId: p[0], qty: 10 }], payment: { cash: 90000 }, nextOrder: { lines: [{ productId: p[0], qty: 1 }] } }), 'visit');
  const h1 = await ok(call(app, 'POST', `${S}/my/cash`, TA, { amount: 30000 }));
  const type = (await ok(call(app, 'GET', `${S}/my/expenses`, TA))).types[0].id;
  const e1 = await ok(call(app, 'POST', `${S}/my/expenses`, TA, { typeId: type, amount: 5000 }));
  // 6.5 without 6.3
  db.prepare("UPDATE users SET permissions = ? WHERE login = 'keep'").run(JSON.stringify(['sales.load', 'sales.manage']));
  const TK = await login(app, 'keep', 'pass1234');
  for (const u of [`handovers/${h1.id}`, `expenses/${e1.id}`]) assert.equal((await call(app, 'POST', `${S}/${u}/accept`, TK, {})).status, 403);
  assert.ok(!(await ok(call(app, 'GET', `${S}/agent-work`, TK))).rows.some((x) => ['cash', 'expense'].includes(x.kind)));

  // the bot: Telegram is a list here
  const sent = []; let mid = 0; let down = false;
  const tg = async (token, method, m) => { if (down) return { ok: false }; sent.push({ method, ...m }); return { ok: true, result: { message_id: m.message_id ?? ++mid } }; };
  const take = () => sent.splice(0);
  await leaderSweep(db, tg); assert.equal(take().length, 0, 'off: nothing goes');
  for (const [k, v] of [['enabled', '1'], ['token', 'T'], ['chats', '111, 222, -1005']]) setSetting(db, `tg_ld_${k}`, v);
  await leaderSweep(db, tg);
  let s = take();
  assert.deepEqual(s.map((x) => x.chat_id).sort(), ['111', '111', '222', '222'], 'people only, each gets both');
  assert.match(s[0].text, /Kassa topshirish[\s\S]*Ali[\s\S]*30 000/);
  await leaderSweep(db, tg); assert.equal(take().length, 0, 'once');
  const msgOf = (chat, kind, id) => db.prepare('SELECT message_id FROM tg_leader_msgs WHERE chat_id = ? AND kind = ? AND ref_id = ?').get(chat, kind, id).message_id;
  const press = (from, data, kind, id) => handleLeaderUpdate(db, { callback_query: { id: 'q', data, from: { id: from, first_name: 'Rahbar' }, message: { message_id: kind ? msgOf(String(from), kind, id) : 1, chat: { id: from } } } }, tg);
  const status = (t, id) => db.prepare(`SELECT status, decided_by, reject_reason FROM ${t} WHERE id = ?`).get(id);
  await press(999, `ld:cash:${h1.id}:yes`);
  assert.equal(status('sales_handovers', h1.id).status, 'sent', 'a stranger can do nothing'); assert.match(take()[0].text, /Ruxsat/);
  await press(111, `ld:cash:${h1.id}:ok`, 'cash', h1.id);
  assert.equal(status('sales_handovers', h1.id).status, 'sent', 'it asks once more');
  assert.equal(take().at(-1).reply_markup.inline_keyboard[0][1].callback_data, `ld:cash:${h1.id}:yes`);
  const main = () => db.prepare('SELECT COALESCE(SUM(c.amount), 0) a FROM cash_entries c JOIN cashboxes x ON x.id = c.cashbox_id WHERE x.is_main = 1').get().a;
  const m0 = main();
  await press(111, `ld:cash:${h1.id}:yes`, 'cash', h1.id);
  assert.deepEqual([status('sales_handovers', h1.id).status, main() - m0], ['accepted', 30000]);
  s = take().filter((x) => x.method === 'editMessageText');
  assert.deepEqual(s.map((x) => String(x.chat_id)).sort(), ['111', '222'], 'the other leader sees it is done');
  assert.ok(s.every((x) => /Qabul qilindi/.test(x.text) && !x.reply_markup));
  await press(222, `ld:cash:${h1.id}:yes`, 'cash', h1.id); assert.equal(main() - m0, 30000, 'not twice'); take();
  await press(222, `ld:expense:${e1.id}:r0`, 'expense', e1.id);
  assert.deepEqual([status('agent_expenses', e1.id).status, status('agent_expenses', e1.id).reject_reason], ['rejected', 'Xarajat asossiz']); take();
  // decided in the panel while Telegram was away: the message follows later
  const h2 = await ok(call(app, 'POST', `${S}/my/cash`, TA, { amount: 1000 }));
  await leaderSweep(db, tg); take();
  await ok(call(app, 'POST', `${S}/handovers/${h2.id}/accept`, b, {}));
  down = true; await leaderSweep(db, tg); down = false;
  await leaderSweep(db, tg); assert.equal(take().filter((x) => x.method === 'editMessageText').length, 2);
  // /start of a stranger: their own ID, no figures
  await handleLeaderUpdate(db, { message: { from: { id: 555 }, chat: { id: 555 }, text: '/start' } }, tg);
  assert.match(take()[0].text, /555/);
});

test('a product of the stock: its history adds up, every row says why, a cancelled document is two rows', async () => {
  const { app, db, b, ok, TA, TK, a1, p, shops, order, fin } = await world();
  await order(shops[0], [[0, 10]]);
  await ok(call(app, 'POST', `${S}/orders/confirm`, TK, { to: day() }));
  const l = await ok(call(app, 'POST', `${S}/loads`, TK, { agentId: a1, crates: 0, lines: [{ productId: p[0], orderQty: 10, reserveQty: 3 }] }));
  const card = async (q = '', t = TK) => ok(call(app, 'GET', `/api/erp/stock/product/${p[0]}?${q}`, t), 'card');
  let x = await card();
  assert.deepEqual([x.qty, x.band, x.band_for.map((y) => [y.kind, y.agent, y.qty])], [100, 13, [['load', 'Ali', 13]]]);
  await ok(call(app, 'POST', `${S}/loads/${l.id}/accept`, TA, {}));
  const reason = (await ok(call(app, 'POST', '/api/erp/reasons', b, { name: 'Singan', section: 'warehouse', charge: 'company' }))).id;
  const w = await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'writeoff', from: { warehouseId: fin }, reasonId: reason, lines: [{ productId: p[0], qty: 2 }] }));
  const w2 = await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'writeoff', from: { warehouseId: fin }, reasonId: reason, lines: [{ productId: p[0], qty: 4 }] }));
  await ok(call(app, 'POST', `/api/erp/docs/${w2.id}/cancel`, b, { reason: 'Xato' }));
  x = await card();
  assert.deepEqual([x.before, x.in, x.out, x.after, x.qty, x.band], [0, 104, 19, 85, 85, 0]);
  assert.deepEqual(x.rows.map((r) => [r.title, r.who, r.qty, r.left]), [['Bekor qilindi: Hisobdan chiqarildi', 'Singan', 4, 85], ['Hisobdan chiqarildi', 'Singan', -4, 81], ['Hisobdan chiqarildi', 'Singan', -2, 85],
    ['Agentga yuklandi', 'Ali', -13, 87], [x.rows[4].title, null, 100, 100]]);
  assert.ok(x.rows[1].cancelled && !x.rows[2].cancelled && w.id);
  assert.ok(!/cost|price|amount/.test(JSON.stringify(x)), 'no money');
  assert.equal((await card(`from=${day(1)}&to=${day(1)}`)).before, 85);
  assert.equal((await call(app, 'GET', `/api/erp/stock/product/${p[0]}`, TA)).status, 403, 'an agent does not see the warehouse');
});
