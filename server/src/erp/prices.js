// Price types ("Narxlar"). Each price type is a named price list with WHO it is for:
//   target 'layer'     — layers / groups: every shop of a shop type ('shop_type:<id>'),
//                        all shops ('shops'), staff incl. agents buying at the seh
//                        ('staff'), suppliers ('vendors'), households ('households');
//   target 'customers' — chosen buyers: shops ('c:<id>') and persons ('p:<id>');
//   target 'default'   — "Tanlanmagan mijozlar": an ordinary (seh) sale with no buyer,
//                        or a buyer not on any list (e.g. created at the till just now).
// For each product a price type has a price and "Sotuvda mavjud": only those on sale
// are offered to that buyer (an agent selling, taking an order or a return, the till);
// a product on sale must have a price.
// The buyer decides the price type, most specific first: the buyer chosen by name →
// their shop type / layer → all shops → (persons and nobody) the default one.
import { StockError } from './stock.js';

export const PRICE_LAYERS = { shops: "Barcha do'konlar", staff: 'Xodimlar', vendors: "Ta'minotchilar", households: 'Xonadonlar' };
export const PERSON_LAYERS = { staff: 'Xodim', vendors: "Ta'minotchi", households: 'Xonadon' };
export const PRICE_TARGETS = { layer: 'Turkum', customers: 'Tanlangan mijozlar', default: 'Tanlanmagan mijozlar' };
const fail = (m, d) => { throw new StockError(m, d); };
const r2 = (n) => Math.round(n * 100) / 100;
const J = (v) => { try { return JSON.parse(v); } catch { return []; } };

// Products a price can be set for (finished / semi, or marked for sale earlier).
export const priceableProducts = (db) => db.prepare(`SELECT id, name, unit, kind FROM products
  WHERE active = 1 AND kind <> 'milk' AND has_variants = 0 AND (kind IN ('finished', 'semi') OR for_sale = 1) ORDER BY name`).all();

const typeRow = (t) => (t ? { ...t, targets: J(t.targets) } : null);
export function listPriceTypes(db) {
  return db.prepare('SELECT * FROM price_types ORDER BY active DESC, sort, id').all().map((t) => {
    const x = typeRow(t);
    const n = db.prepare('SELECT COUNT(*) AS n FROM price_type_items WHERE price_type_id = ? AND on_sale = 1').get(t.id).n;
    return { ...x, on_sale: n, target_label: PRICE_TARGETS[x.target], targets_label: targetLabels(db, x) };
  });
}
function targetLabels(db, t) {
  if (t.target === 'default') return [];
  return t.targets.map((k) => {
    if (PRICE_LAYERS[k]) return PRICE_LAYERS[k];
    const [kind, id] = k.split(':');
    if (kind === 'shop_type') return `Do'kon turi: ${db.prepare('SELECT name FROM customer_types WHERE id = ?').get(Number(id))?.name ?? `#${id}`}`;
    if (kind === 'c') return db.prepare('SELECT name FROM customers WHERE id = ?').get(Number(id))?.name ?? `Do'kon #${id}`;
    if (kind === 'p') return db.prepare('SELECT name FROM persons WHERE id = ?').get(Number(id))?.name ?? `Shaxs #${id}`;
    return k;
  });
}
export function priceTypeDetail(db, id) {
  const t = typeRow(db.prepare('SELECT * FROM price_types WHERE id = ?').get(id));
  if (!t) return null;
  const items = new Map(db.prepare('SELECT * FROM price_type_items WHERE price_type_id = ?').all(id).map((i) => [i.product_id, i]));
  return { ...t, targets_label: targetLabels(db, t),
    products: priceableProducts(db).map((p) => ({ ...p, price: items.get(p.id)?.price ?? null, on_sale: !!items.get(p.id)?.on_sale })) };
}
// What can be chosen in "who is it for".
export function priceTargetOptions(db) {
  return {
    layers: [['shops', PRICE_LAYERS.shops], ...db.prepare('SELECT id, name FROM customer_types WHERE active = 1 ORDER BY sort, name').all().map((t) => [`shop_type:${t.id}`, `Do'kon turi: ${t.name}`]),
      ['staff', PRICE_LAYERS.staff], ['vendors', PRICE_LAYERS.vendors], ['households', PRICE_LAYERS.households]],
    customers: [...db.prepare('SELECT id, name FROM customers WHERE active = 1 ORDER BY name').all().map((c) => [`c:${c.id}`, `${c.name} (do'kon)`]),
      ...db.prepare('SELECT id, name FROM persons WHERE active = 1 ORDER BY name').all().map((p) => [`p:${p.id}`, p.name])],
  };
}

