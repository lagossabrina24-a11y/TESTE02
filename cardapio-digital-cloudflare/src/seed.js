/**
 * Seed idempotente em tempo de execução: se o banco estiver sem lojas,
 * insere Brasa Burger (exemplo) e teste.01 com IDs determinísticos.
 * Permite publicar só pelo painel da Cloudflare (sem CLI): a primeira
 * chamada à API popula o banco. As migrations (0002_seed.sql) fazem o
 * mesmo para quem usa o wrangler — INSERT OR IGNORE evita duplicar.
 *
 * Senhas: a Brasa nasce SEM senha (primeiro acesso com SETUP_TOKEN). A
 * teste.01 é a conta de demonstração pública para os sócios testarem o
 * painel: nasce com a senha de teste "teste00" (hash PBKDF2 em
 * seed-data.json, só dela). Troque a senha ou suspenda a loja pelo /admin
 * antes de qualquer uso real.
 *
 * Upgrade de schema (dez/2026 — taxa de serviço, financeiro, lista com
 * preços): bancos já existentes ganham as colunas/tabela novas aqui, de
 * forma idempotente (PRAGMA table_info), sem precisar rodar migration.
 * As migrations 0004/0005/0006/0007/0008/0009 fazem o mesmo para quem usa o wrangler no D1
 * remoto (não aplicar a 0005/0006 depois que este bootstrap já criou as
 * colunas: o SQLite não tem ADD COLUMN IF NOT EXISTS).
 * Os dados [demo] do financeiro/pedidos da teste.01 também são garantidos
 * aqui (guardas por descrição/código), então banco antigo e banco vazio
 * convergem para o mesmo estado.
 */
import seedData from './seed-data.json';
import { SCHEMA_STATEMENTS } from './schema.js';
import { one, all, batch } from './db.js';
import { nowIso, dayKey } from './util.js';
import { waLink } from './whatsapp.js';
import { hashPassword } from './auth.js';
import { garantirPrevia } from './previa.js';

export const SERVICE_FEE_CENTS = 99;
export const DEMO_SLUG = 'teste-01';
export const DEMO_PASSWORD = 'teste00';

