// The inner screens: report, history and the details of an action, prices, statements, money and
// goods handed to the company, a shop's data, settings, synchronisation.
import { InvBlock } from './inv';
import { createElement, useEffect, useRef, useState } from 'react';
import { Image, PanResponder, Platform, Pressable, View } from 'react-native';
import Constants from 'expo-constants';
import * as api from '../api';
import { getOnce, mapPickerUrl } from '../geo';
import { C } from '../ui';
import { clearSent, draftKey, goOf, pushClear, pushRead, enqueue, flat, heldBy, lateOf, newId, openVisits, removeOp, retryOp, routeOf, sumOf, sync, useAgent, useRemote } from './core';
import { Badge, Btn, Chips, DayBar, Field, Figure, Grid, HeadBtn, Icon, Muted, Period, ProductInput, Row, Screen, Search, ShopPhoto, Table, Title, Total, Tx, Warn, alertBox, ask, askReason, box, choose, toast, useNav } from './kit';
import { Empty, pickShop } from './forms';
import { HAND, TILES, atOf, call, nameOf, ordered, wayTo, whenOf } from './main';
import { notifyAllowed } from './notify';
import { appInfo, applyUpdate, checkUpdate } from './updates';
import { pickPhoto } from './photo';
import { addDays, byMine, dayName, dayOf, digits, dm, found, hm, num, raw, resetSettings, setSettings, settings, signed, som, t, tel, unitOf } from './t';

export const OLD = "Internet yo'q. Oxirgi yuklangan ma'lumot ko'rsatilmoqda.";
function Net({ r }) {
  const st = useAgent();
  return <>
    {r.old ? <Warn icon="wifi-off" text={OLD} /> : null}
    {r.err ? <Warn tone="err" text={r.err} /> : null}
    {st.unsent.length ? <Muted>{`${st.unsent.length} ta sinxronlanmagan amal bu hisobga hali kirmagan.`}</Muted> : null}
  </>;
}

// ---------------------------------------------------------------- Amallar tarixi and one action
const KIND = { sale: ['Sotuv', 'shopping-cart'], return: ['Qaytarish', 'receipt-refund'], payment: ["To'lov", 'coin'], order: ['Buyurtma', 'checklist'], visit: ['Tashrif', 'map-pin'] };
const titleOf = (h) => (h.kind === 'visit' ? (h.status === 'skipped' ? 'Borilmadi' : 'Tashrif') : KIND[h.kind][0]);
const orderSum = (st, h) => h.sum ?? sumOf(h.lines.map((l) => ({ qty: l.qty, price: st.shop(h.customer_id)?.prices[l.product_id] })));
const sumText = (st, h) => (h.kind === 'visit' && h.status === 'skipped' ? null : som(h.kind === 'order' ? orderSum(st, h) : h.sum));
function Mark({ h, st }) {
  const q = h.item && st.queue.find((x) => x.id === h.item);
  if (h.status === 'cancelled') return <Badge text="Bekor qilingan" tone="err" />;
  if (q) return <Badge text={q.st === 'err' ? 'Rad etildi' : 'Sinxronlanmagan'} tone={q.st === 'err' ? 'err' : 'warn'} />;
  if (h.kind === 'order') return <Badge text={h.confirmed ? 'Tasdiqlangan' : 'Tasdiqlanmagan'} tone={h.confirmed ? 'ok' : 'mute'} />;
  return null;
}
export function History({ shopId, day: first, kind: k0 }) {
  const st = useAgent(); const nav = useNav();
  const shop = shopId == null ? null : st.shop(shopId);
  const [day, setDay] = useState(first ?? (shopId == null ? st.today : null)); const [kind, setKind] = useState(k0 ?? 'all');
  // older days and a shop's own history are asked for; what the phone holds is shown at once
  const ask1 = shop && typeof shop.id === 'number' ? `/my/history?customerId=${shop.id}&from=${day ?? addDays(st.today, -90)}&to=${day ?? st.today}` : day && day < st.today ? `/my/history?from=${day}&to=${day}` : null;
  const r = useRemote(ask1);
  const dayIn = (h) => (h.kind === 'order' ? dayOf(Date.parse(h.at)) : h.day);
  const here = st.history.filter((h) => (shopId == null || h.customer_id === shop?.id) && (!day || dayIn(h) === day));
  const have = new Set(here.map((h) => h.key));
  const all = [...here, ...flat(r.data ?? []).filter((h) => !have.has(h.key) && !(h.kind === 'order' && here.some((x) => x.kind === 'order' && x.item && x.customer_id === h.customer_id && x.day === h.day)))]
    .filter((h) => (kind === 'all' ? true : h.kind === kind)).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return (
    <Screen title="Amallar tarixi">
      {shop ? <Muted>{raw(shop.name)}</Muted> : null}
      <DayBar value={day} max={st.today} title="Kun" onChange={setDay} empty={shopId == null ? undefined : 'Hamma kunlar'} />
      <Chips options={[['all', 'Hammasi'], ['sale', 'Sotuv'], ['return', 'Qaytarish'], ['payment', "To'lov"], ['order', 'Buyurtma']]} value={kind} onChange={setKind} />
      {r.old ? <Warn icon="wifi-off" text={OLD} /> : null}
      {all.map((h) => (
        <Pressable key={h.key} accessibilityRole="button" onPress={() => nav.go('detail', { key: h.key, row: h })} style={({ pressed }) => [box, { padding: 12, gap: 12, flexDirection: 'row', alignItems: 'center' }, pressed && { opacity: 0.65 }]}>
          <Icon n={KIND[h.kind][1]} color={h.status === 'cancelled' ? C.placeholder : C.accent} />
          <View style={{ flex: 1, gap: 3 }}>
            <Tx bold="700">{titleOf(h)}</Tx>
            <Muted>{`${raw(h.shop)} · ${day ? '' : `${dm(dayIn(h))}, `}${hm(h.at)}${h.kind === 'order' ? ` · ${dm(h.day)} ga` : ''}${h.skip_reason ? ` · ${h.skip_reason}` : ''}`}</Muted>
            <View style={{ flexDirection: 'row' }}><Mark h={h} st={st} /></View>
          </View>
          {sumText(st, h) ? <Tx bold="800" style={h.status === 'cancelled' && { textDecorationLine: 'line-through' }}>{sumText(st, h)}</Tx> : null}
          <Icon n="chevron-right" size={18} color={C.placeholder} />
        </Pressable>
      ))}
      {!all.length ? <Empty icon="history" text={r.busy && ask1 ? 'Yuklanmoqda…' : "Amallar yo'q"} /> : null}
    </Screen>
  );
}
function Line({ l, v, color, bold }) {
  return <View style={{ flexDirection: 'row', gap: 12 }}><Tx color={C.muted} style={{ flex: 1 }}>{l}</Tx><Tx bold={bold ? '800' : '600'} color={color} style={{ flex: 1.3, textAlign: 'right' }}>{v}</Tx></View>;
}
const WHY = ['Xato kiritildi', "Do'kon rad etdi", "Do'kon bilan kelishildi"];
export function Detail({ id, row }) {
  const st = useAgent(); const nav = useNav();
  // an unsent action gets its number from the server meanwhile: the queue number stays in `row`
  const h = st.history.find((x) => x.key === id) ?? row;
  if (!h) return <Screen title="Amal"><Empty icon="history" text="Bu amal endi ro'yxatda yo'q" /></Screen>;
  const q = h.item && st.queue.find((x) => x.id === h.item && x.st !== 'ok');
  const gone = h.item && !q && !st.history.some((x) => x.key === h.key);
  const shop = st.shop(h.customer_id); const docs = h.kind === 'visit' ? st.history.filter((x) => x.visitKey === h.key).concat(row?.docs && !st.history.some((x) => x.visitKey === h.key) ? flat([row]).slice(1) : []) : [];
  const ref = { id: h.id, kind: h.kind, customer_id: h.customer_id, day: h.day, sum: h.sum, payment: h.payment, lines: h.lines, docs: h.docs };
  const cancel = () => {
    if (q) { dropOp(q, nav.back); return; }
    askReason(`${titleOf(h)} bekor qilinsinmi?`, `${raw(h.shop)}${sumText(st, h) ? `, ${sumText(st, h)} so'm` : ''}. Hisoblar avvalgi holatiga qaytadi.`, WHY, (reason) => {
      const path = h.kind === 'visit' ? `/visits/${h.id}/cancel` : h.kind === 'order' ? `/orders/${h.id}/cancel` : `/actions/${h.id}/cancel`;
      enqueue({ kind: h.kind === 'visit' ? 'visitUndo' : h.kind === 'order' ? 'orderCancel' : 'undo', title: `${titleOf(h)} bekor qilindi`, shopId: h.customer_id, shop: h.shop, sum: h.sum, method: 'POST', path, body: { reason }, ref });
      toast('Bekor qilindi'); nav.back();
    });
  };
  const may = !gone && h.status !== 'cancelled' && (q ? true : h.id != null && !h.item && !h.block);
  const edit = h.kind === 'order' && shop?.orders.find((o) => (h.id ? o.id === h.id : o.item === h.item) && o.status === 'new' && !o.confirmed && !o.locked);
  const pay = h.payment;
  return (
    <Screen title={titleOf(h)} right={shop?.phone ? <HeadBtn icon="phone" label="Qo'ng'iroq" onPress={() => call(shop.phone)} /> : null}>
      <Row left={<ShopPhoto shop={shop} size={42} />} label={raw(h.shop)} sub={`${dayName(h.kind === 'order' ? dayOf(Date.parse(h.at)) : h.day)}, soat ${hm(h.at)}${h.number ? ` · №${h.number}` : ''}`} onPress={shop ? () => nav.go('shop', { shopId: shop.id }) : undefined} badge={<Mark h={h} st={st} />} />
      {h.kind === 'order' ? <Warn tone="info" icon="calendar" text={`Yetkazish kuni: ${dayName(h.day)}`} /> : null}
      {h.skip_reason ? <Warn tone="err" text={`Sababi: ${h.skip_reason}`} /> : null}
      {pay && pay.card + pay.bank > 0 && h.status !== 'cancelled' && (pay.wait || pay.done === false) ? <Warn icon="clock" text="Karta / bank to'lovi rahbar tasdig'ini kutmoqda: tasdiqlangach do'kon qarzidan va sizning qarzingizdan ayiriladi" /> : null}
      {pay?.rejected ? <Warn tone="err" text={`Onlayn to'lov (${som(pay.rejected.card + pay.rejected.bank)} so'm) qabul qilinmadi: ${raw(pay.rejected.reason)}`} /> : null}
      {h.lines?.length ? <Table title="Mahsulotlar" head={['Mahsulot', 'Soni', 'Narxi', 'Summa']} rows={h.lines.map((l) => { const p = l.price ?? shop?.prices[l.product_id]; return [raw(l.product), `${num(l.qty)}${l.unit && l.unit !== 'dona' ? ` ${l.unit}` : ''}`, p == null ? '—' : som(p), p == null ? '—' : som(l.qty * p)]; })} /> : null}
      {docs.map((d) => <Row key={d.key} icon={KIND[d.kind][1]} label={KIND[d.kind][0]} right={som(d.sum)} onPress={() => nav.go('detail', { key: d.key, row: d })} />)}
      {h.kind !== 'visit' || h.status !== 'skipped' ? (
        <View style={[box, { padding: 12, gap: 8 }]}>
          {h.lines?.length ? <Line l="Jami soni" v={num(h.lines.reduce((a, l) => a + l.qty, 0))} /> : null}
          {pay ? [['cash', 'Naqd'], ['card', 'Karta'], ['bank', 'Bank']].filter(([k]) => pay[k] > 0).map(([k, l]) => <Line key={k} l={`To'lov usuli: ${l}`} v={som(pay[k])} />) : null}
          {h.kind === 'visit' ? <Line l="To'langan" v={som(h.paid ?? 0)} /> : <Line l="Jami summa" bold v={`${sumText(st, h)} so'm`} color={C.accent} />}
          {h.debt_before != null ? <Line l="Oldingi qarz" v={som(h.debt_before)} /> : null}
          {h.debt_after != null ? <Line l="Keyingi qarz" v={som(h.debt_after)} /> : null}
          {h.note ? <Line l="Izoh" v={raw(h.note)} /> : null}
          {h.cancel_reason ? <Line l="Bekor qilish sababi" v={raw(h.cancel_reason)} /> : null}
        </View>
      ) : null}
      {q?.err ? <Warn tone="err" text={q.err} onPress={() => nav.go('sync')} /> : null}
      {edit && st.perms.order_edit ? <Btn kind="ghost" icon="pencil" label="O'zgartirish" onPress={() => nav.go('order', { shopId: shop.id, order: edit })} /> : null}
      {may ? <Btn kind="red" icon="x" label="Bekor qilish" onPress={cancel} /> : h.status !== 'cancelled' && h.block && !h.item ? <Muted style={{ textAlign: 'center' }}>{h.block}</Muted> : null}
    </Screen>
  );
}
// an action that has not reached the server: taken off the phone, the accounts go back
function dropOp(o, after) {
  ask({ title: 'Amal bekor qilinsinmi?', text: `${[o.shop && raw(o.shop), o.title].filter(Boolean).join(', ')}${o.sum ? `, ${som(o.sum)} so'm` : ''}. ${o.kind === 'visit' ? "Kiritilganlar yo'qolmaydi: tashrif qoralamaga qaytadi." : "Serverga yuborilmagan: telefondan o'chadi va hisobga kirmaydi."}`,
    opts: [{ t: 'Ha, bekor qilish', kind: 'red', fn: async () => {
      try { const r = await removeOp(o.id); toast(r === 'gone' ? 'Amal bekor qilindi' : "Bu amal serverga yetib borgan. Uni Amallar tarixidan bekor qiling"); after?.(); } catch (e) { alertBox("Hozir bekor qilib bo'lmaydi", e.message); }
    } }, { t: "Yo'q" }] });
}

