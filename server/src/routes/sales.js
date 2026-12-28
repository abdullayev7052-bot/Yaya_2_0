// Sales API (Yaya 2.0, stage 11), under /api/erp/sales: shops and their types,
// vehicles, agents, selling prices and the sales settings (part 11.1).
import { counterpartyProfile } from '../erp/cpprofile.js';
import { agentCrates, crateHistory, crateMove, crateSummary } from '../erp/crates.js';
import { hideStock } from '../erp/keepers.js';
import { audit } from '../db/index.js';
import { makeGuard } from '../auth.js';
import { StockError } from '../erp/stock.js';
import { addAgentOps } from '../erp/agentops.js';
import { agentNotices, agentSync } from '../erp/agentsync.js';
import {
  AGENT_RULES, SALES_SETTINGS, agentSettings, assignShops, deleteRegion, deleteShop, deleteShopType, importShops, listAgents, listRegions, listShopTypes, listShops, listVehicles, moveRegion,
  agentAddShop, agentEditShop, agentMay, checkDup, decideShop, isAgent, salesOverview, salesSettings, saveAgentSettings, saveRegion, saveSalesSettings, saveShop, saveShopType, saveVehicle, sellable, setVehicleAgent, shopBalance, shopRegions, shopsXlsx,
} from '../erp/sales.js';
import { SHOP_DATA, SUP_PROBLEMS, doneTask, listTasks, saveMark, saveSupCfg, saveTaskTemplates, supCfg, taskTemplates } from '../erp/suptasks.js';
import { LOG_ACTIONS, LOG_ROLES, listShopLog, logPeople } from '../erp/shoplog.js';
import supRoutes from './supervisor.js';
import { newShops, supStats } from '../erp/supervisor.js';
import { permsOf } from '../permissions.js';
import { cancelVisit, listVisits, saveVisit } from '../erp/visits.js';
import { actionHistory, cancelAction, saveDirect, unvisitedShops } from '../erp/shopops.js';
import { cancelPosDoc, editPosDoc, listPersons, listPosDocs, personDetail, posDoc, posPreviewReceipt, posProducts, posReceipt, posReturn, posSale, posView, posViewProducts, savePerson, savePosView } from '../erp/pos.js';
import { orderVsSale, returnsReport, salesReport, shopAnalytics, shopDebts, shopStatement } from '../erp/salesReports.js';
import { agentDash } from '../erp/agentdash.js';
import { agentWriteoffNew, cancelWriteoff, listWriteoffs, saveWoReasons, woReasons } from '../erp/agentwo.js';
import { agentStatement, agentWriteoff, cancelCash, cancelReturn, decideCash, decideReturn, eveningDay, eveningSheet, listHandovers, listReturns, sendCash, sendReturn } from '../erp/evening.js';
import { agentCashMoves, agentExpenseTypes, agentProfit, agentToday, cancelExpense, cancelProfitTake, decideExpense, expensesReport, heldCash, listExpenses, profitReport, sendExpense, takeProfit } from '../erp/agentexp.js';
import { agentWork, reserveGoods } from '../erp/agentwork.js';
import { stockOnHand } from '../erp/stockcard.js';
import { AGENT_KINDS, agentTrade, changingPrice1 } from '../erp/agentacc.js';
import { agentBoard, agentRoute, cancelOrder, confirmBoard, confirmOrders, listOrders, moveOrders, orderDetail, orderSummary, orderTotals, saveOrder, unconfirmOrder, unconfirmOrders } from '../erp/orders.js';
import {
  RECEIPT_ROWS, acceptLoad, agentLoads, cancelLoad, listLoads, loadDetail, loadingDay, loadingReceipt, loadingSheet, localDay, receiptSettings, rejectLoad, sampleReceipt,
  saveReceiptSettings, sendLoad,
} from '../erp/loads.js';
import { loadToSale } from '../erp/loadtosale.js';
import { decideNoncash, listNoncash } from '../erp/shopdocs.js';
import { apkOffer, noteApp, otaPanel, setOtaMode } from '../updates.js';
import { agentPushList, clearPush, dropPushSound, fcmState, listBroadcasts, pushChannel, pushChannels, pushConfig, pushLog, pushSound, pushSoundFile, pushSounds, readPush, saveBroadcast, savePushConfig, savePushSound, savePushToken, stopBroadcast, isSupervisor } from '../erp/push.js';
import { PRICE_TARGETS, agentPriceList, agentStdList, deletePriceType, hideRange, listPriceTypes, priceTargetOptions, priceTypeDetail, saveAgentPrices, saveAgentStd, saveShopPrices, shopPriceList, savePriceType } from '../erp/prices.js';
import { balanceSet, createBalanceSet, listBalanceSets } from '../erp/balances.js';
import { deleteCashType, listCashTypes, saveCashType } from '../erp/cash.js';
import { saveSafety } from '../backup.js';
import { STOP_REASONS, decideStop, listStops, resumeShop } from '../erp/shopstop.js';
import { agentInvRequest, cancelInvRequest, decideInv, deleteInvType, invReport, invShops, listInvRequests, listInvTypes, saveInvType, setShopInv } from '../erp/shopinv.js';
import { addRole, counterpartyCard, counterpartyStatement, createCounterparty, listCounterparties, mergeCounterparties, mergePreview, updateCounterparty } from '../erp/counterparties.js';