/* Colunas novas por tabela (espelho das migrations 0004, 0005, 0006, 0007 e 0008). */
const COLUMN_UPGRADES = {
  establishments: [
    ['theme', "TEXT NOT NULL DEFAULT 'atual'"],
    ['product_layout', "TEXT NOT NULL DEFAULT 'lista'"],
    ['logo_upload_id', 'INTEGER'],
    ['whatsapp_ai_enabled', 'INTEGER NOT NULL DEFAULT 0'],
    ['dashboard_theme', "TEXT NOT NULL DEFAULT 'escuro'"],
    ['dashboard_accent', "TEXT NOT NULL DEFAULT '#ff7a1a'"],
    ['cover_upload_id', 'INTEGER'],
    ['opening_hours', "TEXT NOT NULL DEFAULT ''"],
    ['hero_call', "TEXT NOT NULL DEFAULT ''"],
  ],
  orders: [
    ['service_fee_cents', 'INTEGER NOT NULL DEFAULT 0'],
    ['source', "TEXT NOT NULL DEFAULT 'cliente'"],
    ['channel', "TEXT NOT NULL DEFAULT 'cardapio'"],
    ['client_key', "TEXT NOT NULL DEFAULT ''"],
  ],
  shopping_items: [
    ['estimated_price_cents', 'INTEGER NOT NULL DEFAULT 0'],
    ['paid_price_cents', 'INTEGER NOT NULL DEFAULT 0'],
    ['bought_at', "TEXT NOT NULL DEFAULT ''"],
  ],
  inventory_items: [
    ['cost_cents', 'INTEGER NOT NULL DEFAULT 0'],
  ],
  dining_tables: [
    ['occupied', 'INTEGER NOT NULL DEFAULT 0'],
  ],
  products: [
    ['base_ingredients', "TEXT NOT NULL DEFAULT '[]'"],
  ],
  order_items: [
    ['removed_ingredients', "TEXT NOT NULL DEFAULT '[]'"],
  ],
};
const FINANCE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS finance_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  establishment_id INTEGER NOT NULL REFERENCES establishments(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'despesa',
  category TEXT NOT NULL DEFAULT 'Outros',
  description TEXT NOT NULL DEFAULT '',
  amount_cents INTEGER NOT NULL,
  entry_date TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  shopping_item_id INTEGER,
  created_at TEXT NOT NULL
)`;
const FINANCE_INDEX_SQL = 'CREATE INDEX IF NOT EXISTS idx_finance_est_date ON finance_entries(establishment_id, entry_date DESC)';

/** Aplica colunas/tabela novas se faltarem (banco antigo ou recém-criado). */
export async function ensureSchemaUpgrades(db) {
  const stmts = [[FINANCE_TABLE_SQL], [FINANCE_INDEX_SQL]];
  for (const [table, columns] of Object.entries(COLUMN_UPGRADES)) {
    const rows = await all(db, `PRAGMA table_info(${table})`);
    const existing = new Set(rows.map((r) => r.name));
    for (const [name, def] of columns) {
      if (!existing.has(name)) stmts.push([`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`]);
    }
  }
  await batch(db, stmts);
}

/** Monta as instruções do seed com IDs fixos (mesma ordem do gen-seed-sql). */
export function buildSeedStatements(now = nowIso()) {
  const stmts = [];
  const counters = { est: 0, cat: 0, prod: 0, addon: 0, inv: 0, shop: 0, order: 0, item: 0, itemAddon: 0, notif: 0 };
  for (const est of seedData.establishments) {
    const estId = ++counters.est;
    stmts.push([
      `INSERT OR IGNORE INTO establishments (id, slug, name, kind, tagline, address, whatsapp, delivery_fee_cents, eta_min, eta_max, free_above_cents, is_open, owner_password_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      estId, est.slug, est.name, est.kind, est.tagline || '', est.address || '', est.whatsapp || '',
      est.deliveryFeeCents || 0, est.etaMin ?? 30, est.etaMax ?? 50, est.freeAboveCents || 0,
      est.isOpen ? 1 : 0, est.ownerPasswordHash || null, now,
    ]);
    const productIdByName = new Map();
    (est.categories || []).forEach((cat, ci) => {
      const catId = ++counters.cat;
      stmts.push(['INSERT OR IGNORE INTO categories (id, establishment_id, name, sort) VALUES (?, ?, ?, ?)', catId, estId, cat.name, ci]);
      for (const p of cat.products || []) {
        const pid = ++counters.prod;
        productIdByName.set(p.name, pid);
        stmts.push([
          'INSERT OR IGNORE INTO products (id, establishment_id, category_id, name, description, price_cents, image, model_kind, available) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)',
          pid, estId, catId, p.name, p.description || '', p.priceCents, p.image || '', p.modelKind || 'plate',
        ]);
        for (const a of p.addons || []) {
          stmts.push(['INSERT OR IGNORE INTO addons (id, product_id, name, price_cents, max_qty) VALUES (?, ?, ?, ?, ?)', ++counters.addon, pid, a.name, a.priceCents, a.maxQty || 1]);
        }
      }
    });
    for (const item of est.inventory || []) {
      stmts.push(['INSERT OR IGNORE INTO inventory_items (id, establishment_id, name, qty, unit, min_qty) VALUES (?, ?, ?, ?, ?, ?)', ++counters.inv, estId, item.name, item.qty, item.unit || 'un', item.minQty || 0]);
    }
    for (const item of est.shopping || []) {
      stmts.push(['INSERT OR IGNORE INTO shopping_items (id, establishment_id, name, qty, unit, bought, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', ++counters.shop, estId, item.name, item.qty || 1, item.unit || 'un', item.bought ? 1 : 0, now]);
    }
    for (const o of est.orders || []) {
      let subtotal = 0;
      const lines = (o.items || []).map((it) => {
        const addonsTotal = (it.addons || []).reduce((s, a) => s + a.priceCents * a.qty, 0);
        const line = (it.unitPriceCents + addonsTotal) * it.qty;
        subtotal += line;
        return { ...it, line };
      });
      const fee = o.fulfillment === 'retirada' ? 0 : (est.freeAboveCents > 0 && subtotal >= est.freeAboveCents ? 0 : (est.deliveryFeeCents || 0));
      const orderId = ++counters.order;
      stmts.push([
        `INSERT OR IGNORE INTO orders (id, establishment_id, tracking_code, customer_name, customer_whatsapp, fulfillment, address, payment_method, payment_status, status, subtotal_cents, delivery_fee_cents, service_fee_cents, source, channel, total_cents, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'cliente', 'cardapio', ?, ?, ?)`,
        orderId, estId, o.trackingCode, o.customerName, o.customerWhatsapp, o.fulfillment || 'entrega', o.address || '',
        o.paymentMethod || 'pix', o.paymentStatus || 'aguardando_pagamento', o.status || 'novo',
        subtotal, fee, SERVICE_FEE_CENTS, subtotal + fee + SERVICE_FEE_CENTS, o.note || '', o.createdAt || now,
      ]);
      for (const line of lines) {
        const itemId = ++counters.item;
        stmts.push([
          'INSERT OR IGNORE INTO order_items (id, order_id, product_id, product_name, unit_price_cents, qty, line_total_cents, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          itemId, orderId, productIdByName.get(line.productName) || null, line.productName, line.unitPriceCents, line.qty, line.line, line.note || '',
        ]);
        for (const a of line.addons || []) {
          stmts.push(['INSERT OR IGNORE INTO order_item_addons (id, order_item_id, addon_name, price_cents, qty) VALUES (?, ?, ?, ?, ?)', ++counters.itemAddon, itemId, a.name, a.priceCents, a.qty]);
        }
      }
      const msg = `Olá! Seu pedido #${orderId} na ${est.name} foi recebido e está aguardando confirmação. Código de acompanhamento: ${o.trackingCode}`;
      stmts.push([
        'INSERT OR IGNORE INTO notifications (id, order_id, message, channel, wa_link, recipient, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ++counters.notif, orderId, msg, 'manual_wa_me', waLink(o.customerWhatsapp, msg), 'cliente', o.createdAt || now,
      ]);
    }
  }
  return stmts;
}

