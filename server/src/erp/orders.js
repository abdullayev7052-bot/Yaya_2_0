// Orders (stage 11.2): what each shop wants on a delivery date. An agent writes
// the order in the shop for the next visit; the panel can write and change any
// order. The orders of a delivery date make the production plan of an earlier
// day (sales settings: orders_to_plan, plan_offset_days) — see plans.js.
//
// Rules:
// - one active order per shop and delivery date (saving again replaces its lines);
// - the shop's next visit becomes the date of its latest active future order;
// - an agent orders only for their own shops, for the standard day (next_order_days
//   ahead); with the permissions a later day (order_date) or an earlier one, from
//   tomorrow on (order_early, 2026-12-19, for the time being). A written order is
//   changed or cancelled (with the permission) only until the lock (order_lock_hours
//   before the start of the production day); leaders may still change it after that;
// - Tasdiqlash (2026-12-17): the storekeeper / leader confirms orders once the goods are
//   made. A confirmed order keeps its goods in the warehouse (Band, band.js), so it is
//   confirmed only in full; a short one stays waiting and its quantities are changed by
//   hand. Only confirmed orders are loaded; once in a load nobody changes the order.
// - States (2026-12-22): Yangi (before the lock = ICHRT: only the agent changes, moves or
//   cancels it; the company can neither change nor confirm it), Tasdiqlanmagan (after the
//   lock, not confirmed: only the storekeeper / leader changes and confirms it), Tasdiqlangan,
//   Bekor qilingan. When the storekeeper / leader changes an agent's order, what the agent
//   wrote is kept (agent_lines) and the agent sees what changed.
// - Sanasi o'tgan (2026-12-27): the day after its delivery date an order that never got into a
//   load loses its confirmation by itself and stays as an archive row ("Yuklanmagan"). Nobody
//   confirms, takes back, cancels or changes it; only the leader (panel) gives it a new date.
import { randomUUID } from 'node:crypto';
import { StockError, r2, r3 } from './stock.js';
import { agentMay, agentSettings, priceFor, salesSettings, sellable } from './sales.js';
import { pricesFor } from './prices.js';
import { agentDay } from './visits.js';
import { lastVisitSale } from './shopdocs.js';
import { IS_VISIT, IN_LOAD, LAPSED, TODAY, freeStock, inLoad, isLapsed, openVisits } from './band.js';
import { suggestFor } from './shopops.js';
import { madeAt } from './agentops.js';
import { posOrdered } from './pos.js';

const fail = (msg) => { throw new StockError(msg); };
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
const localDay = (ms = Date.now()) => new Date(ms + 5 * 3600e3).toISOString().slice(0, 10);
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

