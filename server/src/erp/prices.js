// Prices. Two kinds (docs/AGENT_ILOVA.md):
//
// 1) Price types ("Narxlar", Savdo) — prices for PEOPLE, by who buys from the company:
//    target 'layer'     — a group: agents ('agents' — only when an agent buys at the till),
//                         staff ('staff'), suppliers ('vendors'), households;
//    target 'customers' — chosen counterparties ("Kontragentlar"): a card ('cp:<id>') or
//                         one person / agent / staff / supplier / household
//                         ('p:' / 'a:' / 'u:' / 'v:' / 'h:<id>');
//    target 'default'   — "Tanlanmagan mijozlar": the till with no buyer, or a buyer on
//                         no list (e.g. created at the till just now).
//    Each product: a price and "Sotuvda mavjud" (only those are offered; then a price is
//    required). The buyer decides the type: their card by name → their groups (agent,
//    staff, supplier, household) → (the till) the default one.
//
// 2) The agents' prices ("Agent → Narxlar", agent_product_prices) — set for EACH agent apart:
//    the 1-narx (the company → the agent: loads, returns to the warehouse) and the 2-narx (the
//    agent → shops: standard price, minimum, maximum). Each has its own tick: without it the
//    product is not loaded (1-narx) / not sold, returned or ordered (2-narx). A shop pays its
//    agent's standard price until the agent sets a price for that shop (shop_prices, inside the
//    range). Orders hold no price: sales, returns and order sums use the price of that moment.
//    The agent never sees the range (the min and max are not sent to the agent app, and a
//    price outside it is refused with no numbers).
//
// What can be priced at all: finished goods always; any other kind (quyma, raw, containers,
// reprocessed) only with "Sotuvda mavjud" switched on in its product card (for_sale).
import { StockError } from './stock.js';
import { boxOf } from './box.js';
import { CP_ROLES, listCounterparties, priceKeysOf } from './counterparties.js';

export const PRICE_LAYERS = { agents: 'Agentlar (oddiy savdoda)', staff: 'Xodimlar', vendors: "Ta'minotchilar", households: 'Xonadonlar' };
export const PRICE_TARGETS = { layer: 'Turkum', customers: 'Tanlangan kontragentlar', default: 'Tanlanmagan mijozlar' };
const ROLE_LAYER = { agent: 'agents', staff: 'staff', vendor: 'vendors', household: 'households' };
const KEY_TABLE = { p: 'persons', a: 'users', u: 'users', v: 'vendors', h: 'suppliers', cp: 'counterparties' };
const fail = (m, d) => { throw new StockError(m, d); };
const r2 = (n) => Math.round(n * 100) / 100;
const J = (v) => { try { return JSON.parse(v); } catch { return []; } };

// Products a price can be set for: finished ones, or any other marked "Sotuvda mavjud".
const SELLABLE = "(p.kind = 'finished' OR p.for_sale = 1)";
// box: the Yashikdagi soni to offer (null when "Quti turi bilan ishlash" is off or none is set)
export const priceableProducts = (db) => { const bx = boxOf(db); return db.prepare(`SELECT id, name, unit, kind, photo, box_qty, category FROM products p
  WHERE active = 1 AND kind <> 'milk' AND has_variants = 0 AND ${SELLABLE} ORDER BY name`).all()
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
// buyer: { personId } (the till), { agentId } (their own 1-narx), { customerId } (a shop — 2-narx)
// or {} (the till, no buyer).
// (agentId here: only the once-migration of the old 1-narx)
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
  if (buyer.agentId) return agentPrice1(db, buyer.agentId, productId);
  const t = priceTypeFor(db, buyer);
  if (!t) return null;
  const it = db.prepare(`SELECT i.price, i.on_sale FROM price_type_items i JOIN products p ON p.id = i.product_id WHERE i.price_type_id = ? AND i.product_id = ? AND ${SELLABLE}`).get(t.id, productId);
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
  if (buyer.agentId) return agentPrices1(db, buyer.agentId);
  const t = priceTypeFor(db, buyer);
  if (!t) return new Map();
  return new Map(db.prepare(`SELECT i.product_id, i.price FROM price_type_items i JOIN products p ON p.id = i.product_id WHERE i.price_type_id = ? AND i.on_sale = 1 AND i.price IS NOT NULL AND ${SELLABLE}`).all(t.id).map((r) => [r.product_id, r.price]));
}

