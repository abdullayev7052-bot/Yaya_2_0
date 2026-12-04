import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/index.js';
import { migratePnlLines } from '../src/erp/schema.js';

// "Daromad va xarajat moddalari" are gone (2026-12-04): a database from before keeps every
// P&L entry under its old line name, a warehouse write-off takes its reason's name, and the
// category table and fields go.
test('old database: P&L categories become line names, write-offs named by reason, table and fields dropped', () => {
  const db = openDb(':memory:');
  db.pragma('foreign_keys = OFF');
  db.exec(`
    CREATE TABLE pnl_categories (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, code TEXT, name TEXT NOT NULL);
    INSERT INTO pnl_categories VALUES (1, 'expense', 'writeoff', 'Hisobdan chiqarish'), (2, 'expense', NULL, 'Ijara'), (3, 'income', 'sales_revenue', 'Savdo tushumi');
    DROP TABLE pnl_entries;
    CREATE TABLE pnl_entries (id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES pnl_categories(id), amount REAL NOT NULL,
      doc_id INTEGER REFERENCES docs(id), note TEXT, at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    ALTER TABLE cash_types ADD COLUMN category_id INTEGER REFERENCES pnl_categories(id);
    ALTER TABLE stock_reasons ADD COLUMN category_id INTEGER REFERENCES pnl_categories(id);`);
  const reason = db.prepare("SELECT id FROM stock_reasons WHERE section = 'warehouse' ORDER BY id LIMIT 1").get().id;
  const reasonName = db.prepare('SELECT name FROM stock_reasons WHERE id = ?').get(reason).name;
  db.prepare('UPDATE stock_reasons SET category_id = 1 WHERE id = ?').run(reason);
  const doc = Number(db.prepare("INSERT INTO docs (uuid, type, number, status, doc_date, created_by, reason_id) VALUES ('t-wo-1', 'writeoff', 1, 'posted', datetime('now'), 'test', ?)").run(reason).lastInsertRowid);
  db.exec(`INSERT INTO pnl_entries (category_id, amount, doc_id, at) VALUES (1, 5000, ${doc}, datetime('now')), (2, 200000, NULL, datetime('now')), (3, 90000, NULL, datetime('now'))`);
  db.pragma('foreign_keys = ON');

  migratePnlLines(db);

  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'pnl_categories'").get(), undefined, 'table dropped');
  for (const t of ['pnl_entries', 'cash_types', 'stock_reasons']) {
    assert.ok(!db.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === 'category_id'), `${t} has no category_id`);
  }
  const rows = db.prepare('SELECT kind, code, line, amount FROM pnl_entries ORDER BY id').all();
  assert.deepEqual(rows.map((r) => ({ ...r })), [
    { kind: 'expense', code: 'writeoff', line: `Hisobdan chiqarish — ${reasonName}`, amount: 5000 },
    { kind: 'expense', code: null, line: 'Ijara', amount: 200000 },
    { kind: 'income', code: 'sales_revenue', line: 'Savdo tushumi', amount: 90000 },
  ]);
  assert.ok(db.prepare('SELECT id FROM stock_reasons WHERE id = ?').get(reason), 'reasons kept');
  assert.deepEqual(db.pragma('foreign_key_check'), []);
});
