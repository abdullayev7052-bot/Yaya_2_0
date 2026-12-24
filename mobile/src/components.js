import { useCallback, useEffect, useRef, useState } from 'react';
import { Dimensions, Image, Modal, PanResponder, Platform, Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { getBrand, getServerUrl } from './api';
import * as store from './db';
import { useBack } from './back';
import { C, fmtTime, s } from './ui';

// A personal phone (the short side of the screen under 600 px), not a monoblock / computer /
// tablet: no monoblock mode and no switching between people there.
export const isPhone = () => { const { width, height } = Dimensions.get('screen'); return Math.min(width, height) < 600; };
export const fmtMoney = (n) => (n == null ? '—' : String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '));

// A product's or a person's photo (square, uploaded in the panel); without one, `children`
// (the initials / first letter) shows on the usual tile.
export function Photo({ photo, size = 48, radius = 12, round = false, bg = C.accentSoft, style, children }) {
  const box = { width: size, height: size, borderRadius: round ? size / 2 : radius, overflow: 'hidden', backgroundColor: bg, alignItems: 'center', justifyContent: 'center' };
  if (photo) return <View style={[box, style]}><Image source={{ uri: `${getServerUrl()}/api/public/img/${photo}` }} style={{ width: size, height: size }} resizeMode="cover" /></View>;
  return <View style={[box, style]}>{children}</View>;
}

// Yaya Agent has its own logo, kept in the app; Yaya 2.0 shows the one of the admin panel
const AGENT_LOGO = process.env.EXPO_PUBLIC_VARIANT === 'agent' ? require('../assets/agent-logo.png') : null;
export const ownLogo = !!AGENT_LOGO;
export function Logo({ size = 48 }) {
  if (AGENT_LOGO) return <Image source={AGENT_LOGO} style={{ width: size, height: size }} resizeMode="contain" accessibilityLabel="Logo" />;
  const b = getBrand();
  if (b.logo) return <Image source={{ uri: b.logo }} style={{ width: size, height: size }} resizeMode="contain" accessibilityLabel="Logo" />;
  return null;
}

// Inner screens (a form opened inside a section) have their own Header with a
// back arrow. While one is shown, the section's header and tabs hide, so there
// is only one back arrow on screen. `root` marks the section header itself.
let innerHeaders = 0;
const innerSubs = new Set();
export function useInnerHeaderOpen() {
  const [n, setN] = useState(innerHeaders);
  useEffect(() => { const f = (x) => setN(x); innerSubs.add(f); f(innerHeaders); return () => innerSubs.delete(f); }, []);
  return n > 0;
}
export function Header({ title, onBack, right, root }) {
  // The phone's own back button mirrors this arrow.
  useBack(onBack, !!onBack);
  useEffect(() => {
    if (root) return undefined;
    innerHeaders += 1; innerSubs.forEach((f) => f(innerHeaders));
    return () => { innerHeaders -= 1; innerSubs.forEach((f) => f(innerHeaders)); };
  }, [root]);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, gap: 10 }}>
      {onBack && (
        <Pressable onPress={onBack} hitSlop={12} accessibilityLabel="Orqaga"
          style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 24, lineHeight: 26, color: C.text, marginTop: -2 }}>‹</Text>
        </Pressable>
      )}
      <Text style={[s.h2, { flex: 1, fontWeight: '800' }]} numberOfLines={2}>{title}</Text>
      {right}
    </View>
  );
}

export function Tile({ label, value, sub, wide }) {
  const desk = useWindowDimensions().width >= 900; // monoblok: up to four in a row
  return (
    <View style={[s.card, { flexBasis: wide ? '100%' : desk ? '22%' : '47%', flexGrow: 1, padding: 14, gap: 2 }]}>
      <Text style={s.label} numberOfLines={1}>{label}</Text>
      <Text style={{ fontSize: 24, fontWeight: '800', color: C.text, letterSpacing: -0.3 }} adjustsFontSizeToFit numberOfLines={1}>{value}</Text>
      {!!sub && <Text style={{ fontSize: 13, color: C.muted }}>{sub}</Text>}
    </View>
  );
}

