import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as api from '../api';
import { notify } from '../dialog';
import { Btn, Chip, Err, Header, Photo, SearchBar, kioskClear, kioskField, textMatch, toNumber, useLoad } from '../components';
import { C, fmtQty, s } from '../ui';

// Yaroqsizga o'tkazish (4.12), laid out like Hisobdan chiqarish: the "Yangi" finished goods of
// the Tayyor mahsulot ombori on the left, the ones whose date ran out on the right, then
// "Yakunlash". They go to the Vozvrat ombori at once and become "Muddati o'tgan". No reason, no
// note, no prices. Cancelling is in Ombor → Hujjatlar (4.5).

const r3 = (n) => Math.round(n * 1000) / 1000;

export function ExpireForm({ onBack, onDone }) {
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const { data, err } = useLoad(() => Promise.all([api.cachedGet('/api/erp/stock/to-expired'), api.cachedGet('/api/erp/products?stock=1')]), []);
  const [view, products] = data ?? [null, null];
  const places = view?.places ?? [];
  const [placeSel, setPlace] = useState(null);
  const place = places.find((p) => p.id === placeSel) ?? places[0] ?? null;
  const [q, setQ] = useState('');
  const [list, setList] = useState([]); // { productId, qty }
  const [editQty, setEditQty] = useState(null);
  const [qtyDraft, setQtyDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false); // phone: the chosen list opens over the products
  useEffect(() => { if (!open) kioskClear(); }, [open]);
  useEffect(() => () => kioskClear(), []);

  const P = useMemo(() => Object.fromEntries((products ?? []).map((p) => [p.id, p])), [products]);
  // a partly kept place sends no quantities: every finished product is offered
  const rows = !place ? [] : place.rows.length && place.rows[0].qty == null
    ? place.rows.map((r) => ({ id: r.product_id, qty: null }))
    : place.rows.map((r) => ({ id: r.product_id, qty: r.qty }));
  const shown = rows.filter((r) => P[r.id] && (!q || textMatch(P[r.id].name, q)));
  const stockOf = (pid) => rows.find((r) => r.id === pid)?.qty ?? null;
  const lines = list.filter((l) => P[l.productId]).map((l) => ({ ...l, p: P[l.productId], stock: stockOf(l.productId) }));
  const over = lines.find((l) => l.stock != null && l.qty > l.stock + 0.0005);
  const ok = !!place && lines.length && !over;

  const add = (pid) => setList((c) => (c.some((x) => x.productId === pid)
    ? c.map((x) => (x.productId === pid ? { ...x, qty: r3(x.qty + 1) } : x))
    : [...c, { productId: pid, qty: 1 }]));
  const setQty = (pid, qty) => setList((c) => (qty > 0 ? c.map((x) => (x.productId === pid ? { ...x, qty } : x)) : c.filter((x) => x.productId !== pid)));
  const pickPlace = (id) => { setPlace(id); setList([]); };

  const submit = async () => {
    setBusy(true);
    try {
      const body = { uuid: randomUUID(), from: { warehouseId: place.id }, lines: lines.map((l) => ({ productId: l.productId, qty: l.qty })) };
      const d = await api.send('POST', '/api/erp/stock/to-expired', body, "Yaroqsizga o'tkazish");
      if (d.queued) { onDone("Internet yo'q — navbatga qo'yildi, internet chiqqanda o'zi yuboriladi"); return; }
      onDone(`${d.label}: Vozvrat omboriga o'tkazildi (Muddati o'tgan)`);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };

  const initial = (p) => <Text style={{ fontSize: 18, fontWeight: '800', color: C.accent }}>{p.name.slice(0, 1).toUpperCase()}</Text>;
  const left = (
    <View style={{ flex: wide ? 1.2 : 1, gap: 10 }}>
      {places.length > 1 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {places.map((o) => <Chip key={o.id} label={o.name} on={o.id === place?.id} onPress={() => pickPlace(o.id)} />)}
        </View>
      )}
      <SearchBar value={q} onChange={setQ} placeholder="🔍  Mahsulot nomi" />
      <Err err={err} />
      <ScrollView contentContainerStyle={[{ gap: 8, paddingBottom: 12 }, wide && { flexDirection: 'row', flexWrap: 'wrap', gap: 10 }]} keyboardShouldPersistTaps="handled">
        {shown.map((r) => {
          const p = P[r.id];
          const n = list.find((c) => c.productId === r.id)?.qty;
          return wide ? (
            <Pressable key={r.id} onPress={() => add(r.id)} style={({ pressed }) => [s.card, { width: '31.5%', flexGrow: 0, minHeight: 120, padding: 12, gap: 6 },
              !!n && { borderColor: C.warn, borderWidth: 2 }, pressed && { backgroundColor: C.warnSoft }]}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                <Photo photo={p.photo} size={p.photo ? 72 : 40} radius={12}>{initial(p)}</Photo>
                {!!n && <View style={{ minWidth: 28, height: 28, borderRadius: 14, backgroundColor: C.warn, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }}>
                  <Text style={{ color: '#fff', fontWeight: '800' }}>{fmtQty(n)}</Text></View>}
              </View>
              <Text style={[s.text, { fontWeight: '700', fontSize: 16 }]} numberOfLines={2}>{p.name}</Text>
              <View style={{ flex: 1 }} />
              {r.qty != null && <Text style={{ fontSize: 13, color: C.muted }}>Yangi: {fmtQty(r.qty)} {p.unit}</Text>}
            </Pressable>
          ) : (
            <Pressable key={r.id} onPress={() => add(r.id)} style={({ pressed }) => [s.card, { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
              !!n && { borderColor: C.warn }, pressed && { backgroundColor: C.warnSoft }]}>
              <View>
                <Photo photo={p.photo} size={52} radius={14}>{initial(p)}</Photo>
                {!!n && <View style={{ position: 'absolute', top: -6, right: -6, minWidth: 24, height: 24, borderRadius: 12, backgroundColor: C.warn, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 }}>
                  <Text style={{ color: '#fff', fontWeight: '800', fontSize: 13 }}>{fmtQty(n)}</Text></View>}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[s.text, { fontWeight: '600' }]} numberOfLines={2}>{p.name}</Text>
                {r.qty != null && <Text style={s.muted}>Yangi: {fmtQty(r.qty)} {p.unit}</Text>}
              </View>
            </Pressable>
          );
        })}
        {data && !place && <Text style={s.muted}>Siz mas'ul bo'lgan tayyor mahsulot ombori yo'q</Text>}
        {data && place && !shown.length && <Text style={s.muted}>{rows.length ? 'Mahsulot topilmadi' : "Omborda yangi tayyor mahsulot yo'q"}</Text>}
      </ScrollView>
    </View>
  );

  const right = (
    <View style={{ flex: 1, gap: 10 }}>
      {!wide && <Pressable onPress={() => setOpen(false)} hitSlop={8}><Text style={{ color: C.accent, fontSize: 17, fontWeight: '600' }}>‹ Mahsulotlar</Text></Pressable>}
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={[s.label, { flex: 1 }]}>Vozvratga o'tadi · {lines.length}</Text>
        {!!lines.length && <Pressable onPress={() => setList([])}><Text style={{ color: C.err, fontWeight: '600' }}>🗑 Tozalash</Text></Pressable>}
      </View>
      <ScrollView style={{ flex: 1, minHeight: 120 }} contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled">
        {lines.map((l) => {
          const bad = l.stock != null && l.qty > l.stock + 0.0005;
          return (
            <View key={l.productId} style={[s.card, { gap: 8, paddingVertical: 10 }, bad && { borderColor: C.err }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Photo photo={l.p.photo} size={44} radius={10}>{initial(l.p)}</Photo>
                <View style={{ flex: 1 }}>
                  <Text style={[s.text, { fontWeight: '600' }]} numberOfLines={2}>{l.p.name}</Text>
                  {l.stock != null && <Text style={[s.muted, bad && { color: C.err }]}>Yangi: {fmtQty(l.stock)} {l.p.unit}</Text>}
                </View>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Pressable onPress={() => setQty(l.productId, r3(l.qty - 1))} style={[s.btnGhost, { paddingHorizontal: 14, paddingVertical: 8 }]}><Text style={s.btnGhostText}>−</Text></Pressable>
                {editQty === l.productId ? (
                  <TextInput autoFocus selectTextOnFocus style={[s.input, { width: 90, textAlign: 'center', paddingVertical: 6 }]} keyboardType="decimal-pad" value={qtyDraft}
                    {...kioskField(qtyDraft, (v) => { setQtyDraft(v); const n = toNumber(v || 0); if (n > 0) setQty(l.productId, r3(n)); }, { fresh: true })}
                    onBlur={() => setEditQty(null)} onSubmitEditing={() => setEditQty(null)} />
                ) : (
                  <Pressable onPress={() => { setQtyDraft(String(l.qty)); setEditQty(l.productId); }} style={{ minWidth: 60, alignItems: 'center' }}>
                    <Text style={{ fontSize: 20, fontWeight: '700', color: C.text }}>{fmtQty(l.qty)} <Text style={{ fontSize: 14, color: C.muted }}>{l.p.unit}</Text></Text>
                  </Pressable>
                )}
                <Pressable onPress={() => setQty(l.productId, r3(l.qty + 1))} style={[s.btnGhost, { paddingHorizontal: 14, paddingVertical: 8 }]}><Text style={s.btnGhostText}>+</Text></Pressable>
                <View style={{ flex: 1 }} />
                <Pressable onPress={() => setQty(l.productId, 0)} hitSlop={8}><Text style={{ fontSize: 18 }}>🗑</Text></Pressable>
              </View>
            </View>
          );
        })}
        {!lines.length && <Text style={[s.muted, { padding: 12 }]}>{wide ? 'Chapdan muddati o\'tgan mahsulotni tanlang.' : "Hali tanlanmagan — «‹ Mahsulotlar» dan tanlang."}</Text>}
      </ScrollView>
      <View style={[s.card, { gap: 8 }]}>
        <Text style={s.muted}>Tanlanganlar Vozvrat omboriga o'tadi va «Muddati o'tgan» bo'ladi.</Text>
        {!!over && <Text style={s.err}>{over.p.name}: yangi miqdordan ko'p</Text>}
        <Btn title={busy ? 'Yuborilmoqda...' : 'Yakunlash'} onPress={submit} disabled={!ok || busy} />
      </View>
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      <Header title="Yaroqsizga o'tkazish" onBack={onBack} />
      <View style={{ flex: 1, padding: 12, gap: 12, flexDirection: wide ? 'row' : 'column' }}>
        {(wide || !open) && left}
        {wide && <View style={{ width: 1, backgroundColor: C.line }} />}
        {(wide || open) && right}
        {!wide && !open && (
          <Pressable onPress={() => setOpen(true)} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 16,
            backgroundColor: lines.length ? C.warn : C.card, borderWidth: 1, borderColor: lines.length ? C.warn : C.line }, pressed && { opacity: 0.85 }]}>
            <View style={{ minWidth: 30, height: 30, borderRadius: 15, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: lines.length ? '#fff' : C.accentSoft }}>
              <Text style={{ fontWeight: '800', color: lines.length ? C.warn : C.accent }}>{lines.length}</Text>
            </View>
            <Text style={{ flex: 1, fontSize: 16, fontWeight: '700', color: lines.length ? '#fff' : C.text }}>Vozvratga o'tadi</Text>
            <Text style={{ fontSize: 16, fontWeight: '700', color: lines.length ? '#fff' : C.accent }}>Ochish ›</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}
