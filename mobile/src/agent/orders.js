// Buyurtmalar (2026-12-22, konstruktor 35, 36, 38): every order of the agent with its state,
// a filter (state, delivery date, view), one order with its actions, and moving Yangi orders
// to another day (also from Marshrut).
// States: Yangi (before ICHRT: the agent changes, moves or cancels it), Tasdiqlanmagan (after
// ICHRT: only the storekeeper / leader changes and confirms it), Tasdiqlangan, Bekor qilingan.
import { useState } from 'react';
import { View } from 'react-native';
import { C } from '../ui';
import { enqueue, get, priceOf, put, r3, sumOf, useAgent } from './core';
import { Badge, Btn, Chips, Figure, Grid, HeadBtn, Icon, Muted, Row, Screen, ShopPhoto, Table, Total, Tx, Warn, askReason, pickDate, toast, useNav } from './kit';
import { Empty } from './forms';
import { addDays, dayName, dm, num, raw, som } from './t';

// ---------------------------------------------------------------- states
// the moment an order locks (ICHRT): the production day's start minus the lock hours, Tashkent time
export const lockOf = (st, day) => Date.parse(`${addDays(day, -(st.settings.plan_offset_days ?? 1))}T00:00:00+05:00`) - (st.settings.order_lock_hours ?? 2) * 3600e3;
export const lockText = (st, day) => { const d = new Date(lockOf(st, day) + 5 * 3600e3).toISOString(); return `${dm(d.slice(0, 10))} soat ${d.slice(11, 16)}`; };
export const stateOf = (st, o) => (o.status === 'cancelled' ? 'cancelled' : !['new', 'loaded'].includes(o.status) ? 'closed'
  : o.confirmed || o.status === 'loaded' ? 'confirmed' : Date.now() >= lockOf(st, o.delivery_date) ? 'plan' : 'new');
export const STATES = { new: ['Yangi', 'info'], plan: ['Tasdiqlanmagan', 'warn'], confirmed: ['Tasdiqlangan', 'ok'], cancelled: ['Bekor qilingan', 'err'], closed: ['Yetkazildi', 'mute'] };
// the first day a Yangi order may move to: tomorrow on, not locked yet
export function firstFree(st) { let d = addDays(st.today, 1); while (Date.now() >= lockOf(st, d)) d = addDays(d, 1); return d; }

// every order of mine from today on (and the cancelled ones of the last days)
export function allOrders(st) {
  const out = [];
  for (const s of st.shops) for (const o of s.orders) if (o.delivery_date >= st.today) out.push({ ...o, shop: s });
  for (const o of st.cancelled ?? []) if (!out.some((x) => x.id === o.id)) out.push({ ...o, shop: st.shop(o.customer_id) ?? { id: o.customer_id, name: o.shop } });
  return out.map((o) => ({ ...o, state: stateOf(st, o), sum: sumOf(o.lines.map((l) => ({ qty: l.qty, price: priceOf(o.shop, l.product_id) ?? l.price }))) }));
}
// konstruktor 17 / 18 / 9.7 / 9.8: a shop with an order still on the route (from today on, not
// delivered, not cancelled) is worked with there; an ordinary order or return is not written
export const blockingOrder = (st, shopId) => (shopId == null ? null : allOrders(st).filter((o) => o.shop?.id === shopId && ['new', 'plan', 'confirmed'].includes(o.state)).sort((a, b) => a.delivery_date.localeCompare(b.delivery_date))[0] ?? null);
export const BLOCK_TEXT = "Bu do'kon uchun allaqachon marshrut ochilgan, iltimos amalni o'sha yerda davom ettiring yoki marshrutdagi buyurtmani bekor qiling";
export const orderKey = (o) => (o.id != null ? `i${o.id}` : `u${o.uuid}`);
export const findOrder = (st, key) => allOrders(st).find((o) => orderKey(o) === key) ?? null;

