'use strict';

// "Moliya" section of the panel: cashboxes and their statements, expenses / other
// income / transfers, vendors with purchases and payments, payroll (salary, bonus,
// fine, payout) and profit and loss. Talks to /api/erp/finance.

const finApi = (method, path, body) => api(method, path, body, '/api/erp/finance');
const uuid = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
const signed = (v) => { const n = Math.abs(v) < 0.005 ? 0 : v; return `<span style="color:${n > 0 ? 'var(--ok)' : n < 0 ? 'var(--err)' : 'inherit'}">${n > 0 ? '+' : ''}${fmtMoney(n)}</span>`; };
async function finMeta() {
  const [boxes, methods] = await Promise.all([finApi('GET', '/cashboxes'), finApi('GET', '/methods')]);
  return { boxes: boxes.filter((b) => b.active), methods: methods.filter((m) => m.active) };
}
const boxOpts = (m) => m.boxes.map((b) => [b.id, `${b.name} (${fmtMoney(b.balance)})`]);
const methodField = (m) => ({ name: 'methodId', label: "To'lov usuli", type: 'select', options: m.methods.map((x) => [x.id, x.name]) });

async function cashForm(kind, preset = {}) {
  const m = await finMeta();
  const T = { move: ["Kassadan kassaga o'tkazma", '/cash-moves'], open: ["Kassa boshlang'ich qoldig'i", '/cash-openings'] }[kind];
  const fields = kind === 'move'
    ? [{ name: 'fromId', label: 'Qaysi kassadan', type: 'select', options: boxOpts(m), value: preset.cashboxId }, { name: 'toId', label: 'Qaysi kassaga', type: 'select', options: boxOpts(m), value: m.boxes.find((b) => b.is_main)?.id }]
    : [{ name: 'cashboxId', label: 'Kassa', type: 'select', options: boxOpts(m), value: preset.cashboxId }];
  fields.push({ name: 'amount', label: kind === 'open' ? 'Summa (kassada hozir bor pul)' : 'Summa', type: 'number', step: '0.01', required: true });
  if (kind === 'move') fields.push(methodField(m));
  fields.push({ name: 'note', label: 'Izoh' });
  openForm({ title: T[0], fields, submit: 'Saqlash', onSubmit: async (d) => { const r = await finApi('POST', T[1], { ...d, uuid: uuid() }); flash(`${r.label} saqlandi`); } });
}

// ------------------------------------------------------------------ Kassa (Kirim / Chiqim)
// The balance per cashbox and per payment method, then every money movement of the
// company cashboxes; a transaction opens as a document (balance before / change / after,
// Bekor qilish). New money moves only as Kirim or Chiqim, by transaction type.
const DIR_BADGE = { in: ['Kirim', 'sent'], out: ['Chiqim', 'error'], move: ["O'tkazma", 'pending'] };
const dirBadge = (d) => `<span class="badge ${DIR_BADGE[d]?.[1] ?? ''}">${DIR_BADGE[d]?.[0] ?? esc(d)}</span>`;
const sideDialog = (dlg) => { dlg.classList.add('side'); dlg.addEventListener('close', () => dlg.classList.remove('side'), { once: true }); };

