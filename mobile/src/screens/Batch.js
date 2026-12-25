import { useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as api from '../api';
import { ask, notify } from '../dialog';
import { Btn, Chip, Err, Header, fmtDT, toNumber, useLoad, FORM } from '../components';
import { C, fmtQty, s } from '../ui';
import { Num, PourWarn, Workers, myTeam } from './Production';

// "Partiya" cards (2026-12-16): between Quyish and the Tayyor mahsulot ombori a stage only
// confirms the count it was shown or writes another one. No stock, no shortfall field: the
// storekeeper settles the differences once, when accepting.

const r3 = (n) => Math.round(n * 1000) / 1000;
const EPS = 0.0005;
const Q = "Internet yo'q — navbatga qo'yildi, internet chiqqanda o'zi yuboriladi (yuqoridagi ⏳ belgisida ko'rinadi)";

function Line({ left, sub, right, tone, struck }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: 1, borderColor: C.line }}>
      <View style={{ flex: 1 }}>
        <Text style={s.text}>{left}</Text>
        {!!sub && <Text style={s.muted}>{sub}</Text>}
      </View>
      {struck != null && <Text style={[s.muted, { textDecorationLine: 'line-through' }]}>{struck}</Text>}
      <Text style={[s.text, { fontWeight: '800', fontSize: 18 }, tone && { color: C[tone] }]}>{right}</Text>
    </View>
  );
}

// Fewer than shown: is the rest done later, or is this all?
function AskRest({ left, unit, onLater, onAll, busy }) {
  return (
    <View style={[s.card, { gap: 10, borderColor: C.warn, borderWidth: 2 }]}>
      <Text style={[s.text, { fontWeight: '700' }]}>{fmtQty(left)} {unit} kam. Qolgani keyin qilinadimi?</Text>
      <Btn title={`Qolgan ${fmtQty(left)} ${unit} keyin`} onPress={onLater} disabled={busy} />
      <Btn title="Shu bo'ldi, boshqa yo'q" kind="ghost" onPress={onAll} disabled={busy} />
    </View>
  );
}

