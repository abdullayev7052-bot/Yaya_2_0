import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { BUILTIN_ROLES, V3_TO_V4, PERMISSION_KEYS } from '../permissions.js';
import { moveHandsToStages } from '../erp/stages.js';
import { upgradeToV3 } from './legacy.js';
import { migrateUnitLimits, seedErp, setupErp } from '../erp/schema.js';
import { migrateAgentPrices } from '../erp/prices.js';
import { agentIds } from '../erp/sales.js';
import { openMadeLeftovers } from '../erp/batches.js';
import { gatherStageMinus } from '../erp/common.js';
import bcrypt from 'bcryptjs';

export const SCHEMA_VERSION = 4;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY,
  code TEXT UNIQUE,                       -- set for built-in roles only
  name TEXT NOT NULL,
  permissions TEXT NOT NULL DEFAULT '[]', -- JSON array of permission keys
  locked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Every staff member: owner, manager, storekeeper, accountant, milk collector.
-- is_test users (the in-panel app tester) never count in reports or debts.
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  login TEXT UNIQUE NOT NULL,
  name TEXT,
  phone TEXT,
  password_hash TEXT NOT NULL,
  role_id INTEGER REFERENCES roles(id),
  is_test INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Device slots: a user can sign in only on as many devices as they have slots.
