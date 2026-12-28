// Words on the screen: Latin or Cyrillic, ordinary / 1.5x / 2x size, and the agent's own order
// of sections and tiles. Names of shops, people and products are wrapped in raw() and stay as
// they were written.
import * as store from '../db';
import { getSession } from '../api';

const key = () => `ag:${getSession()?.user?.id ?? 0}:set`;
// view: how the products look while writing a sale / return / order; prod: the agent's own order of them; dark: night mode
const DEF = { cyr: false, size: 0, nav: null, tiles: null, view: 'row', cat: 'list', prod: null, dark: false, hide: [] };
let cache = null; let cacheKey = null;
export const settings = () => { const k = key(); if (!cache || cacheKey !== k) { cache = { ...DEF, ...store.getKv(k, {}) }; cacheKey = k; } return cache; };
const subs = new Set();
export const onSettings = (fn) => { subs.add(fn); return () => subs.delete(fn); };
export function setSettings(patch) { const n = { ...settings(), ...patch }; store.setKv(key(), n); cache = n; subs.forEach((f) => f()); }
export const resetSettings = () => setSettings(DEF);
// products in the agent's own order; those not placed yet (new ones) stay after them as they were
export function byMine(list, id = (x) => x.id) {
  const mine = settings().prod; if (!mine?.length) return list;
  const at = new Map(mine.map((x, i) => [Number(x), i])); const pos = (x) => at.get(Number(id(x))) ?? 1e9;
  return [...list].sort((a, b) => pos(a) - pos(b));
}
export const ZOOM = [1, 1.5, 2];
export const zoom = () => ZOOM[settings().size] ?? 1;

const A = '\u0001'; const Z = '\u0002';
export const raw = (x) => (x == null || x === '' ? '' : `${A}${x}${Z}`);
const CY = { "o'": 'ў', "g'": 'ғ', sh: 'ш', ch: 'ч', yo: 'ё', yu: 'ю', ya: 'я', ye: 'е', a: 'а', b: 'б', d: 'д', e: 'е', f: 'ф', g: 'г', h: 'ҳ', i: 'и', j: 'ж', k: 'к', l: 'л', m: 'м', n: 'н', o: 'о', p: 'п', q: 'қ', r: 'р', s: 'с', t: 'т', u: 'у', v: 'в', x: 'х', y: 'й', z: 'з', c: 'с', w: 'в', "'": 'ъ' };
export const toCyr = (text) => String(text).replace(/[’‘`´ʻʼ]/g, "'").replace(/o'|g'|sh|ch|yo(?!')|yu|ya|ye|[a-z]|'/gi, (m, i, all) => {
  const k = m.toLowerCase();
  const before = /[a-z']/i.test(all[i - 1] || ' ');
  if (k === "'" && !before) return m;
  const r = k === 'e' && !before ? 'э' : CY[k];
  return m[0] !== k[0] ? r.toUpperCase() : r;
});
// Text for the screen. What stands in "…" in the server's messages is a name, too.
export function t(text) {
  const x = String(text ?? '');
  if (!settings().cyr) return x.replace(/[\u0001\u0002]/g, '');
  return x.split(/(\u0001[^\u0002]*\u0002|"[^"]*")/).map((p) => (p[0] === A ? p.slice(1, -1) : p[0] === '"' && p.length > 1 ? p : toCyr(p))).join('');
}

export const som = (n) => { const v = Math.round(Number(n) || 0); return (v < 0 ? '−' : '') + String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0'); };
export const signed = (n) => (Number(n) > 0 ? '+' : '') + som(n);
export const num = (n) => { const x = Math.round((Number(n) || 0) * 1000) / 1000; const [a, b] = String(Math.abs(x)).split('.'); return (x < 0 ? '−' : '') + a.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0') + (b ? `,${b}` : ''); };
export const unitOf = (u) => (u === 'dona' || !u ? 'ta' : u);
const p2 = (n) => String(n).padStart(2, '0');
export const hm = (iso) => { const d = new Date(Date.parse(iso) + 5 * 3600e3); return Number.isNaN(d.getTime()) ? '' : `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`; };
const MON = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
export const MONTHS = MON.map((m) => m[0].toUpperCase() + m.slice(1));
const WD = ['yakshanba', 'dushanba', 'seshanba', 'chorshanba', 'payshanba', 'juma', 'shanba'];
// the company's day (Tashkent), whatever the phone's own zone is
export const dayOf = (ms = Date.now()) => new Date(ms + 5 * 3600e3).toISOString().slice(0, 10);
export const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export const dm = (d) => (d ? `${Number(d.slice(8, 10))}-${MON[Number(d.slice(5, 7)) - 1]}` : '');
export const dayName = (d) => {
  const x = dayOf();
  if (d === x) return `Bugun, ${dm(d)}`;
  if (d === addDays(x, 1)) return `Ertaga, ${dm(d)}`;
  if (d === addDays(x, -1)) return `Kecha, ${dm(d)}`;
  return `${dm(d)}, ${WD[new Date(`${d}T00:00:00Z`).getUTCDay()]}`;
};
export const digits = (v) => String(v ?? '').replace(/\D/g, '');
// +998 90 123 45 67, typed or stored in any way
export const tel = (v) => {
  let d = digits(v);
  if (d.startsWith('998')) d = d.slice(3); else if ('998'.startsWith(d) && String(v ?? '').trim().startsWith('+')) d = '';
  d = d.slice(0, 9);
  return d ? `+998 ${[d.slice(0, 2), d.slice(2, 5), d.slice(5, 7), d.slice(7, 9)].filter(Boolean).join(' ')}` : '';
};
const norm = (x) => String(x ?? '').toLowerCase().replace(/[’‘`´ʻʼ']/g, '');
export const found = (hay, q) => { const n = norm(q).trim(); return !n || norm(hay).includes(n) || norm(toCyr(hay ?? '')).includes(n); };
