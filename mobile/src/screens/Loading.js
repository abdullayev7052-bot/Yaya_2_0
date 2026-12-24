import { useEffect, useState } from 'react';
import { Platform, Pressable, RefreshControl, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as api from '../api';
import { notify } from '../dialog';
import { Btn, Err, FORM, Header, Pill, READABLE, fmtDT, fmtDay, kioskField, todayLocal, toNumber, useLoad } from '../components';
import { Decide, ReturnGoods, WorkDetail, workState } from './AgentWork';
import { ReservePicker } from './Reserve';
import { C, fmtQty, s } from '../ui';

// The storekeeper's morning loading (stage 11.3), on the monoblock: today's agents,
// each agent's shops and orders, quantities to load (orders + reserve), sending the
// load to the agent's vehicle and printing the receipts (80 mm printer; switched off in the
// panel: Savdo sozlamalari). "Qaytarish" is the way back: goods and crates
// (the agents' cash and expenses: AgentWork.js).

export const canLoad = () => api.can('sales.load');
export const canReturns = () => api.canAny('sales.load', 'sales.manage');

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
          sub={`${a.vehicle ?? 'Panel → Agent → Mashinalar'} · ${a.shops} do'kon · ${fmtQty(a.qty)} ta mahsulot${a.unconfirmed ? ` · ${a.unconfirmed} ta buyurtma tasdiqlanmagan` : ''}${canLoad() && readDraft(draftKey(day, a.id)) ? ' · qoralama bor' : ''}`} />;
      })}
    </ScrollView>
  );
}

