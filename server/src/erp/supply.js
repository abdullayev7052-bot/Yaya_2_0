// Ta'minot (supply): buying raw materials, containers, labels and other goods (even
// finished goods sold by weight, e.g. tvorog) from suppliers (ta'minotchilar) —
// everything except milk (collected milk comes from households; the main raw milk
// is not bought here).
// - Xarid: the whole document goes to ONE warehouse chosen for it (2026-12-09), each line a new
//   lot at the price paid, so costs follow FIFO. The supplier's balance grows by the
//   total (positive = we owe them); payments (any cashbox, several of them) lower it.
// - Qaytarish (to the supplier): goods leave the warehouse chosen for it (FIFO lots, at cost);
//   the supplier's balance drops by qty × price (price = the last purchase price
//   from this supplier, editable); the difference goes to profit and loss.
// - Both can be cancelled: an exact reversal (stock back / out, payments back to
//   their cashboxes, balances restored) — refused if the goods were already used.
import { randomUUID } from 'node:crypto';
import { StockError, addIn, cancelDocTx, commonPlaces, commonStore, placeOf, getDoc, isCountPlace, nextNumber, pnl, r2, r3, takeOut } from './stock.js';
import { naqdId, needCash } from './cashlimit.js';
import { vendorBalance } from './finance.js';

const fail = (msg) => { throw new StockError(msg); };
const nowIso = () => new Date().toISOString();
const J = (v) => { try { return v ? JSON.parse(v) : {}; } catch { return {}; } };
const NOT_BOUGHT = ['milk', 'main_raw'];

// what can be bought / returned: everything but milk, with the stock on hand
// warehouseId: the stock shown is that warehouse's (else all ordinary warehouses together)
export function supplyProducts(db, vendorId, warehouseId = null) {
  if (commonStore(db)) warehouseId = null;
  const rows = db.prepare(`SELECT p.id, p.name, p.unit, p.kind FROM products p WHERE p.active = 1 AND p.has_variants = 0
    AND p.kind NOT IN (${NOT_BOUGHT.map(() => '?').join(',')}) ORDER BY p.name`).all(...NOT_BOUGHT);
  const stock = new Map((warehouseId
    ? db.prepare('SELECT product_id, ROUND(SUM(qty), 3) q FROM stock_moves WHERE warehouse_id = ? GROUP BY product_id').all(warehouseId)
    : db.prepare(`SELECT m.product_id, ROUND(SUM(m.qty), 3) q FROM stock_moves m JOIN warehouses w ON w.id = m.warehouse_id
    WHERE ${commonStore(db) ? `w.id IN (${commonPlaces(db).join(',')})` : 'w.is_stage = 0'} AND w.kind <> 'vehicle' GROUP BY m.product_id`).all()).map((r) => [r.product_id, r.q]));
  const last = vendorId ? lastPrices(db, vendorId) : {};
  return rows.map((p) => ({ ...p, stock: stock.get(p.id) ?? 0, last_price: last[p.id] ?? null }));
}
// The last price paid to this supplier for each product.
export function lastPrices(db, vendorId) {
  const out = {};
  for (const r of db.prepare(`SELECT l.product_id, l.price FROM doc_lines l JOIN docs d ON d.id = l.doc_id
    WHERE d.type = 'purchase' AND d.status = 'posted' AND d.vendor_id = ? ORDER BY d.doc_date, d.id`).all(vendorId)) out[r.product_id] = r.price;
  return out;
}

