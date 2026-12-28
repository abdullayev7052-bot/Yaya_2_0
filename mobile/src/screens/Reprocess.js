import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as api from '../api';
import { ask, notify } from '../dialog';
import { Btn, Chip, Err, Header, PickSheet, SearchBar, fmtDT, kioskField, textMatch, toNumber, todayLocal, useLoad, READABLE } from '../components';
import { C, fmtQty, s } from '../ui';

// Yaroqli / Yaroqsiz qayta ishlash (the reprocessor; the app and the monoblock).
// 1. Boshlash: products are picked from "Vozvrat ombori" (or all of them at once).
// 2. Yakunlash: for each product the containers and labels that came out (suggested from
//    its Tex karta) and the kg of the recycled product; containers / labels that did not
//    come out are told with a reason (and the person, when it is their fault).
// No sums anywhere — the server does not send them to staff.

const prod = (method, path, body) => api.erp(method, `/prod${path}`, body);
let stages = null;
export async function loadReprocessStages() {
  try { stages = await prod('GET', '/reprocess/stages'); } catch { stages = []; }
  return stages;
}
export const canReprocess = () => (stages?.length ?? 0) > 0;
const r3 = (n) => Math.round(n * 1000) / 1000;

function Num({ value, onChange, unit, width = 110 }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <TextInput style={[s.input, { width, paddingVertical: 8, fontSize: 18, textAlign: 'right' }]} keyboardType="decimal-pad" value={String(value ?? '')}
        {...kioskField(value, onChange)} placeholder="0" placeholderTextColor={C.placeholder} />
      {!!unit && <Text style={[s.muted, { minWidth: 34 }]}>{unit}</Text>}
    </View>
  );
}

