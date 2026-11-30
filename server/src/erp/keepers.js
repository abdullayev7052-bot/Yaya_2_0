// Mas'ul shaxs turlari (docs/MASUL_SHAXS.md): who answers for a warehouse, stage
// or cashbox, and how.
// - 'full'    (To'liq mas'ul): sees the balance in real time, does every operation
//             there, counts it (inventory), answers for shortages;
// - 'partial' (Qisman mas'ul): only the operations ticked for them (actions), never
//             sees the balance; sees only what they did themselves.
// Several full and partial keepers per place. Existing keepers stay full.

export const KEEPER_ACTIONS = {
  warehouse: {
    in: [['purchase_in', 'Xarid (ta\'minot)'], ['production_in', 'Ishlab chiqarishdan qabul'], ['transfer_in', "O'tkazmani qabul qilish"],
      ['agent_return_in', 'Agentning kechki qaytarishini qabul qilish'], ['pos_return_in', 'Oddiy sotuvdan qaytgan mahsulot'], ['opening_in', "Boshlang'ich qoldiq"]],
    out: [['production_out', 'Ishlab chiqarishga berish'], ['transfer_out', "Boshqa joyga o'tkazma"], ['load_out', 'Agentga yuklama'],
      ['pos_out', 'Oddiy sotuv'], ['vendor_return_out', "Ta'minotchiga qaytarish"], ['oxliq_out', 'Oxliqqa berish']],
    other: [['writeoff', 'Hisobdan chiqarish'], ['inventory', 'Inventarizatsiya']],
  },
  stage: {
    in: [['transfer_in', 'Oldingi bosqichdan qabul qilish']],
    out: [['task_out', 'Topshiriq bajarish (xomashyo olish)'], ['transfer_out', "Keyingi bosqichga o'tkazish"], ['oxliq_out', 'Oxliqqa berish (tayyor mahsulot)']],
    other: [['writeoff', 'Hisobdan chiqarish']],
  },
  cashbox: {
    in: [['sale_in', 'Sotuv tushumi'], ['payment_in', "To'lov qabul qilish"], ['agent_cash_in', 'Agentdan naqd qabul qilish'], ['move_in', "Boshqa kassadan o'tkazmani qabul qilish"]],
    out: [['expense_out', 'Xarajat'], ['vendor_pay_out', "Ta'minotchiga to'lov"], ['staff_pay_out', "Xodimga to'lov"], ['move_out', "Boshqa kassaga o'tkazma"], ['refund_out', 'Qaytarishda pul qaytarish']],
    other: [['count', 'Kassa sanog\'i']],
  },
};
// Ready-made sets for partial keepers.
export const KEEPER_TEMPLATES = {
  in_only: "Faqat kirim", out_only: "Faqat chiqim", in_out: "Kirim va chiqim (qoldiqsiz)",
};
export const templateActions = (type, t) => {
  const a = KEEPER_ACTIONS[type];
  if (!a) return [];
  if (t === 'in_only') return a.in.map(([k]) => k);
  if (t === 'out_only') return a.out.map(([k]) => k);
  if (t === 'in_out') return [...a.in, ...a.out].map(([k]) => k);
  return [];
};
const allKeys = (type) => Object.values(KEEPER_ACTIONS[type] ?? {}).flat().map(([k]) => k);
const json = (s) => { try { const v = JSON.parse(s ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };

const TABLE = { warehouse: ['warehouse_keepers', 'warehouse_id'], stage: ['warehouse_keepers', 'warehouse_id'], cashbox: ['cashbox_keepers', 'cashbox_id'] };

// The keeper rows of one place.
export function keepersOf(db, type, placeId) {
  const [t, col] = TABLE[type];
  return db.prepare(`SELECT k.user_id AS id, COALESCE(u.name, u.login) AS name, COALESCE(k.kind, 'full') AS kind, k.actions FROM ${t} k JOIN users u ON u.id = k.user_id
    WHERE k.${col} = ? ORDER BY CASE COALESCE(k.kind, 'full') WHEN 'full' THEN 0 ELSE 1 END, name`).all(placeId).map((r) => ({ ...r, actions: json(r.actions) }));
}
// Replace the keepers of a place. list: user ids (→ full) or {userId, kind, actions}.
export function setKeepers(db, type, placeId, list) {
  const [t, col] = TABLE[type];
  const keys = new Set(allKeys(type));
  const rows = new Map();
  for (const x of Array.isArray(list) ? list : []) {
    const userId = Number(typeof x === 'object' && x ? x.userId ?? x.id : x);
    if (!userId || !db.prepare('SELECT 1 FROM users WHERE id = ?').get(userId)) continue;
    const kind = typeof x === 'object' && x?.kind === 'partial' ? 'partial' : 'full';
    const actions = kind === 'partial' ? [...new Set((Array.isArray(x.actions) ? x.actions : []).map(String).filter((k) => keys.has(k)))] : [];
    rows.set(userId, { kind, actions });
  }
  db.prepare(`DELETE FROM ${t} WHERE ${col} = ?`).run(placeId);
  const ins = db.prepare(`INSERT INTO ${t} (${col}, user_id, kind, actions) VALUES (?, ?, ?, ?)`);
  for (const [userId, r] of rows) ins.run(placeId, userId, r.kind, r.kind === 'partial' ? JSON.stringify(r.actions) : null);
  return keepersOf(db, type, placeId);
}

// ---------------------------------------------------------------- questions
const whRow = (db, userId, whId) => db.prepare("SELECT COALESCE(kind, 'full') AS kind, actions FROM warehouse_keepers WHERE user_id = ? AND warehouse_id = ?").get(userId, whId);
const cbRow = (db, userId, cbId) => db.prepare("SELECT COALESCE(kind, 'full') AS kind, actions FROM cashbox_keepers WHERE user_id = ? AND cashbox_id = ?").get(userId, cbId);
// a full keeper of this warehouse / stage
export const isFullKeeper = (db, userId, whId) => whRow(db, userId, whId)?.kind === 'full';
// may do this action here: a full keeper, or a partial one with it ticked
export function canKeep(db, userId, whId, action) {
  const r = whRow(db, userId, whId);
  if (!r) return false;
  return r.kind === 'full' || json(r.actions).includes(action);
}
export const fullWarehouses = (db, userId) => db.prepare("SELECT warehouse_id FROM warehouse_keepers WHERE user_id = ? AND COALESCE(kind, 'full') = 'full'").all(userId).map((r) => r.warehouse_id);
export const partialWarehouses = (db, userId) => db.prepare("SELECT warehouse_id, actions FROM warehouse_keepers WHERE user_id = ? AND kind = 'partial'").all(userId)
  .map((r) => ({ id: r.warehouse_id, actions: json(r.actions) }));
export const isFullCashKeeper = (db, userId, cbId) => cbRow(db, userId, cbId)?.kind === 'full';
export function canCash(db, userId, cbId, action) {
  const r = cbRow(db, userId, cbId);
  if (!r) return false;
  return r.kind === 'full' || json(r.actions).includes(action);
}
// A stock error ("... yetarli emas (bor: X, kerak: Y)") without the numbers for
// someone who may not see that place's balance: just "omborda yetarli emas".
export function hideStock(db, me, msg, details) {
  const wh = details?.holder?.warehouseId;
  if (!wh || !me || me.perms?.has('stock.view_all') || me.perms?.has('stock.manage') || isFullKeeper(db, me.id, wh)) return [msg, details];
  const name = db.prepare('SELECT name FROM products WHERE id = ?').get(details.productId)?.name ?? 'Mahsulot';
  return [`${name}: omborda yetarli emas`, undefined];
}

// Full keepers of a warehouse — the only ones a shortage may be charged to.
export const fullKeepersOf = (db, whId) => keepersOf(db, 'warehouse', whId).filter((k) => k.kind === 'full');
