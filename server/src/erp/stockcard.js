// A product of the stock in full (the app: Ombor → press a product, 2026-12-24): how many there
// are and how many of them are kept (Band) and for which agent, then its history for some days —
// every in and out with why it happened, and what was left after it. Quantities only: no costs.
//
// The history is of the same goods the stock screen counts. One common stock: its inner places
// together, where "Muddati o'tgan" finished goods are a stock of their own (part = 'expired');
// a move between the inner places is no in and no out. Otherwise: one warehouse.
import { IN_LOAD, LAPSED, warehouseBand } from './band.js';
import { commonPlaces, commonStore, DOC_TYPES, docLabel, LOT_STATUSES, placeOf, productBalance, r3, reservedOf, StockError } from './stock.js';
import { batchLabel } from './batches.js';

const EPS = 0.0005;
const J = (v) => { try { return v ? JSON.parse(v) : {}; } catch { return {}; } };
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
const localDay = (ms = Date.now()) => new Date(ms + 5 * 3600e3).toISOString().slice(0, 10);

function placesFor(db, p, { part, warehouseId } = {}) {
  if (!commonStore(db)) return [warehouseId ?? placeOf(db, p.id)].filter(Boolean);
  if (warehouseId && !commonPlaces(db).includes(warehouseId)) return [warehouseId];
  const ret = db.prepare("SELECT id FROM warehouses WHERE stage_code = 'returns' AND active = 1").get()?.id;
  if (p.kind !== 'finished') return part === 'expired' ? [] : commonPlaces(db);
  return part === 'expired' ? [ret].filter(Boolean) : commonPlaces(db).filter((w) => w !== ret);
}

// product → what the stock screen shows of it now (Muddati o'tgan apart)
export function stockOnHand(db, ids) {
  const get = db.prepare('SELECT id, kind FROM products WHERE id = ?');
  return new Map(ids.map((id) => [id, r3(placesFor(db, get.get(id)).reduce((a, w) => a + productBalance(db, { warehouseId: w }, id), 0))]));
}

// Who the Band goods are kept for: confirmed orders not loaded yet, and loads the agent has not accepted.
export function bandFor(db, productId) {
  const rows = db.prepare(`SELECT o.agent_id, COALESCE(u.name, u.login) AS agent, o.delivery_date AS day, SUM(l.qty) AS qty, COUNT(DISTINCT o.id) AS orders
    FROM sales_orders o JOIN sales_order_lines l ON l.order_id = o.id LEFT JOIN users u ON u.id = o.agent_id
    WHERE l.product_id = ? AND l.qty > 0 AND o.status = 'new' AND o.confirmed_at IS NOT NULL AND NOT ${LAPSED} AND NOT ${IN_LOAD} GROUP BY o.agent_id, o.delivery_date`).all(productId)
    .map((r) => ({ kind: 'order', agent_id: r.agent_id, agent: r.agent ?? 'Agentsiz', day: r.day, qty: r3(r.qty), orders: r.orders }));
  const loads = db.prepare(`SELECT d.meta, d.id, SUM(l.qty) AS qty FROM docs d JOIN doc_lines l ON l.doc_id = d.id
    WHERE d.source = 'load' AND d.status = 'sent' AND l.product_id = ? GROUP BY d.id`).all(productId).map((r) => {
    const ld = loadOf(db, r);
    return { kind: 'load', agent_id: ld?.agent_id ?? null, agent: ld?.agent ?? 'Agent', day: ld?.day ?? null, qty: r3(r.qty), number: ld?.number ?? null };
  });
  return [...rows, ...loads].sort((a, b) => a.agent.localeCompare(b.agent) || String(a.day).localeCompare(String(b.day)));
}
const loadOf = (db, d) => db.prepare('SELECT l.id, l.number, l.day, l.agent_id, COALESCE(u.name, u.login) AS agent FROM sales_loads l JOIN users u ON u.id = l.agent_id WHERE l.id = ?').get(J(d.meta).loadId ?? 0);
const vehicleAgent = (db, wh) => (wh ? db.prepare("SELECT COALESCE(u.name, u.login) n FROM vehicles v JOIN users u ON u.id = v.agent_id WHERE v.warehouse_id = ? OR v.expired_warehouse_id = ?").get(wh, wh)?.n : null);
const person = (db, actor) => (actor ? db.prepare('SELECT COALESCE(name, login) n FROM users WHERE login = ?').get(String(actor).replace(/^user:/, ''))?.n ?? (actor === 'system' ? 'Tizim' : String(actor).replace(/^user:/, '')) : null);

