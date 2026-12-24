// "Rahbar boti" (2026-12-24): the agents' cash hand-overs and expenses come to the leader's Telegram
// with buttons; accepted or rejected there exactly as in the panel (decideCash / decideExpense). Only
// the Telegram IDs written in the panel may press anything. The database is the truth: a sweep every
// few seconds sends what still waits and rewrites the messages of what was decided (here or in the
// panel), so nothing is lost when Telegram or the server was away.
import { getSetting } from './settings.js';
import { audit } from './db/index.js';
import { listHandovers, decideCash } from './erp/evening.js';
import { listExpenses, decideExpense } from './erp/agentexp.js';
import { tg as telegram } from './telegram.js';

const money = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const when = (t) => (t ? new Date(Date.parse(/[TZ]/.test(t) ? t : `${t.replace(' ', 'T')}Z`) + 5 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : '');
export const leaderCfg = (db) => {
  const get = (k) => getSetting(db, `tg_ld_${k}`) ?? '';
  // people only (a group's ID is negative): whoever presses must be the person written in the panel
  return { on: get('enabled') === '1', token: get('token').trim(), chats: [...new Set(get('chats').split(/[^\d-]+/).filter((x) => /^\d{3,20}$/.test(x)))] };
};
const REASONS = { cash: ["Summa to'g'ri kelmadi", 'Pul topshirilmadi'], expense: ['Xarajat asossiz', "Summa to'g'ri kelmadi"] };

const itemOf = (db, kind, id) => (kind === 'cash' ? db.prepare(`SELECT h.*, COALESCE(u.name, u.login) AS agent FROM sales_handovers h JOIN users u ON u.id = h.agent_id WHERE h.id = ?`).get(id)
  : listExpenses(db).find((x) => x.id === id) ?? null);
const pending = (db) => [...listHandovers(db, { status: 'sent' }).map((x) => ({ kind: 'cash', id: x.id })), ...listExpenses(db, { status: 'sent' }).map((x) => ({ kind: 'expense', id: x.id }))];

export function leaderText(kind, x) {
  const L = [kind === 'cash' ? `💵 Kassa topshirish №${x.number}` : `🧾 Xarajat №${x.number}: ${x.type}`, `Agent: ${x.agent}`, `Summa: ${money(x.amount)} so'm`, `Vaqt: ${when(x.created_at)}`];
  if (x.note) L.push(`Izoh: ${x.note}`);
  const by = String(x.decided_by ?? '').replace(/^user:/, '');
  if (x.status === 'accepted') L.push('', `✅ Qabul qilindi${by ? ` — ${by}` : ''}`);
  else if (x.status === 'rejected') L.push('', `❌ Rad etildi${by ? ` — ${by}` : ''}`, ...(x.reject_reason ? [`Sababi: ${x.reject_reason}`] : []));
  else if (x.status === 'cancelled') L.push('', '❌ Bekor qilingan');
  return L.join('\n');
}
const kb = (rows) => ({ inline_keyboard: rows.map((r) => r.map(([text, callback_data]) => ({ text, callback_data }))) });
const first = (k, id) => kb([[['❌ Rad etish', `ld:${k}:${id}:no`], [k === 'cash' ? '✅ Qabul qilish' : '✅ Tasdiqlash', `ld:${k}:${id}:ok`]]]);
const sure = (k, id) => kb([[['‹ Orqaga', `ld:${k}:${id}:back`], [k === 'cash' ? 'Ha, pulni oldim' : 'Ha, tasdiqlayman', `ld:${k}:${id}:yes`]]]);
const why = (k, id) => kb([...REASONS[k].map((t, i) => [[t, `ld:${k}:${id}:r${i}`]]), [['‹ Orqaga', `ld:${k}:${id}:back`]]]);

// Send what waits, close what is decided. tg is given by the tests.
const wait = new Map(); // a chat that could not be written to is tried again a minute later
let busy = false;
export async function leaderSweep(db, tg = telegram) {
  const f = leaderCfg(db);
  if (busy || !f.on || !f.token || !f.chats.length) return;
  busy = true;
  try {
    for (const m of db.prepare('SELECT * FROM tg_leader_msgs WHERE open = 1').all()) {
      const x = itemOf(db, m.kind, m.ref_id);
      if (x?.status === 'sent') continue;
      const r = await tg(f.token, 'editMessageText', { chat_id: m.chat_id, message_id: m.message_id, text: x ? leaderText(m.kind, x) : "O'chirilgan" });
      if (r?.ok || r?.error_code) db.prepare('UPDATE tg_leader_msgs SET open = 0 WHERE chat_id = ? AND kind = ? AND ref_id = ?').run(m.chat_id, m.kind, m.ref_id);
    }
    const has = db.prepare('SELECT 1 FROM tg_leader_msgs WHERE chat_id = ? AND kind = ? AND ref_id = ?');
    for (const p of pending(db)) {
      for (const chat of f.chats) {
        if (has.get(chat, p.kind, p.id) || (wait.get(chat) ?? 0) > Date.now()) continue;
        const r = await tg(f.token, 'sendMessage', { chat_id: chat, text: leaderText(p.kind, itemOf(db, p.kind, p.id)), reply_markup: first(p.kind, p.id) });
        if (r?.ok) db.prepare('INSERT OR REPLACE INTO tg_leader_msgs (chat_id, kind, ref_id, message_id, open) VALUES (?, ?, ?, ?, 1)').run(chat, p.kind, p.id, r.result.message_id);
        else wait.set(chat, Date.now() + 60000);
      }
    }
  } catch { /* a bot problem never touches the work */ } finally { busy = false; }
}

export async function handleLeaderUpdate(db, u, tg = telegram) {
  const f = leaderCfg(db);
  const cb = u.callback_query; const msg = u.message;
  const from = cb?.from ?? msg?.from; const chat = cb?.message?.chat?.id ?? msg?.chat?.id;
  if (!from || !chat) return;
  const allowed = f.chats.includes(String(from.id));
  if (msg) {
    if (!allowed) { await tg(f.token, 'sendMessage', { chat_id: chat, text: `Bu bot faqat rahbar uchun.\nSizning Telegram ID: ${from.id}\nUni panel → Integratsiya → Rahbar boti bo'limiga yozing.` }); return; }
    // every message brings the waiting ones again, at the bottom of the chat
    db.prepare('DELETE FROM tg_leader_msgs WHERE chat_id = ? AND open = 1').run(String(chat));
    wait.delete(String(chat));
    const n = pending(db).length;
    await tg(f.token, 'sendMessage', { chat_id: chat, text: n ? `Tasdiq kutmoqda: ${n} ta` : "Tasdiq kutayotgan pul yoki xarajat yo'q. Agent yuborsa, shu yerga keladi." });
    await leaderSweep(db, tg);
    return;
  }
  const say = (text) => tg(f.token, 'answerCallbackQuery', { callback_query_id: cb.id, ...(text ? { text, show_alert: true } : {}) });
  const [, kind, idText, act] = /^ld:(cash|expense):(\d+):(\w+)$/.exec(String(cb.data ?? '')) ?? [];
  if (!allowed || !kind) { await say(allowed ? null : "Ruxsat yo'q"); return; }
  const id = Number(idText);
  const x = itemOf(db, kind, id);
  const edit = (markup) => tg(f.token, 'editMessageText', { chat_id: chat, message_id: cb.message.message_id, text: leaderText(kind, itemOf(db, kind, id)), ...(markup ? { reply_markup: markup } : {}) });
  if (!x || x.status !== 'sent') { await say('Bu allaqachon hal qilingan'); if (x) await edit(); return; }
  if (['ok', 'no', 'back'].includes(act)) { await say(); await edit({ ok: sure, no: why, back: first }[act](kind, id)); return; }
  const reason = /^r\d$/.test(act) ? REASONS[kind][Number(act.slice(1))] : null;
  if (act !== 'yes' && !reason) { await say(); return; }
  const actor = `Rahbar boti: ${[from.first_name, from.last_name].filter(Boolean).join(' ') || from.id}`.slice(0, 80);
  try {
    (kind === 'cash' ? decideCash : decideExpense)(db, id, !reason, reason, { actor, userId: null });
    audit(db, actor, `${kind === 'cash' ? 'cash' : 'expense'}.${reason ? 'reject' : 'accept'}`, { id, amount: x.amount, telegram: from.id, ...(reason ? { reason } : {}) });
  } catch (e) { await say(String(e.message).slice(0, 190)); return; }
  await say();
  await edit();
  db.prepare('UPDATE tg_leader_msgs SET open = 0 WHERE chat_id = ? AND kind = ? AND ref_id = ?').run(String(chat), kind, id);
  await leaderSweep(db, tg); // the other leaders' messages
}

export async function leaderTest(db, tg = telegram) {
  const f = leaderCfg(db);
  if (!f.token) return { ok: false, error: "Token yo'q" };
  if (!f.chats.length) return { ok: false, error: "Rahbar ID sini kiriting (guruh ID si emas)" };
  const results = [];
  for (const id of f.chats) {
    const r = await tg(f.token, 'sendMessage', { chat_id: id, text: 'Yaya rahbar boti ulandi. Agentlar pul topshirsa yoki xarajat yozsa, shu yerda tasdiqlaysiz.' });
    results.push({ label: id, ok: !!r?.ok, error: r?.ok ? null : r?.description || r?.error || 'xatolik' });
    if (r?.ok) wait.delete(id);
  }
  return { ok: results.every((x) => x.ok), results };
}
