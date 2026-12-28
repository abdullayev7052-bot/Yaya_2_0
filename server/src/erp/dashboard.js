// Dashboard for the owner (Rahbar) in the app: five blocks, each with the rows its
// drill-down screens group (the app groups them level by level, so every figure opens
// into what it is made of). Dates are local (UTC+5); amounts are at cost unless named
// otherwise. Needs reports.dashboard (route) — it shows costs and profit.
//  1. Ishlab chiqarish (period): milk used, products made, losses, raw materials used for
//     the quyma, containers and labels used.
//  2. Omborlar (now): every warehouse / stage in order with its stock at cost, the work
//     going on there and what it made today.
//  3. Savdo (period): sales and returns lines (Toza / Muddati o'tgan), net and gross profit.
//  4. Foyda va zarar (period): profit and loss entries in the dashboard's buckets.
//  5. Balans (now): stock, receivables, cash, payables.
import { commonPlaces, commonStore, milkWarehouse, r2, r3 } from './stock.js';
import { listCounterparties } from './counterparties.js';
import { CASH_ROLES } from './cash.js';
import { AGENT_EXPENSE_LINE, IS_AGENT_EXPENSE } from './finance.js';
import { agentTradeLines } from './agentacc.js';

const EPS = 0.0005;
const day = (col) => `date(${col}, '+5 hours')`;
const J = (v) => { try { return v ? JSON.parse(v) : {}; } catch { return {}; } };
const today = () => new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);

function people(db) {
  const m = new Map(db.prepare('SELECT id, COALESCE(name, login) AS n FROM users').all().map((u) => [u.id, u.n]));
  return (id) => (id ? m.get(id) ?? `#${id}` : null);
}
function places(db) {
  const m = new Map(db.prepare('SELECT id, name, is_stage, stage_code FROM warehouses').all().map((w) => [w.id, w]));
  return (id) => m.get(id) ?? null;
}
const DOC_PREFIX = { sale: 'S', return: 'Q', writeoff: 'HC', shift_close: 'TS', production: 'TQ', stage_move: 'BK', reprocess: 'QI', inventory: 'IN',
  cash_tx: 'KT', cash_set: 'KT', cost_set: 'TN', salary: 'OY', bonus: 'BN', fine: 'JR', cash_count: 'KS', transfer: 'TP', purchase: 'XK', vendor_return: 'VQ' };
const docLabel = (type, number) => (type ? `${DOC_PREFIX[type] ?? type}-${number}` : null);

