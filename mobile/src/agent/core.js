// The heart of the Yaya Agent app: it works the same with and without the internet.
//
// - The last answer of the server (`/my/sync`) is kept on the phone: the snapshot.
// - Every action goes into a queue on the phone and is sent one by one, each with its own
//   number (X-Op-Id): sent twice, it is done once (server: agentops.js).
// - What the screens show = the snapshot + the queued actions the snapshot does not hold yet.
//   An action taken out of the queue simply is not added any more.
// - A visit that is not finished is a draft on the phone; it goes as one action at the end.
// - A refused action holds back the later ones of the same shop and what is handed to the
//   company (cash, expenses, goods to the warehouse) until the agent settles it.
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { randomUUID } from 'expo-crypto';
import * as api from '../api';
import * as store from '../db';
import { dayOf } from './t';
import { appHeader } from './updates';

const S = '/api/erp/sales';
export const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
const uid = () => api.getSession()?.user?.id ?? 0;
const K = (k) => `ag:${uid()}:${k}`;
export const get = (k, d) => store.getKv(K(k), d);
export const put = (k, v) => store.setKv(K(k), v);
export const newId = () => randomUUID();

const subs = new Set();
let version = 0; let memo = null; let memoOf = null;
const changed = () => { version += 1; memo = null; subs.forEach((f) => f(version)); };
const onChange = (fn) => { subs.add(fn); return () => subs.delete(fn); };
const net = { online: true, syncing: false, error: null };
const setNet = (p) => {
  if (Object.keys(p).every((k) => net[k] === p[k])) return;
  Object.assign(net, p); changed();
};
const getQueue = () => get('queue', []);
const putQueue = (q) => { put('queue', q); changed(); };
const patchItem = (id, p) => putQueue(getQueue().map((x) => (x.id === id ? { ...x, ...p } : x)));

// ---------------------------------------------------------------- the state on the screen
const add = (o, k, n) => { o[k] = r3((o[k] ?? 0) + n); };
export const sumOf = (lines) => r2((lines ?? []).reduce((a, l) => a + r2(l.qty * (l.price ?? 0)), 0));
// a visit still to be made: the company's confirmed order (the server's IS_VISIT)
const isOpen = (o) => o.status === 'loaded' || (o.status === 'new' && !!o.confirmed);
const WAITING = 'Sinxronlanmagan';

function base(snap) {
  const b = snap?.board; const v = b?.vehicle;
  const copy = (o) => Object.fromEntries(Object.entries(o ?? {}).map(([k, x]) => [k, Number(x)]));
  const products = b?.products ?? [];
  const late = {};
  for (const x of snap?.late ?? []) {
    (late[x.customer_id] ??= []).push({ id: x.order_id, customer_id: x.customer_id, delivery_date: x.day, status: x.status, confirmed: true,
      lines: (x.lines ?? []).map((l) => ({ product_id: l.product_id, qty: l.q ?? l.qty })) });
  }
  const outExp = {};
  const sent = (snap?.returns ?? []).filter((r) => r.status === 'sent');
  for (const r of sent) for (const l of r.lines ?? []) if ((l.kind ?? l.place) === 'expired') add(outExp, l.product_id ?? l.productId, l.qty);
  const today = dayOf(); const fresh = snap?.today?.day === today;
  return {
    snap, hasData: !!b, at: snap?.at ?? null, today, perms: b?.perms ?? {}, settings: b?.settings ?? {}, noLimit: !!b?.return_limit_off, skipReasons: b?.skipReasons ?? [],
    vehicle: v ? { id: v.id, name: v.name, plate: v.plate } : null,
    stock: copy(v?.stock), expired: copy(v?.expired), band: copy(v?.band), out: copy(v?.outgoing), outExp,
    crates: b?.crates ?? 0, cratesOut: sent.reduce((a, r) => a + (r.crates ?? 0), 0),
    cash: snap?.today?.cash ?? 0, held: snap?.today?.cash_held ?? 0, owe: snap?.today?.debt ?? 0,
    sale: fresh ? snap.today.sale : 0, returnsSum: fresh ? snap.today.returns : 0, profit: fresh ? snap.today.profit : 0,
    left: snap?.profit?.left ?? 0, takes: [...(snap?.profit?.rows ?? [])],
    products, product: Object.fromEntries(products.map((p) => [p.id, p])),
    std: (snap?.prices?.products ?? []).map((p) => ({ ...p })), price1: Object.fromEntries((snap?.prices?.products ?? []).map((p) => [p.id, p.price1])),
    price1log: snap?.price1log ?? [],
    shops: (b?.shops ?? []).map((s) => ({ ...s, prices: { ...s.prices }, orders: [...(late[s.id] ?? []), ...s.orders.map((o) => ({ ...o }))] })),
    cancelled: (b?.cancelled ?? []).map((o) => ({ ...o })),
    stops: { reasons: snap?.stops?.reasons ?? [], rows: [...(snap?.stops?.rows ?? [])] },
    inv: { types: snap?.inv?.types ?? [], rows: (snap?.inv?.rows ?? []).map((r) => ({ ...r })) },
    wo: { reasons: snap?.wo?.reasons ?? [], crate_price: snap?.wo?.crate_price ?? 0, rows: (snap?.wo?.rows ?? []).map((w) => ({ ...w })) },
    loads: (snap?.loads ?? []).map((l) => ({ ...l })), expenses: [...(snap?.expenses?.rows ?? [])], expenseTypes: snap?.expenses?.types ?? [],
    // shops of mine the company has not let in (yet): seen, never traded with
    pending: [...(snap?.pending_shops ?? [])],
    handovers: [...(snap?.handovers ?? [])], returns: [...(snap?.returns ?? [])],
    tasks: (snap?.tasks ?? []).map((t) => ({ ...t, state: t.state !== 'done' && t.due < today ? 'late' : t.state })),
    options: snap?.options ?? { regions: [], types: [] }, history: flat(snap?.history ?? []),
  };
}

