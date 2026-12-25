// Production (Yaya 2.0): recipes, stage tasks, the technologist's shift and
// separation. Builds on the stock engine (stock.js) and the stages (stages.js).
//
// Stage model (stage 10, docs/STAGE10.md):
// - work happens at a stage (a warehouse shown as "Bosqich"), by its keepers;
// - a 'change' stage runs a recipe: inputs come from the previous stage on the
//   product's map (e.g. the quyma from "Ishlab chiqarish") and from the warehouses
//   the worker keeps (milk, starter, jars...); the output goes into the stage's own
//   warehouse. One active recipe per product per stage;
// - a 'keep' stage moves the same product on from the previous stage (incubator,
//   cold room, capping, finished goods), optionally paying a piece rate per unit;
// - "Who did it": the person doing it is ticked by default; the piece wage is split
//   equally between everyone ticked. Wages are part of the product's cost;
// - taking more than the previous stage holds sends it below zero (alert); the real
//   goods settle it later at their real cost (stock.js neg_links).
//
// Cost rules:
// - a cooked batch (quyma) costs what its inputs cost; separation splits the input
//   cost: fixed unit cost (e.g. cream), percent, and the rest;
// - the technologist's milk is reconciled at the end of the shift: the milk left in
//   the raw-milk warehouse is counted, losses are explained by reason; with
//   separation, the milk it used is what remains unexplained. Reasons with effect
//   "cost" raise the cost of that shift's outputs (by the milk each task used; for
//   separation only the "rest" outputs); "company" goes to expenses, "staff" to the
//   person's balance; a gain lowers the cost the same way;
// - separation outputs (cream, skim milk) may be used during the shift before they
//   are known: the raw-material warehouse goes below zero at the last known cost,
//   and the separation entered at the end settles it at the real cost;
// - until the shift is closed its output lots (and what was made from them) are
//   provisional; a later cost change is passed on to whatever was made from them;
// - every limit is proportional: set for a base amount, scaled to the real one.
//   Out of range → the task / shift waits for a manager's approval.
import { isAgent } from './sales.js';
import { randomUUID } from 'node:crypto';
import {
  StockError, addAlert, addIn, allowNegative, commonStore, homeOf, cancelDocTx, createDoc, chargeStaff, getDoc, holderName, placeOf, STORE_PLACE, insertMove, linkNegative, milkWarehouse, nextNumber, pnl,
  negativeAlerts, productBalance, r2, r3, rawMilkProduct, revalueLot, takeOut, statusBalance, STORE_KINDS, reasonLine, lossPnl } from './stock.js';
import { getStage, keptWarehouses, prevStage, productMap, stageByCode, texRecipe } from './stages.js';

export { revalueLot };
export const RECIPE_KINDS = { cook: 'Tayyorlash (quyma)', separation: 'Separatsiya (asosiy)', split: 'Ajratish', pour: 'Quyish (idishga)', pack: 'Qadoqlash', cap: 'Qopqoq yopish (eski)', reprocess: 'Qayta ishlash' };
export const PER_UNIT = new Set(['pour', 'pack', 'cap', 'reprocess']);

// Reprocessing: expected quantity of an output for `units` input units — a set
// amount per unit, or the input's netto weight in kg (e.g. 400 g of content).
export function reprocessExpect(db, r, o, units) {
  const input = product(db, r.product_id);
  const per = o.per_unit ?? (input?.netto_g ? input.netto_g / 1000 : 1);
  return {
    qty: r3(per * units),
    min: o.min_per_unit != null ? r3(o.min_per_unit * units) : null,
    max: o.max_per_unit != null ? r3(o.max_per_unit * units) : null,
  };
}

const EPS = 0.0005;
const nowIso = () => new Date().toISOString();
const J = (v) => (v ? JSON.parse(v) : null);
const product = (db, id) => db.prepare('SELECT * FROM products WHERE id = ?').get(id);
// Collectors' milk (Yog'li / Yog'siz sut, kind "milk") lives only in Sut yig'ish: it never
// goes into a recipe, a production task or a document, so it is "not found" here.
const usable = (db, id) => { const p = product(db, id); return p && p.kind !== 'milk' ? p : undefined; };
const variantsOf = (db, id) => db.prepare('SELECT id, name, variant FROM products WHERE parent_id = ? AND active = 1 ORDER BY variant, id').all(id);

// Weight in kg of a quantity in the product's own unit (for limits and loss shares).
export function weightKg(p, qty) {
  const u = String(p?.unit ?? 'kg').toLowerCase();
  if (u === 'g' || u === 'gramm' || u === 'gr') return qty / 1000;
  if (u === 'dona') return p?.netto_g ? (qty * p.netto_g) / 1000 : 0;
  return qty; // kg, l, litr
}

// ---------------------------------------------------------------- recipes
export function recipeDetail(db, id) {
  const r = db.prepare('SELECT r.*, p.name AS product, p.unit, w.name AS stage, w.stage_code FROM recipes r LEFT JOIN products p ON p.id = r.product_id LEFT JOIN warehouses w ON w.id = r.stage_id WHERE r.id = ?').get(id);
  if (!r) return null;
  const lines = db.prepare(`SELECT l.*, p.name AS product, p.unit, p.kind AS product_kind, p.netto_g, p.has_variants FROM recipe_lines l JOIN products p ON p.id = l.product_id
    WHERE l.recipe_id = ? ORDER BY l.sort, l.id`).all(id).map((l) => ({
    ...l,
    variants: l.has_variants ? variantsOf(db, l.product_id) : [],
    alts: db.prepare('SELECT a.product_id, a.qty, p.name AS product, p.unit, p.has_variants FROM recipe_alts a JOIN products p ON p.id = a.product_id WHERE a.line_id = ?').all(l.id)
      .map((a) => ({ ...a, variants: a.has_variants ? variantsOf(db, a.product_id) : [] })),
  }));
  const outputs = db.prepare(`SELECT o.*, p.name AS product, p.unit FROM recipe_outputs o JOIN products p ON p.id = o.product_id
    WHERE o.recipe_id = ? ORDER BY o.sort, o.id`).all(id);
  // the rate follows its type: changing "Quyish" in Qo'shimcha xarajatlar changes every recipe
  const rates = db.prepare(`SELECT rr.id, COALESCE(w.name, rr.name) AS name, COALESCE(w.amount, rr.amount) AS amount, rr.wage_type_id
    FROM recipe_rates rr LEFT JOIN wage_types w ON w.id = rr.wage_type_id WHERE rr.recipe_id = ? ORDER BY rr.sort, rr.id`).all(id);
  const limits = db.prepare('SELECT id, name, product_ids, out_min, out_max FROM recipe_limits WHERE recipe_id = ? ORDER BY sort, id').all(id)
    .map((x) => {
      const ids = JSON.parse(x.product_ids);
      return { ...x, product_ids: ids, products: ids.map((pid) => product(db, pid)?.name ?? `#${pid}`) };
    });
  const baseWeight = r3(lines.reduce((a, l) => a + weightKg(product(db, l.product_id), l.qty), 0));
  // The recipe's main raw materials (milk, skim milk): the others scale with their total.
  const baseMilk = r3(lines.filter((l) => l.product_kind === 'main_raw').reduce((a, l) => a + l.qty, 0));
  return { ...r, kind_label: RECIPE_KINDS[r.kind] ?? r.kind, lines, outputs, rates, limits, rate_total: r2(rates.reduce((a, x) => a + x.amount, 0)), base_weight: baseWeight, base_milk: baseMilk };
}

// Pouring a finished product: its Tex karta's container and label replace the
// recipe's (or join it, 1 per unit, when the recipe has none).
export const PACK_KINDS = new Set(['pack', 'label']);

// Quyish / Qadoqlash limitlari: each product's own lightest and heaviest unit, in grams
// (products.unit_min_g / unit_max_g; a variant without its own takes its parent's). Empty = no limit.
export function unitLimit(db, productId) {
  const p = db.prepare(`SELECT COALESCE(p.unit_min_g, q.unit_min_g) AS min, COALESCE(p.unit_max_g, q.unit_max_g) AS max
    FROM products p LEFT JOIN products q ON q.id = p.parent_id WHERE p.id = ?`).get(Number(productId) || 0);
  return p && (p.min != null || p.max != null) ? p : null;
}
// The same for the app's screens: grams below / above a reference weight (the netto, if written).
export function pourLimit(db, productId) {
  const netto = db.prepare('SELECT netto_g FROM products WHERE id = ?').get(Number(productId) || 0)?.netto_g ?? null;
  const lim = unitLimit(db, productId);
  if (!lim) return { pour_limit: null, out_netto_g: netto };
  const ref = netto > 0 ? netto : lim.max ?? lim.min;
  return { pour_limit: { minus: lim.min == null ? null : r3(ref - lim.min), plus: lim.max == null ? null : r3(lim.max - ref) }, out_netto_g: ref };
}
// Every product whose Tex karta has Quyish or Qadoqlash.
export function listUnitLimits(db) {
  return db.prepare(`SELECT p.id, p.name, p.unit, p.category, p.netto_g, p.unit_min_g AS min, p.unit_max_g AS max, w.stage_code AS stage, w.name AS stage_name
    FROM product_stages ps JOIN products p ON p.id = ps.product_id JOIN warehouses w ON w.id = ps.stage_id
    WHERE p.active = 1 AND w.active = 1 AND w.stage_code IN ('pour', 'pack') GROUP BY p.id ORDER BY w.sort, p.name`).all();
}
export function saveUnitLimits(db, items) {
  if (!Array.isArray(items) || !items.length) throw new StockError("O'zgarish yo'q");
  const known = new Map(listUnitLimits(db).map((p) => [p.id, p]));
  return db.transaction(() => items.map((x) => {
    const p = known.get(Number(x.productId));
    if (!p) throw new StockError("Mahsulot topilmadi yoki Tex kartasida Quyish / Qadoqlash yo'q");
    const [min, max] = [x.min, x.max].map((v) => {
      if (v === '' || v == null) return null;
      const n = Number(v);
      if (!(n > 0 && Number.isFinite(n))) throw new StockError(`"${p.name}": vazn grammda, 0 dan katta bo'lsin`);
      return r3(n);
    });
    if (min != null && max != null && min > max) throw new StockError(`"${p.name}": minimal vazn maksimaldan katta bo'lmasin`);
    db.prepare('UPDATE products SET unit_min_g = ?, unit_max_g = ? WHERE id = ?').run(min, max, p.id);
    return { id: p.id, name: p.name, min, max };
  }))();
}
// The allowed number of units for this much quyma (kg); null when there is no limit.
export function pourRange(lim, quymaKg) {
  if (!lim || !(quymaKg > 0)) return null;
  const { min: lo, max: hi } = lim;
  const g = quymaKg * 1000;
  return { lo, hi, min: hi != null ? Math.ceil(g / hi - 1e-9) : 1, max: lo != null ? Math.floor(g / lo + 1e-9) : null };
}
export function texApply(db, r, productId) {
  if (!r || r.kind !== 'pour' || !productId) return r;
  const p = db.prepare('SELECT pack_id, label_id FROM products WHERE id = ?').get(productId);
  if (!p?.pack_id && !p?.label_id) return r;
  const lines = [...r.lines];
  for (const [kind, pid, synth] of [['pack', p.pack_id, -1], ['label', p.label_id, -2]]) {
    const q = pid ? product(db, pid) : null;
    if (!q) continue;
    const i = lines.findIndex((l) => l.product_kind === kind);
    const base = { product_id: q.id, product: q.name, unit: q.unit, product_kind: kind, netto_g: q.netto_g, has_variants: 0, variants: [], tex: true };
    if (i >= 0) lines[i] = { ...lines[i], ...base, alts: lines[i].alts.filter((a) => a.product_id !== q.id) };
    else lines.push({ id: synth, recipe_id: r.id, qty: 1, sort: 999, alts: [], ...base });
  }
  return { ...r, lines };
}

// Recipes made by hand (quyma, separation); the hidden pouring / packing ones come from the Tex karta.
export function listRecipes(db, { all = false, kinds = null, stageIds = null } = {}) {
  return db.prepare(`SELECT id, kind, stage_id FROM recipes WHERE auto = 0 ${all ? '' : 'AND active = 1'} ORDER BY active DESC, sort, name`).all()
    .filter((r) => (!kinds || kinds.includes(r.kind)) && (!stageIds || stageIds.includes(r.stage_id))).map((r) => recipeDetail(db, r.id));
}