// "Qaytarish": who sent goods and crates back and waits; below, who still has goods.
export function ReturnsDay({ tick, onAgent }) {
  const day = todayLocal();
  const { data, err, busy, load } = useLoad(() => api.cachedGet(`/api/erp/sales/evening?day=${day}`), [tick]);
  const agents = data?.agents ?? [];
  const waits = (a) => a.return_waiting?.length > 0;
  const card = (a) => {
    const w = a.return_waiting ?? [];
    const left = (a.left_clean ?? 0) + (a.left_expired ?? 0);
    const sub = [a.vehicle ?? "mashina yo'q",
      w.length ? `qaytardi: ${fmtQty(w.reduce((n, x) => n + x.qty, 0))} ta mahsulot, ${w.reduce((n, x) => n + x.crates, 0)} ta savat` : `mashinada ${fmtQty(left)} ta mahsulot, ${a.crates ?? 0} ta savat`,
      a.open_visits ? `${a.open_visits} ta tashrif yakunlanmagan` : null].filter(Boolean).join(' · ');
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

const utc = (x) => (x && !/[TZ]/.test(x) ? `${x.replace(' ', 'T')}Z` : x); // SQLite's UTC time
function Num({ value, onChange, placeholder = '0', width = 84 }) {
  return <TextInput style={[s.input, { width, paddingVertical: 8, fontSize: 18, textAlign: 'right' }]} keyboardType="decimal-pad"
    value={value} {...kioskField(value, onChange)} placeholder={placeholder} placeholderTextColor={C.placeholder} />;
}

// What is typed for an agent's load stays while the storekeeper looks elsewhere (Tasdiqlash and
// back) or closes the app: kept on this device. It is of one person and one day, and goes when the
// load is sent.
const readDraft = (dk) => api.getLocal('loadDrafts', {})?.[dk];
const draftKey = (day, agentId) => `${api.me()?.id}:${day}:${agentId}`;
function writeDraft(dk, d) {
  const today = `:${todayLocal()}:`;
  const all = Object.fromEntries(Object.entries(api.getLocal('loadDrafts', {}) ?? {}).filter(([k]) => k !== dk && k.includes(today)));
  const any = d && (d.crates || Object.values(d.vals).some((v) => String(v).trim()));
  api.setLocal('loadDrafts', any ? { ...all, [dk]: d } : all);
}

// One agent's load: the goods on the left, what is sent (crates and the button) on the right.
export function LoadingSheet({ agentId, onBack, onDone, onConfirm }) {
  const wide = useWindowDimensions().width >= 1000;
  const day = todayLocal();
  const { data: sh, err, load } = useLoad(() => api.erp('GET', `/sales/loading/${agentId}?day=${day}`), [agentId]);
  const { data: goods, err: goodsErr, load: loadGoods } = useLoad(() => (canLoad() ? api.erp('GET', `/sales/loading/${agentId}/goods`) : Promise.resolve([])), [agentId]);
  const dk = draftKey(day, agentId);
  const [vals, setVals] = useState(() => readDraft(dk)?.vals ?? {});
  const [crates, setCrates] = useState(() => readDraft(dk)?.crates ?? ''); // required with every load, 0 allowed
  useEffect(() => { writeDraft(dk, { vals, crates }); }, [dk, vals, crates]);
  const [busy, setBusy] = useState(false);
  const [autoPrint, setAutoPrint] = useState(() => api.getLocal('loadPrint', true)); // kept on this computer
  const [shopsOpen, setShopsOpen] = useState(false);
  const [picking, setPicking] = useState(false); // the "Zaxira qo'shish" window
  const [saved, setSaved] = useState('');
  const [open, setOpen] = useState(null); // a sent load in full
  if (!sh) return <View style={{ flex: 1 }}><Header title="Yuklama" onBack={onBack} /><Err err={err} /></View>;
  const G = Object.fromEntries((goods ?? []).map((g) => [g.id, g]));
  const print = Platform.OS === 'web' && sh.receipts !== false; // switched off in the panel: no receipts at all
  const val = (pid) => vals[pid] ?? '';
  const set = (pid, v) => setVals((x) => ({ ...x, [pid]: v }));
  // the order part is exactly the confirmed orders; only the reserve is typed. Products that are
  // in no order (picked in the reserve window) are rows of their own.
  const extra = Object.keys(vals).map(Number).filter((id) => !sh.totals.some((t) => t.product_id === id))
    .map((id) => ({ product_id: id, product: G[id]?.name ?? `#${id}`, unit: G[id]?.unit ?? '', left: 0, loaded: 0, free: G[id]?.free ?? null, extra: true })).sort((a, b) => a.product.localeCompare(b.product));
  const totals = [...sh.totals, ...extra].map((t) => ({ ...t, reserve: toNumber(val(t.product_id) || 0) || 0 }));
  const lines = totals.map((t) => ({ productId: t.product_id, orderQty: t.left, reserveQty: t.reserve })).filter((l) => l.orderQty + l.reserveQty > 0);
  const over = totals.find((t) => t.free != null && t.reserve > t.free + 0.0005);
  const orderSum = lines.reduce((a, l) => a + l.orderQty, 0); const reserveSum = lines.reduce((a, l) => a + l.reserveQty, 0);
  const crateOk = /^\d+$/.test(crates.trim());
  const send = async () => {
    setBusy(true);
    try {
      const l = await api.send('POST', '/api/erp/sales/loads', { uuid: randomUUID(), agentId, day, lines, crates: Number(crates) }, `Agentga yuklama (${day})`);
      setVals({}); setCrates(''); // the draft is empty again
      writeDraft(dk, null);
      if (l.queued) { onDone("Internet yo'q — yuklama navbatga qo'yildi, internet chiqqanda o'zi yuboriladi (⏳)."); return; }
      if (print && autoPrint) await printLoading({ day, agentId, loadId: l.id, what: 'all' });
      onDone(`Yuklama Y-${l.number} yuborildi. Endi agent telefonida qabul qiladi`);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  const loader = api.can('sales.load');
  const why = !sh.vehicle ? 'Agentga mashina biriktirilmagan (Panel → Agent → Mashinalar)' : !lines.length ? "Yuklanadigan mahsulot yo'q" : over ? `${over.product}: zaxiraga ko'pi bilan ${fmtQty(over.free)} ta olish mumkin`
    : !crateOk ? "Savat sonini yozing (savat bo'lmasa 0)" : null;
  const cw = wide ? 92 : 66; // three numbers must fit a phone too
  const num = { width: cw, textAlign: 'right' };
  const row = { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: 1, borderColor: C.line };
  if (picking) return (
    <ReservePicker title={`${sh.agent.name}: zaxira qo'shish`} goods={goods} err={goodsErr} onBack={() => setPicking(false)}
      start={totals.filter((t) => t.reserve > 0).map((t) => ({ id: t.product_id, qty: String(val(t.product_id)) }))}
      onChange={(list) => setVals(Object.fromEntries(list.map((x) => [x.id, x.qty])))}
      onSave={(list) => {
        setVals(Object.fromEntries(list.map((x) => [x.id, x.qty]))); setPicking(false);
        setSaved(`Zaxira saqlandi: ${fmtQty(list.reduce((a, x) => a + (toNumber(x.qty) || 0), 0))} ta`); setTimeout(() => setSaved(''), 4000);
      }} />
  );
  return (
    <View style={{ flex: 1 }}>
      <Header title={`${sh.agent.name}: yuklama`} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...READABLE }} keyboardShouldPersistTaps="handled">
        {sh.waiting > 0 && (
          <View style={[s.card, { gap: 8, backgroundColor: C.warnSoft, borderColor: C.warnSoft }]}>
            <Text style={[s.text, { fontWeight: '700' }]}>{sh.agent.name}: {sh.waiting} ta buyurtma tasdiqlanmagan, yuklamaga tushmaydi.</Text>
            {!!onConfirm && <Btn title="Tasdiqlashga o'tish" kind="ghost" onPress={() => onConfirm(sh.agent)} />}
          </View>
        )}
        <View style={{ flexDirection: wide ? 'row' : 'column', gap: 12, alignItems: wide ? 'flex-start' : 'stretch' }}>
          <View style={{ flex: wide ? 3 : undefined, gap: 12 }}>
            <View style={s.card}>
              <View style={{ flexDirection: 'row', gap: 8, paddingBottom: 6 }}>
                <Text style={[s.muted, { flex: 1 }]}>Mahsulot</Text><Text style={[s.muted, num]}>Buyurtma</Text>{loader && <Text style={[s.muted, num]}>Zaxira</Text>}<Text style={[s.muted, num]}>Jami</Text>
              </View>
              {totals.map((t) => (
                <View key={t.product_id} style={row}>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.text, { fontWeight: '600' }]}>{t.product}</Text>
                    <Text style={[s.muted, over === t && { color: C.err, fontWeight: '700' }]}>{t.extra ? "buyurtmada yo'q, faqat zaxira · " : ''}{t.loaded ? `yuklangan ${fmtQty(t.loaded)} · ` : ''}omborda bo'sh {t.free == null ? '—' : fmtQty(t.free)} {t.unit}</Text>
                  </View>
                  <Text style={[s.text, num, { fontSize: 20, fontWeight: '800' }, !t.left && { color: C.muted }]}>{t.left ? fmtQty(t.left) : '—'}</Text>
                  {loader && <Num width={cw} value={val(t.product_id)} onChange={(v) => set(t.product_id, v)} />}
                  <Text style={[s.text, num, { fontSize: 20, fontWeight: '800', color: C.accent }, !(t.left + t.reserve) && { color: C.muted }]}>{t.left + t.reserve ? fmtQty(t.left + t.reserve) : '—'}</Text>
                </View>
              ))}
              {!totals.length && <Text style={[s.muted, { paddingVertical: 8 }]}>Bugunga tasdiqlangan buyurtma yo'q.</Text>}
              {loader && (
                <Pressable onPress={() => { loadGoods(); setPicking(true); }} style={({ pressed }) => [{ marginTop: 10, borderWidth: 2, borderStyle: 'dashed', borderColor: C.accent, borderRadius: 14, paddingVertical: 16, alignItems: 'center', backgroundColor: C.accentSoft }, pressed && { opacity: 0.6 }]}>
                  <Text style={{ color: C.accent, fontSize: 17, fontWeight: '700' }}>+ Zaxiraga mahsulot qo'shish</Text>
                </Pressable>
              )}
              {!!saved && <Text style={{ color: C.ok, fontWeight: '700', marginTop: 8 }}>{saved}</Text>}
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
                {sh.loads.map((l) => {
                  const [st, tone] = workState({ kind: 'load', status: l.status });
                  return (
                    <Pressable key={l.id} onPress={() => setOpen(l)} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 11, borderTopWidth: 1, borderColor: C.line }, pressed && { opacity: 0.6 }]}>
                      <View style={{ flex: 1, gap: 4, alignItems: 'flex-start' }}>
                        <Text style={[s.text, { fontWeight: '700' }]}>Y-{l.number} <Text style={s.muted}>{fmtDT(utc(l.created_at))}</Text></Text>
                        <Text style={s.muted}>{fmtQty(l.lines.reduce((a, x) => a + x.qty, 0))} ta mahsulot · {l.crates ?? 0} ta savat</Text>
                        <Pill text={st} tone={tone} />
                      </View>
                      <Text style={{ fontSize: 20, color: C.muted }}>›</Text>
                    </Pressable>
                  );
                })}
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
        {!!open && <WorkDetail row={{ ...open, kind: 'load', agent: sh.agent.name, created_at: utc(open.created_at), reason: open.reject_reason, can_cancel: open.status === 'sent' && loader }} onClose={() => setOpen(null)}
          onDone={() => { setOpen(null); load(); loadGoods(); }} extra={print ? <Btn title="🖨 Chek" kind="ghost" onPress={() => printLoading({ day, agentId, loadId: open.id, what: 'all' })} /> : null} />}
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------- what comes back
const EV = { sent: ['Qabul kutilmoqda', 'warn'], accepted: ['Qabul qilindi', 'ok'], rejected: ['Rad etildi', 'err'], cancelled: ['Bekor qilingan', 'err'] };