// The history as single rows: a sale, a return or a payment of a visit is a row of its own.
export function flat(rows) {
  const out = [];
  for (const r of rows) {
    if (r.kind !== 'visit') { out.push({ ...r, key: `${r.kind === 'order' ? 'o' : 'd'}${r.id}` }); continue; }
    out.push({ ...r, key: `v${r.id}`, sum: r.sale_sum });
    for (const d of r.docs ?? []) out.push({ ...d, key: `d${d.id}`, at: r.at, visitKey: `v${r.id}` });
  }
  return out;
}

const shopOf = (st, id) => st.shops.find((s) => s.id === id || (s.id === realId(id)));
const nameLines = (st, lines) => (lines ?? []).filter((l) => l.qty > 0).map((l) => ({
  product_id: l.productId, product: st.product[l.productId]?.name ?? '', unit: st.product[l.productId]?.unit ?? 'dona', qty: l.qty, price: l.price, sum: l.price == null ? null : r2(l.qty * l.price) }));
// done: the card / bank part is accepted by the leader (2026-12-22); until then it changes no debt
const payOf = (p, done = false) => ({ cash: Number(p?.cash) || 0, card: Number(p?.card) || 0, bank: Number(p?.bank) || 0, done });
const paySum = (p) => r2(p.cash + p.card + p.bank);

// one sale / return / payment into (k = 1) or out of (k = −1) every account it changes
function book(st, shop, kind, d, k = 1) {
  if (kind === 'payment') {
    const nc = d.payment.done ? d.payment.card + d.payment.bank : 0;
    if (shop) shop.balance = r2(shop.balance - k * (d.payment.cash + nc));
    st.cash = r2(st.cash + k * d.payment.cash);
    st.owe = r2(st.owe - k * nc);
    return;
  }
  const sum = sumOf(d.lines); const cost = d.lines.reduce((a, l) => a + l.qty * (st.price1[l.product_id] ?? 0), 0);
  const w = kind === 'sale' ? 1 : -1;
  if (shop) shop.balance = r2(shop.balance + k * w * sum);
  st.left = r2(st.left + k * w * (sum - cost));
  if (d.day === st.today) {
    if (kind === 'sale') st.sale = r2(st.sale + k * sum); else st.returnsSum = r2(st.returnsSum + k * sum);
    st.profit = r2(st.profit + k * w * (sum - cost));
  }
  for (const l of d.lines) if (kind === 'sale') add(st.stock, l.product_id, -k * l.qty); else add(st.expired, l.product_id, k * l.qty);
}
const keep = (st, o, k) => { if (o.status === 'loaded') for (const l of o.lines) add(st.band, l.product_id, k * l.qty); };
const cancelled = (st, key) => { const i = st.history.findIndex((x) => x.key === key); if (i >= 0) st.history[i] = { ...st.history[i], status: 'cancelled', block: 'Bekor qilingan' }; };
function unbook(st, d) {
  if (st.history.find((x) => x.key === `d${d.id}`)?.status === 'cancelled') return;
  book(st, shopOf(st, d.customer_id), d.kind, { day: d.day, payment: payOf(d.payment, !d.payment?.wait), lines: d.lines ?? [] }, -1);
  cancelled(st, `d${d.id}`);
}
function putOrder(st, shop, o, item) {
  const same = shop.orders.find((x) => x.uuid === o.uuid || (x.delivery_date === o.deliveryDate && x.status === 'new'));
  const lines = nameLines(st, o.lines);
  shop.orders = [...shop.orders.filter((x) => x !== same), { id: same?.id ?? null, uuid: o.uuid, customer_id: shop.id, delivery_date: o.deliveryDate, status: 'new', confirmed: false, lines, item: item.id }];
  if (same?.id) st.history = st.history.filter((x) => x.key !== `o${same.id}`);
  st.history.unshift({ key: `q${item.id}order`, kind: 'order', at: item.at, day: o.deliveryDate, customer_id: shop.id, shop: shop.name, status: 'new', confirmed: false, lines, sum: sumOf(lines), item: item.id, block: WAITING });
}

