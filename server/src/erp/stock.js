// Stock engine: documents, lots (FIFO) and the stock ledger. See schema.js.
//
// Rules kept here (not in the routes), so every entry point behaves the same:
// - quantities are rounded to 3 decimals (gram precision for kg), money to 2;
// - an outgoing quantity takes the oldest lots at that holder first (FIFO), at the
//   lot's own unit cost; a fully used lot takes its whole remaining cost, so no
//   rounding crumbs stay behind;
// - a holder may go below zero only if it is a warehouse with allow_negative (stage
//   warehouses do); the shortage is booked at the product's last known unit cost and
//   settled by the next receipt. What was made from that shortage is linked to it
//   (neg_links), so the gap between the real and the estimated cost is passed on to
//   those lots — every product ends at its real cost (FIFO); only a gap nobody can
//   carry goes to "tannarx farqi";
// - goods are always in a warehouse (or a stage); "in a person's hands" is gone
//   (stage 10). Old documents that named a person still read correctly;
// - a posted document never changes; cancelling it writes the exact opposite moves
//   (and reverses its money entries), and is refused if that would leave a lot
//   below zero where that is not allowed.
import { randomUUID } from 'node:crypto';
import { getSetting, setSetting } from '../settings.js';

export class StockError extends Error {
  constructor(message, details) {
    super(message);
    this.details = details;
  }
}

export const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
export const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const EPS = 0.0005;
const nowIso = () => new Date().toISOString();

export const DOC_TYPES = {
  opening: { label: 'Boshlang\'ich qoldiq', prefix: 'BQ' },
  milk_in: { label: 'Sut kirimi (smena)', prefix: 'SK' },
  transfer: { label: 'Topshirish', prefix: 'T' },
  inventory: { label: 'Inventarizatsiya', prefix: 'INV' },
  writeoff: { label: 'Hisobdan chiqarish', prefix: 'HC' },
  production: { label: 'Ishlab chiqarish', prefix: 'IC' },
  shift_close: { label: 'Texnolog smenasi yakuni', prefix: 'TS' },
  stage_move: { label: 'Bosqich amali', prefix: 'BA' },
  sale: { label: 'Sotuv', prefix: 'S' },
  return: { label: 'Qaytarish', prefix: 'Q' },
  payment: { label: "Mijozdan to'lov", prefix: 'TL' },
  cash_tx: { label: 'Kassa tranzaksiyasi', prefix: 'TR' },
  balance_set: { label: "Balanslarni o'rnatish", prefix: 'BO' },
  to_sale: { label: "Sotuvga o'tkazish", prefix: 'SG' },
  keep_store: { label: 'Omborda qoldirish', prefix: 'OQ' },
  purchase: { label: 'Xarid (kirim)', prefix: 'XK' },
  vendor_pay: { label: "Ta'minotchiga to'lov", prefix: 'YT' },
  vendor_return: { label: "Ta'minotchiga qaytarish", prefix: 'VQ' },
  expense: { label: 'Xarajat', prefix: 'XR' },
  income: { label: 'Boshqa kirim', prefix: 'KR' },
  cash_move: { label: 'Kassadan kassaga', prefix: 'KO' },
  cash_open: { label: "Kassa boshlang'ich qoldig'i", prefix: 'KB' },
  salary: { label: 'Oylik hisoblandi', prefix: 'OY' },
  bonus: { label: 'Bonus', prefix: 'BN' },
  fine: { label: 'Jarima', prefix: 'JR' },
  staff_pay: { label: "Xodimga to'lov", prefix: 'IP' },
  staff_open: { label: "Xodim boshlang'ich balansi", prefix: 'XB' },
  cash_count: { label: 'Kassa sanog\'i', prefix: 'KS' },
  cash_set: { label: "Kassa to'g'rilanishi", prefix: 'KT' },
  oxliq: { label: 'Oxliq', prefix: 'OX' },
  reprocess: { label: 'Qayta ishlash', prefix: 'QI' },
  cost_set: { label: "Tannarx o'zgarishi", prefix: 'TO' },
  prod_fix: { label: 'Ishlab chiqarish tuzatishi', prefix: 'IT' },
  neg_clear: { label: "Qoldiqni xarajatsiz tozalash", prefix: 'MQ' },
};
// Lot statuses: containers and labels come back "Yuvilgan" (washed) from Oxliq;
// returned goods are "Muddati o'tgan".
export const LOT_STATUSES = { new: 'Yangi', washed: 'Yuvilgan', expired: "Muddati o'tgan" };
// Types a person creates directly; the others come from shifts and production.
const MANUAL_TYPES = new Set(['opening', 'transfer', 'inventory', 'writeoff']);
export const docLabel = (d) => `${DOC_TYPES[d.type]?.prefix ?? d.type}-${d.number}`;

// ---------------------------------------------------------------- holders
// A holder is { warehouseId } or { userId }.
export const holderKey = (h) => (h.warehouseId ? `w${h.warehouseId}` : `u${h.userId}`);
const holderCond = (h, alias = '') => (h.warehouseId ? [`${alias}warehouse_id = ?`, h.warehouseId] : [`${alias}holder_id = ?`, h.userId]);
export const fromOf = (d) => (d.from_wh ? { warehouseId: d.from_wh } : d.from_user ? { userId: d.from_user } : null);
export const toOf = (d) => (d.to_wh ? { warehouseId: d.to_wh } : d.to_user ? { userId: d.to_user } : null);

// ---------------------------------------------------------------- one common stock (2026-12-16)
// No warehouses any more: people see one stock, by product and status. Inside, every product
// has one fixed place (never chosen, never shown): finished goods — the Tayyor stage row, what
// is "Muddati o'tgan" — the returns row, milk — the milk row, quyma and the separator's
// outputs — the technologist's row, everything else — the store row below.
export const commonStore = (db) => Number(getSetting(db, 'erp_common_store')) || null;
const stageIdOf = (db, code) => db.prepare('SELECT id FROM warehouses WHERE stage_code = ? AND is_stage = 1 AND active = 1').get(code)?.id ?? null;
export function commonPlaces(db) {
  const s = commonStore(db);
  return s ? [...new Set([s, stageIdOf(db, 'finished'), milkWarehouse(db), stageIdOf(db, 'produce'), stageIdOf(db, 'returns'), stageIdOf(db, 'prep')].filter(Boolean))] : [];
}
export function homeOf(db, productId, status = 'new') {
  const kind = db.prepare('SELECT kind FROM products WHERE id = ?').get(productId)?.kind;
  if (kind === 'finished') return stageIdOf(db, status === 'expired' ? 'returns' : 'finished');
  if (kind === 'semi' || db.prepare("SELECT 1 FROM recipe_outputs o JOIN recipes r ON r.id = o.recipe_id WHERE r.kind = 'separation' AND r.active = 1 AND o.product_id = ?").get(productId)) return stageIdOf(db, 'produce');
  return kind === 'main_raw' ? milkWarehouse(db) : commonStore(db);
}
// What the open Partiya cards have used already (written off only at the acceptance), by
// "product:status" — set by batches.js. It is not on the shelf, so a count must not miss it.
let reservedBy = () => new Map();
export const setReservedBy = (fn) => { reservedBy = fn; };
export const reservedOf = (db, productId, status = null) => { const m = reservedBy(db); return status ? m.get(`${productId}:${status}`) ?? 0 : r3((m.get(`${productId}:new`) ?? 0) + (m.get(`${productId}:washed`) ?? 0)); };
// Where a product of this status lies, its own place first, each with the status to read there.
function commonSpots(db, productId, status) {
  const kind = db.prepare('SELECT kind FROM products WHERE id = ?').get(productId)?.kind;
  const ret = stageIdOf(db, 'returns');
  if (kind === 'finished') return [{ wh: homeOf(db, productId, status), st: status === 'expired' ? 'any' : 'new' }];
  const st = KIND_STATUSES[kind] ? status : 'any';
  return [...new Set([homeOf(db, productId), ...commonPlaces(db)])].map((wh) => ({ wh, st })).filter((x) => x.wh !== ret || kind !== 'finished');
}
// The whole common stock, one row a product. part: 'good' | 'expired' (finished goods only) | null = all
export function commonReport(db, { productId = null, kind = null, part = null } = {}) {
  const store = commonStore(db); const ret = stageIdOf(db, 'returns');
  const out = new Map();
  for (const wh of commonPlaces(db)) {
    for (const r of stockReport(db, { holder: { warehouseId: wh }, productId, kind })) {
      const expired = wh === ret && r.kind === 'finished';
      if (part && (part === 'expired') !== expired) continue;
      const row = { ...r, holder: { warehouseId: part === 'expired' ? ret : store }, holder_name: part === 'expired' ? "Muddati o'tgan" : 'Umumiy qoldiq', expired_qty: expired ? r.qty : r.kind === 'finished' ? r.expired_qty : 0 };
      const x = out.get(r.product_id);
      if (!x) { out.set(r.product_id, row); continue; }
      for (const k of ['qty', 'expired_qty', 'washed_qty', 'weight_kg', 'volume']) if (row[k] != null) x[k] = r3((x[k] ?? 0) + row[k]);
      x.cost = r2(x.cost + row.cost); x.lots += row.lots;
      x.nearest_expiry = [x.nearest_expiry, row.nearest_expiry].filter(Boolean).sort()[0] ?? null;
      x.unit_cost = x.qty > EPS ? r2(x.cost / x.qty) : null;
    }
  }
  return [...out.values()].map((r) => ({ ...r, reserved: part === 'expired' ? 0 : r3(reservedOf(db, r.product_id) + reservedOf(db, r.product_id, 'made')) })).sort((a, b) => a.product.localeCompare(b.product));
}

export function holderName(db, h) {
  if (!h) return null;
  if (h.warehouseId) return db.prepare('SELECT name FROM warehouses WHERE id = ?').get(h.warehouseId)?.name ?? `Ombor #${h.warehouseId}`;
  return db.prepare('SELECT COALESCE(name, login) AS n FROM users WHERE id = ?').get(h.userId)?.n ?? `Xodim #${h.userId}`;
}

// Parse { warehouseId } / { userId } from client input; null when absent or unknown.
export function parseHolder(db, v) {
  if (!v || typeof v !== 'object') return null;
  const w = Number(v.warehouseId); const u = Number(v.userId);
  if (Number.isInteger(w) && w > 0) return db.prepare('SELECT 1 FROM warehouses WHERE id = ? AND active = 1').get(w) ? { warehouseId: w } : null;
  if (Number.isInteger(u) && u > 0) return db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1').get(u) ? { userId: u } : null;
  return null;
}

export const allowNegative = (db, h) => !!(h.warehouseId && db.prepare('SELECT allow_negative FROM warehouses WHERE id = ?').get(h.warehouseId)?.allow_negative);
const productName = (db, id) => db.prepare('SELECT name FROM products WHERE id = ?').get(id)?.name ?? `#${id}`;

// ---------------------------------------------------------------- balances
export function productBalance(db, h, productId) {
  const [cond, v] = holderCond(h);
  return r3(db.prepare(`SELECT COALESCE(SUM(qty), 0) AS q FROM stock_moves WHERE ${cond} AND product_id = ?`).get(v, productId).q);
}

// Lots at a holder, oldest first; the "no lot" (negative / unknown) row first.
export function lotBalances(db, h, productId) {
  const [cond, v] = holderCond(h, 'm.');
  return db.prepare(`
    SELECT m.lot_id, ROUND(SUM(m.qty), 3) AS qty, ROUND(SUM(m.cost), 2) AS cost, l.number, l.unit_cost, l.produced_at, l.expires_at, l.provisional, l.status
    FROM stock_moves m LEFT JOIN lots l ON l.id = m.lot_id
    WHERE ${cond} AND m.product_id = ?
    GROUP BY m.lot_id
    HAVING ABS(SUM(m.qty)) > ${EPS}
    ORDER BY (m.lot_id IS NOT NULL), l.produced_at, l.id`).all(v, productId);
}

// What a holder has of one status: 'washed' = only washed lots; 'new' = everything else.
export function statusBalance(db, h, productId, status) {
  return r3(lotBalances(db, h, productId).filter((l) => l.qty > EPS && (status === 'washed' ? l.status === 'washed' : l.status !== 'washed')).reduce((a, l) => a + l.qty, 0));
}

// The last bought (or opening) price of a product: what a washed container is worth.
export function lastPurchaseCost(db, productId) {
  const row = db.prepare(`SELECT l.unit_cost FROM lots l JOIN docs d ON d.id = l.doc_id
    WHERE l.product_id = ? AND d.type IN ('purchase', 'opening') AND d.status <> 'cancelled' AND COALESCE(l.status, 'new') <> 'washed'
    ORDER BY l.produced_at DESC, l.id DESC LIMIT 1`).get(productId);
  return row?.unit_cost ?? db.prepare("SELECT unit_cost FROM lots WHERE product_id = ? AND COALESCE(status, 'new') <> 'washed' ORDER BY produced_at DESC, id DESC LIMIT 1").get(productId)?.unit_cost ?? 0;
}

