// Oddiy sotuv (POS, on the monoblock): selling from the warehouse straight to a
// customer, and taking goods back.
// - Customer (mijoz) = a person (shaxs), optional; needed to sell on credit. Their
//   balance: positive = they owe us.
// - Price: the "Oddiy sotuv" price (scope 'r'), else the base price.
// - Goods leave each product's own warehouse (FIFO lots); revenue and cost of goods
//   go to profit and loss.
// - Money: cash → the cashbox set in Savdo sozlamalari (Seh kassa by default), card / bank → the main cashbox,
//   "Qarzdorlik" → the customer's balance (a customer must be chosen). Several
//   payment methods in one sale.
// - Return: "Toza" → back to its own warehouse (status Yangi), "Muddati o'tgan" →
//   the Vozvrat ombori (status Muddati o'tgan). With a customer the money comes off
//   their balance; without one it is paid back from the cashboxes.
import { randomUUID } from 'node:crypto';
import { StockError, addIn, cancelDocTx, getDoc, lastUnitCost, nextNumber, pnl, productBalance, r2, r3, takeOut } from './stock.js';
import { returnsWarehouse } from './evening.js';
import { posReceiptHtml } from './loads.js';
import { priceFor, priceableProducts, pricesFor } from './prices.js';
import { memberChanged, pickCounterparty } from './counterparties.js';
import { getSetting } from '../settings.js';
import { saleWarehouse } from './production.js';

const fail = (msg) => { throw new StockError(msg); };
const nowIso = () => new Date().toISOString();
const J = (v) => { try { return v ? JSON.parse(v) : {}; } catch { return {}; } };
export const METHODS = { cash: 'Naqd', card: 'Karta', bank: 'Bank', debt: 'Qarzdorlik' };

