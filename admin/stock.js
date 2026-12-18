'use strict';

// Ombor (warehouse) section of the panel: stock on hand, documents, warehouses,
// nomenclature, alerts, reference lists and Excel import. Talks to /api/erp.
// Loaded after app.js and uses its helpers (api, openForm, flash, esc, fmt*...).
// Sums are shown only with stock.costs; the server strips them for everyone else anyway.

const erp = (method, path, body) => api(method, path, body, '/api/erp');
const costs = () => can('stock.costs');
const fmtQty = (n) => fmtNum(n, 3);
const DOC_STATUS = {
  draft: ['Qoralama', 'pending'], sent: ['Qabul kutmoqda', 'pending'], posted: ['O\'tkazilgan', 'sent'],
  rejected: ['Rad etilgan', 'error'], cancelled: ['Bekor qilingan', 'error'],
};
const docBadge = (s) => `<span class="badge ${DOC_STATUS[s]?.[1] ?? ''}">${DOC_STATUS[s]?.[0] ?? esc(s)}</span>`;
const STOCK_TABS = [
  ['qoldiq', 'Qoldiqlar'], ['tannarx', 'Mahsulotlar tannarxi', 'stock.costs'], ['tannarxozgar', "Tannarxni o'zgartirish", 'stock.costs'], ['hujjat', 'Hujjatlar'], ['ombor', 'Omborlar'], ['mahsulot', 'Mahsulotlar'],
  ['oxliq', 'Oxliq'], ['ogoh', 'Ogohlantirishlar'], ['bildir', 'Bildirishnomalar', 'stock.manage'], ['sozlama', 'Sozlamalar'], ['import', 'Excel import'],
];

let erpMeta = null;
async function loadMeta(force = false) {
  if (!erpMeta || force) erpMeta = await erp('GET', '/meta');
  return erpMeta;
}
const holderValue = (h) => (h?.warehouseId ? `w:${h.warehouseId}` : h?.userId ? `u:${h.userId}` : '');
const parseHolderValue = (v) => {
  const [t, id] = String(v || '').split(':');
  if (t === 'w') return { warehouseId: Number(id) };
  if (t === 'u') return { userId: Number(id) };
  return null;
};
// Places: warehouses and stages (nothing is "in a person's hands" any more).
const holderOptions = (m, { empty = null } = {}) => [
  ...(empty ? [`<option value="">${esc(empty)}</option>`] : []),
  `<optgroup label="Omborlar">${m.warehouses.filter((w) => !w.is_stage).map((w) => `<option value="w:${w.id}">${esc(w.name)}</option>`).join('')}</optgroup>`,
  `<optgroup label="Bosqichlar">${m.warehouses.filter((w) => w.is_stage).map((w) => `<option value="w:${w.id}">${esc(w.name)}</option>`).join('')}</optgroup>`,
].join('');
// Places an inventory count / Ko'chirish may use: warehouses plus the Tayyor mahsulot and Vozvrat ombori.
const countOptions = (m, { empty = null, inv = false } = {}) => [
  ...(empty ? [`<option value="">${esc(empty)}</option>`] : []),
  ...m.warehouses.filter((w) => (inv ? w.inv : w.count)).map((w) => `<option value="w:${w.id}">${esc(w.name)}</option>`),
].join('');
const optionsHtml = (list, value) => list.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(value ?? '') ? 'selected' : ''}>${esc(t)}</option>`).join('');

function tabsHtml(active) {
  // one common stock: no "Omborlar" tab
  return `<div class="presets" style="margin-bottom:16px">${STOCK_TABS.filter((x) => (!x[2] || can(x[2])) && !(x[0] === 'ombor' && erpMeta?.common)).map(([k, t]) => `<button class="ghost small ${k === active ? 'on' : ''}" data-tab="${k}">${t}</button>`).join('')}</div>`;
}

// ------------------------------------------------------------------ line editor dialog
// One dialog for every document type. opts: { type, doc (existing draft), title }.
// Inventarizatsiya of the one common stock: the whole of it, or only chosen product kinds.
// Every product is listed with its book quantity; only what is typed is counted.
async function openCount(doc = null) {
  const [m, products, st] = await Promise.all([loadMeta(true), erp('GET', '/products?stock=1'), erp('GET', `/stock?warehouseId=${erpMeta.common.store}`)]);
  const dlg = $('#dlg');
  const ST = { finished: ['new', 'expired'], pack: ['new', 'washed'], label: ['new', 'washed'] };
  const kinds = Object.entries(m.productKinds).filter(([k]) => k !== 'milk');
  const book = {}; const held = {};
  for (const x of st.rows) {
    book[`${x.product_id}:new`] = x.qty - (x.expired_qty ?? 0) - (x.washed_qty ?? 0) - (x.reserved ?? 0);
    book[`${x.product_id}:washed`] = x.washed_qty ?? 0; book[`${x.product_id}:expired`] = x.expired_qty ?? 0;
    if (x.reserved > 0) held[x.product_id] = x.reserved;
  }
  const b = (k) => Math.round((book[k] ?? 0) * 1000) / 1000;
  const cnt = Object.fromEntries((doc?.lines ?? []).filter((l) => l.sort !== 9999).map((l) => [`${l.product_id}:${l.status ?? 'new'}`, String(l.qty)]));
  const f = { part: !!doc?.kinds, kinds: new Set(doc?.kinds ?? []), q: '', all: false, zero: doc?.mode === 'full' };
  dlg.innerHTML = `<form method="dialog" style="width:min(820px, calc(100vw - 32px))"><h2>Inventarizatsiya${doc ? ` — ${esc(doc.label)}` : ''}</h2>
    <div class="presets"><button type="button" class="ghost small" data-part="0">To'liq</button><button type="button" class="ghost small" data-part="1">Qisman — mahsulot turlari bo'yicha</button></div>
    <div class="presets" id="cKinds"></div>
    <div class="row" style="align-items:end"><label style="flex:2">Qidirish<input id="cq" type="search" placeholder="Mahsulot nomi"></label>
      <label>Sanalmagan mahsulotlar<select id="cz" data-plain>${optionsHtml([['0', "O'zgarmaydi"], ['1', "Yo'q deb yoziladi (0)"]], f.zero ? '1' : '0')}</select></label></div>
    <label style="display:flex;gap:8px;align-items:center;color:var(--text)"><input type="checkbox" id="ca" style="width:auto"> Hisobda yo'q holatlarni ham ko'rsatish (yuvilgan idish, muddati o'tgan mahsulot)</label>
    <div class="table-wrap" style="max-height:50vh;overflow:auto"><table><thead><tr><th>Mahsulot</th><th>Holati</th><th class="num">Hisobda</th><th class="num">Sanalgan</th></tr></thead><tbody id="cRows"></tbody></table></div>
    <p class="muted" id="cSum" style="margin:0"></p>
    <label>Izoh<input name="note" value="${esc(doc?.note ?? '')}"></label><p class="err" id="dlgErr"></p>
    <div class="actions"><button type="button" class="ghost" value="cancel">Bekor</button><button type="button" class="ghost" id="cDraft">Qoralama saqlash</button><button value="ok">Farqlarni ko'rish va o'tkazish</button></div></form>`;
  dlg.style.width = 'min(860px, calc(100vw - 32px))';
  const inScope = (p) => !f.part || f.kinds.has(p.kind);
  const keysOf = (p) => (ST[p.kind] ?? ['new']).map((s) => [`${p.id}:${s}`, s]);
  const typed = () => products.filter(inScope).flatMap((p) => keysOf(p).filter(([k]) => cnt[k] !== undefined && cnt[k] !== '').map(([k, s]) => ({ productId: p.id, qty: Number(cnt[k]), status: s })));
  const missing = () => products.filter(inScope).flatMap(keysOf).filter(([k]) => Math.abs(b(k)) > 0.0005 && (cnt[k] === undefined || cnt[k] === '')).length;
  const sum = () => { const n = missing(); $('#cSum', dlg).textContent = `Sanalgan: ${typed().length} · hisobda bor, hali sanalmagan: ${n}${n ? (f.zero ? " — ular 0 bo'ladi" : " — ular o'zgarmaydi") : ''}`; };
  const draw = () => {
    $$('[data-part]', dlg).forEach((x) => x.classList.toggle('on', (x.dataset.part === '1') === f.part));
    $('#cKinds', dlg).innerHTML = f.part ? kinds.map(([k, t]) => `<button type="button" class="ghost small ${f.kinds.has(k) ? 'on' : ''}" data-kind="${k}">${esc(t)}</button>`).join('') : '';
    const q = f.q.trim().toLowerCase();
    $('#cRows', dlg).innerHTML = kinds.map(([k, t]) => {
      const rows = products.filter((p) => p.kind === k && inScope(p) && (!q || p.name.toLowerCase().includes(q)))
        .flatMap((p) => keysOf(p).filter(([key, s]) => s === 'new' || f.all || cnt[key] || Math.abs(b(key)) > 0.0005).map(([key, s]) => `<tr><td>${esc(p.name)}</td><td class="muted">${esc(m.lotStatuses[s])}</td>
          <td class="num" ${b(key) < 0 ? 'style="color:var(--err)"' : ''}>${fmtQty(b(key))} ${esc(p.unit)}${s === 'new' && held[p.id] ? `<div class="muted" style="font-size:12px">+ ${fmtQty(held[p.id])} ochiq partiyada</div>` : ''}</td>
          <td class="num"><input data-c="${key}" type="number" min="0" step="any" value="${esc(cnt[key] ?? '')}" style="width:110px"></td></tr>`));
      return rows.length ? `<tr><td colspan="4"><b>${esc(t)}</b></td></tr>${rows.join('')}` : '';
    }).join('') || `<tr><td colspan="4" class="muted">${f.part && !f.kinds.size ? 'Yuqoridan mahsulot turini tanlang.' : 'Mahsulot topilmadi.'}</td></tr>`;
    sum();
  };
  draw();
  dlg.onclick = null;
  $$('[data-part]', dlg).forEach((x) => { x.onclick = () => { f.part = x.dataset.part === '1'; draw(); }; });
  $('#cKinds', dlg).onclick = (e) => { const k = e.target.dataset.kind; if (!k) return; if (f.kinds.has(k)) f.kinds.delete(k); else f.kinds.add(k); draw(); };
  $('#cq', dlg).oninput = (e) => { f.q = e.target.value; draw(); };
  $('#cq', dlg).onkeydown = (e) => { if (e.key === 'Enter') e.preventDefault(); };
  $('#cz', dlg).onchange = (e) => { f.zero = e.target.value === '1'; sum(); };
  $('#ca', dlg).onchange = (e) => { f.all = e.target.checked; draw(); };
  $('#cRows', dlg).oninput = (e) => { if (e.target.dataset.c) { cnt[e.target.dataset.c] = e.target.value; sum(); } };
  // Enter goes to the next product, not to saving
  $('#cRows', dlg).onkeydown = (e) => { if (e.key !== 'Enter') return; e.preventDefault(); const all = $$('[data-c]', dlg); all[all.indexOf(e.target) + 1]?.focus(); };
  $('button[value=cancel]', dlg).onclick = () => dlg.close();
  const form = $('form', dlg);
  const save = async () => {
    if (f.part && !f.kinds.size) throw new Error('Mahsulot turini tanlang');
    const body = { lines: typed(), mode: f.zero ? 'full' : 'partial', kinds: f.part ? [...f.kinds] : [], note: form.elements.note.value || null };
    if (!body.lines.length) throw new Error('Kamida bitta mahsulotni sanang');
    if (doc) return erp('PUT', `/docs/${doc.id}`, body);
    doc = await erp('POST', '/docs', { type: 'inventory', uuid: crypto.randomUUID?.(), ...body });
    return doc;
  };
  const err = (e) => { $('#dlgErr').textContent = e.message; };
  $('#cDraft', dlg).onclick = async () => { try { const d = await save(); dlg.close(); flash(`${d.label} qoralama saqlandi`); setHash('stock-doc', { id: d.id }); route(); } catch (e) { err(e); } };
  form.onsubmit = async (e) => { e.preventDefault(); try { const d = await save(); dlg.close(); await inventoryPost(d.id); } catch (ex) { err(ex); } };
  dlg.showModal();
}

async function openDocForm(type, { doc = null, preset = {} } = {}) {
  const m = await loadMeta(true);
  if (type === 'inventory' && m.common) return openCount(doc);
  const products = await erp('GET', '/products?stock=1');
  const dlg = $('#dlg');
  const t = { opening: 'Boshlang\'ich qoldiq', transfer: 'Topshirish', move: "Ko'chirish", writeoff: 'Hisobdan chiqarish', inventory: 'Inventarizatsiya' }[type];
  const lines = (doc?.lines ?? preset.lines ?? []).filter((l) => !(type === 'inventory' && l.sort === 9999)).map((l) => ({
    productId: l.product_id ?? l.productId, qty: l.qty, unitCost: l.unit_cost ?? l.unitCost ?? '', expiresAt: (l.expires_at ?? '').slice(0, 10), pack: l.pack ?? 'without', status: l.status ?? '',
  }));
  if (!lines.length) lines.push({ productId: '', qty: '', unitCost: '', expiresAt: '' });
  // Inventarizatsiya / Ko'chirish: each line has a status (Yangi / Yuvilgan / Muddati o'tgan), as the place allows
  const withStatus = type === 'inventory' || type === 'move';
  let stMap = {};
  const ST_LABEL = m.lotStatuses ?? { new: 'Yangi', washed: 'Yuvilgan', expired: "Muddati o'tgan" };
  const statusOf = (id) => stMap[id] ?? ['new'];
  const prodOpts = (sel) => `<option value="">— mahsulot —</option>${products.map((p) => `<option value="${p.id}" ${String(p.id) === String(sel) ? 'selected' : ''}>${esc(p.name)} (${esc(p.unit)})</option>`).join('')}`;
  const withCost = type === 'opening';
  const withPack = type === 'writeoff';
  // A piece product packed in a container (Tex karta pack): Idishsiz returns the jar and label washed.
  const hasPack = (id) => { const p = products.find((x) => String(x.id) === String(id)); return p?.kind === 'finished' && !!p.pack_id; };
  const head = () => {
    if (type === 'opening') return `${m.common ? '' : `<label>Ombor<select name="to" required>${holderOptions(m, { empty: '— omborni tanlang —' })}</select></label>`}
      <label>Sana<input type="date" name="date" value="${todayLocal()}"></label>`;
    if (type === 'move') return `<div class="row"><label>Qaysi ombordan<select name="from" required>${countOptions(m, { empty: '— tanlang —' })}</select></label>
      <label>Qaysi omborga<select name="to" required>${countOptions(m, { empty: '— tanlang —' })}</select></label></div>
      <p class="muted" style="margin:0">Darhol o'tadi, hech kim qabul qilmaydi. Tannarx va holat (yangi / yuvilgan / muddati o'tgan) o'zgarmaydi.
        Bosqichlarga ko'chirilmaydi. Muddati o'tgan mahsulot Tayyor mahsulot omboriga, tayyor mahsulot Vozvrat omboriga (va undan) ko'chirilmaydi.</p>`;
    if (type === 'transfer') return `<div class="row"><label>Kimdan<select name="from" required>${holderOptions(m)}</select></label>
      <label>Kimga<select name="to" required>${holderOptions(m)}</select></label></div>
      <p class="muted" style="margin:0">Qabul qiluvchi tasdiqlamaguncha mahsulot topshiruvchida qoladi.</p>`;
    if (type === 'writeoff') return `${m.common ? `<label>Holati<select name="from" data-plain>${optionsHtml([[`w:${m.common.store}`, 'Yangi / yuvilgan'], [`w:${m.common.expired}`, "Muddati o'tgan"]])}</select></label>` : `<label>Qayerdan<select name="from" required>${holderOptions(m)}</select></label>`}
      <div class="row"><label>Sabab<select name="reasonId" required>${m.reasons.map((r) => `<option value="${r.id}" data-charge="${r.charge}">${esc(r.name)}${r.charge === 'staff' ? ' — xodim hisobiga' : ''}</option>`).join('')}</select></label>
      <label>Kim hisobiga<select name="chargeUserId"><option value="">— avtomatik (sababga qarab) —</option><option value="company">Kompaniya</option>${m.staff.filter((u) => u.is_staff !== 0).map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></label></div>`;
    return `<div class="row"><label>Ombor<select name="to" required ${doc ? 'disabled' : ''}>${countOptions(m, { empty: '— omborni tanlang —', inv: true })}</select></label>
      <label>Turi<select name="mode">${optionsHtml([['partial', 'Qisman — faqat sanalganlar'], ['full', 'To\'liq — sanalmaganlar 0 bo\'ladi']], doc?.mode ?? 'partial')}</select></label></div>
      <p class="muted" style="margin:0">Bitta hujjat — bitta ombor. Har qatorda holatni tanlang: idish va etiketka — Yangi / Yuvilgan, tayyor mahsulot — Yangi / Muddati o'tgan
        (Tayyor mahsulot omborida faqat Yangi, Vozvrat omborida faqat Muddati o'tgan). Bir mahsulotni har holati bilan alohida qatorda kiriting.
        Sanoq qoralama bo'lib saqlanadi; o'tkazishdan oldin farqlar ko'rsatiladi, kamomad bo'lsa kim hisobiga ekanligi so'raladi.</p>
      <button type="button" class="ghost small" id="fillBook" style="justify-self:start">Hisobdagi qoldiqni yuklash</button>`;
  };
  dlg.innerHTML = `<form method="dialog" style="width:min(760px, calc(100vw - 32px))">
    <h2>${esc(t)}${doc ? ` — ${esc(doc.label)}` : ''}</h2>
    ${head()}
    <div class="table-wrap"><table><thead><tr><th>Mahsulot</th>${withStatus ? '<th>Holati</th>' : ''}<th>${type === 'inventory' ? 'Sanalgan' : 'Miqdor'}</th>${withCost ? '<th>1 birlik tannarxi</th><th>Yaroqlilik</th>' : ''}${withPack ? '<th>Idish</th>' : ''}<th></th></tr></thead><tbody id="lines"></tbody></table></div>
    <button type="button" class="ghost small" id="addLine" style="justify-self:start">+ Qator</button>
    <label>Izoh<input name="note" value="${esc(doc?.note ?? '')}"></label>
    <p class="err" id="dlgErr"></p>
    <div class="actions"><button type="button" class="ghost" value="cancel">Bekor</button>
      ${type === 'inventory' ? '<button type="button" class="ghost" id="saveDraft">Qoralama saqlash</button>' : ''}
      <button value="ok">${type === 'transfer' ? 'Topshirish' : type === 'move' ? "Ko'chirish" : type === 'inventory' ? 'Farqlarni ko\'rish va o\'tkazish' : 'O\'tkazish'}</button></div>
  </form>`;
  dlg.style.width = 'min(800px, calc(100vw - 32px))';
  const form = $('form', dlg);
  if (doc?.to && form.elements.to) form.elements.to.value = holderValue(doc.to);
  if (type === 'move') { if (form.elements.to) form.elements.to.value = ''; }
  if (preset.from && form.elements.from) form.elements.from.value = holderValue(preset.from);
  if (preset.to && form.elements.to) form.elements.to.value = holderValue(preset.to);
  const body = $('#lines', dlg);
  const draw = () => {
    body.innerHTML = lines.map((l, i) => `<tr data-i="${i}">
      <td><select data-k="productId" style="min-width:220px">${prodOpts(l.productId)}</select></td>
      ${withStatus ? `<td>${!l.productId ? '<span class="muted">—</span>' : statusOf(l.productId).length > 1
        ? `<select data-k="status">${optionsHtml(statusOf(l.productId).map((x) => [x, ST_LABEL[x]]), l.status || statusOf(l.productId)[0])}</select>`
        : esc(ST_LABEL[statusOf(l.productId)[0]])}</td>` : ''}
      <td><input data-k="qty" type="number" step="0.001" min="0" value="${esc(l.qty)}" style="width:110px"></td>
      ${withCost ? `<td><input data-k="unitCost" type="number" step="0.01" min="0" value="${esc(l.unitCost)}" style="width:120px"></td>
        <td><input data-k="expiresAt" type="date" value="${esc(l.expiresAt)}"></td>` : ''}
      ${withPack ? `<td>${hasPack(l.productId) ? `<select data-k="pack">${optionsHtml([['without', 'Idishsiz (idish qaytadi)'], ['with', 'Idishi bilan']], l.pack)}</select>` : '<span class="muted">—</span>'}</td>` : ''}
      <td><button type="button" class="ghost small" data-del="${i}">✕</button></td></tr>`).join('');
  };
  // the statuses allowed at the chosen place (inventory: its warehouse; Ko'chirish: where it comes from)
  const stPlace = () => parseHolderValue((type === 'move' ? form.elements.from : form.elements.to)?.value)?.warehouseId;
  const loadStatuses = async () => {
    const w = stPlace();
    stMap = w ? (await erp('GET', `/statuses?warehouseId=${w}`)).statuses : {};
    for (const l of lines) if (l.productId && !statusOf(l.productId).includes(l.status)) l.status = statusOf(l.productId)[0];
    draw();
  };
  if (withStatus) {
    const el = type === 'move' ? form.elements.from : form.elements.to;
    el.addEventListener('change', act(loadStatuses));
    if (stPlace()) await loadStatuses();
  }
  draw();
  body.oninput = (e) => {
    const tr = e.target.closest('tr'); const k = e.target.dataset.k;
    if (tr && k) lines[tr.dataset.i][k] = e.target.value;
  };
  body.onchange = (e) => {
    body.oninput(e);
    if (e.target.dataset.k === 'productId') {
      const l = lines[e.target.closest('tr').dataset.i];
      if (withStatus) l.status = statusOf(l.productId)[0];
      if (withPack || withStatus) draw();
    }
  };
  body.onclick = (e) => {
    const i = e.target.dataset.del;
    if (i == null) return;
    lines.splice(Number(i), 1);
    if (!lines.length) lines.push({ productId: '', qty: '', unitCost: '', expiresAt: '' });
    draw();
  };
  $('#addLine', dlg).onclick = () => { lines.push({ productId: '', qty: '', unitCost: '', expiresAt: '', pack: 'without' }); draw(); };
  $('button[value=cancel]', dlg).onclick = () => dlg.close();
  const fill = $('#fillBook', dlg);
  if (fill) fill.onclick = act(async () => {
    const w = stPlace();
    if (!w) throw new Error('Avval omborni tanlang');
    const r = await erp('GET', `/stock?warehouseId=${w}`);
    // one line per product and status, as the books have it
    const out = [];
    for (const x of r.rows) {
      const allowed = statusOf(x.product_id);
      if (allowed.length === 1) { out.push({ productId: x.product_id, qty: x.qty, status: allowed[0], unitCost: '', expiresAt: '' }); continue; }
      const parts = { new: x.qty - (x.expired_qty ?? 0) - (x.washed_qty ?? 0), washed: x.washed_qty ?? 0, expired: x.expired_qty ?? 0 };
      for (const st of allowed) if (Math.abs(parts[st]) > 0.0005 || st === allowed[0]) out.push({ productId: x.product_id, qty: Math.round(parts[st] * 1000) / 1000, status: st, unitCost: '', expiresAt: '' });
    }
    lines.splice(0, lines.length, ...out);
    if (!lines.length) lines.push({ productId: '', qty: '', unitCost: '', expiresAt: '' });
    draw();
  });
  const payload = () => {
    const f = form.elements;
    const clean = lines.filter((l) => l.productId).map((l) => ({
      productId: Number(l.productId), qty: Number(l.qty),
      ...(withCost ? { unitCost: l.unitCost === '' ? null : Number(l.unitCost), expiresAt: l.expiresAt || null } : {}),
      ...(withPack ? { pack: hasPack(l.productId) ? (l.pack || 'without') : 'with' } : {}),
      ...(withStatus ? { status: l.status || statusOf(l.productId)[0] } : {}),
    }));
    const p = type === 'move' ? { type: 'transfer', direct: true, lines: clean, note: f.note.value || null } : { type, lines: clean, note: f.note.value || null };
    if (f.from) p.from = parseHolderValue(f.from.value);
    if (f.to) p.to = parseHolderValue(f.to.value);
    if (f.date?.value) p.date = `${f.date.value}T08:00:00+05:00`;
    if (f.reasonId) p.reasonId = Number(f.reasonId.value);
    if (f.chargeUserId?.value === 'company') p.chargeCompany = true;
    else if (f.chargeUserId?.value) p.chargeUserId = Number(f.chargeUserId.value);
    if (f.mode) p.mode = f.mode.value;
    return p;
  };
  const saveInventory = async () => {
    const p = payload();
    if (doc) return erp('PUT', `/docs/${doc.id}`, { lines: p.lines, note: p.note, mode: p.mode });
    return erp('POST', '/docs', { ...p, uuid: crypto.randomUUID?.() });
  };
  const err = (e) => { $('#dlgErr').textContent = e.message; };
  const draftBtn = $('#saveDraft', dlg);
  if (draftBtn) draftBtn.onclick = async () => {
    try { const d = await saveInventory(); dlg.close(); flash(`${d.label} qoralama saqlandi`); setHash('stock-doc', { id: d.id }); } catch (e) { err(e); }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      if (type === 'inventory') {
        const d = await saveInventory();
        dlg.close();
        await inventoryPost(d.id);
        return;
      }
      const d = await erp('POST', '/docs', { ...payload(), uuid: crypto.randomUUID?.() });
      dlg.close();
      flash(d.status === 'sent' ? `${d.label} yuborildi — qabul kutilmoqda` : type === 'move' ? `${d.label} ko'chirildi` : `${d.label} o'tkazildi`);
      setHash('stock-doc', { id: d.id });
    } catch (ex) { err(ex); }
  };
  dlg.showModal();
}

