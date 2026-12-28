import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as api from '../api';
import { notify } from '../dialog';
import { Icon } from '../QuickPanel';
import { ICONS } from '../icons';
import { BoxQty, Btn, Err, Photo, SearchBar, fmtMoney, kioskClear, kioskField, textMatch, toNumber, useLoad } from '../components';
import { C, fmtQty, s } from '../ui';
import { printHtml } from './Loading';

// Oddiy sotuv (POS) on the monoblock: products on the left (search or pick), the
// cart and the customer on the right. "Sotish" opens the payment (several methods,
// "Qarzdorlik" needs a customer); "Qaytarish" asks Toza / Muddati o'tgan and takes
// it off the customer's balance or pays it back from the cashbox. A receipt prints.

// Ruxsatlar 5.1 sotish / 5.2 qaytarish — one, the other or both
export const canPos = () => api.canAny('sales.pos', 'sales.pos_return');
export const canPosHistory = () => api.canAny('sales.pos_own', 'sales.pos_all');
// 5.8: the customer's balance (the server leaves it out for a seller without it)
export const seesBalance = () => api.canAny('sales.pos_balance', 'sales.manage', 'sales.view', 'balances.customers', 'finance.view');
// Every customer and every product with each price type's price, kept on this device so the
// till finds a customer and prices them with no internet.
const PERSONS_ALL = '/api/erp/sales/pos/persons?all=1';
const PRODUCTS_ALL = '/api/erp/sales/pos/products?all=1';
const digits = (v) => String(v ?? '').replace(/\D/g, '');
const offlinePersons = async (q) => {
  const all = await api.cachedGet(PERSONS_ALL);
  const d = digits(q);
  return all.filter((p) => !q || textMatch(p.name, q) || (d.length >= 2 && digits(p.phone).includes(d))).slice(0, 50);
};
const r2 = (n) => Math.round(n * 100) / 100;
const METHODS = [['cash', 'Naqd'], ['card', 'Karta'], ['bank', 'Bank'], ['debt', 'Qarzdorlik']];

