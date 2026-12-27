import { randomUUID } from 'node:crypto';
import { StockError, createDoc, docDetail, lotBalances, parseHolder, postDoc, productBalance } from './stock.js';
import { returnsWarehouse } from './evening.js';
import { OXLIQ_PLACE } from './oxliq.js';

// "Yaroqsizga o'tkazish" (Ombor): piece finished goods in the Tayyor mahsulot ombori whose date
// ran out move to the Vozvrat ombori at once, where everything is "Muddati o'tgan". No reason, no
// note, no person to charge: a hand-over (Topshirish) from the warehouse to the Vozvrat ombori,
// posted right away and marked source 'expire'. It is cancelled like any hand-over (4.5 / 4.6).
const r3 = (n) => Math.round(Number(n) * 1000) / 1000;
const EPS = 0.0005;
const fail = (m) => { throw new StockError(m); };

// The places finished goods may be taken from: the Tayyor mahsulot ombori and every other place
// Oxliq may take from (warehouses, keep stages such as Sovuqxona) — never the Vozvrat ombori itself
// (user rule 2026-12-06: also from the places a keeper holds only partly).
export const EXPIRE_PLACE = `((${OXLIQ_PLACE}) OR (active = 1 AND (kind = 'finished' OR stage_code = 'finished')))`;
export const isFinishedPlace = (db, warehouseId) => Number(warehouseId) !== Number(returnsWarehouse(db))
  && !!db.prepare(`SELECT 1 FROM warehouses WHERE id = ? AND ${EXPIRE_PLACE}`).get(Number(warehouseId));

// How many are still "Yangi" in a place (what may be moved): all less the expired lots.
export const freshQty = (db, warehouseId, productId) => r3(productBalance(db, { warehouseId }, productId)
  - lotBalances(db, { warehouseId }, productId).filter((l) => l.status === 'expired' && l.qty > EPS).reduce((a, l) => a + l.qty, 0));

// The same move for units of a Partiya card gone at a stage (batches.js).
export function expireFromStage(db, { uuid, stageId, atStage, lot, productId, qty, note }, { actor, userId }) {
  const ret = returnsWarehouse(db) ?? fail('Vozvrat ombori topilmadi');
  const d = createDoc(db, { type: 'transfer', uuid, from: { warehouseId: stageId }, to: { warehouseId: ret }, lines: [{ productId, qty }], note }, { actor, userId, lot });
  db.prepare("UPDATE docs SET source = 'expire', meta = ? WHERE id = ?").run(JSON.stringify({ at_stage: atStage }), d.id);
  postDoc(db, d.id, actor);
  return d.id;
}

export function toExpired(db, input, { actor, userId }) {
  const b = input ?? {};
  const uuid = String(b.uuid || randomUUID()).slice(0, 80);
  const same = db.prepare('SELECT id, source FROM docs WHERE uuid = ?').get(uuid);
  if (same) {
    if (same.source !== 'expire') fail('Bu UUID boshqa hujjatda ishlatilgan');
    return docDetail(db, same.id);
  }
  const from = parseHolder(db, b.from);
  if (!from?.warehouseId || !isFinishedPlace(db, from.warehouseId)) fail('Mahsulot olinadigan joyni tanlang');
  const ret = returnsWarehouse(db) ?? fail('Vozvrat ombori topilmadi');
  if (!Array.isArray(b.lines) || !b.lines.length) fail('Kamida bitta mahsulot tanlang');
  const sum = new Map();
  for (const l of b.lines) {
    const pid = Number(l?.productId);
    const qty = r3(l?.qty);
    if (!(qty > 0)) fail("Miqdor noto'g'ri");
    sum.set(pid, r3((sum.get(pid) ?? 0) + qty));
  }
  const lines = [...sum].map(([productId, qty]) => {
    const p = db.prepare('SELECT name, kind FROM products WHERE id = ?').get(productId) ?? fail('Mahsulot topilmadi');
    if (p.kind !== 'finished') fail(`"${p.name}": faqat tayyor mahsulot o'tkaziladi`);
    const fresh = freshQty(db, from.warehouseId, productId);
    if (qty > fresh + EPS) fail(`"${p.name}": omborda yangisi ${Math.max(0, fresh)} ta, ${qty} ta o'tkazib bo'lmaydi`);
    return { productId, qty };
  });
  return db.transaction(() => {
    const d = createDoc(db, { type: 'transfer', uuid, from, to: { warehouseId: ret }, lines, note: "Yaroqsizga o'tkazish" }, { actor, userId });
    db.prepare("UPDATE docs SET source = 'expire' WHERE id = ?").run(d.id);
    postDoc(db, d.id, actor);
    return docDetail(db, d.id);
  })();
}
