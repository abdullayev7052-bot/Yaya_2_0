import { useState } from 'react';
import { RefreshControl, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import * as api from '../api';
import { Chip, Err, READABLE, SectionTitle, Tile, addDays, fmtDT, fmtDay, fmtMoney, todayLocal, useLoad } from '../components';
import { C, s } from '../ui';

// "Agent kassasi" for the leader: the profit every agent has taken out of their own cashbox and
// has not taken yet, and all the movements of those cashboxes by day (shops' cash, cash handed
// over, expenses, the profit taken as a minus). The panel's two tabs of Savdo hisobotlari.
export const canAgentMoney = () => ['sales.manage', 'sales.cash', 'reports.view', 'sales.view', 'sales.load'].some((p) => api.can(p));
const signed = (n) => `${n < 0 ? '−' : n > 0 ? '+' : ''}${fmtMoney(Math.abs(n))}`;

export function AgentMoney({ tick }) {
  const wide = useWindowDimensions().width >= 760;
  const [day, setDay] = useState(todayLocal());
  const [agent, setAgent] = useState(null);
  const q = `from=${day}&to=${day}${agent ? `&agentId=${agent}` : ''}`;
  const { data: p, err, busy, load } = useLoad(() => api.cachedGet(`/api/erp/sales/reports/agent-profit?from=${day}&to=${day}`), [tick, day]);
  const { data: m, err: err2, load: load2 } = useLoad(() => api.cachedGet(`/api/erp/sales/reports/agent-cash?${q}`), [tick, day, agent]);
  const isToday = day === todayLocal();
  const agents = (p?.agents ?? []).filter((a) => !agent || a.id === agent);
  const sum = (k) => agents.reduce((a, x) => a + x[k], 0);
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 10, ...READABLE }} refreshControl={<RefreshControl refreshing={busy} onRefresh={() => { load(); load2(); }} />}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Chip label="‹" on={false} onPress={() => setDay(addDays(day, -1))} />
        <Text style={[s.text, { flex: 1, textAlign: 'center', fontWeight: '700' }]}>{isToday ? 'Bugun' : fmtDay(day)}</Text>
        <Chip label="›" on={false} onPress={() => !isToday && setDay(addDays(day, 1))} />
      </View>
      {(p?.agents.length ?? 0) > 1 && (
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {[{ id: null, name: 'Hammasi' }, ...p.agents].map((a) => <Chip key={a.id ?? 0} label={a.name} on={agent === a.id} onPress={() => setAgent(a.id)} />)}
        </View>
      )}
      <Err err={err || err2} />
      {!!p && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Tile label="Shu paytgacha olingan foyda" value={fmtMoney(sum('taken_all'))} sub={`shu kuni ${fmtMoney(sum('taken'))}`} wide={!wide} />
          <Tile label="Hali olinmagan foyda" value={signed(sum('left')).replace('+', '')} sub={`shu kuni topilgan ${fmtMoney(sum('earned'))}`} wide={!wide} />
        </View>
      )}
      {agents.length > 0 && <SectionTitle title="Agentlar" />}
      {agents.map((a) => (
        <View key={a.id} style={[s.card, { padding: 12, gap: 3 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={[s.text, { flex: 1, fontWeight: '600' }]} numberOfLines={1}>{a.name}</Text>
            <Text style={{ fontSize: 18, fontWeight: '700', color: C.text }}>{fmtMoney(a.cash)}</Text>
          </View>
          <Text style={s.muted}>Kassasida (hozir). Olgan foydasi {fmtMoney(a.taken_all)} · olinmagan {signed(a.left).replace('+', '')}</Text>
        </View>
      ))}
      {p && !agents.length && <Text style={[s.muted, { padding: 8 }]}>Agent yo'q</Text>}
      {!!m && <SectionTitle title={`Agent kassasi harakatlari · ${m.rows.length}`} />}
      {(m?.rows ?? []).map((r) => (
        <View key={r.id} style={[s.card, { padding: 12, gap: 3 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={[s.text, { flex: 1, fontWeight: '600' }]} numberOfLines={1}>{r.label}</Text>
            <Text style={{ fontSize: 18, fontWeight: '700', color: r.amount > 0 ? C.ok : C.err }}>{signed(r.amount)}</Text>
          </View>
          <Text style={s.muted}>{r.agent} · {fmtDT(r.at)}{r.note ? ` · ${r.note}` : ''}</Text>
        </View>
      ))}
      {m && !m.rows.length && <Text style={[s.muted, { padding: 8 }]}>Bu kunda harakat yo'q</Text>}
    </ScrollView>
  );
}
