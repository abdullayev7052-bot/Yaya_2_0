'use strict';

// "Ta'minot" section of the panel: purchases from suppliers (the whole document to one
// chosen warehouse, FIFO lots, payments from any cashbox), returns to suppliers, and the
// suppliers (ta'minotchilar) with their balance. Talks to /api/erp/supply.
// Loaded after finance.js (it takes over the old "Yetkazib beruvchilar" page).

const supApi = (method, path, body) => api(method, path, body, '/api/erp/supply');
const SUP_VIEW = ['supply.view', 'supply.manage', 'finance.vendors'];
const supManage = () => can('supply.manage') || can('finance.vendors');
const SUP_ST = { posted: ['Bajarildi', 'sent'], cancelled: ['Bekor qilingan', 'error'] };
const supBadge = (s) => `<span class="badge ${SUP_ST[s]?.[1] ?? ''}">${SUP_ST[s]?.[0] ?? esc(s)}</span>`;
// balance of a supplier: positive = we owe them (qarzdorlik), negative = they owe us (haqdorlik)
const vendBal = (b) => (Math.abs(b) < 0.005 ? '<span class="muted">0</span>'
  : b > 0 ? `<b style="color:var(--err)">${fmtMoney(b)}</b> <span class="muted">biz qarzdormiz</span>` : `<b style="color:var(--ok)">${fmtMoney(-b)}</b> <span class="muted">bizga qarzdor</span>`);
const nowLocalInput = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

