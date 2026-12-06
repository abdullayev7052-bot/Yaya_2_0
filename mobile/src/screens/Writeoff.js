import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as api from '../api';
import { notify } from '../dialog';
import { Btn, Chip, Err, Header, Photo, SearchBar, kioskClear, kioskField, textMatch, toNumber, useLoad } from '../components';
import { C, fmtQty, s } from '../ui';

// Hisobdan chiqarish, laid out like Oddiy savdo: the products of the chosen place with
// their photos on the left, the ones to write off on the right ("Hisobdan chiqariladi"),
// then the reason and "Yakunlash". No prices or costs anywhere.
// A piece product whose Tex karta has a container carries a small switch in its corner:
// "Idishsiz" (green, the default) — the container and label go back to their warehouse
// "Yuvilgan" at the last purchase price and only the rest is written off; "Idishi bilan" —
// the whole cost is written off. Cancelling is in Ombor → Hujjatlar (4.5).

const r3 = (n) => Math.round(n * 1000) / 1000;
const hKey = (h) => (h?.warehouseId ? `w${h.warehouseId}` : '');

export function WriteoffForm({ onBack, onDone }) {
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const { data, err } = useLoad(() => Promise.all([api.cachedGet('/api/erp/meta'), api.cachedGet('/api/erp/stock/mine'), api.cachedGet('/api/erp/products?stock=1')]), []);
  const [meta, mine, products] = data ?? [null, null, null];
  const partIds = useMemo(() => new Set((meta?.myPartial ?? []).filter((p) => p.actions.includes('writeoff')).map((p) => p.id)), [meta]);
  const sources = useMemo(() => (!meta ? [] : meta.warehouses.filter((w) => meta.myWarehouses.includes(w.id) || partIds.has(w.id))
    .map((w) => ({ h: { warehouseId: w.id }, label: partIds.has(w.id) ? `${w.name} (qisman)` : w.name }))), [meta, partIds]);
  const [fromSel, setFrom] = useState(null);
  const from = fromSel ?? sources[0]?.h ?? (mine?.warehouses[0] ? { warehouseId: mine.warehouses[0].id } : {});
  const [q, setQ] = useState('');
  const [list, setList] = useState([]); // { productId, qty, pack: 'without' | 'with' }
  const [editQty, setEditQty] = useState(null);
  const [qtyDraft, setQtyDraft] = useState('');
  const [reasonId, setReasonId] = useState(null);
  const [chargeUser, setChargeUser] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false); // phone: the chosen list opens over the products
  useEffect(() => { if (!open) kioskClear(); }, [open]);
  useEffect(() => () => kioskClear(), []);

  const P = useMemo(() => Object.fromEntries((products ?? []).map((p) => [p.id, p])), [products]);
  // a partly kept place: every product, no quantities (the server says "yetarli emas" if short)
  const partialFrom = partIds.has(from.warehouseId);
  const rows = partialFrom
    ? (products ?? []).filter((p) => p.kind !== 'milk').map((p) => ({ id: p.id, qty: null }))
    : (mine?.warehouses.find((w) => w.id === from.warehouseId)?.rows ?? []).filter((r) => r.qty > 0).map((r) => ({ id: r.product_id, qty: r.qty }));
  const shown = rows.filter((r) => P[r.id] && (!q || textMatch(P[r.id].name, q)));
  const stockOf = (pid) => rows.find((r) => r.id === pid)?.qty ?? null;
  const hasPack = (p) => p?.kind === 'finished' && !!p.pack_id;
  const lines = list.filter((l) => P[l.productId]).map((l) => ({ ...l, p: P[l.productId], stock: stockOf(l.productId) }));
  const over = lines.find((l) => l.stock != null && l.qty > l.stock + 0.0005);
  const reason = meta?.reasons.find((r) => r.id === reasonId);
  const needCharge = reason?.charge === 'staff';
  const ok = lines.length && !over && !!reasonId && (!needCharge || !!chargeUser);

  const add = (pid) => setList((c) => (c.some((x) => x.productId === pid)
    ? c.map((x) => (x.productId === pid ? { ...x, qty: r3(x.qty + 1) } : x))
    : [...c, { productId: pid, qty: 1, pack: 'without' }]));
  const setQty = (pid, qty) => setList((c) => (qty > 0 ? c.map((x) => (x.productId === pid ? { ...x, qty } : x)) : c.filter((x) => x.productId !== pid)));
  const togglePack = (pid) => setList((c) => c.map((x) => (x.productId === pid ? { ...x, pack: x.pack === 'with' ? 'without' : 'with' } : x)));
  const pickFrom = (h) => { setFrom(h); setList([]); };

  const submit = async () => {
    setBusy(true);
    try {
      const body = { type: 'writeoff', uuid: randomUUID(), from, reasonId, note: note || null,
        lines: lines.map((l) => ({ productId: l.productId, qty: l.qty, pack: hasPack(l.p) ? l.pack : undefined })) };
      if (chargeUser === 'company') body.chargeCompany = true;
      else if (chargeUser) body.chargeUserId = chargeUser;
      const d = await api.send('POST', '/api/erp/docs', body, 'Hisobdan chiqarish');
      if (d.queued) { onDone("Internet yo'q — navbatga qo'yildi, internet chiqqanda o'zi yuboriladi"); return; }
      onDone(`${d.label} hisobdan chiqarildi`);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };

  const initial = (p) => <Text style={{ fontSize: 18, fontWeight: '800', color: C.accent }}>{p.name.slice(0, 1).toUpperCase()}</Text>;
  const left = (
    <View style={{ flex: wide ? 1.2 : 1, gap: 10 }}>
      {sources.length > 1 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {sources.map((o) => <Chip key={hKey(o.h)} label={o.label} on={hKey(o.h) === hKey(from)} onPress={() => pickFrom(o.h)} />)}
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
              !!n && { borderColor: C.err, borderWidth: 2 }, pressed && { backgroundColor: C.errSoft }]}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                <Photo photo={p.photo} size={p.photo ? 72 : 40} radius={12}>{initial(p)}</Photo>
                {!!n && <View style={{ minWidth: 28, height: 28, borderRadius: 14, backgroundColor: C.err, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }}>
                  <Text style={{ color: '#fff', fontWeight: '800' }}>{fmtQty(n)}</Text></View>}
              </View>
              <Text style={[s.text, { fontWeight: '700', fontSize: 16 }]} numberOfLines={2}>{p.name}</Text>
              <View style={{ flex: 1 }} />
              {r.qty != null && <Text style={{ fontSize: 13, color: C.muted }}>Bor: {fmtQty(r.qty)} {p.unit}</Text>}
            </Pressable>
          ) : (
            <Pressable key={r.id} onPress={() => add(r.id)} style={({ pressed }) => [s.card, { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
              !!n && { borderColor: C.err }, pressed && { backgroundColor: C.errSoft }]}>
              <View>
                <Photo photo={p.photo} size={52} radius={14}>{initial(p)}</Photo>
                {!!n && <View style={{ position: 'absolute', top: -6, right: -6, minWidth: 24, height: 24, borderRadius: 12, backgroundColor: C.err, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 }}>
                  <Text style={{ color: '#fff', fontWeight: '800', fontSize: 13 }}>{fmtQty(n)}</Text></View>}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[s.text, { fontWeight: '600' }]} numberOfLines={2}>{p.name}</Text>
                {r.qty != null && <Text style={s.muted}>Bor: {fmtQty(r.qty)} {p.unit}</Text>}
              </View>
            </Pressable>
          );
        })}
        {data && !shown.length && <Text style={s.muted}>{rows.length ? 'Mahsulot topilmadi' : "Bu joyda mahsulot yo'q"}</Text>}
      </ScrollView>
    </View>
  );

  const right = (
    <View style={{ flex: 1, gap: 10 }}>
      {!wide && <Pressable onPress={() => setOpen(false)} hitSlop={8}><Text style={{ color: C.accent, fontSize: 17, fontWeight: '600' }}>‹ Mahsulotlar</Text></Pressable>}
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={[s.label, { flex: 1 }]}>Hisobdan chiqariladi · {lines.length}</Text>
        {!!lines.length && <Pressable onPress={() => setList([])}><Text style={{ color: C.err, fontWeight: '600' }}>🗑 Tozalash</Text></Pressable>}
      </View>
      <ScrollView style={{ flex: 1, minHeight: 120 }} contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled">
        {lines.map((l) => {
          const without = l.pack !== 'with';
          const bad = l.stock != null && l.qty > l.stock + 0.0005;
          return (
            <View key={l.productId} style={[s.card, { gap: 8, paddingVertical: 10 }, bad && { borderColor: C.err }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Photo photo={l.p.photo} size={44} radius={10}>{initial(l.p)}</Photo>
                <View style={{ flex: 1 }}>
                  <Text style={[s.text, { fontWeight: '600' }]} numberOfLines={2}>{l.p.name}</Text>
                  {l.stock != null && <Text style={[s.muted, bad && { color: C.err }]}>Bor: {fmtQty(l.stock)} {l.p.unit}</Text>}
                </View>
                {/* the container switch in the corner: green "Idishsiz" by default */}
                {hasPack(l.p) && (
                  <Pressable onPress={() => togglePack(l.productId)} hitSlop={6}
                    style={({ pressed }) => [{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99, borderWidth: 1,
                      backgroundColor: without ? C.okSoft : C.warnSoft, borderColor: without ? C.ok : C.warn }, pressed && { opacity: 0.7 }]}>
                    <Text style={{ fontSize: 13, fontWeight: '700', color: without ? C.ok : C.warn }}>{without ? 'Idishsiz' : 'Idishi bilan'}</Text>
                  </Pressable>
                )}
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
              {hasPack(l.p) && <Text style={[s.muted, { fontSize: 12 }]}>{without ? 'Idish va etiketka omborga qaytadi (yuvilgan), qolgani hisobdan chiqadi' : 'Idish va etiketka bilan to\'liq hisobdan chiqadi'}</Text>}
            </View>
          );
        })}
        {!lines.length && <Text style={[s.muted, { padding: 12 }]}>{wide ? 'Chapdan mahsulot tanlang.' : "Hali tanlanmagan — «‹ Mahsulotlar» dan tanlang."}</Text>}
      </ScrollView>
      <View style={[s.card, { gap: 8 }]}>
        <Text style={s.label}>Sabab</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {(meta?.reasons ?? []).map((r) => <Chip key={r.id} label={r.name} on={r.id === reasonId} onPress={() => { setReasonId(r.id); if (r.charge !== 'staff') setChargeUser(null); }} />)}
          {meta && !meta.reasons.length && <Text style={s.muted}>Sabablar yo'q — panelda Ombor → Sabablar'da qo'shing</Text>}
        </View>
        {needCharge && (
          <>
            <Text style={s.label}>Kim hisobiga?</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Chip label="Kompaniya" on={chargeUser === 'company'} onPress={() => setChargeUser('company')} />
              {(meta?.staff ?? []).filter((u) => u.is_staff !== 0).map((u) => <Chip key={u.id} label={u.name} on={u.id === chargeUser} onPress={() => setChargeUser(u.id)} />)}
            </View>
          </>
        )}
        <TextInput style={s.input} value={note} onChangeText={setNote} placeholder="Izoh (ixtiyoriy)" placeholderTextColor={C.placeholder} />
        {!!over && <Text style={s.err}>{over.p.name}: bor miqdordan ko'p</Text>}
        <Btn title={busy ? 'Yuborilmoqda...' : 'Yakunlash'} kind="danger" onPress={submit} disabled={!ok || busy} />
      </View>
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      <Header title="Hisobdan chiqarish" onBack={onBack} />
      <View style={{ flex: 1, padding: 12, gap: 12, flexDirection: wide ? 'row' : 'column' }}>
        {(wide || !open) && left}
        {wide && <View style={{ width: 1, backgroundColor: C.line }} />}
        {(wide || open) && right}
        {!wide && !open && (
          <Pressable onPress={() => setOpen(true)} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 16,
            backgroundColor: lines.length ? C.err : C.card, borderWidth: 1, borderColor: lines.length ? C.err : C.line }, pressed && { opacity: 0.85 }]}>
            <View style={{ minWidth: 30, height: 30, borderRadius: 15, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: lines.length ? '#fff' : C.accentSoft }}>
              <Text style={{ fontWeight: '800', color: lines.length ? C.err : C.accent }}>{lines.length}</Text>
            </View>
            <Text style={{ flex: 1, fontSize: 16, fontWeight: '700', color: lines.length ? '#fff' : C.text }}>Hisobdan chiqariladi</Text>
            <Text style={{ fontSize: 16, fontWeight: '700', color: lines.length ? '#fff' : C.accent }}>Ochish ›</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}
