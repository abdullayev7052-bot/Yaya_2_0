// Sales (stage 11, part 11.1): the base the agents work on — shops (customers)
// and their types, vehicles (each one a warehouse), agents with their cashboxes,
// selling prices, and the sales settings. Orders, loading, visits and the evening
// return come in 11.2-11.5 (docs/STAGE11.md).
import ExcelJS from 'exceljs';
import { agentCrates } from './crates.js';
import { permsOf } from '../permissions.js';
import { getSetting, setSetting } from '../settings.js';
import { StockError } from './stock.js';
import { changingShopAgent, dropPriceTarget, pricesFor } from './prices.js';
import { agentOverall } from './counterparties.js';
import { vehicleHolds } from './agentacc.js';
import { ImageError, checkPhoto, setPhoto } from '../images.js';
import { logShop, shopSnap, whoOf } from './shoplog.js';
import { invTypeByName, saveInvType, setShopInv } from './shopinv.js';


const str = (v, max = 200) => (v == null ? null : String(v).trim().slice(0, max) || null);
const numOrNull = (v) => (v === '' || v == null ? null : Number.isFinite(Number(v)) ? Number(v) : NaN);
const r2 = (n) => Math.round(n * 100) / 100;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s ?? ''));
const fail = (msg) => { throw new StockError(msg); };
const userName = (db, id) => (id ? db.prepare('SELECT COALESCE(name, login) n FROM users WHERE id = ?').get(id)?.n ?? null : null);

// ---------------------------------------------------------------- settings
// next_order_days: the next visit (and order date) is this many days on;
// min_visit_days: visits are never closer than this; orders_to_plan: orders make
// the production plan; plan_offset_days: produce this many days before delivery;
// order_lock_hours: an order can be changed until this many hours before the
// start of its production day.
export const SALES_SETTINGS = {
  next_order_days: { def: 3, min: 1, max: 30, label: "Keyingi buyurtma muddati (kun)" },
  min_visit_days: { def: 3, min: 1, max: 30, label: "Tashriflar orasi kamida (kun)" },
  orders_to_plan: { def: 1, min: 0, max: 1, label: 'Buyurtmalar ishlab chiqarish rejasiga aylansin' },
  plan_offset_days: { def: 1, min: 0, max: 7, label: 'Reja yetkazishdan necha kun oldin (kun)' },
  crate_price: { def: 0, min: 0, max: 10000000, label: "Savat narxi (faqat agent savatni hisobdan chiqarganda qarziga qo'shiladi)" },
  order_lock_hours: { def: 2, min: 0, max: 72, label: "Buyurtmani ishlab chiqarish kunidan necha soat oldingacha o'zgartirish mumkin" },
  // the next order's suggestion: pale numbers in the agent app; off until the panel switches it on
  suggest_on: { def: 0, min: 0, max: 1, label: "Buyurtma tavsiyasi: agent buyurtma yozayotganda xira raqam bo'lib ko'rinsin" },
  suggest_visits: { def: 2, min: 1, max: 4, label: 'Tavsiya oxirgi nechta tashrif sotuvidan hisoblanadi (1–4)' },
  // 80 mm receipts of a load (shops' and the agent's); off: no print buttons, nothing prints itself
  load_receipts: { def: 1, min: 0, max: 1, label: "Agentga yuklamada chek chiqarish" },
  // a shop an agent adds in the app: waits for the panel's word before it can be traded with
  shop_approval: { def: 0, min: 0, max: 1, label: "Agent qo'shgan yangi do'kon rahbar tasdig'idan o'tsin" },
  shop_phone_required: { def: 0, min: 0, max: 1, label: "Agent yangi do'kon qo'shganda telefon raqami majburiy" },
  // Quti turi bilan ishlash: quantities as "yashik + dona" where the card has a box size (erp/box.js)
  box_mode: { def: 0, min: 0, max: 1, label: 'Quti (yashik) turi bilan ishlash' },
};
export function salesSettings(db) {
  return Object.fromEntries(Object.entries(SALES_SETTINGS).map(([k, d]) => {
    const v = getSetting(db, `sales_${k}`);
    return [k, v == null || v === '' ? d.def : Number(v)];
  }));
}
export function saveSalesSettings(db, b) {
  for (const [k, d] of Object.entries(SALES_SETTINGS)) {
    if (b?.[k] === undefined) continue;
    const v = Number(b[k]);
    if (!Number.isInteger(v) || v < d.min || v > d.max) fail(`${d.label}: ${d.min}–${d.max} oralig'ida butun son`);
    setSetting(db, `sales_${k}`, v);
  }
  const s = salesSettings(db);
  if (s.next_order_days < s.min_visit_days) {
    setSetting(db, 'sales_next_order_days', s.min_visit_days);
  }
  return salesSettings(db);
}