// "Oxirgi narx" for an inventory surplus: the unit cost the product last came in at from a
// purchase or from production (the cost is never filled in for the user — only shown).
const IN_TYPES = { purchase: 'Xarid', production: 'Ishlab chiqarish', stage_move: 'Ishlab chiqarish', shift_close: 'Ishlab chiqarish' };
export function lastInCost(db, productId) {
  const row = db.prepare(`SELECT l.unit_cost, l.created_at, d.type, d.number FROM lots l JOIN docs d ON d.id = l.doc_id
    WHERE l.product_id = ? AND d.type IN (${Object.keys(IN_TYPES).map(() => '?').join(', ')}) AND d.status = 'posted' AND COALESCE(l.status, 'new') <> 'washed'
    ORDER BY l.produced_at DESC, l.id DESC LIMIT 1`).get(productId, ...Object.keys(IN_TYPES));
  if (!row) return null;
  return { cost: r2(row.unit_cost), source: IN_TYPES[row.type], doc: `${DOC_TYPES[row.type]?.prefix ?? ''}-${row.number}`, at: row.created_at };
}

export function lastUnitCost(db, productId) {
  return db.prepare('SELECT unit_cost FROM lots WHERE product_id = ? ORDER BY produced_at DESC, id DESC LIMIT 1').get(productId)?.unit_cost ?? 0;
}