views.finance = async (v) => {
  const q = hashParams();
  const f = { box: q.get('box') || '', dir: q.get('dir') || '', type: q.get('type') || '', from: q.get('from') || addDays(todayLocal(), -30), to: q.get('to') || todayLocal() };
  const qs = new URLSearchParams(Object.entries({ cashboxId: f.box, dir: f.dir, typeId: f.type, from: f.from, to: f.to }).filter(([, x]) => x));
  const [o, feed, tt] = await Promise.all([finApi('GET', '/cash'), finApi('GET', `/cash/feed?${qs}`), finApi('GET', '/cash-types?all=1')]);
  const go = (patch) => setHash('finance', { ...f, ...patch });
  const methodsLine = (ms) => ms.map((m) => `<span>${esc(m.name)}: <b>${fmtMoney(m.balance)}</b></span>`).join(' · ');
  v.innerHTML = `<div class="tiles">
      <div class="tile ${f.box ? '' : 'sel'}" data-box="" style="cursor:pointer"><div class="k">Jami kassalarda</div><div class="v">${fmtMoney(o.total)}</div><div class="s">${methodsLine(o.methods)}</div></div>
      ${o.boxes.map((b) => `<div class="tile ${String(b.id) === f.box ? 'sel' : ''}" data-box="${b.id}" style="cursor:pointer"><div class="k">${esc(b.name)}${b.id === o.posCashbox || (!o.posCashbox && b.kind === 'seh') ? ' · oddiy savdo naqdi' : ''}</div>
        <div class="v">${fmtMoney(b.balance)}</div><div class="s">${methodsLine(b.methods)}</div></div>`).join('')}
    </div>
    ${o.canCreate ? `<div class="row" style="margin-bottom:12px"><button data-new="in">+ Kirim</button><button data-new="out" class="danger">− Chiqim</button>
      ${o.canTypes ? `<button data-k="move" class="ghost">⇄ Kassadan kassaga</button><button data-k="open" class="ghost">Boshlang'ich qoldiq</button>` : ''}</div>` : ''}
    <div class="card"><div class="row" style="align-items:flex-end">
      <div class="presets">${[['', 'Hammasi'], ['in', 'Kirim'], ['out', 'Chiqim']].map(([k, t]) => `<button class="ghost small ${k === f.dir ? 'on' : ''}" data-dir="${k}">${t}</button>`).join('')}</div>
      <label>To'lov turi<select id="ftype" data-plain><option value="">Hammasi</option>${tt.types.map((t) => `<option value="${t.id}" ${String(t.id) === f.type ? 'selected' : ''}>${t.direction === 'in' ? '+' : '−'} ${esc(t.name)}</option>`).join('')}</select></label>
      <label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label>
      ${o.canTypes ? '<a href="#cash-types" style="margin-left:auto">Tranzaksiya turlari →</a>' : ''}</div></div>
    <div class="card table-wrap"><table><thead><tr><th>Vaqt</th><th>Hujjat</th><th></th><th>To'lov turi</th><th>To'lov usuli</th><th>Kontragent</th><th>Kassa</th><th class="num">Summa</th></tr></thead><tbody>
      ${feed.map((r) => `<tr class="${r.cancelled ? 'voided' : ''}" data-tx="${esc(r.key)}" style="cursor:pointer"><td>${fmtDate(r.at)}</td><td>${esc(r.label)}</td><td>${dirBadge(r.dir)}</td>
        <td>${esc(r.type ?? '')}</td><td>${esc(r.method)}</td><td>${esc(r.party ?? '')}${r.role_label ? ` <span class="muted">(${esc(r.role_label)})</span>` : ''}</td><td class="muted">${esc(r.cashbox)}</td>
        <td class="num"><b style="color:${r.dir === 'in' ? 'var(--ok)' : 'var(--err)'}">${r.dir === 'in' ? '+' : '−'}${fmtMoney(r.amount)}</b></td></tr>`).join('')
        || '<tr><td colspan="8" class="muted">Bu davrda harakat yo\'q</td></tr>'}
    </tbody></table></div>
    <div class="card"><h2>Kassalar</h2><table><tbody>
      ${o.boxes.map((b) => `<tr><td><a href="#cashbox?id=${b.id}">${esc(b.name)}</a>${b.is_main ? ' <span class="muted">(asosiy)</span>' : ''}</td><td class="num">${fmtMoney(b.balance)}</td>
        <td>${o.canTypes ? `<button class="ghost small" data-cb="${b.id}">Tahrirlash</button>` : ''}</td></tr>`).join('')}
    </tbody></table>
      <p class="muted">Kompaniyada ikki kassa: Asosiy va Seh. Agentlar qo'lidagi naqd — Agent bo'limida, har agentning kartasida ("Agent to'lovi" bilan kassaga olinadi).
        Oddiy savdoning naqd puli Savdo sozlamalarida tanlangan kassaga tushadi; karta va o'tkazma — Asosiy kassaga.</p></div>
    ${o.canTypes ? '<div class="card" id="pmCard"></div>' : ''}`;
  $$('[data-box]', v).forEach((t) => { t.onclick = () => go({ box: t.dataset.box }); });
  $$('[data-dir]', v).forEach((b) => { b.onclick = () => go({ dir: b.dataset.dir }); });
  $('#ftype', v).onchange = (e) => go({ type: e.target.value });
  $('#from', v).onchange = (e) => go({ from: e.target.value });
  $('#to', v).onchange = (e) => go({ to: e.target.value });
  $$('[data-tx]', v).forEach((tr) => { tr.onclick = act(() => cashTxDialog(tr.dataset.tx)); });
  $$('[data-new]', v).forEach((b) => { b.onclick = act(() => cashTxForm(b.dataset.new, { cashboxId: Number(f.box) || null })); });
  $$('[data-k]', v).forEach((b) => { b.onclick = act(() => cashForm(b.dataset.k, { cashboxId: Number(f.box) || null })); });
  if (!o.canTypes) return;
  const boxes = (await finApi('GET', '/cashboxes'));
  const cbForm = async (cb) => {
    const staff = (await loadMeta()).staff;
    const dlg = $('#dlg');
    dlg.innerHTML = `<form method="dialog"><h2>Kassa</h2><label>Nomi<input name="name" required value="${esc(cb.name)}"></label>
      <div id="keepEd"></div>
      <p class="err" id="dlgErr"></p><div class="actions"><button type="button" class="ghost" value="cancel">Bekor</button><button value="ok">Saqlash</button></div></form>`;
    const form = $('form', dlg); $('button[value=cancel]', dlg).onclick = () => dlg.close();
    const readKeepers = keeperEditor($('#keepEd', dlg), 'cashbox', staff, cb.keepers ?? []);
    form.onsubmit = async (e) => { e.preventDefault();
      try { await finApi('PATCH', `/cashboxes/${cb.id}`, { name: form.elements.name.value, keepers: readKeepers() }); dlg.close(); route(); } catch (ex) { $('#dlgErr').textContent = ex.message; } };
    dlg.showModal();
  };
  $$('[data-cb]', v).forEach((b) => { b.onclick = act(() => cbForm(boxes.find((x) => x.id === Number(b.dataset.cb)))); });
  const methods = await finApi('GET', '/methods');
  const pm = $('#pmCard', v);
  pm.innerHTML = `<h2>To'lov usullari</h2><table><tbody>${methods.map((x) => `<tr class="${x.active ? '' : 'voided'}"><td>${esc(x.name)}</td><td><button class="ghost small" data-pm="${x.id}">Tahrirlash</button></td></tr>`).join('')}</tbody></table>
    <button class="small" id="newPm" style="margin-top:8px">+ To'lov usuli</button>`;
  const pmForm = (x = null) => openForm({ title: x ? "To'lov usuli" : "Yangi to'lov usuli",
    fields: [{ name: 'name', label: 'Nomi', value: x?.name, required: true }, ...(x ? [{ name: 'active', label: 'Faol', type: 'checkbox', value: !!x.active }] : [])],
    onSubmit: (d) => (x ? finApi('PATCH', `/methods/${x.id}`, d) : finApi('POST', '/methods', d)) });
  $('#newPm', pm).onclick = () => pmForm();
  $$('[data-pm]', pm).forEach((b) => { b.onclick = () => pmForm(methods.find((x) => x.id === Number(b.dataset.pm))); });
};

