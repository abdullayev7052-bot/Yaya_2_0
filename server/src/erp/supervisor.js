// The supervisor of the agents (2026-12-28), in the Yaya Agent app: all agents and all shops, only
// to look at — how the day goes, the orders, the goods, the account with the company, the shops'
// data — and to put the shops' data in order, open shops and give tasks. Nothing is sold, taken
// back or paid here, and an agent's own profit is in none of these answers.
import { StockError, r3 } from './stock.js';
import { IN_LOAD, openVisits } from './band.js';
import { actionHistory } from './shopops.js';
import { agentDash } from './agentdash.js';
import { agentTradeLines } from './agentacc.js';
import { listExpenses } from './agentexp.js';
import { listWriteoffs } from './agentwo.js';
import { agentOverall } from './counterparties.js';
import { agentStatement, listHandovers, listReturns } from './evening.js';
import { listLoads, localDay } from './loads.js';
import { agentInvRequest, listInvRequests, listInvTypes } from './shopinv.js';
import { listShopLog, whoOf } from './shoplog.js';
import { listNoncash } from './shopdocs.js';
import { listStops } from './shopstop.js';
import { isLocked, orderDetail, listOrders, saveOrder } from './orders.js';
import { hideRange, pricesFor, shopPriceList } from './prices.js';
import { agentIds, checkDup, listShops, saveShop, shopRegions, supFields } from './sales.js';
import { SHOP_DATA, SUP_PROBLEMS, debtLimit, listTasks, supCfg } from './suptasks.js';

const fail = (m) => { throw new StockError(m); };
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '') && !Number.isNaN(Date.parse(v));
const iso = (t) => (t ? new Date(`${String(t).replace(' ', 'T')}${/Z$/.test(t) ? '' : 'Z'}`).toISOString() : null);
const dayOf = (t) => (t ? localDay(Date.parse(iso(t))) : null);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const range = (f) => { const t = localDay(); const from = isDay(f?.from) ? f.from : t; const to = isDay(f?.to) ? f.to : t; if (from > to || daysBetween(from, to) > 370) fail("Sana noto'g'ri"); return { from, to }; };
const som = (n) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} so'm`;
const card = (db, id) => {
  const u = agentIds(db).includes(Number(id)) ? db.prepare('SELECT id, COALESCE(name, login) AS name, phone, photo FROM users WHERE id = ?').get(Number(id)) : null;
  return u ?? fail('Agent topilmadi');
};
const agentsOf = (db) => agentIds(db).map((id) => card(db, id)).sort((a, b) => a.name.localeCompare(b.name));

// agent → { sale, returns, paid } of the days, visits and ordinary actions together
function tradeOf(db, from, to) {
  const m = new Map(); const at = (id) => { if (!m.has(id)) m.set(id, { sale: 0, returns: 0, paid: 0 }); return m.get(id); };
  for (const r of db.prepare(`SELECT agent_id id, SUM(sale_sum) s, SUM(returns_sum) r, SUM(paid_cash + paid_card + paid_bank) p FROM sales_visits WHERE status = 'done' AND day BETWEEN ? AND ? GROUP BY agent_id`).all(from, to)) {
    const x = at(r.id); x.sale += r.s ?? 0; x.returns += r.r ?? 0; x.paid += r.p ?? 0;
  }
  for (const r of db.prepare(`SELECT json_extract(meta, '$.agentId') id, type, SUM(json_extract(meta, '$.sum')) s FROM docs WHERE source = 'direct' AND status = 'posted' AND json_extract(meta, '$.day') BETWEEN ? AND ? GROUP BY 1, 2`).all(from, to)) {
    const x = at(r.id); x[{ sale: 'sale', return: 'returns', payment: 'paid' }[r.type] ?? 'other'] += r.s ?? 0;
  }
  for (const x of m.values()) for (const k of ['sale', 'returns', 'paid']) x[k] = r2(x[k]);
  return m;
}

// ---------------------------------------------------------------- orders
// Yetkazilgan / Yetkazilmagan (in the vehicle) / Yuklanmagan (confirmed) / Tasdiqlanmagan / Bekor qilingan
export const SUP_STATES = { done: 'Yetkazilgan', car: 'Yetkazilmagan', toload: 'Yuklanmagan', wait: 'Tasdiqlanmagan', cancelled: 'Bekor qilingan' };
const stateOf = (o) => (o.status === 'cancelled' ? 'cancelled' : ['delivered', 'partial'].includes(o.status) ? 'done' : o.status === 'loaded' ? 'car' : o.confirmed || o.was_confirmed ? 'toload' : 'wait');
// a closed order keeps no sum of its own: what was sold by it, else the shop's prices of today
function orderRow(db, o) {
  const v = db.prepare("SELECT status, sale_sum, at, day, skip_reason FROM sales_visits WHERE order_id = ? AND status <> 'cancelled' ORDER BY id DESC LIMIT 1").get(o.id);
  const pr = o.total_sum == null ? pricesFor(db, { customerId: o.customer_id }) : null;
  const lines = o.lines.map((l) => { const price = l.price ?? pr?.get(l.product_id) ?? null; return { product_id: l.product_id, product: l.product, unit: l.unit, qty: l.qty, price, sum: price == null ? null : r2(price * l.qty) }; });
  return { id: o.id, number: o.number, customer_id: o.customer_id, shop: o.shop, agent_id: o.agent_id, agent: o.agent, day: o.delivery_date, state: stateOf(o), partial: o.status === 'partial', late: o.lapsed, lines,
    sum: o.total_sum ?? r2(lines.reduce((a, l) => a + (l.sum ?? 0), 0)), sold: v?.status === 'done' ? v.sale_sum : null, visit_at: v?.at ?? null, skip_reason: v?.skip_reason ?? null,
    created_at: iso(o.created_at), created_by: o.created_by, confirmed_at: iso(o.confirmed_at ?? o.was_confirmed), cancelled_at: iso(o.cancelled_at), cancel_reason: o.cancel_reason ?? null, note: o.note };
}
export function supOrders(db, f = {}) {
  const { from, to } = range(f);
  const all = listOrders(db, { from, to, agentId: Number(f.agentId) || null, customerId: Number(f.shopId) || null, q: f.q || null }).map((o) => ({ o, state: stateOf(o) }));
  const counts = Object.fromEntries(Object.keys(SUP_STATES).map((k) => [k, all.filter((x) => x.state === k).length]));
  const rows = all.filter((x) => !f.state || x.state === f.state).map((x) => orderRow(db, x.o));
  return { from, to, total: all.length, counts, rows, sum: r2(rows.reduce((a, r) => a + (r.sold ?? r.sum), 0)) };
}
export function supOrder(db, id) { const o = orderDetail(db, Number(id)); if (!o) fail('Buyurtma topilmadi'); return { ...orderRow(db, o), created_by: o.created_by ? whoOf(db, null, o.created_by).name : null }; }

