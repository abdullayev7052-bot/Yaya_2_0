// An agent's ordinary actions in a shop, out of the route (source 'direct'): sale, return,
// payment. (The ordinary order is a plain order, orders.js.) Open to every agent at the start
// and switched off agent by agent (agent_settings.perms). Also here: cancelling one shop
// document, the history of actions, the smart order suggestion and the shops not visited
// for days.
//
// Rules (2026-12-17): the sale only from the vehicle's Yangi goods; the return has no limit,
// but not while the shop's visit of today or an earlier day is open; any sum may be paid.
import { randomUUID } from 'node:crypto';
import { StockError, getDoc, r3 } from './stock.js';
import { agentMay, salesSettings, shopBalance } from './sales.js';
import { isLapsed, openVisits, vehicleFree } from './band.js';
import { cancelShopDoc, payOf, pname, postPayment, postReturn, postSale, qtyLines, salePrices, seenPrices } from './shopdocs.js';
import { cancelBlock, visitBlock, visitDetail } from './visits.js';
import { isLocked } from './orders.js';
import { madeAt } from './agentops.js';

const fail = (msg) => { throw new StockError(msg); };
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
const localDay = (ms = Date.now()) => new Date(ms + 5 * 3600e3).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const json = (s) => { try { return JSON.parse(s || '{}') ?? {}; } catch { return {}; } };
const KINDS = { sale: 'Sotuv', return: 'Qaytarish', payment: "To'lov" };

const docLines = (db, id) => db.prepare(`SELECT l.product_id, p.name AS product, p.unit, l.qty, l.price, ROUND(l.qty * COALESCE(l.price, 0), 2) AS sum
  FROM doc_lines l JOIN products p ON p.id = l.product_id WHERE l.doc_id = ? ORDER BY l.sort, l.id`).all(id);
export function shopDocDetail(db, id) {
  const d = getDoc(db, id);
  if (!d || !['visit', 'direct'].includes(d.source) || !KINDS[d.type]) return null;
  const m = json(d.meta);
  return { id: d.id, kind: d.type, label: KINDS[d.type], number: d.number, source: d.source, status: d.status, at: d.doc_date, day: m.day, customer_id: d.customer_id, agent_id: m.agentId,
    shop: db.prepare('SELECT name FROM customers WHERE id = ?').get(d.customer_id)?.name, sum: m.sum ?? 0, payment: d.type === 'payment' ? { cash: m.cash ?? 0, card: m.card ?? 0, bank: m.bank ?? 0, wait: !!m.wait, rejected: m.rejected ?? null } : null, note: m.note ?? null,
    lines: d.type === 'payment' ? [] : docLines(db, d.id), debt_before: m.debt_before ?? null, debt_after: m.debt_after ?? null,
    cancelled_by: d.cancelled_by ?? null, cancel_reason: d.cancel_reason ?? null };
}

// { uuid, kind: 'sale'|'return'|'payment', customerId, lines | payment, at, note }
export function saveDirect(db, input, { actor, userId, manager = false }) {
  const b = input ?? {};
  const uuid = `${String(b.uuid || randomUUID()).slice(0, 80)}-d`;
  const same = db.prepare("SELECT id FROM docs WHERE uuid = ? AND source = 'direct'").get(uuid);
  if (same) return shopDocDetail(db, same.id);
  const kind = b.kind;
  if (!KINDS[kind]) fail("Amal turi noto'g'ri");
  const shop = db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(b.customerId));
  if (!shop) fail("Do'kon topilmadi");
  const agentId = manager && b.agentId ? Number(b.agentId) : userId;
  if (shop.agent_id !== agentId) fail("Bu do'kon sizga biriktirilmagan");
  if (shop.approval) fail("Bu do'kon hali tasdiqlanmagan");
  if (!manager && !agentMay(db, agentId, kind)) fail(`${KINDS[kind]}: marshrutdan tashqari ruxsatingiz yo'q`);
  const vehicle = db.prepare('SELECT * FROM vehicles WHERE agent_id = ? AND active = 1').get(agentId) ?? null;
  if (!vehicle && kind !== 'payment') fail('Sizga mashina biriktirilmagan');
  const at = new Date(madeAt(b.at)).toISOString();
  const c = { source: 'direct', shop, vehicle, agentId, actor, userId, at, day: localDay(Date.parse(at)), seen: seenPrices(b.lines) };
  const before = shopBalance(db, shop.id);
  let post;
  if (kind === 'payment') {
    const pay = payOf({ ...b.payment, note: b.payment?.note ?? b.note });
    if (!(pay.sum > 0)) fail('Summani kiriting');
    post = () => postPayment(db, c, uuid, pay);
  } else {
    const lines = qtyLines(db, b.lines, KINDS[kind]);
    if (!lines.size) fail('Mahsulot va miqdor kiriting');
    if (kind === 'return') {
      const open = openVisits(db, { customerId: shop.id, day: c.day });
      if (open.length) fail(`Bu do'konda ochiq tashrif bor (${open[0].delivery_date.split('-').reverse().join('.')}) — qaytarishni shu tashrifda qiling`);
      post = () => postReturn(db, c, uuid, lines);
    } else {
      const free = vehicleFree(db, vehicle, agentId);
      for (const [pid, q] of lines) {
        const f = free(pid);
        if (q > f.free + 0.0005) fail(`Sotuv: "${pname(db, pid)}" — mashinada ${f.have}, buyurtmalarga band ${f.band}; sotish mumkin: ${f.free}`);
      }
      const prices = salePrices(db, shop.id, lines, c.seen);
      post = () => postSale(db, c, uuid, lines, prices);
    }
  }
  return db.transaction(() => {
    const d = post();
    const meta = { ...json(getDoc(db, d.id).meta), debt_before: before, debt_after: shopBalance(db, shop.id) };
    db.prepare('UPDATE docs SET meta = ?, note = COALESCE(?, note) WHERE id = ?').run(JSON.stringify(meta), b.note ? String(b.note).slice(0, 300) : null, d.id);
    return shopDocDetail(db, d.id);
  })();
}

