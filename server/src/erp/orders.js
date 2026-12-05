// Orders (stage 11.2): what each shop wants on a delivery date. An agent writes
// the order in the shop for the next visit; the panel can write and change any
// order. The orders of a delivery date make the production plan of an earlier
// day (sales settings: orders_to_plan, plan_offset_days) — see plans.js.
//
// Rules:
// - one active order per shop and delivery date (saving again replaces its lines);
// - the shop's next visit becomes the date of its latest active future order;
// - an agent orders only for their own shops, at least min_visit_days ahead, and
//   only until the lock (order_lock_hours before the start of the production day);
//   managers (sales.manage) may still change an order after that.
import { randomUUID } from 'node:crypto';
import { StockError, r3 } from './stock.js';
import { priceFor, salesSettings, sellable } from './sales.js';
import { pricesFor } from './prices.js';
import { agentDay, lastSale } from './visits.js';

const fail = (msg) => { throw new StockError(msg); };
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
const localDay = (ms = Date.now()) => new Date(ms + 5 * 3600e3).toISOString().slice(0, 10);
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);

// The production day of a delivery date, and the moment the order locks.
export const productionDay = (db, delivery) => addDays(delivery, -salesSettings(db).plan_offset_days);
export function lockAt(db, delivery) {
  const s = salesSettings(db);
  return new Date(Date.parse(`${productionDay(db, delivery)}T00:00:00+05:00`) - s.order_lock_hours * 3600e3).toISOString();
}
export const lockLocal = (db, delivery) => new Date(Date.parse(lockAt(db, delivery)) + 5 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
export const isLocked = (db, delivery, now = Date.now()) => now >= Date.parse(lockAt(db, delivery));

// A load was sent (or accepted) to this agent for this delivery day.
const loadedDay = (db, agentId, day) => !!(agentId && db.prepare("SELECT 1 FROM sales_loads WHERE agent_id = ? AND day = ? AND status IN ('sent','accepted')").get(agentId, day));
const orderableProduct = (db, id) => db.prepare("SELECT id, name, kind, for_sale, active FROM products WHERE id = ? AND kind <> 'milk'").get(id);

function cleanLines(db, lines, customerId = null) {
  const out = new Map();
  for (const l of Array.isArray(lines) ? lines : []) {
    const p = orderableProduct(db, Number(l?.productId));
    if (!p) fail('Mahsulot topilmadi');
    if (customerId && !priceFor(db, p.id, { customerId }) && Number(l.qty) > 0) fail(`"${p.name}" bu do'konga sotuvda yo'q (Savdo → Narxlar)`);
    const q = r3(Number(l.qty));
    if (!Number.isFinite(q) || q < 0) fail(`"${p.name}": miqdor noto'g'ri`);
    if (q <= 0) continue;
    const sug = l.suggested == null || l.suggested === '' ? null : r3(Number(l.suggested));
    const cur = out.get(p.id);
    out.set(p.id, { productId: p.id, qty: r3((cur?.qty ?? 0) + q), suggested: sug ?? cur?.suggested ?? null });
  }
  return [...out.values()];
}

// The shop's next visit follows its latest active order from today on.
function syncNextVisit(db, customerId) {
  const d = db.prepare("SELECT MAX(delivery_date) d FROM sales_orders WHERE customer_id = ? AND status <> 'cancelled' AND delivery_date >= ?").get(customerId, localDay()).d;
  if (d) db.prepare('UPDATE customers SET next_visit = ? WHERE id = ?').run(d, customerId);
}

// Create or replace an order. by = { id, name, manager } (manager: sales.manage).
export function saveOrder(db, input, by) {
  const b = input ?? {};
  const uuid = String(b.uuid || randomUUID()).slice(0, 80);
  const mine = db.prepare('SELECT * FROM sales_orders WHERE uuid = ?').get(uuid);
  const shop = db.prepare('SELECT id, name, agent_id, active FROM customers WHERE id = ?').get(Number(b.customerId ?? mine?.customer_id));
  if (!shop) fail("Do'kon topilmadi");
  if (!by.manager && shop.agent_id !== by.id) fail("Bu do'kon sizga biriktirilmagan");
  if (!shop.active) fail("Do'kon nofaol");
  const day = String(b.deliveryDate ?? mine?.delivery_date ?? '');
  if (!isDay(day)) fail("Yetkazish sanasi noto'g'ri");
  const today = localDay();
  if (day < today) fail("O'tgan sanaga buyurtma yozib bo'lmaydi");
  const s = salesSettings(db);
  // the same shop and date: replace that order (also when it came from another device)
  const same = db.prepare("SELECT * FROM sales_orders WHERE customer_id = ? AND delivery_date = ? AND status <> 'cancelled' AND uuid <> ?").get(shop.id, day, uuid);
  const cur = mine ?? same ?? null;
  if (cur && cur.status !== 'new') fail('Buyurtma yuklangan — endi o\'zgartirib bo\'lmaydi');
  if (loadedDay(db, shop.agent_id, day) || (cur && loadedDay(db, shop.agent_id, cur.delivery_date))) fail("Bu kunga agentga yuklama berilgan — buyurtmani endi hech kim o'zgartira olmaydi");
  if (cur?.status === 'cancelled') fail('Buyurtma bekor qilingan');
  if (!by.manager) {
    const dateChanged = !cur || cur.delivery_date !== day;
    if (dateChanged && daysBetween(today, day) < s.min_visit_days) fail(`Keyingi tashrif kamida ${s.min_visit_days} kundan keyin bo'lishi kerak (${addDays(today, s.min_visit_days)} dan)`);
    if (isLocked(db, day) || (cur && isLocked(db, cur.delivery_date))) fail(`Buyurtmani o'zgartirish muddati o'tgan (${lockLocal(db, cur?.delivery_date ?? day)} gacha edi)`);
  }
  const lines = cleanLines(db, b.lines, shop.id);
  if (!lines.length) fail('Kamida bitta mahsulot va miqdor kiriting');
  const note = b.note == null ? cur?.note ?? null : String(b.note).trim().slice(0, 300) || null;
  return db.transaction(() => {
    let id;
    if (cur) {
      id = cur.id;
      db.prepare("UPDATE sales_orders SET delivery_date = ?, note = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?").run(day, note, by.name, id);
      db.prepare('DELETE FROM sales_order_lines WHERE order_id = ?').run(id);
    } else {
      const number = (db.prepare('SELECT MAX(number) n FROM sales_orders').get().n ?? 0) + 1;
      id = Number(db.prepare(`INSERT INTO sales_orders (uuid, number, customer_id, agent_id, delivery_date, note, source, created_by, created_by_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(uuid, number, shop.id, shop.agent_id ?? null, day, note, by.manager ? 'panel' : 'app', by.name, by.id).lastInsertRowid);
    }
    lines.forEach((l, i) => db.prepare('INSERT INTO sales_order_lines (order_id, product_id, qty, suggested, sort) VALUES (?, ?, ?, ?, ?)').run(id, l.productId, l.qty, l.suggested, i));
    syncNextVisit(db, shop.id);
    if (cur && cur.delivery_date !== day) syncNextVisit(db, shop.id);
    return orderDetail(db, id);
  })();
}

export function cancelOrder(db, id, reason, by) {
  const o = db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(id);
  if (!o) fail('Buyurtma topilmadi');
  if (o.status === 'cancelled') return orderDetail(db, id);
  if (o.status !== 'new') fail('Buyurtma yuklangan — bekor qilib bo\'lmaydi');
  if (loadedDay(db, db.prepare('SELECT agent_id FROM customers WHERE id = ?').get(o.customer_id)?.agent_id, o.delivery_date)) fail("Bu kunga agentga yuklama berilgan — buyurtmani endi bekor qilib bo'lmaydi");
  if (!by.manager) {
    if (o.agent_id !== by.id) fail("Bu buyurtma sizniki emas");
    if (isLocked(db, o.delivery_date)) fail("Buyurtmani o'zgartirish muddati o'tgan");
  }
  db.transaction(() => {
    db.prepare("UPDATE sales_orders SET status = 'cancelled', cancelled_by = ?, cancelled_at = datetime('now'), cancel_reason = ? WHERE id = ?").run(by.name, reason ? String(reason).slice(0, 200) : null, id);
    // the next visit falls back to the latest other active order (or stays as it was)
    const d = db.prepare("SELECT MAX(delivery_date) d FROM sales_orders WHERE customer_id = ? AND status <> 'cancelled' AND delivery_date >= ?").get(o.customer_id, localDay()).d;
    const shop = db.prepare('SELECT next_visit FROM customers WHERE id = ?').get(o.customer_id);
    if (shop.next_visit === o.delivery_date) db.prepare('UPDATE customers SET next_visit = ? WHERE id = ?').run(d ?? null, o.customer_id);
  })();
  return orderDetail(db, id);
}

const ORDER_SELECT = `SELECT o.*, c.name AS shop, c.region, COALESCE(u.name, u.login) AS agent
  FROM sales_orders o JOIN customers c ON c.id = o.customer_id LEFT JOIN users u ON u.id = o.agent_id`;
const withLines = (db, o) => {
  const lines = db.prepare(`SELECT l.product_id, p.name AS product, p.unit, l.qty, l.suggested FROM sales_order_lines l JOIN products p ON p.id = l.product_id
    WHERE l.order_id = ? ORDER BY l.sort, l.id`).all(o.id);
  return { ...o, lines, total: r3(lines.reduce((a, l) => a + l.qty, 0)), production_day: productionDay(db, o.delivery_date), lock_at: lockLocal(db, o.delivery_date), locked: isLocked(db, o.delivery_date) };
};
export function orderDetail(db, id) {
  const o = db.prepare(`${ORDER_SELECT} WHERE o.id = ?`).get(id);
  return o ? withLines(db, o) : null;
}
export function listOrders(db, { from, to, agentId, customerId, status, q } = {}) {
  const where = []; const args = [];
  if (isDay(from)) { where.push('o.delivery_date >= ?'); args.push(from); }
  if (isDay(to)) { where.push('o.delivery_date <= ?'); args.push(to); }
  if (agentId) { where.push('o.agent_id = ?'); args.push(Number(agentId)); }
  if (customerId) { where.push('o.customer_id = ?'); args.push(Number(customerId)); }
  if (status === 'active') where.push("o.status <> 'cancelled'");
  else if (status) { where.push('o.status = ?'); args.push(status); }
  if (q) { where.push('(c.name LIKE ? OR c.code LIKE ?)'); args.push(`%${q}%`, `%${q}%`); }
  return db.prepare(`${ORDER_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY o.delivery_date DESC, c.name LIMIT 2000`).all(...args).map((o) => withLines(db, o));
}
// Totals per product of the active orders of a delivery date (or range).
export function orderTotals(db, { from, to, agentId, finishedOnly = false } = {}) {
  const where = ["o.status <> 'cancelled'", 'o.delivery_date BETWEEN ? AND ?']; const args = [from, to ?? from];
  if (agentId) { where.push('o.agent_id = ?'); args.push(Number(agentId)); }
  if (finishedOnly) where.push("p.kind = 'finished'");
  return db.prepare(`SELECT l.product_id, p.name AS product, p.unit, p.kind, ROUND(SUM(l.qty), 3) AS qty, COUNT(DISTINCT o.id) AS orders
    FROM sales_orders o JOIN sales_order_lines l ON l.order_id = o.id JOIN products p ON p.id = l.product_id
    WHERE ${where.join(' AND ')} GROUP BY l.product_id ORDER BY p.name`).all(...args);
}

// The agent's phone: my shops (with their next visit and the order for it),
// what can be ordered, and the rules.
export function agentBoard(db, userId) {
  const s = salesSettings(db);
  const today = localDay();
  const shops = db.prepare(`SELECT c.id, c.name, c.code, c.owner, c.phone, c.address, c.region, c.lat, c.lng, c.next_visit, c.credit_limit, t.name AS type_name,
      ROUND(c.opening_balance + COALESCE((SELECT SUM(amount) FROM party_entries p WHERE p.party_type = 'customer' AND p.party_id = c.id), 0), 2) AS balance
    FROM customers c LEFT JOIN customer_types t ON t.id = c.type_id WHERE c.agent_id = ? AND c.active = 1 ORDER BY c.next_visit IS NULL, c.next_visit, c.name`).all(userId);
  const open = db.prepare(`${ORDER_SELECT} WHERE o.agent_id = ? AND o.status <> 'cancelled' AND o.delivery_date >= ? ORDER BY o.delivery_date`).all(userId, today).map((o) => withLines(db, o));
  const products = sellable(db).map((p) => ({ id: p.id, name: p.name, unit: p.unit, box: p.box }));
  const ad = agentDay(db, userId);
  return {
    today, settings: s, defaultDate: addDays(today, s.next_order_days), minDate: addDays(today, s.min_visit_days), products,
    vehicle: ad.vehicle, skipReasons: ad.skipReasons, cash: ad.cash, returns: ad.returns, handovers: ad.handovers,
    shops: shops.map((x) => ({ ...x, orders: open.filter((o) => o.customer_id === x.id),
      // only what is on sale for this shop (its price type) — the rest is not offered
      prices: Object.fromEntries(pricesFor(db, { customerId: x.id })),
      last_sale: lastSale(db, x.id), visit: ad.visits.find((vv) => vv.customer_id === x.id) ?? null })),
  };
}
