// The supervisor's tables: tasks for the agents, and the agents' marks at a shop ("Keldim" /
// "Yakunlash": when, and where when the phone knew it).
export const SUP_SCHEMA = `CREATE TABLE IF NOT EXISTS sup_tasks (
  id INTEGER PRIMARY KEY,
  uuid TEXT UNIQUE,
  agent_id INTEGER NOT NULL REFERENCES users(id),
  customer_id INTEGER REFERENCES customers(id),
  text TEXT NOT NULL,
  due TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  created_by_id INTEGER,
  created_by TEXT,
  done_at TEXT,
  done_note TEXT,
  cancelled_at TEXT,
  cancelled_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_sup_tasks ON sup_tasks(agent_id, status);
CREATE TABLE IF NOT EXISTS visit_marks (
  agent_id INTEGER NOT NULL REFERENCES users(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  at TEXT NOT NULL,
  lat REAL,
  lng REAL,
  dist REAL,
  PRIMARY KEY (agent_id, day, customer_id, kind)
);`;