// Inventory: show the differences first, then post; a shortage asks who pays.
async function inventoryPost(id) {
  const pv = await erp('GET', `/docs/${id}/preview`);
  const dlg = $('#dlg');
  const m = await loadMeta();
  const key = (l) => `${l.product_id}:${l.status ?? 'new'}`;
  const rows = pv.lines.map((l) => `<tr><td>${esc(l.product)}${l.status && l.status !== 'new' ? ` <span class="muted">· ${esc(l.status_label ?? l.status)}</span>` : ''}</td><td class="num">${fmtQty(l.book)}</td><td class="num">${fmtQty(l.qty)}</td>
    <td class="num" style="color:${l.diff < 0 ? 'var(--err)' : 'var(--ok)'}">${l.diff > 0 ? '+' : ''}${fmtQty(l.diff)}</td>
    ${costs() ? `<td class="num">${l.diff > 0 ? `<div style="display:flex;gap:8px;align-items:center;justify-content:flex-end">
        <span class="muted" style="font-size:12px;text-align:right;line-height:1.3">${l.last_cost
          ? `Oxirgi narx: <a href="#" data-last="${key(l)}" data-v="${l.last_cost.cost}" title="Maydonga qo'yish"><b>${fmtNum(l.last_cost.cost, 2)}</b></a><br>${esc(l.last_cost.source)} · ${esc(l.last_cost.doc)} · ${esc(fmtDate(l.last_cost.at).slice(0, 10))}`
          : "Oxirgi narx: yo'q<br>(xarid / ishlab chiqarish bo'lmagan)"}</span>
        <input data-sc="${key(l)}" type="number" min="0" step="any" required placeholder="Tannarx" style="width:110px"></div>` : fmtMoney(-l.cost)}</td>` : ''}</tr>`).join('');
  const hasSurplus = pv.lines.some((l) => l.diff > 0);
  const loss = pv.loss ?? 0;
  const needSplit = costs() && loss > 0;
  dlg.innerHTML = `<form method="dialog">
    <h2>Inventarizatsiya natijasi</h2>
    ${pv.lines.length ? `<div class="table-wrap"><table><thead><tr><th>Mahsulot</th><th class="num">Hisobda</th><th class="num">Sanalgan</th><th class="num">Farq</th>${costs() ? '<th class="num">Summa / ortiqcha: 1 birlik tannarxi</th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div>` : '<p>Farq yo\'q — hisob va sanoq bir xil.</p>'}
    ${costs() ? `<p>Kamomad: <b class="err">${fmtMoney(loss)}</b>${hasSurplus ? " · <b>Ortiqcha chiqqan mahsulot omborga siz yozgan tannarxda kiradi</b> — har biriga 1 birlik tannarxini yozing (oxirgi narxni bossangiz, maydonga qo'yiladi)" : ''}</p>` : ''}
    ${needSplit ? `<fieldset style="border:1px solid var(--line);border-radius:8px;display:grid;gap:8px"><legend>Kamomad kim hisobiga?</legend>
      <label style="display:flex;gap:8px;color:var(--text)"><input type="radio" name="who" value="company" checked> Hammasi kompaniya hisobiga</label>
      <label style="display:flex;gap:8px;color:var(--text)"><input type="radio" name="who" value="staff"> Xodim(lar) hisobiga — summalarni bo'lish</label>
      <div id="split" hidden style="display:grid;gap:6px"></div>
      <button type="button" class="ghost small" id="addSplit" hidden style="justify-self:start">+ Xodim</button>
      <p class="muted" id="rest" style="margin:0"></p></fieldset>` : ''}
    ${!costs() && pv.lines.some((l) => l.diff !== 0) ? '<p class="warn">Kamomad yoki ortiqcha bor. Uni summalarni ko\'radigan rahbar o\'tkazadi; sanoq qoralama bo\'lib qoladi.</p>' : ''}
    <p class="err" id="dlgErr"></p>
    <div class="actions"><button type="button" class="ghost" value="cancel">Yopish</button>
      ${!costs() && pv.lines.some((l) => l.diff !== 0) ? '' : '<button value="ok">O\'tkazish</button>'}</div>
  </form>`;
  const form = $('form', dlg);
  $('button[value=cancel]', dlg).onclick = () => { dlg.close(); setHash('stock-doc', { id }); route(); };
  $$('[data-last]', dlg).forEach((a) => { a.onclick = (e) => { e.preventDefault(); const i = $(`[data-sc="${a.dataset.last}"]`, dlg); i.value = a.dataset.v; i.focus(); }; });
  const split = [];
  const drawSplit = () => {
    const box = $('#split', dlg); if (!box) return;
    box.innerHTML = split.map((s, i) => `<div class="row" data-i="${i}"><label>Xodim<select data-k="userId">${m.staff.map((u) => `<option value="${u.id}" ${String(u.id) === String(s.userId) ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
      <label>Summa<input data-k="amount" type="number" step="0.01" min="0" value="${esc(s.amount)}"></label><button type="button" class="ghost small" data-del="${i}">✕</button></div>`).join('');
    const total = split.reduce((a, s) => a + (Number(s.amount) || 0), 0);
    $('#rest', dlg).textContent = `Xodimlarga: ${fmtMoney(total)} · Kompaniyaga qoladi: ${fmtMoney(Math.max(0, loss - total))}`;
  };
  if (needSplit) {
    form.onchange = (e) => {
      if (e.target.name === 'who') {
        const staff = e.target.value === 'staff';
        $('#split', dlg).hidden = !staff; $('#addSplit', dlg).hidden = !staff;
        if (staff && !split.length) split.push({ userId: m.staff[0]?.id, amount: loss });
        drawSplit();
      }
    };
    $('#split', dlg).oninput = (e) => {
      const row = e.target.closest('[data-i]'); const k = e.target.dataset.k;
      if (row && k) { split[row.dataset.i][k] = e.target.value; const total = split.reduce((a, s) => a + (Number(s.amount) || 0), 0); $('#rest', dlg).textContent = `Xodimlarga: ${fmtMoney(total)} · Kompaniyaga qoladi: ${fmtMoney(Math.max(0, loss - total))}`; }
    };
    $('#split', dlg).onchange = $('#split', dlg).oninput;
    $('#split', dlg).onclick = (e) => { if (e.target.dataset.del != null) { split.splice(Number(e.target.dataset.del), 1); drawSplit(); } };
    $('#addSplit', dlg).onclick = () => { split.push({ userId: m.staff[0]?.id, amount: 0 }); drawSplit(); };
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const who = form.elements.who?.value;
      const body = costs() ? { charges: who === 'staff' ? split.map((s) => ({ userId: Number(s.userId), amount: Number(s.amount) || 0 })) : [],
        ...(hasSurplus ? { surplusCosts: Object.fromEntries($$('[data-sc]', dlg).map((i) => [i.dataset.sc, i.value === '' ? null : Number(i.value)])) } : {}) } : {};
      const d = await erp('POST', `/docs/${id}/post`, body);
      dlg.close();
      flash(`${d.label} o'tkazildi`);
      setHash('stock-doc', { id });
      route();
    } catch (ex) { $('#dlgErr').textContent = ex.message; }
  };
  dlg.showModal();
}

