// Tasks a supervisor gives to the agents (2026-12-28), and the agents' marks at a shop.
import { getSetting, setSetting } from '../settings.js';
import { StockError } from './stock.js';
import { addPush, isSupervisor } from './push.js';
import { isAgent } from './sales.js';
import { madeAt } from './agentops.js';

const fail = (m) => { throw new StockError(m); };
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '') && !Number.isNaN(Date.parse(v));
const localDay = (ms = Date.now()) => new Date(ms + 5 * 3600e3).toISOString().slice(0, 10);
const dmy = (d) => d.split('-').reverse().join('.');

// ---------------------------------------------------------------- what is watched (the panel sets it)
export const SUP_PROBLEMS = { start: 'Ish boshlamagan agentlar', late: 'Buyurtma yetkazilmagan', far: 'Uzoqdan "Keldim" bosilgan', visit: "Uzoq vaqt borilmagan do'konlar", debt: "Qarzi oshgan do'konlar",
  data: "Ma'lumoti to'liq bo'lmagan do'konlar", task: "Muddati o'tgan vazifalar" };
export const SHOP_DATA = { phone: 'telefon', address: 'manzil', place: 'joylashuv', photo: 'rasm' };
const NUMS = { visit_days: [5, 1, 365, 'Necha kun borilmasa'], debt_max: [null, 0, 1e12, 'Umumiy qarz limiti'], far_m: [200, 20, 5000, 'Masofa'] };
export function supCfg(db) {
  let s = {}; try { s = JSON.parse(getSetting(db, 'sup_cfg') || '{}') ?? {}; } catch { s = {}; }
  const on = (o, saved) => Object.fromEntries(Object.keys(o).map((k) => [k, saved?.[k] ?? true]));
  return { far_on: !!s.far_on, ...Object.fromEntries(Object.entries(NUMS).map(([k, [d]]) => [k, s[k] ?? d])), problems: on(SUP_PROBLEMS, s.problems), data: on(SHOP_DATA, s.data) };
}
export function saveSupCfg(db, b) {
  const s = supCfg(db);
  if (b?.far_on !== undefined) s.far_on = !!b.far_on;
  for (const [k, [, min, max, label]] of Object.entries(NUMS)) if (b?.[k] !== undefined) {
    // no general debt limit: only the shops with a limit of their own are watched
    if (k === 'debt_max' && (b[k] === '' || b[k] === null)) { s[k] = null; continue; }
    const n = Number(b[k]);
    if (b[k] === '' || !Number.isFinite(n) || n < min || n > max || (k !== 'debt_max' && !Number.isInteger(n))) fail(`${label}: ${min} dan ${max} gacha son yozing`);
    s[k] = n;
  }
  for (const [g, all] of [['problems', SUP_PROBLEMS], ['data', SHOP_DATA]]) for (const k of Object.keys(all)) if (b?.[g]?.[k] !== undefined) s[g][k] = !!b[g][k];
  setSetting(db, 'sup_cfg', JSON.stringify(s));
  return supCfg(db);
}

// how much a shop may owe: its own limit first, else the general one of the panel; null: no limit
export const debtLimit = (own, cfg) => own ?? cfg.debt_max ?? null;

