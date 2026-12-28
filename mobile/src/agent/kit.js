// The building blocks of the Yaya Agent screens (the elements of the builder): tiles, figures,
// rows, number fields, tables, dates, dialogs. Every word goes through t() (Latin / Cyrillic)
// and every size through zoom().
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Image, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Photo } from '../components';
import { useBack } from '../back';
import { C, onThemeChange } from '../ui';
import { ICONS } from './icons';
import { sync, useAgent } from './core';
import { MONTHS, addDays, dayName, dayOf, digits, dm, found, num, raw, settings, som, t, tel, unitOf, zoom } from './t';

export const Nav = createContext(null);
export const useNav = () => useContext(Nav);
export const Hidden = createContext(false); // a screen under the top one

export function Icon({ n, size = 22, color = C.accent, w = 2 }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round">
      {(ICONS[n] ?? []).map((d) => <Path key={d} d={d} />)}
    </Svg>
  );
}

// text: size grows with the agent's setting
export function Tx({ children, size = 15, bold, color = C.text, style, grow = 1, ...p }) {
  const z = 1 + (zoom() - 1) * grow;
  return <Text {...p} style={[{ fontSize: size * z, lineHeight: size * z * 1.3, color, fontWeight: bold ? (bold === true ? '700' : bold) : '400' }, style]}>{t(Array.isArray(children) ? children.join('') : children)}</Text>;
}
// a figure in a narrow box: the largest size that still fits on one line
export function Fig({ children, size = 20, width, color = C.text, style }) {
  const s = t(children); const z = Math.min(size * zoom(), width ? width / (Math.max(1, s.length) * 0.6) : 999);
  return <Text numberOfLines={1} style={[{ fontSize: z, lineHeight: z * 1.25, fontWeight: '800', color }, style]}>{s}</Text>;
}
export const useWidth = () => Math.min(useWindowDimensions().width, 560) - 24;

export const box = { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 14 };
// night mode: the colours of these shared styles were taken at start; they follow the theme
onThemeChange(() => { Object.assign(box, { backgroundColor: C.card, borderColor: C.line }); Object.assign(field, { backgroundColor: C.card, borderColor: C.line }); });
const down = ({ pressed }) => (pressed ? { opacity: 0.65 } : null);

export function Grid({ children }) { return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{children}</View>; }
export const half = (w) => (w - 8) / 2;

export function Figure({ label, value, unit, onPress, wide, color, icon }) {
  const w = useWidth(); const mine = wide ? w : half(w);
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={(p) => [box, { width: mine, padding: 12, gap: 2, flexDirection: 'row', alignItems: 'center' }, down(p)]}>
      {icon ? <View style={{ marginRight: 10 }}><Icon n={icon} size={26} /></View> : null}
      <View style={{ flex: 1 }}>
        <Tx size={13} color={C.muted} grow={0.5}>{label}</Tx>
        <Fig size={21} width={mine - 26 - (icon ? 36 : 0) - (onPress ? 10 : 0)} color={color}>{`${value}${unit ? ` ${unit}` : ''}`}</Fig>
      </View>
    </Pressable>
  );
}
export function Tile({ label, icon, onPress, badge }) {
  const w = useWidth();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={(p) => [box, { width: half(w), minHeight: 104, padding: 10, gap: 8, alignItems: 'center', justifyContent: 'center' }, down(p)]}>
      <View style={{ width: 48, height: 48, borderRadius: 14, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center' }}><Icon n={icon} size={28} /></View>
      <Tx size={14} bold="600" style={{ textAlign: 'center' }} grow={0.6}>{label}</Tx>
      {badge ? <View style={{ position: 'absolute', top: 8, right: 8, minWidth: 24, height: 24, borderRadius: 12, backgroundColor: '#FF7A1A', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }}><Text style={{ color: '#fff', fontWeight: '800', fontSize: 13 }}>{badge}</Text></View> : null}
    </Pressable>
  );
}
export function Row({ label, sub, icon, onPress, right, rightColor, tone, left, badge }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole="button" style={(p) => [box, { minHeight: 54, paddingHorizontal: 12, paddingVertical: 9, gap: 12, flexDirection: 'row', alignItems: 'center' },
      tone === 'ok' && { backgroundColor: C.okSoft, borderColor: C.ok }, tone === 'warn' && { backgroundColor: C.warnSoft, borderColor: C.warn }, tone === 'err' && { backgroundColor: C.errSoft, borderColor: C.err }, down(p)]}>
      {left ?? (icon ? <Icon n={icon} color={tone === 'ok' ? C.ok : tone === 'warn' ? C.warn : tone === 'err' ? C.err : C.accent} /> : null)}
      <View style={{ flex: 1, gap: 1 }}>
        <Tx bold="600">{label}</Tx>
        {sub ? <Tx size={13} color={C.muted}>{sub}</Tx> : null}
      </View>
      {badge}
      {right != null ? <Tx bold="700" color={rightColor ?? C.text} style={{ textAlign: 'right' }}>{right}</Tx> : null}
      {onPress ? <Icon n="chevron-right" size={18} color={C.placeholder} /> : null}
    </Pressable>
  );
}
export function Btn({ label, icon, onPress, kind = 'main', disabled, style, half: h }) {
  const w = useWidth();
  // two quick taps are one
  const last = useRef(0);
  const go = () => { const n = Date.now(); if (n - last.current < 700) return; last.current = n; onPress?.(); };
  const col = kind === 'main' ? '#fff' : kind === 'red' ? C.err : C.accent;
  return (
    <Pressable onPress={go} disabled={disabled} accessibilityRole="button" style={(p) => [{ minHeight: 52, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
      backgroundColor: kind === 'main' ? C.accent : C.card, borderWidth: 1.5, borderColor: kind === 'red' ? C.err : C.accent }, h && { width: half(w) }, disabled && { opacity: 0.4 }, down(p), style]}>
      {icon ? <Icon n={icon} color={col} /> : null}
      <Tx bold="700" size={16} color={col} style={{ flexShrink: 1, textAlign: 'center' }} grow={0.6}>{label}</Tx>
    </Pressable>
  );
}
export const Title = ({ children }) => <Tx size={17} bold="800" style={{ marginTop: 6, marginLeft: 2 }}>{children}</Tx>;
export const Muted = ({ children, style }) => <Tx size={13} color={C.muted} style={style}>{children}</Tx>;
export function Warn({ text, icon = 'alert-triangle', onPress, tone = 'warn' }) { return <Row label={text} icon={icon} tone={tone} onPress={onPress} />; }