// ---------------------------------------------------------------- prices
function Prices({ list, foot, sub, value, onChange, editable }) {
  const [q, setQ] = useState('');
  return <>
    {list.length > 7 ? <Search value={q} onChange={setQ} placeholder="Mahsulot qidirish" /> : null}
    {list.filter((p) => found(p.name, q)).map((p) => (editable ? <ProductInput key={p.id} fmt="sum" product={p} sub={sub(p)} value={value(p)} onChange={(v) => onChange(p.id, v)} />
      : <Row key={p.id} icon="milk" label={raw(p.name)} sub={sub(p)} right={som(value(p))} />))}
    {!list.length ? <Empty icon="tags" text="Sotuvdagi mahsulot yo'q" /> : null}
    {foot}
  </>;
}
export function ShopPrices({ shopId }) {
  const st = useAgent(); const nav = useNav(); const shop = st.shop(shopId); const [v, setV] = useState({});
  const list = byMine(st.std); const edit = !!st.perms.shop_price;
  const sample = () => pickShop(st, (id) => {
    const from = st.shop(id); if (!from) return;
    setV(Object.fromEntries(list.map((p) => [p.id, from.prices[p.id] ?? p.standard]))); toast("Narxlar qo'yildi. Tekshirib, saqlang");
  }, { title: "Qaysi do'kon narxlari?", only: (s) => s.id !== shop?.id });
  const val = (p) => (p.id in v ? v[p.id] : shop?.prices[p.id] ?? p.standard);
  const save = () => {
    const items = list.filter((p) => p.id in v && v[p.id] !== (shop.prices[p.id] ?? p.standard)).map((p) => ({ productId: p.id, price: v[p.id] }));
    if (items.some((i) => !(i.price > 0))) { toast('Narxni yozing'); return; }
    if (!items.length) { nav.back(); return; }
    enqueue({ kind: 'shopPrice', title: "Do'kon narxlari", shopId: shop.id, method: 'PUT', path: '/my/shops/:shop/prices', body: { items } });
    toast('Narxlar saqlandi'); nav.back();
  };
  return (
    <Screen title="Do'kon narxlari" foot={edit ? <Btn icon="check" label="Saqlash" onPress={save} /> : null}>
      <Muted>{raw(shop?.name)}</Muted>
      {!edit ? <Warn text="Narxni o'zgartirishga ruxsat berilmagan, faqat ko'rish mumkin" /> : <Btn kind="ghost" icon="wand" label="Standart narxlarni qo'yish" onPress={() => setV(Object.fromEntries(list.map((p) => [p.id, p.standard])))} />}
      {edit && st.shops.length > 1 ? <Btn kind="ghost" icon="copy" label="Boshqa do'kondan namuna" onPress={sample} /> : null}
      <Prices list={list} editable={edit} value={val} onChange={(id, x) => setV({ ...v, [id]: x })} sub={(p) => `Standart ${som(p.standard)}${p.price1 == null ? '' : ` · 1-narx ${som(p.price1)}`}`} />
    </Screen>
  );
}
export function MyPrices() {
  const st = useAgent(); const [on, setOn] = useState(false); const [v, setV] = useState({});
  const save = () => {
    const items = st.std.filter((p) => p.id in v && v[p.id] !== p.standard).map((p) => ({ productId: p.id, price: v[p.id] }));
    if (items.some((i) => !(i.price > 0))) { toast('Narxni yozing'); return; }
    setOn(false); setV({}); if (!items.length) return;
    enqueue({ kind: 'std', title: 'Standart narxlarim', method: 'PUT', path: '/my/prices', body: { items } });
    toast("Standart narx saqlandi: o'zingiz va do'konlaringiz uchun");
  };
  return (
    <Screen title="Narxlar" right={st.perms.shop_price && !on ? <HeadBtn icon="pencil" label="O'zgartirish" onPress={() => setOn(true)} /> : null}
      foot={on ? <View style={{ flexDirection: 'row', gap: 8 }}><Btn kind="ghost" style={{ flex: 1 }} label="Bekor qilish" onPress={() => { setOn(false); setV({}); }} /><Btn style={{ flex: 1 }} icon="check" label="Saqlash" onPress={save} /></View> : null}>
      <Muted>{on ? "Do'konlarga sotadigan standart narxingizni yozing. O'z narxi qo'yilgan do'kon o'z narxida qoladi." : "O'ngda do'konlarga standart narx, tagida 1-narx (kompaniyadan olish narxi)."}</Muted>
      <Prices list={byMine(st.std)} editable={on} value={(p) => (p.id in v ? v[p.id] : p.standard)} onChange={(id, x) => setV({ ...v, [id]: x })} sub={(p) => (p.price1 == null ? null : `1-narx ${som(p.price1)}`)} />
      {!on ? <Table title="1-narx o'zgarishlari" head={['Mahsulot', 'Eski', 'Yangi']} empty="O'zgarish bo'lmagan" rows={st.price1log.map((x) => [{ t: raw(x.product), sub: dm(dayOf(Date.parse(x.at))) }, x.old == null ? '—' : som(x.old), x.price == null ? '—' : som(x.price)])} /> : null}
    </Screen>
  );
}

