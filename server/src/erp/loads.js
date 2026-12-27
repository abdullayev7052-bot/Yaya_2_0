// Loading (stage 11.3): in the morning the storekeeper loads an agent's vehicle —
// the orders of today's shops plus a reserve (zaxira) — and prints a receipt per
// shop and one summary for the agent. Accepting it is the company's sale to the agent at
// the 1-narx (agentacc.js): Ombor → Mashina. Nothing moves until the agent accepts on the phone; the agent
// accepts or rejects the whole load (no "difference" is typed in) — after a
// rejection the storekeeper fixes it and sends a new load.
//
// Only confirmed orders are loaded (orders.js, Tasdiqlash), each in full; the reserve comes
// from the warehouse's free goods — never what other confirmed orders keep.
//
// A load is one transfer document per source warehouse (each product's own
// warehouse — where it really is); its status follows its documents.
import { randomUUID } from 'node:crypto';
import { crateCount } from './crates.js';
import { StockError, cancelDocTx, createDoc, getDoc, placeOf, postDoc, productBalance, r3, rejectDoc } from './stock.js';
import { getSetting, setSetting } from '../settings.js';
import { agentIds, priceFor, salesSettings, shopBalance } from './sales.js';
import { boxOf, boxText } from './box.js';
import { IN_LOAD, freeStock, inLoad, warehouseBand } from './band.js';
import { bookAgentDoc, needPrice1, price1 } from './agentacc.js';

const fail = (msg) => { throw new StockError(msg); };
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
export const localDay = (ms = Date.now()) => new Date(ms + 5 * 3600e3).toISOString().slice(0, 10);
const r2 = (n) => Math.round(n * 100) / 100;
const json = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

const agentVehicle = (db, agentId) => db.prepare('SELECT * FROM vehicles WHERE agent_id = ? AND active = 1').get(agentId);

// ---------------------------------------------------------------- the loading sheet
// Today's shops of an agent (orders delivered on `day`), each with its order, sum
// at its price and its debt; totals per product with what is already loaded, and
// the stock in each product's warehouse.
export function loadingSheet(db, { day, agentId }) {
  if (!isDay(day)) fail("Sana noto'g'ri");
  const agent = db.prepare('SELECT id, COALESCE(name, login) AS name FROM users WHERE id = ?').get(agentId);
  if (!agent) fail('Agent topilmadi');
  const vehicle = agentVehicle(db, agentId) ?? null;
  const orders = db.prepare(`SELECT o.id, o.number, o.status, o.confirmed_at, o.customer_id, c.name AS shop, c.owner, c.phone, c.address, c.region
    FROM sales_orders o JOIN customers c ON c.id = o.customer_id
    WHERE o.delivery_date = ? AND c.agent_id = ? AND o.status <> 'cancelled' ORDER BY c.name`).all(day, agentId);
  const shops = orders.map((o) => {
    const lines = db.prepare(`SELECT l.product_id, p.name AS product, p.unit, l.qty FROM sales_order_lines l JOIN products p ON p.id = l.product_id
      WHERE l.order_id = ? ORDER BY l.sort, l.id`).all(o.id).map((l) => {
      const pr = priceFor(db, l.product_id, { customerId: o.customer_id });
      return { ...l, price: pr?.price ?? null, sum: pr ? r2(pr.price * l.qty) : null };
    });
    return { ...o, confirmed: !!o.confirmed_at, in_load: inLoad(db, o.id), lines, total_qty: r3(lines.reduce((a, l) => a + l.qty, 0)), total_sum: r2(lines.reduce((a, l) => a + (l.sum ?? 0), 0)),
      no_price: lines.filter((l) => l.price == null).map((l) => l.product), debt: shopBalance(db, o.customer_id) };
  });
  const loads = listLoads(db, { day, agentId });
  const loaded = new Map();
  for (const ld of loads.filter((x) => x.status === 'sent' || x.status === 'accepted')) {
    for (const l of ld.lines) loaded.set(l.product_id, r3((loaded.get(l.product_id) ?? 0) + l.qty));
  }
  const tot = new Map();
  for (const sh of shops.filter((x) => x.confirmed || x.status !== 'new')) for (const l of sh.lines) {
    const t = tot.get(l.product_id) ?? { product_id: l.product_id, product: l.product, unit: l.unit, order_qty: 0, left: 0 };
    t.order_qty = r3(t.order_qty + l.qty);
    if (sh.status === 'new' && !sh.in_load) t.left = r3(t.left + l.qty);
    tot.set(l.product_id, t);
  }
  for (const [pid, q] of loaded) if (!tot.has(pid)) {
    const p = db.prepare('SELECT name, unit FROM products WHERE id = ?').get(pid);
    tot.set(pid, { product_id: pid, product: p.name, unit: p.unit, order_qty: 0, left: 0 });
  }
  const bx = boxOf(db);
  const free = freeStock(db);
  const totals = [...tot.values()].map((t) => {
    const wh = placeOf(db, t.product_id);
    return { ...t, box: bx(db.prepare('SELECT box_qty FROM products WHERE id = ?').get(t.product_id)?.box_qty), loaded: loaded.get(t.product_id) ?? 0,
      warehouse_id: wh, stock: wh ? r3(productBalance(db, { warehouseId: wh }, t.product_id)) : null, free: Math.max(0, free(t.product_id)) };
  }).sort((a, b) => a.product.localeCompare(b.product));
  return { day, agent, receipts: !!salesSettings(db).load_receipts, vehicle: vehicle && { id: vehicle.id, name: vehicle.name, plate: vehicle.plate }, shops, waiting: shops.filter((x) => x.status === 'new' && !x.confirmed).length, totals, loads };
}

