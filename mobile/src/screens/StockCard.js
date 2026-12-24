import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import * as api from '../api';
import { CalendarModal, Chip, Err, Header, READABLE, addDays, fmtDT, fmtDay, todayLocal, useLoad } from '../components';
import { C, fmtQty, s } from '../ui';

// A product of Umumiy qoldiq in full (2026-12-24): how many are free and how many are kept (Band)
// and for which agent; below, its history — what came in (+), what went out (−) and what was left.
// A row opens the reason: which partiya, whose return, sold to whom... No sums.
// item: { productId, name, part: 'good' | 'expired', warehouseId? }
const DAYS = [[3, '3 kun'], [7, '7 kun'], [30, '30 kun']];

export function StockCard({ item, onBack }) {
  const wide = useWindowDimensions().width >= 760;
  const today = todayLocal();
  const [pick, setPick] = useState(3); // the last n days or { from, to }
  const [cal, setCal] = useState(false);
  const [open, setOpen] = useState(null);
  const [side, setSide] = useState('all'); // all | in | out
  const { from, to } = typeof pick === 'number' ? { from: addDays(today, 1 - pick), to: today } : pick;
  const { data: x, err, busy, load } = useLoad(() => api.erp('GET', `/stock/product/${item.productId}?${new URLSearchParams({ from, to, part: item.part, ...(item.warehouseId ? { warehouseId: item.warehouseId } : {}) })}`), [item.productId, item.part, from, to]);
  const unit = x?.product.unit ?? '';
  const rows = (x?.rows ?? []).filter((r) => side === 'all' || (side === 'in' ? r.qty > 0 : r.qty < 0));
  const Box = ({ label, value, tone }) => (
    <View style={{ flexGrow: 1, flexBasis: 110, backgroundColor: tone ? C[`${tone}Soft`] : C.bg, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, gap: 2 }}>
      <Text style={[s.muted, tone && { color: C[tone] }]}>{label}</Text>
      <Text style={{ fontSize: 24, fontWeight: '800', color: tone ? C[tone] : C.text }}>{value}</Text>
    </View>
  );
  const line = { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderTopWidth: 1, borderColor: C.line };
  return (
    <View style={{ flex: 1 }}>
      <Header title={`${item.name}${item.part === 'expired' ? " (muddati o'tgan)" : ''}`} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...READABLE }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
        <Err err={err} />
        {!!x && (
          <View style={[s.card, { gap: 10 }]}>
            <Text style={s.h2}>Hozir: {fmtQty(x.qty)} {unit}</Text>
            {item.part !== 'expired' && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                <Box label="Yangi (bo'sh)" value={fmtQty(Math.max(0, x.qty - x.band))} tone="ok" />
                <Box label="Band" value={fmtQty(x.band)} tone={x.band > 0 ? 'accent' : null} />
                {x.reserved > 0 && <Box label="Ochiq partiyalarda" value={fmtQty(x.reserved)} tone="warn" />}
              </View>
            )}
            {x.band_for.length > 0 && (
              <View>
                <Text style={[s.text, { fontWeight: '700', paddingBottom: 4 }]}>Band kimga saqlangan</Text>
                {x.band_for.map((b, i) => (
                  <View key={i} style={line}>
                    <View style={{ flex: 1 }}>
                      <Text style={[s.text, { fontWeight: '600' }]}>{b.agent}</Text>
                      <Text style={s.muted}>{b.kind === 'load' ? `Yuklama Y-${b.number}: agent qabul qilishini kutmoqda` : `${b.orders} ta tasdiqlangan buyurtma, ${fmtDay(b.day)} ga`}</Text>
                    </View>
                    <Text style={[s.text, { fontWeight: '800', fontSize: 18 }]}>{fmtQty(b.qty)}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <Text style={[s.h2, { marginRight: 6 }]}>Tarixi</Text>
          {DAYS.map(([n, t]) => <Chip key={n} label={t} on={pick === n} onPress={() => setPick(n)} />)}
          <Chip label={typeof pick === 'number' ? 'Sanani tanlash' : `${fmtDay(from)} – ${fmtDay(to)}`} on={typeof pick !== 'number'} onPress={() => setCal(true)} />
        </View>
        {!!x && (
          <View style={s.card}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingBottom: 12 }}>
              <Box label={`${fmtDay(x.from)} boshida`} value={fmtQty(x.before)} />
              <Box label="Kirdi" value={`+${fmtQty(x.in)}`} tone="ok" />
              <Box label="Chiqdi" value={`−${fmtQty(x.out)}`} tone="err" />
              <Box label={x.to === today ? 'Hozir' : `${fmtDay(x.to)} oxirida`} value={fmtQty(x.after)} />
            </View>
            <View style={{ flexDirection: 'row', gap: 8, paddingBottom: 10 }}>{[['all', 'Hammasi'], ['in', 'Kirim'], ['out', 'Chiqim']].map(([k, t]) => <Chip key={k} label={t} on={side === k} onPress={() => setSide(k)} />)}</View>
            {rows.map((r) => (
              <Pressable key={r.key} onPress={() => setOpen(open === r.key ? null : r.key)} style={({ pressed }) => [{ borderTopWidth: 1, borderColor: C.line, paddingVertical: 10, gap: 8 }, pressed && { opacity: 0.6 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Text style={{ width: wide ? 110 : 76, fontSize: 19, fontWeight: '800', color: r.qty > 0 ? C.ok : C.err }}>{r.qty > 0 ? '+' : '−'}{fmtQty(Math.abs(r.qty))}</Text>
                  <View style={{ flex: 1, gap: 1 }}>
                    <Text style={[s.text, { fontWeight: '600' }]}>{r.title}{r.who ? `: ${r.who}` : ''}</Text>
                    <Text style={s.muted}>{fmtDT(r.at)}{r.cancelled ? ' · keyin bekor qilingan' : ''}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}><Text style={{ fontSize: 13, color: C.muted }}>qoldi</Text><Text style={[s.text, { fontWeight: '700' }]}>{fmtQty(r.left)}</Text></View>
                  <Text style={{ fontSize: 16, color: C.muted }}>{open === r.key ? '▴' : '▾'}</Text>
                </View>
                {open === r.key && (
                  <View style={{ backgroundColor: C.bg, borderRadius: 12, padding: 12, gap: 6 }}>
                    {r.info.map(([k, v]) => <View key={k} style={{ flexDirection: 'row', gap: 10 }}><Text style={[s.muted, { width: wide ? 180 : 120 }]}>{k}</Text><Text style={[s.text, { flex: 1 }]}>{v}</Text></View>)}
                  </View>
                )}
              </Pressable>
            ))}
            {!rows.length && <Text style={[s.muted, { paddingVertical: 10 }]}>Bu kunlarda harakat bo'lmagan.</Text>}
          </View>
        )}
        <CalendarModal visible={cal} from={from} to={to} onClose={() => setCal(false)} onApply={setPick} />
      </ScrollView>
    </View>
  );
}
