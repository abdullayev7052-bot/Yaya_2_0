// "Mahsulotlar tannarxi": every lot (partiya), where it is and what became of it.
//
// One row per lot × place × status:
//   active  (Faol)        — still held by the company: in a warehouse or at a stage;
//   sold    (Sotilgan)    — gone with a sale (the seh / POS or an agent), or in an agent's vehicle
//                            (sold to the agent already);
//   used    (Ishlatilgan) — went into production (quyma into pouring, milk into a batch, Oxliq);
//   deleted (O'chirilgan) — written off, short at an inventory, or made by a document
//                            that was cancelled (the quantity it came in with is kept).
// Moving on (a transfer to another place, a keep stage passing the same product on)
// is not a status: the lot simply shows at its new place.
// Only active rows are company assets; the others keep the history of the lot.
//
// Unit cost: lots.unit_cost; "QX siz" (without extra costs) = unit cost − lots.extra_cost
// (the piece wages of pouring, capping... carried by the lot, per unit).
import { holderName } from './stock.js';

export const LOT_STATES = { active: 'Faol', sold: 'Sotilgan', used: 'Ishlatilgan', deleted: "O'chirilgan" };
const EPS = 0.0005;
const r2 = (n) => Math.round(n * 100) / 100;
const r3 = (n) => Math.round(n * 1000) / 1000;

const OUT_STATE = { sale: 'sold', writeoff: 'deleted', inventory: 'deleted', vendor_return: 'deleted', transfer: null, stage_move: null };
const outState = (type) => (type in OUT_STATE ? OUT_STATE[type] : 'used');

export function lotCostReport(db, { q = '', category = '', productId = null, warehouseId = null, state = '', kind = '', from = '', to = '', limit = 50, offset = 0 } = {}) {
  const lots = new Map(db.prepare(`SELECT l.id, l.product_id, l.number, l.unit_cost, COALESCE(l.extra_cost, 0) AS extra_cost, l.qty0, l.created_at, l.doc_id,
      p.name AS product, p.unit, p.kind, p.category, d.status AS doc_status, d.to_wh, d.to_user
    FROM lots l JOIN products p ON p.id = l.product_id LEFT JOIN docs d ON d.id = l.doc_id`).all().map((l) => [l.id, l]));
  // when each lot came into each place (the last time, not counting reversals)
  const inAt = new Map(db.prepare(`SELECT lot_id, warehouse_id, holder_id, MAX(at) AS at FROM stock_moves
    WHERE lot_id IS NOT NULL AND qty > 0 AND COALESCE(kind, '') <> 'reversal' GROUP BY lot_id, warehouse_id, holder_id`).all()
    .map((x) => [`${x.lot_id}|${x.warehouse_id ?? ''}|${x.holder_id ?? ''}`, x.at]));
  const rows = [];
  const push = (lot, h, st, qty, at) => {
    if (!lot || !(qty > EPS)) return;
    const k = `${lot.id}|${h.warehouseId ?? ''}|${h.userId ?? ''}`;
    rows.push({ lot_id: lot.id, lot: lot.number, product_id: lot.product_id, product: lot.product, unit: lot.unit, kind: lot.kind, category: lot.category,
      warehouse_id: h.warehouseId ?? null, user_id: h.userId ?? null, state: st, state_label: LOT_STATES[st], in_at: inAt.get(k) ?? at ?? lot.created_at,
      qty: r3(qty), cost_base: r2(lot.unit_cost - lot.extra_cost), unit_cost: r2(lot.unit_cost), total: r2(qty * lot.unit_cost) });
  };
  const cars = new Set(db.prepare("SELECT id FROM warehouses WHERE kind = 'vehicle'").all().map((w) => w.id));
  // still held
  for (const x of db.prepare(`SELECT lot_id, warehouse_id, holder_id, SUM(qty) AS q FROM stock_moves WHERE lot_id IS NOT NULL
    GROUP BY lot_id, warehouse_id, holder_id HAVING SUM(qty) > ${EPS}`).all()) {
    push(lots.get(x.lot_id), x.warehouse_id ? { warehouseId: x.warehouse_id } : { userId: x.holder_id }, cars.has(x.warehouse_id) ? 'sold' : 'active', x.q);
  }
  // gone: by the kind of document that took it (cancelled documents left nothing)
  for (const x of db.prepare(`SELECT m.lot_id, m.warehouse_id, m.holder_id, d.type, -SUM(m.qty) AS q, MAX(m.at) AS at FROM stock_moves m JOIN docs d ON d.id = m.doc_id
    WHERE m.lot_id IS NOT NULL AND m.qty < 0 AND COALESCE(m.kind, '') <> 'reversal' AND d.status <> 'cancelled'
    GROUP BY m.lot_id, m.warehouse_id, m.holder_id, d.type`).all()) {
    const st = outState(x.type);
    if (st) push(lots.get(x.lot_id), x.warehouse_id ? { warehouseId: x.warehouse_id } : { userId: x.holder_id }, st, x.q);
  }
  // made by a document that was cancelled
  for (const lot of lots.values()) {
    if (lot.doc_status !== 'cancelled') continue;
    const m = db.prepare("SELECT warehouse_id, holder_id, at FROM stock_moves WHERE lot_id = ? AND doc_id = ? AND qty > 0 AND COALESCE(kind, '') <> 'reversal' ORDER BY id LIMIT 1").get(lot.id, lot.doc_id);
    const h = m ? (m.warehouse_id ? { warehouseId: m.warehouse_id } : { userId: m.holder_id }) : lot.to_wh ? { warehouseId: lot.to_wh } : { userId: lot.to_user };
    push(lot, h, 'deleted', lot.qty0 ?? 0, m?.at);
  }
  const names = new Map();
  const place = (r) => {
    const k = `${r.warehouse_id ?? ''}|${r.user_id ?? ''}`;
    if (!names.has(k)) names.set(k, holderName(db, r.warehouse_id ? { warehouseId: r.warehouse_id } : { userId: r.user_id }));
    return names.get(k);
  };
  const qq = String(q || '').trim().toLowerCase();
  let out = rows.filter((r) => (!qq || r.product.toLowerCase().includes(qq) || String(r.lot).toLowerCase().includes(qq))
    && (!category || r.category === category) && (!productId || r.product_id === Number(productId)) && (!warehouseId || r.warehouse_id === Number(warehouseId))
    && (!state || r.state === state) && (!kind || r.kind === kind)
    && (!from || r.in_at.slice(0, 10) >= from) && (!to || r.in_at.slice(0, 10) <= to));
  out.sort((a, b) => (a.state === 'active') !== (b.state === 'active') ? (a.state === 'active' ? -1 : 1) : b.in_at.localeCompare(a.in_at) || b.lot_id - a.lot_id);
  const totals = { rows: out.length, qty: r3(out.reduce((a, r) => a + r.qty, 0)), total: r2(out.reduce((a, r) => a + r.total, 0)),
    active_total: r2(out.filter((r) => r.state === 'active').reduce((a, r) => a + r.total, 0)) };
  out = out.slice(Number(offset) || 0, (Number(offset) || 0) + Math.min(500, Number(limit) || 50)).map((r) => ({ ...r, place: place(r) }));
  return { rows: out, totals, states: LOT_STATES };
}