// ---------------------------------------------------------------- 1. production
export function dashProduction(db, { from, to }) {
  const who = people(db);
  const place = places(db);
  // what the production tasks took (milk, raw materials, containers, labels)
  const used = db.prepare(`SELECT m.product_id, p.name AS product, p.unit, p.kind AS pkind, -m.qty AS qty, -m.cost AS cost, m.at,
      d.type, d.number, d.created_by_id, t.number AS task_no, t.user_id, t.stage_id, r.kind AS rkind, r.name AS recipe, rp.name AS made,
      (SELECT GROUP_CONCAT(DISTINCT p2.name) FROM stock_moves m2 JOIN products p2 ON p2.id = m2.product_id WHERE m2.doc_id = d.id AND m2.kind = 'produce' AND m2.qty > 0) AS outs
    FROM stock_moves m JOIN docs d ON d.id = m.doc_id JOIN products p ON p.id = m.product_id
    LEFT JOIN prod_tasks t ON t.doc_id = d.id LEFT JOIN recipes r ON r.id = t.recipe_id LEFT JOIN products rp ON rp.id = r.product_id
    WHERE d.status = 'posted' AND d.type IN ('production', 'stage_move') AND m.kind = 'consume' AND m.qty < 0 AND ${day('m.at')} BETWEEN ? AND ?
    ORDER BY m.at`).all(from, to).map((x) => ({
    product_id: x.product_id, product: x.product, unit: x.unit, pkind: x.pkind, rkind: x.rkind, qty: r3(x.qty), cost: r2(x.cost), at: x.at,
    made: x.made ?? x.outs ?? x.recipe ?? '—', who: who(x.user_id ?? x.created_by_id) ?? '—', stage: place(x.stage_id)?.name ?? 'Ishlab chiqarish',
    doc: x.task_no ? `TQ-${x.task_no}` : docLabel(x.type, x.number),
  }));
  const milk = used.filter((x) => x.pkind === 'main_raw');
  const raw = used.filter((x) => (x.rkind === 'cook' || x.rkind === 'split') && !['main_raw', 'milk', 'pack', 'label'].includes(x.pkind));
  const packs = used.filter((x) => ['pack', 'label'].includes(x.pkind)).map((x) => ({ ...x, type: x.pkind === 'label' ? 'Etiketka' : 'Idish' }));

  // made: poured into containers, and piece products that reached the finished-goods warehouse
  const poured = db.prepare(`SELECT m.product_id, p.name AS product, p.unit, m.qty, m.cost, m.at, m.warehouse_id, d.created_by_id, t.number AS task_no, t.user_id
    FROM stock_moves m JOIN docs d ON d.id = m.doc_id JOIN products p ON p.id = m.product_id
    JOIN prod_tasks t ON t.doc_id = d.id JOIN recipes r ON r.id = t.recipe_id
    WHERE d.status = 'posted' AND m.kind = 'produce' AND m.qty > 0 AND r.kind = 'pour' AND ${day('m.at')} BETWEEN ? AND ?`).all(from, to)
    .map((x) => ({ ...x, how: 'Idishga quyildi' }));
  const arrived = db.prepare(`SELECT m.product_id, p.name AS product, p.unit, m.qty, m.cost, m.at, m.warehouse_id, d.created_by_id, d.from_wh, NULL AS task_no, NULL AS user_id
    FROM stock_moves m JOIN docs d ON d.id = m.doc_id JOIN products p ON p.id = m.product_id JOIN warehouses w ON w.id = m.warehouse_id
    WHERE d.status = 'posted' AND w.stage_code = 'finished' AND m.qty > 0 AND p.kind = 'finished'
      AND (d.type IN ('stage_move', 'production') OR (d.type = 'transfer' AND d.from_wh IN (SELECT id FROM warehouses WHERE is_stage = 1)))
      AND NOT EXISTS (SELECT 1 FROM recipes r WHERE r.kind = 'pour' AND r.product_id = m.product_id)
      AND ${day('m.at')} BETWEEN ? AND ?`).all(from, to)
    .map((x) => ({ ...x, how: "Tayyor mahsulot omboriga keldi" }));
  const made = [...poured, ...arrived].map((x) => ({
    product_id: x.product_id, product: x.product, unit: x.unit, qty: r3(x.qty), cost: r2(x.cost), at: x.at, how: x.how,
    stage: place(x.warehouse_id)?.name ?? '—', who: who(x.user_id ?? x.created_by_id) ?? '—', doc: x.task_no ? `TQ-${x.task_no}` : null,
  })).sort((a, b) => a.at.localeCompare(b.at));

  // losses in production and reprocessing: the company's part and the staff's part
  const stageIds = new Set(db.prepare('SELECT id FROM warehouses WHERE is_stage = 1').all().map((w) => w.id));
  const linesOf = db.prepare('SELECT p.name, l.qty, p.unit FROM doc_lines l JOIN products p ON p.id = l.product_id WHERE l.doc_id = ? ORDER BY l.sort');
  const taskStage = db.prepare('SELECT stage_id FROM prod_tasks WHERE doc_id = ? AND stage_id IS NOT NULL LIMIT 1');
  const produceStage = db.prepare("SELECT name FROM warehouses WHERE stage_code = 'produce'").get()?.name ?? 'Ishlab chiqarish';
  const stageOf = (d) => {
    if (d.type === 'reprocess' && d.to_wh) return place(d.to_wh)?.name ?? '—'; // the reprocessing stage, not the expired store
    if (d.from_wh && stageIds.has(d.from_wh)) return place(d.from_wh).name;
    const t = taskStage.get(d.doc_id)?.stage_id;
    if (t) return place(t)?.name ?? '—';
    return d.type === 'shift_close' || d.type === 'production' ? produceStage : place(d.from_wh)?.name ?? '—';
  };
  const takenIn = db.prepare(`SELECT p.name, -SUM(m.qty) AS qty, p.unit FROM stock_moves m JOIN products p ON p.id = m.product_id
    WHERE m.doc_id = ? AND m.warehouse_id = ? AND m.qty < 0 GROUP BY m.product_id`);
  const what = (d, note) => {
    if (d.type === 'reprocess' && d.from_wh) {
      const ls = takenIn.all(d.doc_id, d.from_wh);
      if (ls.length) return `Qayta ishlandi: ${ls.map((l) => `${l.name} ${r3(l.qty)} ${l.unit ?? ''}`.trim()).join(', ')}`;
    }
    if (d.type === 'writeoff') {
      const ls = linesOf.all(d.doc_id);
      if (ls.length) return ls.map((l) => `${l.name} ${r3(l.qty)} ${l.unit ?? ''}`.trim()).join(', ');
    }
    return note || '—';
  };
  const LOSS_CODES = ['production_loss', 'reprocess_loss', 'container_loss'];
  const company = db.prepare(`SELECT e.at, e.kind, e.line, e.amount, e.note, d.id AS doc_id, d.type, d.number, d.from_wh, d.to_wh, d.created_by_id
    FROM pnl_entries e JOIN docs d ON d.id = e.doc_id
    WHERE d.status = 'posted' AND ${day('e.at')} BETWEEN ? AND ?
      AND (e.code IN (${LOSS_CODES.map(() => '?').join(',')}) OR (e.code = 'writeoff' AND d.from_wh IN (SELECT id FROM warehouses WHERE is_stage = 1)))`)
    .all(from, to, ...LOSS_CODES)
    .map((x) => ({ at: x.at, type: x.line, amount: r2(x.kind === 'income' ? -x.amount : x.amount), what: what(x, x.note), stage: stageOf(x), who: who(x.created_by_id) ?? '—', payer: 'Kompaniya', doc: docLabel(x.type, x.number) }));
  const STAFF_KIND = { production: "Ishlab chiqarishdagi yo'qotish (xodim hisobiga)", reprocess: "Qayta ishlashdagi yo'qotish (xodim hisobiga)", writeoff: 'Bosqichda hisobdan chiqarish (xodim hisobiga)' };
  const staff = db.prepare(`SELECT e.at, e.kind, e.amount, e.note, e.party_id, d.id AS doc_id, d.type, d.number, d.from_wh, d.to_wh, d.created_by_id
    FROM party_entries e JOIN docs d ON d.id = e.doc_id
    WHERE e.party_type = 'staff' AND d.status = 'posted' AND e.amount > 0 AND ${day('e.at')} BETWEEN ? AND ?
      AND (e.kind IN ('production', 'reprocess') OR (e.kind = 'writeoff' AND d.from_wh IN (SELECT id FROM warehouses WHERE is_stage = 1)))`).all(from, to)
    .map((x) => ({ at: x.at, type: STAFF_KIND[x.kind], amount: r2(x.amount), what: what(x, x.note), stage: stageOf(x), who: who(x.created_by_id) ?? '—', payer: who(x.party_id), doc: docLabel(x.type, x.number) }));
  const losses = [...company, ...staff].filter((x) => Math.abs(x.amount) >= 0.005).sort((a, b) => a.at.localeCompare(b.at));

  const sum = (rows, k) => r2(rows.reduce((a, x) => a + (x[k] || 0), 0));
  const qty = (rows) => r3(rows.reduce((a, x) => a + (x.qty || 0), 0));
  return {
    from, to,
    milk: { qty: qty(milk), cost: sum(milk, 'cost'), rows: milk },
    made: { qty: qty(made), cost: sum(made, 'cost'), rows: made },
    losses: { amount: sum(losses, 'amount'), rows: losses },
    raw: { cost: sum(raw, 'cost'), rows: raw },
    packs: { qty: qty(packs), cost: sum(packs, 'cost'), rows: packs },
  };
}

