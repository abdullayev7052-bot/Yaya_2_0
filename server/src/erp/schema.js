// Production / warehouse part of Yaya 2.0. Everything here is additive: new
// tables, and new columns on `products`. The milk-collection tables are untouched,
// so older backups still restore (SCHEMA_VERSION stays the same).
//
// Core idea: stock is never typed in. Every quantity anywhere is the sum of
// stock_moves, and every move belongs to a document (docs). A holder is either a
// warehouse or a staff member (goods "in someone's hands" while they work on them).
// Every incoming quantity is a lot with its own unit cost; outgoing quantities take
// the oldest lots first (FIFO).
import { migrateStageRates, migrateTexV2 } from './tex.js';
import { ensureReprocessStages } from './reprocess.js';
import { setupCash } from './cash.js';
import { OPS_SCHEMA } from './agentops.js';
import { SHOP_LOG_SCHEMA } from './shoplog.js';
import { SUP_SCHEMA } from './supschema.js';
import { migrateForSale, migratePrice2, migratePriceTypes } from './prices.js';
import { setupCounterparties } from './counterparties.js';
import { mergeFinishedWarehouse, clearStageStock, snapshotKindPlaces, clearMayizliMinus, clearStageLeftoversV1 } from './stock.js';

export const ERP_SCHEMA = `
CREATE TABLE IF NOT EXISTS units (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  short TEXT,
  decimals INTEGER NOT NULL DEFAULT 3,
  active INTEGER NOT NULL DEFAULT 1
);

-- allow_negative: may this warehouse go below zero (stock handed out before it was
-- received). warn_negative: raise an alert whenever it does. Set per warehouse.
CREATE TABLE IF NOT EXISTS warehouses (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'general',
  allow_negative INTEGER NOT NULL DEFAULT 0,
  warn_negative INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Staff responsible for a warehouse: they accept goods into it and hand goods out.
CREATE TABLE IF NOT EXISTS warehouse_keepers (
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (warehouse_id, user_id)
);

-- A document: the only thing that writes to the ledgers. Numbered per type.
-- draft -> posted | cancelled; a hand-over (transfer) is sent -> posted (accepted)
-- or rejected. uuid comes from the device that created it, so an offline re-send
-- never creates a second document.
CREATE TABLE IF NOT EXISTS docs (
  id INTEGER PRIMARY KEY,
  uuid TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL,
  number INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','posted','rejected','cancelled')),
  doc_date TEXT NOT NULL,
  from_wh INTEGER REFERENCES warehouses(id),
  from_user INTEGER REFERENCES users(id),
  to_wh INTEGER REFERENCES warehouses(id),
  to_user INTEGER REFERENCES users(id),
  mode TEXT,
  reason_id INTEGER,
  charge_user INTEGER REFERENCES users(id),
  source TEXT,
  note TEXT,
  meta TEXT,
  created_by TEXT NOT NULL,
  created_by_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  posted_by TEXT,
  posted_at TEXT,
  rejected_by TEXT,
  rejected_at TEXT,
  reject_reason TEXT,
  cancelled_by TEXT,
  cancelled_at TEXT,
  cancel_reason TEXT,
  UNIQUE (type, number)
);
CREATE INDEX IF NOT EXISTS idx_docs_type ON docs(type, status, doc_date);
CREATE INDEX IF NOT EXISTS idx_docs_to ON docs(status, to_wh, to_user);

CREATE TABLE IF NOT EXISTS doc_lines (
  id INTEGER PRIMARY KEY,
  doc_id INTEGER NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty REAL NOT NULL,
  unit_cost REAL,
  expires_at TEXT,
  meta TEXT,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_doc_lines_doc ON doc_lines(doc_id);

-- A lot (partiya): one incoming quantity of one product with one unit cost.
CREATE TABLE IF NOT EXISTS lots (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  number TEXT NOT NULL,
  unit_cost REAL NOT NULL DEFAULT 0,
  produced_at TEXT NOT NULL,
  expires_at TEXT,
  doc_id INTEGER REFERENCES docs(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_lots_product ON lots(product_id, produced_at);

-- The stock ledger. Exactly one of warehouse_id / holder_id is set. qty and cost
-- are signed (+ in, - out). lot_id is NULL only for stock that went below zero in
-- a warehouse that allows it; the next receipt settles it.
CREATE TABLE IF NOT EXISTS stock_moves (
  id INTEGER PRIMARY KEY,
  doc_id INTEGER NOT NULL REFERENCES docs(id),
  line_id INTEGER REFERENCES doc_lines(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  lot_id INTEGER REFERENCES lots(id),
  warehouse_id INTEGER REFERENCES warehouses(id),
  holder_id INTEGER REFERENCES users(id),
  qty REAL NOT NULL,
  cost REAL NOT NULL DEFAULT 0,
  at TEXT NOT NULL,
  kind TEXT,
  CHECK ((warehouse_id IS NULL) <> (holder_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_moves_wh ON stock_moves(warehouse_id, product_id);
CREATE INDEX IF NOT EXISTS idx_moves_holder ON stock_moves(holder_id, product_id);
CREATE INDEX IF NOT EXISTS idx_moves_lot ON stock_moves(lot_id);
CREATE INDEX IF NOT EXISTS idx_moves_doc ON stock_moves(doc_id);

-- Money owed between the company and a person (staff now; customers and vendors
-- in later stages). amount > 0: the person owes the company; < 0: the company owes them.
CREATE TABLE IF NOT EXISTS party_entries (
  id INTEGER PRIMARY KEY,
  party_type TEXT NOT NULL CHECK (party_type IN ('staff','customer','vendor','agent','person')),
  party_id INTEGER NOT NULL,
  amount REAL NOT NULL,
  kind TEXT NOT NULL,
  doc_id INTEGER REFERENCES docs(id),
  note TEXT,
  at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_party_entries ON party_entries(party_type, party_id, at);

-- Kassa transaction types (Tranzaksiya turlari): Kirim / Chiqim, a counterparty section
-- (role) or none ("Boshqa": its own profit-and-loss line, named after the type). See cash.js.
CREATE TABLE IF NOT EXISTS cash_types (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  role TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Profit and loss entries: each names its own line (where it came from: "Savdo tushumi",
-- "Hisobdan chiqarish — Singan", a Kassa transaction type...). code: the family of the line
-- (sales_revenue, cogs, writeoff, ...) or none; a negative amount reduces it (reversals, gains).
CREATE TABLE IF NOT EXISTS pnl_entries (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense','income')),
  code TEXT,
  line TEXT NOT NULL,
  amount REAL NOT NULL,
  doc_id INTEGER REFERENCES docs(id),
  note TEXT,
  at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pnl_lines ON pnl_entries(at, code);

-- Write-off reasons (singan, yo'qolgan, to'kilgan...). charge: who pays by default.
CREATE TABLE IF NOT EXISTS stock_reasons (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  charge TEXT NOT NULL DEFAULT 'company' CHECK (charge IN ('company','staff')),
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

-- Warnings for managers (negative stock now; limits and late tasks later).
CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL,
  text TEXT NOT NULL,
  payload TEXT,
  doc_id INTEGER REFERENCES docs(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT,
  resolved_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_alerts_open ON alerts(resolved_at, created_at);
-- "Ko'rdim" in the app: the alert is not shown to that person again
CREATE TABLE IF NOT EXISTS alert_seen (
  alert_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (alert_id, user_id)
);

-- ---------------------------------------------------------------- production (stage 2)
-- A recipe (tarkib): what goes into one base batch. kind 'cook' makes one product
-- (quyma) from milk and raw materials; 'separation' (the main one, one per system) splits the
-- technologist's milk into cream and skim milk at the end of the shift; it
-- has no lines and its cream_min_pct / cream_max_pct bound the cream share; 'split' (Ajratish) is a task that makes several
-- products from its inputs (100 kg cream → butter + buttermilk), each output with its own range;
-- 'pour' fills containers (per 1 unit: 0.4 kg quyma + container + label); 'cap'
-- closes them (per 1 unit: the unit itself + a lid); 'reprocess' takes an expired
-- product apart (per 1 unit: container at a fixed cost + content by netto weight at
-- no cost; the rest of the cost is an expense). max_minutes: a task running longer
-- raises an alert with the worker's name.
-- out_min / out_max: allowed output weight (kg) for this base batch; a real batch
-- is checked against the range scaled by its size (all limits are proportional).
CREATE TABLE IF NOT EXISTS recipes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'cook' CHECK (kind IN ('cook','separation','pour','pack','cap','reprocess','split')),
  product_id INTEGER REFERENCES products(id),
  out_min REAL,
  out_max REAL,
  max_minutes REAL,
  note TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS recipe_lines (
  id INTEGER PRIMARY KEY,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty REAL NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0
);
-- Alternatives for a line (another container, another starter...). qty NULL = same amount.
CREATE TABLE IF NOT EXISTS recipe_alts (
  line_id INTEGER NOT NULL REFERENCES recipe_lines(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty REAL,
  PRIMARY KEY (line_id, product_id)
);
-- Separation outputs and how the cost is split: fixed unit cost (capped, e.g. cream
-- 42 000 per kg), a percent of the total, or the rest.
CREATE TABLE IF NOT EXISTS recipe_outputs (
  id INTEGER PRIMARY KEY,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  cost_mode TEXT NOT NULL DEFAULT 'rest' CHECK (cost_mode IN ('fixed','percent','rest')),
  cost_value REAL,
  sort INTEGER NOT NULL DEFAULT 0
);

-- Piece rates of a recipe, per unit of output (e.g. "Quyish" 170 so'm per jar).
-- Several workers on one task share it equally.
-- "Ombor turlari" (removed 2026-12-09): which product kinds used to live in which warehouse.
-- Kept only for history / backups; read once into the 'erp_kind_places' setting.
CREATE TABLE IF NOT EXISTS warehouse_types (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  product_kinds TEXT NOT NULL DEFAULT '[]',
  warehouse_id INTEGER UNIQUE REFERENCES warehouses(id),
  sort INTEGER NOT NULL DEFAULT 0
);

-- "Qo'shimcha xarajatlar": piece-wage types kept once (Quyish, Qopqoq yopish...)
-- with their rate per unit. A recipe picks them instead of typing a name and sum
-- every time; the amount added to the cost is the type's rate.
CREATE TABLE IF NOT EXISTS wage_types (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  amount REAL NOT NULL DEFAULT 0 CHECK (amount >= 0),
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS recipe_rates (
  id INTEGER PRIMARY KEY,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount >= 0),
  sort INTEGER NOT NULL DEFAULT 0
);

-- A technologist's shift: milk and materials are handed to them; tasks use them;
-- at the end the milk that is not accounted for is explained by reasons.
CREATE TABLE IF NOT EXISTS prod_shifts (
  id INTEGER PRIMARY KEY,
  uuid TEXT NOT NULL UNIQUE,
  number INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','approval','closed')),
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  close_data TEXT,
  close_doc_id INTEGER REFERENCES docs(id),
  approval_note TEXT,
  approved_by TEXT,
  note TEXT
);
CREATE TABLE IF NOT EXISTS prod_tasks (
  id INTEGER PRIMARY KEY,
  uuid TEXT NOT NULL UNIQUE,
  number INTEGER NOT NULL,
  shift_id INTEGER REFERENCES prod_shifts(id),
  recipe_id INTEGER REFERENCES recipes(id),
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','approval','done','cancelled')),
  plan TEXT,
  result TEXT,
  doc_id INTEGER REFERENCES docs(id),
  milk_qty REAL NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  done_at TEXT,
  approval_note TEXT,
  approved_by TEXT,
  cancel_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_prod_tasks_shift ON prod_tasks(shift_id);

-- "Partiya" cards: counts between the quyma and the accepted goods (erp/batches.js).
CREATE TABLE IF NOT EXISTS prod_batches (
  id INTEGER PRIMARY KEY,
  uuid TEXT NOT NULL UNIQUE,
  number INTEGER NOT NULL,
  part INTEGER NOT NULL DEFAULT 1,
  parent_id INTEGER REFERENCES prod_batches(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  stage_id INTEGER NOT NULL REFERENCES warehouses(id),
  recipe_id INTEGER REFERENCES recipes(id),
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','cancelled')),
  inputs TEXT NOT NULL,
  limit_note TEXT,
  note TEXT,
  user_id INTEGER REFERENCES users(id),
  created_by TEXT,
  created_at TEXT NOT NULL,
  accepted_by TEXT,
  accepted_at TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  result TEXT,
  cancel_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_prod_batches_status ON prod_batches(status);
CREATE TABLE IF NOT EXISTS prod_batch_steps (
  batch_id INTEGER NOT NULL REFERENCES prod_batches(id),
  stage_id INTEGER NOT NULL REFERENCES warehouses(id),
  sort INTEGER NOT NULL,
  qty REAL,
  user_id INTEGER REFERENCES users(id),
  workers TEXT,
  at TEXT,
  PRIMARY KEY (batch_id, stage_id)
);
CREATE TABLE IF NOT EXISTS prod_batch_log (
  id INTEGER PRIMARY KEY,
  uuid TEXT NOT NULL UNIQUE,
  batch_id INTEGER NOT NULL REFERENCES prod_batches(id),
  action TEXT NOT NULL,
  data TEXT,
  actor TEXT,
  at TEXT NOT NULL
);

-- Lot lineage: which lots went into a new lot. Used to pass a later cost change
-- (e.g. boiling loss found at the end of the shift) on to everything made from it.
CREATE TABLE IF NOT EXISTS lot_sources (
  lot_id INTEGER NOT NULL REFERENCES lots(id),
  source_lot_id INTEGER NOT NULL REFERENCES lots(id),
  qty REAL NOT NULL,
  doc_id INTEGER REFERENCES docs(id)
);
CREATE INDEX IF NOT EXISTS idx_lot_sources_src ON lot_sources(source_lot_id);

-- ---------------------------------------------------------------- stages (stage 10)
-- A stage is a warehouse (warehouses.is_stage = 1) with its own settings: type
-- 'change' (the product changes: a recipe, materials, limits, piece rate) or 'keep'
-- (the same product moves on, optionally with a piece rate per unit). The order of
-- stages is warehouses.sort. Each product has a production map: the stages it goes
-- through, in that order; a stage that is off is skipped. Only finished products
-- have one ("Tex karta"); a 'change' stage there names its recipe (recipe_id): the
-- quyma recipe for production, the pouring / packing / reprocessing recipe.
CREATE TABLE IF NOT EXISTS product_stages (
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  stage_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, stage_id)
);
-- Stock taken from below zero (at an estimated cost) and what was made from it.
-- When the warehouse receives the real goods, the gap between the real and the
-- estimated cost is passed on to that lot (and on down the chain), not left as a
-- variance: every product ends at its real cost.
CREATE TABLE IF NOT EXISTS neg_links (
  id INTEGER PRIMARY KEY,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty REAL NOT NULL,
  open_qty REAL NOT NULL,
  est_cost REAL NOT NULL,
  lot_id INTEGER REFERENCES lots(id),
  doc_id INTEGER REFERENCES docs(id)
);
CREATE INDEX IF NOT EXISTS idx_neg_links ON neg_links(warehouse_id, product_id, open_qty);
-- Reja: the production plan per day (finished products only).
CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL UNIQUE,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS plan_lines (
  plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty REAL NOT NULL,
  PRIMARY KEY (plan_id, product_id)
);
-- Which collector shifts' milk a technologist shift counted ("Qabul qilingan sut"):
-- each collector shift once.
CREATE TABLE IF NOT EXISTS prod_shift_milk (
  shift_id INTEGER PRIMARY KEY REFERENCES shifts(id),
  prod_shift_id INTEGER NOT NULL REFERENCES prod_shifts(id)
);

-- ---------------------------------------------------------------- sales (stage 4)
-- Sales and returns were taken out of Yaya 2.0 (they return in stages 11-12 with
-- distribution). The tables stay so old data is kept; nothing writes to them now.
CREATE TABLE IF NOT EXISTS customer_types (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
-- Customer balance = opening_balance + party entries (positive = the customer owes us).
-- expired_policy: does a return of expired goods reduce what they owe (reduce) or not (keep).
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  type_id INTEGER REFERENCES customer_types(id),
  address TEXT,
  note TEXT,
  opening_balance REAL NOT NULL DEFAULT 0,
  expired_policy TEXT NOT NULL DEFAULT 'reduce' CHECK (expired_policy IN ('reduce','keep')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Selling prices. scope: 'base' (everyone), 't:<type id>' (a customer type) or
-- 'c:<customer id>' (one customer). The most specific one wins.
CREATE TABLE IF NOT EXISTS product_prices (
  product_id INTEGER NOT NULL REFERENCES products(id),
  scope TEXT NOT NULL,
  price REAL NOT NULL CHECK (price >= 0),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT,
  PRIMARY KEY (product_id, scope)
);
-- Return types: each sends the goods to its own warehouse; expired = 1 follows the
-- customer's expired_policy for the money.
CREATE TABLE IF NOT EXISTS return_types (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  warehouse_id INTEGER REFERENCES warehouses(id),
  expired INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS payment_methods (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
-- Cashboxes and who holds them. A seller's money goes to their own cashbox;
-- moving it to the main cashbox comes with the finance stage.
CREATE TABLE IF NOT EXISTS cashboxes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  is_main INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS cashbox_keepers (
  cashbox_id INTEGER NOT NULL REFERENCES cashboxes(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (cashbox_id, user_id)
);
-- The cash ledger: money in (+) and out (-) of a cashbox, always from a document.
CREATE TABLE IF NOT EXISTS cash_entries (
  id INTEGER PRIMARY KEY,
  cashbox_id INTEGER NOT NULL REFERENCES cashboxes(id),
  amount REAL NOT NULL,
  method_id INTEGER REFERENCES payment_methods(id),
  doc_id INTEGER REFERENCES docs(id),
  kind TEXT,
  note TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_cash_box ON cash_entries(cashbox_id, at);
CREATE INDEX IF NOT EXISTS idx_party ON party_entries(party_type, party_id);

-- ---------------------------------------------------------------- finance (stage 6)
-- Suppliers of raw materials, containers, services. Balance = opening_balance +
-- party entries; positive = we owe them.
CREATE TABLE IF NOT EXISTS vendors (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  note TEXT,
  opening_balance REAL NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------- workplace (stage 7)
-- A monoblock shared by several people. Paired once with a one-time code; then it
-- holds its own secret (only its SHA-256 is kept here). People sign in on it by
-- picking their name and typing their PIN — no device slot is used.
CREATE TABLE IF NOT EXISTS kiosks (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT UNIQUE,
  pair_code TEXT,
  pair_expires TEXT,
  idle_minutes INTEGER NOT NULL DEFAULT 2,
  active INTEGER NOT NULL DEFAULT 1,
  last_seen_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- The secrets of the devices paired to a monoblock with its permanent code (several
-- computers may use the same code; unpairing removes them all). Only SHA-256 is kept.
CREATE TABLE IF NOT EXISTS kiosk_tokens (
  token_hash TEXT PRIMARY KEY,
  kiosk_id INTEGER NOT NULL REFERENCES kiosks(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Who may sign in on a monoblock (none listed = everyone with a PIN).
CREATE TABLE IF NOT EXISTS kiosk_users (
  kiosk_id INTEGER NOT NULL REFERENCES kiosks(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (kiosk_id, user_id)
);

-- Conditional output limits of a recipe: when all the listed products are among a
-- task's inputs (e.g. an alternative starter, or added cream), this range applies
-- instead of the recipe's own (for the recipe's base batch, scaled like it).
CREATE TABLE IF NOT EXISTS recipe_limits (
  id INTEGER PRIMARY KEY,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  name TEXT,
  product_ids TEXT NOT NULL,
  out_min REAL,
  out_max REAL,
  sort INTEGER NOT NULL DEFAULT 0
);

-- ---------------------------------------------------------------- sales (stage 11)
-- A vehicle (mashina) is a warehouse of kind 'vehicle'. One agent drives it at a
-- time (agent_id); who drove it when is kept in vehicle_agents, so reports can go
-- by vehicle or by agent.
CREATE TABLE IF NOT EXISTS vehicles (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  plate TEXT,
  warehouse_id INTEGER REFERENCES warehouses(id),
  agent_id INTEGER REFERENCES users(id),
  note TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS vehicle_agents (
  id INTEGER PRIMARY KEY,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  from_at TEXT NOT NULL DEFAULT (datetime('now')),
  to_at TEXT,
  set_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_vehicle_agents ON vehicle_agents(vehicle_id, from_at);
-- An order (buyurtma): what a shop wants on a delivery date. One active order per
-- shop and date. uuid comes from the agent's phone, so an offline re-send never
-- makes a second order. suggested = what the system suggested (for the report).
CREATE TABLE IF NOT EXISTS sales_orders (
  id INTEGER PRIMARY KEY,
  uuid TEXT NOT NULL UNIQUE,
  number INTEGER NOT NULL,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  agent_id INTEGER REFERENCES users(id),
  delivery_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','loaded','delivered','partial','cancelled')),
  note TEXT,
  source TEXT,
  created_by TEXT,
  created_by_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT,
  updated_at TEXT,
  cancelled_by TEXT,
  cancelled_at TEXT,
  cancel_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_sales_orders_day ON sales_orders(delivery_date, status);
CREATE INDEX IF NOT EXISTS idx_sales_orders_shop ON sales_orders(customer_id, delivery_date);
CREATE TABLE IF NOT EXISTS sales_order_lines (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty REAL NOT NULL,
  suggested REAL,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sales_order_lines ON sales_order_lines(order_id);
-- A load (yuklama): the morning hand-over Ombor → an agent's vehicle. doc_ids: its
-- transfer documents (one per source warehouse); the status follows them.
CREATE TABLE IF NOT EXISTS sales_loads (
  id INTEGER PRIMARY KEY,
  uuid TEXT NOT NULL UNIQUE,
  number INTEGER NOT NULL,
  day TEXT NOT NULL,
  agent_id INTEGER NOT NULL REFERENCES users(id),
  vehicle_id INTEGER REFERENCES vehicles(id),
  doc_ids TEXT,
  status TEXT NOT NULL DEFAULT 'sent',
  note TEXT,
  reject_reason TEXT,
  created_by TEXT,
  created_by_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  accepted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sales_loads_day ON sales_loads(day, agent_id);
-- A visit (tashrif): what the agent did in a shop on a day — returns, sale, payment
-- (each its own document) or "no visit" with a reason. uuid from the phone.
CREATE TABLE IF NOT EXISTS sales_visits (
  id INTEGER PRIMARY KEY,
  uuid TEXT NOT NULL UNIQUE,
  number INTEGER NOT NULL,
  day TEXT NOT NULL,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  agent_id INTEGER REFERENCES users(id),
  vehicle_id INTEGER REFERENCES vehicles(id),
  order_id INTEGER REFERENCES sales_orders(id),
  status TEXT NOT NULL CHECK (status IN ('done','skipped','cancelled')),
  skip_reason TEXT,
  return_doc INTEGER REFERENCES docs(id),
  sale_doc INTEGER REFERENCES docs(id),
  pay_doc INTEGER REFERENCES docs(id),
  returns_sum REAL NOT NULL DEFAULT 0,
  sale_sum REAL NOT NULL DEFAULT 0,
  paid_cash REAL NOT NULL DEFAULT 0,
  paid_card REAL NOT NULL DEFAULT 0,
  paid_bank REAL NOT NULL DEFAULT 0,
  debt_before REAL,
  debt_after REAL,
  note TEXT,
  at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sales_visits ON sales_visits(day, agent_id);
CREATE INDEX IF NOT EXISTS idx_sales_visits_shop ON sales_visits(customer_id, day);
-- Customers of ordinary sales (shaxslar). Balance = opening_balance + party
-- entries ('person'); positive = the customer owes us.
CREATE TABLE IF NOT EXISTS persons (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  note TEXT,
  opening_balance REAL NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- The evening: the agent sends the vehicle's goods back to the warehouse (the
-- storekeeper accepts or rejects) and hands the cash over (the cashier accepts or
-- rejects). Nothing is counted by hand. doc_ids: the transfers of a return.
CREATE TABLE IF NOT EXISTS sales_evenings (
  id INTEGER PRIMARY KEY,
  uuid TEXT NOT NULL UNIQUE,
  number INTEGER NOT NULL,
  day TEXT NOT NULL,
  agent_id INTEGER NOT NULL REFERENCES users(id),
  vehicle_id INTEGER REFERENCES vehicles(id),
  doc_ids TEXT,
  lines TEXT,
  status TEXT NOT NULL DEFAULT 'sent',
  reject_reason TEXT,
  decided_by TEXT,
  decided_at TEXT,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sales_handovers (
  id INTEGER PRIMARY KEY,
  uuid TEXT NOT NULL UNIQUE,
  number INTEGER NOT NULL,
  day TEXT NOT NULL,
  agent_id INTEGER NOT NULL REFERENCES users(id),
  amount REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'sent',
  reject_reason TEXT,
  decided_by TEXT,
  decided_at TEXT,
  doc_id INTEGER REFERENCES docs(id),
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- The agent's expenses (agentexp.js): sent -> accepted / rejected by the cashier; cancelled.
CREATE TABLE IF NOT EXISTS agent_expenses (
  id INTEGER PRIMARY KEY,
  uuid TEXT NOT NULL UNIQUE,
  number INTEGER NOT NULL,
  day TEXT NOT NULL,
  agent_id INTEGER NOT NULL REFERENCES users(id),
  type_id INTEGER NOT NULL REFERENCES cash_types(id),
  amount REAL NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'sent',
  reject_reason TEXT,
  decided_by TEXT,
  decided_at TEXT,
  doc_id INTEGER REFERENCES docs(id),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_agent_expenses ON agent_expenses(agent_id, day);
-- A shop's card / bank payment taken by an agent (2026-12-22): waits for the leader like cash
-- handed over. Until accepted it is off the shop's debt and the main cashbox; accepted, it is
-- booked at the payment's moment (shopdocs.js decideNoncash).
CREATE TABLE IF NOT EXISTS shop_noncash (
  id INTEGER PRIMARY KEY,
  doc_id INTEGER NOT NULL UNIQUE REFERENCES docs(id),
  agent_id INTEGER NOT NULL REFERENCES users(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  card REAL NOT NULL DEFAULT 0,
  bank REAL NOT NULL DEFAULT 0,
  at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'sent',
  reject_reason TEXT,
  decided_by TEXT,
  decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_shop_noncash ON shop_noncash(status, agent_id);
-- Push xabarlar (push.js): one row a message to one agent; ref = once only
CREATE TABLE IF NOT EXISTS agent_push (
  id INTEGER PRIMARY KEY,
  agent_id INTEGER NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  text TEXT NOT NULL,
  go TEXT,
  ref TEXT NOT NULL,
  skip_device TEXT,
  at TEXT NOT NULL,
  read_at TEXT,
  cleared_at TEXT,
  fcm_at TEXT,
  UNIQUE (agent_id, ref)
);
CREATE INDEX IF NOT EXISTS idx_agent_push ON agent_push(agent_id, cleared_at);
CREATE TABLE IF NOT EXISTS push_broadcasts (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  text TEXT NOT NULL,
  agents TEXT,
  repeat TEXT NOT NULL DEFAULT 'once',
  at TEXT,
  send_at TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  sent INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS push_tokens (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  device_id TEXT,
  updated_at TEXT NOT NULL
);
-- Avto yangilanish (src/updates.js): the phones that asked for an update, and what each agent's app runs
CREATE TABLE IF NOT EXISTS ota_clients (
  client_id TEXT PRIMARY KEY,
  runtime TEXT,
  current_update TEXT,
  embedded_update TEXT,
  offered TEXT,
  fatal TEXT,
  fatal_at TEXT,
  seen_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_app (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  version TEXT,
  runtime TEXT,
  update_id TEXT,
  seen_at TEXT NOT NULL
);
-- "Foydani olish" (agentexp.js): the agent's own profit taken out of their own cashbox.
CREATE TABLE IF NOT EXISTS agent_profit_takes (
  id INTEGER PRIMARY KEY,
  uuid TEXT NOT NULL UNIQUE,
  number INTEGER NOT NULL,
  day TEXT NOT NULL,
  at TEXT NOT NULL,
  agent_id INTEGER NOT NULL REFERENCES users(id),
  amount REAL NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'done',
  cancel_reason TEXT,
  cancelled_by TEXT,
  cancelled_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_agent_profit_takes ON agent_profit_takes(agent_id, day);
-- the agent's own write-offs of goods and crates (agentwo.js)
CREATE TABLE IF NOT EXISTS agent_writeoffs (
  id INTEGER PRIMARY KEY,
  uuid TEXT NOT NULL UNIQUE,
  number INTEGER NOT NULL,
  agent_id INTEGER NOT NULL REFERENCES users(id),
  day TEXT NOT NULL,
  at TEXT NOT NULL,
  reason TEXT NOT NULL,
  note TEXT,
  doc_id INTEGER REFERENCES docs(id),
  crates INTEGER NOT NULL DEFAULT 0,
  crate_price REAL NOT NULL DEFAULT 0,
  goods_sum REAL NOT NULL DEFAULT 0,
  crate_sum REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'done',
  cancelled_by TEXT,
  cancelled_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_agent_writeoffs ON agent_writeoffs(agent_id, day);
-- Inventar (shopinv.js): the company's things in shops; the price is for information only
CREATE TABLE IF NOT EXISTS inv_types (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  price REAL,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- the agent's requests to put / take one (waiting → approved / rejected / cancelled) and the
-- admin's direct changes (approved at once, agent_id NULL)
CREATE TABLE IF NOT EXISTS inv_requests (
  id INTEGER PRIMARY KEY,
  uuid TEXT UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  agent_id INTEGER REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('put','take')),
  type_id INTEGER REFERENCES inv_types(id),
  note TEXT,
  status TEXT NOT NULL DEFAULT 'waiting',
  reject_reason TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT,
  decided_at TEXT,
  decided_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_inv_requests ON inv_requests(customer_id, status);
-- Ishni to'xtatish (konstruktor 14): the agent stops working with a shop at a visit (no next
-- order); the leader approves (the shop is marked stopped) or rejects
CREATE TABLE IF NOT EXISTS shop_stops (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  agent_id INTEGER REFERENCES users(id),
  visit_id INTEGER REFERENCES sales_visits(id),
  day TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting',
  reject_reason TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_shop_stops ON shop_stops(customer_id, status);
CREATE TABLE IF NOT EXISTS sales_load_lines (
  id INTEGER PRIMARY KEY,
  load_id INTEGER NOT NULL REFERENCES sales_loads(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty REAL NOT NULL,
  order_qty REAL NOT NULL DEFAULT 0,
  reserve_qty REAL NOT NULL DEFAULT 0
);
-- Price types ("Narxlar", see prices.js): target 'layer' / 'customers' / 'default';
-- targets: JSON list of keys ('shops', 'shop_type:<id>', 'staff', 'vendors',
-- 'households', 'c:<shop id>', 'p:<person id>').
CREATE TABLE IF NOT EXISTS price_types (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT 'layer',
  targets TEXT NOT NULL DEFAULT '[]',
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  price_edit INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT
);
-- The price of each product in a price type; on_sale = "Sotuvda mavjud" (needs a price).
CREATE TABLE IF NOT EXISTS price_type_items (
  price_type_id INTEGER NOT NULL REFERENCES price_types(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  price REAL,
  on_sale INTEGER NOT NULL DEFAULT 0,
  min_price REAL,
  max_price REAL,
  PRIMARY KEY (price_type_id, product_id)
);
-- Kontragentlar (counterparties.js): one card for a person who is several of
-- customer / staff / agent / supplier / household (each points here with cp_id).
CREATE TABLE IF NOT EXISTS counterparties (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  lat REAL,
  lng REAL,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- 2-narx (agent → shop): the company's minimum, maximum and recommended price per
-- product, and whether it is sold to shops at all (docs/AGENT_ILOVA.md).
CREATE TABLE IF NOT EXISTS agent_prices (
  product_id INTEGER PRIMARY KEY REFERENCES products(id),
  min_price REAL,
  max_price REAL,
  price REAL,
  on_sale INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT
);
-- A shop's own 2-narx, set by its agent inside the company's range (no row: the standard price).
CREATE TABLE IF NOT EXISTS shop_prices (
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  price REAL NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT,
  PRIMARY KEY (customer_id, product_id)
);
-- New crates into the warehouse ('in') and lost / broken ones written off ('out'); loads and
-- returns carry their own crate numbers (sales_loads.crates, sales_evenings.crates).
CREATE TABLE IF NOT EXISTS crate_moves (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('in','out')),
  qty INTEGER NOT NULL CHECK (qty > 0),
  note TEXT,
  at TEXT NOT NULL,
  by TEXT
);
-- The agent's own standard 2-narx (for themself and their shops, inside the range); none = the company's.
CREATE TABLE IF NOT EXISTS agent_std_prices (
  agent_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  price REAL NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT,
  PRIMARY KEY (agent_id, product_id)
);
CREATE TABLE IF NOT EXISTS agent_std_log (
  id INTEGER PRIMARY KEY,
  agent_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL REFERENCES products(id),
  old_price REAL,
  new_price REAL,
  at TEXT NOT NULL,
  by TEXT
);
CREATE INDEX IF NOT EXISTS idx_agent_std_log ON agent_std_log(agent_id, at);
-- Each agent's own prices (2026-12-19): the 1-narx (company → agent) and the 2-narx (agent →
-- shop: standard, min, max), each with its own "Sotuvda mavjud". agent_prices and
-- agent_std_prices above are what it was filled from once; nothing reads them now.
CREATE TABLE IF NOT EXISTS agent_product_prices (
  agent_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  price1 REAL,
  on_sale1 INTEGER NOT NULL DEFAULT 0,
  min_price REAL,
  max_price REAL,
  price2 REAL,
  on_sale2 INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT,
  PRIMARY KEY (agent_id, product_id)
);
-- Every change of a price: 'agent' (the 1-narx of an agent), 'shop' (a shop's 2-narx).
CREATE TABLE IF NOT EXISTS price_log (
  id INTEGER PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('agent','shop')),
  ref_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL REFERENCES products(id),
  old_price REAL,
  new_price REAL,
  at TEXT NOT NULL,
  by TEXT
);
CREATE INDEX IF NOT EXISTS idx_price_log ON price_log(scope, ref_id, at);
-- Per-agent rules set by the company: the credit limit (only warns the admin) and
-- whether the shop return limit applies to this agent.
CREATE TABLE IF NOT EXISTS agent_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  credit_limit REAL,
  return_limit_off INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT
);
-- Shop regions (Hududlar): chosen from this list, in this order.
CREATE TABLE IF NOT EXISTS regions (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
`;

