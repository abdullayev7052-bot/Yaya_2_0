// Sales reports (stage 11.6), all from the documents of visits:
// - order ↔ sale: what each shop ordered, what it got, the difference (and the
//   system's suggestion, once the suggestion rule exists);
// - sales by agent / vehicle / shop / product: sold, returned, paid, net, and the agent's own
//   cost (1-narx) and profit (2-narx − 1-narx); the company's result is agentTrade (agentacc.js);
// - shops' debts: per agent, the total and each shop (no debt "by vehicle");
// - a shop's statement (akt-sverka); returns by shop and product; shop analytics.
import { debtLimit, supCfg } from './suptasks.js';

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
const localDay = (ms = Date.now()) => new Date(ms + 5 * 3600e3).toISOString().slice(0, 10);
const range = (f) => ({ from: isDay(f.from) ? f.from : localDay(Date.now() - 6 * 864e5), to: isDay(f.to) ? f.to : localDay() });
const name = (db, id) => (id ? db.prepare('SELECT COALESCE(name, login) n FROM users WHERE id = ?').get(id)?.n ?? `#${id}` : null);

// The done visits of a period with their sale and return lines.
function visitLines(db, { from, to, agentId, customerId }) {
  const where = ["v.status = 'done'", 'v.day BETWEEN ? AND ?']; const args = [from, to];
  if (agentId) { where.push('v.agent_id = ?'); args.push(Number(agentId)); }
  if (customerId) { where.push('v.customer_id = ?'); args.push(Number(customerId)); }
  const visits = db.prepare(`SELECT v.*, c.name AS shop, c.region, ve.name AS vehicle FROM sales_visits v JOIN customers c ON c.id = v.customer_id
    LEFT JOIN vehicles ve ON ve.id = v.vehicle_id WHERE ${where.join(' AND ')} ORDER BY v.day, v.id`).all(...args);
  const lines = db.prepare(`SELECT l.product_id, p.name AS product, p.unit, l.qty, COALESCE(l.price, 0) AS price, COALESCE(l.price1, 0) AS unit_cost
    FROM doc_lines l JOIN products p ON p.id = l.product_id WHERE l.doc_id = ?`);
  // ordinary (out of the route) sales, returns and payments: the same rows, not counted as a visit
  const dw = ["d.source = 'direct'", "d.status = 'posted'", "json_extract(d.meta, '$.day') BETWEEN ? AND ?"]; const da = [from, to];
  if (agentId) { dw.push("json_extract(d.meta, '$.agentId') = ?"); da.push(Number(agentId)); }
  if (customerId) { dw.push('d.customer_id = ?'); da.push(Number(customerId)); }
  const direct = db.prepare(`SELECT d.id, d.type, d.customer_id, d.meta, c.name AS shop, c.region, ve.name AS vehicle FROM docs d JOIN customers c ON c.id = d.customer_id
    LEFT JOIN vehicles ve ON ve.id = json_extract(d.meta, '$.vehicleId') WHERE ${dw.join(' AND ')} ORDER BY d.id`).all(...da).map((d) => {
    const m = JSON.parse(d.meta);
    return { direct: true, day: m.day, customer_id: d.customer_id, shop: d.shop, region: d.region, agent_id: m.agentId, vehicle_id: m.vehicleId ?? null, vehicle: d.vehicle,
      paid_cash: m.cash ?? 0, paid_card: m.card ?? 0, paid_bank: m.bank ?? 0, sale: d.type === 'sale' ? lines.all(d.id) : [], ret: d.type === 'return' ? lines.all(d.id) : [] };
  });
  return [...visits.map((v) => ({ ...v, sale: v.sale_doc ? lines.all(v.sale_doc) : [], ret: v.return_doc ? lines.all(v.return_doc) : [] })), ...direct];
}

