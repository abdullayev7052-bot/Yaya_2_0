import { useState } from 'react';
import { Platform, Pressable, RefreshControl, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as api from '../api';
import { ask, notify } from '../dialog';
import { Btn, Chip, Err, FORM, Header, Pill, READABLE, fmtDay, fmtMoney, kioskField, textMatch, todayLocal, toNumber, useLoad } from '../components';
import { C, fmtQty, s } from '../ui';

// The storekeeper's morning loading (stage 11.3), on the monoblock: today's agents,
// each agent's shops and orders, quantities to load (orders + reserve), sending the
// load to the agent's vehicle and printing the receipts (80 mm printer; switched off in the
// panel: Savdo sozlamalari). "Qaytgan yuk" is the way back: goods, crates and cash.

export const canLoad = () => api.can('sales.load');
export const canReturns = () => api.canAny('sales.load', 'sales.cash');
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

// ---------------------------------------------------------------- lists of agents
function AgentCard({ name, sub, pill, tone, strong, onPress }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.card, { flexDirection: 'row', alignItems: 'center', gap: 10 }, strong && { borderColor: C.warn, borderWidth: 2 }, pressed && { opacity: 0.6 }]}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[s.text, { fontWeight: '700', fontSize: 18 }]}>{name}</Text>
        <Text style={s.muted}>{sub}</Text>
      </View>
      <Pill text={pill} tone={tone} />
    </Pressable>
  );
}
// goods still to load come first, even while an earlier load of the day waits for the agent
const loadState = (a) => (!a.vehicle && !a.waiting && !a.accepted ? ['Mashina biriktirilmagan', 'err'] : a.to_load ? (a.rejected && !a.waiting && !a.accepted ? ['Agent rad etdi, qayta yuklang', 'err'] : ['Yuklash kerak', 'accent']) : a.waiting ? ['Agent qabul qilishini kutmoqda', 'warn']
  : a.unconfirmed ? ['Buyurtma tasdiqlanmagan', 'warn'] : a.accepted ? ['Yuklandi', 'ok'] : a.rejected ? ['Agent rad etdi', 'err'] : ["Buyurtma yo'q", 'muted']);

// "Yuklama": today's agents and what each still needs.
export function LoadingDay({ tick, onAgent }) {
  const day = todayLocal();
  const { data, err, busy, load } = useLoad(async () => {
    // every agent is here: a load may be only a reserve
    const [m, e] = await Promise.all([api.cachedGet(`/api/erp/sales/loading?day=${day}`), api.cachedGet(`/api/erp/sales/evening?day=${day}`)]);
    const all = new Map(e.agents.map((a) => [a.id, { id: a.id, name: a.name, vehicle: a.vehicle, shops: 0, qty: 0 }]));
    for (const a of m.agents) all.set(a.id, a);
    return [...all.values()].sort((a, b) => (b.to_load ? 1 : 0) - (a.to_load ? 1 : 0) || (a.name ?? '').localeCompare(b.name ?? ''));
  }, [tick]);
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 10, ...READABLE }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      <Err err={err} />
      <Text style={s.h2}>Bugungi yuklama, {fmtDay(day)}</Text>
      {data && !data.length && <View style={s.card}><Text style={s.muted}>Hali agent qo'shilmagan. Panel → Agent → Agentlar bo'limida agent qo'shing.</Text></View>}
      {(data ?? []).map((a) => {
        const [pill, tone] = loadState(a);
        return <AgentCard key={a.id} name={a.name} onPress={() => onAgent(a.id)} pill={pill} tone={tone} strong={!!a.to_load}
          sub={`${a.vehicle ?? 'Panel → Agent → Mashinalar'} · ${a.shops} do'kon · ${fmtQty(a.qty)} ta mahsulot${a.unconfirmed ? ` · ${a.unconfirmed} ta buyurtma tasdiqlanmagan` : ''}`} />;
      })}
    </ScrollView>
  );
}

