import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as api from '../api';
import { ask, notify } from '../dialog';
import { Btn, Err, Header, PickSheet, toNumber, useLoad, FORM } from '../components';
import { C, fmtQty, s } from '../ui';
import { shareFill } from '../fillshare';
import { Num, PackBadge, PourWarn, Workers, altOptions, myTeam, pourRangeOf } from './Production';

// Quyish / Qadoqlash: the tables shared by the pour of one product and "Multi quyish"
// (several products of one quyma in one go, 2026-12-25).

const prod = (method, path, body) => api.erp(method, `/prod${path}`, body);
const r3 = (n) => Math.round(n * 1000) / 1000;
const PACK = new Set(['pack', 'label']);
const WASHED = '#2563eb';
const STAGE_C = '#ca8a04';
const HOLD_MS = 1500;
export const NO_STOCK = "Ochiq partiyada yetarli mahsulot yo'q";

const perText = (lim, g) => [g > 0 ? `standart ${fmtQty(g)} gr` : null, lim && (lim.lo != null || lim.hi != null) ? `ruxsat ${lim.lo ?? 0}–${lim.hi ?? '∞'}` : null].filter(Boolean).join(', ');
const limOf = (x) => { // the product's limit in grams, from its pour_limit around the reference weight
  const g = x.out_netto_g; const l = x.pour_limit;
  return { g, lo: l && l.minus != null ? r3(g - l.minus) : null, hi: l && l.plus != null ? r3(g + l.plus) : null };
};

// rows: [{ key, name, src (pour_limit, out_netto_g), units (typed), hint, kg }]; onUnits(key, v)
// "1 donaga": green inside the limit, red outside, grey when the product has none
export function PourTable({ rows, onUnits, showKg, children }) {
  const wide = useWindowDimensions().width >= 640;
  const cell = { width: wide ? 100 : undefined, flex: wide ? undefined : 1, alignItems: 'flex-end' };
  return (
    <View style={[s.card, { gap: 4 }]}>
      {wide && (
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
          <Text style={[s.muted, { flex: 1 }]}>Mahsulot</Text>
          <Text style={[s.muted, { width: 156, textAlign: 'right' }]}>Nechta dona</Text>
          {showKg && <Text style={[s.muted, { width: 100, textAlign: 'right' }]}>Quyma, kg</Text>}
          <Text style={[s.muted, { width: 100, textAlign: 'right' }]}>1 donaga</Text>
        </View>
      )}
      {rows.map((x) => {
        const n = toNumber(x.units || 0) || toNumber(x.hint || 0);
        const l = limOf(x.src);
        const pr = pourRangeOf(x.src.pour_limit, x.src.out_netto_g, x.kg);
        const on = n > 0 && x.kg > 0;
        const bad = on && !!pr && (n < pr.min || (pr.max != null && n > pr.max));
        const tone = !on || !pr ? C.muted : bad ? C.err : C.ok;
        const sub = perText(l, l.g);
        return (
          <View key={x.key} style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? 10 : 6, alignItems: wide ? 'center' : 'stretch', paddingVertical: 8, borderTopWidth: 1, borderColor: C.line }}>
            <View style={wide ? { flex: 1 } : null}>
              <Text style={[s.text, { fontWeight: '700' }]}>{x.name}</Text>
              {!!sub && <Text style={{ color: C.muted, fontSize: 13 }}>{sub}</Text>}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Num value={x.units} onChange={(v) => onUnits(x.key, v)} unit="dona" placeholder={x.hint ? String(x.hint) : '0'} />
              {showKg && <View style={cell}><Text style={[s.text, { fontWeight: '700' }, !(x.kg > 0) && { color: C.muted }]}>{x.kg > 0 ? `${r3(x.kg)}${wide ? '' : ' kg'}` : '—'}</Text></View>}
              <View style={cell}><Text style={{ color: tone, fontSize: 17, fontWeight: '800' }}>{on ? `${fmtQty(Math.round((x.kg * 1000) / n))} gr` : '—'}</Text></View>
            </View>
          </View>
        );
      })}
      {children}
    </View>
  );
}

