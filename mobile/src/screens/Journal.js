import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import * as api from '../api';
import { notify } from '../dialog';
import { Btn, Err, Header, Pill, READABLE, fmtDT, useLoad } from '../components';
import { C, fmtQty, s } from '../ui';
import { CardList } from './Production';
import { Finish as ReprocessWork } from './Reprocess';

// "What I did lately" screens (Ruxsatlar):
// - 3.10 Ishlab chiqarish → Oxirgi ishlarim: the counts I wrote on Partiya cards — changed until the
//   storekeeper accepts, only read after that. Work without a card (the technologist's, Tayyorlash)
//   follows as tasks: one opens it (what went in, what came out, Bekor qilish with 3.11); Qayta ishlash
//   (QI-n) is among them by its time: a started one opens to be finished, a finished one is read;
// - 4.3 Ombor → Qabul qilinganlar: finished goods that came into my warehouses, wherever
//   from (production, a customer's or an agent's return, a hand-over);
// - 4.4 Ombor → Hujjatlar: documents of my warehouses and my own; one opens with its
//   lines and Bekor qilish (4.5 own, 4.6 any).

const REP = { open: ['boshlangan', 'warn'], done: ['yakunlangan', 'ok'], cancelled: ['bekor qilingan', 'err'] };
const TASK = { done: ['bajarildi', 'ok'], cancelled: ['bekor qilingan', 'err'], approval: ['tasdiq kutmoqda', 'warn'], open: ['ochiq', 'accent'] };

export const canProdJournal = () => api.canAny('prod.history_own', 'prod.view');
export const canReceived = () => api.canAny('stock.received', 'stock.view_all');
export const canDocs = () => api.canAny('stock.docs_own', 'stock.view_all');

