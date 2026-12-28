// Yaroqli / Yaroqsiz qayta ishlash: the reverse of pouring (and Oxliq's rule).
// Expired products wait in "Vozvrat ombori" (returned "muddati o'tgan", at cost). On a
// product's Tex karta, after Vozvrat, one or both reprocessing stages are on — each names
// the "Qayta ishlangan" product it becomes (Suzma 5%, Achigan qatiq...).
//
// The reprocessor works in two steps:
//  1. Boshlash — picks products and quantities from Vozvrat: they move to the stage.
//  2. Yakunlash — per product: the containers and labels from its Tex karta go back to
//     their own warehouses "Yuvilgan" at the last purchase price; the rest of the cost
//     becomes the recycled product (kg, by netto weight — the worker may change the kg,
//     the total cost stays). Containers / labels that did not come out are told with a
//     reason: their cost (the same last price) goes to a company expense or to the staff
//     member chosen — never onto the kg product, and the container's own price never moves.
// Several products in one run are each costed apart. Cancelling reverses it exactly.
import { randomUUID } from 'node:crypto';
import { StockError, addIn, cancelDocTx, chargeStaff, getDoc, placeOf, recycledWarehouse, washedWarehouse, lastPurchaseCost, moveStock, nextNumber, pnl, productBalance, reasonLine, lossPnl, r2, r3, takeOut } from './stock.js';
import { stageByCode } from './stages.js';

const fail = (msg, details) => { throw new StockError(msg, details); };
const nowIso = () => new Date().toISOString();
const J = (v) => { try { return v ? JSON.parse(v) : {}; } catch { return {}; } };
const EPS = 0.0005;

export const REPROCESS_CODES = { reprocess_ok: 'Yaroqli qayta ishlash', reprocess_bad: 'Yaroqsiz qayta ishlash' };
export const isReprocess = (code) => Object.hasOwn(REPROCESS_CODES, code ?? '');

// The "Yaroqsiz qayta ishlash" stage exists once, right after "Yaroqli qayta ishlash".
export function ensureReprocessStages(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'warehouses'").get()) return;
  if (!db.prepare('SELECT 1 FROM warehouses WHERE is_stage = 1 LIMIT 1').get()) return;
  if (db.prepare("SELECT 1 FROM warehouses WHERE stage_code = 'reprocess_bad'").get()) return;
  const after = db.prepare("SELECT sort FROM warehouses WHERE stage_code IN ('reprocess_ok', 'returns') ORDER BY sort DESC LIMIT 1").get()?.sort
    ?? db.prepare('SELECT MAX(sort) s FROM warehouses WHERE is_stage = 1').get().s ?? 0;
  db.prepare("INSERT INTO warehouses (name, kind, is_stage, stage_code, stage_type, sort, allow_negative, warn_negative) VALUES ('Yaroqsiz qayta ishlash', 'stage', 1, 'reprocess_bad', 'change', ?, 1, 1)")
    .run(after + 5);
}

const returnsStage = (db) => stageByCode(db, 'returns') ?? fail('Vozvrat ombori topilmadi');
export const reprocessStages = (db) => db.prepare("SELECT id, name, stage_code AS code FROM warehouses WHERE is_stage = 1 AND active = 1 AND stage_code IN ('reprocess_ok', 'reprocess_bad') ORDER BY sort, id").all();
const stageOf = (db, id) => {
  const st = db.prepare('SELECT * FROM warehouses WHERE id = ? AND is_stage = 1 AND active = 1').get(Number(id));
  if (!st || !isReprocess(st.stage_code)) fail('Qayta ishlash bosqichini tanlang');
  return st;
};
// What a product becomes at this stage (its Tex karta), and why it cannot be reprocessed.
function plan(db, p, stageId) {
  const fill = db.prepare('SELECT f.id, f.name, f.unit FROM product_stages ps JOIN products f ON f.id = ps.fill_id WHERE ps.product_id = ? AND ps.stage_id = ?').get(p.id, stageId);
  const to = fill ? placeOf(db, fill.id) ?? recycledWarehouse(db) : null;
  const why = !p.netto_g ? "netto og'irligi yozilmagan" : !fill ? 'Tex kartada qayta ishlangan mahsulot tanlanmagan'
    : !to ? "Sozlamalarda \"Qayta ishlangan mahsulot ombori\" tanlanmagan" : null;
  return { fill, to, why };
}

