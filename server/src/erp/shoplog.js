// The journal of shop data (2026-12-28): who opened a shop, who changed what in it, when, and
// from what to what — one list for the agents, the supervisors and the panel. Written by itself
// with every save; there is no way to change or remove a row. Sales, returns, payments and
// orders are not here (they have their own history).
export const SHOP_LOG_SCHEMA = `CREATE TABLE IF NOT EXISTS shop_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  user_id INTEGER,
  who TEXT NOT NULL,
  role TEXT NOT NULL,
  action TEXT NOT NULL,
  customer_id INTEGER NOT NULL,
  shop TEXT NOT NULL,
  agent_id INTEGER,
  agent TEXT,
  changes TEXT NOT NULL DEFAULT '[]',
  dup TEXT
);
CREATE INDEX IF NOT EXISTS idx_shop_log_at ON shop_log(at);
CREATE INDEX IF NOT EXISTS idx_shop_log_shop ON shop_log(customer_id);
CREATE INDEX IF NOT EXISTS idx_shop_log_user ON shop_log(user_id, at);`;

export const LOG_ROLES = { agent: 'Agent', supervisor: 'Supervayzer', panel: 'Panel' };
export const LOG_ACTIONS = { create: 'Yaratish', edit: 'Tahrirlash', delete: "O'chirish" };
const FIELDS = [['name', 'Nomi'], ['phone', 'Telefon'], ['owner', 'Egasi'], ['address', 'Manzil'], ['region', 'Hudud'], ['place', 'Joylashuv'], ['photo', 'Rasm'], ['type', "Do'kon turi"],
  ['agent', 'Agent'], ['code', 'Kod'], ['credit_limit', 'Qarz limiti'], ['note', 'Izoh'], ['state', 'Holati']];

const userName = (db, id) => (id ? db.prepare('SELECT COALESCE(name, login) n FROM users WHERE id = ?').get(id)?.n ?? null : null);
// the shop as the journal sees it
export function shopSnap(db, id) {
  const c = db.prepare('SELECT c.*, t.name AS type FROM customers c LEFT JOIN customer_types t ON t.id = c.type_id WHERE c.id = ?').get(id);
  if (!c) return null;
  return { id: c.id, name: c.name, phone: c.phone, owner: c.owner, address: c.address, region: c.region, photo: c.photo, type: c.type, code: c.code, credit_limit: c.credit_limit, note: c.note,
    place: c.lat != null && c.lng != null ? `${c.lat}, ${c.lng}` : null, agent_id: c.agent_id ?? null, agent: userName(db, c.agent_id),
    state: c.approval === 'waiting' ? 'Tasdiq kutmoqda' : c.approval === 'rejected' ? 'Rad etilgan' : c.active ? 'Faol' : 'Nofaol' };
}
// { id, name, role } of the one who saves; only an actor known ("user:login") → the panel
export function whoOf(db, who, actor) {
  if (who?.role) return { id: who.id ?? null, name: userName(db, who.id) ?? who.name ?? '—', role: who.role };
  const login = String(actor ?? '').replace(/^user:/, '');
  const u = login ? db.prepare('SELECT id, COALESCE(name, login) AS name FROM users WHERE login = ?').get(login) : null;
  return { id: u?.id ?? null, name: u?.name ?? (login || '—'), role: 'panel' };
}
// Inside the caller's transaction: before = shopSnap taken earlier (null: a new shop).
export function logShop(db, before, id, who, { dup = null, action = null } = {}) {
  const after = action === 'delete' ? null : shopSnap(db, id); const s = after ?? before;
  if (!s) return;
  const kind = action ?? (before ? 'edit' : 'create');
  const changes = kind === 'delete' ? [] : FIELDS.filter(([k]) => (kind === 'create' ? after[k] != null && after[k] !== '' && !(k === 'state' && after[k] === 'Faol') : (before[k] ?? null) !== (after[k] ?? null)))
    .map(([k, label]) => (k === 'photo'
      ? { f: k, label, old: before?.photo ? 'bor' : null, new: after.photo ? (before?.photo ? 'yangi rasm' : "qo'yildi") : null }
      : { f: k, label, old: before?.[k] ?? null, new: after[k] ?? null }));
  if (kind === 'edit' && !changes.length) return;
  db.prepare('INSERT INTO shop_log (at, user_id, who, role, action, customer_id, shop, agent_id, agent, changes, dup) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(new Date().toISOString(), who.id, who.name, who.role, kind, id, s.name, s.agent_id, s.agent, JSON.stringify(changes), dup);
}

const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
const rowOf = (r) => ({ ...r, changes: JSON.parse(r.changes), role_label: LOG_ROLES[r.role] ?? r.role, action_label: LOG_ACTIONS[r.action] ?? r.action });
export function listShopLog(db, { from, to, userId, role, action, shopId, agentId, q, limit = 100, offset = 0 } = {}) {
  const w = []; const a = [];
  if (isDay(from)) { w.push("date(at, '+5 hours') >= ?"); a.push(from); }
  if (isDay(to)) { w.push("date(at, '+5 hours') <= ?"); a.push(to); }
  if (Number(userId)) { w.push('user_id = ?'); a.push(Number(userId)); }
  if (LOG_ROLES[role]) { w.push('role = ?'); a.push(role); }
  if (LOG_ACTIONS[action]) { w.push('action = ?'); a.push(action); }
  if (Number(shopId)) { w.push('customer_id = ?'); a.push(Number(shopId)); }
  if (Number(agentId)) { w.push('agent_id = ?'); a.push(Number(agentId)); }
  if (q) { w.push('shop LIKE ?'); a.push(`%${String(q).trim()}%`); }
  const where = w.length ? `WHERE ${w.join(' AND ')}` : '';
  const n = Math.min(500, Math.max(1, Number(limit) || 100)); const o = Math.max(0, Number(offset) || 0);
  return { total: db.prepare(`SELECT COUNT(*) n FROM shop_log ${where}`).get(...a).n,
    rows: db.prepare(`SELECT * FROM shop_log ${where} ORDER BY id DESC LIMIT ${n} OFFSET ${o}`).all(...a).map(rowOf) };
}
export const logPeople = (db) => db.prepare('SELECT user_id AS id, MAX(who) AS name, role FROM shop_log WHERE user_id IS NOT NULL GROUP BY user_id, role ORDER BY name').all().map((r) => ({ ...r, role_label: LOG_ROLES[r.role] }));
