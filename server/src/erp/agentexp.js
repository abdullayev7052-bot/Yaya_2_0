// The agent's expenses (fuel and the like) and the agent's own figures.
// An expense: the agent writes it down (a type, a sum), the company's cashier accepts or
// rejects it. Accepted: the money leaves the agent's cashbox, the agent's debt is less by it and
// it is the company's expense — the line of profit and loss named after its type. Until then
// nothing moves, but the sum is held in the agent's cashbox. The types are a list of the Agent
// section ("Agent → Xarajat turlari", cash_types.agent = 1), apart from the Kassa's own types.
// The agent's profit is from the trade alone (2-narx − 1-narx), without expenses.
import { randomUUID } from 'node:crypto';
import { StockError, cancelDocTx, getDoc, nextNumber, pnl } from './stock.js';
import { agentMay, ensureAgentCashbox, listAgents } from './sales.js';
import { agentParty } from './agentacc.js';
import { madeAt } from './agentops.js';
import { agentOverall } from './counterparties.js';
import { salesReport, shopDebts } from './salesReports.js';

const fail = (msg) => { throw new StockError(msg); };
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
const localDay = (ms = Date.now()) => new Date(ms + 5 * 3600e3).toISOString().slice(0, 10);
const boxCash = (db, agentId) => r2(db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ?').get(ensureAgentCashbox(db, agentId)).a);
const sent = (db, table, agentId) => r2(db.prepare(`SELECT COALESCE(SUM(amount), 0) a FROM ${table} WHERE agent_id = ? AND status = 'sent'`).get(agentId).a);

export const pendingExpense = (db, agentId) => sent(db, 'agent_expenses', agentId);
// what of the agent's cashbox is already promised: cash and expenses waiting for the cashier
export const heldCash = (db, agentId) => r2(sent(db, 'sales_handovers', agentId) + pendingExpense(db, agentId));

export const agentExpenseTypes = (db) => db.prepare("SELECT id, name FROM cash_types WHERE active = 1 AND agent = 1 AND direction = 'out' AND role IS NULL AND pnl = 1 ORDER BY sort, name").all();

const SELECT = `SELECT e.*, t.name AS type, COALESCE(u.name, u.login) AS agent FROM agent_expenses e
  JOIN cash_types t ON t.id = e.type_id JOIN users u ON u.id = e.agent_id`;
const one = (db, id) => db.prepare(`${SELECT} WHERE e.id = ?`).get(id);
// f.waiting: those still waiting are listed whatever their day
export function listExpenses(db, f = {}) {
  const where = []; const args = [];
  if (f.agentId) { where.push('e.agent_id = ?'); args.push(Number(f.agentId)); }
  if (f.status) { where.push('e.status = ?'); args.push(f.status); }
  const d = []; const da = [];
  if (isDay(f.from)) { d.push('e.day >= ?'); da.push(f.from); }
  if (isDay(f.to)) { d.push('e.day <= ?'); da.push(f.to); }
  if (d.length) { where.push(`(${d.join(' AND ')}${f.waiting ? " OR e.status = 'sent'" : ''})`); args.push(...da); }
  return db.prepare(`${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY e.id DESC LIMIT 1000`).all(...args);
}
export function expensesReport(db, f = {}) {
  const rows = listExpenses(db, { agentId: f.agentId, from: isDay(f.from) ? f.from : localDay(), to: isDay(f.to) ? f.to : localDay() });
  const sums = (key) => {
    const m = new Map();
    for (const r of rows) if (r.status === 'accepted') m.set(r[key], r2((m.get(r[key]) ?? 0) + r.amount));
    return [...m].map(([label, amount]) => ({ label, amount })).sort((a, b) => b.amount - a.amount);
  };
  const of = (st) => r2(rows.filter((r) => r.status === st).reduce((a, r) => a + r.amount, 0));
  return { rows, total: of('accepted'), waiting: of('sent'), types: sums('type'), agents: sums('agent') };
}

export function sendExpense(db, input, { actor, userId }) {
  const b = input ?? {};
  const uuid = String(b.uuid || randomUUID()).slice(0, 80);
  const same = db.prepare('SELECT id FROM agent_expenses WHERE uuid = ?').get(uuid);
  if (same) return one(db, same.id);
  if (!agentMay(db, userId, 'expense')) fail("Xarajat yozishga ruxsatingiz yo'q");
  const t = agentExpenseTypes(db).find((x) => x.id === Number(b.typeId));
  if (!t) fail('Xarajat turini tanlang');
  const amount = r2(Number(b.amount) || 0);
  if (!(amount > 0)) fail('Summani kiriting');
  const free = r2(boxCash(db, userId) - heldCash(db, userId));
  if (amount > free + 0.005) fail(`Kassangizda bor: ${free} so'm`);
  const number = (db.prepare('SELECT MAX(number) n FROM agent_expenses').get().n ?? 0) + 1;
  const id = Number(db.prepare("INSERT INTO agent_expenses (uuid, number, day, agent_id, type_id, amount, note, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, 'sent', ?)")
    .run(uuid, number, localDay(madeAt(b.at)), userId, t.id, amount, b.note ? String(b.note).trim().slice(0, 300) || null : null, actor).lastInsertRowid);
  return one(db, id);
}

export function decideExpense(db, id, accept, reason, { actor, userId }) {
  const e = one(db, id);
  if (!e) fail('Xarajat topilmadi');
  if (e.status !== 'sent') fail('Bu xarajat yopilgan');
  if (userId && userId === e.agent_id) fail("O'zingiz yozgan xarajatni o'zingiz qabul qila olmaysiz");
  if (!accept) {
    db.prepare("UPDATE agent_expenses SET status = 'rejected', decided_by = ?, decided_at = datetime('now'), reject_reason = ? WHERE id = ?").run(actor, String(reason || 'Kassir rad etdi').slice(0, 300), id);
    return one(db, id);
  }
  if (boxCash(db, e.agent_id) < e.amount - 0.005) fail("Agent kassasida yetarli pul yo'q");
  const naqd = db.prepare("SELECT id FROM payment_methods WHERE name = 'Naqd'").get()?.id ?? null;
  db.transaction(() => {
    const at = new Date().toISOString();
    const note = `${e.agent}: ${e.note ?? e.type}`;
    const docId = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, source, note, meta, created_by, created_by_id, posted_by, posted_at)
      VALUES (?, 'expense', ?, 'posted', ?, 'agent', ?, ?, ?, ?, ?, ?)`).run(`${e.uuid}-x`, nextNumber(db, 'expense'), at, note,
      JSON.stringify({ category: e.type, typeId: e.type_id, amount: e.amount, agentId: e.agent_id, expenseId: e.id }), e.created_by, userId, actor, at).lastInsertRowid);
    db.prepare("INSERT INTO cash_entries (cashbox_id, amount, method_id, doc_id, kind, note, at) VALUES (?, ?, ?, ?, 'expense', ?, ?)")
      .run(ensureAgentCashbox(db, e.agent_id), -e.amount, naqd, docId, e.type, at);
    agentParty(db, e.agent_id, -e.amount, 'expense', docId, e.note ? `${e.type}: ${e.note}` : e.type, at);
    pnl(db, { doc: getDoc(db, docId), at }, { kind: 'expense', name: e.type }, e.amount, note);
    db.prepare("UPDATE agent_expenses SET status = 'accepted', doc_id = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ?").run(docId, actor, id);
  })();
  return one(db, id);
}

// An accepted expense taken back: the money is in the agent's cashbox again and is owed.
export function cancelExpense(db, id, reason, { actor }) {
  const e = one(db, id);
  if (!e) fail('Xarajat topilmadi');
  if (e.status !== 'accepted') fail('Faqat qabul qilingan xarajat bekor qilinadi');
  const why = String(reason ?? '').trim().slice(0, 300);
  if (!why) fail('Bekor qilish sababini yozing');
  db.transaction(() => {
    cancelDocTx(db, getDoc(db, e.doc_id), actor, why);
    db.prepare("UPDATE agent_expenses SET status = 'cancelled', reject_reason = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ?").run(why, actor, id);
  })();
  return one(db, id);
}

// ---------------------------------------------------------------- the agent's own figures
// "Foyda" / Hisobot: the trade with the shops of a period, with the agent's profit, by shop,
// product and day. Nothing of the company's (its cost, its profit) is here.
export function agentProfit(db, agentId, f = {}) {
  const from = isDay(f.from) ? f.from : localDay(); const to = isDay(f.to) ? f.to : localDay();
  if (from > to) fail("Sana noto'g'ri");
  const own = (r) => ({ sale_qty: r.sale_qty ?? 0, ret_qty: r.ret_qty ?? 0, sale: r.sale ?? 0, returns: r.ret ?? 0, net: r.net ?? 0, price1: r.cogs ?? 0, profit: r.profit ?? 0 });
  const by = (group) => salesReport(db, { agentId, from, to, group });
  const list = (r) => r.rows.map((x) => ({ id: x.key, name: x.label, ...own(x) })).sort((a, b) => b.profit - a.profit);
  const days = by('day');
  const taken = r2(listProfitTakes(db, { agentId, from, to }).filter((t) => t.status === 'done').reduce((a, t) => a + t.amount, 0));
  return { from, to, taken, left: profitState(db, agentId).left, total: { ...own(days.total), paid: days.total.paid ?? 0, visits: days.total.visits ?? 0 },
    shops: list(by('shop')), products: list(by('product')), days: days.rows.map((x) => ({ day: x.key, ...own(x) })) };
}
// ---------------------------------------------------------------- "Foydani olish" (2026-12-18)
// The agent takes their own profit out of their own cashbox. Nobody accepts it: the money is the
// agent's. Only that cashbox changes; what they owe the company and what the shops owe stay, and
// it is no expense of the company. Never more than the profit not taken yet or the free cash.
// The profit of all time (or of a period), as in salesReport, counted in one question.
export function earnedProfit(db, agentId, { from = '0000-00-00', to = '9999-12-31' } = {}) {
  return r2(db.prepare(`WITH d(id, k) AS (
      SELECT sale_doc, 1 FROM sales_visits WHERE agent_id = @a AND status = 'done' AND day BETWEEN @f AND @t AND sale_doc IS NOT NULL
      UNION ALL SELECT return_doc, -1 FROM sales_visits WHERE agent_id = @a AND status = 'done' AND day BETWEEN @f AND @t AND return_doc IS NOT NULL
      UNION ALL SELECT id, CASE type WHEN 'sale' THEN 1 ELSE -1 END FROM docs WHERE source = 'direct' AND status = 'posted' AND type IN ('sale', 'return')
        AND json_extract(meta, '$.agentId') = @a AND json_extract(meta, '$.day') BETWEEN @f AND @t)
    SELECT COALESCE(SUM(d.k * (ROUND(l.qty * COALESCE(l.price, 0), 2) - ROUND(l.qty * COALESCE(l.price1, 0), 2))), 0) p FROM d JOIN doc_lines l ON l.doc_id = d.id`)
    .get({ a: Number(agentId), f: from, t: to }).p
    // the agent's own write-offs (goods at the 1-narx, crates at the crate price)
    - db.prepare("SELECT COALESCE(SUM(goods_sum + crate_sum), 0) s FROM agent_writeoffs WHERE agent_id = ? AND status = 'done' AND day BETWEEN ? AND ?").get(Number(agentId), from, to).s);
}
const takenProfit = (db, agentId) => r2(db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM agent_profit_takes WHERE agent_id = ? AND status = 'done'").get(agentId).a);
const TAKE = 'SELECT t.*, COALESCE(u.name, u.login) AS agent FROM agent_profit_takes t JOIN users u ON u.id = t.agent_id';
export function listProfitTakes(db, f = {}) {
  const where = []; const args = [];
  if (f.agentId) { where.push('t.agent_id = ?'); args.push(Number(f.agentId)); }
  if (isDay(f.from)) { where.push('t.day >= ?'); args.push(f.from); }
  if (isDay(f.to)) { where.push('t.day <= ?'); args.push(f.to); }
  return db.prepare(`${TAKE} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY t.at DESC, t.id DESC LIMIT ${Number(f.limit) || 1000}`).all(...args);
}
// all time: earned, taken, still to take (below zero: goods came back after the profit was taken)
export function profitState(db, agentId) {
  const earned = earnedProfit(db, agentId); const taken = takenProfit(db, agentId);
  return { earned, taken, left: r2(earned - taken) };
}
export function takeProfit(db, input, { actor, userId }) {
  const b = input ?? {};
  const uuid = String(b.uuid || randomUUID()).slice(0, 80);
  const same = db.prepare(`${TAKE} WHERE t.uuid = ?`).get(uuid);
  if (same) return same;
  if (!agentMay(db, userId, 'profit_take')) fail("Foydani olishga ruxsatingiz yo'q");
  const amount = r2(Number(b.amount) || 0);
  if (!(amount > 0)) fail('Summani kiriting');
  const { left } = profitState(db, userId);
  if (amount > left + 0.005) fail(`Olinmagan foyda: ${Math.max(0, left)} so'm`);
  const free = r2(boxCash(db, userId) - heldCash(db, userId));
  if (amount > free + 0.005) fail(`Kassangizda bor: ${free} so'm`);
  const ms = madeAt(b.at); const at = new Date(ms).toISOString();
  const note = String(b.note ?? '').trim().slice(0, 300) || null;
  return db.transaction(() => {
    const number = (db.prepare('SELECT MAX(number) n FROM agent_profit_takes').get().n ?? 0) + 1;
    const id = Number(db.prepare('INSERT INTO agent_profit_takes (uuid, number, day, at, agent_id, amount, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(uuid, number, localDay(ms), at, userId, amount, note, actor).lastInsertRowid);
    db.prepare("INSERT INTO cash_entries (cashbox_id, amount, method_id, kind, note, at) VALUES (?, ?, ?, 'profit', ?, ?)")
      .run(ensureAgentCashbox(db, userId), -amount, naqdId(db), `Foyda olindi №${number}${note ? `: ${note}` : ''}`, at);
    return db.prepare(`${TAKE} WHERE t.id = ?`).get(id);
  })();
}
const naqdId = (db) => db.prepare("SELECT id FROM payment_methods WHERE name = 'Naqd'").get()?.id ?? null;
// taken back by the leader: the money is in the agent's cashbox again
export function cancelProfitTake(db, id, reason, { actor }) {
  const t = db.prepare(`${TAKE} WHERE t.id = ?`).get(id);
  if (!t) fail('Yozuv topilmadi');
  if (t.status !== 'done') fail('Bu yozuv bekor qilingan');
  const why = String(reason ?? '').trim().slice(0, 300);
  if (!why) fail('Bekor qilish sababini yozing');
  db.transaction(() => {
    const at = new Date().toISOString();
    db.prepare("INSERT INTO cash_entries (cashbox_id, amount, method_id, kind, note, at) VALUES (?, ?, ?, 'profit', ?, ?)")
      .run(ensureAgentCashbox(db, t.agent_id), t.amount, naqdId(db), `Foyda olish №${t.number} bekor qilindi`, at);
    db.prepare("UPDATE agent_profit_takes SET status = 'cancelled', cancel_reason = ?, cancelled_by = ?, cancelled_at = ? WHERE id = ?").run(why, actor, at, id);
  })();
  return db.prepare(`${TAKE} WHERE t.id = ?`).get(id);
}
// For the leader: every agent's profit earned and taken in the period, and what is not taken
// up to now, with the list of what was taken.
export function profitReport(db, f = {}) {
  const from = isDay(f.from) ? f.from : localDay(); const to = isDay(f.to) ? f.to : localDay();
  const rows = listProfitTakes(db, { agentId: f.agentId, from, to });
  const agents = listAgents(db).filter((a) => !f.agentId || a.id === Number(f.agentId)).map((a) => {
    const s = profitState(db, a.id);
    return { id: a.id, name: a.name, cash: a.cash, earned: earnedProfit(db, a.id, { from, to }), taken: r2(rows.filter((r) => r.agent_id === a.id && r.status === 'done').reduce((x, r) => x + r.amount, 0)),
      earned_all: s.earned, taken_all: s.taken, left: s.left };
  });
  const total = Object.fromEntries(['earned', 'taken', 'earned_all', 'taken_all', 'left'].map((k) => [k, r2(agents.reduce((x, a) => x + a[k], 0))]));
  return { from, to, agents, total, rows };
}
// Every movement of the agents' own cashboxes (the company's Kassa does not show them): shops'
// cash in; cash handed over, expenses and the agent's own profit out. before / after: the cashboxes.
const MOVE = { shop_payment: "Do'kondan to'lov", move: 'Kassaga topshirish', expense: 'Xarajat', profit: 'Foyda olish', reversal: 'Bekor qilindi', cash_tx: 'Kirim / Chiqim' };
export function agentCashMoves(db, f = {}) {
  const from = isDay(f.from) ? f.from : localDay(); const to = isDay(f.to) ? f.to : localDay();
  const all = db.prepare(`SELECT e.id, e.amount, e.kind, e.note, e.at, date(e.at, '+5 hours') AS day, c.user_id AS agent_id, COALESCE(u.name, u.login) AS agent
    FROM cash_entries e JOIN cashboxes c ON c.id = e.cashbox_id JOIN users u ON u.id = c.user_id
    WHERE c.kind = 'agent' ${f.agentId ? 'AND c.user_id = ?' : ''} AND date(e.at, '+5 hours') <= ? ORDER BY e.at DESC, e.id DESC`).all(...(f.agentId ? [Number(f.agentId)] : []), to);
  const sum = (rows) => r2(rows.reduce((a, r) => a + r.amount, 0));
  const rows = all.filter((r) => r.day >= from).map((r) => ({ ...r, label: r.kind === 'profit' && r.amount > 0 ? 'Foyda olish bekor qilindi' : MOVE[r.kind] ?? 'Boshqa' }));
  const of = (k) => sum(rows.filter((r) => r.kind === k));
  return { from, to, before: r2(sum(all) - sum(rows)), after: sum(all), rows: rows.slice(0, 1000),
    totals: { in: sum(rows.filter((r) => r.amount > 0)), out: r2(-sum(rows.filter((r) => r.amount < 0))), payments: of('shop_payment'), handed: r2(0 - of('move')), expense: r2(0 - of('expense')), profit: r2(0 - of('profit')) } };
}
// The tiles of "Bugun".
export function agentToday(db, agentId) {
  const { total } = agentProfit(db, agentId);
  const debt = agentOverall(db, agentId); // the whole account with the company, not only the loads
  return { day: localDay(), ...total, cash: boxCash(db, agentId), cash_held: heldCash(db, agentId), debt, shops_debt: shopDebts(db, { agentId }).total };
}