// Products waiting in Vozvrat whose Tex karta has this stage on.
export function reprocessProducts(db, stageId, { showStock = false } = {}) {
  const st = stageOf(db, stageId);
  const ret = returnsStage(db);
  return db.prepare(`SELECT p.id, p.name, p.unit, p.netto_g, p.pack_id, p.label_id, pk.name AS pack, lb.name AS label FROM product_stages ps
    JOIN products p ON p.id = ps.product_id LEFT JOIN products pk ON pk.id = p.pack_id LEFT JOIN products lb ON lb.id = p.label_id
    WHERE ps.stage_id = ? AND p.active = 1 ORDER BY p.name`).all(st.id).map((p) => {
    const { fill, why } = plan(db, p, st.id);
    const qty = productBalance(db, { warehouseId: ret.id }, p.id);
    return { id: p.id, name: p.name, unit: p.unit, netto_g: p.netto_g, pack: p.pack, label: p.label, fill: fill?.name ?? null, fill_unit: fill?.unit ?? null,
      ready: !why, why, qty, _has: qty > EPS };
  }).filter((p) => p._has).map(({ _has, qty, ...p }) => ({ ...p, ...(showStock ? { qty } : {}) }));
}

const mergeLines = (raw) => {
  const m = new Map();
  for (const l of Array.isArray(raw) ? raw : []) {
    const q = r3(Number(l.qty));
    if (q > 0) m.set(Number(l.productId), r3((m.get(Number(l.productId)) ?? 0) + q));
  }
  return [...m];
};

