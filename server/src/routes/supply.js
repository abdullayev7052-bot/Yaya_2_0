// Ta'minot API (supply), under /api/erp/supply: purchases from suppliers, returns to
// suppliers, the suppliers themselves (with their balance and statement), and
// paying a supplier. Costs are the purchase prices (FIFO lots) — staff without
// stock.costs never come here (supply.view is an office permission).
import { audit } from '../db/index.js';
import { makeGuard } from '../auth.js';
import { StockError } from '../erp/stock.js';
import { createVendorPayment, saveVendor, statementOf, vendorBalance } from '../erp/finance.js';
import {
  cancelSupplyDoc, createSupplyPurchase, createVendorReturn, deleteSupplier, lastPrices, listSupplyDocs, listSuppliers, purchaseDetail, supplyProducts, supplyWarehouses,
} from '../erp/supply.js';

export default async function supplyRoutes(app, { db }) {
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
  const VIEW = ['supply.view', 'supply.manage', 'finance.vendors'];
  const MANAGE = ['supply.manage', 'finance.vendors'];
  const by = (req) => ({ actor: req.actor, userId: req.me.id });

  // what the forms need: products (with stock and last price), cashboxes (with money), methods
  app.get('/meta', need(...VIEW), async (req) => ({
    products: supplyProducts(db, req.query.vendorId ? Number(req.query.vendorId) : null, Number(req.query.warehouseId) || null),
    warehouses: supplyWarehouses(db),
    cashboxes: db.prepare("SELECT id, name, kind FROM cashboxes WHERE active = 1 ORDER BY is_main DESC, CASE kind WHEN 'seh' THEN 1 WHEN 'agent' THEN 3 ELSE 2 END, name").all()
      .map((c) => ({ ...c, balance: Math.round(db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ?').get(c.id).a * 100) / 100 })),
    methods: db.prepare('SELECT id, name FROM payment_methods WHERE active = 1 ORDER BY sort, id').all(),
    vendors: listSuppliers(db).map((v) => ({ id: v.id, name: v.name, phone: v.phone, balance: v.balance })),
  }));
  app.get('/last-prices/:vendorId', need(...VIEW), async (req) => lastPrices(db, Number(req.params.vendorId)));

  // ---------------------------------------------------------------- purchases and returns
  const list = (type) => async (req) => listSupplyDocs(db, { type, from: req.query.from, to: req.query.to, vendorId: req.query.vendorId, status: req.query.status, q: req.query.q });
  app.get('/purchases', need(...VIEW), list('purchase'));
  app.get('/returns', need(...VIEW), list('vendor_return'));
  app.get('/docs/:id', need(...VIEW), async (req, reply) => purchaseDetail(db, Number(req.params.id)) ?? reply.code(404).send({ error: 'Topilmadi' }));
  app.post('/purchases', need(...MANAGE), async (req, reply) => run(reply, () => {
    const d = createSupplyPurchase(db, req.body ?? {}, by(req));
    log(req, 'supply.purchase', { id: d.id, label: d.label, vendor: d.vendor, total: d.total, paid: d.paid });
    return d;
  }));
  app.post('/returns', need(...MANAGE), async (req, reply) => run(reply, () => {
    const d = createVendorReturn(db, req.body ?? {}, by(req));
    log(req, 'supply.return', { id: d.id, label: d.label, vendor: d.vendor, total: d.total });
    return d;
  }));
  app.post('/docs/:id/cancel', need(...MANAGE), async (req, reply) => run(reply, () => {
    const d = cancelSupplyDoc(db, Number(req.params.id), req.body?.reason, req.actor);
    log(req, 'supply.cancel', { id: d.id, label: d.label, reason: req.body?.reason });
    return d;
  }));

  // ---------------------------------------------------------------- suppliers
  app.get('/vendors', need(...VIEW), async (req) => listSuppliers(db, { all: req.query.all === '1', q: req.query.q }));
  app.get('/vendors/:id', need(...VIEW), async (req, reply) => {
    const v = db.prepare('SELECT * FROM vendors WHERE id = ?').get(Number(req.params.id));
    if (!v) return reply.code(404).send({ error: 'Topilmadi' });
    const docs = db.prepare("SELECT id FROM docs WHERE vendor_id = ? AND type IN ('purchase','vendor_return','vendor_pay') ORDER BY doc_date DESC, id DESC LIMIT 200").all(v.id).map((r) => purchaseDetail(db, r.id));
    return { ...v, ...statementOf(db, 'vendor', v.id), docs };
  });
  app.post('/vendors', need(...MANAGE), async (req, reply) => run(reply, () => {
    const id = saveVendor(db, null, req.body ?? {});
    log(req, 'supply.vendor_create', { id, name: req.body?.name });
    return { id };
  }));
  app.put('/vendors/:id', need(...MANAGE), async (req, reply) => run(reply, () => {
    saveVendor(db, Number(req.params.id), req.body ?? {});
    log(req, 'supply.vendor_update', { id: Number(req.params.id), name: req.body?.name });
    return { ok: true };
  }));
  app.delete('/vendors/:id', need(...MANAGE), async (req, reply) => run(reply, () => {
    deleteSupplier(db, Number(req.params.id));
    log(req, 'supply.vendor_delete', { id: Number(req.params.id) });
    return { ok: true };
  }));
  // pay a supplier (lowers what we owe)
  app.post('/vendors/:id/pay', need(...MANAGE), async (req, reply) => run(reply, () => {
    const d = createVendorPayment(db, { ...(req.body ?? {}), vendorId: Number(req.params.id) }, by(req));
    log(req, 'supply.vendor_pay', { id: d.id, vendorId: Number(req.params.id), amount: req.body?.amount });
    return { id: d.id, balance: vendorBalance(db, Number(req.params.id)) };
  }));
}
