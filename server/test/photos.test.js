import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss } from './helpers.js';

// a 1×1 JPEG
const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

test('Product and staff photos: saved as a small file, served publicly, replaced and removed', async () => {
  const { app, db } = setup();
  const b = await boss(app);
  const p = (await call(app, 'POST', '/api/erp/products', b, { name: 'Qatiq', kind: 'finished', unit: 'dona', photo: JPG })).body.id;
  const key = db.prepare('SELECT photo FROM products WHERE id = ?').get(p).photo;
  assert.match(key, /^[a-f0-9]{32}$/);
  const img = await app.inject({ method: 'GET', url: `/api/public/img/${key}` });
  assert.equal(img.statusCode, 200);
  assert.equal(img.headers['content-type'], 'image/jpeg');
  assert.match(img.headers['cache-control'], /immutable/);

  // the same key sent back changes nothing; a new picture replaces (the old file goes)
  await call(app, 'PATCH', `/api/erp/products/${p}`, b, { photo: key, name: 'Qatiq' });
  assert.equal(db.prepare('SELECT photo FROM products WHERE id = ?').get(p).photo, key);
  await call(app, 'PATCH', `/api/erp/products/${p}`, b, { photo: JPG });
  const key2 = db.prepare('SELECT photo FROM products WHERE id = ?').get(p).photo;
  assert.notEqual(key2, key);
  assert.equal((await app.inject({ method: 'GET', url: `/api/public/img/${key}` })).statusCode, 404);
  await call(app, 'PATCH', `/api/erp/products/${p}`, b, { photo: null });
  assert.equal(db.prepare('SELECT photo FROM products WHERE id = ?').get(p).photo, null);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM files WHERE key LIKE 'img:%'").get().n, 0);
  assert.equal((await call(app, 'PATCH', `/api/erp/products/${p}`, b, { photo: 'data:text/plain;base64,aGVsbG8=' })).status, 400);

  // staff: on the card, in the app's user and in the panel list
  const u = (await call(app, 'POST', '/api/admin/staff', b, { name: 'Ali', login: 'ali1', password: 'secret12', photo: JPG })).body.id;
  const ukey = db.prepare('SELECT photo FROM users WHERE id = ?').get(u).photo;
  assert.match(ukey, /^[a-f0-9]{32}$/);
  assert.equal((await call(app, 'GET', '/api/admin/staff', b)).body.find((x) => x.id === u).photo, ukey);
  assert.equal((await call(app, 'POST', '/api/admin/staff', b, { name: 'Vali', login: 'vali1', password: 'secret12', photo: 'data:image/png;base64,' })).status, 400);
});
