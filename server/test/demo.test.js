import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('/demo/: the sample company opens with no sign-in and cannot reach the live API', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yaya-demo-'));
  writeFileSync(join(dir, 'index.html'), '<!DOCTYPE html><title>namuna</title>');
  process.env.DEMO_DIR = dir;
  const { buildApp } = await import('../src/app.js');
  const { openDb } = await import('../src/db/index.js');
  const app = buildApp({ db: openDb(':memory:'), jwtSecret: 'x', rateLimit: false, repeatGuard: false });
  const r = await app.inject({ url: '/demo/' });
  assert.equal(r.statusCode, 200);
  assert.match(r.body, /namuna/);
  const csp = r.headers['content-security-policy'];
  assert.match(csp, /connect-src data:;/);
  assert.equal((await app.inject({ url: '/demo' })).headers.location, '/demo/');
  assert.ok(!(await app.inject({ url: '/agent/' })).headers['content-security-policy']);
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});
