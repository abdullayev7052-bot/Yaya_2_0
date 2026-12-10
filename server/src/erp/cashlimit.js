// May this money leave the cashbox? (2026-12-10) Looked at per payment method: what is paid
// by "Harajat" must be in the cashbox's "Harajat", whatever its other methods hold (a method
// below zero does not block another one, a full one does not cover an empty one). An entry
// without a method counts as Naqd, as everywhere in Kassa. A cashbox with "Manfiyga tushishi
// mumkin" (cashboxes.allow_negative, Moliya → Kassa → Tahrirlash) is never refused.
import { StockError } from './stock.js';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const naqdId = (db) => db.prepare("SELECT id FROM payment_methods WHERE name = 'Naqd'").get()?.id ?? null;
export function methodBalance(db, boxId, methodId) {
  const cash = naqdId(db);
  return r2(db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ? AND COALESCE(method_id, ?) IS ?').get(boxId, cash, Number(methodId) || cash).a);
}
export const mayGoNegative = (db, boxId) => !!db.prepare('SELECT allow_negative n FROM cashboxes WHERE id = ?').get(boxId)?.n;
export function needCash(db, boxId, methodId, amount, why = '') {
  if (mayGoNegative(db, boxId)) return;
  const left = methodBalance(db, boxId, methodId);
  if (left >= amount - 0.005) return;
  const box = db.prepare('SELECT name FROM cashboxes WHERE id = ?').get(boxId)?.name ?? 'Kassa';
  const method = db.prepare('SELECT name FROM payment_methods WHERE id = ?').get(Number(methodId) || naqdId(db))?.name ?? 'Naqd';
  throw new StockError(`"${box}" da yetarli pul yo'q: ${method} — ${left}${why}`);
}
