/**
 * Gera migrations/0002_seed.sql a partir de src/seed-data.json, com os
 * mesmos IDs determinísticos do seed em tempo de execução (src/seed.js).
 * INSERT OR IGNORE: seguro rodar mais de uma vez.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const seedData = JSON.parse(await readFile(path.join(root, 'src', 'seed-data.json'), 'utf8'));
const NOW = '2026-12-08T05:16:15.397Z';

const q = (v) => (v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);
const n = (v) => (v === null || v === undefined ? 'NULL' : String(Number(v)));

function waLink(phone, message) {
  const d = String(phone || '').replace(/\D/g, '');
  const full = d.length <= 11 ? `55${d}` : d;
  return `https://wa.me/${full}?text=${encodeURIComponent(message)}`;
}

// A 0002 roda antes da 0004 (que cria service_fee_cents): o pedido de
// teste ganha a taxa de R$ 0,99 na 0004; no bootstrap do Worker o seed
// em tempo de execução já insere com a taxa.
const lines = [
  '-- Seed inicial: Brasa Burger (exemplo, sem senha) e teste.01 (demonstração, senha de teste).',
  '-- Gerado por scripts/gen-seed-sql.mjs a partir de src/seed-data.json.',
  '',
];
const counters = { est: 0, cat: 0, prod: 0, addon: 0, inv: 0, shop: 0, order: 0, item: 0, itemAddon: 0, notif: 0 };

for (const est of seedData.establishments) {
  const estId = ++counters.est;
  lines.push(`INSERT OR IGNORE INTO establishments (id, slug, name, kind, tagline, address, whatsapp, delivery_fee_cents, eta_min, eta_max, free_above_cents, is_open, owner_password_hash, created_at) VALUES (${n(estId)}, ${q(est.slug)}, ${q(est.name)}, ${q(est.kind)}, ${q(est.tagline || '')}, ${q(est.address || '')}, ${q(est.whatsapp || '')}, ${n(est.deliveryFeeCents || 0)}, ${n(est.etaMin ?? 30)}, ${n(est.etaMax ?? 50)}, ${n(est.freeAboveCents || 0)}, ${est.isOpen ? 1 : 0}, ${q(est.ownerPasswordHash || null)}, ${q(NOW)});`);
  const productIdByName = new Map();
  (est.categories || []).forEach((cat, ci) => {
    const catId = ++counters.cat;
    lines.push(`INSERT OR IGNORE INTO categories (id, establishment_id, name, sort) VALUES (${n(catId)}, ${n(estId)}, ${q(cat.name)}, ${n(ci)});`);
    for (const p of cat.products || []) {
      const pid = ++counters.prod;
      productIdByName.set(p.name, pid);
      lines.push(`INSERT OR IGNORE INTO products (id, establishment_id, category_id, name, description, price_cents, image, model_kind, available) VALUES (${n(pid)}, ${n(estId)}, ${n(catId)}, ${q(p.name)}, ${q(p.description || '')}, ${n(p.priceCents)}, ${q(p.image || '')}, ${q(p.modelKind || 'plate')}, 1);`);
      for (const a of p.addons || []) {
        lines.push(`INSERT OR IGNORE INTO addons (id, product_id, name, price_cents, max_qty) VALUES (${n(++counters.addon)}, ${n(pid)}, ${q(a.name)}, ${n(a.priceCents)}, ${n(a.maxQty || 1)});`);
      }
    }
  });
  for (const item of est.inventory || []) {
    lines.push(`INSERT OR IGNORE INTO inventory_items (id, establishment_id, name, qty, unit, min_qty) VALUES (${n(++counters.inv)}, ${n(estId)}, ${q(item.name)}, ${n(item.qty)}, ${q(item.unit || 'un')}, ${n(item.minQty || 0)});`);
  }
  for (const item of est.shopping || []) {
    lines.push(`INSERT OR IGNORE INTO shopping_items (id, establishment_id, name, qty, unit, bought, created_at) VALUES (${n(++counters.shop)}, ${n(estId)}, ${q(item.name)}, ${n(item.qty || 1)}, ${q(item.unit || 'un')}, ${item.bought ? 1 : 0}, ${q(NOW)});`);
  }
  for (const o of est.orders || []) {
    let subtotal = 0;
    const orderLines = (o.items || []).map((it) => {
      const addonsTotal = (it.addons || []).reduce((s, a) => s + a.priceCents * a.qty, 0);
      const line = (it.unitPriceCents + addonsTotal) * it.qty;
      subtotal += line;
      return { ...it, line };
    });
    const fee = o.fulfillment === 'retirada' ? 0 : (est.freeAboveCents > 0 && subtotal >= est.freeAboveCents ? 0 : (est.deliveryFeeCents || 0));
    const orderId = ++counters.order;
    lines.push(`INSERT OR IGNORE INTO orders (id, establishment_id, tracking_code, customer_name, customer_whatsapp, fulfillment, address, payment_method, payment_status, status, subtotal_cents, delivery_fee_cents, total_cents, note, created_at) VALUES (${n(orderId)}, ${n(estId)}, ${q(o.trackingCode)}, ${q(o.customerName)}, ${q(o.customerWhatsapp)}, ${q(o.fulfillment || 'entrega')}, ${q(o.address || '')}, ${q(o.paymentMethod || 'pix')}, ${q(o.paymentStatus || 'aguardando_pagamento')}, ${q(o.status || 'novo')}, ${n(subtotal)}, ${n(fee)}, ${n(subtotal + fee)}, ${q(o.note || '')}, ${q(o.createdAt || NOW)});`);
    for (const line of orderLines) {
      const itemId = ++counters.item;
      lines.push(`INSERT OR IGNORE INTO order_items (id, order_id, product_id, product_name, unit_price_cents, qty, line_total_cents, note) VALUES (${n(itemId)}, ${n(orderId)}, ${n(productIdByName.get(line.productName) || null)}, ${q(line.productName)}, ${n(line.unitPriceCents)}, ${n(line.qty)}, ${n(line.line)}, ${q(line.note || '')});`);
      for (const a of line.addons || []) {
        lines.push(`INSERT OR IGNORE INTO order_item_addons (id, order_item_id, addon_name, price_cents, qty) VALUES (${n(++counters.itemAddon)}, ${n(itemId)}, ${q(a.name)}, ${n(a.priceCents)}, ${n(a.qty)});`);
      }
    }
    const msg = `Olá! Seu pedido #${orderId} na ${est.name} foi recebido e está aguardando confirmação. Código de acompanhamento: ${o.trackingCode}`;
    lines.push(`INSERT OR IGNORE INTO notifications (id, order_id, message, channel, wa_link, recipient, created_at) VALUES (${n(++counters.notif)}, ${n(orderId)}, ${q(msg)}, 'manual_wa_me', ${q(waLink(o.customerWhatsapp, msg))}, 'cliente', ${q(o.createdAt || NOW)});`);
  }
}

await writeFile(path.join(root, 'migrations', '0002_seed.sql'), lines.join('\n') + '\n');
console.log(`migrations/0002_seed.sql gerado (${lines.length} linhas).`);

/* Também gera src/schema.js a partir de migrations/0001_schema.sql: o
   Worker cria as tabelas sozinho na primeira abertura (publicação só
   pelo painel, sem CLI). As migrations continuam valendo para quem usa
   o wrangler. */
const schemaSql = await readFile(path.join(root, 'migrations', '0001_schema.sql'), 'utf8');
const statements = schemaSql
  .split('\n')
  .filter((line) => !line.trim().startsWith('--'))
  .join('\n')
  .split(';')
  .map((s) => s.trim())
  .filter(Boolean);
const schemaJs = `/** Gerado por scripts/gen-seed-sql.mjs a partir de migrations/0001_schema.sql. Não edite à mão. */\nexport const SCHEMA_STATEMENTS = ${JSON.stringify(statements, null, 2)};\n`;
await writeFile(path.join(root, 'src', 'schema.js'), schemaJs);
console.log(`src/schema.js gerado (${statements.length} comandos).`);
