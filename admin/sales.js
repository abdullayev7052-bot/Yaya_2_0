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
    const phones = r.rows.some((x) => x.phone);
    $('#impRes', box).innerHTML = `<p><b>Tekshiruv natijasi:</b> ${describe(r.summary)}, <span class="${r.summary.errorRows ? 'err' : ''}">xato qatorlar — ${r.summary.errorRows}</span></p>
      <div class="table-wrap" style="max-height:360px;overflow:auto"><table><tr><th>Qator</th><th>Nomi</th>${phones ? '<th>Telefon</th>' : ''}<th>Natija</th></tr>
      ${r.rows.map((x) => `<tr><td>${x.sheet ? `${esc(x.sheet)} · ` : ''}${x.row}</td><td>${esc(x.name)}</td>${phones ? `<td>${esc(x.phone || '')}</td>` : ''}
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
  const f = { q: q.get('q') || '', agentId: q.get('agentId') || '', typeId: q.get('typeId') || '', region: q.get('region') || '', inv: q.get('inv') || '', all: q.get('all') || '' };
  const [{ shops, regions, waiting, invTypes = [] }, types, agents, stops] = await Promise.all([
    salesApi('GET', `/shops?${new URLSearchParams(Object.entries(f).filter(([, x]) => x))}`), salesApi('GET', '/shop-types'), salesApi('GET', '/agents'), salesApi('GET', '/stops?status=waiting')]);
  const manage = can('sales.manage');
  // a shop always has its agent (2026-12-28)
  const agentOpts = [['', '— agentni tanlang —'], ...agents.map((a) => [a.id, a.name])];
  const typeOpts = [['', '— tanlanmagan —'], ...types.filter((t) => t.active).map((t) => [t.id, t.name])];
  const opt = (list, cur) => list.map(([k, t]) => `<option value="${esc(k)}" ${String(k) === String(cur) ? 'selected' : ''}>${esc(t)}</option>`).join('');
  v.innerHTML = `
    <div class="card"><div class="row" style="justify-content:space-between"><h2>Do'konlar <span class="muted">(${shops.length})</span></h2>
      <div class="row">${manage ? '<button id="add">+ Do\'kon</button>' : ''}<button class="ghost" id="exp">⬇ Excel'ga eksport</button>
        ${manage ? '<button class="ghost" id="tpl">⬇ Bo\'sh shablon</button><button class="ghost" id="imp">⬆ Excel\'dan import</button><button class="ghost" id="setBal">Balansni o\'rnatish</button>' : ''}</div></div>
      <div class="row" style="margin-top:8px">
        <label>Qidirish <input id="q" value="${esc(f.q)}" placeholder="nomi, egasi, telefon, kod"></label>
        <label>Agent <select id="fAgent"><option value="">Hammasi</option><option value="none" ${f.agentId === 'none' ? 'selected' : ''}>— biriktirilmagan —</option>${opt(agents.map((a) => [a.id, a.name]), f.agentId)}</select></label>
        <label>Turi <select id="fType"><option value="">Hammasi</option>${opt(types.map((t) => [t.id, t.name]), f.typeId)}</select></label>
        <label>Hudud <select id="fRegion"><option value="">Hammasi</option>${opt(regions.map((r) => [r, r]), f.region)}</select></label>
        <label>Inventar <select id="fInv"><option value="">Hammasi</option>${opt([['yes', 'Inventarli'], ['no', 'Inventarsiz'], ...invTypes.map((t) => [t.id, t.name])], f.inv)}</select></label>
        <label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="fAll" ${f.all ? 'checked' : ''}> nofaollar ham</label>
      </div></div>
    ${waiting.length ? `<div class="card table-wrap"><h2>Tasdiq kutayotgan do'konlar <span class="badge pending">${waiting.length}</span></h2>
      <p class="muted">Agentlar ilovada qo'shgan. Tasdiqlangach do'konlar ro'yxatiga va agentning do'konlariga qo'shiladi; ungacha u bilan savdo qilib bo'lmaydi.</p>
      <table><thead><tr><th>Do'kon</th><th>Telefon</th><th>Manzil</th><th>Agent</th><th>Xarita</th><th></th></tr></thead><tbody>
      ${waiting.map((s) => `<tr><td>${s.photo ? `<img src="${photoUrl(s.photo)}" alt="" style="width:36px;height:36px;border-radius:9px;object-fit:cover;float:left;margin-right:8px">` : ''}<b>${esc(s.name)}</b><div class="muted">${esc(s.owner ?? '')}</div></td>
        <td>${esc(s.phone ?? '—')}</td><td>${esc(s.address ?? '')}<div class="muted">${esc(s.region ?? '')}</div></td><td>${esc(s.agent_name ?? '')}</td>
        <td>${s.lat != null ? `<a href="https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}" target="_blank" rel="noopener">📍</a>` : '<span class="muted">—</span>'}</td>
        <td class="row">${manage ? `<button class="small" data-yes="${s.id}">Tasdiqlash</button><button class="ghost small" data-edit="${s.id}">Tahrirlash</button><button class="ghost small danger" data-no="${s.id}">Rad etish</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : ''}
    ${stops.length ? `<div class="card table-wrap"><h2>Ishni to'xtatish so'rovlari <span class="badge pending">${stops.length}</span></h2>
      <p class="muted">Agent tashrifda do'kon bilan ishni to'xtatdi: keyingi buyurtma yozilmadi. Tasdiqlansa do'kon "Ish to'xtatilgan" bo'ladi (qarzi va tarixi qoladi, keyin "Davom ettirish" mumkin). Rad etilsa agentga xabar boradi.</p>
      <table><thead><tr><th>Vaqt</th><th>Do'kon</th><th>Sababi</th><th>Agent</th><th></th></tr></thead><tbody>
      ${stops.map((x) => `<tr><td>${fmtDate(x.created_at)}</td><td><b>${esc(x.shop)}</b></td><td>${esc(x.reason)}</td><td>${esc(x.agent ?? '')}</td>
        <td class="row">${manage ? `<button class="small" data-sok="${x.id}">Tasdiqlash</button><button class="ghost small danger" data-sno="${x.id}">Rad etish</button>` : '<span class="muted">rahbar tasdiqlaydi</span>'}</td></tr>`).join('')}
      </tbody></table></div>` : ''}
    ${manage ? `<div class="card row" id="bulk" hidden><span id="bulkN"></span><label>Agentga biriktirish <select id="bulkAgent" data-plain>${opt(agentOpts, '')}</select></label><button id="bulkGo">Biriktirish</button></div>` : ''}
    <div class="card table-wrap"><table><thead><tr>${manage ? '<th><input type="checkbox" id="chkAll"></th>' : ''}<th>Do'kon</th><th>Telefon</th><th>Manzil</th><th>Turi</th><th>Agent</th>
      <th>Keyingi tashrif</th><th class="num">Qarz limiti</th><th class="num" title="Musbat — do'kon agentga qarz, minus — agent do'konga qarz">Balansi</th><th>Xarita</th><th></th></tr></thead><tbody>
      ${shops.map((s) => `<tr ${s.active ? '' : 'class="muted"'}>${manage ? `<td><input type="checkbox" data-chk="${s.id}"></td>` : ''}
        <td>${s.photo ? `<img src="${photoUrl(s.photo)}" alt="" style="width:36px;height:36px;border-radius:9px;object-fit:cover;float:left;margin-right:8px">` : ''}<b>${esc(s.name)}</b>${s.code ? ` <code>${esc(s.code)}</code>` : ''}${s.active ? '' : ' (nofaol)'}${s.stopped_at ? ` <span class="badge error" title="${esc(s.stop_reason ?? '')}">Ish to'xtatilgan</span>${manage ? ` <button class="ghost small" data-resume="${s.id}">Davom ettirish</button>` : ''}` : ''}<div class="muted">${esc(s.owner ?? '')}</div></td>
        <td>${esc(s.phone ?? '')}</td><td>${esc(s.address ?? '')}<div class="muted">${esc(s.region ?? '')}</div></td><td>${esc(s.type_name ?? '—')}${s.inv_type ? `<div><span class="badge">${esc(s.inv_type)}</span></div>` : ''}</td>
        <td>${s.agent_name ? esc(s.agent_name) : '<span class="warn">yo\'q</span>'}</td><td>${esc(s.next_visit ?? '')}</td>
        <td class="num">${s.credit_limit != null ? fmtMoney(s.credit_limit) : '—'}</td><td class="num"><b>${fmtMoney(s.balance)}</b></td>
        <td>${s.lat != null ? `<a href="https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}" target="_blank" rel="noopener">📍</a>` : '<span class="muted">—</span>'}
          ${manage ? ` <button class="ghost small" data-map="${s.id}">${s.lat != null ? 'O\'zgartirish' : 'Belgilash'}</button>` : ''}</td>
        <td class="row"><a href="#shop-prices?id=${s.id}">Narxlari</a>${manage ? `<button class="ghost small" data-edit="${s.id}">Tahrirlash</button><button class="ghost small" data-del="${s.id}" title="O'chirish">🗑</button>` : ''}</td></tr>`).join('')
        || `<tr><td colspan="11" class="muted">Do'kon yo'q. "+ Do'kon" yoki Excel'dan import qiling.</td></tr>`}
    </tbody></table></div><div id="impBox"></div>`;
  const go = (patch) => setHash('shops', { ...f, ...patch });
  $('#q', v).onchange = (e) => go({ q: e.target.value.trim() });
  $('#fAgent', v).onchange = (e) => go({ agentId: e.target.value });
  $('#fType', v).onchange = (e) => go({ typeId: e.target.value });
  $('#fRegion', v).onchange = (e) => go({ region: e.target.value });
  $('#fInv', v).onchange = (e) => go({ inv: e.target.value });
  $$('[data-sok]', v).forEach((b) => { b.onclick = act(async () => { await salesApi('POST', `/stops/${b.dataset.sok}/approve`, {}); flash("Tasdiqlandi — do'kon bilan ish to'xtatildi"); route(); }); });
  $$('[data-sno]', v).forEach((b) => { b.onclick = act(async () => { const reason = prompt("Rad etish sababi (agent ko'radi):"); if (!reason?.trim()) return; await salesApi('POST', `/stops/${b.dataset.sno}/reject`, { reason }); flash('Rad etildi'); route(); }); });
  $$('[data-resume]', v).forEach((b) => { b.onclick = act(async () => { if (!confirm("Bu do'kon bilan ish davom ettirilsinmi?")) return; await salesApi('POST', `/shops/${b.dataset.resume}/resume`, {}); flash('Davom ettirildi'); route(); }); });
  $('#fAll', v).onchange = (e) => go({ all: e.target.checked ? '1' : '' });
  $('#exp', v).onclick = act(() => download('GET', '/api/erp/sales/shops-export.xlsx', `yaya_dokonlar_${todayLocal()}.xlsx`));
  if (!manage) return;
  $('#setBal', v).onclick = () => setHash('shop-balances', { agentId: Number(f.agentId) ? f.agentId : '' });
  $('#tpl', v).onclick = act(() => download('GET', '/api/erp/sales/shops-template.xlsx', 'yaya_dokonlar_shablon.xlsx'));
  $('#imp', v).onclick = () => salesImport($('#impBox', v), {
    title: "Do'konlarni Excel'dan import", path: '/shops-import',
    help: ["\"⬇ Excel'ga eksport\" (hozirgi ro'yxat) yoki \"⬇ Bo'sh shablon\" ni yuklab oling va to'ldiring. Yo'riqnoma faylning 2-varag'ida."],
    describe: (s) => `yangi — ${s.created}, yangilanadi — ${s.updated}, yangi tur — ${s.typesCreated}`,
  });
  // the balance is between the shop and this very agent
  const fixedAgent = (s) => !!s.agent_id && Math.abs(s.balance ?? 0) >= 0.01;
  const form = (s = {}) => [
    { name: 'photo', label: "Do'kon rasmi", type: 'photo', value: s.photo ?? null },
    { name: 'name', label: "Do'kon nomi", value: s.name, required: true },
    { name: 'code', label: 'Kod (ixtiyoriy, import uchun)', value: s.code },
    { name: 'owner', label: 'Egasi', value: s.owner },
    { name: 'phone', label: 'Telefon', value: s.phone, inputmode: 'tel' },
    { name: 'address', label: 'Manzil', value: s.address },
    { name: 'region', label: 'Hudud', type: 'select', options: [['', '— tanlanmagan —'], ...[...new Set([...regions, ...(s.region ? [s.region] : [])])].map((x) => [x, x])], value: s.region ?? '',
      hint: "Ro'yxat: Savdo sozlamalari → Hududlar" },
    { name: 'typeId', label: "Do'kon turi", type: 'select', options: typeOpts, value: s.type_id ?? '' },
    { name: 'agentId', label: 'Agent', type: 'select', required: true, options: agentOpts, value: s.agent_id ?? '',
      hint: fixedAgent(s) ? `Do'kon balansi ${fmtMoney(s.balance)} — balans 0 bo'lmaguncha agentini almashtirib bo'lmaydi` : "Do'kon narxi — shu agentning 2-narxi (standart), agent o'zgartirguncha" },
    { name: 'nextVisit', label: 'Keyingi tashrif sanasi', type: 'date', value: s.next_visit },
    { name: 'creditLimit', label: "Qarz limiti (so'm, bo'sh = umumiy limit)", type: 'number', step: 'any', min: 0, value: s.credit_limit },
    { name: 'note', label: 'Izoh', value: s.note },
    ...(s.id && !s.approval ? [{ name: 'active', label: 'Faol', type: 'checkbox', value: s.active }] : []),
  ];
  const body = (d) => ({ ...d, typeId: d.typeId || null, agentId: d.agentId || null, nextVisit: d.nextVisit || null, creditLimit: d.creditLimit === '' ? null : d.creditLimit });
  // the same phone at another shop is only a warning: it may still be saved, the journal marks it
  const saveShop = async (method, path, b) => {
    try { await salesApi(method, path, b); } catch (e) {
      if (!e.data?.details?.dup || !confirm(`${e.message}. Baribir saqlansinmi?`)) throw e;
      await salesApi(method, path, { ...b, dupOk: true });
    }
  };
  $('#add', v).onclick = () => openForm({ title: "Yangi do'kon", fields: form(), onSubmit: async (d) => { await saveShop('POST', '/shops', body(d)); flash("Do'kon qo'shildi"); } });
  $$('[data-edit]', v).forEach((b) => { b.onclick = () => {
    const s = [...shops, ...waiting].find((x) => x.id === Number(b.dataset.edit));
    openForm({ title: `${s.name} — tahrirlash`, fields: form(s), onSubmit: async (d) => { await saveShop('PATCH', `/shops/${s.id}`, body(fixedAgent(s) ? { ...d, agentId: s.agent_id } : d)); flash('Saqlandi'); } });
    if (fixedAgent(s)) $('#dlg select[name=agentId]').disabled = true;
  }; });
  $$('[data-yes]', v).forEach((b) => { b.onclick = act(async () => { await salesApi('POST', `/shops/${b.dataset.yes}/decide`, { ok: true }); flash("Do'kon tasdiqlandi"); route(); }); });
  $$('[data-no]', v).forEach((b) => { b.onclick = act(async () => {
    const reason = prompt("Nega rad etilyapti? (agent ilovada ko'radi)");
    if (!reason) return;
    await salesApi('POST', `/shops/${b.dataset.no}/decide`, { ok: false, reason });
    flash('Rad etildi');
    route();
  }); });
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
    if (!$('#bulkAgent', v).value) throw new Error('Agentni tanlang');
    const r = await salesApi('POST', '/shops/assign', { ids: checked(), agentId: $('#bulkAgent', v).value || null });
    flash(`${r.n} ta do'kon biriktirildi`);
    route();
  });
};

const ORDER_ST = { new: ['Kutishda', 'pending'], loaded: ['Yuklandi', 'sent'], delivered: ['Yetkazildi', 'sent'], partial: ['Qisman', 'pending'], cancelled: ['Bekor', 'error'], unloaded: ['Yuklanmagan (arxiv)', 'error'] };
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
      ${products.map((p) => `<tr><td>${esc(p.name)} <span class="muted">/${esc(p.unit)}</span>${boxNote(p.box)}</td><td class="num">${boxQtyHtml(`data-q="${p.id}"`, qty[p.id], p.box, 100)}</td></tr>`).join('')}
    </tbody></table></div>
    <label>Izoh<input name="note" value="${esc(o?.note ?? '')}"></label>
    ${o?.locked ? `<p class="warn">O'zgartirish muddati o'tgan (${esc(o.lock_at)}). Panelda o'zgartirsangiz, ${dmy(o.production_day)} rejasi ham o'zgaradi.</p>` : ''}
    <p class="err" id="dlgErr"></p>
    <div class="actions"><button type="button" class="ghost" value="cancel">Bekor</button><button value="ok">Saqlash</button></div></form>`;
  const form = $('form', dlg);
  wireBoxQty(form);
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

// An order whose day passed without a load: the archive. The leader may only give it a new date.
const orderNewDate = (o) => openForm({ title: `№${o.number} — ${o.shop}: yangi sana`,
  fields: [{ name: 'day', label: `Yetkazish sanasi (edi: ${dmy(o.delivery_date)})`, type: 'date', required: true, value: todayLocal(), min: todayLocal() }],
  onSubmit: async (d) => {
    await salesApi('PUT', '/orders', { uuid: o.uuid, customerId: o.customer_id, deliveryDate: d.day, lines: o.lines.map((l) => ({ productId: l.product_id, qty: l.qty })) });
    flash(`№${o.number}: ${dmy(d.day)} ga o'tkazildi, qayta tasdiqlash kerak`);
  } });