// The orders an agent had to deliver on these days: a trip that failed ("Borilmadi") cancels the
// order, but it was one of the day's all the same.
const dueOrders = (db, from, to) => db.prepare(`SELECT o.id, o.agent_id, o.customer_id, o.delivery_date AS day, o.status, c.name AS shop, v.day AS done_day, v.status AS visit, v.skip_reason, ${IN_LOAD} AS in_load,
    COALESCE(o.confirmed_at, o.was_confirmed) AS confirmed
  FROM sales_orders o JOIN customers c ON c.id = o.customer_id LEFT JOIN sales_visits v ON v.order_id = o.id AND v.status <> 'cancelled'
  WHERE o.delivery_date BETWEEN ? AND ? AND (o.status <> 'cancelled' OR v.status = 'skipped') ORDER BY c.name`).all(from, to)
  .map((o) => ({ ...o, done: ['delivered', 'partial'].includes(o.status) }));
const doneOf = (l) => ({ orders: l.length, done: l.filter((o) => o.done).length });

// "Ish boshlagan": the agent accepted a load of the company today
function startsOf(db, day) {
  const m = new Map();
  for (const l of db.prepare("SELECT agent_id, MIN(accepted_at) AS at FROM sales_loads WHERE accepted_at IS NOT NULL AND status = 'accepted' AND date(accepted_at, '+5 hours') = ? GROUP BY agent_id").all(day)) m.set(l.agent_id, iso(l.at));
  return m;
}
const waitingLoads = (db) => new Set(db.prepare("SELECT DISTINCT agent_id FROM sales_loads WHERE status = 'sent'").all().map((r) => r.agent_id));

export function supAgents(db) {
  const day = localDay(); const trade = tradeOf(db, day, day); const due = dueOrders(db, day, day); const starts = startsOf(db, day); const wait = waitingLoads(db);
  return { day, rows: agentsOf(db).map((a) => ({ ...a, sale: trade.get(a.id)?.sale ?? 0, ...doneOf(due.filter((o) => o.agent_id === a.id)), started_at: starts.get(a.id) ?? null, load_waiting: wait.has(a.id) })) };
}

// ---------------------------------------------------------------- the shops
export function missingOf(s, cfg) {
  const no = { phone: !s.phone, address: !s.address, place: s.lat == null || s.lng == null, photo: !s.photo };
  return Object.keys(SHOP_DATA).filter((k) => cfg.data[k] && no[k]);
}
export function supShops(db, f = {}) {
  const cfg = supCfg(db); const today = localDay();
  const last = new Map(db.prepare(`SELECT id, MAX(day) d FROM (SELECT customer_id id, day FROM sales_visits WHERE status = 'done'
    UNION ALL SELECT customer_id, json_extract(meta, '$.day') FROM docs WHERE source = 'direct' AND status = 'posted') GROUP BY id`).all().map((r) => [r.id, r.d]));
  const rows = listShops(db, { q: f.q || null, agentId: Number(f.agentId) || null }).map((s) => {
    const since = last.get(s.id) ?? dayOf(s.created_at);
    return { id: s.id, name: s.name, owner: s.owner, phone: s.phone, address: s.address, region: s.region, lat: s.lat, lng: s.lng, photo: s.photo, agent_id: s.agent_id, agent: s.agent_name, type: s.type_name,
      balance: s.balance, limit: debtLimit(s.credit_limit, cfg), stopped: !!s.stopped_at, stop_reason: s.stop_reason ?? null, inv: s.inv_type ?? null, last_visit: last.get(s.id) ?? null, idle: since ? daysBetween(since, today) : null, missing: missingOf(s, cfg) };
  });
  return { rows, regions: shopRegions(db), inv_types: listInvTypes(db).map((t) => ({ id: t.id, name: t.name })) };
}
export function supShop(db, id) { return supShops(db).rows.find((s) => s.id === Number(id)) ?? fail("Do'kon topilmadi"); }