function validKey(db, k) {
  if (PRICE_LAYERS[k]) return true;
  const m = /^(shop_type|c|p):(\d+)$/.exec(String(k));
  if (!m) return false;
  const table = { shop_type: 'customer_types', c: 'customers', p: 'persons' }[m[1]];
  return !!db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(Number(m[2]));
}

export function savePriceType(db, id, b, actor) {
  const name = String(b?.name ?? '').trim().slice(0, 80);
  if (!name) fail('Narx turi nomini yozing');
  const target = b.target ?? 'layer';
  if (!PRICE_TARGETS[target]) fail("Kimlarga — noto'g'ri");
  const targets = target === 'default' ? [] : [...new Set((Array.isArray(b.targets) ? b.targets : []).map(String))];
  if (target !== 'default' && !targets.length) fail(target === 'layer' ? 'Turkumni tanlang' : 'Mijozlarni tanlang');
  for (const k of targets) if (!validKey(db, k) || (target === 'layer') !== (PRICE_LAYERS[k] != null || k.startsWith('shop_type:'))) fail("Kimlarga — noto'g'ri tanlov");
  const active = b.active == null ? 1 : Number(!!b.active);
  // one price type per buyer / layer, and one default
  if (active) {
    for (const o of db.prepare('SELECT * FROM price_types WHERE active = 1 AND id <> ?').all(id ?? 0).map(typeRow)) {
      if (target === 'default' && o.target === 'default') fail(`"Tanlanmagan mijozlar" narxi allaqachon bor: "${o.name}"`);
      const both = targets.filter((k) => o.targets.includes(k));
      if (both.length) fail(`${targetLabels(db, { target, targets: both }).join(', ')} — allaqachon "${o.name}" narx turida`);
    }
  }
  const items = Array.isArray(b.items) ? b.items : null;
  const clean = [];
  if (items) {
    for (const it of items) {
      const pid = Number(it.productId);
      const p = db.prepare("SELECT id, name FROM products WHERE id = ? AND kind <> 'milk'").get(pid);
      if (!p) fail('Mahsulot topilmadi');
      const price = it.price === '' || it.price == null ? null : Number(it.price);
      if (price != null && !(Number.isFinite(price) && price >= 0)) fail(`"${p.name}": narx noto'g'ri`);
      const onSale = !!it.onSale;
      if (onSale && price == null) fail(`"${p.name}": sotuvda mavjud — narxini kiriting`);
      clean.push({ pid, price: price == null ? null : r2(price), onSale });
    }
  }
  return db.transaction(() => {
    let tid = id;
    if (id) {
      if (!db.prepare('SELECT 1 FROM price_types WHERE id = ?').get(id)) fail('Narx turi topilmadi');
      db.prepare("UPDATE price_types SET name = ?, target = ?, targets = ?, active = ?, updated_at = datetime('now'), updated_by = ? WHERE id = ?")
        .run(name, target, JSON.stringify(targets), active, actor ?? null, id);
    } else {
      tid = Number(db.prepare('INSERT INTO price_types (name, target, targets, active, sort, updated_by) VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM price_types), ?)')
        .run(name, target, JSON.stringify(targets), active, actor ?? null).lastInsertRowid);
    }
    const up = db.prepare(`INSERT INTO price_type_items (price_type_id, product_id, price, on_sale) VALUES (?, ?, ?, ?)
      ON CONFLICT (price_type_id, product_id) DO UPDATE SET price = excluded.price, on_sale = excluded.on_sale`);
    for (const c of clean) up.run(tid, c.pid, c.price, Number(c.onSale));
    return tid;
  })();
}
// A shop type / shop / person removed: it leaves every price type's list.
export function dropPriceTarget(db, key) {
  for (const t of db.prepare('SELECT id, targets FROM price_types').all()) {
    const list = J(t.targets);
    if (list.includes(key)) db.prepare('UPDATE price_types SET targets = ? WHERE id = ?').run(JSON.stringify(list.filter((k) => k !== key)), t.id);
  }
}
export function deletePriceType(db, id) {
  db.transaction(() => {
    db.prepare('DELETE FROM price_type_items WHERE price_type_id = ?').run(id);
    db.prepare('DELETE FROM price_types WHERE id = ?').run(id);
  })();
}