// ---------------------------------------------------------------- order ↔ sale
export function orderVsSale(db, f = {}) {
  const { from, to } = range(f);
  const where = ["o.status <> 'cancelled'", 'o.delivery_date BETWEEN ? AND ?']; const args = [from, to];
  if (f.agentId) { where.push('c.agent_id = ?'); args.push(Number(f.agentId)); }
  if (f.customerId) { where.push('o.customer_id = ?'); args.push(Number(f.customerId)); }
  const orders = db.prepare(`SELECT o.id, o.number, o.delivery_date, o.status, o.customer_id, c.name AS shop, c.agent_id FROM sales_orders o
    JOIN customers c ON c.id = o.customer_id WHERE ${where.join(' AND ')} ORDER BY o.delivery_date, c.name`).all(...args);
  const rows = [];
  for (const o of orders) {
    const visit = db.prepare("SELECT * FROM sales_visits WHERE customer_id = ? AND (order_id = ? OR day = ?) AND status <> 'cancelled' ORDER BY (order_id IS ?) DESC").get(o.customer_id, o.id, o.delivery_date, o.id);
    const sold = new Map();
    if (visit?.sale_doc) for (const l of db.prepare('SELECT product_id, SUM(qty) q FROM doc_lines WHERE doc_id = ? GROUP BY product_id').all(visit.sale_doc)) sold.set(l.product_id, r3(l.q));
    const ordered = db.prepare(`SELECT l.product_id, p.name AS product, p.unit, SUM(l.qty) q, MAX(l.suggested) s FROM sales_order_lines l JOIN products p ON p.id = l.product_id
      WHERE l.order_id = ? GROUP BY l.product_id`).all(o.id);
    const pids = new Set([...ordered.map((x) => x.product_id), ...sold.keys()]);
    for (const pid of pids) {
      const ol = ordered.find((x) => x.product_id === pid);
      const p = ol ?? db.prepare('SELECT name AS product, unit FROM products WHERE id = ?').get(pid);
      const oq = r3(ol?.q ?? 0); const sq = sold.get(pid) ?? 0;
      rows.push({ order_id: o.id, number: o.number, day: o.delivery_date, shop_id: o.customer_id, shop: o.shop, agent_id: o.agent_id, agent: name(db, o.agent_id),
        visit: visit ? visit.status : null, skip_reason: visit?.skip_reason ?? null, status: o.status,
        product_id: pid, product: p.product, unit: p.unit, ordered: oq, suggested: ol?.s ?? null, sold: sq, diff: r3(sq - oq) });
    }
  }
  const byAgent = new Map();
  for (const r of rows) {
    const a = byAgent.get(r.agent_id) ?? { agent_id: r.agent_id, agent: r.agent, ordered: 0, sold: 0, more: 0, less: 0 };
    a.ordered = r3(a.ordered + r.ordered); a.sold = r3(a.sold + r.sold);
    if (r.diff > 0.0005) a.more = r3(a.more + r.diff); else if (r.diff < -0.0005) a.less = r3(a.less - r.diff);
    byAgent.set(r.agent_id, a);
  }
  return { from, to, rows, agents: [...byAgent.values()].map((a) => ({ ...a, pct: a.ordered ? Math.round((a.sold / a.ordered) * 1000) / 10 : null })) };
}

