// A visit (tashrif, stage 11.4): what the agent does in a shop, in a fixed order —
// 1) returns of expired goods, 2) the sale, 3) the payment (4) the next order is a
// separate request, see orders.js). The phone sends the whole visit at once with
// its own uuid, so a visit made offline is sent later exactly once.
//
// Rules:
// - only the agent's own shops, from the agent's vehicle;
// - returns: per product at most what the shop got at its last sale (everything
//   is taken back at every visit); a shop with no sale in the system yet has no
//   limit (start-up). Returned goods go to the vehicle's "expired" warehouse at the
//   cost and price of that last sale, and always reduce the shop's debt;
// - the sale: the order, changed as needed; more than ordered only from the
//   reserve — never what other shops of today still have to get;
// - money: cash → the agent's cashbox, card / bank → the main cashbox;
// - no visit: a reason; the order moves to the next day or is cancelled.
import { randomUUID } from 'node:crypto';
import { StockError, addIn, getDoc, nextNumber, pnl, productBalance, r3, takeOut } from './stock.js';
import { ensureAgentCashbox, priceFor, shopBalance } from './sales.js';
import { listHandovers, listReturns } from './evening.js';

const fail = (msg) => { throw new StockError(msg); };
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
const localDay = (ms = Date.now()) => new Date(ms + 5 * 3600e3).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const nowIso = () => new Date().toISOString();
const pname = (db, id) => db.prepare('SELECT name FROM products WHERE id = ?').get(id)?.name ?? `#${id}`;

export const SKIP_REASONS = ["Do'kon yopiq", "Egasi yo'q", "Pul yo'q / olmadi", "Vaqt yetmadi", 'Boshqa'];

// The vehicle's warehouse for expired returns (made once, next to the vehicle).
export function expiredWarehouse(db, v) {
  if (v.expired_warehouse_id && db.prepare('SELECT 1 FROM warehouses WHERE id = ?').get(v.expired_warehouse_id)) return v.expired_warehouse_id;
  const id = Number(db.prepare("INSERT INTO warehouses (name, kind, allow_negative, warn_negative) VALUES (?, 'vehicle', 0, 1)").run(`Mashina: ${v.name} (muddati o'tgan)`).lastInsertRowid);
  db.prepare('UPDATE vehicles SET expired_warehouse_id = ? WHERE id = ?').run(id, v.id);
  const keeper = v.agent_id && db.prepare('INSERT OR IGNORE INTO warehouse_keepers (warehouse_id, user_id) VALUES (?, ?)');
  if (keeper) keeper.run(id, v.agent_id);
  return id;
}

// The shop's last sale: per product qty, price and unit cost (null = never sold).
export function lastSale(db, customerId) {
  const d = db.prepare("SELECT id FROM docs WHERE type = 'sale' AND status = 'posted' AND customer_id = ? ORDER BY doc_date DESC, id DESC LIMIT 1").get(customerId);
  if (!d) return null;
  const out = {};
  for (const l of db.prepare('SELECT product_id, qty, price, unit_cost FROM doc_lines WHERE doc_id = ?').all(d.id)) {
    const cur = out[l.product_id] ?? { qty: 0, price: l.price, unit_cost: l.unit_cost };
    cur.qty = r3(cur.qty + l.qty);
    out[l.product_id] = cur;
  }
  return out;
}

// What today's other shops still have to get (orders of shops not visited yet).
function othersPending(db, agentId, day, exceptShop) {
  const rows = db.prepare(`SELECT l.product_id, SUM(l.qty) q FROM sales_orders o JOIN customers c ON c.id = o.customer_id JOIN sales_order_lines l ON l.order_id = o.id
    WHERE o.delivery_date = ? AND c.agent_id = ? AND o.status IN ('new','loaded') AND o.customer_id <> ?
      AND NOT EXISTS (SELECT 1 FROM sales_visits v WHERE v.customer_id = o.customer_id AND v.day = ?) GROUP BY l.product_id`).all(day, agentId, exceptShop, day);
  return Object.fromEntries(rows.map((r) => [r.product_id, r3(r.q)]));
}

