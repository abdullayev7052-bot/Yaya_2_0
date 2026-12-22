// Crates (savat): the company's crates the goods go to agents in. Only a count: no price,
// never in money, debts, stock value or the company balance.
// - a load carries the number of crates sent with it (required, 0 allowed); the agent
//   accepts goods and crates together, a rejected or cancelled load gives them back;
// - a return to the company carries the number of crates coming back (required, 0
//   allowed, crates alone too); the storekeeper accepts or rejects it all, typing nothing;
// - in the warehouse: new crates in, lost or broken crates written off (only there).
// An agent holds: crates of accepted loads − crates of accepted returns.
// The warehouse holds: in − out − crates of loads sent (waiting or accepted) + returned.
import { StockError } from './stock.js';

const fail = (m) => { throw new StockError(m); };
const n = (v) => Number(v) || 0;

// the number typed for a load or a return: required, a whole number, 0 allowed
export function crateCount(v) {
  if (v === undefined || v === null || String(v).trim() === '') fail("Savat sonini kiriting (savat bo'lmasa 0)");
  const x = Number(v);
  if (!Number.isInteger(x) || x < 0) fail("Savat soni — butun son, 0 yoki ko'p");
  if (x > 100000) fail("Savat soni juda katta");
  return x;
}

// Loads and returns that carry crates, each with its real state, read from its documents
// like the load and return pages do: sent (waiting), accepted, rejected, cancelled.
function stateOf(db, ids, stored) {
  if (stored === 'cancelled' || !ids.length) return stored;
  const st = ids.map((id) => db.prepare('SELECT status FROM docs WHERE id = ?').get(id)?.status);
  if (st.every((x) => x === 'posted')) return 'accepted';
  if (st.some((x) => x === 'rejected')) return 'rejected';
  if (st.some((x) => x === 'cancelled')) return 'cancelled';
  return 'sent';
}
function crateRows(db, agentId = null) {
  const pick = (table, kind) => db.prepare(`SELECT '${kind}' AS kind, t.id, t.number, t.agent_id, COALESCE(u.name, u.login) AS agent, t.crates AS qty, t.status, t.doc_ids,
      ${kind === 'load' ? "COALESCE(t.accepted_at, t.created_at)" : 'COALESCE(t.decided_at, t.created_at)'} AS at, ${kind === 'load' ? 't.created_by' : 'COALESCE(t.decided_by, t.created_by)'} AS by
    FROM ${table} t LEFT JOIN users u ON u.id = t.agent_id WHERE t.crates > 0 ${agentId ? 'AND t.agent_id = ?' : ''}`).all(...(agentId ? [agentId] : []))
    .map((r) => { let ids = []; try { ids = JSON.parse(r.doc_ids || '[]'); } catch { /* none */ } const { doc_ids: _, ...x } = r; return { ...x, status: stateOf(db, ids, r.status) }; });
  return [...pick('sales_loads', 'load'), ...pick('sales_evenings', 'return')];
}
const sum = (rows, kind, status) => rows.filter((r) => r.kind === kind && status.includes(r.status)).reduce((a, r) => a + r.qty, 0);

// An agent holds the crates of accepted loads less those of accepted returns.
// Crates the agent wrote off (agentwo.js) are no longer theirs, nor the company's.
const writtenOff = (db, agentId) => { try { return db.prepare("SELECT COALESCE(SUM(crates), 0) c FROM agent_writeoffs WHERE agent_id = ? AND status = 'done'").get(Number(agentId)).c; } catch { return 0; } };
export const agentCrates = (db, agentId) => { const r = crateRows(db, Number(agentId)); return sum(r, 'load', ['accepted']) - sum(r, 'return', ['accepted']) - writtenOff(db, agentId); };

// The crate section: the company's total, the warehouse, on the way, every agent.
export function crateSummary(db) {
  const rows = crateRows(db);
  const moves = n(db.prepare("SELECT COALESCE(SUM(CASE WHEN kind = 'in' THEN qty ELSE -qty END), 0) c FROM crate_moves").get().c);
  const toAgents = sum(rows, 'load', ['sent']);
  // a load's crates leave the warehouse when it is sent; a return's come in when accepted
  const warehouse = moves - toAgents - sum(rows, 'load', ['accepted']) + sum(rows, 'return', ['accepted']);
  const agents = [...new Set(rows.map((r) => r.agent_id))].map((id) => {
    const mine = rows.filter((r) => r.agent_id === id);
    return { id, name: mine[0].agent, crates: sum(mine, 'load', ['accepted']) - sum(mine, 'return', ['accepted']) - writtenOff(db, id),
      coming: sum(mine, 'load', ['sent']), returning: sum(mine, 'return', ['sent']) };
  }).filter((a) => a.crates || a.coming || a.returning).sort((x, y) => String(x.name).localeCompare(String(y.name)));
  const atAgents = agents.reduce((a, x) => a + x.crates, 0);
  return { warehouse, to_agents: toAgents, at_agents: atAgents, total: warehouse + toAgents + atAgents, agents };
}
const warehouseCrates = (db) => crateSummary(db).warehouse;

// Every move, newest first; with agentId only that agent's (their loads and returns).
export function crateHistory(db, { agentId = null, limit = 300 } = {}) {
  const a = agentId ? Number(agentId) : null;
  const rows = [...crateRows(db, a),
    ...(a ? [] : db.prepare("SELECT kind, id, NULL AS number, NULL AS agent_id, NULL AS agent, qty, 'done' AS status, at, by, note FROM crate_moves").all())];
  return rows.sort((x, y) => String(y.at).localeCompare(String(x.at)) || y.id - x.id).slice(0, limit);
}

// New crates into the warehouse, or lost / broken ones written off from it (with a reason).
export function crateMove(db, b, actor) {
  const kind = b?.kind === 'out' ? 'out' : b?.kind === 'in' ? 'in' : fail("Turi: kirim yoki hisobdan chiqarish");
  const qty = crateCount(b?.qty);
  if (!qty) fail('Sonini kiriting');
  const note = String(b?.note ?? '').trim().slice(0, 300);
  if (kind === 'out' && !note) fail('Hisobdan chiqarish sababini yozing');
  if (kind === 'out' && qty > warehouseCrates(db)) fail(`Omborda ${warehouseCrates(db)} ta savat bor`);
  const at = new Date().toISOString().slice(0, 19).replace('T', ' ');
  db.prepare('INSERT INTO crate_moves (kind, qty, note, at, by) VALUES (?, ?, ?, ?, ?)').run(kind, qty, note || null, at, actor ?? null);
  return crateSummary(db);
}