// ---------------------------------------------------------------- 2. warehouses (now)
export function dashStock(db) {
  const who = people(db);
  // goods in an agent's vehicle are sold to the agent (1-narx): not the company's stock
  const whs = db.prepare("SELECT id, name, kind, is_stage, stage_type, stage_code, sort, active FROM warehouses WHERE kind <> 'vehicle'").all();
  const rank = (w) => (w.kind === 'vehicle' ? 3 : w.kind === 'expired' || w.stage_code === 'returns' ? 4 : w.stage_code === 'finished' ? 2.5 : w.is_stage ? 2 : 1);
  whs.sort((a, b) => rank(a) - rank(b) || (a.sort ?? 0) - (b.sort ?? 0) || a.id - b.id);
  const stock = db.prepare(`SELECT m.warehouse_id, m.holder_id, m.product_id, p.name AS product, p.unit, p.kind, SUM(m.qty) AS qty, SUM(m.cost) AS cost
    FROM stock_moves m JOIN products p ON p.id = m.product_id GROUP BY m.warehouse_id, m.holder_id, m.product_id HAVING ABS(SUM(m.qty)) > ${EPS} OR ABS(SUM(m.cost)) >= 0.01`).all();
  // one common stock: its hidden places are shown as one, "Umumiy qoldiq"
  const store = commonStore(db);
  if (store) {
    const places = new Set(commonPlaces(db)); const one = new Map();
    for (let i = stock.length - 1; i >= 0; i--) {
      const s = stock[i];
      if (!places.has(s.warehouse_id)) continue;
      stock.splice(i, 1);
      const x = one.get(s.product_id);
      if (x) { x.qty += s.qty; x.cost += s.cost; } else one.set(s.product_id, { ...s, warehouse_id: store });
    }
    stock.push(...one.values());
    const hide = new Set([milkWarehouse(db), ...whs.filter((w) => ['finished', 'returns'].includes(w.stage_code)).map((w) => w.id)]);
    for (let i = whs.length - 1; i >= 0; i--) if (hide.has(whs[i].id)) whs.splice(i, 1);
  }
  const open = db.prepare(`SELECT t.id, t.number, t.stage_id, t.status, t.created_at, t.created_by, t.user_id, t.plan, r.name AS recipe, p.name AS product, p.unit
    FROM prod_tasks t LEFT JOIN recipes r ON r.id = t.recipe_id LEFT JOIN products p ON p.id = r.product_id WHERE t.status IN ('open', 'approval')`).all();
  const done = db.prepare(`SELECT t.number, t.stage_id, t.done_at, t.user_id, t.doc_id, r.name AS recipe FROM prod_tasks t LEFT JOIN recipes r ON r.id = t.recipe_id
    WHERE t.status = 'done' AND ${day('t.done_at')} = ? ORDER BY t.done_at`).all(today());
  const outs = db.prepare(`SELECT p.name, p.unit, SUM(m.qty) AS qty, SUM(m.cost) AS cost FROM stock_moves m JOIN products p ON p.id = m.product_id
    WHERE m.doc_id = ? AND m.kind = 'produce' AND m.qty > 0 GROUP BY m.product_id`);
  const shifts = db.prepare("SELECT number, user_id, opened_at, status FROM prod_shifts WHERE status IN ('open', 'approval')").all();
  const produceId = whs.find((w) => w.stage_code === 'produce')?.id;
  const items = (rows) => rows.map((r) => ({ product_id: r.product_id, product: r.product, unit: r.unit, qty: r3(r.qty), cost: r2(r.cost) }))
    .sort((a, b) => b.cost - a.cost || a.product.localeCompare(b.product));
  const out = whs.map((w) => {
    const rows = items(stock.filter((s) => s.warehouse_id === w.id));
    const process = [
      ...(w.id === produceId ? shifts.map((s) => ({ what: `Texnolog smenasi TS-${s.number}${s.status === 'approval' ? ' (tasdiq kutmoqda)' : ''}`, who: who(s.user_id), at: s.opened_at })) : []),
      ...open.filter((t) => t.stage_id === w.id).map((t) => {
        const plan = J(t.plan);
        const q = plan.qty ?? plan.units ?? plan.quantity;
        return { what: `${t.product ?? t.recipe ?? 'Topshiriq'}${q ? ` · ${r3(q)} ${t.unit ?? ''}` : ''}${t.status === 'approval' ? ' (tasdiq kutmoqda)' : ''}`.trim(), who: who(t.user_id) ?? t.created_by ?? '—', at: t.created_at };
      }),
    ];
    const madeToday = done.filter((t) => t.stage_id === w.id || (!t.stage_id && w.id === produceId)).flatMap((t) => outs.all(t.doc_id).map((o) => ({
      product: o.name, unit: o.unit, qty: r3(o.qty), cost: r2(o.cost), who: who(t.user_id) ?? '—', at: t.done_at, doc: `TQ-${t.number}` })));
    return { id: w.id, name: w.name, stage: !!w.is_stage, active: !!w.active, kind: w.kind,
      cost: r2(rows.reduce((a, r) => a + r.cost, 0)), count: rows.length, rows, process, madeToday };
  }).filter((w) => w.active || w.count);
  const held = stock.filter((s) => s.holder_id);
  if (held.length) {
    const byUser = new Map();
    for (const s of held) byUser.set(s.holder_id, [...(byUser.get(s.holder_id) ?? []), s]);
    for (const [uid, rows] of byUser) {
      const list = items(rows);
      out.push({ id: `u${uid}`, name: `${who(uid)} (qo'lida)`, stage: false, active: true, kind: 'holder', cost: r2(list.reduce((a, r) => a + r.cost, 0)), count: list.length, rows: list, process: [], madeToday: [] });
    }
  }
  return { warehouses: out, total: r2(out.reduce((a, w) => a + w.cost, 0)) };
}

