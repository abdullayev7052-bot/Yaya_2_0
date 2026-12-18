// Prices. Two kinds (docs/AGENT_ILOVA.md):
//
// 1) Price types ("Narxlar", Savdo) — prices for PEOPLE, by who buys from the company:
//    target 'layer'     — a group: all agents ('agents' — the 1-narx the company sells to
//                         agents at), staff ('staff'), suppliers ('vendors'), households;
//    target 'customers' — chosen counterparties ("Kontragentlar"): a card ('cp:<id>') or
//                         one person / agent / staff / supplier / household
//                         ('p:' / 'a:' / 'u:' / 'v:' / 'h:<id>');
//    target 'default'   — "Tanlanmagan mijozlar": the till with no buyer, or a buyer on
//                         no list (e.g. created at the till just now).
//    Each product: a price and "Sotuvda mavjud" (only those are offered; then a price is
//    required). The buyer decides the type: their card by name → their groups (agent,
//    staff, supplier, household) → (the till) the default one.
//
// 2) 2-narx ("Agent → 2-narx") — what an agent sells to shops at: the company sets a
//    minimum, a maximum and a standard price per product (and whether it is sold to shops at
//    all). The agent sets every shop's own price inside the range (shop_prices); a product
//    with no price of the shop's own goes at the standard one: the agent's own standard
//    (agent_std_prices, also inside the range) if they set one, else the company's. Orders
//    hold no price: sales, returns and order sums always use the shop's price of that moment.
//    The agent never sees the range (the min and max are not sent to the agent app, and a
//    price outside it is refused with no numbers).
import { StockError } from './stock.js';
import { boxOf } from './box.js';
import { CP_ROLES, listCounterparties, priceKeysOf } from './counterparties.js';

export const PRICE_LAYERS = { agents: 'Barcha agentlar (1-narx)', staff: 'Xodimlar', vendors: "Ta'minotchilar", households: 'Xonadonlar' };
export const PRICE_TARGETS = { layer: 'Turkum', customers: 'Tanlangan kontragentlar', default: 'Tanlanmagan mijozlar' };
const ROLE_LAYER = { agent: 'agents', staff: 'staff', vendor: 'vendors', household: 'households' };
const KEY_TABLE = { p: 'persons', a: 'users', u: 'users', v: 'vendors', h: 'suppliers', cp: 'counterparties' };
const fail = (m, d) => { throw new StockError(m, d); };
const r2 = (n) => Math.round(n * 100) / 100;
const J = (v) => { try { return JSON.parse(v); } catch { return []; } };

// Products a price can be set for: finished, semi-finished (quyma) and reprocessed ones
// (Qayta ishlangan), or any marked for sale earlier.
// box: the Yashikdagi soni to offer (null when "Quti turi bilan ishlash" is off or none is set)
export const priceableProducts = (db) => { const bx = boxOf(db); return db.prepare(`SELECT id, name, unit, kind, photo, box_qty FROM products
  WHERE active = 1 AND kind <> 'milk' AND has_variants = 0 AND (kind IN ('finished', 'semi', 'recycled') OR for_sale = 1) ORDER BY name`).all()
  .map(({ box_qty, ...p }) => ({ ...p, box: bx(box_qty) })); };