// Every agent with orders (or loads) on a day: for the storekeeper's list.
export function loadingDay(db, day) {
  const rows = db.prepare(`SELECT c.agent_id AS id, COALESCE(u.name, u.login) AS name, COUNT(DISTINCT o.id) AS shops, ROUND(SUM(l.qty), 3) AS qty,
      COUNT(DISTINCT CASE WHEN o.status = 'new' AND o.confirmed_at IS NULL THEN o.id END) AS unconfirmed,
      COUNT(DISTINCT CASE WHEN o.status = 'new' AND o.confirmed_at IS NOT NULL AND NOT ${IN_LOAD} THEN o.id END) AS to_load
    FROM sales_orders o JOIN customers c ON c.id = o.customer_id JOIN sales_order_lines l ON l.order_id = o.id LEFT JOIN users u ON u.id = c.agent_id
    WHERE o.delivery_date = ? AND o.status <> 'cancelled' AND c.agent_id IS NOT NULL GROUP BY c.agent_id`).all(day);
  const ids = new Set(rows.map((r) => r.id));
  // every agent, also with no order or vehicle: a load may be only a reserve
  for (const id of new Set([...db.prepare('SELECT DISTINCT agent_id AS id FROM sales_loads WHERE day = ?').all(day).map((r) => r.id), ...agentIds(db)])) {
    const r = { id };
    if (!ids.has(r.id)) rows.push({ id: r.id, name: db.prepare('SELECT COALESCE(name, login) n FROM users WHERE id = ?').get(r.id)?.n, shops: 0, qty: 0, unconfirmed: 0, to_load: 0 });
  }
  return rows.map((r) => {
    const loads = listLoads(db, { day, agentId: r.id });
    const v = agentVehicle(db, r.id);
    return { ...r, vehicle: v ? v.name : null, loads: loads.length, accepted: loads.filter((x) => x.status === 'accepted').length,
      waiting: loads.filter((x) => x.status === 'sent').length, rejected: loads.filter((x) => x.status === 'rejected').length };
  }).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
}

