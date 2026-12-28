// Kassa (2026-12-03 redesign). Money moves only as Kirim (in) or Chiqim (out), each with a
// transaction type (Tranzaksiya turi):
// - a type has a direction and a section: Mijoz / Ta'minotchi / Xodim / Agent / Xonadon
//   (then a counterparty of that section is picked and their balance changes), or none —
//   "Boshqa": then the type itself is a line of profit and loss (company income or expense);
// - company cashboxes are only Asosiy kassa and Seh kassa; an agent's cashbox is the cash
//   they hold — it is not listed in Kassalar but on the agent's card. "Agent to'lovi" is no type
//   to pick (2026-12-28): it comes from the agent's own hand-over and card / bank payments;
// - the Kassa screen shows the balance per cashbox and per payment method, and every
//   money movement of the company cashboxes (from any section) as one feed.
//
// Counterparty balances here always read "positive = they owe us" (as on the counterparty card).
import { randomUUID } from 'node:crypto';
import { DOC_TYPES, StockError, cancelDocTx, getDoc, holderName, nextNumber, pnl, r2 } from './stock.js';
import { staffBalance, vendorBalance } from './finance.js';
import { personBalance } from './pos.js';
import { personOverall } from './counterparties.js';
import { agentIds, ensureAgentCashbox } from './sales.js';
import { supplierBalance } from '../ledger.js';
import { getSetting, setSetting } from '../settings.js';
import { methodBalance, naqdId, needCash } from './cashlimit.js';

const fail = (m) => { throw new StockError(m); };
const nowIso = () => new Date().toISOString();
const J = (v) => { try { return v ? JSON.parse(v) : {}; } catch { return {}; } };
const num = (v) => (v == null || v === '' ? null : Number(v));

export const CASH_ROLES = { person: 'Mijoz', vendor: "Ta'minotchi", staff: 'Xodim', agent: 'Agent', household: 'Xonadon' };
export const DIRS = { in: 'Kirim', out: 'Chiqim' };

// ---------------------------------------------------------------- setup
const SEED_TYPES = [
  ["Mijoz to'lovi", 'in', 'person'], ["Ta'minotchiga to'lov", 'out', 'vendor'],
  ["Xodimga to'lov", 'out', 'staff'], ["Xonadonga to'lov", 'out', 'household'], ['Mijozga pul qaytarish', 'out', 'person'],
];
export function setupCash(db) {
  // the cash_types table itself is in ERP_SCHEMA (schema.js)
  // minimal / old databases (tests, migrations) may lack these tables: nothing to seed then
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get()) return;
  const cols = new Set(db.prepare('PRAGMA table_info(payments)').all().map((c) => c.name));
  if (cols.size && !cols.has('doc_id')) db.exec('ALTER TABLE payments ADD COLUMN doc_id INTEGER');
  if (!getSetting(db, 'cash_types_seeded')) {
    db.transaction(() => {
      const ins = db.prepare('INSERT INTO cash_types (name, direction, role, sort) VALUES (?, ?, ?, ?)');
      let i = 0;
      for (const [n, d, r] of SEED_TYPES) ins.run(n, d, r, i++);
      for (const [n, d] of [['Boshqa xarajatlar', 'out'], ['Boshqa daromadlar', 'in']]) ins.run(n, d, null, i++);
      setSetting(db, 'cash_types_seeded', '1');
    })();
  }
  // The agents' expense types are a list of their own (Agent → Xarajat turlari): agent = 1, never
  // shown in the Kassa. It begins with fuel (once).
  if (!getSetting(db, 'agent_expense_type')) {
    db.prepare("INSERT INTO cash_types (name, direction, role, sort, pnl, agent) VALUES (?, 'out', NULL, (SELECT COALESCE(MAX(sort), 0) + 1 FROM cash_types), 1, 1)").run("Agent yoqilg'isi");
    setSetting(db, 'agent_expense_type', '1');
  }
  // before 2026-12-19 a Kassa type could be marked for the agents, too: the mark becomes a type of
  // the agents' own list, the Kassa keeps its type (once)
  if (!getSetting(db, 'agent_expense_split')) {
    db.transaction(() => {
      for (const t of db.prepare("SELECT * FROM cash_types WHERE agent = 1 AND name <> 'Agent yoqilg''isi'").all()) {
        const id = Number(db.prepare("INSERT INTO cash_types (name, direction, role, sort, active, pnl, agent) VALUES (?, 'out', NULL, ?, ?, 1, 1)").run(t.name, t.sort, t.active).lastInsertRowid);
        db.prepare('UPDATE agent_expenses SET type_id = ? WHERE type_id = ?').run(id, t.id);
        db.prepare('UPDATE cash_types SET agent = 0 WHERE id = ?').run(t.id);
      }
      setSetting(db, 'agent_expense_split', '1');
    })();
  }
  // an agent pays through their app only (2026-12-28): the Kirim types of the Agent section go, the
  // used ones stay switched off for the old transactions (once)
  if (!getSetting(db, 'agent_in_types_off')) {
    db.transaction(() => {
      for (const t of db.prepare("SELECT * FROM cash_types WHERE role = 'agent' AND direction = 'in'").all()) deleteCashType(db, t.id);
      setSetting(db, 'agent_in_types_off', '1');
    })();
  }
  consolidateCashboxes(db);
}

