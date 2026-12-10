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
const RESERVED_SLUGS = new Set(['admin', 'painel', 'api', 'loja', 'login', 'www', 'cardapio', 'avaliar', 'health', 'config', 'stores', 'orders', 'owner', 'auth', 'uploads', 'whatsapp', 'payments', 'robots']);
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
    isOpen: !!row.is_open, hasOwnerPassword: !!row.owner_password_hash,
    suspended: !!row.suspended,
    rating: rating || { average: 0, count: 0 },
  };
}
function storeSuspended(res) {
  fail(res, 403, 'Esta loja está temporariamente indisponível na plataforma.', 'store_suspended');
}
function getStoreBySlug(db, slug) { return db.prepare('SELECT * FROM establishments WHERE slug = ?').get(slug); }
function getStoreById(db, id) { return db.prepare('SELECT * FROM establishments WHERE id = ?').get(id); }

function menuFor(db, store) {
  const cats = db.prepare('SELECT * FROM categories WHERE establishment_id = ? ORDER BY sort, id').all(store.id);
  return {
    store: publicStore(store, ratingFor(db, store.id)),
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
    if (password.length < 6) { fail(res, 400, 'A senha do dono precisa ter pelo menos 6 caracteres.'); return true; }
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

    const lines = [];
    let subtotal = 0;
    for (const it of itemsIn) {
      const product = db.prepare('SELECT * FROM products WHERE id = ? AND establishment_id = ?').get(Number(it.productId), store.id);
      if (!product || !product.available) { fail(res, 400, 'Um dos produtos não está disponível nesta loja.', 'product_unavailable'); return true; }
      const qty = intIn(it.qty, 1, 50, 1);
      const addons = [];
      let addonsTotal = 0;
      for (const ad of Array.isArray(it.addons) ? it.addons : []) {
        const addon = db.prepare('SELECT * FROM addons WHERE id = ? AND product_id = ?').get(Number(ad.addonId), product.id);
        if (!addon) { fail(res, 400, 'Adicional inválido para este produto.', 'addon_invalid'); return true; }
        const aq = intIn(ad.qty, 1, addon.max_qty, 1);
        if (Number(ad.qty) > addon.max_qty) { fail(res, 400, `Quantidade do adicional "${addon.name}" acima do máximo (${addon.max_qty}).`, 'addon_qty'); return true; }
        addons.push({ name: addon.name, priceCents: addon.price_cents, qty: aq });
        addonsTotal += addon.price_cents * aq;
      }
      const lineTotal = (product.price_cents + addonsTotal) * qty;
      subtotal += lineTotal;
      lines.push({ product, qty, addons, lineTotal, note: str(it.note, 200) });
    }
    const fee = fulfillment === 'retirada' ? 0 : (store.free_above_cents > 0 && subtotal >= store.free_above_cents ? 0 : store.delivery_fee_cents);
    const total = subtotal + fee;
    let trackingCode = auth.randomTrackingCode();
    while (db.prepare('SELECT id FROM orders WHERE tracking_code = ?').get(trackingCode)) trackingCode = auth.randomTrackingCode();

    const info = db.prepare(`INSERT INTO orders (establishment_id, tracking_code, customer_name, customer_whatsapp, fulfillment, address, payment_method, payment_status, status, subtotal_cents, delivery_fee_cents, total_cents, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'aguardando_pagamento', 'novo', ?, ?, ?, ?, ?)`)
      .run(store.id, trackingCode, customerName, customerWhatsapp, fulfillment, str(body.address, 300), paymentMethod, subtotal, fee, total, str(body.note, 300), nowIso());
    const orderId = Number(info.lastInsertRowid);
    for (const line of lines) {
      const oi = db.prepare('INSERT INTO order_items (order_id, product_id, product_name, unit_price_cents, qty, line_total_cents, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(orderId, line.product.id, line.product.name, line.product.price_cents, line.qty, line.lineTotal, line.note);
      for (const a of line.addons) {
        db.prepare('INSERT INTO order_item_addons (order_item_id, addon_name, price_cents, qty) VALUES (?, ?, ?, ?)')
          .run(Number(oi.lastInsertRowid), a.name, a.priceCents, a.qty);
      }
    }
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

  // --- área do dono (isolamento multi-tenant) ---
  if (seg[1] === 'owner') {
    const storeId = Number(seg[2]);
    const ctx = requireOwner(db, req, res, storeId);
    if (!ctx) return true;
    const { store } = ctx;
    const rest = seg.slice(3);

    if (method === 'GET' && rest.length === 1 && rest[0] === 'store') { json(res, 200, { store: publicStore(store, ratingFor(db, store.id)) }); return true; }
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
          body.isOpen === false ? 0 : 1, store.id);
      auth.audit(db, store.id, 'store_updated', '');
      json(res, 200, { store: publicStore(getStoreById(db, store.id)) });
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
        db.prepare('UPDATE products SET name = ?, description = ?, price_cents = ?, image = ?, model_kind = ?, available = ? WHERE id = ?')
          .run(str(body.name, 80) || product.name, str(body.description, 300), newPrice, image.value || product.image, str(body.modelKind, 20) || product.model_kind, body.available === false ? 0 : 1, product.id);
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

    if (method === 'GET' && rest[0] === 'finance') {
      const rows = db.prepare("SELECT * FROM orders WHERE establishment_id = ? AND status != 'cancelado'").all(store.id);
      const today = dayKey(nowIso());
      const sum = (pred) => rows.filter(pred).reduce((s, o) => s + o.total_cents, 0);
      const count = (pred) => rows.filter(pred).length;
      const inLast = (o, days) => dayKey(o.created_at) >= shiftDay(today, -(days - 1));
      const last30 = rows.filter((o) => inLast(o, 30));
      const daily = [];
      for (let i = 6; i >= 0; i--) {
        const key = shiftDay(today, -i);
        daily.push({ day: dayLabel(key), totalCents: sum((o) => dayKey(o.created_at) === key) });
      }
      const topMap = new Map();
      for (const o of last30) {
        for (const it of db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(o.id)) {
          const cur = topMap.get(it.product_name) || { name: it.product_name, qty: 0, totalCents: 0 };
          cur.qty += it.qty; cur.totalCents += it.line_total_cents; topMap.set(it.product_name, cur);
        }
      }
      json(res, 200, {
        todayCents: sum((o) => dayKey(o.created_at) === today), todayOrders: count((o) => dayKey(o.created_at) === today),
        weekCents: sum((o) => inLast(o, 7)), weekOrders: count((o) => inLast(o, 7)),
        monthCents: sum((o) => inLast(o, 30)), monthOrders: count((o) => inLast(o, 30)),
        avgTicketCents: last30.length ? Math.round(last30.reduce((s, o) => s + o.total_cents, 0) / last30.length) : 0,
        pendingCount: count((o) => o.status === 'novo'),
        daily, topProducts: [...topMap.values()].sort((a, b) => b.qty - a.qty).slice(0, 5),
      });
      return true;
    }

    if (rest[0] === 'inventory') {
      const view = (r) => ({ id: r.id, name: r.name, qty: r.qty, unit: r.unit, minQty: r.min_qty, low: r.qty <= r.min_qty });
      if (method === 'GET') { json(res, 200, { items: db.prepare('SELECT * FROM inventory_items WHERE establishment_id = ? ORDER BY name').all(store.id).map(view) }); return true; }
      if (method === 'POST' && rest.length === 1) {
        const info = db.prepare('INSERT INTO inventory_items (establishment_id, name, qty, unit, min_qty) VALUES (?, ?, ?, ?, ?)')
          .run(store.id, str(body.name, 80), Number(body.qty) || 0, str(body.unit, 10) || 'un', Number(body.minQty) || 0);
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
        db.prepare('UPDATE inventory_items SET name = ?, qty = ?, unit = ?, min_qty = ? WHERE id = ?')
          .run(str(body.name, 80) || item.name, Number(body.qty ?? item.qty), str(body.unit, 10) || item.unit, Number(body.minQty ?? item.min_qty), item.id);
        json(res, 200, { ok: true });
        return true;
      }
      if (method === 'DELETE') { db.prepare('DELETE FROM inventory_items WHERE id = ?').run(item.id); json(res, 200, { ok: true }); return true; }
    }

    if (rest[0] === 'shopping') {
      const view = (r) => ({ id: r.id, name: r.name, qty: r.qty, unit: r.unit, bought: !!r.bought, createdAt: r.created_at });
      if (method === 'GET') { json(res, 200, { items: db.prepare('SELECT * FROM shopping_items WHERE establishment_id = ? ORDER BY bought, id DESC').all(store.id).map(view) }); return true; }
      if (method === 'POST' && rest[1] === 'from-low-stock') {
        const low = db.prepare('SELECT * FROM inventory_items WHERE establishment_id = ? AND qty <= min_qty').all(store.id);
        let added = 0;
        for (const item of low) {
          const exists = db.prepare('SELECT id FROM shopping_items WHERE establishment_id = ? AND name = ? AND bought = 0').get(store.id, item.name);
          if (!exists) { db.prepare('INSERT INTO shopping_items (establishment_id, name, qty, unit, bought, created_at) VALUES (?, ?, ?, ?, 0, ?)').run(store.id, item.name, Math.max(1, item.min_qty - item.qty + 1), item.unit, nowIso()); added++; }
        }
        json(res, 200, { added });
        return true;
      }
      if (method === 'POST') {
        const info = db.prepare('INSERT INTO shopping_items (establishment_id, name, qty, unit, bought, created_at) VALUES (?, ?, ?, ?, 0, ?)')
          .run(store.id, str(body.name, 80), Number(body.qty) || 1, str(body.unit, 10) || 'un', nowIso());
        json(res, 201, { id: Number(info.lastInsertRowid) });
        return true;
      }
      const item = db.prepare('SELECT * FROM shopping_items WHERE id = ? AND establishment_id = ?').get(Number(rest[1]), store.id);
      if (!item) { fail(res, 404, 'Item da lista não encontrado nesta loja.', 'not_found'); return true; }
      if (method === 'PUT') {
        db.prepare('UPDATE shopping_items SET name = ?, qty = ?, unit = ?, bought = ? WHERE id = ?')
          .run(str(body.name, 80) || item.name, Number(body.qty ?? item.qty), str(body.unit, 10) || item.unit, body.bought ? 1 : 0, item.id);
        json(res, 200, { ok: true });
        return true;
      }
      if (method === 'DELETE') { db.prepare('DELETE FROM shopping_items WHERE id = ?').run(item.id); json(res, 200, { ok: true }); return true; }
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

module.exports = { handleApi };
