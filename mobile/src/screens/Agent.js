import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, PanResponder, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as api from '../api';
import * as store from '../db';
import { ask, notify } from '../dialog';
import { distanceM, fmtDistance, openRoute, startLocation, useMyLocation } from '../geo';
import { BoxQty, Btn, Chip, Err, Header, SearchBar, addDays, fmtDay, fmtMoney, kioskField, textMatch, toNumber, useLoad } from '../components';
import { C, fmtQty, s } from '../ui';

// The agent's part of the app (stages 11.2–11.4): the morning load to accept, my
// shops as today's route (nearest first when the phone's location is allowed;
// swipe a shop to the left for directions), the visit in a shop — returns, sale,
// payment, summary, or "no visit" — and the order for the next visit.
// Works offline: the list is the last one loaded; a visit or an order saved without
// internet waits in the outbox (each carries its own uuid, so a re-send never
// makes a second one) and is shown here as already done until it is sent.

export const canAgent = () => api.can('sales.agent');
const BOARD = '/api/erp/sales/my';
const LOCAL = 'agentVisitsLocal';
const r2 = (n) => Math.round(n * 100) / 100;

// Visits made on this phone and not yet seen in the server's answer.
const localVisits = () => store.getKv(LOCAL, []);
function rememberVisit(v) { store.setKv(LOCAL, [...localVisits().filter((x) => x.uuid !== v.uuid), v]); }
// The board with this phone's unsent visits applied (stock, debts, visited shops).
async function loadBoard() {
  const b = JSON.parse(JSON.stringify(await api.cachedGet(BOARD)));
  const seen = new Set(b.shops.map((x) => x.visit?.uuid).filter(Boolean));
  const keep = localVisits().filter((v) => !seen.has(v.uuid) && v.day >= addDays(b.today, -3));
  store.setKv(LOCAL, keep);
  for (const v of keep) {
    const sh = b.shops.find((x) => x.id === v.customerId);
    if (!sh || sh.visit) continue;
    sh.visit = { local: true, uuid: v.uuid, status: v.skip ? 'skipped' : 'done', skip_reason: v.skipReason, sale_sum: v.saleSum ?? 0, returns_sum: v.returnsSum ?? 0,
      paid: v.paid ?? 0, debt_before: sh.balance, debt_after: v.skip ? sh.balance : r2(sh.balance + (v.saleSum ?? 0) - (v.returnsSum ?? 0) - (v.paid ?? 0)) };
    if (!v.skip) sh.balance = sh.visit.debt_after;
    if (b.vehicle) {
      for (const l of v.sale ?? []) b.vehicle.stock[l.productId] = (b.vehicle.stock[l.productId] ?? 0) - l.qty;
      for (const l of v.returns ?? []) b.vehicle.expired[l.productId] = (b.vehicle.expired[l.productId] ?? 0) + l.qty;
    }
  }
  return b;
}
const todayOrder = (b, sh) => sh.orders.find((o) => o.delivery_date === b.today && o.status !== 'cancelled') ?? null;
// How much of a product this shop may get: the vehicle's stock minus what today's
// other not-yet-visited shops ordered (more than its order only from the reserve).
function allowedFor(b, sh, pid) {
  const others = b.shops.filter((x) => x.id !== sh.id && !x.visit).reduce((a, x) => {
    const o = todayOrder(b, x);
    return a + (o ? o.lines.filter((l) => l.product_id === pid).reduce((q, l) => q + l.qty, 0) : 0);
  }, 0);
  return Math.max(0, Math.round(((b.vehicle?.stock[pid] ?? 0) - others) * 1000) / 1000);
}

// Swipe a row to the left (right → left) to open directions; taps still work.
function SwipeLeft({ enabled, onSwipe, children }) {
  const tx = useRef(new Animated.Value(0)).current;
  const cb = useRef({ enabled, onSwipe });
  cb.current = { enabled, onSwipe };
  const back = () => Animated.spring(tx, { toValue: 0, useNativeDriver: false, speed: 18, bounciness: 10 }).start();
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => cb.current.enabled && g.dx < -16 && Math.abs(g.dy) < 12,
    onPanResponderMove: (_, g) => { if (cb.current.enabled) tx.setValue(Math.min(0, Math.max(g.dx, -110))); },
    onPanResponderRelease: (_, g) => { const fire = cb.current.enabled && g.dx < -60 && Math.abs(g.dy) < 40; back(); if (fire) cb.current.onSwipe(); },
    onPanResponderTerminate: back,
  })).current;
  if (!enabled) return <View>{children}</View>;
  return (
    <View>
      <Animated.View pointerEvents="none" style={{ position: 'absolute', right: 18, top: 0, bottom: 0, justifyContent: 'center',
        opacity: tx.interpolate({ inputRange: [-60, 0], outputRange: [1, 0], extrapolate: 'clamp' }) }}>
        <Text style={{ fontSize: 24 }}>🧭</Text>
      </Animated.View>
      <Animated.View style={{ transform: [{ translateX: tx }] }} {...pan.panHandlers}>{children}</Animated.View>
    </View>
  );
}

