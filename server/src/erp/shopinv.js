// Inventar (konstruktor 55, 29.9, 56): the company's things standing in shops (Xolodilnik,
// Vitrina…). A shop holds one at a time (customers.inv_type_id). The agent never sets it: they
// ask to put one (choosing the type) or to take it away, the leader approves or rejects; only
// then the shop changes. The admin sets or removes it directly. The type's price is for
// information only: never in the app, the sums or the reports. Every request and direct change
// is kept (inv_requests), shown in that shop's own history. A supervisor asks the same way, for
// any shop (inv_requests.agent_id is whoever asked).
import { StockError } from './stock.js';

const fail = (m) => { throw new StockError(m); };
const now = () => new Date().toISOString();
const r2 = (n) => Math.round(n * 100) / 100;
const norm = (s) => String(s ?? '').trim().replace(/\s+/g, ' ');

export function listInvTypes(db, { all = false } = {}) {
  return db.prepare(`SELECT t.*, (SELECT COUNT(*) FROM customers c WHERE c.inv_type_id = t.id AND c.active = 1) AS shops
    FROM inv_types t ${all ? '' : 'WHERE t.active = 1'} ORDER BY t.active DESC, t.sort, t.name`).all();
}
export function saveInvType(db, id, b) {
  const name = norm(b.name);
  if (!name) fail('Nomini yozing');
  const price = b.price === '' || b.price == null ? null : Number(String(b.price).replace(/\s/g, ''));
  if (price != null && (!Number.isFinite(price) || price < 0)) fail("Narx noto'g'ri");
  const same = db.prepare('SELECT id FROM inv_types WHERE lower(name) = lower(?) AND id <> ?').get(name, id ?? 0);
  if (same) fail('Bu nom allaqachon bor');
  if (id) {
    if (!db.prepare('SELECT 1 FROM inv_types WHERE id = ?').get(id)) fail('Tur topilmadi');
    db.prepare('UPDATE inv_types SET name = ?, price = ?, active = ? WHERE id = ?').run(name, price, b.active === false ? 0 : 1, id);
    return id;
  }
  return Number(db.prepare('INSERT INTO inv_types (name, price) VALUES (?, ?)').run(name, price).lastInsertRowid);
}
// a type in use (or with history) is only switched off
export function deleteInvType(db, id) {
  const used = db.prepare('SELECT COUNT(*) n FROM customers WHERE inv_type_id = ?').get(id).n + db.prepare('SELECT COUNT(*) n FROM inv_requests WHERE type_id = ?').get(id).n;
  if (used) { db.prepare('UPDATE inv_types SET active = 0 WHERE id = ?').run(id); return { off: true }; }
  db.prepare('DELETE FROM inv_types WHERE id = ?').run(id);
  return { deleted: true };
}
export const invTypeByName = (db, name) => (norm(name) ? db.prepare('SELECT * FROM inv_types WHERE lower(name) = lower(?)').get(norm(name)) : null);

const REQ = `SELECT r.*, c.name AS shop, t.name AS type, COALESCE(u.name, u.login) AS agent
  FROM inv_requests r JOIN customers c ON c.id = r.customer_id LEFT JOIN inv_types t ON t.id = r.type_id LEFT JOIN users u ON u.id = r.agent_id`;
export function listInvRequests(db, { status, agentId, shopId, limit = 200 } = {}) {
  const w = []; const a = [];
  if (status) { w.push('r.status = ?'); a.push(status); }
  if (agentId) { w.push('r.agent_id = ?'); a.push(Number(agentId)); }
  if (shopId) { w.push('r.customer_id = ?'); a.push(Number(shopId)); }
  return db.prepare(`${REQ} ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY r.id DESC LIMIT ?`).all(...a, limit);
}
// what an agent's app shows: their own requests and those of a supervisor in their shops
export const agentInvRows = (db, agentId, limit = 100) => db.prepare(`${REQ} WHERE r.agent_id = @id OR (c.agent_id = @id AND r.agent_id IS NOT NULL) ORDER BY r.id DESC LIMIT @limit`).all({ id: agentId, limit })
  .map(({ decided_by, created_by, ...r }) => ({ ...r, mine: r.agent_id === agentId }));