// ---------------------------------------------------------------- cancelling one document
const PERM = { sale: 'sale_cancel', return: 'return_cancel', payment: 'payment_cancel' };
const visitOf = (db, d) => (d.source === 'visit' ? db.prepare("SELECT * FROM sales_visits WHERE (return_doc = ? OR sale_doc = ? OR pay_doc = ?)").get(d.id, d.id, d.id) : null);
const docBlock = (db, d, visit, by) => cancelBlock(db, { agentId: visit?.agent_id ?? json(d.meta).agentId, docId: d.id, perm: PERM[d.type], visit: d.type === 'payment' ? null : visit }, by);
export function cancelAction(db, id, reason, by) {
  const d = getDoc(db, id);
  if (!d || !['visit', 'direct'].includes(d.source) || !KINDS[d.type]) fail('Amal topilmadi');
  if (d.status === 'cancelled') return shopDocDetail(db, id);
  const why = String(reason ?? '').trim().slice(0, 200);
  if (!why) fail('Bekor qilish sababini yozing');
  const visit = visitOf(db, d);
  const block = docBlock(db, d, visit, by);
  if (block) fail(block);
  return db.transaction(() => {
    cancelShopDoc(db, d, { agentId: visit?.agent_id ?? json(d.meta).agentId, actor: by.name, reason: why, leader: by.manager });
    if (visit) {
      const set = { sale: 'sale_doc = NULL, sale_sum = 0', return: 'return_doc = NULL, returns_sum = 0', payment: 'pay_doc = NULL, paid_cash = 0, paid_card = 0, paid_bank = 0' }[d.type];
      db.prepare(`UPDATE sales_visits SET ${set}, debt_after = ? WHERE id = ?`).run(shopBalance(db, visit.customer_id), visit.id);
      if (d.type === 'sale' && visit.order_id) db.prepare("UPDATE sales_orders SET status = 'partial' WHERE id = ? AND status = 'delivered'").run(visit.order_id);
    }
    return shopDocDetail(db, id);
  })();
}