// ---------------------------------------------------------------- customers (persons)
export const personBalance = (db, id) => {
  const p = db.prepare('SELECT opening_balance FROM persons WHERE id = ?').get(id);
  return p ? r2(p.opening_balance + db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM party_entries WHERE party_type = 'person' AND party_id = ?").get(id).a) : 0;
};
export function listPersons(db, { q, limit = 50, all = false } = {}) {
  const where = [all ? '1 = 1' : 'active = 1']; const args = [];
  if (q) { where.push('(name LIKE ? OR phone LIKE ?)'); args.push(`%${q}%`, `%${String(q).replace(/[^\d]/g, '') || q}%`); }
  return db.prepare(`SELECT id, name, phone, note, active, created_at, cp_id,
      (SELECT MAX(d.doc_date) FROM docs d WHERE d.person_id = persons.id AND d.source = 'pos' AND d.status = 'posted') AS last_at
    FROM persons WHERE ${where.join(' AND ')} ORDER BY active DESC, name LIMIT ?`).all(...args, limit)
    .map((p) => ({ ...p, balance: personBalance(db, p.id) }));
}
export function savePerson(db, id, b) {
  const name = String(b?.name ?? '').trim().slice(0, 120);
  if (!name && !(b?.cpId && !id)) fail('Mijoz ismini yozing');
  const phone = b.phone ? String(b.phone).replace(/[^\d+]/g, '').slice(0, 20) || null : null;
  if (phone && db.prepare('SELECT 1 FROM persons WHERE phone = ? AND id <> ?').get(phone, id ?? 0)) fail('Bu telefon raqamli mijoz bor');
  // everyone at the till is just a customer (who is staff / a supplier comes with "Kontragentlar")
  if (!id && b.cpId) {
    const cp = pickCounterparty(db, b.cpId, 'person');
    return Number(db.prepare('INSERT INTO persons (name, phone, note, cp_id) VALUES (?, ?, ?, ?)').run(cp.name, cp.phone, b.note ?? null, cp.id).lastInsertRowid);
  }
  if (id) {
    if (!db.prepare('SELECT 1 FROM persons WHERE id = ?').get(id)) fail('Mijoz topilmadi');
    db.prepare('UPDATE persons SET name = ?, phone = ?, note = ?, active = COALESCE(?, active) WHERE id = ?')
      .run(name, phone, b.note ?? null, b.active == null ? null : Number(!!b.active), id);
    memberChanged(db, 'person', id);
    return id;
  }
  return Number(db.prepare('INSERT INTO persons (name, phone, note) VALUES (?, ?, ?)').run(name, phone, b.note ?? null).lastInsertRowid);
}
// One customer: balance, and what they bought / returned at the till (the statement).
export function personDetail(db, id) {
  const p = db.prepare('SELECT id, name, phone, note, active, created_at, opening_balance FROM persons WHERE id = ?').get(id);
  if (!p) return null;
  const docs = db.prepare("SELECT id FROM docs WHERE person_id = ? AND source = 'pos' ORDER BY doc_date DESC, id DESC LIMIT 500").all(id).map((r) => posDoc(db, r.id));
  let run = p.opening_balance;
  const entries = db.prepare(`SELECT e.amount, e.kind, e.at, e.doc_id, d.type, d.number FROM party_entries e LEFT JOIN docs d ON d.id = e.doc_id
    WHERE e.party_type = 'person' AND e.party_id = ? ORDER BY e.at, e.id`).all(id)
    .map((e) => { run = r2(run + e.amount); return { ...e, label: e.type ? `${e.type === 'sale' ? 'S' : e.type === 'return' ? 'Q' : e.type}-${e.number}` : null, balance: run }; });
  return { ...p, balance: personBalance(db, id), docs, entries: entries.reverse(),
    totals: { sales: r2(docs.filter((d) => d.type === 'sale' && d.status === 'posted').reduce((a, d) => a + d.total, 0)),
      returns: r2(docs.filter((d) => d.type === 'return' && d.status === 'posted').reduce((a, d) => a + d.total, 0)) } };
}

// ---------------------------------------------------------------- what can be sold
// The price for the buyer chosen at the till (their price type), else "Tanlanmagan mijozlar".
export const posPrice = (db, productId, personId = null) => priceFor(db, productId, personId ? { personId } : {})?.price ?? null;
export function posProducts(db, { personId = null } = {}) {
  const prices = pricesFor(db, personId ? { personId: Number(personId) } : {});
  return priceableProducts(db).filter((p) => prices.has(p.id))
    .map((p) => {
      const wh = saleWarehouse(db, p.id);
      return { ...p, price: prices.get(p.id), stock: wh ? r3(productBalance(db, { warehouseId: wh }, p.id)) : 0, has_warehouse: !!wh };
    }).filter((p) => p.has_warehouse);
}

// ---------------------------------------------------------------- money helpers
const seh = (db) => db.prepare("SELECT id FROM cashboxes WHERE kind = 'seh' AND active = 1 ORDER BY id LIMIT 1").get()?.id;
const mainBox = (db) => db.prepare('SELECT id FROM cashboxes WHERE is_main = 1 AND active = 1 ORDER BY id LIMIT 1').get()?.id;
const methodId = (db, name) => db.prepare('SELECT id FROM payment_methods WHERE name = ?').get(name)?.id ?? null;
// Cash goes to the cashbox set in Savdo sozlamalari (pos_cashbox; Seh kassa by default);
// card and transfer go to the main cashbox.
export const posCashbox = (db) => {
  const set = Number(getSetting(db, 'pos_cashbox'));
  return (set && db.prepare("SELECT id FROM cashboxes WHERE id = ? AND active = 1 AND COALESCE(kind, '') <> 'agent'").get(set)?.id) || seh(db) || mainBox(db);
};
const boxFor = (db, m) => (m === 'cash' ? posCashbox(db) : mainBox(db));
const methodRow = (db, m) => methodId(db, m === 'cash' ? 'Naqd' : m === 'card' ? 'Karta' : "O'tkazma");
const cashBal = (db, id) => r2(db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ?').get(id).a);
function cleanPayments(list) {
  const out = {};
  for (const x of Array.isArray(list) ? list : []) {
    if (!METHODS[x?.method]) fail("To'lov turi noto'g'ri");
    const a = r2(Number(x.amount) || 0);
    if (a < 0) fail("Summa noto'g'ri");
    if (a > 0) out[x.method] = r2((out[x.method] ?? 0) + a);
  }
  return out;
}
function cleanLines(db, lines) {
  const m = new Map();
  for (const l of Array.isArray(lines) ? lines : []) {
    const p = db.prepare("SELECT * FROM products WHERE id = ? AND kind <> 'milk'").get(Number(l?.productId));
    if (!p) fail('Mahsulot topilmadi');
    const q = r3(Number(l.qty));
    if (!(q > 0)) fail(`"${p.name}": miqdor noto'g'ri`);
    const cur = m.get(p.id) ?? { p, qty: 0 };
    cur.qty = r3(cur.qty + q);
    m.set(p.id, cur);
  }
  if (!m.size) fail("Savat bo'sh");
  return [...m.values()];
}
function newDoc(db, type, { uuid, actor, userId, personId, note }) {
  const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, person_id, source, note, created_by, created_by_id)
    VALUES (?, ?, ?, 'draft', ?, ?, 'pos', ?, ?, ?)`).run(uuid, type, nextNumber(db, type), nowIso(), personId ?? null, note ?? null, actor, userId).lastInsertRowid);
  const doc = getDoc(db, id);
  return { doc, ctx: { doc, at: nowIso(), touched: new Set() } };
}
const personOf = (db, id) => {
  if (!id) return null;
  const p = db.prepare('SELECT * FROM persons WHERE id = ? AND active = 1').get(Number(id));
  if (!p) fail('Mijoz topilmadi');
  return p;
};

// ---------------------------------------------------------------- sale
export function posSale(db, b, { actor, userId }) {
  const uuid = String(b?.uuid || randomUUID()).slice(0, 80);
  const ex = db.prepare('SELECT id FROM docs WHERE uuid = ?').get(uuid);
  if (ex) return posDoc(db, ex.id);
  const person = personOf(db, b.personId);
  const lines = cleanLines(db, b.lines).map((l) => {
    const price = posPrice(db, l.p.id, person?.id);
    if (price == null) fail(`"${l.p.name}": bu mijozga sotuvda yo'q yoki narx belgilanmagan (Savdo → Narxlar)`);
    const wh = saleWarehouse(db, l.p.id);
    if (!wh) fail(`"${l.p.name}": ombori yo'q`);
    return { ...l, price, wh };
  });
  const total = r2(lines.reduce((a, l) => a + l.qty * l.price, 0));
  const pay = cleanPayments(b.payments);
  const paid = r2(Object.values(pay).reduce((a, x) => a + x, 0));
  if (pay.debt && !person) fail('Qarzga sotish uchun mijozni tanlang');
  if (Math.abs(paid - total) > 0.005) fail(`To'lov jami summaga teng bo'lishi kerak: ${total} (kiritildi ${paid})`);
  return db.transaction(() => {
    const { doc, ctx } = newDoc(db, 'sale', { uuid, actor, userId, personId: person?.id, note: b.note });
    const before = person ? personBalance(db, person.id) : null;
    let cost = 0;
    lines.forEach((l, i) => {
      const lid = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, price, meta, sort) VALUES (?, ?, ?, ?, ?, ?)')
        .run(doc.id, l.p.id, l.qty, l.price, JSON.stringify({ warehouseId: l.wh }), i).lastInsertRowid);
      const c = r2(takeOut(db, ctx, { productId: l.p.id, h: { warehouseId: l.wh }, qty: l.qty, lineId: lid, kind: 'sale' }).reduce((a, t) => a + t.cost, 0));
      db.prepare('UPDATE doc_lines SET unit_cost = ? WHERE id = ?').run(c / l.qty, lid);
      cost += c;
    });
    pnl(db, ctx, 'sales_revenue', total, 'Oddiy sotuv');
    pnl(db, ctx, 'cogs', r2(cost), 'Oddiy sotuv');
    for (const [m, a] of Object.entries(pay)) {
      if (m === 'debt') continue;
      db.prepare("INSERT INTO cash_entries (cashbox_id, amount, method_id, doc_id, kind, note, at) VALUES (?, ?, ?, ?, 'pos_sale', ?, ?)").run(boxFor(db, m), a, methodRow(db, m), doc.id, person?.name ?? 'Oddiy sotuv', ctx.at);
    }
    if (pay.debt) db.prepare("INSERT INTO party_entries (party_type, party_id, amount, kind, doc_id, at) VALUES ('person', ?, ?, 'sale', ?, ?)").run(person.id, pay.debt, doc.id, ctx.at);
    db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ?, meta = ? WHERE id = ?").run(actor, nowIso(),
      JSON.stringify({ total, payments: pay, person: person?.name ?? null, balance_before: before, balance_after: person ? personBalance(db, person.id) : null }), doc.id);
    return posDoc(db, doc.id);
  })();
}