// Why the goods moved: { title, who, info: [[label, value]] }
function reasonOf(db, d, product, qty) {
  const info = [];
  const add = (k, v) => { if (v != null && v !== '') info.push([k, String(v)]); };
  const out = qty < 0;
  const name = (table, id) => (id ? db.prepare(`SELECT name FROM ${table} WHERE id = ?`).get(id)?.name : null);
  let title = DOC_TYPES[d.type]?.label ?? d.type; let who = null; let note = d.note;
  const batchId = /(?:^|task-)batch-(\d+)-/.exec(d.uuid)?.[1] ?? null;
  const batch = batchId && db.prepare('SELECT b.*, p.name AS product, p.unit FROM prod_batches b JOIN products p ON p.id = b.product_id WHERE b.id = ?').get(Number(batchId));
  const task = d.type === 'production' || d.type === 'stage_move' ? db.prepare(`SELECT t.number, s.number AS shift FROM prod_tasks t LEFT JOIN prod_shifts s ON s.id = t.shift_id WHERE t.doc_id = ?`).get(d.id) : null;
  if (d.type === 'sale' || (d.type === 'return' && d.source === 'pos')) {
    const buyer = d.customer_id ? name('customers', d.customer_id) : name('persons', d.person_id) ?? 'Ismsiz mijoz';
    title = d.type === 'sale' ? 'Sotildi' : 'Mijoz qaytardi'; who = buyer; add(d.type === 'sale' ? 'Kimga' : 'Kimdan', buyer);
  } else if (d.source === 'load') {
    const ld = loadOf(db, d); title = 'Agentga yuklandi'; who = ld?.agent ?? null; add('Agent', who); add('Yuklama', ld && `Y-${ld.number}`); note = null;
  } else if (d.source === 'evening') {
    who = db.prepare('SELECT COALESCE(u.name, u.login) n FROM sales_evenings e JOIN users u ON u.id = e.agent_id WHERE EXISTS (SELECT 1 FROM json_each(e.doc_ids) j WHERE j.value = ?)').get(d.id)?.n ?? vehicleAgent(db, d.from_wh) ?? vehicleAgent(db, d.to_wh); title = out ? "Agentga qaytarib berildi (bekor qilingan qaytarish)" : 'Agent qaytardi'; add('Agent', who);
  } else if (d.type === 'return') {
    title = "Do'kon qaytardi"; who = name('customers', d.customer_id); add('Kimdan', who);
  } else if (d.source === 'expire') title = "Yaroqsizga o'tkazildi";
  else if (d.type === 'oxliq') title = out ? 'Oxliqqa berildi' : 'Oxliqdan chiqdi';
  else if (d.type === 'reprocess') title = out ? 'Qayta ishlashga berildi' : 'Qayta ishlashdan chiqdi';
  else if (d.type === 'writeoff') {
    title = 'Hisobdan chiqarildi'; who = name('stock_reasons', d.reason_id) ?? null; add('Sababi', who);
    add('Kimning hisobidan', d.charge_user ? db.prepare('SELECT COALESCE(name, login) n FROM users WHERE id = ?').get(d.charge_user)?.n : 'Kompaniya');
  } else if (d.type === 'inventory') title = out ? 'Inventarizatsiya: kam chiqdi' : "Inventarizatsiya: ko'p chiqdi";
  else if (d.type === 'purchase') { title = 'Xarid qilindi'; who = name('vendors', d.vendor_id); add('Kimdan', who); }
  else if (d.type === 'vendor_return') { title = "Ta'minotchiga qaytarildi"; who = name('vendors', d.vendor_id); add('Kimga', who); }
  else if (d.type === 'to_sale') {
    const sh = db.prepare('SELECT number FROM prod_shifts WHERE id = ?').get(J(d.meta).shift_id ?? 0);
    title = "Texnolog sotuvga o'tkazdi"; add('Texnolog smenasi', sh && `TS-${sh.number}`); note = null;
  } else if (d.type === 'milk_in') title = "Sut yig'uvchidan kirim";
  else if (d.type === 'shift_close') title = out ? 'Separatsiyaga sarflandi' : 'Separatsiyadan chiqdi';
  else if (['production', 'stage_move', 'prod_fix'].includes(d.type)) {
    // what it was used for: the product this document made
    const made = db.prepare(`SELECT p.name FROM doc_lines l JOIN products p ON p.id = l.product_id WHERE l.doc_id = ? AND l.product_id <> ? AND json_extract(l.meta, '$.role') = 'out' ORDER BY l.sort LIMIT 1`).get(d.id, product.id)?.name
      ?? (batch && batch.product_id !== product.id ? batch.product : null);
    title = d.type === 'prod_fix' ? 'Ishlab chiqarish tuzatishi' : out ? 'Ishlab chiqarishga sarflandi' : 'Ishlab chiqarildi';
    who = batch ? `Partiya ${batchLabel(batch)}` : task ? `TQ-${task.number}` : null;
    if (out && made) who = [who, made].filter(Boolean).join(' · ');
    if (batch) { add('Partiya', batchLabel(batch)); add('Quygan / qadoqlagan', batch.user_id ? db.prepare('SELECT COALESCE(name, login) n FROM users WHERE id = ?').get(batch.user_id)?.n : null); }
    if (task && !batch) add('Topshiriq', `TQ-${task.number}`);
    add('Texnolog smenasi', task?.shift && `TS-${task.shift}`);
    if (out) add('Nima uchun', made);
    if (d.type !== 'prod_fix') note = null;
  } else if (d.type === 'transfer') title = out ? "Ko'chirildi (chiqdi)" : "Ko'chirildi (kirdi)";
  return { title, who, info, note };
}