// ---------------------------------------------------------------- 3. sales
export function dashSales(db, { from, to }) {
  const who = people(db);
  const shop = new Map(db.prepare('SELECT id, name FROM customers').all().map((c) => [c.id, c.name]));
  const person = new Map(db.prepare('SELECT id, name FROM persons').all().map((c) => [c.id, c.name]));
  const lines = db.prepare(`SELECT d.type, d.number, d.doc_date, d.customer_id, d.person_id, d.created_by_id, d.source, d.note AS dnote,
      l.product_id, p.name AS product, p.unit, l.qty, l.price, l.unit_cost, l.meta
    FROM docs d JOIN doc_lines l ON l.doc_id = d.id JOIN products p ON p.id = l.product_id
    WHERE d.type IN ('sale', 'return') AND d.status = 'posted' AND COALESCE(d.source, '') NOT IN ('visit', 'direct') AND ${day('d.doc_date')} BETWEEN ? AND ? ORDER BY d.doc_date, l.sort`).all(from, to)
    .map((x) => {
      const meta = J(x.meta);
      const ret = x.type === 'return';
      const kind = !ret ? null : meta.kind === 'clean' ? 'clean' : meta.kind === 'expired' || meta.expired ? 'expired' : x.dnote === 'Toza' ? 'clean' : 'expired';
      const qty = r3(x.qty);
      const sum = r2(qty * (x.price ?? 0));
      const cost = r2(qty * (x.unit_cost ?? 0));
      return {
        t: ret ? 'return' : 'sale', kind, kind_label: kind === 'clean' ? 'Toza' : kind === 'expired' ? "Muddati o'tgan" : null,
        product_id: x.product_id, product: x.product, unit: x.unit, qty, price: r2(x.price ?? 0), sum, cost, profit: r2(sum - cost),
        customer: x.customer_id ? shop.get(x.customer_id) ?? `Do'kon #${x.customer_id}` : x.person_id ? person.get(x.person_id) ?? `Mijoz #${x.person_id}` : 'Oddiy mijoz',
        customer_type: x.customer_id ? "Do'kon" : 'Mijoz', seller: who(x.created_by_id) ?? '—', at: x.doc_date, doc: docLabel(x.type, x.number), note: !ret && x.source === 'pos' ? x.dnote ?? null : null,
      };
    });
  // the agents: what they loaded and gave back, at the 1-narx (what they sell to shops is theirs)
  for (const x of agentTradeLines(db, { from, to })) {
    const ret = x.dir === 'return'; const kind = !ret ? null : x.expired ? 'expired' : 'clean';
    const sum = r2(x.qty * x.price); const cost = r2(x.qty * x.unit_cost);
    lines.push({ t: ret ? 'return' : 'sale', kind, kind_label: kind === 'clean' ? 'Toza' : kind === 'expired' ? "Muddati o'tgan" : null, product_id: x.product_id, product: x.product, unit: x.unit,
      qty: r3(x.qty), price: r2(x.price), sum, cost, profit: r2(sum - cost), customer: x.agent ?? `Agent #${x.agent_id}`, customer_type: 'Agent', seller: who(x.created_by_id) ?? '—', at: x.at, doc: docLabel(x.type, x.number) });
  }
  lines.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const tot = (rows) => ({ qty: r3(rows.reduce((a, x) => a + x.qty, 0)), sum: r2(rows.reduce((a, x) => a + x.sum, 0)), cost: r2(rows.reduce((a, x) => a + x.cost, 0)) });
  const sale = tot(lines.filter((x) => x.t === 'sale'));
  const ret = tot(lines.filter((x) => x.t === 'return'));
  const clean = tot(lines.filter((x) => x.kind === 'clean'));
  const expired = tot(lines.filter((x) => x.kind === 'expired'));
  const net = { qty: r3(sale.qty - ret.qty), sum: r2(sale.sum - ret.sum), cost: r2(sale.cost - ret.cost) };
  return {
    from, to, lines,
    sale: { ...sale, profit: r2(sale.sum - sale.cost) },
    returns: { ...ret, lost: r2(ret.sum - ret.cost), clean: { ...clean, lost: r2(clean.sum - clean.cost) }, expired: { ...expired, lost: r2(expired.sum - expired.cost) } },
    net: { ...net, profit: r2(net.sum - net.cost) },
    gross: r2(net.sum - net.cost),
  };
}

