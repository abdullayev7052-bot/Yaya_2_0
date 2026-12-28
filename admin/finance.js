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
  const f = Object.fromEntries(['box', 'dir', 'type', 'party', 'role', 'method', 'by', 'q'].map((k) => [k, q.get(k) || '']));
  f.from = q.get('from') || addDays(todayLocal(), -30); f.to = q.get('to') || todayLocal();
  const qs = new URLSearchParams(Object.entries({ cashboxId: f.box, dir: f.dir, type: f.type, party: f.party, role: f.role, method: f.method, by: f.by, q: f.q, from: f.from, to: f.to, facets: '1' }).filter(([, x]) => x));
  const [o, fd, pend] = await Promise.all([finApi('GET', '/cash'), finApi('GET', `/cash/feed?${qs}`), finApi('GET', '/cash/pending')]);
  const feed = fd.rows; const fc = fd.facets;
  const opt = (list, cur) => list.map((x) => { const [val, txt] = typeof x === 'string' ? [x, x] : [x.id, x.name]; return `<option value="${esc(val)}" ${val === cur ? 'selected' : ''}>${esc(txt)}</option>`; }).join('');
  const sumIn = feed.filter((r) => r.dir === 'in' && !r.cancelled).reduce((s, r) => s + r.amount, 0);
  const sumOut = feed.filter((r) => r.dir === 'out' && !r.cancelled).reduce((s, r) => s + r.amount, 0);
  const narrowed = ['type', 'party', 'role', 'method', 'by', 'q'].some((k) => f[k]);
  const go = (patch) => setHash('finance', { ...f, ...patch });
  const methodsLine = (ms) => ms.map((m) => `<span>${esc(m.name)}: <b>${fmtMoney(m.balance)}</b></span>`).join(' · ');
  v.innerHTML = `<div class="tiles">
      <div class="tile ${f.box ? '' : 'sel'}" data-box="" style="cursor:pointer"><div class="k">Jami kassalarda</div><div class="v">${fmtMoney(o.total)}</div><div class="s">${methodsLine(o.methods)}</div></div>
      ${o.boxes.map((b) => `<div class="tile ${String(b.id) === f.box ? 'sel' : ''}" data-box="${b.id}" style="cursor:pointer"><div class="k">${esc(b.name)}${b.id === o.posCashbox || (!o.posCashbox && b.kind === 'seh') ? ' · oddiy savdo naqdi' : ''}</div>
        <div class="v">${fmtMoney(b.balance)}</div><div class="s">${methodsLine(b.methods)}</div></div>`).join('')}
    </div>
    ${pend.length ? `<div class="card" style="border-color:var(--warn)"><h2 style="margin-top:0">Tasdiq kutayotgan kirimlar · ${pend.length}</h2>
      <p class="muted" style="margin-top:0">Kassaning to'liq mas'uli bo'lmagan xodim kiritgan kirim: to'liq mas'ul <b>Qabul qilish</b>ni bossa kassaga tushadi, <b>Bekor qilish</b>ni bossa tushmaydi.</p>
      <div class="table-wrap"><table><thead><tr><th>Vaqt</th><th>Hujjat</th><th>To'lov turi</th><th>Kontragent</th><th>Kassa</th><th>Kim kiritdi</th><th class="num">Summa</th><th></th></tr></thead><tbody>
      ${pend.map((r) => `<tr data-tx="${esc(r.key)}" style="cursor:pointer"><td>${fmtDate(r.at)}</td><td>${esc(r.label)}</td><td>${esc(r.type ?? '')}</td><td>${esc(r.party ?? '')}</td><td class="muted">${esc(r.cashbox)}</td>
        <td class="muted">${esc(r.by_name ?? String(r.by ?? '').replace(/^user:/, ''))}</td><td class="num"><b style="color:var(--ok)">+${fmtMoney(r.amount)}</b></td>
        <td>${r.canAccept ? '<span class="badge warn">Tasdiqlang</span>' : '<span class="badge">Kutilmoqda</span>'}</td></tr>`).join('')}
      </tbody></table></div></div>` : ''}
    ${o.canCreate ? `<div class="row" style="margin-bottom:12px"><button data-new="in">+ Kirim</button><button data-new="out" class="danger">− Chiqim</button>
      ${o.canTypes ? '<button data-k="move" class="ghost">⇄ Kassadan kassaga</button>' : ''}</div>` : ''}
    <div class="card"><div class="row" style="align-items:flex-end">
      <div class="presets">${[['', 'Hammasi'], ['in', 'Kirim'], ['out', 'Chiqim']].map(([k, t]) => `<button class="ghost small ${k === f.dir ? 'on' : ''}" data-dir="${k}">${t}</button>`).join('')}</div>
      <label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label>
      ${o.canTypes ? '<a href="#cash-types" style="margin-left:auto">Tranzaksiya turlari →</a>' : ''}</div>
      <div class="row" style="align-items:flex-end;margin-top:8px">
        <label style="flex:2;min-width:220px">Qidirish<input id="fq" type="search" value="${esc(f.q)}" placeholder="Hujjat, kontragent, izoh, summa, kim..."></label>
        <label>Kontragent<select id="fparty" data-plain><option value="">Hammasi</option>${opt(fc.parties, f.party)}</select></label>
        <label>Kim sifatida<select id="frole" data-plain><option value="">Hammasi</option>${opt(fc.roles, f.role)}</select></label>
        <label>To'lov turi<select id="ftype" data-plain><option value="">Hammasi</option>${opt(fc.types, f.type)}</select></label>
        <label>To'lov usuli<select id="fmethod" data-plain><option value="">Hammasi</option>${opt(fc.methods, f.method)}</select></label>
        <label>Kim bajardi<select id="fby" data-plain><option value="">Hammasi</option>${opt(fc.people, f.by)}</select></label>
        ${narrowed ? '<button class="ghost small" id="fclear">✕ Filtrlarni tozalash</button>' : ''}</div>
      <p class="muted" style="margin:8px 0 0">${feed.length} ta harakat · Kirim: <b style="color:var(--ok)">+${fmtMoney(sumIn)}</b> · Chiqim: <b style="color:var(--err)">−${fmtMoney(sumOut)}</b> · Farq: <b>${fmtMoney(sumIn - sumOut)}</b> <span style="font-size:12px">(bekor qilinganlar jamiga kirmaydi)</span></p></div>
    <div class="card table-wrap"><table><thead><tr><th>Vaqt</th><th>Hujjat</th><th></th><th>To'lov turi</th><th>To'lov usuli</th><th>Kontragent</th><th>Kassa</th><th>Kim bajardi</th><th class="num">Summa</th></tr></thead><tbody>
      ${feed.map((r) => `<tr class="${r.cancelled ? 'voided' : ''}" data-tx="${esc(r.key)}" style="cursor:pointer"><td>${fmtDate(r.at)}</td><td>${esc(r.label)}</td><td>${dirBadge(r.dir)}</td>
        <td>${esc(r.type ?? '')}${r.type === 'Oddiy savdo' && r.note ? `<div class="muted">Izoh: ${esc(r.note)}</div>` : ''}</td><td>${esc(r.method)}</td><td>${esc(r.party ?? '')}${r.role_label ? ` <span class="muted">(${esc(r.role_label)})</span>` : ''}</td><td class="muted">${esc(r.cashbox)}</td><td>${esc(r.by_name ?? '')}</td>
        <td class="num"><b style="color:${r.dir === 'in' ? 'var(--ok)' : 'var(--err)'}">${r.dir === 'in' ? '+' : '−'}${fmtMoney(r.amount)}</b></td></tr>`).join('')
        || '<tr><td colspan="9" class="muted">Bu davrda harakat yo\'q</td></tr>'}
    </tbody></table></div>
    <div class="card"><h2>Kassalar</h2><table><tbody>
      ${o.boxes.map((b) => `<tr><td><a href="#cashbox?id=${b.id}">${esc(b.name)}</a>${b.is_main ? ' <span class="muted">(asosiy)</span>' : ''}${b.allow_negative ? ' <span class="badge warn">manfiyga ruxsat</span>' : ''}</td><td class="num">${fmtMoney(b.balance)}</td>
        <td>${o.canTypes ? `<button class="ghost small" data-cb="${b.id}">Tahrirlash</button>` : ''}</td></tr>`).join('')}
    </tbody></table>
      <p class="muted">Kompaniyada ikki kassa: Asosiy va Seh. Agentlar qo'lidagi naqd — Agent bo'limida, har agentning kartasida. Agent ilovasidan topshirgani qabul qilingach bu yerga "Agent to'lovi" bo'lib tushadi.
        Oddiy savdoning naqd puli Savdo sozlamalarida tanlangan kassaga tushadi; karta va o'tkazma — Asosiy kassaga.</p></div>
    ${o.canTypes ? '<div class="card" id="pmCard"></div>' : ''}
    ${o.canTypes ? `<p style="text-align:right"><a href="#cash-set${f.box ? `?box=${f.box}` : ''}" class="muted" style="font-size:13px">Kassa balansini o'rnatish →</a></p>` : ''}`;
  $$('[data-box]', v).forEach((t) => { t.onclick = () => go({ box: t.dataset.box }); });
  $$('[data-dir]', v).forEach((b) => { b.onclick = () => go({ dir: b.dataset.dir }); });
  for (const [id, k] of [['ftype', 'type'], ['fparty', 'party'], ['frole', 'role'], ['fmethod', 'method'], ['fby', 'by']]) $(`#${id}`, v).onchange = (e) => go({ [k]: e.target.value });
  $('#fq', v).onchange = (e) => go({ q: e.target.value.trim() });
  $('#fclear', v)?.addEventListener('click', () => go({ type: '', party: '', role: '', method: '', by: '', q: '' }));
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
      <label style="display:flex;flex-direction:row;align-items:flex-start;gap:8px;color:var(--text)"><input type="checkbox" name="allowNegative" style="width:auto;margin-top:3px" ${cb.allow_negative ? 'checked' : ''}>
        <span>Manfiyga tushishi mumkin<br><span class="muted" style="font-size:13px">Yoqilsa, kassada pul yetmasa ham chiqim, o'tkazma va to'lov qilinadi (qoldiq minusga tushadi). O'chiq bo'lsa, tanlangan to'lov usulida pul yetishi shart.</span></span></label>
      <div id="keepEd"></div>
      <p class="err" id="dlgErr"></p><div class="actions"><button type="button" class="ghost" value="cancel">Bekor</button><button value="ok">Saqlash</button></div></form>`;
    const form = $('form', dlg); $('button[value=cancel]', dlg).onclick = () => dlg.close();
    const readKeepers = keeperEditor($('#keepEd', dlg), 'cashbox', staff, cb.keepers ?? []);
    form.onsubmit = async (e) => { e.preventDefault();
      try { await finApi('PATCH', `/cashboxes/${cb.id}`, { name: form.elements.name.value, allowNegative: form.elements.allowNegative.checked, keepers: readKeepers() }); dlg.close(); route(); } catch (ex) { $('#dlgErr').textContent = ex.message; } };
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

// Kassa balansini o'rnatish (panel only): pick a cashbox, write the real money per payment
// method; the difference goes into the feed as "Kassa to'g'rilanishi".
views['cash-set'] = async (v) => {
  if (!can('finance.cash')) { v.innerHTML = '<p class="muted">Ruxsat yo\'q</p>'; return; }
  const q = hashParams();
  const o = await finApi('GET', '/cash');
  const st = { box: Number(q.get('box')) || null, real: {} };
  v.innerHTML = `<p><a href="#finance">← Kassa</a></p>
    <div class="card"><h2>Kassa balansini o'rnatish</h2>
      <div class="muted" style="font-size:13px;margin-bottom:6px">Kassani tanlang</div>
      <div class="presets" id="boxes">${o.boxes.map((b) => `<button type="button" class="ghost" data-b="${b.id}">${esc(b.name)} <span class="muted">${fmtMoney(b.balance)}</span></button>`).join('')}</div>
      <label style="margin-top:10px">Izoh<input id="note" maxlength="300" placeholder="Masalan: kassa sanaldi"></label></div>
    <div class="card" id="tbl"></div>`;
  const draw = () => {
    $$('[data-b]', v).forEach((b) => b.classList.toggle('on', Number(b.dataset.b) === st.box));
    const box = o.boxes.find((b) => b.id === st.box);
    if (!box) { $('#tbl', v).innerHTML = '<p class="muted">Yuqoridan kassani tanlang.</p>'; return; }
    const diff = (m) => (st.real[m.id] === undefined || st.real[m.id] === '' ? null : Number(st.real[m.id]) - m.balance);
    const total = () => box.methods.reduce((s, m) => s + (diff(m) ?? 0), 0);
    $('#tbl', v).innerHTML = `<h2>${esc(box.name)}</h2><div class="table-wrap"><table><thead><tr><th>To'lov usuli</th><th class="num">Tizimda</th><th class="num">Real</th><th class="num">Farq</th></tr></thead><tbody>
      ${box.methods.map((m) => `<tr data-m="${m.id}"><td><b>${esc(m.name)}</b></td><td class="num">${fmtMoney(m.balance)}</td>
        <td class="num"><input type="number" step="1" min="0" inputmode="decimal" data-r value="${esc(st.real[m.id] ?? '')}" placeholder="${esc(String(m.balance))}" style="width:160px;text-align:right"></td>
        <td class="num" data-d>${diff(m) == null ? '' : signed(diff(m))}</td></tr>`).join('')}
      <tr><td colspan="3"><b>Jami farq</b></td><td class="num"><b id="tot">${signed(total())}</b></td></tr></tbody></table></div>
      <p class="muted">Real — kassada hozir haqiqatda bor pul. Bo'sh qoldirilgan usul o'zgarmaydi. Farq Kassa harakatlarida <b>"Kassa to'g'rilanishi"</b> bo'lib yoziladi va kassa shu summadan davom etadi.</p>
      <p class="err" id="err"></p>
      <div class="row" style="justify-content:flex-end"><button class="ghost" id="back">Bekor qilish</button><button id="save">Saqlash</button></div>`;
    $('#tbl', v).oninput = (e) => {
      const tr = e.target.closest('tr[data-m]'); if (!tr) return;
      const m = box.methods.find((x) => x.id === Number(tr.dataset.m));
      st.real[m.id] = e.target.value;
      $('[data-d]', tr).innerHTML = diff(m) == null ? '' : signed(diff(m));
      $('#tot', v).innerHTML = signed(total());
    };
    $('#back', v).onclick = () => setHash('finance', {});
    $('#save', v).onclick = act(async () => {
      $('#err', v).textContent = '';
      const lines = box.methods.filter((m) => st.real[m.id] !== undefined && st.real[m.id] !== '').map((m) => ({ methodId: m.id, target: Number(st.real[m.id]) }));
      if (!lines.length) { $('#err', v).textContent = 'Kamida bitta real summani yozing'; return; }
      const d = await finApi('POST', '/cash/set', { uuid: uuid(), cashboxId: box.id, note: $('#note', v).value || null, lines });
      flash(`${d.label} saqlandi: ${box.name} to'g'rilandi`);
      setHash('finance', { box: box.id });
    });
  };
  $$('[data-b]', v).forEach((b) => { b.onclick = () => { st.box = Number(b.dataset.b); st.real = {}; draw(); }; });
  draw();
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
    ${d.status === 'pending' ? `<p style="margin:0"><span class="badge warn">Kutilmoqda</span> <span class="muted">${esc(d.cashbox ?? '')} to'liq mas'uli qabul qilishi kerak</span></p>` : ''}
    ${d.status === 'rejected' ? `<p class="err" style="margin:0">Qabul qilinmadi${d.cancel_reason ? `: ${esc(d.cancel_reason)}` : ''}</p>` : ''}
    ${d.accepted_by ? `<p class="muted" style="margin:0">Qabul qildi: ${esc(d.accepted_by_name ?? String(d.accepted_by).replace(/^user:/, ''))}</p>` : ''}
    ${d.cancelled && d.status !== 'rejected' ? `<p class="err" style="margin:0">Bekor qilingan${d.cancelled_at ? ` · ${fmtDate(d.cancelled_at)}` : ''}${d.cancel_reason ? `: ${esc(d.cancel_reason)}` : ''}</p>` : ''}
    <table><tbody>${row('Hujjat', esc(d.label))}${row("To'lov turi", esc(d.type ?? ''))}${row("To'lov usuli", esc(d.method ?? ''))}${row('Kassa', esc(d.cashbox ?? ''))}
      ${row('Kontragent', d.party ? `${esc(d.party)}${d.role_label ? ` <span class="muted">(${esc(d.role_label)})</span>` : ''}` : d.role_label ? esc(d.role_label) : '')}
      ${row('Vaqt', fmtDate(d.at))}${row('Kim bajardi', esc(d.by_name ?? (d.by ?? '').replace(/^user:/, '')))}${d.cancelled && d.cancelled_by_name ? row('Kim bekor qildi', esc(d.cancelled_by_name)) : ''}${row('Izoh', esc(d.note ?? ''))}</tbody></table>
    ${bal}
    ${d.hint ? `<p class="muted" style="margin:0">${esc(d.hint)}</p>` : ''}
    <p class="err" id="dlgErr"></p>
    <div class="actions">${d.canAccept ? '<button type="button" class="danger" id="txReject">Bekor qilish</button><button type="button" id="txAccept">Qabul qilish</button>' : ''}${d.canCancel ? '<button type="button" class="danger" id="txCancel">Bekor qilish</button>' : ''}<button type="button" class="ghost" value="cancel">Yopish</button></div></form>`;
  $('#txAccept', dlg)?.addEventListener('click', act(async () => {
    try { const r = await finApi('POST', `/cash/feed/${encodeURIComponent(key)}/accept`, {}); dlg.close(); flash(`${r.label} qabul qilindi — kassaga tushdi`); route(); } catch (ex) { $('#dlgErr', dlg).textContent = ex.message; }
  }));
  $('#txReject', dlg)?.addEventListener('click', () => {
    dlg.close();
    openForm({ title: `${d.label} — bekor qilish`, danger: true, submit: 'Bekor qilish', intro: '<p class="muted">Kirim qabul qilinmaydi, kassaga tushmaydi — kerak bo&#39;lsa qaytadan kiritiladi.</p>',
      fields: [{ name: 'reason', label: 'Sabab (ixtiyoriy)' }], onSubmit: (x) => finApi('POST', `/cash/feed/${encodeURIComponent(key)}/reject`, x) });
  });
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
  const presetType = preset.role ? types.find((t) => t.role === preset.role) : null;
  const boxSel = preset.cashboxId || o.boxes.find((b) => b.id === o.defaultCashbox)?.id || o.boxes.find((b) => b.my === 'full')?.id || o.boxes.find((b) => b.is_main)?.id || o.boxes[0]?.id;
  const dlg = $('#dlg');
  sideDialog(dlg);
  dlg.innerHTML = `<form method="dialog"><h2>${dir === 'in' ? 'Yangi kirim' : 'Yangi chiqim'}</h2>
    <label>Kassa<select name="box">${o.boxes.map((b) => `<option value="${b.id}" ${b.id === boxSel ? 'selected' : ''}>${esc(b.name)} (${fmtMoney(b.balance)})</option>`).join('')}</select></label>
    <label>To'lov turi<select name="type">${types.map((t) => `<option value="${t.id}" ${t.id === presetType?.id ? 'selected' : ''}>${esc(t.name)}${t.role ? ` — ${esc(t.role_label)}` : ''}</option>`).join('')}</select></label>
    ${types.length ? '' : '<p class="err">Bu yo\'nalishda tur yo\'q — Tranzaksiya turlarida qo\'shing.</p>'}
    <div id="partyBox" hidden><label><span id="partyLbl">Kontragent</span><input id="pq" placeholder="ism yoki telefon" autocomplete="off"></label>
      <div id="plist" hidden style="max-height:220px;overflow:auto;border:1px solid var(--line);border-radius:8px"></div><div id="psel" class="muted"></div></div>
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
    // only the search hits are listed; once one is picked the list closes (just the pick shows)
    $$('[data-p]', dlg).forEach((el) => { el.onclick = () => { st.party = st.list.find((p) => p.id === Number(el.dataset.p)); $('#plist', dlg).hidden = true; $('#pq', dlg).value = st.party.name; drawAfter(); $('#psel', dlg).innerHTML = `Tanlandi: <b>${esc(st.party.name)}</b> · balans ${signed(st.party.balance)}`; }; });
  };
  let timer = null;
  const search = async () => {
    const t = type(); const qq = $('#pq', dlg).value.trim();
    if (!t?.role || !qq || qq === st.party?.name) { $('#plist', dlg).hidden = true; return; }
    st.list = await finApi('GET', `/cash/parties?role=${t.role}&q=${encodeURIComponent(qq)}`); drawList(); $('#plist', dlg).hidden = false;
  };
  const onType = () => {
    const t = type(); st.party = null; $('#psel', dlg).innerHTML = '';
    $('#partyBox', dlg).hidden = !t?.role;
    if (t?.role) { $('#partyLbl', dlg).textContent = t.role_label; $('#pq', dlg).value = ''; $('#plist', dlg).hidden = true; }
    drawAfter();
  };
  form.elements.type.onchange = onType;
  $('#pq', dlg).oninput = () => { if (st.party && $('#pq', dlg).value !== st.party.name) { st.party = null; $('#psel', dlg).innerHTML = ''; drawAfter(); } clearTimeout(timer); timer = setTimeout(search, 250); };
  $$('[data-m]', dlg).forEach((b) => { b.onclick = () => { st.methodId = Number(b.dataset.m); drawMethods(); }; });
  form.elements.amount.oninput = drawAfter;
  drawMethods(); onType();
  if (presetType && preset.party) {
    st.party = preset.party; st.list = [preset.party];
    $('#pq', dlg).value = preset.party.name; drawAfter();
    $('#psel', dlg).innerHTML = `Tanlandi: <b>${esc(preset.party.name)}</b> · balans ${signed(preset.party.balance)}`;
    setTimeout(() => form.elements.amount.focus(), 50);
  }
  $('button[value=cancel]', dlg).onclick = () => dlg.close();
  // one UUID for this form: pressed twice, or sent again after "Ikkinchi marta yozilsinmi?", it is one payment
  const txId = uuid(); let busy = false;
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const t = type();
    if (t?.role && !st.party) { $('#dlgErr', dlg).textContent = `${t.role_label}ni tanlang`; return; }
    const btn = form.querySelector('button[value=ok]');
    const body = { uuid: txId, direction: dir, typeId: t?.id, cashboxId: Number(form.elements.box.value), methodId: st.methodId,
      amount: Number(form.elements.amount.value), partyId: st.party?.id ?? null, note: form.elements.note.value || null };
    busy = true; if (btn) btn.disabled = true; $('#dlgErr', dlg).textContent = '';
    try {
      let r;
      try { r = await finApi('POST', '/cash/tx', body); } catch (ex) {
        if (!ex.data?.details?.dup || !confirm(ex.message)) throw ex;
        r = await finApi('POST', '/cash/tx', { ...body, force: true });
      }
      dlg.close(); flash(r.status === 'pending' ? `${r.label} kutilmoqda — ${r.cashbox} to'liq mas'uli tasdiqlashi kerak` : `${r.label} saqlandi`); route();
    } catch (ex) { $('#dlgErr', dlg).textContent = ex.data?.details?.dup ? 'Yozilmadi: bu to\'lov allaqachon bor.' : ex.message; } finally { busy = false; if (btn) btn.disabled = false; }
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
      <td class="muted">${t.role ? `${esc(t.role_label)} balansi o'zgaradi` : t.pnl ? `<b style="color:var(--text)">${esc(t.pnl_label)}</b> — Foyda-zararda "${esc(t.name)}"` : 'Faqat kassa (Foyda-zararga yozilmaydi)'}</td>
      <td class="row">${manage ? `<button class="ghost small" data-ed="${t.id}">Tahrirlash</button>${t.active ? `<button class="ghost small" data-del="${t.id}">🗑</button>` : ''}` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Yo\'q</td></tr>'}
    </tbody></table></div></div>`;
  v.innerHTML = `<p><a href="#finance">← Kassa</a></p><div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Tranzaksiya turlari</h2>${manage ? '<button id="add">+ Tur</button>' : ''}</div>
    <p class="muted">Kassada har bir Kirim / Chiqim shu turlardan biri bilan yoziladi. "Kontragent" turida tegishli bo'lim (Mijoz, Ta'minotchi, Xodim, Agent, Xonadon) tanlanadi va
      o'sha kontragentning balansi o'zgaradi. "Boshqa" turda <b>Daromad moddasi</b> (Kirim) yoki <b>Xarajat moddasi</b> (Chiqim) belgilansa, tur nomi Foyda-zararda alohida qator bo'ladi;
      belgilanmasa — faqat kassa kirdi-chiqdisida ko'rinadi. Belgini istalgan payt yoqib-o'chirish mumkin: o'sha paytdan keyingi yozuvlarga ta'sir qiladi, eskilari o'zgarmaydi.
      Ishlatilgan tur o'chirilmaydi — faqat o'chirib qo'yiladi (eski yozuvlarda nomi qoladi), uning yo'nalishi va bo'limi o'zgarmaydi.
      Agentlar ilovada yozadigan xarajat turlari bu yerda emas: Agent → <a href="#agent-expense-types">Xarajat turlari</a>.</p></div>
    <div class="grid2">${table('in')}${table('out')}</div>`;
  if (!manage) return;
  const form = (t = null) => openForm({ title: t ? `${t.name} — tahrirlash` : 'Yangi tranzaksiya turi',
    fields: [{ name: 'name', label: 'Nomi', value: t?.name, required: true },
      { name: 'direction', label: "Yo'nalishi", type: 'select', options: [['in', 'Kirim'], ['out', 'Chiqim']], value: t?.direction ?? 'out' },
      { name: 'role', label: 'Kim', type: 'select', options: who, value: t?.role ?? '' },
      { name: 'pnl', type: 'checkbox', value: t ? !!t.pnl : false,
        label: t ? `${t.direction === 'in' ? 'Daromad moddasi' : 'Xarajat moddasi'} — Foyda-zararga yozilsin (faqat "Boshqa")` : 'Daromad / Xarajat moddasi — Foyda-zararga yozilsin (faqat "Boshqa": Kirim → daromad, Chiqim → xarajat)' },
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
  const TYPE = { cash_tx: 'Kirim / Chiqim', sale: 'Sotuv', payment: "Mijoz to'lovi (eski)", expense: 'Xarajat', income: 'Boshqa kirim', cash_move: "O'tkazma", cash_open: "Boshlang'ich", purchase: 'Xarid', vendor_pay: "Yetkazib beruvchiga", staff_pay: "Xodimga to'lov", cash_count: "Kassa sanog'i", cash_set: "Kassa to'g'rilanishi" };
  const KIND = { household: "Xonadonga to'lov (sut)", household_void: "Xonadon to'lovi bekor qilindi" };
  v.innerHTML = `<p><a href="#finance">← Kassa</a></p>
    <div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">${esc(c.name)}</h2>
      ${can('finance.cash') ? `<div class="row"><button data-new="in" class="small">+ Kirim</button><button data-new="out" class="small danger">− Chiqim</button><button data-k="move" class="ghost small">⇄ O'tkazma</button></div>` : ''}</div>
      <div class="row" style="margin-top:8px"><label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label></div></div>
    <div class="tiles"><div class="tile"><div class="k">Davr boshida</div><div class="v">${fmtMoney(c.before)}</div></div><div class="tile"><div class="k">Kirim</div><div class="v" style="color:var(--ok)">${fmtMoney(c.in)}</div></div>
      <div class="tile"><div class="k">Chiqim</div><div class="v" style="color:var(--err)">${fmtMoney(c.out)}</div></div><div class="tile"><div class="k">Davr oxirida</div><div class="v">${fmtMoney(c.after)}</div></div></div>
    <div class="card table-wrap"><table><thead><tr><th>Vaqt</th><th>Amal</th><th>To'lov turi</th><th>Izoh</th><th class="num">Summa</th><th class="num">Qoldiq</th></tr></thead><tbody>
      ${c.entries.map((e) => `<tr><td>${fmtDate(e.at)}</td><td>${esc(e.agent_pay ? "Agent to'lovi" : TYPE[e.type] ?? KIND[e.kind] ?? e.type ?? '')}${e.kind === 'reversal' ? ' <span class="muted">(bekor)</span>' : ''}</td><td>${esc(e.method ?? '')}</td>
        <td class="muted">${esc(e.note ?? '')}</td><td class="num">${signed(e.amount)}</td><td class="num">${fmtMoney(e.balance)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Bu davrda harakat yo\'q</td></tr>'}
    </tbody></table></div>`;
  $('#from', v).onchange = (e) => setHash('cashbox', { id, ...f, from: e.target.value });
  $('#to', v).onchange = (e) => setHash('cashbox', { id, ...f, to: e.target.value });
  $$('[data-k]', v).forEach((b) => { b.onclick = act(() => cashForm(b.dataset.k, { cashboxId: Number(id) })); });
  $$('[data-new]', v).forEach((b) => { b.onclick = act(() => cashTxForm(b.dataset.new, { cashboxId: Number(id) })); });
};

views['fin-docs'] = async (v) => {
  const q = hashParams();
  const f = { type: q.get('type') || '', from: q.get('from') || addDays(todayLocal(), -30), to: q.get('to') || todayLocal() };
  const list = await finApi('GET', `/docs?${new URLSearchParams(Object.entries(f).filter(([, x]) => x))}`);
  const TYPES = [['', 'Hammasi'], ['cash_tx', 'Kirim / Chiqim'], ['expense', 'Xarajat (eski)'], ['income', 'Kirim (eski)'], ['cash_move', "O'tkazma"], ['purchase', 'Xarid'], ['vendor_pay', "Yetk. to'lov"], ['salary', 'Oylik'], ['bonus', 'Bonus'], ['fine', 'Jarima'], ['staff_pay', "Xodimga to'lov"]];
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
    <label ${whs.some((w) => w.common) ? 'hidden' : ''}>Qaysi omborga<select name="wh">${whs.filter((w) => w.active).map((w) => `<option value="${w.id}">${esc(w.name)}</option>`).join('')}</select></label>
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
  const rows = (kind) => r.rows.filter((x) => x.kind === kind).map((x) => (x.parts ? `<tr data-parts style="cursor:pointer"><td><span data-arr>▸</span> ${esc(x.name)}</td><td class="num">${fmtMoney(x.amount)}</td></tr>
      ${x.parts.map((p) => `<tr data-part hidden><td class="muted" style="padding-left:28px">${esc(p.name)}</td><td class="num muted">${fmtMoney(p.amount)}</td></tr>`).join('')}
      <tr data-part hidden><td colspan="2" style="padding-left:28px"><a href="#sales-reports?tab=expenses&from=${f.from}&to=${f.to}">Agentlar bo'yicha batafsil →</a></td></tr>`
    : `<tr><td>${esc(x.name)}</td><td class="num">${fmtMoney(x.amount)}</td></tr>`)).join('') || '<tr><td class="muted">Yo\'q</td></tr>';
  v.innerHTML = `<div class="card"><div class="row"><label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label></div></div>
    <div class="tiles"><div class="tile"><div class="k">Daromadlar</div><div class="v" style="color:var(--ok)">${fmtMoney(r.income)}</div></div>
      <div class="tile"><div class="k">Xarajatlar</div><div class="v" style="color:var(--err)">${fmtMoney(r.expense)}</div></div>
      <div class="tile"><div class="k">Sof foyda</div><div class="v">${signed(r.net)}</div></div></div>
    <div class="grid2"><div class="card"><h2>Daromadlar</h2><table><tbody>${rows('income')}</tbody></table></div><div class="card"><h2>Xarajatlar</h2><table><tbody>${rows('expense')}</tbody></table></div></div>
    <p class="muted">Sotilgan mahsulot tannarxi (sut, xomashyo, idish, ishbay haq) "Sotilgan mahsulot tannarxi" qatorida. Xonadonlarga to'lovlar sut kirimida tannarxga kiradi.
      Kassadagi "Boshqa" daromad / xarajat turlari (Moliya → Tranzaksiya turlari) shu yerda har biri alohida qator. Agentlarning qabul qilingan xarajatlari bitta "Agent harajati" qatorida: bosilsa turlari (Yoqilg'i, Moy almashtirish...) ochiladi.</p>`;
  $$('[data-parts]', v).forEach((tr) => { tr.onclick = () => { const on = $('[data-arr]', tr).textContent === '▸'; $('[data-arr]', tr).textContent = on ? '▾' : '▸'; for (let x = tr.nextElementSibling; x?.dataset.part !== undefined; x = x.nextElementSibling) x.hidden = !on; }; });
  $('#from', v).onchange = (e) => setHash('pnl', { ...f, from: e.target.value });
  $('#to', v).onchange = (e) => setHash('pnl', { ...f, to: e.target.value });
};


// ------------------------------------------------------------------ Balanslar
// Every counterparty balance in one place (+ they owe us, − we owe them). Xonadonlar,
// Ta'minotchilar, Xodimlar: "To'lov qilish" opens the Kassa Chiqim panel preset; Mijozlar:
// "Pul olish" opens the Kirim panel preset (Asosiy kassa). An agent pays from their app. No "add new" here.
const BAL_ROLES = {
  household: ['bal-households', 'Xonadonlar', 'out', "To'lov qilish", (r) => `#supplier?id=${r.id}`],
  vendor: ['bal-vendors', "Ta'minotchilar", 'out', "To'lov qilish", (r) => `#vendor?id=${r.id}`],
  person: ['bal-persons', 'Mijozlar', 'in', 'Pul olish', (r) => `#customer?id=${r.id}`],
  agent: ['bal-agents', 'Agentlar', null, null, (r) => `#agent-statement?id=${r.id}`],
  staff: ['bal-staff', 'Xodimlar', 'out', "To'lov qilish", (r) => `#staff-fin?id=${r.id}`],
};
const balTiles = (t) => `<div class="tiles">
  <div class="tile"><div class="k">Bizga qarz (qarzdorlik)</div><div class="v" style="color:var(--ok)">${fmtMoney(t.theyOwe)}</div><div class="s">${t.debtors} ta</div></div>
  <div class="tile"><div class="k">Biz qarzmiz (haqdorlik)</div><div class="v" style="color:var(--err)">${fmtMoney(t.weOwe)}</div><div class="s">${t.creditors} ta</div></div>
  <div class="tile"><div class="k">Umumiy balans</div><div class="v">${signed(t.net)}</div><div class="s">+ bizga qarz, − biz qarzmiz</div></div></div>`;
const balFilter = (rows, f) => rows.filter((r) => (f === 'debt' ? r.balance > 0.004 : f === 'credit' ? r.balance < -0.004 : f === 'zero' ? Math.abs(r.balance) < 0.005 : true));
const balChips = (f) => `<div class="presets">${[['', 'Hammasi'], ['debt', 'Bizga qarzlar'], ['credit', 'Biz qarzmiz'], ['zero', 'Nol']].map(([k, t]) => `<button class="ghost small ${k === f ? 'on' : ''}" data-f="${k}">${t}</button>`).join('')}</div>`;
for (const [role, [hash, title, dir, btn, link]] of Object.entries(BAL_ROLES)) {
  views[hash] = async (v) => {
    const q = hashParams();
    const f = { q: q.get('q') || '', f: q.get('f') || '' };
    const d = await finApi('GET', `/balances/role/${role}?q=${encodeURIComponent(f.q)}`);
    const pay = !!dir && can('finance.cash');
    const rows = balFilter(d.rows, f.f);
    v.innerHTML = `${balTiles(d.totals)}
      <div class="card"><div class="row" style="align-items:center"><h2 style="margin:0">${title} <span class="muted">(${rows.length})</span></h2>
        <input id="q" value="${esc(f.q)}" placeholder="Ism yoki telefon" style="flex:1;min-width:180px">${balChips(f.f)}</div></div>
      <div class="card table-wrap"><table><thead><tr><th>№</th><th>${CP_ROLE_ONE[role]}</th><th>Telefon</th>${role === 'household' ? '<th class="num">Olingan</th><th class="num">To\'langan</th><th>Oxirgi to\'lov</th>' : ''}<th class="num">Balans</th>${pay ? '<th></th>' : ''}</tr></thead><tbody>
        ${rows.map((r, i) => `<tr class="${r.active ? '' : 'voided'}"><td>${i + 1}</td><td><a href="${link(r)}">${esc(r.name)}</a></td><td class="muted">${esc(r.phone ?? '')}</td>
          ${role === 'household' ? `<td class="num">${fmtMoney(r.purchased)}</td><td class="num">${fmtMoney(r.paid)}</td><td class="muted">${esc(fmtDate(r.last_payment).slice(0, 10))}</td>` : ''}
          <td class="num"><b>${signed(r.balance)}</b></td>${pay ? `<td><button class="small ${dir === 'in' ? '' : 'ghost'}" data-pay="${r.id}">${btn}</button></td>` : ''}</tr>`).join('')
          || `<tr><td colspan="8" class="muted">Topilmadi</td></tr>`}
      </tbody></table></div>`;
    let t;
    $('#q', v).oninput = (e) => { clearTimeout(t); t = setTimeout(() => setHash(hash, { ...f, q: e.target.value }), 400); };
    if (f.q) { $('#q', v).focus(); $('#q', v).setSelectionRange(f.q.length, f.q.length); }
    $$('[data-f]', v).forEach((b) => { b.onclick = () => setHash(hash, { ...f, f: b.dataset.f }); });
    $$('[data-pay]', v).forEach((b) => { b.onclick = act(() => { const r = d.rows.find((x) => x.id === Number(b.dataset.pay)); return cashTxForm(dir, { role, party: { id: r.id, name: r.name, balance: r.balance } }); }); });
  };
}
const CP_ROLE_ONE = { household: 'Xonadon', vendor: "Ta'minotchi", person: 'Mijoz', agent: 'Agent', staff: 'Xodim' };

views['bal-cps'] = async (v) => {
  const q = hashParams();
  const f = { q: q.get('q') || '', f: q.get('f') || '' };
  const d = await finApi('GET', `/balances/counterparties?q=${encodeURIComponent(f.q)}`);
  const rows = balFilter(d.rows, f.f);
  v.innerHTML = `${balTiles(d.totals)}
    <div class="card"><div class="row" style="align-items:center"><h2 style="margin:0">Kontragentlar <span class="muted">(${rows.length})</span></h2>
      <input id="q" value="${esc(f.q)}" placeholder="Ism, telefon yoki manzil" style="flex:1;min-width:180px">${balChips(f.f)}</div>
      <p class="muted" style="margin:6px 0 0">Har bir kontragentning umumiy balansi — barcha rollari (xonadon, mijoz, ta'minotchi, xodim, agent) birga.</p></div>
    <div class="card table-wrap"><table><thead><tr><th>№</th><th>Kontragent</th><th>Telefon</th><th>Kim</th><th class="num">Umumiy balans</th></tr></thead><tbody>
      ${rows.map((r, i) => `<tr class="${r.active ? '' : 'voided'}"><td>${i + 1}</td><td><a href="#counterparty?key=${r.key}">${esc(r.name)}</a></td><td class="muted">${esc(r.phone ?? '')}</td>
        <td class="muted">${esc(r.roles.join(', '))}</td><td class="num"><b>${signed(r.balance)}</b></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Topilmadi</td></tr>'}
    </tbody></table></div>`;
  let t;
  $('#q', v).oninput = (e) => { clearTimeout(t); t = setTimeout(() => setHash('bal-cps', { ...f, q: e.target.value }), 400); };
  if (f.q) { $('#q', v).focus(); $('#q', v).setSelectionRange(f.q.length, f.q.length); }
  $$('[data-f]', v).forEach((b) => { b.onclick = () => setHash('bal-cps', { ...f, f: b.dataset.f }); });
};

// Balanslarni o'rnatish: the documents, a new one, and one opened.
views['bal-set'] = async (v) => {
  const q = hashParams();
  if (q.get('new')) return balSetNew(v);
  if (q.get('id')) return balSetView(v, Number(q.get('id')));
  const f = { from: q.get('from') || addDays(todayLocal(), -90), to: q.get('to') || todayLocal() };
  const list = await finApi('GET', `/balance-sets?from=${f.from}&to=${f.to}`);
  const manage = can('finance.cash') || can('staff.manage');
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Balanslarni o'rnatish</h2>
      ${manage ? '<button id="new">+ Yaratish</button>' : ''}</div>
    <p class="muted">Kontragent balansida xato bo'lsa to'g'rilash yoki ishlab turgan biznesni boshlashda hozirgi balanslarni kiritish uchun. Bir hujjatda bir nechta kontragent;
      shu paytdan balans yozilgan "haqiqat"dan davom etadi. <b>+ bizga qarz, − biz qarzmiz.</b></p>
    <div class="row"><label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label></div></div>
    <div class="card table-wrap"><table><thead><tr><th>Hujjat</th><th>Sana va vaqt</th><th>Kontragentlar</th><th class="num">Jami farq</th><th>Izoh</th><th>Kim</th></tr></thead><tbody>
      ${list.map((d) => `<tr class="${d.status === 'cancelled' ? 'voided' : ''}" data-id="${d.id}" style="cursor:pointer"><td><a href="#bal-set?id=${d.id}">${esc(d.label)}</a></td><td>${fmtDate(d.at)}</td>
        <td>${esc(d.lines.slice(0, 3).map((l) => `${l.name} (${l.role_label}): ${fmtMoney(l.target)}`).join('; '))}${d.lines.length > 3 ? ` <span class="muted">va yana ${d.lines.length - 3} ta</span>` : ''}</td>
        <td class="num">${signed(d.diff)}</td><td class="muted">${esc(d.note ?? '')}${d.cancel_reason ? ` · bekor: ${esc(d.cancel_reason)}` : ''}</td><td class="muted">${esc((d.by ?? '').replace(/^user:/, ''))}</td></tr>`).join('')
        || '<tr><td colspan="6" class="muted">Hujjat yo\'q</td></tr>'}
    </tbody></table></div>`;
  $('#new', v)?.addEventListener('click', () => setHash('bal-set', { new: 1 }));
  $('#from', v).onchange = (e) => setHash('bal-set', { ...f, from: e.target.value });
  $('#to', v).onchange = (e) => setHash('bal-set', { ...f, to: e.target.value });
};
async function balSetView(v, id) {
  const d = await finApi('GET', `/balance-sets/${id}`);
  const manage = can('finance.cash') || can('staff.manage');
  v.innerHTML = `<p><a href="#bal-set">← Balanslarni o'rnatish</a></p>
    <div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">${esc(d.label)}${d.status === 'cancelled' ? ' <span class="badge error">bekor qilingan</span>' : ''}</h2>
      ${manage && d.status !== 'cancelled' ? '<button class="danger" id="cancel">Bekor qilish</button>' : ''}</div>
      <p class="muted">${fmtDate(d.at)} · ${esc((d.by ?? '').replace(/^user:/, ''))}${d.note ? ` · ${esc(d.note)}` : ''}${d.cancel_reason ? ` · <span class="err">bekor: ${esc(d.cancel_reason)}</span>` : ''}</p></div>
    <div class="card table-wrap"><table><thead><tr><th>№</th><th>Kontragent</th><th>Kim</th><th class="num">Edi (tizimda)</th><th class="num">Haqiqat</th><th class="num">Farqi</th></tr></thead><tbody>
      ${d.lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.name)}</td><td class="muted">${esc(l.role_label)}</td><td class="num">${signed(l.before)}</td><td class="num"><b>${signed(l.target)}</b></td><td class="num">${signed(l.diff)}</td></tr>`).join('')}
      <tr><td colspan="5"><b>Jami farq</b></td><td class="num"><b>${signed(d.diff)}</b></td></tr></tbody></table></div>`;
  $('#cancel', v)?.addEventListener('click', () => openForm({ title: `${d.label} — bekor qilish`, danger: true, submit: 'Bekor qilish',
    intro: '<p class="muted">Har bir kontragent balansi o\'sha farqqa qaytariladi.</p>', fields: [{ name: 'reason', label: 'Sabab', required: true }],
    onSubmit: (x) => finApi('POST', `/balance-sets/${d.id}/cancel`, x) }));
}
async function balSetNew(v) {
  const lines = []; // { role, role_label, id, name, phone, balance, target }
  v.innerHTML = `<p><a href="#bal-set">← Balanslarni o'rnatish</a></p>
    <div class="card"><h2>Yangi: balanslarni o'rnatish</h2><label>Izoh<input id="note" maxlength="300" placeholder="Masalan: noto'g'ri hisoblangan ekan"></label></div>
    <div class="card"><div class="table-wrap"><table><thead><tr><th>№</th><th>Kontragent</th><th>Kim</th><th class="num">Tizimda</th><th class="num">Haqiqat</th><th class="num">Farqi</th><th></th></tr></thead>
      <tbody id="rows"></tbody></table></div>
      <div style="position:relative;margin-top:8px"><input id="find" placeholder="🔍 Kontragent qo'shish: ism yoki telefon" autocomplete="off" style="width:100%">
        <div id="hits" class="card" style="position:absolute;left:0;right:0;top:100%;z-index:5;max-height:300px;overflow:auto;padding:4px;margin-top:2px" hidden></div></div>
      <p class="muted">Haqiqat — real hayotdagi hozirgi summa: <b>musbat — kontragent bizga qarz</b>, <b>minus — biz unga qarzmiz</b>. Shu paytdan balans shu summadan davom etadi.</p>
      <p class="err" id="err"></p>
      <div class="row" style="justify-content:flex-end"><button class="ghost" id="back">Bekor qilish</button><button id="save">Saqlash</button></div></div>`;
  const draw = () => {
    $('#rows', v).innerHTML = lines.map((l, i) => {
      const diff = l.target === '' ? null : Number(l.target) - l.balance;
      return `<tr data-i="${i}"><td>${i + 1}</td><td><b>${esc(l.name)}</b> <span class="muted">${esc(l.phone ?? '')}</span></td><td class="muted">${esc(l.role_label)}</td>
        <td class="num">${signed(l.balance)}</td><td class="num"><input type="number" step="1" data-t value="${esc(l.target)}" style="width:150px;text-align:right"></td>
        <td class="num" data-diff>${diff == null ? '' : signed(diff)}</td><td><button class="ghost small" data-del>🗑</button></td></tr>`;
    }).join('') + (lines.length ? `<tr><td colspan="5"><b>Jami farq</b></td><td class="num"><b id="tot">${signed(lines.reduce((s, l) => s + (l.target === '' ? 0 : Number(l.target) - l.balance), 0))}</b></td><td></td></tr>`
      : '<tr><td colspan="7" class="muted">Pastdagi qidiruvdan kontragent qo\'shing</td></tr>');
  };
  draw();
  $('#rows', v).oninput = (e) => {
    const tr = e.target.closest('tr[data-i]'); if (!tr || !e.target.hasAttribute('data-t')) return;
    const l = lines[Number(tr.dataset.i)]; l.target = e.target.value;
    $('[data-diff]', tr).innerHTML = l.target === '' ? '' : signed(Number(l.target) - l.balance);
    $('#tot', v).innerHTML = signed(lines.reduce((s, x) => s + (x.target === '' ? 0 : Number(x.target) - x.balance), 0));
  };
  $('#rows', v).onclick = (e) => { const tr = e.target.closest('tr[data-i]'); if (tr && e.target.hasAttribute('data-del')) { lines.splice(Number(tr.dataset.i), 1); draw(); } };
  let timer; let hits = [];
  const find = $('#find', v); const box = $('#hits', v);
  const search = async () => {
    const qq = find.value.trim();
    if (!qq) { box.hidden = true; return; }
    hits = await finApi('GET', `/balance-sets/candidates?q=${encodeURIComponent(qq)}`);
    box.innerHTML = hits.map((h, i) => `<div data-h="${i}" class="row" style="justify-content:space-between;padding:6px 8px;cursor:pointer;border-radius:6px">
      <span><b>${esc(h.name)}</b> <span class="muted">${esc(h.role_label)}${h.phone ? ` · ${esc(h.phone)}` : ''}</span></span><b>${signed(h.balance)}</b></div>`).join('') || '<div class="muted" style="padding:6px 8px">Topilmadi</div>';
    box.hidden = false;
    $$('[data-h]', box).forEach((el) => {
      el.onmouseenter = () => { el.style.background = 'var(--line)'; }; el.onmouseleave = () => { el.style.background = ''; };
      // picked on mousedown (preventDefault keeps the focus in the search): with onclick the
      // blur hid the list first when the mouse was held a moment, and nothing was added
      el.onmousedown = (e) => {
        e.preventDefault();
        const h = hits[Number(el.dataset.h)];
        if (lines.some((l) => l.role === h.role && l.id === h.id)) { flash(`${h.name} (${h.role_label}) allaqachon qo'shilgan`, 'err'); return; }
        lines.push({ ...h, target: '' }); draw(); find.value = ''; box.hidden = true; find.focus();
        $$('[data-t]', v).at(-1)?.focus();
      };
    });
  };
  find.oninput = () => { clearTimeout(timer); timer = setTimeout(search, 250); };
  find.onblur = () => setTimeout(() => { box.hidden = true; }, 200);
  find.onfocus = () => { if (find.value.trim()) search(); };
  $('#back', v).onclick = () => setHash('bal-set', {});
  $('#save', v).onclick = act(async () => {
    $('#err', v).textContent = '';
    if (!lines.length) { $('#err', v).textContent = "Kamida bitta kontragent qo'shing"; return; }
    const empty = lines.find((l) => l.target === '');
    if (empty) { $('#err', v).textContent = `${empty.name}: haqiqiy summani yozing`; return; }
    const d = await finApi('POST', '/balance-sets', { uuid: uuid(), note: $('#note', v).value || null, lines: lines.map((l) => ({ role: l.role, id: l.id, target: Number(l.target) })) });
    flash(`${d.label} saqlandi`);
    setHash('bal-set', { id: d.id });
  });
}

