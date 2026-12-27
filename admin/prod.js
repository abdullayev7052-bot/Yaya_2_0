'use strict';

// "Ishlab chiqarish" section of the panel: stages (bosqichlar) and each product's
// production map, the stage journal, technologist shifts and tasks, approvals of
// over-limit work, recipes (tarkiblar) with alternatives and separation rules, and
// the loss reasons of each section with their limits.
// Talks to /api/erp/prod and /api/erp. Loaded after app.js and stock.js.

const prodApi = (method, path, body) => api(method, path, body, '/api/erp/prod');
const PSHIFT = { open: ['Ochiq', 'pending'], approval: ['Tasdiq kutmoqda', 'pending'], closed: ['Yopilgan', 'sent'] };
const PREP = { open: ['Boshlangan', 'pending'], done: ['Yakunlangan', 'sent'], cancelled: ['Bekor qilingan', 'error'] };
const PTASK = { open: ['Jarayonda', 'pending'], approval: ['Tasdiq kutmoqda', 'pending'], done: ['Bajarildi', 'sent'], cancelled: ['Bekor qilingan', 'error'] };
const badge = (map, s) => `<span class="badge ${map[s]?.[1] ?? ''}">${map[s]?.[0] ?? esc(s)}</span>`;
const MODE = { fixed: 'Qat\'iy 1 kg tannarxi', percent: 'Umumiy tannarxdan foiz', rest: 'Qolgan tannarx' };
const provisionalMark = (x) => (x.provisional ? ' <span class="muted" title="Smena yopilgach aniq bo\'ladi">(taxminiy)</span>' : '');
const money2 = (n) => (n == null ? '—' : fmtNum(n, 2));

