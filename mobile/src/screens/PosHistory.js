import { useEffect, useState } from 'react';
import { Modal, Pressable, RefreshControl, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import * as api from '../api';
import { notify } from '../dialog';
import { Btn, Err, Pill, SearchBar, fmtDT, fmtMoney, useLoad } from '../components';
import { C, fmtQty, s } from '../ui';
import { printHtml } from './Loading';

// Savdolar (the monoblock's sales history): ordinary sales or returns — not the
// agents' sales. Pick one to see its receipt; print it, cancel it, or (a sale)
// take goods back: that opens the Sotuv screen in return mode with the sale's
// customer and goods.

const METHOD = { cash: 'Naqd', card: 'Karta', bank: 'Bank', debt: 'Qarzdorlik' };

export function PosHistory({ tick, onReturn, onDone }) {
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const [type, setType] = useState('sale');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(null);
  const [cancel, setCancel] = useState(null); // reason text while asking
  const [busy, setBusy] = useState(false);
  const { data, err, busy: loading, load } = useLoad(() => api.erp('GET', `/sales/pos/docs?type=${type}&q=${encodeURIComponent(q)}`), [type, q, tick]);
  useEffect(() => { setSel(null); }, [type]);
  const d = data?.find((x) => x.id === sel) ?? null;
  const print = async () => { try { printHtml((await api.erp('GET', `/sales/pos/receipt/${d.id}`)).html); } catch (e) { notify('Xatolik', e.message); } };
  const doCancel = async () => {
    setBusy(true);
    try {
      await api.erp('POST', `/sales/pos/docs/${d.id}/cancel`, { reason: cancel });
      setCancel(null);
      onDone(`${d.label} bekor qilindi`);
      load();
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  const goReturn = () => onReturn({ person: d.person ? { ...d.person, balance: null } : null, lines: d.lines.map((l) => ({ productId: l.product_id, qty: l.qty })) });
  // 5.9 Tahrirlash: the till opens with this receipt's goods (at its prices) and customer
  const canEdit = d && d.status === 'posted' && api.can(d.type === 'sale' ? 'sales.pos' : 'sales.pos_return')
    && (api.can('sales.pos_all') || (api.can('sales.pos_edit_own') && d.created_by_id === api.me()?.id));
  const goEdit = () => onReturn({ edit: { id: d.id, label: d.label, type: d.type, kind: d.kind, note: d.note ?? '', personId: d.person?.id ?? null, personName: d.person?.name ?? null }, person: d.person ? { ...d.person, balance: null } : null,
    lines: d.lines.map((l) => ({ productId: l.product_id, qty: l.qty, price: l.price })) });

  const list = (
    <View style={{ flex: wide ? 1.6 : undefined, gap: 10 }}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        {[['sale', 'Sotuv'], ['return', 'Qaytarish']].map(([k, t]) => (
          <Pressable key={k} onPress={() => setType(k)} style={[{ paddingHorizontal: 16, paddingVertical: 10, borderRadius: 99, borderWidth: 1, borderColor: C.line, backgroundColor: C.card }, type === k && { backgroundColor: C.accent, borderColor: C.accent }]}>
            <Text style={{ fontSize: 15, fontWeight: '700', color: type === k ? C.accentText : C.text }}>{t}</Text>
          </Pressable>
        ))}
        {wide && <View style={{ flex: 1 }}><SearchBar value={q} onChange={setQ} placeholder="🔍  Mijoz yoki raqam" /></View>}
      </View>
      {!wide && <SearchBar value={q} onChange={setQ} placeholder="🔍  Mijoz yoki raqam" />}
      <Err err={err} />
      {wide ? (
        <View style={[s.card, { padding: 0, flex: 1 }]}>
          <View style={{ flexDirection: 'row', paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderColor: C.line }}>
            {[['№', 0.6], ['Holati', 1.2], ['Mijoz', 1.6], ['Jami', 1.2], ['Sana', 1.5]].map(([t, f]) => <Text key={t} style={[s.label, { flex: f }]}>{t}</Text>)}
          </View>
          <ScrollView refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}>
            {(data ?? []).map((x) => (
              <Pressable key={x.id} onPress={() => setSel(x.id)} style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 14, borderBottomWidth: 1, borderColor: C.line, backgroundColor: sel === x.id ? C.accentSoft : 'transparent' }}>
                <Text style={[s.text, { flex: 0.6, fontWeight: '700' }]}>{x.label}</Text>
                <View style={{ flex: 1.2 }}><StatusPill x={x} /></View>
                <View style={{ flex: 1.6, paddingRight: 8 }}>
                  <Text style={s.text} numberOfLines={1}>{x.person?.name ?? '—'}</Text>
                  {!!x.note && <Text style={[s.muted, { fontSize: 13 }]} numberOfLines={1}>{x.note}</Text>}
                </View>
                <Text style={[s.text, { flex: 1.2, fontWeight: '700' }]}>{fmtMoney(x.total)}</Text>
                <Text style={[s.muted, { flex: 1.5 }]}>{fmtDT(x.doc_date)}</Text>
              </Pressable>
            ))}
            {data && !data.length && <Text style={[s.muted, { padding: 16 }]}>{type === 'sale' ? 'Sotuv' : 'Qaytarish'} yo'q</Text>}
          </ScrollView>
        </View>
      ) : (
        // phone: one card per sale (no table)
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 8, paddingBottom: 12 }} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}>
          {(data ?? []).map((x) => (
            <Pressable key={x.id} onPress={() => setSel(x.id)} style={({ pressed }) => [s.card, { gap: 4, paddingVertical: 12 }, pressed && { opacity: 0.7 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={[s.text, { fontWeight: '800' }]}>{x.label}</Text>
                <StatusPill x={x} />
                <Text style={[s.text, { flex: 1, textAlign: 'right', fontWeight: '800', color: C.accent }]}>{fmtMoney(x.total)} so'm</Text>
              </View>
              <Text style={s.muted} numberOfLines={1}>{x.person?.name ?? 'Mijozsiz'} · {fmtDT(x.doc_date)}</Text>
              {!!x.note && <Text style={s.muted} numberOfLines={2}>Izoh: {x.note}</Text>}
            </Pressable>
          ))}
          {data && !data.length && <Text style={[s.muted, { padding: 16 }]}>{type === 'sale' ? 'Sotuv' : 'Qaytarish'} yo'q</Text>}
        </ScrollView>
      )}
    </View>
  );
  const pays = d ? (d.type === 'sale' ? d.payments : d.refunds) : null;
  const detail = d ? (
    <View style={[s.card, { flex: 1, gap: 6 }]}>
      {!wide && <Pressable onPress={() => setSel(null)} hitSlop={8}><Text style={{ color: C.accent, fontWeight: '700', fontSize: 16 }}>‹ Ro'yxatga qaytish</Text></Pressable>}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 4 }}>
        <Text style={[s.h2, { textAlign: 'center' }]}>{d.type === 'sale' ? 'Sotuv cheki' : `Qaytarish (${d.kind === 'expired' ? "muddati o'tgan" : 'toza'})`} {d.label}</Text>
        {d.status === 'cancelled' && <Text style={[s.err, { textAlign: 'center' }]}>BEKOR QILINGAN — {d.cancel_reason}</Text>}
        {!!d.edited_from && <Text style={[s.muted, { textAlign: 'center' }]}>{d.edited_from.label} o'rniga (tahrirlangan)</Text>}
        <Row k="Sotuvchi" v={d.seller ?? ''} />
        <Row k="Mijoz" v={d.person?.name ?? '—'} />
        {!!d.person?.phone && <Row k="Telefon" v={d.person.phone} />}
        <Row k="Sana" v={fmtDT(d.doc_date)} />
        {!!d.note && <Text style={s.text}>Izoh: <Text style={{ fontWeight: '700' }}>{d.note}</Text></Text>}
        <View style={{ borderTopWidth: 1, borderStyle: 'dashed', borderColor: C.line, marginVertical: 6 }} />
        {d.lines.map((l, i) => (
          <View key={i} style={{ gap: 2 }}>
            <Text style={[s.text, { fontWeight: '700' }]}>{i + 1}. {l.product}</Text>
            <Row k={`${fmtQty(l.qty)} ${l.unit} × ${fmtMoney(l.price)}`} v={fmtMoney(l.sum)} />
          </View>
        ))}
        <View style={{ borderTopWidth: 1, borderStyle: 'dashed', borderColor: C.line, marginVertical: 6 }} />
        <Row k="Jami" v={fmtMoney(d.total)} bold />
        {pays && Object.entries(pays).map(([m, a]) => <Row key={m} k={`${d.type === 'sale' ? '' : 'Qaytarildi: '}${METHOD[m] ?? m}`} v={fmtMoney(a)} />)}
        {d.balance_before != null && (
          <>
            <View style={{ borderTopWidth: 1, borderStyle: 'dashed', borderColor: C.line, marginVertical: 6 }} />
            <Row k="Mijoz balansi: oldin" v={fmtMoney(d.balance_before)} />
            <Row k="keyin" v={fmtMoney(d.balance_after)} bold />
          </>
        )}
      </ScrollView>
      {d.status === 'posted' && (api.can('sales.pos_all') || (api.can('sales.pos_cancel_own') && d.created_by_id === api.me()?.id)) && <Btn title="Bekor qilish" kind="danger" disabled={busy} onPress={() => setCancel('')} />}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {d.type === 'sale' && d.status === 'posted' && api.can('sales.pos_return') && <Btn title="Qaytarish" kind="ghost" style={{ flex: 1 }} onPress={goReturn} />}
        {canEdit && <Btn title="Tahrirlash" kind="ghost" style={{ flex: 1 }} onPress={goEdit} />}
        <Btn title="Chop etish" style={{ flex: 1 }} onPress={print} />
      </View>
    </View>
  ) : (wide ? <View style={[s.card, { flex: 1, alignItems: 'center', justifyContent: 'center' }]}><Text style={s.muted}>Chekni ko'rish uchun ro'yxatdan tanlang</Text></View> : null);
  return (
    <View style={{ flex: 1, padding: 12, gap: 12, flexDirection: wide ? 'row' : 'column' }}>
      {(wide || !d) && list}
      {detail}
      <Modal visible={cancel != null} transparent animationType="fade" onRequestClose={() => setCancel(null)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' }} onPress={() => setCancel(null)} />
        <View style={{ position: 'absolute', top: '25%', left: wide ? '25%' : 12, right: wide ? '25%' : 12, backgroundColor: C.card, borderRadius: 16, padding: 18, gap: 12 }}>
          <Text style={s.h2}>{d?.label} — bekor qilish</Text>
          <TextInput style={s.input} value={cancel ?? ''} onChangeText={setCancel} placeholder="Sabab" placeholderTextColor={C.placeholder} autoFocus />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Btn title="Orqaga" kind="ghost" style={{ flex: 1 }} onPress={() => setCancel(null)} />
            <Btn title={busy ? '…' : 'Bekor qilish'} kind="danger" style={{ flex: 1 }} disabled={busy || !cancel?.trim()} onPress={doCancel} />
          </View>
        </View>
      </Modal>
    </View>
  );
}

function StatusPill({ x }) {
  return x.status === 'cancelled' ? <Pill text="Bekor qilingan" tone="err" /> : <Pill text="Yakunlangan" tone="ok" />;
}

function Row({ k, v, bold }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <Text style={[s.text, { flex: 1 }, bold && { fontWeight: '700' }]}>{k}</Text>
      <Text style={[s.text, bold && { fontWeight: '700' }]}>{v}</Text>
    </View>
  );
}
