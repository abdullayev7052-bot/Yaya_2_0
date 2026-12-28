// The supervisor's part of the Yaya Agent app (2026-12-28): all agents and all shops, only to look
// at, besides the shops' data, new shops and tasks. Everything is asked of the server (/sup/*) and
// the last answer is kept for when there is no internet; what is written needs the internet.
// Nothing is sold, taken back or paid here, and an agent's own profit is never shown.
import { useState } from 'react';
import { Image, Pressable, View } from 'react-native';
import Constants from 'expo-constants';
import * as api from '../api';
import { getOnce } from '../geo';
import { C } from '../ui';
import { newId, sumOf, touch, useAgent, useRemote } from './core';
import { Badge, Bell, Btn, Chips, DayBar, Field, Figure, Grid, HeadBtn, Icon, Muted, Period, Photo, ProductInput, Row, Screen, Search, ShopPhoto, Table, Title, Total, Tx, Warn, ask, box, choose, pickDate, toast, useNav } from './kit';
import { Empty } from './forms';
import { InvView } from './inv';
import { call, ordered, wayTo } from './main';
import { AppVersion, OLD, Sorter } from './more';
import { pickPhoto } from './photo';
import { addDays, dayName, dayOf, digits, dm, found, hm, num, raw, resetSettings, setSettings, settings, signed, som, tel, unitOf } from './t';

const S = '/api/erp/sales/sup';
const can = (k) => (api.getSession()?.user?.permissions ?? []).includes(k);
const post = (path, body, method = 'POST') => api.request(method, S + path, body, { timeoutMs: 25000 }).then((r) => { touch(); return r; });
const no = (e) => toast(e.offline ? "Internet yo'q. Saqlash uchun internet kerak." : e.message);
const at = (iso) => (iso ? `${dayOf(Date.parse(iso)) === dayOf() ? 'Bugun' : dm(dayOf(Date.parse(iso)))}, ${hm(iso)}` : null);
const weekOf = (d) => addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));

// what every screen of a remote answer shows: old, refused, still coming
function Net({ r }) {
  return <>
    {r.old ? <Warn icon="wifi-off" text={OLD} /> : null}{r.err ? <Warn tone="err" text={r.err} /> : null}
    {!r.data && r.busy ? <Muted>Yuklanmoqda…</Muted> : null}
  </>;
}
const More = ({ list, step = 60, children }) => {
  const [n, setN] = useState(step);
  return <>{list.slice(0, n).map(children)}{list.length > n ? <Btn kind="ghost" label={`Yana ${list.length - n} ta`} onPress={() => setN(n + step)} /> : null}</>;
};
// a value that is chosen from a list and can be cleared
const Pick = ({ icon, label, on, onPress, onClear }) => <Row icon={icon} tone={on ? 'ok' : undefined} label={label} onPress={onPress}
  badge={on && onClear ? <Pressable onPress={onClear} hitSlop={12} accessibilityLabel="Filtrni olib tashlash"><Icon n="x" size={20} color={C.muted} /></Pressable> : null} />;
const agentPhoto = (a, size = 42) => <Photo photo={a?.photo} size={size}><Icon n="user-circle" /></Photo>;
export const chooseAgent = (rows, fn) => choose({ title: 'Agentni tanlang', items: (rows ?? []).map((a) => ({ key: a.id, label: a.name, left: agentPhoto(a, 38) })), fn, empty: "Agent yo'q" });
export const chooseShop = (rows, fn) => choose({ title: "Do'konni tanlang", search: "Do'kon nomini qidirish", items: (rows ?? []).map((s) => ({ key: s.id, label: s.name, sub: raw([s.agent, s.address ?? s.region].filter(Boolean).join(' · ')), left: <ShopPhoto shop={s} size={38} /> })), fn, empty: "Do'kon yo'q" });
const useAgents = () => useRemote('/sup/agents');
const useShops = () => useRemote('/sup/shops');

// ---------------------------------------------------------------- Bugun
const PB = { start: 'user-circle', late: 'truck-delivery', far: 'map-pin', visit: 'calendar', debt: 'coin', data: 'info-circle', task: 'checklist' };
export function Home() {
  useAgent(); const nav = useNav(); const r = useRemote('/sup/home'); const d = r.data; const x = (v) => (d ? v : '…'); const t = dayOf();
  return (
    <Screen title="Bugun" back={false} right={<Bell />}>
      <Net r={r} />
      <Grid>
        <Figure label="Bugungi savdo" value={x(som(d?.sale))} onPress={() => nav.go('report')} />
        <Figure label="Buyurtma yetkazildi" value={x(`${d?.done} / ${d?.orders}`)} onPress={() => nav.go('orders', { from: t, to: t })} />
        <Figure label="Ish boshlagan agentlar" value={x(`${d?.started} / ${d?.agents}`)} onPress={() => nav.tab('agents')} />
        <Figure label="Do'konlar qarzi" value={x(som(d?.debt))} onPress={() => nav.tab('shops', { state: 'debt' })} />
      </Grid>
      <Row icon="checklist" label="Buyurtmalar" sub="Hamma agentlarning buyurtmalari" onPress={() => nav.go('orders')} />
      {d?.problems.map((p) => <Row key={p.key} icon={PB[p.key]} label={p.label} badge={<Badge text={String(p.n)} tone={p.n ? 'err' : 'ok'} />} onPress={() => nav.go(p.key === 'data' ? 'data' : 'problem', { pkey: p.key })} />)}
    </Screen>
  );
}
export function Problem({ pkey }) {
  useAgent(); const nav = useNav(); const r = useRemote(`/sup/problem/${pkey}`); const d = r.data;
  const open = (x) => (x.kind === 'agent' ? nav.go('agent', { agentId: x.id }) : x.kind === 'order' ? nav.go('order', { orderId: x.id }) : x.kind === 'task' ? nav.go('task', { taskId: x.id }) : nav.go('shop', { shopId: x.id }));
  return (
    <Screen title={d?.label ?? '…'}>
      <Net r={r} />
      {d ? <Muted>{`${d.rows.length} ta`}</Muted> : null}
      <More list={d?.rows ?? []}>{(x) => <Row key={`${x.kind}${x.id}`} icon={{ agent: 'user-circle', order: 'checklist', task: 'checklist' }[x.kind] ?? 'building-store'} label={raw(x.name)}
        sub={[x.kind !== 'agent' && x.agent && raw(x.agent), x.shop && raw(x.shop), x.at && hm(x.at), x.why].filter(Boolean).join(' · ')} onPress={() => open(x)} />}</More>
      {d && !d.rows.length ? <Empty icon="check" text="Muammo yo'q" /> : null}
    </Screen>
  );
}