// New columns on the existing products table (the milk products keep kind = 'milk').
export const PRODUCT_COLUMNS = [['photo', 'TEXT'], 
  ['kind', "TEXT NOT NULL DEFAULT 'milk'"],
  ['sku', 'TEXT'],
  ['barcode', 'TEXT'],
  ['category', 'TEXT'],
  ['netto_g', 'REAL'],
  // Quyish / Qadoqlash limitlari: the lightest and heaviest one unit may come out, grams
  ['unit_min_g', 'REAL'],
  ['unit_max_g', 'REAL'],
  ['brutto_g', 'REAL'],
  ['volume', 'REAL'],
  ['volume_unit', 'TEXT'],
  ['shape', 'TEXT'],
  ['shelf_life_hours', 'REAL'],
  ['dwell_hours', 'REAL'],
  ['note', 'TEXT'],
  // Variants (stage 10): a parent ("Zakvaska", has_variants = 1, holds no stock) and
  // its variants ("Zakvaska / 499": parent_id, variant), each a product of its own.
  ['parent_id', 'INTEGER REFERENCES products(id)'],
  ['variant', 'TEXT'],
  ['has_variants', 'INTEGER NOT NULL DEFAULT 0'],
  // Yashikdagi soni: how many of it (in its own unit) one box holds — erp/box.js
  ['box_qty', 'INTEGER'],
  // Tex karta "Partiya": 'open' (Ochiq) = its quyma shows to the pourer / packer by itself;
  // 'stock' (Ombordan) = they take it from the stock themselves, behind "+ Qo'shish"
  ['batch_from', "TEXT NOT NULL DEFAULT 'open'"],
];