// Tranzaksiya ma'lumotlari: one money movement as a document.
async function cashTxDialog(key) {
  const d = await finApi('GET', `/cash/feed/${encodeURIComponent(key)}`);
  const dlg = $('#dlg');
  const row = (k, val) => (val == null || val === '' ? '' : `<tr><td class="muted">${k}</td><td><b>${val}</b></td></tr>`);
  const bal = d.balance_before != null ? `<div class="card" style="margin:0"><div class="muted" style="margin-bottom:6px">${esc(d.party ?? '')} balansi <span class="muted">(+ bizga qarz, − biz qarzmiz)</span></div>
    <div class="row" style="justify-content:space-between;text-align:center"><div><div class="muted">Oldin</div><b>${signed(d.balance_before)}</b></div><div><div class="muted">O'zgarish</div><b>${signed(d.change)}</b></div>
    <div><div class="muted">Keyin</div><b>${signed(d.balance_after)}</b></div></div></div>` : '';
  dlg.innerHTML = `<form method="dialog"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Tranzaksiya ma'lumotlari</h2>${dirBadge(d.dir)}</div>
    <div style="font-size:26px;font-weight:700;color:${d.dir === 'in' ? 'var(--ok)' : d.dir === 'out' ? 'var(--err)' : 'inherit'}">${d.dir === 'in' ? '+' : d.dir === 'out' ? '−' : ''}${fmtMoney(d.amount)}</div>
    ${d.cancelled ? `<p class="err" style="margin:0">Bekor qilingan${d.cancelled_at ? ` · ${fmtDate(d.cancelled_at)}` : ''}${d.cancel_reason ? `: ${esc(d.cancel_reason)}` : ''}</p>` : ''}
    <table><tbody>${row('Hujjat', esc(d.label))}${row("To'lov turi", esc(d.type ?? ''))}${row("To'lov usuli", esc(d.method ?? ''))}${row('Kassa', esc(d.cashbox ?? ''))}
      ${row('Kontragent', d.party ? `${esc(d.party)}${d.role_label ? ` <span class="muted">(${esc(d.role_label)})</span>` : ''}` : d.role_label ? esc(d.role_label) : '')}
      ${row('Vaqt', fmtDate(d.at))}${row('Kim', esc((d.by ?? '').replace(/^user:/, '')))}${row('Izoh', esc(d.note ?? ''))}</tbody></table>
    ${bal}
    ${d.hint ? `<p class="muted" style="margin:0">${esc(d.hint)}</p>` : ''}
    <p class="err" id="dlgErr"></p>
    <div class="actions">${d.canCancel ? '<button type="button" class="danger" id="txCancel">Bekor qilish</button>' : ''}<button type="button" class="ghost" value="cancel">Yopish</button></div></form>`;
  $('button[value=cancel]', dlg).onclick = () => dlg.close();
  $('#txCancel', dlg)?.addEventListener('click', () => {
    dlg.close();
    openForm({ title: `${d.label} — bekor qilish`, danger: true, submit: 'Bekor qilish',
      intro: '<p class="muted">Hammasi teskari yoziladi: kassa, kontragent balansi, foyda-zarar.</p>',
      fields: [{ name: 'reason', label: 'Sabab', required: true }], onSubmit: (x) => finApi('POST', `/cash/feed/${encodeURIComponent(key)}/cancel`, x) });
  });
  dlg.showModal();
}

// Yangi Kirim / Chiqim (side panel): to'lov turi, kontragent (if the type has a section),
// to'lov usuli, summa.
async function cashTxForm(dir, preset = {}) {
  const [o, tt, methods] = await Promise.all([finApi('GET', '/cash'), finApi('GET', '/cash-types'), finApi('GET', '/methods')]);
  const types = tt.types.filter((t) => t.direction === dir);
  const ms = methods.filter((m) => m.active);
  const st = { typeId: types[0]?.id ?? null, methodId: ms[0]?.id ?? null, party: null, list: [] };
  const dlg = $('#dlg');
  sideDialog(dlg);
  dlg.innerHTML = `<form method="dialog"><h2>${dir === 'in' ? 'Yangi kirim' : 'Yangi chiqim'}</h2>
    <label>Kassa<select name="box">${o.boxes.map((b) => `<option value="${b.id}" ${b.id === (preset.cashboxId || o.boxes[0]?.id) ? 'selected' : ''}>${esc(b.name)} (${fmtMoney(b.balance)})</option>`).join('')}</select></label>
    <label>To'lov turi<select name="type">${types.map((t) => `<option value="${t.id}">${esc(t.name)}${t.role ? ` — ${esc(t.role_label)}` : ''}</option>`).join('')}</select></label>
    ${types.length ? '' : '<p class="err">Bu yo\'nalishda tur yo\'q — Tranzaksiya turlarida qo\'shing.</p>'}
    <div id="partyBox" hidden><label><span id="partyLbl">Kontragent</span><input id="pq" placeholder="ism yoki telefon" autocomplete="off"></label>
      <div id="plist" style="max-height:220px;overflow:auto;border:1px solid var(--line);border-radius:8px"></div><div id="psel" class="muted"></div></div>
    <div><div class="muted" style="font-size:13px;margin-bottom:4px">To'lov usuli</div><div class="presets" id="meth">${ms.map((m) => `<button type="button" class="ghost small" data-m="${m.id}">${esc(m.name)}</button>`).join('')}</div></div>
    <label>Summa<input name="amount" type="number" step="0.01" min="0" required inputmode="decimal"></label>
    <div id="after" class="muted"></div>
    <label>Izoh<input name="note"></label>
    <p class="err" id="dlgErr"></p>
    <div class="actions"><button type="button" class="ghost" value="cancel">Bekor</button><button value="ok" ${dir === 'out' ? 'class="danger"' : ''}>Saqlash</button></div></form>`;
  const form = $('form', dlg);
  const type = () => types.find((t) => t.id === Number(form.elements.type.value));
  const drawMethods = () => $$('[data-m]', dlg).forEach((b) => b.classList.toggle('on', Number(b.dataset.m) === st.methodId));
  const drawAfter = () => {
    const t = type(); const a = Number(form.elements.amount.value) || 0;
    if (!t?.role || !st.party) { $('#after', dlg).innerHTML = ''; return; }
    // positive = they owe us: a Kirim from them lowers it, a Chiqim to them raises it (every section)
    const after = st.party.balance + (dir === 'in' ? -a : a);
    $('#after', dlg).innerHTML = `Balans: ${signed(st.party.balance)} → <b>${signed(after)}</b> <span class="muted">(+ bizga qarz)</span>`;
  };
  const drawList = () => {
    $('#plist', dlg).innerHTML = st.list.map((p) => `<div data-p="${p.id}" class="row" style="justify-content:space-between;padding:6px 10px;cursor:pointer;${st.party?.id === p.id ? 'background:var(--accent);color:var(--accent-text)' : ''}">
      <span>${esc(p.name)}${p.phone ? ` <span class="muted">${esc(p.phone)}</span>` : ''}</span><b>${signed(p.balance)}</b></div>`).join('') || '<div class="muted" style="padding:6px 10px">Topilmadi</div>';
    $$('[data-p]', dlg).forEach((el) => { el.onclick = () => { st.party = st.list.find((p) => p.id === Number(el.dataset.p)); drawList(); drawAfter(); $('#psel', dlg).innerHTML = `Tanlandi: <b>${esc(st.party.name)}</b>`; }; });
  };
  let timer = null;
  const search = async () => { const t = type(); if (!t?.role) return; st.list = await finApi('GET', `/cash/parties?role=${t.role}&q=${encodeURIComponent($('#pq', dlg).value)}`); drawList(); };
  const onType = () => {
    const t = type(); st.party = null; $('#psel', dlg).innerHTML = '';
    $('#partyBox', dlg).hidden = !t?.role;
    if (t?.role) { $('#partyLbl', dlg).textContent = t.role_label; $('#pq', dlg).value = ''; search(); }
    drawAfter();
  };
  form.elements.type.onchange = onType;
  $('#pq', dlg).oninput = () => { clearTimeout(timer); timer = setTimeout(search, 250); };
  $$('[data-m]', dlg).forEach((b) => { b.onclick = () => { st.methodId = Number(b.dataset.m); drawMethods(); }; });
  form.elements.amount.oninput = drawAfter;
  drawMethods(); onType();
  $('button[value=cancel]', dlg).onclick = () => dlg.close();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const t = type();
    if (t?.role && !st.party) { $('#dlgErr', dlg).textContent = `${t.role_label}ni tanlang`; return; }
    try {
      const r = await finApi('POST', '/cash/tx', { uuid: uuid(), direction: dir, typeId: t?.id, cashboxId: Number(form.elements.box.value), methodId: st.methodId,
        amount: Number(form.elements.amount.value), partyId: st.party?.id ?? null, note: form.elements.note.value || null });
      dlg.close(); flash(`${r.label} saqlandi`); route();
    } catch (ex) { $('#dlgErr', dlg).textContent = ex.message; }
  };
  dlg.showModal();
}