export function stockCardFull(db, { productId, part = 'good', warehouseId = null, from, to } = {}) {
  const p = db.prepare('SELECT id, name, unit, kind, photo FROM products WHERE id = ?').get(Number(productId));
  if (!p) throw new StockError('Mahsulot topilmadi');
  const places = placesFor(db, p, { part, warehouseId: Number(warehouseId) || null });
  const b = isDay(to) ? to : localDay();
  const a = isDay(from) && from <= b ? from : localDay(Date.parse(`${b}T00:00:00Z`) - 5 * 3600e3 - 2 * 864e5);
  const inP = JSON.stringify(places);
  const sum = (cond, ...args) => r3(db.prepare(`SELECT COALESCE(SUM(qty), 0) q FROM stock_moves WHERE product_id = ? AND warehouse_id IN (SELECT value FROM json_each(?)) ${cond}`).get(p.id, inP, ...args).q);
  const qty = sum('');
  const before = sum("AND date(at, '+5 hours') < ?", a);
  // a document's cancelling is a row of its own, at the moment it was cancelled
  const moves = db.prepare(`SELECT m.doc_id, (COALESCE(m.kind, '') = 'reversal') AS back, MIN(m.at) AS at, MIN(m.id) AS mid, ROUND(SUM(m.qty), 3) AS qty
    FROM stock_moves m WHERE m.product_id = ? AND m.warehouse_id IN (SELECT value FROM json_each(?)) AND date(m.at, '+5 hours') BETWEEN ? AND ?
    GROUP BY m.doc_id, back HAVING ABS(SUM(m.qty)) > ${EPS} ORDER BY at, mid`).all(p.id, inP, a, b);
  let left = before; let ins = 0; let outs = 0;
  const get = db.prepare('SELECT * FROM docs WHERE id = ?');
  const rows = moves.map((m) => {
    const d = get.get(m.doc_id);
    left = r3(left + m.qty);
    if (m.qty > 0) ins = r3(ins + m.qty); else outs = r3(outs - m.qty);
    const r = reasonOf(db, d, p, m.back ? -m.qty : m.qty); // a cancelled out comes back as an in: its own words
    const info = [...r.info];
    info.push(['Hujjat', docLabel(d)]);
    const by = person(db, m.back ? d.cancelled_by : d.posted_by ?? d.created_by);
    if (by) info.push([m.back ? 'Bekor qilgan' : 'Kim yozgan', by]);
    if (m.back && d.cancel_reason) info.push(['Bekor qilish sababi', d.cancel_reason]);
    if (r.note) info.push(['Izoh', r.note]);
    return { key: `${m.doc_id}${m.back ? 'x' : ''}`, doc_id: m.doc_id, at: m.at, qty: m.qty, left, title: m.back ? `Bekor qilindi: ${r.title}` : r.title, who: r.who, back: !!m.back, cancelled: !m.back && d.status === 'cancelled', info };
  }).reverse();
  const main = part !== 'expired' && (!warehouseId || !commonStore(db) ? places.includes(placeOf(db, p.id)) : commonPlaces(db).includes(Number(warehouseId)));
  const band = main ? warehouseBand(db).get(p.id) ?? 0 : 0;
  const reserved = main && commonStore(db) ? r3(reservedOf(db, p.id) + reservedOf(db, p.id, 'made')) : 0;
  return { product: { id: p.id, name: p.name, unit: p.unit, kind: p.kind, photo: p.photo }, part: part === 'expired' ? 'expired' : 'good', part_label: part === 'expired' ? LOT_STATUSES.expired : null,
    qty, band, free: r3(qty - band - reserved), reserved, band_for: band > 0 ? bandFor(db, p.id) : [], from: a, to: b, before, in: ins, out: outs, after: left, rows };
}