export default async function salesRoutes(app, { db }) {
  // need(a, b, ...): signed in and holding ANY of the listed permissions.
  const signedIn = makeGuard(app, db);
  const ops = addAgentOps(app, db);
  const need = (...perms) => ({
    preHandler: [signedIn().preHandler, async (req, reply) => {
      if (perms.length && !perms.some((p) => req.me.perms.has(p))) return reply.code(403).send({ error: "Bu amal uchun ruxsatingiz yo'q" });
    }, ops.before],
  });
  const bad = (reply, msg, details) => { const [m, dt] = hideStock(db, reply.request?.me, msg, details); return reply.code(400).send({ error: m, details: dt }); };
  const log = (req, action, details) => audit(db, req.actor, action, details);
  const run = (reply, fn) => {
    try { return fn(); } catch (e) { if (e instanceof StockError) return bad(reply, e.message, e.details); throw e; }
  };
  const runAsync = async (reply, fn) => {
    try { return await fn(); } catch (e) { if (e instanceof StockError) return bad(reply, e.message, e.details); throw e; }
  };
  const VIEW = ['sales.view', 'sales.manage', 'sales.prices'];
  const fileOf = (req) => {
    const b64 = String(req.body?.file ?? '').replace(/^data:.*?;base64,/, '');
    if (!b64) throw new StockError('Fayl yuborilmadi');
    const buf = Buffer.from(b64, 'base64');
    if (buf.length > 8 * 1024 * 1024) throw new StockError('Fayl 8 MB dan katta');
    return buf;
  };
  const xlsx = (reply, name, buf) => {
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    reply.header('Content-Disposition', `attachment; filename="${name}"`);
    return Buffer.from(buf);
  };

  app.get('/overview', need(...VIEW), async () => salesOverview(db));

  // ---------------------------------------------------------------- settings
  app.get('/settings', need(...VIEW), async () => ({ values: salesSettings(db), fields: SALES_SETTINGS }));
  app.put('/settings', need('sales.manage'), async (req, reply) => run(reply, () => {
    const values = saveSalesSettings(db, req.body ?? {});
    log(req, 'sales.settings', values);
    return { values };
  }));

  // ---------------------------------------------------------------- shop types
  app.get('/shop-types', need(...VIEW), async () => listShopTypes(db));
  app.post('/shop-types', need('sales.manage'), async (req, reply) => run(reply, () => {
    const id = saveShopType(db, null, req.body ?? {});
    log(req, 'shop_type.create', { id, name: req.body?.name });
    return { id };
  }));
  app.patch('/shop-types/:id', need('sales.manage'), async (req, reply) => run(reply, () => {
    saveShopType(db, Number(req.params.id), req.body ?? {});
    log(req, 'shop_type.update', { id: Number(req.params.id), ...req.body });
    return { ok: true };
  }));
  app.delete('/shop-types/:id', need('sales.manage'), async (req, reply) => run(reply, () => {
    deleteShopType(db, Number(req.params.id));
    log(req, 'shop_type.delete', { id: Number(req.params.id) });
    return { ok: true };
  }));

  // ---------------------------------------------------------------- shops
  app.get('/shops', need(...VIEW, 'reports.view'), async (req) => ({
    shops: listShops(db, { q: req.query.q, agentId: req.query.agentId, typeId: req.query.typeId, region: req.query.region, all: req.query.all === '1', inv: req.query.inv || null }), invTypes: listInvTypes(db),
    regions: shopRegions(db), waiting: listShops(db, { waiting: true }),
  }));
  app.get('/shops/:id', need(...VIEW), async (req, reply) => {
    const s = listShops(db, { all: true }).find((x) => x.id === Number(req.params.id));
    return s ? { ...s, balance: shopBalance(db, s.id) } : reply.code(404).send({ error: 'Topilmadi' });
  });
  app.post('/shops', need('sales.manage'), async (req, reply) => run(reply, () => {
    checkDup(db, null, req.body ?? {});
    const id = saveShop(db, null, req.body ?? {}, req.actor);
    log(req, 'shop.create', { id, name: req.body?.name });
    return { id };
  }));
  app.patch('/shops/:id', need('sales.manage'), async (req, reply) => run(reply, () => {
    checkDup(db, Number(req.params.id), req.body ?? {});
    saveShop(db, Number(req.params.id), req.body ?? {}, req.actor);
    log(req, 'shop.update', { id: Number(req.params.id), ...req.body, ...(req.body?.photo === undefined ? {} : { photo: !!req.body.photo }) });
    return { ok: true };
  }));
  app.delete('/shops/:id', need('sales.manage'), async (req, reply) => run(reply, () => {
    deleteShop(db, Number(req.params.id), req.actor);
    log(req, 'shop.delete', { id: Number(req.params.id) });
    return { ok: true };
  }));
  // a shop an agent added while the settings ask for an approval
  app.post('/shops/:id/decide', need('sales.manage'), async (req, reply) => run(reply, () => {
    const id = Number(req.params.id);
    decideShop(db, id, !!req.body?.ok, req.body?.reason, req.actor);
    log(req, req.body?.ok ? 'shop.approve' : 'shop.reject', { id, reason: req.body?.reason });
    return { ok: true };
  }));
  // "Do'konlar balansini o'rnatish": what the shops owe their agents (+) or are owed (−)
  app.post('/shops/balances', need('sales.manage'), async (req, reply) => run(reply, () => {
    const b = req.body ?? {};
    const d = createBalanceSet(db, { uuid: b.uuid, note: b.note, lines: (Array.isArray(b.lines) ? b.lines : []).map((l) => ({ role: 'shop', id: l.id, target: l.target })) }, { actor: req.actor, userId: req.me.id });
    log(req, 'shop.balances', { docId: d.id, n: b.lines?.length ?? 0 });
    return balanceSet(db, d.id);
  }));
  app.get('/shops/balance-sets', need(...VIEW), async () => listBalanceSets(db).filter((d) => d.lines.some((l) => l.role === 'shop')).slice(0, 50));
  // ---------------------------------------------------------------- the agents' expense types
  const AG = { agent: true };
  app.get('/expense-types', need(...VIEW, 'reports.view'), async () => listCashTypes(db, { all: true, agent: true }));
  app.post('/expense-types', need('sales.manage'), async (req, reply) => run(reply, () => { const id = saveCashType(db, null, req.body, AG); log(req, 'agent.expense_type', { id, name: req.body?.name }); return { id }; }));
  app.put('/expense-types/:id', need('sales.manage'), async (req, reply) => run(reply, () => { saveCashType(db, Number(req.params.id), req.body, AG); log(req, 'agent.expense_type', { id: Number(req.params.id), ...req.body }); return { ok: true }; }));
  app.delete('/expense-types/:id', need('sales.manage'), async (req, reply) => run(reply, () => { const r = deleteCashType(db, Number(req.params.id), AG); log(req, 'agent.expense_type.delete', { id: Number(req.params.id) }); return r; }));
  app.post('/shops/assign', need('sales.manage'), async (req, reply) => run(reply, () => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Boolean) : [];
    if (!ids.length) throw new StockError("Do'kon tanlanmagan");
    const n = assignShops(db, ids, req.body?.agentId ? Number(req.body.agentId) : null, req.actor);
    log(req, 'shop.assign', { ids, agentId: req.body?.agentId ?? null });
    return { n };
  }));
  app.get('/shops-export.xlsx', need(...VIEW), async (req, reply) => xlsx(reply, 'yaya_dokonlar.xlsx', await shopsXlsx(db)));
  app.get('/shops-template.xlsx', need('sales.manage'), async (req, reply) => xlsx(reply, 'yaya_dokonlar_shablon.xlsx', await shopsXlsx(db, { empty: true })));
  app.post('/shops-import', { ...need('sales.manage'), bodyLimit: 12 * 1024 * 1024 }, async (req, reply) => runAsync(reply, async () => {
    const r = await importShops(db, fileOf(req), { dryRun: req.body?.dryRun !== false, actor: req.actor });
    if (!r.dryRun) log(req, 'shop.import', r.summary);
    return r;
  }));

  // ---------------------------------------------------------------- agents and vehicles
  app.get('/agents', need(...VIEW, 'reports.view'), async () => listAgents(db));
  app.get('/vehicles', need(...VIEW), async () => listVehicles(db));
  app.post('/vehicles', need('sales.manage'), async (req, reply) => run(reply, () => {
    const id = saveVehicle(db, null, req.body ?? {}, req.actor);
    log(req, 'vehicle.create', { id, name: req.body?.name, agentId: req.body?.agentId });
    return { id };
  }));
  app.patch('/vehicles/:id', need('sales.manage'), async (req, reply) => run(reply, () => {
    saveVehicle(db, Number(req.params.id), req.body ?? {}, req.actor);
    log(req, 'vehicle.update', { id: Number(req.params.id), ...req.body });
    return { ok: true };
  }));
  app.post('/vehicles/:id/agent', need('sales.manage'), async (req, reply) => run(reply, () => {
    setVehicleAgent(db, Number(req.params.id), req.body?.agentId ? Number(req.body.agentId) : null, req.actor);
    log(req, 'vehicle.agent', { id: Number(req.params.id), agentId: req.body?.agentId ?? null });
    return { ok: true };
  }));

  // ---------------------------------------------------------------- orders (11.2)
  const by = (req) => ({ id: req.me.id, name: req.actor, leader: req.me.perms.has('sales.manage'), manager: req.me.perms.has('sales.manage') || req.me.perms.has('sales.load') });
  app.get('/orders', need(...VIEW, 'sales.load'), async (req) => listOrders(db, { from: req.query.from, to: req.query.to, agentId: req.query.agentId, customerId: req.query.customerId, status: req.query.status, q: req.query.q }));
  // confirmation (Tasdiqlash): the storekeeper / leader keeps the warehouse's goods for orders
  const CONFIRM = ['sales.load', 'sales.manage'];
  app.get('/orders/confirm', need(...CONFIRM), async (req) => confirmBoard(db, { from: req.query.from, to: req.query.to, agentId: req.query.agentId }));
  app.post('/orders/confirm', need(...CONFIRM), async (req, reply) => run(reply, () => {
    const r = confirmOrders(db, { ids: req.body?.ids, from: req.body?.from, to: req.body?.to, agentId: req.body?.agentId }, by(req));
    log(req, 'order.confirm', { confirmed: r.confirmed.map((o) => o.number), short: r.short.map((o) => o.number) });
    return r;
  }));
  app.post('/orders/:id/unconfirm', need(...CONFIRM), async (req, reply) => run(reply, () => {
    const o = unconfirmOrder(db, Number(req.params.id));
    log(req, 'order.unconfirm', { id: o.id, number: o.number, shop: o.shop });
    return o;
  }));
  app.post('/orders/unconfirm', need(...CONFIRM), async (req, reply) => run(reply, () => {
    const r = unconfirmOrders(db, Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : []);
    log(req, 'order.unconfirm_all', { orders: r.unconfirmed.map((o) => o.number), skipped: r.skipped });
    return r;
  }));
  // the app's "Buyurtmalar": products and quantities only; the stock column only for who may see the stock
  app.get('/orders/summary', need('sales.totals'), async (req, reply) => run(reply, () => {
    const r = orderSummary(db, { from: req.query.from, to: req.query.to || req.query.from, agentId: req.query.agentId, by: req.query.by });
    const sees = ['stock.view_all', 'stock.view', 'stock.manage'].some((k) => req.me.perms.has(k));
    const have = sees ? stockOnHand(db, r.rows.map((x) => x.product_id)) : null;
    return { ...r, sees_stock: sees, rows: r.rows.map((x) => ({ ...x, ...(have ? { stock: have.get(x.product_id) ?? 0 } : {}) })) };
  }));
  app.get('/orders/totals', need(...VIEW, 'sales.load'), async (req) => orderTotals(db, { from: req.query.from, to: req.query.to || req.query.from, agentId: req.query.agentId, unloaded: req.query.status === 'unloaded' }));
  app.get('/orders/:id', need(...VIEW, 'sales.agent', 'sales.load'), async (req, reply) => {
    const o = orderDetail(db, Number(req.params.id));
    if (!o) return reply.code(404).send({ error: 'Topilmadi' });
    if (!req.me.perms.has('sales.view') && !by(req).manager && o.agent_id !== req.me.id) return reply.code(403).send({ error: "Ruxsat yo'q" });
    return o;
  });
  // create or replace (by uuid, or the same shop and date); agents and managers
  app.put('/orders', need('sales.agent', 'sales.manage', 'sales.load'), async (req, reply) => run(reply, () => {
    const o = saveOrder(db, req.body ?? {}, by(req));
    log(req, 'order.save', { id: o.id, number: o.number, shop: o.shop, day: o.delivery_date, total: o.total });
    return o;
  }));
  app.post('/orders/:id/cancel', need('sales.agent', 'sales.manage', 'sales.load'), async (req, reply) => run(reply, () => {
    const o = cancelOrder(db, Number(req.params.id), req.body?.reason, by(req));
    log(req, 'order.cancel', { id: o.id, number: o.number, shop: o.shop, day: o.delivery_date });
    return o;
  }));
  // Yangi orders to another day (the agent: Buyurtmalar / Marshrut)
  app.post('/orders/move', need('sales.agent', 'sales.manage', 'sales.load'), async (req, reply) => run(reply, () => {
    const r = moveOrders(db, req.body?.ids, req.body?.day, by(req));
    log(req, 'order.move', { ids: r.map((o) => o.id), day: req.body?.day });
    return r;
  }));
  // the agent's phone: my shops, their orders, what can be ordered
  app.get('/my', need('sales.agent'), async (req) => agentBoard(db, req.me.id));
  // the Yaya Agent app: all its screens in one answer; the notices for the phone's notifications
  app.get('/my/sync', need('sales.agent'), async (req) => {
    try { noteApp(db, req.me.id, req.headers['x-yaya-app']); } catch { /* never stops the sync */ }
    return { ...agentSync(db, req.me, req.actor),
      push: { items: agentPushList(db, req.me.id, req.user?.did), sound: pushSound(db)?.v ?? null, channel: pushChannel(db), channels: pushChannels(db), fcm: fcmState().on },
      // the APK the phone should have (its runtime differs: the new JS needs native parts it lacks)
      app: await apkOffer() };
  });
  // Avto yangilanish (src/updates.js): what the phones run, stop / go back to the APK's own JS
  app.get('/app-updates', need(...VIEW), async () => otaPanel(db));
  app.put('/app-updates/mode', need('sales.manage'), async (req, reply) => run(reply, () => { const r = setOtaMode(db, req.body?.mode); log(req, 'ota.mode', r); return r; }));
  // Push xabarlar: the bell of the app; "Hammasini o'qidim" clears it
  app.post('/my/push/read', need('sales.agent', 'sales.supervisor'), async (req) => readPush(db, req.me.id, req.body?.ids));
  app.post('/my/push/clear', need('sales.agent', 'sales.supervisor'), async (req) => clearPush(db, req.me.id));
  app.post('/my/push/token', need('sales.agent', 'sales.supervisor'), async (req, reply) => run(reply, () => savePushToken(db, req.me.id, req.user?.did, req.body?.token)));
  app.get('/my/push/sound', need('sales.agent', 'sales.supervisor'), async (req, reply) => sendSound(req, reply));
  // the light question of the open app; push: the newest message, so a new one asks for the whole state
  app.get('/my/notices', need('sales.agent'), async (req) => ({ notices: agentNotices(db, req.me.id),
    push: db.prepare('SELECT MAX(id) m FROM agent_push WHERE agent_id = ?').get(req.me.id).m ?? 0 }));
  // an action the agent removes on the phone before it was seen to arrive
  app.post('/my/ops/void', need('sales.agent'), async (req, reply) => run(reply, () => {
    const r = ops.voidOp(req.me.id, req.body?.id);
    return r.busy ? reply.code(503).send({ error: 'Amal bajarilmoqda' }) : r;
  }));
  // the route of one day: only the company's confirmed orders, by their own date
  app.get('/my/route', need('sales.agent'), async (req) => agentRoute(db, req.me.id, dayOf(req)));

  // ---------------------------------------------------------------- loading (11.3)
  const LOADER = ['sales.load', 'sales.manage'];
  const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
  const dayOf = (req) => (isDay(req.query.day) ? req.query.day : localDay());
  app.get('/loading', need(...LOADER, 'sales.view', 'sales.cash'), async (req) => ({ day: dayOf(req), agents: loadingDay(db, dayOf(req)) }));
  app.get('/loading/:agentId', need(...LOADER, 'sales.view', 'sales.cash'), async (req, reply) => run(reply, () => loadingSheet(db, { day: dayOf(req), agentId: Number(req.params.agentId) })));
  // "Zaxira qo'shish": the products on sale with what is free of them
  app.get('/loading/:agentId/goods', need(...LOADER), async (req) => reserveGoods(db, Number(req.params.agentId)));
  app.get('/loads', need(...LOADER, 'sales.view'), async (req) => listLoads(db, { day: req.query.day, agentId: req.query.agentId }));
  app.post('/loads', need(...LOADER), async (req, reply) => run(reply, () => {
    const l = sendLoad(db, req.body ?? {}, { actor: req.actor, userId: req.me.id });
    log(req, 'load.send', { id: l.id, number: l.number, agent: l.agent, total: l.total, crates: l.crates });
    return l;
  }));
  app.post('/loads/:id/cancel', need(...LOADER), async (req, reply) => run(reply, () => {
    const l = cancelLoad(db, Number(req.params.id), req.body?.reason, { actor: req.actor });
    log(req, 'load.cancel', { id: l.id, number: l.number });
    return l;
  }));
  // the leader: an accepted load undone and sold to the same person as an ordinary sale on credit
  app.post('/loads/:id/to-sale', need('sales.manage'), async (req, reply) => run(reply, () => {
    const r = loadToSale(db, Number(req.params.id), req.body?.reason, { actor: req.actor, userId: req.me.id });
    log(req, 'load.to_sale', { id: r.load.id, number: r.load.number, agent: r.load.agent, sale: r.sale.label, total: r.sale.total, orders: r.orders, reason: req.body?.reason });
    return r;
  }));
  // the agent: loads waiting for me, accept / reject
  app.get('/my/loads', need('sales.agent'), async (req) => agentLoads(db, req.me.id));
  const agentBy = (req) => ({ actor: req.actor, userId: req.me.id, manager: req.me.perms.has('sales.manage') });
  app.post('/loads/:id/accept', need('sales.agent', 'sales.manage'), async (req, reply) => run(reply, () => {
    const l = acceptLoad(db, Number(req.params.id), agentBy(req));
    log(req, 'load.accept', { id: l.id, number: l.number });
    return l;
  }));
  app.post('/loads/:id/reject', need('sales.agent', 'sales.manage'), async (req, reply) => run(reply, () => {
    const l = rejectLoad(db, Number(req.params.id), req.body?.reason, agentBy(req));
    log(req, 'load.reject', { id: l.id, number: l.number, reason: req.body?.reason });
    return l;
  }));
  // ---------------------------------------------------------------- crates (savat): a count only
  app.get('/crates', need(...LOADER, 'sales.view'), async () => ({ ...crateSummary(db), history: crateHistory(db) }));
  app.get('/crates/agent/:id', need(...LOADER, 'sales.view'), async (req) => ({ crates: agentCrates(db, Number(req.params.id)), history: crateHistory(db, { agentId: req.params.id }) }));
  app.post('/crates/move', need(...LOADER), async (req, reply) => run(reply, () => {
    const s = crateMove(db, req.body ?? {}, req.actor);
    log(req, 'crates.move', { kind: req.body?.kind, qty: req.body?.qty, note: req.body?.note });
    return s;
  }));
  app.get('/my/crates', need('sales.agent'), async (req) => ({ crates: agentCrates(db, req.me.id), history: crateHistory(db, { agentId: req.me.id, limit: 50 }) }));
  // ---------------------------------------------------------------- visits (11.4)
  app.post('/visits', need('sales.agent', 'sales.manage'), async (req, reply) => run(reply, () => {
    const v = saveVisit(db, req.body ?? {}, agentBy(req));
    // where "Yakunlash" was pressed, if the phone knew it
    if (req.body?.place && req.me.perms.has('sales.agent')) try { saveMark(db, req.me.id, { customerId: v.customer_id, day: v.day, at: v.at, ...req.body.place }, 'finish'); } catch (e) { if (!(e instanceof StockError)) throw e; }
    log(req, 'visit.save', { id: v.id, shop: v.shop, status: v.status, sale: v.sale_sum, returns: v.returns_sum, paid: v.paid });
    return v;
  }));
  app.get('/visits', need(...VIEW, 'sales.load'), async (req) => listVisits(db, { day: req.query.day, from: req.query.from, to: req.query.to, agentId: req.query.agentId, customerId: req.query.customerId }));

  // cancelling a visit, the ordinary actions, the history (agent: own, by permission; leader: any)
  const leaderBy = (req) => ({ id: req.me.id, name: req.actor, manager: req.me.perms.has('sales.manage') });
  app.post('/visits/:id/cancel', need('sales.agent', 'sales.manage'), async (req, reply) => run(reply, () => {
    const v = cancelVisit(db, Number(req.params.id), req.body?.reason, leaderBy(req));
    log(req, 'visit.cancel', { id: v.id, shop: v.shop, reason: req.body?.reason });
    return v;
  }));
  app.post('/actions', need('sales.agent', 'sales.manage'), async (req, reply) => run(reply, () => {
    const d = saveDirect(db, req.body ?? {}, agentBy(req));
    log(req, `direct.${d.kind}`, { id: d.id, number: d.number, shop: d.shop, sum: d.sum });
    return d;
  }));
  app.post('/actions/:id/cancel', need('sales.agent', 'sales.manage'), async (req, reply) => run(reply, () => {
    const d = cancelAction(db, Number(req.params.id), req.body?.reason, leaderBy(req));
    log(req, 'action.cancel', { id: d.id, kind: d.kind, number: d.number, shop: d.shop, reason: req.body?.reason });
    return d;
  }));
  app.get('/my/history', need('sales.agent'), async (req) => actionHistory(db, { agentId: req.me.id, customerId: req.query.customerId, from: req.query.from, to: req.query.to }, { ...leaderBy(req), manager: false }));
  app.get('/actions', need(...VIEW), async (req) => actionHistory(db, { agentId: req.query.agentId, customerId: req.query.customerId, from: req.query.from, to: req.query.to }, { ...leaderBy(req), manager: true }));

  // ---------------------------------------------------------------- the evening (11.5)
  const EVENING = ['sales.load', 'sales.cash', 'sales.view', 'sales.manage'];
  // the agents' own cashboxes and profit: 6.6 (and whoever runs the agents), never the storekeeper
  const MONEY = ['sales.agent_money', 'sales.manage'];
  const seesMoney = (req) => MONEY.some((k) => req.me.perms.has(k));
  app.get('/evening', need(...EVENING), async (req) => ({ day: dayOf(req), agents: eveningDay(db, dayOf(req)).map((a) => { if (seesMoney(req)) return a; const { cash_now: _c, profit_taken: _p, ...x } = a; return x; }) }));
  app.get('/evening/:agentId', need(...EVENING), async (req, reply) => run(reply, () => {
    const sh = eveningSheet(db, { agentId: Number(req.params.agentId), day: dayOf(req) });
    if (seesMoney(req)) return sh;
    const { cash: _c, profit: _p, takes: _t, day_figures: { profit_taken: _x, ...figures }, ...rest } = sh;
    return { ...rest, day_figures: figures };
  }));
  // "Kassa olish" and "Oxirgilar": what the agents sent and what was done with it
  app.get('/agent-work', need('sales.load', 'sales.cash', 'sales.manage'), async (req) => {
    const p = req.me.perms; const all = p.has('sales.manage'); const what = req.query.what;
    return { rows: agentWork(db, { days: req.query.days, agentId: req.query.agentId, actor: req.actor, leader: all,
      goods: what !== 'money' && (all || p.has('sales.load')), money: what !== 'goods' && p.has('sales.cash') }) };
  });
  app.get('/my/evening', need('sales.agent'), async (req, reply) => run(reply, () => eveningSheet(db, { agentId: req.me.id, day: localDay() })));
  // the agent: send the vehicle back, hand cash over, write off from the vehicle
  app.post('/my/return', need('sales.agent'), async (req, reply) => run(reply, () => {
    const r = sendReturn(db, req.body ?? {}, { actor: req.actor, userId: req.me.id });
    log(req, 'evening.return', { id: r.id, number: r.number });
    return r;
  }));
  app.post('/my/cash', need('sales.agent'), async (req, reply) => run(reply, () => {
    const h = sendCash(db, req.body ?? {}, { actor: req.actor, userId: req.me.id });
    log(req, 'cash.send', { id: h.id, amount: h.amount });
    return h;
  }));
  app.post('/my/writeoff', need('sales.agent'), async (req, reply) => run(reply, () => {
    const d = agentWriteoff(db, req.body ?? {}, { actor: req.actor, userId: req.me.id });
    log(req, 'agent.writeoff', { id: d.id, number: d.number, reasonId: d.reason_id });
    return d;
  }));
  // Yaya Agent: Hisobdan chiqarish (goods and crates, the agent's own list of reasons)
  app.post('/my/wo', need('sales.agent'), async (req, reply) => run(reply, () => {
    const w = agentWriteoffNew(db, req.body ?? {}, { actor: req.actor, userId: req.me.id });
    log(req, 'agent.wo', { id: w.id, number: w.number, reason: w.reason, sum: w.sum });
    return w;
  }));
  app.post('/my/wo/:id/cancel', need('sales.agent'), async (req, reply) => run(reply, () => {
    const w = cancelWriteoff(db, Number(req.params.id), { actor: req.actor, userId: req.me.id });
    log(req, 'agent.wo_cancel', { id: w.id, number: w.number });
    return w;
  }));
  app.get('/writeoffs', need(...VIEW), async (req) => listWriteoffs(db, { agentId: req.query.agentId, from: req.query.from, to: req.query.to }));
  app.post('/writeoffs/:id/cancel', need('sales.manage'), async (req, reply) => run(reply, () => {
    const w = cancelWriteoff(db, Number(req.params.id), { actor: req.actor, manager: true });
    log(req, 'agent.wo_cancel', { id: w.id, number: w.number });
    return w;
  }));
  app.get('/wo-reasons', need(...VIEW), async () => woReasons(db));
  // Inventar (konstruktor 55 / 56)
  app.get('/inv', need(...VIEW), async () => ({ types: listInvTypes(db, { all: true }), waiting: listInvRequests(db, { status: 'waiting' }).map((r) => ({ ...r, supervisor: isSupervisor(db, r.agent_id) })), shops: invShops(db), history: listInvRequests(db, { limit: 100 }) }));
  app.post('/inv/types', need('sales.manage'), async (req, reply) => run(reply, () => { const id = saveInvType(db, null, req.body ?? {}); log(req, 'inv.type', { id, ...req.body }); return { id }; }));
  app.put('/inv/types/:id', need('sales.manage'), async (req, reply) => run(reply, () => { saveInvType(db, Number(req.params.id), req.body ?? {}); log(req, 'inv.type', { id: Number(req.params.id), ...req.body }); return { ok: true }; }));
  app.delete('/inv/types/:id', need('sales.manage'), async (req, reply) => run(reply, () => { const r = deleteInvType(db, Number(req.params.id)); log(req, 'inv.type_delete', { id: Number(req.params.id), ...r }); return r; }));
  app.post('/inv/requests/:id/approve', need('sales.manage'), async (req, reply) => run(reply, () => { const r = decideInv(db, Number(req.params.id), true, null, req.actor); log(req, 'inv.approve', { id: r.id, shop: r.shop, kind: r.kind, type: r.type }); return r; }));
  app.post('/inv/requests/:id/reject', need('sales.manage'), async (req, reply) => run(reply, () => { const r = decideInv(db, Number(req.params.id), false, req.body?.reason, req.actor); log(req, 'inv.reject', { id: r.id, shop: r.shop, reason: r.reject_reason }); return r; }));
  app.put('/inv/shops/:id', need('sales.manage'), async (req, reply) => run(reply, () => { const r = setShopInv(db, Number(req.params.id), req.body?.typeId || null, req.actor); log(req, 'inv.set', { shop: Number(req.params.id), typeId: req.body?.typeId || null }); return r; }));
  app.get('/inv/report', need(...VIEW, 'reports.view'), async (req) => invReport(db, { from: req.query.from, to: req.query.to, typeId: req.query.typeId || null }));
  // Ishni to'xtatish (konstruktor 14)
  app.get('/stops', need(...VIEW), async (req) => listStops(db, { status: req.query.status || null }));
  app.post('/stops/:id/approve', need('sales.manage'), async (req, reply) => run(reply, () => { const r = decideStop(db, Number(req.params.id), true, null, req.actor); log(req, 'shop.stop_approve', { id: r.id, shop: r.shop, reason: r.reason }); return r; }));
  app.post('/stops/:id/reject', need('sales.manage'), async (req, reply) => run(reply, () => { const r = decideStop(db, Number(req.params.id), false, req.body?.reason, req.actor); log(req, 'shop.stop_reject', { id: r.id, shop: r.shop, reason: r.reject_reason }); return r; }));
  app.post('/shops/:id/resume', need('sales.manage'), async (req, reply) => run(reply, () => { const r = resumeShop(db, req.params.id); log(req, 'shop.resume', { id: Number(req.params.id) }); return r; }));
  app.post('/my/inv', need('sales.agent'), async (req, reply) => run(reply, () => { const r = agentInvRequest(db, req.me.id, req.body ?? {}); log(req, 'inv.request', { id: r.id, shop: r.shop, kind: r.kind, type: r.type }); return r; }));
  app.post('/my/inv/:id/cancel', need('sales.agent'), async (req, reply) => run(reply, () => cancelInvRequest(db, req.me.id, Number(req.params.id))));
  app.put('/wo-reasons', need('sales.manage'), async (req, reply) => run(reply, () => { const r = saveWoReasons(db, req.body?.list); log(req, 'agent.wo_reasons', { list: r }); return r; }));
  app.get('/my/reasons', need('sales.agent'), async () => db.prepare("SELECT id, name, charge FROM stock_reasons WHERE active = 1 AND section = 'warehouse' ORDER BY sort, id").all());
  // the storekeeper: accept / reject a return; the cashier: accept / reject cash
  app.get('/returns', need(...EVENING), async (req) => listReturns(db, { day: req.query.day, agentId: req.query.agentId, status: req.query.status }));
  app.post('/returns/:id/accept', need('sales.load', 'sales.manage'), async (req, reply) => run(reply, () => {
    const r = decideReturn(db, Number(req.params.id), true, null, { actor: req.actor });
    log(req, 'evening.accept', { id: r.id });
    return r;
  }));
  app.post('/returns/:id/reject', need('sales.load', 'sales.manage'), async (req, reply) => run(reply, () => {
    const r = decideReturn(db, Number(req.params.id), false, req.body?.reason, { actor: req.actor });
    log(req, 'evening.reject', { id: r.id, reason: req.body?.reason });
    return r;
  }));
  // what was accepted is undone only by the leader
  app.post('/returns/:id/cancel', need('sales.manage'), async (req, reply) => run(reply, () => {
    const r = cancelReturn(db, Number(req.params.id), req.body?.reason, { actor: req.actor });
    log(req, 'evening.cancel', { id: r.id, number: r.number, reason: req.body?.reason });
    return r;
  }));
  app.post('/handovers/:id/cancel', need('sales.manage'), async (req, reply) => run(reply, () => {
    const h = cancelCash(db, Number(req.params.id), req.body?.reason, { actor: req.actor });
    log(req, 'cash.cancel', { id: h.id, amount: h.amount, reason: req.body?.reason });
    return h;
  }));
  app.get('/handovers', need(...EVENING), async (req) => listHandovers(db, { day: req.query.day, agentId: req.query.agentId, status: req.query.status }));
  // only 6.3 decides who takes the agents' money (2026-12-24): 6.5 does not open it any more
  app.post('/handovers/:id/accept', need('sales.cash'), async (req, reply) => run(reply, () => {
    const h = decideCash(db, Number(req.params.id), true, null, { actor: req.actor, userId: req.me.id });
    log(req, 'cash.accept', { id: h.id, amount: h.amount });
    return h;
  }));
  app.post('/handovers/:id/reject', need('sales.cash'), async (req, reply) => run(reply, () => {
    const h = decideCash(db, Number(req.params.id), false, req.body?.reason, { actor: req.actor, userId: req.me.id });
    log(req, 'cash.reject', { id: h.id, reason: req.body?.reason });
    return h;
  }));
  // Agent → Push xabarlar (the panel): kinds, their words and hours, on / off, the sound, own messages
  // ?type=<kind>: the kind's own sound; none: the general one
  const sendSound = (req, reply) => {
    let f = null; try { f = pushSoundFile(db, req.query?.type ?? ''); } catch { f = null; }
    if (!f) return reply.code(404).send({ error: "Tovush yuklanmagan" });
    reply.header('Content-Type', f.mime); reply.header('Cache-Control', 'no-cache');
    return f.data;
  };
  app.get('/push', need(...VIEW), async () => ({ types: pushConfig(db), sound: pushSound(db), sounds: pushSounds(db), fcm: fcmState(), broadcasts: listBroadcasts(db),
    agents: listAgents(db).map((a) => ({ id: a.id, name: a.name })) }));
  app.put('/push/types/:key', need('sales.manage'), async (req, reply) => run(reply, () => {
    const t = savePushConfig(db, req.params.key, req.body ?? {});
    log(req, 'push.type', { key: t.key, on: t.on, at: t.at, minutes: t.minutes, reset: !!req.body?.reset });
    return t;
  }));
  app.get('/push/sound', need(...VIEW), async (req, reply) => sendSound(req, reply));
  app.put('/push/sound', { ...need('sales.manage'), bodyLimit: 3 * 1024 * 1024 }, async (req, reply) => run(reply, () => {
    const s = savePushSound(db, fileOf(req), req.body?.name, req.body?.type ?? '');
    log(req, 'push.sound', { type: s.type || null, name: s.name, bytes: s.size });
    return s;
  }));
  app.delete('/push/sound', need('sales.manage'), async (req, reply) => run(reply, () => { const r = dropPushSound(db, req.query?.type ?? ''); log(req, 'push.sound_remove', { type: req.query?.type || null }); return r; }));
  app.post('/push/broadcasts', need('sales.manage'), async (req, reply) => run(reply, () => {
    const b = saveBroadcast(db, req.body ?? {}, req.actor);
    log(req, 'push.broadcast', { id: b.id, title: b.title, agents: b.agents, repeat: b.repeat });
    return b;
  }));
  app.post('/push/broadcasts/:id/stop', need('sales.manage'), async (req) => { log(req, 'push.broadcast_stop', { id: Number(req.params.id) }); return stopBroadcast(db, Number(req.params.id)); });
  app.get('/push/log', need(...VIEW), async (req) => pushLog(db, { agentId: req.query.agentId }));
  // shops' card / bank payments taken by agents: the leader accepts them like cash handed over
  app.get('/noncash', need(...EVENING), async (req) => listNoncash(db, { status: req.query.status, agentId: req.query.agentId, from: req.query.from, to: req.query.to }));
  app.post('/noncash/:id/accept', need('sales.manage'), async (req, reply) => run(reply, () => {
    const r = decideNoncash(db, Number(req.params.id), true, null, { actor: req.actor });
    log(req, 'noncash.accept', { id: r.id, shop: r.shop, sum: r.sum });
    return r;
  }));
  app.post('/noncash/:id/reject', need('sales.manage'), async (req, reply) => run(reply, () => {
    const r = decideNoncash(db, Number(req.params.id), false, req.body?.reason, { actor: req.actor });
    log(req, 'noncash.reject', { id: r.id, shop: r.shop, sum: r.sum, reason: req.body?.reason });
    return r;
  }));
  // the agent's expenses: written by the agent, accepted or rejected by the cashier
  app.get('/my/expenses', need('sales.agent'), async (req) => ({ types: agentExpenseTypes(db), held: heldCash(db, req.me.id),
    rows: listExpenses(db, { agentId: req.me.id, from: req.query.from, to: req.query.to, waiting: true }) }));
  app.post('/my/expenses', need('sales.agent'), async (req, reply) => run(reply, () => {
    const e = sendExpense(db, req.body ?? {}, { actor: req.actor, userId: req.me.id });
    log(req, 'expense.send', { id: e.id, type: e.type, amount: e.amount });
    return e;
  }));
  app.get('/reports/expenses', need(...EVENING, 'reports.view'), async (req) => expensesReport(db, { agentId: req.query.agentId, from: req.query.from, to: req.query.to }));
  for (const [path, accept] of [['accept', true], ['reject', false]]) app.post(`/expenses/:id/${path}`, need('sales.cash'), async (req, reply) => run(reply, () => {
    const e = decideExpense(db, Number(req.params.id), accept, req.body?.reason, { actor: req.actor, userId: req.me.id });
    log(req, `expense.${path}`, { id: e.id, amount: e.amount, reason: req.body?.reason });
    return e;
  }));
  app.post('/expenses/:id/cancel', need('sales.manage'), async (req, reply) => run(reply, () => {
    const e = cancelExpense(db, Number(req.params.id), req.body?.reason, { actor: req.actor });
    log(req, 'expense.cancel', { id: e.id, amount: e.amount, reason: req.body?.reason });
    return e;
  }));
  // the agent's own profit taken out of their own cashbox; the leader sees it all and may undo it
  app.post('/my/profit-takes', need('sales.agent'), async (req, reply) => run(reply, () => {
    const t = takeProfit(db, req.body ?? {}, { actor: req.actor, userId: req.me.id });
    log(req, 'profit.take', { id: t.id, amount: t.amount });
    return t;
  }));
  app.get('/reports/agent-profit', need(...MONEY), async (req) => profitReport(db, { agentId: req.query.agentId, from: req.query.from, to: req.query.to }));
  app.get('/reports/agent-cash', need(...MONEY), async (req) => agentCashMoves(db, { agentId: req.query.agentId, from: req.query.from, to: req.query.to }));
  app.post('/profit-takes/:id/cancel', need('sales.manage'), async (req, reply) => run(reply, () => {
    const t = cancelProfitTake(db, Number(req.params.id), req.body?.reason, { actor: req.actor });
    log(req, 'profit.take_cancel', { id: t.id, amount: t.amount, reason: req.body?.reason });
    return t;
  }));
  // the agent's own figures: today's tiles; sales and profit of a period by shop, product, day
  app.get('/my/today', need('sales.agent'), async (req) => agentToday(db, req.me.id));
  app.get('/my/dash', need('sales.agent'), async (req, reply) => run(reply, () => agentDash(db, req.me.id, req.query)));
  app.get('/my/profit', need('sales.agent'), async (req, reply) => run(reply, () => agentProfit(db, req.me.id, { from: req.query.from, to: req.query.to })));
  // the agent's own account (akt-sverka), read-only
  app.get('/agents/:id/statement', need('sales.view', 'sales.manage', 'sales.cash'), async (req) => ({ ...agentStatement(db, Number(req.params.id), { from: req.query.from, to: req.query.to }), kinds: AGENT_KINDS }));
  // a shop's account for its own agent: the balance at the start of the period, every change
  app.get('/my/shops/:id/statement', need('sales.agent'), async (req, reply) => run(reply, () => shopStatement(db, myShop(req), { from: req.query.from, to: req.query.to })));
  app.get('/my/statement', need('sales.agent'), async (req) => agentStatement(db, req.me.id, { from: req.query.from, to: req.query.to }));

  // ---------------------------------------------------------------- reports (11.6)
  // Cost of goods and profit only for those who see costs.
  const REP = ['sales.view', 'sales.manage', 'reports.view'];
  const noCost = (req, v) => {
    if (req.me.perms.has('stock.costs')) return v;
    const strip = (x) => (Array.isArray(x) ? x.map(strip) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'cogs' && k !== 'profit').map(([k, y]) => [k, strip(y)])) : x);
    return strip(v);
  };
  const rq = (req) => ({ from: req.query.from, to: req.query.to, agentId: req.query.agentId, customerId: req.query.customerId, group: req.query.group });
  app.get('/reports/order-vs-sale', need(...REP), async (req) => orderVsSale(db, rq(req)));
  app.get('/reports/sales', need(...REP), async (req) => noCost(req, salesReport(db, rq(req))));
  // the company's own sales to the agents, at the 1-narx
  app.get('/reports/agent-trade', need(...REP), async (req) => {
    const r = rq(req); const okDay = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x ?? '');
    return noCost(req, agentTrade(db, { ...r, from: okDay(r.from) ? r.from : localDay(), to: okDay(r.to) ? r.to : localDay() }));
  });
  app.get('/reports/debts', need(...REP, 'sales.cash'), async (req) => shopDebts(db, rq(req)));
  app.get('/reports/shop/:id', need(...REP, 'sales.cash'), async (req, reply) => shopStatement(db, Number(req.params.id), rq(req)) ?? reply.code(404).send({ error: 'Topilmadi' }));
  app.get('/reports/unvisited', need(...REP), async (req, reply) => run(reply, () => unvisitedShops(db, { days: req.query.days || 3, agentId: req.query.agentId })));
  app.get('/reports/returns', need(...REP), async (req) => returnsReport(db, rq(req)));
  app.get('/reports/shops', need(...REP), async (req) => shopAnalytics(db, rq(req)));

  // ---------------------------------------------------------------- ordinary sales (POS)
  // Oddiy savdo: 5.1 sotish, 5.2 qaytarish, 5.3 own receipts, 5.4 cancel own, 5.5 everyone's
  const has = (req, p) => req.me.perms.has(p);
  const POS = ['sales.pos', 'sales.pos_return', 'sales.pos_own', 'sales.pos_all', 'sales.manage'];
  const posAll = (req) => has(req, 'sales.pos_all') || has(req, 'sales.manage');
  const posSees = (req, d) => posAll(req) || (has(req, 'sales.pos_own') && d.created_by_id === req.me.id);
  // 5.8: without it a seller sells to / takes back from a customer but never sees what they owe
  // (managers and the balances rights still do); the printed receipt keeps the balance
  const seesBal = (req) => ['sales.pos_balance', 'sales.manage', 'sales.view', 'balances.customers', 'finance.view'].some((k) => has(req, k));
  const BAL_KEYS = new Set(['balance', 'balance_before', 'balance_after', 'opening_balance', 'own_balance']);
  const noBal = (req, x) => {
    if (seesBal(req)) return x;
    const strip = (v) => (Array.isArray(v) ? v.map(strip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !BAL_KEYS.has(k)).map(([k, y]) => [k, strip(y)])) : v);
    return strip(x);
  };
  app.get('/pos/products', need(...POS), async (req) => posProducts(db, { personId: Number(req.query.personId) || null, any: has(req, 'sales.pos_any'), allTypes: req.query.all === '1' }));
  // ?all=1: every active customer (the till keeps it to find a customer with no internet)
  app.get('/pos/persons', need(...POS), async (req) => noBal(req, listPersons(db, { q: req.query.q, limit: req.query.all === '1' ? 5000 : 50 })));
  // the till's look (Savdo sozlamalari → Savdo oynasi): every till reads it, sales.manage changes it
  app.get('/pos/view', need(...POS, ...VIEW), async () => posView(db));
  app.get('/pos-view', need(...VIEW), async () => ({ view: posView(db), products: posViewProducts(db) }));
  app.put('/pos-view', need('sales.manage'), async (req, reply) => run(reply, () => {
    const v = savePosView(db, req.body ?? {});
    log(req, 'sales.pos_view', { layout: v.layout, size: v.size, ordered: v.order.length });
    return v;
  }));
  // "Mijozlar": the customers of the till (the panel and the monoblock)
  const CUST = [...POS, ...VIEW];
  app.get('/customers', need(...CUST), async (req) => noBal(req, listPersons(db, { q: req.query.q, all: req.query.all === '1', limit: 1000 })));
  app.get('/customers/:id', need(...CUST), async (req, reply) => { const d = personDetail(db, Number(req.params.id)); return d ? noBal(req, d) : reply.code(404).send({ error: 'Topilmadi' }); });
  app.post('/customers', need(...POS, 'sales.manage'), async (req, reply) => run(reply, () => {
    const id = savePerson(db, null, req.body ?? {});
    log(req, 'person.create', { id, name: req.body?.name });
    return personDetail(db, id);
  }));
  app.put('/customers/:id', need(...POS, 'sales.manage'), async (req, reply) => run(reply, () => {
    const id = savePerson(db, Number(req.params.id), req.body ?? {});
    log(req, 'person.update', { id, name: req.body?.name });
    return personDetail(db, id);
  }));
  app.post('/pos/persons', need(...POS), async (req, reply) => run(reply, () => {
    const id = savePerson(db, null, req.body ?? {});
    log(req, 'person.create', { id, name: req.body?.name });
    return noBal(req, listPersons(db, { q: req.body?.name, limit: 500 }).find((p) => p.id === id));
  }));
  app.post('/pos/sale', need('sales.pos', 'sales.manage'), async (req, reply) => run(reply, () => {
    const d = posSale(db, req.body ?? {}, { actor: req.actor, userId: req.me.id, any: has(req, 'sales.pos_any') });
    log(req, 'pos.sale', { id: d.id, label: d.label, total: d.total, person: d.person?.name });
    return noBal(req, d);
  }));
  app.post('/pos/return', need('sales.pos_return', 'sales.manage'), async (req, reply) => run(reply, () => {
    const d = posReturn(db, req.body ?? {}, { actor: req.actor, userId: req.me.id });
    log(req, 'pos.return', { id: d.id, label: d.label, total: d.total, kind: d.kind, person: d.person?.name });
    return noBal(req, d);
  }));
  app.get('/pos/docs', need(...POS), async (req, reply) => {
    if (!posAll(req) && !has(req, 'sales.pos_own')) return reply.code(403).send({ error: "Ruxsat yo'q" });
    return noBal(req, listPosDocs(db, { type: req.query.type, q: req.query.q, from: req.query.from, to: req.query.to, userId: posAll(req) ? null : req.me.id }));
  });
  // 5.9 Tahrirlash: one's own receipt (5.5 — anyone's); the old one is cancelled in the same step
  app.post('/pos/docs/:id/edit', need(...POS), async (req, reply) => run(reply, () => {
    const x = posDoc(db, Number(req.params.id));
    if (!x) return reply.code(404).send({ error: 'Topilmadi' });
    if (!posAll(req) && !(has(req, 'sales.pos_edit_own') && x.created_by_id === req.me.id)) return reply.code(403).send({ error: "Bu chekni tahrirlashga ruxsat yo'q" });
    if (!has(req, x.type === 'sale' ? 'sales.pos' : 'sales.pos_return') && !has(req, 'sales.manage')) return reply.code(403).send({ error: "Ruxsat yo'q" });
    const d = editPosDoc(db, x.id, req.body ?? {}, { actor: req.actor, userId: req.me.id, any: has(req, 'sales.pos_any') });
    log(req, 'pos.edit', { from: x.label, to: d.label, total: d.total });
    return noBal(req, d);
  }));
  // the receipt of the cart before Sotish / Qaytarish (nothing is saved)
  app.post('/pos/receipt-preview', need(...POS), async (req, reply) => run(reply, () => ({ html: posPreviewReceipt(db, req.body ?? {}, req.me.name || req.me.login) })));
  app.post('/pos/docs/:id/cancel', need(...POS), async (req, reply) => run(reply, () => {
    const x = posDoc(db, Number(req.params.id));
    if (!x) return reply.code(404).send({ error: 'Topilmadi' });
    if (!posAll(req) && !(has(req, 'sales.pos_cancel_own') && x.created_by_id === req.me.id)) return reply.code(403).send({ error: "Bu chekni bekor qilishga ruxsat yo'q" });
    const d = cancelPosDoc(db, Number(req.params.id), req.body?.reason, req.actor);
    log(req, 'pos.cancel', { id: d.id, label: d.label, total: d.total, reason: req.body?.reason });
    return d;
  }));
  app.get('/pos/docs/:id', need(...POS), async (req, reply) => {
    const d = posDoc(db, Number(req.params.id));
    if (!d) return reply.code(404).send({ error: 'Topilmadi' });
    return posSees(req, d) ? noBal(req, d) : reply.code(403).send({ error: "Ruxsat yo'q" });
  });
  // the receipt: right after a sale / return (its author) or from the history
  app.get('/pos/receipt/:id', need(...POS), async (req, reply) => run(reply, () => {
    const d = posDoc(db, Number(req.params.id));
    if (!d) return reply.code(404).send({ error: 'Topilmadi' });
    if (!posSees(req, d) && d.created_by_id !== req.me.id) return reply.code(403).send({ error: "Ruxsat yo'q" });
    return { html: posReceipt(db, d.id, req.me.name || req.me.login) };
  }));

  // receipts: HTML to print (80 mm)
  app.get('/print/loading', need(...LOADER, 'sales.view'), async (req, reply) => run(reply, () => ({
    html: loadingReceipt(db, { day: dayOf(req), agentId: req.query.agentId, loadId: req.query.loadId, what: req.query.what || 'all', orderId: req.query.orderId }),
  })));
  app.get('/receipt-settings', need('sales.manage', 'sales.view'), async () => ({ settings: receiptSettings(db), rows: RECEIPT_ROWS }));
  app.put('/receipt-settings', need('sales.manage'), async (req, reply) => run(reply, () => {
    const s = saveReceiptSettings(db, req.body ?? {});
    log(req, 'receipt.settings', { width: s.width, fontSize: s.fontSize });
    return { settings: s };
  }));
  app.post('/receipt-sample', need('sales.manage', 'sales.view'), async (req) => ({ html: sampleReceipt(db, req.body?.settings ? { ...receiptSettings(db), ...req.body.settings } : null) }));

  // ---------------------------------------------------------------- prices: price types
  app.get('/sellable', need(...VIEW, 'sales.load'), async () => sellable(db));
  app.get('/price-types', need(...VIEW), async () => ({ list: listPriceTypes(db), targets: PRICE_TARGETS, options: priceTargetOptions(db) }));
  app.get('/price-types/:id', need(...VIEW), async (req, reply) => priceTypeDetail(db, Number(req.params.id)) ?? reply.code(404).send({ error: 'Topilmadi' }));
  app.post('/price-types', need('sales.prices'), async (req, reply) => run(reply, () => {
    const id = savePriceType(db, null, req.body ?? {}, req.actor);
    log(req, 'price_type.create', { id, name: req.body?.name });
    return priceTypeDetail(db, id);
  }));
  app.put('/price-types/:id', need('sales.prices'), async (req, reply) => run(reply, () => {
    const id = savePriceType(db, Number(req.params.id), req.body ?? {}, req.actor);
    log(req, 'price_type.update', { id, name: req.body?.name, items: req.body?.items?.length ?? 0 });
    return priceTypeDetail(db, id);
  }));
  app.delete('/price-types/:id', need('sales.prices'), async (req, reply) => run(reply, () => {
    deletePriceType(db, Number(req.params.id));
    log(req, 'price_type.delete', { id: Number(req.params.id) });
    return { ok: true };
  }));
  // ---------------------------------------------------------------- the agents' prices (1-narx, 2-narx)
  const agentId = (req) => { const id = Number(req.params.id); if (!isAgent(db, id)) throw new StockError('Bu xodim agent emas'); return id; };
  app.get('/agents/:id/prices', need(...VIEW), async (req, reply) => run(reply, () => agentPriceList(db, agentId(req))));
  app.put('/agents/:id/prices', need('sales.prices'), async (req, reply) => run(reply, () => {
    const id = agentId(req);
    const r = changingPrice1(db, [id], req.actor, () => saveAgentPrices(db, id, req.body ?? {}, req.actor));
    log(req, 'agent.prices', { id, items: req.body?.items?.length ?? 0 });
    return r;
  }));
  // a shop's own prices are set by its agent in the app; the panel only looks (the user's
  // decision of 2026-12-19, may come back)
  const myShop = (req) => {
    const id = Number(req.params.id);
    if (db.prepare('SELECT agent_id FROM customers WHERE id = ?').get(id)?.agent_id !== req.me.id) throw new StockError("Bu do'kon sizga biriktirilmagan");
    return id;
  };
  const savePrices = (req, id, opts) => {
    const r = saveShopPrices(db, id, req.body ?? {}, req.actor, opts);
    log(req, 'shop.prices', { id, items: req.body?.items?.length ?? 0, standard: !!req.body?.standard });
    return r;
  };
  // the agent's own shops: a new one, its phone and place (each by the agent's permission)
  app.get('/my/shop-options', need('sales.agent'), async () => ({ regions: shopRegions(db), types: listShopTypes(db).filter((t) => t.active).map((t) => ({ id: t.id, name: t.name })) }));
  app.post('/my/shops', need('sales.agent'), async (req, reply) => run(reply, () => {
    const r = agentAddShop(db, req.me.id, req.body ?? {});
    if (!r.again) log(req, 'shop.create', { id: r.id, name: req.body?.name, agent: true });
    return { id: r.id, pending: r.pending };
  }));
  app.patch('/my/shops/:id', need('sales.agent'), async (req, reply) => run(reply, () => {
    const f = agentEditShop(db, req.me.id, Number(req.params.id), req.body ?? {});
    log(req, 'shop.update', { id: Number(req.params.id), ...f, ...(f.photo === undefined ? {} : { photo: !!f.photo }), agent: true });
    return { ok: true };
  }));
  // "Keldim" (sent at once, the place may follow), the supervisor's tasks
  app.post('/my/arrive', need('sales.agent'), async (req, reply) => run(reply, () => saveMark(db, req.me.id, req.body ?? {})));
  app.post('/my/tasks/:id/done', need('sales.agent'), async (req, reply) => run(reply, () => {
    const t = doneTask(db, Number(req.params.id), req.me.id, req.body ?? {});
    log(req, 'task.done', { id: t.id, text: t.text });
    return t;
  }));
  // ---------------------------------------------------------------- the supervisors (panel) and the journal of shop data
  const supervisors = () => db.prepare('SELECT id, login, COALESCE(name, login) AS name, phone, active, COALESCE(no_login, 0) AS no_login FROM users WHERE active = 1').all()
    .map((u) => ({ ...u, perms: [...permsOf(db, u.id)] })).filter((u) => u.perms.includes('sales.supervisor')).sort((a, b) => a.name.localeCompare(b.name));
  app.get('/supervisors', need(...VIEW), async (req, reply) => run(reply, () => supStats(db, supervisors(), req.query)));
  app.get('/supervisor-tasks', need(...VIEW), async (req) => listTasks(db, { byId: req.query.byId, agentId: req.query.agentId, state: req.query.state }));
  app.get('/supervisor-settings', need(...VIEW), async () => ({ values: supCfg(db), problems: SUP_PROBLEMS, data: SHOP_DATA }));
  app.put('/supervisor-settings', need('sales.manage'), async (req, reply) => run(reply, () => { const values = saveSupCfg(db, req.body ?? {}); log(req, 'supervisor.settings', values); return { values }; }));
  app.get('/supervisor-templates', need(...VIEW), async () => ({ rows: taskTemplates(db) }));
  app.put('/supervisor-templates', need('sales.manage'), async (req, reply) => run(reply, () => { const rows = saveTaskTemplates(db, req.body?.rows); log(req, 'supervisor.templates', { count: rows.length }); return { rows }; }));
  app.get('/shop-log', need(...VIEW, 'audit.view'), async (req) => ({ ...listShopLog(db, req.query), people: logPeople(db), roles: LOG_ROLES, actions: LOG_ACTIONS }));
  app.get('/reports/new-shops', need(...VIEW, 'reports.view'), async (req, reply) => run(reply, () => newShops(db, req.query)));
  app.register(supRoutes, { prefix: '/sup', db, need, run, log });
  const mayPrice = (req) => { if (!agentMay(db, req.me.id, 'shop_price')) throw new StockError("Narxni o'zgartirishga ruxsatingiz yo'q"); };
  // the agent app never gets the range
  app.get('/my/shops/:id/prices', need('sales.agent'), async (req, reply) => run(reply, () => hideRange(shopPriceList(db, myShop(req)))));
  app.put('/my/shops/:id/prices', need('sales.agent'), async (req, reply) => run(reply, () => { mayPrice(req); return hideRange(savePrices(req, myShop(req), { hide: true })); }));
  // the agent's own standard price: for themself and their shops with no price of their own
  const saveStd = (req, id, opts) => {
    const r = saveAgentStd(db, id, req.body ?? {}, req.actor, opts);
    log(req, 'agent.std_prices', { id, items: req.body?.items?.length ?? 0 });
    return r;
  };
  app.get('/my/prices', need('sales.agent'), async (req, reply) => run(reply, () => hideRange(agentStdList(db, req.me.id))));
  app.put('/my/prices', need('sales.agent'), async (req, reply) => run(reply, () => { mayPrice(req); return hideRange(saveStd(req, req.me.id, { hide: true })); }));
  app.get('/shops/:id/prices', need(...VIEW), async (req, reply) => run(reply, () => shopPriceList(db, Number(req.params.id))));
  // ---------------------------------------------------------------- per-agent rules
  app.get('/agent-settings', need(...VIEW), async () => listAgents(db).map((a) => ({ id: a.id, name: a.name, ...agentSettings(db, a.id) })));
  app.get('/agent-rules', need(...VIEW), async () => Object.entries(AGENT_RULES).map(([key, r]) => ({ key, label: r.label, def: !!r.def })));
  app.put('/agent-settings/:id', need('sales.manage'), async (req, reply) => run(reply, () => {
    const r = saveAgentSettings(db, Number(req.params.id), req.body ?? {}, req.actor);
    log(req, 'agent.settings', { id: Number(req.params.id), ...r });
    return r;
  }));
  // ---------------------------------------------------------------- Kontragentlar
  const CPV = [...VIEW, 'staff.manage', 'stock.costs', 'sales.pos'];
  app.get('/counterparties', need(...CPV), async (req) => listCounterparties(db, { q: req.query.q, role: req.query.role, all: req.query.all === '1' }));
  app.get('/counterparties/:key', need(...CPV), async (req, reply) => counterpartyCard(db, req.params.key) ?? reply.code(404).send({ error: 'Topilmadi' }));
  app.get('/counterparties/:key/statement', need(...CPV), async (req, reply) => counterpartyStatement(db, req.params.key) ?? reply.code(404).send({ error: 'Topilmadi' }));
  app.get('/counterparties/:key/profile', need(...CPV), async (req, reply) => counterpartyProfile(db, req.params.key, { from: req.query.from || null, to: req.query.to || null }) ?? reply.code(404).send({ error: 'Topilmadi' }));
  const CPM = ['sales.manage', 'staff.manage', 'suppliers.create', 'suppliers.edit'];
  app.post('/counterparties', need(...CPM), async (req, reply) => run(reply, () => {
    const key = createCounterparty(db, req.body ?? {}, req.actor);
    log(req, 'counterparty.create', { key, name: req.body?.name, roles: req.body?.roles });
    return counterpartyCard(db, key);
  }));
  app.put('/counterparties/:key', need(...CPM), async (req, reply) => run(reply, () => {
    const key = updateCounterparty(db, req.params.key, req.body ?? {});
    log(req, 'counterparty.update', { key, name: req.body?.name });
    return counterpartyCard(db, key);
  }));
  app.post('/counterparties/:key/roles', need(...CPM), async (req, reply) => run(reply, () => {
    addRole(db, req.params.key, String(req.body?.role), req.actor);
    log(req, 'counterparty.role', { key: req.params.key, role: req.body?.role });
    return counterpartyCard(db, req.params.key);
  }));
  // Birlashtirish: two cards of one person (the look first, then the act, after a safety copy)
  app.get('/counterparties/:key/merge', need('staff.manage'), async (req, reply) => run(reply, () => mergePreview(db, req.params.key, req.query.with)));
  app.post('/counterparties/:key/merge', need('staff.manage'), async (req, reply) => run(reply, () => {
    const p = mergePreview(db, req.params.key, req.body?.with);
    saveSafety(db, `Kontragentlarni birlashtirishdan oldin: ${p.keep.name} + ${p.drop.name}`, req.actor);
    const c = mergeCounterparties(db, req.params.key, req.body?.with, { name: req.body?.name, usePricesOf: req.body?.usePricesOf });
    log(req, 'counterparty.merge', { key: c.key, name: c.name, from: p.drop.name, keep: p.keep.name, balances: [p.keep.balance, p.drop.balance], balance: c.balance });
    return c;
  }));
  // the picker in "new household / customer / ...": existing counterparties (without that role yet)
  app.get('/counterparty-pick', need(), async (req) => listCounterparties(db, { q: req.query.q, all: false })
    .filter((c) => !req.query.role || !c.roles.includes(String(req.query.role))).slice(0, 50)
    .map((c) => ({ id: c.id, name: c.name, phone: c.phone, address: c.address, lat: c.lat, lng: c.lng, roles: c.roles })));
  // ---------------------------------------------------------------- regions
  app.get('/regions', need(...VIEW), async (req) => listRegions(db, { all: req.query.all === '1' }));
  app.post('/regions', need('sales.manage'), async (req, reply) => run(reply, () => ({ id: saveRegion(db, null, req.body ?? {}) })));
  app.put('/regions/:id', need('sales.manage'), async (req, reply) => run(reply, () => ({ id: saveRegion(db, Number(req.params.id), req.body ?? {}) })));
  app.post('/regions/:id/move', need('sales.manage'), async (req, reply) => run(reply, () => { moveRegion(db, Number(req.params.id), req.body?.dir); return { ok: true }; }));
  app.delete('/regions/:id', need('sales.manage'), async (req, reply) => run(reply, () => { deleteRegion(db, Number(req.params.id)); return { ok: true }; }));
}
