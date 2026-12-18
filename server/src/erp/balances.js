// Balanslar (2026-12-03): every counterparty balance in one place — per role (Xonadonlar,
// Ta'minotchilar, Mijozlar, Agentlar, Xodimlar), per counterparty, and "Balanslarni
// o'rnatish": a document that sets the real balance of many role records at once
// (a wrong figure corrected, or the balances a running business starts with).
//
// Balances read "+ they owe us, − we owe them" everywhere (as on the counterparty card).
// A setting writes the difference into the role's own ledger:
//   person / staff / agent → party_entries (their sign is the same);
//   vendor                 → party_entries with the opposite sign (vendor: + = we owe);
//   household              → the milk ledger's adjustments (+ = we owe), batch = the document.
import { randomUUID } from 'node:crypto';
import { StockError, getDoc, nextNumber, r2 } from './stock.js';
import { CASH_ROLES, roleBalance, roleParties } from './cash.js';
import { listCounterparties } from './counterparties.js';
import { listShops, shopBalance } from './sales.js';
import { balances as householdLedger } from '../ledger.js';

// A shop's debt is to its agent, not to the company: it is no role of the cash documents or
// of the company's balances, only its figure can be set here (+ = the shop owes).
const SET_ROLES = { ...CASH_ROLES, shop: "Do'kon" };
const setParties = (db, role, { q = '', limit = 100 } = {}) => (role === 'shop' ? listShops(db, { q: String(q).trim() }).slice(0, limit).map((s) => ({ id: s.id, name: s.name, phone: s.phone, balance: s.balance })) : roleParties(db, role, { q, limit }));
const setBalance = (db, role, id) => (role === 'shop' ? shopBalance(db, id) : roleBalance(db, role, id));
const fail = (m) => { throw new StockError(m); };
const nowIso = () => new Date().toISOString();
const J = (v) => { try { return v ? JSON.parse(v) : {}; } catch { return {}; } };
const totalsOf = (rows) => ({
  theyOwe: r2(rows.reduce((s, r) => s + Math.max(0, r.balance), 0)),
  weOwe: r2(rows.reduce((s, r) => s + Math.max(0, -r.balance), 0)),
  net: r2(rows.reduce((s, r) => s + r.balance, 0)),
  debtors: rows.filter((r) => r.balance > 0.004).length,
  creditors: rows.filter((r) => r.balance < -0.004).length,
});

// One role: every active record (and inactive ones still holding a balance).
export function roleBalances(db, role, { q = '' } = {}) {
  if (!CASH_ROLES[role]) fail("Bo'lim noto'g'ri");
  let rows;
  if (role === 'household') {
    // the milk ledger computes all households in one query (+ = we owe there)
    rows = householdLedger(db, { q }).rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone, active: !!r.active, balance: r2(-r.balance), purchased: r.purchased, paid: r.paid, last_payment: r.last_payment }))
      .filter((r) => r.active || Math.abs(r.balance) >= 0.01);
  } else {
    rows = roleParties(db, role, { q, limit: 100000 }).map((r) => ({ ...r, active: true }));
  }
  const cp = { person: 'persons', vendor: 'vendors', household: 'suppliers', staff: 'users', agent: 'users' }[role];
  const cpOf = db.prepare(`SELECT cp_id FROM ${cp} WHERE id = ?`);
  rows = rows.map((r) => ({ ...r, cp_id: cpOf.get(r.id)?.cp_id ?? null })).sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
  return { role, role_label: CASH_ROLES[role], rows, totals: totalsOf(rows) };
}
export function counterpartyBalances(db, { q = '' } = {}) {
  const rows = listCounterparties(db, { q }).map((c) => ({ key: c.key, id: c.id, name: c.name, phone: c.phone, roles: c.roles.map((r) => CASH_ROLES[r] ?? r), balance: c.balance, active: c.active }));
  return { rows, totals: totalsOf(rows) };
}