// ---------------------------------------------------------------- which price for whom
// buyer: { customerId } (a shop), { personId } (the till) or {} (no buyer).
export function priceTypeFor(db, { customerId = null, personId = null } = {}) {
  const types = db.prepare('SELECT * FROM price_types WHERE active = 1 ORDER BY sort, id').all().map(typeRow);
  const find = (k) => types.find((t) => t.target !== 'default' && t.targets.includes(k));
  if (customerId) {
    const c = db.prepare('SELECT type_id FROM customers WHERE id = ?').get(customerId);
    return find(`c:${customerId}`) ?? (c?.type_id ? find(`shop_type:${c.type_id}`) : null) ?? find('shops') ?? null;
  }
  if (personId) {
    const t = find(`p:${personId}`);
    if (t) return t;
  }
  return types.find((t) => t.target === 'default') ?? null;
}
// The price of a product for a buyer; null when it is not on sale for them.
export function priceFor(db, productId, buyer = {}) {
  const t = priceTypeFor(db, buyer);
  if (!t) return null;
  const it = db.prepare('SELECT price, on_sale FROM price_type_items WHERE price_type_id = ? AND product_id = ?').get(t.id, productId);
  return it?.on_sale && it.price != null ? { price: it.price, scope: `pt:${t.id}`, priceTypeId: t.id } : null;
}
// Everything on sale for a buyer: Map productId → price.
export function pricesFor(db, buyer = {}) {
  const t = priceTypeFor(db, buyer);
  if (!t) return new Map();
  return new Map(db.prepare('SELECT product_id, price FROM price_type_items WHERE price_type_id = ? AND on_sale = 1 AND price IS NOT NULL').all(t.id).map((r) => [r.product_id, r.price]));
}

// Once: the old prices (base / retail / shop type) become price types; prices for one
// shop or one agent are dropped (no longer used).
export function migratePriceTypes(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get()) return;
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'price_types_v1'").get()) return;
  db.transaction(() => {
    const old = new Map(db.prepare('SELECT product_id, scope, price FROM product_prices').all().map((r) => [`${r.product_id}|${r.scope}`, r.price]));
    const products = priceableProducts(db);
    const make = (name, target, targets, priceOf) => {
      const id = Number(db.prepare('INSERT INTO price_types (name, target, targets, sort) VALUES (?, ?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM price_types))')
        .run(name, target, JSON.stringify(targets)).lastInsertRowid);
      const ins = db.prepare('INSERT INTO price_type_items (price_type_id, product_id, price, on_sale) VALUES (?, ?, ?, ?)');
      for (const p of products) { const v = priceOf(p.id); if (v != null) ins.run(id, p.id, v, 1); }
    };
    if (old.size) {
      make("Do'kon narxi", 'layer', ['shops'], (pid) => old.get(`${pid}|base`) ?? null);
      for (const t of db.prepare('SELECT id, name FROM customer_types').all()) {
        if (![...old.keys()].some((k) => k.endsWith(`|t:${t.id}`))) continue;
        make(`${t.name} narxi`, 'layer', [`shop_type:${t.id}`], (pid) => old.get(`${pid}|t:${t.id}`) ?? old.get(`${pid}|base`) ?? null);
      }
      make('Chakana narx', 'default', [], (pid) => old.get(`${pid}|r`) ?? old.get(`${pid}|base`) ?? null);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('price_types_v1', '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  })();
}
