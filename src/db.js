'use strict';
/**
 * Camada de dados — SQLite via node:sqlite (embutido no Node >= 22.5, zero dependências).
 *
 * Pronto para Postgres: todo o SQL fica concentrado neste módulo e em src/api.js
 * usando apenas construções padrão (tabelas relacionais, chaves estrangeiras,
 * índices). Para migrar: criar src/db-postgres.js com a mesma interface
 * (exec/prepare/run/get/all/transaction) usando o driver `pg`, trocar o
 * require em server.js e rodar o mesmo DDL adaptado (INTEGER PRIMARY KEY ->
 * BIGSERIAL, TEXT timestamps -> TIMESTAMPTZ). A variável DATABASE_URL é
 * reconhecida e documentada no .env.example; enquanto o adaptador Postgres
 * não existir, o servidor falha com mensagem clara em vez de fingir suporte.
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function openDb() {
  const databaseUrl = process.env.DATABASE_URL || '';
  if (/^postgres(ql)?:\/\//.test(databaseUrl)) {
    throw new Error(
      'DATABASE_URL aponta para Postgres, mas o adaptador Postgres ainda não foi implementado. ' +
      'Use DB_PATH (SQLite) por enquanto ou implemente src/db-postgres.js (ver comentário no topo de src/db.js).'
    );
  }
  const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'cardapio.db');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  migrate(db);
  return db;
}

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS establishments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'outro',
      tagline TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      whatsapp TEXT NOT NULL DEFAULT '',
      delivery_fee_cents INTEGER NOT NULL DEFAULT 0,
      eta_min INTEGER NOT NULL DEFAULT 30,
      eta_max INTEGER NOT NULL DEFAULT 50,
      free_above_cents INTEGER NOT NULL DEFAULT 0,
      is_open INTEGER NOT NULL DEFAULT 1,
      owner_password_hash TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      establishment_id INTEGER NOT NULL REFERENCES establishments(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      establishment_id INTEGER NOT NULL REFERENCES establishments(id) ON DELETE CASCADE,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      price_cents INTEGER NOT NULL,
      image TEXT NOT NULL DEFAULT '',
      model_kind TEXT NOT NULL DEFAULT 'plate',
      available INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS addons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      price_cents INTEGER NOT NULL,
      max_qty INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      establishment_id INTEGER NOT NULL REFERENCES establishments(id) ON DELETE CASCADE,
      tracking_code TEXT NOT NULL UNIQUE,
      customer_name TEXT NOT NULL,
      customer_whatsapp TEXT NOT NULL,
      fulfillment TEXT NOT NULL DEFAULT 'entrega',
      address TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT 'pix',
      payment_status TEXT NOT NULL DEFAULT 'aguardando_pagamento',
      payment_ref TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'novo',
      subtotal_cents INTEGER NOT NULL,
      delivery_fee_cents INTEGER NOT NULL,
      total_cents INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_orders_est ON orders(establishment_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id INTEGER,
      product_name TEXT NOT NULL,
      unit_price_cents INTEGER NOT NULL,
      qty INTEGER NOT NULL,
      line_total_cents INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS order_item_addons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_item_id INTEGER NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
      addon_name TEXT NOT NULL,
      price_cents INTEGER NOT NULL,
      qty INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      message TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'manual_wa_me',
      wa_link TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS inventory_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      establishment_id INTEGER NOT NULL REFERENCES establishments(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      qty REAL NOT NULL DEFAULT 0,
      unit TEXT NOT NULL DEFAULT 'un',
      min_qty REAL NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS shopping_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      establishment_id INTEGER NOT NULL REFERENCES establishments(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      qty REAL NOT NULL DEFAULT 1,
      unit TEXT NOT NULL DEFAULT 'un',
      bought INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      establishment_id INTEGER NOT NULL REFERENCES establishments(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS login_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      establishment_id INTEGER,
      ip TEXT NOT NULL DEFAULT '',
      success INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_login_attempts ON login_attempts(establishment_id, ip, created_at DESC);
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      establishment_id INTEGER,
      action TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS uploads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      establishment_id INTEGER NOT NULL REFERENCES establishments(id) ON DELETE CASCADE,
      mime TEXT NOT NULL,
      data BLOB NOT NULL,
      byte_size INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_uploads_est ON uploads(establishment_id, id DESC);
    CREATE TABLE IF NOT EXISTS asaas_customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      establishment_id INTEGER NOT NULL REFERENCES establishments(id) ON DELETE CASCADE,
      cpf_hash TEXT NOT NULL,
      asaas_customer_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(establishment_id, cpf_hash)
    );
  `);
  // Migração compatível: colunas do Pix real em bancos já existentes.
  const orderCols = new Set(db.prepare('PRAGMA table_info(orders)').all().map((c) => c.name));
  const addCol = (name, ddl) => { if (!orderCols.has(name)) db.exec(`ALTER TABLE orders ADD COLUMN ${ddl}`); };
  addCol('pix_payload', "pix_payload TEXT NOT NULL DEFAULT ''");
  addCol('pix_qr_image', "pix_qr_image TEXT NOT NULL DEFAULT ''");
  addCol('pix_expires_at', "pix_expires_at TEXT NOT NULL DEFAULT ''");
  addCol('asaas_customer_id', "asaas_customer_id TEXT NOT NULL DEFAULT ''");
  // Taxa de serviço fixa de R$ 0,99 por pedido do cardápio (22/12/2026) +
  // origem/canal do pedido (cliente pelo cardápio x lançamento manual).
  addCol('service_fee_cents', 'service_fee_cents INTEGER NOT NULL DEFAULT 0');
  addCol('source', "source TEXT NOT NULL DEFAULT 'cliente'");
  addCol('channel', "channel TEXT NOT NULL DEFAULT 'cardapio'");

  // Modelo de 3 links (09/12/2026): suspensão de loja pelo super-admin,
  // destinatário das mensagens de WhatsApp (cliente ou loja), avaliações
  // pós-entrega e sessões do super-admin da plataforma.
  const estCols = new Set(db.prepare('PRAGMA table_info(establishments)').all().map((c) => c.name));
  if (!estCols.has('suspended')) db.exec("ALTER TABLE establishments ADD COLUMN suspended INTEGER NOT NULL DEFAULT 0");
  if (!estCols.has('suspended_reason')) db.exec("ALTER TABLE establishments ADD COLUMN suspended_reason TEXT NOT NULL DEFAULT ''");
  const notifCols = new Set(db.prepare('PRAGMA table_info(notifications)').all().map((c) => c.name));
  if (!notifCols.has('recipient')) db.exec("ALTER TABLE notifications ADD COLUMN recipient TEXT NOT NULL DEFAULT 'cliente'");
  db.exec(`
    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
      establishment_id INTEGER NOT NULL REFERENCES establishments(id) ON DELETE CASCADE,
      stars INTEGER NOT NULL,
      comment TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reviews_est ON reviews(establishment_id, id DESC);
    CREATE TABLE IF NOT EXISTS admin_sessions (
      token_hash TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  // Financeiro completo (22/12/2026): lançamentos manuais de despesa/receita,
  // preço estimado/pago na lista de mercado e custo unitário no estoque.
  // Migração compatível: bancos antigos ganham as colunas com padrão 0/''.
  const shopCols = new Set(db.prepare('PRAGMA table_info(shopping_items)').all().map((c) => c.name));
  if (!shopCols.has('estimated_price_cents')) db.exec('ALTER TABLE shopping_items ADD COLUMN estimated_price_cents INTEGER NOT NULL DEFAULT 0');
  if (!shopCols.has('paid_price_cents')) db.exec('ALTER TABLE shopping_items ADD COLUMN paid_price_cents INTEGER NOT NULL DEFAULT 0');
  if (!shopCols.has('bought_at')) db.exec("ALTER TABLE shopping_items ADD COLUMN bought_at TEXT NOT NULL DEFAULT ''");
  const invCols = new Set(db.prepare('PRAGMA table_info(inventory_items)').all().map((c) => c.name));
  if (!invCols.has('cost_cents')) db.exec('ALTER TABLE inventory_items ADD COLUMN cost_cents INTEGER NOT NULL DEFAULT 0');
  db.exec(`
    CREATE TABLE IF NOT EXISTS finance_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      establishment_id INTEGER NOT NULL REFERENCES establishments(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('despesa', 'receita')),
      category TEXT NOT NULL DEFAULT 'Outros',
      description TEXT NOT NULL DEFAULT '',
      amount_cents INTEGER NOT NULL,
      entry_date TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'manual',
      shopping_item_id INTEGER REFERENCES shopping_items(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_finance_est ON finance_entries(establishment_id, entry_date DESC, id DESC);
  `);
  // Personalização + toggles da loja (22/12/2026): tema, layout de produtos,
  // logo (upload da própria loja), aberta/fechada e preferência da IA do
  // WhatsApp. Migração compatível com padrões seguros para bancos antigos.
  const estCols2 = new Set(db.prepare('PRAGMA table_info(establishments)').all().map((c) => c.name));
  if (!estCols2.has('theme')) db.exec("ALTER TABLE establishments ADD COLUMN theme TEXT NOT NULL DEFAULT 'atual'");
  if (!estCols2.has('product_layout')) db.exec("ALTER TABLE establishments ADD COLUMN product_layout TEXT NOT NULL DEFAULT 'lista'");
  if (!estCols2.has('logo_upload_id')) db.exec('ALTER TABLE establishments ADD COLUMN logo_upload_id INTEGER REFERENCES uploads(id) ON DELETE SET NULL');
  if (!estCols2.has('is_open')) db.exec('ALTER TABLE establishments ADD COLUMN is_open INTEGER NOT NULL DEFAULT 1');
  if (!estCols2.has('whatsapp_ai_enabled')) db.exec('ALTER TABLE establishments ADD COLUMN whatsapp_ai_enabled INTEGER NOT NULL DEFAULT 0');
  // Tema da própria dashboard (22/12/2026): claro/escuro + cor de destaque,
  // por loja. Padrão = visual atual do painel (claro, laranja #ea580c).
  // Não vai no payload público: é preferência só do dono.
  if (!estCols2.has('dashboard_theme')) db.exec("ALTER TABLE establishments ADD COLUMN dashboard_theme TEXT NOT NULL DEFAULT 'claro'");
  if (!estCols2.has('dashboard_accent')) db.exec("ALTER TABLE establishments ADD COLUMN dashboard_accent TEXT NOT NULL DEFAULT '#ea580c'");
  // Módulo Salão (22/12/2026): mesas e comandas do atendimento presencial.
  // Comanda fechada entra no financeiro; total sempre recalculado no
  // servidor a partir dos itens (snapshot de nome/preço, como nos pedidos).
  db.exec(`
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
  `);
}

function nowIso() { return new Date().toISOString(); }

module.exports = { openDb, nowIso };