function newDoc(db, type, { uuid, actor, userId, note, vendorId, date, toWh = null, fromWh = null }) {
  const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, vendor_id, source, note, created_by, created_by_id, to_wh, from_wh)
    VALUES (?, ?, ?, 'draft', ?, ?, 'supply', ?, ?, ?, ?, ?)`).run(uuid, type, nextNumber(db, type), date ?? nowIso(), vendorId, note ? String(note).slice(0, 500) : null, actor, userId, toWh, fromWh).lastInsertRowid);
  const doc = getDoc(db, id);
  return { doc, ctx: { doc, at: nowIso(), touched: new Set() } };
}
const party = (db, ctx, vendorId, amount, kind) => {
  if (Math.abs(amount) < 0.005) return;
  db.prepare("INSERT INTO party_entries (party_type, party_id, amount, kind, doc_id, at) VALUES ('vendor', ?, ?, ?, ?, ?)").run(vendorId, r2(amount), kind, ctx.doc.id, ctx.at);
};
function vendorOf(db, id) {
  const v = db.prepare('SELECT * FROM vendors WHERE id = ? AND active = 1').get(Number(id));
  if (!v) fail("Ta'minotchini tanlang");
  return v;
}
function productOf(db, id, i) {
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(id));
  if (!p) fail(`${i + 1}-qator: mahsulot topilmadi`);
  if (NOT_BOUGHT.includes(p.kind)) fail(`"${p.name}": sut ta'minotdan olinmaydi`);
  if (p.has_variants) fail(`"${p.name}": variantini tanlang`);
  return p;
}
// Where a purchase / return may go: ordinary warehouses and the Tayyor mahsulot ombori.
export const supplyWarehouses = (db) => (commonStore(db) ? [] : db.prepare("SELECT id, name, is_stage FROM warehouses WHERE active = 1 AND COALESCE(deleted, 0) = 0 AND kind <> 'vehicle' AND (is_stage = 0 OR stage_code = 'finished') ORDER BY is_stage, sort, name").all());
// The one warehouse of a purchase / return: an ordinary warehouse or the Tayyor mahsulot ombori
// (never a production stage, a vehicle or the Vozvrat ombori).
function docWarehouse(db, id) {
  if (commonStore(db)) return commonStore(db); // one common stock: each line goes to its product's own place
  const w = Number(id);
  if (!w) fail('Omborni tanlang');
  if (!isCountPlace(db, w) || db.prepare("SELECT 1 FROM warehouses WHERE id = ? AND stage_code = 'returns'").get(w)) fail("Bu joyga xarid qilinmaydi — omborni tanlang");
  return w;
}
const dateOf = (v) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

// ---------------------------------------------------------------- purchase
export function createSupplyPurchase(db, b, { actor, userId }) {
  const uuid = String(b?.uuid || randomUUID()).slice(0, 80);
  const ex = db.prepare('SELECT * FROM docs WHERE uuid = ?').get(uuid);
  if (ex) return purchaseDetail(db, ex.id);
  const v = vendorOf(db, b.vendorId);
  const wh = docWarehouse(db, b.warehouseId);
  const lines = (Array.isArray(b.lines) ? b.lines : []).map((l, i) => {
    const p = productOf(db, l.productId, i);
    const qty = r3(Number(l.qty)); const price = Number(l.price);
    if (!(qty > 0)) fail(`"${p.name}": miqdor noto'g'ri`);
    if (!(price >= 0)) fail(`"${p.name}": narx noto'g'ri`);
    return { p, qty, price: r2(price), wh: commonStore(db) ? placeOf(db, p.id) : wh };
  });
  if (!lines.length) fail('Kamida bitta mahsulot kiriting');
  const pays = (Array.isArray(b.payments) ? b.payments : []).map((x) => ({ cashboxId: Number(x.cashboxId), methodId: x.methodId ? Number(x.methodId) : null, amount: r2(Number(x.amount) || 0) }))
    .filter((x) => x.amount > 0);
  for (const x of pays) {
    const box = db.prepare('SELECT * FROM cashboxes WHERE id = ? AND active = 1').get(x.cashboxId);
    if (!box) fail('Kassani tanlang');
    const mid = (y) => y.methodId ?? naqdId(db); // no method = Naqd
    needCash(db, box.id, x.methodId, r2(pays.filter((y) => y.cashboxId === x.cashboxId && mid(y) === mid(x)).reduce((a, y) => a + y.amount, 0)));
    x.box = box.name;
  }
  return db.transaction(() => {
    const { doc, ctx } = newDoc(db, 'purchase', { uuid, actor, userId, note: b.note, vendorId: v.id, date: dateOf(b.date), toWh: wh });
    const before = vendorBalance(db, v.id);
    let total = 0;
    lines.forEach((l, i) => {
      const lid = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, price, unit_cost, meta, sort) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(doc.id, l.p.id, l.qty, l.price, l.price, JSON.stringify({ warehouseId: l.wh }), i).lastInsertRowid);
      const c = r2(l.qty * l.price);
      addIn(db, ctx, { productId: l.p.id, h: { warehouseId: l.wh }, qty: l.qty, cost: c, lineId: lid, kind: 'purchase', lot: { unitCost: l.price, seq: i + 1 } });
      total += c;
    });
    total = r2(total);
    party(db, ctx, v.id, total, 'purchase');
    const paid = r2(pays.reduce((a, x) => a + x.amount, 0));
    for (const x of pays) db.prepare("INSERT INTO cash_entries (cashbox_id, amount, method_id, doc_id, kind, note, at) VALUES (?, ?, ?, ?, 'purchase', ?, ?)").run(x.cashboxId, -x.amount, x.methodId, doc.id, `Xarid: ${v.name}`, ctx.at);
    party(db, ctx, v.id, -paid, 'payment');
    db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ?, meta = ? WHERE id = ?").run(actor, nowIso(),
      JSON.stringify({ total, paid, debt: r2(total - paid), payments: pays.map(({ cashboxId, methodId, amount, box }) => ({ cashboxId, methodId, amount, cashbox: box })),
        vendor: v.name, balance_before: before, balance_after: vendorBalance(db, v.id) }), doc.id);
    return purchaseDetail(db, doc.id);
  })();
}