// Added to lots: qty0 = quantity the lot was created with; provisional = cost not
// final yet (the technologist's shift is still open); shift_id = that shift.
// status: 'new' (Yangi) or 'expired' (Muddati o'tgan — returned from a shop).
// extra_cost: the part of unit_cost that is extra costs (pouring, capping... piece wages), per unit
export const LOT_COLUMNS = [['qty0', 'REAL'], ['provisional', 'INTEGER NOT NULL DEFAULT 0'], ['shift_id', 'INTEGER'], ['status', "TEXT NOT NULL DEFAULT 'new'"], ['extra_cost', 'REAL NOT NULL DEFAULT 0']];
// Added to stock_reasons: section = where the reason is offered (warehouse, tech =
// technologist, pour, reprocess); effect = cost (raises the batch cost), company
// (expense) or staff (the person pays); limit = limit_qty per limit_base of milk used.
export const REASON_COLUMNS = [['section', "TEXT NOT NULL DEFAULT 'warehouse'"], ['effect', 'TEXT'], ['limit_qty', 'REAL'], ['limit_base', 'REAL'], ['pnl', 'INTEGER NOT NULL DEFAULT 1']];
export const REASON_SECTIONS = { warehouse: 'Ombor', tech: 'Texnolog', reprocess: 'Qayta ishlash' };
export const REASON_EFFECTS = { cost: 'Tannarxga (partiya qimmatlashadi)', company: 'Kompaniya xarajatiga', staff: 'Xodim hisobiga' };