// ---------------------------------------------------------------- the agents' prices
// One row per agent and product: the 1-narx and the 2-narx (standard, min, max), each with its
// own tick. The range always holds: a shop's price left outside it is moved to its edge.
const inRange = (r, v) => Math.max(r.min_price ?? 0, Math.min(r.max_price ?? Infinity, v));
const shopPriceRows = (db, customerId, productId = null) => db.prepare(`SELECT a.product_id, a.min_price, a.max_price, a.price2 AS price, s.price AS own, s.updated_at, s.updated_by
  FROM customers c JOIN agent_product_prices a ON a.agent_id = c.agent_id JOIN products p ON p.id = a.product_id
  LEFT JOIN shop_prices s ON s.product_id = a.product_id AND s.customer_id = c.id
  WHERE c.id = ? AND a.on_sale2 = 1 AND a.price2 IS NOT NULL AND ${SELLABLE} ${productId ? 'AND a.product_id = ?' : ''}`).all(...(productId ? [customerId, productId] : [customerId]));
const agentPrice1 = (db, agentId, productId) => db.prepare(`SELECT a.price1 AS price FROM agent_product_prices a JOIN products p ON p.id = a.product_id
  WHERE a.agent_id = ? AND a.product_id = ? AND a.on_sale1 = 1 AND a.price1 IS NOT NULL AND ${SELLABLE}`).get(agentId, productId) ?? null;
const agentPrices1 = (db, agentId) => new Map(db.prepare(`SELECT a.product_id, a.price1 FROM agent_product_prices a JOIN products p ON p.id = a.product_id
  WHERE a.agent_id = ? AND a.on_sale1 = 1 AND a.price1 IS NOT NULL AND ${SELLABLE}`).all(agentId).map((r) => [r.product_id, r.price1]));
// The price for a shop now: the one its agent set for it, else the agent's standard.
export function shopPrice(db, productId, customerId) {
  const r = shopPriceRows(db, customerId, productId)[0];
  return r ? { price: inRange(r, r.own ?? r.price), scope: r.own != null ? 'shop' : 'agent' } : null;
}
// a price the agent told a shop earlier: still inside the agent's range?
export const priceAllowed = (db, customerId, productId, v) => {
  const r = shopPriceRows(db, customerId, productId)[0];
  return !!r && Math.abs(inRange(r, v) - v) < 0.005;
};
// What the agent app gets: no range.
export const hideRange = (list) => ({ ...list, products: list.products.map(({ min, max, ...p }) => p) });
const rangeFail = (p, hide) => fail(hide ? `"${p.name}": bu narxni qo'yib bo'lmaydi` : `"${p.name}": narx ${p.min ?? 0} – ${p.max ?? '∞'} oralig'ida bo'lishi kerak`);
const outOfRange = (p, v) => (p.min != null && v < p.min) || (p.max != null && v > p.max);
// A shop's price list: the range, the agent's standard price, the shop's own price (null = the
// standard is used), the price in force and the agent's 1-narx.
export function shopPriceList(db, customerId) {
  const shop = db.prepare('SELECT id, name, agent_id FROM customers WHERE id = ?').get(customerId);
  if (!shop) fail("Do'kon topilmadi");
  const p1 = shop.agent_id ? agentPrices1(db, shop.agent_id) : new Map();
  const rows = new Map(shopPriceRows(db, customerId).map((r) => [r.product_id, r]));
  const products = priceableProducts(db).filter((p) => rows.has(p.id)).map((p) => {
    const r = rows.get(p.id);
    return { id: p.id, name: p.name, unit: p.unit, photo: p.photo, price1: p1.get(p.id) ?? null, min: r.min_price, max: r.max_price, standard: inRange(r, r.price),
      own: r.own ?? null, price: inRange(r, r.own ?? r.price), updated_at: r.updated_at ?? null, updated_by: r.updated_by ?? null };
  });
  const log = db.prepare(`SELECT g.id, g.product_id, p.name AS product, g.old_price, g.new_price, g.at, g.by FROM price_log g JOIN products p ON p.id = g.product_id
    WHERE g.scope = 'shop' AND g.ref_id = ? ORDER BY g.id DESC LIMIT 100`).all(customerId);
  return { shop, products, log };
}
const logShop = (db, customerId, pid, old, now, actor) => db.prepare("INSERT INTO price_log (scope, ref_id, product_id, old_price, new_price, at, by) VALUES ('shop', ?, ?, ?, ?, ?, ?)")
  .run(customerId, pid, old, now, new Date().toISOString(), actor ?? null);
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
  db.transaction(() => {
    for (const [pid, v] of want) {
      const p = cur.get(pid);
      if (v === p.own) continue;
      if (v == null) db.prepare('DELETE FROM shop_prices WHERE customer_id = ? AND product_id = ?').run(customerId, pid);
      else db.prepare(`INSERT INTO shop_prices (customer_id, product_id, price, updated_by) VALUES (?, ?, ?, ?)
        ON CONFLICT (customer_id, product_id) DO UPDATE SET price = excluded.price, updated_at = datetime('now'), updated_by = excluded.updated_by`).run(customerId, pid, v, actor ?? null);
      const now = v ?? p.standard;
      if (now !== p.price) logShop(db, customerId, pid, p.price, now, actor);
    }
  })();
  return shopPriceList(db, customerId);
}
// A shop passed to another agent: prices the old agent set for it go, the new agent's standard
// is its price. Runs fn (the change itself) between.
export function changingShopAgent(db, customerId, actor, fn) {
  const before = pricesFor(db, { customerId });
  const r = fn();
  db.prepare('DELETE FROM shop_prices WHERE customer_id = ?').run(customerId);
  const now = pricesFor(db, { customerId });
  for (const [pid, v] of now) if (before.has(pid) && before.get(pid) !== v) logShop(db, customerId, pid, before.get(pid), v, actor);
  return r;
}