// Tranzaksiya turlari: create, edit, delete (a used one is only switched off).
views['cash-types'] = async (v) => {
  const { types, roles } = await finApi('GET', '/cash-types?all=1');
  const manage = can('finance.cash');
  const who = [['', 'Boshqa (kompaniya daromadi / xarajati)'], ...Object.entries(roles).map(([k, t]) => [k, `Kontragent: ${t}`])];
  const table = (dir) => `<div class="card"><h2>${dir === 'in' ? 'Kirim turlari' : 'Chiqim turlari'}</h2><div class="table-wrap"><table><thead><tr><th>Nomi</th><th>Kim</th><th>Ta'siri</th><th></th></tr></thead><tbody>
    ${types.filter((t) => t.direction === dir).map((t) => `<tr class="${t.active ? '' : 'voided'}"><td><b>${esc(t.name)}</b>${t.active ? '' : ' <span class="muted">(o\'chirilgan)</span>'}</td>
      <td>${t.role ? `Kontragent: ${esc(t.role_label)}` : 'Boshqa'}</td>
      <td class="muted">${t.role ? `${esc(t.role_label)} balansi o'zgaradi` : `Foyda-zarar: ${dir === 'in' ? 'daromad' : 'xarajat'} "${esc(t.category ?? t.name)}"`}</td>
      <td class="row">${manage ? `<button class="ghost small" data-ed="${t.id}">Tahrirlash</button>${t.active ? `<button class="ghost small" data-del="${t.id}">🗑</button>` : ''}` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Yo\'q</td></tr>'}
    </tbody></table></div></div>`;
  v.innerHTML = `<p><a href="#finance">← Kassa</a></p><div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Tranzaksiya turlari</h2>${manage ? '<button id="add">+ Tur</button>' : ''}</div>
    <p class="muted">Kassada har bir Kirim / Chiqim shu turlardan biri bilan yoziladi. "Kontragent" turida tegishli bo'lim (Mijoz, Ta'minotchi, Xodim, Agent, Xonadon) tanlanadi va
      o'sha kontragentning balansi o'zgaradi. "Boshqa" — kompaniyaning daromadi yoki xarajati: tur nomi Foyda-zararda alohida qator bo'ladi.
      Ishlatilgan tur o'chirilmaydi — faqat o'chirib qo'yiladi (eski yozuvlarda nomi qoladi), uning yo'nalishi va bo'limi o'zgarmaydi.</p></div>
    <div class="grid2">${table('in')}${table('out')}</div>`;
  if (!manage) return;
  const form = (t = null) => openForm({ title: t ? `${t.name} — tahrirlash` : 'Yangi tranzaksiya turi',
    fields: [{ name: 'name', label: 'Nomi', value: t?.name, required: true },
      { name: 'direction', label: "Yo'nalishi", type: 'select', options: [['in', 'Kirim'], ['out', 'Chiqim']], value: t?.direction ?? 'out' },
      { name: 'role', label: 'Kim', type: 'select', options: who, value: t?.role ?? '' },
      ...(t ? [{ name: 'active', label: 'Faol', type: 'checkbox', value: t.active }] : [])],
    intro: t?.used ? '<p class="muted">Bu tur ishlatilgan: yo\'nalishi va bo\'limi o\'zgarmaydi.</p>' : '',
    onSubmit: (d) => (t ? finApi('PUT', `/cash-types/${t.id}`, d) : finApi('POST', '/cash-types', d)) });
  $('#add', v).onclick = () => form();
  $$('[data-ed]', v).forEach((b) => { b.onclick = () => form(types.find((x) => x.id === Number(b.dataset.ed))); });
  $$('[data-del]', v).forEach((b) => { b.onclick = act(async () => {
    const t = types.find((x) => x.id === Number(b.dataset.del));
    if (!confirm(`"${t.name}" ${t.used ? "ishlatilgan — o'chirib qo'yilsinmi" : "o'chirilsinmi"}?`)) return;
    const r = await finApi('DELETE', `/cash-types/${t.id}`);
    flash(r.archived ? "Ishlatilgan — o'chirib qo'yildi" : "O'chirildi");
    route();
  }); });
};

views.cashbox = async (v) => {
  const q = hashParams();
  const f = { from: q.get('from') || addDays(todayLocal(), -30), to: q.get('to') || todayLocal() };
  const id = q.get('id');
  const c = await finApi('GET', `/cashboxes/${id}?from=${f.from}&to=${f.to}`);
  const TYPE = { cash_tx: 'Kirim / Chiqim', sale: 'Sotuv', payment: "Mijoz to'lovi (eski)", expense: 'Xarajat', income: 'Boshqa kirim', cash_move: "O'tkazma", cash_open: "Boshlang'ich", purchase: 'Xarid', vendor_pay: "Yetkazib beruvchiga", staff_pay: "Xodimga to'lov", cash_count: "Kassa sanog'i" };
  const KIND = { household: "Xonadonga to'lov (sut)", household_void: "Xonadon to'lovi bekor qilindi" };
  v.innerHTML = `<p><a href="#finance">← Kassa</a></p>
    <div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">${esc(c.name)}</h2>
      ${can('finance.cash') ? `<div class="row"><button data-new="in" class="small">+ Kirim</button><button data-new="out" class="small danger">− Chiqim</button><button data-k="move" class="ghost small">⇄ O'tkazma</button></div>` : ''}</div>
      <div class="row" style="margin-top:8px"><label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label></div></div>
    <div class="tiles"><div class="tile"><div class="k">Davr boshida</div><div class="v">${fmtMoney(c.before)}</div></div><div class="tile"><div class="k">Kirim</div><div class="v" style="color:var(--ok)">${fmtMoney(c.in)}</div></div>
      <div class="tile"><div class="k">Chiqim</div><div class="v" style="color:var(--err)">${fmtMoney(c.out)}</div></div><div class="tile"><div class="k">Davr oxirida</div><div class="v">${fmtMoney(c.after)}</div></div></div>
    <div class="card table-wrap"><table><thead><tr><th>Vaqt</th><th>Amal</th><th>To'lov turi</th><th>Izoh</th><th class="num">Summa</th><th class="num">Qoldiq</th></tr></thead><tbody>
      ${c.entries.map((e) => `<tr><td>${fmtDate(e.at)}</td><td>${esc(TYPE[e.type] ?? KIND[e.kind] ?? e.type ?? '')}${e.kind === 'reversal' ? ' <span class="muted">(bekor)</span>' : ''}</td><td>${esc(e.method ?? '')}</td>
        <td class="muted">${esc(e.note ?? '')}</td><td class="num">${signed(e.amount)}</td><td class="num">${fmtMoney(e.balance)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Bu davrda harakat yo\'q</td></tr>'}
    </tbody></table></div>`;
  $('#from', v).onchange = (e) => setHash('cashbox', { id, ...f, from: e.target.value });
  $('#to', v).onchange = (e) => setHash('cashbox', { id, ...f, to: e.target.value });
  $$('[data-k]', v).forEach((b) => { b.onclick = act(() => cashForm(b.dataset.k, { cashboxId: Number(id) })); });
  $$('[data-new]', v).forEach((b) => { b.onclick = act(() => cashTxForm(b.dataset.new, { cashboxId: Number(id) })); });
};

// Balanslar: who owes whom across the whole company, with the people behind each total.
views.balances = async (v) => {
  const d = await finApi('GET', '/balances');
  const LINK = { households: (r) => `#supplier?id=${r.id}`, vendors: (r) => `#vendor?id=${r.id}`, staff: (r) => `#staff-fin?id=${r.id}`, cashboxes: (r) => `#cashbox?id=${r.id}` };
  const REV = { households: 'Xonadonlar bizga qarz', vendors: 'Yetkazib beruvchilar bizga qarz', staff: 'Xodimlar bizga qarz' };
  const card = (k) => {
    const g = d[k];
    return `<div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">${esc(g.title)}</h2><b style="font-size:20px">${fmtMoney(g.total)}</b></div>
      ${g.reverse ? `<p class="muted" style="margin:4px 0 0">${REV[k]}: ${fmtMoney(g.reverse)}</p>` : ''}
      <table style="margin-top:8px"><tbody>${g.rows.slice(0, 15).map((r) => `<tr><td><a href="${LINK[k](r)}">${esc(r.name)}</a></td><td class="num" style="color:${r.balance < 0 ? 'var(--muted)' : 'inherit'}">${fmtMoney(r.balance)}</td></tr>`).join('') || '<tr><td class="muted">Yo\'q</td></tr>'}
      ${g.rows.length > 15 ? `<tr><td class="muted" colspan="2">va yana ${g.rows.length - 15} ta</td></tr>` : ''}</tbody></table></div>`;
  };
  const net = d.cashboxes.total - d.households.total + d.households.reverse - d.vendors.total + d.vendors.reverse - d.staff.total + d.staff.reverse;
  v.innerHTML = `<div class="tiles">
      <div class="tile"><div class="k">Kassalarda</div><div class="v">${fmtMoney(d.cashboxes.total)}</div></div>
      <div class="tile"><div class="k">Bizga qarzlar</div><div class="v" style="color:var(--ok)">${fmtMoney(d.households.reverse + d.vendors.reverse + d.staff.reverse)}</div><div class="s">xodimlar, xonadonlar, yetkazib beruvchilar</div></div>
      <div class="tile"><div class="k">Bizning qarzlarimiz</div><div class="v" style="color:var(--err)">${fmtMoney(d.households.total + d.vendors.total + d.staff.total)}</div><div class="s">xonadonlar, yetkazib beruvchilar, xodimlar</div></div>
      <div class="tile"><div class="k">Pul + bizga qarz − bizning qarz</div><div class="v">${fmtMoney(net)}</div><div class="s">ombordagi mahsulotsiz</div></div>
    </div>
    <div class="grid2">${['cashboxes', 'households', 'vendors', 'staff'].map(card).join('')}</div>`;
};

views['fin-docs'] = async (v) => {
  const q = hashParams();
  const f = { type: q.get('type') || '', from: q.get('from') || addDays(todayLocal(), -30), to: q.get('to') || todayLocal() };
  const list = await finApi('GET', `/docs?${new URLSearchParams(Object.entries(f).filter(([, x]) => x))}`);
  const TYPES = [['', 'Hammasi'], ['cash_tx', 'Kirim / Chiqim'], ['expense', 'Xarajat (eski)'], ['income', 'Kirim'], ['cash_move', "O'tkazma"], ['purchase', 'Xarid'], ['vendor_pay', "Yetk. to'lov"], ['salary', 'Oylik'], ['bonus', 'Bonus'], ['fine', 'Jarima'], ['staff_pay', "Xodimga to'lov"]];
  v.innerHTML = `<div class="card"><div class="presets">${TYPES.map(([k, t]) => `<button class="ghost small ${k === f.type ? 'on' : ''}" data-t="${k}">${t}</button>`).join('')}</div>
    <div class="row" style="margin-top:8px"><label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label></div></div>
    <div class="card table-wrap"><table><thead><tr><th>Hujjat</th><th>Turi</th><th>Vaqt</th><th>Kim / nima</th><th>Kassa</th><th class="num">Summa</th><th>Izoh</th><th></th></tr></thead><tbody>
    ${list.map((d) => `<tr class="${d.status === 'cancelled' ? 'voided' : ''}"><td>${esc(d.label)}</td><td>${esc(d.type_label)}</td><td>${fmtDate(d.doc_date)}</td>
      <td>${esc(d.staff ?? d.vendor ?? d.category ?? (d.from ? `${d.from} → ${d.to}` : ''))}</td><td>${esc(d.cashbox ?? '')}</td><td class="num">${fmtMoney(d.amount)}</td>
      <td class="muted">${esc(d.note ?? '')}${d.cancel_reason ? ` · bekor: ${esc(d.cancel_reason)}` : ''}</td>
      <td>${d.status !== 'cancelled' ? `<button class="ghost small" data-cancel="${d.id}">Bekor</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Hujjat yo\'q</td></tr>'}
    </tbody></table></div>`;
  $$('[data-t]', v).forEach((b) => { b.onclick = () => setHash('fin-docs', { ...f, type: b.dataset.t }); });
  $('#from', v).onchange = (e) => setHash('fin-docs', { ...f, from: e.target.value });
  $('#to', v).onchange = (e) => setHash('fin-docs', { ...f, to: e.target.value });
  $$('[data-cancel]', v).forEach((b) => { b.onclick = () => openForm({ title: 'Bekor qilish', danger: true, submit: 'Bekor qilish',
    intro: '<p class="muted">Hujjat to\'liq teskari yoziladi: kassa, balanslar, ombor va foyda-zarar qaytadi.</p>',
    fields: [{ name: 'reason', label: 'Sabab', required: true }], onSubmit: (d) => finApi('POST', `/docs/${b.dataset.cancel}/cancel`, d) }); });
};

// ------------------------------------------------------------------ vendors
function vendorForm(x = null) {
  let cpId = () => null;
  openForm({ title: x ? 'Yetkazib beruvchi' : 'Yangi yetkazib beruvchi',
    fields: [{ name: 'name', label: 'Nomi', value: x?.name, required: true }, { name: 'phone', label: 'Telefon', value: x?.phone },
      { name: 'note', label: 'Izoh', value: x?.note }, ...(x ? [{ name: 'active', label: 'Faol', type: 'checkbox', value: !!x.active }] : [])],
    onSubmit: (d) => (x ? finApi('PUT', `/vendors/${x.id}`, d) : finApi('POST', '/vendors', { ...d, cpId: cpId() })) });
  if (x) cpLock(x.cp_id); else cpId = cpPicker('vendor');
}
async function purchaseForm(vendorId) {
  const [m, whs, products] = await Promise.all([finMeta(), api('GET', '/warehouses', null, '/api/erp'), api('GET', '/products', null, '/api/erp')]);
  const lines = [{ productId: '', qty: '', price: '' }];
  const dlg = $('#dlg');
  const pOpts = (sel) => `<option value="">— mahsulot —</option>${products.filter((p) => p.kind !== 'milk').map((p) => `<option value="${p.id}" ${String(p.id) === String(sel) ? 'selected' : ''}>${esc(p.name)} (${esc(p.unit)})</option>`).join('')}`;
  dlg.innerHTML = `<form method="dialog" style="width:min(720px, calc(100vw - 32px))"><h2>Xarid (kirim)</h2>
    <label>Qaysi omborga<select name="wh">${whs.filter((w) => w.active).map((w) => `<option value="${w.id}">${esc(w.name)}</option>`).join('')}</select></label>
    <div class="table-wrap"><table><thead><tr><th>Mahsulot</th><th>Miqdor</th><th>1 birlik narxi</th><th class="num">Summa</th><th></th></tr></thead><tbody id="pl"></tbody></table></div>
    <button type="button" class="ghost small" id="addL" style="justify-self:start">+ Qator</button>
    <p>Jami: <b id="tot">0</b></p>
    <div class="row"><label>Hozir to'landi<input name="paid" type="number" step="0.01" min="0" value="0"></label><label>Kassadan<select name="box">${boxOpts(m).map(([id, t]) => `<option value="${id}">${esc(t)}</option>`).join('')}</select></label></div>
    <label>Izoh<input name="note"></label><p class="err" id="dlgErr"></p>
    <div class="actions"><button type="button" class="ghost" value="cancel">Bekor</button><button value="ok">Saqlash</button></div></form>`;
  const form = $('form', dlg);
  const draw = () => {
    $('#pl', dlg).innerHTML = lines.map((l, i) => `<tr data-i="${i}"><td><select data-k="productId">${pOpts(l.productId)}</select></td>
      <td><input data-k="qty" type="number" step="0.001" min="0" value="${esc(l.qty)}" style="width:90px"></td><td><input data-k="price" type="number" step="0.01" min="0" value="${esc(l.price)}" style="width:110px"></td>
      <td class="num">${fmtMoney((Number(l.qty) || 0) * (Number(l.price) || 0))}</td><td><button type="button" class="ghost small" data-del>✕</button></td></tr>`).join('');
    $('#tot', dlg).textContent = fmtMoney(lines.reduce((a, l) => a + (Number(l.qty) || 0) * (Number(l.price) || 0), 0));
  };
  draw();
  $('#pl', dlg).onchange = (e) => { const tr = e.target.closest('tr'); if (tr && e.target.dataset.k) { lines[tr.dataset.i][e.target.dataset.k] = e.target.value; draw(); } };
  $('#pl', dlg).onclick = (e) => { const tr = e.target.closest('tr'); if (tr && e.target.hasAttribute('data-del')) { lines.splice(Number(tr.dataset.i), 1); if (!lines.length) lines.push({ productId: '', qty: '', price: '' }); draw(); } };
  $('#addL', dlg).onclick = () => { lines.push({ productId: '', qty: '', price: '' }); draw(); };
  $('button[value=cancel]', dlg).onclick = () => dlg.close();
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await finApi('POST', '/purchases', { uuid: uuid(), vendorId, warehouseId: Number(form.elements.wh.value), paid: Number(form.elements.paid.value) || 0, cashboxId: Number(form.elements.box.value),
        note: form.elements.note.value || null, lines: lines.filter((l) => l.productId).map((l) => ({ productId: Number(l.productId), qty: Number(l.qty), price: Number(l.price) })) });
      dlg.close(); flash(`${r.label} saqlandi`); route();
    } catch (ex) { $('#dlgErr').textContent = ex.message; }
  };
  dlg.showModal();
}

