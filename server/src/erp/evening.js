// The evening (stage 11.5). Nothing is counted by hand and there is no "shortage":
// - the agent sends everything in the vehicle back (Omborga qaytarish): clean goods
//   to their own warehouse, expired returns to the Vozvrat ombori (status "Muddati
//   o'tgan" until a reprocessor takes them); the storekeeper accepts or rejects the
//   whole return. Until then it is "qabul kutilmoqda" and stays in the vehicle;
// - the agent hands cash over (all or part); the cashier accepts (main cashbox) or
//   rejects (it stays in the agent's cashbox); accepted cash lowers the agent's debt;
// - the agent writes goods off their own vehicle with a reason (Hisobdan chiqarish);
//   at the agent's fault nothing changes (they bought the goods and still owe the 1-narx);
//   otherwise the company takes them back at the 1-narx and the loss is its own.
//
// The agent's balance (party_type 'agent') is apart from the cashbox and wages and
// is not shown with today's work. It is what the agent owes for goods at the 1-narx, less
// what they gave back and paid (agentacc.js).
import { randomUUID } from 'node:crypto';
import { agentCrates, crateCount, crateSummary } from './crates.js';
import { needCash } from './cashlimit.js';
import { StockError, cancelDocTx, createDoc, getDoc, placeOf, nextNumber, pnl, postDoc, reasonLine, lossPnl, r3, rejectDoc, takeOut } from './stock.js';
import { stageByCode } from './stages.js';
import { agentIds, ensureAgentCashbox } from './sales.js';
import { openVisits, vehicleFree } from './band.js';
import { madeAt } from './agentops.js';
import { agentParty, bookAgentDoc, price1Log } from './agentacc.js';
import { agentCard, agentOverall } from './counterparties.js';
import { counterpartyProfile } from './cpprofile.js';
import { heldCash, listExpenses, listProfitTakes, pendingExpense, profitState } from './agentexp.js';

const fail = (msg) => { throw new StockError(msg); };
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
const localDay = (ms = Date.now()) => new Date(ms + 5 * 3600e3).toISOString().slice(0, 10);
const nowIso = () => new Date().toISOString();
const json = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const userName = (db, id) => db.prepare('SELECT COALESCE(name, login) n FROM users WHERE id = ?').get(id)?.n ?? `#${id}`;

