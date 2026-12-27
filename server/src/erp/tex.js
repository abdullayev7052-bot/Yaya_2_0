// Tex karta → pouring / packing. There are no hand-made pouring or packing recipes:
// a finished product's Tex karta names its container, label and the piece wage
// (a wage type from "Qo'shimcha xarajatlar") for its Quyish / Qadoqlash stage, and
// its quyma comes from the production stage's recipe. From that a hidden recipe
// (recipes.auto = 1) is kept up to date, one per product and stage: per 1 unit —
// the quyma by the product's netto weight, 1 container, 1 label; the wage follows
// its type. Tasks, plans and wages use it like any recipe.
import { StockError } from './stock.js';

export const TEX_STAGES = new Set(['pour', 'pack']);
const fail = (msg) => { throw new StockError(msg); };

const stageOf = (db, id) => db.prepare('SELECT * FROM warehouses WHERE id = ? AND is_stage = 1').get(id);

// Remove (or, when tasks used it, switch off) a hidden recipe that is no longer on any map.
function dropAuto(db, rid) {
  if (db.prepare('SELECT 1 FROM product_stages WHERE recipe_id = ?').get(rid)) return;
  if (db.prepare('SELECT 1 FROM prod_tasks WHERE recipe_id = ? LIMIT 1').get(rid)) db.prepare('UPDATE recipes SET active = 0 WHERE id = ?').run(rid);
  else db.prepare('DELETE FROM recipes WHERE id = ?').run(rid);
}

// Rebuild the hidden recipes of one product from its Tex karta. strict: refuse what
// is missing (saving the Tex karta); otherwise skip that stage (migration, product edits).
export function syncTexRecipes(db, productId, { strict = true } = {}) {
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  if (!p) return;
  // its quyma: the recipe on Tayyorlash, else on Ishlab chiqarish (of an Ajratish recipe: the product chosen there)
  const quymaId = db.prepare(`SELECT COALESCE(ps.fill_id, r.product_id) AS product_id FROM product_stages ps JOIN recipes r ON r.id = ps.recipe_id JOIN warehouses w ON w.id = ps.stage_id
    WHERE ps.product_id = ? AND w.is_stage = 1 AND w.stage_code IN ('produce', 'prep') ORDER BY w.stage_code = 'prep' DESC LIMIT 1`).get(p.id)?.product_id ?? null;
  const rows = db.prepare(`SELECT ps.stage_id, ps.recipe_id, ps.wage_type_id, ps.fill_id, w.stage_code, w.name AS stage FROM product_stages ps JOIN warehouses w ON w.id = ps.stage_id
    WHERE ps.product_id = ? AND w.stage_code IN ('pour', 'pack')`).all(p.id);
  for (const row of rows) {
    const fill = row.fill_id ?? quymaId;
    const why = !fill ? `"${row.stage}" uchun nima quyilishini tanlang (yoki Ishlab chiqarish / Tayyorlash bosqichida quyma tarkibini)`
      : !p.netto_g ? `"${p.name}": netto og'irligi yozilmagan (${row.stage} uchun kerak)`
        : !p.pack_id ? `"${row.stage}" uchun idishini tanlang` : null;
    if (why) {
      if (strict) fail(why);
      continue;
    }
    const kind = row.stage_code === 'pack' ? 'pack' : 'pour';
    let rid = row.recipe_id && db.prepare('SELECT id FROM recipes WHERE id = ? AND auto = 1').get(row.recipe_id)?.id;
    const name = `${p.name} — ${row.stage}`;
    if (rid) db.prepare('UPDATE recipes SET name = ?, kind = ?, product_id = ?, stage_id = ?, active = 1 WHERE id = ?').run(name, kind, p.id, row.stage_id, rid);
    else rid = Number(db.prepare('INSERT INTO recipes (name, kind, product_id, stage_id, auto, active) VALUES (?, ?, ?, ?, 1, 1)').run(name, kind, p.id, row.stage_id).lastInsertRowid);
    db.prepare('DELETE FROM recipe_lines WHERE recipe_id = ?').run(rid);
    db.prepare('DELETE FROM recipe_rates WHERE recipe_id = ?').run(rid);
    const ins = db.prepare('INSERT INTO recipe_lines (recipe_id, product_id, qty, sort) VALUES (?, ?, ?, ?)');
    ins.run(rid, fill, Math.round(p.netto_g) / 1000, 0);
    ins.run(rid, p.pack_id, 1, 1);
    if (p.label_id) ins.run(rid, p.label_id, 1, 2);
    const wt = row.wage_type_id ? db.prepare('SELECT * FROM wage_types WHERE id = ?').get(row.wage_type_id) : null;
    if (wt) db.prepare('INSERT INTO recipe_rates (recipe_id, name, amount, sort, wage_type_id) VALUES (?, ?, ?, 0, ?)').run(rid, wt.name, wt.amount, wt.id);
    db.prepare('UPDATE product_stages SET recipe_id = ? WHERE product_id = ? AND stage_id = ?').run(rid, p.id, row.stage_id);
  }
  for (const r of db.prepare('SELECT id FROM recipes WHERE auto = 1 AND product_id = ?').all(p.id)) dropAuto(db, r.id);
}

// After a product edit (netto weight...): its hidden recipes follow, quietly.
export function resyncProduct(db, productId) {
  try { syncTexRecipes(db, productId, { strict: false }); } catch { /* the Tex karta will say what is missing */ }
}

