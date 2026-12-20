// node --import: the Yaya server with the browser shims instead of its native packages
import { registerHooks } from 'node:module';
const u = (f) => new URL(`./shim/${f}`, import.meta.url).href;
const MAP = { 'better-sqlite3': u('sqlite.js'), fastify: u('fastify.js'), '@fastify/jwt': u('misc.js'), '@fastify/static': u('static.js') };
registerHooks({ resolve: (s, c, next) => (MAP[s] ? { url: MAP[s], shortCircuit: true, format: 'module' } : next(s, c)) });
