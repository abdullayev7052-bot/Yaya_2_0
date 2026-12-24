import { useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import * as api from '../api';
import { ask, notify } from '../dialog';
import { Btn, Chip, Err, READABLE, addDays, fmtDay, kioskField, todayLocal, toNumber, useLoad } from '../components';
import { AgentPick } from './AgentWork';
import { C, fmtQty, s } from '../ui';

// Buyurtmalarni tasdiqlash (storekeeper / leader; the desktop app first). The same rules as the
// panel's page and the server's confirmBoard: nearest day and oldest order first, an order is
// confirmed only in full, its goods become Band in the warehouse. A short order's quantities
// are lowered right here. Online only: the free stock must be the real one.
export const canConfirm = () => api.canAny('sales.load', 'sales.manage');
const EPS = 0.0005;
const r3 = (n) => Math.round(n * 1000) / 1000;

// What the typed quantities give: free goods per product, each order's short lines.
function count(board, vals) {
  const num = (o, l) => { const t = vals[o.id]?.[l.product_id]; return t === undefined ? l.qty : Math.max(0, toNumber(t) || 0); };
  const free = new Map(board.products.map((p) => [p.product_id, p.free]));
  const left = new Map(free);
  // a confirmed order changed here gives back or takes the difference first
  for (const o of board.orders) if (o.confirmed) for (const l of o.lines) left.set(l.product_id, r3(left.get(l.product_id) - (num(o, l) - l.qty)));
  const open = new Map(left);
  const tot = new Map(board.products.map((p) => [p.product_id, { conf: 0, wait: 0 }]));
  const orders = board.orders.map((o) => {
    const lines = o.lines.map((l) => {
      const qty = num(o, l);
      const max = Math.max(0, o.confirmed ? r3(qty + left.get(l.product_id)) : left.get(l.product_id));
      tot.get(l.product_id)[o.confirmed ? 'conf' : 'wait'] += qty;
      return { ...l, now: qty, max, lack: r3(Math.max(0, qty - max)), changed: Math.abs(qty - l.qty) > EPS };
    });
    const short = lines.some((l) => l.lack > EPS);
    const fits = lines.every((l) => l.now <= open.get(l.product_id) + EPS);
    if (!o.confirmed && !short) for (const l of lines) left.set(l.product_id, r3(left.get(l.product_id) - l.now));
    return { ...o, lines, short, fits, dirty: lines.some((l) => l.changed), empty: lines.every((l) => l.now <= 0) };
  });
  const products = board.products.map((p) => {
    const t = tot.get(p.product_id); const now = r3(Math.max(0, p.free - (t.conf - p.confirmed)));
    return { ...p, confirmed: r3(t.conf), waiting: r3(t.wait), free: now, missing: r3(Math.max(0, t.wait - now)) };
  });
  return { orders, products };
}

// start: { agent, only } — opened for one agent (from Bugun or a load); only 'auto' = the short
// orders if there are any, else those that fit. back: { name, onPress } — back to that load.
export function OrderConfirm({ tick, onDone, start, back }) {
  const wide = useWindowDimensions().width >= 1000;
  const today = todayLocal();
  const [days, setDays] = useState(0); // up to today + n; Bugun every time it opens
  const [agentId, setAgentId] = useState(start?.agent ?? null);
  const [vals, setVals] = useState({}); // order → product → typed text
  const [busy, setBusy] = useState(false);
  const [only, setOnly] = useState(start?.only && start.only !== 'auto' ? start.only : 'all'); // all | fit | short | done
  const [pid, setPid] = useState(null); // only the orders with this product
  const [openId, setOpenId] = useState({}); // a confirmed order is folded until pressed
  const { data, err, busy: loading, load } = useLoad(() => api.erp('GET', `/sales/orders/confirm?from=${addDays(today, -7)}&to=${addDays(today, days)}`), [tick, days]);
  const agents = [...new Map((data?.orders ?? []).filter((o) => o.agent_id).map((o) => [o.agent_id, o.agent])).entries()]
    .map(([id, name]) => [id, name, data.orders.filter((o) => o.agent_id === id).length]);
  // all agents share the same goods: everything is counted, the agent only narrows the list
  const c = useMemo(() => (data ? count(data, vals) : null), [data, vals]);
  const mine = (c?.orders ?? []).filter((o) => !agentId || o.agent_id === agentId);
  // an order being changed stays in the list until it is saved, whatever its state becomes
  const IS = { all: () => true, fit: (o) => !o.confirmed && (!o.short || o.dirty), short: (o) => !o.confirmed && (o.short || o.dirty), done: (o) => o.confirmed };
  const shown = mine.filter((o) => IS[only](o) && (!pid || o.lines.some((l) => l.product_id === pid)));
  const [auto, setAuto] = useState(start?.only === 'auto');
  useEffect(() => {
    if (!auto || !c) return;
    setAuto(false); setOnly(mine.some((o) => !o.confirmed && o.short) ? 'short' : 'fit');
  }, [c, auto]);
  const picked = c?.products.find((p) => p.product_id === pid);
  const fit = mine.filter((o) => !o.confirmed && !o.short && !o.empty);
  const waiting = mine.filter((o) => !o.confirmed).length;
  const n = { all: mine.length, fit: waiting - mine.filter((o) => !o.confirmed && o.short).length, short: mine.filter((o) => !o.confirmed && o.short).length, done: mine.length - waiting };

  const setQty = (o, l, v) => setVals((x) => ({ ...x, [o.id]: { ...(x[o.id] ?? {}), [l.product_id]: v } }));
  const forget = (ids) => setVals((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !ids.includes(Number(k)))));
  const save = (o, confirm) => api.erp('PUT', '/sales/orders', { uuid: o.uuid, customerId: o.customer_id, deliveryDate: o.delivery_date, confirm,
    lines: o.lines.filter((l) => l.now > 0).map((l) => ({ productId: l.product_id, qty: l.now })) });
  // true when confirmed; the server counts again, so the answer is what really happened
  const confirmOne = async (o) => {
    if (o.dirty) { await save(o, true); return; }
    const r = await api.erp('POST', '/sales/orders/confirm', { ids: [o.id] });
    if (r.short.length) throw new Error(`yetmaydi: ${r.short[0].lines.map((l) => `${l.product} (bo'sh ${fmtQty(l.free)})`).join(', ')}`);
  };
  const act = async (o, fn, msg) => {
    setBusy(true);
    try { await fn(); forget([o.id]); onDone(`${o.shop}: ${msg}`); } catch (e) { notify(o.shop, e.message); load(); } finally { setBusy(false); }
  };
  const confirmAll = () => ask('Tasdiqlash', `${fit.length} ta buyurtma tasdiqlansinmi?${waiting - fit.length ? ` ${waiting - fit.length} tasi yetmagani uchun kutishda qoladi.` : ''}`, 'Tasdiqlash', async () => {
    setBusy(true);
    const ok = []; const bad = [];
    for (const o of fit) { try { await confirmOne(o); ok.push(o.id); } catch (e) { bad.push(`${o.shop}: ${e.message}`); } }
    forget(ok);
    setBusy(false);
    if (bad.length) notify('Tasdiqlanmadi', bad.join('\n'));
    onDone(`${ok.length} ta buyurtma tasdiqlandi`);
  });

  // every confirmation of this list (the days and the agent chosen above) taken back at once
  const sure = mine.filter((o) => o.confirmed);
  const unconfirmAll = () => ask('Barcha tasdiqni olish', `${agentId ? `${agents.find((a) => a[0] === agentId)?.[1] ?? 'Agent'}: ` : ''}${sure.length} ta tasdiqlangan buyurtmadan tasdiq olinsinmi? Ular qayta kutishga o'tadi, band mahsulot bo'shaydi.`, 'Tasdiqni olish', async () => {
    setBusy(true);
    try {
      const r = await api.erp('POST', '/sales/orders/unconfirm', { ids: sure.map((o) => o.id) });
      forget(sure.map((o) => o.id));
      onDone(`${r.unconfirmed.length} ta buyurtmadan tasdiq olindi${r.skipped ? `, ${r.skipped} tasi yuklab bo'lingan` : ''}`);
    } catch (e) { notify('Xatolik', e.message); load(); } finally { setBusy(false); }
  });

  const cell = { flex: 1, textAlign: 'right' };
  const dates = [...new Set(shown.map((o) => o.delivery_date))];
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...READABLE }} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}>
      <Err err={err} />
      {!!back && <Btn title={`‹ ${back.name} yuklamasiga qaytish`} kind="ghost" style={{ alignSelf: 'flex-start' }} onPress={back.onPress} />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{[[0, 'Bugun'], [1, 'Ertagacha'], [3, '3 kun']].map(([n, t]) => <Chip key={n} label={t} on={days === n} onPress={() => setDays(n)} />)}</View>
        <View style={{ flex: 1 }} />
        {(agents.length > 1 || !!agentId) && <AgentPick value={agentId} items={agents} total={data?.orders.length} onPick={setAgentId} />}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        {[['all', 'Hammasi'], ['fit', 'Yetadi'], ['short', 'Yetmaydi'], ['done', 'Tasdiqlangan']].map(([k, t]) => <Chip key={k} label={`${t} (${n[k]})`} on={only === k} onPress={() => setOnly(k)} />)}
        <Btn title={`Yetadiganlarini tasdiqlash${fit.length ? ` (${fit.length})` : ''}`} disabled={busy || !fit.length} onPress={confirmAll} />
        <Pressable onPress={unconfirmAll} disabled={busy || !sure.length} accessibilityRole="button"
          style={({ pressed }) => [{ backgroundColor: C.err, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 }, (busy || !sure.length) && { opacity: 0.35 }, pressed && { opacity: 0.6 }]}>
          <Text style={{ color: '#fff', fontWeight: '700', fontSize: 14 }}>Barcha tasdiqni olish{sure.length ? ` (${sure.length})` : ''}</Text>
        </Pressable>
      </View>

      {!!c?.products.length && (
        <View style={[s.card, { gap: 2 }]}>
          <Text style={[s.muted, { paddingBottom: 6 }]}>Mahsulotni bossangiz, uni buyurtma qilgan do'konlar chiqadi.</Text>
          <View style={{ flexDirection: 'row', gap: 8, paddingBottom: 6 }}>
            <Text style={[s.muted, { flex: 2 }]}>Mahsulot</Text><Text style={[s.muted, cell]}>Band</Text><Text style={[s.muted, cell]}>Kutmoqda</Text><Text style={[s.muted, cell]}>Bo'sh</Text><Text style={[s.muted, cell]}>Yetmaydi</Text>
          </View>
          {c.products.map((p) => (
            <Pressable key={p.product_id} onPress={() => setPid(pid === p.product_id ? null : p.product_id)}
              style={({ pressed }) => [{ flexDirection: 'row', gap: 8, paddingVertical: 10, paddingHorizontal: 6, borderTopWidth: 1, borderColor: C.line }, pid === p.product_id && { backgroundColor: C.accentSoft ?? C.bg }, pressed && { opacity: 0.6 }]}>
              <Text style={[s.text, { flex: 2 }]}>{p.product}</Text>
              <Text style={[s.text, cell]}>{fmtQty(p.confirmed)}</Text><Text style={[s.text, cell]}>{fmtQty(p.waiting)}</Text><Text style={[s.text, cell]}>{fmtQty(p.free)}</Text>
              <Text style={[s.text, cell, { fontWeight: '700', color: p.missing > 0 ? C.err : C.muted }]}>{p.missing > 0 ? fmtQty(p.missing) : '—'}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {!!picked && (
        <View style={[s.card, { flexDirection: 'row', alignItems: 'center', gap: 8 }]}>
          <Text style={[s.text, { flex: 1 }]}><Text style={{ fontWeight: '700' }}>{picked.product}</Text>: {shown.length} ta buyurtmada, {picked.missing > 0 ? <Text style={{ color: C.err, fontWeight: '700' }}>{fmtQty(picked.missing)} yetmaydi</Text> : 'yetadi'}</Text>
          <Btn title="Hamma mahsulot" kind="ghost" onPress={() => setPid(null)} />
        </View>
      )}
      {data && !shown.length && <View style={s.card}><Text style={s.muted}>{mine.length ? "Bu ro'yxatda buyurtma yo'q." : "Tasdiqlanadigan buyurtma yo'q."}</Text></View>}

      {dates.map((d) => (
        <View key={d} style={{ gap: 8 }}>
          <Text style={s.h2}>{fmtDay(d)}{d < today ? <Text style={{ color: C.err }}>  o'tib ketgan</Text> : null}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start' }}>
            {shown.filter((o) => o.delivery_date === d).map((o) => (o.confirmed && !o.dirty && !openId[o.id] ? (
              <Pressable key={o.id} onPress={() => setOpenId((x) => ({ ...x, [o.id]: true }))} style={({ pressed }) => [s.card, { gap: 4, flexBasis: wide ? '47%' : '100%', flexGrow: 1 }, pressed && { opacity: 0.6 }]}>
                <View style={{ flexDirection: 'row', gap: 8 }}><Text style={[s.text, { flex: 1, fontWeight: '700' }]}>{o.shop}</Text><Text style={{ fontWeight: '700', color: C.ok }}>✓ Tasdiqlangan</Text></View>
                <Text style={s.muted}>{o.agent ?? '—'} · {o.lines.map((l) => `${l.product} ${fmtQty(l.qty)}`).join(', ')}</Text>
              </Pressable>
            ) : (
              <View key={o.id} style={[s.card, { gap: 8, flexBasis: wide ? '47%' : '100%', flexGrow: 1 }, o.short && !o.confirmed && { borderColor: C.err }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.text, { fontWeight: '700' }]}>{o.shop}</Text>
                    <Text style={s.muted}>№{o.number} · {o.agent ?? '—'}</Text>
                  </View>
                  <Text style={{ fontWeight: '700', color: o.confirmed ? C.ok : o.short ? C.err : C.accent }}>{o.confirmed ? 'Tasdiqlangan' : o.short ? 'Yetmaydi' : 'Yetadi'}</Text>
                </View>
                {o.lines.map((l) => (
                  <View key={l.product_id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.text}>{l.product} <Text style={s.muted}>/{l.unit}</Text></Text>
                      {l.lack > EPS ? <Text style={{ color: C.err, fontWeight: '700' }}>{fmtQty(l.lack)} yetmaydi (bor {fmtQty(l.max)})</Text>
                        : l.changed ? <Text style={s.muted}>buyurtma {fmtQty(l.qty)} edi</Text> : null}
                    </View>
                    <TextInput style={[s.input, { width: 90, paddingVertical: 8, fontSize: 18, textAlign: 'right' }, l.lack > EPS && { borderColor: C.err }]} keyboardType="decimal-pad"
                      accessibilityLabel={`${o.shop}: ${l.product}`} value={vals[o.id]?.[l.product_id] ?? String(l.qty)} {...kioskField(vals[o.id]?.[l.product_id] ?? String(l.qty), (v) => setQty(o, l, v), { fresh: true })} />
                  </View>
                ))}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {o.confirmed ? (
                    <>
                      {o.dirty && <Btn title="Saqlash" disabled={busy || o.short || o.empty} onPress={() => act(o, () => save(o), 'saqlandi')} />}
                      <Btn title="Tasdiqni olish" kind="ghost" disabled={busy} onPress={() => act(o, () => api.erp('POST', `/sales/orders/${o.id}/unconfirm`, {}), "tasdiq olindi, mahsulot bo'shadi")} />
                    </>
                  ) : (
                    <>
                      <Btn title={o.dirty ? 'Saqlab tasdiqlash' : 'Tasdiqlash'} kind={o.short ? 'ghost' : 'main'} disabled={busy || !o.fits || o.empty} onPress={() => act(o, () => confirmOne(o), 'tasdiqlandi')} />
                      {o.short && <Btn title="Borini qo'yish" kind="ghost" disabled={busy} onPress={() => setVals((x) => ({ ...x, [o.id]: Object.fromEntries(o.lines.map((l) => [l.product_id, String(Math.min(l.now, l.max))])) }))} />}
                      {o.dirty && <Btn title="Faqat saqlash" kind="ghost" disabled={busy || o.empty} onPress={() => act(o, () => save(o), 'saqlandi')} />}
                      {o.dirty && <Pressable onPress={() => forget([o.id])} style={{ justifyContent: 'center', paddingHorizontal: 8 }}><Text style={s.muted}>Qaytarish</Text></Pressable>}
                    </>
                  )}
                </View>
              </View>
            )))}
          </View>
        </View>
      ))}
    </ScrollView>
  );
}
