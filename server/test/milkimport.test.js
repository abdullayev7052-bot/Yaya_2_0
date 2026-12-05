import { test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { setup, call, boss, login } from './helpers.js';
import { encrypt, snapshot } from '../src/backup.js';
import { supplierBalance } from '../src/ledger.js';

const API = '/api/admin/data/milk-import';
const addUser = (db, login1, pass, name) => Number(db.prepare("INSERT INTO users (login, name, password_hash, permissions) VALUES (?, ?, ?, '[]')")
  .run(login1, name, bcrypt.hashSync(pass, 4)).lastInsertRowid);

// "Yaya 1.0": households, a collector 2.0 does not know, one 2.0 also has (another id), shifts, payments
function oldYaya() {
  const { db, ids } = setup();
  addUser(db, 'filler', 'x', 'Filler');
  const gulya = addUser(db, 'gulya', 'gulya123', 'Gulya');
  const vali = addUser(db, 'vali', 'vali1234', 'Vali');
  db.exec(`
    INSERT INTO suppliers (id, name, phone, opening_balance) VALUES (7, 'Yangi xonadon', '977777777', -5000);
    INSERT INTO supplier_products (supplier_id, product_id, price, is_default) VALUES (7, 2, 3500, 1);
    INSERT INTO employee_suppliers (employee_id, supplier_id) VALUES (${vali}, 7), (${gulya}, 1);
    INSERT INTO shifts (id, client_uuid, number, employee_id, opened_at, closed_at, status, accepted_at) VALUES
      (1, 's-ali', 1, ${ids.ali}, '2026-12-01T05:00:00Z', '2026-12-01T09:00:00Z', 'accepted', '2026-12-01T10:00:00Z'),
      (2, 's-vali', 2, ${vali}, '2026-12-02T05:00:00Z', '2026-12-02T09:00:00Z', 'closed', NULL),
      (3, 's-gulya', 3, ${gulya}, '2026-12-03T05:00:00Z', NULL, 'open', NULL);
    INSERT INTO collections (client_uuid, shift_uuid, employee_id, supplier_id, product_id, quantity, price, collected_at) VALUES
      ('c1', 's-ali', ${ids.ali}, 1, 1, 10, 5000, '2026-12-01T06:00:00Z'),
      ('c2', 's-ali', ${ids.ali}, 2, 1, 4, 6000, '2026-12-01T06:30:00Z'),
      ('c3', 's-vali', ${vali}, 7, 2, 20, NULL, '2026-12-02T06:00:00Z'),
      ('c4', 's-gulya', ${gulya}, 1, 2, 3, NULL, '2026-12-03T06:00:00Z');
    INSERT INTO payments (client_uuid, supplier_id, amount, paid_at, created_by, employee_id) VALUES ('p1', 1, 30000, '2026-12-02T12:00:00Z', 'user:boss', ${ids.ali});
    INSERT INTO adjustments (supplier_id, delta, note, created_by) VALUES (2, 1500, 'tuzatish', 'user:boss');`);
  return db;
}

const fileOf = (db) => encrypt(snapshot(db), 'zaxira-parol').toString('base64');

test("Yaya 1.0 dan sut ma'lumotlari: only the milk part comes over; 2.0's products, staff and passwords stay", async () => {
  const old = oldYaya();
  const { app, db } = setup();
  const b = await boss(app);
  // what 2.0 is made of
  db.exec(`INSERT INTO products (name, unit, kind) VALUES ('Qatiq 0.5', 'dona', 'product');
    INSERT INTO suppliers (id, name, phone) VALUES (3, 'Faqat 2.0 dagi', '955555555');`);
  const gulya2 = addUser(db, 'gulya', 'yangi-parol', 'Gulya 2.0');
  const products = db.prepare('SELECT id, name, kind FROM products ORDER BY id').all();
  const body = { file: fileOf(old), backupPassword: 'zaxira-parol', password: 'secret123' };

  assert.equal((await call(app, 'POST', API, b, { ...body, password: 'nope' })).status, 400, 'admin password');
  const pv = (await call(app, 'POST', API, b, { ...body, preview: true })).body.preview;
  assert.deepEqual(pv.counts, { households: 3, shifts: 3, collections: 4, payments: 1, adjustments: 1 });
  assert.deepEqual(pv.missingProducts, []);
  assert.deepEqual(pv.newCollectors.map((u) => u.login), ['vali']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM shifts').get().n, 0, 'Tekshirish writes nothing');

  const r = await call(app, 'POST', API, b, body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.result.newCollectors, ['vali']);

  // milk part = the file's
  assert.deepEqual(db.prepare('SELECT id, name, opening_balance FROM suppliers ORDER BY id').all(),
    old.prepare('SELECT id, name, opening_balance FROM suppliers ORDER BY id').all(), "the 2.0-only household is gone, 1.0's came");
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM collections').get().n, 4);
  assert.equal(db.prepare('SELECT price FROM supplier_products WHERE supplier_id = 7').get().price, 3500);
  // collectors by login: gulya is 2.0's gulya (other id), vali is new with the 1.0 password
  const vali = db.prepare("SELECT * FROM users WHERE login = 'vali'").get();
  assert.equal(db.prepare("SELECT employee_id FROM shifts WHERE client_uuid = 's-gulya'").get().employee_id, gulya2);
  assert.equal(db.prepare("SELECT employee_id FROM shifts WHERE client_uuid = 's-vali'").get().employee_id, vali.id);
  assert.ok(JSON.parse(vali.permissions).includes('shifts.open') || JSON.parse(vali.permissions).length > 0, 'Sut yig\'uvchi ticks');
  await login(app, 'vali', 'vali1234');
  await login(app, 'gulya', 'yangi-parol'); // 2.0's password untouched
  // 2.0 stays
  assert.deepEqual(db.prepare('SELECT id, name, kind FROM products ORDER BY id').all(), products);
  await boss(app);
  // households' debts are 1.0's
  for (const id of [1, 2, 7]) assert.equal(supplierBalance(db, id), supplierBalance(old, id), `household ${id}`);
  // the Kontragent card of a household that left is gone, new ones have one
  assert.ok(db.prepare('SELECT cp_id FROM suppliers WHERE id = 7').get().cp_id);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM counterparties WHERE name = 'Faqat 2.0 dagi'").get().n, 0);

  // again: the same file gives the same milk part (nothing doubles), no second vali
  assert.equal((await call(app, 'POST', API, b, body)).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM collections').get().n, 4);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users WHERE login = 'vali'").get().n, 1);
});

test("Yaya 1.0 dan sut ma'lumotlari: a 1.0 milk product 2.0 does not have stops the load", async () => {
  const old = oldYaya();
  old.exec("UPDATE products SET name = 'Qaymoqli sut' WHERE id = 2");
  const { app, db } = setup();
  const b = await boss(app);
  const body = { file: fileOf(old), backupPassword: 'zaxira-parol', password: 'secret123' };
  const pv = (await call(app, 'POST', API, b, { ...body, preview: true })).body.preview;
  assert.deepEqual(pv.missingProducts, ['Qaymoqli sut']);
  const r = await call(app, 'POST', API, b, body);
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Qaymoqli sut/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM suppliers').get().n, 2, 'nothing changed');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM products WHERE name = 'Qaymoqli sut'").get().n, 0, 'no product is made');
});