// ---------------------------------------------------------------- statements
// One row of a statement or of a list of hand-overs, in full: { title, label, value, color, rows, lines }
export function Info({ title, label, value, color, rows = [], lines = [] }) {
  return (
    <Screen title={title}>
      {value != null ? <Figure wide label={label} value={value} color={color} /> : null}
      <View style={[box, { padding: 12, gap: 8 }]}>{rows.filter((r) => r && r[1]).map(([l, v]) => <Line key={l} l={l} v={v} />)}</View>
      {lines.length ? <Table title="Mahsulotlar" head={['Mahsulot', 'Soni', 'Narxi', 'Summa']} rows={[...lines.map((l) => [raw(l.product), `${num(l.qty)}${l.unit && l.unit !== 'dona' ? ` ${l.unit}` : ''}`, l.price == null ? '—' : som(l.price), l.price == null ? '—' : som(l.qty * l.price)]),
        ['Jami', num(lines.reduce((a, l) => a + l.qty, 0)), '', som(sumOf(lines))]]} /> : null}
    </Screen>
  );
}
function Statement({ title, now, label, path, row, info }) {
  const st = useAgent(); const nav = useNav(); const [p, setP] = useState([addDays(st.today, -6), st.today]);
  const r = useRemote(path && `${path}?from=${p[0]}&to=${p[1]}`); const d = r.data;
  const list = [...(d?.rows ?? [])].reverse();
  return (
    <Screen title={title}>
      <Figure wide label={label} value={som(now)} />
      <Period from={p[0]} to={p[1]} onChange={(a, b) => setP([a, b])} />
      <Net r={r} />
      <Grid><Figure label="Davr boshida" value={d ? som(d.before) : '…'} /><Figure label="Davr oxirida" value={d ? som(d.after) : '…'} /></Grid>
      <Table title="Harakatlar" head={['Nima', 'Summa', 'Qoldiq']} empty={r.busy ? 'Yuklanmoqda…' : "Bu davrda harakat yo'q"} rows={list.map(row)} onRow={(i) => nav.go('info', info(list[i]))} />
      {list.length ? <Muted>Amalni bossangiz, tafsiloti ochiladi.</Muted> : null}
    </Screen>
  );
}
const when = (x) => `${dm(dayOf(Date.parse(x.at)))}, ${hm(x.at)}`;
export function MyStatement() {
  const st = useAgent();
  // the whole account with the company: loads, the till, payments, set balances
  const sub = (x) => [when(x), x.doc && raw(x.doc), x.role !== 'agent' && x.role_label, x.note && x.kind !== 'balance_set' && raw(x.note), x.lines?.length ? `${x.lines.length} xil mahsulot` : null].filter(Boolean).join(' · ');
  const what = (x) => x.kind_label.replace(/ \(.*\)$/, '');
  const info = (x) => ({ title: what(x), label: x.amount > 0 ? 'Qarzim oshdi' : 'Qarzim kamaydi', value: som(Math.abs(x.amount)), color: x.amount > 0 ? C.err : C.ok, lines: x.lines ?? [],
    rows: [['Vaqti', when(x)], ['Hujjat', x.doc && raw(x.doc)], ['Turi', x.role !== 'agent' ? x.role_label : null], ['Izoh', x.note && raw(x.note)], ['Kim yozdi', x.by && raw(x.by)], ['Oldingi qoldiq', som(x.balance - x.amount)], ['Keyingi qoldiq', som(x.balance)]] });
  return <Statement title="Akt sverka" label={st.owe < 0 ? 'Kompaniya mendan qarz, hozir' : 'Kompaniyaga qarzim, hozir'} now={Math.abs(st.owe)} path="/my/statement" info={info} row={(x) => [{ t: what(x), sub: sub(x) }, { t: signed(x.amount), color: x.amount > 0 ? C.err : C.ok }, som(x.balance)]} />;
}
export function ShopStatement({ shopId }) {
  const st = useAgent(); const shop = st.shop(shopId);
  return <Statement title="Do'kon akt sverkasi" label={`${raw(shop?.name)}: qarzi, hozir`} now={shop?.balance ?? 0} path={typeof shop?.id === 'number' ? `/my/shops/${shop.id}/statement` : null}
    info={(x) => { const a = x.debit - x.credit; return { title: x.kind_label, label: a > 0 ? "Do'kon qarzi oshdi" : "Do'kon qarzi kamaydi", value: som(Math.abs(a)), color: a > 0 ? C.err : C.ok, lines: x.lines ?? [],
      rows: [['Vaqti', when(x)], ['Hujjat', x.doc && raw(x.doc)], ...[['cash', 'Naqd'], ['card', 'Karta'], ['bank', 'Bank']].map(([k, l]) => x.pay?.[k] > 0 && [l, som(x.pay[k])]), ['Izoh', x.note && raw(x.note)], ['Oldingi qarz', som(x.balance - a)], ['Keyingi qarz', som(x.balance)]] }; }}
    row={(x) => { const a = x.debit - x.credit; return [{ t: x.kind_label, sub: `${when(x)}${x.note ? ` · ${raw(x.note)}` : ''}` }, { t: signed(a), color: a > 0 ? C.err : C.ok }, som(x.balance)]; }} />;
}