views.vendors = async (v) => {
  const list = await finApi('GET', '/vendors?all=1');
  v.innerHTML = `<div class="row" style="margin-bottom:12px;justify-content:space-between"><p class="muted" style="margin:0">Xomashyo, idish, xizmat yetkazib beruvchilar. Qarz musbat — biz ularga qarzdormiz.</p>
      ${can('finance.vendors') ? '<button id="newV">+ Yetkazib beruvchi</button>' : ''}</div>
    <div class="card table-wrap"><table><thead><tr><th>Nomi</th><th>Telefon</th><th class="num">Biz qarzdormiz</th></tr></thead><tbody>
    ${list.map((x) => `<tr class="${x.active ? '' : 'voided'}"><td><a href="#vendor?id=${x.id}">${esc(x.name)}</a></td><td>${esc(x.phone ?? '')}</td><td class="num">${fmtMoney(x.balance)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Yo\'q</td></tr>'}
    </tbody></table></div>`;
  $('#newV', v)?.addEventListener('click', () => vendorForm());
};

views.vendor = async (v) => {
  const x = await finApi('GET', `/vendors/${hashParams().get('id')}`);
  const KIND = { purchase: 'Xarid', payment: "To'lov", reversal: 'Bekor qilindi' };
  v.innerHTML = `<p><a href="#vendors">← Yetkazib beruvchilar</a></p>
    <div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">${esc(x.name)}</h2>
      ${can('finance.vendors') ? '<div class="row"><button id="buy">Xarid (kirim)</button><button class="ghost" id="pay">To\'lov</button><button class="ghost" id="edit">Tahrirlash</button></div>' : ''}</div>
      <p>Biz qarzdormiz: <b style="font-size:20px">${fmtMoney(x.balance)}</b> · boshlang'ich ${fmtMoney(x.opening)}</p></div>
    <div class="card table-wrap"><h2>Akt-sverka</h2><table><thead><tr><th>Vaqt</th><th>Amal</th><th class="num">Summa</th><th class="num">Qarz</th></tr></thead><tbody>
      ${x.entries.map((e) => `<tr><td>${fmtDate(e.at)}</td><td>${esc(KIND[e.kind] ?? e.kind)}</td><td class="num">${e.amount > 0 ? '+' : ''}${fmtMoney(e.amount)}</td><td class="num">${fmtMoney(e.balance)}</td></tr>`).join('')}
      <tr><td colspan="3" class="muted">Boshlang'ich qarz</td><td class="num">${fmtMoney(x.opening)}</td></tr></tbody></table></div>
    <div class="card table-wrap"><h2>Hujjatlar</h2><table><tbody>${x.docs.map((d) => `<tr class="${d.status === 'cancelled' ? 'voided' : ''}"><td>${esc(d.label)}</td><td>${esc(d.type_label)}</td><td>${fmtDate(d.doc_date)}</td>
      <td>${d.lines.map((l) => `${esc(l.product)} ${fmtNum(l.qty, 3)} × ${fmtMoney(l.price)}`).join('<br>')}</td><td class="num">${fmtMoney(d.amount)}</td></tr>`).join('') || '<tr><td class="muted">Yo\'q</td></tr>'}</tbody></table></div>`;
  $('#edit', v)?.addEventListener('click', () => vendorForm(x));
  $('#buy', v)?.addEventListener('click', act(() => purchaseForm(x.id)));
  $('#pay', v)?.addEventListener('click', act(async () => {
    const m = await finMeta();
    openForm({ title: `${x.name}: to'lov`, submit: "To'lash", fields: [{ name: 'cashboxId', label: 'Kassadan', type: 'select', options: boxOpts(m) },
      { name: 'amount', label: 'Summa', type: 'number', step: '0.01', min: 0, required: true, value: x.balance > 0 ? x.balance : '' }, methodField(m), { name: 'note', label: 'Izoh' }],
      onSubmit: async (d) => { const r = await finApi('POST', '/vendor-payments', { ...d, vendorId: x.id, uuid: uuid() }); flash(`${r.label} saqlandi`); } });
  }));
};