// ---------------------------------------------------------------- moving to another day
export function moveOrders(st, list, done) {
  const ok = list.filter((o) => stateOf(st, o) === 'new');
  if (!ok.length) { toast("Faqat Yangi buyurtmalarni boshqa kunga o'tkazish mumkin"); return; }
  const min = firstFree(st);
  pickDate({ title: "Qaysi kunga o'tkazilsin?", value: min, min, onPick: (day) => {
    const busy = ok.find((o) => o.shop.orders.some((x) => x !== o && x.delivery_date === day && x.status !== 'cancelled' && orderKey(x) !== orderKey(o)));
    if (busy) { toast(`${busy.shop.name}: ${dm(day)} kuniga buyurtmasi bor`); return; }
    const unsent = ok.filter((o) => o.id == null);
    if (unsent.length) { toast('Buyurtma hali yuborilmagan. Internet kelgach qayta urinib ko\'ring'); return; }
    enqueue({ kind: 'orderMove', title: `${ok.length} ta buyurtma ${dm(day)} ga o'tkazildi`, method: 'POST', path: '/orders/move', body: { ids: ok.map((o) => o.id), day }, ref: { ids: ok.map((o) => o.id), day } });
    toast(`${ok.length} ta buyurtma ${dayName(day)} ga o'tkazildi`); done?.(day);
  } });
}

// ---------------------------------------------------------------- the filter
const DEF = { state: 'all', when: 'all', from: null, to: null, view: 'orders' };
const filterOf = () => ({ ...DEF, ...get('ordersFilter', {}) });
const WHEN = [['today', 'Bugun'], ['tomorrow', 'Ertaga'], ['3', 'Keyingi 3 kun'], ['7', 'Keyingi 1 hafta'], ['range', 'Davrni tanlash']];
const STATE_F = [['all', 'Hammasi'], ['confirmed', 'Tasdiqlangan'], ['plan', 'Tasdiqlanmagan'], ['new', 'Yangi'], ['cancelled', 'Bekor qilingan']];
const VIEW = [['orders', 'Buyurtmalar'], ['shops', "Do'konlar bo'yicha"], ['products', "Mahsulotlar bo'yicha"]];
const span = (st, f) => {
  const t = st.today;
  return { all: [null, null], today: [t, t], tomorrow: [addDays(t, 1), addDays(t, 1)], 3: [t, addDays(t, 2)], 7: [t, addDays(t, 6)], range: [f.from, f.to] }[f.when] ?? [null, null];
};
const isOn = (f) => f.state !== 'all' || f.when !== 'all';
const said = (st, f) => {
  const [a, b] = span(st, f);
  const when = f.when === 'range' && a ? (a === b ? dm(a) : `${dm(a)} – ${dm(b)}`) : WHEN.find((x) => x[0] === f.when)?.[1];
  return [STATE_F.find((x) => x[0] === f.state)[1], f.when !== 'all' ? when : 'Barcha sanalar', VIEW.find((x) => x[0] === f.view)[1]].join(' · ');
};

export function OrdersFilter() {
  const st = useAgent(); const nav = useNav();
  const [f, setF] = useState(filterOf);
  const set = (p) => setF({ ...f, ...p });
  const [a, b] = span(st, f);
  const pick = (which) => pickDate({ title: which === 'from' ? 'Qaysi kundan' : 'Qaysi kungacha', value: (which === 'from' ? f.from : f.to) ?? st.today, onPick: (d) => {
    if (which === 'from') set({ when: 'range', from: d, to: f.to && f.to >= d ? f.to : d }); else set({ when: 'range', to: d, from: f.from && f.from <= d ? f.from : d });
  } });
  return (
    <Screen title="Filtr" foot={<View style={{ flexDirection: 'row', gap: 8 }}>
      <Btn kind="ghost" half label="Tozalash" onPress={() => setF({ ...DEF })} />
      <Btn half label="Ko'rsatish" icon="check" onPress={() => { put('ordersFilter', f); nav.back(); }} />
    </View>}>
      <Tx bold="800">Holati</Tx>
      <Chips options={STATE_F} value={f.state} onChange={(k) => set({ state: k })} />
      <Tx bold="800">Yetkazish sanasi</Tx>
      <Chips options={WHEN} value={f.when} onChange={(k) => (k === f.when ? set({ when: 'all', from: null, to: null }) : k === 'range' ? pick('from') : set({ when: k, from: null, to: null }))} />
      {f.when === 'range' ? <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}><Row icon="calendar" label={a ? dm(a) : '—'} sub="Qaysi kundan" onPress={() => pick('from')} /></View>
        <View style={{ flex: 1 }}><Row icon="calendar" label={b ? dm(b) : '—'} sub="Qaysi kungacha" onPress={() => pick('to')} /></View>
      </View> : null}
      <Tx bold="800">Ko'rinish</Tx>
      <Chips options={VIEW} value={f.view} onChange={(k) => set({ view: k })} />
    </Screen>
  );
}

