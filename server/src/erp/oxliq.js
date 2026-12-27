// Oxliq: the technologist takes a few finished products from the warehouse (two
// 400 g jars of qatiq, a 900 g one...) and they become "Oxliq" — a raw material for
// today's batches. The storekeeper enters them like a sale:
// - the products leave the warehouse (FIFO lots, at cost; new lots only);
// - their containers and labels (from each product's Tex karta) go back to their
//   own warehouse with the status "Yuvilgan", at the last purchase price;
// - the rest of the cost becomes Oxliq at the technologist's stage, by the
//   products' netto weight (2 × 400 g + 3 × 400 g = 2 kg).
// Cancelling reverses it exactly — refused once the Oxliq or the washed containers were used.
import { randomUUID } from 'node:crypto';
import { getSetting, setSetting } from '../settings.js';
import { StockError, addIn, cancelDocTx, getDoc, stageOfDoc, washedWarehouse, lastPurchaseCost, nextNumber, r2, r3, statusBalance, takeOut } from './stock.js';
import { stageByCode } from './stages.js';

const fail = (msg, details) => { throw new StockError(msg, details); };
const nowIso = () => new Date().toISOString();
const J = (v) => { try { return v ? JSON.parse(v) : {}; } catch { return {}; } };
const EPS = 0.0005;

// The "Oxliq" product (kg, a raw material living on the technologist's stage).
export function oxliqProduct(db) {
  const set = Number(getSetting(db, 'oxliq_product'));
  if (set && db.prepare('SELECT 1 FROM products WHERE id = ?').get(set)) return set;
  const old = db.prepare("SELECT id FROM products WHERE name = 'Oxliq' ORDER BY active DESC, id LIMIT 1").get()?.id;
  const id = old ?? Number(db.prepare("INSERT INTO products (name, unit, kind, as_raw) VALUES ('Oxliq', 'kg', 'semi', 1)").run().lastInsertRowid);
  setSetting(db, 'oxliq_product', id);
  return id;
}

// Where finished goods may be taken from: any warehouse (whatever its kind — the one
// once made for finished goods is "general") or a stage that keeps them (Sovuqxona, Qopqoq yopish,
// Tayyor mahsulot ombori...) — not a vehicle, not the returns stage, not a changing stage.
export const OXLIQ_PLACE = "active = 1 AND kind NOT IN ('vehicle', 'expired') AND COALESCE(stage_code, '') <> 'returns' AND (is_stage = 0 OR stage_type = 'keep')";
// …shown when it holds finished goods, or is meant for them
export const oxliqShown = (db, w) => w.kind === 'finished' || w.stage_code === 'finished' || finishedQty(db, w.id) > 0.0005;
export const finishedQty = (db, whId) => db.prepare("SELECT COALESCE(SUM(m.qty), 0) q FROM stock_moves m JOIN products p ON p.id = m.product_id WHERE m.warehouse_id = ? AND p.kind = 'finished'").get(whId).q;

// Where Oxliq goes: the technologist's (production) stage.
const oxliqStage = (db) => stageByCode(db, 'produce') ?? fail("Texnolog bosqichi topilmadi");

// Why a product cannot be given to Oxliq (null = it can)
export const oxliqWhy = (p) => (!p.netto_g ? 'netto og\'irligi yozilmagan' : !p.pack_id ? 'Tex kartada idishi tanlanmagan' : null);

// Finished products that can be given to Oxliq from a warehouse; qty only when the user may see it.
export function oxliqProducts(db, warehouseId, { showStock = false } = {}) {
  return db.prepare(`SELECT p.id, p.name, p.unit, p.netto_g, p.pack_id, p.label_id, pk.name AS pack, lb.name AS label FROM products p
    LEFT JOIN products pk ON pk.id = p.pack_id LEFT JOIN products lb ON lb.id = p.label_id
    WHERE p.kind = 'finished' AND p.active = 1 AND p.has_variants = 0 ORDER BY p.name`).all().map((p) => {
    const qty = statusBalance(db, { warehouseId }, p.id, 'new');
    const why = oxliqWhy(p);
    return { id: p.id, name: p.name, unit: p.unit, netto_g: p.netto_g, pack: p.pack, label: p.label, ready: !why, why, ...(showStock ? { qty } : {}), _has: qty > EPS };
  }).filter((p) => !showStock || p._has).map(({ _has, ...p }) => p);
}