export const PRODUCT_KINDS = {
  milk: "Yig'uvchilar suti (yog'li / yog'siz)",
  main_raw: 'Asosiy xomashyo (sut)',
  raw: 'Xomashyo',
  semi: 'Yarim tayyor (quyma)',
  pack: 'Idish / tara',
  label: 'Etiketka',
  finished: 'Tayyor mahsulot',
  recycled: 'Qayta ishlangan',
  other: 'Boshqa',
};

export const WAREHOUSE_KINDS = {
  vehicle: 'Mashina (agent)',
  raw_milk: 'Sut ombori',
  raw: 'Xomashyo ombori',
  pack: 'Idish ombori',
  incubator: 'Issiqxona',
  finished: 'Tayyor mahsulot ombori',
  expired: 'Muddati o\'tganlar ombori',
  recycle: 'Qayta ishlash',
  general: 'Boshqa',
  stage: 'Bosqich',
};

// The production map's stages, created once (names, order and settings can be
// changed later; new stages can be added between them).
export const STAGE_TYPES = { change: "O'zgaradigan", keep: "O'zgarmas" };
export const STAGE_SEED = [
  ['produce', 'Ishlab chiqarish', 'change'],
  ['prep', 'Tayyorlash', 'change'],
  ['pour', 'Quyish', 'change'],
  ['pack', 'Qadoqlash', 'change'],
  ['incubator', 'Issiqxona', 'keep'],
  ['cold', 'Sovuqxona', 'keep'],
  ['cap', 'Qopqoq yopish', 'keep'],
  ['finished', 'Tayyor mahsulot ombori', 'keep'],
  ['returns', 'Vozvrat ombori', 'keep'],
  ['reprocess_ok', 'Yaroqli qayta ishlash', 'change'],
];

