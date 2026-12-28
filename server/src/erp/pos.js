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
// - Izoh: the seller's own words about a sale (docs.note); shown in Savdolar and the panel, never on
//   the customer's receipt.
// - Return: "Toza" → back to its own warehouse (status Yangi), "Muddati o'tgan" →
//   the Vozvrat ombori (status Muddati o'tgan). With a customer the money comes off
//   their balance; without one it is paid back from the cashboxes.
import { randomUUID } from 'node:crypto';
import { warehouseBand } from './band.js';
import { StockError, addIn, cancelDocTx, commonStore, placeOf, reservedOf, getDoc, lastUnitCost, nextNumber, pnl, productBalance, r2, r3, takeOut } from './stock.js';
import { returnsWarehouse } from './evening.js';
import { posReceiptHtml } from './loads.js';
import { priceEditRule, priceEditRules, priceFor, priceTypeFor, priceableProducts, pricesFor } from './prices.js';
import { memberChanged, personOverall, pickCounterparty } from './counterparties.js';
import { agentIds } from './sales.js';
import { getSetting, setSetting } from '../settings.js';
import { methodBalance, naqdId, needCash } from './cashlimit.js';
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
  const agents = new Set(agentIds(db));
  return db.prepare(`SELECT id, name, phone, note, active, created_at, cp_id,
      (SELECT MAX(d.doc_date) FROM docs d WHERE d.person_id = persons.id AND d.source = 'pos' AND d.status = 'posted') AS last_at
    FROM persons WHERE ${where.join(' AND ')} ORDER BY active DESC, name LIMIT ?`).all(...args, limit)
    .map((p) => ({ ...p, balance: personOverall(db, p.id, agents), price_type_id: priceTypeFor(db, { personId: p.id })?.id ?? null }));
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
  const p = db.prepare('SELECT id, name, phone, note, active, created_at, opening_balance, cp_id FROM persons WHERE id = ?').get(id);
  if (!p) return null;
  const docs = db.prepare("SELECT id FROM docs WHERE person_id = ? AND source = 'pos' ORDER BY doc_date DESC, id DESC LIMIT 500").all(id).map((r) => posDoc(db, r.id));
  let run = p.opening_balance;
  const entries = db.prepare(`SELECT e.amount, e.kind, e.at, e.doc_id, d.type, d.number FROM party_entries e LEFT JOIN docs d ON d.id = e.doc_id
    WHERE e.party_type = 'person' AND e.party_id = ? ORDER BY e.at, e.id`).all(id)
    .map((e) => { run = r2(run + e.amount); return { ...e, label: e.type ? `${e.type === 'sale' ? 'S' : e.type === 'return' ? 'Q' : e.type}-${e.number}` : null, balance: run }; });
  // balance = the whole counterparty; own_balance = the customer's part, where the entries end
  return { ...p, balance: personOverall(db, id), own_balance: personBalance(db, id), docs, entries: entries.reverse(),
    totals: { sales: r2(docs.filter((d) => d.type === 'sale' && d.status === 'posted').reduce((a, d) => a + d.total, 0)),
      returns: r2(docs.filter((d) => d.type === 'return' && d.status === 'posted').reduce((a, d) => a + d.total, 0)) } };
}