// Only Asosiy and Seh stay: any other company cashbox (collectors', extra ones) hands its
// money to Asosiy kassa (one transfer per payment method) and is closed. Once.
function consolidateCashboxes(db) {
  if (getSetting(db, 'cash_consolidated')) return;
  const main = db.prepare('SELECT id, name FROM cashboxes WHERE is_main = 1 AND active = 1 ORDER BY id LIMIT 1').get();
  if (!main) return;
  const seh = db.prepare("SELECT id FROM cashboxes WHERE kind = 'seh' AND active = 1 ORDER BY id LIMIT 1").get()?.id;
  db.transaction(() => {
    const extra = db.prepare("SELECT * FROM cashboxes WHERE active = 1 AND id <> ? AND COALESCE(kind, '') <> 'agent' AND id IS NOT ?").all(main.id, seh ?? null);
    for (const box of extra) {
      const parts = db.prepare('SELECT method_id, ROUND(SUM(amount), 2) a FROM cash_entries WHERE cashbox_id = ? GROUP BY method_id HAVING ABS(SUM(amount)) >= 0.005').all(box.id);
      if (parts.length) {
        const at = nowIso();
        const total = r2(parts.reduce((s, p) => s + p.a, 0));
        const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, note, meta, created_by, posted_by, posted_at)
          VALUES (?, 'cash_move', ?, 'posted', ?, ?, ?, 'system', 'system', ?)`).run(`consolidate-${box.id}`, nextNumber(db, 'cash_move'), at, `${box.name} yopildi`,
          JSON.stringify({ amount: total, fromId: box.id, from: box.name, toId: main.id, to: main.name }), at).lastInsertRowid);
        const ins = db.prepare("INSERT INTO cash_entries (cashbox_id, amount, method_id, doc_id, kind, note, at) VALUES (?, ?, ?, ?, 'move', ?, ?)");
        for (const p of parts) { ins.run(box.id, -p.a, p.method_id, id, `${main.name}ga o'tkazildi`, at); ins.run(main.id, p.a, p.method_id, id, `${box.name} yopildi`, at); }
      }
      db.prepare('UPDATE cashboxes SET active = 0 WHERE id = ?').run(box.id);
    }
    setSetting(db, 'cash_consolidated', '1');
  })();
}

// ---------------------------------------------------------------- types
const typeRow = (db, id) => db.prepare('SELECT t.* FROM cash_types t WHERE t.id = ?').get(Number(id));
const typeOut = (db, t) => ({ ...t, active: !!t.active, pnl: !t.role && !!t.pnl, pnl_label: t.role || !t.pnl ? null : t.direction === 'in' ? 'Daromad moddasi' : 'Xarajat moddasi', role_label: t.role ? CASH_ROLES[t.role] : 'Boshqa', direction_label: DIRS[t.direction],
  agent: !t.role && !!t.pnl && t.direction === 'out' && !!t.agent,
  used: !!db.prepare("SELECT 1 FROM docs WHERE type = 'cash_tx' AND json_extract(meta, '$.typeId') = ? LIMIT 1").get(t.id) || !!db.prepare('SELECT 1 FROM agent_expenses WHERE type_id = ? LIMIT 1').get(t.id) });
// agent: the agents' own list instead of the Kassa's
export const listCashTypes = (db, { all = false, agent = false } = {}) => db.prepare(`SELECT t.* FROM cash_types t
  WHERE t.agent = ${agent ? 1 : 0} ${all ? '' : 'AND t.active = 1'} ORDER BY t.active DESC, t.direction, t.sort, t.name`).all().map((t) => typeOut(db, t));
export function saveCashType(db, id, b, { agent = false } = {}) {
  // an agents' type is always an expense of the company
  if (agent) b = { name: b?.name, active: b?.active, direction: 'out', role: null, pnl: true };
  const name = String(b?.name ?? '').trim().slice(0, 80);
  if (!name) fail('Nomini yozing');
  const cur = id ? typeRow(db, id) : null;
  if (id && (!cur || !!cur.agent !== agent)) fail('Tur topilmadi');
  const direction = cur && cur.used ? cur.direction : (b.direction ?? cur?.direction);
  if (!DIRS[direction]) fail('Kirim yoki Chiqimni tanlang');
  let role = b.role === undefined ? cur?.role ?? null : b.role || null;
  if (role && !CASH_ROLES[role]) fail("Bo'lim noto'g'ri");
  if (role === 'household' && direction === 'in') fail("Xonadon bo'limi faqat Chiqim bo'ladi (xonadonga to'lov)");
  if (role === 'agent' && direction === 'in' && (!cur || b.active || cur.active)) fail("Agent to'lovi bu yerda yozilmaydi: agent pulni ilovasidan topshiradi");
  const dup = db.prepare('SELECT id FROM cash_types WHERE lower(name) = lower(?) AND direction = ? AND id IS NOT ? AND active = 1 AND agent = ?').get(name, direction, id ?? null, Number(agent));
  if (dup) fail('Bunday tur bor');
  const used = id && typeOut(db, cur).used;
  if (used && (role ?? null) !== (cur.role ?? null)) fail("Ishlatilgan turning bo'limini o'zgartirib bo'lmaydi — yangisini oching");
  if (used) role = cur.role;
  return db.transaction(() => {
    // A "Boshqa" type is its own line of profit and loss, named after it: a renamed type
    // renames its past lines too.
    const active = b.active == null ? cur?.active ?? 1 : Number(!!b.active);
    // Daromad / Xarajat moddasi: only a "Boshqa" type; switching it on or off counts from
    // the next transaction (past lines stay as they were).
    const pnlOn = role ? 0 : b.pnl == null ? (cur ? cur.pnl : 0) : Number(!!b.pnl);
    if (id) {
      db.prepare('UPDATE cash_types SET name = ?, direction = ?, role = ?, active = ?, pnl = ? WHERE id = ?').run(name, direction, role, active, pnlOn, id);
      if (!role && cur.name !== name) {
        db.prepare(`UPDATE pnl_entries SET line = ? WHERE line = ? AND code IS NULL
          AND doc_id IN (SELECT id FROM docs WHERE type IN ('cash_tx', 'expense') AND json_extract(meta, '$.typeId') = ?)`).run(name, cur.name, id);
      }
      return id;
    }
    const sort = (db.prepare('SELECT MAX(sort) s FROM cash_types').get().s ?? 0) + 1;
    return Number(db.prepare('INSERT INTO cash_types (name, direction, role, sort, pnl, agent) VALUES (?, ?, ?, ?, ?, ?)').run(name, direction, role, sort, pnlOn, Number(agent)).lastInsertRowid);
  })();
}
// A used type is only switched off (old transactions keep their name); an unused one goes.
export function deleteCashType(db, id, { agent = false } = {}) {
  const t = typeRow(db, id);
  if (!t || !!t.agent !== agent) fail('Tur topilmadi');
  if (typeOut(db, t).used) { db.prepare('UPDATE cash_types SET active = 0 WHERE id = ?').run(t.id); return { archived: true }; }
  db.prepare('DELETE FROM cash_types WHERE id = ?').run(t.id);
  return { deleted: true };
}