// the supervisor's look at one shop: what stands there, what can be put, its requests
export function supInv(db, userId, shopId) {
  const s = shopRow(db, Number(shopId));
  if (!s?.active) fail("Do'kon topilmadi");
  return { type_id: s.inv_type_id ?? null, type: s.inv_type_id ? db.prepare('SELECT name FROM inv_types WHERE id = ?').get(s.inv_type_id)?.name ?? null : null,
    types: listInvTypes(db).map((t) => ({ id: t.id, name: t.name })),
    rows: listInvRequests(db, { shopId: s.id, limit: 20 }).map(({ decided_by, created_by, ...r }) => ({ ...r, mine: r.agent_id === userId })) };
}
const reqOf = (db, id) => db.prepare(`${REQ} WHERE r.id = ?`).get(id);
const shopRow = (db, id) => db.prepare('SELECT id, name, agent_id, active, inv_type_id FROM customers WHERE id = ?').get(id);
const waitingOf = (db, shopId) => db.prepare("SELECT id FROM inv_requests WHERE customer_id = ? AND status = 'waiting'").get(shopId);

// the agent asks: kind 'put' (typeId) when the shop has none, 'take' when it has one; any: a supervisor, for any shop
export function agentInvRequest(db, agentId, b, { any = false } = {}) {
  const shopId = Number(b.shopId);
  const kind = b.kind === 'take' ? 'take' : b.kind === 'put' ? 'put' : fail("So'rov turi noto'g'ri");
  return db.transaction(() => {
    if (b.uuid) { const had = db.prepare('SELECT id FROM inv_requests WHERE uuid = ?').get(String(b.uuid)); if (had) return reqOf(db, had.id); }
    const s = shopRow(db, shopId);
    if (any && !s?.active) fail("Do'kon topilmadi");
    if (!any && (!s || s.agent_id !== agentId || !s.active)) fail("Bu do'kon sizga biriktirilmagan");
    if (waitingOf(db, shopId)) fail("Bu do'kon uchun so'rov allaqachon tasdiq kutmoqda");
    let typeId = null;
    if (kind === 'put') {
      if (s.inv_type_id) fail("Do'konda inventar allaqachon bor");
      const t = db.prepare('SELECT id FROM inv_types WHERE id = ? AND active = 1').get(Number(b.typeId));
      if (!t) fail('Inventar turini tanlang');
      typeId = t.id;
    } else {
      if (!s.inv_type_id) fail("Do'konda inventar yo'q");
      typeId = s.inv_type_id;
    }
    const id = Number(db.prepare(`INSERT INTO inv_requests (uuid, customer_id, agent_id, kind, type_id, note, status, created_at, created_by)
      VALUES (?, ?, ?, ?, ?, ?, 'waiting', ?, ?)`).run(b.uuid ? String(b.uuid) : null, shopId, agentId, kind, typeId, norm(b.note) || null, b.at || now(), `user:${agentId}`).lastInsertRowid);
    return reqOf(db, id);
  })();
}
export function cancelInvRequest(db, agentId, id) {
  const r = reqOf(db, id);
  if (!r || r.agent_id !== agentId) fail("So'rov topilmadi");
  if (r.status !== 'waiting') fail("So'rov allaqachon ko'rib chiqilgan");
  db.prepare("UPDATE inv_requests SET status = 'cancelled', decided_at = ? WHERE id = ?").run(now(), id);
  return reqOf(db, id);
}
const apply = (db, r, at) => {
  if (r.kind === 'put') db.prepare('UPDATE customers SET inv_type_id = ?, inv_at = ? WHERE id = ?').run(r.type_id, at, r.customer_id);
  else db.prepare('UPDATE customers SET inv_type_id = NULL, inv_at = NULL WHERE id = ?').run(r.customer_id);
};
export function decideInv(db, id, ok, reason, actor) {
  return db.transaction(() => {
    const r = reqOf(db, id);
    if (!r) fail("So'rov topilmadi");
    if (r.status !== 'waiting') fail("So'rov allaqachon ko'rib chiqilgan");
    if (!ok && !norm(reason)) fail('Rad etish sababini yozing');
    const at = now();
    if (ok) {
      const s = shopRow(db, r.customer_id);
      if (r.kind === 'put' && s.inv_type_id) fail("Do'konda inventar allaqachon bor");
      if (r.kind === 'take' && !s.inv_type_id) fail("Do'konda inventar yo'q");
      apply(db, r, at);
    }
    db.prepare('UPDATE inv_requests SET status = ?, reject_reason = ?, decided_at = ?, decided_by = ? WHERE id = ?').run(ok ? 'approved' : 'rejected', ok ? null : norm(reason), at, actor, id);
    return reqOf(db, id);
  })();
}
// the admin, directly: typeId = null takes it away
export function setShopInv(db, shopId, typeId, actor) {
  return db.transaction(() => {
    const s = shopRow(db, Number(shopId));
    if (!s) fail("Do'kon topilmadi");
    const t = typeId ? db.prepare('SELECT id FROM inv_types WHERE id = ?').get(Number(typeId)) : null;
    if (typeId && !t) fail('Inventar turi topilmadi');
    if ((s.inv_type_id ?? null) === (t?.id ?? null)) fail("O'zgarish yo'q");
    const at = now();
    // a waiting request of the agent is answered by this
    db.prepare("UPDATE inv_requests SET status = 'rejected', reject_reason = 'Rahbar o''zi o''zgartirdi', decided_at = ?, decided_by = ? WHERE customer_id = ? AND status = 'waiting'").run(at, actor, s.id);
    if (s.inv_type_id && t) db.prepare(`INSERT INTO inv_requests (customer_id, agent_id, kind, type_id, status, created_at, created_by, decided_at, decided_by) VALUES (?, NULL, 'take', ?, 'approved', ?, ?, ?, ?)`).run(s.id, s.inv_type_id, at, actor, at, actor);
    const r = { kind: t ? 'put' : 'take', type_id: t?.id ?? s.inv_type_id, customer_id: s.id };
    db.prepare(`INSERT INTO inv_requests (customer_id, agent_id, kind, type_id, status, created_at, created_by, decided_at, decided_by) VALUES (?, NULL, ?, ?, 'approved', ?, ?, ?, ?)`).run(s.id, r.kind, r.type_id, at, actor, at, actor);
    apply(db, r, at);
    return { ok: true };
  })();
}
export const invShops = (db) => db.prepare(`SELECT c.id, c.name, c.inv_at, t.name AS type, COALESCE(u.name, u.login) AS agent FROM customers c
  JOIN inv_types t ON t.id = c.inv_type_id LEFT JOIN users u ON u.id = c.agent_id WHERE c.active = 1 ORDER BY t.name, c.name`).all();