// "Tayyorlash" (2026-12-25) joins a system that already has its stages, right after Ishlab chiqarish.
export function ensurePrepStage(db) {
  if (!db.prepare('SELECT 1 FROM warehouses WHERE is_stage = 1 LIMIT 1').get() || db.prepare("SELECT 1 FROM warehouses WHERE stage_code = 'prep'").get()) return;
  const after = db.prepare("SELECT sort FROM warehouses WHERE stage_code = 'produce' AND is_stage = 1").get()?.sort ?? 0;
  db.prepare("INSERT INTO warehouses (name, kind, is_stage, stage_code, stage_type, sort, allow_negative, warn_negative) VALUES ('Tayyorlash', 'stage', 1, 'prep', 'change', ?, 1, 1)").run(after + 5);
}

export const SHAPES = { round: 'Dumaloq', rect: 'To\'rtburchak', other: 'Boshqa' };

const SEED_UNITS = [['kg', 'kg', 3], ['gramm', 'g', 0], ['litr', 'l', 3], ['dona', 'dona', 0]];
const SEED_REASONS = [['Singan', 'company'], ['Yo\'qolgan', 'company'], ['To\'kilgan', 'staff'], ['Muddati o\'tgan', 'company'], ['Boshqa', 'company']];

// Once (2026-12-16): the one range for all (netto −10 / +20 g) became each product's own limit;
// the products start with what the old range allowed them, so nobody is left without a limit.
export function migrateUnitLimits(db) {
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'unit_limits'").get()) return;
  for (const code of ['pour', 'pack']) {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(`${code}_limit`);
    const { minus, plus } = row ? JSON.parse(row.value) ?? {} : { minus: 10, plus: 20 };
    const g = (x) => (x > 0 ? Math.round(x * 1000) / 1000 : null);
    for (const p of db.prepare(`SELECT DISTINCT p.id, p.netto_g FROM products p JOIN product_stages ps ON ps.product_id = p.id JOIN warehouses w ON w.id = ps.stage_id
      WHERE w.stage_code = ? AND p.netto_g > 0 AND p.unit_min_g IS NULL AND p.unit_max_g IS NULL`).all(code)) {
      db.prepare('UPDATE products SET unit_min_g = ?, unit_max_g = ? WHERE id = ?').run(minus == null ? null : g(p.netto_g - minus), plus == null ? null : g(p.netto_g + plus), p.id);
    }
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('unit_limits', '1')").run();
  db.prepare("DELETE FROM settings WHERE key IN ('pour_limit', 'pack_limit')").run();
}

export function setupErp(db, addColumn) {
  migratePnlLines(db);
  db.exec(ERP_SCHEMA);
  db.exec(OPS_SCHEMA);
  db.exec(SHOP_LOG_SCHEMA);
  db.exec(SUP_SCHEMA);
  for (const [c, def] of PRODUCT_COLUMNS) addColumn('products', c, def);
  for (const [c, def] of LOT_COLUMNS) addColumn('lots', c, def);
  for (const [c, def] of REASON_COLUMNS) addColumn('stock_reasons', c, def);
  // Whether the worker's screen shows suggested quantities (grey numbers): per
  // recipe ("tavsiya") and per day's plan (the plan as a suggestion).
  // Tranzaksiya turlari: a "Boshqa" type writes to profit and loss only while this is on
  // (Daromad moddasi for Kirim, Xarajat moddasi for Chiqim); old types keep writing.
  addColumn('cash_types', 'pnl', 'INTEGER NOT NULL DEFAULT 1');
  // a Chiqim type the agent may write an expense with
  addColumn('cash_types', 'agent', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('customers', 'app_uuid', 'TEXT'); // a shop added in the agent app: a re-sent request is the same shop
  addColumn('customers', 'photo', 'TEXT'); // the shop's photo (images.js)
  addColumn('customers', 'inv_type_id', 'INTEGER'); // Inventar standing in the shop (shopinv.js)
  addColumn('customers', 'inv_at', 'TEXT');
  addColumn('customers', 'stopped_at', 'TEXT'); // Ishni to'xtatish approved (shop_stops)
  addColumn('customers', 'stop_reason', 'TEXT');
  // a shop an agent added while "do'kon tasdiqlanadi" is on: 'waiting' / 'rejected' (and not active) until the panel decides
  for (const [c, d] of [['approval', 'TEXT'], ['approval_note', 'TEXT'], ['approval_at', 'TEXT'], ['approval_by', 'TEXT']]) addColumn('customers', c, d);
  addColumn('sales_loads', 'crates', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('sales_evenings', 'crates', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('recipes', 'suggest', 'INTEGER NOT NULL DEFAULT 1');
  addColumn('plans', 'suggest', 'INTEGER NOT NULL DEFAULT 1');
  addColumn('recipe_rates', 'wage_type_id', 'INTEGER REFERENCES wage_types(id)');
  // Existing hand-typed rates become wage types once (same name → one type).
  for (const r of db.prepare('SELECT DISTINCT name FROM recipe_rates WHERE wage_type_id IS NULL').all()) {
    const amt = db.prepare('SELECT amount FROM recipe_rates WHERE name = ? AND wage_type_id IS NULL ORDER BY id DESC LIMIT 1').get(r.name).amount;
    db.prepare('INSERT OR IGNORE INTO wage_types (name, amount) VALUES (?, ?)').run(r.name, amt);
    db.prepare('UPDATE recipe_rates SET wage_type_id = (SELECT id FROM wage_types WHERE name = ?) WHERE name = ? AND wage_type_id IS NULL').run(r.name, r.name);
  }
  migrateRecipeKinds(db);
  migrateVisitStatus(db);
  addColumn('recipes', 'max_minutes', 'REAL');
  // A Partiya card outside its weight limit: 'wait' (the leader decides), 'ok', 'rejected'
  addColumn('prod_batches', 'limit_state', 'TEXT');
  addColumn('prod_batches', 'limit_by', 'TEXT');
  addColumn('prod_batches', 'limit_answer', 'TEXT');
  // Reprocessing outputs (stage 5): quantity per input unit (NULL = the input's netto
  // weight in kg), allowed range per unit, and which output is the container.
  for (const [c, def] of [['per_unit', 'REAL'], ['min_per_unit', 'REAL'], ['max_per_unit', 'REAL'], ['is_container', 'INTEGER NOT NULL DEFAULT 0']]) addColumn('recipe_outputs', c, def);
  // Ajratish (2026-12-05): each output's allowed range in kg for the base batch (optional).
  for (const c of ['out_min', 'out_max']) addColumn('recipe_outputs', c, 'REAL');
  // the main separation's allowed cream share of the separated milk, percent (optional)
  for (const c of ['cream_min_pct', 'cream_max_pct']) addColumn('recipes', c, 'REAL');
  // Sales (stage 4): the customer of a sale / return / payment, and the price of a line.
  addColumn('docs', 'customer_id', 'INTEGER REFERENCES customers(id)');
  addColumn('doc_lines', 'price', 'REAL');
  addColumn('doc_lines', 'price1', 'REAL'); // the agent's 1-narx when they sold to / took back from a shop
  // Finance (stage 6): the vendor of a purchase / payment; each person's fixed salary,
  // the day of the month it is earned, and since when (no back pay before that).
  addColumn('docs', 'vendor_id', 'INTEGER REFERENCES vendors(id)');
  addColumn('users', 'salary', 'REAL');
  addColumn('users', 'salary_day', 'INTEGER');
  addColumn('users', 'salary_since', 'TEXT');
  // Workplace (stage 7): a short PIN to sign in on a shared monoblock (bcrypt hash).
  addColumn('users', 'pin_hash', 'TEXT');
  // Household payments (milk collection) leave a cashbox like any other payment.
  addColumn('payments', 'cashbox_id', 'INTEGER REFERENCES cashboxes(id)');
  addColumn('cash_entries', 'payment_id', 'INTEGER REFERENCES payments(id)');
  // Stage 10: stages are warehouses; recipes belong to a stage; tasks name their
  // stage and the person who did them; the monoblock is only for people marked so.
  for (const [c, def] of [['is_stage', 'INTEGER NOT NULL DEFAULT 0'], ['stage_code', 'TEXT'], ['stage_type', 'TEXT'], ['piece_rate', 'REAL']]) addColumn('warehouses', c, def);
  addColumn('warehouses', 'deleted', 'INTEGER NOT NULL DEFAULT 0'); // O'chirilgan: hidden, kept only for its history
  addColumn('recipes', 'stage_id', 'INTEGER REFERENCES warehouses(id)');
  migrateProdTasks(db);
  addColumn('prod_tasks', 'stage_id', 'INTEGER REFERENCES warehouses(id)');
  addColumn('prod_tasks', 'user_id', 'INTEGER REFERENCES users(id)');
  addColumn('users', 'kiosk', 'INTEGER NOT NULL DEFAULT 0');
  // Tex karta: the recipe of each 'change' stage of a finished product.
  addColumn('product_stages', 'recipe_id', 'INTEGER REFERENCES recipes(id)');
  // Nomenclature flags: sold by weight too (semi / finished), usable as a raw material.
  addColumn('products', 'for_sale', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('products', 'as_raw', 'INTEGER NOT NULL DEFAULT 0');
  // Tex karta of a finished product: its container and label (pouring takes them;
  // Oxliq gives them back washed).
  addColumn('products', 'pack_id', 'INTEGER REFERENCES products(id)');
  addColumn('products', 'label_id', 'INTEGER REFERENCES products(id)');
  // the collector shifts chosen by an open technologist shift
  addColumn('prod_shifts', 'milk_shifts', 'TEXT');
  // Stage 11: shops (customers) get an owner, region, map point, agent, the next
  // visit date and a credit limit; cashboxes get a kind (main / seh / agent) and,
  // for an agent's cashbox, its agent.
  for (const [c, def] of [['owner', 'TEXT'], ['region', 'TEXT'], ['lat', 'REAL'], ['lng', 'REAL'], ['agent_id', 'INTEGER REFERENCES users(id)'],
    ['next_visit', 'TEXT'], ['credit_limit', 'REAL'], ['code', 'TEXT']]) addColumn('customers', c, def);
  addColumn('cashboxes', 'kind', 'TEXT');
  addColumn('cashboxes', 'allow_negative', 'INTEGER NOT NULL DEFAULT 0'); // may go below zero (cashlimit.js)
  addColumn('cashboxes', 'user_id', 'INTEGER REFERENCES users(id)');
  migratePartyTypes(db);
  // Mas'ul shaxs turlari: full (To'liq) / partial (Qisman, with its actions)
  for (const t of ['warehouse_keepers', 'cashbox_keepers']) {
    addColumn(t, 'kind', "TEXT NOT NULL DEFAULT 'full'");
    addColumn(t, 'actions', 'TEXT');
  }
  // ordinary sales: the customer (person) of a sale / return
  addColumn('docs', 'person_id', 'INTEGER REFERENCES persons(id)');
  for (const t of ['sales_evenings', 'sales_handovers']) {
    for (const [c, def] of [['status', "TEXT NOT NULL DEFAULT 'sent'"], ['reject_reason', 'TEXT'], ['decided_by', 'TEXT'], ['decided_at', 'TEXT']]) addColumn(t, c, def);
  }
  // 11.4: each vehicle keeps expired returns apart (its own warehouse)
  addColumn('vehicles', 'expired_warehouse_id', 'INTEGER REFERENCES warehouses(id)');
  db.prepare("UPDATE cashboxes SET kind = CASE WHEN is_main = 1 THEN 'main' ELSE 'other' END WHERE kind IS NULL").run();
  // Tex karta v2: pouring / packing recipes are made from the Tex karta (hidden, auto = 1);
  // the Quyish / Qadoqlash stage of a product names its piece wage type.
  addColumn('recipes', 'auto', 'INTEGER NOT NULL DEFAULT 0');
  // the separator cream the technologist entered during the shift ({ productId: qty }); posted at closing
  addColumn('prod_shifts', 'sep_input', 'TEXT');
  // "Omborda qoldirish": milk of this shift left in Sut ombori for the next shift, and the
  // shift whose left milk this shift took in ("Ombordan olindi")
  addColumn('prod_shifts', 'keep_qty', 'REAL');
  addColumn('prod_shifts', 'carry_from', 'INTEGER REFERENCES prod_shifts(id)');
  // Tayyorlash: the technologist's shift whose close counted this work's milk
  addColumn('prod_tasks', 'milk_shift_id', 'INTEGER REFERENCES prod_shifts(id)');
  addColumn('product_stages', 'wage_type_id', 'INTEGER REFERENCES wage_types(id)');
  // what is poured / packed when it is not the production stage's quyma (a bought product...)
  addColumn('product_stages', 'fill_id', 'INTEGER REFERENCES products(id)');
  seedErp(db);
  migrateTexV2(db);
  ensureReprocessStages(db);
  migrateStageRates(db);
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get()) { mergeFinishedWarehouse(db); snapshotKindPlaces(db); clearStageStock(db); clearMayizliMinus(db); clearStageLeftoversV1(db); }
  // a person's layer for prices (Xodim / Ta'minotchi / Xonadon); old prices → price types
  addColumn('persons', 'layer', 'TEXT');
  db.exec('CREATE TABLE IF NOT EXISTS person_merges (old_id INTEGER PRIMARY KEY, new_id INTEGER NOT NULL)'); // Kontragentlar → Birlashtirish
  for (const t of ['persons', 'users', 'vendors', 'suppliers']) addColumn(t, 'cp_id', 'INTEGER REFERENCES counterparties(id)');
  for (const [c, d] of [['address', 'TEXT'], ['lat', 'REAL'], ['lng', 'REAL']]) addColumn('counterparties', c, d);
  // staff / agents opened from Kontragentlar have no login until one is given (Xodimlar / Agentlar)
  addColumn('users', 'no_login', 'INTEGER NOT NULL DEFAULT 0');
  // "Xodim": a person of the company — their balance is kept, they show among the staff
  // (Balanslar → Xodimlar, payroll, "Kim bilan qildingiz"). Off for a shared login several
  // people use ("Foydalanuvchi" only): it signs in, but is nobody's balance.
  // agents' orders (2026-12-17): confirmed by the storekeeper / leader, the load it went with
  for (const [c, d] of [['confirmed_at', 'TEXT'], ['confirmed_by', 'TEXT'], ['load_id', 'INTEGER'], ['agent_lines', 'TEXT'],
    // the delivery day passed and it was never loaded (2026-12-27); was_confirmed: when it had been confirmed
    ['lapsed_at', 'TEXT'], ['was_confirmed', 'TEXT']]) addColumn('sales_orders', c, d);
  for (const [c, d] of [['next_order_id', 'INTEGER'], ['cancelled_at', 'TEXT'], ['cancelled_by', 'TEXT'], ['cancel_reason', 'TEXT']]) addColumn('sales_visits', c, d);
  addColumn('agent_settings', 'perms', 'TEXT');
  addColumn('push_broadcasts', 'audience', 'TEXT');
  addColumn('users', 'is_staff', 'INTEGER NOT NULL DEFAULT 1');
  setupCounterparties(db);
  migratePriceTypes(db);
  migratePrice2(db);
  migrateForSale(db);
  // the regions the shops already had become the list
  db.prepare("INSERT OR IGNORE INTO regions (name, sort) SELECT DISTINCT TRIM(region), 0 FROM customers WHERE region IS NOT NULL AND TRIM(region) <> ''").run();
}

// Stages 3 and 5 added recipe kinds ('pour', 'cap', 'reprocess'), 2026-12-05 'split' (Ajratish). A database created in stage 2 has
// the old CHECK on recipes.kind; SQLite cannot change a CHECK in place, so the table
// is rebuilt once (same rows, same ids; the tables pointing to it keep working).
export function migrateRecipeKinds(db) {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'recipes'").get()?.sql ?? '';
  if (!sql || sql.includes("'split'")) return;
  // The table as it is now (with every column added since: stage_id, auto, suggest...), only
  // the CHECK on kind replaced by today's list, so no column and no value is lost.
  const kinds = ERP_SCHEMA.match(/CHECK \(kind IN \('cook'[^)]*\)\)/)[0];
  const def = sql.replace(/CHECK\s*\(\s*kind\s+IN\s*\([^)]*\)\s*\)/, kinds)
    .replace(/^CREATE TABLE\s+(IF NOT EXISTS\s+)?["'`]?recipes["'`]?\s*\(/, 'CREATE TABLE IF NOT EXISTS recipes (');
  if (!def.startsWith('CREATE TABLE IF NOT EXISTS recipes (') || !def.includes("'split'")) throw new Error('recipes: the kind CHECK could not be migrated');
  const fk = db.pragma('foreign_keys', { simple: true });
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec(def.replace('CREATE TABLE IF NOT EXISTS recipes (', 'CREATE TABLE recipes_v3 ('));
      const keep = db.prepare('PRAGMA table_info(recipes_v3)').all().map((c) => c.name);
      const cols = db.prepare('PRAGMA table_info(recipes)').all().map((c) => c.name).filter((c) => keep.includes(c)).join(', ');
      db.exec(`INSERT INTO recipes_v3 (${cols}) SELECT ${cols} FROM recipes`);
      db.exec('DROP TABLE recipes');
      db.exec('ALTER TABLE recipes_v3 RENAME TO recipes');
    })();
  } finally {
    db.pragma(`foreign_keys = ${fk ? 'ON' : 'OFF'}`);
  }
}

// A visit can be cancelled (2026-12-17): the CHECK on its status gets 'cancelled' (the table is rebuilt once).
export function migrateVisitStatus(db) {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'sales_visits'").get()?.sql ?? '';
  if (!sql || sql.includes("'cancelled'")) return;
  const def = sql.replace("('done','skipped')", "('done','skipped','cancelled')").replace(/^CREATE TABLE\s+(IF NOT EXISTS\s+)?["'`]?sales_visits["'`]?\s*\(/, 'CREATE TABLE sales_visits_v2 (');
  if (!def.includes("'cancelled'") || !def.startsWith('CREATE TABLE sales_visits_v2 (')) throw new Error('sales_visits: the status CHECK could not be migrated');
  const cols = db.prepare('PRAGMA table_info(sales_visits)').all().map((c) => c.name).join(', ');
  db.transaction(() => {
    db.exec(def);
    db.exec(`INSERT INTO sales_visits_v2 (${cols}) SELECT ${cols} FROM sales_visits`);
    db.exec('DROP TABLE sales_visits');
    db.exec('ALTER TABLE sales_visits_v2 RENAME TO sales_visits');
    db.exec('CREATE INDEX IF NOT EXISTS idx_sales_visits ON sales_visits(day, agent_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_sales_visits_shop ON sales_visits(customer_id, day)');
  })();
}

// Stage 10: a task outside the technologist's stage has no shift, so prod_tasks.shift_id
// becomes optional (the table is rebuilt once, same rows and ids).
function migrateProdTasks(db) {
  const col = db.prepare('PRAGMA table_info(prod_tasks)').all().find((c) => c.name === 'shift_id');
  if (!col || !col.notnull) return;
  const def = ERP_SCHEMA.slice(ERP_SCHEMA.indexOf('CREATE TABLE IF NOT EXISTS prod_tasks ('), ERP_SCHEMA.indexOf('CREATE INDEX IF NOT EXISTS idx_prod_tasks_shift'));
  const fk = db.pragma('foreign_keys', { simple: true });
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec(def.replace('CREATE TABLE IF NOT EXISTS prod_tasks (', 'CREATE TABLE prod_tasks_v10 ('));
      const keep = db.prepare('PRAGMA table_info(prod_tasks_v10)').all().map((c) => c.name);
      const cols = db.prepare('PRAGMA table_info(prod_tasks)').all().map((c) => c.name).filter((c) => keep.includes(c)).join(', ');
      db.exec(`INSERT INTO prod_tasks_v10 (${cols}) SELECT ${cols} FROM prod_tasks`);
      db.exec('DROP TABLE prod_tasks');
      db.exec('ALTER TABLE prod_tasks_v10 RENAME TO prod_tasks');
      db.exec('CREATE INDEX IF NOT EXISTS idx_prod_tasks_shift ON prod_tasks(shift_id)');
    })();
  } finally {
    db.pragma(`foreign_keys = ${fk ? 'ON' : 'OFF'}`);
  }
}

// Stage 10: the stages exist once. Warehouses that already play a stage's part
// (incubator, finished goods, expired goods) become that stage, keeping their stock.
// Stage warehouses may go below zero (and warn): a worker may move more than the
// books say is there; the real goods settle it later at their real cost.
export function seedStages(db) {
  if (db.prepare('SELECT 1 FROM warehouses WHERE is_stage = 1 LIMIT 1').get()) return;
  const adopt = { incubator: 'incubator', finished: 'finished', returns: 'expired' };
  STAGE_SEED.forEach(([code, name, type], i) => {
    const old = adopt[code] && db.prepare('SELECT id FROM warehouses WHERE kind = ? AND active = 1 AND is_stage = 0 ORDER BY sort, id LIMIT 1').get(adopt[code]);
    if (old) {
      db.prepare('UPDATE warehouses SET is_stage = 1, stage_code = ?, stage_type = ?, sort = ?, allow_negative = 1, warn_negative = 1 WHERE id = ?').run(code, type, (i + 1) * 10, old.id);
    } else {
      db.prepare("INSERT INTO warehouses (name, kind, is_stage, stage_code, stage_type, sort, allow_negative, warn_negative) VALUES (?, 'stage', 1, ?, ?, ?, 1, 1)")
        .run(name, code, type, (i + 1) * 10);
    }
  });
  const stage = (code) => db.prepare('SELECT id FROM warehouses WHERE stage_code = ?').get(code)?.id;
  // Recipes go to their stage; capping has no recipe any more (it is a 'keep' stage).
  for (const [kind, code] of [['cook', 'produce'], ['separation', 'produce'], ['pour', 'pour'], ['pack', 'pack']]) {
    db.prepare('UPDATE recipes SET stage_id = ? WHERE kind = ? AND stage_id IS NULL').run(stage(code), kind);
  }
  db.prepare("UPDATE recipes SET active = 0 WHERE kind = 'cap'").run();
  // A product that is poured gets the usual map: production, pouring, incubator, cold room, capping, finished goods.
  const usual = ['produce', 'pour', 'incubator', 'cold', 'cap', 'finished'].map(stage);
  for (const r of db.prepare("SELECT DISTINCT product_id FROM recipes WHERE kind = 'pour' AND product_id IS NOT NULL").all()) {
    for (const st of usual) db.prepare('INSERT OR IGNORE INTO product_stages (product_id, stage_id) VALUES (?, ?)').run(r.product_id, st);
  }
  // The monoblock: whoever already has a PIN keeps using it.
  db.prepare('UPDATE users SET kiosk = 1 WHERE pin_hash IS NOT NULL').run();
}

// "Asosiy xomashyo" (stage 10, part 3): the raw materials every production recipe is
// built on — milk ("Yog'li sut", what all collected milk becomes) and skim milk from
// separation ("Yog'siz sut"); later water. The other materials of a recipe scale
// with their total. The old "Xom sut (ombor)" kind becomes this one; the raw-milk
// warehouse is called "Sut ombori".
export function seedMainRaw(db) {
  const legacy = db.prepare("SELECT id, name FROM products WHERE kind = 'raw_milk' ORDER BY active DESC, id LIMIT 1").get();
  if (legacy && !db.prepare("SELECT 1 FROM settings WHERE key = 'erp_milk_product'").get()) {
    db.prepare("INSERT INTO settings (key, value) VALUES ('erp_milk_product', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(legacy.id));
    if (legacy.name === 'Xom sut') db.prepare("UPDATE products SET name = 'Yog''li sut' WHERE id = ?").run(legacy.id);
  }
  db.prepare("UPDATE products SET kind = 'main_raw' WHERE kind = 'raw_milk'").run();
  // separation's "rest" output (skim milk) is a main raw material too
  db.prepare(`UPDATE products SET kind = 'main_raw' WHERE kind = 'raw' AND id IN
    (SELECT o.product_id FROM recipe_outputs o JOIN recipes r ON r.id = o.recipe_id WHERE r.kind = 'separation' AND o.cost_mode = 'rest')`).run();
  db.prepare("UPDATE warehouses SET name = 'Sut ombori' WHERE name = 'Xom sut ombori'").run();
}

// Tex karta (stage 10, part 2): only finished products have a production map, and
// each 'change' stage on it names its recipe. Existing maps get their recipes filled
// in where it is clear: the product's own pour / pack / reprocess recipe, and for
// production the cook recipe that makes the quyma the pour recipe uses. Production
// recipes never pay piece wages (only pouring, packing and capping do).
export function fillTexCards(db) {
  db.prepare("DELETE FROM product_stages WHERE product_id IN (SELECT id FROM products WHERE kind <> 'finished')").run();
  db.prepare("DELETE FROM recipe_rates WHERE recipe_id IN (SELECT id FROM recipes WHERE kind IN ('cook','separation'))").run();
  const rows = db.prepare(`SELECT ps.product_id, ps.stage_id, w.stage_code FROM product_stages ps JOIN warehouses w ON w.id = ps.stage_id
    WHERE ps.recipe_id IS NULL AND w.stage_type = 'change'`).all();
  const set = db.prepare('UPDATE product_stages SET recipe_id = ? WHERE product_id = ? AND stage_id = ?');
  for (const r of rows) {
    let rid = null;
    if (r.stage_code === 'produce') {
      const quyma = db.prepare(`SELECT l.product_id FROM recipe_lines l JOIN recipes rr ON rr.id = l.recipe_id JOIN products p ON p.id = l.product_id
        WHERE rr.product_id = ? AND rr.kind IN ('pour','pack') AND rr.active = 1 AND p.kind = 'semi' LIMIT 1`).get(r.product_id)?.product_id;
      if (quyma) rid = db.prepare("SELECT id FROM recipes WHERE product_id = ? AND kind = 'cook' AND active = 1 AND stage_id = ? ORDER BY id LIMIT 1").get(quyma, r.stage_id)?.id;
    } else {
      rid = db.prepare('SELECT id FROM recipes WHERE product_id = ? AND stage_id = ? AND active = 1 ORDER BY id LIMIT 1').get(r.product_id, r.stage_id)?.id;
    }
    if (rid) set.run(rid, r.product_id, r.stage_id);
  }
}

// Reference rows the warehouse part needs. Safe to run again at any time; it is
// also run after a backup restore, so an older (milk-only) Yaya backup restores
// into a working Yaya 2.0.
export function seedErp(db) {
  if (!db.prepare('SELECT 1 FROM units LIMIT 1').get()) {
    const ins = db.prepare('INSERT INTO units (name, short, decimals) VALUES (?, ?, ?)');
    for (const u of SEED_UNITS) ins.run(...u);
  }
  if (!db.prepare('SELECT 1 FROM stock_reasons LIMIT 1').get()) {
    const ins = db.prepare('INSERT INTO stock_reasons (name, charge, sort) VALUES (?, ?, ?)');
    SEED_REASONS.forEach(([n, ch], i) => ins.run(n, ch, i));
  }
  // the seeded "To'kilgan (xodim aybi)" is just "To'kilgan": who pays (a person or the
  // company) is chosen on the write-off itself
  db.prepare("UPDATE stock_reasons SET name = 'To''kilgan' WHERE name = 'To''kilgan (xodim aybi)'").run();
  if (!db.prepare('SELECT 1 FROM payment_methods LIMIT 1').get()) {
    const ins = db.prepare('INSERT INTO payment_methods (name, sort) VALUES (?, ?)');
    ['Naqd', 'Karta', "O'tkazma"].forEach((n, i) => ins.run(n, i));
  }
  retireSellers(db);
  seedStages(db);
  ensurePrepStage(db);
  seedMainRaw(db);
  fillTexCards(db);
  if (!db.prepare('SELECT 1 FROM cashboxes WHERE is_main = 1').get()) db.prepare("INSERT INTO cashboxes (name, is_main, kind) VALUES ('Asosiy kassa', 1, 'main')").run();
  // The workshop's own cashbox (Seh kassa): ordinary sales, money from persons.
  if (!db.prepare("SELECT 1 FROM cashboxes WHERE kind = 'seh'").get()) db.prepare("INSERT INTO cashboxes (name, kind) VALUES ('Seh kassa', 'seh')").run();
  // Kassa: transaction types (Kirim / Chiqim), only Asosiy and Seh as company cashboxes.
  setupCash(db);
  // Reprocessing: what happened to containers that did not come out.
  if (!db.prepare("SELECT 1 FROM stock_reasons WHERE section = 'reprocess'").get()) {
    const ins = db.prepare("INSERT INTO stock_reasons (name, charge, sort, section, effect) VALUES (?, 'company', ?, 'reprocess', 'company')");
    ins.run('Singan', 0);
    ins.run("Yo'qolgan", 1);
  }
  // The technologist's reasons for milk that is not accounted for at the end of a shift.
  if (!db.prepare("SELECT 1 FROM stock_reasons WHERE section = 'tech'").get()) {
    const ins = db.prepare("INSERT INTO stock_reasons (name, charge, sort, section, effect, limit_qty, limit_base) VALUES (?, ?, ?, 'tech', ?, ?, ?)");
    ins.run('Qaynatishda', 'company', 0, 'cost', 100, 1000);
    ins.run('Oxladitelda', 'company', 1, 'cost', null, null);
    ins.run("To'kildi", 'company', 2, 'company', null, null);
  }
}

// Sales were taken out: the seller role goes. Its people keep their history but
// cannot sign in (an admin may give them another role and switch them back on);
// the role row is removed once nobody has it.
function retireSellers(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'roles'").get()) return;
  const role = db.prepare("SELECT id FROM roles WHERE code = 'seller'").get();
  if (!role) return;
  db.prepare('UPDATE users SET active = 0 WHERE role_id = ? AND active = 1').run(role.id);
  // Their own cashboxes close too when empty (with money left they stay for the hand-over).
  for (const c of db.prepare(`SELECT c.id FROM cashboxes c WHERE c.active = 1 AND c.is_main = 0
    AND EXISTS (SELECT 1 FROM cashbox_keepers k JOIN users u ON u.id = k.user_id WHERE k.cashbox_id = c.id AND u.role_id = ?)
    AND NOT EXISTS (SELECT 1 FROM cashbox_keepers k JOIN users u ON u.id = k.user_id WHERE k.cashbox_id = c.id AND u.role_id <> ?)`).all(role.id, role.id)) {
    const bal = db.prepare('SELECT COALESCE(SUM(amount), 0) a FROM cash_entries WHERE cashbox_id = ?').get(c.id).a;
    if (Math.abs(bal) < 0.005) db.prepare('UPDATE cashboxes SET active = 0 WHERE id = ?').run(c.id);
  }
  if (!db.prepare('SELECT 1 FROM users WHERE role_id = ?').get(role.id)) db.prepare('DELETE FROM roles WHERE id = ?').run(role.id);
}

// Stage 11.5: an agent's own balance (shortages, own purchases) is kept apart from
// their wages, so party_entries gets the party types 'agent' and 'person'.
function migratePartyTypes(db) {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'party_entries'").get()?.sql ?? '';
  if (sql.includes("'agent'")) return;
  const def = ERP_SCHEMA.slice(ERP_SCHEMA.indexOf('CREATE TABLE IF NOT EXISTS party_entries ('), ERP_SCHEMA.indexOf('CREATE INDEX IF NOT EXISTS idx_party_entries'));
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec(def.replace('CREATE TABLE IF NOT EXISTS party_entries (', 'CREATE TABLE party_entries_v11 ('));
      db.exec('INSERT INTO party_entries_v11 (id, party_type, party_id, amount, kind, doc_id, note, at, created_at) SELECT id, party_type, party_id, amount, kind, doc_id, note, at, created_at FROM party_entries');
      db.exec('DROP TABLE party_entries');
      db.exec('ALTER TABLE party_entries_v11 RENAME TO party_entries');
      db.exec('CREATE INDEX IF NOT EXISTS idx_party_entries ON party_entries(party_type, party_id, at)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_party ON party_entries(party_type, party_id)');
    })();
  } finally { db.pragma('foreign_keys = ON'); }
}