// ---------------------------------------------------------------- low-level moves
export function insertMove(db, ctx, { lineId = null, productId, lotId = null, h, qty, cost, kind = null }) {
  db.prepare(`INSERT INTO stock_moves (doc_id, line_id, product_id, lot_id, warehouse_id, holder_id, qty, cost, at, kind)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(ctx.doc.id, lineId, productId, lotId, h.warehouseId ?? null, h.userId ?? null, r3(qty), r2(cost), ctx.at, kind);
  if (h.warehouseId) ctx.touched.add(`${h.warehouseId}:${productId}`);
}

export function newLot(db, ctx, { productId, qty, unitCost, expiresAt, producedAt, seq, provisional = 0, shiftId = null }) {
  const p = db.prepare('SELECT shelf_life_hours FROM products WHERE id = ?').get(productId);
  const produced = producedAt ?? ctx.at;
  const expires = expiresAt ?? (p?.shelf_life_hours ? new Date(Date.parse(produced) + p.shelf_life_hours * 3600e3).toISOString() : null);
  return Number(db.prepare('INSERT INTO lots (product_id, number, unit_cost, produced_at, expires_at, doc_id, qty0, provisional, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(productId, `${docLabel(ctx.doc)}/${seq}`, unitCost, produced, expires, ctx.doc.id, qty ?? null, provisional ? 1 : 0, shiftId).lastInsertRowid);
}

// Profit-and-loss lines the system writes by itself (Foyda-zarar shows them by name).
export const PNL_LINES = {
  sales_revenue: ['income', 'Savdo tushumi'],
  cogs: ['expense', 'Sotilgan mahsulot tannarxi'],
  stock_loss: ['expense', 'Inventarizatsiya kamomadi'],
  stock_surplus: ['income', 'Inventarizatsiya ortiqchasi'],
  writeoff: ['expense', 'Hisobdan chiqarish'],
  cost_variance: ['expense', 'Tannarx farqi (manfiy qoldiq yopilganda)'],
  reprocess_loss: ['expense', "Qayta ishlashda yo'qotilgan tannarx"],
  container_loss: ['expense', "Idish yo'qotilishi"],
  production_loss: ['expense', "Ishlab chiqarishdagi yo'qotish"],
  prod_fix: ['expense', 'Ishlab chiqarish tuzatishi'],
  salary: ['expense', 'Ish haqi (oklad)'],
  bonus: ['expense', 'Bonuslar'],
  fines: ['income', 'Xodimlardan jarimalar'],
  cash_shortage: ['expense', 'Kassa kamomadi'],
  cash_surplus: ['income', 'Kassa ortiqchasi'],
};
// A loss by a reason: its own line, "<family> — <reason>" (e.g. "Hisobdan chiqarish — Singan").
const REASON_FAMILY = { warehouse: 'writeoff', tech: 'production_loss', reprocess: 'container_loss' };
// A company loss by a reason goes to profit and loss only while the reason's "Xarajat moddasi"
// mark is on (read when the loss is booked: switching it counts from then on).
export function lossPnl(db, ctx, reason, section, amount, note = null) {
  const on = reason?.id ? db.prepare('SELECT pnl FROM stock_reasons WHERE id = ?').get(reason.id)?.pnl : 1;
  if (on === 0) return;
  pnl(db, ctx, reasonLine(reason, section), amount, note);
}
// Inventarizatsiya: kamomad (Xarajat moddasi) / ortiqcha (Daromad moddasi) — one mark each for
// the whole company, on unless switched off.
export const stockPnlOn = (db, which) => getSetting(db, which === 'loss' ? 'pnl_stock_loss' : 'pnl_stock_surplus') !== '0';
export const reasonLine = (reason, section = reason?.section ?? 'warehouse') => {
  const code = REASON_FAMILY[section] ?? 'writeoff';
  return { code, kind: 'expense', name: reason?.name ? `${PNL_LINES[code][1]} — ${reason.name}` : PNL_LINES[code][1] };
};
// line: a code of PNL_LINES, or { kind, name, code? } (a reason, a Kassa transaction type...).
export function pnl(db, ctx, line, amount, note = null) {
  if (Math.abs(amount) < 0.005) return;
  const l = typeof line === 'string' ? { code: line, kind: PNL_LINES[line]?.[0], name: PNL_LINES[line]?.[1] } : line;
  if (!l?.name || !l.kind) throw new Error(`Foyda-zarar qatori noma'lum: ${typeof line === 'string' ? line : JSON.stringify(line)}`);
  db.prepare('INSERT INTO pnl_entries (kind, code, line, amount, doc_id, note, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(l.kind, l.code ?? null, l.name, r2(amount), ctx.doc.id, note, ctx.at);
}

export function chargeStaff(db, ctx, userId, amount, kind, note = null) {
  if (Math.abs(amount) < 0.005) return;
  db.prepare("INSERT INTO party_entries (party_type, party_id, amount, kind, doc_id, note, at) VALUES ('staff', ?, ?, ?, ?, ?, ?)")
    .run(userId, r2(amount), kind, ctx.doc.id, note, ctx.at);
}

// Take qty of a product out of a holder, oldest lots first. Returns what was taken.
// status: 'washed' takes only washed lots (never below zero); 'new' skips them.
// only: exactly this lot status ('new' | 'washed' | 'expired' | 'any'); only 'new' / 'any' may go below zero.
export function takeOut(db, ctx, { productId, h, qty, lineId = null, kind = null, allowNeg = false, status = null, only = null, lot = null }) {
  let need = r3(qty);
  const taken = [];
  // lot: only from this lot (a Partiya card opened by the technologist takes its own goods)
  const lots = lotBalances(db, h, productId).filter((l) => lot == null || l.lot_id === lot).filter((l) => (only ? lotIs(l, only)
    : !status || (status === 'washed' ? l.status === 'washed' : l.status !== 'washed')));
  for (const l of lots) {
    if (need <= EPS) break;
    if (l.qty <= EPS) continue;
    const q = r3(Math.min(need, l.qty));
    const exhausted = Math.abs(q - l.qty) <= EPS;
    const unit = l.lot_id ? l.unit_cost : l.cost / l.qty;
    const cost = exhausted ? l.cost : r2(q * unit);
    insertMove(db, ctx, { lineId, productId, lotId: l.lot_id, h, qty: -q, cost: -cost, kind });
    taken.push({ lotId: l.lot_id, qty: q, cost, h });
    need = r3(need - q);
  }
  if (need > EPS) {
    if (only === 'washed' || only === 'expired') {
      throw new StockError(`${productName(db, productId)} (${LOT_STATUSES[only].toLowerCase()}): "${holderName(db, h)}" da yetarli emas (bor: ${r3(r3(qty) - need)}, kerak: ${r3(qty)})`,
        { productId, holder: h, available: r3(r3(qty) - need), required: r3(qty) });
    }
    if (status === 'washed') {
      throw new StockError(`${productName(db, productId)} (yuvilgan): "${holderName(db, h)}" da yetarli emas (bor: ${r3(r3(qty) - need)}, kerak: ${r3(qty)})`,
        { productId, holder: h, available: r3(r3(qty) - need), required: r3(qty) });
    }
    if (!allowNeg && !allowNegative(db, h)) {
      const have = productBalance(db, h, productId);
      throw new StockError(`${productName(db, productId)}: "${holderName(db, h)}" da yetarli emas (bor: ${Math.max(0, r3(have + r3(qty) - need))}, kerak: ${r3(qty)})`,
        { productId, holder: h, available: r3(r3(qty) - need), required: r3(qty) });
    }
    const cost = r2(need * lastUnitCost(db, productId));
    insertMove(db, ctx, { lineId, productId, lotId: null, h, qty: -need, cost: -cost, kind });
    taken.push({ lotId: null, qty: need, cost, h, productId });
  }
  return taken;
}

// Put qty into a holder: an existing lot (moved from elsewhere) or a new one.
// A receipt into a warehouse that is below zero for this product settles that first.
export function addIn(db, ctx, { productId, h, qty, cost, lotId, lot, lineId = null, kind = null }) {
  let id = lotId ?? null;
  if (lotId === undefined && lot) id = newLot(db, ctx, { productId, qty, ...lot });
  insertMove(db, ctx, { lineId, productId, lotId: id, h, qty, cost, kind });
  if (id != null && h.warehouseId) settleNegative(db, ctx, h, productId, id);
  return id;
}

export function settleNegative(db, ctx, h, productId, lotId) {
  const [cond, v] = holderCond(h);
  const neg = db.prepare(`SELECT ROUND(SUM(qty), 3) AS q, ROUND(SUM(cost), 2) AS c FROM stock_moves WHERE ${cond} AND product_id = ? AND lot_id IS NULL`).get(v, productId);
  if (!neg?.q || neg.q >= -EPS) return;
  const lot = db.prepare(`SELECT ROUND(SUM(m.qty), 3) AS q, l.unit_cost FROM stock_moves m JOIN lots l ON l.id = m.lot_id
    WHERE ${cond.replace(/^/, 'm.')} AND m.lot_id = ?`).get(v, lotId);
  const s = r3(Math.min(-neg.q, lot?.q ?? 0));
  if (s <= EPS) return;
  const whole = Math.abs(s + neg.q) <= EPS;
  const estCost = whole ? -neg.c : r2(s * (neg.c / neg.q));
  const realCost = r2(s * lot.unit_cost);
  insertMove(db, ctx, { productId, lotId, h, qty: -s, cost: -realCost, kind: 'settle' });
  insertMove(db, ctx, { productId, lotId: null, h, qty: s, cost: estCost, kind: 'settle' });
  // The lots made from the shortage take the gap (oldest shortage first).
  let left = s; let gap = r2(realCost - estCost);
  if (h.warehouseId) {
    for (const link of db.prepare(`SELECT * FROM neg_links WHERE warehouse_id = ? AND product_id = ? AND open_qty > ${EPS} ORDER BY id`).all(h.warehouseId, productId)) {
      if (left <= EPS) break;
      const q = r3(Math.min(left, link.open_qty));
      const d = r2(q * lot.unit_cost - (q * link.est_cost) / link.qty);
      if (link.lot_id) {
        revalueLot(db, ctx, link.lot_id, d);
        gap = r2(gap - d);
        // From now on the settling lot is a source of what was made: a later change
        // to its cost (e.g. the shift's boiling loss) reaches that lot too.
        db.prepare('INSERT INTO lot_sources (lot_id, source_lot_id, qty, doc_id) VALUES (?, ?, ?, ?)').run(link.lot_id, lotId, q, ctx.doc.id);
      }
      db.prepare('UPDATE neg_links SET open_qty = ? WHERE id = ?').run(r3(link.open_qty - q), link.id);
      if (link.lot_id && !db.prepare(`SELECT 1 FROM neg_links WHERE lot_id = ? AND open_qty > ${EPS}`).get(link.lot_id)) {
        db.prepare('UPDATE lots SET provisional = 0 WHERE id = ? AND (shift_id IS NULL OR shift_id NOT IN (SELECT id FROM prod_shifts WHERE status <> ?))').run(link.lot_id, 'closed');
      }
      left = r3(left - q);
    }
  }
  pnl(db, ctx, 'cost_variance', gap, `${productName(db, productId)}: manfiy qoldiq yopildi`);
}

// Something was made (lot `lotId`, or a share of it) from stock taken below zero:
// remember it, so the real cost reaches that lot when the shortage is settled.
export function linkNegative(db, ctx, chunk, lotId, share = 1) {
  if (chunk.lotId || !chunk.h?.warehouseId || !(chunk.qty > EPS)) return;
  const q = r3(chunk.qty * share);
  if (!(q > EPS)) return;
  db.prepare('INSERT INTO neg_links (warehouse_id, product_id, qty, open_qty, est_cost, lot_id, doc_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(chunk.h.warehouseId, chunk.productId, q, q, r2(chunk.cost * share), lotId, ctx.doc.id);
  db.prepare('UPDATE lots SET provisional = 1 WHERE id = ?').run(lotId);
}

// Change a lot's cost by `amount`: the part still on hand is revalued where it is,
// the part already used is passed to the lots made from it, and the part that left
// the company (sold, written off) becomes a cost variance.
export function revalueLot(db, ctx, lotId, amount, depth = 0) {
  if (Math.abs(amount) < 0.005 || depth > 20) return;
  const lot = db.prepare('SELECT * FROM lots WHERE id = ?').get(lotId);
  const qty0 = lot.qty0 ?? db.prepare('SELECT COALESCE(MAX(qty), 0) AS q FROM stock_moves WHERE lot_id = ? AND doc_id = ?').get(lotId, lot.doc_id).q;
  if (!(qty0 > EPS)) { pnl(db, ctx, 'cost_variance', amount, `Partiya ${lot.number}`); return; }
  const per = amount / qty0;
  const onHand = db.prepare(`SELECT warehouse_id, holder_id, SUM(qty) AS q FROM stock_moves WHERE lot_id = ? GROUP BY warehouse_id, holder_id HAVING SUM(qty) > ${EPS}`).all(lotId);
  const children = db.prepare('SELECT lot_id, SUM(qty) AS q FROM lot_sources WHERE source_lot_id = ? GROUP BY lot_id').all(lotId);
  let rest = amount;
  for (const x of onHand) {
    const c = r2(per * x.q);
    insertMove(db, ctx, { productId: lot.product_id, lotId, h: x.warehouse_id ? { warehouseId: x.warehouse_id } : { userId: x.holder_id }, qty: 0, cost: c, kind: 'reval' });
    // in an agent's vehicle: already sold to them, so the company's result changes too
    if (x.warehouse_id && db.prepare('SELECT 1 FROM vehicles WHERE warehouse_id = ? OR expired_warehouse_id = ?').get(x.warehouse_id, x.warehouse_id)) pnl(db, ctx, 'cost_variance', c, `Partiya ${lot.number}: agentga sotilgan qismi`);
    rest -= c;
  }
  for (const ch of children) {
    const c = r2(per * ch.q);
    revalueLot(db, ctx, ch.lot_id, c, depth + 1);
    rest -= c;
  }
  if (Math.abs(rest) >= 0.005) pnl(db, ctx, 'cost_variance', rest, `Partiya ${lot.number}: chiqib ketgan qismi`);
  db.prepare('UPDATE lots SET unit_cost = unit_cost + ? WHERE id = ?').run(per, lotId);
}

// Move qty from one holder to another, keeping lot identity and cost.
export function moveStock(db, ctx, { productId, from, to, qty, lineId = null, kind = null, only = null, lot = null }) {
  const taken = takeOut(db, ctx, { productId, h: from, qty, lineId, kind, only, lot });
  for (const t of taken) addIn(db, ctx, { productId, h: to, qty: t.qty, cost: t.cost, lotId: t.lotId, lineId, kind });
  return taken;
}

// After posting: warn about warehouses that went below zero (if they ask for it).
export function negativeAlerts(db, ctx) {
  for (const key of ctx.touched) {
    const [wh, productId] = key.split(':').map(Number);
    const w = db.prepare('SELECT name, warn_negative FROM warehouses WHERE id = ?').get(wh);
    if (!w?.warn_negative) continue;
    const q = productBalance(db, { warehouseId: wh }, productId);
    if (q < -EPS) {
      addAlert(db, 'stock.negative', `"${w.name}": ${productName(db, productId)} manfiy qoldiqqa tushdi (${q})`, { warehouseId: wh, productId, qty: q, kind: db.prepare('SELECT kind FROM products WHERE id = ?').get(productId)?.kind ?? null }, ctx.doc.id);
    }
  }
}

// "Waiting for a manager" alerts of a document end when the document is decided.
function closeDocAlerts(db, docId, actor) {
  db.prepare("UPDATE alerts SET resolved_at = datetime('now'), resolved_by = ? WHERE doc_id = ? AND type = 'stock.shortage' AND resolved_at IS NULL").run(actor, docId);
}

export function addAlert(db, type, text, payload, docId = null) {
  db.prepare('INSERT INTO alerts (type, text, payload, doc_id) VALUES (?, ?, ?, ?)').run(type, text, payload == null ? null : JSON.stringify(payload), docId);
}

// ---------------------------------------------------------------- documents
export const getDoc = (db, id) => db.prepare('SELECT * FROM docs WHERE id = ?').get(id);
const linesOf = (db, id) => db.prepare('SELECT * FROM doc_lines WHERE doc_id = ? ORDER BY sort, id').all(id);
const meta = (v) => (v ? JSON.parse(v) : {});

// Inventory lines with their status (checked for the place); one line per product and status.
function statusLines(db, warehouseId, raw, lines) {
  const seen = new Set();
  return lines.map((l, i) => {
    const st = lineStatus(db, warehouseId, l.productId, raw[i]?.status);
    const k = `${l.productId}:${st}`;
    if (seen.has(k)) throw new StockError(`"${productName(db, l.productId)}" (${LOT_STATUSES[st].toLowerCase()}) ikki marta yozilgan — bitta qatorga jamlang`);
    seen.add(k);
    return { ...l, meta: { status: st } };
  });
}
// Hard rule (2026-12-09), also for a transfer: Muddati o'tgan goods never go into the Tayyor
// mahsulot ombori; finished goods never go into or out of the Vozvrat ombori by a transfer
// (Yaroqsizga o'tkazish / Qayta ishlash do that).
function moveBan(db, fromWh, toWh, productId, status) {
  const code = (id) => db.prepare('SELECT stage_code FROM warehouses WHERE id = ?').get(id)?.stage_code;
  const kind = db.prepare('SELECT kind FROM products WHERE id = ?').get(productId)?.kind;
  const name = productName(db, productId);
  if (status === 'expired' && code(toWh) === 'finished') throw new StockError(`"${name}": muddati o'tgan mahsulot Tayyor mahsulot omborida turmaydi`);
  if (kind === 'finished' && (code(toWh) === 'returns' || code(fromWh) === 'returns')) {
    throw new StockError(`"${name}": tayyor mahsulot Vozvrat omboriga / Vozvrat omboridan ko'chirilmaydi (Yaroqsizga o'tkazish yoki Qayta ishlash orqali)`);
  }
}

function cleanLines(db, lines, { needCost = false, allowZero = false } = {}) {
  if (!Array.isArray(lines) || !lines.length) throw new StockError('Kamida bitta mahsulot kiriting');
  if (lines.length > 2000) throw new StockError('Juda ko\'p qator');
  return lines.map((l, i) => {
    const productId = Number(l?.productId);
    const p = Number.isInteger(productId) && db.prepare("SELECT id, name, has_variants FROM products WHERE id = ? AND kind <> 'milk'").get(productId);
    if (!p) throw new StockError(`${i + 1}-qator: mahsulot topilmadi`);
    if (p.has_variants) throw new StockError(`${p.name}: variantini tanlang (masalan "${p.name} / ...")`);
    const qty = r3(l.qty);
    if (!Number.isFinite(qty) || qty < 0 || (!allowZero && qty <= 0)) throw new StockError(`${p.name}: miqdor noto'g'ri`);
    let unitCost = null;
    if (l.unitCost != null && l.unitCost !== '') {
      unitCost = Number(l.unitCost);
      if (!Number.isFinite(unitCost) || unitCost < 0) throw new StockError(`${p.name}: tannarx noto'g'ri`);
    } else if (needCost) unitCost = 0;
    const expiresAt = l.expiresAt && !Number.isNaN(Date.parse(l.expiresAt)) ? new Date(l.expiresAt).toISOString() : null;
    return { productId, qty, unitCost, expiresAt, meta: l.meta ?? null };
  });
}

export function nextNumber(db, type) {
  return (db.prepare('SELECT COALESCE(MAX(number), 0) AS n FROM docs WHERE type = ?').get(type).n) + 1;
}

// Create a document (and post it, unless it is a draft or a hand-over waiting to be
// accepted). Idempotent by uuid: a re-send returns the existing document.
export function createDoc(db, input, { actor, userId = null, lot = null }) {
  const type = String(input?.type ?? '');
  if (!MANUAL_TYPES.has(type)) throw new StockError('Hujjat turi noto\'g\'ri');
  const uuid = String(input.uuid || randomUUID()).slice(0, 80);
  const existing = db.prepare('SELECT * FROM docs WHERE uuid = ?').get(uuid);
  if (existing) {
    if (existing.type !== type) throw new StockError('Bu UUID boshqa hujjatda ishlatilgan');
    return existing;
  }
  let from = parseHolder(db, input.from);
  let to = parseHolder(db, input.to);
  if (commonStore(db)) {
    // one common stock: the place is never asked
    const store = { warehouseId: commonStore(db) };
    if (type === 'writeoff') from ??= store;
    if (type === 'opening') to = store;
  }
  if (from?.userId || to?.userId) throw new StockError("Mahsulot faqat ombor yoki bosqichda turadi — xodim qo'liga topshirish yo'q");
  // goods in an agent's vehicle are the agent's own: only they write them off (agentwo.js); a load and
  // a return to the warehouse are the only transfers (loads.js, evening.js)
  if (type !== 'transfer' && [from, to].some((h) => h?.warehouseId && db.prepare("SELECT 1 FROM warehouses WHERE id = ? AND kind = 'vehicle'").get(h.warehouseId))) throw new StockError("Agent mashinasidagi mahsulot agentniki: uni faqat agentning o'zi hisobdan chiqaradi");
  const date = input.date && !Number.isNaN(Date.parse(input.date)) ? new Date(input.date).toISOString() : nowIso();
  const doc = { type, mode: null, reason_id: null, charge_user: null };
  let lines;
  let status = 'draft';
  if (type === 'opening') {
    if (!to?.warehouseId) throw new StockError('Omborni tanlang');
    lines = cleanLines(db, input.lines, { needCost: true });
  } else if (type === 'transfer') {
    if (!from || !to) throw new StockError('Kimdan va kimga topshirilishini tanlang');
    if (holderKey(from) === holderKey(to)) throw new StockError('O\'ziga topshirib bo\'lmaydi');
    lines = cleanLines(db, input.lines).map((l) => (lot ? { ...l, meta: { lot } } : l));
    status = 'sent';
    // "Ko'chirish" (admin panel): warehouse → warehouse, posted at once, each line of one status
    if (input.direct === true) {
      if (!isCountPlace(db, from.warehouseId) || !isCountPlace(db, to.warehouseId)) {
        throw new StockError("Faqat ombordan omborga ko'chiriladi (bosqich va mashina emas; Tayyor mahsulot va Vozvrat ombori mumkin)");
      }
      lines = lines.map((l, i) => {
        const st = lineStatus(db, from.warehouseId, l.productId, input.lines[i]?.status);
        moveBan(db, from.warehouseId, to.warehouseId, l.productId, st);
        return { ...l, meta: { status: st } };
      });
      const seen = new Set();
      for (const l of lines) {
        const k = `${l.productId}:${l.meta.status}`;
        if (seen.has(k)) throw new StockError(`"${productName(db, l.productId)}" ikki marta yozilgan — bitta qatorga jamlang`);
        seen.add(k);
      }
      doc.direct = true;
    }
  } else if (type === 'writeoff') {
    if (!from) throw new StockError('Qayerdan hisobdan chiqarilishini tanlang');
    const reason = db.prepare("SELECT * FROM stock_reasons WHERE id = ? AND active = 1 AND section = 'warehouse'").get(Number(input.reasonId));
    if (!reason) throw new StockError('Sababni tanlang');
    doc.reason_id = reason.id;
    const charge = Number(input.chargeUserId);
    if (Number.isInteger(charge) && charge > 0) {
      if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(charge)) throw new StockError('Xodim topilmadi');
      doc.charge_user = charge;
    } else if (reason.charge === 'staff' && input.chargeCompany) {
      // a staff reason may still go to the company: "Kompaniya" chosen instead of a person
    } else if (reason.charge === 'staff') {
      // "Xodim aybi bilan": the holder pays if goods were in their hands, otherwise someone must be chosen.
      if (!from.userId) throw new StockError('Qaysi xodim hisobiga yozilishini tanlang');
      doc.charge_user = from.userId;
    }
    // "Idishsiz": a piece product whose Tex karta has a container gives its container and
    // label back (see postDoc); any other line (or an old client) is written off whole.
    lines = cleanLines(db, input.lines).map((l, i) => {
      const raw = input.lines[i];
      const p = db.prepare('SELECT kind, pack_id FROM products WHERE id = ?').get(l.productId);
      const m = raw?.pack === 'without' && p?.kind === 'finished' && p.pack_id ? { pack: 'without' } : raw?.pack === 'with' ? { pack: 'with' } : null;
      return { ...l, meta: lot ? { ...m, lot } : m };
    });
  } else if (type === 'inventory') {
    // one common stock: every count is of all of it (the Muddati o'tgan row alone only from an old app)
    if (commonStore(db) && (!to || (commonPlaces(db).includes(to.warehouseId) && to.warehouseId !== stageIdOf(db, 'returns')))) to = { warehouseId: commonStore(db) };
    // One warehouse per count (user decision 2026-12-09); each line has a status
    // (Yangi / Yuvilgan / Muddati o'tgan) and is compared with that status' stock only.
    if (!to?.warehouseId) throw new StockError('Omborni tanlang');
    if (!isInventoryPlace(db, to.warehouseId)) throw new StockError("Bu joyda inventarizatsiya qilinmaydi (bosqich yoki mashina)");
    doc.mode = input.mode === 'full' ? 'full' : 'partial';
    lines = statusLines(db, to.warehouseId, input.lines, cleanLines(db, input.lines, { allowZero: true }));
    const charge = Number(input.chargeUserId);
    if (Number.isInteger(charge) && charge > 0) doc.charge_user = charge;
  }
  const note = input.note == null ? null : String(input.note).slice(0, 500);
  const run = db.transaction(() => {
    const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, from_user, to_wh, to_user, mode, reason_id, charge_user, note, created_by, created_by_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(uuid, type, nextNumber(db, type), status, date,
      from?.warehouseId ?? null, from?.userId ?? null, to?.warehouseId ?? null, to?.userId ?? null,
      doc.mode, doc.reason_id, doc.charge_user, note, actor, userId).lastInsertRowid);
    const ins = db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, unit_cost, expires_at, meta, sort) VALUES (?, ?, ?, ?, ?, ?, ?)');
    lines.forEach((l, i) => ins.run(id, l.productId, l.qty, l.unitCost, l.expiresAt, l.meta ? JSON.stringify(l.meta) : null, i));
    if (type === 'inventory') saveKinds(db, id, input.kinds);
    if (doc.direct) {
      db.prepare("UPDATE docs SET source = 'move' WHERE id = ?").run(id);
      postDocTx(db, id, actor);
      return id;
    }
    // Inventory counts start as drafts unless asked to post; the rest post right away unless asked not to.
    const shouldPost = status === 'draft' && (type === 'inventory' ? input.post === true : input.post !== false);
    if (shouldPost) postDocTx(db, id, actor, { ...(input.charges === undefined ? {} : { charges: input.charges }), ...(input.surplusCosts === undefined ? {} : { surplusCosts: input.surplusCosts }) });
    return id;
  });
  return getDoc(db, run());
}

