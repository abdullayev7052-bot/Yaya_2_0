// A visit (tashrif): what the agent does in a shop on the route — 1) returns of expired goods,
// 2) the sale, 3) the payment, 4) the next order. The phone sends the whole visit at once
// with its own uuid, so a visit made offline is sent later exactly once.
//
// Rules (2026-12-17):
// - an order is a visit: the shop must have an order for today (or an earlier day still open);
// - a visit is neither finished nor cancelled until the shop has its next order: it is in
//   the request (nextOrder) or was saved before;
// - returns: per product at most what the shop bought in its LAST VISIT's sale (ordinary
//   sales never count); off for an agent whose return limit is switched off;
// - the sale: the order, changed as needed; more than ordered only from the vehicle's Yangi
//   goods — never what other shops' loaded orders keep;
// - money: cash → the agent's cashbox, card / bank → the main cashbox;
// - no visit: a reason; its order is cancelled and its goods in the vehicle become Yangi;
// - cancelling a finished visit: the agent (with the permission) until goods are sent back to
//   the warehouse, afterwards only the leader.
import { agentCrates } from './crates.js';
import { randomUUID } from 'node:crypto';
import { StockError, getDoc, r3 } from './stock.js';
import { agentMay, agentSettings, ensureAgentCashbox, salesSettings, shopBalance } from './sales.js';
import { listHandovers, listReturns } from './evening.js';
import { LAPSED, TODAY, openVisits, vehicleBand, vehicleFree, vehicleOutgoing } from './band.js';
import { cancelShopDoc, dayClosedAfter, lastVisitSale, payOf, pname, postPayment, postReturn, postSale, qtyLines, salePrices, seenPrices } from './shopdocs.js';
import { saveOrder } from './orders.js';

const fail = (msg) => { throw new StockError(msg); };
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
const localDay = (ms = Date.now()) => new Date(ms + 5 * 3600e3).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const nowIso = () => new Date().toISOString();

export const SKIP_REASONS = ["Do'kon yopiq", "Egasi yo'q", "Pul yo'q / olmadi", "Vaqt yetmadi", 'Boshqa'];

