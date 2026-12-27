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
function membersOf(db, cpId, agents = new Set(agentIds(db))) {
  const out = [];
  for (const p of db.prepare('SELECT id, name, phone, active FROM persons WHERE cp_id = ?').all(cpId)) out.push({ role: 'person', ...p, balance: personBalance(db, p.id) });
  for (const s of db.prepare('SELECT id, name, phone, active FROM suppliers WHERE cp_id = ?').all(cpId)) out.push({ role: 'household', ...s, balance: -r2(supplierBalance(db, s.id)) });
  for (const v of db.prepare('SELECT id, name, phone, active FROM vendors WHERE cp_id = ?').all(cpId)) out.push({ role: 'vendor', ...v, balance: -vendorBalance(db, v.id) });
  for (const u of db.prepare('SELECT id, COALESCE(name, login) AS name, phone, active, is_test, role_id, COALESCE(no_login, 0) AS no_login, COALESCE(is_staff, 1) AS is_staff FROM users WHERE cp_id = ?').all(cpId)) {
    if (isHidden(db, u)) continue;
    const role = agents.has(u.id) ? 'agent' : 'staff';
    if (role === 'staff' && !u.is_staff && Math.abs(staffBalance(db, u.id)) < 0.01) continue; // a shared login, not a person
    // an agent's balance includes the cash they hold (their cashbox) and goods at their fault
    out.push({ role, id: u.id, name: u.name, phone: u.phone, active: u.active, no_login: !!u.no_login, balance: role === 'agent' ? agentTotal(db, u.id) : staffBalance(db, u.id) });
  }
  return out.map((m) => ({ ...m, role_label: CP_ROLES[m.role], active: !!m.active, balance: r2(m.balance || 0) }));
}
function card(db, cp, agents) {
  const members = membersOf(db, cp.id, agents);
  return { key: `cp:${cp.id}`, id: cp.id, cp_id: cp.id, name: cp.name, phone: cp.phone, address: cp.address, lat: cp.lat, lng: cp.lng, note: cp.note, created_at: cp.created_at,
    roles: [...new Set(members.map((m) => m.role))], active: !members.length || members.some((m) => m.active),
    balance: r2(members.reduce((a, m) => a + m.balance, 0)), members };
}
// A till customer's balance as ONE counterparty: what they owe as a customer together with their
// other parts (agent, staff, supplier, household). The till, its receipts, "Mijozlar" and a
// customer's Kirim show this one, the same as the Kontragent card (2026-12-27).
export function personOverall(db, personId, agents) {
  const cp = db.prepare('SELECT cp_id FROM persons WHERE id = ?').get(personId)?.cp_id;
  return cp ? r2(membersOf(db, cp, agents).reduce((a, m) => a + m.balance, 0)) : personBalance(db, personId);
}
// An agent's balance with the company as ONE counterparty: their loads, what they buy at the till
// as a customer, payments, set balances and any other part of the same card (+ = they owe).
export function agentOverall(db, agentId) {
  const c = agentCard(db, agentId);
  return c ? c.balance : agentTotal(db, agentId);
}
export function agentCard(db, agentId) {
  const cp = db.prepare('SELECT cp_id FROM users WHERE id = ?').get(agentId)?.cp_id;
  const c = cp ? counterpartyCard(db, cp) : null;
  return c?.members.some((m) => m.role === 'agent' && m.id === agentId) ? c : null;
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
    if (m.role === 'agent') party('agent', m.id, 'agent', 1);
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
  // an agent is whoever has the agent permission (no roles any more)
  const perms = role === 'agent' ? ['sales.agent'] : [];
  return Number(db.prepare('INSERT INTO users (login, name, phone, password_hash, permissions, position, no_login, cp_id) VALUES (?, ?, ?, ?, ?, ?, 1, ?)')
    .run(`cp${cp.id}-${randomUUID().slice(0, 8)}`, cp.name, cp.phone, bcrypt.hashSync(randomUUID(), 4), JSON.stringify(perms), role === 'agent' ? 'Agent' : null, cp.id).lastInsertRowid);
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
// ---------------------------------------------------------------- merging two cards
// Two cards that are one person become one: every role of `drop` goes to `keep`. A customer
// on both cards becomes one customer (receipts, payments, balance entries, opening balance);
// any other role may be on one of the cards only. Nothing is recounted, so the balance is
// exactly the sum of the two. The price list of `drop` is taken only when asked for.
const pickTwo = (db, keepKey, dropKey) => {
  const keep = cpRow(db, keepKey); const drop = cpRow(db, dropKey);
  if (!keep || !drop) fail('Kontragent topilmadi');
  if (keep.id === drop.id) fail("Ikkita boshqa-boshqa kontragentni tanlang");
  for (const c of [keep, drop]) {
    if (db.prepare('SELECT * FROM users WHERE cp_id = ?').all(c.id).some((u) => isHidden(db, u))) fail(`"${c.name}" — rahbar yoki test foydalanuvchi, birlashtirib bo'lmaydi`);
  }
  for (const [t, label] of [['suppliers', 'xonadon'], ['vendors', "ta'minotchi"], ['users', 'xodim / agent']]) {
    const has = (c) => db.prepare(`SELECT 1 FROM ${t} WHERE cp_id = ?`).get(c.id);
    if (has(keep) && has(drop)) fail(`Ikkalasi ham ${label} — bunday kontragentlar birlashtirilmaydi`);
  }
  return { keep, drop };
};
const priceListsOf = (db, cpId) => {
  const keys = [`cp:${cpId}`, ...membersOf(db, cpId).map((m) => memberKey(m.role, m.id))];
  return db.prepare("SELECT id, name, targets FROM price_types WHERE target <> 'default' ORDER BY sort, id").all()
    .filter((t) => { try { return JSON.parse(t.targets ?? '[]').some((k) => keys.includes(k)); } catch { return false; } }).map((t) => ({ id: t.id, name: t.name }));
};
export function mergePreview(db, keepKey, dropKey) {
  const { keep, drop } = pickTwo(db, keepKey, dropKey);
  const side = (cp) => ({ ...card(db, cp), priceLists: priceListsOf(db, cp.id),
    receipts: db.prepare("SELECT COUNT(*) n FROM docs WHERE type IN ('sale', 'return') AND person_id IN (SELECT id FROM persons WHERE cp_id = ?)").get(cp.id).n,
    payments: db.prepare("SELECT COUNT(*) n FROM docs WHERE type = 'cash_tx' AND person_id IN (SELECT id FROM persons WHERE cp_id = ?)").get(cp.id).n });
  const [a, b] = [side(keep), side(drop)];
  return { keep: a, drop: b, balance: r2(a.balance + b.balance) };
}
export function mergeCounterparties(db, keepKey, dropKey, { name, usePricesOf = 'keep' } = {}) {
  return db.transaction(() => {
    const { keep, drop } = pickTwo(db, keepKey, dropKey);
    const want = r2(card(db, keep).balance + card(db, drop).balance);
    const oldKeys = [keep, drop].map((c) => [`cp:${c.id}`, ...membersOf(db, c.id).map((m) => memberKey(m.role, m.id))]);
    // the customer records: the newest id stays (a freed highest id would be given to someone new)
    const people = db.prepare('SELECT * FROM persons WHERE cp_id IN (?, ?) ORDER BY id DESC').all(keep.id, drop.id);
    const [stay, ...gone] = people;
    for (const p of gone) {
      for (const d of db.prepare("SELECT id, meta FROM docs WHERE (person_id = ? AND type = 'cash_tx') OR type = 'balance_set'").all(p.id)) {
        let m; try { m = JSON.parse(d.meta); } catch { continue; }
        if (!m) continue;
        let hit = false;
        if (m.role === 'person' && Number(m.partyId) === p.id) { m.partyId = stay.id; if (m.request?.partyId) m.request.partyId = stay.id; hit = true; }
        for (const l of m.lines ?? []) if (l.role === 'person' && l.id === p.id) { l.id = stay.id; hit = true; }
        if (hit) db.prepare('UPDATE docs SET meta = ? WHERE id = ?').run(JSON.stringify(m), d.id);
      }
      db.prepare('UPDATE docs SET person_id = ? WHERE person_id = ?').run(stay.id, p.id);
      db.prepare("UPDATE party_entries SET party_id = ? WHERE party_type = 'person' AND party_id = ?").run(stay.id, p.id);
      db.prepare('UPDATE persons SET opening_balance = opening_balance + ?, active = MAX(active, ?), created_at = MIN(created_at, ?), note = COALESCE(note, ?) WHERE id = ?')
        .run(p.opening_balance, p.active, p.created_at, p.note, stay.id);
      // a receipt still waiting in some device's queue names the old customer: it finds the new one
      db.prepare('UPDATE person_merges SET new_id = ? WHERE new_id = ?').run(stay.id, p.id);
      db.prepare('INSERT OR REPLACE INTO person_merges (old_id, new_id) VALUES (?, ?)').run(p.id, stay.id);
      db.prepare('DELETE FROM persons WHERE id = ?').run(p.id);
    }
    for (const t of ['persons', 'suppliers', 'vendors', 'users']) db.prepare(`UPDATE ${t} SET cp_id = ? WHERE cp_id = ?`).run(keep.id, drop.id);
    // price lists: one side's places only, now under the card that stays
    const from = new Set(oldKeys[usePricesOf === 'drop' ? 1 : 0]); const all = new Set(oldKeys.flat());
    for (const t of db.prepare("SELECT id, targets FROM price_types WHERE target <> 'default'").all()) {
      let list; try { list = JSON.parse(t.targets ?? '[]'); } catch { continue; }
      if (!list.some((k) => all.has(k))) continue;
      const on = list.some((k) => from.has(k));
      db.prepare('UPDATE price_types SET targets = ? WHERE id = ?').run(JSON.stringify([...list.filter((k) => !all.has(k)), ...(on ? [`cp:${keep.id}`] : [])]), t.id);
    }
    db.prepare('UPDATE counterparties SET name = ?, phone = COALESCE(phone, ?), address = COALESCE(address, ?), lat = COALESCE(lat, ?), lng = COALESCE(lng, ?), note = COALESCE(note, ?), created_at = MIN(created_at, ?) WHERE id = ?')
      .run(String(name ?? '').trim().slice(0, 120) || keep.name, drop.phone, drop.address, drop.lat, drop.lng, drop.note, drop.created_at, keep.id);
    db.prepare('DELETE FROM counterparties WHERE id = ?').run(drop.id);
    syncMembers(db, keep.id);
    const out = card(db, cpRow(db, keep.id));
    if (Math.abs(out.balance - want) >= 0.01) fail(`Balans mos kelmadi (${want} / ${out.balance}) — birlashtirilmadi`);
    return out;
  })();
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