// konstruktor 56: sales at the 2-narx and the company's profit (sale − cost) of shops with an
// inventory, against the average shop without one. The inventory's price never counts.
export function invReport(db, { from, to, typeId } = {}) {
  const day = "json_extract(d.meta, '$.day')";
  const rows = db.prepare(`SELECT c.id, c.name, c.inv_type_id, t.name AS type,
      COALESCE(SUM(CASE WHEN d.type = 'sale' THEN l.qty * l.price ELSE -l.qty * l.price END), 0) AS sale,
      COALESCE(SUM(CASE WHEN d.type = 'sale' THEN l.qty * COALESCE(l.unit_cost, 0) ELSE -l.qty * COALESCE(l.unit_cost, 0) END), 0) AS cost
    FROM customers c LEFT JOIN inv_types t ON t.id = c.inv_type_id
    LEFT JOIN docs d ON d.customer_id = c.id AND d.status = 'posted' AND d.type IN ('sale', 'return') AND json_extract(d.meta, '$.agentId') IS NOT NULL AND ${day} BETWEEN ? AND ?
    LEFT JOIN doc_lines l ON l.doc_id = d.id
    WHERE c.active = 1 AND c.agent_id IS NOT NULL GROUP BY c.id`).all(from, to).map((x) => ({ ...x, sale: r2(x.sale), profit: r2(x.sale - x.cost) }));
  const withInv = rows.filter((x) => x.inv_type_id && (!typeId || x.inv_type_id === Number(typeId))).sort((a, b) => b.sale - a.sale);
  const without = rows.filter((x) => !x.inv_type_id);
  const avg = (k) => (without.length ? r2(without.reduce((s, x) => s + x[k], 0) / without.length) : 0);
  return {
    from, to, sale: r2(withInv.reduce((s, x) => s + x.sale, 0)), profit: r2(withInv.reduce((s, x) => s + x.profit, 0)),
    shops: withInv.map(({ cost, inv_type_id, ...x }) => x),
    average: { shops: without.length, sale: avg('sale'), profit: avg('profit') },
    with_average: { sale: withInv.length ? r2(withInv.reduce((s, x) => s + x.sale, 0) / withInv.length) : 0, profit: withInv.length ? r2(withInv.reduce((s, x) => s + x.profit, 0) / withInv.length) : 0 },
  };
}