// ---------------------------------------------------------------- return to the supplier
export function createVendorReturn(db, b, { actor, userId }) {
  const uuid = String(b?.uuid || randomUUID()).slice(0, 80);
  const ex = db.prepare('SELECT * FROM docs WHERE uuid = ?').get(uuid);
  if (ex) return purchaseDetail(db, ex.id);
  const v = vendorOf(db, b.vendorId);
  const reason = String(b.reason ?? '').trim().slice(0, 300);
  if (!reason) fail('Sababini yozing');
  const last = lastPrices(db, v.id);
  const wh = docWarehouse(db, b.warehouseId);
  const lines = (Array.isArray(b.lines) ? b.lines : []).map((l, i) => {
    const p = productOf(db, l.productId, i);
    const qty = r3(Number(l.qty));
    const price = l.price == null || l.price === '' ? last[p.id] : Number(l.price);
    if (!(qty > 0)) fail(`"${p.name}": miqdor noto'g'ri`);
    if (!(price >= 0)) fail(`"${p.name}": narxini yozing`);
    return { p, qty, price: r2(price), wh: commonStore(db) ? placeOf(db, p.id) : wh };
  });
  if (!lines.length) fail('Kamida bitta mahsulot kiriting');
  return db.transaction(() => {
    const { doc, ctx } = newDoc(db, 'vendor_return', { uuid, actor, userId, note: reason, vendorId: v.id, date: dateOf(b.date), fromWh: wh });
    const before = vendorBalance(db, v.id);
    let total = 0; let cost = 0;
    lines.forEach((l, i) => {
      const lid = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, price, meta, sort) VALUES (?, ?, ?, ?, ?, ?)')
        .run(doc.id, l.p.id, l.qty, l.price, JSON.stringify({ warehouseId: l.wh }), i).lastInsertRowid);
      const c = r2(takeOut(db, ctx, { productId: l.p.id, h: { warehouseId: l.wh }, qty: l.qty, lineId: lid, kind: 'vendor_return', status: 'new' }).reduce((a, t) => a + t.cost, 0));
      db.prepare('UPDATE doc_lines SET unit_cost = ? WHERE id = ?').run(l.qty ? c / l.qty : 0, lid);
      total += l.qty * l.price; cost += c;
    });
    total = r2(total); cost = r2(cost);
    party(db, ctx, v.id, -total, 'return');
    // the goods left at cost but the supplier takes them back at the price: the difference
    pnl(db, ctx, 'cost_variance', r2(cost - total), `Ta'minotchiga qaytarish: ${v.name}`);
    db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ?, meta = ? WHERE id = ?").run(actor, nowIso(),
      JSON.stringify({ total, cost, reason, vendor: v.name, balance_before: before, balance_after: vendorBalance(db, v.id) }), doc.id);
    return purchaseDetail(db, doc.id);
  })();
}