export function ReturnSheet({ agentId, onBack, onDone }) {
  const day = todayLocal();
  const { data: e, err, load } = useLoad(() => api.erp('GET', `/sales/evening/${agentId}?day=${day}`), [agentId]);
  const [busy, setBusy] = useState(false);
  if (!e) return <View style={{ flex: 1 }}><Header title="Qaytarish" onBack={onBack} /><Err err={err} /></View>;
  const decide = async (path, msg, reason) => {
    setBusy(true);
    try { await api.erp('POST', path, reason ? { reason } : {}); onDone(`${e.agent.name}: ${msg}`); } catch (er) { notify('Xatolik', er.message); load(); } finally { setBusy(false); }
  };
  const waiting = e.returns.filter((r) => r.status === 'sent'); const old = e.returns.filter((r) => r.status !== 'sent');
  return (
    <View style={{ flex: 1 }}>
      <Header title={`${e.agent.name}: qaytarish`} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...FORM }} keyboardShouldPersistTaps="handled">
        {waiting.map((r) => (
          <View key={r.id} style={[s.card, { gap: 10, borderColor: C.warn, borderWidth: 2 }]}>
            <Text style={s.h2}>Qaytarish №{r.number}{r.day !== day ? `, ${fmtDay(r.day)}` : ''}</Text>
            <Text style={s.muted}>Mahsulot va savatni sanang. Hammasi to'g'ri bo'lsa, qabul qiling.</Text>
            <ReturnGoods lines={r.lines} crates={r.crates} />
            {api.can('sales.load') && <Decide accept="Hammasi to'g'ri, qabul qilish" busy={busy} reasons={["Mahsulot soni to'g'ri kelmadi", "Savat soni to'g'ri kelmadi", "Mahsulot holati boshqa"]}
              onAccept={() => decide(`/sales/returns/${r.id}/accept`, 'mahsulot va savat omborga qabul qilindi')} onReject={(x) => decide(`/sales/returns/${r.id}/reject`, "rad etildi, agent to'g'rilab qayta yuboradi", x)} />}
          </View>
        ))}
        {!waiting.length && (
          <View style={[s.card, { gap: 6 }]}>
            <Text style={s.h2}>Hozir mashinada</Text>
            {e.open_visits?.length > 0 && <Text style={{ color: C.warn, fontWeight: '600' }}>Yakunlanmagan tashriflar: {e.open_visits.map((o) => o.shop).join(', ')}. Agent ularni yopmaguncha yuk qaytara olmaydi.</Text>}
            <ReturnGoods lines={[...e.clean, ...e.expired]} crates={e.crates} />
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
      </ScrollView>
    </View>
  );
}