// ------------------------------------------------------------------ lists
function supplyList(type) {
  return async (v) => {
    const q = hashParams();
    const today = todayLocal();
    const f = { q: q.get('q') || '', from: q.get('from') || addDays(today, -30), to: q.get('to') || today, vendorId: q.get('vendorId') || '', status: q.get('status') || '' };
    const page = type === 'purchase' ? 'supply-purchases' : 'supply-returns';
    const [list, meta] = await Promise.all([supApi('GET', `/${type === 'purchase' ? 'purchases' : 'returns'}?${new URLSearchParams(Object.entries(f).filter(([, x]) => x))}`), supApi('GET', '/meta')]);
    const go = (patch) => setHash(page, { ...f, ...patch });
    const act2 = list.filter((d) => d.status === 'posted');
    v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2>${type === 'purchase' ? 'Xaridlar' : "Ta'minotchiga qaytarish"} <span class="muted">(${list.length})</span></h2>
        ${supManage() ? `<button id="new">+ Yaratish</button>` : ''}</div>
      <div class="row" style="margin-top:8px">
        <label>Qidirish<input id="q" value="${esc(f.q)}" placeholder="raqami yoki mahsulot"></label>
        <label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label>
        <label>Ta'minotchi<select id="vend"><option value="">Hammasi</option>${meta.vendors.map((x) => `<option value="${x.id}" ${String(x.id) === f.vendorId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
        <label>Holati<select id="st" data-plain><option value="">Hammasi</option><option value="posted" ${f.status === 'posted' ? 'selected' : ''}>Bajarildi</option><option value="cancelled" ${f.status === 'cancelled' ? 'selected' : ''}>Bekor qilingan</option></select></label>
      </div>
      <p class="muted" style="margin-bottom:0">Jami: <b>${fmtMoney(act2.reduce((a, d) => a + d.total, 0))}</b>${type === 'purchase' ? ` · to'langan <b>${fmtMoney(act2.reduce((a, d) => a + d.paid, 0))}</b>` : ''}</p></div>
      <div class="card table-wrap"><table><thead><tr><th>Raqami</th><th>Ta'minotchi</th><th>Sana</th><th>Mahsulotlar</th><th class="num">Jami miqdor</th>
        <th class="num">${type === 'purchase' ? "To'lanishi kerak" : 'Summa'}</th>${type === 'purchase' ? '<th class="num">To\'langan</th>' : '<th>Sabab</th>'}<th>Holati</th><th>Kim</th></tr></thead><tbody>
      ${list.map((d) => `<tr data-open="${d.id}" style="cursor:pointer" ${d.status === 'cancelled' ? 'class="muted"' : ''}><td><b>${esc(d.label)}</b></td><td>${esc(d.vendor ?? '')}</td><td>${fmtDate(d.doc_date)}</td>
        <td class="muted">${d.lines.slice(0, 3).map((l) => esc(l.product)).join(', ')}${d.lines.length > 3 ? ` +${d.lines.length - 3}` : ''}</td><td class="num">${fmtNum(d.qty, 3)}</td>
        <td class="num">${fmtMoney(d.total)}</td>${type === 'purchase' ? `<td class="num">${fmtMoney(d.paid)}</td>` : `<td class="muted">${esc(d.reason ?? d.note ?? '')}</td>`}
        <td>${supBadge(d.status)}</td><td class="muted">${esc((d.created_by ?? '').replace(/^user:/, ''))}</td></tr>`).join('') || '<tr><td colspan="9" class="muted">Bu davrda hujjat yo\'q</td></tr>'}
      </tbody></table></div>`;
    $('#new', v)?.addEventListener('click', () => setHash('supply-new', { type, vendorId: f.vendorId }));
    $('#q', v).onchange = (e) => go({ q: e.target.value.trim() });
    $('#from', v).onchange = (e) => go({ from: e.target.value });
    $('#to', v).onchange = (e) => go({ to: e.target.value });
    $('#vend', v).onchange = (e) => go({ vendorId: e.target.value });
    $('#st', v).onchange = (e) => go({ status: e.target.value });
    $$('[data-open]', v).forEach((tr) => { tr.onclick = () => setHash('supply-doc', { id: tr.dataset.open }); });
  };
}
views['supply-purchases'] = supplyList('purchase');
views['supply-returns'] = supplyList('vendor_return');

// ------------------------------------------------------------------ new purchase / return
views['supply-new'] = async (v) => {
  const q = hashParams();
  const type = q.get('type') === 'vendor_return' ? 'vendor_return' : 'purchase';
  const buy = type === 'purchase';
  let vendorId = q.get('vendorId') || '';
  let whId = '';
  const metaUrl = () => `/meta?${new URLSearchParams(Object.entries({ vendorId, warehouseId: whId }).filter(([, x]) => x))}`;
  let meta = await supApi('GET', metaUrl());
  const lines = []; // { productId, qty, price }
  const pays = [];  // { cashboxId, methodId, amount }
  const cashMethod = meta.methods.find((m) => m.name === 'Naqd')?.id ?? meta.methods[0]?.id ?? '';
  const prod = () => Object.fromEntries(meta.products.map((p) => [p.id, p]));
  v.innerHTML = `<p><a href="#${buy ? 'supply-purchases' : 'supply-returns'}">← ${buy ? 'Xaridlar' : 'Qaytarish'}</a></p>
    <div class="card"><h2>${buy ? 'Yangi xarid' : "Ta'minotchiga qaytarish"}</h2>
      <div class="row">
        <label>${buy ? 'Sana' : 'Vaqt'}<input type="datetime-local" id="date" value="${nowLocalInput()}" ${buy ? '' : 'disabled'}></label>
        <label style="flex:2">Ta'minotchi<select id="vend"><option value="">— tanlang —</option>${meta.vendors.map((x) => `<option value="${x.id}" ${String(x.id) === vendorId ? 'selected' : ''}>${esc(x.name)}${x.phone ? ` · ${esc(x.phone)}` : ''}</option>`).join('')}</select></label>
        ${!meta.warehouses.length ? '' : `<label style="flex:2">${buy ? 'Qaysi omborga' : 'Qaysi ombordan'}<select id="wh"><option value="">— omborni tanlang —</option>${meta.warehouses.map((w) => `<option value="${w.id}">${esc(w.name)}</option>`).join('')}</select></label>`}
        ${buy ? '' : '<label style="flex:2">Sabab<input id="reason" placeholder="masalan: singan, sifatsiz"></label>'}
      </div>${meta.warehouses.length ? `<p class="muted" style="margin:6px 0 0">Bitta hujjat — bitta ombor: hamma mahsulot ${buy ? 'shu omborga kiradi' : 'shu ombordan chiqadi'}.</p>` : ''}</div>
    <div class="card"><div id="lines"></div>
      <label style="margin-top:8px">Mahsulot qo'shish<select id="addP"><option value="">— qidiring yoki tanlang —</option></select></label></div>
    ${buy ? '<div class="card"><h2>To\'lov</h2><div id="pays"></div><button class="ghost small" id="addPay" style="margin-top:8px">+ To\'lov qo\'shish</button><p class="muted" style="margin:6px 0 0">To\'lanmagan qismi ta\'minotchiga qarz bo\'lib yoziladi. Istalgan kassadan (agentlar kassasidan ham) to\'lash mumkin.</p></div>' : ''}
    <div class="card"><label>Izoh<input id="note"></label></div>
    <div class="card" style="position:sticky;bottom:0;z-index:2"><div class="row" style="justify-content:space-between;align-items:center">
      <div class="tiles" id="sum" style="flex:1;margin:0"></div>
      <div class="row"><button class="ghost" id="cancel">Bekor qilish</button><button id="save">Saqlash</button></div></div><p class="err" id="err"></p></div>`;
  const fillAdd = () => {
    const used = new Set(lines.map((l) => l.productId));
    $('#addP', v).innerHTML = `<option value="">— qidiring yoki tanlang —</option>${meta.products.filter((p) => !used.has(p.id)).map((p) => `<option value="${p.id}">${esc(p.name)} · ${fmtNum(p.stock, 3)} ${esc(p.unit)}</option>`).join('')}`;
  };
  const vendor = () => meta.vendors.find((x) => String(x.id) === String(vendorId));
  const total = () => lines.reduce((a, l) => a + (Number(l.qty) || 0) * (Number(l.price) || 0), 0);
  const paid = () => pays.reduce((a, p) => a + (Number(p.amount) || 0), 0);
  const drawSum = () => {
    const bal = vendor()?.balance ?? 0; const t = total(); const pd = buy ? paid() : 0;
    const next = buy ? bal + t - pd : bal - t;
    const tile = (k, val, color) => `<div class="tile"><div class="k">${k}</div><div class="v" style="font-size:18px;${color ? `color:${color}` : ''}">${fmtMoney(val)}</div></div>`;
    $('#sum', v).innerHTML = tile('Balans', bal) + tile('Summa', t) + (buy ? tile("To'landi", pd) + tile('Qarz', t - pd, t - pd > 0.005 ? 'var(--err)' : '') : '') + tile('Keyingi balans', next);
  };
  const drawLines = () => {
    const P = prod();
    $('#lines', v).innerHTML = lines.length ? `<div class="table-wrap"><table><thead><tr><th>Nomi</th><th>Birlik</th><th class="num">${whId ? 'Shu omborda' : 'Mavjud miqdori'}</th><th class="num">Miqdor</th>
      <th class="num">${buy ? 'Kirim narxi' : 'Narx'}</th><th class="num">Jami</th><th></th></tr></thead><tbody>
      ${lines.map((l, i) => { const p = P[l.productId]; return `<tr data-i="${i}"><td><b>${esc(p?.name ?? l.productId)}</b></td><td>${esc(p?.unit ?? '')}</td><td class="num">${fmtNum(p?.stock ?? 0, 3)}</td>
        <td class="num"><input data-k="qty" type="number" min="0" step="any" value="${esc(l.qty)}" style="width:100px"></td>
        <td class="num"><input data-k="price" type="number" min="0" step="any" value="${esc(l.price)}" style="width:110px">${p?.last_price != null ? `<div class="muted" style="font-size:12px">oxirgi: ${fmtMoney(p.last_price)}</div>` : ''}</td>
        <td class="num" data-sum="${i}">${fmtMoney((Number(l.qty) || 0) * (Number(l.price) || 0))}</td><td><button class="ghost small" data-del="${i}">✕</button></td></tr>`; }).join('')}</tbody></table></div>`
      : `<p class="muted">Mahsulot qo'shing (pastdagi qidiruvdan).${buy ? '' : ' Narx — shu ta\'minotchidan oxirgi xarid narxi, o\'zgartirish mumkin.'}</p>`;
    fillAdd(); drawSum();
  };
  const drawPays = () => {
    if (!buy) return;
    $('#pays', v).innerHTML = pays.map((p, i) => `<div class="row" data-pi="${i}" style="align-items:end">
      <label>Kassa<select data-pk="cashboxId" data-plain>${meta.cashboxes.map((c) => `<option value="${c.id}" ${String(c.id) === String(p.cashboxId) ? 'selected' : ''}>${esc(c.name)} — ${fmtMoney(c.balance)}</option>`).join('')}</select></label>
      <label>To'lov turi<select data-pk="methodId" data-plain>${meta.methods.map((m) => `<option value="${m.id}" ${String(m.id) === String(p.methodId) ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
      <label>Summa<input data-pk="amount" type="number" min="0" step="any" value="${esc(p.amount)}"></label><button class="ghost small" data-pdel="${i}">✕</button></div>`).join('') || '<p class="muted" style="margin:0">To\'lov yo\'q — hammasi qarzga.</p>';
    drawSum();
  };
  drawLines(); drawPays();
  if ($('#wh', v)) $('#wh', v).onchange = act(async (e) => { whId = e.target.value; meta = await supApi('GET', metaUrl()); drawLines(); });
  $('#vend', v).onchange = act(async (e) => {
    vendorId = e.target.value;
    meta = await supApi('GET', metaUrl());
    if (!buy) for (const l of lines) { const p = prod()[l.productId]; if (p?.last_price != null && l.price === '') l.price = p.last_price; }
    drawLines();
  });
  $('#addP', v).onchange = (e) => {
    const id = Number(e.target.value);
    if (!id) return;
    const p = prod()[id];
    lines.push({ productId: id, qty: '', price: p?.last_price ?? '' });
    drawLines();
    setTimeout(() => $(`tr[data-i="${lines.length - 1}"] input[data-k=qty]`, v)?.focus(), 0);
  };
  $('#lines', v).oninput = (e) => {
    const tr = e.target.closest('tr[data-i]');
    if (!tr || !e.target.dataset.k) return;
    const l = lines[tr.dataset.i]; l[e.target.dataset.k] = e.target.value;
    $(`[data-sum="${tr.dataset.i}"]`, v).textContent = fmtMoney((Number(l.qty) || 0) * (Number(l.price) || 0));
    drawSum();
  };
  $('#lines', v).onclick = (e) => { const b = e.target.closest('[data-del]'); if (b) { lines.splice(Number(b.dataset.del), 1); drawLines(); } };
  if (buy) {
    $('#addPay', v).onclick = () => { pays.push({ cashboxId: meta.cashboxes[0]?.id ?? '', methodId: cashMethod, amount: Math.max(0, Math.round((total() - paid()) * 100) / 100) || '' }); drawPays(); };
    $('#pays', v).oninput = (e) => { const row = e.target.closest('[data-pi]'); if (row && e.target.dataset.pk) { pays[row.dataset.pi][e.target.dataset.pk] = e.target.value; drawSum(); } };
    $('#pays', v).onchange = $('#pays', v).oninput;
    $('#pays', v).onclick = (e) => { const b = e.target.closest('[data-pdel]'); if (b) { pays.splice(Number(b.dataset.pdel), 1); drawPays(); } };
  }
  $('#cancel', v).onclick = () => setHash(buy ? 'supply-purchases' : 'supply-returns', {});
  $('#save', v).onclick = act(async () => {
    $('#err', v).textContent = '';
    if (!whId && meta.warehouses.length) { $('#err', v).textContent = 'Omborni tanlang'; return; }
    const body = { uuid: crypto.randomUUID(), vendorId: Number(vendorId), warehouseId: Number(whId) || null, note: $('#note', v).value || null,
      lines: lines.map((l) => ({ productId: l.productId, qty: Number(l.qty), price: l.price === '' ? null : Number(l.price) })) };
    if (buy) {
      body.date = new Date($('#date', v).value).toISOString();
      body.payments = pays.filter((p) => Number(p.amount) > 0).map((p) => ({ cashboxId: Number(p.cashboxId), methodId: Number(p.methodId) || null, amount: Number(p.amount) }));
    } else body.reason = $('#reason', v).value;
    try {
      const d = await supApi('POST', buy ? '/purchases' : '/returns', body);
      flash(`${d.label} saqlandi`);
      setHash('supply-doc', { id: d.id });
    } catch (ex) { $('#err', v).textContent = ex.message; }
  });
};

// ------------------------------------------------------------------ one document
views['supply-doc'] = async (v) => {
  const d = await supApi('GET', `/docs/${hashParams().get('id')}`);
  const back = d.type === 'vendor_return' ? ['supply-returns', 'Qaytarish'] : d.type === 'purchase' ? ['supply-purchases', 'Xaridlar'] : ['vendors', "Ta'minotchilar"];
  v.innerHTML = `<p><a href="#${back[0]}">← ${back[1]}</a></p>
    <div class="card"><div class="row" style="justify-content:space-between"><h2>${esc(d.type_label)} ${esc(d.label)} ${supBadge(d.status)}</h2>
      ${supManage() && d.status === 'posted' ? '<button class="ghost danger" id="cancelDoc">Bekor qilish</button>' : ''}</div>
      <p>Ta'minotchi: <a href="#vendor?id=${d.vendor_id}"><b>${esc(d.vendor ?? '')}</b></a>${d.warehouse ? ` · Ombor: <b>${esc(d.warehouse)}</b>` : ''} · ${fmtDate(d.doc_date)} · ${esc((d.created_by ?? '').replace(/^user:/, ''))}</p>
      ${d.reason ? `<p>Sabab: ${esc(d.reason)}</p>` : d.note ? `<p class="muted">${esc(d.note)}</p>` : ''}
      ${d.status === 'cancelled' ? `<p class="err">Bekor qilindi: ${esc(d.cancel_reason ?? '')} (${esc((d.cancelled_by ?? '').replace(/^user:/, ''))}, ${fmtDate(d.cancelled_at)})</p>` : ''}</div>
    ${d.lines.length ? `<div class="card table-wrap"><table><thead><tr><th>Mahsulot</th><th>Ombori</th><th class="num">Miqdor</th><th class="num">Narx</th><th class="num">Jami</th>${d.type === 'vendor_return' && costs() ? '<th class="num">Tannarx</th>' : ''}</tr></thead><tbody>
      ${d.lines.map((l) => `<tr><td>${esc(l.product)}</td><td class="muted">${esc(l.warehouse ?? '')}</td><td class="num">${fmtNum(l.qty, 3)} ${esc(l.unit)}</td><td class="num">${fmtMoney(l.price)}</td><td class="num">${fmtMoney(l.sum)}</td>
        ${d.type === 'vendor_return' && costs() ? `<td class="num">${fmtMoney((l.unit_cost ?? 0) * l.qty)}</td>` : ''}</tr>`).join('')}
      <tr><td colspan="4"><b>Jami</b></td><td class="num"><b>${fmtMoney(d.total)}</b></td>${d.type === 'vendor_return' && costs() ? `<td class="num">${fmtMoney(d.cost)}</td>` : ''}</tr></tbody></table></div>` : ''}
    <div class="card"><div class="tiles">
      <div class="tile"><div class="k">Balans (oldin)</div><div class="v" style="font-size:18px">${fmtMoney(d.balance_before)}</div></div>
      <div class="tile"><div class="k">Summa</div><div class="v" style="font-size:18px">${fmtMoney(d.total)}</div></div>
      ${d.type === 'purchase' ? `<div class="tile"><div class="k">To'landi</div><div class="v" style="font-size:18px">${fmtMoney(d.paid)}</div><div class="s">${d.payments.map((p) => `${esc(p.cashbox ?? '')} ${fmtMoney(p.amount)}`).join(', ')}</div></div>
        <div class="tile"><div class="k">Qarz</div><div class="v" style="font-size:18px">${fmtMoney(d.total - d.paid)}</div></div>` : ''}
      <div class="tile"><div class="k">Keyingi balans</div><div class="v" style="font-size:18px">${fmtMoney(d.balance_after)}</div></div></div></div>`;
  $('#cancelDoc', v)?.addEventListener('click', () => openForm({ title: `${d.label} — bekor qilish`, danger: true, submit: 'Bekor qilish',
    intro: `<p class="muted">${d.type === 'purchase' ? "Mahsulot ombordan chiqadi, to'lovlar o'z kassasiga qaytadi, ta'minotchi balansi avvalgi holiga keladi. Mahsulot ishlatilgan bo'lsa bekor qilib bo'lmaydi."
      : d.type === 'vendor_return' ? "Mahsulot o'z omboriga qaytib tushadi, ta'minotchi balansi avvalgi holiga keladi." : "To'lov kassaga qaytadi, ta'minotchi balansi avvalgi holiga keladi."}</p>`,
    fields: [{ name: 'reason', label: 'Sabab', required: true }], onSubmit: async (x) => { await supApi('POST', `/docs/${d.id}/cancel`, x); flash('Bekor qilindi'); } }));
};

// ------------------------------------------------------------------ suppliers
function supplierForm(x = null) {
  let cpId = () => null;
  openForm({ title: x ? `${x.name} — tahrirlash` : "Yangi ta'minotchi",
    fields: [{ name: 'name', label: 'Nomi', value: x?.name, required: true }, { name: 'phone', label: 'Telefon', value: x?.phone, inputmode: 'tel' },
      { name: 'note', label: 'Izoh (manzil, mahsulotlari...)', value: x?.note }, ...(x ? [{ name: 'active', label: 'Faol', type: 'checkbox', value: !!x.active }] : [])],
    onSubmit: async (d) => { await (x ? supApi('PUT', `/vendors/${x.id}`, d) : supApi('POST', '/vendors', { ...d, cpId: cpId() })); flash('Saqlandi'); } });
  if (x) cpLock(x.cp_id); else cpId = cpPicker('vendor');
}
async function supplierPay(vendor) {
  const meta = await supApi('GET', '/meta');
  openForm({ title: `${vendor.name} — to'lov`, submit: "To'lash",
    intro: `<p class="muted">Hozirgi balans: ${vendBal(vendor.balance)}</p>`,
    fields: [{ name: 'cashboxId', label: 'Kassa', type: 'select', options: meta.cashboxes.map((c) => [c.id, `${c.name} — ${fmtMoney(c.balance)}`]) },
      { name: 'methodId', label: "To'lov turi", type: 'select', options: meta.methods.map((m) => [m.id, m.name]) },
      { name: 'amount', label: 'Summa', type: 'number', step: 'any', min: 0, required: true, value: vendor.balance > 0 ? vendor.balance : '' }, { name: 'note', label: 'Izoh' }],
    onSubmit: async (d) => { await supApi('POST', `/vendors/${vendor.id}/pay`, { ...d, uuid: crypto.randomUUID(), cashboxId: Number(d.cashboxId), methodId: Number(d.methodId), amount: Number(d.amount) }); flash("To'lov saqlandi"); } });
}
views.vendors = async (v) => {
  const q = hashParams().get('q') || '';
  const list = await supApi('GET', `/vendors?all=1${q ? `&q=${encodeURIComponent(q)}` : ''}`);
  const m = supManage();
  const owe = list.filter((x) => x.balance > 0).reduce((a, x) => a + x.balance, 0);
  v.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2>Ta'minotchilar <span class="muted">(${list.length})</span></h2>${m ? '<button id="newV">+ Qo\'shish</button>' : ''}</div>
      <div class="row" style="margin-top:8px"><label>Qidirish<input id="q" value="${esc(q)}" placeholder="nomi yoki telefon"></label>
        <p class="muted" style="margin:0;align-self:end">Biz ta'minotchilarga qarzdormiz: <b>${fmtMoney(owe)}</b></p></div></div>
    <div class="card table-wrap"><table><thead><tr><th>Nomi</th><th>Telefon</th><th>Balans</th><th class="num">Xaridlar soni</th><th>Oxirgi xarid</th><th></th></tr></thead><tbody>
    ${list.map((x) => `<tr ${x.active ? '' : 'class="muted"'}><td><a href="#vendor?id=${x.id}"><b>${esc(x.name)}</b></a>${x.active ? '' : ' (nofaol)'}<div class="muted">${esc(x.note ?? '')}</div></td><td>${esc(x.phone ?? '')}</td>
      <td>${vendBal(x.balance)}</td><td class="num">${x.purchases}</td><td>${x.last_purchase ? fmtDate(x.last_purchase).slice(0, 10) : '—'}</td>
      <td class="row">${m ? `<button class="small" data-buy="${x.id}">Xarid</button><button class="ghost small" data-pay="${x.id}">To'lov</button><button class="ghost small" data-edit="${x.id}">Tahrirlash</button>
        ${x.can_delete ? `<button class="ghost small" data-del="${x.id}" title="O'chirish">🗑</button>` : ''}` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Ta\'minotchi yo\'q</td></tr>'}
    </tbody></table></div>`;
  $('#q', v).onchange = (e) => setHash('vendors', { q: e.target.value.trim() });
  $('#newV', v)?.addEventListener('click', () => supplierForm());
  $$('[data-edit]', v).forEach((b) => { b.onclick = () => supplierForm(list.find((x) => x.id === Number(b.dataset.edit))); });
  $$('[data-pay]', v).forEach((b) => { b.onclick = act(() => supplierPay(list.find((x) => x.id === Number(b.dataset.pay)))); });
  $$('[data-buy]', v).forEach((b) => { b.onclick = () => setHash('supply-new', { type: 'purchase', vendorId: b.dataset.buy }); });
  $$('[data-del]', v).forEach((b) => { b.onclick = act(async () => {
    const x = list.find((y) => y.id === Number(b.dataset.del));
    if (!confirm(`"${x.name}" o'chirilsinmi?`)) return;
    await supApi('DELETE', `/vendors/${x.id}`);
    flash("O'chirildi");
    route();
  }); });
};
// One supplier: balance, statement (akt-sverka), documents.
views.vendor = async (v) => {
  const x = await supApi('GET', `/vendors/${hashParams().get('id')}`);
  const KIND = { purchase: 'Xarid', payment: "To'lov", return: 'Qaytarish', reversal: 'Bekor qilindi' };
  const m = supManage();
  v.innerHTML = `<p><a href="#vendors">← Ta'minotchilar</a></p>
    <div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">${esc(x.name)}</h2>
      ${m ? `<div class="row"><button id="buy">Xarid</button><button class="ghost" id="ret">Qaytarish</button><button class="ghost" id="pay">To'lov</button><button class="ghost" id="edit">Tahrirlash</button></div>` : ''}</div>
      <p>${esc(x.phone ?? '')} ${x.note ? `· ${esc(x.note)}` : ''}</p>
      <p>Balans: ${vendBal(x.balance)} · boshlang'ich ${fmtMoney(x.opening)}</p></div>
    <div class="card table-wrap"><h2>Akt-sverka</h2><table><thead><tr><th>Vaqt</th><th>Amal</th><th class="num">Summa</th><th class="num">Balans</th></tr></thead><tbody>
      ${x.entries.map((e) => `<tr><td>${fmtDate(e.at)}</td><td>${esc(KIND[e.kind] ?? e.kind)}</td><td class="num">${e.amount > 0 ? '+' : ''}${fmtMoney(e.amount)}</td><td class="num">${fmtMoney(e.balance)}</td></tr>`).join('')}
      <tr><td colspan="3" class="muted">Boshlang'ich balans</td><td class="num">${fmtMoney(x.opening)}</td></tr></tbody></table></div>
    <div class="card table-wrap"><h2>Hujjatlar</h2><table><tbody>${x.docs.map((d) => `<tr data-open="${d.id}" style="cursor:pointer" class="${d.status === 'cancelled' ? 'muted' : ''}"><td><b>${esc(d.label)}</b></td><td>${esc(d.type_label)}</td><td>${fmtDate(d.doc_date)}</td>
      <td class="muted">${d.lines.map((l) => `${esc(l.product)} ${fmtNum(l.qty, 3)} × ${fmtMoney(l.price)}`).join(', ')}</td><td class="num">${fmtMoney(d.total)}</td><td>${supBadge(d.status)}</td></tr>`).join('') || '<tr><td class="muted">Yo\'q</td></tr>'}</tbody></table></div>`;
  const me = { id: x.id, name: x.name, balance: x.balance };
  $('#buy', v)?.addEventListener('click', () => setHash('supply-new', { type: 'purchase', vendorId: x.id }));
  $('#ret', v)?.addEventListener('click', () => setHash('supply-new', { type: 'vendor_return', vendorId: x.id }));
  $('#pay', v)?.addEventListener('click', act(() => supplierPay(me)));
  $('#edit', v)?.addEventListener('click', () => supplierForm({ ...x, opening_balance: x.opening_balance }));
  $$('[data-open]', v).forEach((tr) => { tr.onclick = () => setHash('supply-doc', { id: tr.dataset.open }); });
};

// the old "Yetkazib beruvchilar" page of Moliya becomes "Ta'minotchilar" here
{
  const i = PAGES.findIndex((p) => p[0] === 'vendors');
  if (i >= 0) PAGES.splice(i, 1);
}
GROUPS.splice(GROUPS.findIndex((g) => g[0] === 'stock') + 1, 0, ['supply', "Ta'minot"]);
PAGES.push(
  ['supply-purchases', 'Xaridlar', SUP_VIEW, 'supply'], ['supply-returns', 'Qaytarish', SUP_VIEW, 'supply'], ['vendors', "Ta'minotchilar", SUP_VIEW, 'supply'],
);
Object.assign(PAGE_PARENT, { 'supply-new': 'supply-purchases', 'supply-doc': 'supply-purchases', vendor: 'vendors' });
