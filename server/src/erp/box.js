// Yashik (box) quantities: a product's card may say how many of it fit in one box
// (products.box_qty, in the product's own unit — 11 → one box holds 11 dona). When
// "Quti turi bilan ishlash" is on (Savdo sozlamalari, sales_box_mode), the Sotuv window,
// Yuklama and Buyurtmalar take quantities as "yashik + dona" (5 yashik + 3 = 58), and the
// receipts write "5 yashik + 3 (58)". Only the total ever reaches the documents.
import { getSetting } from '../settings.js';

export const boxMode = (db) => Number(getSetting(db, 'sales_box_mode') ?? 0) === 1;

// (box_qty) → the box size to offer, or null (mode off, or none set on the card)
export function boxOf(db) {
  const on = boxMode(db);
  return (q) => (on && Number(q) > 1 ? Number(q) : null);
}

const fmt = (n) => String(Math.round(n * 1000) / 1000);
// "5 yashik + 3 (58)" / "5 yashik (55)" / "3" — a receipt's quantity cell
export function boxText(qty, box) {
  if (!box || !(qty >= box)) return fmt(qty);
  const full = Math.floor(qty / box + 1e-9);
  const rest = Math.round((qty - full * box) * 1000) / 1000;
  return `${full} yashik${rest > 0 ? ` + ${fmt(rest)}` : ''} (${fmt(qty)})`;
}