// ---------------------------------------------------------------- "Bugun"
function problems(db, cfg) {
  const day = localDay(); const due = dueOrders(db, day, day); const starts = startsOf(db, day); const wait = waitingLoads(db);
  const shops = supShops(db).rows; const people = agentsOf(db); const name = new Map(people.map((a) => [a.id, a.name]));
  const shopRow = (s, why) => ({ kind: 'shop', id: s.id, name: s.name, agent_id: s.agent_id, agent: s.agent, why });
  const all = {
    start: () => people.filter((a) => !starts.has(a.id) && (wait.has(a.id) || due.some((o) => o.agent_id === a.id)))
      .map((a) => ({ kind: 'agent', id: a.id, name: a.name, why: wait.has(a.id) ? 'Yuklama yuborilgan, hali qabul qilmagan' : `Bugunga ${due.filter((o) => o.agent_id === a.id).length} ta buyurtma bor, yuklama olmagan` })),
    late: () => due.filter((o) => !o.done).map((o) => ({ kind: 'order', id: o.id, name: o.shop, agent_id: o.agent_id, agent: name.get(o.agent_id) ?? '—',
      why: o.visit === 'skipped' ? `Borilmadi: ${o.skip_reason ?? ''}` : o.status === 'loaded' ? 'Mashinada, hali yetkazilmagan' : o.confirmed ? 'Tasdiqlangan, yuklanmagan' : 'Tasdiqlanmagan' })),
    far: () => (cfg.far_on ? db.prepare("SELECT m.*, c.name AS shop FROM visit_marks m JOIN customers c ON c.id = m.customer_id WHERE m.kind = 'start' AND m.day = ? AND m.dist > ? ORDER BY m.at DESC").all(day, cfg.far_m) : [])
      .map((m) => ({ kind: 'shop', id: m.customer_id, name: m.shop, agent_id: m.agent_id, agent: name.get(m.agent_id) ?? '—', at: m.at, why: `Do'kondan ${m.dist} m uzoqda` })),
    visit: () => shops.filter((s) => s.agent_id && !s.stopped && s.idle >= cfg.visit_days).sort((a, b) => b.idle - a.idle).map((s) => shopRow(s, s.last_visit ? `${s.idle} kundan beri borilmagan` : `Hali borilmagan, ${s.idle} kun oldin ochilgan`)),
    // over the shop's own limit, else the general one; with neither there is nothing to be over
    debt: () => shops.filter((s) => s.limit != null && s.balance > s.limit).sort((a, b) => b.balance - a.balance).map((s) => shopRow(s, `Qarzi ${som(s.balance)}, limiti ${som(s.limit)}`)),
    data: () => shops.filter((s) => s.missing.length).map((s) => ({ ...shopRow(s, `Yo'q: ${s.missing.map((k) => SHOP_DATA[k]).join(', ')}`) })),
    task: () => listTasks(db, { state: 'late' }).map((t) => ({ kind: 'task', id: t.id, name: t.text, agent_id: t.agent_id, agent: t.agent, shop: t.shop, why: `Muddati ${t.due.split('-').reverse().join('.')} edi` })),
  };
  const on = Object.keys(SUP_PROBLEMS).filter((k) => cfg.problems[k] && (k !== 'far' || cfg.far_on) && (k !== 'data' || Object.values(cfg.data).some(Boolean)));
  return { on, all, shops, due, starts, wait };
}
export function supHome(db) {
  const cfg = supCfg(db); const p = problems(db, cfg); const day = localDay(); const trade = [...tradeOf(db, day, day).values()];
  const busy = new Set([...p.due.map((o) => o.agent_id), ...p.starts.keys(), ...p.wait]);
  return { day, sale: r2(trade.reduce((a, t) => a + t.sale, 0)), ...doneOf(p.due), started: p.starts.size, agents: [...busy].filter(Boolean).length, debt: r2(p.shops.reduce((a, s) => a + s.balance, 0)),
    problems: p.on.map((k) => ({ key: k, label: SUP_PROBLEMS[k], n: p.all[k]().length })) };
}
export function supProblem(db, key) {
  const p = problems(db, supCfg(db));
  if (!p.on.includes(key)) fail("Bunday ro'yxat yo'q");
  return { key, label: SUP_PROBLEMS[key], rows: p.all[key]() };
}
// how full the shops' data is, agent by agent
export function supData(db) {
  const cfg = supCfg(db); const shops = supShops(db).rows;
  const by = new Map(); for (const s of shops) { const g = by.get(s.agent_id ?? 0) ?? { id: s.agent_id, name: s.agent ?? "Agent yo'q", shops: 0, full: 0 }; g.shops += 1; if (!s.missing.length) g.full += 1; by.set(s.agent_id ?? 0, g); }
  return { fields: Object.keys(SHOP_DATA).filter((k) => cfg.data[k]).map((k) => ({ key: k, label: SHOP_DATA[k], missing: shops.filter((s) => s.missing.includes(k)).length })),
    shops: shops.length, full: shops.filter((s) => !s.missing.length).length, agents: [...by.values()].sort((a, b) => a.full / a.shops - b.full / b.shops || a.name.localeCompare(b.name)),
    rows: shops.filter((s) => s.missing.length).map((s) => ({ id: s.id, name: s.name, agent_id: s.agent_id, agent: s.agent, missing: s.missing.map((k) => SHOP_DATA[k]) })) };
}