// ---------------------------------------------------------------- money to the company
const handRows = (list, what) => list.slice(0, 20).map((x) => [{ t: what(x), sub: [atOf(x) && `${dm(dayOf(Date.parse(atOf(x))))}, ${hm(atOf(x))}`, x.item ? 'sinxronlanmagan' : null, x.note && raw(x.note), x.reject_reason && `sababi: ${raw(x.reject_reason)}`].filter(Boolean).join(' · ') }, som(x.amount), { t: HAND[x.status]?.[0] ?? x.status, color: HAND[x.status]?.[1] }]);
const handInfo = (x, title, more = []) => ({ title, label: 'Summa', value: som(x.amount), rows: [['Yuborilgan', whenOf(atOf(x))], ...more, ['Holati', HAND[x.status]?.[0] ?? x.status], ['Javob vaqti', whenOf(x.decided_at)], ['Izoh', x.note && raw(x.note)], ['Sababi', x.reject_reason && raw(x.reject_reason)], ['Sinxronlash', x.item ? 'Hali yuborilmagan' : null]] });
export function Cash() {
  const st = useAgent(); const nav = useNav(); const [sum, setSum] = useState(0); const [note, setNote] = useState('');
  const send = () => {
    if (!(sum > 0)) { toast('Summani kiriting'); return; }
    if (sum > st.cashFree) { alertBox("Kassada buncha pul yo'q", `Topshirish mumkin: ${som(st.cashFree)} so'm`); return; }
    ask({ title: 'Kassa topshirilsinmi?', text: `${som(sum)} so'm rahbarga yuboriladi. U qabul qilguncha pul sizning kassangizda band turadi.`, opts: [{ t: 'Topshirish', kind: 'main', fn: () => {
      enqueue({ kind: 'cash', title: 'Kassa topshirish', sum, method: 'POST', path: '/my/cash', body: { amount: sum, note: note.trim() || undefined } }); setSum(0); setNote(''); toast('Rahbarga yuborildi');
    } }, { t: 'Yopish' }] });
  };
  return (
    <Screen title="Kassa topshirish" foot={<Btn icon="send" label="Topshirish" onPress={send} />}>
      <Grid><Figure label="Kassada bor" value={som(st.cashFree)} /><Figure label="Kompaniyaga qarzim" value={som(st.owe)} /></Grid>
      <Field label="Summani yozing" icon="cash" fmt="sum" value={sum} onChange={setSum} />
      <Field label="Izoh (majburiy emas)" icon="message" value={note} onChange={setNote} />
      {st.cashFree > 0 ? <Btn kind="ghost" label={`Hammasini topshirish: ${som(st.cashFree)}`} onPress={() => setSum(Math.floor(st.cashFree))} /> : null}
      <Table title="Topshirganlarim" head={['Nima', 'Summa', 'Holati']} rows={handRows(st.handovers, () => 'Naqd')} onRow={(i) => nav.go('info', handInfo(st.handovers[i], 'Kassa topshirish'))} />
    </Screen>
  );
}
export function Expense() {
  const st = useAgent(); const nav = useNav(); const types = st.expenseTypes; const [type, setType] = useState(types.length === 1 ? types[0].id : null); const [sum, setSum] = useState(0); const [note, setNote] = useState('');
  const send = () => {
    if (!type) { toast('Xarajat turini tanlang'); return; }
    if (!(sum > 0)) { toast('Summani kiriting'); return; }
    if (sum > st.cashFree) { alertBox("Kassada buncha pul yo'q", `Kassada bor: ${som(st.cashFree)} so'm`); return; }
    enqueue({ kind: 'expense', title: `Xarajat: ${types.find((x) => x.id === type)?.name}`, sum, method: 'POST', path: '/my/expenses', body: { typeId: type, amount: sum, note: note.trim() || undefined } });
    setSum(0); setNote(''); toast('Xarajat rahbarga yuborildi');
  };
  return (
    <Screen title="Xarajat yozish" foot={<Btn icon="check" label="Yuborish" onPress={send} />}>
      <Figure wide label="Kassada bor" value={som(st.cashFree)} unit="so'm" />
      <Row icon="gas-station" label={type ? raw(types.find((x) => x.id === type)?.name) : 'Xarajat turini tanlang'} onPress={() => choose({ title: 'Xarajat turi', items: types.map((x) => ({ key: x.id, label: x.name })), fn: setType })} />
      <Field label="Summani yozing" icon="cash" fmt="sum" value={sum} onChange={setSum} />
      <Field label="Izoh (majburiy emas)" icon="message" value={note} onChange={setNote} />
      <Muted>Rahbar qabul qilgach, pul kassangizdan chiqadi va kompaniyaga qarzingiz shunchaga kamayadi.</Muted>
      <Table title="Xarajatlarim" head={['Nima', 'Summa', 'Holati']} rows={handRows(st.expenses, (x) => raw(x.type))} onRow={(i) => nav.go('info', handInfo(st.expenses[i], 'Xarajat', [['Turi', raw(st.expenses[i].type)]]))} />
    </Screen>
  );
}

// "Foydani olish": the agent's own profit out of their own cashbox, at once. What they owe the
// company and what the shops owe stay as they are.
export function Profit() {
  const st = useAgent(); const [sum, setSum] = useState(0); const [note, setNote] = useState('');
  const take = (n) => {
    if (!(n > 0)) { toast('Summani kiriting'); return; }
    if (n > st.left) { alertBox("Buncha foyda yo'q", `Hali olinmagan foyda: ${som(Math.max(0, st.left))} so'm`); return; }
    if (n > st.cashFree) { alertBox("Kassada buncha pul yo'q", `Kassada bor: ${som(st.cashFree)} so'm`); return; }
    ask({ title: 'Foyda olinsinmi?', text: `${som(n)} so'm kassangizdan chiqadi. Kompaniyaga qarzingiz va do'konlar qarzi o'zgarmaydi.`, opts: [{ t: 'Olish', kind: 'main', fn: () => {
      enqueue({ kind: 'profitTake', title: 'Foyda olish', sum: n, method: 'POST', path: '/my/profit-takes', body: { amount: n, note: note.trim() || undefined } }); setSum(0); setNote(''); toast('Foyda olindi');
    } }, { t: 'Yopish' }] });
  };
  const today = Math.floor(Math.max(0, Math.min(st.profit, st.left))); // nothing that is taken already
  const short = st.left > st.cashFree; // the profit is there, the money is not in the cashbox yet
  return (
    <Screen title="Foydani olish" foot={<Btn icon="check" label="Foydani olish" onPress={() => take(sum)} />}>
      <Figure wide label="Hali olinmagan foyda" value={som(st.left)} unit="so'm" color={st.left < 0 ? C.err : undefined} />
      <Grid><Figure label="Kassada bor" value={som(st.cashFree)} /><Figure label="Bugungi foyda" value={som(st.profit)} color={C.ok} /></Grid>
      {st.left < 0 ? <Warn text="Foyda olingandan keyin do'kondan mahsulot qaytgan. Keyingi savdo foydasi avval shu farqni yopadi." /> : null}
      {st.canTake > 0 ? <Btn kind="ghost" icon="coin" label={short ? `Kassada borini olish: ${som(st.canTake)}` : `Barcha olinmagan foydani olish: ${som(st.canTake)}`} onPress={() => take(st.canTake)} /> : null}
      {short && st.left > 0 ? <Muted>Kassada hozir shuncha bor. Foydaning qolganini kassaga pul tushgach olasiz.</Muted> : null}
      <Field label="Summani yozing" icon="cash" fmt="sum" value={sum} onChange={setSum} />
      {today > 0 ? <Btn kind="ghost" label={`Bugungi foyda: ${som(today)}`} onPress={() => setSum(today)} /> : null}
      <Field label="Izoh (majburiy emas)" icon="message" value={note} onChange={setNote} />
      <Table title="Olingan foyda tarixi" head={['Vaqt', 'Summa', 'Holati']} empty="Hali foyda olinmagan" rows={st.takes.map((x) => {
        const q = x.item && st.queue.find((i) => i.id === x.item && i.st !== 'ok');
        return [{ t: `${dm(x.day)}, ${hm(atOf(x))}`, sub: [x.note && raw(x.note), x.cancel_reason && `sababi: ${raw(x.cancel_reason)}`].filter(Boolean).join(' · ') || undefined }, som(x.amount),
          x.status === 'cancelled' ? { t: 'Bekor qilindi', color: C.muted } : q ? { t: q.st === 'err' ? 'Rad etildi' : 'Sinxronlanmagan', color: q.st === 'err' ? C.err : C.warn } : { t: 'Olindi', color: C.ok }];
      })} />
    </Screen>
  );
}