const APPLY = {
  visit(st, b, item) {
    const shop = shopOf(st, b.customerId); if (!shop) return;
    const before = shop.balance;
    for (const o of shop.orders) {
      if (o.delivery_date > b.day || !isOpen(o)) continue;
      keep(st, o, -1); o.status = b.skip ? 'cancelled' : 'partial';
    }
    shop.visit = { status: b.skip ? 'skipped' : 'done', skip_reason: b.skipReason ?? null, day: b.day, item: item.id };
    const row = (kind, d) => st.history.unshift({ key: `q${item.id}${kind === 'visit' ? '' : kind}`, kind, at: item.at, day: b.day, customer_id: shop.id, shop: shop.name, status: 'posted', item: item.id,
      ...(kind === 'visit' ? {} : { visitKey: `q${item.id}` }), block: WAITING, lines: [], ...d });
    if (b.nextOrder) putOrder(st, shop, b.nextOrder, item);
    if (b.skip) { row('visit', { status: 'skipped', skip_reason: b.skipReason, sum: 0 }); return; }
    const pay = payOf(b.payment); const ret = nameLines(st, b.returns); const sale = nameLines(st, b.sale);
    const step = (kind, d, sum) => { const x = shop.balance; book(st, shop, kind, { ...d, day: b.day }); row(kind, { ...d, sum, debt_before: x, debt_after: shop.balance }); };
    if (ret.length) step('return', { lines: ret }, sumOf(ret));
    if (sale.length) step('sale', { lines: sale }, sumOf(sale));
    if (paySum(pay) > 0) step('payment', { payment: pay, note: b.payment?.note || null }, paySum(pay));
    shop.last_sale = Object.fromEntries(sale.map((l) => [l.product_id, { qty: l.qty, price: l.price }]));
    row('visit', { status: 'done', sum: sumOf(sale), sale_sum: sumOf(sale), returns_sum: sumOf(ret), paid: paySum(pay), debt_before: before, debt_after: shop.balance });
  },
  action(st, b, item) {
    const shop = shopOf(st, b.customerId); if (!shop) return;
    const d = b.kind === 'payment' ? { payment: payOf(b.payment), lines: [] } : { lines: nameLines(st, b.lines) };
    const day = dayOf(Date.parse(item.at)); const x = shop.balance;
    book(st, shop, b.kind, { ...d, day });
    st.history.unshift({ key: `q${item.id}`, kind: b.kind, at: item.at, day, customer_id: shop.id, shop: shop.name, status: 'posted', item: item.id, block: WAITING, ...d, note: b.note || null,
      sum: b.kind === 'payment' ? paySum(d.payment) : sumOf(d.lines), debt_before: x, debt_after: shop.balance });
  },
  order(st, b, item) { const shop = shopOf(st, b.customerId); if (shop) putOrder(st, shop, b, item); },
  orderCancel(st, b, item) {
    for (const s of st.shops) {
      const o = s.orders.find((x) => x.id === item.ref.id);
      if (o) st.cancelled = [...st.cancelled.filter((x) => x.id !== o.id), { ...o, status: 'cancelled', customer_id: s.id, shop: s.name }];
      s.orders = s.orders.filter((x) => x.id !== item.ref.id);
    }
    cancelled(st, `o${item.ref.id}`);
  },
  // Hisobdan chiqarish: goods and crates leave, the profit is less (crates: the debt more)
  wo(st, b, item) {
    let goods = 0;
    for (const l of b.lines ?? []) { const m = l.place === 'expired' ? st.expired : st.stock; m[l.productId] = r3((m[l.productId] ?? 0) - l.qty); goods += l.qty * (st.price1[l.productId] ?? 0); }
    const cr = (b.crates ?? 0) * (st.wo.crate_price || 0);
    st.crates -= b.crates ?? 0; st.left = r2(st.left - goods - cr); st.owe = r2(st.owe + cr);
    st.wo.rows.unshift({ id: null, item: item.id, number: '…', reason: b.reason, note: b.note, day: dayOf(Date.parse(item.at)), at: item.at, status: 'done', crates: b.crates ?? 0, crate_price: st.wo.crate_price, crate_sum: cr, goods_sum: r2(goods), sum: r2(goods + cr),
      lines: (b.lines ?? []).map((l) => ({ product_id: l.productId, product: st.product[l.productId]?.name ?? '', qty: l.qty, price1: st.price1[l.productId] ?? 0, place: l.place })) });
  },
  woUndo(st, b, item) {
    const w = st.wo.rows.find((x) => x.id === item.ref.id); if (!w || w.status !== 'done') return;
    for (const l of w.lines) { const m = l.place === 'expired' ? st.expired : st.stock; m[l.product_id] = r3((m[l.product_id] ?? 0) + l.qty); }
    st.crates += w.crates; st.left = r2(st.left + w.sum); st.owe = r2(st.owe - w.crate_sum); w.status = 'cancelled';
  },
  // Yangi orders moved to another day (Buyurtmalar / Marshrut)
  // Inventar requests wait for the leader; nothing changes in the shop until then
  invAsk(st, b, item) { st.inv.rows.unshift({ id: null, item: item.id, customer_id: b.shopId, kind: b.kind, type_id: b.typeId, type: item.ref?.type ?? '', status: 'waiting', created_at: item.at }); },
  taskDone(st, b, item) { const t = st.tasks.find((x) => x.id === item.ref.id); if (t) Object.assign(t, { state: 'done', done_at: item.at, note: b.note || null }); },
  invUndo(st, b, item) { const r = st.inv.rows.find((x) => x.id === item.ref.id); if (r) r.status = 'cancelled'; },
  orderMove(st, b, item) { for (const s of st.shops) for (const o of s.orders) if (item.ref.ids.includes(o.id)) o.delivery_date = item.ref.day; },
  undo(st, b, item) { unbook(st, item.ref); },
  visitUndo(st, b, item) {
    for (const d of item.ref.docs ?? []) unbook(st, d);
    cancelled(st, `v${item.ref.id}`);
    const shop = shopOf(st, item.ref.customer_id);
    if (!shop || item.ref.day !== st.today) return;
    shop.visit = null;
    for (const o of shop.orders) if (o.delivery_date === item.ref.day && ['delivered', 'partial'].includes(o.status)) { o.status = o.load_id ? 'loaded' : 'new'; keep(st, o, 1); }
  },
  loadOk(st, b, item) {
    const l = st.loads.find((x) => x.id === item.ref.id); if (!l || l.status !== 'sent') return;
    l.status = 'accepted';
    for (const x of l.lines) { add(st.stock, x.product_id, x.qty); add(st.band, x.product_id, x.order_qty ?? 0); }
    st.crates += l.crates ?? 0; st.owe = r2(st.owe + (l.sum1 ?? 0));
    for (const s of st.shops) for (const o of s.orders) if (o.load_id === l.id && o.status === 'new') o.status = 'loaded';
  },
  loadNo(st, b, item) { const l = st.loads.find((x) => x.id === item.ref.id); if (l) l.status = 'rejected'; },
  back(st, b, item) {
    for (const l of b.lines) add(l.place === 'expired' ? st.outExp : st.out, l.productId, l.qty);
    st.cratesOut += b.crates ?? 0;
    st.returns.unshift({ id: `q${item.id}`, status: 'sent', item: item.id, at: item.at, crates: b.crates, sum1: item.sum, total: b.lines.reduce((a, l) => a + l.qty, 0) });
  },
  cash(st, b, item) { st.held = r2(st.held + b.amount); st.handovers.unshift({ id: `q${item.id}`, status: 'sent', amount: b.amount, note: b.note || null, at: item.at, item: item.id }); },
  expense(st, b, item) {
    st.held = r2(st.held + b.amount);
    st.expenses.unshift({ id: `q${item.id}`, status: 'sent', amount: b.amount, type: st.expenseTypes.find((x) => x.id === b.typeId)?.name, note: b.note || null, at: item.at, item: item.id });
  },
  // the agent's own profit out of their own cashbox: no debt changes, nobody accepts it
  profitTake(st, b, item) {
    st.cash = r2(st.cash - b.amount); st.left = r2(st.left - b.amount);
    st.takes.unshift({ id: `q${item.id}`, status: 'done', amount: b.amount, note: b.note || null, at: item.at, day: dayOf(Date.parse(item.at)), item: item.id });
  },
  std(st, b) {
    for (const i of b.items) {
      const p = st.std.find((x) => x.id === i.productId); if (!p) continue;
      const old = p.standard; p.standard = i.price;
      for (const s of st.shops) if (s.prices[p.id] === old) s.prices[p.id] = i.price;
    }
  },
  shopPrice(st, b, item) {
    const s = shopOf(st, item.shopId); if (!s) return;
    if (b.standard) for (const p of st.std) s.prices[p.id] = p.standard;
    for (const i of b.items ?? []) s.prices[i.productId] = i.price;
  },
  shopAdd(st, b, item) {
    if (shopOf(st, item.shopId)) return;
    if (st.settings.shop_approval) { st.pending.unshift({ id: item.shopId, name: b.name, phone: b.phone ?? null, address: b.address || null, region: b.region || null, approval: 'waiting', item: item.id }); return; }
    st.shops.push({ id: item.shopId, name: b.name, owner: b.owner || null, phone: b.phone ?? null, region: b.region || null, address: b.address || null, lat: b.lat ?? null, lng: b.lng ?? null, photo: null, photoData: b.photo ?? null,
      balance: 0, orders: [], prices: Object.fromEntries(st.std.map((p) => [p.id, p.standard])), last_sale: null, visit: null, item: item.id });
  },
  shopEdit(st, b, item) {
    const s = shopOf(st, item.shopId); if (!s) return;
    const { photo, ...f } = b;
    Object.assign(s, f, photo === undefined ? {} : { photo: null, photoData: photo });
  },
};