// ---------------------------------------------------------------- one agent
const paysOf = (db, agentId, { from, to }) => [
  ...listHandovers(db, { agentId }).filter((h) => h.day >= from && h.day <= to && h.status !== 'cancelled').map((h) => ({ key: `h${h.id}`, at: iso(h.created_at), day: h.day, sum: h.amount, status: h.status, label: 'Naqd topshirdi', number: h.number, reason: h.reject_reason ?? null })),
  ...listNoncash(db, { agentId }).filter((n) => { const d = dayOf(n.at); return d >= from && d <= to && n.status !== 'cancelled'; })
    .map((n) => ({ key: `n${n.id}`, at: iso(n.at), day: dayOf(n.at), sum: r2((n.card ?? 0) + (n.bank ?? 0)), status: n.status, label: `Do'kon karta yoki bank orqali: ${n.shop}`, reason: n.reject_reason ?? null })),
].sort((a, b) => b.at.localeCompare(a.at));
export function supPays(db, agentId, f) {
  const a = card(db, agentId); const rg = range(f); const rows = paysOf(db, a.id, rg);
  return { ...rg, agent: a, rows, total: r2(rows.filter((r) => r.status === 'accepted').reduce((s, r) => s + r.sum, 0)), waiting: r2(rows.filter((r) => r.status === 'sent').reduce((s, r) => s + r.sum, 0)) };
}
export function supAgent(db, agentId, f = {}) {
  const a = card(db, agentId); const rg = range(f); const today = localDay();
  const t = tradeOf(db, rg.from, rg.to).get(a.id) ?? { sale: 0, returns: 0, paid: 0 };
  const due = dueOrders(db, rg.from, rg.to < today ? rg.to : today).filter((o) => o.agent_id === a.id);
  const shops = supShops(db, { agentId: a.id }).rows; const v = db.prepare('SELECT name, plate FROM vehicles WHERE agent_id = ? AND active = 1').get(a.id);
  return { ...rg, agent: a, vehicle: v ? [v.name, v.plate].filter(Boolean).join(' · ') : null, sale: t.sale, returns: t.returns, from_shops: t.paid, ...doneOf(due),
    // on its own day; a day not over yet counts what is delivered so far
    on_time: due.filter((o) => o.done && o.done_day === o.day).length, paid: supPays(db, a.id, rg).total, debt: agentOverall(db, a.id), shops: shops.length, shops_debt: r2(shops.reduce((s, x) => s + x.balance, 0)),
    started_at: startsOf(db, today).get(a.id) ?? null, load_waiting: waitingLoads(db).has(a.id), tasks: listTasks(db, { agentId: a.id, state: 'open' }).length };
}
export function supRoute(db, agentId, day) {
  const a = card(db, agentId); const d = isDay(day) ? day : localDay(); const cfg = supCfg(db);
  const marks = new Map(db.prepare('SELECT * FROM visit_marks WHERE agent_id = ? AND day = ?').all(a.id, d).map((m) => [`${m.customer_id}:${m.kind}`, m]));
  const visits = db.prepare("SELECT * FROM sales_visits WHERE agent_id = ? AND day = ? AND status <> 'cancelled'").all(a.id, d);
  const rows = dueOrders(db, d, d).filter((o) => o.agent_id === a.id).map((o) => {
    const v = visits.find((x) => x.order_id === o.id); const s = marks.get(`${o.customer_id}:start`);
    return { order_id: o.id, customer_id: o.customer_id, shop: o.shop, state: v ? v.status : s ? 'here' : o.done ? 'done' : 'open', order_state: o.done ? 'done' : o.status === 'loaded' ? 'car' : o.confirmed ? 'toload' : 'wait',
      start_at: s?.at ?? null, done_at: v?.status === 'done' ? v.at : null, sale: v?.status === 'done' ? v.sale_sum : null, skip_reason: v?.skip_reason ?? null, far: cfg.far_on && s?.dist > cfg.far_m ? s.dist : null };
  });
  const key = (r) => r.start_at ?? r.done_at ?? '9';
  return { day: d, agent: a, rows: rows.sort((x, y) => key(x).localeCompare(key(y)) || x.shop.localeCompare(y.shop)) };
}
// Counts only: loaded at the warehouse, sold to the shops, taken back from them, given back to the
// warehouse (clean and expired apart). A write-off is none of these.
export function supGoods(db, agentId, f) {
  const a = card(db, agentId); const rg = range(f); const m = new Map();
  const at = (id, name, unit) => { if (!m.has(id)) m.set(id, { id, product: name, unit, load: 0, sold: 0, back: 0, gave_new: 0, gave_exp: 0 }); return m.get(id); };
  for (const l of agentTradeLines(db, { ...rg, agentId: a.id })) {
    if (l.source !== 'load' && l.source !== 'evening') continue;
    // a cancelled shop return takes the goods out of the warehouse again: less given back, not more loaded
    const k = l.source === 'load' ? 'load' : l.expired ? 'gave_exp' : 'gave_new'; const undo = l.source === 'evening' && l.dir === 'sale';
    const r = at(l.product_id, l.product, l.unit); r[k] = r3(r[k] + (undo ? -l.qty : l.qty));
  }
  for (const g of db.prepare(`SELECT x.pid, p.name, p.unit, SUM(x.q) q, SUM(x.b) b FROM (
      SELECT l.product_id pid, l.qty q, 0 b FROM sales_visits v JOIN doc_lines l ON l.doc_id = v.sale_doc WHERE v.status = 'done' AND v.agent_id = @id AND v.day BETWEEN @from AND @to
      UNION ALL SELECT l.product_id, 0, l.qty FROM sales_visits v JOIN doc_lines l ON l.doc_id = v.return_doc WHERE v.status = 'done' AND v.agent_id = @id AND v.day BETWEEN @from AND @to
      UNION ALL SELECT l.product_id, IIF(d.type = 'sale', l.qty, 0), IIF(d.type = 'return', l.qty, 0) FROM docs d JOIN doc_lines l ON l.doc_id = d.id
        WHERE d.source = 'direct' AND d.status = 'posted' AND d.type IN ('sale', 'return') AND json_extract(d.meta, '$.agentId') = @id AND json_extract(d.meta, '$.day') BETWEEN @from AND @to
    ) x JOIN products p ON p.id = x.pid GROUP BY x.pid`).all({ id: a.id, ...rg })) { const r = at(g.pid, g.name, g.unit); r.sold = r3(g.q); r.back = r3(g.b); }
  return { ...rg, agent: a, rows: [...m.values()].map((r) => ({ ...r, gave: r3(r.gave_new + r.gave_exp) })).filter((r) => r.load || r.sold || r.back || r.gave).sort((x, y) => x.product.localeCompare(y.product)) };
}
export function supStatement(db, agentId, f, sums) {
  const a = card(db, agentId); const rg = range(f); const st = agentStatement(db, a.id, rg);
  const rows = st.rows.map((r) => ({ id: r.id, at: r.at, label: r.kind_label, doc: r.doc, note: r.note, lines: r.lines.map((l) => (sums ? l : { product: l.product, unit: l.unit, qty: l.qty })), ...(sums ? { amount: r.amount, balance: r.balance } : {}) }));
  return { ...rg, agent: a, sums, rows: sums ? rows : rows.filter((r) => r.lines.length).map(({ note: _n, ...r }) => r), ...(sums ? { before: st.before, after: st.after } : {}) };
}
// the agent's (or a shop's) sales, returns, payments and orders
export function supActions(db, f) {
  const rg = range(f);
  const rows = actionHistory(db, { agentId: Number(f.agentId) || null, customerId: Number(f.shopId) || null, ...rg, limit: 300 }, { id: 0, name: '', manager: true });
  return { ...rg, rows: rows.map(({ block: _b, source: _s, ...r }) => ({ ...r, ...(r.kind === 'order' ? { sum: supOrder(db, r.id).sum } : {}), docs: r.docs?.map(({ block: _x, source: _y, ...d }) => d) })) };
}