// ------------------------------------------------------------------ payroll
async function staffAction(kind, u) {
  const m = kind === 'pay' ? await finMeta() : null;
  const T = {
    salary: ['Oklad', null], bonus: ['Bonus', '/bonuses'], fine: ['Jarima', '/fines'], pay: ["Xodimga to'lov", '/staff-payments'], open: ["Boshlang'ich balans", '/staff-openings'],
  }[kind];
  if (kind === 'salary') {
    openForm({ title: `${u.name}: oklad`, intro: '<p class="muted">Har oy shu kuni xodim shu summaga haqdor bo\'ladi (avtomatik). Yangi oklad bugundan hisoblanadi — o\'tgan oylar uchun yozilmaydi. Bo\'sh — oklad yo\'q.</p>',
      fields: [{ name: 'salary', label: 'Oylik oklad', type: 'number', step: '0.01', min: 0, value: u.salary ?? '' }, { name: 'salaryDay', label: 'Har oyning nechanchi kuni (1–28)', type: 'number', min: 1, value: u.salary_day ?? 1 }],
      onSubmit: (d) => finApi('PUT', `/staff/${u.id}/salary`, { salary: d.salary === '' ? null : Number(d.salary), salaryDay: Number(d.salaryDay) }) });
    return;
  }
  const fields = [];
  if (kind === 'pay') fields.push({ name: 'cashboxId', label: 'Kassadan', type: 'select', options: boxOpts(m) });
  fields.push({ name: 'amount', label: kind === 'open' ? "Summa (musbat — xodim qarzdor, manfiy — kompaniya qarzdor)" : 'Summa', type: 'number', step: '0.01', required: true,
    value: kind === 'pay' && u.balance < 0 ? -u.balance : '' });
  if (kind === 'pay') fields.push(methodField(m));
  fields.push({ name: 'note', label: kind === 'fine' ? 'Sabab (masalan "ishga kelmagan, 1 kun")' : kind === 'bonus' ? 'Sabab' : 'Izoh', required: kind === 'fine' || kind === 'bonus' });
  openForm({ title: `${u.name}: ${T[0].toLowerCase()}`, fields, onSubmit: async (d) => { const r = await finApi('POST', T[1], { ...d, userId: u.id, uuid: uuid() }); flash(`${r.label} saqlandi`); } });
}

