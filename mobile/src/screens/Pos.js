import { useEffect, useMemo, useState } from 'react';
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
const r2 = (n) => Math.round(n * 100) / 100;
const METHODS = [['cash', 'Naqd'], ['card', 'Karta'], ['bank', 'Bank'], ['debt', 'Qarzdorlik']];

function CustomerPicker({ visible, onPick, onClose }) {
  const narrow = useWindowDimensions().width < 760;
  const [q, setQ] = useState('');
  const [list, setList] = useState([]);
  const [adding, setAdding] = useState(null);
  useEffect(() => {
    if (!visible) return undefined;
    const t = setTimeout(() => { api.erp('GET', `/sales/pos/persons?q=${encodeURIComponent(q)}`).then(setList).catch(() => {}); }, 250);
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
                  <Text style={{ color: p.balance > 0 ? C.err : C.muted, fontWeight: '700' }}>{fmtMoney(p.balance)}</Text>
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
function PayModal({ visible, title, total, allowDebt, onClose, onFinish, busy, extra }) {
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
          <TextInput style={[s.input, { fontSize: 20 }]} keyboardType="decimal-pad" value={amount} {...kioskField(amount, setAmount)} placeholder="Summa" placeholderTextColor={C.placeholder} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {METHODS.filter(([m]) => m !== 'debt' || allowDebt !== undefined).map(([m, t]) => (
              <Pressable key={m} disabled={left <= 0 || (m === 'debt' && !allowDebt)} onPress={() => add(m)}
                style={[s.card, { flexBasis: '30%', flexGrow: 1, alignItems: 'center', paddingVertical: 16 }, (left <= 0 || (m === 'debt' && !allowDebt)) && { opacity: 0.4 }]}>
                <Text style={[s.text, { fontWeight: '700' }]}>{t}</Text>
                {m === 'debt' && !allowDebt && <Text style={[s.muted, { fontSize: 12 }]}>mijoz tanlang</Text>}
              </Pressable>
            ))}
          </View>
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

export function Pos({ onDone, preset, onPresetUsed }) {
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const [person, setPerson] = useState(null);
  // prices follow the buyer: their price type, or "Tanlanmagan mijozlar" without one
  const { data: products, err, load } = useLoad(() => api.erp('GET', `/sales/pos/products${person?.id ? `?personId=${person.id}` : ''}`), [person?.id]);
  const [q, setQ] = useState('');
  const [cart, setCart] = useState([]); // { productId, qty }
  const [picker, setPicker] = useState(false);
  const [pay, setPay] = useState(false);
  const [ret, setRet] = useState(null); // null | { kind }
  const [editQty, setEditQty] = useState(null);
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
    if (preset.person) {
      setPerson(preset.person);
      api.erp('GET', `/sales/pos/persons?q=${encodeURIComponent(preset.person.name)}`).then((l) => { const p = l.find((x) => x.id === preset.person.id); if (p) setPerson(p); }).catch(() => {});
    } else setPerson(null);
    setRet({ kind: null });
    onPresetUsed?.();
  }, [preset]);
  const list = (products ?? []).filter((p) => !q || textMatch(p.name, q));
  const lines = cart.filter((c) => P[c.productId]).map((c) => ({ ...c, p: P[c.productId], sum: r2(c.qty * (P[c.productId].price ?? 0)) }));
  const total = r2(lines.reduce((a, l) => a + l.sum, 0));
  const count = lines.reduce((a, l) => a + l.qty, 0);
  const add = (p) => {
    if (p.price == null) { notify('Narx yo\'q', `"${p.name}" uchun narx belgilanmagan (Savdo → Narxlar)`); return; }
    setCart((c) => (c.some((x) => x.productId === p.id) ? c.map((x) => (x.productId === p.id ? { ...x, qty: x.qty + 1 } : x)) : [...c, { productId: p.id, qty: 1 }]));
  };
  const setQty = (pid, qty) => setCart((c) => (qty > 0 ? c.map((x) => (x.productId === pid ? { ...x, qty } : x)) : c.filter((x) => x.productId !== pid)));
  const finish = async (path, body, msg) => {
    setBusy(true);
    try {
      const d = await api.send('POST', `/api/erp/sales/pos/${path}`, { uuid: randomUUID(), personId: person?.id ?? null, lines: lines.map((l) => ({ productId: l.productId, qty: l.qty })), ...body }, msg);
      setPay(false); setRet(null); setCart([]); setPerson(null); setCartOpen(false);
      if (d.queued) { onDone("Internet yo'q — navbatga qo'yildi, internet chiqqanda yuboriladi (chek keyin)"); return; }
      try { printHtml((await api.erp('GET', `/sales/pos/receipt/${d.id}`)).html); } catch { /* the sale is saved; printing is optional */ }
      onDone(`${msg} ${d.label}: ${fmtMoney(d.total)}`);
      load();
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };

  const left = (
    <View style={{ flex: wide ? 1.2 : 1, gap: 10 }}>
      <SearchBar value={q} onChange={setQ} placeholder="🔍  Mahsulot nomi" />
      <Err err={err} />
      <ScrollView contentContainerStyle={[{ gap: 8, paddingBottom: 12 }, wide && { flexDirection: 'row', flexWrap: 'wrap', gap: 10 }]} keyboardShouldPersistTaps="handled">
        {wide && list.map((p) => {
          const n = cart.find((c) => c.productId === p.id)?.qty;
          return (
            // monoblok: big tiles for the touch screen; the count in the cart in the corner
            <Pressable key={p.id} onPress={() => add(p)} style={({ pressed }) => [s.card, { width: '31.5%', flexGrow: 0, minHeight: 132, padding: 12, gap: 6 },
              p.stock <= 0 && { opacity: 0.55 }, !!n && { borderColor: C.accent, borderWidth: 2 }, pressed && { backgroundColor: C.accentSoft }]}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                <Photo photo={p.photo} size={p.photo ? 72 : 40} radius={12}>
                  <Text style={{ fontSize: 18, fontWeight: '800', color: C.accent }}>{p.name.slice(0, 1).toUpperCase()}</Text>
                </Photo>
                {!!n && <View style={{ minWidth: 28, height: 28, borderRadius: 14, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }}>
                  <Text style={{ color: C.accentText, fontWeight: '800' }}>{fmtQty(n)}</Text></View>}
              </View>
              <Text style={[s.text, { fontWeight: '700', fontSize: 16 }]} numberOfLines={2}>{p.name}</Text>
              <View style={{ flex: 1 }} />
              <Text style={{ fontSize: 13, color: C.muted }}>{fmtQty(p.stock)} {p.unit}</Text>
              <Text style={{ fontSize: 17, fontWeight: '800', color: p.price == null ? C.err : C.accent }}>{p.price == null ? "narx yo'q" : `${fmtMoney(p.price)} so'm`}</Text>
            </Pressable>
          );
        })}
        {!wide && list.map((p) => {
          const n = cart.find((c) => c.productId === p.id)?.qty;
          return (
          <Pressable key={p.id} onPress={() => add(p)} style={({ pressed }) => [s.card, { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
            p.stock <= 0 && { opacity: 0.55 }, !!n && { borderColor: C.accent }, pressed && { backgroundColor: C.accentSoft }]}>
            {p.photo ? (
              <View>
                <Photo photo={p.photo} size={52} radius={14} />
                {!!n && <View style={{ position: 'absolute', top: -6, right: -6, minWidth: 24, height: 24, borderRadius: 12, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 }}>
                  <Text style={{ color: C.accentText, fontWeight: '800', fontSize: 13 }}>{fmtQty(n)}</Text></View>}
              </View>
            ) : (
              <View style={{ width: 52, height: 52, borderRadius: 14, backgroundColor: n ? C.accent : C.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: n ? 18 : 22, fontWeight: '800', color: n ? C.accentText : C.accent }}>{n ? fmtQty(n) : p.name.slice(0, 1).toUpperCase()}</Text>
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text style={[s.text, { fontWeight: '600' }]} numberOfLines={2}>{p.name}</Text>
              <Text style={s.muted}>{fmtQty(p.stock)} {p.unit}</Text>
            </View>
            <Text style={{ fontSize: 17, fontWeight: '800', color: p.price == null ? C.err : C.accent }}>{p.price == null ? "narx yo'q" : `${fmtMoney(p.price)} so'm`}</Text>
          </Pressable>
          );
        })}
        {products && !list.length && <Text style={s.muted}>Mahsulot topilmadi</Text>}
      </ScrollView>
    </View>
  );
  const right = (
    <View style={{ flex: 1, gap: 10 }}>
      {!wide && <Pressable onPress={() => setCartOpen(false)} hitSlop={8}><Text style={{ color: C.accent, fontSize: 17, fontWeight: '600' }}>‹ Mahsulotlar</Text></Pressable>}
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <Pressable onPress={() => setPicker(true)} style={[s.input, { flex: 1, justifyContent: 'center' }]}>
          <Text style={{ fontSize: 17, color: person ? C.text : C.muted }}>{person ? person.name : '🔍  Mijoz (ixtiyoriy)'}</Text>
        </Pressable>
        {person ? <Btn title="✕" kind="ghost" onPress={() => setPerson(null)} /> : <Pressable onPress={() => setPicker(true)} accessibilityLabel="Mijoz tanlash"
          style={({ pressed }) => [s.btnGhost, { paddingVertical: 10, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' }, pressed && { opacity: 0.7 }]}>
          <Icon d={ICONS.accountPlus} size={26} color={C.accent} />
        </Pressable>}
      </View>
      {!!person && <Text style={s.text}>Balans: <Text style={{ fontWeight: '700', color: person.balance > 0 ? C.err : C.text }}>{fmtMoney(person.balance)}</Text></Text>}
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={[s.label, { flex: 1 }]}>Savat · {lines.length}</Text>
        {!!lines.length && <Pressable onPress={() => setCart([])}><Text style={{ color: C.err, fontWeight: '600' }}>🗑 Tozalash</Text></Pressable>}
      </View>
      <ScrollView style={{ flex: 1, minHeight: 120 }} contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled">
        {lines.map((l) => (
          <View key={l.productId} style={[s.card, { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }]}>
            <Photo photo={l.p.photo} size={44} radius={10}><Text style={{ fontSize: 17, fontWeight: '800', color: C.accent }}>{l.p.name.slice(0, 1).toUpperCase()}</Text></Photo>
            <View style={{ flex: 1 }}>
              <Text style={[s.text, { fontWeight: '600' }]} numberOfLines={1}>{l.p.name}</Text>
              <Text style={s.muted}>{fmtMoney(l.p.price)} so'm</Text>
              <Text style={[s.text, { fontWeight: '700' }]}>{fmtMoney(l.sum)} so'm</Text>
              {/* a product sold by the box: yashik + dona (emptying never removes it — the bin does) */}
              {!!l.p.box && (
                <View style={{ marginTop: 6, gap: 2 }}>
                  <BoxQty box={l.p.box} value={String(l.qty)} onChange={(v) => { const n = toNumber(v || 0); if (n > 0) setQty(l.productId, n); }} />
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
          {api.can('sales.pos_return') && <Btn title="Qaytarish" kind={api.can('sales.pos') ? 'ghost' : undefined} style={{ flex: 1 }} disabled={!lines.length || busy} onPress={() => setRet({ kind: null })} />}
          {api.can('sales.pos') && <Btn title="Sotish" style={{ flex: 1 }} disabled={!lines.length || busy} onPress={() => setPay(true)} />}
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
      <CustomerPicker visible={picker} onClose={() => setPicker(false)} onPick={(p) => { setPerson(p); setPicker(false); }} />
      <PayModal visible={pay} title="Yakunlash — sotuv" total={total} allowDebt={!!person} busy={busy} onClose={() => setPay(false)}
        onFinish={(ls) => finish('sale', { payments: ls }, 'Sotuv')} />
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
          <Text style={s.muted}>Balans: {fmtMoney(person?.balance ?? 0)} → {fmtMoney(r2((person?.balance ?? 0) - total))}</Text>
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
