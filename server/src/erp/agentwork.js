// The storekeeper's work with the agents in one list (desktop, 2026-12-19): the loads sent, the
// cash and expenses the agents wrote, the goods they gave back — newest action first, whatever
// still waits always in it. "Kassa olish" and "Oxirgilar" of the Agent section read it. Nothing of
// the agent's own cashbox, profit or debt is here, and no price of a load.
import { listExpenses } from './agentexp.js';
import { listHandovers, returnDetail } from './evening.js';
import { getDoc } from './stock.js';
import { loadDetail } from './loads.js';
import { freeStock } from './band.js';
import { pricesFor, priceableProducts } from './prices.js';
import { posOrdered } from './pos.js';

// SQLite's "2026-12-19 05:10:00" (UTC) and ISO times → ISO
const iso = (t) => (t ? new Date(/[TZ]/.test(t) ? t : `${t.replace(' ', 'T')}Z`).toISOString() : null);
const who = (a) => (a ? String(a).replace(/^user:/, '') : null);
const last = (list) => list.filter(Boolean).sort().pop() ?? null;

// goods: loads and returns; money: cash and expenses; leader: may undo what was accepted
export function agentWork(db, { days = 7, agentId = null, goods = true, money = true, actor = null, leader = false } = {}) {
  const n = Math.min(90, Math.max(1, Number(days) || 7));
  const since = new Date(Date.now() - n * 864e5).toISOString().slice(0, 19).replace('T', ' ');
  const ag = agentId ? Number(agentId) : null;
  const ids = (table, doneCol) => db.prepare(`SELECT id FROM ${table} WHERE (created_at >= @s OR ${doneCol} >= @s OR status = 'sent') ${ag ? 'AND agent_id = @a' : ''} ORDER BY id DESC LIMIT 500`)
    .all(ag ? { s: since, a: ag } : { s: since }).map((r) => r.id);
  const rows = [];
  const put = (kind, x, more) => {
    const created = iso(x.created_at); const done = x.status === 'sent' ? null : more.done;
    rows.push({ key: `${kind}-${x.id}`, kind, id: x.id, number: x.number, agent_id: x.agent_id, agent: x.agent, status: x.status, created_at: created, done_at: done, at: done ?? created,
      reason: ['rejected', 'cancelled'].includes(x.status) ? x.reject_reason ?? null : null, note: x.note ?? null, ...more, done: undefined });
  };
  if (goods) {
    for (const id of ids('sales_loads', 'accepted_at')) {
      const l = loadDetail(db, id); const docs = l.doc_ids.map((d) => getDoc(db, d)).filter(Boolean);
      put('load', l, { done: iso(last(docs.flatMap((d) => [d.posted_at, d.rejected_at, d.cancelled_at]))), by: who(l.created_by), day: l.day, vehicle: l.vehicle, crates: l.crates ?? 0, total: l.total,
        lines: l.lines.map((x) => ({ product_id: x.product_id, product: x.product, unit: x.unit, qty: x.qty, order_qty: x.order_qty, reserve_qty: x.reserve_qty })), can_cancel: l.status === 'sent' });
    }
    for (const id of ids('sales_evenings', 'decided_at')) {
      const r = returnDetail(db, id);
      put('return', r, { done: iso(r.decided_at) ?? iso(last(r.doc_ids.map((d) => getDoc(db, d)?.posted_at))), by: who(r.decided_by), crates: r.crates ?? 0, total: Math.round(r.lines.reduce((a, l) => a + l.qty, 0) * 1000) / 1000,
        lines: r.lines.map((x) => ({ product_id: x.product_id, product: x.product, unit: x.unit, qty: x.qty, kind: x.kind })), can_cancel: leader && r.status === 'accepted' });
    }
  }
  if (money) {
    const from = since.slice(0, 10);
    const open = (x) => x.status === 'sent' || x.created_at >= since || (x.decided_at ?? '') >= since;
    const cash = [...listHandovers(db, { agentId: ag }), ...listHandovers(db, { agentId: ag, status: 'sent' })];
    for (const h of new Map(cash.map((x) => [x.id, x])).values()) if (open(h)) put('cash', h, { done: iso(h.decided_at), by: who(h.decided_by), mine: !!actor && h.decided_by === actor, amount: h.amount, can_cancel: leader && h.status === 'accepted' });
    for (const e of listExpenses(db, { agentId: ag, from, waiting: true })) put('expense', e, { done: iso(e.decided_at), by: who(e.decided_by), mine: !!actor && e.decided_by === actor, amount: e.amount, type: e.type, can_cancel: leader && e.status === 'accepted' });
  }
  // a paper whose own day has passed, however its row is kept
  const edge = new Date(Date.now() - n * 864e5).toISOString();
  return rows.filter((r) => r.status === 'sent' || r.at >= edge).sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id);
}

// "Zaxira qo'shish": every product on sale with what is free in the warehouse (not kept for
// anybody's order), in the till's order (Savdo oynasi), and whether this agent has a 1-narx for it (without one it cannot be loaded).
export function reserveGoods(db, agentId) {
  const free = freeStock(db);
  const prices = pricesFor(db, { agentId: Number(agentId) });
  return posOrdered(db, priceableProducts(db)).map((p) => ({ id: p.id, name: p.name, unit: p.unit, photo: p.photo ?? null, free: Math.max(0, free(p.id)), no_price: prices.get(p.id) == null }));
}
