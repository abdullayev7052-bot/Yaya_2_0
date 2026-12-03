// Kontragentlar: everyone with a balance is a counterparty. A milk household (suppliers),
// a supplier (vendors), a staff member or an agent (users), a till customer (persons) —
// each record belongs to exactly one counterparty (cp_id), and a counterparty may be
// several of these at once (Ali: a household and a customer).
//
// - Opening a household / customer / supplier / staff member / agent either creates a new
//   counterparty from the name and phone typed, or picks an existing one: then its name,
//   phone, address and location are taken from it and cannot be changed there.
// - "Kontragentlar" can open a new counterparty with several roles ticked: each ticked
//   role is opened in its own section at once. Staff / agents opened this way have no
//   login (a login and password are given later in Xodimlar / Agentlar).
// - Name, phone, address and location are changed on the counterparty card only; they go
//   to every record it has.
// - The card shows every statement together and one balance (positive — they owe us,
//   negative — we owe them); each section shows only its own part.
import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { StockError } from './stock.js';
import { agentIds } from './sales.js';
import { personBalance } from './pos.js';
import { staffBalance, vendorBalance } from './finance.js';
import { agentTotal } from './cash.js';
import { statement as householdStatement, supplierBalance } from '../ledger.js';

export const CP_ROLES = { household: 'Xonadon', person: 'Mijoz', vendor: "Ta'minotchi", staff: 'Xodim', agent: 'Agent' };
// the key a price type uses for each role (prices.js)
export const ROLE_PRICE_KEY = { person: 'p', staff: 'u', agent: 'a', vendor: 'v', household: 'h' };
const TABLE = { person: 'persons', staff: 'users', agent: 'users', vendor: 'vendors', household: 'suppliers' };
const fail = (m) => { throw new StockError(m); };
const r2 = (n) => Math.round(n * 100) / 100;
const cleanPhone = (p) => (p ? String(p).replace(/[^\d+]/g, '').slice(0, 20) || null : null);
const coord = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

// ---------------------------------------------------------------- setup
// Every new record gets a counterparty of its own unless one was given (triggers, so no
// way of adding a record can miss it); records made before get one now.
export function setupCounterparties(db) {
  // old / minimal databases may lack a table or a column: those are left alone
  const cols = (t) => new Set(db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name));
  const ok = (t, need) => { const c = cols(t); return need.every((x) => c.has(x)); };
  const trig = (table, nameExpr, extraCols = '', extraVals = '') => ok(table, ['cp_id', 'name', 'phone', ...(extraCols ? ['address', 'lat', 'lng'] : [])]) && db.exec(`CREATE TRIGGER IF NOT EXISTS cp_new_${table} AFTER INSERT ON ${table} WHEN NEW.cp_id IS NULL
    BEGIN INSERT INTO counterparties (name, phone${extraCols}) VALUES (${nameExpr}, NEW.phone${extraVals});
      UPDATE ${table} SET cp_id = last_insert_rowid() WHERE id = NEW.id; END;`);
  trig('persons', 'NEW.name');
  trig('vendors', 'NEW.name');
  trig('suppliers', 'NEW.name', ', address, lat, lng', ', NEW.address, NEW.lat, NEW.lng');
  trig('users', 'COALESCE(NEW.name, NEW.login)');
  for (const [t, nameExpr, extra] of [['persons', 'name', ''], ['vendors', 'name', ''], ['suppliers', 'name', ', address, lat, lng'], ['users', 'COALESCE(name, login)', '']]) {
    if (!ok(t, ['cp_id', 'name', 'phone', ...(extra ? ['address', 'lat', 'lng'] : [])])) continue;
    for (const r of db.prepare(`SELECT id, ${nameExpr} AS name, phone${extra} FROM ${t} WHERE cp_id IS NULL`).all()) {
      const cp = Number(db.prepare('INSERT INTO counterparties (name, phone, address, lat, lng) VALUES (?, ?, ?, ?, ?)').run(r.name, r.phone ?? null, r.address ?? null, r.lat ?? null, r.lng ?? null).lastInsertRowid);
      db.prepare(`UPDATE ${t} SET cp_id = ? WHERE id = ?`).run(cp, r.id);
    }
  }
}

