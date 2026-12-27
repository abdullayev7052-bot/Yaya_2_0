// Reja (production plan, stage 10 part 3): for each day, how many of each finished
// product should be made. Since stage 11.2 the plan of a day is the agents' orders
// of its delivery date (sales settings: orders_to_plan, plan_offset_days) plus what
// the admin adds by hand (zaxira, ordinary sales). A past day's plan cannot be changed.
//
// The technologist sees the plan as quyma: each finished product's Tex karta names
// its quyma recipe, and its pouring / packing recipe says how much quyma one unit
// takes (e.g. 100 × "Qatiq 5% 400 g" + 150 × "Qatiq bochka 800 g" → 160 kg "5% siyro").
// The pourer sees it per product, grouped by quyma.
import { StockError, r3 } from './stock.js';
import { stageByCode } from './stages.js';
import { salesSettings } from './sales.js';

const EPS = 0.0005;
const localDay = (iso = new Date().toISOString()) => new Date(Date.parse(iso) + 5 * 3600e3).toISOString().slice(0, 10);
export const today = () => localDay();
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');

const shiftDay = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
// The orders that make a production day's plan: active orders of its delivery date
// (production day + offset), finished products only. Empty when switched off.
function orderPart(db, day) {
  const s = salesSettings(db);
  if (!s.orders_to_plan) return { delivery: null, lines: [] };
  const delivery = shiftDay(day, s.plan_offset_days);
  const lines = db.prepare(`SELECT l.product_id, pr.name AS product, pr.unit, ROUND(SUM(l.qty), 3) AS qty, COUNT(DISTINCT o.id) AS orders
    FROM sales_orders o JOIN sales_order_lines l ON l.order_id = o.id JOIN products pr ON pr.id = l.product_id
    WHERE o.status <> 'cancelled' AND o.delivery_date = ? AND pr.kind = 'finished' GROUP BY l.product_id`).all(delivery);
  return { delivery, lines };
}
// A day's plan: lines with qty = orders + manual (hand-added).
export function planOf(db, day) {
  const p = db.prepare('SELECT * FROM plans WHERE day = ?').get(day);
  const manual = p ? db.prepare('SELECT pl.product_id, pr.name AS product, pr.unit, pl.qty FROM plan_lines pl JOIN products pr ON pr.id = pl.product_id WHERE pl.plan_id = ?').all(p.id) : [];
  const ord = orderPart(db, day);
  if (!p && !ord.lines.length) return null;
  const map = new Map();
  for (const l of ord.lines) map.set(l.product_id, { product_id: l.product_id, product: l.product, unit: l.unit, orders: l.qty, order_count: l.orders, manual: 0 });
  for (const l of manual) {
    const cur = map.get(l.product_id) ?? { product_id: l.product_id, product: l.product, unit: l.unit, orders: 0, order_count: 0, manual: 0 };
    cur.manual = r3(cur.manual + l.qty);
    map.set(l.product_id, cur);
  }
  const lines = [...map.values()].map((l) => ({ ...l, qty: r3(l.orders + l.manual) })).sort((a, b) => a.product.localeCompare(b.product));
  return { id: p?.id ?? null, day, suggest: p ? p.suggest : 1, created_by: p?.created_by ?? null, editable: day >= today(), delivery_day: ord.delivery, from_orders: ord.lines.length > 0, lines };
}
export function listPlans(db, { from, to } = {}) {
  const a = from ?? '0000'; const b = to ?? '9999';
  const days = new Set(db.prepare('SELECT day FROM plans WHERE day BETWEEN ? AND ?').all(a, b).map((r) => r.day));
  const s = salesSettings(db);
  if (s.orders_to_plan) {
    for (const r of db.prepare("SELECT DISTINCT delivery_date d FROM sales_orders WHERE status <> 'cancelled'").all()) {
      const d = shiftDay(r.d, -s.plan_offset_days);
      if (d >= a && d <= b) days.add(d);
    }
  }
  return [...days].sort().reverse().map((d) => planOf(db, d)).filter(Boolean);
}
export function savePlan(db, day, lines, actor, { suggest } = {}) {
  if (!isDay(day)) throw new StockError("Sana noto'g'ri");
  if (day < today()) throw new StockError("O'tgan kunning rejasini o'zgartirib bo'lmaydi");
  const clean = new Map();
  for (const l of Array.isArray(lines) ? lines : []) {
    const p = db.prepare("SELECT id, name, kind FROM products WHERE id = ? AND kind <> 'milk'").get(Number(l.productId));
    if (!p) throw new StockError('Mahsulot topilmadi');
    if (p.kind !== 'finished') throw new StockError(`"${p.name}" — reja faqat tayyor mahsulot uchun`);
    const q = r3(l.qty);
    if (!(q > 0)) continue;
    clean.set(p.id, r3((clean.get(p.id) ?? 0) + q));
  }
  if (!clean.size && !orderPart(db, day).lines.length) throw new StockError('Kamida bitta mahsulot va miqdor kiriting');
  db.transaction(() => {
    let p = db.prepare('SELECT id FROM plans WHERE day = ?').get(day);
    if (!p) p = { id: Number(db.prepare('INSERT INTO plans (day, created_by) VALUES (?, ?)').run(day, actor).lastInsertRowid) };
    else db.prepare("UPDATE plans SET updated_at = datetime('now'), created_by = ? WHERE id = ?").run(actor, p.id);
    db.prepare('DELETE FROM plan_lines WHERE plan_id = ?').run(p.id);
    for (const [pid, q] of clean) db.prepare('INSERT INTO plan_lines (plan_id, product_id, qty) VALUES (?, ?, ?)').run(p.id, pid, q);
    if (suggest !== undefined) db.prepare('UPDATE plans SET suggest = ? WHERE id = ?').run(Number(!!suggest), p.id);
  })();
  return planOf(db, day);
}
// Deletes the hand-added part (orders stay: cancel them in Savdo → Buyurtmalar).
export function deletePlan(db, day) {
  if (day < today()) throw new StockError("O'tgan kunning rejasini o'chirib bo'lmaydi");
  const p = db.prepare('SELECT id FROM plans WHERE day = ?').get(day);
  if (!p) throw new StockError("Qo'lda kiritilgan reja yo'q (buyurtmalar Savdo → Buyurtmalar bo'limida)");
  db.transaction(() => { db.prepare('DELETE FROM plan_lines WHERE plan_id = ?').run(p.id); db.prepare('DELETE FROM plans WHERE id = ?').run(p.id); })();
}

