import { useState } from 'react';
import { randomUUID } from 'expo-crypto';
import { Pressable, RefreshControl, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import * as api from '../api';
import { useBack } from '../back';
import { confirmAction } from '../dialog';
import { Chip, Err, Header, Keypad, Pill, READABLE, SearchBar, SectionTitle, Tile, addDays, fmtDT, fmtDay, fmtMoney, todayLocal, useLoad } from '../components';
import { C, fmtQty, s } from '../ui';

// Moliya for a balances right (Ruxsatlar 7.8–7.11), as on the panel's Balanslar pages:
// each open group (Xonadonlar, Ta'minotchilar, Mijozlar, Agentlar, Xodimlar) with its
// totals and everyone's balance (+ they owe us, − we owe them); a household opens its
// history (milk taken, payments, corrections). "Kirim-chiqim" shows every cashbox's
// movements of a day — amounts only, no cashbox balances. With 1.5 (payments.create) each
// household has "To'lov": only the sum — the household is chosen and the money leaves the
// Asosiy kassa in cash (the same payment as the panel's / a collector's).

const ROLES = [
  ['household', 'Xonadonlar', 'debts.view'],
  ['vendor', "Ta'minotchilar", 'balances.vendors'],
  ['person', 'Mijozlar', 'balances.customers'],
  ['agent', 'Agentlar', 'balances.customers'],
  ['staff', 'Xodimlar', 'balances.staff'],
];
const myRoles = () => ROLES.filter(([, , p]) => api.can(p));
export const canBalances = () => myRoles().length > 0;
// the day's movements of every cashbox: a balances right (finance rights see them in Kassa)
export const canCashDay = () => canBalances() && !api.can('finance.view');

const signed = (n) => `${n < 0 ? '−' : n > 0 ? '+' : ''}${fmtMoney(Math.abs(n))}`;
const tone = (n) => (n > 0.004 ? C.ok : n < -0.004 ? C.err : C.text);
const FILTERS = [['', 'Hammasi'], ['debt', 'Bizga qarzlar'], ['credit', 'Biz qarzmiz'], ['zero', 'Nol']];
const pass = (r, f) => (f === 'debt' ? r.balance > 0.004 : f === 'credit' ? r.balance < -0.004 : f === 'zero' ? Math.abs(r.balance) < 0.005 : true);

export function Balances({ tick }) {
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const roles = myRoles();
  const [role, setRole] = useState(roles[0]?.[0] ?? 'household');
  const [q, setQ] = useState('');
  const [f, setF] = useState('');
  const [house, setHouse] = useState(null); // a household id
  const [payFor, setPayFor] = useState(null); // a household row
  const [msg, setMsg] = useState('');
  const { data: d, err, busy, load } = useLoad(() => api.finApi('GET', `/balances/role/${role}`), [tick, role]);
  const canPay = role === 'household' && api.can('payments.create');
  if (payFor) return <HouseholdPay h={payFor} onBack={() => setPayFor(null)} onDone={(m) => { setPayFor(null); setMsg(m); load(); }} />;
  if (house) return <HouseholdHistory id={house} onBack={() => { setHouse(null); load(); }} />;
  const needle = q.trim().toLowerCase();
  const rows = (d?.rows ?? []).filter((r) => pass(r, f) && (!needle || `${r.name} ${r.phone ?? ''}`.toLowerCase().includes(needle)));
  const t = d?.totals;
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 10, ...READABLE }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      {roles.length > 1 && (
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {roles.map(([k, label]) => <Chip key={k} label={label} on={role === k} onPress={() => { setRole(k); setF(''); }} />)}
        </View>
      )}
      <Err err={err} />
      {!!msg && <Pressable onPress={() => setMsg('')} style={[s.card, { padding: 12, borderColor: C.ok, backgroundColor: C.okSoft ?? C.card }]}><Text style={[s.text, { color: C.ok, fontWeight: '600' }]}>{msg}</Text></Pressable>}
      {/* the totals in one short row, so the list itself shows at once */}
      {!!t && (
        <View style={[s.card, { flexDirection: 'row', padding: 12, gap: 8 }]}>
          {[['Qarzdorlik', t.theyOwe, `${t.debtors} ta`, C.ok], ['Haqdorlik', t.weOwe, `${t.creditors} ta`, C.err], ['Balans', null, '+ bizga, − biz', tone(t.net)]].map(([k, v, sub, col]) => (
            <View key={k} style={{ flex: 1, gap: 1 }}>
              <Text style={s.label} numberOfLines={1}>{k}</Text>
              <Text style={{ fontSize: wide ? 22 : 17, fontWeight: '800', color: col }} adjustsFontSizeToFit numberOfLines={1}>{v == null ? signed(t.net) : fmtMoney(v)}</Text>
              <Text style={{ fontSize: 12, color: C.muted }} numberOfLines={1}>{sub}</Text>
            </View>
          ))}
        </View>
      )}
      <SearchBar value={q} onChange={setQ} />
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        {FILTERS.map(([k, label]) => <Chip key={k} label={label} on={f === k} onPress={() => setF(k)} />)}
      </View>
      <SectionTitle title={`${roles.find(([k]) => k === role)?.[1] ?? ''} · ${rows.length}`} />
      {rows.map((r) => (
        <Pressable key={r.id} disabled={role !== 'household'} onPress={() => setHouse(r.id)}
          style={({ pressed }) => [s.card, { padding: 12, gap: 3, opacity: r.active === false ? 0.55 : 1 }, pressed && { opacity: 0.6 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={[s.text, { flex: 1, fontWeight: '600' }]} numberOfLines={1}>{r.name}</Text>
            <Text style={{ fontSize: 18, fontWeight: '700', color: tone(r.balance) }}>{signed(r.balance)}</Text>
          </View>
          {!!r.phone && <Text style={s.muted}>{r.phone}</Text>}
          {role === 'household' && (
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
              <Text style={[s.muted, { flex: 1 }]}>Olingan {fmtMoney(r.purchased)} · To'langan {fmtMoney(r.paid)}{r.last_payment ? ` · oxirgi to'lov ${fmtDT(r.last_payment)}` : ''}</Text>
              {canPay && r.active !== false && (
                <Pressable onPress={() => setPayFor(r)} hitSlop={6} style={({ pressed }) => [{ paddingHorizontal: 16, paddingVertical: 8, borderRadius: 10, backgroundColor: C.accent }, pressed && { opacity: 0.7 }]}>
                  <Text style={{ color: C.accentText, fontWeight: '700' }}>To'lov</Text>
                </Pressable>
              )}
            </View>
          )}
        </Pressable>
      ))}
      {d && !rows.length && <Text style={[s.muted, { padding: 8 }]}>Topilmadi</Text>}
    </ScrollView>
  );
}

// To'lov to one household: only the sum. Cash from the Asosiy kassa (the server books a
// household payment with no cashbox chosen there); a re-send is the same payment.
function HouseholdPay({ h, onBack, onDone }) {
  useBack(onBack);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [uuid] = useState(() => randomUUID());
  const value = Number(amount);
  const save = () => {
    if (!(value > 0) || busy) return;
    confirmAction('payment', "To'lovni tasdiqlang", `${h.name}
${fmtMoney(value)} so'm · Asosiy kassa, naqd`, 'Ha, saqlash', async () => {
      setBusy(true); setErr('');
      try {
        const r = await api.send('POST', '/api/admin/payments', { uuid, supplierId: h.id, amount: value, method: 'cash' }, `To'lov: ${h.name} — ${fmtMoney(value)} so'm`);
        if (r.queued) { onDone(`To'lov navbatga qo'yildi: ${h.name} — internet chiqqanda o'zi yuboriladi (⏳)`); return; }
        onDone(`To'lov saqlandi: ${h.name} — ${fmtMoney(value)} so'm ✓`);
      } catch (e) { setErr(e.message); } finally { setBusy(false); }
    });
  };
  return (
    <View style={{ flex: 1 }}>
      <Header title="Xonadonga to'lov" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 10, ...READABLE }}>
        <View style={[s.card, { padding: 14, gap: 2 }]}>
          <Text style={[s.text, { fontWeight: '700', fontSize: 17 }]}>{h.name}</Text>
          <Text style={{ color: tone(h.balance), fontWeight: '600' }}>{h.balance < -0.004 ? `Biz qarzmiz: ${fmtMoney(-h.balance)} so'm` : h.balance > 0.004 ? `Bizga qarz: ${fmtMoney(h.balance)} so'm` : "Balans: 0"}</Text>
          <Text style={s.muted}>Kassa: Asosiy kassa · Naqd</Text>
        </View>
        <View style={[s.card, { alignItems: 'flex-end', paddingVertical: 18 }]}>
          <Text style={{ fontSize: 44, fontWeight: '700', color: amount ? C.text : C.line }} adjustsFontSizeToFit numberOfLines={1}>
            {fmtMoney(value || 0)} <Text style={{ fontSize: 22, color: C.muted }}>so'm</Text>
          </Text>
        </View>
        <Err err={err} />
        <Keypad value={amount} onChange={setAmount} onSubmit={save} onCancel={onBack} decimals={0} maxDigits={11} />
        <Pressable style={[s.btn, { paddingVertical: 20 }, (!(value > 0) || busy) && { opacity: 0.4 }]} onPress={save} disabled={!(value > 0) || busy}>
          <Text style={s.btnText}>{busy ? 'Saqlanmoqda...' : 'Saqlash'}</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

// One household: its balance and history (newest first), with the running balance.
function HouseholdHistory({ id, onBack }) {
  useBack(onBack);
  const { data: h, err, busy, load } = useLoad(() => api.finApi('GET', `/balances/household/${id}`), [id]);
  // the ledger counts + as "we owe them"; shown as on the list (− = we owe)
  const bal = h ? -h.balance : 0;
  return (
    <View style={{ flex: 1 }}>
      <Header title={h?.name ?? 'Xonadon'} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 10, ...READABLE }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
        <Err err={err} />
        {!!h && (
          <View style={[s.card, { padding: 16, gap: 2 }]}>
            <Text style={s.muted}>{bal < -0.004 ? 'Biz qarzmiz (haqdorlik)' : bal > 0.004 ? 'Bizga qarz (qarzdorlik)' : 'Balans'}</Text>
            <Text style={{ fontSize: 30, fontWeight: '800', color: tone(bal) }}>{fmtMoney(Math.abs(bal))} <Text style={{ fontSize: 15, fontWeight: '500' }}>so'm</Text></Text>
            {!!h.phone && <Text style={s.muted}>{h.phone}</Text>}
            {h.buys && (
              <Text style={s.muted}>
                Sut bo'yicha: {h.milk_balance > 0 ? `biz qarzmiz ${fmtMoney(h.milk_balance)}` : h.milk_balance < 0 ? `bizga qarz ${fmtMoney(-h.milk_balance)}` : '0'}
                {' · '}Mahsulot bo'yicha: {h.buyer_balance > 0 ? `bizga qarz ${fmtMoney(h.buyer_balance)}` : h.buyer_balance < 0 ? `biz qarzmiz ${fmtMoney(-h.buyer_balance)}` : '0'}
              </Text>
            )}
          </View>
        )}
        <SectionTitle title={h?.buys ? "Qarzlar, to'lovlar va sotuvlar tarixi" : "Qarzlar va to'lovlar tarixi"} />
        {(h?.entries ?? []).map((e) => {
          const voided = !!e.voided_at;
          // what they bought from us at the till: shown like a payment (a sale on credit lowers what we owe)
          if (e.kind === 'sale' || e.kind === 'return') {
            // payments: { cash: 10000, card: ..., debt: ... } as the till wrote them
            const paid = Object.entries(e.payments ?? {}).filter(([m, a]) => m !== 'debt' && Number(a) > 0).map(([method, amount]) => ({ method, amount: Number(amount) }));
            return (
              <View key={`${e.kind}-${e.id}`} style={[s.card, { padding: 12, gap: 3, opacity: voided ? 0.5 : 1 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={[s.text, { flex: 1, fontWeight: '600', textDecorationLine: voided ? 'line-through' : 'none' }]} numberOfLines={2}>
                    {e.kind === 'sale' ? `Mahsulot sotildi ${e.label}` : `Mahsulot qaytarildi ${e.label}`}
                  </Text>
                  <Text style={{ fontSize: 17, fontWeight: '700', color: e.kind === 'sale' ? C.ok : C.text }}>{fmtMoney(e.total)}</Text>
                </View>
                {e.lines.map((l, k) => <Text key={k} style={s.muted}>{l.product}: {fmtQty(l.qty)} {l.unit ?? ''} × {fmtMoney(l.price)} = {fmtMoney(l.sum)}</Text>)}
                <Text style={s.muted}>
                  {e.kind === 'sale'
                    ? (e.debt > 0 ? `Hisobdan: ${fmtMoney(e.debt)}` : '') + (paid.length ? `${e.debt > 0 ? ' · ' : ''}To'landi: ${paid.map((x) => `${x.method === 'cash' ? 'Naqd' : x.method === 'card' ? 'Karta' : x.method} ${fmtMoney(x.amount)}`).join(', ')}` : '')
                    : e.debt > 0 ? `Hisobga qaytdi: ${fmtMoney(e.debt)}` : 'Pul qaytarildi'}
                </Text>
                <Text style={s.muted}>{fmtDT(e.at)}{e.by_name ? ` · ${e.by_name}` : ''}</Text>
                {voided ? <Pill text={`Bekor qilingan${e.void_reason ? `: ${e.void_reason}` : ''}`} tone="err" />
                  : <Text style={s.muted}>Qoldiq: {e.balance > 0 ? `biz qarzmiz ${fmtMoney(e.balance)}` : e.balance < 0 ? `bizga qarz ${fmtMoney(-e.balance)}` : '0'}</Text>}
              </View>
            );
          }
          if (e.kind === 'party') {
            return (
              <View key={`${e.kind}-${e.id}`} style={[s.card, { padding: 12, gap: 3 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={[s.text, { flex: 1, fontWeight: '600' }]} numberOfLines={2}>{e.title}{e.number ? ` №${e.number}` : ''} (mijoz sifatida)</Text>
                  <Text style={{ fontSize: 17, fontWeight: '700', color: e.owes_more ? C.ok : C.text }}>{fmtMoney(e.amount)}</Text>
                </View>
                <Text style={s.muted}>{fmtDT(e.at)}</Text>
                <Text style={s.muted}>Qoldiq: {e.balance > 0 ? `biz qarzmiz ${fmtMoney(e.balance)}` : e.balance < 0 ? `bizga qarz ${fmtMoney(-e.balance)}` : '0'}</Text>
              </View>
            );
          }
          const title = e.kind === 'pickup' ? `Sut olindi: ${fmtQty(e.quantity)} ${e.unit ?? ''} × ${fmtMoney(e.price)}`
            : e.kind === 'payment' ? `To'lov${e.number ? ` №${e.number}` : ''}${e.method ? ` · ${e.method === 'cash' ? 'Naqd' : e.method === 'card' ? 'Karta' : e.method}` : ''}`
              : 'Balans tahrirlandi';
          // milk taken and an upward correction raise what we owe; a payment lowers it
          const up = e.kind === 'payment' ? -e.amount : e.amount;
          return (
            <View key={`${e.kind}-${e.id}`} style={[s.card, { padding: 12, gap: 3, opacity: voided ? 0.5 : 1 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={[s.text, { flex: 1, fontWeight: '600', textDecorationLine: voided ? 'line-through' : 'none' }]} numberOfLines={2}>{title}</Text>
                <Text style={{ fontSize: 17, fontWeight: '700', color: e.kind === 'payment' ? C.ok : C.text }}>{fmtMoney(Math.abs(up))}</Text>
              </View>
              <Text style={s.muted}>{fmtDT(e.at)}{e.by_name ? ` · ${e.by_name}` : ''}{e.shift_number ? ` · smena ${e.shift_number}` : ''}</Text>
              {voided ? <Pill text={`Bekor qilingan${e.void_reason ? `: ${e.void_reason}` : ''}`} tone="err" />
                : <Text style={s.muted}>Qoldiq: {e.balance > 0 ? `biz qarzmiz ${fmtMoney(e.balance)}` : e.balance < 0 ? `bizga qarz ${fmtMoney(-e.balance)}` : '0'}</Text>}
              {!!e.note && <Text style={s.muted}>{e.note}</Text>}
            </View>
          );
        })}
        {h && !h.entries.length && <Text style={[s.muted, { padding: 8 }]}>Hali yozuv yo'q</Text>}
      </ScrollView>
    </View>
  );
}

const DIR = { in: ['Kirim', 'ok'], out: ['Chiqim', 'err'] };
// Every cashbox's money movements of one day: totals and the list (no cashbox balances).
export function CashDay({ tick }) {
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const [day, setDay] = useState(todayLocal());
  const [dir, setDir] = useState('');
  const { data: d, err, busy, load } = useLoad(() => api.finApi('GET', `/cash/day?day=${day}`), [tick, day]);
  const list = (d?.list ?? []).filter((r) => !dir || r.dir === dir);
  const isToday = day === todayLocal();
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 10, ...READABLE }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Chip label="‹" on={false} onPress={() => setDay(addDays(day, -1))} />
        <Text style={[s.text, { flex: 1, textAlign: 'center', fontWeight: '700' }]}>{isToday ? 'Bugun' : fmtDay(day)}</Text>
        <Chip label="›" on={false} onPress={() => !isToday && setDay(addDays(day, 1))} />
      </View>
      <Err err={err} />
      {!!d && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Tile label="Kirim" value={fmtMoney(d.totals.in)} sub={`${d.list.filter((r) => r.dir === 'in' && !r.cancelled).length} ta`} wide={!wide} />
          <Tile label="Chiqim" value={fmtMoney(d.totals.out)} sub={`${d.list.filter((r) => r.dir === 'out' && !r.cancelled).length} ta`} wide={!wide} />
        </View>
      )}
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        {[['', 'Hammasi'], ['in', 'Kirim'], ['out', 'Chiqim']].map(([k, t]) => <Chip key={k} label={t} on={dir === k} onPress={() => setDir(k)} />)}
      </View>
      {list.map((r) => (
        <View key={`${r.key}-${r.cashbox_id}-${r.method}`} style={[s.card, { padding: 12, gap: 4, opacity: r.cancelled ? 0.5 : 1 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Pill text={DIR[r.dir]?.[0] ?? r.dir} tone={DIR[r.dir]?.[1] ?? 'muted'} />
            <Text style={[s.text, { flex: 1, fontWeight: '600', textDecorationLine: r.cancelled ? 'line-through' : 'none' }]} numberOfLines={1}>{r.type}</Text>
            <Text style={{ fontSize: 18, fontWeight: '700', color: r.dir === 'in' ? C.ok : C.err }}>{r.dir === 'in' ? '+' : '−'}{fmtMoney(r.amount)}</Text>
          </View>
          {!!r.party && <Text style={s.text} numberOfLines={1}>{r.party}{r.role_label ? <Text style={s.muted}>  ({r.role_label})</Text> : null}</Text>}
          <Text style={s.muted}>{r.method} · {r.cashbox} · {fmtDT(r.at)} · {r.label}{r.by ? ` · ${String(r.by).replace(/^user:/, '')}` : ''}</Text>
          {!!r.note && <Text style={s.muted}>{r.note}</Text>}
        </View>
      ))}
      {d && !list.length && <Text style={[s.muted, { padding: 8 }]}>Bu kunda harakat yo'q</Text>}
    </ScrollView>
  );
}
