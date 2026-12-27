// The sample company, part 1: people, products, recipes, stock, shops, prices.
import { createRequire } from 'node:module';
const ROOT = new URL('../server/', import.meta.url).href;
const R = Date; let off = 0;
class D extends R { constructor(...a) { a.length ? super(...a) : super(R.now() + off); } static now() { return R.now() + off; } }
globalThis.Date = D;
export const RealDate = R;
export const TODAY = '2026-12-20';
export const DAYS = 13;
export const plus = (n) => new R(R.parse(TODAY) + n * 864e5).toISOString().slice(0, 10);
export const at = (n, t) => { off = R.parse(`${plus(n)}T${t}:00+05:00`) - R.now(); };
const bcrypt = createRequire(ROOT + 'package.json')('bcryptjs');
const { openDb, roleIdByCode, ensureDeviceSlots } = await import(ROOT + 'src/db/index.js');
const { buildApp } = await import(ROOT + 'src/app.js');
export const { runChecks } = await import(ROOT + 'src/erp/watch.js');
at(-DAYS - 1, '08:00');
export const db = openDb(':memory:');
export const app = buildApp({ db, jwtSecret: 'x', rateLimit: false });
const PASS = 'namuna'; const HASH = bcrypt.hashSync(PASS, 4);
export const call = async (h, method, url, payload) => { const r = await app.inject({ method, url, headers: h, payload }); let b = r.body; try { b = JSON.parse(b); } catch { /* text */ } return { status: r.statusCode, body: b }; };
export const ok = async (h, method, url, body) => { const r = await call(h, method, url, body); if (r.status !== 200) throw new Error(`${new Date().toISOString()} ${method} ${url} ${r.status}: ${JSON.stringify(r.body)} <- ${JSON.stringify(body)?.slice(0, 400)}`); return r.body; };
export const post = (h, u, b) => ok(h, 'POST', u, b); export const put = (h, u, b) => ok(h, 'PUT', u, b); export const get = (h, u) => ok(h, 'GET', u);
export const soft = async (p) => { try { return await p; } catch (e) { console.log('SOFT', e.message.slice(0, 420)); return null; } };

// ---------------------------------------------------------------- people
db.prepare("INSERT INTO roles (code, name, permissions, locked) VALUES (NULL, 'Sotuvchi', ?, 0)").run(JSON.stringify(['sales.pos', 'sales.pos_any', 'sales.pos_return', 'sales.pos_own', 'sales.pos_cancel_own', 'sales.pos_edit_own', 'sales.pos_balance', 'finance.cash_in', 'finance.own', 'finance.keeper', 'finance.move_own']));
const sellerRole = db.prepare("SELECT id FROM roles WHERE name = 'Sotuvchi'").get().id;
const add = (login, code, name) => {
  const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)').run(login, name, HASH, code === 'seller' ? sellerRole : roleIdByCode(db, code)).lastInsertRowid);
  ensureDeviceSlots(db, id); return id;
};
export const u = {
  rahbar: add('rahbar', 'admin', 'Rahbar'), omborchi: add('omborchi', 'storekeeper', 'Aziz'), sotuvchi: add('sotuvchi', 'seller', 'Nilufar'), buxgalter: add('buxgalter', 'viewer', 'Sevara'),
  texnolog: add('texnolog', 'technologist', 'Dilnoza'), quyuvchi: add('quyuvchi', 'pourer', 'Malika'), quyuvchi2: add('quyuvchi2', 'pourer', 'Gulnora'), qadoqlovchi: add('qadoqlovchi', 'packer', 'Zuhra'),
  issiqxona: add('issiqxona', 'incubator', 'Sardor'), qopqoq: add('qopqoq', 'capper', 'Bobur'), qayta: add('qayta', 'reprocessor', 'Nodir'), sutchi: add('sutchi', 'collector', 'Olim'),
  agent1: add('agent1', 'agent', 'Alisher'), agent2: add('agent2', 'agent', 'Botir'), agent3: add('agent3', 'agent', 'Zafar'),
};
const grant = (id, ...keys) => { const r = db.prepare('SELECT u.permissions p, r.permissions rp FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').get(id); db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(JSON.stringify([...new Set([...JSON.parse(r.p ?? r.rp), ...keys])]), id); };
grant(u.omborchi, 'sales.cash', 'stock.view', 'finance.move_own', 'sales.pos_edit_own', 'alerts.view');
grant(u.buxgalter, 'finance.view', 'finance.cash', 'finance.cancel', 'finance.pnl', 'finance.payroll', 'finance.vendors', 'balances.vendors', 'balances.customers', 'balances.staff', 'supply.view', 'supply.manage', 'sales.view', 'sales.agent_money', 'sales.pos_all', 'stock.view', 'stock.costs', 'reports.dashboard');
export const T = {};
export const relog = async (l) => { const r = await post({}, '/api/auth/login', { login: l, password: PASS, deviceId: `namuna-${l}`, client: 'app' }); T[l] = { authorization: `Bearer ${r.token}` }; };
for (const l of Object.keys(u)) await relog(l);
export const b = () => T.rahbar;
db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('company_name', 'Namuna sut korxonasi')").run();