// "Harakatlar tarixi": the agent's day minute by minute — everything but the trade itself.
// Every row opens: info = [label, value], lines = goods.
export function supTimeline(db, agentId, day) {
  const a = card(db, agentId); const d = isDay(day) ? day : localDay(); const cfg = supCfg(db); const out = [];
  const put = (key, at, icon, title, text, x = {}) => { const t = iso(at); if (t && localDay(Date.parse(t)) === d) out.push({ key, at: t, icon, title, text: text || null, tone: null, info: [], goods: null, shop_id: null, shop: null, ...x }); };
  // the goods of a row, opened as a table of their own: a load by Band / Yangi / Jami, a return by Yangi / Muddati o'tgan
  const named = (x) => x.product ?? x.name ?? db.prepare('SELECT name FROM products WHERE id = ?').get(x.product_id ?? x.productId)?.name ?? '';
  const count = (l) => r3((l ?? []).reduce((s, x) => s + x.qty, 0));
  const goods = (l) => (l?.length ? { n: l.length, qty: count(l), head: ['Mahsulot', 'Soni'], rows: l.map((x) => [named(x), x.qty]) } : null);
  const loaded = (l) => (l?.length ? { n: l.length, qty: count(l), head: ['Mahsulot', 'Band', 'Yangi', 'Jami'], rows: l.map((x) => [named(x), x.order_qty ?? x.orderQty ?? 0, x.reserve_qty ?? x.reserveQty ?? 0, x.qty]) } : null);
  const given = (l) => {
    const m = new Map(); for (const x of l ?? []) { const r = m.get(named(x)) ?? [named(x), 0, 0, 0]; r[x.kind === 'expired' ? 2 : 1] += x.qty; r[3] += x.qty; m.set(r[0], r); }
    return m.size ? { n: m.size, qty: count(l), head: ['Mahsulot', 'Yangi', "Muddati o'tgan", 'Jami'], rows: [...m.values()].map((r) => r.map((v) => (typeof v === 'number' ? r3(v) : v))) } : null;
  };
  const st = { sent: 'Kutilmoqda', accepted: 'Qabul qilindi', rejected: 'Rad etildi', cancelled: 'Bekor qilindi' };
  const tone = (s) => (s === 'accepted' ? 'ok' : s === 'rejected' || s === 'cancelled' ? 'err' : 'warn');
  const near = (t) => Math.abs(Date.parse(iso(t)) - Date.parse(`${d}T00:00:00Z`)) < 5 * 864e5;
  for (const l of listLoads(db, { agentId: a.id }).filter((x) => near(x.created_at))) {
    const more = { goods: loaded(l.lines), info: [['Yuborgan omborchi', whoOf(db, null, l.created_by).name], ['Yuborilgan vaqti', iso(l.created_at)], ...(l.status === 'accepted' ? [['Qabul qilingan vaqti', iso(l.accepted_at)]] : []), ['Summasi', som(l.sum1)], ...(l.crates ? [['Savat', `${l.crates} ta`]] : [])] };
    if (l.status === 'accepted') put(`load-${l.id}`, l.accepted_at, 'truck-delivery', 'Yuklama qabul qilindi', `№${l.number}, ${som(l.sum1)}`, { tone: 'ok', ...more });
    if (l.status === 'sent') put(`load-${l.id}`, l.created_at, 'truck-delivery', 'Yuklama yuborildi, agent hali qabul qilmagan', `№${l.number}, ${som(l.sum1)}`, { tone: 'warn', ...more });
    if (l.status === 'rejected') put(`load-${l.id}`, l.created_at, 'truck-delivery', 'Yuklama rad etildi', `№${l.number}${l.reject_reason ? `: ${l.reject_reason}` : ''}`, { tone: 'err', ...more });
  }
  const starts = new Map();
  for (const m of db.prepare("SELECT m.*, c.name AS shop FROM visit_marks m JOIN customers c ON c.id = m.customer_id WHERE m.agent_id = ? AND m.day = ? AND m.kind = 'start'").all(a.id, d)) {
    const far = cfg.far_on && m.dist > cfg.far_m;
    starts.set(m.customer_id, { ...m, far: far ? `do'kondan ${m.dist} m uzoqda boshlangan` : null, info: cfg.far_on && m.dist != null ? [["Do'kongacha masofa", `${m.dist} m`]] : [] });
  }
  // one visit is one row, "Tashrif": from "Keldim" to "Yakunlash" (a cancelled one leaves the mark to the next)
  const ended = new Set();
  for (const v of db.prepare('SELECT v.*, c.name AS shop FROM sales_visits v JOIN customers c ON c.id = v.customer_id WHERE v.agent_id = ? AND (v.day = ? OR date(v.cancelled_at, \'+5 hours\') = ?)').all(a.id, d, d)) {
    const mark = v.day === d ? starts.get(v.customer_id) : null; const s = mark?.at; const min = s ? Math.max(0, Math.round((Date.parse(v.at) - Date.parse(s)) / 6e4)) : null; const shop = { shop_id: v.customer_id, shop: v.shop };
    if (mark && v.status !== 'cancelled') ended.add(v.customer_id);
    const info = [...(s ? [['Boshlandi', s]] : []), ['Yakunlandi', iso(v.at)], ...(min != null ? [["Do'konda bo'ldi", `${min} daqiqa`]] : []), ...(mark?.info ?? []), ['Sotuv', som(v.sale_sum)], ['Qaytarish', som(v.returns_sum)], ["To'lov", som(v.paid_cash + v.paid_card + v.paid_bank)]];
    if (v.status === 'skipped' || (v.status === 'cancelled' && v.skip_reason)) put(`skip-${v.id}`, v.at, 'x', `${v.shop}: borilmadi`, v.skip_reason, { tone: 'err', ...shop, info: [...(s ? [['Boshlandi', s]] : []), ['Sababi', v.skip_reason ?? '']] });
    else put(`visit-${v.id}`, s && min > 0 ? s : v.at, 'check', 'Tashrif', [v.shop, min != null && `${min} daqiqa`, mark?.far].filter(Boolean).join(', '), { tone: mark?.far ? 'err' : 'ok', ...shop, info });
    if (v.status === 'cancelled') put(`vcancel-${v.id}`, v.cancelled_at, 'x', `${v.shop}: tashrif bekor qilindi`, v.cancel_reason, { tone: 'err', ...shop, info: [['Sababi', v.cancel_reason ?? '']] });
  }
  for (const [id, m] of starts) if (!ended.has(id)) put(`visit-start-${id}`, m.at, 'map-pin', 'Tashrif', [m.shop, 'hali yakunlanmagan', m.far].filter(Boolean).join(', '), { tone: m.far ? 'err' : null, shop_id: id, shop: m.shop, info: [['Boshlandi', m.at], ...m.info] });
  for (const r of listReturns(db, { agentId: a.id }).filter((x) => near(x.created_at))) put(`back-${r.id}`, r.created_at, 'truck-return', 'Omborga qaytarish', `№${r.number}, ${st[r.status] ?? r.status}`,
    { tone: tone(r.status), goods: given(r.lines), info: [['Holati', st[r.status] ?? r.status], ...(r.decided_at ? [['Ombor javobi', iso(r.decided_at)]] : []), ...(r.crates ? [['Savat', `${r.crates} ta`]] : []), ...(r.reject_reason ? [['Sababi', r.reject_reason]] : [])] });
  for (const h of listHandovers(db, { agentId: a.id }).filter((x) => near(x.created_at))) put(`cash-${h.id}`, h.created_at, 'cash', "Kompaniyaga to'lov", `${som(h.amount)}, ${st[h.status] ?? h.status}`,
    { tone: tone(h.status), info: [['Summasi', som(h.amount)], ['Holati', st[h.status] ?? h.status], ...(h.decided_at ? [['Kassa javobi', iso(h.decided_at)]] : []), ...(h.reject_reason ? [['Sababi', h.reject_reason]] : [])] });
  for (const e of listExpenses(db, { agentId: a.id, from: d, to: d })) put(`exp-${e.id}`, e.created_at, 'gas-station', `Xarajat: ${e.type}`, `${som(e.amount)}, ${st[e.status] ?? e.status}`, { tone: tone(e.status), info: [['Summasi', som(e.amount)], ['Holati', st[e.status] ?? e.status], ...(e.note ? [['Izoh', e.note]] : [])] });
  for (const w of listWriteoffs(db, { agentId: a.id, from: d, to: d })) put(`wo-${w.id}`, w.at, 'trash', w.status === 'cancelled' ? 'Hisobdan chiqarish (bekor qilingan)' : 'Hisobdan chiqarish', w.reason, { tone: 'warn', goods: goods(w.lines), info: [['Sababi', w.reason], ...(w.crates ? [['Savat', `${w.crates} ta`]] : []), ...(w.note ? [['Izoh', w.note]] : [])] });
  for (const x of listStops(db, { agentId: a.id })) put(`stop-${x.id}`, x.created_at, 'ban', `${x.shop}: ishni to'xtatish so'raldi`, x.reason, { tone: 'warn', shop_id: x.customer_id, info: [['Sababi', x.reason]] });
  for (const x of listInvRequests(db, { agentId: a.id })) put(`inv-${x.id}`, x.created_at, 'box', `${x.shop}: inventar ${x.kind === 'put' ? "qo'yish" : 'olish'} so'raldi`, x.type, { shop_id: x.customer_id });
  for (const l of listShopLog(db, { userId: a.id, from: d, to: d, limit: 200 }).rows) put(`log-${l.id}`, l.at, l.action === 'create' ? 'plus' : 'pencil', l.action === 'create' ? `${l.shop}: yangi do'kon ochildi` : `${l.shop}: ma'lumoti o'zgartirildi`,
    l.changes.map((c) => c.label).join(', '), { shop_id: l.customer_id, info: l.changes.map((c) => [c.label, l.action === 'create' ? c.new ?? '' : `${c.old ?? "yo'q"} → ${c.new ?? "yo'q"}`]) });
  for (const t of listTasks(db, { agentId: a.id, state: 'done' })) put(`task-${t.id}`, t.done_at, 'checklist', 'Vazifa bajarildi', t.text, { tone: 'ok', shop_id: t.customer_id, info: [['Vazifa', t.text], ...(t.note ? [['Agent izohi', t.note]] : [])] });
  out.sort((x, y) => x.at.localeCompare(y.at));
  // visits still to be made, under the line of the day
  const left = d <= localDay() ? openVisits(db, { agentId: a.id, day: d }).filter((o) => o.delivery_date === d).map((o) => ({ order_id: o.id, customer_id: o.customer_id, shop: o.shop })) : [];
  return { day: d, agent: a, rows: out, left };
}

