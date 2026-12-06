import { useState } from 'react';
import { Modal, Pressable, RefreshControl, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import * as api from '../api';
import { notify } from '../dialog';
import { Btn, Err, SearchBar, fmtDT, fmtMoney, useLoad, READABLE } from '../components';
import { TxForm } from './Cash';
import { C, fmtQty, s } from '../ui';

// Mijozlar on the monoblock: the till's customers — search, add, edit, and each
// one's balance with what they bought and returned. (Staff, suppliers and shops
// will join them under one card later: "Kontragentlar".)

export function Customers({ tick, onDone }) {
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(null);
  const [form, setForm] = useState(null); // { id?, name, phone, note }
  const [busy, setBusy] = useState(false);
  // Pul olish: Kassaga kirim — "Mijoz to'lovi" with this customer; only the sum is left to write
  const [take, setTake] = useState(null); // { overview, party }
  const { data: cashO } = useLoad(() => api.finApi('GET', '/cash').catch(() => null), [tick]);
  const canTake = !!cashO?.canCreate;
  const openTake = (x) => setTake({ overview: cashO, party: { id: x.id, name: x.name, balance: x.balance } });
  const { data, err, busy: loading, load } = useLoad(() => api.erp('GET', `/sales/customers?q=${encodeURIComponent(q)}`), [q, tick]);
  const { data: d, load: loadOne } = useLoad(() => (sel ? api.erp('GET', `/sales/customers/${sel}`) : Promise.resolve(null)), [sel, tick]);
  const save = async () => {
    setBusy(true);
    try {
      const body = { name: form.name, phone: form.phone, note: form.note };
      const r = form.id ? await api.erp('PUT', `/sales/customers/${form.id}`, body) : await api.erp('POST', '/sales/customers', body);
      setForm(null); setSel(r.id); load(); loadOne();
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  if (take) {
    return <TxForm dir="in" overview={take.overview} preset={{ role: 'person', party: take.party }} onBack={() => setTake(null)}
      onDone={(m) => { setTake(null); load(); loadOne(); onDone?.(m); }} />;
  }
  const list = (
    <View style={{ flex: wide ? 1.2 : undefined, gap: 10 }}>
      <SearchBar value={q} onChange={setQ} placeholder="🔍  Ism yoki telefon" right={<Btn title="+ Mijoz" kind="ghost" onPress={() => setForm({ name: q, phone: '', note: '' })} />} />
      <Err err={err} />
      {(data ?? []).map((x) => (
        <Pressable key={x.id} onPress={() => setSel(x.id)} style={({ pressed }) => [s.card, { flexDirection: 'row', alignItems: 'center', gap: 10, borderColor: sel === x.id ? C.accent : C.line }, pressed && { opacity: 0.6 }]}>
          <View style={{ flex: 1 }}>
            <Text style={[s.text, { fontWeight: '700' }]}>{x.name}</Text>
            <Text style={s.muted}>{x.phone || '—'}{x.last_at ? ` · oxirgi xarid ${fmtDT(x.last_at)}` : ''}</Text>
          </View>
          {x.balance != null && <Text style={{ fontWeight: '700', color: x.balance > 0 ? C.err : C.text }}>{fmtMoney(x.balance)}</Text>}
          {canTake && <Btn title="Pul olish" kind="ghost" onPress={() => openTake(x)} />}
        </Pressable>
      ))}
      {data && !data.length && <Text style={s.muted}>Mijoz topilmadi</Text>}
    </View>
  );
  const card = d && (
    <View style={{ flex: wide ? 1 : undefined, gap: 10 }}>
      <View style={[s.card, { gap: 6 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={[s.h2, { flex: 1 }]}>{d.name}</Text>
          <Btn title="Tahrirlash" kind="ghost" onPress={() => setForm({ id: d.id, name: d.name, phone: d.phone ?? '', note: d.note ?? '' })} />
        </View>
        {!!d.phone && <Text style={s.muted}>{d.phone}</Text>}
        {d.balance != null && <Text style={s.text}>Balans: <Text style={{ fontWeight: '700', color: d.balance > 0 ? C.err : C.text }}>{fmtMoney(d.balance)}</Text> so'm</Text>}
        <Text style={s.muted}>Xaridlar {fmtMoney(d.totals.sales)} · qaytarishlar {fmtMoney(d.totals.returns)}</Text>
      </View>
      {d.docs.map((x) => (
        <View key={x.id} style={[s.card, { gap: 2, opacity: x.status === 'posted' ? 1 : 0.5 }]}>
          <View style={{ flexDirection: 'row' }}>
            <Text style={[s.text, { flex: 1, fontWeight: '700' }]}>{x.label} · {x.type === 'sale' ? 'Sotuv' : 'Qaytarish'}{x.status === 'posted' ? '' : ' (bekor)'}</Text>
            <Text style={[s.text, { fontWeight: '700' }]}>{fmtMoney(x.total)}</Text>
          </View>
          <Text style={s.muted}>{fmtDT(x.doc_date)}</Text>
          <Text style={s.muted}>{x.lines.map((l) => `${l.product} × ${fmtQty(l.qty)}`).join(', ')}</Text>
        </View>
      ))}
      {!d.docs.length && <Text style={s.muted}>Xarid yo'q</Text>}
    </View>
  );
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...READABLE }} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}>
      <View style={{ flexDirection: wide ? 'row' : 'column', gap: 12, alignItems: 'flex-start' }}>{list}{card}</View>
      <Modal visible={!!form} transparent animationType="fade" onRequestClose={() => setForm(null)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' }} onPress={() => setForm(null)} />
        {!!form && (
          <View style={{ position: 'absolute', top: '15%', left: '15%', right: '15%', backgroundColor: C.card, borderRadius: 16, padding: 16, gap: 10 }}>
            <Text style={s.h2}>{form.id ? 'Mijozni tahrirlash' : 'Yangi mijoz'}</Text>
            <TextInput style={s.input} placeholder="Ism" placeholderTextColor={C.placeholder} value={form.name} onChangeText={(v) => setForm({ ...form, name: v })} />
            <TextInput style={s.input} placeholder="Telefon" placeholderTextColor={C.placeholder} keyboardType="phone-pad" value={form.phone} onChangeText={(v) => setForm({ ...form, phone: v })} />
            <TextInput style={s.input} placeholder="Izoh" placeholderTextColor={C.placeholder} value={form.note} onChangeText={(v) => setForm({ ...form, note: v })} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Btn title="Bekor" kind="ghost" style={{ flex: 1 }} onPress={() => setForm(null)} />
              <Btn title={busy ? '...' : 'Saqlash'} style={{ flex: 1 }} disabled={busy || !form.name?.trim()} onPress={save} />
            </View>
          </View>
        )}
      </Modal>
    </ScrollView>
  );
}
