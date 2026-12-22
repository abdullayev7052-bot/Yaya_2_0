// The company ↔ agent account at the 1-narx (2026-12-17, docs/AGENT_ILOVA.md).
//
// The agent is the company's customer: an accepted load is the company's sale to them, an
// accepted return to the warehouse takes it back — both at the agent's 1-narx of that moment.
// Only these documents make the company's revenue, cost of goods and profit. What the agent
// sells to shops at (2-narx) is the agent's own business: it never reaches the company's
// profit and loss, its stock value or its receivables.
//
// The 1-narx cannot change for an agent who has goods in the vehicle (or a load on its way):
// one price covers everything they hold, so a return is always taken at the price it was
// sold to them.
import { randomUUID } from 'node:crypto';
import { StockError, getDoc, insertMove, nextNumber, pnl, r2, r3 } from './stock.js';
import { priceFor, pricesFor } from './prices.js';

const fail = (msg) => { throw new StockError(msg); };
const json = (s) => { try { return JSON.parse(s || '{}') ?? {}; } catch { return {}; } };
const nowIso = () => new Date().toISOString();
const pname = (db, id) => db.prepare('SELECT name FROM products WHERE id = ?').get(id)?.name ?? `#${id}`;

export const AGENT_KINDS = {
  load: 'Yuklama (1-narxda)', load_return: 'Omborga qaytarish (1-narxda)', return_undo: 'Qaytarish bekor qilindi', cash: 'Naqd topshirildi',
  expense: "Xarajat (kompaniya hisobiga)",
  shop_payment: "Do'kon kompaniyaga to'ladi (karta / bank)", cash_back: "Bekor qilingan to'lov: pul agentga qaytdi", cash_in: "Kassaga to'lov", cash_out: 'Kassadan berildi',
  writeoff: 'Hisobdan chiqarish (kompaniya hisobiga)', crate_writeoff: 'Savat hisobdan chiqarildi', balance_set: "Balans o'rnatildi", reversal: 'Bekor qilindi',
};
// rows of the account that carry goods
export const AGENT_GOODS = ['load', 'load_return', 'return_undo', 'writeoff'];
export const price1 = (db, agentId, productId) => priceFor(db, productId, { agentId })?.price ?? null;
// The price the agent last bought the product at (goods whose 1-narx is gone since).
const lastBought = (db, agentId, productId) => db.prepare(`SELECT l.price FROM docs d JOIN doc_lines l ON l.doc_id = d.id
  WHERE d.source = 'load' AND d.status = 'posted' AND json_extract(d.meta, '$.agentId') = ? AND l.product_id = ? AND l.price IS NOT NULL ORDER BY d.id DESC LIMIT 1`).get(agentId, productId)?.price ?? null;
export function needPrice1(db, agentId, productId, { held = false } = {}) {
  const p = price1(db, agentId, productId) ?? (held ? lastBought(db, agentId, productId) : null);
  if (p == null) fail(`"${pname(db, productId)}": agent uchun 1-narx belgilanmagan (Agent → Narxlar)`);
  return p;
}
export function agentParty(db, agentId, amount, kind, docId, note, at) {
  if (Math.abs(amount) < 0.005) return;
  db.prepare("INSERT INTO party_entries (party_type, party_id, amount, kind, doc_id, note, at) VALUES ('agent', ?, ?, ?, ?, ?, ?)").run(agentId, r2(amount), kind, docId, note, at);
}

// Books a posted document as the company's sale to the agent (dir 'sale') or the goods coming
// back (dir 'return'): its lines get their 1-narx and cost; the agent's debt, the revenue and
// the cost of goods change. Runs inside the caller's transaction.
export function bookAgentDoc(db, docId, agentId, dir, { prices = null, kind, note }) {
  const d = getDoc(db, docId);
  const at = d.posted_at ?? nowIso();
  const sign = dir === 'sale' ? 1 : -1;
  let sum = 0; let cost = 0;
  for (const l of db.prepare('SELECT id, product_id, qty FROM doc_lines WHERE doc_id = ?').all(docId)) {
    const p = prices?.get(l.product_id) ?? needPrice1(db, agentId, l.product_id, { held: dir === 'return' });
    // the goods' own cost: what left the one place (a transfer writes both sides)
    const c = -db.prepare('SELECT COALESCE(SUM(cost), 0) c FROM stock_moves WHERE doc_id = ? AND line_id = ? AND qty < 0').get(docId, l.id).c;
    db.prepare('UPDATE doc_lines SET price = ?, unit_cost = ? WHERE id = ?').run(p, l.qty ? c / l.qty : 0, l.id);
    sum += l.qty * p; cost += c;
  }
  sum = r2(sum); cost = r2(cost);
  const ctx = { doc: d, at };
  pnl(db, ctx, 'sales_revenue', sign * sum, note);
  pnl(db, ctx, 'cogs', sign * cost, note);
  agentParty(db, agentId, sign * sum, kind, docId, note, at);
  db.prepare('UPDATE docs SET meta = ? WHERE id = ?').run(JSON.stringify({ ...json(d.meta), agentId, agentDir: dir, agentSum: sum }), docId);
  return { sum, cost };
}

