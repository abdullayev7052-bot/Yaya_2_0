// Push xabarlar of the Yaya Agent app (2026-12-22). Every message is a row of agent_push: the
// phone gets it by its own request (/my/sync, every half a minute while open, ~15 minutes in the
// background) and, once Firebase is connected (FCM_SERVICE_ACCOUNT), at once through Google.
// The leader turns each kind on or off and changes its words and its time in the panel
// (Agent → Push xabarlar); the app only shows what comes, so none of it needs a new build.
// Kinds are found by looking at the data every minute (runPush), each one once (ref).
import { createHash, createSign } from 'node:crypto';
import { getSetting, setSetting } from '../settings.js';
import { agentIds } from './sales.js';
import { eveningSheet } from './evening.js';
import { localDay } from './loads.js';
import { StockError } from './stock.js';
import { permsOf } from '../permissions.js';

const som = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const hm = (ms = Date.now()) => new Date(ms + 5 * 3600e3).toISOString().slice(11, 16);
// a message of an hour goes in the two hours after it, never later (a server started in the
// evening does not send the morning's reminder)
const mins = (x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5));
const inTime = (clock, at) => { const d = mins(clock) - mins(at); return d >= 0 && d < 120; };
const fail = (msg) => { throw new StockError(msg); };

// key, what the panel calls it, when it is sent, its words; {..} are filled in. at: the hour of a
// timed kind, minutes: how long to wait. go: the app's screen opened by a tap. to: 'supervisor' —
// a kind of the supervisors (agent_push.agent_id is any user's id); the others are the agents'.
export const PUSH_TYPES = [
  { key: 'load_sent', name: 'Yangi yuklama', when: "Ombor agentga yuklama jo'natganda", title: 'Yangi yuklama', text: "Sizga yangi yuklama jo'natildi. Iltimos mahsulotni tekshirib qabul qiling", vars: ['raqam', 'summa'], go: 'load' },
  { key: 'return_ok', name: 'Qaytarish qabul qilindi', when: 'Ombor agentning omborga qaytarishini qabul qilganda', title: 'Qaytarish', text: 'Qaytarish qabul qilindi', vars: ['raqam'], go: 'back' },
  { key: 'cash_ok', name: "To'lov qabul qilindi", when: 'Agent topshirgan naqd pul kassaga qabul qilinganda', title: "To'lov", text: "To'lov qabul qilindi", vars: ['summa'], go: 'cash' },
  { key: 'expense_ok', name: 'Xarajat qabul qilindi', when: 'Agentning xarajati qabul qilinganda', title: 'Xarajat', text: 'Xarajat qabul qilindi', vars: ['summa', 'turi'], go: 'expense' },
  { key: 'noncash_ok', name: "Onlayn to'lov qabul qilindi", when: "Do'kondan olingan karta yoki bank to'lovini rahbar tasdiqlaganda", title: "Onlayn to'lov", text: "Do'kondan qilingan onlayn to'lov qabul qilindi", vars: ['dokon', 'summa'], go: 'shops' },
  { key: 'login_other', name: 'Boshqa qurilmadan kirish', when: "Agent hisobiga boshqa qurilmadan kirilganda (oldingi qurilmaga boradi)", title: 'Hisobingizga kirildi', text: "Profilingizga boshqa qurilmadan kirish amalga oshirildi, iltimos agar bu siz bo'lmasangiz adminga murojaat qiling", vars: ['qurilma'], go: null },
  { key: 'route_tomorrow', name: 'Ertangi marshrut', when: "Ertaga kamida bitta buyurtma bo'lsa (tasdiqlangan yoki yo'q), bir kun oldin belgilangan soatda", title: 'Ertangi marshrut', text: "Ertaga {N} ta do'kon uchun rejalashtirilgan tashrif bor. Iltimos do'konlarni va omborni ogohlantiring", vars: ['N'], at: '22:00', go: 'route' },
  { key: 'orders_confirmed', name: 'Buyurtmalar tasdiqlandi', when: 'Agentning bir kunlik barcha buyurtmalari tasdiqlanganda', title: 'Buyurtmalar tasdiqlandi', text: "Bugungi barcha buyurtmalaringiz tasdiqlandi, o'zgarishlarni ko'rish uchun \"Buyurtmalar\" bo'limiga kiring", vars: ['sana', 'N'], go: 'route' },
  { key: 'no_load', name: "Yuklama jo'natilmadi", when: "Marshrut kuni (bugunga buyurtma bor) belgilangan soatgacha ombor yuklama jo'natmasa", title: 'Yuklama yo\'q', text: "Bugungi ishni boshlash uchun, iltimos omborchidan yuklama jo'natishini eslating", vars: [], at: '11:00', go: 'home' },
  { key: 'car_left', name: 'Mashinada qoldiq', when: "Belgilangan soatda mashinada qoldiq bo'lsa va omborga qaytarish yuborilmagan bo'lsa", title: 'Mashinada qoldiq', text: "Mashinangizda omborga qaytarilmagan mahsulotlar bor. Iltimos Omborga qaytarish amalini qiling", vars: [], at: '23:00', go: 'back' },
  { key: 'load_wait', name: 'Yuklama qabul qilinmadi', when: "Ombor yuklama jo'natganidan keyin belgilangan vaqt ichida agent qabul qilmasa", title: 'Yuklama kutmoqda', text: 'Iltimos Yuklamani qabul qiling', vars: ['raqam'], minutes: 60, go: 'load' },
  { key: 'task_new', name: 'Yangi vazifa', when: 'Supervayzer agentga vazifa berganda', title: 'Yangi vazifa', text: '{vazifa} (muddati {muddat})', vars: ['vazifa', 'muddat', 'dokon'], go: 'tasks' },
  { key: 'task_done', to: 'supervisor', name: 'Vazifa bajarildi', when: 'Agent supervayzer bergan vazifani bajarildi deb belgilaganda (vazifani bergan supervayzerga boradi)', title: 'Vazifa bajarildi', text: '{agent}: {vazifa}. Javobi: {javob}', vars: ['agent', 'vazifa', 'javob', 'dokon'], go: 'tasks' },
  { key: 'inv_ok', to: 'supervisor', name: 'Inventar tasdiqlandi', when: "Rahbar supervayzer so'ragan inventarni tasdiqlaganda (so'ragan supervayzerga boradi)", title: 'Inventar tasdiqlandi', text: '{dokon}: {inventar} {amal}', vars: ['dokon', 'inventar', 'amal'], go: 'shops' },
  { key: 'inv_no', to: 'supervisor', name: 'Inventar rad etildi', when: "Rahbar supervayzer so'ragan inventarni rad etganda", title: 'Inventar rad etildi', text: '{dokon}: {inventar} {amal}. Sababi: {sabab}', vars: ['dokon', 'inventar', 'amal', 'sabab'], go: 'shops' },
  // the answers the app showed before (2026-12-18), kept
  { key: 'return_no', name: 'Qaytarish rad etildi', when: 'Ombor qaytarishni rad etganda', title: 'Qaytarish rad etildi', text: 'Ombor qaytarishni rad etdi: {sabab}', vars: ['raqam', 'sabab'], go: 'back' },
  { key: 'cash_no', name: 'Pul qabul qilinmadi', when: 'Topshirilgan naqd pul rad etilganda', title: 'Pul qabul qilinmadi', text: '{summa} so\'m qabul qilinmadi: {sabab}', vars: ['summa', 'sabab'], go: 'cash' },
  { key: 'expense_no', name: 'Xarajat rad etildi', when: 'Agentning xarajati rad etilganda', title: 'Xarajat rad etildi', text: '{turi}, {summa} so\'m: {sabab}', vars: ['summa', 'turi', 'sabab'], go: 'expense' },
  { key: 'noncash_no', name: "Onlayn to'lov rad etildi", when: "Do'kondan olingan karta yoki bank to'lovi rad etilganda (do'kon qarzi o'zgarmaydi)", title: "Onlayn to'lov rad etildi", text: "{dokon}: {summa} so'm onlayn to'lov qabul qilinmadi: {sabab}", vars: ['dokon', 'summa', 'sabab'], go: 'shops' },
  { key: 'shop_ok', name: "Do'kon tasdiqlandi", when: "Agent qo'shgan yangi do'kon tasdiqlanganda", title: "Do'kon tasdiqlandi", text: '{dokon}', vars: ['dokon'], go: 'shops' },
  { key: 'shop_no', name: "Do'kon tasdiqlanmadi", when: "Agent qo'shgan yangi do'kon rad etilganda", title: "Do'kon tasdiqlanmadi", text: '{dokon}: {sabab}', vars: ['dokon', 'sabab'], go: 'shops' },
];
export const isSupervisor = (db, id) => { const u = db.prepare('SELECT active FROM users WHERE id = ?').get(id); const p = u?.active ? permsOf(db, id) : null; return !!p?.has('sales.supervisor') && !p.has('sales.agent'); };
const supervisorIds = (db) => db.prepare('SELECT id FROM users WHERE active = 1').all().map((u) => u.id).filter((id) => isSupervisor(db, id));
const TYPE = Object.fromEntries(PUSH_TYPES.map((t) => [t.key, t]));

