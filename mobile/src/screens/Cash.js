import { useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as api from '../api';
import { ask } from '../dialog';
import { Btn, Chip, Err, Header, Pill, PickSheet, READABLE, SectionTitle, addDays, fmtDT, fmtMoney, kioskField, toNumber, todayLocal, useLoad, FORM } from '../components';
import { C, s } from '../ui';

// Kassa (the app and the monoblock): the balance of each company cashbox (Asosiy, Seh)
// split by payment method, the latest money movements (Kirim / Chiqim, type, method,
// counterparty), a movement opened as a document (balance before / change / after,
// Bekor qilish), and a new Kirim / Chiqim by transaction type. Finance rights see every
// cashbox; a cashbox keeper sees their own.

let cashOk = null;
export async function loadCash() {
  if (!(api.can('finance.view') || api.can('finance.cash'))) {
    try { await api.finApi('GET', '/cash'); cashOk = true; } catch { cashOk = false; }
  } else cashOk = true;
  return cashOk;
}
export const canCash = () => !!cashOk;

// a balance is just its number, minus when below zero; a change keeps its +
const signed = (n) => `${n < 0 ? '−' : ''}${fmtMoney(Math.abs(n))}`;
const delta = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmtMoney(Math.abs(n))}`;
const signColor = (n) => (n > 0 ? C.ok : n < 0 ? C.err : C.text);
const DIR = { in: ['Kirim', 'ok'], out: ['Chiqim', 'err'], move: ["O'tkazma", 'warn'] };
function DirBadge({ dir }) {
  const [t, tone] = DIR[dir] ?? [dir, 'muted'];
  return <Pill text={t} tone={tone} />;
}
const methodsLine = (ms) => (ms ?? []).map((m) => `${m.name}: ${fmtMoney(m.balance)}`).join(' · ');

export function Cash({ tick, onDone }) {
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const [box, setBox] = useState(null);
  const [dir, setDir] = useState('');
  const [days, setDays] = useState(7);
  const [open, setOpen] = useState(null); // a transaction key
  const [form, setForm] = useState(null); // 'in' | 'out' | 'move'
  const { data: o, err, busy, load } = useLoad(() => api.finApi('GET', '/cash'), [tick]);
  const qs = new URLSearchParams(Object.entries({ cashboxId: box ?? '', dir, from: addDays(todayLocal(), -(days - 1)), to: todayLocal() }).filter(([, x]) => x));
  const { data: feed, err: err2, load: reload } = useLoad(() => api.finApi('GET', `/cash/feed?${qs}`), [tick, box, dir, days]);
  const { data: pend, load: reloadPend } = useLoad(() => api.finApi('GET', '/cash/pending'), [tick]);
  const reloadAll = () => { load(); reload(); reloadPend(); };

  if (open) return <TxDetail txKey={open} onBack={() => { setOpen(null); reloadAll(); }} onDone={(m) => { setOpen(null); reloadAll(); onDone(m); }} />;
  if (form === 'move' && o?.move) return <MoveForm move={o.move} onBack={() => setForm(null)} onDone={(m) => { setForm(null); reloadAll(); onDone(m); }} />;
  if (form && o) return <TxForm dir={form} overview={o} cashboxId={box} onBack={() => setForm(null)} onDone={(m) => { setForm(null); reloadAll(); onDone(m); }} />;

  const boxes = o?.boxes ?? [];
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 10, ...READABLE }} refreshControl={<RefreshControl refreshing={busy} onRefresh={reloadAll} />}>
      <Err err={err || err2} />
      {/* no cashbox of their own (Ruxsatlar 7.1 / 7.2): no balances — only what they did */}
      {!!o && !o.own && (
        <View style={{ flexDirection: wide ? 'row' : 'column', gap: 10 }}>
          <Pressable onPress={() => setBox(null)} style={[s.card, { flex: 1, padding: 16, gap: 2, backgroundColor: C.accent, borderColor: C.accent }, box && { opacity: 0.75 }]}>
            <Text style={{ color: C.accentText, opacity: 0.85, fontSize: 13, fontWeight: '600', letterSpacing: 0.8 }}>JAMI KASSALARDA</Text>
            <Text style={{ fontSize: 32, fontWeight: '800', color: C.accentText, letterSpacing: -0.5 }}>{fmtMoney(o.total)} <Text style={{ fontSize: 16, fontWeight: '500' }}>so'm</Text></Text>
            <Text style={{ fontSize: 13, color: C.accentText, opacity: 0.85 }}>{methodsLine(o.methods)}</Text>
          </Pressable>
          {boxes.map((b) => (
            <Pressable key={b.id} onPress={() => setBox(b.id)} style={[s.card, { flex: 1, padding: 12 }, box === b.id && { borderColor: C.accent, borderWidth: 2 }]}>
              <Text style={s.muted}>{b.name}</Text>
              <Text style={{ fontSize: 24, fontWeight: '800', color: C.text, letterSpacing: -0.3 }}>{fmtMoney(b.balance)}</Text>
              <Text style={{ fontSize: 13, color: C.muted }}>{methodsLine(b.methods)}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {!!o?.canCreate && (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {o.canIn !== false && <Btn title="+ Kirim" onPress={() => setForm('in')} style={{ flex: 1, backgroundColor: C.ok }} />}
          {o.canOut !== false && <Btn title="− Chiqim" kind="danger" onPress={() => setForm('out')} style={{ flex: 1 }} />}
        </View>
      )}
      {!!o?.move && <Btn title="⇄ Kassadan kassaga" kind="ghost" onPress={() => setForm('move')} />}
      {!!pend?.length && (
        <View style={[s.card, { gap: 8, borderColor: C.warn, backgroundColor: C.warnSoft }]}>
          <Text style={[s.text, { fontWeight: '700' }]}>Tasdiq kutayotgan kirimlar · {pend.length}</Text>
          {pend.map((r) => (
            <Pressable key={r.key} onPress={() => setOpen(r.key)} style={({ pressed }) => [s.card, { padding: 10, gap: 2 }, pressed && { opacity: 0.6 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Pill text={r.canAccept ? 'Tasdiqlang' : 'Kutilmoqda'} tone="warn" />
                <Text style={[s.text, { flex: 1, fontWeight: '600' }]} numberOfLines={1}>{r.type}{r.party ? ` — ${r.party}` : ''}</Text>
                <Text style={{ fontSize: 17, fontWeight: '700', color: C.ok }}>+{fmtMoney(r.amount)}</Text>
              </View>
              <Text style={s.muted}>{r.cashbox} · {r.method} · {(r.by ?? '').replace(/^user:/, '')} · {fmtDT(r.at)}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <SectionTitle title="Harakatlar" />
      <View style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? 16 : 10 }}>
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', flex: wide ? 1 : undefined }}>
        {[['', 'Hammasi'], ['in', 'Kirim'], ['out', 'Chiqim']].map(([k, t]) => <Chip key={k} label={t} on={dir === k} onPress={() => setDir(k)} />)}
      </View>
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', flex: wide ? 1 : undefined }}>
        {[[1, 'Bugun'], [7, '7 kun'], [30, '30 kun']].map(([k, t]) => <Chip key={k} label={t} on={days === k} onPress={() => setDays(k)} />)}
      </View>
      </View>
      {(feed ?? []).map((r) => (
        <Pressable key={`${r.key}-${r.cashbox_id}-${r.method}`} onPress={() => setOpen(r.key)} style={({ pressed }) => [s.card, { padding: 12, gap: 4, opacity: r.cancelled ? 0.5 : 1 }, pressed && { opacity: 0.6 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <DirBadge dir={r.dir} />
            <Text style={[s.text, { flex: 1, fontWeight: '600', textDecorationLine: r.cancelled ? 'line-through' : 'none' }]} numberOfLines={1}>{r.type}</Text>
            <Text style={{ fontSize: 18, fontWeight: '700', color: r.dir === 'in' ? C.ok : C.err }}>{r.dir === 'in' ? '+' : '−'}{fmtMoney(r.amount)}</Text>
          </View>
          {!!r.party && <Text style={s.text} numberOfLines={1}>{r.party}{r.role_label ? <Text style={s.muted}>  ({r.role_label})</Text> : null}</Text>}
          <Text style={s.muted}>{r.method} · {r.cashbox} · {fmtDT(r.at)} · {r.label}</Text>
        </Pressable>
      ))}
      {feed && !feed.length && <Text style={[s.muted, { padding: 8 }]}>Bu davrda harakat yo'q</Text>}
    </ScrollView>
  );
}

function Row({ k, v }) {
  if (v == null || v === '') return null;
  return (
    <View style={{ flexDirection: 'row', paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line, gap: 10 }}>
      <Text style={[s.muted, { width: 120 }]}>{k}</Text><Text style={[s.text, { flex: 1, fontWeight: '600' }]}>{v}</Text>
    </View>
  );
}

// Tranzaksiya ma'lumotlari.
export function TxDetail({ txKey, onBack, onDone }) {
  const { data: d, err, load } = useLoad(() => api.finApi('GET', `/cash/feed/${encodeURIComponent(txKey)}`), [txKey]);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [e2, setE2] = useState('');
  const cancel = () => {
    if (!reason.trim()) { setE2('Sababini yozing'); return; }
    ask('Bekor qilish', `${d.label} bekor qilinsinmi? Kassa, balans va foyda-zarar teskari yoziladi.`, 'Bekor qilish', async () => {
      setBusy(true); setE2('');
      try { await api.finApi('POST', `/cash/feed/${encodeURIComponent(txKey)}/cancel`, { reason: reason.trim() }); onDone(`${d.label} bekor qilindi`); } catch (e) { setE2(e.message); load(); } finally { setBusy(false); }
    });
  };
  const decide = (what) => {
    const go = async () => {
      setBusy(true); setE2('');
      try {
        await api.finApi('POST', `/cash/feed/${encodeURIComponent(txKey)}/${what}`, what === 'reject' ? { reason: reason.trim() || null } : {});
        onDone(what === 'accept' ? `${d.label} qabul qilindi — kassaga tushdi` : `${d.label} bekor qilindi — kassaga tushmadi`);
      } catch (e) { setE2(e.message); load(); } finally { setBusy(false); }
    };
    if (what === 'accept') go(); else ask('Bekor qilish', `${d.label} qabul qilinmasinmi? Kirim kassaga tushmaydi.`, 'Bekor qilish', go);
  };
  return (
    <View style={{ flex: 1 }}>
      <Header title="Tranzaksiya ma'lumotlari" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 10, ...FORM }}>
        <Err err={err} />
        {!!d && (
          <>
            <View style={[s.card, { gap: 6 }]}>
              <DirBadge dir={d.dir} />
              <Text style={{ fontSize: 30, fontWeight: '700', color: d.dir === 'in' ? C.ok : d.dir === 'out' ? C.err : C.text }}>{d.dir === 'in' ? '+' : d.dir === 'out' ? '−' : ''}{fmtMoney(d.amount)}</Text>
              {d.status === 'pending' && <Pill text={`Kutilmoqda — ${d.cashbox} to'liq mas'uli qabul qiladi`} tone="warn" />}
              {d.status === 'rejected' && <Text style={s.err}>Qabul qilinmadi{d.cancel_reason ? `: ${d.cancel_reason}` : ''}</Text>}
              {d.cancelled && d.status !== 'rejected' && <Text style={s.err}>Bekor qilingan{d.cancel_reason ? `: ${d.cancel_reason}` : ''}</Text>}
              {!!d.accepted_by && <Text style={s.muted}>Qabul qildi: {String(d.accepted_by).replace(/^user:/, '')}</Text>}
              <Row k="Hujjat" v={d.label} />
              <Row k="To'lov turi" v={d.type} />
              <Row k="To'lov usuli" v={d.method} />
              <Row k="Kassa" v={d.cashbox} />
              <Row k="Kontragent" v={d.party ? `${d.party}${d.role_label ? ` (${d.role_label})` : ''}` : d.role_label} />
              <Row k="Vaqt" v={fmtDT(d.at)} />
              <Row k="Kim" v={(d.by ?? '').replace(/^user:/, '')} />
              <Row k="Izoh" v={d.note} />
            </View>
            {d.balance_before != null && (
              <View style={[s.card, { gap: 8 }]}>
                <Text style={s.muted}>{d.party} balansi</Text>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  {[['Oldin', d.balance_before], ["O'zgarish", d.change], ['Keyin', d.balance_after]].map(([k, v]) => (
                    <View key={k} style={{ alignItems: 'center', flex: 1 }}><Text style={s.muted}>{k}</Text><Text style={{ fontSize: 18, fontWeight: '700', color: signColor(v) }}>{k === "O'zgarish" ? delta(v) : signed(v)}</Text></View>
                  ))}
                </View>
              </View>
            )}
            {!!d.hint && <Text style={s.muted}>{d.hint}</Text>}
            {d.canAccept && (
              <View style={[s.card, { gap: 8 }]}>
                <Btn title={busy ? '…' : 'Qabul qilish'} disabled={busy} onPress={() => decide('accept')} style={{ backgroundColor: C.ok }} />
                <TextInput style={s.input} value={reason} placeholder="Bekor qilish sababi (ixtiyoriy)" placeholderTextColor={C.placeholder} {...kioskField(reason, setReason)} />
                <Btn title="Bekor qilish" kind="danger" disabled={busy} onPress={() => decide('reject')} />
              </View>
            )}
            {d.canCancel && (
              <View style={[s.card, { gap: 8 }]}>
                <TextInput style={s.input} value={reason} placeholder="Bekor qilish sababi" placeholderTextColor={C.placeholder} {...kioskField(reason, setReason)} />
                <Btn title={busy ? '…' : 'Bekor qilish'} kind="danger" disabled={busy} onPress={cancel} />
              </View>
            )}
            <Err err={e2} />
          </>
        )}
      </ScrollView>
    </View>
  );
}

// Kassadan kassaga (Ruxsatlar 7.13 / 7.5): from a cashbox this person keeps to any other
// company cashbox. Only their own cashbox's balance is shown; the others are names.
function MoveForm({ move, onBack, onDone }) {
  const { data: methods } = useLoad(() => api.finApi('GET', '/methods'), []);
  const ms = (methods ?? []).filter((m) => m.active);
  const [fromId, setFromId] = useState(move.from[0]?.id ?? null);
  const [toId, setToId] = useState(null);
  const [methodId, setMethodId] = useState(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const from = move.from.find((b) => b.id === fromId);
  const to = move.to.filter((b) => b.id !== fromId);
  const mId = methodId ?? ms[0]?.id ?? null;
  const a = toNumber(amount || 0) || 0;
  const mBal = from?.methods?.find((m) => m.id === mId)?.balance;
  const save = async () => {
    setErr('');
    if (!toId) { setErr('Qaysi kassaga — tanlang'); return; }
    if (!(a > 0)) { setErr('Summani kiriting'); return; }
    setBusy(true);
    try {
      await api.finApi('POST', '/cash-moves', { uuid: randomUUID(), fromId, toId, methodId: mId, amount: a, note: note.trim() || null });
      onDone(`${fmtMoney(a)} so'm ${move.to.find((b) => b.id === toId)?.name ?? ''}ga o'tkazildi`);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <View style={{ flex: 1 }}>
      <Header title="Kassadan kassaga" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...FORM }} keyboardShouldPersistTaps="handled">
        <Text style={s.muted}>Qaysi kassadan</Text>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {move.from.map((b) => <Chip key={b.id} label={`${b.name} (${fmtMoney(b.balance)})`} on={fromId === b.id} onPress={() => { setFromId(b.id); if (toId === b.id) setToId(null); }} />)}
        </View>
        <Text style={s.muted}>Qaysi kassaga</Text>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {to.map((b) => <Chip key={b.id} label={b.name} on={toId === b.id} onPress={() => setToId(b.id)} />)}
        </View>
        <Text style={s.muted}>To'lov usuli</Text>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {ms.map((m) => <Chip key={m.id} label={m.name} on={mId === m.id} onPress={() => setMethodId(m.id)} />)}
        </View>
        {mBal != null && <Text style={s.muted}>{from.name}da shu usulda: {fmtMoney(mBal)} so'm</Text>}
        <Text style={s.muted}>Summa</Text>
        <TextInput style={[s.input, { fontSize: 22, textAlign: 'right' }]} keyboardType="decimal-pad" value={amount} placeholder="0" placeholderTextColor={C.placeholder}
          {...kioskField(amount, setAmount, { money: true })} />
        <TextInput style={s.input} value={note} placeholder="Izoh" placeholderTextColor={C.placeholder} onChangeText={setNote} />
        <Err err={err} />
        <Btn title={busy ? '…' : "O'tkazish"} disabled={busy || !fromId} onPress={save} />
      </ScrollView>
    </View>
  );
}

// New Kirim / Chiqim: kassa, to'lov turi, kontragent (when the type has a section),
// to'lov usuli, summa, izoh.
export function TxForm({ dir, overview, cashboxId, preset = null, onBack, onDone }) {
  const { data: tt } = useLoad(() => api.finApi('GET', '/cash-types'), []);
  const { data: methods } = useLoad(() => api.finApi('GET', '/methods'), []);
  const types = (tt?.types ?? []).filter((t) => t.direction === dir);
  const ms = (methods ?? []).filter((m) => m.active);
  // where this person may put the money (Ruxsatlar 7.1 / 7.3 / 7.5); full rights — every cashbox shown
  const targets = overview.targets?.[dir] ?? overview.boxes;
  const [boxId, setBoxId] = useState(cashboxId ?? targets.find((b) => b.id === overview.defaultCashbox)?.id ?? targets.find((b) => b.my === 'full')?.id ?? targets[0]?.id ?? null);
  const [typeId0, setTypeId] = useState(null);
  // preset (Mijozlar → Pul olish): the type of that section and the counterparty are fixed;
  // from the Tezkor panel only the type is fixed (the person picks the counterparty)
  const typeId = typeId0 ?? (preset ? types.find((t) => t.role === preset.role)?.id ?? null : null);
  const [methodId, setMethodId] = useState(null);
  const [party, setParty] = useState(preset?.party ?? null);
  const [parties, setParties] = useState(null);
  const [pick, setPick] = useState(null); // 'type' | 'party'
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const type = types.find((t) => t.id === typeId) ?? null;
  const mId = methodId ?? ms[0]?.id ?? null;
  const a = toNumber(amount || 0) || 0;
  const pickType = async (t) => {
    setTypeId(t.id); setParty(null); setPick(null); setParties(null);
    if (t.role) { try { setParties(await api.finApi('GET', `/cash/parties?role=${t.role}&limit=300`)); } catch (e) { setErr(e.message); } }
  };
  // one UUID for this form: a second press, or a resend after "Ikkinchi marta yozilsinmi?", is the same payment
  const txId = useRef(randomUUID()).current;
  const going = useRef(false);
  const save = async (force = false) => {
    if (going.current) return; // a second tap before the first one is answered
    setErr('');
    if (!type) { setErr("To'lov turini tanlang"); return; }
    if (type.role && !party) { setErr(`${type.role_label}ni tanlang`); return; }
    if (!(a > 0)) { setErr('Summani kiriting'); return; }
    going.current = true; setBusy(true);
    try {
      const r = await api.send('POST', '/api/erp/finance/cash/tx', { uuid: txId, direction: dir, typeId: type.id, cashboxId: boxId, methodId: mId, amount: a, partyId: party?.id ?? null, note: note.trim() || null, ...(force ? { force: true } : {}) },
        `Kassa ${dir === 'in' ? 'kirim' : 'chiqim'}: ${type.name}${party ? ` — ${party.name}` : ''} · ${fmtMoney(a)} so'm`);
      if (r.queued) { onDone("Internet yo'q — navbatga qo'yildi, internet chiqqanda o'zi yuboriladi (⏳ belgisida ko'rinadi)"); return; }
      onDone(r.status === 'pending' ? `${r.label} kutilmoqda — ${r.cashbox} to'liq mas'uli tasdiqlashi kerak` : `${r.label} saqlandi`);
    } catch (e) {
      if (e.details?.dup && !force) {
        setTimeout(() => ask("Bu to'lov allaqachon yozilgan", e.message, 'Ha, yana yozish', () => save(true)), 0);
        setErr(`Yozilmadi: ${e.details.dup.label} allaqachon bor.`);
      } else setErr(e.message);
    } finally { going.current = false; setBusy(false); }
  };
  return (
    <View style={{ flex: 1 }}>
      <Header title={preset?.party ? `Pul olish — ${preset.party.name}` : preset?.title || (dir === 'in' ? 'Yangi kirim' : 'Yangi chiqim')} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...FORM }} keyboardShouldPersistTaps="handled">
        <Text style={s.muted}>Kassa</Text>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {targets.map((b) => <Chip key={b.id} label={b.my === 'partial' || b.balance == null ? b.name : `${b.name} (${fmtMoney(b.balance)})`} on={boxId === b.id} onPress={() => setBoxId(b.id)} />)}
        </View>
        {dir === 'in' && targets.find((b) => b.id === boxId)?.my !== 'full' && overview.targets && (
          <Text style={{ fontSize: 14, color: C.warn }}>Bu kassaga siz to'liq mas'ul emassiz: kirim "Kutilmoqda" bo'ladi — kassaning to'liq mas'uli qabul qilgach tushadi.</Text>
        )}
        <Text style={s.muted}>To'lov turi</Text>
        <Pressable disabled={!!(preset && typeId && !typeId0)} onPress={() => setPick('type')} style={[s.input, { justifyContent: 'center', minHeight: 50 }, preset && typeId && !typeId0 && { opacity: 0.7 }]}>
          <Text style={type ? s.text : { color: C.placeholder, fontSize: 17 }}>{type ? `${type.name}${type.role ? ` — ${type.role_label}` : ''}` : 'Tanlang'}</Text>
        </Pressable>
        {!!type?.role && (
          <>
            <Text style={s.muted}>{type.role_label}</Text>
            <Pressable disabled={!!preset?.party} onPress={async () => { if (!parties) { try { setParties(await api.finApi('GET', `/cash/parties?role=${type.role}&limit=300`)); } catch (e) { setErr(e.message); } } setPick('party'); }}
              style={[s.input, { justifyContent: 'center', minHeight: 50 }, preset?.party && { opacity: 0.7 }]}>
              <Text style={party ? s.text : { color: C.placeholder, fontSize: 17 }}>{party ? party.name : 'Tanlang'}</Text>
            </Pressable>
            {!!party && party.balance != null && (
              <Text style={s.muted}>Balans: <Text style={{ color: signColor(party.balance), fontWeight: '700' }}>{signed(party.balance)}</Text>
                {a > 0 ? <Text> → <Text style={{ color: signColor(party.balance + (dir === 'in' ? -a : a)), fontWeight: '700' }}>{signed(party.balance + (dir === 'in' ? -a : a))}</Text></Text> : null}
</Text>
            )}
          </>
        )}
        <Text style={s.muted}>To'lov usuli</Text>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {ms.map((m) => <Chip key={m.id} label={m.name} on={mId === m.id} onPress={() => setMethodId(m.id)} />)}
        </View>
        <Text style={s.muted}>Summa</Text>
        <TextInput style={[s.input, { fontSize: 22, textAlign: 'right' }]} keyboardType="decimal-pad" value={amount} placeholder="0" placeholderTextColor={C.placeholder}
          {...kioskField(amount, setAmount, { money: true })} />
        <TextInput style={s.input} value={note} placeholder="Izoh" placeholderTextColor={C.placeholder} onChangeText={setNote} />
        <Err err={err} />
        <Btn title={busy ? '…' : 'Saqlash'} kind={dir === 'out' ? 'danger' : 'main'} disabled={busy} onPress={() => save()} />
      </ScrollView>
      <PickSheet visible={pick === 'type'} title="To'lov turi" onClose={() => setPick(null)} onPick={(x) => pickType(x.t)}
        items={types.map((t) => ({ key: t.id, label: t.name, sub: t.role ? t.role_label : 'Boshqa', on: t.id === typeId, t }))} />
      <PickSheet visible={pick === 'party'} title={type?.role_label ?? ''} onClose={() => setPick(null)} onPick={(x) => { setParty(x.p); setPick(null); }}
        items={(parties ?? []).map((p) => ({ key: p.id, label: p.name, sub: `${p.phone ?? ''}${p.balance != null ? `  balans: ${signed(p.balance)}` : ''}`, on: p.id === party?.id, p }))} />
    </View>
  );
}