// "Qaytgan yuk": who sent goods, crates or cash back and waits; below, who still has goods.
export function ReturnsDay({ tick, onAgent }) {
  const day = todayLocal();
  const cashier = api.can('sales.cash');
  const { data, err, busy, load } = useLoad(() => api.cachedGet(`/api/erp/sales/evening?day=${day}`), [tick]);
  const agents = data?.agents ?? [];
  const waits = (a) => a.return_waiting?.length > 0 || (cashier && a.cash_pending > 0);
  const card = (a) => {
    const w = a.return_waiting ?? [];
    const left = (a.left_clean ?? 0) + (a.left_expired ?? 0);
    const sub = [a.vehicle ?? "mashina yo'q",
      w.length ? `qaytardi: ${fmtQty(w.reduce((n, x) => n + x.qty, 0))} ta mahsulot, ${w.reduce((n, x) => n + x.crates, 0)} ta savat` : `mashinada ${fmtQty(left)} ta mahsulot, ${a.crates ?? 0} ta savat`,
      cashier && a.cash_pending > 0 ? `pul topshirdi: ${fmtMoney(a.cash_pending)}` : null, a.open_visits ? `${a.open_visits} ta tashrif yakunlanmagan` : null].filter(Boolean).join(' · ');
    const [pill, tone] = waits(a) ? ['Qabul qilish kerak', 'warn'] : a.return_status === 'accepted' && !left ? ['Qabul qilingan', 'ok'] : left || a.crates ? ['Hali qaytarmagan', 'muted'] : !a.vehicle ? ['Mashina biriktirilmagan', 'err'] : ["Mashina bo'sh", 'muted'];
    return <AgentCard key={a.id} name={a.name} sub={sub} pill={pill} tone={tone} strong={waits(a)} onPress={() => onAgent(a.id)} />;
  };
  const now = agents.filter(waits); const rest = agents.filter((a) => !waits(a));
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 10, ...READABLE }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      <Err err={err} />
      <Text style={s.h2}>Qabul qilish kerak{now.length ? ` (${now.length})` : ''}</Text>
      {data && !now.length && <View style={s.card}><Text style={s.muted}>Hozircha hech kim yuk qaytarmagan. Agent telefonida "Omborga qaytarish"ni yuborsa, shu yerda chiqadi.</Text></View>}
      {now.map(card)}
      {rest.length > 0 && <Text style={[s.h2, { marginTop: 8 }]}>Boshqa agentlar</Text>}
      {rest.map(card)}
      {data && !agents.length && <View style={s.card}><Text style={s.muted}>Hali agent qo'shilmagan. Panel → Agent → Agentlar bo'limida agent qo'shing.</Text></View>}
    </ScrollView>
  );
}

function Num({ value, onChange, placeholder = '0' }) {
  return <TextInput style={[s.input, { width: 84, paddingVertical: 8, fontSize: 18, textAlign: 'right' }]} keyboardType="decimal-pad"
    value={value} {...kioskField(value, onChange)} placeholder={placeholder} placeholderTextColor={C.placeholder} />;
}

