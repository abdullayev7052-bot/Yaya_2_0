// The part of Fastify the Yaya server uses, answering inject() only (no sockets).
const STATUS = { 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 429: 'Too Many Requests', 500: 'Internal Server Error' };

class Reply {
  constructor(req) { this.request = req; this.statusCode = 200; this.headers = {}; this.sent = false; this.payload = undefined; }
  code(n) { this.statusCode = n; return this; }
  status(n) { return this.code(n); }
  header(k, v) { this.headers[k.toLowerCase()] = typeof v === 'number' ? String(v) : v; return this; }
  getHeader(k) { return this.headers[k.toLowerCase()]; }
  removeHeader(k) { delete this.headers[k.toLowerCase()]; return this; }
  type(t) { return this.header('content-type', /charset/.test(t) || !/^text\/|json/.test(t) ? t : `${t}; charset=utf-8`); }
  redirect(url) { this.code(302).header('location', url); return this.send(''); }
  send(p) { this.sent = true; this.payload = p; return this; }
}

// the server has two body schemas: what is required, of which type, and the enums
function invalid(schema, body) {
  if (!schema) return null;
  if (body == null || typeof body !== 'object') return 'body must be object';
  for (const k of schema.required ?? []) if (body[k] === undefined) return `body must have required property '${k}'`;
  for (const [k, p] of Object.entries(schema.properties ?? {})) {
    const v = body[k];
    if (v === undefined) continue;
    if (p.type === 'array' && !Array.isArray(v)) return `body/${k} must be array`;
    if (p.type === 'array' && p.maxItems && v.length > p.maxItems) return `body/${k} must NOT have more than ${p.maxItems} items`;
    if (p.type === 'string' && typeof v === 'number') body[k] = String(v);
    else if (p.type === 'string' && typeof v !== 'string') return `body/${k} must be string`;
    if (p.enum && !p.enum.includes(v)) return `body/${k} must be equal to one of the allowed values`;
    if (p.maxLength && String(v).length > p.maxLength) return `body/${k} must NOT have more than ${p.maxLength} characters`;
    if (p.minLength && String(v).length < p.minLength) return `body/${k} must NOT have fewer than ${p.minLength} characters`;
  }
  return null;
}

const parts = (p) => p.split('/').filter(Boolean);

