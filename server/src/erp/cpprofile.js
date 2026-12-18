// Kontragent profili (2026-12-09): everything one counterparty did with us, for a period —
// a dashboard, the akt-sverka (opening balance, Debit / Kredit / Balans, each row opening into its
// products), trade history, sales by product, payments, and the part of its own section
// (milk taken from a household, a staff member's pay).
//
// Signs as everywhere in Kontragentlar: + they owe us, − we owe them. Debit = the balance moved
// in our favour (they took goods, we paid them); Kredit = in theirs (they paid, we took milk / goods).
// "Trade" per section: a customer buys (Sotuv / Qaytarish), a supplier sells to us (Xarid /
// Qaytarish), a household gives milk (Sut qabuli).
import { counterpartyCard, CP_ROLES } from './counterparties.js';
import { DOC_TYPES } from './stock.js';
import { actorName, cashFeed } from './cash.js';
import { AGENT_GOODS, AGENT_KINDS } from './agentacc.js';
import { statement as householdStatement } from '../ledger.js';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const J = (s) => { try { return JSON.parse(s || '{}') ?? {}; } catch { return {}; } };
// the Tashkent day of a stored time ('2026-12-09T10:00:00.000Z' or '2026-12-09 10:00:00')
export function localDay(at) {
  if (!at) return null;
  const s = String(at);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isFinite(t) ? new Date(t + 5 * 3600e3).toISOString().slice(0, 10) : s.slice(0, 10);
}
const KIND = { sale: 'Sotuv', return: 'Qaytarish', payment: "To'lov", pay: "To'lov", cash_in: 'Kassaga kirim', cash_out: 'Kassadan chiqim', balance_set: "Balansni o'rnatish",
  salary: 'Oylik', bonus: 'Bonus', fine: 'Jarima', piece: 'Ishbay haqi', purchase: 'Xarid', writeoff: 'Kamomad', goods_shortage: 'Mahsulot kamomadi', opening: "Boshlang'ich" };
const docLabel = (d) => (d ? `${DOC_TYPES[d.type]?.prefix ?? d.type}-${d.number}` : null);
const TRADE = { sale: 1, return: -1, purchase: 1, vendor_return: -1 };

function docLines(db, docId, withCost) {
  return db.prepare(`SELECT l.product_id, p.name, p.unit, l.qty, l.price, l.unit_cost FROM doc_lines l JOIN products p ON p.id = l.product_id WHERE l.doc_id = ? ORDER BY l.sort, l.id`).all(docId)
    .map((l) => { const price = l.price ?? (withCost ? l.unit_cost : null); return { product_id: l.product_id, name: l.name, unit: l.unit, qty: r2(l.qty), price: price == null ? null : r2(price), sum: price == null ? null : r2(price * l.qty) }; });
}
const docTotal = (d, lines) => r2(J(d.meta).total ?? lines.reduce((s, l) => s + (l.sum ?? 0), 0));