// ---------------------------------------------------------------- reading
const isHidden = (db, u) => u.is_test || db.prepare('SELECT code FROM roles WHERE id = ?').get(u.role_id)?.code === 'admin';
function membersOf(db, cpId) {
  const agents = new Set(agentIds(db));
  const out = [];
  for (const p of db.prepare('SELECT id, name, phone, active FROM persons WHERE cp_id = ?').all(cpId)) out.push({ role: 'person', ...p, balance: personBalance(db, p.id) });
  for (const s of db.prepare('SELECT id, name, phone, active FROM suppliers WHERE cp_id = ?').all(cpId)) out.push({ role: 'household', ...s, balance: -r2(supplierBalance(db, s.id)) });
  for (const v of db.prepare('SELECT id, name, phone, active FROM vendors WHERE cp_id = ?').all(cpId)) out.push({ role: 'vendor', ...v, balance: -vendorBalance(db, v.id) });
  for (const u of db.prepare('SELECT id, COALESCE(name, login) AS name, phone, active, is_test, role_id, COALESCE(no_login, 0) AS no_login FROM users WHERE cp_id = ?').all(cpId)) {
    if (isHidden(db, u)) continue;
    const role = agents.has(u.id) || db.prepare("SELECT 1 FROM roles WHERE id = ? AND code = 'agent'").get(u.role_id) ? 'agent' : 'staff';
    // an agent's balance includes the cash they hold (their cashbox) and goods at their fault
    out.push({ role, id: u.id, name: u.name, phone: u.phone, active: u.active, no_login: !!u.no_login, balance: role === 'agent' ? agentTotal(db, u.id) : staffBalance(db, u.id) });
  }
  return out.map((m) => ({ ...m, role_label: CP_ROLES[m.role], active: !!m.active, balance: r2(m.balance || 0) }));
}
function card(db, cp) {
  const members = membersOf(db, cp.id);
  return { key: `cp:${cp.id}`, id: cp.id, cp_id: cp.id, name: cp.name, phone: cp.phone, address: cp.address, lat: cp.lat, lng: cp.lng, note: cp.note, created_at: cp.created_at,
    roles: [...new Set(members.map((m) => m.role))], active: !members.length || members.some((m) => m.active),
    balance: r2(members.reduce((a, m) => a + m.balance, 0)), members };
}
export function listCounterparties(db, { q = '', role = '', all = false } = {}) {
  const qq = String(q || '').trim().toLowerCase();
  const digits = qq.replace(/\D/g, '');
  return db.prepare('SELECT * FROM counterparties ORDER BY name').all().map((c) => card(db, c))
    // a counterparty with only hidden members (the admin, test users) is not listed
    .filter((c) => c.members.length || !db.prepare('SELECT 1 FROM users WHERE cp_id = ?').get(c.id))
    .filter((c) => (all || c.active) && (!role || c.roles.includes(role))
      && (!qq || c.name.toLowerCase().includes(qq) || (digits.length >= 2 && String(c.phone ?? '').includes(digits)) || String(c.address ?? '').toLowerCase().includes(qq)))
    .sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name));
}
const cpRow = (db, id) => db.prepare('SELECT * FROM counterparties WHERE id = ?').get(Number(String(id).replace(/^cp:/, '')));
export function counterpartyCard(db, key) {
  const cp = cpRow(db, key);
  return cp ? card(db, cp) : null;
}
// One statement for everything the counterparty did with us, newest first;
// amount: + they owe us more, − we owe them more.
export function counterpartyStatement(db, key) {
  const c = counterpartyCard(db, key);
  if (!c) return null;
  const rows = [];
  const docLabel = (type, n) => (type ? `${({ sale: 'S', return: 'Q', purchase: 'XK', vendor_pay: 'YT', vendor_return: 'VQ', staff_pay: 'IP', salary: 'OY', bonus: 'BN', fine: 'JR' })[type] ?? type}-${n}` : null);
  const party = (type, id, role, sign) => {
    for (const e of db.prepare(`SELECT e.amount, e.kind, e.note, e.at, d.type, d.number FROM party_entries e LEFT JOIN docs d ON d.id = e.doc_id
      WHERE e.party_type = ? AND e.party_id = ?`).all(type, id)) rows.push({ at: e.at, role, what: e.note || e.kind, doc: docLabel(e.type, e.number), amount: r2(sign * e.amount) });
  };
  for (const m of c.members) {
    if (m.role === 'person') {
      const o = db.prepare('SELECT opening_balance FROM persons WHERE id = ?').get(m.id)?.opening_balance;
      if (o) rows.push({ at: '0000', role: 'person', what: "Boshlang'ich", doc: null, amount: r2(o) });
      party('person', m.id, 'person', 1);
    }
    if (m.role === 'staff' || m.role === 'agent') party('staff', m.id, m.role, 1);
    if (m.role === 'vendor') {
      const o = db.prepare('SELECT opening_balance FROM vendors WHERE id = ?').get(m.id)?.opening_balance;
      if (o) rows.push({ at: '0000', role: 'vendor', what: "Boshlang'ich", doc: null, amount: r2(-o) });
      party('vendor', m.id, 'vendor', -1);
    }
    if (m.role === 'household') {
      const st = householdStatement(db, m.id, { limit: 100000 });
      if (st?.opening) rows.push({ at: '0000', role: 'household', what: "Boshlang'ich", doc: null, amount: r2(-st.opening) });
      for (const e of st?.entries ?? []) {
        if (e.kind === 'payment' && e.voided_at) continue;
        const amt = e.kind === 'payment' ? e.amount : -e.amount; // milk we took: we owe more; a payment: we owe less
        rows.push({ at: e.at, role: 'household', what: e.kind === 'pickup' ? `${e.product_name} ${e.quantity} ${e.unit} × ${e.price}` : e.kind === 'payment' ? "To'lov" : (e.note || 'Tuzatish'),
          doc: e.kind === 'payment' ? `TL-${e.number}` : e.shift_number ? `Smena ${e.shift_number}` : null, amount: r2(amt) });
      }
    }
  }
  rows.sort((a, b) => a.at.localeCompare(b.at));
  let run = 0;
  for (const r of rows) { run = r2(run + r.amount); r.balance = run; r.role_label = CP_ROLES[r.role]; if (r.at === '0000') r.at = null; }
  return { ...c, entries: rows.reverse() };
}

