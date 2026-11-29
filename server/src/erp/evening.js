// The evening (stage 11.5): the vehicle comes back empty. The storekeeper counts
// what came back — clean goods go to their own warehouse, expired returns go to
// the returns stage (then reprocessing) — against what the system expects
// (loaded − sold + returned). A shortage is charged to the agent's own balance
// or written off at the company's expense. Then the agent hands over the cash:
// all or part of it; a declared cash shortage goes to the agent's balance.
//
// The agent's balance (party_type 'agent') is apart from the agent's cashbox and
// from wages: positive = the agent owes the company. Akt-sverka lists it.
import { randomUUID } from 'node:crypto';
import { StockError, createDoc, getDoc, homeWarehouse, nextNumber, pnl, postDoc, r3, takeOut } from './stock.js';
import { stageByCode } from './stages.js';
import { ensureAgentCashbox } from './sales.js';

const fail = (msg) => { throw new StockError(msg); };
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
const localDay = (ms = Date.now()) => new Date(ms + 5 * 3600e3).toISOString().slice(0, 10);
const nowIso = () => new Date().toISOString();
const json = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const pname = (db, id) => db.prepare('SELECT name, unit FROM products WHERE id = ?').get(id) ?? { name: `#${id}`, unit: '' };

export const agentBalance = (db, agentId) => r2(db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM party_entries WHERE party_type = 'agent' AND party_id = ?").get(agentId).a);
const cashBalance = (db, id) => r2(db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ?').get(id).a);
const stockRows = (db, wh) => (wh ? db.prepare(`SELECT m.product_id, p.name AS product, p.unit, ROUND(SUM(m.qty), 3) AS qty FROM stock_moves m JOIN products p ON p.id = m.product_id
  WHERE m.warehouse_id = ? GROUP BY m.product_id HAVING ABS(SUM(m.qty)) > 0.0005 ORDER BY p.name`).all(wh) : []);
// Where expired returns go: the returns stage (Vozvrat), else the warehouse of "returned" goods.
function returnsWarehouse(db) {
  const st = stageByCode(db, 'returns');
  if (st) return st.id;
  const t = db.prepare("SELECT warehouse_id FROM warehouse_types WHERE product_kinds LIKE '%\"returned\"%' AND warehouse_id IS NOT NULL").get();
  return t?.warehouse_id ?? null;
}
const dayRange = (day) => [`${day}T00:00:00+05:00`, `${day}T23:59:59.999+05:00`].map((x) => new Date(x).toISOString());

// The evening sheet of one agent: what should come back, the day in figures,
// the cash to hand over and the agent's own balance.
export function eveningSheet(db, { agentId, day }) {
  const d = isDay(day) ? day : localDay();
  const agent = db.prepare('SELECT id, COALESCE(name, login) AS name FROM users WHERE id = ?').get(agentId);
  if (!agent) fail('Agent topilmadi');
  const v = db.prepare('SELECT * FROM vehicles WHERE agent_id = ? AND active = 1').get(agentId);
  const box = ensureAgentCashbox(db, agentId);
  const [from, to] = dayRange(d);
  const sum = (sql, ...a) => r2(db.prepare(sql).get(...a)?.s ?? 0);
  const visits = db.prepare("SELECT status, COUNT(*) n, SUM(sale_sum) sale, SUM(returns_sum) ret, SUM(paid_cash) cash, SUM(paid_card) card, SUM(paid_bank) bank FROM sales_visits WHERE agent_id = ? AND day = ? GROUP BY status").all(agentId, d);
  const done = visits.find((x) => x.status === 'done') ?? {};
  const loaded = db.prepare(`SELECT COALESCE(SUM(x.qty), 0) q FROM sales_load_lines x JOIN sales_loads l ON l.id = x.load_id WHERE l.agent_id = ? AND l.day = ? AND l.status = 'accepted'`).get(agentId, d).q;
  const evenings = db.prepare('SELECT * FROM sales_evenings WHERE agent_id = ? AND day = ? ORDER BY id').all(agentId, d).map((e) => ({ ...e, lines: json(e.lines, []), doc_ids: json(e.doc_ids, []) }));
  const handovers = db.prepare('SELECT * FROM sales_handovers WHERE agent_id = ? AND day = ? ORDER BY id').all(agentId, d);
  const clean = stockRows(db, v?.warehouse_id);
  const expired = stockRows(db, v?.expired_warehouse_id);
  return {
    day: d, agent, vehicle: v ? { id: v.id, name: v.name, plate: v.plate } : null,
    clean: clean.map((r) => ({ ...r, warehouse: db.prepare('SELECT name FROM warehouses WHERE id = ?').get(homeWarehouse(db, r.product_id))?.name ?? null })),
    expired, returns_to: db.prepare('SELECT name FROM warehouses WHERE id = ?').get(returnsWarehouse(db))?.name ?? null,
    day_figures: { loaded: r3(loaded), visits: (done.n ?? 0), skipped: visits.find((x) => x.status === 'skipped')?.n ?? 0, sale: r2(done.sale ?? 0), returns: r2(done.ret ?? 0),
      cash: r2(done.cash ?? 0), card: r2(done.card ?? 0), bank: r2(done.bank ?? 0),
      handed: sum('SELECT SUM(amount) s FROM sales_handovers WHERE agent_id = ? AND day = ?', agentId, d) },
    cashbox_id: box, cash: cashBalance(db, box), balance: agentBalance(db, agentId),
    cash_today: sum("SELECT SUM(amount) s FROM cash_entries WHERE cashbox_id = ? AND kind = 'shop_payment' AND at BETWEEN ? AND ?", box, from, to),
    evenings, handovers, empty: !clean.length && !expired.length,
  };
}

// Every agent of a day for the "Kunlik yopilish" page.
export function eveningDay(db, day) {
  const d = isDay(day) ? day : localDay();
  const ids = new Set([
    ...db.prepare('SELECT DISTINCT agent_id id FROM sales_loads WHERE day = ?').all(d).map((r) => r.id),
    ...db.prepare('SELECT DISTINCT agent_id id FROM sales_visits WHERE day = ?').all(d).map((r) => r.id),
    ...db.prepare('SELECT agent_id id FROM vehicles WHERE agent_id IS NOT NULL AND active = 1').all().map((r) => r.id),
  ]);
  return [...ids].map((id) => {
    const s = eveningSheet(db, { agentId: id, day: d });
    return { id, name: s.agent.name, vehicle: s.vehicle?.name ?? null, ...s.day_figures, cash_now: s.cash, balance: s.balance,
      left_clean: r3(s.clean.reduce((a, r) => a + r.qty, 0)), left_expired: r3(s.expired.reduce((a, r) => a + r.qty, 0)), returned: s.evenings.length > 0 };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

function newDoc(db, { uuid, type, fromWh = null, note, actor, userId }) {
  const at = nowIso();
  const id = Number(db.prepare(`INSERT INTO docs (uuid, type, number, status, doc_date, from_wh, source, note, created_by, created_by_id)
    VALUES (?, ?, ?, 'draft', ?, ?, 'evening', ?, ?, ?)`).run(uuid, type, nextNumber(db, type), at, fromWh, note, actor, userId).lastInsertRowid);
  return { doc: getDoc(db, id), ctx: { doc: getDoc(db, id), at, touched: new Set() } };
}

// Counted lines: { clean: [{productId, qty, charge}], expired: [...] } — qty is what
// came back; anything less than expected is a shortage charged to 'agent' or 'company'.
export function closeEvening(db, input, { actor, userId }) {
  const b = input ?? {};
  const uuid = String(b.uuid || randomUUID()).slice(0, 80);
  const same = db.prepare('SELECT id FROM sales_evenings WHERE uuid = ?').get(uuid);
  if (same) return same.id;
  const agentId = Number(b.agentId);
  const v = db.prepare('SELECT * FROM vehicles WHERE agent_id = ? AND active = 1').get(agentId);
  if (!v) fail('Agentga mashina biriktirilmagan');
  const day = localDay();
  const retWh = returnsWarehouse(db);
  const plan = [];
  for (const [kind, wh] of [['clean', v.warehouse_id], ['expired', v.expired_warehouse_id]]) {
    if (!wh) continue;
    const given = new Map((Array.isArray(b[kind]) ? b[kind] : []).map((l) => [Number(l.productId), l]));
    for (const r of stockRows(db, wh)) {
      const g = given.get(r.product_id);
      const counted = g ? r3(Number(g.qty)) : r.qty; // not listed = came back in full
      if (!Number.isFinite(counted) || counted < 0) fail(`"${r.product}": miqdor noto'g'ri`);
      if (counted > r.qty + 0.0005) fail(`"${r.product}": kutilganidan (${r.qty}) ko'p — avval tekshiring`);
      const short = r3(r.qty - counted);
      const charge = g?.charge === 'company' ? 'company' : 'agent';
      plan.push({ kind, wh, productId: r.product_id, product: r.product, unit: r.unit, expected: r.qty, counted, short, charge, to: kind === 'clean' ? homeWarehouse(db, r.product_id) : retWh });
    }
  }
  if (!plan.length) fail("Mashina bo'sh — qaytariladigan narsa yo'q");
  for (const p of plan) if (p.counted > 0 && !p.to) fail(`"${p.product}": qaytadigan ombor topilmadi (${p.kind === 'clean' ? 'Ombor turlari' : 'Vozvrat bosqichi'})`);
  const agentName = db.prepare('SELECT COALESCE(name, login) n FROM users WHERE id = ?').get(agentId).n;
  return db.transaction(() => {
    const docIds = [];
    // what came back: one transfer per (from, to), posted at once — the storekeeper counted it
    const groups = new Map();
    for (const p of plan.filter((x) => x.counted > 0)) {
      const k = `${p.wh}>${p.to}`;
      if (!groups.has(k)) groups.set(k, { from: p.wh, to: p.to, lines: [] });
      groups.get(k).lines.push({ productId: p.productId, qty: p.counted });
    }
    let i = 0;
    for (const g of groups.values()) {
      const d = createDoc(db, { type: 'transfer', uuid: `${uuid}-t${i++}`, from: { warehouseId: g.from }, to: { warehouseId: g.to }, lines: g.lines,
        note: `Kechki qaytarish: ${agentName} (${v.name})` }, { actor, userId });
      postDoc(db, d.id, actor);
      db.prepare("UPDATE docs SET source = 'evening' WHERE id = ?").run(d.id);
      docIds.push(d.id);
    }
    // shortages: out of the vehicle, at cost — to the agent's balance or the company's loss
    let toAgent = 0; let toCompany = 0;
    const shorts = plan.filter((x) => x.short > 0);
    if (shorts.length) {
      const { doc, ctx } = newDoc(db, { uuid: `${uuid}-w`, type: 'writeoff', fromWh: v.warehouse_id, note: `Kechki qaytarishda kamomad: ${agentName}`, actor, userId });
      shorts.forEach((p, n) => {
        const lineId = Number(db.prepare('INSERT INTO doc_lines (doc_id, product_id, qty, meta, sort) VALUES (?, ?, ?, ?, ?)').run(doc.id, p.productId, p.short, JSON.stringify({ charge: p.charge, kind: p.kind }), n).lastInsertRowid);
        const cost = r2(takeOut(db, ctx, { productId: p.productId, h: { warehouseId: p.wh }, qty: p.short, lineId, kind: 'shortage' }).reduce((a, t) => a + t.cost, 0));
        p.cost = cost;
        if (p.charge === 'agent') toAgent += cost; else toCompany += cost;
      });
      toAgent = r2(toAgent); toCompany = r2(toCompany);
      if (toAgent) db.prepare("INSERT INTO party_entries (party_type, party_id, amount, kind, doc_id, note, at) VALUES ('agent', ?, ?, 'goods_shortage', ?, ?, ?)")
        .run(agentId, toAgent, doc.id, `Mahsulot kamomadi: ${shorts.filter((p) => p.charge === 'agent').map((p) => `${p.product} ${p.short}`).join(', ')}`, ctx.at);
      pnl(db, ctx, 'writeoff', toCompany, `Agent qaytarishida kamomad (kompaniya hisobiga): ${agentName}`);
      db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ? WHERE id = ?").run(actor, nowIso(), doc.id);
      docIds.push(doc.id);
    }
    const number = (db.prepare('SELECT MAX(number) n FROM sales_evenings').get().n ?? 0) + 1;
    return Number(db.prepare(`INSERT INTO sales_evenings (uuid, number, day, agent_id, vehicle_id, doc_ids, lines, shortage_agent, shortage_company, note, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(uuid, number, day, agentId, v.id, JSON.stringify(docIds), JSON.stringify(plan.map(({ wh, to, ...x }) => x)), toAgent, toCompany,
      b.note ? String(b.note).slice(0, 300) : null, actor).lastInsertRowid);
  })();
}

// The cashier takes the agent's cash: amount into the main cashbox; a declared
// shortage leaves the agent's cashbox and goes to the agent's balance.
export function handOver(db, input, { actor, userId }) {
  const b = input ?? {};
  const uuid = String(b.uuid || randomUUID()).slice(0, 80);
  const same = db.prepare('SELECT id FROM sales_handovers WHERE uuid = ?').get(uuid);
  if (same) return same.id;
  const agentId = Number(b.agentId);
  if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(agentId)) fail('Agent topilmadi');
  const amount = r2(Number(b.amount) || 0); const shortage = r2(Number(b.shortage) || 0);
  if (amount < 0 || shortage < 0) fail("Summa noto'g'ri");
  if (amount + shortage <= 0) fail('Summani kiriting');
  const box = ensureAgentCashbox(db, agentId);
  const have = cashBalance(db, box);
  if (amount + shortage > have + 0.005) fail(`Agent kassasida ${have} so'm bor — undan ko'p topshirib bo'lmaydi`);
  const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1 AND active = 1 ORDER BY id LIMIT 1').get()?.id;
  if (!main) fail('Asosiy kassa topilmadi');
  const agentName = db.prepare('SELECT COALESCE(name, login) n FROM users WHERE id = ?').get(agentId).n;
  const naqd = db.prepare("SELECT id FROM payment_methods WHERE name = 'Naqd'").get()?.id ?? null;
  return db.transaction(() => {
    const { doc, ctx } = newDoc(db, { uuid: `${uuid}-c`, type: 'cash_move', note: `Agent naqdini topshirdi: ${agentName}`, actor, userId });
    const ins = db.prepare('INSERT INTO cash_entries (cashbox_id, amount, method_id, doc_id, kind, note, at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    if (amount > 0) { ins.run(box, -amount, naqd, doc.id, 'move', 'Kassaga topshirildi', ctx.at); ins.run(main, amount, naqd, doc.id, 'move', `Agent: ${agentName}`, ctx.at); }
    if (shortage > 0) {
      ins.run(box, -shortage, naqd, doc.id, 'shortage', 'Kassa kamomadi (agent hisobiga)', ctx.at);
      db.prepare("INSERT INTO party_entries (party_type, party_id, amount, kind, doc_id, note, at) VALUES ('agent', ?, ?, 'cash_shortage', ?, ?, ?)").run(agentId, shortage, doc.id, 'Kassa kamomadi', ctx.at);
    }
    db.prepare('UPDATE docs SET meta = ? WHERE id = ?').run(JSON.stringify({ amount, shortage, fromId: box, toId: main }), doc.id);
    db.prepare("UPDATE docs SET status = 'posted', posted_by = ?, posted_at = ? WHERE id = ?").run(actor, nowIso(), doc.id);
    const number = (db.prepare('SELECT MAX(number) n FROM sales_handovers').get().n ?? 0) + 1;
    return Number(db.prepare('INSERT INTO sales_handovers (uuid, number, day, agent_id, amount, shortage, doc_id, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(uuid, number, localDay(), agentId, amount, shortage, doc.id, b.note ? String(b.note).slice(0, 300) : null, actor).lastInsertRowid);
  })();
}

// The agent's own account: everything that raised or lowered what they owe.
export const AGENT_KINDS = { goods_shortage: 'Mahsulot kamomadi', cash_shortage: 'Kassa kamomadi', own_purchase: "O'zi uchun xarid", payment: "To'lov", adjust: "Tuzatish" };
export function agentStatement(db, agentId, { from, to } = {}) {
  const where = ["party_type = 'agent'", 'party_id = ?']; const args = [agentId];
  const before = from ? r2(db.prepare("SELECT COALESCE(SUM(amount), 0) a FROM party_entries WHERE party_type = 'agent' AND party_id = ? AND date(at, '+5 hours') < ?").get(agentId, from).a) : 0;
  if (from) { where.push("date(at, '+5 hours') >= ?"); args.push(from); }
  if (to) { where.push("date(at, '+5 hours') <= ?"); args.push(to); }
  let run = before;
  const rows = db.prepare(`SELECT id, amount, kind, doc_id, note, at FROM party_entries WHERE ${where.join(' AND ')} ORDER BY at, id`).all(...args)
    .map((r) => { run = r2(run + r.amount); return { ...r, kind_label: AGENT_KINDS[r.kind] ?? r.kind, balance: run }; });
  return { before, rows, after: run, balance: agentBalance(db, agentId) };
}
// A manual entry on the agent's account (paid off a shortage, a correction).
export function agentEntry(db, agentId, { amount, kind = 'adjust', note }, { actor }) {
  const a = r2(Number(amount));
  if (!Number.isFinite(a) || Math.abs(a) < 0.005) fail('Summani kiriting');
  if (!AGENT_KINDS[kind]) fail("Turi noto'g'ri");
  db.prepare("INSERT INTO party_entries (party_type, party_id, amount, kind, note, at) VALUES ('agent', ?, ?, ?, ?, ?)").run(agentId, a, kind, `${note ? String(note).slice(0, 200) : AGENT_KINDS[kind]} (${actor})`, nowIso());
  return agentBalance(db, agentId);
}
