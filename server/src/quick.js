// Tezkor panel: a round ⚡ button in the app (monoblock and phone) that opens up to 6
// shortcuts the admin picked for this person — a section or a ready action (e.g.
// "Mijozdan to'lov" opens a new Kassa Kirim with that type chosen). Each shortcut shows
// only an icon (quickIcons.js; the admin may pick another one). The app still checks the person's rights before showing a shortcut;
// the panel warns when one is picked that the person may not use.

import { QUICK_ICONS } from './quickIcons.js';

export const QUICK_MAX = 6;

// key → name, default icon, group (for the panel's picker) and the rights it needs.
// need(u, db): true when the person can use it (u.perms is a Set).
const any = (u, ...p) => p.some((x) => u.perms.has(x));
const cashKeeper = (db, u, action) => any(u, 'finance.cash') || db.prepare('SELECT kind, actions FROM cashbox_keepers WHERE user_id = ?').all(u.id)
  .some((k) => k.kind === 'full' || !action || JSON.parse(k.actions || '[]').includes(action));
// responsible for Tayyorlash: no other permission is needed for it
const keepsPrep = (db, u) => !!db.prepare("SELECT 1 FROM warehouse_keepers k JOIN warehouses w ON w.id = k.warehouse_id WHERE k.user_id = ? AND w.stage_code = 'prep' AND w.active = 1").get(u.id);
const whKeeper = (db, u, action) => any(u, 'stock.manage') || db.prepare('SELECT kind, actions FROM warehouse_keepers WHERE user_id = ?').all(u.id)
  .some((k) => k.kind === 'full' || JSON.parse(k.actions || '[]').includes(action));

export const QUICK_ACTIONS = [
  // Savdo
  { key: 'pos', name: 'Sotuv', icon: 'cart-outline', group: 'Savdo', need: (u) => any(u, 'sales.pos', 'sales.pos_return') },
  { key: 'posHist', name: 'Savdolar', icon: 'receipt-text-outline', group: 'Savdo', need: (u) => any(u, 'sales.pos_own', 'sales.pos_all') },
  { key: 'customers', name: 'Mijozlar', icon: 'account-group-outline', group: 'Savdo', need: (u) => any(u, 'sales.pos', 'sales.pos_return') },
  // Kassa
  { key: 'in_person', name: "Mijozdan to'lov olish", icon: 'hand-coin-outline', group: 'Kassa', need: (u, db) => cashKeeper(db, u, 'in') },
  { key: 'in_agent', name: "Agentdan to'lov olish", icon: 'cash-multiple', group: 'Kassa', need: (u, db) => cashKeeper(db, u, 'in') },
  { key: 'out_staff', name: "Xodimga to'lov", icon: 'account-cash-outline', group: 'Kassa', need: (u, db) => cashKeeper(db, u, 'out') },
  { key: 'cash_in', name: 'Kassaga kirim', icon: 'cash-plus', group: 'Kassa', need: (u, db) => cashKeeper(db, u, 'in') },
  { key: 'cash_out', name: 'Kassadan chiqim', icon: 'cash-minus', group: 'Kassa', need: (u, db) => cashKeeper(db, u, 'out') },
  { key: 'cash', name: "Kassa (bo'lim)", icon: 'wallet-outline', group: 'Kassa', need: (u, db) => any(u, 'finance.view', 'finance.cash_in', 'finance.own') || (any(u, 'finance.keeper', 'finance.move_own') && cashKeeper(db, u, null)) },
  // Ombor
  { key: 'oxliq', name: 'Oxliq joylash', icon: 'recycle', group: 'Ombor', need: (u, db) => whKeeper(db, u, 'oxliq_out') },
  { key: 'transfer', name: 'Topshirish', icon: 'truck-delivery-outline', group: 'Ombor', need: (u, db) => any(u, 'stock.transfer') || whKeeper(db, u, 'transfer_out') },
  { key: 'writeoff', name: 'Hisobdan chiqarish', icon: 'delete-outline', group: 'Ombor', need: (u, db) => any(u, 'stock.writeoff') || whKeeper(db, u, 'writeoff') },
  { key: 'expire', name: "Yaroqsizga o'tkazish", icon: 'calendar-remove-outline', group: 'Ombor', need: (u) => any(u, 'stock.expire') },
  { key: 'inventory', name: 'Inventarizatsiya', icon: 'clipboard-check-outline', group: 'Ombor', need: (u, db) => any(u, 'stock.inventory') || whKeeper(db, u, 'inventory') },
  { key: 'stock', name: "Ombor (bo'lim)", icon: 'warehouse', group: 'Ombor', need: (u) => any(u, 'stock.transfer', 'stock.writeoff', 'stock.inventory', 'stock.view_all', 'stock.expire') },
  // Ishlab chiqarish
  { key: 'prod', name: 'Ishlab chiqarish smenasi', icon: 'factory', group: 'Ishlab chiqarish', need: (u, db) => any(u, 'prod.work', 'prod.pour', 'prod.pack', 'prod.cap', 'prod.reprocess', 'prod.manage', 'stock.transfer') || keepsPrep(db, u) },
  { key: 'reprocess', name: 'Qayta ishlash', icon: 'autorenew', group: 'Ishlab chiqarish', need: (u) => any(u, 'prod.reprocess', 'prod.manage') },
  // Boshqa
  { key: 'shifts', name: "Sut smenalari", icon: 'water-outline', group: 'Boshqa', need: (u) => any(u, 'shifts.view_all') },
  { key: 'today', name: 'Kunlik hisobot', icon: 'chart-box-outline', group: 'Boshqa', need: (u) => any(u, 'reports.view') },
];
const BY_KEY = new Map(QUICK_ACTIONS.map((a) => [a.key, a]));

const iconOf = (x) => (QUICK_ICONS[x.icon] ? x.icon : BY_KEY.get(x.key).icon);
export const quickCatalog = () => QUICK_ACTIONS.map(({ key, name, icon, group }) => ({ key, name, icon, group }));

// what the app gets: the icon's path comes along, so the app needs no icon list of its own
export function readQuick(raw) {
  let list = [];
  try { list = JSON.parse(raw || '[]'); } catch { list = []; }
  return (Array.isArray(list) ? list : []).filter((x) => x && BY_KEY.has(x.key)).slice(0, QUICK_MAX)
    .map((x) => { const icon = iconOf(x); return { key: x.key, icon, path: QUICK_ICONS[icon], name: BY_KEY.get(x.key).name }; });
}

// Clean what the panel sends: known keys, no repeats, at most 6, an icon from the set.
export function cleanQuick(list) {
  if (!Array.isArray(list)) throw new Error("Ro'yxat noto'g'ri");
  const seen = new Set();
  const out = [];
  for (const x of list) {
    const a = BY_KEY.get(String(x?.key ?? ''));
    if (!a || seen.has(a.key)) continue;
    seen.add(a.key);
    out.push({ key: a.key, icon: iconOf({ key: a.key, icon: String(x.icon ?? '') }) });
  }
  if (out.length > QUICK_MAX) throw new Error(`Tezkor panelda ${QUICK_MAX} tagacha belgi bo'ladi`);
  return out;
}

// Which of the person's shortcuts they cannot use (the app hides those).
export function quickWarnings(db, u, list) {
  return list.filter((x) => !(u.owner || BY_KEY.get(x.key)?.need(u, db))).map((x) => x.key);
}