// ---------------------------------------------------------------- Agentlar
export function Agents() {
  useAgent(); const nav = useNav(); const r = useAgents(); const [q, setQ] = useState(''); const rows = (r.data?.rows ?? []).filter((a) => found(a.name, q));
  return (
    <Screen title="Agentlar" back={false}>
      {(r.data?.rows.length ?? 0) > 7 ? <Search value={q} onChange={setQ} placeholder="Agent qidirish" /> : null}
      <Net r={r} />
      {rows.map((a) => (
        <Row key={a.id} left={agentPhoto(a)} label={raw(a.name)} sub={a.started_at ? `Yuklama olgan: ${hm(a.started_at)}` : a.load_waiting ? 'Yuklama yuborilgan, qabul qilmagan' : a.orders ? 'Hali yuklama olmagan' : "Bugunga buyurtma yo'q"}
          badge={<View style={{ alignItems: 'flex-end' }}><Tx bold="700">{som(a.sale)}</Tx><Tx size={13} bold="700" color={!a.orders ? C.muted : a.done === a.orders ? C.ok : C.warn}>{`${a.done} / ${a.orders}`}</Tx></View>} onPress={() => nav.go('agent', { agentId: a.id })} />
      ))}
      {r.data ? <Muted>{"O'ngda bugungi savdosi, tagida bugungi buyurtmalardan nechtasi yetkazilgani."}</Muted> : null}
      {r.data && !rows.length ? <Empty icon="user-circle" text="Agent yo'q" /> : null}
    </Screen>
  );
}
export function Agent({ agentId }) {
  const st = useAgent(); const nav = useNav(); const [k, setK] = useState('d');
  const from = { d: st.today, w: weekOf(st.today), m: `${st.today.slice(0, 7)}-01` }[k];
  const r = useRemote(`/sup/agents/${agentId}?from=${from}&to=${st.today}`); const d = r.data; const x = (v) => (d ? v : '…'); const p = { agentId };
  return (
    <Screen title={raw(d?.agent.name) || '…'} right={d?.agent.phone ? <HeadBtn icon="phone" label="Qo'ng'iroq" onPress={() => call(d.agent.phone)} /> : null}>
      <Net r={r} />
      {d ? <Muted>{[d.vehicle && raw(d.vehicle), d.started_at ? `Bugun yuklama olgan: ${hm(d.started_at)}` : d.load_waiting ? 'Yuklama yuborilgan, qabul qilmagan' : 'Bugun yuklama olmagan'].filter(Boolean).join(' · ')}</Muted> : null}
      <Chips options={[['d', 'Bugun'], ['w', 'Shu hafta'], ['m', 'Shu oy']]} value={k} onChange={setK} />
      <Grid>
        <Figure label="Savdosi" value={x(som(d?.sale))} onPress={() => nav.go('report', { agentId })} />
        <Figure label="O'z vaqtida yetkazdi" value={x(d?.orders ? `${Math.round((d.on_time / d.orders) * 100)}%` : '—')} />
        <Figure label="Yetkazilgani" value={x(`${d?.done} / ${d?.orders}`)} onPress={() => nav.go('orders', { agentId, from, to: st.today })} />
        <Figure label="Kompaniyaga to'ladi" value={x(som(d?.paid))} onPress={() => nav.go('pays', { ...p, from })} />
        <Figure label={d?.debt < 0 ? 'Kompaniyadan haqi' : 'Kompaniyaga qarzi'} value={x(som(Math.abs(d?.debt ?? 0)))} onPress={() => nav.go('agentStatement', p)} />
        <Figure label="Do'konlari qarzi" value={x(som(d?.shops_debt))} onPress={() => nav.go('shopList', { agentId, state: 'debt' })} />
      </Grid>
      <Row icon="history" label="Oxirgi amallari" sub="Sotuv, buyurtma, to'lov, qaytarish" onPress={() => nav.go('actions', p)} />
      <Row icon="clock" label="Harakatlar tarixi" sub="Kun bo'yi nima qilgani, vaqti bilan" onPress={() => nav.go('timeline', p)} />
      <Row icon="route" label="Bugungi marshrut" onPress={() => nav.go('route', p)} />
      <Row icon="checklist" label="Buyurtmalar" onPress={() => nav.go('orders', p)} />
      <Row icon="box" label="Mahsulot harakati" onPress={() => nav.go('goods', p)} />
      <Row icon="cash" label="Kompaniyaga to'lovlari" onPress={() => nav.go('pays', p)} />
      <Row icon="file-invoice" label="Akt sverka" onPress={() => nav.go('agentStatement', p)} />
      <Row icon="building-store" label={`Do'konlari${d ? ` (${d.shops})` : ''}`} onPress={() => nav.go('shopList', p)} />
      <Row icon="checklist" label="Vazifalari" badge={d?.tasks ? <Badge text={`${d.tasks} ta ochiq`} tone="info" /> : null} onPress={() => nav.go('taskList', p)} />
      {can('sup.task') ? <Btn icon="plus" label="Vazifa berish" onPress={() => nav.go('taskNew', p)} /> : null}
    </Screen>
  );
}
const VS = { done: ['Yakunlandi', 'ok'], skipped: ['Borilmadi', 'err'], here: ["Do'konda", 'info'] };
export function RouteDay({ agentId }) {
  const st = useAgent(); const nav = useNav(); const [day, setDay] = useState(st.today);
  const r = useRemote(`/sup/agents/${agentId}/route?day=${day}`); const d = r.data;
  return (
    <Screen title="Marshrut">
      {d ? <Muted>{raw(d.agent.name)}</Muted> : null}
      <DayBar value={day} title="Kun" onChange={setDay} /><Net r={r} />
      {d?.rows.map((x) => { const [b, tone] = VS[x.state] ?? [ST[x.order_state][0], ST[x.order_state][1]]; return (
        <Row key={x.order_id} icon="building-store" label={raw(x.shop)} badge={<Badge text={b} tone={tone} />} tone={x.far ? 'err' : undefined} onPress={() => nav.go('order', { orderId: x.order_id })}
          sub={[x.start_at && `Keldi ${hm(x.start_at)}`, x.done_at && `yakunladi ${hm(x.done_at)}`, x.sale != null && `sotuv ${som(x.sale)}`, x.skip_reason && `sababi: ${raw(x.skip_reason)}`, x.far && `do'kondan ${num(x.far)} m uzoqda bosilgan`].filter(Boolean).join(' · ') || 'Hali borilmagan'} />); })}
      {d && !d.rows.length ? <Empty icon="route" text="Bu kunga buyurtma yo'q" /> : null}
    </Screen>
  );
}

// ---------------------------------------------------------------- Harakatlar tarixi
const INK = { ok: 'ok', warn: 'warn', err: 'err' };
const said = (v) => (/^\d{4}-\d\d-\d\dT/.test(String(v)) ? at(v) : raw(v));
export function Timeline({ agentId }) {
  const st = useAgent(); const nav = useNav(); const [day, setDay] = useState(st.today);
  const r = useRemote(`/sup/agents/${agentId}/timeline?day=${day}`); const d = r.data;
  return (
    <Screen title="Harakatlar tarixi" foot={can('sup.task') ? <Btn kind="ghost" icon="plus" label="Vazifa berish" onPress={() => nav.go('taskNew', { agentId })} /> : null}>
      {d ? <Muted>{raw(d.agent.name)}</Muted> : null}
      <DayBar value={day} max={st.today} title="Kun" onChange={setDay} /><Net r={r} />
      {d?.rows.length ? <View style={[box, { paddingHorizontal: 12, paddingVertical: 4 }]}>
        {d.rows.map((x, i) => (
          <Pressable key={x.key} onPress={() => nav.go('event', { row: x, agentId, agent: d.agent.name })} accessibilityRole="button" style={({ pressed }) => [{ flexDirection: 'row', gap: 10, minHeight: 56 }, pressed && { opacity: 0.6 }]}>
            <Tx bold="700" size={14} grow={0.4} style={{ width: 46, paddingTop: 11 }}>{hm(x.at)}</Tx>
            <View style={{ alignItems: 'center', width: 30 }}>
              <View style={{ width: 2, height: 8, backgroundColor: i ? C.line : 'transparent' }} />
              <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: C[`${INK[x.tone] ?? 'accent'}Soft`] }}><Icon n={x.icon} size={16} color={C[INK[x.tone] ?? 'accent']} /></View>
              <View style={{ width: 2, flex: 1, backgroundColor: i < d.rows.length - 1 ? C.line : 'transparent' }} />
            </View>
            <View style={{ flex: 1, paddingVertical: 10 }}><Tx bold="600">{x.shop && !x.title.startsWith(x.shop) ? x.title : raw(x.title)}</Tx>{x.text ? <Tx size={13} color={x.tone === 'err' ? C.err : C.muted}>{raw(x.text)}</Tx> : null}</View>
            <View style={{ justifyContent: 'center' }}><Icon n="chevron-right" size={18} color={C.placeholder} /></View>
          </Pressable>
        ))}
      </View> : null}
      {d && !d.rows.length ? <Empty icon="clock" text="Bu kunda harakat yo'q" /> : null}
      {d?.left.length ? <><Title>{`Hali borilmagan: ${d.left.length} ta`}</Title>{d.left.map((x) => <Row key={x.order_id} icon="building-store" label={raw(x.shop)} onPress={() => nav.go('order', { orderId: x.order_id })} />)}</> : null}
      <Muted>Sotuv, qaytarish, to'lov va buyurtmalar "Oxirgi amallari"da.</Muted>
    </Screen>
  );
}
export function Event({ row, agentId, agent }) {
  const nav = useNav();
  return (
    <Screen title={raw(row.title)}>
      <Row icon="user-circle" label={raw(agent)} sub={at(row.at)} onPress={() => nav.go('agent', { agentId })} />
      {row.text ? <Warn tone={row.tone ?? 'info'} icon={row.icon} text={raw(row.text)} /> : null}
      {row.info.length ? <Lines rows={row.info.map(([l, v]) => [l, said(v)])} /> : null}
      {row.goods ? <Row icon="box" label="Mahsulotlar" sub={`${row.goods.n} xil, ${num(row.goods.qty)} ta`} onPress={() => nav.go('eventGoods', { title: row.title, at: row.at, goods: row.goods })} /> : null}
      {row.shop_id ? <Row icon="building-store" label={row.shop ? raw(row.shop) : "Do'kon kartasi"} sub={row.shop ? "Do'kon kartasi" : null} onPress={() => nav.go('shop', { shopId: row.shop_id })} /> : null}
      {can('sup.task') ? <Btn icon="plus" label="Shu bo'yicha vazifa berish" onPress={() => nav.go('taskNew', { agentId, shopId: row.shop_id })} /> : null}
    </Screen>
  );
}
// the goods of a load (Band / Yangi / Jami), a return or a write-off
export function EventGoods({ title, at: when, goods }) {
  return (
    <Screen title="Mahsulotlar">
      <Muted>{`${raw(title)} · ${at(when)}`}</Muted>
      <Table head={goods.head} rows={goods.rows.map((r) => r.map((v, i) => (i ? num(v) : raw(v))))} />
      <Muted>{`Jami ${goods.n} xil, ${num(goods.qty)} ta`}</Muted>
    </Screen>
  );
}
const Lines = ({ rows }) => <View style={[box, { padding: 12, gap: 8 }]}>{rows.filter((r) => r && r[1] != null && r[1] !== '').map(([l, v, color]) => <View key={l} style={{ flexDirection: 'row', gap: 12 }}><Tx color={C.muted} style={{ flex: 1 }}>{l}</Tx><Tx bold="600" color={color} style={{ flex: 1.3, textAlign: 'right' }}>{v}</Tx></View>)}</View>;