// ---------------------------------------------------------------- writing
function plainRole(db, code, name) {
  const r = db.prepare('SELECT id FROM roles WHERE code = ?').get(code);
  if (r) return r.id;
  return Number(db.prepare("INSERT INTO roles (code, name, permissions) VALUES (?, ?, '[]')").run(code, name).lastInsertRowid);
}
const hasRole = (db, cpId, role) => membersOf(db, cpId).some((m) => m.role === role);
// Open one role for a counterparty (in its own section). Staff and agents get no login.
export function addRole(db, key, role, actor) {
  const cp = cpRow(db, key);
  if (!cp) fail('Kontragent topilmadi');
  if (!CP_ROLES[role]) fail("Noto'g'ri tur");
  if (hasRole(db, cp.id, role)) fail(`"${cp.name}" allaqachon ${CP_ROLES[role].toLowerCase()} sifatida bor`);
  if (role === 'person') return Number(db.prepare('INSERT INTO persons (name, phone, cp_id) VALUES (?, ?, ?)').run(cp.name, cp.phone, cp.id).lastInsertRowid);
  if (role === 'vendor') return Number(db.prepare('INSERT INTO vendors (name, phone, cp_id) VALUES (?, ?, ?)').run(cp.name, cp.phone, cp.id).lastInsertRowid);
  if (role === 'household') {
    return Number(db.prepare('INSERT INTO suppliers (name, phone, address, lat, lng, created_by, cp_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(cp.name, cp.phone, cp.address, cp.lat, cp.lng, actor ?? null, cp.id).lastInsertRowid);
  }
  // staff / agent without a login (an unguessable one that cannot sign in)
  const roleId = role === 'agent' ? plainRole(db, 'agent', 'Agent') : plainRole(db, 'plain_staff', 'Oddiy xodim');
  return Number(db.prepare('INSERT INTO users (login, name, phone, password_hash, role_id, no_login, cp_id) VALUES (?, ?, ?, ?, ?, 1, ?)')
    .run(`cp${cp.id}-${randomUUID().slice(0, 8)}`, cp.name, cp.phone, bcrypt.hashSync(randomUUID(), 4), roleId, cp.id).lastInsertRowid);
}
// A new counterparty from "Kontragentlar", with the roles ticked opened at once.
export function createCounterparty(db, b, actor) {
  const name = String(b?.name ?? '').trim().slice(0, 120);
  if (!name) fail('Ismini yozing');
  const phone = cleanPhone(b.phone);
  return db.transaction(() => {
    const id = Number(db.prepare('INSERT INTO counterparties (name, phone, address, lat, lng, note) VALUES (?, ?, ?, ?, ?, ?)')
      .run(name, phone, b.address ? String(b.address).slice(0, 250) : null, coord(b.lat), coord(b.lng), b.note ?? null).lastInsertRowid);
    for (const role of [...new Set(Array.isArray(b.roles) ? b.roles : [])]) addRole(db, `cp:${id}`, role, actor);
    return `cp:${id}`;
  })();
}
// Name, phone, address, location: on the card only; they go to every record.
export function updateCounterparty(db, key, b) {
  const cp = cpRow(db, key);
  if (!cp) fail('Kontragent topilmadi');
  const name = b.name === undefined ? cp.name : String(b.name ?? '').trim().slice(0, 120);
  if (!name) fail('Ismini yozing');
  const v = { name, phone: b.phone === undefined ? cp.phone : cleanPhone(b.phone), address: b.address === undefined ? cp.address : (b.address ? String(b.address).slice(0, 250) : null),
    lat: b.lat === undefined ? cp.lat : coord(b.lat), lng: b.lng === undefined ? cp.lng : coord(b.lng), note: b.note === undefined ? cp.note : b.note ?? null };
  db.transaction(() => {
    db.prepare('UPDATE counterparties SET name = ?, phone = ?, address = ?, lat = ?, lng = ?, note = ? WHERE id = ?').run(v.name, v.phone, v.address, v.lat, v.lng, v.note, cp.id);
    syncMembers(db, cp.id);
  })();
  return `cp:${cp.id}`;
}
function syncMembers(db, cpId) {
  const cp = cpRow(db, cpId);
  db.prepare('UPDATE persons SET name = ?, phone = ? WHERE cp_id = ?').run(cp.name, cp.phone, cp.id);
  db.prepare('UPDATE vendors SET name = ?, phone = ? WHERE cp_id = ?').run(cp.name, cp.phone, cp.id);
  db.prepare('UPDATE suppliers SET name = ?, phone = ?, address = ?, lat = ?, lng = ? WHERE cp_id = ?').run(cp.name, cp.phone, cp.address, cp.lat, cp.lng, cp.id);
  db.prepare('UPDATE users SET name = ?, phone = ? WHERE cp_id = ?').run(cp.name, cp.phone, cp.id);
}
// A record changed in its own section (e.g. a collector marking a household on the map):
// the counterparty and its other records follow.
export function memberChanged(db, role, id) {
  const t = TABLE[role];
  const r = db.prepare(`SELECT * FROM ${t} WHERE id = ?`).get(id);
  if (!r?.cp_id) return;
  const cp = cpRow(db, r.cp_id);
  db.prepare('UPDATE counterparties SET name = ?, phone = ?, address = ?, lat = ?, lng = ? WHERE id = ?')
    .run((t === 'users' ? r.name || r.login : r.name) ?? cp.name, r.phone ?? null, t === 'suppliers' ? r.address : cp.address, t === 'suppliers' ? r.lat : cp.lat, t === 'suppliers' ? r.lng : cp.lng, cp.id);
  syncMembers(db, cp.id);
}
// Opening a record in a section with an existing counterparty: its data, and only one of each role.
export function pickCounterparty(db, cpId, role) {
  if (!cpId) return null;
  const cp = cpRow(db, cpId);
  if (!cp) fail('Kontragent topilmadi');
  if (hasRole(db, cp.id, role)) fail(`"${cp.name}" allaqachon ${CP_ROLES[role].toLowerCase()} sifatida bor`);
  return cp;
}

// ---------------------------------------------------------------- prices
export const memberKey = (role, id) => `${ROLE_PRICE_KEY[role]}:${id}`;
// the price keys of a buyer: their counterparty card, then the record itself; and their roles
export function priceKeysOf(db, role, id) {
  const row = db.prepare(`SELECT cp_id FROM ${TABLE[role]} WHERE id = ?`).get(id);
  if (!row?.cp_id) return { keys: [memberKey(role, id)], roles: [role] };
  const ms = membersOf(db, row.cp_id);
  return { keys: [`cp:${row.cp_id}`, ...ms.map((m) => memberKey(m.role, m.id))], roles: [...new Set([role, ...ms.map((m) => m.role)])] };
}