export function counterpartyProfile(db, key, { from = null, to = null } = {}) {
  const c = counterpartyCard(db, key);
  if (!c) return null;
  const inP = (at) => { const d = localDay(at); return (!from || d >= from) && (!to || d <= to); };
  const before = (at) => !!from && localDay(at) < from;
  const getDoc = db.prepare('SELECT * FROM docs WHERE id = ?');
  const docCache = new Map(); const doc = (id) => { if (!id) return null; if (!docCache.has(id)) docCache.set(id, getDoc.get(id)); return docCache.get(id); };

  // ---- every balance movement (the akt), oldest first
  const moves = []; const docIds = new Set(); const paymentIds = new Set(); const tradeDocs = new Map(); const pickups = []; const staffKinds = {};
  const fromParty = (type, id, role, sign) => {
    const list = db.prepare('SELECT * FROM party_entries WHERE party_type = ? AND party_id = ? ORDER BY at, id').all(type, id);
    // a cancelled document and its reversal net to nothing: left out
    const net = new Map(); for (const e of list) if (e.doc_id) net.set(e.doc_id, (net.get(e.doc_id) ?? 0) + e.amount);
    for (const e of list) {
      const d = doc(e.doc_id);
      if (d) docIds.add(d.id);
      if (d?.status === 'cancelled' && Math.abs(net.get(d.id) ?? 0) < 0.005) continue;
      if (d && TRADE[d.type]) tradeDocs.set(d.id, role);
      if (role === 'staff' || role === 'agent') staffKinds[e.kind] = r2((staffKinds[e.kind] ?? 0) + (inP(e.at) ? e.amount : 0));
      moves.push({ at: e.at, role, kind: e.kind, what: (type === 'agent' && AGENT_KINDS[e.kind]) || KIND[e.kind] || DOC_TYPES[d?.type]?.label || e.kind, note: (e.note && e.note !== KIND[e.kind] ? e.note : d?.note) || null, doc: docLabel(d), doc_id: d?.id ?? null,
        by_name: actorName(db, d?.created_by), amount: r2(sign * e.amount) });
    }
  };
  for (const m of c.members) {
    if (m.role === 'person') {
      const o = db.prepare('SELECT opening_balance FROM persons WHERE id = ?').get(m.id)?.opening_balance;
      if (o) moves.push({ at: null, role: 'person', kind: 'opening', what: "Boshlang'ich", amount: r2(o) });
      fromParty('person', m.id, 'person', 1);
      for (const d of db.prepare("SELECT id FROM docs WHERE person_id = ? AND type IN ('sale', 'return') AND status = 'posted'").all(m.id)) { tradeDocs.set(d.id, 'person'); docIds.add(d.id); }
    }
    if (m.role === 'staff' || m.role === 'agent') {
      fromParty('staff', m.id, m.role, 1);
      if (m.role === 'agent') fromParty('agent', m.id, 'agent', 1);
      for (const d of db.prepare("SELECT id FROM docs WHERE to_user = ? AND type IN ('staff_pay', 'cash_tx')").all(m.id)) docIds.add(d.id);
    }
    if (m.role === 'vendor') {
      const o = db.prepare('SELECT opening_balance FROM vendors WHERE id = ?').get(m.id)?.opening_balance;
      if (o) moves.push({ at: null, role: 'vendor', kind: 'opening', what: "Boshlang'ich", amount: r2(-o) });
      fromParty('vendor', m.id, 'vendor', -1);
      for (const d of db.prepare("SELECT id FROM docs WHERE vendor_id = ? AND type IN ('purchase', 'vendor_return', 'vendor_pay') AND status = 'posted'").all(m.id)) {
        docIds.add(d.id); if (TRADE[doc(d.id).type]) tradeDocs.set(d.id, 'vendor');
      }
    }
    if (m.role === 'household') {
      const st = householdStatement(db, m.id, { limit: 1000000 });
      if (st?.opening) moves.push({ at: null, role: 'household', kind: 'opening', what: "Boshlang'ich", amount: r2(-st.opening) });
      for (const e of [...(st?.entries ?? [])].reverse()) {
        if (e.kind === 'payment') { paymentIds.add(e.id); if (e.voided_at) continue; }
        if (e.kind === 'pickup') pickups.push(e);
        moves.push({ at: e.at, role: 'household', kind: e.kind,
          what: e.kind === 'pickup' ? 'Sut qabuli' : e.kind === 'payment' ? "To'lov" : 'Tuzatish', note: e.note || null,
          doc: e.kind === 'payment' ? `TL-${e.number}` : e.shift_number ? `Smena ${e.shift_number}` : null, by_name: e.by_name ?? null,
          lines: e.kind === 'pickup' ? [{ name: e.product_name, unit: e.unit, qty: r2(e.quantity), price: r2(e.price), sum: r2(e.amount) }] : null,
          amount: r2(e.kind === 'payment' ? e.amount : -e.amount) });
      }
    }
  }
  moves.sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? '')));
  let run = 0; let opening = 0; const rows = [];
  for (const mv of moves) {
    run = r2(run + mv.amount);
    if (!mv.at || before(mv.at)) { opening = run; continue; }
    if (!inP(mv.at)) continue;
    rows.push({ ...mv, role_label: CP_ROLES[mv.role], debit: mv.amount > 0 ? mv.amount : 0, credit: mv.amount < 0 ? -mv.amount : 0, balance: run });
  }
  const closing = rows.length ? rows[rows.length - 1].balance : opening;
  for (const r of rows) if (r.doc_id && !r.lines) { const d = doc(r.doc_id); if (d && TRADE[d.type]) r.lines = docLines(db, d.id, d.type === 'purchase' || d.type === 'vendor_return'); else if (d && r.role === 'agent' && AGENT_GOODS.includes(r.kind)) r.lines = docLines(db, d.id); }

  // ---- trade history (every trade document, all time — the dashboard needs it; the list is for the period)
  const trades = [...tradeDocs].map(([id, role]) => {
    const d = doc(id); const lines = docLines(db, id, d.type === 'purchase' || d.type === 'vendor_return'); const m = J(d.meta);
    const paid = d.source === 'pos' && m.payments ? r2(Object.entries(m.payments).filter(([k]) => k !== 'debt').reduce((s, [, v]) => s + (Number(v) || 0), 0)) : null;
    return { doc_id: id, label: docLabel(d), type: d.type, type_label: DOC_TYPES[d.type]?.label ?? d.type, sign: TRADE[d.type], role, role_label: CP_ROLES[role],
      at: d.posted_at ?? d.doc_date, status: d.status, total: docTotal(d, lines), paid, debt: d.source === 'pos' && m.payments ? r2(m.payments.debt ?? 0) : null,
      by_name: actorName(db, d.created_by), note: d.note, lines };
  }).filter((t) => t.status !== 'cancelled').sort((a, b) => String(b.at).localeCompare(String(a.at)));
  for (const p of pickups) trades.push({ doc_id: null, label: p.shift_number ? `Smena ${p.shift_number}` : 'Sut', type: 'milk', type_label: 'Sut qabuli', sign: 1, role: 'household', role_label: CP_ROLES.household,
    at: p.at, status: 'posted', total: r2(p.amount), by_name: p.by_name, lines: [{ name: p.product_name, unit: p.unit, qty: r2(p.quantity), price: r2(p.price), sum: r2(p.amount) }] });
  trades.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const tradesP = trades.filter((t) => inP(t.at));

  // ---- by product (the period)
  const byProd = new Map();
  for (const t of tradesP) for (const l of t.lines) {
    const k = `${t.role}:${l.name}`; const x = byProd.get(k) ?? { role: t.role, role_label: t.role_label, name: l.name, unit: l.unit, qty: 0, back: 0, sum: 0, n: 0 };
    if (t.sign > 0) x.qty = r2(x.qty + l.qty); else x.back = r2(x.back + l.qty);
    x.sum = r2(x.sum + t.sign * (l.sum ?? 0)); x.n += 1; byProd.set(k, x);
  }
  const products = [...byProd.values()].map((x) => ({ ...x, net: r2(x.qty - x.back), avg: x.qty - x.back ? r2(x.sum / (x.qty - x.back)) : null })).sort((a, b) => b.sum - a.sum);

  // ---- payments (money through the company cashboxes)
  const pays = cashFeed(db, { docIds: [...docIds], paymentIds: [...paymentIds], from, to, limit: 5000 });

  // ---- dashboard
  const today = localDay(new Date().toISOString());
  const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400e3);
  const d90 = new Date(Date.parse(today) - 89 * 86400e3).toISOString().slice(0, 10);
  const sections = {};
  for (const role of new Set(trades.map((t) => t.role))) {
    const all = trades.filter((t) => t.role === role); const plus = all.filter((t) => t.sign > 0);
    const p = tradesP.filter((t) => t.role === role);
    const sum = (xs) => r2(xs.reduce((s, t) => s + t.sign * t.total, 0));
    const last = plus[0]?.at ?? null; const first = plus[plus.length - 1]?.at ?? null;
    const p90 = plus.filter((t) => localDay(t.at) >= d90);
    const kg = role === 'household' ? r2(p.reduce((s, t) => s + t.lines.reduce((a, l) => a + l.qty, 0), 0)) : null;
    sections[role] = { role, role_label: CP_ROLES[role], first: localDay(first), last: localDay(last), days_since: last ? dayDiff(today, localDay(last)) : null,
      count: p.filter((t) => t.sign > 0).length, returns_count: p.filter((t) => t.sign < 0).length,
      gross: r2(p.filter((t) => t.sign > 0).reduce((s, t) => s + t.total, 0)), back: r2(p.filter((t) => t.sign < 0).reduce((s, t) => s + t.total, 0)), net: sum(p),
      avg: p.filter((t) => t.sign > 0).length ? r2(p.filter((t) => t.sign > 0).reduce((s, t) => s + t.total, 0) / p.filter((t) => t.sign > 0).length) : null,
      count90: p90.length, sum90: r2(p90.reduce((s, t) => s + t.total, 0)), qty: kg };
  }
  // month by month, the last 12 months: trade (net) and money in / out
  const months = []; const m0 = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  for (let i = 11; i >= 0; i -= 1) { const d = new Date(Date.UTC(m0.getUTCFullYear(), m0.getUTCMonth() - i, 1)); months.push({ month: d.toISOString().slice(0, 7), trade: 0, in: 0, out: 0 }); }
  const mi = new Map(months.map((m) => [m.month, m]));
  for (const t of trades) { const m = mi.get(localDay(t.at)?.slice(0, 7)); if (m) m.trade = r2(m.trade + t.sign * t.total); }
  for (const p of cashFeed(db, { docIds: [...docIds], paymentIds: [...paymentIds], from: `${months[0].month}-01`, limit: 5000 })) {
    if (p.cancelled) continue; const m = mi.get(localDay(p.at)?.slice(0, 7)); if (m) m[p.dir === 'in' ? 'in' : 'out'] = r2(m[p.dir === 'in' ? 'in' : 'out'] + p.amount);
  }
  const live = pays.filter((p) => !p.cancelled);
  const firstAt = moves.find((m) => m.at)?.at ?? null; const lastAt = [...moves].reverse().find((m) => m.at)?.at ?? null;
  return {
    ...c, from, to, first_at: localDay(firstAt), last_at: localDay(lastAt),
    akt: { opening, closing, debit: r2(rows.reduce((s, r) => s + r.debit, 0)), credit: r2(rows.reduce((s, r) => s + r.credit, 0)), rows: rows.reverse() },
    trades: tradesP, products, payments: pays,
    paid_in: r2(live.filter((p) => p.dir === 'in').reduce((s, p) => s + p.amount, 0)), paid_out: r2(live.filter((p) => p.dir === 'out').reduce((s, p) => s + p.amount, 0)),
    sections, months, staff: Object.keys(staffKinds).length ? Object.entries(staffKinds).map(([kind, amount]) => ({ kind, label: KIND[kind] ?? kind, amount })) : null,
  };
}
