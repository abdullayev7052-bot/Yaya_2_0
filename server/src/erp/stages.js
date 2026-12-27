// Stages and the production map (Yaya 2.0, stage 10). See docs/STAGE10.md.
//
// - A stage is a warehouse (is_stage = 1) shown as "Bosqich". Its keepers run it.
//   Type 'change': the product changes (a recipe: materials, limits, piece rate).
//   Type 'keep': the same product moves on (an optional piece rate per unit).
// - Each product has a map: the stages it passes, in the stages' order. A stage that
//   is off for the product is skipped.
// - Every stage action takes from the previous stage on the map and puts the result
//   in its own warehouse. Taking more than the books say is there sends the previous
//   stage below zero (with an alert); the real goods settle it later at real cost.
// - There is no "in my hands": goods are always in a warehouse or a stage.
import { STAGE_TYPES } from './schema.js';
import { permsOf } from '../permissions.js';
import { TEX_STAGES } from './tex.js';
import { StockError, commonStore, getDoc, holderName, moveStock, nextNumber, productBalance, r3, stockReport } from './stock.js';
import { batchesOn, cardsFor, freeAt } from './batches.js';
import { balanceWarehouses, keepersOf, setKeepers } from './keepers.js';

const EPS = 0.0005;
const nowIso = () => new Date().toISOString();

export const getStage = (db, id) => db.prepare('SELECT * FROM warehouses WHERE id = ? AND is_stage = 1').get(Number(id)) ?? null;
export const stageByCode = (db, code) => db.prepare('SELECT * FROM warehouses WHERE stage_code = ? AND is_stage = 1').get(code) ?? null;
export const keptWarehouses = (db, userId) => db.prepare('SELECT warehouse_id FROM warehouse_keepers WHERE user_id = ?').all(userId).map((r) => r.warehouse_id);
export const isKeeper = (db, userId, whId) => !!db.prepare('SELECT 1 FROM warehouse_keepers WHERE user_id = ? AND warehouse_id = ?').get(userId, whId);

export function stageRow(db, w) {
  return {
    id: w.id, name: w.name, code: w.stage_code, type: w.stage_type, type_label: STAGE_TYPES[w.stage_type] ?? w.stage_type, piece_rate: w.piece_rate,
    sort: w.sort, active: w.active,
    keepers: keepersOf(db, 'stage', w.id),
    recipes: db.prepare('SELECT id, name, kind, product_id, active FROM recipes WHERE stage_id = ? ORDER BY active DESC, sort, name').all(w.id),
    products: db.prepare('SELECT COUNT(*) AS n FROM product_stages WHERE stage_id = ?').get(w.id).n,
  };
}
export const stageList = (db, { all = false } = {}) => db.prepare(`SELECT * FROM warehouses WHERE is_stage = 1 ${all ? '' : 'AND active = 1'} ORDER BY sort, id`).all()
  .map((w) => stageRow(db, w));

// Create or change a stage: name, type, piece rate (for 'keep'), keepers, and its
// place: after = the stage it follows (0 = first).
export function saveStage(db, id, b) {
  const name = b.name === undefined ? undefined : String(b.name ?? '').trim().slice(0, 80);
  if (name !== undefined && !name) throw new StockError('Bosqich nomini yozing');
  const type = b.type === undefined ? undefined : b.type;
  if (type !== undefined && !STAGE_TYPES[type]) throw new StockError("Bosqich turi noto'g'ri");
  const rate = b.pieceRate === undefined ? undefined : (b.pieceRate === '' || b.pieceRate == null ? null : Number(b.pieceRate));
  if (rate !== undefined && rate != null && !(rate >= 0)) throw new StockError("Ishbay haq noto'g'ri");
  return db.transaction(() => {
    let sid = id;
    if (!sid) {
      if (!name || !type) throw new StockError('Nomi va turini kiriting');
      sid = Number(db.prepare("INSERT INTO warehouses (name, kind, is_stage, stage_type, piece_rate, allow_negative, warn_negative, sort) VALUES (?, 'stage', 1, ?, ?, 1, 1, 9999)")
        .run(name, type, type === 'keep' ? rate ?? null : null).lastInsertRowid);
    } else {
      const w = getStage(db, sid);
      if (!w) throw new StockError('Bosqich topilmadi');
      const t = type ?? w.stage_type;
      db.prepare('UPDATE warehouses SET name = COALESCE(?, name), stage_type = ?, piece_rate = ?, active = COALESCE(?, active) WHERE id = ?')
        .run(name ?? null, t, t === 'keep' ? (rate === undefined ? w.piece_rate : rate) : null, b.active == null ? null : Number(!!b.active), sid);
    }
    if (Array.isArray(b.keepers)) {
      setKeepers(db, 'stage', sid, b.keepers);
    }
    if (Array.isArray(b.recipeIds)) {
      db.prepare('UPDATE recipes SET stage_id = NULL WHERE stage_id = ?').run(sid);
      for (const r of b.recipeIds) db.prepare('UPDATE recipes SET stage_id = ? WHERE id = ?').run(sid, Number(r));
    }
    if (b.after !== undefined || !id) placeStage(db, sid, b.after === undefined ? null : Number(b.after));
    return sid;
  })();
}

