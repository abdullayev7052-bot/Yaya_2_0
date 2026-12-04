// "Mahsulot tannarxini o'zgartirish" (panel, Ombor): a product's cost was bought or
// calculated wrong, or has to drop to zero (a "Yaroqsiz" reprocessed product, so that a
// sale is all profit). One document (TO-n) sets every lot of the product the company
// still holds — warehouses and stages, not the agents' vehicles (what an agent holds
// is already sold to them) — to the new unit cost.
//   pnl = true  → the difference is a line "Mahsulot tannarxining o'zgarishi" in profit
//                 and loss (lower cost: expense, higher cost: income);
//   pnl = false → only the stock value changes.
// Cancelling puts the old costs back, as long as nothing has moved those lots since.
import { randomUUID } from 'node:crypto';
import { StockError, cancelDocTx, getDoc, insertMove, nextNumber, pnl, r2 } from './stock.js';

const EPS = 0.0005;
const r3 = (n) => Math.round(n * 1000) / 1000;
const r4 = (n) => Math.round(n * 10000) / 10000;
const nowIso = () => new Date().toISOString();
const fail = (m) => { throw new StockError(m); };
export const COST_SET_LINE = { kind: 'expense', name: "Mahsulot tannarxining o'zgarishi", code: 'cost_set' };

// The company's places: warehouses and stages, not a vehicle or a vehicle's expired store.
const COMPANY_PLACE = `m.warehouse_id IS NOT NULL AND m.warehouse_id IN (SELECT id FROM warehouses WHERE kind <> 'vehicle')
  AND m.warehouse_id NOT IN (SELECT expired_warehouse_id FROM vehicles WHERE expired_warehouse_id IS NOT NULL)`;

function heldLots(db, productId) {
  return db.prepare(`SELECT m.lot_id, m.warehouse_id, w.name AS place, w.is_stage, l.number, l.unit_cost, COALESCE(l.extra_cost, 0) AS extra_cost,
      ROUND(SUM(m.qty), 3) AS qty, ROUND(SUM(m.cost), 2) AS cost
    FROM stock_moves m JOIN lots l ON l.id = m.lot_id JOIN warehouses w ON w.id = m.warehouse_id
    WHERE m.product_id = ? AND m.lot_id IS NOT NULL AND ${COMPANY_PLACE}
    GROUP BY m.lot_id, m.warehouse_id HAVING SUM(m.qty) > ${EPS} ORDER BY w.sort, w.id, l.produced_at, l.id`).all(productId);
}

// What the page shows for a product: the quantity the company holds, its average unit cost and value.
export function costInfo(db, productId) {
  const p = db.prepare('SELECT id, name, unit FROM products WHERE id = ?').get(Number(productId));
  if (!p) fail('Mahsulot topilmadi');
  const rows = heldLots(db, p.id);
  const qty = r3(rows.reduce((s, r) => s + r.qty, 0));
  const total = r2(rows.reduce((s, r) => s + r.cost, 0));
  const places = new Map();
  for (const r of rows) {
    const x = places.get(r.warehouse_id) ?? { warehouse_id: r.warehouse_id, place: r.place, stage: !!r.is_stage, qty: 0, cost: 0 };
    x.qty = r3(x.qty + r.qty); x.cost = r2(x.cost + r.cost);
    places.set(r.warehouse_id, x);
  }
  return { product_id: p.id, product: p.name, unit: p.unit, qty, total, avg: qty > EPS ? r2(total / qty) : null, lots: rows.length, places: [...places.values()] };
}

