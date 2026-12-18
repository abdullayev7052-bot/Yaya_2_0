import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss, putPrice } from './helpers.js';

// A semi product (quyma) may lie in any warehouse (no standard warehouse since 2026-12-09): the till
// shows it once some warehouse holds it; what lies in the separator's raw warehouse stays there.
test('semi product: in any warehouse; the till shows it once a warehouse holds it; stock elsewhere stays', async () => {
  const { app } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const raw = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Xomashyo', kind: 'raw' }), 'raw wh')).id;
  const semi = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Yarim tayyor ombori' }), 'semi wh')).id;
  const tvorog = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Mayizli tvorog KG', kind: 'semi', unit: 'kg', forSale: true }), 'p')).id;
  const cream = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Toza qaymoq', kind: 'semi', unit: 'kg' }), 'p2')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: raw }, lines: [{ productId: cream, qty: 10, unitCost: 1000 }] }), 'cream at raw');
  await ok(putPrice(app, b, tvorog, 'r', 30000), 'price');
  const inTill = async () => (await ok(call(app, 'GET', '/api/erp/sales/pos/products', b), 'pos')).some((p) => p.id === tvorog);
  assert.equal(await inTill(), false, 'in no warehouse → hidden');
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: semi }, lines: [{ productId: tvorog, qty: 5, unitCost: 25000 }] }), 'tvorog in');
  assert.equal(await inTill(), true, 'a warehouse holds it → it shows');
  const st = (await ok(call(app, 'GET', `/api/erp/stock?productId=${cream}`, b), 'stock')).rows;
  assert.deepEqual(st.map((r) => [r.holder.warehouseId, r.qty]), [[raw, 10]], 'cream stays in the raw warehouse');
});
