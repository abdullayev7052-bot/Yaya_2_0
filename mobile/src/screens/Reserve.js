import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { Btn, Err, Header, Photo, SearchBar, kioskClear, kioskField, textMatch } from '../components';
import { C, fmtQty, s } from '../ui';

// "Zaxira qo'shish" of an agent's load: the goods are picked as in an ordinary sale, but with no
// price and no sum — products on the left with what is free of them, the chosen ones and their
// quantities on the right. Only pieces are typed (no boxes).
const num = (v) => Number(String(v || 0).replace(',', '.')) || 0;
const clean = (v, whole) => String(v).replace(whole ? /\D/g : /[^\d.,]/g, '').slice(0, 7);
const r3 = (n) => Math.round(n * 1000) / 1000;

// goods: [{ id, name, unit, photo, free, no_price }], in the till's order; start: [{ id, qty }];
// onSave(the same); onChange(the same) at every change: the draft, kept without "Saqlash"
export function ReservePicker({ title, goods, err, start, onBack, onSave, onChange }) {
  const wide = useWindowDimensions().width >= 900;
  const [q, setQ] = useState('');
  const [cart, setCart] = useState(start); // qty is the typed text
  const [cur, setCur] = useState(null); // the product picked last: digits go to it
  const [note, setNote] = useState('');
  const fields = useRef({}); const listRef = useRef(null); const lineY = useRef({});
  const curRef = useRef(null); curRef.current = cur;
  const P = Object.fromEntries((goods ?? []).map((p) => [p.id, p]));
  const focus = (id) => { const f = fields.current[id]; f?.focus?.(); if (Platform.OS === 'web') f?.select?.(); };
  // a digit typed with no field open goes to the quantity of the last picked product
  useEffect(() => {
    if (Platform.OS !== 'web') return undefined;
    const fn = (e) => { if (/^[0-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && curRef.current && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName ?? '')) focus(curRef.current); };
    document.addEventListener('keydown', fn);
    return () => document.removeEventListener('keydown', fn);
  }, []);
  useEffect(() => () => kioskClear(), []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { onChange?.(cart.filter((x) => num(x.qty) > 0)); }, [cart]);
  const pick = (p) => {
    if (p.no_price) { setNote(`${p.name}: bu agent uchun narx qo'yilmagan (Panel → Agent → Narxlar)`); return; }
    if (!(p.free > 0)) { setNote(`${p.name}: omborda bo'sh mahsulot yo'q`); return; }
    setNote('');
    setCart((c) => (c.some((x) => x.id === p.id) ? c : [...c, { id: p.id, qty: '1' }]));
    setCur(p.id);
    setTimeout(() => { focus(p.id); const y = lineY.current[p.id]; if (y != null) listRef.current?.scrollTo({ y: Math.max(0, y - 8), animated: true }); }, 60);
  };
  const setQty = (id, v) => setCart((c) => c.map((x) => (x.id === id ? { ...x, qty: v } : x)));
  const step = (x, d) => { setCur(x.id); setQty(x.id, String(Math.max(1, r3(num(x.qty) + d)))); };
  const over = (x) => num(x.qty) > (P[x.id]?.free ?? 0) + 0.0005;
  const can = (p) => !p.no_price && p.free > 0; // what cannot be picked stands last
  const list = (goods ?? []).filter((p) => !q || textMatch(p.name, q)).sort((a, b) => can(b) - can(a));
  const letter = (p, size) => <Text style={{ fontSize: size, fontWeight: '800', color: C.accent }}>{(p?.name ?? '?').slice(0, 1).toUpperCase()}</Text>;
  const side = { paddingHorizontal: 14, paddingVertical: 8 };
  return (
    <View style={{ flex: 1 }}>
      <Header title={title} onBack={onBack} />
      <View style={{ flex: 1, flexDirection: wide ? 'row' : 'column', gap: 14, padding: 12 }}>
        <View style={{ flex: wide ? 1.2 : 1, gap: 10 }}>
          <SearchBar value={q} onChange={setQ} placeholder="🔍  Mahsulot nomi" />
          <Err err={err} />
          {!!note && <Text style={{ color: C.warn, fontWeight: '600' }}>{note}</Text>}
          <ScrollView contentContainerStyle={{ gap: 8, paddingBottom: 12 }} keyboardShouldPersistTaps="handled">
            {list.map((p) => {
              const c = cart.find((x) => x.id === p.id); const off = !can(p);
              return (
                <Pressable key={p.id} onPress={() => pick(p)} style={({ pressed }) => [s.card, { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 }, off && { opacity: 0.45 }, !!c && { borderColor: C.accent }, pressed && { opacity: 0.6 }]}>
                  <Photo photo={p.photo} size={48} radius={10}>{letter(p, 19)}</Photo>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.text, { fontWeight: '600' }]} numberOfLines={2}>{p.name}</Text>
                    <Text style={s.muted}>{p.no_price ? "agent narxi qo'yilmagan" : `bo'sh ${fmtQty(p.free)} ${p.unit}`}</Text>
                  </View>
                  {!!c && num(c.qty) > 0 && <View style={{ backgroundColor: C.accent, borderRadius: 99, minWidth: 34, paddingHorizontal: 10, paddingVertical: 4, alignItems: 'center' }}><Text style={{ color: C.accentText, fontWeight: '800', fontSize: 15 }}>{c.qty}</Text></View>}
                </Pressable>
              );
            })}
            {!!goods && !list.length && <Text style={s.muted}>Mahsulot topilmadi</Text>}
          </ScrollView>
        </View>
        {wide && <View style={{ width: 1, backgroundColor: C.line }} />}
        <View style={{ flex: 1, gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 28 }}>
            <Text style={[s.muted, { flex: 1 }]}>{cart.length ? `${cart.length} xil mahsulot` : ''}</Text>
            {!!cart.length && <Pressable onPress={() => { setCart([]); setCur(null); kioskClear(); }}><Text style={{ color: C.err, fontWeight: '600', fontSize: 15 }}>Tozalash</Text></Pressable>}
          </View>
          <ScrollView ref={listRef} style={{ flex: 1 }} contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled">
            {cart.map((x) => {
              const p = P[x.id]; const bad = !!goods && over(x);
              return (
                <View key={x.id} onLayout={(e) => { lineY.current[x.id] = e.nativeEvent.layout.y; }}
                  style={[s.card, { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 12 }, cur === x.id && { borderColor: C.accent }]}>
                  <Photo photo={p?.photo} size={40} radius={10}>{letter(p, 16)}</Photo>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.text, { fontWeight: '600' }]} numberOfLines={2}>{p?.name ?? `#${x.id}`}</Text>
                    <Text style={bad ? { color: C.err, fontWeight: '700', fontSize: 15 } : s.muted}>{bad ? `ko'pi bilan ${fmtQty(p?.free ?? 0)} ta` : `bo'sh ${fmtQty(p?.free ?? 0)} ${p?.unit ?? ''}`}</Text>
                  </View>
                  <Pressable onPress={() => step(x, -1)} accessibilityLabel="Kamaytirish" style={[s.btnGhost, side]}><Text style={s.btnGhostText}>−</Text></Pressable>
                  <TextInput ref={(r) => { fields.current[x.id] = r; }} selectTextOnFocus keyboardType="decimal-pad" accessibilityLabel={`${p?.name}: miqdor`}
                    style={[s.input, { width: 82, textAlign: 'center', paddingVertical: 7, paddingHorizontal: 6 }, bad && { borderColor: C.err }]} value={x.qty}
                    {...kioskField(x.qty, (v) => setQty(x.id, clean(v, p?.unit === 'dona')), { fresh: true })} onSubmitEditing={() => { fields.current[x.id]?.blur?.(); kioskClear(); }} />
                  <Pressable onPress={() => step(x, 1)} accessibilityLabel="Ko'paytirish" style={[s.btnGhost, side]}><Text style={s.btnGhostText}>+</Text></Pressable>
                  <Pressable onPress={() => { kioskClear(); setCart((c) => c.filter((y) => y.id !== x.id)); if (cur === x.id) setCur(null); }} hitSlop={8} accessibilityLabel={`${p?.name}: olib tashlash`}><Text style={{ fontSize: 18 }}>🗑</Text></Pressable>
                </View>
              );
            })}
            {!cart.length && <Text style={[s.muted, { padding: 12 }]}>{wide ? 'Chapdan mahsulot tanlang.' : 'Yuqoridan mahsulot tanlang.'}</Text>}
          </ScrollView>
          <View style={[s.card, { gap: 10, backgroundColor: C.accentSoft, borderColor: C.accentSoft }]}>
            <View style={{ flexDirection: 'row' }}><Text style={[s.text, { flex: 1 }]}>Umumiy miqdor</Text><Text style={[s.text, { fontWeight: '800' }]}>{fmtQty(cart.reduce((a, x) => a + num(x.qty), 0))}</Text></View>
            <Btn title="Saqlash" disabled={!goods || cart.some(over)} onPress={() => onSave(cart.filter((x) => num(x.qty) > 0))} />
          </View>
        </View>
      </View>
    </View>
  );
}