// 1. Boshlash: the chosen products move from Vozvrat to the stage.
export function startReprocess(db, b, { actor, userId }) {
  const u = String(b?.uuid || randomUUID()).slice(0, 80);
  const ex = db.prepare("SELECT id FROM docs WHERE uuid = ? AND type = 'reprocess'").get(u);
  if (ex) return reprocessDetail(db, ex.id);
  const st = stageOf(db, b?.stageId);
  const ret = returnsStage(db);
  const lines = mergeLines(b?.lines).map(([pid, qty]) => {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(pid);
    if (!p || !db.prepare('SELECT 1 FROM product_stages WHERE product_id = ? AND stage_id = ?').get(pid, st.id)) fail(`Bu mahsulot Tex kartasida "${st.name}" yoqilmagan`);
    const { why } = plan(db, p, st.id);
    if (why) fail(`"${p.name}": ${why}`);
    const have = productBalance(db, { warehouseId: ret.id }, pid);
    if (qty > have + EPS) fail(`"${p.name}": Vozvrat omborida ${have} ${p.unit} bor`, { productId: pid, have });
    return { p, qty };
  });
  if (!lines.length) fail('Kamida bitta mahsulot tanlang');
  return db.transaction(() => {
    const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, to_wh, source, note, meta, created_by, created_by_id)
      VALUES (?, 'reprocess', ?, 'posted', ?, ?, ?, 'reprocess', ?, ?, ?, ?)`).run(u, nextNumber(db, 'reprocess'), nowIso(), ret.id, st.id,
      b.note ? String(b.note).slice(0, 300) : null, JSON.stringify({ phase: 'open' }), actor, userId).lastInsertRowid);
    const ctx = { doc: getDoc(db, id), at: nowIso(), touched: new Set() };
    const ins = db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, unit_cost, meta, sort) VALUES (?, ?, ?, ?, ?, ?)');
    lines.forEach((l, i) => {
      const lid = Number(ins.run(id, l.p.id, l.qty, null, JSON.stringify({ role: 'in' }), i).lastInsertRowid);
      const cost = r2(moveStock(db, ctx, { productId: l.p.id, from: { warehouseId: ret.id }, to: { warehouseId: st.id }, qty: l.qty, lineId: lid, kind: 'reprocess' })
        .reduce((a, x) => a + x.cost, 0));
      db.prepare('UPDATE doc_lines SET unit_cost = ? WHERE id = ?').run(r2(cost / l.qty), lid);
    });
    db.prepare('UPDATE docs SET posted_by = ?, posted_at = ? WHERE id = ?').run(actor, nowIso(), id);
    return reprocessDetail(db, id);
  })();
}

// What should come out of one line (shown before Yakunlash).
function expectOf(db, line, stageId) {
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(line.product_id);
  const { fill, to } = plan(db, p, stageId);
  const part = (pid) => (pid ? { product_id: pid, product: db.prepare('SELECT name FROM products WHERE id = ?').get(pid)?.name, qty: line.qty, unit_cost: lastPurchaseCost(db, pid) } : null);
  return { pack: part(p.pack_id), label: part(p.label_id), fill_id: fill?.id ?? null, fill: fill?.name ?? null, fill_unit: fill?.unit ?? 'kg', to,
    kg: r3((line.qty * (p.netto_g ?? 0)) / 1000) };
}

// 2. Yakunlash. b.lines: [{ lineId, packs, labels, kg, losses: [{ part: 'pack'|'label', reasonId, qty, chargeUserId }] }]
export function finishReprocess(db, id, b, { actor }) {
  const d = getDoc(db, id);
  if (!d || d.type !== 'reprocess') fail('Hujjat topilmadi');
  if (d.status !== 'posted' || J(d.meta).phase !== 'open') fail('Bu qayta ishlash yopilgan');
  const st = stageOf(db, d.to_wh);
  const given = new Map((Array.isArray(b?.lines) ? b.lines : []).map((x) => [Number(x.lineId), x]));
  const ins = db.prepare('SELECT * FROM doc_lines WHERE doc_id = ? ORDER BY sort, id').all(id).filter((l) => J(l.meta).role === 'in');
  const reasonOf = (rid) => db.prepare("SELECT * FROM stock_reasons WHERE id = ? AND section = 'reprocess' AND active = 1").get(Number(rid)) ?? fail('Sababni tanlang');
  return db.transaction(() => {
    const ctx = { doc: d, at: nowIso(), touched: new Set() };
    const insLine = db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, unit_cost, meta, sort) VALUES (?, ?, ?, ?, ?, ?)');
    let sort = 100;
    let total = 0;
    for (const l of ins) {
      const e = expectOf(db, l, st.id);
      const name = db.prepare('SELECT name FROM products WHERE id = ?').get(l.product_id).name;
      if (!e.fill_id || !e.to) fail(`"${name}": Tex kartada qayta ishlangan mahsulot yoki uning ombori yo'q`);
      const g = given.get(l.id) ?? {};
      const cost = r2(takeOut(db, ctx, { productId: l.product_id, h: { warehouseId: st.id }, qty: l.qty, lineId: l.id, kind: 'reprocess', allowNeg: true }).reduce((a, x) => a + x.cost, 0));
      // containers and labels at their last purchase price (scaled down only if they are worth more than the product)
      const parts = [['pack', e.pack], ['label', e.label]].filter(([, x]) => x);
      const sum = parts.reduce((a, [, x]) => a + x.unit_cost * l.qty, 0);
      const k = sum > cost && sum > 0 ? cost / sum : 1;
      let used = 0;
      const losses = Array.isArray(g.losses) ? g.losses : [];
      for (const [part, x] of parts) {
        const unit = r2(x.unit_cost * k);
        const back = g[part === 'pack' ? 'packs' : 'labels'] == null ? l.qty : r3(Number(g[part === 'pack' ? 'packs' : 'labels']));
        if (!(back >= 0) || back > l.qty + EPS) fail(`"${name}": ${part === 'pack' ? 'idish' : 'etiketka'} soni 0 dan ${l.qty} gacha bo'ladi`);
        const missing = r3(l.qty - back);
        const told = losses.filter((y) => y.part === part && Number(y.qty) > 0);
        const toldQty = r3(told.reduce((a, y) => a + r3(Number(y.qty)), 0));
        if (Math.abs(toldQty - missing) > EPS) fail(`"${name}": ${missing} ta ${part === 'pack' ? 'idish' : 'etiketka'} chiqmadi — sababini kiriting (jami ${missing})`);
        if (back > EPS) {
          const lid = Number(insLine.run(id, x.product_id, back, unit, JSON.stringify({ role: 'out', of: l.id, part, status: 'washed' }), sort++).lastInsertRowid);
          const to = washedWarehouse(db) ?? fail('Sozlamalarda "Yuvilgan idishlar ombori" tanlanmagan');
          const lot = addIn(db, ctx, { productId: x.product_id, h: { warehouseId: to }, qty: back, cost: r2(unit * back), lot: { unitCost: unit, seq: sort }, lineId: lid, kind: 'reprocess' });
          db.prepare("UPDATE lots SET status = 'washed' WHERE id = ?").run(lot);
        }
        for (const y of told) {
          const reason = reasonOf(y.reasonId);
          const q = r3(Number(y.qty));
          const c = r2(unit * q);
          const lid = Number(insLine.run(id, x.product_id, q, unit, JSON.stringify({ role: 'loss', of: l.id, part, reason: reason.name, reason_id: reason.id }), sort++).lastInsertRowid);
          if ((reason.effect ?? (reason.charge === 'staff' ? 'staff' : 'company')) === 'staff') {
            const who = Number(y.chargeUserId);
            if (!who || !db.prepare('SELECT 1 FROM users WHERE id = ?').get(who)) fail(`"${reason.name}": qaysi xodim hisobiga yozilishini tanlang`);
            db.prepare('UPDATE doc_lines SET meta = ? WHERE id = ?').run(JSON.stringify({ role: 'loss', of: l.id, part, reason: reason.name, reason_id: reason.id, charge_user: who }), lid);
            chargeStaff(db, ctx, who, c, 'reprocess', `QI-${d.number}: ${x.product} — ${reason.name}`);
          } else {
            lossPnl(db, ctx, reason, 'reprocess', c, `QI-${d.number}: ${x.product} — ${reason.name}`);
          }
        }
        used += r2(unit * l.qty);
      }
      const kg = g.kg == null ? e.kg : r3(Number(g.kg));
      if (!(kg > 0)) fail(`"${name}": chiqqan ${e.fill} miqdorini kiriting`);
      const rest = r2(cost - used);
      const lid = Number(insLine.run(id, e.fill_id, kg, r2(rest / kg), JSON.stringify({ role: 'out', of: l.id, part: 'fill', expected: e.kg }), sort++).lastInsertRowid);
      addIn(db, ctx, { productId: e.fill_id, h: { warehouseId: e.to }, qty: kg, cost: rest, lot: { unitCost: r2(rest / kg), seq: sort }, lineId: lid, kind: 'reprocess' });
      total += rest;
    }
    db.prepare('UPDATE docs SET meta = ?, posted_by = ?, posted_at = ? WHERE id = ?').run(JSON.stringify({ phase: 'done', cost: r2(total), finished_by: actor }), actor, nowIso(), id);
    return reprocessDetail(db, id);
  })();
}