const cashBalance = (db, id) => r2(db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ?').get(id).a);
const stockRows = (db, wh) => (wh ? db.prepare(`SELECT m.product_id, p.name AS product, p.unit, ROUND(SUM(m.qty), 3) AS qty FROM stock_moves m JOIN products p ON p.id = m.product_id
  WHERE m.warehouse_id = ? GROUP BY m.product_id HAVING ABS(SUM(m.qty)) > 0.0005 ORDER BY p.name`).all(wh) : []);
// The Vozvrat ombori (the "returns" store of the stage map).
export function returnsWarehouse(db) {
  const st = stageByCode(db, 'returns');
  return st?.id ?? null;
}
const vehicleOf = (db, agentId) => db.prepare('SELECT * FROM vehicles WHERE agent_id = ? AND active = 1').get(agentId);

// ---------------------------------------------------------------- returns to the warehouse
const docsStatus = (db, ids, stored) => {
  // a return of crates alone has no documents: its own status stands
  if (stored === 'cancelled' || !ids.length) return stored;
  const st = ids.map((id) => getDoc(db, id)?.status);
  if (st.length && st.every((s) => s === 'posted')) return 'accepted';
  if (st.some((s) => s === 'rejected')) return 'rejected';
  if (st.some((s) => s === 'cancelled')) return 'cancelled';
  return 'sent';
};
function returnRow(db, e) {
  const ids = json(e.doc_ids, []);
  return { ...e, doc_ids: ids, lines: json(e.lines, []), status: docsStatus(db, ids, e.status), agent: userName(db, e.agent_id),
    reject_reason: ids.map((id) => getDoc(db, id)?.reject_reason).find(Boolean) ?? e.reject_reason ?? null };
}
export const returnDetail = (db, id) => { const e = db.prepare('SELECT * FROM sales_evenings WHERE id = ?').get(id); return e ? returnRow(db, e) : null; };
export const listReturns = (db, { day, agentId, status } = {}) => {
  const where = []; const args = [];
  if (day) { where.push('day = ?'); args.push(day); }
  if (agentId) { where.push('agent_id = ?'); args.push(Number(agentId)); }
  const rows = db.prepare(`SELECT * FROM sales_evenings ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT 300`).all(...args).map((e) => returnRow(db, e));
  return status ? rows.filter((r) => r.status === status) : rows;
};

// The agent sends goods back: everything free in the vehicle, or only the given lines
// [{productId, qty, place: 'clean'|'expired'}]. Not while a visit of today (or earlier) is
// neither finished nor cancelled; goods kept for a later day's loaded order stay.
export function sendReturn(db, input, { actor, userId }) {
  const b = input ?? {};
  const uuid = String(b.uuid || randomUUID()).slice(0, 80);
  const same = db.prepare('SELECT * FROM sales_evenings WHERE uuid = ?').get(uuid);
  if (same) return returnRow(db, same);
  const agentId = userId;
  const v = vehicleOf(db, agentId);
  if (!v) fail('Sizga mashina biriktirilmagan');
  if (listReturns(db, { agentId }).some((r) => r.status === 'sent')) fail('Oldingi qaytarish hali qabul qilinmagan');
  // the crates in the vehicle: required (0 allowed); lost ones are given back here too
  const crates = crateCount(b.crates);
  const held = agentCrates(db, agentId);
  if (crates > held) fail(`Sizda ${held} ta savat bor`);
  const day = localDay(madeAt(b.at));
  const open = openVisits(db, { agentId, day });
  if (open.length) fail(`Avval tashriflarni yakunlang yoki bekor qiling: ${open.slice(0, 5).map((o) => o.shop).join(', ')}${open.length > 5 ? ` va yana ${open.length - 5} ta` : ''}`);
  const part = Array.isArray(b.lines) ? new Map() : null;
  for (const l of part ? b.lines : []) {
    const q = r3(Number(l?.qty)); const k = `${l?.place === 'expired' ? 'expired' : 'clean'}:${Number(l?.productId)}`;
    if (!Number.isFinite(q) || q < 0) fail("Miqdor noto'g'ri");
    if (q > 0) part.set(k, r3((part.get(k) ?? 0) + q));
  }
  if (part && !part.size && !crates) fail('Qaytariladigan mahsulot va miqdorni kiriting');
  const free = vehicleFree(db, v, agentId);
  const ret = returnsWarehouse(db);
  const groups = new Map();
  const lines = [];
  for (const [kind, wh] of [['clean', v.warehouse_id], ['expired', v.expired_warehouse_id]]) {
    for (const r of stockRows(db, wh)) {
      if (r.qty < 0) fail(`"${r.product}": mashinada manfiy qoldiq — omborchiga ayting`);
      const max = kind === 'clean' ? free(r.product_id).free : r.qty;
      const k0 = `${kind}:${r.product_id}`;
      const qty = part ? part.get(k0) ?? 0 : max;
      if (qty > max + 0.0005) fail(`"${r.product}": qaytarish mumkin ${max}`);
      part?.delete(k0);
      if (qty <= 0) continue;
      const to = kind === 'clean' ? placeOf(db, r.product_id) : ret;
      if (!to) fail(`"${r.product}": qaytadigan ombor topilmadi (${kind === 'clean' ? 'Tayyor mahsulot ombori' : 'Vozvrat ombori'})`);
      const k = `${wh}>${to}`;
      if (!groups.has(k)) groups.set(k, { from: wh, to, lines: [] });
      groups.get(k).lines.push({ productId: r.product_id, qty });
      lines.push({ kind, product_id: r.product_id, product: r.product, unit: r.unit, qty, to: db.prepare('SELECT name FROM warehouses WHERE id = ?').get(to)?.name });
    }
  }
  if (part?.size) fail("Tanlangan mahsulot mashinada yo'q");
  if (!lines.length && !crates) fail("Mashina bo'sh — qaytariladigan narsa yo'q");
  return db.transaction(() => {
    const ids = [];
    let i = 0;
    for (const g of groups.values()) {
      const d = createDoc(db, { type: 'transfer', uuid: `${uuid}-t${i++}`, from: { warehouseId: g.from }, to: { warehouseId: g.to }, lines: g.lines,
        note: `Kechki qaytarish: ${userName(db, agentId)} (${v.name}) · savat ${crates} ta` }, { actor, userId });
      db.prepare("UPDATE docs SET source = 'evening' WHERE id = ?").run(d.id);
      ids.push(d.id);
    }
    const number = (db.prepare('SELECT MAX(number) n FROM sales_evenings').get().n ?? 0) + 1;
    const id = Number(db.prepare(`INSERT INTO sales_evenings (uuid, number, day, agent_id, vehicle_id, doc_ids, lines, crates, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?)`)
      .run(uuid, number, day, agentId, v.id, JSON.stringify(ids), JSON.stringify(lines), crates, actor).lastInsertRowid);
    return returnRow(db, db.prepare('SELECT * FROM sales_evenings WHERE id = ?').get(id));
  })();
}
export function decideReturn(db, id, accept, reason, { actor }) {
  const e = db.prepare('SELECT * FROM sales_evenings WHERE id = ?').get(id);
  if (!e) fail('Qaytarish topilmadi');
  const r = returnRow(db, e);
  if (r.status !== 'sent') fail('Bu qaytarish yopilgan');
  db.transaction(() => {
    for (const did of r.doc_ids) {
      if (getDoc(db, did).status !== 'sent') continue;
      if (accept) {
        postDoc(db, did, actor);
        bookAgentDoc(db, did, e.agent_id, 'return', { kind: 'load_return', note: `Omborga qaytarish №${e.number}` });
      } else rejectDoc(db, did, actor, reason || 'Omborchi rad etdi');
    }
    db.prepare("UPDATE sales_evenings SET status = ?, decided_by = ?, decided_at = datetime('now'), reject_reason = ? WHERE id = ?")
      .run(accept ? 'accepted' : 'rejected', actor, accept ? null : (reason || 'Omborchi rad etdi'), id);
  })();
  return returnRow(db, db.prepare('SELECT * FROM sales_evenings WHERE id = ?').get(id));
}

// An accepted return undone by the leader: the goods and crates are in the agent's vehicle again
// and are owed again. Only while they still lie in the warehouse and the vehicle is the agent's.
export function cancelReturn(db, id, reason, { actor }) {
  const r = returnDetail(db, id);
  if (!r) fail('Qaytarish topilmadi');
  if (r.status !== 'accepted') fail('Faqat qabul qilingan qaytarish bekor qilinadi');
  const why = String(reason ?? '').trim().slice(0, 300);
  if (!why) fail('Bekor qilish sababini yozing');
  if (vehicleOf(db, r.agent_id)?.id !== r.vehicle_id) fail("Bekor qilib bo'lmaydi: agentning mashinasi o'zgargan");
  if ((r.crates ?? 0) > 0 && crateSummary(db).warehouse < r.crates) fail("Bekor qilib bo'lmaydi: omborda shuncha savat yo'q");
  // the very goods of this return must still be there, also in a warehouse that may go below zero
  for (const did of r.doc_ids) for (const m of db.prepare('SELECT product_id, lot_id, warehouse_id, SUM(qty) q FROM stock_moves WHERE doc_id = ? AND warehouse_id IS NOT NULL GROUP BY 1, 2, 3 HAVING SUM(qty) > 0.0005').all(did)) {
    const left = db.prepare('SELECT COALESCE(SUM(qty), 0) q FROM stock_moves WHERE warehouse_id = ? AND product_id = ? AND lot_id IS ?').get(m.warehouse_id, m.product_id, m.lot_id).q;
    if (left < m.q - 0.0005) fail(`Bekor qilib bo'lmaydi: ${db.prepare('SELECT name FROM products WHERE id = ?').get(m.product_id)?.name} ombordan allaqachon chiqib ketgan`);
  }
  db.transaction(() => {
    for (const did of r.doc_ids) cancelDocTx(db, getDoc(db, did), actor, why);
    db.prepare("UPDATE sales_evenings SET status = 'cancelled', reject_reason = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ?").run(why, actor, id);
  })();
  return returnDetail(db, id);
}

// ---------------------------------------------------------------- cash hand-over
const handRow = (db, h) => ({ ...h, agent: userName(db, h.agent_id) });
// Of a day, and whatever was sent earlier and still waits: it must not vanish at midnight.
const withWaiting = (list, db, { day, agentId }) => {
  const now = list(db, { day, agentId });
  return [...now, ...list(db, { agentId, status: 'sent' }).filter((x) => x.day < day && !now.some((y) => y.id === x.id))];
};
export const listHandovers = (db, { day, agentId, status } = {}) => {
  const where = []; const args = [];
  if (day) { where.push('day = ?'); args.push(day); }
  if (agentId) { where.push('agent_id = ?'); args.push(Number(agentId)); }
  if (status) { where.push('status = ?'); args.push(status); }
  return db.prepare(`SELECT * FROM sales_handovers ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT 300`).all(...args).map((h) => handRow(db, h));
};
export const pendingCash = (db, agentId) => r2(db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM sales_handovers WHERE agent_id = ? AND status = 'sent'").get(agentId).a);
// The agent sends cash to the cashier (all or part of the cashbox).
export function sendCash(db, input, { actor, userId }) {
  const b = input ?? {};
  const uuid = String(b.uuid || randomUUID()).slice(0, 80);
  const same = db.prepare('SELECT * FROM sales_handovers WHERE uuid = ?').get(uuid);
  if (same) return handRow(db, same);
  const amount = r2(Number(b.amount) || 0);
  if (!(amount > 0)) fail('Summani kiriting');
  const box = ensureAgentCashbox(db, userId);
  const free = r2(cashBalance(db, box) - heldCash(db, userId));
  if (amount > free + 0.005) fail(`Kassangizda topshirish mumkin: ${free} so'm`);
  const number = (db.prepare('SELECT MAX(number) n FROM sales_handovers').get().n ?? 0) + 1;
  const id = Number(db.prepare("INSERT INTO sales_handovers (uuid, number, day, agent_id, amount, status, note, created_by) VALUES (?, ?, ?, ?, ?, 'sent', ?, ?)")
    .run(uuid, number, localDay(madeAt(b.at)), userId, amount, String(b.note ?? '').trim().slice(0, 300) || null, actor).lastInsertRowid);
  return handRow(db, db.prepare('SELECT * FROM sales_handovers WHERE id = ?').get(id));
}
// The cashier accepts (money moves to the main cashbox) or rejects (it stays).
export function decideCash(db, id, accept, reason, { actor, userId }) {
  const h = db.prepare('SELECT * FROM sales_handovers WHERE id = ?').get(id);
  if (!h) fail('Topshirish topilmadi');
  if (h.status !== 'sent') fail('Bu topshirish yopilgan');
  if (userId && userId === h.agent_id) fail("O'zingiz topshirgan pulni o'zingiz qabul qila olmaysiz");
  if (!accept) {
    db.prepare("UPDATE sales_handovers SET status = 'rejected', decided_by = ?, decided_at = datetime('now'), reject_reason = ? WHERE id = ?").run(actor, reason || 'Kassir rad etdi', id);
    return handRow(db, db.prepare('SELECT * FROM sales_handovers WHERE id = ?').get(id));
  }
  const box = ensureAgentCashbox(db, h.agent_id);
  if (cashBalance(db, box) < h.amount - 0.005) fail("Agent kassasida yetarli pul yo'q");
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1 AND active = 1 ORDER BY id LIMIT 1').get()?.id;
  if (!main) fail('Asosiy kassa topilmadi');
  const naqd = db.prepare("SELECT id FROM payment_methods WHERE name = 'Naqd'").get()?.id ?? null;
  db.transaction(() => {
    const at = nowIso();
    const docId = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, source, note, meta, created_by, created_by_id, posted_by, posted_at)
      VALUES (?, 'cash_move', ?, 'posted', ?, 'agent_cash', ?, ?, ?, ?, ?, ?)`).run(`${h.uuid}-c`, nextNumber(db, 'cash_move'), at, `Agent naqdi: ${userName(db, h.agent_id)}${h.note ? ` · ${h.note}` : ''}`,
      JSON.stringify({ amount: h.amount, fromId: box, toId: main }), actor, userId, actor, at).lastInsertRowid);
    const ins = db.prepare('INSERT INTO cash_entries (cashbox_id, amount, method_id, doc_id, kind, note, at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    ins.run(box, -h.amount, naqd, docId, 'move', 'Kassaga topshirildi', at);
    ins.run(main, h.amount, naqd, docId, 'move', `Agent: ${userName(db, h.agent_id)}`, at);
    agentParty(db, h.agent_id, -h.amount, 'cash', docId, 'Naqd topshirildi', at);
    db.prepare("UPDATE sales_handovers SET status = 'accepted', doc_id = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ?").run(docId, actor, id);
  })();
  return handRow(db, db.prepare('SELECT * FROM sales_handovers WHERE id = ?').get(id));
}

// Accepted cash undone by the leader: it goes from the main cashbox back into the agent's, who
// owes it again.
export function cancelCash(db, id, reason, { actor }) {
  const h = db.prepare('SELECT * FROM sales_handovers WHERE id = ?').get(id);
  if (!h) fail('Topshirish topilmadi');
  if (h.status !== 'accepted') fail('Faqat qabul qilingan pul bekor qilinadi');
  const why = String(reason ?? '').trim().slice(0, 300);
  if (!why) fail('Bekor qilish sababini yozing');
  const inn = db.prepare("SELECT cashbox_id, method_id FROM cash_entries WHERE doc_id = ? AND amount > 0 AND kind = 'move'").get(h.doc_id);
  if (!inn) fail('Kassa yozuvi topilmadi');
  needCash(db, inn.cashbox_id, inn.method_id, h.amount, " — bekor qilib bo'lmaydi");
  db.transaction(() => {
    cancelDocTx(db, getDoc(db, h.doc_id), actor, why);
    db.prepare("UPDATE sales_handovers SET status = 'cancelled', reject_reason = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ?").run(why, actor, id);
  })();
  return handRow(db, db.prepare('SELECT * FROM sales_handovers WHERE id = ?').get(id));
}

// ---------------------------------------------------------------- the agent's writeoff
// From the agent's own vehicle: lines [{productId, qty, place: 'clean'|'expired'}] and
// a warehouse reason. A reason charged to the worker: the agent's own loss (the goods are
// already on their account at the 1-narx); otherwise they come off the account and are the
// company's expense at cost (the reason's category).
export function agentWriteoff(db, input, { actor, userId }) {
  const b = input ?? {};
  const uuid = String(b.uuid || randomUUID()).slice(0, 80);
  const same = db.prepare("SELECT id FROM docs WHERE uuid = ? AND type = 'writeoff'").get(`${uuid}-w`);
  if (same) return getDoc(db, same.id);
  const v = vehicleOf(db, userId);
  if (!v) fail('Sizga mashina biriktirilmagan');
  const reason = db.prepare("SELECT * FROM stock_reasons WHERE id = ? AND active = 1 AND section = 'warehouse'").get(Number(b.reasonId));
  if (!reason) fail('Sababni tanlang');
  const lines = (Array.isArray(b.lines) ? b.lines : []).map((l) => ({ productId: Number(l.productId), qty: r3(Number(l.qty)), wh: l.place === 'expired' ? v.expired_warehouse_id : v.warehouse_id }))
    .filter((l) => l.qty > 0);
  if (!lines.length) fail('Mahsulot va miqdor kiriting');
  if (lines.some((l) => !l.wh)) fail("Mashinada muddati o'tgan mahsulot yo'q");
  return db.transaction(() => {
    const at = new Date(madeAt(b.at)).toISOString();
    const docId = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, reason_id, charge_user, source, note, created_by, created_by_id)
      VALUES (?, 'writeoff', ?, 'draft', ?, ?, ?, ?, 'agent', ?, ?, ?)`).run(`${uuid}-w`, nextNumber(db, 'writeoff'), at, v.warehouse_id, reason.id,
      reason.charge === 'staff' ? userId : null, b.note ? String(b.note).slice(0, 300) : `Agent hisobdan chiqardi: ${reason.name}`, actor, userId).lastInsertRowid);
    const ctx = { doc: getDoc(db, docId), at, touched: new Set() };
    let total = 0;
    lines.forEach((l, i) => {
      const lineId = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, meta, sort) VALUES (?, ?, ?, ?, ?)')
        .run(docId, l.productId, l.qty, JSON.stringify({ place: l.wh === v.expired_warehouse_id ? 'expired' : 'clean' }), i).lastInsertRowid);
      total += takeOut(db, ctx, { productId: l.productId, h: { warehouseId: l.wh }, qty: l.qty, lineId, kind: 'writeoff' }).reduce((a, t) => a + t.cost, 0);
    });
    total = r2(total);
    db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ? WHERE id = ?").run(actor, at, docId);
    if (reason.charge !== 'staff') {
      bookAgentDoc(db, docId, userId, 'return', { kind: 'writeoff', note: `Agent hisobdan chiqardi: ${reason.name}` });
      lossPnl(db, ctx, reason, 'warehouse', total, `Agent: ${reason.name}`);
    }
    return getDoc(db, docId);
  })();
}