// ---------------------------------------------------------------- goods back to the warehouse
export function Back() {
  const st = useAgent(); const nav = useNav();
  const [q, setQ] = useState({}); const [crates, setCrates] = useState(null);
  const open = openVisits(st); const waits = st.returns.find((r) => r.status === 'sent');
  const clean = Object.keys(st.free).filter((id) => st.free[id] > 0); const exp = Object.keys(st.expFree).filter((id) => st.expFree[id] > 0);
  const p1 = (id) => st.price1[id];
  const lines = [...clean.map((id) => ['clean', id]), ...exp.map((id) => ['expired', id])].map(([place, id]) => ({ place, productId: Number(id), qty: q[`${place}${id}`] ?? 0, price: p1(id) ?? 0 })).filter((l) => l.qty > 0);
  const sum = sumOf(lines); const n = lines.reduce((a, l) => a + l.qty, 0);
  const item = (place, id, max) => <ProductInput key={place + id} product={st.product[id] ?? { id, name: nameOf(st, id) }} value={q[place + id] ?? null} max={max} onChange={(v) => setQ({ ...q, [place + id]: v })} sub={`${place === 'clean' ? "Bo'sh" : 'Mashinada'} ${num(max)} ${unitOf(st.product[id]?.unit)}${p1(id) == null ? '' : ` · ${som(p1(id))}`}`} />;
  const all = () => { setQ(Object.fromEntries([...clean.map((id) => [`clean${id}`, st.free[id]]), ...exp.map((id) => [`expired${id}`, st.expFree[id]])])); setCrates(st.cratesFree); };
  const send = () => {
    if (crates == null) { toast("Savat sonini yozing: bo'lmasa 0"); return; }
    if (!lines.length && !crates) { toast('Qaytariladigan mahsulot yoki savat sonini yozing'); return; }
    ask({ title: 'Omborga yuborilsinmi?', text: `${num(n)} ta mahsulot, 1-narxda ${som(sum)} so'm, ${num(crates)} ta savat. Omborchi qabul qilgach, qarzingiz shunchaga kamayadi.`, opts: [{ t: 'Yuborish', kind: 'main', fn: () => {
      enqueue({ kind: 'back', title: 'Omborga qaytarish', sum, method: 'POST', path: '/my/return', body: { crates, lines: lines.map(({ price, ...l }) => l) } }); toast('Omborchiga yuborildi'); nav.back();
    } }, { t: 'Yopish' }] });
  };
  const blocked = open.length || waits;
  const worth = (r) => r.sum1 ?? sumOf((r.lines ?? []).map((l) => ({ qty: l.qty, price: p1(l.product_id) })));
  return (
    <Screen title="Omborga qaytarish" foot={blocked ? null : <><Total icon="truck-return" label="Jami, 1-narxda" qty={n} sum={sum} /><Btn icon="check" label="Omborga yuborish" onPress={send} /></>}>
      {open.length ? <Warn text={`Yakunlanmagan tashrif bor: ${open.slice(0, 4).map((x) => raw(x.shop.name)).join(', ')}${open.length > 4 ? ` va yana ${open.length - 4} ta` : ''}. Avval ularni yakunlang yoki bekor qiling.`} onPress={() => nav.tab('route')} /> : null}
      {!open.length && waits ? <Warn icon="clock" text="Oldingi qaytarishni omborchi hali qabul qilmagan" /> : null}
      {!blocked ? <>
        <Btn kind="ghost" icon="checks" label="Hammasini tanlash" onPress={all} />
        <Title>Yangi mahsulot</Title>
        {clean.map((id) => item('clean', id, st.free[id]))}{!clean.length ? <Muted>Bo'sh mahsulot yo'q</Muted> : null}
        <Title>Muddati o'tgan</Title>
        {exp.map((id) => item('expired', id, st.expFree[id]))}{!exp.length ? <Muted>Do'kondan qaytgan mahsulot yo'q</Muted> : null}
        <Title>Savat</Title>
        <ProductInput icon="basket" product={{ id: 'crate', name: t('Savat'), unit: 'dona' }} sub={`Mashinada ${num(st.cratesFree)} ta. Yozish shart, bo'lmasa 0`} value={crates} max={st.cratesFree} onChange={setCrates} />
        <View style={{ flexDirection: 'row' }}><Btn kind="ghost" label="Savat yo'q: 0" onPress={() => setCrates(0)} style={{ flex: 1 }} /></View>
        {crates === 0 ? <Muted>Savat: 0 ta yozildi</Muted> : null}
      </> : null}
      <Table title="Yuborganlarim" head={['Nima', 'Summa', 'Holati']} onRow={(i) => { const r = st.returns[i]; nav.go('info', { ...handInfo({ ...r, amount: worth(r) }, 'Omborga qaytarish', [['Raqami', r.number && `№${r.number}`], ['Savat', `${num(r.crates ?? 0)} ta`]]), label: 'Jami, 1-narxda',
        lines: (r.lines ?? []).map((l) => ({ product: `${l.product ?? nameOf(st, l.product_id)}${(l.kind ?? l.place) === 'expired' ? " (muddati o'tgan)" : ''}`, unit: l.unit, qty: l.qty, price: l.price1 ?? l.price ?? p1(l.product_id) })) }); }} rows={st.returns.slice(0, 15).map((r) => [{ t: r.number ? `№${r.number}` : 'Qaytarish', sub: [atOf(r) && `${dm(dayOf(Date.parse(atOf(r))))}, ${hm(atOf(r))}`, `${num(r.total ?? (r.lines ?? []).reduce((a, l) => a + l.qty, 0))} ta`, r.crates ? `${num(r.crates)} savat` : null, r.item ? 'sinxronlanmagan' : null, r.reject_reason && `sababi: ${raw(r.reject_reason)}`].filter(Boolean).join(' · ') }, som(worth(r)), { t: HAND[r.status]?.[0] ?? r.status, color: HAND[r.status]?.[1] }])} />
    </Screen>
  );
}