// Status pill: soft tinted background, coloured text (colours read at render so
// night mode applies).
const STATUS = {
  open: ['Ochiq', 'warn'], editing: ['Tahrir', 'warn'], closed: ['Qabul kutmoqda', 'warn'], accepted: ['Qabul qilingan', 'ok'], cancelled: ['Bekor qilingan', 'err'],
};
export function Pill({ text, tone = 'muted' }) {
  const color = C[tone] ?? C.muted;
  const bg = tone === 'muted' ? C.bg : (C[`${tone}Soft`] ?? C.bg);
  return (
    <View style={{ backgroundColor: bg, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 3, alignSelf: 'flex-start' }}>
      <Text style={{ color, fontSize: 13, fontWeight: '700' }}>{text}</Text>
    </View>
  );
}
export function ShiftBadge({ status }) {
  const [t, tone] = STATUS[status] ?? [status, 'muted'];
  return <Pill text={t} tone={tone} />;
}

export function Chip({ label, on, onPress }) {
  return (
    <Pressable onPress={onPress} style={[{ flexGrow: 1, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 99, borderWidth: 1,
      borderColor: C.line, backgroundColor: C.card, alignItems: 'center' }, on && { backgroundColor: C.accent, borderColor: C.accent }]}>
      <Text style={{ color: on ? C.accentText : C.text, fontSize: 15, fontWeight: '700' }} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

// A row of filter tabs the user can reorder on their own device: long-press any
// tab (~0.6s) to enter arrange mode, then nudge each left/right with ‹ ›. The
// order is the caller's to persist (locally, per device); the first tab is what
// opens by default. `items` is [[key,label],...]; `order` an array of keys.
export function ReorderTabs({ items, order, active, onPick, onReorder }) {
  const [edit, setEdit] = useState(false);
  const ordered = order.filter((k) => items.some((i) => i[0] === k))
    .concat(items.filter((i) => !order.includes(i[0])).map((i) => i[0]));
  const labelOf = (k) => (items.find((i) => i[0] === k) || [k, k])[1];
  const move = (dir) => {
    const arr = [...ordered];
    const i = arr.indexOf(active); const j = i + dir;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    onReorder(arr);
  };
  // A single, never-wrapping row of tabs; long-press any tab to arrange, then
  // move the selected one left/right. Kept to one row so it never balloons.
  return (
    <View style={{ gap: 6, width: '100%', maxWidth: 640 }}>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {ordered.map((k) => (
          <Pressable key={k} onPress={() => onPick(k)} onLongPress={() => setEdit(true)} delayLongPress={600}
            style={[{ flex: 1, paddingHorizontal: 4, paddingVertical: 10, borderRadius: 99, borderWidth: 1, borderColor: C.line, backgroundColor: C.card, alignItems: 'center' },
              active === k && { backgroundColor: C.accent, borderColor: C.accent }, edit && active !== k && { borderStyle: 'dashed', borderColor: C.accent }]}>
            <Text style={{ fontSize: 14, fontWeight: '700', color: active === k ? C.accentText : C.text }} numberOfLines={1} adjustsFontSizeToFit>{labelOf(k)}</Text>
          </Pressable>
        ))}
      </View>
      {edit && (
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
          <Text style={[s.muted, { flex: 1 }]} numberOfLines={1}>«{labelOf(active)}» ni ko'chiring</Text>
          <Pressable onPress={() => move(-1)} style={[s.btnGhost, { paddingHorizontal: 16 }]}><Text style={s.btnGhostText}>◀</Text></Pressable>
          <Pressable onPress={() => move(1)} style={[s.btnGhost, { paddingHorizontal: 16 }]}><Text style={s.btnGhostText}>▶</Text></Pressable>
          <Pressable onPress={() => setEdit(false)} style={[s.btn, { paddingHorizontal: 16, paddingVertical: 10 }]}><Text style={s.btnText}>✓</Text></Pressable>
        </View>
      )}
    </View>
  );
}

// The tabs of a section whose order is the person's own: a short press opens; held for two
// seconds a tab is picked up and moves with the finger (mouse). onReorder(keys) on release.
export function DragTabs({ items, active, onPick, onReorder, pill }) {
  const [keys, setKeys] = useState(null); // the order while one is being moved
  const [held, setHeld] = useState(null);
  const r = useRef({ els: {}, w: {} }).current; // the tabs and their widths, measured when one is picked up
  const gap = pill ? 6 : 8;
  const own = items.map((x) => x[0]);
  const shown = (keys ?? own).filter((k) => own.includes(k)).map((k) => items.find((x) => x[0] === k));
  r.onReorder = onReorder;
  const end = () => {
    const k = r.moved ? r.keys : null;
    r.held = null; r.drag = false; r.keys = null; r.w = {}; r.moved = false;
    setHeld(null); setKeys(null);
    if (k) r.onReorder(k);
  };
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponderCapture: () => !!r.held,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { r.drag = true; },
    onPanResponderMove: (_e, g) => {
      const l = r.keys;
      if (!r.held || l.some((k) => !r.w[k])) return;
      // the middle of a tab when they stand in this order
      const midIn = (list, k) => list.slice(0, list.indexOf(k)).reduce((a, x) => a + r.w[x] + gap, 0) + r.w[k] / 2;
      const mid = (k) => midIn(l, k);
      const i = l.indexOf(r.held); const at = midIn(r.start, r.held) + g.dx;
      const j = i > 0 && at < mid(l[i - 1]) ? i - 1 : i < l.length - 1 && at > mid(l[i + 1]) ? i + 1 : i;
      if (j === i) return;
      const next = [...l]; next.splice(j, 0, next.splice(i, 1)[0]);
      r.keys = next; r.moved = true; setKeys(next);
    },
    onPanResponderRelease: end,
    onPanResponderTerminate: end,
  })).current;
  return (
    <View {...pan.panHandlers} style={pill ? { flexDirection: 'row', gap: 6, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 99, padding: 4 } : { flexDirection: 'row', gap: 8 }}>
      {shown.map(([k, label]) => (
        <Pressable key={k} ref={(el) => { r.els[k] = el; }} delayLongPress={2000}
          onPress={() => onPick(k)} onLongPress={() => {
            r.held = k; r.keys = own; r.start = own; r.moved = false; setHeld(k);
            for (const x of own) r.els[x]?.measureInWindow((_x, _y, w) => { r.w[x] = w; });
          }}
          onPressOut={() => setTimeout(() => { if (r.held && !r.drag) end(); }, 0)}
          style={[{ borderRadius: 99, paddingVertical: 9, paddingHorizontal: pill ? 18 : 16, backgroundColor: active === k ? C.accent : pill ? 'transparent' : C.card },
            !pill && { borderWidth: 1, borderColor: active === k ? C.accent : C.line },
            held === k && { transform: [{ scale: 1.08 }], opacity: 0.85 }, held === k && active !== k && { backgroundColor: C.accentSoft }]}>
          <Text selectable={false} style={{ fontSize: 15, fontWeight: '700', color: active === k ? C.accentText : C.muted }}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0', '⌫'];

/**
 * Big on-screen number pad. value is a string with ',' as decimal separator.
 * decimals=0 hides the comma key (money). Laptop keyboard works in the browser tester.
 */
export function Keypad({ value, onChange, onSubmit, onCancel, decimals = 2, maxDigits = 6 }) {
  const press = (k) => {
    let next = value;
    if (k === '⌫') next = value.slice(0, -1);
    else if (k === ',') { if (decimals && !value.includes(',')) next = (value || '0') + ','; }
    else if (value === '0') next = k;
    else if (new RegExp(`,\\d{${decimals}}$`).test(value) || value.replace(',', '').length >= maxDigits) return;
    else next = value + k;
    onChange(next);
  };
  const handler = useRef(null);
  handler.current = (e) => {
    if (/^\d$/.test(e.key)) press(e.key);
    else if (e.key === ',' || e.key === '.') press(',');
    else if (e.key === 'Backspace') press('⌫');
    else if (e.key === 'Enter') onSubmit?.();
    else if (e.key === 'Escape') onCancel?.();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  useEffect(() => {
    if (Platform.OS !== 'web') return undefined;
    const onKey = (e) => {
      if (e.target?.tagName === 'INPUT' || e.target?.tagName === 'TEXTAREA') return;
      handler.current?.(e);
    };
    // Capture phase: a focused button (e.g. a product chip) must not swallow Enter.
    globalThis.addEventListener('keydown', onKey, true);
    return () => globalThis.removeEventListener('keydown', onKey, true);
  }, []);
  return (
    <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {KEYS.map((k) => (k === ',' && !decimals ? <View key={k} style={{ width: '31.5%', flexGrow: 1 }} /> : (
        <Pressable key={k} onPress={() => press(k)}
          style={({ pressed }) => [s.card, { width: '31.5%', flexGrow: 1, alignItems: 'center', justifyContent: 'center',
            padding: 0, minHeight: 60 }, pressed && { backgroundColor: C.line }]}>
          <Text style={{ fontSize: 30, fontWeight: '600', color: C.text }}>{k}</Text>
        </Pressable>
      )))}
    </View>
  );
}

export const toNumber = (v) => Number(String(v).replace(',', '.'));
export const digitsOf = (v) => String(v ?? '').replace(/\D/g, '');

// Smart text key for search: lower-case, treat "x" and "h" as the same letter,
// and drop apostrophes/accents. So "Hurmo" finds "Xurmo" and "Ozbek" finds "O'zbek".
export const normText = (s) => String(s ?? '').toLowerCase()
  .replace(/['‘’ʻʼ`´]/g, '')
  .replace(/x/g, 'h');
export const textMatch = (haystack, query) => normText(haystack).includes(normText(query));

// Search by name, address or phone digits ("93 111" finds 931112233).
export function matches(item, query) {
  const q = normText(query.trim());
  if (!q) return true;
  const d = digitsOf(query);
  return normText(item.name).includes(q) || normText(item.address).includes(q)
    || (d.length >= 2 && digitsOf(item.phone).includes(d));
}

// ---- dates (Tashkent business day = UTC+5) ----
export const todayLocal = () => new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
export const addDays = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
export const fmtDay = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
export const fmtDT = (iso) => {
  if (!iso) return '';
  const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso.replace(' ', 'T')}Z`);
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')} ${fmtTime(d.toISOString())}`;
};
export const METHOD = { cash: 'Naqd', card: 'Karta', transfer: 'O\'tkazma' };

// Loads data and keeps error/refresh state in one place.
export function useLoad(fn, deps) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setBusy(true);
    setErr('');
    try { setData(await fn()); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { load(); }, [load]);
  return { data, err, busy, load, setData };
}

export const Err = ({ err }) => (err ? <Text style={[s.err, { padding: 12 }]}>{err}</Text> : null);

// A search field with a built-in clear "✕" on the right. `right` adds a button
// (e.g. "+") next to it.
export function SearchBar({ value, onChange, placeholder = '🔍  Ism yoki telefon raqam', right }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ flex: 1, justifyContent: 'center' }}>
        <TextInput style={[s.input, { paddingRight: 38 }]} value={value} onChangeText={onChange}
          placeholder={placeholder} placeholderTextColor={C.muted} autoCorrect={false} />
        {!!value && (
          <Pressable onPress={() => onChange('')} hitSlop={12}
            style={{ position: 'absolute', right: 6, width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 17, color: C.muted }}>✕</Text>
          </Pressable>
        )}
      </View>
      {right}
    </View>
  );
}

export function DayPicker({ day, onChange }) {
  const today = todayLocal();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Pressable style={[s.btnGhost, { paddingHorizontal: 18 }]} onPress={() => onChange(addDays(day, -1))}><Text style={s.btnGhostText}>‹</Text></Pressable>
      <Pressable style={{ flex: 1 }} onPress={() => onChange(today)}>
        <Text style={[s.h2, { textAlign: 'center' }]}>{day === today ? `Bugun, ${fmtDay(day)}` : fmtDay(day)}</Text>
      </Pressable>
      <Pressable style={[s.btnGhost, { paddingHorizontal: 18 }, day >= today && { opacity: 0.3 }]} disabled={day >= today}
        onPress={() => onChange(addDays(day, 1))}><Text style={s.btnGhostText}>›</Text></Pressable>
    </View>
  );
}

// ---- calendar (pick one day or a range) ----
const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
const WEEKDAYS = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'];
const ym = (day) => day.slice(0, 7);
const shiftMonth = (m, n) => {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

// A plain month grid. Tap one day for a single day, a second day to make a range;
// a further tap starts over. Future days are disabled. Apply confirms {from,to}.
// A half-screen list with a search box: pick one item. items: [{ key, label, sub?, on? }].
export function PickSheet({ visible, title, items, onPick, onClose, placeholder = '🔍  Qidirish' }) {
  const [q, setQ] = useState('');
  useEffect(() => { if (visible) setQ(''); }, [visible]);
  const n = q.trim().toLowerCase();
  const list = n ? items.filter((x) => `${x.label} ${x.sub ?? ''}`.toLowerCase().includes(n)) : items;
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' }} onPress={onClose} />
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '60%', minHeight: '45%', backgroundColor: C.card,
        borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 14, gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={[s.h2, { flex: 1 }]}>{title}</Text>
          <Pressable onPress={onClose} hitSlop={12}><Text style={{ fontSize: 20, color: C.muted }}>✕</Text></Pressable>
        </View>
        {items.length > 5 && <SearchBar value={q} onChange={setQ} placeholder={placeholder} />}
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 6, paddingBottom: 10 }}>
          {list.map((x) => (
            <Pressable key={x.key} onPress={() => onPick(x)}
              style={({ pressed }) => [{ padding: 12, borderRadius: 12, borderWidth: 1, borderColor: x.on ? C.accent : C.line, backgroundColor: x.on ? C.accent : C.bg }, pressed && { opacity: 0.6 }]}>
              <Text style={[s.text, { fontWeight: '600', color: x.on ? C.accentText : C.text }]}>{x.label}</Text>
              {!!x.sub && <Text style={{ color: x.on ? C.accentText : C.muted }}>{x.sub}</Text>}
            </Pressable>
          ))}
          {!list.length && <Text style={s.muted}>Topilmadi</Text>}
        </ScrollView>
      </View>
    </Modal>
  );
}