views.payroll = async (v) => {
  const list = await finApi('GET', '/staff');
  const p = can('finance.payroll');
  v.innerHTML = `<div class="card"><p class="muted" style="margin:0">Balans manfiy — kompaniya xodimga qarzdor (oklad, ishbay haq, bonus); musbat — xodim kompaniyaga qarzdor (jarima, uning aybi bilan yo'qolgan mahsulot, avans).
      Oklad har oy belgilangan kuni avtomatik yoziladi. Kelmagan kunni hozircha "Jarima" bilan ayiring.</p></div>
    <div class="card table-wrap"><table><thead><tr><th>Xodim</th><th>Rol</th><th class="num">Oklad</th><th class="num">Kuni</th><th class="num">Balans</th>${p ? '<th></th>' : ''}</tr></thead><tbody>
    ${list.map((u) => `<tr class="${u.active ? '' : 'voided'}"><td><a href="#staff-fin?id=${u.id}">${esc(u.name)}</a></td><td class="muted">${esc(u.role ?? '')}</td>
      <td class="num">${u.salary ? fmtMoney(u.salary) : '—'}</td><td class="num">${u.salary_day ?? ''}</td><td class="num">${signed(-u.balance)}</td>
      ${p ? `<td style="white-space:nowrap"><button class="ghost small" data-a="salary" data-u="${u.id}">Oklad</button> <button class="ghost small" data-a="bonus" data-u="${u.id}">Bonus</button>
        <button class="ghost small" data-a="fine" data-u="${u.id}">Jarima</button> <button class="small" data-a="pay" data-u="${u.id}">To'lash</button></td>` : ''}</tr>`).join('')}
    </tbody></table><p class="muted">Jadvalda balans kompaniya nuqtai nazaridan: yashil — xodimga to'lanishi kerak.</p></div>`;
  $$('[data-a]', v).forEach((b) => { b.onclick = act(() => staffAction(b.dataset.a, list.find((u) => u.id === Number(b.dataset.u)))); });
};