-- A slot is bound to a device id on first sign-in; the admin can free it.
CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT,
  device_id TEXT,
  device_label TEXT,
  bound_at TEXT,
  last_seen_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_devices_user ON devices(user_id);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS files (
  key TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- opening_balance: what we owed the supplier when entered into Yaya
-- (positive = we owe them, negative = they owe us).
CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  note TEXT,
  opening_balance REAL NOT NULL DEFAULT 0,
  lat REAL,
  lng REAL,
  address2 TEXT,
  lat2 REAL,
  lng2 REAL,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'kg',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- price may be empty for a supplier added in the field; a shift cannot be
-- accepted until every supplier in it has a price.
CREATE TABLE IF NOT EXISTS supplier_products (
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  price REAL CHECK (price IS NULL OR price >= 0),
  is_default INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (supplier_id, product_id)
);

-- Which collector (user) is responsible for which suppliers.
CREATE TABLE IF NOT EXISTS employee_suppliers (
  employee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (employee_id, supplier_id)
);

-- Every household is visible to every collector by default. This table lists the
-- exceptions: households explicitly HIDDEN from a particular employee (set in the
-- panel). A row here means "do not show this household to this employee".
CREATE TABLE IF NOT EXISTS employee_hidden_suppliers (
  employee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  PRIMARY KEY (employee_id, supplier_id)
);

-- A shift is a draft while open: nothing in it counts anywhere. Closing it
-- freezes its contents; accepting it makes it real (stock, debts, cost).
-- open -> closed -> accepted | cancelled. A cancelled shift can be copied into
-- a new open shift with the same number and the next copy_no.
CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY,
  client_uuid TEXT UNIQUE NOT NULL,
  number INTEGER NOT NULL,
  copy_no INTEGER NOT NULL DEFAULT 0,
  copied_from INTEGER REFERENCES shifts(id),
  employee_id INTEGER NOT NULL REFERENCES users(id),
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','accepted','cancelled')),
  accepted_by TEXT,
  accepted_at TEXT,
  cancelled_by TEXT,
  cancelled_at TEXT,
  cancel_reason TEXT,
  reopened_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_shifts_employee ON shifts(employee_id, status);
CREATE INDEX IF NOT EXISTS idx_shifts_status ON shifts(status, opened_at);

-- Real accepted quantity per product, entered by the accepting staff when a shift
-- is accepted (the "difference" feature). The gap between this and what the
-- collector wrote is the company's own surplus/shortfall; it NEVER touches a
-- household's balance (households are always paid for what the collector wrote).
CREATE TABLE IF NOT EXISTS shift_accepts (
  shift_id INTEGER NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  real_quantity REAL NOT NULL,
  PRIMARY KEY (shift_id, product_id)
);

-- One pickup. price is stamped when the shift is accepted.
CREATE TABLE IF NOT EXISTS collections (
  id INTEGER PRIMARY KEY,
  client_uuid TEXT UNIQUE NOT NULL,
  shift_uuid TEXT NOT NULL REFERENCES shifts(client_uuid),
  employee_id INTEGER NOT NULL REFERENCES users(id),
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  quantity REAL NOT NULL CHECK (quantity > 0),
  price REAL,
  collected_at TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  edited_at TEXT,
  edited_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_collections_time ON collections(collected_at);
CREATE INDEX IF NOT EXISTS idx_collections_supplier ON collections(supplier_id, collected_at);
CREATE INDEX IF NOT EXISTS idx_collections_shift ON collections(shift_uuid);

-- Money paid to a supplier. Counts immediately, whatever the shift state.
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY,
  client_uuid TEXT UNIQUE NOT NULL,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  amount REAL NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL DEFAULT 'cash' CHECK (method IN ('cash','card','transfer')),
  note TEXT,
  paid_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  employee_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  voided_at TEXT,
  void_reason TEXT,
  voided_by TEXT
);

-- Links a Telegram chat to a household (by its phone). A phone that is not in
-- the suppliers table can never register. chat_id is unique so one chat maps to
-- one household; a household's phone change re-links on next registration.
CREATE TABLE IF NOT EXISTS tg_households (
  chat_id TEXT PRIMARY KEY,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  phone TEXT,
  tg_name TEXT,
  linked_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tg_households_supplier ON tg_households(supplier_id);
-- Rahbar boti: which message shows which hand-over / expense (open: still has its buttons)
CREATE TABLE IF NOT EXISTS tg_leader_msgs (
  chat_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  ref_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  open INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (chat_id, kind, ref_id)
);

-- Manual balance corrections. delta is signed so'm added to the balance
-- (positive increases our debt). Grouped by batch_id when several are saved together.
CREATE TABLE IF NOT EXISTS adjustments (
  id INTEGER PRIMARY KEY,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  delta INTEGER NOT NULL,
  note TEXT,
  batch_id TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_payments_supplier ON payments(supplier_id, paid_at);

-- Collector shifts deleted from the panel before they were accepted. The phone
-- that made one drops its copy (bootstrap lists these) and a late upload of it or
-- its entries is quietly ignored, so a deleted shift never comes back.
CREATE TABLE IF NOT EXISTS deleted_shifts (
  client_uuid TEXT PRIMARY KEY,
  employee_id INTEGER,
  label TEXT,
  deleted_by TEXT,
  deleted_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Offline corrections from phones already applied (makes re-sends harmless).
CREATE TABLE IF NOT EXISTS applied_ops (
  uuid TEXT PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Business events (shift closed/accepted/cancelled...). Prepared for Telegram
-- notifications: a sender will deliver rows with delivered_at IS NULL.
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  delivered_at TEXT
);

-- Encrypted-at-rest is not needed here (server disk); these are automatic
-- safety copies taken before destructive actions, kept for 3 days.
CREATE TABLE IF NOT EXISTS backups (
  id INTEGER PRIMARY KEY,
  reason TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  data BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT
);
`;

const tableExists = (db, t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);

function seedRoles(db) {
  const ins = db.prepare('INSERT OR IGNORE INTO roles (code, name, permissions, locked) VALUES (?, ?, ?, ?)');
  for (const r of BUILTIN_ROLES) ins.run(r.code, r.name, JSON.stringify(r.perms), r.locked);
}

// Permissions added in a later version are granted to the built-in roles that
// should have them by default, on an already-upgraded database. Only brand-new
// permission keys are added, so an admin's own edits are never overwritten.
const NEW_ROLE_PERMS = {
  collector: ['suppliers.location', 'collect.view_own_shifts', 'collect.detail_own'],
  // Accountants set prices and edit household data from the app now.
  viewer: ['suppliers.edit', 'suppliers.location', 'prices.manage', 'diff.view'],
  // Whoever accepts shifts may see the accepted-quantity difference.
  manager: ['diff.view'],
  storekeeper: ['diff.view', 'stock.transfer', 'stock.inventory', 'stock.writeoff'],
};
// Yaya 2.0 warehouse permissions for the manager (everything but structure and opening stock).
NEW_ROLE_PERMS.manager.push('stock.view_all', 'stock.costs', 'stock.transfer', 'stock.inventory', 'stock.writeoff', 'stock.cancel', 'alerts.view', 'stock.expire');
NEW_ROLE_PERMS.storekeeper.push('stock.expire');
// Production (stage 2): the manager sees all shifts and approves over-limit tasks.
NEW_ROLE_PERMS.manager.push('prod.view', 'prod.approve');
// Finance (stage 6): the manager sees money and runs cashboxes and vendors.
NEW_ROLE_PERMS.manager.push('finance.view', 'finance.cash', 'finance.vendors');
// Sales (stage 11): the manager sees and runs shops, vehicles and agents (prices stay with the admin).
NEW_ROLE_PERMS.manager.push('sales.view', 'sales.manage', 'sales.load', 'sales.cash');
// 11.3: the storekeeper loads the agents' vehicles in the morning.
NEW_ROLE_PERMS.storekeeper.push('sales.load');
// Ta'minot: the manager buys from suppliers.
NEW_ROLE_PERMS.manager.push('supply.view', 'supply.manage');
// Ordinary sales (POS) on the monoblock: the storekeeper and the manager.
NEW_ROLE_PERMS.manager.push('sales.pos');
NEW_ROLE_PERMS.storekeeper.push('sales.pos');
function backfillNewPermissions(db) {
  // the supervisor became a job of its own (2026-12-28): the old template, if nobody changed it
  const sup = db.prepare("SELECT id, permissions FROM roles WHERE code = 'supervisor'").get();
  if (sup?.permissions === JSON.stringify(['sales.agent', 'sales.view'])) db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify(BUILTIN_ROLES.find((r) => r.code === 'supervisor').perms), sup.id);
  for (const [code, keys] of Object.entries(NEW_ROLE_PERMS)) {
    const row = db.prepare('SELECT id, permissions FROM roles WHERE code = ?').get(code);
    if (!row) continue;
    const perms = new Set(JSON.parse(row.permissions || '[]'));
    const before = perms.size;
    for (const k of keys) perms.add(k);
    if (perms.size !== before) db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify([...perms]), row.id);
  }
}

// No roles (2026-12-04): everyone but the owner gets their template's permissions as
// their own list and its name as their position, and stops pointing at the template.
// Nothing anyone may do changes. Runs at every start (and after a restore): only
// people still without a list of their own are touched.
export function detachRoles(db) {
  const rows = db.prepare(`SELECT u.id, u.position, r.name, r.permissions FROM users u JOIN roles r ON r.id = u.role_id
    WHERE u.permissions IS NULL AND COALESCE(r.code, '') <> 'admin'`).all();
  const upd = db.prepare('UPDATE users SET permissions = ?, position = ?, role_id = NULL WHERE id = ?');
  for (const u of rows) {
    const keys = JSON.parse(u.permissions || '[]').filter((k) => PERMISSION_KEYS.has(k));
    // people kept only for their balance (no login) carry no position
    const pos = u.position ?? (u.name === 'Oddiy xodim' ? null : u.name);
    upd.run(JSON.stringify(keys), pos, u.id);
  }
  // a person pointing at no template and with no list: nothing allowed
  db.prepare("UPDATE users SET permissions = '[]' WHERE permissions IS NULL AND role_id IS NULL").run();
  return rows.length;
}

// Ruxsatlar split (2026-12-05): some ticks became several. Once per database (also a
// restored backup, which brings its own settings): everyone gets the new parts that
// match what they could already do, so nobody loses work. Two things on purpose do not
// carry over: seeing every cashbox now needs 7.4 (finance.cash alone showed them all —
// the Seh kassa keeper saw the Asosiy kassa) and the household balance tick (debts.view)
// no longer shows vendors', customers' and staff balances.
export function splitPermissions(db) {
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'perm_split_v1'").get()) return 0;
  const kept = (userId, where) => !!db.prepare(`SELECT 1 FROM warehouse_keepers k JOIN warehouses w ON w.id = k.warehouse_id WHERE k.user_id = ? AND ${where} LIMIT 1`).get(userId);
  const grow = (perms, userId) => {
    const has = (...k) => k.some((x) => perms.has(x));
    const add = (...k) => k.forEach((x) => perms.add(x));
    if (has('prod.pack')) add('prod.pack_store');
    if (userId) {
      if (kept(userId, "w.stage_code = 'incubator'")) add('prod.incubator');
      if (kept(userId, "w.stage_code = 'cold'")) add('prod.cold');
    }
    if (has('prod.work', 'prod.pour', 'prod.pack', 'prod.cap', 'prod.reprocess') || (userId && kept(userId, 'w.is_stage = 1'))) add('prod.history_own', 'prod.cancel_own');
    if (has('stock.transfer') || (userId && kept(userId, '1 = 1'))) add('stock.received', 'stock.docs_own');
    if (has('stock.cancel')) add('stock.cancel_own');
    if (has('sales.pos')) add('sales.pos_return', 'sales.pos_own', 'sales.pos_cancel_own', 'sales.pos_all');
    // company cashboxes only (an agent's own cashbox is not one)
    const cashKeeper = userId && db.prepare("SELECT 1 FROM cashbox_keepers k JOIN cashboxes c ON c.id = k.cashbox_id WHERE k.user_id = ? AND COALESCE(c.kind, '') <> 'agent' LIMIT 1").get(userId);
    if (cashKeeper) add('finance.cash_in', 'finance.own', 'finance.keeper');
    if (has('finance.cash')) add('finance.cash_in', 'finance.own', 'finance.keeper', 'finance.cancel');
    if (has('finance.view')) add('finance.own', 'finance.keeper', 'finance.pnl', 'debts.view', 'balances.vendors', 'balances.customers', 'balances.staff');
    return perms;
  };
  const upd = db.prepare('UPDATE users SET permissions = ? WHERE id = ?');
  let n = 0;
  for (const u of db.prepare('SELECT id, permissions FROM users WHERE permissions IS NOT NULL').all()) {
    const before = new Set(JSON.parse(u.permissions || '[]'));
    const after = grow(new Set(before), u.id);
    if (after.size !== before.size) { upd.run(JSON.stringify([...after].filter((k) => PERMISSION_KEYS.has(k))), u.id); n += 1; }
  }
  for (const r of db.prepare("SELECT id, permissions FROM roles WHERE COALESCE(code, '') <> 'admin'").all()) {
    const before = new Set(JSON.parse(r.permissions || '[]'));
    const after = grow(new Set(before), null);
    if (after.size !== before.size) db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify([...after]), r.id);
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('perm_split_v1', '1') ON CONFLICT(key) DO NOTHING").run();
  return n;
}

// 5.7 "Boshqa omborlardagi mahsulotni sotish" (2026-12-06): on for everyone who may sell at
// the till (5.1) — once per database (also a restored backup); it can be switched off later.
export function grantPosAny(db) {
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'perm_pos_any_v1'").get()) return 0;
  let n = 0;
  const add = (list) => { const s = new Set(JSON.parse(list || '[]')); if (!s.has('sales.pos') || s.has('sales.pos_any')) return null; s.add('sales.pos_any'); return JSON.stringify([...s]); };
  for (const u of db.prepare('SELECT id, permissions FROM users WHERE permissions IS NOT NULL').all()) {
    const next = add(u.permissions);
    if (next) { db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(next, u.id); n += 1; }
  }
  for (const r of db.prepare("SELECT id, permissions FROM roles WHERE COALESCE(code, '') <> 'admin'").all()) {
    const next = add(r.permissions);
    if (next) db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(next, r.id);
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('perm_pos_any_v1', '1') ON CONFLICT(key) DO NOTHING").run();
  return n;
}

// 5.8 "Oddiy savdoda mijoz balansini ko'rish" (2026-12-06): on once for everyone (and every
// template) with 5.1 or 5.2, so nobody loses the balance until it is switched off.
export function grantPosBalance(db) {
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'perm_pos_balance_v1'").get()) return 0;
  let n = 0;
  const add = (list) => { const s = new Set(JSON.parse(list || '[]')); if (!(s.has('sales.pos') || s.has('sales.pos_return')) || s.has('sales.pos_balance')) return null; s.add('sales.pos_balance'); return JSON.stringify([...s]); };
  for (const u of db.prepare('SELECT id, permissions FROM users WHERE permissions IS NOT NULL').all()) {
    const next = add(u.permissions);
    if (next) { db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(next, u.id); n += 1; }
  }
  for (const r of db.prepare("SELECT id, permissions FROM roles WHERE COALESCE(code, '') <> 'admin'").all()) {
    const next = add(r.permissions);
    if (next) db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(next, r.id);
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('perm_pos_balance_v1', '1') ON CONFLICT(key) DO NOTHING").run();
  return n;
}

// 6.6 "Agentlar kassasi va foydasini ko'rish" (2026-12-19): on once for everyone (and every
// template) who runs the agents (6.5); the storekeepers do not see it any more.
export function grantAgentMoney(db) {
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'perm_agent_money_v1'").get()) return 0;
  let n = 0;
  const add = (list) => { const s = new Set(JSON.parse(list || '[]')); if (!s.has('sales.manage') || s.has('sales.agent_money')) return null; s.add('sales.agent_money'); return JSON.stringify([...s]); };
  for (const u of db.prepare('SELECT id, permissions FROM users WHERE permissions IS NOT NULL').all()) {
    const next = add(u.permissions);
    if (next) { db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(next, u.id); n += 1; }
  }
  for (const r of db.prepare("SELECT id, permissions FROM roles WHERE COALESCE(code, '') <> 'admin'").all()) {
    const next = add(r.permissions);
    if (next) db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(next, r.id);
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('perm_agent_money_v1', '1') ON CONFLICT(key) DO NOTHING").run();
  return n;
}

// 6.7 "Buyurtmalar bo'limi" (2026-12-24): on once for everyone (and every template) who loads,
// sees or runs the agents (6.2, 6.4, 6.5).
export function grantOrderTotals(db) {
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'perm_order_totals_v1'").get()) return 0;
  let n = 0;
  const add = (list) => { const s = new Set(JSON.parse(list || '[]')); if (!['sales.load', 'sales.view', 'sales.manage'].some((k) => s.has(k)) || s.has('sales.totals')) return null; s.add('sales.totals'); return JSON.stringify([...s]); };
  for (const u of db.prepare('SELECT id, permissions FROM users WHERE permissions IS NOT NULL').all()) {
    const next = add(u.permissions);
    if (next) { db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(next, u.id); n += 1; }
  }
  for (const r of db.prepare("SELECT id, permissions FROM roles WHERE COALESCE(code, '') <> 'admin'").all()) {
    const next = add(r.permissions);
    if (next) db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(next, r.id);
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('perm_order_totals_v1', '1') ON CONFLICT(key) DO NOTHING").run();
  return n;
}

// 4.12 "Yaroqsizga o'tkazish" (2026-12-06): on once for everyone with 4.7 Hisobdan chiqarish who
// is a full keeper of a Tayyor mahsulot ombori (also after a restore); it can be switched off later.
export function grantExpire(db) {
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'perm_expire_v1'").get()) return 0;
  let n = 0;
  const keeps = db.prepare(`SELECT 1 FROM warehouse_keepers k JOIN warehouses w ON w.id = k.warehouse_id
    WHERE k.user_id = ? AND COALESCE(k.kind, 'full') = 'full' AND (w.kind = 'finished' OR w.stage_code = 'finished') AND w.active = 1`);
  for (const u of db.prepare('SELECT id, permissions FROM users WHERE permissions IS NOT NULL').all()) {
    const s = new Set(JSON.parse(u.permissions || '[]'));
    if (!s.has('stock.writeoff') || s.has('stock.expire') || !keeps.get(u.id)) continue;
    s.add('stock.expire');
    db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify([...s]), u.id);
    n += 1;
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('perm_expire_v1', '1') ON CONFLICT(key) DO NOTHING").run();
  return n;
}

// A built-in role that was taken out: its people go (or, if other records point at
// them, are switched off), and the role goes once nobody has it.
export function retireRole(db, code) {
  const role = db.prepare('SELECT id FROM roles WHERE code = ?').get(code);
  if (!role) return;
  for (const u of db.prepare('SELECT id FROM users WHERE role_id = ?').all(role.id)) {
    db.prepare('DELETE FROM devices WHERE user_id = ?').run(u.id);
    try { db.prepare('DELETE FROM users WHERE id = ?').run(u.id); } catch { db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(u.id); }
  }
  if (!db.prepare('SELECT 1 FROM users WHERE role_id = ?').get(role.id)) db.prepare('DELETE FROM roles WHERE id = ?').run(role.id);
}

// Full reset ("Butun tizimni tozalash"): every row of every table goes — staff and
// their passwords / PINs, households, shifts, payments, cash, warehouses, products,
// recipes, plans, settings, integrations, the logo, the journal. Only the automatic
// safety copies stay (so the reset can be undone for 3 days) and the server's own
// token secret. Then the system starts as if new: built-in roles, units, reasons,
// the main cashbox and the stages, and ONE admin with the login and password given.
export function resetAll(db, { login, password }) {
  const keep = new Set(['backups', 'sqlite_sequence']);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((t) => t.name).filter((t) => !keep.has(t));
  const secret = db.prepare("SELECT value FROM settings WHERE key = 'jwt_secret'").get()?.value;
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      for (const t of tables) db.exec(`DELETE FROM ${t}`);
      if (secret) db.prepare("INSERT INTO settings (key, value) VALUES ('jwt_secret', ?)").run(secret);
      seedRoles(db);
      seedErp(db);
      const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)')
        .run(login, 'Admin', bcrypt.hashSync(password, 10), roleIdByCode(db, 'admin')).lastInsertRowid);
      ensureDeviceSlots(db, id);
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

export const roleIdByCode = (db, code) => db.prepare('SELECT id FROM roles WHERE code = ?').get(code)?.id;

// Admins get 3 device slots (phone, laptop, spare), everyone else 1.
export function ensureDeviceSlots(db, userId) {
  if (db.prepare('SELECT 1 FROM devices WHERE user_id = ?').get(userId)) return;
  const u = db.prepare('SELECT u.role_id, r.code FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = ?').get(userId);
  const n = u?.code === 'admin' ? 3 : 1;
  for (let i = 1; i <= n; i++) db.prepare('INSERT INTO devices (user_id, name) VALUES (?, ?)').run(userId, `Qurilma ${i}`);
}

// v3 -> v4: panel users and collectors become one users table; warehouses go;
// shifts get numbers and the draft/accept lifecycle; FKs point to users.
function migrateV3toV4(db) {
  db.pragma('foreign_keys = OFF');
  db.transaction(() => {
    // 1. roles: translate permission keys; admin-level panel access stays with admin only
    for (const r of db.prepare('SELECT * FROM roles').all()) {
      const old = JSON.parse(r.permissions || '[]');
      // Built-in roles also receive the new defaults; customisations are kept.
      const defaults = BUILTIN_ROLES.find((b) => b.code && b.code === r.code)?.perms ?? [];
      const next = new Set([...old.flatMap((k) => V3_TO_V4[k] ?? []), ...defaults].filter((k) => PERMISSION_KEYS.has(k)));
      db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify([...next]), r.id);
    }
    db.prepare("UPDATE roles SET name = 'Buxgalter' WHERE code = 'viewer' AND name = 'Kuzatuvchi (buxgalter)'").run();

    // 2. unified users
    db.exec(`ALTER TABLE users RENAME TO users_v3`);
    db.exec(SCHEMA.slice(SCHEMA.indexOf('CREATE TABLE IF NOT EXISTS users'), SCHEMA.indexOf('-- Device slots')));
    db.exec(`INSERT INTO users (id, login, name, password_hash, role_id, active, created_at)
      SELECT id, login, name, password_hash, role_id, active, created_at FROM users_v3`);
    const map = new Map();
    const collector = roleIdByCode(db, 'collector');
    for (const e of db.prepare('SELECT * FROM employees ORDER BY id').all()) {
      let login = e.phone;
      while (db.prepare('SELECT 1 FROM users WHERE login = ?').get(login)) login += '_1';
      const id = db.prepare(`INSERT INTO users (login, name, phone, password_hash, role_id, is_test, active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(login, e.name, e.phone, e.pin_hash, e.role_id ?? collector, e.is_test, e.active, e.created_at).lastInsertRowid;
      map.set(e.id, Number(id));
    }
    const m = (id) => (id == null ? null : map.get(id) ?? null);

    // 3. rebuild dependent tables
    const rows = (t) => (tableExists(db, t) ? db.prepare(`SELECT * FROM ${t}`).all() : []);
    const oldAssign = rows('employee_suppliers');
    const oldShifts = rows('shifts').sort((a, b) => a.opened_at.localeCompare(b.opened_at) || a.id - b.id);
    const oldCols = rows('collections');
    const oldPays = rows('payments');
    const oldSp = rows('supplier_products');
    const oldSuppliers = rows('suppliers');
    for (const t of ['employee_suppliers', 'collections', 'shifts', 'payments', 'supplier_products', 'suppliers', 'employees', 'warehouses', 'users_v3']) {
      if (tableExists(db, t)) db.exec(`DROP TABLE ${t}`);
    }
    db.exec(SCHEMA);
    for (const s of oldSuppliers) {
      db.prepare(`INSERT INTO suppliers (id, name, phone, address, note, opening_balance, lat, lng, active, created_at)
        VALUES (@id, @name, @phone, @address, @note, @opening_balance, @lat, @lng, @active, @created_at)`).run({ lat: null, lng: null, ...s });
    }
    for (const sp of oldSp) db.prepare('INSERT INTO supplier_products VALUES (?, ?, ?, ?)').run(sp.supplier_id, sp.product_id, sp.price, sp.is_default);
    for (const a of oldAssign) if (m(a.employee_id)) db.prepare('INSERT OR IGNORE INTO employee_suppliers VALUES (?, ?, ?)').run(m(a.employee_id), a.supplier_id, a.sort_order);
    const status = { open: 'open', closed: 'closed', approved: 'accepted', rejected: 'cancelled' };
    oldShifts.forEach((s, i) => {
      if (!m(s.employee_id)) return;
      db.prepare(`INSERT INTO shifts (id, client_uuid, number, employee_id, opened_at, closed_at, status, accepted_by, accepted_at, cancelled_by, cancelled_at, cancel_reason)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(s.id, s.client_uuid, i + 1, m(s.employee_id), s.opened_at, s.closed_at, status[s.status] ?? 'closed',
        s.status === 'approved' ? s.reviewed_by : null, s.status === 'approved' ? s.reviewed_at : null,
        s.status === 'rejected' ? s.reviewed_by : null, s.status === 'rejected' ? s.reviewed_at : null, s.status === 'rejected' ? s.review_note : null);
    });
    const shiftSet = new Set(db.prepare('SELECT client_uuid FROM shifts').all().map((x) => x.client_uuid));
    for (const c of oldCols) {
      // Voided pickups were mistakes; pickups without a known shift cannot be placed.
      if (c.voided_at || !m(c.employee_id) || !shiftSet.has(c.shift_uuid)) continue;
      db.prepare(`INSERT INTO collections (id, client_uuid, shift_uuid, employee_id, supplier_id, product_id, quantity, price, collected_at, received_at, edited_at, edited_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(c.id, c.client_uuid, c.shift_uuid, m(c.employee_id), c.supplier_id, c.product_id, c.quantity, c.price,
        c.collected_at, c.received_at, c.edited_at, c.edited_by);
    }
    for (const p of oldPays) {
      db.prepare(`INSERT INTO payments (id, client_uuid, supplier_id, amount, method, note, paid_at, created_by, employee_id, created_at, voided_at, void_reason, voided_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(p.id, p.client_uuid, p.supplier_id, p.amount, p.method, p.note, p.paid_at, p.created_by,
        m(p.employee_id), p.created_at, p.voided_at, p.void_reason, p.voided_by);
    }
    for (const u of db.prepare('SELECT id FROM users').all()) ensureDeviceSlots(db, u.id);
  })();
  db.pragma('foreign_keys = ON');
}

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  const version = db.pragma('user_version', { simple: true });
  const fresh = !tableExists(db, 'users') && !tableExists(db, 'admins') && !tableExists(db, 'suppliers');
  if (!fresh && version < 4) {
    // Keep an exact copy of the old database next to it before changing its structure.
    if (file !== ':memory:') db.prepare('VACUUM INTO ?').run(`${file}.v${version}-${Date.now()}.bak`);
    if (version < 3) upgradeToV3(db);
    migrateV3toV4(db);
  }
  db.exec(SCHEMA);
  // Columns added to a table that already existed (a no-op when already present).
  const addColumn = (table, col, def) => { try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`); } catch { /* already there */ } };
  addColumn('shifts', 'reopened_at', 'TEXT');
  // No roles (2026-12-04): each person's own permission list and the position on their card.
  addColumn('users', 'permissions', 'TEXT');
  // Narx turi: "Sotuvchi narxni o'zgartira oladi" + each product's min / max (2026-12-07)
  addColumn('price_types', 'price_edit', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('price_type_items', 'min_price', 'REAL');
  addColumn('price_type_items', 'max_price', 'REAL');
  addColumn('users', 'position', 'TEXT');
  addColumn('users', 'photo', 'TEXT');
  addColumn('users', 'quick_panel', 'TEXT'); // Tezkor panel: [{ key, emoji }] (quick.js) // key of the photo in files (img:<key>)
  addColumn('suppliers', 'address2', 'TEXT');
  addColumn('suppliers', 'lat2', 'REAL');
  addColumn('suppliers', 'lng2', 'REAL');
  // The laboratory was taken out (stage 10): its data goes too. Old backups still
  // restore — their lab tables are simply not read.
  db.exec('DROP TABLE IF EXISTS lab_reports; DROP TABLE IF EXISTS lab_fields;');
  // Sequential, stable payment number (independent of shifts). Backfilled once by paid_at order.
  addColumn('payments', 'number', 'INTEGER');
  if (db.prepare('SELECT 1 FROM payments WHERE number IS NULL LIMIT 1').get()) {
    let n = db.prepare('SELECT COALESCE(MAX(number), 0) AS m FROM payments').get().m;
    for (const p of db.prepare('SELECT id FROM payments WHERE number IS NULL ORDER BY paid_at, id').all()) {
      db.prepare('UPDATE payments SET number = ? WHERE id = ?').run(++n, p.id);
    }
  }
  // Production / warehouse tables (Yaya 2.0).
  setupErp(db, addColumn);
  migrateUnitLimits(db);
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get()) { openMadeLeftovers(db); gatherStageMinus(db); }
  // Stage 10: nothing stays "in a person's hands" — it moves to the matching stage.
  moveHandsToStages(db);
  seedRoles(db);
  retireRole(db, 'lab');
  backfillNewPermissions(db);
  detachRoles(db);
  splitPermissions(db);
  grantPosAny(db);
  grantExpire(db);
  grantPosBalance(db);
  grantAgentMoney(db);
  grantOrderTotals(db);
  migrateAgentPrices(db, agentIds(db)); // after the permissions: they say who is an agent
  db.pragma(`user_version = ${SCHEMA_VERSION}`);
  return db;
}

export function audit(db, actor, action, details) {
  db.prepare('INSERT INTO audit_log (actor, action, details) VALUES (?, ?, ?)')
    .run(actor, action, details == null ? null : JSON.stringify(details));
}

export function emitEvent(db, type, payload) {
  db.prepare('INSERT INTO events (type, payload) VALUES (?, ?)').run(type, JSON.stringify(payload));
}