// ---------------------------------------------------------------- a stage writes its count
// item.edit: a count written before is corrected (Oxirgi ishlarim); item.sort 0 is the pour itself.
export function BatchStep({ stage, item, onBack, onDone }) {
  const { data: meta } = useLoad(() => api.erp('GET', '/meta'), []);
  const [qty, setQty] = useState(String(item.qty));
  const [workers, setWorkers] = useState(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uuid] = useState(() => randomUUID());
  const q = toNumber(qty || 0);
  const pour = item.edit && item.sort === 0;
  const change = (v) => { setQty(v); setAsking(false); };
  const save = async (rest) => {
    if (!item.edit && q < item.qty - EPS && !rest) { setAsking(true); return; }
    setBusy(true);
    try {
      const label = `${stage.name}: ${item.product} ${fmtQty(q)} ${item.unit}`;
      const r = pour
        ? await api.send('POST', '/api/erp/prod/batches', { uuid, batchId: item.batch_id, units: q, force: true }, label)
        : await api.send('POST', `/api/erp/prod/batches/${item.batch_id}/step`, { uuid, stageId: stage.id, qty: q, ...(item.edit ? {} : { seen: item.qty }), ...(rest ? { rest } : {}), ...(workers || !item.edit ? { workers: workers ?? myTeam() } : {}) }, label);
      onDone(r.queued ? `${stage.name}: ${Q}` : `${item.label} · ${label}${rest === 'later' ? ` · qolgan ${fmtQty(r3(item.qty - q))} keyin` : ''}`);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  const cancel = () => ask('Bekor qilish', `${item.label} bekor qilinsinmi? Quyma va idish bo'shaydi.`, 'Ha', async () => {
    try { await api.erp('POST', `/prod/batches/${item.batch_id}/cancel`, { reason: 'Xodim bekor qildi' }); onDone(`${item.label} bekor qilindi`); } catch (e) { notify('Xatolik', e.message); }
  });
  return (
    <View style={{ flex: 1 }}>
      <Header title={stage.name} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...FORM }} keyboardShouldPersistTaps="handled">
        <View style={[s.card, { gap: 8 }]}>
          <Text style={[s.text, { fontWeight: '700' }]}>{item.product}</Text>
          <Text style={s.muted}>{item.label} · {item.edit ? `siz yozgansiz: ${fmtQty(item.qty)} ${item.unit}` : `${item.from_name}: ${fmtQty(item.qty)} ${item.unit}`}</Text>
          {item.kg > 0 && <Text style={s.text}>Quyma: <Text style={{ fontWeight: '700' }}>{fmtQty(item.kg)} kg</Text> <Text style={s.muted}>— o'zgarmaydi, faqat soni tuzatiladi</Text></Text>}
          {!item.edit && !item.ready && <Text style={{ color: C.warn }}>{item.wait_for.join(', ')} hali sonini yozmagan</Text>}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={s.text}>{item.edit ? "To'g'ri soni" : 'Nechta?'}</Text>
            <Num value={qty} onChange={change} unit={item.unit} />
          </View>
          {!item.edit && q > item.qty + EPS && <Text style={s.muted}>Oldingi bosqich yozganidan {fmtQty(r3(q - item.qty))} ta ko'p — omborchi qabul qilayotganda aniqlaydi</Text>}
        </View>
        {pour && <PourWarn lim={item.range} kg={item.kg} count={q} />}
        {!!item.paid && !item.edit && <Workers staff={meta?.staff} team={workers ?? myTeam()} setTeam={setWorkers} />}
        {asking ? <AskRest left={r3(item.qty - q)} unit={item.unit} busy={busy} onLater={() => save('later')} onAll={() => save('done')} />
          : <Btn title={busy ? '...' : item.edit ? 'Tuzatish' : 'Tasdiqlash'} onPress={() => save()}
            disabled={busy || !(q > 0) || (item.edit && Math.abs(q - item.qty) < EPS) || (!!item.paid && !item.edit && !(workers ?? myTeam()).length)} />}
        {pour && item.last && <Btn title="Partiyani bekor qilish" kind="warn" onPress={cancel} />}
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------- the storekeeper accepts
const CHARGE = [['company', 'Kompaniya zarari'], ['staff', 'Xodim hisobiga'], ['cost', "Tannarxga qo'shilsin"]];

// correct: the card was accepted already; its counts are put right (a reason is required).
export function BatchAccept({ stage, item, correct, onBack, onDone }) {
  const { data, err } = useLoad(() => Promise.all([api.erp('GET', `/prod/batches/${item.batch_id}`), api.erp('GET', '/meta')]), [item.batch_id]);
  const [b, meta] = data ?? [];
  return (
    <View style={{ flex: 1 }}>
      <Header title={correct ? `${item.label} — tuzatish` : stage.name} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...FORM }} keyboardShouldPersistTaps="handled">
        <Err err={err} />
        {b && <AcceptForm b={b} staff={(meta?.staff ?? []).filter((u) => u.is_staff !== 0)} stage={stage} correct={correct} onDone={onDone} />}
      </ScrollView>
    </View>
  );
}

function AcceptForm({ b, staff, stage, correct, onDone }) {
  const old = correct ? Object.fromEntries(b.result.counts.map((c) => [c.stageId, c])) : {};
  const shown = b.steps.filter((x) => x.qty != null).at(-1).qty;
  const first = correct ? b.result.qty : shown;
  const [qty, setQty] = useState(String(first));
  const [fixed, setFixed] = useState({}); // stageId → the corrected count
  const [losses, setLosses] = useState(() => Object.fromEntries(Object.values(old).filter((c) => c.lost).map((c) => [c.stageId, { charge: c.lost.charge, userId: c.lost.userId }])));
  const [how, setHow] = useState({}); // stageId → 'typo' | 'loss' (which answer is open)
  const [rest, setRest] = useState(correct ? 'done' : null);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [uuid] = useState(() => randomUUID());
  const q = toNumber(qty || 0);

  // every stage with its count as it stands now; the last row is what the storekeeper counted
  const rows = b.steps.map((x) => {
    const skipped = correct ? !!old[x.stage_id]?.skipped : x.qty == null;
    const was = correct ? (skipped ? null : old[x.stage_id].qty) : x.qty;
    return { id: x.stage_id, name: x.stage, who: x.user_name, was, qty: fixed[x.stage_id] ?? was, skipped };
  });
  rows.push({ id: stage.id, name: stage.name, who: 'siz sanadingiz', was: q, qty: q, final: true });
  for (let i = rows.length - 2; i >= 0; i--) rows[i].qty ??= rows[i + 1].qty;
  const gaps = rows.slice(1).map((r, i) => ({ r, p: rows[i], d: r3(r.qty - rows[i].qty) })).filter((g) => Math.abs(g.d) > EPS);
  const settled = (g) => g.d < 0 && losses[g.r.id]?.charge && (losses[g.r.id].charge !== 'staff' || losses[g.r.id].userId);
  const open = gaps.filter((g) => !settled(g));
  const showGaps = rest === 'done' || q >= shown - EPS;
  const change = (v) => { setQty(v); if (!correct) { setRest(null); setAsking(false); } };
  const fix = (id, v) => { if (id === stage.id) change(String(v)); else setFixed((f) => ({ ...f, [id]: v })); setHow({}); };
  const changed = !correct || q !== first || Object.keys(fixed).length > 0 || JSON.stringify(losses) !== JSON.stringify(Object.fromEntries(Object.values(old).filter((c) => c.lost).map((c) => [c.stageId, { charge: c.lost.charge, userId: c.lost.userId }])));

  const save = async (answer) => {
    if (!correct && q < shown - EPS && !rest && !answer) { setAsking(true); return; }
    setBusy(true);
    try {
      const body = { uuid, qty: q, ...(answer === 'later' ? { rest: 'later' } : {
        rest: 'done',
        counts: Object.entries(fixed).map(([stageId, v]) => ({ stageId: Number(stageId), qty: v })),
        losses: gaps.filter(settled).map((g) => ({ stageId: g.r.id, ...losses[g.r.id] })),
      }), ...(correct ? { note: note.trim() } : {}) };
      const label = `${b.label} · ${b.product} ${fmtQty(q)} ${b.unit}`;
      const r = await api.send('POST', `/api/erp/prod/batches/${b.id}/${correct ? 'correct' : 'accept'}`, body, `${stage.name}: ${label}`);
      onDone(r.queued ? Q : `${label} ${correct ? 'tuzatildi' : 'omborga qabul qilindi'}`);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  return (
    <>
      <View style={[s.card, { gap: 4 }]}>
        <Text style={[s.text, { fontWeight: '800', fontSize: 18 }]}>{b.product}</Text>
        <Text style={s.muted}>{b.label} · {fmtDT(b.created_at)}</Text>
        {!!b.limit_note && <Text style={{ color: b.limit_state === 'wait' || b.limit_state === 'rejected' ? C.err : C.warn }}>Vazni limitdan tashqarida: {b.limit_note}{{ wait: ". Rahbar tasdig'ini kutmoqda", rejected: '. Rahbar rad etgan', ok: '. Rahbar tasdiqlagan' }[b.limit_state] ?? ''}</Text>}
        {rows.slice(0, -1).map((r, i) => {
          const g = gaps.find((x) => x.r === r);
          const changedHere = fixed[r.id] != null && fixed[r.id] !== r.was;
          return <Line key={r.id} left={r.name} sub={r.skipped ? "yozilmagan — ish haqi hisoblanmaydi" : r.who} struck={changedHere ? fmtQty(r.was) : null}
            right={r.skipped && fixed[r.id] == null ? '—' : fmtQty(r.qty)} tone={i > 0 && g && !r.skipped ? 'err' : changedHere ? 'accent' : null} />;
        })}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: 1, borderColor: C.line, paddingTop: 10 }}>
          <Text style={[s.text, { fontWeight: '700' }]}>Omborga nechta?</Text>
          <Num value={qty} onChange={change} unit={b.unit} />
        </View>
        {Object.keys(fixed).length > 0 && <Pressable onPress={() => { setFixed({}); setLosses({}); setHow({}); }} hitSlop={8}><Text style={{ color: C.accent }}>↺ Tuzatishlarni qaytarish</Text></Pressable>}
      </View>

      {asking && !rest && <AskRest left={r3(shown - q)} unit={b.unit} busy={busy} onLater={() => save('later')} onAll={() => { setRest('done'); setAsking(false); }} />}

      {q > 0 && showGaps && gaps.map((g) => {
        const few = g.d < 0;
        const mode = how[g.r.id] ?? (losses[g.r.id]?.charge ? 'loss' : few ? null : 'typo');
        const l = losses[g.r.id] ?? {};
        const setLoss = (x) => setLosses((v) => ({ ...v, [g.r.id]: x }));
        return (
          <View key={g.r.id} style={[s.card, { gap: 10, borderWidth: 2, borderColor: settled(g) ? C.ok : C.err }]}>
            <Text style={[s.text, { fontWeight: '800' }]}>{g.p.name} {fmtQty(g.p.qty)} → {g.r.final ? 'omborda' : g.r.name} {fmtQty(g.r.qty)}: {fmtQty(Math.abs(g.d))} ta {few ? 'kam' : "ko'p"}</Text>
            {few && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                <Chip label="Noto'g'ri yozilgan" on={mode === 'typo'} onPress={() => { setLoss({}); setHow((h) => ({ ...h, [g.r.id]: 'typo' })); }} />
                <Chip label="Haqiqatda yo'qolgan" on={mode === 'loss'} onPress={() => setHow((h) => ({ ...h, [g.r.id]: 'loss' }))} />
              </View>
            )}
            {mode === 'typo' && (
              <View style={{ gap: 6 }}>
                <Text style={s.muted}>Qaysi son to'g'ri?</Text>
                <Btn kind="ghost" title={`${fmtQty(g.r.qty)} to'g'ri (${g.p.name} xato yozgan)`} onPress={() => fix(g.p.id, g.r.qty)} />
                <Btn kind="ghost" title={`${fmtQty(g.p.qty)} to'g'ri (${g.r.final ? 'men xato sanadim' : `${g.r.name} xato yozgan`})`} onPress={() => fix(g.r.id, g.p.qty)} />
              </View>
            )}
            {mode === 'loss' && (
              <View style={{ gap: 6 }}>
                <Text style={s.muted}>Zarar nimaga yozilsin?</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {CHARGE.map(([k, t]) => <Chip key={k} label={t} on={l.charge === k} onPress={() => setLoss({ charge: k })} />)}
                </View>
                {l.charge === 'staff' && (
                  <>
                    <Text style={l.userId ? s.muted : s.err}>Kimning hisobiga?</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {staff.map((u) => <Chip key={u.id} label={u.name} on={l.userId === u.id} onPress={() => setLoss({ charge: 'staff', userId: u.id })} />)}
                    </View>
                  </>
                )}
              </View>
            )}
          </View>
        );
      })}

      {correct && <TextInput style={s.input} value={note} onChangeText={setNote} placeholder="Tuzatish sababi" placeholderTextColor={C.placeholder} />}
      {!(asking && !rest) && (
        <>
          {showGaps && open.length > 0 && q > 0 && <Text style={{ color: C.err }}>Avval {open.length} ta farqni hal qiling</Text>}
          <Btn title={busy ? '...' : correct ? 'Tuzatishni saqlash' : 'Qabul qilish'} onPress={() => save()}
            disabled={busy || !(q > 0) || (showGaps && open.length > 0) || (correct && (!note.trim() || !changed))} />
        </>
      )}
    </>
  );
}