// Goods the agent had already given back, taken out of the warehouse again because the shop's
// return itself was cancelled: the company's return is undone at the price it was taken at.
// moves: [{ productId, lotId, from, to, qty, unitCost }]
export function undoAgentReturn(db, { agentId, moves, actor, note }) {
  if (!moves.length) return;
  const at = nowIso();
  const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, to_wh, source, note, created_by, posted_by, posted_at)
    VALUES (?, 'transfer', ?, 'posted', ?, ?, ?, 'evening', ?, ?, ?, ?)`).run(`undo-${randomUUID()}`, nextNumber(db, 'transfer'), at, moves[0].from, moves[0].to, note, actor, actor, at).lastInsertRowid);
  const ctx = { doc: getDoc(db, id), at, touched: new Set() };
  const prices = new Map();
  moves.forEach((m, i) => {
    const lineId = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, meta, sort) VALUES (?, ?, ?, ?, ?)').run(id, m.productId, m.qty, JSON.stringify({ place: 'expired' }), i).lastInsertRowid);
    const cost = r2(m.qty * m.unitCost);
    insertMove(db, ctx, { lineId, productId: m.productId, lotId: m.lotId, h: { warehouseId: m.from }, qty: -m.qty, cost: -cost, kind: 'transfer' });
    insertMove(db, ctx, { lineId, productId: m.productId, lotId: m.lotId, h: { warehouseId: m.to }, qty: m.qty, cost, kind: 'transfer' });
    const back = db.prepare(`SELECT l.price FROM docs d JOIN doc_lines l ON l.doc_id = d.id WHERE d.source = 'evening' AND d.status = 'posted' AND json_extract(d.meta, '$.agentDir') = 'return'
      AND json_extract(d.meta, '$.agentId') = ? AND l.product_id = ? ORDER BY d.id DESC LIMIT 1`).get(agentId, m.productId)?.price;
    if (back != null) prices.set(m.productId, back);
  });
  bookAgentDoc(db, id, agentId, 'sale', { prices, kind: 'return_undo', note });
}

// ---------------------------------------------------------------- changing the 1-narx
const userName = (db, id) => db.prepare('SELECT COALESCE(name, login) n FROM users WHERE id = ?').get(id)?.n ?? `#${id}`;
// Something is in the vehicle (clean or returned goods), or a load to it waits for the agent.
export function vehicleHolds(db, v) {
  return !!db.prepare('SELECT 1 FROM stock_moves WHERE warehouse_id IN (?, ?) GROUP BY warehouse_id, product_id HAVING ABS(SUM(qty)) > 0.0005 LIMIT 1').get(v.warehouse_id, v.expired_warehouse_id)
    || !!db.prepare("SELECT 1 FROM docs WHERE source = 'load' AND status = 'sent' AND to_wh = ? LIMIT 1").get(v.warehouse_id);
}
// Runs a change of the agents' prices: refused when it changes an existing 1-narx of an agent who
// holds goods; every change an agent gets is written down (their statement shows it).
export function changingPrice1(db, agentIds, actor, fn) {
  return db.transaction(() => {
    const before = new Map(agentIds.map((id) => [id, pricesFor(db, { agentId: id })]));
    const r = fn();
    const holding = new Set(db.prepare('SELECT * FROM vehicles WHERE agent_id IS NOT NULL').all().filter((v) => vehicleHolds(db, v)).map((v) => v.agent_id));
    const ins = db.prepare("INSERT INTO price_log (scope, ref_id, product_id, old_price, new_price, at, by) VALUES ('agent', ?, ?, ?, ?, ?, ?)");
    const stuck = []; const at = nowIso();
    for (const [id, old] of before) {
      const now = pricesFor(db, { agentId: id });
      for (const pid of new Set([...old.keys(), ...now.keys()])) {
        const a = old.get(pid) ?? null; const z = now.get(pid) ?? null;
        if (a === z) continue;
        if (a != null && holding.has(id)) { stuck.push(userName(db, id)); break; }
        ins.run(id, pid, a, z, at, actor ?? null);
      }
    }
    if (stuck.length) fail(`1-narxni hozir o'zgartirib bo'lmaydi: agent mashinasida yoki yo'lda mahsulot bor (${stuck.join(', ')}). Avval qolgan mahsulot omborga qaytarilsin`);
    return r;
  })();
}
export const price1Log = (db, agentId) => db.prepare("SELECT g.*, p.name AS product FROM price_log g JOIN products p ON p.id = g.product_id WHERE g.scope = 'agent' AND g.ref_id = ? ORDER BY g.at, g.id").all(agentId);