// ---------------------------------------------------------------- the history of actions
// Visits, ordinary actions and orders, newest first; block = why it cannot be cancelled now
// by this person (null = may). The agent does not see which actions were ordinary.
export function actionHistory(db, { agentId, customerId, from, to, limit = 300 } = {}, by) {
  const a = isDay(from) ? from : addDays(localDay(), -30); const z = isDay(to) ? to : localDay();
  const rows = [];
  const vw = ['day BETWEEN ? AND ?']; const va = [a, z];
  if (agentId) { vw.push('agent_id = ?'); va.push(Number(agentId)); }
  if (customerId) { vw.push('customer_id = ?'); va.push(Number(customerId)); }
  for (const v of db.prepare(`SELECT * FROM sales_visits WHERE ${vw.join(' AND ')} ORDER BY id DESC LIMIT ?`).all(...va, limit)) {
    const d = visitDetail(db, v.id);
    rows.push({ kind: 'visit', id: v.id, at: v.at, day: v.day, customer_id: v.customer_id, shop: d.shop, agent: d.agent, status: v.status, skip_reason: v.skip_reason, sale_sum: v.sale_sum, returns_sum: v.returns_sum, paid: d.paid,
      cancel_reason: v.cancel_reason ?? null, block: v.status === 'cancelled' ? 'Bekor qilingan' : visitBlock(db, v, by),
      docs: v.status === 'cancelled' ? [] : [v.return_doc, v.sale_doc, v.pay_doc].filter(Boolean).map((id) => ({ ...shopDocDetail(db, id), block: docBlock(db, getDoc(db, id), v, by) })) });
  }
  const dw = ["source = 'direct'", "json_extract(meta, '$.day') BETWEEN ? AND ?"]; const da = [a, z];
  if (agentId) { dw.push("json_extract(meta, '$.agentId') = ?"); da.push(Number(agentId)); }
  if (customerId) { dw.push('customer_id = ?'); da.push(Number(customerId)); }
  for (const d of db.prepare(`SELECT * FROM docs WHERE ${dw.join(' AND ')} ORDER BY id DESC LIMIT ?`).all(...da, limit)) rows.push({ ...shopDocDetail(db, d.id), block: d.status === 'cancelled' ? 'Bekor qilingan' : docBlock(db, d, null, by) });
  const ow = ["date(o.created_at, '+5 hours') BETWEEN ? AND ?"]; const oa = [a, z];
  if (agentId) { ow.push('o.agent_id = ?'); oa.push(Number(agentId)); }
  if (customerId) { ow.push('o.customer_id = ?'); oa.push(Number(customerId)); }
  for (const o of db.prepare(`SELECT o.*, c.name AS shop FROM sales_orders o JOIN customers c ON c.id = o.customer_id WHERE ${ow.join(' AND ')} ORDER BY o.id DESC LIMIT ?`).all(...oa, limit)) {
    const why = o.status !== 'new' || o.load_id ? 'Buyurtma yuklangan yoki yopilgan' : isLapsed(db, o.id) ? "Sanasi o'tib ketgan, arxivda" : by.manager ? null : o.confirmed_at ? 'Buyurtma tasdiqlangan' : isLocked(db, o.delivery_date) ? "Muddati o'tgan" : !agentMay(db, by.id, 'order_cancel') ? "Ruxsat yo'q" : null;
    rows.push({ kind: 'order', id: o.id, number: o.number, at: new Date(`${o.created_at.replace(' ', 'T')}Z`).toISOString(), day: o.delivery_date, customer_id: o.customer_id, shop: o.shop, status: o.status, confirmed: !!o.confirmed_at,
      lines: db.prepare('SELECT l.product_id, p.name AS product, p.unit, l.qty FROM sales_order_lines l JOIN products p ON p.id = l.product_id WHERE l.order_id = ? ORDER BY l.sort, l.id').all(o.id), block: why });
  }
  rows.sort((x, y) => String(y.at).localeCompare(String(x.at)));
  if (!by.manager) for (const r of rows) { delete r.source; for (const d of r.docs ?? []) delete d.source; }
  return rows.slice(0, limit);
}

// ---------------------------------------------------------------- the smart suggestion
// Per product: the average sale of the last N visits (setting suggest_visits) less what came
// back at the last visit. Only visits count, never the ordinary actions. null = switched off
// or no visit yet.
export function suggestFor(db, customerId) {
  const s = salesSettings(db);
  if (!s.suggest_on) return null;
  const visits = db.prepare("SELECT return_doc, sale_doc FROM sales_visits WHERE customer_id = ? AND status = 'done' ORDER BY day DESC, id DESC LIMIT ?").all(customerId, s.suggest_visits);
  if (!visits.length) return null;
  const qty = (id) => (id ? db.prepare('SELECT product_id, SUM(qty) q FROM doc_lines WHERE doc_id = ? GROUP BY product_id').all(id) : []);
  const sold = new Map();
  for (const v of visits) for (const l of qty(v.sale_doc)) sold.set(l.product_id, (sold.get(l.product_id) ?? 0) + l.q);
  const back = new Map(qty(visits[0].return_doc).map((l) => [l.product_id, l.q]));
  const unit = db.prepare('SELECT unit FROM products WHERE id = ?');
  return Object.fromEntries([...sold].map(([pid, q]) => {
    const x = Math.max(0, q / visits.length - (back.get(pid) ?? 0));
    return [pid, unit.get(pid)?.unit === 'dona' ? Math.round(x) : r3(x)];
  }).filter(([, q]) => q > 0));
}

// ---------------------------------------------------------------- shops not visited for days
export function unvisitedShops(db, { days = 3, agentId } = {}) {
  const n = Number(days);
  if (!Number.isInteger(n) || n < 1 || n > 365) fail("Kunlar soni noto'g'ri");
  const today = localDay();
  const where = ['c.active = 1', 'c.agent_id IS NOT NULL']; const args = [];
  if (agentId) { where.push('c.agent_id = ?'); args.push(Number(agentId)); }
  const rows = db.prepare(`SELECT c.id, c.name AS shop, c.region, c.phone, c.agent_id, COALESCE(u.name, u.login) AS agent, date(c.created_at, '+5 hours') AS added,
      (SELECT MAX(day) FROM sales_visits v WHERE v.customer_id = c.id AND v.status = 'done') AS last_visit,
      (SELECT MIN(delivery_date) FROM sales_orders o WHERE o.customer_id = c.id AND o.status IN ('new','loaded')) AS next_order
    FROM customers c LEFT JOIN users u ON u.id = c.agent_id WHERE ${where.join(' AND ')}`).all(...args).map((r) => {
    const since = r.last_visit ?? r.added;
    return { ...r, days: since ? Math.round((Date.parse(today) - Date.parse(since)) / 864e5) : null, balance: r2(shopBalance(db, r.id)) };
  }).filter((r) => r.days == null || r.days >= n).sort((a, b) => Number(!!a.last_visit) - Number(!!b.last_visit) || b.days - a.days);
  return { today, days: n, rows };
}