const TONE = { ok: ['okSoft', 'ok'], warn: ['warnSoft', 'warn'], err: ['errSoft', 'err'], mute: ['bg', 'muted'], info: ['accentSoft', 'accent'] };
export function Badge({ text, tone = 'mute' }) {
  const [b, f] = TONE[tone];
  return <View style={{ backgroundColor: C[b], borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 }}><Tx size={12} bold="700" color={C[f]} grow={0.5}>{text}</Tx></View>;
}

const field = { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 14, minHeight: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, gap: 10 };
const noOutline = Platform.OS === 'web' ? { outlineStyle: 'none' } : null;
export function Search({ value, onChange, placeholder = "Qidirish" }) {
  return (
    <View style={[field, { borderRadius: 24 }]}>
      <Icon n="search" size={20} color={C.placeholder} />
      <TextInput value={value} onChangeText={onChange} placeholder={t(placeholder)} placeholderTextColor={C.placeholder} autoCorrect={false}
        style={[{ flex: 1, fontSize: 16 * (1 + (zoom() - 1) * 0.5), color: C.text, paddingVertical: 10, minWidth: 0 }, noOutline]} />
      {value ? <Pressable onPress={() => onChange('')} hitSlop={10}><Icon n="x" size={18} color={C.placeholder} /></Pressable> : null}
    </View>
  );
}
// fmt: 'sum' (15 000) | 'tel' (+998 90 …) | text. A sum is kept as a number.
export function Field({ label, value, onChange, icon, fmt, placeholder, disabled, multiline, autoFocus }) {
  const show = fmt === 'sum' ? (value ? som(value) : '') : fmt === 'tel' ? tel(value) : value ?? '';
  const set = (x) => onChange(fmt === 'sum' ? Number(digits(x).slice(0, 12)) || 0 : fmt === 'tel' ? tel(x) : x);
  return (
    <View style={[field, disabled && { backgroundColor: C.bg }]}>
      {icon ? <Icon n={icon} /> : null}
      <View style={{ flex: 1, paddingVertical: 6 }}>
        {show && label ? <Tx size={12} color={C.muted} grow={0.3}>{label}</Tx> : null}
        <TextInput value={show} onChangeText={set} editable={!disabled} multiline={multiline} autoFocus={autoFocus} accessibilityLabel={t(label)}
          placeholder={t(show ? '' : placeholder ?? label)} placeholderTextColor={C.placeholder} keyboardType={fmt === 'sum' ? 'number-pad' : fmt === 'tel' ? 'phone-pad' : 'default'}
          style={[{ fontSize: (fmt ? 18 : 16) * (1 + (zoom() - 1) * 0.6), fontWeight: fmt ? '700' : '400', color: C.text, padding: 0, minWidth: 0 }, noOutline]} />
      </View>
    </View>
  );
}

