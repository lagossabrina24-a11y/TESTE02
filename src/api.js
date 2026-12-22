'use strict';
/**
 * API — toda a validação mora aqui:
 * - preço SEMPRE recalculado no servidor (o cliente manda só ids e quantidades;
 *   qualquer campo de preço enviado pelo navegador é ignorado);
 * - dono autenticado por sessão, com isolamento multi-tenant: a sessão só
 *   acessa a própria loja (storeId da rota precisa ser o da sessão);
 * - acompanhamento de pedido só com código (nunca só pelo número).
 */
const { nowIso } = require('./db');
const auth = require('./auth');
const payments = require('./payments');
const whatsapp = require('./whatsapp');
const { answerFinanceQuestion, shiftMonth } = require('./finance-ai');

/* Taxa de serviço fixa da plataforma: R$ 0,99 em toda finalização de
   pedido pelo cliente no cardápio (entrega e retirada), recalculada no
   servidor — qualquer valor vindo do navegador é ignorado. Comanda do
   salão NÃO tem taxa de serviço. Pedido manual lançado pelo dono tem a
   taxa por padrão, mas ele pode desmarcar (includeServiceFee=false). */
const SERVICE_FEE_CENTS = 99;

const PUBLIC_TEST = String(process.env.PUBLIC_TEST || '').toLowerCase() === 'true';

/** Comparação em tempo constante (via hash, sem vazar tamanho). */
function secureEqual(a, b) {
  const crypto = require('node:crypto');
  const ha = crypto.createHash('sha256').update(String(a || '')).digest();
  const hb = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(ha, hb);
}
/** No teste público, definir senha de loja sem senha exige o SETUP_TOKEN da dona da plataforma. */
function setupTokenOk(req) {
  const expected = process.env.SETUP_TOKEN || '';
  if (!expected) return false; // sem token configurado: definição bloqueada (fail-closed)
  return secureEqual(req.headers['x-setup-token'], expected);
}
function adminOk(req) {
  const admin = process.env.PLATFORM_ADMIN_TOKEN || '';
  if (admin && secureEqual(req.headers['x-admin-token'], admin)) return true;
  if (PUBLIC_TEST && setupTokenOk(req)) return true;
  return false;
}

const ORDER_STATUSES = ['novo', 'confirmado', 'preparando', 'pronto_retirada', 'saiu_para_entrega', 'entregue', 'cancelado'];
const TERMINAL = ['entregue', 'cancelado'];
/* Transições aceitas pelo painel do dono (o webhook do WhatsApp usa a
   cadeia para frente de src/whatsapp.js). */
const STATUS_TRANSITIONS = {
  novo: ['confirmado', 'cancelado'],
  confirmado: ['preparando', 'cancelado'],
  preparando: ['pronto_retirada', 'saiu_para_entrega', 'cancelado'],
  pronto_retirada: ['entregue'],
  saiu_para_entrega: ['entregue'],
  entregue: [],
  cancelado: [],
};
/* Cadastro público de loja (modelo de 3 links): tipos aceitos, categorias
   iniciais de cada tipo e endereços reservados da plataforma. */
const STORE_KINDS = ['hamburgueria', 'pizzaria', 'restaurante', 'outro'];
const INITIAL_CATEGORIES = {
  hamburgueria: ['Lanches', 'Acompanhamentos', 'Bebidas', 'Sobremesas'],
  pizzaria: ['Pizzas', 'Bebidas', 'Sobremesas'],
  restaurante: ['Pratos principais', 'Acompanhamentos', 'Bebidas', 'Sobremesas'],
  outro: ['Cardápio', 'Bebidas'],
};
const RESERVED_SLUGS = new Set(['admin', 'painel', 'api', 'loja', 'login', 'www', 'cardapio', 'avaliar', 'health', 'config', 'stores', 'orders', 'owner', 'auth', 'uploads', 'whatsapp', 'payments', 'robots', 'portal']);
const registerAttempts = new Map(); // ip -> [timestamps] (limite simples antiabuso)
function registerRateLimited(ip) {
  const now = Date.now();
  const list = (registerAttempts.get(ip) || []).filter((t) => now - t < 3600_000);
  registerAttempts.set(ip, list);
  return list.length >= 10;
}
function noteRegisterAttempt(ip) {
  const list = registerAttempts.get(ip) || [];
  list.push(Date.now());
  registerAttempts.set(ip, list);
}
const TZ_NAME = process.env.TZ_NAME || 'America/Sao_Paulo';
/* Personalização por loja (22/12/2026): paletas e layouts permitidos.
   O cliente aplica as cores via variáveis CSS a partir do payload público. */
const STORE_THEMES = ['atual', 'padrao-azul', 'acai-roxo', 'hamburguer-laranja', 'hotdog-vermelho'];
const PRODUCT_LAYOUTS = ['lista', 'grade'];
/* Tema da própria dashboard (22/12/2026): claro/escuro + cor de destaque
   hex, por loja, só nas settings do dono (nunca no payload público).
   Padrão 'claro' + '#ea580c' = visual atual do painel. */
const DASHBOARD_THEMES = ['claro', 'escuro'];
const DASHBOARD_ACCENT_DEFAULT = '#ea580c';
function validDashboardAccent(v) {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim()) ? v.trim().toLowerCase() : null;
}

function json(res, status, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), ...(extraHeaders || {}) });
  res.end(body);
}
function fail(res, status, message, code) { json(res, status, { error: message, code: code || 'error' }); }

function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > limit) { reject(new Error('body_too_large')); req.destroy(); } });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(new Error('invalid_json')); }
    });
    req.on('error', reject);
  });
}

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return req.socket.remoteAddress || '';
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k) out[k] = decodeURIComponent(v.join('=') || '');
  }
  return out;
}
function requestToken(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7);
  return parseCookies(req).session || '';
}
function sessionCookie(token, expiresAt) {
  const secure = process.env.COOKIE_SECURE === 'true' ? '; Secure' : '';
  return `session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Expires=${new Date(expiresAt).toUTCString()}${secure}`;
}

function slugify(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}
function intIn(value, min, max, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}
function str(value, max) { return String(value ?? '').trim().slice(0, max); }

const MAX_PHOTO_BYTES = 2_000_000;
const PHOTO_MIMES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
function photoKind(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
function parsePhotoDataUrl(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!m) return { error: 'Envie uma foto JPG, PNG ou WebP.' };
  let buf;
  try { buf = Buffer.from(m[2].replace(/\s/g, ''), 'base64'); } catch { return { error: 'Foto inválida.' }; }
  if (!buf.length || buf.length > MAX_PHOTO_BYTES) return { error: 'A foto precisa ter no máximo 2 MB. O painel reduz a foto antes de enviar.' };
  const kind = photoKind(buf);
  if (!kind || kind !== m[1]) return { error: 'O arquivo não é uma foto JPG, PNG ou WebP válida.' };
  return { mime: kind, buf };
}
function uploadIdOf(image) {
  const m = /^upload:(\d+)$/.exec(String(image || ''));
  return m ? Number(m[1]) : null;
}
function validProductImage(db, storeId, image) {
  const value = str(image, 200);
  if (!value) return { ok: true, value: '' };
  const uploadId = uploadIdOf(value);
  if (uploadId !== null) {
    const row = db.prepare('SELECT id FROM uploads WHERE id = ? AND establishment_id = ?').get(uploadId, storeId);
    if (!row) return { ok: false };
    return { ok: true, value };
  }
  // Fotos embutidas do cardápio de exemplo: só nome de arquivo simples.
  if (/^[a-z0-9][a-z0-9._-]*\.(jpg|jpeg|png|webp|svg)$/i.test(value)) return { ok: true, value };
  return { ok: false };
}
function deleteUploadIfOwned(db, storeId, image) {
  const uploadId = uploadIdOf(image);
  if (uploadId !== null) db.prepare('DELETE FROM uploads WHERE id = ? AND establishment_id = ?').run(uploadId, storeId);
}

function ratingFor(db, storeId) {
  const row = db.prepare('SELECT COUNT(*) AS n, COALESCE(AVG(stars), 0) AS avg FROM reviews WHERE establishment_id = ?').get(storeId);
  return { average: row.n ? Math.round(row.avg * 10) / 10 : 0, count: row.n };
}
function publicStore(row, rating) {
  return {
    id: row.id, slug: row.slug, name: row.name, kind: row.kind, tagline: row.tagline,
    address: row.address, whatsapp: row.whatsapp, deliveryFeeCents: row.delivery_fee_cents,
    etaMin: row.eta_min, etaMax: row.eta_max, freeAboveCents: row.free_above_cents,
    isOpen: row.is_open === undefined ? true : !!row.is_open, hasOwnerPassword: !!row.owner_password_hash,
    suspended: !!row.suspended,
    theme: STORE_THEMES.includes(row.theme) ? row.theme : 'atual',
    productLayout: PRODUCT_LAYOUTS.includes(row.product_layout) ? row.product_layout : 'lista',
    logoUploadId: row.logo_upload_id || null,
    logoUrl: row.logo_upload_id ? `/api/uploads/${row.logo_upload_id}` : null,
    whatsappAiEnabled: !!row.whatsapp_ai_enabled,
    rating: rating || { average: 0, count: 0 },
  };
}
/* Configurações do dono: tema/layout/logo/aberta-fechada/IA do WhatsApp.
   A IA do WhatsApp é só preferência guardada: sem a API oficial do
   WhatsApp Business conectada ela NÃO responde ninguém; o toggle passa a
   valer quando a conexão oficial existir. */
