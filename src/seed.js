'use strict';
/** Seed idempotente: só popula se não houver lojas. `node src/seed.js --reset` apaga e repopula. */
const fs = require('node:fs');
const path = require('node:path');
const { openDb, nowIso } = require('./db');
const { waLink } = require('./whatsapp');

function seedIfEmpty(db) {
  const count = db.prepare('SELECT COUNT(*) AS n FROM establishments').get().n;
  if (count > 0) return false;
  seed(db);
  return true;
}

function seed(db) {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'seed.json'), 'utf8'));
  db.exec('BEGIN');
  try {
    for (const est of data.establishments) {
      const info = db.prepare(`INSERT INTO establishments
        (slug, name, kind, tagline, address, whatsapp, delivery_fee_cents, eta_min, eta_max, free_above_cents, is_open, owner_password_hash, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(est.slug, est.name, est.kind, est.tagline || '', est.address || '', est.whatsapp || '',
          est.deliveryFeeCents || 0, est.etaMin ?? 30, est.etaMax ?? 50, est.freeAboveCents || 0,
          est.isOpen ? 1 : 0, est.ownerPasswordHash || null, nowIso());
      const estId = Number(info.lastInsertRowid);
      const productIdByName = new Map();
      (est.categories || []).forEach((cat, ci) => {
        const c = db.prepare('INSERT INTO categories (establishment_id, name, sort) VALUES (?, ?, ?)').run(estId, cat.name, ci);
        const catId = Number(c.lastInsertRowid);
        for (const p of cat.products || []) {
          const pr = db.prepare(`INSERT INTO products (establishment_id, category_id, name, description, price_cents, image, model_kind, available)
            VALUES (?, ?, ?, ?, ?, ?, ?, 1)`).run(estId, catId, p.name, p.description || '', p.priceCents, p.image || '', p.modelKind || 'plate');
          const pid = Number(pr.lastInsertRowid);
          productIdByName.set(p.name, pid);
          for (const a of p.addons || []) {
            db.prepare('INSERT INTO addons (product_id, name, price_cents, max_qty) VALUES (?, ?, ?, ?)').run(pid, a.name, a.priceCents, a.maxQty || 1);
          }
        }
      });
      for (const item of est.inventory || []) {
        db.prepare('INSERT INTO inventory_items (establishment_id, name, qty, unit, min_qty) VALUES (?, ?, ?, ?, ?)')
          .run(estId, item.name, item.qty, item.unit || 'un', item.minQty || 0);
      }
      for (const item of est.shopping || []) {
        db.prepare('INSERT INTO shopping_items (establishment_id, name, qty, unit, bought, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(estId, item.name, item.qty || 1, item.unit || 'un', item.bought ? 1 : 0, nowIso());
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
        const ord = db.prepare(`INSERT INTO orders
          (establishment_id, tracking_code, customer_name, customer_whatsapp, fulfillment, address, payment_method, payment_status, status, subtotal_cents, delivery_fee_cents, total_cents, note, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(estId, o.trackingCode, o.customerName, o.customerWhatsapp, o.fulfillment || 'entrega', o.address || '',
            o.paymentMethod || 'pix', o.paymentStatus || 'aguardando_pagamento', o.status || 'novo',
            subtotal, fee, subtotal + fee, o.note || '', o.createdAt || nowIso());
        const orderId = Number(ord.lastInsertRowid);
        for (const line of lines) {
          const oi = db.prepare('INSERT INTO order_items (order_id, product_id, product_name, unit_price_cents, qty, line_total_cents, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(orderId, productIdByName.get(line.productName) || null, line.productName, line.unitPriceCents, line.qty, line.line, line.note || '');
          for (const a of line.addons || []) {
            db.prepare('INSERT INTO order_item_addons (order_item_id, addon_name, price_cents, qty) VALUES (?, ?, ?, ?)')
              .run(Number(oi.lastInsertRowid), a.name, a.priceCents, a.qty);
          }
        }
        const msg = `Olá! Seu pedido #${orderId} na ${est.name} foi recebido e está aguardando confirmação. Código de acompanhamento: ${o.trackingCode}`;
        db.prepare('INSERT INTO notifications (order_id, message, channel, wa_link, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(orderId, msg, 'manual_wa_me', waLink(o.customerWhatsapp, msg), o.createdAt || nowIso());
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

if (require.main === module) {
  const db = openDb();
  if (process.argv.includes('--reset')) {
    db.exec(`DELETE FROM sessions; DELETE FROM login_attempts; DELETE FROM audit_log;
      DELETE FROM notifications; DELETE FROM order_item_addons; DELETE FROM order_items; DELETE FROM orders;
      DELETE FROM shopping_items; DELETE FROM inventory_items; DELETE FROM addons; DELETE FROM products;
      DELETE FROM categories; DELETE FROM establishments;`);
    seed(db);
    console.log('Seed aplicado (reset).');
  } else {
    console.log(seedIfEmpty(db) ? 'Seed aplicado.' : 'Banco já tinha lojas; seed ignorado.');
  }
}

module.exports = { seedIfEmpty, seed };