function build(queue) {
  const st = base(get('snap', null));
  for (const item of queue) {
    if (item.st === 'ok' && item.settled) continue;
    try { APPLY[item.kind]?.(st, item.body ?? {}, item); } catch { /* one broken entry never hides the rest */ }
  }
  st.free = {};
  for (const id of new Set([...Object.keys(st.stock), ...Object.keys(st.band)])) st.free[id] = Math.max(0, r3((st.stock[id] ?? 0) - (st.band[id] ?? 0) - (st.out[id] ?? 0)));
  st.expFree = Object.fromEntries(Object.keys(st.expired).map((id) => [id, Math.max(0, r3(st.expired[id] - (st.outExp[id] ?? 0)))]));
  st.cratesFree = Math.max(0, st.crates - st.cratesOut);
  st.cashFree = Math.max(0, r2(st.cash - st.held));
  // what can be taken now: the profit not taken yet, as far as the cashbox has it
  st.canTake = Math.max(0, Math.floor(Math.min(st.left, st.cashFree)));
  st.takenToday = r2(st.takes.reduce((a, t) => a + (t.status === 'done' && t.day === st.today ? t.amount : 0), 0));
  st.shopsDebt = r2(st.shops.reduce((a, s) => a + Math.max(0, s.balance), 0));
  return st;
}