// onCard(stage, item): correct a count the storekeeper has not accepted yet; onAccepted: the storekeeper's own
export function ProdJournal({ tick, onTask, onCard, onAccepted }) {
  const { data: all, err, busy, load } = useLoad(() => api.erp('GET', '/prod/journal/mine?all=1'), [tick]);
  const [rep, setRep] = useState(null);
  const ms = (t) => Date.parse(/[zZ]$/.test(t) ? t : `${String(t).replace(' ', 'T')}Z`) || 0;
  const data = all && [...all.tasks.map((t) => ({ ...t, when: t.done_at || t.created_at })), ...(all.reprocess ?? []).map((d) => ({ ...d, rep: true, when: d.finished_at || d.doc_date }))].sort((a, b) => ms(b.when) - ms(a.when));
  const open = all?.open ?? []; const done = all?.done ?? []; const acc = all?.accepted;
  if (rep) return <ReprocessWork id={rep} onBack={() => { setRep(null); load(); }} onDone={(m) => { setRep(null); load(); notify('Tayyor', m); }} />;
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 8, ...READABLE }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      <Err err={err} />
      {open.length > 0 && (
        <View style={[s.card, { paddingTop: 4 }]}>
          <CardList stages title="Omborchi hali qabul qilmagan — sonini tuzatish mumkin" items={open} onPick={onCard} />
        </View>
      )}
      {acc?.items.length > 0 && (
        <View style={[s.card, { paddingTop: 4 }]}>
          <CardList title="Omborga qabul qilganlarim — tuzatish mumkin" items={acc.items} onPick={(x) => onAccepted(acc.stage, x)} />
        </View>
      )}
      {done.length > 0 && (
        <View style={[s.card, { paddingTop: 4 }]}>
          <CardList stages title="Omborchi qabul qilgan" items={done} />
        </View>
      )}
      {(data ?? []).map((t) => {
        if (t.rep) {
          const [label, tone] = REP[t.phase] ?? [t.phase, 'muted'];
          return (
            <Pressable key={`q${t.id}`} onPress={() => setRep(t.id)} style={({ pressed }) => [s.card, { gap: 4, paddingVertical: 12 }, pressed && { opacity: 0.7 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={[s.text, { fontWeight: '800' }]}>{t.label}</Text>
                <Pill text={label} tone={tone} />
                <Text style={[s.muted, { flex: 1, textAlign: 'right' }]}>{fmtDT(t.when)}</Text>
              </View>
              <Text style={s.text}>{t.stage}</Text>
              {t.products.map((x) => <Text key={x.line_id} style={s.muted}>{x.product}: {fmtQty(x.qty)} {x.unit}{x.fill[0] ? ` → ${x.fill[0].product}: ${fmtQty(x.fill[0].qty)} ${x.fill[0].unit}` : ''}</Text>)}
              {!!t.cancel_reason && <Text style={{ color: C.err }}>Sabab: {t.cancel_reason}</Text>}
            </Pressable>
          );
        }
        const [label, tone] = TASK[t.status] ?? [t.status, 'muted'];
        const out = (t.outputs ?? []).map((o) => `${o.product}: ${fmtQty(o.qty)} ${o.unit}`).join(' · ');
        return (
          <Pressable key={t.id} onPress={() => onTask(t.id)} style={({ pressed }) => [s.card, { gap: 4, paddingVertical: 12 }, pressed && { opacity: 0.7 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={[s.text, { fontWeight: '800' }]}>{t.label}</Text>
              <Pill text={label} tone={tone} />
              <Text style={[s.muted, { flex: 1, textAlign: 'right' }]}>{fmtDT(t.done_at || t.created_at)}</Text>
            </View>
            <Text style={s.text}>{t.stage ?? ''}{t.stage ? ' · ' : ''}{t.product ?? t.recipe ?? ''}</Text>
            {!!out && <Text style={s.muted}>{out}</Text>}
            {t.result?.lost > 0 && <Text style={{ color: C.warn }}>Kamchilik: {fmtQty(t.result.lost)}</Text>}
            {!!t.cancel_reason && <Text style={{ color: C.err }}>Sabab: {t.cancel_reason}</Text>}
          </Pressable>
        );
      })}
      {all && !data.length && !open.length && !done.length && !acc?.items.length && <Text style={[s.muted, { padding: 12 }]}>Hali ish yo'q</Text>}
    </ScrollView>
  );
}

const ORIGIN_TONE = { 'Ishlab chiqarish': 'ok', 'Mijoz qaytarishi': 'warn', 'Agent qaytarishi': 'warn' };
const STATUS = { posted: ["o'tkazilgan", 'ok'], sent: ['qabul kutmoqda', 'warn'], draft: ['qoralama', 'muted'], cancelled: ['bekor qilingan', 'err'], rejected: ['rad etilgan', 'err'] };

// kind: 'received' (4.3) | 'docs' (4.4)
export function StockDocs({ tick, kind, onDone }) {
  const [open, setOpen] = useState(null);
  const { data, err, busy, load } = useLoad(() => api.erp('GET', kind === 'received' ? '/stock/received' : '/docs?stock=1'), [tick, kind]);
  if (open) return <DocDetail id={open} onBack={() => { setOpen(null); load(); }} onDone={(m) => { setOpen(null); load(); onDone?.(m); }} />;
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 8, ...READABLE }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      <Err err={err} />
      {(data ?? []).map((d) => {
        const [st, stTone] = STATUS[d.status] ?? [d.status, 'muted'];
        return (
          <Pressable key={d.id} onPress={() => setOpen(d.id)} style={({ pressed }) => [s.card, { gap: 4, paddingVertical: 12 }, pressed && { opacity: 0.7 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Text style={[s.text, { fontWeight: '800' }]}>{d.label}</Text>
              {kind === 'received' ? <Pill text={d.origin} tone={ORIGIN_TONE[d.origin] ?? 'accent'} /> : <Pill text={d.type_label} tone="accent" />}
              {kind !== 'received' && <Pill text={st} tone={stTone} />}
              <Text style={[s.muted, { flex: 1, textAlign: 'right' }]}>{fmtDT(d.doc_date)}</Text>
            </View>
            <Text style={s.muted}>{d.from_name ?? '—'} → {kind === 'received' ? d.into : d.to_name ?? '—'}</Text>
            {kind === 'received' && d.lines.map((l) => <Text key={`${l.product_id}-${l.warehouse_id}`} style={s.text}>• {l.product}: <Text style={{ fontWeight: '700' }}>{fmtQty(l.qty)} {l.unit}</Text></Text>)}
          </Pressable>
        );
      })}
      {data && !data.length && <Text style={[s.muted, { padding: 12 }]}>Hali hujjat yo'q</Text>}
    </ScrollView>
  );
}

function DocDetail({ id, onBack, onDone }) {
  const { data: d, err } = useLoad(() => api.erp('GET', `/docs/${id}`), [id]);
  const [reason, setReason] = useState(null);
  const [busy, setBusy] = useState(false);
  const me = api.me();
  const mine = d && d.created_by === `user:${me?.login}`;
  const canCancel = d && ['draft', 'sent', 'posted'].includes(d.status) && d.source !== 'shift'
    && (api.can('stock.cancel') || (mine && (d.status !== 'posted' || api.can('stock.cancel_own'))));
  const cancel = async () => {
    setBusy(true);
    try { await api.erp('POST', `/docs/${id}/cancel`, { reason: reason.trim() }); onDone(`${d.label} bekor qilindi`); } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  return (
    <View style={{ flex: 1 }}>
      <Header title={d ? `${d.label} · ${d.type_label}` : 'Hujjat'} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...READABLE }} keyboardShouldPersistTaps="handled">
        <Err err={err} />
        {d && (
          <View style={[s.card, { gap: 6 }]}>
            <Text style={s.text}>{d.from_name ?? '—'} → {d.to_name ?? '—'}</Text>
            <Text style={s.muted}>{fmtDT(d.doc_date)}{d.reason ? ` · ${d.reason}` : ''}</Text>
            {!!d.note && <Text style={s.muted}>{d.note}</Text>}
            {/* a write-off: "Idishsiz" / "Idishi bilan", and the containers that came back */}
            {d.lines.map((l) => <Text key={l.id} style={[s.text, l.back && { color: C.ok }]}>{l.back ? '↩' : '•'} {l.product}: <Text style={{ fontWeight: '700' }}>{fmtQty(l.qty)} {l.unit}</Text>
              {l.back ? <Text style={s.muted}>  omborga qaytdi (yuvilgan)</Text> : l.pack ? <Text style={s.muted}>  {l.pack === 'without' ? 'idishsiz' : 'idishi bilan'}</Text> : null}</Text>)}
            {d.status === 'cancelled' && <Text style={{ color: C.err }}>Bekor qilingan{d.cancel_reason ? `: ${d.cancel_reason}` : ''}</Text>}
          </View>
        )}
        {canCancel && (reason == null ? <Btn title="Bekor qilish" kind="warn" onPress={() => setReason('')} /> : (
          <View style={[s.card, { gap: 8 }]}>
            <TextInput style={s.input} value={reason} onChangeText={setReason} placeholder="Bekor qilish sababi" placeholderTextColor={C.placeholder} autoFocus />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Btn title="Orqaga" kind="ghost" style={{ flex: 1 }} onPress={() => setReason(null)} />
              <Btn title={busy ? '…' : 'Bekor qilish'} kind="danger" style={{ flex: 1 }} disabled={busy || !reason.trim()} onPress={cancel} />
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}
