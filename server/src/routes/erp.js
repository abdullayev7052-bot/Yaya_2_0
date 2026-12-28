// Warehouse API (Yaya 2.0): nomenclature, warehouses, stock, documents, alerts,
// Excel import. Used by the panel (admin) and by the workplace app (staff), each
// within their permissions. Costs and sums are removed from every answer for users
// without stock.costs, so ordinary staff never receive them.
import { KEEPER_ACTIONS, KEEPER_TEMPLATES, canKeep, fullKeepersOf, fullWarehouses, hideStock, isFullKeeper, keepersOf, partialWarehouses, setKeepers, balanceWarehouses, seesBalance, KEEPER_GROUPS } from '../erp/keepers.js';
import { audit } from '../db/index.js';
import { agentIds } from '../erp/sales.js';
import { makeGuard } from '../auth.js';
import { getSetting, setSetting } from '../settings.js';
import { lotCostReport } from '../erp/lotcost.js';
import { ImageError, setPhoto } from '../images.js';
import { cancelCostSet, costInfo, createCostSet, listCostSets } from '../erp/costset.js';
import { withBand } from '../erp/band.js';
import { commonState, enableCommon, missingReceipts } from '../erp/common.js';
import { saveSafety } from '../backup.js';
import { PRODUCT_KINDS, REASON_EFFECTS, REASON_SECTIONS, SHAPES, STAGE_TYPES, WAREHOUSE_KINDS } from '../erp/schema.js';
import {
  DOC_TYPES, StockError, addAlert, cancelDoc, createDoc, docDetail, commonPlaces, commonReport, commonStore, isCountPlace, isInventoryPlace, statusesAt, washedWarehouse, recycledWarehouse, LOT_STATUSES, inbox, inventoryPreview, listDocs, lotReport, receivedDocs, milkWarehouse, parseHolder, postDoc,
  rejectDoc, staffBalance, stockCard, stockReport, updateDraft, placeOf,
} from '../erp/stock.js';
import { erpImport, erpTemplate, importKinds, templateFile } from '../erp/importer.js';
import { overview } from '../erp/overview.js';
import { dashBalance, dashPnl, dashProduction, dashSales, dashStock } from '../erp/dashboard.js';
import { resyncProduct } from '../erp/tex.js';
import { OXLIQ_PLACE, oxliqShown, cancelOxliq, createOxliq, finishedQty, listOxliq, oxliqDetail, oxliqProducts } from '../erp/oxliq.js';
import { acceptLoad, rejectLoad } from '../erp/loads.js';
import { decideReturn } from '../erp/evening.js';
import { alertsFor, notifySettings } from '../erp/watch.js';
import { EXPIRE_PLACE, freshQty, isFinishedPlace, toExpired } from '../erp/expire.js';
import { stockCardFull } from '../erp/stockcard.js';

const COST_KEYS = new Set(['cost', 'unit_cost', 'total_cost', 'amount', 'balance', 'loss', 'surplus', 'spread', 'spread_cost', 'suggest_cost', 'last_cost', 'cost_base']);
export function stripCosts(v) {
  if (Array.isArray(v)) return v.map(stripCosts);
  if (v && typeof v === 'object' && !(v instanceof Buffer)) {
    const out = {};
    for (const [k, x] of Object.entries(v)) if (!COST_KEYS.has(k)) out[k] = stripCosts(x);
    return out;
  }
  return v;
}