// the leader's changes over the defaults
export function pushConfig(db) {
  let saved = {};
  try { saved = JSON.parse(getSetting(db, 'push_cfg') || '{}') ?? {}; } catch { saved = {}; }
  return PUSH_TYPES.map((t) => {
    const s = saved[t.key] ?? {};
    return { ...t, on: s.on ?? true, title: s.title ?? t.title, text: s.text ?? t.text, at: t.at ? (s.at ?? t.at) : undefined, minutes: t.minutes ? (s.minutes ?? t.minutes) : undefined,
      def: { title: t.title, text: t.text, at: t.at, minutes: t.minutes } };
  });
}
export function savePushConfig(db, key, b) {
  const t = TYPE[key]; if (!t) fail('Bunday xabar turi yo\'q');
  let saved = {};
  try { saved = JSON.parse(getSetting(db, 'push_cfg') || '{}') ?? {}; } catch { saved = {}; }
  const s = { ...(saved[key] ?? {}) };
  if (b.on !== undefined) s.on = !!b.on;
  if (b.title !== undefined) { const v = String(b.title).trim(); if (!v) fail('Sarlavhani yozing'); s.title = v.slice(0, 80); }
  if (b.text !== undefined) { const v = String(b.text).trim(); if (!v) fail('Matnni yozing'); s.text = v.slice(0, 400); }
  if (t.at && b.at !== undefined) { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.at))) fail('Soatni SS:DD ko\'rinishida yozing, masalan 22:00'); s.at = String(b.at); }
  if (t.minutes && b.minutes !== undefined) { const m = Math.round(Number(b.minutes)); if (!(m >= 5 && m <= 24 * 60)) fail('Daqiqa 5 dan 1440 gacha'); s.minutes = m; }
  if (b.reset) delete saved[key]; else saved[key] = s;
  setSetting(db, 'push_cfg', JSON.stringify(saved));
  return pushConfig(db).find((x) => x.key === key);
}
const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : String(vars[k])));

