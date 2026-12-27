// Finance API (Yaya 2.0, stage 6), under /api/erp/finance: cashboxes and their
// statements, expenses and other income, transfers between cashboxes, vendors with
// purchases and payments, payroll (salary, bonus, fine, payout), profit and loss,
// and the company-wide balances. A cashbox keeper may hand their own cashbox over
// to the main cashbox without finance rights.
import { isAgent } from '../erp/sales.js';
import { canCash, keepersOf, setKeepers } from '../erp/keepers.js';
import { audit } from '../db/index.js';
import { makeGuard } from '../auth.js';
import { StockError, cancelDoc } from '../erp/stock.js';
import {
  balancesDetail, balancesSummary, cashboxBalance, cashboxStatement, createCashMove, createCashOpening, createPurchase, createStaffEntry,
  createVendorPayment, finDoc, listFinDocs, listVendors, profitLoss, saveVendor, setSalary, staffBalance, statementOf,
} from '../erp/finance.js';

import {
  CASH_ROLES, acceptCashTx, defaultCashbox, mayAcceptKirim, pendingKirims, rejectCashTx, cancelCashSet, cancelCashTx, cashFeed, refineFeed, feedFacets, createCashSet, cashOverview, cashTxDetail, createCashTx, deleteCashType, listCashTypes, roleParties, saveCashType,
} from '../erp/cash.js';
import { setSetting } from '../settings.js';
import { posCashbox } from '../erp/pos.js';
import {
  balanceSet, cancelBalanceSet, counterpartyBalances, createBalanceSet, listBalanceSets, roleBalances, setCandidates,
} from '../erp/balances.js';
import { notifyHousehold } from '../integrations.js';
import { householdHistory } from '../erp/householdHistory.js';

const today = () => new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);