// ---------------------------------------------------------------- Oxirgi amallari (an agent's or a shop's)
const KIND = { sale: ['Sotuv', 'shopping-cart'], return: ['Qaytarish', 'receipt-refund'], payment: ["To'lov", 'coin'], order: ['Buyurtma', 'checklist'] };
const rowsOf = (list) => list.flatMap((x) => (x.kind !== 'visit' ? [{ ...x, key: `${x.kind[0]}${x.id}` }] : (x.docs ?? []).map((d) => ({ ...d, key: `d${d.id}`, at: x.at, visit: true }))));
export function Actions({ agentId, shopId, title }) {
  const st = useAgent(); const nav = useNav(); const [k, setK] = useState('all'); const [p, setP] = useState([addDays(st.today, -6), st.today]);
  const r = useRemote(`/sup/actions?${agentId ? `agentId=${agentId}` : `shopId=${shopId}`}&from=${p[0]}&to=${p[1]}`);
  const rows = rowsOf(r.data?.rows ?? []).filter((x) => k === 'all' || x.kind === k); const sum = rows.filter((x) => x.status !== 'cancelled').reduce((a, x) => a + (x.sum ?? 0), 0);
  return (
    <Screen title={title ?? 'Oxirgi amallari'}>
      <Period from={p[0]} to={p[1]} onChange={(a, b) => setP([a, b])} />
      <Chips options={[['all', 'Hammasi'], ...Object.entries(KIND).map(([key, [l]]) => [key, l])]} value={k} onChange={setK} />
      <Net r={r} />
      {r.data && k !== 'all' && k !== 'order' ? <Figure wide label={`${rows.length} ta, jami`} value={som(sum)} /> : null}
      <More list={rows}>{(x) => <Row key={x.key} icon={KIND[x.kind][1]} label={KIND[x.kind][0]} sub={`${raw(x.shop)} · ${at(x.at)}`} right={x.sum != null ? som(x.sum) : null}
        badge={x.status === 'cancelled' ? <Badge text="Bekor qilingan" tone="err" /> : null} onPress={() => (x.kind === 'order' ? nav.go('order', { orderId: x.id }) : nav.go('action', { row: x }))} />}</More>
      {r.data && !rows.length ? <Empty icon="history" text="Bu davrda amal yo'q" /> : null}
    </Screen>
  );
}
export function Action({ row: x }) {
  const nav = useNav(); const pay = x.payment;
  return (
    <Screen title={KIND[x.kind][0]}>
      <Row icon="building-store" label={raw(x.shop)} sub={`${at(x.at)}${x.number ? ` · №${x.number}` : ''}`} onPress={x.customer_id ? () => nav.go('shop', { shopId: x.customer_id }) : undefined} />
      {x.status === 'cancelled' ? <Warn tone="err" icon="x" text={`Bekor qilingan${x.cancel_reason ? `: ${raw(x.cancel_reason)}` : ''}`} /> : null}
      {x.lines?.length ? <Goods lines={x.lines} /> : null}
      <Lines rows={[x.agent && ['Agent', raw(x.agent)], ['Jami summa', `${som(x.sum)} so'm`, C.accent], ...[['cash', 'Naqd'], ['card', 'Karta'], ['bank', 'Bank']].map(([k, l]) => pay?.[k] > 0 && [l, som(pay[k])]), x.visit && ['Qanday', 'Tashrifda'],
        x.debt_before != null && ['Oldingi qarz', som(x.debt_before)], x.debt_after != null && ['Keyingi qarz', som(x.debt_after)], x.note && ['Izoh', raw(x.note)]]} />
    </Screen>
  );
}
const Goods = ({ lines, title = 'Mahsulotlar' }) => <Table title={title} head={['Mahsulot', 'Soni', 'Narxi', 'Summa']} rows={lines.map((l) => [raw(l.product), `${num(l.qty)}${l.unit && l.unit !== 'dona' ? ` ${l.unit}` : ''}`, l.price == null ? '—' : som(l.price), l.price == null ? '—' : som(l.qty * l.price)])} />;

