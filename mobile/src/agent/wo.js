// Hisobdan chiqarish (konstruktor 37): goods (Yangi = free, or Muddati o'tgan) and crates off
// my vehicle, damaged, lost or taken for myself. The goods' 1-narx comes off my profit, the debt
// stays; crates: their price goes on my debt and comes off my profit. No approval; cancelled
// from the list below (or the history) everything goes back.
import { useState } from 'react';
import { View } from 'react-native';
import { enqueue, newId, r3, useAgent } from './core';
import { Badge, Btn, Field, Muted, ProductInput, Row, Screen, Table, Total, Tx, Warn, ask, askReason, choose, toast, useNav } from './kit';
import { Empty } from './forms';
import { dayName, digits, hm, num, raw, som } from './t';

const p1 = (st, id) => st.price1[id] ?? 0;
export function Writeoff() {
  const st = useAgent(); const nav = useNav();
  const [q, setQ] = useState({}); // `${id}:clean` | `${id}:expired` -> qty
  const [crates, setCrates] = useState('');
  const wo = st.wo;
  const ids = [...new Set([...Object.keys(st.free ?? {}).filter((id) => st.free[id] > 0.0005), ...Object.keys(st.expFree ?? {}).filter((id) => st.expFree[id] > 0.0005)])]
    .sort((a, b) => String(st.product[a]?.name ?? '').localeCompare(String(st.product[b]?.name ?? '')));
  const lines = Object.entries(q).filter(([, n]) => n > 0).map(([k, n]) => { const [id, place] = k.split(':'); return { productId: Number(id), qty: n, place }; });
  const nCr = Number(digits(crates)) || 0;
  const goods = lines.reduce((a, l) => a + l.qty * p1(st, l.productId), 0); const crSum = nCr * (wo.crate_price || 0);
  const go = () => {
    if (!lines.length && !nCr) { toast('Mahsulot yoki savat sonini kiriting'); return; }
    if (nCr > st.crates) { toast(`Sizda ${num(st.crates)} ta savat bor`); return; }
    const parts = [lines.length ? `Mahsulot: ${som(goods)} so'm (1-narxda) foydangizdan ayriladi, qarzingiz o'zgarmaydi.` : null,
      nCr ? `Savat: ${nCr} × ${som(wo.crate_price)} = ${som(crSum)} so'm qarzingizga qo'shiladi va foydangizdan ayriladi.` : null].filter(Boolean);
    ask({ title: 'Hisobdan chiqarilsinmi?', text: parts.join('\n'), opts: [{ t: 'Davom etish', kind: 'main', fn: () => askReason('Sababi', null, wo.reasons, (reason) => {
      const send = (note) => {
        enqueue({ kind: 'wo', title: 'Hisobdan chiqarildi', sum: goods + crSum, method: 'POST', path: '/my/wo', body: { uuid: newId(), reason, note: note || null, lines, crates: nCr } });
        toast('Hisobdan chiqarildi'); setQ({}); setCrates('');
      };
      askNote(send);
    }) }, { t: 'Bekor' }] });
  };
  return (
    <Screen title="Hisobdan chiqarish" foot={<><Total icon="trash" label="Jami: foydangizdan ayriladi" qty={r3(lines.reduce((a, l) => a + l.qty, 0))} sum={goods + crSum} /><Btn label="Hisobdan chiqarish" icon="trash" onPress={go} /></>}>
      <Tx bold="800">Mahsulotlar</Tx>
      {!ids.length ? <Muted>Mashinada bo'sh mahsulot yo'q (Band mahsulot chiqarilmaydi)</Muted> : null}
      {ids.map((id) => (
        <View key={id} style={{ gap: 6 }}>
          {(st.free[id] ?? 0) > 0.0005 ? <ProductInput product={st.product[id] ?? { name: '', unit: 'dona' }} sub={`Yangi — ${num(st.free[id])}`} max={st.free[id]} value={q[`${id}:clean`] ?? null} onChange={(n) => setQ({ ...q, [`${id}:clean`]: n })} /> : null}
          {(st.expFree?.[id] ?? 0) > 0.0005 ? <ProductInput product={st.product[id] ?? { name: '', unit: 'dona' }} sub={`Muddati o'tgan — ${num(st.expFree[id])}`} max={st.expFree[id]} value={q[`${id}:expired`] ?? null} onChange={(n) => setQ({ ...q, [`${id}:expired`]: n })} /> : null}
        </View>
      ))}
      <Tx bold="800">Savat</Tx>
      <Field label={`Savat soni (sizda ${num(st.crates)} ta)`} value={crates} onChange={(x) => setCrates(digits(x).slice(0, 5))} icon="basket" />
      {nCr ? <Warn icon="basket" text={`Savat narxi: ${som(wo.crate_price)} so'm. ${nCr} ta = ${som(crSum)} so'm qarzingizga qo'shiladi`} /> : null}
      <Tx bold="800">Hisobdan chiqarganlarim</Tx>
      {wo.rows.length ? wo.rows.map((w) => <WoRow key={w.id} w={w} onPress={w.id != null ? () => nav.go('woView', { wid: w.id }) : undefined} />) : <Muted>Hozircha yo'q</Muted>}
    </Screen>
  );
}
const askNote = (fn) => choose({ title: "Izoh (majburiy emas)", items: [{ key: 'no', label: "Izohsiz yuborish", icon: 'send' }, { key: 'yes', label: 'Izoh yozish', icon: 'message' }],
  fn: (k) => (k === 'no' ? fn(null) : askReason('Izoh', null, [], (t) => fn(t), 'Izoh')) });
function WoRow({ w, onPress }) {
  const what = [w.lines.length ? `${w.lines.length} xil mahsulot` : null, w.crates ? `${w.crates} ta savat` : null].filter(Boolean).join(', ');
  return <Row icon="trash" label={`${raw(w.reason)} · ${som(w.sum)} so'm`} sub={`${dayName(w.day)}, soat ${hm(w.at)} · ${what}`} onPress={onPress}
    badge={w.status === 'cancelled' ? <Badge text="Bekor qilingan" tone="err" /> : null} />;
}
export function WoView({ wid: id }) {
  const st = useAgent(); const nav = useNav();
  const w = st.wo.rows.find((x) => (id != null ? x.id === id : false));
  if (!w) return <Screen title="Hisobdan chiqarish"><Empty icon="trash" text="Bu yozuv endi ro'yxatda yo'q" /></Screen>;
  const cancel = () => ask({ title: 'Bekor qilinsinmi?', text: "Mahsulot va savat mashinaga, foyda va qarz avvalgi holatiga qaytadi.", opts: [
    { t: 'Bekor qilish', kind: 'red', fn: () => { enqueue({ kind: 'woUndo', title: 'Hisobdan chiqarish bekor qilindi', sum: w.sum, method: 'POST', path: `/my/wo/${w.id}/cancel`, body: {}, ref: { id: w.id } }); toast('Bekor qilindi'); nav.back(); } },
    { t: 'Yopish' }] });
  return (
    <Screen title={`Hisobdan chiqarish №${w.number}`}>
      <Row icon="trash" label={raw(w.reason)} sub={`${dayName(w.day)}, soat ${hm(w.at)}${w.note ? ` · ${raw(w.note)}` : ''}`} badge={w.status === 'cancelled' ? <Badge text="Bekor qilingan" tone="err" /> : null} />
      {w.lines.length ? <Table title="Mahsulotlar" head={['Mahsulot', 'Holati', 'Soni', '1-narxda']} rows={w.lines.map((l) => [raw(l.product), l.place === 'expired' ? "Muddati o'tgan" : 'Yangi', num(l.qty), som(l.qty * (l.price1 ?? 0))])} /> : null}
      {w.crates ? <Row icon="basket" label={`${w.crates} ta savat`} sub={`${som(w.crate_price)} so'mdan, qarzga qo'shildi`} right={som(w.crate_sum)} /> : null}
      <Total icon="trash" label="Foydadan ayrildi" qty={r3(w.lines.reduce((a, l) => a + l.qty, 0))} sum={w.sum} />
      {w.status === 'done' ? <Btn kind="ghost" icon="x" label="Bekor qilish" onPress={cancel} /> : null}
      {w.status === 'cancelled' ? <Muted>{`Bekor qilingan${w.cancelled_by ? `: ${raw(String(w.cancelled_by).replace(/^user:/, ''))}` : ''}`}</Muted> : null}
    </Screen>
  );
}