function storeSettings(row) {
  const pub = publicStore(row);
  const whatsappConnected = !!(process.env.WHATSAPP_API_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
  return {
    theme: pub.theme, productLayout: pub.productLayout,
    logoUploadId: pub.logoUploadId, logoUrl: pub.logoUrl,
    dashboardTheme: DASHBOARD_THEMES.includes(row.dashboard_theme) ? row.dashboard_theme : 'claro',
    dashboardAccent: validDashboardAccent(row.dashboard_accent) || DASHBOARD_ACCENT_DEFAULT,
    isOpen: pub.isOpen, whatsappAiEnabled: pub.whatsappAiEnabled,
    whatsappAiConnected: whatsappConnected,
    whatsappAiStatus: whatsappConnected ? 'conectado' : 'nao_conectado',
    whatsappAiMessage: whatsappConnected
      ? 'API oficial do WhatsApp Business configurada nesta plataforma.'
      : 'Não conectado — depende da API oficial do WhatsApp Business. A preferência fica guardada e valerá quando conectar.',
  };
}
function storeSuspended(res) {
  fail(res, 403, 'Esta loja está temporariamente indisponível na plataforma.', 'store_suspended');
}
function getStoreBySlug(db, slug) { return db.prepare('SELECT * FROM establishments WHERE slug = ?').get(slug); }
function getStoreById(db, id) { return db.prepare('SELECT * FROM establishments WHERE id = ?').get(id); }

function menuFor(db, store) {
  const cats = db.prepare('SELECT * FROM categories WHERE establishment_id = ? ORDER BY sort, id').all(store.id);
  const pub = publicStore(store, ratingFor(db, store.id));
  return {
    store: pub,
    theme: pub.theme, productLayout: pub.productLayout, logoUrl: pub.logoUrl, isOpen: pub.isOpen,
    categories: cats.map((c) => ({
      id: c.id, name: c.name,
      products: db.prepare('SELECT * FROM products WHERE category_id = ? ORDER BY id').all(c.id).map((p) => ({
        id: p.id, name: p.name, description: p.description, priceCents: p.price_cents,
        image: p.image, modelKind: p.model_kind, available: !!p.available,
        addons: db.prepare('SELECT * FROM addons WHERE product_id = ? ORDER BY id').all(p.id)
          .map((a) => ({ id: a.id, name: a.name, priceCents: a.price_cents, maxQty: a.max_qty })),
      })),
    })),
  };
}

function orderView(db, o, opts = {}) {
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(o.id).map((it) => ({
    id: it.id, productId: it.product_id, productName: it.product_name, unitPriceCents: it.unit_price_cents,
    qty: it.qty, lineTotalCents: it.line_total_cents, note: it.note,
    addons: db.prepare('SELECT * FROM order_item_addons WHERE order_item_id = ? ORDER BY id').all(it.id)
      .map((a) => ({ name: a.addon_name, priceCents: a.price_cents, qty: a.qty })),
  }));
  return {
    id: o.id, establishmentId: o.establishment_id, trackingCode: o.tracking_code,
    customerName: o.customer_name, customerWhatsapp: o.customer_whatsapp, fulfillment: o.fulfillment,
    address: o.address, paymentMethod: o.payment_method, paymentStatus: o.payment_status,
    // Pix real (Asaas): payload/QR só existem com o gateway ativo e cobrança criada.
    // A imagem vai só na criação e no acompanhamento (não pesa a lista do dono).
    pixPayload: o.pix_payload || '',
    pixQrImage: opts.includePixImage ? (o.pix_qr_image || '') : '',
    pixExpiresAt: o.pix_expires_at || '',
    status: o.status, subtotalCents: o.subtotal_cents, deliveryFeeCents: o.delivery_fee_cents,
    serviceFeeCents: o.service_fee_cents || 0, source: o.source || 'cliente', channel: o.channel || 'cardapio',
    totalCents: o.total_cents, note: o.note, createdAt: o.created_at, items,
    review: (() => {
      const r = db.prepare('SELECT stars, comment, created_at FROM reviews WHERE order_id = ?').get(o.id);
      return r ? { stars: r.stars, comment: r.comment, createdAt: r.created_at } : null;
    })(),
  };
}

function dayKey(iso) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ_NAME, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}
function dayLabel(key) { const [, m, d] = key.split('-'); return `${d}/${m}`; }
function shiftDay(key, delta) {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

/* --- módulo Salão: mesas e comandas (só painel do dono) --- */
const TAB_PAYMENT_METHODS = ['pix', 'dinheiro', 'cartao'];
function tabView(db, t) {
  const items = db.prepare('SELECT * FROM tab_items WHERE tab_id = ? ORDER BY id').all(t.id).map((it) => ({
    id: it.id, productId: it.product_id, productName: it.product_name, unitPriceCents: it.unit_price_cents,
    qty: it.qty, lineTotalCents: it.line_total_cents, note: it.note, createdAt: it.created_at,
    addons: db.prepare('SELECT * FROM tab_item_addons WHERE tab_item_id = ? ORDER BY id').all(it.id)
      .map((a) => ({ name: a.addon_name, priceCents: a.price_cents, qty: a.qty })),
  }));
  return {
    id: t.id, establishmentId: t.establishment_id, tableId: t.table_id, tableName: t.table_name,
    customerName: t.customer_name, status: t.status, paymentMethod: t.payment_method,
    totalCents: t.total_cents, openedAt: t.opened_at, closedAt: t.closed_at, items,
    // Tempos do salão: quantos itens, quando foi o último pedido e se já pediu.
    itemsCount: items.reduce((sum, i) => sum + i.qty, 0),
    lastItemAt: items.length ? items.map((i) => i.createdAt).sort().slice(-1)[0] : null,
    hasOrdered: items.length > 0,
  };
}
function recalcTabTotal(db, tabId) {
  const row = db.prepare('SELECT COALESCE(SUM(line_total_cents), 0) AS total FROM tab_items WHERE tab_id = ?').get(tabId);
  db.prepare('UPDATE tabs SET total_cents = ? WHERE id = ?').run(row.total, tabId);
  return row.total;
}
function salonView(db, store) {
  const openTabs = db.prepare("SELECT * FROM tabs WHERE establishment_id = ? AND status = 'aberta' ORDER BY opened_at, id").all(store.id)
    .map((t) => tabView(db, t));
  const tables = db.prepare('SELECT * FROM dining_tables WHERE establishment_id = ? ORDER BY sort, id').all(store.id).map((r) => {
    const tabs = openTabs.filter((t) => t.tableId === r.id);
    const lastOrders = tabs.map((t) => t.lastItemAt).filter(Boolean).sort();
    return {
      id: r.id, name: r.name, seats: r.seats, occupied: tabs.length > 0, openTabs: tabs.length,
      openTotalCents: tabs.reduce((sum, t) => sum + t.totalCents, 0),
      oldestOpenedAt: tabs.length ? tabs.map((t) => t.openedAt).sort()[0] : null,
      // Tempos da mesa: desde quando está no local, último pedido e se já pediu.
      openedAt: tabs.length ? tabs.map((t) => t.openedAt).sort()[0] : null,
      lastOrderAt: lastOrders.length ? lastOrders.slice(-1)[0] : null,
      hasOrdered: tabs.some((t) => t.hasOrdered),
    };
  });
  const today = dayKey(nowIso());
  const historyToday = db.prepare("SELECT * FROM tabs WHERE establishment_id = ? AND status != 'aberta' ORDER BY closed_at DESC, id DESC LIMIT 100").all(store.id)
    .filter((t) => t.closed_at && dayKey(t.closed_at) === today)
    .map((t) => tabView(db, t));
  return { tables, openTabs, historyToday };
}
function createDefaultTables(db, storeId) {
  for (let i = 1; i <= 8; i++) {
    db.prepare('INSERT OR IGNORE INTO dining_tables (establishment_id, name, seats, sort, created_at) VALUES (?, ?, 0, ?, ?)')
      .run(storeId, `Mesa ${i}`, i, nowIso());
  }
}


/* --- financeiro mensal + lançamentos (despesas/receitas) --- */
const FINANCE_CATEGORIES = ['Ingredientes/Mercado', 'Equipe', 'Aluguel', 'Energia/Água', 'Gás', 'Embalagens', 'Marketing', 'Taxas', 'Outros'];
function validMonth(value) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(value || '')); }
function currentMonth() { return dayKey(nowIso()).slice(0, 7); }
function validEntryDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}
function financeEntryView(r) {
  return {
    id: r.id, kind: r.kind, category: r.category, description: r.description,
    amountCents: r.amount_cents, entryDate: r.entry_date, source: r.source || 'manual',
    shoppingItemId: r.shopping_item_id || null, createdAt: r.created_at,
  };
}
/**
 * Resumo financeiro de um mês ('YYYY-MM'), no fuso da loja (TZ_NAME/dayKey):
 * pedidos não cancelados pela data de criação, comandas fechadas pela data
 * de fechamento e lançamentos manuais pela entry_date. A taxa de serviço já
 * está dentro do total do pedido — serviceFeesCents é só o detalhamento,
 * nunca somado de novo ao faturamento.
 */
function financeSummary(db, storeId, month) {
  const inMonth = (iso) => !!iso && dayKey(iso).slice(0, 7) === month;
  const orders = db.prepare("SELECT * FROM orders WHERE establishment_id = ? AND status != 'cancelado'").all(storeId)
    .filter((o) => inMonth(o.created_at));
  const tabs = db.prepare("SELECT * FROM tabs WHERE establishment_id = ? AND status = 'fechada'").all(storeId)
    .filter((t) => inMonth(t.closed_at));
  const entries = db.prepare('SELECT * FROM finance_entries WHERE establishment_id = ? AND substr(entry_date, 1, 7) = ?').all(storeId, month);
  const ordersRevenueCents = orders.reduce((sum, o) => sum + o.total_cents, 0);
  const tabsRevenueCents = tabs.reduce((sum, t) => sum + t.total_cents, 0);
  const manualIncomeCents = entries.filter((e) => e.kind === 'receita').reduce((sum, e) => sum + e.amount_cents, 0);
  const expenses = entries.filter((e) => e.kind === 'despesa');
  const expensesCents = expenses.reduce((sum, e) => sum + e.amount_cents, 0);
  const byCat = new Map();
  for (const e of expenses) {
    const cur = byCat.get(e.category) || { category: e.category, totalCents: 0, count: 0 };
    cur.totalCents += e.amount_cents; cur.count += 1; byCat.set(e.category, cur);
  }
  const topMap = new Map();
  const addTop = (name, qty, totalCents) => {
    const cur = topMap.get(name) || { name, qty: 0, totalCents: 0 };
    cur.qty += qty; cur.totalCents += totalCents; topMap.set(name, cur);
  };
  for (const o of orders) {
    for (const it of db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(o.id)) addTop(it.product_name, it.qty, it.line_total_cents);
  }
  for (const t of tabs) {
    for (const it of db.prepare('SELECT * FROM tab_items WHERE tab_id = ?').all(t.id)) addTop(it.product_name, it.qty, it.line_total_cents);
  }
  const revenueCents = ordersRevenueCents + tabsRevenueCents + manualIncomeCents;
  const salesCount = orders.length + tabs.length;
  return {
    month, ordersRevenueCents, tabsRevenueCents, manualIncomeCents, revenueCents,
    serviceFeesCents: orders.reduce((sum, o) => sum + (o.service_fee_cents || 0), 0),
    deliveryFeesCents: orders.reduce((sum, o) => sum + o.delivery_fee_cents, 0),
    expensesCents,
    expensesByCategory: [...byCat.values()].sort((a, b) => b.totalCents - a.totalCents),
    resultCents: revenueCents - expensesCents,
    ordersCount: orders.length, tabsCount: tabs.length, salesCount,
    // Ticket médio das vendas (pedidos + comandas), sem receita manual.
    avgTicketCents: salesCount ? Math.round((ordersRevenueCents + tabsRevenueCents) / salesCount) : 0,
    topProducts: [...topMap.values()].sort((a, b) => b.qty - a.qty || b.totalCents - a.totalCents).slice(0, 5),
  };
}
function financeComparison(current, previous) {
  const pctOf = (delta, base) => (base ? Math.round((delta / Math.abs(base)) * 1000) / 10 : null);
  const curCats = new Map(current.expensesByCategory.map((c) => [c.category, c.totalCents]));
  const prevCats = new Map(previous.expensesByCategory.map((c) => [c.category, c.totalCents]));
  return {
    month: current.month, compareMonth: previous.month,
    revenueDeltaCents: current.revenueCents - previous.revenueCents,
    revenueDeltaPct: pctOf(current.revenueCents - previous.revenueCents, previous.revenueCents),
    expensesDeltaCents: current.expensesCents - previous.expensesCents,
    expensesDeltaPct: pctOf(current.expensesCents - previous.expensesCents, previous.expensesCents),
    resultDeltaCents: current.resultCents - previous.resultCents,
    resultDeltaPct: pctOf(current.resultCents - previous.resultCents, previous.resultCents),
    categories: [...new Set([...curCats.keys(), ...prevCats.keys()])]
      .map((category) => ({
        category, currentCents: curCats.get(category) || 0, previousCents: prevCats.get(category) || 0,
        deltaCents: (curCats.get(category) || 0) - (prevCats.get(category) || 0),
      }))
      .sort((a, b) => Math.abs(b.deltaCents) - Math.abs(a.deltaCents)),
  };
}

/**
 * Precifica itens de pedido SEMPRE pelo cardápio da loja (ids + quantidades;
 * preço enviado pelo navegador é ignorado). Usado pelo pedido do cliente e
 * pelo lançamento manual do dono.
 */