// A product with a number to write. max: never more than that. fmt 'sum' = a price.
// view: 'row' | 'compact' (small, no photo) | 'grid' (two in a row, big photo) | 'step' (− number +).
// suggest: the pale number; what is typed is green when equal, blue when more, orange when less (apart for colour-blind eyes, too).
export function ProductInput({ product, sub, value, onChange, max, hint, fmt, icon = 'milk', disabled, strike, view = 'row', suggest, ordered, price }) {
  const wide = useWidth();
  const unit = product.unit ?? 'dona';
  const whole = unit === 'dona' || fmt === 'sum';
  const [text, setText] = useState(null); // while typing "1," is kept as typed
  if (view === 'cat' && fmt !== 'sum') return <CatCard {...{ product, sub, value, onChange, max, icon, disabled, strike, price }} ordered={ordered ?? suggest ?? null} wide={wide} />;
  const show = text ?? (value === null || value === undefined || value === '' ? '' : fmt === 'sum' ? som(value) : num(value));
  const set = (x) => {
    if (fmt === 'sum') { onChange(digits(x) ? Number(digits(x).slice(0, 9)) : null); return; }
    let s = x.replace('.', ',').replace(whole ? /\D/g : /[^\d,]/g, '');
    if (!s) { setText(null); onChange(null); return; }
    let n = Number(s.replace(',', '.'));
    if (!Number.isFinite(n)) return;
    if (max != null && n > max) { toast(max > 0 ? `Ko'pi bilan ${num(max)} ${unitOf(unit)}` : `${raw(product.name)}: 0 ${unitOf(unit)}`); n = max; s = max > 0 ? num(max) : ''; }
    setText(whole ? null : s); onChange(s === '' ? null : n);
  };
  const on = value !== null && value !== undefined && value !== '' && (fmt === 'sum' || value > 0);
  const z = 1 + (zoom() - 1) * 0.6;
  if (hint == null && suggest != null) hint = suggest;
  const ink = !on || suggest == null ? C.text : Math.abs(value - suggest) < 0.0005 ? C.ok : value > suggest ? C.more : C.less;
  const input = (style) => (
    <TextInput value={show} onChangeText={set} onBlur={() => setText(null)} editable={!disabled} selectTextOnFocus placeholder={hint != null ? num(hint) : '0'} placeholderTextColor={C.placeholder}
      keyboardType={whole ? 'number-pad' : 'decimal-pad'} accessibilityLabel={product.name} maxLength={12}
      style={[{ borderRadius: 10, borderWidth: 1.5, borderColor: on ? C.accent : C.line, backgroundColor: disabled ? C.bg : C.card, color: ink, textAlign: 'center', fontSize: 19 * z, height: 44 * z, fontWeight: '800', padding: 0, minWidth: 0 }, noOutline, style]} />
  );
  const step = (n) => {
    const off = disabled || (n < 0 && !on);
    return <Pressable disabled={off} accessibilityLabel={`${product.name}: ${n < 0 ? '−1' : '+1'}`} onPress={() => { const x = !on && suggest > 0 ? suggest : Math.max(0, Math.round(((value || 0) + n) * 1000) / 1000); if (max != null && x > max) { toast(`Ko'pi bilan ${num(max)} ${unitOf(unit)}`); return; } setText(null); onChange(x || null); }}
      style={(p) => [{ width: 40 * z, height: 44 * z, borderRadius: 10, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center', opacity: off ? 0.35 : 1 }, down(p)]}><Icon n={n < 0 ? 'minus' : 'plus'} size={20} /></Pressable>;
  };
  const name = (size, lines) => <Tx bold="600" size={size} numberOfLines={lines} style={strike && { textDecorationLine: 'line-through', color: C.muted }}>{raw(product.name)}</Tx>;
  if (view === 'grid') {
    const w = half(wide);
    return (
      <View style={[box, { width: w, padding: 8, gap: 6 }, on && { borderColor: C.accent }]}>
        <View style={{ alignItems: 'center' }}><Photo photo={product.photo} size={Math.min(w - 18, 130)} radius={10}><Icon n={icon} size={44} /></Photo></View>
        <View style={{ flex: 1 }}>{name(14, 2)}{sub ? <Tx size={12} color={C.muted} grow={0.6}>{sub}</Tx> : null}</View>
        <View style={{ flexDirection: 'row', gap: 4 }}>{step(-1)}{input({ flex: 1, width: 10 })}{step(1)}</View>
      </View>
    );
  }
  if (view === 'compact') {
    return (
      <View style={[box, { paddingVertical: 4, paddingLeft: 10, paddingRight: 6, gap: 8, flexDirection: 'row', alignItems: 'center', borderRadius: 10 }, on && { borderColor: C.accent }]}>
        <View style={{ flex: 1 }}>{name(14, 1)}{sub ? <Tx size={11.5} color={C.muted} grow={0.6} numberOfLines={1}>{sub}</Tx> : null}</View>
        {input({ width: 66 * z, height: 36 * z, fontSize: 17 * z })}
      </View>
    );
  }
  if (view === 'step') {
    return (
      <View style={[box, { padding: 8, gap: 8, flexDirection: 'row', alignItems: 'center' }, on && { borderColor: C.accent }]}>
        <Photo photo={product.photo} size={40} radius={10}><Icon n={icon} /></Photo>
        <View style={{ flex: 1 }}>{name(15)}{sub ? <Tx size={12.5} color={C.muted}>{sub}</Tx> : null}</View>
        <View style={{ flexDirection: 'row', gap: 4 }}>{step(-1)}{input({ width: 58 * z })}{step(1)}</View>
      </View>
    );
  }
  return (
    <View style={[box, { padding: 8, paddingRight: 10, gap: 10, flexDirection: 'row', alignItems: 'center' }, on && !fmt && { borderColor: C.accent }]}>
      <Photo photo={product.photo} size={44} radius={10}><Icon n={icon} /></Photo>
      <View style={{ flex: 1 }}>
        <Tx bold="600" style={strike && { textDecorationLine: 'line-through', color: C.muted }}>{raw(product.name)}</Tx>
        {sub ? <Tx size={12.5} color={C.muted}>{sub}</Tx> : null}
      </View>
      <TextInput value={show} onChangeText={set} onBlur={() => setText(null)} editable={!disabled} selectTextOnFocus placeholder={hint != null ? num(hint) : '0'} placeholderTextColor={C.placeholder}
        keyboardType={whole ? 'number-pad' : 'decimal-pad'} accessibilityLabel={product.name} maxLength={12}
        style={[{ width: (fmt === 'sum' ? 92 : 74) * z, height: 44 * z, borderRadius: 10, borderWidth: 1.5, borderColor: on ? C.accent : C.line, backgroundColor: disabled ? C.bg : C.card, color: ink, textAlign: 'center', fontSize: (fmt === 'sum' ? 16 : 19) * z, fontWeight: '800', padding: 0 }, noOutline]} />
    </View>
  );
}
// konstruktor 30.14 / 30.21 "Katalog": a card (Ro'yxat / Katta rasm / Plitka); the visit's order on an
// orange mark, what is written on a blue one; a tap opens the sheet where the number is written
const Mark = ({ n, bg }) => <View style={{ backgroundColor: bg, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 1, alignSelf: 'flex-start' }}><Tx size={13} bold="800" color="#fff" grow={0.4}>{num(n)}</Tx></View>;
function CatCard({ product, sub, value, onChange, max, icon, disabled, strike, price, ordered, wide }) {
  const kind = settings().cat ?? 'list';
  const on = value != null && value !== '' && value > 0;
  const open = () => { if (!disabled) openSheet({ kind: 'node', title: raw(product.name), render: (close) => <CatSheet {...{ product, sub, value, onChange, max, icon, price, ordered, close }} /> }); };
  const title = (lines) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
      {ordered != null && ordered > 0 ? <Mark n={ordered} bg={C.less} /> : null}
      <Tx bold="700" numberOfLines={lines} style={[{ flexShrink: 1 }, strike && { textDecorationLine: 'line-through', color: C.muted }]}>{raw(product.name)}</Tx>
    </View>
  );
  const frame = [box, on && { borderColor: C.accent, borderWidth: 2 }];
  const press = (style, body) => <Pressable onPress={open} disabled={disabled} accessibilityRole="button" accessibilityLabel={`${product.name}${on ? `: ${num(value)}` : ''}`} style={(p) => [...frame, style, down(p)]}>{body}</Pressable>;
  if (kind === 'big') {
    return press({ padding: 10, gap: 8 }, <>
      <Photo photo={product.photo} size={Math.min(wide - 54, 260)} radius={12}><Icon n={icon} size={64} /></Photo>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}><View style={{ flex: 1 }}>{title(2)}{sub ? <Tx size={13} color={C.muted}>{sub}</Tx> : null}</View>{on ? <Mark n={value} bg={C.more} /> : null}</View>
    </>);
  }
  if (kind === 'tile') {
    const w = half(wide);
    return press({ width: w, padding: 8, gap: 6 }, <>
      <View style={{ alignItems: 'center' }}><Photo photo={product.photo} size={Math.min(w - 20, 130)} radius={10}><Icon n={icon} size={44} /></Photo></View>
      {title(2)}{sub ? <Tx size={12} color={C.muted} grow={0.6}>{sub}</Tx> : null}
      {on ? <Mark n={value} bg={C.more} /> : null}
    </>);
  }
  return press({ padding: 8, paddingRight: 12, gap: 10, flexDirection: 'row', alignItems: 'center' }, <>
    <Photo photo={product.photo} size={52} radius={10}><Icon n={icon} /></Photo>
    <View style={{ flex: 1 }}>{title(2)}{sub ? <Tx size={12.5} color={C.muted}>{sub}</Tx> : null}</View>
    {on ? <Mark n={value} bg={C.more} /> : <Icon n="chevron-right" size={18} color={C.placeholder} />}
  </>);
}
// the sheet has its own number keys (konstruktor, 22-dekabr): the phone's keyboard does not come up
function CatSheet({ product, sub, value, onChange, max, icon, price, ordered, close }) {
  const unit = product.unit ?? 'dona'; const whole = unit === 'dona'; const bx = product.box > 1 ? product.box : null;
  const split = (n) => (bx && n ? { b: Math.floor(n / bx + 1e-9), d: Math.round((n - Math.floor(n / bx + 1e-9) * bx) * 1000) / 1000 } : { b: 0, d: n ?? 0 });
  const asText = (o) => ({ b: o.b ? String(o.b) : '', d: o.d ? num(o.d) : '' });
  // kept in a ref, too: quick taps each see the latest number
  const [ui, setUi] = useState(() => ({ v: asText(split(value > 0 ? value : 0)), at: 'd', fresh: true })); // fresh: the first key replaces what is there
  const cur = useRef(ui); const put = (x) => { cur.current = { ...cur.current, ...x }; setUi(cur.current); };
  const { v, at, fresh } = ui;
  const n = (s) => Number(String(s || '0').replace(',', '.')) || 0;
  const total = Math.round((n(v.b) * (bx ?? 0) + n(v.d)) * 1000) / 1000;
  const key = (k) => {
    const c = cur.current; const was = c.fresh ? '' : c.v[c.at];
    let x = was;
    if (k === 'del') x = was.slice(0, -1);
    else if (k === ',') { if (whole || c.at === 'b' || was.includes(',')) return; x = (was || '0') + ','; }
    else { if (was.replace(',', '').length >= 7) return; x = was === '0' ? k : was + k; }
    put({ fresh: false, v: { ...c.v, [c.at]: x } });
  };
  const pick = (k) => put({ at: k, fresh: true });
  const save = () => {
    const c = cur.current.v; const sum = Math.round((n(c.b) * (bx ?? 0) + n(c.d)) * 1000) / 1000;
    if (max != null && sum > max + 0.0005) { toast(`Ko'pi bilan ${num(max)} ${unitOf(unit)}`); return; }
    onChange(sum > 0 ? sum : null); close();
  };
  const field = (label, k) => (
    <Pressable onPress={() => pick(k)} accessibilityRole="button" accessibilityLabel={label} style={{ flex: 1, gap: 4 }}>
      <Tx size={13} color={C.muted}>{label}</Tx>
      <View style={{ borderRadius: 10, borderWidth: at === k ? 2 : 1.5, borderColor: at === k ? C.accent : C.line, backgroundColor: C.card, height: 50, alignItems: 'center', justifyContent: 'center' }}>
        <Tx size={22} bold="800" color={v[k] ? (at === k && fresh ? C.muted : C.text) : C.placeholder}>{v[k] || '0'}</Tx>
      </View>
    </Pressable>
  );
  const pad = (k, body, o = {}) => (
    <Pressable key={k} onPress={o.fn ?? (() => key(k))} accessibilityRole="button" accessibilityLabel={o.label ?? k}
      style={(p) => [{ flex: 1, height: 54, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: o.main ? C.accent : C.card, borderWidth: o.main ? 0 : 1, borderColor: C.line }, down(p)]}>
      {body ?? <Tx size={24} bold="700">{k}</Tx>}
    </Pressable>
  );
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <Photo photo={product.photo} size={72} radius={12}><Icon n={icon} size={36} /></Photo>
        <View style={{ flex: 1, gap: 2 }}><Tx bold="800" size={17}>{raw(product.name)}</Tx>{price != null ? <Tx color={C.muted}>{`${som(price)} so'm / ${unitOf(unit)}`}</Tx> : sub ? <Tx size={13} color={C.muted}>{sub}</Tx> : null}</View>
      </View>
      {ordered != null && ordered > 0 ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Tx bold="700" style={{ flex: 1 }}>{`Buyurtma: ${num(ordered)} ta`}</Tx>
          <Btn kind="ghost" label="Buyurtmadagicha" onPress={() => put({ v: asText(split(max != null ? Math.min(ordered, max) : ordered)), fresh: true })} />
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 10 }}>{field(unitOf(unit), 'd')}{bx ? field(`yashik (${num(bx)} tadan)`, 'b') : null}</View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1 }}>
          {max != null ? <Tx size={13} color={C.muted}>{`Bo'sh qoldiq: ${num(max)} ${unitOf(unit)}`}</Tx> : null}
          <Tx bold="700">{`Jami: ${num(total)} ${unitOf(unit)}`}</Tx>
        </View>
        {price != null ? <Tx bold="800">{`${som(total * price)} so'm`}</Tx> : null}
      </View>
      {value > 0 ? <Pressable onPress={() => { onChange(null); close(); }} accessibilityRole="button" style={{ alignSelf: 'flex-start', paddingVertical: 4 }}><Tx color={C.err} bold="700">Olib tashlash</Tx></Pressable> : null}
      <View style={{ gap: 8 }}>
        {[['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9']].map((r) => <View key={r[0]} style={{ flexDirection: 'row', gap: 8 }}>{r.map((k) => pad(k))}</View>)}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {whole ? pad('del', <Icon n="backspace" size={26} />, { label: "O'chirish" }) : pad(',', <Tx size={24} bold="700">,</Tx>, { label: 'Vergul' })}
          {pad('0')}
          {whole ? pad('ok', <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Icon n="send" color="#fff" size={22} /><Tx bold="800" color="#fff" grow={0.4}>Saqlash</Tx></View>, { main: true, label: 'Saqlash', fn: save })
            : pad('del', <Icon n="backspace" size={26} />, { label: "O'chirish" })}
        </View>
        {whole ? null : <Btn label="Saqlash" icon="send" onPress={save} />}
      </View>
    </View>
  );
}
// the sum under a list of products
export function Total({ label, qty, sum, icon = 'shopping-cart' }) {
  return (
    <View style={[box, { padding: 12, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.accentSoft, borderColor: C.accentSoft }]}>
      <Icon n={icon} />
      <View style={{ flex: 1 }}><Tx bold="700">{label}</Tx>{qty != null ? <Tx size={13} color={C.muted}>{`${num(qty)} ta mahsulot`}</Tx> : null}</View>
      <Tx size={19} bold="800" color={C.accent}>{som(sum)}</Tx>
    </View>
  );
}