// ---------------------------------------------------------------- the evening sheet
export function eveningSheet(db, { agentId, day }) {
  const d = isDay(day) ? day : localDay();
  const agent = db.prepare('SELECT id, COALESCE(name, login) AS name FROM users WHERE id = ?').get(agentId);
  if (!agent) fail('Agent topilmadi');
  const v = vehicleOf(db, agentId);
  const box = ensureAgentCashbox(db, agentId);
  const visits = db.prepare("SELECT status, COUNT(*) n, SUM(sale_sum) sale, SUM(returns_sum) ret, SUM(paid_cash) cash, SUM(paid_card) card, SUM(paid_bank) bank FROM sales_visits WHERE agent_id = ? AND day = ? GROUP BY status").all(agentId, d);
  const done = visits.find((x) => x.status === 'done') ?? {};
  const loaded = db.prepare(`SELECT COALESCE(SUM(x.qty), 0) q FROM sales_load_lines x JOIN sales_loads l ON l.id = x.load_id WHERE l.agent_id = ? AND l.day = ? AND l.status = 'accepted'`).get(agentId, d).q;
  // ordinary (out of the route) actions of the day count too
  for (const x of db.prepare("SELECT type, meta FROM docs WHERE source = 'direct' AND status = 'posted' AND json_extract(meta, '$.agentId') = ? AND json_extract(meta, '$.day') = ?").all(agentId, d)) {
    const m = json(x.meta, {});
    if (x.type === 'sale') done.sale = (done.sale ?? 0) + m.sum;
    else if (x.type === 'return') done.ret = (done.ret ?? 0) + m.sum;
    else for (const k of ['cash', 'card', 'bank']) done[k] = (done[k] ?? 0) + (m[k] ?? 0);
  }
  const free = v ? vehicleFree(db, v, agentId) : null;
  const handovers = withWaiting(listHandovers, db, { day: d, agentId });
  const expenses = listExpenses(db, { agentId, from: d, to: d, waiting: true });
  const takes = listProfitTakes(db, { agentId, from: d, to: d });
  const ret = returnsWarehouse(db);
  return {
    day: d, agent, vehicle: v ? { id: v.id, name: v.name, plate: v.plate } : null,
    clean: stockRows(db, v?.warehouse_id).map((r) => ({ ...r, band: free(r.product_id).band, free: free(r.product_id).free, status: 'new', to: db.prepare('SELECT name FROM warehouses WHERE id = ?').get(placeOf(db, r.product_id))?.name ?? null })),
    expired: stockRows(db, v?.expired_warehouse_id).map((r) => ({ ...r, status: 'expired', to: db.prepare('SELECT name FROM warehouses WHERE id = ?').get(ret)?.name ?? null })),
    day_figures: { loaded: r3(loaded), visits: done.n ?? 0, skipped: visits.find((x) => x.status === 'skipped')?.n ?? 0, sale: r2(done.sale ?? 0), returns: r2(done.ret ?? 0),
      cash: r2(done.cash ?? 0), card: r2(done.card ?? 0), bank: r2(done.bank ?? 0),
      handed: r2(handovers.filter((h) => h.status === 'accepted').reduce((a, h) => a + h.amount, 0)),
      expense: r2(expenses.filter((e) => e.status === 'accepted').reduce((a, e) => a + e.amount, 0)),
      profit_taken: r2(takes.filter((t) => t.status === 'done').reduce((a, t) => a + t.amount, 0)) },
    profit: profitState(db, agentId), takes,
    open_visits: openVisits(db, { agentId, day: d }).map((o) => ({ order_id: o.id, customer_id: o.customer_id, shop: o.shop, day: o.delivery_date })),
    cash: cashBalance(db, box), cash_pending: pendingCash(db, agentId), expense_pending: pendingExpense(db, agentId), expenses,
    returns: withWaiting(listReturns, db, { day: d, agentId }), handovers,
    // crates in the vehicle (only a count, never money)
    crates: agentCrates(db, agentId),
  };
}
export function eveningDay(db, day) {
  const d = isDay(day) ? day : localDay();
  const ids = new Set([
    ...db.prepare('SELECT DISTINCT agent_id id FROM sales_loads WHERE day = ?').all(d).map((r) => r.id),
    ...db.prepare('SELECT DISTINCT agent_id id FROM sales_visits WHERE day = ?').all(d).map((r) => r.id),
    ...agentIds(db), // also one with no vehicle yet: the list says so instead of hiding them
    ...db.prepare('SELECT agent_id id FROM vehicles WHERE agent_id IS NOT NULL AND active = 1').all().map((r) => r.id),
  ]);
  return [...ids].map((id) => {
    const s = eveningSheet(db, { agentId: id, day: d });
    return { id, name: s.agent.name, vehicle: s.vehicle?.name ?? null, ...s.day_figures, cash_now: s.cash, cash_pending: s.cash_pending, expense_pending: s.expense_pending,
      left_clean: r3(s.clean.reduce((a, r) => a + r.qty, 0)), left_expired: r3(s.expired.reduce((a, r) => a + r.qty, 0)),
      return_status: s.returns[0]?.status ?? null, crates: s.crates, open_visits: s.open_visits.length,
      return_waiting: s.returns.filter((x) => x.status === 'sent').map((x) => ({ id: x.id, number: x.number, day: x.day, qty: r3(x.lines.reduce((a, l) => a + l.qty, 0)), crates: x.crates ?? 0 })) };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

// The agent's account with the company as ONE counterparty (read-only): loads and returns at the
// 1-narx, what they bought and gave back at the till as a customer, payments, expenses, set
// balances — every role of their card, as on "Kontragentlar" (+ = they owe the company).
export function agentStatement(db, agentId, { from, to } = {}) {
  const c = agentCard(db, agentId);
  // changes of the 1-narx are no movement of the account: apart from its lines, for the panel
  const prices = price1Log(db, agentId).filter((g) => { const d = localDay(Date.parse(g.at)); return (!from || d >= from) && (!to || d <= to); })
    .map((g) => ({ id: g.id, at: g.at, by: g.by ?? null, product: g.product, old: g.old_price, price: g.new_price }));
  if (!c) return { before: 0, rows: [], after: 0, balance: agentOverall(db, agentId), prices }; // a test user: no card
  const { akt } = counterpartyProfile(db, c.key, { from: from || null, to: to || null });
  const rows = [...akt.rows].reverse().map((r, i) => ({ id: i + 1, at: r.at, amount: r.amount, kind: r.kind, kind_label: r.what, doc: r.doc, doc_id: r.doc_id, note: r.note, by: r.by_name ?? null, balance: r.balance,
    role: r.role, role_label: r.role_label, lines: (r.lines ?? []).map((l) => ({ product: l.name, unit: l.unit, qty: l.qty, price: l.price })) }));
  return { before: akt.opening, rows, after: akt.closing, balance: c.balance, prices };
}