export default async function financeRoutes(app, { db }) {
  const need = makeGuard(app, db);
  const has = (req, p) => req.me.perms.has(p);
  const bad = (reply, msg, details) => reply.code(400).send({ error: msg, details });
  const log = (req, action, details) => audit(db, req.actor, action, details);
  const ctx = (req) => ({ actor: req.actor, userId: req.me.id });
  const run = (reply, fn) => { try { return fn(); } catch (e) { if (e instanceof StockError) return bad(reply, e.message, e.details); throw e; } };
  const any = (...perms) => async (req, reply) => { if (!perms.some((p) => has(req, p))) return reply.code(403).send({ error: "Ruxsat yo'q" }); return undefined; };
  const guard = (...perms) => ({ preHandler: [need().preHandler, any(...perms)] });

  // ---------------------------------------------------------------- overview
  app.get('/summary', guard('finance.view'), async () => balancesSummary(db));
  // Balanslar: every party (households, vendors, staff) and every cashbox.
  app.get('/balances', guard('finance.view'), async () => balancesDetail(db));
  app.get('/pnl', guard('finance.pnl'), async (req) => profitLoss(db, { from: req.query.from || `${today().slice(0, 7)}-01`, to: req.query.to || today() }));

  // ---------------------------------------------------------------- cashboxes
  // Company cashboxes only (Asosiy, Seh): an agent's cashbox is on the agent's card.
  app.get('/cashboxes', guard('finance.view', 'finance.cash'), async () => db.prepare("SELECT * FROM cashboxes WHERE COALESCE(kind, '') <> 'agent' ORDER BY is_main DESC, active DESC, name").all()
    .map((c) => ({ ...c, balance: cashboxBalance(db, c.id),
      keepers: keepersOf(db, 'cashbox', c.id) })));
  app.get('/cashboxes/:id', guard('finance.view', 'finance.cash'), async (req, reply) => {
    const c = db.prepare('SELECT * FROM cashboxes WHERE id = ?').get(Number(req.params.id));
    if (!c) return reply.code(404).send({ error: 'Topilmadi' });
    return { ...c, ...cashboxStatement(db, c.id, { from: req.query.from || null, to: req.query.to || null }) };
  });
  const cashOp = (path, fn, perm, action) => app.post(path, guard(perm), async (req, reply) => run(reply, () => {
    const d = fn(db, req.body ?? {}, ctx(req));
    log(req, action, { id: d.id, number: d.number });
    return finDoc(db, d.id);
  }));
  // Cashboxes and payment methods (were under sales until the sales part was taken out).
  const str = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);
  const flag = (v) => (v == null ? null : Number(!!v));
  const saveKeepers = (id, keepers) => setKeepers(db, 'cashbox', id, keepers);
  app.post('/cashboxes', guard('finance.cash'), async (req, reply) => {
    const name = str(req.body?.name, 60);
    if (!name) return bad(reply, 'Nomi shart');
    const id = Number(db.prepare('INSERT INTO cashboxes (name) VALUES (?)').run(name).lastInsertRowid);
    saveKeepers(id, req.body?.keepers ?? []);
    log(req, 'finance.cashbox', { id, name });
    return { id };
  });
  app.patch('/cashboxes/:id', guard('finance.cash'), async (req) => {
    const id = Number(req.params.id);
    db.prepare('UPDATE cashboxes SET name = COALESCE(?, name), active = COALESCE(?, active), allow_negative = COALESCE(?, allow_negative) WHERE id = ?').run(str(req.body?.name, 60), flag(req.body?.active), flag(req.body?.allowNegative), id);
    if (req.body?.allowNegative != null) log(req, 'finance.cashbox', { id, allowNegative: !!req.body.allowNegative });
    if (Array.isArray(req.body?.keepers)) saveKeepers(id, req.body.keepers);
    return { ok: true };
  });
  app.get('/methods', need(), async () => // names only; a cashbox keeper needs them for Kirim / Chiqim
    db.prepare('SELECT * FROM payment_methods ORDER BY active DESC, sort, id').all());
  app.post('/methods', guard('finance.cash'), async (req, reply) => {
    const name = str(req.body?.name, 40);
    if (!name) return bad(reply, 'Nomi shart');
    if (db.prepare('SELECT 1 FROM payment_methods WHERE lower(name) = lower(?)').get(name)) return bad(reply, 'Bunday tur bor');
    return { id: db.prepare('INSERT INTO payment_methods (name) VALUES (?)').run(name).lastInsertRowid };
  });
  app.patch('/methods/:id', guard('finance.cash'), async (req) => {
    db.prepare('UPDATE payment_methods SET name = COALESCE(?, name), active = COALESCE(?, active) WHERE id = ?').run(str(req.body?.name, 40), flag(req.body?.active), Number(req.params.id));
    return { ok: true };
  });
  cashOp('/cash-openings', createCashOpening, 'finance.cash', 'finance.cash_open');
  // Moving money: finance.cash from any cashbox; a keeper from their own cashbox to the main one;
  // 7.13 (finance.move_own) from their own cashbox to any other company cashbox.
  app.post('/cash-moves', need(), async (req, reply) => {
    const b = req.body ?? {};
    if (!has(req, 'finance.cash')) {
      const own = canCash(db, req.me.id, Number(b.fromId), 'move_out');
      const to = db.prepare("SELECT is_main FROM cashboxes WHERE id = ? AND active = 1 AND COALESCE(kind, '') <> 'agent'").get(Number(b.toId));
      if (!own || !to) return reply.code(403).send({ error: "Faqat o'z kassangizdan o'tkaza olasiz" });
      if (!to.is_main && !has(req, 'finance.move_own')) return reply.code(403).send({ error: "Faqat o'z kassangizdan asosiy kassaga topshira olasiz" });
    }
    return run(reply, () => { const d = createCashMove(db, b, ctx(req)); log(req, 'finance.cash_move', { id: d.id, amount: b.amount }); return finDoc(db, d.id); });
  });
  // ---------------------------------------------------------------- Kassa (Kirim / Chiqim)
  // Who sees which cashbox (Ruxsatlar 7.1–7.6): 7.4 — every company cashbox; 7.3 — the
  // ones they keep; 7.2 — only what they did themselves; 7.1 — may put money in (into a
  // cashbox they do not fully keep it waits for its keeper). 7.5 (any cashbox's
  // operations) no longer shows the others' money by itself.
  const fullCash = (req) => has(req, 'finance.view');
  const myBoxes = (req) => (fullCash(req) ? null : new Set(has(req, 'finance.keeper') || has(req, 'finance.move_own') ? db.prepare('SELECT cashbox_id FROM cashbox_keepers WHERE user_id = ?').all(req.me.id).map((r) => r.cashbox_id) : []));
  const ownTx = (req) => has(req, 'finance.own') || has(req, 'finance.cash_in') || has(req, 'finance.cash');
  const noCash = (reply) => reply.code(403).send({ error: "Kassaga ruxsat yo'q" });
  const companyBoxes = () => db.prepare("SELECT id, name, is_main FROM cashboxes WHERE active = 1 AND COALESCE(kind, '') <> 'agent' ORDER BY is_main DESC, id").all();
  app.get('/cash', need(), async (req, reply) => {
    const mine = myBoxes(req);
    if (mine && !mine.size && !ownTx(req)) return noCash(reply);
    const o0 = cashOverview(db);
    // my: 'full' | 'partial' | null — the form picks a cashbox the person fully answers for
    const kinds = new Map(db.prepare("SELECT cashbox_id, COALESCE(kind, 'full') k FROM cashbox_keepers WHERE user_id = ?").all(req.me.id).map((r) => [r.cashbox_id, r.k]));
    const o = { ...o0, boxes: o0.boxes.map((b) => ({ ...b, my: kinds.get(b.id) ?? null })) };
    const move = (from) => ({ from, to: companyBoxes().map((b) => ({ id: b.id, name: b.name, is_main: b.is_main })) });
    if (!mine) return { ...o, canCreate: has(req, 'finance.cash'), canCancel: has(req, 'finance.cancel'), canTypes: has(req, 'finance.cash'),
      move: has(req, 'finance.cash') ? move(o.boxes.map((b) => ({ id: b.id, name: b.name, balance: b.balance, methods: b.methods }))) : null };
    const boxes = o.boxes.filter((b) => mine.has(b.id));
    // where the form may put money: 7.5 — any cashbox; 7.1 — Kirim into any (waits unless a full keeper); else own
    const anyBox = has(req, 'finance.cash');
    const target = (dir) => companyBoxes().filter((b) => anyBox || (dir === 'in' && has(req, 'finance.cash_in'))
      || canCash(db, req.me.id, b.id, dir === 'in' ? 'payment_in' : 'expense_out'))
      .map((b) => ({ ...b, my: kinds.get(b.id) ?? null, balance: mine.has(b.id) ? o.boxes.find((x) => x.id === b.id)?.balance ?? null : null }));
    const targets = { in: target('in'), out: target('out') };
    // Kassadan kassaga (7.13 / 7.5): from a cashbox they keep (with move rights) to any other — names only
    const fromBoxes = (has(req, 'finance.move_own') || anyBox) ? boxes.filter((b) => anyBox || canCash(db, req.me.id, b.id, 'move_out')) : [];
    return { ...o, boxes, own: !boxes.length, total: boxes.reduce((s, b) => s + b.balance, 0), methods: o.methods.map((m) => ({ ...m, balance: boxes.reduce((s, b) => s + (b.methods.find((x) => x.id === m.id)?.balance ?? 0), 0) })),
      targets, move: fromBoxes.length ? move(fromBoxes.map((b) => ({ id: b.id, name: b.name, balance: b.balance, methods: b.methods }))) : null, canIn: targets.in.length > 0, canOut: targets.out.length > 0, canCreate: targets.in.length + targets.out.length > 0, canCancel: false, canTypes: false };
  });
  app.get('/cash/feed', need(), async (req, reply) => {
    const mine = myBoxes(req);
    if (mine && !mine.size && !ownTx(req)) return noCash(reply);
    const cb = Number(req.query.cashboxId) || null;
    if (mine && cb && !mine.has(cb) && !ownTx(req)) return noCash(reply);
    const Q = req.query;
    const refine = { party: Q.party || null, role: Q.role || null, type: Q.type || null, method: Q.method || null, by: Q.by || null, q: Q.q || null };
    const narrowed = Object.values(refine).some(Boolean) || Q.facets === '1';
    const all = cashFeed(db, { cashboxId: cb, dir: Q.dir || null, from: Q.from || null, to: Q.to || null, typeId: Q.typeId || null, limit: narrowed ? 5000 : Q.limit });
    // a kept cashbox: all of it; elsewhere: only what this person did
    const list = mine ? all.filter((r) => mine.has(r.cashbox_id) || (ownTx(req) && r.by === req.actor)) : all;
    const rows = refineFeed(list, refine).slice(0, Math.min(Number(Q.limit) || 500, 2000));
    return Q.facets === '1' ? { rows, facets: feedFacets(list) } : rows;
  });
  const who = (req) => ({ userId: req.me.id, owner: !!req.me.owner });
  app.get('/cash/feed/:key', need(), async (req, reply) => {
    const d = cashTxDetail(db, req.params.key);
    if (!d) return reply.code(404).send({ error: 'Topilmadi' });
    const waiting = d.status === 'pending' || d.status === 'rejected';
    const canAccept = d.status === 'pending' && mayAcceptKirim(db, who(req), d.cashbox_id);
    const mine = myBoxes(req);
    const ownOne = ownTx(req) && (d.created_by_id === req.me.id || d.by === req.actor);
    if (mine && !ownOne && !(waiting ? canAccept || d.created_by_id === req.me.id || mine.has(d.cashbox_id) : d.entries.some((e) => mine.has(e.cashbox_id)))) return noCash(reply);
    return { ...d, canCancel: !!d.cancel && has(req, 'finance.cancel'), canAccept };
  });
  // Kutilmoqda: a Kirim into a cashbox the person is not a full keeper of waits for that
  // cashbox's full keeper — Qabul qilish (the money goes in) or Bekor qilish (nothing happens).
  app.get('/cash/pending', need(), async (req) => pendingKirims(db, who(req)));
  app.post('/cash/feed/:key/accept', need(), async (req, reply) => run(reply, () => {
    const d = cashTxDetail(db, req.params.key);
    if (!d || d.status !== 'pending') return bad(reply, 'Bu kirim kutilmayapti');
    if (!mayAcceptKirim(db, who(req), d.cashbox_id)) return reply.code(403).send({ error: "Bu kassaning to'liq mas'uli qabul qiladi" });
    acceptCashTx(db, d.doc_id, req.actor);
    log(req, 'finance.cash_accept', { key: d.key, label: d.label, amount: d.amount });
    return cashTxDetail(db, req.params.key);
  }));
  app.post('/cash/feed/:key/reject', need(), async (req, reply) => run(reply, () => {
    const d = cashTxDetail(db, req.params.key);
    if (!d || d.status !== 'pending') return bad(reply, 'Bu kirim kutilmayapti');
    if (!mayAcceptKirim(db, who(req), d.cashbox_id)) return reply.code(403).send({ error: "Bu kassaning to'liq mas'uli bekor qiladi" });
    const reason = req.body?.reason ? String(req.body.reason).trim().slice(0, 300) : '';
    rejectCashTx(db, d.doc_id, req.actor, reason || 'Qabul qilinmadi');
    log(req, 'finance.cash_reject', { key: d.key, label: d.label, amount: d.amount, reason });
    return cashTxDetail(db, req.params.key);
  }));
  app.post('/cash/feed/:key/cancel', guard('finance.cancel'), async (req, reply) => run(reply, () => {
    const d = cashTxDetail(db, req.params.key);
    if (!d) return reply.code(404).send({ error: 'Topilmadi' });
    if (!d.cancel) return bad(reply, d.hint || "Bu yozuvni bu yerdan bekor qilib bo'lmaydi");
    const reason = req.body?.reason ? String(req.body.reason).trim().slice(0, 300) : '';
    if (!reason) return bad(reply, 'Sababini yozing');
    if (d.cancel === 'cash_tx') cancelCashTx(db, d.doc_id, req.actor, reason);
    else if (d.cancel === 'cash_set') cancelCashSet(db, d.doc_id, req.actor, reason);
    else cancelDoc(db, d.doc_id, req.actor, reason);
    log(req, 'finance.cash_cancel', { key: d.key, label: d.label, amount: d.amount });
    return cashTxDetail(db, req.params.key);
  }));
  // Kassa balansini o'rnatish (panel): the real money per payment method of one cashbox.
  app.post('/cash/set', guard('finance.cash'), async (req, reply) => run(reply, () => {
    const d = createCashSet(db, req.body ?? {}, ctx(req));
    const m = JSON.parse(d.meta || '{}');
    log(req, 'finance.cash_set', { id: d.id, label: `KT-${d.number}`, cashbox: m.cashbox, diff: m.diff, note: d.note });
    return { id: d.id, label: `KT-${d.number}`, key: `d${d.id}`, ...m };
  }));
  app.post('/cash/tx', need(), async (req, reply) => run(reply, () => {
    const b = req.body ?? {};
    const t = db.prepare('SELECT direction FROM cash_types WHERE id = ?').get(Number(b.typeId));
    const inAny = t?.direction === 'in' && has(req, 'finance.cash_in')
      && db.prepare("SELECT 1 FROM cashboxes WHERE id = ? AND active = 1 AND COALESCE(kind, '') <> 'agent'").get(Number(b.cashboxId));
    if (!has(req, 'finance.cash') && !inAny && !(t && canCash(db, req.me.id, Number(b.cashboxId), t.direction === 'in' ? 'payment_in' : 'expense_out'))) return noCash(reply);
    const d = createCashTx(db, b, { ...ctx(req), owner: !!req.me.owner });
    log(req, 'finance.cash_tx', { id: d.id, number: d.number, typeId: b.typeId, amount: b.amount });
    return cashTxDetail(db, `d${d.id}`);
  }));
  // Tranzaksiya turlari
  app.get('/cash-types', need(), async (req) => ({ types: listCashTypes(db, { all: req.query.all === '1' }), roles: CASH_ROLES }));
  app.post('/cash-types', guard('finance.cash'), async (req, reply) => run(reply, () => {
    const id = saveCashType(db, null, req.body ?? {});
    log(req, 'finance.cash_type', { id, name: req.body?.name });
    return { id };
  }));
  app.put('/cash-types/:id', guard('finance.cash'), async (req, reply) => run(reply, () => {
    saveCashType(db, Number(req.params.id), req.body ?? {});
    log(req, 'finance.cash_type', { id: Number(req.params.id), name: req.body?.name });
    return { ok: true };
  }));
  app.delete('/cash-types/:id', guard('finance.cash'), async (req, reply) => run(reply, () => {
    const r = deleteCashType(db, Number(req.params.id));
    log(req, 'finance.cash_type_delete', { id: Number(req.params.id), ...r });
    return r;
  }));
  // a till customer's balance only with 5.8 (or a manager's / balances right): Kirim is still allowed
  app.get('/cash/parties', need(), async (req, reply) => run(reply, () => {
    const role = String(req.query.role || '');
    const list = roleParties(db, role, { q: req.query.q, limit: req.query.limit, overall: true });
    const sees = ['sales.pos_balance', 'sales.manage', 'sales.view', 'balances.customers', 'finance.view'].some((k) => req.me.perms.has(k));
    return role === 'person' && !sees ? list.map(({ balance: _b, ...x }) => x) : list;
  }));
  // Oddiy savdo: which cashbox takes the cash (Savdo sozlamalari).
  app.get('/pos-cashbox', guard('finance.cash', 'finance.view', 'sales.manage', 'sales.view'), async () => ({
    cashboxId: posCashbox(db),
    defaultId: defaultCashbox(db),
    boxes: db.prepare("SELECT id, name FROM cashboxes WHERE active = 1 AND COALESCE(kind, '') <> 'agent' ORDER BY is_main DESC, id").all(),
  }));
  app.put('/pos-cashbox', guard('finance.cash', 'sales.manage'), async (req, reply) => {
    const id = Number(req.body?.cashboxId);
    if (!db.prepare("SELECT 1 FROM cashboxes WHERE id = ? AND active = 1 AND COALESCE(kind, '') <> 'agent'").get(id)) return bad(reply, 'Kassani tanlang');
    setSetting(db, 'pos_cashbox', id);
    log(req, 'finance.pos_cashbox', { id });
    return { ok: true };
  });
  // Kirim / to'lov forms: which cashbox is picked first (empty = Asosiy kassa)
  app.put('/default-cashbox', guard('finance.cash', 'sales.manage'), async (req, reply) => {
    const id = Number(req.body?.cashboxId) || null;
    if (id && !db.prepare("SELECT 1 FROM cashboxes WHERE id = ? AND active = 1 AND COALESCE(kind, '') <> 'agent'").get(id)) return bad(reply, 'Kassani tanlang');
    setSetting(db, 'default_cashbox', id ?? '');
    log(req, 'finance.default_cashbox', { id });
    return { ok: true };
  });
  // ---------------------------------------------------------------- Balanslar
  // 7.8 xonadonlar, 7.9 ta'minotchilar (and kontragentlar), 7.10 mijozlar va agentlar, 7.11 xodimlar
  const BAL = ['debts.view', 'balances.vendors', 'balances.customers', 'balances.staff'];
  const ROLE_BAL = { household: 'debts.view', vendor: 'balances.vendors', person: 'balances.customers', agent: 'balances.customers', staff: 'balances.staff' };
  app.get('/balances/role/:role', guard(...BAL), async (req, reply) => {
    if (!has(req, ROLE_BAL[req.params.role] ?? 'staff.manage')) return reply.code(403).send({ error: "Bu balanslarni ko'rishga ruxsat yo'q" });
    return run(reply, () => roleBalances(db, req.params.role, { q: req.query.q }));
  });
  // The app's Moliya for a balances right (7.8–7.11): one household's history (milk taken,
  // payments, corrections — the running balance; + = we owe them) ...
  app.get('/balances/household/:id', guard('debts.view'), async (req, reply) => {
    // with what they bought from us as a customer (same counterparty card) next to the payments
    return householdHistory(db, Number(req.params.id)) ?? reply.code(404).send({ error: 'Topilmadi' });
  });
  // ... and every cashbox's movements of one day (today by default): amounts only, no
  // cashbox balances. Finance rights see the same in Kassa.
  app.get('/cash/day', guard(...BAL, 'finance.view'), async (req) => {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(req.query.day ?? '') ? req.query.day : today();
    const list = cashFeed(db, { from: day, to: day, limit: 1000 });
    const sum = (d) => Math.round(list.filter((r) => r.dir === d && !r.cancelled).reduce((a, r) => a + r.amount, 0) * 100) / 100;
    return { day, list, totals: { in: sum('in'), out: sum('out') } };
  });
  app.get('/balances/counterparties', guard('balances.vendors'), async (req) => counterpartyBalances(db, { q: req.query.q }));
  app.get('/balance-sets', guard(...BAL), async (req) => listBalanceSets(db, { from: req.query.from || null, to: req.query.to || null }));
  app.get('/balance-sets/candidates', guard('finance.cash', 'staff.manage'), async (req) => setCandidates(db, { q: req.query.q }));
  app.get('/balance-sets/:id', guard(...BAL), async (req, reply) => balanceSet(db, Number(req.params.id)) ?? reply.code(404).send({ error: 'Topilmadi' }));
  app.post('/balance-sets', guard('finance.cash', 'staff.manage'), async (req, reply) => run(reply, () => {
    const d = balanceSet(db, createBalanceSet(db, req.body ?? {}, ctx(req)).id);
    log(req, 'finance.balance_set', { id: d.id, label: d.label, count: d.count, note: d.note });
    for (const l of d.lines) if (l.role === 'household' && Math.abs(l.diff) >= 0.5) notifyHousehold(db, 'balance', { supplierId: l.id, note: d.note });
    return d;
  }));
  app.post('/balance-sets/:id/cancel', guard('finance.cash', 'staff.manage'), async (req, reply) => run(reply, () => {
    const reason = req.body?.reason ? String(req.body.reason).trim().slice(0, 300) : '';
    if (!reason) return bad(reply, 'Sababini yozing');
    const d = cancelBalanceSet(db, Number(req.params.id), req.actor, reason);
    log(req, 'finance.balance_set_cancel', { id: d.id, label: d.label, reason });
    return d;
  }));
  app.get('/main-cashbox', need(), async () => db.prepare('SELECT id, name FROM cashboxes WHERE is_main = 1 AND active = 1 ORDER BY id LIMIT 1').get() ?? null);

  // ---------------------------------------------------------------- documents
  app.get('/docs', guard('finance.view'), async (req) => listFinDocs(db, {
    type: req.query.type || null, from: req.query.from || null, to: req.query.to || null,
    vendorId: Number(req.query.vendorId) || null, staffId: Number(req.query.staffId) || null, cashboxId: Number(req.query.cashboxId) || null,
  }));
  app.get('/docs/:id', guard('finance.view'), async (req, reply) => finDoc(db, Number(req.params.id)) ?? reply.code(404).send({ error: 'Topilmadi' }));
  app.post('/docs/:id/cancel', guard('finance.cash', 'finance.vendors', 'finance.payroll'), async (req, reply) => run(reply, () => {
    const d = finDoc(db, Number(req.params.id));
    if (!d) return reply.code(404).send({ error: 'Topilmadi' });
    const perm = { purchase: 'finance.vendors', vendor_pay: 'finance.vendors', salary: 'finance.payroll', bonus: 'finance.payroll', fine: 'finance.payroll',
      staff_pay: 'finance.payroll', staff_open: 'finance.payroll' }[d.type] ?? 'finance.cash';
    if (!has(req, perm)) return reply.code(403).send({ error: "Ruxsat yo'q" });
    cancelDoc(db, d.id, req.actor, req.body?.reason ? String(req.body.reason).slice(0, 300) : null);
    log(req, 'finance.cancel', { id: d.id, label: d.label });
    return finDoc(db, d.id);
  }));

  // ---------------------------------------------------------------- vendors
  app.get('/vendors', guard('finance.vendors', 'finance.view'), async (req) => listVendors(db, { all: req.query.all === '1' }));
  app.get('/vendors/:id', guard('finance.vendors', 'finance.view'), async (req, reply) => {
    const v = db.prepare('SELECT * FROM vendors WHERE id = ?').get(Number(req.params.id));
    if (!v) return reply.code(404).send({ error: 'Topilmadi' });
    return { ...v, ...statementOf(db, 'vendor', v.id), docs: listFinDocs(db, { vendorId: v.id, limit: 100 }) };
  });
  app.post('/vendors', guard('finance.vendors'), async (req, reply) => run(reply, () => ({ id: saveVendor(db, null, req.body ?? {}) })));
  app.put('/vendors/:id', guard('finance.vendors'), async (req, reply) => run(reply, () => { saveVendor(db, Number(req.params.id), req.body ?? {}); return { ok: true }; }));
  cashOp('/purchases', createPurchase, 'finance.vendors', 'finance.purchase');
  cashOp('/vendor-payments', createVendorPayment, 'finance.vendors', 'finance.vendor_pay');

  // ---------------------------------------------------------------- payroll
  app.get('/staff', guard('finance.payroll', 'finance.view'), async () => db.prepare(`SELECT u.id, u.login, COALESCE(u.name, u.login) AS name, COALESCE(u.is_staff, 1) AS is_staff, u.salary, u.salary_day, u.salary_since, u.active, CASE WHEN r.code = 'admin' THEN COALESCE(u.position, 'Rahbar') ELSE COALESCE(u.position, '') END AS role
    FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.is_test = 0 ORDER BY u.active DESC, name`).all().map((u) => ({ ...u, balance: staffBalance(db, u.id) }))
    // agents are customers: no wage list (one with an old staff balance stays until it is settled)
    .filter((u) => (u.is_staff !== 0 && !isAgent(db, u.id)) || Math.abs(u.balance) >= 0.01));
  app.get('/staff/:id', guard('finance.payroll', 'finance.view'), async (req, reply) => {
    const u = db.prepare('SELECT id, COALESCE(name, login) AS name, salary, salary_day, salary_since FROM users WHERE id = ?').get(Number(req.params.id));
    if (!u) return reply.code(404).send({ error: 'Topilmadi' });
    return { ...u, ...statementOf(db, 'staff', u.id) };
  });
  app.put('/staff/:id/salary', guard('finance.payroll'), async (req, reply) => run(reply, () => {
    setSalary(db, Number(req.params.id), req.body ?? {});
    log(req, 'finance.salary', { userId: Number(req.params.id), salary: req.body?.salary, day: req.body?.salaryDay });
    return { ok: true };
  }));
  for (const [path, type] of [['/bonuses', 'bonus'], ['/fines', 'fine'], ['/staff-payments', 'staff_pay'], ['/staff-openings', 'staff_open']]) {
    app.post(path, guard('finance.payroll'), async (req, reply) => run(reply, () => {
      const d = createStaffEntry(db, type, req.body ?? {}, ctx(req));
      log(req, `finance.${type}`, { id: d.id, userId: req.body?.userId, amount: req.body?.amount });
      return finDoc(db, d.id);
    }));
  }
}