// ------------------------------------------------------------------ tabs
const stockTabs = {
  // Mahsulot tannarxini o'zgartirish: a product's whole company stock (warehouses and stages,
  // not the agents' vehicles) takes a new unit cost — a TO document; the difference goes to
  // profit and loss only when "Ha" is chosen.
  async tannarxozgar(box) {
    const [products, hist] = await Promise.all([erp('GET', '/products?stock=1'), erp('GET', '/cost-set')]);
    const n2 = (v) => (v == null ? '—' : fmtNum(v, 2));
    const sg = (v) => { const x = Math.abs(v) < 0.005 ? 0 : v; return `<b style="color:${x > 0 ? 'var(--ok)' : x < 0 ? 'var(--err)' : 'inherit'}">${x > 0 ? '+' : ''}${fmtMoney(x)}</b>`; };
    const manage = can('stock.manage');
    box.innerHTML = `<div class="card" style="max-width:760px">
      <h2 style="margin-top:0">Mahsulot tannarxini o'zgartirish</h2>
      <p class="muted" style="margin-top:0">Mahsulot noto'g'ri narxda xarid qilingan yoki ishlab chiqarish xato hisoblangan bo'lsa, yoki tannarxni nolga tushirish kerak bo'lsa.
        Kompaniyadagi butun qoldiq (omborlar va bosqichlar) yangi tannarxga o'tadi; agent mashinalaridagi mahsulot kirmaydi — u allaqachon agentga sotilgan.</p>
      <label>Mahsulot<select id="csProd"><option value="">— mahsulot —</option>${products.map((p) => `<option value="${p.id}">${esc(p.name)} (${esc(p.unit)})</option>`).join('')}</select></label>
      <div id="csBody"></div>
    </div>
    <div class="card"><h2 style="margin-top:0">Tannarx o'zgarishlari</h2>
      ${hist.length ? `<div class="table-wrap"><table><thead><tr><th>Vaqt</th><th>Hujjat</th><th>Mahsulot</th><th class="num">Miqdor</th><th class="num">Oldingi o'rtacha</th><th class="num">Yangi tannarx</th>
        <th class="num">Farq</th><th>Foyda-zarar</th><th>Holat</th><th></th></tr></thead><tbody>
        ${hist.map((h) => `<tr style="${h.status === 'cancelled' ? 'opacity:.55' : ''}"><td>${fmtDate(h.at)}</td><td>${esc(h.label)}</td><td>${esc(h.product ?? '')}</td>
          <td class="num">${fmtQty(h.qty)} ${esc(h.unit ?? '')}</td><td class="num">${n2(h.before_avg)}</td><td class="num">${n2(h.new_cost)}</td><td class="num">${sg(h.diff)}</td>
          <td>${h.pnl ? (h.diff < 0 ? 'Zarar' : h.diff > 0 ? 'Daromad' : 'Ha') : '<span class="muted">Yozilmagan</span>'}</td>
          <td>${h.status === 'cancelled' ? `<span class="badge error" title="${esc(h.cancel_reason ?? '')}">Bekor qilingan</span>` : '<span class="badge sent">Bajarilgan</span>'}${h.note ? `<div class="muted">${esc(h.note)}</div>` : ''}</td>
          <td>${h.status === 'posted' && manage ? `<button class="ghost small danger" data-cscancel="${h.id}" data-label="${esc(h.label)}">Bekor qilish</button>` : ''}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">Hali tannarx o\'zgartirilmagan</p>'}</div>`;
    const body = $('#csBody', box);
    const again = () => stockTabs.tannarxozgar(box);
    $('#csProd', box).onchange = act(async (e) => {
      const id = e.target.value;
      if (!id) { body.innerHTML = ''; return; }
      const info = await erp('GET', `/cost-set/info?productId=${id}`);
      if (!(info.qty > 0)) { body.innerHTML = `<p class="muted">${esc(info.product)}: kompaniya omborlarida qoldiq yo'q — tannarxni o'zgartirib bo'lmaydi.</p>`; return; }
      body.innerHTML = `<div class="row" style="gap:24px;margin:12px 0">
          <div><div class="muted">Ombordagi umumiy miqdor</div><b style="font-size:18px">${fmtQty(info.qty)} ${esc(info.unit)}</b></div>
          <div><div class="muted">Hozirgi o'rtacha tannarx</div><b style="font-size:18px">${n2(info.avg)}</b></div>
          <div><div class="muted">Umumiy summa</div><b style="font-size:18px">${fmtMoney(info.total)}</b></div></div>
        <p class="muted" style="margin:0 0 10px">${info.places.map((x) => `${esc(x.place)}${x.stage ? ' (bosqich)' : ''}: ${fmtQty(x.qty)}`).join(' · ')}</p>
        ${manage ? `<form id="csForm">
          <label>Yangi tannarx (1 ${esc(info.unit)} uchun)<input name="newCost" type="number" min="0" step="any" required autocomplete="off" placeholder="0"></label>
          <div id="csDiff" class="muted" style="margin:6px 0 10px"></div>
          <div id="csAsk" hidden style="margin-bottom:10px"><div id="csQ" style="margin-bottom:6px"></div>
            <label style="display:inline-flex;gap:6px;align-items:center;margin-right:18px;color:var(--text)"><input type="radio" name="pnl" value="1"> Ha</label>
            <label style="display:inline-flex;gap:6px;align-items:center;color:var(--text)"><input type="radio" name="pnl" value="0"> Yo'q</label>
            <div class="muted" id="csHint" style="margin-top:4px"></div></div>
          <label>Izoh (ixtiyoriy)<input name="note" autocomplete="off"></label>
          <div class="actions" style="justify-content:flex-start"><button type="submit">Saqlash</button></div>
        </form>` : '<p class="muted">Tannarxni o\'zgartirish uchun ombor boshqaruvi huquqi kerak.</p>'}`;
      const f = $('#csForm', body);
      if (!f) return;
      let diff = 0;
      const draw = () => {
        const v = f.elements.newCost.value;
        if (v === '' || !(Number(v) >= 0)) { $('#csDiff', body).innerHTML = ''; $('#csAsk', body).hidden = true; diff = 0; return; }
        const after = Math.round(info.qty * Number(v) * 100) / 100;
        diff = Math.round((after - info.total) * 100) / 100;
        $('#csDiff', body).innerHTML = `Yangi umumiy summa: <b>${fmtMoney(after)}</b> · Farq: ${sg(diff)}`;
        $('#csAsk', body).hidden = Math.abs(diff) < 0.005;
        $('#csQ', body).innerHTML = diff < 0 ? "<b>Yo'qotilgan tannarx Kompaniya zarariga yozilsinmi?</b>" : '<b>Oshgan tannarx Kompaniya daromadiga yozilsinmi?</b>';
        $('#csHint', body).textContent = diff < 0
          ? "Ha — Foyda va zarar hisobotida \"Mahsulot tannarxining o'zgarishi\" xarajati bo'lib turadi. Yo'q — faqat ombor qoldig'i qiymati kamayadi."
          : "Ha — Foyda va zarar hisobotida \"Mahsulot tannarxining o'zgarishi\" daromadi bo'lib turadi. Yo'q — faqat ombor qoldig'i qiymati oshadi.";
      };
      f.elements.newCost.oninput = draw;
      f.onsubmit = act(async (ev) => {
        ev.preventDefault();
        const pick = f.querySelector('input[name=pnl]:checked');
        if (Math.abs(diff) >= 0.005 && !pick) throw new Error("Ha yoki Yo'q ni tanlang");
        const r = await erp('POST', '/cost-set', { productId: Number(id), newCost: Number(f.elements.newCost.value), pnl: pick?.value === '1', note: f.elements.note.value || null });
        flash(`${r.label}: ${r.product} tannarxi ${n2(r.new_cost)} bo'ldi · farq ${fmtMoney(r.diff)}${r.pnl && Math.abs(r.diff) >= 0.005 ? ' — Foyda-zararga yozildi' : ''}`);
        await again();
      });
    });
    $$('[data-cscancel]', box).forEach((b) => {
      b.onclick = () => openForm({ title: `${b.dataset.label} — bekor qilish`, danger: true, submit: 'Bekor qilish',
        intro: '<p class="muted">Eski tannarx qaytadi (Foyda-zarar yozuvi ham). O\'shandan beri mahsulot sotilgan, ishlatilgan yoki ko\'chirilgan bo\'lsa, bekor qilib bo\'lmaydi.</p>',
        fields: [{ name: 'reason', label: 'Sabab', required: true }],
        onSubmit: async (x) => { await erp('POST', `/cost-set/${b.dataset.cscancel}/cancel`, x); flash(`${b.dataset.label} bekor qilindi — eski tannarx qaytdi`); } });
    });
  },
  // Every lot (partiya): where it is, what became of it and its cost.
  async tannarx(box) {
    const p = hashParams();
    const f = Object.fromEntries(['q', 'category', 'productId', 'warehouseId', 'state', 'kind', 'from', 'to', 'limit', 'offset'].map((k) => [k, p.get(k) || '']));
    const limit = Number(f.limit) || 20; const offset = Number(f.offset) || 0;
    const q = new URLSearchParams(Object.entries({ ...f, limit, offset }).filter(([, x]) => x !== '' && x != null));
    const [r, m, products] = await Promise.all([erp('GET', `/lot-costs?${q}`), loadMeta(true), erp('GET', '/products?stock=1')]);
    const cats = [...new Set(products.map((x) => x.category).filter(Boolean))].sort();
    const ST = { active: 'sent', sold: '', used: '', deleted: 'voided' };
    const sel = (id, label, opts, val) => `<label>${label}<select id="${id}" data-plain><option value="">Hammasi</option>${optionsHtml(opts, val)}</select></label>`;
    box.innerHTML = `
      <div class="card"><div class="row" style="align-items:flex-end">
        <label style="flex:2">Qidirish<input id="q" value="${esc(f.q)}" placeholder="Mahsulot yoki partiya"></label>
        <label>Kirim sanasi, dan<input id="from" type="date" value="${esc(f.from)}"></label><label>gacha<input id="to" type="date" value="${esc(f.to)}"></label></div>
      <div class="row" style="margin-top:8px">
        ${sel('category', 'Turkum', cats.map((c) => [c, c]), f.category)}
        ${sel('productId', 'Mahsulot', products.filter((x) => !x.has_variants).map((x) => [x.id, x.name]), f.productId)}
        ${m.common ? '' : sel('warehouseId', 'Ombor / bosqich', m.warehouses.map((w) => [w.id, w.name]), f.warehouseId)}
        ${sel('state', 'Holati', Object.entries(r.states), f.state)}
        ${sel('kind', 'Mahsulot turi', Object.entries(m.productKinds), f.kind)}</div>
      <p class="muted" style="margin:8px 0 0">Har bir partiyaning tannarxi. <b>Faol</b> — omborda, bosqichda yoki agent mashinasida (faqat shular aktivga kiradi: ${fmtMoney(r.totals.active_total)}).
        <b>Sotilgan</b>, <b>Ishlatilgan</b> (ishlab chiqarishda, Oxliqda), <b>O'chirilgan</b> (hisobdan chiqarilgan, inventarizatsiyada kam chiqqan yoki kirimi bekor qilingan) — partiya qancha miqdorda, qanday tannarxda kirgani tarix uchun turadi.
        <b>QX siz</b> — quyish, qopqoq yopish kabi qo'shimcha xarajatlarsiz tannarx.</p></div>
      <div class="card table-wrap"><table><thead><tr><th>№</th><th>Mahsulot</th><th>O'lchov</th><th>Ombor</th><th>Holati</th><th>Kirim sanasi</th><th class="num">Miqdori</th><th class="num">QX siz tannarx</th><th class="num">Tannarxi</th><th class="num">Jami</th></tr></thead><tbody>
      ${r.rows.map((x, i) => `<tr><td>${offset + i + 1}</td><td><b>${esc(x.product)}</b> <span class="muted">${esc(x.lot)}</span></td><td>${esc(x.unit)}</td><td>${esc(x.place)}</td>
        <td><span class="badge ${ST[x.state]}">${esc(x.state_label)}</span></td><td>${fmtDate(x.in_at)}</td><td class="num">${fmtNum(x.qty, 3)}</td>
        <td class="num">${fmtMoney(x.cost_base)}</td><td class="num">${fmtMoney(x.unit_cost)}</td><td class="num"><b>${fmtMoney(x.total)}</b></td></tr>`).join('') || '<tr><td colspan="10" class="muted">Partiya yo\'q</td></tr>'}
      </tbody><tfoot><tr><td colspan="6"><b>Jami</b></td><td class="num"><b>${fmtNum(r.totals.qty, 3)}</b></td><td></td><td></td><td class="num"><b>${fmtMoney(r.totals.total)}</b></td></tr></tfoot></table>
      <div class="row" style="justify-content:flex-end;align-items:center;margin-top:8px">
        <label style="flex:none">Har sahifada<select id="limit" data-plain>${optionsHtml([[20, '20'], [50, '50'], [100, '100'], [500, '500']], limit)}</select></label>
        <span class="muted">${r.totals.rows ? `${offset + 1}–${Math.min(offset + limit, r.totals.rows)} / ${r.totals.rows}` : '0'}</span>
        <button class="ghost small" id="prev" ${offset ? '' : 'disabled'}>‹</button><button class="ghost small" id="next" ${offset + limit < r.totals.rows ? '' : 'disabled'}>›</button></div></div>`;
    const go = (extra = {}) => setHash('stock', { tab: 'tannarx', ...Object.fromEntries(['q', 'category', 'productId', 'warehouseId', 'state', 'kind', 'from', 'to', 'limit'].map((k) => [k, $(`#${k}`, box)?.value ?? ''])), offset: 0, ...extra });
    for (const k of ['category', 'productId', 'warehouseId', 'state', 'kind', 'from', 'to', 'limit']) { const el = $(`#${k}`, box); if (el) el.onchange = () => go(); }
    $('#q', box).onkeydown = (e) => { if (e.key === 'Enter') go(); };
    $('#q', box).onchange = () => go();
    $('#prev', box).onclick = () => go({ offset: Math.max(0, offset - limit) });
    $('#next', box).onclick = () => go({ offset: offset + limit });
  },

  async qoldiq(box) {
    const p = hashParams();
    const m = await loadMeta(true);
    const place = p.get('place') || '';
    const kind = p.get('kind') || '';
    const status = p.get('status') || '';
    const h = parseHolderValue(place);
    const q = new URLSearchParams();
    if (h?.warehouseId) q.set('warehouseId', h.warehouseId);
    if (h?.userId) q.set('userId', h.userId);
    if (kind) q.set('kind', kind);
    const r = await erp('GET', `/stock?${q}`);
    // Status: Yangi / Yuvilgan (containers back from Oxliq) / Muddati o'tgan (returned from shops; the Vozvrat ombori)
    const parts = (x) => ({ new: x.qty - (x.expired_qty ?? 0) - (x.washed_qty ?? 0) - (x.band ?? 0), band: x.band ?? 0, washed: x.washed_qty ?? 0, expired: x.expired_qty ?? 0 });
    r.rows = r.rows.filter((x) => !status || parts(x)[status] > 0.0005);
    const ST_HTML = { new: 'Yangi', band: '<span style="color:var(--accent)" title="Agentlarning tasdiqlangan buyurtmasiga band, sotib bo\'lmaydi">Band</span>', washed: '<span style="color:#2563eb">Yuvilgan</span>', expired: '<span class="warn">Muddati o\'tgan</span>' };
    const stCell = (x) => {
      const on = Object.entries(parts(x)).filter(([, q]) => q > 0.0005);
      return on.length === 1 ? ST_HTML[on[0][0]] : on.map(([k, q]) => `${ST_HTML[k]} ${fmtQty(q)}`).join(' · ') || 'Yangi';
    };
    const btn = (type, label, perm) => (can(perm) ? `<button class="small" data-new="${type}">${label}</button>` : '');
    // one common stock: the place column only when something lies elsewhere (an agent's car, a stage)
    const away = (x) => !m.common || x.holder.warehouseId !== m.common.store;
    const showPlace = !m.common || r.rows.some(away);
    const norm = (t) => String(t ?? '').toLowerCase().replace(/[ʻʼ‘’`´]/g, "'").trim();
    box.innerHTML = `
      <div class="row" style="margin-bottom:12px">
        <label style="flex:2;min-width:200px">Qidirish<input id="sq" type="search" value="${esc(p.get('q') || '')}" placeholder="Mahsulot nomi"></label>
        ${m.common ? '' : `<label>Joy<select id="place">${holderOptions(m, { empty: 'Hammasi' })}</select></label>`}
        <label>Mahsulot turi<select id="kind"><option value="">Hammasi</option>${optionsHtml(Object.entries(m.productKinds), kind)}</select></label>
        <label>Status<select id="status" data-plain><option value="">Hammasi</option>${optionsHtml([['new', 'Yangi'], ['band', 'Band'], ['washed', 'Yuvilgan'], ['expired', "Muddati o'tgan"]], status)}</select></label>
        <div class="row" style="flex:2;justify-content:flex-end">
          ${m.common ? '' : btn('move', "+ Ko'chirish", 'stock.manage')} ${btn('writeoff', '+ Hisobdan chiqarish', 'stock.writeoff')} ${btn('inventory', '+ Inventarizatsiya', 'stock.inventory')}
        </div>
      </div>
      ${costs() ? `<div class="tiles"><div class="tile"><div class="k">Qoldiq qiymati (tannarxda)</div><div class="v" id="sqCost"></div><div class="s" id="sqN"></div></div></div>` : ''}
      <div id="missBox"></div>
      <div class="card table-wrap"><table><thead><tr>${showPlace ? '<th>Joy</th>' : ''}<th>Mahsulot</th><th>Turi</th><th>Status</th><th class="num">Miqdor</th><th class="num">Vazn, kg</th><th>Eng yaqin muddat</th>
        ${costs() ? '<th class="num">1 birlik</th><th class="num">Summa</th>' : ''}</tr></thead><tbody>
        ${r.rows.map((x) => `<tr data-lots="${holderValue(x.holder)}|${x.product_id}" data-n="${esc(norm(x.product))}" data-cost="${x.cost ?? 0}" data-car="${m.warehouses.some((w) => w.kind === 'vehicle' && w.id === x.holder.warehouseId) ? 1 : 0}" data-title="${esc(x.product)}" data-place="${esc(x.holder_name)}" style="cursor:pointer">
          ${showPlace ? `<td class="${m.common ? 'muted' : ''}">${away(x) ? esc(x.holder_name) : ''}${x.holder.userId ? ' <span class="muted">(qo\'lida)</span>' : ''}</td>` : ''}<td>${esc(x.product)}</td><td class="muted">${esc(m.productKinds[x.kind] ?? x.kind)}</td><td>${stCell(x)}</td>
          <td class="num" style="${x.qty < 0 ? 'color:var(--err)' : ''}">${fmtQty(x.qty)} ${esc(x.unit)}${x.reserved > 0 ? `<div class="muted" style="font-size:12px">shundan ${fmtQty(x.reserved)} ochiq partiyada</div>` : ''}</td><td class="num">${x.weight_kg == null ? '' : fmtQty(x.weight_kg)}</td>
          <td>${x.nearest_expiry ? fmtDate(x.nearest_expiry).slice(0, 10) : ''}</td>
          ${costs() ? `<td class="num">${fmtMoney(x.unit_cost)}</td><td class="num">${fmtMoney(x.cost)}</td>` : ''}</tr>`).join('')
          || `<tr><td colspan="9" class="muted">Qoldiq yo'q.</td></tr>`}
        <tr id="sqNone" hidden><td colspan="9" class="muted">Mahsulot topilmadi.</td></tr>
      </tbody></table></div>`;
    // the search filters what is on the screen; the tile follows it
    const find = () => {
      const s = norm($('#sq', box).value); let n = 0; let cost = 0;
      $$('tr[data-n]', box).forEach((tr) => { tr.hidden = !tr.dataset.n.includes(s); if (!tr.hidden) { n += 1; if (tr.dataset.car !== '1' || h) cost += Number(tr.dataset.cost); } });
      $('#sqNone', box).hidden = n > 0 || !r.rows.length;
      if ($('#sqCost', box)) { $('#sqCost', box).textContent = fmtMoney(cost); $('#sqN', box).textContent = `${n} ta qator`; }
    };
    $('#sq', box).oninput = find;
    find();
    const go = (x) => setHash('stock', { tab: 'qoldiq', place, kind, status, q: $('#sq', box).value.trim(), ...x });
    if ($('#place', box)) $('#place', box).value = place;
    if ($('#place', box)) $('#place', box).onchange = (e) => go({ place: e.target.value });
    $('#kind', box).onchange = (e) => go({ kind: e.target.value });
    if (m.common && can('stock.manage')) erp('GET', '/common/missing').then((miss) => {
      if (!miss.length || !$('#missBox', box)) return;
      $('#missBox', box).innerHTML = `<details class="card"><summary><b class="err">Kirimi kiritilmagan: ${miss.length} ta mahsulot</b> <span class="muted">— ishlatilgan yoki sotilgan, lekin kirimi yozilmagani uchun minusda</span></summary>
        <table><tbody>${miss.map((x) => `<tr><td>${esc(x.product)}</td><td class="muted">${esc(m.productKinds[x.kind] ?? '')}</td><td class="num err">${fmtQty(x.qty)} ${esc(x.unit)}</td><td class="muted">${fmtDate(x.last_at)}</td></tr>`).join('')}</tbody></table></details>`;
    }).catch(() => {});
    $('#status', box).onchange = (e) => go({ status: e.target.value });
    $$('[data-new]', box).forEach((b) => { b.onclick = act(() => openDocForm(b.dataset.new, { preset: h ? { from: h, to: h } : {} })); });
    $$('[data-lots]', box).forEach((tr) => {
      tr.onclick = act(async () => {
        const [hv, pid] = tr.dataset.lots.split('|');
        const hh = parseHolderValue(hv);
        const lots = await erp('GET', `/stock/lots?${hh.warehouseId ? `warehouseId=${hh.warehouseId}` : `userId=${hh.userId}`}&productId=${pid}`);
        const dlg = $('#dlg');
        dlg.innerHTML = `<form method="dialog"><h2>Partiyalar — ${esc(tr.dataset.title)}</h2>
          <p class="muted" style="margin:0">${esc(tr.dataset.place)}. Chiqimda eng eski partiya birinchi ketadi (FIFO).</p>
          <div class="table-wrap"><table><thead><tr><th>Partiya</th><th>Kirgan</th><th>Yaroqlilik</th><th class="num">Miqdor</th>${costs() ? '<th class="num">1 birlik</th><th class="num">Summa</th>' : ''}</tr></thead><tbody>
          ${lots.map((l) => `<tr><td>${esc(l.number)}</td><td>${fmtDate(l.produced_at)}</td><td>${l.expires_at ? fmtDate(l.expires_at).slice(0, 10) : ''}</td><td class="num">${fmtQty(l.qty)}</td>
            ${costs() ? `<td class="num">${fmtMoney(l.unit_cost)}</td><td class="num">${fmtMoney(l.cost)}</td>` : ''}</tr>`).join('')}</tbody></table></div>
          <div class="actions">${can('stock.view_all') ? `<a class="btnlike" href="#stock?tab=karta&product=${pid}">Harakatlar tarixi</a>` : ''}<button value="cancel">Yopish</button></div></form>`;
        dlg.showModal();
      });
    });
  },

  async karta(box) {
    const p = hashParams();
    const pid = p.get('product');
    const rows = await erp('GET', `/stock/card?productId=${pid}`);
    box.innerHTML = `<div class="card table-wrap"><h2>Harakatlar tarixi</h2><table><thead><tr><th>Vaqt</th><th>Hujjat</th><th>Joy</th><th>Partiya</th><th class="num">Miqdor</th>${costs() ? '<th class="num">Summa</th>' : ''}</tr></thead><tbody>
      ${rows.map((x) => `<tr><td>${fmtDate(x.at)}</td><td><a href="#stock-doc?id=${x.doc_id}">${esc(x.doc)}</a> <span class="muted">${esc(x.doc_type)}</span></td><td>${esc(x.holder_name)}</td><td>${esc(x.lot ?? '—')}</td>
        <td class="num" style="color:${x.qty < 0 ? 'var(--err)' : 'var(--ok)'}">${x.qty > 0 ? '+' : ''}${fmtQty(x.qty)}</td>${costs() ? `<td class="num">${fmtMoney(x.cost)}</td>` : ''}</tr>`).join('') || '<tr><td colspan="6" class="muted">Harakat yo\'q</td></tr>'}
      </tbody></table></div>`;
  },

  async hujjat(box) {
    const p = hashParams();
    const m = await loadMeta();
    const f = { type: p.get('type') || '', status: p.get('status') || '', from: p.get('from') || addDays(todayLocal(), -30), to: p.get('to') || todayLocal() };
    const list = await erp('GET', `/docs?${new URLSearchParams(Object.entries(f).filter(([, v]) => v))}`);
    box.innerHTML = `
      <div class="row" style="margin-bottom:12px">
        <label>Turi<select id="type"><option value="">Hammasi</option>${optionsHtml(Object.entries(m.docTypes), f.type)}</select></label>
        <label>Holati<select id="status"><option value="">Hammasi</option>${optionsHtml(Object.entries(DOC_STATUS).map(([k, v]) => [k, v[0]]), f.status)}</select></label>
        <label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label>
      </div>
      <div class="card table-wrap"><table><thead><tr><th>Raqam</th><th>Turi</th><th>Sana</th><th>Kimdan</th><th>Kimga</th><th>Holati</th><th class="num">Qator</th>${costs() ? '<th class="num">Summa</th>' : ''}<th>Kim</th></tr></thead><tbody>
      ${list.map((d) => `<tr><td><a href="#stock-doc?id=${d.id}">${esc(d.label)}</a></td><td>${esc(d.type_label)}</td><td>${fmtDate(d.doc_date)}</td>
        <td>${esc(d.from_name ?? '')}</td><td>${esc(d.to_name ?? '')}</td><td>${docBadge(d.status)}</td><td class="num">${d.lines}</td>
        ${costs() ? `<td class="num">${fmtMoney(d.total_cost)}</td>` : ''}<td class="muted">${esc(String(d.created_by ?? '').replace(/^user:/, ''))}</td></tr>`).join('') || '<tr><td colspan="9" class="muted">Hujjat yo\'q</td></tr>'}
      </tbody></table></div>`;
    const go = () => setHash('stock', { tab: 'hujjat', type: $('#type', box).value, status: $('#status', box).value, from: $('#from', box).value, to: $('#to', box).value });
    $$('select, input', box).forEach((el) => { el.onchange = go; });
  },

  async ombor(box) {
    const [list, m] = await Promise.all([erp('GET', '/warehouses'), loadMeta(true)]);
    if (m.common) { box.innerHTML = '<div class="card">Omborlar yo\'q — bitta umumiy qoldiq. Kim nimani ko\'rishi va qilishi Xodimlar → Ruxsatlarda belgilanadi.</div>'; return; }
    const staff = m.staff;
    const storeWhs = list.filter((w) => w.active && !w.is_stage && !['vehicle', 'expired'].includes(w.kind));
    box.innerHTML = `
      <div id="commonBox"></div>
      <div class="row" style="margin-bottom:12px;justify-content:space-between">
        <label style="max-width:300px">Smenadan qabul qilingan sut qaysi omborga kiradi<select id="milkWh"><option value="">— avtomatik —</option>${optionsHtml(list.filter((w) => w.active).map((w) => [w.id, w.name]), m.milkWarehouseId)}</select></label>
        <label style="max-width:300px">Yuvilgan idish / etiketka qaysi omborga kiradi (Oxliq, Qayta ishlash, Idishsiz)<select id="washedWh" ${can('stock.manage') ? '' : 'disabled'}><option value="">— tanlanmagan —</option>${optionsHtml(storeWhs.map((w) => [w.id, w.name]), m.washedWarehouseId)}</select></label>
        <label style="max-width:300px">Qayta ishlangan mahsulot (omborda hali yo'q bo'lsa) qaysi omborga kiradi<select id="recycledWh" ${can('stock.manage') ? '' : 'disabled'}><option value="">— tanlanmagan —</option>${optionsHtml(storeWhs.map((w) => [w.id, w.name]), m.recycledWarehouseId)}</select></label>
        ${can('stock.manage') ? '<button id="newWh">+ Ombor</button>' : ''}
      </div>
      <div class="card table-wrap"><table><thead><tr><th>Nomi</th><th>Turi</th><th>Mas'ullar</th><th>Manfiy qoldiq</th><th>Ogohlantirish</th><th></th></tr></thead><tbody>
      ${list.map((w) => `<tr class="${w.active ? '' : 'voided'}"><td><b>${esc(w.name)}</b>${w.note ? `<div class="muted">${esc(w.note)}</div>` : ''}</td>
        <td>${esc(w.kind_label)}${w.is_stage ? ` <span class="muted">· ${esc(w.stage_type_label ?? '')}</span>` : ''}</td>
        <td>${w.keepers.map(keeperName).join(', ') || '<span class="muted">—</span>'}</td>
        <td>${can('stock.manage') && w.active ? `<label style="flex-direction:row;align-items:center;gap:6px;cursor:pointer"><input type="checkbox" data-neg="${w.id}" ${w.allow_negative ? 'checked' : ''} style="width:auto"> ${w.allow_negative ? '<span class="warn">Ruxsat</span>' : 'Yo\'q'}</label>` : w.allow_negative ? '<span class="warn">Ruxsat</span>' : 'Yo\'q'}</td>
        <td>${can('stock.manage') && w.active ? `<label style="flex-direction:row;align-items:center;gap:6px;cursor:pointer"><input type="checkbox" data-warn="${w.id}" ${w.warn_negative ? 'checked' : ''} style="width:auto"> ${w.warn_negative ? 'Ha' : 'Yo\'q'}</label>` : w.warn_negative ? 'Ha' : 'Yo\'q'}</td>
        <td>${w.is_stage ? '<a href="#prod-stages">Bosqichlar →</a>' : can('stock.manage') ? `<button class="ghost small" data-edit="${w.id}">Tahrirlash</button>${w.active ? '' : ` <button class="ghost small danger" data-delwh="${w.id}">O'chirish</button>`}` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Ombor yo\'q</td></tr>'}
      </tbody></table></div>
      <p class="muted">Manfiy qoldiq: mahsulot hali kirim bo'lmasdan berilishi mumkinmi (bosqichlar ham — belgini istalgan payt bosib yoqish / o'chirish mumkin). Ruxsat bo'lsa, keyingi kirim kamomadni yopadi; narx farqi "Tannarx farqi" xarajatiga yoziladi.</p>`;
    if (can('stock.manage') && can('staff.manage')) erp('GET', '/common').then((c) => {
      const b = $('#commonBox', box); if (!b || c.on) return;
      b.innerHTML = `<div class="card"><h2>Omborlarni olib tashlash — bitta umumiy qoldiq</h2>
        <p>Hamma omborlardagi qoldiq qo'shilib, bitta bo'ladi: <b>${c.warehouses.map(esc).join(', ')}</b>. Miqdor va tannarx o'zgarmaydi. Keyin ombor tanlash, ko'chirish va ombor mas'ullari bo'lmaydi. Ortga qaytarib bo'lmaydi (zaxira nusxa saqlanadi).</p>
        ${c.batches ? '' : "<p class=\"err\">Avval Ishlab chiqarish → Partiyalar sahifasida yangi tartibni yoqing.</p>"}
        ${c.waiting.length ? `<p class="err">Avval yakunlang yoki bekor qiling: ${c.waiting.map((d) => `<a href="#stock-doc?id=${d.id}">${esc(d.label)}</a>`).join(', ')}</p>` : ''}
        ${c.viewers.length ? `<p>Endi kim umumiy qoldiqni ko'radi (summalarsiz)? Hozir bular o'z omborini ko'rib turibdi:</p><div class="row">${c.viewers.map((u) => `<label style="display:flex;flex-direction:row;flex:none;gap:6px;align-items:center;color:var(--text)"><input type="checkbox" data-viewer="${u.id}" checked style="width:auto"> ${esc(u.name)}</label>`).join('')}</div>` : ''}
        <button id="commonOn" style="margin-top:10px" ${c.batches && !c.waiting.length ? '' : 'disabled'}>Omborlarni olib tashlash</button></div>`;
      $('#commonOn', b).onclick = act(async () => {
        if (!confirm("Omborlar bitta umumiy qoldiqqa birlashtirilsinmi? Ortga qaytarib bo'lmaydi.")) return;
        await erp('PUT', '/common', { viewers: $$('[data-viewer]', b).filter((x) => x.checked).map((x) => Number(x.dataset.viewer)) });
        erpMeta = null; flash("Endi bitta umumiy qoldiq"); setHash('stock', { tab: 'qoldiq' });
      });
    }).catch(() => {});
    $('#milkWh', box).onchange = act(async (e) => { if (e.target.value) { await erp('PUT', '/settings/milk-warehouse', { warehouseId: Number(e.target.value) }); flash('Saqlandi'); } });
    $('#washedWh', box).onchange = act(async (e) => { if (e.target.value) { await erp('PUT', '/settings/washed-warehouse', { warehouseId: Number(e.target.value) }); erpMeta = null; flash('Saqlandi'); } });
    $('#recycledWh', box).onchange = act(async (e) => { if (e.target.value) { await erp('PUT', '/settings/recycled-warehouse', { warehouseId: Number(e.target.value) }); erpMeta = null; flash('Saqlandi'); } });
    const edit = (w = null) => {
      const dlg = $('#dlg');
      dlg.innerHTML = `<form method="dialog"><h2>${w ? 'Omborni tahrirlash' : 'Yangi ombor'}</h2>
        <label>Nomi<input name="name" required value="${esc(w?.name ?? '')}"></label>
        <label>Turi<select name="kind">${optionsHtml(Object.entries(m.warehouseKinds), w?.kind ?? 'general')}</select></label>
        <label style="display:flex;gap:8px;color:var(--text)"><input type="checkbox" name="allowNegative" ${w?.allow_negative ? 'checked' : ''}> Manfiy qoldiqqa ruxsat (kirimdan oldin berish mumkin)</label>
        <label style="display:flex;gap:8px;color:var(--text)"><input type="checkbox" name="warnNegative" ${w == null || w.warn_negative ? 'checked' : ''}> Manfiyga tushganda ogohlantirish</label>
        <div id="keepEd"></div>
        <label>Izoh<input name="note" value="${esc(w?.note ?? '')}"></label>
        ${w ? `<label style="display:flex;gap:8px;color:var(--text)"><input type="checkbox" name="active" ${w.active ? 'checked' : ''}> Faol</label>` : ''}
        <p class="err" id="dlgErr"></p>
        <div class="actions"><button type="button" class="ghost" value="cancel">Bekor</button><button value="ok">Saqlash</button></div></form>`;
      const form = $('form', dlg);
      const readKeepers = keeperEditor($('#keepEd', dlg), 'warehouse', staff, w?.keepers ?? []);
      $('button[value=cancel]', dlg).onclick = () => dlg.close();
      form.onsubmit = async (e) => {
        e.preventDefault();
        const f = form.elements;
        const body = { name: f.name.value, kind: f.kind.value, allowNegative: f.allowNegative.checked, warnNegative: f.warnNegative.checked, note: f.note.value,
          keepers: readKeepers() };
        if (w) body.active = f.active.checked;
        try { await (w ? erp('PATCH', `/warehouses/${w.id}`, body) : erp('POST', '/warehouses', body)); dlg.close(); erpMeta = null; route(); } catch (ex) { $('#dlgErr').textContent = ex.message; }
      };
      dlg.showModal();
    };
    $('#newWh', box)?.addEventListener('click', () => edit());
    // the negative-stock switches work for every warehouse and stage, any time
    $$('[data-neg]', box).forEach((c) => { c.onchange = act(async () => {
      const w = list.find((x) => x.id === Number(c.dataset.neg));
      await erp('PATCH', `/warehouses/${w.id}`, { allowNegative: c.checked });
      flash(`${w.name}: manfiy qoldiq ${c.checked ? 'yoqildi' : "o'chirildi"}`); erpMeta = null; route();
    }); });
    $$('[data-warn]', box).forEach((c) => { c.onchange = act(async () => {
      const w = list.find((x) => x.id === Number(c.dataset.warn));
      await erp('PATCH', `/warehouses/${w.id}`, { warnNegative: c.checked });
      flash(`${w.name}: ogohlantirish ${c.checked ? 'yoqildi' : "o'chirildi"}`); erpMeta = null; route();
    }); });
    $$('[data-edit]', box).forEach((b) => { b.onclick = () => edit(list.find((w) => w.id === Number(b.dataset.edit))); });
    // a nofaol, empty warehouse can be deleted (one with history is only hidden; old documents keep its name)
    $$('[data-delwh]', box).forEach((b) => { b.onclick = act(async () => {
      const w = list.find((x) => x.id === Number(b.dataset.delwh));
      if (!confirm(`"${w.name}" omborini o'chirasizmi? Ro'yxatdan butunlay yo'qoladi va qaytarib bo'lmaydi (eski hujjatlarda nomi qoladi).`)) return;
      await erp('DELETE', `/warehouses/${w.id}`);
      flash(`"${w.name}" o'chirildi`); erpMeta = null;
      await stockTabs.ombor(box);
    }); });
  },

  async mahsulot(box) {
    const p = hashParams();
    const kind = p.get('kind') || '';
    const [list, m] = await Promise.all([erp('GET', `/products?active=all${kind ? `&kind=${kind}` : ''}`), loadMeta()]);
    // no "standard warehouse" any more: a product lies wherever it is (Qoldiqlar shows where)
    const cats = [...new Set(list.map((x) => x.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const fq = (p.get('q') || '').trim().toLowerCase(); const fcat = p.get('cat') || '';
    const shown = list.filter((x) => !x.parent_id && (!fq || x.name.toLowerCase().includes(fq) || String(x.sku ?? '').toLowerCase().includes(fq) || String(x.barcode ?? '').includes(fq))
      && (!fcat || (fcat === '-' ? !x.category : x.category === fcat)));
    box.innerHTML = `
      <div class="row" style="margin-bottom:12px;justify-content:space-between;align-items:flex-end">
        <label style="flex:2;min-width:200px">Qidirish<input id="pq" value="${esc(p.get('q') || '')}" placeholder="Nomi, artikul yoki shtrix-kod"></label>
        <label>Turi<select id="kind" data-plain><option value="">Hammasi</option>${optionsHtml(Object.entries(m.productKinds), kind)}</select></label>
        <label>Turkum<select id="pcat" data-plain><option value="">Hammasi</option>${optionsHtml([...cats.map((c) => [c, c]), ['-', '— turkumsiz —']], fcat)}</select></label>
        <div class="row" style="flex:none">${can('catalog.manage') ? '<button class="ghost" id="impP">⬆ Excel\'dan import</button><button id="newP">+ Mahsulot</button>' : ''}</div>
      </div>
      <div class="card table-wrap"><table><thead><tr><th>Nomi</th><th>Turi</th><th>Birlik</th><th class="num">Netto, g</th><th class="num">Brutto, g</th><th>Hajm</th><th>Shakl</th><th class="num">Yaroqlilik, soat</th><th>Variantlar</th><th></th></tr></thead><tbody>
      ${shown.map((x) => `<tr class="${x.active ? '' : 'voided'}"><td><b>${esc(x.name)}</b>${x.category ? `<div class="muted">${esc(x.category)}</div>` : ''}${x.sku ? ` <span class="muted">${esc(x.sku)}</span>` : ''}</td><td>${esc(x.kind_label)}</td><td>${esc(x.unit)}</td>
        <td class="num">${x.netto_g ?? ''}</td><td class="num">${x.brutto_g ?? ''}</td><td>${x.volume != null ? `${fmtNum(x.volume, 4)} ${esc(x.volume_unit ?? '')}` : ''}</td>
        <td>${esc(m.shapes[x.shape] ?? '')}</td><td class="num">${x.shelf_life_hours ?? ''}</td>
        <td>${x.has_variants ? list.filter((c) => c.parent_id === x.id).map((c) => `<span class="badge">${esc(c.variant)}</span>`).join(' ') : ''}${x.as_raw ? ' <span class="badge" title="Xomashyo sifatida ham ishlatiladi">xomashyo</span>' : ''}${x.for_sale && saleSwitch(x.kind) ? ' <span class="badge" title="Sotuvda mavjud (Narxlash)">sotuvda</span>' : ''}${x.kind === 'finished' && can('prod.manage') ? ` <button class="ghost small" data-tex="${x.id}">Tex karta</button>` : ''}</td>
        <td>${can('catalog.manage') && x.kind !== 'milk' ? `<button class="ghost small" data-edit="${x.id}">Tahrirlash</button> <button class="ghost small danger" data-del="${x.id}" title="Butunlay o'chirish (omborda qoldig'i bo'lmasa)">🗑</button>` : x.kind === 'milk' ? '<span class="muted" title="Sut yig\'ish bo\'limida tahrirlanadi">Sut yig\'ish</span>' : ''}</td></tr>`).join('') || '<tr><td colspan="11" class="muted">Mahsulot yo\'q</td></tr>'}
      </tbody></table></div>
      <p class="muted">Sut yig'uvchilar olib keladigan sut (Yog'li / Yog'siz sut) bu yerda va tarkib, ishlab chiqarish, hujjatlarda ko'rinmaydi —
      u faqat Sut yig'ish bo'limida (xonadonlar, hisobotlar). Qabul qilingan sut omborga ("Sut ombori") bitta "Yog'li sut" bo'lib kiradi — u "Asosiy xomashyo".</p>`;
    const goP = () => setHash('stock', { tab: 'mahsulot', kind: $('#kind', box).value, q: $('#pq', box).value, cat: $('#pcat', box).value });
    $('#kind', box).onchange = goP; $('#pcat', box).onchange = goP;
    $('#pq', box).onchange = goP;
    $('#pq', box).onkeydown = (e) => { if (e.key === 'Enter') goP(); };
    const kinds = Object.entries(m.productKinds).filter(([k]) => k !== 'milk');
    const edit = (x = null) => openForm({
      title: x ? 'Mahsulotni tahrirlash' : 'Yangi mahsulot',
      fields: [
        { name: 'photo', label: 'Mahsulot rasmi', type: 'photo', value: x?.photo ?? null },
        { name: 'name', label: 'Nomi', value: x?.name, required: true },
        { name: 'kind', label: 'Turi', type: 'select', options: kinds, value: x?.kind ?? 'finished' },
        { name: 'unit', label: 'O\'lchov birligi', type: 'select', options: m.units.map((u) => [u.short || u.name, u.name]), value: x?.unit ?? 'dona' },
        { name: 'netto_g', label: 'Netto vazn, g (1 birlik)', type: 'number', step: '0.001', min: 0, value: x?.netto_g, hint: 'Masalan 400 g qatiq uchun 400. Hisobotlarda umumiy vazn shundan hisoblanadi.' },
        { name: 'brutto_g', label: 'Brutto vazn, g (idish bilan)', type: 'number', step: '0.001', min: 0, value: x?.brutto_g },
        { name: 'volume', label: 'Hajm (1 birlik)', type: 'number', step: '0.000001', min: 0, value: x?.volume },
        { name: 'volume_unit', label: 'Hajm birligi', type: 'select', options: [['', '—'], ['m3', 'm³'], ['m2', 'm²'], ['l', 'litr']], value: x?.volume_unit ?? '' },
        { name: 'shape', label: 'Shakl', type: 'select', options: [['', '—'], ...Object.entries(m.shapes)], value: x?.shape ?? '' },
        { name: 'shelf_life_hours', label: 'Yaroqlilik muddati, soat', type: 'number', min: 0, value: x?.shelf_life_hours, hint: 'Kirimda partiya muddati shundan avtomatik qo\'yiladi (masalan 7 kun = 168).' },
        ...(x ? (x.has_variants ? [{ name: 'addVariants', label: "Yangi variant qo'shish (vergul bilan)", hint: `Hozir: ${list.filter((c) => c.parent_id === x.id).map((c) => c.variant).join(', ')}` }] : [])
          : [{ name: 'hasVariants', label: 'Variantli mahsulot (masalan Zakvaska: 499, 505) — keyin o\'zgartirib bo\'lmaydi', type: 'checkbox', value: false },
            { name: 'variants', label: 'Variantlar (vergul bilan)', hint: 'Har bir variant alohida mahsulot: "Zakvaska / 499" — o\'z qoldig\'i va tannarxi bilan.' }]),
        { name: 'sku', label: 'Artikul', value: x?.sku }, { name: 'barcode', label: 'Shtrix-kod', value: x?.barcode },
        { name: 'category', label: 'Turkum', type: 'select', options: [['', '— tanlanmagan —'], ...cats.map((c) => [c, c]), ['__new', '+ Yangi turkum...']], value: x?.category ?? '' },
        { name: 'asRaw', label: 'Xomashyo — tayyor / yarim tayyor mahsulot boshqa ishlab chiqarishda xomashyo sifatida ham ishlatiladi', type: 'checkbox', value: !!x?.as_raw },
        { name: 'forSale', label: "Sotuvda mavjud — bu mahsulot ham sotiladi: shunda Savdo → Narxlar va Agent → Narxlar ro'yxatlariga tushadi (u yerda narx qo'yib, belgisini yoqing). O'chirilsa, hech qayerda sotilmaydi", type: 'checkbox', value: !!x?.for_sale },
        { name: 'box_qty', label: '📦 Yashikdagi soni — 1 yashikda nechta (savdo uchun)', type: 'number', step: '1', min: 2, value: x?.box_qty, placeholder: "Bo'sh — yashik bilan sotilmaydi",
          hint: `O'lchov birligi emas! 1 yashikka shu mahsulotdan nechta ${x?.unit || 'birlik'} sig'adi (masalan 11). Savdo sozlamalarida "Quti turi bilan ishlash" yoqilganda Sotuv, Yuklama va Buyurtmalarda yashik bilan kiritiladi: 5 yashik → 55.` },
        ...(x ? [{ name: 'active', label: 'Faol', type: 'checkbox', value: !!x.active }] : []),
      ],
      onSubmit: async (d) => {
        const body = { ...d };
        if (body.category === '__new') body.category = ($('#dlg [name=newCat]')?.value || '').trim();
        if (body.category === '') body.category = null;
        for (const k of ['netto_g', 'brutto_g', 'volume', 'shelf_life_hours', 'box_qty']) body[k] = d[k] === '' ? null : Number(d[k]);
        if (!saleSwitch(body.kind)) delete body.forSale; // finished goods are on sale anyway
        delete body.addVariants;
        if (!x && !body.hasVariants) delete body.variants;
        await (x ? erp('PATCH', `/products/${x.id}`, body) : erp('POST', '/products', body));
        if (x && d.addVariants) await erp('POST', `/products/${x.id}/variants`, { variants: d.addVariants });
      },
    });
    const withHint = (x) => {
      edit(x);
      const sel = $('#dlg select[name=kind]');
      if (!sel) return;
      // "Sotuvda mavjud" for every kind but finished goods
      const fs = $('#dlg input[name=forSale]')?.closest('label');
      const showSale = () => { if (fs) fs.hidden = !saleSwitch(sel.value); };
      sel.addEventListener('change', showSale);
      showSale();
      // "+ Yangi turkum..." opens a field for its name
      const cat = $('#dlg select[name=category]');
      if (cat) {
        const lab = document.createElement('label');
        lab.innerHTML = 'Yangi turkum nomi<input name="newCat" maxlength="60">';
        lab.hidden = true;
        cat.closest('label').after(lab);
        cat.addEventListener('change', () => { lab.hidden = cat.value !== '__new'; if (!lab.hidden) $('input', lab).focus(); });
      }
    };
    $('#newP', box)?.addEventListener('click', () => withHint());
    $('#impP', box)?.addEventListener('click', () => setHash('stock', { tab: 'import' }));
    $$('[data-tex]', box).forEach((b) => { b.onclick = act(() => texCard(Number(b.dataset.tex))); });
    $$('[data-edit]', box).forEach((b) => { b.onclick = () => withHint(list.find((x) => x.id === Number(b.dataset.edit))); });
    // Delete for good: the server refuses (and says why) while there is stock,
    // history or a recipe that uses it.
    $$('[data-del]', box).forEach((b) => { b.onclick = act(async () => {
      const x = list.find((y) => y.id === Number(b.dataset.del));
      const vars = list.filter((c) => c.parent_id === x.id).length;
      if (!confirm(`"${x.name}"${vars ? ` va uning ${vars} ta varianti` : ''} butunlay o'chirilsinmi? Qaytarib bo'lmaydi.`)) return;
      await erp('DELETE', `/products/${x.id}`);
      flash(`"${x.name}" o'chirildi`);
      route();
    }); });
  },

  // Oxliq: finished products taken for the technologist; containers and labels back washed.
  async oxliq(box) {
    const p = hashParams();
    const f = { from: p.get('from') || addDays(todayLocal(), -7), to: p.get('to') || todayLocal() };
    const [list, places] = await Promise.all([erp('GET', `/oxliq?from=${f.from}&to=${f.to}`), erp('GET', '/oxliq/places')]);
    box.innerHTML = `
      <div class="row" style="margin-bottom:12px">
        <label>Dan<input type="date" id="from" value="${f.from}"></label><label>Gacha<input type="date" id="to" value="${f.to}"></label>
        <div class="row" style="flex:2;justify-content:flex-end">${places.length ? '<button class="small" id="newOx">+ Oxliqqa berish</button>' : ''}</div>
      </div>
      <p class="muted" style="margin-top:0">Texnolog ombordan olgan tayyor mahsulot Oxliq bo'lib texnolog bosqichiga o'tadi; idishi va etiketkasi "Yuvilgan" statusi bilan Idish omboriga qaytadi.</p>
      <div class="card table-wrap"><table><thead><tr><th>Raqam</th><th>Sana</th><th>Ombor</th><th>Mahsulotlar</th><th class="num">Oxliq, kg</th>${costs() ? '<th class="num">Tannarx</th><th class="num">1 kg</th>' : ''}<th>Holati</th><th>Kim</th></tr></thead><tbody>
      ${list.map((d) => `<tr><td><a href="#" data-ox="${d.id}">${esc(d.label)}</a></td><td>${fmtDate(d.doc_date)}</td><td>${esc(d.warehouse ?? '')}</td>
        <td>${d.products.map((x) => `${esc(x.product)} × ${fmtQty(x.qty)}`).join(', ')}</td><td class="num">${fmtQty(d.kg)}</td>
        ${costs() ? `<td class="num">${fmtMoney(d.cost)}</td><td class="num">${fmtMoney(d.unit_cost)}</td>` : ''}<td>${docBadge(d.status)}</td>
        <td class="muted">${esc(String(d.created_by ?? '').replace(/^user:/, ''))}</td></tr>`).join('') || '<tr><td colspan="9" class="muted">Oxliq hujjati yo\'q</td></tr>'}
      </tbody></table></div>`;
    const go = () => setHash('stock', { tab: 'oxliq', from: $('#from', box).value, to: $('#to', box).value });
    $$('input', box).forEach((el) => { el.onchange = go; });
    box.onclick = (e) => {
      const a = e.target.closest('[data-ox]');
      if (a) { e.preventDefault(); oxliqView(list.find((d) => d.id === Number(a.dataset.ox))); }
    };
    if ($('#newOx', box)) $('#newOx', box).onclick = () => oxliqForm(places);
  },

  async ogoh(box) {
    const all = hashParams().get('all') === '1';
    const list = await erp('GET', `/alerts${all ? '?all=1' : ''}`);
    box.innerHTML = `<div class="row" style="margin-bottom:12px"><label style="display:flex;gap:8px;color:var(--text);flex:none"><input type="checkbox" id="all" ${all ? 'checked' : ''}> Yopilganlarini ham ko'rsatish</label></div>
      <div class="card table-wrap"><table><thead><tr><th>Vaqt</th><th>Xabar</th><th>Hujjat</th><th></th></tr></thead><tbody>
      ${list.map((a) => `<tr class="${a.resolved_at ? 'voided' : ''}"><td>${fmtDate(a.created_at)}</td><td>${esc(a.text)}</td><td>${a.doc_id ? `<a href="#stock-doc?id=${a.doc_id}">ochish</a>` : ''}</td>
        <td>${a.resolved_at ? `<span class="muted">${esc(String(a.resolved_by ?? '').replace(/^user:/, ''))}</span>` : `<button class="ghost small" data-res="${a.id}">Ko'rildi</button>`}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Ogohlantirish yo\'q</td></tr>'}
      </tbody></table></div>`;
    $('#all', box).onchange = (e) => setHash('stock', { tab: 'ogoh', all: e.target.checked ? '1' : '' });
    $$('[data-res]', box).forEach((b) => { b.onclick = act(async () => { await erp('POST', `/alerts/${b.dataset.res}/resolve`); route(); }); });
  },

  // Bildirishnomalar: a minus balance alert goes only to the people set here for that product
  // kind — nobody by default (no keeper, no monoblock). "Kam qoldiq" comes later.
  async bildir(box) {
    const o = await erp('GET', '/settings/notify');
    let neg = { ...o.negative };
    const uName = (u) => u.name || u.login;
    const name = (id) => { const u = o.users.find((x) => x.id === id); return u ? uName(u) : `#${id}`; };
    const save = async (msg) => {
      const r = await erp('PUT', '/settings/notify', { negative: neg });
      neg = { ...r.negative };
      flash(msg);
      draw();
    };
    const draw = () => {
      box.innerHTML = `<div class="card"><h2>Manfiy qoldiq</h2>
        <p class="muted">Biror mahsulot omborda (yoki bosqichda) minusga tushganda bildirishnoma faqat shu yerda shu turga belgilangan xodimlarga ilovada chiqadi. Hech kim belgilanmasa — hech kimga (ombor mas'uliga ham, monoblokka ham) bormaydi. Omborlar bo'limidagi "Manfiyga tushganda ogohlantirish" belgisi avvalgidek ishlaydi; barcha ogohlantirishlar "Ogohlantirishlar" bo'limida ko'rinadi.</p>
        <table><thead><tr><th>Mahsulot turi</th><th>Kimga boradi</th></tr></thead><tbody>
        ${Object.entries(o.kinds).map(([k, label]) => `<tr><td style="white-space:nowrap">${esc(label)}</td><td>
          <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">
            ${(neg[k] ?? []).map((id) => `<span class="badge">${esc(name(id))} <a href="#" data-rm="${k}:${id}" title="Olib tashlash" style="margin-left:4px">✕</a></span>`).join('') || '<span class="muted">hech kimga</span>'}
            <select data-add="${k}" style="max-width:240px"><option value="">+ xodim qo'shish</option>
              ${o.users.filter((u) => !(neg[k] ?? []).includes(u.id)).map((u) => `<option value="${u.id}">${esc(uName(u))}${u.name ? ` (${esc(u.login)})` : ''}</option>`).join('')}</select>
          </div></td></tr>`).join('')}
        </tbody></table></div>
        <div class="card muted" style="margin-top:12px">Kam qoldiq bildirishnomasi keyinroq shu yerga qo'shiladi.</div>`;
      $$('[data-add]', box).forEach((sel) => { sel.onchange = act(async () => {
        if (!sel.value) return;
        const k = sel.dataset.add; const id = Number(sel.value);
        neg = { ...neg, [k]: [...(neg[k] ?? []), id] };
        await save(`${o.kinds[k]}: ${name(id)} qo'shildi`);
      }); });
      $$('[data-rm]', box).forEach((a) => { a.onclick = act(async (e) => {
        e?.preventDefault?.();
        const [k, idS] = a.dataset.rm.split(':'); const id = Number(idS);
        neg = { ...neg, [k]: (neg[k] ?? []).filter((x) => x !== id) };
        await save(`${o.kinds[k]}: ${name(id)} olib tashlandi`);
      }); });
    };
    draw();
  },

  async sozlama(box) {
    const [reasons, units, sp] = await Promise.all([erp('GET', '/reasons?section=warehouse'), erp('GET', '/units'), erp('GET', '/stock-pnl')]);
    const manage = can('stock.manage');
    box.innerHTML = `<div class="grid2">
      <div class="card"><h2>Hisobdan chiqarish sabablari</h2>
        <p class="muted">"Xodim hisobiga" sabab tanlansa, mahsulot tannarxi xodim qarziga yoziladi (oylikdan ushlanadi). Aks holda — kompaniya zarari: <b>Xarajat moddasi</b> belgilangan bo'lsa Foyda-zarar hisobotida "Hisobdan chiqarish — sabab nomi" qatorida ko'rinadi, belgilanmagan bo'lsa yozilmaydi.</p>
        <table><tbody>${reasons.map((r) => `<tr class="${r.active ? '' : 'voided'}"><td>${esc(r.name)}</td><td class="muted">${r.charge === 'staff' ? 'Xodim hisobiga' : 'Kompaniya (zarar)'}${r.charge !== 'staff' ? (r.pnl ? ' · <b>Xarajat moddasi</b>' : ' · <span class="muted">Foyda-zararga yozilmaydi</span>') : ''}</td>
          <td>${manage ? `<button class="ghost small" data-reason="${r.id}">Tahrirlash</button>` : ''}</td></tr>`).join('')}</tbody></table>
        ${manage ? '<button class="small" id="newReason" style="margin-top:8px">+ Sabab</button>' : ''}</div>
      <div class="card"><h2>Inventarizatsiya — Foyda-zarar</h2>
        <p class="muted">Belgilangani Foyda-zarar hisobotiga yoziladi; belgisi olinsa o'sha paytdan keyingi inventarizatsiyalar yozilmaydi (eskilari o'zgarmaydi).</p>
        <label style="display:flex;gap:8px;align-items:center;color:var(--text)"><input type="checkbox" data-sp="loss" ${sp.loss ? 'checked' : ''} ${manage ? '' : 'disabled'}> Kamomad (yutqazish) — <b>Xarajat moddasi</b></label>
        <label style="display:flex;gap:8px;align-items:center;color:var(--text);margin-top:8px"><input type="checkbox" data-sp="surplus" ${sp.surplus ? 'checked' : ''} ${manage ? '' : 'disabled'}> Ortiqcha (yutish) — <b>Daromad moddasi</b></label></div>
      <div class="card"><h2>O'lchov birliklari</h2>
        <table><tbody>${units.map((u) => `<tr class="${u.active ? '' : 'voided'}"><td>${esc(u.name)}</td><td class="muted">${esc(u.short ?? '')}</td><td class="muted">${u.decimals} xona</td>
          <td>${can('catalog.manage') ? `<button class="ghost small" data-unit="${u.id}">Tahrirlash</button>` : ''}</td></tr>`).join('')}</tbody></table>
        ${can('catalog.manage') ? '<button class="small" id="newUnit" style="margin-top:8px">+ Birlik</button>' : ''}</div>
    </div>`;
    // no "Daromad va xarajat moddalari" (2026-12-04): the reason's name is the Foyda-zarar line
    const reasonForm2 = (r = null) => openForm({
      title: r ? 'Sababni tahrirlash' : 'Yangi sabab',
      fields: [
        { name: 'name', label: 'Nomi', value: r?.name, required: true },
        { name: 'charge', label: 'Kim hisobiga', type: 'select', options: [['company', 'Kompaniya (zarar)'], ['staff', 'Xodim hisobiga']], value: r?.charge ?? 'company' },
        { name: 'pnl', label: "Xarajat moddasi — Foyda-zararga yozilsin (kompaniya zarari bo'lsa)", type: 'checkbox', value: r ? !!r.pnl : true },
        ...(r ? [{ name: 'active', label: 'Faol', type: 'checkbox', value: !!r.active }] : []),
      ],
      onSubmit: (d) => (r ? erp('PATCH', `/reasons/${r.id}`, d) : erp('POST', '/reasons', d)),
    });
    $$('[data-sp]', box).forEach((c) => { c.onchange = act(async () => {
      await erp('PUT', '/stock-pnl', { [c.dataset.sp]: c.checked });
      flash(c.checked ? "Foyda-zararga yoziladi (shu paytdan)" : "Foyda-zararga yozilmaydi (shu paytdan)");
    }); });
    $('#newReason', box)?.addEventListener('click', () => reasonForm2());
    $$('[data-reason]', box).forEach((b) => { b.onclick = () => reasonForm2(reasons.find((x) => x.id === Number(b.dataset.reason))); });
    const unitForm = (u = null) => openForm({
      title: u ? 'Birlikni tahrirlash' : 'Yangi birlik',
      fields: [{ name: 'name', label: 'Nomi', value: u?.name, required: true }, { name: 'short', label: 'Qisqa', value: u?.short },
        { name: 'decimals', label: 'Kasr xonalari (0–3)', type: 'number', min: 0, value: u?.decimals ?? 3 },
        ...(u ? [{ name: 'active', label: 'Faol', type: 'checkbox', value: !!u.active }] : [])],
      onSubmit: (d) => (u ? erp('PATCH', `/units/${u.id}`, d) : erp('POST', '/units', d)),
    });
    $('#newUnit', box)?.addEventListener('click', () => unitForm());
    $$('[data-unit]', box).forEach((b) => { b.onclick = () => unitForm(units.find((x) => x.id === Number(b.dataset.unit))); });
  },

  async import(box) {
    const kinds = [['products', 'Mahsulotlar (nomenklatura)', 'catalog.manage']].filter((k) => can(k[2]));
    box.innerHTML = kinds.map(([k, t]) => `<div class="card" data-kind="${k}"><h2>${t}</h2>
      <p class="muted">1) Shablonni yuklab oling va to'ldiring. 2) Faylni tanlang — avval tekshiruv natijasi ko'rsatiladi. 3) Xato bo'lmasa "Import qilish".</p>
      <div class="row"><button class="ghost" data-tpl>Shablonni yuklab olish</button><input type="file" accept=".xlsx" data-file><button data-check>Tekshirish</button><button data-run hidden>Import qilish</button></div>
      <div data-out style="margin-top:12px"></div></div>`).join('') || '<p class="muted">Ruxsat yo\'q</p>';
    $$('[data-kind]', box).forEach((card) => {
      const kind = card.dataset.kind;
      let file = null;
      $('[data-tpl]', card).onclick = act(async () => {
        const res = await request('GET', `/api/erp/import/${kind}/template.xlsx`);
        if (!res.ok) throw new Error('Yuklab bo\'lmadi');
        const url = URL.createObjectURL(await res.blob());
        Object.assign(document.createElement('a'), { href: url, download: `${kind === 'products' ? 'mahsulotlar' : 'boshlangich-qoldiq'}-shablon.xlsx` }).click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      });
      const send = async (dryRun) => {
        if (!file) throw new Error('Faylni tanlang');
        return erp('POST', `/import/${kind}`, { file: await fileToBase64(file), dryRun });
      };
      const out = $('[data-out]', card); const run = $('[data-run]', card);
      $('[data-file]', card).onchange = (e) => { file = e.target.files[0]; run.hidden = true; out.innerHTML = ''; };
      $('[data-check]', card).onclick = act(async () => {
        const r = await send(true);
        const s = r.summary;
        out.innerHTML = `<p>${kind === 'products' ? `Qatorlar: ${s.rows} · yangi: ${s.create} · yangilanadi: ${s.update}` : `Qatorlar: ${s.rows} · omborlar: ${s.warehouses}`} · xato: <b class="${s.errors ? 'err' : ''}">${s.errors}</b></p>
          ${r.errors.length ? `<table><tbody>${r.errors.map((e) => `<tr><td>${e.row}-qator</td><td class="err">${esc(e.error)}</td></tr>`).join('')}</tbody></table>` : ''}`;
        run.hidden = !r.ok;
      });
      run.onclick = act(async () => {
        const r = await send(false);
        flash(kind === 'products' ? `Import tugadi: ${r.summary.create} ta yangi, ${r.summary.update} ta yangilandi` : `Import tugadi: ${r.docs?.length ?? 0} ta hujjat`);
        run.hidden = true; out.innerHTML = '';
        erpMeta = null;
      });
    });
  },
};

// ------------------------------------------------------------------ pages
// "Sotuvda mavjud" on a product card: an idish / xomashyo (e.g. an empty 4 kg pail) can be sold too —
// it then shows in Narxlash, and with a price there in Oddiy sotuv, agent sales and returns
// (finished, semi and recycled goods are on sale anyway).
// finished goods can always be sold; any other kind only with "Sotuvda mavjud" on in its card
const saleSwitch = (kind) => kind !== 'finished';

views.stock = async (v) => {
  const tab = hashParams().get('tab') || 'qoldiq';
  await loadMeta();
  v.innerHTML = `${tabsHtml(tab === 'karta' ? 'qoldiq' : tab)}<div id="stockBox"><p class="muted">Yuklanmoqda...</p></div>`;
  $$('[data-tab]', v).forEach((b) => { b.onclick = () => setHash('stock', { tab: b.dataset.tab }); });
  await (stockTabs[tab] ?? stockTabs.qoldiq)($('#stockBox', v));
};

views['stock-doc'] = async (v) => {
  const id = Number(hashParams().get('id'));
  const [d] = await Promise.all([erp('GET', `/docs/${id}`), loadMeta()]);
  const inv = d.type === 'inventory';
  const isMine = d.created_by === `user:${me.login}`;
  const actions = [];
  if (d.status === 'draft' && inv) actions.push('<button data-a="edit" class="ghost">Sanoqni tahrirlash</button>', '<button data-a="post">Farqlarni ko\'rish va o\'tkazish</button>');
  else if (d.status === 'draft') actions.push('<button data-a="postplain">O\'tkazish</button>');
  if (d.status === 'sent') actions.push('<button data-a="accept">Qabul qilish</button>', '<button data-a="reject" class="ghost">Rad etish</button>');
  if (['draft', 'sent', 'posted'].includes(d.status) && d.source !== 'shift' && (can('stock.cancel') || (isMine && (d.status !== 'posted' || can('stock.cancel_own'))))) actions.push('<button data-a="cancel" class="danger">Bekor qilish</button>');
  const showBook = inv && d.status !== 'draft';
  v.innerHTML = `<p><a href="#stock?tab=hujjat">← Hujjatlar</a></p>
    <div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">${esc(d.type_label)} ${esc(d.label)} ${docBadge(d.status)}</h2><div class="row">${actions.join('')}</div></div>
      <div class="grid2" style="margin:12px 0 0">
        <div><div class="muted">Sana</div>${fmtDate(d.doc_date)}</div>
        ${d.from_name ? `<div><div class="muted">Kimdan</div>${esc(d.from_name)}</div>` : ''}
        ${d.to_name && !(inv && erpMeta?.common) ? `<div><div class="muted">${inv ? 'Ombor' : 'Kimga'}</div>${esc(d.to_name)}</div>` : ''}
        ${inv ? `<div><div class="muted">Turi</div>${erpMeta?.common ? `${d.kinds ? `Qisman: ${d.kinds.map((k) => esc(erpMeta.productKinds[k] ?? k)).join(', ')}` : 'To\'liq'}${d.mode === 'full' ? " · sanalmaganlar 0" : ''}` : d.mode === 'full' ? 'To\'liq' : 'Qisman'}</div>` : ''}
        ${d.reason ? `<div><div class="muted">Sabab</div>${esc(d.reason)}</div>` : ''}
        ${d.charge_user_name ? `<div><div class="muted">Xodim hisobiga</div>${esc(d.charge_user_name)}</div>` : ''}
        <div><div class="muted">Yaratdi</div>${esc(String(d.created_by ?? '').replace(/^user:/, ''))} · ${fmtDate(d.created_at)}</div>
        ${d.posted_at ? `<div><div class="muted">O'tkazdi</div>${esc(String(d.posted_by ?? '').replace(/^user:/, ''))} · ${fmtDate(d.posted_at)}</div>` : ''}
        ${d.reject_reason ? `<div><div class="muted">Rad etish sababi</div>${esc(d.reject_reason)}</div>` : ''}
        ${d.cancel_reason ? `<div><div class="muted">Bekor qilish sababi</div>${esc(d.cancel_reason)} · ${fmtDate(d.cancelled_at)}</div>` : ''}
        ${d.note ? `<div><div class="muted">Izoh</div>${esc(d.note)}</div>` : ''}
      </div></div>
    ${d.charges?.length ? `<div class="card"><h2>Kamomad xodimlar hisobiga</h2><table><tbody>${d.charges.map((c) => `<tr><td>${esc(c.name)}</td>${costs() ? `<td class="num">${fmtMoney(c.amount)}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : ''}
    <div class="card table-wrap"><table><thead><tr><th>Mahsulot</th>${showBook ? '<th class="num">Hisobda</th><th class="num">Sanalgan</th><th class="num">Farq</th>' : '<th class="num">Miqdor</th>'}
      ${costs() ? '<th class="num">Summa</th>' : ''}</tr></thead><tbody>
      ${d.lines.map((l) => `<tr><td>${esc(l.product)}${l.status && l.status !== 'new' ? ` <span class="muted">· ${esc(l.status_label ?? l.status)}</span>` : ''}</td>${showBook ? `<td class="num">${fmtQty(l.book)}</td><td class="num">${fmtQty(l.qty)}</td>
        <td class="num" style="color:${(l.diff ?? 0) < 0 ? 'var(--err)' : (l.diff ?? 0) > 0 ? 'var(--ok)' : 'inherit'}">${(l.diff ?? 0) > 0 ? '+' : ''}${fmtQty(l.diff)}</td>` : `<td class="num">${fmtQty(l.qty)} ${esc(l.unit)}</td>`}
        ${costs() ? `<td class="num">${fmtMoney(l.cost)}</td>` : ''}</tr>`).join('')}
      ${costs() ? `<tr><td colspan="${showBook ? 4 : 2}"><b>Jami</b></td><td class="num"><b>${fmtMoney(d.total_cost)}</b></td></tr>` : ''}
    </tbody></table></div>`;
  const a = (name, fn) => { const b = $(`[data-a=${name}]`, v); if (b) b.onclick = act(fn); };
  a('edit', () => openDocForm('inventory', { doc: d }));
  a('post', () => inventoryPost(d.id));
  a('postplain', async () => { await erp('POST', `/docs/${d.id}/post`, {}); flash('O\'tkazildi'); route(); });
  a('accept', async () => { await erp('POST', `/docs/${d.id}/accept`, {}); flash('Qabul qilindi'); route(); });
  a('reject', () => openForm({ title: 'Topshirishni rad etish', fields: [{ name: 'reason', label: 'Sabab', required: true }], submit: 'Rad etish',
    onSubmit: (x) => erp('POST', `/docs/${d.id}/reject`, x) }));
  a('cancel', () => openForm({ title: `${d.label} ni bekor qilish`, danger: true, submit: 'Bekor qilish',
    intro: d.status === 'posted' ? '<p class="muted">Hujjat to\'liq teskari yoziladi: qoldiq, xodim qarzi va xarajatlar qaytadi. Mahsulot allaqachon boshqa joyga ketgan bo\'lsa, bekor qilib bo\'lmaydi.</p>' : '',
    fields: [{ name: 'reason', label: 'Sabab', required: true }], onSubmit: (x) => erp('POST', `/docs/${d.id}/cancel`, x) }));
};

// Register the page (before "Mahsulotlar" of milk collection) and its detail route.
PAGES.push(['stock', 'Ombor', 'stock.view_all', 'stock']);
PAGE_PARENT['stock-doc'] = 'stock';
if (me) show();

// ------------------------------------------------------------------ Oxliq dialogs
function oxliqView(d) {
  const dlg = $('#dlg');
  const row = (x, extra = '') => `<tr><td>${esc(x.product)}</td><td class="num">${fmtQty(x.qty)} ${esc(x.unit)}</td>${extra}${costs() ? `<td class="num">${fmtMoney(x.unit_cost)}</td><td class="num">${fmtMoney(x.cost)}</td>` : ''}</tr>`;
  const head = (a) => `<tr><th>${a}</th><th class="num">Miqdor</th><th></th>${costs() ? '<th class="num">1 birlik</th><th class="num">Summa</th>' : ''}</tr>`;
  dlg.innerHTML = `<form method="dialog"><h2>Oxliq ${esc(d.label)} ${docBadge(d.status)}</h2>
    <p class="muted">${fmtDate(d.doc_date)} · ${esc(d.warehouse ?? '')} → ${esc(d.stage ?? '')} · ${esc(String(d.created_by ?? '').replace(/^user:/, ''))}</p>
    <div class="table-wrap"><table><thead>${head('Olingan mahsulotlar')}</thead><tbody>${d.products.map((x) => row(x, `<td class="muted">${fmtQty(x.kg)} kg</td>`)).join('')}</tbody>
      <thead>${head('Omborga qaytdi (Yuvilgan)')}</thead><tbody>${d.washed.map((x) => row(x, `<td class="muted">${esc(x.warehouse ?? '')}</td>`)).join('')}</tbody></table></div>
    <p style="font-size:16px"><b>Oxliq: ${fmtQty(d.kg)} kg</b>${costs() ? ` · tannarx ${fmtMoney(d.cost)} · 1 kg ${fmtMoney(d.unit_cost)}` : ''}</p>
    ${d.status === 'cancelled' ? `<p class="err">Bekor qilingan: ${esc(d.cancel_reason ?? '')}</p>` : ''}
    <p class="err" id="dlgErr"></p><div class="actions"><button type="button" class="ghost" value="cancel">Yopish</button>
      ${d.status === 'posted' && (can('stock.manage') || d.created_by_id === me?.id) ? '<button type="button" class="danger" id="oxCancel">Bekor qilish</button>' : ''}</div></form>`;
  $('button[value=cancel]', dlg).onclick = () => dlg.close();
  const c = $('#oxCancel', dlg);
  if (c) c.onclick = async () => {
    const reason = prompt('Bekor qilish sababi');
    if (!reason) return;
    try { await erp('POST', `/oxliq/${d.id}/cancel`, { reason }); dlg.close(); flash(`${d.label} bekor qilindi`); route(); } catch (ex) { $('#dlgErr').textContent = ex.message; }
  };
  dlg.showModal();
}

async function oxliqForm(places) {
  const dlg = $('#dlg');
  let wh = places[0].id;
  const qty = {};
  const draw = async () => {
    const prods = await erp('GET', `/oxliq/products?warehouseId=${wh}`);
    const sees = places.find((x) => x.id === wh)?.sees;
    const kg = prods.reduce((a, x) => a + (Number(qty[x.id]) || 0) * (x.netto_g ?? 0) / 1000, 0);
    dlg.innerHTML = `<form method="dialog"><h2>Oxliqqa berish</h2>
      <label>Ombor<select name="wh" data-plain>${places.map((x) => `<option value="${x.id}" ${x.id === wh ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <div class="table-wrap" style="max-height:50vh;overflow:auto"><table><thead><tr><th>Mahsulot</th>${sees ? '<th class="num">Bor</th>' : ''}<th class="num">Nechta</th></tr></thead><tbody>
      ${prods.map((x) => `<tr><td>${esc(x.name)}<div class="muted" style="font-size:12px">${x.ready ? `${esc(x.pack)}${x.label ? ` · ${esc(x.label)}` : ''}` : `<span class="warn">${esc(x.why)}</span>`}</div></td>
        ${sees ? `<td class="num">${fmtQty(x.qty)}</td>` : ''}<td class="num"><input type="number" min="0" step="1" data-q="${x.id}" value="${qty[x.id] ?? ''}" ${x.ready ? '' : 'disabled'} style="width:90px"></td></tr>`).join('')
        || `<tr><td colspan="3" class="muted">Tayyor mahsulot yo'q</td></tr>`}</tbody></table></div>
      <p style="font-size:16px">Chiqadigan Oxliq: <b id="oxKg">${fmtQty(kg)}</b> kg</p>
      <p class="err" id="dlgErr"></p><div class="actions"><button type="button" class="ghost" value="cancel">Bekor</button><button value="ok">Saqlash</button></div></form>`;
    const form = $('form', dlg);
    form.elements.wh.onchange = (e) => { wh = Number(e.target.value); Object.keys(qty).forEach((k) => delete qty[k]); draw(); };
    form.oninput = (e) => {
      if (!e.target.dataset.q) return;
      qty[e.target.dataset.q] = e.target.value;
      $('#oxKg', dlg).textContent = fmtQty(prods.reduce((a, x) => a + (Number(qty[x.id]) || 0) * (x.netto_g ?? 0) / 1000, 0));
    };
    $('button[value=cancel]', dlg).onclick = () => dlg.close();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const lines = Object.entries(qty).filter(([, v]) => Number(v) > 0).map(([id, v]) => ({ productId: Number(id), qty: Number(v) }));
      try {
        const d = await erp('POST', '/oxliq', { uuid: crypto.randomUUID(), warehouseId: wh, lines });
        dlg.close(); flash(`${d.label}: ${fmtQty(d.kg)} kg Oxliq texnolog bosqichiga o'tdi`); route();
      } catch (ex) { $('#dlgErr').textContent = ex.message; }
    };
  };
  await draw();
  if (!dlg.open) dlg.showModal();
}
