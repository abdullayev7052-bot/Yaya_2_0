import { StyleSheet } from 'react-native';

// Two palettes. Each user can turn night mode on or off for themselves; the
// default is light. The theme is applied by swapping the colours in `C` (same
// object, so references stay valid) and rebuilding `s`; the app remounts on
// change so every screen picks up the new styles.
// Brand (2026-12-04 redesign): the logo's deep blue, soft blue-grey ground.
const LIGHT = {
  bg: '#F4F5FB', card: '#FFFFFF', text: '#12123A', muted: '#5B5F7A', line: '#E3E5F0',
  accent: '#1B10A3', accentText: '#FFFFFF', accentSoft: '#ECEBFB', warn: '#B45309', warnSoft: '#FDF1E3',
  err: '#B42318', errSoft: '#FDECEA', ok: '#0F7B4F', okSoft: '#E7F5EE', placeholder: '#A3A7BD', more: '#1D6FD8', less: '#C2410C',
};
const DARK = {
  bg: '#0E0F1F', card: '#181A2E', text: '#ECEDF7', muted: '#A0A3BD', line: '#2A2D47',
  accent: '#8C85FF', accentText: '#FFFFFF', accentSoft: '#25234A', warn: '#E59248', warnSoft: '#3A2A17',
  err: '#F0796F', errSoft: '#3A1D1B', ok: '#3DBB86', okSoft: '#16332A', placeholder: '#6C7090', more: '#6AA5FF', less: '#E59248',
};

export const C = { ...LIGHT };
let dark = false;

export const fmtQty = (n) => {
  const t = Number(n).toFixed(2).replace(/\.?0+$/, '');
  return t.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
};
export const fmtTime = (iso) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const make = (c) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  pad: { padding: 16 },
  h1: { fontSize: 26, fontWeight: '800', color: c.text, letterSpacing: -0.3 },
  h2: { fontSize: 20, fontWeight: '700', color: c.text },
  text: { fontSize: 17, color: c.text },
  muted: { fontSize: 15, color: c.muted },
  input: { backgroundColor: c.card, borderWidth: 1, borderColor: c.line, borderRadius: 12, paddingHorizontal: 16,
    paddingVertical: 14, fontSize: 20, color: c.text },
  btn: { backgroundColor: c.accent, borderRadius: 14, paddingVertical: 18, alignItems: 'center', justifyContent: 'center' },
  btnText: { color: c.accentText, fontSize: 20, fontWeight: '700' },
  btnGhost: { borderWidth: 1, borderColor: c.line, backgroundColor: c.card, borderRadius: 14, paddingVertical: 14,
    alignItems: 'center' },
  btnGhostText: { color: c.text, fontSize: 17, fontWeight: '600' },
  card: { backgroundColor: c.card, borderRadius: 16, borderWidth: 1, borderColor: c.line, padding: 16 },
  label: { fontSize: 13, fontWeight: '600', color: c.muted, textTransform: 'uppercase', letterSpacing: 0.6 },
  err: { color: c.err, fontSize: 16 },
});

export let s = make(C);

const listeners = new Set();
export const onThemeChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const isDark = () => dark;

// Apply a theme ('dark' | anything else = light). Rebuilds styles and notifies.
export function setTheme(mode) {
  dark = mode === 'dark';
  Object.assign(C, dark ? DARK : LIGHT);
  s = make(C);
  listeners.forEach((fn) => fn(dark));
}