// ---------------------------------------------------------------- reading
const LABEL = { purchase: ['XK', 'Xarid'], vendor_return: ['VQ', "Ta'minotchiga qaytarish"], vendor_pay: ['YT', "Ta'minotchiga to'lov"] };
export function purchaseDetail(db, id) {
  const d = getDoc(db, id);
  if (!d || !LABEL[d.type]) return null;
  const m = J(d.meta);
  const lines = db.prepare(`SELECT l.product_id, p.name AS product, p.unit, l.qty, l.price, l.unit_cost, l.meta FROM doc_lines l JOIN products p ON p.id = l.product_id
    WHERE l.doc_id = ? ORDER BY l.sort, l.id`).all(id).map((l) => {
    const wh = J(l.meta).warehouseId;
    return { product_id: l.product_id, product: l.product, unit: l.unit, qty: l.qty, price: l.price, sum: r2(l.qty * (l.price ?? 0)), unit_cost: l.unit_cost,
      warehouse: wh ? db.prepare('SELECT name FROM warehouses WHERE id = ?').get(wh)?.name : null };
  });
  const v = d.vendor_id ? db.prepare('SELECT id, name, phone FROM vendors WHERE id = ?').get(d.vendor_id) : null;
  return { id: d.id, type: d.type, type_label: LABEL[d.type][1], label: `${LABEL[d.type][0]}-${d.number}`, number: d.number, status: d.status, doc_date: d.doc_date,
    note: d.note, created_by: d.created_by, vendor_id: d.vendor_id, vendor: v?.name ?? m.vendor ?? null, cancelled_by: d.cancelled_by, cancelled_at: d.cancelled_at,
    cancel_reason: d.cancel_reason, warehouse_id: d.to_wh ?? d.from_wh ?? null, warehouse: (d.to_wh ?? d.from_wh) ? db.prepare('SELECT name FROM warehouses WHERE id = ?').get(d.to_wh ?? d.from_wh)?.name : null, total: m.total ?? m.amount ?? 0, paid: m.paid ?? 0, debt: m.debt ?? null, cost: m.cost, reason: m.reason, payments: m.payments ?? [],
    balance_before: m.balance_before, balance_after: m.balance_after, lines, qty: r3(lines.reduce((a, l) => a + l.qty, 0)) };
}
export function listSupplyDocs(db, { type = 'purchase', from, to, vendorId, status, q } = {}) {
  const where = ['d.type = ?']; const args = [type];
  if (vendorId) { where.push('d.vendor_id = ?'); args.push(Number(vendorId)); }
  if (status) { where.push('d.status = ?'); args.push(status); }
  if (from) { where.push("date(d.doc_date, '+5 hours') >= ?"); args.push(from); }
  if (to) { where.push("date(d.doc_date, '+5 hours') <= ?"); args.push(to); }
  if (q) { where.push('(d.id IN (SELECT l.doc_id FROM doc_lines l JOIN products p ON p.id = l.product_id WHERE p.name LIKE ?) OR CAST(d.number AS TEXT) = ?)'); args.push(`%${q}%`, String(q)); }
  return db.prepare(`SELECT d.id FROM docs d WHERE ${where.join(' AND ')} ORDER BY d.doc_date DESC, d.id DESC LIMIT 500`).all(...args).map((r) => purchaseDetail(db, r.id));
}
export function cancelSupplyDoc(db, id, reason, actor) {
  const d = getDoc(db, id);
  if (!d || !LABEL[d.type]) fail('Hujjat topilmadi');
  if (d.status !== 'posted') fail('Hujjat allaqachon bekor qilingan');
  if (!String(reason ?? '').trim()) fail('Bekor qilish sababini yozing');
  db.transaction(() => cancelDocTx(db, d, actor, String(reason).trim()))();
  return purchaseDetail(db, id);
}

// ---------------------------------------------------------------- suppliers
export function listSuppliers(db, { all = false, q } = {}) {
  const where = []; const args = [];
  if (!all) where.push('v.active = 1');
  if (q) { where.push('(v.name LIKE ? OR v.phone LIKE ?)'); args.push(`%${q}%`, `%${q}%`); }
  return db.prepare(`SELECT v.*, (SELECT COUNT(*) FROM docs d WHERE d.vendor_id = v.id AND d.type = 'purchase' AND d.status = 'posted') AS purchases,
      (SELECT MAX(d.doc_date) FROM docs d WHERE d.vendor_id = v.id AND d.type = 'purchase' AND d.status = 'posted') AS last_purchase
    FROM vendors v ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY v.active DESC, v.name`).all(...args)
    .map((v) => ({ ...v, balance: vendorBalance(db, v.id), can_delete: !db.prepare('SELECT 1 FROM docs WHERE vendor_id = ? LIMIT 1').get(v.id) && Math.abs(vendorBalance(db, v.id)) < 0.005 }));
}
export function deleteSupplier(db, id) {
  const v = db.prepare('SELECT * FROM vendors WHERE id = ?').get(id);
  if (!v) fail('Topilmadi');
  if (db.prepare('SELECT 1 FROM docs WHERE vendor_id = ? LIMIT 1').get(id)) fail("Ta'minotchining hujjatlari bor — o'chirib bo'lmaydi, nofaol qiling");
  if (Math.abs(vendorBalance(db, id)) >= 0.005) fail("Ta'minotchida balans bor — o'chirib bo'lmaydi");
  db.prepare('DELETE FROM party_entries WHERE party_type = ? AND party_id = ?').run('vendor', id);
  db.prepare('DELETE FROM vendors WHERE id = ?').run(id);
}