// ---------------------------------------------------------------- what can be sold
// The price for the buyer chosen at the till (their price type), else "Tanlanmagan mijozlar".
export const posPrice = (db, productId, personId = null) => priceFor(db, productId, personId ? { personId } : {})?.price ?? null;
// Places the till may take a product from: its own sale warehouse first; with 5.7
// (sales.pos_any) also every other warehouse and production stage — never an agent's
// vehicle, the expired-goods / Vozvrat warehouse, the milk warehouse (milk goes to sale only
// through the technologist's Sotuvga o'tkazish, so the shift counts it) or a deleted one.
// A finished product is never taken from a production stage (Quyish, Issiqxona, Sovuqxona,
// Qopqoq yopish...): it is sold only once it is moved on to a warehouse, so the stage keepers'
// counts stay right (user request 2026-12-14). Semi-finished / reprocessed goods still may.
function salePlaces(db, productId, any) {
  const home = saleWarehouse(db, productId);
  // one common stock: where the product is (milk: only what the shift sent to sale)
  if (commonStore(db)) {
    const milk = db.prepare('SELECT kind FROM products WHERE id = ?').get(productId)?.kind === 'main_raw';
    return [...new Set([home, ...(milk ? [] : [placeOf(db, productId)])])].filter(Boolean);
  }
  if (!any) return home ? [home] : [];
  const finished = db.prepare('SELECT kind FROM products WHERE id = ?').get(productId)?.kind === 'finished';
  const others = db.prepare(`SELECT id FROM warehouses WHERE active = 1 AND COALESCE(deleted, 0) = 0
    AND kind NOT IN ('vehicle', 'expired', 'raw_milk') AND COALESCE(stage_code, '') <> 'returns' AND id <> ?
    ${finished ? "AND (is_stage = 0 OR stage_code = 'finished')" : ''} ORDER BY is_stage, sort, id`).all(home ?? 0).map((w) => w.id);
  return home ? [home, ...others] : others;
}
// What the till may sell at a place: what the open Partiya cards have used is not there any more.
const saleQty = (db, wh, pid) => r3(productBalance(db, { warehouseId: wh }, pid) - (commonStore(db) && placeOf(db, pid) === wh ? reservedOf(db, pid) : 0) - (placeOf(db, pid) === wh ? warehouseBand(db).get(pid) ?? 0 : 0));
// The one place a till line is taken from: the first holding the whole quantity, else
// the product's own warehouse (or the place holding most) — then the sale stops with
// the usual shortage, as before.
function pickPlace(db, productId, qty, any) {
  const places = salePlaces(db, productId, any);
  if (!places.length) return null;
  const bal = places.map((w) => ({ w, q: saleQty(db, w, productId) }));
  const full = bal.find((x) => x.q >= qty - 0.0005);
  if (full) return full.w;
  const home = saleWarehouse(db, productId);
  if (home) return home;
  return bal.reduce((a, x) => (x.q > a.q ? x : a)).w;
}
// ---------------------------------------------------------------- the till's look (Savdo sozlamalari)
// How the product picker of Oddiy savdo looks on every till: the order of the products
// (the listed ones first, in that order; the rest after them by name), the layout
// (grid tiles, a vertical list, or horizontal rows that scroll sideways), the tile size and
// whether photos / stock show. Kept as one JSON setting.
export const POS_LAYOUTS = ['grid', 'list', 'rows'];
export const POS_SIZES = ['s', 'm', 'l', 'xl'];
const VIEW_DEFAULT = { layout: 'grid', size: 'm', photos: true, stock: true, order: [], printSale: true, printReturn: true };
export function posView(db) {
  let v = {};
  try { v = JSON.parse(getSetting(db, 'pos_view') || '{}') ?? {}; } catch { v = {}; }
  return {
    layout: POS_LAYOUTS.includes(v.layout) ? v.layout : VIEW_DEFAULT.layout,
    size: POS_SIZES.includes(v.size) ? v.size : VIEW_DEFAULT.size,
    photos: v.photos !== false,
    stock: v.stock !== false,
    // the receipt prints by itself after Sotish / Qaytarish (Savdo sozlamalari → Savdo oynasi)
    printSale: v.printSale !== false,
    printReturn: v.printReturn !== false,
    order: Array.isArray(v.order) ? v.order.map(Number).filter((x) => Number.isInteger(x) && x > 0) : [],
  };
}
export function savePosView(db, b = {}) {
  const cur = posView(db);
  if (b.layout !== undefined && !POS_LAYOUTS.includes(b.layout)) throw new StockError("Ko'rinish noto'g'ri");
  if (b.size !== undefined && !POS_SIZES.includes(b.size)) throw new StockError("Katak hajmi noto'g'ri");
  const next = {
    layout: b.layout ?? cur.layout,
    size: b.size ?? cur.size,
    photos: b.photos === undefined ? cur.photos : !!b.photos,
    stock: b.stock === undefined ? cur.stock : !!b.stock,
    printSale: b.printSale === undefined ? cur.printSale : !!b.printSale,
    printReturn: b.printReturn === undefined ? cur.printReturn : !!b.printReturn,
    order: Array.isArray(b.order) ? [...new Set(b.order.map(Number).filter((x) => Number.isInteger(x) && x > 0))] : cur.order,
  };
  setSetting(db, 'pos_view', JSON.stringify(next));
  return next;
}
// the products in the till's order: the ordered ones first, the rest by name (as they come)
export function posOrdered(db, list) {
  const rank = new Map(posView(db).order.map((id, i) => [id, i]));
  return list.map((p, i) => ({ p, i })).sort((a, b) => (rank.get(a.p.id) ?? 1e9 + a.i) - (rank.get(b.p.id) ?? 1e9 + b.i)).map((x) => x.p);
}
// Savdo sozlamalari: every product the till may show, in the till's order
export const posViewProducts = (db) => posOrdered(db, priceableProducts(db)).map((p) => ({ id: p.id, name: p.name, unit: p.unit, photo: p.photo, kind: p.kind }));