/* ------------------------------------------------------------------ */
/* Dados [demo] da teste.01: financeiro dos últimos 3 meses (relativos  */
/* à data do seed) + pedidos históricos entregues com taxa de R$ 0,99. */
/* Determinístico e idempotente; espelho na migration 0004.            */
/* ------------------------------------------------------------------ */
const DEMO_ENTRIES = [
  // [mesesAtrás, dia, categoria, descrição, valorCents]
  [2, 5, 'Ingredientes/Mercado', '[demo] Compras de ingredientes do mês', 180000],
  [2, 10, 'Aluguel', '[demo] Aluguel do ponto', 150000],
  [2, 7, 'Equipe', '[demo] Equipe (salários e diária)', 220000],
  [2, 15, 'Energia/Água', '[demo] Energia e água', 32000],
  [2, 12, 'Embalagens', '[demo] Embalagens e descartáveis', 18000],
  [1, 5, 'Ingredientes/Mercado', '[demo] Compras de ingredientes do mês', 210000],
  [1, 10, 'Aluguel', '[demo] Aluguel do ponto', 150000],
  [1, 7, 'Equipe', '[demo] Equipe (salários e diária)', 220000],
  [1, 15, 'Energia/Água', '[demo] Energia e água', 35000],
  [1, 12, 'Embalagens', '[demo] Embalagens e descartáveis', 20000],
  [0, 5, 'Ingredientes/Mercado', '[demo] Compras de ingredientes do mês', 240000],
  [0, 10, 'Aluguel', '[demo] Aluguel do ponto', 150000],
  [0, 7, 'Equipe', '[demo] Equipe (salários e diária)', 230000],
  [0, 15, 'Energia/Água', '[demo] Energia e água', 38000],
  [0, 12, 'Embalagens', '[demo] Embalagens e descartáveis', 22000],
];
const DEMO_PRODUCTS = {
  burger: ['Burger de Teste', 1990],
  batata: ['Batata Frita de Teste', 1290],
  refri: ['Refrigerante Lata (teste)', 600],
};
const DEMO_ORDERS = [
  // [mesesAtrás, dia, fulfillment, [[produto, qtd], ...]]
  [2, 3, 'entrega', [['burger', 1], ['refri', 1]]],
  [2, 10, 'entrega', [['burger', 2], ['batata', 1]]],
  [2, 17, 'retirada', [['burger', 1], ['batata', 1], ['refri', 2]]],
  [2, 24, 'entrega', [['burger', 1]]],
  [1, 2, 'entrega', [['burger', 2], ['refri', 2]]],
  [1, 8, 'retirada', [['burger', 1], ['batata', 1]]],
  [1, 14, 'entrega', [['burger', 3], ['batata', 2], ['refri', 3]]],
  [1, 20, 'entrega', [['burger', 1], ['refri', 1]]],
  [1, 26, 'retirada', [['batata', 2], ['refri', 1]]],
  [0, 1, 'entrega', [['burger', 2], ['batata', 1], ['refri', 2]]],
  [0, 4, 'entrega', [['burger', 1], ['refri', 1]]],
  [0, 7, 'retirada', [['burger', 2]]],
  [0, 10, 'entrega', [['burger', 1], ['batata', 2]]],
  [0, 13, 'entrega', [['burger', 3], ['refri', 2]]],
  [0, 16, 'retirada', [['burger', 1], ['batata', 1], ['refri', 1]]],
];