// Every table the warehouse part adds.
export const ERP_SCHEMA_TABLES = [...ERP_SCHEMA.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]);

// Tables cleared by "clear all history" (children first).
export const ERP_HISTORY_TABLES = ['prod_shift_milk', 'neg_links', 'alerts', 'cash_entries', 'lot_sources', 'stock_moves', 'pnl_entries', 'party_entries', 'prod_tasks', 'prod_shifts', 'doc_lines', 'lots', 'docs'];

// Once (2026-12-04): "Daromad va xarajat moddalari" (pnl_categories) are gone. Each profit-and-
// loss entry names its own line; write-offs are named by their reason. Reasons and Kassa
// transaction types lose their category; the table is dropped.
const tableSql = (db, t) => db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(t)?.sql;
function dropColumnByRebuild(db, t, col) {
  const sql = tableSql(db, t);
  if (!sql) return;
  const cols = db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  if (!cols.includes(col)) return;
  const keep = cols.filter((c) => c !== col);
  const idx = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL").all(t).map((r) => r.sql).filter((x) => !x.includes(col));
  const next = sql.replace(new RegExp(`,\\s*${col}\\s+INTEGER[^,)]*?REFERENCES\\s+pnl_categories\\s*\\(id\\)`, 'i'), '')
    .replace(new RegExp(`CREATE TABLE\\s+("?)${t}\\1`), `CREATE TABLE ${t}__new`);
  if (next.includes(col)) throw new Error(`${t}: ${col} could not be removed`);
  db.exec(next);
  db.exec(`INSERT INTO ${t}__new (${keep.join(', ')}) SELECT ${keep.join(', ')} FROM ${t}`);
  db.exec(`DROP TABLE ${t}`);
  db.exec(`ALTER TABLE ${t}__new RENAME TO ${t}`);
  for (const x of idx) db.exec(x);
}
export function migratePnlLines(db) {
  if (!tableSql(db, 'pnl_categories')) return;
  const fk = db.pragma('foreign_keys', { simple: true });
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      if (tableSql(db, 'pnl_entries') && db.prepare('PRAGMA table_info(pnl_entries)').all().some((c) => c.name === 'category_id')) {
        db.exec(`CREATE TABLE pnl_entries__new (
          id INTEGER PRIMARY KEY,
          kind TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense','income')),
          code TEXT,
          line TEXT NOT NULL,
          amount REAL NOT NULL,
          doc_id INTEGER REFERENCES docs(id),
          note TEXT,
          at TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`);
        db.exec(`INSERT INTO pnl_entries__new (id, kind, code, line, amount, doc_id, note, at, created_at)
          SELECT e.id, COALESCE(c.kind, 'expense'), c.code, COALESCE(c.name, 'Boshqa'), e.amount, e.doc_id, e.note, e.at, e.created_at
          FROM pnl_entries e LEFT JOIN pnl_categories c ON c.id = e.category_id`);
        // warehouse write-offs: named by their reason (the reversal of a cancelled one too)
        if (tableSql(db, 'docs') && tableSql(db, 'stock_reasons')) {
          db.exec(`UPDATE pnl_entries__new SET line = 'Hisobdan chiqarish — ' || (SELECT r.name FROM docs d JOIN stock_reasons r ON r.id = d.reason_id WHERE d.id = pnl_entries__new.doc_id)
            WHERE code = 'writeoff' AND doc_id IN (SELECT id FROM docs WHERE type = 'writeoff' AND reason_id IS NOT NULL)`);
        }
        db.exec('DROP TABLE pnl_entries');
        db.exec('ALTER TABLE pnl_entries__new RENAME TO pnl_entries');
      }
      dropColumnByRebuild(db, 'cash_types', 'category_id');
      dropColumnByRebuild(db, 'stock_reasons', 'category_id');
      db.exec('DROP TABLE pnl_categories');
    })();
  } finally {
    db.pragma(`foreign_keys = ${fk ? 'ON' : 'OFF'}`);
  }
}