// ---------------------------------------------------------------- loads
function loadStatus(db, docIds, stored) {
  if (stored === 'cancelled') return 'cancelled';
  const st = docIds.map((id) => getDoc(db, id)?.status);
  if (st.length && st.every((s) => s === 'posted')) return 'accepted';
  if (st.some((s) => s === 'rejected')) return 'rejected';
  if (st.some((s) => s === 'cancelled')) return 'cancelled';
  return 'sent';
}
function loadRow(db, l) {
  const docIds = json(l.doc_ids, []);
  const lines = db.prepare(`SELECT x.product_id, p.name AS product, p.unit, x.qty, x.order_qty, x.reserve_qty FROM sales_load_lines x JOIN products p ON p.id = x.product_id
    WHERE x.load_id = ? ORDER BY p.name`).all(l.id);
  const docs = docIds.map((id) => getDoc(db, id)).filter(Boolean);
  // at the 1-narx: what it was sold at once accepted, else the agent's price now
  const sold = new Map(db.prepare('SELECT product_id, MAX(price) p FROM doc_lines WHERE doc_id IN (SELECT value FROM json_each(?)) GROUP BY product_id').all(JSON.stringify(docIds)).map((x) => [x.product_id, x.p]));
  for (const x of lines) { x.price1 = sold.get(x.product_id) ?? price1(db, l.agent_id, x.product_id); x.sum1 = x.price1 == null ? null : r2(x.price1 * x.qty); }
  return { ...l, doc_ids: docIds, status: loadStatus(db, docIds, l.status), lines, sum1: r2(lines.reduce((a, x) => a + (x.sum1 ?? 0), 0)), total: r3(lines.reduce((a, x) => a + x.qty, 0)),
    reject_reason: docs.find((d) => d.reject_reason)?.reject_reason ?? l.reject_reason ?? null,
    accepted_at: docs.length && docs.every((d) => d.status === 'posted') ? docs.map((d) => d.posted_at).sort().pop() : null };
}
export function listLoads(db, { day, agentId, status } = {}) {
  const where = []; const args = [];
  if (day) { where.push('l.day = ?'); args.push(day); }
  if (agentId) { where.push('l.agent_id = ?'); args.push(Number(agentId)); }
  const rows = db.prepare(`SELECT l.*, COALESCE(u.name, u.login) AS agent, v.name AS vehicle FROM sales_loads l LEFT JOIN users u ON u.id = l.agent_id
    LEFT JOIN vehicles v ON v.id = l.vehicle_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY l.id DESC LIMIT 500`).all(...args).map((l) => loadRow(db, l));
  return status ? rows.filter((r) => r.status === status) : rows;
}
export const loadDetail = (db, id) => { const l = db.prepare(`SELECT l.*, COALESCE(u.name, u.login) AS agent, v.name AS vehicle FROM sales_loads l
  LEFT JOIN users u ON u.id = l.agent_id LEFT JOIN vehicles v ON v.id = l.vehicle_id WHERE l.id = ?`).get(id); return l ? loadRow(db, l) : null; };

