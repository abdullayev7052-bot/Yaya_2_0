// "Partiya" cards (2026-12-16): between the technologist's quyma and the accepted finished
// goods there is no stock, only counts. See docs/CHANGELOG.md.
//
// - Saving a pour / packing opens a card with its count. Every later stage of the Tex karta
//   only writes its own count on the card: no stock moves, no cost, no piece wage, and a wrong
//   count never stops the next stage.
// - What a card will use (quyma, containers) is reserved: stock on hand − open cards = free.
// - When the storekeeper accepts, every difference is settled first (a typing mistake: the
//   count is corrected; "Sababli": the missing units are written off, moved to Muddati o'tgan or
//   given to Oxliq, as the ordinary documents do it; who pays is not asked any more, 2026-12-27). Only then is everything
//   posted, by the ordinary tasks (pour → stages → Tayyor mahsulot ombori) in one go, so
//   costs, wages and reports come out of the same code as before.
// - A finished product with no Quyish / Qadoqlash (Ishlab chiqarish -> Sovuqxona -> Tayyor, e.g.
//   by the barrel) gets its card when the technologist finishes it (kind 'made'). Its goods are
//   real stock with a cost already and wait at Ishlab chiqarish until the acceptance.
// - Off until the switch-over day (setting 'erp_batches').
import { randomUUID } from 'node:crypto';
import { getSetting, setSetting } from '../settings.js';
import { StockError, addAlert, cancelDocTx, commonStore, createDoc, docLabel, getDoc, homeOf, insertMove, nextNumber, pnl, productBalance, r2, r3, revalueLot, setReservedBy, stageLeftovers, statusBalance, takeOut } from './stock.js';
import { cancelTask, cleanWorkers, completeTask, createTask, closeAlerts, keepTask, pourLimit, pourRange, recipeDetail, setOnMade, taskDetail, texApply, unitLimit, weightKg } from './production.js';
import { getStage, prevStage, productMap, stageByCode, texRecipe } from './stages.js';
import { shareFill } from './fillshare.js';
import { createOxliq, oxliqWhy } from './oxliq.js';
import { expireFromStage } from './expire.js';

const EPS = 0.0005;
const nowIso = () => new Date().toISOString();
const J = (v) => (v ? JSON.parse(v) : null);
const fail = (m, d) => { throw new StockError(m, d); };
const PACKS = new Set(['pack', 'label']);
const SIDE = new Set(['returns', 'reprocess_ok', 'reprocess_bad']);
const START = new Set(['pour', 'pack']);
const DRAIN_MAX = 0.1; // "Quyma tugadi" may add at most this share of what was poured
const productOf = (db, id) => db.prepare('SELECT * FROM products WHERE id = ?').get(Number(id));
const isPack = (db, id) => PACKS.has(productOf(db, id)?.kind);

export const batchesOn = (db) => getSetting(db, 'erp_batches') === '1';

// What must be settled before switching: work and stock still standing at the stages, and
// products whose Tex karta never reaches the Tayyor mahsulot ombori.
export function batchReady(db) {
  const left = stageLeftovers(db);
  const codes = db.prepare(`SELECT p.id, p.name, GROUP_CONCAT(w.stage_code) AS codes FROM product_stages ps JOIN products p ON p.id = ps.product_id
    JOIN warehouses w ON w.id = ps.stage_id WHERE p.active = 1 AND p.kind = 'finished' GROUP BY p.id ORDER BY p.name`).all();
  return {
    on: batchesOn(db),
    // the technologist's own quyma may stay: it is real stock
    items: left.items.filter((x) => !(x.code === 'produce' && x.kind === 'semi' && x.qty > 0)),
    tasks: left.tasks.filter((t) => ['pour', 'pack'].includes(t.kind)), sent: left.sent,
    noFinish: codes.filter((p) => { const c = (p.codes ?? '').split(','); return c.some((x) => START.has(x)) && !c.includes('finished'); }).map(({ id, name }) => ({ id, name })),
    open: db.prepare("SELECT COUNT(*) n FROM prod_batches WHERE status = 'open'").get().n,
  };
}
export function setBatchMode(db, on) {
  const s = batchReady(db);
  if (on && (s.items.length || s.tasks.length || s.sent.length)) fail('Avval bosqichlardagi qoldiq va ochiq ishlarni yakunlang', s);
  if (!on && s.open) fail(`${s.open} ta ochiq partiya bor. Avval ularni qabul qiling yoki bekor qiling`, s);
  setSetting(db, 'erp_batches', on ? '1' : '0');
  return batchReady(db);
}

// ---------------------------------------------------------------- reading
const rowOf = (db, id) => db.prepare('SELECT * FROM prod_batches WHERE id = ?').get(Number(id));
const stepsOf = (db, id) => db.prepare(`SELECT s.*, w.name AS stage, w.stage_code AS code, u.name AS user_name FROM prod_batch_steps s
  JOIN warehouses w ON w.id = s.stage_id LEFT JOIN users u ON u.id = s.user_id WHERE s.batch_id = ? ORDER BY s.sort`).all(id).map((s) => ({ ...s, workers: J(s.workers) ?? [] }));
export const batchLabel = (b) => `P-${b.number}${b.part > 1 ? `/${b.part}` : ''}`;
export function batchDetail(db, id) {
  const b = rowOf(db, id);
  if (!b) return null;
  const p = productOf(db, b.product_id);
  const steps = stepsOf(db, b.id);
  let last = null;
  for (const s of steps) { s.shown = last; s.diff = s.qty != null && last != null ? r3(s.qty - last) : null; if (s.qty != null) last = s.qty; }
  return {
    ...b, label: batchLabel(b), inputs: (J(b.inputs) ?? []).map((l) => ({ ...l, product: productOf(db, l.productId)?.name, unit: productOf(db, l.productId)?.unit })), result: J(b.result),
    product: p?.name, unit: p?.unit, oxliq_why: p ? oxliqWhy(p) : null, steps, current: last, differs: steps.some((s) => s.diff), missing: steps.filter((s) => s.qty == null).map((s) => s.stage),
    log: db.prepare('SELECT action, data, actor, at FROM prod_batch_log WHERE batch_id = ? ORDER BY id').all(b.id).map((x) => ({ ...x, data: J(x.data) })),
  };
}
export function listBatches(db, { status = 'open', stageId = null, from = null, to = null, limit = 300 } = {}) {
  const where = []; const args = [];
  if (status) { where.push('b.status = ?'); args.push(status); }
  if (from) { where.push("date(b.created_at, '+5 hours') >= ?"); args.push(from); }
  if (to) { where.push("date(b.created_at, '+5 hours') <= ?"); args.push(to); }
  const st = stageId ? getStage(db, stageId) : null;
  // a stage sees the cards it has not counted yet; the storekeeper every open card
  if (st && st.stage_code !== 'finished') { where.push('EXISTS (SELECT 1 FROM prod_batch_steps s WHERE s.batch_id = b.id AND s.stage_id = ? AND s.qty IS NULL)'); args.push(st.id); }
  return db.prepare(`SELECT b.id FROM prod_batches b ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY b.id ${status === 'open' ? 'ASC' : 'DESC'} LIMIT ?`).all(...args, Math.min(1000, Number(limit) || 300))
    .map((x) => batchDetail(db, x.id));
}

// What the open cards will use: product → qty.
export function reserved(db, { except = null } = {}) {
  const m = new Map();
  for (const b of db.prepare("SELECT id, inputs FROM prod_batches WHERE status = 'open'").all()) {
    if (b.id === except) continue;
    for (const l of J(b.inputs) ?? []) m.set(l.productId, r3((m.get(l.productId) ?? 0) + l.qty + (l.drain ?? 0)));
  }
  return m;
}
setReservedBy((db) => {
  const m = new Map();
  const add = (k, q) => { if (q > 0) m.set(k, r3((m.get(k) ?? 0) + q)); };
  for (const b of db.prepare("SELECT inputs FROM prod_batches WHERE status = 'open'").all()) {
    for (const l of J(b.inputs) ?? []) {
      if (l.made) { add(`${l.productId}:made`, l.qty); continue; } // not in the sellable place yet
      const w = Math.min(Number(l.washed) || 0, l.qty);
      add(`${l.productId}:washed`, w); add(`${l.productId}:new`, r3(l.qty - w + (l.drain ?? 0)));
    }
  }
  return m;
});
export function freeQty(db, productId, opts) {
  const all = db.prepare(`SELECT COALESCE(SUM(m.qty), 0) q FROM stock_moves m JOIN warehouses w ON w.id = m.warehouse_id
    WHERE m.product_id = ? AND w.kind NOT IN ('vehicle', 'expired')`).get(productId).q;
  const held = reserved(db, opts).get(Number(productId)) ?? 0;
  return { total: r3(all), reserved: held, free: r3(all - held) };
}