function taskTable(tasks, { actions = false } = {}) {
  if (!tasks.length) return '<p class="muted">Topshiriq yo\'q</p>';
  return `<div class="table-wrap"><table><thead><tr><th>Topshiriq</th><th>Tarkib</th><th>Holati</th><th>Ishlatildi</th><th>Chiqdi</th>${costs() ? '<th class="num">Tannarx</th>' : ''}${actions ? '<th></th>' : ''}</tr></thead><tbody>
    ${tasks.map((t) => {
      const used = t.result?.lines ?? t.plan.map((l) => ({ productId: l.productId, qty: l.qty }));
      const names = Object.fromEntries(t.plan.map((l) => [l.productId, `${l.product} (${l.unit})`]));
      return `<tr><td><b>${esc(t.label)}</b><div class="muted">${fmtDate(t.done_at || t.created_at)}${t.user_name ? ` · ${esc(t.user_name)}` : ''}</div></td>
        <td>${esc(t.recipe ?? '')}${t.batch ? ` <b>· ${t.batch}-partiya</b>` : ''}<div class="muted">×${fmtNum(t.factor, 3)}</div></td>
        <td>${badge(PTASK, t.status)}${t.approval_note ? `<div class="muted">${esc(t.approval_note)}</div>` : ''}${t.cancel_reason ? `<div class="err">${esc(t.cancel_reason)}</div>` : ''}
          ${t.result?.range?.unit === 'dona' ? `<div class="muted">Ruxsat: ${fmtNum(t.result.range.min)}–${t.result.range.max == null ? '∞' : fmtNum(t.result.range.max)} dona · chiqdi ${fmtNum(t.result.range.qty)} dona (${fmtNum(t.result.range.quyma_kg, 3)} kg, 1 donaga ${fmtNum(t.result.range.per_g)} gr)</div>`
            : t.result?.range ? `<div class="muted">Ruxsat: ${fmtNum(t.result.range.min, 3)}–${fmtNum(t.result.range.max, 3)} kg · chiqdi ${fmtNum(t.result.outWeight, 3)} kg</div>` : ''}</td>
        <td>${used.map((l) => `${esc(names[l.productId] ?? `#${l.productId}`)}: ${fmtNum(l.qty, 3)}`).join('<br>')}</td>
        <td>${t.workers?.length > 1 || t.wages?.length ? `<div class="muted">${(t.wages?.length ? t.wages : t.workers).map((w) => `${esc(w.name)}${costs() && w.amount != null ? `: ${fmtMoney(w.amount)}` : ''}`).join(', ')}</div>` : ''}
          ${t.send_to ? `<div class="muted">→ ${esc(t.send_to)}</div>` : ''}
          ${t.result?.shortfall?.length ? `<div class="warn">Idish chiqmadi: ${t.result.shortfall.map((x) => `${esc(x.reason)} ${fmtNum(x.qty, 3)}`).join(', ')}</div>` : ''}
          ${t.outputs.length ? t.outputs.map((o) => `${esc(o.product)}: <b>${fmtNum(o.qty, 3)} ${esc(o.unit)}</b>`).join('<br>') : (t.result?.outputs ?? []).map((o) => `${esc(o.product ?? '')}: <b>${fmtNum(o.qty, 3)} ${esc(o.unit ?? '')}</b>`).join('<br>')}</td>
        ${costs() ? `<td class="num">${t.outputs.map((o) => `${money2(o.unit_cost)} / birlik${provisionalMark(o)}<br><b>${fmtMoney(o.cost)}</b>`).join('<br>')}</td>` : ''}
        ${actions ? `<td>${t.status === 'approval' && can('prod.approve') ? `<button class="small" data-tapprove="${t.id}">Tasdiqlash</button> <button class="ghost small" data-treject="${t.id}">Rad etish</button>` : ''}</td>` : ''}</tr>`;
    }).join('')}</tbody></table></div>`;
}

function bindApprovals(v) {
  $$('[data-tapprove]', v).forEach((b) => { b.onclick = () => openForm({ title: 'Topshiriqni tasdiqlash', submit: 'Tasdiqlash',
    intro: '<p class="muted">Limitdan chiqqan og\'irlik qabul qilinadi va topshiriq o\'tkaziladi.</p>',
    fields: [{ name: 'note', label: 'Izoh (ixtiyoriy)' }], onSubmit: (d) => prodApi('POST', `/tasks/${b.dataset.tapprove}/approve`, d) }); });
  $$('[data-treject]', v).forEach((b) => { b.onclick = () => openForm({ title: 'Rad etish', submit: 'Rad etish', danger: true,
    intro: '<p class="muted">Topshiriq xodimga qaytadi (hech narsa keyingi bosqichga o\'tmaydi): qayta tortib kiritadi yoki bekor qiladi.</p>',
    fields: [{ name: 'note', label: 'Sabab', required: true }], onSubmit: (d) => prodApi('POST', `/tasks/${b.dataset.treject}/reject`, d) }); });
  $$('[data-sapprove]', v).forEach((b) => { b.onclick = () => openForm({ title: 'Smena yakunini tasdiqlash', submit: 'Tasdiqlash',
    intro: '<p class="muted">Yo\'qotish limitdan oshgan. Tasdiqlansa smena yopiladi va yo\'qotish tannarxga / xarajatga yoziladi.</p>',
    fields: [{ name: 'note', label: 'Izoh (ixtiyoriy)' }], onSubmit: (d) => prodApi('POST', `/shifts/${b.dataset.sapprove}/approve`, d) }); });
  $$('[data-sreject]', v).forEach((b) => { b.onclick = () => openForm({ title: 'Rad etish', submit: 'Rad etish', danger: true,
    intro: '<p class="muted">Smena texnologga qaytadi: yo\'qotishlarni qayta kiritadi.</p>',
    fields: [{ name: 'note', label: 'Sabab', required: true }], onSubmit: (d) => prodApi('POST', `/shifts/${b.dataset.sreject}/reject`, d) }); });
}

function closeBlock(s) {
  const c = s.close_data;
  if (!c) return '';
  const row = (k, val, cls = '') => `<tr><td>${k}</td><td class="num ${cls}">${val}</td></tr>`;
  return `<div class="card"><h2>Smena yakuni — sut hisobi</h2>
    <table><tbody>
      ${c.received != null ? row(`Qabul qilingan sut <span class="muted">(${(c.milk_shifts ?? []).length} ta yig'uvchi smenasi)</span>`, `${fmtNum(c.received, 3)} kg`) : ''}
      ${c.carry_in > 0 ? row(`Ombordan olindi${c.carry_from ? ` <span class="muted">(${esc(c.carry_from)})</span>` : ''}`, `${fmtNum(c.carry_in, 3)} kg`) + row('<b>Jami</b>', `<b>${fmtNum(c.available, 3)} kg</b>`) : ''}
      ${c.milk_direct != null ? row("Sarflandi: yog'li sut", `${fmtNum(c.milk_direct, 3)} kg`) : ''}
      ${c.skim_used != null ? row("Sarflandi: yog'siz sut", `${fmtNum(c.skim_used, 3)} kg`) : ''}
      ${c.cream != null ? row('Toza qaymoq (separatsiya)', `${fmtNum(c.cream, 3)} kg`) : ''}
      ${c.to_sale > 0 ? row("Sotuvga o'tkazildi", `${fmtNum(c.to_sale, 3)} kg`) : ''}
      ${(c.writeoffs ?? []).map((w) => row(`Hisobdan chiqarildi (${esc(w.reason)})`, `${fmtNum(w.qty, 3)} kg`)).join('')}
      ${c.prep_milk > 0 ? row('"Tayyorlash"ga ishlatildi', `${fmtNum(c.prep_milk, 3)} kg`) : ''}
      ${c.kept > 0 ? row('Omborda qoldi', `${fmtNum(c.kept, 3)} kg`) : ''}
      ${c.total != null ? row('<b>Jami</b>', `<b>${fmtNum(c.total, 3)} kg</b>`) : ''}
      ${(c.losses ?? []).map((l) => row(esc(l.reason), `−${fmtNum(l.qty, 3)} kg`, 'err')).join('')}
    </tbody></table>
    ${(c.over ?? []).length ? `<p class="warn">Limitdan oshgan: ${c.over.map((o) => `${esc(o.reason)} ${fmtNum(o.qty, 3)} (ruxsat ${typeof o.allowed === 'number' ? fmtNum(o.allowed, 3) : esc(o.allowed)})`).join(', ')}</p>` : ''}
    ${costs() && c.unit_cost != null ? `<p>Sutning 1 kg tannarxi (Sut omboridan FIFO bo'yicha): <b>${money2(c.unit_cost)}</b>${c.spread_cost ? ` · yo'qotishdan mahsulotlarga qo'shildi: <b style="color:var(--err)">${fmtMoney(c.spread_cost)}</b> so'm (asosiy xomashyo qiymati ulushiga ko'ra)` : ''}</p>` : ''}
    ${s.approval_note ? `<p class="muted">Rahbar izohi: ${esc(s.approval_note)}</p>` : ''}</div>`;
}

// "Smenalar": the work of each stage. Texnolog — the technologist's shifts; Quyish,
// Qopqoq yopish, Qayta ishlash (Yaroqli / Yaroqsiz) — the tasks done there.
// Filtered by dates and by the worker.
const SHIFT_STAGES = [['produce', 'Texnolog'], ['prep', 'Tayyorlash'], ['pour', 'Quyish'], ['cap', 'Qopqoq yopish'], ['reprocess', 'Qayta ishlash']];
views.prod = async (v) => {
  const q = hashParams();
  const f = { stage: q.get('stage') || 'produce', sub: q.get('sub') || 'reprocess_ok', status: q.get('status') || '', userId: q.get('userId') || '',
    from: q.get('from') || addDays(todayLocal(), -6), to: q.get('to') || todayLocal() };
  const rp = f.stage === 'reprocess';
  const code = rp ? (f.sub === 'all' ? null : f.sub) : f.stage;
  const [stages, staff] = await Promise.all([prodApi('GET', '/stages'), api('GET', '/staff/names').catch(() => [])]);
  const st = stages.find((x) => x.code === code);
  const tech = f.stage === 'produce';
  const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, x]) => x));
  const list = tech
    ? await prodApi('GET', `/shifts?${qs({ status: f.status, userId: f.userId, from: f.from, to: f.to })}`)
    : rp ? (await prodApi('GET', `/reprocess?${qs({ stageId: st?.id, from: f.from, to: f.to })}`)).filter((d) => !f.userId || String(d.created_by_id) === f.userId)
    : st ? await prodApi('GET', `/journal?${qs({ stageId: st.id, userId: f.userId, from: f.from, to: f.to })}`) : [];
  const go = (patch) => setHash('prod', { ...f, ...patch });
  v.innerHTML = `<div class="card">
      <div class="presets">${SHIFT_STAGES.map(([k, t]) => `<button class="ghost small ${k === f.stage ? 'on' : ''}" data-stage="${k}">${t}</button>`).join('')}</div>
      ${tech ? `<div class="presets" style="margin-top:8px">${[['', 'Hammasi'], ['open', 'Ochiq'], ['approval', 'Tasdiq kutmoqda'], ['closed', 'Yopilgan']]
        .map(([k, t]) => `<button class="ghost small ${k === f.status ? 'on' : ''}" data-st="${k}">${t}</button>`).join('')}</div>` : ''}
      ${rp ? `<div class="presets" style="margin-top:8px">${[['reprocess_ok', 'Yaroqli'], ['reprocess_bad', 'Yaroqsiz'], ['all', 'Hammasi']]
        .map(([k, t]) => `<button class="ghost small ${k === f.sub ? 'on' : ''}" data-sub="${k}">${t}</button>`).join('')}</div>` : ''}
      <div class="row" style="margin-top:8px"><label>Dan <input type="date" id="from" value="${f.from}"></label><label>Gacha <input type="date" id="to" value="${f.to}"></label>
        <label>Xodim <select id="emp"><option value="">Hammasi</option>${staff.map((u) => `<option value="${u.id}" ${String(u.id) === f.userId ? 'selected' : ''}>${esc(u.name || u.login)}</option>`).join('')}</select></label></div></div>
    ${tech ? `<div class="card table-wrap"><table><thead><tr><th>Smena</th><th>Texnolog</th><th>Holati</th><th>Ochildi</th><th>Yopildi</th><th class="num">Topshiriq</th><th class="num">Sut ishlatildi, kg</th></tr></thead><tbody>
      ${list.map((s) => `<tr><td><a href="#prod-shift?id=${s.id}">${esc(s.label)}</a></td><td>${esc(s.user_name)}</td><td>${badge(PSHIFT, s.status)}</td>
        <td>${fmtDate(s.opened_at)}</td><td>${fmtDate(s.closed_at)}</td><td class="num">${s.tasks.n}</td><td class="num">${fmtNum(s.tasks.milk, 3)}</td></tr>`).join('')
        || '<tr><td colspan="7" class="muted">Smena yo\'q. Texnolog ilovada "Ishlab chiqarish" bo\'limidan smena ochadi.</td></tr>'}
      </tbody></table></div>`
    : rp ? repTable(list)
    : `<div class="card table-wrap">${st ? '' : `<p class="warn">"${esc(code)}" bosqichi topilmadi (Bosqichlar va xarita).</p>`}
      <p class="muted" style="margin-top:0">${st ? `${esc(st.name)}: bu bosqichda smena ochilmaydi — har bir bajarilgan ish (topshiriq) shu yerda, kim bajargani bilan.` : ''}
        ${list.length ? ` Jami: <b>${list.length}</b> ta topshiriq, chiqdi <b>${fmtNum(list.filter((t) => t.status === 'done').reduce((a, t) => a + (t.outputs?.[0]?.qty ?? 0), 0), 3)}</b>.` : ''}</p>
      <table><thead><tr><th>Vaqt</th><th>Topshiriq</th><th>Kim bajardi</th><th>Nima</th><th>Qatnashganlar</th><th>Holati</th></tr></thead><tbody>
      ${list.map((t) => `<tr><td>${fmtDate(t.done_at || t.created_at)}</td><td>${esc(t.label ?? '')}</td><td>${esc(t.user_name ?? '')}</td>
        <td>${esc(t.recipe ?? '')} ${(t.outputs.length ? t.outputs : (t.result?.outputs ?? [])).map((o) => `${esc(o.product ?? '')}: <b>${fmtNum(o.qty, 3)} ${esc(o.unit ?? '')}</b>`).join(', ')}</td>
        <td class="muted">${(t.wages?.length ? t.wages : t.workers).map((w) => `${esc(w.name)}${costs() && w.amount != null ? ` (${fmtMoney(w.amount)})` : ''}`).join(', ')}</td>
        <td>${badge(PTASK, t.status)}${t.cancel_reason ? `<div class="err">${esc(t.cancel_reason)}</div>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Bu davrda ish yo\'q</td></tr>'}
      </tbody></table></div>`}
    ${can('staff.manage') ? `<div class="card"><h3>🗑 Amaldagi ishni o'chirish</h3>
      <p class="muted"><b>Texnolog</b> — yopilmagan (ochiq yoki tasdiq kutayotgan) smenalar: topshiriqlari bekor qilinadi (xomashyo omborga qaytadi),
        tanlangan yig'uvchi smenalari bo'shaydi, smena o'chadi. <b>Quyish, Qopqoq yopish, Qayta ishlash</b> va boshqa bosqichlar — tugallanmagan va bugungi topshiriqlar bekor qilinadi.
        Mahsulot keyingi bosqichga o'tib bo'lgan bo'lsa, hech narsa o'chmaydi — avval keyingi bosqichdagini o'chiring. Tiklash nusxasi 3 kun saqlanadi.</p>
      <form id="delWork" class="row">
        <label>Bosqich <select name="stage" data-plain>${[['produce', 'Texnolog (Ishlab chiqarish)'], ['prep', 'Tayyorlash'], ['pour', 'Quyuvchi (Quyish)'], ['cap', 'Qopqoq yopuvchi (Qopqoq yopish)'], ['pack', 'Qadoqlash']].map(([k, t]) => `<option value="${k}" ${k === code ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>Xodim <select name="userId"><option value="">Hammasi</option>${staff.map((u) => `<option value="${u.id}" ${String(u.id) === f.userId ? 'selected' : ''}>${esc(u.name || u.login)}</option>`).join('')}</select></label>
        <label>Admin paroli <input name="password" type="password" required autocomplete="current-password"></label>
        <button class="danger">O'chirish</button></form></div>` : ''}`;
  $('#delWork', v) && ($('#delWork', v).onsubmit = async (e) => {
    e.preventDefault();
    const fm = e.target;
    if (!confirm(`"${fm.stage.selectedOptions[0].text}" — amaldagi ish o'chirilsinmi?`)) return;
    try {
      const r = await prodApi('POST', '/delete-active', { stage: fm.stage.value, userId: fm.userId.value || null, password: fm.password.value });
      flash(r.deleted.length ? `O'chirildi: ${r.deleted.join(', ')}. Tiklash nusxasi #${r.safety}.` : "O'chiriladigan ish yo'q");
      route();
    } catch (err) { flash(err.message, 'err'); }
  });
  $$('[data-stage]', v).forEach((b) => { b.onclick = () => go({ stage: b.dataset.stage, status: '' }); });
  $$('[data-sub]', v).forEach((b) => { b.onclick = () => go({ sub: b.dataset.sub }); });
  $$('[data-st]', v).forEach((b) => { b.onclick = () => go({ status: b.dataset.st }); });
  $$('[data-rep]', v).forEach((b) => { b.onclick = act(() => repDialog(Number(b.dataset.rep))); });
  $('#from', v).onchange = (e) => go({ from: e.target.value });
  $('#to', v).onchange = (e) => go({ to: e.target.value });
  $('#emp', v).onchange = (e) => go({ userId: e.target.value });
};

// Yaroqli / Yaroqsiz qayta ishlash: each run (QI-…) — what came from Vozvrat, the
// containers and labels back "Yuvilgan", the recycled product, and what was lost.
const repProducts = (d) => d.products.map((x) => `${esc(x.product)} × ${fmtNum(x.qty, 3)}`).join(', ');
const repOut = (d) => d.products.flatMap((x) => x.fill).map((o) => `${esc(o.product)}: <b>${fmtNum(o.qty, 3)} ${esc(o.unit)}</b>`).join(', ');
function repTable(list) {
  return `<div class="card table-wrap">
    <p class="muted" style="margin-top:0">Vozvrat omboridagi muddati o'tgan mahsulot qayta ishlanadi: idish va etiketkasi "Yuvilgan" bo'lib o'z omboriga qaytadi (oxirgi xarid narxida),
      qolgan tannarx Tex kartada tanlangan "Qayta ishlangan" mahsulotga o'tadi. Qayta ishlovchi ilovada yoki monoblokda <b>Qayta ishlash</b> bo'limidan ishlaydi.</p>
    <table><thead><tr><th>Raqam</th><th>Sana</th><th>Bosqich</th><th>Mahsulotlar</th><th>Chiqdi</th><th class="num">Yo'qotish</th>${costs() ? '<th class="num">Tannarx</th>' : ''}<th>Holati</th><th>Kim</th></tr></thead><tbody>
    ${list.map((d) => `<tr><td><button type="button" class="ghost small" data-rep="${d.id}">${esc(d.label)}</button></td><td>${fmtDate(d.doc_date)}</td><td>${esc(d.stage ?? '')}</td>
      <td>${repProducts(d)}</td><td>${repOut(d) || '<span class="muted">—</span>'}</td>
      <td class="num">${fmtNum(d.products.reduce((a, x) => a + x.losses.reduce((b, l) => b + l.qty, 0), 0), 0) || ''}</td>
      ${costs() ? `<td class="num">${d.cost != null ? fmtMoney(d.cost) : ''}</td>` : ''}<td>${badge(PREP, d.phase)}</td>
      <td class="muted">${esc(String(d.created_by ?? '').replace(/^user:/, ''))}</td></tr>`).join('') || `<tr><td colspan="${costs() ? 9 : 8}" class="muted">Bu davrda qayta ishlash yo'q</td></tr>`}
    </tbody></table></div>`;
}
function wideDialog(dlg, px) {
  dlg.style.width = `min(${px}px, calc(100vw - 32px))`;
  dlg.addEventListener('close', () => { dlg.style.width = ''; }, { once: true });
}
async function repDialog(id) {
  const d = await prodApi('GET', `/reprocess/${id}`);
  const dlg = $('#dlg');
  const money = (x) => (costs() && x != null ? fmtMoney(x) : '');
  const rows = (arr, what) => arr.map((o) => `<tr><td>${what}</td><td>${esc(o.product)}</td><td class="num">${fmtNum(o.qty, 3)} ${esc(o.unit)}</td>${costs() ? `<td class="num">${money(o.unit_cost)}</td><td class="num">${money(o.cost)}</td>` : ''}<td class="muted">${o.reason ? `${esc(o.reason)}${o.charge_user ? ` → ${esc(o.charge_user)}` : ' → kompaniya xarajati'}` : ''}</td></tr>`).join('');
  wideDialog(dlg, 760);
  dlg.innerHTML = `<form method="dialog"><h2>${esc(d.label)} · ${esc(d.stage ?? '')} ${badge(PREP, d.phase)}</h2>
    <p class="muted">${fmtDate(d.doc_date)} · ${esc(String(d.created_by ?? '').replace(/^user:/, ''))}${d.finished_at ? ` · yakunlandi ${fmtDate(d.finished_at)}` : ''}${d.cancel_reason ? ` · <span class="err">bekor: ${esc(d.cancel_reason)}</span>` : ''}</p>
    ${d.products.map((x) => `<div class="card" style="margin:8px 0"><h3 style="margin:0 0 6px">${esc(x.product)} — ${fmtNum(x.qty, 3)} ${esc(x.unit)}${costs() ? ` · tannarx ${money(x.cost)}` : ''}</h3>
      ${d.phase === 'open' ? `<p class="muted">Hali yakunlanmagan: chiqishi kerak — idish ${fmtNum(x.expect?.pack?.qty ?? 0, 0)}, etiketka ${fmtNum(x.expect?.label?.qty ?? 0, 0)}, ${esc(x.expect?.fill ?? '')} ${fmtNum(x.expect?.kg ?? 0, 3)} kg</p>` : `
      <div class="table-wrap"><table><thead><tr><th></th><th>Mahsulot</th><th class="num">Miqdor</th>${costs() ? '<th class="num">1 birlik</th><th class="num">Summa</th>' : ''}<th>Sabab</th></tr></thead><tbody>
      ${rows(x.packs, 'Idish (yuvilgan)')}${rows(x.labels, 'Etiketka (yuvilgan)')}${rows(x.fill, 'Qayta ishlangan')}${rows(x.losses, "Yo'qotish")}</tbody></table></div>`}</div>`).join('')}
    <div class="actions">${d.status === 'posted' && can('prod.manage') ? '<button type="button" class="danger" id="repCancel">Bekor qilish</button>' : ''}<button value="cancel">Yopish</button></div></form>`;
  $('#repCancel', dlg) && ($('#repCancel', dlg).onclick = async () => {
    const why = prompt(`${d.label} bekor qilinsinmi? Mahsulotlar Vozvrat omboriga qaytadi, yuvilgan idish va qayta ishlangan mahsulot ayriladi. Sababi:`);
    if (!why) return;
    try { await prodApi('POST', `/reprocess/${d.id}/cancel`, { reason: why }); dlg.close(); flash(`${d.label} bekor qilindi`); route(); } catch (e) { flash(e.message, 'err'); }
  });
  dlg.showModal();
}

views['prod-shift'] = async (v) => {
  const s = await prodApi('GET', `/shifts/${hashParams().get('id')}`);
  v.innerHTML = `<p><a href="#prod">← Smenalar</a></p>
    <div class="card"><div class="row" style="justify-content:space-between;align-items:center">
      <h2 style="margin:0">${esc(s.label)} · ${esc(s.user_name)} ${badge(PSHIFT, s.status)}</h2>
      <div>${s.status === 'approval' && can('prod.approve') ? `<button data-sapprove="${s.id}">Tasdiqlash</button> <button class="ghost" data-sreject="${s.id}">Rad etish</button>` : ''}</div></div>
      <p class="muted" style="margin:8px 0 0">Ochildi ${fmtDate(s.opened_at)}${s.closed_at ? ` · yopildi ${fmtDate(s.closed_at)}` : ''}</p>
      ${s.status !== 'closed' ? `<p>"${esc(s.milk.warehouse)}"da hisobda: <b>${fmtNum(s.milk.book, 3)} kg</b> ${esc(s.milk.product)} · topshiriqlarda ishlatildi <b>${fmtNum(s.milk.used, 3)} kg</b>.
        ${(s.separation?.outputs ?? []).filter((o) => o.book < 0).map((o) => `<br><span class="warn">${esc(o.product)}: ${fmtNum(o.book, 3)} — separatsiya smena oxirida kiritiladi</span>`).join('')}
        <span class="muted">Smena yopilmaguncha tannarxlar taxminiy.</span></p>` : ''}</div>
    ${closeBlock(s)}
    <div class="card"><h2>Topshiriqlar</h2>${taskTable(s.tasks, { actions: true })}</div>`;
  bindApprovals(v);
};

views['prod-approvals'] = async (v) => {
  const a = await prodApi('GET', '/approvals');
  v.innerHTML = `${a.batches.length ? `<div class="card table-wrap"><h2>Vazni limitdan chiqqan partiyalar</h2><table><thead><tr><th>Partiya</th><th>Mahsulot</th><th>Kim</th><th class="num">Soni</th><th>Vazni</th><th></th></tr></thead><tbody>
      ${a.batches.map((b) => `<tr><td><a href="#" data-batch="${b.id}">${esc(b.label)}</a><div class="muted">${fmtDate(b.created_at)}</div></td><td>${esc(b.product)}<div class="muted">${b.inputs.filter((l) => l.unit !== 'dona').map((l) => `${esc(l.product)} ${fmtNum(l.qty, 3)} ${esc(l.unit)}`).join(', ')}</div></td>
        <td>${esc(b.steps[0].user_name ?? '')}</td><td class="num"><b>${fmtNum(b.steps[0].qty, 3)}</b></td><td class="warn">${esc(b.limit_note)}</td>
        <td><button class="small" data-lok="${b.id}">Tasdiqlash</button> <button class="ghost small" data-lno="${b.id}">Rad etish</button></td></tr>`).join('')}</tbody></table></div>` : ''}
    <div class="card"><h2>Limitdan chiqqan topshiriqlar</h2>${a.tasks.length ? taskTable(a.tasks, { actions: true }) : '<p class="muted">Yo\'q</p>'}</div>
    <div class="card"><h2>Yo'qotishi limitdan oshgan smenalar</h2>
    ${a.shifts.map((s) => `<div style="border-bottom:1px solid var(--line);padding:8px 0"><div class="row" style="justify-content:space-between;align-items:center">
      <b><a href="#prod-shift?id=${s.id}">${esc(s.label)}</a> · ${esc(s.user_name)}</b>
      <div><button class="small" data-sapprove="${s.id}">Tasdiqlash</button> <button class="ghost small" data-sreject="${s.id}">Rad etish</button></div></div>
      ${(s.close_data?.over ?? []).map((o) => `<div class="warn">${esc(o.reason)}: ${fmtNum(o.qty, 3)} — ruxsat ${typeof o.allowed === 'number' ? fmtNum(o.allowed, 3) : esc(o.allowed)}</div>`).join('')}
      <div class="muted">Ishlatilgan sut ${fmtNum(s.close_data?.milk?.used, 3)} kg · o'lchab qolgan ${fmtNum(s.close_data?.counted, 3)} kg${s.close_data?.sepMilk ? ` · separatsiya ${fmtNum(s.close_data.sepMilk, 3)} kg` : ''}</div></div>`).join('') || '<p class="muted">Yo\'q</p>'}</div>`;
  $$('[data-batch]', v).forEach((x) => { x.onclick = act(async (e) => { e.preventDefault(); await batchDialog(Number(x.dataset.batch)); }); });
  $$('[data-lok]', v).forEach((x) => { x.onclick = act(async () => { await prodApi('POST', `/batches/${x.dataset.lok}/limit-approve`, {}); flash('Tasdiqlandi — endi omborchi qabul qila oladi'); route(); }); });
  $$('[data-lno]', v).forEach((x) => { x.onclick = () => openForm({ title: 'Rad etish', danger: true, submit: 'Rad etish',
    intro: '<p class="muted">Partiya quygan xodimga qaytadi: u sonini tuzatadi. Ungacha omborga qabul qilinmaydi.</p>',
    fields: [{ name: 'note', label: 'Sabab', required: true }], onSubmit: (d) => prodApi('POST', `/batches/${x.dataset.lno}/limit-reject`, d) }); });
  bindApprovals(v);
};

// ------------------------------------------------------------------ recipes
views['prod-recipes'] = async (v) => {
  const list = await prodApi('GET', `/recipes${can('prod.manage') ? '?all=1' : ''}`);
  v.innerHTML = `<div class="row" style="margin-bottom:12px;justify-content:space-between"><p class="muted" style="margin:0;flex:1">Tarkib — bitta asosiy partiya uchun nima va qancha ketadi. Texnolog mahsulotni tanlasa tarkib avtomatik keladi;
      partiya uchun miqdorni o'zgartirishi yoki alternativni tanlashi mumkin (asl tarkib o'zgarmaydi).
      Quyish va qadoqlashda tarkib yo'q — idish, etiketka va ish bay haq mahsulotning Tex kartasida belgilanadi.</p>
      ${can('prod.manage') ? '<a class="btnlike" href="#prod-recipe">+ Tarkib</a>' : ''}</div>
    ${list.map((r) => `<div class="card ${r.active ? '' : 'muted'}"><div class="row" style="justify-content:space-between;align-items:center">
      <h2 style="margin:0">${esc(r.name)} <span class="muted" style="font-size:14px">${esc(r.kind_label)}${['separation', 'split'].includes(r.kind) ? '' : ` → ${esc(r.product ?? '')}`}${r.active ? '' : ' · nofaol'}</span></h2>
      ${can('prod.manage') ? `<a href="#prod-recipe?id=${r.id}">Tahrirlash</a>` : ''}</div>
      <table style="margin-top:8px"><tbody>${(r.kind === 'separation' ? [] : r.lines).map((l) => `<tr><td>${esc(l.product)}</td><td class="num">${fmtNum(l.qty, 4)} ${esc(l.unit)}</td>
        <td class="muted">${l.alts.length ? `alternativ: ${l.alts.map((a) => esc(a.product)).join(', ')}` : ''}</td></tr>`).join('')}</tbody></table>
      <p class="muted" style="margin:8px 0 0">${r.stage ? `Bosqich: <b>${esc(r.stage)}</b> · ` : ''}${['pour', 'pack', 'cap'].includes(r.kind) ? '1 dona uchun' : r.kind === 'separation' ? 'smenada separatsiya qilingan sut' : `Jami ${fmtNum(r.base_weight, 4)} kg`}${r.rates.length ? ` · ishbay: ${r.rates.map((x) => `${esc(x.name)} ${fmtNum(x.amount)}`).join(', ')} so'm/birlik` : ''}${r.max_minutes ? ` · muddat ${fmtNum(r.max_minutes)} daqiqa` : ''}${r.out_min != null || r.out_max != null ? ` · chiqishi ${fmtNum(r.out_min, 3)}–${fmtNum(r.out_max, 3)} kg (partiyaga nisbatan o'zgaradi)` : ''}
        ${r.limits?.length ? `<br>Shartli limit: ${r.limits.map((x) => `${esc(x.name || x.products.join(' + '))} → ${fmtNum(x.out_min, 3)}–${fmtNum(x.out_max, 3)} kg`).join('; ')}` : ''}
        ${r.kind === 'reprocess' ? `<br>Chiqadi: ${r.outputs.map((o) => `${esc(o.product)} — ${o.per_unit != null ? fmtNum(o.per_unit, 4) : 'netto'}${o.min_per_unit != null || o.max_per_unit != null ? ` (${fmtNum(o.min_per_unit, 4)}–${fmtNum(o.max_per_unit, 4)})` : ''}, ${fmtMoney(o.cost_value)} so'm${o.is_container ? ', idish' : ''}`).join('; ')}` : ''}
        ${['separation', 'split'].includes(r.kind) ? `<br>Chiqadi: ${r.outputs.map((o) => `${esc(o.product)} — ${MODE[o.cost_mode]}${o.cost_value != null ? ` ${fmtNum(o.cost_value)}${o.cost_mode === 'percent' ? '%' : ''}` : ''}${o.out_min != null || o.out_max != null ? `, ${fmtNum(o.out_min, 3)}–${fmtNum(o.out_max, 3)} kg` : ''}`).join('; ')}` : ''}
        ${r.kind === 'separation' ? `<br>Smenadagi separatsiya: qaymoq texnolog smenasida kiritiladi${r.cream_min_pct != null || r.cream_max_pct != null ? ` · qaymoq ulushi ${fmtNum(r.cream_min_pct, 2)}–${fmtNum(r.cream_max_pct, 2)}%` : ''}` : ''}</p></div>`).join('')
      || '<p class="muted">Tarkib yo\'q.</p>'}`;
};

views['prod-recipe'] = async (v) => {
  const id = Number(hashParams().get('id')) || null;
  const [r, products, stages, wageTypes] = await Promise.all([id ? prodApi('GET', `/recipes/${id}`) : null, api('GET', '/products', null, '/api/erp'), prodApi('GET', '/stages'), prodApi('GET', '/wage-types')]);
  const changeStages = stages.filter((s) => s.type === 'change' && !['pour', 'pack'].includes(s.code));
  const lines = (r?.lines ?? []).map((l) => ({ productId: l.product_id, qty: l.qty, alts: l.alts.map((a) => ({ productId: a.product_id, qty: a.qty ?? '' })) }));
  if (!lines.length) lines.push({ productId: '', qty: '', alts: [] });
  const outputs = (r?.outputs ?? []).map((o) => ({ productId: o.product_id, costMode: o.cost_mode, costValue: o.cost_value ?? '', outMin: o.out_min ?? '', outMax: o.out_max ?? '' }));
  const rates = (r?.rates ?? []).map((x) => ({ wageTypeId: x.wage_type_id ?? '', name: x.name, amount: x.amount }));
  // Conditional limits: when these products are used, the output must be min–max (for the base batch).
  const limits = (r?.limits ?? []).map((x) => ({ name: x.name ?? '', productIds: x.product_ids, outMin: x.out_min ?? '', outMax: x.out_max ?? '' }));
  // Reprocessing outputs: per input unit (blank = the input's netto weight), range, fixed cost, container.
  const rout = r?.kind === 'reprocess' ? r.outputs.map((o) => ({ productId: o.product_id, perUnit: o.per_unit ?? '', minPerUnit: o.min_per_unit ?? '', maxPerUnit: o.max_per_unit ?? '', costValue: o.cost_value ?? 0, isContainer: !!o.is_container })) : [];
  const popts = (sel, filter = () => true) => `<option value="">— mahsulot —</option>${products.filter(filter).map((p) => `<option value="${p.id}" ${String(p.id) === String(sel) ? 'selected' : ''}>${esc(p.name)} (${esc(p.unit)})</option>`).join('')}`;
  v.innerHTML = `<p><a href="#prod-recipes">← Tarkiblar</a></p>
    <form class="card" id="rf" style="display:grid;gap:12px">
      <h2>${r ? 'Tarkibni tahrirlash' : 'Yangi tarkib'}</h2>
      <div class="row"><label>Nomi<input name="name" required value="${esc(r?.name ?? '')}"></label>
        <label>Turi<select name="kind">${[['cook', 'Tayyorlash — quyma (kg)'], ['separation', 'Separatsiya (asosiy — smenani yopadi)'], ['split', 'Ajratish — bir nechta mahsulot chiqadi']]
          .map(([k, t]) => `<option value="${k}" ${(r?.kind ?? 'cook') === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>Bosqich<select name="stageId"><option value="">— turiga qarab —</option>${changeStages.map((s) => `<option value="${s.id}" ${r?.stage_id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
        <label id="prodWrap"><span id="prodLabel">Chiqadigan mahsulot</span><select name="productId">${popts(r?.product_id, (p) => p.kind !== 'milk' && !p.has_variants).replace('— mahsulot —', '— umumiy (Tex kartada bog\'lanadi) —')}</select></label></div>
      <div class="card" style="margin:0" id="reprocWrap"><h2>1 dona qayta ishlanganda nima chiqadi</h2>
        <p class="muted">Masalan "Smetana 400 g": <b>idish</b> — 1 dona, tannarxi qat'iy 800 so'm, "idish" belgilanadi (kam chiqsa sababi so'raladi va xarajatga yoziladi);
          <b>Vozvrat qatiq</b> — miqdori bo'sh (mahsulotning netto vaznidan: 0,4 kg), chegara 0,37–0,45 kg, tannarxi 0.
          Qolgan tannarx "Qayta ishlashda yo'qotilgan tannarx" xarajatiga yoziladi.</p>
        <div class="table-wrap"><table><thead><tr><th>Mahsulot</th><th>1 donadan</th><th>Eng kami</th><th>Eng ko'pi</th><th>1 birlik tannarxi</th><th>Idish</th><th></th></tr></thead><tbody id="rout"></tbody></table></div>
        <button type="button" class="ghost small" id="addRout">+ Mahsulot</button></div>
      <div class="card" style="margin:0" id="linesCard"><h2 id="linesTitle">Nima ketadi (asosiy partiya)</h2><p class="muted" id="unitHint" hidden>Quyish va qopqoq yopishda tarkib <b>1 dona</b> uchun yoziladi: masalan 0,4 kg quyma + 1 idish + 1 etiketka. Qopqoqda birinchi qator — mahsulotning o'zi (1 dona) + 1 qopqoq.</p><div class="table-wrap"><table><thead><tr><th>Mahsulot</th><th>Miqdor</th><th>Alternativlar (bir bosishda almashtiriladi)</th><th></th></tr></thead><tbody id="lines"></tbody></table></div>
        <button type="button" class="ghost small" id="addLine">+ Qator</button></div>
      <div class="row" id="rangeRow"><label>Chiqishi eng kami, kg<input name="outMin" type="number" step="0.001" min="0" value="${r?.out_min ?? ''}"></label>
        <label>Chiqishi eng ko'pi, kg<input name="outMax" type="number" step="0.001" min="0" value="${r?.out_max ?? ''}"></label></div>
      <div class="card" style="margin:0" id="limWrap"><h2>Shartli limitlar</h2>
        <p class="muted">"Shu xomashyolar ishlatilsa, chiqishi X–Y bo'lsin" — asosiy partiya uchun yoziladi, partiyaga qarab o'zgaradi.
          Masalan B zakvaska ishlatilsa 315–330 kg. Bir nechtasi mos kelsa, eng ko'p xomashyo sanalgani olinadi; birortasi mos kelmasa — yuqoridagi umumiy chegara.</p>
        <div id="lims"></div><button type="button" class="ghost small" id="addLim">+ Shartli limit</button></div>
      <div class="card" style="margin:0" id="rateWrap"><h2>Ishbay haq (1 birlik uchun)</h2>
        <p class="muted">Masalan "Quyish" 170 so'm. Bir nechta xodim birga bajarsa, teng bo'linadi (2 kishi — 85 dan). Tannarxga qo'shiladi; topshiriq bekor qilinsa haq ham bekor bo'ladi.</p>
        <table><tbody id="rates"></tbody></table><button type="button" class="ghost small" id="addRate">+ Amal</button></div>
      <div class="card" style="margin:0" id="creamRow"><h2>Asosiy separatsiya</h2>
        <p class="muted">Texnolog smenasida ishlaydi: qaymoqni texnolog kiritadi, yog'siz sut — smenada ishlatilgani; separatsiyaga ketgan sut = qaymoq + yog'siz sut (tizim o'zi hisoblaydi), shuning uchun "Nima ketadi" yo'q.
          Asosiy separatsiya bitta bo'ladi. Boshqa ishlar (masalan qaymoqdan sariyog' va do'lta) uchun <b>Ajratish</b> turini tanlang.</p>
        <div class="row"><label>Qaymoq ulushi eng kami, %<input name="creamMinPct" type="number" step="0.01" min="0" max="100" value="${r?.cream_min_pct ?? ''}"></label>
          <label>Qaymoq ulushi eng ko'pi, %<input name="creamMaxPct" type="number" step="0.01" min="0" max="100" value="${r?.cream_max_pct ?? ''}"></label></div>
        <p class="muted" style="margin:0">Ulush = qaymoq ÷ separatsiyaga ketgan sut. Masalan 8–12%: 1000 kg sutdan 80–120 kg qaymoq. Chiqsa — texnolog ekranida ogohlantirish, smena yopilishi rahbar tasdig'iga ketadi. Bo'sh — limit yo'q.</p></div>
      <label id="suggestWrap" style="display:flex;gap:8px;align-items:center;color:var(--text)"><input type="checkbox" name="suggest" ${r?.suggest === 0 ? '' : 'checked'}> Ishlab chiqarishda tavsiya ko'rsatilsin — xodim ekranida xira raqamlar (miqdorlar tarkibga ko'ra taklif qilinadi)</label>
      <label id="minutesWrap" style="max-width:320px">Topshiriq muddati, daqiqa<input name="maxMinutes" type="number" step="1" min="0" value="${r?.max_minutes ?? ''}"></label>
      <p class="muted" style="margin:0" id="minutesHint">Topshiriq shu vaqtdan uzoq davom etsa, xodim ismi bilan ogohlantirish chiqadi. Bo'sh — muddat yo'q.</p>
      <p class="muted" style="margin:0" id="prepHint" hidden><b>Tayyorlash</b> bosqichi: smena ochilmaydi, "asosiy xomashyo" shart emas. Xomashyo umumiy ombordan olinadi, chiqqan mahsulot darrov omborga tushadi. Xodim istalgan xomashyoni olib tashlashi, o'zgartirishi yoki boshqasini qo'shishi mumkin.</p>
      <p class="muted" style="margin:0" id="rangeHint">Masalan "5%": 320 kg sut + 6 kg qaymoq + 4,2 g zakvaska = 326,0042 kg; chiqishi 320–335 kg. Yarim partiyada tizim o'zi 160–167,5 kg deb biladi.
        Texnolog tortgan og'irlik shu oraliqdan chiqsa, topshiriq rahbar tasdig'iga ketadi.</p>
      <div class="card" style="margin:0" id="outWrap"><h2>Chiqadigan mahsulotlar va tannarx taqsimoti</h2>
        <p class="muted" id="outHint">Qat'iy — 1 kg uchun belgilangan tannarx (masalan qaymoq 42 000, undan oshmaydi). Qolgan tannarx — qolgan barcha xarajat shu mahsulotga tushadi.</p>
        <table><tbody id="outs"></tbody></table><button type="button" class="ghost small" id="addOut">+ Mahsulot</button></div>
      <label>Izoh<input name="note" value="${esc(r?.note ?? '')}"></label>
      ${r ? `<label style="display:flex;gap:8px;color:var(--text)"><input type="checkbox" name="active" ${r.active ? 'checked' : ''}> Faol</label>` : ''}
      <p class="err" id="rErr"></p>
      <div class="actions" style="display:flex;gap:8px;justify-content:flex-end"><a class="btnlike" href="#prod-recipes">Bekor</a><button>Saqlash</button></div>
    </form>`;
  const form = $('#rf', v);
  const drawLines = () => {
    $('#lines', v).innerHTML = lines.map((l, i) => `<tr data-i="${i}"><td><select data-k="productId" style="min-width:200px">${popts(l.productId)}</select></td>
      <td><input data-k="qty" type="number" step="0.0001" min="0" value="${esc(l.qty)}" style="width:110px"></td>
      <td>${l.alts.map((a, j) => `<div class="row" style="gap:4px;margin-bottom:4px"><select data-alt="${j}" data-ak="productId">${popts(a.productId)}</select>
        <input data-alt="${j}" data-ak="qty" type="number" step="0.0001" min="0" placeholder="miqdori (bo'sh = bir xil)" value="${esc(a.qty)}" style="width:150px">
        <button type="button" class="ghost small" data-altdel="${j}">✕</button></div>`).join('')}<button type="button" class="ghost small" data-altadd>+ alternativ</button></td>
      <td><button type="button" class="ghost small" data-del>✕</button></td></tr>`).join('');
  };
  const drawOuts = () => {
    // Ajratish: each output's own range (kg, for the base batch; optional)
    const split = form?.elements.kind.value === 'split';
    $('#outs', v).innerHTML = `<tr><th>Mahsulot</th><th>Tannarx</th><th></th>${split ? '<th>Eng kami, kg</th><th>Eng ko\'pi, kg</th>' : ''}<th></th></tr>` + outputs.map((o, i) => `<tr data-o="${i}"><td><select data-k="productId">${popts(o.productId, (p) => p.kind !== 'milk' && !p.has_variants)}</select></td>
      <td><select data-k="costMode">${Object.entries(MODE).map(([k, t]) => `<option value="${k}" ${o.costMode === k ? 'selected' : ''}>${t}</option>`).join('')}</select></td>
      <td><input data-k="costValue" type="number" step="0.01" min="0" value="${esc(o.costValue)}" placeholder="${o.costMode === 'percent' ? '%' : 'so\'m / kg'}" ${o.costMode === 'rest' ? 'disabled' : ''} style="width:120px"></td>
      ${split ? `<td><input data-k="outMin" type="number" step="0.001" min="0" value="${esc(o.outMin ?? '')}" style="width:100px"></td><td><input data-k="outMax" type="number" step="0.001" min="0" value="${esc(o.outMax ?? '')}" style="width:100px"></td>` : ''}
      <td><button type="button" class="ghost small" data-odel>✕</button></td></tr>`).join('');
  };
  const drawLims = () => {
    // Only this recipe's inputs and their alternatives (plus anything already chosen).
    const ids = new Set([...lines.flatMap((l) => [l.productId, ...l.alts.map((a) => a.productId)]), ...limits.flatMap((x) => x.productIds)].map(Number).filter(Boolean));
    const opts = products.filter((p) => ids.has(Number(p.id)));
    $('#lims', v).innerHTML = limits.map((x, i) => `<div class="row" data-li="${i}" style="border-bottom:1px solid var(--line);padding:6px 0;align-items:end">
      <label>Nomi<input data-k="name" value="${esc(x.name)}" placeholder="masalan: B zakvaska bilan"></label>
      <label style="flex:2">Shu xomashyolar ishlatilsa<select data-k="productIds" multiple size="3">${opts.map((p) => `<option value="${p.id}" ${x.productIds.includes(p.id) ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
      <label>Eng kami, kg<input data-k="outMin" type="number" step="0.001" min="0" value="${esc(x.outMin)}" style="width:100px"></label>
      <label>Eng ko'pi, kg<input data-k="outMax" type="number" step="0.001" min="0" value="${esc(x.outMax)}" style="width:100px"></label>
      <button type="button" class="ghost small" data-lidel>✕</button></div>`).join('');
  };
  drawLims();
  $('#addLim', v).onclick = () => { limits.push({ name: '', productIds: [], outMin: '', outMax: '' }); drawLims(); };
  $('#lims', v).oninput = (e) => {
    const row = e.target.closest('[data-li]'); const k = e.target.dataset.k; if (!row || !k) return;
    limits[row.dataset.li][k] = k === 'productIds' ? [...e.target.selectedOptions].map((o) => Number(o.value)) : e.target.value;
  };
  $('#lims', v).onchange = $('#lims', v).oninput;
  $('#lims', v).onclick = (e) => { const row = e.target.closest('[data-li]'); if (row && e.target.hasAttribute('data-lidel')) { limits.splice(Number(row.dataset.li), 1); drawLims(); } };
  const drawRates = () => {
    // picked from "Qo'shimcha xarajatlar" — the rate comes from the type
    $('#rates', v).innerHTML = rates.map((x, i) => `<tr data-r="${i}"><td><select data-k="wageTypeId"><option value="">— ishbay haq turini tanlang —</option>${wageTypes.map((w) => `<option value="${w.id}" ${String(w.id) === String(x.wageTypeId) ? 'selected' : ''}>${esc(w.name)} — ${fmtNum(w.amount)} so'm</option>`).join('')}</select></td>
      <td><button type="button" class="ghost small" data-rdel>✕</button></td></tr>`).join('')
      + (wageTypes.length ? '' : `<tr><td class="muted">Ishbay haq turlari yo'q — avval <a href="#prod-wages">Qo'shimcha xarajatlar</a>da qo'shing</td></tr>`);
  };
  drawRates();
  $('#addRate', v).onclick = () => { rates.push({ wageTypeId: '', name: '', amount: '' }); drawRates(); };
  $('#rates', v).oninput = (e) => { const tr = e.target.closest('tr[data-r]'); if (tr && e.target.dataset.k) rates[tr.dataset.r][e.target.dataset.k] = e.target.value; };
  $('#rates', v).onchange = $('#rates', v).oninput;
  $('#rates', v).onclick = (e) => { const tr = e.target.closest('tr[data-r]'); if (tr && e.target.hasAttribute('data-rdel')) { rates.splice(Number(tr.dataset.r), 1); drawRates(); } };
  const drawRout = () => {
    $('#rout', v).innerHTML = rout.map((o, i) => `<tr data-ro="${i}"><td><select data-k="productId">${popts(o.productId, (p) => p.kind !== 'milk')}</select></td>
      <td><input data-k="perUnit" type="number" step="0.0001" min="0" value="${esc(o.perUnit)}" placeholder="netto" style="width:90px"></td>
      <td><input data-k="minPerUnit" type="number" step="0.0001" min="0" value="${esc(o.minPerUnit)}" style="width:80px"></td>
      <td><input data-k="maxPerUnit" type="number" step="0.0001" min="0" value="${esc(o.maxPerUnit)}" style="width:80px"></td>
      <td><input data-k="costValue" type="number" step="0.01" min="0" value="${esc(o.costValue)}" style="width:100px"></td>
      <td><input data-k="isContainer" type="checkbox" ${o.isContainer ? 'checked' : ''}></td><td><button type="button" class="ghost small" data-rodel>✕</button></td></tr>`).join('');
  };
  drawRout();
  $('#addRout', v).onclick = () => { rout.push({ productId: '', perUnit: '', minPerUnit: '', maxPerUnit: '', costValue: 0, isContainer: false }); drawRout(); };
  $('#rout', v).oninput = (e) => {
    const tr = e.target.closest('tr[data-ro]'); const k = e.target.dataset.k; if (!tr || !k) return;
    rout[tr.dataset.ro][k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  };
  $('#rout', v).onchange = $('#rout', v).oninput;
  $('#rout', v).onclick = (e) => { const tr = e.target.closest('tr[data-ro]'); if (tr && e.target.hasAttribute('data-rodel')) { rout.splice(Number(tr.dataset.ro), 1); drawRout(); } };
  const kindView = () => {
    const kind = form.elements.kind.value;
    $('#prepHint', v).hidden = stages.find((s) => String(s.id) === form.elements.stageId.value)?.code !== 'prep';
    const rep = kind === 'reprocess';
    $('#reprocWrap', v).hidden = !rep; $('#linesCard', v).hidden = rep;
    $('#prodLabel', v).textContent = rep ? 'Qaysi mahsulot qayta ishlanadi' : 'Chiqadigan mahsulot';
    if (rep && !rout.length) { rout.push({ productId: '', perUnit: 1, minPerUnit: '', maxPerUnit: '', costValue: 800, isContainer: true }, { productId: '', perUnit: '', minPerUnit: '', maxPerUnit: '', costValue: 0, isContainer: false }); drawRout(); }
    const sep = kind === 'separation';
    const split = kind === 'split';
    const multi = sep || split;
    const unit = ['pour', 'pack', 'cap', 'reprocess'].includes(kind);
    $('#prodWrap', v).hidden = multi; $('#outWrap', v).hidden = !multi;
    // Production (quyma, separation, Ajratish) never pays a piece wage: only pouring, packing, capping.
    $('#rateWrap', v).hidden = multi || kind === 'cook';
    // the main separation has no lines, no kg range and is no task (no suggestion, no time limit)
    $('#linesCard', v).hidden = rep || sep; $('#creamRow', v).hidden = !sep;
    $('#suggestWrap', v).hidden = sep; $('#minutesWrap', v).hidden = sep; $('#minutesHint', v).hidden = sep;
    $('#rangeRow', v).hidden = unit || multi; $('#rangeHint', v).hidden = unit || multi; $('#unitHint', v).hidden = !unit; $('#limWrap', v).hidden = unit || multi;
    $('#linesTitle', v).textContent = unit ? 'Nima ketadi (1 dona uchun)' : 'Nima ketadi (asosiy partiya)';
    $('#outHint', v).innerHTML = split
      ? `Masalan 100 kg qaymoqdan: <b>Sariyog'</b> — qat'iy 85 000 so'm/kg, 28–32 kg; <b>Do'lta</b> — qolgan tannarx, 22–27 kg. Chegaralar asosiy partiya uchun yoziladi va ketgan xomashyoga qarab o'zgaradi (87 kg qaymoqda sariyog' 24,36–27,84 kg).
        Biror mahsulot chegaradan chiqsa — topshiriq rahbar tasdig'iga ketadi; chegara bo'sh — tekshirilmaydi. Qat'iy tannarx ketgan xomashyo tannarxidan oshsa, topshiriq yakunlanmaydi.
        Chiqqan mahsulotlar qayerga borishini Tex karta belgilaydi (keyingi bosqich shu yerdan oladi).`
      : "Qat'iy — 1 kg uchun belgilangan tannarx (masalan qaymoq 42 000, undan oshmaydi). Qolgan tannarx — qolgan barcha xarajat shu mahsulotga tushadi.";
    if (multi && !outputs.length) outputs.push({ productId: '', costMode: 'fixed', costValue: '', outMin: '', outMax: '' }, { productId: '', costMode: 'rest', costValue: '', outMin: '', outMax: '' });
    drawOuts();
  };
  drawLines(); kindView();
  form.elements.kind.onchange = kindView; form.elements.stageId.onchange = kindView;
  $('#addLine', v).onclick = () => { lines.push({ productId: '', qty: '', alts: [] }); drawLines(); };
  $('#addOut', v).onclick = () => { outputs.push({ productId: '', costMode: 'rest', costValue: '', outMin: '', outMax: '' }); drawOuts(); };
  $('#lines', v).oninput = (e) => {
    const tr = e.target.closest('tr[data-i]'); if (!tr) return;
    const l = lines[tr.dataset.i];
    if (e.target.dataset.k) l[e.target.dataset.k] = e.target.value;
    if (e.target.dataset.ak) l.alts[e.target.dataset.alt][e.target.dataset.ak] = e.target.value;
  };
  $('#lines', v).onchange = (e) => { $('#lines', v).oninput(e); if (e.target.matches('select')) drawLims(); };
  $('#lines', v).onclick = (e) => {
    const tr = e.target.closest('tr[data-i]'); if (!tr) return;
    const l = lines[tr.dataset.i];
    if (e.target.hasAttribute('data-del')) { lines.splice(Number(tr.dataset.i), 1); drawLines(); }
    if (e.target.hasAttribute('data-altadd')) { l.alts.push({ productId: '', qty: '' }); drawLines(); }
    if (e.target.dataset.altdel != null) { l.alts.splice(Number(e.target.dataset.altdel), 1); drawLines(); }
  };
  $('#outs', v).oninput = (e) => {
    const tr = e.target.closest('tr[data-o]'); if (!tr || !e.target.dataset.k) return;
    outputs[tr.dataset.o][e.target.dataset.k] = e.target.value;
    if (e.target.dataset.k === 'costMode') drawOuts();
  };
  $('#outs', v).onchange = $('#outs', v).oninput;
  $('#outs', v).onclick = (e) => { const tr = e.target.closest('tr[data-o]'); if (tr && e.target.hasAttribute('data-odel')) { outputs.splice(Number(tr.dataset.o), 1); drawOuts(); } };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = form.elements;
    const body = {
      name: f.name.value, kind: f.kind.value, stageId: f.stageId.value ? Number(f.stageId.value) : null, productId: f.productId.value || null, outMin: f.outMin.value, outMax: f.outMax.value, note: f.note.value || null,
      lines: lines.filter((l) => l.productId).map((l) => ({ productId: Number(l.productId), qty: Number(l.qty), alts: l.alts.filter((a) => a.productId).map((a) => ({ productId: Number(a.productId), qty: a.qty === '' ? null : Number(a.qty) })) })),
      outputs: f.kind.value === 'reprocess'
        ? rout.filter((o) => o.productId).map((o) => ({ productId: Number(o.productId), perUnit: o.perUnit === '' ? null : Number(o.perUnit), minPerUnit: o.minPerUnit === '' ? null : Number(o.minPerUnit),
          maxPerUnit: o.maxPerUnit === '' ? null : Number(o.maxPerUnit), costValue: Number(o.costValue) || 0, isContainer: !!o.isContainer }))
        : outputs.filter((o) => o.productId).map((o) => ({ productId: Number(o.productId), costMode: o.costMode, costValue: o.costValue === '' ? null : Number(o.costValue),
          outMin: o.outMin === '' || o.outMin == null ? null : Number(o.outMin), outMax: o.outMax === '' || o.outMax == null ? null : Number(o.outMax) })),
      creamMinPct: f.creamMinPct.value === '' ? null : Number(f.creamMinPct.value), creamMaxPct: f.creamMaxPct.value === '' ? null : Number(f.creamMaxPct.value),
      rates: ['cook', 'separation', 'split'].includes(f.kind.value) ? [] : rates.filter((x) => x.wageTypeId).map((x) => ({ wageTypeId: Number(x.wageTypeId) })),
      limits: f.kind.value === 'cook' ? limits.filter((x) => x.productIds.length).map((x) => ({ name: x.name || null, productIds: x.productIds,
        outMin: x.outMin === '' ? null : Number(x.outMin), outMax: x.outMax === '' ? null : Number(x.outMax) })) : [],
      maxMinutes: f.maxMinutes.value === '' ? null : Number(f.maxMinutes.value),
      suggest: f.suggest.checked,
      ...(f.active ? { active: f.active.checked } : {}),
    };
    try {
      await (id ? prodApi('PUT', `/recipes/${id}`, body) : prodApi('POST', '/recipes', body));
      flash('Tarkib saqlandi');
      setHash('prod-recipes', {});
    } catch (ex) { $('#rErr', v).textContent = ex.message; }
  };
};

// ------------------------------------------------------------------ loss reasons
views['prod-reasons'] = async (v) => {
  const section = hashParams().get('section') || 'tech';
  const [list, m] = await Promise.all([api('GET', `/reasons?section=${section}`, null, '/api/erp'), loadMeta()]);
  const sections = Object.entries(m.reasonSections).filter(([k]) => k !== 'warehouse');
  v.innerHTML = `<div class="presets" style="margin-bottom:12px">${sections.map(([k, t]) => `<button class="ghost small ${k === section ? 'on' : ''}" data-sec="${k}">${t}</button>`).join('')}</div>
    <div class="card"><p class="muted">Har bir bo'limning sabablari faqat o'sha bo'limda ko'rinadi (texnolog sabablari quyuvchiga ko'rinmaydi).
      <b>Tannarxga</b> — shu smenada chiqqan mahsulotlar qimmatlashadi (ishlatilgan sutga qarab bo'linadi). <b>Kompaniya xarajatiga</b> (<b>Xarajat moddasi</b> belgilansa — Foyda-zararda sabab nomi bilan zarar; belgilanmasa yozilmaydi) va <b>xodim hisobiga</b> partiya tannarxiga ta'sir qilmaydi.
      Limit nisbatda ishlaydi: "1000 kg ga 100 kg" — 500 kg sut ishlatilgan smenada 50 kg gacha.</p>
      <table><thead><tr><th>Sabab</th><th>Ta'siri</th><th>Limit</th><th></th></tr></thead><tbody>
      ${list.map((r) => `<tr class="${r.active ? '' : 'voided'}"><td>${esc(r.name)}</td><td>${esc(m.reasonEffects[r.effect] ?? r.effect)}${r.effect === 'company' ? (r.pnl ? ' · <b>Xarajat moddasi</b>' : ' · <span class="muted">Foyda-zararga yozilmaydi</span>') : ''}</td>
        <td>${r.limit_qty != null && r.limit_base ? `${fmtNum(r.limit_qty, 3)} kg / ${fmtNum(r.limit_base, 3)} kg` : '<span class="muted">—</span>'}</td>
        <td>${can('prod.manage') ? `<button class="ghost small" data-edit="${r.id}">Tahrirlash</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Sabab yo\'q</td></tr>'}
      </tbody></table>${can('prod.manage') ? '<button class="small" id="newR" style="margin-top:8px">+ Sabab</button>' : ''}</div>`;
  $$('[data-sec]', v).forEach((b) => { b.onclick = () => setHash('prod-reasons', { section: b.dataset.sec }); });
  const edit = (r = null) => openForm({
    title: r ? 'Sababni tahrirlash' : 'Yangi sabab',
    fields: [
      { name: 'name', label: 'Nomi', value: r?.name, required: true },
      { name: 'effect', label: 'Ta\'siri', type: 'select', options: Object.entries(m.reasonEffects), value: r?.effect ?? 'cost' },
      { name: 'pnl', label: 'Xarajat moddasi — Foyda-zararga yozilsin ("Kompaniya xarajatiga" bo\'lsa)', type: 'checkbox', value: r ? !!r.pnl : true },
      { name: 'limitQty', label: 'Limit: eng ko\'pi, kg', type: 'number', step: '0.001', min: 0, value: r?.limit_qty ?? '', hint: 'Bo\'sh qolsa limit yo\'q' },
      { name: 'limitBase', label: '... shuncha kg ishlatilgan sutga', type: 'number', step: '0.001', min: 0, value: r?.limit_base ?? '', hint: 'Masalan 100 kg / 1000 kg' },
      ...(r ? [{ name: 'active', label: 'Faol', type: 'checkbox', value: !!r.active }] : []),
    ],
    onSubmit: (d) => {
      const body = { ...d, section, limitQty: d.limitQty === '' ? null : Number(d.limitQty), limitBase: d.limitBase === '' ? null : Number(d.limitBase) };
      return r ? api('PATCH', `/reasons/${r.id}`, body, '/api/erp') : api('POST', '/reasons', body, '/api/erp');
    },
  });
  $('#newR', v)?.addEventListener('click', () => edit());
  $$('[data-edit]', v).forEach((b) => { b.onclick = () => edit(list.find((x) => x.id === Number(b.dataset.edit))); });
};

// ------------------------------------------------------------------ Qo'shimcha xarajatlar (piece-wage types)
// Kept once with the rate per unit (Quyish, Qopqoq yopish...). Recipes pick them;
// changing a rate here changes it in every recipe that uses the type. The worker's
// statement shows which task and product each wage came from.
views['prod-wages'] = async (v) => {
  const list = await prodApi('GET', '/wage-types?all=1');
  v.innerHTML = `<div class="card"><h2>Ishbay haq turlari</h2>
    <p class="muted">Tannarxga qo'shiladigan qo'shimcha xarajat — 1 birlik (dona) uchun xodimga yoziladi. Tarkibda tur tanlanadi, summani har safar yozish shart emas.
      Bir nechta xodim birga bajarsa, teng bo'linadi. Xodimning akt sverkasida qaysi topshiriq va mahsulotdan olgani ko'rinadi.</p>
    <table><thead><tr><th>Nomi</th><th class="num">1 birlik uchun, so'm</th><th class="num">Tarkiblarda</th><th></th></tr></thead><tbody>
    ${list.map((w) => `<tr class="${w.active ? '' : 'voided'}"><td><b>${esc(w.name)}</b></td><td class="num">${fmtNum(w.amount)}</td><td class="num">${w.recipes || ''}</td>
      <td><button class="ghost small" data-edit="${w.id}">Tahrirlash</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Hali tur yo\'q</td></tr>'}
    </tbody></table><button class="small" id="newW" style="margin-top:8px">+ Tur</button></div>`;
  const edit = (w = null) => openForm({
    title: w ? 'Ishbay haq turi' : 'Yangi ishbay haq turi',
    fields: [
      { name: 'name', label: 'Nomi (masalan Quyish, Qopqoq yopish)', value: w?.name, required: true },
      { name: 'amount', label: '1 birlik uchun, so\'m', type: 'number', step: '0.01', min: 0, value: w?.amount ?? '', required: true },
      ...(w ? [{ name: 'active', label: 'Faol', type: 'checkbox', value: !!w.active }] : []),
    ],
    onSubmit: (d) => { const body = { ...d, amount: Number(d.amount) }; return w ? prodApi('PATCH', `/wage-types/${w.id}`, body) : prodApi('POST', '/wage-types', body); },
  });
  $('#newW', v).onclick = () => edit();
  $$('[data-edit]', v).forEach((b) => { b.onclick = () => edit(list.find((x) => x.id === Number(b.dataset.edit))); });
};

// ------------------------------------------------------------------ stages and maps
views['prod-stages'] = async (v) => {
  const [stages, meta, products] = await Promise.all([prodApi('GET', '/stages?all=1'), loadMeta(), api('GET', '/products?stock=1', null, '/api/erp')]);
  const manage = can('prod.manage');
  const finished = products.filter((p) => p.kind === 'finished' && !p.parent_id);
  const live = stages.filter((s) => s.active);
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Bosqichlar</h2>
      ${manage ? '<button id="newSt">+ Bosqich</button>' : ''}</div>
    <p class="muted">Har bir bosqich — ombor ("Bosqich" sifatida Omborlar ro'yxatida ham bor). Bosqichdagi mas'ullar uni boshqaradi: oldingi bosqichdan oladi,
      miqdorni kiritadi, "kim bilan qildingiz"ni belgilaydi. <b>O'zgaradigan</b> bosqichda mahsulot boshqasiga aylanadi (tarkib, xomashyo, chegaralar, ishbay haq);
      <b>O'zgarmas</b> bosqichda o'sha mahsulot keyingi joyga o'tadi. Har bir bosqichning qo'shimcha xarajati mahsulotning Tex kartasida tanlanadi (tanlanmasa — xarajatsiz).
      Oldingi bosqichda yo'q miqdor kiritilsa — u manfiyga tushadi va ogohlantirish chiqadi; keyin kelgan mahsulot uni haqiqiy tannarxda yopadi.</p>
    <div class="table-wrap"><table><thead><tr><th>#</th><th>Bosqich</th><th>Turi</th><th>Mas'ullar</th><th></th></tr></thead><tbody>
    ${stages.map((s, i) => `<tr class="${s.active ? '' : 'voided'}"><td>${i + 1}</td><td><b>${esc(s.name)}</b></td><td>${esc(s.type_label)}</td>
      <td>${s.keepers.map(keeperName).join(', ') || '<span class="warn">belgilanmagan</span>'}</td>
      <td style="white-space:nowrap">${manage ? `<button class="ghost small" data-up="${s.id}" ${i ? '' : 'disabled'}>↑</button><button class="ghost small" data-down="${s.id}" ${i < stages.length - 1 ? '' : 'disabled'}>↓</button>
        <button class="ghost small" data-st="${s.id}">Tahrirlash</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div></div>
    <div class="card"><h2>Tex kartalar (tayyor mahsulotlar)</h2>
      <p class="muted">Har bir <b>tayyor</b> mahsulot qaysi bosqichlardan o'tishi va har bir o'zgaradigan bosqichda qaysi tarkib ishlashi.
        "Ishlab chiqarish" yoki "Tayyorlash" yoqilsa — mahsulotning <b>quymasi</b> (quyma tarkibi) tanlanadi: bir quymadan bir nechta tayyor mahsulot chiqishi mumkin.
        "Quyish" / "Qadoqlash" yoqilsa — o'sha tarkib tanlanadi. O'chiq bosqichdan mahsulot o'tmaydi — keyingisiga sakraydi.</p>
      <div class="table-wrap"><table><thead><tr><th>Mahsulot</th><th>Bosqichlar</th><th></th></tr></thead><tbody>
      ${finished.map((p) => `<tr><td><b>${esc(p.name)}</b></td><td class="muted">${p.stages.length ? live.filter((s) => p.stages.includes(s.id)).map((s) => esc(s.name)).join(' → ') : '<span class="warn">Tex karta yo\'q</span>'}</td>
        <td>${manage ? `<button class="ghost small" data-tex="${p.id}">Tex karta</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Tayyor mahsulot yo\'q</td></tr>'}
      </tbody></table></div></div>`;
  const stEdit = (s = null) => {
    const dlg = $('#dlg');
    dlg.innerHTML = `<form method="dialog"><h2>${s ? 'Bosqichni tahrirlash' : 'Yangi bosqich'}</h2>
      <label>Nomi<input name="name" required value="${esc(s?.name ?? '')}"></label>
      <label>Turi<select name="type">${optionsHtml(Object.entries(meta.stageTypes), s?.type ?? 'keep')}</select></label>
      <p class="muted" id="rateL" style="margin:0">Qo'shimcha xarajat (masalan qopqoq yopish 90 so'm) har bir mahsulotning Tex kartasida, shu bosqich qatorida tanlanadi.</p>
      ${s ? '' : `<label>Qayerga qo'yiladi<select name="after"><option value="0">Eng boshiga</option>${stages.map((x) => `<option value="${x.id}" ${x === stages[stages.length - 1] ? 'selected' : ''}>"${esc(x.name)}"dan keyin</option>`).join('')}</select></label>`}
      <div id="keepEd"></div>
      ${s ? `<label style="display:flex;gap:8px;color:var(--text)"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}> Faol</label>` : ''}
      <p class="err" id="dlgErr"></p><div class="actions"><button type="button" class="ghost" value="cancel">Bekor</button><button value="ok">Saqlash</button></div></form>`;
    const form = $('form', dlg);
    const readKeepers = keeperEditor($('#keepEd', dlg), 'stage', meta.staff, s?.keepers ?? []);
    const rateView = () => { $('#rateL', dlg).hidden = form.elements.type.value !== 'keep'; };
    form.elements.type.onchange = rateView; rateView();
    $('button[value=cancel]', dlg).onclick = () => dlg.close();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const f = form.elements;
      const body = { name: f.name.value, type: f.type.value, keepers: readKeepers(),
        ...(s ? { active: f.active.checked } : { after: Number(f.after.value) }) };
      try { await (s ? prodApi('PUT', `/stages/${s.id}`, body) : prodApi('POST', '/stages', body)); dlg.close(); erpMeta = null; route(); } catch (ex) { $('#dlgErr').textContent = ex.message; }
    };
    dlg.showModal();
  };
  $('#newSt', v)?.addEventListener('click', () => stEdit());
  $$('[data-st]', v).forEach((b) => { b.onclick = () => stEdit(stages.find((s) => s.id === Number(b.dataset.st))); });
  const move = (id, dir) => act(async () => {
    const i = stages.findIndex((s) => s.id === id);
    const j = i + dir;
    if (j < 0 || j >= stages.length) return;
    // "after" = the stage it should follow once moved.
    const after = dir < 0 ? (j === 0 ? 0 : stages[j - 1].id) : stages[j].id;
    await prodApi('PUT', `/stages/${id}`, { after });
    route();
  });
  $$('[data-up]', v).forEach((b) => { b.onclick = move(Number(b.dataset.up), -1); });
  $$('[data-down]', v).forEach((b) => { b.onclick = move(Number(b.dataset.down), 1); });
  $$('[data-tex]', v).forEach((b) => { b.onclick = act(() => texCard(Number(b.dataset.tex))); });
};

// The Tex karta of a finished product: stages on / off; a recipe for each 'change' stage.
async function texCard(productId) {
  const t = await prodApi('GET', `/tex/${productId}`);
  const dlg = $('#dlg');
  const HINT = { produce: 'Quyma mahsuloti (quyma tarkibi)', prep: 'Quyma mahsuloti (quyma tarkibi)', reprocess_ok: 'Qayta ishlash tarkibi' };
  wideDialog(dlg, 720);
  dlg.innerHTML = `<form method="dialog"><h2>Tex karta — ${esc(t.product.name)}</h2>
    <div style="display:grid;gap:6px">${t.stages.map((s) => `<div class="row" data-s="${s.id}" style="align-items:center;border-bottom:1px solid var(--line);padding:6px 0">
      <label style="display:flex;gap:8px;color:var(--text);flex:1;align-items:center"><input type="checkbox" data-on ${s.on ? 'checked' : ''}> <b>${esc(s.name)}</b></label>
      ${s.reprocess ? `<label style="flex:2">Qayta ishlangan mahsulot<select data-fill data-plain><option value="">— tanlang —</option>${t.recycled.map((x) => `<option value="${x.id}" ${x.id === s.fill_id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>${t.recycled.length ? '' : '<small class="warn">"Qayta ishlangan" turidagi mahsulot yo\'q — Mahsulotlarda qo\'shing</small>'}</label>`
      : s.tex ? `<div style="flex:2;display:grid;gap:4px">
          <label>Nima quyiladi<select data-fill data-plain><option value="">— tarkibdagi quyma —</option>${t.fills.map((x) => `<option value="${x.id}" ${x.id === s.fill_id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
          <label>Qo'shimcha xarajat (1 dona)<select data-wage data-plain><option value="">— yo'q —</option>${t.wageTypes.map((x) => `<option value="${x.id}" ${x.id === s.wage_type_id ? 'selected' : ''}>${esc(x.name)} — ${fmtNum(x.amount)} so'm</option>`).join('')}</select></label></div>`
      : s.type === 'keep' ? `<label style="flex:2">Qo'shimcha xarajat (1 dona)<select data-wage data-plain><option value="">— yo'q —</option>${t.wageTypes.map((x) => `<option value="${x.id}" ${x.id === s.wage_type_id ? 'selected' : ''}>${esc(x.name)} — ${fmtNum(x.amount)} so'm</option>`).join('')}</select></label>`
      : s.type === 'change' ? `<label style="flex:2">${esc(HINT[s.code] ?? 'Tarkib')}<select data-recipe><option value="">— tanlang —</option>${s.recipes.map((r) => `<option value="${r.id}${r.split ? ':' + r.product_id : ''}" ${r.id === s.recipe_id && (!r.split || r.product_id === s.fill_id) ? 'selected' : ''}>${esc(r.name)}${r.product ? ` → ${esc(r.product)}` : r.product_id ? '' : ' (umumiy)'}</option>`).join('')}</select></label>` : '<span class="muted" style="flex:2">tarkibsiz</span>'}
    </div>`).join('')}</div>
    <div class="row" style="margin-top:10px">
      <label style="flex:1">Idishi<select name="packId" data-plain><option value="">— tanlanmagan —</option>${t.packs.map((x) => `<option value="${x.id}" ${x.id === t.product.pack_id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <label style="flex:1">Etiketkasi<select name="labelId" data-plain><option value="">— tanlanmagan —</option>${t.labels.map((x) => `<option value="${x.id}" ${x.id === t.product.label_id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    </div>
    <label style="margin-top:10px">Partiya<select name="batchFrom" data-plain>${[['open', 'Ochiq'], ['stock', 'Ombordan']].map(([k, x]) => `<option value="${k}" ${k === (t.product.batch_from ?? 'open') ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
    <p class="muted" style="margin-top:4px"><b>Ochiq</b> — quymasi tayyor bo'lishi bilan quyuvchi / qadoqlovchi oynasida o'zi ko'rinadi (buning uchun yuqorida Ishlab chiqarish yoki Tayyorlash yoqilgan bo'lsin); shu quymani sotishda ogohlantirish chiqadi.
      <b>Ombordan</b> — o'zi ko'rinmaydi: xodim "+ Qo'shish"ni bosib, ombordagi quymadan o'zi oladi. Yozilgach, keyingi bosqichlarga odatdagidek o'tadi.</p>
    <p class="muted">Quyish / Qadoqlashda tarkib yo'q: 1 donaga quyma (netto og'irligicha), 1 idish, 1 etiketka va tanlangan ish bay haq. Quyuvchi idishning Yangi yoki Yuvilganini tanlaydi;
      Oxliqqa olinganda idish va etiketka "Yuvilgan" bo'lib omborga qaytadi.</p>
    <p class="muted"><b>Vozvrat omboridan keyin</b> ikki yo'l bor: <b>Yaroqli</b> va <b>Yaroqsiz qayta ishlash</b> (biri yoki ikkalasi yoqiladi). Har biriga "Qayta ishlangan" mahsulot tanlanadi:
      qayta ishlovchi muddati o'tgan mahsulotni olganda idish va etiketka "Yuvilgan" bo'lib qaytadi, qolgani netto og'irligicha shu mahsulotga aylanadi.</p>
    <p class="muted">Quyuvchi qaysi mahsulotni quyishni tanlaydi (keyinchalik buyurtma asosidagi reja ko'rsatadi).</p>
    <p class="err" id="dlgErr"></p><div class="actions"><button type="button" class="ghost" value="cancel">Bekor</button><button value="ok">Saqlash</button></div></form>`;
  const form = $('form', dlg);
  const sync = () => $$('[data-s]', form).forEach((row) => { $$('[data-recipe], [data-fill], [data-wage]', row).forEach((sel) => { sel.disabled = !$('[data-on]', row).checked; }); });
  form.onchange = sync; sync();
  $('button[value=cancel]', dlg).onclick = () => dlg.close();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const stages = $$('[data-s]', form).filter((row) => $('[data-on]', row).checked)
      .map((row) => ({ stageId: Number(row.dataset.s), recipeId: $('[data-recipe]', row)?.value ? Number($('[data-recipe]', row).value.split(':')[0]) : null,
        // Ajratish: "recipe:product", which of its products is the quyma
        ...($('[data-recipe]', row)?.value.includes(':') ? { fillId: Number($('[data-recipe]', row).value.split(':')[1]) } : {}),
        ...($('[data-wage]', row) ? { wageTypeId: $('[data-wage]', row).value || null } : {}),
        ...($('[data-fill]', row) ? { fillId: $('[data-fill]', row).value || null } : {}) }));
    try { await prodApi('PUT', `/map/${productId}`, { stages, packId: form.elements.packId.value || null, labelId: form.elements.labelId.value || null, batchFrom: form.elements.batchFrom.value }); dlg.close(); flash('Tex karta saqlandi'); route(); } catch (ex) { $('#dlgErr').textContent = ex.message; }
  };
  dlg.showModal();
}

// ------------------------------------------------------------------ Reja (plan)
// ------------------------------------------------------------------ Quyish / qadoqlash limitlari
// Each product's lightest and heaviest unit, in grams: the worker cannot finish outside it
// without "Baribir saqlash", which waits for Tasdiqlash.
views['prod-limits'] = async (v) => {
  const list = await prodApi('GET', '/unit-limits');
  const manage = can('prod.manage');
  const none = list.filter((p) => p.min == null && p.max == null).length;
  const groups = [...new Set(list.map((p) => p.stage))].map((c) => list.filter((p) => p.stage === c));
  v.innerHTML = `<div class="card"><h2>Quyish / qadoqlash limitlari</h2>
      <p class="muted">1 dona mahsulot eng kam va eng ko'p necha gramm chiqishi mumkin. Misol: 390–420 gr bo'lsa, 40 kg quymadan 96–102 dona chiqishi kerak.
        Xodim limitdan tashqari son yozsa, ogohlantirish chiqadi. "Baribir saqlash"ni bossa, ish <a href="#prod-approvals">Tasdiqlash</a>ga tushadi va siz tasdiqlamaguncha omborga qabul qilinmaydi.</p>
      ${none ? `<p class="warn">${none} ta mahsulotga limit qo'yilmagan — ularda istalgan son o'tib ketadi.</p>` : ''}
      <div class="row" style="align-items:end"><label style="flex:1">Qidirish<input id="q" type="search" placeholder="Mahsulot nomi"></label>${manage ? '<button id="save" disabled>Saqlash</button>' : ''}</div></div>
    ${groups.map((rows) => `<div class="card table-wrap"><h2>${esc(rows[0].stage_name)}</h2><table><thead><tr><th>Mahsulot</th><th class="num">Netto, gr</th><th class="num">Minimal vazn, gr</th><th class="num">Maksimal vazn, gr</th></tr></thead><tbody>
      ${rows.map((p) => `<tr data-p="${p.id}" data-n="${esc(p.name.toLowerCase())}"><td><b>${esc(p.name)}</b>${p.min == null && p.max == null ? ` <span class="warn">limit yo'q</span>` : ''}</td><td class="num muted">${p.netto_g == null ? '—' : fmtNum(p.netto_g, 3)}</td>
        ${['min', 'max'].map((k) => `<td class="num">${manage ? `<input data-k="${k}" type="number" min="0" step="any" value="${p[k] ?? ''}" style="width:110px">` : p[k] == null ? '—' : fmtNum(p[k], 3)}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>`).join('') || `<div class="card muted">Tex kartasida Quyish yoki Qadoqlash bosqichi bor mahsulot yo'q.</div>`}`;
  const was = Object.fromEntries(list.map((p) => [p.id, p]));
  const changed = () => $$('tr[data-p]', v).map((tr) => ({ productId: Number(tr.dataset.p), min: $('[data-k=min]', tr).value, max: $('[data-k=max]', tr).value }))
    .filter((x) => x.min !== String(was[x.productId].min ?? '') || x.max !== String(was[x.productId].max ?? ''));
  $('#q', v).oninput = (e) => { const q = e.target.value.trim().toLowerCase(); $$('tr[data-p]', v).forEach((tr) => { tr.hidden = !tr.dataset.n.includes(q); }); };
  if (!manage) return;
  $$('[data-k]', v).forEach((el) => { el.oninput = () => { const n = changed().length; $('#save', v).disabled = !n; $('#save', v).textContent = n ? `Saqlash (${n})` : 'Saqlash'; }; });
  $('#save', v).onclick = act(async () => { const items = changed(); await prodApi('PUT', '/unit-limits', { items }); flash(`Limitlar saqlandi: ${items.length} ta mahsulot`); route(); });
};

views['prod-plans'] = async (v) => {
  const q = hashParams();
  const today = todayLocal();
  const day = q.get('day') || today;
  const { shown } = await prodApi('GET', '/plans/shown');
  const [plans, plan, products] = await Promise.all([prodApi('GET', `/plans?from=${addDays(today, -30)}&to=${addDays(today, 60)}`),
    prodApi('GET', `/plans/${day}`).catch(() => null), api('GET', '/products', null, '/api/erp')]);
  const finished = products.filter((x) => x.kind === 'finished' && !x.has_variants && x.active);
  const editable = day >= today && can('prod.manage');
  const dmy = (d) => d.split('-').reverse().join('.');
  // what the admin adds by hand (the orders part comes from Savdo → Buyurtmalar)
  const lines = (plan?.lines ?? []).filter((l) => l.manual > 0).map((l) => ({ productId: l.product_id, qty: l.manual, name: l.product }));
  const fromOrders = (plan?.lines ?? []).filter((l) => l.orders > 0);
  if (!lines.length && editable) lines.push({ productId: '', qty: '' });
  v.innerHTML = `<div class="card" style="margin-bottom:14px"><label style="display:flex;gap:8px;align-items:center;color:var(--text);margin:0"><input type="checkbox" id="pShown" ${shown ? 'checked' : ''} ${can('prod.manage') ? '' : 'disabled'}> Reja ishlab chiqarish ilovasida (texnolog va quyuvchi) ko'rinsin</label>
      <p class="muted" style="margin-bottom:0">${shown ? "Hozir ko'rinadi." : "Hozir yashirilgan: xodimlar ilovasida reja umuman chiqmaydi. Bu yerda hisoblanib turadi."}</p></div>
    <div class="grid2">
    <div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Rejalar</h2>
        ${can('prod.manage') ? `<label style="flex:none">Yangi kun<input type="date" id="newDay" min="${today}"></label>` : ''}</div>
      <p class="muted">Reja = do'konlar buyurtmalari (Savdo sozlamalariga ko'ra yetkazishdan oldingi kun) + qo'lda qo'shilgan (zaxira, oddiy sotuv).
        Texnologga u quyma (kg) bo'lib, quyuvchiga mahsulot bo'yicha ko'rinadi. O'tgan kunning rejasini o'zgartirib bo'lmaydi.</p>
      <table><tbody>${plans.map((x) => `<tr><td><a href="#prod-plans?day=${x.day}"><b>${dmy(x.day)}</b></a>${x.day === today ? ' <span class="badge sent">bugun</span>' : ''}${x.day === day ? ' ◀' : ''}</td>
        <td class="muted">${x.lines.length} ta mahsulot · ${fmtNum(x.lines.reduce((a, l) => a + l.qty, 0))} dona</td><td>${x.editable ? '' : '<span class="muted">yopiq</span>'}</td></tr>`).join('') || '<tr><td class="muted">Reja yo&#39;q</td></tr>'}</tbody></table></div>
    <div class="card"><h2>${dmy(day)} — reja</h2>
      ${plan?.lines.length ? `<table><thead><tr><th>Mahsulot</th><th class="num">Buyurtmalar</th><th class="num">Qo'lda</th><th class="num">Jami</th></tr></thead><tbody>
        ${plan.lines.map((l) => `<tr><td>${esc(l.product)}</td><td class="num">${l.orders ? `${fmtNum(l.orders)} <span class="muted">(${l.order_count})</span>` : '—'}</td><td class="num">${l.manual ? fmtNum(l.manual) : '—'}</td><td class="num"><b>${fmtNum(l.qty)}</b></td></tr>`).join('')}</tbody></table>
        ${plan.delivery_day ? `<p class="muted">Buyurtmalar: <a href="#orders?from=${plan.delivery_day}&to=${plan.delivery_day}">${dmy(plan.delivery_day)} ga yetkaziladiganlar</a>${fromOrders.length ? '' : " — hozircha yo'q"}</p>` : ''}` : ''}
      ${editable ? `<h3 style="margin-top:14px">Qo'lda qo'shish (zaxira, oddiy sotuv)</h3>` : ''}
      <div id="pl"></div>
      ${editable ? `<button class="ghost small" id="addL" style="margin-top:8px">+ Mahsulot</button>
        <label style="display:flex;gap:8px;align-items:center;color:var(--text);margin-top:10px"><input type="checkbox" id="pSuggest" ${plan?.suggest === 0 ? '' : 'checked'}> Reja ishlab chiqarishda tavsiya bo'lib chiqsin — texnolog / quyuvchi ekranida rejaga ko'ra xira raqamlar</label>
        <div class="row" style="margin-top:12px"><button id="saveP">Saqlash</button>${plan?.id ? '<button class="ghost" id="delP">Qo&#39;lda kiritilganni o&#39;chirish</button>' : ''}</div>` : (plan ? '' : '<p class="muted">Bu kun uchun reja yo&#39;q</p>')}
      <p class="err" id="pErr"></p>
      <div id="tv"></div></div></div>`;
  const draw = () => {
    if (!editable) { $('#pl', v).innerHTML = ''; return; }
    $('#pl', v).innerHTML = lines.length ? `<table><thead><tr><th>Tayyor mahsulot</th><th class="num">Soni</th><th></th></tr></thead><tbody>${lines.map((l, i) => `<tr data-i="${i}">
      <td>${editable ? `<select data-k="productId"><option value="">— tanlang —</option>${finished.map((x) => `<option value="${x.id}" ${String(x.id) === String(l.productId) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : esc(l.name ?? '')}</td>
      <td class="num">${editable ? `<input data-k="qty" type="number" min="0" step="1" value="${esc(l.qty)}" style="width:110px">` : fmtNum(l.qty)}</td>
      <td>${editable ? '<button class="ghost small" data-del>✕</button>' : ''}</td></tr>`).join('')}</tbody></table>` : '';
  };
  draw();
  // how the technologist sees it (quyma)
  if (plan) prodApi('GET', `/plans/view?day=${day}`).then((pv) => {
    $('#tv', v).innerHTML = pv.tech.length ? `<h2 style="margin-top:16px">Texnolog uchun (quyma)</h2><table><tbody>${pv.tech.map((t) => `<tr><td>${esc(t.quyma)}<div class="muted">${t.products.map((x) => `${esc(x.product)} ${fmtNum(x.plan)}`).join(', ')}</div></td>
      <td class="num"><b>${fmtNum(t.qty, 3)} ${esc(t.unit)}</b>${t.made ? `<div class="muted">chiqdi ${fmtNum(t.made, 3)}</div>` : ''}</td></tr>`).join('')}</tbody></table>
      ${pv.pour.some((x) => !x.quyma) ? `<p class="warn">Tex kartasida quyma tanlanmagan: ${pv.pour.filter((x) => !x.quyma).map((x) => esc(x.product)).join(', ')}</p>` : ''}` : '';
  }).catch(() => {});
  $('#pShown', v).onchange = act(async (e) => { const next = e.target.checked; await prodApi('PUT', '/plans/shown', { shown: next }); flash(next ? "Reja ilovada ko'rinadi" : 'Reja ilovadan yashirildi'); route(); });
  $('#newDay', v)?.addEventListener('change', (e) => { if (e.target.value) setHash('prod-plans', { day: e.target.value }); });
  if (!editable) return;
  $('#pl', v).oninput = (e) => { const tr = e.target.closest('tr[data-i]'); if (tr && e.target.dataset.k) lines[tr.dataset.i][e.target.dataset.k] = e.target.value; };
  $('#pl', v).onchange = $('#pl', v).oninput;
  $('#pl', v).onclick = (e) => { const tr = e.target.closest('tr[data-i]'); if (tr && e.target.hasAttribute('data-del')) { lines.splice(Number(tr.dataset.i), 1); draw(); } };
  $('#addL', v).onclick = () => { lines.push({ productId: '', qty: '' }); draw(); };
  $('#saveP', v).onclick = act(async () => {
    try { await prodApi('PUT', `/plans/${day}`, { suggest: $('#pSuggest', v).checked, lines: lines.filter((l) => l.productId && Number(l.qty) > 0).map((l) => ({ productId: Number(l.productId), qty: Number(l.qty) })) }); flash('Reja saqlandi'); route(); }
    catch (ex) { $('#pErr', v).textContent = ex.message; }
  });
  $('#delP', v)?.addEventListener('click', act(async () => { if (!confirm("Shu kunning qo'lda kiritilgan rejasi o'chirilsinmi? (Buyurtmalar qoladi.)")) return; await prodApi('DELETE', `/plans/${day}`); flash("O'chirildi"); setHash('prod-plans', {}); }));
};

views['prod-plan-report'] = async (v) => {
  const q = hashParams();
  const f = { from: q.get('from') || addDays(todayLocal(), -13), to: q.get('to') || todayLocal() };
  const days = await prodApi('GET', `/plans/report?from=${f.from}&to=${f.to}`);
  const color = (pct) => (pct == null ? 'inherit' : pct >= 100 ? 'var(--ok)' : pct >= 80 ? 'var(--warn)' : 'var(--err)');
  const tot = { plan: days.reduce((a, d) => a + d.plan, 0), made: days.reduce((a, d) => a + d.rows.reduce((x, r) => x + Math.min(r.made, r.plan), 0), 0) };
  v.innerHTML = `<div class="card"><div class="row"><label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label></div></div>
    <div class="tiles"><div class="tile"><div class="k">Rejalar</div><div class="v">${days.length}</div><div class="s">${days.filter((d) => d.done).length} tasi to'liq bajarilgan</div></div>
      <div class="tile"><div class="k">Bajarilish</div><div class="v" style="color:${color(tot.plan ? (tot.made / tot.plan) * 100 : null)}">${tot.plan ? fmtNum((tot.made / tot.plan) * 100, 1) : '—'}%</div><div class="s">reja: ${fmtNum(tot.plan)} dona</div></div></div>
    ${days.map((d) => `<div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">${d.day.split('-').reverse().join('.')}</h2>
        <b style="font-size:20px;color:${color(d.pct)}">${d.pct ?? '—'}%${d.done ? ' ✓' : ''}</b></div>
      <p class="muted">Rejadan kam: ${d.under} ta mahsulot · ko'p: ${d.over} ta · chiqdi ${fmtNum(d.made)} / ${fmtNum(d.plan)} dona</p>
      <table><thead><tr><th>Mahsulot</th><th class="num">Reja</th><th class="num">Chiqdi</th><th class="num">Farq</th><th class="num">%</th></tr></thead><tbody>
      ${d.rows.map((r) => `<tr><td>${esc(r.product)}</td><td class="num">${fmtNum(r.plan)}</td><td class="num">${fmtNum(r.made)}</td>
        <td class="num" style="color:${r.diff < 0 ? 'var(--err)' : r.diff > 0 ? 'var(--ok)' : 'inherit'}">${r.diff > 0 ? '+' : ''}${fmtNum(r.diff)}</td><td class="num" style="color:${color(r.pct)}">${r.pct ?? '—'}%</td></tr>`).join('')}
      </tbody></table></div>`).join('') || '<div class="card"><p class="muted">Bu davrda reja yo&#39;q</p></div>'}
    <p class="muted">"Chiqdi" — o'sha kuni quyish / qadoqlashdan chiqqan tayyor mahsulot soni.</p>`;
  $('#from', v).onchange = (e) => setHash('prod-plan-report', { ...f, from: e.target.value });
  $('#to', v).onchange = (e) => setHash('prod-plan-report', { ...f, to: e.target.value });
};

views['prod-journal'] = async (v) => {
  const q = hashParams();
  const f = { stageId: q.get('stageId') || '', from: q.get('from') || addDays(todayLocal(), -2), to: q.get('to') || todayLocal() };
  const [stages, list] = await Promise.all([prodApi('GET', '/stages'), prodApi('GET', `/journal?${new URLSearchParams(Object.entries(f).filter(([, x]) => x))}`)]);
  v.innerHTML = `<div class="card"><div class="row"><label>Bosqich<select id="st"><option value="">Hammasi</option>${optionsHtml(stages.map((s) => [s.id, s.name]), f.stageId)}</select></label>
      <label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label></div>
      <p class="muted">Har bir amal: qaysi bosqichda, kim (qaysi profildan) bajardi, kimlar qatnashdi va nima o'tdi.</p></div>
    <div class="card table-wrap"><table><thead><tr><th>Vaqt</th><th>Bosqich</th><th>Kim bajardi</th><th>Nima</th><th>Qatnashganlar</th><th>Holati</th></tr></thead><tbody>
    ${list.map((t) => `<tr><td>${fmtDate(t.done_at || t.created_at)}</td><td>${esc(t.stage ?? '—')}</td><td>${esc(t.user_name ?? '')}</td>
      <td>${esc(t.recipe ?? '')} ${(t.outputs.length ? t.outputs : (t.result?.outputs ?? [])).map((o) => `${esc(o.product ?? '')}: <b>${fmtNum(o.qty, 3)} ${esc(o.unit ?? '')}</b>`).join(', ')}</td>
      <td class="muted">${(t.wages?.length ? t.wages : t.workers).map((w) => `${esc(w.name)}${costs() && w.amount != null ? ` (${fmtMoney(w.amount)})` : ''}`).join(', ')}</td>
      <td>${badge(PTASK, t.status)}${t.cancel_reason ? `<div class="err">${esc(t.cancel_reason)}</div>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Yo\'q</td></tr>'}
    </tbody></table></div>`;
  const go = () => setHash('prod-journal', { stageId: $('#st', v).value, from: $('#from', v).value, to: $('#to', v).value });
  $$('select, input', v).forEach((el) => { el.onchange = go; });
};

// "Partiyalar": the cards between Quyish and the Tayyor mahsulot ombori. Open ones are in
// work (no stock, cost or wage yet); accepted ones show how every difference was settled.
const PBATCH = { open: ['Jarayonda', 'pending'], accepted: ['Qabul qilingan', 'sent'], cancelled: ['Bekor qilingan', 'error'] };
const LOSS_TO = { writeoff: 'hisobdan chiqarildi', expired: "yaroqsizga o'tkazildi", oxliq: 'Oxliqqa berildi', company: 'kompaniya zarari', staff: 'xodim hisobiga', cost: "tannarxga qo'shildi" };
const byName = (a) => esc(String(a ?? '').replace(/^user:/, ''));
views['prod-batches'] = async (v) => {
  const q = hashParams();
  const f = { status: q.get('status') || 'open', from: q.get('from') || addDays(todayLocal(), -6), to: q.get('to') || todayLocal() };
  const boss = can('staff.manage');
  const [mode, list, left] = await Promise.all([prodApi('GET', '/batches/mode'),
    prodApi('GET', `/batches?${new URLSearchParams(f.status === 'open' ? { status: 'open' } : f)}`), boss ? prodApi('GET', '/stage-leftovers') : null]);
  const items = left?.items ?? [];
  const names = [...new Map(list.flatMap((b) => b.steps).sort((a, b) => a.sort - b.sort).map((s) => [s.stage_id, s.stage])).entries()];
  v.innerHTML = `<div class="card"><div class="presets">${[['open', 'Jarayondagilar'], ['accepted', 'Qabul qilingan'], ['all', 'Hammasi']]
      .map(([k, t]) => `<button class="ghost small ${k === f.status ? 'on' : ''}" data-st="${k}">${t}</button>`).join('')}</div>
      ${f.status === 'open' ? '' : `<div class="row" style="margin-top:8px"><label>Dan <input type="date" id="from" value="${f.from}"></label><label>Gacha <input type="date" id="to" value="${f.to}"></label></div>`}
      <p class="muted">Quyishdan omborgacha har bir partiya. Omborchi qabul qilguncha qoldiq, tannarx va ish haqi yozilmaydi.</p></div>
    <div class="card table-wrap"><table><thead><tr><th>Partiya</th><th>Mahsulot</th>${names.map(([, n]) => `<th class="num">${esc(n)}</th>`).join('')}<th class="num">Omborda</th><th>Holati</th></tr></thead><tbody>
      ${list.map((b) => `<tr><td><a href="#" data-batch="${b.id}">${esc(b.label)}</a><div class="muted">${fmtDate(b.created_at)}</div></td><td>${esc(b.product)}${b.limit_note ? `<div class="warn">${esc(b.limit_note)}${LIMIT_ST[b.limit_state] ? ` · <b>${LIMIT_ST[b.limit_state]}</b>` : ''}</div>` : ''}</td>
        ${names.map(([id]) => { const s = b.steps.find((x) => x.stage_id === id); return `<td class="num ${s?.diff ? 'err' : ''}">${!s ? '' : s.qty == null ? '<span class="muted">kutilmoqda</span>' : fmtNum(s.qty, 3)}</td>`; }).join('')}
        <td class="num"><b>${b.status === 'accepted' ? fmtNum(b.result.qty, 3) : ''}</b></td><td>${badge(PBATCH, b.status)}</td></tr>`).join('')
        || `<tr><td colspan="${names.length + 4}" class="muted">${f.status === 'open' ? "Jarayonda partiya yo'q" : "Bu davrda partiya yo'q"}</td></tr>`}
    </tbody></table></div>
    ${boss ? `<div class="card"><h2>Ish tartibi</h2>
      <p>Hozir: <b>${mode.on ? 'Yangi — partiya bilan' : 'Eski — bosqichlarda qoldiq bilan'}</b></p>
      ${mode.on ? (mode.open ? `<p class="muted">Eski tartibga qaytish uchun avval ${mode.open} ta ochiq partiyani qabul qilish yoki bekor qilish kerak.</p>` : '')
        : `<p class="muted">Yangi tartibda bosqichlar faqat sonini yozadi. Yoqishdan oldin bosqichlar bo'sh bo'lishi kerak (texnologdagi quyma qolishi mumkin).</p>
          ${mode.items.length || mode.tasks.length || mode.sent.length ? `<p class="warn">Hali to'siq bor: ${[mode.items.length && `${mode.items.length} ta qoldiq`, mode.tasks.length && `${mode.tasks.length} ta tugallanmagan ish`, mode.sent.length && `${mode.sent.length} ta qabul kutayotgan hujjat`].filter(Boolean).join(', ')}</p>` : ''}`}
      ${mode.noFinish.length ? `<p class="warn">Tex kartasida "Tayyor mahsulot ombori" yo'q, partiya ochib bo'lmaydi: ${mode.noFinish.map((p) => esc(p.name)).join(', ')}</p>` : ''}
      <button id="modeBtn" class="${mode.on ? 'ghost' : ''}" ${mode.on ? (mode.open ? 'disabled' : '') : mode.items.length || mode.tasks.length || mode.sent.length ? 'disabled' : ''}>${mode.on ? 'Eski tartibga qaytarish' : 'Yangi tartibni yoqish'}</button></div>` : ''}
    ${items.length ? `<div class="card"><h2>Bosqichlardagi qoldiqlar</h2>
      <p class="muted">Belgilanganlar tannarxsiz o'chiriladi, zarar yozilmaydi. Oldin tiklash nusxasi olinadi. Bugungi quymani belgilamang.</p>
      <div class="table-wrap"><table><thead><tr><th><input type="checkbox" id="lAll"></th><th>Bosqich</th><th>Mahsulot</th><th class="num">Qoldiq</th><th>Oxirgi harakat</th></tr></thead><tbody>
      ${items.map((x, i) => `<tr><td><input type="checkbox" data-left="${i}"></td><td>${esc(x.stage)}</td><td>${esc(x.product)}</td><td class="num ${x.qty < 0 ? 'err' : ''}">${fmtNum(x.qty, 3)} ${esc(x.unit)}</td><td>${fmtDate(x.last_at)}</td></tr>`).join('')}
      </tbody></table></div><button class="danger" id="lClear" disabled>Belgilanganlarni o'chirish</button></div>` : ''}`;
  const go = (p) => setHash('prod-batches', { ...f, ...p });
  $$('[data-st]', v).forEach((b) => { b.onclick = () => go({ status: b.dataset.st }); });
  $$('[data-batch]', v).forEach((a) => { a.onclick = act(async (e) => { e.preventDefault(); await batchDialog(Number(a.dataset.batch)); }); });
  $('#from', v) && ($('#from', v).onchange = (e) => go({ from: e.target.value }));
  $('#to', v) && ($('#to', v).onchange = (e) => go({ to: e.target.value }));
  $('#modeBtn', v) && ($('#modeBtn', v).onclick = act(async () => {
    if (!confirm(mode.on ? 'Eski tartibga qaytarilsinmi?' : "Yangi tartib yoqilsinmi? Shundan keyin bosqichlar faqat sonini yozadi, qoldiq va ish haqi omborchi qabul qilganda yoziladi. Xodimlarning ilovasi yangilangan bo'lishi kerak.")) return;
    await prodApi('PUT', '/batches/mode', { on: !mode.on }); flash(mode.on ? 'Eski tartib yoqildi' : 'Yangi tartib yoqildi'); route();
  }));
  const boxes = $$('[data-left]', v);
  const picked = () => boxes.filter((b) => b.checked).map((b) => items[Number(b.dataset.left)]);
  const sync = () => { const n = picked().length; $('#lClear', v).disabled = !n; $('#lClear', v).textContent = n ? `Belgilangan ${n} tasini o'chirish` : "Belgilanganlarni o'chirish"; };
  boxes.forEach((b) => { b.onchange = sync; });
  $('#lAll', v) && ($('#lAll', v).onchange = (e) => { boxes.forEach((b) => { b.checked = e.target.checked; }); sync(); });
  $('#lClear', v) && ($('#lClear', v).onclick = act(async () => {
    const rows = picked();
    if (!confirm(`${rows.length} ta qoldiq o'chirilsinmi?\n\n${rows.map((x) => `${x.stage}: ${x.product} — ${fmtNum(x.qty, 3)} ${x.unit}`).join('\n')}`)) return;
    const r = await prodApi('POST', '/stage-leftovers/clear', { items: rows.map((x) => ({ warehouseId: x.warehouse_id, productId: x.product_id, expect: x.qty })) });
    flash(`O'chirildi: ${r.cleared.length} ta. Tiklash nusxasi olindi.`); route();
  }));
};

const LIMIT_ST = { wait: 'tasdiq kutmoqda', ok: 'tasdiqlangan', rejected: 'rad etilgan' };
const BATCH_ACT = {
  limit_ok: () => 'Vazni tasdiqlandi', limit_no: (d) => `Vazni rad etildi: ${esc(d.note ?? '')}`,
  pour: (d) => `Partiya ochildi: ${fmtNum(d.units, 3)}`, pour_edit: (d) => `Quyish tuzatildi: ${fmtNum(d.units, 3)}`,
  step: (d) => `${esc(d.stage)}: ${fmtNum(d.qty, 3)}`, step_edit: (d) => `${esc(d.stage)} tuzatildi: ${fmtNum(d.from, 3)} → ${fmtNum(d.qty, 3)}`,
  split: () => 'Qolgani keyinga qoldirildi', split_from: () => "Oldingi partiyaning qolgani", cancel: (d) => `Bekor qilindi: ${esc(d.reason ?? '')}`,
  accept: (d) => `Omborga qabul qilindi: ${fmtNum(d.counts.at(-1).qty, 3)}`, correct: (d) => `Qabuldan keyin tuzatildi: ${fmtNum(d.from.at(-1).qty, 3)} → ${fmtNum(d.counts.at(-1).qty, 3)} (${esc(d.note)})`,
};
async function batchDialog(id) {
  const b = await prodApi('GET', `/batches/${id}`);
  const dlg = $('#dlg');
  const done = Object.fromEntries((b.result?.counts ?? []).map((c) => [c.stageId, c]));
  wideDialog(dlg, 760);
  dlg.innerHTML = `<form method="dialog"><h2>${esc(b.label)} · ${esc(b.product)} ${badge(PBATCH, b.status)}</h2>
    <p class="muted">${fmtDate(b.created_at)}${b.accepted_at ? ` · qabul qildi: ${byName(b.accepted_by)}, ${fmtDate(b.accepted_at)}` : ''}${b.cancel_reason ? ` · <span class="err">${esc(b.cancel_reason)}</span>` : ''}</p>
    ${b.limit_note ? `<p class="warn">Vazni chegaradan tashqarida: ${esc(b.limit_note)}${LIMIT_ST[b.limit_state] ? ` — <b>${LIMIT_ST[b.limit_state]}</b>${b.limit_by ? ` (${byName(b.limit_by)}${b.limit_answer ? `: ${esc(b.limit_answer)}` : ''})` : ''}` : ''}</p>` : ''}
    <div class="table-wrap"><table><thead><tr><th>Bosqich</th><th>Kim yozdi</th><th class="num">Yozilgan</th>${b.result ? '<th class="num">Yakuniy</th><th>Farq</th>' : ''}</tr></thead><tbody>
    ${b.steps.map((s) => { const c = done[s.stage_id]; return `<tr><td>${esc(s.stage)}</td><td>${esc(s.user_name ?? '')}</td><td class="num ${s.diff ? 'err' : ''}">${s.qty == null ? '—' : fmtNum(s.qty, 3)}</td>
      ${b.result ? `<td class="num"><b>${c?.skipped ? '—' : fmtNum(c?.qty, 3)}</b></td><td>${c?.lost ? `${fmtNum(c.lost.qty, 3)} ta ${LOSS_TO[c.lost.action ?? c.lost.charge]}` : ''}</td>` : ''}</tr>`; }).join('')}
    ${b.result ? `<tr><td>Omborda</td><td>${byName(b.accepted_by)}</td><td></td><td class="num"><b>${fmtNum(b.result.qty, 3)}</b></td><td>${b.result.counts.at(-1).lost ? `${fmtNum(b.result.counts.at(-1).lost.qty, 3)} ta ${LOSS_TO[b.result.counts.at(-1).lost.action ?? b.result.counts.at(-1).lost.charge]}` : ''}</td></tr>` : ''}
    </tbody></table></div>
    <h3>Nimadan</h3><p>${b.inputs.map((l) => `${esc(l.product)}: ${fmtNum(l.qty, 3)} ${esc(l.unit)}${l.drain ? ` + qolgani ${fmtNum(l.drain, 3)}` : ''}`).join('<br>')}</p>
    <h3>Tarix</h3><p>${b.log.map((x) => `<span class="muted">${fmtDate(x.at)} · ${byName(x.actor)}</span> — ${(BATCH_ACT[x.action] ?? (() => esc(x.action)))(x.data)}`).join('<br>')}</p>
    <div class="actions">${b.status === 'open' && b.kind !== 'made' && can('prod.approve') ? '<button type="button" class="danger" id="bCancel">Bekor qilish</button>' : ''}<button value="cancel">Yopish</button></div></form>`;
  $('#bCancel', dlg) && ($('#bCancel', dlg).onclick = async () => {
    const reason = prompt(`${b.label} bekor qilinsinmi? Sababi:`);
    if (!reason) return;
    try { await prodApi('POST', `/batches/${b.id}/cancel`, { reason }); dlg.close(); flash(`${b.label} bekor qilindi`); route(); } catch (e) { flash(e.message, 'err'); }
  });
  dlg.showModal();
}

PAGES.push(
  ['prod-plans', 'Reja', ['prod.manage', 'prod.view'], 'prod'],
  ['prod-plan-report', 'Reja hisoboti', ['prod.manage', 'prod.view'], 'prod'],
  ['prod-stages', 'Bosqichlar va xarita', ['prod.manage', 'prod.view'], 'prod'],
  ['prod-limits', 'Quyish / qadoqlash limitlari', ['prod.manage', 'prod.view'], 'prod'],
  ['prod-batches', 'Partiyalar', ['prod.view', 'prod.approve', 'prod.manage'], 'prod'],
  ['prod-journal', 'Jurnal', ['prod.view', 'prod.approve', 'prod.manage'], 'prod'],
  ['prod', 'Smenalar', ['prod.view', 'prod.approve', 'prod.manage'], 'prod'],
  ['prod-approvals', 'Tasdiqlash', 'prod.approve', 'prod'],
  ['prod-recipes', 'Tarkiblar', ['prod.manage', 'prod.view'], 'prod'],
  ['prod-reasons', 'Yo\'qotish sabablari', 'prod.manage', 'prod'],
  ['prod-wages', "Qo'shimcha xarajatlar", 'prod.manage', 'prod'],
);
Object.assign(PAGE_PARENT, { 'prod-shift': 'prod', 'prod-recipe': 'prod-recipes' });
if (me) show();
