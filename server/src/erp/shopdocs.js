// The documents of an agent in a shop — return, sale, payment — used by a visit
// (tashrif, source 'visit') and by the ordinary actions (source 'direct'), and how such a
// document is cancelled. Every function runs inside the caller's transaction.
// These are the agent's own dealings at the 2-narx: they change the shop's debt to the agent
// and the agent's goods and money, never the company's profit and loss (agentacc.js). Each line
// keeps the agent's 1-narx of the moment (price1) for the agent's own profit.
import { StockError, addIn, cancelDocTx, getDoc, nextNumber, r2, r3, takeOut } from './stock.js';
import { ensureAgentCashbox, priceFor } from './sales.js';
import { needCash } from './cashlimit.js';
import { heldCash } from './agentexp.js';
import { priceAllowed } from './prices.js';
import { agentParty, price1, undoAgentReturn } from './agentacc.js';

const fail = (msg) => { throw new StockError(msg); };
const nowIso = () => new Date().toISOString();
export const pname = (db, id) => db.prepare('SELECT name FROM products WHERE id = ?').get(id)?.name ?? `#${id}`;
const methodId = (db, name) => db.prepare('SELECT id FROM payment_methods WHERE name = ?').get(name)?.id ?? null;
const mainBox = (db) => db.prepare('SELECT id FROM cashboxes WHERE is_main = 1 AND active = 1 ORDER BY id LIMIT 1').get()?.id;

// The vehicle's warehouse for expired returns (made once, next to the vehicle).
export function expiredWarehouse(db, v) {
  if (v.expired_warehouse_id && db.prepare('SELECT 1 FROM warehouses WHERE id = ?').get(v.expired_warehouse_id)) return v.expired_warehouse_id;
  const id = Number(db.prepare("INSERT INTO warehouses (name, kind, allow_negative, warn_negative) VALUES (?, 'vehicle', 0, 1)").run(`Mashina: ${v.name} (muddati o'tgan)`).lastInsertRowid);
  db.prepare('UPDATE vehicles SET expired_warehouse_id = ? WHERE id = ?').run(id, v.id);
  if (v.agent_id) db.prepare('INSERT OR IGNORE INTO warehouse_keepers (warehouse_id, user_id) VALUES (?, ?)').run(id, v.agent_id);
  return id;
}

const saleLines = (db, docId) => {
  const out = {};
  for (const l of db.prepare('SELECT product_id, qty, price, unit_cost FROM doc_lines WHERE doc_id = ?').all(docId)) {
    const cur = out[l.product_id] ?? { qty: 0, price: l.price, unit_cost: l.unit_cost };
    cur.qty = r3(cur.qty + l.qty);
    out[l.product_id] = cur;
  }
  return out;
};
// What the shop bought in its last finished visit: the limit of the next visit's return.
// Ordinary sales and earlier visits never count. A cancelled visit (finished or not) is passed
// over: the one before it counts. {} = that visit had no sale (limit 0), null = no visit yet.
export function lastVisitSale(db, customerId) {
  const v = db.prepare("SELECT sale_doc FROM sales_visits WHERE customer_id = ? AND status = 'done' ORDER BY day DESC, id DESC LIMIT 1").get(customerId);
  if (!v) return null;
  return v.sale_doc ? saleLines(db, v.sale_doc) : {};
}
// What a returned product was last sold to the shop at: its cost; its price only when the
// product is no longer on sale there.
function lastSold(db, customerId, pid) {
  return db.prepare(`SELECT l.price, l.unit_cost FROM doc_lines l JOIN docs d ON d.id = l.doc_id
    WHERE d.type = 'sale' AND d.status = 'posted' AND d.customer_id = ? AND l.product_id = ? ORDER BY d.doc_date DESC, d.id DESC LIMIT 1`).get(customerId, pid) ?? null;
}