// Put a stage right after another (0 / null = at the start; undefined target = keep
// at the end) and renumber the order 10, 20, 30...
function placeStage(db, sid, after) {
  const ids = db.prepare('SELECT id FROM warehouses WHERE is_stage = 1 AND id <> ? ORDER BY sort, id').all(sid).map((r) => r.id);
  let at = ids.length;
  if (after === 0) at = 0;
  else if (after) { const i = ids.indexOf(after); if (i >= 0) at = i + 1; }
  ids.splice(at, 0, sid);
  ids.forEach((x, i) => db.prepare('UPDATE warehouses SET sort = ? WHERE id = ?').run((i + 1) * 10, x));
}

// ---------------------------------------------------------------- the production map
// The Tex karta of a finished product: its stages in order, and for each 'change'
// stage the recipe it uses (production: the recipe of its quyma; pouring, packing,
// reprocessing: that recipe).
export function productMap(db, productId) {
  return db.prepare(`SELECT w.id, w.name, w.stage_code AS code, w.stage_type AS type, ps.recipe_id, ps.wage_type_id, ps.fill_id, r.name AS recipe, r.product_id AS recipe_product_id
    FROM product_stages ps JOIN warehouses w ON w.id = ps.stage_id LEFT JOIN recipes r ON r.id = ps.recipe_id
    WHERE ps.product_id = ? AND w.is_stage = 1 AND w.active = 1 ORDER BY w.sort, w.id`).all(productId);
}
// Which recipes may be chosen for a stage of this product's Tex karta: production →
// the quyma (cook) recipes; pouring / packing → that stage's recipes made for this
// product or for any product; reprocessing → the recipes that take this product.
export function texRecipes(db, productId, stage) {
  if (TEX_STAGES.has(stage.stage_code)) return []; // set by the container, label and wage instead
  if (stage.stage_code === 'produce' || stage.stage_code === 'prep') {
    // an Ajratish recipe makes several products: one choice for each (split: 1), kept as the row's fill_id
    return db.prepare(`SELECT r.id, r.name, p.id AS product_id, p.name AS product, r.kind = 'split' AS split FROM recipes r LEFT JOIN recipe_outputs o ON o.recipe_id = r.id AND r.kind = 'split'
      LEFT JOIN products p ON p.id = COALESCE(o.product_id, r.product_id) WHERE r.stage_id = ? AND r.kind IN ('cook', 'split') AND r.active = 1 ORDER BY r.name, r.id, o.sort, o.id`).all(stage.id);
  }
  return db.prepare(`SELECT r.id, r.name, r.product_id, p.name AS product FROM recipes r LEFT JOIN products p ON p.id = r.product_id
    WHERE r.stage_id = ? AND r.active = 1 AND r.kind <> 'separation' AND (r.product_id = ? OR (r.product_id IS NULL AND r.kind IN ('pour','pack'))) ORDER BY r.product_id IS NULL, r.name`).all(stage.id, productId);
}
// entries: [{ stageId, recipeId }] (or plain stage ids). Only finished products.
export function setProductMap(db, productId, entries) {
  const p = db.prepare('SELECT id, name, kind FROM products WHERE id = ?').get(productId);
  if (!p) throw new StockError('Mahsulot topilmadi');
  if (p.kind !== 'finished') throw new StockError('Tex karta faqat tayyor mahsulot uchun');
  const list = (Array.isArray(entries) ? entries : []).map((e) => (typeof e === 'object' && e
    ? { stageId: Number(e.stageId), recipeId: e.recipeId === undefined ? undefined : (e.recipeId ? Number(e.recipeId) : null),
      wageTypeId: e.wageTypeId === undefined ? undefined : (e.wageTypeId ? Number(e.wageTypeId) : null), fillId: e.fillId === undefined ? undefined : (e.fillId ? Number(e.fillId) : null) }
    : { stageId: Number(e), recipeId: undefined }));
  // what is not given stays as it was (a plain list of stage ids keeps the recipes)
  const before = new Map(db.prepare('SELECT stage_id, recipe_id, wage_type_id, fill_id FROM product_stages WHERE product_id = ?').all(productId).map((r) => [r.stage_id, r]));
  for (const e of list) if (e.recipeId === undefined) e.recipeId = before.get(e.stageId)?.recipe_id ?? null;
  const seen = new Set();
  const rows = [];
  // A product is either poured (Quyish) or packed (Qadoqlash), never both: one container and label for it.
  const codes = new Set(list.map((e) => getStage(db, e.stageId)?.stage_code));
  if (codes.has('pour') && codes.has('pack')) throw new StockError("Bir mahsulotda ham Quyish, ham Qadoqlash bo'lmaydi — bittasini yoqing");
  for (const e of list) {
    const st = getStage(db, e.stageId);
    if (!st || seen.has(st.id)) continue;
    seen.add(st.id);
    // Quyish / Qadoqlash: no recipe to choose — the hidden one is rebuilt from the Tex karta; the wage type is kept here
    if (TEX_STAGES.has(st.stage_code)) {
      const wt = e.wageTypeId !== undefined ? e.wageTypeId : before.get(st.id)?.wage_type_id ?? null;
      if (wt && !db.prepare('SELECT 1 FROM wage_types WHERE id = ?').get(wt)) throw new StockError('Ish bay haq turi topilmadi');
      const fill = e.fillId !== undefined ? e.fillId : before.get(st.id)?.fill_id ?? null;
      if (fill && !db.prepare("SELECT 1 FROM products WHERE id = ? AND kind IN ('semi', 'raw', 'main_raw') AND has_variants = 0").get(fill)) throw new StockError("Quyiladigan mahsulot noto'g'ri");
      const keepR = before.get(st.id)?.recipe_id ?? null;
      rows.push({ stageId: st.id, recipeId: keepR && db.prepare('SELECT auto FROM recipes WHERE id = ?').get(keepR)?.auto ? keepR : null, wageTypeId: wt, fillId: fill });
      continue;
    }
    // Yaroqli / Yaroqsiz qayta ishlash: the "Qayta ishlangan" product it becomes
    if (st.stage_code === 'reprocess_ok' || st.stage_code === 'reprocess_bad') {
      const fill = e.fillId !== undefined ? e.fillId : before.get(st.id)?.fill_id ?? null;
      if (!fill) throw new StockError(`"${st.name}": qayta ishlangan mahsulotni tanlang`);
      if (!db.prepare("SELECT 1 FROM products WHERE id = ? AND kind = 'recycled' AND has_variants = 0").get(fill)) throw new StockError(`"${st.name}": faqat "Qayta ishlangan" turidagi mahsulot tanlanadi`);
      rows.push({ stageId: st.id, recipeId: null, wageTypeId: null, fillId: fill });
      continue;
    }
    const wtKeep = e.wageTypeId !== undefined ? e.wageTypeId : before.get(st.id)?.wage_type_id ?? null;
    if (wtKeep && !db.prepare('SELECT 1 FROM wage_types WHERE id = ?').get(wtKeep)) throw new StockError("Qo'shimcha xarajat turi topilmadi");
    let out = null; // which product of an Ajratish recipe is this one's quyma
    if (e.recipeId) {
      if (st.stage_type !== 'change') throw new StockError(`"${st.name}" — o'zgarmas bosqich, unda tarkib bo'lmaydi`);
      const may = texRecipes(db, productId, st).filter((r) => r.id === e.recipeId);
      if (!may.length) throw new StockError(`"${st.name}" uchun bu tarkibni tanlab bo'lmaydi`);
      if (may[0].split) {
        out = e.fillId !== undefined ? e.fillId : before.get(st.id)?.fill_id ?? null;
        if (!may.some((r) => r.product_id === out)) throw new StockError(`"${st.name}": "${may[0].name}" tarkibidan qaysi mahsulot olinishini tanlang`);
      }
    }
    rows.push({ stageId: st.id, recipeId: e.recipeId, fillId: out, wageTypeId: ['produce', 'prep'].includes(st.stage_code) ? null : wtKeep });
  }
  db.transaction(() => {
    db.prepare('DELETE FROM product_stages WHERE product_id = ?').run(productId);
    for (const r of rows) db.prepare('INSERT INTO product_stages (product_id, stage_id, recipe_id, wage_type_id, fill_id) VALUES (?, ?, ?, ?, ?)').run(productId, r.stageId, r.recipeId, r.wageTypeId ?? null, r.fillId ?? null);
  })();
  return productMap(db, productId);
}
// Tex karta "Partiya": Ochiq — its quyma shows to the pourer / packer by itself; Ombordan — they
// take it from the stock themselves.
export const BATCH_FROM = { open: 'Ochiq', stock: 'Ombordan' };
export function setBatchFrom(db, productId, v) {
  if (!Object.hasOwn(BATCH_FROM, String(v))) throw new StockError("Partiya: Ochiq yoki Ombordan bo'ladi");
  db.prepare('UPDATE products SET batch_from = ? WHERE id = ?').run(v, productId);
}
// The container and label on a finished product's Tex karta.
export function setProductPack(db, productId, { packId, labelId }) {
  const pick = (v, kind, what) => {
    if (v == null || v === '') return null;
    const p = db.prepare('SELECT id, kind FROM products WHERE id = ?').get(Number(v));
    if (!p || p.kind !== kind) throw new StockError(`${what} noto'g'ri tanlangan`);
    return p.id;
  };
  db.prepare('UPDATE products SET pack_id = ?, label_id = ? WHERE id = ?').run(pick(packId, 'pack', 'Idish'), pick(labelId, 'label', 'Etiketka'), productId);
}
export const texRecipe = (db, productId, stageId) => db.prepare('SELECT recipe_id FROM product_stages WHERE product_id = ? AND stage_id = ?').get(productId, stageId)?.recipe_id ?? null;
// The stage before / after `stageId` on the product's map (null when there is none,
// or when the stage is off for this product).
// Vozvrat ombori and the reprocessing stages stand apart from the production chain: goods
// reach them only by returns and reprocessing, never by passing on from the stage before.
const SIDE = new Set(['returns', 'reprocess_ok', 'reprocess_bad']);
const chain = (db, productId, stageId) => (SIDE.has(getStage(db, stageId)?.stage_code) ? [] : productMap(db, productId).filter((s) => !SIDE.has(s.code)));
export function prevStage(db, productId, stageId) {
  const map = chain(db, productId, stageId);
  const i = map.findIndex((s) => s.id === Number(stageId));
  if (!(i > 0)) return null;
  // one common stock: the quyma made at Tayyorlash lies with every other quyma, never at that stage
  if (map[i - 1].code === 'prep' && TEX_STAGES.has(map[i].code) && commonStore(db)) return stageByCode(db, 'produce')?.id ?? map[i - 1].id;
  return map[i - 1].id;
}
export function nextStage(db, productId, stageId) {
  const map = chain(db, productId, stageId);
  const i = map.findIndex((s) => s.id === Number(stageId));
  return i >= 0 && i < map.length - 1 ? map[i + 1].id : null;
}

