// Work sent from the agent's phone, often late (2026-12-18). The app keeps every action made
// without the internet and sends it later, so:
// - each request carries its own number (header X-Op-Id). A number already done is not done
//   again: the first answer is returned. This covers the requests with no uuid of their own,
//   too (a price, a shop's phone, accepting a load, cancelling);
// - an action the agent removes on the phone may have reached the server with its answer
//   lost. The app asks here first: done → it was sent, and is cancelled the ordinary way;
//   not done → its number is closed, so a late copy is refused;
// - an action belongs to the moment it was made (body.at), not to the moment it arrived.
import { StockError } from './stock.js';

const KEEP_DAYS = 90;
const LATE_DAYS = 3;
export const OPS_SCHEMA = `CREATE TABLE IF NOT EXISTS agent_ops (
  user_id INTEGER NOT NULL REFERENCES users(id),
  op_id TEXT NOT NULL,
  path TEXT,
  status TEXT NOT NULL,
  answer TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, op_id)
) WITHOUT ROWID;`;

const idOf = (v) => { const s = String(v ?? '').trim(); return /^[\w-]{8,80}$/.test(s) ? s : null; };
const find = (db, userId, id) => db.prepare('SELECT * FROM agent_ops WHERE user_id = ? AND op_id = ?').get(userId, id);

// When the action was made: never in the future, at most three days back.
export const madeAt = (at, now = Date.now()) => {
  const t = Date.parse(at ?? '');
  return Number.isNaN(t) ? now : Math.max(Math.min(t, now), now - LATE_DAYS * 864e5);
};

export function addAgentOps(app, db) {
  const running = new Set();
  // after the permission check of every changing request
  const before = async (req, reply) => {
    if (req.method === 'GET' || req.headers['x-op-id'] == null) return undefined;
    const id = idOf(req.headers['x-op-id']);
    if (!id) return reply.code(400).send({ error: "Amal raqami noto'g'ri" });
    const path = `${req.method} ${req.url.split('?')[0]}`;
    const old = find(db, req.me.id, id);
    if (old?.status === 'void') return reply.code(409).send({ error: 'Bu amal telefonda bekor qilingan', voided: true });
    if (old && old.path !== path) return reply.code(400).send({ error: 'Bu raqam boshqa amalda ishlatilgan' });
    if (old) { reply.header('X-Op-Again', '1'); return reply.send(JSON.parse(old.answer)); }
    const key = `${req.me.id}:${id}`;
    // the first copy is still being done: the phone tries again a little later
    if (running.has(key)) return reply.code(503).send({ error: 'Amal bajarilmoqda' });
    running.add(key);
    req.op = { id, key, path };
    return undefined;
  };
  app.addHook('preSerialization', async (req, reply, payload) => {
    if (req.op && reply.statusCode === 200) {
      db.prepare("INSERT OR IGNORE INTO agent_ops (user_id, op_id, path, status, answer) VALUES (?, ?, ?, 'done', ?)").run(req.me.id, req.op.id, req.op.path, JSON.stringify(payload ?? null));
      db.prepare("DELETE FROM agent_ops WHERE created_at < datetime('now', ?)").run(`-${KEEP_DAYS} days`);
    }
    return payload;
  });
  app.addHook('onResponse', async (req) => { if (req.op) running.delete(req.op.key); });
  // { done, answer }: it had arrived; { done: false }: it never will
  const voidOp = (userId, v) => {
    const id = idOf(v);
    if (!id) throw new StockError("Amal raqami noto'g'ri");
    if (running.has(`${userId}:${id}`)) return { busy: true };
    const old = find(db, userId, id);
    if (old?.status === 'done') return { done: true, answer: JSON.parse(old.answer) };
    if (!old) db.prepare("INSERT INTO agent_ops (user_id, op_id, status) VALUES (?, ?, 'void')").run(userId, id);
    return { done: false };
  };
  return { before, voidOp };
}