const num = (v) => (v == null || v === '' ? null : Number(v));
const DEFAULT_STAGE = { cook: 'produce', separation: 'produce', split: 'produce', pour: 'pour', pack: 'pack', reprocess: 'reprocess_bad' };
export function saveRecipe(db, id, b) {
  const name = String(b?.name ?? '').trim().slice(0, 120);
  if (!name) throw new StockError('Tarkib nomini yozing');
  // Pouring and packing are set on the Tex karta; only quyma and separation recipes are made here.
  if (b?.kind && !['cook', 'separation', 'split'].includes(b.kind)) throw new StockError("Quyish va qadoqlash tarkibi yo'q — idish, etiketka va ish bay haq mahsulotning Tex kartasida belgilanadi");
  if (id && db.prepare('SELECT auto FROM recipes WHERE id = ?').get(id)?.auto) throw new StockError('Bu tarkib Tex kartadan yasalgan — Tex kartani o\'zgartiring');
  const kind = ['separation', 'split'].includes(b?.kind) ? b.kind : 'cook';
  // several outputs, no single "chiqadigan mahsulot"
  const multi = kind === 'separation' || kind === 'split';
  // The main separation closes the technologist's shift: one per system.
  if (kind === 'separation' && (b.active === undefined || b.active)
    && db.prepare("SELECT 1 FROM recipes WHERE kind = 'separation' AND active = 1 AND id <> ?").get(id ?? 0)) {
    throw new StockError("Asosiy separatsiya bitta bo'ladi: boshqa faol separatsiya tarkibi bor. Boshqa mahsulotlar chiqadigan ish uchun \"Ajratish\" turini tanlang");
  }
  const productId = multi ? null : num(b.productId);
  // Pouring / packing recipes may be for any product: the finished product's Tex karta binds them.
  const generic = ['pour', 'pack'].includes(kind) && productId == null;
  if (!multi && !generic && !product(db, productId)) throw new StockError('Chiqadigan mahsulotni tanlang');
  if (!multi && !generic && product(db, productId).has_variants) throw new StockError('Chiqadigan mahsulot sifatida variantni tanlang');
  let stageId = num(b.stageId);
  if (stageId && !getStage(db, stageId)) throw new StockError('Bosqich topilmadi');
  if (!stageId) stageId = stageByCode(db, DEFAULT_STAGE[kind])?.id ?? null;
  const st = stageId ? getStage(db, stageId) : null;
  if (st && st.stage_type !== 'change') throw new StockError(`"${st.name}" — o'zgarmas bosqich; unda tarkib bo'lmaydi`);
  if (kind === 'separation' && st?.stage_code === 'prep') throw new StockError("Asosiy separatsiya Ishlab chiqarish bosqichida bo'ladi");
  if (kind === 'split' && !['produce', 'prep'].includes(st?.stage_code)) throw new StockError("Ajratish Ishlab chiqarish yoki Tayyorlash bosqichida bajariladi");
  // One product, one recipe per stage: the worker never has to choose.
  if (!multi && !generic && stageId && (b.active === undefined || b.active)
    && db.prepare('SELECT 1 FROM recipes WHERE stage_id = ? AND product_id = ? AND active = 1 AND id <> ?').get(stageId, productId, id ?? 0)) {
    throw new StockError(`"${product(db, productId).name}" uchun "${st.name}" bosqichida tarkib allaqachon bor (bitta mahsulotga bitta tarkib)`);
  }
  const maxMinutes = num(b.maxMinutes);
  // Conditional limits: "when these products are used, the output must be X–Y".
  const limits = (multi ? [] : Array.isArray(b.limits) ? b.limits : []).map((x, i) => {
    const ids = [...new Set((Array.isArray(x?.productIds) ? x.productIds : []).map(Number))].filter((pid) => product(db, pid));
    if (!ids.length) throw new StockError(`${i + 1}-shartli limit: qaysi xomashyo ishlatilganda — tanlang`);
    const mn = num(x.outMin); const mx = num(x.outMax);
    if ((mn == null && mx == null) || (mn != null && !(mn >= 0)) || (mx != null && !(mx >= 0)) || (mn != null && mx != null && mn > mx)) {
      throw new StockError(`${i + 1}-shartli limit: chegara noto'g'ri`);
    }
    return { name: x.name ? String(x.name).trim().slice(0, 80) : null, ids, mn, mx };
  });
  if (maxMinutes != null && !(maxMinutes > 0)) throw new StockError('Muddat (daqiqa) musbat bo\'lsin');
  // Piece wages are picked from the saved types ("Qo'shimcha xarajatlar"); the
  // amount is the type's rate. (A typed name + amount is still accepted and
  // becomes a type of its own.)
  const rates = (Array.isArray(b.rates) ? b.rates : []).filter((x) => x?.wageTypeId || String(x?.name ?? '').trim()).map((x) => {
    let wt = x.wageTypeId ? db.prepare('SELECT * FROM wage_types WHERE id = ?').get(Number(x.wageTypeId)) : null;
    if (x.wageTypeId && !wt) throw new StockError("Ishbay haq turi topilmadi");
    if (!wt) {
      const name = String(x.name).trim().slice(0, 60);
      const amount = Number(x.amount);
      if (!(amount >= 0)) throw new StockError(`${name}: ishbay haq noto'g'ri`);
      db.prepare('INSERT OR IGNORE INTO wage_types (name, amount) VALUES (?, ?)').run(name, amount);
      wt = db.prepare('SELECT * FROM wage_types WHERE name = ?').get(name);
    }
    return { name: wt.name, amount: wt.amount, wageTypeId: wt.id };
  });
  // Piece wages only for pouring, packing (and capping, a stage rate) — never in production.
  if (rates.some((x) => x.amount > 0) && ['cook', 'separation', 'split'].includes(kind)) throw new StockError("Ishlab chiqarish (quyma) tarkibida ishbay haq bo'lmaydi");
  // the whole output range: quyma only (Ajratish has one per output, the main separation a cream share)
  const outMin = multi ? null : num(b.outMin); const outMax = multi ? null : num(b.outMax);
  if ((outMin != null && !(outMin >= 0)) || (outMax != null && !(outMax >= 0)) || (outMin != null && outMax != null && outMin > outMax)) {
    throw new StockError('Chiqish chegarasi noto\'g\'ri (eng kami ≤ eng ko\'pi)');
  }
  // Main separation: the cream share of the separated milk, in percent (optional).
  const creamMin = kind === 'separation' ? num(b.creamMinPct) : null; const creamMax = kind === 'separation' ? num(b.creamMaxPct) : null;
  if ((creamMin != null && !(creamMin >= 0 && creamMin <= 100)) || (creamMax != null && !(creamMax >= 0 && creamMax <= 100)) || (creamMin != null && creamMax != null && creamMin > creamMax)) {
    throw new StockError("Qaymoq ulushi chegarasi noto'g'ri (0–100%, eng kami ≤ eng ko'pi)");
  }
  // Reprocessing takes the expired product itself: one unit per unit.
  // The main separation takes the shift's milk (as much as came out): it has no lines.
  const rawLines = kind === 'reprocess' ? [{ productId, qty: 1 }] : kind === 'separation' ? [] : (Array.isArray(b.lines) ? b.lines : []);
  const lines = rawLines.map((l, i) => {
    const p = usable(db, num(l.productId));
    if (!p) throw new StockError(`${i + 1}-qator: mahsulot topilmadi`);
    const qty = Number(l.qty);
    if (!(qty > 0)) throw new StockError(`${p.name}: miqdor musbat bo'lsin`);
    const alts = (Array.isArray(l.alts) ? l.alts : []).map((a) => {
      const ap = usable(db, num(a.productId));
      if (!ap) throw new StockError(`${p.name}: alternativ mahsulot topilmadi`);
      const aq = num(a.qty);
      if (aq != null && !(aq > 0)) throw new StockError(`${ap.name}: miqdor musbat bo'lsin`);
      return { productId: ap.id, qty: aq };
    });
    return { productId: p.id, qty, alts };
  });
  if (!lines.length && kind !== 'separation') throw new StockError('Kamida bitta xomashyo kiriting');
  // Tayyorlash has no "asosiy xomashyo": anything of the stock may be the whole recipe
  if (kind === 'cook' && st?.stage_code !== 'prep' && !lines.some((l) => product(db, l.productId)?.kind === 'main_raw')) {
    throw new StockError("Tayyorlash tarkibida kamida bitta asosiy xomashyo (Yog'li sut yoki Yog'siz sut) bo'lishi shart");
  }
  const outputs = kind === 'reprocess' ? (Array.isArray(b.outputs) ? b.outputs : []).map((o) => {
    const p = usable(db, num(o.productId));
    if (!p) throw new StockError('Chiqadigan mahsulot topilmadi');
    const value = num(o.costValue) ?? 0;
    if (!(value >= 0)) throw new StockError(`${p.name}: tannarx manfiy bo'lmasin`);
    const per = num(o.perUnit); const mn = num(o.minPerUnit); const mx = num(o.maxPerUnit);
    if ((per != null && !(per > 0)) || (mn != null && !(mn >= 0)) || (mx != null && !(mx >= 0)) || (mn != null && mx != null && mn > mx)) {
      throw new StockError(`${p.name}: miqdor yoki chegara noto'g'ri`);
    }
    return { productId: p.id, mode: 'fixed', value, perUnit: per, minPerUnit: mn, maxPerUnit: mx, container: !!o.isContainer };
  }) : multi ? (Array.isArray(b.outputs) ? b.outputs : []).map((o) => {
    const p = usable(db, num(o.productId));
    if (!p) throw new StockError('Chiqadigan mahsulot topilmadi');
    if (p.has_variants) throw new StockError(`${p.name}: variantini tanlang`);
    const mode = ['fixed', 'percent', 'rest'].includes(o.costMode) ? o.costMode : 'rest';
    const value = num(o.costValue);
    if (mode !== 'rest' && !(value >= 0)) throw new StockError(`${p.name}: tannarx qiymatini kiriting`);
    if (mode === 'percent' && value > 100) throw new StockError(`${p.name}: foiz 100 dan oshmasin`);
    // Ajratish: each output's own range, kg for the base batch (optional)
    const mn = kind === 'split' ? num(o.outMin) : null; const mx = kind === 'split' ? num(o.outMax) : null;
    if ((mn != null && !(mn >= 0)) || (mx != null && !(mx >= 0)) || (mn != null && mx != null && mn > mx)) throw new StockError(`${p.name}: chiqish chegarasi noto'g'ri (eng kami ≤ eng ko'pi)`);
    return { productId: p.id, mode, value: mode === 'rest' ? null : value, outMin: mn, outMax: mx };
  }) : [];
  if (multi && new Set(outputs.map((o) => o.productId)).size !== outputs.length) throw new StockError("Chiqadigan mahsulotlar takrorlanmasin");
  if (kind === 'split') {
    if (outputs.length < 2) throw new StockError("Ajratishda kamida ikkita chiqadigan mahsulot bo'ladi");
    if (!outputs.some((o) => o.mode === 'rest')) throw new StockError('Bitta mahsulot "qolgan tannarx" bo\'lishi kerak (qolgan xarajat unga tushadi)');
    const inIds = new Set(lines.flatMap((l) => [l.productId, ...l.alts.map((a) => a.productId)]));
    const same = outputs.find((o) => inIds.has(o.productId));
    if (same) throw new StockError(`${product(db, same.productId).name} ham ketadi, ham chiqadi — bunday bo'lmaydi`);
  }
  if (kind === 'reprocess') {
    if (!outputs.length) throw new StockError('Nima chiqishini kiriting');
    if (outputs.filter((o) => o.container).length > 1) throw new StockError('Faqat bitta mahsulot "idish" bo\'lishi mumkin');
  }
  if (kind === 'separation') {
    if (outputs.length < 2) throw new StockError('Separatsiyada kamida ikkita chiqadigan mahsulot bo\'ladi');
    if (!outputs.some((o) => o.mode === 'rest')) throw new StockError('Bitta mahsulot "qolgan tannarx" bo\'lishi kerak (qolgan xarajat unga tushadi)');
  }
  return db.transaction(() => {
    let rid = id;
    if (rid) {
      if (!db.prepare('SELECT 1 FROM recipes WHERE id = ?').get(rid)) throw new StockError('Tarkib topilmadi');
      db.prepare('UPDATE recipes SET name = ?, kind = ?, product_id = ?, stage_id = ?, out_min = ?, out_max = ?, max_minutes = ?, note = ?, active = COALESCE(?, active), sort = COALESCE(?, sort) WHERE id = ?')
        .run(name, kind, !multi && !generic ? productId : null, stageId, outMin, outMax, maxMinutes, b.note ?? null, b.active == null ? null : Number(!!b.active), num(b.sort), rid);
      if (b.suggest !== undefined) db.prepare('UPDATE recipes SET suggest = ? WHERE id = ?').run(Number(!!b.suggest), rid);
      db.prepare('DELETE FROM recipe_lines WHERE recipe_id = ?').run(rid);
      db.prepare('DELETE FROM recipe_outputs WHERE recipe_id = ?').run(rid);
      db.prepare('DELETE FROM recipe_rates WHERE recipe_id = ?').run(rid);
      db.prepare('DELETE FROM recipe_limits WHERE recipe_id = ?').run(rid);
    } else {
      rid = Number(db.prepare('INSERT INTO recipes (name, kind, product_id, stage_id, out_min, out_max, max_minutes, note, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(name, kind, !multi && !generic ? productId : null, stageId, outMin, outMax, maxMinutes, b.note ?? null, num(b.sort) ?? 0).lastInsertRowid);
      if (b.suggest !== undefined) db.prepare('UPDATE recipes SET suggest = ? WHERE id = ?').run(Number(!!b.suggest), rid);
    }
    db.prepare('UPDATE recipes SET cream_min_pct = ?, cream_max_pct = ? WHERE id = ?').run(creamMin, creamMax, rid);
    const insR = db.prepare('INSERT INTO recipe_rates (recipe_id, name, amount, sort, wage_type_id) VALUES (?, ?, ?, ?, ?)');
    rates.forEach((x, i) => insR.run(rid, x.name, x.amount, i, x.wageTypeId));
    const insLim = db.prepare('INSERT INTO recipe_limits (recipe_id, name, product_ids, out_min, out_max, sort) VALUES (?, ?, ?, ?, ?, ?)');
    limits.forEach((x, i) => insLim.run(rid, x.name, JSON.stringify(x.ids), x.mn, x.mx, i));
    const insL = db.prepare('INSERT INTO recipe_lines (recipe_id, product_id, qty, sort) VALUES (?, ?, ?, ?)');
    const insA = db.prepare('INSERT OR IGNORE INTO recipe_alts (line_id, product_id, qty) VALUES (?, ?, ?)');
    lines.forEach((l, i) => {
      const lid = Number(insL.run(rid, l.productId, l.qty, i).lastInsertRowid);
      for (const a of l.alts) insA.run(lid, a.productId, a.qty);
    });
    const insO = db.prepare('INSERT INTO recipe_outputs (recipe_id, product_id, cost_mode, cost_value, sort, per_unit, min_per_unit, max_per_unit, is_container, out_min, out_max) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    outputs.forEach((o, i) => insO.run(rid, o.productId, o.mode, o.value, i, o.perUnit ?? null, o.minPerUnit ?? null, o.maxPerUnit ?? null, o.container ? 1 : 0, o.outMin ?? null, o.outMax ?? null));
    return rid;
  })();
}

// ---------------------------------------------------------------- shifts (technologist)
const getShift = (db, id) => (id ? db.prepare('SELECT * FROM prod_shifts WHERE id = ?').get(id) : null);
export const myShift = (db, userId) => db.prepare("SELECT * FROM prod_shifts WHERE user_id = ? AND status IN ('open','approval') ORDER BY id DESC LIMIT 1").get(userId) ?? null;

export function openShift(db, { uuid, userId }) {
  const u = String(uuid || randomUUID()).slice(0, 80);
  const ex = db.prepare('SELECT * FROM prod_shifts WHERE uuid = ?').get(u);
  if (ex) return ex;
  if (myShift(db, userId)) throw new StockError('Sizda ochiq smena bor');
  const n = db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM prod_shifts').get().n;
  const id = Number(db.prepare('INSERT INTO prod_shifts (uuid, number, user_id, opened_at) VALUES (?, ?, ?, ?)').run(u, n, userId, nowIso()).lastInsertRowid);
  takeCarry(db, getShift(db, id));
  return getShift(db, id);
}
// "Ombordan olindi": the milk a closed shift left in Sut ombori goes to the next open shift
// (once) and is added to its received milk.
function takeCarry(db, s) {
  if (!s || s.status !== 'open' || s.carry_from) return;
  const prev = db.prepare(`SELECT id FROM prod_shifts p WHERE status = 'closed' AND keep_qty > 0 AND id <> ?
    AND NOT EXISTS (SELECT 1 FROM prod_shifts x WHERE x.carry_from = p.id) ORDER BY closed_at DESC, id DESC LIMIT 1`).get(s.id);
  if (prev) db.prepare('UPDATE prod_shifts SET carry_from = ? WHERE id = ?').run(prev.id, s.id);
}
function ensureShift(db, userId) {
  const s = myShift(db, userId);
  if (s) { if (s.status !== 'open') throw new StockError('Smena rahbar tasdig\'ini kutmoqda'); return s; }
  return openShift(db, { userId });
}

// Where separation outputs (cream, skim milk) are kept: a raw-material warehouse
// the technologist keeps, else the first one, else the raw-milk warehouse.
export function sepWarehouse(db, userId) {
  if (commonStore(db)) return stageByCode(db, 'produce').id;
  const kept = keptWarehouses(db, userId);
  const raws = db.prepare("SELECT id FROM warehouses WHERE kind = 'raw' AND active = 1 AND is_stage = 0 ORDER BY sort, id").all().map((r) => r.id);
  return raws.find((id) => kept.includes(id)) ?? raws[0] ?? milkWarehouse(db);
}
const sepProducts = (db) => new Set(db.prepare("SELECT DISTINCT o.product_id FROM recipe_outputs o JOIN recipes r ON r.id = o.recipe_id WHERE r.kind = 'separation' AND r.active = 1").all().map((x) => x.product_id));

// The milk of a shift: what the tasks used, and what the raw-milk warehouse holds now.
export function shiftMilk(db, shift) {
  const milkId = rawMilkProduct(db);
  const used = r3(db.prepare("SELECT COALESCE(SUM(milk_qty), 0) AS q FROM prod_tasks WHERE shift_id = ? AND status = 'done'").get(shift.id).q);
  const wh = milkWarehouse(db);
  return { product_id: milkId, product: product(db, milkId).name, warehouse_id: wh, warehouse: holderName(db, { warehouseId: wh }), book: productBalance(db, { warehouseId: wh }, milkId), used };
}
// Separation outputs now (skim milk may be below zero during the shift).
export function shiftSeparation(db, userId) {
  const wh = sepWarehouse(db, userId);
  const recipe = db.prepare("SELECT id FROM recipes WHERE kind = 'separation' AND active = 1 ORDER BY sort, id LIMIT 1").get();
  if (!recipe) return null;
  const r = recipeDetail(db, recipe.id);
  return {
    recipe_id: r.id, recipe: r.name, warehouse_id: wh, warehouse: holderName(db, { warehouseId: wh }),
    outputs: r.outputs.map((o) => ({ product_id: o.product_id, product: o.product, unit: o.unit, mode: o.cost_mode, book: productBalance(db, { warehouseId: wh }, o.product_id) })),
  };
}

// ---------------------------------------------------------------- the technologist's milk
// Received milk: the technologist picks the accepted collector shifts whose milk this
// shift used (their milk is already in "Sut ombori"). A collector shift is counted
// in one technologist shift only. Their real quantities make "Qabul qilingan sut" — only
// for the close's calculation: the milk itself always leaves Sut ombori FIFO (oldest first,
// below zero only where the warehouse allows it), whatever was counted or inventoried.
const CHOSEN_SHIFT_COST = false;
const milkDocsOf = (db, ids) => (ids.length ? db.prepare(`SELECT s.id AS shift_id, d.id AS doc_id FROM shifts s JOIN docs d ON d.uuid = 'shift-' || s.client_uuid
  WHERE s.id IN (${ids.map(() => '?').join(',')}) AND d.type = 'milk_in' AND d.status = 'posted'`).all(...ids) : []);
export function milkShifts(db, prodShift) {
  const selected = new Set(J(prodShift?.milk_shifts) ?? []);
  const usedBy = new Map(db.prepare('SELECT shift_id, prod_shift_id FROM prod_shift_milk').all().map((r) => [r.shift_id, r.prod_shift_id]));
  // also chosen by another shift that is still open
  for (const o of db.prepare("SELECT id, milk_shifts FROM prod_shifts WHERE status <> 'closed' AND id <> ?").all(prodShift?.id ?? 0)) for (const id of J(o.milk_shifts) ?? []) if (!usedBy.has(id)) usedBy.set(id, o.id);
  return db.prepare(`SELECT s.id, s.number, s.copy_no, s.accepted_at, COALESCE(u.name, u.login) AS collector, dl.qty, ROUND(dl.qty * dl.unit_cost, 2) AS cost
    FROM shifts s JOIN users u ON u.id = s.employee_id JOIN docs d ON d.uuid = 'shift-' || s.client_uuid JOIN doc_lines dl ON dl.doc_id = d.id
    WHERE d.type = 'milk_in' AND d.status = 'posted' ORDER BY s.accepted_at DESC, s.id DESC LIMIT 80`).all()
    .map((r) => ({ ...r, label: `#${r.number}${r.copy_no ? `-${r.copy_no}` : ''}`, qty: r3(r.qty), selected: selected.has(r.id),
      used: usedBy.has(r.id) && usedBy.get(r.id) !== prodShift?.id }));
}
export function setShiftMilk(db, shiftId, ids, userId) {
  const s = getShift(db, shiftId);
  if (!s || s.user_id !== userId) throw new StockError('Smena topilmadi');
  if (s.status !== 'open') throw new StockError('Smena ochiq emas');
  const list = [...new Set((Array.isArray(ids) ? ids : []).map(Number))];
  const avail = new Map(milkShifts(db, s).map((r) => [r.id, r]));
  for (const id of list) {
    const r = avail.get(id);
    if (!r) throw new StockError('Smena topilmadi (yoki suti omborga tushmagan)');
    if (r.used) throw new StockError(`${r.label} smenasi boshqa ishlab chiqarish smenasida hisoblangan`);
  }
  db.prepare('UPDATE prod_shifts SET milk_shifts = ? WHERE id = ?').run(JSON.stringify(list), s.id);
  return shiftDetail(db, s.id);
}

// Whole milk Tayyorlash took from the stock: it is neither the technologist's work nor their loss.
// Each work is counted once, in the first technologist's shift closed after it.
const prepMilkTasks = (db, s) => {
  if (s.status === 'closed') return db.prepare('SELECT id, doc_id FROM prod_tasks WHERE milk_shift_id = ?').all(s.id);
  const list = db.prepare(`SELECT t.id, t.doc_id FROM prod_tasks t JOIN warehouses w ON w.id = t.stage_id
    WHERE w.stage_code = 'prep' AND t.status = 'done' AND t.milk_shift_id IS NULL AND t.doc_id IS NOT NULL`).all();
  // waiting for the leader: the figures the technologist sent stay
  const sent = s.status === 'approval' ? J(s.close_data)?.prep_tasks : null;
  return sent ? list.filter((t) => sent.includes(t.id)) : list;
};

// Everything the end of the shift needs: received, used (milk directly, skim milk),
// cream from separation, total, and the loss = received − total.
export function shiftSummary(db, s) {
  const milkId = rawMilkProduct(db);
  const sepR = db.prepare("SELECT id FROM recipes WHERE kind = 'separation' AND active = 1 ORDER BY sort, id LIMIT 1").get();
  const sep = sepR ? recipeDetail(db, sepR.id) : null;
  const restIds = new Set((sep?.outputs ?? []).filter((o) => o.cost_mode === 'rest').map((o) => o.product_id));
  const used = new Map(db.prepare(`SELECT m.product_id, SUM(-m.qty) AS q FROM stock_moves m JOIN prod_tasks t ON t.doc_id = m.doc_id
    WHERE t.shift_id = ? AND t.status = 'done' AND t.kind <> 'separation' AND m.qty < 0 AND m.kind = 'consume' GROUP BY m.product_id`).all(s.id).map((r) => [r.product_id, r.q]));
  const sepTask = db.prepare("SELECT * FROM prod_tasks WHERE shift_id = ? AND kind = 'separation' AND status = 'done' ORDER BY id DESC LIMIT 1").get(s.id);
  const sepOut = sepTask ? db.prepare(`SELECT dl.product_id, dl.qty, dl.meta FROM doc_lines dl WHERE dl.doc_id = ?`).all(sepTask.doc_id).filter((l) => J(l.meta)?.role === 'out') : [];
  const sepMilk = sepTask ? r3(db.prepare("SELECT COALESCE(SUM(-qty), 0) AS q FROM stock_moves WHERE doc_id = ? AND product_id = ? AND qty < 0 AND kind = 'consume'").get(sepTask.doc_id, milkId).q) : 0;
  const ids = J(s.milk_shifts) ?? [];
  const received = r3(ids.length ? db.prepare(`SELECT COALESCE(SUM(dl.qty), 0) AS q FROM doc_lines dl JOIN docs d ON d.id = dl.doc_id JOIN shifts sh ON d.uuid = 'shift-' || sh.client_uuid
    WHERE sh.id IN (${ids.map(() => '?').join(',')}) AND d.type = 'milk_in'`).get(...ids).q : 0);
  const milkDirect = r3(used.get(milkId) ?? 0);
  const skimUsed = r3([...restIds].reduce((a, id) => a + (used.get(id) ?? 0), 0));
  const cream = r3(sepOut.filter((l) => !restIds.has(l.product_id)).reduce((a, l) => a + l.qty, 0));
  // separator cream entered during the shift (posted with the separation at closing)
  const input = J(s.sep_input) ?? {};
  const creamInput = r3(Object.values(input).reduce((a, q) => a + (Number(q) || 0), 0));
  // "Sotuvga o'tkazish": milk the technologist sent straight to the finished-goods warehouse
  const sold = toSaleOf(db, s.id);
  const soldMilk = r3(sold.get(milkId) ?? 0);
  const soldSkim = r3([...restIds].reduce((a, id) => a + (sold.get(id) ?? 0), 0));
  // "Hisobdan chiqarish": milk the technologist wrote off from Sut ombori during the shift
  const written = shiftWriteoffs(db, s, milkId);
  const writtenOff = r3(written.reduce((a, w) => a + w.qty, 0));
  // "Omborda qoldirish" (left for the next shift) and "Ombordan olindi" (left by the previous one)
  const kept = r3(s.keep_qty ?? 0);
  const carry = s.carry_from ? db.prepare('SELECT id, number, keep_qty FROM prod_shifts WHERE id = ?').get(s.carry_from) : null;
  const carryIn = r3(carry?.keep_qty ?? 0);
  const own = r3(milkDirect + soldMilk + writtenOff + kept + (sepTask ? sepMilk : skimUsed + soldSkim + creamInput));
  const available = r3(received + carryIn);
  // "Tayyorlash"ga ishlatildi: never more than what is left unexplained (that milk may have been older stock)
  const prepTasks = prepMilkTasks(db, s);
  const prepUsed = r3(prepTasks.reduce((a, t) => a + db.prepare("SELECT COALESCE(SUM(-qty), 0) q FROM stock_moves WHERE doc_id = ? AND product_id = ? AND qty < 0 AND kind = 'consume'").get(t.doc_id, milkId).q, 0));
  const prepMilk = r3(Math.min(prepUsed, Math.max(0, available - own)));
  const total = r3(own + prepMilk);
  // the cream share of the separated milk against the main separation's limit (percent)
  const creamQty = sepTask ? cream : creamInput;
  const sepTotal = sepTask ? sepMilk : r3(skimUsed + soldSkim + creamInput);
  const creamShare = creamQty > EPS && sepTotal > EPS ? Math.round((creamQty / sepTotal) * 10000) / 100 : null;
  const creamLimit = sep && (sep.cream_min_pct != null || sep.cream_max_pct != null) ? { min: sep.cream_min_pct, max: sep.cream_max_pct } : null;
  const creamOutside = creamShare != null && !!creamLimit && ((creamLimit.min != null && creamShare < creamLimit.min - 1e-9) || (creamLimit.max != null && creamShare > creamLimit.max + 1e-9));
  return {
    milk_shifts: ids, received, carry_in: carryIn, carry_from: carry ? `TS-${carry.number}` : null, available, prep_milk: prepMilk, prep_tasks: prepTasks.map((t) => t.id), written_off: writtenOff, writeoffs: written, kept,
    milk_direct: milkDirect, skim_used: skimUsed, cream: sepTask ? cream : null, sep_milk: sepMilk, total,
    cream_input: sepTask ? null : creamInput, sep_input: input, to_sale_milk: soldMilk, to_sale_skim: soldSkim, to_sale: r3(soldMilk + soldSkim),
    cream_share: creamShare, cream_limit: creamLimit, cream_outside: creamOutside,
    loss_qty: r3(available - total), separated: !!sepTask, need_separation: skimUsed + soldSkim > EPS && !sepTask && !(creamInput > EPS), separation_recipe: sep
      ? { id: sep.id, name: sep.name, outputs: sep.outputs.map((o) => ({ product_id: o.product_id, product: o.product, unit: o.unit, mode: o.cost_mode,
        qty: o.cost_mode === 'rest' ? r3((used.get(o.product_id) ?? 0) + (sold.get(o.product_id) ?? 0)) : null })) } : null,
  };
}

// Whole milk written off from Sut ombori by the shift's technologist while the shift was open, by reason.
function shiftWriteoffs(db, s, milkId) {
  return db.prepare(`SELECT COALESCE(r.name, 'Hisobdan chiqarildi') AS reason, ROUND(SUM(dl.qty), 3) AS qty FROM docs d JOIN doc_lines dl ON dl.doc_id = d.id
    LEFT JOIN stock_reasons r ON r.id = d.reason_id
    WHERE d.type = 'writeoff' AND d.status = 'posted' AND d.created_by_id = ? AND d.from_wh IN (?, ?) AND dl.product_id = ?
      AND d.doc_date >= ? AND (? IS NULL OR d.doc_date <= ?) GROUP BY r.id ORDER BY MIN(d.id)`)
    .all(s.user_id, milkWarehouse(db), commonStore(db) ?? 0, milkId, s.opened_at, s.closed_at ?? null, s.closed_at ?? null);
}

// "Omborda qoldirish" (technologist, open shift): part of the received milk stays in Sut ombori
// for tomorrow (0 clears it). Nothing moves now; the next shift takes it in automatically.
export function setShiftKeep(db, body, { userId }) {
  const s = myShift(db, userId);
  if (!s || s.status !== 'open') throw new StockError("Ochiq smena yo'q — avval ishlab chiqarishni boshlang");
  const qty = r3(Number(body?.qty) || 0);
  if (qty < 0) throw new StockError("Miqdor noto'g'ri");
  const book = productBalance(db, { warehouseId: milkWarehouse(db) }, rawMilkProduct(db));
  if (qty > book + EPS) throw new StockError(`Sut omborida ${r3(book)} kg bor — undan ko'p qoldirib bo'lmaydi`);
  db.prepare('UPDATE prod_shifts SET keep_qty = ? WHERE id = ?').run(qty > 0 ? qty : null, s.id);
  return shiftDetail(db, s.id);
}

// What a shift sent to sale, by product.
function toSaleOf(db, shiftId) {
  return new Map(db.prepare(`SELECT m.product_id, SUM(-m.qty) AS q FROM stock_moves m JOIN docs d ON d.id = m.doc_id
    WHERE d.type = 'to_sale' AND d.status = 'posted' AND json_extract(d.meta, '$.shift_id') = ? AND m.qty < 0 GROUP BY m.product_id`).all(shiftId).map((r) => [r.product_id, r.q]));
}

// The milk the shift can send to sale: whole milk, and skim milk (the separation's rest output).
export function toSaleProducts(db) {
  const milkId = rawMilkProduct(db);
  const sepR = db.prepare("SELECT id FROM recipes WHERE kind = 'separation' AND active = 1 ORDER BY sort, id LIMIT 1").get();
  const skim = sepR ? db.prepare("SELECT product_id FROM recipe_outputs WHERE recipe_id = ? AND cost_mode = 'rest'").all(sepR.id).map((r) => r.product_id) : [];
  return [milkId, ...skim].filter(Boolean).map((id) => ({ id, name: product(db, id)?.name, unit: product(db, id)?.unit, skim: id !== milkId }));
}

// Where Oddiy savdo sells a product from: milk sent to sale (whole / skim) from the
// finished-goods warehouse, everything else from its own warehouse.
export function saleWarehouse(db, productId) {
  if (toSaleProducts(db).some((x) => x.id === productId)) {
    const fin = stageByCode(db, 'finished')?.id;
    if (fin) return fin;
  }
  return placeOf(db, productId);
}

// "Sotuvga o'tkazish" (technologist, open shift): whole or skim milk goes straight to the
// finished-goods warehouse — no one accepts it — and is sold there through Oddiy savdo.
// Skim milk counts as used skim milk (the shift then needs the separator cream).
export function shiftToSale(db, body, { actor, userId }) {
  return db.transaction(() => {
    const uuid = String(body?.uuid || randomUUID()).slice(0, 80);
    const ex = db.prepare("SELECT id FROM docs WHERE uuid = ? AND type = 'to_sale'").get(uuid);
    if (ex) return { doc: getDoc(db, ex.id) };
    const s = myShift(db, userId);
    if (!s || s.status !== 'open') throw new StockError("Ochiq smena yo'q — sotuvga o'tkazish smena ichida bo'ladi");
    const p = toSaleProducts(db).find((x) => x.id === Number(body?.productId));
    if (!p) throw new StockError("Yog'li yoki yog'siz sutni tanlang");
    const qty = r3(Number(body?.qty));
    if (!(qty > 0)) throw new StockError('Miqdorni kiriting');
    const to = stageByCode(db, 'finished')?.id;
    if (!to) throw new StockError('Tayyor mahsulot ombori topilmadi');
    const sum = shiftSummary(db, s);
    let from; let allowNeg = false;
    if (!p.skim) from = milkWarehouse(db);
    else {
      from = sepWarehouse(db, userId);
      // before the separation, skim milk is taken below zero (made at closing), as in the tasks
      allowNeg = !sum.separated;
    }
    const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, to_wh, source, note, meta, created_by, created_by_id)
      VALUES (?, 'to_sale', ?, 'draft', ?, ?, ?, 'production', ?, ?, ?, ?)`).run(uuid, nextNumber(db, 'to_sale'), nowIso(), from, to,
      `TS-${s.number}: ${p.name} sotuvga`, JSON.stringify({ shift_id: s.id }), actor, userId).lastInsertRowid);
    const doc = getDoc(db, id);
    const ctx = { doc, at: nowIso(), touched: new Set() };
    const lid = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, meta, sort) VALUES (?, ?, ?, ?, 0)').run(id, p.id, qty, JSON.stringify({ from, to })).lastInsertRowid);
    const taken = takeOut(db, ctx, { productId: p.id, h: { warehouseId: from }, qty, lineId: lid, kind: 'transfer', allowNeg });
    const cost = r2(taken.reduce((a, x) => a + x.cost, 0));
    const lot = addIn(db, ctx, { productId: p.id, h: { warehouseId: to }, qty, cost, lineId: lid, kind: 'transfer',
      lot: { unitCost: cost / qty, seq: 1, provisional: taken.some((x) => !x.lotId) ? 1 : 0, shiftId: s.id } });
    const ins = db.prepare('INSERT INTO lot_sources (lot_id, source_lot_id, qty, doc_id) VALUES (?, ?, ?, ?)');
    for (const x of taken) {
      if (x.lotId) ins.run(lot, x.lotId, x.qty, id);
      else linkNegative(db, ctx, x, lot);
    }
    db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ? WHERE id = ?").run(actor, nowIso(), id);
    // it is sold once "Sotuvda mavjud" is on in its product card and it has a price
    return { doc: getDoc(db, id), shift: shiftDetail(db, s.id) };
  })();
}

// "Omborda qoldirish" (Qadoqlash / Quyish, 3.15): part of a quyma (KG semi-finished product)
// waiting at the stage before is not poured — it goes to Tayyor mahsulot ombori by weight,
// at its cost; it is sold once "Sotuvda mavjud" is on in its product card (2026-12-19). Never more than the stage holds.
export function keepToStore(db, body, { actor, userId }) {
  return db.transaction(() => {
    const uuid = String(body?.uuid || randomUUID()).slice(0, 80);
    const ex = db.prepare("SELECT id FROM docs WHERE uuid = ? AND type = 'keep_store'").get(uuid);
    if (ex) return { doc: getDoc(db, ex.id) };
    const p = product(db, Number(body?.productId));
    if (!p || p.kind !== 'semi') throw new StockError('Quymani tanlang');
    if (commonStore(db)) throw new StockError("Endi kerak emas: quyma umumiy qoldiqda turadi va shu yerdan sotiladi");
    const from = Number(body?.fromId);
    const src = db.prepare('SELECT id, name, is_stage FROM warehouses WHERE id = ? AND active = 1').get(from);
    if (!src?.is_stage) throw new StockError('Quyma turgan bosqich topilmadi');
    const to = stageByCode(db, 'finished')?.id;
    if (!to) throw new StockError('Tayyor mahsulot ombori topilmadi');
    if (to === from) throw new StockError("Bu mahsulot allaqachon Tayyor mahsulot omborida");
    const qty = r3(Number(body?.qty));
    if (!(qty > 0)) throw new StockError('Omborda qoldiriladigan miqdorni kiriting');
    const have = productBalance(db, { warehouseId: from }, p.id);
    if (qty > have + EPS) throw new StockError(`${p.name}: ${src.name}da ${r3(Math.max(0, have))} ${p.unit} bor — ko'pini qoldirib bo'lmaydi`);
    const stage = Number(body?.stageId) || null;
    const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, to_wh, source, note, meta, created_by, created_by_id)
      VALUES (?, 'keep_store', ?, 'draft', ?, ?, ?, 'production', ?, ?, ?, ?)`).run(uuid, nextNumber(db, 'keep_store'), nowIso(), from, to,
      `Omborda qoldirish: ${p.name}`, JSON.stringify({ stage_id: stage }), actor, userId).lastInsertRowid);
    const doc = getDoc(db, id);
    const ctx = { doc, at: nowIso(), touched: new Set() };
    const lid = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, meta, sort) VALUES (?, ?, ?, ?, 0)').run(id, p.id, qty, JSON.stringify({ from, to })).lastInsertRowid);
    const taken = takeOut(db, ctx, { productId: p.id, h: { warehouseId: from }, qty, lineId: lid, kind: 'transfer' });
    const cost = r2(taken.reduce((a, x) => a + x.cost, 0));
    const lot = addIn(db, ctx, { productId: p.id, h: { warehouseId: to }, qty, cost, lineId: lid, kind: 'transfer',
      lot: { unitCost: cost / qty, seq: 1, provisional: taken.some((x) => !x.lotId) ? 1 : 0 } });
    const ins = db.prepare('INSERT INTO lot_sources (lot_id, source_lot_id, qty, doc_id) VALUES (?, ?, ?, ?)');
    for (const x of taken) {
      if (x.lotId) ins.run(lot, x.lotId, x.qty, id);
      else linkNegative(db, ctx, x, lot);
    }
    db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ? WHERE id = ?").run(actor, nowIso(), id);
    return { doc: getDoc(db, id), left: r3(productBalance(db, { warehouseId: from }, p.id)) };
  })();
}

