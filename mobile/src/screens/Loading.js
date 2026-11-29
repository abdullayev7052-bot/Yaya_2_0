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
        {api.can('sales.load') && <View style={[s.card, { gap: 4 }]}>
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
        </View>}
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
        <Evening agentId={agentId} onDone={onDone} />
      </ScrollView>
    </View>
  );
}

// The evening: count what came back (clean → its warehouse, expired → Vozvrat),
// shortages to the agent or the company; then take the agent's cash.
function Evening({ agentId, onDone }) {
  const { data: e, load } = useLoad(() => api.erp('GET', `/sales/evening/${agentId}`), [agentId]);
  const [cnt, setCnt] = useState({});
  const [chg, setChg] = useState({});
  const [amount, setAmount] = useState(null);
  const [shortage, setShortage] = useState('');
  const [busy, setBusy] = useState(false);
  if (!e) return null;
  const rows = [...e.clean.map((r) => ({ ...r, kind: 'clean' })), ...e.expired.map((r) => ({ ...r, kind: 'expired' }))];
  const key = (r) => `${r.kind}:${r.product_id}`;
  const counted = (r) => toNumber(cnt[key(r)] ?? String(r.qty));
  const short = rows.reduce((a, r) => a + Math.max(0, r.qty - counted(r)), 0);
  const over = rows.find((r) => counted(r) > r.qty + 0.0005);
  const close = async () => {
    setBusy(true);
    try {
      const body = { uuid: randomUUID(), agentId, clean: [], expired: [] };
      for (const r of rows) body[r.kind].push({ productId: r.product_id, qty: counted(r), charge: chg[key(r)] ?? 'agent' });
      await api.erp('POST', '/sales/evening/close', body);
      onDone('Kechki qabul saqlandi — mahsulot omborga qaytdi');
    } catch (er) { notify('Xatolik', er.message); } finally { setBusy(false); }
  };
  const take = async () => {
    setBusy(true);
    try {
      await api.erp('POST', '/sales/evening/handover', { uuid: randomUUID(), agentId, amount: toNumber(amount ?? String(e.cash)), shortage: toNumber(shortage || 0) });
      onDone('Naqd qabul qilindi');
    } catch (er) { notify('Xatolik', er.message); load(); } finally { setBusy(false); }
  };
  return (
    <>
      {api.can('sales.load') && (
        <View style={[s.card, { gap: 4 }]}>
          <Text style={s.h2}>Kechki qabul</Text>
          {!rows.length ? <Text style={s.muted}>Mashina bo'sh.</Text> : <Text style={s.muted}>Kutilgan miqdor tizimdan. Sanab, qaytganini yozing; kam bo'lsa — kim hisobiga.</Text>}
          {rows.map((r) => {
            const k = key(r);
            const lack = r.qty - counted(r) > 0.0005;
            return (
              <View key={k} style={{ gap: 4, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.text}>{r.product}{r.kind === 'expired' ? " (muddati o'tgan)" : ''}</Text>
                    <Text style={s.muted}>Kutilgan {fmtQty(r.qty)} → {r.kind === 'expired' ? (e.returns_to ?? 'Vozvrat') : (r.warehouse ?? 'ombor')}</Text>
                  </View>
                  <Num value={cnt[k] ?? String(r.qty)} onChange={(v) => setCnt({ ...cnt, [k]: v })} />
                </View>
                {lack && (
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    {[['agent', 'Agent hisobiga'], ['company', 'Kompaniya hisobiga']].map(([c, t]) => (
                      <Pressable key={c} onPress={() => setChg({ ...chg, [k]: c })} style={[s.btnGhost, { flex: 1, paddingVertical: 8 }, (chg[k] ?? 'agent') === c && { backgroundColor: C.accent }]}>
                        <Text style={[s.btnGhostText, (chg[k] ?? 'agent') === c && { color: C.accentText }]}>{t}</Text>
                      </Pressable>
                    ))}
                  </View>
                )}
              </View>
            );
          })}
          {!!over && <Text style={s.err}>{over.product}: kutilganidan ko'p</Text>}
          {!!rows.length && <Btn title={busy ? '…' : short > 0 ? `Qabul qilish (kamomad ${fmtQty(short)})` : 'Omborga qabul qilish'} onPress={close} disabled={busy || !!over} />}
        </View>
      )}
      {api.can('sales.cash') && (
        <View style={[s.card, { gap: 6 }]}>
          <Text style={s.h2}>Kassa topshirish</Text>
          <Text style={s.text}>Agent kassasida: <Text style={{ fontWeight: '700' }}>{fmtMoney(e.cash)}</Text> (bugun do'konlardan {fmtMoney(e.cash_today)})</Text>
          <Text style={s.muted}>Agent balansi: {fmtMoney(e.balance)}</Text>
          {e.cash > 0 && (
            <>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Text style={[s.text, { flex: 1 }]}>Qabul qilindi</Text>
                <TextInput style={[s.input, { width: 140, textAlign: 'right' }]} keyboardType="decimal-pad" value={amount ?? String(e.cash)} {...kioskField(amount ?? String(e.cash), setAmount)} /></View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Text style={[s.text, { flex: 1 }]}>Kamomad (agent hisobiga)</Text>
                <TextInput style={[s.input, { width: 140, textAlign: 'right' }]} keyboardType="decimal-pad" value={shortage} {...kioskField(shortage, setShortage)} placeholder="0" placeholderTextColor={C.placeholder} /></View>
              <Btn title={busy ? '…' : 'Naqdni qabul qilish'} onPress={take} disabled={busy} />
            </>
          )}
        </View>
      )}
    </>
  );
}