// ---------------------------------------------------------------- 4. profit and loss
// Buckets: every entry falls in exactly one, so the net equals the Foyda-zarar report.
const BUCKET_OF = {
  sales_revenue: 'revenue', cogs: 'cogs',
  production_loss: 'losses', prod_fix: 'losses', reprocess_loss: 'losses', container_loss: 'losses', stock_loss: 'losses', cash_shortage: 'losses',
  writeoff: 'writeoffs', cost_variance: 'costloss', cost_set: 'costloss',
};
export const PNL_BUCKETS = {
  revenue: 'Savdo tushumi', cogs: 'Sotilgan mahsulot tannarxi', expenses: 'Harajatlar', losses: "Yo'qotishlar", writeoffs: 'Hisobdan chiqarishlar',
  costloss: "Tannarx yo'qotilishi", other_income: 'Boshqa daromadlar',
};
export function dashPnl(db, { from, to }) {
  const who = people(db);
  const rows = db.prepare(`SELECT e.kind, e.code, e.line, e.amount, e.note, e.at, d.type, d.number, d.created_by_id, ${IS_AGENT_EXPENSE} AS agent
    FROM pnl_entries e LEFT JOIN docs d ON d.id = e.doc_id
    WHERE ${day('e.at')} BETWEEN ? AND ? AND (d.id IS NULL OR d.status <> 'cancelled') ORDER BY e.at`).all(from, to)
    .map((x) => {
      const bucket = BUCKET_OF[x.code] ?? (x.kind === 'income' ? 'other_income' : 'expenses');
      // + = what the bucket's title says (an expense bucket: money spent; income buckets: money in)
      const income = ['revenue', 'other_income'].includes(bucket);
      const amount = r2(income ? (x.kind === 'income' ? x.amount : -x.amount) : (x.kind === 'expense' ? x.amount : -x.amount));
      // the agents' expenses: one line, opened by their types (part)
      return { bucket, line: x.agent ? AGENT_EXPENSE_LINE : x.line, part: x.agent ? x.line : undefined, amount, note: x.note ?? '', at: x.at, doc: docLabel(x.type, x.number), who: who(x.created_by_id) ?? '—' };
    }).filter((x) => Math.abs(x.amount) >= 0.005);
  const b = Object.fromEntries(Object.keys(PNL_BUCKETS).map((k) => [k, r2(rows.filter((x) => x.bucket === k).reduce((a, x) => a + x.amount, 0))]));
  const gross = r2(b.revenue - b.cogs);
  const net = r2(gross - b.expenses - b.losses - b.writeoffs - b.costloss + b.other_income);
  return { from, to, buckets: b, labels: PNL_BUCKETS, gross, net, rows };
}