// For a finished product: its quyma recipe (Tex karta, production) and how much quyma
// one unit takes (its pouring / packing recipe's quyma line; else its netto weight).
function quymaOf(db, productId) {
  const produce = stageByCode(db, 'produce');
  const row = produce && db.prepare(`SELECT r.id, r.name, p.id AS product_id, p.name AS quyma, p.unit FROM product_stages ps JOIN recipes r ON r.id = ps.recipe_id
    JOIN products p ON p.id = COALESCE(ps.fill_id, r.product_id) WHERE ps.product_id = ? AND ps.stage_id = ?`).get(productId, produce.id);
  if (!row) return null;
  const per = db.prepare(`SELECT l.qty FROM product_stages ps JOIN recipes r ON r.id = ps.recipe_id JOIN recipe_lines l ON l.recipe_id = r.id
    WHERE ps.product_id = ? AND r.kind IN ('pour','pack') AND l.product_id = ? LIMIT 1`).get(productId, row.product_id)?.qty
    ?? (db.prepare('SELECT netto_g FROM products WHERE id = ?').get(productId)?.netto_g ?? 0) / 1000;
  return { recipe_id: row.id, recipe: row.name, quyma_id: row.product_id, quyma: row.quyma, unit: row.unit, per_unit: per };
}

// What was made of a finished product on a day: the output of its pouring / packing
// (the first stage that makes it), from tasks done that day.
function madeOn(db, day, productId) {
  // Partiya cards count on the day they were poured, accepted or not
  const cards = db.prepare(`SELECT COALESCE(SUM(s.qty), 0) AS q FROM prod_batches b JOIN prod_batch_steps s ON s.batch_id = b.id AND s.sort = 0
    WHERE b.status <> 'cancelled' AND b.product_id = ? AND date(b.created_at, '+5 hours') = ?`).get(productId, day).q;
  return r3(cards + db.prepare(`SELECT COALESCE(SUM(dl.qty), 0) AS q FROM prod_tasks t JOIN doc_lines dl ON dl.doc_id = t.doc_id
    WHERE t.status = 'done' AND t.kind IN ('pour','pack') AND t.uuid NOT LIKE 'batch-%' AND date(t.done_at, '+5 hours') = ? AND dl.product_id = ? AND json_extract(dl.meta, '$.role') = 'out'`).get(day, productId).q);
}