const agentRow = (db, agentId) => db.prepare('SELECT u.id, COALESCE(u.name, u.login) AS name FROM users u WHERE u.id = ?').get(agentId) ?? fail('Agent topilmadi');
const stdLog = (db, agentId) => db.prepare(`SELECT g.id, g.product_id, p.name AS product, g.old_price, g.new_price, g.at, g.by FROM agent_std_log g JOIN products p ON p.id = g.product_id
    WHERE g.agent_id = ? ORDER BY g.id DESC LIMIT 100`).all(agentId);
// The panel's page: every product that can be sold, with everything set for this agent.
export function agentPriceList(db, agentId) {
  const agent = agentRow(db, agentId);
  const rows = new Map(db.prepare('SELECT * FROM agent_product_prices WHERE agent_id = ?').all(agentId).map((r) => [r.product_id, r]));
  const products = priceableProducts(db).map((p) => {
    const r = rows.get(p.id);
    return { id: p.id, name: p.name, unit: p.unit, kind: p.kind, photo: p.photo, price1: r?.price1 ?? null, on_sale1: !!r?.on_sale1,
      min: r?.min_price ?? null, max: r?.max_price ?? null, price2: r?.price2 ?? null, on_sale2: !!r?.on_sale2, updated_at: r?.updated_at ?? null, updated_by: r?.updated_by ?? null };
  });
  return { agent, products, log: stdLog(db, agentId) };
}
// items: [{ productId, price1, onSale1, min, max, price2, onSale2 }] — a field left out stays.
export function saveAgentPrices(db, agentId, b, actor) {
  const cur = new Map(agentPriceList(db, agentId).products.map((p) => [p.id, p]));
  const at = new Date().toISOString();
  const up = db.prepare(`INSERT INTO agent_product_prices (agent_id, product_id, price1, on_sale1, min_price, max_price, price2, on_sale2, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)
    ON CONFLICT (agent_id, product_id) DO UPDATE SET price1 = excluded.price1, on_sale1 = excluded.on_sale1, min_price = excluded.min_price, max_price = excluded.max_price,
      price2 = excluded.price2, on_sale2 = excluded.on_sale2, updated_at = excluded.updated_at, updated_by = excluded.updated_by`);
  db.transaction(() => {
    for (const it of Array.isArray(b?.items) ? b.items : []) {
      const p = cur.get(Number(it?.productId));
      if (!p) fail(`"${db.prepare('SELECT name FROM products WHERE id = ?').get(Number(it?.productId))?.name ?? 'Mahsulot'}" sotuvda mavjud emas (Ombor → Mahsulotlar)`);
      const num = (v, old) => {
        if (v === undefined) return old;
        if (v === '' || v === null) return null;
        const n = Number(v);
        if (!(Number.isFinite(n) && n >= 0)) fail(`"${p.name}": narx noto'g'ri`);
        return r2(n);
      };
      const flag = (v, old) => (v === undefined ? old : !!v);
      const x = { price1: num(it.price1, p.price1), on1: flag(it.onSale1, p.on_sale1), min: num(it.min, p.min), max: num(it.max, p.max), price2: num(it.price2, p.price2), on2: flag(it.onSale2, p.on_sale2) };
      if (x.on1 && x.price1 == null) fail(`"${p.name}": 1-narx sotuvda mavjud — narxini kiriting`);
      if (x.on2 && x.price2 == null) fail(`"${p.name}": 2-narx sotuvda mavjud — standart narxini kiriting`);
      if (x.min != null && x.max != null && x.min > x.max) fail(`"${p.name}": min narx max narxdan katta`);
      if (x.price2 != null && outOfRange(x, x.price2)) fail(`"${p.name}": standart narx ${x.min ?? 0} – ${x.max ?? '∞'} oralig'ida bo'lsin`);
      if (x.price1 === p.price1 && x.on1 === p.on_sale1 && x.min === p.min && x.max === p.max && x.price2 === p.price2 && x.on2 === p.on_sale2) continue;
      up.run(agentId, p.id, x.price1, Number(x.on1), x.min, x.max, x.price2, Number(x.on2), actor ?? null);
      const [a, z] = [p.on_sale2 ? p.price2 : null, x.on2 ? x.price2 : null];
      if (a !== z) db.prepare('INSERT INTO agent_std_log (agent_id, product_id, old_price, new_price, at, by) VALUES (?, ?, ?, ?, ?, ?)').run(agentId, p.id, a, z, at, actor ?? null);
    }
  })();
  return agentPriceList(db, agentId);
}