// ---------------------------------------------------------------- the messages
// One message to one agent. ref makes it once only; skipDevice: the phone that caused it.
export function addPush(db, agentId, { type, title, text, go = null, ref, skipDevice = null, vars = {} }) {
  let t = null;
  if (type && type !== 'news') { t = pushConfig(db).find((x) => x.key === type); if (!t?.on) return null; }
  const row = { title: fill(title ?? t.title, vars).slice(0, 120), text: fill(text ?? t.text, vars).slice(0, 600), go: go ?? t?.go ?? null };
  const r = db.prepare('INSERT OR IGNORE INTO agent_push (agent_id, type, title, text, go, ref, skip_device, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(agentId, type ?? 'news', row.title, row.text, row.go, ref ?? `${type}-${Date.now()}-${Math.random()}`, skipDevice, new Date().toISOString());
  if (!r.changes) return null;
  const id = Number(r.lastInsertRowid);
  sendFcm(db, id).catch(() => {});
  return id;
}
// what the phone keeps: the latest not cleared (the bell), newest first
export function agentPushList(db, agentId, deviceId) {
  return db.prepare(`SELECT id, type, title, text, go, at, read_at, fcm_at FROM agent_push WHERE agent_id = ? AND cleared_at IS NULL AND (skip_device IS NULL OR skip_device IS NOT ?)
    ORDER BY id DESC LIMIT 100`).all(agentId, deviceId ?? null).map(({ fcm_at: f, ...r }) => ({ ...r, read: !!r.read_at, fcm: !!f, channel: pushChannel(db, r.type) }));
}
export function readPush(db, agentId, ids) {
  const now = new Date().toISOString();
  if (Array.isArray(ids) && ids.length) { const up = db.prepare('UPDATE agent_push SET read_at = COALESCE(read_at, ?) WHERE agent_id = ? AND id = ?'); for (const id of ids.slice(0, 200)) up.run(now, agentId, Number(id)); }
  else db.prepare('UPDATE agent_push SET read_at = COALESCE(read_at, ?) WHERE agent_id = ?').run(now, agentId);
  return { ok: true };
}
// "Hammasini o'qidim": the bell is empty again
export function clearPush(db, agentId) {
  const now = new Date().toISOString();
  db.prepare('UPDATE agent_push SET read_at = COALESCE(read_at, ?), cleared_at = ? WHERE agent_id = ? AND cleared_at IS NULL').run(now, now, agentId);
  return { ok: true };
}

// ---------------------------------------------------------------- the leader's own messages
// To all agents or the chosen ones: now, at a moment (once) or every day at an hour.
export function listBroadcasts(db) {
  return db.prepare('SELECT * FROM push_broadcasts ORDER BY id DESC LIMIT 100').all().map((b) => ({ ...b, agents: b.agents ? JSON.parse(b.agents) : null, active: !!b.active, supervisors: b.audience === 'supervisor' }));
}
export function saveBroadcast(db, b, actor) {
  const title = String(b?.title ?? '').trim().slice(0, 80); const text = String(b?.text ?? '').trim().slice(0, 600);
  if (!title) fail('Sarlavhani yozing'); if (!text) fail('Matnni yozing');
  const sup = b.to === 'supervisor';
  const agents = !sup && Array.isArray(b.agents) && b.agents.length ? b.agents.map(Number).filter((x) => agentIds(db).includes(x)) : null;
  if (!sup && Array.isArray(b.agents) && b.agents.length && !agents.length) fail('Agent tanlanmagan');
  const repeat = b.repeat === 'daily' ? 'daily' : 'once';
  let sendAt = null; let at = null;
  if (repeat === 'daily') { at = String(b.at ?? ''); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) fail('Soatni SS:DD ko\'rinishida yozing'); }
  else if (b.sendAt) { const t = Date.parse(b.sendAt); if (!Number.isFinite(t)) fail('Vaqt noto\'g\'ri'); sendAt = new Date(t).toISOString(); }
  const id = Number(db.prepare(`INSERT INTO push_broadcasts (title, text, agents, audience, repeat, at, send_at, active, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`)
    .run(title, text, agents ? JSON.stringify(agents) : null, sup ? 'supervisor' : null, repeat, at, sendAt, actor, new Date().toISOString()).lastInsertRowid);
  if (repeat === 'once' && (!sendAt || Date.parse(sendAt) <= Date.now())) sendBroadcast(db, id);
  return listBroadcasts(db).find((x) => x.id === id);
}
export function stopBroadcast(db, id) {
  db.prepare('UPDATE push_broadcasts SET active = 0 WHERE id = ?').run(id);
  return { ok: true };
}
function sendBroadcast(db, id, day = null) {
  const b = db.prepare('SELECT * FROM push_broadcasts WHERE id = ?').get(id);
  if (!b) return 0;
  const to = b.audience === 'supervisor' ? supervisorIds(db) : b.agents ? JSON.parse(b.agents) : agentIds(db);
  let n = 0;
  for (const a of to) if (addPush(db, a, { type: 'news', title: b.title, text: b.text, ref: `b${b.id}-${day ?? 'once'}` })) n += 1;
  db.prepare('UPDATE push_broadcasts SET sent_at = ?, sent = sent + ? WHERE id = ?').run(new Date().toISOString(), n, id);
  return n;
}