// ---------------------------------------------------------------- a shop's data
let WebViewCmp = null;
if (Platform.OS !== 'web') { try { WebViewCmp = require('react-native-webview').WebView; } catch { /* dev */ } }
export function MapPick({ lat, lng, name, onPick }) {
  const nav = useNav();
  const url = mapPickerUrl({ lat, lng, name });
  const take = (x) => { let d = null; try { d = typeof x === 'string' ? JSON.parse(x) : x; } catch { /* not ours */ } if (d?.ok) onPick({ lat: d.lat, lng: d.lng }); nav.back(); };
  useEffect(() => {
    if (Platform.OS !== 'web') return undefined;
    const f = (e) => { if (e.origin === window.location.origin && e.data?.yayaMap) take(e.data.yayaMap); };
    window.addEventListener('message', f); return () => window.removeEventListener('message', f);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Screen title="Do'kon joyi" pad={false}>
      {Platform.OS === 'web' ? createElement('iframe', { src: url, style: { flex: 1, border: 0, width: '100%' }, title: 'Xarita' }) : WebViewCmp ? <WebViewCmp source={{ uri: url }} geolocationEnabled style={{ flex: 1 }} onMessage={(e) => take(e.nativeEvent.data)} /> : null}
    </Screen>
  );
}
function ShopForm({ title, shop, mayPhone, mayPlace, label, onSave, children }) {
  const st = useAgent(); const nav = useNav(); const [busy, setBusy] = useState(false);
  const [v, set] = useState({ name: shop?.name ?? '', phone: tel(shop?.phone ?? ''), owner: shop?.owner ?? '', region: shop?.region ?? null, address: shop?.address ?? '', lat: shop?.lat ?? null, lng: shop?.lng ?? null, photo: undefined });
  const up = (p) => set((x) => ({ ...x, ...p })); const mustPhone = !!st.settings.shop_phone_required;
  // konstruktor 51.18: the phone and the map point are only seen (a shop being added is not locked)
  const lock = !!shop && !!st.perms.shop_lock; const telOk = mayPhone && !lock; const pinOk = mayPlace && !lock;
  const pic = v.photo === undefined ? null : v.photo;
  const photo = async () => {
    if (!mayPhone) return;
    try { const p = await pickPhoto(); if (p) up({ photo: p }); } catch (e) { toast(e.message || "Rasmni ochib bo'lmadi"); }
  };
  const here = async () => { setBusy(true); const p = await getOnce(); setBusy(false); if (p) { up({ lat: p.lat, lng: p.lng }); toast('Joylashuv belgilandi: hozir turgan joyingiz'); } else toast("Joylashuvni olib bo'lmadi. Telefonda GPS yoqilganini tekshiring"); };
  const save = () => {
    if (!v.name.trim()) { toast("Do'kon nomini yozing"); return; }
    const key = (x) => String(x ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
    if ([...st.shops, ...st.pending].some((x) => x.id !== shop?.id && key(x.name) === key(v.name))) { toast('Bu nom allaqachon mavjud'); return; }
    // the phone may be left empty unless the company asks for it; a half-written one never goes
    const d = digits(v.phone); const empty = !d || d === '998';
    if (telOk && empty && mustPhone && (!shop || shop.phone)) { toast('Telefon raqamini yozing'); return; }
    if (telOk && !empty && d.length < 12) { toast("Telefon raqamini to'liq yozing"); return; }
    onSave({ ...v, name: v.name.trim(), owner: v.owner.trim(), address: v.address.trim(), phone: empty ? '' : `+${d}` });
  };
  return (
    <Screen title={title} right={shop?.phone ? <HeadBtn icon="phone" label="Qo'ng'iroq" onPress={() => call(v.phone)} /> : null} foot={mayPhone || mayPlace ? <Btn icon="check" label={label} onPress={save} /> : null}>
      {!mayPhone && !mayPlace ? <Warn text="O'zgartirishga ruxsat berilmagan, faqat ko'rish mumkin" /> : null}
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
        <Pressable onPress={photo} disabled={!mayPhone} accessibilityLabel="Do'kon rasmi">
          {pic ? <Image source={{ uri: pic }} style={{ width: 84, height: 84, borderRadius: 16 }} /> : <ShopPhoto shop={shop} size={84} />}
          {mayPhone ? <View style={{ position: 'absolute', right: -4, bottom: -4, backgroundColor: C.accent, borderRadius: 14, padding: 5 }}><Icon n="camera" size={16} color="#fff" /></View> : null}
        </Pressable>
        <View style={{ flex: 1 }}><Field label="Do'kon nomi" value={v.name} onChange={(x) => up({ name: x })} disabled={!mayPhone} /></View>
      </View>
      <Field label={mustPhone ? 'Telefon raqami' : 'Telefon raqami (ixtiyoriy)'} icon="phone" fmt="tel" placeholder={mustPhone ? '+998 90 123 45 67' : 'Telefon (ixtiyoriy)'} value={v.phone} onChange={(x) => up({ phone: x })} disabled={!telOk} />
      <Field label="Do'kon egasining ismi" icon="user" value={v.owner} onChange={(x) => up({ owner: x })} disabled={!mayPhone} />
      <Row icon="map-2" label={v.region ? raw(v.region) : 'Hududni tanlang'} sub={v.region ? 'Hudud' : null} onPress={mayPlace ? () => choose({ title: 'Hudud', empty: "Hududlar panelda yozilmagan", items: st.options.regions.map((r) => ({ key: r, label: r })), fn: (r) => up({ region: r }) }) : undefined} />
      <Field label="Manzil" icon="map-pin" placeholder="Ko'cha, uy, mo'ljal" value={v.address} onChange={(x) => up({ address: x })} disabled={!mayPlace} />
      {mayPlace ? <Btn kind="ghost" icon="current-location" disabled={busy || lock} label={busy ? 'Aniqlanmoqda…' : 'Turgan joyimni belgilash'} onPress={here} /> : null}
      <Row icon="map-pin" tone={v.lat != null ? 'ok' : undefined} label={v.lat != null ? "Do'kon joyi belgilangan" : "Do'kon joyi belgilanmagan"} sub={pinOk ? "Xaritada ko'rish yoki to'g'rilash (internet kerak)" : null} onPress={pinOk ? () => nav.go('map', { lat: v.lat, lng: v.lng, name: v.name, onPick: up }) : undefined} />
      {lock ? <Muted>Telefon va joylashuvni o'zgartirishga ruxsat berilmagan</Muted> : null}
      {v.lat != null ? <Btn kind="ghost" icon="navigation" label="Yo'l" onPress={() => wayTo(v)} /> : null}
      {children}
    </Screen>
  );
}
export function ShopNew() {
  const nav = useNav(); const wait = !!useAgent().settings.shop_approval;
  return <ShopForm title="Yangi do'kon" mayPhone mayPlace label="Do'konni qo'shish" onSave={(v) => {
    const id = `n:${newId()}`;
    enqueue({ kind: 'shopAdd', title: "Yangi do'kon", shopId: id, shop: v.name, method: 'POST', path: '/my/shops', body: { name: v.name, phone: v.phone || undefined, owner: v.owner || undefined, region: v.region || undefined, address: v.address || undefined, ...(v.lat == null ? {} : { lat: v.lat, lng: v.lng }), ...(v.photo ? { photo: v.photo } : {}) } });
    if (wait) { toast("Do'kon rahbar tasdig'iga yuborildi"); nav.back(); return; }
    toast("Do'kon qo'shildi"); nav.replace('shop', { shopId: id });
  }} />;
}
export function ShopInfo({ shopId }) {
  const st = useAgent(); const nav = useNav(); const s = st.shop(shopId);
  if (!s) return <Screen title="Ma'lumotlar"><Empty icon="building-store" text="Bu do'kon ro'yxatda yo'q" /></Screen>;
  return <ShopForm title="Ma'lumotlar" shop={s} mayPhone={!!st.perms.shop_phone} mayPlace={!!st.perms.shop_place} label="Saqlash" onSave={(v) => {
    const body = {}; const same = (a, b) => (a ?? '') === (b ?? '');
    if (st.perms.shop_phone) { if (!same(v.name, s.name)) body.name = v.name; if (!st.perms.shop_lock && digits(v.phone) !== digits(tel(s.phone))) body.phone = v.phone; if (!same(v.owner, s.owner)) body.owner = v.owner; if (v.photo !== undefined) body.photo = v.photo; }
    if (st.perms.shop_place) { if (!same(v.address, s.address)) body.address = v.address; if (!same(v.region, s.region)) body.region = v.region; if (!st.perms.shop_lock && (v.lat !== s.lat || v.lng !== s.lng)) { body.lat = v.lat; body.lng = v.lng; } }
    if (!Object.keys(body).length) { nav.back(); return; }
    enqueue({ kind: 'shopEdit', title: "Do'kon ma'lumoti", shopId: s.id, shop: v.name, method: 'PATCH', path: '/my/shops/:shop', body });
    toast("Do'kon ma'lumoti saqlandi"); nav.back();
  }}><InvBlock shop={s} /></ShopForm>;
}

// ---------------------------------------------------------------- Sozlama
export function Sorter({ list, onChange }) {
  const move = (i, n) => { const a = list.map((x) => x[0]); const [k] = a.splice(i, 1); a.splice(i + n, 0, k); onChange(a); };
  return <View style={{ gap: 6 }}>{list.map(([k, l, icon], i) => (
    <View key={k} style={[box, { flexDirection: 'row', alignItems: 'center', paddingLeft: 12, minHeight: 50, gap: 10 }]}>
      <Icon n={icon} /><Tx bold="600" style={{ flex: 1 }} grow={0.5}>{l}</Tx>
      <Pressable disabled={!i} onPress={() => move(i, -1)} accessibilityLabel="Tepaga" style={{ padding: 12, opacity: i ? 1 : 0.2 }}><Icon n="chevron-up" /></Pressable>
      <Pressable disabled={i === list.length - 1} onPress={() => move(i, 1)} accessibilityLabel="Pastga" style={{ padding: 12, opacity: i < list.length - 1 ? 1 : 0.2 }}><Icon n="chevron-down" /></Pressable>
    </View>
  ))}</View>;
}
// the agent's own order of the products: in every list where a quantity or a price is written
// konstruktor 39: a row held for 1 second lifts and goes where the finger takes it; the arrows work, too
export function ProductOrder() {
  const st = useAgent(); const [q, setQ] = useState(''); const list = byMine(st.std); const n = list.length;
  const to = (i, k) => { const a = list.map((p) => p.id); const [x] = a.splice(i, 1); a.splice(Math.max(0, Math.min(n - 1, k)), 0, x); setSettings({ prod: a }); };
  const b = (icon, label, off, fn) => <Pressable disabled={off} onPress={fn} accessibilityLabel={label} style={{ padding: 10, opacity: off ? 0.2 : 1 }}><Icon n={icon} /></Pressable>;
  const [drag, setDrag] = useState(null); // { i, dy }
  const ref = useRef({ drag: null, h: 58, to });
  ref.current.drag = drag; ref.current.to = to;
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponderCapture: () => !!ref.current.drag,
    onMoveShouldSetPanResponderCapture: () => !!ref.current.drag,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => { ref.current.moving = true; if (ref.current.drag) ref.current.y0 = e.nativeEvent.pageY - ref.current.drag.dy; },
    onPanResponderMove: (e) => { const d = ref.current.drag; if (d) { if (ref.current.y0 == null) ref.current.y0 = e.nativeEvent.pageY; setDrag({ ...d, dy: e.nativeEvent.pageY - ref.current.y0 }); } },
    onPanResponderRelease: () => { const d = ref.current.drag; ref.current.y0 = null; ref.current.moving = false; if (d) { const k = d.i + Math.round(d.dy / ref.current.h); if (k !== d.i) ref.current.to(d.i, k); } setDrag(null); },
    onPanResponderTerminate: () => { ref.current.y0 = null; ref.current.moving = false; setDrag(null); },
  })).current;
  const shift = (i) => {
    if (!drag || i === drag.i) return 0;
    const k = drag.i + Math.round(drag.dy / ref.current.h);
    if (drag.i < i && i <= k) return -ref.current.h;
    if (k <= i && i < drag.i) return ref.current.h;
    return 0;
  };
  return (
    <Screen title="Mahsulotlar tartibi" scroll={!drag}>
      <Muted>Sotuv, qaytarish, buyurtma va narxlarda mahsulotlar shu tartibda chiqadi. Yangi mahsulot oxiriga qo'shiladi.</Muted>
      <Muted>Mahsulotni 1 soniya bosib turing va yuqoriga yoki pastga suring. Strelkalar ham ishlaydi.</Muted>
      {n > 7 ? <Search value={q} onChange={setQ} placeholder="Mahsulot qidirish" /> : null}
      <View {...pan.panHandlers} style={{ gap: 8 }}>
      {list.map((p, i) => (found(p.name, q) ? (
        <Pressable key={p.id} delayLongPress={1000} disabled={!!q} onLongPress={() => { ref.current.y0 = null; setDrag({ i, dy: 0 }); }} onPressOut={() => setTimeout(() => { if (ref.current.drag && !ref.current.moving) setDrag(null); }, 30)}
          onLayout={(e) => { if (!i) ref.current.h = e.nativeEvent.layout.height + 8; }}
          style={[box, { flexDirection: 'row', alignItems: 'center', paddingLeft: 12, minHeight: 50, gap: 6, transform: [{ translateY: drag?.i === i ? drag.dy : shift(i) }] },
            drag?.i === i && { zIndex: 5, borderColor: C.accent, borderWidth: 2, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 8, elevation: 6 }]}>
          <Icon n="grip-vertical" size={18} color={C.placeholder} />
          <Tx bold="800" color={C.muted} grow={0.4} style={{ minWidth: 24 }}>{`${i + 1}`}</Tx><Tx bold="600" style={{ flex: 1 }} grow={0.5}>{raw(p.name)}</Tx>
          {b('arrow-bar-to-up', 'Eng tepaga', !i, () => to(i, 0))}{b('chevron-up', 'Tepaga', !i, () => to(i, i - 1))}{b('chevron-down', 'Pastga', i === n - 1, () => to(i, i + 1))}
        </Pressable>
      ) : null))}
      </View>
      {!n ? <Empty icon="milk" text="Sotuvdagi mahsulot yo'q" /> : null}
      {settings().prod ? <Btn kind="ghost" icon="rotate" label="Standart tartibga qaytarish" onPress={() => setSettings({ prod: null })} /> : null}
    </Screen>
  );
}
const VIEWS = [['row', 'Oddiy'], ['compact', 'Ixcham'], ['step', '+ / − tugmali'], ['grid', 'Rasmli plitka'], ['cat', 'Katalog']];
const CATS = [['list', "Ro'yxat"], ['big', 'Katta rasm'], ['tile', 'Plitka']];
// the version of the app and its last update (Avto yangilanish)
export function AppVersion() {
  const me = appInfo(); const [busy, setBusy] = useState(false); const [ready, setReady] = useState(false);
  if (!me.on) return null;
  const check = async () => {
    setBusy(true);
    try { const r = await checkUpdate(); setReady(r); if (!r) toast("Ilova eng yangi versiyada"); } catch { toast("Tekshirib bo'lmadi: internetni tekshiring"); }
    setBusy(false);
  };
  return <>
    <Title>Ilova versiyasi</Title>
    <Row icon="info-circle" label={`Yaya Agent ${me.version}`} sub={me.at ? `Oxirgi yangilanish: ${dm(dayOf(Date.parse(me.at)))}, ${hm(me.at)}` : "O'rnatilgan holicha"} />
    {ready ? <Btn icon="refresh" label="Yangilanishni qo'llash (ilova qayta ochiladi)" onPress={() => applyUpdate()} />
      : <Btn kind="ghost" icon="refresh" disabled={busy} label={busy ? 'Tekshirilmoqda…' : 'Yangilanishni tekshirish'} onPress={check} />}
  </>;
}
export function Settings({ tabs }) {
  const st = useAgent(); const nav = useNav(); const [try1, setTry] = useState({ a: 12 }); const c = settings(); const me = api.getSession()?.user; const [ok, setOk] = useState(true);
  useEffect(() => { notifyAllowed().then(setOk); }, []);
  const drafts = [...lateOf(st), ...routeOf(st, st.today)].filter((x) => x.state === 'open' && st.drafts[draftKey(x.shop.id, x.day)]).length;
  const out = () => (st.unsent.length || drafts ? ask({ title: st.unsent.length ? 'Avval sinxronlang' : 'Yakunlanmagan tashrif bor',
    text: [st.unsent.length && `${st.unsent.length} ta amal hali serverga yuborilmagan: ular hisobga kirmagan va rahbarga ko'rinmaydi.`, drafts && `${drafts} ta tashrif qoralamada turibdi.`, "Chiqib ketsangiz, ular faqat shu telefonda qoladi va shu yerda qayta kirganingizda davom etadi."].filter(Boolean).join(' '),
    opts: [st.unsent.length ? { t: 'Hozir sinxronlash', kind: 'main', fn: () => { sync(); nav.go('sync'); } } : { t: 'Marshrutni ochish', kind: 'main', fn: () => nav.tab('route') }, { t: 'Baribir chiqish', kind: 'red', fn: () => api.logout() }, { t: 'Yopish' }] }) : ask({ title: 'Hisobdan chiqilsinmi?', text: 'Qayta kirish uchun login va parol kerak bo\'ladi.', opts: [{ t: 'Chiqish', kind: 'red', fn: () => api.logout() }, { t: 'Yopish' }] }));
  return (
    <Screen title="Sozlama">
      <Title>Yozuv</Title>
      <Chips options={[[false, 'Lotin'], [true, 'Kirill']]} value={c.cyr} onChange={(x) => setSettings({ cyr: x })} />
      <Title>Matn kattaligi</Title>
      <Chips options={[[0, 'Oddiy'], [1, '1.5x'], [2, '2x']]} value={c.size} onChange={(x) => setSettings({ size: x })} />
      <Title>Mahsulotlar ko'rinishi</Title>
      <Muted>Sotuv, qaytarish va buyurtma yozayotganda. Namuna:</Muted>
      <Chips options={VIEWS} value={c.view} onChange={(x) => setSettings({ view: x })} />
      {c.view === 'cat' ? <><Muted>Katalog ko'rinishi: kartochkani bosganda pastdan oyna chiqadi, sonini o'sha yerda yozasiz.</Muted><Chips options={CATS} value={c.cat ?? 'list'} onChange={(x) => setSettings({ cat: x })} /></> : null}
      {(() => { const two = byMine(st.std).slice(0, 2).map((p, i) => <ProductInput key={p.id} view={c.view} product={p} price={p.standard} ordered={i ? null : 12} sub={som(p.standard)} value={try1[i ? 'b' : 'a'] ?? null} onChange={(n) => setTry({ ...try1, [i ? 'b' : 'a']: n })} />); return c.view === 'grid' || (c.view === 'cat' && c.cat === 'tile') ? <Grid>{two}</Grid> : two; })()}
      <Row icon="milk" label="Mahsulotlar tartibi" sub={c.prod ? "O'zim belgilagan tartib" : 'Standart tartib'} onPress={() => nav.go('prodOrder')} />
      <Title>Pastki bo'limlar tartibi</Title>
      <Sorter list={ordered(tabs, c.nav)} onChange={(x) => setSettings({ nav: x })} />
      <Title>Asosiy plitalari tartibi</Title>
      <Sorter list={ordered(TILES, c.tiles)} onChange={(x) => setSettings({ tiles: x })} />
      <Title>Tungi rejim</Title>
      <Chips options={[[false, 'Kunduzgi'], [true, 'Tungi']]} value={!!c.dark} onChange={(x) => setSettings({ dark: x })} />
      <AppVersion />
      <Btn kind="ghost" icon="rotate" label="Standart holatga qaytarish" onPress={() => { resetSettings(); toast('Sozlamalar standart holatga qaytdi'); }} />
      <Title>Hisob</Title>
      {!ok ? <Warn icon="bell" text="Bildirishnomalar o'chirilgan. Telefon sozlamalarida Yaya Agent uchun yoqing." /> : null}
      <Row icon="user-circle" label={raw(me?.name ?? me?.login)} sub={`Yaya Agent ${Constants.expoConfig?.version ?? ''}`} />
      <Btn kind="red" icon="logout" label="Hisobdan chiqish" onPress={out} />
    </Screen>
  );
}