// ---------------------------------------------------------------- sales
// group: agent | vehicle | shop | product | day
export function salesReport(db, f = {}) {
  const { from, to } = range(f);
  const group = ['agent', 'vehicle', 'shop', 'product', 'day'].includes(f.group) ? f.group : 'agent';
  const map = new Map();
  const row = (key, label) => {
    if (!map.has(key)) map.set(key, { key, label, visits: 0, sale_qty: 0, sale: 0, ret_qty: 0, ret: 0, paid: 0, cash: 0, card: 0, bank: 0, cogs: 0 });
    return map.get(key);
  };
  for (const v of visitLines(db, { from, to, agentId: f.agentId, customerId: f.customerId })) {
    const keyOf = { agent: [v.agent_id, name(db, v.agent_id)], vehicle: [v.vehicle_id, v.vehicle ?? '—'], shop: [v.customer_id, v.shop], day: [v.day, v.day] }[group];
    if (group === 'product') {
      for (const l of v.sale) { const r = row(l.product_id, l.product); r.sale_qty = r3(r.sale_qty + l.qty); r.sale = r2(r.sale + l.qty * l.price); r.cogs = r2(r.cogs + l.qty * l.unit_cost); }
      for (const l of v.ret) { const r = row(l.product_id, l.product); r.ret_qty = r3(r.ret_qty + l.qty); r.ret = r2(r.ret + l.qty * l.price); r.cogs = r2(r.cogs - l.qty * l.unit_cost); }
      continue;
    }
    const r = row(keyOf[0], keyOf[1]);
    if (!v.direct) r.visits += 1;
    for (const l of v.sale) { r.sale_qty = r3(r.sale_qty + l.qty); r.sale = r2(r.sale + l.qty * l.price); r.cogs = r2(r.cogs + l.qty * l.unit_cost); }
    for (const l of v.ret) { r.ret_qty = r3(r.ret_qty + l.qty); r.ret = r2(r.ret + l.qty * l.price); r.cogs = r2(r.cogs - l.qty * l.unit_cost); }
    r.cash = r2(r.cash + v.paid_cash); r.card = r2(r.card + v.paid_card); r.bank = r2(r.bank + v.paid_bank); r.paid = r2(r.cash + r.card + r.bank);
  }
  const rows = [...map.values()].map((r) => ({ ...r, net: r2(r.sale - r.ret), profit: r2(r.sale - r.ret - r.cogs) }))
    .sort((a, b) => (group === 'day' ? String(a.key).localeCompare(String(b.key)) : b.net - a.net));
  const t = rows.reduce((a, r) => { for (const k of ['visits', 'sale_qty', 'sale', 'ret_qty', 'ret', 'paid', 'cash', 'card', 'bank', 'cogs', 'net', 'profit']) a[k] = r2((a[k] ?? 0) + r[k]); return a; }, {});
  return { from, to, group, rows, total: t };
}

// ---------------------------------------------------------------- shops' debts
// Per agent: the total and each shop (a shop with no agent is listed apart).
export function shopDebts(db, f = {}) {
  const where = ['c.active = 1']; const args = [];
  if (f.agentId) { where.push('c.agent_id = ?'); args.push(Number(f.agentId)); }
  const shops = db.prepare(`SELECT c.id, c.name, c.region, c.agent_id, c.credit_limit, c.next_visit,
      ROUND(c.opening_balance + COALESCE((SELECT SUM(amount) FROM party_entries p WHERE p.party_type = 'customer' AND p.party_id = c.id), 0), 2) AS balance,
      (SELECT MAX(day) FROM sales_visits v WHERE v.customer_id = c.id AND v.status = 'done') AS last_visit,
      (SELECT MAX(at) FROM party_entries p WHERE p.party_type = 'customer' AND p.party_id = c.id AND p.kind = 'payment') AS last_payment
    FROM customers c WHERE ${where.join(' AND ')} ORDER BY c.name`).all(...args);
  const groups = new Map(); const cfg = supCfg(db);
  for (const s of shops) {
    const g = groups.get(s.agent_id ?? 0) ?? { agent_id: s.agent_id, agent: s.agent_id ? name(db, s.agent_id) : "Agent biriktirilmagan", shops: [], total: 0, debtors: 0, over_limit: 0 };
    const lim = debtLimit(s.credit_limit, cfg); const over = lim != null && s.balance > lim;
    g.shops.push({ ...s, over_limit: over });
    g.total = r2(g.total + s.balance);
    if (s.balance > 0.005) g.debtors += 1;
    if (over) g.over_limit += 1;
    groups.set(s.agent_id ?? 0, g);
  }
  const agents = [...groups.values()].map((g) => ({ ...g, shops: g.shops.sort((a, b) => b.balance - a.balance) })).sort((a, b) => b.total - a.total);
  return { agents, total: r2(agents.reduce((a, g) => a + g.total, 0)), debtors: agents.reduce((a, g) => a + g.debtors, 0) };
}