// Separation (before closing): the skim milk made is exactly the skim milk the shift
// used (it was taken below zero); the cream is entered. Separation never loses
// anything: the milk it takes = skim milk + cream. Posted at FIFO now; the shift
// close gives the milk its real cost.
// The separator cream, entered any time during the shift (0 / empty clears it). It is
// posted as the separation when the shift closes — not asked again there.
export function setShiftCream(db, shiftId, body, { userId }) {
  const s = getShift(db, shiftId);
  if (!s || s.user_id !== userId) throw new StockError('Smena topilmadi');
  if (s.status !== 'open') throw new StockError('Smena ochiq emas');
  const sum = shiftSummary(db, s);
  if (sum.separated) throw new StockError('Bu smenada separatsiya allaqachon kiritilgan');
  if (!sum.separation_recipe) throw new StockError("Separatsiya tarkibi yo'q (panel → Tarkiblar)");
  const fixedIds = new Set(sum.separation_recipe.outputs.filter((o) => o.mode !== 'rest').map((o) => o.product_id));
  const out = {};
  for (const o of Array.isArray(body?.outputs) ? body.outputs : []) {
    const q = r3(Number(o.qty) || 0);
    if (q < 0) throw new StockError("Miqdor noto'g'ri");
    if (q > 0 && fixedIds.has(Number(o.productId))) out[Number(o.productId)] = q;
  }
  db.prepare('UPDATE prod_shifts SET sep_input = ? WHERE id = ?').run(Object.keys(out).length ? JSON.stringify(out) : null, s.id);
  return shiftDetail(db, s.id);
}