// ---------------------------------------------------------------- writing
// One entry per uuid: the offline queue may send the same thing twice.
const seenLog = (db, uuid) => (uuid ? db.prepare('SELECT batch_id FROM prod_batch_log WHERE uuid = ?').get(String(uuid).slice(0, 80))?.batch_id : null);
const log = (db, uuid, batchId, action, data, actor) => db.prepare('INSERT INTO prod_batch_log (uuid, batch_id, action, data, actor, at) VALUES (?, ?, ?, ?, ?, ?)')
  .run(uuid ? String(uuid).slice(0, 80) : randomUUID(), batchId, action, JSON.stringify(data), actor, nowIso());
const openBatch = (db, id) => {
  const b = rowOf(db, id) ?? fail('Partiya topilmadi');
  if (b.status !== 'open') fail(b.status === 'accepted' ? 'Partiya omborga qabul qilingan' : 'Partiya bekor qilingan');
  return b;
};
const posQty = (v, p) => {
  const q = v === '' || v == null ? NaN : r3(v);
  if (!(q > 0)) fail('Sonini kiriting');
  if (p?.unit === 'dona' && !Number.isInteger(q)) fail(`"${p.name}": butun son kiriting`);
  return q;
};
const wageAt = (db, productId, stageId) => db.prepare(`SELECT w.amount FROM product_stages ps JOIN wage_types w ON w.id = ps.wage_type_id
  WHERE ps.product_id = ? AND ps.stage_id = ?`).get(productId, stageId)?.amount ?? 0;
const teamOf = (db, workers, userId, paid) => (paid ? cleanWorkers(db, workers, userId) : [userId]);

// Checks a pour exactly as a task would (recipe, variants) and gives its materials,
// leaving nothing behind.
function planOf(db, { stageId, productId, units, lines, extra }, who) {
  db.prepare('SAVEPOINT batch_plan').run();
  try {
    const t = createTask(db, { uuid: randomUUID(), stageId, productId, units, lines, extra }, who);
    return { recipeId: t.recipe_id, kind: t.kind, lines: J(t.plan).lines.filter((l) => l.qty > 0) };
  } finally { db.prepare('ROLLBACK TO batch_plan').run(); db.prepare('RELEASE batch_plan').run(); }
}

// "Partiya: Ochiq" on the Tex karta: the quyma comes from the open partiya of the stage before, so a
// pour never takes more than is there (user rule 2026-12-25). "Ombordan" products are not held.
// lines: [{ productId, qty }]; except: a card being corrected; was: what that card already took.
export function checkOpen(db, { stageId, productId, lines, except = null, was = [] }) {
  if (productOf(db, productId)?.batch_from === 'stock') return;
  const from = prevStage(db, productId, stageId);
  if (!from) return;
  for (const l of lines) {
    const p = productOf(db, l.productId);
    if (!p || isPack(db, p.id) || !(p.kind === 'semi' || homeOf(db, p.id) === from)) continue;
    const need = r3(l.qty);
    if (need <= (was.find((x) => x.productId === p.id)?.qty ?? 0) + EPS) continue;
    const free = r3(productBalance(db, { warehouseId: from }, p.id) - (reserved(db, { except }).get(p.id) ?? 0));
    if (need <= free + EPS) continue;
    // with separate warehouses a quyma kept in one of them may give it all
    if (!commonStore(db) && db.prepare(`SELECT 1 FROM stock_moves m JOIN warehouses w ON w.id = m.warehouse_id WHERE m.product_id = ? AND w.id NOT IN (?, ?)
      AND w.kind NOT IN ('vehicle', 'expired') GROUP BY w.id HAVING SUM(m.qty) >= ?`).get(p.id, from, stageId, need - EPS)) continue;
    fail(`Ochiq partiyada yetarli mahsulot yo'q. ${p.name}: bosqichda ${Math.max(0, free)} ${p.unit}, kerak ${need} ${p.unit}`, { openShort: { productId: p.id, free, need } });
  }
}
// Boshlash of one product: the task is made and the open partiya is checked in one go.
export const startPour = (db, body, who) => db.transaction(() => {
  const t = createTask(db, body, who);
  if (batchesOn(db) && START.has(t.kind) && t.status === 'open') { const plan = J(t.plan); checkOpen(db, { stageId: t.stage_id, productId: plan.productId, lines: plan.lines }); }
  return t;
})();

