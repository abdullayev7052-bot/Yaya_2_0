'use strict';

// "Savdo" section of the panel (stage 11.1): shops with Excel import and the map,
// vehicles and who drives them, agents with their cashboxes, selling prices
// (base / shop type / agent / shop) and the sales settings with shop types.
// Talks to /api/erp/sales. Loaded after app.js.

const salesApi = (method, path, body) => api(method, path, body, '/api/erp/sales');
const SALES_VIEW = ['sales.view', 'sales.manage', 'sales.prices'];

// Excel import with a check first (nothing saved), then the real import.
function salesImport(box, { title, path, help, describe }) {
  box.innerHTML = `<div class="card"><h2>${esc(title)}</h2><ol class="muted">${help.map((h) => `<li>${h}</li>`).join('')}
      <li>Faylni tanlang — avval tekshiriladi, hech narsa saqlanmaydi.</li><li>Natijani ko'rib, "Import qilish" ni bosing.</li></ol>
    <input type="file" id="xls" accept=".xlsx"><div id="impRes"></div></div>`;
  box.scrollIntoView({ behavior: 'smooth' });
  let file = null;
  const send = (dryRun) => salesApi('POST', path, { file, dryRun });
  $('#xls', box).onchange = act(async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    file = await fileToBase64(f);
    const r = await send(true);
    $('#impRes', box).innerHTML = `<p><b>Tekshiruv natijasi:</b> ${describe(r.summary)}, <span class="${r.summary.errorRows ? 'err' : ''}">xato qatorlar — ${r.summary.errorRows}</span></p>
      <div class="table-wrap" style="max-height:360px;overflow:auto"><table><tr><th>Qator</th><th>Nomi</th><th>Natija</th></tr>
      ${r.rows.map((x) => `<tr><td>${x.sheet ? `${esc(x.sheet)} · ` : ''}${x.row}</td><td>${esc(x.name)}</td>
        <td>${x.errors.length ? `<span class="err">${esc(x.errors.join('; '))}</span>` : `<span class="muted">${esc((x.actions ?? ['ok']).join('; '))}</span>`}</td></tr>`).join('')}</table></div>
      <p>${r.summary.errorRows ? '<span class="err">Xato qatorlar (yoki kataklar) o\'tkazib yuboriladi.</span> ' : ''}<button id="go">Import qilish</button></p>`;
    $('#go', box).onclick = act(async () => {
      const done = await send(false);
      flash(`Import tugadi: ${describe(done.summary)}`);
      route();
    });
  });
}

views.shops = async (v) => {
  const q = hashParams();
  const f = { q: q.get('q') || '', agentId: q.get('agentId') || '', typeId: q.get('typeId') || '', region: q.get('region') || '', all: q.get('all') || '' };
  const [{ shops, regions }, types, agents] = await Promise.all([
    salesApi('GET', `/shops?${new URLSearchParams(Object.entries(f).filter(([, x]) => x))}`), salesApi('GET', '/shop-types'), salesApi('GET', '/agents')]);
  const manage = can('sales.manage');
  const agentOpts = [['', '— biriktirilmagan —'], ...agents.map((a) => [a.id, a.name])];
  const typeOpts = [['', '— tanlanmagan —'], ...types.filter((t) => t.active).map((t) => [t.id, t.name])];
  const opt = (list, cur) => list.map(([k, t]) => `<option value="${esc(k)}" ${String(k) === String(cur) ? 'selected' : ''}>${esc(t)}</option>`).join('');
  v.innerHTML = `
    <div class="card"><div class="row" style="justify-content:space-between"><h2>Do'konlar <span class="muted">(${shops.length})</span></h2>
      <div class="row">${manage ? '<button id="add">+ Do\'kon</button>' : ''}<button class="ghost" id="exp">⬇ Excel'ga eksport</button>
        ${manage ? '<button class="ghost" id="tpl">⬇ Bo\'sh shablon</button><button class="ghost" id="imp">⬆ Excel\'dan import</button>' : ''}</div></div>
      <div class="row" style="margin-top:8px">
        <label>Qidirish <input id="q" value="${esc(f.q)}" placeholder="nomi, egasi, telefon, kod"></label>
        <label>Agent <select id="fAgent"><option value="">Hammasi</option><option value="none" ${f.agentId === 'none' ? 'selected' : ''}>— biriktirilmagan —</option>${opt(agents.map((a) => [a.id, a.name]), f.agentId)}</select></label>
        <label>Turi <select id="fType"><option value="">Hammasi</option>${opt(types.map((t) => [t.id, t.name]), f.typeId)}</select></label>
        <label>Hudud <select id="fRegion"><option value="">Hammasi</option>${opt(regions.map((r) => [r, r]), f.region)}</select></label>
        <label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="fAll" ${f.all ? 'checked' : ''}> nofaollar ham</label>
      </div></div>
    ${manage ? `<div class="card row" id="bulk" hidden><span id="bulkN"></span><label>Agentga biriktirish <select id="bulkAgent" data-plain>${opt(agentOpts, '')}</select></label><button id="bulkGo">Biriktirish</button></div>` : ''}
    <div class="card table-wrap"><table><thead><tr>${manage ? '<th><input type="checkbox" id="chkAll"></th>' : ''}<th>Do'kon</th><th>Telefon</th><th>Manzil</th><th>Turi</th><th>Agent</th>
      <th>Keyingi tashrif</th><th class="num">Qarz limiti</th><th class="num">Qarzi</th><th>Xarita</th><th></th></tr></thead><tbody>
      ${shops.map((s) => `<tr ${s.active ? '' : 'class="muted"'}>${manage ? `<td><input type="checkbox" data-chk="${s.id}"></td>` : ''}
        <td><b>${esc(s.name)}</b>${s.code ? ` <code>${esc(s.code)}</code>` : ''}${s.active ? '' : ' (nofaol)'}<div class="muted">${esc(s.owner ?? '')}</div></td>
        <td>${esc(s.phone ?? '')}</td><td>${esc(s.address ?? '')}<div class="muted">${esc(s.region ?? '')}</div></td><td>${esc(s.type_name ?? '—')}</td>
        <td>${s.agent_name ? esc(s.agent_name) : '<span class="warn">yo\'q</span>'}</td><td>${esc(s.next_visit ?? '')}</td>
        <td class="num">${s.credit_limit != null ? fmtMoney(s.credit_limit) : '—'}</td><td class="num"><b>${fmtMoney(s.balance)}</b></td>
        <td>${s.lat != null ? `<a href="https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}" target="_blank" rel="noopener">📍</a>` : '<span class="muted">—</span>'}
          ${manage ? ` <button class="ghost small" data-map="${s.id}">${s.lat != null ? 'O\'zgartirish' : 'Belgilash'}</button>` : ''}</td>
        <td class="row">${manage ? `<button class="ghost small" data-edit="${s.id}">Tahrirlash</button><button class="ghost small" data-del="${s.id}" title="O'chirish">🗑</button>` : ''}</td></tr>`).join('')
        || `<tr><td colspan="11" class="muted">Do'kon yo'q. "+ Do'kon" yoki Excel'dan import qiling.</td></tr>`}
    </tbody></table></div><div id="impBox"></div>`;
  const go = (patch) => setHash('shops', { ...f, ...patch });
  $('#q', v).onchange = (e) => go({ q: e.target.value.trim() });
  $('#fAgent', v).onchange = (e) => go({ agentId: e.target.value });
  $('#fType', v).onchange = (e) => go({ typeId: e.target.value });
  $('#fRegion', v).onchange = (e) => go({ region: e.target.value });
  $('#fAll', v).onchange = (e) => go({ all: e.target.checked ? '1' : '' });
  $('#exp', v).onclick = act(() => download('GET', '/api/erp/sales/shops-export.xlsx', `yaya_dokonlar_${todayLocal()}.xlsx`));
  if (!manage) return;
  $('#tpl', v).onclick = act(() => download('GET', '/api/erp/sales/shops-template.xlsx', 'yaya_dokonlar_shablon.xlsx'));
  $('#imp', v).onclick = () => salesImport($('#impBox', v), {
    title: "Do'konlarni Excel'dan import", path: '/shops-import',
    help: ["\"⬇ Excel'ga eksport\" (hozirgi ro'yxat) yoki \"⬇ Bo'sh shablon\" ni yuklab oling va to'ldiring. Yo'riqnoma faylning 2-varag'ida."],
    describe: (s) => `yangi — ${s.created}, yangilanadi — ${s.updated}, yangi tur — ${s.typesCreated}`,
  });
  const form = (s = {}) => [
    { name: 'name', label: "Do'kon nomi", value: s.name, required: true },
    { name: 'code', label: 'Kod (ixtiyoriy, import uchun)', value: s.code },
    { name: 'owner', label: 'Egasi', value: s.owner },
    { name: 'phone', label: 'Telefon', value: s.phone, inputmode: 'tel' },
    { name: 'address', label: 'Manzil', value: s.address },
    { name: 'region', label: 'Hudud', value: s.region, hint: regions.length ? `Mavjud: ${regions.join(', ')}` : '' },
    { name: 'typeId', label: "Do'kon turi (narx shu turga qarab)", type: 'select', options: typeOpts, value: s.type_id ?? '' },
    { name: 'agentId', label: 'Agent', type: 'select', options: agentOpts, value: s.agent_id ?? '' },
    { name: 'nextVisit', label: 'Keyingi tashrif sanasi', type: 'date', value: s.next_visit },
    { name: 'creditLimit', label: "Qarz limiti (so'm, bo'sh = cheklanmagan)", type: 'number', step: 'any', min: 0, value: s.credit_limit },
    { name: 'openingBalance', label: "Boshlang'ich qarz (so'm)", type: 'number', step: 'any', value: s.opening_balance ?? 0 },
    { name: 'note', label: 'Izoh', value: s.note },
    ...(s.id ? [{ name: 'active', label: 'Faol', type: 'checkbox', value: s.active }] : []),
  ];
  const body = (d) => ({ ...d, typeId: d.typeId || null, agentId: d.agentId || null, nextVisit: d.nextVisit || null, creditLimit: d.creditLimit === '' ? null : d.creditLimit });
  $('#add', v).onclick = () => openForm({ title: "Yangi do'kon", fields: form(), onSubmit: async (d) => { await salesApi('POST', '/shops', body(d)); flash("Do'kon qo'shildi"); } });
  $$('[data-edit]', v).forEach((b) => { b.onclick = () => {
    const s = shops.find((x) => x.id === Number(b.dataset.edit));
    openForm({ title: `${s.name} — tahrirlash`, fields: form(s), onSubmit: async (d) => { await salesApi('PATCH', `/shops/${s.id}`, body(d)); flash('Saqlandi'); } });
  }; });
  $$('[data-del]', v).forEach((b) => { b.onclick = act(async () => {
    const s = shops.find((x) => x.id === Number(b.dataset.del));
    if (!confirm(`"${s.name}" o'chirilsinmi? (Tarixi bor do'kon o'chmaydi — uni nofaol qiling.)`)) return;
    await salesApi('DELETE', `/shops/${s.id}`);
    flash("O'chirildi");
    route();
  }); });
  $$('[data-map]', v).forEach((b) => { b.onclick = act(async () => {
    const s = shops.find((x) => x.id === Number(b.dataset.map));
    const r = await openMap({ lat: s.lat, lng: s.lng, name: s.name, address: s.address });
    if (!r) return;
    await salesApi('PATCH', `/shops/${s.id}`, { lat: r.lat, lng: r.lng, ...(s.address ? {} : { address: r.address || null }) });
    flash('Joylashuv saqlandi');
    route();
  }); });
  const checked = () => $$('[data-chk]:checked', v).map((x) => Number(x.dataset.chk));
  const sync = () => { const n = checked().length; $('#bulk', v).hidden = !n; $('#bulkN', v).textContent = `${n} ta do'kon tanlandi`; };
  $$('[data-chk]', v).forEach((x) => { x.onchange = sync; });
  $('#chkAll', v).onchange = (e) => { $$('[data-chk]', v).forEach((x) => { x.checked = e.target.checked; }); sync(); };
  $('#bulkGo', v).onclick = act(async () => {
    const r = await salesApi('POST', '/shops/assign', { ids: checked(), agentId: $('#bulkAgent', v).value || null });
    flash(`${r.n} ta do'kon biriktirildi`);
    route();
  });
};

