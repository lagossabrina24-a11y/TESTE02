-- Módulo Salão (22/12/2026): mesas e comandas para bancos D1 já existentes.
-- Idempotente (IF NOT EXISTS): não apaga nem altera dados existentes.
-- Bancos novos já recebem as tabelas pela 0001/bootstrap do Worker.

CREATE TABLE IF NOT EXISTS dining_tables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  establishment_id INTEGER NOT NULL REFERENCES establishments(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  seats INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(establishment_id, name)
);

CREATE TABLE IF NOT EXISTS tabs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  establishment_id INTEGER NOT NULL REFERENCES establishments(id) ON DELETE CASCADE,
  table_id INTEGER REFERENCES dining_tables(id) ON DELETE SET NULL,
  table_name TEXT NOT NULL DEFAULT '',
  customer_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'aberta',
  payment_method TEXT NOT NULL DEFAULT '',
  total_cents INTEGER NOT NULL DEFAULT 0,
  opened_at TEXT NOT NULL,
  closed_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_tabs_est ON tabs(establishment_id, status, opened_at DESC);

CREATE TABLE IF NOT EXISTS tab_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tab_id INTEGER NOT NULL REFERENCES tabs(id) ON DELETE CASCADE,
  product_id INTEGER,
  product_name TEXT NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  qty INTEGER NOT NULL,
  line_total_cents INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tab_item_addons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tab_item_id INTEGER NOT NULL REFERENCES tab_items(id) ON DELETE CASCADE,
  addon_name TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  qty INTEGER NOT NULL
);