// "Qisman" inventory: only these product kinds are counted (none = all of them, "To'liq")
const saveKinds = (db, id, kinds) => {
  const list = [...new Set((Array.isArray(kinds) ? kinds : []).map(String))].filter((k) => /^[a-z_]{2,20}$/.test(k));
  const m = meta(getDoc(db, id).meta);
  if (list.length) m.kinds = list; else delete m.kinds;
  db.prepare('UPDATE docs SET meta = ? WHERE id = ?').run(JSON.stringify(m), id);
};
// Replace the lines of a draft (inventory counts are typically saved several times).
export function updateDraft(db, id, input) {
  const d = getDoc(db, id);
  if (!d) throw new StockError('Hujjat topilmadi');
  if (d.status !== 'draft') throw new StockError('Faqat qoralamani o\'zgartirish mumkin');
  let lines = cleanLines(db, input.lines, { allowZero: d.type === 'inventory', needCost: d.type === 'opening' });
  if (d.type === 'inventory') {
    if (!d.to_wh) throw new StockError("Eski (omborsiz) sanoq — uni bekor qilib, omborni tanlab yangidan kiriting");
    lines = statusLines(db, d.to_wh, input.lines, lines);
  }
  db.transaction(() => {
    db.prepare('DELETE FROM doc_lines WHERE doc_id = ?').run(id);
    const ins = db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, unit_cost, expires_at, meta, sort) VALUES (?, ?, ?, ?, ?, ?, ?)');
    lines.forEach((l, i) => ins.run(id, l.productId, l.qty, l.unitCost, l.expiresAt, l.meta ? JSON.stringify(l.meta) : null, i));
    if (input.note !== undefined) db.prepare('UPDATE docs SET note = ? WHERE id = ?').run(input.note == null ? null : String(input.note).slice(0, 500), id);
    if (input.mode !== undefined && d.type === 'inventory') db.prepare('UPDATE docs SET mode = ? WHERE id = ?').run(input.mode === 'full' ? 'full' : 'partial', id);
    if (input.kinds !== undefined && d.type === 'inventory') saveKinds(db, id, input.kinds);
  })();
  return getDoc(db, id);
}

// opts.charges (inventory only): who pays the shortage, [{ userId, amount }]; what is
// left goes to the company. A shortage is never booked silently: posting an
// inventory with a shortage and no decision is refused with the amounts, so the
// screen can ask. [] = all to the company.
export function postDoc(db, id, actor, opts = {}) {
  db.transaction(() => postDocTx(db, id, actor, opts))();
  return getDoc(db, id);
}

// What posting an inventory draft would do (book, counted, difference, value),
// without changing anything: it is posted inside a transaction that is rolled back.
const PREVIEW = Symbol('preview');
export function inventoryPreview(db, id) {
  const d = getDoc(db, id);
  if (!d || d.type !== 'inventory') throw new StockError('Inventarizatsiya topilmadi');
  if (d.status !== 'draft') throw new StockError('Faqat qoralama uchun');
  let out;
  try {
    db.transaction(() => {
      const r = postDocTx(db, id, 'preview', { charges: [] });
      out = { ...r, lines: docDetail(db, id).lines.filter((l) => Math.abs(l.diff ?? 0) > EPS) };
      throw PREVIEW;
    })();
  } catch (e) { if (e !== PREVIEW) throw e; }
  return out;
}

function cleanCharges(db, charges, loss) {
  if (!Array.isArray(charges)) throw new StockError("Xodimlar hisobi noto'g'ri");
  const out = new Map();
  for (const c of charges) {
    const userId = Number(c?.userId); const amount = r2(c?.amount);
    if (!Number.isInteger(userId) || !db.prepare('SELECT 1 FROM users WHERE id = ?').get(userId)) throw new StockError('Xodim topilmadi');
    if (!Number.isFinite(amount) || amount < 0) throw new StockError("Summa noto'g'ri");
    out.set(userId, r2((out.get(userId) ?? 0) + amount));
  }
  const total = r2([...out.values()].reduce((a, x) => a + x, 0));
  if (total > r2(loss) + 0.01) throw new StockError(`Xodimlarga yozilgan summa (${total}) kamomaddan (${r2(loss)}) ko'p`, { loss: r2(loss) });
  return { list: [...out].map(([userId, amount]) => ({ userId, amount })), total };
}

function postDocTx(db, id, actor, opts = {}) {
  const d = getDoc(db, id);
  if (!d) throw new StockError('Hujjat topilmadi');
  const okFrom = d.type === 'transfer' ? 'sent' : 'draft';
  if (d.status !== okFrom) throw new StockError(d.status === 'posted' ? 'Hujjat allaqachon o\'tkazilgan' : 'Bu hujjatni o\'tkazib bo\'lmaydi');
  const at = d.type === 'opening' || d.type === 'inventory' ? d.doc_date : nowIso();
  const ctx = { doc: d, at, touched: new Set() };
  const lines = linesOf(db, id);
  let result = {};

  if (d.type === 'opening' || d.type === 'milk_in') {
    const to = toOf(d);
    lines.forEach((l, i) => {
      const cost = l.meta && meta(l.meta).cost != null ? meta(l.meta).cost : r2(l.qty * (l.unit_cost ?? 0));
      const h = d.type === 'opening' && to.warehouseId && to.warehouseId === commonStore(db) ? { warehouseId: homeOf(db, l.product_id) } : to;
      addIn(db, ctx, { productId: l.product_id, h, qty: l.qty, cost, lineId: l.id,
        lot: { unitCost: l.qty > 0 ? cost / l.qty : 0, expiresAt: l.expires_at, producedAt: d.type === 'opening' ? d.doc_date : at, seq: i + 1 } });
    });
  } else if (d.type === 'transfer') {
    const from = fromOf(d); const to = toOf(d);
    for (const l of lines) {
      const st = d.source === 'move' ? meta(l.meta).status ?? null : null;
      if (st) moveBan(db, from.warehouseId, to.warehouseId, l.product_id, st);
      moveStock(db, ctx, { productId: l.product_id, from, to, qty: l.qty, lineId: l.id, only: st ? bookStatus(db, from.warehouseId, l.product_id, st) : null, lot: meta(l.meta).lot ?? null });
    }
  } else if (d.type === 'writeoff') {
    const from = fromOf(d);
    const reason = db.prepare('SELECT * FROM stock_reasons WHERE id = ?').get(d.reason_id);
    let total = 0;
    const back = new Map(); // container / label → { qty, cost }
    for (const l of lines) {
      // one common stock: the product's own place, or the one that has enough
      let h = from;
      if (from.warehouseId && from.warehouseId === commonStore(db)) {
        const spots = commonSpots(db, l.product_id, 'new').map((x) => x.wh);
        h = { warehouseId: spots.find((w) => productBalance(db, { warehouseId: w }, l.product_id) >= l.qty - EPS) ?? spots[0] };
      }
      const cost = r2(takeOut(db, ctx, { productId: l.product_id, h, qty: l.qty, lineId: l.id, lot: meta(l.meta).lot ?? null }).reduce((a, t) => a + t.cost, 0));
      if (meta(l.meta).pack !== 'without') { total += cost; continue; }
      // as in Oxliq: the container and label go back "Yuvilgan" at their last purchase price
      // (never more than the product's cost); only the rest is written off
      const p = db.prepare('SELECT pack_id, label_id FROM products WHERE id = ?').get(l.product_id);
      const parts = [p.pack_id, p.label_id].filter(Boolean).map((pid) => ({ pid, cost: r2(lastPurchaseCost(db, pid) * l.qty) }));
      const sum = parts.reduce((a, x) => a + x.cost, 0);
      const k = sum > cost && sum > 0 ? cost / sum : 1;
      let kept = 0;
      for (const x of parts) {
        const c = r2(x.cost * k); kept += c;
        const cur = back.get(x.pid) ?? { qty: 0, cost: 0 };
        back.set(x.pid, { qty: r3(cur.qty + l.qty), cost: r2(cur.cost + c) });
      }
      total += r2(cost - kept);
    }
    let sort = lines.length;
    for (const [pid, x] of back) {
      const to = washedWarehouse(db);
      if (!to) throw new StockError("Sozlamalarda \"Yuvilgan idishlar ombori\" tanlanmagan — idishni qaytarib bo'lmaydi");
      const lid = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, unit_cost, meta, sort) VALUES (?, ?, ?, ?, ?, ?)')
        .run(d.id, pid, x.qty, r2(x.cost / x.qty), JSON.stringify({ role: 'back', to, status: 'washed' }), sort++).lastInsertRowid);
      const lot = addIn(db, ctx, { productId: pid, h: { warehouseId: to }, qty: x.qty, cost: x.cost, lot: { unitCost: r2(x.cost / x.qty), seq: sort }, lineId: lid, kind: 'writeoff_back' });
      db.prepare("UPDATE lots SET status = 'washed' WHERE id = ?").run(lot);
    }
    total = r2(total);
    if (d.charge_user) chargeStaff(db, ctx, d.charge_user, total, 'writeoff', reason?.name);
    else lossPnl(db, ctx, reason, 'warehouse', total, reason?.name);
  } else if (d.type === 'inventory') {
    // one warehouse; each line is one product in one status, compared with that status only
    const wh = toOf(d);
    if (!wh?.warehouseId) throw new StockError("Eski (omborsiz) sanoq — uni bekor qilib, omborni tanlab yangidan kiriting");
    const W = wh.warehouseId;
    const common = W === commonStore(db);
    const kinds = meta(d.meta).kinds ?? null;
    // where each product of a status is read and corrected, and what should be on the shelf
    const spotsOf = (pid, st) => (common ? commonSpots(db, pid, st) : [{ wh: W, st: bookStatus(db, W, pid, st) }]);
    const bookOf = (pid, st) => r3(spotsOf(pid, st).reduce((a, x) => a + exactBalance(db, { warehouseId: x.wh }, pid, x.st), 0) - (common && st !== 'expired' ? reservedOf(db, pid, st) : 0));
    const kindOf = (pid) => db.prepare('SELECT kind FROM products WHERE id = ?').get(pid)?.kind;
    const stOf = (l) => meta(l.meta).status ?? statusesAt(db, W, kindOf(l.product_id))[0];
    const counted = new Map(lines.map((l) => [`${l.product_id}:${stOf(l)}`, { ...l, status: stOf(l) }]));
    if (d.mode === 'full') {
      // Everything in the warehouse that was not counted (per status) is counted as zero.
      const all = common ? commonPlaces(db) : [W];
      const held = db.prepare(`SELECT DISTINCT product_id FROM (SELECT product_id FROM stock_moves WHERE warehouse_id IN (${all.map(() => '?').join(',')})
        GROUP BY product_id, warehouse_id, lot_id HAVING ABS(SUM(qty)) > ${EPS})`).all(...all);
      for (const p of held) {
        if (kinds && !kinds.includes(kindOf(p.product_id))) continue;
        for (const st of statusesAt(db, W, kindOf(p.product_id))) {
          const k = `${p.product_id}:${st}`;
          if (counted.has(k)) continue;
          if (Math.abs(bookOf(p.product_id, st)) <= EPS) continue;
          const lid = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, meta, sort) VALUES (?, ?, 0, ?, ?)').run(id, p.product_id, JSON.stringify({ status: st }), 9999).lastInsertRowid);
          counted.set(k, { id: lid, product_id: p.product_id, qty: 0, status: st });
        }
      }
    }
    let loss = 0; let surplus = 0; let seq = 0;
    // A surplus comes in at a cost someone who sees costs enters (the last purchase
    // price is offered); without it the count waits as a draft.
    const given = opts.surplusCosts && typeof opts.surplusCosts === 'object' ? opts.surplusCosts : null;
    const noCost = [];
    for (const l of counted.values()) {
      const spots = spotsOf(l.product_id, l.status);
      const book = bookOf(l.product_id, l.status);
      const diff = r3(l.qty - book);
      const last = diff > EPS ? lastInCost(db, l.product_id) : null;
      const suggest = diff > EPS ? (last?.cost ?? lastPurchaseCost(db, l.product_id)) : null; // the preview's estimate only
      db.prepare('UPDATE doc_lines SET meta = ? WHERE id = ?').run(JSON.stringify({ status: l.status, book, diff, ...(suggest != null ? { suggest_cost: suggest } : {}), ...(last ? { last_cost: last } : {}) }), l.id);
      if (diff > EPS) {
        const g = given?.[l.id] ?? given?.[`${l.product_id}:${l.status}`] ?? given?.[l.product_id] ?? given?.[String(l.product_id)];
        if (actor !== 'preview' && !(g !== undefined && g !== null && g !== '' && Number(g) >= 0)) {
          noCost.push(`${productName(db, l.product_id)}${l.status !== 'new' ? ` (${LOT_STATUSES[l.status].toLowerCase()})` : ''}`);
          continue;
        }
        const unit = actor === 'preview' && (g === undefined || g === null || g === '') ? suggest : r2(Number(g));
        const cost = r2(diff * unit);
        const lot = addIn(db, ctx, { productId: l.product_id, h: { warehouseId: spots[0].wh }, qty: diff, cost, lineId: l.id, kind: 'surplus', lot: { unitCost: unit, seq: ++seq } });
        if (lot && l.status !== 'new') db.prepare('UPDATE lots SET status = ? WHERE id = ?').run(l.status, lot);
        surplus += cost;
      } else if (diff < -EPS) {
        let need = -diff;
        spots.forEach((x, i) => {
          if (need <= EPS) return;
          const has = lotBalances(db, { warehouseId: x.wh }, l.product_id).filter((y) => y.qty > EPS && lotIs(y, x.st)).reduce((a, y) => a + y.qty, 0);
          const q = i === spots.length - 1 ? need : r3(Math.min(need, has));
          if (q <= EPS) return;
          loss += takeOut(db, ctx, { productId: l.product_id, h: { warehouseId: x.wh }, qty: q, lineId: l.id, kind: 'shortage', only: x.st }).reduce((a, t) => a + t.cost, 0);
          need = r3(need - q);
        });
      }
    }
    if (noCost.length) throw new StockError(`Ortiqcha chiqdi — tannarxini kiriting: ${noCost.join(', ')}`, { needDecision: true, needCost: true });
    loss = r2(loss); surplus = r2(surplus);
    if (loss > 0.004) {
      let charges = opts.charges;
      if (charges === undefined && d.charge_user) charges = [{ userId: d.charge_user, amount: loss }];
      if (charges === undefined) {
        throw new StockError('Kamomad chiqdi: kim hisobiga yozilishini tanlang', { needDecision: true, loss, surplus });
      }
      const { list, total } = cleanCharges(db, charges, loss);
      for (const c of list) chargeStaff(db, ctx, c.userId, c.amount, 'inventory', 'Inventarizatsiya kamomadi');
      if (stockPnlOn(db, 'loss')) pnl(db, ctx, 'stock_loss', loss - total);
      if (list.length) db.prepare('UPDATE docs SET meta = ? WHERE id = ?').run(JSON.stringify({ ...meta(d.meta), charges: list }), id);
    }
    if (stockPnlOn(db, 'surplus')) pnl(db, ctx, 'stock_surplus', surplus);
    result = { loss, surplus };
  }
  db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ? WHERE id = ?").run(actor, nowIso(), id);
  closeDocAlerts(db, id, actor);
  negativeAlerts(db, ctx);
  return result;
}