// ---------------------------------------------------------------- what is waiting at a stage
// keep: every product whose map has this stage and whose previous stage holds some.
// change: every recipe of the stage, with how much of its main input is waiting.
export function stageWaiting(db, stage) {
  if (SIDE.has(stage.stage_code)) return [];
  const cards = batchesOn(db); // nothing waits as stock then: the open Partiya cards do
  if (stage.stage_type === 'keep' && cards) return cardsFor(db, stage);
  if (stage.stage_type === 'keep') {
    return db.prepare(`SELECT p.id, p.name, p.unit FROM product_stages ps JOIN products p ON p.id = ps.product_id WHERE ps.stage_id = ? AND p.active = 1 ORDER BY p.name`).all(stage.id)
      .map((p) => {
        const from = prevStage(db, p.id, stage.id);
        const qty = from ? productBalance(db, { warehouseId: from }, p.id) : 0;
        const paid = !!db.prepare('SELECT 1 FROM product_stages ps JOIN wage_types w ON w.id = ps.wage_type_id WHERE ps.product_id = ? AND ps.stage_id = ? AND w.amount > 0').get(p.id, stage.id);
        return { product_id: p.id, product: p.name, unit: p.unit, from, from_name: from ? holderName(db, { warehouseId: from }) : null, qty, paid };
      }).filter((x) => x.from && x.qty > EPS);
  }
  if (stage.stage_code !== 'produce' && stage.stage_code !== 'prep') {
    // One row per finished product whose Tex karta has a recipe here; what waits is
    // the recipe's quyma (or other main input) in the stage before on that product's
    // map. Several products may share one quyma: the worker chooses what to make
    // (later the plan / orders will say).
    // stock: "Partiya: Ombordan" on its Tex karta — never shown by itself, only behind "+ Qo'shish"
    return db.prepare(`SELECT ps.product_id, p.name AS product, p.unit, p.batch_from, r.id AS recipe_id, r.name AS recipe, r.kind FROM product_stages ps
      JOIN products p ON p.id = ps.product_id JOIN recipes r ON r.id = ps.recipe_id WHERE ps.stage_id = ? AND p.active = 1 AND r.active = 1 ORDER BY p.name`).all(stage.id)
      .map(({ batch_from: bf, ...x }) => {
        const from = prevStage(db, x.product_id, stage.id);
        const lines = db.prepare('SELECT l.product_id, p.name, p.unit, p.kind FROM recipe_lines l JOIN products p ON p.id = l.product_id WHERE l.recipe_id = ? ORDER BY l.sort, l.id').all(x.recipe_id);
        const main = lines.find((l) => from && productBalance(db, { warehouseId: from }, l.product_id) > EPS) ?? lines.find((l) => l.kind === 'semi') ?? lines[0];
        const qty = from && main ? (cards ? freeAt(db, from, main.product_id) : productBalance(db, { warehouseId: from }, main.product_id)) : 0;
        return { ...x, stock: bf === 'stock', waiting: from && main ? { product_id: main.product_id, product: main.name, unit: main.unit, from, from_name: holderName(db, { warehouseId: from }), qty } : null };
      });
  }
  // the main separation is entered in the technologist's shift, not started as a task
  return db.prepare("SELECT * FROM recipes WHERE stage_id = ? AND active = 1 AND kind <> 'separation' ORDER BY sort, name").all(stage.id).map((r) => {
    const out = r.product_id ? db.prepare('SELECT name, unit FROM products WHERE id = ?').get(r.product_id) : null;
    // The main input: a recipe line that sits in a previous stage.
    const lines = db.prepare('SELECT l.product_id, p.name, p.unit FROM recipe_lines l JOIN products p ON p.id = l.product_id WHERE l.recipe_id = ? ORDER BY l.sort, l.id').all(r.id);
    let waiting = null;
    for (const l of lines) {
      const from = prevStage(db, l.product_id, stage.id) ?? (r.product_id ? prevStage(db, r.product_id, stage.id) : null);
      if (!from) continue;
      const q = productBalance(db, { warehouseId: from }, l.product_id);
      waiting = { product_id: l.product_id, product: l.name, unit: l.unit, from, from_name: holderName(db, { warehouseId: from }), qty: q };
      break;
    }
    return { recipe_id: r.id, recipe: r.name, kind: r.kind, product_id: r.product_id, product: out?.name ?? null, unit: out?.unit ?? null, waiting };
  });
}

