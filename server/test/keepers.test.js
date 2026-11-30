import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, login, boss } from './helpers.js';
import { roleIdByCode, ensureDeviceSlots } from '../src/db/index.js';

// Mas'ul shaxs turlari: full keepers see and do everything; partial keepers only the
// ticked actions, never the balance, only their own documents; "yetarli emas" without numbers.
test('full and partial keepers of a warehouse', async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const add = (login1, code, name) => {
    const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)').run(login1, name, bcrypt.hashSync('pass1234', 4), roleIdByCode(db, code)).lastInsertRowid);
    ensureDeviceSlots(db, id);
    return id;
  };
  const full = add('full', 'storekeeper', 'Bosh omborchi');
  const part = add('part', 'storekeeper', 'Yordamchi');
  const wh = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Idish ombori', kind: 'pack',
    keepers: [full, { userId: part, kind: 'partial', actions: ['transfer_out', 'nonsense'] }] }), 'wh')).id;
  const other = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Boshqa', kind: 'general', keepers: [full] }), 'other')).id;
  const jar = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Idish', kind: 'pack', unit: 'dona' }), 'jar')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: wh }, lines: [{ productId: jar, qty: 100, unitCost: 800 }] }), 'opening');
  const keepers = await ok(call(app, 'GET', `/api/erp/warehouses/${wh}/keepers`, b), 'keepers');
  assert.deepEqual(keepers.map((k) => [k.name, k.kind, k.actions]), [['Bosh omborchi', 'full', []], ['Yordamchi', 'partial', ['transfer_out']]]);
  const F = await login(app, 'full', 'pass1234'); const P = await login(app, 'part', 'pass1234');
  // seeing: the full keeper sees the stock, the partial one does not
  assert.equal((await ok(call(app, 'GET', `/api/erp/stock?warehouseId=${wh}`, F), 'full stock')).rows[0].qty, 100);
  assert.equal((await call(app, 'GET', `/api/erp/stock?warehouseId=${wh}`, P)).status, 403);
  const mineP = await ok(call(app, 'GET', '/api/erp/stock/mine', P), 'mine');
  assert.equal(mineP.warehouses.length, 0);
  assert.deepEqual(mineP.partial.map((x) => [x.name, x.actions]), [['Idish ombori', ['transfer_out']]]);
  // acting: the partial keeper may hand out (ticked) but not write off or count
  const t = await ok(call(app, 'POST', '/api/erp/docs', P, { type: 'transfer', from: { warehouseId: wh }, to: { warehouseId: other }, lines: [{ productId: jar, qty: 10 }] }), 'transfer');
  assert.equal(t.status, 'sent');
  const reason = db.prepare("SELECT id FROM stock_reasons WHERE section = 'warehouse' LIMIT 1").get().id;
  assert.equal((await call(app, 'POST', '/api/erp/docs', P, { type: 'writeoff', from: { warehouseId: wh }, reasonId: reason, lines: [{ productId: jar, qty: 1 }] })).status, 403);
  assert.equal((await call(app, 'POST', '/api/erp/docs', P, { type: 'inventory', to: { warehouseId: wh }, lines: [{ productId: jar, qty: 1 }] })).status, 403);
  // the partial keeper sees only their own documents
  const docsP = await ok(call(app, 'GET', '/api/erp/docs', P), 'docs');
  assert.deepEqual(docsP.map((d) => d.id), [t.id]);
  // more than there is: "omborda yetarli emas" without the numbers
  await ok(call(app, 'POST', `/api/erp/docs/${t.id}/accept`, F, {}), 'accept');
  db.prepare('UPDATE warehouses SET allow_negative = 0 WHERE id = ?').run(wh);
  const t2 = await ok(call(app, 'POST', '/api/erp/docs', P, { type: 'transfer', from: { warehouseId: wh }, to: { warehouseId: other }, lines: [{ productId: jar, qty: 500 }] }), 't2');
  const acc = await call(app, 'POST', `/api/erp/docs/${t2.id}/accept`, F, {});
  assert.equal(acc.status, 400);
  assert.match(acc.body.error, /bor: 90/, 'the full keeper sees the numbers');
  // receiving: a partial keeper without "transfer_in" cannot accept, and does not get it in the inbox
  const t3 = await ok(call(app, 'POST', '/api/erp/docs', F, { type: 'transfer', from: { warehouseId: other }, to: { warehouseId: wh }, lines: [{ productId: jar, qty: 5 }] }), 't3');
  assert.equal((await ok(call(app, 'GET', '/api/erp/inbox', P), 'inbox')).length, 0);
  assert.equal((await call(app, 'POST', `/api/erp/docs/${t3.id}/accept`, P, {})).status, 403);
  // tick "transfer_in": now they may
  await ok(call(app, 'PATCH', `/api/erp/warehouses/${wh}`, b, { keepers: [full, { userId: part, kind: 'partial', actions: ['transfer_out', 'transfer_in'] }] }), 'keepers 2');
  assert.equal((await ok(call(app, 'GET', '/api/erp/inbox', P), 'inbox2')).length, 1);
  await ok(call(app, 'POST', `/api/erp/docs/${t3.id}/accept`, P, {}), 'accept by partial');
  // the action catalogue for the editor
  const cat = await ok(call(app, 'GET', '/api/erp/keeper-actions', b), 'catalogue');
  assert.ok(cat.actions.warehouse.out.some(([k]) => k === 'transfer_out'));
  assert.ok(cat.actions.cashbox.in.some(([k]) => k === 'sale_in'));
});

