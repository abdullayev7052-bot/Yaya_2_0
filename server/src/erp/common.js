// One common stock, no warehouses (user decision 2026-12-16). Switched on once from the panel:
// - every ordinary warehouse is merged into one hidden row ("Umumiy qoldiq"), finished goods, what
//   is "Muddati o'tgan", milk and quyma keep their own hidden rows (see homeOf in stock.js);
// - the moves themselves are re-addressed, so quantities, lots, costs, history and Foyda-zarar
//   stay exactly the same; a minus and a plus of one product that meet there are settled;
// - the old warehouses are hidden, nobody is "mas'ul" for them: permissions decide.
import { randomUUID } from 'node:crypto';
import { setSetting } from '../settings.js';
import { batchesOn } from './batches.js';
import { permsOf } from '../permissions.js';
import { STORE_PLACE, StockError, commonPlaces, commonStore, docLabel, getDoc, homeOf, lotBalances, milkWarehouse, nextNumber, settleNegative } from './stock.js';

const EPS = 0.0005;
const nowIso = () => new Date().toISOString();
const ordinary = (db) => db.prepare(`SELECT w.* FROM warehouses w WHERE ${STORE_PLACE} ORDER BY w.sort, w.id`).all();

export function commonState(db) {
  if (commonStore(db)) return { on: true };
  const whs = ordinary(db);
  const ids = [...whs.map((w) => w.id), ...db.prepare("SELECT id FROM warehouses WHERE is_stage = 1 AND stage_code = 'finished'").all().map((w) => w.id)];
  const q = ids.map(() => '?').join(',') || '0';
  // who sees a stock balance now and has no general right to it
  const viewers = db.prepare(`SELECT DISTINCT u.id, COALESCE(u.name, u.login) AS name FROM warehouse_keepers k JOIN users u ON u.id = k.user_id
    WHERE k.warehouse_id IN (${q}) AND u.active = 1 AND (COALESCE(k.kind, 'full') = 'full' OR k.actions LIKE '%"balance"%') ORDER BY name`).all(...ids)
    .filter((u) => { const p = permsOf(db, u.id); return !p.has('stock.view_all') && !p.has('stock.manage') && !p.has('stock.view'); });
  return {
    on: false, batches: batchesOn(db), warehouses: whs.map((w) => w.name), viewers,
    waiting: db.prepare(`SELECT * FROM docs WHERE (type = 'inventory' AND status = 'draft') OR (type = 'transfer' AND status = 'sent' AND from_wh IN (${q}) AND to_wh IN (${q}))`).all(...ids, ...ids)
      .map((d) => ({ id: d.id, label: docLabel(d) })),
  };
}

export function enableCommon(db, { viewers = [], actor = 'system' } = {}) {
  const st = commonState(db);
  if (st.on) return st;
  if (!st.batches) throw new StockError('Avval Partiyalar tartibini yoqing (Ishlab chiqarish → Partiyalar)');
  if (st.waiting.length) throw new StockError(`Avval yakunlang yoki bekor qiling: ${st.waiting.map((d) => d.label).join(', ')}`);
  return db.transaction(() => {
    const milk = milkWarehouse(db);
    const olds = ordinary(db).filter((w) => w.id !== milk);
    const store = Number(db.prepare("INSERT INTO warehouses (name, kind, allow_negative, warn_negative, sort) VALUES ('Umumiy qoldiq', 'general', ?, 1, -1)")
      .run(olds.some((w) => w.allow_negative) ? 1 : 0).lastInsertRowid);
    setSetting(db, 'erp_common_store', store);
    setSetting(db, 'erp_washed_wh', store);
    setSetting(db, 'erp_recycled_wh', store);
    const places = commonPlaces(db);
    const ret = homeOfCode(db, 'returns'); const fin = homeOfCode(db, 'finished');
    const from = [...olds.map((w) => w.id), ...places.filter((w) => w !== store)];
    const move = db.prepare('UPDATE stock_moves SET warehouse_id = ? WHERE warehouse_id = ? AND product_id = ?');
    const moveLots = db.prepare("UPDATE stock_moves SET warehouse_id = ? WHERE warehouse_id = ? AND product_id = ? AND lot_id IN (SELECT id FROM lots WHERE status = 'expired')");
    const links = db.prepare('UPDATE neg_links SET warehouse_id = ? WHERE warehouse_id = ? AND product_id = ?');
    const kind = db.prepare('SELECT kind FROM products WHERE id = ?');
    for (const wh of from) {
      for (const { product_id: pid } of db.prepare('SELECT DISTINCT product_id FROM stock_moves WHERE warehouse_id = ?').all(wh)) {
        const k = kind.get(pid)?.kind;
        if (k === 'finished') {
          if (wh === ret || wh === fin) continue;
          moveLots.run(ret, wh, pid);
        }
        if (k === 'main_raw' && wh === fin) continue; // milk the shift sent to sale stays for the till
        const home = homeOf(db, pid);
        if (!home || home === wh) continue;
        move.run(home, wh, pid); links.run(home, wh, pid);
      }
    }
    settleMet(db, places, actor);
    const out = db.prepare("UPDATE warehouses SET active = 0, deleted = 1 WHERE id = ?");
    for (const w of olds) { out.run(w.id); db.prepare('DELETE FROM warehouse_keepers WHERE warehouse_id = ?').run(w.id); }
    db.prepare('DELETE FROM warehouse_keepers WHERE warehouse_id = ?').run(milk);
    const name = db.prepare('UPDATE warehouses SET name = ? WHERE id = ?');
    name.run('Sut', milk); if (fin) name.run('Tayyor mahsulot', fin); if (ret) name.run("Muddati o'tganlar", ret);
    const may = new Set((Array.isArray(viewers) ? viewers : []).map(Number));
    for (const u of st.viewers.filter((x) => may.has(x.id))) {
      db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify([...permsOf(db, u.id), 'stock.view']), u.id);
    }
    return { on: true, merged: olds.map((w) => w.name) };
  })();
}
const homeOfCode = (db, code) => db.prepare('SELECT id FROM warehouses WHERE stage_code = ? AND is_stage = 1 AND active = 1').get(code)?.id ?? null;