export function cancelReprocess(db, id, reason, actor) {
  const d = getDoc(db, id);
  if (!d || d.type !== 'reprocess') fail('Hujjat topilmadi');
  if (d.status !== 'posted') fail('Bu hujjat allaqachon bekor qilingan');
  db.transaction(() => cancelDocTx(db, d, actor, reason || 'Bekor qilindi'))();
  return reprocessDetail(db, id);
}

export function reprocessDetail(db, id) {
  const d = getDoc(db, id);
  if (!d || d.type !== 'reprocess') return null;
  const m = J(d.meta);
  const rows = db.prepare(`SELECT l.id, l.product_id, p.name AS product, p.unit, l.qty, l.unit_cost, l.meta FROM doc_lines l JOIN products p ON p.id = l.product_id
    WHERE l.doc_id = ? ORDER BY l.sort, l.id`).all(id).map((l) => ({ ...l, meta: J(l.meta) }));
  const name = (wid) => db.prepare('SELECT name FROM warehouses WHERE id = ?').get(wid)?.name ?? null;
  const user = (uid) => (uid ? db.prepare('SELECT name FROM users WHERE id = ?').get(uid)?.name ?? null : null);
  const open = d.status === 'posted' && m.phase === 'open';
  const line = (l) => ({ product_id: l.product_id, product: l.product, unit: l.unit, qty: l.qty, unit_cost: l.unit_cost, cost: r2((l.unit_cost ?? 0) * l.qty) });
  const products = rows.filter((l) => l.meta.role === 'in').map((l) => {
    const outs = rows.filter((x) => x.meta.of === l.id);
    const of = (part, role = 'out') => outs.filter((x) => x.meta.part === part && x.meta.role === role);
    return {
      line_id: l.id, ...line(l),
      ...(open ? { expect: expectOf(db, l, d.to_wh) } : {}),
      packs: of('pack').map(line), labels: of('label').map(line), fill: of('fill').map((x) => ({ ...line(x), expected: x.meta.expected })),
      losses: outs.filter((x) => x.meta.role === 'loss').map((x) => ({ ...line(x), part: x.meta.part, reason: x.meta.reason, charge_user: user(x.meta.charge_user) })),
    };
  });
  return {
    id: d.id, label: `QI-${d.number}`, number: d.number, status: d.status, phase: d.status === 'cancelled' ? 'cancelled' : m.phase ?? 'done',
    doc_date: d.doc_date, note: d.note, created_by: d.created_by, created_by_id: d.created_by_id, finished_by: m.finished_by ?? null, finished_at: m.phase === 'done' ? d.posted_at : null,
    stage_id: d.to_wh, stage: name(d.to_wh), from_id: d.from_wh, from: name(d.from_wh),
    cancelled_by: d.cancelled_by, cancelled_at: d.cancelled_at, cancel_reason: d.cancel_reason,
    products, cost: m.cost ?? null,
  };
}

// actor: with userId, also what this person finished after another began it ("Oxirgi ishlarim")
export function listReprocess(db, { from, to, stageId = null, userId = null, actor = null, phase = null, limit = 300 } = {}) {
  const where = ["type = 'reprocess'"]; const args = [];
  if (from) { where.push("date(doc_date, '+5 hours') >= ?"); args.push(from); }
  if (to) { where.push("date(doc_date, '+5 hours') <= ?"); args.push(to); }
  if (stageId) { where.push('to_wh = ?'); args.push(stageId); }
  if (userId) { where.push(`(created_by_id = ?${actor ? " OR json_extract(meta, '$.finished_by') = ?" : ''})`); args.push(userId, ...(actor ? [actor] : [])); }
  if (phase === 'open') where.push("status = 'posted' AND meta LIKE '%\"phase\":\"open\"%'");
  return db.prepare(`SELECT id FROM docs WHERE ${where.join(' AND ')} ORDER BY doc_date DESC, id DESC LIMIT ?`).all(...args, limit).map((r) => reprocessDetail(db, r.id));
}