// ---------------------------------------------------------------- finding them, every minute
const since = (db) => {
  let s = getSetting(db, 'push_since');
  if (!s) { s = new Date().toISOString(); setSetting(db, 'push_since', s); }
  return s;
};
export function runPush(db) {
  try { scan(db); } catch (e) { console.error('push:', e.message); }
}
export function scan(db, now = Date.now()) {
  const from = since(db); const today = localDay(now); const clock = hm(now); const cfg = Object.fromEntries(pushConfig(db).map((t) => [t.key, t]));
  const after = (col) => `julianday(${col}) >= julianday(@from)`;
  const each = (sql, fn) => { for (const r of db.prepare(sql).all({ from })) fn(r); };
  each(`SELECT id, agent_id, number, doc_ids FROM sales_loads WHERE status = 'sent' AND ${after('created_at')}`, (r) => addPush(db, r.agent_id, { type: 'load_sent', ref: `load-${r.id}`, vars: { raqam: r.number } }));
  // a load still waiting: also one sent before push began (two days at most)
  each(`SELECT id, agent_id, number FROM sales_loads WHERE status = 'sent' AND julianday(created_at) >= julianday('now') - 2 AND julianday(created_at) <= julianday('now') - ${Number(cfg.load_wait.minutes) || 60} / 1440.0`,
    (r) => addPush(db, r.agent_id, { type: 'load_wait', ref: `loadwait-${r.id}`, vars: { raqam: r.number } }));
  each(`SELECT id, agent_id, number, status, reject_reason FROM sales_evenings WHERE status IN ('accepted', 'rejected') AND ${after('decided_at')}`,
    (r) => addPush(db, r.agent_id, { type: r.status === 'accepted' ? 'return_ok' : 'return_no', ref: `ret-${r.id}-${r.status}`, vars: { raqam: r.number, sabab: r.reject_reason ?? '' } }));
  each(`SELECT id, agent_id, amount, status, reject_reason FROM sales_handovers WHERE status IN ('accepted', 'rejected') AND ${after('decided_at')}`,
    (r) => addPush(db, r.agent_id, { type: r.status === 'accepted' ? 'cash_ok' : 'cash_no', ref: `cash-${r.id}-${r.status}`, vars: { summa: som(r.amount), sabab: r.reject_reason ?? '' } }));
  each(`SELECT e.id, e.agent_id, e.amount, e.status, e.reject_reason, t.name type FROM agent_expenses e LEFT JOIN cash_types t ON t.id = e.type_id WHERE e.status IN ('accepted', 'rejected') AND ${after('e.decided_at')}`,
    (r) => addPush(db, r.agent_id, { type: r.status === 'accepted' ? 'expense_ok' : 'expense_no', ref: `exp-${r.id}-${r.status}`, vars: { summa: som(r.amount), turi: r.type ?? '', sabab: r.reject_reason ?? '' } }));
  each(`SELECT n.id, n.agent_id, n.card + n.bank sum, n.status, n.reject_reason, c.name shop FROM shop_noncash n JOIN customers c ON c.id = n.customer_id WHERE n.status IN ('accepted', 'rejected') AND ${after('n.decided_at')}`,
    (r) => addPush(db, r.agent_id, { type: r.status === 'accepted' ? 'noncash_ok' : 'noncash_no', ref: `nc-${r.id}-${r.status}`, vars: { summa: som(r.sum), dokon: r.shop, sabab: r.reject_reason ?? '' } }));
  each(`SELECT id, agent_id, name, approval, approval_note FROM customers WHERE agent_id IS NOT NULL AND approval_at IS NOT NULL AND ${after('approval_at')} AND (approval IS NULL OR approval = 'rejected')`,
    (r) => addPush(db, r.agent_id, { type: r.approval ? 'shop_no' : 'shop_ok', ref: `shop-${r.id}-${r.approval ?? 'ok'}`, vars: { dokon: r.name, sabab: r.approval_note ?? '' } }));
  each(`SELECT r.id, r.agent_id, r.kind, r.status, r.reject_reason, c.name shop, t.name type FROM inv_requests r JOIN customers c ON c.id = r.customer_id LEFT JOIN inv_types t ON t.id = r.type_id
    WHERE r.agent_id IS NOT NULL AND r.status IN ('approved', 'rejected') AND ${after('r.decided_at')}`, (r) => { if (isSupervisor(db, r.agent_id)) addPush(db, r.agent_id, { type: r.status === 'approved' ? 'inv_ok' : 'inv_no', ref: `inv-${r.id}-${r.status}`,
    vars: { dokon: r.shop, inventar: r.type ?? '', amal: r.kind === 'put' ? "qo'yish" : 'yechib olish', sabab: r.reject_reason ?? '' } }); });
  // a day whose orders are all confirmed now (the last one after the start of push)
  each(`SELECT agent_id, delivery_date day, COUNT(DISTINCT customer_id) n FROM sales_orders WHERE status <> 'cancelled' AND agent_id IS NOT NULL AND delivery_date >= '${today}'
    GROUP BY agent_id, delivery_date HAVING SUM(confirmed_at IS NULL) = 0 AND julianday(MAX(confirmed_at)) >= julianday(@from)`,
  (r) => addPush(db, r.agent_id, { type: 'orders_confirmed', ref: `ord-${r.day}`, vars: { sana: r.day, N: r.n } }));
  // timed ones: once a day, from their hour to the end of the day
  const due = (k) => cfg[k].on && inTime(clock, cfg[k].at) && Date.parse(from) <= now;
  if (due('route_tomorrow')) {
    each(`SELECT agent_id, COUNT(DISTINCT customer_id) n FROM sales_orders WHERE status <> 'cancelled' AND agent_id IS NOT NULL AND delivery_date = '${addDays(today, 1)}' GROUP BY agent_id`,
      (r) => addPush(db, r.agent_id, { type: 'route_tomorrow', ref: `rt-${today}`, vars: { N: r.n } }));
  }
  if (due('no_load')) {
    each(`SELECT DISTINCT o.agent_id FROM sales_orders o WHERE o.status <> 'cancelled' AND o.agent_id IS NOT NULL AND o.delivery_date = '${today}'
      AND NOT EXISTS (SELECT 1 FROM sales_loads l WHERE l.agent_id = o.agent_id AND l.day = '${today}' AND l.status <> 'rejected')`, (r) => addPush(db, r.agent_id, { type: 'no_load', ref: `nl-${today}` }));
  }
  if (due('car_left')) {
    for (const a of agentIds(db)) {
      if (db.prepare("SELECT 1 FROM agent_push WHERE agent_id = ? AND ref = ?").get(a, `cl-${today}`)) continue;
      if (db.prepare("SELECT 1 FROM sales_evenings WHERE agent_id = ? AND status = 'sent'").get(a)) continue;
      if (!db.prepare('SELECT 1 FROM vehicles WHERE agent_id = ? AND active = 1').get(a)) continue;
      let left = false;
      try { const e = eveningSheet(db, { agentId: a, day: today }); left = (e.clean ?? []).some((x) => Number(x.free) > 0.0005) || (e.expired ?? []).some((x) => Number(x.qty) > 0.0005); } catch { left = false; }
      if (left) addPush(db, a, { type: 'car_left', ref: `cl-${today}` });
    }
  }
  // the leader's planned messages
  for (const b of db.prepare('SELECT id, repeat, at, send_at, created_at FROM push_broadcasts WHERE active = 1').all()) {
    // every day from its hour; made after today's hour — from tomorrow
    const made = Date.parse(b.created_at);
    if (b.repeat === 'daily' && inTime(clock, b.at) && !(localDay(made) === today && hm(made) > b.at)) sendBroadcast(db, b.id, today);
    if (b.repeat === 'once' && b.send_at && Date.parse(b.send_at) <= now && !db.prepare('SELECT sent_at FROM push_broadcasts WHERE id = ?').get(b.id).sent_at) sendBroadcast(db, b.id);
  }
}
// sign-in (auth.js): another device than the agent's last one → a message to the others
export function pushOnLogin(db, user, deviceId, label) {
  try {
    if (!user?.perms?.has?.('sales.agent')) return;
    const key = `push_dev_${user.id}`; const last = getSetting(db, key);
    setSetting(db, key, deviceId);
    if (last && last !== deviceId) addPush(db, user.id, { type: 'login_other', ref: `login-${user.id}-${Date.now()}`, skipDevice: deviceId, vars: { qurilma: label ?? '' } });
  } catch (e) { console.error('push login:', e.message); }
}

