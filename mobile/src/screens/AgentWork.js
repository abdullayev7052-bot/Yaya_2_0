import { useRef, useState } from 'react';
import { Modal, Pressable, RefreshControl, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import * as api from '../api';
import { notify } from '../dialog';
import { Btn, Chip, Err, Pill, READABLE, fmtDT, fmtMoney, useLoad } from '../components';
import { C, fmtQty, s } from '../ui';

// The storekeeper's desk for the agents (2026-12-19): "Kassa olish" (cash and expenses the
// agents sent, waiting for me, and what I have decided) and "Oxirgilar" (the last actions with
// their details). The agent's own cashbox, profit and debt are not here: that is 6.6.
// 6.3 alone opens the money (2026-12-24): 6.5 does not any more; the panel and the leader's bot do it too.
export const canAgentCash = () => api.can('sales.cash');
export const canAgentLog = () => api.canAny('sales.load', 'sales.cash', 'sales.manage');
const ST = {
  load: { sent: ['Agent qabul qilishini kutmoqda', 'warn'], accepted: ['Agent qabul qildi', 'ok'], rejected: ['Agent rad etdi', 'err'], cancelled: ['Bekor qilingan', 'err'] },
  other: { sent: ['Tasdiq kutmoqda', 'warn'], accepted: ['Qabul qilindi', 'ok'], rejected: ['Rad etildi', 'err'], cancelled: ['Bekor qilingan', 'err'] },
};
export const workState = (x) => (ST[x.kind] ?? ST.other)[x.status] ?? [x.status, 'muted'];
const TITLE = { load: (x) => `Yuklama Y-${x.number}`, return: (x) => `Qaytarish №${x.number}`, cash: () => 'Kassa topshirish', expense: () => 'Xarajat' };
const line = () => ({ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9, borderTopWidth: 1, borderColor: C.line });

// ---------------------------------------------------------------- shared pieces
// A window in the middle of the screen.
export function Sheet({ onClose, wide, children }) {
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <Pressable onPress={onClose} accessibilityLabel="Yopish" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.4)' }} />
        <View style={[s.card, { width: '100%', maxWidth: wide ? 640 : 480, maxHeight: '90%', padding: 0 }]}>
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ padding: 20, gap: 14 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
        </View>
      </View>
    </Modal>
  );
}

