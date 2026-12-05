import { BUILTIN_ROLES } from './permissions.js';
import { SCHEMA_VERSION } from './db/index.js';
import { setupCounterparties } from './erp/counterparties.js';

// "Yaya 1.0 dan sut ma'lumotlari" (2026-12-05). Yaya 1.0 keeps running while the
// business moves to 2.0 step by step; any time, a 1.0 backup can be loaded here and
// ONLY its milk part comes over, exactly as it is in 1.0 (1.0 is the source of truth
// until the switch):
//   households (card, phones, addresses, opening balance), their milk products and
//   prices, who collects from whom, collector shifts with their pickups and accepted
//   quantities, payments, balance corrections, deleted shifts, Telegram links.
// Everything 2.0 is made of stays as it is: products, recipes, warehouses and stock,
// sales, cashboxes, staff and their permissions and passwords, settings.
//  * products: a 1.0 milk product goes to the 2.0 milk product (kind = 'milk') with
//    the same name; if one is missing nothing is loaded and the missing are named.
//  * collectors: matched by login; a login 2.0 does not have is added as a
//    "Sut yig'uvchi" with its 1.0 password (nobody else is touched).
//  * the 1.0 history adds no stock: "Sut ombori" only gets milk from shifts accepted in 2.0.

export const MILK_TABLES = ['suppliers', 'supplier_products', 'employee_suppliers', 'employee_hidden_suppliers', 'shifts', 'shift_accepts',
  'collections', 'payments', 'adjustments', 'deleted_shifts', 'tg_households'];
// deleted children first
const CLEAR_ORDER = ['tg_households', 'employee_hidden_suppliers', 'employee_suppliers', 'supplier_products', 'collections', 'shift_accepts',
  'payments', 'adjustments', 'deleted_shifts', 'shifts', 'suppliers'];

const norm = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const fail = (msg) => { const e = new Error(msg); e.statusCode = 400; throw e; };

// What would come over, and what is missing. Throws when the file is not a Yaya backup.
function plan(db, snap) {
  if (snap?.app !== 'yaya' || typeof snap.tables !== 'object') fail('Bu Yaya zaxira fayli emas');
  if (snap.schema > SCHEMA_VERSION) fail(`Zaxira yangiroq versiyadan (${snap.schema})`);
  if (snap.schema < SCHEMA_VERSION) fail(`Zaxira eski versiyadan (${snap.schema}): avval Yaya 1.0 ni yangilang`);
  const T = (t) => (Array.isArray(snap.tables[t]) ? snap.tables[t] : []);
  if (!T('suppliers').length) fail("Zaxirada xonadonlar yo'q");

  // products actually used by the milk part
  const used = new Set([...T('supplier_products'), ...T('collections'), ...T('shift_accepts')].map((r) => r.product_id));
  const ours = new Map(db.prepare("SELECT id, name FROM products WHERE COALESCE(kind, 'milk') = 'milk' AND COALESCE(has_variants, 0) = 0").all().map((p) => [norm(p.name), p]));
  const products = new Map();
  const missingProducts = [];
  for (const p of T('products')) {
    if (!used.has(p.id)) continue;
    const m = ours.get(norm(p.name));
    if (m) products.set(p.id, m.id); else missingProducts.push(p.name);
  }
  const unknown = [...used].filter((id) => !T('products').some((p) => p.id === id));
  if (unknown.length) fail(`Zaxira buzilgan: ${unknown.length} ta mahsulot topilmadi`);

  // people the milk part points at
  const theirUsers = new Map(T('users').map((u) => [u.id, u]));
  const collectors = new Set([...T('shifts'), ...T('collections'), ...T('employee_suppliers'), ...T('employee_hidden_suppliers')].map((r) => r.employee_id));
  const ourByLogin = new Map(db.prepare('SELECT id, login FROM users').all().map((u) => [norm(u.login), u.id]));
  const users = new Map();      // 1.0 user id -> 2.0 user id (existing)
  const newUsers = [];          // 1.0 users to add
  for (const id of collectors) {
    const u = theirUsers.get(id);
    if (!u) fail(`Zaxira buzilgan: ${id}-xodim topilmadi`);
    const ourId = ourByLogin.get(norm(u.login));
    if (ourId) users.set(id, ourId); else newUsers.push(u);
  }
  // a payment's "who paid" is kept only when that person is here (by login)
  for (const p of T('payments')) {
    if (p.employee_id == null || users.has(p.employee_id) || collectors.has(p.employee_id)) continue;
    const u = theirUsers.get(p.employee_id);
    const ourId = u && ourByLogin.get(norm(u.login));
    if (ourId) users.set(p.employee_id, ourId);
  }
  return { T, products, missingProducts, users, newUsers };
}

const countsOf = (T) => ({
  households: T('suppliers').length,
  shifts: T('shifts').length,
  collections: T('collections').length,
  payments: T('payments').length,
  adjustments: T('adjustments').length,
});