// Quyish / Qadoqlash: opens the card (or, with batchId, corrects an open one).
// drain: "Quyma tugadi" — what is left of the quyma goes into this card's cost.
export function pourBatch(db, body, { actor, userId }) {
  return db.transaction(() => {
    const done = seenLog(db, body.uuid);
    if (done) return batchDetail(db, done);
    const old = body.batchId ? openBatch(db, body.batchId) : null;
    if (!old && !batchesOn(db)) fail('Partiya tartibi hali yoqilmagan');
    const productId = old?.product_id ?? Number(body.productId);
    const p = productOf(db, productId) ?? fail('Mahsulot topilmadi');
    const st = getStage(db, old?.stage_id ?? body.stageId);
    if (!st || !START.has(st.stage_code)) fail('Quyish yoki Qadoqlash bosqichini tanlang');
    const units = posQty(body.units, p);
    // a correction that names only the count keeps the materials, the people and "Quyma tugadi"
    const was = old ? J(old.inputs) : [];
    const lines = body.lines ?? was.filter((l) => l.lineId != null).map(({ drain, ...l }) => l);
    const extra = body.extra ?? was.filter((l) => l.lineId == null).map(({ drain, ...l }) => l);
    const drain = body.drain ?? was.some((l) => l.drain);
    const plan = planOf(db, { stageId: st.id, productId, units, lines, extra }, { actor, userId });
    const fills = plan.lines.filter((l) => !isPack(db, l.productId));
    checkOpen(db, { stageId: st.id, productId, lines: fills, except: old?.id, was });
    const kg = r3(fills.reduce((a, l) => a + weightKg(productOf(db, l.productId), l.qty), 0));
    // the product's weight limit: first a warning; confirmed ("force") the stages go on, but the
    // storekeeper cannot accept the card until the leader approves the weight
    const pr = pourRange(unitLimit(db, productId), kg);
    let limitNote = null;
    if (pr && (units < pr.min || (pr.max != null && units > pr.max))) {
      const per = Math.round((kg * 1000) / units);
      const text = `${pr.min} va ${pr.max ?? '∞'} dona orasida bo'lishi kerak (1 donaga ${per} gr chiqyapti, ruxsat ${pr.lo ?? 0}–${pr.hi ?? '∞'} gr)`;
      if (!body.force) fail(`${text}. Mahsulot vazniga yoki soniga e'tibor bering`, { pourLimit: { min: pr.min, max: pr.max, per } });
      limitNote = text;
    }
    if (drain && fills.length) {
      const l = fills[0];
      const from = prevStage(db, productId, st.id);
      const rest = from ? r3(productBalance(db, { warehouseId: from }, l.productId) - (reserved(db, { except: old?.id }).get(l.productId) ?? 0) - l.qty) : 0;
      if (rest > l.qty * DRAIN_MAX + EPS) fail(`Quymadan hali ${rest} kg qolgan — "Quyma tugadi" uchun bu juda ko'p. Avval qolganini quying`, { rest });
      if (rest > EPS) l.drain = rest;
    }
    const paid = !!db.prepare('SELECT 1 FROM recipe_rates WHERE recipe_id = ? LIMIT 1').get(plan.recipeId) || wageAt(db, productId, st.id) > 0;
    const team = teamOf(db, body.workers ?? (old ? stepsOf(db, old.id)[0].workers : undefined), old?.user_id ?? userId, paid);
    let id = old?.id;
    if (old) {
      db.prepare('UPDATE prod_batches SET inputs = ?, limit_note = ?, note = COALESCE(?, note) WHERE id = ?').run(JSON.stringify(plan.lines), limitNote, body.note ?? null, id);
      db.prepare('UPDATE prod_batch_steps SET qty = ?, workers = ?, at = ? WHERE batch_id = ? AND stage_id = ?').run(units, JSON.stringify(team), nowIso(), id, st.id);
    } else {
      const map = productMap(db, productId).filter((s) => !SIDE.has(s.code));
      const i = map.findIndex((s) => s.id === st.id);
      if (map.at(-1)?.code !== 'finished') fail(`"${p.name}" Tex kartasi "Tayyor mahsulot ombori" bilan tugamagan — admin Tex kartani to'g'rilasin`);
      const n = db.prepare('SELECT COALESCE(MAX(number), 0) + 1 n FROM prod_batches').get().n;
      id = Number(db.prepare(`INSERT INTO prod_batches (uuid, number, product_id, stage_id, recipe_id, kind, inputs, limit_note, note, user_id, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), n, productId, st.id, plan.recipeId, plan.kind, JSON.stringify(plan.lines), limitNote, body.note ?? null, userId, actor, nowIso()).lastInsertRowid);
      const ins = db.prepare('INSERT INTO prod_batch_steps (batch_id, stage_id, sort, qty, user_id, workers, at) VALUES (?, ?, ?, ?, ?, ?, ?)');
      ins.run(id, st.id, 0, units, userId, JSON.stringify(team), nowIso());
      map.slice(i + 1, -1).forEach((s, k) => ins.run(id, s.id, k + 1, null, null, null, null));
    }
    closeAlerts(db, 'batchId', id, actor);
    db.prepare('UPDATE prod_batches SET limit_state = ?, limit_by = NULL, limit_answer = NULL WHERE id = ?').run(limitNote ? 'wait' : null, id);
    if (limitNote) addAlert(db, 'prod.limit', `${batchLabel(rowOf(db, id))} (${p.name}): ${units} dona — ${limitNote}. Tasdiqlang yoki rad eting.`, { batchId: id, userIds: [old?.user_id ?? userId] });
    log(db, body.uuid, id, old ? 'pour_edit' : 'pour', { units, lines: plan.lines, ...(limitNote ? { limit: limitNote } : {}) }, actor);
    return batchDetail(db, id);
  })();
}

// ---------------------------------------------------------------- made by the technologist
const madeLine = (b) => (b.kind === 'made' ? J(b.inputs)[0] : null);
// Does this product go on from the technologist without being poured or packed?
function madeRoute(db, productId, stageId) {
  if (productOf(db, productId)?.kind !== 'finished') return null;
  const map = productMap(db, productId).filter((s) => !SIDE.has(s.code));
  return map[0]?.id === stageId && map.length > 1 && map.at(-1).code === 'finished' && !map.some((s) => START.has(s.code)) ? map : null;
}
function openMade(db, { map, productId, lotId, qty, task, actor }) {
  const n = db.prepare('SELECT COALESCE(MAX(number), 0) + 1 n FROM prod_batches').get().n;
  const inputs = [{ productId, qty, made: true, lotId, taskId: task.id }];
  const id = Number(db.prepare(`INSERT INTO prod_batches (uuid, number, product_id, stage_id, recipe_id, kind, inputs, user_id, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, 'made', ?, ?, ?, ?)`).run(randomUUID(), n, productId, map[0].id, task.recipe_id, JSON.stringify(inputs), task.user_id, actor, nowIso()).lastInsertRowid);
  const ins = db.prepare('INSERT INTO prod_batch_steps (batch_id, stage_id, sort, qty, user_id, workers, at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  ins.run(id, map[0].id, 0, qty, task.user_id, JSON.stringify([task.user_id]), nowIso());
  map.slice(1, -1).forEach((s, k) => ins.run(id, s.id, k + 1, null, null, null, null));
  log(db, null, id, 'pour', { units: qty, taskId: task.id }, actor);
  return id;
}
// What of a finished task's goods still stands at the technologist's stage, a card a lot.
function madeLots(db, task, actor) {
  for (const l of db.prepare(`SELECT m.lot_id, m.product_id, ROUND(SUM(m.qty), 3) AS qty FROM stock_moves m JOIN lots l ON l.id = m.lot_id
    WHERE l.doc_id = ? AND m.warehouse_id = ? GROUP BY m.lot_id HAVING SUM(m.qty) > ${EPS}`).all(task.doc_id, task.stage_id)) {
    const map = madeRoute(db, l.product_id, task.stage_id);
    const has = db.prepare("SELECT inputs FROM prod_batches WHERE kind = 'made' AND status = 'open'").all().some((x) => J(x.inputs)[0].lotId === l.lot_id);
    if (map && !has) openMade(db, { map, productId: l.product_id, lotId: l.lot_id, qty: l.qty, task, actor });
  }
}
setOnMade({
  route: (db, productId, stageId) => (batchesOn(db) ? madeRoute(db, productId, stageId) : null),
  done: (db, task, actor) => { if (batchesOn(db) && ['produce', 'prep'].includes(getStage(db, task.stage_id)?.stage_code) && task.doc_id) madeLots(db, task, actor); },
  cancelled: (db, task, actor, reason) => {
    for (const b of db.prepare("SELECT * FROM prod_batches WHERE kind = 'made' AND status = 'open'").all().filter((x) => madeLine(x).taskId === task.id)) {
      db.prepare("UPDATE prod_batches SET status = 'cancelled', cancel_reason = ? WHERE id = ?").run(String(reason).slice(0, 300), b.id);
      log(db, null, b.id, 'cancel', { reason }, actor);
    }
  },
});
// Once (2026-12-17): goods finished after the Partiya mode was switched on, before such cards
// existed, stand at Ishlab chiqarish where nobody sees them: they get their cards.
export function openMadeLeftovers(db) {
  if (!batchesOn(db) || getSetting(db, 'fix_made_cards_v1')) return;
  db.transaction(() => {
    const st = stageByCode(db, 'produce');
    if (st) for (const t of db.prepare("SELECT * FROM prod_tasks WHERE status = 'done' AND stage_id = ? AND doc_id IS NOT NULL ORDER BY id").all(st.id)) madeLots(db, t, 'system');
    setSetting(db, 'fix_made_cards_v1', '1');
  })();
}
// The count the technologist wrote was wrong: the lot takes the right quantity and keeps its
// whole cost (doc IT); nothing else changes.
function fitMade(db, b, line, qty, note, { actor, userId, key }) {
  const at = { warehouseId: b.stage_id };
  const d = r3(qty - line.qty);
  let id = null;
  if (Math.abs(d) > EPS) {
    id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, to_wh, source, note, created_by, created_by_id, posted_by, posted_at)
      VALUES (?, 'prod_fix', ?, 'posted', ?, ?, ?, 'production', ?, ?, ?, ?, ?)`)
      .run(`${key}-made`, nextNumber(db, 'prod_fix'), nowIso(), b.stage_id, b.stage_id, note, actor, userId, actor, nowIso()).lastInsertRowid);
    const ctx = { doc: getDoc(db, id), at: nowIso(), touched: new Set() };
    const lid = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, meta, sort) VALUES (?, ?, ?, ?, 0)')
      .run(id, b.product_id, Math.abs(d), JSON.stringify(d > 0 ? { role: 'out', to: b.stage_id } : { role: 'in', from: b.stage_id })).lastInsertRowid);
    insertMove(db, ctx, { lineId: lid, productId: b.product_id, lotId: line.lotId, h: at, qty: d, cost: 0, kind: 'count' });
  }
  // also after a correction that took an earlier fix back
  const now = db.prepare('SELECT SUM(qty) q, SUM(cost) c FROM stock_moves WHERE lot_id = ? AND warehouse_id = ?').get(line.lotId, b.stage_id);
  const q0 = db.prepare(`SELECT ROUND(SUM(m.qty), 3) q FROM stock_moves m JOIN lots l ON l.id = m.lot_id JOIN docs d ON d.id = m.doc_id
    WHERE m.lot_id = ? AND (m.doc_id = l.doc_id OR (d.type = 'prod_fix' AND m.line_id IN (SELECT id FROM doc_lines WHERE doc_id = d.id) AND d.uuid LIKE '%-made'))`).get(line.lotId).q;
  if (now.q > EPS) db.prepare('UPDATE lots SET unit_cost = ?, qty0 = ? WHERE id = ?').run(now.c / now.q, q0, line.lotId);
  return id;
}