export function Reprocess({ tick, onDone }) {
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const list = stages ?? [];
  const [stageId, setStageId] = useState(list[0]?.id ?? null);
  const [openId, setOpenId] = useState(null);
  const [q, setQ] = useState('');
  const [cart, setCart] = useState({}); // productId → qty text
  const [busy, setBusy] = useState(false);
  const { data: prods, err, busy: loading, load } = useLoad(() => (stageId ? prod('GET', `/reprocess/products?stageId=${stageId}`) : Promise.resolve([])), [stageId, tick]);
  const { data: open, load: reloadOpen } = useLoad(() => (stageId ? prod('GET', `/reprocess?phase=open&stageId=${stageId}`) : Promise.resolve([])), [stageId, tick]);
  const { data: today, load: reloadToday } = useLoad(() => (stageId ? prod('GET', `/reprocess?stageId=${stageId}&from=${todayLocal()}&to=${todayLocal()}`) : Promise.resolve([])), [stageId, tick]);
  const reloadAll = () => { load(); reloadOpen(); reloadToday(); };

  if (!list.length) return <View style={{ padding: 16 }}><Text style={s.muted}>Siz qayta ishlash bosqichiga biriktirilmagansiz.</Text></View>;
  if (openId) return <Finish id={openId} onBack={() => { setOpenId(null); reloadAll(); }} onDone={(m) => { setOpenId(null); reloadAll(); onDone(m); }} />;

  const ready = (prods ?? []).filter((p) => p.ready);
  const shown = (prods ?? []).filter((p) => !q.trim() || textMatch(p.name, q));
  const lines = Object.entries(cart).map(([id, v]) => ({ p: (prods ?? []).find((x) => x.id === Number(id)), qty: toNumber(v || 0) })).filter((l) => l.p);
  const add = (p, n = 1) => setCart((c) => {
    const v = Math.max(0, Math.min(p.qty ?? Infinity, r3(toNumber(c[p.id] || 0) + n)));
    const x = { ...c };
    if (v > 0) x[p.id] = String(v); else delete x[p.id];
    return x;
  });
  const all = () => setCart(Object.fromEntries(ready.map((p) => [p.id, String(p.qty)])));
  const start = async () => {
    setBusy(true);
    try {
      const d = await api.send('POST', '/api/erp/prod/reprocess', { uuid: randomUUID(), stageId, lines: lines.filter((l) => l.qty > 0).map((l) => ({ productId: l.p.id, qty: l.qty })) }, `Qayta ishlash boshlash: ${lines.filter((l) => l.qty > 0).map((l) => l.p.name).join(', ')}`);
      setCart({});
      if (d.queued) { notify('Navbatga qo\'yildi', "Internet yo'q — qayta ishlash internet chiqqanda o'zi boshlanadi, keyin ro'yxatdan topib yakunlaysiz (⏳ belgisida ko'rinadi)."); return; }
      reloadAll();
      setOpenId(d.id);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...READABLE }} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={loading} onRefresh={reloadAll} />}>
      {list.length > 1 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{list.map((st) => <Chip key={st.id} label={st.name} on={st.id === stageId} onPress={() => { setStageId(st.id); setCart({}); }} />)}</View>}
      {!!(open ?? []).length && (
        <View style={[s.card, { gap: 6, borderColor: C.warn }]}>
          <Text style={s.h2}>Boshlangan — yakunlang</Text>
          {open.map((d) => (
            <Pressable key={d.id} onPress={() => setOpenId(d.id)} style={{ paddingVertical: 8, borderBottomWidth: 1, borderColor: C.line }}>
              <Text style={[s.text, { fontWeight: '600' }]}>{d.label} · {fmtDT(d.doc_date)} ›</Text>
              <Text style={s.muted}>{d.products.map((x) => `${x.product} × ${fmtQty(x.qty)}`).join(', ')}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <View style={{ flexDirection: wide ? 'row' : 'column', gap: 12 }}>
        <View style={{ gap: 8, flex: wide ? 3 : undefined }}>
          <Text style={s.h2}>Vozvrat omborida</Text>
          <SearchBar value={q} onChange={setQ} placeholder="🔍  Mahsulot nomi" />
          <Err err={err} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {shown.map((p) => (
              <Pressable key={p.id} disabled={!p.ready} onPress={() => add(p)}
                style={[s.card, { width: wide ? 180 : '47%', padding: 10, gap: 4, opacity: p.ready ? 1 : 0.5, borderWidth: cart[p.id] ? 2 : 1, borderColor: cart[p.id] ? C.accent : C.line }]}>
                <Text style={[s.text, { fontWeight: '600' }]} numberOfLines={2}>{p.name}</Text>
                <Text style={s.muted}>Bor: {fmtQty(p.qty)} {p.unit}</Text>
                {p.ready ? <Text style={s.muted} numberOfLines={1}>→ {p.fill}</Text> : <Text style={{ color: C.warn, fontSize: 12 }}>{p.why}</Text>}
                {!!cart[p.id] && <Text style={{ color: C.accent, fontWeight: '700' }}>× {cart[p.id]}</Text>}
              </Pressable>
            ))}
            {!shown.length && <Text style={s.muted}>Vozvrat omborida bu bosqichda qayta ishlanadigan mahsulot yo'q</Text>}
          </View>
        </View>
        <View style={[s.card, { gap: 8, flex: wide ? 2 : undefined, alignSelf: 'flex-start', width: wide ? undefined : '100%' }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={s.h2}>Qayta ishlashga</Text>
            {!!ready.length && <Pressable onPress={all} style={[s.btnGhost, { paddingVertical: 6, paddingHorizontal: 12 }]}><Text style={s.btnGhostText}>Hammasini tanlash</Text></Pressable>}
          </View>
          {lines.map((l) => (
            <View key={l.p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: 1, borderColor: C.line, paddingVertical: 6 }}>
              <Text style={[s.text, { flex: 1 }]} numberOfLines={2}>{l.p.name}</Text>
              <Pressable onPress={() => add(l.p, -1)} style={{ padding: 6 }}><Text style={{ fontSize: 22, color: C.accent }}>−</Text></Pressable>
              <TextInput value={cart[l.p.id]} keyboardType="numeric" {...kioskField(cart[l.p.id], (v) => setCart((c) => ({ ...c, [l.p.id]: v })))}
                style={[s.input, { width: 64, textAlign: 'center', paddingVertical: 6 }]} />
              <Pressable onPress={() => add(l.p, 1)} style={{ padding: 6 }}><Text style={{ fontSize: 22, color: C.accent }}>+</Text></Pressable>
            </View>
          ))}
          {!lines.length && <Text style={s.muted}>Olgan mahsulotlaringizni bosing</Text>}
          <Btn title={busy ? '...' : 'Boshlash'} onPress={start} disabled={busy || !lines.some((l) => l.qty > 0)} />
        </View>
      </View>
      <View style={[s.card, { gap: 6 }]}>
        <Text style={s.h2}>Bugun</Text>
        {(today ?? []).map((d) => (
          <Pressable key={d.id} disabled={d.phase !== 'open'} onPress={() => setOpenId(d.id)} style={{ paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
            <Text style={[s.text, d.phase === 'cancelled' && { textDecorationLine: 'line-through', color: C.muted }]}>
              {d.label} · {{ open: 'boshlangan', done: 'yakunlangan', cancelled: 'bekor qilingan' }[d.phase]} · {fmtDT(d.doc_date)}</Text>
            <Text style={s.muted}>{d.products.map((x) => `${x.product} × ${fmtQty(x.qty)}${x.fill[0] ? ` → ${fmtQty(x.fill[0].qty)} ${x.fill[0].unit} ${x.fill[0].product}` : ''}`).join(', ')}</Text>
          </Pressable>
        ))}
        {!(today ?? []).length && <Text style={s.muted}>Bugun qayta ishlash yo'q</Text>}
      </View>
    </ScrollView>
  );
}

// Containers / labels that did not come out: split among the reasons (the first one takes
// all until changed); a "Xodim hisobiga" reason asks whose fault it was.
function Missing({ what, missing, reasons, staff, val, setVal }) {
  const [pick, setPick] = useState(null);
  const qtyOf = (r, i) => (val[r.id]?.qty ?? (i === 0 && !Object.keys(val).length ? String(missing) : ''));
  const told = reasons.reduce((a, r, i) => a + toNumber(qtyOf(r, i) || 0), 0);
  const set = (r, patch) => setVal({ ...Object.fromEntries(reasons.map((x, j) => [x.id, { qty: qtyOf(x, j), user: val[x.id]?.user ?? null }])), [r.id]: { qty: qtyOf(r, reasons.indexOf(r)), user: val[r.id]?.user ?? null, ...patch } });
  return (
    <View style={{ gap: 6, borderWidth: 1, borderColor: C.warn, borderRadius: 8, padding: 8 }}>
      <Text style={[s.text, { fontWeight: '600' }]}>{fmtQty(missing)} ta {what} chiqmadi — nima bo'ldi?</Text>
      {reasons.map((r, i) => (
        <View key={r.id} style={{ gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={[s.text, { flex: 1 }]}>{r.name}{r.effect === 'staff' ? ' (xodim hisobiga)' : ''}</Text>
            <Num value={qtyOf(r, i)} unit="dona" width={80} onChange={(v) => set(r, { qty: v })} />
          </View>
          {r.effect === 'staff' && toNumber(qtyOf(r, i) || 0) > 0 && (
            <Pressable onPress={() => setPick(r)} style={[s.input, { paddingVertical: 8 }]}>
              <Text style={{ color: val[r.id]?.user ? C.text : C.warn }}>{val[r.id]?.user ? `Kim: ${staff.find((u) => u.id === val[r.id].user)?.name}` : 'Qaysi xodim hisobiga? — tanlang'}</Text>
            </Pressable>
          )}
        </View>
      ))}
      {Math.abs(told - missing) > 0.0005 && <Text style={s.err}>Jami {fmtQty(missing)} ta bo'lishi kerak (hozir {fmtQty(told)})</Text>}
      <PickSheet visible={!!pick} title="Kimning aybi?" items={staff.map((u) => ({ key: u.id, id: u.id, label: u.name }))}
        onPick={(it) => { set(pick, { user: it.id }); setPick(null); }} onClose={() => setPick(null)} />
    </View>
  );
}

export function Finish({ id, onBack, onDone }) {
  const { data: d, err, load } = useLoad(() => prod('GET', `/reprocess/${id}`), [id]);
  const { data: reasonsRaw } = useLoad(() => api.erp('GET', '/reasons?section=reprocess'), []);
  const { data: staffRaw } = useLoad(() => prod('GET', '/reprocess/staff'), []);
  const reasons = (reasonsRaw ?? []).filter((r) => r.active);
  const staff = staffRaw ?? [];
  const [v, setV] = useState({}); // lineId → { packs, labels, kg, lost: { pack: {reasonId: {qty, user}}, label: {...} } }
  const [busy, setBusy] = useState(false);
  if (!d) return <View style={{ flex: 1 }}><Header title="Qayta ishlash" onBack={onBack} /><Err err={err} /></View>;
  const val = (x, k, def) => v[x.line_id]?.[k] ?? String(def ?? '');
  // a container and its label come back stuck together: one number for both (and one set of reasons)
  const linked = (x) => !!(x.expect?.pack && x.expect?.label);
  // the same quyma from several products (e.g. Vozvrat qatiq): one total at the bottom, shared out
  // over the products by their expected kg
  const fills = Object.values(d.products.filter((x) => x.expect?.fill).reduce((g, x) => {
    const k = `${x.expect.fill}|${x.expect.fill_unit}`;
    (g[k] ??= { key: k, name: x.expect.fill, unit: x.expect.fill_unit, lines: [], expect: 0 }).lines.push(x);
    g[k].expect = r3(g[k].expect + (x.expect.kg || 0));
    return g;
  }, {}));
  const fillTotal = (f) => v[`fill:${f.key}`] ?? String(f.expect || '');
  const kgOf = (x) => {
    const f = fills.find((y) => y.lines.includes(x));
    if (!f) return 0;
    const tot = toNumber(fillTotal(f) || 0) || 0;
    const i = f.lines.indexOf(x);
    const share = (y) => (f.expect > 0 ? r3(tot * (y.expect.kg || 0) / f.expect) : r3(tot / f.lines.length));
    if (i < f.lines.length - 1) return share(x);
    return r3(tot - f.lines.slice(0, -1).reduce((a, y) => a + share(y), 0)); // the last takes what rounding left
  };
  const setF = (x, k, value) => setV((m) => ({ ...m, [x.line_id]: { ...m[x.line_id], [k]: value } }));
  const countOf = (x, part) => (linked(x) ? val(x, 'packs', x.expect.pack.qty) : val(x, part === 'pack' ? 'packs' : 'labels', x.expect?.[part]?.qty));
  const missingOf = (x, part) => {
    const e = x.expect?.[part];
    return e ? Math.max(0, r3(x.qty - toNumber(countOf(x, part) || 0))) : 0;
  };
  // what is told for a part, defaulting the whole gap to the first reason
  const lossesOf = (x, part) => {
    const m = missingOf(x, part);
    if (m <= 0) return [];
    const lv = v[x.line_id]?.lost?.[linked(x) ? 'pack' : part] ?? {};
    return reasons.map((r, i) => ({ part, reasonId: r.id, qty: toNumber(lv[r.id]?.qty ?? (i === 0 && !Object.keys(lv).length ? m : 0)) || 0, chargeUserId: lv[r.id]?.user ?? null, staff: r.effect === 'staff' }))
      .filter((l) => l.qty > 0);
  };
  const problems = d.products.flatMap((x) => (linked(x) ? ['pack'] : ['pack', 'label']).flatMap((part) => {
    const m = missingOf(x, part);
    const ls = lossesOf(x, part);
    const out = [];
    if (m > 0 && Math.abs(ls.reduce((a, l) => a + l.qty, 0) - m) > 0.0005) out.push(x.product);
    if (ls.some((l) => l.staff && !l.chargeUserId)) out.push(x.product);
    return out;
  }));
  const finish = () => ask('Yakunlash', `${d.label} yakunlansinmi? Idish va etiketkalar "Yuvilgan" bo'lib omborga, qayta ishlangan mahsulot o'z omboriga tushadi.`, 'Ha', async () => {
    setBusy(true);
    try {
      const res = await api.send('POST', `/api/erp/prod/reprocess/${d.id}/finish`, { lines: d.products.map((x) => ({
        lineId: x.line_id,
        ...(x.expect?.pack ? { packs: toNumber(countOf(x, 'pack') || 0) } : {}),
        ...(x.expect?.label ? { labels: toNumber(countOf(x, 'label') || 0) } : {}),
        kg: kgOf(x),
        losses: [...lossesOf(x, 'pack'), ...lossesOf(x, 'label')].map(({ staff: _s, ...l }) => l),
      })) }, `${d.label} yakunlash`);
      if (res.queued) { onDone(`${d.label}: Internet yo'q — navbatga qo'yildi, internet chiqqanda o'zi yuboriladi`); return; }
      onDone(`${res.label} yakunlandi`);
    } catch (e) { notify('Xatolik', e.message); load(); } finally { setBusy(false); }
  });
  const cancel = () => ask('Bekor qilish', `${d.label} bekor qilinsinmi? Mahsulotlar Vozvrat omboriga qaytadi.`, 'Ha', async () => {
    try { await prod('POST', `/reprocess/${d.id}/cancel`, { reason: 'Qayta ishlovchi bekor qildi' }); onDone(`${d.label} bekor qilindi`); } catch (e) { notify('Xatolik', e.message); }
  });
  const open = d.phase === 'open';
  return (
    <View style={{ flex: 1 }}>
      <Header title={`${d.label} · ${d.stage}`} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...READABLE }} keyboardShouldPersistTaps="handled">
        {!open && <Text style={s.muted}>Bu qayta ishlash {d.phase === 'done' ? 'yakunlangan' : 'bekor qilingan'}.</Text>}
        {d.products.map((x) => (
          <View key={x.line_id} style={[s.card, { gap: 8 }]}>
            <Text style={[s.text, { fontWeight: '700', fontSize: 17 }]}>{x.product} — {fmtQty(x.qty)} {x.unit}</Text>
            {open && x.expect ? (
              <>
                <Text style={s.muted}>Shundan chiqdi:</Text>
                {(linked(x) ? [['pack', 'packs', 'Idish va etiketka (yuvilgan)']] : [['pack', 'packs', 'Idish (yuvilgan)'], ['label', 'labels', 'Etiketka (yuvilgan)']]).filter(([part]) => x.expect[part]).map(([part, key, title]) => (
                  <View key={part} style={{ gap: 6 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <View style={{ flex: 1 }}><Text style={s.text}>{linked(x) ? `${x.expect.pack.product} + ${x.expect.label.product}` : x.expect[part].product}</Text><Text style={s.muted}>{title} · chiqishi kerak {fmtQty(x.expect[part].qty)}</Text></View>
                      <Num value={val(x, key, x.expect[part].qty)} unit="dona" onChange={(t) => setF(x, key, t)} />
                    </View>
                    {missingOf(x, part) > 0 && (
                      <Missing what={linked(x) ? 'idish va etiketka' : part === 'pack' ? 'idish' : 'etiketka'} missing={missingOf(x, part)} reasons={reasons} staff={staff}
                        val={v[x.line_id]?.lost?.[part] ?? {}} setVal={(lv) => setV((m) => ({ ...m, [x.line_id]: { ...m[x.line_id], lost: { ...m[x.line_id]?.lost, [part]: lv } } }))} />
                    )}
                  </View>
                ))}
                {!!x.expect.fill && <Text style={s.muted}>{x.expect.fill}: hisob {fmtQty(x.expect.kg)} {x.expect.fill_unit} (jami pastda)</Text>}
              </>
            ) : (
              <View style={{ gap: 2 }}>
                {[...x.packs, ...x.labels, ...x.fill].map((o, i) => <Text key={i} style={s.text}>{o.product}: <Text style={{ fontWeight: '700' }}>{fmtQty(o.qty)} {o.unit}</Text></Text>)}
                {x.losses.map((o, i) => <Text key={`l${i}`} style={{ color: C.warn }}>{o.product}: {fmtQty(o.qty)} — {o.reason}{o.charge_user ? ` (${o.charge_user})` : ''}</Text>)}
              </View>
            )}
          </View>
        ))}
        {open && fills.map((f) => (
          <View key={f.key} style={[s.card, { gap: 6, borderColor: C.accent, borderWidth: 2 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={[s.text, { fontWeight: '700', fontSize: 17 }]}>Jami: {f.name}</Text>
                <Text style={s.muted}>Hisob: {fmtQty(f.expect)} {f.unit} · {f.lines.length} ta mahsulotdan</Text>
              </View>
              <Num value={fillTotal(f)} unit={f.unit} onChange={(t) => setV((m) => ({ ...m, [`fill:${f.key}`]: t }))} />
            </View>
          </View>
        ))}
        {open && <Btn title={busy ? '...' : 'Yakunlash'} onPress={finish} disabled={busy || problems.length > 0} />}
        {open && !!problems.length && <Text style={s.err}>Chiqmagan idish / etiketkalar sababini to'liq kiriting: {[...new Set(problems)].join(', ')}</Text>}
        {open && <Pressable onPress={cancel} style={{ alignItems: 'center', padding: 10 }}><Text style={{ color: C.err }}>Bekor qilish (Vozvratga qaytarish)</Text></Pressable>}
      </ScrollView>
    </View>
  );
}