// ---------------------------------------------------------------- the report: every agent or one, never the profit
const noProfit = (x) => (Array.isArray(x) ? x.map(noProfit) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'profit').map(([k, v]) => [k, noProfit(v)])) : x);
export function supDash(db, f = {}) {
  const id = Number(f.agentId) || null; if (id) card(db, id);
  const x = noProfit(agentDash(db, id, f));
  return { ...x, expected: expectedVisits(db, x.from, x.to, id, f), reasons: cancelReasons(db, x.from, x.to, id, f) };
}
const orderScope = (db, from, to, agentId, f, more = '') => ({
  sql: `o.delivery_date BETWEEN @from AND @to AND (@agent IS NULL OR o.agent_id = @agent) AND (@shop IS NULL OR o.customer_id = @shop) AND (@product IS NULL OR EXISTS (SELECT 1 FROM sales_order_lines l WHERE l.order_id = o.id AND l.product_id = @product))${more}`,
  args: { from, to, agent: agentId, shop: Number(f.shopId) || null, product: Number(f.productId) || null } });
// "Kutilgan tashriflar": the orders confirmed and in a load the agent accepted, their day come — how many of these visits took place
function expectedVisits(db, from, to, agentId, f) {
  const today = localDay(); const q = orderScope(db, from, to < today ? to : today, agentId, f);
  const r = db.prepare(`SELECT COUNT(*) n, SUM(o.status IN ('delivered', 'partial')) done FROM sales_orders o JOIN sales_loads d ON d.id = o.load_id AND d.status = 'accepted' WHERE ${q.sql}`).get(q.args);
  return { total: r.n, done: r.done ?? 0 };
}
// why the period's cancelled orders were cancelled, the commonest first
function cancelReasons(db, from, to, agentId, f) {
  const q = orderScope(db, from, to, agentId, f, " AND o.status = 'cancelled'"); const m = new Map();
  for (const r of db.prepare(`SELECT o.cancel_reason, (SELECT v.skip_reason FROM sales_visits v WHERE v.order_id = o.id AND v.status = 'skipped' ORDER BY v.id DESC LIMIT 1) AS skip_reason FROM sales_orders o WHERE ${q.sql}`).all(q.args)) {
    const text = String(r.skip_reason || r.cancel_reason || '').trim().replace(/^Borilmadi:\s*/i, '') || 'Sababi yozilmagan'; const k = text.toLowerCase();
    const g = m.get(k) ?? { reason: text, n: 0 }; g.n += 1; m.set(k, g);
  }
  return [...m.values()].sort((a, b) => b.n - a.n || a.reason.localeCompare(b.reason));
}