function newDoc(db, { uuid, type, fromWh = null, toWh = null, customerId, note, actor, userId, at }) {
  const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, to_wh, customer_id, source, note, created_by, created_by_id)
    VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, 'visit', ?, ?, ?)`).run(uuid, type, nextNumber(db, type), at, fromWh, toWh, customerId, note, actor, userId).lastInsertRowid);
  return getDoc(db, id);
}
const postIt = (db, docId, actor) => db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ? WHERE id = ?").run(actor, nowIso(), docId);
const methodId = (db, name) => db.prepare('SELECT id FROM payment_methods WHERE name = ?').get(name)?.id ?? null;

const qtyLines = (db, lines, what) => {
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

export function saveVisit(db, input, { actor, userId, manager = false }) {
  const b = input ?? {};
  const uuid = String(b.uuid || randomUUID()).slice(0, 80);
  const done = db.prepare('SELECT id FROM sales_visits WHERE uuid = ?').get(uuid);
  if (done) return visitDetail(db, done.id);
  const shop = db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(b.customerId));
  if (!shop) fail("Do'kon topilmadi");
  const agentId = manager && b.agentId ? Number(b.agentId) : userId;
  if (shop.agent_id !== agentId) fail("Bu do'kon sizga biriktirilmagan");
  const today = localDay();
  const day = isDay(b.day) && b.day <= today && b.day >= addDays(today, -3) ? b.day : today;
  if (db.prepare('SELECT 1 FROM sales_visits WHERE customer_id = ? AND day = ?').get(shop.id, day)) fail("Bu do'konga bugun tashrif allaqachon yozilgan");
  const v = db.prepare('SELECT * FROM vehicles WHERE agent_id = ? AND active = 1').get(agentId);
  if (!v) fail('Sizga mashina biriktirilmagan');
  const order = db.prepare("SELECT * FROM sales_orders WHERE customer_id = ? AND delivery_date = ? AND status IN ('new','loaded') ORDER BY id DESC LIMIT 1").get(shop.id, day);
  const at = b.at && !Number.isNaN(Date.parse(b.at)) ? new Date(b.at).toISOString() : nowIso();
  const debtBefore = shopBalance(db, shop.id);

  // ---- no visit
  if (b.skip) {
    const reason = String(b.skipReason ?? '').trim().slice(0, 200);
    if (!reason) fail('Sababini tanlang');
    return db.transaction(() => {
      if (order) {
        if (b.orderAction === 'cancel') db.prepare("UPDATE sales_orders SET status = 'cancelled', cancelled_by = ?, cancelled_at = datetime('now'), cancel_reason = ? WHERE id = ?").run(actor, `Tashrif bo'lmadi: ${reason}`, order.id);
        else {
          const next = addDays(day, 1);
          db.prepare("UPDATE sales_orders SET status = 'new', delivery_date = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?").run(next, actor, order.id);
          db.prepare('UPDATE customers SET next_visit = ? WHERE id = ?').run(next, shop.id);
        }
      }
      const id = Number(db.prepare(`INSERT INTO sales_visits (uuid, number, day, customer_id, agent_id, vehicle_id, order_id, status, skip_reason, debt_before, debt_after, at, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'skipped', ?, ?, ?, ?, ?)`).run(uuid, nextVisitNumber(db), day, shop.id, agentId, v.id, order?.id ?? null, reason, debtBefore, debtBefore, at, actor).lastInsertRowid);
      return visitDetail(db, id);
    })();
  }

  const returns = qtyLines(db, b.returns, 'Qaytarish');
  const sale = qtyLines(db, b.sale, 'Sotuv');
  const pay = { cash: r2(Number(b.payment?.cash) || 0), card: r2(Number(b.payment?.card) || 0), bank: r2(Number(b.payment?.bank) || 0) };
  if (Object.values(pay).some((x) => x < 0)) fail("To'lov summasi noto'g'ri");

  // returns: never more than the last sale
  const last = lastSale(db, shop.id);
  if (last) {
    for (const [pid, q] of returns) {
      const max = last[pid]?.qty ?? 0;
      if (q > max + 0.0005) fail(`Qaytarish: "${pname(db, pid)}" — o'tgan safar ${max} ta sotilgan, undan ko'p qaytarib bo'lmaydi`);
    }
  }
  // the sale: from the vehicle, beyond the order only from the reserve
  const vh = { warehouseId: v.warehouse_id };
  const others = othersPending(db, agentId, day, shop.id);
  const prices = {};
  for (const [pid, q] of sale) {
    const have = productBalance(db, vh, pid);
    const allowed = r3(have - (others[pid] ?? 0));
    if (q > allowed + 0.0005) fail(`Sotuv: "${pname(db, pid)}" — mashinada ${r3(have)}, boshqa do'konlar buyurtmasi ${others[pid] ?? 0}; bu do'konga ko'pi bilan ${Math.max(0, allowed)}`);
    const pr = priceFor(db, pid, { customerId: shop.id });
    if (!pr) fail(`"${pname(db, pid)}": narx belgilanmagan (Savdo → Narxlar)`);
    prices[pid] = pr.price;
  }
  if (!returns.size && !sale.size && !(pay.cash + pay.card + pay.bank > 0)) fail("Tashrifda hech narsa yo'q — qaytarish, sotuv yoki to'lov kiriting (yoki \"Tashrif bo'lmadi\")");

  return db.transaction(() => {
    let returnsSum = 0; let saleSum = 0; let retCost = 0; let saleCost = 0; let returnDoc = null; let saleDoc = null; let payDoc = null;
    if (returns.size) {
      const ew = expiredWarehouse(db, v);
      const d = newDoc(db, { uuid: `${uuid}-r`, type: 'return', toWh: ew, customerId: shop.id, note: `Qaytarish: ${shop.name}`, actor, userId, at });
      const ctx = { doc: d, at, touched: new Set() };
      let i = 0;
      for (const [pid, q] of returns) {
        const ls = last?.[pid];
        const price = ls?.price ?? priceFor(db, pid, { customerId: shop.id })?.price ?? 0;
        const unit = ls?.unit_cost ?? db.prepare('SELECT unit_cost FROM lots WHERE product_id = ? ORDER BY id DESC LIMIT 1').get(pid)?.unit_cost ?? 0;
        const lineId = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, unit_cost, price, meta, sort) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(d.id, pid, q, unit, price, JSON.stringify({ expired: true }), i).lastInsertRowid);
        const lotId = addIn(db, ctx, { productId: pid, h: { warehouseId: ew }, qty: q, cost: r2(q * unit), lineId, kind: 'return', lot: { unitCost: unit, seq: ++i } });
        db.prepare("UPDATE lots SET status = 'expired' WHERE id = ?").run(lotId);
        returnsSum += q * price;
        retCost += q * unit;
      }
      returnsSum = r2(returnsSum);
      pnl(db, ctx, 'sales_revenue', -returnsSum, `Qaytarish: ${shop.name}`);
      pnl(db, ctx, 'cogs', -r2(retCost), `Qaytarish: ${shop.name}`);
      if (returnsSum) db.prepare("INSERT INTO party_entries (party_type, party_id, amount, kind, doc_id, note, at) VALUES ('customer', ?, ?, 'return', ?, ?, ?)").run(shop.id, -returnsSum, d.id, "Muddati o'tgan qaytarish", at);
      postIt(db, d.id, actor);
      returnDoc = d.id;
    }
    if (sale.size) {
      const d = newDoc(db, { uuid: `${uuid}-s`, type: 'sale', fromWh: v.warehouse_id, customerId: shop.id, note: `Sotuv: ${shop.name}`, actor, userId, at });
      const ctx = { doc: d, at, touched: new Set() };
      let i = 0;
      for (const [pid, q] of sale) {
        const lineId = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, price, sort) VALUES (?, ?, ?, ?, ?)').run(d.id, pid, q, prices[pid], i++).lastInsertRowid);
        const cost = takeOut(db, ctx, { productId: pid, h: vh, qty: q, lineId, kind: 'sale' }).reduce((a, t) => a + t.cost, 0);
        db.prepare('UPDATE doc_lines SET unit_cost = ? WHERE id = ?').run(q > 0 ? cost / q : 0, lineId);
        saleSum += q * prices[pid];
        saleCost += cost;
      }
      saleSum = r2(saleSum);
      pnl(db, ctx, 'sales_revenue', saleSum, `Sotuv: ${shop.name}`);
      pnl(db, ctx, 'cogs', r2(saleCost), `Sotuv: ${shop.name}`);
      db.prepare("INSERT INTO party_entries (party_type, party_id, amount, kind, doc_id, note, at) VALUES ('customer', ?, ?, 'sale', ?, ?, ?)").run(shop.id, saleSum, d.id, 'Sotuv', at);
      postIt(db, d.id, actor);
      saleDoc = d.id;
    }
    const paid = r2(pay.cash + pay.card + pay.bank);
    if (paid > 0) {
      const d = newDoc(db, { uuid: `${uuid}-p`, type: 'payment', customerId: shop.id, note: `To'lov: ${shop.name}`, actor, userId, at });
      const agentBox = ensureAgentCashbox(db, agentId);
      const mainBox = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1 AND active = 1 ORDER BY id LIMIT 1').get()?.id;
      const cash = db.prepare('INSERT INTO cash_entries (cashbox_id, amount, method_id, doc_id, kind, note, at) VALUES (?, ?, ?, ?, ?, ?, ?)');
      if (pay.cash > 0) cash.run(agentBox, pay.cash, methodId(db, 'Naqd'), d.id, 'shop_payment', shop.name, at);
      if (pay.card > 0) cash.run(mainBox, pay.card, methodId(db, 'Karta'), d.id, 'shop_payment', shop.name, at);
      if (pay.bank > 0) cash.run(mainBox, pay.bank, methodId(db, "O'tkazma"), d.id, 'shop_payment', shop.name, at);
      db.prepare("INSERT INTO party_entries (party_type, party_id, amount, kind, doc_id, note, at) VALUES ('customer', ?, ?, 'payment', ?, ?, ?)").run(shop.id, -paid, d.id, "To'lov", at);
      db.prepare('UPDATE docs SET meta = ? WHERE id = ?').run(JSON.stringify(pay), d.id);
      postIt(db, d.id, actor);
      payDoc = d.id;
    }
    // the order: delivered in full or in part
    if (order) {
      const ol = db.prepare('SELECT product_id, SUM(qty) q FROM sales_order_lines WHERE order_id = ? GROUP BY product_id').all(order.id);
      const full = ol.every((l) => (sale.get(l.product_id) ?? 0) >= l.q - 0.0005);
      db.prepare('UPDATE sales_orders SET status = ? WHERE id = ?').run(full ? 'delivered' : 'partial', order.id);
    }
    const id = Number(db.prepare(`INSERT INTO sales_visits (uuid, number, day, customer_id, agent_id, vehicle_id, order_id, status, return_doc, sale_doc, pay_doc,
        returns_sum, sale_sum, paid_cash, paid_card, paid_bank, debt_before, debt_after, note, at, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'done', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(uuid, nextVisitNumber(db), day, shop.id, agentId, v.id, order?.id ?? null, returnDoc, saleDoc, payDoc,
      returnsSum, saleSum, pay.cash, pay.card, pay.bank, debtBefore, shopBalance(db, shop.id), b.note ? String(b.note).slice(0, 300) : null, at, actor).lastInsertRowid);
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
  const stockOf = (wh) => (wh ? Object.fromEntries(db.prepare(`SELECT product_id, ROUND(SUM(qty), 3) q FROM stock_moves WHERE warehouse_id = ? GROUP BY product_id HAVING ABS(SUM(qty)) > 0.0005`).all(wh).map((r) => [r.product_id, r.q])) : {});
  return {
    day,
    vehicle: v ? { id: v.id, name: v.name, plate: v.plate, stock: stockOf(v.warehouse_id), expired: stockOf(v.expired_warehouse_id) } : null,
    visits: listVisits(db, { day, agentId }),
    skipReasons: SKIP_REASONS,
    cash: r2(db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ?').get(ensureAgentCashbox(db, agentId)).a),
    // today's returns to the warehouse and cash hand-overs (their status), newest first
    returns: listReturns(db, { agentId }).filter((r) => r.status === 'sent' || r.day === day).slice(0, 5),
    handovers: listHandovers(db, { agentId }).filter((h) => h.status === 'sent' || h.day === day).slice(0, 10),
  };
}