// Receiver declines a hand-over: nothing moves, the sender keeps the goods.
export function rejectDoc(db, id, actor, reason) {
  const d = getDoc(db, id);
  if (!d) throw new StockError('Hujjat topilmadi');
  if (d.status !== 'sent') throw new StockError('Faqat qabul kutayotgan topshirishni rad etish mumkin');
  if (!reason) throw new StockError('Sababini yozing');
  db.prepare("UPDATE docs SET status = 'rejected', rejected_by = ?, rejected_at = ?, reject_reason = ? WHERE id = ?").run(actor, nowIso(), String(reason).slice(0, 300), id);
  return getDoc(db, id);
}

// Cancel: a draft or a not-yet-accepted hand-over simply closes; a posted
// document is reversed exactly (stock, staff charges, profit and loss).
export function cancelDoc(db, id, actor, reason) {
  const d = getDoc(db, id);
  if (!d) throw new StockError('Hujjat topilmadi');
  if (d.source === 'shift') throw new StockError('Sut kirimi smenadan avtomatik yaratilgan; uni bekor qilib bo\'lmaydi');
  if (d.source === 'production') throw new StockError('Ishlab chiqarish hujjati topshiriq orqali bekor qilinadi');
  if (d.source === 'prod_shift') throw new StockError('Texnolog smenasi yakunini bekor qilib bo\'lmaydi');
  if (d.source === 'agent' || d.source === 'agent_cash') throw new StockError('Agent hujjatini bu yerdan bekor qilib bo\'lmaydi');
  if (d.source === 'evening') throw new StockError('Kechki qaytarish hujjatini bu yerdan bekor qilib bo\'lmaydi');
  if (d.source === 'pos') throw new StockError("Oddiy sotuv hujjati bu yerdan bekor qilinmaydi");
  if (d.source === 'oxliq') throw new StockError("Oxliq hujjati Oxliq bo'limidan bekor qilinadi");
  if (d.source === 'reprocess') throw new StockError("Qayta ishlash hujjati Qayta ishlash bo'limidan bekor qilinadi");
  if (d.source === 'visit') throw new StockError('Do\'kon tashrifi hujjatini bu yerdan bekor qilib bo\'lmaydi');
  if (d.source === 'direct') throw new StockError("Agentning do'kondagi amali Agent → Amallar tarixidan bekor qilinadi");
  if (d.type === 'cost_set') throw new StockError("Tannarx o'zgarishi Ombor → Tannarxni o'zgartirish sahifasidan bekor qilinadi");
  if (d.source === 'load') throw new StockError('Agent yuklamasi Savdo → Yuklama bo\'limidan bekor qilinadi');
  if (d.status === 'cancelled' || d.status === 'rejected') throw new StockError('Hujjat allaqachon yopilgan');
  if (!reason) throw new StockError('Bekor qilish sababini yozing');
  db.transaction(() => cancelDocTx(db, d, actor, reason))();
  return getDoc(db, id);
}

// Reverse a document inside the caller's transaction (also used by production).
// force: the caller posts it again right after (a corrected partiya), so no balance check here.
// exact: everything goes back to the very place it was taken from (a Partiya card posted again)
export function cancelDocTx(db, d, actor, reason, { force = false, exact = false } = {}) {
  const id = d.id;
  {
    if (d.status === 'posted') {
      const ctx = { doc: d, at: nowIso(), touched: new Set() };
      const moves = db.prepare('SELECT * FROM stock_moves WHERE doc_id = ? ORDER BY id').all(id);
      // One common stock: goods sold or written off from a stage before it was switched on come
      // back into the common stock — stages hold nothing any more.
      const common = !exact && (['sale', 'writeoff', 'oxliq'].includes(d.type) || d.source === 'expire') && commonStore(db) ? commonPlaces(db) : null;
      const isStage = (wh) => !!db.prepare('SELECT 1 FROM warehouses WHERE id = ? AND is_stage = 1').get(wh);
      const backTo = (m) => {
        if (!common || m.qty >= 0 || common.includes(m.warehouse_id) || !isStage(m.warehouse_id)) return m.warehouse_id;
        return homeOf(db, m.product_id, db.prepare('SELECT status FROM lots WHERE id = ?').get(m.lot_id)?.status) ?? m.warehouse_id;
      };
      for (const m of moves) {
        insertMove(db, ctx, { lineId: m.line_id, productId: m.product_id, lotId: m.lot_id,
          h: m.warehouse_id ? { warehouseId: backTo(m) } : { userId: m.holder_id }, qty: -m.qty, cost: -m.cost, kind: 'reversal' });
      }
      // No lot may end up below zero where that is not allowed (it was already used further down the chain).
      const seen = new Set();
      for (const m of moves) {
        const h = m.warehouse_id ? { warehouseId: m.warehouse_id } : { userId: m.holder_id };
        const key = `${holderKey(h)}:${m.product_id}:${m.lot_id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const [cond, v] = holderCond(h);
        const q = db.prepare(`SELECT ROUND(COALESCE(SUM(qty), 0), 3) AS q FROM stock_moves WHERE ${cond} AND product_id = ? AND lot_id IS ?`).get(v, m.product_id, m.lot_id).q;
        if (!force && q < -EPS && !allowNegative(db, h)) {
          throw new StockError(`Bekor qilib bo'lmaydi: ${productName(db, m.product_id)} "${holderName(db, h)}" dan allaqachon boshqa joyga ketgan`);
        }
      }
      db.prepare(`INSERT INTO party_entries (party_type, party_id, amount, kind, doc_id, note, at)
        SELECT party_type, party_id, -amount, 'reversal', doc_id, 'Bekor qilindi', ? FROM party_entries WHERE doc_id = ? AND kind <> 'reversal'`).run(ctx.at, id);
      db.prepare(`INSERT INTO pnl_entries (kind, code, line, amount, doc_id, note, at)
        SELECT kind, code, line, -amount, doc_id, 'Bekor qilindi', ? FROM pnl_entries WHERE doc_id = ?`).run(ctx.at, id);
      db.prepare(`INSERT INTO cash_entries (cashbox_id, amount, method_id, doc_id, kind, note, at)
        SELECT cashbox_id, -amount, method_id, doc_id, 'reversal', 'Bekor qilindi', ? FROM cash_entries WHERE doc_id = ? AND COALESCE(kind, '') <> 'reversal'`).run(ctx.at, id);
      negativeAlerts(db, ctx);
    }
    closeDocAlerts(db, id, actor);
    db.prepare("UPDATE docs SET status = 'cancelled', cancelled_by = ?, cancelled_at = ?, cancel_reason = ? WHERE id = ?").run(actor, nowIso(), String(reason).slice(0, 300), id);
  }
}

// ---------------------------------------------------------------- milk from shifts
// The warehouse accepted milk goes to: the setting, else the first raw-milk
// warehouse, else one is created.
export function milkWarehouse(db) {
  const set = Number(getSetting(db, 'erp_milk_warehouse'));
  if (set && db.prepare('SELECT 1 FROM warehouses WHERE id = ? AND active = 1').get(set)) return set;
  let w = db.prepare("SELECT id FROM warehouses WHERE kind = 'raw_milk' AND active = 1 ORDER BY sort, id LIMIT 1").get()?.id;
  if (!w) w = Number(db.prepare("INSERT INTO warehouses (name, kind) VALUES ('Sut ombori', 'raw_milk')").run().lastInsertRowid);
  setSetting(db, 'erp_milk_warehouse', w);
  return w;
}

