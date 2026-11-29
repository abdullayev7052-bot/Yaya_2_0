import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as api from '../api';
import { ask, notify } from '../dialog';
import { Btn, Err, Header, SearchBar, addDays, fmtDay, fmtMoney, kioskField, textMatch, toNumber, useLoad } from '../components';
import { C, fmtQty, s } from '../ui';

// The agent's part of the app (stage 11.2): my shops with their next visit, and the
// order for the next visit. Works offline: the list is the last one loaded, and an
// order saved without internet waits in the outbox (it carries its own uuid, so a
// re-send never makes a second order). Visits, returns, sales and payments come in 11.4.

export const canAgent = () => api.can('sales.agent');
const BOARD = '/api/erp/sales/my';

// Morning loads waiting for me: accept the whole load or reject it (with a reason).
function MyLoads({ tick, onChanged }) {
  const { data } = useLoad(() => api.cachedGet('/api/erp/sales/my/loads'), [tick]);
  const [rejectFor, setRejectFor] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (path, body, okMsg) => {
    setBusy(true);
    try {
      const r = await api.send('POST', path, body, okMsg);
      onChanged(r.queued ? "Internet yo'q — navbatga qo'yildi" : okMsg);
      setRejectFor(null); setReason('');
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  const list = (data ?? []).filter((l) => l.status === 'sent');
  const done = (data ?? []).filter((l) => l.status === 'accepted');
  if (!list.length && !done.length) return null;
  return (
    <View style={{ gap: 10 }}>
      {list.map((l) => (
        <View key={l.id} style={[s.card, { gap: 6, borderColor: C.warn, borderWidth: 2 }]}>
          <Text style={[s.text, { fontWeight: '700' }]}>Yuklama Y-{l.number} — qabul qiling</Text>
          <Text style={s.muted}>{l.vehicle ?? ''} · {fmtDay(l.day)}</Text>
          {l.lines.map((x) => (
            <View key={x.product_id} style={{ flexDirection: 'row' }}>
              <Text style={[s.text, { flex: 1 }]}>{x.product}</Text>
              <Text style={[s.text, { fontWeight: '700' }]}>{fmtQty(x.qty)} {x.unit}</Text>
            </View>
          ))}
          <Text style={[s.text, { textAlign: 'right' }]}>Jami: <Text style={{ fontWeight: '700' }}>{fmtQty(l.total)}</Text>
            {l.lines.some((x) => x.reserve_qty > 0) ? `  (zaxira ${fmtQty(l.lines.reduce((a, x) => a + x.reserve_qty, 0))})` : ''}</Text>
          {rejectFor === l.id ? (
            <View style={{ gap: 8 }}>
              <TextInput style={s.input} value={reason} onChangeText={setReason} placeholder="Sababi (nima noto'g'ri)" placeholderTextColor={C.placeholder} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Btn title="Orqaga" kind="ghost" style={{ flex: 1 }} onPress={() => setRejectFor(null)} />
                <Btn title="Rad etish" kind="danger" style={{ flex: 1 }} disabled={busy} onPress={() => act(`/api/erp/sales/loads/${l.id}/reject`, { reason: reason || 'Agent rad etdi' }, `Yuklama Y-${l.number} rad etildi — omborchi to'g'irlab qayta yuboradi`)} />
              </View>
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Btn title="Rad etish" kind="ghost" style={{ flex: 1 }} onPress={() => setRejectFor(l.id)} />
              <Btn title={busy ? '…' : 'Qabul qildim'} style={{ flex: 2 }} disabled={busy} onPress={() => act(`/api/erp/sales/loads/${l.id}/accept`, {}, `Yuklama Y-${l.number} qabul qilindi — mahsulot mashinada`)} />
            </View>
          )}
        </View>
      ))}
      {!!done.length && <Text style={s.muted}>Bugun qabul qilingan: {done.map((l) => `Y-${l.number} (${fmtQty(l.total)})`).join(', ')}</Text>}
    </View>
  );
}

export function AgentShops({ tick, onOrder, onChanged }) {
  const { data, err, busy, load } = useLoad(() => api.cachedGet(BOARD), [tick]);
  const [q, setQ] = useState('');
  const shops = useMemo(() => (data?.shops ?? []).filter((x) => !q || textMatch(`${x.name} ${x.owner ?? ''} ${x.address ?? ''} ${x.phone ?? ''} ${x.code ?? ''}`, q)), [data, q]);
  const today = data?.today;
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 10 }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />} keyboardShouldPersistTaps="handled">
      <Err err={err} />
      <MyLoads tick={tick} onChanged={(m) => { onChanged?.(m); load(); }} />
      <SearchBar value={q} onChange={setQ} placeholder="🔍  Do'kon, egasi, manzil" />
      {data && <Text style={s.muted}>{data.shops.length} ta do'kon · buyurtma odatda {data.settings.next_order_days} kundan keyingi tashrif uchun</Text>}
      {data && !data.shops.length && <Text style={[s.muted, { padding: 12 }]}>Sizga hali do'kon biriktirilmagan.</Text>}
      {shops.map((x) => {
        const o = x.orders[0];
        const due = x.next_visit && today && x.next_visit <= today;
        return (
          <Pressable key={x.id} onPress={() => onOrder(x.id)} style={[s.card, { gap: 4 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={[s.text, { flex: 1, fontWeight: '700' }]} numberOfLines={1}>{x.name}</Text>
              {!!x.next_visit && <Text style={{ fontWeight: '700', color: due ? C.warn : C.muted }}>{x.next_visit === today ? 'Bugun' : fmtDay(x.next_visit)}</Text>}
            </View>
            {!!(x.address || x.region) && <Text style={s.muted} numberOfLines={1}>{[x.address, x.region].filter(Boolean).join(' · ')}</Text>}
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <Text style={s.muted}>Qarzi: <Text style={{ color: x.balance > 0 ? C.err : C.text, fontWeight: '700' }}>{fmtMoney(x.balance)}</Text></Text>
              <Text style={[s.muted, { flex: 1, textAlign: 'right' }]}>{o ? `Buyurtma ${fmtDay(o.delivery_date)}: ${fmtQty(o.total)}${o.locked ? ' 🔒' : ''}` : "Buyurtma yo'q"}</Text>
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function QtyLine({ name, unit, value, onChange }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
      <Text style={[s.text, { flex: 1 }]}>{name}</Text>
      <TextInput style={[s.input, { width: 100, paddingVertical: 8, fontSize: 18, textAlign: 'right' }]} keyboardType="decimal-pad"
        value={value} {...kioskField(value, onChange)} placeholder="0" placeholderTextColor={C.placeholder} />
      <Text style={[s.muted, { width: 36 }]}>{unit}</Text>
    </View>
  );
}

// The order of one shop for its next visit (new, or the open one to change).
export function AgentOrder({ shopId, onBack, onDone }) {
  const { data, err } = useLoad(() => api.cachedGet(BOARD), []);
  const shop = data?.shops.find((x) => x.id === shopId);
  const cur = shop?.orders.find((o) => o.status === 'new') ?? null;
  const [day, setDay] = useState(null);
  const [qty, setQty] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!data || !shop) return <View style={{ flex: 1 }}><Header title="Buyurtma" onBack={onBack} /><Err err={err || (data ? "Do'kon topilmadi" : '')} /></View>;
  const date = day ?? cur?.delivery_date ?? data.defaultDate;
  const values = qty ?? Object.fromEntries((cur?.lines ?? []).map((l) => [l.product_id, String(l.qty)]));
  const lines = data.products.map((p) => ({ productId: p.id, qty: toNumber(values[p.id] || 0) })).filter((l) => l.qty > 0);
  const locked = !!cur?.locked;
  const minDay = cur && date === cur.delivery_date ? cur.delivery_date : data.minDate;
  const total = lines.reduce((a, l) => a + l.qty, 0);

  const save = async () => {
    setBusy(true);
    try {
      const body = { uuid: cur?.uuid ?? randomUUID(), customerId: shop.id, deliveryDate: date, lines };
      const r = await api.send('PUT', '/api/erp/sales/orders', body, `Buyurtma: ${shop.name}`);
      onDone(r.queued ? "Internet yo'q — buyurtma navbatga qo'yildi, internet chiqqanda o'zi yuboriladi" : `Buyurtma saqlandi: ${shop.name}, ${fmtDay(date)}`);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  const cancel = () => ask('Buyurtmani bekor qilish', `${shop.name}, ${fmtDay(cur.delivery_date)} buyurtmasi bekor qilinsinmi?`, 'Bekor qilish', async () => {
    try {
      const r = await api.send('POST', `/api/erp/sales/orders/${cur.id}/cancel`, { reason: 'agent' }, `Bekor: ${shop.name}`);
      onDone(r.queued ? "Internet yo'q — navbatga qo'yildi" : 'Buyurtma bekor qilindi');
    } catch (e) { notify('Xatolik', e.message); }
  });

  return (
    <View style={{ flex: 1 }}>
      <Header title={shop.name} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12 }} keyboardShouldPersistTaps="handled">
        <View style={[s.card, { gap: 4 }]}>
          {!!shop.owner && <Text style={s.text}>{shop.owner}{shop.phone ? ` · ${shop.phone}` : ''}</Text>}
          {!!shop.address && <Text style={s.muted}>{shop.address}</Text>}
          <Text style={s.muted}>Qarzi: <Text style={{ fontWeight: '700', color: shop.balance > 0 ? C.err : C.text }}>{fmtMoney(shop.balance)}</Text>
            {shop.credit_limit != null ? `  ·  limit ${fmtMoney(shop.credit_limit)}` : ''}</Text>
        </View>
        <View style={[s.card, { gap: 8 }]}>
          <Text style={s.muted}>Keyingi tashrif (yetkazish sanasi)</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Pressable style={[s.btnGhost, { paddingHorizontal: 18 }, (date <= minDay || locked) && { opacity: 0.3 }]} disabled={date <= minDay || locked} onPress={() => setDay(addDays(date, -1))}><Text style={s.btnGhostText}>‹</Text></Pressable>
            <Text style={[s.h2, { flex: 1, textAlign: 'center' }]}>{fmtDay(date)}</Text>
            <Pressable style={[s.btnGhost, { paddingHorizontal: 18 }, locked && { opacity: 0.3 }]} disabled={locked} onPress={() => setDay(addDays(date, 1))}><Text style={s.btnGhostText}>›</Text></Pressable>
          </View>
          {locked ? <Text style={s.err}>🔒 O'zgartirish muddati o'tgan ({cur.lock_at} gacha edi) — o'zgartirish uchun rahbarga ayting.</Text>
            : <Text style={s.muted}>{cur ? `Bu buyurtmani ${cur.lock_at} gacha o'zgartirish mumkin.` : `Kamida ${data.settings.min_visit_days} kundan keyin.`}</Text>}
        </View>
        <View style={[s.card, { gap: 2 }]}>
          <Text style={[s.muted, { marginBottom: 4 }]}>Mahsulotlar</Text>
          {data.products.map((p) => (
            <QtyLine key={p.id} name={p.name} unit={p.unit} value={values[p.id] ?? ''}
              onChange={(v) => !locked && setQty({ ...values, [p.id]: v })} />
          ))}
          <Text style={[s.text, { textAlign: 'right', marginTop: 6, fontWeight: '700' }]}>Jami: {fmtQty(total)}</Text>
        </View>
        {!locked && <Btn title={busy ? 'Saqlanmoqda…' : cur ? 'Buyurtmani saqlash' : 'Buyurtma berish'} onPress={save} disabled={busy || !lines.length} />}
        {!locked && cur && <Btn title="Buyurtmani bekor qilish" kind="ghost" onPress={cancel} />}
      </ScrollView>
    </View>
  );
}