export function separateShift(db, shiftId, body, { actor, userId }) {
  return db.transaction(() => {
    const s = getShift(db, shiftId);
    if (!s || s.user_id !== userId) throw new StockError('Smena topilmadi');
    if (s.status !== 'open') throw new StockError('Smena ochiq emas');
    const sum = shiftSummary(db, s);
    if (sum.separated) throw new StockError('Bu smenada separatsiya allaqachon kiritilgan');
    if (!sum.separation_recipe) throw new StockError('Separatsiya tarkibi yo\'q (panel → Tarkiblar)');
    const given = new Map((body?.outputs ?? []).filter((o) => o.qty != null && o.qty !== '').map((o) => [Number(o.productId), r3(o.qty)]));
    const r = recipeDetail(db, sum.separation_recipe.id);
    const outputs = r.outputs.map((o) => ({ productId: o.product_id, mode: o.cost_mode, value: o.cost_value,
      qty: o.cost_mode === 'rest' ? r3(sum.separation_recipe.outputs.find((x) => x.product_id === o.product_id)?.qty ?? 0) : (given.get(o.product_id) ?? 0) }));
    for (const o of outputs) if (!(o.qty >= 0)) throw new StockError('Miqdor noto\'g\'ri');
    const milkQty = r3(outputs.reduce((a, o) => a + o.qty, 0));
    if (!(milkQty > EPS)) throw new StockError('Separatsiyadan chiqqan miqdorni kiriting (toza qaymoq)');
    const milkId = rawMilkProduct(db);
    const stage = stageByCode(db, 'produce');
    const n = db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM prod_tasks').get().n;
    const tid = Number(db.prepare("INSERT INTO prod_tasks (uuid, number, shift_id, stage_id, user_id, recipe_id, kind, plan, created_by) VALUES (?, ?, ?, ?, ?, ?, 'separation', ?, ?)")
      .run(`sep-${s.uuid}`, n, s.id, stage?.id ?? null, s.user_id, r.id, JSON.stringify({ factor: 1, lines: [{ productId: milkId, qty: milkQty }] }), actor).lastInsertRowid);
    const t = getTask(db, tid);
    postProduction(db, t, s, r, [{ productId: milkId, qty: milkQty }], outputs, actor, 'Separatsiya', [s.user_id], [], { sources: [{ h: { warehouseId: milkWarehouse(db) } }] });
    db.prepare("UPDATE prod_tasks SET status = 'done', result = ?, done_at = ? WHERE id = ?")
      .run(JSON.stringify({ lines: [{ productId: milkId, qty: milkQty }], outputs: outputs.map((o) => ({ productId: o.productId, qty: o.qty })), workers: [s.user_id] }), nowIso(), tid);
    return shiftDetail(db, s.id);
  })();
}

function taskRow(db, t) {
  const plan = J(t.plan) ?? {};
  const out = plan.productId ? product(db, plan.productId) : null;
  const result = J(t.result);
  if (result?.outputs) result.outputs = result.outputs.map((o) => ({ ...o, product: product(db, o.productId)?.name, unit: product(db, o.productId)?.unit }));
  const rr = t.recipe_id ? db.prepare('SELECT name, kind FROM recipes WHERE id = ?').get(t.recipe_id) : null;
  const recipe = rr?.name ?? null;
  const fixDocs = (result?.fixes ?? []).map((f) => f.docId);
  const outputs = t.doc_id ? db.prepare(`SELECT dl.product_id, p.name AS product, p.unit, dl.qty, dl.meta FROM doc_lines dl JOIN products p ON p.id = dl.product_id
    WHERE dl.doc_id = ? ORDER BY dl.sort`).all(t.doc_id).filter((l) => J(l.meta)?.role === 'out').map((l) => {
    const lots = db.prepare('SELECT l.unit_cost, l.qty0, l.provisional FROM lots l WHERE l.doc_id = ? AND l.product_id = ? ORDER BY l.id').all(t.doc_id, l.product_id);
    const cost = r2(lots.reduce((a, x) => a + x.unit_cost * (x.qty0 ?? 0), 0));
    // after a Tuzatish: the count as it stands now (the document keeps what was first written)
    const fixedQty = fixDocs.length ? result?.outputs?.find((o) => o.productId === l.product_id)?.qty : null;
    return { product_id: l.product_id, product: l.product, unit: l.unit, qty: fixedQty ?? l.qty, written_qty: l.qty, unit_cost: l.qty ? r2(cost / l.qty) : null, cost, provisional: lots.some((x) => x.provisional) };
  }) : [];
  const stage = t.stage_id ? db.prepare('SELECT name, stage_type FROM warehouses WHERE id = ?').get(t.stage_id) : null;
  return {
    id: t.id, uuid: t.uuid, number: t.number, label: `TQ-${t.number}`, shift_id: t.shift_id, stage_id: t.stage_id, stage: stage?.name ?? null, stage_type: stage?.stage_type ?? null,
    user_id: t.user_id, user_name: t.user_id ? holderName(db, { userId: t.user_id }) : null,
    recipe_id: t.recipe_id, recipe, kind: t.kind, status: t.status, multi: plan.multi ?? null, product_id: plan.productId ?? null, product: out?.name ?? null, product_unit: out?.unit ?? null,
    factor: plan.factor ?? 1, plan: (plan.lines ?? []).map((l) => ({ ...l, product: product(db, l.productId)?.name, unit: product(db, l.productId)?.unit, product_kind: product(db, l.productId)?.kind })),
    result, outputs, milk_qty: t.milk_qty, doc_id: t.doc_id, created_at: t.created_at, done_at: t.done_at,
    workers: (result?.workers ?? []).map((id) => ({ id, name: holderName(db, { userId: id }) })),
    // Tuzatish: a finished pouring / packing task or stage move; its count now (after any fix)
    card: String(t.uuid).startsWith('batch-'), // written by a Partiya card: changed only there
    fixable: t.status === 'done' && !String(t.uuid).startsWith('batch-') && (t.kind === 'keep' || ['pour', 'pack'].includes(rr?.kind)),
    final_qty: result?.outputs?.[0]?.qty ?? null, fixes: result?.fixes ?? [],
    wages: t.doc_id ? db.prepare(`SELECT party_id AS user_id, -SUM(amount) AS amount FROM party_entries WHERE doc_id IN (${[t.doc_id, ...fixDocs].map(() => '?').join(',')}) AND party_type = 'staff' AND kind IN ('piece','reversal') GROUP BY party_id`).all(t.doc_id, ...fixDocs)
      .filter((w) => Math.abs(w.amount) >= 0.005).map((w) => ({ ...w, name: holderName(db, { userId: w.user_id }) })) : [],
    approval_note: t.approval_note, approved_by: t.approved_by, cancel_reason: t.cancel_reason,
  };
}

export function shiftDetail(db, id) {
  takeCarry(db, getShift(db, id));
  const s = getShift(db, id);
  if (!s) return null;
  const tasks = db.prepare('SELECT * FROM prod_tasks WHERE shift_id = ? ORDER BY id').all(id).map((t) => taskRow(db, t));
  const seen = new Map(); const many = new Map();
  for (const t of tasks) if (t.kind === 'cook' && t.status !== 'cancelled') many.set(t.recipe_id, (many.get(t.recipe_id) ?? 0) + 1);
  for (const t of tasks) {
    if (t.kind !== 'cook' || t.status === 'cancelled' || (many.get(t.recipe_id) ?? 0) < 2) continue;
    seen.set(t.recipe_id, (seen.get(t.recipe_id) ?? 0) + 1);
    t.batch = seen.get(t.recipe_id);
  }
  return {
    ...s, label: `TS-${s.number}`, user_name: holderName(db, { userId: s.user_id }), close_data: J(s.close_data),
    milk: shiftMilk(db, s), separation: s.status === 'closed' ? null : shiftSeparation(db, s.user_id), summary: shiftSummary(db, s), tasks,
  };
}

export function listShifts(db, { status, from, to, userId } = {}) {
  const where = []; const args = [];
  if (status) { where.push('status = ?'); args.push(status); }
  if (userId) { where.push('user_id = ?'); args.push(userId); }
  if (from) { where.push("date(opened_at, '+5 hours') >= ?"); args.push(from); }
  if (to) { where.push("date(opened_at, '+5 hours') <= ?"); args.push(to); }
  return db.prepare(`SELECT * FROM prod_shifts ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT 300`).all(...args).map((s) => ({
    ...s, label: `TS-${s.number}`, user_name: holderName(db, { userId: s.user_id }), close_data: J(s.close_data),
    tasks: db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(milk_qty), 0) AS milk FROM prod_tasks WHERE shift_id = ? AND status = 'done'").get(s.id),
  }));
}

// The stage journal: every task done at a stage, newest first, with who did it.
export function stageJournal(db, { stageId = null, userId = null, from = null, to = null, limit = 300 } = {}) {
  const where = ["status <> 'open'", "json_extract(result, '$.card') IS NULL"]; const args = []; // (a started pour that became a card is not work of its own)
  if (stageId) { where.push('stage_id = ?'); args.push(stageId); }
  if (userId) { where.push('user_id = ?'); args.push(userId); }
  if (from) { where.push("date(COALESCE(done_at, created_at), '+5 hours') >= ?"); args.push(from); }
  if (to) { where.push("date(COALESCE(done_at, created_at), '+5 hours') <= ?"); args.push(to); }
  return db.prepare(`SELECT * FROM prod_tasks WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT ?`).all(...args, Math.min(limit, 1000)).map((t) => taskRow(db, t));
}

// ---------------------------------------------------------------- tasks
const getTask = (db, id) => db.prepare('SELECT * FROM prod_tasks WHERE id = ?').get(id);
export const taskDetail = (db, id) => { const t = getTask(db, id); return t ? taskRow(db, t) : null; };