// ---------------------------------------------------------------- return
export function posReturn(db, b, { actor, userId }) {
  const uuid = String(b?.uuid || randomUUID()).slice(0, 80);
  const ex = db.prepare('SELECT id FROM docs WHERE uuid = ?').get(uuid);
  if (ex) return posDoc(db, ex.id);
  const person = personOf(db, b.personId);
  const kind = b.kind === 'expired' ? 'expired' : b.kind === 'clean' ? 'clean' : fail('Qaytarish turini tanlang: Toza yoki Muddati o\'tgan');
  const ret = returnsWarehouse(db);
  const lines = cleanLines(db, b.lines).map((l) => {
    const price = posPrice(db, l.p.id, person?.id);
    if (price == null) fail(`"${l.p.name}": narx belgilanmagan`);
    const wh = kind === 'clean' ? saleWarehouse(db, l.p.id) : ret;
    if (!wh) fail(`"${l.p.name}": qaytadigan ombor topilmadi`);
    return { ...l, price, wh };
  });
  const total = r2(lines.reduce((a, l) => a + l.qty * l.price, 0));
  // with a customer: off their balance; without: paid back from the cashboxes
  let refunds = {};
  if (!person) {
    refunds = cleanPayments(b.payments);
    if (refunds.debt) fail('Mijoz tanlanmagan — qarzdan ayirib bo\'lmaydi');
    const sum = r2(Object.values(refunds).reduce((a, x) => a + x, 0));
    if (Math.abs(sum - total) > 0.005) fail(`Qaytariladigan pul jami summaga teng bo'lishi kerak: ${total} (kiritildi ${sum})`);
    for (const [m, a] of Object.entries(refunds)) {
      const box = boxFor(db, m);
      if (cashBal(db, box) < a - 0.005) fail(`Kassada yetarli pul yo'q (${cashBal(db, box)})`);
    }
  }
  return db.transaction(() => {
    const { doc, ctx } = newDoc(db, 'return', { uuid, actor, userId, personId: person?.id, note: kind === 'expired' ? "Muddati o'tgan" : 'Toza' });
    const before = person ? personBalance(db, person.id) : null;
    let cost = 0;
    lines.forEach((l, i) => {
      const unit = lastUnitCost(db, l.p.id);
      const lid = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, price, unit_cost, meta, sort) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(doc.id, l.p.id, l.qty, l.price, unit, JSON.stringify({ warehouseId: l.wh, kind }), i).lastInsertRowid);
      const lotId = addIn(db, ctx, { productId: l.p.id, h: { warehouseId: l.wh }, qty: l.qty, cost: r2(l.qty * unit), lineId: lid, kind: 'return', lot: { unitCost: unit, seq: i + 1 } });
      if (kind === 'expired') db.prepare("UPDATE lots SET status = 'expired' WHERE id = ?").run(lotId);
      cost += l.qty * unit;
    });
    pnl(db, ctx, 'sales_revenue', -total, 'Oddiy sotuvdan qaytarish');
    pnl(db, ctx, 'cogs', -r2(cost), 'Oddiy sotuvdan qaytarish');
    if (person) db.prepare("INSERT INTO party_entries (party_type, party_id, amount, kind, doc_id, at) VALUES ('person', ?, ?, 'return', ?, ?)").run(person.id, -total, doc.id, ctx.at);
    for (const [m, a] of Object.entries(refunds)) {
      db.prepare("INSERT INTO cash_entries (cashbox_id, amount, method_id, doc_id, kind, note, at) VALUES (?, ?, ?, ?, 'pos_return', ?, ?)").run(boxFor(db, m), -a, methodRow(db, m), doc.id, 'Oddiy sotuvdan qaytarish', ctx.at);
    }
    db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ?, meta = ? WHERE id = ?").run(actor, nowIso(),
      JSON.stringify({ total, kind, refunds, person: person?.name ?? null, balance_before: before, balance_after: person ? personBalance(db, person.id) : null }), doc.id);
    return posDoc(db, doc.id);
  })();
}