// ---------------------------------------------------------------- Sinxronlash
const SY = { wait: ['Sinxronlanmagan', 'warn'], hold: ['Sinxronlanmagan', 'warn'], send: ['Yuborilmoqda', 'info'], err: ['Rad etildi', 'err'], ok: ['Sinxronlangan', 'ok'] };
// ---------------------------------------------------------------- Xabarlar (the bell of Asosiy)
// The push messages of the company. Seen here = read; "Hammasini o'qidim" empties the list.
// Vazifalarim (konstruktor 40): what the supervisor asked for
const TASK_ST = { open: ['Ochiq', 'info'], late: ["Muddati o'tgan", 'err'], done: ['Bajarildi', 'ok'] };
export function MyTasks() {
  const st = useAgent(); const nav = useNav();
  const done = (x) => askReason('Vazifa bajarildimi?', raw(x.text), ['Bajarildi'], (note) => { enqueue({ kind: 'taskDone', title: `Vazifa bajarildi: ${x.text}`, method: 'POST', path: `/my/tasks/${x.id}/done`, body: { note: note === 'Bajarildi' ? '' : note, at: new Date().toISOString() }, ref: { id: x.id } }); toast('Bajarildi deb belgilandi'); }, 'Izoh bilan bajarildi');
  return (
    <Screen title="Vazifalarim">
      {!st.tasks.length ? <Empty icon="checklist" text="Vazifa yo'q" /> : st.tasks.map((x) => (
        <View key={x.id} style={[box, { padding: 12, gap: 8 }, x.state === 'late' && { borderColor: C.err }]}>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}><Tx bold="700" size={16} style={{ flex: 1 }}>{raw(x.text)}</Tx><Badge text={TASK_ST[x.state][0]} tone={TASK_ST[x.state][1]} /></View>
          <Muted>{[`Muddati: ${dm(x.due)}`, x.done_at && `bajarildi: ${dm(dayOf(Date.parse(x.done_at)))}, ${hm(x.done_at)}`, `bergan: ${raw(x.by)}`].filter(Boolean).join(' · ')}</Muted>
          {x.note ? <Muted>{`Izoh: ${raw(x.note)}`}</Muted> : null}
          {x.customer_id && st.shop(x.customer_id) ? <Row icon="building-store" label={raw(x.shop)} onPress={() => nav.go('shop', { shopId: x.customer_id })} /> : null}
          {x.state !== 'done' ? <Btn icon="check" label="Bajarildi" onPress={() => done(x)} /> : null}
        </View>
      ))}
    </Screen>
  );
}