views.orders = async (v) => {
  const q = hashParams();
  const today = todayLocal();
  const f = { from: q.get('from') || today, to: q.get('to') || addDays(today, 7), agentId: q.get('agentId') || '', status: q.get('status') ?? 'active', q: q.get('q') || '' };
  const qs = new URLSearchParams(Object.entries(f).filter(([, x]) => x));
  const [orders, totals, agents, st] = await Promise.all([salesApi('GET', `/orders?${qs}`), salesApi('GET', `/orders/totals?${qs}`), salesApi('GET', '/agents'), salesApi('GET', '/settings')]);
  const manage = can('sales.manage');
  const go = (patch) => setHash('orders', { ...f, ...patch });
  const arch = f.status === 'unloaded';
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2>Buyurtmalar <span class="muted">(${orders.length})</span></h2><div class="row">${manage || can('sales.load') ? '<a href="#order-confirm">Tasdiqlash</a>' : ''}${manage ? '<button id="add">+ Buyurtma</button>' : ''}</div></div>
      <p class="muted">Agent buyurtmani do'konda keyingi tashrif uchun yozadi (ilovada). Bir do'konga bir sanaga bitta buyurtma.
        ${st.values.orders_to_plan ? `Buyurtmalar yetkazishdan <b>${st.values.plan_offset_days} kun oldingi</b> ishlab chiqarish rejasiga tushadi (<a href="#prod-plans">Reja</a>).` : '<b>Buyurtmalar rejaga aylanmaydi</b> (Savdo sozlamalari).'}
        Agent buyurtmani ishlab chiqarish kunidan ${st.values.order_lock_hours} soat oldingacha o'zgartira oladi.
        Yetkazish kunida yuklanmagan buyurtma ertasiga tasdiqdan chiqadi va arxivda qoladi: uni tasdiqlab bo'lmaydi, faqat sanasi o'zgartiriladi.</p>
      <div class="row"><button type="button" class="small ${arch ? '' : 'ghost'}" id="arch" style="align-self:end">${arch ? '← Joriy buyurtmalar' : 'Yuklanmaganlar arxivi'}</button>
        <label>Yetkazish: dan<input type="date" id="from" value="${f.from}"></label><label>gacha<input type="date" id="to" value="${f.to}"></label>
        <label>Agent<select id="ag"><option value="">Hammasi</option>${agents.map((a) => `<option value="${a.id}" ${String(a.id) === f.agentId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
        <label>Holati<select id="st" data-plain>${[['active', 'Faol (bekorsiz)'], ['', 'Hammasi'], ...Object.entries(ORDER_ST).map(([k, [t]]) => [k, t])].map(([k, t]) => `<option value="${k}" ${k === f.status ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>Do'kon<input id="q" value="${esc(f.q)}" placeholder="nomi yoki kodi"></label></div></div>
    <div class="card"><h2>Mahsulotlar bo'yicha jami</h2><div class="table-wrap"><table><thead><tr><th>Mahsulot</th><th class="num">Miqdor</th><th class="num">Buyurtmalar</th></tr></thead><tbody>
      ${totals.map((t) => `<tr><td>${esc(t.product)}</td><td class="num"><b>${fmtNum(t.qty, 3)}</b> ${esc(t.unit)}</td><td class="num">${t.orders}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Yo\'q</td></tr>'}
    </tbody></table></div></div>
    <div class="card table-wrap"><table><thead><tr><th>№</th><th>Yetkazish</th><th>Do'kon</th><th>Agent</th><th>Mahsulotlar</th><th class="num">Jami</th><th class="num">Summa (hozirgi narxda)</th><th>Holati</th><th>Kim yozdi</th><th></th></tr></thead><tbody>
      ${orders.map((o) => `<tr ${o.status === 'cancelled' ? 'class="muted"' : ''}><td>${o.number}</td><td><b>${dmy(o.delivery_date)}</b><div class="muted">reja: ${dmy(o.production_day)}</div></td>
        <td>${esc(o.shop)}<div class="muted">${esc(o.region ?? '')}</div></td><td>${esc(o.agent ?? '—')}</td>
        <td>${o.lines.map((l) => `${esc(l.product)}: <b>${fmtNum(l.qty, 3)}</b>${l.suggested != null && Math.abs(l.suggested - l.qty) > 0.0005 ? ` <span class="${l.qty > l.suggested ? 'warn' : 'err'}">(tavsiya ${fmtNum(l.suggested, 3)})</span>` : ''}`).join('<br>')}</td>
        <td class="num">${fmtNum(o.total, 3)}</td><td class="num">${o.total_sum == null ? '—' : fmtMoney(o.total_sum)}${o.lines.some((l) => o.total_sum != null && l.price == null) ? '<div class="warn">narxsiz mahsulot bor</div>' : ''}</td>
        <td>${o.lapsed ? `${orderBadge('unloaded')}<div class="muted">${o.was_confirmed ? 'tasdiqlangan edi' : 'tasdiqlanmagan edi'}</div>` : o.status === 'new' && o.confirmed ? '<span class="badge sent">Tasdiqlangan</span>' : orderBadge(o.status)}${o.status === 'new' && !o.lapsed ? (o.locked ? '<div class="muted">🔒 qulflangan</div>' : `<div class="muted">${esc(o.lock_at)} gacha</div>`) : ''}${o.cancel_reason ? `<div class="err">${esc(o.cancel_reason)}</div>` : ''}</td>
        <td class="muted">${esc((o.created_by ?? '').replace(/^user:/, ''))} · ${o.source === 'app' ? 'ilova' : 'panel'}${o.updated_by ? `<br>o'zgartirdi: ${esc(o.updated_by.replace(/^user:/, ''))}` : ''}</td>
        <td class="row">${manage && o.lapsed ? `<button class="ghost small" data-day="${o.id}">Sanasini o'zgartirish</button>` : manage && o.status === 'new' ? `<button class="ghost small" data-edit="${o.id}">Tahrirlash</button><button class="ghost small" data-cancel="${o.id}">Bekor</button>` : ''}</td></tr>`).join('')
        || '<tr><td colspan="10" class="muted">Bu davrda buyurtma yo\'q</td></tr>'}
    </tbody></table></div>`;
  $('#arch', v).onclick = () => go(arch ? { from: today, to: addDays(today, 7), status: 'active' } : { from: addDays(today, -30), to: addDays(today, -1), status: 'unloaded' });
  $('#from', v).onchange = (e) => go({ from: e.target.value });
  $('#to', v).onchange = (e) => go({ to: e.target.value });
  $('#ag', v).onchange = (e) => go({ agentId: e.target.value });
  $('#st', v).onchange = (e) => go({ status: e.target.value });
  $('#q', v).onchange = (e) => go({ q: e.target.value.trim() });
  if (!manage) return;
  $$('[data-day]', v).forEach((b) => { b.onclick = () => orderNewDate(orders.find((o) => o.id === Number(b.dataset.day))); });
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
  const [agents, sets] = await Promise.all([salesApi('GET', '/agents'), salesApi('GET', '/agent-settings')]);
  const staffM = can('staff.manage');
  // no roles: an agent is whoever has the agent permission
  const agentRole = staffM;
  const credit = Object.fromEntries(sets.map((x) => [x.id, x.credit_limit]));
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Agentlar</h2>
      ${staffM && agentRole ? '<button id="addA">+ Agent</button>' : ''}</div>
    <p class="muted">Agent — kompaniyaning asosiy mijozi (diller): kompaniyadan 1-narxda oladi, do'konlarga 2-narxda sotadi. Narxlari har bir agentga alohida qo'yiladi (<a href="#agent-prices">Narxlar</a>).
      <b>Umumiy balansi</b> — kontragent sifatidagi butun hisobi: yuklama va qaytarishlar (1-narxda), oddiy savdodan olgani va qaytargani, to'lovlar, o'rnatilgan balans. Musbat — agent bizga qarz.
      Agentlar kompaniya xodimlari ro'yxatida emas — shu yerda qo'shiladi. Har bir agentga o'z kassasi o'zi ochiladi.</p></div>
    <div class="card table-wrap"><table><thead><tr><th>Agent</th><th>Telefon</th><th>Mashina</th><th class="num">Do'konlari</th><th class="num">Umumiy balansi</th><th class="num">Kassasida (naqd)</th><th class="num">Savat</th><th class="num">Qarz limiti</th><th></th></tr></thead><tbody>
    ${agents.map((a) => `<tr><td><b>${esc(a.name)}</b> <span class="muted">${a.no_login ? 'ilovaga kirmaydi' : esc(a.login)}</span></td><td>${esc(a.phone ?? '')}</td>
      <td>${a.vehicle ? `${esc(a.vehicle.name)} <code>${esc(a.vehicle.plate ?? '')}</code>` : '<span class="warn">mashina yo\'q</span>'}</td>
      <td class="num"><a href="#shops?agentId=${a.id}">${a.shops}</a></td><td class="num"><a href="#agent-statement?id=${a.id}"><b>${fmtMoney(a.balance)}</b></a></td><td class="num">${fmtMoney(a.cash)}</td><td class="num"><a href="#crates?agentId=${a.id}">${fmtNum(a.crates)}</a></td>
      <td class="num">${credit[a.id] != null ? fmtMoney(credit[a.id]) : '<span class="muted">—</span>'}</td>
      <td class="row"><a class="muted" href="#agent-statement?id=${a.id}">Akt-sverka</a> <a class="muted" href="#agent-prices?id=${a.id}">Narxlari</a>${staffM ? ` <button class="ghost small" data-edit="${a.id}">Tahrirlash</button>` : ''}</td></tr>`).join('')
      || '<tr><td colspan="9" class="muted">Agent yo\'q — "+ Agent"</td></tr>'}
    </tbody></table></div>`;
  if (!staffM || !agentRole) return;
  const form = (a = {}) => [
    { name: 'name', label: 'Ism familiya', value: a.name, required: true },
    { name: 'login', label: 'Login (telefon raqam yoki so\'z)', value: a.login, required: true, placeholder: '901234567' },
    { name: 'phone', label: 'Telefon', value: a.phone, inputmode: 'tel' },
    { name: 'password', label: a.id ? 'Yangi parol (o\'zgartirmaslik uchun bo\'sh)' : 'Parol (kamida 6 belgi)', type: 'password', required: !a.id },
  ];
  $('#addA', v).onclick = () => {
    let cpId = () => null;
    openForm({ title: 'Yangi agent', fields: [{ name: 'noLogin', label: "Hozircha ilovaga kirmaydi (login va parolni keyin berasiz)", type: 'checkbox', value: false }, ...form()],
      onSubmit: async (d) => { await api('POST', '/staff', { ...d, permissions: ['sales.agent'], position: 'Agent', cpId: cpId() }); flash("Agent qo'shildi."); } });
    cpId = cpPicker('agent');
    const f = $('#dlg form');
    const sync = () => { for (const n of ['login', 'password']) { f.elements[n].required = !f.elements.noLogin.checked; f.elements[n].closest('label').hidden = f.elements.noLogin.checked; } };
    f.elements.noLogin.onchange = sync; sync();
  };
  $$('[data-edit]', v).forEach((b) => { b.onclick = () => {
    const a = agents.find((x) => String(x.id) === b.dataset.edit);
    openForm({ title: `${a.name} — tahrirlash`, fields: form(a.no_login ? { ...a, login: '' } : a), onSubmit: async (d) => { await api('PATCH', `/staff/${a.id}`, { ...d, password: d.password || undefined }); flash('Saqlandi'); } });
    cpLock(a.cp_id);
    if (a.no_login) { const f = $('#dlg form'); f.elements.login.required = false; f.elements.password.required = false; }
  }; });
};

// Price types ("Narxlar"): the list, then each one opened ("Narxlash"): its name, who it
// is for (a layer — a shop type, all shops, staff, suppliers, households; chosen buyers;
// or "Tanlanmagan mijozlar" — the till with no buyer), and per product the price and
// "Sotuvda mavjud" (only those are offered to that buyer; a price is then required).
views.prices = async (v) => {
  const r = await salesApi('GET', '/price-types');
  const edit = can('sales.prices');
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Narx turlari</h2>
      ${edit ? '<button id="newPT">+ Yaratish</button>' : ''}</div>
    <p class="muted">Kompaniya kimga qanday narxda sotadi — shaxslar bo'yicha: <b>tanlangan kontragent</b> (karta) → uning turkumi (agent oddiy savdoda olganda, xodim, ta'minotchi, xonadon) →
      oddiy sotuvda mijoz tanlanmasa yoki hech bir ro'yxatda bo'lmasa — <b>Tanlanmagan mijozlar</b> narxi. "Sotuvda mavjud" belgilanmagan mahsulot o'sha kishiga chiqmaydi.
      Narx sotuv paytida hujjatga yozib qo'yiladi. Agentga yuklama narxi (1-narx) va agent do'konga sotadigan narx (2-narx) bu yerda emas, har bir agentga alohida: <a href="#agent-prices">Agent → Narxlar</a>.
      Ro'yxatda tayyor mahsulotlar va kartasida "Sotuvda mavjud" yoqilgan boshqa mahsulotlar chiqadi.</p>
    <div class="table-wrap"><table><thead><tr><th>№</th><th>Nomi</th><th>Kimlarga</th><th class="num">Sotuvda</th><th>O'zgartirgan</th><th>O'zgartirilgan vaqt</th><th></th></tr></thead><tbody>
    ${r.list.map((t, i) => `<tr class="${t.active ? '' : 'voided'}"><td>${i + 1}</td><td><b>${esc(t.name)}</b></td>
      <td>${esc(t.target_label)}${t.targets_label.length ? `<div class="muted">${t.targets_label.map(esc).join(', ')}</div>` : ''}</td>
      <td class="num">${t.on_sale} ta</td><td>${esc(t.updated_by ?? '')}</td><td>${fmtDate(t.updated_at)}</td>
      <td><a href="#price-type?id=${t.id}">Narxlash</a></td></tr>`).join('') || '<tr><td colspan="7" class="muted">Narx turi yo\'q — "+ Yaratish"</td></tr>'}
    </tbody></table></div></div>`;
  $('#newPT', v)?.addEventListener('click', () => setHash('price-type', { id: 'new' }));
};

views['price-type'] = async (v) => {
  const id = hashParams().get('id');
  const isNew = !id || id === 'new';
  const [r, t] = await Promise.all([salesApi('GET', '/price-types'), isNew ? null : salesApi('GET', `/price-types/${id}`)]);
  const products = t?.products ?? (await salesApi('GET', '/sellable')).map((p) => ({ ...p, price: null, on_sale: false }));
  const edit = can('sales.prices');
  let target = t?.target ?? 'layer';
  let chosen = new Set(t?.targets ?? []);
  const opts = () => (target === 'layer' ? r.options.layers : target === 'customers' ? r.options.customers : []);
  v.innerHTML = `<div class="card"><p><a href="#prices">← Narx turlari</a></p>
    <div class="row" style="align-items:flex-start">
      <label style="flex:2">Nomi<input id="ptName" value="${esc(t?.name ?? '')}" placeholder="Masalan: Ulgurji narx" ${edit ? '' : 'disabled'}></label>
      <label>Kimlarga<select id="ptTarget" data-plain ${edit ? '' : 'disabled'}>${optionsHtml(Object.entries(r.targets), target)}</select></label>
      <div id="ptWho" style="flex:3;min-width:240px"></div></div>
    ${t ? `<label style="display:flex;gap:8px;color:var(--text);margin-top:8px"><input type="checkbox" id="ptActive" ${t.active ? 'checked' : ''} ${edit ? '' : 'disabled'}> Faol</label>` : ''}
    <label style="display:flex;gap:8px;color:var(--text);margin-top:8px"><input type="checkbox" id="ptEdit" ${t?.price_edit ? 'checked' : ''} ${edit ? '' : 'disabled'}> Sotuvchi narxni o'zgartira oladi (Oddiy savdo)</label>
    <p class="muted" style="margin:2px 0 0 28px">Shu narx turidagi mijozga sotganda (yoki qaytarganda) sotuvchi savatdagi narxni o'zgartiradi — har mahsulot uchun Min / Max oralig'ida; bo'sh qolsa cheklovsiz.</p></div>
    <div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Mahsulotlar</h2>
      <input id="ptQ" placeholder="🔍 Mahsulot" style="max-width:260px"></div>
      ${edit && r.list.some((x) => String(x.id) !== String(t?.id)) ? `<div class="row" style="align-items:center;gap:8px;margin:8px 0">
        <span class="muted">Boshqa narx turi bilan to'ldirish:</span>
        <select id="ptCopy" data-plain style="max-width:280px"><option value="">— tanlang —</option>${r.list.filter((x) => String(x.id) !== String(t?.id)).map((x) => `<option value="${x.id}">${esc(x.name)}${x.active ? '' : ' (nofaol)'}</option>`).join('')}</select></div>` : ''}
      <div class="table-wrap"><table><thead><tr><th>Mahsulot</th><th class="num">Narx</th><th class="num pt-lim">Min</th><th class="num pt-lim">Max</th><th style="text-align:center">Sotuvda mavjud</th></tr></thead><tbody id="ptRows">
      ${products.map((p) => `<tr data-pid="${p.id}" data-name="${esc(p.name.toLowerCase())}"><td><b>${esc(p.name)}</b> <span class="muted">/${esc(p.unit)}</span></td>
        <td class="num"><input class="num" type="number" min="0" step="any" data-price value="${p.price ?? ''}" placeholder="—" style="width:130px" ${edit ? '' : 'disabled'}></td>
        <td class="num pt-lim"><input class="num" type="number" min="0" step="any" data-min value="${p.min_price ?? ''}" placeholder="—" style="width:110px" ${edit ? '' : 'disabled'}></td>
        <td class="num pt-lim"><input class="num" type="number" min="0" step="any" data-max value="${p.max_price ?? ''}" placeholder="—" style="width:110px" ${edit ? '' : 'disabled'}></td>
        <td style="text-align:center"><input type="checkbox" data-sale ${p.on_sale ? 'checked' : ''} ${edit ? '' : 'disabled'} style="width:20px;height:20px"></td></tr>`).join('')
        || '<tr><td colspan="5" class="muted">Mahsulot yo\'q (Ombor → Mahsulotlar: tayyor yoki "Sotuvda mavjud")</td></tr>'}
      </tbody></table></div>
      <p class="err" id="ptErr"></p>
      ${edit ? `<div class="row"><button id="ptSave">Saqlash</button>${t ? '<button class="ghost danger" id="ptDel">O\'chirish</button>' : ''}</div>` : ''}</div>`;
  // who: a list to tick (layers / buyers), nothing for "Tanlanmagan mijozlar"
  const drawWho = () => {
    const box = $('#ptWho', v);
    if (target === 'default') { box.innerHTML = '<p class="muted" style="margin:22px 0 0">Oddiy sotuvda mijoz tanlanmaganda yoki u hech bir ro\'yxatda bo\'lmaganda (masalan hozirgina yaratilgan) shu narx ishlaydi.</p>'; return; }
    box.innerHTML = `<label>${target === 'layer' ? 'Turkum (bir nechtasini tanlash mumkin)' : 'Kontragentlar (karta)'}<input id="whoQ" placeholder="🔍 Qidirish"></label>
      <div id="whoList" style="max-height:220px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:6px;margin-top:4px">
      ${opts().map(([k, label]) => `<label data-k="${esc(k)}" data-n="${esc(label.toLowerCase())}" style="display:flex;gap:8px;color:var(--text);padding:3px 0"><input type="checkbox" value="${esc(k)}" ${chosen.has(k) ? 'checked' : ''} ${edit ? '' : 'disabled'}> ${esc(label)}</label>`).join('') || '<span class="muted">Ro\'yxat bo\'sh</span>'}</div>`;
    $('#whoList', v).onchange = (e) => { if (e.target.checked) chosen.add(e.target.value); else chosen.delete(e.target.value); };
    $('#whoQ', v).oninput = (e) => { const q = e.target.value.trim().toLowerCase(); $$('#whoList [data-k]', v).forEach((l) => { l.hidden = q && !l.dataset.n.includes(q); }); };
  };
  drawWho();
  // Min / Max columns only while "Sotuvchi narxni o'zgartira oladi" is ticked
  const showLim = () => $$('.pt-lim', v).forEach((c) => { c.hidden = !$('#ptEdit', v).checked; });
  showLim();
  $('#ptEdit', v).onchange = showLim;
  $('#ptTarget', v).onchange = (e) => { target = e.target.value; chosen = new Set(); drawWho(); };
  $('#ptQ', v).oninput = (e) => { const q = e.target.value.trim().toLowerCase(); $$('#ptRows [data-pid]', v).forEach((tr) => { tr.hidden = q && !tr.dataset.name.includes(q); }); };
  // ticking "Sotuvda mavjud" needs a price: the field is marked until it has one
  const mark = (tr) => { const pr = $('[data-price]', tr); pr.style.outline = $('[data-sale]', tr).checked && pr.value === '' ? '2px solid var(--err)' : ''; };
  $('#ptRows', v).oninput = (e) => { const tr = e.target.closest('tr'); if (tr) mark(tr); };
  $('#ptRows', v).onchange = $('#ptRows', v).oninput;
  if (!edit) return;
  // "Boshqa narx turi bilan to'ldirish": the chosen type's prices and "Sotuvda mavjud" go into the
  // fields (products it has no price for stay as they are); nothing is saved until "Saqlash".
  $('#ptCopy', v)?.addEventListener('change', act(async (e) => {
    const sel = e.target;
    if (!sel.value) return;
    const from = await salesApi('GET', `/price-types/${sel.value}`);
    const byId = new Map(from.products.map((p) => [String(p.id), p]));
    let n = 0;
    $$('#ptRows [data-pid]', v).forEach((tr) => {
      const p = byId.get(tr.dataset.pid);
      if (!p || p.price == null) return;
      $('[data-price]', tr).value = p.price;
      $('[data-sale]', tr).checked = !!p.on_sale;
      $('[data-min]', tr).value = p.min_price ?? '';
      $('[data-max]', tr).value = p.max_price ?? '';
      mark(tr); n += 1;
    });
    sel.value = '';
    flash(`"${from.name}" narxlari qo'yildi: ${n} ta mahsulot. Keraklisini o'zgartirib, "Saqlash"ni bosing.`);
  }));
  $('#ptSave', v).onclick = act(async () => {
    $('#ptErr', v).textContent = '';
    const num = (el) => (el.value === '' ? null : Number(el.value));
    const items = $$('#ptRows [data-pid]', v).map((tr) => ({ productId: Number(tr.dataset.pid), price: num($('[data-price]', tr)), onSale: $('[data-sale]', tr).checked,
      minPrice: num($('[data-min]', tr)), maxPrice: num($('[data-max]', tr)) }));
    const miss = items.find((x) => x.onSale && x.price == null);
    if (miss) { $$('#ptRows [data-pid]', v).forEach(mark); $('#ptErr', v).textContent = "Sotuvda mavjud mahsulotga narx qo'yish majburiy"; return; }
    const body = { name: $('#ptName', v).value, target, targets: [...chosen], items, priceEdit: $('#ptEdit', v).checked, ...(t ? { active: $('#ptActive', v).checked } : {}) };
    const saved = await salesApi(t ? 'PUT' : 'POST', t ? `/price-types/${t.id}` : '/price-types', body);
    flash('Narxlar saqlandi');
    if (!t) setHash('price-type', { id: saved.id });
  });
  $('#ptDel', v)?.addEventListener('click', act(async () => {
    if (!confirm(`"${t.name}" narx turi o'chirilsinmi? Eski sotuvlardagi narxlar o'zgarmaydi.`)) return;
    await salesApi('DELETE', `/price-types/${t.id}`);
    setHash('prices');
  }));
};

// Mijozlar: the customers of the till (oddiy sotuv) — balance, purchases, returns.
// (Staff, suppliers and shops join them under one card later — "Kontragentlar".)
views.customers = async (v) => {
  const f = Object.fromEntries(['q', 'all'].map((k) => [k, hashParams().get(k) || '']));
  const list = await salesApi('GET', `/customers?${new URLSearchParams(Object.entries(f).filter(([, x]) => x))}`);
  const edit = can('sales.manage') || can('sales.pos');
  const debt = list.reduce((a, x) => a + Math.max(0, x.balance), 0);
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Mijozlar</h2>
      ${edit ? '<button id="newC">+ Mijoz</button>' : ''}</div>
    <p class="muted">Oddiy sotuv (monoblok) mijozlari. Balans Kontragent kartasidagi bilan bir xil (agent, xodim, xonadon hisoblari ham qo'shilgan); musbat — mijoz bizga qarzdor. Jami qarz: <b>${fmtMoney(debt)}</b></p>
    <div class="row"><label style="flex:2">Qidirish<input id="q" value="${esc(f.q)}" placeholder="Ism yoki telefon"></label>
      <label style="flex-direction:row;align-items:center;gap:8px;flex:none"><input type="checkbox" id="all" ${f.all ? 'checked' : ''}> Nofaollar ham</label></div></div>
    <div class="card table-wrap"><table><thead><tr><th>№</th><th>Mijoz</th><th>Telefon</th><th>Oxirgi xarid</th><th class="num">Balans</th><th></th></tr></thead><tbody>
    ${list.map((x, i) => `<tr class="${x.active ? '' : 'voided'}"><td>${i + 1}</td><td><a href="#customer?id=${x.id}"><b>${esc(x.name)}</b></a>${x.note ? `<div class="muted">${esc(x.note)}</div>` : ''}</td>
      <td>${esc(x.phone ?? '')}</td><td>${x.last_at ? fmtDate(x.last_at) : '<span class="muted">—</span>'}</td>
      <td class="num"><b class="${x.balance > 0 ? 'err' : ''}">${fmtMoney(x.balance)}</b></td>
      <td>${edit ? `<button class="ghost small" data-edit="${x.id}">Tahrirlash</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Mijoz yo\'q</td></tr>'}
    </tbody></table></div>`;
  const go = (patch) => setHash('customers', { ...f, ...patch });
  $('#q', v).onchange = (e) => go({ q: e.target.value.trim() });
  $('#all', v).onchange = (e) => go({ all: e.target.checked ? '1' : '' });
  if (!edit) return;
  $('#newC', v).onclick = () => customerForm();
  $$('[data-edit]', v).forEach((b) => { b.onclick = () => customerForm(list.find((x) => x.id === Number(b.dataset.edit))); });
};
function customerForm(x = null) {
  let cpId = () => null;
  openForm({ title: x ? `${x.name} — tahrirlash` : 'Yangi mijoz',
    fields: [{ name: 'name', label: 'Ism', value: x?.name, required: true }, { name: 'phone', label: 'Telefon', value: x?.phone, inputmode: 'tel' },
      { name: 'note', label: 'Izoh', value: x?.note }, ...(x ? [{ name: 'active', label: 'Faol', type: 'checkbox', value: !!x.active }] : [])],
    onSubmit: (d) => (x ? salesApi('PUT', `/customers/${x.id}`, d) : salesApi('POST', '/customers', { ...d, cpId: cpId() })) });
  if (x) cpLock(x.cp_id); else cpId = cpPicker('person');
}
views.customer = async (v) => {
  const c = await salesApi('GET', `/customers/${hashParams().get('id')}`);
  v.innerHTML = `<div class="card"><p><a href="#customers">← Mijozlar</a></p>
    <div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">${esc(c.name)}${c.active ? '' : ' <span class="muted">(nofaol)</span>'}</h2>
      ${can('sales.manage') || can('sales.pos') ? '<button class="ghost" id="ed">Tahrirlash</button>' : ''}</div>
    <p>${esc(c.phone ?? '')}${c.note ? ` · ${esc(c.note)}` : ''}</p>
    <p>Balans: <b style="font-size:20px" class="${c.balance > 0 ? 'err' : ''}">${fmtMoney(c.balance)}</b> · xaridlar ${fmtMoney(c.totals.sales)} · qaytarishlar ${fmtMoney(c.totals.returns)}</p>
    ${Math.abs(c.balance - c.own_balance) >= 0.01 ? `<p class="muted">Shundan mijoz sifatida ${fmtMoney(c.own_balance)}, boshqa hisoblari (agent, xodim, xonadon, ta'minotchi) ${fmtMoney(c.balance - c.own_balance)}${c.cp_id ? ` · <a href="#counterparty?key=cp:${c.cp_id}">Kontragent kartasi</a>` : ''}</p>` : ''}</div>
    <div class="card"><h2>Xaridlar va qaytarishlar</h2><div class="table-wrap"><table><thead><tr><th>Hujjat</th><th>Sana</th><th>Mahsulotlar</th><th>To'lov</th><th class="num">Summa</th></tr></thead><tbody>
    ${c.docs.map((d) => `<tr class="${d.status === 'posted' ? '' : 'voided'}"><td><b>${esc(d.label)}</b>${d.status === 'posted' ? '' : ' (bekor)'}<div class="muted">${d.type === 'sale' ? 'Sotuv' : 'Qaytarish'}</div>${d.note ? `<div class="muted">Izoh: ${esc(d.note)}</div>` : ''}</td>
      <td>${fmtDate(d.doc_date)}<div class="muted">${esc(d.seller ?? '')}</div></td><td>${d.lines.map((l) => `${esc(l.product)} × ${fmtNum(l.qty, 3)}`).join('<br>')}</td>
      <td class="muted">${Object.entries(d.payments ?? d.refunds ?? {}).filter(([, a]) => a).map(([k, a]) => `${({ cash: 'Naqd', card: 'Karta', bank: 'Bank', debt: 'Qarz', balance: 'Balansdan' })[k] ?? k} ${fmtMoney(a)}`).join(', ')}</td>
      <td class="num"><b>${fmtMoney(d.total)}</b></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Yo\'q</td></tr>'}
    </tbody></table></div></div>
    <div class="card"><h2>Balans harakati${Math.abs(c.balance - c.own_balance) >= 0.01 ? ' (faqat mijoz sifatida)' : ''}</h2><div class="table-wrap"><table><thead><tr><th>Sana</th><th>Hujjat</th><th class="num">Summa</th><th class="num">Balans</th></tr></thead><tbody>
    ${c.entries.map((e) => `<tr><td>${fmtDate(e.at)}</td><td>${esc(e.label ?? e.kind)}</td><td class="num">${fmtMoney(e.amount)}</td><td class="num">${fmtMoney(e.balance)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Yo\'q</td></tr>'}
    </tbody></table></div></div>`;
  $('#ed', v)?.addEventListener('click', () => customerForm(c));
};

// ------------------------------------------------------------------ Kontragentlar
// Everyone with a balance: households, customers, suppliers, staff, agents. Every record
// in those sections is a counterparty; one counterparty may be several of them. The card
// shows every statement together and one balance; name / phone / address change here.
const CP_ROLE = { household: 'Xonadon', person: 'Mijoz', vendor: "Ta'minotchi", staff: 'Xodim', agent: 'Agent' };
const cpLink = (m) => ({ person: `#customer?id=${m.id}`, staff: `#staff-fin?id=${m.id}`, agent: `#agent-statement?id=${m.id}`, vendor: `#vendor?id=${m.id}`, household: `#supplier?id=${m.id}` })[m.role];
const cpBal = (n) => `<b class="${n > 0 ? 'err' : ''}">${fmtMoney(n)}</b>${Math.abs(n) >= 0.5 ? ` <span class="muted">${n > 0 ? 'bizga qarz' : 'biz qarzdormiz'}</span>` : ''}`;
const cpManage = () => can('sales.manage') || can('staff.manage') || can('suppliers.create') || can('suppliers.edit');
views.counterparties = async (v) => {
  const f = Object.fromEntries(['q', 'role', 'all'].map((k) => [k, hashParams().get(k) || '']));
  const list = await salesApi('GET', `/counterparties?${new URLSearchParams(Object.entries(f).filter(([, x]) => x))}`);
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Kontragentlar</h2>
      ${cpManage() ? '<button id="newCp">+ Kontragent</button>' : ''}</div>
    <p class="muted">Balansi bor hamma — xonadon, mijoz, ta'minotchi, xodim, agent. Ular o'z bo'limida ochilganda o'zi kontragent bo'ladi; bir kontragent bir nechtasi bo'lishi mumkin
      (masalan ham xonadon, ham mijoz). Kartada hamma akt-sverkasi va <b>umumiy balans</b>: musbat — bizga qarz, manfiy — biz qarzdormiz.</p>
    <div class="row" style="align-items:flex-end"><label style="flex:2">Qidirish<input id="q" value="${esc(f.q)}" placeholder="Ism, telefon yoki manzil"></label>
      <label>Kim<select id="role" data-plain><option value="">Hammasi</option>${optionsHtml(Object.entries(CP_ROLE), f.role)}</select></label>
      <label style="flex-direction:row;align-items:center;gap:8px;flex:none"><input type="checkbox" id="all" ${f.all ? 'checked' : ''}> Nofaollar ham</label></div></div>
    <div class="card table-wrap"><table><thead><tr><th>№</th><th>Kontragent</th><th>Telefon</th><th>Manzil</th><th>Kim</th><th class="num">Balans</th></tr></thead><tbody>
    ${list.map((c, i) => `<tr class="${c.active ? '' : 'voided'}"><td>${i + 1}</td><td><a href="#counterparty?key=${c.key}"><b>${esc(c.name)}</b></a></td>
      <td>${esc(c.phone ?? '')}</td><td class="muted">${esc(c.address ?? '')}</td>
      <td>${c.members.map((m) => `<span class="badge">${esc(m.role_label)}</span>`).join(' ') || '<span class="muted">—</span>'}</td><td class="num">${cpBal(c.balance)}</td></tr>`).join('')
      || '<tr><td colspan="6" class="muted">Topilmadi</td></tr>'}
    </tbody></table></div>`;
  const go = (patch) => setHash('counterparties', { ...f, ...patch });
  $('#q', v).onchange = (e) => go({ q: e.target.value.trim() });
  $('#role', v).onchange = (e) => go({ role: e.target.value });
  $('#all', v).onchange = (e) => go({ all: e.target.checked ? '1' : '' });
  $('#newCp', v)?.addEventListener('click', () => openForm({ title: 'Yangi kontragent',
    intro: '<p class="muted">Belgilangan bo\'limlarga darhol qo\'shiladi. Xodim yoki Agent belgilansa — ilovaga kirmaydi; login va parol Xodimlar / Agentlar bo\'limida beriladi. Joylashuv kartada belgilanadi.</p>',
    fields: [{ name: 'name', label: 'Ismi', required: true }, { name: 'phone', label: 'Telefon raqami', inputmode: 'tel', placeholder: '+998 90 123 45 67' },
      { name: 'address', label: 'Manzil' }, { name: 'roles', label: 'Kim sifatida', type: 'checks', options: Object.entries(CP_ROLE), value: [] }],
    onSubmit: async (d) => { const c = await salesApi('POST', '/counterparties', d); setTimeout(() => setHash('counterparty', { key: c.key }), 0); } }));
};
// Kontragent profili: a left panel (who, contacts, balance, sections) and tabs — Dashboard,
// Oldi-berdi (akt-sverka, each row opens into its products), Savdo tarixi, Mahsulotlar,
// To'lovlar and the part of its own section (Oylik for staff). Every tab has the same period.
const cpDay = (at) => (at ? fmtDate(at).slice(0, 10) : '');
const cpMoney = (n, sign = '') => (n ? `${sign}${fmtMoney(n)}` : '');
function cpCsv(name, head, rows) {
  const cell = (x) => { const s = x == null ? '' : String(x); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const text = '﻿' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' })); a.download = `${name}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const cpLinesTable = (lines) => `<table style="margin:4px 0 8px;background:var(--bg)"><thead><tr><th>Mahsulot</th><th class="num">Miqdor</th><th class="num">Narxi</th><th class="num">Summa</th></tr></thead><tbody>
  ${lines.map((l) => `<tr><td>${esc(l.name)}</td><td class="num">${fmtNum(l.qty, 3)} ${esc(l.unit ?? '')}</td><td class="num">${l.price == null ? '—' : fmtMoney(l.price)}</td><td class="num">${l.sum == null ? '—' : fmtMoney(l.sum)}</td></tr>`).join('')}</tbody></table>`;
views.counterparty = async (v) => {
  const q = hashParams(); const key = q.get('key');
  const f = { tab: q.get('tab') || 'dash', from: q.get('from') || addDays(todayLocal(), -90), to: q.get('to') || todayLocal() };
  const c = await salesApi('GET', `/counterparties/${encodeURIComponent(key)}/profile?from=${f.from}&to=${f.to}`);
  const manage = cpManage();
  const missing = Object.keys(CP_ROLE).filter((r) => !c.roles.includes(r));
  const go = (patch) => setHash('counterparty', { key, ...f, ...patch });
  const secs = Object.values(c.sections);
  const TABS = [['dash', 'Dashboard'], ['akt', 'Oldi-berdi hisoboti'], ...(secs.length ? [['trade', 'Savdo tarixi'], ['prod', 'Mahsulotlar savdosi']] : []), ['pay', "To'lovlar"], ...(c.staff ? [['staff', 'Oylik va hisoblar']] : []), ['who', 'Kim sifatida']];
  if (!TABS.some(([k]) => k === f.tab)) f.tab = 'dash';
  const tradeWord = { person: ['Sotuv', 'Qaytarish', 'xarid'], vendor: ['Bizga sotgani', 'Unga qaytarilgan', 'yetkazib berish'], household: ['Sut qabuli', '', 'topshirish'] };
  const tile = (k, val, s = '') => `<div class="tile"><div class="k">${k}</div><div class="v" style="font-size:20px">${val}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;

  const body = {
    dash() {
      const maxM = Math.max(1, ...c.months.map((m) => Math.max(Math.abs(m.trade), m.in, m.out)));
      return `${secs.map((s) => `<h3 style="margin:4px 0 8px">${esc(s.role_label)}</h3><div class="tiles">
          ${tile(`Oxirgi ${tradeWord[s.role]?.[2] ?? 'harakat'}`, s.days_since == null ? '—' : s.days_since === 0 ? 'Bugun' : `${s.days_since} kun oldin`, s.last ? cpDay(s.last) : '')}
          ${tile('90 kun ichida', `${s.count90} ta`, fmtMoney(s.sum90))}
          ${tile(`Davrda: ${tradeWord[s.role]?.[0] ?? 'Savdo'}`, fmtMoney(s.gross), `${s.count} ta${s.qty != null ? ` · ${fmtNum(s.qty, 1)} kg` : ''}`)}
          ${s.role !== 'household' ? tile(`Davrda: ${tradeWord[s.role]?.[1]}`, fmtMoney(s.back), `${s.returns_count} ta`) : ''}
          ${tile("O'rtacha", s.avg == null ? '—' : fmtMoney(s.avg), s.first ? `Birinchi: ${cpDay(s.first)}` : '')}
        </div>`).join('')}
        <h3 style="margin:12px 0 8px">Pul (davrda)</h3><div class="tiles">
          ${tile('Bizga to\'ladi (kirim)', `<span style="color:var(--ok)">+${fmtMoney(c.paid_in)}</span>`)}${tile('Biz to\'ladik (chiqim)', `<span style="color:var(--err)">−${fmtMoney(c.paid_out)}</span>`)}
          ${tile('Davr boshida', cpBal(c.akt.opening))}${tile('Davr oxirida', cpBal(c.akt.closing))}</div>
        <div class="card"><h2 style="margin-top:0">Oyma-oy (12 oy)</h2>
          <div style="display:flex;gap:6px;align-items:flex-end;height:160px;border-bottom:1px solid var(--line)">
          ${c.months.map((m) => `<div style="flex:1;display:flex;gap:2px;align-items:flex-end;height:100%" title="${m.month}: savdo ${fmtMoney(m.trade)}, kirim ${fmtMoney(m.in)}, chiqim ${fmtMoney(m.out)}">
            <div style="flex:1;background:var(--accent);height:${(Math.abs(m.trade) / maxM) * 100}%"></div><div style="flex:1;background:var(--ok);height:${(m.in / maxM) * 100}%"></div><div style="flex:1;background:var(--err);height:${(m.out / maxM) * 100}%"></div></div>`).join('')}
          </div><div style="display:flex;gap:6px">${c.months.map((m) => `<div class="muted" style="flex:1;text-align:center;font-size:11px">${m.month.slice(5)}.${m.month.slice(2, 4)}</div>`).join('')}</div>
          <p class="muted" style="margin-bottom:0"><span style="color:var(--accent)">■</span> savdo / sut · <span style="color:var(--ok)">■</span> kirim (u to'ladi) · <span style="color:var(--err)">■</span> chiqim (biz to'ladik). Ustun ustiga olib boring — summalar.</p></div>`;
    },
    akt() {
      const a = c.akt;
      return `<div class="card table-wrap"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Oldi-berdi hisoboti (akt-sverka)</h2><button class="ghost small" id="csv">⬇ Excel (CSV)</button></div>
        <table><thead><tr><th>Vaqt</th><th>Amal</th><th>Izoh</th><th>Kim bajardi</th><th class="num">Debit</th><th class="num">Kredit</th><th class="num">Balans</th></tr></thead><tbody>
        <tr><td colspan="6"><b>${cpDay(f.from)} dagi balans</b></td><td class="num">${cpBal(a.opening)}</td></tr>
        ${[...a.rows].reverse().map((r, i) => `<tr ${r.lines?.length ? `data-open="${i}" style="cursor:pointer"` : ''}><td>${fmtDate(r.at)}</td>
          <td>${r.lines?.length ? '<span class="muted">▸</span> ' : ''}${esc(r.what)}${r.doc ? ` <span class="muted">${esc(r.doc)}</span>` : ''}${c.roles.length > 1 ? ` <span class="badge">${esc(r.role_label)}</span>` : ''}</td>
          <td class="muted">${esc(r.note ?? '')}</td><td class="muted">${esc(r.by_name ?? '')}</td>
          <td class="num" style="color:var(--ok)">${cpMoney(r.debit)}</td><td class="num" style="color:var(--err)">${cpMoney(r.credit)}</td><td class="num">${fmtMoney(r.balance)}</td></tr>
          ${r.lines?.length ? `<tr data-lines="${i}" hidden><td></td><td colspan="6">${cpLinesTable(r.lines)}</td></tr>` : ''}`).join('') || '<tr><td colspan="7" class="muted">Bu davrda oldi-berdi yo\'q</td></tr>'}
        <tr><td colspan="4"><b>Davr jami</b></td><td class="num"><b style="color:var(--ok)">${fmtMoney(a.debit)}</b></td><td class="num"><b style="color:var(--err)">${fmtMoney(a.credit)}</b></td><td></td></tr>
        <tr><td colspan="6"><b>${cpDay(f.to)} dagi balans</b></td><td class="num">${cpBal(a.closing)}</td></tr></tbody></table>
        <p class="muted">Debit — balans bizning foydamizga (u mahsulot oldi yoki biz unga to'ladik); Kredit — uning foydasiga (u to'ladi, biz undan sut / mahsulot oldik).
          Mahsulotli qatorni bossangiz — mahsulotlari ochiladi. Kassada darhol to'langan sotuvning faqat qarzga qolgan qismi balansga yoziladi.
          ${c.roles.includes('agent') && Math.abs(a.closing - c.balance) >= 1 && f.to >= todayLocal() ? ' Agentning umumiy balansiga uning qo\'lidagi naqd pul ham kiradi (Agent bo\'limida).' : ''}</p></div>`;
    },
    trade() {
      return `<div class="card table-wrap"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Savdo tarixi</h2><button class="ghost small" id="csv">⬇ Excel (CSV)</button></div>
        <table><thead><tr><th>№</th><th>Hujjat</th><th>Turi</th><th>Vaqt</th><th>Kim bajardi</th><th class="num">To'langan</th><th class="num">Qarzga</th><th class="num">Summa</th></tr></thead><tbody>
        ${c.trades.map((t, i) => `<tr data-open="${i}" style="cursor:pointer"><td>${i + 1}</td><td><span class="muted">▸</span> ${esc(t.label)}${t.type === 'sale' && t.role === 'person' && t.note ? `<div class="muted">Izoh: ${esc(t.note)}</div>` : ''}</td>
          <td><span class="badge ${t.sign < 0 ? 'warn' : ''}">${esc(t.type === 'sale' ? 'Sotuv' : t.type === 'return' ? 'Qaytarish' : t.type_label)}</span></td><td>${fmtDate(t.at)}</td><td class="muted">${esc(t.by_name ?? '')}</td>
          <td class="num">${t.paid == null ? '' : fmtMoney(t.paid)}</td><td class="num">${t.debt == null ? '' : fmtMoney(t.debt)}</td>
          <td class="num"><b>${t.sign < 0 ? '−' : ''}${fmtMoney(t.total)}</b></td></tr>
          <tr data-lines="${i}" hidden><td></td><td colspan="7">${cpLinesTable(t.lines)}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Bu davrda savdo yo\'q</td></tr>'}
        </tbody></table></div>`;
    },
    prod() {
      return `<div class="card table-wrap"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Mahsulotlar savdosi</h2><button class="ghost small" id="csv">⬇ Excel (CSV)</button></div>
        <table><thead><tr><th>Mahsulot</th>${secs.length > 1 ? '<th>Kim sifatida</th>' : ''}<th class="num">Miqdor</th><th class="num">Qaytgan</th><th class="num">Sof miqdor</th><th class="num">O'rtacha narx</th><th class="num">Summa</th></tr></thead><tbody>
        ${c.products.map((p) => `<tr><td>${esc(p.name)}</td>${secs.length > 1 ? `<td><span class="badge">${esc(p.role_label)}</span></td>` : ''}<td class="num">${fmtNum(p.qty, 3)} ${esc(p.unit ?? '')}</td>
          <td class="num">${p.back ? fmtNum(p.back, 3) : ''}</td><td class="num"><b>${fmtNum(p.net, 3)}</b></td><td class="num">${p.avg == null ? '—' : fmtMoney(p.avg)}</td><td class="num"><b>${fmtMoney(p.sum)}</b></td></tr>`).join('')
          || `<tr><td colspan="7" class="muted">Bu davrda mahsulot yo'q</td></tr>`}
        </tbody></table></div>`;
    },
    pay() {
      return `<div class="card table-wrap"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">To'lovlar</h2><button class="ghost small" id="csv">⬇ Excel (CSV)</button></div>
        <p class="muted" style="margin-top:0">Kirim: <b style="color:var(--ok)">+${fmtMoney(c.paid_in)}</b> · Chiqim: <b style="color:var(--err)">−${fmtMoney(c.paid_out)}</b> <span style="font-size:12px">(bekor qilinganlar jamiga kirmaydi)</span></p>
        <table><thead><tr><th>Vaqt</th><th>Hujjat</th><th></th><th>To'lov turi</th><th>To'lov usuli</th><th>Kassa</th><th>Kim bajardi</th><th>Izoh</th><th class="num">Summa</th></tr></thead><tbody>
        ${c.payments.map((r) => `<tr class="${r.cancelled ? 'voided' : ''}"><td>${fmtDate(r.at)}</td><td>${esc(r.label)}</td><td><span class="badge ${r.dir === 'in' ? 'sent' : 'error'}">${r.dir === 'in' ? 'Kirim' : 'Chiqim'}</span></td>
          <td>${esc(r.type ?? '')}</td><td>${esc(r.method)}</td><td class="muted">${esc(r.cashbox)}</td><td>${esc(r.by_name ?? '')}</td><td class="muted">${esc(r.note ?? '')}</td>
          <td class="num"><b style="color:${r.dir === 'in' ? 'var(--ok)' : 'var(--err)'}">${r.dir === 'in' ? '+' : '−'}${fmtMoney(r.amount)}</b></td></tr>`).join('') || '<tr><td colspan="9" class="muted">Bu davrda to\'lov yo\'q</td></tr>'}
        </tbody></table></div>`;
    },
    staff() {
      return `<div class="card" style="max-width:520px"><h2 style="margin-top:0">Oylik va hisoblar (davrda)</h2><table><tbody>
        ${c.staff.map((s) => `<tr><td>${esc(s.label)}</td><td class="num"><b>${fmtMoney(s.amount)}</b></td></tr>`).join('')}</tbody></table>
        <p class="muted">Batafsil — Oldi-berdi hisobotida.</p></div>`;
    },
    who() {
      return `<div class="card table-wrap"><h2 style="margin-top:0">Kim sifatida</h2><table><thead><tr><th>Bo'lim</th><th>Nomi</th><th class="num">Balans</th></tr></thead><tbody>
        ${c.members.map((m) => `<tr class="${m.active ? '' : 'voided'}"><td><span class="badge">${esc(m.role_label)}</span>${m.no_login ? ' <span class="muted">ilovaga kirmaydi</span>' : ''}</td>
          <td><a href="${cpLink(m)}">${esc(m.name)}</a></td><td class="num">${cpBal(m.balance)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Hali hech bir bo\'limda yo\'q</td></tr>'}
        </tbody></table>
        ${manage && missing.length ? `<div class="row" style="align-items:center;margin-top:8px"><span class="muted">Yana qo'shish:</span>${missing.map((r) => `<button class="ghost small" data-add="${r}">+ ${CP_ROLE[r]}</button>`).join('')}</div>` : ''}</div>`;
    },
  };
  const s0 = secs[0];
  v.innerHTML = `<p style="margin:0 0 8px"><a href="#counterparties">← Kontragentlar</a></p>
    <div style="display:grid;grid-template-columns:minmax(220px,280px) 1fr;gap:12px;align-items:start" class="cp-grid">
    <div class="card" style="margin:0;position:sticky;top:8px">
      <h2 style="margin:0">${esc(c.name)}</h2>
      <p style="margin:4px 0">${c.roles.map((r) => `<span class="badge">${esc(CP_ROLE[r])}</span>`).join(' ') || '<span class="muted">bo\'limsiz</span>'}</p>
      <div class="tile" style="margin:8px 0"><div class="k">Balans</div><div class="v" style="font-size:22px">${fmtMoney(c.balance)}</div><div class="s">${Math.abs(c.balance) >= 0.5 ? (c.balance > 0 ? 'bizga qarz' : 'biz qarzdormiz') : 'hisob-kitob teng'}</div></div>
      ${s0 ? `<table style="font-size:13px"><tbody><tr><td class="muted">Umumiy (davrda)</td><td class="num"><b>${fmtMoney(s0.net)}</b></td></tr><tr><td class="muted">Soni</td><td class="num">${s0.count}</td></tr>
        <tr><td class="muted">Birinchi</td><td class="num">${cpDay(s0.first) || '—'}</td></tr><tr><td class="muted">Oxirgi</td><td class="num">${cpDay(s0.last) || '—'}</td></tr></tbody></table>` : ''}
      <h3 style="margin:12px 0 4px">Tafsilotlar</h3>
      <table style="font-size:13px"><tbody>
        <tr><td class="muted">Telefon</td><td>${esc(c.phone ?? '—')}</td></tr>
        <tr><td class="muted">Manzil</td><td>${esc(c.address ?? '—')}${c.lat != null ? ` · <a href="https://www.google.com/maps/search/?api=1&query=${c.lat},${c.lng}" target="_blank" rel="noopener">xaritada</a>` : ''}</td></tr>
        ${c.note ? `<tr><td class="muted">Izoh</td><td>${esc(c.note)}</td></tr>` : ''}
        <tr><td class="muted">Birinchi harakat</td><td>${cpDay(c.first_at) || '—'}</td></tr><tr><td class="muted">Oxirgi harakat</td><td>${cpDay(c.last_at) || '—'}</td></tr></tbody></table>
      ${manage ? '<div class="row" style="margin-top:10px"><button class="ghost small" id="map">📍 Joylashuv</button><button class="ghost small" id="ed">Tahrirlash</button></div>' : ''}
      ${can('staff.manage') ? '<button class="ghost small" id="merge" style="margin-top:8px">Birlashtirish</button>' : ''}
    </div>
    <div style="min-width:0">
      <div class="card" style="margin-top:0"><div class="presets">${TABS.map(([k, t]) => `<button class="ghost small ${k === f.tab ? 'on' : ''}" data-tab="${k}">${t}</button>`).join('')}</div>
        ${f.tab === 'who' ? '' : `<div class="row" style="align-items:flex-end;margin-top:8px"><label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label>
          <div class="presets">${[[30, '30 kun'], [90, '90 kun'], [365, '1 yil']].map(([n, t]) => `<button class="ghost small" data-days="${n}">${t}</button>`).join('')}<button class="ghost small" data-days="all">Hammasi</button></div></div>`}</div>
      ${body[f.tab]()}
    </div></div>`;
  $$('[data-tab]', v).forEach((b) => { b.onclick = () => go({ tab: b.dataset.tab }); });
  $('#from', v)?.addEventListener('change', (e) => go({ from: e.target.value }));
  $('#to', v)?.addEventListener('change', (e) => go({ to: e.target.value }));
  $$('[data-days]', v).forEach((b) => { b.onclick = () => go({ from: b.dataset.days === 'all' ? '2000-01-01' : addDays(todayLocal(), -Number(b.dataset.days) + 1), to: todayLocal() }); });
  $$('[data-open]', v).forEach((tr) => { tr.onclick = () => { const x = $(`[data-lines="${tr.dataset.open}"]`, v); x.hidden = !x.hidden; const s = $('span.muted', tr); if (s) s.textContent = x.hidden ? '▸' : '▾'; }; });
  const nm = `${c.name} ${f.from}..${f.to}`;
  $('#csv', v)?.addEventListener('click', () => {
    if (f.tab === 'akt') cpCsv(`Akt-sverka ${nm}`, ['Vaqt', 'Amal', 'Hujjat', 'Kim sifatida', 'Izoh', 'Kim bajardi', 'Debit', 'Kredit', 'Balans'],
      [['', `${f.from} dagi balans`, '', '', '', '', '', '', c.akt.opening], ...[...c.akt.rows].reverse().map((r) => [fmtDate(r.at), r.what, r.doc ?? '', r.role_label, r.note ?? '', r.by_name ?? '', r.debit || '', r.credit || '', r.balance]),
        ['', 'Davr jami', '', '', '', '', c.akt.debit, c.akt.credit, ''], ['', `${f.to} dagi balans`, '', '', '', '', '', '', c.akt.closing]]);
    if (f.tab === 'trade') cpCsv(`Savdo tarixi ${nm}`, ['Hujjat', 'Turi', 'Vaqt', 'Kim bajardi', 'Mahsulot', 'Miqdor', 'Birlik', 'Narxi', 'Summa'],
      c.trades.flatMap((t) => t.lines.map((l) => [t.label, t.type_label, fmtDate(t.at), t.by_name ?? '', l.name, l.qty, l.unit ?? '', l.price ?? '', t.sign < 0 ? -(l.sum ?? 0) : l.sum ?? ''])));
    if (f.tab === 'prod') cpCsv(`Mahsulotlar ${nm}`, ['Mahsulot', 'Kim sifatida', 'Miqdor', 'Qaytgan', 'Sof miqdor', 'Birlik', "O'rtacha narx", 'Summa'],
      c.products.map((p) => [p.name, p.role_label, p.qty, p.back, p.net, p.unit ?? '', p.avg ?? '', p.sum]));
    if (f.tab === 'pay') cpCsv(`To'lovlar ${nm}`, ['Vaqt', 'Hujjat', 'Kirim/Chiqim', "To'lov turi", "To'lov usuli", 'Kassa', 'Kim bajardi', 'Izoh', 'Summa', 'Holati'],
      c.payments.map((r) => [fmtDate(r.at), r.label, r.dir === 'in' ? 'Kirim' : 'Chiqim', r.type ?? '', r.method, r.cashbox, r.by_name ?? '', r.note ?? '', r.dir === 'in' ? r.amount : -r.amount, r.cancelled ? 'Bekor qilingan' : '']));
  });
  // Birlashtirish: pick the other card, look at the result, then merge
  $('#merge', v)?.addEventListener('click', act(async () => {
    const list = (await salesApi('GET', '/counterparties?all=1')).filter((x) => x.key !== c.key);
    openForm({ title: `${c.name} — birlashtirish`, submit: 'Davom etish',
      intro: '<p class="muted">Bitta odam ikki marta ochilgan bo\'lsa. Tanlangan kontragentning savdolari, to\'lovlari va balansi shu kartaga o\'tadi. Avval natijasi ko\'rsatiladi.</p>',
      fields: [{ name: 'with', label: 'Qaysi kontragent bilan', type: 'select', options: list.map((x) => [x.key, `${x.name}${x.phone ? ` · ${x.phone}` : ''} · ${fmtMoney(x.balance)}`]) }],
      onSubmit: async (d) => {
        const p = await salesApi('GET', `/counterparties/${c.key}/merge?with=${d.with}`);
        const lists = (s) => s.priceLists.map((t) => t.name).join(', ') || "alohida narx yo'q (turkumi bo'yicha)";
        const row = (s) => `<tr><td><b>${esc(s.name)}</b><br><span class="muted">${s.members.map((m) => esc(m.role_label)).join(', ')}</span></td><td class="num">${s.receipts}</td><td class="num">${s.payments}</td><td class="num">${fmtMoney(s.balance)}</td></tr>`;
        setTimeout(() => openForm({ title: 'Birlashtirish natijasi', submit: 'Birlashtirish', danger: true,
          intro: `<table><thead><tr><th>Kontragent</th><th class="num">Savdo va qaytarish</th><th class="num">To'lov</th><th class="num">Balans</th></tr></thead><tbody>${row(p.keep)}${row(p.drop)}
            <tr><td><b>Birlashgach</b></td><td class="num"><b>${p.keep.receipts + p.drop.receipts}</b></td><td class="num"><b>${p.keep.payments + p.drop.payments}</b></td><td class="num"><b>${fmtMoney(p.balance)}</b></td></tr></tbody></table>
            <p class="muted">Ortga qaytarib bo'lmaydi. Oldidan zaxira nusxa saqlanadi.</p>`,
          fields: [{ name: 'name', label: 'Nomi', value: p.keep.name, required: true },
            { name: 'usePricesOf', label: 'Keyingi savdolar narxi', type: 'select', value: 'keep', options: [['keep', `${p.keep.name}: ${lists(p.keep)}`], ['drop', `${p.drop.name}: ${lists(p.drop)}`]] }],
          onSubmit: async (x) => { await salesApi('POST', `/counterparties/${c.key}/merge`, { with: p.drop.key, ...x }); flash('Birlashtirildi'); } }), 0);
      } });
  }));
  if (!manage) return;
  $('#ed', v).onclick = () => openForm({ title: 'Kontragentni tahrirlash',
    intro: '<p class="muted">O\'zgarish uning hamma bo\'limlariga (xonadon, mijoz, xodim...) birdan o\'tadi.</p>',
    fields: [{ name: 'name', label: 'Ismi', value: c.name, required: true }, { name: 'phone', label: 'Telefon', value: c.phone, inputmode: 'tel' },
      { name: 'address', label: 'Manzil', value: c.address }, { name: 'note', label: 'Izoh', value: c.note }],
    onSubmit: (d) => salesApi('PUT', `/counterparties/${encodeURIComponent(c.key)}`, d) });
  $('#map', v).onclick = act(async () => {
    const r = await openMap({ lat: c.lat, lng: c.lng, name: c.name, address: c.address });
    if (!r) return;
    await salesApi('PUT', `/counterparties/${encodeURIComponent(c.key)}`, { lat: r.lat, lng: r.lng, ...(c.address ? {} : { address: r.address || null }) });
    flash('Joylashuv saqlandi');
    route();
  });
  $$('[data-add]', v).forEach((b) => { b.onclick = act(async () => {
    if (!confirm(`${c.name} — ${CP_ROLE[b.dataset.add]} sifatida ham ochilsinmi?`)) return;
    await salesApi('POST', `/counterparties/${encodeURIComponent(c.key)}/roles`, { role: b.dataset.add });
    flash("Qo'shildi");
    route();
  }); });
};

// ------------------------------------------------------------------ Agent: stock and cash
// What each agent has in the vehicle and in their cashbox right now (for information:
// docs/AGENT_ILOVA.md — they become the agent's own when the new accounting starts).
views['agent-stock'] = async (v) => {
  const [agents, vehicles] = await Promise.all([salesApi('GET', '/agents'), salesApi('GET', '/vehicles')]);
  const stock = await Promise.all(agents.map((a) => {
    const wh = vehicles.find((x) => x.id === a.vehicle?.id)?.warehouse_id;
    return wh ? api('GET', `/stock?warehouseId=${wh}`, null, '/api/erp').then((r) => r.rows).catch(() => []) : Promise.resolve([]);
  }));
  v.innerHTML = `<div class="card"><h2>Agentlar ombori va kassasi</h2>
    <p class="muted">Har bir agentning mashinasida va kassasida hozir nima borligi. Kechqurun mashina bo'shatiladi, naqd pul kassaga topshiriladi
      (<a href="#closing">Agentdan qaytarish va to'lov</a>).</p></div>
    ${agents.map((a, i) => `<div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">${esc(a.name)}</h2>
        <span>Kassasida (naqd): <b>${fmtMoney(a.cash)}</b> · <a href="#agent-statement?id=${a.id}">Akt-sverka</a></span></div>
      <p class="muted">${a.vehicle ? `Mashina: ${esc(a.vehicle.name)} ${esc(a.vehicle.plate ?? '')}` : 'Mashina biriktirilmagan'}</p>
      <div class="table-wrap"><table><thead><tr><th>Mahsulot</th><th class="num">Mashinada</th></tr></thead><tbody>
      ${stock[i].map((r) => `<tr><td>${esc(r.product)}</td><td class="num">${fmtNum(r.qty, 3)} ${esc(r.unit)}</td></tr>`).join('') || '<tr><td colspan="2" class="muted">Mashina bo\'sh</td></tr>'}
      </tbody></table></div></div>`).join('') || '<div class="card"><p class="muted">Agent yo\'q</p></div>'}`;
};

// ------------------------------------------------------------------ Agent: Narxlar
// Each agent's own prices: the 1-narx (the company → the agent: loads, returns to the warehouse)
// and the 2-narx (the agent → shops: standard, min, max), each with its own tick. Filled from
// another agent by one click; nothing is saved until "Saqlash".
views['agent-prices'] = async (v) => {
  const agents = await salesApi('GET', '/agents');
  if (!agents.length) { v.innerHTML = '<div class="card"><h2>Agent narxlari</h2><p class="muted">Agent yo\'q — avval <a href="#agents">Agentlar</a> sahifasida qo\'shing.</p></div>'; return; }
  const id = agents.find((a) => a.id === Number(hashParams().get('id')))?.id ?? agents[0].id;
  const r = await salesApi('GET', `/agents/${id}/prices`);
  const edit = can('sales.prices');
  const dis = edit ? '' : 'disabled';
  const inp = (k, val) => `<input class="num" type="number" min="0" step="any" data-f="${k}" value="${val ?? ''}" placeholder="—" style="width:104px" ${dis}>`;
  const tick = (k, on, label) => `<input type="checkbox" data-f="${k}" ${on ? 'checked' : ''} ${dis} aria-label="${label}" style="width:20px;height:20px">`;
  const others = agents.filter((a) => a.id !== id);
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between;align-items:flex-end"><h2 style="margin:0">Agent narxlari</h2>
      <label style="flex:0 0 240px">Agent<select id="agent">${agents.map((a) => `<option value="${a.id}" ${a.id === id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label></div>
    <p class="muted">Har bir agentning narxi alohida. <b>1-narx</b> — kompaniya agentga sotadi (yuklama va omborga qaytarish). <b>2-narx</b> — agent do'konga sotadi: standart narx va min / max oralig'i.
      Belgi qo'yilgan mahsulotgina sotuvda mavjud: 1-narxsiz yuklanmaydi, 2-narxsiz do'konga sotilmaydi, qaytarilmaydi va buyurtma qilinmaydi.
      Do'kon narxi — shu standart narx, agent ilovada o'sha do'konga boshqa narx qo'yguncha. Min / max agentga ko'rinmaydi.
      1-narx agent mashinasida (yoki yo'lda) mahsulot turganda o'zgarmaydi.</p></div>
    <div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">${esc(r.agent.name)}</h2><input id="q" placeholder="🔍 Mahsulot" style="max-width:240px"></div>
      ${edit && others.length ? `<div class="row" style="align-items:center;gap:12px;margin:10px 0">
        <span class="muted">Boshqa agent narxlari bilan to'ldirish:</span>
        <select id="copyFrom" data-plain style="max-width:240px"><option value="">— agent —</option>${others.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select>
        <label style="display:flex;flex:none;align-items:center;gap:6px;color:var(--text)"><input type="checkbox" id="copy1" checked style="width:auto"> 1-narx</label>
        <label style="display:flex;flex:none;align-items:center;gap:6px;color:var(--text)"><input type="checkbox" id="copy2" checked style="width:auto"> 2-narx</label>
        <button class="ghost" id="copyGo">To'ldirish</button></div>` : ''}
      <div class="table-wrap"><table><thead>
        <tr><th rowspan="2">Mahsulot</th><th colspan="2" style="text-align:center">1-narx (kompaniya → agent)</th><th colspan="4" style="text-align:center">2-narx (agent → do'kon)</th><th rowspan="2" class="num">Agent foydasi</th></tr>
        <tr><th style="text-align:center">Sotuvda</th><th class="num">Narx</th><th style="text-align:center">Sotuvda</th><th class="num">Min</th><th class="num">Standart</th><th class="num">Max</th></tr></thead><tbody id="rows">
      ${r.products.map((p) => `<tr data-pid="${p.id}" data-name="${esc(p.name.toLowerCase())}"><td><b>${esc(p.name)}</b> <span class="muted">/${esc(p.unit)}</span></td>
        <td style="text-align:center">${tick('onSale1', p.on_sale1, '1-narxda sotuvda mavjud')}</td><td class="num">${inp('price1', p.price1)}</td>
        <td style="text-align:center">${tick('onSale2', p.on_sale2, "Do'konlarga sotuvda mavjud")}</td><td class="num">${inp('min', p.min)}</td><td class="num">${inp('price2', p.price2)}</td><td class="num">${inp('max', p.max)}</td>
        <td class="num" data-gain></td></tr>`).join('') || '<tr><td colspan="8" class="muted">Mahsulot yo\'q (Ombor → Mahsulotlar)</td></tr>'}
      </tbody></table></div>
      <p class="err" id="err"></p>${edit && r.products.length ? '<button id="save">Saqlash</button>' : ''}</div>
    <div class="card table-wrap"><h2>2-narx (standart) o'zgarishlari</h2><table><thead><tr><th>Vaqt</th><th>Mahsulot</th><th class="num">Eski</th><th class="num">Yangi</th><th>Kim</th></tr></thead><tbody>
    ${r.log.map((x) => `<tr><td>${fmtDate(x.at)}</td><td>${esc(x.product)}</td><td class="num">${x.old_price == null ? '—' : fmtMoney(x.old_price)}</td><td class="num"><b>${x.new_price == null ? '—' : fmtMoney(x.new_price)}</b></td><td class="muted">${esc((x.by ?? '').replace(/^user:/, ''))}</td></tr>`).join('')
      || '<tr><td colspan="5" class="muted">Hali o\'zgarmagan</td></tr>'}</tbody></table></div>`;
  $('#agent', v).onchange = (e) => setHash('agent-prices', { id: e.target.value });
  $('#q', v).oninput = (e) => { const q = e.target.value.trim().toLowerCase(); $$('#rows [data-pid]', v).forEach((tr) => { tr.hidden = !!q && !tr.dataset.name.includes(q); }); };
  const F = (tr, k) => $(`[data-f=${k}]`, tr);
  const num = (el) => (el.value === '' ? null : Number(el.value));
  const trs = () => $$('#rows [data-pid]', v);
  const red = (el, bad) => { el.style.outline = bad ? '2px solid var(--err)' : ''; };
  // a ticked product needs a price, the standard stays inside min – max
  const draw = (tr) => {
    const [p1, min, p2, max] = ['price1', 'min', 'price2', 'max'].map((k) => num(F(tr, k)));
    red(F(tr, 'price1'), F(tr, 'onSale1').checked && p1 == null);
    red(F(tr, 'price2'), (F(tr, 'onSale2').checked && p2 == null) || (p2 != null && ((min != null && p2 < min) || (max != null && p2 > max))));
    red(F(tr, 'max'), min != null && max != null && min > max);
    $('[data-gain]', tr).innerHTML = p1 == null || p2 == null ? '—' : `<span class="${p2 < p1 ? 'err' : ''}">${fmtMoney(p2 - p1)}</span>`;
  };
  trs().forEach(draw);
  $('#rows', v).oninput = (e) => { const tr = e.target.closest('tr[data-pid]'); if (tr) draw(tr); };
  if (!edit) return;
  $('#copyGo', v)?.addEventListener('click', act(async () => {
    const from = $('#copyFrom', v).value;
    const [one, two] = [$('#copy1', v).checked, $('#copy2', v).checked];
    if (!from) { flash('Agentni tanlang', true); return; }
    if (!one && !two) { flash('1-narx yoki 2-narxni belgilang', true); return; }
    const src = await salesApi('GET', `/agents/${from}/prices`);
    const byId = new Map(src.products.map((p) => [String(p.id), p]));
    trs().forEach((tr) => {
      const p = byId.get(tr.dataset.pid);
      if (!p) return;
      if (one) { F(tr, 'price1').value = p.price1 ?? ''; F(tr, 'onSale1').checked = p.on_sale1; }
      if (two) { F(tr, 'min').value = p.min ?? ''; F(tr, 'price2').value = p.price2 ?? ''; F(tr, 'max').value = p.max ?? ''; F(tr, 'onSale2').checked = p.on_sale2; }
      draw(tr);
    });
    flash(`"${src.agent.name}" narxlari qo'yildi. Keraklisini o'zgartirib, "Saqlash"ni bosing.`);
  }));
  $('#save', v)?.addEventListener('click', act(async () => {
    $('#err', v).textContent = '';
    const old = new Map(r.products.map((p) => [p.id, p]));
    const items = trs().map((tr) => ({ productId: Number(tr.dataset.pid), price1: num(F(tr, 'price1')), onSale1: F(tr, 'onSale1').checked,
      min: num(F(tr, 'min')), price2: num(F(tr, 'price2')), max: num(F(tr, 'max')), onSale2: F(tr, 'onSale2').checked }))
      .filter((x) => { const p = old.get(x.productId); return x.price1 !== p.price1 || x.onSale1 !== p.on_sale1 || x.min !== p.min || x.price2 !== p.price2 || x.max !== p.max || x.onSale2 !== p.on_sale2; });
    if (!items.length) { flash("O'zgarish yo'q"); return; }
    try { await salesApi('PUT', `/agents/${id}/prices`, { items }); } catch (e) { $('#err', v).textContent = e.message; return; }
    flash(`${r.agent.name}: ${items.length} ta mahsulot narxi saqlandi`);
    route();
  }));
};

// One shop's prices, read-only: its agent sets them in the app (the panel's editing is off
// since 2026-12-19, may come back). Empty — the agent's standard price.
views['shop-prices'] = async (v) => {
  const id = Number(hashParams().get('id'));
  const r = await salesApi('GET', `/shops/${id}/prices`);
  const lim = (p) => (p.min == null && p.max == null ? 'cheklovsiz' : `${p.min == null ? '…' : fmtMoney(p.min)} – ${p.max == null ? '…' : fmtMoney(p.max)}`);
  v.innerHTML = `<div class="card"><p><a href="#shops">← Do'konlar</a></p><h2>${esc(r.shop.name)} — narxlari (2-narx)</h2>
    <p class="muted">Do'kon narxi — biriktirilgan agentning standart narxi. Agent o'z ilovasida shu do'konga boshqa narx qo'ysa, o'shanisi ishlaydi. Panelda faqat ko'rinadi.${r.shop.agent_id ? ` <a href="#agent-prices?id=${r.shop.agent_id}">Agent narxlari</a>` : " <b>Do'konga agent biriktirilmagan — narxi yo'q.</b>"}</p></div>
    <div class="card table-wrap"><table><thead><tr><th>Mahsulot</th><th class="num">1-narx</th><th class="num">Oraliq</th><th class="num">Agent standarti</th><th class="num">Shu do'kon narxi</th><th class="num">Agent foydasi</th></tr></thead><tbody>
    ${r.products.map((p) => `<tr><td><b>${esc(p.name)}</b> <span class="muted">/${esc(p.unit)}</span></td><td class="num muted">${p.price1 == null ? '—' : fmtMoney(p.price1)}</td>
      <td class="num muted">${lim(p)}</td><td class="num">${fmtMoney(p.standard)}</td><td class="num"><b>${fmtMoney(p.price)}</b>${p.own != null ? '<div class="muted">agent qo\'ygan</div>' : ''}</td>
      <td class="num">${p.price1 == null ? '—' : `<span class="${p.price < p.price1 ? 'err' : ''}">${fmtMoney(p.price - p.price1)}</span>`}</td></tr>`).join('')
      || '<tr><td colspan="6" class="muted">Sotiladigan mahsulot yo\'q (Agent → Narxlar)</td></tr>'}
    </tbody></table></div>
    <div class="card table-wrap"><h2>O'zgarishlar</h2><table><thead><tr><th>Vaqt</th><th>Mahsulot</th><th class="num">Eski</th><th class="num">Yangi</th><th>Kim</th></tr></thead><tbody>
    ${r.log.map((x) => `<tr><td>${fmtDate(x.at)}</td><td>${esc(x.product)}</td><td class="num">${x.old_price == null ? '—' : fmtMoney(x.old_price)}</td><td class="num"><b>${x.new_price == null ? '—' : fmtMoney(x.new_price)}</b></td><td class="muted">${esc((x.by ?? '').replace(/^user:/, ''))}</td></tr>`).join('')
      || '<tr><td colspan="5" class="muted">Hali o\'zgarmagan</td></tr>'}</tbody></table></div>`;
};

// "Do'konlar balansini o'rnatish": what each shop owes its agent (or is owed). Only the rows
// with a new sum are saved — one document, seen and cancelled also on "Balanslarni o'rnatish".
views['shop-balances'] = async (v) => {
  const agentId = hashParams().get('agentId') || '';
  const [{ shops }, agents, sets] = await Promise.all([salesApi('GET', `/shops${agentId ? `?agentId=${agentId}` : ''}`), salesApi('GET', '/agents'), salesApi('GET', '/shops/balance-sets')]);
  const manage = can('sales.manage');
  const side = (x) => (Math.abs(x) < 0.005 ? '0' : `${fmtMoney(Math.abs(x))} <span class="muted">${x > 0 ? 'qarzi' : 'haqi'}</span>`);
  const mine = shops.filter((s) => s.agent_id);
  v.innerHTML = `<div class="card"><p><a href="#shops">← Do'konlar</a></p><div class="row" style="justify-content:space-between;align-items:flex-end"><h2 style="margin:0">Do'konlar balansini o'rnatish</h2>
      <label style="flex:0 0 240px">Agent<select id="agent"><option value="">Hammasi</option>${agents.map((a) => `<option value="${a.id}" ${String(a.id) === agentId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label></div>
    <p class="muted">Balans — do'kon bilan biriktirilgan agent orasidagi hisob (kompaniyaga aloqasi yo'q). <b>Qarzi</b> — do'kon agentga qarz, <b>haqi</b> — agent do'konga qarz.
      Haqiqiy summani yozing: agent ilovasida shu ko'rinadi va keyingi sotuv, qaytarish, to'lovlar shundan davom etadi. Bo'sh qatorlar o'zgarmaydi. Ko'p do'kon uchun — Excel import ("Do'kon balansi" ustuni).</p></div>
    <div class="card"><input id="q" placeholder="🔍 Do'kon" style="max-width:260px;margin-bottom:8px"><div class="table-wrap"><table><thead><tr><th>Do'kon</th><th>Agent</th><th class="num">Hozirgi balans</th><th>Yangi balans</th></tr></thead><tbody id="rows">
      ${mine.map((s) => `<tr data-id="${s.id}" data-name="${esc(s.name.toLowerCase())}"><td><b>${esc(s.name)}</b><div class="muted">${esc(s.phone ?? '')}</div></td><td>${esc(s.agent_name ?? '')}</td><td class="num">${side(s.balance)}</td>
        <td><div class="row" style="gap:8px;flex-wrap:nowrap"><select data-side data-plain style="width:100px" ${manage ? '' : 'disabled'}><option value="1">Qarzi</option><option value="-1" ${s.balance < 0 ? 'selected' : ''}>Haqi</option></select>
          <input class="num" type="number" min="0" step="any" data-sum placeholder="o'zgarmaydi" style="width:140px" ${manage ? '' : 'disabled'}></div></td></tr>`).join('')
        || '<tr><td colspan="4" class="muted">Agentga biriktirilgan do\'kon yo\'q</td></tr>'}
    </tbody></table></div>
    ${shops.length > mine.length ? `<p class="muted">Agenti yo'q ${shops.length - mine.length} ta do'kon ko'rsatilmadi: avval <a href="#shops?agentId=none">agent biriktiring</a>.</p>` : ''}
    ${manage && mine.length ? '<label style="max-width:420px">Izoh<input id="note"></label><p class="err" id="err"></p><button id="save">Saqlash</button>' : ''}</div>
    <div class="card table-wrap"><h2>O'rnatilganlar</h2><table><thead><tr><th>Vaqt</th><th>Hujjat</th><th>Do'konlar</th><th>Kim</th></tr></thead><tbody>
      ${sets.map((d) => `<tr class="${d.status === 'cancelled' ? 'voided' : ''}"><td>${fmtDate(d.at)}</td><td>${esc(d.label)}${d.status === 'cancelled' ? ' <span class="muted">(bekor)</span>' : ''}<div class="muted">${esc(d.note ?? '')}</div></td>
        <td>${d.lines.filter((l) => l.role === 'shop').map((l) => `<div>${esc(l.name)}: ${side(l.before)} → <b>${side(l.after)}</b></div>`).join('')}</td><td class="muted">${esc((d.by ?? '').replace(/^user:/, ''))}</td></tr>`).join('')
        || '<tr><td colspan="4" class="muted">Hali yo\'q</td></tr>'}</tbody></table>
      ${can('finance.cash') ? `<p class="muted">Bekor qilish: <a href="#bal-set">Balanslarni o'rnatish</a>.</p>` : ''}</div>`;
  $('#agent', v).onchange = (e) => setHash('shop-balances', { agentId: e.target.value });
  $('#q', v).oninput = (e) => { const q = e.target.value.trim().toLowerCase(); $$('#rows [data-id]', v).forEach((tr) => { tr.hidden = !!q && !tr.dataset.name.includes(q); }); };
  const uuid = crypto.randomUUID();
  $('#save', v)?.addEventListener('click', act(async () => {
    $('#err', v).textContent = '';
    const lines = $$('#rows [data-id]', v).filter((tr) => $('[data-sum]', tr).value !== '')
      .map((tr) => ({ id: Number(tr.dataset.id), target: Number($('[data-side]', tr).value) * Number($('[data-sum]', tr).value) }));
    if (!lines.length) { $('#err', v).textContent = "Kamida bitta do'konga yangi balans yozing (0 ham mumkin)"; return; }
    if (!confirm(`${lines.length} ta do'kon balansi o'rnatilsinmi?`)) return;
    try { await salesApi('POST', '/shops/balances', { uuid, note: $('#note', v).value, lines }); } catch (e) { $('#err', v).textContent = e.message; return; }
    flash('Balanslar o\'rnatildi');
    route();
  }));
};

// The agents' expense types: a list of their own, apart from the Kassa's "Tranzaksiya turlari".
// An accepted expense is the company's — a line of Foyda-zarar named after the type.
views['agent-expense-types'] = async (v) => {
  const types = await salesApi('GET', '/expense-types');
  const manage = can('sales.manage');
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Agent xarajat turlari</h2>${manage ? '<button id="add">+ Tur</button>' : ''}</div>
    <p class="muted">Agent ilovada xarajat yozganda faqat shu turlarni ko'radi; kompaniyaning tranzaksiya turlari unga ko'rinmaydi. Qabul qilingan xarajat kompaniya xarajati bo'ladi:
      Foyda-zararda tur nomi bilan alohida qator. Ishlatilgan tur o'chirilmaydi — faqat o'chirib qo'yiladi.</p></div>
    <div class="card table-wrap"><table><thead><tr><th>Nomi</th><th>Holati</th><th></th></tr></thead><tbody>
      ${types.map((t) => `<tr class="${t.active ? '' : 'voided'}"><td><b>${esc(t.name)}</b></td><td class="muted">${t.active ? 'Agent ilovasida bor' : "O'chirilgan"}</td>
        <td class="row">${manage ? `<button class="ghost small" data-ed="${t.id}">Tahrirlash</button>${t.active ? `<button class="ghost small" data-del="${t.id}" title="O'chirish">🗑</button>` : ''}` : ''}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Tur yo\'q</td></tr>'}
    </tbody></table></div>`;
  if (!manage) return;
  const form = (t = null) => openForm({ title: t ? `${t.name} — tahrirlash` : 'Yangi xarajat turi',
    fields: [{ name: 'name', label: 'Nomi', value: t?.name, required: true, placeholder: 'Masalan: Avtoturargoh' }, ...(t ? [{ name: 'active', label: 'Faol', type: 'checkbox', value: !!t.active }] : [])],
    onSubmit: async (d) => { await salesApi(t ? 'PUT' : 'POST', t ? `/expense-types/${t.id}` : '/expense-types', d); flash('Saqlandi'); } });
  $('#add', v).onclick = () => form();
  $$('[data-ed]', v).forEach((b) => { b.onclick = () => form(types.find((x) => x.id === Number(b.dataset.ed))); });
  $$('[data-del]', v).forEach((b) => { b.onclick = act(async () => {
    const t = types.find((x) => x.id === Number(b.dataset.del));
    if (!confirm(`"${t.name}" o'chirilsinmi?`)) return;
    const r = await salesApi('DELETE', `/expense-types/${t.id}`);
    flash(r.archived ? "Ishlatilgan — o'chirib qo'yildi" : "O'chirildi");
    route();
  }); });
};

// ------------------------------------------------------------------ Buyurtmalarni tasdiqlash
// The storekeeper / leader keeps the warehouse's goods (Band) for the orders. Nearest day and
// oldest order first; quantities are changed right here, and what is short is shown at once:
// the page counts the same way as the server (freeStock, confirmBoard).
let orderDrafts = new Map(); // quantities typed in other rows survive the redraw after one is saved
views['order-confirm'] = async (v) => {
  const q = hashParams();
  const today = todayLocal();
  const f = { from: q.get('from') > today ? q.get('from') : today, to: q.get('to') >= today ? q.get('to') : addDays(today, 1), agentId: q.get('agentId') || '' };
  const [b, all] = await Promise.all([salesApi('GET', `/orders/confirm?${new URLSearchParams(Object.entries(f).filter(([, x]) => x))}`),
    f.agentId ? salesApi('GET', `/orders/confirm?${new URLSearchParams({ from: f.from, to: f.to })}`) : null]);
  const agents = [...new Map((all ?? b).orders.filter((o) => o.agent_id).map((o) => [o.agent_id, o.agent])).entries()];
  const go = (patch) => setHash('order-confirm', { ...f, ...patch });
  const free = new Map(b.products.map((p) => [p.product_id, p.free]));
  const preset = (to, label) => `<button type="button" class="${f.from === today && f.to === to ? '' : 'ghost'} small" data-to="${to}">${label}</button>`;
  const days = [...new Set(b.orders.map((o) => o.delivery_date))];
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2>Buyurtmalarni tasdiqlash</h2>
        <button id="all" ${b.waiting ? '' : 'disabled'}>Yetadiganlarini tasdiqlash</button></div>
      <p class="muted">Tasdiqlangan buyurtma mahsuloti omborda <b>band</b> bo'ladi: uni kassa, zaxira va boshqa buyurtma ololmaydi. Yuklamaga faqat tasdiqlangan buyurtmalar tushadi.
        Buyurtma faqat to'liq tasdiqlanadi. Yetmasa, miqdorini shu yerda kamaytiring.</p>
      <div class="row">${preset(today, 'Bugun')}${preset(addDays(today, 1), 'Ertagacha')}${preset(addDays(today, 3), '3 kun')}
        <label>Yetkazish: dan<input type="date" id="from" min="${today}" value="${f.from}"></label><label>gacha<input type="date" id="to" min="${today}" value="${f.to}"></label>
        <label>Agent<select id="ag" data-plain><option value="">Hammasi</option>${agents.map(([id, n]) => `<option value="${id}" ${String(id) === f.agentId ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label></div></div>
    <div class="card"><h2>Mahsulotlar bo'yicha</h2><div class="table-wrap"><table><thead><tr><th>Mahsulot</th><th class="num">Tasdiqlangan</th><th class="num">Kutayotganlarga kerak</th><th class="num">Omborda bo'sh</th><th class="num">Yetishmaydi</th></tr></thead>
      <tbody id="tot"></tbody></table></div></div>
    ${days.map((d) => `<div class="card"><h2>${dmy(d)} <span class="muted">(${b.orders.filter((o) => o.delivery_date === d).length})</span></h2><div class="table-wrap"><table>
      <thead><tr><th>Do'kon</th><th>Mahsulotlar</th><th>Holati</th><th></th></tr></thead><tbody>
      ${b.orders.filter((o) => o.delivery_date === d).map((o) => `<tr data-o="${o.id}"><td style="vertical-align:top"><b>${esc(o.shop)}</b><div class="muted">№${o.number} · ${esc(o.agent ?? '—')}</div></td>
        <td><table style="margin:0"><tbody>${o.lines.map((l) => `<tr data-l="${l.product_id}"><td style="border:0">${esc(l.product)} <span class="muted">/${esc(l.unit)}</span><div data-n></div></td>
          <td style="border:0" class="num"><input type="number" min="0" step="any" data-q value="${l.qty}" style="width:90px" aria-label="${esc(o.shop)}: ${esc(l.product)}"></td></tr>`).join('')}</tbody></table></td>
        <td style="vertical-align:top" data-s></td><td style="vertical-align:top"><div class="row" data-b></div></td></tr>`).join('')}
    </tbody></table></div></div>`).join('') || '<div class="card muted">Bu davrda tasdiqlanadigan buyurtma yo\'q</div>'}`;
  const rows = b.orders.map((o) => {
    const tr = $(`tr[data-o="${o.id}"]`, v);
    return { o, tr, lines: o.lines.map((l) => { const r = $(`tr[data-l="${l.product_id}"]`, tr); return { l, inp: $('[data-q]', r), note: $('[data-n]', r) }; }) };
  });
  const num = (i) => Math.max(0, Number(i.value) || 0);
  const r3 = (n) => Math.round(n * 1000) / 1000;
  for (const r of rows) { const d = orderDrafts.get(r.o.id); if (d) for (const x of r.lines) if (d[x.l.product_id] != null) x.inp.value = d[x.l.product_id]; }
  // Yangi (before ICHRT): the agent's alone, the company neither changes nor confirms it
  for (const r of rows) if (r.o.state === 'new') r.lines.forEach((x) => { x.inp.disabled = true; });
  orderDrafts = new Map();
  const redraw = (done) => { orderDrafts = new Map(rows.filter((r) => r.dirty && !done.includes(r)).map((r) => [r.o.id, Object.fromEntries(r.lines.map((x) => [x.l.product_id, x.inp.value]))])); const y = window.scrollY; Promise.resolve(route()).then(() => window.scrollTo(0, y)); };
  const save = (r, confirm) => salesApi('PUT', '/orders', { uuid: r.o.uuid, customerId: r.o.customer_id, deliveryDate: r.o.delivery_date, confirm, lines: r.lines.map((x) => ({ productId: x.l.product_id, qty: num(x.inp) })).filter((x) => x.qty > 0) });
  const recount = () => {
    const left = new Map(free);
    // a confirmed order changed here gives back or takes the difference first
    for (const r of rows) if (r.o.confirmed) for (const x of r.lines) left.set(x.l.product_id, r3(left.get(x.l.product_id) - (num(x.inp) - x.l.qty)));
    const open = new Map(left); // what one waiting order may take when it is confirmed out of turn
    const tot = new Map(b.products.map((p) => [p.product_id, { conf: 0, wait: 0 }]));
    for (const r of rows) {
      r.dirty = r.lines.some((x) => Math.abs(num(x.inp) - x.l.qty) > 0.0005);
      r.empty = r.lines.every((x) => num(x.inp) <= 0);
      r.short = false;
      r.fits = r.lines.every((x) => num(x.inp) <= open.get(x.l.product_id) + 0.0005);
      for (const x of r.lines) {
        const qty = num(x.inp); const pid = x.l.product_id;
        const max = r.o.confirmed ? r3(qty + left.get(pid)) : Math.max(0, left.get(pid));
        x.max = Math.max(0, max);
        const lack = r3(qty - max);
        tot.get(pid)[r.o.confirmed ? 'conf' : 'wait'] += qty;
        if (lack > 0.0005) r.short = true;
        x.inp.style.borderColor = lack > 0.0005 ? 'var(--err)' : '';
        x.note.innerHTML = lack > 0.0005 ? `<span class="err"><b>${fmtNum(lack, 3)} yetmaydi</b> (bor ${fmtNum(x.max, 3)})</span>` : Math.abs(qty - x.l.qty) > 0.0005 ? `<span class="muted">buyurtma ${fmtNum(x.l.qty, 3)} edi</span>` : '';
      }
      if (!r.o.confirmed && !r.short) for (const x of r.lines) left.set(x.l.product_id, r3(left.get(x.l.product_id) - num(x.inp)));
    }
    for (const r of rows) {
      $('[data-s]', r.tr).innerHTML = r.o.state === 'new' ? `<span class="badge">Yangi</span><div class="muted">${esc(r.o.lock_at ?? '')} gacha agentniki</div>` : r.o.confirmed ? `<span class="badge sent">Tasdiqlangan</span><div class="muted">${esc((r.o.confirmed_by ?? '').replace(/^user:/, ''))}</div>`
        : r.short ? `<span class="badge error">Yetmaydi</span>${r.fits ? '<div class="muted">oldingi do\'konlardan keyin</div>' : ''}` : '<span class="badge pending">Kutishda</span>';
      const key = `${r.o.confirmed}${r.short}${r.fits}${r.dirty}${r.empty}`;
      if (r.key === key) continue; // keep the buttons as they are while typing
      r.key = key;
      const bt = (k, t, cls = '', off = false) => `<button type="button" class="small ${cls}" data-do="${k}" ${off ? 'disabled' : ''}>${t}</button>`;
      $('[data-b]', r.tr).innerHTML = r.o.state === 'new' ? '' : r.o.confirmed
        ? `${r.dirty ? bt('save', 'Saqlash', '', r.short || r.empty) : ''}${bt('un', 'Tasdiqni olish', 'ghost')}`
        : `${bt('ok', r.dirty ? 'Saqlab tasdiqlash' : 'Tasdiqlash', r.short ? 'ghost' : '', !r.fits || r.empty)}${r.short ? bt('fit', "Borini qo'yish", 'ghost') : ''}${r.dirty ? bt('save', 'Faqat saqlash', 'ghost', r.empty) : ''}`;
    }
    $('#tot', v).innerHTML = b.products.map((p) => {
      const t = tot.get(p.product_id); const bosh = r3(Math.max(0, free.get(p.product_id) - (t.conf - p.confirmed))); const miss = r3(Math.max(0, t.wait - bosh));
      return `<tr><td>${esc(p.product)}</td><td class="num">${fmtNum(t.conf, 3)}</td><td class="num">${fmtNum(t.wait, 3)}</td><td class="num">${fmtNum(bosh, 3)}</td>
        <td class="num">${miss > 0 ? `<b class="err">${fmtNum(miss, 3)} ${esc(p.unit)}</b>` : '<span class="muted">yetadi</span>'}</td></tr>`;
    }).join('') || '<tr><td colspan="5" class="muted">Yo\'q</td></tr>';
    const fit = rows.filter((r) => r.o.state !== 'new' && !r.o.confirmed && !r.short && !r.empty).length;
    $('#all', v).textContent = fit ? `Yetadiganlarini tasdiqlash (${fit})` : 'Yetadiganlarini tasdiqlash';
    $('#all', v).disabled = !fit;
  };
  recount();
  $('#from', v).onchange = (e) => go({ from: e.target.value });
  $('#to', v).onchange = (e) => go({ to: e.target.value });
  $('#ag', v).onchange = (e) => go({ agentId: e.target.value });
  $$('[data-to]', v).forEach((x) => { x.onclick = () => go({ from: today, to: x.dataset.to }); });
  for (const r of rows) {
    r.lines.forEach((x) => { x.inp.oninput = recount; });
    r.tr.onclick = act(async (e) => {
      const k = e.target.closest('[data-do]')?.dataset.do;
      if (!k) return;
      if (k === 'fit') { r.lines.forEach((x) => { if (num(x.inp) > x.max) x.inp.value = x.max; }); recount(); return; }
      if (k === 'un') await salesApi('POST', `/orders/${r.o.id}/unconfirm`, {});
      else if (k === 'ok' && !r.dirty) {
        const res = await salesApi('POST', '/orders/confirm', { ids: [r.o.id] });
        if (res.short.length) throw new Error(`Yetmaydi: ${res.short[0].lines.map((l) => `${l.product} (bo'sh ${l.free})`).join(', ')}`);
      } else await save(r, k === 'ok');
      flash({ un: 'Tasdiq olindi, mahsulot bo\'shadi', ok: `${r.o.shop}: tasdiqlandi`, save: 'Saqlandi' }[k]);
      redraw([r]);
    });
  }
  $('#all', v).onclick = act(async () => {
    const fit = rows.filter((r) => r.o.state !== 'new' && !r.o.confirmed && !r.short && !r.empty);
    const left = rows.filter((r) => r.o.state !== 'new' && !r.o.confirmed).length - fit.length;
    if (!confirm(`${fit.length} ta buyurtma tasdiqlansinmi?${left ? ` ${left} tasi yetmagani uchun kutishda qoladi.` : ''}`)) return;
    let done = 0; const bad = [];
    for (const r of fit) {
      try {
        if (r.dirty) { await save(r, true); done += 1; } else { const res = await salesApi('POST', '/orders/confirm', { ids: [r.o.id] }); done += res.confirmed.length; bad.push(...res.short.map((s) => s.shop)); }
      } catch (e) { bad.push(`${r.o.shop}: ${e.message}`); }
    }
    flash(`${done} ta buyurtma tasdiqlandi${bad.length ? `. Qolmadi: ${bad.join('; ')}` : ''}`, bad.length ? 'err' : undefined);
    redraw(fit);
  });
};

// ------------------------------------------------------------------ Agent: the history of actions
const ACT_KIND = { visit: 'Tashrif', sale: 'Sotuv', return: 'Qaytarish', payment: "To'lov", order: 'Buyurtma' };
views['agent-history'] = async (v) => {
  const q = hashParams();
  const today = todayLocal();
  const f = { from: q.get('from') || today, to: q.get('to') || today, agentId: q.get('agentId') || '', customerId: q.get('customerId') || '', kind: q.get('kind') || '' };
  const [rows, agents, sh] = await Promise.all([salesApi('GET', `/actions?${new URLSearchParams(Object.entries(f).filter(([k, x]) => x && k !== 'kind'))}`), salesApi('GET', '/agents'), salesApi('GET', '/shops')]);
  const list = rows.filter((r) => !f.kind || r.kind === f.kind || (r.docs ?? []).some((d) => d.kind === f.kind));
  const go = (patch) => setHash('agent-history', { ...f, ...patch });
  const manage = can('sales.manage');
  const name = new Map(agents.map((a) => [a.id, a.name]));
  const lines = (d) => (d.kind === 'payment' ? [['cash', 'naqd'], ['card', 'karta'], ['bank', "o'tkazma"]].filter(([k]) => d.payment[k]).map(([k, t]) => `${t} ${fmtMoney(d.payment[k])}`).join(', ') + (d.note ? `<div class="muted">Izoh: ${esc(d.note)}</div>` : '')
    : (d.lines ?? []).map((l) => `${esc(l.product)} <b>${fmtNum(l.qty, 3)}</b>`).join(', '));
  const btn = (path, label, block) => (manage ? (block ? `<span class="muted" title="${esc(block)}">—</span>` : `<button type="button" class="ghost small" data-cancel="${path}" data-label="${esc(label)}">Bekor qilish</button>`) : '');
  const row = (r) => {
    const off = r.status === 'cancelled';
    const where = r.kind === 'order' ? '' : r.kind === 'visit' ? 'marshrut' : 'oddiy';
    const main = `<tr ${off ? 'class="muted"' : ''}><td>${fmtDate(r.at)}</td><td><b>${ACT_KIND[r.kind]}</b>${where ? ` <span class="muted">${where}</span>` : ''}${off ? ' <span class="badge error">bekor</span>' : r.status === 'skipped' ? ' <span class="badge pending">bo\'lmadi</span>' : r.kind === 'visit' && !(r.docs ?? []).some((d) => d.kind === 'sale') ? ' <span class="badge pending">sotuvsiz</span>' : r.kind === 'order' && r.confirmed && r.status === 'new' ? ' <span class="badge sent">tasdiqlangan</span>' : ''}</td>
      <td>${esc(r.shop ?? '')}</td><td>${esc(r.agent ?? name.get(r.agent_id) ?? '')}</td>
      <td>${r.kind === 'visit' ? (r.status === 'skipped' ? esc(r.skip_reason ?? '') : '') : r.kind === 'order' ? `${dmy(r.day)} ga: ${lines(r)}` : lines(r)}${r.cancel_reason && off ? `<div class="err">${esc(r.cancel_reason)}</div>` : ''}</td>
      <td class="num">${r.kind === 'visit' || r.kind === 'order' ? '' : fmtMoney(r.sum)}</td>
      <td>${btn(r.kind === 'visit' ? `/visits/${r.id}/cancel` : r.kind === 'order' ? `/orders/${r.id}/cancel` : `/actions/${r.id}/cancel`, `${ACT_KIND[r.kind]} — ${r.shop}`, r.block)}</td></tr>`;
    return main + (r.docs ?? []).map((d) => `<tr><td></td><td style="padding-left:22px">↳ ${ACT_KIND[d.kind]}</td><td></td><td></td><td>${lines(d)}</td><td class="num">${fmtMoney(d.sum)}</td>
      <td>${btn(`/actions/${d.id}/cancel`, `${ACT_KIND[d.kind]} — ${r.shop}`, d.block)}</td></tr>`).join('');
  };
  v.innerHTML = `<div class="card"><h2>Amallar tarixi <span class="muted">(${list.length})</span></h2>
      <p class="muted">Agentlarning do'konlardagi amallari. Bekor qilinganda mahsulot agent mashinasiga, pul uning kassasidan qaytadi. Omborga yoki kassaga topshirilgani o'sha yerdan olinadi.</p>
      <div class="row"><label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label>
        <label>Agent<select id="ag"><option value="">Hammasi</option>${agents.map((a) => `<option value="${a.id}" ${String(a.id) === f.agentId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
        <label>Do'kon<select id="sh"><option value="">Hammasi</option>${sh.shops.map((x) => `<option value="${x.id}" ${String(x.id) === f.customerId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
        <label>Amal<select id="kd" data-plain><option value="">Hammasi</option>${Object.entries(ACT_KIND).map(([k, t]) => `<option value="${k}" ${k === f.kind ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div></div>
    <div class="card table-wrap"><table><thead><tr><th>Vaqti</th><th>Amal</th><th>Do'kon</th><th>Agent</th><th>Tafsilot</th><th class="num">Summa</th><th></th></tr></thead><tbody>
      ${list.map(row).join('') || '<tr><td colspan="7" class="muted">Bu davrda amal yo\'q</td></tr>'}</tbody></table></div>`;
  for (const [id, k] of [['from', 'from'], ['to', 'to'], ['ag', 'agentId'], ['sh', 'customerId'], ['kd', 'kind']]) $(`#${id}`, v).onchange = (e) => go({ [k]: e.target.value });
  $$('[data-cancel]', v).forEach((b) => { b.onclick = () => openForm({ title: `${b.dataset.label}: bekor qilish`, danger: true, submit: 'Bekor qilish',
    fields: [{ name: 'reason', label: 'Sababi', required: true }], onSubmit: async (d) => { await salesApi('POST', b.dataset.cancel, { reason: d.reason }); flash('Bekor qilindi'); } }); });
};

// ------------------------------------------------------------------ Agent: shops not visited for days
views.unvisited = async (v) => {
  const q = hashParams();
  const f = { days: q.get('days') || '3', agentId: q.get('agentId') || '' };
  const [r, agents] = await Promise.all([salesApi('GET', `/reports/unvisited?${new URLSearchParams(Object.entries(f).filter(([, x]) => x))}`), can('sales.view') || can('sales.manage') ? salesApi('GET', '/agents') : []]);
  const go = (patch) => setHash('unvisited', { ...f, ...patch });
  v.innerHTML = `<div class="card"><h2>Borilmagan do'konlar <span class="${r.rows.length ? 'err' : 'muted'}">(${r.rows.length})</span></h2>
      <p class="muted">Oxirgi yakunlangan tashrifdan (hali borilmagan bo'lsa, qo'shilgan kunidan) beri tanlangan kun yoki undan ko'p o'tgan do'konlar. Marshrutdan tashqari sotuv tashrif hisoblanmaydi.</p>
      <div class="row">${['3', '5', '7'].map((d) => `<button type="button" class="${d === f.days ? '' : 'ghost'} small" data-d="${d}">${d} kun</button>`).join('')}
        <label>Boshqa kun<input type="number" id="d" min="1" max="365" value="${esc(f.days)}" style="width:80px"></label>
        <label>Agent<select id="ag"><option value="">Hammasi</option>${agents.map((a) => `<option value="${a.id}" ${String(a.id) === f.agentId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label></div></div>
    <div class="card table-wrap"><table><thead><tr><th>Do'kon</th><th>Agent</th><th>Oxirgi tashrif</th><th class="num">Necha kun</th><th>Keyingi buyurtma</th><th class="num">Qarzi</th></tr></thead><tbody>
      ${r.rows.map((x) => `<tr><td><b>${esc(x.shop)}</b><div class="muted">${esc([x.region, x.phone].filter(Boolean).join(', '))}</div></td><td>${esc(x.agent ?? '')}</td>
        <td>${x.last_visit ? dmy(x.last_visit) : '<span class="warn">hali borilmagan</span>'}</td><td class="num">${x.last_visit ? `<b class="err">${x.days}</b>` : `<span class="muted">qo'shilganiga ${x.days}</span>`}</td>
        <td>${x.next_order ? `${dmy(x.next_order)}${x.next_order < r.today ? ' <span class="badge error">o\'tib ketgan</span>' : ''}` : '<span class="err">yo\'q</span>'}</td><td class="num">${fmtMoney(x.balance)}</td></tr>`).join('')
        || `<tr><td colspan="6" class="muted">Hamma do'konga ${r.days} kun ichida borilgan</td></tr>`}</tbody></table></div>`;
  $$('[data-d]', v).forEach((b) => { b.onclick = () => go({ days: b.dataset.d }); });
  $('#d', v).onchange = (e) => go({ days: e.target.value });
  $('#ag', v).onchange = (e) => go({ agentId: e.target.value });
};

// ------------------------------------------------------------------ Agent: per-agent rules
const RULE_GROUPS = [['Marshrutdan tashqari amallar', ['sale', 'return', 'order', 'payment']], ['Buyurtma', ['order_date', 'order_early', 'order_edit', 'order_cancel', 'suggest_min', 'suggest_max']],
  ['Pul', ['expense', 'profit_take']],
  ['Bekor qilish (mahsulot omborga qaytarilguncha)', ['visit_cancel', 'sale_cancel', 'return_cancel', 'payment_cancel']],
  ["Do'konlar", ['shop_add', 'shop_phone', 'shop_place', 'shop_lock', 'shop_price']]];
views['agent-perms'] = async (v) => {
  const [rows, rules] = await Promise.all([salesApi('GET', '/agent-settings'), salesApi('GET', '/agent-rules')]);
  const edit = can('sales.manage');
  const label = Object.fromEntries(rules.map((r) => [r.key, r.label]));
  const chk = (attr, on, text) => `<label style="display:flex;flex-direction:row;align-items:center;gap:10px;color:var(--text);font-size:15px"><input type="checkbox" ${attr} ${on ? 'checked' : ''} ${edit ? '' : 'disabled'} style="width:20px;height:20px;flex:none"> ${esc(text)}</label>`;
  v.innerHTML = `<div class="card"><h2>Agent ruxsatlari</h2>
    <p class="muted">Agent ilovasida kim nima qila oladi. Har agentga alohida. Xodimlar ruxsatlari bilan bog'liq emas
      (ular <a href="#staff">Boshqaruv → Xodimlar</a> sahifasida).</p></div>
    ${rows.map((a) => `<div class="card" data-id="${a.id}"><div class="row" style="justify-content:space-between"><h2 style="margin:0">${esc(a.name)}</h2>
        <span class="muted">${a.updated_by ? `${esc(a.updated_by.replace(/^user:/, ''))} · ${fmtDate(a.updated_at)}` : 'standart holatda'}</span></div>
      <div class="grid2" style="margin-top:10px">${RULE_GROUPS.map(([t, ks]) => `<div><h3>${t}</h3><div style="display:grid;gap:10px">${ks.map((k) => chk(`data-p="${k}"`, a.perms[k], label[k] ?? k)).join('')}</div></div>`).join('')}
        <div><h3>Limitlar</h3><div style="display:grid;gap:10px">${chk('data-f="limit"', !a.return_limit_off, "Tashrifda qaytarish limiti: oxirgi tashrifda sotilganidan ko'p emas")}
          <label>Qarz limiti, so'm (oshsa, faqat adminga ogohlantirish)<input type="number" min="0" step="any" data-f="credit" value="${a.credit_limit ?? ''}" placeholder="cheklanmagan" ${edit ? '' : 'disabled'}></label></div></div></div>
      ${edit ? '<div class="row" style="margin-top:12px"><button data-save disabled>Saqlash</button></div>' : ''}</div>`).join('') || '<div class="card muted">Agent yo\'q</div>'}`;
  $$('[data-id]', v).forEach((c) => {
    const b = $('[data-save]', c);
    if (!b) return;
    c.oninput = () => { b.disabled = false; };
    b.onclick = act(async () => {
      await salesApi('PUT', `/agent-settings/${c.dataset.id}`, { returnLimitOff: !$('[data-f=limit]', c).checked, creditLimit: $('[data-f=credit]', c).value,
        perms: Object.fromEntries($$('[data-p]', c).map((i) => [i.dataset.p, i.checked])) });
      b.disabled = true;
      flash('Saqlandi');
    });
  });
};

// Agent → Push xabarlar (2026-12-22): every kind with its reason, words, hour and on / off; the
// sound of the notification; the leader's own messages; what went out. All of it reaches the
// phones without a new build of the app.
// the cards of the kinds of messages: the agents' (here) and the supervisors' (admin/sup.js)
const PUSH_VAR = { raqam: 'hujjat raqami', summa: 'summa', turi: 'xarajat turi', dokon: "do'kon nomi", sabab: 'rad etish sababi', qurilma: 'qurilma nomi', N: "do'konlar soni", sana: 'sana', vazifa: 'vazifa matni', muddat: 'muddati', agent: 'agent ismi', javob: 'agentning javobi' };
const pushText = (edit) => (name, val, rows = 2) => `<textarea data-f="${name}" rows="${rows}" style="width:100%;font:inherit;padding:8px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--text)" ${edit ? '' : 'disabled'}>${esc(val ?? '')}</textarea>`;
function pushTypeCards(box, types, edit, ta) {
  box.innerHTML = types.map((t) => `<div class="card" data-k="${t.key}" style="${t.on ? '' : 'opacity:.65'}">
    <div class="row" style="justify-content:space-between;align-items:center"><h3 style="margin:0">${esc(t.name)}</h3>
      <label style="display:flex;flex-direction:row;align-items:center;gap:8px;color:var(--text)"><input type="checkbox" data-f="on" ${t.on ? 'checked' : ''} ${edit ? '' : 'disabled'} style="width:20px;height:20px"> Yoqilgan</label></div>
    <p class="muted" style="margin:6px 0"><b>Qachon:</b> ${esc(t.when)}</p>
    <div class="grid2"><label>Sarlavha<input data-f="title" value="${esc(t.title)}" maxlength="80" ${edit ? '' : 'disabled'}></label>
      ${t.at ? `<label>Soat<input data-f="at" type="time" value="${esc(t.at)}" ${edit ? '' : 'disabled'}></label>` : t.minutes ? `<label>Necha daqiqadan keyin<input data-f="minutes" type="number" min="5" max="1440" value="${t.minutes}" ${edit ? '' : 'disabled'}></label>` : '<div></div>'}</div>
    <label style="margin-top:8px">Matn${ta('text', t.text)}</label>
    ${t.vars.length ? `<p class="muted" style="margin:4px 0">Matnga qo'yish mumkin: ${t.vars.map((x) => `<code>{${x}}</code>`).join(' ')} — o'rniga ${t.vars.map((x) => PUSH_VAR[x] ?? x).join(', ')} yoziladi.</p>` : ''}
    ${edit ? `<div class="row" style="margin-top:8px"><button class="small" data-save disabled>Saqlash</button>${t.title !== t.def.title || t.text !== t.def.text || t.at !== t.def.at || t.minutes !== t.def.minutes ? '<button class="ghost small" data-reset>Standart matnga qaytarish</button>' : ''}</div>` : ''}</div>`).join('');
  $$('[data-k]', box).forEach((c) => {
    const key = c.dataset.k; const b = $('[data-save]', c);
    const val = (f) => $(`[data-f="${f}"]`, c);
    $('[data-f=on]', c).onchange = act(async (e) => { await salesApi('PUT', `/push/types/${key}`, { on: e.target.checked }); flash(e.target.checked ? 'Yoqildi' : "O'chirildi"); route(); });
    if (!b) return;
    c.oninput = (e) => { if (e.target.dataset.f !== 'on') b.disabled = false; };
    b.onclick = act(async () => {
      await salesApi('PUT', `/push/types/${key}`, { title: val('title').value, text: val('text').value, ...(val('at') ? { at: val('at').value } : {}), ...(val('minutes') ? { minutes: val('minutes').value } : {}) });
      flash('Saqlandi'); route();
    });
    const rs = $('[data-reset]', c);
    if (rs) rs.onclick = act(async () => { if (!confirm("Standart matn va soatga qaytarilsinmi?")) return; await salesApi('PUT', `/push/types/${key}`, { reset: true }); flash('Standartga qaytdi'); route(); });
  });
}
views['agent-push'] = async (v) => {
  const q = hashParams(); const tab = q.get('tab') || 'types';
  const r = await salesApi('GET', '/push');
  const edit = can('sales.manage');
  const tabs = [['types', 'Xabar turlari'], ['send', "E'lon yuborish"], ['sound', 'Tovush'], ['log', 'Yuborilganlar']];
  const ta = pushText(edit);
  v.innerHTML = `<div class="card"><h2>Push xabarlar</h2>
      <p class="muted">Agent ilovasiga keladigan xabarlar. Har biri telefonga bildirishnoma bo'lib keladi, agent ilovani ochganda avval qalqib chiqadi va Asosiy ekrandagi
        qo'ng'iroqchada saqlanadi ("Hammasini o'qidim" bosilsa tozalanadi). Matn, soat, yoqish / o'chirish, tovush va e'lonlar ilovani qayta o'rnatmasdan ishlaydi.</p>
      <p>${r.fcm.on ? `<span class="ok">● Firebase ulangan</span> <span class="muted">(${esc(r.fcm.project)}): xabar ilova yopiq bo'lsa ham darhol keladi.</span>`
    : `<span class="warn">● Firebase ulanmagan</span> <span class="muted">— xabar ilova ochiq bo'lsa 30 soniyada, yopiq bo'lsa telefon o'zi tekshirganda (taxminan 15 daqiqada bir) keladi.</span>`}</p>
      <div class="row">${tabs.map(([k, t]) => `<button class="${k === tab ? '' : 'ghost'} small" data-tab="${k}">${t}</button>`).join('')}</div></div><div id="pb"></div>`;
  $$('[data-tab]', v).forEach((b) => { b.onclick = () => setHash('agent-push', { tab: b.dataset.tab }); });
  const box = $('#pb', v);
  if (tab === 'types') {
    pushTypeCards(box, r.types.filter((t) => !t.to), edit, ta);
  }
  if (tab === 'send') {
    box.innerHTML = `${edit ? `<div class="card"><h2>Yangi e'lon</h2>
      <div class="grid2"><label>Sarlavha<input id="bT" maxlength="80" placeholder="Masalan: E'lon"></label>
        <label>Kimga<select id="bTo"><option value="all">Barcha agentlarga</option><option value="some">Tanlangan agentlarga</option><option value="sup">Barcha supervayzerlarga</option></select></label></div>
      <div id="bAg" class="checks" style="display:none;margin-top:8px">${r.agents.map((a) => `<label><input type="checkbox" value="${a.id}"> ${esc(a.name)}</label>`).join('') || '<span class="muted">Agent yo\'q</span>'}</div>
      <label style="margin-top:8px">Matn${ta('bx', '', 3).replace('data-f="bx"', 'id="bX"')}</label>
      <div class="grid2" style="margin-top:8px"><label>Qachon<select id="bW"><option value="now">Hozir</option><option value="at">Belgilangan vaqtda (bir marta)</option><option value="daily">Har kuni belgilangan soatda</option></select></label>
        <label id="bWhen" style="display:none">Vaqt<input id="bAt" type="datetime-local"></label><label id="bHour" style="display:none">Soat<input id="bH" type="time" value="09:00"></label></div>
      <div class="row" style="margin-top:10px"><button id="bGo">Yuborish</button></div></div>` : ''}
      <div class="card"><h2>E'lonlar</h2><div class="table-wrap"><table><thead><tr><th>Sarlavha va matn</th><th>Kimga</th><th>Qachon</th><th class="num">Yuborildi</th><th></th></tr></thead><tbody>
      ${r.broadcasts.map((b) => `<tr class="${b.active ? '' : 'muted'}"><td><b>${esc(b.title)}</b><div>${esc(b.text)}</div><div class="muted">${esc((b.created_by ?? '').replace(/^user:/, ''))} · ${fmtDate(b.created_at)}</div></td>
        <td>${b.supervisors ? 'Barcha supervayzerlar' : b.agents ? esc(b.agents.map((id) => r.agents.find((a) => a.id === id)?.name ?? `#${id}`).join(', ')) : 'Barcha agentlar'}</td>
        <td>${b.repeat === 'daily' ? `Har kuni ${esc(b.at)}` : b.send_at ? fmtDate(b.send_at) : 'Darhol'}${b.active ? '' : ' (to\'xtatilgan)'}</td><td class="num">${b.sent}${b.sent_at ? `<div class="muted">${fmtDate(b.sent_at)}</div>` : ''}</td>
        <td>${edit && b.active && (b.repeat === 'daily' || !b.sent_at) ? `<button class="ghost small" data-stop="${b.id}">To'xtatish</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">E\'lon yo\'q</td></tr>'}</tbody></table></div></div>`;
    if (edit) {
      $('#bTo', box).onchange = (e) => { $('#bAg', box).style.display = e.target.value === 'some' ? '' : 'none'; };
      $('#bW', box).onchange = (e) => { $('#bWhen', box).style.display = e.target.value === 'at' ? '' : 'none'; $('#bHour', box).style.display = e.target.value === 'daily' ? '' : 'none'; };
      $('#bGo', box).onclick = act(async () => {
        const w = $('#bW', box).value; const some = $('#bTo', box).value === 'some';
        const agents = some ? $$('#bAg input:checked', box).map((x) => Number(x.value)) : null;
        if (some && !agents.length) { flash('Agentlarni tanlang', 'err'); return; }
        const sup = $('#bTo', box).value === 'sup';
        const body = { title: $('#bT', box).value, text: $('#bX', box).value, agents, to: sup ? 'supervisor' : undefined, repeat: w === 'daily' ? 'daily' : 'once', at: $('#bH', box).value,
          sendAt: w === 'at' && $('#bAt', box).value ? new Date($('#bAt', box).value).toISOString() : null };
        if (w === 'at' && !body.sendAt) { flash('Vaqtni tanlang', 'err'); return; }
        const b = await salesApi('POST', '/push/broadcasts', body);
        flash(w === 'now' ? `Yuborildi: ${b.sent} ta ${sup ? 'supervayzerga' : 'agentga'}` : 'Saqlandi — belgilangan vaqtda yuboriladi'); route();
      });
      $$('[data-stop]', box).forEach((b) => { b.onclick = act(async () => { await salesApi('POST', `/push/broadcasts/${b.dataset.stop}/stop`); flash("To'xtatildi"); route(); }); });
    }
  }
  if (tab === 'sound') {
    // one general sound and an own one for any kind; a kind with none plays the general one
    const own = Object.fromEntries((r.sounds ?? []).map((s) => [s.type, s]));
    const kinds = [['', 'Umumiy tovush', "O'z tovushi yuklanmagan barcha xabarlar uchun"], ...r.types.map((t) => [t.key, t.to ? `Supervayzer: ${t.name}` : t.name, t.when]), ['news', "E'lonlar", "Panel orqali yuborilgan e'lonlar"]];
    const row = ([k, name, when]) => {
      const s = own[k];
      return `<tr data-t="${k}"><td><b>${esc(name)}</b><div class="muted">${esc(when)}</div></td>
        <td>${s ? `${esc(s.name ?? 'tovush.mp3')} <span class="muted">(${fmtNum(Math.round(s.size / 1024))} KB)</span>` : `<span class="muted">${k ? (own[''] ? 'Umumiy tovush' : 'Telefonning odatiy tovushi') : 'Telefonning odatiy tovushi'}</span>`}</td>
        <td class="row">${s ? '<button class="ghost small" data-play>▶ Eshitish</button>' : ''}
          ${edit ? `<label class="ghost small btnlike" style="cursor:pointer">${s ? 'Almashtirish' : 'Yuklash'}<input type="file" accept="audio/mpeg,.mp3" data-up hidden></label>${s ? '<button class="ghost small" data-del>O\'chirish</button>' : ''}` : ''}</td></tr>`;
    };
    box.innerHTML = `<div class="card"><h2>Bildirishnoma tovushlari</h2>
      <p class="muted">Har bir xabar turiga alohida tovush qo'yish mumkin (kompyuterdan mp3, 1 MB gacha, bir necha soniyalik). O'z tovushi yo'q turlar umumiy tovushni chaladi,
        umumiy tovush ham bo'lmasa telefonning odatiy tovushi. Yangi tovush agent ilovasiga o'zi yuklanadi (ilova ochilganda yoki sinxronlashda). Faqat Yaya Agent 1.0.4 va keyingi versiyalarda
        har turning o'z tovushi ishlaydi; eski ilova faqat umumiy tovushni chaladi.</p>
      <audio id="sPlay" style="display:none"></audio>
      <div class="table-wrap"><table><thead><tr><th>Xabar turi</th><th>Tovush</th><th></th></tr></thead><tbody>${kinds.map(row).join('')}</tbody></table></div></div>`;
    const player = $('#sPlay', box);
    $$('[data-t]', box).forEach((tr) => {
      const type = tr.dataset.t; const q = type ? `?type=${encodeURIComponent(type)}` : '';
      const p = $('[data-play]', tr);
      if (p) p.onclick = act(async () => {
        const res = await fetch(`/api/erp/sales/push/sound${q}`, { headers: { authorization: `Bearer ${token}` } });
        if (!res.ok) { flash("Tovushni ochib bo'lmadi", 'err'); return; }
        player.src = URL.createObjectURL(await res.blob()); await player.play();
      });
      const up = $('[data-up]', tr);
      if (up) up.onchange = act(async (e) => {
        const f = e.target.files[0]; if (!f) return;
        if (f.size > 1024 * 1024) { flash('Fayl 1 MB dan katta', 'err'); return; }
        await salesApi('PUT', '/push/sound', { file: await fileToBase64(f), name: f.name, type });
        flash('Tovush saqlandi'); route();
      });
      const d = $('[data-del]', tr);
      if (d) d.onclick = act(async () => { if (!confirm("Bu tovush o'chirilsinmi?")) return; await salesApi('DELETE', `/push/sound${q}`); flash("Tovush o'chirildi"); route(); });
    });
  }
  if (tab === 'log') {
    const agentId = q.get('agentId') || '';
    const rows = await salesApi('GET', `/push/log${agentId ? `?agentId=${agentId}` : ''}`);
    const kind = Object.fromEntries(r.types.map((t) => [t.key, t.name]));
    box.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Yuborilganlar</h2>
      <label>Agent<select id="lA"><option value="">Hammasi</option>${r.agents.map((a) => `<option value="${a.id}" ${String(a.id) === agentId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label></div>
      <div class="table-wrap"><table><thead><tr><th>Vaqt</th><th>Agent</th><th>Turi</th><th>Xabar</th><th>Holati</th></tr></thead><tbody>
      ${rows.map((x) => `<tr><td>${fmtDate(x.at)}</td><td>${esc(x.agent ?? '')}</td><td>${esc(x.type === 'news' ? "E'lon" : kind[x.type] ?? x.type)}</td><td><b>${esc(x.title)}</b><div>${esc(x.text)}</div></td>
        <td>${x.read_at ? `<span class="ok">O'qildi</span> <span class="muted">${fmtDate(x.read_at)}</span>` : '<span class="warn">O\'qilmagan</span>'}${x.fcm_at ? '<div class="muted">Firebase orqali</div>' : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Hali xabar yo\'q</td></tr>'}</tbody></table></div></div>`;
    $('#lA', box).onchange = (e) => setHash('agent-push', { tab: 'log', agentId: e.target.value });
  }
};

// Agent → Ilova yangilanishlari (Avto yangilanish, 2026-12-22): the Yaya Agent JS this deploy sends to
// the phones, which agent runs what, the new APK when one is needed, stop / back to the APK's own JS.
views['agent-updates'] = async (v) => {
  const r = await salesApi('GET', '/app-updates'); const edit = can('sales.manage');
  const ST = { new: ['ok', 'Eng yangi'], wait: ['warn', 'Keyingi ochilishda yangilanadi'], apk: ['warn', 'Yangi APK kerak'], old: ['muted', 'Avto yangilanishsiz eski APK (1.0.3 yoki oldingi)'], web: ['muted', 'Brauzer'] };
  const MODE = { on: ['ok', 'Yangilanishlar yuborilmoqda'], off: ['warn', "To'xtatilgan: telefonlar borini ishlatadi"], embedded: ['err', 'Hamma telefonlar APK ichidagi asl versiyaga qaytarilgan'] };
  const btn = (m, cls, label) => (r.mode !== m ? `<button class="${cls}" data-mode="${m}">${label}</button>` : '');
  v.innerHTML = `<div class="card"><h2>Ilova yangilanishlari (Yaya Agent)</h2>
      <p class="muted">Har safar yangilanish serverga chiqqanda agent ilovasining yangi versiyasi shu yerdan tarqatiladi: telefon ilova ochilganda uni orqa fonda yuklab oladi va
        keyingi ochilishda (yoki Asosiy ekrandagi "Qo'llash" bosilganda) yangisi ishlaydi. APK ichidagi yangi qism (masalan, yangi ruxsat yoki modul) kerak bo'lsa,
        eski telefonlarga yangilanish bormaydi: ularga "Ilovaning yangi versiyasi bor" havolasi chiqadi.</p>
      <p><b>Holat:</b> <span class="${MODE[r.mode][0]}">● ${MODE[r.mode][1]}</span></p>
      ${r.ota ? `<p><b>Hozirgi versiya:</b> ${esc(r.ota.version ?? '')} · ${fmtDate(r.ota.createdAt)} · ${fmtNum(Math.round(r.ota.size / 1024))} KB <span class="muted">(runtime ${esc(r.ota.runtime)})</span></p>`
    : `<p class="warn">Bu serverda yangilanish paketi yo'q (mahalliy ishga tushirilgan yoki build xato bergan).</p>`}
      <p><b>APK:</b> ${r.apk?.url ? `<a href="${esc(r.apk.url)}">Yaya Agent ${esc(r.apk.version ?? '')} — yuklab olish</a> <span class="muted">(shu versiyaga mos APK)</span>`
    : `<span class="muted">Shu versiyaga mos APK hali chiqarilmagan (build tugagach o'zi paydo bo'ladi)</span>`}</p>
      <p class="muted">So'nggi 30 kunda yangilanish so'ragan telefonlar: ${r.phones.n}, eng yangisini olganlar: ${r.phones.got}.</p>
      ${edit ? `<div class="row">${btn('on', '', 'Yangilanishlarni yoqish')}${btn('off', 'ghost', "Yangilanishni to'xtatish")}${btn('embedded', 'ghost', 'Asl versiyaga qaytarish')}</div>` : ''}</div>
    <div class="card"><h2>Agentlar</h2><div class="table-wrap"><table><thead><tr><th>Agent</th><th>Ilova</th><th>Holati</th><th>Oxirgi sinxronlash</th></tr></thead><tbody>
      ${r.agents.map((a) => `<tr><td>${esc(a.name)}</td><td>${esc(a.version ?? '')}${!a.update_id && a.seen_at && a.runtime ? ` <span class="muted">(o'rnatilgan holicha)</span>` : ''}</td>
        <td><span class="${ST[a.state][0]}">${ST[a.state][1]}</span></td><td>${a.seen_at ? fmtDate(a.seen_at) : '—'}</td></tr>`).join('') || `<tr><td colspan="4" class="muted">Agent yo'q</td></tr>`}</tbody></table></div></div>
    ${r.crashes.length ? `<div class="card"><h2>Ilova ochilmay qolgan holatlar</h2><p class="muted">Yangilanishdan keyin ilova ishga tushmasa, telefon o'zi oldingi versiyaga qaytadi va xatoni shu yerga yuboradi.</p>
      <div class="table-wrap"><table><thead><tr><th>Vaqt</th><th>Xato</th></tr></thead><tbody>${r.crashes.map((c) => `<tr><td>${fmtDate(c.fatal_at)}</td><td><code style="white-space:pre-wrap">${esc(c.fatal)}</code></td></tr>`).join('')}</tbody></table></div></div>` : ''}`;
  $$('[data-mode]', v).forEach((b) => { b.onclick = act(async () => {
    const m = b.dataset.mode;
    if (m === 'embedded' && !confirm('Hamma agent telefonlari APK ichidagi asl versiyaga qaytadi (keyingi ochilishda). Davom etilsinmi?')) return;
    await salesApi('PUT', '/app-updates/mode', { mode: m }); flash(MODE[m][1]); route();
  }); });
};

views['sales-settings'] = async (v) => {
  const [types, s, regions, pc, woR] = await Promise.all([salesApi('GET', '/shop-types'), salesApi('GET', '/settings'), salesApi('GET', '/regions?all=1'),
    api('GET', '/pos-cashbox', null, '/api/erp/finance').catch(() => null), salesApi('GET', '/wo-reasons').catch(() => [])]);
  const manage = can('sales.manage');
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2>Do'kon turlari</h2>${manage ? '<button id="addT">+ Tur</button>' : ''}</div>
      <p class="muted">Do'konlarni turkumlash uchun (ro'yxatda va hisobotlarda saralash). Narxga ta'sir qilmaydi: do'kon narxi — agentining 2-narxi.</p>
      <div class="table-wrap"><table><thead><tr><th>Turi</th><th class="num">Do'konlar</th><th></th></tr></thead><tbody>
      ${types.map((t) => `<tr ${t.active ? '' : 'class="muted"'}><td><b>${esc(t.name)}</b>${t.active ? '' : ' (nofaol)'}</td><td class="num"><a href="#shops?typeId=${t.id}">${t.shops}</a></td>
        <td class="row">${manage ? `<button class="ghost small" data-tedit="${t.id}">Tahrirlash</button>${t.shops ? '' : `<button class="ghost small" data-tdel="${t.id}">🗑</button>`}` : ''}</td></tr>`).join('')
        || '<tr><td colspan="3" class="muted">Tur yo\'q</td></tr>'}</tbody></table></div></div>
    <div class="card"><div class="row" style="justify-content:space-between"><h2>Hududlar</h2>${manage ? '<button id="addR">+ Hudud</button>' : ''}</div>
      <p class="muted">Do'kon qo'shishda hudud shu ro'yxatdan tanlanadi (shu tartibda). Excel'dan yangi hudud nomi kelsa — ro'yxatga o'zi qo'shiladi.</p>
      <div class="table-wrap"><table><thead><tr><th>Hudud</th><th class="num">Do'konlar</th><th></th></tr></thead><tbody>
      ${regions.map((x, i) => `<tr ${x.active ? '' : 'class="muted"'}><td><b>${esc(x.name)}</b>${x.active ? '' : ' (nofaol)'}</td><td class="num"><a href="#shops?region=${encodeURIComponent(x.name)}">${x.shops}</a></td>
        <td class="row">${manage ? `<button class="ghost small" data-rup="${x.id}" ${i ? '' : 'disabled'}>↑</button><button class="ghost small" data-rdown="${x.id}" ${i < regions.length - 1 ? '' : 'disabled'}>↓</button>
          <button class="ghost small" data-redit="${x.id}">Tahrirlash</button>${x.shops ? '' : `<button class="ghost small" data-rdel="${x.id}">🗑</button>`}` : ''}</td></tr>`).join('')
        || '<tr><td colspan="3" class="muted">Hudud yo\'q</td></tr>'}</tbody></table></div></div>
    <div class="card"><h2>Buyurtma va tashrif sozlamalari</h2>
      <p class="muted">Agent do'konda keyingi tashrif uchun buyurtma oladi. Do'konda bir vaqtda faqat bitta keyingi tashrif sanasi bo'ladi.
        Har tashrifda do'kondagi eski mahsulot to'liq qaytarib olinadi, shuning uchun tashriflar orasi kamida belgilangan kundan qisqa bo'lmaydi.</p>
      <form id="st" class="grid2">${Object.entries(s.fields).filter(([k, d]) => k !== 'box_mode' && !d.hidden).map(([k, d]) => (d.max === 1
        ? `<label style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" name="${k}" ${s.values[k] ? 'checked' : ''} ${manage ? '' : 'disabled'}> ${esc(d.label)}</label>`
        : `<label>${esc(d.label)}<input type="number" name="${k}" min="${d.min}" max="${d.max}" step="1" value="${s.values[k]}" ${manage ? '' : 'disabled'}></label>`)).join('')}
        <p class="muted" style="grid-column:1/-1">Masalan: "Reja yetkazishdan 1 kun oldin" — 3-dekabrga yozilgan buyurtmalar 2-dekabr ishlab chiqarish rejasiga tushadi.
          <b>Buyurtma tavsiyasi</b>: do'konning oxirgi tashriflaridagi o'rtacha sotuvdan oxirgi qaytarish ayriladi. Agentga majburiy qilish: <a href="#agent-perms">Agent ruxsatlari</a>.
          "2 soat oldingacha" — ishlab chiqarish kuni 00:00 dan 2 soat oldin, ya'ni oldingi kun soat 22:00 gacha buyurtmani o'zgartirish mumkin.
</p>
        ${manage ? '<div><button>Saqlash</button></div>' : ''}</form></div>
    <div class="card"><h2>Agent: hisobdan chiqarish sabablari</h2>
      <p class="muted">Yaya Agent ilovasida mahsulot yoki savatni hisobdan chiqarganda agent shu ro'yxatdan sabab tanlaydi. Mahsulotning 1-narxi agentning foydasidan ayriladi, qarzi o'zgarmaydi;
        savat uchun yuqoridagi <b>Savat narxi</b> agentning qarziga qo'shiladi va foydasidan ayriladi. Rahbar tasdig'i kerak emas, bekor qilinsa hammasi qaytadi.</p>
      <label>Har qatorda bitta sabab<textarea id="woR" rows="5" ${manage ? '' : 'disabled'}>${esc(woR.join('\n'))}</textarea></label>
      ${manage ? '<div><button id="woSave">Saqlash</button></div>' : ''}</div>
    <div class="card"><h2>📦 Quti (yashik) turi bilan ishlash</h2>
      <p class="muted">Yoqilsa, mahsulot kartasida <b>Yashikdagi soni</b> kiritilgan mahsulotlarda miqdor <b>yashik + dona</b> bilan kiritiladi:
        Sotuv oynasi (monoblok, telefon), Yuklama va Buyurtmalarda. Masalan yashikda 11 ta bo'lsa: 5 yashik → 55, 5 yashik + 3 → 58. Cheklarda "5 yashik + 3 (58)" yoziladi.
        Hujjatlarga faqat jami miqdor yoziladi. O'chirilsa — hammasi faqat dona bilan, hozirgidek.</p>
      <label style="display:flex;flex-direction:row;align-items:center;gap:10px;font-size:16px;color:var(--text)"><input type="checkbox" id="boxMode" style="width:20px;height:20px;flex:none" ${s.values.box_mode ? 'checked' : ''} ${manage ? '' : 'disabled'}>
        <span><b>Quti turi bilan ishlash</b> — ${s.values.box_mode ? '<span style="color:var(--ok)">yoqilgan</span>' : '<span class="muted">o\'chirilgan</span>'}</span></label></div>
    ${pc ? `<div class="card"><h2>Oddiy savdo kassasi</h2>
      <p class="muted">Sotuvchi / omborchi oddiy savdoda olgan <b>naqd</b> pul shu kassaga tushadi, qaytarishda pul shu kassadan beriladi. Karta va o'tkazma — Asosiy kassaga.</p>
      <div class="row"><label>Kassa<select id="posBox" ${manage ? '' : 'disabled'}>${pc.boxes.map((b) => `<option value="${b.id}" ${b.id === pc.cashboxId ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label></div></div>
    <div class="card"><h2>Kirim va to'lovlar kassasi</h2>
      <p class="muted">Kassa → Kirim / Chiqim, mijozdan pul olish va boshqa to'lov oynalarida birinchi bo'lib shu kassa tanlangan turadi (xodim o'zgartirishi mumkin). Oddiy savdo to'lovlari yuqoridagi kassaga tushadi.</p>
      <div class="row"><label>Kassa<select id="defBox" ${manage ? '' : 'disabled'}>${pc.boxes.map((b) => `<option value="${b.id}" ${b.id === pc.defaultId ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label></div></div>` : ''}
    <div class="card" id="posView"></div>
    <div class="card" id="rcpt"></div>`;
  posViewCard($('#posView', v), manage);
  receiptCard($('#rcpt', v), manage);
  $('#woSave', v)?.addEventListener('click', act(async () => { await salesApi('PUT', '/wo-reasons', { list: $('#woR', v).value.split('\n') }); flash('Sabablar saqlandi'); route(); }));
  $('#boxMode', v)?.addEventListener('change', act(async (e) => { await salesApi('PUT', '/settings', { box_mode: Number(e.target.checked) }); flash(e.target.checked ? 'Quti turi bilan ishlash yoqildi' : "Quti turi bilan ishlash o'chirildi"); route(); }));
  $('#posBox', v)?.addEventListener('change', act(async (e) => { await api('PUT', '/pos-cashbox', { cashboxId: Number(e.target.value) }, '/api/erp/finance'); flash('Oddiy savdo kassasi saqlandi'); }));
  $('#defBox', v)?.addEventListener('change', act(async (e) => { await api('PUT', '/default-cashbox', { cashboxId: Number(e.target.value) }, '/api/erp/finance'); flash("Kirim va to'lovlar kassasi saqlandi"); }));
  if (!manage) return;
  const tform = (t = {}) => [{ name: 'name', label: 'Nomi', value: t.name, required: true }, ...(t.id ? [{ name: 'active', label: 'Faol', type: 'checkbox', value: t.active }] : [])];
  $('#addT', v).onclick = () => openForm({ title: "Yangi do'kon turi", fields: tform(), onSubmit: (d) => salesApi('POST', '/shop-types', d) });
  const rform = (x = {}) => [{ name: 'name', label: 'Hudud nomi', value: x.name, required: true }, ...(x.id ? [{ name: 'active', label: 'Faol', type: 'checkbox', value: !!x.active }] : [])];
  $('#addR', v).onclick = () => openForm({ title: 'Yangi hudud', fields: rform(), onSubmit: (d) => salesApi('POST', '/regions', d) });
  $$('[data-redit]', v).forEach((b) => { b.onclick = () => { const x = regions.find((y) => y.id === Number(b.dataset.redit)); openForm({ title: `${x.name} — tahrirlash`, fields: rform(x), onSubmit: (d) => salesApi('PUT', `/regions/${x.id}`, d) }); }; });
  $$('[data-rup]', v).forEach((b) => { b.onclick = act(async () => { await salesApi('POST', `/regions/${b.dataset.rup}/move`, { dir: 'up' }); route(); }); });
  $$('[data-rdown]', v).forEach((b) => { b.onclick = act(async () => { await salesApi('POST', `/regions/${b.dataset.rdown}/move`, { dir: 'down' }); route(); }); });
  $$('[data-rdel]', v).forEach((b) => { b.onclick = act(async () => { if (!confirm("Hudud o'chirilsinmi?")) return; await salesApi('DELETE', `/regions/${b.dataset.rdel}`); route(); }); });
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
    const body = Object.fromEntries(Object.keys(s.fields).filter((k) => fm[k]).map((k) => [k, s.fields[k].max === 1 ? Number(fm[k].checked) : Number(fm[k].value)]));
    await salesApi('PUT', '/settings', body);
    flash('Saqlandi');
    route();
  });
};

// "Savdo oynasi": how the till's product picker looks on every monoblock / phone — the
// order of the products (↑ ↓, to the top / bottom), the layout and the tile size.
async function posViewCard(box, manage) {
  const { view, products } = await salesApi('GET', '/pos-view');
  const cur = { ...view };
  let list = products.slice();
  const LAYOUTS = [['grid', 'Katak (plitka)', 'Rasmli kataklar, bir qatorda bir nechta'], ['list', "Ro'yxat (vertikal)", 'Har mahsulot bitta qator, pastga aylanadi'],
    ['rows', 'Gorizontal qatorlar', 'Kataklar yonma-yon, chapdan o\'ngga aylanadi']];
  const SIZES = [['s', 'Kichik'], ['m', "O'rta"], ['l', 'Katta'], ['xl', 'Juda katta']];
  const prev = () => {
    const n = { s: 6, m: 4, l: 3, xl: 2 }[cur.size];
    const items = list.slice(0, cur.layout === 'list' ? 4 : n * 2);
    if (cur.layout === 'list') return `<div style="display:grid;gap:4px">${items.map((p) => `<div style="border:1px solid var(--line);border-radius:8px;padding:${{ s: 4, m: 6, l: 9, xl: 12 }[cur.size]}px 8px;font-size:12px">${cur.photos ? '▣ ' : ''}${esc(p.name)}</div>`).join('')}</div>`;
    return `<div style="display:grid;grid-template-columns:repeat(${n},1fr);gap:4px;${cur.layout === 'rows' ? 'grid-auto-flow:column;grid-template-rows:repeat(2,auto);grid-template-columns:none;grid-auto-columns:' + (100 / n) + '%;overflow:hidden' : ''}">
      ${items.map((p) => `<div style="border:1px solid var(--line);border-radius:8px;padding:6px;font-size:11px;min-height:${{ s: 34, m: 48, l: 64, xl: 84 }[cur.size]}px">${cur.photos ? '▣<br>' : ''}${esc(p.name)}</div>`).join('')}</div>`;
  };
  const draw = () => {
    box.innerHTML = `<h2>Savdo oynasi</h2>
      <p class="muted">Oddiy savdoning chap tomonidagi mahsulot tanlash bo'limi hamma monoblok va telefonlarda shunday ko'rinadi. Savat (o'ng tomon) o'zgarmaydi.</p>
      <div class="grid2">
        <div><b>Ko'rinish</b>${LAYOUTS.map(([k, t, h]) => `<label style="flex-direction:row;align-items:flex-start;gap:8px;margin-top:6px"><input type="radio" name="pvLayout" value="${k}" ${cur.layout === k ? 'checked' : ''} ${manage ? '' : 'disabled'} style="width:auto;margin-top:3px"> <span><b>${t}</b><br><span class="muted">${h}</span></span></label>`).join('')}</div>
        <div><b>Katak hajmi</b><div class="row" style="margin-top:6px;flex-wrap:wrap">${SIZES.map(([k, t]) => `<label style="flex-direction:row;align-items:center;gap:6px"><input type="radio" name="pvSize" value="${k}" ${cur.size === k ? 'checked' : ''} ${manage ? '' : 'disabled'} style="width:auto"> ${t}</label>`).join('')}</div>
          <label style="flex-direction:row;align-items:center;gap:8px;margin-top:10px"><input type="checkbox" id="pvPhotos" ${cur.photos ? 'checked' : ''} ${manage ? '' : 'disabled'} style="width:auto"> Rasmlar ko'rinsin</label>
          <label style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" id="pvStock" ${cur.stock ? 'checked' : ''} ${manage ? '' : 'disabled'} style="width:auto"> Qoldiq ko'rinsin</label>
          <label style="flex-direction:row;align-items:center;gap:8px;margin-top:10px"><input type="checkbox" id="pvPrS" ${cur.printSale !== false ? 'checked' : ''} ${manage ? '' : 'disabled'} style="width:auto"> Sotishdan keyin chek avtomatik chiqsin</label>
          <label style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" id="pvPrR" ${cur.printReturn !== false ? 'checked' : ''} ${manage ? '' : 'disabled'} style="width:auto"> Qaytarishdan keyin chek avtomatik chiqsin</label>
          <p class="muted" style="margin:4px 0 0">O'chirilsa chek o'zi chiqmaydi; savat tepasidagi 🖨 yoki Savdolar → Chop etish bilan chiqariladi.</p>
          <div class="muted" style="margin-top:10px">Namuna:</div><div style="margin-top:4px">${prev()}</div></div>
      </div>
      <h3 style="margin:16px 0 4px">Mahsulotlar tartibi</h3>
      <p class="muted" style="margin:0 0 8px">Yuqoridagi mahsulot savdo oynasida birinchi turadi. Yangi qo'shilgan mahsulot ro'yxat oxiriga tushadi.</p>
      ${manage ? '<div class="row" style="margin-bottom:8px"><button type="button" class="ghost small" id="pvAbc">Alifbo bo\'yicha</button></div>' : ''}
      <div class="table-wrap" style="max-height:420px;overflow:auto"><table><tbody>
      ${list.map((p, i) => `<tr><td class="num muted" style="width:40px">${i + 1}</td><td>${esc(p.name)} <span class="muted">(${esc(p.unit)})</span></td>
        <td class="row" style="justify-content:flex-end">${manage ? `<button type="button" class="ghost small" data-pv="top" data-i="${i}" ${i ? '' : 'disabled'} title="Boshiga">⤒</button>
          <button type="button" class="ghost small" data-pv="up" data-i="${i}" ${i ? '' : 'disabled'}>↑</button>
          <button type="button" class="ghost small" data-pv="down" data-i="${i}" ${i < list.length - 1 ? '' : 'disabled'}>↓</button>
          <button type="button" class="ghost small" data-pv="bottom" data-i="${i}" ${i < list.length - 1 ? '' : 'disabled'} title="Oxiriga">⤓</button>` : ''}</td></tr>`).join('') || '<tr><td class="muted">Sotiladigan mahsulot yo\'q</td></tr>'}
      </tbody></table></div>
      ${manage ? '<div style="margin-top:10px"><button type="button" id="pvSave">Saqlash</button></div>' : ''}`;
    if (!manage) return;
    box.querySelectorAll('[name=pvLayout]').forEach((r) => { r.onchange = () => { cur.layout = r.value; draw(); }; });
    box.querySelectorAll('[name=pvSize]').forEach((r) => { r.onchange = () => { cur.size = r.value; draw(); }; });
    $('#pvPhotos', box).onchange = (e) => { cur.photos = e.target.checked; draw(); };
    $('#pvStock', box).onchange = (e) => { cur.stock = e.target.checked; };
    $('#pvPrS', box).onchange = (e) => { cur.printSale = e.target.checked; };
    $('#pvPrR', box).onchange = (e) => { cur.printReturn = e.target.checked; };
    $('#pvAbc', box).onclick = () => { list.sort((a, b) => a.name.localeCompare(b.name)); draw(); };
    box.querySelectorAll('[data-pv]').forEach((b) => { b.onclick = () => {
      const i = Number(b.dataset.i); const [p] = list.splice(i, 1);
      const to = { top: 0, up: i - 1, down: i + 1, bottom: list.length }[b.dataset.pv];
      list.splice(to, 0, p); draw();
    }; });
    $('#pvSave', box).onclick = act(async () => {
      await salesApi('PUT', '/pos-view', { ...cur, order: list.map((p) => p.id) });
      flash('Savdo oynasi sozlamalari saqlandi');
    });
  };
  draw();
}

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
      <table><tbody>${agents.map((a) => `<tr ${String(a.id) === agentId ? 'style="background:var(--accent-soft)"' : ''}><td><a href="#loading?day=${day}&agentId=${a.id}"><b>${esc(a.name ?? '—')}</b></a>
        <div class="muted">${esc(a.vehicle ?? 'mashina yo\'q')} · ${a.shops} do'kon · ${fmtNum(a.qty, 3)}</div></td>
        <td>${a.accepted ? '<span class="badge sent">yuklandi</span>' : a.waiting ? '<span class="badge pending">kutmoqda</span>' : a.rejected ? '<span class="badge error">rad</span>' : ''}</td></tr>`).join('')
        || '<tr><td class="muted">Bu kunga buyurtma yo\'q</td></tr>'}</tbody></table></div>
    <div id="sheet">${sheet ? '' : '<div class="card muted">Chapdan agentni tanlang.</div>'}</div></div>`;
  $('#day', v).onchange = (e) => setHash('loading', { day: e.target.value, agentId });
  if (!sheet) return;
  // quantities to send: order (what is left to load) + reserve
  const qty = new Map(sheet.totals.map((t) => [t.product_id, { order: t.left, reserve: 0 }]));
  const extra = [];
  let crates = ''; // how many crates go with the load: required, 0 allowed
  const box = $('#sheet', v);
  const draw = () => {
    const rows = [...sheet.totals, ...extra.map((pid) => { const p = products.find((x) => x.id === pid); return { product_id: pid, product: p.name, unit: p.unit, box: p.box, order_qty: 0, loaded: 0, left: 0, stock: null }; })];
    box.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2>${esc(sheet.agent.name)} — ${dmy(sheet.day)}</h2>
        ${sheet.receipts ? '<div class="row"><button class="ghost" id="prAll">🖨 Hammasini chop etish</button><button class="ghost" id="prSum">🖨 Agent uchun jami</button></div>' : ''}</div>
      <p class="muted">Mashina: <b>${esc(sheet.vehicle ? `${sheet.vehicle.name} ${sheet.vehicle.plate ?? ''}` : "biriktirilmagan — Savdo → Mashinalar")}</b></p>
      ${sheet.waiting ? `<p class="warn"><b>${sheet.waiting} ta buyurtma tasdiqlanmagan</b> — yuklamaga tushmaydi. ${loader ? `<a href="#order-confirm?from=${sheet.day}&to=${sheet.day}&agentId=${agentId}">Tasdiqlashga o'tish</a>` : ''}</p>` : ''}
      <h3>Do'konlar (${sheet.shops.length})</h3><div class="table-wrap"><table><thead><tr><th>Do'kon</th><th>Buyurtma</th><th class="num">Summa</th><th class="num">Qarzi</th><th></th></tr></thead><tbody>
      ${sheet.shops.map((s) => `<tr><td><b>${esc(s.shop)}</b>${s.status === 'new' && !s.confirmed ? ' <span class="badge pending">tasdiqlanmagan</span>' : ''}<div class="muted">${esc([s.owner, s.phone].filter(Boolean).join(', '))}</div></td>
        <td>${s.lines.map((l) => `${esc(l.product)}: <b>${fmtNum(l.qty, 3)}</b>`).join('<br>')}${s.no_price.length ? `<div class="warn">Narx yo'q: ${esc(s.no_price.join(', '))}</div>` : ''}</td>
        <td class="num">${fmtMoney(s.total_sum)}</td><td class="num">${fmtMoney(s.debt)}</td><td>${sheet.receipts ? `<button class="ghost small" data-pr="${s.id}">🖨</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Buyurtma yo\'q</td></tr>'}
      </tbody></table></div></div>
    ${loader ? `<div class="card"><h2>Yuklash (Ombor → Mashina)</h2>
      <p class="muted">Agent telefonida qabul qilgach mahsulot unga <b>1-narxda sotilgan</b> bo'ladi: ombordan chiqadi va agent qarziga yoziladi. Agent rad etsa, xatoni to'g'irlab qayta yuboring.
        Buyurtma qismi tasdiqlangan buyurtmalardan o'zi olinadi: o'zgartirish uchun buyurtmaning o'zini o'zgartiring. <b>Zaxira</b> — buyurtmadan tashqari qo'shimcha mahsulot, faqat ombordagi bo'sh moldan.</p>
      <div class="table-wrap"><table><thead><tr><th>Mahsulot</th><th class="num">Buyurtma</th><th class="num">Yuklangan</th><th class="num">Omborda</th><th class="num">Bo'sh</th><th class="num">Hozir yuklanadi</th><th class="num">Zaxira</th></tr></thead><tbody>
      ${rows.map((t) => `<tr><td>${esc(t.product)} <span class="muted">/${esc(t.unit)}</span>${boxNote(t.box)}</td><td class="num">${fmtNum(t.order_qty, 3)}</td><td class="num">${t.loaded ? fmtNum(t.loaded, 3) : '—'}</td>
        <td class="num">${t.stock == null ? '—' : fmtNum(t.stock, 3)}</td>
        <td class="num">${t.free == null ? '—' : fmtNum(t.free, 3)}</td>
        <td class="num"><b>${fmtNum(qty.get(t.product_id)?.order ?? 0, 3)}</b></td>
        <td class="num">${boxQtyHtml(`data-r="${t.product_id}"`, qty.get(t.product_id)?.reserve, t.box)}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="row" style="margin-top:8px"><label>Nechta savat yuborildi? *<input id="crates" inputmode="numeric" style="width:120px" value="${esc(crates)}"></label>
        <span class="muted">Savat bo'lmasa 0 yozing. Narxsiz — summaga kirmaydi. Agent mahsulot va savatni birga qabul qiladi.</span></div>
      <div class="row" style="margin-top:8px"><label>Zaxiraga mahsulot qo'shish<select id="addP"><option value="">— tanlang —</option>${products.filter((p) => !rows.some((r) => r.product_id === p.id)).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
        <button id="send" ${sheet.vehicle ? '' : 'disabled'}>Agentga yuborish</button>${sheet.receipts ? '<label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="autoPr" checked> yuborgach cheklarni chop etish</label>' : ''}</div></div>` : ''}
    <div class="card"><h2>Yuklamalar</h2><div class="table-wrap"><table><thead><tr><th>№</th><th>Mahsulotlar</th><th class="num">1-narxda</th><th>Holati</th><th>Kim</th><th></th></tr></thead><tbody>
      ${sheet.loads.map((l) => `<tr><td>Y-${l.number}</td><td>${l.lines.map((x) => `${esc(x.product)}: <b>${fmtNum(x.qty, 3)}</b>${x.reserve_qty ? ` <span class="muted">(zaxira ${fmtNum(x.reserve_qty, 3)})</span>` : ''}`).join('<br>')}<div class="muted">Savat: ${fmtNum(l.crates)} ta</div></td><td class="num">${fmtMoney(l.sum1)}</td>
        <td><span class="badge ${LOAD_ST[l.status]?.[1] ?? ''}">${LOAD_ST[l.status]?.[0] ?? esc(l.status)}</span>${l.reject_reason ? `<div class="err">${esc(l.reject_reason)}</div>` : ''}</td>
        <td class="muted">${esc((l.created_by ?? '').replace(/^user:/, ''))} ${fmtDate(l.created_at)}</td>
        <td class="row">${sheet.receipts ? `<button class="ghost small" data-prl="${l.id}">🖨</button>` : ''}${loader && l.status === 'sent' ? `<button class="ghost small" data-cl="${l.id}">Bekor</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Hali yuklanmagan</td></tr>'}
    </tbody></table></div></div>`;
    const pr = (params) => act(async () => printHtml((await salesApi('GET', `/print/loading?${new URLSearchParams({ day, agentId, ...params })}`)).html));
    if (sheet.receipts) $('#prAll', box).onclick = pr({ what: 'all' });
    if (sheet.receipts) $('#prSum', box).onclick = pr({ what: 'summary' });
    $$('[data-pr]', box).forEach((b) => { b.onclick = pr({ what: 'shop', orderId: b.dataset.pr }); });
    $$('[data-prl]', box).forEach((b) => { b.onclick = pr({ what: 'all', loadId: b.dataset.prl }); });
    $$('[data-cl]', box).forEach((b) => { b.onclick = act(async () => {
      const reason = prompt('Yuklama bekor qilinsinmi? Sababi:');
      if (reason === null) return;
      await salesApi('POST', `/loads/${b.dataset.cl}/cancel`, { reason });
      route();
    }); });
    if (!loader) return;
    wireBoxQty(box);
    const sync = () => {
      crates = $('#crates', box).value.trim();
      $$('[data-r]', box).forEach((i) => { qty.set(Number(i.dataset.r), { ...(qty.get(Number(i.dataset.r)) ?? {}), reserve: Number(i.value || 0) }); });
    };
    $('#addP', box).onchange = (e) => { sync(); if (e.target.value) { extra.push(Number(e.target.value)); draw(); } };
    $('#send', box).onclick = act(async () => {
      sync();
      const lines = [...qty].map(([productId, x]) => ({ productId, orderQty: x.order || 0, reserveQty: x.reserve || 0 })).filter((l) => l.orderQty + l.reserveQty > 0);
      if (!lines.length) { flash('Miqdor kiriting', 'err'); return; }
      if (!/^\d+$/.test(crates)) { flash("Savat sonini yozing (savat bo'lmasa 0)", 'err'); $('#crates', box).focus(); return; }
      const l = await salesApi('POST', '/loads', { agentId: Number(agentId), day, lines, crates: Number(crates) });
      flash(`Yuklama Y-${l.number} yuborildi — agent telefonida qabul qilishi kerak`);
      if ($('#autoPr', box)?.checked) printHtml((await salesApi('GET', `/print/loading?${new URLSearchParams({ day, agentId, loadId: l.id, what: 'all' })}`)).html);
      route();
    });
  };
  draw();
};

// ------------------------------------------------------------------ Inventar (konstruktor 55)
// The company's things in shops. Agents ask in the app, the leader approves here; the admin
// sets or removes one directly. The price is for information only.
const INV_ST = { waiting: ['Tasdiq kutilmoqda', 'pending'], approved: ['Tasdiqlandi', 'sent'], rejected: ['Rad etildi', 'error'], cancelled: ['Agent bekor qildi', ''] };
views['agent-inv'] = async (v) => {
  const r = await salesApi('GET', '/inv');
  const manage = can('sales.manage');
  const kind = (x) => (x.kind === 'put' ? "qo'yish" : 'yechib olish');
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Inventar</h2>
      ${manage ? '<div class="row"><button id="invSet">Do\'konga inventar qo\'yish / olish</button><button class="ghost" id="invAdd">+ Yangi tur</button></div>' : ''}</div>
      <p class="muted">Do'konlarga qo'yiladigan kompaniya mulki (Xolodilnik, Vitrina…). Agent ilovada do'kon → Ma'lumotlar → Inventar orqali qo'yish yoki yechib olishni so'raydi, Supervayzer esa istalgan do'kon uchun (yangi do'kon ochayotganda ham); rahbar shu yerda tasdiqlaydi.
        Narxi faqat ma'lumot uchun: ilovada ko'rinmaydi, summalarga va hisobotlarga kirmaydi.</p></div>
    <div class="card table-wrap"><h3>Inventar turlari</h3><table><thead><tr><th>Turi</th><th class="num">Narxi</th><th class="num">Do'konlarda</th><th></th></tr></thead><tbody>
      ${r.types.map((t) => `<tr ${t.active ? '' : 'class="muted"'}><td><b>${esc(t.name)}</b>${t.active ? '' : ' (o\'chirilgan)'}</td><td class="num">${t.price == null ? '—' : fmtMoney(t.price)}</td><td class="num">${t.shops}</td>
        <td class="row">${manage ? `<button class="ghost small" data-tedit="${t.id}">Tahrirlash</button>${t.active ? `<button class="ghost small" data-tdel="${t.id}" title="O'chirish">🗑</button>` : ''}` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Tur yo\'q. "+ Yangi tur" bilan qo\'shing.</td></tr>'}</tbody></table></div>
    <div class="card table-wrap"><h3>Tasdiq kutayotganlar ${r.waiting.length ? `<span class="badge pending">${r.waiting.length}</span>` : ''}</h3><table><thead><tr><th>Vaqt</th><th>Do'kon</th><th>So'rov</th><th>Kim so'radi</th><th></th></tr></thead><tbody>
      ${r.waiting.map((x) => `<tr><td>${fmtDate(x.created_at)}</td><td><b>${esc(x.shop)}</b></td><td>${esc(x.type ?? '')} ${kind(x)}${x.note ? `<div class="muted">${esc(x.note)}</div>` : ''}</td><td>${esc(x.agent ?? '')}${x.supervisor ? '<div class="muted">supervayzer</div>' : ''}</td>
        <td class="row">${manage ? `<button class="small" data-iok="${x.id}">Tasdiqlash</button><button class="ghost small danger" data-ino="${x.id}">Rad etish</button>` : '<span class="muted">rahbar tasdiqlaydi</span>'}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">So\'rov yo\'q</td></tr>'}</tbody></table></div>
    <div class="card table-wrap"><h3>Inventarli do'konlar <span class="muted">(${r.shops.length})</span></h3><table><thead><tr><th>Do'kon</th><th>Agent</th><th>Inventar</th><th>Qo'yilgan</th></tr></thead><tbody>
      ${r.shops.map((s) => `<tr><td><b>${esc(s.name)}</b></td><td>${esc(s.agent ?? '—')}</td><td>${esc(s.type)}</td><td>${s.inv_at ? fmtDate(s.inv_at) : '—'}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Hali yo\'q</td></tr>'}</tbody></table></div>
    <div class="card table-wrap"><h3>Tarix</h3><table><thead><tr><th>Vaqt</th><th>Do'kon</th><th>Amal</th><th>Kim</th><th>Holati</th></tr></thead><tbody>
      ${r.history.map((x) => `<tr><td>${fmtDate(x.created_at)}</td><td>${esc(x.shop)}</td><td>${esc(x.type ?? '')} ${kind(x)}</td><td>${x.agent ? esc(x.agent) : `<span class="muted">${esc(String(x.created_by ?? '').replace(/^user:/, ''))}</span>`}</td>
        <td><span class="badge ${INV_ST[x.status]?.[1] ?? ''}">${INV_ST[x.status]?.[0] ?? esc(x.status)}</span>${x.reject_reason ? `<div class="muted">${esc(x.reject_reason)}</div>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Hali yo\'q</td></tr>'}</tbody></table></div>`;
  const typeForm = (t) => openForm({ title: t ? 'Inventar turi' : 'Yangi inventar turi', fields: [{ name: 'name', label: 'Nomi', required: true, value: t?.name }, { name: 'price', label: "Narxi (so'm, ma'lumot uchun)", inputmode: 'numeric', value: t?.price ?? '' }],
    onSubmit: async (d) => { await salesApi(t ? 'PUT' : 'POST', t ? `/inv/types/${t.id}` : '/inv/types', { name: d.name, price: d.price }); flash('Saqlandi'); } });
  if ($('#invAdd', v)) $('#invAdd', v).onclick = () => typeForm(null);
  $$('[data-tedit]', v).forEach((b) => { b.onclick = () => typeForm(r.types.find((t) => String(t.id) === b.dataset.tedit)); });
  $$('[data-tdel]', v).forEach((b) => { b.onclick = act(async () => {
    if (!confirm("Bu tur o'chirilsinmi? Do'konlarda turgan yoki tarixi bor tur faqat o'chirib qo'yiladi.")) return;
    const x = await salesApi('DELETE', `/inv/types/${b.dataset.tdel}`); flash(x.off ? "O'chirib qo'yildi (tarixi bor)" : "O'chirildi"); route();
  }); });
  $$('[data-iok]', v).forEach((b) => { b.onclick = act(async () => { await salesApi('POST', `/inv/requests/${b.dataset.iok}/approve`, {}); flash('Tasdiqlandi'); route(); }); });
  $$('[data-ino]', v).forEach((b) => { b.onclick = act(async () => {
    const reason = prompt("Rad etish sababi (so'ragan xodim ko'radi):"); if (!reason?.trim()) return;
    await salesApi('POST', `/inv/requests/${b.dataset.ino}/reject`, { reason }); flash("Rad etildi — do'kon avvalgi holatida"); route();
  }); });
  if ($('#invSet', v)) $('#invSet', v).onclick = act(async () => {
    const { shops } = await salesApi('GET', '/shops');
    openForm({ title: "Do'konga inventar qo'yish / olish", intro: "Tasdiq kerak emas. Shu do'kon uchun kutayotgan so'rov bo'lsa, rad etilgan bo'ladi.",
      fields: [{ name: 'shop', label: "Do'kon", type: 'select', required: true, options: [['', '— tanlang —'], ...shops.map((s) => [s.id, `${s.name}${s.inv_type ? ` (hozir: ${s.inv_type})` : ''}`])] },
        { name: 'type', label: 'Inventar', type: 'select', options: [['', "Yo'q (olib qo'yish)"], ...r.types.filter((t) => t.active).map((t) => [t.id, t.name])] }],
      onSubmit: async (d) => { await salesApi('PUT', `/inv/shops/${d.shop}`, { typeId: d.type || null }); flash('Saqlandi'); } });
  });
};

// ------------------------------------------------------------------ Savatlar (crates): a count only, never money
views.crates = async (v) => {
  const agentId = hashParams().get('agentId') || '';
  const r = await salesApi('GET', '/crates');
  const hist = agentId ? (await salesApi('GET', `/crates/agent/${agentId}`)).history : r.history;
  const tile = (label, n, note = '') => `<div class="card" style="flex:1;min-width:150px"><div class="muted">${label}</div><div style="font-size:26px;font-weight:700">${fmtNum(n)}</div><div class="muted">${note}</div></div>`;
  const KIND = { load: 'Agentga berildi', return: 'Agentdan qaytdi', in: 'Kirim (yangi savat)', out: 'Hisobdan chiqarildi' };
  const sign = (x) => (x.kind === 'in' || x.kind === 'return' ? '+' : '−');
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Savatlar</h2>
      ${can('sales.load') || can('sales.manage') ? '<div class="row"><button id="crIn">+ Kirim</button><button class="ghost" id="crOut">Hisobdan chiqarish</button></div>' : ''}</div>
      <p class="muted">Faqat son: savat narxsiz, pulga, qarzga va kompaniya balansiga kirmaydi. Yuklama va qaytarish mahsulot bilan birga qabul qilinadi.</p></div>
    <div class="row" style="align-items:stretch">${tile('Jami', r.total)}${tile('Omborda', r.warehouse, r.warehouse < 0 ? "<span class=\"warn\">Kompaniyadagi savatlarni Kirim qilib kiriting</span>" : '')}${r.to_agents ? tile("Yo'lda", r.to_agents, 'agent hali qabul qilmagan') : ''}${tile('Agentlarda', r.at_agents)}</div>
    <div class="card table-wrap"><h3>Agentlarda</h3><table><thead><tr><th>Agent</th><th class="num">Savat</th><th>Kutilmoqda</th></tr></thead><tbody>
      ${r.agents.map((a) => `<tr ${String(a.id) === agentId ? 'style="background:var(--accent-soft)"' : ''}><td><a href="#crates?agentId=${a.id}"><b>${esc(a.name)}</b></a></td><td class="num"><b>${fmtNum(a.crates)}</b></td>
        <td class="muted">${[a.coming ? `yuklamada ${fmtNum(a.coming)}` : '', a.returning ? `qaytarishda ${fmtNum(a.returning)}` : ''].filter(Boolean).join(' · ')}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Agentlarda savat yo\'q</td></tr>'}</tbody></table></div>
    <div class="card table-wrap"><div class="row" style="justify-content:space-between"><h3>Harakatlar${agentId ? ` — ${esc(r.agents.find((a) => String(a.id) === agentId)?.name ?? hist[0]?.agent ?? '')}` : ''}</h3>${agentId ? '<a href="#crates">Hammasi</a>' : ''}</div>
      <table><thead><tr><th>Vaqt</th><th>Harakat</th><th>Agent</th><th class="num">Soni</th><th>Holati</th><th>Kim</th></tr></thead><tbody>
      ${hist.map((x) => `<tr><td>${fmtDate(x.at)}</td><td>${KIND[x.kind]}${x.number ? ` <span class="muted">${x.kind === 'load' ? 'Y-' : '№'}${x.number}</span>` : ''}${x.note ? `<div class="muted">${esc(x.note)}</div>` : ''}</td><td>${esc(x.agent ?? '')}</td>
        <td class="num">${['rejected', 'cancelled'].includes(x.status) ? `<s class="muted">${fmtNum(x.qty)}</s>` : `${sign(x)}${fmtNum(x.qty)}`}</td><td>${x.status === 'done' ? '' : evBadge(x.status)}</td><td class="muted">${esc((x.by ?? '').replace(/^user:/, ''))}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Harakat yo\'q</td></tr>'}</tbody></table></div>`;
  const move = (kind, title, label) => () => openForm({ title, fields: [{ name: 'qty', label: 'Soni', required: true, inputmode: 'numeric' }, { name: 'note', label, required: kind === 'out' }],
    onSubmit: async (d) => { await salesApi('POST', '/crates/move', { kind, qty: d.qty, note: d.note }); flash('Saqlandi'); } });
  if ($('#crIn', v)) { $('#crIn', v).onclick = move('in', 'Savat kirimi', 'Izoh'); $('#crOut', v).onclick = move('out', 'Savatni hisobdan chiqarish', "Sababi (yo'qolgan, singan)"); }
};

// ------------------------------------------------------------------ Kunlik yopilish (the evening)
const EV_ST = { sent: ['Qabul kutilmoqda', 'pending'], accepted: ['Qabul qilindi', 'sent'], rejected: ['Rad etildi', 'error'], cancelled: ['Bekor', 'error'] };
const evBadge = (st) => `<span class="badge ${EV_ST[st]?.[1] ?? ''}">${EV_ST[st]?.[0] ?? esc(st ?? '')}</span>`;
const STATUS = { new: 'Yangi', expired: "Muddati o'tgan" };

// Agent → "To'lov va xarajatlarni tasdiqlash": the agents' cash hand-overs, expenses and card / bank
// payments that wait for a decision, of every day and agent in one place.
views['agent-approve'] = async (v) => {
  const [money, nc] = await Promise.all([
    salesApi('GET', '/agent-work?what=money&days=1').then((r) => r.rows.filter((x) => x.status === 'sent').sort((a, b) => a.created_at.localeCompare(b.created_at))),
    can('sales.manage') ? salesApi('GET', '/noncash?status=sent') : []]); // card / bank: the leader only
  const path = (x) => `${x.kind === 'cash' ? 'handovers' : 'expenses'}/${x.id}`;
  const card = (title, list, hint, head, row) => `<div class="card"><h2>${title} <span class="${list.length ? 'warn' : 'muted'}">(${list.length})</span></h2><p class="muted">${hint}</p>
    ${list.length ? `<div class="table-wrap"><table><thead><tr><th>Vaqt</th><th>Agent</th>${head}<th>Izoh</th><th></th></tr></thead><tbody>${list.map(row).join('')}</tbody></table></div>` : `<p class="muted">Tasdiq kutayotgani yo'q.</p>`}</div>`;
  const btns = (p, ok) => `<td class="row"><button class="small" data-yes="${p}">${ok}</button><button class="ghost small" data-no="${p}">Rad etish</button></td>`;
  const row = (x, mid, p, ok) => `<tr><td>${fmtDate(x.created_at ?? x.at)}</td><td>${esc(x.agent ?? '')}</td>${mid}<td class="muted">${esc(x.note ?? '')}</td>${btns(p, ok)}</tr>`;
  const sum = (n) => `<td class="num">${n ? `<b>${fmtMoney(n)}</b>` : ''}</td>`;
  const cash = can('sales.cash'); // cash and expenses: 6.3 only
  v.innerHTML = (cash ? card('Naqd pul (kassa topshirish)', money.filter((x) => x.kind === 'cash'), 'Pulni sanab olgach qabul qiling: asosiy kassaga tushadi va agent qarzi kamayadi.', '<th class="num">Summa</th>',
    (x) => row(x, sum(x.amount), path(x), 'Qabul qilish')) : '')
    + (can('sales.manage') ? card("Karta va bank to'lovlari", nc, "Pul hisobga tushganini tekshirib qabul qiling: do'kon va agent qarzidan ayiriladi, asosiy kassaga tushadi. Rad etilsa do'kon qarzi o'zgarmaydi.", `<th>Do'kon</th><th class="num">Karta</th><th class="num">Bank</th>`,
      (x) => row(x, `<td>${esc(x.shop ?? '')}</td>${sum(x.card)}${sum(x.bank)}`, `noncash/${x.id}`, 'Qabul qilish')) : '')
    + (cash ? card('Xarajatlar', money.filter((x) => x.kind === 'expense'), 'Tasdiqlansa agent kassasidan chiqadi, agent qarzi kamayadi va kompaniya xarajatiga yoziladi.', '<th>Turi</th><th class="num">Summa</th>',
      (x) => row(x, `<td>${esc(x.type ?? '')}</td>${sum(x.amount)}`, path(x), 'Tasdiqlash')) : '');
  const what = (p) => {
    const m = money.find((x) => path(x) === p);
    if (m) return `${m.agent}: ${m.kind === 'cash' ? 'naqd' : `xarajat (${m.type})`} ${fmtMoney(m.amount)} so'm`;
    const n = nc.find((x) => `noncash/${x.id}` === p);
    return `${n.agent}, ${n.shop}: ${fmtMoney((n.card || 0) + (n.bank || 0))} so'm (karta / bank)`;
  };
  $$('[data-yes]', v).forEach((b) => { b.onclick = act(async () => {
    if (!confirm(`${what(b.dataset.yes)}\n\nTasdiqlaysizmi?`)) return;
    await salesApi('POST', `/${b.dataset.yes}/accept`, {}); flash('Tasdiqlandi'); route();
  }); });
  $$('[data-no]', v).forEach((b) => { b.onclick = act(async () => {
    const reason = prompt(`${what(b.dataset.no)}\n\nRad etish sababi (agent ko'radi):`); if (!reason?.trim()) return;
    await salesApi('POST', `/${b.dataset.no}/reject`, { reason }); flash('Rad etildi'); route();
  }); });
};

views.closing = async (v) => {
  const q = hashParams();
  const day = q.get('day') || todayLocal();
  const agentId = q.get('agentId') || '';
  const { agents } = await salesApi('GET', `/evening?day=${day}`);
  const sh = agentId ? await salesApi('GET', `/evening/${agentId}?day=${day}`) : null;
  const nc = await salesApi('GET', '/noncash?status=sent');
  // the agents' cash and expenses waiting, of every day and agent
  const money = can('sales.cash') ? (await salesApi('GET', '/agent-work?what=money&days=1')).rows.filter((x) => x.status === 'sent').sort((a, b) => a.created_at.localeCompare(b.created_at)) : [];
  const canReturn = can('sales.load') || can('sales.manage');
  const canCash = can('sales.cash'); // 6.3 only
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2>Kunlik yopilish</h2><label>Kun<input type="date" id="day" value="${day}"></label></div>
      <p class="muted">Agent mashinadagi mahsulotni omborga to'liq yoki qisman qaytaradi (toza — o'z omboriga, muddati o'tgan — Vozvrat omboriga) va naqd pulni kassaga topshiradi. Qabul qilingach ikkalasi ham agent qarzini kamaytiradi (mahsulot — 1-narxda).
        Bugungi tashriflar yakunlanmaguncha yoki bekor qilinmaguncha qaytarib bo'lmaydi. Omborchi qaytarishni, kassir naqdni <b>qabul qiladi yoki rad etadi</b> — sanab, farq yozilmaydi.</p>
      <div class="table-wrap"><table><thead><tr><th>Agent</th><th class="num">Yuklandi</th><th class="num">Tashrif</th><th class="num">Sotildi</th><th class="num">Qaytarildi</th>
        <th class="num">Naqd / karta / bank</th><th class="num">Kassaga topshirdi</th><th class="num">Kassasida</th><th class="num">Mashinada</th><th class="num">Savat</th><th>Omborga qaytarish</th></tr></thead><tbody>
      ${agents.map((a) => `<tr ${String(a.id) === agentId ? 'style="background:var(--accent-soft)"' : ''}><td><a href="#closing?day=${day}&agentId=${a.id}"><b>${esc(a.name)}</b></a><div class="muted">${esc(a.vehicle ?? '—')}</div></td>
        <td class="num">${fmtNum(a.loaded, 3)}</td><td class="num">${a.visits}${a.skipped ? ` <span class="muted">(+${a.skipped} bo'lmadi)</span>` : ''}</td><td class="num">${fmtMoney(a.sale)}</td><td class="num">${fmtMoney(a.returns)}</td>
        <td class="num">${fmtMoney(a.cash)} / ${fmtMoney(a.card)} / ${fmtMoney(a.bank)}</td><td class="num">${fmtMoney(a.handed)}${a.cash_pending ? `<div class="muted">kutilmoqda ${fmtMoney(a.cash_pending)}</div>` : ''}</td>
        <td class="num"><b>${fmtMoney(a.cash_now)}</b>${a.expense || a.expense_pending ? `<div class="muted">xarajat ${fmtMoney(a.expense)}${a.expense_pending ? ` · <span class="warn">kutilmoqda ${fmtMoney(a.expense_pending)}</span>` : ''}</div>` : ''}${a.profit_taken ? `<div class="muted">foydasini oldi ${fmtMoney(a.profit_taken)}</div>` : ''}</td>
        <td class="num">${a.left_clean || a.left_expired ? `${fmtNum(a.left_clean, 3)} + <span class="warn">${fmtNum(a.left_expired, 3)}</span>` : '<span class="muted">bo\'sh</span>'}</td>
        <td class="num">${fmtNum(a.crates)}</td><td>${a.return_status ? evBadge(a.return_status) : ''}</td></tr>`).join('') || '<tr><td colspan="11" class="muted">Agent yo\'q</td></tr>'}
      </tbody></table></div></div>
    ${money.length ? `<div class="card"><p style="margin:0"><b>${money.length} ta</b> naqd pul yoki xarajat tasdiq kutmoqda: <a href="#agent-approve">To'lov va xarajatlarni tasdiqlash</a></p></div>` : ''}
    ${nc.length ? `<div class="card"><h2>Naqdsiz to'lovlar — tasdiq kutmoqda <span class="warn">(${nc.length})</span></h2>
      <p class="muted">Do'kondan karta yoki bank orqali olingan to'lov. Pul hisobga tushganini tekshirib qabul qiling: shundan keyin do'kon qarzidan va agent qarzidan ayiriladi,
        asosiy kassaga tushadi. Rad etilsa do'kon qarzi o'zgarmaydi.</p>
      <div class="table-wrap"><table><thead><tr><th>Vaqt</th><th>Agent</th><th>Do'kon</th><th class="num">Karta</th><th class="num">Bank</th><th>Izoh</th><th></th></tr></thead><tbody>
      ${nc.map((x) => `<tr><td>${fmtDate(x.at)}</td><td>${esc(x.agent ?? '')}</td><td>${esc(x.shop ?? '')}</td><td class="num">${x.card ? fmtMoney(x.card) : ''}</td><td class="num">${x.bank ? fmtMoney(x.bank) : ''}</td>
        <td class="muted">${esc(x.note ?? '')}</td><td class="row">${can('sales.manage') ? `<button class="small" data-nacc="${x.id}">Qabul qilish</button><button class="ghost small" data-nrej="${x.id}">Rad etish</button>` : '<span class="muted">rahbar tasdiqlaydi</span>'}</td></tr>`).join('')}
      </tbody></table></div></div>` : ''}<div id="ev"></div>`;
  $('#day', v).onchange = (e) => setHash('closing', { day: e.target.value, agentId });
  $$('[data-nacc]', v).forEach((b) => { b.onclick = act(async () => { await salesApi('POST', `/noncash/${b.dataset.nacc}/accept`, {}); flash("Qabul qilindi — do'kon va agent qarzidan ayirildi"); route(); }); });
  $$('[data-nrej]', v).forEach((b) => { b.onclick = act(async () => {
    const reason = prompt('Rad etish sababi (agent ko\'radi):'); if (!reason?.trim()) return;
    await salesApi('POST', `/noncash/${b.dataset.nrej}/reject`, { reason }); flash("Rad etildi — do'kon qarzi o'zgarmadi"); route();
  }); });
  if (!sh) return;
  const box = $('#ev', v);
  const waiting = sh.returns.find((r) => r.status === 'sent');
  box.innerHTML = `<div class="grid2">
    <div class="card"><h2>${esc(sh.agent.name)} — omborga qaytarish</h2>
      ${sh.open_visits.length ? `<p class="warn"><b>Yakunlanmagan tashriflar (${sh.open_visits.length}):</b> ${esc(sh.open_visits.map((o) => o.shop).join(', '))}</p>` : ''}
      <p class="muted">Mashinada hozir (tizim hisobi: yuklangan − sotilgan + do'kondan qaytgan − hisobdan chiqarilgan):</p>
      <table><thead><tr><th>Mahsulot</th><th>Status</th><th class="num">Miqdor</th><th>Qayerga</th></tr></thead><tbody>
        ${[...sh.clean, ...sh.expired].map((r) => `<tr><td>${esc(r.product)}</td><td>${r.status === 'expired' ? `<span class="warn">${STATUS.expired}</span>` : STATUS.new}</td><td class="num">${fmtNum(r.qty, 3)} ${esc(r.unit)}${r.band ? `<div class="muted">shundan band ${fmtNum(r.band, 3)}</div>` : ''}</td><td class="muted">${esc(r.to ?? '')}</td></tr>`).join('')
          || '<tr><td colspan="4" class="muted">Mashina bo\'sh</td></tr>'}</tbody></table>
      <p>Savat agentda: <b>${fmtNum(sh.crates)} ta</b> <span class="muted">(narxsiz)</span></p>
      ${sh.returns.map((r) => `<div style="margin-top:10px;padding:8px;border:1px solid var(--line);border-radius:8px"><div class="row" style="justify-content:space-between"><b>Qaytarish №${r.number}</b>${evBadge(r.status)}</div>
        <div class="muted">${r.lines.map((l) => `${esc(l.product)} ${fmtNum(l.qty, 3)}${l.kind === 'expired' ? ' (muddati o\'tgan)' : ''} → ${esc(l.to ?? '')}`).join('; ')}</div>
        <div>Savat: <b>${fmtNum(r.crates)} ta</b></div>
        ${r.reject_reason ? `<div class="err">${esc(r.reject_reason)}</div>` : ''}
        ${canReturn && r.status === 'sent' ? `<div class="row" style="margin-top:6px"><button class="small" data-racc="${r.id}">Qabul qilish</button><button class="ghost small" data-rrej="${r.id}">Rad etish</button></div>` : ''}${can('sales.manage') && r.status === 'accepted' ? `<div class="row" style="margin-top:6px"><button class="ghost small" data-undo="returns/${r.id}">Bekor qilish</button></div>` : ''}</div>`).join('')}
      ${!waiting && (sh.clean.length || sh.expired.length) ? '<p class="muted">Agent hali qaytarishni yubormagan (ilovadan "Omborga qaytarish").</p>' : ''}</div>
    <div class="card"><h2>Kassa topshirish</h2>
      <table><tbody><tr><td>Bugun do'konlardan naqd</td><td class="num">${fmtMoney(sh.day_figures.cash)}</td></tr><tr><td>Bugun kassaga topshirgan</td><td class="num">${fmtMoney(sh.day_figures.handed)}</td></tr>
        ${sh.profit ? `<tr><td><b>Agent kassasida hozir</b></td><td class="num"><b>${fmtMoney(sh.cash)}</b></td></tr>` : ''}</tbody></table>
      ${sh.handovers.map((h) => `<div style="margin-top:10px;padding:8px;border:1px solid var(--line);border-radius:8px"><div class="row" style="justify-content:space-between"><b>№${h.number}: ${fmtMoney(h.amount)} so'm</b>${evBadge(h.status)}</div>
        ${h.note ? `<div>Izoh: <b>${esc(h.note)}</b></div>` : ''}<div class="muted">${fmtDate(h.created_at)}${h.decided_by ? ` · ${esc(h.decided_by.replace(/^user:/, ''))}` : ''}</div>${h.reject_reason ? `<div class="err">${esc(h.reject_reason)}</div>` : ''}
        ${canCash && h.status === 'sent' ? `<div class="row" style="margin-top:6px"><button class="small" data-cacc="${h.id}">Qabul qilish</button><button class="ghost small" data-crej="${h.id}">Rad etish</button></div>` : ''}${can('sales.manage') && h.status === 'accepted' ? `<div class="row" style="margin-top:6px"><button class="ghost small" data-undo="handovers/${h.id}">Bekor qilish</button></div>` : ''}</div>`).join('')
        || '<p class="muted">Agent hali naqd topshirmagan (ilovadan "Kassaga topshirish").</p>'}
      <h2 style="margin-top:18px">Agent xarajatlari</h2>
      <p class="muted">Qabul qilingach pul agent kassasidan chiqadi, uning qarzi shunchaga kamayadi va kompaniya xarajatiga yoziladi.</p>
      ${sh.expenses.map((e) => `<div style="margin-top:10px;padding:8px;border:1px solid var(--line);border-radius:8px"><div class="row" style="justify-content:space-between"><b>№${e.number}: ${esc(e.type)} — ${fmtMoney(e.amount)} so'm</b>${evBadge(e.status)}</div>
        <div class="muted">${e.day !== sh.day ? `${dmy(e.day)} · ` : ''}${fmtDate(e.created_at)}${e.note ? ` · ${esc(e.note)}` : ''}${e.decided_by ? ` · ${esc(e.decided_by.replace(/^user:/, ''))}` : ''}</div>${e.reject_reason ? `<div class="err">${esc(e.reject_reason)}</div>` : ''}
        ${canCash && e.status === 'sent' ? `<div class="row" style="margin-top:6px"><button class="small" data-xacc="${e.id}">Qabul qilish</button><button class="ghost small" data-xrej="${e.id}">Rad etish</button></div>` : ''}${can('sales.manage') && e.status === 'accepted' ? `<div class="row" style="margin-top:6px"><button class="ghost small" data-undo="expenses/${e.id}">Bekor qilish</button></div>` : ''}</div>`).join('')
        || '<p class="muted">Xarajat yo\'q.</p>'}
      ${!sh.profit ? '' : `<h2 style="margin-top:18px">Agent foydasi</h2>
      <table><tbody><tr><td>Shu kuni olgani</td><td class="num">${fmtMoney(sh.day_figures.profit_taken)}</td></tr><tr><td>Hali olinmagan</td><td class="num"><b>${fmtMoney(sh.profit.left)}</b></td></tr></tbody></table>
      ${sh.takes.map((t) => `<div class="${t.status === 'cancelled' ? 'voided' : ''}" style="margin-top:8px"><b>№${t.number}: −${fmtMoney(t.amount)} so'm</b> <span class="muted">${fmtDate(t.at)}${t.note ? ` · ${esc(t.note)}` : ''}${t.cancel_reason ? ` · bekor: ${esc(t.cancel_reason)}` : ''}</span></div>`).join('')}
      <p class="muted">O'z kassasidan oladi, tasdiq kerak emas; kompaniyaga qarzi o'zgarmaydi. Hammasi: <a href="#sales-reports?tab=profit&agentId=${sh.agent.id}">Agent foydasi</a>.</p>`}</div></div>`;
  const decide = (path, msg, ask) => act(async () => {
    let reason = null;
    if (ask) { reason = prompt('Rad etish sababi:'); if (reason === null) return; }
    await salesApi('POST', path, reason ? { reason } : {});
    flash(msg);
    route();
  });
  // only the leader undoes what was already accepted
  $$('[data-undo]', box).forEach((b) => { b.onclick = act(async () => {
    const reason = prompt('Bekor qilish sababi (agent ham ko\'radi):');
    if (!reason?.trim()) return;
    await salesApi('POST', `/${b.dataset.undo}/cancel`, { reason });
    flash(b.dataset.undo.startsWith('returns') ? 'Bekor qilindi — mahsulot va savat agent mashinasiga qaytdi' : 'Bekor qilindi — pul agent kassasiga qaytdi');
    route();
  }); });
  $$('[data-racc]', box).forEach((b) => { b.onclick = decide(`/returns/${b.dataset.racc}/accept`, 'Qabul qilindi — mahsulot va savat omborga qaytdi'); });
  $$('[data-rrej]', box).forEach((b) => { b.onclick = decide(`/returns/${b.dataset.rrej}/reject`, 'Rad etildi — mahsulot va savat agentda qoldi', true); });
  $$('[data-cacc]', box).forEach((b) => { b.onclick = decide(`/handovers/${b.dataset.cacc}/accept`, 'Naqd qabul qilindi — asosiy kassaga tushdi'); });
  $$('[data-crej]', box).forEach((b) => { b.onclick = decide(`/handovers/${b.dataset.crej}/reject`, 'Rad etildi — pul agent kassasida qoldi', true); });
  $$('[data-xacc]', box).forEach((b) => { b.onclick = decide(`/expenses/${b.dataset.xacc}/accept`, 'Xarajat qabul qilindi — kompaniya xarajatiga yozildi'); });
  $$('[data-xrej]', box).forEach((b) => { b.onclick = decide(`/expenses/${b.dataset.xrej}/reject`, 'Xarajat rad etildi', true); });
};

// The agent's account with the company as one counterparty (akt-sverka), read-only: loads and
// returns at the 1-narx, the till, payments, set balances; changes of the 1-narx are a table of their own below. Not shown with the day's work.
views['agent-statement'] = async (v) => {
  const q = hashParams();
  const id = Number(q.get('id'));
  const f = { from: q.get('from') || '', to: q.get('to') || '' };
  const [st, agents] = await Promise.all([salesApi('GET', `/agents/${id}/statement?${new URLSearchParams(Object.entries(f).filter(([, x]) => x))}`), salesApi('GET', '/agents')]);
  const a = agents.find((x) => x.id === id);
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2>${esc(a?.name ?? `#${id}`)} — agent balansi (akt-sverka)</h2>
      <div class="row"><label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label></div></div>
    <p class="muted">Agentning kompaniya bilan umumiy hisobi — agent ilovasidagi "Balans" ham shu. Yuklama (1-narxda) va oddiy savdodan olgani qarzni oshiradi; qaytarish, topshirilgan naqd, do'konning karta / bank to'lovi, qabul qilingan xarajat va kassadagi to'lovlar kamaytiradi. Musbat — agent bizga qarzdor. Agentning do'konlarga sotuvi (2-narx) bu yerga kirmaydi.</p>
    <div class="table-wrap"><table><thead><tr><th>Sana</th><th>Turi</th><th>Izoh</th><th class="num">Summa</th><th class="num">Qoldiq</th></tr></thead><tbody>
      ${f.from ? `<tr class="muted"><td colspan="4">Boshlang'ich qoldiq</td><td class="num">${fmtMoney(st.before)}</td></tr>` : ''}
      ${st.rows.map((r) => `<tr><td>${fmtDate(r.at)}</td><td>${esc(r.kind_label)}${r.role !== 'agent' ? `<div class="muted">${esc(r.role_label)}</div>` : ''}</td><td class="muted">${r.doc ? `${esc(r.doc)} ` : ''}${esc((r.note ?? '').replace(/^user:/, ''))}${(r.lines ?? []).map((l) => `<div>${esc(l.product)}: ${fmtNum(l.qty, 3)} × ${fmtMoney(l.price)}</div>`).join('')}</td><td class="num">${r.amount > 0 ? '+' : ''}${fmtMoney(r.amount)}</td><td class="num"><b>${fmtMoney(r.balance)}</b></td></tr>`).join('')
        || '<tr><td colspan="5" class="muted">Yozuv yo\'q</td></tr>'}
      <tr><td colspan="4"><b>Hozirgi balans</b></td><td class="num"><b>${fmtMoney(st.balance)}</b></td></tr></tbody></table></div></div>
    ${st.prices.length ? `<div class="card"><h2>1-narx o'zgarishlari</h2><p class="muted">Ma'lumot uchun: narx o'zgarishi balansni o'zgartirmaydi, keyingi yuklama va qaytarishlarga ta'sir qiladi.</p><div class="table-wrap"><table><thead><tr><th>Sana</th><th>Mahsulot</th><th class="num">Eski</th><th class="num">Yangi</th><th>Kim</th></tr></thead><tbody>
      ${[...st.prices].reverse().map((p) => `<tr><td>${fmtDate(p.at)}</td><td>${esc(p.product)}</td><td class="num">${p.old == null ? '—' : fmtMoney(p.old)}</td><td class="num"><b>${p.price == null ? '—' : fmtMoney(p.price)}</b></td><td class="muted">${esc((p.by ?? '').replace(/^user:/, ''))}</td></tr>`).join('')}</tbody></table></div></div>` : ''}`;
  $('#from', v).onchange = (e) => setHash('agent-statement', { id, ...f, from: e.target.value });
  $('#to', v).onchange = (e) => setHash('agent-statement', { id, ...f, to: e.target.value });
};

// ------------------------------------------------------------------ Savdo hisobotlari (11.6)
const REP_TABS = [['trade', 'Kompaniya → agent (1-narx)'], ['ovs', 'Buyurtma ↔ sotuv'], ['sales', "Agent → do'kon"], ['cash', 'Agent kassasi'], ['profit', 'Agent foydasi'], ['expenses', 'Agent xarajatlari'], ['debts', "Do'konlar qarzi"], ['shop', "Do'kon akt-sverkasi"], ['returns', 'Qaytarishlar'], ['shops', "Do'kon analitikasi"], ['new', "Yangi do'konlar"], ['inv', "Inventarli do'konlar"]];
const diffCell = (d) => (Math.abs(d) < 0.0005 ? '<span class="muted">0</span>'
  : `<b style="color:${d > 0 ? 'var(--ok)' : 'var(--err)'}">${d > 0 ? '+' : ''}${fmtNum(d, 3)}</b>`);
views['sales-reports'] = async (v) => {
  const q = hashParams();
  const today = todayLocal();
  // the agents' own cashboxes and profit need 6.6
  const tabs = REP_TABS.filter(([k]) => !['cash', 'profit'].includes(k) || can('sales.agent_money') || can('sales.manage'));
  const f = { tab: tabs.some(([k]) => k === q.get('tab')) ? q.get('tab') : 'trade', from: q.get('from') || addDays(today, -6), to: q.get('to') || today, agentId: q.get('agentId') || '',
    group: q.get('group') || 'agent', shopId: q.get('shopId') || '', invType: q.get('invType') || '' };
  const go = (patch) => setHash('sales-reports', { ...f, ...patch });
  const [agents, shopsList] = await Promise.all([salesApi('GET', '/agents'), salesApi('GET', '/shops?all=1').then((x) => x.shops)]);
  const qs = new URLSearchParams(Object.entries({ from: f.from, to: f.to, agentId: f.agentId }).filter(([, x]) => x));
  const head = `<div class="card"><div class="presets">${tabs.map(([k, t]) => `<button class="ghost small ${k === f.tab ? 'on' : ''}" data-tab="${k}">${t}</button>`).join('')}</div>
    <div class="row" style="margin-top:8px">
      ${f.tab !== 'debts' ? `<label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label>` : ''}
      ${f.tab === 'inv' ? `<label>Inventar<select id="invT"><option value="">Hammasi</option></select></label>` : ''}
      ${f.tab !== 'shop' && f.tab !== 'inv' ? `<label>Agent<select id="ag"><option value="">Hammasi</option>${agents.map((a) => `<option value="${a.id}" ${String(a.id) === f.agentId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>` : ''}
      ${f.tab === 'sales' || f.tab === 'trade' ? `<label>Kesimi<select id="grp" data-plain>${[['agent', 'Agentlar'], ...(f.tab === 'sales' ? [['vehicle', 'Mashinalar'], ['shop', "Do'konlar"]] : []), ['product', 'Mahsulotlar'], ['day', 'Kunlar']].map(([k, t]) => `<option value="${k}" ${k === f.group ? 'selected' : ''}>${t}</option>`).join('')}</select></label>` : ''}
      ${f.tab === 'shop' ? `<label>Do'kon<select id="shop"><option value="">— tanlang —</option>${shopsList.map((s) => `<option value="${s.id}" ${String(s.id) === f.shopId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>` : ''}
    </div></div>`;
  let body = '';
  if (f.tab === 'new') body = await newShopsReport(qs); // sup.js
  else if (f.tab === 'trade') {
    const r = await salesApi('GET', `/reports/agent-trade?${qs}&group=${f.group}`);
    const c = costs() && r.total.profit !== undefined;
    body = `<div class="card tiles"><div class="tile"><div class="k">Agentlarga sotildi</div><div class="v">${fmtMoney(r.total.sale)}</div></div><div class="tile"><div class="k">Qaytdi (toza)</div><div class="v">${fmtMoney(r.total.ret)}</div></div>
      <div class="tile"><div class="k">Qaytdi (muddati o'tgan)</div><div class="v">${fmtMoney(r.total.exp)}</div></div><div class="tile"><div class="k">Sof savdo</div><div class="v">${fmtMoney(r.total.net)}</div></div>
      ${c ? `<div class="tile"><div class="k">Kompaniya yalpi foydasi</div><div class="v">${fmtMoney(r.total.profit)}</div><div class="s">tannarx ${fmtMoney(r.total.cogs)}</div></div>` : ''}</div>
      <div class="card table-wrap"><p class="muted">Kompaniyaning agentlar bilan savdosi — hammasi 1-narxda. Agent do'konga qanchadan sotgani bu yerga ta'sir qilmaydi.</p>
      <table><thead><tr><th>${{ agent: 'Agent', product: 'Mahsulot', day: 'Sana' }[r.group]}</th><th class="num">Sotildi (soni)</th><th class="num">Sotildi</th><th class="num">Toza qaytdi</th><th class="num">Muddati o'tgan</th><th class="num">Sof</th>${c ? '<th class="num">Tannarx</th><th class="num">Foyda</th>' : ''}</tr></thead><tbody>
      ${r.rows.map((x) => `<tr><td>${esc(r.group === 'day' ? dmy(x.label) : x.label ?? '—')}</td><td class="num">${fmtNum(x.sale_qty, 3)}</td><td class="num">${fmtMoney(x.sale)}</td>
        <td class="num">${fmtMoney(x.ret)}${x.ret_qty ? `<div class="muted">${fmtNum(x.ret_qty, 3)}</div>` : ''}</td><td class="num">${fmtMoney(x.exp)}${x.exp_qty ? `<div class="muted">${fmtNum(x.exp_qty, 3)}</div>` : ''}</td><td class="num"><b>${fmtMoney(x.net)}</b></td>
        ${c ? `<td class="num">${fmtMoney(x.cogs)}</td><td class="num"><b>${fmtMoney(x.profit)}</b></td>` : ''}</tr>`).join('') || '<tr><td colspan="8" class="muted">Bu davrda savdo yo\'q</td></tr>'}
      </tbody></table></div>`;
  } else if (f.tab === 'ovs') {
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
      ${c ? `<div class="tile"><div class="k">Agent foydasi</div><div class="v">${fmtMoney(r.total.profit)}</div><div class="s">1-narxda ${fmtMoney(r.total.cogs)}</div></div>` : ''}</div>
      <div class="card table-wrap"><p class="muted">Agentlarning do'konlar bilan o'z savdosi (2-narx). Bu kompaniyaning foyda-zarariga kirmaydi.</p><table><thead><tr><th>${label}</th>${r.group === 'product' ? '' : '<th class="num">Tashrif</th>'}<th class="num">Sotildi (soni)</th><th class="num">Sotildi</th><th class="num">Qaytdi (soni)</th><th class="num">Qaytarildi</th><th class="num">Sof</th>
        ${r.group === 'product' ? '' : '<th class="num">Naqd</th><th class="num">Karta</th><th class="num">Bank</th>'}${c ? '<th class="num">1-narxda</th><th class="num">Agent foydasi</th>' : ''}</tr></thead><tbody>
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
        ${r.rows.map((x) => `<tr><td>${fmtDate(x.at)}</td><td>${esc(x.doc ?? '')}</td><td>${esc(x.kind_label)}<div class="muted">${x.lines.map((l) => `${esc(l.product)} ${fmtNum(l.qty, 3)} × ${fmtMoney(l.price)}`).join(', ')}${x.pay ? Object.entries({ cash: 'naqd', card: 'karta', bank: 'bank' }).filter(([k]) => x.pay[k]).map(([k, t]) => `${t} ${fmtMoney(x.pay[k])}`).join(', ') : ''}${x.note ? ` · ${esc(x.note)}` : ''}</div></td>
          <td class="num">${x.debit ? fmtMoney(x.debit) : ''}</td><td class="num">${x.credit ? fmtMoney(x.credit) : ''}</td><td class="num"><b>${fmtMoney(x.balance)}</b></td></tr>`).join('')}
        <tr><td colspan="3"><b>Jami</b></td><td class="num"><b>${fmtMoney(r.totals.debit)}</b></td><td class="num"><b>${fmtMoney(r.totals.credit)}</b></td><td class="num"><b>${fmtMoney(r.after)}</b></td></tr>
        </tbody></table></div></div>`;
    }
  } else if (f.tab === 'expenses') {
    const r = await salesApi('GET', `/reports/expenses?${qs}`);
    const sums = (rows, first) => `<div class="card"><h2>${first} bo'yicha</h2><table><tbody>${rows.map((x) => `<tr><td>${esc(x.label)}</td><td class="num"><b>${fmtMoney(x.amount)}</b></td></tr>`).join('') || '<tr><td class="muted">Yo\'q</td></tr>'}</tbody></table></div>`;
    body = `<div class="card tiles"><div class="tile"><div class="k">Qabul qilingan xarajat</div><div class="v">${fmtMoney(r.total)}</div><div class="s">kompaniya xarajatiga yozilgan</div></div>
        <div class="tile"><div class="k">Qabul kutilmoqda</div><div class="v">${fmtMoney(r.waiting)}</div></div></div>
      <div class="grid2">${sums(r.agents, 'Agent')}${sums(r.types, 'Tur')}</div>
      <div class="card table-wrap"><p class="muted">Turlari: Agent → <a href="#agent-expense-types">Xarajat turlari</a>. Qabul qilish: <a href="#closing">Agentdan qaytarish va to'lov</a>.</p><table><thead><tr><th>№</th><th>Sana</th><th>Agent</th><th>Turi</th><th>Izoh</th><th class="num">Summa</th><th>Holati</th><th></th></tr></thead><tbody>
      ${r.rows.map((x) => `<tr class="${x.status === 'cancelled' || x.status === 'rejected' ? 'voided' : ''}"><td>${x.number}</td><td>${dmy(x.day)}</td><td>${esc(x.agent)}</td><td>${esc(x.type)}</td><td class="muted">${esc(x.note ?? '')}${x.reject_reason ? `<div class="err">${esc(x.reject_reason)}</div>` : ''}</td>
        <td class="num"><b>${fmtMoney(x.amount)}</b></td><td>${evBadge(x.status)}</td><td>${x.status === 'sent' ? `<a href="#closing?day=${x.day}&agentId=${x.agent_id}">Ko'rish</a>` : x.status === 'accepted' && can('sales.manage') ? `<button class="ghost small" data-xcancel="${x.id}">Bekor qilish</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Bu davrda xarajat yo\'q</td></tr>'}
      </tbody></table></div>`;
  } else if (f.tab === 'cash') {
    const r = await salesApi('GET', `/reports/agent-cash?${qs}`);
    body = `<div class="card tiles">${[["Davr boshida", r.before], ["Do'konlardan tushdi", r.totals.payments], ['Kassaga topshirildi', 0 - r.totals.handed], ['Xarajat', 0 - r.totals.expense], ['Foyda olindi', 0 - r.totals.profit], ['Davr oxirida', r.after]]
        .map(([k, n]) => `<div class="tile"><div class="k">${k}</div><div class="v">${fmtMoney(n)}</div></div>`).join('')}</div>
      <div class="card table-wrap"><p class="muted">Agentlarning o'z kassasidagi hamma harakat. Kompaniya kassasi: <a href="#cash">Kassa</a>.</p><table><thead><tr><th>Vaqt</th><th>Agent</th><th>Nima</th><th>Izoh</th><th class="num">Summa</th></tr></thead><tbody>
      ${r.rows.map((x) => `<tr><td>${fmtDate(x.at)}</td><td>${esc(x.agent)}</td><td>${esc(x.label)}</td><td class="muted">${esc(x.note ?? '')}</td><td class="num"><b style="color:${x.amount > 0 ? 'var(--ok)' : 'var(--err)'}">${x.amount > 0 ? '+' : '−'}${fmtMoney(Math.abs(x.amount))}</b></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Bu davrda harakat yo\'q</td></tr>'}
      </tbody></table></div>`;
  } else if (f.tab === 'profit') {
    const r = await salesApi('GET', `/reports/agent-profit?${qs}`);
    const left = (n) => `<b${n < 0 ? ' class="err"' : ''}>${fmtMoney(n)}</b>`;
    body = `<div class="card tiles"><div class="tile"><div class="k">Davrda topilgan foyda</div><div class="v">${fmtMoney(r.total.earned)}</div></div><div class="tile"><div class="k">Davrda olingan foyda</div><div class="v">${fmtMoney(r.total.taken)}</div></div>
        <div class="tile"><div class="k">Shu paytgacha olingan</div><div class="v">${fmtMoney(r.total.taken_all)}</div><div class="s">jami topilgan ${fmtMoney(r.total.earned_all)}</div></div>
        <div class="tile"><div class="k">Hali olinmagan foyda</div><div class="v">${fmtMoney(r.total.left)}</div><div class="s">hozirgi holat</div></div></div>
      <div class="card table-wrap"><h2>Agentlar bo'yicha</h2><p class="muted">Agent o'z foydasini (do'konga sotgani − 1-narx) o'z kassasidan oladi. Bu faqat agent kassasini kamaytiradi: kompaniyaga qarzi, do'konlar qarzi va kompaniya foyda-zarari o'zgarmaydi.</p>
        <table><thead><tr><th>Agent</th><th class="num">Davrda topdi</th><th class="num">Davrda oldi</th><th class="num">Jami topgan</th><th class="num">Jami olgan</th><th class="num">Olinmagan</th><th class="num">Kassasida</th></tr></thead><tbody>
        ${r.agents.map((a) => `<tr><td><b>${esc(a.name)}</b></td><td class="num">${fmtMoney(a.earned)}</td><td class="num">${fmtMoney(a.taken)}</td><td class="num">${fmtMoney(a.earned_all)}</td><td class="num">${fmtMoney(a.taken_all)}</td><td class="num">${left(a.left)}</td><td class="num">${fmtMoney(a.cash)}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Agent yo\'q</td></tr>'}</tbody></table></div>
      <div class="card table-wrap"><h2>Foyda olish tarixi</h2><table><thead><tr><th>№</th><th>Vaqt</th><th>Agent</th><th>Izoh</th><th class="num">Summa</th><th>Holati</th><th></th></tr></thead><tbody>
        ${r.rows.map((x) => `<tr class="${x.status === 'cancelled' ? 'voided' : ''}"><td>${x.number}</td><td>${fmtDate(x.at)}</td><td>${esc(x.agent)}</td><td class="muted">${esc(x.note ?? '')}${x.cancel_reason ? `<div class="err">${esc(x.cancel_reason)}</div>` : ''}</td><td class="num"><b>−${fmtMoney(x.amount)}</b></td>
          <td>${x.status === 'cancelled' ? '<span class="badge error">Bekor</span>' : '<span class="badge sent">Olindi</span>'}</td><td>${x.status === 'done' && can('sales.manage') ? `<button class="ghost small" data-pcancel="${x.id}">Bekor qilish</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Bu davrda foyda olinmagan</td></tr>'}</tbody></table></div>`;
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
  } else if (f.tab === 'inv') {
    // konstruktor 56: the inventory's price never counts; profit = 2-narx sale − cost (costs only)
    const r = await salesApi('GET', `/inv/report?from=${f.from}&to=${f.to}${f.invType ? `&typeId=${f.invType}` : ''}`);
    const c = costs();
    body = `<div class="card tiles"><div class="tile"><div class="k">Savdo (2-narxda)</div><div class="v">${fmtMoney(r.sale)}</div><div class="s">${r.shops.length} ta inventarli do'kon</div></div>
      ${c ? `<div class="tile"><div class="k">Kompaniya foydasi</div><div class="v">${fmtMoney(r.profit)}</div><div class="s">savdo − tannarx</div></div>` : ''}</div>
      <div class="card table-wrap"><p class="muted">Davr: ${dmy(r.from)} — ${dmy(r.to)}. Agentlarning do'konlarga sotuvi, qaytarish ayirilgan. Inventar narxi bu yerga kirmaydi.</p>
      <table><thead><tr><th>Do'kon</th><th>Inventar</th><th class="num">Savdo</th>${c ? '<th class="num">Foyda</th>' : ''}</tr></thead><tbody>
      ${r.shops.map((x) => `<tr><td>${esc(x.name)}</td><td>${esc(x.type ?? '')}</td><td class="num">${fmtMoney(x.sale)}</td>${c ? `<td class="num">${fmtMoney(x.profit)}</td>` : ''}</tr>`).join('') || `<tr><td colspan="${c ? 4 : 3}" class="muted">Inventarli do'kon yo'q</td></tr>`}
      <tr style="background:var(--accent-soft)"><td><b>Inventarli, o'rtacha</b></td><td>—</td><td class="num">${fmtMoney(r.with_average.sale)}</td>${c ? `<td class="num">${fmtMoney(r.with_average.profit)}</td>` : ''}</tr>
      <tr><td><b>Inventarsiz, o'rtacha</b> <span class="muted">(${r.average.shops} ta do'kon)</span></td><td>—</td><td class="num">${fmtMoney(r.average.sale)}</td>${c ? `<td class="num">${fmtMoney(r.average.profit)}</td>` : ''}</tr>
      </tbody></table></div>`;
  }
  v.innerHTML = head + body;
  if (f.tab === 'inv') salesApi('GET', '/inv').then((x) => { const s = $('#invT', v); if (!s) return; s.innerHTML += x.types.map((t) => `<option value="${t.id}" ${String(t.id) === f.invType ? 'selected' : ''}>${esc(t.name)}</option>`).join(''); s.onchange = (e) => go({ invType: e.target.value }); }).catch(() => {});
  $$('[data-tab]', v).forEach((b) => { b.onclick = () => go({ tab: b.dataset.tab }); });
  $('#from', v)?.addEventListener('change', (e) => go({ from: e.target.value }));
  $('#to', v)?.addEventListener('change', (e) => go({ to: e.target.value }));
  $('#ag', v)?.addEventListener('change', (e) => go({ agentId: e.target.value }));
  $('#grp', v)?.addEventListener('change', (e) => go({ group: e.target.value }));
  $('#shop', v)?.addEventListener('change', (e) => go({ shopId: e.target.value }));
  $$('[data-xcancel]', v).forEach((b) => { b.onclick = act(async () => {
    const reason = prompt('Bekor qilish sababi (pul agent kassasiga, qarzi balansiga qaytadi):');
    if (!reason) return;
    await salesApi('POST', `/expenses/${b.dataset.xcancel}/cancel`, { reason });
    flash('Xarajat bekor qilindi');
    route();
  }); });
  $$('[data-pcancel]', v).forEach((b) => { b.onclick = act(async () => {
    const reason = prompt('Bekor qilish sababi (pul agent kassasiga qaytadi):');
    if (!reason) return;
    await salesApi('POST', `/profit-takes/${b.dataset.pcancel}/cancel`, { reason });
    flash('Foyda olish bekor qilindi');
    route();
  }); });
};

Object.assign(PAGE_PARENT, { 'agent-statement': 'agents', 'shop-prices': 'shops', 'shop-balances': 'shops', 'price-type': 'prices', customer: 'customers', counterparty: 'counterparties' });
GROUPS.splice(GROUPS.findIndex((g) => g[0] === 'stock') + 1, 0, ['cp', 'Kontragentlar'], ['sales', 'Savdo'], ['agent', 'Agent']);
const CP_VIEW = [...SALES_VIEW, 'staff.manage', 'stock.costs', 'sales.pos'];
PAGES.push(
  ['counterparties', 'Kontragentlar', CP_VIEW, 'cp'], ['customers', 'Mijozlar', [...SALES_VIEW, 'sales.pos'], 'cp'],
  ['prices', 'Narxlar', SALES_VIEW, 'sales'],
  ['agents', 'Agentlar', SALES_VIEW, 'agent'], ['shops', "Do'konlar", SALES_VIEW, 'agent'], ['orders', 'Buyurtmalar', SALES_VIEW, 'agent'],
  ['order-confirm', 'Buyurtmalarni tasdiqlash', ['sales.load', 'sales.manage'], 'agent'],
  ['loading', 'Agentga sotuv', [...SALES_VIEW, 'sales.load'], 'agent'], ['closing', "Agentdan qaytarish va to'lov", [...SALES_VIEW, 'sales.load', 'sales.cash'], 'agent'],
  ['agent-approve', "To'lov va xarajatlarni tasdiqlash", ['sales.cash', 'sales.manage'], 'agent'],
  ['crates', 'Savatlar', [...SALES_VIEW, 'sales.load'], 'agent'], ['agent-inv', 'Inventar', SALES_VIEW, 'agent'],
  ['agent-stock', 'Ombor va kassa', SALES_VIEW, 'agent'], ['agent-prices', 'Narxlar (1-narx, 2-narx)', SALES_VIEW, 'agent'], ['agent-expense-types', 'Xarajat turlari', SALES_VIEW, 'agent'], ['agent-perms', 'Agent ruxsatlari', SALES_VIEW, 'agent'], ['agent-push', 'Push xabarlar', SALES_VIEW, 'agent'], ['agent-updates', 'Ilova yangilanishlari', SALES_VIEW, 'agent'],
  ['agent-history', 'Amallar tarixi', SALES_VIEW, 'agent'], ['unvisited', "Borilmagan do'konlar", [...SALES_VIEW, 'reports.view'], 'agent'],
  ['vehicles', 'Mashinalar', SALES_VIEW, 'agent'], ['sales-reports', 'Hisobotlar', [...SALES_VIEW, 'reports.view'], 'agent'], ['sales-settings', 'Sozlamalar', SALES_VIEW, 'agent'],
);
