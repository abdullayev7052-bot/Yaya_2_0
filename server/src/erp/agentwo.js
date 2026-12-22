// Hisobdan chiqarish (Yaya Agent, konstruktor 37, 57; 2026-12-22): the agent writes goods and
// crates off their own vehicle — damaged, lost, taken for themselves. No approval.
// - goods (Yangi = free clean goods, never Band; or Muddati o'tgan): they leave the vehicle;
//   their 1-narx comes off the agent's own profit, the agent's debt does not change (they
//   already owe the goods);
// - crates: the crate price (Agent → Sozlamalar) times the count is added to the agent's
//   debt and comes off their profit; the crates leave the agent's count;
// - the reason is one of the list in Agent → Sozlamalar, a note may be added;
// - cancelled (by the agent or the leader): everything goes back as it was.
import { randomUUID } from 'node:crypto';
import { StockError, cancelDocTx, getDoc, nextNumber, r3, takeOut } from './stock.js';
import { agentParty, needPrice1 } from './agentacc.js';
import { vehicleFree } from './band.js';
import { productBalance } from './stock.js';
import { agentCrates } from './crates.js';
import { madeAt } from './agentops.js';
import { salesSettings } from './sales.js';
import { getSetting, setSetting } from '../settings.js';

const fail = (m) => { throw new StockError(m); };
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const localDay = (ms = Date.now()) => new Date(ms + 5 * 3600e3).toISOString().slice(0, 10);
const vehicleOf = (db, agentId) => db.prepare('SELECT * FROM vehicles WHERE agent_id = ? AND active = 1').get(agentId);

export const WO_REASONS = ["O'zim uchun", 'Shikastlandi', "Yo'qoldi", 'Boshqa'];
export function woReasons(db) {
  try { const v = JSON.parse(getSetting(db, 'agent_wo_reasons') ?? 'null'); if (Array.isArray(v)) return v; } catch { /* default */ }
  return WO_REASONS;
}
export function saveWoReasons(db, list) {
  const v = [...new Set((Array.isArray(list) ? list : []).map((x) => String(x ?? '').trim().slice(0, 80)).filter(Boolean))];
  if (!v.length) fail("Kamida bitta sabab bo'lsin");
  setSetting(db, 'agent_wo_reasons', JSON.stringify(v));
  return v;
}

const ROW = `SELECT w.*, COALESCE(u.name, u.login) AS agent FROM agent_writeoffs w JOIN users u ON u.id = w.agent_id`;
function rowOf(db, w) {
  if (!w) return null;
  const lines = w.doc_id ? db.prepare(`SELECT l.product_id, p.name AS product, p.unit, l.qty, l.price1, json_extract(l.meta, '$.place') AS place
    FROM doc_lines l JOIN products p ON p.id = l.product_id WHERE l.doc_id = ? ORDER BY l.sort, l.id`).all(w.doc_id) : [];
  return { ...w, lines, sum: r2(w.goods_sum + w.crate_sum) };
}
export const writeoffOf = (db, id) => rowOf(db, db.prepare(`${ROW} WHERE w.id = ?`).get(id));
export function listWriteoffs(db, { agentId, from, to, limit = 200 } = {}) {
  const where = []; const args = [];
  if (agentId) { where.push('w.agent_id = ?'); args.push(Number(agentId)); }
  if (from) { where.push('w.day >= ?'); args.push(from); }
  if (to) { where.push('w.day <= ?'); args.push(to); }
  return db.prepare(`${ROW} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY w.at DESC, w.id DESC LIMIT ${Number(limit) || 200}`).all(...args).map((w) => rowOf(db, w));
}
// what the agent's profit loses by write-offs (done ones) in a period
export const woLoss = (db, agentId, from = '0000-00-00', to = '9999-12-31') =>
  r2(db.prepare("SELECT COALESCE(SUM(goods_sum + crate_sum), 0) s FROM agent_writeoffs WHERE agent_id = ? AND status = 'done' AND day BETWEEN ? AND ?").get(Number(agentId), from, to).s);
// crates written off (done) by an agent: they are no longer the agent's
export const woCrates = (db, agentId) => db.prepare("SELECT COALESCE(SUM(crates), 0) c FROM agent_writeoffs WHERE agent_id = ? AND status = 'done'").get(Number(agentId)).c;