export function state() {
  if (memo && memoOf === uid()) return memo;
  const queue = getQueue();
  const st = build(queue);
  st.queue = queue; st.unsent = queue.filter((x) => x.st !== 'ok'); st.bad = queue.some((x) => x.st === 'err');
  st.drafts = get('drafts', {}); st.net = { ...net };
  // the push messages of the bell: what the phone read or cleared shows at once, also before it is sent
  const ack = get('pushAck', { read: [], clear: 0 }); const rd = new Set(ack.read);
  st.push = ((isSup() ? get('supPush', null) : st.snap?.push)?.items ?? []).filter((x) => x.id > ack.clear).map((x) => (rd.has(x.id) ? { ...x, read: true } : x));
  st.unread = st.push.filter((x) => !x.read);
  st.app = st.snap?.app ?? null; // the APK of the newest runtime, when it is out
  const by = new Map(st.shops.map((s) => [s.id, s]));
  st.shop = (id) => by.get(id) ?? by.get(realId(id)) ?? null;
  memo = st; memoOf = uid();
  return st;
}
export function useAgent() {
  const [, set] = useState(version);
  useEffect(() => { set(version); return onChange(set); }, []);
  return state();
}

// ---------------------------------------------------------------- what the screens ask
// The route of a day: the orders of that very date and how each visit went. An order the company
// has not confirmed yet is only shown ('waiting'): there is no visit to make for it.
export function routeOf(st, day) {
  const out = [];
  for (const s of st.shops) {
    const list = s.orders.filter((x) => x.delivery_date === day);
    const o = list.find(isOpen) ?? list.find((x) => ['delivered', 'partial'].includes(x.status)) ?? null;
    const v = s.visit && s.visit.day === day && !(o && isOpen(o)) ? s.visit : null;
    const wait = !v && !o && list.find((x) => x.status === 'new' && !x.confirmed);
    if (wait) { out.push({ shop: s, order: wait, day, state: 'waiting', reason: null }); continue; }
    if (!v && !o) continue;
    out.push({ shop: s, order: o, day, state: v?.status === 'skipped' ? 'skipped' : v || !isOpen(o) ? 'done' : day > st.today ? 'planned' : 'open', reason: v?.skip_reason ?? null });
  }
  return out;
}
export const lateOf = (st) => st.shops.flatMap((s) => s.orders.filter((o) => o.delivery_date < st.today && isOpen(o)).map((o) => ({ shop: s, order: o, day: o.delivery_date, state: 'open' })));
export const openVisits = (st, shopId = null) => [...lateOf(st), ...routeOf(st, st.today).filter((x) => x.state === 'open')].filter((x) => shopId == null || x.shop.id === shopId);
// the shop's next order: without it a visit is neither finished nor called off
export const nextOrderOf = (shop, day) => shop?.orders.filter((o) => o.status === 'new' && o.delivery_date > day).sort((a, b) => a.delivery_date.localeCompare(b.delivery_date))[0] ?? null;
// how much of a product may be sold in this shop's visit: its own order's goods and the free ones
export const saleMax = (st, order, pid) => r3((st.free[pid] ?? 0) + (order?.status === 'loaded' ? order.lines.filter((l) => l.product_id === pid).reduce((a, l) => a + l.qty, 0) : 0));
export const priceOf = (shop, pid) => shop?.prices?.[pid] ?? shop?.last_sale?.[pid]?.price ?? null;