// Once: the piece rate kept on a keep stage (Qopqoq yopish 90 so'm...) becomes a wage
// type ("Qo'shimcha xarajatlar"), set on every Tex karta that has that stage.
export function migrateStageRates(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get()) return;
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'stage_rates_v2'").get()) return;
  db.transaction(() => {
    for (const st of db.prepare("SELECT id, name, piece_rate FROM warehouses WHERE is_stage = 1 AND stage_type = 'keep' AND piece_rate > 0").all()) {
      let wt = db.prepare('SELECT id FROM wage_types WHERE lower(name) = lower(?)').get(st.name)?.id;
      if (!wt) wt = Number(db.prepare('INSERT INTO wage_types (name, amount) VALUES (?, ?)').run(st.name, st.piece_rate).lastInsertRowid);
      db.prepare('UPDATE product_stages SET wage_type_id = ? WHERE stage_id = ? AND wage_type_id IS NULL').run(wt, st.id);
      db.prepare('UPDATE warehouses SET piece_rate = NULL WHERE id = ?').run(st.id);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('stage_rates_v2', '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  })();
}

// Once: pouring / packing recipes made by hand become Tex karta entries; reprocessing
// ("Yaroqsiz qayta ishlash") and the "Qaytgan / Qayta ishlangan" product kinds go.
export function migrateTexV2(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get()) return;
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'tex_v2'").get()) return;
  db.transaction(() => {
    // 1. the container, label and wage of each old pouring / packing recipe move to the Tex karta
    const old = db.prepare(`SELECT ps.product_id, ps.stage_id, ps.recipe_id FROM product_stages ps JOIN recipes r ON r.id = ps.recipe_id
      JOIN warehouses w ON w.id = ps.stage_id WHERE w.stage_code IN ('pour', 'pack') AND COALESCE(r.auto, 0) = 0`).all();
    for (const o of old) {
      const kindOf = (k) => db.prepare('SELECT l.product_id FROM recipe_lines l JOIN products p ON p.id = l.product_id WHERE l.recipe_id = ? AND p.kind = ? ORDER BY l.sort, l.id LIMIT 1').get(o.recipe_id, k)?.product_id ?? null;
      db.prepare('UPDATE products SET pack_id = COALESCE(pack_id, ?), label_id = COALESCE(label_id, ?) WHERE id = ?').run(kindOf('pack'), kindOf('label'), o.product_id);
      const wt = db.prepare('SELECT wage_type_id FROM recipe_rates WHERE recipe_id = ? AND wage_type_id IS NOT NULL ORDER BY sort, id LIMIT 1').get(o.recipe_id)?.wage_type_id ?? null;
      db.prepare('UPDATE product_stages SET wage_type_id = ? WHERE product_id = ? AND stage_id = ?').run(wt, o.product_id, o.stage_id);
    }
    // 2. the "Yaroqsiz qayta ishlash" stage goes (switched off when it was ever used)
    const bad = db.prepare("SELECT id FROM warehouses WHERE stage_code = 'reprocess_bad'").get()?.id;
    if (bad) {
      db.prepare('DELETE FROM product_stages WHERE stage_id = ?').run(bad);
      const used = db.prepare('SELECT 1 FROM stock_moves WHERE warehouse_id = ? LIMIT 1').get(bad) || db.prepare('SELECT 1 FROM prod_tasks WHERE stage_id = ? LIMIT 1').get(bad)
        || db.prepare('SELECT 1 FROM docs WHERE from_wh = ? OR to_wh = ? LIMIT 1').get(bad, bad);
      if (used) db.prepare("UPDATE warehouses SET active = 0, stage_code = 'reprocess_bad_old' WHERE id = ?").run(bad);
      else {
        db.prepare('DELETE FROM warehouse_keepers WHERE warehouse_id = ?').run(bad);
        db.prepare('UPDATE recipes SET stage_id = NULL WHERE stage_id = ?').run(bad);
        db.prepare('DELETE FROM warehouses WHERE id = ?').run(bad);
      }
    }
    // 3. hand-made pouring / packing / capping / reprocessing recipes are deleted; their
    // unfinished tasks are cancelled (nothing was posted yet), finished ones keep their documents
    const ids = db.prepare("SELECT id FROM recipes WHERE kind IN ('pour', 'pack', 'cap', 'reprocess') AND COALESCE(auto, 0) = 0").all().map((r) => r.id);
    for (const id of ids) {
      db.prepare("UPDATE prod_tasks SET status = 'cancelled', cancel_reason = 'Tarkib olib tashlandi (Tex kartaga o''tdi)' WHERE recipe_id = ? AND status IN ('open', 'approval')").run(id);
      db.prepare('UPDATE prod_tasks SET recipe_id = NULL WHERE recipe_id = ?').run(id);
      db.prepare('UPDATE product_stages SET recipe_id = NULL WHERE recipe_id = ?').run(id);
      db.prepare('DELETE FROM recipes WHERE id = ?').run(id);
    }
    // 4. the hidden recipes from the Tex kartas
    for (const r of db.prepare(`SELECT DISTINCT ps.product_id FROM product_stages ps JOIN warehouses w ON w.id = ps.stage_id WHERE w.stage_code IN ('pour', 'pack')`).all()) {
      syncTexRecipes(db, r.product_id, { strict: false });
    }
    // 5. product kinds "Qaytgan mahsulot" / "Qayta ishlangan" go: such products become "Boshqa"
    db.prepare("UPDATE products SET kind = 'other' WHERE kind IN ('returned', 'recycled')").run();
    for (const t of db.prepare('SELECT id, product_kinds FROM warehouse_types').all()) {
      let kinds = [];
      try { kinds = JSON.parse(t.product_kinds ?? '[]'); } catch { /* bad row */ }
      const left = kinds.filter((k) => k !== 'returned' && k !== 'recycled');
      if (left.length !== kinds.length) db.prepare('UPDATE warehouse_types SET product_kinds = ? WHERE id = ?').run(JSON.stringify(left), t.id);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('tex_v2', '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  })();
}

export { stageOf };