// Containers and labels follow the count. Part of them may be washed: "Yuvilgan" opens a number,
// the rest is new. groups: [{ key, name, used, lines: [{ id, name, swap }], washed (typed or undefined) }]
export function PackTable({ groups, onWashed, onSwap }) {
  const shown = groups.filter((g) => g.lines.length);
  if (!shown.length) return null;
  return (
    <View style={[s.card, { gap: 4 }]}>
      <Text style={s.muted}>Idish va etiketkalar soniga qarab o'zi ayriladi</Text>
      {shown.map((g) => {
        const open = g.washed != null;
        const washed = open ? Math.min(toNumber(g.washed || 0), g.used) : 0;
        return (
          <View key={g.key} style={{ borderTopWidth: 1, borderColor: C.line, paddingVertical: 8, gap: 8 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <View style={{ flexGrow: 1, flexBasis: 180, gap: 4 }}>
                {shown.length > 1 && <Text style={[s.text, { fontWeight: '600' }]}>{g.name}</Text>}
                {g.lines.map((l) => (
                  <Pressable key={l.id} disabled={!l.swap || !onSwap} onPress={() => onSwap?.(g.key, l.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text style={shown.length > 1 ? s.muted : s.text}>{l.name}</Text>
                    {l.swap && !!onSwap && <Text style={{ color: C.accent, fontSize: 17, fontWeight: '700', borderWidth: 1, borderColor: C.accent, borderRadius: 8, paddingHorizontal: 7 }}>⇄</Text>}
                    {l.pick && <Text style={{ color: C.warn, fontSize: 13 }}>variantini tanlang</Text>}
                  </Pressable>
                ))}
              </View>
              <PackBadge used={g.used} washed={washed} />
              <Text style={[s.text, { fontWeight: '700' }]}>{fmtQty(g.used)} dona</Text>
              {!open && (
                <Pressable onPress={() => onWashed(g.key, '')} style={({ pressed }) => [{ borderWidth: 1, borderColor: WASHED, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 }, pressed && { opacity: 0.6 }]}>
                  <Text style={{ color: WASHED, fontWeight: '600' }}>⇄ Yuvilgan</Text>
                </Pressable>
              )}
            </View>
            {open && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
                <Text style={{ color: WASHED }}>Yuvilgani (qolgani yangi):</Text>
                <Num value={g.washed} unit="dona" onChange={(v) => onWashed(g.key, v)} />
                <Pressable onPress={() => onWashed(g.key, String(g.used || ''))} hitSlop={6}><Text style={{ color: WASHED, fontWeight: '600' }}>Hammasi</Text></Pressable>
                <Pressable onPress={() => onWashed(g.key, undefined)} hitSlop={10} accessibilityLabel="Yuvilgan emas"><Text style={{ color: C.err, fontSize: 18, paddingHorizontal: 6 }}>✕</Text></Pressable>
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

// A start / finish button that is closed by the open partiya: dim, and pressing it says why.
export function StockBtn({ short, ...p }) {
  if (!short) return <Btn {...p} />;
  return <Btn {...p} disabled={false} style={{ opacity: 0.4 }} onPress={() => notify(NO_STOCK, short)} />;
}
export const shortText = (name, free, need, unit = 'kg') => `${name}: bosqichda ${fmtQty(Math.max(0, free))} ${unit}, siz ${fmtQty(need)} ${unit} yozdingiz.`;

// A product on the board: a short press opens its ordinary pour, 1,5 seconds marks it for the multi one.
export function HoldChip({ on, dim, holdable, onPress, onHold, style, children }) {
  const w = useRef(new Animated.Value(0)).current;
  const stop = () => { w.stopAnimation(); w.setValue(0); };
  useEffect(() => stop, []);
  return (
    <Pressable onPress={onPress} disabled={dim} delayLongPress={HOLD_MS} onLongPress={holdable ? () => { stop(); onHold(); } : undefined}
      onPressIn={() => { if (holdable) Animated.timing(w, { toValue: 1, duration: HOLD_MS, useNativeDriver: false }).start(); }} onPressOut={stop}
      style={({ pressed }) => [style, { overflow: 'hidden', userSelect: 'none' }, on && { backgroundColor: C.accent, borderColor: C.accent }, dim && { opacity: 0.35 }, pressed && !holdable && { opacity: 0.6 }]}>
      <Animated.View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: C.accent, opacity: 0.18, width: w.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }} />
      {children}
    </Pressable>
  );
}

const refOf = (x) => { const l = limOf(x); return { g: l.g || 0, lo: l.lo, hi: l.hi }; };
const canShare = (rows) => rows.every((x) => x.n > 0 && x.src.out_netto_g > 0);
const shares = (rows, kg) => (canShare(rows) && kg > 0 ? shareFill(rows.map((x) => ({ n: x.n, ...refOf(x.src) })), kg) : rows.map(() => 0));
const hintKg = (rows) => (canShare(rows) ? r3(rows.reduce((a, x) => a + x.n * x.src.out_netto_g, 0) / 1000) : 0);

// the one quyma row under the products
function FillRow({ name, unit, avail, kg, onKg, hint }) {
  const used = toNumber(kg || 0);
  const left = avail == null ? null : r3(avail - used);
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, borderTopWidth: 2, borderColor: C.text, paddingTop: 10, marginTop: 4 }}>
      <View style={{ flexGrow: 1, flexBasis: 200 }}>
        <Text style={[s.text, { fontWeight: '700' }]}>{name}</Text>
        {avail != null && (
          <Text style={{ color: STAGE_C, fontSize: 16, fontWeight: '800' }}>Bosqichda: {fmtQty(avail)} {unit}
            {used > 0 && <Text style={{ color: left < 0 ? C.err : C.warn, fontSize: 15, fontWeight: '600' }}>{'    '}Qoladi: {fmtQty(left)}</Text>}
          </Text>
        )}
      </View>
      <Num value={kg} onChange={onKg} unit={unit} placeholder={hint > 0 ? String(hint) : '0'} />
    </View>
  );
}
const Warns = ({ rows, kg }) => rows.map((x, i) => {
  const lim = pourRangeOf(x.src.pour_limit, x.src.out_netto_g, kg[i]);
  return <PourWarn key={x.key} name={x.name} lim={lim} kg={kg[i]} count={x.n} tail={i === rows.length - 1} />;
});

// ---------------------------------------------------------------- Multi quyish: start
// items: the board's rows of the chosen products (one quyma); waiting: that quyma, avail: how much of it is there
export function MultiNew({ stageId, items, waiting, avail, onBack, onDone }) {
  const { data, err } = useLoad(() => Promise.all(items.map((w) => prod('GET', `/recipes/${w.recipe_id}?productId=${w.product_id}`))), []);
  const [units, setUnits] = useState({});
  const [washed, setWashed] = useState({});
  const [swap, setSwap] = useState({}); // line key → the chosen container / label
  const [altFor, setAltFor] = useState(null);
  const [kg, setKg] = useState('');
  const [busy, setBusy] = useState(false);
  const [uuid] = useState(() => randomUUID());
  const rows = (data ?? []).map((r, i) => {
    const w = items[i];
    const packs = r.lines.filter((l) => PACK.has(l.product_kind)).map((l) => {
      const key = `${w.product_id}:${l.id}`;
      const pid = swap[key] ?? l.product_id;
      const opts = altOptions({ l, pid });
      return { l, key, pid, opts, name: opts.find((o) => o.key === pid)?.label ?? l.product, pick: l.variants.length > 0 && !opts.some((o) => o.key === pid) };
    });
    return { key: w.product_id, name: w.product, src: r, n: toNumber(units[w.product_id] || 0), packs };
  });
  const used = toNumber(kg || 0);
  const part = shares(rows, used);
  const ready = rows.length > 0 && rows.every((x) => x.n > 0) && used > 0;
  const held = !!waiting.common && items.some((w) => !w.stock);
  const short = ready && held && avail != null && used > avail + 0.0005 ? shortText(waiting.product, avail, used, waiting.unit) : null;
  const start = async () => {
    setBusy(true);
    try {
      const m = await api.send('POST', '/api/erp/prod/multi', { uuid, stageId, qty: used, items: rows.map((x) => ({
        productId: x.key, units: x.n, lines: x.packs.map((p) => ({ lineId: p.l.id, productId: p.pid, ...(toNumber(washed[x.key] || 0) > 0 ? { washed: Math.min(toNumber(washed[x.key]), x.n) } : {}) })) })) },
        `Multi quyish: ${rows.map((x) => x.name).join(' + ')}`);
      if (m.queued) { notify("Navbatga qo'yildi", "Internet yo'q — ish internet chiqqanda o'zi ochiladi. Keyin uni ro'yxatdan topib yakunlaysiz."); onBack(); return; }
      onDone(m.id);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  const alt = altFor && rows.flatMap((x) => x.packs).find((p) => p.key === altFor);
  return (
    <View style={{ flex: 1 }}>
      <Header title="Multi quyish" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...FORM }} keyboardShouldPersistTaps="handled">
        <Err err={err} />
        {!!data && (
          <>
            <PourTable showKg rows={rows.map((x, i) => ({ ...x, units: units[x.key] ?? '', kg: part[i] }))} onUnits={(k, v) => setUnits((o) => ({ ...o, [k]: v }))}>
              <FillRow name={waiting.product} unit={waiting.unit} avail={avail} kg={kg} onKg={setKg} hint={hintKg(rows)} />
            </PourTable>
            <PackTable groups={rows.map((x) => ({ key: x.key, name: x.name, used: x.n, washed: washed[x.key], lines: x.packs.map((p) => ({ id: p.key, name: p.name, swap: p.opts.length > 1, pick: p.pick })) }))}
              onWashed={(k, v) => setWashed((o) => ({ ...o, [k]: v }))} onSwap={(k, id) => setAltFor(id)} />
            {!canShare(rows.map((x) => ({ ...x, n: 1 }))) && <Text style={{ color: C.err }}>Mahsulotning vazni (netto) yozilmagan, taqsimlab bo'lmaydi. Rahbar mahsulot kartasida yozsin.</Text>}
            {!(used > 0) && rows.every((x) => x.n > 0) && <Text style={{ color: C.warn }}>Sarflangan quyma miqdorini kiriting</Text>}
            <StockBtn title={busy ? '...' : 'Boshlash'} short={short} onPress={start} disabled={busy || !ready || !canShare(rows)} />
            <Warns rows={rows} kg={part} />
          </>
        )}
        <PickSheet visible={!!alt} title={alt ? `${alt.l.product} — o'rniga` : ''} placeholder="🔍  Nomi" items={alt?.opts ?? []}
          onPick={(o) => { setSwap((v) => ({ ...v, [altFor]: o.key })); setAltFor(null); }} onClose={() => setAltFor(null)} />
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------- Multi quyish: finish
export function MultiTask({ id, onBack, onDone }) {
  const { data, err, load } = useLoad(() => Promise.all([prod('GET', `/multi/${id}`), api.erp('GET', '/meta')]), [id]);
  const [units, setUnits] = useState({});
  const [washed, setWashed] = useState({});
  const [kg, setKg] = useState(null);
  const [workers, setWorkers] = useState(null);
  const [busy, setBusy] = useState(false);
  const [m, meta] = data ?? [];
  if (!m) return <View style={{ flex: 1 }}><Header title="Multi quyish" onBack={onBack} /><Err err={err} /></View>;
  const team = workers ?? myTeam();
  const typedKg = kg ?? String(m.qty);
  const used = toNumber(typedKg || 0);
  const rows = m.items.map((t) => {
    const v = units[t.product_id] ?? String(t.factor);
    const packs = t.plan.filter((l) => PACK.has(l.product_kind));
    const w0 = Math.max(0, ...packs.map((l) => l.washed ?? 0));
    return { key: t.product_id, name: t.product, src: t, v, n: toNumber(v || 0), packs, washed: t.product_id in washed ? washed[t.product_id] : w0 > 0 ? String(w0) : undefined };
  });
  const part = shares(rows, used);
  const ready = rows.every((x) => x.n > 0) && used > 0;
  const short = ready && m.held && m.fill.common && m.fill.free != null && used > m.fill.free + 0.0005 ? shortText(m.fill.product, m.fill.free, used, m.fill.unit) : null;
  const open = m.status === 'open';
  const finish = async () => {
    setBusy(true);
    try {
      const r = await api.send('POST', `/api/erp/prod/multi/${m.id}/complete`, { qty: used, ...(m.paid ? { workers: team } : {}),
        items: rows.map((x) => ({ productId: x.key, units: x.n, washed: Math.min(toNumber(x.washed || 0), x.n) })) }, `Yakunlash: ${rows.map((x) => x.name).join(' + ')}`);
      onDone(r.queued ? "Multi quyish: internet yo'q — navbatga qo'yildi, internet chiqqanda o'zi yuboriladi" : `${r.batches.map((b) => `${b.label} · ${b.product} ${fmtQty(b.current)} ${b.unit}`).join(', ')} — keyingi bosqichga o'tdi`);
    } catch (e) { notify('Xatolik', e.message); load(); } finally { setBusy(false); }
  };
  const cancel = () => ask('Bekor qilish', `Multi quyish bekor qilinsinmi? ${rows.map((x) => x.name).join(', ')}`, 'Ha', async () => {
    try { await prod('POST', `/multi/${m.id}/cancel`, { reason: 'Xodim bekor qildi' }); onDone('Multi quyish bekor qilindi'); } catch (e) { notify('Xatolik', e.message); }
  });
  return (
    <View style={{ flex: 1 }}>
      <Header title="Multi quyish" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...FORM }} keyboardShouldPersistTaps="handled">
        {!open ? <Text style={s.muted}>Bu ish yakunlangan</Text> : (
          <>
            <PourTable showKg rows={rows.map((x, i) => ({ ...x, units: x.v, kg: part[i] }))} onUnits={(k, v) => setUnits((o) => ({ ...o, [k]: v }))}>
              <FillRow name={m.fill.product} unit={m.fill.unit} avail={m.fill.free} kg={typedKg} onKg={setKg} hint={0} />
            </PourTable>
            <PackTable groups={rows.map((x) => ({ key: x.key, name: x.name, used: x.n, washed: x.washed, lines: x.packs.map((l) => ({ id: l.productId, name: l.product })) }))}
              onWashed={(k, v) => setWashed((o) => ({ ...o, [k]: v }))} />
            {m.paid && <Workers staff={meta?.staff} team={team} setTeam={setWorkers} />}
            <Warns rows={rows} kg={part} />
            <StockBtn title={busy ? '...' : 'Yakunlash'} short={short} onPress={finish} disabled={busy || !ready || (m.paid && !team.length)} />
            <Btn title="Bekor qilish" kind="warn" onPress={cancel} />
          </>
        )}
      </ScrollView>
    </View>
  );
}
