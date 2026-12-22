// Ishni to'xtatish (konstruktor 14): the agent stops working with a shop at a visit, choosing a
// reason; the visit closes without a next order and the leader is asked. Approved, the shop is
// marked stopped (stopped_at, stop_reason): it stays, with its debt, and may be worked with
// again by the leader's "Davom ettirish". Rejected, the agent is told so (the shop is theirs,
// a new order puts it back on the route).
import { StockError } from './stock.js';

const fail = (m) => { throw new StockError(m); };
const now = () => new Date().toISOString();
export const STOP_REASONS = ["Do'kon yopildi", 'Boshqa brendlar bilan ishlayapti', "Qarzdorlik ko'payib ketdi", 'Boshqa'];
const Q = `SELECT s.*, c.name AS shop, COALESCE(u.name, u.login) AS agent FROM shop_stops s JOIN customers c ON c.id = s.customer_id LEFT JOIN users u ON u.id = s.agent_id`;
export function listStops(db, { status, agentId, limit = 200 } = {}) {
  const w = []; const a = [];
  if (status) { w.push('s.status = ?'); a.push(status); }
  if (agentId) { w.push('s.agent_id = ?'); a.push(Number(agentId)); }
  return db.prepare(`${Q} ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY s.id DESC LIMIT ?`).all(...a, limit);
}
export function decideStop(db, id, ok, reason, actor) {
  return db.transaction(() => {
    const s = db.prepare(`${Q} WHERE s.id = ?`).get(id);
    if (!s) fail("So'rov topilmadi");
    if (s.status !== 'waiting') fail("So'rov allaqachon ko'rib chiqilgan");
    const why = String(reason ?? '').trim().slice(0, 200);
    if (!ok && !why) fail('Rad etish sababini yozing');
    const at = now();
    if (ok) db.prepare('UPDATE customers SET stopped_at = ?, stop_reason = ?, next_visit = NULL WHERE id = ?').run(at, s.reason, s.customer_id);
    db.prepare('UPDATE shop_stops SET status = ?, reject_reason = ?, decided_at = ?, decided_by = ? WHERE id = ?').run(ok ? 'approved' : 'rejected', ok ? null : why, at, actor, id);
    return db.prepare(`${Q} WHERE s.id = ?`).get(id);
  })();
}
// the leader takes a stopped shop back into work
export function resumeShop(db, shopId) {
  const r = db.prepare('UPDATE customers SET stopped_at = NULL, stop_reason = NULL WHERE id = ? AND stopped_at IS NOT NULL').run(Number(shopId));
  if (!r.changes) fail("Bu do'kon bilan ish to'xtatilmagan");
  return { ok: true };
}