function CustomerPicker({ visible, onPick, onClose }) {
  const narrow = useWindowDimensions().width < 760;
  const [q, setQ] = useState('');
  const [list, setList] = useState([]);
  const [adding, setAdding] = useState(null);
  useEffect(() => {
    if (!visible) return undefined;
    // online: the server's answer; no internet: the customers kept on this device
    const t = setTimeout(() => {
      api.erp('GET', `/sales/pos/persons?q=${encodeURIComponent(q)}`).then(setList)
        .catch(() => offlinePersons(q).then(setList).catch(() => {}));
    }, 250);
    return () => clearTimeout(t);
  }, [q, visible]);
  useEffect(() => { if (visible) { setQ(''); setAdding(null); } }, [visible]);
  const save = async () => {
    try { const p = await api.erp('POST', '/sales/pos/persons', adding); onPick(p); } catch (e) { notify('Xatolik', e.message); }
  };
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' }} onPress={onClose} />
      <View style={{ position: 'absolute', top: '10%', left: narrow ? 12 : '15%', right: narrow ? 12 : '15%', maxHeight: '80%', backgroundColor: C.card, borderRadius: 16, padding: 16, gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={[s.h2, { flex: 1 }]}>{adding ? 'Yangi mijoz' : 'Mijoz tanlash'}</Text>
          <Pressable onPress={onClose} hitSlop={12}><Text style={{ fontSize: 20, color: C.muted }}>✕</Text></Pressable>
        </View>
        {adding ? (
          <>
            <TextInput style={s.input} placeholder="Ism" placeholderTextColor={C.placeholder} value={adding.name} onChangeText={(v) => setAdding({ ...adding, name: v })} />
            <TextInput style={s.input} placeholder="Telefon" placeholderTextColor={C.placeholder} keyboardType="phone-pad" value={adding.phone} onChangeText={(v) => setAdding({ ...adding, phone: v })} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Btn title="Orqaga" kind="ghost" style={{ flex: 1 }} onPress={() => setAdding(null)} />
              <Btn title="Saqlash" style={{ flex: 1 }} disabled={!adding.name?.trim()} onPress={save} />
            </View>
          </>
        ) : (
          <>
            <SearchBar value={q} onChange={setQ} placeholder="🔍  Mijoz ismi yoki telefoni"
              right={<Btn title="+ Yangi" kind="ghost" onPress={() => setAdding({ name: q, phone: '' })} />} />
            <ScrollView style={{ maxHeight: 420 }} keyboardShouldPersistTaps="handled">
              {list.map((p) => (
                <Pressable key={p.id} onPress={() => onPick(p)} style={{ paddingVertical: 12, borderBottomWidth: 1, borderColor: C.line, flexDirection: 'row' }}>
                  <View style={{ flex: 1 }}><Text style={s.text}>{p.name}</Text>{!!p.phone && <Text style={s.muted}>{p.phone}</Text>}</View>
                  {p.balance != null && seesBalance() && <Text style={{ color: p.balance > 0 ? C.err : C.muted, fontWeight: '700' }}>{fmtMoney(p.balance)}</Text>}
                </Pressable>
              ))}
              {!list.length && <Text style={[s.muted, { padding: 12 }]}>Topilmadi. "+ Yangi" bilan qo'shing.</Text>}
            </ScrollView>
          </>
        )}
      </View>
    </Modal>
  );
}

// Payment lines (sale) or refund lines (return without a customer).
// note / onNote: a sale's Izoh (not for a return)
function PayModal({ visible, title, total, allowDebt, onClose, onFinish, busy, extra, note, onNote }) {
  const narrow = useWindowDimensions().width < 760;
  const [amount, setAmount] = useState('');
  const [lines, setLines] = useState([]);
  useEffect(() => { if (visible) { setLines([]); setAmount(String(total)); } }, [visible, total]);
  const paid = r2(lines.reduce((a, l) => a + l.amount, 0));
  const left = r2(total - paid);
  const add = (m) => {
    const a = Math.min(r2(toNumber(amount || 0)), left);
    if (!(a > 0)) return;
    setLines([...lines, { method: m, amount: a }]);
    const rest = r2(left - a);
    setAmount(rest > 0 ? String(rest) : '');
  };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' }} onPress={onClose} />
        <View style={{ width: narrow ? '100%' : '50%', minWidth: narrow ? undefined : 360, backgroundColor: C.bg, padding: 16, gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Pressable onPress={onClose} hitSlop={12}><Text style={{ fontSize: 22, color: C.text }}>←</Text></Pressable>
            <Text style={[s.h2, { flex: 1 }]}>{title}</Text>
          </View>
          {extra}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={[s.card, { flex: 1 }]}><Text style={s.muted}>Jami</Text><Text style={[s.h2]}>{fmtMoney(total)}</Text></View>
            <View style={[s.card, { flex: 1 }]}><Text style={s.muted}>Qoldiq</Text><Text style={[s.h2, { color: left > 0 ? C.err : C.ok }]}>{fmtMoney(left)}</Text></View>
          </View>
          <TextInput style={[s.input, { fontSize: 20 }]} keyboardType="decimal-pad" {...kioskField(amount, setAmount, { money: true })} placeholder="Summa" placeholderTextColor={C.placeholder} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {METHODS.filter(([m]) => m !== 'debt' || allowDebt !== undefined).map(([m, t]) => (
              <Pressable key={m} disabled={left <= 0 || (m === 'debt' && !allowDebt)} onPress={() => add(m)}
                style={[s.card, { flexBasis: '30%', flexGrow: 1, alignItems: 'center', paddingVertical: 16 }, (left <= 0 || (m === 'debt' && !allowDebt)) && { opacity: 0.4 }]}>
                <Text style={[s.text, { fontWeight: '700' }]}>{t}</Text>
                {m === 'debt' && !allowDebt && <Text style={[s.muted, { fontSize: 12 }]}>mijoz tanlang</Text>}
              </Pressable>
            ))}
          </View>
          {/* words, not a number: the on-screen number pad lets go of the sum */}
          {!!onNote && <TextInput style={[s.input, { fontSize: 16 }]} value={note} onChangeText={onNote} onFocus={() => kioskClear()} maxLength={300} placeholder="Izoh (ixtiyoriy)" placeholderTextColor={C.placeholder} />}
          <ScrollView style={{ flex: 1 }}>
            {lines.map((l, i) => (
              <View key={i} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8 }}>
                <Text style={[s.text, { flex: 1 }]}>{METHODS.find(([m]) => m === l.method)[1]}</Text>
                <Text style={[s.text, { fontWeight: '700' }]}>{fmtMoney(l.amount)}</Text>
                <Pressable onPress={() => setLines(lines.filter((_, j) => j !== i))} hitSlop={10} style={{ marginLeft: 12 }}><Text style={{ color: C.err, fontSize: 20 }}>⊖</Text></Pressable>
              </View>
            ))}
          </ScrollView>
          <Btn title={busy ? '…' : 'Yakunlash'} disabled={busy || left > 0.005 || !lines.length} onPress={() => onFinish(lines)} />
        </View>
      </View>
    </Modal>
  );
}

// The sale being made stays on this device per person: going to another section (or a
// reload, or no internet) never empties the cart — back in Sotuv it is all where it was.
const draftKey = () => `posDraft:${api.me()?.id ?? 0}`;
const loadDraft = () => api.getLocal(draftKey()) ?? {};

// Savdo sozlamalari → Savdo oynasi: the size of a tile (and of a list row's photo).
const TILE = { s: { w: 118, h: 118, ph: 40, f: 13, pf: 14 }, m: { w: 158, h: 150, ph: 60, f: 15, pf: 16 }, l: { w: 206, h: 186, ph: 84, f: 16, pf: 17 }, xl: { w: 270, h: 232, ph: 112, f: 18, pf: 19 } };
const ROW = { s: { ph: 34, py: 6, f: 14 }, m: { ph: 52, py: 10, f: 16 }, l: { ph: 66, py: 12, f: 17 }, xl: { ph: 84, py: 14, f: 19 } };
const VIEW_DEFAULT = { layout: 'grid', size: 'm', photos: true, stock: true };

function Badge({ n, size = 26 }) {
  return (
    <View style={{ minWidth: size, height: size, borderRadius: size / 2, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 }}>
      <Text style={{ color: C.accentText, fontWeight: '800', fontSize: size > 24 ? 14 : 12 }}>{fmtQty(n)}</Text>
    </View>
  );
}
function Letter({ p, size }) {
  return <Text style={{ fontSize: Math.max(14, size * 0.36), fontWeight: '800', color: C.accent }}>{p.name.slice(0, 1).toUpperCase()}</Text>;
}
// one product as a tile (grid and horizontal rows)
function Tile({ p, n, view, width, onPress }) {
  const t = TILE[view.size];
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.card, { width, height: t.h, flexGrow: 0, padding: 10, gap: 4 },
      p.stock <= 0 && { opacity: 0.55 }, !!n && { borderColor: C.accent, borderWidth: 2 }, pressed && { backgroundColor: C.accentSoft }]}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        {view.photos ? <Photo photo={p.photo} size={p.photo ? t.ph : Math.round(t.ph * 0.6)} radius={10}><Letter p={p} size={t.ph * 0.6} /></Photo> : <View />}
        {!!n && <Badge n={n} />}
      </View>
      <Text style={[s.text, { fontWeight: '700', fontSize: t.f }]} numberOfLines={2}>{p.name}</Text>
      <View style={{ flex: 1 }} />
      {view.stock && <Text style={{ fontSize: Math.max(11, t.f - 3), color: C.muted }} numberOfLines={1}>{fmtQty(p.stock)} {p.unit}</Text>}
      <Text style={{ fontSize: t.pf, fontWeight: '800', color: p.price == null ? C.err : C.accent }} numberOfLines={1}>{p.price == null ? "narx yo'q" : `${fmtMoney(p.price)} so'm`}</Text>
    </Pressable>
  );
}
// one product as a list row (vertical list)
function Row({ p, n, view, onPress }) {
  const r = ROW[view.size];
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.card, { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: r.py },
      p.stock <= 0 && { opacity: 0.55 }, !!n && { borderColor: C.accent }, pressed && { backgroundColor: C.accentSoft }]}>
      {view.photos && (
        <View>
          <Photo photo={p.photo} size={r.ph} radius={12}><Letter p={p} size={r.ph} /></Photo>
          {!!n && <View style={{ position: 'absolute', top: -6, right: -6 }}><Badge n={n} size={22} /></View>}
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text style={[s.text, { fontWeight: '600', fontSize: r.f }]} numberOfLines={2}>{p.name}</Text>
        {view.stock && <Text style={s.muted}>{fmtQty(p.stock)} {p.unit}</Text>}
      </View>
      {!view.photos && !!n && <Badge n={n} />}
      <Text style={{ fontSize: r.f + 1, fontWeight: '800', color: p.price == null ? C.err : C.accent }}>{p.price == null ? "narx yo'q" : `${fmtMoney(p.price)} so'm`}</Text>
    </Pressable>
  );
}