// ---------------------------------------------------------------- a product's own warehouse
// Every product has its own warehouse by its kind: raw materials in the raw
// warehouse, packaging and labels in the packaging warehouse, finished goods in
// the finished-goods warehouse... (semi-finished goods live on the stages, so
// they have none). A missing warehouse is created.
// No "standard warehouse" any more (user decision 2026-12-09): any product may lie in any
// warehouse, Xarid / Inventarizatsiya / Boshlang'ich qoldiq name their one warehouse, and
// stock moves between warehouses only by a transfer. The old "Ombor turlari" table stays
// in the database (history, backups) but nothing reads it except the one-time snapshot
// below, which keeps the automatic places exactly where they were.
export function snapshotKindPlaces(db) {
  if (getSetting(db, 'erp_kind_places')) return;
  const map = {};
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'warehouse_types'").get()) {
    for (const t of db.prepare('SELECT * FROM warehouse_types ORDER BY sort, id').all()) {
      let kinds = [];
      try { kinds = JSON.parse(t.product_kinds || '[]'); } catch { kinds = []; }
      for (const k of kinds) if (t.warehouse_id && map[k] == null) map[k] = t.warehouse_id;
    }
  }
  setSetting(db, 'erp_kind_places', JSON.stringify(map));
  if (!getSetting(db, 'erp_washed_wh') && map.pack) setSetting(db, 'erp_washed_wh', map.pack);
  if (!getSetting(db, 'erp_recycled_wh') && map.recycled) setSetting(db, 'erp_recycled_wh', map.recycled);
}
const kindPlaces = (db) => { try { return JSON.parse(getSetting(db, 'erp_kind_places') || '{}'); } catch { return {}; } };
const liveStore = (db, id) => !!id && !!db.prepare("SELECT 1 FROM warehouses WHERE id = ? AND active = 1 AND COALESCE(deleted, 0) = 0 AND kind <> 'vehicle'").get(id);
// Ordinary warehouses goods may be kept in (not stages, vehicles, the expired-goods one).
export const STORE_PLACE = "w.active = 1 AND COALESCE(w.deleted, 0) = 0 AND w.is_stage = 0 AND w.kind NOT IN ('vehicle', 'expired')";

// Sozlamalar → "Yuvilgan idishlar ombori": where washed containers and labels (Oxliq,
// Qayta ishlash, "Idishsiz" write-offs) go.
export function washedWarehouse(db) {
  const set = Number(getSetting(db, 'erp_washed_wh'));
  if (liveStore(db, set)) return set;
  const old = Number(kindPlaces(db).pack);
  if (liveStore(db, old)) return old;
  return db.prepare("SELECT id FROM warehouses WHERE kind = 'pack' AND active = 1 AND COALESCE(deleted, 0) = 0 AND is_stage = 0 ORDER BY sort, id LIMIT 1").get()?.id ?? null;
}

// Sozlamalar → "Qayta ishlangan mahsulot ombori": where a reprocessed product (Suzma...) goes
// when it is in no warehouse yet (otherwise it goes where it already is).
export function recycledWarehouse(db) {
  const set = Number(getSetting(db, 'erp_recycled_wh'));
  return liveStore(db, set) ? set : null;
}

// Where an automatic step (the till, an agent's load, a clean return, production) finds a
// product when nobody names a warehouse — where it really is:
//   finished goods → the Tayyor mahsulot ombori; the main raw material → the milk warehouse;
//   anything else → the ordinary warehouse holding most of it, else the one it last came
//   into, else where its kind used to be kept (snapshot), else nowhere.
export function placeOf(db, productId) {
  const p = db.prepare('SELECT kind FROM products WHERE id = ?').get(productId);
  if (!p) return null;
  if (commonStore(db)) return homeOf(db, productId);
  if (p.kind === 'finished') {
    const fin = db.prepare("SELECT id FROM warehouses WHERE stage_code = 'finished' AND is_stage = 1 AND active = 1").get()?.id;
    if (fin) return fin;
  }
  if (p.kind === 'main_raw') return milkWarehouse(db);
  const most = db.prepare(`SELECT m.warehouse_id id, SUM(m.qty) q FROM stock_moves m JOIN warehouses w ON w.id = m.warehouse_id
    WHERE m.product_id = ? AND ${STORE_PLACE} GROUP BY m.warehouse_id HAVING SUM(m.qty) > ${EPS} ORDER BY q DESC, w.sort, w.id LIMIT 1`).get(productId)?.id;
  if (most) return most;
  const last = db.prepare(`SELECT m.warehouse_id id FROM stock_moves m JOIN warehouses w ON w.id = m.warehouse_id
    WHERE m.product_id = ? AND m.qty > 0 AND ${STORE_PLACE} ORDER BY m.id DESC LIMIT 1`).get(productId)?.id;
  if (last) return last;
  const old = Number(kindPlaces(db)[p.kind]);
  return liveStore(db, old) ? old : null;
}

// Lot status per product kind: containers / labels Yangi | Yuvilgan, finished goods
// Yangi | Muddati o'tgan, everything else Yangi only. In the Tayyor mahsulot ombori finished
// goods are only Yangi; in the Vozvrat ombori everything is Muddati o'tgan (by place).
const KIND_STATUSES = { pack: ['new', 'washed'], label: ['new', 'washed'], finished: ['new', 'expired'] };
export function statusesAt(db, warehouseId, kind) {
  const code = db.prepare('SELECT stage_code FROM warehouses WHERE id = ?').get(warehouseId)?.stage_code;
  if (kind === 'finished' && code === 'finished') return ['new'];
  if (kind === 'finished' && code === 'returns') return ['expired'];
  return KIND_STATUSES[kind] ?? ['new'];
}
// Does a lot row count as this status? (no lot — a minus — is "Yangi")
export const lotIs = (l, status) => (status === 'any' ? true : (l.status || 'new') === status);
// The "status" a count / transfer line works with at a place: the Vozvrat ombori holds
// finished goods whatever their lots say ('any').
const bookStatus = (db, warehouseId, productId, status) => {
  const kind = db.prepare('SELECT kind FROM products WHERE id = ?').get(productId)?.kind;
  const code = db.prepare('SELECT stage_code FROM warehouses WHERE id = ?').get(warehouseId)?.stage_code;
  if (kind === 'finished' && code === 'returns') return 'any';
  return KIND_STATUSES[kind] ? status : 'any';
};
export function exactBalance(db, h, productId, status) {
  return r3(lotBalances(db, h, productId).filter((l) => lotIs(l, status)).reduce((a, l) => a + l.qty, 0));
}
// Places an inventory count / a transfer may use: ordinary warehouses plus the Tayyor
// mahsulot ombori and the Vozvrat ombori (production stages and vehicles are not).
export function isCountPlace(db, warehouseId) {
  return !!db.prepare(`SELECT 1 FROM warehouses w WHERE w.id = ? AND w.active = 1 AND COALESCE(w.deleted, 0) = 0 AND w.kind <> 'vehicle'
    AND (w.is_stage = 0 OR w.stage_code IN ('finished', 'returns'))`).get(warehouseId);
}
// An inventory also counts the technologist's quyma, in its own place (2026-12-16).
export const isInventoryPlace = (db, id) => isCountPlace(db, id) || !!db.prepare("SELECT 1 FROM warehouses WHERE id = ? AND active = 1 AND is_stage = 1 AND stage_code = 'produce'").get(id);
// A line's status from client input, checked against what the product may be at that place.
function lineStatus(db, warehouseId, productId, raw) {
  const p = db.prepare('SELECT name, kind FROM products WHERE id = ?').get(productId);
  const allowed = statusesAt(db, warehouseId, p?.kind);
  const s = raw == null || raw === '' ? allowed[0] : String(raw);
  if (!allowed.includes(s)) {
    const w = db.prepare('SELECT name FROM warehouses WHERE id = ?').get(warehouseId)?.name;
    throw new StockError(`"${p?.name}": "${w}" da ${LOT_STATUSES[s] ?? s} holati bo'lmaydi (${allowed.map((x) => LOT_STATUSES[x]).join(' / ')})`);
  }
  return s;
}

// Once: one "Tayyor mahsulot ombori". "Ombor turlari" had made a second warehouse for
// finished goods next to the "Tayyor mahsulot ombori" stage; the stage becomes the
// finished goods' warehouse, the other one's stock moves there (posted transfers),
// its keepers keep it, and it is switched off (its history stays).
export function mergeFinishedWarehouse(db) {
  if (getSetting(db, 'finished_merged')) return;
  const stage = db.prepare("SELECT * FROM warehouses WHERE stage_code = 'finished' AND is_stage = 1 AND active = 1").get();
  // read the types as they are (never seed them here: that happens once warehouses exist)
  const types = db.prepare('SELECT * FROM warehouse_types').all();
  if (!types.length) return;
  const t = types.find((x) => { try { return JSON.parse(x.product_kinds || '[]').includes('finished'); } catch { return false; } });
  const old = t?.warehouse_id ? db.prepare('SELECT * FROM warehouses WHERE id = ?').get(t.warehouse_id) : null;
  if (stage && t && old && old.id !== stage.id && !old.is_stage && old.kind !== 'vehicle') {
    db.transaction(() => {
      db.prepare('UPDATE warehouse_types SET warehouse_id = ? WHERE id = ?').run(stage.id, t.id);
      // the keepers of the old one keep the goods; selling or loading may not go below zero, as before
      for (const k of db.prepare('SELECT * FROM warehouse_keepers WHERE warehouse_id = ?').all(old.id)) {
        db.prepare('INSERT OR IGNORE INTO warehouse_keepers (warehouse_id, user_id, kind, actions) VALUES (?, ?, ?, ?)').run(stage.id, k.user_id, k.kind ?? 'full', k.actions ?? null);
      }
      db.prepare('UPDATE warehouses SET allow_negative = ? WHERE id = ?').run(old.allow_negative ? 1 : 0, stage.id);
      const left = db.prepare('SELECT m.product_id, ROUND(SUM(m.qty), 6) q FROM stock_moves m WHERE m.warehouse_id = ? GROUP BY m.product_id HAVING ABS(SUM(m.qty)) > ?').all(old.id, EPS);
      for (const r of left) {
        if (r.q < 0) continue; // a negative balance stays to be settled there
        const d = createDoc(db, { type: 'transfer', from: { warehouseId: old.id }, to: { warehouseId: stage.id }, lines: [{ productId: r.product_id, qty: r.q }],
          note: "Ikkita \"Tayyor mahsulot ombori\" bittaga birlashtirildi" }, { actor: 'system' });
        postDoc(db, d.id, 'system');
      }
      const still = db.prepare('SELECT 1 FROM stock_moves WHERE warehouse_id = ? GROUP BY product_id HAVING ABS(SUM(qty)) > ? LIMIT 1').get(old.id, EPS);
      if (!still) db.prepare("UPDATE warehouses SET active = 0, name = name || ' (birlashtirildi)' WHERE id = ?").run(old.id);
    })();
  }
  setSetting(db, 'finished_merged', '1');
}

// Kept in warehouses, never at stages: only semi-finished and finished goods follow the Tex karta
export const STORE_KINDS = new Set(['main_raw', 'raw', 'pack', 'label', 'recycled', 'other']);

// Once (2026-12-04): stages hold no milk, raw materials, containers or labels. What is left at a
// production stage goes to its own warehouse; a minus there is filled from that warehouse
// (those were really used from it). A line that cannot move (not enough there) stays.
export function clearStageStock(db) {
  if (getSetting(db, 'stage_stock_cleared')) return;
  const kinds = [...STORE_KINDS];
  const rows = db.prepare(`SELECT m.warehouse_id, m.product_id, ROUND(SUM(m.qty), 6) AS q FROM stock_moves m
    JOIN warehouses w ON w.id = m.warehouse_id JOIN products p ON p.id = m.product_id
    WHERE w.is_stage = 1 AND COALESCE(w.stage_code, '') <> 'finished' AND p.kind IN (${kinds.map(() => '?').join(',')})
    GROUP BY m.warehouse_id, m.product_id HAVING ABS(SUM(m.qty)) > ${EPS}`).all(...kinds);
  for (const r of rows) {
    const home = placeOf(db, r.product_id);
    if (!home || home === r.warehouse_id || db.prepare('SELECT is_stage FROM warehouses WHERE id = ?').get(home)?.is_stage) continue;
    const [from, to] = r.q > 0 ? [r.warehouse_id, home] : [home, r.warehouse_id];
    try {
      db.transaction(() => {
        const d = createDoc(db, { type: 'transfer', from: { warehouseId: from }, to: { warehouseId: to }, lines: [{ productId: r.product_id, qty: Math.abs(r.q) }],
          note: r.q > 0 ? "Bosqichda xomashyo / idish / etiketka saqlanmaydi — o'z omboriga" : "Bosqichdagi minus o'z omboridan yopildi (bosqichda saqlanmaydi)" }, { actor: 'system' });
        if (getDoc(db, d.id).status !== 'posted') postDoc(db, d.id, 'system'); // a hand-over: posted at once
      })();
    } catch (e) {
      if (!(e instanceof StockError)) throw e;
    }
  }
  setSetting(db, 'stage_stock_cleared', '1');
}