// The day's plan for the technologist (quyma) and for the pourer (products by quyma).
export function planView(db, day = today()) {
  const plan = planOf(db, day);
  if (!plan) return { day, tech: [], pour: [], suggest: true };
  const groups = new Map();
  const pour = [];
  for (const l of plan.lines) {
    const q = quymaOf(db, l.product_id);
    const made = madeOn(db, day, l.product_id);
    pour.push({ product_id: l.product_id, product: l.product, unit: l.unit, plan: l.qty, made, quyma_id: q?.quyma_id ?? null, quyma: q?.quyma ?? null });
    if (!q) continue;
    const key = `${q.recipe_id}:${q.quyma_id}`; // an Ajratish recipe makes several
    const g = groups.get(key) ?? { recipe_id: q.recipe_id, recipe: q.recipe, quyma_id: q.quyma_id, quyma: q.quyma, unit: q.unit, qty: 0, products: [] };
    g.qty = r3(g.qty + l.qty * q.per_unit);
    g.products.push({ product_id: l.product_id, product: l.product, plan: l.qty });
    groups.set(key, g);
  }
  // quyma made today by the production stage
  const tech = [...groups.values()].map((g) => ({ ...g, made: r3(db.prepare(`SELECT COALESCE(SUM(dl.qty), 0) AS q FROM prod_tasks t JOIN doc_lines dl ON dl.doc_id = t.doc_id
    WHERE t.status = 'done' AND t.recipe_id = ? AND date(t.done_at, '+5 hours') = ? AND dl.product_id = ? AND json_extract(dl.meta, '$.role') = 'out'`).get(g.recipe_id, day, g.quyma_id).q),
    // a batch of this quyma started and not finished yet
    started: !!db.prepare("SELECT 1 FROM prod_tasks WHERE recipe_id = ? AND status IN ('open','approval')").get(g.recipe_id) }));
  return { day, tech, pour, suggest: !!plan.suggest };
}

// The plan report: for each day, each product: planned, made, the difference and %.
export function planReport(db, { from, to }) {
  return listPlans(db, { from, to }).map((p) => {
    const rows = p.lines.map((l) => {
      const made = madeOn(db, p.day, l.product_id);
      return { product_id: l.product_id, product: l.product, unit: l.unit, plan: l.qty, made, diff: r3(made - l.qty), pct: l.qty > EPS ? Math.round((made / l.qty) * 1000) / 10 : null };
    });
    const plan = r3(rows.reduce((a, r) => a + r.plan, 0));
    const made = r3(rows.reduce((a, r) => a + Math.min(r.made, r.plan), 0));
    return { day: p.day, rows, plan, made: r3(rows.reduce((a, r) => a + r.made, 0)), pct: plan > EPS ? Math.round((made / plan) * 1000) / 10 : null,
      done: rows.every((r) => r.made >= r.plan - EPS), under: rows.filter((r) => r.diff < -EPS).length, over: rows.filter((r) => r.diff > EPS).length };
  });
}
