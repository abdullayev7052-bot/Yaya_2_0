// Sales (stage 11, part 11.1): the base the agents work on — shops (customers)
// and their types, vehicles (each one a warehouse), agents with their cashboxes,
// selling prices, and the sales settings. Orders, loading, visits and the evening
// return come in 11.2-11.5 (docs/STAGE11.md).
import ExcelJS from 'exceljs';
import { permsOf } from '../permissions.js';
import { getSetting, setSetting } from '../settings.js';
import { StockError } from './stock.js';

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
  order_lock_hours: { def: 6, min: 0, max: 72, label: "Buyurtmani ishlab chiqarish kunidan necha soat oldingacha o'zgartirish mumkin" },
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
  return !!u && permsOf(db, u.role_id).has('sales.agent');
}
export function agentIds(db) {
  return db.prepare('SELECT id, role_id FROM users WHERE active = 1').all().filter((u) => permsOf(db, u.role_id).has('sales.agent')).map((u) => u.id);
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
    const u = db.prepare('SELECT id, login, COALESCE(name, login) AS name, phone FROM users WHERE id = ?').get(id);
    const cb = ensureAgentCashbox(db, id);
    const v = db.prepare('SELECT id, name, plate FROM vehicles WHERE agent_id = ? AND active = 1').get(id);
    return { ...u, vehicle: v ?? null, cashbox_id: cb, cash: cashBalance(db, cb),
      balance: r2(db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM party_entries WHERE party_type = 'agent' AND party_id = ?").get(id).a),
      shops: db.prepare('SELECT COUNT(*) n FROM customers WHERE agent_id = ? AND active = 1').get(id).n };
  }).sort((a, b) => a.name.localeCompare(b.name));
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
    db.prepare('DELETE FROM product_prices WHERE scope = ?').run(`t:${id}`);
    db.prepare('DELETE FROM customer_types WHERE id = ?').run(id);
  })();
}