// ---------------------------------------------------------------- Balanslarni o'rnatish
// Every role record matching the search, with its balance now (for the form's search bar).
export function setCandidates(db, { q = '', limit = 30 } = {}) {
  const qq = String(q || '').trim();
  if (!qq) return [];
  const out = [];
  for (const role of Object.keys(SET_ROLES)) {
    for (const r of setParties(db, role, { q: qq, limit })) out.push({ role, role_label: SET_ROLES[role], id: r.id, name: r.name, phone: r.phone, balance: r.balance });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit);
}
function applyDiff(db, ctx, role, id, diff, note) {
  if (Math.abs(diff) < 0.005) return;
  const party = (type, amount) => db.prepare("INSERT INTO party_entries (party_type, party_id, amount, kind, doc_id, note, at) VALUES (?, ?, ?, 'balance_set', ?, ?, ?)")
    .run(type, id, r2(amount), ctx.doc.id, note, ctx.at);
  if (role === 'person' || role === 'staff' || role === 'agent') party(role, diff);
  else if (role === 'shop') party('customer', diff);
  else if (role === 'vendor') party('vendor', -diff);
  else if (role === 'household') {
    db.prepare('INSERT INTO adjustments (supplier_id, delta, note, batch_id, created_by) VALUES (?, ?, ?, ?, ?)')
      .run(id, Math.round(-diff), note, ctx.doc.uuid, ctx.actor);
  }
}
// lines: [{ role, id, target }] — target = the real balance (+ they owe us, − we owe them).
export function createBalanceSet(db, b, { actor, userId }) {
  const uuid = String(b?.uuid || randomUUID()).slice(0, 80);
  const ex = db.prepare('SELECT * FROM docs WHERE uuid = ?').get(uuid);
  if (ex) { if (ex.type !== 'balance_set') fail('Bu UUID boshqa hujjatda ishlatilgan'); return ex; }
  const note = b?.note ? String(b.note).trim().slice(0, 300) || null : null;
  const seen = new Set();
  const lines = (Array.isArray(b?.lines) ? b.lines : []).map((l, i) => {
    if (!SET_ROLES[l?.role]) fail(`${i + 1}-qator: bo'lim noto'g'ri`);
    const target = Number(l.target);
    if (l.target === '' || l.target == null || !Number.isFinite(target) || Math.abs(target) > 1e11) fail(`${i + 1}-qator: haqiqiy summani yozing`);
    const row = setParties(db, l.role, { limit: 100000 }).find((r) => r.id === Number(l.id))
      ?? (l.role === 'household' ? db.prepare('SELECT id, name, phone FROM suppliers WHERE id = ?').get(Number(l.id)) : null);
    if (!row) fail(`${i + 1}-qator: kontragent topilmadi`);
    // a shop's balance is with its agent
    if (l.role === 'shop' && Math.abs(target) >= 0.01 && !db.prepare('SELECT agent_id FROM customers WHERE id = ?').get(row.id)?.agent_id) fail(`"${row.name}" — avval do'konga agent biriktiring (balans shu agent bilan)`);
    const key = `${l.role}:${row.id}`;
    if (seen.has(key)) fail(`${row.name} (${SET_ROLES[l.role]}) ikki marta yozilgan`);
    seen.add(key);
    return { role: l.role, id: row.id, name: row.name, target: l.role === 'household' ? Math.round(target) : r2(target) };
  });
  if (!lines.length) fail('Kamida bitta kontragent qo\'shing');
  return db.transaction(() => {
    const at = nowIso();
    const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, note, created_by, created_by_id)
      VALUES (?, 'balance_set', ?, 'draft', ?, ?, ?, ?)`).run(uuid, nextNumber(db, 'balance_set'), at, note, actor, userId).lastInsertRowid);
    const ctx = { doc: getDoc(db, id), at, actor };
    const out = lines.map((l) => {
      const before = setBalance(db, l.role, l.id);
      const diff = r2(l.target - before);
      applyDiff(db, ctx, l.role, l.id, diff, note ? `Balans o'rnatildi: ${note}` : "Balans o'rnatildi");
      return { ...l, before, diff, after: setBalance(db, l.role, l.id) };
    });
    const meta = { lines: out, count: out.length, changed: out.filter((l) => Math.abs(l.diff) >= 0.005).length, diff: r2(out.reduce((s, l) => s + l.diff, 0)) };
    db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ?, meta = ? WHERE id = ?").run(actor, at, JSON.stringify(meta), id);
    return getDoc(db, id);
  })();
}
const docOut = (d) => {
  const m = J(d.meta);
  return { id: d.id, label: `BO-${d.number}`, number: d.number, at: d.doc_date, note: d.note, status: d.status, by: d.created_by, cancelled_at: d.cancelled_at, cancel_reason: d.cancel_reason,
    lines: (m.lines ?? []).map((l) => ({ ...l, role_label: SET_ROLES[l.role] })), count: m.count ?? 0, changed: m.changed ?? 0, diff: m.diff ?? 0 };
};
export const listBalanceSets = (db, { from = null, to = null } = {}) => db.prepare(`SELECT * FROM docs WHERE type = 'balance_set'
  AND (? IS NULL OR date(doc_date, '+5 hours') >= ?) AND (? IS NULL OR date(doc_date, '+5 hours') <= ?) ORDER BY doc_date DESC, id DESC LIMIT 500`).all(from, from, to, to).map(docOut);
export function balanceSet(db, id) {
  const d = getDoc(db, id);
  return d && d.type === 'balance_set' ? docOut(d) : null;
}
// Cancelling puts every balance back by the same differences.
export function cancelBalanceSet(db, id, actor, reason) {
  const d = getDoc(db, id);
  if (!d || d.type !== 'balance_set') fail('Topilmadi');
  if (d.status === 'cancelled') fail('Allaqachon bekor qilingan');
  const m = J(d.meta);
  db.transaction(() => {
    const at = nowIso();
    db.prepare(`INSERT INTO party_entries (party_type, party_id, amount, kind, doc_id, note, at)
      SELECT party_type, party_id, -amount, 'reversal', doc_id, 'Bekor qilindi', ? FROM party_entries WHERE doc_id = ? AND kind <> 'reversal'`).run(at, d.id);
    for (const l of m.lines ?? []) {
      if (l.role === 'household' && Math.abs(l.diff) >= 0.005) {
        db.prepare('INSERT INTO adjustments (supplier_id, delta, note, batch_id, created_by) VALUES (?, ?, ?, ?, ?)').run(l.id, Math.round(l.diff), `Bekor qilindi: BO-${d.number}`, `${d.uuid}-x`, actor);
      }
    }
    db.prepare("UPDATE docs SET status = 'cancelled', cancelled_by = ?, cancelled_at = ?, cancel_reason = ? WHERE id = ?").run(actor, at, String(reason || 'Bekor qilindi').slice(0, 300), d.id);
  })();
  return balanceSet(db, id);
}