// { productId → qty } of the request's lines
export const qtyLines = (db, lines, what) => {
  const m = new Map();
  for (const l of Array.isArray(lines) ? lines : []) {
    const pid = Number(l?.productId);
    if (!db.prepare("SELECT 1 FROM products WHERE id = ? AND kind <> 'milk'").get(pid)) fail('Mahsulot topilmadi');
    const q = r3(Number(l.qty));
    if (!Number.isFinite(q) || q < 0) fail(`${what}: "${pname(db, pid)}" miqdori noto'g'ri`);
    if (q > 0) m.set(pid, r3((m.get(pid) ?? 0) + q));
  }
  return m;
};
export function payOf(p) {
  const pay = Object.fromEntries(['cash', 'card', 'bank'].map((k) => [k, r2(Number(p?.[k] ?? 0))]));
  if (Object.values(pay).some((x) => !Number.isFinite(x) || x < 0)) fail("To'lov summasi noto'g'ri");
  return { ...pay, sum: r2(pay.cash + pay.card + pay.bank), note: String(p?.note ?? '').trim().slice(0, 300) || null };
}
// The prices the agent saw when the action was made: the shop was told them, so they stay when
// the action arrives after a change. Only inside the range of today.
export const seenPrices = (lines) => new Map((Array.isArray(lines) ? lines : []).filter((l) => Number(l?.price) > 0).map((l) => [Number(l.productId), r2(Number(l.price))]));
const seenOr = (db, shopId, pid, seen, now) => {
  const v = seen?.get(pid);
  if (v == null || now == null || Math.abs(v - now) < 0.005) return now;
  if (!priceAllowed(db, shopId, pid, v)) fail(`"${pname(db, pid)}": ${v} narxi endi ruxsat etilmagan (hozirgi narx ${now})`);
  return v;
};
// The shop's price of every sold product (fails when one is not on sale there)
export function salePrices(db, shopId, sale, seen) {
  return Object.fromEntries([...sale.keys()].map((pid) => {
    const pr = priceFor(db, pid, { customerId: shopId });
    if (!pr) fail(`"${pname(db, pid)}": narx belgilanmagan (Agent → Narxlar)`);
    return [pid, seenOr(db, shopId, pid, seen, pr.price)];
  }));
}