class App {
  constructor(parent = null, prefix = '') {
    this.parent = parent; this.prefix = prefix; this.hooks = { onRequest: [], preHandler: [], preValidation: [], onSend: [], onResponse: [], onClose: [] };
    this.root = parent ? parent.root : this;
    if (!parent) { this.routes = []; this.loading = []; }
    this.log = { info() {}, warn() {}, error() {}, debug() {} };
  }
  get jwt() { return this.root.jwtApi; }
  register(plugin, opts = {}) {
    if (plugin.isJwt) { this.root.jwtApi = plugin.api; return this; }
    if (plugin.isStatic) return this;
    const child = new App(this, this.prefix + (opts.prefix ?? ''));
    const r = plugin(child, opts);
    if (r?.then) this.root.loading.push(r);
    return this;
  }
  addHook(name, fn) { (this.hooks[name] ??= []).push(fn); return this; }
  chain(name) { return [...(this.parent ? this.parent.chain(name) : []), ...(this.hooks[name] ?? [])]; }
  route(method, path, opts, handler) {
    if (typeof opts === 'function') { handler = opts; opts = {}; }
    this.root.routes.push({ method, segs: parts(this.prefix + path), opts, handler, app: this });
    return this;
  }
  find(method, path) {
    const p = parts(path); let best = null; let key = '';
    for (const r of this.routes) {
      if (r.method !== method && !(method === 'HEAD' && r.method === 'GET')) continue;
      const params = {}; let k = ''; let hit = true;
      for (let i = 0; i < Math.max(r.segs.length, p.length); i++) {
        const s = r.segs[i];
        if (s === '*') { params['*'] = p.slice(i).join('/'); k += '1'; break; }
        if (s === undefined || p[i] === undefined) { hit = false; break; }
        if (s[0] === ':') { try { params[s.slice(1)] = decodeURIComponent(p[i]); } catch { params[s.slice(1)] = p[i]; } k += '2'; } else if (s === p[i]) k += '3'; else { hit = false; break; }
      }
      if (hit && (!best || k > key)) { best = { r, params }; key = k; }
    }
    return best;
  }
  async ready() { await Promise.all(this.root.loading); return this; }
  async listen() { throw new Error('no sockets here'); }
  async close() { for (const h of this.hooks.onClose) await h(this); }
  async inject(q) {
    if (typeof q === 'string') q = { method: 'GET', url: q };
    await this.ready();
    const method = (q.method ?? 'GET').toUpperCase();
    const u = new URL(q.url, 'http://localhost');
    const query = {};
    for (const [k, v] of u.searchParams) query[k] = k in query ? [].concat(query[k], v) : v;
    for (const [k, v] of Object.entries(q.query ?? {})) query[k] = String(v);
    const headers = Object.fromEntries(Object.entries(q.headers ?? {}).filter(([, v]) => v != null).map(([k, v]) => [k.toLowerCase(), v]));
    const req = { method, url: u.pathname + u.search, query, headers, ip: q.remoteAddress ?? '127.0.0.1', params: {}, body: undefined, id: 'req', log: this.log, protocol: 'http', hostname: 'localhost', raw: {} };
    req.jwtVerify = async () => { req.user = this.jwtApi.verify(String(headers.authorization ?? '').replace(/^Bearer\s+/i, '')); return req.user; };
    const reply = new Reply(req);
    const m = this.find(method, u.pathname);
    const app = m ? m.r.app : this;
    const hook = async (list) => { for (const h of list) { const r = await h(req, reply); if (reply.sent) return true; if (r !== undefined && r !== reply) { /* ignored like Fastify */ } } return false; };
    try {
      if (!(await hook(app.chain('onRequest')))) {
        if (!m) reply.code(404).send({ message: `Route ${method}:${u.pathname} not found`, error: 'Not Found', statusCode: 404 });
        else {
          req.params = m.params;
          let body = q.payload ?? q.body;
          if (typeof body === 'string') { try { body = JSON.parse(body); } catch { throw Object.assign(new Error('Body is not valid JSON'), { statusCode: 400 }); } } else if (body && typeof body === 'object' && !(body instanceof Uint8Array)) body = JSON.parse(JSON.stringify(body));
          req.body = body ?? undefined;
          const bad = invalid(m.r.opts.schema?.body, req.body);
          if (bad) reply.code(400).send({ statusCode: 400, code: 'FST_ERR_VALIDATION', error: 'Bad Request', message: bad });
          else if (!(await hook([...app.chain('preValidation'), ...app.chain('preHandler'), ...[m.r.opts.preHandler ?? []].flat()]))) {
            const r = await m.r.handler.call(app, req, reply);
            if (!reply.sent && r !== reply) reply.send(r);
          }
        }
      }
    } catch (e) {
      const code = e.statusCode >= 400 ? e.statusCode : 500;
      if (code === 500) (globalThis.__demoErrors ??= []).push(`${method} ${u.pathname}: ${e.stack ?? e}`);
      reply.headers = {};
      reply.code(code).send({ statusCode: code, ...(e.code ? { code: e.code } : {}), error: STATUS[code] ?? 'Error', message: e.message });
    }
    let p = reply.payload;
    if (p && typeof p === 'object' && !(p instanceof Uint8Array)) for (const h of app.chain('preSerialization')) { const r = await h(req, reply, p); if (r !== undefined && r !== reply) p = r; }
    if (p !== undefined && typeof p !== 'string' && !(p instanceof Uint8Array)) { p = JSON.stringify(p); if (!reply.getHeader('content-type')) reply.header('content-type', 'application/json; charset=utf-8'); } else if (typeof p === 'string' && !reply.getHeader('content-type')) reply.header('content-type', 'text/plain; charset=utf-8');
    for (const h of app.chain('onSend')) { const r = await h(req, reply, p); if (r !== undefined && r !== reply) p = r; }
    for (const h of app.chain('onResponse')) await h(req, reply);
    const text = () => (typeof p === 'string' ? p : p ? new TextDecoder().decode(p) : '');
    return { statusCode: reply.statusCode, headers: reply.headers, rawPayload: typeof p === 'string' ? new TextEncoder().encode(p) : p ?? new Uint8Array(0), get body() { return text(); }, get payload() { return text(); }, json: () => JSON.parse(text()) };
  }
}
for (const m of ['get', 'post', 'put', 'patch', 'delete', 'head', 'options']) App.prototype[m] = function (path, opts, handler) { return this.route(m.toUpperCase(), path, opts, handler); };

export default function Fastify() { return new App(); }
