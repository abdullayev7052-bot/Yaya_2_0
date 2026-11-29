// Sales API (Yaya 2.0, stage 11), under /api/erp/sales: shops and their types,
// vehicles, agents, selling prices and the sales settings (part 11.1).
import { audit } from '../db/index.js';
import { makeGuard } from '../auth.js';
import { StockError } from '../erp/stock.js';
import {
  SALES_SETTINGS, assignShops, deleteShop, deleteShopType, importPrices, importShops, listAgents, listShopTypes, listShops, listVehicles, priceGrid,
  pricesXlsx, salesOverview, salesSettings, saveSalesSettings, saveShop, saveShopType, saveVehicle, sellable, setPrice, setVehicleAgent, shopBalance, shopRegions, shopsXlsx,
} from '../erp/sales.js';
import { agentBoard, cancelOrder, listOrders, orderDetail, orderTotals, saveOrder } from '../erp/orders.js';

export default async function salesRoutes(app, { db }) {
  // need(a, b, ...): signed in and holding ANY of the listed permissions.
  const signedIn = makeGuard(app, db);
  const need = (...perms) => ({
    preHandler: [signedIn().preHandler, async (req, reply) => {
      if (perms.length && !perms.some((p) => req.me.perms.has(p))) return reply.code(403).send({ error: "Bu amal uchun ruxsatingiz yo'q" });
    }],
  });
  const bad = (reply, msg, details) => reply.code(400).send({ error: msg, details });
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
  app.get('/shops', need(...VIEW), async (req) => ({
    shops: listShops(db, { q: req.query.q, agentId: req.query.agentId, typeId: req.query.typeId, region: req.query.region, all: req.query.all === '1' }),
    regions: shopRegions(db),
  }));
  app.get('/shops/:id', need(...VIEW), async (req, reply) => {
    const s = listShops(db, { all: true }).find((x) => x.id === Number(req.params.id));
    return s ? { ...s, balance: shopBalance(db, s.id) } : reply.code(404).send({ error: 'Topilmadi' });
  });
  app.post('/shops', need('sales.manage'), async (req, reply) => run(reply, () => {
    const id = saveShop(db, null, req.body ?? {});
    log(req, 'shop.create', { id, name: req.body?.name });
    return { id };
  }));
  app.patch('/shops/:id', need('sales.manage'), async (req, reply) => run(reply, () => {
    saveShop(db, Number(req.params.id), req.body ?? {});
    log(req, 'shop.update', { id: Number(req.params.id), ...req.body });
    return { ok: true };
  }));
  app.delete('/shops/:id', need('sales.manage'), async (req, reply) => run(reply, () => {
    deleteShop(db, Number(req.params.id));
    log(req, 'shop.delete', { id: Number(req.params.id) });
    return { ok: true };
  }));
  app.post('/shops/assign', need('sales.manage'), async (req, reply) => run(reply, () => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Boolean) : [];
    if (!ids.length) throw new StockError("Do'kon tanlanmagan");
    const n = assignShops(db, ids, req.body?.agentId ? Number(req.body.agentId) : null);
    log(req, 'shop.assign', { ids, agentId: req.body?.agentId ?? null });
    return { n };
  }));
  app.get('/shops-export.xlsx', need(...VIEW), async (req, reply) => xlsx(reply, 'yaya_dokonlar.xlsx', await shopsXlsx(db)));
  app.get('/shops-template.xlsx', need('sales.manage'), async (req, reply) => xlsx(reply, 'yaya_dokonlar_shablon.xlsx', await shopsXlsx(db, { empty: true })));
  app.post('/shops-import', { ...need('sales.manage'), bodyLimit: 12 * 1024 * 1024 }, async (req, reply) => runAsync(reply, async () => {
    const r = await importShops(db, fileOf(req), { dryRun: req.body?.dryRun !== false });
    if (!r.dryRun) log(req, 'shop.import', r.summary);
    return r;
  }));

  // ---------------------------------------------------------------- agents and vehicles
  app.get('/agents', need(...VIEW), async () => listAgents(db));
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
  const by = (req) => ({ id: req.me.id, name: req.actor, manager: req.me.perms.has('sales.manage') });
  app.get('/orders', need(...VIEW), async (req) => listOrders(db, { from: req.query.from, to: req.query.to, agentId: req.query.agentId, customerId: req.query.customerId, status: req.query.status, q: req.query.q }));
  app.get('/orders/totals', need(...VIEW), async (req) => orderTotals(db, { from: req.query.from, to: req.query.to || req.query.from, agentId: req.query.agentId }));
  app.get('/orders/:id', need(...VIEW, 'sales.agent'), async (req, reply) => {
    const o = orderDetail(db, Number(req.params.id));
    if (!o) return reply.code(404).send({ error: 'Topilmadi' });
    if (!req.me.perms.has('sales.view') && !req.me.perms.has('sales.manage') && o.agent_id !== req.me.id) return reply.code(403).send({ error: "Ruxsat yo'q" });
    return o;
  });
  // create or replace (by uuid, or the same shop and date); agents and managers
  app.put('/orders', need('sales.agent', 'sales.manage'), async (req, reply) => run(reply, () => {
    const o = saveOrder(db, req.body ?? {}, by(req));
    log(req, 'order.save', { id: o.id, number: o.number, shop: o.shop, day: o.delivery_date, total: o.total });
    return o;
  }));
  app.post('/orders/:id/cancel', need('sales.agent', 'sales.manage'), async (req, reply) => run(reply, () => {
    const o = cancelOrder(db, Number(req.params.id), req.body?.reason, by(req));
    log(req, 'order.cancel', { id: o.id, number: o.number, shop: o.shop, day: o.delivery_date });
    return o;
  }));
  // the agent's phone: my shops, their orders, what can be ordered
  app.get('/my', need('sales.agent'), async (req) => agentBoard(db, req.me.id));

  // ---------------------------------------------------------------- prices
  app.get('/prices', need(...VIEW), async () => priceGrid(db));
  app.get('/sellable', need(...VIEW), async () => sellable(db));
  app.put('/prices', need('sales.prices'), async (req, reply) => run(reply, () => {
    const b = req.body ?? {};
    const price = setPrice(db, Number(b.productId), String(b.scope ?? ''), b.price, req.actor);
    log(req, 'price.set', { productId: Number(b.productId), scope: b.scope, price });
    return { price };
  }));
  app.get('/prices.xlsx', need(...VIEW), async (req, reply) => xlsx(reply, 'yaya_narxlar.xlsx', await pricesXlsx(db)));
  app.post('/prices-import', { ...need('sales.prices'), bodyLimit: 12 * 1024 * 1024 }, async (req, reply) => runAsync(reply, async () => {
    const r = await importPrices(db, fileOf(req), { dryRun: req.body?.dryRun !== false, actor: req.actor });
    if (!r.dryRun) log(req, 'price.import', r.summary);
    return r;
  }));
}
