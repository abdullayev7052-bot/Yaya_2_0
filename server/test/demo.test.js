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
  // only the lessons' files and keys, never the API
  assert.match(csp, /connect-src data: http:\/\/[^ ]+\/demo\/v\/ http:\/\/[^ ]+\/demo\/kalit\/;/);
  assert.match((await app.inject({ url: '/demo/', headers: { host: "x; script-src *" } })).headers['content-security-policy'], /connect-src data:;/);
  // a lesson's key: only for the page itself, another one for each lesson, never kept
  delete process.env.VIDEO_KEY;
  const key = (id, headers = { 'x-dars': '1', 'sec-fetch-site': 'same-origin' }) => app.inject({ method: 'POST', url: `/demo/kalit/${id}`, headers });
  assert.equal((await key('quy1')).statusCode, 503);
  process.env.VIDEO_KEY = 'sinov';
  const k = await key('quy1');
  assert.equal(k.statusCode, 200); assert.equal(k.rawPayload.length, 32); assert.equal(k.headers['cache-control'], 'no-store');
  assert.notDeepEqual((await key('omb1')).rawPayload, k.rawPayload);
  assert.equal((await key('quy1', {})).statusCode, 403);
  assert.equal((await key('quy1', { 'x-dars': '1', 'sec-fetch-site': 'cross-site' })).statusCode, 403);
  assert.equal((await key('..%2Fx')).statusCode, 403);
  assert.equal((await app.inject({ url: '/demo/kalit/quy1' })).statusCode, 404);
  delete process.env.VIDEO_KEY;
  assert.equal((await app.inject({ url: '/demo' })).headers.location, '/demo/');
  assert.ok(!(await app.inject({ url: '/agent/' })).headers['content-security-policy']);
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});