// ---------------------------------------------------------------- shops
export const shopBalance = (db, id) => r2((db.prepare('SELECT opening_balance FROM customers WHERE id = ?').get(id)?.opening_balance ?? 0)
  + db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM party_entries WHERE party_type = 'customer' AND party_id = ?").get(id).a);
export function listShops(db, { q, agentId, typeId, region, all } = {}) {
  const where = []; const args = [];
  if (!all) where.push('c.active = 1');
  if (agentId === 'none') where.push('c.agent_id IS NULL');
  else if (agentId) { where.push('c.agent_id = ?'); args.push(Number(agentId)); }
  if (typeId) { where.push('c.type_id = ?'); args.push(Number(typeId)); }
  if (region) { where.push('c.region = ?'); args.push(region); }
  if (q) { where.push("(c.name LIKE ? OR c.owner LIKE ? OR c.phone LIKE ? OR c.address LIKE ? OR c.code LIKE ?)"); args.push(...Array(5).fill(`%${q}%`)); }
  return db.prepare(`SELECT c.*, t.name AS type_name, COALESCE(u.name, u.login) AS agent_name,
      ROUND(c.opening_balance + COALESCE((SELECT SUM(amount) FROM party_entries p WHERE p.party_type = 'customer' AND p.party_id = c.id), 0), 2) AS balance
    FROM customers c LEFT JOIN customer_types t ON t.id = c.type_id LEFT JOIN users u ON u.id = c.agent_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.active DESC, c.name`).all(...args);
}
export const shopRegions = (db) => db.prepare("SELECT DISTINCT region FROM customers WHERE region IS NOT NULL AND region <> '' ORDER BY region").all().map((r) => r.region);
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
    address: str(pick('address', 'address'), 250), region: str(pick('region', 'region'), 80), note: str(pick('note', 'note'), 500),
    active: b.active === undefined ? (cur?.active ?? 1) : Number(!!b.active),
  };
}
export function saveShop(db, id, b) {
  const cur = id ? db.prepare('SELECT * FROM customers WHERE id = ?').get(id) : null;
  if (id && !cur) fail("Do'kon topilmadi");
  const f = shopFields(db, b ?? {}, cur);
  const vals = [f.name, f.code, f.owner, f.phone, f.address, f.region, f.lat, f.lng, f.typeId, f.agentId, f.nextVisit, f.creditLimit, f.opening, f.note, f.active];
  if (cur) {
    db.prepare(`UPDATE customers SET name = ?, code = ?, owner = ?, phone = ?, address = ?, region = ?, lat = ?, lng = ?, type_id = ?, agent_id = ?, next_visit = ?,
      credit_limit = ?, opening_balance = ?, note = ?, active = ? WHERE id = ?`).run(...vals, id);
    return id;
  }
  return Number(db.prepare(`INSERT INTO customers (name, code, owner, phone, address, region, lat, lng, type_id, agent_id, next_visit, credit_limit, opening_balance, note, active)
    VALUES (${vals.map(() => '?').join(', ')})`).run(...vals).lastInsertRowid);
}
export function deleteShop(db, id) {
  const used = db.prepare('SELECT 1 FROM docs WHERE customer_id = ? LIMIT 1').get(id) || db.prepare("SELECT 1 FROM party_entries WHERE party_type = 'customer' AND party_id = ? LIMIT 1").get(id);
  if (used) fail("Do'konning tarixi bor — o'chirib bo'lmaydi, faqat o'chirib qo'ying (nofaol)");
  db.transaction(() => {
    db.prepare('DELETE FROM product_prices WHERE scope = ?').run(`c:${id}`);
    db.prepare('DELETE FROM customers WHERE id = ?').run(id);
  })();
}
export function assignShops(db, ids, agentId) {
  if (agentId && !isAgent(db, agentId)) fail('Tanlangan xodim agent emas');
  const st = db.prepare('UPDATE customers SET agent_id = ? WHERE id = ?');
  db.transaction(() => { for (const id of ids) st.run(agentId || null, Number(id)); })();
  return ids.length;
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
  { key: 'debt', header: "Joriy qarz (so'm)", width: 16 },
  { key: 'lat', header: 'Kenglik (lat)', width: 12 },
  { key: 'lng', header: 'Uzunlik (lng)', width: 12 },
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
        agent: s.agent_name, nextVisit: s.next_visit, creditLimit: s.credit_limit, debt: s.balance, lat: s.lat, lng: s.lng, note: s.note });
    }
  } else {
    ws.addRow({ name: 'Namuna do\'kon', code: 'D001', owner: 'Aliyev Vali', phone: '901234567', address: "Navoiy ko'chasi 5", region: 'Markaz', type: 'Oddiy',
      agent: '', nextVisit: '', creditLimit: 1000000, debt: 0 });
  }
  const help = wb.addWorksheet("Yo'riqnoma");
  help.columns = [{ width: 110 }];
  [
    "Har bir qator — bitta do'kon. Faqat \"Do'kon nomi\" majburiy.",
    "Mavjud do'kon shu tartibda topiladi: Kod bo'yicha, keyin Telefon bo'yicha, keyin Nomi bo'yicha. Topilsa — yangilanadi, topilmasa — yangi qo'shiladi.",
    "Bo'sh katak — o'zgarmaydi (yangi do'konda bo'sh qoladi).",
    "Do'kon turi — yo'q bo'lsa o'zi yaratiladi. Agent — tizimdagi agentning ismi yoki logini (\"Agent\" ruxsatli xodim).",
    "Joriy qarz — do'konning bugungi qarzi. Tarixi bor do'konda boshlang'ich qarz shunday o'zgartiriladiki, qoldiq aynan shu son bo'ladi.",
    "Kenglik / uzunlik — xaritadagi nuqta (masalan 41.311081 va 69.240562). Keyin paneldan xaritada belgilash ham mumkin.",
  ].forEach((t) => help.addRow([t]));
  return wb.xlsx.writeBuffer();
}
const cellText = (c) => {
  const v = c?.value;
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
export async function importShops(db, buf, { dryRun = true } = {}) {
  const { ws, col } = await readSheet(buf, "Do'konlar", SHOP_COLUMNS);
  const idx = Object.fromEntries(SHOP_COLUMNS.map((c) => [c.key, col(c.header)]));
  if (idx.name < 1) fail(`"${SHOP_COLUMNS[0].header}" ustuni topilmadi — shablondan foydalaning`);
  const rows = [];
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
      try {
        if (!r.name) fail("Do'kon nomi bo'sh");
        const phone = r.phone.replace(/[^\d+]/g, '');
        const cur = (r.code && db.prepare('SELECT * FROM customers WHERE code = ?').get(r.code))
          || (phone && db.prepare('SELECT * FROM customers WHERE phone = ?').get(phone))
          || db.prepare('SELECT * FROM customers WHERE lower(name) = lower(?)').get(r.name);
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
        const id = saveShop(db, cur?.id ?? null, b);
        if (r.debt !== '') {
          const debt = Number(String(r.debt).replace(/\s/g, '').replace(',', '.'));
          if (!Number.isFinite(debt)) fail('Joriy qarz noto\'g\'ri');
          const diff = debt - shopBalance(db, id);
          if (Math.abs(diff) > 0.005) { db.prepare('UPDATE customers SET opening_balance = opening_balance + ? WHERE id = ?').run(diff, id); out.actions.push(`qarz: ${debt}`); }
        }
        out.actions.unshift(cur ? 'yangilanadi' : 'yangi');
        if (cur) summary.updated++; else summary.created++;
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
// Scopes: 'base' (everyone), 'a:<agent id>', 't:<shop type id>', 'c:<shop id>'.
// The most specific wins: shop → shop type → agent → base. A shop type's price
// is fixed for all its shops.
export const sellable = (db) => db.prepare(`SELECT p.id, p.name, p.unit, p.kind FROM products p
  WHERE p.active = 1 AND p.kind <> 'milk' AND (p.kind = 'finished' OR p.for_sale = 1) ORDER BY p.name`).all();
export function priceFor(db, productId, { customerId, agentId } = {}) {
  const c = customerId ? db.prepare('SELECT type_id, agent_id FROM customers WHERE id = ?').get(customerId) : null;
  const scopes = [customerId && `c:${customerId}`, c?.type_id && `t:${c.type_id}`, (agentId ?? c?.agent_id) && `a:${agentId ?? c.agent_id}`, 'base'].filter(Boolean);
  for (const s of scopes) {
    const r = db.prepare('SELECT price FROM product_prices WHERE product_id = ? AND scope = ?').get(productId, s);
    if (r) return { price: r.price, scope: s };
  }
  return null;
}
export function priceGrid(db) {
  const products = sellable(db);
  const types = db.prepare('SELECT id, name FROM customer_types WHERE active = 1 ORDER BY sort, name').all();
  const agents = listAgents(db).map((a) => ({ id: a.id, name: a.name }));
  const all = db.prepare('SELECT product_id, scope, price, updated_at, updated_by FROM product_prices').all();
  const map = new Map(all.map((r) => [`${r.product_id}|${r.scope}`, r.price]));
  const shopIds = [...new Set(all.filter((r) => r.scope.startsWith('c:')).map((r) => Number(r.scope.slice(2))))];
  const shops = shopIds.length ? db.prepare(`SELECT id, name FROM customers WHERE id IN (${shopIds.map(() => '?').join(',')})`).all(...shopIds) : [];
  const shopName = Object.fromEntries(shops.map((s) => [s.id, s.name]));
  const pName = Object.fromEntries(db.prepare('SELECT id, name, unit FROM products').all().map((p) => [p.id, p]));
  return {
    products: products.map((p) => ({ ...p, base: map.get(`${p.id}|base`) ?? null,
      types: Object.fromEntries(types.map((t) => [t.id, map.get(`${p.id}|t:${t.id}`) ?? null])),
      agents: Object.fromEntries(agents.map((a) => [a.id, map.get(`${p.id}|a:${a.id}`) ?? null])) })),
    types, agents,
    shopPrices: all.filter((r) => r.scope.startsWith('c:')).map((r) => ({ shop_id: Number(r.scope.slice(2)), shop: shopName[r.scope.slice(2)] ?? `#${r.scope.slice(2)}`,
      product_id: r.product_id, product: pName[r.product_id]?.name ?? `#${r.product_id}`, unit: pName[r.product_id]?.unit, price: r.price, updated_at: r.updated_at, updated_by: r.updated_by }))
      .sort((a, b) => a.shop.localeCompare(b.shop) || a.product.localeCompare(b.product)),
  };
}
const validScope = (db, scope) => {
  if (scope === 'base') return true;
  const m = /^([tac]):(\d+)$/.exec(String(scope));
  if (!m) return false;
  const id = Number(m[2]);
  if (m[1] === 't') return !!db.prepare('SELECT 1 FROM customer_types WHERE id = ?').get(id);
  if (m[1] === 'c') return !!db.prepare('SELECT 1 FROM customers WHERE id = ?').get(id);
  return isAgent(db, id);
};
export function setPrice(db, productId, scope, price, actor) {
  if (!db.prepare("SELECT 1 FROM products WHERE id = ? AND kind <> 'milk'").get(productId)) fail('Mahsulot topilmadi');
  if (!validScope(db, scope)) fail("Narx turi noto'g'ri");
  if (price == null || price === '') {
    db.prepare('DELETE FROM product_prices WHERE product_id = ? AND scope = ?').run(productId, scope);
    return null;
  }
  const p = Number(price);
  if (!Number.isFinite(p) || p < 0) fail("Narx noto'g'ri");
  db.prepare(`INSERT INTO product_prices (product_id, scope, price, updated_at, updated_by) VALUES (?, ?, ?, datetime('now'), ?)
    ON CONFLICT (product_id, scope) DO UPDATE SET price = excluded.price, updated_at = excluded.updated_at, updated_by = excluded.updated_by`).run(productId, scope, r2(p), actor ?? null);
  return r2(p);
}

// Prices in Excel: sheet "Narxlar" (product × base, each shop type, each agent),
// sheet "Do'kon narxlari" (shop, product, price). An empty cell is left as it is;
// "-" removes that price.
export async function pricesXlsx(db) {
  const g = priceGrid(db);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Yaya';
  const ws = wb.addWorksheet('Narxlar');
  headerRow(ws, [{ key: 'p', header: 'Mahsulot', width: 28 }, { key: 'u', header: 'Birlik', width: 8 }, { key: 'base', header: 'Umumiy narx', width: 14 },
    ...g.types.map((t) => ({ key: `t${t.id}`, header: `Turi: ${t.name}`, width: 16 })), ...g.agents.map((a) => ({ key: `a${a.id}`, header: `Agent: ${a.name}`, width: 18 }))]);
  for (const p of g.products) {
    ws.addRow({ p: p.name, u: p.unit, base: p.base, ...Object.fromEntries(g.types.map((t) => [`t${t.id}`, p.types[t.id]])), ...Object.fromEntries(g.agents.map((a) => [`a${a.id}`, p.agents[a.id]])) });
  }
  const ws2 = wb.addWorksheet("Do'kon narxlari");
  headerRow(ws2, [{ key: 's', header: "Do'kon", width: 28 }, { key: 'p', header: 'Mahsulot', width: 28 }, { key: 'price', header: 'Narx', width: 14 }]);
  for (const r of g.shopPrices) ws2.addRow({ s: r.shop, p: r.product, price: r.price });
  const help = wb.addWorksheet("Yo'riqnoma");
  help.columns = [{ width: 110 }];
  [
    "\"Narxlar\" varag'i: har bir qator — mahsulot. Ustunlar: umumiy narx, har bir do'kon turi narxi va har bir agent narxi.",
    "Qaysi narx ishlaydi: avval aniq do'kon narxi, keyin do'kon turi narxi, keyin agent narxi, oxirida umumiy narx.",
    "Bo'sh katak — o'zgarmaydi. \"-\" yozilsa — o'sha narx o'chiriladi.",
    "\"Do'kon narxlari\" varag'i: aniq bir do'kon uchun alohida narx (do'kon nomi tizimdagidek yozilsin).",
    "Yangi do'kon turi yoki agent ustuni qo'shish uchun avval ularni tizimda yarating va shablonni qayta yuklab oling.",
  ].forEach((t) => help.addRow([t]));
  return wb.xlsx.writeBuffer();
}
export async function importPrices(db, buf, { dryRun = true, actor } = {}) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf); } catch { fail("Faylni o'qib bo'lmadi — .xlsx fayl tanlang"); }
  const ws = wb.getWorksheet('Narxlar') || wb.worksheets[0];
  const rows = []; const summary = { set: 0, removed: 0, errorRows: 0 };
  const product = (name) => db.prepare("SELECT id FROM products WHERE lower(name) = lower(?) AND kind <> 'milk'").get(name)?.id;
  const parse = (t) => (t === '-' ? null : Number(String(t).replace(/\s/g, '').replace(',', '.')));
  const apply = (out, pid, scope, t) => {
    if (t === '') return;
    const v = parse(t);
    if (v !== null && (!Number.isFinite(v) || v < 0)) { out.errors.push(`noto'g'ri narx: ${t}`); return; }
    setPrice(db, pid, scope, v, actor);
    if (v === null) summary.removed++; else summary.set++;
  };
  const work = () => {
    if (ws) {
      const head = []; ws.getRow(1).eachCell({ includeEmpty: true }, (c, i) => { head[i] = cellText(c); });
      const scopes = head.map((h) => {
        if (!h) return null;
        if (/^umumiy/i.test(h)) return 'base';
        const t = /^turi:\s*(.+)$/i.exec(h); if (t) { const id = db.prepare('SELECT id FROM customer_types WHERE lower(name) = lower(?)').get(t[1].trim())?.id; return id ? `t:${id}` : `?${h}`; }
        const a = /^agent:\s*(.+)$/i.exec(h); if (a) { const id = findAgent(db, a[1].trim()); return id ? `a:${id}` : `?${h}`; }
        return null;
      });
      ws.eachRow((row, n) => {
        if (n === 1) return;
        const name = cellText(row.getCell(1));
        if (!name) return;
        const out = { row: n, sheet: 'Narxlar', name, errors: [] };
        rows.push(out);
        const pid = product(name);
        if (!pid) { out.errors.push('mahsulot topilmadi'); summary.errorRows++; return; }
        scopes.forEach((s, i) => {
          if (!s) return;
          const t = cellText(row.getCell(i));
          if (s.startsWith('?')) { if (t) out.errors.push(`ustun tanilmadi: ${s.slice(1)}`); return; }
          apply(out, pid, s, t);
        });
        if (out.errors.length) summary.errorRows++;
      });
    }
    const ws2 = wb.getWorksheet("Do'kon narxlari");
    ws2?.eachRow((row, n) => {
      if (n === 1) return;
      const shop = cellText(row.getCell(1)); const name = cellText(row.getCell(2)); const t = cellText(row.getCell(3));
      if (!shop && !name) return;
      const out = { row: n, sheet: "Do'kon narxlari", name: `${shop} — ${name}`, errors: [] };
      rows.push(out);
      const sid = db.prepare('SELECT id FROM customers WHERE lower(name) = lower(?) OR code = ?').get(shop, shop)?.id;
      const pid = product(name);
      if (!sid) out.errors.push("do'kon topilmadi");
      if (!pid) out.errors.push('mahsulot topilmadi');
      if (sid && pid) apply(out, pid, `c:${sid}`, t);
      if (out.errors.length) summary.errorRows++;
    });
  };
  const Rollback = Symbol('rollback');
  try {
    db.transaction(() => { work(); if (dryRun) throw Rollback; })();
  } catch (e) { if (e !== Rollback) throw e; }
  return { dryRun, summary, rows };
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