// rows: [[cell, …], …]; the first column is wide. A cell may be { t, sub, color }.
export function Table({ title, head, rows, empty = "Hozircha yo'q", onRow }) {
  const gap = head.length > 4 ? 4 : 8;
  const cell = (c, i, n, hd) => {
    const o = c && typeof c === 'object' ? c : { t: c };
    return (
      <View key={i} style={{ flex: i === 0 ? (n > 4 ? 1.35 : n > 3 ? 1.9 : 1.7) : 1 }}>
        <Tx size={hd ? (n > 4 ? 11 : 12) : 14} grow={hd ? (n > 4 ? 0.1 : 0.3) : 0.6} bold={hd ? '600' : i === 0 ? '600' : '500'} color={hd ? C.muted : o.color ?? C.text} style={{ textAlign: i === 0 ? 'left' : 'right' }}>{o.t}</Tx>
        {o.sub ? <Tx size={12} grow={0.6} color={C.muted} style={{ textAlign: i === 0 ? 'left' : 'right' }}>{o.sub}</Tx> : null}
      </View>
    );
  };
  return (
    <View style={[box, { padding: 12, gap: 2 }]}>
      {title ? <Tx bold="800" size={16} style={{ marginBottom: 4 }}>{title}</Tx> : null}
      {rows.length ? <View style={{ flexDirection: 'row', gap, paddingBottom: 4 }}>{head.map((c, i) => cell(c, i, head.length, true))}</View> : <Muted>{empty}</Muted>}
      {rows.map((r, k) => {
        const Wrap = onRow ? Pressable : View;
        return <Wrap key={k} onPress={onRow ? () => onRow(k) : undefined} style={{ flexDirection: 'row', gap, paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line, alignItems: 'center' }}>{r.map((c, i) => cell(c, i, r.length))}</Wrap>;
      })}
    </View>
  );
}
export function Chips({ options, value, onChange }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {options.map(([k, label]) => (
        <Pressable key={k} onPress={() => onChange(k)} accessibilityRole="button" style={{ paddingHorizontal: 14, minHeight: 42, justifyContent: 'center', borderRadius: 21, backgroundColor: k === value ? C.accent : C.accentSoft }}>
          <Tx size={14} bold="700" color={k === value ? '#fff' : C.accent} grow={0.5}>{label}</Tx>
        </Pressable>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- dates
function Calendar({ value, min, max, marks, onPick }) {
  const [m, setM] = useState(value.slice(0, 7));
  const [y, mo] = m.split('-').map(Number);
  const shift = (n) => { const d = new Date(Date.UTC(y, mo - 1 + n, 1)); setM(d.toISOString().slice(0, 7)); };
  const lead = (new Date(Date.UTC(y, mo - 1, 1)).getUTCDay() + 6) % 7; const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${m}-${String(i + 1).padStart(2, '0')}`)];
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Pressable onPress={() => shift(-1)} style={{ padding: 10 }}><Icon n="chevron-left" /></Pressable>
        <Tx bold="800" size={17} grow={0.3} style={{ flex: 1, textAlign: 'center' }}>{`${MONTHS[mo - 1]} ${y}`}</Tx>
        <Pressable onPress={() => shift(1)} style={{ padding: 10 }}><Icon n="chevron-right" /></Pressable>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {['Du', 'Se', 'Cho', 'Pa', 'Ju', 'Sha', 'Ya'].map((d) => <View key={d} style={{ width: `${100 / 7}%`, alignItems: 'center' }}><Tx size={12} color={C.muted} grow={0}>{d}</Tx></View>)}
        {cells.map((d, i) => {
          if (!d) return <View key={`e${i}`} style={{ width: `${100 / 7}%`, height: 44 }} />;
          const off = (min && d < min) || (max && d > max); const on = d === value;
          return (
            <Pressable key={d} disabled={!!off} onPress={() => onPick(d)} style={{ width: `${100 / 7}%`, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? C.accent : d === dayOf() ? C.accentSoft : 'transparent' }}>
                <Text style={{ fontSize: 16, fontWeight: '600', color: on ? '#fff' : off ? C.placeholder : C.text, opacity: off ? 0.5 : 1 }}>{Number(d.slice(8))}</Text>
                {marks?.has(d) ? <View style={{ position: 'absolute', bottom: 3, width: 5, height: 5, borderRadius: 3, backgroundColor: on ? '#fff' : '#FF7A1A' }} /> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
export function pickDate(opts) { openSheet({ ...opts, kind: 'date' }); }
// ‹ the day › : the arrows go day by day, the middle opens the calendar. empty: "all days"
export function DayBar({ value, onChange, min, max, marks, locked, title = 'Sana', empty }) {
  const go = (n) => { const d = addDays(value ?? dayOf(), n); if ((min && d < min) || (max && d > max)) return; onChange(d); };
  const arrow = (n, icon) => {
    const d = addDays(value ?? dayOf(), n); const off = (min && d < min) || (max && d > max);
    return <Pressable onPress={() => go(n)} disabled={!!off} accessibilityLabel={n < 0 ? 'Oldingi kun' : 'Keyingi kun'} style={{ padding: 12, opacity: off ? 0.25 : 1 }}><Icon n={icon} /></Pressable>;
  };
  if (locked) return <Row icon="calendar" label={dayName(value)} sub={title} />;
  return (
    <View style={[box, { flexDirection: 'row', alignItems: 'center', minHeight: 54 }]}>
      {arrow(-1, 'chevron-left')}
      <Pressable onPress={() => pickDate({ title, value: value ?? dayOf(), min, max, marks, onPick: onChange, empty })} style={{ flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8 }}>
        <Icon n="calendar" size={20} /><Tx bold="700">{value ? dayName(value) : empty}</Tx>
      </Pressable>
      {arrow(1, 'chevron-right')}
    </View>
  );
}
// a period in the past
export function Period({ from, to, onChange }) {
  const x = dayOf();
  const part = (label, v, set) => (
    <Pressable onPress={() => pickDate({ title: label, value: v, max: x, onPick: set })} style={[field, { flex: 1 }]}>
      <Icon n="calendar" size={19} /><View style={{ flex: 1 }}><Tx size={12} color={C.muted} grow={0.3}>{label}</Tx><Tx bold="700" grow={0.4}>{dm(v)}</Tx></View>
    </Pressable>
  );
  const cur = to !== x ? null : from === x ? 0 : from === addDays(x, -6) ? 7 : from === addDays(x, -29) ? 30 : null;
  return (
    <View style={{ gap: 8 }}>
      <Chips options={[[0, 'Bugun'], [7, '7 kun'], [30, '30 kun']]} value={cur} onChange={(n) => onChange(n ? addDays(x, 1 - n) : x, x)} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {part('Qaysi kundan', from, (d) => onChange(d, d > to ? d : to))}
        {part('Qaysi kungacha', to, (d) => onChange(d < from ? d : from, d))}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- dialogs, choices, messages
let host = null;
export const openSheet = (o) => host?.open(o);
export const toast = (text) => host?.toast(text);
// opts: [{ t, kind: 'main'|'red'|'ghost', fn }]
export const ask = (o) => openSheet({ ...o, kind: 'ask' });
export const alertBox = (title, text) => ask({ title, text, opts: [{ t: 'Tushunarli', kind: 'main' }] });
// items: [{ key, label, sub, right, left, raw }]; fn(key); search: its words (the field is always there)
export const choose = (o) => openSheet({ ...o, kind: 'list' });
// a reason: quick answers or the agent's own words
export const askReason = (title, text, reasons, fn, field = 'Boshqa sabab') => openSheet({ kind: 'reason', title, text, reasons, fn, field });

function ReasonBody({ o, close }) {
  const [v, set] = useState('');
  return (
    <View style={{ gap: 8 }}>
      {o.text ? <Tx color={C.muted}>{o.text}</Tx> : null}
      {o.reasons.map((r) => <Row key={r} label={r} onPress={() => { close(); o.fn(r); }} />)}
      <Field label={o.field ?? 'Boshqa sabab'} value={v} onChange={set} icon="message" />
      <Btn label="Yuborish" disabled={!v.trim()} onPress={() => { close(); o.fn(v.trim()); }} />
    </View>
  );
}
function ListBody({ o, close }) {
  const [q, setQ] = useState('');
  const items = o.items.filter((x) => found(`${x.label} ${x.sub ?? ''}`, q));
  return (
    <View style={{ gap: 8, flexShrink: 1 }}>
      {o.search || o.items.length > 7 ? <Search value={q} onChange={setQ} placeholder={o.search} /> : null}
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
        {items.map((x) => <Row key={x.key} left={x.left} icon={x.icon} label={x.raw === false ? x.label : raw(x.label)} sub={x.sub} right={x.right} rightColor={x.rightColor} onPress={() => { close(); o.fn(x.key); }} />)}
        {!items.length ? <Muted>{o.empty ?? 'Topilmadi'}</Muted> : null}
        {o.extra}
      </ScrollView>
    </View>
  );
}
export function Host() {
  const [o, setO] = useState(null); const [msg, setMsg] = useState(null);
  const timer = useRef(null);
  useEffect(() => {
    host = { open: setO, toast: (x) => { setMsg(x); clearTimeout(timer.current); timer.current = setTimeout(() => setMsg(null), 2800); } };
    return () => { host = null; clearTimeout(timer.current); };
  }, []);
  const close = () => setO(null);
  return (
    <>
      <Modal visible={!!o} transparent animationType="fade" onRequestClose={close}>
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
          <Pressable onPress={close} style={{ flex: 1, backgroundColor: '#0007', justifyContent: 'flex-end', alignItems: 'center' }}>
            <Pressable onPress={() => {}} style={{ width: '100%', maxWidth: 560, maxHeight: '88%', backgroundColor: C.bg, borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 16, paddingBottom: 28, gap: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Tx size={19} bold="800" style={{ flex: 1 }} grow={0.5}>{o?.title}</Tx>
                <Pressable onPress={close} hitSlop={10} accessibilityLabel="Yopish"><Icon n="x" color={C.muted} /></Pressable>
              </View>
              {o?.kind === 'ask' ? (
                <ScrollView contentContainerStyle={{ gap: 10 }}>
                  {o.text ? <Tx size={16}>{o.text}</Tx> : null}
                  {o.opts.map((x) => <Btn key={x.t} label={x.t} kind={x.kind ?? 'ghost'} onPress={() => { close(); x.fn?.(); }} />)}
                </ScrollView>
              ) : null}
              {o?.kind === 'reason' ? <ScrollView keyboardShouldPersistTaps="handled"><ReasonBody o={o} close={close} /></ScrollView> : null}
              {o?.kind === 'list' ? <ListBody o={o} close={close} /> : null}
              {o?.kind === 'node' ? <ScrollView keyboardShouldPersistTaps="handled">{o.render(close)}</ScrollView> : null}
              {o?.kind === 'date' ? <>
                <Calendar {...o} onPick={(d) => { close(); o.onPick(d); }} />
                {o.empty ? <Btn kind="ghost" label={o.empty} onPress={() => { close(); o.onPick(null); }} /> : null}
              </> : null}
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>
      {msg ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 16, right: 16, bottom: 96, alignItems: 'center' }}>
          <View style={{ backgroundColor: '#14122bee', borderRadius: 14, paddingHorizontal: 16, paddingVertical: 11, maxWidth: 520 }}><Tx color="#fff" bold="600">{msg}</Tx></View>
        </View>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- the frame of a screen
export function Screen({ title, rawTitle, back = true, right, children, pad = true, foot, scroll = true }) {
  const nav = useNav(); const st = useAgent();
  const hidden = useContext(Hidden);
  useBack(nav.back, nav.canBack && !hidden);
  const n = st.unsent.length;
  const [pull, setPull] = useState(false);
  const ctl = useMemo(() => <RefreshControl refreshing={pull} onRefresh={() => { setPull(true); sync().finally(() => setPull(false)); }} colors={[C.accent]} />, [pull]);
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 8, width: '100%', maxWidth: 560, alignSelf: 'center' }}>
        {back && nav.canBack ? <Pressable onPress={nav.back} accessibilityLabel="Orqaga" style={(p) => [box, { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' }, down(p)]}><Icon n="arrow-left" color={C.text} /></Pressable> : null}
        <Tx size={21} bold="800" style={{ flex: 1 }} grow={0.35} numberOfLines={2}>{rawTitle ? raw(rawTitle) : title}</Tx>
        {right}
        {(n || !st.net.online) && nav.name !== 'sync' ? (
          <Pressable onPress={() => nav.go('sync')} accessibilityLabel="Sinxronlash" style={{ flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 12, paddingHorizontal: 10, height: 40, backgroundColor: st.bad ? C.errSoft : C.warnSoft }}>
            <Icon n={st.bad ? 'alert-triangle' : st.net.online ? 'cloud-upload' : 'wifi-off'} size={20} color={st.bad ? C.err : C.warn} />
            {n ? <Text style={{ fontWeight: '800', color: st.bad ? C.err : C.warn, fontSize: 15 }}>{n}</Text> : null}
          </Pressable>
        ) : null}
      </View>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        {pad ? (
          <ScrollView scrollEnabled={scroll} refreshControl={Platform.OS === 'web' ? undefined : ctl} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 12, paddingTop: 4, paddingBottom: 28, gap: 8, width: '100%', maxWidth: 560, alignSelf: 'center' }}>{children}</ScrollView>
        ) : children}
        {foot ? <View style={{ padding: 12, paddingTop: 8, gap: 8, width: '100%', maxWidth: 560, alignSelf: 'center', borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.bg }}>{foot}</View> : null}
      </KeyboardAvoidingView>
    </View>
  );
}
export const HeadBtn = ({ icon, onPress, label, fill }) => (
  <Pressable onPress={onPress} accessibilityLabel={label} style={(p) => [{ width: 42, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: fill ? C.accent : C.accentSoft }, down(p)]}><Icon n={icon} color={fill ? '#fff' : C.accent} /></Pressable>
);
// the bell of the push messages, on the first screen of the agent and of the supervisor
export function Bell() {
  const st = useAgent(); const nav = useNav();
  return (
    <Pressable onPress={() => nav.go('inbox')} accessibilityLabel="Xabarlar" style={(p) => [{ width: 42, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: C.accentSoft }, p.pressed && { opacity: 0.6 }]}>
      <Icon n="bell" color={C.accent} />
      {st.unread.length ? <View style={{ position: 'absolute', top: 3, right: 3, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: C.err, alignItems: 'center', justifyContent: 'center' }}>
        <Tx size={11} bold="800" color="#fff" grow={0}>{st.unread.length > 99 ? '99+' : st.unread.length}</Tx></View> : null}
    </Pressable>
  );
}
export { Photo };
// the shop's photo, also one not sent yet
export function ShopPhoto({ shop, size = 46 }) {
  if (shop?.photoData) return <Image source={{ uri: shop.photoData }} style={{ width: size, height: size, borderRadius: 12 }} />;
  return <Photo photo={shop?.photo} size={size}><Icon n="building-store" /></Photo>;
}
