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


/**
 * Demonstração financeira só da loja teste.01 (descrições com '[demo]'):
 * lançamentos de 3 meses relativos à data atual (atual parcial, -1 e -2,
 * com Ingredientes/Mercado subindo) e pedidos históricos entregues com a
 * taxa de serviço de R$ 0,99 — para o dono testar o financeiro e o
 * "Pergunte ao financeiro" com números de verdade. Determinístico.
 */
function seedDemoFinance(db, est, estId, productIdByName) {
  const tz = process.env.TZ_NAME || 'America/Sao_Paulo';
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date()).split('-').map(Number);
  const [ty, tm, td] = parts;
  const monthOf = (offset) => {
    const d = new Date(Date.UTC(ty, tm - 1 + offset, 1));
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1 };
  };
  const dateOf = (offset, day) => {
    const { y, m } = monthOf(offset);
    const d = offset === 0 ? Math.min(day, td) : Math.min(day, 28);
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };
  // [offset, [[categoria, descrição, valorCentavos, dia], ...]]
  const entriesByMonth = [
    [-2, [
      ['Ingredientes/Mercado', '[demo] Mercado da semana 1', 100000, 4],
      ['Ingredientes/Mercado', '[demo] Mercado da semana 3', 80000, 18],
      ['Aluguel', '[demo] Aluguel do ponto', 150000, 5],
      ['Equipe', '[demo] Folha da equipe', 220000, 5],
      ['Energia/Água', '[demo] Energia e água', 45000, 12],
      ['Embalagens', '[demo] Embalagens e descartáveis', 30000, 9],
    ]],
    [-1, [
      ['Ingredientes/Mercado', '[demo] Mercado da semana 1', 120000, 4],
      ['Ingredientes/Mercado', '[demo] Mercado da semana 3', 90000, 18],
      ['Aluguel', '[demo] Aluguel do ponto', 150000, 5],
      ['Equipe', '[demo] Folha da equipe', 220000, 5],
      ['Energia/Água', '[demo] Energia e água', 48000, 12],
      ['Embalagens', '[demo] Embalagens e descartáveis', 34000, 9],
    ]],
    [0, [
      ['Ingredientes/Mercado', '[demo] Mercado da semana 1', 135000, 4],
      ['Ingredientes/Mercado', '[demo] Mercado da semana 3', 100000, 18],
      ['Aluguel', '[demo] Aluguel do ponto', 150000, 5],
      ['Equipe', '[demo] Folha da equipe', 220000, 5],
      ['Energia/Água', '[demo] Energia e água', 52000, 12],
      ['Embalagens', '[demo] Embalagens e descartáveis', 38000, 9],
    ]],
  ];
  for (const [offset, entries] of entriesByMonth) {
    for (const [category, description, amount, day] of entries) {
      db.prepare(`INSERT INTO finance_entries (establishment_id, kind, category, description, amount_cents, entry_date, source, created_at)
        VALUES (?, 'despesa', ?, ?, ?, ?, 'demo', ?)`)
        .run(estId, category, description, amount, dateOf(offset, day), nowIso());
    }
  }
  // Pedidos históricos entregues (preços do cardápio de teste + taxa 0,99).
  const catalog = new Map();
  for (const cat of est.categories || []) for (const prod of cat.products || []) catalog.set(prod.name, prod.priceCents);
  const combos = [
    [['Burger de Teste', 1], ['Refrigerante Lata (teste)', 1]],
    [['Burger de Teste', 2], ['Batata Frita de Teste', 1]],
    [['Batata Frita de Teste', 1], ['Refrigerante Lata (teste)', 2]],
    [['Burger de Teste', 1], ['Batata Frita de Teste', 1], ['Refrigerante Lata (teste)', 1]],
  ];
  const counts = [[-2, 12], [-1, 16], [0, 10]];
  for (const [offset, count] of counts) {
    for (let i = 0; i < count; i++) {
      const combo = combos[i % combos.length];
      const fulfillment = i % 3 === 2 ? 'retirada' : 'entrega';
      let subtotal = 0;
      const lines = combo.map(([name, qty]) => {
        const unit = catalog.get(name) || 0;
        subtotal += unit * qty;
        return { name, qty, unit, line: unit * qty };
      });
      const fee = fulfillment === 'retirada' ? 0
        : (est.freeAboveCents > 0 && subtotal >= est.freeAboveCents ? 0 : (est.deliveryFeeCents || 0));
      const serviceFee = 99;
      const createdAt = `${dateOf(offset, 1 + (i % 27))}T15:00:00.000Z`;
      const ord = db.prepare(`INSERT INTO orders
        (establishment_id, tracking_code, customer_name, customer_whatsapp, fulfillment, address, payment_method, payment_status, status, subtotal_cents, delivery_fee_cents, service_fee_cents, source, channel, total_cents, note, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'entregue', ?, ?, ?, 'cliente', 'cardapio', ?, ?, ?)`)
        .run(estId, `DEMO-${offset + 2}-${String(i + 1).padStart(2, '0')}`, '[demo] Cliente', '(11) 98888-0000',
          fulfillment, fulfillment === 'entrega' ? 'Rua de Teste, 100' : '',
          i % 2 ? 'dinheiro' : 'pix', i % 2 ? 'pagar_na_entrega' : 'pago',
          subtotal, fee, serviceFee, subtotal + fee + serviceFee, '[demo] pedido histórico', createdAt);
      const orderId = Number(ord.lastInsertRowid);
      for (const line of lines) {
        db.prepare('INSERT INTO order_items (order_id, product_id, product_name, unit_price_cents, qty, line_total_cents, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(orderId, productIdByName.get(line.name) || null, line.name, line.unit, line.qty, line.line, '');
      }
    }
  }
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
      if (est.slug === 'teste-01') seedDemoFinance(db, est, estId, productIdByName);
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
    db.exec(`DELETE FROM finance_entries; DELETE FROM reviews;
      DELETE FROM tab_item_addons; DELETE FROM tab_items; DELETE FROM tabs; DELETE FROM dining_tables;
      DELETE FROM sessions; DELETE FROM admin_sessions; DELETE FROM login_attempts; DELETE FROM audit_log;
      DELETE FROM notifications; DELETE FROM order_item_addons; DELETE FROM order_items; DELETE FROM orders;
      DELETE FROM shopping_items; DELETE FROM inventory_items; DELETE FROM addons; DELETE FROM products;
      DELETE FROM uploads; DELETE FROM asaas_customers;
      DELETE FROM categories; DELETE FROM establishments;`);
    seed(db);
    console.log('Seed aplicado (reset).');
  } else {
    console.log(seedIfEmpty(db) ? 'Seed aplicado.' : 'Banco já tinha lojas; seed ignorado.');
  }
}

module.exports = { seedIfEmpty, seed };