// A wrong minus at a place is wiped out at no cost (user request 2026-12-09): the balance goes to
// zero by an entry of the same estimated cost the minus was taken at, so nothing reaches
// Foyda-zarar and the goods already made from it keep their cost; its open links close.
export function clearNegative(db, { warehouseId, productId, note = null, actor = 'system' }) {
  return db.transaction(() => {
    const bal = r3(productBalance(db, { warehouseId }, productId));
    if (!(bal < -EPS)) return null;
    const neg = db.prepare('SELECT ROUND(SUM(qty), 3) q, ROUND(SUM(cost), 2) c FROM stock_moves WHERE warehouse_id = ? AND product_id = ? AND lot_id IS NULL').get(warehouseId, productId);
    const qty = -bal;
    const cost = neg?.q < -EPS ? r2(-neg.c * Math.min(1, qty / -neg.q)) : r2(qty * lastUnitCost(db, productId));
    const p = db.prepare('SELECT name FROM products WHERE id = ?').get(productId);
    const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, to_wh, source, note, created_by, posted_by, posted_at)
      VALUES (?, 'neg_clear', ?, 'posted', ?, ?, 'system', ?, ?, ?, ?)`).run(randomUUID(), nextNumber(db, 'neg_clear'), nowIso(), warehouseId,
      note ?? `${p?.name ?? 'Mahsulot'}: minus qoldiq xarajatsiz tozalandi`, actor, actor, nowIso()).lastInsertRowid);
    const ctx = { doc: getDoc(db, id), at: nowIso(), touched: new Set() };
    const lid = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, sort) VALUES (?, ?, ?, 0)').run(id, productId, qty).lastInsertRowid);
    insertMove(db, ctx, { lineId: lid, productId, lotId: null, h: { warehouseId }, qty, cost, kind: 'settle' });
    const lots = db.prepare(`SELECT DISTINCT lot_id FROM neg_links WHERE warehouse_id = ? AND product_id = ? AND open_qty > ${EPS} AND lot_id IS NOT NULL`).all(warehouseId, productId).map((r) => r.lot_id);
    db.prepare(`UPDATE neg_links SET open_qty = 0 WHERE warehouse_id = ? AND product_id = ? AND open_qty > ${EPS}`).run(warehouseId, productId);
    for (const l of lots) if (!db.prepare(`SELECT 1 FROM neg_links WHERE lot_id = ? AND open_qty > ${EPS}`).get(l)) db.prepare('UPDATE lots SET provisional = 0 WHERE id = ?').run(l);
    return { docId: id, qty, cost };
  })();
}
// Once (2026-12-09): "Mayizli tvorog KG" stood below zero at a stage (poured from the stage
// while it really came from a warehouse) — wiped out at no cost.
export function clearMayizliMinus(db) {
  if (getSetting(db, 'fix_mayizli_minus_v1')) return;
  const rows = db.prepare(`SELECT m.warehouse_id, m.product_id FROM stock_moves m JOIN warehouses w ON w.id = m.warehouse_id JOIN products p ON p.id = m.product_id
    WHERE w.is_stage = 1 AND p.kind = 'semi' AND lower(p.name) LIKE '%mayizli%tvorog%'
    GROUP BY m.warehouse_id, m.product_id HAVING SUM(m.qty) < -${EPS}`).all();
  for (const r of rows) clearNegative(db, { warehouseId: r.warehouse_id, productId: r.product_id });
  setSetting(db, 'fix_mayizli_minus_v1', '1');
}

// A wrong leftover at a place (above or below zero) is wiped out at no cost (user request
// 2026-12-09): a minus as in clearNegative; a plus leaves by its own lots at their cost, and
// nothing reaches Foyda-zarar or any other report (doc MQ).
// qty: only this much of a plus, the oldest lots first (the rest stays).
export function clearLeftover(db, { warehouseId, productId, qty = null, note = null, actor = 'system' }) {
  const bal = r3(productBalance(db, { warehouseId }, productId));
  if (bal < -EPS) return clearNegative(db, { warehouseId, productId, note, actor });
  if (!(bal > EPS)) return null;
  const out = qty == null ? bal : r3(Math.min(bal, Number(qty)));
  if (!(out > EPS)) throw new StockError("Miqdor noto'g'ri");
  return db.transaction(() => {
    const p = db.prepare('SELECT name FROM products WHERE id = ?').get(productId);
    const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, source, note, created_by, posted_by, posted_at)
      VALUES (?, 'neg_clear', ?, 'posted', ?, ?, 'system', ?, ?, ?, ?)`).run(randomUUID(), nextNumber(db, 'neg_clear'), nowIso(), warehouseId,
      note ?? `${p?.name ?? 'Mahsulot'}: bosqichda qolib ketgan qoldiq xarajatsiz tozalandi`, actor, actor, nowIso()).lastInsertRowid);
    const ctx = { doc: getDoc(db, id), at: nowIso(), touched: new Set() };
    const lid = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, sort) VALUES (?, ?, ?, 0)').run(id, productId, out).lastInsertRowid);
    takeOut(db, ctx, { productId, h: { warehouseId }, qty: out, lineId: lid, kind: 'settle', allowNeg: true });
    return { docId: id, qty: -out };
  })();
}
// What stands at the production stages (the Tayyor mahsulot ombori and the Vozvrat ombori are
// warehouses, not stages), with its lots; and the work still open there. For the one-off
// clean-up before stages stop holding stock (user request 2026-12-16).
const PROD_STAGE = "w.is_stage = 1 AND COALESCE(w.stage_code, '') NOT IN ('finished', 'returns')";
export function stageLeftovers(db) {
  const items = db.prepare(`SELECT m.warehouse_id, w.name AS stage, w.stage_code AS code, m.product_id, p.name AS product, p.unit, p.kind, ROUND(SUM(m.qty), 3) AS qty, MAX(m.at) AS last_at
    FROM stock_moves m JOIN warehouses w ON w.id = m.warehouse_id JOIN products p ON p.id = m.product_id WHERE ${PROD_STAGE}
    GROUP BY m.warehouse_id, m.product_id HAVING ABS(SUM(m.qty)) > ${EPS} ORDER BY w.sort, p.name`).all()
    .map((r) => ({ ...r, lots: lotBalances(db, { warehouseId: r.warehouse_id }, r.product_id).map((l) => ({ lot_id: l.lot_id, qty: r3(l.qty), created_at: l.created_at ?? null })) }));
  const tasks = db.prepare("SELECT id, number, kind, status, shift_id, created_by, created_at FROM prod_tasks WHERE status IN ('open', 'approval') ORDER BY id").all();
  const sent = db.prepare(`SELECT d.id, d.type, d.number, d.doc_date, d.created_by, d.from_wh, d.to_wh FROM docs d JOIN warehouses w ON w.id = d.from_wh
    WHERE d.status = 'sent' AND ${PROD_STAGE} ORDER BY d.id`).all();
  return { items, tasks, sent };
}
// Clears only the chosen rows, all or nothing. expect = the balance that was shown: if staff
// moved something meanwhile, nothing is cleared.
export function clearStageItems(db, list, { note = null, actor = 'system' } = {}) {
  if (!Array.isArray(list) || !list.length) throw new StockError("Tozalanadigan qoldiq tanlanmagan");
  return db.transaction(() => list.map((x) => {
    const warehouseId = Number(x.warehouseId); const productId = Number(x.productId);
    const w = db.prepare(`SELECT w.name FROM warehouses w WHERE w.id = ? AND ${PROD_STAGE}`).get(warehouseId);
    if (!w) throw new StockError("Faqat ishlab chiqarish bosqichidagi qoldiq tozalanadi");
    const bal = r3(productBalance(db, { warehouseId }, productId));
    if (Math.abs(bal - Number(x.expect)) > EPS || x.expect == null) throw new StockError(`"${w.name}": ${productName(db, productId)} qoldig'i o'zgargan (${bal}), ro'yxatni yangilang`);
    return { warehouseId, productId, before: bal, ...clearLeftover(db, { warehouseId, productId, qty: x.qty ?? null, note, actor }) };
  }))();
}
// Once (2026-12-09): "Qatiq 5%" 1 dona left in Issiqxona and "Smetana 25%" -1 dona in
// Sovuqxona — wiped out at no cost. Only exactly those balances: goods that came since stay.
export function clearStageLeftoversV1(db) {
  if (getSetting(db, 'fix_stage_leftovers_v1')) return;
  const pick = [['incubator', 'qatiq 5%', 1], ['cold', 'smetana 25%', -1]];
  for (const [code, name, qty] of pick) {
    for (const r of db.prepare(`SELECT m.warehouse_id, m.product_id FROM stock_moves m JOIN warehouses w ON w.id = m.warehouse_id JOIN products p ON p.id = m.product_id
      WHERE w.is_stage = 1 AND w.stage_code = ? AND lower(trim(p.name)) = ? GROUP BY m.warehouse_id, m.product_id HAVING ABS(SUM(m.qty) - ?) <= ${EPS}`).all(code, name, qty)) {
      clearLeftover(db, { warehouseId: r.warehouse_id, productId: r.product_id });
    }
  }
  setSetting(db, 'fix_stage_leftovers_v1', '1');
}

// The warehouse product all collected milk becomes ("Yog'li sut", a main raw material).
export function rawMilkProduct(db) {
  const set = Number(getSetting(db, 'erp_milk_product'));
  if (set && db.prepare('SELECT 1 FROM products WHERE id = ?').get(set)) return set;
  const old = db.prepare("SELECT id FROM products WHERE kind = 'raw_milk' ORDER BY active DESC, id LIMIT 1").get()?.id;
  const id = old ?? Number(db.prepare("INSERT INTO products (name, unit, kind) VALUES ('Yog''li sut', 'kg', 'main_raw')").run().lastInsertRowid);
  if (old) db.prepare("UPDATE products SET kind = 'main_raw' WHERE id = ?").run(old);
  setSetting(db, 'erp_milk_product', id);
  return id;
}

// Called inside the shift-accept transaction. Whatever the collector brought
// (Yog'li sut, Yog'siz sut...) enters "Sut ombori" as ONE product, "Yog'li sut":
// quantity = the accepted (real) quantities added up, cost = what the households are
// owed for this shift. So the unit cost is this shift's real average: a real quantity
// below what was written raises it (the company paid for the full amount), a surplus
// lowers it.
export function receiveShiftMilk(db, shiftId, actor) {
  const s = db.prepare('SELECT sh.*, u.is_test FROM shifts sh JOIN users u ON u.id = sh.employee_id WHERE sh.id = ?').get(shiftId);
  if (!s || s.is_test) return null;
  const uuid = `shift-${s.client_uuid}`;
  if (db.prepare('SELECT 1 FROM docs WHERE uuid = ?').get(uuid)) return null;
  const rows = db.prepare(`SELECT c.product_id, p.name, ROUND(SUM(c.quantity), 3) AS qty, SUM(ROUND(c.quantity * c.price)) AS amount
    FROM collections c JOIN products p ON p.id = c.product_id WHERE c.shift_uuid = ? GROUP BY c.product_id`).all(s.client_uuid);
  const real = new Map(db.prepare('SELECT product_id, real_quantity FROM shift_accepts WHERE shift_id = ?').all(s.id).map((r) => [r.product_id, r.real_quantity]));
  const parts = rows.map((r) => ({ productId: r.product_id, name: r.name, written: r.qty, qty: r3(real.get(r.product_id) ?? r.qty), cost: r2(r.amount ?? 0) }));
  const qty = r3(parts.reduce((a, x) => a + x.qty, 0));
  const cost = r2(parts.reduce((a, x) => a + x.cost, 0));
  if (qty <= EPS) return null;
  const wh = milkWarehouse(db);
  const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, to_wh, source, note, created_by)
    VALUES (?, 'milk_in', ?, 'draft', ?, ?, 'shift', ?, ?)`).run(uuid, nextNumber(db, 'milk_in'), nowIso(), wh, `Smena #${s.number}${s.copy_no ? `-${s.copy_no}` : ''}`, actor).lastInsertRowid);
  db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, unit_cost, meta, sort) VALUES (?, ?, ?, ?, ?, 0)')
    .run(id, rawMilkProduct(db), qty, cost / qty, JSON.stringify({ cost, shiftId: s.id, parts }));
  postDocTx(db, id, actor);
  return id;
}

