// /api/erp/sales/sup: what the supervisor's part of the Yaya Agent app asks. Everything needs
// "sales.supervisor"; what changes something or shows sums and prices also its own right.
import { StockError } from '../erp/stock.js';
import { shopStatement } from '../erp/salesReports.js';
import { agentInvRequest, cancelInvRequest, supInv } from '../erp/shopinv.js';
import { listShopLog } from '../erp/shoplog.js';
import { sellable } from '../erp/sales.js';
import { addTask, cancelTask, listTasks, taskOf, taskTemplates } from '../erp/suptasks.js';
import { agentPushList, fcmState, pushChannel, pushChannels, pushSound } from '../erp/push.js';
import {
  supActions, supAgent, supAgents, supDash, supData, supGoods, supHome, supOrder, supOrders, supPays, supPrices, supProblem, supRoute, supSaveOrder, supSaveShop, supShop, supShops, supStatement, supTimeline,
} from '../erp/supervisor.js';
import { salesSettings } from '../erp/sales.js';

export default async function supRoutes(app, { db, need, run, log }) {
  const me = need('sales.supervisor');
  const has = (req, k) => req.me.perms.has(k);
  const may = (req, k, text) => { if (!has(req, k)) throw new StockError(text); };
  const get = (path, fn) => app.get(path, me, async (req, reply) => run(reply, () => fn(req)));
  const id = (req) => Number(req.params.id);

  get('/home', () => supHome(db));
  get('/problem/:key', (req) => supProblem(db, req.params.key));
  get('/agents', () => supAgents(db));
  get('/agents/:id', (req) => supAgent(db, id(req), req.query));
  get('/agents/:id/route', (req) => supRoute(db, id(req), req.query.day));
  get('/agents/:id/timeline', (req) => supTimeline(db, id(req), req.query.day));
  get('/agents/:id/goods', (req) => supGoods(db, id(req), req.query));
  get('/agents/:id/pays', (req) => supPays(db, id(req), req.query));
  get('/agents/:id/statement', (req) => supStatement(db, id(req), req.query, has(req, 'sup.sums')));
  get('/actions', (req) => supActions(db, req.query));
  get('/orders', (req) => supOrders(db, req.query));
  get('/orders/:id', (req) => supOrder(db, id(req)));
  get('/shops', (req) => supShops(db, req.query));
  get('/shops/:id', (req) => supShop(db, id(req)));
  get('/shops/:id/statement', (req) => { const s = shopStatement(db, id(req), req.query); if (!s) throw new StockError("Do'kon topilmadi"); return s; });
  get('/shops/:id/prices', (req) => { may(req, 'sup.prices', "Do'kon narxlarini ko'rishga ruxsatingiz yo'q"); return supPrices(db, id(req)); });
  get('/shops/:id/inv', (req) => supInv(db, req.me.id, id(req)));
  get('/data', () => supData(db));
  get('/dash', (req) => supDash(db, req.query));
  get('/log', (req) => listShopLog(db, { ...req.query, userId: req.me.id, role: 'supervisor' }));
  get('/tasks', (req) => listTasks(db, { agentId: req.query.agentId, state: req.query.state }));
  get('/tasks/:id', (req) => taskOf(db, id(req)) ?? (() => { throw new StockError('Vazifa topilmadi'); })());
  get('/task-templates', () => ({ rows: taskTemplates(db) }));
  // the bell: read, clear, the token and the sounds are the same /my/push/* as the agents'
  get('/push', (req) => ({ push: { items: agentPushList(db, req.me.id, req.user?.did), sound: pushSound(db)?.v ?? null, channel: pushChannel(db), channels: pushChannels(db), fcm: fcmState().on } }));
  // what can be ordered (for "Buyurtma yozish")
  get('/order-options', (req) => { may(req, 'sup.order', "Buyurtma yozishga ruxsatingiz yo'q"); return { days: salesSettings(db).next_order_days, products: sellable(db).map((p) => ({ id: p.id, name: p.name, unit: p.unit, box: p.box, photo: p.photo ?? null })) }; });

  const save = (method, path, fn) => app[method](path, me, async (req, reply) => run(reply, () => fn(req)));
  save('post', '/shops', (req) => {
    may(req, 'sup.shop_add', "Yangi do'kon ochishga ruxsatingiz yo'q");
    const sid = supSaveShop(db, req.me, null, req.body);
    log(req, 'shop.create', { id: sid, name: req.body?.name, supervisor: true });
    return supShop(db, sid);
  });
  save('patch', '/shops/:id', (req) => {
    may(req, 'sup.shop_edit', "Do'kon ma'lumotini o'zgartirishga ruxsatingiz yo'q");
    supSaveShop(db, req.me, id(req), req.body);
    log(req, 'shop.update', { id: id(req), ...req.body, ...(req.body?.photo === undefined ? {} : { photo: !!req.body.photo }), supervisor: true });
    return supShop(db, id(req));
  });
  // Inventar: a request to the leader, as the agents' (sales.js /my/inv)
  save('post', '/shops/:id/inv', (req) => {
    may(req, 'sup.shop_edit', "Do'kon ma'lumotini o'zgartirishga ruxsatingiz yo'q");
    const r = agentInvRequest(db, req.me.id, { ...req.body, shopId: id(req) }, { any: true });
    log(req, 'inv.request', { id: r.id, shop: r.shop, kind: r.kind, type: r.type, supervisor: true });
    return supInv(db, req.me.id, id(req));
  });
  save('post', '/inv/:id/cancel', (req) => supInv(db, req.me.id, cancelInvRequest(db, req.me.id, id(req)).customer_id));
  save('post', '/tasks', (req) => {
    may(req, 'sup.task', "Vazifa berishga ruxsatingiz yo'q");
    const t = addTask(db, req.body, req.me);
    log(req, 'task.create', { id: t.id, agent: t.agent, shop: t.shop, text: t.text, due: t.due });
    return t;
  });
  save('post', '/tasks/:id/cancel', (req) => {
    may(req, 'sup.task', "Vazifani bekor qilishga ruxsatingiz yo'q");
    const t = cancelTask(db, id(req), req.me);
    log(req, 'task.cancel', { id: t.id, text: t.text });
    return t;
  });
  save('post', '/orders', (req) => {
    may(req, 'sup.order', "Buyurtma yozishga ruxsatingiz yo'q");
    const o = supSaveOrder(db, req.me, req.actor, req.body);
    log(req, 'order.save', { id: o.id, number: o.number, shop: o.shop, day: o.day, supervisor: true });
    return o;
  });
}