// The production day of a delivery date, and the moment the order locks.
export const productionDay = (db, delivery) => addDays(delivery, -salesSettings(db).plan_offset_days);
export function lockAt(db, delivery) {
  const s = salesSettings(db);
  return new Date(Date.parse(`${productionDay(db, delivery)}T00:00:00+05:00`) - s.order_lock_hours * 3600e3).toISOString();
}
export const lockLocal = (db, delivery) => new Date(Date.parse(lockAt(db, delivery)) + 5 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
export const isLocked = (db, delivery, now = Date.now()) => now >= Date.parse(lockAt(db, delivery));

const orderableProduct = (db, id) => db.prepare("SELECT id, name, kind, for_sale, active FROM products WHERE id = ? AND kind <> 'milk'").get(id);

function cleanLines(db, lines, customerId = null) {
  const out = new Map();
  for (const l of Array.isArray(lines) ? lines : []) {
    const p = orderableProduct(db, Number(l?.productId));
    if (!p) fail('Mahsulot topilmadi');
    if (customerId && !priceFor(db, p.id, { customerId }) && Number(l.qty) > 0) fail(`"${p.name}" bu do'konga sotuvda yo'q (Agent → Narxlar)`);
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

const linesOf = (db, id) => db.prepare('SELECT product_id, SUM(qty) q FROM sales_order_lines WHERE order_id = ? GROUP BY product_id').all(id);
const sameLines = (a, lines) => a.length === lines.length && a.every((x) => lines.some((l) => l.productId === x.product_id && Math.abs(l.qty - x.q) < 0.0005));
// The products an order is short of: [{ product_id, product, qty, free, lack }]
function shortOf(db, lines, free) {
  return lines.map((l) => {
    const f = Math.max(0, free(l.product_id));
    return { product_id: l.product_id, product: orderableProduct(db, l.product_id)?.name, qty: l.q, free: f, lack: r3(l.q - f) };
  }).filter((l) => l.lack > 0.0005);
}

// "Tavsiyadan kam / ko'p yoza olmaydi": against the suggestion the agent saw when writing (the
// app sends it with each line), else the one of now. Goods with no suggestion are free.
function bySuggestion(db, shopId, lines, rules) {
  if (!rules.suggest_min && !rules.suggest_max) return;
  const now = suggestFor(db, shopId); if (!now) return;
  const seen = lines.some((l) => l.suggested != null);
  const want = new Map(seen ? lines.filter((l) => l.suggested != null).map((l) => [l.productId, l.suggested]) : Object.entries(now).map(([id, q]) => [Number(id), q]));
  for (const [id, s] of want) {
    const q = lines.find((l) => l.productId === id)?.qty ?? 0;
    if (rules.suggest_max && q > s + 0.0005) fail(`"${orderableProduct(db, id)?.name}": tavsiya ${s}, undan ko'p yozib bo'lmaydi`);
    if (rules.suggest_min && q < s - 0.0005 && priceFor(db, id, { customerId: shopId })) fail(`"${orderableProduct(db, id)?.name}": tavsiya ${s}, undan kam yozib bo'lmaydi`);
  }
}

// Create or replace an order. by = { id, name, manager, visit } (manager: the panel and the
// storekeeper; visit { day, at }: the next order written inside a visit). confirm: true
// (managers) also confirms it, if the warehouse covers it.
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
  if (cur?.status === 'cancelled') fail('Buyurtma bekor qilingan');
  if (cur && ['delivered', 'partial'].includes(cur.status)) fail("Bu kunga tashrif qilingan — buyurtma yopilgan");
  const lapsed = !!cur && isLapsed(db, cur.id);
  if (lapsed && !by.leader) fail(LAPSED_MSG);
  if (lapsed && b.confirm) fail("Avval buyurtmaning sanasini o'zgartiring, keyin tasdiqlang");
  if (cur && same && same.id !== cur.id && cur.delivery_date !== day) fail(`${shop.name}: ${day} kuniga buyurtmasi bor`);
  if (cur && inLoad(db, cur.id)) fail("Bu buyurtma bo'yicha agentga yuklama berilgan — uni endi hech kim o'zgartira olmaydi");
  const lines = cleanLines(db, b.lines, shop.id);
  if (!lines.length) fail('Kamida bitta mahsulot va miqdor kiriting');
  // a re-send of what is already saved
  if (cur && !b.confirm && cur.delivery_date === day && sameLines(linesOf(db, cur.id), lines) && (b.note == null || (String(b.note).trim() || null) === cur.note)) return orderDetail(db, cur.id);
  if (!by.manager) {
    const rules = agentSettings(db, by.id).perms;
    if (!by.visit && !rules.order && !openVisits(db, { customerId: shop.id, day: today }).length) fail("Oddiy buyurtma yozishga ruxsatingiz yo'q");
    if (cur) {
      if (!rules.order_edit) fail("Buyurtmani o'zgartirishga ruxsatingiz yo'q");
      if (cur.confirmed_at) fail("Buyurtma tasdiqlangan — uni endi faqat ombor yoki rahbar o'zgartiradi");
      const now = by.visit ? Math.min(Date.now(), Date.parse(by.visit.at)) : madeAt(b.at); // sent late: the moment it was written counts
      if (isLocked(db, cur.delivery_date, now)) fail(`Buyurtmani o'zgartirish muddati o'tgan (${lockLocal(db, cur.delivery_date)} gacha edi)`);
    }
    bySuggestion(db, shop.id, lines, rules);
    if (!cur || cur.delivery_date !== day) {
      const std = addDays(by.visit?.day ?? localDay(madeAt(b.at)), s.next_order_days);
      if (day < std) {
        if (!rules.order_early) fail(`Buyurtma sanasi ${std} dan oldin bo'lmaydi (standart ${s.next_order_days} kun)`);
        // "today" is the day it was written, also when it is sent later
        if (day <= localDay(by.visit ? Date.parse(by.visit.at) : madeAt(b.at))) fail("Bugunga buyurtma yozib bo'lmaydi, eng erta sana ertaga");
      }
      if (day > std && !rules.order_date) fail(`Buyurtma sanasini o'zgartirishga ruxsatingiz yo'q — standart sana ${std}`);
    }
  } else if (cur && cur.source === 'app' && !isLocked(db, cur.delivery_date) && !(cur.delivery_date === day && sameLines(linesOf(db, cur.id), lines))) {
    fail(`Bu buyurtma hali Yangi: ${lockLocal(db, cur.delivery_date)} gacha uni faqat agent o'zgartiradi`);
  } else if (b.confirm && !isLocked(db, day) && (cur?.source ?? 'panel') === 'app') {
    fail(`Yangi buyurtmani tasdiqlab bo'lmaydi: ${lockLocal(db, day)} dan keyin`);
  }
  if (by.manager && !lapsed && (b.confirm || cur?.confirmed_at)) {
    const short = shortOf(db, lines.map((l) => ({ product_id: l.productId, q: l.qty })), freeStock(db, { except: cur ? [cur.id] : [] }));
    if (short.length) fail(`Omborda bo'sh mahsulot yetarli emas — ${short.map((l) => `${l.product}: bo'sh ${l.free}, kerak ${l.qty}`).join('; ')}`);
  }
  const note = b.note == null ? cur?.note ?? null : String(b.note).trim().slice(0, 300) || null;
  return db.transaction(() => {
    let id;
    if (cur) {
      id = cur.id;
      // the storekeeper / leader changes an agent's order: keep what the agent wrote
      if (by.manager && cur.source === 'app' && cur.agent_lines == null && !sameLines(linesOf(db, id), lines)) {
        db.prepare('UPDATE sales_orders SET agent_lines = ? WHERE id = ?').run(JSON.stringify(Object.fromEntries(linesOf(db, id).map((l) => [l.product_id, l.q]))), id);
      }
      db.prepare("UPDATE sales_orders SET delivery_date = ?, note = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?").run(day, note, by.name, id);
      // a new date for an archived order: it waits for its confirmation again
      if (lapsed) db.prepare('UPDATE sales_orders SET confirmed_at = NULL, confirmed_by = NULL, lapsed_at = NULL, was_confirmed = NULL WHERE id = ?').run(id);
      db.prepare('DELETE FROM sales_order_lines WHERE order_id = ?').run(id);
    } else {
      const number = (db.prepare('SELECT MAX(number) n FROM sales_orders').get().n ?? 0) + 1;
      id = Number(db.prepare(`INSERT INTO sales_orders (uuid, number, customer_id, agent_id, delivery_date, note, source, created_by, created_by_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(uuid, number, shop.id, shop.agent_id ?? null, day, note, by.manager ? 'panel' : 'app', by.name, by.id).lastInsertRowid);
    }
    lines.forEach((l, i) => db.prepare('INSERT INTO sales_order_lines (order_id, product_id, qty, suggested, sort) VALUES (?, ?, ?, ?, ?)').run(id, l.productId, l.qty, l.suggested, i));
    syncNextVisit(db, shop.id);
    if (by.manager && b.confirm) db.prepare("UPDATE sales_orders SET confirmed_at = COALESCE(confirmed_at, datetime('now')), confirmed_by = COALESCE(confirmed_by, ?) WHERE id = ?").run(by.name, id);
    return orderDetail(db, id);
  })();
}

const LAPSED_MSG = "Buyurtmaning sanasi o'tib ketgan, u arxivda. Faqat rahbar paneldan sanasini o'zgartira oladi";
// Every minute (index.js): yesterday's orders not loaded lose their confirmation.
export const lapseOrders = (db) => db.prepare(`UPDATE sales_orders AS o SET lapsed_at = datetime('now'), was_confirmed = o.confirmed_at, confirmed_at = NULL
  WHERE o.lapsed_at IS NULL AND ${LAPSED}`).run().changes;

export function cancelOrder(db, id, reason, by) {
  const o = db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(id);
  if (!o) fail('Buyurtma topilmadi');
  if (o.status === 'cancelled') return orderDetail(db, id);
  if (inLoad(db, o.id)) fail("Bu buyurtma bo'yicha agentga yuklama berilgan — uni endi bekor qilib bo'lmaydi");
  if (o.status !== 'new') fail("Buyurtma yopilgan — bekor qilib bo'lmaydi");
  if (!by.system && isLapsed(db, id)) fail(LAPSED_MSG);
  if (!by.manager) {
    if (o.agent_id !== by.id) fail("Bu buyurtma sizniki emas");
    if (!agentMay(db, by.id, 'order_cancel')) fail("Buyurtmani bekor qilishga ruxsatingiz yo'q");
    if (o.confirmed_at) fail('Buyurtma tasdiqlangan — uni endi faqat ombor yoki rahbar bekor qiladi');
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

// ---------------------------------------------------------------- confirmation (Tasdiqlash)
// Waiting and confirmed orders not loaded yet: the nearest delivery and the oldest order first.
const queue = (db, { from, to, agentId, ids } = {}) => {
  const where = ["o.status = 'new'", `o.delivery_date >= ${TODAY}`, `NOT ${IN_LOAD}`]; const args = [];
  if (ids) { where.push('o.id IN (SELECT value FROM json_each(?))'); args.push(JSON.stringify(ids.map(Number))); }
  if (isDay(from)) { where.push('o.delivery_date >= ?'); args.push(from); }
  if (isDay(to)) { where.push('o.delivery_date <= ?'); args.push(to); }
  if (agentId) { where.push('c.agent_id = ?'); args.push(Number(agentId)); }
  return db.prepare(`${ORDER_SELECT} WHERE ${where.join(' AND ')} ORDER BY o.delivery_date, o.id`).all(...args);
};
// The confirmation screen: a waiting order's line shows what is left for it after the orders
// before it (lack > 0 = short); the totals show per product how much is missing for all the
// waiting orders.
export function confirmBoard(db, f = {}) {
  const free = freeStock(db);
  const left = new Map(); const rest = (pid) => left.get(pid) ?? Math.max(0, free(pid));
  const tot = new Map();
  const orders = queue(db, f).map((o) => {
    const d = withLines(db, o);
    const lines = d.lines.map((l) => {
      const t = tot.get(l.product_id) ?? { product_id: l.product_id, product: l.product, unit: l.unit, confirmed: 0, waiting: 0, free: Math.max(0, free(l.product_id)) };
      const k = d.confirmed ? 'confirmed' : 'waiting';
      t[k] = r3(t[k] + l.qty);
      tot.set(l.product_id, t);
      return d.confirmed ? { ...l, free: null, lack: 0 } : { ...l, free: rest(l.product_id), lack: r3(Math.max(0, l.qty - rest(l.product_id))) };
    });
    const short = lines.some((l) => l.lack > 0.0005);
    // an order that fits takes its goods; a short one leaves them for the next
    if (!d.confirmed && !short) for (const l of lines) left.set(l.product_id, r3(rest(l.product_id) - l.qty));
    return { ...d, lines, short };
  });
  const products = [...tot.values()].map((t) => ({ ...t, missing: r3(Math.max(0, t.waiting - t.free)) })).sort((a, b) => b.missing - a.missing || a.product.localeCompare(b.product));
  return { orders, products, waiting: orders.filter((o) => !o.confirmed).length, confirmed: orders.filter((o) => o.confirmed).length, short: orders.filter((o) => o.short).length };
}
// Confirm the given orders (ids) or every waiting one up to a day, each only in full. Returns
// what was confirmed and what stays waiting, with its short products.
export function confirmOrders(db, f, by) {
  const ids = Array.isArray(f?.ids) ? f.ids : null;
  if (!ids && !isDay(f?.to)) fail('Kunni yoki buyurtmalarni tanlang');
  if (ids?.length && ids.every((id) => isLapsed(db, id))) fail(LAPSED_MSG);
  return db.transaction(() => {
    const confirmed = []; const short = [];
    for (const o of queue(db, { ...f, ids })) {
      if (o.confirmed_at) continue;
      if (o.source === 'app' && !isLocked(db, o.delivery_date)) { short.push({ id: o.id, number: o.number, shop: o.shop, agent: o.agent, lines: [], early: lockLocal(db, o.delivery_date) }); continue; }
      const lack = shortOf(db, linesOf(db, o.id), freeStock(db));
      if (lack.length) { short.push({ id: o.id, number: o.number, shop: o.shop, agent: o.agent, lines: lack }); continue; }
      db.prepare("UPDATE sales_orders SET confirmed_at = datetime('now'), confirmed_by = ? WHERE id = ?").run(by.name, o.id);
      confirmed.push({ id: o.id, number: o.number, shop: o.shop });
    }
    return { confirmed, short };
  })();
}
// Back to waiting: its goods are free again.
export function unconfirmOrder(db, id) {
  const o = db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(id);
  if (!o) fail('Buyurtma topilmadi');
  if (o.status !== 'new' || inLoad(db, id)) fail('Buyurtma yuklangan yoki yopilgan');
  if (isLapsed(db, id)) fail(LAPSED_MSG);
  db.prepare('UPDATE sales_orders SET confirmed_at = NULL, confirmed_by = NULL WHERE id = ?').run(id);
  return orderDetail(db, id);
}

// "Barcha tasdiqni olish": the same for many orders at once; what is already in a load is left as it is.
export function unconfirmOrders(db, ids) {
  return db.transaction(() => {
    const list = queue(db, { ids: ids ?? [] }).filter((o) => o.confirmed_at);
    for (const o of list) unconfirmOrder(db, o.id);
    return { unconfirmed: list.map((o) => ({ id: o.id, number: o.number, shop: o.shop })), skipped: (ids ?? []).length - list.length };
  })();
}

const ORDER_SELECT = `SELECT o.*, c.name AS shop, c.region, COALESCE(u.name, u.login) AS agent
  FROM sales_orders o JOIN customers c ON c.id = o.customer_id LEFT JOIN users u ON u.id = o.agent_id`;
const withLines = (db, o) => {
  const lines = db.prepare(`SELECT l.product_id, p.name AS product, p.unit, l.qty, l.suggested FROM sales_order_lines l JOIN products p ON p.id = l.product_id
    WHERE l.order_id = ? ORDER BY l.sort, l.id`).all(o.id);
  // an order holds no price: while it is open it is worth the shop's prices of today
  const open = ['new', 'loaded'].includes(o.status);
  if (open) {
    const pr = pricesFor(db, { customerId: o.customer_id });
    for (const l of lines) { l.price = pr.get(l.product_id) ?? null; l.sum = l.price == null ? null : r2(l.price * l.qty); }
  }
  const locked = isLocked(db, o.delivery_date); const lapsed = o.status === 'new' && isLapsed(db, o.id);
  return { ...o, lapsed, was_confirmed: lapsed && !!(o.was_confirmed ?? o.confirmed_at), agent_lines: undefined, confirmed: !!o.confirmed_at && !lapsed, lines, total_sum: open ? r2(lines.reduce((a, l) => a + (l.sum ?? 0), 0)) : null, total: r3(lines.reduce((a, l) => a + l.qty, 0)), production_day: productionDay(db, o.delivery_date), lock_at: lockLocal(db, o.delivery_date), locked,
    state: lapsed ? 'unloaded' : stateOf(o, locked), changes: changesOf(db, o, lines) };
};
// Yangi / Tasdiqlanmagan / Tasdiqlangan / Bekor qilingan (closed: delivered or partly)
export const stateOf = (o, locked) => (o.status === 'cancelled' ? 'cancelled' : o.status !== 'new' && o.status !== 'loaded' ? 'closed' : o.confirmed_at || o.status === 'loaded' ? 'confirmed' : locked ? 'plan' : 'new');
// what the storekeeper / leader changed: per product, what the agent wrote and what it is now
function changesOf(db, o, lines) {
  if (!o.agent_lines) return null;
  let was = {}; try { was = JSON.parse(o.agent_lines) ?? {}; } catch { return null; }
  const now = Object.fromEntries(lines.map((l) => [l.product_id, l.qty]));
  const ids = [...new Set([...Object.keys(was), ...Object.keys(now)].map(Number))];
  const name = (id) => lines.find((l) => l.product_id === id)?.product ?? db.prepare('SELECT name FROM products WHERE id = ?').get(id)?.name ?? '';
  const out = ids.map((id) => ({ product_id: id, product: name(id), was: r3(was[id] ?? 0), now: r3(now[id] ?? 0) })).filter((c) => Math.abs(c.was - c.now) > 0.0005);
  return out.length ? out : null;
}
// The agent moves Yangi orders to another day (Buyurtmalar, Marshrut): every one must still be
// Yangi and the new day must be before its own lock too; a shop with an order on that day stops it.
export function moveOrders(db, ids, day, by) {
  const list = (Array.isArray(ids) ? ids : [ids]).map(Number).filter(Boolean);
  if (!list.length) fail('Buyurtmalarni tanlang');
  if (!isDay(day)) fail("Sana noto'g'ri");
  if (day <= localDay()) fail("Bugunga yoki o'tgan kunga o'tkazib bo'lmaydi");
  if (isLocked(db, day)) fail(`${day} kuni buyurtmalari qulflangan (${lockLocal(db, day)} gacha edi)`);
  return db.transaction(() => list.map((id) => {
    const o = db.prepare('SELECT o.*, c.name shop FROM sales_orders o JOIN customers c ON c.id = o.customer_id WHERE o.id = ?').get(id);
    if (!o) fail('Buyurtma topilmadi');
    if (!by.manager) {
      if (o.agent_id !== by.id) fail('Bu buyurtma sizniki emas');
      if (!agentMay(db, by.id, 'order_edit')) fail("Buyurtmani o'zgartirishga ruxsatingiz yo'q");
    }
    if (o.status !== 'new' || o.confirmed_at || inLoad(db, id)) fail(`${o.shop}: buyurtma tasdiqlangan yoki yopilgan`);
    if (isLocked(db, o.delivery_date)) fail(`${o.shop}: buyurtma endi Yangi emas, uni faqat ombor o'zgartiradi`);
    if (o.delivery_date === day) return orderDetail(db, id);
    if (db.prepare("SELECT 1 FROM sales_orders WHERE customer_id = ? AND delivery_date = ? AND status <> 'cancelled' AND id <> ?").get(o.customer_id, day, id)) fail(`${o.shop}: ${day} kuniga buyurtmasi bor`);
    db.prepare("UPDATE sales_orders SET delivery_date = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?").run(day, by.name, id);
    syncNextVisit(db, o.customer_id);
    return orderDetail(db, id);
  }))();
}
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
  else if (status === 'unloaded') where.push(LAPSED);
  else if (status) { where.push('o.status = ?'); args.push(status); if (status === 'new') where.push(`NOT ${LAPSED}`); }
  if (q) { where.push('(c.name LIKE ? OR c.code LIKE ?)'); args.push(`%${q}%`, `%${q}%`); }
  return db.prepare(`${ORDER_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY o.delivery_date DESC, c.name LIMIT 2000`).all(...args).map((o) => withLines(db, o));
}
// Totals per product of the active orders of a delivery date (or range).
export function orderTotals(db, { from, to, agentId, finishedOnly = false, unloaded = false } = {}) {
  const where = ["o.status <> 'cancelled'", 'o.delivery_date BETWEEN ? AND ?']; const args = [from, to ?? from];
  if (agentId) { where.push('o.agent_id = ?'); args.push(Number(agentId)); }
  if (unloaded) where.push(LAPSED);
  if (finishedOnly) where.push("p.kind = 'finished'");
  return db.prepare(`SELECT l.product_id, p.name AS product, p.unit, p.kind, ROUND(SUM(l.qty), 3) AS qty, COUNT(DISTINCT o.id) AS orders
    FROM sales_orders o JOIN sales_order_lines l ON l.order_id = o.id JOIN products p ON p.id = l.product_id
    WHERE ${where.join(' AND ')} GROUP BY l.product_id ORDER BY p.name`).all(...args);
}

// "Buyurtmalar" (the app's section): what is ordered per product, never whose shop. by: 'delivery'
// (the day it is taken to the shops) or 'production' (the day it must be made: earlier by
// plan_offset_days). agentId: a user, 'none' (shops without an agent) or empty = everyone.
export function orderSummary(db, { from, to, agentId, by } = {}) {
  if (!isDay(from) || !isDay(to) || to < from) fail('Sanani tanlang');
  const n = by === 'production' ? salesSettings(db).plan_offset_days : 0;
  const a = addDays(from, n); const b = addDays(to, n);
  const orders = db.prepare(`SELECT o.id, o.agent_id, COALESCE(u.name, u.login) AS agent FROM sales_orders o LEFT JOIN users u ON u.id = o.agent_id
    WHERE o.status <> 'cancelled' AND NOT ${LAPSED} AND o.delivery_date BETWEEN ? AND ?`).all(a, b);
  const agents = new Map();
  for (const o of orders) { const k = o.agent_id ?? 'none'; const x = agents.get(k) ?? { id: k, name: o.agent ?? 'Agentsiz', orders: 0 }; x.orders += 1; agents.set(k, x); }
  const mine = orders.filter((o) => !agentId || String(o.agent_id ?? 'none') === String(agentId));
  const rows = db.prepare(`SELECT l.product_id, p.name AS product, p.unit, p.photo, ROUND(SUM(l.qty), 3) AS qty, COUNT(DISTINCT l.order_id) AS orders
    FROM sales_order_lines l JOIN products p ON p.id = l.product_id WHERE l.order_id IN (SELECT value FROM json_each(?)) AND l.qty > 0
    GROUP BY l.product_id ORDER BY p.name`).all(JSON.stringify(mine.map((o) => o.id)));
  return { from, to, by: by === 'production' ? 'production' : 'delivery', delivery: { from: a, to: b }, offset: salesSettings(db).plan_offset_days,
    agents: [...agents.values()].sort((x, y) => x.name.localeCompare(y.name)), total_orders: orders.length, orders: mine.length, rows: posOrdered(db, rows.map((r) => ({ ...r, id: r.product_id }))) };
}

// The agent's phone: my shops (with their next visit and the order for it),
// what can be ordered, and the rules.
// The agent's route of one day (their app's "Marshrut"): the shops whose order for that very
// date the company confirmed, with how the visit went. Nothing moves to another day; a visit
// of an earlier day still open is only named in `late`, to be closed on its own date.
export function agentRoute(db, userId, day) {
  const today = localDay();
  const rows = db.prepare(`SELECT o.id AS order_id, o.number, o.status, o.delivery_date AS day, c.id AS customer_id, c.name AS shop, c.owner, c.phone, c.address, c.region, c.lat, c.lng, c.photo,
      v.id AS visit_id, v.status AS visit_status, v.skip_reason
    FROM sales_orders o JOIN customers c ON c.id = o.customer_id LEFT JOIN sales_visits v ON v.order_id = o.id AND v.status <> 'cancelled'
    WHERE c.agent_id = ? AND o.delivery_date = ? AND (${IS_VISIT} OR o.status IN ('delivered','partial') OR v.id IS NOT NULL) ORDER BY c.name, o.id`).all(userId, day);
  return {
    day, today,
    stops: rows.map((r) => ({ ...r, state: r.visit_status === 'done' ? 'done' : r.visit_status === 'skipped' ? 'skipped' : day > today ? 'planned' : 'open', lines: linesOf(db, r.order_id) })),
    late: openVisits(db, { agentId: userId, day: addDays(today, -1) }).map((o) => ({ order_id: o.id, customer_id: o.customer_id, shop: o.shop, day: o.delivery_date })),
  };
}
export function agentBoard(db, userId) {
  const s = salesSettings(db);
  const today = localDay();
  const shops = db.prepare(`SELECT c.id, c.name, c.code, c.owner, c.phone, c.address, c.region, c.lat, c.lng, c.photo, c.next_visit, c.credit_limit, t.name AS type_name, c.inv_type_id, (SELECT name FROM inv_types i WHERE i.id = c.inv_type_id) AS inv_type, c.stopped_at, c.stop_reason,
      ROUND(c.opening_balance + COALESCE((SELECT SUM(amount) FROM party_entries p WHERE p.party_type = 'customer' AND p.party_id = c.id), 0), 2) AS balance
    FROM customers c LEFT JOIN customer_types t ON t.id = c.type_id WHERE c.agent_id = ? AND c.active = 1 ORDER BY c.next_visit IS NULL, c.next_visit, c.name`).all(userId);
  const open = db.prepare(`${ORDER_SELECT} WHERE o.agent_id = ? AND o.status <> 'cancelled' AND o.delivery_date >= ? ORDER BY o.delivery_date`).all(userId, today).map((o) => withLines(db, o));
  const cancelled = db.prepare(`${ORDER_SELECT} WHERE o.agent_id = ? AND o.status = 'cancelled' AND o.delivery_date >= ? ORDER BY o.delivery_date`).all(userId, addDays(today, -7)).map((o) => withLines(db, o));
  const products = sellable(db).map((p) => ({ id: p.id, name: p.name, unit: p.unit, box: p.box, photo: p.photo ?? null, category: p.category ?? null }));
  const ad = agentDay(db, userId);
  const rules = agentSettings(db, userId);
  return {
    today, settings: s, cancelled, defaultDate: addDays(today, s.next_order_days), minDate: addDays(today, rules.perms.order_early ? 1 : s.next_order_days), products,
    perms: rules.perms, return_limit_off: rules.return_limit_off, open_visits: ad.open_visits,
    vehicle: ad.vehicle, skipReasons: ad.skipReasons, cash: ad.cash, returns: ad.returns, handovers: ad.handovers, crates: ad.crates,
    shops: shops.map((x) => ({ ...x, orders: open.filter((o) => o.customer_id === x.id),
      // only what is on sale for this shop (its price type) — the rest is not offered
      prices: Object.fromEntries(pricesFor(db, { customerId: x.id })),
      // last_sale: the last visit's sale (the limit of this visit's return)
      last_sale: lastVisitSale(db, x.id), suggested: suggestFor(db, x.id), visit: ad.visits.find((vv) => vv.customer_id === x.id) ?? null })),
  };
}