// ---------------------------------------------------------------- what the supervisor may change: a shop's data
export function supSaveShop(db, me, id, b) {
  const cur = id ? db.prepare('SELECT id, active FROM customers WHERE id = ?').get(id) : null;
  if (id && !cur?.active) fail("Do'kon topilmadi");
  const uuid = !id && b?.uuid ? String(b.uuid).slice(0, 80) : null;
  const same = uuid ? db.prepare('SELECT id FROM customers WHERE app_uuid = ?').get(uuid) : null;
  if (same) return same.id;
  if (id && b?.agentId !== undefined) fail("Do'konning agentini faqat admin almashtiradi");
  const f = supFields(db, b ?? {});
  if (!id) { if (!f.name) fail("Do'kon nomini yozing"); if (!Number(b?.agentId)) fail("Agentni tanlang: agentsiz do'kon ochilmaydi"); f.agentId = Number(b.agentId); }
  if (id && !Object.keys(f).length) fail("O'zgarish yo'q");
  checkDup(db, id, { ...f, dupOk: b?.dupOk });
  return db.transaction(() => {
    const sid = saveShop(db, id, f, null, { id: me.id, role: 'supervisor' });
    if (uuid) db.prepare('UPDATE customers SET app_uuid = ? WHERE id = ?').run(uuid, sid);
    // Inventar chosen for a new shop: a request, the leader decides
    if (!id && b?.invTypeId) agentInvRequest(db, me.id, { shopId: sid, kind: 'put', typeId: b.invTypeId }, { any: true });
    return sid;
  })();
}
export function supPrices(db, id) { const l = hideRange(shopPriceList(db, Number(id))); return { shop: l.shop, products: l.products.map(({ price1: _p, updated_by: _u, ...p }) => p) }; }
// An order for a shop (its right is off at the start): a new one only, from tomorrow on; it waits
// for the company's confirmation as every other.
export function supSaveOrder(db, me, actor, b) {
  if (!isDay(b?.deliveryDate) || b.deliveryDate <= localDay()) fail('Yetkazish kuni ertadan boshlab tanlanadi');
  if (isLocked(db, b.deliveryDate)) fail("Bu kunga buyurtma berish muddati o'tgan");
  const old = b.uuid ? db.prepare('SELECT id, created_by_id FROM sales_orders WHERE uuid = ?').get(String(b.uuid)) : null;
  if (old) { if (old.created_by_id !== me.id) fail("Bu buyurtmani o'zgartirib bo'lmaydi"); return supOrder(db, old.id); }
  if (db.prepare("SELECT 1 FROM sales_orders WHERE customer_id = ? AND delivery_date = ? AND status <> 'cancelled'").get(Number(b.customerId), b.deliveryDate)) fail("Bu do'konning shu kunga buyurtmasi bor");
  const o = saveOrder(db, { uuid: b.uuid, customerId: b.customerId, deliveryDate: b.deliveryDate, note: b.note, lines: b.lines }, { id: me.id, name: actor, manager: true });
  return supOrder(db, o.id);
}

