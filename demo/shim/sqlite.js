// better-sqlite3's API on top of sql.js (SQLite in WebAssembly), as far as the Yaya server uses it.
import initSqlJs from 'sql.js/dist/sql-wasm-inline.js';

const SQL = await initSqlJs();
const CACHE = 3000;

export class SqliteError extends Error {
  constructor(message, code) { super(message); this.name = 'SqliteError'; this.code = code; }
}
const wrap = (e) => {
  const m = String(e?.message ?? e);
  const code = /UNIQUE constraint/.test(m) ? 'SQLITE_CONSTRAINT_UNIQUE' : /FOREIGN KEY/.test(m) ? 'SQLITE_CONSTRAINT_FOREIGNKEY' : /constraint/i.test(m) ? 'SQLITE_CONSTRAINT' : 'SQLITE_ERROR';
  return new SqliteError(m, code);
};

class Statement {
  constructor(db, sql) { this.db = db; this.source = sql; this.db.stmt(sql); }
  open(args) {
    const s = this.db.stmt(this.source);
    s.reset();
    let pos = []; let named = null;
    for (const a of args) {
      if (Array.isArray(a)) pos.push(...a);
      else if (a && typeof a === 'object' && !(a instanceof Uint8Array)) named = { ...named, ...a };
      else pos.push(a);
    }
    pos = pos.map((x) => (x === undefined ? null : x));
    if (named) {
      const o = {};
      for (const [k, v] of Object.entries(named)) for (const p of [':', '@', '$']) o[p + k] = v === undefined ? null : v;
      s.bind(o);
    } else if (pos.length) s.bind(pos);
    else s.bind([]);
    return s;
  }
  run(...args) {
    try {
      const s = this.open(args);
      try { while (s.step()) { /* RETURNING rows are dropped */ } } finally { s.reset(); }
      return { changes: this.db.raw.getRowsModified(), lastInsertRowid: this.db.rowid() };
    } catch (e) { throw e instanceof SqliteError ? e : wrap(e); }
  }
  get(...args) {
    try {
      const s = this.open(args);
      try { return s.step() ? s.getAsObject() : undefined; } finally { s.reset(); }
    } catch (e) { throw e instanceof SqliteError ? e : wrap(e); }
  }
  all(...args) {
    try {
      const s = this.open(args); const out = [];
      try {
        if (s.step()) {
          const cols = s.getColumnNames();
          do { const v = s.get(); const o = {}; for (let i = 0; i < cols.length; i++) o[cols[i]] = v[i]; out.push(o); } while (s.step());
        }
      } finally { s.reset(); }
      return out;
    } catch (e) { throw e instanceof SqliteError ? e : wrap(e); }
  }
  iterate(...args) { return this.all(...args)[Symbol.iterator](); }
}

export default class Database {
  constructor(path) {
    const bytes = globalThis.__DEMO_DB ?? null;
    this.name = path; this.raw = new SQL.Database(bytes); this.cache = new Map(); this.depth = 0; this.n = 0; this.open = true; this.writes = 0;
    this.raw.exec('PRAGMA foreign_keys = ON');
  }
  get inTransaction() { return this.depth > 0; }
  stmt(sql) {
    let s = this.cache.get(sql);
    if (s) return s;
    try { s = this.raw.prepare(sql); } catch (e) { throw wrap(e); }
    if (this.cache.size >= CACHE) { const [k, old] = this.cache.entries().next().value; old.free(); this.cache.delete(k); }
    this.cache.set(sql, s);
    return s;
  }
  rowid() { const s = this.stmt('SELECT last_insert_rowid()'); s.reset(); s.step(); const v = s.get()[0]; s.reset(); return v; }
  prepare(sql) { return new Statement(this, sql); }
  exec(sql) { try { this.raw.exec(sql); } catch (e) { throw wrap(e); } return this; }
  pragma(text, { simple = false } = {}) {
    const rows = [];
    const s = this.raw.prepare(`PRAGMA ${text}`);
    try { while (s.step()) rows.push(s.getAsObject()); } finally { s.free(); }
    return simple ? (rows[0] ? Object.values(rows[0])[0] : undefined) : rows;
  }
  transaction(fn) {
    const db = this;
    const t = function (...args) {
      const outer = db.depth > 0; const sp = `sp${++db.n}`;
      db.raw.exec(outer ? `SAVEPOINT ${sp}` : 'BEGIN'); db.depth += 1;
      try {
        const r = fn.apply(this, args);
        db.raw.exec(outer ? `RELEASE ${sp}` : 'COMMIT');
        return r;
      } catch (e) {
        try { db.raw.exec(outer ? `ROLLBACK TO ${sp}; RELEASE ${sp}` : 'ROLLBACK'); } catch { /* already rolled back */ }
        throw e;
      } finally { db.depth -= 1; }
    };
    t.immediate = t; t.deferred = t; t.exclusive = t;
    return t;
  }
  // the whole base as bytes (sql.js closes its statements for that)
  serialize() {
    for (const s of this.cache.values()) s.free();
    this.cache.clear();
    const b = this.raw.export();
    this.raw.exec('PRAGMA foreign_keys = ON');
    return b;
  }
  close() { for (const s of this.cache.values()) s.free(); this.cache.clear(); this.raw.close(); this.open = false; }
}