// what went out lately (the panel)
export function pushLog(db, { agentId, limit = 200 } = {}) {
  return db.prepare(`SELECT p.id, p.agent_id, COALESCE(u.name, u.login) agent, p.type, p.title, p.text, p.at, p.read_at, p.cleared_at, p.fcm_at FROM agent_push p
    LEFT JOIN users u ON u.id = p.agent_id ${agentId ? 'WHERE p.agent_id = ?' : ''} ORDER BY p.id DESC LIMIT ${Math.min(500, Number(limit) || 200)}`).all(...(agentId ? [Number(agentId)] : []));
}

// ---------------------------------------------------------------- the sounds
// One general sound and, if the leader wants, an own one for any kind ('news': the leader's own
// messages). A kind with no own sound plays the general one; none at all: the phone's own sound.
// Android: a channel per sound ("yaya-<hash>"), since a channel's sound never changes.
const soundKinds = () => [...PUSH_TYPES.map((t) => t.key), 'news'];
const kindOf = (type) => { const t = String(type ?? ''); if (t && !soundKinds().includes(t)) fail("Xabar turi noto'g'ri"); return t; };
const fileKey = (t) => (t ? `push_sound:${t}` : 'push_sound');
const setKey = (k, t) => (t ? `${k}:${t}` : k);
export function pushSound(db, type = '') {
  const t = kindOf(type);
  const f = db.prepare('SELECT mime, length(data) size, updated_at FROM files WHERE key = ?').get(fileKey(t));
  return f ? { type: t, v: getSetting(db, setKey('push_sound_v', t)), mime: f.mime, size: f.size, name: getSetting(db, setKey('push_sound_name', t)), at: f.updated_at } : null;
}
// every sound there is: '' (general) and the kinds that have their own
export function pushSounds(db) {
  return ['', ...soundKinds()].map((t) => pushSound(db, t)).filter(Boolean);
}
export const pushSoundFile = (db, type = '') => db.prepare('SELECT mime, data FROM files WHERE key = ?').get(fileKey(kindOf(type)));
export function savePushSound(db, buf, name, type = '') {
  const t = kindOf(type);
  if (!buf?.length) fail('Fayl bo\'sh');
  if (buf.length > 1024 * 1024) fail('Tovush fayli 1 MB dan kichik bo\'lsin (bildirishnoma tovushi bir necha soniya)');
  const head = buf.subarray(0, 4).toString('latin1');
  const mp3 = head.startsWith('ID3') || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
  if (!mp3) fail('Faqat mp3 fayl');
  db.prepare(`INSERT INTO files (key, mime, data, updated_at) VALUES (?, 'audio/mpeg', ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at`).run(fileKey(t), buf);
  setSetting(db, setKey('push_sound_v', t), createHash('sha256').update(buf).digest('hex').slice(0, 10));
  setSetting(db, setKey('push_sound_name', t), String(name ?? 'tovush.mp3').slice(0, 120));
  return pushSound(db, t);
}
export function dropPushSound(db, type = '') {
  const t = kindOf(type);
  db.prepare('DELETE FROM files WHERE key = ?').run(fileKey(t));
  setSetting(db, setKey('push_sound_v', t), null); setSetting(db, setKey('push_sound_name', t), null);
  return { ok: true };
}
// the sound a kind plays: its own, else the general one, else none
export function soundOf(db, type) {
  const t = type && soundKinds().includes(type) ? type : '';
  return (t && getSetting(db, setKey('push_sound_v', t)) ? t : getSetting(db, 'push_sound_v') ? '' : null);
}
export const pushChannel = (db, type = '') => { const s = soundOf(db, type); const v = s == null ? null : getSetting(db, setKey('push_sound_v', s)); return v ? `yaya-${v}` : 'news'; };
// what the phone needs: every channel with the sound to download for it
export function pushChannels(db) {
  const out = new Map();
  for (const s of pushSounds(db)) if (s.v && !out.has(`yaya-${s.v}`)) out.set(`yaya-${s.v}`, { channel: `yaya-${s.v}`, type: s.type, name: s.name });
  return [...out.values()];
}