// ---------------------------------------------------------------- Buyurtmalar: everybody's, or one agent's
const ST = { done: ['Yetkazilgan', 'ok'], car: ['Yetkazilmagan', 'warn'], toload: ['Yuklanmagan', 'info'], wait: ['Tasdiqlanmagan', 'mute'], cancelled: ['Bekor qilingan', 'err'] };
const WHEN = [['today', 'Bugun'], ['tomorrow', 'Ertaga'], ['3', 'Keyingi 3 kun'], ['7', 'Keyingi 1 hafta'], ['range', 'Davrni tanlash']];
export function Orders({ agentId: a0, from: f0, to: t0 }) {
  const st = useAgent(); const nav = useNav(); const t = st.today; const people = useAgents();
  const [when, setWhen] = useState(f0 && f0 !== t ? 'range' : 'today'); const [own, setOwn] = useState([f0 ?? t, t0 ?? t]); const [state, setState] = useState(''); const [agentId, setAgent] = useState(a0 ?? null); const [q, setQ] = useState('');
  const [from, to] = { today: [t, t], tomorrow: [addDays(t, 1), addDays(t, 1)], 3: [t, addDays(t, 2)], 7: [t, addDays(t, 6)], range: own }[when];
  const r = useRemote(`/sup/orders?from=${from}&to=${to}${agentId ? `&agentId=${agentId}` : ''}`); const d = r.data;
  const rows = (d?.rows ?? []).filter((o) => (!state || o.state === state) && found(o.shop, q)).sort((x, y) => x.day.localeCompare(y.day) || x.shop.localeCompare(y.shop)); const live = rows.filter((o) => o.state !== 'cancelled' || state === 'cancelled');
  const day = (which) => pickDate({ title: which ? 'Qaysi kungacha' : 'Qaysi kundan', value: own[which], onPick: (x) => setOwn(which ? [own[0] > x ? x : own[0], x] : [x, own[1] < x ? x : own[1]]) });
  return (
    <Screen title="Buyurtmalar">
      <Chips options={WHEN} value={when} onChange={(k) => { if (k === 'range') setOwn([from, to]); setWhen(k); }} />
      {when === 'range' ? <View style={{ flexDirection: 'row', gap: 8 }}>{[0, 1].map((i) => <View key={i} style={{ flex: 1 }}><Row icon="calendar" label={dm(own[i])} sub={i ? 'Qaysi kungacha' : 'Qaysi kundan'} onPress={() => day(i)} /></View>)}</View> : null}
      <Chips options={[['', `Hammasi${d ? ` ${d.total}` : ''}`], ...Object.entries(ST).map(([k, [l]]) => [k, `${l}${d ? ` ${d.counts[k]}` : ''}`])]} value={state} onChange={setState} />
      {a0 ? <Muted>{raw(people.data?.rows.find((x) => x.id === a0)?.name)}</Muted> : <Pick icon="user-circle" on={!!agentId} label={agentId ? raw(people.data?.rows.find((x) => x.id === agentId)?.name) : 'Hamma agentlar'} onPress={() => chooseAgent(people.data?.rows, setAgent)} onClear={() => setAgent(null)} />}
      {(d?.rows.length ?? 0) > 7 ? <Search value={q} onChange={setQ} placeholder="Do'kon qidirish" /> : null}
      <Net r={r} />
      {d ? <Grid><Figure label="Jami summa" value={som(live.reduce((s, o) => s + (o.sold ?? o.sum), 0))} /><Figure label="Buyurtmalar soni" value={String(live.length)} /></Grid> : null}
      <More list={rows}>{(o) => <Row key={o.id} icon="building-store" label={raw(o.shop)} sub={[!a0 && o.agent && raw(o.agent), dm(o.day), `${o.lines.length} xil mahsulot`].filter(Boolean).join(' · ')}
        badge={<View style={{ alignItems: 'flex-end', gap: 3 }}><Tx bold="700">{som(o.sold ?? o.sum)}</Tx><Badge text={ST[o.state][0]} tone={ST[o.state][1]} /></View>} onPress={() => nav.go('order', { orderId: o.id })} />}</More>
      {d && !rows.length ? <Empty icon="checklist" text="Bu filtrda buyurtma yo'q" /> : null}
    </Screen>
  );
}
export function Order({ orderId }) {
  useAgent(); const nav = useNav(); const r = useRemote(`/sup/orders/${orderId}`); const o = r.data; const [open, setOpen] = useState(false);
  if (!o) return <Screen title="Buyurtma"><Net r={r} /></Screen>;
  const [l, tone] = ST[o.state];
  return (
    <Screen title={`Buyurtma №${o.number}`}>
      <Net r={r} />
      <Grid><Figure label="Holati" value={l} color={{ ok: C.ok, warn: C.warn, err: C.err }[tone] ?? C.accent} /><Figure label="Yetkazish sanasi" value={dm(o.day)} /></Grid>
      {o.state === 'car' ? <Warn icon="truck-delivery" tone="info" text="Mahsuloti agentning mashinasida, hali yetkazilmagan" /> : null}
      {o.state === 'toload' ? <Warn icon="box" tone="info" text={o.late ? "Tasdiqlangan, lekin yuklanmagan va kuni o'tib ketgan" : 'Tasdiqlangan, agent hali yuklab olmagan'} /> : null}
      {o.state === 'wait' && o.late ? <Warn icon="clock" text="Tasdiqlanmay kuni o'tib ketgan" /> : null}
      {o.state === 'cancelled' ? <Warn tone="err" icon="x" text={raw(o.skip_reason ? `Borilmadi: ${o.skip_reason}` : o.cancel_reason || 'Sababi yozilmagan')} /> : null}
      <Row icon="building-store" label={raw(o.shop)} sub="Do'kon" onPress={() => nav.go('shop', { shopId: o.customer_id })} />
      {o.agent_id ? <Row icon="user-circle" label={raw(o.agent)} sub="Agent" onPress={() => nav.go('agent', { agentId: o.agent_id })} /> : null}
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={({ pressed }) => [box, { minHeight: 54, paddingHorizontal: 12, paddingVertical: 9, gap: 12, flexDirection: 'row', alignItems: 'center' }, pressed && { opacity: 0.65 }]}>
        <Icon n="box" /><View style={{ flex: 1, gap: 1 }}><Tx bold="600">Buyurtma qilingan mahsulotlar</Tx><Muted>{`${o.lines.length} xil`}</Muted></View><Icon n={open ? 'chevron-up' : 'chevron-down'} />
      </Pressable>
      {open ? <Goods title={null} lines={o.lines} /> : null}
      <Total icon="checklist" label="Jami buyurtma" qty={Math.round(o.lines.reduce((x, y) => x + y.qty, 0) * 1000) / 1000} sum={o.sum} />
      <Lines rows={[o.sold != null && ['Sotilgani', `${som(o.sold)} so'm`, C.ok], ['Yozilgan', `${at(o.created_at)}${o.created_by ? `, ${raw(o.created_by)}` : ''}`], o.confirmed_at && ['Tasdiqlangan', at(o.confirmed_at)], o.visit_at && o.state === 'done' && ['Yetkazilgan', at(o.visit_at)], o.cancelled_at && ['Bekor qilingan', at(o.cancelled_at)], o.note && ['Izoh', raw(o.note)]]} />
    </Screen>
  );
}

// ---------------------------------------------------------------- goods, payments, statements
function usePeriod(path, first) { const st = useAgent(); const [p, setP] = useState([first ?? addDays(st.today, -6), st.today]); const r = useRemote(`${path}?from=${p[0]}&to=${p[1]}`); return [r, <Period key="p" from={p[0]} to={p[1]} onChange={(a, b) => setP([a, b])} />]; }
export function AgentGoods({ agentId }) {
  const [r, period] = usePeriod(`/sup/agents/${agentId}/goods`); const d = r.data;
  return (
    <Screen title="Mahsulot harakati">
      {d ? <Muted>{raw(d.agent.name)}</Muted> : null}{period}<Net r={r} />
      {d ? <Table head={['Mahsulot', 'Yuklama', 'Sotuv', 'Qaytarish', 'Omborga qaytarish']} empty="Bu davrda mahsulot yo'q" rows={d.rows.map((x) => [raw(x.product), num(x.load), num(x.sold), num(x.back), { t: num(x.gave), sub: x.gave_exp ? `${num(x.gave_new)} + ${num(x.gave_exp)}` : null }])} /> : null}
      {d?.rows.some((x) => x.gave_exp) ? <Muted>{"Omborga qaytarish tagidagi kichik raqam: yangi + muddati o'tgan."}</Muted> : null}
    </Screen>
  );
}
const PS = { sent: ['Kutilmoqda', 'warn'], accepted: ['Qabul qilindi', 'ok'], rejected: ['Rad etildi', 'err'] };
export function Pays({ agentId, from }) {
  const [r, period] = usePeriod(`/sup/agents/${agentId}/pays`, from); const d = r.data;
  return (
    <Screen title="Kompaniyaga to'lovlari">
      {d ? <Muted>{raw(d.agent.name)}</Muted> : null}{period}<Net r={r} />
      {d ? <Grid><Figure label="Qabul qilingan" value={som(d.total)} color={C.ok} /><Figure label="Kutilmoqda" value={som(d.waiting)} /></Grid> : null}
      {d?.rows.map((x) => <Row key={x.key} icon="cash" label={som(x.sum)} sub={[raw(x.label), at(x.at), x.reason && raw(x.reason)].filter(Boolean).join(' · ')} badge={<Badge text={PS[x.status]?.[0] ?? x.status} tone={PS[x.status]?.[1]} />} />)}
      {d && !d.rows.length ? <Empty icon="cash" text="Bu davrda to'lov yo'q" /> : null}
    </Screen>
  );
}
export function AgentStatement({ agentId }) {
  const nav = useNav(); const [r, period] = usePeriod(`/sup/agents/${agentId}/statement`); const d = r.data; const list = [...(d?.rows ?? [])].reverse(); const m = d?.sums;
  const open = (x) => nav.go('entry', { title: x.label, value: m ? som(Math.abs(x.amount)) : null, label: x.amount > 0 ? 'Qarzi oshdi' : 'Qarzi kamaydi', color: x.amount > 0 ? C.err : C.ok, lines: x.lines, rows: [['Vaqti', at(x.at)], x.doc && ['Hujjat', raw(x.doc)], x.note && ['Izoh', raw(x.note)], ...(m ? [['Keyingi qoldiq', som(x.balance)]] : [])] });
  return (
    <Screen title="Akt sverka">
      {d ? <Muted>{raw(d.agent.name)}</Muted> : null}{period}<Net r={r} />
      {m ? <Grid><Figure label="Davr boshida" value={som(d.before)} /><Figure label="Davr oxirida" value={som(d.after)} /></Grid> : null}
      {d ? <Table title="Harakatlar" head={m ? ['Nima', 'Summa', 'Qoldiq'] : ['Nima', 'Mahsulot']} empty="Bu davrda harakat yo'q" onRow={(i) => open(list[i])}
        rows={list.map((x) => [{ t: x.label, sub: at(x.at) }, ...(m ? [{ t: signed(x.amount), color: x.amount > 0 ? C.err : C.ok }, som(x.balance)] : [`${x.lines.length} xil`])])} /> : null}
    </Screen>
  );
}
export function ShopStatement({ shopId }) {
  const nav = useNav(); const [r, period] = usePeriod(`/sup/shops/${shopId}/statement`); const d = r.data; const list = [...(d?.rows ?? [])].reverse();
  const open = (x) => { const a = x.debit - x.credit; nav.go('entry', { title: x.kind_label, value: som(Math.abs(a)), label: a > 0 ? "Do'kon qarzi oshdi" : "Do'kon qarzi kamaydi", color: a > 0 ? C.err : C.ok, lines: x.lines ?? [], rows: [['Vaqti', at(x.at)], x.doc && ['Hujjat', raw(x.doc)], ...[['cash', 'Naqd'], ['card', 'Karta'], ['bank', 'Bank']].map(([k, l]) => x.pay?.[k] > 0 && [l, som(x.pay[k])]), x.note && ['Izoh', raw(x.note)], ['Keyingi qarz', som(x.balance)]] }); };
  return (
    <Screen title="Do'kon akt sverkasi">
      {d ? <Muted>{raw(d.shop.name)}</Muted> : null}{period}<Net r={r} />
      {d ? <Grid><Figure label="Davr boshida" value={som(d.before)} /><Figure label="Davr oxirida" value={som(d.after)} /></Grid> : null}
      {d ? <Table title="Harakatlar" head={['Nima', 'Summa', 'Qoldiq']} empty="Bu davrda harakat yo'q" onRow={(i) => open(list[i])} rows={list.map((x) => { const a = x.debit - x.credit; return [{ t: x.kind_label, sub: at(x.at) }, { t: signed(a), color: a > 0 ? C.err : C.ok }, som(x.balance)]; })} /> : null}
    </Screen>
  );
}
export function Entry({ title, label, value, color, rows, lines = [] }) {
  return <Screen title={title}>{value != null ? <Figure wide label={label} value={value} color={color} /> : null}<Lines rows={rows} />{lines.length ? (lines[0].price == null ? <Table title="Mahsulotlar" head={['Mahsulot', 'Soni']} rows={lines.map((l) => [raw(l.product), `${num(l.qty)} ${unitOf(l.unit)}`])} /> : <Goods lines={lines} />) : null}</Screen>;
}