// A product that stood below zero in one warehouse while another one had it: settled as a
// receipt would settle it.
function settleMet(db, places, actor) {
  let ctx = null;
  for (const wh of places) {
    for (const { product_id: pid } of db.prepare(`SELECT product_id FROM stock_moves WHERE warehouse_id = ? AND lot_id IS NULL GROUP BY product_id HAVING SUM(qty) < -${EPS}`).all(wh)) {
      const lots = lotBalances(db, { warehouseId: wh }, pid).filter((l) => l.lot_id && l.qty > EPS && l.status !== 'washed');
      if (!lots.length) continue;
      if (!ctx) {
        const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, to_wh, source, note, created_by, posted_by, posted_at)
          VALUES (?, 'neg_clear', ?, 'posted', ?, ?, 'system', 'Bir joydagi minus boshqa joydagi qoldiqdan yopildi', ?, ?, ?)`)
          .run(randomUUID(), nextNumber(db, 'neg_clear'), nowIso(), commonStore(db), actor, actor, nowIso()).lastInsertRowid);
        ctx = { doc: getDoc(db, id), at: nowIso(), touched: new Set() };
      }
      for (const l of lots) settleNegative(db, ctx, { warehouseId: wh }, pid, l.lot_id);
    }
  }
}

// Semi-finished goods the pourers and packers took from the stock used to be written off at their
// own stage, which went below zero (until 2026-12-21). Those moves are re-addressed to the common
// stock like the merge did: quantities, costs and Foyda-zarar stay the same.
export function gatherStageMinus(db, actor = 'system') {
  if (!commonStore(db)) return [];
  return db.transaction(() => {
    const places = commonPlaces(db);
    const rows = db.prepare(`SELECT m.warehouse_id wh, m.product_id pid, ROUND(SUM(m.qty), 3) qty FROM stock_moves m JOIN warehouses w ON w.id = m.warehouse_id JOIN products p ON p.id = m.product_id
      WHERE w.is_stage = 1 AND p.kind = 'semi' GROUP BY m.warehouse_id, m.product_id HAVING SUM(m.qty) < -${EPS}`).all().filter((r) => !places.includes(r.wh));
    for (const r of rows) {
      const home = homeOf(db, r.pid);
      for (const t of ['stock_moves', 'neg_links']) db.prepare(`UPDATE ${t} SET warehouse_id = ? WHERE warehouse_id = ? AND product_id = ?`).run(home, r.wh, r.pid);
    }
    if (rows.length) settleMet(db, places, actor);
    return rows;
  })();
}

// "Kirimi kiritilmagan": what stands below zero — used or sold before its receipt was entered.
export function missingReceipts(db) {
  return commonPlaces(db).flatMap((wh) => db.prepare(`SELECT m.product_id, p.name AS product, p.unit, p.kind, ROUND(SUM(m.qty), 3) AS qty, MAX(m.at) AS last_at
    FROM stock_moves m JOIN products p ON p.id = m.product_id WHERE m.warehouse_id = ? GROUP BY m.product_id HAVING SUM(m.qty) < -${EPS}`).all(wh))
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.product.localeCompare(b.product));
}