// Send a load: lines [{productId, orderQty, reserveQty}] → transfers to the vehicle; crates:
// how many crates go with it (required, 0 allowed) — accepted or rejected with the goods.
export function sendLoad(db, input, { actor, userId }) {
  const b = input ?? {};
  const uuid = String(b.uuid || randomUUID()).slice(0, 80);
  const same = db.prepare('SELECT id FROM sales_loads WHERE uuid = ?').get(uuid);
  if (same) return loadDetail(db, same.id);
  const day = isDay(b.day) ? b.day : localDay();
  const agentId = Number(b.agentId);
  const crates = crateCount(b.crates);
  const v = agentVehicle(db, agentId);
  if (!v) fail("Agentga mashina biriktirilmagan (Savdo → Mashinalar)");
  const lines = new Map();
  for (const l of Array.isArray(b.lines) ? b.lines : []) {
    const pid = Number(l?.productId);
    const p = db.prepare("SELECT id, name, kind, for_sale FROM products WHERE id = ? AND kind <> 'milk'").get(pid);
    if (!p) fail('Mahsulot topilmadi');
    const oq = r3(Number(l.orderQty) || 0); const rq = r3(Number(l.reserveQty) || 0);
    if (oq < 0 || rq < 0) fail(`"${p.name}": miqdor noto'g'ri`);
    if (oq + rq <= 0) continue;
    const cur = lines.get(pid) ?? { productId: pid, name: p.name, orderQty: 0, reserveQty: 0 };
    cur.orderQty = r3(cur.orderQty + oq); cur.reserveQty = r3(cur.reserveQty + rq);
    lines.set(pid, cur);
  }
  if (!lines.size) fail('Kamida bitta mahsulot kiriting');
  for (const pid of lines.keys()) needPrice1(db, agentId, pid);
  // the order part is exactly the day's confirmed orders not loaded yet (or none: only a reserve)
  const orders = [...lines.values()].some((l) => l.orderQty > 0) ? db.prepare(`SELECT o.id FROM sales_orders o JOIN customers c ON c.id = o.customer_id
    WHERE o.delivery_date = ? AND c.agent_id = ? AND o.status = 'new' AND o.confirmed_at IS NOT NULL`).all(day, agentId).map((o) => o.id).filter((id) => !inLoad(db, id)) : [];
  if (day < localDay() && [...lines.values()].some((l) => l.orderQty > 0)) fail("Sanasi o'tib ketgan buyurtmalar yuklanmaydi");
  const need = new Map(db.prepare('SELECT product_id, SUM(qty) q FROM sales_order_lines WHERE order_id IN (SELECT value FROM json_each(?)) GROUP BY product_id').all(JSON.stringify(orders)).map((r) => [r.product_id, r3(r.q)]));
  for (const pid of new Set([...lines.keys(), ...need.keys()])) {
    const got = lines.get(pid)?.orderQty ?? 0; const want = need.get(pid) ?? 0;
    if (Math.abs(got - want) > 0.0005) fail(`"${db.prepare('SELECT name FROM products WHERE id = ?').get(pid).name}": tasdiqlangan buyurtmalar bo'yicha ${want}, yuklamada ${got}. Miqdorni buyurtmaning o'zida o'zgartiring`);
  }
  const free = freeStock(db, { except: orders }); const band = warehouseBand(db, { except: orders });
  // each product leaves its own warehouse; a vehicle never takes what is not there, also
  // from a warehouse that may go below zero
  const groups = new Map();
  const short = [];
  for (const l of lines.values()) {
    const wh = Number(b.fromWarehouseId) || placeOf(db, l.productId);
    if (!wh) fail(`"${l.name}": qaysi ombordan olinishi topilmadi`);
    const qty = r3(l.orderQty + l.reserveQty);
    const have = productBalance(db, { warehouseId: wh }, l.productId);
    if (have < qty - 0.0005) short.push(`${l.name}: bor ${r3(have)}, kerak ${qty}`);
    else if (wh === placeOf(db, l.productId) && band.get(l.productId) > 0 && free(l.productId) < qty - 0.0005) short.push(`${l.name}: ${band.get(l.productId)} boshqa buyurtmalarga band, bo'sh ${Math.max(0, free(l.productId))}, kerak ${qty}`);
    if (!groups.has(wh)) groups.set(wh, []);
    groups.get(wh).push({ productId: l.productId, qty });
  }
  if (short.length) fail(`Omborda yetarli emas — ${short.join('; ')}`);
  return db.transaction(() => {
    const number = (db.prepare('SELECT MAX(number) n FROM sales_loads').get().n ?? 0) + 1;
    const id = Number(db.prepare(`INSERT INTO sales_loads (uuid, number, day, agent_id, vehicle_id, status, note, crates, created_by, created_by_id)
      VALUES (?, ?, ?, ?, ?, 'sent', ?, ?, ?, ?)`).run(uuid, number, day, agentId, v.id, b.note ? String(b.note).slice(0, 300) : null, crates, actor, userId ?? null).lastInsertRowid);
    const docIds = [];
    let i = 0;
    for (const [wh, ls] of groups) {
      const d = createDoc(db, { type: 'transfer', uuid: `${uuid}-${i++}`, from: { warehouseId: wh }, to: { warehouseId: v.warehouse_id }, lines: ls,
        note: `Yuklama №${number}: ${db.prepare('SELECT COALESCE(name, login) n FROM users WHERE id = ?').get(agentId).n} (${v.name}) · savat ${crates} ta` }, { actor, userId });
      db.prepare("UPDATE docs SET source = 'load', meta = ? WHERE id = ?").run(JSON.stringify({ loadId: id }), d.id);
      docIds.push(d.id);
    }
    db.prepare('UPDATE sales_loads SET doc_ids = ? WHERE id = ?').run(JSON.stringify(docIds), id);
    const ins = db.prepare('INSERT INTO sales_load_lines (load_id, product_id, qty, order_qty, reserve_qty) VALUES (?, ?, ?, ?, ?)');
    for (const l of lines.values()) ins.run(id, l.productId, r3(l.orderQty + l.reserveQty), l.orderQty, l.reserveQty);
    const mark = db.prepare('UPDATE sales_orders SET load_id = ? WHERE id = ?');
    for (const o of orders) mark.run(id, o);
    return loadDetail(db, id);
  })();
}