// ---------------------------------------------------------------- reading
export function docDetail(db, id) {
  const d = getDoc(db, id);
  if (!d) return null;
  const lines = db.prepare(`SELECT dl.*, p.name AS product, p.unit FROM doc_lines dl JOIN products p ON p.id = dl.product_id WHERE dl.doc_id = ? ORDER BY dl.sort, dl.id`).all(id)
    .map((l) => {
      const m = meta(l.meta);
      const cost = db.prepare("SELECT ROUND(SUM(ABS(cost)), 2) AS c FROM stock_moves WHERE line_id = ? AND qty < 0 AND COALESCE(kind, '') NOT IN ('reversal','settle')").get(l.id)?.c
        ?? db.prepare("SELECT ROUND(SUM(cost), 2) AS c FROM stock_moves WHERE line_id = ? AND qty > 0 AND COALESCE(kind, '') NOT IN ('reversal','settle')").get(l.id)?.c;
      return { id: l.id, product_id: l.product_id, product: l.product, unit: l.unit, qty: l.qty, unit_cost: l.unit_cost, expires_at: l.expires_at, pack: m.pack ?? null, back: m.role === 'back', status: m.status ?? null, status_label: m.status ? LOT_STATUSES[m.status] : null, book: m.book, diff: m.diff, suggest_cost: m.suggest_cost ?? null, last_cost: m.last_cost ?? null, cost: cost ?? null };
    });
  return {
    ...summarize(db, d),
    lines,
    // what was written off: the goods' cost less the containers / labels that came back
    total_cost: r2(lines.reduce((a, l) => a + (l.back ? -1 : 1) * (l.cost ?? 0), 0)),
    reason: d.reason_id ? db.prepare('SELECT name FROM stock_reasons WHERE id = ?').get(d.reason_id)?.name : null,
    charge_user_name: d.charge_user ? holderName(db, { userId: d.charge_user }) : null,
    charges: (meta(d.meta).charges ?? []).map((c) => ({ ...c, name: holderName(db, { userId: c.userId }) })),
  };
}

// "Sababli" at the acceptance of a Partiya: the stage where the units went missing
export const stageOfDoc = (db, d) => (meta(d.meta).at_stage ? db.prepare('SELECT name FROM warehouses WHERE id = ?').get(meta(d.meta).at_stage)?.name ?? null : null);

function summarize(db, d) {
  const from = fromOf(d); const to = toOf(d);
  return {
    id: d.id, uuid: d.uuid, type: d.type, type_label: d.source === 'expire' ? "Yaroqsizga o'tkazish" : d.source === 'move' ? "Ko'chirish" : d.source === 'agent_cash' ? "Agent to'lovi" : DOC_TYPES[d.type]?.label ?? d.type, number: d.number, label: docLabel(d), status: d.status,
    doc_date: d.doc_date, mode: d.mode, kinds: d.type === 'inventory' ? meta(d.meta).kinds ?? null : undefined, note: d.note, source: d.source,
    from, to, from_name: stageOfDoc(db, d) ?? holderName(db, from), to_name: d.type === 'inventory' && !to ? "Har mahsulot o'z omborida (eski sanoq)" : holderName(db, to),
    created_by: d.created_by, created_at: d.created_at, posted_by: d.posted_by, posted_at: d.posted_at,
    rejected_at: d.rejected_at, reject_reason: d.reject_reason, cancelled_at: d.cancelled_at, cancel_reason: d.cancel_reason,
  };
}

export function listDocs(db, { type, status, holder, from, to, limit = 300 } = {}) {
  const where = []; const args = [];
  if (type) { where.push('type = ?'); args.push(type); }
  if (status) { where.push('status = ?'); args.push(status); }
  if (holder?.warehouseId) { where.push('(from_wh = ? OR to_wh = ?)'); args.push(holder.warehouseId, holder.warehouseId); }
  if (holder?.userId) { where.push('(from_user = ? OR to_user = ? OR created_by_id = ?)'); args.push(holder.userId, holder.userId, holder.userId); }
  if (from) { where.push("date(doc_date, '+5 hours') >= ?"); args.push(from); }
  if (to) { where.push("date(doc_date, '+5 hours') <= ?"); args.push(to); }
  const rows = db.prepare(`SELECT * FROM docs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY doc_date DESC, id DESC LIMIT ?`).all(...args, Math.min(limit, 1000));
  return rows.map((d) => ({
    ...summarize(db, d),
    lines: db.prepare('SELECT COUNT(*) AS n FROM doc_lines WHERE doc_id = ?').get(d.id).n,
    // a write-off: less the containers / labels that came back ("Idishsiz")
    total_cost: r2(db.prepare("SELECT COALESCE(SUM(ABS(cost)), 0) AS c FROM stock_moves WHERE doc_id = ? AND qty < 0 AND COALESCE(kind, '') NOT IN ('reversal','settle')").get(d.id).c
      - db.prepare("SELECT COALESCE(SUM(cost), 0) AS c FROM stock_moves WHERE doc_id = ? AND kind = 'writeoff_back'").get(d.id).c
      || db.prepare("SELECT COALESCE(SUM(cost), 0) AS c FROM stock_moves WHERE doc_id = ? AND qty > 0 AND COALESCE(kind, '') NOT IN ('reversal','settle')").get(d.id).c),
  }));
}

// Hand-overs waiting for this user: addressed to them or to a warehouse they keep.
export function inbox(db, userId) {
  const rows = db.prepare(`SELECT * FROM docs WHERE status = 'sent' AND (to_user = ? OR to_wh IN (SELECT warehouse_id FROM warehouse_keepers WHERE user_id = ?
      AND (COALESCE(kind, 'full') = 'full' OR actions LIKE '%"transfer_in"%')))
    ORDER BY doc_date`).all(userId, userId);
  return rows.map((d) => docDetail(db, d.id));
}

// Stock on hand: per holder and product, with value and the nearest expiry.
export function stockReport(db, { holder = null, productId = null, kind = null, includeZero = false } = {}) {
  const where = []; const args = [];
  if (holder?.warehouseId) { where.push('m.warehouse_id = ?'); args.push(holder.warehouseId); }
  if (holder?.userId) { where.push('m.holder_id = ?'); args.push(holder.userId); }
  if (productId) { where.push('m.product_id = ?'); args.push(productId); }
  if (kind) { where.push('p.kind = ?'); args.push(kind); }
  const rows = db.prepare(`
    SELECT m.warehouse_id, m.holder_id, m.product_id, p.name AS product, p.unit, p.kind, p.netto_g, p.brutto_g, p.volume, p.volume_unit,
      ROUND(SUM(m.qty), 3) AS qty, ROUND(SUM(m.cost), 2) AS cost
    FROM stock_moves m JOIN products p ON p.id = m.product_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    GROUP BY m.warehouse_id, m.holder_id, m.product_id
    ${includeZero ? '' : `HAVING ABS(SUM(m.qty)) > ${EPS}`}
    ORDER BY m.warehouse_id IS NULL, m.warehouse_id, m.holder_id, p.name`).all(...args);
  return rows.map((r) => {
    const h = r.warehouse_id ? { warehouseId: r.warehouse_id } : { userId: r.holder_id };
    const lots = lotBalances(db, h, r.product_id).filter((l) => l.qty > EPS);
    const expiries = lots.map((l) => l.expires_at).filter(Boolean).sort();
    return {
      holder: h, holder_name: holderName(db, h), product_id: r.product_id, product: r.product, unit: r.unit, kind: r.kind,
      qty: r.qty, cost: r.cost, unit_cost: r.qty > EPS ? r2(r.cost / r.qty) : null,
      lots: lots.length, nearest_expiry: expiries[0] ?? null,
      provisional: lots.some((l) => l.provisional) || undefined,
      // Status: Yangi / Muddati o'tgan (returned from shops; everything in the Vozvrat ombori)
      expired_qty: expiredPlace(db, h) ? r.qty : r3(lots.filter((l) => l.status === 'expired').reduce((a, l) => a + l.qty, 0)),
      washed_qty: r3(lots.filter((l) => l.status === 'washed').reduce((a, l) => a + l.qty, 0)),
      weight_kg: r.netto_g ? r3((r.qty * r.netto_g) / 1000) : null,
      volume: r.volume ? r3(r.qty * r.volume) : null, volume_unit: r.volume_unit,
    };
  });
}

// Places where everything is "Muddati o'tgan": the Vozvrat ombori and the vehicles' expired stores.
function expiredPlace(db, h) {
  if (!h.warehouseId) return false;
  const w = db.prepare('SELECT stage_code FROM warehouses WHERE id = ?').get(h.warehouseId);
  return w?.stage_code === 'returns' || !!db.prepare('SELECT 1 FROM vehicles WHERE expired_warehouse_id = ?').get(h.warehouseId);
}

// Lots of one product at one holder (for the detail view).
export function lotReport(db, h, productId) {
  return lotBalances(db, h, productId).map((l) => ({
    lot_id: l.lot_id, number: l.number ?? '—', qty: l.qty, cost: l.cost, unit_cost: l.lot_id ? l.unit_cost : null, provisional: !!l.provisional,
    produced_at: l.produced_at, expires_at: l.expires_at,
  }));
}

// Moves of a product (stock card), newest first.
export function stockCard(db, { productId, holder = null, limit = 300 }) {
  const where = ['m.product_id = ?']; const args = [productId];
  if (holder?.warehouseId) { where.push('m.warehouse_id = ?'); args.push(holder.warehouseId); }
  if (holder?.userId) { where.push('m.holder_id = ?'); args.push(holder.userId); }
  return db.prepare(`SELECT m.*, d.type, d.number, l.number AS lot_number FROM stock_moves m JOIN docs d ON d.id = m.doc_id LEFT JOIN lots l ON l.id = m.lot_id
    WHERE ${where.join(' AND ')} ORDER BY m.at DESC, m.id DESC LIMIT ?`).all(...args, limit)
    .map((m) => {
      const h = m.warehouse_id ? { warehouseId: m.warehouse_id } : { userId: m.holder_id };
      return { id: m.id, at: m.at, doc_id: m.doc_id, doc: docLabel(m), doc_type: DOC_TYPES[m.type]?.label ?? m.type, holder: h, holder_name: holderName(db, h),
        lot: m.lot_number, qty: m.qty, cost: m.cost, kind: m.kind };
    });
}

// Money a staff member owes the company (positive) or is owed (negative), from
// the warehouse side (spills, shortages). Salary comes in a later stage.
export function staffBalance(db, userId) {
  return r2(db.prepare("SELECT COALESCE(SUM(amount), 0) AS a FROM party_entries WHERE party_type = 'staff' AND party_id = ?").get(userId).a);
}

// "Oxirgi qabul qilganlari" (Ruxsatlar 4.3): finished goods that came into these
// warehouses, wherever from — production (a stage move, Sotuvga o'tkazish), a
// customer's or an agent's return, a hand-over. Only what entered these places is
// listed (a stage move's own "in" line is not), with the document to open.
export function originOf(d) {
  if (d.type === 'return') return d.source === 'pos' ? 'Mijoz qaytarishi' : 'Agent qaytarishi';
  if (['load', 'evening', 'visit', 'direct', 'agent'].includes(d.source)) return 'Agent qaytarishi';
  if (d.source === 'reprocess') return 'Qayta ishlash';
  if (d.source === 'oxliq') return 'Oxliq';
  if (d.source === 'expire') return "Yaroqsizga o'tkazish";
  if (d.source === 'move') return "Ko'chirish";
  if (['stage_move', 'production', 'shift_close', 'to_sale', 'keep_store'].includes(d.type) || ['production', 'prod_shift'].includes(d.source)) return 'Ishlab chiqarish';
  if (d.type === 'transfer') return 'Topshirish';
  if (d.type === 'purchase') return 'Xarid';
  return DOC_TYPES[d.type]?.label ?? d.type;
}
export function receivedDocs(db, whIds, { from = null, to = null, limit = 100 } = {}) {
  if (!whIds.length) return [];
  const q = whIds.map(() => '?').join(',');
  const where = [`m.warehouse_id IN (${q})`, 'm.qty > 0', "COALESCE(m.kind, '') NOT IN ('reversal','settle')", "p.kind = 'finished'", "d.status = 'posted'"];
  const args = [...whIds];
  if (from) { where.push("date(d.doc_date, '+5 hours') >= ?"); args.push(from); }
  if (to) { where.push("date(d.doc_date, '+5 hours') <= ?"); args.push(to); }
  const ids = db.prepare(`SELECT DISTINCT d.id, d.doc_date FROM stock_moves m JOIN docs d ON d.id = m.doc_id JOIN products p ON p.id = m.product_id
    WHERE ${where.join(' AND ')} ORDER BY d.doc_date DESC, d.id DESC LIMIT ?`).all(...args, Math.min(limit, 300));
  return ids.map(({ id }) => {
    const d = getDoc(db, id);
    const lines = db.prepare(`SELECT m.product_id, p.name AS product, p.unit, ROUND(SUM(m.qty), 3) AS qty, m.warehouse_id FROM stock_moves m JOIN products p ON p.id = m.product_id
      WHERE m.doc_id = ? AND m.warehouse_id IN (${q}) AND m.qty > 0 AND COALESCE(m.kind, '') NOT IN ('reversal','settle') AND p.kind = 'finished'
      GROUP BY m.product_id, m.warehouse_id ORDER BY p.name`).all(id, ...whIds);
    return { ...summarize(db, d), origin: originOf(d), into: holderName(db, { warehouseId: lines[0]?.warehouse_id }), lines };
  });
}