// A task at a 'change' stage starts from the stage's recipe: lines scaled by factor
// (or by the milk to use, or the number of units); any line may be changed for this
// batch, swapped for one of its alternatives, or given its variant. The technologist's
// tasks (the production stage) belong to their shift, opened on the first task.
export function createTask(db, { uuid, stageId, recipeId, productId, factor, milkQty, units, lines, extra }, { actor, userId }) {
  const u = String(uuid || randomUUID()).slice(0, 80);
  const ex = db.prepare('SELECT * FROM prod_tasks WHERE uuid = ?').get(u);
  if (ex) return ex;
  // Pouring / packing / reprocessing a finished product: its Tex karta names the recipe.
  let outProduct = null;
  if (productId && stageId) {
    const p = product(db, Number(productId));
    if (!p) throw new StockError('Mahsulot topilmadi');
    recipeId = texRecipe(db, p.id, Number(stageId));
    if (!recipeId) throw new StockError(`"${p.name}" Tex kartasida bu bosqich uchun tarkib tanlanmagan`);
    outProduct = p.id;
  }
  const r = texApply(db, recipeDetail(db, Number(recipeId)), outProduct);
  if (!r || !r.active) throw new StockError('Tarkib topilmadi');
  const st = getStage(db, stageId ?? r.stage_id);
  if (!st || st.stage_type !== 'change') throw new StockError('Bosqich topilmadi');
  if (r.stage_id !== st.id) throw new StockError(`"${r.name}" — "${st.name}" bosqichining tarkibi emas`);
  // the main separation is entered in the technologist's shift, never as a task
  if (r.kind === 'separation') throw new StockError("Asosiy separatsiya topshiriq emas: qaymoq smenada kiritiladi. Boshqa mahsulotlar uchun \"Ajratish\" tarkibini tanlang");
  if (!r.product_id && r.kind !== 'split' && !outProduct) throw new StockError(`"${r.name}" umumiy tarkib — qaysi tayyor mahsulot chiqishini tanlang`);
  if (r.kind === 'reprocess') outProduct = null;
  const shift = st.stage_code === 'produce' ? ensureShift(db, userId) : null; // Tayyorlash works without a shift
  let f = Number(factor) || 1;
  if (PER_UNIT.has(r.kind) && units != null) f = Number(units);
  if (milkQty != null && milkQty !== '' && !PER_UNIT.has(r.kind)) {
    if (!(r.base_milk > 0)) throw new StockError('Bu tarkibda asosiy xomashyo yo\'q; miqdorni koeffitsiyent bilan bering');
    f = Number(milkQty) / r.base_milk;
  }
  if (!(f > 0)) throw new StockError('Miqdor noto\'g\'ri');
  const over = new Map((Array.isArray(lines) ? lines : []).map((l) => [Number(l.lineId), l]));
  const planLines = r.lines.map((l) => {
    const o = over.get(l.id);
    const pid = o?.productId ? Number(o.productId) : l.product_id;
    const { alt } = allowedChoice(db, l, pid);
    const baseQty = alt?.qty ?? l.qty;
    const fixed = ['pour', 'pack'].includes(r.kind) && PACK_KINDS.has(product(db, pid)?.kind);
    const qty = fixed ? r3(baseQty * f) : o?.qty != null && o.qty !== '' ? r3(o.qty) : r3(baseQty * f);
    if (!(qty >= 0)) throw new StockError(`${l.product}: miqdor noto'g'ri`);
    // containers / labels: how many of them are washed ("Yuvilgan"); the rest are new
    const washed = PACK_KINDS.has(product(db, pid)?.kind) && Number(o?.washed) > 0 ? Math.min(r3(o.washed), qty) : 0;
    return { lineId: l.id, productId: pid, qty, ...(washed > 0 ? { washed } : {}) };
  });
  // Other materials chosen from the list for this batch (not in the recipe).
  for (const x of Array.isArray(extra) ? extra : []) {
    const p = product(db, Number(x.productId));
    if (!p) throw new StockError('Qo\'shimcha xomashyo topilmadi');
    if (p.has_variants) throw new StockError(`${p.name}: variantini tanlang`);
    const q = r3(x.qty);
    if (!(q > 0)) throw new StockError(`${p.name}: miqdor noto'g'ri`);
    planLines.push({ lineId: null, productId: p.id, qty: q, extra: true });
  }
  const n = db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM prod_tasks').get().n;
  const id = Number(db.prepare('INSERT INTO prod_tasks (uuid, number, shift_id, stage_id, user_id, recipe_id, kind, plan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(u, n, shift?.id ?? null, st.id, userId, r.id, r.kind, JSON.stringify({ factor: r3(f), lines: planLines, productId: outProduct ?? r.product_id ?? null }), actor).lastInsertRowid);
  return getTask(db, id);
}

// A recipe line may take: its product, one of its alternatives, or a variant of
// either ("Zakvaska" → "Zakvaska / 499").
function allowedChoice(db, line, pid) {
  if (pid === line.product_id) return { alt: null };
  const alt = line.alts.find((a) => a.product_id === pid);
  if (alt) return { alt };
  const p = product(db, pid);
  if (p?.parent_id === line.product_id) return { alt: null };
  const altParent = p?.parent_id ? line.alts.find((a) => a.product_id === p.parent_id) : null;
  if (altParent) return { alt: altParent };
  throw new StockError(`${line.product}: faqat tarkibdagi mahsulot, uning alternativi yoki varianti tanlanadi`);
}

// Allowed output weight for a batch: the recipe range scaled by input weight.
// A conditional limit applies when all its products are among the inputs; with
// several, the most specific (most products) wins. Otherwise the recipe's own range.
export function matchingLimit(r, inputs) {
  const used = new Set(inputs.filter((l) => l.qty > 0).map((l) => Number(l.productId)));
  return (r.limits ?? []).filter((x) => x.product_ids.every((pid) => used.has(pid))).sort((a, b) => b.product_ids.length - a.product_ids.length)[0] ?? null;
}
export function outputRange(db, r, inputs) {
  const rule = matchingLimit(r, inputs);
  const min = rule ? rule.out_min : r.out_min;
  const max = rule ? rule.out_max : r.out_max;
  if (min == null && max == null) return null;
  const inWeight = inputs.reduce((a, l) => a + weightKg(product(db, l.productId), l.qty), 0);
  const scale = r.base_weight > 0 ? inWeight / r.base_weight : 1;
  return { min: min == null ? null : r3(min * scale), max: max == null ? null : r3(max * scale), scale: r3(scale), rule: rule ? (rule.name || rule.products.join(' + ')) : null };
}

// Ordinary warehouses for a material: those that hold it, the worker's own first, then by how much.
function storesOf(db, productId, userId, bal) {
  const kept = new Set(keptWarehouses(db, userId));
  return db.prepare(`SELECT w.id FROM warehouses w WHERE ${STORE_PLACE} ORDER BY w.sort, w.id`).all().map((w) => ({ id: w.id, q: bal(w.id), k: kept.has(w.id) ? 1 : 0 }))
    .sort((a, b) => (b.q > EPS) - (a.q > EPS) || b.k - a.k || b.q - a.q).map((x) => x.id);
}

// Where an input comes from, in order: the previous stage on the map (of the input
// itself, then of what the recipe makes), the raw-milk warehouse for milk, the
// warehouses the worker keeps, then the stage's own warehouse. The first with enough is used; with not enough
// anywhere, a previous stage goes below zero; separation outputs may go below zero
// during the technologist's shift; otherwise the shortage is refused.
// Where a task takes each material from (the rule: a stage keeps only what it made):
//  - milk: the milk warehouse (and the shift's separation);
//  - the product the stage before made (quyma for pouring...): that stage — using
//    more than it holds takes it below zero there;
//  - raw materials, containers, labels: any warehouse that has enough (the worker's own
//    first), else the one holding most — never the stage itself (no standard warehouse
//    since 2026-12-09);
//  - what lives at stages (quyma, Oxliq, cream...): the stage before, else this stage.
function inputSource(db, { t, r, productId, qty, status = null }) {
  const bal = (id) => (status ? statusBalance(db, { warehouseId: id }, productId, status) : productBalance(db, { warehouseId: id }, productId));
  const p = product(db, productId);
  const isStage = (id) => !!db.prepare('SELECT is_stage FROM warehouses WHERE id = ?').get(id)?.is_stage;
  const out = J(t.plan)?.productId ?? r.product_id;
  const prevs = [...new Set([prevStage(db, productId, t.stage_id), out ? prevStage(db, out, t.stage_id) : null].filter(Boolean))];
  // Tayyorlash takes from the stock only, with no shift behind it
  if (getStage(db, t.stage_id)?.stage_code === 'prep') {
    const home = stageByCode(db, 'produce')?.id; // where quyma and the separator's outputs lie
    if (p?.kind === 'main_raw' && productId !== rawMilkProduct(db) && sepProducts(db).has(productId)) {
      // skim milk is separated only at the end of the technologist's shift: only what is there already
      const at = [sepWarehouse(db, t.user_id), milkWarehouse(db)].find((id) => id && bal(id) >= qty - EPS);
      if (!at) throw new StockError(`${p.name}: omborda yetarli emas (bor: ${Math.max(0, bal(sepWarehouse(db, t.user_id)))}, kerak: ${qty})`);
      return { h: { warehouseId: at } };
    }
    if (p?.kind !== 'main_raw' && sepProducts(db).has(productId) && bal(sepWarehouse(db, t.user_id)) >= qty - EPS) return { h: { warehouseId: sepWarehouse(db, t.user_id) } };
    if (p?.kind === 'finished') return { h: { warehouseId: homeOf(db, productId) ?? t.stage_id } };
    if (p?.kind === 'semi' && home) prevs.push(home);
  }
  // Stages never hold milk, raw materials, containers or labels (user rule 2026-12-04):
  // those always come from their own warehouses, never from a stage.
  if (p?.kind === 'main_raw') {
    const list = [...new Set([milkWarehouse(db), sepWarehouse(db, t.user_id)].filter(Boolean))];
    for (const id of list) if (bal(id) >= qty - EPS) return { h: { warehouseId: id } };
    if (t.shift_id && sepProducts(db).has(productId)) return { h: { warehouseId: sepWarehouse(db, t.user_id) }, allowNeg: true };
    if (!list.length) throw new StockError(`${p.name}: sut ombori topilmadi`);
    return { h: { warehouseId: list.find((id) => bal(id) > EPS) ?? list[0] } };
  }
  if (t.shift_id && sepProducts(db).has(productId) && bal(sepWarehouse(db, t.user_id)) >= qty - EPS) return { h: { warehouseId: sepWarehouse(db, t.user_id) } };
  const store = STORE_KINDS.has(p?.kind);
  // One common stock (2026-12-21): what the pourer or the packer takes from the stock and not from
  // a stage's own goods is counted there, below zero too — never at their own stage.
  if (p?.kind === 'semi' && commonStore(db)) {
    return { h: { warehouseId: prevs.find((id) => bal(id) >= qty - EPS) ?? homeOf(db, productId) }, allowNeg: true };
  }
  // A semi-finished product (quyma) is sometimes bought or kept in a warehouse: when the stage
  // before cannot give it all, a warehouse that has enough gives it, instead of pushing the
  // stage below zero.
  // 2026-12-09: when nothing came from the stage before (it holds none), a warehouse that holds
  // it gives it — the one with enough, else the one with most (below zero there) — never a minus
  // at the stage before.
  if (!store && p?.kind === 'semi') {
    const full = prevs.find((id) => bal(id) >= qty - EPS);
    if (full) return { h: { warehouseId: full }, allowNeg: true };
    // warehouses, and Tayyor mahsulot ombori (a quyma kept there by "Omborda qoldirish" or bought)
    const fin = stageByCode(db, 'finished')?.id;
    const stores = [...storesOf(db, productId, t.user_id, bal), ...(fin ? [fin] : [])].filter((id) => !prevs.includes(id) && id !== t.stage_id)
      .sort((a, b) => (bal(b) > EPS) - (bal(a) > EPS));
    const w = stores.find((id) => bal(id) >= qty - EPS);
    if (w) return { h: { warehouseId: w } };
    if (!prevs.some((id) => bal(id) > EPS)) {
      const most = stores.find((id) => bal(id) > EPS);
      if (most) return { h: { warehouseId: most }, allowNeg: true };
    }
  }
  // made by the stage before: from there, below zero if more is used (only what lives at stages)
  const prevHas = store ? null : prevs.find((id) => bal(id) > EPS) ?? (p?.kind === 'semi' ? prevs[0] : null);
  if (prevHas) return { h: { warehouseId: prevHas }, allowNeg: true };
  if (store) {
    const list = storesOf(db, productId, t.user_id, bal);
    const full = list.find((id) => bal(id) >= qty - EPS);
    if (full) return { h: { warehouseId: full } };
    const most = list.find((id) => bal(id) > EPS) ?? placeOf(db, productId) ?? list[0];
    if (most) return { h: { warehouseId: most } };
  }
  // lives at stages (or has no warehouse of its own): the warehouses the worker keeps, then this stage
  const list = [...new Set([...keptWarehouses(db, t.user_id).filter((w) => !isStage(w)), t.stage_id])];
  for (const id of list) if (bal(id) >= qty - EPS) return { h: { warehouseId: id } };
  if (t.shift_id && sepProducts(db).has(productId)) return { h: { warehouseId: sepWarehouse(db, t.user_id) }, allowNeg: true };
  return { h: { warehouseId: list.find((id) => bal(id) > EPS) ?? t.stage_id } };
}

// "Zakvaska" in the plan becomes the variant with the most stock where the worker
// takes from (the app normally asks which one).
function resolveVariant(db, t, r, l) {
  const p = product(db, l.productId);
  if (!p?.has_variants) return l;
  const vs = variantsOf(db, p.id).map((v) => {
    const prevs = [prevStage(db, v.id, t.stage_id)].filter(Boolean);
    const places = [...prevs, ...db.prepare(`SELECT w.id FROM warehouses w WHERE ${STORE_PLACE}`).all().map((w) => w.id), ...keptWarehouses(db, t.user_id)].filter(Boolean);
    return { id: v.id, q: Math.max(0, ...places.map((w) => productBalance(db, { warehouseId: w }, v.id))) };
  }).sort((a, b) => b.q - a.q);
  if (!vs.length || !(vs[0].q > EPS)) throw new StockError(`${p.name}: variantini tanlang (omborda hech bir varianti yo'q)`);
  return { ...l, productId: vs[0].id };
}

function cleanQtyLines(db, lines, what) {
  if (!Array.isArray(lines) || !lines.length) throw new StockError(`${what}: kamida bitta qator`);
  return lines.map((l) => {
    const p = usable(db, Number(l.productId));
    if (!p) throw new StockError(`${what}: mahsulot topilmadi`);
    const qty = r3(l.qty);
    if (!(qty >= 0)) throw new StockError(`${p.name}: miqdor noto'g'ri`);
    const washed = PACK_KINDS.has(p.kind) && Number(l.washed) > 0 ? Math.min(r3(l.washed), qty) : 0;
    return { productId: p.id, qty, lineId: l.lineId, ...(washed > 0 ? { washed } : {}) };
  }).filter((l) => l.qty > 0);
}

// Who did it: the people ticked (default: the person doing it); each must be active.
export function cleanWorkers(db, list, fallback) {
  const given = Array.isArray(list) && list.length;
  if (!given && db.prepare('SELECT COALESCE(is_staff, 1) s FROM users WHERE id = ?').get(fallback)?.s === 0) {
    throw new StockError("Kim bilan qildingiz — ishni qilgan xodim(lar)ni tanlang");
  }
  const workers = [...new Set((given ? list : [fallback]).map(Number))];
  for (const w of workers) {
    const u = db.prepare('SELECT COALESCE(is_staff, 1) s FROM users WHERE id = ? AND active = 1').get(w);
    if (!u) throw new StockError('Xodim topilmadi');
    if (!u.s || isAgent(db, w)) throw new StockError("Faqat xodim belgilangan odamlarni tanlang");
  }
  return workers;
}

// Finish a task: actual inputs (default: the plan) and the weighed output(s).
// Out of the scaled range → it waits for a manager (unless approve is set).
// A finished product whose Tex karta has no Quyish / Qadoqlash leaves the technologist's hands
// as it is: its Partiya card opens here and goes with its task (set by batches.js).
let made = { route: () => null, done: () => {}, cancelled: () => {} };
export const setOnMade = (fns) => { made = fns; };
export function completeTask(db, taskId, body, { actor, approve = false }) {
  return db.transaction(() => {
    const t = getTask(db, taskId);
    if (!t) throw new StockError('Topshiriq topilmadi');
    if (t.status === 'done') return { task: taskRow(db, t) };
    // the same finish sent again (the app's offline queue) while it waits for a manager
    if (t.status === 'approval' && !approve) return { task: taskRow(db, t), needApproval: true };
    const okStatus = approve ? t.status === 'approval' : t.status === 'open';
    if (!okStatus) throw new StockError(t.status === 'approval' ? 'Topshiriq rahbar tasdig\'ini kutmoqda' : 'Topshiriq yopiq');
    const s = getShift(db, t.shift_id);
    if (s && s.status !== 'open') throw new StockError('Smena ochiq emas');
    const b = approve ? J(t.result) : body;
    const r = recipeDetail(db, t.recipe_id);
    const plan = J(t.plan);
    const inputs = cleanQtyLines(db, b?.lines ?? plan.lines, 'Xomashyo').map((l) => resolveVariant(db, t, r, l));
    if (!inputs.length && getStage(db, t.stage_id)?.stage_code === 'prep') throw new StockError('Ishlatilgan xomashyo miqdorini kiriting');
    let outputs;
    let shortfall = [];
    let outsideOut = null;
    if (r.kind === 'reprocess') {
      const units = r3(inputs.reduce((a, l) => a + l.qty, 0));
      const given = new Map((b?.outputs ?? []).map((o) => [Number(o.productId), o.qty == null || o.qty === '' ? null : r3(o.qty)]));
      outputs = r.outputs.map((o) => {
        const e = reprocessExpect(db, r, o, units);
        const qty = given.get(o.product_id) ?? e.qty;
        if (!(qty >= 0)) throw new StockError(`${o.product}: miqdor noto'g'ri`);
        if (o.is_container && qty > e.qty + EPS) throw new StockError(`${o.product}: ${e.qty} tadan ko'p bo'lmaydi`);
        if (!o.is_container && ((e.min != null && qty < e.min - EPS) || (e.max != null && qty > e.max + EPS))) outsideOut ??= { product: o.product, qty, min: e.min, max: e.max };
        return { productId: o.product_id, qty, mode: 'fixed', value: o.cost_value ?? 0, container: !!o.is_container, expected: e.qty };
      });
      // Containers that did not come out must be explained (broken / lost, can be split).
      const box = outputs.find((o) => o.container);
      const missing = box ? r3(box.expected - box.qty) : 0;
      shortfall = (Array.isArray(b?.shortfall) ? b.shortfall : []).map((x) => {
        const reason = db.prepare("SELECT * FROM stock_reasons WHERE id = ? AND section = 'reprocess' AND active = 1").get(Number(x.reasonId));
        if (!reason) throw new StockError('Idish sababi topilmadi');
        return { reason, qty: r3(x.qty) };
      }).filter((x) => x.qty > 0);
      const told = r3(shortfall.reduce((a, x) => a + x.qty, 0));
      if (Math.abs(told - missing) > EPS) {
        throw new StockError(`${box ? box.expected : 0} ta chiqishi kerak edi, ${box ? box.qty : 0} ta kiritdingiz — qolgan ${missing} tasi nima bo'ldi?`, { missing, told });
      }
    } else if (r.kind !== 'separation' && r.kind !== 'split') {
      const q = r3(b?.outputQty ?? b?.outputs?.[0]?.qty ?? (PER_UNIT.has(r.kind) ? plan.factor : null));
      if (!(q > 0)) throw new StockError(PER_UNIT.has(r.kind) ? 'Nechta chiqqanini kiriting' : 'Chiqqan mahsulot og\'irligini kiriting');
      outputs = [{ productId: plan.productId ?? r.product_id, qty: q, mode: 'rest' }];
    } else {
      const given = new Map((b?.outputs ?? []).map((o) => [Number(o.productId), o.qty == null || o.qty === '' ? null : r3(o.qty)]));
      outputs = r.outputs.map((o) => ({ productId: o.product_id, qty: given.get(o.product_id) ?? 0, mode: o.cost_mode, value: o.cost_value }));
      for (const o of outputs) if (!(o.qty >= 0)) throw new StockError(`${product(db, o.productId)?.name}: miqdor noto'g'ri`);
      if (!outputs.some((o) => o.qty > 0)) throw new StockError('Chiqqan mahsulotlar miqdorini kiriting');
      if (r.kind === 'split') {
        // Ajratish: each output against its own range, scaled by what really went in
        const inWeight = inputs.reduce((a, l) => a + weightKg(product(db, l.productId), l.qty), 0);
        if (!(inWeight > EPS)) throw new StockError('Ketgan xomashyo miqdorini kiriting');
        const scale = r.base_weight > 0 ? inWeight / r.base_weight : 1;
        for (const o of r.outputs) {
          if (o.out_min == null && o.out_max == null) continue;
          const q = outputs.find((x) => x.productId === o.product_id).qty;
          const mn = o.out_min == null ? null : r3(o.out_min * scale); const mx = o.out_max == null ? null : r3(o.out_max * scale);
          if ((mn != null && q < mn - EPS) || (mx != null && q > mx + EPS)) { outsideOut ??= { product: o.product, qty: q, min: mn, max: mx, unit: o.unit }; break; }
        }
        // the fixed / percent costs may not exceed what went in: write off the surplus first
        splitCostCheck(db, t, r, inputs, outputs);
      }
    }
    // Pouring / packing: containers and labels are always as many as came out (the
    // worker only splits them into new / washed).
    if (['pour', 'pack'].includes(r.kind)) {
      const n = outputs[0].qty;
      for (const l of inputs) {
        if (!PACK_KINDS.has(product(db, l.productId)?.kind)) continue;
        l.qty = n;
        if (l.washed) l.washed = Math.min(r3(l.washed), n);
      }
    }
    // Pouring / packing limit: grams a unit (what went in ÷ units) against the netto weight.
    if (r.kind === 'pour' || r.kind === 'pack') {
      const p = product(db, outputs[0].productId);
      const kg = r3(inputs.filter((l) => !PACK_KINDS.has(product(db, l.productId)?.kind)).reduce((a, l) => a + weightKg(product(db, l.productId), l.qty), 0));
      const pr = pourRange(unitLimit(db, p?.id), kg);
      const n = outputs[0].qty;
      if (pr && (n < pr.min || (pr.max != null && n > pr.max))) {
        const per = Math.round((kg * 1000) / n);
        if (!approve && !b?.force) {
          throw new StockError(`${pr.min} va ${pr.max ?? '∞'} dona orasida bo'lishi kerak (1 donaga ${per} gr chiqyapti, ruxsat ${pr.lo ?? 0}–${pr.hi ?? '∞'} gr). Mahsulot vazniga yoki soniga e'tibor bering`, { pourLimit: { min: pr.min, max: pr.max, per } });
        }
        outsideOut ??= { product: p.name, qty: n, min: pr.min, max: pr.max, unit: 'dona', per_g: per, quyma_kg: kg };
      }
    }
    const range = outputRange(db, r, inputs);
    const outWeight = r3(outputs.reduce((a, o) => a + weightKg(product(db, o.productId), o.qty), 0));
    const outside = (r.kind !== 'reprocess' && range && ((range.min != null && outWeight < range.min - EPS) || (range.max != null && outWeight > range.max + EPS))) || !!outsideOut;
    // "Who did it with you" only where a piece wage is paid (never in production).
    const workers = r.rates.some((x) => x.amount > 0) ? cleanWorkers(db, b?.workers, t.user_id) : [t.user_id];
    const stored = { lines: inputs, outputs: outputs.map((o) => ({ productId: o.productId, qty: o.qty })), outputQty: !['separation', 'split', 'reprocess'].includes(r.kind) ? outputs[0].qty : undefined,
      shortfall: shortfall.map((x) => ({ reasonId: x.reason.id, reason: x.reason.name, qty: x.qty })), workers, note: b?.note ?? null };
    if (outside && !approve) {
      db.prepare("UPDATE prod_tasks SET status = 'approval', result = ? WHERE id = ?").run(JSON.stringify({ ...stored, range: outsideOut ?? range, outWeight }), t.id);
      addAlert(db, 'prod.limit', outsideOut
        ? `TQ-${t.number} (${r.name}): ${outsideOut.product} ${outsideOut.qty}${outsideOut.unit ? ` ${outsideOut.unit}` : ''}, ruxsat ${outsideOut.min ?? '—'}–${outsideOut.max ?? '—'}${outsideOut.per_g ? ` (1 donaga ${outsideOut.per_g} gr)` : ''}. Tasdiqlang yoki rad eting.`
        : `TQ-${t.number} (${r.name}): chiqish ${outWeight} kg, ruxsat ${range.min ?? '—'}–${range.max ?? '—'} kg${range.rule ? ` (shartli limit: ${range.rule})` : ''}. Tasdiqlang yoki rad eting.`,
        { taskId: t.id, shiftId: s?.id ?? null, userIds: [t.user_id] });
      return { needApproval: true, range: outsideOut ? { min: outsideOut.min, max: outsideOut.max } : range, outWeight, task: taskRow(db, getTask(db, t.id)) };
    }
    postProduction(db, t, s, r, inputs, outputs, actor, b?.note, workers, shortfall);
    db.prepare("UPDATE prod_tasks SET status = 'done', result = ?, done_at = ? WHERE id = ?").run(JSON.stringify({ ...stored, range, outWeight }), nowIso(), t.id);
    made.done(db, getTask(db, t.id), actor);
    if (approve) closeAlerts(db, 'taskId', t.id, actor);
    return { task: taskRow(db, getTask(db, t.id)) };
  })();
}

// Where the output goes: the stage's own warehouse; separation outputs to the
// raw-material warehouse (they are raw materials for the next batches); a
// reprocessed container back to the container warehouse.
// Ajratish: the fixed / percent costs never exceed the cost of what went in, and the
// "qolgan" output takes the rest — so it must come out. Costs are read from the stock
// the task would take (FIFO), without writing anything.
function splitCostCheck(db, t, r, inputs, outputs) {
  const sp = db.prepare('SAVEPOINT split_check'); sp.run();
  let total = 0;
  try {
    const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, to_wh, source, created_by, created_by_id)
      VALUES (?, 'production', 0, 'draft', ?, ?, ?, 'production', 'check', ?)`).run(`check-${t.uuid}-${Date.now()}`, nowIso(), t.stage_id, t.stage_id, t.user_id).lastInsertRowid);
    const ctx = { doc: getDoc(db, id), at: nowIso(), touched: new Set() };
    for (const l of inputs) {
      const src = inputSource(db, { t, r, productId: l.productId, qty: l.qty });
      for (const y of takeOut(db, ctx, { productId: l.productId, h: src.h, qty: l.qty, kind: 'consume', allowNeg: !!src.allowNeg })) total += y.cost;
    }
  } finally { db.prepare('ROLLBACK TO split_check').run(); db.prepare('RELEASE split_check').run(); }
  total = r2(total);
  const fixed = r2(outputs.filter((o) => o.mode === 'fixed').reduce((a, o) => a + o.qty * (o.value ?? 0), 0) + outputs.filter((o) => o.mode === 'percent').reduce((a, o) => a + (total * (o.value ?? 0)) / 100, 0));
  if (fixed > total + 0.005) {
    const names = outputs.filter((o) => o.mode !== 'rest' && o.qty > 0).map((o) => product(db, o.productId)?.name).join(', ');
    throw new StockError(`${names}: qat'iy tannarx (${fmtSum(fixed)}) ketgan xomashyo tannarxidan (${fmtSum(total)}) oshib ketdi. Avval ortiqcha xomashyoni hisobdan chiqaring`, { fixed, total });
  }
  if (!outputs.some((o) => o.mode === 'rest' && o.qty > EPS)) {
    throw new StockError(`${outputs.filter((o) => o.mode === 'rest').map((o) => product(db, o.productId)?.name).join(', ')} chiqmadi — qolgan tannarx shu mahsulotga tushadi, miqdorini kiriting`);
  }
}
const fmtSum = (n) => Math.round(n).toLocaleString('ru-RU').replace(/ /g, ' ');

function outputPlace(db, t, r, o) {
  if (commonStore(db) && product(db, o.productId)?.kind !== 'finished') return { warehouseId: placeOf(db, o.productId) };
  // Tayyorlash: ready goods go straight into the stock too, unless their Tex karta has more stages
  if (commonStore(db) && getStage(db, t.stage_id)?.stage_code === 'prep' && !made.route(db, o.productId, t.stage_id)) return { warehouseId: homeOf(db, o.productId) };
  if (r.kind === 'separation') return { warehouseId: sepWarehouse(db, t.user_id) };
  if (r.kind === 'reprocess' && o.container) {
    const pack = db.prepare("SELECT id FROM warehouses WHERE kind = 'pack' AND active = 1 AND is_stage = 0 ORDER BY sort, id LIMIT 1").get();
    if (pack) return { warehouseId: pack.id };
  }
  // something with a warehouse of its own (a raw material, a container...) never stays at a stage
  const home = STORE_KINDS.has(product(db, o.productId)?.kind) ? placeOf(db, o.productId) : null;
  if (home && !db.prepare('SELECT is_stage FROM warehouses WHERE id = ?').get(home)?.is_stage) return { warehouseId: home };
  return { warehouseId: t.stage_id };
}

function postProduction(db, t, s, r, inputs, outputs, actor, note, workers, shortfall = [], { sources = null } = {}) {
  const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, to_wh, source, note, created_by, created_by_id)
    VALUES (?, 'production', ?, 'draft', ?, ?, ?, 'production', ?, ?, ?)`).run(`task-${t.uuid}`, nextNumber(db, 'production'), nowIso(), t.stage_id, t.stage_id,
    `TQ-${t.number}: ${r.name}${note ? ` — ${String(note).slice(0, 200)}` : ''}`, actor, t.user_id).lastInsertRowid);
  const doc = getDoc(db, id);
  const ctx = { doc, at: nowIso(), touched: new Set() };
  const insLine = db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, meta, sort) VALUES (?, ?, ?, ?, ?)');
  let total = 0; let milk = 0; const taken = [];
  const batch = !!J(t.result)?.batch; // a Partiya card: a receipt not entered yet never stops it
  inputs.forEach((l, i) => {
    const kind = product(db, l.productId).kind;
    // containers / labels: the washed ones from washed lots, the rest from new ones
    const w = PACK_KINDS.has(kind) && !sources?.[i] ? r3(Math.min(Number(l.washed) || 0, l.qty)) : 0;
    const parts = PACK_KINDS.has(kind) && !sources?.[i]
      ? [{ qty: w, status: 'washed' }, { qty: r3(l.qty - w), status: 'new' }].filter((x) => x.qty > EPS)
      : [{ qty: l.qty, status: null }];
    const srcs = parts.map((x) => sources?.[i] ?? inputSource(db, { t, r, productId: l.productId, qty: x.qty, status: x.status }));
    const lid = Number(insLine.run(id, l.productId, l.qty, JSON.stringify({ role: 'in', from: srcs[0]?.h.warehouseId ?? null, ...(w > 0 ? { washed: w } : {}) }), i).lastInsertRowid);
    parts.forEach((x, k) => {
      for (const y of takeOut(db, ctx, { productId: l.productId, h: srcs[k].h, qty: x.qty, lineId: lid, kind: 'consume', allowNeg: batch || !!srcs[k].allowNeg, status: x.status })) { total += y.cost; taken.push({ ...y, productId: l.productId }); }
    });
    if (kind === 'main_raw') milk += l.qty;
  });
  // Piece rates: part of the cost, owed to the workers (split equally).
  let wagePaid = 0;
  if (r.kind !== 'separation' && r.rates.length) {
    const units = r.kind === 'reprocess' ? inputs.reduce((a, l) => a + l.qty, 0) : outputs.reduce((a, o) => a + o.qty, 0);
    total += wagePaid = payWorkers(db, ctx, workers, r2(r.rate_total * units), `TQ-${t.number} · ${outName(db, t, r)}: ${r.rates.map((x) => `${x.name} ${x.amount}`).join(' + ')} (${r3(units)} × ${r.rate_total})`);
  }
  total = r2(total);
  // Cost of each output.
  const costs = new Map();
  const fixed = outputs.filter((o) => o.mode === 'fixed').reduce((a, o) => { const c = r2(o.qty * o.value); costs.set(o.productId, c); return a + c; }, 0);
  const pct = outputs.filter((o) => o.mode === 'percent').reduce((a, o) => { const c = r2((total * o.value) / 100); costs.set(o.productId, c); return a + c; }, 0);
  const restOuts = outputs.filter((o) => o.mode === 'rest' && o.qty > 0);
  const rest = r2(total - fixed - pct);
  const restQty = restOuts.reduce((a, o) => a + o.qty, 0);
  let left = Math.max(0, rest);
  restOuts.forEach((o, i) => {
    const c = i === restOuts.length - 1 ? r2(left) : r2((Math.max(0, rest) * o.qty) / restQty);
    left -= c; costs.set(o.productId, c);
  });
  if (r.kind === 'reprocess') {
    // Containers that did not come out: first made at their fixed cost, then written
    // off by reason (company expense or the worker's debt). The rest of the input cost
    // (the spoiled content) is the reprocessing loss; if outputs are worth more, a variance.
    const box = outputs.find((o) => o.container);
    let lost = 0;
    for (const x of shortfall) {
      const c = r2(x.qty * (box?.value ?? 0));
      lost += c;
      const effect = x.reason.effect ?? (x.reason.charge === 'staff' ? 'staff' : 'company');
      if (effect === 'staff') chargeStaff(db, ctx, t.user_id, c, 'reprocess', `TQ-${t.number}: idish ${x.reason.name}`);
      else lossPnl(db, ctx, x.reason, 'reprocess', c, `TQ-${t.number}: idish ${x.reason.name} (${x.qty})`);
    }
    const left2 = r2(rest - lost);
    pnl(db, ctx, left2 >= 0 ? 'reprocess_loss' : 'cost_variance', left2, `TQ-${t.number}: ${r.name}`);
  } else if (r.kind === 'split' && (rest < -0.005 || !restOuts.length)) {
    // never written as a variance: the task is refused (splitCostCheck says why first)
    throw new StockError("Qat'iy tannarx ketgan xomashyo tannarxidan oshib ketdi. Avval ortiqcha xomashyoni hisobdan chiqaring");
  } else if (rest < 0 || !restOuts.length) {
    // Fixed outputs worth more than the whole batch: the gap is a cost variance.
    pnl(db, ctx, 'cost_variance', rest, `${r.name}: tannarx taqsimoti farqi`);
  }
  const outQty = outputs.reduce((a, o) => a + o.qty, 0);
  // Final only when the technologist's shift closes (and nothing came from below zero).
  const provisional = !!s || taken.some((x) => !x.lotId || db.prepare('SELECT provisional FROM lots WHERE id = ?').get(x.lotId)?.provisional);
  outputs.filter((o) => o.qty > 0).forEach((o, i) => {
    const dest = outputPlace(db, t, r, o);
    const lid = Number(insLine.run(id, o.productId, o.qty, JSON.stringify({ role: 'out', mode: o.mode, to: dest.warehouseId }), 100 + i).lastInsertRowid);
    const c = costs.get(o.productId) ?? 0;
    const lot = addIn(db, ctx, { productId: o.productId, h: dest, qty: o.qty, cost: c, lineId: lid, kind: 'produce',
      lot: { unitCost: c / o.qty, seq: i + 1, provisional: provisional ? 1 : 0, shiftId: s?.id ?? null } });
    const share = o.qty / outQty;
    // extra costs carried on: this task's piece wage and what the inputs already carried
    if (o.mode === 'rest' && r.kind !== 'separation') {
      const carried = taken.reduce((a, x) => a + (x.lotId ? (db.prepare('SELECT extra_cost FROM lots WHERE id = ?').get(x.lotId)?.extra_cost ?? 0) * x.qty : 0), 0);
      const extra = ((wagePaid + carried) * share) / o.qty;
      if (extra > 0) db.prepare('UPDATE lots SET extra_cost = ? WHERE id = ?').run(Math.min(extra, c / o.qty), lot);
    }
    const ins = db.prepare('INSERT INTO lot_sources (lot_id, source_lot_id, qty, doc_id) VALUES (?, ?, ?, ?)');
    for (const x of taken) {
      if (x.lotId) ins.run(lot, x.lotId, r3(x.qty * share), id);
      else linkNegative(db, ctx, x, lot, share);
    }
  });
  db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ? WHERE id = ?").run(actor, nowIso(), id);
  // Separation outputs below zero during the shift are expected (settled at its end).
  if (!t.shift_id) negativeAlerts(db, ctx);
  db.prepare('UPDATE prod_tasks SET doc_id = ?, milk_qty = ? WHERE id = ?').run(id, r3(milk), t.id);
  return id;
}

// What a task made, for the worker's statement ("TQ-12 · Qatiq 5% 400 gr: Quyish 170").
function outName(db, t, r) {
  const pid = J(t.plan)?.productId ?? r.product_id;
  return (pid && product(db, pid)?.name) || r.name;
}

// Piece wage split equally between the workers (the last takes the rounding).
function payWorkers(db, ctx, workers, wage, note) {
  if (!(wage > 0)) return 0;
  let left = wage;
  workers.forEach((w, i) => {
    const share = i === workers.length - 1 ? r2(left) : r2(wage / workers.length);
    left -= share;
    chargeStaff(db, ctx, w, -share, 'piece', `${note}${workers.length > 1 ? ` ÷ ${workers.length}` : ''}`);
  });
  return wage;
}

// A 'keep' stage (incubator, cold room, capping, finished goods...): move qty of a
// product on from the previous stage on its map into this stage. Less than is there
// leaves the rest behind; more sends the previous stage below zero (alert). The
// stage's piece rate (if any) is paid to the people ticked and added to the cost.
// The warehouse reason a shortfall counted at a keep stage is written off under (made once).
function stageLossReason(db) {
  const name = 'Bosqichda kamchilik';
  const r = db.prepare("SELECT id FROM stock_reasons WHERE name = ? AND section = 'warehouse'").get(name);
  if (r) return r.id;
  return Number(db.prepare("INSERT INTO stock_reasons (name, charge, sort, section) VALUES (?, 'company', 90, 'warehouse')").run(name).lastInsertRowid);
}

// lost: units found missing / broken when counting what came from the previous stage —
// they are written off there (a "Bosqichda kamchilik" write-off), not moved on.
export function keepTask(db, { uuid, stageId, productId, qty, lost, workers, note }, { actor, userId, noWage = false, lot: own = null }) {
  return db.transaction(() => {
    const u = String(uuid || randomUUID()).slice(0, 80);
    const ex = db.prepare('SELECT * FROM prod_tasks WHERE uuid = ?').get(u);
    if (ex) return { task: taskRow(db, ex) };
    const st = getStage(db, stageId);
    if (!st || st.stage_type !== 'keep') throw new StockError('Bosqich topilmadi');
    const p = product(db, Number(productId));
    if (!p) throw new StockError('Mahsulot topilmadi');
    const q = r3(qty);
    if (!(q > 0)) throw new StockError('Miqdorni kiriting');
    let from = prevStage(db, p.id, st.id);
    if (!from) {
      // Not on the map (or the first stage): from a warehouse this person keeps that has it.
      from = keptWarehouses(db, userId).find((w) => w !== st.id && productBalance(db, { warehouseId: w }, p.id) > EPS) ?? null;
      if (!from) throw new StockError(`"${p.name}" mahsuloti xaritasida "${st.name}"dan oldingi bosqich yo'q`);
    }
    // the extra cost of this stage for this product (Tex karta → "Qo'shimcha xarajat"); none — nothing is paid
    const wt = db.prepare('SELECT w.* FROM product_stages ps JOIN wage_types w ON w.id = ps.wage_type_id WHERE ps.product_id = ? AND ps.stage_id = ?').get(p.id, st.id);
    const rate = noWage ? 0 : wt?.amount ?? 0;
    const ws = rate > 0 ? cleanWorkers(db, workers, userId) : [userId];
    const n = db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM prod_tasks').get().n;
    const tid = Number(db.prepare("INSERT INTO prod_tasks (uuid, number, stage_id, user_id, kind, plan, created_by) VALUES (?, ?, ?, ?, 'keep', ?, ?)")
      .run(u, n, st.id, userId, JSON.stringify({ productId: p.id, qty: q }), actor).lastInsertRowid);
    const docId = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, to_wh, source, note, created_by, created_by_id)
      VALUES (?, 'stage_move', ?, 'draft', ?, ?, ?, 'production', ?, ?, ?)`).run(`task-${u}`, nextNumber(db, 'stage_move'), nowIso(), from, st.id,
      `TQ-${n}: ${st.name}${note ? ` — ${String(note).slice(0, 200)}` : ''}`, actor, userId).lastInsertRowid);
    const ctx = { doc: getDoc(db, docId), at: nowIso(), touched: new Set() };
    const ins = db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, meta, sort) VALUES (?, ?, ?, ?, ?)');
    const lin = Number(ins.run(docId, p.id, q, JSON.stringify({ role: 'in', from }), 0).lastInsertRowid);
    const lout = Number(ins.run(docId, p.id, q, JSON.stringify({ role: 'out', mode: 'rest', to: st.id }), 100).lastInsertRowid);
    const taken = takeOut(db, ctx, { productId: p.id, h: { warehouseId: from }, qty: q, lineId: lin, kind: 'consume', lot: own });
    const wage = rate > 0 ? payWorkers(db, ctx, ws, r2(rate * q), `TQ-${n} · ${p.name}: ${wt.name} ${rate} (${q} × ${rate})`) : 0;
    let wleft = wage;
    taken.forEach((x, i) => {
      const w = i === taken.length - 1 ? r2(wleft) : r2((wage * x.qty) / q);
      wleft -= w;
      const src = x.lotId ? db.prepare('SELECT * FROM lots WHERE id = ?').get(x.lotId) : null;
      const cost = r2(x.cost + w);
      const lot = addIn(db, ctx, { productId: p.id, h: { warehouseId: st.id }, qty: x.qty, cost, lineId: lout, kind: 'produce',
        lot: { unitCost: cost / x.qty, seq: i + 1, producedAt: src?.produced_at, expiresAt: src?.expires_at, provisional: src ? src.provisional : 1 } });
      if (x.lotId) db.prepare('INSERT INTO lot_sources (lot_id, source_lot_id, qty, doc_id) VALUES (?, ?, ?, ?)').run(lot, x.lotId, x.qty, docId);
      else linkNegative(db, ctx, x, lot);
      const extra = (src?.extra_cost ?? 0) + w / x.qty;
      if (extra > 0) db.prepare('UPDATE lots SET extra_cost = ? WHERE id = ?').run(extra, lot);
    });
    db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ? WHERE id = ?").run(actor, nowIso(), docId);
    negativeAlerts(db, ctx);
    const lq = r3(lost);
    let lostDocId = null;
    if (lq > 0) {
      lostDocId = createDoc(db, { type: 'writeoff', uuid: `lost-${u}`, from: { warehouseId: from }, reasonId: stageLossReason(db),
        lines: [{ productId: p.id, qty: lq }], note: `TQ-${n}: ${st.name} — sanaganda kamchilik` }, { actor, userId }).id;
    }
    db.prepare("UPDATE prod_tasks SET status = 'done', doc_id = ?, result = ?, done_at = ? WHERE id = ?")
      .run(docId, JSON.stringify({ productId: p.id, qty: q, workers: ws, from, outputs: [{ productId: p.id, qty: q }], ...(lostDocId ? { lost: lq, lostDocId } : {}) }), nowIso(), tid);
    return { task: taskRow(db, getTask(db, tid)) };
  })();
}

export function rejectTaskApproval(db, taskId, actor, note) {
  const t = getTask(db, taskId);
  if (!t || t.status !== 'approval') throw new StockError('Tasdiq kutayotgan topshiriq emas');
  if (!note) throw new StockError('Sababini yozing');
  db.prepare("UPDATE prod_tasks SET status = 'open', approval_note = ?, approved_by = ? WHERE id = ?").run(String(note).slice(0, 300), actor, t.id);
  closeAlerts(db, 'taskId', t.id, actor);
  return taskDetail(db, t.id);
}

export function approveTask(db, taskId, actor, note) {
  const t = getTask(db, taskId);
  if (!t || t.status !== 'approval') throw new StockError('Tasdiq kutayotgan topshiriq emas');
  db.prepare('UPDATE prod_tasks SET approval_note = ?, approved_by = ? WHERE id = ?').run(note ? String(note).slice(0, 300) : null, actor, t.id);
  return completeTask(db, t.id, null, { actor, approve: true });
}

// Cancel a task: an unfinished one just closes; a finished one is reversed while
// nothing made by it has moved on (and, for the technologist, while the shift is open).
export function cancelTask(db, taskId, actor, reason) {
  if (!reason) throw new StockError('Bekor qilish sababini yozing');
  return db.transaction(() => {
    const t = getTask(db, taskId);
    if (!t) throw new StockError('Topshiriq topilmadi');
    if (t.status === 'cancelled') throw new StockError('Topshiriq allaqachon bekor qilingan');
    if (t.status === 'done') {
      if (String(t.uuid).startsWith('batch-')) throw new StockError("Bu ish partiya kartasidan yozilgan — uni omborchi partiyaning o'zida tuzatadi");
      if (t.shift_id && getShift(db, t.shift_id).status !== 'open') throw new StockError('Smena yopilgan; topshiriqni bekor qilib bo\'lmaydi');
      // its Tuzatish documents go first (newest first)
      for (const f of [...(J(t.result)?.fixes ?? [])].reverse()) {
        const fd = getDoc(db, f.docId);
        if (fd?.status === 'posted') { cancelDocTx(db, fd, actor, reason); db.prepare('DELETE FROM lot_sources WHERE doc_id = ?').run(fd.id); }
      }
      const lots = db.prepare('SELECT id FROM lots WHERE doc_id = ?').all(t.doc_id).map((l) => l.id);
      // (uses by documents that were cancelled themselves do not count)
      if (lots.length && db.prepare(`SELECT 1 FROM stock_moves WHERE lot_id IN (${lots.map(() => '?').join(',')}) AND doc_id <> ?
        AND doc_id NOT IN (SELECT id FROM docs WHERE status = 'cancelled') LIMIT 1`).get(...lots, t.doc_id)) {
        throw new StockError('Bu topshiriqdan chiqqan mahsulot keyingi bosqichga o\'tgan yoki ishlatilgan');
      }
      cancelDocTx(db, getDoc(db, t.doc_id), actor, reason);
      made.cancelled(db, t, actor, reason);
      // a shortfall written off when counting goes back too
      const lostDoc = J(t.result)?.lostDocId;
      if (lostDoc && getDoc(db, lostDoc)?.status === 'posted') cancelDocTx(db, getDoc(db, lostDoc), actor, reason);
      db.prepare('DELETE FROM lot_sources WHERE doc_id = ?').run(t.doc_id);
      db.prepare('DELETE FROM neg_links WHERE doc_id = ?').run(t.doc_id);
    }
    db.prepare("UPDATE prod_tasks SET status = 'cancelled', cancel_reason = ?, milk_qty = 0 WHERE id = ?").run(String(reason).slice(0, 300), t.id);
    closeAlerts(db, 'taskId', t.id, actor);
    return taskDetail(db, t.id);
  })();
}

// Delete the current work of a stage from the panel (like the collectors' shifts):
// - 'produce' (technologist): every shift not closed yet (open or waiting for
//   approval) — its tasks are cancelled (stock goes back), the chosen collector
//   shifts are freed, and the shift is removed;
// - any other stage (pouring, capping...): its unfinished tasks and today's tasks.
// Newest first, so things made from each other unwind in order. If something made
// here has already gone on to the next stage, nothing is deleted and the answer
// says what to delete there first. Returns the labels of what was removed.
export function deleteActiveWork(db, actor, { stage, userId = null }) {
  const reason = "Panel orqali o'chirildi";
  const day = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  const who = userId ? ' AND user_id = ?' : '';
  const args = userId ? [userId] : [];
  return db.transaction(() => {
    const out = [];
    const blocked = [];
    const cancelAll = (tasks) => {
      for (const t of tasks) {
        try { cancelTask(db, t.id, actor, reason); out.push(`TQ-${t.number}`); } catch (e) { blocked.push(`TQ-${t.number}: ${e.message}`); }
      }
    };
    if (stage === 'produce') {
      for (const s of db.prepare(`SELECT * FROM prod_shifts WHERE status IN ('open', 'approval')${who} ORDER BY id DESC`).all(...args)) {
        db.prepare("UPDATE prod_shifts SET status = 'open' WHERE id = ?").run(s.id); // a waiting shift's tasks can be cancelled too
        cancelAll(db.prepare("SELECT * FROM prod_tasks WHERE shift_id = ? AND status <> 'cancelled' ORDER BY id DESC").all(s.id));
        db.prepare('UPDATE prod_tasks SET shift_id = NULL WHERE shift_id = ?').run(s.id);
        db.prepare('UPDATE lots SET shift_id = NULL WHERE shift_id = ?').run(s.id);
        db.prepare('DELETE FROM prod_shift_milk WHERE prod_shift_id = ?').run(s.id);
        db.prepare('DELETE FROM prod_shifts WHERE id = ?').run(s.id);
        out.push(`smena #${s.number}`);
      }
    } else {
      const ids = db.prepare('SELECT id FROM warehouses WHERE is_stage = 1 AND stage_code = ?').all(String(stage)).map((w) => w.id);
      if (!ids.length) throw new StockError('Bosqich topilmadi');
      cancelAll(db.prepare(`SELECT * FROM prod_tasks WHERE stage_id IN (${ids.map(() => '?').join(',')})${who}
        AND (status IN ('open', 'approval') OR (status = 'done' AND date(done_at, '+5 hours') = ?)) ORDER BY id DESC`).all(...ids, ...args, day));
    }
    if (blocked.length) throw new StockError(`O'chirib bo'lmadi — avval keyingi bosqichdagi ishni o'chiring: ${blocked.join('; ')}`);
    return out;
  })();
}

