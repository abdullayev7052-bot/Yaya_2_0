// The agent app's report (2026-12-19): the agent's own trade of a period by day, shop and product
// (and which shop sells which product), each with the same figures of an earlier period, and
// today / this week / this month against yesterday / last week / last month (the same number of
// days). Filters: one shop, one product. Only the agent's figures: nothing of the company's cost.
import { priceFor } from './prices.js';
import { StockError } from './stock.js';

const fail = (msg) => { throw new StockError(msg); };
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '') && !Number.isNaN(Date.parse(v));
const localDay = (ms = Date.now()) => new Date(ms + 5 * 3600e3).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const span = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

// this day / week (from Monday) / month so far, and the same days of the one before
export function growthRanges(today) {
  const mon = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const first = `${today.slice(0, 7)}-01`; const lastEnd = addDays(first, -1); const lastFirst = `${lastEnd.slice(0, 7)}-01`;
  const same = addDays(lastFirst, span(first, today));
  return [
    { key: 'day', from: today, to: today, prevFrom: addDays(today, -1), prevTo: addDays(today, -1) },
    { key: 'week', from: mon, to: today, prevFrom: addDays(mon, -7), prevTo: addDays(today, -7) },
    { key: 'month', from: first, to: today, prevFrom: lastFirst, prevTo: same > lastEnd ? lastEnd : same },
  ];
}

const zero = () => ({ sale: 0, returns: 0, qty: 0, profit: 0, orders: 0 });
const put = (o, r) => { o.sale = r2(o.sale + r.sale); o.returns = r2(o.returns + r.ret); o.qty = r3(o.qty + r.sq - r.rq); o.profit = r2(o.profit + r.profit); o.orders = r2(o.orders + (r.ord ?? 0)); return o; };