// ---------------------------------------------------------------- counterparties of a section
const agentCash = (db, id) => {
  const box = db.prepare("SELECT id FROM cashboxes WHERE kind = 'agent' AND user_id = ? ORDER BY active DESC, id LIMIT 1").get(id)?.id;
  return box ? r2(db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ?').get(box).a) : 0;
};
const agentParty = (db, id) => r2(db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM party_entries WHERE party_type = 'agent' AND party_id = ?").get(id).a);
// What the agent owes for goods at the 1-narx, less what they gave back and paid. The cash in
// their own cashbox is their shops' money, not a debt to us.
export const agentTotal = (db, id) => r2(staffBalance(db, id) + agentParty(db, id));
export function roleBalance(db, role, id) {
  if (role === 'person') return personBalance(db, id);
  if (role === 'staff' || role === 'agent') return agentTotal(db, id);
  if (role === 'vendor') return r2(-vendorBalance(db, id));
  if (role === 'household') return r2(-supplierBalance(db, id));
  return 0;
}
// what a Kirim / Chiqim shows: a customer's balance is the whole counterparty's, as at the till
const shownBalance = (db, role, id) => (role === 'person' ? personOverall(db, id) : roleBalance(db, role, id));
const isHidden = (db, u) => u.is_test || db.prepare('SELECT code FROM roles WHERE id = ?').get(u.role_id)?.code === 'admin';
function roleRows(db, role) {
  if (role === 'person') return db.prepare('SELECT id, name, phone FROM persons WHERE active = 1 ORDER BY name').all();
  if (role === 'vendor') return db.prepare('SELECT id, name, phone FROM vendors WHERE active = 1 ORDER BY name').all();
  if (role === 'household') return db.prepare('SELECT id, name, phone FROM suppliers WHERE active = 1 ORDER BY name').all();
  const agents = new Set(agentIds(db));
  // staff: only those marked "Xodim" (a shared login is nobody's balance), unless one still holds a balance
  return db.prepare('SELECT id, COALESCE(name, login) AS name, phone, is_test, role_id, COALESCE(is_staff, 1) AS is_staff FROM users WHERE active = 1 ORDER BY name').all()
    .filter((u) => !isHidden(db, u) && (role === 'agent' ? agents.has(u.id) : !agents.has(u.id) && (u.is_staff || Math.abs(agentTotal(db, u.id)) >= 0.01)))
    .map(({ id, name, phone }) => ({ id, name, phone }));
}
export function roleParties(db, role, { q = '', limit = 50, overall = false } = {}) {
  if (!CASH_ROLES[role]) fail("Bo'lim noto'g'ri");
  const qq = String(q || '').trim().toLowerCase(); const digits = qq.replace(/\D/g, '');
  return roleRows(db, role).filter((r) => !qq || r.name.toLowerCase().includes(qq) || (digits.length >= 2 && String(r.phone ?? '').includes(digits)))
    .slice(0, Math.min(Number(limit) || 50, 300)).map((r) => ({ ...r, balance: (overall ? shownBalance : roleBalance)(db, role, r.id) }));
}
const partyRow = (db, role, id) => roleRows(db, role).find((r) => r.id === Number(id));

// ---------------------------------------------------------------- Kirim / Chiqim
export const companyBox = (db, id) => {
  const c = db.prepare("SELECT * FROM cashboxes WHERE id = ? AND active = 1 AND COALESCE(kind, '') <> 'agent'").get(Number(id));
  if (!c) fail('Kassani tanlang');
  return c;
};
export const boxBalance = (db, id) => r2(db.prepare('SELECT COALESCE(SUM(amount), 0) AS a FROM cash_entries WHERE cashbox_id = ?').get(id).a);
const HOUSE_METHOD = { Naqd: 'cash', Karta: 'card' };
// Checks a Kirim / Chiqim request and returns what it is made of.
function txParts(db, b, { waiting = false } = {}) {
  const t = typeRow(db, b.typeId);
  // (one that waited while its type was switched off is still accepted)
  if (!t || (!t.active && !waiting) || t.agent) fail("To'lov turini tanlang"); // the agents' expense types are not the Kassa's
  if (b.direction && b.direction !== t.direction) fail(`"${t.name}" — ${DIRS[t.direction]} turi`);
  const box = companyBox(db, b.cashboxId);
  const method = db.prepare('SELECT * FROM payment_methods WHERE id = ? AND active = 1').get(Number(b.methodId));
  if (!method) fail("To'lov usulini tanlang");
  const amount = r2(num(b.amount) ?? 0);
  if (!(amount > 0) || amount > 1e11) fail('Summani kiriting');
  const p = t.role ? partyRow(db, t.role, b.partyId) : null;
  if (t.role && !p) fail(`${CASH_ROLES[t.role]}ni tanlang`);
  if (t.direction === 'out') needCash(db, box.id, method.id, amount);
  const note = b.note ? String(b.note).trim().slice(0, 500) || null : null;
  return { t, box, method, amount, p, note };
}
// Writes the money: cashbox, counterparty, milk ledger, P&L; the document becomes posted.
function writeTx(db, id, x, actor, extra = {}) {
  const { t, box, method, amount, p, note } = x;
  const sign = t.direction === 'in' ? 1 : -1;
  const at = nowIso();
  const d = getDoc(db, id);
  const ctx = { doc: d, at, touched: new Set() };
  const before = p ? shownBalance(db, t.role, p.id) : null;
  const cashIns = db.prepare('INSERT INTO cash_entries (cashbox_id, amount, method_id, doc_id, kind, note, at, payment_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const party = (type, amt) => db.prepare('INSERT INTO party_entries (party_type, party_id, amount, kind, doc_id, note, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(type, p.id, r2(amt), t.direction === 'in' ? 'cash_in' : 'cash_out', id, t.name, at);
  let paymentId = null;
  if (t.role === 'household') {
    // The milk ledger reads payments: the payment is written there too (voided with the transaction).
    paymentId = Number(db.prepare(`INSERT INTO payments (client_uuid, supplier_id, amount, method, note, paid_at, created_by, number, cashbox_id, doc_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(number), 0) + 1 FROM payments), ?, ?)`).run(`${d.uuid}-p`, p.id, amount, HOUSE_METHOD[method.name] ?? 'transfer',
      note, at, d.created_by ?? actor, box.id, id).lastInsertRowid);
  }
  cashIns.run(box.id, sign * amount, method.id, id, t.role === 'household' ? 'household' : 'cash_tx', note ?? t.name, at, paymentId);
  if (t.role === 'person' || t.role === 'staff') party(t.role, -sign * amount);
  if (t.role === 'vendor') party('vendor', sign * amount);
  // The agent pays their debt: cash comes out of the cashbox they hold (what it lacks is their
  // own money); money given to the agent raises the debt and, if cash, goes into it.
  if (t.role === 'agent') {
    party('agent', -sign * amount);
    const own = method.name !== 'Naqd' ? 0 : t.direction === 'in' ? -Math.min(amount, Math.max(0, agentCash(db, p.id))) : amount;
    if (Math.abs(own) >= 0.005) cashIns.run(ensureAgentCashbox(db, p.id), own, method.id, id, 'cash_tx', `${t.name}: ${box.name}`, at, null);
  }
  if (!t.role && t.pnl) pnl(db, ctx, { kind: t.direction === 'in' ? 'income' : 'expense', name: t.name }, amount, note ?? t.name);
  const meta = { ...txMeta(x), paymentId, balance_before: before, balance_after: p ? shownBalance(db, t.role, p.id) : null, ...extra };
  db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ?, meta = ? WHERE id = ?").run(actor, at, JSON.stringify(meta), id);
}
const txMeta = ({ t, box, method, amount, p }) => ({ direction: t.direction, typeId: t.id, type: t.name, role: t.role, pnl: !t.role && !!t.pnl, partyId: p?.id ?? null,
  party: p?.name ?? null, cashboxId: box.id, cashbox: box.name, methodId: method.id, method: method.name, amount });

// Who answers for a cashbox's Kirim: its full keepers. A Kirim by anyone else (a partial
// keeper, someone with finance rights) waits ("Kutilmoqda") until one of them accepts it;
// the owner (Rahbar) and a cashbox without any full keeper post at once.
export const fullCashKeepers = (db, boxId) => db.prepare("SELECT user_id FROM cashbox_keepers WHERE cashbox_id = ? AND COALESCE(kind, 'full') = 'full'").all(boxId).map((r) => r.user_id);
export function kirimNeedsApproval(db, { userId, owner }, boxId) {
  if (owner) return false;
  const full = fullCashKeepers(db, boxId);
  return full.length > 0 && !full.includes(userId);
}
export const mayAcceptKirim = (db, { userId, owner }, boxId) => !!owner || fullCashKeepers(db, boxId).includes(userId);

// The same money written twice: the same person (or, with no person, the same type), the same
// direction and the same sum within a few minutes, by anyone, not cancelled or refused. It is
// most likely one payment entered again (the first one was not noticed), so it is refused with
// the first one named; sent once more with force it is written.
export const SAME_TX_MINUTES = 10;
function sameTxSoon(db, { t, p, amount }) {
  const since = new Date(Date.now() - SAME_TX_MINUTES * 60_000).toISOString();
  const prev = db.prepare(`SELECT d.number, d.doc_date, d.created_by_id, d.created_by, d.meta FROM docs d
    WHERE d.type = 'cash_tx' AND d.status NOT IN ('cancelled', 'rejected') AND d.doc_date >= ?
      AND json_extract(d.meta, '$.direction') = ? AND ABS(json_extract(d.meta, '$.amount') - ?) < 0.005
      AND ${p ? "json_extract(d.meta, '$.role') = ? AND json_extract(d.meta, '$.partyId') = ?" : "json_extract(d.meta, '$.partyId') IS NULL AND json_extract(d.meta, '$.typeId') = ?"}
    ORDER BY d.id DESC LIMIT 1`).get(since, t.direction, amount, ...(p ? [t.role, p.id] : [t.id]));
  if (!prev) return;
  const m = JSON.parse(prev.meta || '{}');
  const who = (prev.created_by_id && db.prepare('SELECT name FROM users WHERE id = ?').get(prev.created_by_id)?.name) || null;
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(prev.doc_date)) / 60_000));
  const sum = Number(amount).toLocaleString('ru-RU').replace(/\u00a0/g, ' ');
  throw new StockError(`Bu to'lov ${mins ? `${mins} daqiqa oldin` : 'hozirgina'} yozilgan: TR-${prev.number} — ${m.party ?? m.type}, ${sum} so'm${who ? ` (${who})` : ''}. Ikkinchi marta yozilsinmi?`,
    { dup: { label: `TR-${prev.number}`, at: prev.doc_date, by: who } });
}

export function createCashTx(db, b, { actor, userId, owner = false }) {
  const uuid = String(b?.uuid || randomUUID()).slice(0, 80);
  const ex = db.prepare('SELECT * FROM docs WHERE uuid = ?').get(uuid);
  if (ex) { if (ex.type !== 'cash_tx') fail('Bu UUID boshqa hujjatda ishlatilgan'); return ex; }
  const x = txParts(db, b);
  const { t, p, note } = x;
  if (!b?.force) sameTxSoon(db, x);
  const wait = t.direction === 'in' && kirimNeedsApproval(db, { userId, owner }, x.box.id);
  return db.transaction(() => {
    const at = nowIso();
    const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, to_user, vendor_id, person_id, note, created_by, created_by_id)
      VALUES (?, 'cash_tx', ?, 'draft', ?, ?, ?, ?, ?, ?, ?)`).run(uuid, nextNumber(db, 'cash_tx'), at, t.role === 'staff' || t.role === 'agent' ? p.id : null,
      t.role === 'vendor' ? p.id : null, t.role === 'person' ? p.id : null, note, actor, userId).lastInsertRowid);
    if (wait) {
      // Kutilmoqda: nothing moves yet; the request is kept to be written when accepted.
      const meta = { ...txMeta(x), pending: true, request: { typeId: t.id, cashboxId: x.box.id, methodId: x.method.id, amount: x.amount, partyId: p?.id ?? null, note },
        balance_before: p ? shownBalance(db, t.role, p.id) : null };
      db.prepare("UPDATE docs SET status = 'sent', meta = ? WHERE id = ?").run(JSON.stringify(meta), id);
    } else writeTx(db, id, x, actor);
    return getDoc(db, id);
  })();
}
// The cashbox's full keeper accepts a waiting Kirim: the money goes in now ("Bajarilgan").
export function acceptCashTx(db, id, actor) {
  const d = getDoc(db, id);
  if (!d || d.type !== 'cash_tx') fail('Topilmadi');
  if (d.status !== 'sent') fail(d.status === 'posted' ? 'Allaqachon qabul qilingan' : 'Bu kirim kutilmayapti');
  const m = J(d.meta);
  const x = txParts(db, { ...m.request, direction: 'in' }, { waiting: true });
  db.transaction(() => writeTx(db, id, x, actor, { accepted_by: actor, accepted_at: nowIso(), waited: true }))();
  return getDoc(db, id);
}
// ... or refuses it: nothing is written; the Kirim has to be made again.
export function rejectCashTx(db, id, actor, reason) {
  const d = getDoc(db, id);
  if (!d || d.type !== 'cash_tx') fail('Topilmadi');
  if (d.status !== 'sent') fail('Bu kirim kutilmayapti');
  db.prepare("UPDATE docs SET status = 'rejected', cancelled_at = ?, cancelled_by = ?, cancel_reason = ? WHERE id = ?").run(nowIso(), actor, reason || 'Qabul qilinmadi', id);
  return getDoc(db, id);
}
// Waiting Kirims: those this person may accept, and their own.
export function pendingKirims(db, { userId, owner }) {
  return db.prepare("SELECT * FROM docs WHERE type = 'cash_tx' AND status = 'sent' ORDER BY doc_date DESC, id DESC LIMIT 200").all().map((d) => {
    const m = J(d.meta);
    const canAccept = mayAcceptKirim(db, { userId, owner }, m.cashboxId);
    if (!canAccept && d.created_by_id !== userId) return null;
    return { key: `d${d.id}`, id: d.id, label: `TR-${d.number}`, at: d.doc_date, amount: m.amount, type: m.type, party: m.party, role_label: m.role ? CASH_ROLES[m.role] : null,
      cashbox: m.cashbox, cashbox_id: m.cashboxId, method: m.method, by: d.created_by, by_name: actorName(db, d.created_by), mine: d.created_by_id === userId, canAccept };
  }).filter(Boolean);
}
export function cancelCashTx(db, id, actor, reason) {
  const d = getDoc(db, id);
  if (!d || d.type !== 'cash_tx') fail('Topilmadi');
  if (d.status === 'cancelled') fail('Allaqachon bekor qilingan');
  const m = J(d.meta);
  if (m.direction === 'in') needCash(db, m.cashboxId, m.methodId, m.amount, " — kirimni bekor qilib bo'lmaydi");
  db.transaction(() => {
    cancelDocTx(db, d, actor, reason || 'Bekor qilindi');
    if (m.paymentId) db.prepare("UPDATE payments SET voided_at = datetime('now'), void_reason = ?, voided_by = ? WHERE id = ? AND voided_at IS NULL").run(reason || 'Kassa tranzaksiyasi bekor qilindi', actor, m.paymentId);
  })();
  return getDoc(db, id);
}

// ---------------------------------------------------------------- Kassa balansini o'rnatish
// (2026-12-04, panel only) The real money in one cashbox is written per payment method;
// each difference is booked as "Kassa to'g'rilanishi" (a cash entry per method and a line
// of profit and loss: more = income, less = expense). From then on the cashbox goes on
// from those figures. lines: [{ methodId, target }] — only the methods that were filled.
export function createCashSet(db, b, { actor, userId }) {
  const uuid = String(b?.uuid || randomUUID()).slice(0, 80);
  const ex = db.prepare('SELECT * FROM docs WHERE uuid = ?').get(uuid);
  if (ex) { if (ex.type !== 'cash_set') fail('Bu UUID boshqa hujjatda ishlatilgan'); return ex; }
  const box = companyBox(db, b?.cashboxId);
  const note = b?.note ? String(b.note).trim().slice(0, 300) || null : null;
  const seen = new Set();
  const lines = (Array.isArray(b?.lines) ? b.lines : []).filter((l) => l && l.target !== '' && l.target != null).map((l) => {
    const m = db.prepare('SELECT id, name FROM payment_methods WHERE id = ?').get(Number(l.methodId));
    if (!m) fail("To'lov usuli topilmadi");
    if (seen.has(m.id)) fail(`${m.name} ikki marta yozilgan`);
    seen.add(m.id);
    const target = Number(l.target);
    if (!Number.isFinite(target) || target < 0 || target > 1e11) fail(`${m.name}: haqiqiy summani to'g'ri yozing`);
    return { methodId: m.id, method: m.name, target: r2(target) };
  });
  if (!lines.length) fail('Kamida bitta haqiqiy summani yozing');
  return db.transaction(() => {
    const at = nowIso();
    const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, note, created_by, created_by_id)
      VALUES (?, 'cash_set', ?, 'draft', ?, ?, ?, ?)`).run(uuid, nextNumber(db, 'cash_set'), at, note, actor, userId).lastInsertRowid);
    const ctx = { doc: getDoc(db, id), at, touched: new Set() };
    const text = note ? `Kassa to'g'rilanishi: ${note}` : "Kassa to'g'rilanishi";
    const out = lines.map((l) => {
      const before = methodBalance(db, box.id, l.methodId);
      const diff = r2(l.target - before);
      if (Math.abs(diff) >= 0.005) {
        db.prepare("INSERT INTO cash_entries (cashbox_id, amount, method_id, doc_id, kind, note, at) VALUES (?, ?, ?, ?, 'cash_set', ?, ?)").run(box.id, diff, l.methodId, id, text, at);
        pnl(db, ctx, { kind: diff > 0 ? 'income' : 'expense', name: "Kassa to'g'rilanishi", code: 'cash_set' }, Math.abs(diff), `${box.name} · ${l.method}`);
      }
      return { ...l, before, diff };
    });
    const meta = { cashboxId: box.id, cashbox: box.name, lines: out, diff: r2(out.reduce((s, l) => s + l.diff, 0)) };
    db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ?, meta = ? WHERE id = ?").run(actor, at, JSON.stringify(meta), id);
    return getDoc(db, id);
  })();
}
// Cancelling books every difference back (the cashbox must still hold what was added).
export function cancelCashSet(db, id, actor, reason) {
  const d = getDoc(db, id);
  if (!d || d.type !== 'cash_set') fail('Topilmadi');
  if (d.status === 'cancelled') fail('Allaqachon bekor qilingan');
  const m = J(d.meta);
  for (const l of m.lines ?? []) {
    if (l.diff > 0.004) needCash(db, m.cashboxId, l.methodId, l.diff, " — to'g'rilashni bekor qilib bo'lmaydi");
  }
  db.transaction(() => cancelDocTx(db, d, actor, reason || 'Bekor qilindi'))();
  return getDoc(db, id);
}