views['staff-fin'] = async (v) => {
  const u = await finApi('GET', `/staff/${hashParams().get('id')}`);
  const KIND = { salary: 'Oylik', bonus: 'Bonus', fine: 'Jarima', pay: "To'landi", opening: "Boshlang'ich", piece: 'Ishbay haq', writeoff: 'Xodim aybi bilan', inventory: 'Inventarizatsiya kamomadi', production: 'Ishlab chiqarish', reprocess: 'Qayta ishlash', reversal: 'Bekor qilindi' };
  v.innerHTML = `<p><a href="#payroll">← Oylik</a></p>
    <div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">${esc(u.name)}</h2>
      ${can('finance.payroll') ? '<div class="row"><button class="ghost small" data-a="bonus">Bonus</button><button class="ghost small" data-a="fine">Jarima</button><button class="small" data-a="pay">To\'lash</button></div>' : ''}</div>
      <p>${u.balance < 0 ? `Kompaniya xodimga qarzdor: <b style="font-size:20px;color:var(--ok)">${fmtMoney(-u.balance)}</b>` : u.balance > 0 ? `Xodim kompaniyaga qarzdor: <b style="font-size:20px;color:var(--err)">${fmtMoney(u.balance)}</b>` : 'Hisob-kitob yopiq'}
        · oklad ${u.salary ? `${fmtMoney(u.salary)}, har oyning ${u.salary_day}-kuni` : 'yo\'q'}</p></div>
    <div class="card table-wrap"><h2>Hisob varag'i</h2><table><thead><tr><th>Vaqt</th><th>Amal</th><th>Izoh</th><th class="num">Summa</th><th class="num">Balans</th></tr></thead><tbody>
      ${u.entries.map((e) => `<tr><td>${fmtDate(e.at)}</td><td>${esc(KIND[e.kind] ?? e.kind)}</td><td class="muted">${esc(e.note ?? '')}</td><td class="num">${signed(-e.amount)}</td><td class="num">${signed(-e.balance)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Yozuv yo\'q</td></tr>'}
    </tbody></table><p class="muted">Yashil — xodimga yozildi (haqi), qizil — xodimdan ayrildi yoki unga to'landi.</p></div>`;
  $$('[data-a]', v).forEach((b) => { b.onclick = act(async () => staffAction(b.dataset.a, { ...(await finApi('GET', `/staff/${u.id}`)), id: u.id })); });
};

// ------------------------------------------------------------------ profit and loss
views.pnl = async (v) => {
  const q = hashParams();
  const f = { from: q.get('from') || `${todayLocal().slice(0, 7)}-01`, to: q.get('to') || todayLocal() };
  const r = await finApi('GET', `/pnl?from=${f.from}&to=${f.to}`);
  const rows = (kind) => r.rows.filter((x) => x.kind === kind).map((x) => `<tr><td>${esc(x.name)}</td><td class="num">${fmtMoney(x.amount)}</td></tr>`).join('') || '<tr><td class="muted">Yo\'q</td></tr>';
  v.innerHTML = `<div class="card"><div class="row"><label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label></div></div>
    <div class="tiles"><div class="tile"><div class="k">Daromadlar</div><div class="v" style="color:var(--ok)">${fmtMoney(r.income)}</div></div>
      <div class="tile"><div class="k">Xarajatlar</div><div class="v" style="color:var(--err)">${fmtMoney(r.expense)}</div></div>
      <div class="tile"><div class="k">Sof foyda</div><div class="v">${signed(r.net)}</div></div></div>
    <div class="grid2"><div class="card"><h2>Daromadlar</h2><table><tbody>${rows('income')}</tbody></table></div><div class="card"><h2>Xarajatlar</h2><table><tbody>${rows('expense')}</tbody></table></div></div>
    <p class="muted">Sotilgan mahsulot tannarxi (sut, xomashyo, idish, ishbay haq) "Sotilgan mahsulot tannarxi" qatorida. Xonadonlarga to'lovlar sut kirimida tannarxga kiradi.
      Kassadagi "Boshqa" daromad / xarajat turlari (Moliya → Tranzaksiya turlari) shu yerda har biri alohida qator. Tizim moddalari nomi — Ombor → Sozlamalar.</p>`;
  $('#from', v).onchange = (e) => setHash('pnl', { ...f, from: e.target.value });
  $('#to', v).onchange = (e) => setHash('pnl', { ...f, to: e.target.value });
};

GROUPS.splice(GROUPS.findIndex((g) => g[0] === 'reports'), 0, ['finance', 'Moliya']);
PAGES.push(
  ['finance', 'Kassa', ['finance.view', 'finance.cash'], 'finance'],
  ['cash-types', 'Tranzaksiya turlari', ['finance.view', 'finance.cash'], 'finance'],
  ['balances', 'Balanslar', 'finance.view', 'finance'],
  ['fin-docs', 'Hujjatlar', 'finance.view', 'finance'],
  ['vendors', 'Yetkazib beruvchilar', ['finance.vendors', 'finance.view'], 'finance'],
  ['payroll', 'Oylik', ['finance.payroll', 'finance.view'], 'finance'],
  ['pnl', 'Foyda-zarar', 'finance.view', 'finance'],
);
Object.assign(PAGE_PARENT, { cashbox: 'finance', vendor: 'vendors', 'staff-fin': 'payroll' });
