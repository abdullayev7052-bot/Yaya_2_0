import { useState } from 'react';
import { Platform, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as api from '../api';
import { notify } from '../dialog';
import { Btn, Chip, Err, Header, fmtDay, fmtMoney, kioskField, textMatch, todayLocal, toNumber, useLoad } from '../components';
import { C, fmtQty, s } from '../ui';

// The storekeeper's morning loading (stage 11.3), on the monoblock: today's agents,
// each agent's shops and orders, quantities to load (orders + reserve), sending the
// load to the agent's vehicle and printing the receipts (80 mm printer on the monoblock).

export const canLoad = () => api.canAny('sales.load', 'sales.cash');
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
  // the morning (orders) and the evening (what is left in the vehicle, cash) together
  const { data, err, busy, load } = useLoad(async () => {
    const [m, e] = await Promise.all([api.cachedGet(`/api/erp/sales/loading?day=${day}`), api.cachedGet(`/api/erp/sales/evening?day=${day}`)]);
    const all = new Map(e.agents.map((a) => [a.id, { ...a, shops: 0, qty: 0 }]));
    for (const a of m.agents) all.set(a.id, { ...(all.get(a.id) ?? {}), ...a });
    return [...all.values()].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
  }, [tick]);
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 10 }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      <Err err={err} />
      <Text style={s.h2}>Yuklama va kechki qabul — {fmtDay(day)}</Text>
      {data && !data.length && <Text style={s.muted}>Bugun agent yo'q.</Text>}
      {(data ?? []).map((a) => (
        <Pressable key={a.id} onPress={() => onAgent(a.id)} style={[s.card, { gap: 4 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={[s.text, { flex: 1, fontWeight: '700' }]}>{a.name}</Text>
            <Text style={{ fontWeight: '700', color: a.accepted ? C.ok : a.waiting ? C.warn : a.rejected ? C.err : C.muted }}>
              {a.returned ? 'Qaytdi' : a.accepted ? 'Yuklandi' : a.waiting ? 'Kutmoqda' : a.rejected ? 'Rad etildi' : 'Yuklanmagan'}</Text>
          </View>
          <Text style={s.muted}>{a.vehicle ?? "mashina yo'q"} · {a.shops} do'kon · {fmtQty(a.qty)}
            {a.left_clean || a.left_expired ? ` · mashinada ${fmtQty((a.left_clean ?? 0) + (a.left_expired ?? 0))}` : ''}{a.cash_now ? ` · naqd ${fmtMoney(a.cash_now)}` : ''}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function Num({ value, onChange, placeholder = '0' }) {
  return <TextInput style={[s.input, { width: 84, paddingVertical: 8, fontSize: 18, textAlign: 'right' }]} keyboardType="decimal-pad"
    value={value} {...kioskField(value, onChange)} placeholder={placeholder} placeholderTextColor={C.placeholder} />;
}

export function LoadingSheet({ agentId, onBack, onDone, onConfirm }) {
  const day = todayLocal();
  const { data: sh, err, load } = useLoad(() => api.erp('GET', `/sales/loading/${agentId}?day=${day}`), [agentId]);
  const [vals, setVals] = useState({});
  const [crates, setCrates] = useState(''); // required with every load, 0 allowed
  const [busy, setBusy] = useState(false);
  const [autoPrint, setAutoPrint] = useState(Platform.OS === 'web');
  // products not in any order, added as reserve (found by name)
  const { data: all } = useLoad(() => api.erp('GET', '/products?stock=1'), []);
  const [extra, setExtra] = useState([]);
  const [search, setSearch] = useState('');
  if (!sh) return <View style={{ flex: 1 }}><Header title="Yuklama" onBack={onBack} /><Err err={err} /></View>;
  const val = (pid, k, def) => (vals[pid]?.[k] ?? (def ? String(def) : ''));
  const set = (pid, k, v) => setVals((x) => ({ ...x, [pid]: { ...(x[pid] ?? {}), [k]: v } }));
  // the order part is exactly the confirmed orders; only the reserve is typed
  const lines = [...sh.totals.map((t) => ({ productId: t.product_id, orderQty: t.left, reserveQty: toNumber(val(t.product_id, 'r') || 0) })),
    ...extra.map((x) => ({ productId: x.id, orderQty: 0, reserveQty: toNumber(val(x.id, 'r') || 0) }))]
    .filter((l) => l.orderQty + l.reserveQty > 0);
  const found = search.trim().length >= 2 ? (all ?? []).filter((p) => ['finished', 'semi'].includes(p.kind) && !p.has_variants && textMatch(p.name, search)
    && !sh.totals.some((t) => t.product_id === p.id) && !extra.some((x) => x.id === p.id)).slice(0, 8) : [];
  const send = async () => {
    if (!/^\d+$/.test(crates.trim())) { notify('Savat', "Nechta savat yuborilganini yozing (savat bo'lmasa 0)"); return; }
    setBusy(true);
    try {
      const l = await api.send('POST', '/api/erp/sales/loads', { uuid: randomUUID(), agentId, day, lines, crates: Number(crates) }, `Agentga yuklama (${day})`);
      if (l.queued) { onDone("Internet yo'q — yuklama navbatga qo'yildi, internet chiqqanda o'zi yuboriladi (⏳). Chop etishni keyin qiling."); return; }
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
        {sh.waiting > 0 && (
          <View style={[s.card, { gap: 8, backgroundColor: C.warnSoft, borderColor: C.warnSoft }]}>
            <Text style={[s.text, { fontWeight: '700' }]}>{sh.waiting} ta buyurtma tasdiqlanmagan — yuklamaga tushmaydi.</Text>
            {!!onConfirm && <Btn title="Tasdiqlashga o'tish" kind="ghost" onPress={onConfirm} />}
          </View>
        )}
        <View style={[s.card, { gap: 6 }]}>
          <Text style={s.muted}>Do'konlar ({sh.shops.length})</Text>
          {sh.shops.map((x) => (
            <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
              <View style={{ flex: 1 }}>
                <Text style={[s.text, { fontWeight: '700' }]}>{x.shop}{x.status === 'new' && !x.confirmed ? <Text style={{ color: C.warn }}>  tasdiqlanmagan</Text> : null}</Text>
                <Text style={s.muted}>{x.lines.map((l) => `${l.product} ${fmtQty(l.qty)}`).join(', ')}</Text>
                <Text style={s.muted}>Summa {fmtMoney(x.total_sum)} · qarzi {fmtMoney(x.debt)}</Text>
              </View>
              <Btn title="🖨" kind="ghost" onPress={() => printLoading({ day, agentId, what: 'shop', orderId: x.id })} />
            </View>
          ))}
        </View>
        {api.can('sales.load') && <View style={[s.card, { gap: 4 }]}>
          {sh.totals.map((t) => (
            <View key={t.product_id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
              <View style={{ flex: 1 }}>
                <Text style={s.text}>{t.product}</Text>
                <Text style={s.muted}>Buyurtma {fmtQty(t.order_qty)}{t.loaded ? ` · yuklangan ${fmtQty(t.loaded)}` : ''} · omborda {t.stock == null ? '—' : fmtQty(t.stock)}{t.free == null ? '' : ` · bo'sh ${fmtQty(t.free)}`}</Text>
              </View>
              <Text style={[s.text, { width: 84, textAlign: 'right', fontSize: 18, fontWeight: '700' }]}>{fmtQty(t.left)}</Text>
              <Num value={val(t.product_id, 'r')} onChange={(v) => set(t.product_id, 'r', v)} />
            </View>
          ))}
          {extra.map((x) => (
            <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
              <View style={{ flex: 1 }}>
                <Text style={s.text}>{x.name}</Text>
                <Text style={s.muted}>Buyurtmada yo'q · faqat zaxira</Text>
              </View>
              <Pressable onPress={() => setExtra((xs) => xs.filter((y) => y.id !== x.id))}><Text style={{ color: C.err, fontSize: 18, paddingHorizontal: 8 }}>✕</Text></Pressable>
              <Num value={val(x.id, 'r')} onChange={(v) => set(x.id, 'r', v)} />
            </View>
          ))}
          <TextInput style={[s.input, { paddingVertical: 8, marginTop: 6 }]} value={search} onChangeText={setSearch} placeholder="+ Boshqa mahsulot (zaxira) qidirish" placeholderTextColor={C.placeholder} />
          {found.length > 0 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {found.map((p) => <Chip key={p.id} label={p.name} on={false} onPress={() => { setExtra((xs) => [...xs, { id: p.id, name: p.name, unit: p.unit }]); setSearch(''); }} />)}
          </View>}
          <Text style={[s.muted, { textAlign: 'right' }]}>chap: tasdiqlangan buyurtmalar · o'ng: zaxira (faqat bo'sh moldan)</Text>
          {Platform.OS === 'web' && (
            <Pressable onPress={() => setAutoPrint(!autoPrint)} style={{ flexDirection: 'row', gap: 8, alignItems: 'center', paddingVertical: 6 }}>
              <Text style={{ fontSize: 20 }}>{autoPrint ? '☑' : '☐'}</Text><Text style={s.text}>Yuborgach cheklarni chop etish</Text>
            </Pressable>
          )}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }}>
            <View style={{ flex: 1 }}>
              <Text style={[s.text, { fontWeight: '700' }]}>Nechta savat yuborildi?</Text>
              <Text style={s.muted}>Savat bo'lmasa 0 yozing. Narxsiz.</Text>
            </View>
            <Num value={crates} onChange={setCrates} placeholder="" />
          </View>
          <Btn title={busy ? 'Yuborilmoqda…' : 'Agentga yuborish'} onPress={send} disabled={busy || !lines.length || !sh.vehicle} />
        </View>}
        {!!sh.loads.length && (
          <View style={[s.card, { gap: 6 }]}>
            <Text style={s.muted}>Yuklamalar</Text>
            {sh.loads.map((l) => (
              <View key={l.id} style={{ gap: 2, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={[s.text, { flex: 1, fontWeight: '700' }]}>Y-{l.number} · {fmtQty(l.total)} · savat {l.crates ?? 0}</Text>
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
        <Evening agentId={agentId} onDone={onDone} />
      </ScrollView>
    </View>
  );
}

// The evening on the monoblock: the agent's return to the warehouse (storekeeper)
// and cash hand-overs (cashier) — accept or reject, nothing is counted by hand.
const EV = { sent: ['Qabul kutilmoqda', C.warn], accepted: ['Qabul qilindi', C.ok], rejected: ['Rad etildi', C.err] };
function Evening({ agentId, onDone }) {
  const { data: e, load } = useLoad(() => api.erp('GET', `/sales/evening/${agentId}`), [agentId]);
  const [busy, setBusy] = useState(false);
  if (!e) return null;
  const decide = async (path, msg, reject) => {
    setBusy(true);
    try { await api.erp('POST', path, reject ? { reason: reject } : {}); onDone(msg); } catch (er) { notify('Xatolik', er.message); load(); } finally { setBusy(false); }
  };
  return (
    <>
      <View style={[s.card, { gap: 6 }]}>
        <Text style={s.h2}>Kechki qaytarish</Text>
        {[...e.clean, ...e.expired].map((r) => (
          <Text key={`${r.status}${r.product_id}`} style={[s.text, r.status === 'expired' && { color: C.warn }]}>• {r.product}: {fmtQty(r.qty)} {r.unit} — {r.status === 'expired' ? "Muddati o'tgan" : 'Yangi'}{r.band > 0 ? ` (shundan band ${fmtQty(r.band)})` : ''} → {r.to ?? ''}</Text>
        ))}
        {e.open_visits?.length > 0 && <Text style={{ color: C.warn, fontWeight: '700' }}>Yakunlanmagan tashriflar: {e.open_visits.map((o) => o.shop).join(', ')}. Ular yopilmaguncha qaytarib bo'lmaydi.</Text>}
        {!e.clean.length && !e.expired.length && <Text style={s.muted}>Mashina bo'sh.</Text>}
        <Text style={s.text}>Savat agentda: <Text style={{ fontWeight: '700' }}>{e.crates ?? 0} ta</Text></Text>
        {e.returns.map((r) => (
          <View key={r.id} style={{ gap: 6, paddingTop: 6, borderTopWidth: 1, borderColor: C.line }}>
            <Text style={{ fontWeight: '700', color: EV[r.status]?.[1] ?? C.muted }}>Qaytarish №{r.number}: {EV[r.status]?.[0] ?? r.status}{r.reject_reason ? ` — ${r.reject_reason}` : ''}</Text>
            {r.lines.map((l) => <Text key={`${l.kind}${l.product_id}`} style={s.text}>• {l.product}: {fmtQty(l.qty)} {l.unit}{l.kind === 'expired' ? " — Muddati o'tgan" : ''}</Text>)}
            <Text style={s.text}>• Savat: <Text style={{ fontWeight: '700' }}>{r.crates ?? 0} ta</Text></Text>
            {r.status === 'sent' && api.can('sales.load') && (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Btn title="Rad etish" kind="ghost" style={{ flex: 1 }} disabled={busy} onPress={() => decide(`/sales/returns/${r.id}/reject`, 'Rad etildi — mahsulot va savat agentda qoldi', 'Omborchi rad etdi')} />
                <Btn title="Qabul qilish" style={{ flex: 2 }} disabled={busy} onPress={() => decide(`/sales/returns/${r.id}/accept`, 'Qabul qilindi — mahsulot va savat omborga qaytdi')} />
              </View>
            )}
          </View>
        ))}
        {!e.returns.some((r) => r.status === 'sent') && (e.clean.length + e.expired.length > 0) && <Text style={s.muted}>Agent hali qaytarishni yubormagan.</Text>}
      </View>
      <View style={[s.card, { gap: 6 }]}>
        <Text style={s.h2}>Kassa topshirish</Text>
        <Text style={s.text}>Agent kassasida: <Text style={{ fontWeight: '700' }}>{fmtMoney(e.cash)}</Text> (bugun do'konlardan naqd {fmtMoney(e.day_figures.cash)})</Text>
        {e.handovers.map((h) => (
          <View key={h.id} style={{ gap: 6, paddingTop: 6, borderTopWidth: 1, borderColor: C.line }}>
            <Text style={{ fontWeight: '700', color: EV[h.status]?.[1] ?? C.muted }}>{fmtMoney(h.amount)} so'm: {EV[h.status]?.[0] ?? h.status}{h.reject_reason ? ` — ${h.reject_reason}` : ''}</Text>
            {!!h.note && <Text style={s.muted}>Izoh: {h.note}</Text>}
            {h.status === 'sent' && api.can('sales.cash') && (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Btn title="Rad etish" kind="ghost" style={{ flex: 1 }} disabled={busy} onPress={() => decide(`/sales/handovers/${h.id}/reject`, 'Rad etildi — pul agent kassasida qoldi', 'Kassir rad etdi')} />
                <Btn title="Qabul qilish" style={{ flex: 2 }} disabled={busy} onPress={() => decide(`/sales/handovers/${h.id}/accept`, 'Naqd qabul qilindi')} />
              </View>
            )}
          </View>
        ))}
        {!e.handovers.length && <Text style={s.muted}>Agent hali naqd topshirmagan.</Text>}
      </View>
    </>
  );
}
