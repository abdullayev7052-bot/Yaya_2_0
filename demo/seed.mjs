// The sample company, part 2: two weeks of work, day by day, then this morning half done.
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { A, DAYS, HH, NAME, P2, RealDate as R, S, SA, T, TODAY, at, b, boil, call, db, get, goods, main, method, ok, p, people, plus, post, put, r, relog, retail, runChecks, shops, soft, tvorogFromStock, u, v, wr } from './seed1.mjs';

const rnd = (() => { let x = 12345; return (a, z) => { x = (x * 1103515245 + 12345) % 2147483648; return a + (Math.floor(x / 65536) % (z - a + 1)); }; })();
const want = (sc = 1) => [[p.qatiq, 14 + rnd(0, 8)], [p.kefir, 6 + rnd(0, 5)], [p.smetana, 9 + rnd(0, 6)], [p.tvorog, 2 + rnd(0, 3)], [p.qaymoq, 4 + rnd(0, 3)]].map(([productId, q]) => ({ productId, qty: Math.max(1, Math.round(q * sc)) }));
const order = (i, s, day, sc = 1) => put(T[`agent${i + 1}`], `${SA}/orders`, { customerId: s, deliveryDate: day, lines: want(sc) });
const route = (d, i) => shops[i].filter((_, j) => (j + d + 100) % 5 !== 0); // four of five shops a day
const texRecipe = (pid, code) => db.prepare('SELECT recipe_id FROM product_stages WHERE product_id = ? AND stage_id = ?').get(pid, S[code]).recipe_id;
const line = (pid, code, fill, kg) => [{ lineId: db.prepare('SELECT id FROM recipe_lines WHERE recipe_id = ? AND product_id = ?').get(texRecipe(pid, code), fill).id, productId: fill, qty: kg }];
const FILL = { [p.qatiq]: ['pour', p.qq, 0.4], [p.kefir]: ['pour', p.kq, 1], [p.smetana]: ['pour', p.sq, 0.2], [p.tvorog]: ['pack', p.tkg, 0.5], [p.qaymoq]: ['pack', p.cream, 0.2] };
const B = '/api/erp/prod/batches';
const fill = (pid, units, x = {}) => { const [c, f, n] = FILL[pid]; return post(c === 'pour' ? T[x.who ?? 'quyuvchi'] : T.qadoqlovchi, B, { stageId: S[c], productId: pid, units, lines: line(pid, c, f, Math.round(units * n * 1.01 * 100) / 100), ...(x.workers ? { workers: x.workers } : {}) }); };
const step = (id, c, qty, x = {}) => post(T[{ incubator: 'issiqxona', cold: 'issiqxona', cap: 'qopqoq' }[c]], `${B}/${id}/step`, { stageId: S[c], qty, ...x });
const cook = async (recipe, main0, out) => { const t = await post(T.texnolog, '/api/erp/prod/tasks', { stageId: S.produce, recipeId: recipe.id, factor: main0 / 100 }); return post(T.texnolog, `/api/erp/prod/tasks/${t.id}/complete`, { outputQty: out }); };
const collect = async (d, extra = 0, accept = true) => {
  at(d, '07:05'); const day = plus(d); const iso = (t) => new R(R.parse(`${day}T${t}:00+05:00`)).toISOString(); const uuid = `sut-${day}`;
  const c = HH.map(([, , q], i) => ({ uuid: `${uuid}-${i}`, shiftUuid: uuid, supplierId: i + 1, productId: 1, quantity: Math.round(q * 0.66) + rnd(0, 3), collectedAt: iso(`06:${10 + i * 6}`) }));
  c[3].quantity += extra;
  const rr = await post(T.sutchi, '/api/mobile/sync', { shifts: [{ uuid, openedAt: iso('06:05'), closedAt: iso('07:00') }], collections: c, ops: [], payments: [] });
  if (rr.rejected?.length || rr.shifts.rejected.length) console.log('SYNC', JSON.stringify(rr).slice(0, 300));
  const id = db.prepare('SELECT id FROM shifts WHERE client_uuid = ?').get(uuid).id; if (accept) { at(d, '07:20'); await post(T.omborchi, `/api/admin/shifts/${id}/accept`, {}); }
  return { id, kg: c.reduce((a, x) => a + x.quantity, 0) };
};
const rows = async () => new Map((await get(b(), '/api/erp/stock')).rows.filter((x) => x.holder_name === 'Umumiy qoldiq').map((x) => [x.product_id, x]));
const stock = async (pid) => { const x = (await rows()).get(pid); return x ? x.qty - (x.expired_qty ?? 0) : 0; };

