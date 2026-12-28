// Agent → Supervayzerlar (2026-12-28): the supervisors and what each of them may do, what they
// have done, the settings of the control ("Nazorat sozlamalari"), the tasks and their ready texts,
// the push messages that come to the supervisors and the journal of
// shop data. The supervisor themself works in the Yaya Agent app.
const SUP_KEYS = ['sales.supervisor', 'sup.shop_edit', 'sup.shop_add', 'sup.task', 'sup.sums', 'sup.prices', 'sup.order'];
const SUP_ON = SUP_KEYS.slice(1).filter((k) => k !== 'sup.order');
const supTabs = (on) => `<div class="presets">${[['supervisors', 'Supervayzerlar'], ['supervisor-tasks', 'Vazifalar'], ['supervisor-settings', 'Nazorat sozlamalari'], ['supervisor-templates', 'Vazifa shablonlari'], ['supervisor-push', 'Push xabarlar']]
  .map(([k, t]) => `<a class="btnlike ${k === on ? 'on' : ''}" href="#${k}">${t}</a>`).join(' ')}</div>`;
const periodHtml = (f) => `<label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label>`;

views.supervisors = async (v) => {
  const q = hashParams(); const today = todayLocal(); const f = { from: q.get('from') || addDays(today, -29), to: q.get('to') || today };
  const staffM = can('staff.manage');
  const [r, pi] = await Promise.all([salesApi('GET', `/supervisors?${new URLSearchParams(f)}`), staffM ? api('GET', '/permission-items') : { items: [] }]);
  const label = Object.fromEntries(pi.items.filter((x) => x.keys.length === 1).map((x) => [x.keys[0], x.label.replace(/^Supervayzer: /, '').replace(/^./, (c) => c.toUpperCase())]));
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Supervayzerlar</h2>${staffM ? '<button id="add">+ Supervayzer</button>' : ''}</div>
      ${supTabs('supervisors')}
      <p class="muted">Supervayzer Yaya Agent ilovasiga o'z logini bilan kiradi va o'z oynalarini ko'radi: hamma agentlar, do'konlar, buyurtmalar va vazifalar. Sotuv, qaytarish va to'lov qila olmaydi, agentning foydasi ko'rinmaydi.
        Do'kon ma'lumotiga kiritgan har bir o'zgarishi <a href="#shop-log?role=supervisor">Do'konlar jurnali</a>da qoladi.</p>
      <div class="row">${periodHtml(f)}</div></div>
    <div class="card table-wrap"><table><thead><tr><th>Supervayzer</th><th>Telefon</th><th class="num">Yangi do'kon</th><th class="num">Tahrirlagan do'kon</th><th class="num">Bergan vazifa</th><th class="num">Bajarilgan</th><th>Oxirgi o'zgarish</th><th></th></tr></thead><tbody>
      ${r.rows.map((s) => `<tr><td><b>${esc(s.name)}</b> <span class="muted">${s.no_login ? 'ilovaga kirmaydi' : esc(s.login)}</span></td><td>${esc(s.phone ?? '')}</td>
        <td class="num"><a href="#shop-log?userId=${s.id}&action=create&from=${f.from}&to=${f.to}">${s.created}</a></td><td class="num"><a href="#shop-log?userId=${s.id}&action=edit&from=${f.from}&to=${f.to}">${s.edited}</a></td>
        <td class="num"><a href="#supervisor-tasks?byId=${s.id}">${s.tasks}</a></td><td class="num">${s.tasks_done}</td><td>${s.last_at ? fmtDate(s.last_at) : '—'}</td>
        <td class="row">${staffM ? `<button class="ghost small" data-perms="${s.id}">Ruxsatlari</button><button class="ghost small" data-edit="${s.id}">Tahrirlash</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Supervayzer yo\'q. "+ Supervayzer" tugmasi bilan qo\'shing.</td></tr>'}
    </tbody></table></div>`;
  $('#from', v).onchange = (e) => setHash('supervisors', { ...f, from: e.target.value });
  $('#to', v).onchange = (e) => setHash('supervisors', { ...f, to: e.target.value });
  if (!staffM) return;
  const person = (s = {}) => [{ name: 'name', label: 'Ism familiya', value: s.name, required: true }, { name: 'login', label: "Login (telefon raqam yoki so'z)", value: s.no_login ? '' : s.login, required: true, placeholder: '901234567' },
    { name: 'phone', label: 'Telefon', value: s.phone, inputmode: 'tel' }, { name: 'password', label: s.id ? "Yangi parol (o'zgartirmaslik uchun bo'sh)" : 'Parol (kamida 6 belgi)', type: 'password', required: !s.id }];
  const ticks = (value) => ({ name: 'can', label: 'Nimalar qila oladi', type: 'checks', options: SUP_KEYS.slice(1).map((k) => [k, label[k] ?? k]), value });
  $('#add', v).onclick = () => openForm({ title: 'Yangi supervayzer', fields: [...person(), ticks(SUP_ON)], onSubmit: async ({ can: c, ...d }) => {
    await api('POST', '/staff', { ...d, isUser: true, isStaff: true, position: 'Supervayzer', permissions: ['sales.supervisor', ...c] }); flash("Supervayzer qo'shildi. Yaya Agent ilovasiga shu login bilan kiradi."); } });
  const find = (b, k) => r.rows.find((s) => String(s.id) === b.dataset[k]);
  $$('[data-edit]', v).forEach((b) => { b.onclick = () => { const s = find(b, 'edit');
    openForm({ title: `${s.name}: tahrirlash`, fields: person(s), onSubmit: async (d) => { await api('PATCH', `/staff/${s.id}`, { ...d, password: d.password || undefined }); flash('Saqlandi'); } }); }; });
  // the rights that are not the supervisor's stay as they were (Boshqaruv → Xodimlar)
  $$('[data-perms]', v).forEach((b) => { b.onclick = () => { const s = find(b, 'perms');
    openForm({ title: `${s.name}: ruxsatlari`, fields: [ticks(s.perms)], onSubmit: async (d) => { await api('PATCH', `/staff/${s.id}`, { permissions: [...s.perms.filter((k) => !SUP_KEYS.includes(k)), 'sales.supervisor', ...d.can] }); flash('Ruxsatlar saqlandi'); } }); }; });
};

const TASK_ST = { open: ['Bajarilmagan', 'pending'], late: ["Muddati o'tgan", 'error'], done: ['Bajarildi', 'sent'], cancelled: ['Bekor qilingan', ''] };
views['supervisor-tasks'] = async (v) => {
  const q = hashParams(); const f = { byId: q.get('byId') || '', agentId: q.get('agentId') || '', state: q.get('state') || '' };
  const [rows, agents, sups] = await Promise.all([salesApi('GET', `/supervisor-tasks?${new URLSearchParams(Object.entries(f).filter(([, x]) => x))}`), salesApi('GET', '/agents'), salesApi('GET', '/supervisors')]);
  const opt = (list, cur) => list.map(([k, t]) => `<option value="${esc(k)}" ${String(k) === cur ? 'selected' : ''}>${esc(t)}</option>`).join('');
  v.innerHTML = `<div class="card"><h2>Vazifalar</h2>${supTabs('supervisor-tasks')}<p class="muted">Supervayzerlar agentlarga bergan vazifalar. Agent ularni ilovaning Asosiy oynasida ko'radi va o'zi "Bajarildi" deb belgilaydi.</p>
      <div class="row"><label>Supervayzer<select id="byId"><option value="">Hammasi</option>${opt(sups.rows.map((s) => [s.id, s.name]), f.byId)}</select></label>
        <label>Agent<select id="agentId"><option value="">Hammasi</option>${opt(agents.map((a) => [a.id, a.name]), f.agentId)}</select></label>
        <label>Holati<select id="state"><option value="">Hammasi</option>${opt(Object.entries(TASK_ST).map(([k, [t]]) => [k, t]), f.state)}</select></label></div></div>
    <div class="card table-wrap"><table><thead><tr><th>Vazifa</th><th>Agent</th><th>Do'kon</th><th>Berdi</th><th>Muddati</th><th>Bajarildi</th><th>Holati</th></tr></thead><tbody>
      ${rows.map((t) => `<tr><td><b>${esc(t.text)}</b>${t.note ? `<div class="muted">Agent: ${esc(t.note)}</div>` : ''}</td><td>${esc(t.agent)}</td><td>${esc(t.shop ?? '—')}</td><td>${esc(t.by)}<div class="muted">${fmtDate(t.created_at)}</div></td>
        <td>${dmy(t.due)}</td><td>${t.done_at ? fmtDate(t.done_at) : '—'}</td><td><span class="badge ${TASK_ST[t.state]?.[1] ?? ''}">${TASK_ST[t.state]?.[0] ?? esc(t.state)}</span></td></tr>`).join('') || '<tr><td colspan="7" class="muted">Vazifa yo\'q</td></tr>'}
    </tbody></table></div>`;
  for (const k of ['byId', 'agentId', 'state']) $(`#${k}`, v).onchange = (e) => setHash('supervisor-tasks', { ...f, [k]: e.target.value });
};

// What the supervisor's "Bugun" shows, from which numbers, and what counts as full shop data
views['supervisor-settings'] = async (v) => {
  const { values: s, problems, data } = await salesApi('GET', '/supervisor-settings'); const edit = can('sales.manage');
  const chk = (g, k, on, text, hint = '') => `<label style="display:flex;flex-direction:row;align-items:center;gap:10px;color:var(--text);font-size:15px"><input type="checkbox" data-g="${g}" data-k="${k}" ${on ? 'checked' : ''} ${edit ? '' : 'disabled'} style="width:20px;height:20px;flex:none"><span>${esc(text)}${hint ? `<span class="muted" style="display:block;font-size:13px">${esc(hint)}</span>` : ''}</span></label>`;
  const num = (k, text, unit, empty = '') => `<label>${esc(text)}<span class="row" style="gap:8px;align-items:center;flex-wrap:nowrap"><input type="number" data-n="${k}" value="${s[k] ?? ''}" placeholder="${empty}" min="0" step="1" style="max-width:160px" ${edit ? '' : 'disabled'}> <span class="muted">${unit}</span></span></label>`;
  const HINT = { start: "Bugun kompaniyadan yuklama qabul qilmaganlar", late: "Bugunga buyurtmasi bor, hali yetkazilmagan", far: "Pastdagi masofa tekshiruvi yoqilganda ishlaydi" };
  v.innerHTML = `<div class="card"><h2>Nazorat sozlamalari</h2>${supTabs('supervisor-settings')}<p class="muted">Supervayzer ilovasida nimalar ko'rinishi. Saqlangach darhol ishlaydi, ilovani yangilash kerak emas.</p></div>
    <div class="grid2" id="box">
      <div class="card"><h3>Do'konda qaysi ma'lumotlar to'liq bo'lishi kerak</h3><p class="muted">Belgilangani yo'q do'kon "Ma'lumoti to'liq bo'lmagan do'konlar"ga tushadi. Foizi ham shundan hisoblanadi. Belgilanmagani so'ralmaydi.</p>
        <div style="display:grid;gap:10px">${Object.entries(data).map(([k, t]) => chk('data', k, s.data[k], t[0].toUpperCase() + t.slice(1))).join('')}</div></div>
      <div class="card"><h3>"Bugun" oynasida qaysi ro'yxatlar chiqadi</h3><div style="display:grid;gap:10px">${Object.entries(problems).map(([k, t]) => chk('problems', k, s.problems[k], t, HINT[k])).join('')}</div></div>
      <div class="card"><h3>Chegaralar</h3><div style="display:grid;gap:12px">${num('visit_days', "Do'konga necha kun borilmasa ko'rsatilsin", 'kun')}</div></div>
      <div class="card"><h3>Do'konlar uchun umumiy qarz limiti</h3><p class="muted">O'z limiti qo'yilmagan barcha do'konlarga amal qiladi. Do'kon kartasida shaxsiy limit yozilgan bo'lsa, avval o'sha amal qiladi. Qarzi limitdan oshgan do'kon supervayzerda "Qarzi oshgan do'konlar"ga tushadi.
        Bo'sh qoldirilsa, faqat shaxsiy limiti bor do'konlar tekshiriladi. Limit sotuvni to'xtatmaydi.</p>${num('debt_max', 'Umumiy qarz limiti', "so'm", "qo'yilmagan")}</div>
      <div class="card"><h3>"Keldim" masofasi</h3><p class="muted">Agent "Keldim"ni do'kondan uzoqda bossa, supervayzer qizil belgi ko'radi. Agentning ishi to'xtamaydi. Joylashuvi belgilanmagan do'konlar tekshirilmaydi.</p>
        <div style="display:grid;gap:12px">${chk('', 'far_on', s.far_on, 'Masofani tekshirish')}${num('far_m', "Shundan uzoq bo'lsa belgilansin", 'metr')}</div></div>
    </div>${edit ? '<div class="card row"><button id="save" disabled>Saqlash</button></div>' : ''}`;
  if (!edit) return;
  $('#box', v).oninput = () => { $('#save', v).disabled = false; };
  $('#save', v).onclick = act(async () => {
    const g = (name) => Object.fromEntries($$(`[data-g="${name}"]`, v).map((i) => [i.dataset.k, i.checked]));
    await salesApi('PUT', '/supervisor-settings', { ...g(''), data: g('data'), problems: g('problems'), ...Object.fromEntries($$('[data-n]', v).map((i) => [i.dataset.n, i.value])) });
    flash('Saqlandi'); route();
  });
};

// ready texts of tasks: the supervisor picks one in "Yangi vazifa" or writes by hand
views['supervisor-templates'] = async (v) => {
  const { rows } = await salesApi('GET', '/supervisor-templates'); const edit = can('sales.manage'); const list = rows.map((x) => ({ ...x }));
  v.innerHTML = `<div class="card"><h2>Vazifa shablonlari</h2>${supTabs('supervisor-templates')}<p class="muted">Supervayzer vazifa berayotganda matnni qo'lda yozadi yoki shu ro'yxatdan tayyorini tanlaydi (tanlagach o'zgartirsa ham bo'ladi). Ro'yxat bo'sh bo'lsa ilovada tanlash tugmasi ko'rinmaydi. O'zgarish ilovani yangilamasdan ishlaydi.</p></div>
    <div class="card"><div id="tl" style="display:grid;gap:8px"></div>${edit ? '<div class="row" style="margin-top:12px"><button class="ghost" id="add">+ Shablon</button><button id="save" disabled>Saqlash</button></div>' : ''}</div>`;
  const box = $('#tl', v); const dirty = () => { $('#save', v).disabled = false; };
  const draw = () => {
    box.innerHTML = list.map((x, i) => `<div class="row" data-i="${i}" style="flex-wrap:nowrap;align-items:center;gap:8px"><input value="${esc(x.text)}" maxlength="500" placeholder="Masalan: Do'kon rasmini oling" aria-label="Shablon matni" style="flex:1;min-width:0" ${edit ? '' : 'disabled'}>
      ${edit ? `<button class="ghost small" data-up title="Yuqoriga" ${i ? '' : 'disabled'}>↑</button><button class="ghost small" data-del>O'chirish</button>` : ''}</div>`).join('') || "<p class='muted'>Hali shablon yo'q.</p>";
  };
  draw(); if (!edit) return;
  box.oninput = (e) => { list[e.target.closest('[data-i]').dataset.i].text = e.target.value; dirty(); };
  box.onclick = (e) => {
    const i = Number(e.target.closest('[data-i]')?.dataset.i);
    if (e.target.hasAttribute('data-del')) list.splice(i, 1); else if (e.target.hasAttribute('data-up')) list.splice(i - 1, 0, ...list.splice(i, 1)); else return;
    draw(); dirty();
  };
  $('#add', v).onclick = () => { list.push({ text: '' }); draw(); dirty(); $$('input', box).pop().focus(); };
  $('#save', v).onclick = act(async () => { await salesApi('PUT', '/supervisor-templates', { rows: list }); flash('Shablonlar saqlandi'); route(); });
};
// the messages of the supervisors' bell; their sounds and the leader's own messages are in Agent → Push xabarlar
views['supervisor-push'] = async (v) => {
  const r = await salesApi('GET', '/push'); const edit = can('sales.manage');
  v.innerHTML = `<div class="card"><h2>Supervayzer push xabarlari</h2>${supTabs('supervisor-push')}<p class="muted">Supervayzer ilovasiga keladigan xabarlar: telefonga bildirishnoma bo'lib keladi va "Bugun" oynasidagi qo'ng'iroqchada turadi. Matnini o'zgartirish, yoqish va o'chirish ilovani yangilamasdan ishlaydi.</p>
      <p class="muted">Tovushi: <a href="#agent-push?tab=sound">Push xabarlar → Tovush</a>. Supervayzerlarga o'zingiz xabar yuborish: <a href="#agent-push?tab=send">Push xabarlar → E'lon yuborish</a> ("Barcha supervayzerlarga").</p></div><div id="pb"></div>`;
  pushTypeCards($('#pb', v), r.types.filter((t) => t.to === 'supervisor'), edit, pushText(edit));
};

views['shop-log'] = async (v) => {
  const q = hashParams(); const KEYS = ['from', 'to', 'userId', 'role', 'action', 'agentId', 'shopId', 'q']; const f = Object.fromEntries(KEYS.map((k) => [k, q.get(k) || ''])); const limit = Number(q.get('limit')) || 100;
  const [r, agents] = await Promise.all([salesApi('GET', `/shop-log?${new URLSearchParams([...Object.entries(f).filter(([, x]) => x), ['limit', limit]])}`), salesApi('GET', '/agents').catch(() => [])]);
  const opt = (list, cur) => `<option value="">Hammasi</option>${list.map(([k, t]) => `<option value="${esc(k)}" ${String(k) === cur ? 'selected' : ''}>${esc(t)}</option>`).join('')}`;
  const val = (x) => (x == null || x === '' ? '<span class="muted">bo\'sh</span>' : esc(typeof x === 'number' ? fmtMoney(x) : x));
  const people = [...new Map(r.people.map((p) => [p.id, [p.id, `${p.name} (${p.role_label})`]])).values()];
  v.innerHTML = `<div class="card"><h2>Do'konlar jurnali <span class="muted">(${r.total})</span></h2>
      <p class="muted">Do'kon ma'lumotini kim, qachon, nimadan nimaga o'zgartirgani: agentlar, supervayzerlar va panel. Jurnal o'zi yoziladi, uni hech kim o'zgartira yoki o'chira olmaydi. Sotuv, qaytarish, to'lov va buyurtmalar bu yerda emas.</p>
      <div class="row">${periodHtml(f)}<label>Kim<select id="userId">${opt(people, f.userId)}</select></label><label>Roli<select id="role">${opt(Object.entries(r.roles), f.role)}</select></label><label>Amal<select id="action">${opt(Object.entries(r.actions), f.action)}</select></label>
        <label>Do'kon agenti<select id="agentId">${opt(agents.map((a) => [a.id, a.name]), f.agentId)}</select></label><label>Do'kon<input id="q" value="${esc(f.q)}" placeholder="nomi"></label>${KEYS.some((k) => f[k]) ? '<button class="ghost small" id="clear" style="align-self:flex-end">Tozalash</button>' : ''}</div></div>
    <div class="card table-wrap"><table><thead><tr><th>Vaqti</th><th>Kim</th><th>Amal</th><th>Do'kon</th><th>Nima o'zgardi</th></tr></thead><tbody>
      ${r.rows.map((x) => `<tr><td style="white-space:nowrap">${fmtDate(x.at)}</td><td><b>${esc(x.who)}</b><div class="muted">${esc(x.role_label)}</div></td><td><span class="badge ${{ create: 'sent', delete: 'error' }[x.action] ?? ''}">${esc(x.action_label)}</span></td>
        <td><a href="#shop-log?shopId=${x.customer_id}">${esc(x.shop)}</a><div class="muted">${esc(x.agent ?? '')}</div></td>
        <td>${x.changes.map((c) => `<div><span class="muted">${esc(c.label)}:</span> ${x.action === 'create' ? val(c.new) : `${val(c.old)} → <b>${val(c.new)}</b>`}</div>`).join('') || '<span class="muted">—</span>'}${x.dup ? `<div class="err">${esc(x.dup)}</div>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Hozircha yozuv yo\'q. Jurnal shu yangilanishdan boshlab yoziladi.</td></tr>'}
    </tbody></table>${r.total > r.rows.length && limit < 500 ? '<p><button class="ghost" id="more">Yana ko\'rsatish</button></p>' : ''}${r.total > 500 && limit >= 500 ? '<p class="muted">Oxirgi 500 ta yozuv ko\'rsatildi. Qolganini ko\'rish uchun sanani tanlang.</p>' : ''}</div>`;
  for (const k of KEYS.filter((x) => x !== 'shopId')) $(`#${k}`, v).onchange = (e) => setHash('shop-log', { ...f, [k]: e.target.value.trim() });
  if ($('#clear', v)) $('#clear', v).onclick = () => setHash('shop-log', {});
  if ($('#more', v)) $('#more', v).onclick = () => setHash('shop-log', { ...f, limit: 500 });
};

// Hisobotlar → "Yangi do'konlar": how the shops opened in the period are doing since
const NEW_ST = { live: ['Yaxshi olyapti', 'sent'], slow: ['Sekinlashdi', 'pending'], quiet: ["To'xtab qoldi", 'error'], none: ['Hali savdo yo\'q', 'error'], stopped: ["Ish to'xtatilgan", 'error'] };
async function newShopsReport(qs) {
  const r = await salesApi('GET', `/reports/new-shops?${qs}`);
  const role = { agent: 'Agent', supervisor: 'Supervayzer', panel: 'Panel' };
  return `<div class="card tiles"><div class="tile"><div class="k">Ochilgan do'konlar</div><div class="v">${r.total.shops}</div></div><div class="tile"><div class="k">Yaxshi olyapti</div><div class="v">${r.total.live}</div><div class="s">oxirgi 7 kunda savdosi bor</div></div>
      <div class="tile"><div class="k">Hali savdo yo'q</div><div class="v">${r.total.none}</div></div><div class="tile"><div class="k">Jami savdosi</div><div class="v">${fmtMoney(r.total.sale)}</div></div></div>
    <div class="card table-wrap"><h2>Kim ochgan</h2><table><thead><tr><th>Kim</th><th class="num">Ochgan</th><th class="num">Yaxshi olyapti</th><th class="num">Hali savdo yo'q</th><th class="num">Jami savdosi</th></tr></thead><tbody>
      ${r.by.map((x) => `<tr><td><b>${esc(x.name)}</b> <span class="muted">${role[x.role] ?? ''}</span></td><td class="num">${x.shops}</td><td class="num">${x.live}</td><td class="num">${x.none}</td><td class="num"><b>${fmtMoney(x.sale)}</b></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Bu davrda do\'kon ochilmagan</td></tr>'}</tbody></table></div>
    <div class="card table-wrap"><h2>Do'konlar</h2><p class="muted">Davr do'kon ochilgan sana bo'yicha. Savdo, qaytish va to'lov ochilgandan bugungacha. "O'sish" oxirgi 14 kun savdosi ochilgandan keyingi birinchi 14 kunga nisbatan, 27 kundan yosh do'konda hali hisoblanmaydi.</p>
      <table><thead><tr><th>Do'kon</th><th>Agent</th><th>Kim ochgan</th><th>Ochilgan</th><th class="num">Tashrif</th><th class="num">Savdosi</th><th class="num">Qaytish %</th><th class="num">To'lagan</th><th class="num">Qarzi</th><th class="num">Birinchi 14 kun</th><th class="num">Oxirgi 14 kun</th><th class="num">O'sish</th><th>Oxirgi savdo</th><th>Holati</th></tr></thead><tbody>
      ${r.rows.map((x) => `<tr><td><a href="#sales-reports?tab=shop&shopId=${x.id}">${esc(x.shop)}</a><div class="muted">${esc(x.region ?? '')}</div></td><td class="muted">${esc(x.agent ?? '—')}</td><td>${esc(x.by ?? '—')}<div class="muted">${role[x.by_role] ?? ''}</div></td>
        <td>${dmy(x.opened)}<div class="muted">${x.age} kun</div></td><td class="num">${x.visits}</td><td class="num"><b>${fmtMoney(x.sale)}</b></td><td class="num">${x.ret_pct == null ? '—' : `<span class="${x.ret_pct >= 20 ? 'err' : ''}">${fmtNum(x.ret_pct, 1)}%</span>`}</td>
        <td class="num">${fmtMoney(x.paid)}</td><td class="num">${fmtMoney(x.balance)}</td><td class="num">${fmtMoney(x.first14)}</td><td class="num">${fmtMoney(x.last14)}</td><td class="num">${x.change == null ? '—' : `<b style="color:${x.change >= 0 ? 'var(--ok)' : 'var(--err)'}">${x.change > 0 ? '+' : ''}${x.change}%</b>`}</td>
        <td>${x.last_sale ? `${dmy(x.last_sale)}<div class="muted">${x.idle ? `${x.idle} kun oldin` : 'bugun'}</div>` : '—'}</td><td><span class="badge ${NEW_ST[x.state][1]}">${NEW_ST[x.state][0]}</span></td></tr>`).join('') || '<tr><td colspan="14" class="muted">Bu davrda do\'kon ochilmagan</td></tr>'}
      </tbody></table></div>`;
}

Object.assign(PAGE_PARENT, { 'supervisor-tasks': 'supervisors', 'supervisor-settings': 'supervisors', 'supervisor-templates': 'supervisors', 'supervisor-push': 'supervisors' });
PAGES.splice(PAGES.findIndex((p) => p[0] === 'agents') + 1, 0, ['supervisors', 'Supervayzerlar', SALES_VIEW, 'agent']);
PAGES.splice(PAGES.findIndex((p) => p[0] === 'shops') + 1, 0, ['shop-log', "Do'konlar jurnali", [...SALES_VIEW, 'audit.view'], 'agent']);