// ---------------------------------------------------------------- reading
// Every company cashbox with its balance split by payment method (no method = cash).
export function cashOverview(db) {
  const methods = db.prepare('SELECT id, name, active FROM payment_methods ORDER BY sort, id').all();
  const cash = naqdId(db);
  const boxes = db.prepare("SELECT id, name, kind, is_main, allow_negative FROM cashboxes WHERE active = 1 AND COALESCE(kind, '') <> 'agent' ORDER BY is_main DESC, id").all().map((b) => {
    const parts = new Map(db.prepare('SELECT COALESCE(method_id, ?) m, ROUND(SUM(amount), 2) a FROM cash_entries WHERE cashbox_id = ? GROUP BY COALESCE(method_id, ?)').all(cash, b.id, cash).map((r) => [r.m, r.a]));
    const by = methods.filter((m) => m.active || Math.abs(parts.get(m.id) ?? 0) >= 0.005).map((m) => ({ id: m.id, name: m.name, balance: r2(parts.get(m.id) ?? 0) }));
    return { ...b, balance: boxBalance(db, b.id), methods: by };
  });
  const totals = methods.map((m) => ({ id: m.id, name: m.name, balance: r2(boxes.reduce((s, b) => s + (b.methods.find((x) => x.id === m.id)?.balance ?? 0), 0)) }))
    .filter((m) => Math.abs(m.balance) >= 0.005 || methods.find((x) => x.id === m.id).active);
  return { total: r2(boxes.reduce((s, b) => s + b.balance, 0)), boxes, methods: totals, posCashbox: Number(getSetting(db, 'pos_cashbox')) || null, defaultCashbox: defaultCashbox(db) };
}