function demoDate(monthsAgo, day, todayKey) {
  const [y, m, todayDay] = todayKey.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 - monthsAgo, 1));
  const yy = d.getUTCFullYear();
  const mm = d.getUTCMonth() + 1;
  // No mês atual, nunca lança no futuro: o dia é limitado ao dia de hoje.
  const dd = monthsAgo === 0 ? Math.min(day, todayDay) : day;
  return `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

/** Garante senha demo + dados [demo] da teste.01 (sem duplicar). */
export async function ensureDemoData(env) {
  const db = env.DB;
  const store = await one(db, 'SELECT id, owner_password_hash FROM establishments WHERE slug = ?', DEMO_SLUG);
  if (!store) return false;
  const demoHash = seedData.establishments.find((e) => e.slug === DEMO_SLUG)?.ownerPasswordHash || null;
  if (!store.owner_password_hash && demoHash) {
    // Banco antigo (teste.01 sem senha): define a senha de demonstração.
    // Se a senha já foi trocada, não mexe.
    const hash = env.PASSWORD_PEPPER ? await hashPassword(env, DEMO_PASSWORD) : demoHash;
    await batch(db, [['UPDATE establishments SET owner_password_hash = ? WHERE id = ? AND owner_password_hash IS NULL', hash, store.id]]);
  } else if (env.PASSWORD_PEPPER && demoHash && store.owner_password_hash === demoHash) {
    // Hash sem pepper não verifica com pepper ligado: regrava com pepper.
    const hash = await hashPassword(env, DEMO_PASSWORD);
    await batch(db, [['UPDATE establishments SET owner_password_hash = ? WHERE id = ?', hash, store.id]]);
  }

  const existing = await one(db, "SELECT COUNT(*) AS n FROM finance_entries WHERE establishment_id = ? AND description LIKE '[demo]%'", store.id);
  const existingOrders = await one(db, "SELECT COUNT(*) AS n FROM orders WHERE establishment_id = ? AND tracking_code LIKE 'DEMO-%'", store.id);
  if (existing.n > 0 && existingOrders.n > 0) return true;

  const todayKey = dayKey(nowIso(), env.TZ_NAME || 'America/Sao_Paulo');
  const now = nowIso();
  const stmts = [];
  if (!existing.n) {
    for (const [monthsAgo, day, category, description, amount] of DEMO_ENTRIES) {
      const entryDate = demoDate(monthsAgo, day, todayKey);
      stmts.push([
        `INSERT INTO finance_entries (establishment_id, kind, category, description, amount_cents, entry_date, source, shopping_item_id, created_at)
         SELECT ?, 'despesa', ?, ?, ?, ?, 'demo', NULL, ?
         WHERE NOT EXISTS (SELECT 1 FROM finance_entries WHERE establishment_id = ? AND description = ? AND entry_date = ?)`,
        store.id, category, description, amount, entryDate, now, store.id, description, entryDate,
      ]);
    }
  }
  if (!existingOrders.n) {
    DEMO_ORDERS.forEach(([monthsAgo, day, fulfillment, items], idx) => {
      const code = `DEMO-${String(idx + 1).padStart(4, '0')}`;
      const date = demoDate(monthsAgo, day, todayKey);
      const createdAt = `${date}T15:00:00.000Z`; // meio-dia em São Paulo
      let subtotal = 0;
      const lines = items.map(([key, qty]) => {
        const [name, price] = DEMO_PRODUCTS[key];
        subtotal += price * qty;
        return { name, price, qty, line: price * qty };
      });
      const delivery = fulfillment === 'retirada' ? 0 : 500;
      const total = subtotal + delivery + SERVICE_FEE_CENTS;
      stmts.push([
        `INSERT OR IGNORE INTO orders (establishment_id, tracking_code, customer_name, customer_whatsapp, fulfillment, address, payment_method, payment_status, status, subtotal_cents, delivery_fee_cents, service_fee_cents, source, channel, total_cents, note, created_at)
         VALUES (?, ?, '[demo] Cliente', '(11) 98888-0000', ?, ?, 'pix', 'pago', 'entregue', ?, ?, ?, 'cliente', 'cardapio', ?, '[demo] Pedido histórico de demonstração', ?)`,
        store.id, code, fulfillment, fulfillment === 'entrega' ? 'Rua de Teste, 100' : '',
        subtotal, delivery, SERVICE_FEE_CENTS, total, createdAt,
      ]);
      for (const line of lines) {
        stmts.push([
          `INSERT INTO order_items (order_id, product_id, product_name, unit_price_cents, qty, line_total_cents, note)
           SELECT o.id, (SELECT p.id FROM products p WHERE p.establishment_id = o.establishment_id AND p.name = ?), ?, ?, ?, ?, ''
           FROM orders o WHERE o.tracking_code = ?
             AND NOT EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.product_name = ?)`,
          line.name, line.name, line.price, line.qty, line.line, code, line.name,
        ]);
      }
    });
  }
  await batch(db, stmts);
  return true;
}

/* Marca no banco que tabelas, colunas e dados de demonstração já foram
   conferidos nesta versão. Sem ela, todo Worker que "acorda" repetia
   mais de uma dúzia de consultas antes de responder ao primeiro clique.
   Mudou tabela/coluna/índice? Aumente o número. */
const SCHEMA_MARK = '2026-12-28.1';
const INDEX_STATEMENTS = [
  'CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS idx_categories_est ON categories(establishment_id, sort)',
  'CREATE INDEX IF NOT EXISTS idx_products_est ON products(establishment_id, category_id)',
  'CREATE INDEX IF NOT EXISTS idx_products_cat ON products(category_id)',
  'CREATE INDEX IF NOT EXISTS idx_addons_product ON addons(product_id)',
  'CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id)',
  'CREATE INDEX IF NOT EXISTS idx_tab_items_tab ON tab_items(tab_id)',
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_client_key ON orders(establishment_id, client_key) WHERE client_key <> ''",
];
let seedPromise = null;
/**
 * Prepara o banco uma vez por isolate: cria as tabelas se ainda não
 * existirem (publicação só pelo painel, sem rodar migrations), aplica o
 * upgrade de colunas em banco antigo, popula as lojas de exemplo se o
 * banco estiver vazio e garante os dados [demo] da teste.01.
 */
export function ensureSeed(env) {
  if (!seedPromise) {
    seedPromise = (async () => {
      const mark = `${SCHEMA_MARK}|${env.PASSWORD_PEPPER ? 'p' : ''}`;
      const done = await one(env.DB, "SELECT value FROM app_meta WHERE key = 'schema'").catch(() => null);
      if (done && done.value === mark) { await garantirPrevia(env); return false; }
      const table = await one(env.DB, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'establishments'");
      if (!table) {
        await batch(env.DB, SCHEMA_STATEMENTS.map((sql) => [sql]));
      }
      await ensureSchemaUpgrades(env.DB);
      const row = await one(env.DB, 'SELECT COUNT(*) AS n FROM establishments');
      let seeded = false;
      if (!row || row.n === 0) {
        await batch(env.DB, buildSeedStatements());
        seeded = true;
      }
      await ensureDemoData(env);
      await batch(env.DB, INDEX_STATEMENTS.map((sql) => [sql]));
      await batch(env.DB, [["INSERT INTO app_meta (key, value) VALUES ('schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", mark]]);
      await garantirPrevia(env);
      return seeded;
    })().catch((err) => { seedPromise = null; throw err; });
  }
  return seedPromise;
}
