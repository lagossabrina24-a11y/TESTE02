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
}

function nowIso() { return new Date().toISOString(); }

module.exports = { openDb, nowIso };
