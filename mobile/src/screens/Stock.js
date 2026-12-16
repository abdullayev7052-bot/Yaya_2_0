import { useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as api from '../api';
import { ask, notify } from '../dialog';
import { ActionTiles, READABLE, Btn, Chip, Err, Header, Pill, SearchBar, SectionTitle, fmtDT, kioskField, textMatch, toNumber, useLoad, FORM } from '../components';
import { C, fmtQty, s } from '../ui';

// Warehouse part of the workplace app (Yaya 2.0, stage 1): what I hold, the
// warehouses I keep, hand-overs waiting for me, and the three everyday documents
// (hand over, write off, count). Staff never see costs — the server does not send them.
// Online only for now; offline queueing of documents comes with the workplace stage.

const DOC_STATUS = {
  draft: ['Qoralama', 'warn'], sent: ['Qabul kutmoqda', 'warn'], posted: ['O\'tkazilgan', 'ok'], rejected: ['Rad etilgan', 'err'], cancelled: ['Bekor qilingan', 'err'],
};
function DocBadge({ status }) {
  const [t, tone] = DOC_STATUS[status] ?? [status, 'muted'];
  return <Pill text={t} tone={tone} />;
}
const hKey = (h) => (h?.warehouseId ? `w${h.warehouseId}` : h?.userId ? `u${h.userId}` : '');
const holderQs = (h) => (h.warehouseId ? `warehouseId=${h.warehouseId}` : `userId=${h.userId}`);

export const canStock = () => api.canAny('stock.transfer', 'stock.writeoff', 'stock.inventory', 'stock.view_all', 'stock.expire');

const PARTIAL_ACT = { transfer_out: "Boshqa joyga o'tkazma", transfer_in: "O'tkazmani qabul qilish", writeoff: 'Hisobdan chiqarish', inventory: 'Inventarizatsiya', production_out: 'Ishlab chiqarishga berish', task_out: 'Topshiriq bajarish', load_out: 'Agentga yuklama', pos_out: 'Oddiy sotuv', oxliq_out: 'Oxliqqa berish' };

function StockRows({ rows, empty }) {
  if (!rows?.length) return <Text style={s.muted}>{empty}</Text>;
  return rows.map((r) => (
    <View key={`${hKey(r.holder)}-${r.product_id}`} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
      <View style={{ flex: 1 }}>
        <Text style={s.text}>{r.product}</Text>
        {!!r.nearest_expiry && <Text style={{ fontSize: 13, color: C.muted }}>Muddati: {r.nearest_expiry.slice(0, 10)}</Text>}
      </View>
      <Text style={[s.text, { fontWeight: '700', color: r.qty < 0 ? C.err : C.text }]}>{fmtQty(r.qty)} {r.unit}</Text>
    </View>
  ));
}

// ---------------------------------------------------------------- main screen
export function Stock({ onForm, tick }) {
  const me = api.me();
  const wide = useWindowDimensions().width >= 760;
  const { data, err, busy, load } = useLoad(() => Promise.all([api.cachedGet('/api/erp/stock/mine'), api.cachedGet('/api/erp/docs')]), [tick]);
  const [rejecting, setRejecting] = useState(null);
  const [reason, setReason] = useState('');
  const [mine, docs] = data ?? [null, []];
  const act = async (fn, msg) => {
    try {
      const r = await fn();
      if (r?.queued) notify('Internet yo\'q', 'Navbatga qo\'yildi — internet chiqqanda o\'zi yuboriladi');
      else if (msg) notify('Tayyor', msg);
      load();
    } catch (e) { notify('Xatolik', e.message); }
  };
  const keeps = (mine?.warehouses ?? []).length > 0;
  // the technologist's open shift: "Sotuvga o'tkazish" (milk straight to the finished-goods warehouse)
  const [shiftOpen, setShiftOpen] = useState(false);
  // a technologist (not a manager who may also work shifts)
  const tech = api.can('prod.work') && !api.can('stock.view_all');
  useEffect(() => {
    let alive = true;
    if (api.can('prod.work')) api.erp('GET', '/prod/shift').then((r) => { if (alive) setShiftOpen(r?.shift?.status === 'open'); }).catch(() => {});
    return () => { alive = false; };
  }, [tick]);
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...READABLE }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      <Err err={err} />
      {/* the technologist moves Sut ombori milk only inside a started shift (the close report counts from then) */}
      <ActionTiles items={[
        shiftOpen && { key: 'tosale', label: "Sotuvga o'tkazish", icon: '→', onPress: () => onForm('tosale') },
        (api.can('stock.writeoff') || api.can('prod.stage_writeoff')) && (!tech || shiftOpen) && { key: 'wo', label: 'Hisobdan chiqarish', icon: '−', tone: 'err', onPress: () => onForm('writeoff') },
        shiftOpen && { key: 'keep', label: 'Omborda qoldirish', icon: '⌂', tone: 'ok', onPress: () => onForm('keep') },
        api.can('stock.expire') && { key: 'exp', label: "Yaroqsizga o'tkazish", icon: '⌛', tone: 'warn', onPress: () => onForm('expire') },
        api.can('stock.inventory') && keeps && { key: 'inv', label: 'Inventarizatsiya', icon: '≡', tone: 'warn', onPress: () => onForm('inventory') },
      ]} />
      {tech && !shiftOpen && <Text style={s.muted}>Avval ishlab chiqarishni boshlang.</Text>}

      {!!mine?.inbox?.length && (
        <View style={[s.card, { gap: 10, backgroundColor: C.warnSoft, borderColor: C.warnSoft }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ minWidth: 26, height: 26, borderRadius: 13, backgroundColor: C.warn, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }}>
              <Text style={{ color: '#fff', fontWeight: '800' }}>{mine.inbox.length}</Text>
            </View>
            <Text style={[s.h2, { flex: 1 }]}>Qabul qilishingiz kerak</Text>
          </View>
          {mine.inbox.map((d) => (
            <View key={d.id} style={{ gap: 6, paddingBottom: 10, borderBottomWidth: 1, borderColor: C.line }}>
              <Text style={[s.text, { fontWeight: '700' }]}>{d.label} · {d.from_name} → {d.to_name}</Text>
              <Text style={s.muted}>{fmtDT(d.doc_date)}{d.note ? ` · ${d.note}` : ''}</Text>
              {d.lines.map((l) => <Text key={l.id} style={s.text}>• {l.product}: <Text style={{ fontWeight: '700' }}>{fmtQty(l.qty)} {l.unit}</Text></Text>)}
              {rejecting === d.id ? (
                <View style={{ gap: 8 }}>
                  <TextInput style={s.input} value={reason} onChangeText={setReason} placeholder="Rad etish sababi" placeholderTextColor={C.placeholder} autoFocus />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Btn title="Bekor" kind="ghost" onPress={() => { setRejecting(null); setReason(''); }} style={{ flex: 1 }} />
                    <Btn title="Rad etish" kind="danger" disabled={!reason.trim()} style={{ flex: 1 }}
                      onPress={() => act(() => api.send('POST', `/api/erp/docs/${d.id}/reject`, { reason }, `Rad etish: ${d.label}`), 'Rad etildi — mahsulot topshiruvchida qoldi').then(() => { setRejecting(null); setReason(''); })} />
                  </View>
                </View>
              ) : (
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Btn title="Rad etish" kind="ghost" onPress={() => setRejecting(d.id)} style={{ flex: 1 }} />
                  <Btn title="Qabul qildim" onPress={() => act(() => api.send('POST', `/api/erp/docs/${d.id}/accept`, {}, `Qabul: ${d.label}`), 'Qabul qilindi')} style={{ flex: 2 }} />
                </View>
              )}
            </View>
          ))}
        </View>
      )}

      {!(mine?.warehouses ?? []).length && !(mine?.partial ?? []).length && (
        <View style={[s.card, { gap: 4 }]}>
          <Text style={s.muted}>Siz hech bir ombor yoki bosqichga mas'ul emassiz.</Text>
        </View>
      )}
      {/* partly responsible: what they may do there, never the stock */}
      {(mine?.partial ?? []).map((w) => (
        <View key={`p${w.id}`} style={[s.card, { gap: 4 }]}>
          <Text style={s.h2}>{w.name}<Text style={s.muted}>  · qisman mas'ul</Text></Text>
          <Text style={s.muted}>Qoldiq ko'rinmaydi. Ruxsat berilgan: {(w.groups ?? []).map((g) => ({ in: 'Kirim', out: 'Chiqim', balance: 'Qoldiq' })[g]).join(', ') || "hech narsa"}</Text>
        </View>
      ))}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        {(mine?.warehouses ?? []).map((w) => (
          <View key={w.id} style={[s.card, { gap: 4, flexBasis: wide ? '45%' : '100%', flexGrow: 1 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 2 }}>
              <Text style={[s.h2, { flex: 1 }]} numberOfLines={1}>{w.name}</Text>
              {w.is_stage ? <Pill text="bosqich" /> : <Pill text="ombor" tone="accent" />}
            </View>
            <StockRows rows={w.rows} empty="Omborda qoldiq yo'q" />
          </View>
        ))}
      </View>

      <SectionTitle title="Hujjatlarim" />
      <View style={[s.card, { gap: 8 }]}>
        {!docs.length && <Text style={s.muted}>Hali hujjat yo'q</Text>}
        {docs.slice(0, 30).map((d) => (
          <View key={d.id} style={{ gap: 4, paddingBottom: 8, borderBottomWidth: 1, borderColor: C.line }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <Text style={[s.text, { fontWeight: '700', flex: 1 }]} numberOfLines={1}>{d.label} · {d.type_label}</Text>
              <DocBadge status={d.status} />
            </View>
            <Text style={s.muted}>{fmtDT(d.doc_date)} · {[d.from_name, d.to_name].filter(Boolean).join(' → ')} · {d.lines} qator</Text>
            {d.status === 'rejected' && !!d.reject_reason && <Text style={{ color: C.err }}>Sabab: {d.reject_reason}</Text>}
            {d.type === 'inventory' && d.status === 'draft' && d.created_by === `user:${me?.login}` && (
              <Btn title="Davom ettirish" kind="ghost" onPress={() => onForm('inventory', d.id)} />
            )}
            {(d.status === 'sent' || d.status === 'draft') && d.created_by === `user:${me?.login}` && (
              <Btn title="Qaytarib olish" kind="warn" onPress={() => ask('Qaytarib olish', `${d.label} bekor qilinsinmi?`, 'Ha',
                () => act(() => api.erp('POST', `/docs/${d.id}/cancel`, { reason: 'Xodim qaytarib oldi' }), 'Bekor qilindi'))} />
            )}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

// ---------------------------------------------------------------- pickers
function HolderChips({ options, value, onPick }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {options.map((o) => <Chip key={hKey(o.h)} label={o.label} on={hKey(o.h) === hKey(value)} onPress={() => onPick(o.h)} />)}
    </View>
  );
}

function QtyRow({ name, unit, hint, value, onChange }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
      <View style={{ flex: 1 }}>
        <Text style={s.text}>{name}</Text>
        {!!hint && <Text style={{ fontSize: 13, color: C.muted }}>{hint}</Text>}
      </View>
      <TextInput style={[s.input, { width: 110, paddingVertical: 8, fontSize: 18, textAlign: 'right' }]} keyboardType="decimal-pad"
        value={value} {...kioskField(value, onChange)} placeholder="0" placeholderTextColor={C.placeholder} />
      <Text style={[s.muted, { width: 36 }]}>{unit}</Text>
    </View>
  );
}

// ---------------------------------------------------------------- hand over / write off
export function StockForm({ type, onBack, onDone }) {
  const me = api.me();
  const { data, err } = useLoad(() => Promise.all([api.cachedGet('/api/erp/meta'), api.cachedGet('/api/erp/stock/mine')]), []);
  const [meta, mine] = data ?? [null, null];
  // Goods are always in a warehouse or a stage: hand over from one you keep.
  const need = type === 'writeoff' ? 'writeoff' : 'transfer_out';
  const partIds = useMemo(() => new Set((meta?.myPartial ?? []).filter((p) => p.actions.includes(need)).map((p) => p.id)), [meta, need]);
  const sources = useMemo(() => (!meta ? [] : meta.warehouses.filter((w) => meta.myWarehouses.includes(w.id) || partIds.has(w.id))
    .map((w) => ({ h: { warehouseId: w.id }, label: partIds.has(w.id) ? `${w.name} (qisman)` : w.name }))), [meta, partIds]);
  const { data: allProducts } = useLoad(() => api.cachedGet('/api/erp/products?stock=1'), []);
  const [fromSel, setFrom] = useState(null);
  const from = fromSel ?? (mine?.warehouses[0] ? { warehouseId: mine.warehouses[0].id } : {});
  const [to, setTo] = useState(null);
  const [toQuery, setToQuery] = useState('');
  const [qty, setQty] = useState({});
  const [reasonId, setReasonId] = useState(null);
  const [chargeUser, setChargeUser] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  // a partly kept place: every product, no quantities (the server says "yetarli emas" if short)
  const partialFrom = partIds.has(from.warehouseId);
  const available = partialFrom ? (allProducts ?? []).map((p) => ({ product_id: p.id, product: p.name, unit: p.unit, qty: null }))
    : !mine ? [] : (mine.warehouses.find((w) => w.id === from.warehouseId)?.rows ?? []);
  const reason = meta?.reasons.find((r) => r.id === reasonId);
  const needCharge = type === 'writeoff' && reason?.charge === 'staff';
  const targets = !meta ? [] : [
    ...meta.warehouses.map((w) => ({ h: { warehouseId: w.id }, label: w.name, sub: w.is_stage ? 'Bosqich' : 'Ombor' })),
  ].filter((t) => hKey(t.h) !== hKey(from) && (!toQuery || textMatch(t.label, toQuery)));
  const lines = available.map((r) => ({ productId: r.product_id, qty: toNumber(qty[r.product_id] || 0) })).filter((l) => l.qty > 0);
  const over = available.find((r) => r.qty != null && toNumber(qty[r.product_id] || 0) > r.qty);
  const ok = lines.length && !over && (type === 'transfer' ? !!to : !!reasonId && (!needCharge || !!chargeUser));

  const submit = async () => {
    setBusy(true);
    try {
      const body = { type, uuid: randomUUID(), from, lines, note: note || null };
      if (type === 'transfer') body.to = to;
      else { body.reasonId = reasonId; if (chargeUser) body.chargeUserId = chargeUser; }
      const d = await api.send('POST', '/api/erp/docs', body, type === 'transfer' ? 'Topshirish' : 'Hisobdan chiqarish');
      if (d.queued) { onDone('Internet yo\'q — navbatga qo\'yildi, internet chiqqanda o\'zi yuboriladi'); return; }
      onDone(type === 'transfer' ? `${d.label} yuborildi — qabul qiluvchi tasdiqlashi kerak` : `${d.label} hisobdan chiqarildi`);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };

  return (
    <View style={{ flex: 1 }}>
      <Header title={type === 'transfer' ? 'Topshirish' : 'Hisobdan chiqarish'} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...FORM }} keyboardShouldPersistTaps="handled">
        <Err err={err} />
        <View style={[s.card, { gap: 8 }]}>
          <Text style={s.muted}>Qayerdan</Text>
          <HolderChips options={sources} value={from} onPick={(h) => { setFrom(h); setQty({}); if (hKey(h) === hKey(to)) setTo(null); }} />
        </View>
        <View style={[s.card, { gap: 2 }]}>
          <Text style={[s.muted, { marginBottom: 4 }]}>Mahsulot va miqdor</Text>
          {!available.length && <Text style={s.muted}>Bu yerda mahsulot yo'q</Text>}
          {available.filter((r) => r.qty == null || r.qty > 0).map((r) => (
            <QtyRow key={r.product_id} name={r.product} unit={r.unit} hint={r.qty == null ? '' : `Bor: ${fmtQty(r.qty)} ${r.unit}`}
              value={qty[r.product_id] ?? ''} onChange={(v) => setQty((q) => ({ ...q, [r.product_id]: v }))} />
          ))}
          {!!over && <Text style={s.err}>{over.product}: bor miqdordan ko'p</Text>}
        </View>
        {type === 'transfer' ? (
          <View style={[s.card, { gap: 8 }]}>
            <Text style={s.muted}>Kimga</Text>
            <SearchBar value={toQuery} onChange={setToQuery} placeholder="🔍  Ombor yoki xodim" />
            {targets.slice(0, 40).map((t) => (
              <Pressable key={hKey(t.h)} onPress={() => setTo(t.h)}
                style={[s.btnGhost, { paddingVertical: 10, paddingHorizontal: 12, alignItems: 'flex-start' }, hKey(t.h) === hKey(to) && { backgroundColor: C.accent, borderColor: C.accent }]}>
                <Text style={[s.btnGhostText, hKey(t.h) === hKey(to) && { color: C.accentText }]}>{t.label} <Text style={{ fontSize: 13, fontWeight: '400' }}>· {t.sub}</Text></Text>
              </Pressable>
            ))}
          </View>
        ) : (
          <View style={[s.card, { gap: 8 }]}>
            <Text style={s.muted}>Sabab</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {(meta?.reasons ?? []).map((r) => <Chip key={r.id} label={r.name} on={r.id === reasonId} onPress={() => setReasonId(r.id)} />)}
            </View>
            {needCharge && (
              <>
                <Text style={s.muted}>Kimning aybi bilan?</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {(meta?.staff ?? []).filter((u) => u.is_staff !== 0).map((u) => <Chip key={u.id} label={u.name} on={u.id === chargeUser} onPress={() => setChargeUser(u.id)} />)}
                </View>
              </>
            )}
          </View>
        )}
        <TextInput style={s.input} value={note} onChangeText={setNote} placeholder="Izoh (ixtiyoriy)" placeholderTextColor={C.placeholder} />
        <Btn title={busy ? 'Yuborilmoqda...' : type === 'transfer' ? 'Topshirish' : 'Hisobdan chiqarish'} onPress={submit} disabled={!ok || busy} />
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------- stock count
export function InventoryForm({ docId, onBack, onDone }) {
  const { data, err } = useLoad(async () => {
    const [meta, mine, products] = await Promise.all([api.erp('GET', '/meta'), api.erp('GET', '/stock/mine'), api.erp('GET', '/products')]);
    const doc = docId ? await api.erp('GET', `/docs/${docId}`) : null;
    return { meta, mine, products, doc };
  }, [docId]);
  const [counts, setCounts] = useState(null);
  const [extra, setExtra] = useState([]);
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState(null);
  const [saved, setSaved] = useState(docId ?? null);
  const [busy, setBusy] = useState(false);
  // One warehouse per count (2026-12-09): the places this person keeps that can be counted
  // (warehouses, the Tayyor mahsulot and Vozvrat ombori — not production stages).
  const countable = new Set((data?.meta?.warehouses ?? []).filter((w) => w.inv ?? w.count).map((w) => w.id));
  const warehouses = data ? data.mine.warehouses.filter((w) => countable.has(w.id)) : [];
  const [pick, setPick] = useState(null);
  const whId = data?.doc?.to?.warehouseId ?? pick ?? (warehouses.length === 1 ? warehouses[0].id : null);
  // what each product may be counted as there: Yangi / Yuvilgan / Muddati o'tgan
  const [stMap, setStMap] = useState({});
  useEffect(() => {
    if (!whId) return;
    api.erp('GET', `/statuses?warehouseId=${whId}`).then((r) => setStMap(r.statuses)).catch(() => setStMap({}));
  }, [whId]);
  const ST = data?.meta?.lotStatuses ?? { new: 'Yangi', washed: 'Yuvilgan', expired: "Muddati o'tgan" };
  const sts = (pid) => stMap[pid] ?? ['new'];
  const book = (warehouses.find((w) => w.id === whId)?.rows ?? []);
  // Counted values: from the saved draft, else empty (the person types what they see). One row per product and status.
  const cnt = counts ?? Object.fromEntries((data?.doc?.lines ?? []).map((l) => [`${l.product_id}:${l.status ?? 'new'}`, String(l.qty)]));
  const rowsOf = (p) => sts(p.id).map((st) => ({ ...p, st, key: `${p.id}:${st}` }));
  const base = [...book.map((r) => ({ id: r.product_id, name: r.product, unit: r.unit })),
    ...extra.filter((p) => !book.some((r) => r.product_id === p.id))];
  for (const l of data?.doc?.lines ?? []) if (!base.some((x) => x.id === l.product_id)) base.push({ id: l.product_id, name: l.product, unit: l.unit });
  const listed = base.flatMap(rowsOf);
  const lines = listed.filter((p) => cnt[p.key] !== undefined && cnt[p.key] !== '').map((p) => ({ productId: p.id, qty: toNumber(cnt[p.key]), status: p.st }));
  const matches = query ? (data?.products ?? []).filter((p) => textMatch(p.name, query) && !base.some((x) => x.id === p.id)).slice(0, 8) : [];

  const save = async () => {
    const body = { lines, mode: 'partial' };
    if (saved) await api.erp('PUT', `/docs/${saved}`, body);
    else {
      const d = await api.erp('POST', '/docs', { type: 'inventory', uuid: randomUUID(), to: { warehouseId: whId }, ...body }, { idempotent: true });
      setSaved(d.id);
      return d.id;
    }
    return saved;
  };
  const check = async () => {
    setBusy(true);
    try { const id = await save(); setPreview(await api.erp('GET', `/docs/${id}/preview`)); } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  const post = async () => {
    setBusy(true);
    try {
      const d = await api.erp('POST', `/docs/${saved}/post`, {});
      onDone(`${d.label} o'tkazildi`);
    } catch (e) {
      if (e.message.includes('Kamomad')) onDone('Kamomad chiqdi. Sanoq saqlandi — rahbar kim hisobiga ekanini hal qilib o\'tkazadi.');
      else notify('Xatolik', e.message);
    } finally { setBusy(false); }
  };

  if (preview) {
    return (
      <View style={{ flex: 1 }}>
        <Header title="Sanoq natijasi" onBack={() => setPreview(null)} />
        <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...READABLE }}>
          <View style={[s.card, { gap: 4 }]}>
            {!preview.lines.length && <Text style={s.text}>Farq yo'q — hisob va sanoq bir xil.</Text>}
            {preview.lines.map((l) => (
              <View key={l.id} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
                <View style={{ flex: 1 }}><Text style={s.text}>{l.product}{l.status && l.status !== 'new' ? ` · ${l.status_label ?? l.status}` : ''}</Text><Text style={{ fontSize: 13, color: C.muted }}>Hisobda {fmtQty(l.book)} · sanaldi {fmtQty(l.qty)}</Text></View>
                <Text style={{ fontSize: 18, fontWeight: '700', color: l.diff < 0 ? C.err : C.ok }}>{l.diff > 0 ? '+' : ''}{fmtQty(l.diff)} {l.unit}</Text>
              </View>
            ))}
          </View>
          {preview.lines.some((l) => l.diff < 0) && <Text style={{ color: C.warn }}>Kamomad bor. Kim hisobiga yozilishini rahbar hal qiladi.</Text>}
          <Btn title="Yana sanash" kind="ghost" onPress={() => setPreview(null)} />
          <Btn title={busy ? '...' : 'Yakunlash'} onPress={post} disabled={busy} />
        </ScrollView>
      </View>
    );
  }
  return (
    <View style={{ flex: 1 }}>
      <Header title="Inventarizatsiya" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...FORM }} keyboardShouldPersistTaps="handled">
        <Err err={err} />
        {warehouses.length > 1 && !saved && (
          <View style={[s.card, { gap: 8 }]}>
            <Text style={s.muted}>Qaysi omborni sanaysiz?</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {warehouses.map((w) => <Chip key={w.id} label={w.name} on={whId === w.id} onPress={() => { setPick(w.id); setCounts(null); setExtra([]); }} />)}
            </View>
          </View>
        )}
        {!warehouses.length && <Text style={{ color: C.warn }}>Sizga sanaladigan ombor biriktirilmagan.</Text>}
        {!!whId && (
          <View style={[s.card, { gap: 2 }]}>
            <Text style={[s.muted, { fontSize: 13, marginBottom: 4 }]}>{warehouses.find((w) => w.id === whId)?.name}: har holatini alohida kiriting (yangi / yuvilgan / muddati o'tgan).</Text>
            {!listed.length && <Text style={s.muted}>Omborda hisobda mahsulot yo'q. Pastdan qo'shing.</Text>}
            {listed.map((p) => (
              <QtyRow key={p.key} name={p.name} hint={sts(p.id).length > 1 || p.st !== 'new' ? ST[p.st] : null} unit={p.unit} value={cnt[p.key] ?? ''} onChange={(v) => setCounts({ ...cnt, [p.key]: v })} />
            ))}
          </View>
        )}
        <View style={[s.card, { gap: 8 }]}>
          <Text style={s.muted}>Hisobda yo'q mahsulot topildimi?</Text>
          <SearchBar value={query} onChange={setQuery} placeholder="🔍  Mahsulot nomi" />
          {matches.map((p) => (
            <Pressable key={p.id} onPress={() => { setExtra((x) => [...x, { id: p.id, name: p.name, unit: p.unit }]); setQuery(''); }} style={[s.btnGhost, { paddingVertical: 10 }]}>
              <Text style={s.btnGhostText}>+ {p.name}</Text>
            </Pressable>
          ))}
        </View>
        <Btn title={busy ? '...' : 'Saqlab, farqlarni ko\'rish'} onPress={check} disabled={busy || !lines.length || !whId} />
        <Btn title="Qoralama saqlash" kind="ghost" disabled={busy || !lines.length || !whId}
          onPress={async () => { try { await save(); onDone('Sanoq saqlandi — keyin davom ettirishingiz mumkin'); } catch (e) { notify('Xatolik', e.message); } }} />
      </ScrollView>
    </View>
  );
}
