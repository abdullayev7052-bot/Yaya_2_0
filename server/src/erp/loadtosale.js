// "As if the agent had simply bought the goods": an accepted load becomes an ordinary sale on
// credit to the same person (2026-12-20, user request), for an agent whose day on the phone is
// undone. The load goes back whole (goods, crates, the agent's debt, the company's revenue), its
// orders are cancelled and the same goods are sold by the till at the moment and at the prices of
// the load. The counterparty's whole debt stays the same: it only moves from the agent's account
// to the customer's. Everything or nothing.
import { StockError, cancelDocTx, getDoc, productBalance } from './stock.js';
import { loadDetail } from './loads.js';
import { cancelOrder } from './orders.js';
import { posSale } from './pos.js';

const fail = (msg) => { throw new StockError(msg); };
const r2 = (n) => Math.round(n * 100) / 100;

export function loadToSale(db, id, reason, { actor, userId }) {
  const l = loadDetail(db, id);
  if (!l) fail('Yuklama topilmadi');
  if (l.status !== 'accepted') fail('Faqat agent qabul qilgan yuklama sotuvga aylantiriladi');
  const why = String(reason ?? '').trim().slice(0, 200);
  if (!why) fail('Sababini yozing');
  const persons = db.prepare('SELECT p.id FROM persons p JOIN users u ON u.cp_id = p.cp_id WHERE u.id = ? AND p.active = 1').all(l.agent_id);
  if (persons.length !== 1) fail("Agentning kontragent kartasida bitta Mijoz roli bo'lishi kerak");
  const orders = db.prepare('SELECT id, status FROM sales_orders WHERE load_id = ?').all(id);
  if (db.prepare("SELECT 1 FROM sales_visits v JOIN sales_orders o ON o.id = v.order_id WHERE o.load_id = ? AND v.status <> 'cancelled'").get(id)) fail("Avval shu yuklama bo'yicha tashriflarni bekor qiling");

  const docs = l.doc_ids.map((d) => getDoc(db, d));
  const at = docs.map((d) => d.posted_at).sort().at(-1);
  const goods = new Map(); const prices = new Map(); const need = new Map();
  for (const d of docs) {
    for (const x of db.prepare('SELECT product_id, qty, price FROM doc_lines WHERE doc_id = ?').all(d.id)) {
      if (x.price == null) fail("Yuklamaning narxi yo'q");
      goods.set(x.product_id, (goods.get(x.product_id) ?? 0) + x.qty); prices.set(x.product_id, x.price);
      need.set(`${d.to_wh}:${x.product_id}`, (need.get(`${d.to_wh}:${x.product_id}`) ?? 0) + x.qty);
    }
  }
  for (const [k, q] of need) {
    const [wh, pid] = k.split(':').map(Number);
    if (productBalance(db, { warehouseId: wh }, pid) < q - 0.0005) fail(`"${db.prepare('SELECT name FROM products WHERE id = ?').get(pid).name}" mashinada to'liq emas — avval agentning sotuv va qaytarishlarini bekor qiling`);
  }
  const total = r2([...goods].reduce((a, [pid, q]) => a + q * prices.get(pid), 0));

  return db.transaction(() => {
    const last = (t) => db.prepare(`SELECT COALESCE(MAX(id), 0) m FROM ${t}`).get().m;
    const tables = ['stock_moves', 'party_entries', 'pnl_entries']; const from = tables.map(last);
    for (const d of docs) cancelDocTx(db, d, actor, why);
    // the way back is dated like the load, so its day shows the sale once and no other day is touched
    tables.forEach((t, i) => { for (const d of docs) db.prepare(`UPDATE ${t} SET at = ? WHERE id > ? AND doc_id = ?`).run(at, from[i], d.id); });
    db.prepare("UPDATE sales_loads SET status = 'cancelled', reject_reason = ? WHERE id = ?").run(why, id);
    for (const o of orders) {
      db.prepare("UPDATE sales_orders SET load_id = NULL, status = CASE WHEN status = 'cancelled' THEN status ELSE 'new' END WHERE id = ?").run(o.id);
      cancelOrder(db, o.id, why, { id: userId, name: actor, manager: true, system: true });
    }
    const sale = posSale(db, { uuid: `load-sale-${l.uuid}`, personId: persons[0].id, note: `Yuklama №${l.number} o'rniga`,
      lines: [...goods].map(([productId, qty]) => ({ productId, qty })), payments: [{ method: 'debt', amount: total }] },
    { actor: l.created_by, userId: l.created_by_id, any: true, keepPrices: prices, at });
    return { load: loadDetail(db, id), sale, orders: orders.length };
  })();
}