export function saveVisit(db, input, { actor, userId, manager = false }) {
  const b = input ?? {};
  const uuid = String(b.uuid || randomUUID()).slice(0, 80);
  const done = db.prepare('SELECT id FROM sales_visits WHERE uuid = ?').get(uuid);
  if (done) return visitDetail(db, done.id);
  const shop = db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(b.customerId));
  if (!shop) fail("Do'kon topilmadi");
  const agentId = manager && b.agentId ? Number(b.agentId) : userId;
  if (shop.agent_id !== agentId) fail("Bu do'kon sizga biriktirilmagan");
  if (shop.approval) fail("Bu do'kon hali tasdiqlanmagan");
  const today = localDay();
  const day = isDay(b.day) && b.day <= today && b.day >= addDays(today, -3) ? b.day : today;
  if (db.prepare("SELECT 1 FROM sales_visits WHERE customer_id = ? AND day = ? AND status <> 'cancelled'").get(shop.id, day)) fail("Bu do'konga bugun tashrif allaqachon yozilgan");
  const v = db.prepare('SELECT * FROM vehicles WHERE agent_id = ? AND active = 1').get(agentId);
  if (!v) fail('Sizga mashina biriktirilmagan');
  // the visit's order: the latest one due; older ones still open are closed with it
  const due = openVisits(db, { customerId: shop.id, day });
  // a visit made on its day but sent after midnight still finds its order, not loaded and by now in the archive
  const order = due.pop() ?? (day < today ? db.prepare(`SELECT o.* FROM sales_orders o WHERE o.customer_id = ? AND o.delivery_date = ? AND ${LAPSED}
    AND COALESCE(o.was_confirmed, o.confirmed_at) IS NOT NULL`).get(shop.id, day) : null) ?? null;
  if (!order && !manager) fail("Bu do'konga bugun tashrif rejalanmagan — Savdo bo'limidan foydalaning");
  const at = b.at && !Number.isNaN(Date.parse(b.at)) ? new Date(Math.min(Date.parse(b.at), Date.now())).toISOString() : nowIso();
  const debtBefore = shopBalance(db, shop.id);
  const cancelOrderRow = db.prepare("UPDATE sales_orders SET status = 'cancelled', cancelled_by = ?, cancelled_at = datetime('now'), cancel_reason = ? WHERE id = ?");
  // an order of today the company never confirmed goes with this visit, too (older ones are the archive)
  const stale = db.prepare("SELECT id FROM sales_orders WHERE customer_id = ? AND status = 'new' AND confirmed_at IS NULL AND delivery_date <= ? AND delivery_date >= " + TODAY).all(shop.id, day);
  const closeOlder = () => { for (const o of [...due, ...stale]) cancelOrderRow.run(actor, 'Keyingi tashrif bilan yopildi', o.id); };
  // the next order: written with the visit, or already there
  // Ishni to'xtatish: no next order, the leader is asked (shop_stops)
  const stopWhy = b.stop ? String(b.stop.reason ?? b.stop ?? '').trim().slice(0, 200) : '';
  if (b.stop && !stopWhy) fail("Ishni to'xtatish sababini tanlang");
  const askStop = (visitId) => db.prepare("INSERT INTO shop_stops (customer_id, agent_id, visit_id, day, reason, status, created_at) VALUES (?, ?, ?, ?, ?, 'waiting', ?)").run(shop.id, agentId, visitId, day, stopWhy, at);
  const nextOrder = () => {
    if (stopWhy) {
      // the shop's orders after this visit go: work with it stops
      db.prepare("UPDATE sales_orders SET status = 'cancelled', cancelled_by = ?, cancelled_at = datetime('now'), cancel_reason = ? WHERE customer_id = ? AND status = 'new' AND delivery_date > ?").run(actor, `Ish to'xtatildi: ${stopWhy}`.slice(0, 200), shop.id, day);
      return null;
    }
    if (b.nextOrder) {
      saveOrder(db, { ...b.nextOrder, customerId: shop.id, deliveryDate: b.nextOrder.deliveryDate ?? addDays(day, salesSettings(db).next_order_days) },
        { id: agentId, name: actor, manager, visit: { day, at } });
    }
    const n = db.prepare("SELECT id FROM sales_orders WHERE customer_id = ? AND status = 'new' AND delivery_date > ? ORDER BY delivery_date LIMIT 1").get(shop.id, day);
    if (!n) fail('Keyingi tashrif uchun buyurtma yozing');
    return n.id;
  };

  // ---- no visit
  if (b.skip) {
    const reason = String(b.skipReason ?? '').trim().slice(0, 200);
    if (!reason) fail('Sababini tanlang');
    return db.transaction(() => {
      const next = nextOrder();
      closeOlder();
      if (order) cancelOrderRow.run(actor, `Tashrif bo'lmadi: ${reason}`.slice(0, 200), order.id);
      const id = Number(db.prepare(`INSERT INTO sales_visits (uuid, number, day, customer_id, agent_id, vehicle_id, order_id, next_order_id, status, skip_reason, debt_before, debt_after, at, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'skipped', ?, ?, ?, ?, ?)`).run(uuid, nextVisitNumber(db), day, shop.id, agentId, v.id, order?.id ?? null, next, reason, debtBefore, debtBefore, at, actor).lastInsertRowid);
      if (stopWhy) askStop(id);
      return visitDetail(db, id);
    })();
  }

  const returns = qtyLines(db, b.returns, 'Qaytarish');
  const sale = qtyLines(db, b.sale, 'Sotuv');
  const pay = payOf(b.payment);
  if (returns.size && !agentSettings(db, agentId).return_limit_off) {
    const last = lastVisitSale(db, shop.id);
    for (const [pid, q] of returns) {
      const max = last?.[pid]?.qty ?? 0;
      if (q > max + 0.0005) fail(`Qaytarish: "${pname(db, pid)}" — o'tgan tashrifda ${max} ta sotilgan, undan ko'p qaytarib bo'lmaydi`);
    }
  }
  const free = vehicleFree(db, v, agentId, { exceptOrder: order?.id ?? 0 });
  for (const [pid, q] of sale) {
    const f = free(pid);
    if (q > f.free + 0.0005) fail(`Sotuv: "${pname(db, pid)}" — mashinada ${r3(f.have)}, boshqa do'konlarga band ${f.band}; bu do'konga ko'pi bilan ${f.free}`);
  }
  const prices = salePrices(db, shop.id, sale, seenPrices(b.sale));
  // finished with nothing in it: only when the agent has said yes to the warning (it makes the
  // next visit's return limit 0). The app warns about a missing sale or return the same way.
  if (!returns.size && !sale.size && !(pay.sum > 0) && !b.confirmed) fail("Tashrifda qaytarish ham, sotuv ham, to'lov ham yo'q. Shundayligicha yakunlash uchun ogohlantirishni tasdiqlang yoki tashrifni bekor qiling");

  return db.transaction(() => {
    const next = nextOrder();
    closeOlder();
    const c = { source: 'visit', shop, vehicle: v, agentId, actor, userId, at, day, seen: seenPrices(b.returns) };
    const ret = returns.size ? postReturn(db, c, `${uuid}-r`, returns) : null;
    const sold = sale.size ? postSale(db, c, `${uuid}-s`, sale, prices) : null;
    const paid = pay.sum > 0 ? postPayment(db, c, `${uuid}-p`, pay) : null;
    // the order: delivered in full or in part (what is left of it in the vehicle becomes Yangi)
    if (order) {
      const ol = db.prepare('SELECT product_id, SUM(qty) q FROM sales_order_lines WHERE order_id = ? GROUP BY product_id').all(order.id);
      const full = ol.every((l) => (sale.get(l.product_id) ?? 0) >= l.q - 0.0005);
      db.prepare('UPDATE sales_orders SET status = ? WHERE id = ?').run(full ? 'delivered' : 'partial', order.id);
    }
    const id = Number(db.prepare(`INSERT INTO sales_visits (uuid, number, day, customer_id, agent_id, vehicle_id, order_id, next_order_id, status, return_doc, sale_doc, pay_doc,
        returns_sum, sale_sum, paid_cash, paid_card, paid_bank, debt_before, debt_after, note, at, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'done', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(uuid, nextVisitNumber(db), day, shop.id, agentId, v.id, order?.id ?? null, next, ret?.id ?? null, sold?.id ?? null, paid?.id ?? null,
      ret?.sum ?? 0, sold?.sum ?? 0, pay.cash, pay.card, pay.bank, debtBefore, shopBalance(db, shop.id), b.note ? String(b.note).slice(0, 300) : null, at, actor).lastInsertRowid);
    if (stopWhy) askStop(id);
    return visitDetail(db, id);
  })();
}

// ---------------------------------------------------------------- cancelling
const laterVisit = (db, v) => db.prepare("SELECT 1 FROM sales_visits WHERE customer_id = ? AND status <> 'cancelled' AND (day > ? OR (day = ? AND id > ?))").get(v.customer_id, v.day, v.day, v.id);
// Why this person may not cancel it now (null = may). by = { id, name, manager }
export function cancelBlock(db, { agentId, docId, perm, visit = null }, by) {
  if (!by.manager) {
    if (agentId !== by.id) return 'Bu amal sizniki emas';
    if (!agentMay(db, by.id, perm)) return "Bekor qilishga ruxsatingiz yo'q";
    if (docId && dayClosedAfter(db, agentId, docId)) return 'Mahsulot omborga qaytarilgan — endi faqat rahbar bekor qiladi';
  }
  if (visit && laterVisit(db, visit)) return "Bu do'konga keyingi tashrif yozilgan — avval uni bekor qiling";
  return null;
}
const firstDoc = (v) => { const ids = [v.return_doc, v.sale_doc, v.pay_doc].filter(Boolean); return ids.length ? Math.min(...ids) : null; };
export const visitBlock = (db, v, by) => cancelBlock(db, { agentId: v.agent_id, docId: firstDoc(v), perm: 'visit_cancel', visit: v }, by);
export function cancelVisit(db, id, reason, by) {
  const v = db.prepare('SELECT * FROM sales_visits WHERE id = ?').get(id);
  if (!v) fail('Tashrif topilmadi');
  if (v.status === 'cancelled') return visitDetail(db, id);
  const why = String(reason ?? '').trim().slice(0, 200);
  if (!why) fail('Bekor qilish sababini yozing');
  const block = visitBlock(db, v, by);
  if (block) fail(block);
  return db.transaction(() => {
    for (const d of [v.pay_doc, v.sale_doc, v.return_doc].filter(Boolean)) cancelShopDoc(db, getDoc(db, d), { agentId: v.agent_id, actor: by.name, reason: why, leader: by.manager });
    db.prepare("UPDATE sales_visits SET status = 'cancelled', cancelled_at = datetime('now'), cancelled_by = ?, cancel_reason = ? WHERE id = ?").run(by.name, why, id);
    db.prepare("UPDATE shop_stops SET status = 'cancelled', decided_at = ? WHERE visit_id = ? AND status = 'waiting'").run(new Date().toISOString(), id);
    const o = v.order_id && db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(v.order_id);
    if (o) {
      // the shop is to be visited again today while the goods are still with the agent;
      // otherwise its order is closed and the goods in the vehicle stay Yangi
      const again = v.day === localDay() && !(firstDoc(v) && dayClosedAfter(db, v.agent_id, firstDoc(v)));
      const veh = db.prepare('SELECT * FROM vehicles WHERE agent_id = ? AND active = 1').get(v.agent_id);
      const free = veh && vehicleFree(db, veh, v.agent_id, { exceptOrder: o.id });
      const lines = db.prepare('SELECT product_id, SUM(qty) q FROM sales_order_lines WHERE order_id = ? GROUP BY product_id').all(o.id);
      const open = 'cancelled_by = NULL, cancelled_at = NULL, cancel_reason = NULL';
      if (!again) db.prepare("UPDATE sales_orders SET status = 'cancelled', cancelled_by = ?, cancelled_at = datetime('now'), cancel_reason = 'Tashrif bekor qilindi' WHERE id = ?").run(by.name, o.id);
      else if (o.load_id && free && lines.every((l) => free(l.product_id).free >= l.q - 0.0005)) db.prepare(`UPDATE sales_orders SET status = 'loaded', ${open} WHERE id = ?`).run(o.id);
      else db.prepare(`UPDATE sales_orders SET status = 'new', load_id = NULL, confirmed_at = NULL, confirmed_by = NULL, ${open} WHERE id = ?`).run(o.id);
    }
    return visitDetail(db, id);
  })();
}
const nextVisitNumber = (db) => (db.prepare('SELECT MAX(number) n FROM sales_visits').get().n ?? 0) + 1;

const docLines = (db, docId) => (docId ? db.prepare(`SELECT l.product_id, p.name AS product, p.unit, l.qty, l.price, ROUND(l.qty * COALESCE(l.price, 0), 2) AS sum
  FROM doc_lines l JOIN products p ON p.id = l.product_id WHERE l.doc_id = ? ORDER BY l.sort, l.id`).all(docId) : []);
export function visitDetail(db, id) {
  const v = db.prepare(`SELECT v.*, c.name AS shop, COALESCE(u.name, u.login) AS agent FROM sales_visits v JOIN customers c ON c.id = v.customer_id
    LEFT JOIN users u ON u.id = v.agent_id WHERE v.id = ?`).get(id);
  if (!v) return null;
  return { ...v, returns: docLines(db, v.return_doc), sale: docLines(db, v.sale_doc), paid: r2(v.paid_cash + v.paid_card + v.paid_bank) };
}
export function listVisits(db, { day, from, to, agentId, customerId } = {}) {
  const where = []; const args = [];
  if (day) { where.push('v.day = ?'); args.push(day); }
  if (from) { where.push('v.day >= ?'); args.push(from); }
  if (to) { where.push('v.day <= ?'); args.push(to); }
  if (agentId) { where.push('v.agent_id = ?'); args.push(Number(agentId)); }
  if (customerId) { where.push('v.customer_id = ?'); args.push(Number(customerId)); }
  return db.prepare(`SELECT v.id FROM sales_visits v ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY v.day DESC, v.id DESC LIMIT 1000`).all(...args).map((r) => visitDetail(db, r.id));
}

// For the agent's phone: the vehicle's stock (clean and expired) and today's visits.
export function agentDay(db, agentId) {
  const day = localDay();
  const v = db.prepare('SELECT * FROM vehicles WHERE agent_id = ? AND active = 1').get(agentId);
  const asObj = (m) => Object.fromEntries(m);
  const stockOf = (wh) => (wh ? Object.fromEntries(db.prepare(`SELECT product_id, ROUND(SUM(qty), 3) q FROM stock_moves WHERE warehouse_id = ? GROUP BY product_id HAVING ABS(SUM(qty)) > 0.0005`).all(wh).map((r) => [r.product_id, r.q])) : {});
  return {
    day,
    vehicle: v ? { id: v.id, name: v.name, plate: v.plate, stock: stockOf(v.warehouse_id), expired: stockOf(v.expired_warehouse_id),
      // kept for shops not visited yet; sent back and waiting: the rest of the stock is Yangi
      band: asObj(vehicleBand(db, agentId)), outgoing: asObj(vehicleOutgoing(db, v.warehouse_id)) } : null,
    visits: listVisits(db, { day, agentId }).filter((x) => x.status !== 'cancelled'),
    open_visits: openVisits(db, { agentId, day }).map((o) => ({ order_id: o.id, customer_id: o.customer_id, shop: o.shop, day: o.delivery_date, status: o.status })),
    skipReasons: SKIP_REASONS,
    cash: r2(db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ?').get(ensureAgentCashbox(db, agentId)).a),
    // today's returns to the warehouse and cash hand-overs (their status), newest first
    returns: listReturns(db, { agentId }).filter((r) => r.status === 'sent' || r.day === day).slice(0, 5),
    handovers: listHandovers(db, { agentId }).filter((h) => h.status === 'sent' || h.day === day).slice(0, 10),
    crates: agentCrates(db, agentId),
  };
}