// ---------------------------------------------------------------- the panel
export function supStats(db, supervisors, f) {
  const rg = range(f);
  return { ...rg, rows: supervisors.map((s) => {
    const log = listShopLog(db, { ...rg, userId: s.id, role: 'supervisor', limit: 500 }).rows; const uniq = (k) => new Set(log.filter((l) => l.action === k).map((l) => l.customer_id)).size;
    const tasks = db.prepare("SELECT status, COUNT(*) n FROM sup_tasks WHERE created_by_id = ? AND date(created_at, '+5 hours') BETWEEN ? AND ? GROUP BY status").all(s.id, rg.from, rg.to);
    const n = (k) => tasks.find((t) => t.status === k)?.n ?? 0;
    return { ...s, created: uniq('create'), edited: uniq('edit'), tasks: n('open') + n('done'), tasks_done: n('done'), last_at: db.prepare('SELECT MAX(at) a FROM shop_log WHERE user_id = ?').get(s.id).a };
  }) };
}
// "Yangi do'konlar": every shop opened in the period, who opened it and how it trades since
export function newShops(db, f = {}) {
  const today = localDay(); const to = isDay(f.to) ? f.to : today; const from = isDay(f.from) ? f.from : new Date(Date.parse(today) - 29 * 864e5).toISOString().slice(0, 10);
  if (from > to) fail("Sana noto'g'ri");
  const add = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
  const opener = new Map(db.prepare("SELECT customer_id id, user_id, who, role FROM shop_log WHERE action = 'create' ORDER BY id DESC").all().map((r) => [r.id, r]));
  const shops = listShops(db, { all: true, agentId: Number(f.agentId) || null }).filter((s) => { const d = dayOf(s.created_at); return d >= from && d <= to && !s.approval; });
  const moves = db.prepare(`SELECT day, SUM(sale) sale, SUM(ret) ret, SUM(paid) paid, SUM(n) n FROM (
      SELECT day, sale_sum sale, returns_sum ret, paid_cash + paid_card + paid_bank paid, 1 n FROM sales_visits WHERE customer_id = @id AND status = 'done'
      UNION ALL SELECT json_extract(meta, '$.day'), CASE type WHEN 'sale' THEN json_extract(meta, '$.sum') ELSE 0 END, CASE type WHEN 'return' THEN json_extract(meta, '$.sum') ELSE 0 END, CASE type WHEN 'payment' THEN json_extract(meta, '$.sum') ELSE 0 END, 0
        FROM docs WHERE customer_id = @id AND source = 'direct' AND status = 'posted') GROUP BY day ORDER BY day`);
  const rows = shops.map((s) => {
    const opened = dayOf(s.created_at); const l = moves.all({ id: s.id }); const o = opener.get(s.id); const age = daysBetween(opened, today);
    const sum = (k, a, z) => r2(l.filter((x) => x.day >= a && x.day <= z).reduce((t, x) => t + (x[k] ?? 0), 0));
    const sale = sum('sale', '0', '9'); const ret = sum('ret', '0', '9'); const last = l.filter((x) => x.sale > 0).pop()?.day ?? null; const idle = last ? daysBetween(last, today) : null;
    // the first two weeks against the last two (told only when they do not overlap)
    const first14 = sum('sale', opened, add(opened, 13)); const last14 = sum('sale', add(today, -13), today); const cmp = age >= 27;
    return { id: s.id, shop: s.name, region: s.region, agent_id: s.agent_id, agent: s.agent_name, opened, age, by: o?.who ?? null, by_id: o?.user_id ?? null, by_role: o?.role ?? null, visits: l.reduce((a, x) => a + x.n, 0),
      sale, ret, ret_pct: sale > 0 ? Math.round((ret / sale) * 1000) / 10 : null, paid: sum('paid', '0', '9'), balance: s.balance, first14, last14, change: cmp && first14 > 0 ? Math.round(((last14 - first14) / first14) * 100) : null, last_sale: last, idle,
      state: !s.active || s.stopped_at ? 'stopped' : !last ? 'none' : idle <= 7 ? 'live' : idle <= 14 ? 'slow' : 'quiet' };
  }).sort((a, b) => b.opened.localeCompare(a.opened) || a.shop.localeCompare(b.shop));
  const by = new Map();
  for (const r of rows) { const k = `${r.by_role ?? ''}:${r.by_id ?? ''}`; const g = by.get(k) ?? { name: r.by ?? "Noma'lum (jurnal boshlanguncha)", role: r.by_role, shops: 0, live: 0, none: 0, sale: 0 }; g.shops += 1; if (r.state === 'live') g.live += 1; if (r.state === 'none') g.none += 1; g.sale = r2(g.sale + r.sale); by.set(k, g); }
  return { from, to, rows, by: [...by.values()].sort((a, b) => b.shops - a.shops), total: { shops: rows.length, live: rows.filter((r) => r.state === 'live').length, none: rows.filter((r) => r.state === 'none').length, sale: r2(rows.reduce((a, r) => a + r.sale, 0)) } };
}