// c = { source, shop, vehicle, agentId, actor, userId, at, day }
function newDoc(db, c, { uuid, type, fromWh = null, toWh = null, note }) {
  const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, to_wh, customer_id, source, note, created_by, created_by_id)
    VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?)`).run(uuid, type, nextNumber(db, type), c.at, fromWh, toWh, c.shop.id, c.source, note, c.actor, c.userId).lastInsertRowid);
  return getDoc(db, id);
}
function finish(db, c, docId, figures) {
  const meta = { ...figures, agentId: c.agentId, vehicleId: c.vehicle?.id ?? null, day: c.day };
  db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ?, meta = ? WHERE id = ?").run(c.actor, nowIso(), JSON.stringify(meta), docId);
  return { id: docId, sum: figures.sum };
}
const party = (db, c, kind, amount, docId, note) => db.prepare("INSERT INTO party_entries (party_type, party_id, amount, kind, doc_id, note, at) VALUES ('customer', ?, ?, ?, ?, ?, ?)").run(c.shop.id, amount, kind, docId, note, c.at);

export function postReturn(db, c, uuid, returns) {
  const ew = expiredWarehouse(db, c.vehicle);
  const d = newDoc(db, c, { uuid, type: 'return', toWh: ew, note: `Qaytarish: ${c.shop.name}` });
  const ctx = { doc: d, at: c.at, touched: new Set() };
  let sum = 0; let i = 0;
  for (const [pid, q] of returns) {
    const ls = lastSold(db, c.shop.id, pid);
    // goods that went off sale since are still taken back at what they were sold for; never sold and not on sale: refused
    const now = priceFor(db, pid, { customerId: c.shop.id })?.price ?? ls?.price;
    if (now == null) fail(`"${pname(db, pid)}": narx belgilanmagan (Agent → Narxlar)`);
    const price = seenOr(db, c.shop.id, pid, c.seen, now); // the shop's price now, or as the agent saw it
    const unit = ls?.unit_cost ?? db.prepare('SELECT unit_cost FROM lots WHERE product_id = ? ORDER BY id DESC LIMIT 1').get(pid)?.unit_cost ?? 0;
    const lineId = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, unit_cost, price, price1, meta, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(d.id, pid, q, unit, price, price1(db, c.agentId, pid), JSON.stringify({ expired: true }), i).lastInsertRowid);
    const lotId = addIn(db, ctx, { productId: pid, h: { warehouseId: ew }, qty: q, cost: r2(q * unit), lineId, kind: 'return', lot: { unitCost: unit, seq: ++i } });
    db.prepare("UPDATE lots SET status = 'expired' WHERE id = ?").run(lotId);
    sum += q * price;
  }
  sum = r2(sum);
  if (sum) party(db, c, 'return', -sum, d.id, "Muddati o'tgan qaytarish");
  return finish(db, c, d.id, { sum });
}
export function postSale(db, c, uuid, sale, prices) {
  const d = newDoc(db, c, { uuid, type: 'sale', fromWh: c.vehicle.warehouse_id, note: `Sotuv: ${c.shop.name}` });
  const ctx = { doc: d, at: c.at, touched: new Set() };
  let sum = 0; let i = 0;
  for (const [pid, q] of sale) {
    const lineId = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, price, price1, sort) VALUES (?, ?, ?, ?, ?, ?)').run(d.id, pid, q, prices[pid], price1(db, c.agentId, pid), i++).lastInsertRowid);
    const k = takeOut(db, ctx, { productId: pid, h: { warehouseId: c.vehicle.warehouse_id }, qty: q, lineId, kind: 'sale' }).reduce((a, t) => a + t.cost, 0);
    db.prepare('UPDATE doc_lines SET unit_cost = ? WHERE id = ?').run(k / q, lineId);
    sum += q * prices[pid];
  }
  sum = r2(sum);
  party(db, c, 'sale', sum, d.id, 'Sotuv');
  return finish(db, c, d.id, { sum });
}
// cash → the agent's cashbox at once; card / bank (2026-12-22) wait for the leader (shop_noncash):
// accepted, they go to the main cashbox, off the shop's debt and off the agent's own debt
const putCash = (db, docId, box, amount, m, note, at) => { if (amount > 0) db.prepare("INSERT INTO cash_entries (cashbox_id, amount, method_id, doc_id, kind, note, at) VALUES (?, ?, ?, ?, 'shop_payment', ?, ?)").run(box, amount, methodId(db, m), docId, note, at); };
const payNote = (note) => (note ? `To'lov · ${note}` : "To'lov");
export function postPayment(db, c, uuid, pay) {
  const d = newDoc(db, c, { uuid, type: 'payment', note: `To'lov: ${c.shop.name}` });
  putCash(db, d.id, ensureAgentCashbox(db, c.agentId), pay.cash, 'Naqd', c.shop.name, c.at);
  if (pay.cash > 0) party(db, c, 'payment', -pay.cash, d.id, payNote(pay.note));
  const wait = r2(pay.card + pay.bank) > 0;
  if (wait) db.prepare('INSERT INTO shop_noncash (doc_id, agent_id, customer_id, card, bank, at) VALUES (?, ?, ?, ?, ?, ?)').run(d.id, c.agentId, c.shop.id, pay.card, pay.bank, c.at);
  return finish(db, c, d.id, wait ? { ...pay, wait: true } : pay);
}
const ncRow = (db, r) => (r ? { ...r, sum: r2(r.card + r.bank), shop: db.prepare('SELECT name FROM customers WHERE id = ?').get(r.customer_id)?.name ?? null,
  agent: db.prepare('SELECT name FROM users WHERE id = ?').get(r.agent_id)?.name ?? null, number: getDoc(db, r.doc_id)?.number ?? null, note: JSON.parse(getDoc(db, r.doc_id)?.meta || '{}').note ?? null } : null);