// One agent's load: the goods on the left, what is sent (crates and the button) on the right.
export function LoadingSheet({ agentId, onBack, onDone, onConfirm }) {
  const wide = useWindowDimensions().width >= 1000;
  const day = todayLocal();
  const { data: sh, err, load } = useLoad(() => api.erp('GET', `/sales/loading/${agentId}?day=${day}`), [agentId]);
  const [vals, setVals] = useState({});
  const [crates, setCrates] = useState(''); // required with every load, 0 allowed
  const [busy, setBusy] = useState(false);
  const [autoPrint, setAutoPrint] = useState(() => api.getLocal('loadPrint', true)); // kept on this computer
  const [shopsOpen, setShopsOpen] = useState(false);
  // products not in any order, added as reserve (found by name)
  const { data: all } = useLoad(() => api.erp('GET', '/products?stock=1'), []);
  const [extra, setExtra] = useState([]);
  const [search, setSearch] = useState('');
  if (!sh) return <View style={{ flex: 1 }}><Header title="Yuklama" onBack={onBack} /><Err err={err} /></View>;
  const print = Platform.OS === 'web' && sh.receipts !== false; // switched off in the panel: no receipts at all
  const val = (pid) => vals[pid] ?? '';
  const set = (pid, v) => setVals((x) => ({ ...x, [pid]: v }));
  // the order part is exactly the confirmed orders; only the reserve is typed
  const totals = sh.totals.map((t) => ({ ...t, reserve: toNumber(val(t.product_id) || 0) || 0 }));
  const lines = [...totals.map((t) => ({ productId: t.product_id, orderQty: t.left, reserveQty: t.reserve })),
    ...extra.map((x) => ({ productId: x.id, orderQty: 0, reserveQty: toNumber(val(x.id) || 0) || 0 }))].filter((l) => l.orderQty + l.reserveQty > 0);
  const over = totals.find((t) => t.free != null && t.reserve > t.free + 0.0005);
  const orderSum = lines.reduce((a, l) => a + l.orderQty, 0); const reserveSum = lines.reduce((a, l) => a + l.reserveQty, 0);
  const found = search.trim().length >= 2 ? (all ?? []).filter((p) => ['finished', 'semi'].includes(p.kind) && !p.has_variants && textMatch(p.name, search)
    && !sh.totals.some((t) => t.product_id === p.id) && !extra.some((x) => x.id === p.id)).slice(0, 8) : [];
  const crateOk = /^\d+$/.test(crates.trim());
  const send = async () => {
    setBusy(true);
    try {
      const l = await api.send('POST', '/api/erp/sales/loads', { uuid: randomUUID(), agentId, day, lines, crates: Number(crates) }, `Agentga yuklama (${day})`);
      if (l.queued) { onDone("Internet yo'q — yuklama navbatga qo'yildi, internet chiqqanda o'zi yuboriladi (⏳)."); return; }
      if (print && autoPrint) await printLoading({ day, agentId, loadId: l.id, what: 'all' });
      onDone(`Yuklama Y-${l.number} yuborildi. Endi agent telefonida qabul qiladi`);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  const cancel = (l) => ask('Yuklamani bekor qilish', `Y-${l.number} bekor qilinsinmi? Mahsulot va savat omborda qoladi.`, 'Ha, bekor qilish', async () => {
    try { await api.erp('POST', `/sales/loads/${l.id}/cancel`, { reason: 'Omborchi bekor qildi' }); load(); } catch (e) { notify('Xatolik', e.message); }
  });
  const loader = api.can('sales.load');
  const why = !sh.vehicle ? 'Agentga mashina biriktirilmagan (Panel → Agent → Mashinalar)' : !lines.length ? "Yuklanadigan mahsulot yo'q" : over ? `${over.product}: zaxiraga ko'pi bilan ${fmtQty(over.free)} ta olish mumkin`
    : !crateOk ? "Savat sonini yozing (savat bo'lmasa 0)" : null;
  const num = { width: 84, textAlign: 'right' };
  const row = { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: 1, borderColor: C.line };
  return (
    <View style={{ flex: 1 }}>
      <Header title={`${sh.agent.name}: yuklama`} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...READABLE }} keyboardShouldPersistTaps="handled">
        {sh.waiting > 0 && (
          <View style={[s.card, { gap: 8, backgroundColor: C.warnSoft, borderColor: C.warnSoft }]}>
            <Text style={[s.text, { fontWeight: '700' }]}>{sh.waiting} ta buyurtma tasdiqlanmagan, yuklamaga tushmaydi.</Text>
            {!!onConfirm && <Btn title="Tasdiqlashga o'tish" kind="ghost" onPress={onConfirm} />}
          </View>
        )}
        <View style={{ flexDirection: wide ? 'row' : 'column', gap: 12, alignItems: wide ? 'flex-start' : 'stretch' }}>
          <View style={{ flex: wide ? 3 : undefined, gap: 12 }}>
            <View style={s.card}>
              <View style={{ flexDirection: 'row', gap: 8, paddingBottom: 6 }}>
                <Text style={[s.muted, { flex: 1 }]}>Mahsulot</Text><Text style={[s.muted, num]}>Buyurtma</Text>{loader && <Text style={[s.muted, num]}>Zaxira</Text>}
              </View>
              {totals.map((t) => (
                <View key={t.product_id} style={row}>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.text, { fontWeight: '600' }]}>{t.product}</Text>
                    <Text style={[s.muted, over === t && { color: C.err, fontWeight: '700' }]}>{t.loaded ? `yuklangan ${fmtQty(t.loaded)} · ` : ''}omborda bo'sh {t.free == null ? '—' : fmtQty(t.free)} {t.unit}</Text>
                  </View>
                  <Text style={[s.text, num, { fontSize: 20, fontWeight: '800' }, !t.left && { color: C.muted }]}>{fmtQty(t.left)}</Text>
                  {loader && <Num value={val(t.product_id)} onChange={(v) => set(t.product_id, v)} />}
                </View>
              ))}
              {extra.map((x) => (
                <View key={x.id} style={row}>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.text, { fontWeight: '600' }]}>{x.name}</Text>
                    <Text style={s.muted}>buyurtmada yo'q, faqat zaxira</Text>
                  </View>
                  <Pressable onPress={() => setExtra((xs) => xs.filter((y) => y.id !== x.id))} accessibilityLabel={`${x.name}: olib tashlash`}><Text style={{ color: C.err, fontSize: 18, paddingHorizontal: 8 }}>✕</Text></Pressable>
                  <Num value={val(x.id)} onChange={(v) => set(x.id, v)} />
                </View>
              ))}
              {!totals.length && !extra.length && <Text style={[s.muted, { paddingVertical: 8 }]}>Bugunga tasdiqlangan buyurtma yo'q.</Text>}
              {loader && (
                <>
                  <TextInput style={[s.input, { paddingVertical: 8, marginTop: 6 }]} value={search} onChangeText={setSearch} placeholder="+ Zaxiraga boshqa mahsulot qo'shish" placeholderTextColor={C.placeholder} />
                  {found.length > 0 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                    {found.map((p) => <Chip key={p.id} label={p.name} on={false} onPress={() => { setExtra((xs) => [...xs, { id: p.id, name: p.name, unit: p.unit }]); setSearch(''); }} />)}
                  </View>}
                </>
              )}
            </View>
            {!!sh.shops.length && (
              <View style={[s.card, { gap: 6 }]}>
                <Pressable onPress={() => setShopsOpen(!shopsOpen)}><Text style={{ color: C.accent, fontWeight: '700', fontSize: 16 }}>{shopsOpen ? '−' : '+'} Do'konlar bo'yicha ({sh.shops.length})</Text></Pressable>
                {shopsOpen && sh.shops.map((x) => (
                  <View key={x.id} style={row}>
                    <View style={{ flex: 1 }}>
                      <Text style={[s.text, { fontWeight: '700' }]}>{x.shop}{x.status === 'new' && !x.confirmed ? <Text style={{ color: C.warn }}>  tasdiqlanmagan</Text> : null}</Text>
                      <Text style={s.muted}>{x.lines.map((l) => `${l.product} ${fmtQty(l.qty)}`).join(', ')}</Text>
                    </View>
                    {print && <Btn title="🖨" kind="ghost" onPress={() => printLoading({ day, agentId, what: 'shop', orderId: x.id })} />}
                  </View>
                ))}
              </View>
            )}
          </View>
          <View style={{ flex: wide ? 2 : undefined, gap: 12 }}>
            {loader && (
              <View style={[s.card, { gap: 10 }]}>
                <Text style={s.text}>Mashina: <Text style={{ fontWeight: '700' }}>{sh.vehicle ? `${sh.vehicle.name} ${sh.vehicle.plate ?? ''}` : 'biriktirilmagan'}</Text></Text>
                <Text style={s.text}>Yuklanadi: <Text style={{ fontWeight: '800' }}>{fmtQty(orderSum + reserveSum)} ta</Text>{reserveSum ? ` (buyurtma ${fmtQty(orderSum)}, zaxira ${fmtQty(reserveSum)})` : ''}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={[s.text, { flex: 1, fontWeight: '700' }]}>Nechta savat berildi?</Text>
                  <Num value={crates} onChange={setCrates} placeholder="" />
                </View>
                {print && (
                  <Pressable onPress={() => { api.setLocal('loadPrint', !autoPrint); setAutoPrint(!autoPrint); }} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                    <Text style={{ fontSize: 20, color: C.text }}>{autoPrint ? '☑' : '☐'}</Text><Text style={s.text}>Yuborgach chek chiqsin</Text>
                  </Pressable>
                )}
                {!!why && <Text style={{ color: over ? C.err : C.warn, fontWeight: '600' }}>{why}</Text>}
                <Btn title={busy ? 'Yuborilmoqda…' : 'Agentga yuborish'} onPress={send} disabled={busy || !!why} />
              </View>
            )}
            {!!sh.loads.length && (
              <View style={[s.card, { gap: 6 }]}>
                <Text style={s.h2}>Bugun yuborilgan</Text>
                {sh.loads.map((l) => (
                  <View key={l.id} style={{ gap: 4, paddingVertical: 6, borderTopWidth: 1, borderColor: C.line }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text style={[s.text, { flex: 1, fontWeight: '700' }]}>Y-{l.number}</Text>
                      <Text style={{ color: LOAD_ST[l.status]?.[1] ?? C.muted, fontWeight: '700' }}>{LOAD_ST[l.status]?.[0] ?? l.status}</Text>
                    </View>
                    <Text style={s.muted}>{l.lines.map((x) => `${x.product} ${fmtQty(x.qty)}`).join(', ')} · savat {l.crates ?? 0}</Text>
                    {!!l.reject_reason && <Text style={s.err}>Sababi: {l.reject_reason}</Text>}
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      {print && <Btn title="🖨 Chek" kind="ghost" onPress={() => printLoading({ day, agentId, loadId: l.id, what: 'all' })} />}
                      {l.status === 'sent' && loader && <Btn title="Bekor qilish" kind="ghost" onPress={() => cancel(l)} />}
                    </View>
                  </View>
                ))}
              </View>
            )}
            {print && !!sh.shops.length && (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Btn title="🖨 Hamma cheklar" kind="ghost" style={{ flex: 1 }} onPress={() => printLoading({ day, agentId, what: 'all' })} />
                <Btn title="🖨 Agentga jami" kind="ghost" style={{ flex: 1 }} onPress={() => printLoading({ day, agentId, what: 'summary' })} />
              </View>
            )}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------- what comes back
// Accept as it is, or reject with a reason the agent sees (then the agent sends it again).
const EV = { sent: ['Qabul kutilmoqda', 'warn'], accepted: ['Qabul qilindi', 'ok'], rejected: ['Rad etildi', 'err'] };
function Decide({ accept, reasons, busy, onAccept, onReject }) {
  const [reason, setReason] = useState(null);
  if (reason === null) return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <Btn title="Rad etish" kind="warn" style={{ flex: 1 }} disabled={busy} onPress={() => setReason('')} />
      <Btn title={accept} style={{ flex: 2 }} disabled={busy} onPress={onAccept} />
    </View>
  );
  return (
    <View style={{ gap: 8 }}>
      <Text style={[s.text, { fontWeight: '700' }]}>Nega rad etasiz? Agent shu sababni ko'radi.</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{reasons.map((r) => <Chip key={r} label={r} on={reason === r} onPress={() => setReason(r)} />)}</View>
      <TextInput style={s.input} value={reason} onChangeText={setReason} placeholder="Yoki o'zingiz yozing" placeholderTextColor={C.placeholder} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Btn title="Orqaga" kind="ghost" style={{ flex: 1 }} onPress={() => setReason(null)} />
        <Btn title="Rad etish" kind="danger" style={{ flex: 1 }} disabled={busy || !reason.trim()} onPress={() => onReject(reason.trim())} />
      </View>
    </View>
  );
}

export function ReturnSheet({ agentId, onBack, onDone }) {
  const day = todayLocal();
  const { data: e, err, load } = useLoad(() => api.erp('GET', `/sales/evening/${agentId}?day=${day}`), [agentId]);
  const [busy, setBusy] = useState(false);
  if (!e) return <View style={{ flex: 1 }}><Header title="Qaytgan yuk" onBack={onBack} /><Err err={err} /></View>;
  const decide = async (path, msg, reason) => {
    setBusy(true);
    try { await api.erp('POST', path, reason ? { reason } : {}); onDone(`${e.agent.name}: ${msg}`); } catch (er) { notify('Xatolik', er.message); load(); } finally { setBusy(false); }
  };
  const row = { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: 1, borderColor: C.line };
  const Goods = ({ list, crates }) => (
    <View>
      {list.map((l) => (
        <View key={`${l.kind ?? l.status}${l.product_id}`} style={row}>
          <Text style={[s.text, { flex: 1 }]}>{l.product}</Text>
          <Pill text={(l.kind ?? l.status) === 'expired' ? "Muddati o'tgan" : 'Yangi'} tone={(l.kind ?? l.status) === 'expired' ? 'err' : 'ok'} />
          <Text style={[s.text, { minWidth: 90, textAlign: 'right', fontSize: 20, fontWeight: '800' }]}>{fmtQty(l.qty)} {l.unit}</Text>
        </View>
      ))}
      <View style={row}>
        <Text style={[s.text, { flex: 1, fontWeight: '700' }]}>Savat</Text>
        <Text style={[s.text, { fontSize: 20, fontWeight: '800' }]}>{crates ?? 0} ta</Text>
      </View>
    </View>
  );
  const waiting = e.returns.filter((r) => r.status === 'sent'); const old = e.returns.filter((r) => r.status !== 'sent');
  const cashier = api.can('sales.cash');
  return (
    <View style={{ flex: 1 }}>
      <Header title={`${e.agent.name}: qaytgan yuk`} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...FORM }} keyboardShouldPersistTaps="handled">
        {waiting.map((r) => (
          <View key={r.id} style={[s.card, { gap: 10, borderColor: C.warn, borderWidth: 2 }]}>
            <Text style={s.h2}>Qaytarish №{r.number}{r.day !== day ? `, ${fmtDay(r.day)}` : ''}</Text>
            <Text style={s.muted}>Mahsulot va savatni sanang. Hammasi to'g'ri bo'lsa, qabul qiling.</Text>
            <Goods list={r.lines} crates={r.crates} />
            {api.can('sales.load') && <Decide accept="Hammasi to'g'ri, qabul qilish" busy={busy} reasons={["Mahsulot soni to'g'ri kelmadi", "Savat soni to'g'ri kelmadi", "Mahsulot holati boshqa"]}
              onAccept={() => decide(`/sales/returns/${r.id}/accept`, 'mahsulot va savat omborga qabul qilindi')} onReject={(x) => decide(`/sales/returns/${r.id}/reject`, "rad etildi, agent to'g'rilab qayta yuboradi", x)} />}
          </View>
        ))}
        {!waiting.length && (
          <View style={[s.card, { gap: 6 }]}>
            <Text style={s.h2}>Hozir mashinada</Text>
            {e.open_visits?.length > 0 && <Text style={{ color: C.warn, fontWeight: '600' }}>Yakunlanmagan tashriflar: {e.open_visits.map((o) => o.shop).join(', ')}. Agent ularni yopmaguncha yuk qaytara olmaydi.</Text>}
            <Goods list={[...e.clean, ...e.expired]} crates={e.crates} />
            <Text style={s.muted}>Agent telefonida "Omborga qaytarish"ni yuborgach, qabul qilish tugmasi shu yerda chiqadi.</Text>
          </View>
        )}
        {old.length > 0 && (
          <View style={[s.card, { gap: 4 }]}>
            <Text style={s.h2}>Bugungi qaytarishlar</Text>
            {old.map((r) => (
              <View key={r.id} style={{ gap: 2, paddingVertical: 6, borderTopWidth: 1, borderColor: C.line }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Text style={[s.text, { flex: 1, fontWeight: '700' }]}>№{r.number}</Text><Pill text={EV[r.status]?.[0] ?? r.status} tone={EV[r.status]?.[1]} /></View>
                <Text style={s.muted}>{[...r.lines.map((l) => `${l.product} ${fmtQty(l.qty)}`), `savat ${r.crates ?? 0}`].join(', ')}</Text>
                {!!r.reject_reason && <Text style={s.err}>Sababi: {r.reject_reason}</Text>}
              </View>
            ))}
          </View>
        )}
        {(cashier || e.handovers.length > 0) && (
          <View style={[s.card, { gap: 8 }]}>
            <Text style={s.h2}>Kassa topshirish</Text>
            <Text style={s.text}>Agent kassasida: <Text style={{ fontWeight: '700' }}>{fmtMoney(e.cash)}</Text></Text>
            {e.handovers.map((h) => (
              <View key={h.id} style={{ gap: 8, paddingTop: 8, borderTopWidth: 1, borderColor: C.line }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Text style={[s.text, { flex: 1, fontSize: 18, fontWeight: '800' }]}>{fmtMoney(h.amount)} so'm</Text><Pill text={EV[h.status]?.[0] ?? h.status} tone={EV[h.status]?.[1]} /></View>
                {!!h.note && <Text style={s.muted}>Izoh: {h.note}</Text>}
                {!!h.reject_reason && <Text style={s.err}>Sababi: {h.reject_reason}</Text>}
                {h.status === 'sent' && cashier && <Decide accept="Pulni qabul qilish" busy={busy} reasons={["Summa to'g'ri kelmadi"]}
                  onAccept={() => decide(`/sales/handovers/${h.id}/accept`, 'pul qabul qilindi')} onReject={(x) => decide(`/sales/handovers/${h.id}/reject`, 'rad etildi, pul agent kassasida qoldi', x)} />}
              </View>
            ))}
            {!e.handovers.length && <Text style={s.muted}>Agent hali pul topshirmagan.</Text>}
          </View>
        )}
      </ScrollView>
    </View>
  );
}