test('a partial keeper gets "omborda yetarli emas" without numbers', async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)').run('part', 'P', bcrypt.hashSync('pass1234', 4), roleIdByCode(db, 'storekeeper')).lastInsertRowid);
  ensureDeviceSlots(db, id);
  const wh = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Idish', kind: 'pack', keepers: [{ userId: id, kind: 'partial', actions: ['writeoff'] }] }), 'wh')).id;
  db.prepare('UPDATE warehouses SET allow_negative = 0 WHERE id = ?').run(wh);
  const jar = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Idish 400', kind: 'pack', unit: 'dona' }), 'jar')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: wh }, lines: [{ productId: jar, qty: 3, unitCost: 800 }] }), 'opening');
  const P = await login(app, 'part', 'pass1234');
  const reason = db.prepare("SELECT id FROM stock_reasons WHERE section = 'warehouse' AND charge = 'company' LIMIT 1").get().id;
  const r = await call(app, 'POST', '/api/erp/docs', P, { type: 'writeoff', from: { warehouseId: wh }, reasonId: reason, lines: [{ productId: jar, qty: 10 }] });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'Idish 400: omborda yetarli emas');
  assert.equal(r.body.details, undefined);
});

test('a partial keeper has three rights: Kirim, Chiqim, Qoldiq', async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.ok(r.status === 200, `${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const id = Number(db.prepare('INSERT INTO users (login, name, password_hash, role_id) VALUES (?, ?, ?, ?)').run('part', 'Yordamchi', bcrypt.hashSync('pass1234', 4), roleIdByCode(db, 'storekeeper')).lastInsertRowid);
  ensureDeviceSlots(db, id);
  const wh = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Idish ombori', kind: 'pack', keepers: [{ userId: id, kind: 'partial', actions: ['out'] }] }), 'wh')).id;
  const other = (await ok(call(app, 'POST', '/api/erp/warehouses', b, { name: 'Boshqa', kind: 'general' }), 'other')).id;
  const jar = (await ok(call(app, 'POST', '/api/erp/products', b, { name: 'Idish', kind: 'pack', unit: 'dona' }), 'jar')).id;
  await ok(call(app, 'POST', '/api/erp/docs', b, { type: 'opening', to: { warehouseId: wh }, lines: [{ productId: jar, qty: 100, unitCost: 800 }] }), 'opening');
  const P = await login(app, 'part', 'pass1234');
  const reason = db.prepare("SELECT id FROM stock_reasons WHERE section = 'warehouse' LIMIT 1").get().id;
  // Chiqim: hand out and write off; no balance
  await ok(call(app, 'POST', '/api/erp/docs', P, { type: 'transfer', from: { warehouseId: wh }, to: { warehouseId: other }, lines: [{ productId: jar, qty: 5 }] }), 'transfer');
  await ok(call(app, 'POST', '/api/erp/docs', P, { type: 'writeoff', from: { warehouseId: wh }, reasonId: reason, lines: [{ productId: jar, qty: 1 }] }), 'writeoff');
  assert.equal((await call(app, 'GET', `/api/erp/stock?warehouseId=${wh}`, P)).status, 403);
  const mine = await ok(call(app, 'GET', '/api/erp/stock/mine', P), 'mine');
  assert.deepEqual(mine.partial[0].groups, ['out']);
  // + Qoldiq: the balance shows
  await ok(call(app, 'PATCH', `/api/erp/warehouses/${wh}`, b, { keepers: [{ userId: id, kind: 'partial', actions: ['out', 'balance'] }] }), 'keepers');
  assert.equal((await ok(call(app, 'GET', `/api/erp/stock?warehouseId=${wh}`, P), 'stock')).rows[0].qty, 99, 'the transfer waits to be accepted; 1 written off');
  assert.equal((await ok(call(app, 'GET', '/api/erp/stock/mine', P), 'mine 2')).warehouses.length, 1);
});