// ---------------------------------------------------------------- agents
// An agent is anyone whose role gives "sales.agent".
export function isAgent(db, userId) {
  const u = db.prepare('SELECT id, role_id, active FROM users WHERE id = ?').get(userId);
  return !!u && permsOf(db, u.id).has('sales.agent');
}
export function agentIds(db) {
  return db.prepare('SELECT id, role_id FROM users WHERE active = 1').all().filter((u) => permsOf(db, u.id).has('sales.agent')).map((u) => u.id);
}
const cashBalance = (db, id) => r2(db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ?').get(id).a);
// Every agent has a cashbox of their own (naqd from shops lands there).
export function ensureAgentCashbox(db, userId) {
  const have = db.prepare("SELECT id FROM cashboxes WHERE kind = 'agent' AND user_id = ? ORDER BY active DESC, id LIMIT 1").get(userId);
  if (have) { db.prepare('UPDATE cashboxes SET active = 1 WHERE id = ?').run(have.id); return have.id; }
  const id = Number(db.prepare("INSERT INTO cashboxes (name, kind, user_id) VALUES (?, 'agent', ?)").run(`${userName(db, userId)} — agent kassasi`, userId).lastInsertRowid);
  db.prepare('INSERT OR IGNORE INTO cashbox_keepers (cashbox_id, user_id) VALUES (?, ?)').run(id, userId);
  return id;
}
export function listAgents(db) {
  return agentIds(db).map((id) => {
    const u = db.prepare('SELECT id, login, COALESCE(name, login) AS name, phone, cp_id, COALESCE(no_login, 0) AS no_login FROM users WHERE id = ?').get(id);
    const cb = ensureAgentCashbox(db, id);
    const v = db.prepare('SELECT id, name, plate FROM vehicles WHERE agent_id = ? AND active = 1').get(id);
    return { ...u, vehicle: v ?? null, cashbox_id: cb, cash: cashBalance(db, cb),
      // everything between them and the company as one counterparty: goods at the 1-narx, what they
      // buy at the till, payments, set balances (+ = they owe)
      balance: agentOverall(db, id),
      shops: db.prepare('SELECT COUNT(*) n FROM customers WHERE agent_id = ? AND active = 1').get(id).n, crates: agentCrates(db, id) };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

// What an agent may do in the Agent app (apart from the staff's permissions). The ordinary
// four actions are open at the start and are switched off later, agent by agent.
export const AGENT_RULES = {
  sale: { def: 1, label: 'Oddiy sotuv (marshrutdan tashqari)' },
  return: { def: 1, label: 'Oddiy qaytarish (limitsiz)' },
  order: { def: 1, label: 'Oddiy buyurtma' },
  payment: { def: 1, label: "Oddiy to'lov" },
  expense: { def: 1, label: "Xarajat yozish (yoqilg'i va boshqa)" },
  profit_take: { def: 1, label: "Foydani olish (o'z kassasidan)" },
  order_date: { def: 0, label: "Buyurtma sanasini keyinroqqa o'tkazish" },
  order_early: { def: 0, label: "Buyurtma sanasini avvalroqqa o'zgartirish (eng erta ertaga)" },
  // both on = exactly the suggestion; they matter only while the suggestion is switched on
  suggest_min: { def: 0, label: "Buyurtmani tavsiyadan kam yoza olmaydi" },
  suggest_max: { def: 0, label: "Buyurtmani tavsiyadan ko'p yoza olmaydi" },
  order_edit: { def: 1, label: "Buyurtmani o'zgartirish (muddatigacha)" },
  order_cancel: { def: 1, label: 'Buyurtmani bekor qilish (muddatigacha)' },
  visit_cancel: { def: 0, label: 'Yakunlangan tashrifni bekor qilish' },
  sale_cancel: { def: 0, label: 'Sotuvni bekor qilish' },
  return_cancel: { def: 0, label: 'Qaytarishni bekor qilish' },
  payment_cancel: { def: 0, label: "To'lovni bekor qilish" },
  shop_add: { def: 1, label: "Yangi do'kon qo'shish" },
  shop_phone: { def: 1, label: "Do'kon nomi, rasmi, telefoni va egasini o'zgartirish" },
  shop_place: { def: 1, label: "Do'kon manzili va joylashuvini belgilash" },
  shop_lock: { def: 0, label: "Do'kon telefoni va joylashuvini o'zgartira olmaydi" },
  shop_price: { def: 1, label: "Do'kon narxlarini o'zgartirish (o'z standart narxi ham)" },
};
const permsFrom = (s) => {
  let v = {}; try { v = JSON.parse(s || '{}') ?? {}; } catch { v = {}; }
  return Object.fromEntries(Object.entries(AGENT_RULES).map(([k, d]) => [k, v[k] === undefined ? !!d.def : !!v[k]]));
};
export const agentMay = (db, userId, perm) => agentSettings(db, userId).perms[perm];

// Per-agent rules: credit limit (warns the admin only) and the shop return limit on / off.
export function agentSettings(db, userId) {
  const r = db.prepare('SELECT * FROM agent_settings WHERE user_id = ?').get(userId);
  return { credit_limit: r?.credit_limit ?? null, return_limit_off: !!r?.return_limit_off, perms: permsFrom(r?.perms), updated_at: r?.updated_at ?? null, updated_by: r?.updated_by ?? null };
}
export function saveAgentSettings(db, userId, b, actor) {
  if (!isAgent(db, userId)) fail('Bu xodim agent emas');
  const cur = agentSettings(db, userId);
  const credit = b.creditLimit === undefined ? cur.credit_limit : b.creditLimit === '' || b.creditLimit == null ? null : Number(b.creditLimit);
  if (credit != null && !(Number.isFinite(credit) && credit >= 0)) fail("Qarz limiti noto'g'ri");
  const off = b.returnLimitOff === undefined ? cur.return_limit_off : !!b.returnLimitOff;
  const perms = { ...cur.perms };
  for (const k of Object.keys(AGENT_RULES)) if (b.perms?.[k] !== undefined) perms[k] = !!b.perms[k];
  db.prepare(`INSERT INTO agent_settings (user_id, credit_limit, return_limit_off, perms, updated_at, updated_by) VALUES (?, ?, ?, ?, datetime('now'), ?)
    ON CONFLICT (user_id) DO UPDATE SET credit_limit = excluded.credit_limit, return_limit_off = excluded.return_limit_off, perms = excluded.perms, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
    .run(userId, credit, Number(off), JSON.stringify(perms), actor ?? null);
  return agentSettings(db, userId);
}

// ---------------------------------------------------------------- vehicles
export function listVehicles(db) {
  return db.prepare(`SELECT v.*, COALESCE(u.name, u.login) AS agent, w.name AS warehouse,
      (SELECT COALESCE(ROUND(SUM(m.qty), 3), 0) FROM stock_moves m WHERE m.warehouse_id = v.warehouse_id) AS stock_qty
    FROM vehicles v LEFT JOIN users u ON u.id = v.agent_id LEFT JOIN warehouses w ON w.id = v.warehouse_id ORDER BY v.active DESC, v.name`).all()
    .map((v) => ({ ...v, history: db.prepare(`SELECT h.from_at, h.to_at, h.set_by, COALESCE(u.name, u.login) AS agent FROM vehicle_agents h JOIN users u ON u.id = h.user_id
      WHERE h.vehicle_id = ? ORDER BY h.from_at DESC, h.id DESC LIMIT 20`).all(v.id) }));
}
const stockIn = (db, whId) => db.prepare('SELECT COALESCE(SUM(qty), 0) q FROM stock_moves WHERE warehouse_id = ?').get(whId).q;
export function saveVehicle(db, id, b, actor) {
  const v = id ? db.prepare('SELECT * FROM vehicles WHERE id = ?').get(id) : null;
  if (id && !v) fail('Mashina topilmadi');
  const name = str(b.name ?? v?.name, 80);
  if (!name) fail('Nomi shart');
  if (db.prepare('SELECT 1 FROM vehicles WHERE lower(name) = lower(?) AND id <> ?').get(name, id ?? 0)) fail('Bunday nomli mashina bor');
  const plate = b.plate === undefined ? v?.plate : str(b.plate, 20)?.toUpperCase() ?? null;
  const note = b.note === undefined ? v?.note : str(b.note, 300);
  const active = b.active === undefined ? (v?.active ?? 1) : Number(!!b.active);
  return db.transaction(() => {
    let vid = id;
    if (v) {
      if (!active && v.active && Math.abs(stockIn(db, v.warehouse_id)) > 1e-6) fail("Mashinada mahsulot bor — avval omborga qaytaring");
      db.prepare('UPDATE vehicles SET name = ?, plate = ?, note = ?, active = ? WHERE id = ?').run(name, plate, note, active, id);
      db.prepare('UPDATE warehouses SET name = ?, active = ? WHERE id = ?').run(`Mashina: ${name}`, active, v.warehouse_id);
      if (!active && v.agent_id) setVehicleAgent(db, id, null, actor);
    } else {
      const wh = Number(db.prepare("INSERT INTO warehouses (name, kind, allow_negative, warn_negative) VALUES (?, 'vehicle', 0, 1)").run(`Mashina: ${name}`).lastInsertRowid);
      vid = Number(db.prepare('INSERT INTO vehicles (name, plate, warehouse_id, note) VALUES (?, ?, ?, ?)').run(name, plate, wh, note).lastInsertRowid);
    }
    if (b.agentId !== undefined) setVehicleAgent(db, vid, b.agentId ? Number(b.agentId) : null, actor);
    return vid;
  })();
}
// One vehicle — one agent at a time, and one agent — one vehicle: giving the
// vehicle to an agent takes it from its previous agent and takes the agent off
// any other vehicle. The agent becomes the keeper of the vehicle's warehouse.
export function setVehicleAgent(db, vehicleId, userId, actor) {
  const v = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(vehicleId);
  if (!v) fail('Mashina topilmadi');
  if (userId && !isAgent(db, userId)) fail('Bu xodim agent emas (rolida "Agent" ruxsati yo\'q)');
  if (userId && !v.active) fail("Mashina o'chirilgan");
  if ((v.agent_id ?? null) === (userId ?? null)) return;
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const close = (vid) => {
    // the goods are on the account of the agent who loaded them
    const cur = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(vid);
    if (cur.agent_id && vehicleHolds(db, cur)) fail(`"${cur.name}": mashinada yoki yo'lda mahsulot bor — avval omborga qaytarilsin`);
    db.prepare('UPDATE vehicle_agents SET to_at = ? WHERE vehicle_id = ? AND to_at IS NULL').run(now, vid);
    const w = db.prepare('SELECT warehouse_id FROM vehicles WHERE id = ?').get(vid).warehouse_id;
    db.prepare('DELETE FROM warehouse_keepers WHERE warehouse_id = ?').run(w);
    db.prepare('UPDATE vehicles SET agent_id = NULL WHERE id = ?').run(vid);
  };
  db.transaction(() => {
    close(v.id);
    if (!userId) return;
    for (const o of db.prepare('SELECT id FROM vehicles WHERE agent_id = ? AND id <> ?').all(userId, v.id)) close(o.id);
    db.prepare('UPDATE vehicles SET agent_id = ? WHERE id = ?').run(userId, v.id);
    db.prepare('INSERT INTO vehicle_agents (vehicle_id, user_id, from_at, set_by) VALUES (?, ?, ?, ?)').run(v.id, userId, now, actor ?? null);
    db.prepare('INSERT OR IGNORE INTO warehouse_keepers (warehouse_id, user_id) VALUES (?, ?)').run(v.warehouse_id, userId);
    ensureAgentCashbox(db, userId);
  })();
}

// ---------------------------------------------------------------- shop types
export function listShopTypes(db) {
  return db.prepare('SELECT t.*, (SELECT COUNT(*) FROM customers c WHERE c.type_id = t.id) AS shops FROM customer_types t ORDER BY t.active DESC, t.sort, t.name').all();
}
export function saveShopType(db, id, b) {
  const t = id ? db.prepare('SELECT * FROM customer_types WHERE id = ?').get(id) : null;
  if (id && !t) fail('Topilmadi');
  const name = str(b.name ?? t?.name, 60);
  if (!name) fail('Nomi shart');
  if (db.prepare('SELECT 1 FROM customer_types WHERE lower(name) = lower(?) AND id <> ?').get(name, id ?? 0)) fail('Bunday tur bor');
  const active = b.active === undefined ? (t?.active ?? 1) : Number(!!b.active);
  if (t) { db.prepare('UPDATE customer_types SET name = ?, active = ? WHERE id = ?').run(name, active, id); return id; }
  return Number(db.prepare('INSERT INTO customer_types (name, sort) VALUES (?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM customer_types))').run(name).lastInsertRowid);
}
export function deleteShopType(db, id) {
  if (db.prepare('SELECT 1 FROM customers WHERE type_id = ?').get(id)) fail("Bu turdagi do'konlar bor — avval ularni boshqa turga o'tkazing");
  db.transaction(() => {
    dropPriceTarget(db, `shop_type:${id}`);
    db.prepare('DELETE FROM customer_types WHERE id = ?').run(id);
  })();
}

// ---------------------------------------------------------------- shops
const ensureRegion = (db, name) => {
  const n = name ? String(name).trim() : '';
  if (!n) return null;
  const ex = db.prepare('SELECT name FROM regions WHERE lower(name) = lower(?)').get(n);
  if (ex) return ex.name;
  db.prepare('INSERT INTO regions (name, sort) VALUES (?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM regions))').run(n);
  return n;
};
export const shopBalance = (db, id) => r2((db.prepare('SELECT opening_balance FROM customers WHERE id = ?').get(id)?.opening_balance ?? 0)
  + db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM party_entries WHERE party_type = 'customer' AND party_id = ?").get(id).a);
export function listShops(db, { q, agentId, typeId, region, all, waiting, inv } = {}) {
  const where = []; const args = [];
  // inventory: 'yes' / 'no' / a type's id
  if (inv === 'yes') where.push('c.inv_type_id IS NOT NULL'); else if (inv === 'no') where.push('c.inv_type_id IS NULL'); else if (Number(inv)) { where.push('c.inv_type_id = ?'); args.push(Number(inv)); }
  if (waiting) where.push("c.approval = 'waiting'");
  else if (!all) where.push('c.active = 1');
  if (agentId === 'none') where.push('c.agent_id IS NULL');
  else if (agentId) { where.push('c.agent_id = ?'); args.push(Number(agentId)); }
  if (typeId) { where.push('c.type_id = ?'); args.push(Number(typeId)); }
  if (region) { where.push('c.region = ?'); args.push(region); }
  if (q) { where.push("(c.name LIKE ? OR c.owner LIKE ? OR c.phone LIKE ? OR c.address LIKE ? OR c.code LIKE ?)"); args.push(...Array(5).fill(`%${q}%`)); }
  return db.prepare(`SELECT c.*, t.name AS type_name, COALESCE(u.name, u.login) AS agent_name, (SELECT name FROM inv_types i WHERE i.id = c.inv_type_id) AS inv_type,
      (SELECT COUNT(*) FROM shop_stops s WHERE s.customer_id = c.id AND s.status = 'waiting') AS stop_waiting,
      ROUND(c.opening_balance + COALESCE((SELECT SUM(amount) FROM party_entries p WHERE p.party_type = 'customer' AND p.party_id = c.id), 0), 2) AS balance
    FROM customers c LEFT JOIN customer_types t ON t.id = c.type_id LEFT JOIN users u ON u.id = c.agent_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.active DESC, c.name`).all(...args);
}
export const shopRegions = (db) => db.prepare('SELECT name FROM regions WHERE active = 1 ORDER BY sort, name').all().map((r) => r.name);
function shopFields(db, b, cur) {
  const pick = (k, f) => (b[k] === undefined ? cur?.[f] ?? null : b[k]);
  const name = str(pick('name', 'name'), 120);
  if (!name) fail("Do'kon nomi shart");
  const typeId = pick('typeId', 'type_id') ? Number(pick('typeId', 'type_id')) : null;
  if (typeId && !db.prepare('SELECT 1 FROM customer_types WHERE id = ?').get(typeId)) fail("Do'kon turi topilmadi");
  const agentId = pick('agentId', 'agent_id') ? Number(pick('agentId', 'agent_id')) : null;
  if (agentId && agentId !== cur?.agent_id && !isAgent(db, agentId)) fail('Tanlangan xodim agent emas');
  const nextVisit = str(pick('nextVisit', 'next_visit'), 10);
  if (nextVisit && !isDate(nextVisit)) fail('Keyingi tashrif sanasi noto\'g\'ri (YYYY-MM-DD)');
  const lat = numOrNull(pick('lat', 'lat')); const lng = numOrNull(pick('lng', 'lng'));
  if (Number.isNaN(lat) || Number.isNaN(lng) || (lat != null && Math.abs(lat) > 90) || (lng != null && Math.abs(lng) > 180)) fail('Joylashuv noto\'g\'ri');
  const creditLimit = numOrNull(pick('creditLimit', 'credit_limit'));
  if (Number.isNaN(creditLimit) || creditLimit < 0) fail('Qarz limiti noto\'g\'ri');
  const opening = b.openingBalance === undefined ? cur?.opening_balance ?? 0 : Number(b.openingBalance || 0);
  if (!Number.isFinite(opening)) fail("Boshlang'ich qarz noto'g'ri");
  const code = str(pick('code', 'code'), 40);
  if (code && db.prepare('SELECT 1 FROM customers WHERE code = ? AND id <> ?').get(code, cur?.id ?? 0)) fail(`"${code}" kodli do'kon bor`);
  return {
    name, code, typeId, agentId, nextVisit, lat, lng, creditLimit, opening,
    owner: str(pick('owner', 'owner'), 120), phone: str(pick('phone', 'phone'), 30)?.replace(/[^\d+]/g, '') || null,
    address: str(pick('address', 'address'), 250), region: ensureRegion(db, str(pick('region', 'region'), 80)), note: str(pick('note', 'note'), 500),
    active: b.active === undefined ? (cur?.active ?? 1) : Number(!!b.active),
  };
}
// The shop's photo: undefined = unchanged, null = removed, a data: URL = replaced.
const photoOk = (b) => { try { checkPhoto(b?.photo); } catch (e) { if (e instanceof ImageError) fail(e.message); throw e; } };
const putPhoto = (db, id, b) => { try { setPhoto(db, 'customers', id, b?.photo); } catch (e) { if (e instanceof ImageError) fail(e.message); throw e; } };
// who: { id, role } of an agent or a supervisor (default: the panel's user, from the actor); every
// save is written into the journal of shop data (shoplog.js)
export const saveShop = (db, id, b, actor = null, who = null) => {
  photoOk(b);
  return db.transaction(() => {
    const before = id ? shopSnap(db, id) : null;
    const sid = saveShopRow(db, id, b, actor);
    putPhoto(db, sid, b);
    const after = shopSnap(db, sid);
    const same = after.phone && after.phone !== before?.phone ? phoneTaken(db, after.phone, sid) : null;
    logShop(db, before, sid, whoOf(db, who, actor), { dup: same ? `Telefoni "${same.name}" bilan bir xil` : null });
    return sid;
  })();
};
const NO_AGENT = "Do'kon agentsiz qolmaydi: boshqa agentni tanlang";
// The balance is between the shop and this very agent: while there is one, the agent stays.
function agentCanChange(db, shop) {
  if (!shop.agent_id) return;
  const bal = shopBalance(db, shop.id);
  if (Math.abs(bal) >= 0.01) fail(`"${shop.name}": balansi ${bal} so'm (${userName(db, shop.agent_id)} bilan). Balans 0 bo'lmaguncha agentini almashtirib bo'lmaydi`);
}
function saveShopRow(db, id, b, actor) {
  const cur = id ? db.prepare('SELECT * FROM customers WHERE id = ?').get(id) : null;
  if (id && !cur) fail("Do'kon topilmadi");
  const f = shopFields(db, b ?? {}, cur);
  // a shop always has its agent (2026-12-28): a new one is not opened without, and it is never left without one
  if (!cur && !f.agentId) fail("Agentni tanlang: agentsiz do'kon ochilmaydi");
  if (cur?.agent_id && !f.agentId) { agentCanChange(db, cur); fail(NO_AGENT); }
  const vals = [f.name, f.code, f.owner, f.phone, f.address, f.region, f.lat, f.lng, f.typeId, f.agentId, f.nextVisit, f.creditLimit, f.opening, f.note, f.active];
  if (cur) {
    const save = () => db.prepare(`UPDATE customers SET name = ?, code = ?, owner = ?, phone = ?, address = ?, region = ?, lat = ?, lng = ?, type_id = ?, agent_id = ?, next_visit = ?,
      credit_limit = ?, opening_balance = ?, note = ?, active = ?${f.active ? ', approval = NULL, approval_note = NULL' : ''} WHERE id = ?`).run(...vals, id);
    if ((cur.agent_id ?? null) !== f.agentId) { agentCanChange(db, cur); changingShopAgent(db, id, actor, save); } else save();
    return id;
  }
  return Number(db.prepare(`INSERT INTO customers (name, code, owner, phone, address, region, lat, lng, type_id, agent_id, next_visit, credit_limit, opening_balance, note, active)
    VALUES (${vals.map(() => '?').join(', ')})`).run(...vals).lastInsertRowid);
}
// The agent app: a new shop is always the agent's own, with no debt, limit or code (those
// are the panel's); of their own shop they change the name, the owner and the phone, and the place, each by permission.
const PHONE_KEYS = ['phone', 'owner', 'photo']; const PLACE_KEYS = ['address', 'region', 'lat', 'lng'];
const only = (b, keys) => Object.fromEntries(keys.filter((k) => b?.[k] !== undefined).map((k) => [k, b[k]]));
// always +998901234567, ready to dial; the app shows it as +998 90 123 45 67
const phoneText = (v) => {
  const d = String(v ?? '').replace(/\D/g, ''); const n = d.length === 12 && d.startsWith('998') ? d.slice(3) : d;
  return n.length === 9 ? `+998${n}` : v;
};
function agentFields(db, f) {
  if (f.phone !== undefined) f = { ...f, phone: phoneText(f.phone) };
  // empty is allowed unless the settings ask for it; a half-written one never
  if (f.phone !== undefined) { const d = String(f.phone ?? '').replace(/\D/g, ''); const n = d.length; if (!n || d === '998') f = { ...f, phone: null }; else if (n < 9) fail("Telefon raqamini to'liq yozing"); }
  if (f.phone === null && salesSettings(db).shop_phone_required) fail('Telefon raqamini yozing');
  if ((f.lat == null) !== (f.lng == null)) fail("Joylashuv noto'g'ri");
  if (f.region && !shopRegions(db).some((r) => r.toLowerCase() === String(f.region).trim().toLowerCase())) fail("Hududni ro'yxatdan tanlang");
  return f;
}
// what the supervisor may write about any shop (the same rules for the phone and the region)
export const supFields = (db, b) => { const f = only(b, ['name', ...PHONE_KEYS, ...PLACE_KEYS]); return Object.keys(f).length ? agentFields(db, f) : f; };
// konstruktor 29.8: a shop's name is unique among all shops (any agent's, the panel's): case and
// extra spaces do not count
const nameKey = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
export const nameTaken = (db, name, exceptId = 0) => { const k = nameKey(name); return !!k && db.prepare("SELECT id, name FROM customers WHERE (active = 1 OR approval = 'waiting') AND id <> ?").all(exceptId).some((c) => nameKey(c.name) === k); };
// another shop with the same phone (the last nine digits): only a warning, one owner may have two shops
export function phoneTaken(db, phone, exceptId = 0) {
  const d = String(phone ?? '').replace(/\D/g, '').slice(-9);
  if (d.length < 9) return null;
  return db.prepare("SELECT c.id, c.name, c.address, COALESCE(u.name, u.login) AS agent FROM customers c LEFT JOIN users u ON u.id = c.agent_id WHERE (c.active = 1 OR c.approval = 'waiting') AND c.id <> ? AND c.phone LIKE ? ORDER BY c.id LIMIT 1").get(exceptId, `%${d}`) ?? null;
}
// The panel and the supervisor (2026-12-28): the same name is not saved, the same phone only after
// "Baribir saqlash" (b.dupOk). Only what this very save changes is looked at.
export function checkDup(db, id, b) {
  const cur = id ? db.prepare('SELECT name, phone FROM customers WHERE id = ?').get(id) : null;
  if (b?.name !== undefined && nameKey(b.name) !== nameKey(cur?.name) && nameTaken(db, b.name, id ?? 0)) fail('Bu nom allaqachon mavjud');
  const nine = (v) => String(v ?? '').replace(/\D/g, '').slice(-9);
  if (b?.dupOk || b?.phone === undefined || nine(b.phone) === nine(cur?.phone)) return;
  const x = phoneTaken(db, b.phone, id ?? 0);
  if (x) throw new StockError(`Bu telefon boshqa do'konda bor: ${x.name}${x.agent ? ` (${x.agent})` : ''}`, { dup: x });
}
export function agentAddShop(db, agentId, b) {
  if (!agentMay(db, agentId, 'shop_add')) fail("Yangi do'kon qo'shishga ruxsatingiz yo'q");
  const uuid = str(b?.uuid, 80);
  const same = uuid ? db.prepare('SELECT id, agent_id FROM customers WHERE app_uuid = ?').get(uuid) : null;
  const out = (id) => ({ id, pending: db.prepare('SELECT approval FROM customers WHERE id = ?').get(id).approval === 'waiting' });
  if (same) { if (same.agent_id !== agentId) fail("Bu do'kon sizga biriktirilmagan"); return { ...out(same.id), again: true }; }
  const f = agentFields(db, { phone: null, ...only(b, ['name', 'typeId', 'note', ...PHONE_KEYS, ...PLACE_KEYS]) });
  const name = str(f.name, 120);
  if (nameTaken(db, name)) fail('Bu nom allaqachon mavjud');
  return db.transaction(() => {
    // waiting for the panel: not active, so it is in no list and nothing can be done with it
    const wait = !!salesSettings(db).shop_approval;
    const id = saveShop(db, null, { ...f, agentId, active: !wait }, null, { id: agentId, role: 'agent' });
    db.prepare('UPDATE customers SET app_uuid = ?, approval = ? WHERE id = ?').run(uuid, wait ? 'waiting' : null, id);
    return out(id);
  })();
}
export function decideShop(db, id, ok, reason, actor) {
  const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  if (!c) fail("Do'kon topilmadi");
  if (c.approval !== 'waiting') fail("Bu do'kon tasdiq kutmayapti");
  const why = str(reason, 300);
  if (!ok && !why) fail('Rad etish sababini yozing');
  db.transaction(() => {
    const before = shopSnap(db, id);
    if (ok) saveShop(db, id, { active: true }, actor);
    db.prepare("UPDATE customers SET approval = ?, approval_note = ?, approval_by = ?, approval_at = datetime('now') WHERE id = ?").run(ok ? null : 'rejected', ok ? null : why, actor ?? null, id);
    if (!ok) logShop(db, before, id, whoOf(db, null, actor));
  })();
}
// the agent's own shops the panel has not let in (yet)
export const pendingShops = (db, agentId) => db.prepare(`SELECT id, name, owner, phone, address, region, photo, approval, approval_note, approval_at FROM customers
  WHERE agent_id = ? AND (approval = 'waiting' OR (approval = 'rejected' AND approval_at >= datetime('now', '-10 days'))) ORDER BY id DESC`).all(agentId);
// shops of the agent let in lately (for the notices)
export const approvedShops = (db, agentId) => db.prepare(`SELECT id, name, approval_at FROM customers WHERE agent_id = ? AND active = 1 AND approval IS NULL AND approval_at >= datetime('now', '-3 days')`).all(agentId);
export function agentEditShop(db, agentId, id, b) {
  const cur = db.prepare('SELECT agent_id, active FROM customers WHERE id = ?').get(id);
  if (!cur || cur.agent_id !== agentId || !cur.active) fail("Bu do'kon sizga biriktirilmagan");
  if (agentMay(db, agentId, 'shop_lock') && ['phone', 'lat', 'lng'].some((k) => b?.[k] !== undefined)) fail("Do'kon telefoni va joylashuvini o'zgartirishga ruxsatingiz yo'q");
  if (b?.name !== undefined && nameTaken(db, b.name, id)) fail('Bu nom allaqachon mavjud');
  const phone = only(b, ['name', ...PHONE_KEYS]); const place = only(b, PLACE_KEYS);
  if (Object.keys(phone).length && !agentMay(db, agentId, 'shop_phone')) fail("Do'kon nomi, rasmi, egasi va telefonini o'zgartirishga ruxsatingiz yo'q");
  if (Object.keys(place).length && !agentMay(db, agentId, 'shop_place')) fail("Do'kon manzilini o'zgartirishga ruxsatingiz yo'q");
  const f = agentFields(db, { ...phone, ...place });
  if (!Object.keys(f).length) fail("O'zgarish yo'q");
  saveShop(db, id, f, null, { id: agentId, role: 'agent' });
  return f;
}
export function deleteShop(db, id, actor = null) {
  const used = db.prepare('SELECT 1 FROM docs WHERE customer_id = ? LIMIT 1').get(id) || db.prepare("SELECT 1 FROM party_entries WHERE party_type = 'customer' AND party_id = ? LIMIT 1").get(id);
  if (used) fail("Do'konning tarixi bor — o'chirib bo'lmaydi, faqat o'chirib qo'ying (nofaol)");
  db.transaction(() => {
    const before = shopSnap(db, id);
    if (before) logShop(db, before, id, whoOf(db, null, actor), { action: 'delete' });
    db.prepare('DELETE FROM sup_tasks WHERE customer_id = ?').run(id);
    db.prepare('DELETE FROM visit_marks WHERE customer_id = ?').run(id);
    setPhoto(db, 'customers', id, null);
    dropPriceTarget(db, `c:${id}`);
    db.prepare('DELETE FROM customers WHERE id = ?').run(id);
  })();
}
export function assignShops(db, ids, agentId, actor = null) {
  if (agentId && !isAgent(db, agentId)) fail('Tanlangan xodim agent emas');
  const st = db.prepare('UPDATE customers SET agent_id = ? WHERE id = ?');
  let n = 0;
  db.transaction(() => {
    for (const id of ids) {
      const c = db.prepare('SELECT id, name, agent_id FROM customers WHERE id = ?').get(Number(id));
      if (!c || (c.agent_id ?? null) === (agentId || null)) continue;
      agentCanChange(db, c);
      if (!agentId) fail(NO_AGENT);
      const before = shopSnap(db, c.id);
      changingShopAgent(db, c.id, actor, () => st.run(agentId, c.id)); n += 1;
      logShop(db, before, c.id, whoOf(db, null, actor));
    }
  })();
  return n;
}

// ---------------------------------------------------------------- shops: Excel
export const SHOP_COLUMNS = [
  { key: 'name', header: "Do'kon nomi (majburiy)", width: 28 },
  { key: 'code', header: 'Kod', width: 10 },
  { key: 'owner', header: 'Egasi', width: 22 },
  { key: 'phone', header: 'Telefon', width: 16 },
  { key: 'address', header: 'Manzil', width: 30 },
  { key: 'region', header: 'Hudud', width: 16 },
  { key: 'type', header: "Do'kon turi", width: 16 },
  { key: 'agent', header: 'Agent (ism yoki login)', width: 20 },
  { key: 'nextVisit', header: 'Keyingi tashrif (YYYY-MM-DD)', width: 18 },
  { key: 'creditLimit', header: "Qarz limiti (so'm)", width: 16 },
  { key: 'debt', header: "Do'kon balansi (so'm: qarzi musbat, haqi minus)", width: 24 },
  { key: 'lat', header: 'Kenglik (lat)', width: 12 },
  { key: 'lng', header: 'Uzunlik (lng)', width: 12 },
  { key: 'inv', header: "Inventar (turi; yechish uchun: Yo'q)", width: 18 },
  { key: 'note', header: 'Izoh', width: 20 },
];
const headerRow = (ws, cols) => {
  ws.columns = cols.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F3EE' } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
};
export async function shopsXlsx(db, { empty = false } = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Yaya';
  const ws = wb.addWorksheet("Do'konlar");
  headerRow(ws, SHOP_COLUMNS);
  if (!empty) {
    for (const s of listShops(db, { all: true })) {
      ws.addRow({ name: s.name, code: s.code, owner: s.owner, phone: s.phone, address: s.address, region: s.region, type: s.type_name,
        agent: s.agent_name, nextVisit: s.next_visit, creditLimit: s.credit_limit, debt: s.balance, lat: s.lat, lng: s.lng, inv: s.inv_type ?? '', note: s.note });
    }
  } else {
    ws.addRow({ name: 'Namuna do\'kon', code: 'D001', owner: 'Aliyev Vali', phone: '901234567', address: "Navoiy ko'chasi 5", region: 'Markaz', type: 'Oddiy',
      agent: 'Agent ismi', nextVisit: '', creditLimit: 1000000, debt: 0 });
  }
  const help = wb.addWorksheet("Yo'riqnoma");
  help.columns = [{ width: 110 }];
  [
    "Har bir qator — bitta do'kon. \"Do'kon nomi\" majburiy, yangi do'konda \"Agent\" ham majburiy: agentsiz do'kon ochilmaydi.",
    "Mavjud do'kon shu tartibda topiladi: Kod bo'yicha, keyin Telefon bo'yicha, keyin Nomi bo'yicha. Topilsa — yangilanadi, topilmasa — yangi qo'shiladi.",
    "Bo'sh katak — o'zgarmaydi (yangi do'konda bo'sh qoladi).",
    "Do'kon turi — yo'q bo'lsa o'zi yaratiladi. Agent — tizimdagi agentning ismi yoki logini (\"Agent\" ruxsatli xodim).",
    "Do'kon balansi — do'kon bilan biriktirilgan agent orasidagi bugungi hisob: do'kon agentga qarz bo'lsa musbat son (350000), agent do'konga qarz bo'lsa minus (-50000). Agent ilovasida shu summa do'kon qarzi bo'lib chiqadi va keyingi sotuv / to'lovlar shundan davom etadi.",
    "Balansi 0 bo'lmagan do'konga agent yozish shart. Balansi bor do'konning agentini import bilan ham almashtirib bo'lmaydi: avval balans 0 bo'lsin.",
    "Narx yozilmaydi: do'kon narxi — biriktirilgan agentning 2-narxi (standart). Shuning uchun importdan oldin panelda Agent → Narxlar sahifasida agentlarning narxlarini kiriting. Keyin agent o'z ilovasida do'konga alohida narx qo'yishi mumkin.",
    "Telefon — 901234567 yoki +998901234567 ko'rinishida. Majburiy emas.",
    "Inventar — do'konga qo'yilgan kompaniya mulki turi (Xolodilnik, Vitrina…): yo'q bo'lsa o'zi yaratiladi. Bo'sh katak — o'zgarmaydi; olib qo'yish uchun \"Yo'q\" deb yozing.",
    "Kenglik / uzunlik — xaritadagi nuqta (masalan 41.311081 va 69.240562). Keyin paneldan xaritada belgilash ham mumkin.",
  ].forEach((t) => help.addRow([t]));
  return wb.xlsx.writeBuffer();
}
const cellText = (c) => {
  let v = c?.value;
  if (v?.text && typeof v.text === 'object') v = v.text; // a link whose text is formatted
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') return String(v.text ?? v.result ?? v.richText?.map((r) => r.text).join('') ?? '').trim();
  return String(v).trim();
};
async function readSheet(buf, name, cols) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf); } catch { fail("Faylni o'qib bo'lmadi — .xlsx fayl tanlang"); }
  const ws = (name && wb.getWorksheet(name)) || wb.worksheets[0];
  if (!ws) fail("Faylda varaq yo'q");
  const head = []; ws.getRow(1).eachCell({ includeEmpty: true }, (c, i) => { head[i] = cellText(c).toLowerCase(); });
  return { ws, wb, head, col: (h) => head.findIndex((x) => x && x.startsWith(h.toLowerCase().split(' (')[0])) };
}
const findAgent = (db, text) => {
  if (!text) return null;
  const t = text.toLowerCase();
  return agentIds(db).find((id) => { const u = db.prepare('SELECT login, name FROM users WHERE id = ?').get(id); return u.login.toLowerCase() === t || (u.name ?? '').toLowerCase() === t; }) ?? 0;
};
export async function importShops(db, buf, { dryRun = true, actor = null } = {}) {
  const { ws, col } = await readSheet(buf, "Do'konlar", SHOP_COLUMNS);
  const idx = Object.fromEntries(SHOP_COLUMNS.map((c) => [c.key, col(c.header)]));
  if (idx.debt < 1) idx.debt = col('Joriy qarz'); // files made before 2026-12-19
  const seen = new Set(); // shops this file has already written
  if (idx.name < 1) fail(`"${SHOP_COLUMNS[0].header}" ustuni topilmadi — shablondan foydalaning`);
  const rows = [];
  // a phone written in several rows is of several shops: those are told apart by name only
  const nine = (t) => String(t ?? '').replace(/\D/g, '').slice(-9);
  const phones = new Map();
  if (idx.phone > 0) ws.eachRow((row, n) => { const d = nine(cellText(row.getCell(idx.phone))); if (n > 1 && d.length === 9) phones.set(d, (phones.get(d) ?? 0) + 1); });
  const summary = { created: 0, updated: 0, typesCreated: 0, errorRows: 0 };
  const newTypes = new Map();
  const work = () => {
    ws.eachRow((row, n) => {
      if (n === 1) return;
      const get = (k) => (idx[k] > 0 ? cellText(row.getCell(idx[k])) : '');
      const r = Object.fromEntries(SHOP_COLUMNS.map((c) => [c.key, get(c.key)]));
      if (!Object.values(r).some(Boolean)) return;
      const out = { row: n, name: r.name, phone: r.phone, type: r.type, agent: r.agent, errors: [], actions: [] };
      rows.push(out);
      try { db.transaction(() => { // a row with a mistake leaves nothing behind
        if (!r.name) fail("Do'kon nomi bo'sh");
        if (r.phone) {
          const typed = r.phone;
          r.phone = phoneText(typed.replace(/[^\d+]/g, ''));
          out.phone = r.phone || typed; // what will be saved is shown in the check
          if (!/^\+998\d{9}$/.test(r.phone)) out.actions.push(`DIQQAT: telefon 9 xonali emas (${typed})`);
        }
        const digits = nine(r.phone);
        const byPhone = digits.length === 9 ? db.prepare("SELECT * FROM customers WHERE replace(phone, '+', '') LIKE ?").all(`%${digits}`) : [];
        const same = (c) => c.name.trim().toLowerCase() === r.name.toLowerCase();
        const cur = (r.code && db.prepare('SELECT * FROM customers WHERE code = ?').get(r.code))
          || byPhone.find(same) || (phones.get(digits) > 1 ? null : byPhone[0])
          || (byPhone.length ? null : db.prepare('SELECT * FROM customers WHERE lower(name) = lower(?)').get(r.name));
        if (cur && seen.has(cur.id)) fail("Bu do'kon faylda ikki marta yozilgan");
        const b = { name: r.name };
        for (const k of ['code', 'owner', 'phone', 'address', 'region', 'note', 'nextVisit', 'creditLimit', 'lat', 'lng']) if (r[k] !== '') b[k] = k === 'creditLimit' || k === 'lat' || k === 'lng' ? Number(String(r[k]).replace(/\s/g, '').replace(',', '.')) : r[k];
        if (r.type) {
          let t = db.prepare('SELECT id FROM customer_types WHERE lower(name) = lower(?)').get(r.type)?.id;
          if (!t) {
            if (!newTypes.has(r.type.toLowerCase())) { newTypes.set(r.type.toLowerCase(), true); summary.typesCreated++; out.actions.push(`yangi tur: ${r.type}`); }
            t = saveShopType(db, null, { name: r.type });
          }
          b.typeId = t;
        }
        if (r.agent) {
          const a = findAgent(db, r.agent);
          if (!a) fail(`Agent topilmadi: ${r.agent}`);
          b.agentId = a;
        }
        const id = saveShop(db, cur?.id ?? null, b, actor);
        const agentId = db.prepare('SELECT agent_id FROM customers WHERE id = ?').get(id).agent_id;
        if (r.debt !== '') {
          const debt = Number(String(r.debt).replace(/\s/g, '').replace(',', '.'));
          if (!Number.isFinite(debt)) fail("Do'kon balansi noto'g'ri");
          if (Math.abs(debt) >= 0.01 && !agentId) fail("Balans yozilgan — agentini ham yozing (qarz shu agentga)");
          const diff = debt - shopBalance(db, id);
          if (Math.abs(diff) > 0.005) { db.prepare('UPDATE customers SET opening_balance = opening_balance + ? WHERE id = ?').run(diff, id); out.actions.push(`balansi: ${debt}`); }
        }
        if (r.inv) {
          const none = /^(yo'?q|-|—)$/i.test(r.inv.replace(/[‘’`ʻʼ]/g, "'"));
          let t = none ? null : invTypeByName(db, r.inv);
          if (!none && !t) { t = { id: saveInvType(db, null, { name: r.inv }) }; out.actions.push(`yangi inventar turi: ${r.inv}`); }
          const had = db.prepare('SELECT inv_type_id FROM customers WHERE id = ?').get(id).inv_type_id ?? null;
          if ((t?.id ?? null) !== had) { setShopInv(db, id, t?.id ?? null, actor ?? 'import'); out.actions.push(t ? `inventar: ${r.inv}` : 'inventar olindi'); }
        }
        if (agentId && (!cur || cur.agent_id !== agentId)) { const n = pricesFor(db, { customerId: id }).size; out.actions.push(n ? `narxi: agent standarti (${n} ta mahsulot)` : "DIQQAT: agentning 2-narxlari hali kiritilmagan"); }
        out.actions.unshift(cur ? 'yangilanadi' : 'yangi');
        if (cur) summary.updated++; else summary.created++;
        seen.add(id);
        })();
      } catch (e) {
        if (!(e instanceof StockError)) throw e;
        out.errors.push(e.message); summary.errorRows++;
      }
    });
  };
  // a dry run does the same work and rolls it back
  const Rollback = Symbol('rollback');
  try {
    db.transaction(() => { work(); if (dryRun) throw Rollback; })();
  } catch (e) { if (e !== Rollback) throw e; }
  return { dryRun, summary, rows };
}

// ---------------------------------------------------------------- prices
// Price types ("Narxlar") — see prices.js.
export { priceFor, priceableProducts as sellable } from './prices.js';

// ---------------------------------------------------------------- regions (Hududlar)
export const listRegions = (db, { all = false } = {}) => db.prepare(`SELECT r.*, (SELECT COUNT(*) FROM customers c WHERE c.region = r.name) AS shops
  FROM regions r ${all ? '' : 'WHERE r.active = 1'} ORDER BY r.sort, r.name`).all();
export function saveRegion(db, id, b) {
  const name = String(b?.name ?? '').trim().slice(0, 80);
  if (!name) fail('Hudud nomini yozing');
  if (db.prepare('SELECT 1 FROM regions WHERE lower(name) = lower(?) AND id <> ?').get(name, id ?? 0)) fail(`"${name}" hududi bor`);
  if (id) {
    const cur = db.prepare('SELECT * FROM regions WHERE id = ?').get(id);
    if (!cur) fail('Hudud topilmadi');
    db.transaction(() => {
      db.prepare('UPDATE regions SET name = ?, active = COALESCE(?, active) WHERE id = ?').run(name, b.active == null ? null : Number(!!b.active), id);
      if (cur.name !== name) db.prepare('UPDATE customers SET region = ? WHERE region = ?').run(name, cur.name);
    })();
    return id;
  }
  return Number(db.prepare('INSERT INTO regions (name, sort) VALUES (?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM regions))').run(name).lastInsertRowid);
}
export function moveRegion(db, id, dir) {
  const list = db.prepare('SELECT id FROM regions ORDER BY sort, name').all().map((r) => r.id);
  const i = list.indexOf(id); const j = i + (dir === 'up' ? -1 : 1);
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  const up = db.prepare('UPDATE regions SET sort = ? WHERE id = ?');
  db.transaction(() => list.forEach((rid, k) => up.run(k + 1, rid)))();
}
export function deleteRegion(db, id) {
  const r = db.prepare('SELECT * FROM regions WHERE id = ?').get(id);
  if (!r) fail('Hudud topilmadi');
  if (db.prepare('SELECT 1 FROM customers WHERE region = ?').get(r.name)) fail("Bu hududda do'konlar bor — avval ularni boshqa hududga o'tkazing yoki nofaol qiling");
  db.prepare('DELETE FROM regions WHERE id = ?').run(id);
}

// ---------------------------------------------------------------- overview
export function salesOverview(db) {
  return {
    shops: db.prepare('SELECT COUNT(*) n FROM customers WHERE active = 1').get().n,
    noAgent: db.prepare('SELECT COUNT(*) n FROM customers WHERE active = 1 AND agent_id IS NULL').get().n,
    noMap: db.prepare('SELECT COUNT(*) n FROM customers WHERE active = 1 AND lat IS NULL').get().n,
    vehicles: db.prepare('SELECT COUNT(*) n FROM vehicles WHERE active = 1').get().n,
    agents: agentIds(db).length,
  };
}