// Morning loads waiting for me: accept the whole load or reject it (with a reason).
function MyLoads({ tick, onChanged }) {
  const { data } = useLoad(() => api.cachedGet('/api/erp/sales/my/loads'), [tick]);
  const [rejectFor, setRejectFor] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (path, body, okMsg) => {
    setBusy(true);
    try {
      const r = await api.send('POST', path, body, okMsg);
      onChanged(r.queued ? "Internet yo'q — navbatga qo'yildi" : okMsg);
      setRejectFor(null); setReason('');
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  const list = (data ?? []).filter((l) => l.status === 'sent');
  const done = (data ?? []).filter((l) => l.status === 'accepted');
  if (!list.length && !done.length) return null;
  return (
    <View style={{ gap: 10 }}>
      {list.map((l) => (
        <View key={l.id} style={[s.card, { gap: 6, borderColor: C.warn, borderWidth: 2 }]}>
          <Text style={[s.text, { fontWeight: '700' }]}>Yuklama Y-{l.number} — qabul qiling</Text>
          <Text style={s.muted}>{l.vehicle ?? ''} · {fmtDay(l.day)}</Text>
          {l.lines.map((x) => (
            <View key={x.product_id} style={{ flexDirection: 'row' }}>
              <Text style={[s.text, { flex: 1 }]}>{x.product}</Text>
              <Text style={[s.text, { fontWeight: '700' }]}>{fmtQty(x.qty)} {x.unit}</Text>
            </View>
          ))}
          <View style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: C.line, paddingTop: 6 }}>
            <Text style={[s.text, { flex: 1 }]}>Savat</Text>
            <Text style={[s.text, { fontWeight: '700' }]}>{l.crates ?? 0} ta</Text>
          </View>
          <Text style={[s.text, { textAlign: 'right' }]}>Jami mahsulot: <Text style={{ fontWeight: '700' }}>{fmtQty(l.total)}</Text>
            {l.lines.some((x) => x.reserve_qty > 0) ? `  (zaxira ${fmtQty(l.lines.reduce((a, x) => a + x.reserve_qty, 0))})` : ''}</Text>
          {rejectFor === l.id ? (
            <View style={{ gap: 8 }}>
              <TextInput style={s.input} value={reason} onChangeText={setReason} placeholder="Sababi (nima noto'g'ri)" placeholderTextColor={C.placeholder} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Btn title="Orqaga" kind="ghost" style={{ flex: 1 }} onPress={() => setRejectFor(null)} />
                <Btn title="Rad etish" kind="danger" style={{ flex: 1 }} disabled={busy} onPress={() => act(`/api/erp/sales/loads/${l.id}/reject`, { reason: reason || 'Agent rad etdi' }, `Yuklama Y-${l.number} rad etildi — omborchi to'g'irlab qayta yuboradi`)} />
              </View>
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Btn title="Rad etish" kind="ghost" style={{ flex: 1 }} onPress={() => setRejectFor(l.id)} />
              <Btn title={busy ? '…' : 'Qabul qildim'} style={{ flex: 2 }} disabled={busy} onPress={() => act(`/api/erp/sales/loads/${l.id}/accept`, {}, `Yuklama Y-${l.number} qabul qilindi — mahsulot va savat mashinada`)} />
            </View>
          )}
        </View>
      ))}
      {!!done.length && <Text style={s.muted}>Bugun qabul qilingan: {done.map((l) => `Y-${l.number} (${fmtQty(l.total)})`).join(', ')}</Text>}
    </View>
  );
}

