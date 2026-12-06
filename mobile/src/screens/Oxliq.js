import { useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as api from '../api';
import { ask, notify } from '../dialog';
import { Btn, Chip, Err, SearchBar, fmtDT, textMatch, toNumber, todayLocal, useLoad, READABLE } from '../components';
import { C, fmtQty, s } from '../ui';

// Oxliq (the storekeeper, like a sale): the technologist carries a few finished
// products out of the warehouse; they are tapped into the cart and saved. The
// products leave the warehouse, their containers and labels go back "Yuvilgan",
// and their weight becomes Oxliq at the technologist's stage.

// Places this user may give to Oxliq from (loaded once by Home to decide the tab).
let places = null;
export const oxliqPlaces = () => places;
export async function loadOxliqPlaces() {
  try { places = await api.erp('GET', '/oxliq/places'); } catch { places = []; }
  return places;
}
export const canOxliq = () => (places?.length ?? 0) > 0;

export function Oxliq({ tick, onDone }) {
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const list = places ?? [];
  const [wh, setWh] = useState(list[0]?.id ?? null);
  const [q, setQ] = useState('');
  const [cart, setCart] = useState({}); // productId → qty text
  const [busy, setBusy] = useState(false);
  const { data: prods, err } = useLoad(() => (wh ? api.erp('GET', `/oxliq/products?warehouseId=${wh}`) : Promise.resolve([])), [wh, tick]);
  const { data: docs, load: reload } = useLoad(() => api.erp('GET', `/oxliq?from=${todayLocal()}&to=${todayLocal()}`), [tick]);
  const sees = list.find((x) => x.id === wh)?.sees;
  const shown = (prods ?? []).filter((p) => !q.trim() || textMatch(p.name, q));
  const lines = Object.entries(cart).map(([id, v]) => ({ p: (prods ?? []).find((x) => x.id === Number(id)), qty: toNumber(v || 0) })).filter((l) => l.p);
  const kg = lines.reduce((a, l) => a + (l.qty || 0) * (l.p.netto_g ?? 0) / 1000, 0);
  const add = (p, n = 1) => setCart((c) => {
    const v = Math.max(0, toNumber(c[p.id] || 0) + n);
    const x = { ...c };
    if (v > 0) x[p.id] = String(v); else delete x[p.id];
    return x;
  });
  const save = async () => {
    setBusy(true);
    try {
      const d = await api.send('POST', '/api/erp/oxliq', { uuid: randomUUID(), warehouseId: wh, lines: lines.filter((l) => l.qty > 0).map((l) => ({ productId: l.p.id, qty: l.qty })) }, `Oxliq: ${lines.filter((l) => l.qty > 0).map((l) => `${l.p.name} ${l.qty}`).join(', ')}`);
      setCart({});
      if (d.queued) { onDone("Internet yo'q — Oxliq navbatga qo'yildi, internet chiqqanda o'zi yuboriladi (⏳ belgisida ko'rinadi)"); return; }
      reload();
      onDone(`${d.label}: ${fmtQty(d.kg)} kg Oxliq texnolog bosqichiga o'tdi`);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  const cancel = (d) => ask('Bekor qilish', `${d.label} bekor qilinsinmi? Mahsulotlar omborga qaytadi, yuvilgan idishlar va Oxliq ayriladi.`, 'Ha', async () => {
    try { await api.erp('POST', `/oxliq/${d.id}/cancel`, { reason: 'Omborchi bekor qildi' }); reload(); onDone(`${d.label} bekor qilindi`); } catch (e) { notify('Xatolik', e.message); }
  });

  if (!list.length) return <View style={{ padding: 16 }}><Text style={s.muted}>Siz hech bir tayyor mahsulot omboridan Oxliqqa bera olmaysiz.</Text></View>;

  const productList = (
    <View style={{ gap: 8, flex: wide ? 3 : undefined }}>
      {list.length > 1 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{list.map((w) => <Chip key={w.id} label={w.name} on={w.id === wh} onPress={() => { setWh(w.id); setCart({}); }} />)}</View>}
      <SearchBar value={q} onChange={setQ} placeholder="🔍  Mahsulot nomi" />
      <Err err={err} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {shown.map((p) => (
          <Pressable key={p.id} disabled={!p.ready} onPress={() => add(p)}
            style={[s.card, { width: wide ? 180 : '47%', padding: 10, gap: 4, opacity: p.ready ? 1 : 0.5, borderWidth: cart[p.id] ? 2 : 1, borderColor: cart[p.id] ? C.accent : C.line }]}>
            <Text style={[s.text, { fontWeight: '600' }]} numberOfLines={2}>{p.name}</Text>
            {sees && <Text style={s.muted}>Bor: {fmtQty(p.qty)} {p.unit}</Text>}
            {!p.ready && <Text style={{ color: C.warn, fontSize: 12 }}>{p.why}</Text>}
            {!!cart[p.id] && <Text style={{ color: C.accent, fontWeight: '700' }}>× {cart[p.id]}</Text>}
          </Pressable>
        ))}
        {!shown.length && <Text style={s.muted}>Tayyor mahsulot yo'q</Text>}
      </View>
    </View>
  );
  const cartView = (
    <View style={[s.card, { gap: 8, flex: wide ? 2 : undefined, alignSelf: 'flex-start', width: wide ? undefined : '100%' }]}>
      <Text style={s.h2}>Oxliqqa</Text>
      {lines.map((l) => (
        <View key={l.p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: 1, borderColor: C.line, paddingVertical: 6 }}>
          <Text style={[s.text, { flex: 1 }]} numberOfLines={2}>{l.p.name}</Text>
          <Pressable onPress={() => add(l.p, -1)} style={{ padding: 6 }}><Text style={{ fontSize: 22, color: C.accent }}>−</Text></Pressable>
          <TextInput value={cart[l.p.id]} keyboardType="numeric" onChangeText={(v) => setCart((c) => ({ ...c, [l.p.id]: v }))}
            style={[s.input, { width: 64, textAlign: 'center', paddingVertical: 6 }]} />
          <Pressable onPress={() => add(l.p, 1)} style={{ padding: 6 }}><Text style={{ fontSize: 22, color: C.accent }}>+</Text></Pressable>
        </View>
      ))}
      {!lines.length && <Text style={s.muted}>Texnolog olgan mahsulotlarni bosing</Text>}
      <Text style={[s.text, { fontSize: 18 }]}>Oxliq: <Text style={{ fontWeight: '700' }}>{fmtQty(Math.round(kg * 1000) / 1000)} kg</Text></Text>
      <Btn title={busy ? '...' : 'Saqlash'} onPress={save} disabled={busy || !lines.some((l) => l.qty > 0)} />
    </View>
  );
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...READABLE }} keyboardShouldPersistTaps="handled">
      <View style={{ flexDirection: wide ? 'row' : 'column', gap: 12 }}>{productList}{cartView}</View>
      <View style={[s.card, { gap: 6 }]}>
        <Text style={s.h2}>Bugun</Text>
        {(docs ?? []).map((d) => (
          <View key={d.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: 1, borderColor: C.line, paddingVertical: 6 }}>
            <View style={{ flex: 1 }}>
              <Text style={[s.text, d.status === 'cancelled' && { textDecorationLine: 'line-through', color: C.muted }]}>{d.label} · {fmtQty(d.kg)} kg · {fmtDT(d.doc_date)}</Text>
              <Text style={s.muted}>{d.products.map((x) => `${x.product} × ${fmtQty(x.qty)}`).join(', ')}</Text>
            </View>
            {d.status === 'posted' && <Pressable onPress={() => cancel(d)}><Text style={{ color: C.err }}>Bekor qilish</Text></Pressable>}
          </View>
        ))}
        {!(docs ?? []).length && <Text style={s.muted}>Bugun Oxliq berilmagan</Text>}
      </View>
    </ScrollView>
  );
}