// One small button at the edge of a row: "Agent: Hammasi ▾" → the list. items: [[id, name, count]]
export function AgentPick({ value, items, total, onPick }) {
  const ref = useRef(null);
  const win = useWindowDimensions();
  const [at, setAt] = useState(null);
  const open = () => ref.current?.measureInWindow((x, y, w, h) => setAt({ top: y + h + 6, right: Math.max(8, win.width - x - w) }));
  const name = items.find((x) => x[0] === value)?.[1] ?? 'Hammasi';
  return (
    <>
      <View ref={ref} collapsable={false}>
        <Pressable onPress={open} accessibilityRole="button" style={({ pressed }) => [{ borderWidth: 1, borderColor: value ? C.accent : C.line, backgroundColor: value ? C.accentSoft : C.card, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 }, pressed && { opacity: 0.6 }]}>
          <Text style={{ fontSize: 15, color: C.muted }}>Agent: <Text style={{ fontWeight: '700', color: value ? C.accent : C.text }}>{name}</Text> ▾</Text>
        </Pressable>
      </View>
      {!!at && (
        <Modal visible transparent animationType="none" onRequestClose={() => setAt(null)}>
          <Pressable onPress={() => setAt(null)} accessibilityLabel="Yopish" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }} />
          <View style={{ position: 'absolute', top: at.top, right: at.right, minWidth: 220, maxHeight: Math.max(160, win.height - at.top - 16), backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.line, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 16, elevation: 8 }}>
            <ScrollView>
              {[[null, 'Hammasi', total], ...items].map(([id, n, c]) => (
                <Pressable key={id ?? 'all'} onPress={() => { setAt(null); onPick(id); }} style={({ pressed }) => [{ flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingVertical: 12 }, (value ?? null) === id && { backgroundColor: C.accentSoft }, pressed && { opacity: 0.6 }]}>
                  <Text style={[s.text, { flex: 1, fontSize: 16, fontWeight: (value ?? null) === id ? '700' : '500' }]}>{n}</Text>
                  {c != null && <Text style={[s.muted, { fontWeight: '700' }]}>{c}</Text>}
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </Modal>
      )}
    </>
  );
}
// the agents of a list with how many rows each has
const agentsOf = (rows) => {
  const m = new Map();
  for (const r of rows) { const a = m.get(r.agent_id) ?? [r.agent_id, r.agent, 0]; a[2] += 1; m.set(r.agent_id, a); }
  return [...m.values()].sort((a, b) => (a[1] ?? '').localeCompare(b[1] ?? ''));
};

// Accept as it is, or reject with a reason the agent sees (then the agent sends it again).
export function Decide({ accept, reasons, busy, onAccept, onReject }) {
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

// Goods given back: Yangi and Muddati o'tgan apart, each with its own total, then the crates.
export function ReturnGoods({ lines, crates }) {
  const isOld = (l) => (l.kind ?? l.status) === 'expired';
  const groups = [[lines.filter((l) => !isOld(l)), 'Yangi', 'ok'], [lines.filter(isOld), "Muddati o'tgan", 'err']].filter((g) => g[0].length);
  const cut = <View style={{ height: 3, borderRadius: 2, backgroundColor: C.text, opacity: 0.75, marginVertical: 12 }} />;
  const head = (tone) => ({ color: C[tone], fontSize: 17, fontWeight: '800' });
  return (
    <View>
      {groups.map(([list, title, tone]) => (
        <View key={title}>
          <View style={{ flexDirection: 'row', backgroundColor: C[`${tone}Soft`], borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 }}>
            <Text style={[head(tone), { flex: 1 }]}>{title}</Text>
            <Text style={head(tone)}>{fmtQty(list.reduce((a, l) => a + l.qty, 0))} ta</Text>
          </View>
          {list.map((l, i) => (
            <View key={l.product_id} style={[line(), { paddingHorizontal: 12 }, !i && { borderTopWidth: 0 }]}>
              <Text style={[s.text, { flex: 1 }]}>{l.product}</Text>
              <Text style={[s.text, { fontSize: 20, fontWeight: '800' }]}>{fmtQty(l.qty)} <Text style={s.muted}>{l.unit}</Text></Text>
            </View>
          ))}
          {cut}
        </View>
      ))}
      <View style={{ flexDirection: 'row', paddingHorizontal: 12, alignItems: 'center' }}>
        <Text style={[s.text, { flex: 1, fontWeight: '800' }]}>Savat</Text>
        <Text style={[s.text, { fontSize: 20, fontWeight: '800' }]}>{crates ?? 0} ta</Text>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- one action in full
// A load the agent has not accepted is taken back by the storekeeper; whatever was accepted —
// only by the leader, with a reason (the server says which: can_cancel).
export function WorkDetail({ row: x, onClose, onDone, extra }) {
  const [sure, setSure] = useState(false);
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [st, tone] = workState(x);
  const load = x.kind === 'load';
  const cancel = async () => {
    setBusy(true);
    const path = { load: 'loads', return: 'returns', cash: 'handovers', expense: 'expenses' }[x.kind];
    try {
      await api.erp('POST', `/sales/${path}/${x.id}/cancel`, { reason: load ? 'Omborchi bekor qildi' : why.trim() });
      onDone(`${TITLE[x.kind](x)} bekor qilindi`);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  if (sure) return (
    <Sheet onClose={onClose}>
      <Text style={s.h2}>{TITLE[x.kind](x)} bekor qilinsinmi?</Text>
      <Text style={s.muted}>{load ? `Mahsulot va savat omborda qoladi. ${x.agent}ning buyurtmalari tasdiqlanganicha yuklamada qaytadan chiqadi, zaxira bo'shaydi.`
        : x.kind === 'return' ? 'Mahsulot va savat agent mashinasiga qaytadi, qarzi shunga yarasha ortadi.' : 'Pul agent kassasiga qaytadi, qarzi shu summaga ortadi.'}</Text>
      {!load && <TextInput style={s.input} value={why} onChangeText={setWhy} placeholder="Sababini yozing" placeholderTextColor={C.placeholder} />}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Btn title="Orqaga" kind="ghost" style={{ flex: 1 }} onPress={() => setSure(false)} />
        <Btn title="Ha, bekor qilish" kind="danger" style={{ flex: 1 }} disabled={busy || (!load && !why.trim())} onPress={cancel} />
      </View>
    </Sheet>
  );
  const num = { width: 72, textAlign: 'right' };
  const tot = (k) => (x.lines ?? []).reduce((a, l) => a + (l[k] ?? 0), 0);
  return (
    <Sheet onClose={onClose} wide={!!x.lines}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[s.h2, { fontSize: 22 }]}>{TITLE[x.kind](x)}</Text>
          <Text style={s.muted}>{x.agent}{x.created_at ? ` · ${fmtDT(x.created_at)}` : ''}</Text>
        </View>
        <Pill text={st} tone={tone} />
      </View>
      {load && (
        <View>
          <View style={{ flexDirection: 'row', gap: 8, paddingBottom: 6 }}><Text style={[s.muted, { flex: 1 }]}>Mahsulot</Text>{['Band', 'Zaxira', 'Jami'].map((t) => <Text key={t} style={[s.muted, num]}>{t}</Text>)}</View>
          {x.lines.map((l) => (
            <View key={l.product_id} style={line()}>
              <Text style={[s.text, { flex: 1 }]}>{l.product}</Text>
              <Text style={[s.text, num]}>{l.order_qty ? fmtQty(l.order_qty) : '—'}</Text><Text style={[s.text, num]}>{l.reserve_qty ? fmtQty(l.reserve_qty) : '—'}</Text>
              <Text style={[s.text, num, { fontWeight: '800' }]}>{fmtQty(l.qty)}</Text>
            </View>
          ))}
          <View style={[line(), { borderTopWidth: 2 }]}>
            <Text style={[s.text, { flex: 1, fontWeight: '800' }]}>Jami</Text>
            {['order_qty', 'reserve_qty', 'qty'].map((k) => <Text key={k} style={[s.text, num, { fontWeight: '800' }]}>{fmtQty(tot(k))}</Text>)}
          </View>
        </View>
      )}
      {load && <Text style={s.text}>Savat: <Text style={{ fontWeight: '800' }}>{x.crates ?? 0} ta</Text></Text>}
      {x.kind === 'return' && <ReturnGoods lines={x.lines} crates={x.crates} />}
      {x.amount != null && <Text style={{ fontSize: 30, fontWeight: '800', color: C.text }}>{fmtMoney(x.amount)} so'm</Text>}
      {!!(x.type || x.note) && <Text style={s.text}>{[x.type, x.note && `Izoh: ${x.note}`].filter(Boolean).join(' · ')}</Text>}
      {x.kind === 'cash' && x.status === 'accepted' && <Text style={s.muted}>Asosiy kassaga tushgan.</Text>}
      {x.kind === 'expense' && x.status === 'accepted' && <Text style={s.muted}>Agentning qarzidan ayrilgan.</Text>}
      {!!x.reason && <Text style={s.err}>Sababi: {x.reason}</Text>}
      {!load && !!x.by && <Text style={s.muted}>Kim: {x.by}{x.done_at ? ` · ${fmtDT(x.done_at)}` : ''}</Text>}
      {load && x.status === 'accepted' && <Text style={s.muted}>Agent qabul qilgan, endi bekor qilib bo'lmaydi.</Text>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
        {!!x.can_cancel && <Btn title={load ? 'Yuklamani bekor qilish' : 'Bekor qilish'} kind="warn" style={{ marginRight: 'auto' }} onPress={() => setSure(true)} />}
        {extra}
        <Btn title="Yopish" kind="ghost" onPress={onClose} />
      </View>
    </Sheet>
  );
}

// ---------------------------------------------------------------- Kassa olish
export function AgentCash({ tick, onDone }) {
  const wide = useWindowDimensions().width >= 1000;
  const { data, err, busy: loading, load } = useLoad(() => api.cachedGet('/api/erp/sales/agent-work?what=money&days=30'), [tick]);
  const [agent, setAgent] = useState(null);
  const [sure, setSure] = useState(null);
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);
  const all = (data?.rows ?? []).filter((x) => x.status === 'sent' || x.mine);
  const rows = all.filter((x) => !agent || x.agent_id === agent);
  const wait = rows.filter((x) => x.status === 'sent').sort((a, b) => a.at.localeCompare(b.at));
  const mine = rows.filter((x) => x.status !== 'sent');
  const decide = async (x, ok, reason) => {
    setBusy(true);
    try {
      await api.erp('POST', `/sales/${x.kind === 'cash' ? 'handovers' : 'expenses'}/${x.id}/${ok ? 'accept' : 'reject'}`, reason ? { reason } : {});
      setSure(null);
      onDone(!ok ? `${x.agent}: rad etildi` : x.kind === 'cash' ? `${fmtMoney(x.amount)} so'm asosiy kassaga tushdi` : 'Xarajat tasdiqlandi');
    } catch (e) { setSure(null); notify('Xatolik', e.message); load(); } finally { setBusy(false); }
  };
  const what = (x) => [x.kind === 'cash' ? 'Kassa topshirish' : `Xarajat: ${x.type}`, fmtDT(x.created_at), x.note].filter(Boolean).join(' · ');
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...READABLE }} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}>
      <Err err={err} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={[s.h2, { flex: 1 }]}>Tasdiq kutmoqda{wait.length ? ` (${wait.length})` : ''}</Text>
        <AgentPick value={agent} items={agentsOf(all)} total={all.length} onPick={setAgent} />
      </View>
      <View style={{ flexDirection: wide ? 'row' : 'column', gap: 12, alignItems: wide ? 'flex-start' : 'stretch' }}>
        <View style={{ flex: wide ? 3 : undefined, gap: 12 }}>
          {wait.map((x) => (
            <View key={x.key} style={[s.card, { gap: 12, borderColor: C.warn, borderWidth: 2 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[s.text, { fontSize: 18, fontWeight: '700' }]}>{x.agent}</Text>
                  <Text style={s.muted}>{what(x)}</Text>
                </View>
                <Text style={{ fontSize: 26, fontWeight: '800', color: C.text }}>{fmtMoney(x.amount)}</Text>
              </View>
              <Decide accept={x.kind === 'cash' ? 'Pulni qabul qilish' : 'Xarajatni tasdiqlash'} busy={busy} reasons={x.kind === 'cash' ? ["Summa to'g'ri kelmadi"] : ['Xarajat asossiz', "Summa to'g'ri kelmadi"]}
                onAccept={() => setSure(x)} onReject={(r) => decide(x, false, r)} />
            </View>
          ))}
          {!!data && !wait.length && <View style={s.card}><Text style={s.muted}>Tasdiq kutayotgan topshirish yo'q. Agent telefonida "Kassa topshirish"ni yuborsa, shu yerda chiqadi.</Text></View>}
        </View>
        <View style={[s.card, { flex: wide ? 2 : undefined }]}>
          <Text style={[s.h2, { paddingBottom: 8 }]}>Men qabul qilganlar</Text>
          {mine.map((x) => {
            const [t, tone] = workState(x);
            return (
              <Pressable key={x.key} onPress={() => setOpen(x)} style={({ pressed }) => [line(), pressed && { opacity: 0.6 }]}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[s.text, { fontWeight: '600' }]}>{x.agent} <Text style={s.muted}>{x.kind === 'cash' ? 'kassa topshirish' : x.type}</Text></Text>
                  <Text style={s.muted}>{[fmtDT(x.at), x.reason ?? x.note].filter(Boolean).join(' · ')}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={[s.text, { fontWeight: '800' }]}>{fmtMoney(x.amount)}</Text>
                  <Text style={{ fontSize: 14, color: C[tone] }}>{t}</Text>
                </View>
              </Pressable>
            );
          })}
          {!!data && !mine.length && <Text style={s.muted}>Hali yozuv yo'q.</Text>}
        </View>
      </View>
      {!!sure && (
        <Sheet onClose={() => setSure(null)}>
          <Text style={s.h2}>{sure.kind === 'cash' ? 'Pulni sanab oldingizmi?' : 'Xarajatni tasdiqlaysizmi?'}</Text>
          <Text style={{ fontSize: 30, fontWeight: '800', color: C.text }}>{fmtMoney(sure.amount)} so'm</Text>
          <Text style={s.muted}>{sure.kind === 'cash' ? `${sure.agent} topshirdi. Pul asosiy kassaga tushadi.` : `${sure.agent}: ${[sure.type, sure.note].filter(Boolean).join(', ')}. Agentning qarzi shu summaga kamayadi, asosiy kassaga pul tushmaydi.`}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Btn title="Orqaga" kind="ghost" style={{ flex: 1 }} onPress={() => setSure(null)} />
            <Btn title={sure.kind === 'cash' ? 'Ha, qabul qilish' : 'Ha, tasdiqlash'} style={{ flex: 1 }} disabled={busy} onPress={() => decide(sure, true)} />
          </View>
        </Sheet>
      )}
      {!!open && <WorkDetail row={open} onClose={() => setOpen(null)} onDone={(m) => { setOpen(null); onDone(m); }} />}
    </ScrollView>
  );
}

// ---------------------------------------------------------------- Oxirgilar
const KINDS = [['all', 'Hammasi'], ['load', 'Yuklama'], ['money', 'Pul va xarajat'], ['return', 'Qaytarish']];
export function AgentLog({ tick, onDone }) {
  const narrow = useWindowDimensions().width < 600; // a phone: the state stands under the text
  const { data, err, busy, load } = useLoad(() => api.cachedGet('/api/erp/sales/agent-work?days=7'), [tick]);
  const [kind, setKind] = useState('all');
  const [agent, setAgent] = useState(null);
  const [open, setOpen] = useState(null);
  const of = (x) => kind === 'all' || (kind === 'money' ? ['cash', 'expense'].includes(x.kind) : x.kind === kind);
  const all = (data?.rows ?? []).filter(of);
  const rows = all.filter((x) => !agent || x.agent_id === agent);
  // a person without the cash (or the loading) right has no such chip
  const kinds = KINDS.filter(([k]) => k === 'all' || (k === 'money' ? canAgentCash() : api.canAny('sales.load', 'sales.manage')));
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...READABLE }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      <Err err={err} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        {kinds.length > 2 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{kinds.map(([k, t]) => <Chip key={k} label={t} on={kind === k} onPress={() => setKind(k)} />)}</View>}
        <View style={{ flex: 1 }} />
        <AgentPick value={agent} items={agentsOf(all)} total={all.length} onPick={setAgent} />
      </View>
      {!!data && <View style={[s.card, { paddingVertical: 4 }]}>
        {rows.map((x, i) => {
          const [t, tone] = workState(x);
          return (
            <Pressable key={x.key} onPress={() => setOpen(x)} style={({ pressed }) => [line(), { gap: 12, paddingVertical: 12 }, !i && { borderTopWidth: 0 }, pressed && { opacity: 0.6 }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.text}><Text style={{ fontWeight: '700' }}>{x.agent}</Text> · {TITLE[x.kind](x)}</Text>
                <Text style={s.muted}>{[fmtDT(x.at), x.total != null ? `${fmtQty(x.total)} ta mahsulot, ${x.crates} ta savat` : [x.type, x.note].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}</Text>
                {narrow && <Pill text={t} tone={tone} />}
              </View>
              {x.amount != null && <Text style={[s.text, { fontWeight: '800' }]}>{fmtMoney(x.amount)}</Text>}
              {!narrow && <View><Pill text={t} tone={tone} /></View>}
              <Text style={{ fontSize: 20, color: C.muted }}>›</Text>
            </Pressable>
          );
        })}
        {!rows.length && <Text style={[s.muted, { paddingVertical: 12 }]}>Oxirgi 7 kunda bu ro'yxatda amal yo'q.</Text>}
      </View>}
      {!!open && <WorkDetail row={open} onClose={() => setOpen(null)} onDone={(m) => { setOpen(null); onDone(m); }} />}
    </ScrollView>
  );
}