export function AgentShops({ tick, onOrder, onChanged, onWriteoff }) {
  const { data, err, busy, load } = useLoad(loadBoard, [tick]);
  const [q, setQ] = useState('');
  const loc = useMyLocation();
  useEffect(() => { startLocation(); }, []);
  const shops = useMemo(() => (data?.shops ?? []).filter((x) => !q || textMatch(`${x.name} ${x.owner ?? ''} ${x.address ?? ''} ${x.phone ?? ''} ${x.code ?? ''}`, q)), [data, q]);
  // today's route: shops with an order for today or due today; not visited first, nearest first
  const dist = (x) => (loc && x.lat != null ? distanceM(loc, x) : Infinity);
  const isToday = (x) => !!(data && (todayOrder(data, x) || (x.next_visit && x.next_visit <= data.today) || x.visit));
  const route = shops.filter(isToday).sort((a, b2) => (!!a.visit - !!b2.visit) || (dist(a) - dist(b2)) || a.name.localeCompare(b2.name));
  const rest = shops.filter((x) => !isToday(x)).sort((a, b2) => (dist(a) - dist(b2)) || a.name.localeCompare(b2.name));
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 10 }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />} keyboardShouldPersistTaps="handled">
      <Err err={err} />
      <MyLoads tick={tick} onChanged={(m) => { onChanged?.(m); load(); }} />
      {data && <MyVehicle b={data} onWriteoff={onWriteoff} onChanged={(m) => { onChanged?.(m); load(); }} />}
      <SearchBar value={q} onChange={setQ} placeholder="🔍  Do'kon, egasi, manzil" />
      {data && !data.shops.length && <Text style={[s.muted, { padding: 12 }]}>Sizga hali do'kon biriktirilmagan.</Text>}
      {!!route.length && <Text style={s.h2}>Bugungi yo'nalish · {route.filter((x) => x.visit).length}/{route.length}</Text>}
      {route.map((x) => <ShopRow key={x.id} x={x} b={data} loc={loc} onOpen={onOrder} />)}
      {!!rest.length && <Text style={[s.h2, { marginTop: 6 }]}>Boshqa do'konlar</Text>}
      {rest.map((x) => <ShopRow key={x.id} x={x} b={data} loc={loc} onOpen={onOrder} />)}
    </ScrollView>
  );
}

// What is in my vehicle now, by status (Yangi / Muddati o'tgan), my cashbox, and the
// evening: send everything back to the warehouse, hand cash over, write off.
// The storekeeper / cashier accept or reject; until then it is "qabul kutilmoqda".
const EV_ST = { sent: ['Qabul kutilmoqda', C.warn], accepted: ['Qabul qilindi', C.ok], rejected: ['Rad etildi', C.err] };
function MyVehicle({ b, onChanged, onWriteoff }) {
  const [open, setOpen] = useState(false);
  const [cashFor, setCashFor] = useState(null);
  const [backCrates, setBackCrates] = useState(null); // the return form: how many crates go back
  const [busy, setBusy] = useState(false);
  if (!b.vehicle) return <Text style={s.err}>Sizga mashina biriktirilmagan.</Text>;
  const prod = Object.fromEntries(b.products.map((p) => [p.id, p]));
  const list = (o) => Object.entries(o ?? {}).filter(([, q]) => Math.abs(q) > 0.0005).map(([pid, q]) => ({ name: prod[pid]?.name ?? `#${pid}`, unit: prod[pid]?.unit ?? '', q }));
  const clean = list(b.vehicle.stock); const expired = list(b.vehicle.expired);
  const sum = (l) => l.reduce((a, x) => a + x.q, 0);
  const lastRet = (b.returns ?? [])[0];
  const waitingRet = lastRet?.status === 'sent';
  const pending = (b.handovers ?? []).filter((h) => h.status === 'sent').reduce((a, h) => a + h.amount, 0);
  const free = Math.max(0, r2(b.cash - pending));
  const go = async (method, path, body, label, msg) => {
    setBusy(true);
    try {
      const r = await api.send(method, path, { uuid: randomUUID(), ...body }, label);
      setCashFor(null); setBackCrates(null);
      onChanged(r.queued ? `Internet yo'q — navbatga qo'yildi. ${msg}` : msg);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  const crates = b.crates ?? 0;
  const cratesOk = /^\d+$/.test((backCrates ?? '').trim()) && Number(backCrates) <= crates;
  const sendBack = () => ask('Omborga qaytarish', `Mashinadagi hamma mahsulot omborga qaytariladi:\ntoza ${fmtQty(sum(clean))}, muddati o'tgan ${fmtQty(sum(expired))}, savat ${Number(backCrates)} ta.\nOmborchi qabul qilmaguncha mashinada turadi.`, 'Yuborish',
    () => go('POST', '/api/erp/sales/my/return', { crates: Number(backCrates) }, 'Omborga qaytarish', 'Qaytarish yuborildi — omborchi qabul qilishi kerak'));
  return (
    <View style={[s.card, { gap: 6 }]}>
      <Pressable onPress={() => setOpen(!open)} style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Text style={[s.text, { flex: 1, fontWeight: '700' }]}>🚚 {b.vehicle.name}</Text>
          <Text style={s.muted}>{open ? '▲' : '▼'}</Text>
        </View>
        <Text style={s.text}>Mashinada: Yangi <Text style={{ fontWeight: '700' }}>{fmtQty(sum(clean))}</Text> · Muddati o'tgan <Text style={{ fontWeight: '700', color: C.warn }}>{fmtQty(sum(expired))}</Text></Text>
        <Text style={s.text}>Kassamda: <Text style={{ fontWeight: '700' }}>{fmtMoney(b.cash)}</Text>{pending ? <Text style={s.muted}>{`  (topshirishda ${fmtMoney(pending)})`}</Text> : null}</Text>
      </Pressable>
      {open && (
        <View style={{ gap: 2 }}>
          {clean.map((x) => <Text key={`c${x.name}`} style={s.text}>• {x.name}: {fmtQty(x.q)} {x.unit} — Yangi</Text>)}
          {expired.map((x) => <Text key={`e${x.name}`} style={[s.text, { color: C.warn }]}>• {x.name}: {fmtQty(x.q)} {x.unit} — Muddati o'tgan</Text>)}
          {!clean.length && !expired.length && <Text style={s.muted}>Mashina bo'sh.</Text>}
          <Text style={[s.text, { fontWeight: '700', marginTop: 4 }]}>Savat: {crates} ta</Text>
        </View>
      )}
      {!!lastRet && (
        <Text style={{ color: EV_ST[lastRet.status]?.[1] ?? C.muted, fontWeight: '600' }}>
          Omborga qaytarish №{lastRet.number}: {EV_ST[lastRet.status]?.[0] ?? lastRet.status}{lastRet.reject_reason ? ` — ${lastRet.reject_reason}` : ''}</Text>
      )}
      {(b.handovers ?? []).map((h) => (
        <Text key={h.id} style={{ color: EV_ST[h.status]?.[1] ?? C.muted }}>Kassaga {fmtMoney(h.amount)}: {EV_ST[h.status]?.[0] ?? h.status}{h.reject_reason ? ` — ${h.reject_reason}` : ''}</Text>
      ))}
      {backCrates != null ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={[s.text, { flex: 1 }]}>Nechta savat qaytariladi? (sizda {crates} ta, qaytmasa 0)</Text>
            <TextInput style={[s.input, { width: 100, textAlign: 'right' }]} keyboardType="number-pad" value={backCrates} {...kioskField(backCrates, setBackCrates)} />
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Btn title="Orqaga" kind="ghost" style={{ flex: 1 }} onPress={() => setBackCrates(null)} />
            <Btn title="Qaytarish" style={{ flex: 1 }} disabled={busy || !cratesOk || (!clean.length && !expired.length && !Number(backCrates))} onPress={sendBack} />
          </View>
        </View>
      ) : cashFor != null ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={[s.text, { flex: 1 }]}>Kassaga topshiriladi (ko'pi bilan {fmtMoney(free)})</Text>
            <TextInput style={[s.input, { width: 130, textAlign: 'right' }]} keyboardType="decimal-pad" value={cashFor} {...kioskField(cashFor, setCashFor)} />
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Btn title="Orqaga" kind="ghost" style={{ flex: 1 }} onPress={() => setCashFor(null)} />
            <Btn title="Yuborish" style={{ flex: 1 }} disabled={busy || !(toNumber(cashFor) > 0) || toNumber(cashFor) > free + 0.005}
              onPress={() => go('POST', '/api/erp/sales/my/cash', { amount: toNumber(cashFor) }, 'Kassaga topshirish', `${fmtMoney(toNumber(cashFor))} yuborildi — kassir qabul qilishi kerak`)} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Btn title="Omborga qaytarish" kind="ghost" style={{ flexGrow: 1 }} disabled={busy || waitingRet || (!clean.length && !expired.length && !crates)} onPress={() => setBackCrates('')} />
          <Btn title="Kassaga topshirish" kind="ghost" style={{ flexGrow: 1 }} disabled={busy || free <= 0} onPress={() => setCashFor(String(free))} />
          <Btn title="Hisobdan chiqarish" kind="ghost" style={{ flexGrow: 1 }} disabled={!clean.length && !expired.length} onPress={onWriteoff} />
        </View>
      )}
    </View>
  );
}

// Writing goods off my own vehicle, with a reason (Yangi or Muddati o'tgan goods).
export function AgentWriteoff({ onBack, onDone }) {
  const { data, err } = useLoad(() => Promise.all([loadBoard(), api.cachedGet('/api/erp/sales/my/reasons')]), []);
  const [qty, setQty] = useState({});
  const [reason, setReason] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!data) return <View style={{ flex: 1 }}><Header title="Hisobdan chiqarish" onBack={onBack} /><Err err={err} /></View>;
  const [b, reasons] = data;
  const prod = Object.fromEntries(b.products.map((p) => [p.id, p]));
  const rows = [
    ...Object.entries(b.vehicle?.stock ?? {}).filter(([, q]) => q > 0.0005).map(([pid, q]) => ({ key: `clean:${pid}`, pid: Number(pid), place: 'clean', q })),
    ...Object.entries(b.vehicle?.expired ?? {}).filter(([, q]) => q > 0.0005).map(([pid, q]) => ({ key: `expired:${pid}`, pid: Number(pid), place: 'expired', q })),
  ];
  const lines = rows.map((r) => ({ productId: r.pid, place: r.place, qty: toNumber(qty[r.key] || 0), max: r.q })).filter((l) => l.qty > 0);
  const over = lines.find((l) => l.qty > l.max + 0.0005);
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.send('POST', '/api/erp/sales/my/writeoff', { uuid: randomUUID(), reasonId: reason, lines: lines.map(({ max, ...l }) => l) }, 'Hisobdan chiqarish');
      onDone(r.queued ? "Internet yo'q — navbatga qo'yildi" : 'Hisobdan chiqarildi');
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  return (
    <View style={{ flex: 1 }}>
      <Header title="Hisobdan chiqarish" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12 }} keyboardShouldPersistTaps="handled">
        <View style={[s.card, { gap: 2 }]}>
          <Text style={s.muted}>Mashinangizdagi mahsulot (singan, buzilgan va h.k.)</Text>
          {!rows.length && <Text style={s.muted}>Mashina bo'sh.</Text>}
          {rows.map((r) => (
            <Row key={r.key} name={`${prod[r.pid]?.name ?? r.pid}${r.place === 'expired' ? " (muddati o'tgan)" : ''}`} unit={prod[r.pid]?.unit ?? ''}
              hint={`mashinada ${fmtQty(r.q)}`} value={qty[r.key] ?? ''} onChange={(v) => setQty({ ...qty, [r.key]: v })} warn={toNumber(qty[r.key] || 0) > r.q} />
          ))}
        </View>
        <View style={[s.card, { gap: 8 }]}>
          <Text style={s.muted}>Sabab</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {reasons.map((x) => <Chip key={x.id} label={`${x.name}${x.charge === 'staff' ? ' (xodim aybi)' : ''}`} on={reason === x.id} onPress={() => setReason(x.id)} />)}
          </View>
        </View>
        {!!over && <Text style={s.err}>Mashinadagidan ko'p</Text>}
        <Btn title={busy ? '…' : 'Hisobdan chiqarish'} onPress={save} disabled={busy || !lines.length || !reason || !!over} />
      </ScrollView>
    </View>
  );
}

function ShopRow({ x, b, loc, onOpen }) {
  const o = todayOrder(b, x) ?? x.orders[0];
  const d = loc && x.lat != null ? distanceM(loc, x) : null;
  const vs = x.visit;
  return (
    <SwipeLeft enabled={x.lat != null} onSwipe={() => openRoute(x)}>
      <Pressable onPress={() => onOpen(x.id)} style={[s.card, { gap: 4 }, vs && { opacity: 0.6 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={[s.text, { flex: 1, fontWeight: '700' }]} numberOfLines={1}>{vs ? (vs.status === 'skipped' ? '⏭ ' : '✓ ') : ''}{x.name}</Text>
          {d != null && <Text style={s.muted}>{fmtDistance(d)}</Text>}
          {!!x.next_visit && !vs && <Text style={{ fontWeight: '700', color: x.next_visit <= b.today ? C.warn : C.muted }}>{x.next_visit === b.today ? 'Bugun' : fmtDay(x.next_visit)}</Text>}
        </View>
        {!!(x.address || x.region) && <Text style={s.muted} numberOfLines={1}>{[x.address, x.region].filter(Boolean).join(' · ')}</Text>}
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <Text style={s.muted}>Qarzi: <Text style={{ color: x.balance > 0 ? C.err : C.text, fontWeight: '700' }}>{fmtMoney(x.balance)}</Text></Text>
          <Text style={[s.muted, { flex: 1, textAlign: 'right' }]}>{vs ? (vs.status === 'skipped' ? `Tashrif bo'lmadi: ${vs.skip_reason ?? ''}` : `Sotildi ${fmtMoney(vs.sale_sum)} · to'landi ${fmtMoney(vs.paid)}`)
            : o ? `Buyurtma ${fmtDay(o.delivery_date)}: ${fmtQty(o.total)}` : "Buyurtma yo'q"}{vs?.local ? ' ⏳' : ''}</Text>
        </View>
      </Pressable>
    </SwipeLeft>
  );
}

function QtyLine({ name, unit, value, onChange, box = null }) {
  // a product sold by the box ("Quti turi bilan ishlash"): yashik + dona
  if (box) return (
    <View style={{ paddingVertical: 6, gap: 4, borderBottomWidth: 1, borderColor: C.line }}>
      <Text style={s.text}>{name} <Text style={s.muted}>· 📦 {box} {unit}</Text></Text>
      <BoxQty box={box} value={value} onChange={onChange} />
    </View>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
      <Text style={[s.text, { flex: 1 }]}>{name}</Text>
      <TextInput style={[s.input, { width: 100, paddingVertical: 8, fontSize: 18, textAlign: 'right' }]} keyboardType="decimal-pad"
        value={value} {...kioskField(value, onChange)} placeholder="0" placeholderTextColor={C.placeholder} />
      <Text style={[s.muted, { width: 36 }]}>{unit}</Text>
    </View>
  );
}

// The order of one shop for its next visit (new, or the open one to change).
export function AgentOrder({ shopId, onBack, onDone }) {
  const { data, err } = useLoad(loadBoard, []);
  const shop = data?.shops.find((x) => x.id === shopId);
  // the order for the next visit (today's order is the one being delivered)
  const cur = shop?.orders.find((o) => o.status === 'new' && o.delivery_date > data.today) ?? null;
  const [day, setDay] = useState(null);
  const [qty, setQty] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!data || !shop) return <View style={{ flex: 1 }}><Header title="Buyurtma" onBack={onBack} /><Err err={err || (data ? "Do'kon topilmadi" : '')} /></View>;
  const date = day ?? cur?.delivery_date ?? data.defaultDate;
  const values = qty ?? Object.fromEntries((cur?.lines ?? []).map((l) => [l.product_id, String(l.qty)]));
  // only what is on sale for this shop (its price type)
  const offer = data.products.filter((p) => shop.prices?.[p.id] != null || toNumber(values[p.id] || 0) > 0);
  const lines = offer.map((p) => ({ productId: p.id, qty: toNumber(values[p.id] || 0) })).filter((l) => l.qty > 0);
  const locked = !!cur?.locked;
  const minDay = cur && date === cur.delivery_date ? cur.delivery_date : data.minDate;
  const total = lines.reduce((a, l) => a + l.qty, 0);

  const save = async () => {
    setBusy(true);
    try {
      const body = { uuid: cur?.uuid ?? randomUUID(), customerId: shop.id, deliveryDate: date, lines };
      const r = await api.send('PUT', '/api/erp/sales/orders', body, `Buyurtma: ${shop.name}`);
      onDone(r.queued ? "Internet yo'q — buyurtma navbatga qo'yildi, internet chiqqanda o'zi yuboriladi" : `Buyurtma saqlandi: ${shop.name}, ${fmtDay(date)}`);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  const cancel = () => ask('Buyurtmani bekor qilish', `${shop.name}, ${fmtDay(cur.delivery_date)} buyurtmasi bekor qilinsinmi?`, 'Bekor qilish', async () => {
    try {
      const r = await api.send('POST', `/api/erp/sales/orders/${cur.id}/cancel`, { reason: 'agent' }, `Bekor: ${shop.name}`);
      onDone(r.queued ? "Internet yo'q — navbatga qo'yildi" : 'Buyurtma bekor qilindi');
    } catch (e) { notify('Xatolik', e.message); }
  });

  return (
    <View style={{ flex: 1 }}>
      <Header title={shop.name} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12 }} keyboardShouldPersistTaps="handled">
        <View style={[s.card, { gap: 4 }]}>
          {!!shop.owner && <Text style={s.text}>{shop.owner}{shop.phone ? ` · ${shop.phone}` : ''}</Text>}
          {!!shop.address && <Text style={s.muted}>{shop.address}</Text>}
          <Text style={s.muted}>Qarzi: <Text style={{ fontWeight: '700', color: shop.balance > 0 ? C.err : C.text }}>{fmtMoney(shop.balance)}</Text>
            {shop.credit_limit != null ? `  ·  limit ${fmtMoney(shop.credit_limit)}` : ''}</Text>
        </View>
        <View style={[s.card, { gap: 8 }]}>
          <Text style={s.muted}>Keyingi tashrif (yetkazish sanasi)</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Pressable style={[s.btnGhost, { paddingHorizontal: 18 }, (date <= minDay || locked) && { opacity: 0.3 }]} disabled={date <= minDay || locked} onPress={() => setDay(addDays(date, -1))}><Text style={s.btnGhostText}>‹</Text></Pressable>
            <Text style={[s.h2, { flex: 1, textAlign: 'center' }]}>{fmtDay(date)}</Text>
            <Pressable style={[s.btnGhost, { paddingHorizontal: 18 }, locked && { opacity: 0.3 }]} disabled={locked} onPress={() => setDay(addDays(date, 1))}><Text style={s.btnGhostText}>›</Text></Pressable>
          </View>
          {locked ? <Text style={s.err}>🔒 O'zgartirish muddati o'tgan ({cur.lock_at} gacha edi) — o'zgartirish uchun rahbarga ayting.</Text>
            : <Text style={s.muted}>{cur ? `Bu buyurtmani ${cur.lock_at} gacha o'zgartirish mumkin.` : `Kamida ${data.settings.min_visit_days} kundan keyin.`}</Text>}
        </View>
        <View style={[s.card, { gap: 2 }]}>
          <Text style={[s.muted, { marginBottom: 4 }]}>Mahsulotlar</Text>
          {offer.map((p) => (
            <QtyLine key={p.id} name={p.name} unit={p.unit} box={p.box} value={values[p.id] ?? ''}
              onChange={(v) => !locked && setQty({ ...values, [p.id]: v })} />
          ))}
          <Text style={[s.text, { textAlign: 'right', marginTop: 6, fontWeight: '700' }]}>Jami: {fmtQty(total)}</Text>
        </View>
        {!locked && <Btn title={busy ? 'Saqlanmoqda…' : cur ? 'Buyurtmani saqlash' : 'Buyurtma berish'} onPress={save} disabled={busy || !lines.length} />}
        {!locked && cur && <Btn title="Buyurtmani bekor qilish" kind="ghost" onPress={cancel} />}
      </ScrollView>
    </View>
  );
}

function Row({ name, unit, hint, value, onChange, warn }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
      <View style={{ flex: 1 }}>
        <Text style={s.text}>{name}</Text>
        {!!hint && <Text style={{ fontSize: 13, color: warn ? C.err : C.muted }}>{hint}</Text>}
      </View>
      <TextInput style={[s.input, { width: 92, paddingVertical: 8, fontSize: 18, textAlign: 'right' }, warn && { borderColor: C.err }]} keyboardType="decimal-pad"
        value={value} {...kioskField(value, onChange)} placeholder="0" placeholderTextColor={C.placeholder} />
      <Text style={[s.muted, { width: 34 }]}>{unit}</Text>
    </View>
  );
}
const Line = ({ k, v, bold, color }) => (
  <View style={{ flexDirection: 'row', paddingVertical: 3 }}>
    <Text style={[s.text, { flex: 1 }]}>{k}</Text><Text style={[s.text, { fontWeight: bold ? '700' : '500', color: color ?? C.text }]}>{v}</Text>
  </View>
);

// The visit in one shop: 1) returns, 2) sale, 3) payment, then the summary and the
// next order. Or "no visit" with a reason.
export function AgentShop({ shopId, onBack, onDone, onOrder }) {
  const { data: b, err, load } = useLoad(loadBoard, []);
  const [ret, setRet] = useState({});
  const [sale, setSale] = useState(null);
  const [pay, setPay] = useState({ cash: '', card: '', bank: '' });
  const [skip, setSkip] = useState(null); // { reason, action }
  const [busy, setBusy] = useState(false);
  const sh = b?.shops.find((x) => x.id === shopId);
  if (!b || !sh) return <View style={{ flex: 1 }}><Header title="Do'kon" onBack={onBack} /><Err err={err || (b ? "Do'kon topilmadi" : '')} /></View>;
  const order = todayOrder(b, sh);
  const prod = Object.fromEntries(b.products.map((p) => [p.id, p]));
  const orderQty = (pid) => (order ? order.lines.filter((l) => l.product_id === pid).reduce((a, l) => a + l.qty, 0) : 0);
  const saleVals = sale ?? Object.fromEntries((order?.lines ?? []).map((l) => [l.product_id, String(l.qty)]));
  // returns: what the shop got last time (no limit if it never bought in the system)
  const retList = (sh.last_sale ? Object.keys(sh.last_sale).map(Number).filter((pid) => prod[pid]) : b.products.map((p) => p.id)).filter((pid) => sh.prices[pid] != null);
  const saleList = [...new Set([...(order?.lines ?? []).map((l) => l.product_id), ...b.products.map((p) => p.id).filter((pid) => allowedFor(b, sh, pid) > 0 && sh.prices[pid] != null)])].filter((pid) => prod[pid]);
  const retLines = retList.map((pid) => ({ productId: pid, qty: toNumber(ret[pid] || 0) })).filter((l) => l.qty > 0);
  const saleLines = saleList.map((pid) => ({ productId: pid, qty: toNumber(saleVals[pid] || 0) })).filter((l) => l.qty > 0);
  const retPrice = (pid) => sh.prices[pid] ?? sh.last_sale?.[pid]?.price ?? 0;
  const returnsSum = r2(retLines.reduce((a, l) => a + l.qty * retPrice(l.productId), 0));
  const saleSum = r2(saleLines.reduce((a, l) => a + l.qty * (sh.prices[l.productId] ?? 0), 0));
  const paid = r2(toNumber(pay.cash || 0) + toNumber(pay.card || 0) + toNumber(pay.bank || 0));
  const after = r2(sh.balance + saleSum - returnsSum - paid);
  const overRet = retLines.find((l) => sh.last_sale && l.qty > (sh.last_sale[l.productId]?.qty ?? 0));
  const overSale = saleLines.find((l) => l.qty > allowedFor(b, sh, l.productId) + 0.0005);
  const noPrice = saleLines.find((l) => sh.prices[l.productId] == null);

  const submit = async (body, label, msg) => {
    setBusy(true);
    try {
      const v = { uuid: randomUUID(), customerId: sh.id, day: b.today, at: new Date().toISOString(), ...body };
      const r = await api.send('POST', '/api/erp/sales/visits', v, label);
      rememberVisit({ ...v, saleSum, returnsSum, paid });
      onDone(r.queued ? `Internet yo'q — tashrif navbatda, internet chiqqanda o'zi yuboriladi. ${msg}` : msg, !body.skip);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  const finish = () => ask('Tashrifni yakunlash', `Qaytarildi: ${fmtMoney(returnsSum)}\nSotildi: ${fmtMoney(saleSum)}\nTo'landi: ${fmtMoney(paid)}\nQarz: ${fmtMoney(sh.balance)} → ${fmtMoney(after)}`, 'Yakunlash',
    () => submit({ returns: retLines, sale: saleLines, payment: { cash: toNumber(pay.cash || 0), card: toNumber(pay.card || 0), bank: toNumber(pay.bank || 0) } },
      `Tashrif: ${sh.name}`, `${sh.name}: tashrif yakunlandi. Endi keyingi buyurtma.`));

  const vs = sh.visit;
  return (
    <View style={{ flex: 1 }}>
      <Header title={sh.name} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12 }} keyboardShouldPersistTaps="handled">
        <View style={[s.card, { gap: 4 }]}>
          {!!(sh.owner || sh.phone) && <Text style={s.text}>{[sh.owner, sh.phone].filter(Boolean).join(' · ')}</Text>}
          {!!sh.address && <Text style={s.muted}>{sh.address}</Text>}
          <Text style={s.text}>Qarzi: <Text style={{ fontWeight: '700', color: sh.balance > 0 ? C.err : C.text }}>{fmtMoney(sh.balance)}</Text>
            {sh.credit_limit != null ? <Text style={s.muted}>{`  ·  limit ${fmtMoney(sh.credit_limit)}`}</Text> : null}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {sh.lat != null && <Btn title="🧭 Yo'l" kind="ghost" style={{ flex: 1 }} onPress={() => openRoute(sh)} />}
            <Btn title="Keyingi buyurtma" kind="ghost" style={{ flex: 1 }} onPress={() => onOrder(sh.id)} />
          </View>
        </View>
        {vs ? (
          <View style={[s.card, { gap: 2 }]}>
            <Text style={[s.h2, { marginBottom: 4 }]}>{vs.status === 'skipped' ? "Bugun tashrif bo'lmadi" : 'Bugungi tashrif yakuni'}{vs.local ? ' ⏳' : ''}</Text>
            {vs.status === 'skipped' ? <Text style={s.text}>Sabab: {vs.skip_reason}</Text> : (
              <>
                <Line k="Qaytarildi (muddati o'tgan)" v={`− ${fmtMoney(vs.returns_sum)}`} />
                <Line k="Sotildi" v={`+ ${fmtMoney(vs.sale_sum)}`} />
                <Line k="To'landi" v={`− ${fmtMoney(vs.paid)}`} />
                <Line k="Qarz" v={`${fmtMoney(vs.debt_before)} → ${fmtMoney(vs.debt_after)}`} bold color={vs.debt_after > 0 ? C.err : C.text} />
              </>
            )}
            {vs.local && <Text style={s.muted}>⏳ Internet chiqqanda yuboriladi</Text>}
          </View>
        ) : skip ? (
          <View style={[s.card, { gap: 10 }]}>
            <Text style={s.h2}>Tashrif bo'lmadi — sababi</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {(b.skipReasons ?? []).map((r) => <Chip key={r} label={r} on={skip.reason === r} onPress={() => setSkip({ ...skip, reason: r })} />)}
            </View>
            {!!order && (
              <>
                <Text style={s.muted}>Bugungi buyurtma ({fmtQty(order.total)}) — mahsuloti zaxiraga tushadi:</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Chip label="Ertaga ko'chirish" on={skip.action !== 'cancel'} onPress={() => setSkip({ ...skip, action: 'move' })} />
                  <Chip label="Bekor qilish" on={skip.action === 'cancel'} onPress={() => setSkip({ ...skip, action: 'cancel' })} />
                </View>
              </>
            )}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Btn title="Orqaga" kind="ghost" style={{ flex: 1 }} onPress={() => setSkip(null)} />
              <Btn title="Saqlash" style={{ flex: 1 }} disabled={busy || !skip.reason}
                onPress={() => submit({ skip: true, skipReason: skip.reason, orderAction: skip.action === 'cancel' ? 'cancel' : 'move' }, `Tashrif bo'lmadi: ${sh.name}`, `${sh.name}: tashrif bo'lmadi`)} />
            </View>
          </View>
        ) : (
          <>
            <View style={[s.card, { gap: 2 }]}>
              <Text style={s.h2}>1. Qaytarish (muddati o'tgan)</Text>
              <Text style={s.muted}>{sh.last_sale ? "Do'kondagi hamma eski mahsulotni oling. Har biridan o'tgan safar sotilganidan ko'p bo'lmaydi." : "Bu do'konga tizimda hali sotilmagan — cheklov yo'q."}</Text>
              {retList.map((pid) => (
                <Row key={pid} name={prod[pid].name} unit={prod[pid].unit} value={ret[pid] ?? ''} onChange={(v) => setRet({ ...ret, [pid]: v })}
                  hint={sh.last_sale ? `o'tgan safar ${fmtQty(sh.last_sale[pid].qty)} · ${fmtMoney(retPrice(pid))}` : `${fmtMoney(retPrice(pid))}`}
                  warn={!!sh.last_sale && toNumber(ret[pid] || 0) > sh.last_sale[pid].qty} />
              ))}
              <Text style={[s.text, { textAlign: 'right', marginTop: 6 }]}>Qaytarildi: <Text style={{ fontWeight: '700' }}>{fmtMoney(returnsSum)}</Text></Text>
            </View>
            <View style={[s.card, { gap: 2 }]}>
              <Text style={s.h2}>2. Sotuv</Text>
              {!saleList.length && <Text style={s.muted}>Mashinada bu do'konga beriladigan mahsulot yo'q.</Text>}
              {saleList.map((pid) => {
                const al = allowedFor(b, sh, pid);
                const q = toNumber(saleVals[pid] || 0);
                const priceTxt = sh.prices[pid] == null ? "narx yo'q" : fmtMoney(sh.prices[pid]);
                return <Row key={pid} name={prod[pid].name} unit={prod[pid].unit} value={saleVals[pid] ?? ''} onChange={(v) => setSale({ ...saleVals, [pid]: v })}
                  hint={`${orderQty(pid) ? `buyurtma ${fmtQty(orderQty(pid))} · ` : 'zaxiradan · '}ko'pi bilan ${fmtQty(al)} · ${priceTxt}`}
                  warn={q > al + 0.0005 || (q > 0 && sh.prices[pid] == null)} />;
              })}
              <Text style={[s.text, { textAlign: 'right', marginTop: 6 }]}>Sotildi: <Text style={{ fontWeight: '700' }}>{fmtMoney(saleSum)}</Text></Text>
            </View>
            <View style={[s.card, { gap: 2 }]}>
              <Text style={s.h2}>3. To'lov</Text>
              <Row name="Naqd (agent kassasiga)" unit="so'm" value={pay.cash} onChange={(v) => setPay({ ...pay, cash: v })} />
              <Row name="Karta (asosiy kassaga)" unit="so'm" value={pay.card} onChange={(v) => setPay({ ...pay, card: v })} />
              <Row name="Bank o'tkazma (asosiy kassaga)" unit="so'm" value={pay.bank} onChange={(v) => setPay({ ...pay, bank: v })} />
            </View>
            <View style={[s.card, { gap: 2 }]}>
              <Text style={[s.h2, { marginBottom: 4 }]}>Tashrif yakuni</Text>
              <Line k="Oldingi qarz" v={fmtMoney(sh.balance)} />
              <Line k="Qaytarildi" v={`− ${fmtMoney(returnsSum)}`} />
              <Line k="Sotildi" v={`+ ${fmtMoney(saleSum)}`} />
              <Line k="To'landi" v={`− ${fmtMoney(paid)}`} />
              <Line k="Qolgan qarz" v={fmtMoney(after)} bold color={after > 0 ? C.err : C.text} />
            </View>
            {!!overRet && <Text style={s.err}>Qaytarish: {prod[overRet.productId].name} — o'tgan safar sotilganidan ko'p</Text>}
            {!!overSale && <Text style={s.err}>Sotuv: {prod[overSale.productId].name} — mashinada / zaxirada yetarli emas</Text>}
            {!!noPrice && <Text style={s.err}>{prod[noPrice.productId].name}: narx belgilanmagan</Text>}
            <Btn title={busy ? 'Saqlanmoqda…' : 'Tashrifni yakunlash'} onPress={finish}
              disabled={busy || !!overRet || !!overSale || !!noPrice || !(retLines.length || saleLines.length || paid > 0)} />
            <Btn title="Tashrif bo'lmadi" kind="ghost" onPress={() => setSkip({ reason: null, action: 'move' })} />
          </>
        )}
        <Pressable onPress={load}><Text style={[s.muted, { textAlign: 'center', padding: 8 }]}>↻ Yangilash</Text></Pressable>
      </ScrollView>
    </View>
  );
}