// ---------------------------------------------------------------- drafts of visits
export const draftKey = (shopId, day) => `${shopId}:${day}`;
export function saveDraft(key, patch) {
  const all = { ...get('drafts', {}) };
  if (patch === null) delete all[key]; else all[key] = { ...all[key], ...patch };
  put('drafts', all); changed();
}

// ---------------------------------------------------------------- the queue
const TO_COMPANY = ['cash', 'expense', 'back', 'profitTake'];
const WITH_UUID = ['visit', 'action', 'order', 'cash', 'expense', 'back', 'profitTake', 'shopAdd'];
// op: { kind, title, shopId, sum, method, path, body, ref, undo }
export function enqueue(op) {
  const id = newId(); const at = new Date().toISOString();
  const body = { ...op.body, ...(WITH_UUID.includes(op.kind) ? { uuid: op.body.uuid ?? id, at } : {}) };
  const shopId = op.shopId ?? op.body?.customerId ?? null;
  putQueue([...getQueue(), { ...op, id, at, body, st: 'wait', tries: 0, shopId, shop: op.shop ?? (shopId == null ? null : state().shop(shopId)?.name ?? null) }]);
  sync();
  return id;
}
// the earlier refused action this one waits for
export const heldBy = (queue, o) => {
  const i = queue.findIndex((x) => x.id === o.id);
  return queue.slice(0, i).find((e) => e.st === 'err' && ((e.shopId != null && e.shopId === o.shopId) || TO_COMPANY.includes(o.kind)));
};
// a shop added with no internet has a number of the phone until the server gives its own
function realId(v) { return typeof v === 'string' && v.startsWith('n:') ? get('ids', {})[v] ?? null : v; }
async function send(o) {
  const sid = realId(o.shopId);
  if (o.shopId != null && sid == null && o.kind !== 'shopAdd') { const e = new Error("Yangi do'kon hali qo'shilmagan"); e.status = 400; throw e; }
  const body = { ...o.body };
  if (body.customerId !== undefined) body.customerId = sid;
  return api.request(o.method, S + o.path.replace(':shop', sid), body, { timeoutMs: 25000, headers: { 'X-Op-Id': o.id } });
}

// read / "Hammasini o'qidim": kept on the phone and sent with the next sync
export function pushRead(ids) {
  const a = get('pushAck', { read: [], clear: 0 });
  put('pushAck', { ...a, read: [...new Set([...a.read, ...ids])].slice(-300) }); changed(); sync({ refresh: false });
}
export function pushClear() {
  const a = get('pushAck', { read: [], clear: 0 }); const top = Math.max(a.clear, ...state().push.map((x) => x.id));
  put('pushAck', { ...a, clear: top, clearSent: false }); changed(); sync({ refresh: false });
}
async function sendAck() {
  const a = get('pushAck', null); if (!a) return;
  const todo = a.read.filter((id) => !(a.sent ?? []).includes(id));
  if (todo.length) { await api.request('POST', `${S}/my/push/read`, { ids: todo }, { timeoutMs: 15000 }); put('pushAck', { ...get('pushAck', a), sent: [...(a.sent ?? []), ...todo].slice(-300) }); }
  if (a.clear && !a.clearSent) { await api.request('POST', `${S}/my/push/clear`, {}, { timeoutMs: 15000 }); put('pushAck', { ...get('pushAck', a), clearSent: true }); }
}