// The agent accepts the whole load: goods move into the vehicle; its orders become
// "yuklandi" and keep their goods there, the reserve is Yangi.
export function acceptLoad(db, id, { actor, userId, manager = false }) {
  const l = loadDetail(db, id);
  if (!l) fail('Yuklama topilmadi');
  if (!manager && l.agent_id !== userId) fail('Bu yuklama sizga emas');
  if (l.status === 'accepted') return l;
  if (l.status !== 'sent') fail('Yuklama yopilgan');
  db.transaction(() => {
    for (const did of l.doc_ids) if (getDoc(db, did).status === 'sent') {
      postDoc(db, did, actor);
      bookAgentDoc(db, did, l.agent_id, 'sale', { kind: 'load', note: `Yuklama №${l.number}` });
    }
    db.prepare("UPDATE sales_orders SET status = 'loaded' WHERE status = 'new' AND load_id = ?").run(id);
    db.prepare("UPDATE sales_loads SET status = 'accepted', accepted_at = datetime('now') WHERE id = ?").run(id);
  })();
  return loadDetail(db, id);
}
export function rejectLoad(db, id, reason, { actor, userId, manager = false }) {
  const l = loadDetail(db, id);
  if (!l) fail('Yuklama topilmadi');
  if (!manager && l.agent_id !== userId) fail('Bu yuklama sizga emas');
  if (l.status !== 'sent') fail('Faqat qabul kutayotgan yuklamani rad etish mumkin');
  const why = String(reason ?? '').trim() || 'Agent rad etdi';
  db.transaction(() => {
    for (const did of l.doc_ids) if (getDoc(db, did).status === 'sent') rejectDoc(db, did, actor, why);
    db.prepare("UPDATE sales_loads SET status = 'rejected', reject_reason = ? WHERE id = ?").run(why.slice(0, 300), id);
    db.prepare("UPDATE sales_orders SET load_id = NULL WHERE status = 'new' AND load_id = ?").run(id);
  })();
  return loadDetail(db, id);
}
// The storekeeper takes back a load not yet accepted (e.g. to fix and resend).
export function cancelLoad(db, id, reason, { actor }) {
  const l = loadDetail(db, id);
  if (!l) fail('Yuklama topilmadi');
  if (l.status !== 'sent') fail('Faqat qabul kutayotgan yuklamani bekor qilish mumkin');
  db.transaction(() => {
    for (const did of l.doc_ids) { const d = getDoc(db, did); if (d.status === 'sent') cancelDocTx(db, d, actor, reason || 'Yuklama bekor qilindi'); }
    db.prepare("UPDATE sales_loads SET status = 'cancelled', reject_reason = ? WHERE id = ?").run(reason ? String(reason).slice(0, 300) : null, id);
    db.prepare("UPDATE sales_orders SET load_id = NULL WHERE status = 'new' AND load_id = ?").run(id);
  })();
  return loadDetail(db, id);
}
// Loads waiting for this agent.
export const agentLoads = (db, agentId) => listLoads(db, { agentId }).filter((l) => l.status === 'sent' || l.day === localDay());

