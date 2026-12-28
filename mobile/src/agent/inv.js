// Do'konlar filtri (konstruktor s2) and the shop's Inventar (29.9): the agent never sets the
// inventory; they ask to put one (choosing the type) or to take it away, and it waits for the
// leader ("Tasdiq kutilmoqda", the request may be cancelled). The requests are this shop's own
// history, shown under it.
import { useState } from 'react';
import { View } from 'react-native';
import { enqueue, get, newId, put, useAgent } from './core';
import { Badge, Btn, Chips, HeadBtn, Muted, Row, Screen, Tx, ask, choose, toast, useNav } from './kit';
import { dayOf, dm, hm, raw } from './t';

// ---------------------------------------------------------------- Do'konlar filtri
const DEF = { debt: 'all', inv: 'all' };
export const shopsFilter = () => ({ ...DEF, ...get('shopsFilter', {}) });
export const shopsFilterOn = (f) => f.debt !== 'all' || f.inv !== 'all';
export const shopPass = (f, s) => (f.debt === 'all' || s.balance > 0)
  && (f.inv === 'all' || (f.inv === 'yes' ? !!s.inv_type_id : f.inv === 'no' ? !s.inv_type_id : String(s.inv_type_id) === String(f.inv)));
export function ShopsFilterBtn() {
  const nav = useNav(); const on = shopsFilterOn(shopsFilter());
  return (
    <View>
      <HeadBtn icon="filter" label="Filtr" onPress={() => nav.go('shopsFilter')} />
      {on ? <View style={{ position: 'absolute', top: 4, right: 4, width: 10, height: 10, borderRadius: 5, backgroundColor: '#FF7A1A' }} /> : null}
    </View>
  );
}
export function ShopsFilter() {
  const st = useAgent(); const nav = useNav();
  const [f, setF] = useState(shopsFilter);
  return (
    <Screen title="Filtr" foot={<View style={{ flexDirection: 'row', gap: 8 }}>
      <Btn kind="ghost" half label="Tozalash" onPress={() => setF({ ...DEF })} />
      <Btn half label="Ko'rsatish" icon="check" onPress={() => { put('shopsFilter', f); nav.back(); }} />
    </View>}>
      <Tx bold="800">Qarz</Tx>
      <Chips options={[['all', 'Hammasi'], ['debt', 'Qarzdor']]} value={f.debt} onChange={(k) => setF({ ...f, debt: k })} />
      <Tx bold="800">Inventar</Tx>
      <Chips options={[['all', 'Hammasi'], ['yes', 'Inventarli'], ['no', 'Inventarsiz'], ...st.inv.types.map((t) => [String(t.id), t.name])]} value={String(f.inv)} onChange={(k) => setF({ ...f, inv: k })} />
    </Screen>
  );
}

// ---------------------------------------------------------------- Inventar of one shop
const KIND = (r) => (r.kind === 'put' ? `${raw(r.type ?? '')} qo'yish` : `${raw(r.type ?? '')} yechib olish`);
const ST = { waiting: ['Tasdiq kutilmoqda', 'warn'], approved: ['Tasdiqlandi', 'ok'], rejected: ['Rad etildi', 'err'], cancelled: ['Bekor qilindi', 'mute'] };
// type / typeId: what stands in the shop; onSend(kind, typeId, type) and onUndo(request) ask the
// leader (not given: only to look at). The agents' app and the supervisor's both show this.
export function InvView({ type, typeId, types, rows, onSend, onUndo, hint }) {
  const wait = rows.find((r) => r.status === 'waiting'); const by = (r) => (r.mine === false && r.agent ? raw(r.agent) : null);
  const putOne = () => choose({ title: "Qaysi inventar qo'yiladi?", empty: "Inventar turlari panelda yozilmagan", items: types.map((t) => ({ key: t.id, label: t.name, icon: 'box' })),
    fn: (id) => onSend('put', id, types.find((x) => x.id === id)?.name ?? '') });
  const takeOne = () => ask({ title: 'Yechib olish', text: `${raw(type)} do'kondan olib ketilishi rahbar tasdig'iga yuboriladi.`, opts: [{ t: "So'rov yuborish", kind: 'main', fn: () => onSend('take', typeId, type) }, { t: 'Bekor' }] });
  const undo = () => ask({ title: "So'rov bekor qilinsinmi?", opts: [{ t: "So'rovni bekor qilish", kind: 'red', fn: () => onUndo(wait) }, { t: 'Yopish' }] });
  return (
    <View style={{ gap: 8 }}>
      <Tx bold="800">Inventar</Tx>
      <Row icon="box" label={type ? raw(type) : "Yo'q"} sub={wait ? [`Tasdiq kutilmoqda: ${KIND(wait)}`, by(wait)].filter(Boolean).join(' · ') : type ? "Do'konda turibdi" : "Do'konda kompaniya inventari yo'q"}
        badge={wait ? <Badge text="Tasdiq kutilmoqda" tone="warn" /> : null} />
      {hint ? <Muted>{hint}</Muted> : !onSend ? null
        : wait ? (wait.mine === false ? null : <Btn kind="ghost" icon="x" label="So'rovni bekor qilish" onPress={undo} />)
          : type ? <Btn kind="ghost" icon="box" label="Yechib olish" onPress={takeOne} /> : <Btn kind="ghost" icon="box" label="Qo'yish" onPress={putOne} />}
      {rows.filter((r) => r !== wait).slice(0, 10).map((r) => (
        <Row key={r.id ?? r.item} icon="history" label={KIND(r)} sub={[`${dm(dayOf(Date.parse(r.created_at)))}, ${hm(r.created_at)}`, by(r), r.reject_reason && raw(r.reject_reason)].filter(Boolean).join(' · ')}
          badge={<Badge text={ST[r.status]?.[0] ?? r.status} tone={ST[r.status]?.[1]} />} />
      ))}
    </View>
  );
}
export function InvBlock({ shop }) {
  const st = useAgent();
  const rows = st.inv.rows.filter((r) => r.customer_id === shop.id);
  const send = (kind, typeId, type) => {
    enqueue({ kind: 'invAsk', title: `Inventar: ${type} ${kind === 'put' ? "qo'yish" : 'yechib olish'}`, shopId: shop.id, shop: shop.name, method: 'POST', path: '/my/inv',
      body: { uuid: newId(), shopId: shop.id, kind, typeId }, ref: { type } });
    toast("So'rov rahbar tasdig'iga yuborildi");
  };
  const undo = (wait) => {
    if (wait.id == null) { toast("So'rov hali yuborilmagan: Sinxronlashdan o'chiring"); return; }
    enqueue({ kind: 'invUndo', title: "Inventar so'rovi bekor qilindi", shopId: shop.id, shop: shop.name, method: 'POST', path: `/my/inv/${wait.id}/cancel`, body: {}, ref: { id: wait.id } }); toast("So'rov bekor qilindi");
  };
  return <InvView type={shop.inv_type} typeId={shop.inv_type_id} types={st.inv.types} rows={rows} onSend={send} onUndo={undo} hint={typeof shop.id !== 'number' ? "Do'kon tasdiqlangach inventar so'rash mumkin" : null} />;
}