const noticeSubs = new Set();
export const onNotices = (fn) => { noticeSubs.add(fn); return () => noticeSubs.delete(fn); };
// the supervisor has no snapshot and no queue: a refresh asks the open screens' questions again
let stamp = 0; const isSup = () => !(api.getSession()?.user?.permissions ?? []).includes('sales.agent');
export const touch = () => { stamp += 1; changed(); };
// the supervisor's bell: what was read here goes first, then the messages; notify.js shows the new ones
let asking = null;
function supNews() {
  asking ??= (async () => {
    if (!api.getSession()) return;
    const who = uid();
    try {
      await sendAck();
      const r = await api.request('GET', `${S}/sup/push`, null, { timeoutMs: 15000 });
      if (!api.getSession() || uid() !== who || !r?.push) return;
      put('supPush', r.push); changed();
      noticeSubs.forEach((f) => f(r));
    } catch { /* asked again in half a minute */ }
  })().finally(() => { asking = null; });
  return asking;
}
// where a message leads: 'tasks', or one task ('task:12')
export const goOf = (go) => { const [n, id] = String(go).split(':'); return [n, id ? { taskId: Number(id) } : {}]; };
let running = null; let again = false;
// Sends what waits, one by one, then asks for the new state. Never two at the same time.
export function sync({ refresh = true } = {}) {
  if (isSup()) { if (refresh) touch(); return supNews(); }
  if (running) { again = again || refresh; return running; }
  running = (async () => {
    if (!api.getSession()) return;
    const who = uid();
    const same = () => api.getSession() && uid() === who;
    setNet({ syncing: true });
    try {
      for (let i = 0; i < 500; i += 1) {
        const q = getQueue(); const o = q.find((x) => ['wait', 'send'].includes(x.st) && !heldBy(q, x));
        if (!o) break;
        patchItem(o.id, { st: 'send', tries: o.tries + 1 });
        try {
          const answer = await send(o);
          if (!same()) return;
          if (o.kind === 'shopAdd' && answer?.id) put('ids', { ...get('ids', {}), [o.shopId]: answer.id });
          patchItem(o.id, { st: 'ok', err: null, okAt: new Date().toISOString(), settled: false, undo: null });
          setNet({ online: true });
        } catch (e) {
          if (!same()) return;
          if (e.offline) { patchItem(o.id, { st: 'wait' }); throw e; }
          if ([401, 408, 429].includes(e.status) || e.status >= 500) { patchItem(o.id, { st: 'wait' }); break; }
          if (e.status === 409) putQueue(getQueue().filter((x) => x.id !== o.id)); // removed on the phone before
          else patchItem(o.id, { st: 'err', err: e.message });
        }
      }
      sendMarks();
      try { await sendAck(); } catch (e) { if (e.offline) throw e; }
      if (!refresh && !getQueue().some((x) => x.st === 'ok' && !x.settled)) return;
      const snap = await api.request('GET', `${S}/my/sync`, null, { timeoutMs: 30000, headers: { 'X-Yaya-App': appHeader() } });
      if (!same() || !snap?.board) return;
      put('snap', snap);
      // every action answered before this question is in the answer
      const old = new Date(Date.now() - 2 * 864e5).toISOString();
      putQueue(getQueue().map((x) => (x.st === 'ok' && !x.settled ? { ...x, settled: true } : x)).filter((x) => x.st !== 'ok' || x.okAt > old));
      setNet({ online: true, error: null });
      noticeSubs.forEach((f) => f(snap));
    } catch (e) {
      setNet(e.offline ? { online: false } : { error: e.message });
    }
  })().finally(() => { running = null; setNet({ syncing: false }); if (again) { again = false; sync(); } });
  return running;
}
// the light question of every half a minute; the whole state only when there is news
let lastNotice = null;
export async function poll() {
  if (!api.getSession()) return;
  if (!net.online || getQueue().some((x) => ['wait', 'send'].includes(x.st) && !heldBy(getQueue(), x))) { sync(); return; }
  try {
    const { notices, push } = await api.request('GET', `${S}/my/notices`, null, { timeoutMs: 15000 });
    const k = `${notices.map((x) => x.id).join()}|${push ?? ''}`;
    if (k !== lastNotice) { lastNotice = k; sync(); }
  } catch (e) { if (e.offline) setNet({ online: false }); }
}

// ---------------------------------------------------------------- taking an action back
const broken = (st) => {
  const out = new Set();
  if (st.cash - st.held < -0.5) out.add('cash');
  if (st.left < -0.5 && st.takes.some((t) => t.item)) out.add('profit');
  for (const id of Object.keys(st.stock)) if (st.stock[id] - (st.out[id] ?? 0) < -0.0005) out.add(`s${id}`);
  for (const id of Object.keys(st.outExp)) if ((st.expired[id] ?? 0) - st.outExp[id] < -0.0005) out.add(`e${id}`);
  if (st.crates < st.cratesOut) out.add('crates');
  return out;
};
const BUSY = "Amal hozir yuborilmoqda. Bir ozdan keyin urinib ko'ring.";
// Removes an action that has not reached the server. 'gone' = removed, 'sent' = it had arrived.
export async function removeOp(id) {
  const q = getQueue(); const o = q.find((x) => x.id === id);
  if (!o || o.st === 'ok') return 'sent';
  if (o.st === 'send') throw new Error(BUSY);
  const rest = q.filter((x) => x.id !== id);
  if (o.kind === 'shopAdd' && rest.some((x) => x.shopId === o.shopId)) throw new Error("Bu do'konda boshqa amallar ham bor. Avval o'shalarni bekor qiling.");
  const was = broken(build(q)); const now = [...broken(build(rest))].filter((x) => !was.has(x));
  if (now.length) throw new Error(now[0] === 'cash' ? "Bu pul kassa topshirish, xarajat yoki foyda olishga ishlatilgan. Avval o'shani bekor qiling." : now[0] === 'profit' ? "Bu savdoning foydasi olingan. Avval foyda olishni bekor qiling." : "Bu mahsulot keyingi amallarda ishlatilgan. Avval o'shalarni bekor qiling.");
  // tried before and the answer was lost: only the server knows whether it arrived
  if (o.tries > 0 && o.st === 'wait') {
    patchItem(id, { st: 'hold' });
    let r;
    try { r = await api.request('POST', `${S}/my/ops/void`, { id }, { timeoutMs: 15000 }); } catch (e) {
      patchItem(id, { st: 'wait' });
      throw new Error(e.offline ? "Bu amal serverga yetib borgan bo'lishi mumkin. Internet kelganda bekor qilsa bo'ladi." : e.message);
    }
    if (r.busy) { patchItem(id, { st: 'wait' }); throw new Error(BUSY); }
    if (r.done) {
      if (o.kind === 'shopAdd' && r.answer?.id) put('ids', { ...get('ids', {}), [o.shopId]: r.answer.id });
      patchItem(id, { st: 'ok', okAt: new Date().toISOString(), settled: false, undo: null }); sync(); return 'sent';
    }
  }
  if (o.undo?.draft) saveDraft(o.undo.key, o.undo.draft);
  putQueue(getQueue().filter((x) => x.id !== id));
  sync({ refresh: false });
  return 'gone';
}
export const retryOp = (id) => { patchItem(id, { st: 'wait', err: null }); sync(); };
export const clearSent = () => putQueue(getQueue().filter((x) => x.st !== 'ok' || !x.settled));