export function closeAlerts(db, key, id, actor) {
  db.prepare(`UPDATE alerts SET resolved_at = datetime('now'), resolved_by = ? WHERE type = 'prod.limit' AND resolved_at IS NULL
    AND json_extract(payload, '$.${key}') = ?`).run(actor, id);
}

// ---------------------------------------------------------------- closing a shift
// Add an amount to a task's "rest" outputs (by quantity; fixed-cost outputs like
// cream keep their cost), passing it on to whatever was made from them.
function revalueRest(db, ctx, docId, amount, label) {
  if (Math.abs(amount) < 0.005) return;
  const outs = db.prepare(`SELECT l.id, l.qty0, dl.meta FROM lots l JOIN doc_lines dl ON dl.doc_id = l.doc_id AND dl.product_id = l.product_id
    WHERE l.doc_id = ? ORDER BY l.id`).all(docId).filter((o) => (J(o.meta)?.mode ?? 'rest') === 'rest' && J(o.meta)?.role === 'out');
  const q = outs.reduce((a, o) => a + (o.qty0 ?? 0), 0);
  if (!outs.length || !(q > 0)) { pnl(db, ctx, 'production_loss', amount, label); return; }
  let left = amount;
  outs.forEach((o, j) => {
    const c = j === outs.length - 1 ? r2(left) : r2((amount * o.qty0) / q);
    left -= c;
    revalueLot(db, ctx, o.id, c);
  });
}

