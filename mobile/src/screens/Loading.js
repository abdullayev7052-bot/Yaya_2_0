import { useState } from 'react';
import { Platform, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as api from '../api';
import { notify } from '../dialog';
import { Btn, Err, Header, fmtDay, fmtMoney, kioskField, todayLocal, toNumber, useLoad } from '../components';
import { C, fmtQty, s } from '../ui';

// The storekeeper's morning loading (stage 11.3), on the monoblock: today's agents,
// each agent's shops and orders, quantities to load (orders + reserve), sending the
// load to the agent's vehicle and printing the receipts (80 mm printer on the monoblock).

export const canLoad = () => api.can('sales.load');
const LOAD_ST = { sent: ['Qabul kutmoqda', C.warn], accepted: ['Qabul qilindi', C.ok], rejected: ['Rad etildi', C.err], cancelled: ['Bekor', C.err] };

// Print an HTML receipt (web / monoblock only).
export function printHtml(html) {
  if (Platform.OS !== 'web' || typeof document === 'undefined') { notify('Chop etish', 'Chek faqat monoblokdan (brauzerdan) chop etiladi'); return; }
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(f);
  f.onload = () => setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 60000); }, 300);
  f.srcdoc = html;
}
const printLoading = async (params) => {
  try { printHtml((await api.erp('GET', `/sales/print/loading?${new URLSearchParams(params)}`)).html); } catch (e) { notify('Xatolik', e.message); }
};