// ---------------------------------------------------------------- a shop's statement
const KIND = { sale: 'Sotuv', return: "Qaytarish (muddati o'tgan)", payment: "To'lov", reversal: 'Bekor qilindi', balance_set: "Balans o'rnatildi" };
export function shopStatement(db, customerId, f = {}) {
  const shop = db.prepare('SELECT id, name, owner, phone, opening_balance, agent_id FROM customers WHERE id = ?').get(customerId);
  if (!shop) return null;
  const from = isDay(f.from) ? f.from : null; const to = isDay(f.to) ? f.to : null;
  const sumBefore = from ? db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM party_entries WHERE party_type = 'customer' AND party_id = ? AND date(at, '+5 hours') < ?").get(customerId, from).a : 0;
  const before = r2(shop.opening_balance + sumBefore);
  const where = ["p.party_type = 'customer'", 'p.party_id = ?']; const args = [customerId];
  if (from) { where.push("date(p.at, '+5 hours') >= ?"); args.push(from); }
  if (to) { where.push("date(p.at, '+5 hours') <= ?"); args.push(to); }
  let run = before;
  const rows = db.prepare(`SELECT p.id, p.amount, p.kind, p.at, p.note, d.type, d.number, d.meta FROM party_entries p LEFT JOIN docs d ON d.id = p.doc_id
    WHERE ${where.join(' AND ')} ORDER BY p.at, p.id`).all(...args).map((r) => {
    run = r2(run + r.amount);
    const lines = r.kind === 'payment' ? [] : db.prepare(`SELECT pr.name AS product, l.qty, l.price FROM doc_lines l JOIN products pr ON pr.id = l.product_id JOIN party_entries e ON e.doc_id = l.doc_id WHERE e.id = ?`).all(r.id);
    let pay = null; try { pay = r.kind === 'payment' && r.meta ? JSON.parse(r.meta) : null; } catch { /* ignore */ }
    return { id: r.id, at: r.at, kind: r.kind, kind_label: KIND[r.kind] ?? r.kind, note: pay?.note ?? (r.kind === 'balance_set' ? (r.note ?? '').replace(/^Balans o'rnatildi:? ?/, '') || null : null), doc: r.type && r.number ? `${r.type === 'sale' ? 'S' : r.type === 'return' ? 'Q' : r.type === 'balance_set' ? 'BO' : 'TL'}-${r.number}` : null,
      debit: r.amount > 0 ? r.amount : 0, credit: r.amount < 0 ? -r.amount : 0, balance: run, lines, pay };
  });
  return { shop: { ...shop, agent: name(db, shop.agent_id) }, from, to, before, rows, after: run,
    totals: { debit: r2(rows.reduce((a, r) => a + r.debit, 0)), credit: r2(rows.reduce((a, r) => a + r.credit, 0)) } };
}

// ---------------------------------------------------------------- returns
export function returnsReport(db, f = {}) {
  const { from, to } = range(f);
  const byShop = new Map(); const byProduct = new Map();
  for (const v of visitLines(db, { from, to, agentId: f.agentId })) {
    const sq = v.sale.reduce((a, l) => a + l.qty, 0); const rq = v.ret.reduce((a, l) => a + l.qty, 0);
    const s = byShop.get(v.customer_id) ?? { shop_id: v.customer_id, shop: v.shop, agent: name(db, v.agent_id), sold: 0, returned: 0, sum: 0 };
    s.sold = r3(s.sold + sq); s.returned = r3(s.returned + rq); s.sum = r2(s.sum + v.ret.reduce((a, l) => a + l.qty * l.price, 0));
    byShop.set(v.customer_id, s);
    for (const l of v.sale) { const p = byProduct.get(l.product_id) ?? { product_id: l.product_id, product: l.product, unit: l.unit, sold: 0, returned: 0, sum: 0 }; p.sold = r3(p.sold + l.qty); byProduct.set(l.product_id, p); }
    for (const l of v.ret) { const p = byProduct.get(l.product_id) ?? { product_id: l.product_id, product: l.product, unit: l.unit, sold: 0, returned: 0, sum: 0 }; p.returned = r3(p.returned + l.qty); p.sum = r2(p.sum + l.qty * l.price); byProduct.set(l.product_id, p); }
  }
  const pct = (x) => ({ ...x, pct: x.sold ? Math.round((x.returned / x.sold) * 1000) / 10 : null });
  return { from, to, shops: [...byShop.values()].filter((x) => x.returned > 0).map(pct).sort((a, b) => b.returned - a.returned),
    products: [...byProduct.values()].map(pct).sort((a, b) => b.returned - a.returned) };
}

// ---------------------------------------------------------------- shop analytics
export function shopAnalytics(db, f = {}) {
  const { from, to } = range(f); const cfg = supCfg(db);
  const where = ['c.active = 1']; const args = [];
  if (f.agentId) { where.push('c.agent_id = ?'); args.push(Number(f.agentId)); }
  const shops = db.prepare(`SELECT c.id, c.name, c.region, c.agent_id, c.credit_limit,
      ROUND(c.opening_balance + COALESCE((SELECT SUM(amount) FROM party_entries p WHERE p.party_type = 'customer' AND p.party_id = c.id), 0), 2) AS balance
    FROM customers c WHERE ${where.join(' AND ')}`).all(...args);
  const ovs = orderVsSale(db, { from, to, agentId: f.agentId });
  const visits = visitLines(db, { from, to, agentId: f.agentId });
  const rows = shops.map((s) => {
    const vs = visits.filter((v) => v.customer_id === s.id);
    const skipped = db.prepare("SELECT COUNT(*) n FROM sales_visits WHERE customer_id = ? AND status = 'skipped' AND day BETWEEN ? AND ?").get(s.id, from, to).n;
    const trips = vs.filter((v) => !v.direct).length;
    const sale = r2(vs.reduce((a, v) => a + v.sale.reduce((x, l) => x + l.qty * l.price, 0), 0));
    const ret = r2(vs.reduce((a, v) => a + v.ret.reduce((x, l) => x + l.qty * l.price, 0), 0));
    const soldQ = vs.reduce((a, v) => a + v.sale.reduce((x, l) => x + l.qty, 0), 0);
    const retQ = vs.reduce((a, v) => a + v.ret.reduce((x, l) => x + l.qty, 0), 0);
    const o = ovs.rows.filter((r) => r.shop_id === s.id);
    const ordered = o.reduce((a, r) => a + r.ordered, 0); const soldOrd = o.reduce((a, r) => a + r.sold, 0);
    const last = db.prepare("SELECT MAX(day) d FROM sales_visits WHERE customer_id = ? AND status = 'done'").get(s.id).d;
    return { id: s.id, shop: s.name, region: s.region, agent: name(db, s.agent_id), visits: trips, skipped, sale, ret, net: r2(sale - ret),
      paid: r2(vs.reduce((a, v) => a + v.paid_cash + v.paid_card + v.paid_bank, 0)), avg: trips ? r2(sale / trips) : null,
      return_pct: soldQ ? Math.round((retQ / soldQ) * 1000) / 10 : null, order_pct: ordered ? Math.round((soldOrd / ordered) * 1000) / 10 : null,
      balance: s.balance, over_limit: (debtLimit(s.credit_limit, cfg) ?? Infinity) < s.balance, last_visit: last };
  }).sort((a, b) => b.net - a.net);
  return { from, to, rows };
}