function priceOrderItems(db, store, itemsIn) {
  const lines = [];
  let subtotal = 0;
  for (const it of itemsIn) {
    const product = db.prepare('SELECT * FROM products WHERE id = ? AND establishment_id = ?').get(Number(it.productId), store.id);
    if (!product || !product.available) return { error: 'Um dos produtos não está disponível nesta loja.', code: 'product_unavailable' };
    const qty = intIn(it.qty, 1, 50, 1);
    const addons = [];
    let addonsTotal = 0;
    for (const ad of Array.isArray(it.addons) ? it.addons : []) {
      const addon = db.prepare('SELECT * FROM addons WHERE id = ? AND product_id = ?').get(Number(ad.addonId), product.id);
      if (!addon) return { error: 'Adicional inválido para este produto.', code: 'addon_invalid' };
      if (Number(ad.qty) > addon.max_qty) return { error: `Quantidade do adicional "${addon.name}" acima do máximo (${addon.max_qty}).`, code: 'addon_qty' };
      const aq = intIn(ad.qty, 1, addon.max_qty, 1);
      addons.push({ name: addon.name, priceCents: addon.price_cents, qty: aq });
      addonsTotal += addon.price_cents * aq;
    }
    const lineTotal = (product.price_cents + addonsTotal) * qty;
    subtotal += lineTotal;
    lines.push({ product, qty, addons, lineTotal, note: str(it.note, 200) });
  }
  return { lines, subtotal };
}
function insertOrderItems(db, orderId, lines) {
  for (const line of lines) {
    const oi = db.prepare('INSERT INTO order_items (order_id, product_id, product_name, unit_price_cents, qty, line_total_cents, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(orderId, line.product.id, line.product.name, line.product.price_cents, line.qty, line.lineTotal, line.note);
    for (const a of line.addons) {
      db.prepare('INSERT INTO order_item_addons (order_item_id, addon_name, price_cents, qty) VALUES (?, ?, ?, ?)')
        .run(Number(oi.lastInsertRowid), a.name, a.priceCents, a.qty);
    }
  }
}
function deliveryFeeFor(store, fulfillment, subtotal) {
  return fulfillment === 'retirada' ? 0 : (store.free_above_cents > 0 && subtotal >= store.free_above_cents ? 0 : store.delivery_fee_cents);
}
function newTrackingCode(db) {
  let code = auth.randomTrackingCode();
  while (db.prepare('SELECT id FROM orders WHERE tracking_code = ?').get(code)) code = auth.randomTrackingCode();
  return code;
}

function requireOwnerSession(db, req, res) {
  const session = auth.getSession(db, requestToken(req));
  if (!session) { fail(res, 401, 'Sessão expirada ou ausente. Faça login no painel.', 'unauthorized'); return null; }
  const store = getStoreById(db, session.establishment_id);
  if (!store) { fail(res, 404, 'Loja não encontrada.', 'not_found'); return null; }
  if (store.suspended) { storeSuspended(res); return null; }
  return { session, store };
}
/** Valida e aplica settings parciais; retorna {error,status,code} ou {store}. */
function applyStoreSettings(db, store, body) {
  const updates = {};
  if (body.theme !== undefined) {
    if (!STORE_THEMES.includes(body.theme)) return { status: 400, code: 'theme_invalid', error: 'Tema inválido. Escolha uma das paletas disponíveis.' };
    updates.theme = body.theme;
  }
  if (body.productLayout !== undefined) {
    if (!PRODUCT_LAYOUTS.includes(body.productLayout)) return { status: 400, code: 'layout_invalid', error: 'Layout inválido. Escolha lista ou grade.' };
    updates.product_layout = body.productLayout;
  }
  if (body.logoUploadId !== undefined) {
    if (body.logoUploadId === null || body.logoUploadId === '') {
      updates.logo_upload_id = null;
    } else {
      const logoId = Number(body.logoUploadId);
      if (!Number.isInteger(logoId) || logoId <= 0) return { status: 400, code: 'logo_invalid', error: 'Logo inválida.' };
      const row = db.prepare('SELECT id FROM uploads WHERE id = ? AND establishment_id = ?').get(logoId, store.id);
      if (!row) return { status: 403, code: 'logo_other_store', error: 'Esta foto não pertence à sua loja.' };
      updates.logo_upload_id = logoId;
    }
  }
  if (body.isOpen !== undefined) {
    if (typeof body.isOpen !== 'boolean') return { status: 400, code: 'is_open_invalid', error: 'Informe se a loja está aberta ou fechada.' };
    updates.is_open = body.isOpen ? 1 : 0;
  }
  if (body.whatsappAiEnabled !== undefined) {
    if (typeof body.whatsappAiEnabled !== 'boolean') return { status: 400, code: 'whatsapp_ai_invalid', error: 'Informe ligado ou desligado para a IA do WhatsApp.' };
    updates.whatsapp_ai_enabled = body.whatsappAiEnabled ? 1 : 0;
  }
  if (body.dashboardTheme !== undefined) {
    if (!DASHBOARD_THEMES.includes(body.dashboardTheme)) return { status: 400, code: 'dashboard_theme_invalid', error: 'Tema da dashboard inválido. Escolha claro ou escuro.' };
    updates.dashboard_theme = body.dashboardTheme;
  }
  if (body.dashboardAccent !== undefined) {
    const accent = validDashboardAccent(body.dashboardAccent);
    if (!accent) return { status: 400, code: 'dashboard_accent_invalid', error: 'Cor de destaque inválida. Use uma cor no formato #rrggbb.' };
    updates.dashboard_accent = accent;
  }
  const keys = Object.keys(updates);
  if (keys.length) {
    db.prepare(`UPDATE establishments SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
      .run(...keys.map((k) => updates[k]), store.id);
    auth.audit(db, store.id, 'store_settings_updated', keys.join(','));
  }
  return { store: getStoreById(db, store.id) };
}
function validImportPrice(v) { return Number.isInteger(v) && v >= 0 && v <= 10000000; }
/* Nome comparável p/ deduplicação: sem acento/caixa/espaço repetido. */
function importNameKey(name) {
  return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}
/**
 * Importação automática de cardápio (foto/texto, 22/12/2026):
 * - item/adicional SEM preço legível (priceCents null/ausente) NÃO sobe com
 *   preço inventado: fica fora e volta em `skipped` (reason 'sem_preco')
 *   para o resumo final mandar completar em Produtos;
 * - preço presente mas inválido (negativo, quebrado, texto) recusa a
 *   importação inteira sem criar nada parcialmente;
 * - deduplicação: categoria com o mesmo nome (sem acento/caixa) é
 *   reaproveitada, e produto com o mesmo nome na mesma categoria NÃO entra
 *   de novo nem atualiza o preço do que já existe — volta em `duplicates`.
 *   Importar a mesma foto duas vezes, portanto, não duplica o cardápio;
 *   para mudar preço de item já importado, o caminho é a aba Produtos.
 * Tudo isolado por loja e gravado em transação.
 */
function importMenu(db, store, body) {
  const categories = body && body.categories;
  if (!Array.isArray(categories) || !categories.length || categories.length > 50) {
    return { status: 400, code: 'import_invalid', error: 'Envie de 1 a 50 categorias para importar.' };
  }
  let totalProducts = 0; let totalAddons = 0;
  for (const cat of categories) {
    if (!cat || !str(cat.name, 60) || String(cat.name).trim().length > 60 || !Array.isArray(cat.products) || cat.products.length > 200) {
      return { status: 400, code: 'import_invalid', error: 'Categoria inválida na importação (nome ou produtos).' };
    }
    totalProducts += cat.products.length;
    if (totalProducts > 500) return { status: 400, code: 'import_invalid', error: 'Importação grande demais: máximo de 500 produtos por vez.' };
    for (const prod of cat.products) {
      const semPreco = prod && (prod.priceCents === null || prod.priceCents === undefined);
      if (!prod || !str(prod.name, 80) || String(prod.name).trim().length > 80 || (!semPreco && !validImportPrice(prod.priceCents))) {
        return { status: 400, code: 'import_price_invalid', error: 'Produto inválido na importação: confira nome e preço (centavos inteiros, zero ou mais; sem preço, envie null).' };
      }
      if (prod.description !== undefined && typeof prod.description !== 'string') {
        return { status: 400, code: 'import_invalid', error: 'Descrição inválida na importação.' };
      }
      const addons = prod.addons === undefined ? [] : prod.addons;
      if (!Array.isArray(addons) || addons.length > 50) {
        return { status: 400, code: 'import_invalid', error: 'Adicionais inválidos na importação.' };
      }
      totalAddons += addons.length;
      if (totalAddons > 2000) return { status: 400, code: 'import_invalid', error: 'Importação grande demais: máximo de 2000 adicionais por vez.' };
      for (const ad of addons) {
        const adSemPreco = ad && (ad.priceCents === null || ad.priceCents === undefined);
        if (!ad || !str(ad.name, 60) || String(ad.name).trim().length > 60 || (!adSemPreco && !validImportPrice(ad.priceCents))
          || (ad.maxQty !== undefined && (!Number.isInteger(ad.maxQty) || ad.maxQty < 1 || ad.maxQty > 20))) {
          return { status: 400, code: 'import_addon_invalid', error: 'Adicional inválido na importação: confira nome, preço e quantidade máxima.' };
        }
      }
    }
  }
  const created = { categories: 0, products: 0, addons: 0 };
  const skipped = [];    // sem preço legível: não subiu
  const duplicates = []; // já existia na mesma categoria: não duplicou
  let categoriesReused = 0;
  db.exec('BEGIN');
  try {
    let sort = (db.prepare('SELECT COALESCE(MAX(sort), -1) AS m FROM categories WHERE establishment_id = ?').get(store.id).m) + 1;
    // Categorias/produtos que a loja já tem (p/ reaproveitar e deduplicar).
    const existingCats = new Map(); // nomeKey -> {id, productKeys:Set}
    for (const c of db.prepare('SELECT id, name FROM categories WHERE establishment_id = ? ORDER BY sort, id').all(store.id)) {
      const key = importNameKey(c.name);
      if (!existingCats.has(key)) existingCats.set(key, { id: c.id, productKeys: new Set() });
    }
    for (const prod of db.prepare('SELECT category_id, name FROM products WHERE establishment_id = ?').all(store.id)) {
      for (const entry of existingCats.values()) {
        if (entry.id === prod.category_id) entry.productKeys.add(importNameKey(prod.name));
      }
    }
    for (const cat of categories) {
      const catName = str(cat.name, 60);
      const catKey = importNameKey(catName);
      let entry = existingCats.get(catKey) || null;
      let categoryId = entry ? entry.id : null;
      // Categoria que já existia (na loja ou criada nesta importação) é
      // reaproveitada, mesmo se todos os produtos forem duplicados/sem preço.
      if (entry) categoriesReused++;
      for (const prod of cat.products) {
        const prodName = str(prod.name, 80);
        if (prod.priceCents === null || prod.priceCents === undefined) {
          skipped.push({ category: catName, product: prodName, reason: 'sem_preco' });
          continue;
        }
        const prodKey = importNameKey(prodName);
        if (entry && entry.productKeys.has(prodKey)) {
          duplicates.push({ category: catName, product: prodName, reason: 'duplicado' });
          continue;
        }
        if (categoryId === null) {
          // Categoria nova só nasce quando um produto realmente vai subir
          // (categoria só com item sem preço/duplicado não cria categoria vazia).
          const catInfo = db.prepare('INSERT INTO categories (establishment_id, name, sort) VALUES (?, ?, ?)')
            .run(store.id, catName, sort++);
          categoryId = Number(catInfo.lastInsertRowid);
          entry = { id: categoryId, productKeys: new Set() };
          existingCats.set(catKey, entry);
          created.categories++;
        }
        const prodInfo = db.prepare(`INSERT INTO products (establishment_id, category_id, name, description, price_cents, image, model_kind, available)
          VALUES (?, ?, ?, ?, ?, '', 'plate', 1)`)
          .run(store.id, categoryId, prodName, str(prod.description, 300), prod.priceCents);
        const productId = Number(prodInfo.lastInsertRowid);
        entry.productKeys.add(prodKey);
        created.products++;
        const addonKeys = new Set();
        for (const ad of prod.addons || []) {
          const adName = str(ad.name, 60);
          if (ad.priceCents === null || ad.priceCents === undefined) {
            skipped.push({ category: catName, product: prodName, addon: adName, reason: 'sem_preco' });
            continue;
          }
          const adKey = importNameKey(adName);
          if (addonKeys.has(adKey)) {
            duplicates.push({ category: catName, product: prodName, addon: adName, reason: 'duplicado' });
            continue;
          }
          addonKeys.add(adKey);
          db.prepare('INSERT INTO addons (product_id, name, price_cents, max_qty) VALUES (?, ?, ?, ?)')
            .run(productId, adName, ad.priceCents, ad.maxQty === undefined ? 1 : ad.maxQty);
          created.addons++;
        }
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
  auth.audit(db, store.id, 'menu_imported',
    `${created.categories} categorias, ${created.products} produtos, ${created.addons} adicionais, ${skipped.length} sem preço fora, ${duplicates.length} duplicados ignorados`);
  return { created, skipped, duplicates, categoriesReused };
}
/** Resposta única das duas rotas de importação (com/sem id na rota). */
function importResponse(r) {
  return {
    ok: true, created: r.created,
    categoriesCreated: r.created.categories, productsCreated: r.created.products, addonsCreated: r.created.addons,
    categoriesReused: r.categoriesReused || 0,
    skipped: r.skipped || [], skippedCount: (r.skipped || []).length,
    duplicates: r.duplicates || [], duplicatesCount: (r.duplicates || []).length,
  };
}
function requireOwner(db, req, res, storeId) {
  const session = auth.getSession(db, requestToken(req));
  if (!session) { fail(res, 401, 'Sessão expirada ou ausente. Faça login no painel.', 'unauthorized'); return null; }
  if (Number(session.establishment_id) !== Number(storeId)) {
    fail(res, 403, 'Esta sessão não tem acesso a esta loja.', 'forbidden_tenant');
    return null;
  }
  const store = getStoreById(db, storeId);
  if (!store) { fail(res, 404, 'Loja não encontrada.', 'not_found'); return null; }
  if (store.suspended) { storeSuspended(res); return null; }
  return { session, store };
}

/* --- super-admin da plataforma (só a dona da plataforma) --- */
const ADMIN_TTL_HOURS = Number(process.env.ADMIN_SESSION_TTL_HOURS || 12);
function adminTokenValid(req, candidate) {
  const admin = process.env.PLATFORM_ADMIN_TOKEN || '';
  if (admin && secureEqual(candidate, admin)) return true;
  if (PUBLIC_TEST && candidate && setupTokenOk({ headers: { 'x-setup-token': candidate } })) return true;
  return false;
}
function adminRequestToken(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7);
  return parseCookies(req).admin_session || req.headers['x-admin-token'] || '';
}
function getAdminSession(db, token) {
  if (!token) return null;
  const crypto = require('node:crypto');
  const hash = crypto.createHash('sha256').update(String(token)).digest('hex');
  const row = db.prepare('SELECT * FROM admin_sessions WHERE token_hash = ?').get(hash);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(hash);
    return null;
  }
  return row;
}
function requireAdmin(db, req, res) {
  if (getAdminSession(db, adminRequestToken(req))) return true;
  if (adminOk(req)) return true; // token direto no cabeçalho (scripts/testes)
  fail(res, 401, 'Acesso de administração exige login com o token da plataforma.', 'admin_unauthorized');
  return false;
}
function adminSessionCookie(token, expiresAt) {
  const secure = process.env.COOKIE_SECURE === 'true' ? '; Secure' : '';
  return `admin_session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Expires=${new Date(expiresAt).toUTCString()}${secure}`;
}
function readRawBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('body_too_large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function handleApi(db, req, res, url) {
  const method = req.method;
  const seg = url.pathname.split('/').filter(Boolean); // ['api', ...]

  // --- webhook do WhatsApp (Meta): verificação e botões de status ---
  if (url.pathname === '/api/whatsapp/webhook') {
    if (method === 'GET') {
      const mode = url.searchParams.get('hub.mode');
      const token = url.searchParams.get('hub.verify_token');
      const challenge = url.searchParams.get('hub.challenge');
      const expected = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '';
      if (mode === 'subscribe' && expected && secureEqual(token, expected)) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(challenge || '');
        return true;
      }
      fail(res, 403, 'Verificação do webhook recusada.', 'webhook_verify_failed');
      return true;
    }
    if (method === 'POST') {
      const raw = await readRawBody(req).catch(() => null);
      if (raw === null) { fail(res, 400, 'Corpo da requisição inválido.', 'invalid_body'); return true; }
      const secret = process.env.WHATSAPP_APP_SECRET || '';
      if (secret) {
        const crypto = require('node:crypto');
        const expected = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
        if (!secureEqual(req.headers['x-hub-signature-256'], expected)) {
          fail(res, 401, 'Assinatura do webhook inválida.', 'webhook_signature');
          return true;
        }
      }
      let payload = {};
      try { payload = JSON.parse(raw.toString('utf8') || '{}'); } catch { payload = {}; }
      const applied = [];
      for (const reply of whatsapp.parseButtonReplies(payload)) {
        const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(reply.orderId);
        if (!order) continue;
        const store = getStoreById(db, order.establishment_id);
        if (!store || store.suspended) continue;
        // Só o número da loja avança o status pelos botões.
        if (!whatsapp.samePhone(reply.from, store.whatsapp)) continue;
        if (!whatsapp.canAdvance(order.status, reply.status)) continue;
        db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(reply.status, order.id);
        const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id);
        await whatsapp.notifyCustomer(db, updated, store);
        auth.audit(db, store.id, 'order_status_whatsapp', `#${order.id} -> ${reply.status}`);
        applied.push({ orderId: order.id, status: reply.status });
      }
      json(res, 200, { ok: true, applied });
      return true;
    }
  }

  const isUpload = method === 'POST' && seg[1] === 'owner' && seg[3] === 'uploads';
  const body = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? await readBody(req, isUpload ? 4_000_000 : 1_000_000).catch((e) => { fail(res, 400, 'Corpo da requisição inválido.', e.message); return null; }) : {};
  if (body === null) return true;

  // --- saúde e configuração pública ---
  if (method === 'GET' && url.pathname === '/api/health') { json(res, 200, { ok: true, service: 'cardapio-digital-externo', time: nowIso() }); return true; }
  if (method === 'GET' && url.pathname === '/api/config') {
    const base = process.env.BASE_DOMAIN || '';
    json(res, 200, {
      publicTest: PUBLIC_TEST,
      firstAccessRequiresSetupToken: PUBLIC_TEST,
      baseDomain: base || null,
      addresses: base
        ? { cardapio: `https://cardapio.${base}`, painel: `https://painel.${base}`, admin: `https://admin.${base}`, api: `https://api.${base}` }
        : { cardapio: '/loja/{slug}', painel: '/painel', admin: '/admin', api: '/api' },
      payments: {
        asaasConfigured: !!payments.asaasConfig().key,
        asaasSandbox: payments.asaasConfig().sandbox,
        // Com o gateway ativo, o checkout pede CPF/CNPJ (o Asaas exige para cobrar).
        pixRequiresCpf: !!payments.asaasConfig().key,
      },
      whatsapp: { businessApiConfigured: !!(process.env.WHATSAPP_API_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID) },
    });
    return true;
  }

  // --- foto enviada pelo dono (pública para o cardápio mostrar) ---
  if (method === 'GET' && seg[1] === 'uploads' && seg[2]) {
    const row = db.prepare('SELECT mime, data, byte_size FROM uploads WHERE id = ?').get(Number(seg[2]));
    if (!row) { fail(res, 404, 'Foto não encontrada.', 'not_found'); return true; }
    const data = Buffer.from(row.data);
    res.writeHead(200, {
      'Content-Type': row.mime, 'Content-Length': data.length,
      'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff',
    });
    res.end(data);
    return true;
  }

  // --- lojas públicas (suspensas ficam fora da vitrine) ---
  if (method === 'GET' && url.pathname === '/api/stores') {
    const rows = db.prepare('SELECT * FROM establishments WHERE suspended = 0 ORDER BY id').all();
    json(res, 200, { stores: rows.map((r) => publicStore(r, ratingFor(db, r.id))) });
    return true;
  }

  // --- cadastro público de loja: o dono se cadastra sozinho ---
  if (method === 'POST' && url.pathname === '/api/stores/register') {
    const ip = clientIp(req);
    if (registerRateLimited(ip)) { fail(res, 429, 'Muitos cadastros seguidos. Aguarde um pouco e tente de novo.', 'register_rate_limited'); return true; }
    const name = str(body.name, 80);
    const kind = str(body.kind, 30).toLowerCase();
    const whatsappNumber = str(body.whatsapp, 30);
    const password = String(body.password || '');
    if (!name) { fail(res, 400, 'Nome da loja é obrigatório.'); return true; }
    if (!STORE_KINDS.includes(kind)) { fail(res, 400, 'Tipo de loja inválido. Escolha hamburgueria, pizzaria, restaurante ou outro.', 'kind_invalid'); return true; }
    if (whatsappNumber.replace(/\D/g, '').length < 10) { fail(res, 400, 'Informe o WhatsApp da loja com DDD.', 'whatsapp_invalid'); return true; }
    if (password.length < 8) { fail(res, 400, 'A senha do dono precisa ter pelo menos 8 caracteres.'); return true; }
    const slug = slugify(body.slug || name);
    if (!slug || slug.length < 3 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || RESERVED_SLUGS.has(slug)) {
      fail(res, 400, 'Endereço da loja inválido. Use letras, números e hífens (mínimo 3 caracteres).', 'slug_invalid');
      return true;
    }
    if (getStoreBySlug(db, slug)) { fail(res, 409, 'Este endereço de loja já está em uso. Escolha outro.', 'slug_taken'); return true; }
    noteRegisterAttempt(ip);
    const info = db.prepare(`INSERT INTO establishments (slug, name, kind, tagline, address, whatsapp, delivery_fee_cents, eta_min, eta_max, free_above_cents, is_open, owner_password_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`)
      .run(slug, name, kind, str(body.tagline, 120), str(body.address, 200), whatsappNumber,
        intIn(body.deliveryFeeCents, 0, 100000, 0), intIn(body.etaMin, 0, 600, 30), intIn(body.etaMax, 0, 900, 50),
        intIn(body.freeAboveCents, 0, 10000000, 0), auth.hashPassword(password), nowIso());
    const store = getStoreById(db, Number(info.lastInsertRowid));
    (INITIAL_CATEGORIES[kind] || INITIAL_CATEGORIES.outro).forEach((catName, i) => {
      db.prepare('INSERT INTO categories (establishment_id, name, sort) VALUES (?, ?, ?)').run(store.id, catName, i);
    });
    createDefaultTables(db, store.id); // salão pronto: Mesa 1 a 8
    auth.audit(db, store.id, 'store_registered', store.slug);
    const s = auth.createSession(db, store.id);
    json(res, 201, {
      token: s.token, expiresAt: s.expiresAt, store: publicStore(store, ratingFor(db, store.id)),
      menuUrl: `/loja/${store.slug}`,
      categories: INITIAL_CATEGORIES[kind] || INITIAL_CATEGORIES.outro,
    }, { 'Set-Cookie': sessionCookie(s.token, s.expiresAt) });
    return true;
  }
  if (method === 'POST' && url.pathname === '/api/stores') {
    const adminToken = process.env.PLATFORM_ADMIN_TOKEN || '';
    if (PUBLIC_TEST && !adminOk(req)) { fail(res, 403, 'Criação de lojas bloqueada no teste público sem token de administração.', 'admin_required'); return true; }
    if (!PUBLIC_TEST && adminToken && !secureEqual(req.headers['x-admin-token'], adminToken)) { fail(res, 401, 'Token de administração da plataforma exigido.', 'admin_required'); return true; }
    const name = str(body.name, 80);
    const password = String(body.password || '');
    if (!name) { fail(res, 400, 'Nome da loja é obrigatório.'); return true; }
    if (password.length < 6) { fail(res, 400, 'A senha do dono precisa ter pelo menos 6 caracteres.'); return true; }
    const slug = slugify(body.slug || name);
    if (!slug || getStoreBySlug(db, slug)) { fail(res, 409, 'Este endereço de loja (slug) já está em uso.', 'slug_taken'); return true; }
    const info = db.prepare(`INSERT INTO establishments (slug, name, kind, tagline, address, whatsapp, delivery_fee_cents, eta_min, eta_max, free_above_cents, is_open, owner_password_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`)
      .run(slug, name, str(body.kind, 30) || 'outro', str(body.tagline, 120), str(body.address, 200), str(body.whatsapp, 30),
        intIn(body.deliveryFeeCents, 0, 100000, 0), intIn(body.etaMin, 0, 600, 30), intIn(body.etaMax, 0, 900, 50),
        intIn(body.freeAboveCents, 0, 10000000, 0), auth.hashPassword(password), nowIso());
    const store = getStoreById(db, Number(info.lastInsertRowid));
    createDefaultTables(db, store.id);
    auth.audit(db, store.id, 'store_created', store.slug);
    json(res, 201, { store: publicStore(store) });
    return true;
  }
  if (method === 'GET' && seg[1] === 'stores' && seg[3] === 'menu') {
    const store = getStoreBySlug(db, seg[2]);
    if (!store) { fail(res, 404, 'Loja não encontrada.', 'not_found'); return true; }
    if (store.suspended) { storeSuspended(res); return true; }
    json(res, 200, menuFor(db, store));
    return true;
  }

  // --- avaliação pós-entrega (só quem comprou, uma vez, pelo código) ---
  if (seg[1] === 'stores' && seg[3] === 'reviews' && seg[4]) {
    const store = getStoreBySlug(db, seg[2]);
    if (!store) { fail(res, 404, 'Loja não encontrada.', 'not_found'); return true; }
    const code = str(seg[4], 20).toUpperCase();
    const order = db.prepare('SELECT * FROM orders WHERE tracking_code = ? AND establishment_id = ?').get(code, store.id);
    if (!order) { fail(res, 404, 'Pedido não encontrado para este código nesta loja.', 'not_found'); return true; }
    const existing = db.prepare('SELECT * FROM reviews WHERE order_id = ?').get(order.id);
    if (method === 'GET') {
      json(res, 200, {
        store: { name: store.name, slug: store.slug, rating: ratingFor(db, store.id) },
        order: { id: order.id, status: order.status, totalCents: order.total_cents },
        canReview: order.status === 'entregue' && !existing,
        alreadyReviewed: !!existing,
        review: existing ? { stars: existing.stars, comment: existing.comment, createdAt: existing.created_at } : null,
      });
      return true;
    }
    if (method === 'POST') {
      if (existing) { fail(res, 409, 'Este pedido já foi avaliado. Obrigado!', 'already_reviewed'); return true; }
      if (order.status !== 'entregue') { fail(res, 409, 'A avaliação abre depois que o pedido é entregue.', 'order_not_delivered'); return true; }
      const stars = Number(body.stars);
      if (!Number.isInteger(stars) || stars < 1 || stars > 5) { fail(res, 400, 'Escolha de 1 a 5 estrelas.', 'stars_invalid'); return true; }
      const info = db.prepare('INSERT INTO reviews (order_id, establishment_id, stars, comment, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(order.id, store.id, stars, str(body.comment, 500), nowIso());
      auth.audit(db, store.id, 'review_created', `pedido #${order.id}: ${stars} estrela(s)`);
      json(res, 201, { id: Number(info.lastInsertRowid), stars, rating: ratingFor(db, store.id) });
      return true;
    }
  }

  // --- pedido do cliente (preço recalculado no servidor) ---
  if (method === 'POST' && seg[1] === 'stores' && seg[3] === 'orders') {
    const store = getStoreBySlug(db, seg[2]);
    if (!store) { fail(res, 404, 'Loja não encontrada.', 'not_found'); return true; }
    if (store.suspended) { storeSuspended(res); return true; }
    if (!store.is_open) { fail(res, 409, 'A loja está fechada no momento.', 'store_closed'); return true; }
    const customerName = str(body.customerName, 80);
    const customerWhatsapp = str(body.customerWhatsapp, 30);
    const fulfillment = body.fulfillment === 'retirada' ? 'retirada' : 'entrega';
    const paymentMethod = ['pix', 'cartao', 'dinheiro'].includes(body.paymentMethod) ? body.paymentMethod : 'pix';
    if (!customerName || customerWhatsapp.replace(/\D/g, '').length < 8) { fail(res, 400, 'Informe nome e WhatsApp válido.'); return true; }
    if (fulfillment === 'entrega' && !str(body.address, 300)) { fail(res, 400, 'Informe o endereço de entrega.'); return true; }
    // Pix/cartão com gateway ativo: o Asaas exige CPF/CNPJ do pagador para criar
    // a cobrança. O documento é validado aqui e usado só na chamada ao Asaas —
    // nunca é guardado no banco (só um hash para reutilizar o cliente).
    const gatewayActive = !!payments.asaasConfig().key;
    const customerCpfCnpj = gatewayActive && paymentMethod !== 'dinheiro'
      ? payments.validCpfCnpj(body.customerCpfCnpj ?? body.cpfCnpj)
      : '';
    if (gatewayActive && paymentMethod !== 'dinheiro' && !customerCpfCnpj) {
      fail(res, 400, 'Para pagar pelo Pix, informe um CPF ou CNPJ válido. Ele é usado só para gerar a cobrança.', 'cpf_required');
      return true;
    }
    const itemsIn = Array.isArray(body.items) ? body.items : [];
    if (!itemsIn.length) { fail(res, 400, 'O pedido precisa de pelo menos um item.'); return true; }

    const priced = priceOrderItems(db, store, itemsIn);
    if (priced.error) { fail(res, 400, priced.error, priced.code); return true; }
    const { lines, subtotal } = priced;
    const fee = deliveryFeeFor(store, fulfillment, subtotal);
    // Taxa de serviço fixa de R$ 0,99 (entrega e retirada), do servidor.
    const serviceFee = SERVICE_FEE_CENTS;
    const total = subtotal + fee + serviceFee;
    const trackingCode = newTrackingCode(db);

    const info = db.prepare(`INSERT INTO orders (establishment_id, tracking_code, customer_name, customer_whatsapp, fulfillment, address, payment_method, payment_status, status, subtotal_cents, delivery_fee_cents, service_fee_cents, source, channel, total_cents, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'aguardando_pagamento', 'novo', ?, ?, ?, 'cliente', 'cardapio', ?, ?, ?)`)
      .run(store.id, trackingCode, customerName, customerWhatsapp, fulfillment, str(body.address, 300), paymentMethod, subtotal, fee, serviceFee, total, str(body.note, 300), nowIso());
    const orderId = Number(info.lastInsertRowid);
    insertOrderItems(db, orderId, lines);
    let order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    try {
      const charge = await payments.createCharge({ db, order, store, customerCpfCnpj });
      db.prepare('UPDATE orders SET payment_status = ?, payment_ref = ?, pix_payload = ?, pix_qr_image = ?, pix_expires_at = ?, asaas_customer_id = ? WHERE id = ?')
        .run(charge.status, charge.ref, charge.pixPayload || '', charge.pixQrImage || '', charge.pixExpiresAt || '', charge.asaasCustomerId || '', orderId);
    } catch (err) {
      db.prepare('UPDATE orders SET payment_status = ?, payment_ref = ? WHERE id = ?').run('erro_gateway', String(err.message).slice(0, 200), orderId);
    }
    order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    // Pedido direto no WhatsApp da loja: formulário completo + botões de
    // status (com API) ou botão wa.me no checkout (sem API). O cliente
    // recebe o aviso de "pedido recebido" pelo mesmo caminho.
    const toStore = await whatsapp.sendOrderToStore(db, order, store);
    const note = await whatsapp.notifyCustomer(db, order, store);
    json(res, 201, {
      order: orderView(db, order, { includePixImage: true }),
      whatsapp: {
        message: note.message, channel: note.channel, waLink: note.waLink,
        storeForm: toStore.form, storeWaLink: toStore.waLink, storeChannel: toStore.channel,
        storeButtonsSent: toStore.buttonsSent,
      },
    });
    return true;
  }

  // --- acompanhamento com código ---
  if (method === 'GET' && url.pathname === '/api/orders/track') {
    const code = str(url.searchParams.get('code'), 20).toUpperCase();
    if (!code) { fail(res, 400, 'Informe o código de acompanhamento do pedido.', 'code_required'); return true; }
    let order = db.prepare('SELECT * FROM orders WHERE tracking_code = ?').get(code);
    if (!order) { fail(res, 404, 'Pedido não encontrado para este código.', 'not_found'); return true; }
    // Se a cobrança Pix existe mas o QR não foi guardado na criação, busca agora.
    order = await payments.refreshPixQr(db, order);
    const store = getStoreById(db, order.establishment_id);
    const notifications = db.prepare("SELECT message, channel, created_at FROM notifications WHERE order_id = ? AND recipient = 'cliente' ORDER BY id").all(order.id);
    const view = orderView(db, order, { includePixImage: true });
    json(res, 200, {
      order: view,
      store: { name: store.name, slug: store.slug, etaMin: store.eta_min, etaMax: store.eta_max, rating: ratingFor(db, store.id) },
      notifications,
      review: {
        reviewed: !!view.review,
        stars: view.review ? view.review.stars : null,
        canReview: order.status === 'entregue' && !view.review,
        reviewPath: whatsapp.reviewPath(store, order),
      },
    });
    return true;
  }

  // --- webhook Asaas (stub) ---
  if (method === 'POST' && url.pathname === '/api/payments/asaas/webhook') {
    const r = payments.handleAsaasWebhook(db, body, req.headers);
    json(res, r.status, { ok: r.ok, ignored: !!r.ignored });
    return true;
  }

  // --- autenticação do dono ---
  if (method === 'POST' && (url.pathname === '/api/auth/login' || url.pathname === '/api/auth/first-access')) {
    const store = body.slug ? getStoreBySlug(db, slugify(body.slug)) : getStoreById(db, Number(body.storeId));
    if (!store) { fail(res, 404, 'Loja não encontrada.', 'not_found'); return true; }
    if (store.suspended) { storeSuspended(res); return true; }
    const ip = clientIp(req);
    if (auth.isLocked(db, store.id, ip)) { fail(res, 429, 'Muitas tentativas erradas. Aguarde alguns minutos e tente de novo.', 'locked'); return true; }
    const password = String(body.password || '');
    if (url.pathname.endsWith('first-access')) {
      if (store.owner_password_hash) { fail(res, 409, 'Esta loja já tem senha do dono. Use o login normal.', 'password_exists'); return true; }
      if (PUBLIC_TEST && !setupTokenOk(req)) {
        auth.recordAttempt(db, store.id, ip, false);
        fail(res, 403, 'Definir a senha desta loja exige o token de configuração da plataforma.', 'setup_token_required');
        return true;
      }
      if (password.length < 6) { fail(res, 400, 'A senha precisa ter pelo menos 6 caracteres.'); return true; }
      db.prepare('UPDATE establishments SET owner_password_hash = ? WHERE id = ?').run(auth.hashPassword(password), store.id);
      auth.audit(db, store.id, 'first_access_password_set', store.slug);
      const s = auth.createSession(db, store.id);
      json(res, 200, { token: s.token, expiresAt: s.expiresAt, store: publicStore(getStoreById(db, store.id)) }, { 'Set-Cookie': sessionCookie(s.token, s.expiresAt) });
      return true;
    }
    if (!store.owner_password_hash) { fail(res, 409, 'Esta loja ainda não tem senha do dono. Faça o primeiro acesso para definir a senha.', 'needs_first_access'); return true; }
    const ok = auth.verifyPassword(password, store.owner_password_hash);
    auth.recordAttempt(db, store.id, ip, ok);
    if (!ok) { fail(res, 401, 'Senha do dono incorreta. Acesso ao painel negado.', 'bad_password'); return true; }
    const s = auth.createSession(db, store.id);
    json(res, 200, { token: s.token, expiresAt: s.expiresAt, store: publicStore(store) }, { 'Set-Cookie': sessionCookie(s.token, s.expiresAt) });
    return true;
  }
  if (method === 'POST' && url.pathname === '/api/auth/logout') {
    auth.destroySession(db, requestToken(req));
    json(res, 200, { ok: true }, { 'Set-Cookie': 'session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0' });
    return true;
  }
  if (method === 'GET' && url.pathname === '/api/auth/me') {
    const session = auth.getSession(db, requestToken(req));
    if (!session) { fail(res, 401, 'Sessão expirada ou ausente.', 'unauthorized'); return true; }
    const meStore = getStoreById(db, session.establishment_id);
    if (!meStore) { fail(res, 404, 'Loja não encontrada.', 'not_found'); return true; }
    if (meStore.suspended) { storeSuspended(res); return true; }
    json(res, 200, { store: publicStore(meStore, ratingFor(db, meStore.id)), expiresAt: session.expires_at });
    return true;
  }

  // --- super-admin da plataforma (só a dona da plataforma) ---
  if (seg[1] === 'admin') {
    if (method === 'POST' && url.pathname === '/api/admin/login') {
      const ip = clientIp(req);
      const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const fails = db.prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE establishment_id IS NULL AND ip = ? AND success = 0 AND created_at >= ?').get(ip, since).n;
      if (fails >= 5) { fail(res, 429, 'Muitas tentativas erradas. Aguarde alguns minutos e tente de novo.', 'locked'); return true; }
      const ok = adminTokenValid(req, String(body.token || ''));
      auth.recordAttempt(db, null, ip, ok);
      if (!ok) { fail(res, 401, 'Token de administração incorreto.', 'admin_bad_token'); return true; }
      const crypto = require('node:crypto');
      const token = crypto.randomBytes(32).toString('base64url');
      const expiresAt = new Date(Date.now() + ADMIN_TTL_HOURS * 3600 * 1000).toISOString();
      db.prepare('INSERT INTO admin_sessions (token_hash, expires_at, created_at) VALUES (?, ?, ?)')
        .run(crypto.createHash('sha256').update(token).digest('hex'), expiresAt, nowIso());
      auth.audit(db, null, 'admin_login', '');
      json(res, 200, { token, expiresAt }, { 'Set-Cookie': adminSessionCookie(token, expiresAt) });
      return true;
    }
    if (method === 'POST' && url.pathname === '/api/admin/logout') {
      const crypto = require('node:crypto');
      const t = adminRequestToken(req);
      if (t) db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(crypto.createHash('sha256').update(String(t)).digest('hex'));
      json(res, 200, { ok: true }, { 'Set-Cookie': 'admin_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0' });
      return true;
    }
    if (!requireAdmin(db, req, res)) return true;
    const storeStats = (store) => {
      const agg = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS revenue FROM orders WHERE establishment_id = ? AND status != 'cancelado'").get(store.id);
      const last = db.prepare('SELECT MAX(created_at) AS last FROM orders WHERE establishment_id = ?').get(store.id);
      return {
        ...publicStore(store, ratingFor(db, store.id)),
        suspendedReason: store.suspended_reason || '',
        ordersCount: agg.n, revenueCents: agg.revenue, lastOrderAt: last.last || null,
        createdAt: store.created_at,
      };
    };
    if (method === 'GET' && url.pathname === '/api/admin/me') { json(res, 200, { ok: true, role: 'platform_admin' }); return true; }
    if (method === 'GET' && url.pathname === '/api/admin/overview') {
      const stores = db.prepare('SELECT * FROM establishments ORDER BY id').all();
      const stats = stores.map(storeStats);
      json(res, 200, {
        storesTotal: stores.length,
        storesActive: stores.filter((s) => !s.suspended).length,
        storesSuspended: stores.filter((s) => s.suspended).length,
        ordersTotal: stats.reduce((sum, s) => sum + s.ordersCount, 0),
        revenueCents: stats.reduce((sum, s) => sum + s.revenueCents, 0),
        reviewsTotal: db.prepare('SELECT COUNT(*) AS n FROM reviews').get().n,
      });
      return true;
    }
    if (method === 'GET' && url.pathname === '/api/admin/stores') {
      const stores = db.prepare('SELECT * FROM establishments ORDER BY id').all();
      json(res, 200, { stores: stores.map(storeStats) });
      return true;
    }
    if (seg[2] === 'stores' && seg[3]) {
      const store = getStoreById(db, Number(seg[3]));
      if (!store) { fail(res, 404, 'Loja não encontrada.', 'not_found'); return true; }
      if (method === 'PATCH' && seg[4] === 'suspend') {
        const suspended = body.suspended === true;
        db.prepare('UPDATE establishments SET suspended = ?, suspended_reason = ? WHERE id = ?')
          .run(suspended ? 1 : 0, suspended ? str(body.reason, 200) : '', store.id);
        if (suspended) db.prepare('DELETE FROM sessions WHERE establishment_id = ?').run(store.id);
        auth.audit(db, store.id, suspended ? 'store_suspended' : 'store_reactivated', str(body.reason, 200));
        json(res, 200, { store: storeStats(getStoreById(db, store.id)) });
        return true;
      }
      if (method === 'POST' && seg[4] === 'reset-password') {
        const newPassword = String(body.newPassword || '');
        if (newPassword.length < 6) { fail(res, 400, 'A nova senha precisa ter pelo menos 6 caracteres.'); return true; }
        db.prepare('UPDATE establishments SET owner_password_hash = ? WHERE id = ?').run(auth.hashPassword(newPassword), store.id);
        db.prepare('DELETE FROM sessions WHERE establishment_id = ?').run(store.id);
        auth.audit(db, store.id, 'admin_password_reset', '');
        json(res, 200, { ok: true, store: storeStats(getStoreById(db, store.id)) });
        return true;
      }
    }
    fail(res, 404, 'Rota de administração não encontrada.', 'not_found');
    return true;
  }

  // --- contrato settings/importação: a sessão do dono define a loja ---
  if (seg[1] === 'owner' && seg[2] === 'store' && seg[3] === 'settings' && seg.length === 4) {
    const ctx = requireOwnerSession(db, req, res);
    if (!ctx) return true;
    if (method === 'GET') { json(res, 200, { settings: storeSettings(ctx.store), store: publicStore(ctx.store, ratingFor(db, ctx.store.id)) }); return true; }
    if (method === 'PUT') {
      const r = applyStoreSettings(db, ctx.store, body || {});
      if (r.error) { fail(res, r.status, r.error, r.code); return true; }
      json(res, 200, { settings: storeSettings(r.store), store: publicStore(r.store, ratingFor(db, r.store.id)) });
      return true;
    }
    fail(res, 404, 'Rota não encontrada.', 'not_found'); return true;
  }
  if (seg[1] === 'owner' && seg[2] === 'menu' && seg[3] === 'import' && seg.length === 4) {
    const ctx = requireOwnerSession(db, req, res);
    if (!ctx) return true;
    if (method !== 'POST') { fail(res, 404, 'Rota não encontrada.', 'not_found'); return true; }
    const r = importMenu(db, ctx.store, body || {});
    if (r.error) { fail(res, r.status, r.error, r.code); return true; }
    json(res, 201, importResponse(r));
    return true;
  }

  // --- área do dono (isolamento multi-tenant) ---
  if (seg[1] === 'owner') {
    const storeId = Number(seg[2]);
    const ctx = requireOwner(db, req, res, storeId);
    if (!ctx) return true;
    const { store } = ctx;
    const rest = seg.slice(3);

    if (method === 'GET' && rest.length === 1 && rest[0] === 'store') { json(res, 200, { store: publicStore(store, ratingFor(db, store.id)), settings: storeSettings(store) }); return true; }
    if (rest.length === 2 && rest[0] === 'store' && rest[1] === 'settings') {
      if (method === 'GET') { json(res, 200, { settings: storeSettings(store), store: publicStore(store, ratingFor(db, store.id)) }); return true; }
      if (method === 'PUT') {
        const r = applyStoreSettings(db, store, body || {});
        if (r.error) { fail(res, r.status, r.error, r.code); return true; }
        json(res, 200, { settings: storeSettings(r.store), store: publicStore(r.store, ratingFor(db, r.store.id)) });
        return true;
      }
    }
    if (method === 'POST' && rest.length === 2 && rest[0] === 'menu' && rest[1] === 'import') {
      const r = importMenu(db, store, body || {});
      if (r.error) { fail(res, r.status, r.error, r.code); return true; }
      json(res, 201, importResponse(r));
      return true;
    }
    if (method === 'GET' && rest.length === 1 && rest[0] === 'reviews') {
      const rows = db.prepare('SELECT * FROM reviews WHERE establishment_id = ? ORDER BY id DESC LIMIT 50').all(store.id);
      json(res, 200, {
        rating: ratingFor(db, store.id),
        reviews: rows.map((r) => ({ id: r.id, orderId: r.order_id, stars: r.stars, comment: r.comment, createdAt: r.created_at })),
      });
      return true;
    }
    if (method === 'PUT' && rest.length === 1 && rest[0] === 'store') {
      const newPassword = String(body.newPassword || '');
      if (newPassword) {
        if (!auth.verifyPassword(String(body.currentPassword || ''), store.owner_password_hash)) { fail(res, 401, 'Senha atual incorreta para trocar a senha.', 'bad_password'); return true; }
        if (newPassword.length < 6) { fail(res, 400, 'A nova senha precisa ter pelo menos 6 caracteres.'); return true; }
        db.prepare('UPDATE establishments SET owner_password_hash = ? WHERE id = ?').run(auth.hashPassword(newPassword), store.id);
        auth.audit(db, store.id, 'password_changed', '');
      }
      db.prepare(`UPDATE establishments SET name = ?, kind = ?, tagline = ?, address = ?, whatsapp = ?, delivery_fee_cents = ?, eta_min = ?, eta_max = ?, free_above_cents = ?, is_open = ? WHERE id = ?`)
        .run(str(body.name, 80) || store.name, str(body.kind, 30) || store.kind, str(body.tagline, 120), str(body.address, 200), str(body.whatsapp, 30),
          intIn(body.deliveryFeeCents, 0, 100000, store.delivery_fee_cents), intIn(body.etaMin, 0, 600, store.eta_min),
          intIn(body.etaMax, 0, 900, store.eta_max), intIn(body.freeAboveCents, 0, 10000000, store.free_above_cents),
          body.isOpen === undefined ? (store.is_open ? 1 : 0) : (body.isOpen === false ? 0 : 1), store.id);
      if (body.theme !== undefined || body.productLayout !== undefined || body.logoUploadId !== undefined || body.whatsappAiEnabled !== undefined || body.dashboardTheme !== undefined || body.dashboardAccent !== undefined) {
        const r = applyStoreSettings(db, getStoreById(db, store.id), body);
        if (r.error) { fail(res, r.status, r.error, r.code); return true; }
      }
      auth.audit(db, store.id, 'store_updated', '');
      const updatedStore = getStoreById(db, store.id);
      json(res, 200, { store: publicStore(updatedStore), settings: storeSettings(updatedStore) });
      return true;
    }
    if (method === 'DELETE' && rest.length === 1 && rest[0] === 'store') {
      if (!auth.verifyPassword(String(body.password || ''), store.owner_password_hash)) { fail(res, 401, 'Senha incorreta para excluir a loja.', 'bad_password'); return true; }
      db.prepare('DELETE FROM establishments WHERE id = ?').run(store.id);
      json(res, 200, { ok: true });
      return true;
    }

    if (rest[0] === 'uploads') {
      if (method === 'POST' && rest.length === 1) {
        const photo = parsePhotoDataUrl(body.dataUrl);
        if (photo.error) { fail(res, 400, photo.error, 'photo_invalid'); return true; }
        const count = db.prepare('SELECT COUNT(*) AS n FROM uploads WHERE establishment_id = ?').get(store.id).n;
        if (count >= 200) { fail(res, 409, 'Limite de fotos da loja atingido. Exclua produtos antigos antes de enviar novas fotos.', 'photo_limit'); return true; }
        const info = db.prepare('INSERT INTO uploads (establishment_id, mime, data, byte_size, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(store.id, photo.mime, photo.buf, photo.buf.length, nowIso());
        const id = Number(info.lastInsertRowid);
        auth.audit(db, store.id, 'product_photo_uploaded', `upload:${id} ${photo.mime} ${photo.buf.length} bytes`);
        json(res, 201, { id, image: `upload:${id}`, url: `/api/uploads/${id}`, byteSize: photo.buf.length });
        return true;
      }
    }

    if (rest[0] === 'categories') {
      if (method === 'GET') { json(res, 200, { categories: menuFor(db, store).categories }); return true; }
      if (method === 'POST') {
        const name = str(body.name, 60);
        if (!name) { fail(res, 400, 'Nome da categoria é obrigatório.'); return true; }
        const info = db.prepare('INSERT INTO categories (establishment_id, name, sort) VALUES (?, ?, ?)').run(store.id, name, intIn(body.sort, 0, 999, 0));
        json(res, 201, { id: Number(info.lastInsertRowid), name });
        return true;
      }
      const cat = db.prepare('SELECT * FROM categories WHERE id = ? AND establishment_id = ?').get(Number(rest[1]), store.id);
      if (!cat) { fail(res, 404, 'Categoria não encontrada nesta loja.', 'not_found'); return true; }
      if (method === 'PUT') { db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(str(body.name, 60) || cat.name, cat.id); json(res, 200, { ok: true }); return true; }
      if (method === 'DELETE') { db.prepare('DELETE FROM categories WHERE id = ?').run(cat.id); auth.audit(db, store.id, 'category_deleted', cat.name); json(res, 200, { ok: true }); return true; }
    }

    if (rest[0] === 'products') {
      if (method === 'GET') { json(res, 200, { categories: menuFor(db, store).categories }); return true; }
      const saveAddons = (productId) => {
        db.prepare('DELETE FROM addons WHERE product_id = ?').run(productId);
        for (const a of Array.isArray(body.addons) ? body.addons : []) {
          db.prepare('INSERT INTO addons (product_id, name, price_cents, max_qty) VALUES (?, ?, ?, ?)')
            .run(productId, str(a.name, 60), intIn(a.priceCents, 0, 1000000, 0), intIn(a.maxQty, 1, 20, 1));
        }
      };
      if (method === 'POST') {
        const cat = db.prepare('SELECT * FROM categories WHERE id = ? AND establishment_id = ?').get(Number(body.categoryId), store.id);
        if (!cat) { fail(res, 400, 'Categoria inválida para esta loja.'); return true; }
        const image = validProductImage(db, store.id, body.image);
        if (!image.ok) { fail(res, 400, 'Foto inválida para esta loja. Envie a foto pelo painel antes de salvar o produto.', 'photo_invalid'); return true; }
        if (!str(body.name, 80)) { fail(res, 400, 'Nome do produto é obrigatório.'); return true; }
        const info = db.prepare('INSERT INTO products (establishment_id, category_id, name, description, price_cents, image, model_kind, available) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(store.id, cat.id, str(body.name, 80), str(body.description, 300), intIn(body.priceCents, 0, 10000000, 0), image.value, str(body.modelKind, 20) || 'plate', body.available === false ? 0 : 1);
        saveAddons(Number(info.lastInsertRowid));
        auth.audit(db, store.id, 'product_created', str(body.name, 80));
        json(res, 201, { id: Number(info.lastInsertRowid) });
        return true;
      }
      const product = db.prepare('SELECT * FROM products WHERE id = ? AND establishment_id = ?').get(Number(rest[1]), store.id);
      if (!product) { fail(res, 404, 'Produto não encontrado nesta loja.', 'not_found'); return true; }
      if (method === 'PUT') {
        const newPrice = intIn(body.priceCents, 0, 10000000, product.price_cents);
        const image = validProductImage(db, store.id, body.image === undefined ? product.image : body.image);
        if (!image.ok) { fail(res, 400, 'Foto inválida para esta loja. Envie a foto pelo painel antes de salvar o produto.', 'photo_invalid'); return true; }
        let categoryId = product.category_id;
        if (body.categoryId !== undefined && body.categoryId !== null && body.categoryId !== '') {
          const cat = db.prepare('SELECT * FROM categories WHERE id = ? AND establishment_id = ?').get(Number(body.categoryId), store.id);
          if (!cat) { fail(res, 400, 'Categoria inválida para esta loja.'); return true; }
          categoryId = cat.id;
        }
        db.prepare('UPDATE products SET category_id = ?, name = ?, description = ?, price_cents = ?, image = ?, model_kind = ?, available = ? WHERE id = ?')
          .run(categoryId, str(body.name, 80) || product.name, body.description === undefined ? product.description : str(body.description, 300), newPrice, image.value || product.image, str(body.modelKind, 20) || product.model_kind, body.available === undefined ? product.available : (body.available === false ? 0 : 1), product.id);
        saveAddons(product.id);
        if (image.value && image.value !== product.image) deleteUploadIfOwned(db, store.id, product.image);
        if (newPrice !== product.price_cents) auth.audit(db, store.id, 'price_changed', `${product.name}: ${product.price_cents} -> ${newPrice}`);
        json(res, 200, { ok: true });
        return true;
      }
      if (method === 'DELETE') { db.prepare('DELETE FROM products WHERE id = ?').run(product.id); deleteUploadIfOwned(db, store.id, product.image); auth.audit(db, store.id, 'product_deleted', product.name); json(res, 200, { ok: true }); return true; }
    }

    if (rest[0] === 'orders') {
      if (method === 'GET' && rest.length === 1) {
        const limit = intIn(url.searchParams.get('limit'), 1, 100, 60);
        const rows = db.prepare('SELECT * FROM orders WHERE establishment_id = ? ORDER BY id DESC LIMIT ?').all(store.id, limit);
        json(res, 200, { orders: rows.map((o) => orderView(db, o)) });
        return true;
      }
      // Lançamento manual (telefone/balcão/WhatsApp recebido fora do
      // cardápio): preço recalculado no servidor, nasce 'novo' no quadro.
      // Taxa de serviço de R$ 0,99 entra por padrão; o dono pode desmarcar
      // (includeServiceFee=false) quando combinou o pedido sem a taxa.
      // Sem cobrança automática (Pix real é Asaas) e sem WhatsApp automático.
      if (method === 'POST' && rest[1] === 'manual' && rest.length === 2) {
        const customerName = str(body.customerName, 80);
        const customerWhatsapp = str(body.customerWhatsapp, 30);
        const fulfillment = body.fulfillment === 'retirada' ? 'retirada' : 'entrega';
        const channel = str(body.channel, 20).toLowerCase() || 'telefone';
        const paymentMethod = ['pix', 'cartao', 'dinheiro'].includes(body.paymentMethod) ? body.paymentMethod : 'dinheiro';
        if (!customerName) { fail(res, 400, 'Informe o nome do cliente.'); return true; }
        if (customerWhatsapp && customerWhatsapp.replace(/\D/g, '').length < 8) { fail(res, 400, 'WhatsApp do cliente inválido.'); return true; }
        if (!['telefone', 'balcao', 'whatsapp'].includes(channel)) { fail(res, 400, 'Canal inválido. Escolha telefone, balcão ou WhatsApp.', 'channel_invalid'); return true; }
        if (fulfillment === 'entrega' && !str(body.address, 300)) { fail(res, 400, 'Informe o endereço de entrega.'); return true; }
        const itemsIn = Array.isArray(body.items) ? body.items : [];
        if (!itemsIn.length) { fail(res, 400, 'O pedido precisa de pelo menos um item.'); return true; }
        const priced = priceOrderItems(db, store, itemsIn);
        if (priced.error) { fail(res, 400, priced.error, priced.code); return true; }
        const fee = deliveryFeeFor(store, fulfillment, priced.subtotal);
        const serviceFee = body.includeServiceFee === false ? 0 : SERVICE_FEE_CENTS;
        const total = priced.subtotal + fee + serviceFee;
        const paymentStatus = paymentMethod === 'dinheiro' ? 'pagar_na_entrega' : 'aguardando_pagamento';
        const info = db.prepare(`INSERT INTO orders (establishment_id, tracking_code, customer_name, customer_whatsapp, fulfillment, address, payment_method, payment_status, status, subtotal_cents, delivery_fee_cents, service_fee_cents, source, channel, total_cents, note, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'novo', ?, ?, ?, 'manual', ?, ?, ?, ?)`)
          .run(store.id, newTrackingCode(db), customerName, customerWhatsapp, fulfillment, str(body.address, 300),
            paymentMethod, paymentStatus, priced.subtotal, fee, serviceFee, channel, total, str(body.note, 300), nowIso());
        const orderId = Number(info.lastInsertRowid);
        insertOrderItems(db, orderId, priced.lines);
        auth.audit(db, store.id, 'manual_order_created', `#${orderId} ${channel} ${total}`);
        json(res, 201, { order: orderView(db, db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId)) });
        return true;
      }
      const order = db.prepare('SELECT * FROM orders WHERE id = ? AND establishment_id = ?').get(Number(rest[1]), store.id);
      if (!order) { fail(res, 404, 'Pedido não encontrado nesta loja.', 'not_found'); return true; }
      if (method === 'GET' && rest[2] === 'notifications') {
        const rows = db.prepare('SELECT * FROM notifications WHERE order_id = ? ORDER BY id').all(order.id);
        json(res, 200, { notifications: rows.map((n) => ({ id: n.id, message: n.message, channel: n.channel, waLink: n.wa_link, recipient: n.recipient || 'cliente', createdAt: n.created_at })) });
        return true;
      }
      if (method === 'PATCH' && rest[2] === 'status') {
        const status = str(body.status, 30);
        if (!ORDER_STATUSES.includes(status)) { fail(res, 400, 'Status inválido.'); return true; }
        if (TERMINAL.includes(order.status)) { fail(res, 409, 'Pedido já encerrado; o status não pode mudar.', 'order_closed'); return true; }
        if (!(STATUS_TRANSITIONS[order.status] || []).includes(status)) {
          fail(res, 409, `Transição de status inválida: ${order.status} -> ${status}.`, 'invalid_transition');
          return true;
        }
        db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, order.id);
        const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id);
        const note = await whatsapp.notifyCustomer(db, updated, store);
        auth.audit(db, store.id, 'order_status', `#${order.id} -> ${status}`);
        json(res, 200, { order: orderView(db, updated), whatsapp: { message: note.message, channel: note.channel, waLink: note.waLink } });
        return true;
      }
    }

    if (method === 'GET' && rest[0] === 'finance' && rest.length === 1) {
      const rows = db.prepare("SELECT * FROM orders WHERE establishment_id = ? AND status != 'cancelado'").all(store.id);
      // Comandas fechadas do salão entram como venda na data do fechamento
      // (sem dupla contagem: pedido de delivery e comanda são registros
      // distintos). Contagens/ticket somam pedidos + comandas fechadas.
      const closedTabs = db.prepare("SELECT * FROM tabs WHERE establishment_id = ? AND status = 'fechada'").all(store.id);
      const sales = [
        ...rows.map((o) => ({ at: o.created_at, totalCents: o.total_cents })),
        ...closedTabs.map((t) => ({ at: t.closed_at, totalCents: t.total_cents })),
      ];
      const today = dayKey(nowIso());
      const sum = (pred) => sales.filter(pred).reduce((s, o) => s + o.totalCents, 0);
      const count = (pred) => sales.filter(pred).length;
      const inLast = (o, days) => dayKey(o.at) >= shiftDay(today, -(days - 1));
      const last30 = sales.filter((o) => inLast(o, 30));
      const daily = [];
      for (let i = 6; i >= 0; i--) {
        const key = shiftDay(today, -i);
        daily.push({ day: dayLabel(key), totalCents: sum((o) => dayKey(o.at) === key) });
      }
      const topMap = new Map();
      const addTop = (name, qty, totalCents) => {
        const cur = topMap.get(name) || { name, qty: 0, totalCents: 0 };
        cur.qty += qty; cur.totalCents += totalCents; topMap.set(name, cur);
      };
      for (const o of rows.filter((x) => dayKey(x.created_at) >= shiftDay(today, -29))) {
        for (const it of db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(o.id)) addTop(it.product_name, it.qty, it.line_total_cents);
      }
      for (const it of db.prepare(`SELECT ti.* FROM tab_items ti JOIN tabs t ON t.id = ti.tab_id
        WHERE t.establishment_id = ? AND t.status = 'fechada'`).all(store.id)) {
        const tab = closedTabs.find((t) => t.id === it.tab_id);
        if (tab && dayKey(tab.closed_at) >= shiftDay(today, -29)) addTop(it.product_name, it.qty, it.line_total_cents);
      }
      const salonToday = closedTabs.filter((t) => dayKey(t.closed_at) === today);
      // Resumo mensal + comparativo (campos legados acima são mantidos).
      const monthParam = url.searchParams.get('month');
      const compareParam = url.searchParams.get('compare');
      if (monthParam && !validMonth(monthParam)) { fail(res, 400, 'Mês inválido. Use o formato AAAA-MM.', 'month_invalid'); return true; }
      if (compareParam && !validMonth(compareParam)) { fail(res, 400, 'Mês de comparação inválido. Use o formato AAAA-MM.', 'month_invalid'); return true; }
      const month = monthParam || currentMonth();
      const compareMonth = compareParam || shiftMonth(month, -1);
      const summary = financeSummary(db, store.id, month);
      const previous = financeSummary(db, store.id, compareMonth);
      json(res, 200, {
        month, compareMonth, summary, previous, comparison: financeComparison(summary, previous),
        categories: FINANCE_CATEGORIES,
        todayCents: sum((o) => dayKey(o.at) === today), todayOrders: count((o) => dayKey(o.at) === today),
        weekCents: sum((o) => inLast(o, 7)), weekOrders: count((o) => inLast(o, 7)),
        monthCents: sum((o) => inLast(o, 30)), monthOrders: count((o) => inLast(o, 30)),
        avgTicketCents: last30.length ? Math.round(last30.reduce((s, o) => s + o.totalCents, 0) / last30.length) : 0,
        pendingCount: rows.filter((o) => o.status === 'novo').length,
        salonTodayCents: salonToday.reduce((s, t) => s + t.total_cents, 0),
        salonTodayCount: salonToday.length,
        daily, topProducts: [...topMap.values()].sort((a, b) => b.qty - a.qty).slice(0, 5),
      });
      return true;
    }


    // Lançamentos do financeiro (despesas/receitas) — só o dono, isolado.
    if (rest[0] === 'finance' && rest[1] === 'entries') {
      const parseEntry = (base) => {
        const kind = str(body.kind ?? base?.kind, 20).toLowerCase();
        const category = str(body.category ?? base?.category, 60) || 'Outros';
        const description = str(body.description ?? base?.description, 200);
        const amountCents = body.amountCents === undefined ? base?.amount_cents : Number(body.amountCents);
        const entryDate = str(body.entryDate ?? base?.entry_date, 10);
        if (!['despesa', 'receita'].includes(kind)) return { error: 'Tipo inválido. Escolha despesa ou receita.', code: 'kind_invalid' };
        if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > 100000000) return { error: 'Valor precisa ser maior que zero (em centavos).', code: 'amount_invalid' };
        if (!validEntryDate(entryDate)) return { error: 'Data inválida. Use o formato AAAA-MM-DD.', code: 'date_invalid' };
        return { kind, category, description, amountCents, entryDate };
      };
      if (method === 'GET' && rest.length === 2) {
        const monthParam = url.searchParams.get('month');
        if (monthParam && !validMonth(monthParam)) { fail(res, 400, 'Mês inválido. Use o formato AAAA-MM.', 'month_invalid'); return true; }
        const rows = monthParam
          ? db.prepare('SELECT * FROM finance_entries WHERE establishment_id = ? AND substr(entry_date, 1, 7) = ? ORDER BY entry_date DESC, id DESC').all(store.id, monthParam)
          : db.prepare('SELECT * FROM finance_entries WHERE establishment_id = ? ORDER BY entry_date DESC, id DESC LIMIT 200').all(store.id);
        json(res, 200, { month: monthParam || null, entries: rows.map(financeEntryView), categories: FINANCE_CATEGORIES });
        return true;
      }
      if (method === 'POST' && rest.length === 2) {
        const parsed = parseEntry(null);
        if (parsed.error) { fail(res, 400, parsed.error, parsed.code); return true; }
        const info = db.prepare(`INSERT INTO finance_entries (establishment_id, kind, category, description, amount_cents, entry_date, source, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 'manual', ?)`)
          .run(store.id, parsed.kind, parsed.category, parsed.description, parsed.amountCents, parsed.entryDate, nowIso());
        auth.audit(db, store.id, 'finance_entry_created', `${parsed.kind} ${parsed.category} ${parsed.amountCents}`);
        json(res, 201, { entry: financeEntryView(db.prepare('SELECT * FROM finance_entries WHERE id = ?').get(Number(info.lastInsertRowid))) });
        return true;
      }
      const entry = db.prepare('SELECT * FROM finance_entries WHERE id = ? AND establishment_id = ?').get(Number(rest[2]), store.id);
      if (!entry) { fail(res, 404, 'Lançamento não encontrado nesta loja.', 'not_found'); return true; }
      if (method === 'PUT' && rest.length === 3) {
        const parsed = parseEntry(entry);
        if (parsed.error) { fail(res, 400, parsed.error, parsed.code); return true; }
        db.prepare('UPDATE finance_entries SET kind = ?, category = ?, description = ?, amount_cents = ?, entry_date = ? WHERE id = ?')
          .run(parsed.kind, parsed.category, parsed.description, parsed.amountCents, parsed.entryDate, entry.id);
        auth.audit(db, store.id, 'finance_entry_updated', `#${entry.id}`);
        json(res, 200, { entry: financeEntryView(db.prepare('SELECT * FROM finance_entries WHERE id = ?').get(entry.id)) });
        return true;
      }
      if (method === 'DELETE' && rest.length === 3) {
        db.prepare('DELETE FROM finance_entries WHERE id = ?').run(entry.id);
        auth.audit(db, store.id, 'finance_entry_deleted', `#${entry.id}`);
        json(res, 200, { ok: true });
        return true;
      }
      fail(res, 404, 'Rota do financeiro não encontrada.', 'not_found');
      return true;
    }
    // "Pergunte ao financeiro": análise automática determinística dos dados
    // da loja (sem chave externa, sem fingir modelo de linguagem).
    if (method === 'POST' && rest[0] === 'finance' && rest[1] === 'ask' && rest.length === 2) {
      const question = str(body.question, 300);
      if (!question) { fail(res, 400, 'Escreva uma pergunta sobre o financeiro da loja.'); return true; }
      const cur = currentMonth();
      const summaries = {};
      for (let i = 0; i <= 14; i++) {
        const m = shiftMonth(cur, -i);
        summaries[m] = financeSummary(db, store.id, m);
      }
      const lowStock = db.prepare('SELECT * FROM inventory_items WHERE establishment_id = ? AND qty <= min_qty ORDER BY name').all(store.id)
        .map((r) => ({ name: r.name, qty: r.qty, unit: r.unit, minQty: r.min_qty }));
      json(res, 200, answerFinanceQuestion({ question, currentMonth: cur, summaries, lowStock }));
      return true;
    }

    if (rest[0] === 'inventory') {
      const view = (r) => ({ id: r.id, name: r.name, qty: r.qty, unit: r.unit, minQty: r.min_qty, costCents: r.cost_cents || 0, low: r.qty <= r.min_qty });
      if (method === 'GET') { json(res, 200, { items: db.prepare('SELECT * FROM inventory_items WHERE establishment_id = ? ORDER BY name').all(store.id).map(view) }); return true; }
      if (method === 'POST' && rest.length === 1) {
        if (!str(body.name, 80)) { fail(res, 400, 'Nome do item é obrigatório.'); return true; }
        const info = db.prepare('INSERT INTO inventory_items (establishment_id, name, qty, unit, min_qty, cost_cents) VALUES (?, ?, ?, ?, ?, ?)')
          .run(store.id, str(body.name, 80), Number(body.qty) || 0, str(body.unit, 10) || 'un', Number(body.minQty) || 0, intIn(body.costCents, 0, 100000000, 0));
        json(res, 201, { id: Number(info.lastInsertRowid) });
        return true;
      }
      const item = db.prepare('SELECT * FROM inventory_items WHERE id = ? AND establishment_id = ?').get(Number(rest[1]), store.id);
      if (!item) { fail(res, 404, 'Item de estoque não encontrado nesta loja.', 'not_found'); return true; }
      if (method === 'POST' && rest[2] === 'adjust') {
        const next = Math.max(0, item.qty + (Number(body.delta) || 0));
        db.prepare('UPDATE inventory_items SET qty = ? WHERE id = ?').run(next, item.id);
        json(res, 200, { item: view({ ...item, qty: next }) });
        return true;
      }
      if (method === 'PUT') {
        db.prepare('UPDATE inventory_items SET name = ?, qty = ?, unit = ?, min_qty = ?, cost_cents = ? WHERE id = ?')
          .run(str(body.name, 80) || item.name, Number(body.qty ?? item.qty), str(body.unit, 10) || item.unit, Number(body.minQty ?? item.min_qty),
            body.costCents === undefined ? (item.cost_cents || 0) : intIn(body.costCents, 0, 100000000, 0), item.id);
        json(res, 200, { ok: true });
        return true;
      }
      if (method === 'DELETE') { db.prepare('DELETE FROM inventory_items WHERE id = ?').run(item.id); json(res, 200, { ok: true }); return true; }
    }

    if (rest[0] === 'shopping') {
      const view = (r) => ({
        id: r.id, name: r.name, qty: r.qty, unit: r.unit, bought: !!r.bought, createdAt: r.created_at,
        estimatedPriceCents: r.estimated_price_cents || 0, paidPriceCents: r.paid_price_cents || 0, boughtAt: r.bought_at || '',
      });
      if (method === 'GET') { json(res, 200, { items: db.prepare('SELECT * FROM shopping_items WHERE establishment_id = ? ORDER BY bought, id DESC').all(store.id).map(view) }); return true; }
      if (method === 'POST' && rest[1] === 'from-low-stock') {
        const low = db.prepare('SELECT * FROM inventory_items WHERE establishment_id = ? AND qty <= min_qty').all(store.id);
        let added = 0;
        for (const item of low) {
          const exists = db.prepare('SELECT id FROM shopping_items WHERE establishment_id = ? AND name = ? AND bought = 0').get(store.id, item.name);
          if (!exists) {
            const needQty = Math.max(1, item.min_qty - item.qty + 1);
            const estimated = Math.round((item.cost_cents || 0) * needQty);
            db.prepare('INSERT INTO shopping_items (establishment_id, name, qty, unit, bought, estimated_price_cents, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)')
              .run(store.id, item.name, needQty, item.unit, estimated, nowIso());
            added++;
          }
        }
        json(res, 200, { added });
        return true;
      }
      if (method === 'POST' && rest.length === 1) {
        if (!str(body.name, 80)) { fail(res, 400, 'Nome do item é obrigatório.'); return true; }
        const info = db.prepare('INSERT INTO shopping_items (establishment_id, name, qty, unit, bought, estimated_price_cents, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)')
          .run(store.id, str(body.name, 80), Number(body.qty) || 1, str(body.unit, 10) || 'un', intIn(body.estimatedPriceCents, 0, 100000000, 0), nowIso());
        json(res, 201, { id: Number(info.lastInsertRowid) });
        return true;
      }
      const item = db.prepare('SELECT * FROM shopping_items WHERE id = ? AND establishment_id = ?').get(Number(rest[1]), store.id);
      if (!item) { fail(res, 404, 'Item da lista não encontrado nesta loja.', 'not_found'); return true; }
      // Marcar comprado gerando despesa e/ou entrada no estoque.
      // Repetir a compra do mesmo item responde 409 (não duplica despesa
      // nem estoque); para comprar de novo, desmarque ou crie outro item.
      if (method === 'POST' && rest[2] === 'buy' && rest.length === 3) {
        if (item.bought) { fail(res, 409, 'Este item já foi marcado como comprado. Desmarque antes de registrar outra compra.', 'already_bought'); return true; }
        const paidPriceCents = intIn(body.paidPriceCents, 0, 100000000, 0);
        const generateExpense = body.generateExpense === true;
        const addToStock = body.addToStock === true;
        db.prepare('UPDATE shopping_items SET bought = 1, paid_price_cents = ?, bought_at = ? WHERE id = ?')
          .run(paidPriceCents, nowIso(), item.id);
        let expense = null;
        if (generateExpense && paidPriceCents > 0) {
          const info = db.prepare(`INSERT INTO finance_entries (establishment_id, kind, category, description, amount_cents, entry_date, source, shopping_item_id, created_at)
            VALUES (?, 'despesa', 'Ingredientes/Mercado', ?, ?, ?, 'lista_mercado', ?, ?)`)
            .run(store.id, `Compra na lista de mercado: ${item.name}`, paidPriceCents, dayKey(nowIso()), item.id, nowIso());
          expense = financeEntryView(db.prepare('SELECT * FROM finance_entries WHERE id = ?').get(Number(info.lastInsertRowid)));
        }
        let inventoryItem = null;
        if (addToStock) {
          const unitCost = paidPriceCents > 0 && item.qty > 0 ? Math.round(paidPriceCents / item.qty) : 0;
          const existing = db.prepare('SELECT * FROM inventory_items WHERE establishment_id = ? AND lower(name) = lower(?)').get(store.id, item.name);
          if (existing) {
            db.prepare('UPDATE inventory_items SET qty = ?, cost_cents = ? WHERE id = ?')
              .run(existing.qty + item.qty, unitCost || existing.cost_cents || 0, existing.id);
            inventoryItem = db.prepare('SELECT * FROM inventory_items WHERE id = ?').get(existing.id);
          } else {
            const info = db.prepare('INSERT INTO inventory_items (establishment_id, name, qty, unit, min_qty, cost_cents) VALUES (?, ?, ?, ?, 0, ?)')
              .run(store.id, item.name, item.qty, item.unit, unitCost);
            inventoryItem = db.prepare('SELECT * FROM inventory_items WHERE id = ?').get(Number(info.lastInsertRowid));
          }
          inventoryItem = {
            id: inventoryItem.id, name: inventoryItem.name, qty: inventoryItem.qty, unit: inventoryItem.unit,
            minQty: inventoryItem.min_qty, costCents: inventoryItem.cost_cents || 0, low: inventoryItem.qty <= inventoryItem.min_qty,
          };
        }
        auth.audit(db, store.id, 'shopping_item_bought', `${item.name} ${paidPriceCents}`);
        json(res, 200, { item: view(db.prepare('SELECT * FROM shopping_items WHERE id = ?').get(item.id)), expense, inventoryItem });
        return true;
      }
      if (method === 'PUT') {
        const bought = body.bought === undefined ? item.bought : (body.bought ? 1 : 0);
        db.prepare('UPDATE shopping_items SET name = ?, qty = ?, unit = ?, bought = ?, estimated_price_cents = ?, paid_price_cents = ?, bought_at = ? WHERE id = ?')
          .run(str(body.name, 80) || item.name, Number(body.qty ?? item.qty), str(body.unit, 10) || item.unit, bought,
            body.estimatedPriceCents === undefined ? (item.estimated_price_cents || 0) : intIn(body.estimatedPriceCents, 0, 100000000, 0),
            body.paidPriceCents === undefined ? (item.paid_price_cents || 0) : intIn(body.paidPriceCents, 0, 100000000, 0),
            bought ? (item.bought_at || nowIso()) : '', item.id);
        json(res, 200, { ok: true });
        return true;
      }
      if (method === 'DELETE') { db.prepare('DELETE FROM shopping_items WHERE id = ?').run(item.id); json(res, 200, { ok: true }); return true; }
    }

    // --- salão: mesas e comandas (só dono, isolamento por loja) ---
    if (rest[0] === 'salon' || rest[0] === 'tables' || rest[0] === 'tabs') {
      if (method === 'GET' && rest[0] === 'salon' && rest.length === 1) {
        json(res, 200, salonView(db, store));
        return true;
      }
      if (rest[0] === 'tables') {
        if (method === 'POST' && rest[1] === 'setup') {
          const count = intIn(body.count, 1, 50, 8);
          const before = db.prepare('SELECT COUNT(*) AS n FROM dining_tables WHERE establishment_id = ?').get(store.id).n;
          for (let i = 1; i <= count; i++) {
            db.prepare('INSERT OR IGNORE INTO dining_tables (establishment_id, name, seats, sort, created_at) VALUES (?, ?, 0, ?, ?)')
              .run(store.id, `Mesa ${i}`, i, nowIso());
          }
          const after = db.prepare('SELECT COUNT(*) AS n FROM dining_tables WHERE establishment_id = ?').get(store.id).n;
          auth.audit(db, store.id, 'tables_setup', `${after - before} mesa(s) criada(s)`);
          json(res, 201, { created: after - before, ...salonView(db, store) });
          return true;
        }
        if (method === 'POST' && rest.length === 1) {
          const name = str(body.name, 40);
          if (!name) { fail(res, 400, 'Nome/número da mesa é obrigatório.'); return true; }
          const total = db.prepare('SELECT COUNT(*) AS n FROM dining_tables WHERE establishment_id = ?').get(store.id).n;
          if (total >= 200) { fail(res, 409, 'Limite de mesas da loja atingido.', 'table_limit'); return true; }
          const dup = db.prepare('SELECT id FROM dining_tables WHERE establishment_id = ? AND lower(name) = lower(?)').get(store.id, name);
          if (dup) { fail(res, 409, 'Já existe uma mesa com esse nome nesta loja.', 'table_exists'); return true; }
          const info = db.prepare('INSERT INTO dining_tables (establishment_id, name, seats, sort, created_at) VALUES (?, ?, ?, ?, ?)')
            .run(store.id, name, intIn(body.seats, 0, 50, 0), intIn(body.sort, 0, 999, total + 1), nowIso());
          auth.audit(db, store.id, 'table_created', name);
          json(res, 201, { id: Number(info.lastInsertRowid), name, seats: intIn(body.seats, 0, 50, 0) });
          return true;
        }
        const table = db.prepare('SELECT * FROM dining_tables WHERE id = ? AND establishment_id = ?').get(Number(rest[1]), store.id);
        if (!table) { fail(res, 404, 'Mesa não encontrada nesta loja.', 'not_found'); return true; }
        if (method === 'DELETE' && rest.length === 2) {
          const open = db.prepare("SELECT COUNT(*) AS n FROM tabs WHERE table_id = ? AND status = 'aberta'").get(table.id).n;
          if (open > 0) { fail(res, 409, 'Esta mesa tem comanda aberta. Feche ou transfira a comanda antes de excluir a mesa.', 'table_busy'); return true; }
          db.prepare('DELETE FROM dining_tables WHERE id = ?').run(table.id);
          auth.audit(db, store.id, 'table_deleted', table.name);
          json(res, 200, { ok: true });
          return true;
        }
      }
      if (rest[0] === 'tabs') {
        if (method === 'POST' && rest.length === 1) {
          let table = null;
          if (body.tableId !== null && body.tableId !== undefined && body.tableId !== '') {
            table = db.prepare('SELECT * FROM dining_tables WHERE id = ? AND establishment_id = ?').get(Number(body.tableId), store.id);
            if (!table) { fail(res, 404, 'Mesa não encontrada nesta loja.', 'not_found'); return true; }
          }
          const info = db.prepare(`INSERT INTO tabs (establishment_id, table_id, table_name, customer_name, status, opened_at)
            VALUES (?, ?, ?, ?, 'aberta', ?)`)
            .run(store.id, table ? table.id : null, table ? table.name : '', str(body.customerName, 80), nowIso());
          const tab = db.prepare('SELECT * FROM tabs WHERE id = ?').get(Number(info.lastInsertRowid));
          auth.audit(db, store.id, 'tab_opened', `#${tab.id} ${table ? table.name : 'balcão'}`);
          json(res, 201, { tab: tabView(db, tab) });
          return true;
        }
        const tab = db.prepare('SELECT * FROM tabs WHERE id = ? AND establishment_id = ?').get(Number(rest[1]), store.id);
        if (!tab) { fail(res, 404, 'Comanda não encontrada nesta loja.', 'not_found'); return true; }
        if (method === 'GET' && rest.length === 2) { json(res, 200, { tab: tabView(db, tab) }); return true; }
        const requireOpen = () => {
          if (tab.status !== 'aberta') { fail(res, 409, 'Esta comanda já foi encerrada e não aceita alterações.', 'tab_closed'); return false; }
          return true;
        };
        if (method === 'POST' && rest[2] === 'items' && rest.length === 3) {
          if (!requireOpen()) return true;
          // Preço SEMPRE do cardápio da loja; qualquer preço enviado é ignorado.
          const product = db.prepare('SELECT * FROM products WHERE id = ? AND establishment_id = ?').get(Number(body.productId), store.id);
          if (!product || !product.available) { fail(res, 400, 'Produto não disponível nesta loja.', 'product_unavailable'); return true; }
          const qty = intIn(body.qty, 1, 50, 1);
          const addons = [];
          let addonsTotal = 0;
          for (const ad of Array.isArray(body.addons) ? body.addons : []) {
            const addon = db.prepare('SELECT * FROM addons WHERE id = ? AND product_id = ?').get(Number(ad.addonId), product.id);
            if (!addon) { fail(res, 400, 'Adicional inválido para este produto.', 'addon_invalid'); return true; }
            if (Number(ad.qty) > addon.max_qty) { fail(res, 400, `Quantidade do adicional "${addon.name}" acima do máximo (${addon.max_qty}).`, 'addon_qty'); return true; }
            const aq = intIn(ad.qty, 1, addon.max_qty, 1);
            addons.push({ name: addon.name, priceCents: addon.price_cents, qty: aq });
            addonsTotal += addon.price_cents * aq;
          }
          const lineTotal = (product.price_cents + addonsTotal) * qty;
          const info = db.prepare(`INSERT INTO tab_items (tab_id, product_id, product_name, unit_price_cents, qty, line_total_cents, note, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(tab.id, product.id, product.name, product.price_cents, qty, lineTotal, str(body.note, 200), nowIso());
          for (const a of addons) {
            db.prepare('INSERT INTO tab_item_addons (tab_item_id, addon_name, price_cents, qty) VALUES (?, ?, ?, ?)')
              .run(Number(info.lastInsertRowid), a.name, a.priceCents, a.qty);
          }
          recalcTabTotal(db, tab.id);
          auth.audit(db, store.id, 'tab_item_added', `#${tab.id} ${qty}x ${product.name}`);
          json(res, 201, { tab: tabView(db, db.prepare('SELECT * FROM tabs WHERE id = ?').get(tab.id)) });
          return true;
        }
        if (method === 'DELETE' && rest[2] === 'items' && rest.length === 4) {
          if (!requireOpen()) return true;
          const item = db.prepare('SELECT * FROM tab_items WHERE id = ? AND tab_id = ?').get(Number(rest[3]), tab.id);
          if (!item) { fail(res, 404, 'Item não encontrado nesta comanda.', 'not_found'); return true; }
          db.prepare('DELETE FROM tab_items WHERE id = ?').run(item.id);
          recalcTabTotal(db, tab.id);
          auth.audit(db, store.id, 'tab_item_removed', `#${tab.id} ${item.product_name}`);
          json(res, 200, { tab: tabView(db, db.prepare('SELECT * FROM tabs WHERE id = ?').get(tab.id)) });
          return true;
        }
        if (method === 'POST' && rest[2] === 'transfer') {
          if (!requireOpen()) return true;
          let table = null;
          if (body.tableId !== null && body.tableId !== undefined && body.tableId !== '') {
            table = db.prepare('SELECT * FROM dining_tables WHERE id = ? AND establishment_id = ?').get(Number(body.tableId), store.id);
            if (!table) { fail(res, 404, 'Mesa não encontrada nesta loja.', 'not_found'); return true; }
          }
          db.prepare('UPDATE tabs SET table_id = ?, table_name = ? WHERE id = ?').run(table ? table.id : null, table ? table.name : '', tab.id);
          auth.audit(db, store.id, 'tab_transferred', `#${tab.id} -> ${table ? table.name : 'balcão'}`);
          json(res, 200, { tab: tabView(db, db.prepare('SELECT * FROM tabs WHERE id = ?').get(tab.id)) });
          return true;
        }
        if (method === 'POST' && rest[2] === 'close') {
          if (!requireOpen()) return true;
          const paymentMethod = str(body.paymentMethod, 20).toLowerCase();
          if (!TAB_PAYMENT_METHODS.includes(paymentMethod)) { fail(res, 400, 'Forma de pagamento inválida. Escolha Pix, dinheiro ou cartão.', 'payment_invalid'); return true; }
          const itemsCount = db.prepare('SELECT COUNT(*) AS n FROM tab_items WHERE tab_id = ?').get(tab.id).n;
          if (!itemsCount) { fail(res, 409, 'Comanda sem itens: adicione itens ou cancele a comanda.', 'tab_empty'); return true; }
          const total = recalcTabTotal(db, tab.id);
          // Pix/cartão aqui é registro do pagamento recebido no balcão,
          // não cobrança automática pelo gateway.
          db.prepare("UPDATE tabs SET status = 'fechada', payment_method = ?, total_cents = ?, closed_at = ? WHERE id = ?")
            .run(paymentMethod, total, nowIso(), tab.id);
          auth.audit(db, store.id, 'tab_closed', `#${tab.id} ${paymentMethod} ${total}`);
          json(res, 200, { tab: tabView(db, db.prepare('SELECT * FROM tabs WHERE id = ?').get(tab.id)) });
          return true;
        }
        if (method === 'POST' && rest[2] === 'cancel') {
          if (!requireOpen()) return true;
          db.prepare("UPDATE tabs SET status = 'cancelada', closed_at = ? WHERE id = ?").run(nowIso(), tab.id);
          auth.audit(db, store.id, 'tab_cancelled', `#${tab.id}`);
          json(res, 200, { tab: tabView(db, db.prepare('SELECT * FROM tabs WHERE id = ?').get(tab.id)) });
          return true;
        }
      }
      fail(res, 404, 'Rota do salão não encontrada.', 'not_found');
      return true;
    }

    if (method === 'GET' && rest[0] === 'audit') {
      const rows = db.prepare('SELECT * FROM audit_log WHERE establishment_id = ? ORDER BY id DESC LIMIT 50').all(store.id);
      json(res, 200, { entries: rows.map((r) => ({ id: r.id, action: r.action, detail: r.detail, createdAt: r.created_at })) });
      return true;
    }
  }

  fail(res, 404, 'Rota da API não encontrada.', 'not_found');
  return true;
}

module.exports = { handleApi, SERVICE_FEE_CENTS };