for (let i = 0; i < 3; i++) { at(-DAYS - 1, '15:00'); for (const s of shops[i]) await order(i, s, plus(route(-DAYS, i).includes(s) ? -DAYS : -DAYS + 1)); }
async function sellDay(d) {
  const day = plus(d);
  at(d, '07:30'); const cf = await post(T.omborchi, `${SA}/orders/confirm`, { to: day }); if (cf.short.length) console.log(day, 'short', cf.short.length);
  for (const i of [0, 1, 2]) {
    at(d, `08:${10 + i * 8}`); const TA = T[`agent${i + 1}`];
    const os = db.prepare("SELECT o.id, o.customer_id FROM sales_orders o WHERE o.delivery_date = ? AND o.agent_id = ? AND o.status = 'new' AND o.confirmed_at IS NOT NULL").all(day, A[i]);
    const tot = {}; for (const o of os) { o.lines = db.prepare('SELECT product_id, qty FROM sales_order_lines WHERE order_id = ?').all(o.id); for (const l of o.lines) tot[l.product_id] = (tot[l.product_id] ?? 0) + l.qty; }
    const crates = 10 + rnd(0, 4); const ld = await post(T.omborchi, `${SA}/loads`, { agentId: A[i], crates, lines: Object.entries(tot).map(([id, q]) => ({ productId: Number(id), orderQty: q, reserveQty: 2 })) });
    at(d, `08:${14 + i * 8}`); await post(TA, `${SA}/loads/${ld.id}/accept`, {});
    let cash = 0;
    for (const [k, o] of os.entries()) {
      at(d, `${String(10 + k).padStart(2, '0')}:${10 + i * 5}`);
      const total = o.lines.reduce((a, l) => a + l.qty * P2[l.product_id], 0); const paid = Math.round(total * [1, 0.9, 1, 0.8][(k + d + 100) % 4] / 1000) * 1000; const card = k === 1 ? Math.round(paid / 3000) * 1000 : 0;
      const had = db.prepare("SELECT 1 FROM sales_visits WHERE customer_id = ? AND status = 'done'").get(o.customer_id);
      await post(TA, `${SA}/visits`, { customerId: o.customer_id, sale: o.lines.map((l) => ({ productId: l.product_id, qty: l.qty })), ...(had && (k + d + 100) % 3 === 0 ? { returns: [{ productId: p.qatiq, qty: 1 + rnd(0, 2) }] } : {}), payment: { cash: paid - card, ...(card ? { card } : {}) }, nextOrder: { deliveryDate: plus(d + (route(d + 1, i).includes(o.customer_id) ? 1 : 2)), lines: want() } });
      cash += paid - card;
    }
    if (d % 4 === 0 && i === 0) { const xt = (await get(TA, `${SA}/my/expenses`)).types[0].id; await post(TA, `${SA}/my/expenses`, { typeId: xt, amount: 60000, note: "Yoqilg'i" }); cash -= 60000; }
    at(d, `17:${10 + i * 6}`);
    // yesterday evening: agent 2's return and money and agent 3's money wait for the storekeeper, agent 3 has not returned yet
    const last = d === -1;
    if (!(last && i === 2)) { const ret = await soft(post(TA, `${SA}/my/return`, { crates })); if (ret && !(last && i === 1)) await soft(post(T.omborchi, `${SA}/returns/${ret.id}/accept`, {})); }
    if (cash > 0) { const h = await soft(post(TA, `${SA}/my/cash`, { amount: cash, ...(last ? { note: 'Kunlik tushum' } : {}) })); if (h && !(last && i >= 1)) await soft(post(T.omborchi, `${SA}/handovers/${h.id}/accept`, {})); }
  }
}
async function pos(d, n) {
  for (let k = 0; k < n; k++) {
    at(d, `${String(9 + k).padStart(2, '0')}:${20 + rnd(0, 30)}`); const st = await rows();
    const ls = [goods[rnd(0, 4)], goods[rnd(0, 4)]].filter((x, i, a) => a.indexOf(x) === i).map((productId) => ({ productId, qty: 1 + rnd(0, 3) })).filter((l) => (st.get(l.productId)?.qty ?? 0) > 30); if (!ls.length) continue;
    const total = ls.reduce((a, l) => a + l.qty * retail[l.productId], 0); const who = k % 3 === 0 ? T.omborchi : T.sotuvchi; const per = k === 2 ? people[(d + 90) % 3] : null;
    await soft(post(who, `${SA}/pos/sale`, { lines: ls, ...(per ? { personId: per } : {}), payments: [{ method: per ? 'debt' : k === 1 ? 'card' : 'cash', amount: total }] }));
  }
}
for (let d = -DAYS; d < 0; d++) {
  if (d % 4 === 0) { at(d, '05:30'); for (const l of Object.keys(u)) await relog(l); }
  const c = await collect(d, rnd(0, 10) + (d === -1 ? 110 : 0)); // the last day's extra milk goes to Qatiq 5%
  await sellDay(d);
  at(d, '08:00'); await cook(r.q, 94, 91 + rnd(0, 2)); at(d, '08:40'); await cook(r.k, 115, 112 + rnd(0, 2)); at(d, '09:20'); await cook(r.s, 32, 31); at(d, '09:50'); await cook(r.t, 140, 26 + rnd(0, 2));
  if (d === -1) { at(d, '10:05'); await cook(r.q5, 104, 104); }
  const made = []; const U = { [p.qatiq]: 216 + rnd(0, 6), [p.kefir]: 106 + rnd(0, 4), [p.smetana]: 148, [p.tvorog]: 45 + rnd(0, 6), [p.qaymoq]: 70 + rnd(0, 6) };
  at(d, '10:30'); made.push([await fill(p.qatiq, U[p.qatiq], { workers: [u.quyuvchi, u.quyuvchi2] }), ['incubator', 'cold', 'cap']]); at(d, '11:20'); made.push([await fill(p.kefir, U[p.kefir]), ['cold']]); at(d, '11:50'); made.push([await fill(p.smetana, U[p.smetana], { who: 'quyuvchi2' }), ['cold', 'cap']]);
  at(d, '12:00');
  for (const m of db.prepare("SELECT id FROM prod_batches WHERE status = 'open' AND kind = 'made'").all()) { const bd = await get(T.omborchi, `${B}/${m.id}`); await soft(post(T.omborchi, `${B}/${m.id}/accept`, { qty: bd.steps[0].qty })); }
  at(d, '12:30'); made.push([await fill(p.tvorog, U[p.tvorog]), []]); at(d, '13:00'); made.push([await fill(p.qaymoq, U[p.qaymoq]), []]);
  for (const [k, [m, path]] of made.entries()) {
    let q = m.steps[0].qty; for (const [n, st] of path.entries()) { at(d, `${14 + n}:${10 + k * 9}`); if (st === 'cap' && k === 0 && d % 3 === 0) { q -= 2; await step(m.id, st, q, { rest: 'done' }); } else await step(m.id, st, q); }
    at(d, `17:${30 + k * 5}`); await post(T.omborchi, `${B}/${m.id}/accept`, { qty: q, ...(q < m.steps[0].qty ? { counts: [{ stageId: S.cap, qty: q }], losses: [{ stageId: S.cap, charge: 'company' }] } : {}) });
  }
  // the technologist's shift: cream of the separator, received milk, boiling
  at(d, '18:20'); let sh = (await get(T.texnolog, '/api/erp/prod/shift')).shift; const crm = 33 + rnd(0, 3);
  sh = (await put(T.texnolog, `/api/erp/prod/shifts/${sh.id}/cream`, { outputs: [{ productId: p.cream, qty: crm }] })).shift;
  sh = (await put(T.texnolog, `/api/erp/prod/shifts/${sh.id}/milk`, { shiftIds: [c.id] })).shift;
  const cl = await call(T.texnolog, 'POST', `/api/erp/prod/shifts/${sh.id}/close`, { losses: sh.summary.loss_qty > 0 ? [{ reasonId: boil, qty: sh.summary.loss_qty }] : [] });
  if (cl.status !== 200 || cl.body.shift?.status !== 'closed') console.log(plus(d), 'close', cl.status, JSON.stringify(cl.body).slice(0, 260), JSON.stringify({ got: c.kg, total: sh.summary.total, loss: sh.summary.loss_qty }));
  await pos(d, 5);
  if (d % 5 === 0) { at(d, '16:00'); await soft(post(T.omborchi, '/api/erp/docs', { type: 'writeoff', reasonId: wr, lines: [{ productId: p.i400, qty: 4 }, { productId: p.kefir, qty: 1, pack: 'with' }] })); }
  if (d % 4 === 0) { at(d, '11:00'); await soft(post(b(), '/api/erp/supply/purchases', { vendorId: v[0], lines: [{ productId: p.i400, qty: 1200, price: 790 }, { productId: p.b1, qty: 600, price: 1160 }, { productId: p.i200, qty: 1100, price: 530 }, { productId: p.pk, qty: 250, price: 350 }], payments: [{ cashboxId: main, amount: 1500000 }] }));
    await soft(post(b(), '/api/erp/supply/purchases', { vendorId: v[1], lines: [{ productId: p.lq, qty: 900, price: 60 }, { productId: p.lk, qty: 500, price: 70 }, { productId: p.ls, qty: 600, price: 50 }], payments: [] })); }
  if (d === -12 || d === -4) { at(d, '15:30'); const x = db.prepare("SELECT id FROM cash_types WHERE name = 'Xonadonga to''lov'").get().id; for (const i of HH.keys()) await soft(post(b(), '/api/erp/finance/cash/tx', { typeId: x, cashboxId: main, methodId: method.Naqd, amount: Math.round((d === -12 ? i * 60000 + 200000 : HH[i][2] * 0.7 * 8 * HH[i][1]) / 10000) * 10000, partyId: i + 1 })); }
  if (d === -5) { at(d, '16:30'); const cv = db.prepare("SELECT id FROM cash_types WHERE name = 'Boshqa xarajatlar'").get().id; await soft(post(b(), '/api/erp/finance/cash/tx', { typeId: cv, cashboxId: main, methodId: method.Naqd, amount: 850000, note: 'Elektr energiyasi' })); await soft(post(b(), '/api/erp/finance/staff-payments', { userId: u.quyuvchi, cashboxId: main, amount: 100000 })); }
  if (d === -3) { at(d, '18:55'); const st = await rows(); await soft(post(b(), '/api/erp/docs', { type: 'inventory', mode: 'partial', post: true, charges: [], lines: [{ productId: p.b1, qty: st.get(p.b1).qty - 3 }, { productId: p.pk, qty: st.get(p.pk).qty }] })); }
  if (d === -2) { at(d, '16:10'); const rp = await soft(post(T.qayta, '/api/erp/prod/reprocess', { stageId: S.reprocess_ok, lines: [{ productId: p.qatiq, qty: 10 }] })); if (rp) { at(d, '16:50'); await soft(post(T.qayta, `/api/erp/prod/reprocess/${rp.id}/finish`, { lines: rp.products.map((x) => ({ lineId: x.line_id })) })); } }
  runChecks(db);
}
console.log('before today', JSON.stringify(Object.fromEntries(await Promise.all(goods.map(async (g) => [NAME[g], await stock(g)])))));