// ---------------------------------------------------------------- products
export const milk = 1; export const skim = 2;
db.exec("INSERT INTO products (id, name, unit) VALUES (1, 'Yog''li sut', 'kg'), (2, 'Yog''siz sut', 'kg')");
db.exec("UPDATE products SET kind = 'main_raw' WHERE id IN (1, 2)");
const P = async (name, kind, unit, x = {}) => (await post(b(), '/api/erp/products', { name, kind, unit, ...x })).id;
export const p = {
  cream: await P('Toza qaymoq', 'raw', 'kg', { forSale: true }), yog: await P('Zakvaska (qatiq)', 'raw', 'g'), kef: await P('Zakvaska (kefir)', 'raw', 'g'), tz: await P('Tvorog fermenti', 'raw', 'g'),
  qq: await P('Qatiq quyma 3,2%', 'semi', 'kg', { forSale: true }), kq: await P('Kefir quyma 2,5%', 'semi', 'kg'), sq: await P('Smetana quyma 20%', 'semi', 'kg'),
  i400: await P('Idish 400 g (qopqoqli)', 'pack', 'dona'), b1: await P('Butilka 1 l (qopqoqli)', 'pack', 'dona'), i200: await P('Stakan 200 g (qopqoqli)', 'pack', 'dona'), pk: await P('Paket 500 g', 'pack', 'dona'),
  lq: await P('Etiketka: Qatiq', 'label', 'dona'), lk: await P('Etiketka: Kefir', 'label', 'dona'), ls: await P('Etiketka: Smetana', 'label', 'dona'), lt: await P('Etiketka: Tvorog', 'label', 'dona'), lc: await P('Etiketka: Qaymoq', 'label', 'dona'),
  tkg: await P('Tvorog (kg)', 'semi', 'kg', { forSale: true }),
  qatiq: await P('Qatiq 400 g', 'finished', 'dona', { netto_g: 400, dwell_hours: 4 }), kefir: await P('Kefir 1 l', 'finished', 'dona', { netto_g: 1000 }), smetana: await P('Smetana 200 g', 'finished', 'dona', { netto_g: 200 }),
  tvorog: await P('Tvorog 500 g', 'finished', 'dona', { netto_g: 500 }), qaymoq: await P('Qaymoq 200 g', 'finished', 'dona', { netto_g: 200 }),
  suzma: await P('Suzma (qayta ishlangan)', 'recycled', 'kg'), yem: await P('Yem uchun (yaroqsiz)', 'recycled', 'kg'),
};
export const NAME = Object.fromEntries(db.prepare('SELECT id, name FROM products').all().map((x) => [x.id, x.name]));
const W = async (name, kind, keepers) => (await post(b(), '/api/erp/warehouses', { name, kind, keepers, allowNegative: true })).id;
const w = { milk: await W('Sut ombori', 'raw_milk', [u.omborchi]), raw: await W('Xomashyo ombori', 'raw', [u.omborchi]), pack: await W('Idish ombori', 'pack', [u.omborchi]), rec: await W('Qayta ishlangan mahsulot', 'recycle', [u.omborchi]) };
await put(b(), '/api/erp/settings/milk-warehouse', { warehouseId: w.milk }); await put(b(), '/api/erp/settings/washed-warehouse', { warehouseId: w.pack }); await put(b(), '/api/erp/settings/recycled-warehouse', { warehouseId: w.rec });
db.prepare("INSERT INTO settings (key, value) VALUES ('erp_milk_product', '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
export const S = Object.fromEntries((await get(b(), '/api/erp/prod/stages')).map((x) => [x.code, x.id]));
for (const [c, k] of Object.entries({ produce: [u.texnolog], pour: [u.quyuvchi, u.quyuvchi2], pack: [u.qadoqlovchi], incubator: [u.issiqxona], cold: [u.issiqxona], cap: [u.qopqoq], finished: [u.omborchi], returns: [u.omborchi], reprocess_ok: [u.qayta], reprocess_bad: [u.qayta] })) await put(b(), `/api/erp/prod/stages/${S[c]}`, { keepers: k });
const wage = {}; for (const [k, n, a] of [['pour', 'Quyish', 170], ['pack', 'Qadoqlash', 250], ['cap', 'Qopqoq yopish', 60]]) wage[k] = (await post(b(), '/api/erp/prod/wage-types', { name: n, amount: a })).id;
const rec = (name, productId, lines, x = {}) => post(b(), '/api/erp/prod/recipes', { name, kind: 'cook', productId, lines, ...x });
export const r = {
  q: await rec('Qatiq 3,2%', p.qq, [{ productId: milk, qty: 100 }, { productId: p.yog, qty: 10 }], { outMin: 94, outMax: 101 }),
  k: await rec('Kefir 2,5%', p.kq, [{ productId: milk, qty: 100 }, { productId: p.kef, qty: 12 }], { outMin: 94, outMax: 101 }),
  s: await rec('Smetana 20%', p.sq, [{ productId: p.cream, qty: 50 }, { productId: skim, qty: 50 }, { productId: p.yog, qty: 8 }], { outMin: 94, outMax: 101 }),
  t: await rec('Tvorog', p.tkg, [{ productId: skim, qty: 100 }, { productId: p.tz, qty: 5 }], { outMin: 15, outMax: 21 }),
};
await post(b(), '/api/erp/prod/recipes', { name: 'Separatsiya', kind: 'separation', lines: [{ productId: milk, qty: 1000 }], outputs: [{ productId: p.cream, costMode: 'fixed', costValue: 42000 }, { productId: skim, costMode: 'rest' }] });
const tex = (pid, packId, labelId, codes, x = {}) => put(b(), `/api/erp/prod/map/${pid}`, { packId, labelId, stages: codes.map((c) => ({ stageId: S[c], ...(wage[c] ? { wageTypeId: wage[c] } : {}), ...(x[c] ?? {}) })) });
const re = { reprocess_ok: { fillId: p.suzma }, reprocess_bad: { fillId: p.yem } };
await tex(p.qatiq, p.i400, p.lq, ['produce', 'pour', 'incubator', 'cold', 'cap', 'finished', 'returns', 'reprocess_ok', 'reprocess_bad'], { produce: { recipeId: r.q.id }, ...re });
await tex(p.kefir, p.b1, p.lk, ['produce', 'pour', 'cold', 'finished', 'returns', 'reprocess_ok', 'reprocess_bad'], { produce: { recipeId: r.k.id }, ...re });
await tex(p.smetana, p.i200, p.ls, ['produce', 'pour', 'cold', 'cap', 'finished', 'returns', 'reprocess_bad'], { produce: { recipeId: r.s.id }, ...re });
await tex(p.tvorog, p.pk, p.lt, ['produce', 'pack', 'finished', 'returns', 'reprocess_bad'], { produce: { recipeId: r.t.id }, ...re });
await tex(p.qaymoq, p.i200, p.lc, ['pack', 'finished', 'returns', 'reprocess_bad'], { pack: { fillId: p.cream, wageTypeId: wage.pack }, ...re });
// two products of one quyma (Multi quyish), the stage Tayyorlash and a packed product taken from the stock
await put(b(), `/api/erp/prod/stages/${S.prep}`, { keepers: [u.texnolog, u.qayta] });
p.qatiq1 = await P('Qatiq 1 kg', 'finished', 'dona', { netto_g: 1000, dwell_hours: 4 }); p.i1000 = await P('Idish 1 kg (qopqoqli)', 'pack', 'dona'); p.saryoq = await P('Saryoq KG', 'semi', 'kg'); p.dolta = await P("Do'lta KG", 'semi', 'kg', { forSale: true });
await tex(p.qatiq1, p.i1000, p.lq, ['produce', 'pour', 'incubator', 'cold', 'cap', 'finished', 'returns', 'reprocess_ok', 'reprocess_bad'], { produce: { recipeId: r.q.id }, ...re });
r.sd = await rec("Saryoq va Do'lta", null, [{ productId: p.cream, qty: 20 }], { kind: 'split', stageId: S.prep, outputs: [{ productId: p.saryoq, costMode: 'fixed', costValue: 82000, outMin: 7, outMax: 11 }, { productId: p.dolta, costMode: 'rest', outMin: 8, outMax: 12 }] });
{ const q = `/api/erp/prod/map/${p.qaymoq}`; await put(b(), q, { packId: p.i200, labelId: p.lc, batchFrom: 'stock', stages: ['pack', 'finished', 'returns', 'reprocess_bad'].map((c) => ({ stageId: S[c], ...(c === 'pack' ? { fillId: p.cream, wageTypeId: wage.pack } : {}), ...(re[c] ?? {}) })) }); }
// Banka and Ko'za: two containers of one quyma (the lesson of Multi quyish); Smetana 500 g is packed from the technologist's quyma
p.q5 = await P('Qatiq quyma 5%', 'semi', 'kg'); p.banka = await P('Banka', 'finished', 'dona', { netto_g: 500, dwell_hours: 4 }); p.koza = await P("Ko'za", 'finished', 'dona', { netto_g: 1000, dwell_hours: 4 }); p.sm500 = await P('Smetana 500 g', 'finished', 'dona', { netto_g: 500 });
p.ib = await P('Shisha banka 0,5 l (qopqoqli)', 'pack', 'dona'); p.ik = await P("Sopol ko'za 1 l (qopqoqli)", 'pack', 'dona'); p.i500 = await P('Idish 500 g (qopqoqli)', 'pack', 'dona');
r.q5 = await rec('Qatiq 5%', p.q5, [{ productId: milk, qty: 100 }, { productId: p.cream, qty: 4 }, { productId: p.yog, qty: 10 }], { outMin: 94, outMax: 105 });
for (const [pid, pack] of [[p.banka, p.ib], [p.koza, p.ik]]) await tex(pid, pack, p.lq, ['produce', 'pour', 'incubator', 'cold', 'finished', 'returns', 'reprocess_ok', 'reprocess_bad'], { produce: { recipeId: r.q5.id }, ...re });
await tex(p.sm500, p.i500, p.ls, ['produce', 'pack', 'finished', 'returns', 'reprocess_bad'], { produce: { recipeId: r.s.id }, ...re });
// Suzma: made at Tayyorlash from the qatiq kept in the barrel (Bochkaga), then poured and capped as any other product
p.bochka = await P('Bochkaga', 'finished', 'kg', { asRaw: true }); p.suzkg = await P('Suzma KG', 'semi', 'kg'); p.suz400 = await P('Suzma 400 gr', 'finished', 'dona', { netto_g: 400 }); p.isuz = await P('Idish suzma', 'pack', 'dona');
r.suz = await rec('Suzma', p.suzkg, [{ productId: p.bochka, qty: 100 }], { stageId: S.prep, outMin: 35, outMax: 60 });
await tex(p.suz400, p.isuz, null, ['prep', 'pour', 'cap', 'finished'], { prep: { recipeId: r.suz.id }, pour: { fillId: p.suzkg, wageTypeId: wage.pour } });
// Saryoq and Do'lta: weighed out at Tayyorlash, then packed as any other product
p.sar200 = await P('Saryoq 200 gr', 'finished', 'dona', { netto_g: 200 }); p.dol180 = await P("Do'lta 180 gr", 'finished', 'dona', { netto_g: 180 }); p.isd = await P("Idish saryoq/do'lta", 'pack', 'dona');
for (const [pid, fillId] of [[p.sar200, p.saryoq], [p.dol180, p.dolta]]) await tex(pid, p.isd, null, ['prep', 'pack', 'finished'], { prep: {}, pack: { fillId, wageTypeId: wage.pack } });
// from today on Tvorog is packed from the stock, as Qaymoq is
export const tvorogFromStock = () => put(b(), `/api/erp/prod/map/${p.tvorog}`, { packId: p.pk, labelId: p.lt, batchFrom: 'stock', stages: ['pack', 'finished', 'returns', 'reprocess_bad'].map((c) => ({ stageId: S[c], ...(c === 'pack' ? { fillId: p.tkg, wageTypeId: wage.pack } : {}), ...(re[c] ?? {}) })) });
await put(b(), '/api/erp/prod/unit-limits', { items: [{ productId: p.qatiq, min: 390, max: 420 }, { productId: p.qatiq1, min: 980, max: 1040 }, { productId: p.kefir, min: 980, max: 1040 }, { productId: p.smetana, min: 195, max: 212 }, { productId: p.tvorog, min: 490, max: 520 }, { productId: p.qaymoq, min: 195, max: 212 }, { productId: p.banka, min: 490, max: 520 }, { productId: p.koza, min: 980, max: 1040 }, { productId: p.sm500, min: 490, max: 520 }, { productId: p.suz400, min: 390, max: 420 }, { productId: p.sar200, min: 195, max: 212 }, { productId: p.dol180, min: 175, max: 190 }] });

// ---------------------------------------------------------------- opening stock, money, suppliers
const open = (wh, lines) => post(b(), '/api/erp/docs', { type: 'opening', to: { warehouseId: wh }, lines: lines.map(([productId, qty, unitCost]) => ({ productId, qty, unitCost })) });
await open(w.milk, [[milk, 260, 5400]]);
await open(w.raw, [[p.cream, 40, 42000], [p.yog, 600, 45], [p.kef, 600, 50], [p.tz, 500, 60], [skim, 40, 2200]]);
await open(w.pack, [[p.i400, 1500, 780], [p.b1, 900, 1150], [p.i200, 2000, 520], [p.pk, 500, 350], [p.lq, 2500, 60], [p.lk, 2000, 70], [p.ls, 2000, 50], [p.lt, 1500, 55], [p.lc, 1500, 50]]);
await open(w.pack, [[p.i1000, 400, 1500], [p.ib, 400, 2600], [p.ik, 200, 9000], [p.i500, 300, 1100], [p.isuz, 500, 900], [p.isd, 600, 700]]);
await open(S.finished, [[p.qatiq, 260, 3500], [p.kefir, 150, 7100], [p.smetana, 160, 7000], [p.tvorog, 70, 14800], [p.qaymoq, 90, 9300], [p.bochka, 160, 6200]]);
await put(b(), '/api/erp/prod/batches/mode', { on: true });
await put(b(), '/api/erp/common', { viewers: [u.omborchi] });
export const main = db.prepare('SELECT id FROM cashboxes WHERE is_main = 1').get().id; const seh = db.prepare("SELECT id FROM cashboxes WHERE kind = 'seh'").get().id;
await post(b(), '/api/erp/finance/cash-openings', { cashboxId: main, amount: 45000000 }); await post(b(), '/api/erp/finance/cash-openings', { cashboxId: seh, amount: 1200000 });
await ok(b(), 'PATCH', `/api/erp/finance/cashboxes/${seh}`, { keepers: [u.omborchi, u.sotuvchi] });
export const method = Object.fromEntries(db.prepare('SELECT name, id FROM payment_methods').all().map((m) => [m.name, m.id]));
export const v = []; for (const n of ["Idish va butilka ta'minoti", 'Etiketka bosmaxonasi', 'Zakvaska va ferment']) v.push((await post(b(), '/api/erp/finance/vendors', { name: n })).id);

// milk households
export const HH = [['Karimova Oydin', 5500, 70], ['Begmatov Sobir', 5500, 95], ['Toshmatova Lola', 5400, 55], ['Rahimov Anvar', 5600, 110], ["G'aniyev Umid", 5500, 64], ['Yusupova Nodira', 5400, 48], ['Ergashev Tohir', 5600, 82], ['Saidov Bahrom', 5500, 76]];
HH.forEach(([n, price], i) => { const id = i + 1; db.prepare('INSERT INTO suppliers (id, name, phone, address, opening_balance) VALUES (?, ?, ?, ?, ?)').run(id, n, `90100010${i}`, `Namuna ko'chasi, ${10 + i}-uy`, i * 60000); db.prepare('INSERT INTO supplier_products (supplier_id, product_id, price, is_default) VALUES (?, 1, ?, 1)').run(id, price); db.prepare('INSERT INTO employee_suppliers (employee_id, supplier_id) VALUES (?, ?)').run(u.sutchi, id); });

// ---------------------------------------------------------------- shops, agents, prices
export const A = [u.agent1, u.agent2, u.agent3]; export const SA = '/api/erp/sales';
export const goods = [p.qatiq, p.kefir, p.smetana, p.tvorog, p.qaymoq];
const P1 = { [p.qatiq]: 5000, [p.kefir]: 9500, [p.smetana]: 9000, [p.tvorog]: 17500, [p.qaymoq]: 11500 }; export const P2 = { [p.qatiq]: 6000, [p.kefir]: 11000, [p.smetana]: 10500, [p.tvorog]: 20000, [p.qaymoq]: 13500 };
for (const a of A) await put(b(), `${SA}/agents/${a}/prices`, { items: goods.map((g) => ({ productId: g, price1: P1[g], onSale1: true, min: P1[g], max: Math.round(P2[g] * 1.15), price2: P2[g], onSale2: true })) });
export const retail = { [p.qatiq]: 6500, [p.kefir]: 12000, [p.smetana]: 11500, [p.tvorog]: 22000, [p.qaymoq]: 14500, [p.qatiq1]: 14000, [p.tkg]: 40000, [p.cream]: 55000, [p.qq]: 14000 };
const key = { target: 'default', targets: [], name: 'Chakana narx' };
const pt = (await get(b(), `${SA}/price-types`)).list.find((x) => x.name === key.name) ?? await post(b(), `${SA}/price-types`, key);
await put(b(), `${SA}/price-types/${pt.id}`, { ...key, items: Object.entries(retail).map(([id, price]) => ({ productId: Number(id), price, onSale: true })) });
const SHOPS = [['Baraka market', "Nur do'koni", 'Oila savdo', 'Bahor market', 'Yangi hayot'], ['Sharq mini market', "Gulzor do'koni", 'Hamkor savdo', 'Istiqlol market', 'Chinor'], ['Markaziy supermarket', 'Dilshod savdo', 'Zilol market', "Omad do'koni", 'Sahovat']];
const REG = ['1-hudud', '2-hudud', '3-hudud']; export const shops = [];
for (const [i, list] of SHOPS.entries()) { shops.push([]); for (const [j, name] of list.entries()) shops[i].push((await post(b(), `${SA}/shops`, { name, phone: `93 200 ${10 + i} ${10 + j}`, region: REG[i], address: `${REG[i]}, ${j + 1}-ko'cha`, agentId: A[i] })).id); }
for (const i of [0, 1, 2]) await post(b(), `${SA}/vehicles`, { name: `Damas ${i + 1}`, plate: `01 N ${100 + i} AA`, agentId: A[i] });
await put(b(), `${SA}/settings`, { next_order_days: 1, min_visit_days: 1, plan_offset_days: 0, order_lock_hours: 0, suggest_on: 1, suggest_visits: 2, orders_to_plan: 0 });
for (const a of A) await put(b(), `${SA}/agent-settings/${a}`, { perms: { order_date: true, order_early: true, return_limit_off: true } });
export const people = []; for (const [n, ph] of [['Karim aka (oshxona)', '90 111 22 33'], ["5-bog'cha", '90 111 22 34'], ['Madina opa', '90 111 22 35']]) people.push((await post(T.omborchi, `${SA}/pos/persons`, { name: n, phone: ph })).id);
export const wr = db.prepare("SELECT id FROM stock_reasons WHERE section = 'warehouse' AND charge = 'company' LIMIT 1").get().id;
export const boil = (await get(b(), '/api/erp/reasons?section=tech')).find((x) => x.name === 'Qaynatishda').id;