// The quyma the technologist cooks and passes on to the pourers / packers (made by an active Tayyorlash
// or Ajratish recipe, a line of a Quyish / Qadoqlash one): the till warns before selling it, so that they
// know their quantity went down. A quyma only "Partiya: Ombordan" products are made of gives no warning. Not what is packed from the warehouse (bought tvorog, Toza qaymoq of the separation).
const pouredQuyma = (db) => new Set(db.prepare(`SELECT DISTINCT l.product_id AS id FROM recipe_lines l JOIN recipes r ON r.id = l.recipe_id JOIN products p ON p.id = l.product_id
    LEFT JOIN products f ON f.id = r.product_id
  WHERE r.kind IN ('pour','pack') AND r.active = 1 AND p.kind = 'semi' AND COALESCE(f.batch_from, 'open') <> 'stock'
    AND (EXISTS (SELECT 1 FROM recipes c WHERE c.kind = 'cook' AND c.active = 1 AND c.product_id = p.id)
      OR EXISTS (SELECT 1 FROM recipe_outputs o JOIN recipes c ON c.id = o.recipe_id WHERE c.kind = 'split' AND c.active = 1 AND o.product_id = p.id))`).all().map((x) => x.id));

export function posProducts(db, { personId = null, any = false, allTypes = false } = {}) {
  const prices = pricesFor(db, personId ? { personId: Number(personId) } : {});
  // with allTypes: also each product's price in every active price type ({ typeId: price }), and the
  // products on sale only in some type — so the till can price any buyer with no internet
  const byType = new Map();
  if (allTypes) {
    for (const r of db.prepare(`SELECT i.price_type_id t, i.product_id p, i.price FROM price_type_items i JOIN price_types pt ON pt.id = i.price_type_id
      WHERE pt.active = 1 AND i.on_sale = 1 AND i.price IS NOT NULL`).all()) {
      if (!byType.has(r.p)) byType.set(r.p, {});
      byType.get(r.p)[r.t] = r.price;
    }
  }
  const rules = priceEditRules(db, personId ? { personId: Number(personId) } : {});
  const typeRules = new Map();
  if (allTypes) {
    for (const r of db.prepare(`SELECT i.price_type_id t, i.product_id p, i.min_price mn, i.max_price mx FROM price_type_items i JOIN price_types pt ON pt.id = i.price_type_id
      WHERE pt.active = 1 AND pt.price_edit = 1 AND i.on_sale = 1 AND i.price IS NOT NULL`).all()) {
      if (!typeRules.has(r.p)) typeRules.set(r.p, {});
      typeRules.get(r.p)[r.t] = { min: r.mn ?? null, max: r.mx ?? null };
    }
  }
  const quyma = pouredQuyma(db);
  return posOrdered(db, priceableProducts(db)).filter((p) => prices.has(p.id) || byType.has(p.id))
    .map((p) => {
      const home = saleWarehouse(db, p.id);
      const places = salePlaces(db, p.id, any);
      const stock = r3(places.reduce((a, w) => a + Math.max(0, saleQty(db, w, p.id)), 0));
      // a product with no warehouse of its own is offered only while some place holds it
      return { ...p, price: prices.get(p.id) ?? null, edit: rules.get(p.id) ?? null, ...(allTypes ? { prices: byType.get(p.id) ?? {}, edits: typeRules.get(p.id) ?? {} } : {}), stock, has_warehouse: !!home || stock > 0, ...(quyma.has(p.id) ? { quyma: true } : {}) };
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
    if (l.price !== undefined && l.price !== null && l.price !== '') cur.asked = Number(l.price);
    m.set(p.id, cur);
  }
  if (!m.size) fail("Savat bo'sh");
  return [...m.values()];
}
function newDoc(db, type, { uuid, actor, userId, personId, note, at = nowIso() }) {
  const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, person_id, source, note, created_by, created_by_id)
    VALUES (?, ?, ?, 'draft', ?, ?, 'pos', ?, ?, ?)`).run(uuid, type, nextNumber(db, type), at, personId ?? null, note ?? null, actor, userId).lastInsertRowid);
  const doc = getDoc(db, id);
  return { doc, ctx: { doc, at, touched: new Set() } };
}
const personOf = (db, id) => {
  if (!id) return null;
  const get = (x) => db.prepare('SELECT * FROM persons WHERE id = ? AND active = 1').get(Number(x));
  const p = get(id) ?? get(db.prepare('SELECT new_id FROM person_merges WHERE old_id = ?').get(Number(id))?.new_id ?? 0);
  if (!p) fail('Mijoz topilmadi');
  return p;
};

// ---------------------------------------------------------------- sale
// The price of a till line: the usual one (or the edited receipt's), or the price the seller typed —
// only when the buyer's price type allows it ("Sotuvchi narxni o'zgartira oladi") and within its min / max.
function linePrice(db, l, person, keepPrices) {
  const base = keepPrices?.get(l.p.id) ?? posPrice(db, l.p.id, person?.id);
  if (l.asked == null || base == null || Math.abs(l.asked - base) < 0.005) return base;
  const a = r2(l.asked);
  if (!(Number.isFinite(a) && a >= 0)) fail(`"${l.p.name}": narx noto'g'ri`);
  const rule = priceEditRule(db, l.p.id, person ? { personId: person.id } : {});
  if (!rule) fail(`"${l.p.name}": bu mijozning narx turida narxni o'zgartirib bo'lmaydi`);
  if (rule.min != null && a < rule.min - 0.005) fail(`"${l.p.name}": narx ${rule.min} dan kam bo'lmaydi`);
  if (rule.max != null && a > rule.max + 0.005) fail(`"${l.p.name}": narx ${rule.max} dan ko'p bo'lmaydi`);
  return a;
}
const saleNote = (v) => String(v ?? '').trim().slice(0, 300) || null;
// at: only for a sale written in place of something else of an earlier moment (loadtosale.js)
export function posSale(db, b, { actor, userId, any = false, keepPrices = null, at = undefined }) {
  const uuid = String(b?.uuid || randomUUID()).slice(0, 80);
  const ex = db.prepare('SELECT id FROM docs WHERE uuid = ?').get(uuid);
  if (ex) return posDoc(db, ex.id);
  const person = personOf(db, b.personId);
  const lines = cleanLines(db, b.lines).map((l) => {
    const price = linePrice(db, l, person, keepPrices);
    if (price == null) fail(`"${l.p.name}": bu mijozga sotuvda yo'q yoki narx belgilanmagan (Savdo → Narxlar)`);
    const wh = pickPlace(db, l.p.id, l.qty, any);
    if (!wh) fail(`"${l.p.name}": ${any ? "hech bir omborda qoldig'i yo'q" : "o'z ombori yo'q — boshqa ombordan sotish uchun 5.7 ruxsati kerak"}`);
    // goods kept for the agents' confirmed orders are not sold here
    const band = placeOf(db, l.p.id) === wh ? warehouseBand(db).get(l.p.id) ?? 0 : 0;
    if (band > 0 && l.qty > saleQty(db, wh, l.p.id) + 0.0005) fail(`"${l.p.name}": ${band} agentlar buyurtmasiga band, sotish mumkin: ${Math.max(0, saleQty(db, wh, l.p.id))}`);
    return { ...l, price, wh };
  });
  const total = r2(lines.reduce((a, l) => a + l.qty * l.price, 0));
  const pay = cleanPayments(b.payments);
  const paid = r2(Object.values(pay).reduce((a, x) => a + x, 0));
  if (pay.debt && !person) fail('Qarzga sotish uchun mijozni tanlang');
  if (Math.abs(paid - total) > 0.005) fail(`To'lov jami summaga teng bo'lishi kerak: ${total} (kiritildi ${paid})`);
  return db.transaction(() => {
    const { doc, ctx } = newDoc(db, 'sale', { uuid, actor, userId, personId: person?.id, note: saleNote(b.note), at });
    const before = person ? personOverall(db, person.id) : null;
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
    db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ?, meta = ? WHERE id = ?").run(actor, ctx.at,
      JSON.stringify({ total, payments: pay, person: person?.name ?? null, balance_before: before, balance_after: person ? personOverall(db, person.id) : null }), doc.id);
    return posDoc(db, doc.id);
  })();
}