GROUPS.splice(GROUPS.findIndex((g) => g[0] === 'reports'), 0, ['finance', 'Moliya'], ['balances', 'Balanslar']);
PAGES.push(
  ['finance', 'Kassa', ['finance.view', 'finance.cash'], 'finance'],
  ['cash-types', 'Tranzaksiya turlari', ['finance.view', 'finance.cash'], 'finance'],
  // Ruxsatlar 7.8–7.11: each kind of balance on its own tick
  ['bal-households', 'Xonadonlar', 'debts.view', 'balances'],
  ['bal-vendors', "Ta'minotchilar", 'balances.vendors', 'balances'],
  ['bal-persons', 'Mijozlar', 'balances.customers', 'balances'],
  ['bal-agents', 'Agentlar', 'balances.customers', 'balances'],
  ['bal-staff', 'Xodimlar', 'balances.staff', 'balances'],
  ['bal-cps', 'Kontragent', 'balances.vendors', 'balances'],
  ['bal-set', "Balanslarni o'rnatish", ['debts.view', 'balances.vendors', 'balances.customers', 'balances.staff'], 'balances'],
  ['fin-docs', 'Hujjatlar', 'finance.view', 'finance'],
  ['vendors', 'Yetkazib beruvchilar', ['finance.vendors', 'finance.view'], 'finance'],
  ['payroll', 'Oylik', ['finance.payroll', 'finance.view'], 'finance'],
  ['pnl', 'Foyda-zarar', 'finance.pnl', 'finance'],
);
Object.assign(PAGE_PARENT, { cashbox: 'finance', 'cash-set': 'finance', vendor: 'vendors', 'staff-fin': 'payroll' });