// ---------------------------------------------------------------- the company's report
// Every line the company sold to or took back from the agents, at the 1-narx.
const day5 = (at) => new Date(Date.parse(at) + 5 * 3600e3).toISOString().slice(0, 10);
export function agentTradeLines(db, { from, to, agentId = null }) {
  const args = [from, to]; if (agentId) args.push(Number(agentId));
  return db.prepare(`SELECT d.id, d.type, d.number, d.source, d.posted_at AS at, d.created_by_id, json_extract(d.meta, '$.agentDir') AS dir, json_extract(d.meta, '$.agentId') AS agent_id,
      COALESCE(u.name, u.login) AS agent, l.product_id, p.name AS product, p.unit, l.qty, COALESCE(l.price, 0) AS price, COALESCE(l.unit_cost, 0) AS unit_cost,
      (d.from_wh IN (SELECT expired_warehouse_id FROM vehicles WHERE expired_warehouse_id IS NOT NULL) OR COALESCE(json_extract(l.meta, '$.place'), '') = 'expired') AS expired
    FROM docs d JOIN doc_lines l ON l.doc_id = d.id JOIN products p ON p.id = l.product_id LEFT JOIN users u ON u.id = json_extract(d.meta, '$.agentId')
    WHERE d.status = 'posted' AND json_extract(d.meta, '$.agentDir') IS NOT NULL AND date(d.posted_at, '+5 hours') BETWEEN ? AND ? ${agentId ? "AND json_extract(d.meta, '$.agentId') = ?" : ''}
    ORDER BY d.posted_at, d.id, l.sort`).all(...args).map((x) => ({ ...x, expired: !!x.expired, day: day5(x.at) }));
}
// group: agent | product | day. Sold, taken back (clean / expired), the cost and the profit.
export function agentTrade(db, { from, to, agentId = null, group = 'agent' }) {
  const g = ['agent', 'product', 'day'].includes(group) ? group : 'agent';
  const map = new Map();
  for (const l of agentTradeLines(db, { from, to, agentId })) {
    const [key, label] = { agent: [l.agent_id, l.agent], product: [l.product_id, l.product], day: [l.day, l.day] }[g];
    const r = map.get(key) ?? { key, label, unit: g === 'product' ? l.unit : null, sale_qty: 0, sale: 0, ret_qty: 0, ret: 0, exp_qty: 0, exp: 0, cogs: 0 };
    const sum = l.qty * l.price; const cost = l.qty * l.unit_cost;
    if (l.dir === 'sale') { r.sale_qty += l.qty; r.sale += sum; r.cogs += cost; } else {
      r[l.expired ? 'exp_qty' : 'ret_qty'] += l.qty; r[l.expired ? 'exp' : 'ret'] += sum; r.cogs -= cost;
    }
    map.set(key, r);
  }
  const Q = ['sale_qty', 'ret_qty', 'exp_qty']; const M = ['sale', 'ret', 'exp', 'cogs'];
  const rows = [...map.values()].map((r) => {
    const x = { ...r }; for (const k of Q) x[k] = r3(x[k]); for (const k of M) x[k] = r2(x[k]);
    return { ...x, net: r2(x.sale - x.ret - x.exp), profit: r2(x.sale - x.ret - x.exp - x.cogs) };
  }).sort((a, b) => (g === 'day' ? String(a.key).localeCompare(String(b.key)) : b.net - a.net));
  const total = Object.fromEntries([...Q, ...M, 'net', 'profit'].map((k) => [k, r2(rows.reduce((a, r) => a + r[k], 0))]));
  return { from, to, group: g, rows, total };
}