// ---------------------------------------------------------------- return
// A clean return of a product with no warehouse of its own (e.g. a semi-finished one sold
// from a stage) goes back where the till last sold it from.
const lastSoldPlace = (db, productId) => {
  const m = db.prepare(`SELECT l.meta FROM doc_lines l JOIN docs d ON d.id = l.doc_id
    WHERE d.source = 'pos' AND d.type = 'sale' AND d.status = 'posted' AND l.product_id = ? ORDER BY d.id DESC LIMIT 1`).get(productId)?.meta;
  return J(m).warehouseId ?? null;
};
export function posReturn(db, b, { actor, userId, keepPrices = null }) {
  const uuid = String(b?.uuid || randomUUID()).slice(0, 80);
  const ex = db.prepare('SELECT id FROM docs WHERE uuid = ?').get(uuid);
  if (ex) return posDoc(db, ex.id);
  const person = personOf(db, b.personId);
  const kind = b.kind === 'expired' ? 'expired' : b.kind === 'clean' ? 'clean' : fail('Qaytarish turini tanlang: Toza yoki Muddati o\'tgan');
  const ret = returnsWarehouse(db);
  const lines = cleanLines(db, b.lines).map((l) => {
    const price = linePrice(db, l, person, keepPrices);
    if (price == null) fail(`"${l.p.name}": narx belgilanmagan`);
    const wh = kind === 'clean' ? (saleWarehouse(db, l.p.id) ?? lastSoldPlace(db, l.p.id)) : ret;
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
      needCash(db, box, methodRow(db, m), a);
    }
  }
  return db.transaction(() => {
    const { doc, ctx } = newDoc(db, 'return', { uuid, actor, userId, personId: person?.id, note: kind === 'expired' ? "Muddati o'tgan" : 'Toza' });
    const before = person ? personOverall(db, person.id) : null;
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
      JSON.stringify({ total, kind, refunds, person: person?.name ?? null, balance_before: before, balance_after: person ? personOverall(db, person.id) : null }), doc.id);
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
    note: d.type === 'sale' ? d.note ?? null : null, // a return's note is its kind
    person, total: m.total ?? 0, payments: m.payments ?? null, refunds: m.refunds ?? null, kind: m.kind ?? null, balance_before: m.balance_before, balance_after: m.balance_after, lines,
    edited_from: m.edited_from ?? null, edited_to: m.edited_to ?? null };
}