// the cashbox a Kirim / Chiqim / payment form picks first: the one set in Savdo sozlamalari
// ('default_cashbox'), else Asosiy kassa (Oddiy savdo keeps its own pos_cashbox)
export function defaultCashbox(db) {
  const id = Number(getSetting(db, 'default_cashbox')) || null;
  if (id && db.prepare("SELECT 1 FROM cashboxes WHERE id = ? AND active = 1 AND COALESCE(kind, '') <> 'agent'").get(id)) return id;
  return db.prepare('SELECT id FROM cashboxes WHERE is_main = 1 AND active = 1 ORDER BY id LIMIT 1').get()?.id ?? null;
}

const FIXED = { sale: 'Sotuv', return: 'Qaytarish', vendor_pay: "Ta'minotchiga to'lov", purchase: 'Xarid', staff_pay: "Xodimga to'lov", cash_move: 'Kassadan kassaga',
  cash_open: "Boshlang'ich qoldiq", cash_count: "Kassa sanog'i", cash_set: "Kassa to'g'rilanishi", vendor_return: "Ta'minotchiga qaytarish", payment: "Mijozdan to'lov" };
const PREFIX = { cash_tx: 'TR', expense: 'XR', income: 'KR', cash_move: 'KO', cash_open: 'KB', cash_count: 'KS', cash_set: 'KT', vendor_pay: 'YT', staff_pay: 'IP', purchase: 'XK' };
const userName = (db, id) => (id ? holderName(db, { userId: id }) : null);
// Money that came to a company cashbox from an agent: the cash they handed over, or a shop's card /
// bank payment taken by them (it pays the agent's own debt). null = not an agent's.
export const agentPayer = (d, m = J(d?.meta), db = null) => (d?.source === 'agent_cash' ? db?.prepare('SELECT agent_id FROM sales_handovers WHERE doc_id = ?').get(d.id)?.agent_id ?? 0
  : d?.type === 'payment' && m.agentId ? m.agentId : null);