// ---------------------------------------------------------------- 5. balance (now)
export function dashBalance(db) {
  const stock = dashStock(db);
  const parties = listCounterparties(db).map((c) => ({ name: c.name, group: c.roles.map((r) => CASH_ROLES[r] ?? r).join(', ') || 'Kontragent', balance: r2(c.balance) }));
  // shops owe their agents, not the company: the company's receivable is the agents' balance
  const all = parties.filter((x) => Math.abs(x.balance) >= 0.01);
  const debtors = all.filter((x) => x.balance > 0).sort((a, b) => b.balance - a.balance);
  const creditors = all.filter((x) => x.balance < 0).map((x) => ({ ...x, balance: r2(-x.balance) })).sort((a, b) => b.balance - a.balance);
  const cashboxes = db.prepare("SELECT id, name, is_main FROM cashboxes WHERE active = 1 AND COALESCE(kind, '') <> 'agent' ORDER BY is_main DESC, name").all()
    .map((c) => ({ name: c.name, balance: r2(db.prepare('SELECT COALESCE(SUM(amount), 0) AS a FROM cash_entries WHERE cashbox_id = ?').get(c.id).a) }));
  const sum = (a) => r2(a.reduce((s, x) => s + x.balance, 0));
  const out = { stock: stock.total, receivable: sum(debtors), cash: sum(cashboxes), payable: sum(creditors) };
  return {
    ...out, total: r2(out.stock + out.receivable + out.cash - out.payable),
    warehouses: stock.warehouses, debtors, creditors, cashboxes,
  };
}