// lines [{ productId, qty, place: 'clean' | 'expired' }], crates, reason, note
export function agentWriteoffNew(db, input, { actor, userId }) {
  const b = input ?? {};
  const uuid = String(b.uuid || randomUUID()).slice(0, 80);
  const same = db.prepare('SELECT id FROM agent_writeoffs WHERE uuid = ?').get(uuid);
  if (same) return writeoffOf(db, same.id);
  const reason = String(b.reason ?? '').trim();
  if (!reason) fail('Sababni tanlang');
  const v = vehicleOf(db, userId);
  const lines = (Array.isArray(b.lines) ? b.lines : []).map((l) => ({ productId: Number(l.productId), qty: r3(Number(l.qty)), place: l.place === 'expired' ? 'expired' : 'clean' })).filter((l) => l.qty > 0);
  const crates = Math.max(0, Math.floor(Number(b.crates) || 0));
  if (!lines.length && !crates) fail('Mahsulot yoki savat sonini kiriting');
  if (lines.length && !v) fail('Sizga mashina biriktirilmagan');
  if (lines.length) {
    const free = vehicleFree(db, v, userId);
    for (const l of lines) {
      const name = db.prepare('SELECT name FROM products WHERE id = ?').get(l.productId)?.name ?? '';
      const have = l.place === 'expired' ? (v.expired_warehouse_id ? productBalance(db, { warehouseId: v.expired_warehouse_id }, l.productId) : 0) : free(l.productId).free;
      if (l.qty > have + 0.0005) fail(`${name}: mashinada ${l.place === 'expired' ? "muddati o'tgan" : 'yangi'} ${r3(Math.max(0, have))} ta bor`);
    }
  }
  if (crates) { const have = agentCrates(db, userId) - woCrates(db, userId); if (crates > have) fail(`Sizda ${Math.max(0, have)} ta savat bor`); }
  const cratePrice = crates ? Number(salesSettings(db).crate_price) || 0 : 0;
  const ms = madeAt(b.at); const at = new Date(ms).toISOString(); const day = localDay(ms);
  const note = String(b.note ?? '').trim().slice(0, 300) || null;
  return db.transaction(() => {
    let docId = null; let goods = 0;
    if (lines.length) {
      docId = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, charge_user, source, note, meta, created_by, created_by_id)
        VALUES (?, 'writeoff', ?, 'draft', ?, ?, ?, 'agent', ?, ?, ?, ?)`).run(`${uuid}-wo`, nextNumber(db, 'writeoff'), at, v.warehouse_id, userId,
        `Agent hisobdan chiqardi: ${reason}${note ? ` (${note})` : ''}`, JSON.stringify({ agentId: userId, day, agentWo: true }), actor, userId).lastInsertRowid);
      const ctx = { doc: getDoc(db, docId), at, touched: new Set() };
      lines.forEach((l, i) => {
        const p1 = needPrice1(db, userId, l.productId, { held: true });
        const lineId = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, price, price1, meta, sort) VALUES (?, ?, ?, 0, ?, ?, ?)')
          .run(docId, l.productId, l.qty, p1, JSON.stringify({ place: l.place }), i).lastInsertRowid);
        takeOut(db, ctx, { productId: l.productId, h: { warehouseId: l.place === 'expired' ? v.expired_warehouse_id : v.warehouse_id }, qty: l.qty, lineId, kind: 'writeoff' });
        goods += l.qty * p1;
      });
      db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ? WHERE id = ?").run(actor, at, docId);
    }
    const crateSum = r2(crates * cratePrice);
    const number = (db.prepare('SELECT MAX(number) n FROM agent_writeoffs').get().n ?? 0) + 1;
    const id = Number(db.prepare(`INSERT INTO agent_writeoffs (uuid, number, agent_id, day, at, reason, note, doc_id, crates, crate_price, goods_sum, crate_sum, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(uuid, number, userId, day, at, reason.slice(0, 80), note, docId, crates, cratePrice, r2(goods), crateSum, actor).lastInsertRowid);
    if (crateSum) agentParty(db, userId, crateSum, 'crate_writeoff', null, `${crates} ta savat hisobdan chiqarildi №${number}: ${reason}`, at);
    return writeoffOf(db, id);
  })();
}

export function cancelWriteoff(db, id, { actor, userId = null, manager = false }) {
  const w = db.prepare('SELECT * FROM agent_writeoffs WHERE id = ?').get(Number(id));
  if (!w) fail('Yozuv topilmadi');
  if (!manager && w.agent_id !== userId) fail('Bu yozuv sizniki emas');
  if (w.status !== 'done') return writeoffOf(db, w.id);
  return db.transaction(() => {
    const at = new Date().toISOString();
    if (w.doc_id) cancelDocTx(db, getDoc(db, w.doc_id), actor, `Hisobdan chiqarish №${w.number} bekor qilindi`);
    if (w.crate_sum) agentParty(db, w.agent_id, -w.crate_sum, 'crate_writeoff', null, `Savat hisobdan chiqarish №${w.number} bekor qilindi`, at);
    db.prepare("UPDATE agent_writeoffs SET status = 'cancelled', cancelled_by = ?, cancelled_at = ? WHERE id = ?").run(actor, at, w.id);
    return writeoffOf(db, w.id);
  })();
}
