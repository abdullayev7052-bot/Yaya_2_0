// What the Yaya Agent app keeps on the phone (2026-12-18): everything its screens show, in one
// answer (a weak mobile connection carries one request better than ten), and the notices the
// phone shows as notifications. The app has no Google push: it asks for /my/notices by itself,
// in the background too.
import { listWriteoffs, woReasons } from './agentwo.js';
import { listInvRequests, listInvTypes } from './shopinv.js';
import { STOP_REASONS, listStops } from './shopstop.js';
import { actionHistory } from './shopops.js';
import { agentBoard, agentRoute } from './orders.js';
import { agentExpenseTypes, agentToday, heldCash, listExpenses, listProfitTakes, profitState } from './agentexp.js';
import { agentLoads, listLoads, localDay } from './loads.js';
import { price1Log } from './agentacc.js';
import { agentStdList, hideRange } from './prices.js';
import { eveningSheet, listHandovers, listReturns } from './evening.js';
import { listTasks } from './suptasks.js';
import { approvedShops, listShopTypes, pendingShops, salesSettings, shopRegions } from './sales.js';

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const iso = (t) => (t ? new Date(`${String(t).replace(' ', 'T')}${/Z$/.test(t) ? '' : 'Z'}`).toISOString() : null);
const som = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

export function agentSync(db, me, actor) {
  const id = me.id; const today = localDay();
  const board = agentBoard(db, id);
  // visits of earlier days still open: closed on their own day, so their goods are needed, too
  const days = [...new Set(board.open_visits.filter((o) => o.day < today).map((o) => o.day))];
  const evening = eveningSheet(db, { agentId: id, day: today });
  return {
    at: new Date().toISOString(), board, today: agentToday(db, id), loads: agentLoads(db, id),
    late: days.flatMap((d) => agentRoute(db, id, d).stops.filter((s) => board.open_visits.some((o) => o.order_id === s.order_id))),
    stock: { clean: evening.clean, expired: evening.expired },
    expenses: { types: agentExpenseTypes(db), held: heldCash(db, id), rows: listExpenses(db, { agentId: id, from: addDays(today, -30), waiting: true }) },
    profit: { ...profitState(db, id), rows: listProfitTakes(db, { agentId: id, limit: 100 }) },
    handovers: listHandovers(db, { agentId: id }).slice(0, 60), returns: listReturns(db, { agentId: id }).slice(0, 30),
    prices: hideRange(agentStdList(db, id)),
    price1log: price1Log(db, id).slice(-30).reverse().map((g) => ({ id: g.id, at: g.at, product: g.product, old: g.old_price, price: g.new_price })),
    options: { regions: shopRegions(db), types: listShopTypes(db).filter((t) => t.active).map((t) => ({ id: t.id, name: t.name })) },
    history: actionHistory(db, { agentId: id }, { id, name: actor, manager: false }),
    notices: agentNotices(db, id),
    // the supervisor's tasks: open ones and those done in the last two weeks
    tasks: [...listTasks(db, { agentId: id, state: 'open' }), ...listTasks(db, { agentId: id, state: 'done', limit: 60 }).filter((t) => t.done_at >= new Date(Date.now() - 14 * 864e5).toISOString())],
    pending_shops: pendingShops(db, id),
    stops: { reasons: STOP_REASONS, rows: listStops(db, { agentId: id, limit: 60 }).map(({ decided_by, ...r }) => r) },
    inv: { types: listInvTypes(db).map((t) => ({ id: t.id, name: t.name })), rows: listInvRequests(db, { agentId: id, limit: 100 }).map(({ decided_by, created_by, ...r }) => r) },
    wo: { reasons: woReasons(db), crate_price: Number(salesSettings(db).crate_price) || 0, rows: listWriteoffs(db, { agentId: id, limit: 60 }) },
  };
}

// The company's answers to the agent of the last three days, newest first: a load sent, cash /
// an expense / a return accepted or rejected. id changes with the state, so each is shown once.
export function agentNotices(db, agentId) {
  const from = new Date(Date.now() - 3 * 864e5).toISOString();
  const out = [];
  const put = (id, at, title, text, go) => { const t = iso(at); if (t && t >= from) out.push({ id, at: t, title, text, go }); };
  for (const l of listLoads(db, { agentId }).slice(0, 20)) {
    if (l.status === 'sent') put(`load-${l.id}-sent`, l.created_at, 'Yuklama keldi', `№${l.number}: ${som(l.sum1)} so'm${l.crates ? `, ${l.crates} ta savat` : ''}. Qabul qiling yoki rad eting`, 'load');
  }
  const why = (r) => (r.reject_reason ? `: ${r.reject_reason}` : '');
  const decided = (rows, key, go, yes, no, text) => {
    for (const r of rows.slice(0, 30)) if (['accepted', 'rejected'].includes(r.status)) put(`${key}-${r.id}-${r.status}`, r.decided_at, r.status === 'accepted' ? yes : no, `${text(r)}${r.status === 'rejected' ? why(r) : ''}`, go);
  };
  decided(listHandovers(db, { agentId }), 'cash', 'cash', 'Pul qabul qilindi', 'Pul qabul qilinmadi', (r) => `${som(r.amount)} so'm`);
  decided(listExpenses(db, { agentId, from: addDays(localDay(), -10), waiting: true }), 'expense', 'expense', 'Xarajat qabul qilindi', 'Xarajat rad etildi', (r) => `${r.type}, ${som(r.amount)} so'm`);
  decided(listReturns(db, { agentId }), 'return', 'back', 'Ombor qaytarishni qabul qildi', 'Ombor qaytarishni rad etdi', (r) => `№${r.number}`);
  for (const s of approvedShops(db, agentId)) put(`shop-${s.id}-ok`, s.approval_at, "Do'kon tasdiqlandi", s.name, 'shops');
  for (const s of pendingShops(db, agentId)) if (s.approval === 'rejected') put(`shop-${s.id}-no`, s.approval_at, "Do'kon tasdiqlanmadi", `${s.name}: ${s.approval_note}`, 'shops');
  for (const r of listStops(db, { agentId, limit: 30 })) {
    if (r.status === 'approved') put(`stop-${r.id}-ok`, r.decided_at, "Ishni to'xtatish tasdiqlandi", `${r.shop}: ${r.reason}`, 'shops');
    if (r.status === 'rejected') put(`stop-${r.id}-no`, r.decided_at, "Ishni to'xtatish rad etildi", `${r.shop}${r.reject_reason ? `: ${r.reject_reason}` : ''}`, 'shops');
  }
  for (const r of listInvRequests(db, { agentId, limit: 30 })) {
    const what = `${r.shop}: ${r.type ?? ''} ${r.kind === 'put' ? "qo'yish" : 'yechib olish'}`;
    if (r.status === 'approved') put(`inv-${r.id}-ok`, r.decided_at, 'Inventar tasdiqlandi', what, 'shops');
    if (r.status === 'rejected') put(`inv-${r.id}-no`, r.decided_at, 'Inventar rad etildi', `${what}${r.reject_reason ? `: ${r.reject_reason}` : ''}`, 'shops');
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
}
