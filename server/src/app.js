import Fastify from 'fastify';
import fastifyJwt from '@fastify/jwt';
import fastifyStatic from '@fastify/static';
import { createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import authRoutes from './auth.js';
import mobileRoutes from './routes/mobile.js';
import adminRoutes from './routes/admin.js';
import publicRoutes from './routes/public.js';
import erpRoutes from './routes/erp.js';
import productionRoutes from './routes/production.js';
import salesRoutes from './routes/sales.js';
import supplyRoutes from './routes/supply.js';
import financeRoutes from './routes/finance.js';
import kioskRoutes from './routes/kiosk.js';
import reportsRoutes from './routes/reports.js';
import updatesRoutes from './updates.js';
import { createRateLimiter, createRepeatGuard, REPEAT_MSG } from './ratelimit.js';
import { addCompression } from './compress.js';

const ADMIN_DIR = fileURLToPath(new URL('../../admin', import.meta.url));
// Web build of the mobile app (same code as the APK), used to test from a laptop.
const WEBAPP_DIR = process.env.WEBAPP_DIR ?? fileURLToPath(new URL('../../mobile/dist', import.meta.url));
// Web build of the Yaya Agent app (the same project, another variant): tried in the browser.
const AGENTAPP_DIR = process.env.AGENTAPP_DIR ?? fileURLToPath(new URL('../../mobile/dist-agent', import.meta.url));
// Windows desktop app (desktop/build.ps1): Yaya.exe and version.json, which the installed
// apps ask for to show "Yangilash".
const DESKTOP_DIR = process.env.DESKTOP_DIR ?? fileURLToPath(new URL('../../desktop/release', import.meta.url));

// The sample company for showing the app to employees (demo/): static files, the whole of it
// runs in the visitor's browser and never asks this server's API.
const DEMO_DIR = process.env.DEMO_DIR ?? fileURLToPath(new URL('../../demo/dist', import.meta.url));

export function buildApp({ db, jwtSecret, logger = false, rateLimit = true, repeatGuard = true }) {
  // Behind Railway's proxy: trust it so rate limiting sees real client IPs.
  const app = Fastify({ logger, trustProxy: true, bodyLimit: 2 * 1024 * 1024 });
  app.register(fastifyJwt, { secret: jwtSecret });
  addCompression(app);

  // Coarse flood protection for the whole API (login has its own stricter guard).
  const limiter = createRateLimiter({ max: 600, windowMs: 60_000 });
  app.addHook('onRequest', async (req, reply) => {
    if (rateLimit && req.url.startsWith('/api/') && !limiter.allow(req.ip)) {
      return reply.code(429).send({ error: 'Juda ko\'p so\'rov. Bir daqiqadan keyin urinib ko\'ring.' });
    }
  });

  // A double press: the second of two identical writes within a few seconds is refused.
  const repeats = createRepeatGuard();
  const SKIP = /^\/api\/(auth|kiosk\/(login|renew|pair)|public)\b/;
  // pressed again on purpose: move a row one more step, print again, look again
  const AGAIN = /\/(move|preview|receipt-preview|print|search|check)(\/|\?|$)/;
  app.addHook('preValidation', async (req, reply) => {
    if (!repeatGuard || req.method !== 'POST' || !req.url.startsWith('/api/') || SKIP.test(req.url) || AGAIN.test(req.url)) return undefined;
    const who = req.headers.authorization || req.ip;
    const key = repeats.key(who, req.method, req.url, req.body);
    // the document's own id: in the body (uuid) or, from Yaya Agent, the X-Op-Id header
    const uuid = (req.body && typeof req.body === 'object' ? req.body.uuid : null) ?? req.headers['x-op-id'] ?? null;
    if (!repeats.start(key, uuid)) return reply.code(429).send({ error: REPEAT_MSG, repeat: true });
    req.repeatKey = key;
    return undefined;
  });
  app.addHook('onResponse', async (req, reply) => {
    if (req.repeatKey) repeats.end(req.repeatKey, reply.statusCode < 300);
  });

  app.addHook('onSend', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Robots-Tag', 'noindex, nofollow, noarchive');
    reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
    // The panel embeds the web app in an iframe from the same origin; nobody else may.
    reply.header('X-Frame-Options', 'SAMEORIGIN');
    if (req.url.startsWith('/admin')) {
      // Map tiles (OpenStreetMap) and address lookup (Nominatim) are the only
      // third-party hosts; Leaflet itself is served from our own origin.
      reply.header('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob: https://*.tile.openstreetmap.org; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' https://nominatim.openstreetmap.org; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'");
    }
    if (req.url.startsWith('/demo')) {
      // connect-src names only the lessons' files and keys: the browser itself keeps the sample away from the live API
      const host = /^[\w.-]+(:\d+)?$/.test(req.host ?? '') ? `${req.protocol === 'https' ? 'https' : 'http'}://${req.host}/demo/` : null;
      const lessons = host ? ` ${host}v/ ${host}kalit/` : '';
      reply.header('Content-Security-Policy', `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src blob:; font-src 'self' data:; connect-src data:${lessons}; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`);
    }
    if (req.url.startsWith('/api/') && !req.url.startsWith('/api/public/logo') && !req.url.startsWith('/api/public/img/')) reply.header('Cache-Control', 'no-store');
  });

  app.get('/health', async () => ({ ok: true }));
  app.get('/robots.txt', async (req, reply) => reply.type('text/plain').send('User-agent: *\nDisallow: /\n'));
  app.register(authRoutes, { prefix: '/api/auth', db });
  app.register(mobileRoutes, { prefix: '/api/mobile', db });
  app.register(adminRoutes, { prefix: '/api/admin', db });
  app.register(publicRoutes, { prefix: '/api/public', db });
  app.register(erpRoutes, { prefix: '/api/erp', db });
  app.register(productionRoutes, { prefix: '/api/erp/prod', db });
  app.register(salesRoutes, { prefix: '/api/erp/sales', db });
  app.register(supplyRoutes, { prefix: '/api/erp/supply', db });
  app.register(financeRoutes, { prefix: '/api/erp/finance', db });
  app.register(kioskRoutes, { prefix: '/api/kiosk', db });
  app.register(reportsRoutes, { prefix: '/api/erp/reports', db });
  app.register(updatesRoutes, { prefix: '/api/updates', db });
  app.register(fastifyStatic, { root: ADMIN_DIR, prefix: '/admin/' });
  for (const [root, prefix] of [[WEBAPP_DIR, '/app/'], [AGENTAPP_DIR, '/agent/']]) {
    if (!existsSync(root)) continue;
    // the app's bundles and assets carry a hash in their name: kept for a year; the page
    // itself and the service worker are always asked again
    app.register(fastifyStatic, { root, prefix, decorateReply: false, cacheControl: false,
      setHeaders: (res, path) => {
        const p = path.split('\\').join('/');
        res.setHeader('Cache-Control', p.includes('/_expo/') || p.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
      } });
  }
  if (existsSync(DESKTOP_DIR)) {
    app.register(fastifyStatic, { root: DESKTOP_DIR, prefix: '/desktop/', decorateReply: false, cacheControl: false,
      setHeaders: (res, path) => {
        res.setHeader('Cache-Control', 'no-cache');
        if (path.endsWith('.exe')) res.setHeader('Content-Disposition', 'attachment; filename="Yaya.exe"');
      } });
  }
  if (existsSync(join(DEMO_DIR, 'index.html'))) {
    // Video lessons: the files are encrypted (demo/page/v), their keys are given only here and only
    // to the page itself, so a copy kept on a device does not open without the internet.
    const keys = createRateLimiter({ max: 240, windowMs: 60_000 });
    app.post('/demo/kalit/:id', async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      const site = req.headers['sec-fetch-site'];
      if (req.headers['x-dars'] !== '1' || (site && site !== 'same-origin') || !/^[a-z0-9]{2,20}$/.test(req.params.id)) return reply.code(403).send({ error: 'Ruxsat yo\'q' });
      if (!keys.allow(req.ip)) return reply.code(429).send({ error: 'Bir daqiqadan keyin urinib ko\'ring.' });
      const secret = process.env.VIDEO_KEY;
      if (!secret) return reply.code(503).send({ error: 'Darslar hali sozlanmagan' });
      return reply.type('application/octet-stream').send(createHmac('sha256', secret).update(`dars:${req.params.id}`).digest());
    });
    app.get('/demo', (_req, reply) => reply.redirect('/demo/'));
    app.register(fastifyStatic, { root: DEMO_DIR, prefix: '/demo/', decorateReply: false, cacheControl: false,
      setHeaders: (res, path) => res.setHeader('Cache-Control', /-[0-9a-f]{10}\.bin$/.test(path) ? 'no-store' : 'no-cache') });
  }
  app.get('/', (_req, reply) => reply.redirect('/admin/'));
  return app;
}