// ---------------------------------------------------------------- Buyurtmalar (35)
const Pencil = () => <View accessibilityLabel="Ombor o'zgartirgan" style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: C.warnSoft, alignItems: 'center', justifyContent: 'center' }}><Icon n="pencil" size={15} color={C.warn} /></View>;
export function OrderRow({ o, onPress, sel }) {
  const [t, tone] = STATES[o.state];
  return (
    <Row left={<ShopPhoto shop={o.shop} size={42} />} label={raw(o.shop.name)} sub={`${dayName(o.delivery_date)} · ${o.lines.length} xil mahsulot`} right={som(o.sum)} onPress={onPress}
      tone={sel ? 'ok' : undefined}
      badge={<View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>{o.changes ? <Pencil /> : null}<Badge text={t} tone={tone} /></View>} />
  );
}
export function Orders() {
  const st = useAgent(); const nav = useNav();
  const f = filterOf(); const [a, b] = span(st, f);
  const list = allOrders(st).filter((o) => (f.state === 'all' || o.state === f.state) && (!a || o.delivery_date >= a) && (!b || o.delivery_date <= b))
    .sort((x, y) => x.delivery_date.localeCompare(y.delivery_date) || x.shop.name.localeCompare(y.shop.name));
  const live = list.filter((o) => o.state !== 'cancelled');
  const total = sumOf(live.map((o) => ({ qty: 1, price: o.sum })));
  const filt = (
    <View>
      <HeadBtn icon="filter" label="Filtr" onPress={() => nav.go('ordersFilter')} />
      {isOn(f) ? <View style={{ position: 'absolute', top: 4, right: 4, width: 10, height: 10, borderRadius: 5, backgroundColor: '#FF7A1A' }} /> : null}
    </View>
  );
  let body;
  if (!list.length) body = <Empty icon="checklist" text="Bu filtrda buyurtma yo'q" />;
  else if (f.view === 'shops') {
    const by = new Map();
    for (const o of live) { const x = by.get(o.shop.id) ?? { shop: o.shop, n: 0, sum: 0, days: [] }; x.n += 1; x.sum += o.sum; x.days.push(o.delivery_date); by.set(o.shop.id, x); }
    body = [...by.values()].sort((x, y) => y.sum - x.sum).map((x) => <Row key={x.shop.id} left={<ShopPhoto shop={x.shop} size={42} />} label={raw(x.shop.name)} sub={`${x.n} ta buyurtma · ${x.days.map(dm).join(', ')}`} right={som(x.sum)} onPress={() => nav.go('shop', { shopId: x.shop.id })} />);
  } else if (f.view === 'products') {
    const by = new Map();
    for (const o of live) for (const l of o.lines) { const x = by.get(l.product_id) ?? { q: 0, sum: 0 }; x.q = r3(x.q + l.qty); x.sum += l.qty * (priceOf(o.shop, l.product_id) ?? l.price ?? 0); by.set(l.product_id, x); }
    body = <Table title="Mahsulotlar bo'yicha" head={['Mahsulot', 'Soni', 'Summa']} rows={[...by.entries()].sort((x, y) => y[1].sum - x[1].sum).map(([id, x]) => [raw(st.product[id]?.name ?? ''), num(x.q), som(x.sum)])} />;
  } else body = list.map((o) => <OrderRow key={orderKey(o)} o={o} onPress={() => nav.go('orderView', { okey: orderKey(o) })} />);
  return (
    <Screen title="Buyurtmalar" right={filt}>
      <Muted>{said(st, f)}</Muted>
      <Grid>
        <Figure label="Jami summa" value={som(total)} />
        <Figure label="Buyurtmalar soni" value={String(live.length)} />
      </Grid>
      {body}
    </Screen>
  );
}