// body: losses: [{ reasonId, qty }] — the loss (received − used − cream) explained
// in full. Then:
// 1. the loss milk leaves "Sut ombori";
// 2. the milk this shift used takes the real cost of the chosen collector shifts:
//    what was taken at FIFO goes back, the chosen shifts' milk goes out instead,
//    and the difference reaches the products (and the loss);
// 3. losses with effect "cost" are spread over the products by the value of the
//    main raw materials (milk, skim milk) each one used — the milk gets dearer, so
//    do the products; "company" is an expense, "staff" the person's debt.
export function closeShift(db, shiftId, body, { actor, approve = false }) {
  return db.transaction(() => {
    const s = getShift(db, shiftId);
    if (!s) throw new StockError('Smena topilmadi');
    const okStatus = approve ? s.status === 'approval' : s.status === 'open';
    if (!okStatus) throw new StockError(s.status === 'approval' ? 'Smena rahbar tasdig\'ini kutmoqda' : 'Smena yopilgan');
    const b = approve ? J(s.close_data)?.body : (body ?? {});
    if (db.prepare("SELECT 1 FROM prod_tasks WHERE shift_id = ? AND status IN ('open','approval')").get(s.id)) {
      throw new StockError('Avval ochiq topshiriqlarni yakunlang yoki bekor qiling');
    }
    let sum = shiftSummary(db, s);
    if (sum.need_separation) throw new StockError(`Separator qaymog'ini kiriting: smenada ${sum.skim_used} kg yog'siz sut ishlatilgan`);
    if (!approve && !sum.separated && sum.cream_input > EPS) {
      separateShift(db, s.id, { outputs: Object.entries(sum.sep_input).map(([productId, qty]) => ({ productId: Number(productId), qty })) }, { actor, userId: s.user_id });
      sum = shiftSummary(db, getShift(db, s.id));
    }
    if (sum.total > sum.carry_in + EPS && !sum.milk_shifts.length) throw new StockError("Qabul qilingan sutni tanlang (sut yig'uvchilar smenalari)");
    if (sum.loss_qty < -EPS) throw new StockError(`Qabul qilingan sut (${sum.available} kg) sarflangandan (${sum.total} kg) kam — yana smena tanlang`, { received: sum.available, total: sum.total });
    const losses = (Array.isArray(b.losses) ? b.losses : []).map((l) => {
      const reason = db.prepare("SELECT * FROM stock_reasons WHERE id = ? AND section = 'tech' AND active = 1").get(Number(l.reasonId));
      if (!reason) throw new StockError('Yo\'qotish sababi topilmadi');
      const qty = r3(l.qty);
      if (!(qty >= 0)) throw new StockError(`${reason.name}: miqdor noto'g'ri`);
      return { reason, qty };
    }).filter((l) => l.qty > 0);
    const lossSum = r3(losses.reduce((a, l) => a + l.qty, 0));
    if (Math.abs(lossSum - Math.max(0, sum.loss_qty)) > EPS) {
      throw new StockError(`Yo'qotish ${Math.max(0, sum.loss_qty)} kg — sabablari bo'yicha to'liq kiriting (hozir ${lossSum} kg)`, { loss: sum.loss_qty, entered: lossSum });
    }
    // Proportional limits: limit_qty per limit_base kg of milk used.
    const over = losses.filter((l) => l.reason.limit_qty != null && l.reason.limit_base > 0)
      .map((l) => ({ reason: l.reason.name, qty: l.qty, allowed: r3((l.reason.limit_qty * sum.total) / l.reason.limit_base) }))
      .filter((x) => x.qty > x.allowed + EPS);
    if (sum.kept > EPS) {
      const book = productBalance(db, { warehouseId: milkWarehouse(db) }, rawMilkProduct(db));
      if (sum.kept > r3(book - lossSum) + EPS) throw new StockError(`Omborda qoldi ${sum.kept} kg — Sut omborida yo'qotishdan keyin ${r3(book - lossSum)} kg qoladi`);
    }
    // the main separation's cream share outside its limit: the leader approves the shift
    const creamOff = sum.cream_outside ? { share: sum.cream_share, min: sum.cream_limit.min, max: sum.cream_limit.max } : null;
    const data = { body: b, ...sum, losses: losses.map((l) => ({ reasonId: l.reason.id, reason: l.reason.name, qty: l.qty })), over, cream_off: creamOff };
    if ((over.length || creamOff) && !approve) {
      db.prepare("UPDATE prod_shifts SET status = 'approval', close_data = ? WHERE id = ?").run(JSON.stringify(data), s.id);
      const parts = [...over.map((o) => `${o.reason} ${o.qty} kg (ruxsat ${o.allowed} kg)`),
        ...(creamOff ? [`separatsiyada qaymoq ${creamOff.share}% (ruxsat ${creamOff.min ?? '—'}–${creamOff.max ?? '—'}%)`] : [])];
      addAlert(db, 'prod.limit', `TS-${s.number} (${holderName(db, { userId: s.user_id })}): ${parts.join(', ')}. Tasdiqlang yoki rad eting.`,
        { shiftId: s.id });
      return { needApproval: true, over, creamOff, shift: shiftDetail(db, s.id) };
    }

    const milkId = rawMilkProduct(db);
    const milkH = { warehouseId: milkWarehouse(db) };
    const docId = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, source, note, created_by, created_by_id)
      VALUES (?, 'shift_close', ?, 'draft', ?, ?, 'prod_shift', ?, ?, ?)`).run(`pshift-${s.uuid}`, nextNumber(db, 'shift_close'), nowIso(), milkH.warehouseId, `TS-${s.number}`, actor, s.user_id).lastInsertRowid);
    const ctx = { doc: getDoc(db, docId), at: nowIso(), touched: new Set() };
    const insLine = db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, meta, sort) VALUES (?, ?, ?, ?, ?)');
    // 1. the loss milk leaves the milk warehouse (FIFO for now)
    const lossLines = losses.map((l, i) => {
      const lid = Number(insLine.run(docId, milkId, l.qty, JSON.stringify({ role: 'loss', reasonId: l.reason.id, reason: l.reason.name }), i + 1).lastInsertRowid);
      const c = r2(takeOut(db, ctx, { productId: milkId, h: milkH, qty: l.qty, lineId: lid, kind: 'loss' }).reduce((a, x) => a + x.cost, 0));
      return { ...l, lineId: lid, cost: c };
    });
    // 2. the shift's milk stays at its FIFO cost (user rule 2026-12-06): the technologist takes
    // milk from Sut ombori oldest first; the collector shifts chosen only count the received
    // milk for the close (received − used = loss), they never change which milk or what cost.
    const taskDocs = db.prepare("SELECT doc_id FROM prod_tasks WHERE shift_id = ? AND status = 'done' AND doc_id IS NOT NULL").all(s.id).map((t) => t.doc_id);
    const docs = [...taskDocs, docId];
    const consumed = db.prepare(`SELECT * FROM stock_moves WHERE warehouse_id = ? AND product_id = ? AND qty < 0 AND kind IN ('consume','loss')
      AND doc_id IN (${docs.map(() => '?').join(',')})`).all(milkH.warehouseId, milkId, ...docs);
    const T = r3(consumed.reduce((a, m) => a - m.qty, 0));
    const Cold = r2(consumed.reduce((a, m) => a - m.cost, 0));
    let unitNew = T > 0 ? Cold / T : 0;
    // the old "chosen shifts' cost" swap, kept off
    if (CHOSEN_SHIFT_COST && T > EPS && (sum.milk_shifts.length || s.carry_from)) {
      for (const m of consumed) insertMove(db, ctx, { productId: milkId, lotId: m.lot_id, h: milkH, qty: -m.qty, cost: -m.cost, kind: 'swap' });
      const carried = s.carry_from ? (J(getShift(db, s.carry_from)?.milk_shifts) ?? []) : [];
      const lots = db.prepare(`SELECT l.id, l.unit_cost FROM lots l WHERE l.product_id = ? AND l.doc_id IN (${milkDocsOf(db, [...carried, ...sum.milk_shifts]).map((d) => d.doc_id).join(',') || '0'}) ORDER BY l.produced_at, l.id`).all(milkId);
      let left = T; let Cnew = 0;
      for (const l of lots) {
        if (left <= EPS) break;
        const bal = db.prepare('SELECT ROUND(COALESCE(SUM(qty), 0), 3) q, ROUND(COALESCE(SUM(cost), 0), 2) c FROM stock_moves WHERE lot_id = ? AND warehouse_id = ?').get(l.id, milkH.warehouseId);
        if (bal.q <= EPS) continue;
        const q = r3(Math.min(left, bal.q));
        const c = Math.abs(q - bal.q) <= EPS ? bal.c : r2(q * l.unit_cost);
        insertMove(db, ctx, { productId: milkId, lotId: l.id, h: milkH, qty: -q, cost: -c, kind: 'swap' });
        Cnew += c; left = r3(left - q);
      }
      if (left > EPS) Cnew += takeOut(db, ctx, { productId: milkId, h: milkH, qty: left, kind: 'swap' }).reduce((a, x) => a + x.cost, 0);
      unitNew = Cnew / T;
      // the difference reaches whoever used the milk
      const byDoc = new Map();
      for (const m of consumed) {
        const d = r2(-m.qty * unitNew + m.cost);
        if (m.doc_id === docId) { const ll = lossLines.find((x) => x.lineId === m.line_id); if (ll) ll.cost = r2(ll.cost + d); continue; }
        byDoc.set(m.doc_id, r2((byDoc.get(m.doc_id) ?? 0) + d));
      }
      for (const [d, amount] of byDoc) revalueRest(db, ctx, d, amount, `TS-${s.number}: sut tannarxi`);
    }
    // 3. the loss
    let spread = 0;
    for (const l of lossLines) {
      const effect = l.reason.effect ?? (l.reason.charge === 'staff' ? 'staff' : 'company');
      if (effect === 'cost') spread += l.cost;
      else if (effect === 'staff') chargeStaff(db, ctx, s.user_id, l.cost, 'production', l.reason.name);
      else lossPnl(db, ctx, l.reason, 'tech', l.cost, `TS-${s.number}: ${l.reason.name}`);
    }
    spread = r2(spread);
    if (Math.abs(spread) >= 0.005) {
      // by the value of the main raw materials each product used (milk at its real cost now, skim milk at its own)
      const tasks = db.prepare("SELECT * FROM prod_tasks WHERE shift_id = ? AND status = 'done' AND kind <> 'separation' AND doc_id IS NOT NULL").all(s.id);
      const value = (t) => db.prepare(`SELECT m.product_id, m.lot_id, -m.qty AS q, -m.cost AS c FROM stock_moves m JOIN products p ON p.id = m.product_id
        WHERE m.doc_id = ? AND m.qty < 0 AND m.kind = 'consume' AND p.kind = 'main_raw'`).all(t.doc_id)
        .reduce((a, m) => a + (m.product_id === milkId ? m.q * unitNew : (m.lot_id ? m.q * (db.prepare('SELECT unit_cost FROM lots WHERE id = ?').get(m.lot_id)?.unit_cost ?? 0) : m.q * (db.prepare(
          `SELECT unit_cost FROM lots WHERE product_id = ? ORDER BY produced_at DESC, id DESC LIMIT 1`).get(m.product_id)?.unit_cost ?? m.c / m.q))), 0);
      const vals = tasks.map((t) => ({ t, v: value(t) })).filter((x) => x.v > 0.005);
      const V = vals.reduce((a, x) => a + x.v, 0);
      if (!(V > 0)) pnl(db, ctx, 'production_loss', spread, `TS-${s.number}: sut yo'qotishi (topshiriqsiz)`);
      else {
        let left = spread;
        vals.forEach((x, i) => {
          const share = i === vals.length - 1 ? r2(left) : r2((spread * x.v) / V);
          left -= share;
          revalueRest(db, ctx, x.t.doc_id, share, `TQ-${x.t.number}`);
        });
      }
    }
    db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ? WHERE id = ?").run(actor, nowIso(), docId);
    const insUsed = db.prepare('INSERT OR REPLACE INTO prod_shift_milk (shift_id, prod_shift_id) VALUES (?, ?)');
    for (const id of sum.milk_shifts) insUsed.run(id, s.id);
    const insPrep = db.prepare('UPDATE prod_tasks SET milk_shift_id = ? WHERE id = ?');
    for (const id of sum.prep_tasks) insPrep.run(s.id, id);
    // The shift's lots — and everything made from them — are final now (unless they
    // still wait for a shortage to be settled).
    db.prepare(`WITH RECURSIVE d(id) AS (SELECT id FROM lots WHERE shift_id = ? UNION SELECT ls.lot_id FROM lot_sources ls JOIN d ON ls.source_lot_id = d.id)
      UPDATE lots SET provisional = 0 WHERE id IN (SELECT id FROM d) AND id NOT IN (SELECT lot_id FROM neg_links WHERE open_qty > ${EPS} AND lot_id IS NOT NULL)`).run(s.id);
    db.prepare("UPDATE prod_shifts SET status = 'closed', closed_at = ?, close_data = ?, close_doc_id = ? WHERE id = ?")
      .run(nowIso(), JSON.stringify({ ...data, spread_cost: spread, unit_cost: r2(unitNew) }), docId, s.id);
    if (approve) closeAlerts(db, 'shiftId', s.id, actor);
    return { shift: shiftDetail(db, s.id) };
  })();
}