// The pouring screens stay as they were (Boshlash → Yakunlash): the started task moves nothing,
// and finishing it opens the card. The task itself is closed and left out of the journals.
export function finishPour(db, task, body, { actor, userId }) {
  return db.transaction(() => {
    const t = db.prepare('SELECT * FROM prod_tasks WHERE id = ?').get(task.id);
    const was = J(t.result)?.card;
    if (was) return batchDetail(db, was);
    if (t.status !== 'open') fail('Topshiriq yopiq');
    const plan = J(t.plan);
    const given = new Map((Array.isArray(body?.lines) ? body.lines : []).map((l) => [Number(l.productId), l]));
    const lines = plan.lines.map((l) => {
      const g = given.get(l.productId);
      return g ? { ...l, qty: g.qty, washed: g.washed ?? 0 } : l;
    });
    const b = pourBatch(db, { uuid: `task-${t.uuid}`, stageId: t.stage_id, productId: plan.productId, units: body?.outputQty ?? plan.factor, lines: lines.filter((l) => l.lineId != null),
      extra: lines.filter((l) => l.lineId == null), workers: body?.workers, force: body?.force, drain: !!body?.drain, note: body?.note }, { actor, userId });
    db.prepare("UPDATE prod_tasks SET status = 'cancelled', cancel_reason = ?, result = ? WHERE id = ?").run(b.label, JSON.stringify({ card: b.id }), t.id);
    return b;
  })();
}
// ---------------------------------------------------------------- "Multi quyish"
// Several products of one quyma poured / packed in one go: one weighed kg, shared out by the
// products' standard weights inside their limits. Each product is an ordinary started task (they
// share plan.multi) and becomes its own card, so stages, wages and reports know nothing new.
const multiTasks = (db, id) => db.prepare("SELECT * FROM prod_tasks WHERE json_extract(plan, '$.multi') = ? ORDER BY id").all(String(id));
const gramsOf = (db, productId) => {
  const lim = unitLimit(db, productId);
  const g = productOf(db, productId).netto_g || (lim ? ((lim.min ?? lim.max) + (lim.max ?? lim.min)) / 2 : 0);
  if (!(g > 0)) fail(`"${productOf(db, productId).name}": vazni (netto) yozilmagan, shuning uchun taqsimlab bo'lmaydi`);
  return { g, lo: lim?.min ?? null, hi: lim?.max ?? null };
};
function multiShare(db, rows, qty) {
  const kg = r3(qty);
  if (!(kg > 0)) fail('Sarflangan quyma miqdorini kiriting');
  return shareFill(rows.map((x) => ({ n: x.units, ...gramsOf(db, x.productId) })), kg);
}
export function startMulti(db, body, { actor, userId }) {
  return db.transaction(() => {
    if (!batchesOn(db)) fail('Partiya tartibi hali yoqilmagan');
    const id = String(body.uuid || randomUUID()).slice(0, 60);
    if (multiTasks(db, id).length) return multiDetail(db, id); // sent twice
    const st = getStage(db, body.stageId);
    if (!st || !START.has(st.stage_code)) fail('Quyish yoki Qadoqlash bosqichini tanlang');
    const items = Array.isArray(body.items) ? body.items : [];
    if (items.length < 2 || new Set(items.map((x) => Number(x.productId))).size !== items.length) fail('Kamida ikkita har xil mahsulot tanlang');
    const rows = items.map((x) => {
      const productId = Number(x.productId);
      const p = productOf(db, productId) ?? fail('Mahsulot topilmadi');
      const rid = texRecipe(db, productId, st.id) ?? fail(`"${p.name}" Tex kartasida bu bosqich uchun tarkib tanlanmagan`);
      const fills = texApply(db, recipeDetail(db, rid), productId).lines.filter((l) => !PACKS.has(l.product_kind));
      if (fills.length !== 1 || !(weightKg(productOf(db, fills[0].product_id), 1) === 1)) fail(`"${p.name}": faqat bitta quymadan (kg) chiqadigan mahsulot birga quyiladi`);
      return { productId, units: posQty(x.units, p), fill: fills[0], lines: (Array.isArray(x.lines) ? x.lines : []).filter((l) => Number(l.lineId) !== fills[0].id) };
    });
    if (new Set(rows.map((x) => `${x.fill.product_id}:${prevStage(db, x.productId, st.id)}`)).size !== 1) fail("Faqat bitta quymadan chiqadigan mahsulotlarni birga quyish mumkin");
    const kg = multiShare(db, rows, body.qty);
    multiOpen(db, st.id, rows, rows[0].fill.product_id, body.qty);
    rows.forEach((x, i) => {
      const t = createTask(db, { uuid: `${id}-${x.productId}`, stageId: st.id, productId: x.productId, units: x.units,
        lines: [...x.lines.map(({ qty, ...l }) => l), { lineId: x.fill.id, qty: kg[i] }] }, { actor, userId });
      db.prepare("UPDATE prod_tasks SET plan = json_set(plan, '$.multi', ?) WHERE id = ?").run(id, t.id);
    });
    return multiDetail(db, id);
  })();
}
// one "Ochiq" product among them is enough: the whole kg must be in the open partiya
function multiOpen(db, stageId, rows, fillId, qty) {
  const open = rows.find((x) => productOf(db, x.productId).batch_from !== 'stock');
  if (open) checkOpen(db, { stageId, productId: open.productId, lines: [{ productId: fillId, qty: r3(qty) }] });
}
const fillLine = (db, t) => J(t.plan).lines.find((l) => !isPack(db, l.productId));
export function multiDetail(db, id) {
  const all = multiTasks(db, id);
  if (!all.length) return null;
  const open = all.filter((t) => t.status === 'open');
  const list = open.length ? open : all;
  const fillId = fillLine(db, list[0]).productId;
  const from = prevStage(db, J(list[0].plan).productId, list[0].stage_id);
  return {
    id: String(id), status: open.length ? 'open' : 'closed', stage_id: list[0].stage_id, user_id: list[0].user_id,
    qty: r3(list.reduce((a, t) => a + fillLine(db, t).qty, 0)), held: list.some((t) => productOf(db, J(t.plan).productId).batch_from !== 'stock'),
    fill: { productId: fillId, product: productOf(db, fillId).name, unit: productOf(db, fillId).unit, free: from ? freeAt(db, from, fillId) : null, common: !!commonStore(db) },
    paid: list.some((t) => !!db.prepare('SELECT 1 FROM recipe_rates WHERE recipe_id = ? LIMIT 1').get(t.recipe_id)),
    items: list.map((t) => { const d = taskDetail(db, t.id); return { ...d, ...pourLimit(db, d.product_id) }; }),
  };
}
export function finishMulti(db, id, body, { actor }) {
  return db.transaction(() => {
    const all = multiTasks(db, id);
    if (!all.length) fail('Topshiriq topilmadi');
    const open = all.filter((t) => t.status === 'open');
    if (!open.length) { // sent twice
      const cards = all.map((t) => J(t.result)?.card).filter(Boolean);
      return cards.length ? cards.map((c) => batchDetail(db, c)) : fail('Topshiriq yopiq');
    }
    const given = new Map((Array.isArray(body?.items) ? body.items : []).map((x) => [Number(x.productId), x]));
    const rows = open.map((t) => {
      const plan = J(t.plan); const g = given.get(plan.productId) ?? {};
      return { t, plan, productId: plan.productId, units: posQty(g.units ?? plan.factor, productOf(db, plan.productId)), washed: g.washed };
    });
    const fillId = fillLine(db, open[0]).productId;
    const qty = body?.qty ?? open.reduce((a, t) => a + fillLine(db, t).qty, 0);
    const kg = multiShare(db, rows, qty);
    multiOpen(db, open[0].stage_id, rows, fillId, qty);
    return rows.map((x, i) => finishPour(db, x.t, {
      outputQty: x.units, workers: body?.workers, force: true, // the limit is only a warning; the leader answers each card
      lines: x.plan.lines.map((l) => (isPack(db, l.productId) ? { productId: l.productId, qty: l.qty, washed: x.washed ?? l.washed ?? 0 } : { productId: l.productId, qty: kg[i] })),
    }, { actor, userId: x.t.user_id }));
  })();
}
export const cancelMulti = (db, id, actor, reason) => db.transaction(() => {
  const open = multiTasks(db, id).filter((t) => t.status === 'open');
  if (!open.length) fail('Topshiriq yopiq');
  for (const t of open) cancelTask(db, t.id, actor, reason);
  return { ok: true };
})();