export function listNoncash(db, { status, agentId, from, to } = {}) {
  const w = []; const a = [];
  if (status) { w.push('status = ?'); a.push(status); }
  if (agentId) { w.push('agent_id = ?'); a.push(Number(agentId)); }
  if (from) { w.push('at >= ?'); a.push(from); }
  if (to) { w.push('at < ?'); a.push(`${to}T99`); }
  return db.prepare(`SELECT * FROM shop_noncash ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY id DESC LIMIT 300`).all(...a).map((r) => ncRow(db, r));
}
// the leader accepts (the money is in the account) or rejects (the shop's debt stays) a card / bank payment
export function decideNoncash(db, id, ok, reason, { actor }) {
  return db.transaction(() => {
    const r = db.prepare('SELECT * FROM shop_noncash WHERE id = ?').get(id);
    if (!r) fail("To'lov topilmadi");
    if (r.status !== 'sent') fail(r.status === 'accepted' ? 'Allaqachon qabul qilingan' : r.status === 'rejected' ? 'Allaqachon rad etilgan' : "To'lov bekor qilingan");
    const d = getDoc(db, r.doc_id);
    if (d?.status !== 'posted') fail("To'lov bekor qilingan");
    const now = nowIso(); const m = JSON.parse(d.meta || '{}'); const sum = r2(r.card + r.bank);
    if (ok) {
      const shop = db.prepare('SELECT id, name FROM customers WHERE id = ?').get(r.customer_id);
      putCash(db, d.id, mainBox(db), r.card, 'Karta', shop.name, now);
      putCash(db, d.id, mainBox(db), r.bank, "O'tkazma", shop.name, now);
      party(db, { shop, at: r.at }, 'payment', -sum, d.id, `${payNote(m.note)} (naqdsiz)`);
      agentParty(db, r.agent_id, -sum, 'shop_payment', d.id, shop.name, r.at);
      m.wait = false;
    } else {
      const why = String(reason ?? '').trim();
      if (!why) fail('Rad etish sababini yozing');
      m.rejected = { card: m.card, bank: m.bank, reason: why.slice(0, 300) }; m.card = 0; m.bank = 0; m.sum = r2(m.cash ?? 0); m.wait = false;
      db.prepare('UPDATE shop_noncash SET reject_reason = ? WHERE id = ?').run(why.slice(0, 300), id);
    }
    db.prepare('UPDATE docs SET meta = ? WHERE id = ?').run(JSON.stringify(m), d.id);
    db.prepare('UPDATE shop_noncash SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?').run(ok ? 'accepted' : 'rejected', actor, now, id);
    return ncRow(db, db.prepare('SELECT * FROM shop_noncash WHERE id = ?').get(id));
  })();
}