// The stages a person runs (managers: all), each with what is in it and what waits.
export function stageBoard(db, userId, { all = false } = {}) {
  const mine = new Set(keptWarehouses(db, userId));
  const full = new Set(balanceWarehouses(db, userId)); // full keepers, or partial ones with "Qoldiq"
  return db.prepare('SELECT * FROM warehouses WHERE is_stage = 1 AND active = 1 ORDER BY sort, id').all()
    .filter((w) => all || mine.has(w.id))
    .map((w) => ({
      ...stageRow(db, w), mine: mine.has(w.id), full: all || full.has(w.id),
      // a partial keeper never sees the balance
      contents: all || full.has(w.id) ? stockReport(db, { holder: { warehouseId: w.id } }) : [],
      waiting: stageWaiting(db, w),
      common: !!commonStore(db), // one common stock: "Omborda qoldirish" is not needed
    }));
}

// ---------------------------------------------------------------- "in my hands" goes
// Goods a person still holds (from before stage 10) move once, as a posted hand-over,
// to the stage that matches their role (or a warehouse they keep, or production).
export function moveHandsToStages(db) {
  // Hand-overs to or from a person still waiting to be accepted cannot happen any more:
  // they close (nothing had moved yet).
  db.prepare(`UPDATE docs SET status = 'cancelled', cancelled_by = 'system', cancelled_at = ?, cancel_reason = ?
    WHERE status = 'sent' AND (from_user IS NOT NULL OR to_user IS NOT NULL)`).run(nowIso(), "Xodim qo'liga topshirish olib tashlandi");
  const rows = db.prepare(`SELECT holder_id, product_id, ROUND(SUM(qty), 3) AS q FROM stock_moves WHERE holder_id IS NOT NULL
    GROUP BY holder_id, product_id HAVING SUM(qty) > ${EPS}`).all();
  if (!rows.length) return 0;
  const byPerm = { 'prod.work': 'produce', 'prod.pour': 'pour', 'prod.pack': 'pack', 'prod.cap': 'cap', 'prod.reprocess': 'reprocess_ok' };
  const produce = stageByCode(db, 'produce');
  const target = (userId) => {
    const perms = permsOf(db, userId);
    const code = Object.entries(byPerm).find(([k]) => perms.has(k))?.[1];
    const st = code ? stageByCode(db, code) : null;
    return st?.id ?? keptWarehouses(db, userId)[0] ?? produce?.id;
  };
  const byUser = new Map();
  for (const r of rows) { if (!byUser.has(r.holder_id)) byUser.set(r.holder_id, []); byUser.get(r.holder_id).push(r); }
  db.transaction(() => {
    for (const [userId, list] of byUser) {
      const to = target(userId);
      if (!to) continue;
      const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_user, to_wh, note, created_by)
        VALUES (?, 'transfer', ?, 'draft', ?, ?, ?, ?, 'system')`).run(`hands-${userId}-${Date.now()}`, nextNumber(db, 'transfer'), nowIso(), userId, to,
        "Xodim qo'lidagi qoldiq bosqichga o'tkazildi").lastInsertRowid);
      const ctx = { doc: getDoc(db, id), at: nowIso(), touched: new Set() };
      list.forEach((r, i) => {
        const lid = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, sort) VALUES (?, ?, ?, ?)').run(id, r.product_id, r3(r.q), i).lastInsertRowid);
        moveStock(db, ctx, { productId: r.product_id, from: { userId }, to: { warehouseId: to }, qty: r3(r.q), lineId: lid });
      });
      db.prepare("UPDATE docs SET status = 'posted', posted_by = 'system', posted_at = ? WHERE id = ?").run(nowIso(), id);
    }
  })();
  return rows.length;
}