// ---------------------------------------------------------------- reading and the receipt
export function posDoc(db, id) {
  const d = getDoc(db, id);
  if (!d || d.source !== 'pos') return null;
  const m = J(d.meta);
  const person = d.person_id ? db.prepare('SELECT id, name, phone FROM persons WHERE id = ?').get(d.person_id) : null;
  const lines = db.prepare(`SELECT l.product_id, p.name AS product, p.unit, l.qty, l.price FROM doc_lines l JOIN products p ON p.id = l.product_id WHERE l.doc_id = ? ORDER BY l.sort, l.id`).all(id)
    .map((l) => ({ ...l, sum: r2(l.qty * l.price) }));
  return { id: d.id, type: d.type, label: `${d.type === 'sale' ? 'S' : 'Q'}-${d.number}`, number: d.number, status: d.status, doc_date: d.doc_date, created_by: d.created_by, created_by_id: d.created_by_id,
    seller: d.created_by_id ? db.prepare('SELECT COALESCE(name, login) n FROM users WHERE id = ?').get(d.created_by_id)?.n : null,
    cancelled_by: d.cancelled_by, cancelled_at: d.cancelled_at, cancel_reason: d.cancel_reason,
    person, total: m.total ?? 0, payments: m.payments ?? null, refunds: m.refunds ?? null, kind: m.kind ?? null, balance_before: m.balance_before, balance_after: m.balance_after, lines };
}
// The sales history of the monoblock (ordinary sales only — agents' sales are not here).
export function listPosDocs(db, { type = 'sale', q, from, to, userId = null, limit = 300 } = {}) {
  const where = ["d.source = 'pos'", 'd.type = ?']; const args = [type === 'return' ? 'return' : 'sale'];
  if (userId) { where.push('d.created_by_id = ?'); args.push(userId); }
  if (from) { where.push("date(d.doc_date, '+5 hours') >= ?"); args.push(from); }
  if (to) { where.push("date(d.doc_date, '+5 hours') <= ?"); args.push(to); }
  if (q) { where.push('(p.name LIKE ? OR p.phone LIKE ? OR CAST(d.number AS TEXT) = ?)'); args.push(`%${q}%`, `%${q}%`, String(q).replace(/\D/g, '')); }
  return db.prepare(`SELECT d.id FROM docs d LEFT JOIN persons p ON p.id = d.person_id WHERE ${where.join(' AND ')} ORDER BY d.doc_date DESC, d.id DESC LIMIT ?`)
    .all(...args, Math.min(limit, 1000)).map((r) => posDoc(db, r.id));
}
// Cancel a sale or a return: an exact reversal (stock, cash, the customer's balance,
// profit and loss). A cash sale needs that money still in its cashbox; a return
// needs the returned goods still in stock.
export function cancelPosDoc(db, id, reason, actor) {
  const d = getDoc(db, id);
  if (!d || d.source !== 'pos') fail('Hujjat topilmadi');
  if (d.status !== 'posted') fail('Bu hujjat allaqachon bekor qilingan');
  if (!String(reason ?? '').trim()) fail('Bekor qilish sababini yozing');
  for (const e of db.prepare('SELECT cashbox_id, SUM(amount) a FROM cash_entries WHERE doc_id = ? GROUP BY cashbox_id').all(id)) {
    if (e.a > 0 && cashBal(db, e.cashbox_id) < e.a - 0.005) fail(`Kassada yetarli pul yo'q (${cashBal(db, e.cashbox_id)}) — pulni qaytarib bo'lmaydi`);
  }
  db.transaction(() => cancelDocTx(db, d, actor, String(reason).trim()))();
  return posDoc(db, id);
}
export function posReceipt(db, id, sellerName) {
  const d = posDoc(db, id);
  if (!d) fail('Hujjat topilmadi');
  const pays = d.type === 'sale' ? d.payments : d.refunds;
  return posReceiptHtml(db, {
    title: `${d.type === 'sale' ? 'Sotuv cheki' : `Qaytarish cheki (${d.kind === 'expired' ? "muddati o'tgan" : 'toza'})`}${d.status === 'cancelled' ? ' — BEKOR QILINGAN' : ''}`,
    number: d.label, day: new Date(Date.parse(d.doc_date) + 5 * 3600e3).toISOString().slice(0, 10), agent: d.seller ?? sellerName, agentLabel: 'Sotuvchi', vehicle: null,
    shop: d.person ? { name: d.person.name, phone: d.person.phone } : { name: 'Mijoz' }, shopLabel: 'Mijoz',
    items: d.lines.map((l) => ({ productId: l.product_id, name: l.product, qty: l.qty, price: l.price, sum: l.sum })), total: d.total,
    debtBefore: d.balance_before, debtAfter: d.balance_after,
    payments: pays ? Object.entries(pays).map(([k, a]) => ({ label: METHODS[k] ?? k, amount: a })) : null,
  });
}
