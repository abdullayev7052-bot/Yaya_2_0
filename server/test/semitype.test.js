import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss, putPrice } from './helpers.js';

// "Yarim tayyor" in Ombor turlari: a semi product gets a warehouse — it shows in the till with no stock
// and opening stock goes there; what already lies elsewhere (the separator's raw warehouse) is not swept.
test('semi kind can have a warehouse type; till shows it; stock elsewhere stays', async () => {
  const { app } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const raw = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Xomashyo', kind: 'raw' }), 'raw wh')).id;
  const kinds = (await ok(call(app, 'GET', '/api/erp/warehouse-types', b), 'types')).kinds;
  assert.ok('semi' in kinds, 'Yarim tayyor is offered');
  const tvorog = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Mayizli tvorog KG', kind: 'semi', unit: 'kg' }), 'p')).id;
  const cream = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Toza qaymoq', kind: 'semi', unit: 'kg' }), 'p2')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: raw }, lines: [{ productId: cream, qty: 10, unitCost: 1000 }] }), 'cream at raw');
  await ok(putPrice(app, b, tvorog, 'r', 30000), 'price');
  const inTill = async () => (await ok(call(app, 'GET', '/api/erp/sales/pos/products', b), 'pos')).some((p) => p.id === tvorog);
  assert.equal(await inTill(), false, 'no warehouse, no stock → hidden');
  const t = await ok(call(app, 'POST', '/api/erp/warehouse-types', b, { name: 'Yarim tayyor ombori', productKinds: ['semi'], warehouseId: 'new' }), 'type');
  assert.equal(t.moved, 0, 'nothing swept');
  assert.ok(t.type.warehouse_id, 'own warehouse made');
  assert.equal(await inTill(), true, 'with a warehouse it shows');
  const st = (await ok(call(app, 'GET', `/api/erp/stock?productId=${cream}`, b), 'stock')).rows;
  assert.deepEqual(st.map((r) => [r.holder.warehouseId, r.qty]), [[raw, 10]], 'cream stays in the raw warehouse');
});