// ---------------------------------------------------------------- Do'konlar
export function Shops({ agentId: a0, state: s0, tabs }) {
  useAgent(); const nav = useNav(); const r = useShops(); const people = useAgents(); const [q, setQ] = useState(''); const [f, setF] = useState(s0 ?? 'all'); const [agentId, setAgent] = useState(a0 ?? null);
  const all = (r.data?.rows ?? []).filter((s) => !agentId || s.agent_id === agentId); const has = (s) => found(`${s.name} ${s.address ?? ''} ${s.owner ?? ''} ${digits(s.phone)}`, q);
  const list = all.filter((s) => (f === 'debt' ? s.balance > 0 : f === 'data' ? s.missing.length : f === 'stop' ? s.stopped : true) && has(s)).sort((a, b) => (f === 'debt' ? b.balance - a.balance : 0) || a.name.localeCompare(b.name));
  return (
    <Screen title="Do'konlar" back={!!a0 || !tabs?.some((x) => x[0] === nav.name)} right={can('sup.shop_add') ? <HeadBtn icon="plus" fill label="Yangi do'kon" onPress={() => nav.go('shopNew', { agentId })} /> : null}>
      <Search value={q} onChange={setQ} placeholder="Nomi yoki telefoni" />
      <Chips options={[['all', 'Hammasi'], ['debt', 'Qarzdor'], ['data', "Ma'lumoti to'liq bo'lmagan"], ['stop', "Ish to'xtatilgan"]]} value={f} onChange={setF} />
      {a0 ? <Muted>{raw(people.data?.rows.find((x) => x.id === a0)?.name)}</Muted> : <Pick icon="user-circle" on={!!agentId} label={agentId ? raw(people.data?.rows.find((x) => x.id === agentId)?.name) : 'Hamma agentlar'} onPress={() => chooseAgent(people.data?.rows, setAgent)} onClear={() => setAgent(null)} />}
      <Net r={r} />
      {r.data ? <Muted>{`${list.length} ta do'kon${f === 'debt' ? `, qarzi ${som(list.reduce((a, s) => a + s.balance, 0))} so'm` : ''}`}</Muted> : null}
      <More list={list}>{(s) => <Row key={s.id} left={<ShopPhoto shop={s} />} label={raw(s.name)} sub={[!a0 && raw(s.agent ?? "Agent yo'q"), f === 'data' ? `Yo'q: ${s.missing.map((k) => MISS[k]).join(', ')}` : raw(s.address ?? s.region ?? ''), s.stopped && "Ish to'xtatilgan"].filter(Boolean).join(' · ')}
        right={som(s.balance)} rightColor={s.balance > 0 ? C.err : s.balance < 0 ? C.ok : C.muted} onPress={() => nav.go('shop', { shopId: s.id })} />}</More>
      {r.data && !list.length ? <Empty icon="building-store" text="Do'kon topilmadi" /> : null}
    </Screen>
  );
}
const MISS = { phone: 'telefon', address: 'manzil', place: 'joylashuv', photo: 'rasm' };
export function Shop({ shopId }) {
  useAgent(); const nav = useNav(); const r = useRemote(`/sup/shops/${shopId}`); const s = r.data;
  if (!s) return <Screen title="Do'kon"><Net r={r} /></Screen>;
  return (
    <Screen rawTitle={s.name} right={s.phone ? <HeadBtn icon="phone" label="Qo'ng'iroq" onPress={() => call(s.phone)} /> : null}>
      <Net r={r} />
      <Grid>
        <Figure label={s.balance < 0 ? "Do'konning haqi" : "Do'kon qarzi"} value={som(Math.abs(s.balance))} color={s.balance > 0 ? C.err : undefined} onPress={() => nav.go('shopStatement', { shopId })} />
        <Figure label="Oxirgi tashrif" value={!s.last_visit ? "Yo'q" : s.idle > 1 ? `${s.idle} kun oldin` : s.idle ? 'Kecha' : 'Bugun'} onPress={() => nav.go('actions', { shopId, title: 'Savdo tarixi' })} />
      </Grid>
      {s.stopped ? <Warn tone="err" icon="ban" text={`Bu do'kon bilan ish to'xtatilgan${s.stop_reason ? `: ${raw(s.stop_reason)}` : ''}`} /> : null}
      {s.agent_id ? <Row icon="user-circle" label={raw(s.agent)} sub="Agent" onPress={() => nav.go('agent', { agentId: s.agent_id })} /> : null}
      <Row icon="info-circle" label="Ma'lumotlar" sub={s.missing.length ? `Yo'q: ${s.missing.map((k) => MISS[k]).join(', ')}` : raw([s.owner, tel(s.phone), s.address].filter(Boolean).join(' · '))} tone={s.missing.length ? 'warn' : undefined} onPress={() => nav.go('shopEdit', { shop: s })} />
      {s.inv ? <Row icon="box" label={raw(s.inv)} sub="Inventar: do'konda turibdi" onPress={() => nav.go('shopEdit', { shop: s })} /> : null}
      <Row icon="history" label="Savdo tarixi" sub="Sotuv, qaytarish, to'lov, buyurtma" onPress={() => nav.go('actions', { shopId, title: 'Savdo tarixi' })} />
      <Row icon="file-invoice" label="Akt sverka" onPress={() => nav.go('shopStatement', { shopId })} />
      {can('sup.prices') ? <Row icon="tags" label="Do'kon narxlari" onPress={() => nav.go('prices', { shopId })} /> : null}
      {s.lat != null ? <Row icon="navigation" label="Yo'l" onPress={() => wayTo(s)} /> : null}
      {can('sup.task') && s.agent_id ? <Btn icon="plus" label="Vazifa berish" onPress={() => nav.go('taskNew', { agentId: s.agent_id, shopId })} /> : null}
      {can('sup.order') && s.agent_id && !s.stopped ? <Btn kind="ghost" icon="checklist" label="Buyurtma yozish" onPress={() => nav.go('orderNew', { shop: s })} /> : null}
    </Screen>
  );
}
export function Prices({ shopId }) {
  useAgent(); const r = useRemote(`/sup/shops/${shopId}/prices`); const d = r.data;
  return (
    <Screen title="Do'kon narxlari">
      {d ? <Muted>{raw(d.shop.name)}</Muted> : null}<Net r={r} />
      {d?.products.map((p) => { const mine = p.price ?? p.standard; return <Row key={p.id} left={<Photo photo={p.photo} size={42}><Icon n="milk" /></Photo>} label={raw(p.name)} sub={p.standard != null && mine !== p.standard ? `Standart narx ${som(p.standard)}` : null} right={mine == null ? '—' : som(mine)} />; })}
    </Screen>
  );
}
// a shop's data: changed here, or a new shop (the agent is a must)
function ShopForm({ title, shop, agentId: a0, label, onSave, children }) {
  const nav = useNav(); const people = useAgents(); const shops = useShops(); const [busy, setBusy] = useState(false); const [uuid] = useState(newId);
  const may = shop ? can('sup.shop_edit') : can('sup.shop_add');
  const [v, set] = useState({ name: shop?.name ?? '', phone: tel(shop?.phone ?? ''), owner: shop?.owner ?? '', region: shop?.region ?? null, address: shop?.address ?? '', lat: shop?.lat ?? null, lng: shop?.lng ?? null, photo: undefined, agentId: shop?.agent_id ?? a0 ?? null, inv: null });
  const up = (p) => set((x) => ({ ...x, ...p })); const agent = people.data?.rows.find((a) => a.id === v.agentId)?.name ?? shop?.agent;
  const photo = async () => { try { const p = await pickPhoto(); if (p) up({ photo: p }); } catch (e) { toast(e.message || "Rasmni ochib bo'lmadi"); } };
  const here = async () => { setBusy(true); const p = await getOnce(); setBusy(false); if (p) { up({ lat: p.lat, lng: p.lng }); toast('Joylashuv belgilandi: hozir turgan joyingiz'); } else toast("Joylashuvni olib bo'lmadi. Telefonda GPS yoqilganini tekshiring"); };
  const send = async (dupOk) => {
    const d = digits(v.phone); const phone = !d || d === '998' ? '' : `+${d}`;
    if (!v.name.trim()) { toast("Do'kon nomini yozing"); return; }
    if (phone && d.length < 12) { toast("Telefon raqamini to'liq yozing"); return; }
    if (!shop && !v.agentId) { toast("Agentni tanlang: agentsiz do'kon ochilmaydi"); return; }
    const now = { name: v.name.trim(), phone, owner: v.owner.trim(), region: v.region, address: v.address.trim() }; const body = {};
    for (const [k, x] of Object.entries(now)) if (k === 'phone' ? digits(x) !== digits(tel(shop?.phone)) : (x ?? '') !== (shop?.[k] ?? '')) body[k] = x;
    if (v.lat !== (shop?.lat ?? null) || v.lng !== (shop?.lng ?? null)) { body.lat = v.lat; body.lng = v.lng; }
    if (v.photo !== undefined) body.photo = v.photo;
    if (shop && !Object.keys(body).length) { nav.back(); return; }
    setBusy(true);
    try { await onSave({ ...body, ...(shop ? {} : { agentId: v.agentId, uuid, ...(v.inv ? { invTypeId: v.inv.id } : {}) }), ...(dupOk ? { dupOk: true } : {}) }); } catch (e) {
      const dup = e.details?.dup;
      if (!dup) no(e); else ask({ title: "Bu telefon boshqa do'konda bor", text: `${raw(dup.name)}${dup.agent ? `, ${raw(dup.agent)}` : ''}${dup.address ? `. ${raw(dup.address)}` : ''}`,
        opts: [{ t: "O'sha do'konni ko'rish", kind: 'main', fn: () => nav.go('shop', { shopId: dup.id }) }, { t: 'Baribir saqlash', fn: () => send(true) }, { t: 'Yopish' }] });
    }
    setBusy(false);
  };
  return (
    <Screen title={title} right={shop?.phone ? <HeadBtn icon="phone" label="Qo'ng'iroq" onPress={() => call(v.phone)} /> : null} foot={may ? <Btn icon="check" label={label} disabled={busy} onPress={() => send()} /> : null}>
      {!may ? <Warn text="O'zgartirishga ruxsat berilmagan, faqat ko'rish mumkin" /> : null}
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
        <Pressable onPress={photo} disabled={!may} accessibilityLabel="Do'kon rasmi">
          {v.photo ? <Image source={{ uri: v.photo }} style={{ width: 84, height: 84, borderRadius: 16 }} /> : <ShopPhoto shop={shop} size={84} />}
          {may ? <View style={{ position: 'absolute', right: -4, bottom: -4, backgroundColor: C.accent, borderRadius: 14, padding: 5 }}><Icon n="camera" size={16} color="#fff" /></View> : null}
        </Pressable>
        <View style={{ flex: 1 }}><Field label="Do'kon nomi" value={v.name} onChange={(x) => up({ name: x })} disabled={!may} /></View>
      </View>
      <Field label="Telefon raqami" icon="phone" fmt="tel" placeholder="+998 90 123 45 67" value={v.phone} onChange={(x) => up({ phone: x })} disabled={!may} />
      <Field label="Do'kon egasining ismi" icon="user" value={v.owner} onChange={(x) => up({ owner: x })} disabled={!may} />
      <Row icon="map-2" label={v.region ? raw(v.region) : 'Hududni tanlang'} sub={v.region ? 'Hudud' : null} onPress={may ? () => choose({ title: 'Hudud', empty: 'Hududlar panelda yozilmagan', items: (shops.data?.regions ?? []).map((x) => ({ key: x, label: x })), fn: (x) => up({ region: x }) }) : undefined} />
      <Field label="Manzil" icon="map-pin" placeholder="Ko'cha, uy, mo'ljal" value={v.address} onChange={(x) => up({ address: x })} disabled={!may} />
      {shop ? <Row icon="user-circle" label={raw(agent ?? "Agent yo'q")} sub="Agent (faqat admin almashtiradi)" /> : <Row icon="user-circle" tone={v.agentId ? 'ok' : 'warn'} label={v.agentId ? raw(agent) : 'Agentni tanlang'} sub="Majburiy: do'kon shu agentga biriktiriladi" onPress={() => chooseAgent(people.data?.rows, (x) => up({ agentId: x }))} />}
      {may ? <Btn kind="ghost" icon="current-location" disabled={busy} label={busy ? 'Kuting…' : 'Turgan joyimni belgilash'} onPress={here} /> : null}
      <Row icon="map-pin" tone={v.lat != null ? 'ok' : undefined} label={v.lat != null ? "Do'kon joyi belgilangan" : "Do'kon joyi belgilanmagan"} sub={may ? "Xaritada ko'rish yoki to'g'rilash" : null} onPress={may ? () => nav.go('map', { lat: v.lat, lng: v.lng, name: v.name, onPick: up }) : undefined} />
      {/* a new shop: the inventory is only asked for, the leader decides */}
      {!shop && may ? <>
        <Tx bold="800">Inventar</Tx>
        <Pick icon="box" on={!!v.inv} label={v.inv ? `${raw(v.inv.name)} qo'yish` : "Inventar qo'yish (ixtiyoriy)"} onClear={() => up({ inv: null })}
          onPress={() => choose({ title: "Qaysi inventar qo'yiladi?", empty: 'Inventar turlari panelda yozilmagan', items: (shops.data?.inv_types ?? []).map((t) => ({ key: t.id, label: t.name, icon: 'box' })), fn: (x) => up({ inv: shops.data.inv_types.find((t) => t.id === x) }) })} />
        {v.inv ? <Muted>Do'kon ochilgach so'rov rahbar tasdig'iga yuboriladi</Muted> : null}
      </> : null}
      {children}
    </Screen>
  );
}
// Inventar of a shop: put or taken away only with the leader's yes
function ShopInv({ shopId }) {
  const r = useRemote(`/sup/shops/${shopId}/inv`); const d = r.data; const [busy, setBusy] = useState(false);
  const go = async (path, body, done) => { if (busy) return; setBusy(true); try { await post(path, body); toast(done); } catch (e) { no(e); } setBusy(false); };
  if (!d) return <><Tx bold="800">Inventar</Tx><Net r={r} /></>;
  return <><InvView type={d.type} typeId={d.type_id} types={d.types} rows={d.rows} hint={busy ? 'Yuborilmoqda…' : null}
    onSend={can('sup.shop_edit') ? (kind, typeId) => go(`/shops/${shopId}/inv`, { uuid: newId(), kind, typeId }, "So'rov rahbar tasdig'iga yuborildi") : null}
    onUndo={(w) => go(`/inv/${w.id}/cancel`, {}, "So'rov bekor qilindi")} /></>;
}
export function ShopEdit({ shop }) {
  const nav = useNav();
  return <ShopForm title="Ma'lumotlar" shop={shop} label="Saqlash" onSave={async (b) => { await post(`/shops/${shop.id}`, b, 'PATCH'); toast("Do'kon ma'lumoti saqlandi"); nav.back(); }}><ShopInv shopId={shop.id} /></ShopForm>;
}
export function ShopNew({ agentId }) {
  const nav = useNav();
  return <ShopForm title="Yangi do'kon" agentId={agentId} label="Do'konni ochish" onSave={async (b) => { const s = await post('/shops', b); toast(b.invTypeId ? "Do'kon ochildi. Inventar so'rovi rahbar tasdig'iga yuborildi" : `Do'kon ochildi: ${s.agent}`); nav.replace('shop', { shopId: s.id }); }} />;
}
export function OrderNew({ shop }) {
  const st = useAgent(); const nav = useNav(); const o = useRemote('/sup/order-options'); const pr = useRemote(can('sup.prices') ? `/sup/shops/${shop.id}/prices` : null); const [uuid] = useState(newId);
  const [day, setDay] = useState(null); const [q, setQ] = useState({}); const [busy, setBusy] = useState(false); const on = day ?? addDays(st.today, Math.max(1, o.data?.days ?? 1));
  const price = (id) => { const p = pr.data?.products.find((x) => x.id === id); return p ? p.price ?? p.standard : null; };
  const lines = Object.entries(q).filter(([, n]) => n > 0).map(([id, qty]) => ({ productId: Number(id), qty, price: price(Number(id)) ?? 0 }));
  const save = async () => {
    if (!lines.length) { toast('Mahsulot sonini yozing'); return; }
    setBusy(true);
    try { await post('/orders', { uuid, customerId: shop.id, deliveryDate: on, lines: lines.map(({ productId, qty }) => ({ productId, qty })) }); toast('Buyurtma yozildi, tasdiqlanishini kutadi'); nav.back(); } catch (e) { no(e); }
    setBusy(false);
  };
  return (
    <Screen title="Buyurtma yozish" foot={<><Total icon="checklist" label="Jami" qty={lines.reduce((a, l) => a + l.qty, 0)} sum={sumOf(lines)} /><Btn icon="check" disabled={busy} label="Buyurtmani yozish" onPress={save} /></>}>
      <Muted>{raw(shop.name)}</Muted><Net r={o} />
      <DayBar value={on} min={addDays(st.today, 1)} title="Yetkazish kuni" onChange={setDay} />
      {o.data?.products.map((p) => <ProductInput key={p.id} product={p} sub={price(p.id) != null ? som(price(p.id)) : null} value={q[p.id] ?? null} onChange={(n) => setQ((x) => ({ ...x, [p.id]: n }))} />)}
    </Screen>
  );
}

// ---------------------------------------------------------------- Vazifalar
export const TS = { open: ['Ochiq', 'info'], late: ["Muddati o'tgan", 'err'], done: ['Bajarildi', 'ok'], cancelled: ['Bekor qilingan', 'mute'] };
export function Tasks({ agentId, tabs }) {
  useAgent(); const nav = useNav(); const [f, setF] = useState(''); const r = useRemote(`/sup/tasks${agentId ? `?agentId=${agentId}` : ''}`);
  const list = (r.data ?? []).filter((x) => !f || x.state === f || (f === 'open' && x.state === 'late'));
  return (
    <Screen title="Vazifalar" back={!tabs?.some((x) => x[0] === nav.name)} right={can('sup.task') ? <HeadBtn icon="plus" fill label="Yangi vazifa" onPress={() => nav.go('taskNew', { agentId })} /> : null}>
      <Chips options={[['', 'Hammasi'], ['open', 'Ochiq'], ['late', "Muddati o'tgan"], ['done', 'Bajarildi']]} value={f} onChange={setF} /><Net r={r} />
      <More list={list}>{(x) => <Row key={x.id} icon="checklist" label={raw(x.text)} sub={[raw(x.agent), x.shop && raw(x.shop), x.done_at ? `Bajarildi: ${at(x.done_at)}` : `Muddati: ${dm(x.due)}`].filter(Boolean).join(' · ')} badge={<Badge text={TS[x.state][0]} tone={TS[x.state][1]} />} onPress={() => nav.go('task', { taskId: x.id })} />}</More>
      {r.data && !list.length ? <Empty icon="checklist" text="Vazifa yo'q" /> : null}
    </Screen>
  );
}
export function TaskView({ taskId }) {
  useAgent(); const nav = useNav(); const r = useRemote(`/sup/tasks/${taskId}`); const x = r.data;
  if (!x) return <Screen title="Vazifa"><Net r={r} /></Screen>;
  const mine = x.by_id === api.getSession()?.user?.id;
  const cancel = () => ask({ title: 'Vazifa bekor qilinsinmi?', text: raw(x.text), opts: [{ t: 'Ha, bekor qilish', kind: 'red', fn: () => post(`/tasks/${x.id}/cancel`, {}).then(() => { toast('Vazifa bekor qilindi'); nav.back(); }, no) }, { t: "Yo'q" }] });
  return (
    <Screen title="Vazifa">
      <Net r={r} />
      <View style={[box, { padding: 14, gap: 8, alignItems: 'flex-start' }]}><Badge text={TS[x.state][0]} tone={TS[x.state][1]} /><Tx size={17} bold="700">{raw(x.text)}</Tx></View>
      <Grid><Figure label="Muddati" value={dm(x.due)} color={x.state === 'late' ? C.err : undefined} /><Figure label="Bajarildi" value={x.done_at ? at(x.done_at) : 'Hali yo\'q'} color={x.done_at ? C.ok : C.muted} /></Grid>
      {x.note ? <Warn tone="ok" icon="message" text={`Agent izohi: ${raw(x.note)}`} /> : null}
      <Row icon="user-circle" label={raw(x.agent)} sub="Agent" onPress={() => nav.go('agent', { agentId: x.agent_id })} />
      {x.customer_id ? <Row icon="building-store" label={raw(x.shop)} sub="Do'kon" onPress={() => nav.go('shop', { shopId: x.customer_id })} /> : null}
      <Muted>{`Bergan: ${raw(x.by)}, ${at(x.created_at)}`}</Muted>
      {mine && can('sup.task') && ['open', 'late'].includes(x.state) ? <Btn kind="red" icon="x" label="Vazifani bekor qilish" onPress={cancel} /> : null}
    </Screen>
  );
}
export function TaskNew({ agentId: a0, shopId: s0 }) {
  const st = useAgent(); const nav = useNav(); const people = useAgents(); const shops = useShops(); const [uuid] = useState(newId); const [busy, setBusy] = useState(false);
  const ready = useRemote('/sup/task-templates').data?.rows ?? [];
  const [v, set] = useState({ agentId: a0 ?? null, shopId: s0 ?? null, text: '', due: st.today }); const up = (p) => set((x) => ({ ...x, ...p })); const shop = shops.data?.rows.find((s) => s.id === v.shopId);
  const save = async () => {
    if (!v.agentId) { toast('Agentni tanlang'); return; } if (!v.text.trim()) { toast('Vazifani yozing'); return; }
    setBusy(true);
    try { const x = await post('/tasks', { uuid, agentId: v.agentId, customerId: v.shopId, text: v.text.trim(), due: v.due }); toast(`Vazifa yuborildi: ${x.agent}`); nav.back(); } catch (e) { no(e); }
    setBusy(false);
  };
  return (
    <Screen title="Yangi vazifa" foot={<Btn icon="send" label="Yuborish" disabled={busy} onPress={save} />}>
      <Row icon="user-circle" tone={v.agentId ? 'ok' : undefined} label={v.agentId ? raw(people.data?.rows.find((a) => a.id === v.agentId)?.name ?? '…') : 'Agentni tanlang'} sub="Agent" onPress={() => chooseAgent(people.data?.rows, (x) => up({ agentId: x, ...(shop && shop.agent_id !== x ? { shopId: null } : {}) }))} />
      <Pick icon="building-store" on={!!v.shopId} label={v.shopId ? raw(shop?.name ?? '…') : "Do'kon (majburiy emas)"} onClear={() => up({ shopId: null })} onPress={() => chooseShop((shops.data?.rows ?? []).filter((s) => s.agent_id && (!v.agentId || s.agent_id === v.agentId)), (x) => up({ shopId: x, agentId: shops.data.rows.find((s) => s.id === x).agent_id }))} />
      {ready.length ? <Row icon="checklist" label="Tayyor shablondan tanlash" sub="Tanlagach matnini o'zgartirsa bo'ladi" onPress={() => choose({ title: 'Vazifa shablonlari', items: ready.map((x) => ({ key: x.id, label: x.text })), fn: (k) => up({ text: ready.find((x) => x.id === k).text }) })} /> : null}
      <Field label="Nima qilish kerak" icon="message" placeholder="Vazifani yozing" multiline value={v.text} onChange={(x) => up({ text: x })} />
      <Tx bold="800">Muddati</Tx><DayBar value={v.due} min={st.today} title="Muddati" onChange={(x) => up({ due: x })} />
      <Muted>Agent telefoniga xabar boradi va vazifa uning asosiy oynasida turadi.</Muted>
    </Screen>
  );
}

// ---------------------------------------------------------------- Boshqa
export const TABS = [['home', 'Bugun', 'home'], ['agents', 'Agentlar', 'users'], ['shops', "Do'konlar", 'building-store'], ['tasks', 'Vazifalar', 'checklist'], ['more', 'Boshqa', 'dots']];
const FIXED = ['home', 'more']; // these two are never hidden
export const barOf = () => { const c = settings(); return ordered(TABS, c.nav).filter((x) => FIXED.includes(x[0]) || !(c.hide ?? []).includes(x[0])); };
export function Boshqa() {
  useAgent(); const nav = useNav(); const me = api.getSession()?.user; const bar = barOf().map((x) => x[0]);
  return (
    <Screen title="Boshqa" back={false} right={<HeadBtn icon="settings" label="Sozlama" onPress={() => nav.go('settings')} />}>
      <Row icon="user-circle" label={raw(me?.name ?? me?.login)} sub="Supervayzer" />
      {TABS.filter((x) => !bar.includes(x[0])).map(([k, l, i]) => <Row key={k} icon={i} label={l} onPress={() => nav.tab(k)} />)}
      <Row icon="chart-bar" label="Hisobotlar" onPress={() => nav.go('report')} />
      <Row icon="checklist" label="Buyurtmalar" onPress={() => nav.go('orders')} />
      <Row icon="info-circle" label="Do'konlar ma'lumoti to'liqligi" onPress={() => nav.go('data')} />
      <Row icon="history" label="Oxirgi o'zgarishlar" sub="O'zingiz ochgan va o'zgartirgan do'konlar" onPress={() => nav.go('log')} />
    </Screen>
  );
}
export function Data() {
  useAgent(); const nav = useNav(); const r = useRemote('/sup/data'); const d = r.data; const [agentId, setAgent] = useState(null);
  const list = (d?.rows ?? []).filter((s) => !agentId || s.agent_id === agentId); const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
  return (
    <Screen title="Ma'lumoti to'liq bo'lmagan do'konlar">
      <Net r={r} />
      {d ? <Grid><Figure label="To'liq do'konlar" value={pct(d.full, d.shops)} color={C.ok} /><Figure label="To'liq bo'lmagan" value={String(d.shops - d.full)} color={d.full < d.shops ? C.err : undefined} />{d.fields.map((f) => <Figure key={f.key} label={`${f.label[0].toUpperCase()}${f.label.slice(1)} yo'q`} value={String(f.missing)} />)}</Grid> : null}
      {d ? <Title>Agentlar bo'yicha</Title> : null}
      {d?.agents.map((a) => <Row key={a.id ?? 0} icon="user-circle" tone={agentId && agentId === a.id ? 'ok' : undefined} label={raw(a.name)} sub={`${a.full} / ${a.shops} do'kon to'liq`} right={pct(a.full, a.shops)} rightColor={a.full < a.shops ? C.warn : C.ok} onPress={a.id ? () => setAgent(agentId === a.id ? null : a.id) : undefined} />)}
      {d ? <Title>{`To'ldirish kerak: ${list.length} ta`}</Title> : null}
      <More list={list}>{(s) => <Row key={s.id} icon="building-store" label={raw(s.name)} sub={`${raw(s.agent ?? '')} · Yo'q: ${s.missing.join(', ')}`} onPress={() => nav.go('shop', { shopId: s.id })} />}</More>
      {d && !list.length ? <Empty icon="check" text="Hammasi to'liq" /> : null}
    </Screen>
  );
}
export function Log() {
  const st = useAgent(); const nav = useNav(); const [k, setK] = useState(''); const [shopId, setShop] = useState(null); const [agentId, setAgent] = useState(null); const [p, setP] = useState([addDays(st.today, -29), st.today]); const shops = useShops(); const people = useAgents();
  const r = useRemote(`/sup/log?from=${p[0]}&to=${p[1]}${k ? `&action=${k}` : ''}${shopId ? `&shopId=${shopId}` : ''}${agentId ? `&agentId=${agentId}` : ''}&limit=300`); const rows = r.data?.rows ?? [];
  return (
    <Screen title="Oxirgi o'zgarishlar">
      <Chips options={[['', 'Hammasi'], ['edit', 'Tahrirlangan'], ['create', 'Yangi ochilgan']]} value={k} onChange={setK} />
      <Period from={p[0]} to={p[1]} onChange={(a, b) => setP([a, b])} />
      <Pick icon="building-store" on={!!shopId} label={shopId ? raw(shops.data?.rows.find((s) => s.id === shopId)?.name) : "Hamma do'konlar"} onPress={() => chooseShop(shops.data?.rows, setShop)} onClear={() => setShop(null)} />
      <Pick icon="user-circle" on={!!agentId} label={agentId ? raw(people.data?.rows.find((a) => a.id === agentId)?.name) : 'Hamma agentlar'} onPress={() => chooseAgent(people.data?.rows, setAgent)} onClear={() => setAgent(null)} />
      <Net r={r} />
      {rows.map((x) => (
        <Pressable key={x.id} onPress={() => nav.go('shop', { shopId: x.customer_id })} accessibilityRole="button" style={[box, { padding: 12, gap: 5 }]}>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}><Tx bold="700" style={{ flex: 1 }}>{raw(x.shop)}</Tx><Badge text={x.action === 'create' ? 'Yangi ochilgan' : 'Tahrirlangan'} tone={x.action === 'create' ? 'ok' : 'info'} /></View>
          <Muted>{`${at(x.at)}${x.agent ? ` · Agenti: ${raw(x.agent)}` : ''}`}</Muted>
          {x.action === 'create' ? null : x.changes.map((c) => <Tx key={c.f} size={14}>{`${c.label}: ${raw(c.old ?? "yo'q")} → ${raw(c.new ?? "yo'q")}`}</Tx>)}
        </Pressable>
      ))}
      {r.data && !rows.length ? <Empty icon="history" text="Bu filtrda o'zgarish yo'q" /> : null}
    </Screen>
  );
}
export function Settings() {
  useAgent(); const c = settings(); const hide = c.hide ?? []; const me = api.getSession()?.user;
  const out = () => ask({ title: 'Hisobdan chiqilsinmi?', text: "Qayta kirish uchun login va parol kerak bo'ladi.", opts: [{ t: 'Chiqish', kind: 'red', fn: () => api.logout() }, { t: 'Yopish' }] });
  return (
    <Screen title="Sozlama">
      <Title>Yozuv</Title>
      <Chips options={[[false, 'Lotin'], [true, 'Kirill']]} value={c.cyr} onChange={(x) => setSettings({ cyr: x })} />
      <Title>Matn kattaligi</Title>
      <Chips options={[[0, 'Oddiy'], [1, '1.5x'], [2, '2x']]} value={c.size} onChange={(x) => setSettings({ size: x })} />
      <Title>Tungi rejim</Title>
      <Chips options={[[false, 'Kunduzgi'], [true, 'Tungi']]} value={!!c.dark} onChange={(x) => setSettings({ dark: x })} />
      <Title>Pastki bo'limlar tartibi</Title>
      <Sorter list={ordered(TABS, c.nav)} onChange={(x) => setSettings({ nav: x })} />
      <Title>Pastda ko'rinadigan bo'limlar</Title>
      {TABS.filter((x) => !FIXED.includes(x[0])).map(([k, l, i]) => <Row key={k} icon={i} label={l} badge={<Badge text={hide.includes(k) ? 'Yashirilgan' : "Ko'rinadi"} tone={hide.includes(k) ? 'mute' : 'ok'} />} onPress={() => setSettings({ hide: hide.includes(k) ? hide.filter((x) => x !== k) : [...hide, k] })} />)}
      <Muted>Yashirilgan bo'lim "Boshqa" ichida turadi.</Muted>
      <AppVersion />
      <Btn kind="ghost" icon="rotate" label="Standart holatga qaytarish" onPress={() => { resetSettings(); toast('Sozlamalar standart holatga qaytdi'); }} />
      <Title>Hisob</Title>
      <Row icon="user-circle" label={raw(me?.name ?? me?.login)} sub={`Yaya Agent ${Constants.expoConfig?.version ?? ''}`} />
      <Btn kind="red" icon="logout" label="Hisobdan chiqish" onPress={out} />
    </Screen>
  );
}
