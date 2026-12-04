// Tezkor panel: a round ⚡ button in the app (monoblock and phone) that opens up to 6
// shortcuts the admin picked for this person — a section or a ready action (e.g.
// "Mijozdan to'lov" opens a new Kassa Kirim with that type chosen). Each shortcut shows
// only an emoji. The app still checks the person's rights before showing a shortcut;
// the panel warns when one is picked that the person may not use.

export const QUICK_MAX = 6;

// key → name, default emoji, group (for the panel's picker) and the rights it needs.
// need(u, db): true when the person can use it (u.perms is a Set).
const any = (u, ...p) => p.some((x) => u.perms.has(x));
const cashKeeper = (db, u, action) => any(u, 'finance.cash') || db.prepare('SELECT kind, actions FROM cashbox_keepers WHERE user_id = ?').all(u.id)
  .some((k) => k.kind === 'full' || !action || JSON.parse(k.actions || '[]').includes(action));
const whKeeper = (db, u, action) => any(u, 'stock.manage') || db.prepare('SELECT kind, actions FROM warehouse_keepers WHERE user_id = ?').all(u.id)
  .some((k) => k.kind === 'full' || JSON.parse(k.actions || '[]').includes(action));

export const QUICK_ACTIONS = [
  // Savdo
  { key: 'pos', name: 'Sotuv', emoji: '🛒', group: 'Savdo', need: (u) => any(u, 'sales.pos') },
  { key: 'posHist', name: 'Savdolar', emoji: '🧾', group: 'Savdo', need: (u) => any(u, 'sales.pos') },
  { key: 'customers', name: 'Mijozlar', emoji: '👥', group: 'Savdo', need: (u) => any(u, 'sales.pos') },
  // Kassa
  { key: 'in_person', name: "Mijozdan to'lov olish", emoji: '💰', group: 'Kassa', need: (u, db) => cashKeeper(db, u, 'in') },
  { key: 'in_agent', name: "Agentdan to'lov olish", emoji: '💵', group: 'Kassa', need: (u, db) => cashKeeper(db, u, 'in') },
  { key: 'out_staff', name: "Xodimga to'lov", emoji: '👛', group: 'Kassa', need: (u, db) => cashKeeper(db, u, 'out') },
  { key: 'cash_in', name: 'Kassaga kirim', emoji: '➕', group: 'Kassa', need: (u, db) => cashKeeper(db, u, 'in') },
  { key: 'cash_out', name: 'Kassadan chiqim', emoji: '➖', group: 'Kassa', need: (u, db) => cashKeeper(db, u, 'out') },
  { key: 'cash', name: 'Kassa (bo\'lim)', emoji: '💼', group: 'Kassa', need: (u, db) => any(u, 'finance.view') || cashKeeper(db, u, null) },
  // Ombor
  { key: 'oxliq', name: 'Oxliq joylash', emoji: '♻️', group: 'Ombor', need: (u, db) => whKeeper(db, u, 'oxliq_out') },
  { key: 'transfer', name: 'Topshirish', emoji: '🚚', group: 'Ombor', need: (u, db) => any(u, 'stock.transfer') || whKeeper(db, u, 'transfer_out') },
  { key: 'writeoff', name: 'Hisobdan chiqarish', emoji: '🗑️', group: 'Ombor', need: (u, db) => any(u, 'stock.writeoff') || whKeeper(db, u, 'writeoff') },
  { key: 'inventory', name: 'Inventarizatsiya', emoji: '📋', group: 'Ombor', need: (u, db) => any(u, 'stock.inventory') || whKeeper(db, u, 'inventory') },
  { key: 'stock', name: "Ombor (bo'lim)", emoji: '🏬', group: 'Ombor', need: (u) => any(u, 'stock.transfer', 'stock.writeoff', 'stock.inventory', 'stock.view_all') },
  // Ishlab chiqarish
  { key: 'prod', name: 'Ishlab chiqarish smenasi', emoji: '🏭', group: 'Ishlab chiqarish', need: (u) => any(u, 'prod.work', 'prod.pour', 'prod.cap', 'prod.reprocess', 'prod.manage', 'stock.transfer') },
  { key: 'reprocess', name: 'Qayta ishlash', emoji: '🔄', group: 'Ishlab chiqarish', need: (u) => any(u, 'prod.reprocess', 'prod.manage') },
  // Boshqa
  { key: 'shifts', name: "Sut smenalari", emoji: '🥛', group: 'Boshqa', need: (u) => any(u, 'shifts.view_all') },
  { key: 'today', name: 'Kunlik hisobot', emoji: '📊', group: 'Boshqa', need: (u) => any(u, 'reports.view') },
];
const BY_KEY = new Map(QUICK_ACTIONS.map((a) => [a.key, a]));

export const quickCatalog = () => QUICK_ACTIONS.map(({ key, name, emoji, group }) => ({ key, name, emoji, group }));

export function readQuick(raw) {
  let list = [];
  try { list = JSON.parse(raw || '[]'); } catch { list = []; }
  return (Array.isArray(list) ? list : []).filter((x) => x && BY_KEY.has(x.key)).slice(0, QUICK_MAX)
    .map((x) => ({ key: x.key, emoji: x.emoji || BY_KEY.get(x.key).emoji, name: BY_KEY.get(x.key).name }));
}

// Clean what the panel sends: known keys, no repeats, at most 6, an emoji of a few characters.
export function cleanQuick(list) {
  if (!Array.isArray(list)) throw new Error("Ro'yxat noto'g'ri");
  const seen = new Set();
  const out = [];
  for (const x of list) {
    const a = BY_KEY.get(String(x?.key ?? ''));
    if (!a || seen.has(a.key)) continue;
    seen.add(a.key);
    const emoji = String(x.emoji ?? '').trim();
    out.push({ key: a.key, emoji: emoji && [...emoji].length <= 4 ? emoji : a.emoji });
  }
  if (out.length > QUICK_MAX) throw new Error(`Tezkor panelda ${QUICK_MAX} tagacha belgi bo'ladi`);
  return out;
}

// Which of the person's shortcuts they cannot use (the app hides those).
export function quickWarnings(db, u, list) {
  return list.filter((x) => !(u.owner || BY_KEY.get(x.key)?.need(u, db))).map((x) => x.key);
}