// agentId null: all the agents together, with each one's figures in `agents` (the supervisor)
export function agentDash(db, agentId, f = {}) {
  const agent = Number(agentId) || null;
  const today = localDay();
  const from = isDay(f.from) ? f.from : today; const to = isDay(f.to) ? f.to : today;
  if (from > to || span(from, to) > 370) fail("Sana noto'g'ri");
  const prevFrom = isDay(f.prevFrom) ? f.prevFrom : addDays(from, -span(from, to) - 1); const prevTo = isDay(f.prevTo) ? f.prevTo : addDays(from, -1);
  if (prevFrom > prevTo || span(prevFrom, from) > 800) fail("Sana noto'g'ri");
  const shop = Number(f.shopId) || null; const product = Number(f.productId) || null;
  const grow = growthRanges(today);
  // a period shorter than a week is drawn inside its last seven days
  const chartFrom = [from, addDays(to, -6)].sort()[0];
  const a = [prevFrom, chartFrom, ...grow.map((g) => g.prevFrom)].sort()[0]; const z = [to, today].sort()[1];
  const rows = db.prepare(`WITH d(id, k, day, shop, agent) AS (
      SELECT sale_doc, 1, day, customer_id, agent_id FROM sales_visits WHERE (@agent IS NULL OR agent_id = @agent) AND status = 'done' AND day BETWEEN @a AND @z AND sale_doc IS NOT NULL
      UNION ALL SELECT return_doc, -1, day, customer_id, agent_id FROM sales_visits WHERE (@agent IS NULL OR agent_id = @agent) AND status = 'done' AND day BETWEEN @a AND @z AND return_doc IS NOT NULL
      UNION ALL SELECT id, CASE type WHEN 'sale' THEN 1 ELSE -1 END, json_extract(meta, '$.day'), customer_id, json_extract(meta, '$.agentId') FROM docs WHERE source = 'direct' AND status = 'posted'
        AND type IN ('sale', 'return') AND (@agent IS NULL OR json_extract(meta, '$.agentId') = @agent) AND json_extract(meta, '$.day') BETWEEN @a AND @z)
    SELECT d.day, d.shop, d.agent, l.product_id AS pid, SUM(CASE WHEN d.k = 1 THEN l.qty ELSE 0 END) AS sq, SUM(CASE WHEN d.k = -1 THEN l.qty ELSE 0 END) AS rq,
      SUM(CASE WHEN d.k = 1 THEN ROUND(l.qty * COALESCE(l.price, 0), 2) ELSE 0 END) AS sale, SUM(CASE WHEN d.k = -1 THEN ROUND(l.qty * COALESCE(l.price, 0), 2) ELSE 0 END) AS ret,
      SUM(d.k * (ROUND(l.qty * COALESCE(l.price, 0), 2) - ROUND(l.qty * COALESCE(l.price1, 0), 2))) AS profit
    FROM d JOIN doc_lines l ON l.doc_id = d.id WHERE (@shop IS NULL OR d.shop = @shop) AND (@product IS NULL OR l.product_id = @product) GROUP BY d.day, d.shop, d.agent, l.product_id`)
    .all({ agent, a, z, shop, product });
  // konstruktor 7.10: the orders written (not cancelled) by their delivery day, at the shop's price —
  // one more figure the chart, the growth and the rankings can follow
  const ordPrice = new Map(); const ordAt = (s, p) => { const k = `${s}:${p}`; if (!ordPrice.has(k)) ordPrice.set(k, priceFor(db, p, { customerId: s })?.price ?? 0); return ordPrice.get(k); };
  for (const o of db.prepare(`SELECT o.delivery_date AS day, o.customer_id AS shop, o.agent_id AS agent, l.product_id AS pid, SUM(l.qty) AS q FROM sales_orders o JOIN sales_order_lines l ON l.order_id = o.id
      WHERE (@agent IS NULL OR o.agent_id = @agent) AND o.status <> 'cancelled' AND o.delivery_date BETWEEN @a AND @z AND (@shop IS NULL OR o.customer_id = @shop) AND (@product IS NULL OR l.product_id = @product)
      GROUP BY o.delivery_date, o.customer_id, o.agent_id, l.product_id`).all({ agent, a, z, shop, product })) {
    rows.push({ day: o.day, shop: o.shop, agent: o.agent, pid: o.pid, sq: 0, rq: 0, sale: 0, ret: 0, profit: 0, ord: r2(o.q * ordAt(o.shop, o.pid)) });
  }
  const visitsOf = (x, y) => db.prepare("SELECT COUNT(*) n FROM sales_visits WHERE (? IS NULL OR agent_id = ?) AND status = 'done' AND day BETWEEN ? AND ? AND (? IS NULL OR customer_id = ?)").get(agent, agent, x, y, shop, shop).n;
  const sumOf = (x, y) => rows.reduce((o, r) => (r.day >= x && r.day <= y ? put(o, r) : o), zero());

  const days = new Map(); for (let d = chartFrom; d <= to; d = addDays(d, 1)) days.set(d, zero());
  const shops = new Map(); const products = new Map(); const cells = new Map(); const agents = new Map();
  const at = (map, id) => { if (!map.has(id)) map.set(id, { id, ...zero(), prev: zero() }); return map.get(id); };
  for (const r of rows) {
    if (days.has(r.day)) put(days.get(r.day), r);
    const now = r.day >= from && r.day <= to; const was = r.day >= prevFrom && r.day <= prevTo;
    if (now) { put(at(shops, r.shop), r); put(at(products, r.pid), r); put(at(agents, r.agent), r); const k = `${r.shop}:${r.pid}`; if (!cells.has(k)) cells.set(k, { shop: r.shop, product: r.pid, ...zero() }); put(cells.get(k), r); }
    if (was) { put(at(shops, r.shop).prev, r); put(at(products, r.pid).prev, r); put(at(agents, r.agent).prev, r); }
  }
  const shopName = db.prepare('SELECT name FROM customers WHERE id = ?'); const prod = db.prepare('SELECT name, unit, photo FROM products WHERE id = ?');
  // konstruktor 7.10–7.13: the orders of the period (by delivery day), how many were confirmed,
  // how many of the confirmed ones were cancelled afterwards, and the write-offs
  const priceMemo = new Map();
  const priceOf = (shop, pid) => { const k = `${shop}:${pid}`; if (!priceMemo.has(k)) priceMemo.set(k, priceFor(db, pid, { customerId: shop })?.price ?? 0); return priceMemo.get(k); };
  const ordersOf = (a, z) => {
    const w = ['(@agent IS NULL OR o.agent_id = @agent)', 'o.delivery_date BETWEEN @a AND @z']; const p = { agent, a, z };
    if (f.shopId) { w.push('o.customer_id = @shop'); p.shop = Number(f.shopId); }
    const lines = db.prepare(`SELECT product_id, qty FROM sales_order_lines WHERE order_id = ?${f.productId ? ' AND product_id = ?' : ''}`);
    const rows = db.prepare(`SELECT o.id, o.customer_id, o.status, COALESCE(o.confirmed_at, o.was_confirmed) AS confirmed_at FROM sales_orders o WHERE ${w.join(' AND ')}`).all(p)
      .map((o) => ({ ...o, sum: (f.productId ? lines.all(o.id, Number(f.productId)) : lines.all(o.id)).reduce((s, l) => s + l.qty * priceOf(o.customer_id, l.product_id), 0) }));
    const live = rows.filter((o) => o.status !== 'cancelled'); const conf = rows.filter((o) => o.confirmed_at);
    return { sum: Math.round(live.reduce((s, o) => s + o.sum, 0) * 100) / 100, count: live.length, total: rows.length, confirmed: conf.length, cancelled_after: conf.filter((o) => o.status === 'cancelled').length,
      cancelled: rows.length - live.length, sold: rows.filter((o) => ['delivered', 'partial'].includes(o.status)).length, unconfirmed: live.filter((o) => !o.confirmed_at).length };
  };
  const woOf = (a, z) => (f.shopId || f.productId ? null : Math.round((db.prepare("SELECT COALESCE(SUM(goods_sum + crate_sum), 0) s FROM agent_writeoffs WHERE (? IS NULL OR agent_id = ?) AND status = 'done' AND day BETWEEN ? AND ?").get(agent, agent, a, z)?.s ?? 0) * 100) / 100);
  return {
    orders: ordersOf(from, to), orders_prev: ordersOf(prevFrom, prevTo), writeoffs: woOf(from, to), writeoffs_prev: woOf(prevFrom, prevTo),
    today, from, to, prevFrom, prevTo, total: { ...sumOf(from, to), visits: visitsOf(from, to) }, prev: { ...sumOf(prevFrom, prevTo), visits: visitsOf(prevFrom, prevTo) },
    growth: grow.map((g) => ({ ...g, now: sumOf(g.from, g.to), prev: sumOf(g.prevFrom, g.prevTo) })),
    days: [...days].map(([day, o]) => ({ day, ...o })),
    shops: [...shops.values()].map((s) => ({ ...s, name: shopName.get(s.id)?.name ?? `#${s.id}` })).sort((x, y) => y.sale - x.sale),
    products: [...products.values()].map((p) => ({ ...p, ...prod.get(p.id) })).sort((x, y) => y.sale - x.sale),
    cells: [...cells.values()],
    ...(agent ? {} : { agents: [...agents.values()].map((x) => ({ ...x, name: db.prepare('SELECT COALESCE(name, login) n FROM users WHERE id = ?').get(x.id)?.n ?? 'Agentsiz' })).sort((x, y) => y.sale - x.sale) }),
  };
}