// The agent's own view: what they may sell to shops, at which standard price, and its 1-narx.
export function agentStdList(db, agentId) {
  const l = agentPriceList(db, agentId);
  return { agent: l.agent, log: l.log, products: l.products.filter((p) => p.on_sale2 && p.price2 != null).map((p) => ({ id: p.id, name: p.name, unit: p.unit, photo: p.photo,
    price1: p.on_sale1 ? p.price1 : null, min: p.min, max: p.max, standard: p.price2, updated_at: p.updated_at, updated_by: p.updated_by })) };
}
// The agent changes their standard price in the app: [{ productId, price }], inside the range.
export function saveAgentStd(db, agentId, b, actor, { hide = false } = {}) {
  const cur = new Map(agentStdList(db, agentId).products.map((p) => [p.id, p]));
  const items = (Array.isArray(b?.items) ? b.items : []).map((it) => {
    const p = cur.get(Number(it?.productId));
    if (!p) fail("Mahsulot do'konlarga sotuvda emas");
    const v = Number(it.price);
    if (!(Number.isFinite(v) && v > 0)) fail(`"${p.name}": narx noto'g'ri`);
    if (outOfRange(p, v)) rangeFail(p, hide);
    return { productId: p.id, price2: v };
  });
  saveAgentPrices(db, agentId, { items }, actor);
  return agentStdList(db, agentId);
}

const once = (db, key, fn) => {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get() || db.prepare('SELECT 1 FROM settings WHERE key = ?').get(key)) return;
  db.transaction(() => { fn(); db.prepare("INSERT INTO settings (key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key); })();
};
// Once (2026-12-19): only finished goods are priced by themselves; of the semi-finished and
// reprocessed ones exactly those on sale at this moment keep "Sotuvda mavjud".
export function migrateForSale(db) {
  once(db, 'for_sale_v1', () => db.prepare(`UPDATE products SET for_sale = (
      EXISTS (SELECT 1 FROM price_type_items i JOIN price_types t ON t.id = i.price_type_id WHERE i.product_id = products.id AND t.active = 1 AND i.on_sale = 1 AND i.price IS NOT NULL)
      OR EXISTS (SELECT 1 FROM agent_prices a WHERE a.product_id = products.id AND a.on_sale = 1 AND a.price IS NOT NULL))
    WHERE kind IN ('semi', 'recycled') OR (kind NOT IN ('finished', 'milk') AND for_sale = 0)`).run());
}
// Once (2026-12-19): every agent gets prices of their own: the 1-narx they had by the price
// types, the 2-narx they had (the company's range, their own standard or the company's).
export function migrateAgentPrices(db, agents) {
  once(db, 'agent_prices_v3', () => {
    const p2 = new Map(db.prepare('SELECT * FROM agent_prices').all().map((r) => [r.product_id, r]));
    const ins = db.prepare(`INSERT OR IGNORE INTO agent_product_prices (agent_id, product_id, price1, on_sale1, min_price, max_price, price2, on_sale2, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'migration')`);
    for (const agentId of agents) {
      const t = priceTypeFor(db, { agentId });
      const p1 = new Map(t ? db.prepare('SELECT product_id, price, on_sale FROM price_type_items WHERE price_type_id = ? AND price IS NOT NULL').all(t.id).map((r) => [r.product_id, r]) : []);
      const std = new Map(db.prepare('SELECT product_id, price FROM agent_std_prices WHERE agent_id = ?').all(agentId).map((r) => [r.product_id, r.price]));
      for (const pid of new Set([...p1.keys(), ...p2.keys()])) {
        const a = p1.get(pid); const z = p2.get(pid);
        const std2 = std.get(pid) ?? z?.price ?? null;
        ins.run(agentId, pid, a?.price ?? null, Number(!!a?.on_sale), z?.min_price ?? null, z?.max_price ?? null, std2 == null ? null : inRange(z ?? {}, std2), Number(!!z?.on_sale && std2 != null));
      }
    }
  });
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