// ---------------------------------------------------------------- one order (36)
export function OrderView({ okey }) {
  const st = useAgent(); const nav = useNav();
  const o = findOrder(st, okey);
  if (!o) return <Screen title="Buyurtma"><Empty icon="checklist" text="Bu buyurtma endi ro'yxatda yo'q" /></Screen>;
  const [t, tone] = STATES[o.state];
  const price = (id) => priceOf(o.shop, id) ?? o.lines.find((l) => l.product_id === id)?.price ?? 0;
  const ch = o.changes;
  const rows = ch
    ? [...new Set([...o.lines.map((l) => l.product_id), ...ch.map((c) => c.product_id)])].map((id) => {
      const c = ch.find((x) => x.product_id === id); const now = o.lines.find((l) => l.product_id === id)?.qty ?? 0;
      return [raw(st.product[id]?.name ?? c?.product ?? ''), num(c ? c.was : now), num(now), som(now * price(id))];
    })
    : o.lines.map((l) => [raw(st.product[l.product_id]?.name ?? l.product ?? ''), num(l.qty), som(l.qty * price(l.product_id))]);
  const cancel = () => askReason('Buyurtma bekor qilinsinmi?', `${raw(o.shop.name)}, ${dayName(o.delivery_date)}, ${som(o.sum)} so'm`, ["Do'kon so'radi", 'Xato yozilgan', 'Boshqa sabab'], (reason) => {
    if (o.id == null) { toast('Buyurtma hali yuborilmagan'); return; }
    enqueue({ kind: 'orderCancel', title: 'Buyurtma bekor qilindi', shopId: o.shop.id, shop: o.shop.name, sum: o.sum, method: 'POST', path: `/orders/${o.id}/cancel`, body: { reason }, ref: { id: o.id } });
    toast('Buyurtma bekor qilindi'); nav.back();
  });
  return (
    <Screen title="Buyurtma" right={null}>
      <Row left={<ShopPhoto shop={o.shop} size={42} />} label={raw(o.shop.name)} onPress={o.shop.orders ? () => nav.go('shop', { shopId: o.shop.id }) : undefined} />
      <Grid>
        <Figure label="Holati" value={t} color={tone === 'ok' ? C.ok : tone === 'warn' ? C.warn : tone === 'err' ? C.err : C.accent} />
        <Figure label="Yetkazish sanasi" value={dm(o.delivery_date)} />
      </Grid>
      {o.state === 'new' ? <Muted>{`${lockText(st, o.delivery_date)} gacha o'zgartirish mumkin. Keyin buyurtmani faqat ombor o'zgartiradi va tasdiqlaydi.`}</Muted> : null}
      {o.state === 'plan' ? <Warn icon="clock" text="O'zgartirish muddati o'tgan. Endi buyurtmani faqat ombor o'zgartiradi va tasdiqlaydi." /> : null}
      {ch ? <Warn icon="pencil" text={`Omborchi o'zgartir${o.state === 'confirmed' ? 'ib tasdiqla' : ''}di: ${ch.map((c) => `${raw(c.product)} ${num(c.was)} → ${num(c.now)}`).join(', ')}`} /> : null}
      <Table title="Mahsulotlar" head={ch ? ['Mahsulot', 'Siz', 'Tasdiq', 'Summa'] : ['Mahsulot', 'Soni', 'Summa']} rows={rows} />
      <Total icon="checklist" label="Jami buyurtma" qty={r3(o.lines.reduce((x, l) => x + l.qty, 0))} sum={o.sum} />
      {o.state === 'new' ? <>
        {st.perms.order_edit ? <Btn kind="ghost" icon="pencil" label="O'zgartirish" onPress={() => nav.go('order', { shopId: o.shop.id, order: o, fixed: true })} /> : null}
        {st.perms.order_edit ? <Btn kind="ghost" icon="calendar" label="Boshqa kunga o'tkazish" onPress={() => moveOrders(st, [o], () => nav.back())} /> : null}
        {st.perms.order_cancel ? <Btn kind="ghost" icon="x" label="Bekor qilish" onPress={cancel} /> : null}
      </> : null}
    </Screen>
  );
}