export function CalendarModal({ visible, from, to, onClose, onApply, ahead }) {
  const today = todayLocal();
  const [month, setMonth] = useState(() => ym(from || today));
  const [a, setA] = useState(from || today);
  const [b, setB] = useState(to || from || today);
  useEffect(() => {
    if (!visible) return;
    setA(from || today); setB(to || from || today); setMonth(ym(from || today));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const [Y, M] = month.split('-').map(Number);
  const startWd = (new Date(Date.UTC(Y, M - 1, 1)).getUTCDay() + 6) % 7; // Mon = 0
  const daysIn = new Date(Date.UTC(Y, M, 0)).getUTCDate();
  const cells = [...Array(startWd).fill(null), ...Array.from({ length: daysIn }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  const lo = a <= b ? a : b;
  const hi = a <= b ? b : a;

  const tap = (day) => {
    if (day > today && !ahead) return;
    if (a === b) { // a single day is selected → the next tap makes a range
      if (day === a) return;
      setA(a); setB(day);
    } else { setA(day); setB(day); } // a range exists → start over with one day
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: '#0008', justifyContent: 'center', padding: 16 }}>
        <Pressable onPress={() => {}} style={[s.card, { gap: 10, padding: 14 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Pressable onPress={() => setMonth(shiftMonth(month, -1))} hitSlop={12} style={{ padding: 6 }}><Text style={{ fontSize: 24, color: C.accent }}>‹</Text></Pressable>
            <Text style={[s.h2, { flex: 1, textAlign: 'center' }]}>{MONTHS[M - 1]} {Y}</Text>
            <Pressable onPress={() => { if (ahead || shiftMonth(month, 1) <= ym(today)) setMonth(shiftMonth(month, 1)); }} hitSlop={12}
              style={{ padding: 6, opacity: ahead || shiftMonth(month, 1) <= ym(today) ? 1 : 0.3 }}><Text style={{ fontSize: 24, color: C.accent }}>›</Text></Pressable>
          </View>
          <View style={{ flexDirection: 'row' }}>
            {WEEKDAYS.map((w) => <Text key={w} style={{ flex: 1, textAlign: 'center', color: C.muted, fontSize: 12, fontWeight: '600' }}>{w}</Text>)}
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {cells.map((day, i) => {
              if (!day) return <View key={`e${i}`} style={{ width: `${100 / 7}%`, height: 40 }} />;
              const inRange = day >= lo && day <= hi;
              const edge = day === lo || day === hi;
              const future = !ahead && day > today;
              return (
                <Pressable key={day} onPress={() => tap(day)} disabled={future}
                  style={{ width: `${100 / 7}%`, height: 40, alignItems: 'center', justifyContent: 'center' }}>
                  <View style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
                    backgroundColor: edge ? C.accent : inRange ? C.line : 'transparent' }}>
                    <Text style={{ color: future ? C.muted : edge ? C.accentText : C.text, fontSize: 15, opacity: future ? 0.4 : 1 }}>{Number(day.slice(8))}</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
            <Btn title="Bugun" kind="ghost" style={{ flex: 1 }} onPress={() => { setMonth(ym(today)); setA(today); setB(today); }} />
            <Btn title="Tanlash" style={{ flex: 1 }} onPress={() => { onApply({ from: lo, to: hi }); onClose(); }} />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export function Btn({ title, onPress, kind = 'main', disabled, style }) {
  const ghost = kind !== 'main' && kind !== 'danger';
  return (
    <Pressable onPress={onPress} disabled={disabled}
      style={[ghost ? s.btnGhost : s.btn, kind === 'danger' && { backgroundColor: C.err }, { paddingVertical: 12, paddingHorizontal: 14 },
        disabled && { opacity: 0.4 }, style]}>
      <Text style={[ghost ? s.btnGhostText : [s.btnText, { fontSize: 17 }], kind === 'warn' && { color: C.err }]}>{title}</Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------- monoblock number keys
// On the shared monoblock (a touch screen, no keyboard) a column of big number keys
// sits in the bottom-right corner while a number field is focused, so people can
// type quantities (with a decimal point) without covering the rest of the screen.
// A number field joins with kioskField(value, onChange). With { fresh: true } the value is
// taken as selected when the field opens: the first key replaces it (⌫ clears it), as a
// keyboard does with selectTextOnFocus.
let kTarget = null; // { value, onChange, fresh }
const kListeners = new Set();
const kNotify = () => kListeners.forEach((fn) => fn(kTarget));
// Settings on this monoblock (Profile → "Raqamli klaviatura" and the keypad itself):
// on / off, the key size (w = key width in px) and where it sits (x, y; null = the
// bottom-right corner).
export const KEY_SIZES = { s: ['Kichik', 52], m: ["O'rta", 66], l: ['Katta', 84] };
const KEY_MIN = 40;
const KEY_MAX = 120;
export const getKeysCfg = () => {
  const c = { on: true, size: 'm', x: null, y: null, ...(store.getKv('kioskKeys') ?? {}) };
  return { ...c, w: Math.min(KEY_MAX, Math.max(KEY_MIN, Number(c.w) || (KEY_SIZES[c.size] ?? KEY_SIZES.m)[1])) };
};
export function setKeysCfg(patch) {
  // choosing a named size (Profile) sets the key width too
  const extra = patch.size && KEY_SIZES[patch.size] ? { w: KEY_SIZES[patch.size][1] } : {};
  store.setKv('kioskKeys', { ...getKeysCfg(), ...patch, ...extra });
  kNotify();
}
// While the keypad sits in its corner the screen above it gets shorter by the keypad's
// height (as a phone does for its keyboard), so it never covers a field or a button: the
// app pads its bottom with useKioskInset() and the focused field scrolls into view.
let kInset = 0;
const insetListeners = new Set();
function setInset(h) {
  if (h === kInset) return;
  kInset = h;
  insetListeners.forEach((fn) => fn(h));
  // web: the field being typed into stays in sight
  if (h && Platform.OS === 'web') setTimeout(() => globalThis.document?.activeElement?.scrollIntoView?.({ block: 'nearest' }), 60);
}
export function useKioskInset() {
  const [h, setH] = useState(kInset);
  useEffect(() => { insetListeners.add(setH); return () => insetListeners.delete(setH); }, []);
  return h;
}
// a keypad moved by hand stays where it was put, unless it would cover the field being
// typed into: then it steps aside for that field (to the other side, or up / down)
function avoidField(pos, size, win) {
  if (Platform.OS !== 'web' || !pos) return pos;
  const r = globalThis.document?.activeElement?.getBoundingClientRect?.();
  if (!r || !r.width) return pos;
  const hit = (p) => p.x < r.right + 8 && p.x + size.w > r.left - 8 && p.y < r.bottom + 8 && p.y + size.h > r.top - 8;
  if (!hit(pos)) return pos;
  const tries = [
    { x: r.left > win.width / 2 ? 10 : win.width - size.w - 10, y: pos.y },
    { x: pos.x, y: r.top > win.height / 2 ? 10 : win.height - size.h - 10 },
    { x: r.left > win.width / 2 ? 10 : win.width - size.w - 10, y: r.top > win.height / 2 ? 10 : win.height - size.h - 10 },
  ];
  return tries.find((p) => !hit(p)) ?? pos;
}
// the screen that owned the field is gone (e.g. the cart closed): the keypad lets go of it
export function kioskClear() { if (kTarget) { kTarget = null; kNotify(); } }
// a sum while it is typed: 5000000 → "5 000 000" (the value itself stays plain digits)
export const groupMoney = (raw) => {
  const m = String(raw ?? '').match(/^(-?)(\d*)([.,]?)(\d*)$/);
  return m ? m[1] + m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + m[3] + m[4] : String(raw ?? '');
};
const ungroup = (v) => String(v ?? '').replace(/[\s ]/g, '');
export function kioskField(value, onChange, { fresh = false, money = false } = {}) {
  return {
    ...(money ? { value: groupMoney(value) } : {}),
    onFocus: () => { kTarget = { value: String(value ?? ''), onChange, fresh }; kNotify(); },
    // typed on a real keyboard: only the focused field types, so it is the keypad's target
    onChangeText: (v0) => {
      const v = money ? ungroup(v0) : v0;
      if (kTarget && (kTarget.onChange === onChange || fresh)) { kTarget.value = v; kTarget.onChange = onChange; kTarget.fresh = false; }
      onChange(v);
    },
  };
}
// The usual 4 × 3 number pad, in rows: 1 2 3 / 4 5 6 / 7 8 9 / , 0 ⌫.
const KROWS = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], [',', '0', '⌫']];
export function KioskKeys() {
  const [target, setTarget] = useState(kTarget);
  const [, bump] = useState(0);
  const [drag, setDrag] = useState(null); // live position while being moved
  const box = useRef({ w: 0, h: 0 });
  const start = useRef(null);
  useEffect(() => { const fn = (t) => { setTarget(t); bump((n) => n + 1); }; kListeners.add(fn); return () => kListeners.delete(fn); }, []);
  const cfg = getKeysCfg();
  const win = Dimensions.get('window');
  const gap = Math.max(4, Math.round(cfg.w * 0.09));
  const keyH = Math.round(cfg.w * 0.82);
  const width = cfg.w * 3 + gap * 2 + 16; // keys + gaps + padding and border
  const clamp = (x, y) => ({
    x: Math.min(Math.max(0, x), Math.max(0, win.width - (box.current.w || width))),
    y: Math.min(Math.max(0, y), Math.max(0, win.height - (box.current.h || 300))),
  });
  const placed = cfg.x == null || cfg.y == null ? null : clamp(cfg.x, cfg.y);
  const pos = drag ?? (placed && avoidField(placed, { w: box.current.w || width, h: box.current.h || 300 }, win));
  const [laid, setLaid] = useState(0);
  // in its corner: the screen above gets shorter by the keypad (see useKioskInset)
  const docked = !!target && cfg.on && !placed && !drag;
  useEffect(() => { setInset(docked ? (box.current.h || 300) + 20 : 0); }, [docked, laid, cfg.w]);
  useEffect(() => () => setInset(0), []);
  // Moving: hold the top bar and drag. The place is kept for this monoblock.
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      const c = getKeysCfg(); const w2 = Dimensions.get('window');
      start.current = { x: c.x ?? w2.width - box.current.w - 10, y: c.y ?? w2.height - box.current.h - 10 };
    },
    onPanResponderMove: (_e, g) => setDrag(clamp(start.current.x + g.dx, start.current.y + g.dy)),
    onPanResponderRelease: (_e, g) => { const p = clamp(start.current.x + g.dx, start.current.y + g.dy); setKeysCfg(p); setDrag(null); },
    onPanResponderTerminate: () => setDrag(null),
  })).current;
  if (!target || !cfg.on) return null;
  const press = (k) => {
    let v = kTarget.fresh ? '' : kTarget.value;
    kTarget.fresh = false;
    if (k === '⌫') v = v.slice(0, -1);
    else if (k === ',') { if (!v.includes(',') && !v.includes('.')) v = (v || '0') + ','; }
    else v = v === '0' ? k : v + k;
    kTarget.value = v;
    kTarget.onChange(v);
  };
  const resize = (d) => setKeysCfg({ w: Math.min(KEY_MAX, Math.max(KEY_MIN, cfg.w + d)), size: null });
  const small = { minWidth: 40, height: 34, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg, borderWidth: 1, borderColor: C.line };
  return (
    <View onLayout={(e) => { box.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height }; setLaid((n) => n + 1); }}
      style={[{ position: 'absolute', width, padding: 7, gap, borderRadius: 16, backgroundColor: C.card, borderWidth: 1, borderColor: C.line,
        shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 12, elevation: 10 }, pos ? { left: pos.x, top: pos.y } : { right: 10, bottom: 10 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View {...pan.panHandlers} style={[small, { flex: 1, ...(Platform.OS === 'web' ? { cursor: 'move' } : {}) }]}>
          <Text numberOfLines={1} style={{ color: C.muted, fontWeight: '700', fontSize: 18, letterSpacing: 2 }}>⠿⠿⠿</Text>
        </View>
        <Pressable onPress={() => resize(-8)} style={small}><Text style={{ fontSize: 20, fontWeight: '700', color: C.text }}>−</Text></Pressable>
        <Pressable onPress={() => resize(8)} style={small}><Text style={{ fontSize: 20, fontWeight: '700', color: C.text }}>+</Text></Pressable>
        <Pressable onPress={() => { kTarget = null; kNotify(); }} style={small}><Text style={{ fontSize: 16, fontWeight: '700', color: C.muted }}>✕</Text></Pressable>
      </View>
      {KROWS.map((row) => (
        <View key={row.join('')} style={{ flexDirection: 'row', gap }}>
          {row.map((k) => (
            <Pressable key={k} onPress={() => press(k)} style={({ pressed }) => [{ width: cfg.w, height: keyH, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
              backgroundColor: pressed ? C.line : C.bg, borderWidth: 1, borderColor: C.line }]}>
              <Text style={{ fontSize: Math.round(cfg.w * 0.42), fontWeight: '700', color: C.text }}>{k}</Text>
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- action tiles
// A row of big square actions at the top of a section (icon in a soft circle,
// label under it). items: [{ key, label, icon, onPress, tone? }] — falsy items are
// skipped, so callers can write `cond && {...}`.
export function ActionTiles({ items }) {
  const list = items.filter(Boolean);
  const wide = useWindowDimensions().width >= 760;
  if (!list.length) return null;
  // wide screens: all in one row; phone: 2 or 4 actions as a 2×2 grid, otherwise three to a row
  const basis = wide ? '22%' : list.length === 2 || list.length === 4 ? '46%' : '30%';
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
      {list.map((a) => {
        const tone = a.tone ?? 'accent';
        return (
          <Pressable key={a.key ?? a.label} onPress={a.onPress} accessibilityRole="button"
            style={({ pressed }) => [s.card, { flexBasis: basis, flexGrow: 1, alignItems: 'center', gap: 8, paddingVertical: 14, paddingHorizontal: 8 },
              pressed && { opacity: 0.7 }]}>
            <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: C[`${tone}Soft`] ?? C.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 20, fontWeight: '800', color: C[tone] ?? C.accent }}>{a.icon}</Text>
            </View>
            <Text style={{ fontSize: 14, fontWeight: '700', color: C.text, textAlign: 'center' }} numberOfLines={2}>{a.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// A section heading inside a screen: small uppercase label with an optional right part.
export function SectionTitle({ title, right }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4, paddingHorizontal: 4 }}>
      <Text style={s.label}>{title}</Text>
      {right}
    </View>
  );
}

// Content width on monoblok / desktop: screens of cards stay readable instead of
// stretching edge to edge. Spread into a ScrollView's contentContainerStyle.
export const READABLE = { width: '100%', maxWidth: 1100, alignSelf: 'center' };

// Forms (a few fields and a button) are narrower still on a wide screen.
export const FORM = { width: '100%', maxWidth: 760, alignSelf: 'center' };

// Yashik + dona ("Quti turi bilan ishlash", Savdo sozlamalari): two fields for a product
// whose card has a box size (box — sent by the server only while the mode is on). value /
// onChange carry the total as a string, as a plain quantity field does: 5 yashik + 3 → "58".
const r3q = (n) => Math.round(n * 1000) / 1000;
export function BoxQty({ box, value, onChange, width = 62, focusKey = 0 }) {
  const tot = toNumber(value || 0) || 0;
  const split = (t) => { const f = Math.floor(t / box + 1e-9); const r = r3q(t - f * box); return [f ? String(f) : '', r ? String(r) : '']; };
  const [yd, setYd] = useState(() => split(tot));
  const ref = useRef(yd);
  ref.current = yd;
  const sum = (p) => r3q((toNumber(p[0] || 0) || 0) * box + (toNumber(p[1] || 0) || 0));
  // the total changed from outside (+ / − or a product tile): show it split again
  useEffect(() => { if (Math.abs(sum(ref.current) - tot) > 1e-6) setYd(split(tot)); }, [tot, box]);
  const set = (i, v) => {
    const n = [...ref.current];
    n[i] = i === 0 ? String(v).replace(/[^0-9]/g, '') : v;
    ref.current = n; setYd(n);
    const t = sum(n);
    onChange(t ? String(t) : '');
  };
  // focusKey changes (the product picked again on the left): the dona field is focused and selected
  const donaRef = useRef(null);
  useEffect(() => { if (focusKey) setTimeout(() => donaRef.current?.focus?.(), 80); }, [focusKey]);
  const field = { paddingVertical: 6, fontSize: 18, textAlign: 'center', width };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <TextInput style={[s.input, field]} keyboardType="number-pad" selectTextOnFocus value={yd[0]} placeholder="0" placeholderTextColor={C.placeholder}
        {...kioskField(yd[0], (v) => set(0, v), { fresh: true })} accessibilityLabel="Yashik" />
      <Text style={[s.muted, { fontSize: 14 }]}>yashik +</Text>
      <TextInput ref={donaRef} style={[s.input, field]} keyboardType="decimal-pad" selectTextOnFocus value={yd[1]} placeholder="0" placeholderTextColor={C.placeholder}
        {...kioskField(yd[1], (v) => set(1, v), { fresh: true })} accessibilityLabel="Dona" />
      <Text style={[s.text, { fontWeight: '700', minWidth: 44 }]}>{tot ? `= ${r3q(tot)}` : ''}</Text>
    </View>
  );
}