// The quyma this pour takes: how much is free for it (for "Quyma tugadi" and "Qoladi").
export function fillOf(db, task) {
  const pid = J(task.plan)?.productId;
  const l = (J(task.plan)?.lines ?? []).find((x) => productOf(db, x.productId)?.kind === 'semi');
  const from = l && prevStage(db, pid, task.stage_id);
  // held: "Partiya: Ochiq" — never below zero
  return from ? { productId: l.productId, free: freeAt(db, from, l.productId), max: DRAIN_MAX, held: productOf(db, pid)?.batch_from !== 'stock' && !!commonStore(db) } : null;
}
export const freeAt = (db, warehouseId, productId) => r3(productBalance(db, { warehouseId }, productId) - (reserved(db).get(Number(productId)) ?? 0));

// What a stage sees: the open cards it has not counted yet. ready: every stage before has
// written its count. The storekeeper's stage gets every open card.
export function cardsFor(db, stage) {
  return listBatches(db, { stageId: stage.id }).map((b) => {
    const my = b.steps.find((s) => s.stage_id === stage.id);
    const before = my ? b.steps.filter((s) => s.sort < my.sort) : b.steps;
    const last = before.filter((s) => s.qty != null).at(-1);
    // the storekeeper waits for the leader's word on the weight
    const held = !my && ['wait', 'rejected'].includes(b.limit_state) ? [b.limit_state === 'wait' ? "Rahbar vazn tasdig'ini" : `Rahbar rad etdi: ${b.steps[0].stage} to'g'ri`] : [];
    return {
      batch_id: b.id, label: b.label, product_id: b.product_id, product: b.product, unit: b.unit, qty: last.qty, from: last.stage_id, from_name: last.stage,
      ready: !held.length && before.every((s) => s.qty != null), wait_for: [...before.filter((s) => s.qty == null).map((s) => s.stage), ...held], paid: wageAt(db, b.product_id, stage.id) > 0, at: b.created_at,
    };
  }).sort((a, b) => Number(b.ready) - Number(a.ready) || a.batch_id - b.batch_id);
}
// What went into a poured / packed card by weight (not its containers), and the count allowed for it.
function pouredOf(db, x) {
  if (x.sort !== 0 || x.kind === 'made') return {};
  const kg = r3((J(x.inputs) ?? []).filter((l) => !isPack(db, l.productId)).reduce((a, l) => a + weightKg(productOf(db, l.productId), l.qty), 0));
  return { kg, range: pourRange(unitLimit(db, x.product_id), kg) };
}
// "Oxirgi ishlarim": the open cards this person wrote a count on, to correct it before acceptance.
export function myCards(db, userId) {
  return db.prepare(`SELECT s.batch_id, s.stage_id, s.sort, s.qty, s.at, w.name AS stage, b.number, b.part, b.kind, b.inputs, b.product_id, b.limit_state, b.limit_answer, p.name AS product, p.unit,
      NOT EXISTS (SELECT 1 FROM prod_batch_steps n WHERE n.batch_id = s.batch_id AND n.sort > s.sort AND n.qty IS NOT NULL) AS last
    FROM prod_batch_steps s JOIN prod_batches b ON b.id = s.batch_id JOIN products p ON p.id = b.product_id JOIN warehouses w ON w.id = s.stage_id
    WHERE b.status = 'open' AND s.user_id = ? AND s.qty IS NOT NULL AND NOT (b.kind = 'made' AND s.sort = 0) ORDER BY s.at DESC LIMIT 60`).all(userId).map(({ inputs, ...x }) => ({ ...x, ...pouredOf(db, { ...x, inputs }), label: batchLabel(x), last: !!x.last }));
}
// "Oxirgi ishlarim": counts this person wrote on cards the storekeeper has accepted since,
// with the count as it was settled (was: what the person wrote, when it was changed).
export function myDone(db, userId, days = 7) {
  return db.prepare(`SELECT s.batch_id, s.stage_id, s.sort, s.qty, s.at, w.name AS stage, b.number, b.part, b.kind, b.inputs, b.product_id, b.result, p.name AS product, p.unit
    FROM prod_batch_steps s JOIN prod_batches b ON b.id = s.batch_id JOIN products p ON p.id = b.product_id JOIN warehouses w ON w.id = s.stage_id
    WHERE b.status = 'accepted' AND s.user_id = ? AND s.qty IS NOT NULL AND s.at >= ? AND NOT (b.kind = 'made' AND s.sort = 0) ORDER BY s.at DESC LIMIT 60`)
    .all(userId, new Date(Date.now() - days * 86400e3).toISOString()).map(({ result, inputs, ...x }) => {
      const qty = J(result)?.counts?.find((c) => c.stageId === x.stage_id)?.qty ?? x.qty;
      return { ...x, kg: pouredOf(db, { ...x, inputs }).kg, label: batchLabel(x), qty, was: Math.abs(qty - x.qty) > EPS ? x.qty : null, done: true };
    });
}
// "Partiya" → Bugun tugallangan: what was counted today at these stages, by anyone.
export function todayDone(db, stageIds) {
  if (!stageIds.length) return [];
  return db.prepare(`SELECT s.batch_id, s.stage_id, s.sort, s.qty, s.at, u.name AS user_name, b.number, b.part, b.kind, b.inputs, b.product_id, b.status, b.result, p.name AS product, p.unit
    FROM prod_batch_steps s JOIN prod_batches b ON b.id = s.batch_id JOIN products p ON p.id = b.product_id LEFT JOIN users u ON u.id = s.user_id
    WHERE b.status IN ('open', 'accepted') AND s.qty IS NOT NULL AND s.stage_id IN (${stageIds.map(() => '?').join(',')}) AND date(s.at, '+5 hours') = date('now', '+5 hours')
      AND NOT (b.kind = 'made' AND s.sort = 0) ORDER BY s.at DESC LIMIT 200`)
    .all(...stageIds).map(({ result, inputs, ...x }) => ({ ...x, qty: J(result)?.counts?.find((c) => c.stageId === x.stage_id)?.qty ?? x.qty, kg: pouredOf(db, { ...x, inputs }).kg, label: batchLabel(x), done: x.status === 'accepted' }));
}
// The last accepted cards, for the storekeeper's corrections.
export const acceptedCards = (db, days = 3) => db.prepare(`SELECT id FROM prod_batches WHERE status = 'accepted' AND accepted_at >= ? ORDER BY accepted_at DESC LIMIT 60`)
  .all(new Date(Date.now() - days * 86400e3).toISOString()).map((x) => batchDetail(db, x.id))
  .map((b) => ({ batch_id: b.id, label: b.label, product: b.product, unit: b.unit, qty: b.result.qty, at: b.accepted_at, by: b.accepted_by }));