export function Pos({ onDone, preset, onPresetUsed }) {
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const draft = useRef(loadDraft()).current;
  const [person, setPerson] = useState(draft.person ?? null);
  // prices follow the buyer: their price type, or "Tanlanmagan mijozlar" without one (kept for offline use)
  const { data: products, err, load } = useLoad(async () => {
    try { return await api.cachedGet(`/api/erp/sales/pos/products${person?.id ? `?personId=${person.id}` : ''}`); } catch (e) {
      if (!e.offline) throw e;
      const all = await api.cachedGet(PRODUCTS_ALL);
      const t = person?.price_type_id;
      return all.map((p) => ({ ...p, price: person ? (t ? p.prices?.[t] ?? null : p.price) : p.price, edit: person ? (t ? p.edits?.[t] ?? null : p.edit) : p.edit })).filter((p) => p.price != null);
    }
  }, [person?.id]);
  // keep the offline lists fresh while there is internet
  useEffect(() => { api.cachedGet(PRODUCTS_ALL).catch(() => {}); api.cachedGet(PERSONS_ALL).catch(() => {}); }, []);
  const [view, setView] = useState(() => ({ ...VIEW_DEFAULT, ...(api.getLocal('posView') ?? {}) }));
  useEffect(() => { api.cachedGet('/api/erp/sales/pos/view').then((v) => { setView({ ...VIEW_DEFAULT, ...v }); api.setLocal('posView', v); }).catch(() => {}); }, []);
  const [pane, setPane] = useState({ w: 0, h: 0 }); // the product area, for the tiles per row
  const [q, setQ] = useState('');
  const [cart, setCart] = useState(draft.cart ?? []); // { productId, qty, price? } (price: kept from an edited receipt)
  // "Tahrirlash" (5.9): the receipt being made again — { id, label, type, kind }
  const [editing, setEditing] = useState(draft.editing ?? null);
  // the seller picks / clears the customer by hand: an edited receipt follows only that
  const choosePerson = (p) => { setPerson(p); setEditing((e) => (e ? { ...e, personId: p?.id ?? null, personName: p?.name ?? null } : e)); };
  const [note, setNote] = useState(draft.note ?? ''); // Izoh of the sale
  useEffect(() => { if (!cart.length && !editing) setNote(''); }, [cart.length, editing]);
  useEffect(() => { api.setLocal(draftKey(), cart.length || person || editing ? { cart, person, editing, note } : null); }, [cart, person, editing, note]);
  const cartRef = useRef(null);
  const lineY = useRef({}); // productId → its y in the cart
  const scrollTo = (pid) => { const y = lineY.current[pid]; if (y != null) cartRef.current?.scrollTo({ y: Math.max(0, y - 8), animated: true }); };
  const [picker, setPicker] = useState(false);
  const [pay, setPay] = useState(false);
  const [ret, setRet] = useState(null); // null | { kind }
  const [warnQuyma, setWarnQuyma] = useState(false); // quyma in the cart: tell the pourers first
  const [editQty, setEditQty] = useState(null);
  const [pickTick, setPickTick] = useState(0); // each pick on the left (focuses a box product's dona field)
  const [qtyDraft, setQtyDraft] = useState(''); // what is typed in the cart's quantity field
  const [busy, setBusy] = useState(false);
  const [cartOpen, setCartOpen] = useState(false); // phone: the cart opens over the product list
  // leaving the cart (or Sotuv): the number keypad must not keep typing into a hidden quantity
  useEffect(() => { if (!cartOpen) kioskClear(); }, [cartOpen]);
  useEffect(() => () => kioskClear(), []);
  const P = useMemo(() => Object.fromEntries((products ?? []).map((p) => [p.id, p])), [products]);
  // a return started from the sales history: its goods and customer, then Toza / Muddati o'tgan
  useEffect(() => {
    if (!preset) return;
    setCart(preset.lines);
    setEditing(preset.edit ?? null);
    setNote(preset.edit?.note ?? '');
    if (preset.person) {
      setPerson(preset.person);
      api.erp('GET', `/sales/pos/persons?q=${encodeURIComponent(preset.person.name)}`).then((l) => { const p = l.find((x) => x.id === preset.person.id); if (p) setPerson(p); }).catch(() => {});
    } else setPerson(null);
    if (!preset.edit) setRet({ kind: null }); // a return from the history asks Toza / Muddati o'tgan
    onPresetUsed?.();
  }, [preset]);
  // an edited receipt shows its own customer: anything else in the field (a leftover) is put right
  useEffect(() => {
    if (!editing || !('personId' in editing) || (person?.id ?? null) === editing.personId) return;
    setPerson(editing.personId ? { id: editing.personId, name: editing.personName, balance: null } : null);
  }, [editing, person?.id]);
  const list = (products ?? []).filter((p) => !q || textMatch(p.name, q));
  const priceOf = (c) => c.price ?? P[c.productId]?.price ?? 0;
  // a price the seller typed (the buyer's price type allows it) goes when the buyer changes
  const lastPerson = useRef(person?.id ?? null);
  useEffect(() => {
    if (lastPerson.current === (person?.id ?? null)) return;
    lastPerson.current = person?.id ?? null;
    setCart((c) => c.map(({ custom, ...x }) => (custom ? (({ price, ...y }) => y)(x) : x)));
  }, [person?.id]);
  const [priceFor, setPriceFor] = useState(null); // the line whose price is being typed
  const [priceDraft, setPriceDraft] = useState('');
  const savePrice = (l) => {
    setPriceFor(null);
    if (priceDraft === '') return;
    const v = toNumber(priceDraft);
    const e = l.p.edit ?? {};
    if (!(v >= 0)) return;
    if (e.min != null && v < e.min) { notify('Narx', `${l.p.name}: ${fmtMoney(e.min)} so'mdan kam bo'lmaydi`); return; }
    if (e.max != null && v > e.max) { notify('Narx', `${l.p.name}: ${fmtMoney(e.max)} so'mdan ko'p bo'lmaydi`); return; }
    setCart((c) => c.map((x) => (x.productId === l.productId ? { ...x, price: v, custom: true } : x)));
  };
  const lines = cart.filter((c) => P[c.productId]).map((c) => ({ ...c, p: P[c.productId], unit: priceOf(c), sum: r2(c.qty * priceOf(c)) }));
  const total = r2(lines.reduce((a, l) => a + l.sum, 0));
  const count = lines.reduce((a, l) => a + l.qty, 0);
  const quyma = lines.filter((l) => l.p.quyma);
  const add = (p) => {
    if (p.price == null) { notify('Narx yo\'q', `"${p.name}" uchun narx belgilanmagan (Savdo → Narxlar)`); return; }
    const inCart = cart.find((x) => x.productId === p.id);
    if (wide) {
      // desktop / monoblock: pick → the cart scrolls to that product and its quantity is selected,
      // so the number typed (keyboard or the on-screen keypad) replaces it; picking the next product
      // keeps this one and asks the next quantity
      if (!inCart) setCart((c) => [...c, { productId: p.id, qty: 1 }]);
      setQtyDraft(String(inCart?.qty ?? 1));
      setEditQty(p.id);
      setPickTick((t) => t + 1);
      setTimeout(() => scrollTo(p.id), 60);
      return;
    }
    setCart((c) => (inCart ? c.map((x) => (x.productId === p.id ? { ...x, qty: x.qty + 1 } : x)) : [...c, { productId: p.id, qty: 1 }]));
  };
  const setQty = (pid, qty) => setCart((c) => (qty > 0 ? c.map((x) => (x.productId === pid ? { ...x, qty } : x)) : c.filter((x) => x.productId !== pid)));
  const finish = async (path, body, msg) => {
    setBusy(true);
    try {
      // Tahrirlash: the receipt's own customer (or the one the seller chose by hand) — never a leftover
      const personId = editing && 'personId' in editing ? editing.personId : person?.id ?? null;
      const payload = { uuid: randomUUID(), personId, lines: lines.map((l) => ({ productId: l.productId, qty: l.qty, ...(l.price != null ? { price: l.unit } : {}) })), ...body };
      // Tahrirlash: the old receipt is cancelled and this one made in one step (needs internet)
      const d = editing ? await api.erp('POST', `/sales/pos/docs/${editing.id}/edit`, payload)
        : await api.send('POST', `/api/erp/sales/pos/${path}`, payload, msg);
      const was = editing;
      setPay(false); setRet(null); setCart([]); setPerson(null); setCartOpen(false); setEditing(null); setEditQty(null);
      if (d.queued) { onDone("Internet yo'q — navbatga qo'yildi, internet chiqqanda yuboriladi (chek keyin)"); return; }
      // Savdo sozlamalari → Savdo oynasi: print by itself after Sotish / Qaytarish (or not)
      if (path === 'sale' ? view.printSale !== false : view.printReturn !== false) {
        try { printHtml((await api.erp('GET', `/sales/pos/receipt/${d.id}`)).html); } catch { /* the sale is saved; printing is optional */ }
      }
      onDone(was ? `${was.label} tahrirlandi → ${d.label}: ${fmtMoney(d.total)}` : `${msg} ${d.label}: ${fmtMoney(d.total)}`);
      load();
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  // the cart's receipt before Sotish / Qaytarish (the print window shows it)
  const printCart = async () => {
    if (!lines.length) return;
    try {
      printHtml((await api.erp('POST', '/sales/pos/receipt-preview', { personId: person?.id ?? null, type: editing?.type === 'return' ? 'return' : 'sale', lines: lines.map((l) => ({ productId: l.productId, qty: l.qty, ...(l.price != null ? { price: l.unit } : {}) })) })).html);
    } catch (e) { notify('Chek', e.offline ? "Internet yo'q — dastlabki chekni chiqarib bo'lmaydi" : e.message); }
  };
  const seeBal = seesBalance();

  const tiles = (() => {
    const t = TILE[view.size];
    const gap = 10;
    const cols = Math.max(1, Math.floor((pane.w + gap) / (t.w + gap)));
    return { w: pane.w ? Math.floor((pane.w - gap * (cols - 1)) / cols) - 1 : t.w, rows: Math.max(1, Math.floor((pane.h + gap) / (t.h + gap))), gap };
  })();
  const qtyOf = (p) => cart.find((c) => c.productId === p.id)?.qty;
  const left = (
    <View style={{ flex: wide ? 1.2 : 1, gap: 10 }}>
      <SearchBar value={q} onChange={setQ} placeholder="🔍  Mahsulot nomi" />
      <Err err={err} />
      <View style={{ flex: 1 }} onLayout={(e) => { const { width: w, height: h } = e.nativeEvent.layout; if (w !== pane.w || h !== pane.h) setPane({ w, h }); }}>
        {view.layout === 'rows' ? (
          // horizontal rows: tiles fill the height column by column and scroll sideways
          <ScrollView horizontal contentContainerStyle={{ flexDirection: 'column', flexWrap: 'wrap', height: tiles.rows * (TILE[view.size].h + tiles.gap), alignContent: 'flex-start', gap: tiles.gap, paddingBottom: 4 }} keyboardShouldPersistTaps="handled">
            {list.map((p) => <Tile key={p.id} p={p} n={qtyOf(p)} view={view} width={TILE[view.size].w} onPress={() => add(p)} />)}
          </ScrollView>
        ) : (
          <ScrollView contentContainerStyle={[{ gap: 8, paddingBottom: 12 }, view.layout === 'grid' && { flexDirection: 'row', flexWrap: 'wrap', gap: tiles.gap }]} keyboardShouldPersistTaps="handled">
            {list.map((p) => (view.layout === 'grid'
              ? <Tile key={p.id} p={p} n={qtyOf(p)} view={view} width={tiles.w} onPress={() => add(p)} />
              : <Row key={p.id} p={p} n={qtyOf(p)} view={view} onPress={() => add(p)} />))}
            {products && !list.length && <Text style={s.muted}>Mahsulot topilmadi</Text>}
          </ScrollView>
        )}
      </View>
    </View>
  );
  const right = (
    <View style={{ flex: 1, gap: 10 }}>
      {!wide && <Pressable onPress={() => setCartOpen(false)} hitSlop={8}><Text style={{ color: C.accent, fontSize: 17, fontWeight: '600' }}>‹ Mahsulotlar</Text></Pressable>}
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <Pressable onPress={() => setPicker(true)} style={[s.input, { flex: 1, justifyContent: 'center' }]}>
          <Text style={{ fontSize: 17, color: person ? C.text : C.muted }}>{person ? person.name : '🔍  Mijoz (ixtiyoriy)'}</Text>
        </Pressable>
        {person ? <Btn title="✕" kind="ghost" onPress={() => choosePerson(null)} /> : <Pressable onPress={() => setPicker(true)} accessibilityLabel="Mijoz tanlash"
          style={({ pressed }) => [s.btnGhost, { paddingVertical: 10, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' }, pressed && { opacity: 0.7 }]}>
          <Icon d={ICONS.accountPlus} size={26} color={C.accent} />
        </Pressable>}
      </View>
      {!!person && seeBal && person.balance != null && <Text style={s.text}>Balans: <Text style={{ fontWeight: '700', color: person.balance > 0 ? C.err : C.text }}>{fmtMoney(person.balance)}</Text></Text>}
      {!!editing && (
        <View style={[s.card, { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, backgroundColor: C.accentSoft, borderColor: C.accent }]}>
          <Text style={[s.text, { flex: 1, fontWeight: '700' }]}>✎ {editing.label} tahrirlanmoqda{'personId' in editing ? ` · Mijoz: ${editing.personName ?? "yo'q"}` : ''} — yakunlansa eski chek bekor bo'ladi</Text>
          <Pressable onPress={() => { setEditing(null); setCart([]); setPerson(null); }} hitSlop={8}><Text style={{ color: C.err, fontWeight: '700' }}>Bekor</Text></Pressable>
        </View>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Text style={[s.label, { flex: 1 }]}>Savat · {lines.length}</Text>
        <Pressable onPress={printCart} disabled={!lines.length} hitSlop={8} accessibilityLabel="Chek chiqarish" style={{ opacity: lines.length ? 1 : 0.35 }}>
          <Text style={{ fontSize: 22 }}>🖨</Text>
        </Pressable>
        {!!lines.length && <Pressable onPress={() => setCart([])}><Text style={{ color: C.err, fontWeight: '600' }}>🗑 Tozalash</Text></Pressable>}
      </View>
      <ScrollView ref={cartRef} style={{ flex: 1, minHeight: 120 }} contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled">
        {lines.map((l) => (
          <View key={l.productId} onLayout={(e) => { lineY.current[l.productId] = e.nativeEvent.layout.y; if (editQty === l.productId) scrollTo(l.productId); }}
            style={[s.card, { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }, editQty === l.productId && { borderColor: C.accent, borderWidth: 2 }]}>
            <Photo photo={l.p.photo} size={44} radius={10}><Text style={{ fontSize: 17, fontWeight: '800', color: C.accent }}>{l.p.name.slice(0, 1).toUpperCase()}</Text></Photo>
            <View style={{ flex: 1 }}>
              <Text style={[s.text, { fontWeight: '600' }]} numberOfLines={1}>{l.p.name}</Text>
              {/* the buyer's price type lets the seller change the price (within its min / max) */}
              {priceFor === l.productId ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <TextInput autoFocus selectTextOnFocus style={[s.input, { width: 110, paddingVertical: 4 }]} keyboardType="decimal-pad" value={priceDraft}
                    {...kioskField(priceDraft, setPriceDraft, { fresh: true, money: true })} onBlur={() => savePrice(l)} onSubmitEditing={() => savePrice(l)} />
                  <Text style={s.muted}>so'm{l.p.edit?.min != null || l.p.edit?.max != null ? ` (${l.p.edit?.min != null ? fmtMoney(l.p.edit.min) : '…'} – ${l.p.edit?.max != null ? fmtMoney(l.p.edit.max) : '…'})` : ''}</Text>
                </View>
              ) : l.p.edit ? (
                <Pressable onPress={() => { setPriceDraft(String(l.unit)); setPriceFor(l.productId); }} hitSlop={6}>
                  <Text style={{ color: l.custom ? C.warn : C.accent, textDecorationLine: 'underline' }}>{fmtMoney(l.unit)} so'm ✎</Text>
                </Pressable>
              ) : <Text style={s.muted}>{fmtMoney(l.unit)} so'm</Text>}
              <Text style={[s.text, { fontWeight: '700' }]}>{fmtMoney(l.sum)} so'm</Text>
              {/* a product sold by the box: yashik + dona (emptying never removes it — the bin does) */}
              {!!l.p.box && (
                <View style={{ marginTop: 6, gap: 2 }}>
                  <BoxQty box={l.p.box} focusKey={editQty === l.productId ? pickTick : 0} value={String(l.qty)} onChange={(v) => { const n = toNumber(v || 0); if (n > 0) setQty(l.productId, n); }} />
                  <Text style={[s.muted, { fontSize: 13 }]}>📦 1 yashikda {l.p.box} {l.p.unit}</Text>
                </View>
              )}
            </View>
            {!l.p.box && <>
            <Pressable onPress={() => setQty(l.productId, r2(l.qty - 1))} style={[s.btnGhost, { paddingHorizontal: 14, paddingVertical: 8 }]}><Text style={s.btnGhostText}>−</Text></Pressable>
            {editQty === l.productId ? (
              // the quantity opens selected: the first digit typed replaces it. Emptying the field
              // never removes the product (that is the bin button); left empty, the old quantity stays.
              <TextInput autoFocus selectTextOnFocus style={[s.input, { width: 80, textAlign: 'center', paddingVertical: 6 }]} keyboardType="decimal-pad" value={qtyDraft}
                {...kioskField(qtyDraft, (v) => { setQtyDraft(v); const n = toNumber(v || 0); if (n > 0) setQty(l.productId, n); }, { fresh: true })}
                onBlur={() => setEditQty(null)} onSubmitEditing={() => setEditQty(null)} />
            ) : (
              <Pressable onPress={() => { setQtyDraft(String(l.qty)); setEditQty(l.productId); }} style={{ minWidth: 50, alignItems: 'center' }}><Text style={{ fontSize: 20, fontWeight: '700', color: C.text }}>{fmtQty(l.qty)}</Text></Pressable>
            )}
            <Pressable onPress={() => setQty(l.productId, r2(l.qty + 1))} style={[s.btnGhost, { paddingHorizontal: 14, paddingVertical: 8 }]}><Text style={s.btnGhostText}>+</Text></Pressable>
            </>}
            <Pressable onPress={() => setQty(l.productId, 0)} hitSlop={8}><Text style={{ fontSize: 18 }}>🗑</Text></Pressable>
          </View>
        ))}
        {!lines.length && <Text style={[s.muted, { padding: 12 }]}>{wide ? 'Chapdan mahsulot tanlang.' : "Savat bo'sh — «‹ Mahsulotlar» dan tanlang."}</Text>}
      </ScrollView>
      <View style={[s.card, { gap: 10, backgroundColor: C.accentSoft, borderColor: C.accentSoft }]}>
        <View style={{ flexDirection: 'row' }}><Text style={[s.text, { flex: 1 }]}>Umumiy miqdor</Text><Text style={[s.text, { fontWeight: '700' }]}>{fmtQty(count)}</Text></View>
        <View style={{ flexDirection: 'row' }}><Text style={[s.h2, { flex: 1 }]}>Jami</Text><Text style={[s.h2, { fontWeight: '800', color: C.accent }]}>{fmtMoney(total)} so'm</Text></View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {api.can('sales.pos_return') && editing?.type !== 'sale' && <Btn title={editing ? 'Qaytarish (tahrir)' : 'Qaytarish'} kind={api.can('sales.pos') && !editing ? 'ghost' : undefined} style={{ flex: 1 }} disabled={!lines.length || busy}
            onPress={() => setRet({ kind: editing?.kind ?? null })} />}
          {api.can('sales.pos') && editing?.type !== 'return' && <Btn title={editing ? 'Sotish (tahrir)' : 'Sotish'} style={{ flex: 1 }} disabled={!lines.length || busy} onPress={() => (quyma.length ? setWarnQuyma(true) : setPay(true))} />}
        </View>
      </View>
    </View>
  );
  return (
    <View style={{ flex: 1, padding: 12, gap: 12, flexDirection: wide ? 'row' : 'column' }}>
      {(wide || !cartOpen) && left}
      {wide && <View style={{ width: 1, backgroundColor: C.line }} />}
      {(wide || cartOpen) && right}
      {/* phone: a cart bar under the product list; tapping it opens the cart */}
      {!wide && !cartOpen && (
        <Pressable onPress={() => setCartOpen(true)} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 16,
          backgroundColor: lines.length ? C.accent : C.card, borderWidth: 1, borderColor: lines.length ? C.accent : C.line }, pressed && { opacity: 0.85 }]}>
          <View style={{ minWidth: 30, height: 30, borderRadius: 15, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: lines.length ? C.accentText : C.accentSoft }}>
            <Text style={{ fontWeight: '800', color: C.accent }}>{lines.length}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 13, fontWeight: '600', color: lines.length ? C.accentText : C.muted, opacity: 0.85 }}>{person ? person.name : 'SAVAT'}</Text>
            <Text style={{ fontSize: 19, fontWeight: '800', color: lines.length ? C.accentText : C.text }}>{fmtMoney(total)} so'm</Text>
          </View>
          <Text style={{ fontSize: 16, fontWeight: '700', color: lines.length ? C.accentText : C.accent }}>Savatni ochish ›</Text>
        </Pressable>
      )}
      <CustomerPicker visible={picker} onClose={() => setPicker(false)} onPick={(p) => { choosePerson(p); setPicker(false); }} />
      {/* quyma is what the pourers are working with: the seller is told before the payment */}
      <Modal visible={warnQuyma} transparent animationType="fade" onRequestClose={() => setWarnQuyma(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' }} onPress={() => setWarnQuyma(false)} />
        <View style={{ position: 'absolute', top: '22%', left: wide ? '25%' : 16, right: wide ? '25%' : 16, backgroundColor: C.card, borderRadius: 16, padding: 18, gap: 12, borderWidth: 2, borderColor: C.warn }}>
          <Text style={[s.h2, { color: C.warn }]}>⚠ Quyish bosqichidagi mahsulotdan sotyapsiz</Text>
          <Text style={[s.text, { fontSize: 18 }]}>Quyuvchilarni bu haqida ogohlantiring!</Text>
          {quyma.map((l) => <View key={l.productId} style={{ flexDirection: 'row', gap: 8 }}><Text style={[s.text, { flex: 1 }]}>{l.p.name}</Text><Text style={[s.text, { fontWeight: '800' }]}>{fmtQty(l.qty)} {l.p.unit}</Text></View>)}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Btn title="Orqaga" kind="ghost" style={{ flex: 1 }} onPress={() => setWarnQuyma(false)} />
            <Btn title="Tushundim, davom etish" style={{ flex: 1.6 }} onPress={() => { setWarnQuyma(false); setPay(true); }} />
          </View>
        </View>
      </Modal>
      <PayModal visible={pay} title="Yakunlash — sotuv" total={total} allowDebt={!!person} busy={busy} onClose={() => setPay(false)} note={note} onNote={setNote}
        onFinish={(ls) => finish('sale', { payments: ls, note: note.trim() }, 'Sotuv')} />
      {/* return: first Toza / Muddati o'tgan; with a customer off the balance, else paid back */}
      <Modal visible={!!ret && !ret.kind} transparent animationType="fade" onRequestClose={() => setRet(null)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' }} onPress={() => setRet(null)} />
        <View style={{ position: 'absolute', top: '25%', left: wide ? '25%' : 16, right: wide ? '25%' : 16, backgroundColor: C.card, borderRadius: 16, padding: 18, gap: 12 }}>
          <Text style={s.h2}>Qaytarish — {fmtMoney(total)} so'm</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Btn title="Toza" kind="ghost" style={{ flex: 1 }} onPress={() => setRet({ kind: 'clean' })} />
            <Btn title="Muddati o'tgan" kind="ghost" style={{ flex: 1 }} onPress={() => setRet({ kind: 'expired' })} />
          </View>
        </View>
      </Modal>
      <Modal visible={!!ret?.kind && !!person} transparent animationType="fade" onRequestClose={() => setRet(null)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' }} onPress={() => setRet(null)} />
        <View style={{ position: 'absolute', top: '25%', left: wide ? '25%' : 16, right: wide ? '25%' : 16, backgroundColor: C.card, borderRadius: 16, padding: 18, gap: 12 }}>
          <Text style={s.h2}>Qaytarish ({ret?.kind === 'expired' ? "muddati o'tgan" : 'toza'})</Text>
          {seeBal && person?.balance != null && <Text style={s.muted}>Balans: {fmtMoney(person.balance)} → {fmtMoney(r2(person.balance - total))}</Text>}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Btn title="Orqaga" kind="ghost" style={{ flex: 1 }} onPress={() => setRet(null)} />
            <Btn title={busy ? '…' : 'Yakunlash'} style={{ flex: 1 }} disabled={busy} onPress={() => finish('return', { kind: ret.kind }, 'Qaytarish')} />
          </View>
        </View>
      </Modal>
      <PayModal visible={!!ret?.kind && !person} title={`Qaytarish (${ret?.kind === 'expired' ? "muddati o'tgan" : 'toza'}) — pulni qaytarish`} total={total} busy={busy}
        onClose={() => setRet(null)} onFinish={(ls) => finish('return', { kind: ret.kind, payments: ls }, 'Qaytarish')}
        extra={<Text style={s.muted}>Mijoz tanlanmagan — qaytariladigan pul kassadan beriladi.</Text>} />
    </View>
  );
}