export function createCostSet(db, b, { actor, userId = null }) {
  const uuid = String(b?.uuid || randomUUID()).slice(0, 80);
  const ex = db.prepare('SELECT * FROM docs WHERE uuid = ?').get(uuid);
  if (ex) { if (ex.type !== 'cost_set') fail('Bu UUID boshqa hujjatda ishlatilgan'); return costSetOut(db, ex); }
  const info = costInfo(db, b?.productId);
  const newCost = Number(b?.newCost);
  if (b?.newCost === '' || b?.newCost == null || !Number.isFinite(newCost) || newCost < 0 || newCost > 1e10) fail("Yangi tannarxni to'g'ri yozing (0 yoki undan katta)");
  if (!(info.qty > EPS)) fail(`${info.product}: kompaniya omborlarida qoldiq yo'q`);
  const unit = r4(newCost);
  const toPnl = !!b?.pnl;
  const note = b?.note ? String(b.note).trim().slice(0, 300) || null : null;
  return db.transaction(() => {
    const at = nowIso();
    const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, note, created_by, created_by_id)
      VALUES (?, 'cost_set', ?, 'draft', ?, ?, ?, ?)`).run(uuid, nextNumber(db, 'cost_set'), at, note, actor, userId).lastInsertRowid);
    const ctx = { doc: getDoc(db, id), at, touched: new Set() };
    const rows = heldLots(db, info.product_id);
    let diff = 0;
    for (const r of rows) {
      const d = r2(r.qty * unit - r.cost);
      if (Math.abs(d) >= 0.005) insertMove(db, ctx, { productId: info.product_id, lotId: r.lot_id, h: { warehouseId: r.warehouse_id }, qty: 0, cost: d, kind: 'reval' });
      diff += d;
    }
    diff = r2(diff);
    // every lot leaves at the new cost from now on; its extra costs (QX) shrink in proportion
    const lots = [];
    for (const lotId of [...new Set(rows.map((r) => r.lot_id))]) {
      const l = db.prepare('SELECT unit_cost, COALESCE(extra_cost, 0) AS extra_cost FROM lots WHERE id = ?').get(lotId);
      const extra = l.unit_cost > 0 ? r4(Math.min(unit, (l.extra_cost * unit) / l.unit_cost)) : 0;
      db.prepare('UPDATE lots SET unit_cost = ?, extra_cost = ? WHERE id = ?').run(unit, extra, lotId);
      lots.push({ lotId, unit_cost: l.unit_cost, extra_cost: l.extra_cost });
    }
    if (toPnl && Math.abs(diff) >= 0.005) pnl(db, ctx, { ...COST_SET_LINE, kind: diff < 0 ? 'expense' : 'income' }, Math.abs(diff), info.product);
    const lastMove = db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM stock_moves').get().n;
    const meta = { productId: info.product_id, product: info.product, unit: info.unit, qty: info.qty, before_total: info.total, before_avg: info.avg,
      new_cost: unit, after_total: r2(info.total + diff), diff, pnl: toPnl, lots, lastMove, places: info.places };
    db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ?, meta = ? WHERE id = ?").run(actor, at, JSON.stringify(meta), id);
    return costSetOut(db, getDoc(db, id));
  })();
}

// Cancel: the old costs come back. Not once any of those lots has moved since (sold,
// used, moved on) — then a new cost change sets it right.
export function cancelCostSet(db, id, actor, reason) {
  const d = getDoc(db, Number(id));
  if (!d || d.type !== 'cost_set') fail('Topilmadi');
  if (d.status !== 'posted') fail('Hujjat allaqachon bekor qilingan');
  if (!reason || !String(reason).trim()) fail('Bekor qilish sababini yozing');
  const m = JSON.parse(d.meta || '{}');
  const ids = (m.lots ?? []).map((l) => l.lotId);
  if (ids.length) {
    const moved = db.prepare(`SELECT 1 FROM stock_moves WHERE id > ? AND doc_id <> ? AND lot_id IN (${ids.map(() => '?').join(',')}) LIMIT 1`).get(m.lastMove ?? 0, d.id, ...ids);
    if (moved) fail(`Bekor qilib bo'lmaydi: ${m.product} o'shandan beri harakatlangan (sotilgan, ishlatilgan yoki ko'chirilgan). Yangi tannarx o'zgarishi bilan to'g'rilang.`);
  }
  db.transaction(() => {
    cancelDocTx(db, d, actor, String(reason).trim());
    for (const l of m.lots ?? []) db.prepare('UPDATE lots SET unit_cost = ?, extra_cost = ? WHERE id = ?').run(l.unit_cost, l.extra_cost, l.lotId);
  })();
  return costSetOut(db, getDoc(db, d.id));
}

function costSetOut(db, d) {
  const m = JSON.parse(d.meta || '{}');
  return { id: d.id, label: `TO-${d.number}`, at: d.doc_date, status: d.status, by: d.created_by, note: d.note,
    cancelled_at: d.cancelled_at, cancelled_by: d.cancelled_by, cancel_reason: d.cancel_reason,
    product_id: m.productId, product: m.product, unit: m.unit, qty: m.qty, before_avg: m.before_avg, before_total: m.before_total,
    new_cost: m.new_cost, after_total: m.after_total, diff: m.diff, pnl: !!m.pnl, places: m.places ?? [] };
}

export function listCostSets(db, { limit = 50 } = {}) {
  return db.prepare("SELECT * FROM docs WHERE type = 'cost_set' AND status IN ('posted', 'cancelled') ORDER BY id DESC LIMIT ?")
    .all(Math.min(200, Number(limit) || 50)).map((d) => costSetOut(db, d));
}