const nameKey = (s) => String(s ?? '').trim().toLowerCase();
export default async function erpRoutes(app, { db }) {
  const need = makeGuard(app, db);
  const str = (v, max = 200) => (v == null ? null : String(v).trim().slice(0, max) || null);
  const bad = (reply, msg, details) => reply.code(400).send({ error: msg, details });
  const has = (req, p) => req.me.perms.has(p);
  const log = (req, action, details) => audit(db, req.actor, action, details);
  const optNum = (v) => (v == null || v === '' ? null : (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : NaN));
  const flag = (v, dflt) => (v == null ? dflt : Number(!!v));
  const stockErr = (reply, e) => {
    if (e instanceof StockError) { const [m, dt] = hideStock(db, reply.request?.me, e.message, e.details); return bad(reply, m, dt); }
    throw e;
  };

  app.addHook('preSerialization', async (req, reply, payload) => (req.me && !req.me.perms.has('stock.costs') ? stripCosts(payload) : payload));

  // Warehouses this user answers for in full (To'liq mas'ul) — the ones whose stock they see.
  const keeperOf = (userId) => balanceWarehouses(db, userId);
  // One common stock (no warehouses): permissions decide, nobody is "mas'ul"
  const isCommon = (h) => !!h?.warehouseId && commonPlaces(db).includes(h.warehouseId);
  const retId = () => db.prepare("SELECT id FROM warehouses WHERE stage_code = 'returns' AND active = 1").get()?.id;
  const seesCommon = (req) => has(req, 'stock.view_all') || has(req, 'stock.manage') || has(req, 'stock.view');
  // May the user do this action for this place? stock.manage anywhere; a full keeper
  // everything there; a partial keeper only the actions ticked for them.
  const canActFor = (req, h, action) => !!h && (has(req, 'stock.manage') || (isCommon(h) && ['writeoff', 'inventory'].includes(action)) || (h.userId === req.me.id)
    || (h.warehouseId && (isFullKeeper(db, req.me.id, h.warehouseId) || (action && canKeep(db, req.me.id, h.warehouseId, action)))));
  // Seeing a place's balance: stock.view_all, or a full keeper of it (never a partial one).
  const canSee = (req, h) => has(req, 'stock.view_all') || has(req, 'stock.manage') || (isCommon(h) && has(req, 'stock.view')) || (!!h && (h.userId === req.me.id || (h.warehouseId && seesBalance(db, req.me.id, h.warehouseId))));

  // An inventory shortage may be charged only to the place's full keepers (chosen each time).
  // several warehouses (a count with no warehouse): fine when every person charged is a full
  // keeper of one of them
  const chargedNotFullAny = (whIds, charges) => {
    const errs = whIds.map((w) => chargedNotFull(w, charges));
    return errs.length && errs.every(Boolean) ? errs[0] : null;
  };
  // an inventory count has one warehouse (an old count without one: nobody but stock.manage)
  const invWarehouses = (d) => (d?.to_wh ? [d.to_wh] : []);
  const invPlaces = (d) => invWarehouses(d).map((w) => ({ warehouseId: w }));
  const chargedNotFull = (whId, charges) => {
    if (!whId || !Array.isArray(charges) || !charges.length) return null;
    const full = new Set(fullKeepersOf(db, whId).map((k) => k.id));
    if (!full.size) return null;
    const bad2 = charges.find((c) => Number(c.amount) > 0 && !full.has(Number(c.userId)));
    return bad2 ? `Kamomad faqat shu omborning to'liq mas'uliga yoziladi: ${fullKeepersOf(db, whId).map((k) => k.name).join(', ')}` : null;
  };
  // Mas'ul shaxs: the actions a partial keeper may be given, per kind of place.
  app.get('/keeper-actions', need(), async () => ({ actions: KEEPER_ACTIONS, templates: KEEPER_TEMPLATES, groups: KEEPER_GROUPS }));
  app.get('/warehouses/:id/keepers', need(), async (req) => keepersOf(db, 'warehouse', Number(req.params.id)));

  // ---------------------------------------------------------------- reference data
  app.get('/meta', need(), async (req) => ({
    productKinds: Object.fromEntries(Object.entries(PRODUCT_KINDS).filter(([k]) => k !== 'milk')),
    warehouseKinds: WAREHOUSE_KINDS,
    shapes: SHAPES,
    docTypes: Object.fromEntries(Object.entries(DOC_TYPES).map(([k, v]) => [k, v.label])),
    units: db.prepare('SELECT * FROM units WHERE active = 1 ORDER BY id').all(),
    // count = an inventory / Xarid / Ko'chirish may use it (ordinary warehouses, Tayyor mahsulot and Vozvrat ombori)
    warehouses: db.prepare('SELECT id, name, kind, is_stage, stage_type, stage_code FROM warehouses WHERE active = 1 ORDER BY is_stage, sort, name').all()
      // one common stock: only "Umumiy qoldiq" and the stages (they are steps of the work, not places)
      // an agent's vehicle is no place of the company: its goods are the agent's own
      .filter((w) => w.kind !== 'vehicle' && (!commonStore(db) || w.is_stage || w.id === commonStore(db)))
      .map((w) => (commonStore(db) ? { ...w, count: w.id === commonStore(db), inv: w.id === commonStore(db) } : { ...w, count: isCountPlace(db, w.id), inv: isInventoryPlace(db, w.id) })),
    common: commonStore(db) ? { store: commonStore(db), expired: retId(), sees: seesCommon(req) } : null,
    lotStatuses: LOT_STATUSES,
    stageTypes: STAGE_TYPES,
    // is_staff: only people of the company are offered for "kim bilan", "kim hisobiga"
    // (agents are customers, not staff). worker 0: not offered for "Kim bilan qildingiz" — another login
    // of an agent (the same name, e.g. an agent who also collects milk)
    staff: ((ag) => db.prepare('SELECT id, COALESCE(name, login) AS name, COALESCE(is_staff, 1) AS is_staff FROM users WHERE active = 1 AND is_test = 0 ORDER BY name').all()
      .map((u, i, all) => (ag.has(u.id) ? { ...u, is_staff: 0 } : all.some((x) => ag.has(x.id) && nameKey(x.name) === nameKey(u.name)) ? { ...u, worker: 0 } : u)))(new Set(agentIds(db))),
    reasons: db.prepare("SELECT id, name, charge FROM stock_reasons WHERE active = 1 AND section = 'warehouse' ORDER BY sort, id").all(),
    techReasons: db.prepare("SELECT id, name, COALESCE(effect, 'company') AS effect, limit_qty, limit_base FROM stock_reasons WHERE active = 1 AND section = 'tech' ORDER BY sort, id").all(),
    reasonSections: REASON_SECTIONS, reasonEffects: REASON_EFFECTS,
    myWarehouses: commonStore(db) ? [...(seesCommon(req) ? [commonStore(db), retId()] : []), ...keeperOf(req.me.id).filter((id) => !isCommon({ warehouseId: id }))] : keeperOf(req.me.id),
    // partly responsible: [{id, actions}] — they may act there but not see the stock
    myPartial: commonStore(db) && !seesCommon(req) ? [{ id: commonStore(db), actions: ['writeoff', 'inventory'].filter((a) => has(req, `stock.${a}`)), groups: [], balance: false }] : partialWarehouses(db, req.me.id),
    milkWarehouseId: Number(getSetting(db, 'erp_milk_warehouse')) || null,
    washedWarehouseId: washedWarehouse(db),
    recycledWarehouseId: recycledWarehouse(db),
  }));
  // The statuses a product may be counted / moved in at a warehouse (Yangi / Yuvilgan / Muddati o'tgan).
  app.get('/statuses', need(), async (req, reply) => {
    const w = Number(req.query.warehouseId);
    if (!w || !isInventoryPlace(db, w)) return bad(reply, 'Omborni tanlang');
    const out = {};
    for (const p of db.prepare("SELECT id, kind FROM products WHERE kind <> 'milk'").all()) out[p.id] = statusesAt(db, w, p.kind);
    return { statuses: out, labels: LOT_STATUSES };
  });

  // The panel's home: the whole chain at a glance (each block only with its permission).
  app.get('/overview', need(), async (req, reply) => {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(req.query.day ?? '') ? req.query.day : undefined;
    return overview(db, req.me.perms, day);
  });

  // The owner's Dashboard in the app (costs and profit): one block at a time.
  app.get('/dash/:block', need('reports.dashboard'), async (req, reply) => {
    const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
    const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
    const from = isDay(req.query.from) ? req.query.from : today;
    const to = isDay(req.query.to) && req.query.to >= from ? req.query.to : (from > today ? from : today);
    const fn = { production: dashProduction, stock: dashStock, sales: dashSales, pnl: dashPnl, balance: dashBalance }[req.params.block];
    if (!fn) return reply.code(404).send({ error: 'Topilmadi' });
    return fn(db, { from, to });
  });

  // ---------------------------------------------------------------- units
  app.get('/units', need(), async () => db.prepare('SELECT * FROM units ORDER BY active DESC, id').all());
  app.post('/units', need('catalog.manage'), async (req, reply) => {
    const name = str(req.body?.name, 30);
    if (!name) return bad(reply, 'Nomi shart');
    if (db.prepare('SELECT 1 FROM units WHERE lower(name) = lower(?)').get(name)) return bad(reply, 'Bunday birlik bor');
    const decimals = Math.min(3, Math.max(0, Number(req.body?.decimals ?? 3) | 0));
    const id = db.prepare('INSERT INTO units (name, short, decimals) VALUES (?, ?, ?)').run(name, str(req.body?.short, 10) ?? name, decimals).lastInsertRowid;
    log(req, 'units.create', { name });
    return { id };
  });
  app.patch('/units/:id', need('catalog.manage'), async (req, reply) => {
    const u = db.prepare('SELECT * FROM units WHERE id = ?').get(req.params.id);
    if (!u) return reply.code(404).send({ error: 'Topilmadi' });
    db.prepare('UPDATE units SET name = COALESCE(?, name), short = COALESCE(?, short), decimals = COALESCE(?, decimals), active = COALESCE(?, active) WHERE id = ?')
      .run(str(req.body?.name, 30), str(req.body?.short, 10), req.body?.decimals == null ? null : Math.min(3, Math.max(0, Number(req.body.decimals) | 0)),
        req.body?.active == null ? null : Number(!!req.body.active), u.id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- products (nomenclature)
  const PRODUCT_FIELDS = ['sku', 'barcode', 'category', 'volume_unit', 'note'];
  const PRODUCT_NUMS = ['netto_g', 'brutto_g', 'volume', 'shelf_life_hours', 'dwell_hours'];
  app.get('/products', need(), async (req) => {
    // Collectors' milk (Yog'li / Yog'siz sut) is never listed in the warehouse,
    // production or recipes: it lives only in Sut yig'ish (households, reports).
    const where = ["kind <> 'milk'"]; const args = [];
    if (req.query.kind) { where.push('kind = ?'); args.push(String(req.query.kind)); }
    if (req.query.active !== 'all') where.push('active = 1');
    // ?stock=1: only products that can hold stock (no variant parents).
    if (req.query.stock === '1') where.push('has_variants = 0');
    return db.prepare(`SELECT * FROM products ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY active DESC, kind, name`).all(...args)
      .map((p) => ({ ...p, kind_label: PRODUCT_KINDS[p.kind] ?? p.kind,
        stages: db.prepare('SELECT stage_id FROM product_stages WHERE product_id = ?').all(p.id).map((x) => x.stage_id) }));
  });
  const productData = (body, reply) => {
    const d = {};
    if (body.kind !== undefined) {
      if (!PRODUCT_KINDS[body.kind]) return bad(reply, 'Mahsulot turi noto\'g\'ri');
      d.kind = body.kind;
    }
    if (body.shape !== undefined) {
      if (body.shape && !SHAPES[body.shape]) return bad(reply, 'Shakl noto\'g\'ri');
      d.shape = body.shape || null;
    }
    if (body.unit !== undefined) d.unit = str(body.unit, 10) ?? 'kg';
    // "Sotuv uchun mavjud" (also sold by weight) and "Xomashyo" (also used as a raw material).
    if (body.forSale !== undefined) d.for_sale = Number(!!body.forSale);
    if (body.asRaw !== undefined) d.as_raw = Number(!!body.asRaw);
    for (const k of PRODUCT_FIELDS) if (body[k] !== undefined) d[k] = str(body[k], k === 'note' ? 300 : 60);
    // Yashikdagi soni: a whole number of 2 or more (empty = not sold by the box)
    if (body.box_qty !== undefined) {
      const n = body.box_qty === '' || body.box_qty == null ? null : Number(body.box_qty);
      if (n != null && !(Number.isInteger(n) && n >= 2 && n <= 100000)) return bad(reply, "Yashikdagi soni: 2 yoki undan katta butun son bo'lsin");
      d.box_qty = n;
    }
    for (const k of PRODUCT_NUMS) {
      if (body[k] === undefined) continue;
      const n = optNum(body[k]);
      if (Number.isNaN(n)) return bad(reply, `${k}: musbat son bo'lsin`);
      d[k] = n;
    }
    return d;
  };
  // Variants: asked once, when the product is created ("Zakvaska" with 499, 505...).
  // Each variant is a product of its own ("Zakvaska / 499", own stock and cost) with
  // the parent's unit and settings. More variants can be added later; a product
  // cannot become (or stop being) variant-based afterwards.
  const cleanVariants = (list) => [...new Set((Array.isArray(list) ? list : String(list ?? '').split(','))
    .map((v) => String(v ?? '').trim().slice(0, 40)).filter(Boolean))];
  const insertVariants = (parent, variants) => {
    const ids = [];
    for (const v of variants) {
      const vname = `${parent.name} / ${v}`;
      if (db.prepare('SELECT 1 FROM products WHERE lower(name) = lower(?)').get(vname)) continue;
      ids.push(Number(db.prepare(`INSERT INTO products (name, kind, unit, category, netto_g, brutto_g, volume, volume_unit, shape, shelf_life_hours, note, box_qty, parent_id, variant)
        SELECT ?, kind, unit, category, netto_g, brutto_g, volume, volume_unit, shape, shelf_life_hours, note, box_qty, id, ? FROM products WHERE id = ?`).run(vname, v, parent.id).lastInsertRowid));
    }
    return ids;
  };
  app.post('/products', need('catalog.manage'), async (req, reply) => {
    const name = str(req.body?.name, 120);
    if (!name) return bad(reply, 'Nomi shart');
    if (db.prepare('SELECT 1 FROM products WHERE lower(name) = lower(?)').get(name)) return bad(reply, 'Bunday nomli mahsulot bor');
    const d = productData({ kind: 'finished', ...req.body }, reply);
    if (d === reply || reply.sent) return reply; // a refusal was already sent (send is async with the cost hook)
    const variants = req.body?.hasVariants ? cleanVariants(req.body.variants) : [];
    if (req.body?.hasVariants && !variants.length) return bad(reply, 'Variantlarni kiriting (masalan: 499, 505)');
    if (variants.length) d.has_variants = 1;
    const cols = ['name', ...Object.keys(d)];
    let id;
    try {
      id = db.transaction(() => {
        const pid = Number(db.prepare(`INSERT INTO products (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(name, ...Object.values(d)).lastInsertRowid);
        if (variants.length) insertVariants({ id: pid, name }, variants);
        setPhoto(db, 'products', pid, req.body?.photo);
        return pid;
      })();
    } catch (e) { if (e instanceof ImageError) return bad(reply, e.message); throw e; }
    log(req, 'products.create', { id, name, variants });
    return { id };
  });
  app.post('/products/:id/variants', need('catalog.manage'), async (req, reply) => {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
    if (!p) return reply.code(404).send({ error: 'Topilmadi' });
    if (!p.has_variants) return bad(reply, "Bu mahsulot variantli emas (bu faqat yaratishda tanlanadi)");
    const variants = cleanVariants(req.body?.variants);
    if (!variants.length) return bad(reply, 'Variantlarni kiriting');
    const ids = db.transaction(() => insertVariants(p, variants))();
    log(req, 'products.variants', { id: p.id, variants });
    return { ids };
  });
  app.patch('/products/:id', need('catalog.manage'), async (req, reply) => {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
    if (!p) return reply.code(404).send({ error: 'Topilmadi' });
    const d = productData(req.body ?? {}, reply);
    if (d === reply || reply.sent) return reply; // a refusal was already sent (send is async with the cost hook)
    if (req.body?.name !== undefined) {
      const name = str(req.body.name, 120);
      if (!name) return bad(reply, 'Nomi shart');
      if (db.prepare('SELECT 1 FROM products WHERE lower(name) = lower(?) AND id <> ?').get(name, p.id)) return bad(reply, 'Bunday nomli mahsulot bor');
      d.name = name;
    }
    if (req.body?.active !== undefined) d.active = Number(!!req.body.active);
    if (p.parent_id && (d.unit !== undefined || d.kind !== undefined)) return bad(reply, "Variantning birligi va turi asosiy mahsulotniki bilan bir xil");
    try {
      db.transaction(() => setPhoto(db, 'products', p.id, req.body?.photo))();
    } catch (e) { if (e instanceof ImageError) return bad(reply, e.message); throw e; }
    db.transaction(() => {
      if (Object.keys(d).length) db.prepare(`UPDATE products SET ${Object.keys(d).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(d), p.id);
      // A parent's name, unit and kind carry over to its variants.
      if (p.has_variants) {
        if (d.name) for (const v of db.prepare('SELECT id, variant FROM products WHERE parent_id = ?').all(p.id)) db.prepare('UPDATE products SET name = ? WHERE id = ?').run(`${d.name} / ${v.variant}`, v.id);
        if (d.unit !== undefined || d.kind !== undefined) db.prepare('UPDATE products SET unit = COALESCE(?, unit), kind = COALESCE(?, kind) WHERE parent_id = ?').run(d.unit ?? null, d.kind ?? null, p.id);
      }
    })();
    log(req, 'products.update', { id: p.id, name: d.name ?? p.name });
    // A new kind moves nothing: the stock stays where it is (no standard warehouse since 2026-12-09).
    const moved = 0;
    if ((d.kind ?? p.kind) === 'finished') resyncProduct(db, p.id); // netto weight → its pouring / packing
    return { ok: true, moved };
  });

  // Delete a product for good (Ombor → Mahsulotlar). Only when nothing would be
  // left pointing at it: no stock in any warehouse or stage, no documents or
  // movements in its history, not used in a recipe, not the collectors' milk.
  // A variant parent goes together with its variants. Returns the reasons it
  // can't be deleted, or [] when it can.
  const deleteBlockers = (p) => {
    const ids = [p.id, ...db.prepare('SELECT id FROM products WHERE parent_id = ?').all(p.id).map((x) => x.id)];
    const inList = `(${ids.map(() => '?').join(',')})`;
    const why = [];
    if (p.kind === 'milk') why.push("Yig'uvchilar suti — Sut yig'ish bo'limida boshqariladi");
    if (ids.map(String).includes(db.prepare("SELECT value FROM settings WHERE key = 'erp_milk_product'").get()?.value)) why.push("Bu Sut omboriga kiradigan asosiy sut (Yog'li sut)");
    const left = db.prepare(`SELECT w.name, ROUND(SUM(m.qty), 3) AS qty FROM stock_moves m JOIN warehouses w ON w.id = m.warehouse_id
      WHERE m.product_id IN ${inList} GROUP BY m.warehouse_id HAVING ABS(SUM(m.qty)) > 0.0005`).all(...ids);
    if (left.length) why.push(`Omborda qoldig'i bor: ${left.map((x) => `${x.name} — ${fmtQ(x.qty)}`).join(', ')}`);
    const held = db.prepare(`SELECT ROUND(SUM(qty), 3) AS q FROM stock_moves WHERE product_id IN ${inList} AND holder_id IS NOT NULL`).get(...ids).q;
    if (held && Math.abs(held) > 0.0005) why.push(`Xodim qo'lida: ${fmtQ(held)}`);
    if (!left.length && (db.prepare(`SELECT 1 FROM doc_lines WHERE product_id IN ${inList} LIMIT 1`).get(...ids)
      || db.prepare(`SELECT 1 FROM stock_moves WHERE product_id IN ${inList} LIMIT 1`).get(...ids)
      || db.prepare(`SELECT 1 FROM collections WHERE product_id IN ${inList} LIMIT 1`).get(...ids))) {
      why.push("Hujjatlar tarixida bor (kirim, chiqim, ishlab chiqarish) — hisobotlar buzilmasligi uchun o'chirib bo'lmaydi; \"Faol\" belgisini olib qo'ying");
    }
    if (db.prepare(`SELECT 1 FROM sales_order_lines WHERE product_id IN ${inList} LIMIT 1`).get(...ids)) why.push("Do'konlar buyurtmalarida bor (Savdo → Buyurtmalar)");
    const recs = db.prepare(`SELECT DISTINCT r.name FROM recipes r WHERE r.product_id IN ${inList}
      OR r.id IN (SELECT recipe_id FROM recipe_lines WHERE product_id IN ${inList})
      OR r.id IN (SELECT recipe_id FROM recipe_outputs WHERE product_id IN ${inList})
      OR r.id IN (SELECT l.recipe_id FROM recipe_alts a JOIN recipe_lines l ON l.id = a.line_id WHERE a.product_id IN ${inList})`).all(...ids, ...ids, ...ids, ...ids);
    if (recs.length) why.push(`Tarkiblarda ishlatilgan: ${recs.map((r) => r.name).join(', ')} — avval tarkibdan olib tashlang`);
    return { ids, why };
  };
  const fmtQ = (n) => String(Math.round(n * 1000) / 1000);
  app.delete('/products/:id', need('catalog.manage'), async (req, reply) => {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
    if (!p) return reply.code(404).send({ error: 'Topilmadi' });
    const { ids, why } = deleteBlockers(p);
    if (why.length) return bad(reply, `"${p.name}" ni o'chirib bo'lmaydi: ${why.join('; ')}`);
    const inList = `(${ids.map(() => '?').join(',')})`;
    db.transaction(() => {
      for (const t of ['plan_lines', 'product_prices', 'product_stages', 'supplier_products']) db.prepare(`DELETE FROM ${t} WHERE product_id IN ${inList}`).run(...ids);
      db.prepare(`DELETE FROM products WHERE id IN ${inList}`).run(...ids);
    })();
    log(req, 'products.delete', { id: p.id, name: p.name, variants: ids.length - 1 });
    return { ok: true };
  });

  // ---------------------------------------------------------------- warehouses
  const warehouseRow = (w) => ({
    ...w, kind_label: w.is_stage ? 'Bosqich' : WAREHOUSE_KINDS[w.kind] ?? w.kind, stage_type_label: w.is_stage ? STAGE_TYPES[w.stage_type] : null,
    keepers: keepersOf(db, 'warehouse', w.id), common: commonStore(db) === w.id,
  });
  app.get('/warehouses', need(), async (req) => db.prepare('SELECT * FROM warehouses WHERE deleted = 0 ORDER BY active DESC, is_stage, sort, name').all()
    .filter((w) => canSee(req, { warehouseId: w.id }) || w.active).map(warehouseRow));

  // keepers: user ids (→ To'liq) or {userId, kind: 'full'|'partial', actions}
  const saveKeepers = (id, list) => { if (Array.isArray(list)) setKeepers(db, 'warehouse', id, list); };
  // One common stock: what switching on would do, and doing it (a safety copy is kept)
  app.get('/common', need('stock.manage'), async () => commonState(db));
  app.get('/common/missing', need('stock.manage'), async () => missingReceipts(db));
  app.put('/common', need('stock.manage', 'staff.manage'), async (req, reply) => {
    if (!has(req, 'staff.manage')) return reply.code(403).send({ error: "Ruxsat yo'q" });
    if (commonStore(db)) return commonState(db);
    const safety = saveSafety(db, 'Omborlarni birlashtirishdan oldin', req.actor);
    try { const r = enableCommon(db, { viewers: req.body?.viewers, actor: req.actor }); log(req, 'stock.common', { merged: r.merged, safety }); return r; } catch (e) { return stockErr(reply, e); }
  });
  app.post('/warehouses', need('stock.manage'), async (req, reply) => {
    if (commonStore(db)) return bad(reply, "Endi omborlar yo'q — bitta umumiy qoldiq");
    const name = str(req.body?.name, 80);
    if (!name) return bad(reply, 'Nomi shart');
    const kind = req.body?.kind ?? 'general';
    if (!WAREHOUSE_KINDS[kind]) return bad(reply, 'Ombor turi noto\'g\'ri');
    const id = Number(db.prepare('INSERT INTO warehouses (name, kind, allow_negative, warn_negative, note, sort) VALUES (?, ?, ?, ?, ?, ?)')
      .run(name, kind, flag(req.body?.allowNegative, 0), flag(req.body?.warnNegative, 1), str(req.body?.note, 300), Number(req.body?.sort) || 0).lastInsertRowid);
    saveKeepers(id, req.body?.keepers);
    log(req, 'warehouse.create', { id, name });
    return { id };
  });
  app.patch('/warehouses/:id', need('stock.manage'), async (req, reply) => {
    const w = db.prepare('SELECT * FROM warehouses WHERE id = ?').get(req.params.id);
    if (!w) return reply.code(404).send({ error: 'Topilmadi' });
    const b = req.body ?? {};
    if (b.kind !== undefined && !WAREHOUSE_KINDS[b.kind]) return bad(reply, 'Ombor turi noto\'g\'ri');
    if (b.active === false && db.prepare('SELECT 1 FROM stock_moves WHERE warehouse_id = ? GROUP BY product_id HAVING ABS(SUM(qty)) > 0.0005 LIMIT 1').get(w.id)) {
      return bad(reply, 'Omborda qoldiq bor. Avval qoldiqni boshqa omborga o\'tkazing.');
    }
    db.prepare(`UPDATE warehouses SET name = COALESCE(?, name), kind = COALESCE(?, kind), allow_negative = COALESCE(?, allow_negative),
      warn_negative = COALESCE(?, warn_negative), note = COALESCE(?, note), sort = COALESCE(?, sort), active = COALESCE(?, active) WHERE id = ?`)
      .run(str(b.name, 80), b.kind ?? null, b.allowNegative == null ? null : Number(!!b.allowNegative), b.warnNegative == null ? null : Number(!!b.warnNegative),
        b.note === undefined ? null : (str(b.note, 300) ?? ''), b.sort == null ? null : Number(b.sort) || 0, b.active == null ? null : Number(!!b.active), w.id);
    saveKeepers(w.id, b.keepers);
    log(req, 'warehouse.update', { id: w.id, name: b.name ?? w.name });
    return { ok: true };
  });

  // O'chirish: only an inactive (nofaol), empty, ordinary warehouse. Never used → removed for good;
  // with history (documents, moves) → hidden, so old documents keep its name.
  app.delete('/warehouses/:id', need('stock.manage'), async (req, reply) => {
    const w = db.prepare('SELECT * FROM warehouses WHERE id = ? AND deleted = 0').get(req.params.id);
    if (!w) return reply.code(404).send({ error: 'Topilmadi' });
    if (w.active) return bad(reply, "Avval omborni nofaol qiling, keyin o'chirish mumkin");
    if (w.is_stage) return bad(reply, "Bosqichni o'chirib bo'lmaydi — u ishlab chiqarish zanjirining qismi");
    if (db.prepare('SELECT 1 FROM stock_moves WHERE warehouse_id = ? GROUP BY product_id HAVING ABS(SUM(qty)) > 0.0005 LIMIT 1').get(w.id)) return bad(reply, "Omborda mahsulot bor — o'chirib bo'lmaydi");
    if (w.kind === 'vehicle' || db.prepare('SELECT 1 FROM vehicles WHERE warehouse_id = ? OR expired_warehouse_id = ?').get(w.id, w.id)) return bad(reply, "Bu ombor agent mashinasiga bog'langan — o'chirib bo'lmaydi");
    if (Number(getSetting(db, 'erp_recycled_wh')) === w.id) return bad(reply, "Bu ombor \"Qayta ishlangan mahsulot ombori\" (sozlamada) — avval boshqasini tanlang");
    if (Number(getSetting(db, 'erp_washed_wh')) === w.id) return bad(reply, "Bu ombor \"Yuvilgan idishlar ombori\" (sozlamada) — avval boshqasini tanlang");
    if (Number(getSetting(db, 'erp_milk_warehouse')) === w.id) return bad(reply, "Bu ombor sut qabul qilinadigan ombor (sozlamada) — avval boshqasini tanlang");
    const used = db.prepare(`SELECT
        EXISTS (SELECT 1 FROM stock_moves WHERE warehouse_id = @id) OR EXISTS (SELECT 1 FROM docs WHERE from_wh = @id OR to_wh = @id)
        OR EXISTS (SELECT 1 FROM neg_links WHERE warehouse_id = @id) OR EXISTS (SELECT 1 FROM return_types WHERE warehouse_id = @id) AS u`).get({ id: w.id }).u;
    db.transaction(() => {
      db.prepare('DELETE FROM warehouse_keepers WHERE warehouse_id = ?').run(w.id);
      if (used) db.prepare('UPDATE warehouses SET deleted = 1 WHERE id = ?').run(w.id);
      else db.prepare('DELETE FROM warehouses WHERE id = ?').run(w.id);
    })();
    log(req, 'warehouse.delete', { id: w.id, name: w.name, kept_for_history: !!used });
    return { ok: true, hidden: !!used };
  });

  // Where accepted milk from shifts goes.
  app.put('/settings/milk-warehouse', need('stock.manage'), async (req, reply) => {
    const id = Number(req.body?.warehouseId);
    if (!db.prepare('SELECT 1 FROM warehouses WHERE id = ? AND active = 1').get(id)) return bad(reply, 'Ombor topilmadi');
    setSetting(db, 'erp_milk_warehouse', id);
    return { ok: true, warehouseId: milkWarehouse(db) };
  });
  // Where washed containers and labels go (Oxliq, Qayta ishlash, "Idishsiz" write-offs).
  // Bildirishnomalar: which people get a minus balance alert for which product kind (nobody by default)
  app.get('/settings/notify', need('stock.manage'), async () => ({
    kinds: Object.fromEntries(Object.entries(PRODUCT_KINDS).filter(([k]) => k !== 'milk')),
    users: db.prepare('SELECT id, name, login FROM users WHERE active = 1 AND COALESCE(is_test, 0) = 0 ORDER BY name').all(),
    ...notifySettings(db),
  }));
  app.put('/settings/notify', need('stock.manage'), async (req, reply) => {
    const raw = req.body?.negative ?? {};
    const ok = new Set(db.prepare('SELECT id FROM users WHERE active = 1').all().map((u) => u.id));
    const negative = {};
    for (const [k, ids] of Object.entries(raw)) {
      if (!PRODUCT_KINDS[k] || k === 'milk' || !Array.isArray(ids)) continue;
      const list = [...new Set(ids.map(Number).filter((id) => ok.has(id)))];
      if (list.length) negative[k] = list;
    }
    setSetting(db, 'erp_notify', JSON.stringify({ ...notifySettings(db), negative }));
    log(req, 'settings.notify', { negative });
    return notifySettings(db);
  });
  app.put('/settings/washed-warehouse', need('stock.manage'), async (req, reply) => {
    const id = Number(req.body?.warehouseId);
    if (!db.prepare("SELECT 1 FROM warehouses WHERE id = ? AND active = 1 AND is_stage = 0 AND kind NOT IN ('vehicle', 'expired')").get(id)) return bad(reply, 'Omborni tanlang (bosqich yoki mashina emas)');
    setSetting(db, 'erp_washed_wh', id);
    log(req, 'settings.washed_warehouse', { warehouseId: id });
    return { ok: true, warehouseId: washedWarehouse(db) };
  });
  app.put('/settings/recycled-warehouse', need('stock.manage'), async (req, reply) => {
    const id = Number(req.body?.warehouseId);
    if (!db.prepare("SELECT 1 FROM warehouses WHERE id = ? AND active = 1 AND is_stage = 0 AND kind NOT IN ('vehicle', 'expired')").get(id)) return bad(reply, 'Omborni tanlang (bosqich yoki mashina emas)');
    setSetting(db, 'erp_recycled_wh', id);
    log(req, 'settings.recycled_warehouse', { warehouseId: id });
    return { ok: true, warehouseId: recycledWarehouse(db) };
  });

  // ---------------------------------------------------------------- reasons
  // Loss reasons, per section (each section sees only its own): name, effect
  // (cost / company / staff) and a proportional limit. A company loss is its own line of
  // profit and loss, named by the reason ("Hisobdan chiqarish — Singan").
  app.get('/reasons', need(), async (req) => db.prepare(`SELECT r.* FROM stock_reasons r
    ${req.query.section ? 'WHERE r.section = ?' : ''} ORDER BY r.section, r.active DESC, r.sort, r.id`).all(...(req.query.section ? [String(req.query.section)] : []))
    .map((r) => ({ ...r, effect: r.effect ?? (r.charge === 'staff' ? 'staff' : 'company'), section_label: REASON_SECTIONS[r.section] ?? r.section })));
  const reasonPerm = (req, section) => has(req, section === 'warehouse' ? 'stock.manage' : 'prod.manage') || has(req, 'stock.manage');
  const reasonData = (b, reply, current = {}) => {
    const d = {};
    if (b.section !== undefined) { if (!REASON_SECTIONS[b.section]) return bad(reply, "Bo'lim noto'g'ri"); d.section = b.section; }
    const effect = b.effect ?? (b.charge ? (b.charge === 'staff' ? 'staff' : 'company') : undefined);
    if (effect !== undefined) {
      if (!REASON_EFFECTS[effect]) return bad(reply, "Ta'sir noto'g'ri");
      if (effect === 'cost' && (d.section ?? current.section ?? 'warehouse') === 'warehouse') return bad(reply, "Ombor sababi tannarxga yozilmaydi");
      // a lost container in reprocessing never raises the recycled product's cost
      if (effect === 'cost' && (d.section ?? current.section) === 'reprocess') return bad(reply, "Qayta ishlash sababi tannarxga yozilmaydi: kompaniya xarajati yoki xodim hisobi");
      d.effect = effect; d.charge = effect === 'staff' ? 'staff' : 'company';
    }
    for (const k of ['limitQty', 'limitBase']) {
      if (b[k] === undefined) continue;
      const n = optNum(b[k]);
      if (Number.isNaN(n)) return bad(reply, 'Limit musbat son bo\'lsin');
      d[k === 'limitQty' ? 'limit_qty' : 'limit_base'] = n;
    }
    if (b.active !== undefined) d.active = Number(!!b.active);
    // Xarajat moddasi: a company loss by this reason goes to profit and loss while on
    if (b.pnl !== undefined) d.pnl = Number(!!b.pnl && b.pnl !== '0');
    if (b.sort !== undefined) d.sort = Number(b.sort) || 0;
    return d;
  };
  // Inventarizatsiya: kamomad → Xarajat moddasi, ortiqcha → Daromad moddasi (on unless switched off)
  app.get('/stock-pnl', need(), async () => ({ loss: getSetting(db, 'pnl_stock_loss') !== '0', surplus: getSetting(db, 'pnl_stock_surplus') !== '0' }));
  app.put('/stock-pnl', need('stock.manage'), async (req) => {
    const b = req.body ?? {};
    if (b.loss !== undefined) setSetting(db, 'pnl_stock_loss', b.loss ? '1' : '0');
    if (b.surplus !== undefined) setSetting(db, 'pnl_stock_surplus', b.surplus ? '1' : '0');
    log(req, 'stock.pnl', { loss: b.loss, surplus: b.surplus });
    return { loss: getSetting(db, 'pnl_stock_loss') !== '0', surplus: getSetting(db, 'pnl_stock_surplus') !== '0' };
  });
  app.post('/reasons', need(), async (req, reply) => {
    const name = str(req.body?.name, 60);
    if (!name) return bad(reply, 'Nomi shart');
    const section = req.body?.section ?? 'warehouse';
    if (!reasonPerm(req, section)) return reply.code(403).send({ error: "Ruxsat yo'q" });
    const d = reasonData({ section, ...req.body }, reply);
    if (d === reply || reply.sent) return reply; // a refusal was already sent (send is async with the cost hook)
    d.name = name;
    const id = db.prepare(`INSERT INTO stock_reasons (${Object.keys(d).join(', ')}) VALUES (${Object.keys(d).map(() => '?').join(', ')})`).run(...Object.values(d)).lastInsertRowid;
    log(req, 'reason.create', { id, name, section });
    return { id };
  });
  app.patch('/reasons/:id', need(), async (req, reply) => {
    const r = db.prepare('SELECT * FROM stock_reasons WHERE id = ?').get(req.params.id);
    if (!r) return reply.code(404).send({ error: 'Topilmadi' });
    if (!reasonPerm(req, r.section)) return reply.code(403).send({ error: "Ruxsat yo'q" });
    const d = reasonData(req.body ?? {}, reply, r);
    if (d === reply || reply.sent) return reply; // a refusal was already sent (send is async with the cost hook)
    if (req.body?.name !== undefined) { const n = str(req.body.name, 60); if (!n) return bad(reply, 'Nomi shart'); d.name = n; }
    if (Object.keys(d).length) db.prepare(`UPDATE stock_reasons SET ${Object.keys(d).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(d), r.id);
    log(req, 'reason.update', { id: r.id, name: d.name ?? r.name });
    return { ok: true };
  });

  // ---------------------------------------------------------------- stock
  const holderQuery = (q) => parseHolder(db, { warehouseId: q.warehouseId, userId: q.userId });
  // "Mahsulotlar tannarxi": lots with their status and cost (costs only)
  app.get('/lot-costs', need('stock.costs'), async (req) => lotCostReport(db, req.query ?? {}));
  // Mahsulot tannarxini o'zgartirish (panel): the product's held quantity and average cost; a TO document.
  app.get('/cost-set', need('stock.costs'), async (req) => listCostSets(db, req.query ?? {}));
  app.get('/cost-set/info', need('stock.costs'), async (req, reply) => { try { return costInfo(db, req.query?.productId); } catch (e) { return stockErr(reply, e); } });
  app.post('/cost-set', need('stock.costs', 'stock.manage'), async (req, reply) => {
    try {
      const r = createCostSet(db, req.body ?? {}, { actor: req.actor, userId: req.me.id });
      log(req, 'cost_set.create', { id: r.id, product: r.product, new_cost: r.new_cost, diff: r.diff, pnl: r.pnl });
      return r;
    } catch (e) { return stockErr(reply, e); }
  });
  app.post('/cost-set/:id/cancel', need('stock.costs', 'stock.manage'), async (req, reply) => {
    try {
      const r = cancelCostSet(db, req.params.id, req.actor, req.body?.reason);
      log(req, 'cost_set.cancel', { id: r.id, reason: r.cancel_reason });
      return r;
    } catch (e) { return stockErr(reply, e); }
  });
  // Qoldiqlar are the company's goods: what is in an agent's vehicle is sold to the agent already
  // (1-narx), so it is not listed; one vehicle asked by its id is still answered (Agent section)
  const companyStock = (q) => { const cars = new Set(db.prepare("SELECT id FROM warehouses WHERE kind = 'vehicle'").all().map((w) => w.id)); return stockReport(db, q).filter((r) => !cars.has(r.holder?.warehouseId)); };
  const costOf = (rows) => rows.reduce((a, r) => a + r.cost, 0);
  app.get('/stock', need(), async (req, reply) => {
    const h = holderQuery(req.query);
    if ((req.query.warehouseId || req.query.userId) && !h) return bad(reply, 'Joy topilmadi');
    if (h && !canSee(req, h)) return reply.code(403).send({ error: 'Bu joy qoldig\'ini ko\'rishga ruxsatingiz yo\'q' });
    if (commonStore(db) && (!h || h.warehouseId === commonStore(db))) {
      const q = { productId: Number(req.query.productId) || null, kind: req.query.kind || null };
      const rest = h ? [] : companyStock(q).filter((r) => !isCommon(r.holder) && canSee(req, r.holder));
      const all = withBand(db, [...(seesCommon(req) ? commonReport(db, q) : []), ...rest]);
      return { rows: all, totals: { cost: costOf(all) } };
    }
    let rows = (h ? (q) => stockReport(db, q) : companyStock)({ holder: h, productId: Number(req.query.productId) || null, kind: req.query.kind || null });
    if (!h && !has(req, 'stock.view_all')) rows = rows.filter((r) => canSee(req, r.holder));
    const totals = { cost: costOf(rows) };
    return { rows: withBand(db, rows), totals };
  });
  // What I am holding and what is in the warehouses I keep, plus hand-overs waiting for me.
  app.get('/stock/mine', need(), async (req) => ({
    mine: [], common: !!commonStore(db),
    warehouses: [...(commonStore(db) && seesCommon(req) ? [
      { id: commonStore(db), name: 'Umumiy qoldiq', is_stage: false, active: 1, rows: withBand(db, commonReport(db, { part: 'good' })) },
      { id: retId(), name: "Muddati o'tgan", is_stage: false, active: 1, rows: commonReport(db, { part: 'expired' }) }] : []),
    ...keeperOf(req.me.id).filter((id) => !commonStore(db) || !isCommon({ warehouseId: id }))].map((id) => {
      if (typeof id === 'object') return id;
      const w = db.prepare('SELECT name, is_stage, active FROM warehouses WHERE id = ?').get(id);
      return { id, name: w?.name, is_stage: !!w?.is_stage, active: w?.active, rows: withBand(db, stockReport(db, { holder: { warehouseId: id } })) };
    }).filter((w) => w.active),
    // places they answer for partly: what they may do there (no stock)
    partial: partialWarehouses(db, req.me.id).filter((p) => !p.balance).map((p) => ({ ...p, name: db.prepare('SELECT name FROM warehouses WHERE id = ?').get(p.id)?.name })),
    inbox: inbox(db, req.me.id),
    // a supervisor's app is for the agents' work: nothing of their own account
    ...(has(req, 'sales.supervisor') ? {} : { balance: staffBalance(db, req.me.id) }),
  }));
  // "Yaroqsizga o'tkazish" (4.12): the Tayyor mahsulot ombori places this person may act for,
  // with the "Yangi" pieces of each finished product (no quantities for a partial keeper).
  // Also partly kept warehouses and keep stages; a place with no fresh finished goods is left out.
  // a partial keeper needs "Boshqa joyga o'tkazma" (a stage: "Keyingi bosqichga o'tkazish" or "Oxliqqa berish")
  const mayExpire = (req, h) => canActFor(req, h, 'transfer_out') || canActFor(req, h, 'oxliq_out');
  const expirePlaces = (req) => db.prepare(`SELECT id, name, (kind = 'finished' OR stage_code = 'finished') AS main FROM warehouses WHERE ${EXPIRE_PLACE} ORDER BY (kind = 'finished' OR stage_code = 'finished') DESC, is_stage, sort, id`).all()
    .filter((w) => isFinishedPlace(db, w.id) && mayExpire(req, { warehouseId: w.id }));
  app.get('/stock/to-expired', need('stock.expire'), async (req) => ({
    places: expirePlaces(req).map((w) => {
      const see = canSee(req, { warehouseId: w.id });
      const rows = stockReport(db, { holder: { warehouseId: w.id } }).filter((r) => r.kind === 'finished')
        .map((r) => ({ product_id: r.product_id, qty: freshQty(db, w.id, r.product_id) })).filter((r) => r.qty > 0.0005);
      return { id: w.id, name: w.name, rows: see ? rows : rows.map((r) => ({ ...r, qty: null })) };
    }).filter((w) => w.rows.length || w.main),
  }));
  app.post('/stock/to-expired', need('stock.expire'), async (req, reply) => {
    const from = parseHolder(db, req.body?.from);
    if (!from || !mayExpire(req, from)) return reply.code(403).send({ error: 'Bu joy nomidan ishlay olmaysiz' });
    try {
      const d = toExpired(db, req.body, { actor: req.actor, userId: req.me.id });
      log(req, 'doc.to_expired', { id: d.id, number: d.number });
      return d;
    } catch (e) { return stockErr(reply, e); }
  });
  app.get('/stock/lots', need(), async (req, reply) => {
    const h = holderQuery(req.query);
    if (!h || !Number(req.query.productId)) return bad(reply, 'Joy va mahsulotni tanlang');
    if (!canSee(req, h)) return reply.code(403).send({ error: 'Ruxsat yo\'q' });
    if (h.warehouseId && h.warehouseId === commonStore(db)) return commonPlaces(db).flatMap((w) => lotReport(db, { warehouseId: w }, Number(req.query.productId)));
    return lotReport(db, h, Number(req.query.productId));
  });
  app.get('/stock/card', need('stock.view_all'), async (req, reply) => {
    const productId = Number(req.query.productId);
    if (!productId) return bad(reply, 'Mahsulotni tanlang');
    return stockCard(db, { productId, holder: holderQuery(req.query) });
  });

  // The app: a product of the stock in full — its state, who the Band is kept for, its history.
  app.get('/stock/product/:id', need(), async (req, reply) => {
    const wh = Number(req.query.warehouseId) || null;
    const h = commonStore(db) && (!wh || isCommon({ warehouseId: wh })) ? null : { warehouseId: wh ?? placeOf(db, Number(req.params.id)) };
    if (h ? !h.warehouseId || !canSee(req, h) : !seesCommon(req)) return reply.code(403).send({ error: "Bu qoldiqni ko'rishga ruxsatingiz yo'q" });
    try {
      return stockCardFull(db, { productId: Number(req.params.id), part: req.query.part === 'expired' ? 'expired' : 'good', warehouseId: h?.warehouseId, from: req.query.from, to: req.query.to });
    } catch (e) { return stockErr(reply, e); }
  });

  // ---------------------------------------------------------------- documents
  // ?stock=1 (the app's Ombor → Hujjatlar): goods documents only, no money ones
  const STOCK_DOCS = new Set(['opening', 'milk_in', 'transfer', 'inventory', 'writeoff', 'production', 'shift_close', 'stage_move', 'sale', 'return', 'to_sale', 'keep_store', 'neg_clear', 'purchase', 'vendor_return']);
  app.get('/docs', need(), async (req, reply) => {
    const keep = (list) => (req.query.stock === '1' ? list.filter((d) => STOCK_DOCS.has(d.type)) : list);
    const h = holderQuery(req.query);
    const q = { type: req.query.type || null, status: req.query.status || null, from: req.query.from || null, to: req.query.to || null };
    if (has(req, 'stock.view_all')) return keep(listDocs(db, { ...q, holder: h }));
    if (!has(req, 'stock.docs_own')) return reply.code(403).send({ error: "Ruxsat yo'q" });
    // Others: documents about themselves or the warehouses they keep.
    const mine = [{ userId: req.me.id }, ...keeperOf(req.me.id).map((id) => ({ warehouseId: id }))];
    const seen = new Map();
    for (const x of mine) for (const d of listDocs(db, { ...q, holder: x })) seen.set(d.id, d);
    // a partial keeper sees only what they did themselves
    for (const d of listDocs(db, q)) if (d.created_by === req.actor) seen.set(d.id, d);
    return keep([...seen.values()].sort((a, b) => b.doc_date.localeCompare(a.doc_date) || b.id - a.id));
  });
  app.get('/docs/:id', need(), async (req, reply) => {
    const d = docDetail(db, Number(req.params.id));
    if (!d) return reply.code(404).send({ error: 'Topilmadi' });
    if (!has(req, 'stock.view_all') && !canSee(req, d.from) && !canSee(req, d.to) && d.created_by !== req.actor) {
      return reply.code(403).send({ error: 'Ruxsat yo\'q' });
    }
    return d;
  });
  app.get('/inbox', need(), async (req) => inbox(db, req.me.id));
  // 4.3 Oxirgi qabul qilganlari: finished goods that came into the places I keep
  app.get('/stock/received', need(), async (req, reply) => {
    const all = has(req, 'stock.view_all');
    if (!all && !has(req, 'stock.received')) return reply.code(403).send({ error: "Ruxsat yo'q" });
    const whs = commonStore(db) ? commonPlaces(db) : all ? db.prepare('SELECT id FROM warehouses WHERE active = 1').all().map((w) => w.id) : keeperOf(req.me.id);
    return receivedDocs(db, whs, { from: req.query.from || null, to: req.query.to || null, limit: Number(req.query.limit) || 100 });
  });

  // ---------------------------------------------------------------- Oxliq
  // Places the user may give to Oxliq from: finished-goods warehouses they keep
  // (fully, or partly with "Oxliqqa berish"); stock.manage — all of them.
  // the places holding finished goods first (a stage with nothing in it comes last)
  const oxliqPlaces = (req) => db.prepare(`SELECT id, name, kind, stage_code FROM warehouses WHERE ${OXLIQ_PLACE} ORDER BY sort, id`).all()
    .filter((w) => oxliqShown(db, w) && canActFor(req, { warehouseId: w.id }, 'oxliq_out'))
    .map((w) => ({ id: w.id, name: w.name, sees: canSee(req, { warehouseId: w.id }), has: finishedQty(db, w.id) > 0.0005 }))
    .sort((a, b) => Number(b.has) - Number(a.has));
  const oxliqAll = (req) => has(req, 'stock.view_all') || has(req, 'stock.manage');
  app.get('/oxliq/places', need(), async (req) => oxliqPlaces(req));
  app.get('/oxliq/products', need(), async (req, reply) => {
    const h = { warehouseId: Number(req.query.warehouseId) };
    if (!h.warehouseId || !canActFor(req, h, 'oxliq_out')) return reply.code(403).send({ error: 'Bu ombordan Oxliqqa bera olmaysiz' });
    return oxliqProducts(db, h.warehouseId, { showStock: canSee(req, h) });
  });
  app.get('/oxliq', need(), async (req) => listOxliq(db, { from: req.query.from || null, to: req.query.to || null,
    warehouseId: Number(req.query.warehouseId) || null, userId: oxliqAll(req) ? null : req.me.id }));
  app.get('/oxliq/:id', need(), async (req, reply) => {
    const d = oxliqDetail(db, Number(req.params.id));
    if (!d) return reply.code(404).send({ error: 'Topilmadi' });
    if (!oxliqAll(req) && d.created_by_id !== req.me.id) return reply.code(403).send({ error: "Ruxsat yo'q" });
    return d;
  });
  app.post('/oxliq', need(), async (req, reply) => {
    const h = { warehouseId: Number(req.body?.warehouseId) };
    if (!h.warehouseId || !canActFor(req, h, 'oxliq_out')) return reply.code(403).send({ error: 'Bu ombordan Oxliqqa bera olmaysiz' });
    try {
      const d = createOxliq(db, req.body ?? {}, { actor: req.actor, userId: req.me.id });
      log(req, 'oxliq.create', { id: d.id, number: d.number, kg: d.kg });
      return d;
    } catch (e) { return stockErr(reply, e); }
  });
  app.post('/oxliq/:id/cancel', need(), async (req, reply) => {
    const d = oxliqDetail(db, Number(req.params.id));
    if (!d) return reply.code(404).send({ error: 'Topilmadi' });
    if (!has(req, 'stock.manage') && d.created_by_id !== req.me.id) return reply.code(403).send({ error: 'Faqat kiritgan xodim yoki rahbar bekor qiladi' });
    try {
      const x = cancelOxliq(db, d.id, req.body?.reason, req.actor);
      log(req, 'oxliq.cancel', { id: d.id, number: d.number, reason: req.body?.reason });
      return x;
    } catch (e) { return stockErr(reply, e); }
  });

  const TYPE_PERM = { opening: 'stock.opening', transfer: 'stock.transfer', writeoff: 'stock.writeoff', inventory: 'stock.inventory' };
  app.post('/docs', need(), async (req, reply) => {
    const b = req.body ?? {};
    const perm = TYPE_PERM[b.type];
    if (!perm) return bad(reply, 'Hujjat turi noto\'g\'ri');
    // 3.7: a broken jar at the Issiqxona / Sovuqxona the person runs, without the general write-off tick
    const stageWo = b.type === 'writeoff' && has(req, 'prod.stage_writeoff')
      && ['incubator', 'cold'].includes(db.prepare('SELECT stage_code FROM warehouses WHERE id = ? AND is_stage = 1').get(Number(b.from?.warehouseId))?.stage_code);
    if (!has(req, perm) && !stageWo) return reply.code(403).send({ error: 'Bu amal uchun ruxsatingiz yo\'q' });
    // Handing out / writing off / counting is done for a place the user answers for.
    if (b.type === 'transfer' || b.type === 'writeoff') {
      const from = parseHolder(db, b.from);
      if (from && !canActFor(req, from, b.type === 'writeoff' ? 'writeoff' : 'transfer_out')) return reply.code(403).send({ error: 'Bu joy nomidan ishlay olmaysiz' });
    }
    // "Ko'chirish" (warehouse → warehouse at once): admin panel, stock.manage only
    if (b.type === 'transfer' && commonStore(db)) return bad(reply, "Endi omborlar yo'q — topshirish va ko'chirish kerak emas");
    const isCar = (h) => h?.warehouseId && db.prepare('SELECT 1 FROM vehicles WHERE warehouse_id = ? OR expired_warehouse_id = ?').get(Number(h.warehouseId), Number(h.warehouseId));
    if (isCar(b.from) || isCar(b.to)) return bad(reply, "Agent mashinasiga mahsulot faqat yuklama orqali beriladi, undan faqat agentning qaytarishi orqali olinadi");
    if (b.type === 'transfer' && b.direct === true && !has(req, 'stock.manage')) return reply.code(403).send({ error: "Ko'chirish uchun ruxsat yo'q" });
    if (b.type === 'inventory') {
      let to = parseHolder(db, b.to);
      if (!to && commonStore(db)) { to = { warehouseId: commonStore(db) }; b.to = to; }
      // an old app sends no warehouse ("auto"): the one warehouse this person keeps, if just one
      if (!to && (b.to === 'auto' || b.to == null)) {
        const mine = keeperOf(req.me.id).filter((w) => isCountPlace(db, w));
        if (mine.length === 1) { to = { warehouseId: mine[0] }; b.to = to; }
      }
      if (!to?.warehouseId) return bad(reply, "Omborni tanlang (ilovani yangilang)");
      const places = [to];
      if (places.some((p) => !canActFor(req, p, 'inventory'))) return reply.code(403).send({ error: 'Bu omborda inventarizatsiya qila olmaysiz' });
      if (b.charges !== undefined && !has(req, 'stock.costs')) return reply.code(403).send({ error: "Kamomadni taqsimlash uchun ruxsat yo'q" });
      const wrong = chargedNotFullAny(places.map((p) => p.warehouseId), b.charges);
      if (wrong) return bad(reply, wrong);
    }
    try {
      const d = createDoc(db, b, { actor: req.actor, userId: req.me.id });
      log(req, `doc.${d.type}`, { id: d.id, number: d.number, status: d.status });
      return docDetail(db, d.id);
    } catch (e) { return stockErr(reply, e); }
  });
  const loadDoc = (req, reply) => {
    const d = db.prepare('SELECT * FROM docs WHERE id = ?').get(Number(req.params.id));
    if (!d) { reply.code(404).send({ error: 'Topilmadi' }); return null; }
    return d;
  };
  app.put('/docs/:id', need(), async (req, reply) => {
    const d = loadDoc(req, reply); if (!d) return reply;
    if (d.created_by !== req.actor && !has(req, 'stock.manage')) return reply.code(403).send({ error: 'Faqat yaratgan xodim o\'zgartira oladi' });
    try { updateDraft(db, d.id, req.body ?? {}); return docDetail(db, d.id); } catch (e) { return stockErr(reply, e); }
  });
  app.post('/docs/:id/post', need(), async (req, reply) => {
    const d = loadDoc(req, reply); if (!d) return reply;
    if (d.status !== 'draft') return bad(reply, 'Faqat qoralamani o\'tkazish mumkin');
    const perm = TYPE_PERM[d.type];
    if (!perm || !has(req, perm)) return reply.code(403).send({ error: 'Ruxsat yo\'q' });
    if (d.type === 'inventory' && invPlaces(d).some((p) => !canActFor(req, p, 'inventory'))) return reply.code(403).send({ error: 'Ruxsat yo\'q' });
    const wrongCharge = d.type === 'inventory' ? chargedNotFullAny(invWarehouses(d), req.body?.charges) : null;
    if (wrongCharge) return bad(reply, wrongCharge);
    // Who pays an inventory shortage (company / staff / split) is decided with the sums,
    // so only someone who sees costs decides it; others save the count as a draft.
    const charges = req.body?.charges;
    const surplusCosts = req.body?.surplusCosts;
    if ((charges !== undefined || surplusCosts !== undefined) && !has(req, 'stock.costs')) return reply.code(403).send({ error: "Kamomad / ortiqcha summasi uchun ruxsat yo'q" });
    try {
      postDoc(db, d.id, req.actor, { ...(charges === undefined ? {} : { charges }), ...(surplusCosts === undefined ? {} : { surplusCosts }) });
      log(req, 'doc.post', { id: d.id, charges });
      return docDetail(db, d.id);
    } catch (e) {
      // A storekeeper's count with a shortage waits for a manager: tell them once.
      if (e instanceof StockError && e.details?.needDecision
        && !db.prepare("SELECT 1 FROM alerts WHERE doc_id = ? AND type = 'stock.shortage' AND resolved_at IS NULL").get(d.id)) {
        addAlert(db, 'stock.shortage', `INV-${d.number}: inventarizatsiyada kamomad — kim hisobiga ekanini hal qilib o'tkazing`, { warehouseId: d.to_wh ?? null }, d.id);
      }
      return stockErr(reply, e);
    }
  });
  // What posting an inventory count would change (differences; the value only with stock.costs).
  app.get('/docs/:id/preview', need('stock.inventory'), async (req, reply) => {
    const d = loadDoc(req, reply); if (!d) return reply;
    if (invPlaces(d).some((p) => !canActFor(req, p, 'inventory'))) return reply.code(403).send({ error: "Ruxsat yo'q" });
    try { return inventoryPreview(db, d.id); } catch (e) { return stockErr(reply, e); }
  });
  // The receiver accepts a hand-over: only now does it move.
  const isReceiver = (req, d) => (d.to_user === req.me.id) || (d.to_wh && canActFor(req, { warehouseId: d.to_wh }, 'transfer_in')) || has(req, 'stock.manage');
  // A document of an agent's load or return is never decided alone: the whole load / return
  // is, with its crates and the agent's account, the same as on their own pages.
  const decideWhole = (req, d, accept) => {
    const reason = str(req.body?.reason, 300);
    if (d.source === 'load') {
      const l = db.prepare('SELECT id FROM sales_loads WHERE EXISTS (SELECT 1 FROM json_each(doc_ids) WHERE value = ?)').get(d.id);
      if (!l) return false;
      const by = { actor: req.actor, userId: req.me.id, manager: has(req, 'sales.manage') };
      if (accept) acceptLoad(db, l.id, by); else rejectLoad(db, l.id, reason, by);
      log(req, accept ? 'load.accept' : 'load.reject', { id: l.id });
      return true;
    }
    if (d.source === 'evening') {
      const e = db.prepare('SELECT id FROM sales_evenings WHERE EXISTS (SELECT 1 FROM json_each(doc_ids) WHERE value = ?)').get(d.id);
      if (!e) return false;
      decideReturn(db, e.id, accept, reason, { actor: req.actor });
      log(req, accept ? 'evening.accept' : 'evening.reject', { id: e.id });
      return true;
    }
    return false;
  };
  app.post('/docs/:id/accept', need('stock.transfer'), async (req, reply) => {
    const d = loadDoc(req, reply); if (!d) return reply;
    if (d.type !== 'transfer' || d.status !== 'sent') return bad(reply, 'Qabul kutayotgan topshirish emas');
    if (!isReceiver(req, d)) return reply.code(403).send({ error: 'Bu topshirish sizga emas' });
    try { if (!decideWhole(req, d, true)) { postDoc(db, d.id, req.actor); log(req, 'doc.accept', { id: d.id }); } return docDetail(db, d.id); } catch (e) { return stockErr(reply, e); }
  });
  app.post('/docs/:id/reject', need('stock.transfer'), async (req, reply) => {
    const d = loadDoc(req, reply); if (!d) return reply;
    if (!isReceiver(req, d)) return reply.code(403).send({ error: 'Bu topshirish sizga emas' });
    try { if (!decideWhole(req, d, false)) { rejectDoc(db, d.id, req.actor, str(req.body?.reason, 300)); log(req, 'doc.reject', { id: d.id }); } return docDetail(db, d.id); } catch (e) { return stockErr(reply, e); }
  });
  // Cancel: the author may withdraw a draft or a not-yet-accepted hand-over;
  // reversing a posted document needs stock.cancel.
  app.post('/docs/:id/cancel', need(), async (req, reply) => {
    const d = loadDoc(req, reply); if (!d) return reply;
    const mineDoc = d.created_by === req.actor;
    // a draft / a hand-over not accepted yet: the author; posted: 4.5 (own) or 4.6 (any)
    const own = mineDoc && (d.status === 'draft' || d.status === 'sent' || (d.status === 'posted' && has(req, 'stock.cancel_own')));
    if (!own && !has(req, 'stock.cancel')) return reply.code(403).send({ error: 'Bekor qilishga ruxsatingiz yo\'q' });
    try { cancelDoc(db, d.id, req.actor, str(req.body?.reason, 300)); log(req, 'doc.cancel', { id: d.id }); return docDetail(db, d.id); } catch (e) { return stockErr(reply, e); }
  });

  // ---------------------------------------------------------------- staff balance (warehouse side)
  app.get('/staff-balance/:id', need('stock.costs'), async (req) => ({
    balance: staffBalance(db, Number(req.params.id)),
    entries: db.prepare("SELECT * FROM party_entries WHERE party_type = 'staff' AND party_id = ? ORDER BY at DESC, id DESC LIMIT 300").all(Number(req.params.id)),
  }));

  // ---------------------------------------------------------------- alerts
  // The app's alert banner: alerts naming me or my warehouses (managers: all).
  app.get('/alerts/mine', need(), async (req) => alertsFor(db, req.me, req.me.perms, { seen: false }));
  // "Ko'rdim": hidden for this person for good (it stays open for the managers' list)
  app.post('/alerts/:id/seen', need(), async (req) => {
    db.prepare('INSERT OR IGNORE INTO alert_seen (alert_id, user_id) VALUES (?, ?)').run(Number(req.params.id), req.me.id);
    return { ok: true };
  });
  app.get('/alerts', need('alerts.view'), async (req) => db.prepare(`SELECT * FROM alerts ${req.query.all ? '' : 'WHERE resolved_at IS NULL'} ORDER BY created_at DESC, id DESC LIMIT 300`).all()
    .map((a) => ({ ...a, payload: a.payload ? JSON.parse(a.payload) : null })));
  app.post('/alerts/:id/resolve', need('alerts.view'), async (req) => {
    db.prepare("UPDATE alerts SET resolved_at = datetime('now'), resolved_by = ? WHERE id = ? AND resolved_at IS NULL").run(req.actor, Number(req.params.id));
    return { ok: true };
  });

  // ---------------------------------------------------------------- Excel
  const importPerm = (kind) => (kind === 'products' ? 'catalog.manage' : 'stock.opening');
  app.get('/import/:kind/template.xlsx', need(), async (req, reply) => {
    const kind = req.params.kind;
    if (!importKinds.includes(kind)) return reply.code(404).send({ error: 'Topilmadi' });
    if (!has(req, importPerm(kind))) return reply.code(403).send({ error: 'Ruxsat yo\'q' });
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    reply.header('Content-Disposition', `attachment; filename="${templateFile(kind)}"`);
    return Buffer.from(await erpTemplate(db, kind));
  });
  app.post('/import/:kind', { ...need(), bodyLimit: 12 * 1024 * 1024 }, async (req, reply) => {
    const kind = req.params.kind;
    if (!importKinds.includes(kind)) return reply.code(404).send({ error: 'Topilmadi' });
    if (!has(req, importPerm(kind))) return reply.code(403).send({ error: 'Ruxsat yo\'q' });
    const b64 = String(req.body?.file ?? '').replace(/^data:.*?;base64,/, '');
    if (!b64) return bad(reply, 'Fayl yuborilmadi');
    const buf = Buffer.from(b64, 'base64');
    if (buf.length > 8 * 1024 * 1024) return bad(reply, 'Fayl 8 MB dan katta');
    try {
      const r = await erpImport(db, kind, buf, { dryRun: req.body?.dryRun !== false, actor: req.actor, userId: req.me.id });
      if (!r.dryRun) log(req, `import.${kind}`, r.summary);
      return r;
    } catch (e) {
      if (e instanceof StockError) return stockErr(reply, e);
      return bad(reply, e.message);
    }
  });
}