const typeRow = (t) => (t ? { ...t, targets: J(t.targets) } : null);
export function listPriceTypes(db) {
  return db.prepare('SELECT * FROM price_types ORDER BY active DESC, sort, id').all().map((t) => {
    const x = typeRow(t);
    const n = db.prepare('SELECT COUNT(*) AS n FROM price_type_items WHERE price_type_id = ? AND on_sale = 1').get(t.id).n;
    return { ...x, on_sale: n, target_label: PRICE_TARGETS[x.target], targets_label: targetLabels(db, x) };
  });
}
const keyName = (db, k) => {
  const [kind, id] = String(k).split(':');
  const t = KEY_TABLE[kind];
  if (!t) return k;
  const row = db.prepare(`SELECT ${t === 'users' ? 'COALESCE(name, login)' : 'name'} AS n FROM ${t} WHERE id = ?`).get(Number(id));
  return row?.n ?? `#${id}`;
};
function targetLabels(db, t) {
  if (t.target === 'default') return [];
  return t.targets.map((k) => PRICE_LAYERS[k] ?? keyName(db, k));
}
export function priceTypeDetail(db, id) {
  const t = typeRow(db.prepare('SELECT * FROM price_types WHERE id = ?').get(id));
  if (!t) return null;
  const items = new Map(db.prepare('SELECT * FROM price_type_items WHERE price_type_id = ?').all(id).map((i) => [i.product_id, i]));
  return { ...t, targets_label: targetLabels(db, t),
    products: priceableProducts(db).map((p) => ({ ...p, price: items.get(p.id)?.price ?? null, on_sale: !!items.get(p.id)?.on_sale,
      min_price: items.get(p.id)?.min_price ?? null, max_price: items.get(p.id)?.max_price ?? null })) };
}
// What can be chosen in "who is it for": the groups, and every counterparty card.
export function priceTargetOptions(db) {
  return {
    layers: Object.entries(PRICE_LAYERS),
    customers: listCounterparties(db).map((c) => [`cp:${c.id}`, `${c.name}${c.roles.length ? ` (${c.roles.map((r) => CP_ROLES[r].toLowerCase()).join(', ')})` : ''}`]),
  };
}

function validKey(db, k) {
  if (PRICE_LAYERS[k]) return true;
  const m = /^(cp|p|a|u|v|h):(\d+)$/.exec(String(k));
  return !!m && !!db.prepare(`SELECT 1 FROM ${KEY_TABLE[m[1]]} WHERE id = ?`).get(Number(m[2]));
}