// "Qolgani keyin": the card becomes two. The part counted now keeps this card, the rest goes
// to a new one with its share of the counts and materials. Returns the new card's id.
function splitBatch(db, b, qty, actor) {
  const steps = stepsOf(db, b.id);
  const poured = steps[0].qty;
  if (!(poured - qty > EPS)) fail("Qolgan qism yo'q — \"Shu bo'ldi\" ni tanlang");
  const k = qty / poured;
  const mine = []; const rest = [];
  for (const l of J(b.inputs)) {
    const pack = isPack(db, l.productId);
    const q = r3(l.qty * k); const w = Math.min(l.washed ?? 0, q); const d = l.drain ? r3(l.drain * k) : 0;
    mine.push({ ...l, qty: q, ...(pack ? { washed: w } : {}), ...(l.drain ? { drain: d } : {}) });
    rest.push({ ...l, qty: r3(l.qty - q), ...(pack ? { washed: r3((l.washed ?? 0) - w) } : {}), ...(l.drain ? { drain: r3(l.drain - d) } : {}) });
  }
  const root = b.parent_id ?? b.id;
  const part = db.prepare('SELECT COUNT(*) n FROM prod_batches WHERE parent_id = ?').get(root).n + 2;
  const id = Number(db.prepare(`INSERT INTO prod_batches (uuid, number, part, parent_id, product_id, stage_id, recipe_id, kind, inputs, limit_note, limit_state, limit_by, limit_answer, note, user_id, created_by, created_at)
    SELECT ?, number, ?, ?, product_id, stage_id, recipe_id, kind, ?, limit_note, limit_state, limit_by, limit_answer, note, user_id, created_by, created_at FROM prod_batches WHERE id = ?`)
    .run(randomUUID(), part, root, JSON.stringify(rest), b.id).lastInsertRowid);
  db.prepare('UPDATE prod_batches SET inputs = ? WHERE id = ?').run(JSON.stringify(mine), b.id);
  for (const s of steps) {
    const q = s.qty == null ? null : Math.min(s.qty, qty);
    const left = s.qty == null ? null : r3(s.qty - q);
    db.prepare('INSERT INTO prod_batch_steps (batch_id, stage_id, sort, qty, user_id, workers, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, s.stage_id, s.sort, left > 0 ? left : null, s.user_id, s.qty == null ? null : JSON.stringify(s.workers), s.at);
    if (s.qty != null) db.prepare('UPDATE prod_batch_steps SET qty = ? WHERE batch_id = ? AND stage_id = ?').run(q, b.id, s.stage_id);
  }
  log(db, null, b.id, 'split', { qty, rest: id }, actor);
  log(db, null, id, 'split_from', { from: b.id, qty: r3(poured - qty) }, actor);
  return id;
}
// The leader's answer on a card outside its weight limit (all its parts at once). Rejected: the
// author corrects the count, or the card is cancelled; it cannot be accepted meanwhile.
export function answerLimit(db, id, ok, note, actor) {
  if (!ok && !String(note ?? '').trim()) fail('Rad etish sababini yozing');
  return db.transaction(() => {
    const b = openBatch(db, id);
    if (!b.limit_state || b.limit_state === 'ok') fail("Bu partiya tasdiq kutmayapti");
    for (const x of db.prepare("SELECT id FROM prod_batches WHERE number = ? AND status = 'open' AND limit_state IN ('wait', 'rejected')").all(b.number)) {
      db.prepare('UPDATE prod_batches SET limit_state = ?, limit_by = ?, limit_answer = ? WHERE id = ?').run(ok ? 'ok' : 'rejected', actor, String(note ?? '').trim().slice(0, 300) || null, x.id);
      closeAlerts(db, 'batchId', x.id, actor);
      log(db, null, x.id, ok ? 'limit_ok' : 'limit_no', { note: note || null }, actor);
    }
    return batchDetail(db, b.id);
  })();
}
export const limitWaiting = (db) => db.prepare("SELECT id FROM prod_batches WHERE status = 'open' AND limit_state = 'wait' ORDER BY id").all().map((x) => batchDetail(db, x.id));
// Cards sent back to this person
export const limitRejected = (db, userId) => db.prepare("SELECT id FROM prod_batches WHERE status = 'open' AND limit_state = 'rejected' AND user_id = ? ORDER BY id").all(userId).map((x) => batchDetail(db, x.id));

// Fewer than shown: the worker says whether the rest comes later or this is all.
function askRest(db, b, qty, shown, rest, actor) {
  if (shown == null || !(shown - qty > EPS) || rest === 'done') return null;
  if (rest !== 'later') fail(`${shown} dan ${r3(shown - qty)} tasi kam. Qolgani keyin qilinadimi yoki shu bo'ldimi?`, { askRest: { shown, qty, left: r3(shown - qty) } });
  return splitBatch(db, b, qty, actor);
}

// A stage writes its count (or corrects it, until the card is accepted).
// seen: the count that was on the worker's screen. When the stage before has corrected its own since,
// the correction is not a new job for this one: nothing is asked and nothing is split off for it.
export function stepBatch(db, id, { uuid, stageId, qty, rest, workers, seen }, { actor, userId }) {
  return db.transaction(() => {
    const done = seenLog(db, uuid);
    if (done) return batchDetail(db, done);
    const b = openBatch(db, id);
    const steps = stepsOf(db, b.id);
    const s = steps.find((x) => x.stage_id === Number(stageId));
    if (!s || s.sort === 0) fail("Bu partiya bu bosqichdan o'tmaydi");
    const q = posQty(qty, productOf(db, b.product_id));
    const before = steps.filter((x) => x.sort < s.sort && x.qty != null).at(-1).qty;
    const shown = seen > 0 ? Math.min(before, r3(seen)) : before;
    // a later stage has counted already, or this is a correction: nothing to split off
    const whole = s.qty != null || steps.some((x) => x.sort > s.sort && x.qty != null);
    const restId = askRest(db, b, q, shown, whole ? 'done' : rest, actor);
    const team = teamOf(db, workers, userId, wageAt(db, b.product_id, s.stage_id) > 0);
    db.prepare('UPDATE prod_batch_steps SET qty = ?, user_id = ?, workers = ?, at = ? WHERE batch_id = ? AND stage_id = ?').run(q, userId, JSON.stringify(team), nowIso(), b.id, s.stage_id);
    log(db, uuid, b.id, s.qty == null ? 'step' : 'step_edit', { stage: s.stage, from: s.qty, qty: q, ...(restId ? { restId } : {}) }, actor);
    return { ...batchDetail(db, b.id), restId };
  })();
}

export function cancelBatch(db, id, reason, actor) {
  if (!String(reason ?? '').trim()) fail('Bekor qilish sababini yozing');
  return db.transaction(() => {
    const b = openBatch(db, id);
    if (b.kind === 'made') fail(`Mahsulot tayyorlangan va "${getStage(db, b.stage_id).name}"da turibdi — partiyani alohida bekor qilib bo'lmaydi. Qabul qiling, kamini farq sifatida hal qiling`);
    db.prepare("UPDATE prod_batches SET status = 'cancelled', cancel_reason = ? WHERE id = ?").run(String(reason).slice(0, 300), b.id);
    closeAlerts(db, 'batchId', b.id, actor);
    log(db, null, b.id, 'cancel', { reason }, actor);
    return batchDetail(db, b.id);
  })();
}

// ---------------------------------------------------------------- acceptance
// body.qty: what the storekeeper counted; counts: [{ stageId, qty }] — the corrected counts
// (the ones not given stay); losses: [{ stageId, action: 'writeoff' | 'expired' | 'oxliq' }] — what
// happened to the units missing at that stage (the last stage: the Tayyor ombori). Every stage is
// paid for its own count. charge ('company' | 'staff' | 'cost', userId): cards settled before
// 2026-12-27 and phones not updated yet.
// Unsettled differences are refused with details.settle: which stages differ and by how much.
const LOSS_ACTIONS = new Set(['writeoff', 'expired', 'oxliq']);
function settleCounts(db, b, body, finId) {
  const p = productOf(db, b.product_id);
  const given = new Map((Array.isArray(body.counts) ? body.counts : []).map((c) => [Number(c.stageId), posQty(c.qty, p)]));
  const rows = stepsOf(db, b.id).map((s) => ({ stageId: s.stage_id, stage: s.stage, entered: s.qty, qty: given.get(s.stage_id) ?? s.qty, userId: s.user_id, workers: s.workers }));
  rows.push({ stageId: finId, stage: getStage(db, finId).name, entered: posQty(body.qty, p), qty: posQty(body.qty, p), final: true });
  // a stage nobody filled in: the same as the next one, and nobody is paid for it
  for (let i = rows.length - 2; i >= 0; i--) if (rows[i].entered == null) { rows[i].qty ??= rows[i + 1].qty; rows[i].skipped = true; }
  const losses = new Map((Array.isArray(body.losses) ? body.losses : []).map((l) => [Number(l.stageId), l]));
  const open = [];
  for (let i = 1; i < rows.length; i++) {
    const d = r3(rows[i - 1].qty - rows[i].qty);
    if (Math.abs(d) <= EPS) continue;
    const l = losses.get(rows[i].stageId);
    if (d > 0 && l && LOSS_ACTIONS.has(l.action)) {
      const why = l.action === 'oxliq' ? oxliqWhy(p) : null;
      if (why) fail(`Oxliqqa berib bo'lmaydi. "${p.name}": ${why}`);
      rows[i].loss = { qty: d, action: l.action };
      continue;
    }
    if (!(d > 0 && l && ['company', 'staff', 'cost'].includes(l.charge))) {
      open.push({ stageId: rows[i].stageId, stage: rows[i].stage, beforeId: rows[i - 1].stageId, before: rows[i - 1].stage, had: rows[i - 1].qty, now: rows[i].qty, diff: r3(-d) });
      continue;
    }
    if (l.charge === 'staff' && !db.prepare('SELECT 1 FROM users WHERE id = ? AND COALESCE(is_staff, 1) = 1').get(Number(l.userId))) fail('Zarar kimning hisobiga yozilishini tanlang');
    rows[i].loss = { qty: d, charge: l.charge, userId: l.charge === 'staff' ? Number(l.userId) : null };
  }
  if (open.length) fail('Sonlar farq qilyapti. Avval farqni hal qiling', { settle: open });
  return rows;
}
function lossReason(db) {
  const name = 'Bosqichda kamchilik';
  return db.prepare("SELECT id FROM stock_reasons WHERE name = ? AND section = 'warehouse' AND active = 1").get(name)?.id
    ?? Number(db.prepare("INSERT INTO stock_reasons (name, charge, sort, section) VALUES (?, 'company', 90, 'warehouse')").run(name).lastInsertRowid);
}
const docOfTask = (db, id) => db.prepare('SELECT doc_id FROM prod_tasks WHERE id = ?').get(id).doc_id;
const lotOf = (db, taskId) => db.prepare('SELECT id FROM lots WHERE doc_id = ? ORDER BY id DESC LIMIT 1').get(docOfTask(db, taskId)).id;

// Everything the card did, posted at once. Returns the tasks and documents, in order.
function postBatch(db, b, rows, { actor, userId }) {
  const out = { tasks: [], docs: [] };
  const label = batchLabel(b);
  const key = `batch-${b.id}-${b.revision}`;
  const own = madeLine(b);
  const inputs = own ? [] : J(b.inputs).map((l) => {
    if (!isPack(db, l.productId)) return { ...l, qty: r3(l.qty + (l.drain ?? 0)) };
    if (!l.washed) return l;
    // washed containers used up meanwhile: new ones instead
    const have = Math.max(0, ...db.prepare('SELECT id FROM warehouses WHERE active = 1').all().map((w) => statusBalance(db, { warehouseId: w.id }, l.productId, 'washed')));
    return { ...l, washed: Math.min(l.washed, have) };
  });
  const first = rows[0];
  if (own) {
    const fix = fitMade(db, b, own, first.qty, `${label}: ${first.stage} soni tuzatildi (${own.qty} → ${first.qty})`, { actor, userId, key });
    if (fix) out.docs.push(fix);
  } else {
  const t = createTask(db, { uuid: key, stageId: b.stage_id, productId: b.product_id, units: first.qty, lines: inputs.filter((l) => l.lineId != null), extra: inputs.filter((l) => l.lineId == null) }, { actor, userId: b.user_id });
  // accepting the card is the approval of its limits; a missing receipt never stops it (batch)
  db.prepare("UPDATE prod_tasks SET status = 'approval', result = ? WHERE id = ?")
    .run(JSON.stringify({ batch: b.id, lines: J(t.plan).lines, outputQty: first.qty, workers: first.workers, note: label }), t.id);
  completeTask(db, t.id, null, { actor, approve: true });
  out.tasks.push(t.id);
  }
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const lot = own && i === 1 ? own.lotId : null; // its own goods, not an older batch's
    const k = keepTask(db, { uuid: `${key}-${r.stageId}`, stageId: r.stageId, productId: b.product_id, qty: r.qty, workers: r.workers, note: label },
      { actor, userId: r.userId ?? userId, noWage: !!r.skipped || !!r.final, lot }).task;
    out.tasks.push(k.id);
    if (!r.loss) continue;
    const from = rows[i - 1].stageId;
    const note = `${label}: ${rows[i - 1].stage} → ${r.stage} kamchilik`;
    if (r.loss.action) {
      const at = { uuid: `${key}-lost-${r.stageId}`, note: `${label}: ${r.stage}` };
      const line = { productId: b.product_id, qty: r.loss.qty };
      if (r.loss.action === 'oxliq') out.docs.push(createOxliq(db, { ...at, lines: [line] }, { actor, userId, from: { stageId: from, lot, atStage: r.stageId } }).id);
      else if (r.loss.action === 'expired') out.docs.push(expireFromStage(db, { ...at, ...line, stageId: from, atStage: r.stageId, lot }, { actor, userId }));
      else {
        const id = createDoc(db, { ...at, type: 'writeoff', from: { warehouseId: from }, reasonId: lossReason(db), chargeCompany: true, lines: [line] }, { actor, userId, lot }).id;
        db.prepare("UPDATE docs SET meta = json_set(COALESCE(meta, '{}'), '$.at_stage', ?) WHERE id = ?").run(r.stageId, id);
        out.docs.push(id);
      }
      continue;
    }
    if (r.loss.charge !== 'cost') {
      out.docs.push(createDoc(db, { type: 'writeoff', uuid: `${key}-lost-${r.stageId}`, from: { warehouseId: from }, reasonId: lossReason(db),
        ...(r.loss.userId ? { chargeUserId: r.loss.userId } : { chargeCompany: true }), lines: [{ productId: b.product_id, qty: r.loss.qty }], note }, { actor, userId, lot }).id);
      continue;
    }
    // into the cost: the lost units leave and the ones that went on carry what they cost
    const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, to_wh, source, note, created_by, created_by_id, posted_by, posted_at)
      VALUES (?, 'prod_fix', ?, 'posted', ?, ?, ?, 'production', ?, ?, ?, ?, ?)`)
      .run(`${key}-lost-${r.stageId}`, nextNumber(db, 'prod_fix'), nowIso(), from, r.stageId, note, actor, userId, actor, nowIso()).lastInsertRowid);
    const ctx = { doc: getDoc(db, id), at: nowIso(), touched: new Set() };
    const lid = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, meta, sort) VALUES (?, ?, ?, ?, 0)').run(id, b.product_id, r.loss.qty, JSON.stringify({ role: 'in', from })).lastInsertRowid);
    const cost = takeOut(db, ctx, { productId: b.product_id, h: { warehouseId: from }, qty: r.loss.qty, lineId: lid, kind: 'loss', lot }).reduce((a, x) => a + x.cost, 0);
    revalueLot(db, ctx, lotOf(db, k.id), r2(cost));
    out.docs.push(id);
  }
  return { ...out, lotId: lotOf(db, out.tasks.at(-1)) };
}
const settledOf = (rows) => rows.map(({ stageId, stage, entered, qty, skipped, loss }) => ({ stageId, stage, entered, qty, ...(skipped ? { skipped } : {}), ...(loss ? { lost: loss } : {}) })); // "lost": a key named "loss" is hidden from people without costs

export function acceptBatch(db, id, body, { actor, userId, leader = false }) {
  return db.transaction(() => {
    const done = seenLog(db, body.uuid);
    if (done) return batchDetail(db, done);
    const b = openBatch(db, id);
    if (['wait', 'rejected'].includes(b.limit_state)) {
      if (!leader) fail(b.limit_state === 'wait' ? "1 donasining vazni limitdan tashqarida. Rahbar tasdiqlagandan keyin qabul qilinadi" : "Rahbar vaznni rad etgan. Avval quygan xodim sonini tuzatishi kerak");
      answerLimit(db, b.id, true, null, actor);
    }
    const q = posQty(body.qty, productOf(db, b.product_id));
    const finId = stageByCode(db, 'finished')?.id ?? fail('Tayyor mahsulot ombori topilmadi');
    const shown = stepsOf(db, b.id).filter((s) => s.qty != null).at(-1).qty;
    const restId = askRest(db, b, q, shown, body.counts || body.losses ? 'done' : body.rest, actor);
    const now = rowOf(db, b.id); // a split changed its materials
    const rows = settleCounts(db, now, body, finId);
    const res = postBatch(db, now, rows, { actor, userId });
    db.prepare("UPDATE prod_batches SET status = 'accepted', accepted_by = ?, accepted_at = ?, result = ? WHERE id = ?")
      .run(actor, nowIso(), JSON.stringify({ ...res, counts: settledOf(rows), qty: q }), b.id);
    log(db, body.uuid, b.id, 'accept', { counts: settledOf(rows), ...(restId ? { restId } : {}) }, actor);
    return { ...batchDetail(db, b.id), restId };
  })();
}

// A mistake found after acceptance: the card is posted again with the right counts (same body
// as acceptBatch, plus note). Goods already sold keep their sale; their cost takes the new
// figure and the gap goes to "Tannarx farqi".
export function correctBatch(db, id, body, { actor, userId }) {
  return db.transaction(() => {
    const done = seenLog(db, body.uuid);
    if (done) return batchDetail(db, done);
    const b0 = rowOf(db, id) ?? fail('Partiya topilmadi');
    if (b0.status !== 'accepted') fail('Faqat qabul qilingan partiya tuzatiladi');
    if (!String(body.note ?? '').trim()) fail('Tuzatish sababini yozing');
    const old = J(b0.result);
    const finId = stageByCode(db, 'finished').id;
    // counts / losses not given stay as they were settled
    const counts = old.counts.filter((c) => c.stageId !== finId && !c.skipped).map((c) => ({ stageId: c.stageId, qty: c.qty }));
    for (const c of Array.isArray(body.counts) ? body.counts : []) {
      const x = counts.find((y) => y.stageId === Number(c.stageId));
      if (x) x.qty = c.qty; else counts.push(c);
    }
    const losses = [...old.counts.filter((c) => c.lost).map((c) => ({ stageId: c.stageId, ...c.lost })), ...(Array.isArray(body.losses) ? body.losses : [])];
    const b = { ...b0, revision: b0.revision + 1 };
    const rows = settleCounts(db, b, { qty: body.qty ?? old.qty, counts, losses }, finId);
    const reason = `Tuzatish: ${String(body.note).slice(0, 200)}`;
    const docs = [...old.docs, ...old.tasks.map((t) => docOfTask(db, t))].sort((x, y) => y - x);
    for (const d of old.docs) checkUnused(db, d);
    for (const d of docs) {
      cancelDocTx(db, getDoc(db, d), actor, reason, { force: true, exact: true });
      db.prepare('DELETE FROM lot_sources WHERE doc_id = ?').run(d);
      db.prepare('DELETE FROM neg_links WHERE doc_id = ?').run(d);
    }
    for (const t of old.tasks) db.prepare("UPDATE prod_tasks SET status = 'cancelled', cancel_reason = ?, milk_qty = 0 WHERE id = ?").run(reason, t);
    db.prepare('UPDATE prod_batches SET revision = ? WHERE id = ?').run(b.revision, b.id);
    const res = postBatch(db, b, rows, { actor, userId });
    carryOver(db, old.lotId, res, docs);
    const left = db.prepare('SELECT ROUND(COALESCE(SUM(qty), 0), 3) q FROM stock_moves WHERE lot_id = ? AND warehouse_id = ?').get(res.lotId, finId).q;
    if (left < -EPS) fail(`Bu partiyadan allaqachon ko'proq chiqib ketgan: kamida ${r3(rows.at(-1).qty - left)} bo'lishi kerak`);
    db.prepare('UPDATE prod_batches SET result = ? WHERE id = ?').run(JSON.stringify({ ...res, counts: settledOf(rows), qty: rows.at(-1).qty }), b.id);
    log(db, body.uuid, b.id, 'correct', { note: body.note, from: old.counts, counts: settledOf(rows) }, actor);
    return batchDetail(db, b.id);
  })();
}
// What a "Sababli" document of the card gave (Oxliq, washed jars, Muddati o'tgan) must still be there.
function checkUnused(db, id) {
  const d = getDoc(db, id);
  if (d.status === 'cancelled') fail(`${docLabel(d)} alohida bekor qilingan, shuning uchun bu partiyani tuzatib bo'lmaydi`);
  if (d.type !== 'oxliq' && d.source !== 'expire') return;
  for (const m of db.prepare('SELECT product_id, warehouse_id, lot_id, SUM(qty) q FROM stock_moves WHERE doc_id = ? AND qty > 0 GROUP BY product_id, warehouse_id, lot_id').all(id)) {
    const left = db.prepare('SELECT ROUND(COALESCE(SUM(qty), 0), 3) q FROM stock_moves WHERE product_id = ? AND warehouse_id = ? AND lot_id IS ?').get(m.product_id, m.warehouse_id, m.lot_id).q;
    if (left < m.q - EPS) fail(`Bu partiyani tuzatib bo'lmaydi: ${docLabel(d)} dagi "${productOf(db, m.product_id).name}" allaqachon ishlatilgan`);
  }
}
// What happened to the old lot since (sales, loads, transfers) now belongs to the new one.
function carryOver(db, oldLot, res, ownDocs) {
  const not = ownDocs.map(() => '?').join(',');
  const outside = db.prepare(`SELECT warehouse_id, holder_id, SUM(qty) q, SUM(cost) c, SUM(CASE WHEN kind = 'reval' THEN cost ELSE 0 END) rv FROM stock_moves
    WHERE lot_id = ? AND doc_id NOT IN (${not}) GROUP BY warehouse_id, holder_id`).all(oldLot, ...ownDocs);
  if (!outside.length) return;
  const ctx = { doc: getDoc(db, docOfTask(db, res.tasks.at(-1))), at: nowIso(), touched: new Set() };
  const n = db.prepare('SELECT product_id, unit_cost, qty0 FROM lots WHERE id = ?').get(res.lotId);
  const unit = n.unit_cost + outside.reduce((a, x) => a + x.rv, 0) / n.qty0; // later cost changes stay with the goods
  db.prepare('UPDATE lots SET unit_cost = ? WHERE id = ?').run(unit, res.lotId);
  let gap = 0;
  for (const x of outside) {
    const d = r2(x.q * unit - (x.c - x.rv));
    if (Math.abs(d) < 0.005) continue;
    insertMove(db, ctx, { productId: n.product_id, lotId: res.lotId, h: x.warehouse_id ? { warehouseId: x.warehouse_id } : { userId: x.holder_id }, qty: 0, cost: d, kind: 'reval' });
    gap -= d;
  }
  db.prepare(`UPDATE stock_moves SET lot_id = ? WHERE lot_id = ? AND doc_id NOT IN (${not})`).run(res.lotId, oldLot, ...ownDocs);
  db.prepare('UPDATE lot_sources SET source_lot_id = ? WHERE source_lot_id = ?').run(res.lotId, oldLot);
  pnl(db, ctx, 'cost_variance', r2(gap), 'Partiya tuzatildi: sotilgan qismi');
}
