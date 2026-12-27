// Band (kept for an order) and Yangi (free) goods of the agents' orders, 2026-12-17.
// - In the warehouse: a confirmed order keeps its goods until it is loaded; a load sent but
//   not yet accepted keeps all its goods. A new confirmation, a load's reserve and the till
//   may only take what is free.
// - In the vehicle: a loaded order keeps its goods until its visit is finished or cancelled.
//   Whatever is not kept is Yangi: only that is sold outside the orders or sent back.
import { commonStore, placeOf, productBalance, r3, reservedOf } from './stock.js';

// The order is in a load that is sent or accepted.
export const IN_LOAD = `(o.load_id IS NOT NULL AND EXISTS (SELECT 1 FROM sales_loads ld WHERE ld.id = o.load_id AND ld.status NOT IN ('rejected','cancelled')
  AND NOT EXISTS (SELECT 1 FROM json_each(ld.doc_ids) j JOIN docs dd ON dd.id = j.value WHERE dd.status IN ('rejected','cancelled'))))`;
export const inLoad = (db, orderId) => !!db.prepare(`SELECT 1 FROM sales_orders o WHERE o.id = ? AND ${IN_LOAD}`).get(orderId);

// Sanasi o'tgan (2026-12-27): the delivery day (Tashkent) is over and the order never got into a
// load. It keeps no goods, is no visit, and is neither confirmed nor taken back: an archive row.
export const TODAY = "date('now', '+5 hours')";
export const LAPSED = `(o.status = 'new' AND o.delivery_date < ${TODAY} AND NOT ${IN_LOAD})`;
export const isLapsed = (db, orderId) => !!db.prepare(`SELECT 1 FROM sales_orders o WHERE o.id = ? AND ${LAPSED}`).get(orderId);

const addTo = (m, rows) => { for (const r of rows) m.set(r.product_id, r3((m.get(r.product_id) ?? 0) + r.q)); return m; };

// product → quantity kept in the warehouse (except the given orders)
export function warehouseBand(db, { except = [] } = {}) {
  const ids = JSON.stringify(except);
  const m = addTo(new Map(), db.prepare(`SELECT l.product_id, SUM(l.qty) q FROM sales_orders o JOIN sales_order_lines l ON l.order_id = o.id
    WHERE o.status = 'new' AND o.confirmed_at IS NOT NULL AND o.delivery_date >= ${TODAY} AND NOT ${IN_LOAD} AND o.id NOT IN (SELECT value FROM json_each(?)) GROUP BY l.product_id`).all(ids));
  return addTo(m, db.prepare("SELECT l.product_id, SUM(l.qty) q FROM docs d JOIN doc_lines l ON l.doc_id = d.id WHERE d.source = 'load' AND d.status = 'sent' GROUP BY l.product_id").all());
}
// What a confirmation may still take: the stock of the product's own place, less what is
// already used by open Partiya cards, less what is kept.
export function freeStock(db, opts = {}) {
  const band = warehouseBand(db, opts);
  const cache = new Map();
  return (pid) => {
    if (!cache.has(pid)) {
      const wh = placeOf(db, pid);
      cache.set(pid, wh ? r3(productBalance(db, { warehouseId: wh }, pid) - reservedOf(db, pid) - (band.get(pid) ?? 0)) : 0);
    }
    return cache.get(pid);
  };
}

// Visits still to be made: the company's confirmed orders up to `day`, neither delivered nor
// cancelled. An order that is not confirmed is no visit.
export const IS_VISIT = `(o.status = 'loaded' OR (o.status = 'new' AND o.confirmed_at IS NOT NULL AND NOT ${LAPSED}))`;
export function openVisits(db, { agentId = null, customerId = null, day }) {
  const where = [IS_VISIT, 'o.delivery_date <= ?']; const args = [day];
  if (agentId) { where.push('c.agent_id = ?'); args.push(agentId); }
  if (customerId) { where.push('o.customer_id = ?'); args.push(customerId); }
  return db.prepare(`SELECT o.*, c.name AS shop FROM sales_orders o JOIN customers c ON c.id = o.customer_id WHERE ${where.join(' AND ')} ORDER BY o.delivery_date, o.id`).all(...args);
}
// product → quantity kept in the agent's vehicle for shops not visited yet
export function vehicleBand(db, agentId, { exceptOrder = 0 } = {}) {
  return addTo(new Map(), db.prepare(`SELECT l.product_id, SUM(l.qty) q FROM sales_orders o JOIN customers c ON c.id = o.customer_id JOIN sales_order_lines l ON l.order_id = o.id
    WHERE o.status = 'loaded' AND c.agent_id = ? AND o.id <> ? GROUP BY l.product_id`).all(agentId, exceptOrder));
}
// product → clean goods already sent back to the warehouse, waiting for the storekeeper
export function vehicleOutgoing(db, wh) {
  return addTo(new Map(), db.prepare("SELECT l.product_id, SUM(l.qty) q FROM docs d JOIN doc_lines l ON l.doc_id = d.id WHERE d.source = 'evening' AND d.status = 'sent' AND d.from_wh = ? GROUP BY l.product_id").all(wh));
}
// (product) → { have, band, out, free } in the vehicle
export function vehicleFree(db, vehicle, agentId, opts = {}) {
  const band = vehicleBand(db, agentId, opts); const out = vehicleOutgoing(db, vehicle.warehouse_id);
  return (pid) => {
    const have = productBalance(db, { warehouseId: vehicle.warehouse_id }, pid);
    const b = band.get(pid) ?? 0; const o = out.get(pid) ?? 0;
    return { have, band: b, out: o, free: Math.max(0, r3(have - b - o)) };
  };
}

// The stock report with its Band part: on the row of the place the orders take goods from.
export function withBand(db, rows) {
  const band = warehouseBand(db); const store = commonStore(db);
  return rows.map((r) => {
    const wh = r.holder?.warehouseId;
    const q = wh && (wh === store || wh === placeOf(db, r.product_id)) ? band.get(r.product_id) ?? 0 : 0;
    return q > 0 ? { ...r, band: q } : r;
  });
}