export function savePriceType(db, id, b, actor) {
  const name = String(b?.name ?? '').trim().slice(0, 80);
  if (!name) fail('Narx turi nomini yozing');
  const target = b.target ?? 'layer';
  if (!PRICE_TARGETS[target]) fail("Kimlarga — noto'g'ri");
  const targets = target === 'default' ? [] : [...new Set((Array.isArray(b.targets) ? b.targets : []).map(String))];
  if (target !== 'default' && !targets.length) fail(target === 'layer' ? 'Turkumni tanlang' : 'Kontragentlarni tanlang');
  for (const k of targets) if (!validKey(db, k) || (target === 'layer') !== (PRICE_LAYERS[k] != null)) fail("Kimlarga — noto'g'ri tanlov");
  const active = b.active == null ? 1 : Number(!!b.active);
  const priceEdit = Number(!!b.priceEdit);
  // one price type per buyer / group, and one default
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
      const lim = (v) => (v === '' || v == null ? null : Number(v));
      const min = lim(it.minPrice);
      const max = lim(it.maxPrice);
      for (const v of [min, max]) if (v != null && !(Number.isFinite(v) && v >= 0)) fail(`"${p.name}": min / max narx noto'g'ri`);
      if (min != null && max != null && min > max) fail(`"${p.name}": min narx max narxdan katta`);
      clean.push({ pid, price: price == null ? null : r2(price), onSale, min: min == null ? null : r2(min), max: max == null ? null : r2(max) });
    }
  }
  return db.transaction(() => {
    let tid = id;
    if (id) {
      if (!db.prepare('SELECT 1 FROM price_types WHERE id = ?').get(id)) fail('Narx turi topilmadi');
      db.prepare("UPDATE price_types SET name = ?, target = ?, targets = ?, active = ?, price_edit = ?, updated_at = datetime('now'), updated_by = ? WHERE id = ?")
        .run(name, target, JSON.stringify(targets), active, b.priceEdit == null ? db.prepare('SELECT price_edit FROM price_types WHERE id = ?').get(id).price_edit : priceEdit, actor ?? null, id);
    } else {
      tid = Number(db.prepare('INSERT INTO price_types (name, target, targets, active, price_edit, sort, updated_by) VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM price_types), ?)')
        .run(name, target, JSON.stringify(targets), active, priceEdit, actor ?? null).lastInsertRowid);
    }
    const up = db.prepare(`INSERT INTO price_type_items (price_type_id, product_id, price, on_sale, min_price, max_price) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (price_type_id, product_id) DO UPDATE SET price = excluded.price, on_sale = excluded.on_sale, min_price = excluded.min_price, max_price = excluded.max_price`);
    for (const c of clean) up.run(tid, c.pid, c.price, Number(c.onSale), c.min, c.max);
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
// buyer: { personId } (the till), { agentId } (1-narx), { customerId } (a shop — 2-narx)
// or {} (the till, no buyer).
export function priceTypeFor(db, { personId = null, agentId = null } = {}) {
  const types = db.prepare('SELECT * FROM price_types WHERE active = 1 ORDER BY sort, id').all().map(typeRow);
  const find = (k) => types.find((t) => t.target !== 'default' && t.targets.includes(k));
  const byCard = (role, id) => {
    const { keys, roles } = priceKeysOf(db, role, id);
    for (const k of keys) { const t = find(k); if (t) return t; }
    // the card's groups: an agent buying at the till pays the agents' price, and so on
    for (const r of ['agent', 'staff', 'vendor', 'household']) if (roles.includes(r)) { const t = find(ROLE_LAYER[r]); if (t) return t; }
    return null;
  };
  if (agentId) return byCard('agent', agentId);
  if (personId) { const t = byCard('person', personId); if (t) return t; }
  return types.find((t) => t.target === 'default') ?? null;
}
// The price of a product for a buyer; null when it is not on sale for them.
export function priceFor(db, productId, buyer = {}) {
  if (buyer.customerId) return shopPrice(db, productId, buyer.customerId);
  const t = priceTypeFor(db, buyer);
  if (!t) return null;
  const it = db.prepare('SELECT price, on_sale FROM price_type_items WHERE price_type_id = ? AND product_id = ?').get(t.id, productId);
  return it?.on_sale && it.price != null ? { price: it.price, scope: `pt:${t.id}`, priceTypeId: t.id } : null;
}
// Oddiy savdo: may the seller change this product's price for this buyer, and within what
// (null bounds = no limit)? null when the buyer's price type does not allow it.
export function priceEditRule(db, productId, buyer = {}) {
  const t = priceTypeFor(db, buyer);
  if (!t?.price_edit) return null;
  const it = db.prepare('SELECT price, on_sale, min_price, max_price FROM price_type_items WHERE price_type_id = ? AND product_id = ?').get(t.id, productId);
  return it?.on_sale && it.price != null ? { min: it.min_price ?? null, max: it.max_price ?? null } : null;
}
// every product's rule for a buyer: Map productId → { min, max }
export function priceEditRules(db, buyer = {}) {
  const t = priceTypeFor(db, buyer);
  if (!t?.price_edit) return new Map();
  return new Map(db.prepare('SELECT product_id, min_price, max_price FROM price_type_items WHERE price_type_id = ? AND on_sale = 1 AND price IS NOT NULL').all(t.id)
    .map((r) => [r.product_id, { min: r.min_price ?? null, max: r.max_price ?? null }]));
}
// Everything on sale for a buyer: Map productId → price.
export function pricesFor(db, buyer = {}) {
  if (buyer.customerId) return new Map(shopPriceRows(db, buyer.customerId).map((r) => [r.product_id, inRange(r, r.own ?? r.price)]));
  const t = priceTypeFor(db, buyer);
  if (!t) return new Map();
  return new Map(db.prepare('SELECT product_id, price FROM price_type_items WHERE price_type_id = ? AND on_sale = 1 AND price IS NOT NULL').all(t.id).map((r) => [r.product_id, r.price]));
}

// ---------------------------------------------------------------- 2-narx (agent → shop)
// The range always holds: a shop's price left outside a range changed later is moved to its edge.
const inRange = (r, v) => Math.max(r.min_price ?? 0, Math.min(r.max_price ?? Infinity, v));
const shopPriceRows = (db, customerId, productId = null) => db.prepare(`SELECT a.product_id, a.min_price, a.max_price, a.price, g.price AS agent_std, s.price AS own, s.updated_at, s.updated_by
  FROM agent_prices a LEFT JOIN shop_prices s ON s.product_id = a.product_id AND s.customer_id = ?
  LEFT JOIN agent_std_prices g ON g.product_id = a.product_id AND g.agent_id = (SELECT agent_id FROM customers WHERE id = ?)
  WHERE a.on_sale = 1 AND a.price IS NOT NULL ${productId ? 'AND a.product_id = ?' : ''}`).all(...(productId ? [customerId, customerId, productId] : [customerId, customerId]));
// the standard price a shop of this agent gets: the agent's own, else the company's
const stdOf = (r) => inRange(r, r.agent_std ?? r.price);
// The price for a shop now: the agent's own price for it, else the standard one.
export function shopPrice(db, productId, customerId) {
  const r = shopPriceRows(db, customerId, productId)[0];
  return r ? { price: inRange(r, r.own ?? stdOf(r)), scope: r.own != null ? 'shop' : r.agent_std != null ? 'agent' : 'p2' } : null;
}
// a price the agent told a shop earlier: still inside the product's range?
export const priceAllowed = (db, productId, v) => {
  const r = db.prepare('SELECT min_price, max_price FROM agent_prices WHERE product_id = ?').get(productId);
  return !!r && Math.abs(inRange(r, v) - v) < 0.005;
};
// What the agent app gets: no range.
export const hideRange = (list) => ({ ...list, products: list.products.map(({ min, max, company_standard, ...p }) => p) });
const rangeFail = (p, hide) => fail(hide ? `"${p.name}": bu narxni qo'yib bo'lmaydi` : `"${p.name}": narx ${p.min ?? 0} – ${p.max ?? '∞'} oralig'ida bo'lishi kerak`);
const outOfRange = (p, v) => (p.min != null && v < p.min) || (p.max != null && v > p.max);
// A shop's price list for its agent or the panel: the range, the standard price, the shop's
// own price (null = the standard is used), the price in force and the agent's 1-narx.
export function shopPriceList(db, customerId) {
  const shop = db.prepare('SELECT id, name, agent_id FROM customers WHERE id = ?').get(customerId);
  if (!shop) fail("Do'kon topilmadi");
  const p1 = shop.agent_id ? pricesFor(db, { agentId: shop.agent_id }) : new Map();
  const rows = new Map(shopPriceRows(db, customerId).map((r) => [r.product_id, r]));
  const products = priceableProducts(db).filter((p) => rows.has(p.id)).map((p) => {
    const r = rows.get(p.id);
    return { id: p.id, name: p.name, unit: p.unit, photo: p.photo, price1: p1.get(p.id) ?? null, min: r.min_price, max: r.max_price, standard: stdOf(r),
      company_standard: r.price, agent_standard: r.agent_std ?? null, own: r.own ?? null,
      price: inRange(r, r.own ?? stdOf(r)), updated_at: r.updated_at ?? null, updated_by: r.updated_by ?? null };
  });
  const log = db.prepare(`SELECT g.id, g.product_id, p.name AS product, g.old_price, g.new_price, g.at, g.by FROM price_log g JOIN products p ON p.id = g.product_id
    WHERE g.scope = 'shop' AND g.ref_id = ? ORDER BY g.id DESC LIMIT 100`).all(customerId);
  return { shop, products, log };
}
// items: [{ productId, price }] (price null = back to the standard one); standard: true = every
// product gets the standard price first, then the items are laid over it. hide: the agent's
// app — a price outside the range is refused without telling the range.
export function saveShopPrices(db, customerId, b, actor, { hide = false } = {}) {
  const cur = new Map(shopPriceList(db, customerId).products.map((p) => [p.id, p]));
  const want = new Map(b?.standard ? [...cur.values()].map((p) => [p.id, p.standard]) : []);
  for (const it of Array.isArray(b?.items) ? b.items : []) {
    const p = cur.get(Number(it?.productId));
    if (!p) fail("Mahsulot do'konlarga sotuvda emas");
    const v = it.price === '' || it.price == null ? null : Number(it.price);
    if (v != null && !(Number.isFinite(v) && v > 0)) fail(`"${p.name}": narx noto'g'ri`);
    if (v != null && outOfRange(p, v)) rangeFail(p, hide);
    want.set(p.id, v == null ? null : r2(v));
  }
  const at = new Date().toISOString();
  db.transaction(() => {
    for (const [pid, v] of want) {
      const p = cur.get(pid);
      if (v === p.own) continue;
      if (v == null) db.prepare('DELETE FROM shop_prices WHERE customer_id = ? AND product_id = ?').run(customerId, pid);
      else db.prepare(`INSERT INTO shop_prices (customer_id, product_id, price, updated_by) VALUES (?, ?, ?, ?)
        ON CONFLICT (customer_id, product_id) DO UPDATE SET price = excluded.price, updated_at = datetime('now'), updated_by = excluded.updated_by`).run(customerId, pid, v, actor ?? null);
      const now = v ?? inRange({ min_price: p.min, max_price: p.max }, p.standard);
      if (now !== p.price) db.prepare("INSERT INTO price_log (scope, ref_id, product_id, old_price, new_price, at, by) VALUES ('shop', ?, ?, ?, ?, ?, ?)").run(customerId, pid, p.price, now, at, actor ?? null);
    }
  })();
  return shopPriceList(db, customerId);
}

// The agent's own standard prices: for the agent and every shop of theirs with no price of its own.
export function agentStdList(db, agentId) {
  const a = db.prepare("SELECT u.id, u.name FROM users u WHERE u.id = ?").get(agentId);
  if (!a) fail('Agent topilmadi');
  const p1 = pricesFor(db, { agentId });
  const rows = new Map(db.prepare(`SELECT a.product_id, a.min_price, a.max_price, a.price, g.price AS agent_std, g.updated_at, g.updated_by FROM agent_prices a
    LEFT JOIN agent_std_prices g ON g.product_id = a.product_id AND g.agent_id = ? WHERE a.on_sale = 1 AND a.price IS NOT NULL`).all(agentId).map((r) => [r.product_id, r]));
  const products = priceableProducts(db).filter((p) => rows.has(p.id)).map((p) => {
    const r = rows.get(p.id);
    return { id: p.id, name: p.name, unit: p.unit, photo: p.photo, price1: p1.get(p.id) ?? null, min: r.min_price, max: r.max_price,
      company_standard: r.price, own: r.agent_std ?? null, standard: stdOf(r), updated_at: r.updated_at ?? null, updated_by: r.updated_by ?? null };
  });
  const log = db.prepare(`SELECT g.id, g.product_id, p.name AS product, g.old_price, g.new_price, g.at, g.by FROM agent_std_log g JOIN products p ON p.id = g.product_id
    WHERE g.agent_id = ? ORDER BY g.id DESC LIMIT 100`).all(agentId);
  return { agent: a, products, log };
}
// items: [{ productId, price }] (price null = back to the company's standard).
export function saveAgentStd(db, agentId, b, actor, { hide = false } = {}) {
  const cur = new Map(agentStdList(db, agentId).products.map((p) => [p.id, p]));
  const want = new Map();
  for (const it of Array.isArray(b?.items) ? b.items : []) {
    const p = cur.get(Number(it?.productId));
    if (!p) fail("Mahsulot do'konlarga sotuvda emas");
    const v = it.price === '' || it.price == null ? null : Number(it.price);
    if (v != null && !(Number.isFinite(v) && v > 0)) fail(`"${p.name}": narx noto'g'ri`);
    if (v != null && outOfRange(p, v)) rangeFail(p, hide);
    want.set(p.id, v == null ? null : r2(v));
  }
  const at = new Date().toISOString();
  db.transaction(() => {
    for (const [pid, v] of want) {
      const p = cur.get(pid);
      if (v === p.own) continue;
      if (v == null) db.prepare('DELETE FROM agent_std_prices WHERE agent_id = ? AND product_id = ?').run(agentId, pid);
      else db.prepare(`INSERT INTO agent_std_prices (agent_id, product_id, price, updated_by) VALUES (?, ?, ?, ?)
        ON CONFLICT (agent_id, product_id) DO UPDATE SET price = excluded.price, updated_at = datetime('now'), updated_by = excluded.updated_by`).run(agentId, pid, v, actor ?? null);
      const now = v ?? inRange({ min_price: p.min, max_price: p.max }, p.company_standard);
      if (now !== p.standard) db.prepare('INSERT INTO agent_std_log (agent_id, product_id, old_price, new_price, at, by) VALUES (?, ?, ?, ?, ?, ?)').run(agentId, pid, p.standard, now, at, actor ?? null);
    }
  })();
  return agentStdList(db, agentId);
}
export function listPrice2(db) {
  const rows = new Map(db.prepare('SELECT * FROM agent_prices').all().map((r) => [r.product_id, r]));
  const p1 = (() => { const t = db.prepare('SELECT * FROM price_types WHERE active = 1 ORDER BY sort, id').all().map(typeRow).find((x) => x.targets.includes('agents'));
    return t ? new Map(db.prepare('SELECT product_id, price FROM price_type_items WHERE price_type_id = ? AND on_sale = 1').all(t.id).map((r) => [r.product_id, r.price])) : new Map(); })();
  return priceableProducts(db).filter((p) => p.kind !== 'semi' || rows.has(p.id)).map((p) => {
    const r = rows.get(p.id);
    return { ...p, price1: p1.get(p.id) ?? null, min_price: r?.min_price ?? null, max_price: r?.max_price ?? null, price: r?.price ?? null, on_sale: !!r?.on_sale,
      updated_at: r?.updated_at ?? null, updated_by: r?.updated_by ?? null };
  });
}
export function savePrice2(db, items, actor) {
  const up = db.prepare(`INSERT INTO agent_prices (product_id, min_price, max_price, price, on_sale, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, datetime('now'), ?)
    ON CONFLICT (product_id) DO UPDATE SET min_price = excluded.min_price, max_price = excluded.max_price, price = excluded.price, on_sale = excluded.on_sale,
      updated_at = excluded.updated_at, updated_by = excluded.updated_by`);
  const num = (x) => (x === '' || x == null ? null : Number(x));
  db.transaction(() => {
    for (const it of Array.isArray(items) ? items : []) {
      const p = db.prepare("SELECT id, name FROM products WHERE id = ? AND kind <> 'milk'").get(Number(it.productId));
      if (!p) fail('Mahsulot topilmadi');
      const [mn, mx, pr] = [num(it.min), num(it.max), num(it.price)];
      for (const x of [mn, mx, pr]) if (x != null && !(Number.isFinite(x) && x >= 0)) fail(`"${p.name}": narx noto'g'ri`);
      if (mn != null && mx != null && mn > mx) fail(`"${p.name}": minimal narx maksimaldan katta`);
      if (pr != null && ((mn != null && pr < mn) || (mx != null && pr > mx))) fail(`"${p.name}": standart narx ${mn ?? 0}–${mx ?? '∞'} oralig'ida bo'lsin`);
      if (it.onSale && pr == null) fail(`"${p.name}": do'konlarga sotuvda — standart narxini kiriting`);
      up.run(p.id, mn, mx, pr, Number(!!it.onSale), actor ?? null);
    }
  })();
  return listPrice2(db);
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
// Once (2026-12-02): shop prices leave "Narxlar" — they become the 2-narx (recommended
// price, on sale) of "Agent → 2-narx"; price types keep only people.
export function migratePrice2(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get()) return;
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'price_types_v2'").get()) return;
  db.transaction(() => {
    const shopKey = (k) => k === 'shops' || /^(shop_type|c):\d+$/.test(k);
    const types = db.prepare('SELECT * FROM price_types ORDER BY sort, id').all().map(typeRow);
    const src = types.find((t) => t.targets.includes('shops')) ?? types.find((t) => t.targets.some(shopKey));
    if (src && !db.prepare('SELECT 1 FROM agent_prices').get()) {
      db.prepare(`INSERT INTO agent_prices (product_id, price, on_sale, updated_by) SELECT product_id, price, on_sale, 'migration' FROM price_type_items WHERE price_type_id = ?`).run(src.id);
    }
    for (const t of types) {
      if (!t.targets.some(shopKey)) continue;
      const left = t.targets.filter((k) => !shopKey(k));
      if (!left.length && t.target !== 'default') {
        db.prepare('DELETE FROM price_type_items WHERE price_type_id = ?').run(t.id);
        db.prepare('DELETE FROM price_types WHERE id = ?').run(t.id);
      } else db.prepare('UPDATE price_types SET targets = ? WHERE id = ?').run(JSON.stringify(left), t.id);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('price_types_v2', '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  })();
}