function describe(db, row) {
  const d = row.doc_id ? getDoc(db, row.doc_id) : null;
  const pay = row.payment_id ? db.prepare('SELECT p.*, s.name AS supplier FROM payments p JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?').get(row.payment_id) : null;
  const m = J(d?.meta);
  let type = null; let party = null; let role = null;
  if (d) {
    type = d.type === 'cash_tx' ? m.type : d.type === 'expense' || d.type === 'income' ? m.category : d.source === 'pos' ? (d.type === 'sale' ? 'Oddiy savdo' : 'Oddiy savdodan qaytarish') : FIXED[d.type] ?? DOC_TYPES[d.type]?.label ?? d.type;
    const agent = agentPayer(d, m, db);
    if (agent != null) { type = "Agent to'lovi"; party = userName(db, agent); role = 'agent'; }
    else if (d.type === 'cash_tx') { party = m.party; role = m.role; }
    else if (d.vendor_id) { party = db.prepare('SELECT name FROM vendors WHERE id = ?').get(d.vendor_id)?.name ?? null; role = 'vendor'; }
    else if (d.to_user) { party = userName(db, d.to_user); role = 'staff'; }
    else if (d.person_id) { party = db.prepare('SELECT name FROM persons WHERE id = ?').get(d.person_id)?.name ?? null; role = 'person'; }
    else if (d.type === 'cash_move') party = m.from && m.to ? `${m.from} → ${m.to}` : null;
  } else if (pay) { type = "Xonadonga to'lov"; party = pay.supplier; role = 'household'; } else type = row.kind === 'opening' ? "Boshlang'ich qoldiq" : row.kind ?? '';
  const label = d ? `${PREFIX[d.type] ?? DOC_TYPES[d.type]?.prefix ?? d.type}-${d.number}` : pay ? `TL-${pay.number}` : `#${row.eid}`;
  const cancelled = d ? d.status === 'cancelled' : !!pay?.voided_at;
  return { d, pay, m, type, party, role, label, cancelled };
}
// Who did it, as a person's name (2026-12-09): 'user:barkamol' -> "Barkamol" (the login when no name).
export function actorName(db, actor) {
  if (!actor) return null;
  const a = String(actor);
  if (a === 'system') return 'Tizim';
  if (!a.startsWith('user:')) return a;
  const login = a.slice(5);
  const u = db.prepare('SELECT name FROM users WHERE login = ?').get(login);
  return u?.name || login;
}
export function cashFeed(db, { cashboxId = null, dir = null, from = null, to = null, typeId = null, limit = 200, docIds = null, paymentIds = null } = {}) {
  const where = ["COALESCE(cb.kind, '') <> 'agent'", "COALESCE(e.kind, '') NOT IN ('reversal', 'household_void')"]; const args = [];
  // only these documents / household payments (a counterparty's profile)
  if (docIds || paymentIds) {
    const d = (docIds ?? []).map(Number).filter(Boolean); const p = (paymentIds ?? []).map(Number).filter(Boolean);
    if (!d.length && !p.length) return [];
    where.push(`(${[d.length ? `e.doc_id IN (${d.join(',')})` : null, p.length ? `e.payment_id IN (${p.join(',')})` : null].filter(Boolean).join(' OR ')})`);
  }
  if (cashboxId) { where.push('e.cashbox_id = ?'); args.push(Number(cashboxId)); }
  if (from) { where.push("date(e.at, '+5 hours') >= ?"); args.push(from); }
  if (to) { where.push("date(e.at, '+5 hours') <= ?"); args.push(to); }
  if (typeId) { where.push("e.doc_id IN (SELECT id FROM docs WHERE type = 'cash_tx' AND json_extract(meta, '$.typeId') = ?)"); args.push(Number(typeId)); }
  const having = dir === 'in' ? 'SUM(e.amount) > 0.004' : dir === 'out' ? 'SUM(e.amount) < -0.004' : 'ABS(SUM(e.amount)) >= 0.005';
  const rows = db.prepare(`SELECT e.doc_id, e.payment_id, e.cashbox_id, cb.name AS cashbox, e.method_id, pm.name AS method, ROUND(SUM(e.amount), 2) AS amount, MIN(e.at) AS at,
      MIN(e.kind) AS kind, MIN(e.id) AS eid, MIN(e.note) AS note
    FROM cash_entries e JOIN cashboxes cb ON cb.id = e.cashbox_id LEFT JOIN payment_methods pm ON pm.id = e.method_id
    WHERE ${where.join(' AND ')}
    GROUP BY COALESCE('d' || e.doc_id, 'p' || e.payment_id, 'e' || e.id), e.cashbox_id, e.method_id HAVING ${having}
    ORDER BY at DESC, eid DESC LIMIT ?`).all(...args, Math.min(Number(limit) || 200, 5000));
  return rows.map((r) => {
    const x = describe(db, r);
    return { key: r.doc_id ? `d${r.doc_id}` : r.payment_id ? `p${r.payment_id}` : `e${r.eid}`, label: x.label, at: r.at, dir: r.amount > 0 ? 'in' : 'out', amount: Math.abs(r.amount),
      cashbox_id: r.cashbox_id, cashbox: r.cashbox, method: r.method ?? 'Naqd', type: x.type, party: x.party, role: x.role, role_label: x.role ? CASH_ROLES[x.role] : null,
      note: (x.d ? x.d.note : x.pay ? x.pay.note : r.note) ?? null, cancelled: x.cancelled, by: x.d?.created_by ?? x.pay?.created_by ?? null, by_name: actorName(db, x.d?.created_by ?? x.pay?.created_by) };
  });
}
// Kassa filters (2026-12-09): counterparty, its section, transaction type, payment method, who did it,
// and a search over the visible text. Facets: what can be picked in the period's list.
const low = (s) => String(s ?? '').toLocaleLowerCase('uz');
export function refineFeed(list, { party = null, role = null, type = null, method = null, by = null, q = null } = {}) {
  const words = low(q).split(/\s+/).filter(Boolean);
  return list.filter((r) => (!party || r.party === party) && (!role || r.role === role) && (!type || r.type === type)
    && (!method || r.method === method) && (!by || r.by === by)
    && (!words.length || words.every((w) => low([r.label, r.type, r.party, r.role_label, r.note, r.by_name, r.cashbox, r.method, String(r.amount)].join(' ')).includes(w))));
}
export function feedFacets(list) {
  const uniq = (xs) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'uz'));
  const people = new Map(); for (const r of list) if (r.by) people.set(r.by, r.by_name ?? r.by);
  const roles = new Map(); for (const r of list) if (r.role) roles.set(r.role, r.role_label ?? r.role);
  return { parties: uniq(list.map((r) => r.party)), types: uniq(list.map((r) => r.type)), methods: uniq(list.map((r) => r.method)),
    people: [...people].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'uz')),
    roles: [...roles].map(([id, name]) => ({ id, name })) };
}
// One transaction as a document: what, where, how, who, and the counterparty's balance
// before / change / after (when known).
const FIN_CANCEL = new Set(['expense', 'income', 'cash_move', 'cash_open', 'vendor_pay', 'staff_pay']);
export function cashTxDetail(db, key) {
  const k = String(key); const n = Number(k.slice(1));
  let rows;
  if (k[0] === 'd') rows = db.prepare("SELECT e.*, cb.name AS cashbox, cb.kind AS box_kind, pm.name AS method FROM cash_entries e JOIN cashboxes cb ON cb.id = e.cashbox_id LEFT JOIN payment_methods pm ON pm.id = e.method_id WHERE e.doc_id = ? AND COALESCE(e.kind, '') <> 'reversal' ORDER BY e.id").all(n);
  else if (k[0] === 'p') rows = db.prepare("SELECT e.*, cb.name AS cashbox, cb.kind AS box_kind, pm.name AS method FROM cash_entries e JOIN cashboxes cb ON cb.id = e.cashbox_id LEFT JOIN payment_methods pm ON pm.id = e.method_id WHERE e.payment_id = ? AND e.kind = 'household' ORDER BY e.id").all(n);
  else rows = db.prepare('SELECT e.*, cb.name AS cashbox, cb.kind AS box_kind, pm.name AS method FROM cash_entries e JOIN cashboxes cb ON cb.id = e.cashbox_id LEFT JOIN payment_methods pm ON pm.id = e.method_id WHERE e.id = ?').all(n);
  if (!rows.length && k[0] !== 'd') return null;
  const first = rows.find((r) => r.box_kind !== 'agent') ?? rows[0] ?? {};
  const x = describe(db, { doc_id: k[0] === 'd' ? n : null, payment_id: k[0] === 'p' ? n : first.payment_id ?? null, eid: first.id, kind: first.kind });
  if (k[0] === 'd' && !x.d) return null;
  const company = rows.filter((r) => r.box_kind !== 'agent');
  const sum = r2(company.reduce((s, r) => s + r.amount, 0));
  const m = x.m;
  let before = m.balance_before ?? null; let after = m.balance_after ?? null;
  if (x.d?.type === 'vendor_pay' && before != null) { before = r2(-before); after = r2(-after); }
  const dir = x.d?.type === 'cash_tx' ? m.direction : sum > 0 ? 'in' : sum < 0 ? 'out' : 'move';
  let cancel = null; let hint = null;
  const waiting = x.d?.type === 'cash_tx' && x.d.status === 'sent'; const refused = x.d?.status === 'rejected';
  if (waiting || refused) { before = null; after = null; } // nothing reached the balance yet
  if (x.d && agentPayer(x.d, m, db) != null) hint = x.d.type === 'payment' ? "Agent → Amallar tarixi sahifasidan bekor qilinadi" : "Agent → Agentdan qaytarish va to'lov sahifasidan bekor qilinadi";
  else if (x.d?.type === 'cash_tx') cancel = waiting || refused ? null : 'cash_tx';
  else if (x.d?.type === 'cash_set') cancel = 'cash_set';
  else if (x.d && FIN_CANCEL.has(x.d.type)) cancel = 'fin';
  else if (x.d?.source === 'pos') hint = "Oddiy savdo tarixidan bekor qilinadi";
  else if (x.pay) hint = "Xonadon to'lovlaridan bekor qilinadi";
  return {
    key: k, label: x.label, type: x.type, dir, dir_label: DIRS[dir] ?? 'Kassadan kassaga', amount: x.d?.type === 'cash_tx' ? m.amount : Math.abs(sum) || Math.abs(company[0]?.amount ?? 0),
    cashbox: company.map((r) => r.cashbox).filter((v, i, a) => a.indexOf(v) === i).join(', ') || m.cashbox || null,
    method: company.map((r) => r.method ?? 'Naqd').filter((v, i, a) => a.indexOf(v) === i).join(', ') || m.method || null,
    entries: company.map((r) => ({ cashbox_id: r.cashbox_id, cashbox: r.cashbox, method: r.method, amount: r.amount })),
    party: x.party, role: x.role, role_label: x.role ? CASH_ROLES[x.role] : (x.d?.type === 'cash_tx' ? 'Boshqa' : null),
    balance_before: before, balance_after: after, change: before != null && after != null ? r2(after - before) : null,
    note: (x.d ? x.d.note : x.pay ? x.pay.note : first.note) ?? null, at: x.d?.doc_date ?? x.pay?.paid_at ?? first.at, by: x.d?.created_by ?? x.pay?.created_by ?? null, by_name: actorName(db, x.d?.created_by ?? x.pay?.created_by),
    accepted_by_name: actorName(db, m.accepted_by), cancelled_by_name: actorName(db, x.d?.cancelled_by ?? x.pay?.voided_by),
    cancelled: x.cancelled, cancelled_at: x.d?.cancelled_at ?? x.pay?.voided_at ?? null, cancel_reason: x.d?.cancel_reason ?? x.pay?.void_reason ?? null,
    cancelled_by: x.d?.cancelled_by ?? x.pay?.voided_by ?? null, status: waiting ? 'pending' : refused ? 'rejected' : x.cancelled ? 'cancelled' : 'done',
    status_label: waiting ? 'Kutilmoqda' : refused ? 'Qabul qilinmadi' : x.cancelled ? 'Bekor qilingan' : 'Bajarilgan', cashbox_id: m.cashboxId ?? company[0]?.cashbox_id ?? null,
    accepted_by: m.accepted_by ?? null, created_by_id: x.d?.created_by_id ?? null, doc_id: x.d?.id ?? null, doc_type: x.d?.type ?? null, cancel: x.cancelled ? null : cancel, hint: x.cancelled ? null : hint,
  };
}