// ---------------------------------------------------------------- cancelling
// Goods were sent back to the warehouse after this document: from then on only the leader
// may cancel it. (A later hand-over's documents have greater ids.)
export function dayClosedAfter(db, agentId, docId) {
  return db.prepare("SELECT doc_ids FROM sales_evenings WHERE agent_id = ? AND status <> 'rejected'").all(agentId).some((e) => {
    const ids = JSON.parse(e.doc_ids || '[]');
    return ids.some((id) => id > docId && !['rejected', 'cancelled'].includes(getDoc(db, id)?.status));
  });
}
// Reverse one shop document: goods go back into the agent's vehicle, money leaves the
// agent's cashbox, a return's goods leave the vehicle. leader: what is no longer with the
// agent (returned goods already in the warehouse, cash already handed over) is taken from
// the warehouse / the main cashbox.
export function cancelShopDoc(db, d, { agentId, actor, reason, leader }) {
  const at = nowIso();
  if (d.type === 'payment') {
    const m = JSON.parse(d.meta || '{}');
    const naqd = methodId(db, 'Naqd'); const box = ensureAgentCashbox(db, agentId); const main = mainBox(db);
    const nc = db.prepare('SELECT * FROM shop_noncash WHERE doc_id = ?').get(d.id);
    // card / bank not accepted yet: never in the main cashbox, nothing to take back
    if (!nc || nc.status === 'accepted') for (const [k, name] of [['card', 'Karta'], ['bank', "O'tkazma"]]) if (m[k] > 0) needCash(db, main, methodId(db, name), m[k], " — to'lovni bekor qilib bo'lmaydi");
    if (nc?.status === 'sent') db.prepare("UPDATE shop_noncash SET status = 'cancelled', decided_by = ?, decided_at = ? WHERE id = ?").run(actor, at, nc.id);
    const left = r2(db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ?').get(box).a - heldCash(db, agentId));
    const short = r2((m.cash ?? 0) - Math.max(0, left));
    if (m.cash > 0 && short > 0.005) {
      if (!leader) fail("Bu pul kassaga topshirilgan — to'lovni endi faqat rahbar bekor qiladi");
      needCash(db, main, naqd, short, " — to'lovni bekor qilib bo'lmaydi");
    }
    cancelDocTx(db, d, actor, reason);
    if (m.cash > 0 && short > 0.005) {
      const ins = db.prepare("INSERT INTO cash_entries (cashbox_id, amount, method_id, doc_id, kind, note, at) VALUES (?, ?, ?, ?, 'reversal', ?, ?)");
      ins.run(main, -short, naqd, d.id, "Bekor qilingan to'lov: pul kassaga topshirilgan edi", at);
      ins.run(box, short, naqd, d.id, "Bekor qilingan to'lov: asosiy kassadan", at);
      agentParty(db, agentId, short, 'cash_back', d.id, "Bekor qilingan to'lov", at);
    }
    return;
  }
  if (d.type !== 'return' || !leader) { cancelDocTx(db, d, actor, reason); return; }
  if (db.prepare("SELECT 1 FROM docs WHERE source = 'evening' AND status = 'sent' AND from_wh = ?").get(d.to_wh)) fail('Avval agentning omborga qaytarishini qabul qiling yoki rad eting');
  cancelDocTx(db, d, actor, reason, { force: true });
  const moves = [];
  for (const x of db.prepare('SELECT DISTINCT product_id, lot_id FROM stock_moves WHERE doc_id = ?').all(d.id)) {
    const here = db.prepare('SELECT ROUND(COALESCE(SUM(qty), 0), 3) q, ROUND(COALESCE(SUM(cost), 0), 2) c FROM stock_moves WHERE warehouse_id = ? AND product_id = ? AND lot_id IS ?').get(d.to_wh, x.product_id, x.lot_id);
    let need = r3(-here.q);
    if (need <= 0.0005) continue;
    const unit = here.c / here.q;
    for (const p of db.prepare(`SELECT m.warehouse_id wh, ROUND(SUM(m.qty), 3) q FROM stock_moves m JOIN warehouses w ON w.id = m.warehouse_id
      WHERE m.product_id = ? AND m.lot_id IS ? AND w.kind <> 'vehicle' GROUP BY m.warehouse_id HAVING SUM(m.qty) > 0.0005 ORDER BY q DESC`).all(x.product_id, x.lot_id)) {
      const q = Math.min(need, p.q);
      if (q <= 0.0005) break;
      moves.push({ productId: x.product_id, lotId: x.lot_id, from: p.wh, to: d.to_wh, qty: q, unitCost: unit });
      need = r3(need - q);
    }
    if (need > 0.0005) fail(`Bekor qilib bo'lmaydi: qaytgan "${pname(db, x.product_id)}" omborda ham qolmagan (ishlatilgan yoki hisobdan chiqarilgan)`);
  }
  undoAgentReturn(db, { agentId, moves, actor, note: "Do'kon qaytarishi bekor qilindi" });
}