// from: { stageId, lot, atStage } — units of a Partiya card gone at a stage (batches.js): taken from there
export function createOxliq(db, b, { actor, userId, from = null }) {
  const u = String(b?.uuid || randomUUID()).slice(0, 80);
  const ex = db.prepare("SELECT id FROM docs WHERE uuid = ? AND type = 'oxliq'").get(u);
  if (ex) return oxliqDetail(db, ex.id);
  // where finished goods stand: the finished-goods warehouse or a keep stage (Sovuqxona...)
  const wh = from ? db.prepare('SELECT * FROM warehouses WHERE id = ?').get(from.stageId) : db.prepare(`SELECT * FROM warehouses WHERE id = ? AND ${OXLIQ_PLACE}`).get(Number(b?.warehouseId));
  if (!wh) fail('Tayyor mahsulot turadigan joy topilmadi');
  const stage = oxliqStage(db);
  const merged = new Map();
  for (const l of Array.isArray(b?.lines) ? b.lines : []) {
    const qty = r3(Number(l.qty));
    if (!(qty > 0)) continue;
    merged.set(Number(l.productId), r3((merged.get(Number(l.productId)) ?? 0) + qty));
  }
  const lines = [...merged].map(([pid, qty]) => {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(pid);
    if (!p || p.kind !== 'finished') fail('Faqat tayyor mahsulot Oxliqqa olinadi');
    if (!p.netto_g) fail(`"${p.name}": netto og'irligi yozilmagan`);
    if (!p.pack_id) fail(`"${p.name}": Tex kartada idishi tanlanmagan`);
    return { p, qty, kg: r3((qty * p.netto_g) / 1000) };
  });
  if (!lines.length) fail('Kamida bitta mahsulot tanlang');
  const oxId = oxliqProduct(db);
  return db.transaction(() => {
    const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, to_wh, source, note, created_by, created_by_id)
      VALUES (?, 'oxliq', ?, 'draft', ?, ?, ?, 'oxliq', ?, ?, ?)`).run(u, nextNumber(db, 'oxliq'), nowIso(), wh.id, stage.id,
      b.note ? String(b.note).slice(0, 300) : null, actor, userId).lastInsertRowid);
    const doc = getDoc(db, id);
    const ctx = { doc, at: nowIso(), touched: new Set() };
    const insLine = db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, unit_cost, meta, sort) VALUES (?, ?, ?, ?, ?, ?)');
    const back = new Map(); // container / label → { qty, cost }
    let total = 0; let kg = 0; let sort = 0;
    for (const l of lines) {
      const lid = Number(insLine.run(id, l.p.id, l.qty, null, JSON.stringify({ role: 'in', from: wh.id, kg: l.kg }), sort++).lastInsertRowid);
      const cost = r2(takeOut(db, ctx, { productId: l.p.id, h: { warehouseId: wh.id }, qty: l.qty, lineId: lid, kind: 'oxliq', status: 'new', lot: from?.lot ?? null }).reduce((a, x) => a + x.cost, 0));
      db.prepare('UPDATE doc_lines SET unit_cost = ? WHERE id = ?').run(r2(cost / l.qty), lid);
      // the container and label keep their last purchase price (never more than the product cost)
      const parts = [[l.p.pack_id, lastPurchaseCost(db, l.p.pack_id)], ...(l.p.label_id ? [[l.p.label_id, lastPurchaseCost(db, l.p.label_id)]] : [])]
        .map(([pid, unit]) => ({ pid, cost: r2(unit * l.qty) }));
      const sum = parts.reduce((a, x) => a + x.cost, 0);
      const k = sum > cost && sum > 0 ? cost / sum : 1;
      let kept = 0;
      for (const x of parts) {
        const c = r2(x.cost * k); kept += c;
        const cur = back.get(x.pid) ?? { qty: 0, cost: 0 };
        back.set(x.pid, { qty: r3(cur.qty + l.qty), cost: r2(cur.cost + c) });
      }
      total += r2(cost - kept); kg += l.kg;
    }
    for (const [pid, x] of back) {
      const to = washedWarehouse(db);
      if (!to) fail("Sozlamalarda \"Yuvilgan idishlar ombori\" tanlanmagan");
      const lid = Number(insLine.run(id, pid, x.qty, r2(x.cost / x.qty), JSON.stringify({ role: 'out', to, status: 'washed' }), sort++).lastInsertRowid);
      const lot = addIn(db, ctx, { productId: pid, h: { warehouseId: to }, qty: x.qty, cost: x.cost, lot: { unitCost: r2(x.cost / x.qty), seq: sort }, lineId: lid, kind: 'oxliq' });
      db.prepare("UPDATE lots SET status = 'washed' WHERE id = ?").run(lot);
    }
    total = r2(total); kg = r3(kg);
    const lid = Number(insLine.run(id, oxId, kg, kg ? r2(total / kg) : 0, JSON.stringify({ role: 'out', to: stage.id }), sort++).lastInsertRowid);
    addIn(db, ctx, { productId: oxId, h: { warehouseId: stage.id }, qty: kg, cost: total, lot: { unitCost: kg ? r2(total / kg) : 0, seq: sort }, lineId: lid, kind: 'oxliq' });
    db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ?, meta = ? WHERE id = ?").run(actor, nowIso(), JSON.stringify({ kg, cost: total, ...(from ? { at_stage: from.atStage } : {}) }), id);
    return oxliqDetail(db, id);
  })();
}

export function oxliqDetail(db, id) {
  const d = getDoc(db, id);
  if (!d || d.type !== 'oxliq') return null;
  const m = J(d.meta);
  const rows = db.prepare(`SELECT l.product_id, p.name AS product, p.unit, p.kind, l.qty, l.unit_cost, l.meta FROM doc_lines l JOIN products p ON p.id = l.product_id
    WHERE l.doc_id = ? ORDER BY l.sort, l.id`).all(id).map((l) => ({ ...l, meta: J(l.meta) }));
  const line = (l) => ({ product_id: l.product_id, product: l.product, unit: l.unit, qty: l.qty, unit_cost: l.unit_cost, cost: r2((l.unit_cost ?? 0) * l.qty) });
  const ox = rows.find((l) => l.meta.role === 'out' && !l.meta.status);
  const name = (wid) => db.prepare('SELECT name FROM warehouses WHERE id = ?').get(wid)?.name ?? null;
  return {
    id: d.id, label: `OX-${d.number}`, number: d.number, status: d.status, doc_date: d.doc_date, note: d.note, created_by: d.created_by, created_by_id: d.created_by_id,
    warehouse_id: d.from_wh, warehouse: stageOfDoc(db, d) ?? name(d.from_wh), stage_id: d.to_wh, stage: name(d.to_wh),
    cancelled_by: d.cancelled_by, cancelled_at: d.cancelled_at, cancel_reason: d.cancel_reason,
    products: rows.filter((l) => l.meta.role === 'in').map((l) => ({ ...line(l), kg: l.meta.kg })),
    washed: rows.filter((l) => l.meta.status === 'washed').map((l) => ({ ...line(l), warehouse: name(l.meta.to) })),
    kg: ox?.qty ?? m.kg ?? 0, cost: m.cost ?? 0, unit_cost: ox?.unit_cost ?? null,
  };
}

export function listOxliq(db, { from, to, userId = null, warehouseId = null } = {}) {
  const where = ["type = 'oxliq'"]; const args = [];
  if (userId) { where.push('created_by_id = ?'); args.push(userId); }
  if (warehouseId) { where.push('from_wh = ?'); args.push(warehouseId); }
  if (from) { where.push("date(doc_date, '+5 hours') >= ?"); args.push(from); }
  if (to) { where.push("date(doc_date, '+5 hours') <= ?"); args.push(to); }
  return db.prepare(`SELECT id FROM docs WHERE ${where.join(' AND ')} ORDER BY doc_date DESC, id DESC LIMIT 300`).all(...args).map((r) => oxliqDetail(db, r.id));
}

export function cancelOxliq(db, id, reason, actor) {
  const d = getDoc(db, id);
  if (!d || d.type !== 'oxliq') fail('Hujjat topilmadi');
  if (d.status !== 'posted') fail('Hujjat allaqachon bekor qilingan');
  if (!String(reason ?? '').trim()) fail('Bekor qilish sababini yozing');
  db.transaction(() => cancelDocTx(db, d, actor, String(reason).trim()))();
  return oxliqDetail(db, id);
}