// ---------------------------------------------------------------- receipts (80 mm)
// The layout is a list of rows that can be reordered and switched off (Savdo
// sozlamalari → Chek sozlamalari). Receipts are HTML made here; the panel and the
// monoblock print them as they are.
export const RECEIPT_ROWS = {
  logo: 'Logo', company: 'Kompaniya nomi', header: 'Yuqori matn', title: 'Chek turi', number: 'Raqami', datetime: 'Sana va vaqt',
  agent: 'Agent', vehicle: 'Mashina', shop: "Do'kon", contact: "Do'kon egasi va telefoni", address: 'Manzil',
  items: 'Mahsulotlar (nomi, miqdori, narxi, summasi)', total: 'Jami', debt_before: 'Oldingi qarz', debt_after: 'Keyingi qarz',
  payment: "To'lov (qo'lda yoziladi)", signature: 'Imzo uchun joy', footer: 'Pastki matn',
};
const DEFAULT_RECEIPT = { width: 80, fontSize: 12, header: '', footer: 'Xaridingiz uchun rahmat!', rows: Object.keys(RECEIPT_ROWS).map((key) => ({ key, on: true })) };
export function receiptSettings(db) {
  const s = json(getSetting(db, 'sales_receipt'), {});
  const rows = (Array.isArray(s.rows) ? s.rows : []).filter((r) => RECEIPT_ROWS[r?.key]).map((r) => ({ key: r.key, on: r.on !== false }));
  for (const k of Object.keys(RECEIPT_ROWS)) if (!rows.some((r) => r.key === k)) rows.push({ key: k, on: true });
  return { ...DEFAULT_RECEIPT, ...s, rows };
}
export function saveReceiptSettings(db, b) {
  const cur = receiptSettings(db);
  const width = b.width === undefined ? cur.width : Number(b.width);
  const fontSize = b.fontSize === undefined ? cur.fontSize : Number(b.fontSize);
  if (![58, 80].includes(width)) fail('Chek eni 58 yoki 80 mm');
  if (!(fontSize >= 8 && fontSize <= 18)) fail("Shrift o'lchami 8–18");
  const rows = Array.isArray(b.rows) ? b.rows.filter((r) => RECEIPT_ROWS[r?.key]).map((r) => ({ key: r.key, on: r.on !== false })) : cur.rows;
  const next = { width, fontSize, header: b.header === undefined ? cur.header : String(b.header ?? '').slice(0, 300), footer: b.footer === undefined ? cur.footer : String(b.footer ?? '').slice(0, 300), rows };
  setSetting(db, 'sales_receipt', JSON.stringify(next));
  return receiptSettings(db);
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = (n, d = 0) => (n == null ? '—' : Number(n).toLocaleString('ru-RU', { maximumFractionDigits: d, minimumFractionDigits: 0 }).replace(/ /g, ' '));
const nowLocal = () => new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const dmy = (d) => (d ? d.split('-').reverse().join('.') : '');

// One receipt: data = { title, number, day, agent, vehicle, shop, items[], total, debtBefore, debtAfter, summary }
function receiptBody(db, cfg, data) {
  const company = getSetting(db, 'company_name') || '';
  const logo = db.prepare("SELECT 1 FROM files WHERE key = 'logo'").get();
  const kv = (k, v) => `<div class="kv"><span>${esc(k)}</span><b>${v}</b></div>`;
  const parts = {
    logo: () => (logo ? `<div class="c"><img src="/api/public/logo.png" alt=""></div>` : ''),
    company: () => (company ? `<div class="c big">${esc(company)}</div>` : ''),
    header: () => (cfg.header ? `<div class="c">${esc(cfg.header)}</div>` : ''),
    title: () => `<div class="c title">${esc(data.title)}</div>`,
    number: () => (data.number ? kv('№', esc(data.number)) : ''),
    datetime: () => kv('Sana', `${dmy(data.day)} · chop: ${esc(nowLocal())}`),
    agent: () => (data.agent ? kv(data.agentLabel ?? 'Agent', esc(data.agent)) : ''),
    vehicle: () => (data.vehicle ? kv('Mashina', esc(data.vehicle)) : ''),
    shop: () => (data.shop ? kv(data.shopLabel ?? "Do'kon", esc(data.shop.name)) : ''),
    contact: () => (data.shop && (data.shop.owner || data.shop.phone) ? kv(data.shopLabel ? 'Telefon' : 'Egasi', esc([data.shop.owner, data.shop.phone].filter(Boolean).join(', '))) : ''),
    address: () => (data.shop?.address ? `<div class="sm">${esc(data.shop.address)}</div>` : ''),
    items: () => { const bx = boxOf(db); const boxes = new Map(db.prepare('SELECT id, box_qty FROM products WHERE box_qty IS NOT NULL').all().map((p) => [p.id, bx(p.box_qty)]));
      const q = (i) => (boxes.get(i.productId) ? esc(boxText(i.qty, boxes.get(i.productId))) : num(i.qty, 3));
      return `<table><thead><tr><th>Mahsulot</th><th class="r">Soni</th>${data.summary ? '' : '<th class="r">Narx</th><th class="r">Summa</th>'}</tr></thead><tbody>
      ${data.items.map((i) => `<tr><td>${esc(i.name)}</td><td class="r">${q(i)}</td>${data.summary ? '' : `<td class="r">${num(i.price)}</td><td class="r">${num(i.sum)}</td>`}</tr>`).join('')}</tbody></table>`; },
    total: () => kv('Jami', data.summary ? `${num(data.totalQty, 3)} birlik` : `${num(data.total)} so'm`),
    debt_before: () => (data.debtBefore != null ? kv('Oldingi qarz', `${num(data.debtBefore)} so'm`) : ''),
    debt_after: () => (data.debtAfter != null ? kv('Keyingi qarz', `${num(data.debtAfter)} so'm`) : ''),
    payment: () => (data.summary ? '' : data.payments ? data.payments.map((x) => kv(x.label, `${num(x.amount)} so'm`)).join('')
      : `<div class="kv"><span>To'landi</span><span class="line"></span></div>`),
    signature: () => `<div class="sign"><div>Topshirdi: ________</div><div>Qabul qildi: ________</div></div>`,
    footer: () => (cfg.footer ? `<div class="c sm">${esc(cfg.footer)}</div>` : ''),
  };
  const extra = data.extra ?? '';
  return `<section class="rc">${cfg.rows.filter((r) => r.on).map((r) => (r.key === 'items' ? parts.items() + extra : parts[r.key]())).join('')}</section>`;
}
// A single receipt of an ordinary sale / return (the same layout settings).
export function posReceiptHtml(db, data) {
  const cfg = receiptSettings(db);
  return receiptPage(cfg, [receiptBody(db, cfg, data)]);
}
function receiptPage(cfg, sections) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Chek</title><style>
    @page { size: ${cfg.width}mm auto; margin: 0; }
    * { box-sizing: border-box; } body { margin: 0; font-family: Arial, sans-serif; font-size: ${cfg.fontSize}px; color: #000; }
    .rc { width: ${cfg.width}mm; padding: 3mm; page-break-after: always; } .rc:last-child { page-break-after: auto; }
    .c { text-align: center; } .big { font-size: 1.35em; font-weight: 700; } .title { font-weight: 700; margin: 4px 0; text-transform: uppercase; border-top: 1px dashed #000; border-bottom: 1px dashed #000; padding: 3px 0; }
    .sm { font-size: .85em; } img { max-width: 40mm; max-height: 18mm; }
    .kv { display: flex; justify-content: space-between; gap: 6px; margin: 2px 0; } .kv b { text-align: right; }
    table { width: 100%; border-collapse: collapse; margin: 4px 0; } th, td { padding: 2px 0; vertical-align: top; } th { border-bottom: 1px solid #000; text-align: left; font-size: .9em; }
    .r { text-align: right; white-space: nowrap; padding-left: 4px; } tbody tr td { border-bottom: 1px dotted #999; }
    .line { flex: 1; border-bottom: 1px solid #000; margin-left: 8px; } .sign { margin-top: 10px; display: grid; gap: 10px; }
  </style></head><body>${sections.join('')}</body></html>`;
}

// The receipt of one shop's order (given to the shopkeeper).
function shopReceiptData(db, sheet, shop) {
  return { title: 'Yuklama — do\'kon cheki', number: `B-${shop.number}`, day: sheet.day, agent: sheet.agent.name, vehicle: sheet.vehicle?.name,
    shop: { name: shop.shop, owner: shop.owner, phone: shop.phone, address: shop.address },
    items: shop.lines.map((l) => ({ productId: l.product_id, name: l.product, qty: l.qty, price: l.price, sum: l.sum })), total: shop.total_sum, debtBefore: shop.debt, debtAfter: r2(shop.debt + shop.total_sum) };
}
function summaryData(sheet, load) {
  const items = load ? load.lines.map((l) => ({ productId: l.product_id, name: l.product, qty: l.qty })) : sheet.totals.map((t) => ({ productId: t.product_id, name: t.product, qty: t.order_qty }));
  const reserve = load ? load.lines.filter((l) => l.reserve_qty > 0) : [];
  return { title: 'Yuklama — agent uchun jami', number: load ? `Y-${load.number}` : null, day: sheet.day, agent: sheet.agent.name, vehicle: sheet.vehicle?.name, summary: true, items,
    totalQty: r3(items.reduce((a, i) => a + i.qty, 0)),
    extra: `${reserve.length ? `<div class="sm"><b>Shundan zaxira:</b> ${reserve.map((l) => `${esc(l.product)} ${num(l.reserve_qty, 3)}`).join(', ')}</div>` : ''}
      <div class="sm"><b>Do'konlar (${sheet.shops.length}):</b> ${sheet.shops.map((s) => esc(s.shop)).join(', ') || '—'}</div>
      ${load ? `<div class="kv"><span>Savat (narxsiz)</span><b>${num(load.crates)} ta</b></div>` : ''}` };
}
// what: 'all' (summary + every shop) | 'summary' | 'shop' (orderId)
export function loadingReceipt(db, { day, agentId, loadId, what = 'all', orderId }) {
  const cfg = receiptSettings(db);
  const load = loadId ? loadDetail(db, Number(loadId)) : null;
  const sheet = loadingSheet(db, { day: load?.day ?? day, agentId: load?.agent_id ?? Number(agentId) });
  const sections = [];
  if (what === 'all' || what === 'summary') sections.push(receiptBody(db, cfg, summaryData(sheet, load)));
  if (what === 'all' || what === 'shop') {
    for (const sh of sheet.shops) if (what === 'all' ? sh.confirmed || sh.status !== 'new' : sh.id === Number(orderId)) sections.push(receiptBody(db, cfg, shopReceiptData(db, sheet, sh)));
  }
  if (!sections.length) fail("Chop etiladigan narsa yo'q");
  return receiptPage(cfg, sections);
}
// A sample with made-up data, for the settings page.
export function sampleReceipt(db, cfg) {
  const c = cfg ?? receiptSettings(db);
  return receiptPage(c, [receiptBody(db, c, { title: "Yuklama — do'kon cheki", number: 'B-12', day: localDay(), agent: 'Ali Valiyev', vehicle: 'Damas 1',
    shop: { name: 'Baraka market', owner: 'Karim aka', phone: '+998901112233', address: "Navoiy ko'chasi 5" },
    items: [{ name: '5% qatiq 400 g', qty: 20, price: 9000, sum: 180000 }, { name: 'Smetana 20% 400 g', qty: 6, price: 15000, sum: 90000 }],
    total: 270000, debtBefore: 150000, debtAfter: 420000 })]);
}
