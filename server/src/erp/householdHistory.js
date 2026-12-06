// One household in the app's Balanslar (7.8): the milk ledger (milk taken, payments, corrections)
// and — when the same person also buys from us (the counterparty card's "Mijoz" role) — what
// they bought and returned at the till and other entries on that customer balance, in one
// list with one running balance. A sale on credit counts like a payment: it lowers what we
// owe the household. Sign: + = we owe them (as the milk ledger).
import { statement } from '../ledger.js';
import { personBalance, posDoc } from './pos.js';
import { r2 } from './stock.js';

const KIND_LABEL = { sale: 'Sotuv', return: 'Qaytarish', cash: "Kassa to'lovi", balance_set: 'Balans o\'rnatildi', reversal: 'Bekor qilindi' };

export function householdHistory(db, supplierId, { limit = 300 } = {}) {
  const h = db.prepare('SELECT id, name, phone, active, cp_id FROM suppliers WHERE id = ?').get(Number(supplierId));
  if (!h) return null;
  const st = statement(db, h.id, { limit: 100000 });
  const rows = [];
  // the milk ledger: each entry's own change of the balance
  for (const e of [...st.entries].reverse()) {
    const delta = e.kind === 'pickup' || e.kind === 'adjust' ? e.amount : e.voided_at ? 0 : -e.amount;
    rows.push({ ...e, delta });
  }
  let opening = st.opening;
  const persons = h.cp_id ? db.prepare('SELECT id, opening_balance FROM persons WHERE cp_id = ?').all(h.cp_id) : [];
  for (const p of persons) {
    opening -= p.opening_balance || 0;
    const docs = new Map();
    const doc = (id) => { if (!docs.has(id)) docs.set(id, posDoc(db, id)); return docs.get(id); };
    // what changed the customer balance (sales on credit, returns, cash taken, balance sets ...)
    const entries = db.prepare(`SELECT e.id, e.amount, e.kind, e.note, e.at, e.doc_id, d.type, d.number, d.status, d.source
      FROM party_entries e LEFT JOIN docs d ON d.id = e.doc_id WHERE e.party_type = 'person' AND e.party_id = ?`).all(p.id);
    const seen = new Set();
    for (const e of entries) {
      const pd = e.doc_id && e.source === 'pos' ? doc(e.doc_id) : null;
      if (pd) {
        // a till document is one row (its reversal included when it was cancelled)
        if (seen.has(pd.id)) continue;
        seen.add(pd.id);
        const debt = r2(entries.filter((x) => x.doc_id === pd.id && x.kind !== 'reversal').reduce((a, x) => a + x.amount, 0));
        const cancelled = pd.status === 'cancelled';
        rows.push({ kind: pd.type === 'return' ? 'return' : 'sale', id: `d${pd.id}`, at: e.at, number: pd.number, label: pd.label, total: pd.total,
          debt: Math.abs(debt), payments: pd.payments, refunds: pd.refunds, by_name: pd.seller,
          lines: pd.lines.map((l) => ({ product: l.product, unit: l.unit, qty: l.qty, price: l.price, sum: l.sum })),
          voided_at: cancelled ? pd.cancelled_at || e.at : null, void_reason: cancelled ? pd.cancel_reason : null, delta: cancelled ? 0 : -debt });
        continue;
      }
      rows.push({ kind: 'party', id: `p${e.id}`, at: e.at, amount: Math.abs(e.amount), title: e.note || KIND_LABEL[e.type] || KIND_LABEL[e.kind] || e.kind,
        number: e.number ?? null, delta: -e.amount, owes_more: e.amount > 0 });
    }
    // sales paid in full at the till change no balance, but they are part of the history
    for (const r of db.prepare("SELECT id, created_at FROM docs WHERE person_id = ? AND source = 'pos'").all(p.id)) {
      if (seen.has(r.id)) continue;
      const pd = doc(r.id);
      if (!pd) continue;
      const cancelled = pd.status === 'cancelled';
      rows.push({ kind: pd.type === 'return' ? 'return' : 'sale', id: `d${pd.id}`, at: pd.doc_date || r.created_at, number: pd.number, label: pd.label, total: pd.total,
        debt: 0, payments: pd.payments, refunds: pd.refunds, by_name: pd.seller,
        lines: pd.lines.map((l) => ({ product: l.product, unit: l.unit, qty: l.qty, price: l.price, sum: l.sum })),
        voided_at: cancelled ? pd.cancelled_at : null, void_reason: cancelled ? pd.cancel_reason : null, delta: 0 });
    }
  }
  rows.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  let run = opening;
  for (const r of rows) { run += r.delta; r.balance = Math.round(run); }
  // the two parts apart for the card: milk (+ = we owe them) and goods bought (+ = they owe us)
  const bought = r2(persons.reduce((acc, p) => acc + personBalance(db, p.id), 0));
  return { id: h.id, name: h.name, phone: h.phone, active: h.active, balance: Math.round(run), milk_balance: st.balance, buyer_balance: bought,
    buys: persons.length > 0, entries: rows.reverse().slice(0, limit) };
}