const ORDER_ST = { new: ['Yangi', 'pending'], loaded: ['Yuklandi', 'sent'], delivered: ['Yetkazildi', 'sent'], partial: ['Qisman', 'pending'], cancelled: ['Bekor', 'error'] };
const orderBadge = (st) => `<span class="badge ${ORDER_ST[st]?.[1] ?? ''}">${ORDER_ST[st]?.[0] ?? esc(st)}</span>`;
const dmy = (d) => (d ? d.split('-').reverse().join('.') : '');

// Order form (panel): shop, delivery date, quantities of every sellable product.
function orderForm(o, ctx) {
  const { shops, products } = ctx;
  const dlg = $('#dlg');
  const qty = Object.fromEntries((o?.lines ?? []).map((l) => [l.product_id, l.qty]));
  dlg.innerHTML = `<form method="dialog" style="min-width:min(560px,92vw)"><h2>${o ? `Buyurtma №${o.number} — ${esc(o.shop)}` : 'Yangi buyurtma'}</h2>
    ${o ? '' : `<label>Do'kon<select name="shop" required><option value="">— tanlang —</option>${shops.map((x) => `<option value="${x.id}">${esc(x.name)}${x.agent_name ? ` · ${esc(x.agent_name)}` : ''}</option>`).join('')}</select></label>`}
    <label>Yetkazish sanasi<input type="date" name="day" required value="${o?.delivery_date ?? addDays(todayLocal(), ctx.settings.next_order_days)}" min="${todayLocal()}"></label>
    <div class="table-wrap" style="max-height:46vh;overflow:auto"><table><thead><tr><th>Mahsulot</th><th class="num">Miqdor</th></tr></thead><tbody>
      ${products.map((p) => `<tr><td>${esc(p.name)} <span class="muted">/${esc(p.unit)}</span></td><td class="num"><input type="number" min="0" step="any" data-q="${p.id}" value="${qty[p.id] ?? ''}" style="width:100px" placeholder="0"></td></tr>`).join('')}
    </tbody></table></div>
    <label>Izoh<input name="note" value="${esc(o?.note ?? '')}"></label>
    ${o?.locked ? `<p class="warn">O'zgartirish muddati o'tgan (${esc(o.lock_at)}). Panelda o'zgartirsangiz, ${dmy(o.production_day)} rejasi ham o'zgaradi.</p>` : ''}
    <p class="err" id="dlgErr"></p>
    <div class="actions"><button type="button" class="ghost" value="cancel">Bekor</button><button value="ok">Saqlash</button></div></form>`;
  const form = $('form', dlg);
  $('button[value=cancel]', dlg).onclick = () => dlg.close();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const lines = $$('[data-q]', form).map((i) => ({ productId: Number(i.dataset.q), qty: Number(i.value || 0) })).filter((l) => l.qty > 0);
    try {
      await salesApi('PUT', '/orders', { uuid: o?.uuid, customerId: o ? o.customer_id : Number(form.shop.value), deliveryDate: form.day.value, note: form.note.value, lines });
      dlg.close();
      flash('Buyurtma saqlandi');
      route();
    } catch (ex) { $('#dlgErr').textContent = ex.message; }
  };
  dlg.showModal();
}

views.orders = async (v) => {
  const q = hashParams();
  const today = todayLocal();
  const f = { from: q.get('from') || today, to: q.get('to') || addDays(today, 7), agentId: q.get('agentId') || '', status: q.get('status') ?? 'active', q: q.get('q') || '' };
  const qs = new URLSearchParams(Object.entries(f).filter(([, x]) => x));
  const [orders, totals, agents, st] = await Promise.all([salesApi('GET', `/orders?${qs}`), salesApi('GET', `/orders/totals?${qs}`), salesApi('GET', '/agents'), salesApi('GET', '/settings')]);
  const manage = can('sales.manage');
  const go = (patch) => setHash('orders', { ...f, ...patch });
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2>Buyurtmalar <span class="muted">(${orders.length})</span></h2>${manage ? '<button id="add">+ Buyurtma</button>' : ''}</div>
      <p class="muted">Agent buyurtmani do'konda keyingi tashrif uchun yozadi (ilovada). Bir do'konga bir sanaga bitta buyurtma.
        ${st.values.orders_to_plan ? `Buyurtmalar yetkazishdan <b>${st.values.plan_offset_days} kun oldingi</b> ishlab chiqarish rejasiga tushadi (<a href="#prod-plans">Reja</a>).` : '<b>Buyurtmalar rejaga aylanmaydi</b> (Savdo sozlamalari).'}
        Agent buyurtmani ishlab chiqarish kunidan ${st.values.order_lock_hours} soat oldingacha o'zgartira oladi.</p>
      <div class="row">
        <label>Yetkazish: dan<input type="date" id="from" value="${f.from}"></label><label>gacha<input type="date" id="to" value="${f.to}"></label>
        <label>Agent<select id="ag"><option value="">Hammasi</option>${agents.map((a) => `<option value="${a.id}" ${String(a.id) === f.agentId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
        <label>Holati<select id="st" data-plain>${[['active', 'Faol (bekorsiz)'], ['', 'Hammasi'], ...Object.entries(ORDER_ST).map(([k, [t]]) => [k, t])].map(([k, t]) => `<option value="${k}" ${k === f.status ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>Do'kon<input id="q" value="${esc(f.q)}" placeholder="nomi yoki kodi"></label></div></div>
    <div class="card"><h2>Mahsulotlar bo'yicha jami</h2><div class="table-wrap"><table><thead><tr><th>Mahsulot</th><th class="num">Miqdor</th><th class="num">Buyurtmalar</th></tr></thead><tbody>
      ${totals.map((t) => `<tr><td>${esc(t.product)}</td><td class="num"><b>${fmtNum(t.qty, 3)}</b> ${esc(t.unit)}</td><td class="num">${t.orders}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Yo\'q</td></tr>'}
    </tbody></table></div></div>
    <div class="card table-wrap"><table><thead><tr><th>№</th><th>Yetkazish</th><th>Do'kon</th><th>Agent</th><th>Mahsulotlar</th><th class="num">Jami</th><th>Holati</th><th>Kim yozdi</th><th></th></tr></thead><tbody>
      ${orders.map((o) => `<tr ${o.status === 'cancelled' ? 'class="muted"' : ''}><td>${o.number}</td><td><b>${dmy(o.delivery_date)}</b><div class="muted">reja: ${dmy(o.production_day)}</div></td>
        <td>${esc(o.shop)}<div class="muted">${esc(o.region ?? '')}</div></td><td>${esc(o.agent ?? '—')}</td>
        <td>${o.lines.map((l) => `${esc(l.product)}: <b>${fmtNum(l.qty, 3)}</b>${l.suggested != null && Math.abs(l.suggested - l.qty) > 0.0005 ? ` <span class="${l.qty > l.suggested ? 'warn' : 'err'}">(tavsiya ${fmtNum(l.suggested, 3)})</span>` : ''}`).join('<br>')}</td>
        <td class="num">${fmtNum(o.total, 3)}</td>
        <td>${orderBadge(o.status)}${o.status === 'new' ? (o.locked ? '<div class="muted">🔒 qulflangan</div>' : `<div class="muted">${esc(o.lock_at)} gacha</div>`) : ''}${o.cancel_reason ? `<div class="err">${esc(o.cancel_reason)}</div>` : ''}</td>
        <td class="muted">${esc((o.created_by ?? '').replace(/^user:/, ''))} · ${o.source === 'app' ? 'ilova' : 'panel'}${o.updated_by ? `<br>o'zgartirdi: ${esc(o.updated_by.replace(/^user:/, ''))}` : ''}</td>
        <td class="row">${manage && o.status === 'new' ? `<button class="ghost small" data-edit="${o.id}">Tahrirlash</button><button class="ghost small" data-cancel="${o.id}">Bekor</button>` : ''}</td></tr>`).join('')
        || '<tr><td colspan="9" class="muted">Bu davrda buyurtma yo\'q</td></tr>'}
    </tbody></table></div>`;
  $('#from', v).onchange = (e) => go({ from: e.target.value });
  $('#to', v).onchange = (e) => go({ to: e.target.value });
  $('#ag', v).onchange = (e) => go({ agentId: e.target.value });
  $('#st', v).onchange = (e) => go({ status: e.target.value });
  $('#q', v).onchange = (e) => go({ q: e.target.value.trim() });
  if (!manage) return;
  let ctx = null;
  const loadCtx = async () => ctx ?? (ctx = await Promise.all([salesApi('GET', '/shops'), salesApi('GET', '/sellable')]).then(([sh, products]) => ({ shops: sh.shops, products, settings: st.values })));
  $('#add', v).onclick = act(async () => orderForm(null, await loadCtx()));
  $$('[data-edit]', v).forEach((b) => { b.onclick = act(async () => orderForm(orders.find((o) => o.id === Number(b.dataset.edit)), await loadCtx())); });
  $$('[data-cancel]', v).forEach((b) => { b.onclick = act(async () => {
    const o = orders.find((x) => x.id === Number(b.dataset.cancel));
    const reason = prompt(`№${o.number} (${o.shop}, ${dmy(o.delivery_date)}) bekor qilinsinmi? Sababi:`);
    if (reason === null) return;
    await salesApi('POST', `/orders/${o.id}/cancel`, { reason });
    flash('Bekor qilindi');
    route();
  }); });
};

views.vehicles = async (v) => {
  const [list, agents] = await Promise.all([salesApi('GET', '/vehicles'), salesApi('GET', '/agents')]);
  const manage = can('sales.manage');
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2>Mashinalar</h2>${manage ? '<button id="add">+ Mashina</button>' : ''}</div>
    <p class="muted">Har bir mashina — alohida ombor (qoldig'i doim ko'rinadi). Bir vaqtda bitta mashinada bitta agent ishlaydi.
      Agent ishga chiqmasa, mashinani boshqa agent yoki supervayzerga vaqtincha bering — kim qachon haydagani tarixda qoladi, hisobotlar mashina bo'yicha ham, agent bo'yicha ham bo'ladi.</p></div>
    <div class="card table-wrap"><table><thead><tr><th>Mashina</th><th>Raqami</th><th>Mas'ul agent</th><th class="num">Ichida (jami birlik)</th><th>Tarix</th><th></th></tr></thead><tbody>
    ${list.map((x) => `<tr ${x.active ? '' : 'class="muted"'}><td><b>${esc(x.name)}</b>${x.active ? '' : ' (o\'chirilgan)'}<div class="muted">${esc(x.note ?? '')}</div></td><td><code>${esc(x.plate ?? '')}</code></td>
      <td>${manage && x.active ? `<select data-agent="${x.id}" data-plain><option value="">— yo'q —</option>${agents.map((a) => `<option value="${a.id}" ${a.id === x.agent_id ? 'selected' : ''}>${esc(a.name)}${a.vehicle && a.vehicle.id !== x.id ? ` (hozir: ${esc(a.vehicle.name)})` : ''}</option>`).join('')}</select>`
        : esc(x.agent ?? '—')}</td>
      <td class="num">${fmtNum(x.stock_qty, 3)}</td>
      <td class="muted">${x.history.slice(0, 3).map((h) => `${esc(h.agent)}: ${fmtDate(h.from_at)} — ${h.to_at ? fmtDate(h.to_at) : '<b>hozir</b>'}`).join('<br>') || '—'}</td>
      <td>${manage ? `<button class="ghost small" data-edit="${x.id}">Tahrirlash</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Mashina yo\'q</td></tr>'}
    </tbody></table></div>`;
  if (!manage) return;
  const form = (x = {}) => [
    { name: 'name', label: 'Nomi (masalan Damas 1)', value: x.name, required: true },
    { name: 'plate', label: 'Davlat raqami', value: x.plate },
    { name: 'note', label: 'Izoh', value: x.note },
    ...(x.id ? [{ name: 'active', label: 'Faol (o\'chirish uchun mashina bo\'sh bo\'lishi kerak)', type: 'checkbox', value: x.active }]
      : [{ name: 'agentId', label: "Mas'ul agent", type: 'select', options: [['', '— keyin —'], ...agents.map((a) => [a.id, a.name])] }]),
  ];
  $('#add', v).onclick = () => openForm({ title: 'Yangi mashina', fields: form(), onSubmit: async (d) => { await salesApi('POST', '/vehicles', { ...d, agentId: d.agentId || null }); flash("Mashina qo'shildi (ombori ham ochildi)"); } });
  $$('[data-edit]', v).forEach((b) => { b.onclick = () => {
    const x = list.find((y) => y.id === Number(b.dataset.edit));
    openForm({ title: `${x.name} — tahrirlash`, fields: form(x), onSubmit: async (d) => { await salesApi('PATCH', `/vehicles/${x.id}`, d); flash('Saqlandi'); } });
  }; });
  $$('[data-agent]', v).forEach((s) => { s.onchange = act(async () => {
    const a = agents.find((y) => String(y.id) === s.value);
    if (a?.vehicle && !confirm(`${a.name} hozir "${a.vehicle.name}" da. Shu mashinaga o'tkazilsinmi? (U mashina agentsiz qoladi.)`)) { route(); return; }
    await salesApi('POST', `/vehicles/${s.dataset.agent}/agent`, { agentId: s.value || null });
    flash("Mas'ul agent o'zgardi");
    route();
  }); });
};

views.agents = async (v) => {
  const agents = await salesApi('GET', '/agents');
  v.innerHTML = `<div class="card"><h2>Agentlar</h2>
    <p class="muted">Agent — rolida "Agent" ruxsati bor xodim (<a href="#staff">Xodimlar</a>, <a href="#roles">Rollar va ruxsatlar</a>). Har bir agentga o'z kassasi o'zi ochiladi — do'konlardan olingan naqd pul shu yerga tushadi.</p></div>
    <div class="card table-wrap"><table><thead><tr><th>Agent</th><th>Telefon</th><th>Mashina</th><th class="num">Do'konlari</th><th class="num">Kassasida (naqd)</th><th></th></tr></thead><tbody>
    ${agents.map((a) => `<tr><td><b>${esc(a.name)}</b> <span class="muted">${esc(a.login)}</span></td><td>${esc(a.phone ?? '')}</td>
      <td>${a.vehicle ? `${esc(a.vehicle.name)} <code>${esc(a.vehicle.plate ?? '')}</code>` : '<span class="warn">mashina yo\'q</span>'}</td>
      <td class="num"><a href="#shops?agentId=${a.id}">${a.shops}</a></td><td class="num">${fmtMoney(a.cash)}</td>
      <td><a class="muted" href="#agent-statement?id=${a.id}">Akt-sverka</a></td></tr>`).join('')
      || '<tr><td colspan="6" class="muted">Agent yo\'q. Xodimlar sahifasida xodimga "Agent" rolini bering.</td></tr>'}
    </tbody></table></div>`;
};

views.prices = async (v) => {
  const [g, { shops }] = await Promise.all([salesApi('GET', '/prices'), salesApi('GET', '/shops')]);
  const edit = can('sales.prices');
  const cell = (pid, scope, val) => (edit ? `<input class="num" style="width:96px" type="number" min="0" step="any" data-p="${pid}" data-scope="${scope}" value="${val ?? ''}" placeholder="—">`
    : val != null ? fmtMoney(val) : '<span class="muted">—</span>');
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2>Sotuv narxlari</h2>
      <div class="row"><button class="ghost" id="exp">⬇ Excel (shablon)</button>${edit ? '<button class="ghost" id="imp">⬆ Excel\'dan import</button>' : ''}</div></div>
    <p class="muted">Qaysi narx ishlaydi: <b>aniq do'kon narxi</b> → <b>do'kon turi narxi</b> (shu turdagi hamma do'konlarga qat'iy) → <b>agent narxi</b> → <b>umumiy narx</b>.
      Bo'sh katak — o'sha daraja ishlatilmaydi. <b>Oddiy sotuv</b> (monoblokda) — o'z narxi, bo'sh bo'lsa umumiy narx. Narx sotuv paytida hujjatga yozib qo'yiladi: keyin o'zgarsa ham eski sotuv o'zgarmaydi.
      Ro'yxatda "Tayyor mahsulot" turidagi va "Sotuv uchun mavjud" belgili mahsulotlar.${edit ? '' : ' <b>Narxni faqat "Sotuv narxlari" ruxsati borlar o\'zgartiradi.</b>'}</p></div>
    <div class="card table-wrap"><table><thead><tr><th>Mahsulot</th><th>Umumiy</th><th>Oddiy sotuv</th>${g.types.map((t) => `<th>Turi: ${esc(t.name)}</th>`).join('')}${g.agents.map((a) => `<th>Agent: ${esc(a.name)}</th>`).join('')}</tr></thead><tbody>
    ${g.products.map((p) => `<tr><td><b>${esc(p.name)}</b> <span class="muted">/${esc(p.unit)}</span></td><td>${cell(p.id, 'base', p.base)}</td><td>${cell(p.id, 'r', p.retail)}</td>
      ${g.types.map((t) => `<td>${cell(p.id, `t:${t.id}`, p.types[t.id])}</td>`).join('')}${g.agents.map((a) => `<td>${cell(p.id, `a:${a.id}`, p.agents[a.id])}</td>`).join('')}</tr>`).join('')
      || `<tr><td colspan="${3 + g.types.length + g.agents.length}" class="muted">Sotiladigan mahsulot yo'q (Ombor → Mahsulotlar: "Tayyor mahsulot" turi)</td></tr>`}
    </tbody></table></div>
    <div class="card"><h2>Aniq do'kon narxlari</h2>
      ${edit ? `<form id="shopP" class="row"><label>Do'kon <select name="shop" required>${shops.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>
        <label>Mahsulot <select name="product" required>${g.products.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
        <label>Narx <input name="price" type="number" min="0" step="any" required></label><button>Saqlash</button></form>` : ''}
      <div class="table-wrap"><table><thead><tr><th>Do'kon</th><th>Mahsulot</th><th class="num">Narx</th><th>O'zgartirdi</th><th></th></tr></thead><tbody>
      ${g.shopPrices.map((r) => `<tr><td>${esc(r.shop)}</td><td>${esc(r.product)}</td><td class="num"><b>${fmtMoney(r.price)}</b></td><td class="muted">${esc(r.updated_by ?? '')} ${fmtDate(r.updated_at)}</td>
        <td>${edit ? `<button class="ghost small" data-rm="${r.product_id}|c:${r.shop_id}">🗑</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Yo\'q</td></tr>'}
      </tbody></table></div></div><div id="impBox"></div>`;
  $('#exp', v).onclick = act(() => download('GET', '/api/erp/sales/prices.xlsx', `yaya_narxlar_${todayLocal()}.xlsx`));
  if (!edit) return;
  $('#imp', v).onclick = () => salesImport($('#impBox', v), {
    title: "Narxlarni Excel'dan import", path: '/prices-import',
    help: ["\"⬇ Excel (shablon)\" ni yuklab oling — unda hozirgi narxlar bor. Kerakli kataklarni o'zgartiring: bo'sh katak o'zgarmaydi, \"-\" narxni o'chiradi."],
    describe: (s) => `o'rnatiladi — ${s.set}, o'chiriladi — ${s.removed}`,
  });
  $$('[data-p]', v).forEach((i) => { i.onchange = act(async () => {
    await salesApi('PUT', '/prices', { productId: Number(i.dataset.p), scope: i.dataset.scope, price: i.value === '' ? null : Number(i.value) });
    i.style.background = 'var(--ok-bg, #e8f3ee)';
    flash(i.value === '' ? "Narx olib tashlandi" : 'Narx saqlandi');
  }); });
  $('#shopP', v) && ($('#shopP', v).onsubmit = act(async (e) => {
    e.preventDefault();
    const fm = e.target;
    await salesApi('PUT', '/prices', { productId: Number(fm.product.value), scope: `c:${fm.shop.value}`, price: Number(fm.price.value) });
    flash('Saqlandi');
    route();
  }));
  $$('[data-rm]', v).forEach((b) => { b.onclick = act(async () => {
    const [p, scope] = b.dataset.rm.split('|');
    await salesApi('PUT', '/prices', { productId: Number(p), scope, price: null });
    route();
  }); });
};

views['sales-settings'] = async (v) => {
  const [types, s] = await Promise.all([salesApi('GET', '/shop-types'), salesApi('GET', '/settings')]);
  const manage = can('sales.manage');
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2>Do'kon turlari</h2>${manage ? '<button id="addT">+ Tur</button>' : ''}</div>
      <p class="muted">Har bir turga <a href="#prices">Narxlar</a> sahifasida qat'iy narx beriladi — o'sha turdagi hamma do'konlarga.</p>
      <div class="table-wrap"><table><thead><tr><th>Turi</th><th class="num">Do'konlar</th><th></th></tr></thead><tbody>
      ${types.map((t) => `<tr ${t.active ? '' : 'class="muted"'}><td><b>${esc(t.name)}</b>${t.active ? '' : ' (nofaol)'}</td><td class="num"><a href="#shops?typeId=${t.id}">${t.shops}</a></td>
        <td class="row">${manage ? `<button class="ghost small" data-tedit="${t.id}">Tahrirlash</button>${t.shops ? '' : `<button class="ghost small" data-tdel="${t.id}">🗑</button>`}` : ''}</td></tr>`).join('')
        || '<tr><td colspan="3" class="muted">Tur yo\'q</td></tr>'}</tbody></table></div></div>
    <div class="card"><h2>Buyurtma va tashrif sozlamalari</h2>
      <p class="muted">Agent do'konda keyingi tashrif uchun buyurtma oladi. Do'konda bir vaqtda faqat bitta keyingi tashrif sanasi bo'ladi.
        Har tashrifda do'kondagi eski mahsulot to'liq qaytarib olinadi, shuning uchun tashriflar orasi kamida belgilangan kundan qisqa bo'lmaydi.</p>
      <form id="st" class="grid2">${Object.entries(s.fields).map(([k, d]) => (k === 'orders_to_plan'
        ? `<label style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" name="${k}" ${s.values[k] ? 'checked' : ''} ${manage ? '' : 'disabled'}> ${esc(d.label)}</label>`
        : `<label>${esc(d.label)}<input type="number" name="${k}" min="${d.min}" max="${d.max}" step="1" value="${s.values[k]}" ${manage ? '' : 'disabled'}></label>`)).join('')}
        <p class="muted" style="grid-column:1/-1">Masalan: "Reja yetkazishdan 1 kun oldin" — 3-dekabrga yozilgan buyurtmalar 2-dekabr ishlab chiqarish rejasiga tushadi.
          "6 soat oldingacha" — ishlab chiqarish kuni 00:00 dan 6 soat oldin, ya'ni oldingi kun soat 18:00 gacha buyurtmani o'zgartirish mumkin.
</p>
        ${manage ? '<div><button>Saqlash</button></div>' : ''}</form></div>
    <div class="card" id="rcpt"></div>`;
  receiptCard($('#rcpt', v), manage);
  if (!manage) return;
  const tform = (t = {}) => [{ name: 'name', label: 'Nomi', value: t.name, required: true }, ...(t.id ? [{ name: 'active', label: 'Faol', type: 'checkbox', value: t.active }] : [])];
  $('#addT', v).onclick = () => openForm({ title: "Yangi do'kon turi", fields: tform(), onSubmit: (d) => salesApi('POST', '/shop-types', d) });
  $$('[data-tedit]', v).forEach((b) => { b.onclick = () => {
    const t = types.find((x) => x.id === Number(b.dataset.tedit));
    openForm({ title: `${t.name} — tahrirlash`, fields: tform(t), onSubmit: (d) => salesApi('PATCH', `/shop-types/${t.id}`, d) });
  }; });
  $$('[data-tdel]', v).forEach((b) => { b.onclick = act(async () => {
    if (!confirm("Tur va uning narxlari o'chirilsinmi?")) return;
    await salesApi('DELETE', `/shop-types/${b.dataset.tdel}`);
    route();
  }); });
  $('#st', v).onsubmit = act(async (e) => {
    e.preventDefault();
    const fm = e.target;
    const body = Object.fromEntries(Object.keys(s.fields).map((k) => [k, k === 'orders_to_plan' ? Number(fm[k].checked) : Number(fm[k].value)]));
    await salesApi('PUT', '/settings', body);
    flash('Saqlandi');
    route();
  });
};

// ------------------------------------------------------------------ receipts (80 mm)
// Prints an HTML receipt from the server through a hidden frame.
function printHtml(html) {
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.append(f);
  f.onload = () => { setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 60000); }, 300); };
  f.srcdoc = html;
}

// "Chek sozlamalari": order of the rows (↑ ↓), shown or hidden, width, font, texts, preview.
async function receiptCard(box, manage) {
  const { settings, rows } = await salesApi('GET', '/receipt-settings');
  const cur = JSON.parse(JSON.stringify(settings));
  const draw = () => {
    box.innerHTML = `<h2>Chek sozlamalari</h2>
      <p class="muted">Ertalabki yuklama cheki (har bir do'kon uchun) va agent uchun umumiy chek shu ko'rinishda chiqadi. Qatorlarni ↑ ↓ bilan suring, keraksizini o'chiring.</p>
      <div class="grid2"><div><table><tbody>${cur.rows.map((r, i) => `<tr><td style="width:36px"><input type="checkbox" data-on="${i}" ${r.on ? 'checked' : ''} ${manage ? '' : 'disabled'}></td>
          <td>${esc(rows[r.key] ?? r.key)}</td><td class="row" style="justify-content:flex-end">${manage ? `<button class="ghost small" data-up="${i}" ${i ? '' : 'disabled'}>↑</button><button class="ghost small" data-down="${i}" ${i < cur.rows.length - 1 ? '' : 'disabled'}>↓</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
        <div class="row" style="flex-direction:column;align-items:stretch">
          <label>Chek eni<select id="rW" data-plain ${manage ? '' : 'disabled'}>${[80, 58].map((w) => `<option value="${w}" ${w === cur.width ? 'selected' : ''}>${w} mm</option>`).join('')}</select></label>
          <label>Shrift o'lchami<input id="rF" type="number" min="8" max="18" value="${cur.fontSize}" ${manage ? '' : 'disabled'}></label>
          <label>Yuqori matn (manzil, telefon...)<input id="rH" value="${esc(cur.header)}" ${manage ? '' : 'disabled'}></label>
          <label>Pastki matn<input id="rB" value="${esc(cur.footer)}" ${manage ? '' : 'disabled'}></label>
          <div class="row"><button class="ghost" id="rPrev">Namuna</button><button class="ghost" id="rPrint">Namunani chop etish</button>${manage ? '<button id="rSave">Saqlash</button>' : ''}</div>
          <iframe id="rFrame" style="width:${cur.width === 58 ? 240 : 320}px;height:520px;border:1px solid var(--line);background:#fff;border-radius:8px"></iframe>
        </div></div>`;
    const read = () => { cur.width = Number($('#rW', box).value); cur.fontSize = Number($('#rF', box).value); cur.header = $('#rH', box).value; cur.footer = $('#rB', box).value; };
    $$('[data-on]', box).forEach((c) => { c.onchange = () => { cur.rows[c.dataset.on].on = c.checked; }; });
    const move = (i, d) => { read(); const r = cur.rows.splice(i, 1)[0]; cur.rows.splice(i + d, 0, r); draw(); };
    $$('[data-up]', box).forEach((b) => { b.onclick = () => move(Number(b.dataset.up), -1); });
    $$('[data-down]', box).forEach((b) => { b.onclick = () => move(Number(b.dataset.down), 1); });
    const sample = async () => { read(); return (await salesApi('POST', '/receipt-sample', { settings: cur })).html; };
    $('#rPrev', box).onclick = act(async () => { $('#rFrame', box).srcdoc = await sample(); });
    $('#rPrint', box).onclick = act(async () => printHtml(await sample()));
    $('#rSave', box) && ($('#rSave', box).onclick = act(async () => { read(); await salesApi('PUT', '/receipt-settings', cur); flash('Chek sozlamalari saqlandi'); $('#rFrame', box).srcdoc = await sample(); }));
    sample().then((h) => { $('#rFrame', box).srcdoc = h; }).catch(() => {});
  };
  draw();
}

// ------------------------------------------------------------------ Yuklama (morning loading)
const LOAD_ST = { sent: ['Qabul kutmoqda', 'pending'], accepted: ['Qabul qilindi', 'sent'], rejected: ['Rad etildi', 'error'], cancelled: ['Bekor qilindi', 'error'] };
views.loading = async (v) => {
  const q = hashParams();
  const day = q.get('day') || todayLocal();
  const agentId = q.get('agentId') || '';
  const { agents } = await salesApi('GET', `/loading?day=${day}`);
  const loader = can('sales.load') || can('sales.manage');
  const sheet = agentId ? await salesApi('GET', `/loading/${agentId}?day=${day}`) : null;
  const products = sheet && loader ? await salesApi('GET', '/sellable') : [];
  v.innerHTML = `<div class="grid2" style="grid-template-columns:minmax(260px,1fr) minmax(320px,3fr)">
    <div class="card"><h2>Yuklama</h2>
      <label>Kun (yetkazish)<input type="date" id="day" value="${day}"></label>
      <p class="muted">Bugun do'konlarga boradigan agentlar. Agentni tanlang — buyurtmalar, cheklar va yuklash.</p>
      <table><tbody>${agents.map((a) => `<tr ${String(a.id) === agentId ? 'style="background:var(--accent-bg,#e8f3ee)"' : ''}><td><a href="#loading?day=${day}&agentId=${a.id}"><b>${esc(a.name ?? '—')}</b></a>
        <div class="muted">${esc(a.vehicle ?? 'mashina yo\'q')} · ${a.shops} do'kon · ${fmtNum(a.qty, 3)}</div></td>
        <td>${a.accepted ? '<span class="badge sent">yuklandi</span>' : a.waiting ? '<span class="badge pending">kutmoqda</span>' : a.rejected ? '<span class="badge error">rad</span>' : ''}</td></tr>`).join('')
        || '<tr><td class="muted">Bu kunga buyurtma yo\'q</td></tr>'}</tbody></table></div>
    <div id="sheet">${sheet ? '' : '<div class="card muted">Chapdan agentni tanlang.</div>'}</div></div>`;
  $('#day', v).onchange = (e) => setHash('loading', { day: e.target.value, agentId });
  if (!sheet) return;
  // quantities to send: order (what is left to load) + reserve
  const qty = new Map(sheet.totals.map((t) => [t.product_id, { order: t.left, reserve: 0 }]));
  const extra = [];
  const box = $('#sheet', v);
  const draw = () => {
    const rows = [...sheet.totals, ...extra.map((pid) => { const p = products.find((x) => x.id === pid); return { product_id: pid, product: p.name, unit: p.unit, order_qty: 0, loaded: 0, left: 0, stock: null }; })];
    box.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2>${esc(sheet.agent.name)} — ${dmy(sheet.day)}</h2>
        <div class="row"><button class="ghost" id="prAll">🖨 Hammasini chop etish</button><button class="ghost" id="prSum">🖨 Agent uchun jami</button></div></div>
      <p class="muted">Mashina: <b>${esc(sheet.vehicle ? `${sheet.vehicle.name} ${sheet.vehicle.plate ?? ''}` : "biriktirilmagan — Savdo → Mashinalar")}</b></p>
      <h3>Do'konlar (${sheet.shops.length})</h3><div class="table-wrap"><table><thead><tr><th>Do'kon</th><th>Buyurtma</th><th class="num">Summa</th><th class="num">Qarzi</th><th></th></tr></thead><tbody>
      ${sheet.shops.map((s) => `<tr><td><b>${esc(s.shop)}</b><div class="muted">${esc([s.owner, s.phone].filter(Boolean).join(', '))}</div></td>
        <td>${s.lines.map((l) => `${esc(l.product)}: <b>${fmtNum(l.qty, 3)}</b>`).join('<br>')}${s.no_price.length ? `<div class="warn">Narx yo'q: ${esc(s.no_price.join(', '))}</div>` : ''}</td>
        <td class="num">${fmtMoney(s.total_sum)}</td><td class="num">${fmtMoney(s.debt)}</td><td><button class="ghost small" data-pr="${s.id}">🖨</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Buyurtma yo\'q</td></tr>'}
      </tbody></table></div></div>
    ${loader ? `<div class="card"><h2>Yuklash (Ombor → Mashina)</h2>
      <p class="muted">Bu sotuv emas — mahsulot mashinaga o'tadi. Agent telefonida qabul qilmaguncha ombordan chiqmaydi. Agent rad etsa, xatoni to'g'irlab qayta yuboring.
        <b>Zaxira</b> — buyurtmadan tashqari qo'shimcha mahsulot.</p>
      <div class="table-wrap"><table><thead><tr><th>Mahsulot</th><th class="num">Buyurtma</th><th class="num">Yuklangan</th><th class="num">Omborda</th><th class="num">Buyurtma uchun</th><th class="num">Zaxira</th></tr></thead><tbody>
      ${rows.map((t) => `<tr><td>${esc(t.product)} <span class="muted">/${esc(t.unit)}</span></td><td class="num">${fmtNum(t.order_qty, 3)}</td><td class="num">${t.loaded ? fmtNum(t.loaded, 3) : '—'}</td>
        <td class="num">${t.stock == null ? '—' : fmtNum(t.stock, 3)}</td>
        <td class="num"><input type="number" min="0" step="any" style="width:90px" data-o="${t.product_id}" value="${qty.get(t.product_id)?.order || ''}"></td>
        <td class="num"><input type="number" min="0" step="any" style="width:90px" data-r="${t.product_id}" value="${qty.get(t.product_id)?.reserve || ''}"></td></tr>`).join('')}
      </tbody></table></div>
      <div class="row" style="margin-top:8px"><label>Zaxiraga mahsulot qo'shish<select id="addP"><option value="">— tanlang —</option>${products.filter((p) => !rows.some((r) => r.product_id === p.id)).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
        <button id="send" ${sheet.vehicle ? '' : 'disabled'}>Agentga yuborish</button><label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="autoPr" checked> yuborgach cheklarni chop etish</label></div></div>` : ''}
    <div class="card"><h2>Yuklamalar</h2><div class="table-wrap"><table><thead><tr><th>№</th><th>Mahsulotlar</th><th>Holati</th><th>Kim</th><th></th></tr></thead><tbody>
      ${sheet.loads.map((l) => `<tr><td>Y-${l.number}</td><td>${l.lines.map((x) => `${esc(x.product)}: <b>${fmtNum(x.qty, 3)}</b>${x.reserve_qty ? ` <span class="muted">(zaxira ${fmtNum(x.reserve_qty, 3)})</span>` : ''}`).join('<br>')}</td>
        <td><span class="badge ${LOAD_ST[l.status]?.[1] ?? ''}">${LOAD_ST[l.status]?.[0] ?? esc(l.status)}</span>${l.reject_reason ? `<div class="err">${esc(l.reject_reason)}</div>` : ''}</td>
        <td class="muted">${esc((l.created_by ?? '').replace(/^user:/, ''))} ${fmtDate(l.created_at)}</td>
        <td class="row"><button class="ghost small" data-prl="${l.id}">🖨</button>${loader && l.status === 'sent' ? `<button class="ghost small" data-cl="${l.id}">Bekor</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Hali yuklanmagan</td></tr>'}
    </tbody></table></div></div>`;
    const pr = (params) => act(async () => printHtml((await salesApi('GET', `/print/loading?${new URLSearchParams({ day, agentId, ...params })}`)).html));
    $('#prAll', box).onclick = pr({ what: 'all' });
    $('#prSum', box).onclick = pr({ what: 'summary' });
    $$('[data-pr]', box).forEach((b) => { b.onclick = pr({ what: 'shop', orderId: b.dataset.pr }); });
    $$('[data-prl]', box).forEach((b) => { b.onclick = pr({ what: 'all', loadId: b.dataset.prl }); });
    $$('[data-cl]', box).forEach((b) => { b.onclick = act(async () => {
      const reason = prompt('Yuklama bekor qilinsinmi? Sababi:');
      if (reason === null) return;
      await salesApi('POST', `/loads/${b.dataset.cl}/cancel`, { reason });
      route();
    }); });
    if (!loader) return;
    const sync = () => {
      $$('[data-o]', box).forEach((i) => { qty.set(Number(i.dataset.o), { ...(qty.get(Number(i.dataset.o)) ?? {}), order: Number(i.value || 0) }); });
      $$('[data-r]', box).forEach((i) => { qty.set(Number(i.dataset.r), { ...(qty.get(Number(i.dataset.r)) ?? {}), reserve: Number(i.value || 0) }); });
    };
    $('#addP', box).onchange = (e) => { sync(); if (e.target.value) { extra.push(Number(e.target.value)); draw(); } };
    $('#send', box).onclick = act(async () => {
      sync();
      const lines = [...qty].map(([productId, x]) => ({ productId, orderQty: x.order || 0, reserveQty: x.reserve || 0 })).filter((l) => l.orderQty + l.reserveQty > 0);
      if (!lines.length) { flash('Miqdor kiriting', 'err'); return; }
      const l = await salesApi('POST', '/loads', { agentId: Number(agentId), day, lines });
      flash(`Yuklama Y-${l.number} yuborildi — agent telefonida qabul qilishi kerak`);
      if ($('#autoPr', box).checked) printHtml((await salesApi('GET', `/print/loading?${new URLSearchParams({ day, agentId, loadId: l.id, what: 'all' })}`)).html);
      route();
    });
  };
  draw();
};

// ------------------------------------------------------------------ Kunlik yopilish (the evening)
const EV_ST = { sent: ['Qabul kutilmoqda', 'pending'], accepted: ['Qabul qilindi', 'sent'], rejected: ['Rad etildi', 'error'], cancelled: ['Bekor', 'error'] };
const evBadge = (st) => `<span class="badge ${EV_ST[st]?.[1] ?? ''}">${EV_ST[st]?.[0] ?? esc(st ?? '')}</span>`;
const STATUS = { new: 'Yangi', expired: "Muddati o'tgan" };

views.closing = async (v) => {
  const q = hashParams();
  const day = q.get('day') || todayLocal();
  const agentId = q.get('agentId') || '';
  const { agents } = await salesApi('GET', `/evening?day=${day}`);
  const sh = agentId ? await salesApi('GET', `/evening/${agentId}?day=${day}`) : null;
  const canReturn = can('sales.load') || can('sales.manage');
  const canCash = can('sales.cash') || can('sales.manage');
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2>Kunlik yopilish</h2><label>Kun<input type="date" id="day" value="${day}"></label></div>
      <p class="muted">Kechqurun agent mashinadagi hamma mahsulotni omborga qaytaradi (toza — o'z omboriga, muddati o'tgan — Vozvrat omboriga) va naqd pulni kassaga topshiradi.
        Omborchi qaytarishni, kassir naqdni <b>qabul qiladi yoki rad etadi</b> — sanab, farq yozilmaydi.</p>
      <div class="table-wrap"><table><thead><tr><th>Agent</th><th class="num">Yuklandi</th><th class="num">Tashrif</th><th class="num">Sotildi</th><th class="num">Qaytarildi</th>
        <th class="num">Naqd / karta / bank</th><th class="num">Kassaga topshirdi</th><th class="num">Kassasida</th><th class="num">Mashinada</th><th>Omborga qaytarish</th></tr></thead><tbody>
      ${agents.map((a) => `<tr ${String(a.id) === agentId ? 'style="background:var(--accent-bg,#e8f3ee)"' : ''}><td><a href="#closing?day=${day}&agentId=${a.id}"><b>${esc(a.name)}</b></a><div class="muted">${esc(a.vehicle ?? '—')}</div></td>
        <td class="num">${fmtNum(a.loaded, 3)}</td><td class="num">${a.visits}${a.skipped ? ` <span class="muted">(+${a.skipped} bo'lmadi)</span>` : ''}</td><td class="num">${fmtMoney(a.sale)}</td><td class="num">${fmtMoney(a.returns)}</td>
        <td class="num">${fmtMoney(a.cash)} / ${fmtMoney(a.card)} / ${fmtMoney(a.bank)}</td><td class="num">${fmtMoney(a.handed)}${a.cash_pending ? `<div class="muted">kutilmoqda ${fmtMoney(a.cash_pending)}</div>` : ''}</td>
        <td class="num"><b>${fmtMoney(a.cash_now)}</b></td>
        <td class="num">${a.left_clean || a.left_expired ? `${fmtNum(a.left_clean, 3)} + <span class="warn">${fmtNum(a.left_expired, 3)}</span>` : '<span class="muted">bo\'sh</span>'}</td>
        <td>${a.return_status ? evBadge(a.return_status) : ''}</td></tr>`).join('') || '<tr><td colspan="10" class="muted">Agent yo\'q</td></tr>'}
      </tbody></table></div></div><div id="ev"></div>`;
  $('#day', v).onchange = (e) => setHash('closing', { day: e.target.value, agentId });
  if (!sh) return;
  const box = $('#ev', v);
  const waiting = sh.returns.find((r) => r.status === 'sent');
  box.innerHTML = `<div class="grid2">
    <div class="card"><h2>${esc(sh.agent.name)} — omborga qaytarish</h2>
      <p class="muted">Mashinada hozir (tizim hisobi: yuklangan − sotilgan + do'kondan qaytgan − hisobdan chiqarilgan):</p>
      <table><thead><tr><th>Mahsulot</th><th>Status</th><th class="num">Miqdor</th><th>Qayerga</th></tr></thead><tbody>
        ${[...sh.clean, ...sh.expired].map((r) => `<tr><td>${esc(r.product)}</td><td>${r.status === 'expired' ? `<span class="warn">${STATUS.expired}</span>` : STATUS.new}</td><td class="num">${fmtNum(r.qty, 3)} ${esc(r.unit)}</td><td class="muted">${esc(r.to ?? '')}</td></tr>`).join('')
          || '<tr><td colspan="4" class="muted">Mashina bo\'sh</td></tr>'}</tbody></table>
      ${sh.returns.map((r) => `<div style="margin-top:10px;padding:8px;border:1px solid var(--line);border-radius:8px"><div class="row" style="justify-content:space-between"><b>Qaytarish №${r.number}</b>${evBadge(r.status)}</div>
        <div class="muted">${r.lines.map((l) => `${esc(l.product)} ${fmtNum(l.qty, 3)}${l.kind === 'expired' ? ' (muddati o\'tgan)' : ''} → ${esc(l.to ?? '')}`).join('; ')}</div>
        ${r.reject_reason ? `<div class="err">${esc(r.reject_reason)}</div>` : ''}
        ${canReturn && r.status === 'sent' ? `<div class="row" style="margin-top:6px"><button class="small" data-racc="${r.id}">Qabul qilish</button><button class="ghost small" data-rrej="${r.id}">Rad etish</button></div>` : ''}</div>`).join('')}
      ${!waiting && (sh.clean.length || sh.expired.length) ? '<p class="muted">Agent hali qaytarishni yubormagan (ilovadan "Omborga qaytarish").</p>' : ''}</div>
    <div class="card"><h2>Kassa topshirish</h2>
      <table><tbody><tr><td>Bugun do'konlardan naqd</td><td class="num">${fmtMoney(sh.day_figures.cash)}</td></tr><tr><td>Bugun kassaga topshirgan</td><td class="num">${fmtMoney(sh.day_figures.handed)}</td></tr>
        <tr><td><b>Agent kassasida hozir</b></td><td class="num"><b>${fmtMoney(sh.cash)}</b></td></tr></tbody></table>
      ${sh.handovers.map((h) => `<div style="margin-top:10px;padding:8px;border:1px solid var(--line);border-radius:8px"><div class="row" style="justify-content:space-between"><b>№${h.number}: ${fmtMoney(h.amount)} so'm</b>${evBadge(h.status)}</div>
        <div class="muted">${fmtDate(h.created_at)}${h.decided_by ? ` · ${esc(h.decided_by.replace(/^user:/, ''))}` : ''}</div>${h.reject_reason ? `<div class="err">${esc(h.reject_reason)}</div>` : ''}
        ${canCash && h.status === 'sent' ? `<div class="row" style="margin-top:6px"><button class="small" data-cacc="${h.id}">Qabul qilish</button><button class="ghost small" data-crej="${h.id}">Rad etish</button></div>` : ''}</div>`).join('')
        || '<p class="muted">Agent hali naqd topshirmagan (ilovadan "Kassaga topshirish").</p>'}</div></div>`;
  const decide = (path, msg, ask) => act(async () => {
    let reason = null;
    if (ask) { reason = prompt('Rad etish sababi:'); if (reason === null) return; }
    await salesApi('POST', path, reason ? { reason } : {});
    flash(msg);
    route();
  });
  $$('[data-racc]', box).forEach((b) => { b.onclick = decide(`/returns/${b.dataset.racc}/accept`, 'Qabul qilindi — mahsulot omborga qaytdi'); });
  $$('[data-rrej]', box).forEach((b) => { b.onclick = decide(`/returns/${b.dataset.rrej}/reject`, 'Rad etildi — mahsulot mashinada qoldi', true); });
  $$('[data-cacc]', box).forEach((b) => { b.onclick = decide(`/handovers/${b.dataset.cacc}/accept`, 'Naqd qabul qilindi — asosiy kassaga tushdi'); });
  $$('[data-crej]', box).forEach((b) => { b.onclick = decide(`/handovers/${b.dataset.crej}/reject`, 'Rad etildi — pul agent kassasida qoldi', true); });
};

// The agent's own account (akt-sverka), read-only: only a writeoff at the agent's
// fault changes it. Not shown with the day's work.
views['agent-statement'] = async (v) => {
  const q = hashParams();
  const id = Number(q.get('id'));
  const f = { from: q.get('from') || '', to: q.get('to') || '' };
  const [st, agents] = await Promise.all([salesApi('GET', `/agents/${id}/statement?${new URLSearchParams(Object.entries(f).filter(([, x]) => x))}`), salesApi('GET', '/agents')]);
  const a = agents.find((x) => x.id === id);
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2>${esc(a?.name ?? `#${id}`)} — agent balansi (akt-sverka)</h2>
      <div class="row"><label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label></div></div>
    <p class="muted">Agent balansi agent kassasidan va ish haqidan alohida. Hozircha uni faqat agentning "xodim aybi bilan" sababli hisobdan chiqarishi o'zgartiradi.</p>
    <div class="table-wrap"><table><thead><tr><th>Sana</th><th>Turi</th><th>Izoh</th><th class="num">Summa</th><th class="num">Qoldiq</th></tr></thead><tbody>
      ${f.from ? `<tr class="muted"><td colspan="4">Boshlang'ich qoldiq</td><td class="num">${fmtMoney(st.before)}</td></tr>` : ''}
      ${st.rows.map((r) => `<tr><td>${fmtDate(r.at)}</td><td>${esc(r.kind_label)}</td><td class="muted">${esc(r.note ?? '')}</td><td class="num">${r.amount > 0 ? '+' : ''}${fmtMoney(r.amount)}</td><td class="num"><b>${fmtMoney(r.balance)}</b></td></tr>`).join('')
        || '<tr><td colspan="5" class="muted">Yozuv yo\'q</td></tr>'}
      <tr><td colspan="4"><b>Hozirgi balans</b></td><td class="num"><b>${fmtMoney(st.balance)}</b></td></tr></tbody></table></div></div>`;
  $('#from', v).onchange = (e) => setHash('agent-statement', { id, ...f, from: e.target.value });
  $('#to', v).onchange = (e) => setHash('agent-statement', { id, ...f, to: e.target.value });
};

// ------------------------------------------------------------------ Savdo hisobotlari (11.6)
const REP_TABS = [['ovs', 'Buyurtma ↔ sotuv'], ['sales', 'Sotuv'], ['debts', "Do'konlar qarzi"], ['shop', "Do'kon akt-sverkasi"], ['returns', 'Qaytarishlar'], ['shops', "Do'kon analitikasi"]];
const diffCell = (d) => (Math.abs(d) < 0.0005 ? '<span class="muted">0</span>'
  : `<b style="color:${d > 0 ? 'var(--ok)' : 'var(--err)'}">${d > 0 ? '+' : ''}${fmtNum(d, 3)}</b>`);
views['sales-reports'] = async (v) => {
  const q = hashParams();
  const today = todayLocal();
  const f = { tab: q.get('tab') || 'ovs', from: q.get('from') || addDays(today, -6), to: q.get('to') || today, agentId: q.get('agentId') || '',
    group: q.get('group') || 'agent', shopId: q.get('shopId') || '' };
  const go = (patch) => setHash('sales-reports', { ...f, ...patch });
  const [agents, shopsList] = await Promise.all([salesApi('GET', '/agents'), salesApi('GET', '/shops?all=1').then((x) => x.shops)]);
  const qs = new URLSearchParams(Object.entries({ from: f.from, to: f.to, agentId: f.agentId }).filter(([, x]) => x));
  const head = `<div class="card"><div class="presets">${REP_TABS.map(([k, t]) => `<button class="ghost small ${k === f.tab ? 'on' : ''}" data-tab="${k}">${t}</button>`).join('')}</div>
    <div class="row" style="margin-top:8px">
      ${f.tab !== 'debts' ? `<label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label>` : ''}
      ${f.tab !== 'shop' ? `<label>Agent<select id="ag"><option value="">Hammasi</option>${agents.map((a) => `<option value="${a.id}" ${String(a.id) === f.agentId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>` : ''}
      ${f.tab === 'sales' ? `<label>Kesimi<select id="grp" data-plain>${[['agent', 'Agentlar'], ['vehicle', 'Mashinalar'], ['shop', "Do'konlar"], ['product', 'Mahsulotlar'], ['day', 'Kunlar']].map(([k, t]) => `<option value="${k}" ${k === f.group ? 'selected' : ''}>${t}</option>`).join('')}</select></label>` : ''}
      ${f.tab === 'shop' ? `<label>Do'kon<select id="shop"><option value="">— tanlang —</option>${shopsList.map((s) => `<option value="${s.id}" ${String(s.id) === f.shopId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>` : ''}
    </div></div>`;
  let body = '';
  if (f.tab === 'ovs') {
    const r = await salesApi('GET', `/reports/order-vs-sale?${qs}`);
    body = `<div class="card"><h2>Agentlar bo'yicha</h2><p class="muted">Agent sotuvda miqdorni o'zgartira oladi: buyurtmadan <b style="color:var(--ok)">ko'p</b> (faqat zaxiradan) yoki <b style="color:var(--err)">kam</b>.</p>
      <div class="table-wrap"><table><thead><tr><th>Agent</th><th class="num">Buyurtma</th><th class="num">Sotildi</th><th class="num">Ko'p</th><th class="num">Kam</th><th class="num">Bajarilish</th></tr></thead><tbody>
      ${r.agents.map((a) => `<tr><td>${esc(a.agent ?? '—')}</td><td class="num">${fmtNum(a.ordered, 3)}</td><td class="num">${fmtNum(a.sold, 3)}</td><td class="num">${a.more ? diffCell(a.more) : '—'}</td><td class="num">${a.less ? diffCell(-a.less) : '—'}</td><td class="num">${a.pct == null ? '—' : `${fmtNum(a.pct, 1)}%`}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Yo\'q</td></tr>'}
      </tbody></table></div></div>
      <div class="card table-wrap"><table><thead><tr><th>Sana</th><th>Do'kon</th><th>Agent</th><th>Mahsulot</th><th class="num">Tavsiya</th><th class="num">Buyurtma</th><th class="num">Sotildi</th><th class="num">Farq</th><th>Tashrif</th></tr></thead><tbody>
      ${r.rows.map((x) => `<tr><td>${dmy(x.day)}</td><td>${esc(x.shop)}</td><td class="muted">${esc(x.agent ?? '')}</td><td>${esc(x.product)}</td>
        <td class="num">${x.suggested == null ? '<span class="muted">—</span>' : `${fmtNum(x.suggested, 3)}${Math.abs(x.suggested - x.ordered) > 0.0005 ? ` <span class="warn">(${x.ordered > x.suggested ? '+' : ''}${fmtNum(x.ordered - x.suggested, 3)})</span>` : ''}`}</td>
        <td class="num">${fmtNum(x.ordered, 3)}</td><td class="num">${fmtNum(x.sold, 3)}</td><td class="num">${diffCell(x.diff)}</td>
        <td>${x.visit === 'done' ? '✓' : x.visit === 'skipped' ? `<span class="err">bo'lmadi: ${esc(x.skip_reason ?? '')}</span>` : '<span class="muted">hali yo\'q</span>'}</td></tr>`).join('') || '<tr><td colspan="9" class="muted">Bu davrda buyurtma yo\'q</td></tr>'}
      </tbody></table></div>`;
  } else if (f.tab === 'sales') {
    const r = await salesApi('GET', `/reports/sales?${qs}&group=${f.group}`);
    const c = costs() && r.total.profit !== undefined;
    const label = { agent: 'Agent', vehicle: 'Mashina', shop: "Do'kon", product: 'Mahsulot', day: 'Sana' }[r.group];
    body = `<div class="card tiles"><div class="tile"><div class="k">Sotildi</div><div class="v">${fmtMoney(r.total.sale)}</div></div><div class="tile"><div class="k">Qaytarildi</div><div class="v">${fmtMoney(r.total.ret)}</div></div>
      <div class="tile"><div class="k">Sof sotuv</div><div class="v">${fmtMoney(r.total.net)}</div></div><div class="tile"><div class="k">To'landi</div><div class="v">${fmtMoney(r.total.paid)}</div></div>
      ${c ? `<div class="tile"><div class="k">Foyda</div><div class="v">${fmtMoney(r.total.profit)}</div><div class="s">tannarx ${fmtMoney(r.total.cogs)}</div></div>` : ''}</div>
      <div class="card table-wrap"><table><thead><tr><th>${label}</th>${r.group === 'product' ? '' : '<th class="num">Tashrif</th>'}<th class="num">Sotildi (soni)</th><th class="num">Sotildi</th><th class="num">Qaytdi (soni)</th><th class="num">Qaytarildi</th><th class="num">Sof</th>
        ${r.group === 'product' ? '' : '<th class="num">Naqd</th><th class="num">Karta</th><th class="num">Bank</th>'}${c ? '<th class="num">Tannarx</th><th class="num">Foyda</th>' : ''}</tr></thead><tbody>
      ${r.rows.map((x) => `<tr><td>${esc(r.group === 'day' ? dmy(x.label) : x.label ?? '—')}</td>${r.group === 'product' ? '' : `<td class="num">${x.visits}</td>`}<td class="num">${fmtNum(x.sale_qty, 3)}</td><td class="num">${fmtMoney(x.sale)}</td>
        <td class="num">${fmtNum(x.ret_qty, 3)}</td><td class="num">${fmtMoney(x.ret)}</td><td class="num"><b>${fmtMoney(x.net)}</b></td>
        ${r.group === 'product' ? '' : `<td class="num">${fmtMoney(x.cash)}</td><td class="num">${fmtMoney(x.card)}</td><td class="num">${fmtMoney(x.bank)}</td>`}${c ? `<td class="num">${fmtMoney(x.cogs)}</td><td class="num"><b>${fmtMoney(x.profit)}</b></td>` : ''}</tr>`).join('')
        || '<tr><td colspan="12" class="muted">Bu davrda sotuv yo\'q</td></tr>'}
      </tbody></table></div>`;
  } else if (f.tab === 'debts') {
    const r = await salesApi('GET', `/reports/debts?${qs}`);
    body = `<div class="card tiles"><div class="tile"><div class="k">Do'konlar umumiy qarzi</div><div class="v">${fmtMoney(r.total)}</div><div class="s">${r.debtors} ta qarzdor do'kon</div></div></div>
      ${r.agents.map((g) => `<div class="card"><div class="row" style="justify-content:space-between"><h2>${esc(g.agent)}</h2><div><b>${fmtMoney(g.total)}</b> <span class="muted">· ${g.debtors} qarzdor${g.over_limit ? ` · <span class="err">${g.over_limit} limitdan oshgan</span>` : ''}</span></div></div>
        <div class="table-wrap"><table><thead><tr><th>Do'kon</th><th class="num">Qarzi</th><th class="num">Limit</th><th>Oxirgi tashrif</th><th>Oxirgi to'lov</th><th>Keyingi tashrif</th></tr></thead><tbody>
        ${g.shops.map((s) => `<tr><td><a href="#sales-reports?tab=shop&shopId=${s.id}">${esc(s.name)}</a><div class="muted">${esc(s.region ?? '')}</div></td>
          <td class="num"><b class="${s.over_limit ? 'err' : ''}">${fmtMoney(s.balance)}</b></td><td class="num">${s.credit_limit == null ? '—' : fmtMoney(s.credit_limit)}</td>
          <td>${s.last_visit ? dmy(s.last_visit) : '—'}</td><td>${s.last_payment ? fmtDate(s.last_payment).slice(0, 10) : '—'}</td><td>${s.next_visit ? dmy(s.next_visit) : '—'}</td></tr>`).join('')}</tbody></table></div></div>`).join('')}`;
  } else if (f.tab === 'shop') {
    if (!f.shopId) body = '<div class="card muted">Do\'konni tanlang.</div>';
    else {
      const r = await salesApi('GET', `/reports/shop/${f.shopId}?${new URLSearchParams({ from: f.from, to: f.to })}`);
      body = `<div class="card"><h2>${esc(r.shop.name)} — akt-sverka</h2><p class="muted">${esc([r.shop.owner, r.shop.phone].filter(Boolean).join(', '))} · Agent: ${esc(r.shop.agent ?? '—')} · ${dmy(f.from)} — ${dmy(f.to)}</p>
        <div class="table-wrap"><table><thead><tr><th>Sana</th><th>Hujjat</th><th>Nima</th><th class="num">Qarz oshdi</th><th class="num">Qarz kamaydi</th><th class="num">Qoldiq</th></tr></thead><tbody>
        <tr class="muted"><td colspan="5">Boshlang'ich qoldiq</td><td class="num">${fmtMoney(r.before)}</td></tr>
        ${r.rows.map((x) => `<tr><td>${fmtDate(x.at)}</td><td>${esc(x.doc ?? '')}</td><td>${esc(x.kind_label)}<div class="muted">${x.lines.map((l) => `${esc(l.product)} ${fmtNum(l.qty, 3)} × ${fmtMoney(l.price)}`).join(', ')}${x.pay ? Object.entries({ cash: 'naqd', card: 'karta', bank: 'bank' }).filter(([k]) => x.pay[k]).map(([k, t]) => `${t} ${fmtMoney(x.pay[k])}`).join(', ') : ''}</div></td>
          <td class="num">${x.debit ? fmtMoney(x.debit) : ''}</td><td class="num">${x.credit ? fmtMoney(x.credit) : ''}</td><td class="num"><b>${fmtMoney(x.balance)}</b></td></tr>`).join('')}
        <tr><td colspan="3"><b>Jami</b></td><td class="num"><b>${fmtMoney(r.totals.debit)}</b></td><td class="num"><b>${fmtMoney(r.totals.credit)}</b></td><td class="num"><b>${fmtMoney(r.after)}</b></td></tr>
        </tbody></table></div></div>`;
    }
  } else if (f.tab === 'returns') {
    const r = await salesApi('GET', `/reports/returns?${qs}`);
    const tbl = (rows, first) => `<div class="table-wrap"><table><thead><tr><th>${first}</th><th class="num">Sotildi</th><th class="num">Qaytdi</th><th class="num">Qaytish %</th><th class="num">Summa</th></tr></thead><tbody>
      ${rows.map((x) => `<tr><td>${esc(x.shop ?? x.product)}${x.agent ? `<div class="muted">${esc(x.agent)}</div>` : ''}</td><td class="num">${fmtNum(x.sold, 3)}</td><td class="num">${fmtNum(x.returned, 3)}</td>
        <td class="num">${x.pct == null ? '—' : `<b style="color:${x.pct >= 20 ? 'var(--err)' : 'inherit'}">${fmtNum(x.pct, 1)}%</b>`}</td><td class="num">${fmtMoney(x.sum)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Yo\'q</td></tr>'}</tbody></table></div>`;
    body = `<div class="grid2"><div class="card"><h2>Do'konlar bo'yicha</h2>${tbl(r.shops, "Do'kon")}</div><div class="card"><h2>Mahsulotlar bo'yicha</h2>${tbl(r.products, 'Mahsulot')}</div></div>`;
  } else if (f.tab === 'shops') {
    const r = await salesApi('GET', `/reports/shops?${qs}`);
    body = `<div class="card table-wrap"><p class="muted">Davr: ${dmy(r.from)} — ${dmy(r.to)}. Qizil — qaytish 20% dan ko'p, buyurtma bajarilishi 80% dan kam yoki qarz limitdan oshgan.</p>
      <table><thead><tr><th>Do'kon</th><th>Agent</th><th class="num">Tashrif</th><th class="num">Sof sotuv</th><th class="num">O'rtacha</th><th class="num">Qaytish %</th><th class="num">Buyurtma bajarilishi</th>
        <th class="num">To'landi</th><th class="num">Qarzi</th><th>Oxirgi tashrif</th></tr></thead><tbody>
      ${r.rows.map((x) => `<tr><td><a href="#sales-reports?tab=shop&shopId=${x.id}">${esc(x.shop)}</a><div class="muted">${esc(x.region ?? '')}</div></td><td class="muted">${esc(x.agent ?? '—')}</td>
        <td class="num">${x.visits}${x.skipped ? ` <span class="muted">(+${x.skipped} bo'lmadi)</span>` : ''}</td><td class="num"><b>${fmtMoney(x.net)}</b></td><td class="num">${x.avg == null ? '—' : fmtMoney(x.avg)}</td>
        <td class="num">${x.return_pct == null ? '—' : `<span style="color:${x.return_pct >= 20 ? 'var(--err)' : 'inherit'}">${fmtNum(x.return_pct, 1)}%</span>`}</td>
        <td class="num">${x.order_pct == null ? '—' : `<span style="color:${x.order_pct < 80 ? 'var(--err)' : x.order_pct > 100 ? 'var(--ok)' : 'inherit'}">${fmtNum(x.order_pct, 1)}%</span>`}</td>
        <td class="num">${fmtMoney(x.paid)}</td><td class="num"><span class="${x.over_limit ? 'err' : ''}">${fmtMoney(x.balance)}</span></td><td>${x.last_visit ? dmy(x.last_visit) : '—'}</td></tr>`).join('') || '<tr><td colspan="10" class="muted">Do\'kon yo\'q</td></tr>'}
      </tbody></table></div>`;
  }
  v.innerHTML = head + body;
  $$('[data-tab]', v).forEach((b) => { b.onclick = () => go({ tab: b.dataset.tab }); });
  $('#from', v)?.addEventListener('change', (e) => go({ from: e.target.value }));
  $('#to', v)?.addEventListener('change', (e) => go({ to: e.target.value }));
  $('#ag', v)?.addEventListener('change', (e) => go({ agentId: e.target.value }));
  $('#grp', v)?.addEventListener('change', (e) => go({ group: e.target.value }));
  $('#shop', v)?.addEventListener('change', (e) => go({ shopId: e.target.value }));
};

Object.assign(PAGE_PARENT, { 'agent-statement': 'agents' });
GROUPS.splice(GROUPS.findIndex((g) => g[0] === 'stock') + 1, 0, ['sales', 'Savdo']);
PAGES.push(
  ['shops', "Do'konlar", SALES_VIEW, 'sales'], ['orders', 'Buyurtmalar', SALES_VIEW, 'sales'], ['loading', 'Yuklama', [...SALES_VIEW, 'sales.load'], 'sales'], ['closing', 'Kunlik yopilish', [...SALES_VIEW, 'sales.load', 'sales.cash'], 'sales'],['agents', 'Agentlar', SALES_VIEW, 'sales'], ['vehicles', 'Mashinalar', SALES_VIEW, 'sales'],
  ['prices', 'Narxlar', SALES_VIEW, 'sales'], ['sales-reports', 'Hisobotlar', [...SALES_VIEW, 'reports.view'], 'sales'], ['sales-settings', 'Savdo sozlamalari', SALES_VIEW, 'sales'],
);