export function approveShift(db, shiftId, actor, note) {
  const s = getShift(db, shiftId);
  if (!s || s.status !== 'approval') throw new StockError('Tasdiq kutayotgan smena emas');
  db.prepare('UPDATE prod_shifts SET approval_note = ?, approved_by = ? WHERE id = ?').run(note ? String(note).slice(0, 300) : null, actor, s.id);
  return closeShift(db, s.id, null, { actor, approve: true });
}

export function rejectShiftApproval(db, shiftId, actor, note) {
  const s = getShift(db, shiftId);
  if (!s || s.status !== 'approval') throw new StockError('Tasdiq kutayotgan smena emas');
  if (!note) throw new StockError('Sababini yozing');
  db.prepare("UPDATE prod_shifts SET status = 'open', approval_note = ?, approved_by = ? WHERE id = ?").run(String(note).slice(0, 300), actor, s.id);
  closeAlerts(db, 'shiftId', s.id, actor);
  return shiftDetail(db, s.id);
}

// Everything waiting for a manager.
export function approvals(db) {
  return {
    tasks: db.prepare("SELECT * FROM prod_tasks WHERE status = 'approval' ORDER BY id").all().map((t) => taskRow(db, t)),
    shifts: db.prepare("SELECT id FROM prod_shifts WHERE status = 'approval' ORDER BY id").all().map((s) => shiftDetail(db, s.id)),
  };
}

// ---------------------------------------------------------------- Tuzatish (a finished stage task, corrected)
// A finished pouring / packing task or a stage move (qopqoq, issiqxona, sovuqxona, tayyor...)
// whose count was wrong: 20 → 19 takes the unit out where the units sit now (this stage or
// one after it on the product's map), its container and label go back to their warehouse
// (pouring / packing), the piece wage of that unit is taken back and the content's cost goes
// to "Ishlab chiqarish tuzatishi". 19 → 20 the other way: a unit made (container, label and
// the wage used; the content counted from the same quyma — a gain on that line), put first
// where the map is below zero. A stage move moves the difference back / on instead.
export const FIX_KINDS = new Set(['pour', 'pack']);
function fixPlaces(db, productId, startWh) {
  const map = productMap(db, productId).filter((s) => !['returns', 'reprocess_ok', 'reprocess_bad'].includes(s.code)).map((s) => s.id);
  const i = map.indexOf(startWh);
  const places = i >= 0 ? map.slice(i) : [startWh];
  const home = placeOf(db, productId);
  if (home && !places.includes(home)) places.push(home);
  return places;
}
export function correctTask(db, taskId, { qty, note }, { actor, userId }) {
  return db.transaction(() => {
    const t = getTask(db, taskId);
    if (!t || t.status !== 'done') throw new StockError('Faqat yakunlangan topshiriqni tuzatish mumkin');
    if (String(t.uuid).startsWith('batch-')) throw new StockError("Bu ish partiya kartasidan yozilgan — uni omborchi partiyaning o'zida tuzatadi");
    const res = J(t.result) ?? {};
    const r = t.kind === 'keep' ? null : recipeDetail(db, t.recipe_id);
    if (t.kind !== 'keep' && !FIX_KINDS.has(r?.kind)) throw new StockError('Bu topshiriqni tuzatib bo\'lmaydi (faqat quyish, qadoqlash va bosqich amallari)');
    const pid = t.kind === 'keep' ? res.productId : res.outputs?.[0]?.productId;
    const old = r3(t.kind === 'keep' ? res.qty : res.outputs?.[0]?.qty);
    const q = r3(qty);
    if (!(q >= 0) || qty === '' || qty == null) throw new StockError('Yangi miqdorni kiriting');
    if (Math.abs(q - old) <= EPS) throw new StockError('Miqdor o\'zgarmadi');
    const d = r3(old - q); // > 0: fewer than written; < 0: more
    const n = Math.abs(d);
    const p = product(db, pid);
    const outWh = t.kind === 'keep' ? t.stage_id
      : JSON.parse(db.prepare("SELECT meta FROM doc_lines WHERE doc_id = ? AND product_id = ? AND json_extract(meta, '$.role') = 'out' LIMIT 1").get(t.doc_id, pid)?.meta ?? '{}').to ?? t.stage_id;
    const places = fixPlaces(db, pid, outWh);
    const at = d > 0 ? places.find((w) => productBalance(db, { warehouseId: w }, pid) >= n - EPS) ?? null
      : places.find((w) => productBalance(db, { warehouseId: w }, pid) < -EPS) ?? outWh;
    const docId = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, to_wh, source, note, created_by, created_by_id)
      VALUES (?, 'prod_fix', ?, 'draft', ?, ?, ?, 'production', ?, ?, ?)`).run(randomUUID(), nextNumber(db, 'prod_fix'), nowIso(), at ?? outWh, t.kind === 'keep' && d > 0 ? res.from : (at ?? outWh),
      `TQ-${t.number}: ${p.name} ${old} → ${q}${note ? ` — ${String(note).slice(0, 200)}` : ''}`, actor, userId).lastInsertRowid);
    const ctx = { doc: getDoc(db, docId), at: nowIso(), touched: new Set() };
    const ins = db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, meta, sort) VALUES (?, ?, ?, ?, ?)');
    const src = db.prepare('SELECT * FROM lots WHERE doc_id = ? AND product_id = ? ORDER BY id LIMIT 1').get(t.doc_id, pid);
    const workers = res.workers?.length ? res.workers : [t.user_id];
    const wageNote = `TQ-${t.number} tuzatish · ${p.name}: ${old} → ${q}`;
    // the piece wage of n units: back from the workers (d > 0) or paid (d < 0)
    const rate = t.kind === 'keep'
      ? db.prepare('SELECT w.amount FROM product_stages ps JOIN wage_types w ON w.id = ps.wage_type_id WHERE ps.product_id = ? AND ps.stage_id = ?').get(pid, t.stage_id)?.amount ?? 0
      : r.rate_total ?? 0;
    const wage = rate > 0 ? r2(rate * n) : 0;
    if (wage > 0) {
      if (d > 0) { let left = wage; workers.forEach((w, i) => { const s = i === workers.length - 1 ? r2(left) : r2(wage / workers.length); left -= s; chargeStaff(db, ctx, w, s, 'piece', wageNote); }); }
      else payWorkers(db, ctx, workers, wage, wageNote);
    }
    if (t.kind === 'keep') {
      // a stage move: the difference goes back to where it came from / is brought on
      const from = d > 0 ? { warehouseId: at ?? t.stage_id } : { warehouseId: res.from };
      const to = d > 0 ? { warehouseId: res.from } : { warehouseId: at };
      const lin = Number(ins.run(docId, pid, n, JSON.stringify({ role: 'in', from: from.warehouseId }), 0).lastInsertRowid);
      const lout = Number(ins.run(docId, pid, n, JSON.stringify({ role: 'out', to: to.warehouseId }), 100).lastInsertRowid);
      const taken = takeOut(db, ctx, { productId: pid, h: from, qty: n, lineId: lin, kind: 'consume', allowNeg: true });
      let wl = wage;
      taken.forEach((x, i) => {
        const w = wage > 0 ? (i === taken.length - 1 ? r2(wl) : r2((wage * x.qty) / n)) : 0;
        wl -= w;
        const lot = x.lotId ? db.prepare('SELECT * FROM lots WHERE id = ?').get(x.lotId) : src;
        const cost = r2(Math.max(0, d > 0 ? x.cost - w : x.cost + w));
        const id = addIn(db, ctx, { productId: pid, h: to, qty: x.qty, cost, lineId: lout, kind: 'produce',
          lot: { unitCost: cost / x.qty, seq: i + 1, producedAt: lot?.produced_at, expiresAt: lot?.expires_at, provisional: lot ? lot.provisional : 1 } });
        if (x.lotId) db.prepare('INSERT INTO lot_sources (lot_id, source_lot_id, qty, doc_id) VALUES (?, ?, ?, ?)').run(id, x.lotId, x.qty, docId);
      });
    } else {
      // pouring / packing: the content's cost a unit, and what a unit used of containers / labels
      const consumed = db.prepare("SELECT product_id, -SUM(qty) q, -SUM(cost) c FROM stock_moves WHERE doc_id = ? AND qty < 0 GROUP BY product_id").all(t.doc_id);
      const packs = consumed.filter((x) => PACK_KINDS.has(product(db, x.product_id)?.kind));
      const content = r2(consumed.filter((x) => !PACK_KINDS.has(product(db, x.product_id)?.kind)).reduce((a, x) => a + x.c, 0));
      // per unit of what the task first made (its own document), not of the count after earlier fixes
      const made = db.prepare("SELECT qty FROM doc_lines WHERE doc_id = ? AND product_id = ? AND json_extract(meta, '$.role') = 'out' LIMIT 1").get(t.doc_id, pid)?.qty ?? old;
      const contentPer = made > 0 ? content / made : 0;
      const fromOf = (pidx) => JSON.parse(db.prepare("SELECT meta FROM doc_lines WHERE doc_id = ? AND product_id = ? AND json_extract(meta, '$.role') = 'in' LIMIT 1").get(t.doc_id, pidx)?.meta ?? '{}').from;
      let packCost = 0;
      packs.forEach((x, i) => {
        const per = made > 0 ? x.q / made : 1;
        const pq = r3(per * n);
        const wh = commonStore(db) ? placeOf(db, x.product_id) : fromOf(x.product_id) ?? placeOf(db, x.product_id);
        if (!(pq > EPS) || !wh) return;
        const line = Number(ins.run(docId, x.product_id, pq, JSON.stringify({ role: d > 0 ? 'out' : 'in', [d > 0 ? 'to' : 'from']: wh }), 10 + i).lastInsertRowid);
        if (d > 0) {
          // back to its warehouse at what it cost (washed ones stay washed when all were washed)
          const c = r2((x.c / x.q) * pq);
          packCost += c;
          const lot = addIn(db, ctx, { productId: x.product_id, h: { warehouseId: wh }, qty: pq, cost: c, lineId: line, kind: 'produce', lot: { unitCost: c / pq, seq: 50 + i } });
          const washedAll = (res.lines ?? []).some((l) => Number(l.productId) === x.product_id && Number(l.washed) >= Number(l.qty) - EPS && Number(l.washed) > 0);
          if (washedAll) db.prepare("UPDATE lots SET status = 'washed' WHERE id = ?").run(lot);
        } else {
          for (const y of takeOut(db, ctx, { productId: x.product_id, h: { warehouseId: wh }, qty: pq, lineId: line, kind: 'consume' })) packCost += y.cost;
        }
      });
      packCost = r2(packCost);
      const contentCost = r2(contentPer * n);
      if (d > 0) {
        const line = Number(ins.run(docId, pid, n, JSON.stringify({ role: 'in', from: at ?? outWh }), 0).lastInsertRowid);
        let gone = 0;
        for (const y of takeOut(db, ctx, { productId: pid, h: { warehouseId: at ?? outWh }, qty: n, lineId: line, kind: 'consume', allowNeg: true })) gone += y.cost;
        // what the units cost, less the containers / labels back and the wage taken back
        pnl(db, ctx, 'prod_fix', r2(gone - packCost - wage), `TQ-${t.number}: ${p.name} ${old} → ${q}`);
      } else {
        const cost = r2(packCost + wage + contentCost);
        const line = Number(ins.run(docId, pid, n, JSON.stringify({ role: 'out', to: at }), 100).lastInsertRowid);
        addIn(db, ctx, { productId: pid, h: { warehouseId: at }, qty: n, cost, lineId: line, kind: 'produce',
          lot: { unitCost: cost / n, seq: 1, producedAt: src?.produced_at, expiresAt: src?.expires_at, provisional: src ? src.provisional : 1 } });
        // the content of the extra units was already in the others' cost: a gain on the same line
        pnl(db, ctx, 'prod_fix', -contentCost, `TQ-${t.number}: ${p.name} ${old} → ${q}`);
      }
    }
    db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ? WHERE id = ?").run(actor, nowIso(), docId);
    negativeAlerts(db, ctx);
    const fixes = [...(res.fixes ?? []), { docId, from: old, to: q, at: ctx.at, by: actor, note: note ?? null }];
    const next = t.kind === 'keep' ? { ...res, qty: q, outputs: [{ productId: pid, qty: q }], fixes }
      : { ...res, outputs: [{ ...res.outputs[0], qty: q }], outputQty: q, lines: (res.lines ?? []).map((l) => (PACK_KINDS.has(product(db, l.productId)?.kind) ? { ...l, qty: q, washed: l.washed ? Math.min(l.washed, q) : l.washed } : l)), fixes };
    db.prepare('UPDATE prod_tasks SET result = ? WHERE id = ?').run(JSON.stringify(next), t.id);
    return taskDetail(db, t.id);
  })();
}
