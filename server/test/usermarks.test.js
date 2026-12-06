import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, boss, login } from './helpers.js';

// Xodimlar: "Foydalanuvchi" (signs in to the app) and "Xodim" (a person of the company:
// balance, payroll, "kim bilan"). A shared login is Foydalanuvchi only; a worker who never
// signs in is Xodim only.
test('Foydalanuvchi / Xodim marks: lists, sign-in and at least one mark', async () => {
  const { app } = setup();
  const b = await boss(app);
  const ok = async (p, what) => { const r = await p; assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.body)}`); return r.body; };
  // a shared login: signs in, not staff
  const shared = (await ok(call(app, 'POST', '/api/admin/staff', b, { name: 'Quyuvchi', login: 'quyuvchi', password: 'pass1234', permissions: [], isUser: true, isStaff: false }), 'shared')).id;
  // a worker without a login: staff only
  const sarvinoz = (await ok(call(app, 'POST', '/api/admin/staff', b, { name: 'Sarvinoz', isUser: false, isStaff: true, permissions: [] }), 'worker')).id;
  assert.equal((await call(app, 'POST', '/api/admin/staff', b, { name: 'Hech kim', isUser: false, isStaff: false })).status, 400, 'at least one');

  const list = await ok(call(app, 'GET', '/api/admin/staff', b), 'staff');
  const row = (id) => list.find((u) => u.id === id);
  assert.deepEqual([row(shared).no_login, row(shared).is_staff], [0, 0]);
  assert.deepEqual([row(sarvinoz).no_login, row(sarvinoz).is_staff], [1, 1]);

  // the shared login signs in and says it is not staff
  const s = await login(app, 'quyuvchi', 'pass1234');
  assert.ok(s);
  const me = await ok(call(app, 'GET', '/api/auth/me', s), 'me');
  assert.equal(me.isStaff, false);

  // only staff in Balanslar → Xodimlar, payroll and the pickers
  const bal = await ok(call(app, 'GET', '/api/erp/finance/balances/role/staff', b), 'balances');
  assert.ok(!bal.rows.some((r) => r.id === shared), 'the shared login is not among the staff');
  assert.ok(bal.rows.some((r) => r.id === sarvinoz));
  const pay = await ok(call(app, 'GET', '/api/erp/finance/staff', b), 'payroll');
  assert.ok(!pay.some((r) => r.id === shared));
  const meta = await ok(call(app, 'GET', '/api/erp/meta', b), 'meta');
  assert.equal(meta.staff.find((u) => u.id === shared).is_staff, 0, 'still listed (keepers) but marked');

  // switching marks: the shared login becomes staff too; then stops signing in
  await ok(call(app, 'PATCH', `/api/admin/staff/${shared}`, b, { isStaff: true }), 'staff on');
  assert.ok((await ok(call(app, 'GET', '/api/erp/finance/balances/role/staff', b), 'b2')).rows.some((r) => r.id === shared));
  await ok(call(app, 'PATCH', `/api/admin/staff/${shared}`, b, { isUser: false }), 'login off');
  assert.equal((await call(app, 'GET', '/api/auth/me', s)).status, 401, 'its session stops at once');
  assert.notEqual((await call(app, 'POST', '/api/auth/login', {}, { login: 'quyuvchi', password: 'pass1234', deviceId: 'd1', client: 'app' })).status, 200, 'cannot sign in');
  assert.equal((await call(app, 'PATCH', `/api/admin/staff/${shared}`, b, { isStaff: false })).status, 400, 'not both off');
  // signing in again needs a login and a password
  assert.equal((await call(app, 'PATCH', `/api/admin/staff/${sarvinoz}`, b, { isUser: true })).status, 400);
  await ok(call(app, 'PATCH', `/api/admin/staff/${sarvinoz}`, b, { isUser: true, login: 'sarvinoz', password: 'pass1234' }), 'login on');
  assert.ok(await login(app, 'sarvinoz', 'pass1234'));
});