export function LoadingDay({ tick, onAgent }) {
  const day = todayLocal();
  const { data, err, busy, load } = useLoad(() => api.cachedGet(`/api/erp/sales/loading?day=${day}`), [tick]);
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 10 }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      <Err err={err} />
      <Text style={s.h2}>Yuklama — bugun, {fmtDay(day)}</Text>
      {data && !data.agents.length && <Text style={s.muted}>Bugunga buyurtma yo'q.</Text>}
      {(data?.agents ?? []).map((a) => (
        <Pressable key={a.id} onPress={() => onAgent(a.id)} style={[s.card, { gap: 4 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={[s.text, { flex: 1, fontWeight: '700' }]}>{a.name}</Text>
            <Text style={{ fontWeight: '700', color: a.accepted ? C.ok : a.waiting ? C.warn : a.rejected ? C.err : C.muted }}>
              {a.accepted ? 'Yuklandi' : a.waiting ? 'Kutmoqda' : a.rejected ? 'Rad etildi' : 'Yuklanmagan'}</Text>
          </View>
          <Text style={s.muted}>{a.vehicle ?? "mashina yo'q"} · {a.shops} do'kon · {fmtQty(a.qty)}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function Num({ value, onChange }) {
  return <TextInput style={[s.input, { width: 84, paddingVertical: 8, fontSize: 18, textAlign: 'right' }]} keyboardType="decimal-pad"
    value={value} {...kioskField(value, onChange)} placeholder="0" placeholderTextColor={C.placeholder} />;
}

export function LoadingSheet({ agentId, onBack, onDone }) {
  const day = todayLocal();
  const { data: sh, err, load } = useLoad(() => api.erp('GET', `/sales/loading/${agentId}?day=${day}`), [agentId]);
  const [vals, setVals] = useState({});
  const [busy, setBusy] = useState(false);
  const [autoPrint, setAutoPrint] = useState(Platform.OS === 'web');
  if (!sh) return <View style={{ flex: 1 }}><Header title="Yuklama" onBack={onBack} /><Err err={err} /></View>;
  const val = (pid, k, def) => (vals[pid]?.[k] ?? (def ? String(def) : ''));
  const set = (pid, k, v) => setVals((x) => ({ ...x, [pid]: { ...(x[pid] ?? {}), [k]: v } }));
  const lines = sh.totals.map((t) => ({ productId: t.product_id, orderQty: toNumber(val(t.product_id, 'o', t.left) || 0), reserveQty: toNumber(val(t.product_id, 'r') || 0) }))
    .filter((l) => l.orderQty + l.reserveQty > 0);
  const send = async () => {
    setBusy(true);
    try {
      const l = await api.erp('POST', '/sales/loads', { uuid: randomUUID(), agentId, day, lines });
      if (autoPrint) await printLoading({ day, agentId, loadId: l.id, what: 'all' });
      onDone(`Yuklama Y-${l.number} yuborildi — agent telefonida qabul qilishi kerak`);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  const cancel = async (l) => {
    try { await api.erp('POST', `/sales/loads/${l.id}/cancel`, { reason: 'Omborchi bekor qildi' }); load(); } catch (e) { notify('Xatolik', e.message); }
  };
  return (
    <View style={{ flex: 1 }}>
      <Header title={`${sh.agent.name} — yuklama`} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12 }} keyboardShouldPersistTaps="handled">
        <View style={[s.card, { gap: 6 }]}>
          <Text style={s.text}>Mashina: <Text style={{ fontWeight: '700' }}>{sh.vehicle ? `${sh.vehicle.name} ${sh.vehicle.plate ?? ''}` : "biriktirilmagan"}</Text></Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Btn title="🖨 Hammasi" kind="ghost" style={{ flex: 1 }} onPress={() => printLoading({ day, agentId, what: 'all' })} />
            <Btn title="🖨 Agentga jami" kind="ghost" style={{ flex: 1 }} onPress={() => printLoading({ day, agentId, what: 'summary' })} />
          </View>
        </View>
        <View style={[s.card, { gap: 6 }]}>
          <Text style={s.muted}>Do'konlar ({sh.shops.length})</Text>
          {sh.shops.map((x) => (
            <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
              <View style={{ flex: 1 }}>
                <Text style={[s.text, { fontWeight: '700' }]}>{x.shop}</Text>
                <Text style={s.muted}>{x.lines.map((l) => `${l.product} ${fmtQty(l.qty)}`).join(', ')}</Text>
                <Text style={s.muted}>Summa {fmtMoney(x.total_sum)} · qarzi {fmtMoney(x.debt)}</Text>
              </View>
              <Btn title="🖨" kind="ghost" onPress={() => printLoading({ day, agentId, what: 'shop', orderId: x.id })} />
            </View>
          ))}
        </View>
        <View style={[s.card, { gap: 4 }]}>
          <Text style={s.muted}>Yuklash: buyurtma uchun + zaxira (sotuv emas, mashinaga o'tkazma)</Text>
          {sh.totals.map((t) => (
            <View key={t.product_id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
              <View style={{ flex: 1 }}>
                <Text style={s.text}>{t.product}</Text>
                <Text style={s.muted}>Buyurtma {fmtQty(t.order_qty)}{t.loaded ? ` · yuklangan ${fmtQty(t.loaded)}` : ''} · omborda {t.stock == null ? '—' : fmtQty(t.stock)}</Text>
              </View>
              <Num value={val(t.product_id, 'o', t.left)} onChange={(v) => set(t.product_id, 'o', v)} />
              <Num value={val(t.product_id, 'r')} onChange={(v) => set(t.product_id, 'r', v)} />
            </View>
          ))}
          <Text style={[s.muted, { textAlign: 'right' }]}>chap: buyurtma uchun · o'ng: zaxira</Text>
          {Platform.OS === 'web' && (
            <Pressable onPress={() => setAutoPrint(!autoPrint)} style={{ flexDirection: 'row', gap: 8, alignItems: 'center', paddingVertical: 6 }}>
              <Text style={{ fontSize: 20 }}>{autoPrint ? '☑' : '☐'}</Text><Text style={s.text}>Yuborgach cheklarni chop etish</Text>
            </Pressable>
          )}
          <Btn title={busy ? 'Yuborilmoqda…' : 'Agentga yuborish'} onPress={send} disabled={busy || !lines.length || !sh.vehicle} />
        </View>
        {!!sh.loads.length && (
          <View style={[s.card, { gap: 6 }]}>
            <Text style={s.muted}>Yuklamalar</Text>
            {sh.loads.map((l) => (
              <View key={l.id} style={{ gap: 2, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={[s.text, { flex: 1, fontWeight: '700' }]}>Y-{l.number} · {fmtQty(l.total)}</Text>
                  <Text style={{ color: LOAD_ST[l.status]?.[1] ?? C.muted, fontWeight: '700' }}>{LOAD_ST[l.status]?.[0] ?? l.status}</Text>
                </View>
                {!!l.reject_reason && <Text style={s.err}>{l.reject_reason}</Text>}
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Btn title="🖨" kind="ghost" onPress={() => printLoading({ day, agentId, loadId: l.id, what: 'all' })} />
                  {l.status === 'sent' && <Btn title="Bekor qilish" kind="ghost" onPress={() => cancel(l)} />}
                </View>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}