// "Tahrirlash" (5.9): the receipt is made again — the old one is cancelled (stock, cash, the
// customer's balance and profit all go back, as if it never happened) and the new one is made in
// the same step; if the new one cannot be made, nothing changes. Products of the old receipt keep
// its prices; the money is entered again (payments / refunds). Cash is checked on the net result.
export function editPosDoc(db, id, b, { actor, userId, any = false }) {
  const uuid = String(b?.uuid || randomUUID()).slice(0, 80);
  const ex = db.prepare('SELECT id FROM docs WHERE uuid = ?').get(uuid);
  if (ex) return posDoc(db, ex.id);
  const old = getDoc(db, id);
  if (!old || old.source !== 'pos') fail('Hujjat topilmadi');
  if (old.status !== 'posted') fail('Bu chek allaqachon bekor qilingan');
  const oldDoc = posDoc(db, id);
  const keepPrices = new Map(oldDoc.lines.map((l) => [l.product_id, l.price]));
  return db.transaction(() => {
    const had = new Map(db.prepare('SELECT cashbox_id b, COALESCE(method_id, ?) m, SUM(amount) a FROM cash_entries GROUP BY 1, 2').all(naqdId(db)).map((r) => [`${r.b}:${r.m}`, r.a]));
    cancelDocTx(db, old, actor, 'Tahrirlandi');
    // no personId sent: the receipt keeps its customer (null = sent as "no customer")
    // no note sent (an older app): the receipt keeps its own
    const body = { ...b, uuid, note: b.note === undefined ? oldDoc.note : b.note, personId: b.personId === undefined ? old.person_id : b.personId };
    const d = old.type === 'sale'
      ? posSale(db, body, { actor, userId, any, keepPrices })
      : posReturn(db, { ...body, kind: b.kind ?? oldDoc.kind }, { actor, userId, keepPrices });
    // no payment method of a cashbox may end below zero by this edit (the old money went back,
    // the new came in); one that was below zero already only must not get worse
    for (const e of db.prepare('SELECT DISTINCT cashbox_id b, COALESCE(method_id, ?) m FROM cash_entries WHERE doc_id IN (?, ?)').all(naqdId(db), id, d.id)) {
      if (methodBalance(db, e.b, e.m) < Math.min(0, had.get(`${e.b}:${e.m}`) ?? 0) - 0.005) needCash(db, e.b, e.m, 0);
    }
    const setMeta = (docId, patchObj) => {
      const m = J(db.prepare('SELECT meta FROM docs WHERE id = ?').get(docId).meta);
      db.prepare('UPDATE docs SET meta = ? WHERE id = ?').run(JSON.stringify({ ...m, ...patchObj }), docId);
    };
    db.prepare('UPDATE docs SET cancel_reason = ? WHERE id = ?').run(`Tahrirlandi → ${d.label}`, id);
    setMeta(id, { edited_to: { id: d.id, label: d.label } });
    setMeta(d.id, { edited_from: { id, label: oldDoc.label } });
    return posDoc(db, d.id);
  })();
}

