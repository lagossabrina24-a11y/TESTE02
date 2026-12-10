/**
 * Seed idempotente em tempo de execução: se o banco estiver sem lojas,
 * insere Brasa Burger (exemplo) e teste.01 com IDs determinísticos.
 * Permite publicar só pelo painel da Cloudflare (sem CLI): a primeira
 * chamada à API popula o banco. As migrations (0002_seed.sql) fazem o
 * mesmo para quem usa o wrangler — INSERT OR IGNORE evita duplicar.
 *
 * As duas lojas nascem SEM senha do dono (owner_password_hash NULL): a
 * Sabrina define as senhas no primeiro acesso com o SETUP_TOKEN.
 */
import seedData from './seed-data.json';
import { SCHEMA_STATEMENTS } from './schema.js';
import { one, batch } from './db.js';
import { nowIso } from './util.js';
import { waLink } from './whatsapp.js';

/** Monta as instruções do seed com IDs fixos (mesma ordem do gen-seed-sql). */
export function buildSeedStatements(now = nowIso()) {
  const stmts = [];
  const counters = { est: 0, cat: 0, prod: 0, addon: 0, inv: 0, shop: 0, order: 0, item: 0, itemAddon: 0, notif: 0 };
  for (const est of seedData.establishments) {
    const estId = ++counters.est;
    stmts.push([
      `INSERT OR IGNORE INTO establishments (id, slug, name, kind, tagline, address, whatsapp, delivery_fee_cents, eta_min, eta_max, free_above_cents, is_open, owner_password_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      estId, est.slug, est.name, est.kind, est.tagline || '', est.address || '', est.whatsapp || '',
      est.deliveryFeeCents || 0, est.etaMin ?? 30, est.etaMax ?? 50, est.freeAboveCents || 0,
      est.isOpen ? 1 : 0, now,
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
        `INSERT OR IGNORE INTO orders (id, establishment_id, tracking_code, customer_name, customer_whatsapp, fulfillment, address, payment_method, payment_status, status, subtotal_cents, delivery_fee_cents, total_cents, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        orderId, estId, o.trackingCode, o.customerName, o.customerWhatsapp, o.fulfillment || 'entrega', o.address || '',
        o.paymentMethod || 'pix', o.paymentStatus || 'aguardando_pagamento', o.status || 'novo',
        subtotal, fee, subtotal + fee, o.note || '', o.createdAt || now,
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

let seedPromise = null;
/**
 * Prepara o banco uma vez por isolate: cria as tabelas se ainda não
 * existirem (publicação só pelo painel, sem rodar migrations) e popula
 * as lojas de exemplo se o banco estiver vazio.
 */
export function ensureSeed(env) {
  if (!seedPromise) {
    seedPromise = (async () => {
      const table = await one(env.DB, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'establishments'");
      if (!table) {
        await batch(env.DB, SCHEMA_STATEMENTS.map((sql) => [sql]));
      }
      const row = await one(env.DB, 'SELECT COUNT(*) AS n FROM establishments');
      if (row && row.n > 0) return false;
      await batch(env.DB, buildSeedStatements());
      return true;
    })().catch((err) => { seedPromise = null; throw err; });
  }
  return seedPromise;
}