// ---------------------------------------------------------------- today: every person has something to do
at(0, '05:30'); for (const l of Object.keys(u)) await relog(l);
at(0, '05:40'); await put(b(), `/api/erp/prod/plans/${TODAY}`, { lines: [[p.qatiq, 260], [p.kefir, 120], [p.smetana, 160], [p.tvorog, 50], [p.qaymoq, 70]].map(([productId, qty]) => ({ productId, qty })) });
await tvorogFromStock();
await collect(0, 0, false); // closed, waits for the storekeeper
at(0, '07:10'); await cook(r.q, 110, 108); at(0, '07:30'); await cook(r.k, 120, 118); at(0, '07:45'); await cook(r.t, 140, 27);
at(0, '07:50'); await fill(p.qatiq, 100, { workers: [u.quyuvchi, u.quyuvchi2] }); // waits for Issiqxona
at(0, '07:52'); const t2 = await fill(p.qatiq, 60); await step(t2.id, 'incubator', 60); await step(t2.id, 'cold', 60); // waits for Qopqoq
at(0, '07:55'); const t3 = await fill(p.kefir, 60); await step(t3.id, 'cold', 59, { rest: 'done' }); // 1 short, waits for the storekeeper
at(0, '07:57'); await fill(p.qaymoq, 30); // packed, waits for the storekeeper
// agent 1: loaded, not accepted yet; agent 2: confirmed, to be loaded; agent 3: not confirmed, one order short
at(0, '05:45'); await soft(put(b(), `${SA}/orders`, { customerId: route(0, 2)[0], deliveryDate: TODAY, lines: [[p.qatiq, 180], [p.kefir, 12], [p.smetana, 20]].map(([productId, qty]) => ({ productId, qty })) }));
at(0, '08:00'); for (const i of [0, 1]) await post(T.omborchi, `${SA}/orders/confirm`, { to: TODAY, agentId: A[i] });
{ const tot = db.prepare("SELECT l.product_id id, SUM(l.qty) q FROM sales_order_lines l JOIN sales_orders o ON o.id = l.order_id WHERE o.delivery_date = ? AND o.agent_id = ? AND o.confirmed_at IS NOT NULL AND o.status = 'new' GROUP BY 1").all(TODAY, A[0]); at(0, '08:05'); await post(T.omborchi, `${SA}/loads`, { agentId: A[0], crates: 12, lines: tot.map((x) => ({ productId: x.id, orderQty: x.q, reserveQty: 2 })) }); }
at(0, '08:10'); await soft(post(T.sotuvchi, `${SA}/pos/sale`, { lines: [{ productId: p.qatiq, qty: 3 }, { productId: p.tvorog, qty: 1 }], payments: [{ method: 'cash', amount: 3 * 6500 + 22000 }] }));
runChecks(db);
console.log('stock', JSON.stringify(Object.fromEntries([...(await rows()).values()].map((x) => [NAME[x.product_id], [x.qty, x.expired_qty]]))));
console.log('cash', JSON.stringify(db.prepare('SELECT c.name, ROUND(SUM(e.amount)) a FROM cash_entries e JOIN cashboxes c ON c.id = e.cashbox_id GROUP BY 1').all()));
console.log('orders', JSON.stringify(db.prepare('SELECT delivery_date d, agent_id a, SUM(confirmed_at IS NOT NULL) c, COUNT(*) n FROM sales_orders WHERE delivery_date >= ? GROUP BY 1, 2').all(TODAY)));
console.log('alerts', JSON.stringify(db.prepare('SELECT type, COUNT(*) n FROM alerts WHERE resolved_at IS NULL GROUP BY 1').all()));
db.prepare("UPDATE alerts SET resolved_at = created_at WHERE resolved_at IS NULL AND created_at < ?").run(TODAY);
db.exec('VACUUM');
const bytes = db.serialize(); writeFileSync(new URL('./sample.gz', import.meta.url), gzipSync(bytes, { level: 9 })); console.log('bytes', bytes.length, 'errors', globalThis.__demoErrors);

console.log(JSON.stringify(db.prepare('SELECT * FROM alerts WHERE resolved_at IS NULL').all().slice(0, 14).map((a) => [a.type, a.title, a.text, a.created_at])));