// "Keldim": the moment goes at once, the place follows when the phone finds it (never waited for,
// never asked again when it is refused). Not an action of the queue: a mark never holds anything up.
// Without the internet it waits on the phone and goes before the next synchronisation.
export function markArrive(customerId, day, place) {
  const at = new Date().toISOString(); const id = realId(customerId); if (typeof id !== 'number') return;
  const k = `${id}:${day}`; const old = get('marks', {})[k];
  put('marks', { ...get('marks', {}), [k]: { customerId: id, day, at: old?.at ?? at, ...(place ? { lat: place.lat, lng: place.lng } : {}) } });
  sendMarks();
}
let marking = null;
function sendMarks() {
  marking ??= (async () => {
    for (let i = 0; i < 100; i += 1) {
      const [k, m] = Object.entries(get('marks', {}))[0] ?? []; if (!k) return;
      try { await api.request('POST', `${S}/my/arrive`, m, { timeoutMs: 15000 }); } catch (e) { if (e.offline || [401, 408, 429].includes(e.status) || e.status >= 500) return; }
      const now = get('marks', {}); if (JSON.stringify(now[k]) === JSON.stringify(m)) { delete now[k]; put('marks', now); }
    }
  })().finally(() => { marking = null; });
  return marking;
}

// Reads of reports and statements: the last answer is kept for when there is no internet.
export function useRemote(path) {
  const [r, set] = useState({ data: null, err: null, busy: true, old: false });
  const online = net.online; const asked = stamp;
  useEffect(() => {
    if (!path) { set({ data: null, err: null, busy: false, old: false }); return undefined; }
    let live = true;
    const key = `cache:ag:${uid()}:${path}`; const kept = store.getKv(key, null);
    set({ data: kept, err: null, busy: true, old: false });
    api.request('GET', S + path, null, { timeoutMs: 20000 }).then(
      (d) => { if (isSup()) setNet({ online: true }); store.setKv(key, d); if (live) set({ data: d, err: null, busy: false, old: false }); },
      (e) => { if (isSup() && e.offline) setNet({ online: false }); const gone = e.status && e.status !== 401; if (live) set({ data: gone && isSup() ? null : kept, err: kept && !(gone && isSup()) ? null : e.message, busy: false, old: !!kept && !(gone && isSup()) }); },
    );
    return () => { live = false; };
  }, [path, online, asked]);
  return r;
}

let started = false;
let supOn = false;
export function startSup() {
  sync();
  if (supOn) return; supOn = true;
  const active = () => AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
  NetInfo.addEventListener((s) => { if (isSup()) setNet({ online: !!s.isConnected && s.isInternetReachable !== false }); });
  AppState.addEventListener('change', (s) => { if (s === 'active' && isSup()) sync(); });
  setInterval(() => { if (active() && isSup() && api.getSession()) supNews(); }, 30000);
  setInterval(() => { if (active() && isSup() && api.getSession()) touch(); }, 60000);
}
export function start() {
  // the app was closed in the middle of sending: the same number goes again
  if (getQueue().some((x) => ['send', 'hold'].includes(x.st))) putQueue(getQueue().map((x) => (['send', 'hold'].includes(x.st) ? { ...x, st: 'wait' } : x)));
  changed(); sync();
  if (started) return;
  started = true;
  const active = () => AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
  NetInfo.addEventListener((s) => {
    const on = !!s.isConnected && s.isInternetReachable !== false;
    if (!on) setNet({ online: false }); else if (!net.online) sync();
  });
  AppState.addEventListener('change', (s) => { if (s === 'active') { changed(); sync(); } });
  setInterval(() => { if (active()) poll(); }, 30000);
  setInterval(() => { if (active()) { changed(); sync(); } }, 5 * 60000);
}