// ---------------------------------------------------------------- ready texts of tasks (the panel writes them, the supervisor picks one)
export function taskTemplates(db) { try { const l = JSON.parse(getSetting(db, 'sup_templates') || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } }
export function saveTaskTemplates(db, list) {
  if (!Array.isArray(list)) fail("Shablonlar ro'yxati noto'g'ri");
  const old = taskTemplates(db); let next = Math.max(0, ...old.map((x) => x.id)) + 1; const out = [];
  for (const x of list) {
    const text = String(x?.text ?? '').trim().slice(0, 500);
    if (!text || out.some((o) => o.text.toLowerCase() === text.toLowerCase())) continue;
    const id = old.some((o) => o.id === Number(x.id)) && !out.some((o) => o.id === Number(x.id)) ? Number(x.id) : next++;
    out.push({ id, text });
  }
  if (out.length > 100) fail("Shablonlar 100 tadan oshmasin");
  setSetting(db, 'sup_templates', JSON.stringify(out));
  return out;
}

// ---------------------------------------------------------------- tasks
const Q = `SELECT t.*, c.name AS shop, COALESCE(u.name, u.login) AS agent, COALESCE(b.name, t.created_by) AS by_name FROM sup_tasks t
  LEFT JOIN customers c ON c.id = t.customer_id JOIN users u ON u.id = t.agent_id LEFT JOIN users b ON b.id = t.created_by_id`;
const rowOf = (t, today = localDay()) => ({ id: t.id, agent_id: t.agent_id, agent: t.agent, customer_id: t.customer_id, shop: t.shop, text: t.text, due: t.due, created_at: t.created_at, by: t.by_name, by_id: t.created_by_id,
  done_at: t.done_at, note: t.done_note, cancelled_at: t.cancelled_at, state: t.status === 'open' && t.due < today ? 'late' : t.status });
export function listTasks(db, { agentId, byId, shopId, state, from, limit = 300 } = {}) {
  const w = []; const a = [];
  if (Number(agentId)) { w.push('t.agent_id = ?'); a.push(Number(agentId)); }
  if (Number(byId)) { w.push('t.created_by_id = ?'); a.push(Number(byId)); }
  if (Number(shopId)) { w.push('t.customer_id = ?'); a.push(Number(shopId)); }
  if (state === 'open') w.push("t.status = 'open'");
  else if (state === 'late') { w.push("t.status = 'open' AND t.due < ?"); a.push(localDay()); }
  else if (state === 'done') w.push("t.status = 'done'");
  else w.push("t.status <> 'cancelled'");
  if (from) { w.push('t.created_at >= ?'); a.push(from); }
  return db.prepare(`${Q} WHERE ${w.join(' AND ')} ORDER BY t.status = 'done', CASE WHEN t.status = 'done' THEN '' ELSE t.due END, t.done_at DESC, t.id DESC LIMIT ${Number(limit) || 300}`).all(...a).map((t) => rowOf(t));
}
export const taskOf = (db, id) => { const t = db.prepare(`${Q} WHERE t.id = ?`).get(Number(id)); return t ? rowOf(t) : null; };
export function addTask(db, b, me) {
  const uuid = String(b?.uuid ?? '').slice(0, 80) || null;
  const same = uuid ? db.prepare('SELECT id FROM sup_tasks WHERE uuid = ?').get(uuid) : null;
  if (same) return taskOf(db, same.id);
  const text = String(b?.text ?? '').trim().slice(0, 500);
  if (!text) fail('Vazifani yozing');
  const shop = Number(b?.customerId) ? db.prepare('SELECT id, name, agent_id FROM customers WHERE id = ?').get(Number(b.customerId)) : null;
  if (Number(b?.customerId) && !shop) fail("Do'kon topilmadi");
  const agentId = Number(b?.agentId);
  if (!agentId || !isAgent(db, agentId)) fail('Agentni tanlang');
  if (shop && shop.agent_id !== agentId) fail(`"${shop.name}" boshqa agentga biriktirilgan`);
  if (!isDay(b?.due)) fail('Muddatini tanlang');
  if (b.due < localDay()) fail("Muddat o'tgan kun bo'lmaydi");
  const id = Number(db.prepare('INSERT INTO sup_tasks (uuid, agent_id, customer_id, text, due, created_at, created_by_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(uuid, agentId, shop?.id ?? null, text, b.due, new Date().toISOString(), me.id, me.name ?? me.login).lastInsertRowid);
  addPush(db, agentId, { type: 'task_new', ref: `task-${id}`, vars: { vazifa: text, muddat: dmy(b.due), dokon: shop?.name ?? '' } });
  return taskOf(db, id);
}
export function doneTask(db, id, agentId, b) {
  const t = db.prepare('SELECT * FROM sup_tasks WHERE id = ?').get(Number(id));
  if (!t || t.agent_id !== agentId) fail('Vazifa topilmadi');
  if (t.status === 'cancelled') fail('Bu vazifa bekor qilingan');
  if (t.status === 'open') db.prepare("UPDATE sup_tasks SET status = 'done', done_at = ?, done_note = ? WHERE id = ?").run(new Date(madeAt(b?.at)).toISOString(), String(b?.note ?? '').trim().slice(0, 300) || null, t.id);
  const x = taskOf(db, t.id);
  // the answer goes to the supervisor who gave the task
  if (t.status === 'open' && t.created_by_id && isSupervisor(db, t.created_by_id)) addPush(db, t.created_by_id, { type: 'task_done', ref: `taskdone-${t.id}`, go: `task:${t.id}`, vars: { agent: x.agent, vazifa: x.text, javob: x.note ?? 'Bajarildi', dokon: x.shop ?? '' } });
  return x;
}
export function cancelTask(db, id, me) {
  const t = db.prepare('SELECT * FROM sup_tasks WHERE id = ?').get(Number(id));
  if (!t) fail('Vazifa topilmadi');
  if (t.created_by_id !== me.id && !me.leader) fail('Bu vazifani boshqa supervayzer bergan');
  if (t.status === 'done') fail('Vazifa bajarilgan');
  if (t.status === 'open') db.prepare("UPDATE sup_tasks SET status = 'cancelled', cancelled_at = ?, cancelled_by = ? WHERE id = ?").run(new Date().toISOString(), me.name ?? me.login, t.id);
  return taskOf(db, t.id);
}

// ---------------------------------------------------------------- "Keldim" / "Yakunlash"
const metres = (a, b, c, d) => { const r = Math.PI / 180; const x = (d - b) * r * Math.cos(((a + c) / 2) * r); const y = (c - a) * r; return Math.round(Math.sqrt(x * x + y * y) * 6371000); };
// The first moment stays; the place may come later (the phone finds it in a few seconds). Never a
// reason to refuse: a mark with no place, or far away, is still a mark.
export function saveMark(db, agentId, b, kind = 'start') {
  const shop = db.prepare('SELECT id, agent_id, lat, lng FROM customers WHERE id = ?').get(Number(b?.customerId));
  if (!shop || shop.agent_id !== agentId) fail("Bu do'kon sizga biriktirilmagan");
  const at = new Date(madeAt(b.at)).toISOString(); const day = isDay(b.day) && b.day <= localDay() ? b.day : localDay(Date.parse(at));
  const num = (v, m) => (v == null || v === '' || !Number.isFinite(Number(v)) || Math.abs(Number(v)) > m ? null : Number(v));
  let lat = num(b.lat, 90); let lng = num(b.lng, 180); if (lat == null || lng == null) { lat = null; lng = null; }
  const dist = lat != null && shop.lat != null && shop.lng != null ? metres(lat, lng, shop.lat, shop.lng) : null;
  db.prepare(`INSERT INTO visit_marks (agent_id, customer_id, day, kind, at, lat, lng, dist) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (agent_id, day, customer_id, kind) DO UPDATE SET dist = CASE WHEN lat IS NULL THEN excluded.dist ELSE dist END, lat = COALESCE(lat, excluded.lat), lng = COALESCE(lng, excluded.lng)`)
    .run(agentId, shop.id, day, kind, at, lat, lng, dist);
  return { ok: true };
}