// ---------------------------------------------------------------- Firebase (FCM HTTP v1)
export function savePushToken(db, userId, deviceId, token) {
  const t = String(token ?? '').trim();
  if (!t || t.length > 400) fail('Token noto\'g\'ri');
  db.prepare(`INSERT INTO push_tokens (user_id, device_id, token, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id, device_id = excluded.device_id, updated_at = excluded.updated_at`).run(userId, deviceId ?? null, t, new Date().toISOString());
  return { ok: true, fcm: !!account() };
}
export const dropPushTokens = (db, userId, deviceId) => db.prepare('DELETE FROM push_tokens WHERE user_id = ? AND device_id IS ?').run(userId, deviceId ?? null);
let acc; let accSrc;
function account() {
  const src = process.env.FCM_SERVICE_ACCOUNT ?? '';
  if (src === accSrc) return acc;
  accSrc = src; acc = null;
  if (!src.trim()) return null;
  try { const j = JSON.parse(src.trim().startsWith('{') ? src : Buffer.from(src, 'base64').toString('utf8')); if (j.client_email && j.private_key && j.project_id) acc = j; } catch { acc = null; }
  if (!acc) console.error('push: FCM_SERVICE_ACCOUNT o\'qilmadi');
  return acc;
}
export const fcmState = () => { const a = account(); return a ? { on: true, project: a.project_id } : { on: false }; };
const tokensOf = (db, agentId, skip) => db.prepare('SELECT token FROM push_tokens WHERE user_id = ? AND (device_id IS NULL OR device_id IS NOT ?)').all(agentId, skip ?? null).map((r) => r.token);
let bearer = null;
async function accessToken(a) {
  if (bearer && bearer.until > Date.now() + 60e3 && bearer.who === a.client_email) return bearer.token;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: a.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 })}`;
  const sig = createSign('RSA-SHA256').update(body).sign(a.private_key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${body}.${sig}` }) });
  const j = await r.json();
  if (!j.access_token) throw new Error(`FCM token: ${j.error_description ?? j.error ?? r.status}`);
  bearer = { token: j.access_token, until: Date.now() + (j.expires_in ?? 3600) * 1000, who: a.client_email };
  return bearer.token;
}
async function sendFcm(db, id) {
  const a = account(); if (!a) return;
  const p = db.prepare('SELECT * FROM agent_push WHERE id = ?').get(id); if (!p) return;
  const tokens = tokensOf(db, p.agent_id, p.skip_device); if (!tokens.length) return;
  const auth = await accessToken(a);
  let ok = 0;
  for (const token of tokens) {
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${a.project_id}/messages:send`, { method: 'POST', headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' },
      body: JSON.stringify({ message: { token, notification: { title: p.title, body: p.text }, data: { id: String(p.id), go: p.go ?? '' },
        android: { priority: 'high', notification: { channel_id: pushChannel(db, p.type), tag: `p${p.id}` } } } }) });
    if (r.ok) ok += 1;
    else if (r.status === 404 || r.status === 400) { const j = await r.json().catch(() => ({})); if (/UNREGISTERED|registration token is not a valid/i.test(JSON.stringify(j))) db.prepare('DELETE FROM push_tokens WHERE token = ?').run(token); }
  }
  // the phone shows it itself only when Google did not carry it
  if (ok) db.prepare('UPDATE agent_push SET fcm_at = ? WHERE id = ?').run(new Date().toISOString(), id);
}