// "Chek" before Sotish / Qaytarish: the cart as it stands (no number, nothing saved)
export function posPreviewReceipt(db, b, sellerName) {
  const person = b?.personId ? db.prepare('SELECT id, name, phone FROM persons WHERE id = ?').get(Number(b.personId)) : null;
  const ret = b?.type === 'return';
  const items = cleanLines(db, b?.lines).map((l) => {
    const price = l.asked != null && Number.isFinite(l.asked) ? r2(l.asked) : posPrice(db, l.p.id, person?.id) ?? 0;
    return { productId: l.p.id, name: l.p.name, qty: l.qty, price, sum: r2(l.qty * price) };
  });
  const total = r2(items.reduce((a, x) => a + x.sum, 0));
  return posReceiptHtml(db, {
    title: ret ? 'Qaytarish (dastlabki chek)' : 'Dastlabki chek', number: '—', day: new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10),
    agent: sellerName, agentLabel: 'Sotuvchi', vehicle: null, shop: person ? { name: person.name, phone: person.phone } : { name: 'Mijoz' }, shopLabel: 'Mijoz',
    items, total,
  });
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
  for (const e of db.prepare('SELECT cashbox_id, method_id, SUM(amount) a FROM cash_entries WHERE doc_id = ? GROUP BY cashbox_id, method_id').all(id)) {
    if (e.a > 0.004) needCash(db, e.cashbox_id, e.method_id, e.a, " — pulni qaytarib bo'lmaydi");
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