const TABS_GO = ['home', 'route', 'shops', 'trade', 'kassa', 'me'];
export function Inbox() {
  const st = useAgent(); const nav = useNav();
  const ids = st.unread.map((x) => x.id).join();
  useEffect(() => { if (ids) pushRead(ids.split(',').map(Number)); }, [ids]);
  const open = (x) => { if (!x.go) return; if (TABS_GO.includes(x.go)) nav.tab(x.go); else nav.go(...goOf(x.go)); };
  return (
    <Screen title="Xabarlar" foot={st.push.length ? <Btn kind="ghost" icon="checks" label="Hammasini o'qidim" onPress={() => { pushClear(); toast("Xabarlar tozalandi"); nav.back(); }} /> : null}>
      {!st.push.length ? <Empty icon="bell" text="Yangi xabar yo'q" /> : st.push.map((x) => (
        <Pressable key={x.id} onPress={x.go ? () => open(x) : undefined} style={[box, { padding: 12, gap: 4 }, !x.read && { borderColor: C.accent }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {!x.read ? <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: C.accent }} /> : null}
            <Tx bold="800" style={{ flex: 1 }}>{x.title}</Tx>
            <Muted>{`${dm(dayOf(Date.parse(x.at)))}, ${hm(x.at)}`}</Muted>
          </View>
          <Tx>{x.text}</Tx>
          {x.go ? <Tx size={13} color={C.accent} bold="700">Ochish ›</Tx> : null}
        </Pressable>
      ))}
    </Screen>
  );
}

export function Sync() {
  const st = useAgent(); const nav = useNav(); const n = st.unsent.length;
  const drafts = [...lateOf(st), ...routeOf(st, st.today)].filter((x) => x.state === 'open' && st.drafts[draftKey(x.shop.id, x.day)]);
  const sent = st.queue.filter((x) => x.st === 'ok').reverse();
  const clear = () => ask({ title: 'Tozalash', text: "Sinxronlangan amallar serverda va Amallar tarixida qoladi, faqat shu ro'yxatdan olinadi.", opts: [
    { t: `Sinxronlanganlarni olib tashlash (${sent.length})`, fn: () => { clearSent(); toast("Ro'yxat tozalandi"); } },
    ...(n ? [{ t: `Sinxronlanmaganlarni bekor qilish (${n})`, kind: 'red', fn: () => ask({ title: `${n} ta amal bekor qilinsinmi?`, text: "Ular serverga yuborilmagan. Hisobdan o'chadi, tashriflar qoralamaga qaytadi. Ortga qaytarib bo'lmaydi.", opts: [{ t: "Yo'q, qolsin", kind: 'main' }, { t: 'Ha, hammasini bekor qilish', kind: 'red', fn: async () => {
      let bad = null; for (const o of [...st.unsent].reverse()) { try { await removeOp(o.id); } catch (e) { bad = e.message; } }
      if (bad) alertBox("Hammasini bekor qilib bo'lmadi", bad); else toast('Amallar bekor qilindi');
    } }] }) }] : []), { t: 'Yopish' }] });
  const card = (o) => {
    const held = o.st === 'wait' && heldBy(st.queue, o);
    return (
      <View key={o.id} style={[box, { padding: 12, gap: 6 }]}>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}><Tx bold="700" style={{ flex: 1 }}>{[o.shop && raw(o.shop), o.title].filter(Boolean).join(' — ')}</Tx><Badge text={SY[o.st][0]} tone={SY[o.st][1]} /></View>
        <Muted>{`${dm(dayOf(Date.parse(o.at)))}, ${hm(o.at)}${o.sum ? ` · ${som(o.sum)} so'm` : ''}${held ? ' · oldingi rad etilgan amalni kutmoqda' : ''}`}</Muted>
        {o.st === 'err' ? <Tx size={14} color={C.err}>{o.err}</Tx> : null}
        {['wait', 'err'].includes(o.st) ? <View style={{ flexDirection: 'row', gap: 8 }}>
          {o.st === 'err' ? <Btn style={{ flex: 1 }} label="Qayta yuborish" onPress={() => retryOp(o.id)} /> : null}
          <Btn kind="red" style={{ flex: 1 }} label="Bekor qilish" onPress={() => dropOp(o)} />
        </View> : null}
      </View>
    );
  };
  return (
    <Screen title="Sinxronlash">
      <Row icon={st.net.online ? 'cloud-check' : 'wifi-off'} tone={!st.net.online ? 'warn' : st.bad ? 'err' : n ? 'warn' : 'ok'}
        label={!st.net.online ? `Internet yo'q · ${n} ta amal kutmoqda` : n ? `Internet bor · ${n} ta amal ${st.bad ? 'hal qilinishi kerak' : 'yuborilmoqda'}` : 'Internet bor · hammasi sinxronlangan'} sub={st.at ? `Oxirgi yangilanish: ${dm(dayOf(Date.parse(st.at)))}, ${hm(st.at)}` : null} />
      {st.net.error ? <Warn tone="err" text={st.net.error} /> : null}
      <View style={{ flexDirection: 'row', gap: 8 }}><Btn style={{ flex: 1.4 }} icon="refresh" disabled={st.net.syncing} label={st.net.syncing ? 'Yangilanmoqda…' : 'Hozir sinxronlash'} onPress={() => sync()} /><Btn kind="ghost" style={{ flex: 1 }} icon="trash" label="Tozalash" onPress={clear} /></View>
      {drafts.length ? <><Title>Qoralama tashriflar</Title>{drafts.map((x) => <Row key={x.shop.id + x.day} icon="map-pin" label={raw(x.shop.name)} sub="Yakunlanmaguncha yoki bekor qilinmaguncha yuborilmaydi" onPress={() => nav.go('visit', { shopId: x.shop.id, day: x.day })} />)}</> : null}
      <Title>{`Sinxronlanmagan: ${n}`}</Title>
      {st.unsent.map(card)}
      {!n ? <Muted>Hamma amal serverga yetib borgan</Muted> : null}
      {sent.length ? <><Title>{`Sinxronlangan: ${sent.length}`}</Title>{sent.slice(0, 40).map(card)}</> : null}
    </Screen>
  );
}