// Tekshirish: what the file holds and how it maps, nothing is written.
export function previewMilk(db, snap) {
  const p = plan(db, snap);
  const theirProducts = new Map(p.T('products').map((x) => [x.id, x.name]));
  const ourName = (id) => db.prepare('SELECT name FROM products WHERE id = ?').get(id)?.name;
  return {
    exportedAt: snap.exportedAt ?? null,
    counts: countsOf(p.T),
    products: [...p.products].map(([from, to]) => ({ from: theirProducts.get(from), to: ourName(to) })),
    missingProducts: p.missingProducts,
    matchedCollectors: [...p.users.keys()].filter((id) => p.T('shifts').some((s) => s.employee_id === id) || p.T('collections').some((c) => c.employee_id === id)
      || p.T('employee_suppliers').some((e) => e.employee_id === id)).length,
    newCollectors: p.newUsers.map((u) => ({ login: u.login, name: u.name ?? null })),
  };
}

// Yuklash: the milk part becomes exactly the file's. One transaction: all or nothing.
export function importMilk(db, snap) {
  const p = plan(db, snap);
  if (p.missingProducts.length) fail(`2.0 da bu sut mahsulotlari yo'q: ${p.missingProducts.join(', ')}. Avval ularni xuddi shu nom bilan oching.`);
  const { T } = p;
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  const collectorPerms = JSON.stringify(BUILTIN_ROLES.find((r) => r.code === 'collector')?.perms ?? []);
  const result = { ...countsOf(T), newCollectors: [] };

  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      // what 2.0 ties to the old milk rows, by their uuids, to tie it again afterwards
      const shiftUuid = new Map(db.prepare('SELECT id, client_uuid FROM shifts').all().map((s) => [s.id, s.client_uuid]));
      const payUuid = new Map(db.prepare('SELECT id, client_uuid FROM payments').all().map((x) => [x.id, x.client_uuid]));
      const oldSuppliers = new Map(db.prepare('SELECT id, name, phone, cp_id FROM suppliers').all().map((s) => [s.id, s]));
      const usedMilk = db.prepare('SELECT shift_id, prod_shift_id FROM prod_shift_milk').all();
      const openPicks = db.prepare('SELECT id, milk_shifts FROM prod_shifts WHERE milk_shifts IS NOT NULL').all();

      // 1. collectors 2.0 does not have
      const addUser = db.prepare(`INSERT INTO users (login, name, phone, password_hash, permissions, position, is_test, active)
        VALUES (?, ?, ?, ?, ?, 'Sut yig''uvchi', ?, ?)`);
      for (const u of p.newUsers) {
        const id = Number(addUser.run(u.login, u.name ?? null, u.phone ?? null, u.password_hash, collectorPerms, u.is_test ? 1 : 0, u.active === 0 ? 0 : 1).lastInsertRowid);
        p.users.set(u.id, id);
        result.newCollectors.push(u.login);
      }

      // 2. the old milk part goes
      for (const t of CLEAR_ORDER) db.exec(`DELETE FROM ${t}`);

      // 3. the file's milk part comes, with products and people mapped
      const mapRow = {
        suppliers: (r) => {
          const old = oldSuppliers.get(r.id);
          // the same household keeps its Kontragent card
          const same = old && (norm(old.name) === norm(r.name) || (old.phone && norm(old.phone) === norm(r.phone)));
          return { ...r, cp_id: same ? old.cp_id : null };
        },
        supplier_products: (r) => ({ ...r, product_id: p.products.get(r.product_id) }),
        employee_suppliers: (r) => ({ ...r, employee_id: p.users.get(r.employee_id) }),
        employee_hidden_suppliers: (r) => ({ ...r, employee_id: p.users.get(r.employee_id) }),
        shifts: (r) => ({ ...r, employee_id: p.users.get(r.employee_id) }),
        shift_accepts: (r) => ({ ...r, product_id: p.products.get(r.product_id) }),
        collections: (r) => ({ ...r, employee_id: p.users.get(r.employee_id), product_id: p.products.get(r.product_id) }),
        // 1.0 payments went through no 2.0 cashbox
        payments: (r) => ({ ...r, employee_id: r.employee_id == null ? null : p.users.get(r.employee_id) ?? null, cashbox_id: null, doc_id: null }),
        deleted_shifts: (r) => ({ ...r, employee_id: r.employee_id == null ? null : p.users.get(r.employee_id) ?? null }),
      };
      for (const t of MILK_TABLES) {
        const rows = T(t);
        if (!rows.length) continue;
        const have = cols(t);
        const fix = mapRow[t] ?? ((r) => r);
        const first = fix(rows[0]);
        const use = have.filter((c) => c in first);
        const ins = db.prepare(`INSERT OR IGNORE INTO ${t} (${use.join(', ')}) VALUES (${use.map(() => '?').join(', ')})`);
        for (const r of rows) {
          const x = fix(r);
          ins.run(...use.map((c) => (x[c] === undefined ? null : x[c])));
        }
      }
      // offline corrections already applied in 1.0: a phone re-sending one is ignored here too
      if (T('applied_ops').length) {
        const ins = db.prepare('INSERT OR IGNORE INTO applied_ops (uuid, at) VALUES (?, ?)');
        for (const r of T('applied_ops')) ins.run(r.uuid, r.at ?? new Date().toISOString());
      }

      // 4. 2.0's own records that pointed at the old milk rows
      const newShift = new Map(db.prepare('SELECT id, client_uuid FROM shifts').all().map((s) => [s.client_uuid, s.id]));
      const reShift = (id) => newShift.get(shiftUuid.get(id)) ?? null;
      db.exec('DELETE FROM prod_shift_milk');
      const insUsed = db.prepare('INSERT OR IGNORE INTO prod_shift_milk (shift_id, prod_shift_id) VALUES (?, ?)');
      for (const r of usedMilk) { const id = reShift(r.shift_id); if (id) insUsed.run(id, r.prod_shift_id); }
      const setPicks = db.prepare('UPDATE prod_shifts SET milk_shifts = ? WHERE id = ?');
      for (const s of openPicks) {
        let ids = [];
        try { ids = JSON.parse(s.milk_shifts) ?? []; } catch { /* empty */ }
        setPicks.run(JSON.stringify(ids.map(reShift).filter(Boolean)), s.id);
      }
      const newPay = new Map(db.prepare('SELECT id, client_uuid FROM payments').all().map((x) => [x.client_uuid, x.id]));
      for (const e of db.prepare('SELECT id, payment_id FROM cash_entries WHERE payment_id IS NOT NULL').all()) {
        db.prepare('UPDATE cash_entries SET payment_id = ? WHERE id = ?').run(newPay.get(payUuid.get(e.payment_id)) ?? null, e.id);
      }
      // price lists that named a household that is gone
      const haveSupplier = new Set(db.prepare('SELECT id FROM suppliers').all().map((s) => s.id));
      for (const pt of db.prepare('SELECT id, targets FROM price_types').all()) {
        let list = [];
        try { list = JSON.parse(pt.targets || '[]'); } catch { /* empty */ }
        const left = list.filter((k) => !String(k).startsWith('h:') || haveSupplier.has(Number(String(k).slice(2))));
        if (left.length !== list.length) db.prepare('UPDATE price_types SET targets = ? WHERE id = ?').run(JSON.stringify(left), pt.id);
      }

      // 5. Kontragent cards: new households get one, a card whose household left (and nobody else uses) goes
      setupCounterparties(db);
      for (const s of db.prepare('SELECT cp_id, name, phone, address, lat, lng FROM suppliers WHERE cp_id IS NOT NULL').all()) {
        const shared = db.prepare(`SELECT 1 FROM persons WHERE cp_id = ? UNION ALL SELECT 1 FROM vendors WHERE cp_id = ? UNION ALL SELECT 1 FROM users WHERE cp_id = ?
          UNION ALL SELECT 1 FROM suppliers WHERE cp_id = ? GROUP BY 1 HAVING COUNT(*) > 1`).get(s.cp_id, s.cp_id, s.cp_id, s.cp_id);
        if (!shared) db.prepare('UPDATE counterparties SET name = ?, phone = ?, address = ?, lat = ?, lng = ? WHERE id = ?').run(s.name, s.phone, s.address, s.lat, s.lng, s.cp_id);
      }
      for (const [, old] of oldSuppliers) {
        if (old.cp_id == null) continue;
        const inUse = db.prepare(`SELECT 1 FROM persons WHERE cp_id = ? UNION ALL SELECT 1 FROM vendors WHERE cp_id = ? UNION ALL SELECT 1 FROM users WHERE cp_id = ?
          UNION ALL SELECT 1 FROM suppliers WHERE cp_id = ? LIMIT 1`).get(old.cp_id, old.cp_id, old.cp_id, old.cp_id);
        if (!inUse) db.prepare('DELETE FROM counterparties WHERE id = ?').run(old.cp_id);
      }
      const cpLeft = new Set(db.prepare('SELECT id FROM counterparties').all().map((c) => c.id));
      for (const pt of db.prepare('SELECT id, targets FROM price_types').all()) {
        let list = [];
        try { list = JSON.parse(pt.targets || '[]'); } catch { /* empty */ }
        const left = list.filter((k) => !String(k).startsWith('cp:') || cpLeft.has(Number(String(k).slice(3))));
        if (left.length !== list.length) db.prepare('UPDATE price_types SET targets = ? WHERE id = ?').run(JSON.stringify(left), pt.id);
      }

      // only what this load wrote: an old flaw elsewhere in 2.0 is not this file's fault
      const broken = [...MILK_TABLES, 'prod_shift_milk', 'cash_entries', 'users'].flatMap((t) => db.pragma(`foreign_key_check(${t})`));
      if (broken.length) fail(`Zaxira ichidagi bog'lanishlar buzilgan (${broken.length} ta: ${[...new Set(broken.map((b) => b.table))].join(', ')})`);
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
  return result;
}
