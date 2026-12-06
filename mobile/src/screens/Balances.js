import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import * as api from '../api';
import { useBack } from '../back';
import { Chip, Err, Header, Pill, READABLE, SearchBar, SectionTitle, Tile, addDays, fmtDT, fmtDay, fmtMoney, todayLocal, useLoad } from '../components';
import { C, fmtQty, s } from '../ui';

// Moliya for a balances right (Ruxsatlar 7.8–7.11), as on the panel's Balanslar pages:
// each open group (Xonadonlar, Ta'minotchilar, Mijozlar, Agentlar, Xodimlar) with its
// totals and everyone's balance (+ they owe us, − we owe them); a household opens its
// history (milk taken, payments, corrections). "Kirim-chiqim" shows every cashbox's
// movements of a day — amounts only, no cashbox balances.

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
  const { data: d, err, busy, load } = useLoad(() => api.finApi('GET', `/balances/role/${role}`), [tick, role]);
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
      {!!t && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Tile label="Bizga qarz (qarzdorlik)" value={fmtMoney(t.theyOwe)} sub={`${t.debtors} ta`} wide={!wide} />
          <Tile label="Biz qarzmiz (haqdorlik)" value={fmtMoney(t.weOwe)} sub={`${t.creditors} ta`} wide={!wide} />
          <Tile label="Umumiy balans" value={signed(t.net)} sub="+ bizga qarz, − biz qarzmiz" wide={!wide} />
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
            <Text style={s.muted}>Olingan {fmtMoney(r.purchased)} · To'langan {fmtMoney(r.paid)}{r.last_payment ? ` · oxirgi to'lov ${fmtDT(r.last_payment)}` : ''}</Text>
          )}
        </Pressable>
      ))}
      {d && !rows.length && <Text style={[s.muted, { padding: 8 }]}>Topilmadi</Text>}
    </ScrollView>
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
          </View>
        )}
        <SectionTitle title="Qarzlar va to'lovlar tarixi" />
        {(h?.entries ?? []).map((e) => {
          const voided = !!e.voided_at;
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
