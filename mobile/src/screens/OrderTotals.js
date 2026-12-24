import { useState } from 'react';
import { RefreshControl, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import * as api from '../api';
import { CalendarModal, Chip, Err, Photo, READABLE, addDays, fmtDay, todayLocal, useLoad } from '../components';
import { AgentPick } from './AgentWork';
import { C, fmtQty, s } from '../ui';

// "Buyurtmalar" (2026-12-24): how much of each product is ordered for the chosen days, from every
// agent or one of them. Never whose shop, no sums. The days are the delivery days, or the days the
// goods must be made (earlier by the panel's setting). "Ombor" adds what the warehouse has now.
export const canOrderTotals = () => api.can('sales.totals');
const seesStock = () => api.canAny('stock.view_all', 'stock.view', 'stock.manage');
const span = (r) => (r.from === r.to ? fmtDay(r.from) : `${fmtDay(r.from)} – ${fmtDay(r.to)}`);

export function OrderTotals({ tick }) {
  const wide = useWindowDimensions().width >= 760;
  const today = todayLocal();
  const DAYS = [['today', 'Bugun', 0, 0], ['next', 'Ertaga', 1, 1], ['d3', 'Keyingi 3 kun', 1, 3], ['d7', 'Keyingi 7 kun', 1, 7]];
  const [pick, setPick] = useState('today'); // one of DAYS or { from, to }
  const [by, setBy] = useState('delivery');
  const [agent, setAgent] = useState(null);
  const [stock, setStock] = useState(false);
  const [cal, setCal] = useState(false);
  const d = DAYS.find((x) => x[0] === pick);
  const { from, to } = d ? { from: addDays(today, d[2]), to: addDays(today, d[3]) } : pick;
  const { data, err, busy, load } = useLoad(() => api.erp('GET', `/sales/orders/summary?${new URLSearchParams({ from, to, by, ...(agent ? { agentId: agent } : {}) })}`), [tick, from, to, by, agent]);
  const rows = data?.rows ?? [];
  const num = { width: wide ? 130 : 84, textAlign: 'right' };
  const row = { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9, borderTopWidth: 1, borderColor: C.line };
  const made = by === 'production';
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...READABLE }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      <Err err={err} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        {DAYS.map(([k, t]) => <Chip key={k} label={t} on={pick === k} onPress={() => setPick(k)} />)}
        <Chip label={d ? 'Sanani tanlash' : span(pick)} on={!d} onPress={() => setCal(true)} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <Chip label="Yetkazish sanasi" on={!made} onPress={() => setBy('delivery')} />
        <Chip label="Ishlab chiqarish sanasi" on={made} onPress={() => setBy('production')} />
        {seesStock() && <Chip label={stock ? '✓ Ombor' : 'Ombor'} on={stock} onPress={() => setStock(!stock)} />}
        <View style={{ flex: 1 }} />
        <AgentPick value={agent} items={(data?.agents ?? []).map((a) => [a.id, a.name, a.orders])} total={data?.total_orders} onPick={setAgent} />
      </View>
      {!!data && (
        <View style={s.card}>
          <Text style={s.h2}>{made ? 'Ishlab chiqariladi' : 'Yetkaziladi'}: {span({ from, to })}</Text>
          <Text style={[s.muted, { paddingBottom: 10 }]}>{[`${data.orders} ta buyurtma`, made && `do'konlarga ${span(data.delivery)} kuni yetkaziladi`].filter(Boolean).join(' · ')}</Text>
          {rows.length > 0 && (
            <View style={{ flexDirection: 'row', gap: 12, paddingBottom: 6 }}>
              <Text style={[s.muted, { flex: 1 }]}>Mahsulot</Text><Text style={[s.muted, num]}>Buyurtma</Text>{stock && <Text style={[s.muted, num]}>Omborda</Text>}
            </View>
          )}
          {rows.map((r) => (
            <View key={r.product_id} style={row}>
              <Photo photo={r.photo} size={40} radius={10}><Text style={{ fontSize: 16, fontWeight: '800', color: C.accent }}>{r.product.slice(0, 1).toUpperCase()}</Text></Photo>
              <Text style={[s.text, { flex: 1, fontWeight: '600' }]}>{r.product}</Text>
              <Text style={[s.text, num, { fontSize: 20, fontWeight: '800' }]}>{fmtQty(r.qty)} <Text style={s.muted}>{r.unit}</Text></Text>
              {stock && <Text style={[s.text, num, { fontSize: 20, fontWeight: '600' }]}>{r.stock == null ? '—' : fmtQty(r.stock)}</Text>}
            </View>
          ))}
          {!rows.length && <Text style={[s.muted, { paddingVertical: 10 }]}>Bu kunlarga buyurtma yo'q.</Text>}
        </View>
      )}
      <CalendarModal ahead visible={cal} from={from} to={to} onClose={() => setCal(false)} onApply={setPick} />
    </ScrollView>
  );
}
