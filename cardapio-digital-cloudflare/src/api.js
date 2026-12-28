/**
 * API — toda a validação mora aqui (porte da versão Node para Workers + D1):
 * - preço SEMPRE recalculado no servidor (o cliente manda só ids e
 *   quantidades; qualquer preço vindo do navegador é ignorado);
 * - dono autenticado por sessão, com isolamento multi-tenant;
 * - acompanhamento de pedido só com código;
 * - consultas econômicas (JOINs e batch) para o limite de 50 consultas
 *   por invocação do D1 gratuito.
 */
import { one, all, run, batch, lastId, readMany } from './db.js';
import {
  nowIso, json, fail, str, intIn, slugify, secureEqual, sha256Hex, randomToken,
  clientIp, parseCookies, requestToken, sessionCookie, clearCookie,
  dayKey, dayLabel, shiftDay, b64ToBytes,
} from './util.js';
import * as auth from './auth.js';
import * as payments from './payments.js';
import * as whatsapp from './whatsapp.js';
import { parseFinanceQuestion, answerFinanceQuestion, neededMonths, shiftMonth } from './finance-ai.js';
import { VISION_MODEL, visionRequests, visionText, parseVisionMenu } from './menu-vision.js';

/* Taxa de serviço fixa de R$ 0,99 em toda finalização de pedido pelo
   cardápio (entrega e retirada), recalculada no servidor. Pedido manual
   do dono nasce com a taxa, mas ele pode desmarcar no lançamento.
   Comanda do salão NÃO recebe taxa de serviço. */
export const SERVICE_FEE_CENTS = 99;

const ORDER_STATUSES = ['novo', 'confirmado', 'preparando', 'pronto_retirada', 'saiu_para_entrega', 'entregue', 'cancelado'];
const TERMINAL = ['entregue', 'cancelado'];
const STATUS_TRANSITIONS = {
  novo: ['confirmado', 'cancelado'],
  confirmado: ['preparando', 'cancelado'],
  preparando: ['pronto_retirada', 'saiu_para_entrega', 'cancelado'],
  pronto_retirada: ['entregue'],
  saiu_para_entrega: ['entregue'],
  entregue: [],
  cancelado: [],
};
const STORE_KINDS = ['hamburgueria', 'pizzaria', 'restaurante', 'outro'];
const INITIAL_CATEGORIES = {
  hamburgueria: ['Lanches', 'Acompanhamentos', 'Bebidas', 'Sobremesas'],
  pizzaria: ['Pizzas', 'Bebidas', 'Sobremesas'],
  restaurante: ['Pratos principais', 'Acompanhamentos', 'Bebidas', 'Sobremesas'],
  outro: ['Cardápio', 'Bebidas'],
};
const RESERVED_SLUGS = new Set(['admin', 'painel', 'api', 'loja', 'login', 'www', 'cardapio', 'avaliar', 'health', 'config', 'stores', 'orders', 'owner', 'auth', 'uploads', 'whatsapp', 'payments', 'robots', 'portal']);
/* Personalização por loja (contrato idêntico nas versões Node e Cloudflare). */
const STORE_THEMES = ['atual', 'padrao-azul', 'acai-roxo', 'hamburguer-laranja', 'hotdog-vermelho'];
const PRODUCT_LAYOUTS = ['lista', 'grade'];
/* Tema da própria dashboard (só painel do dono; nunca vai no payload
   público do cliente). Padrão = visual atual: escuro + laranja. */
const DASHBOARD_THEMES = ['escuro', 'claro'];
const DASHBOARD_ACCENT_DEFAULT = '#ff7a1a';
function normalizeDashboardAccent(value) {
  const m = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(String(value || '').trim());
  if (!m) return null;
  const hex = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return `#${hex.toLowerCase()}`;
}

/* Ingredientes base: o que ja vem no produto, cadastrado pelo dono
   (um por linha ou separados por virgula). Guardado como JSON. */
export function parseBaseIngredients(value) {
  let list = [];
  if (Array.isArray(value)) list = value;
  else if (typeof value === 'string') {
    const texto = value.trim();
    if (texto.startsWith('[')) { try { list = JSON.parse(texto); } catch { list = []; } }
    else list = texto.split(/[\n,;]+/);
  }
  const vistos = new Set();
  const limpos = [];
  for (const item of list) {
    const nome = str(item, 60).replace(/\s+/g, ' ').trim();
    const chave = nome.toLowerCase();
    if (!nome || vistos.has(chave)) continue;
    vistos.add(chave);
    limpos.push(nome);
    if (limpos.length >= 20) break;
  }
  return limpos;
}
/* Sem cadastro explicito, a descricao em lista vira ingredientes base
   (ex.: "Calabresa, cebola e mussarela"), para o produto ja aparecer
   montado e o cliente poder excluir. */
export function baseIngredientsOf(product) {
  const cadastrados = parseBaseIngredients(product.base_ingredients);
  if (cadastrados.length) return cadastrados;
  const descricao = String(product.description || '');
  if (!descricao.includes(',')) return [];
  return parseBaseIngredients(descricao.replace(/\s+e\s+/gi, ', '));
}

/* Fotos do dono: D1 gratuito aceita linha/BLOB de até 2 MB; limitamos a
   1,5 MB para caber com folga (o painel reduz para no máximo 1200 px). */
const MAX_PHOTO_BYTES = 1_500_000;
const PHOTO_MIMES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

function isPublicTest(env) { return String(env.PUBLIC_TEST || '').toLowerCase() === 'true'; }
async function setupTokenOk(env, request) {
  const expected = env.SETUP_TOKEN || '';
  if (!expected) return false; // sem token: definição bloqueada (fail-closed)
  return secureEqual(request.headers.get('x-setup-token'), expected);
}
async function adminOk(env, request) {
  const admin = env.PLATFORM_ADMIN_TOKEN || '';
  if (admin && (await secureEqual(request.headers.get('x-admin-token'), admin))) return true;
  if (isPublicTest(env) && (await setupTokenOk(env, request))) return true;
  return false;
}
async function adminTokenValid(env, candidate) {
  const admin = env.PLATFORM_ADMIN_TOKEN || '';
  if (admin && (await secureEqual(candidate, admin))) return true;
  if (isPublicTest(env) && candidate && (await secureEqual(candidate, env.SETUP_TOKEN || ''))) return true;
  return false;
}

function photoKind(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 12
    && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}
function parsePhotoDataUrl(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!m) return { error: 'Envie uma foto JPG, PNG ou WebP.' };
  let bytes;
  try { bytes = b64ToBytes(m[2].replace(/\s/g, '')); } catch { return { error: 'Foto inválida.' }; }
  if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) return { error: 'A foto precisa ter no máximo 1,5 MB. O painel reduz a foto antes de enviar.' };
  const kind = photoKind(bytes);
  if (!kind || kind !== m[1]) return { error: 'O arquivo não é uma foto JPG, PNG ou WebP válida.' };
  return { mime: kind, bytes };
}
function uploadIdOf(image) {
  const m = /^upload:(\d+)$/.exec(String(image || ''));
  return m ? Number(m[1]) : null;
}
async function validProductImage(db, storeId, image) {
  const value = str(image, 200);
  if (!value) return { ok: true, value: '' };
  const uploadId = uploadIdOf(value);
  if (uploadId !== null) {
    const row = await one(db, 'SELECT id FROM uploads WHERE id = ? AND establishment_id = ?', uploadId, storeId);
    return row ? { ok: true, value } : { ok: false };
  }
  if (/^[a-z0-9][a-z0-9._-]*\.(jpg|jpeg|png|webp|svg)$/i.test(value)) return { ok: true, value };
  return { ok: false };
}
async function deleteUploadIfOwned(db, storeId, image) {
  const uploadId = uploadIdOf(image);
  if (uploadId !== null) await run(db, 'DELETE FROM uploads WHERE id = ? AND establishment_id = ?', uploadId, storeId);
}

function ratingOf(row) {
  const count = Number(row?.rating_count || 0);
  return { average: count ? Math.round(Number(row.rating_avg || 0) * 10) / 10 : 0, count };
}
function publicStore(row) {
  return {
    id: row.id, slug: row.slug, name: row.name, kind: row.kind, tagline: row.tagline,
    address: row.address, whatsapp: row.whatsapp, deliveryFeeCents: row.delivery_fee_cents,
    etaMin: row.eta_min, etaMax: row.eta_max, freeAboveCents: row.free_above_cents,
    isOpen: !!row.is_open, hasOwnerPassword: !!row.owner_password_hash,
    suspended: !!row.suspended,
    theme: STORE_THEMES.includes(row.theme) ? row.theme : 'atual',
    productLayout: PRODUCT_LAYOUTS.includes(row.product_layout) ? row.product_layout : 'lista',
    logoUrl: row.logo_upload_id ? `/api/uploads/${row.logo_upload_id}` : null,
    coverUrl: row.cover_upload_id ? `/api/uploads/${row.cover_upload_id}` : null,
    openingHours: row.opening_hours || '',
    heroCall: row.hero_call || '',
    rating: ratingOf(row),
  };
}
/* Configurações que só o dono vê (nunca vão no payload público). */
function settingsOf(row) {
  return {
    theme: STORE_THEMES.includes(row.theme) ? row.theme : 'atual',
    productLayout: PRODUCT_LAYOUTS.includes(row.product_layout) ? row.product_layout : 'lista',
    logoUploadId: row.logo_upload_id ? Number(row.logo_upload_id) : null,
    logoUrl: row.logo_upload_id ? `/api/uploads/${row.logo_upload_id}` : null,
    coverUploadId: row.cover_upload_id ? Number(row.cover_upload_id) : null,
    coverUrl: row.cover_upload_id ? `/api/uploads/${row.cover_upload_id}` : null,
    openingHours: row.opening_hours || '',
    heroCall: row.hero_call || '',
    tagline: row.tagline || '',
    isOpen: !!row.is_open,
    whatsappAiEnabled: !!row.whatsapp_ai_enabled,
    dashboardTheme: DASHBOARD_THEMES.includes(row.dashboard_theme) ? row.dashboard_theme : 'escuro',
    dashboardAccent: normalizeDashboardAccent(row.dashboard_accent) || DASHBOARD_ACCENT_DEFAULT,
  };
}
function ownerStore(row) {
  return { ...publicStore(row), ...settingsOf(row), settings: settingsOf(row) };
}
const STORE_WITH_RATING = `SELECT e.*,
  (SELECT COUNT(*) FROM reviews r WHERE r.establishment_id = e.id) AS rating_count,
  (SELECT COALESCE(AVG(stars), 0) FROM reviews r WHERE r.establishment_id = e.id) AS rating_avg
  FROM establishments e`;
async function getStoreBySlug(db, slug) { return one(db, `${STORE_WITH_RATING} WHERE e.slug = ?`, slug); }
async function getStoreById(db, id) { return one(db, `${STORE_WITH_RATING} WHERE e.id = ?`, id); }
function storeSuspended() {
  return fail(403, 'Esta loja está temporariamente indisponível na plataforma.', 'store_suspended');
}


/* ---------- montador automatico no cardapio do cliente ----------
   Toda loja de pizzaria/hamburgueria/acaiteria/restaurante ganha a
   entrada "Monte sua pizza/lanche/acai/prato" no topo do cardapio
   publico, sem o dono precisar criar produto (era o defeito: loja
   real sem produto "monte" nunca mostrava o fluxo). Preco base =
   menor preco de produto do segmento (bebida, sobremesa, porcao e
   outro tipo de comida ficam fora) ou o
   preco do produto monte cadastrado, se existir. Adicionais = os
   REAIS da loja (uniao dos produtos do segmento, sem duplicar nome);
   loja sem nenhum adicional usa as coberturas padrao do visual
   como incluidas (preco 0, nunca preco inventado) e a escolha vai
   nomeada no pedido/WhatsApp. O pedido do montador e validado e
   recalculado aqui no servidor, igual ao resto. */
const BUILDER_DEFS = {
  pizzaria: {
    name: 'Monte sua pizza',
    description: 'Massa, molho e mussarela — coberturas do seu jeito',
    baseIngredients: ['Massa', 'Molho de tomate', 'Mussarela'],
    freeToppings: ['Calabresa', 'Cebola', 'Tomate', 'Manjericão', 'Azeitona', 'Presunto',
      'Bacon', 'Frango', 'Milho', 'Catupiry', 'Orégano', 'Pimentão', 'Cogumelo', 'Ovo', 'Palmito'],
  },
  hamburgueria: {
    name: 'Monte seu lanche',
    description: 'Pão, carne e queijo — adicionais do seu jeito',
    baseIngredients: ['Pão brioche', 'Carne', 'Queijo'],
    freeToppings: ['Ovo', 'Bacon', 'Alface', 'Tomate', 'Cebola', 'Molho da casa', 'Batata frita'],
  },
  acaiteria: {
    name: 'Monte seu açaí',
    description: 'Açaí cremoso — coberturas do seu jeito',
    baseIngredients: ['Açaí'],
    freeToppings: ['Morango', 'Banana', 'Granola', 'Leite ninho', 'Leite condensado', 'Chocolate'],
  },
  restaurante: {
    name: 'Monte seu prato',
    description: 'Arroz e feijão — acompanhamentos do seu jeito',
    baseIngredients: ['Arroz', 'Feijão'],
    freeToppings: ['Carne', 'Frango', 'Ovo', 'Batata frita', 'Salada', 'Farofa'],
  },
};
function plainKey(value) {
  return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
function builderSegment(store, products) {
  const nomeLoja = plainKey(store.name);
  if (store.theme === 'acai-roxo' || /acai/.test(nomeLoja)) return 'acaiteria';
  if (BUILDER_DEFS[store.kind]) return store.kind;
  if (/pizza/.test(nomeLoja)) return 'pizzaria';
  if (products.some((p) => /acai/.test(plainKey(`${p.name} ${p.categoryName || ''}`)))) return 'acaiteria';
  if (products.some((p) => /pizza/.test(plainKey(`${p.name} ${p.categoryName || ''}`)))) return 'pizzaria';
  return null;
}
/* Que comida é este produto? O nome manda, depois a categoria, depois o
   sabor e o tamanho. null = não dá para saber. Loja que vende lanche E
   pizza não pode misturar preço nem adicional de um no outro. */
const SABOR_DE_PIZZA = /^(marguerita|margherita|margarita|portuguesa|(quatro|4|cinco|5|tres|3) queijos|napolitana|pepperoni|romeu e julieta)\b/;
const SABOR_AMBIGUO = /^(calabresa|mussarela|muzzarela|mucarela|frango|catupiry|bacon|atum|milho|palmito|brocolis|toscana|lombo|chocolate|banana|brigadeiro|prestigio)\b/;
function foodKind(p) {
  const nome = plainKey(p.name).trim(); const cat = plainKey(p.categoryName);
  const ehLanche = /burger|hamburg|smash|lanche|sanduiche|\bx[- ]\w|hot ?dog|cachorro.?quente|misto quente|bauru|beirute/;
  const ehPorcao = /porcao|porcoes|frita|onion|nugget|aneis de|acompanhamento|coxinha|pastel|pasteis|salgad|bolinho|croquete/;
  if (/pizza|esfiha/.test(nome)) return 'pizza';
  if (/hot ?dog|cachorro.?quente|dogao/.test(nome)) return 'hotdog';
  if (ehLanche.test(nome)) return 'lanche';
  if (/\bacai\b|cupuacu/.test(nome)) return 'acai';
  if (ehPorcao.test(nome)) return 'porcao';
  if (/pizza|esfiha/.test(cat)) return 'pizza';
  if (ehLanche.test(cat) || p.modelKind === 'burger') return 'lanche';
  if (/\bacai\b/.test(cat)) return 'acai';
  if (ehPorcao.test(cat)) return 'porcao';
  if (SABOR_DE_PIZZA.test(nome)) return 'pizza';
  const tamanhoOuBorda = (p.addons || []).some((a) => /^(tamanho|pequena|media|grande|familia|gigante|broto|borda)\b/.test(plainKey(a.name).trim()));
  if (SABOR_AMBIGUO.test(nome) && (tamanhoOuBorda || /sabor/.test(cat))) return 'pizza';
  return null;
}
const FORA_DO_MONTADOR = {
  hamburgueria: ['pizza', 'acai', 'porcao', 'hotdog'], pizzaria: ['lanche', 'acai', 'porcao', 'hotdog'],
  acaiteria: ['pizza', 'lanche', 'porcao', 'hotdog'], restaurante: ['pizza', 'lanche', 'acai', 'porcao', 'hotdog'],
};
/* Acima disso é quase certo erro de digitação (2.590,00 em vez de 25,90):
   não serve de preço base para o montador. */
const PRECO_BASE_MAXIMO = 50000;
const BUILDER_EXCLUDE = /bebida|refrigerante|suco|agua|cerveja|sobremesa|doce|sorvete|milk/;
function builderFromData(store, products) {
  const segment = builderSegment(store, products);
  if (!segment) return null;
  const def = BUILDER_DEFS[segment];
  const possiveis = products.filter((p) => p.available && p.priceCents > 0 && p.priceCents <= PRECO_BASE_MAXIMO
    && !FORA_DO_MONTADOR[segment].includes(foodKind(p)) && !BUILDER_EXCLUDE.test(plainKey(`${p.categoryName || ''} ${p.name}`)));
  /* sabendo quais são da comida certa, o preço e os adicionais vêm só deles */
  const certos = possiveis.filter((p) => foodKind(p) === { hamburgueria: 'lanche', pizzaria: 'pizza', acaiteria: 'acai' }[segment]);
  const elegiveis = certos.length ? certos : possiveis;
  if (!elegiveis.length) return null;
  const existente = elegiveis.find((p) => /monte|montar|montagem|do seu jeito/.test(plainKey(p.name)));
  const priceCents = existente ? existente.priceCents
    : Math.min(...elegiveis.map((p) => p.priceCents));
  const porNome = new Map();
  for (const prod of elegiveis) {
    for (const a of prod.addons || []) {
      const chave = plainKey(a.name).trim();
      if (!chave) continue;
      const atual = porNome.get(chave);
      if (!atual || a.priceCents < atual.priceCents) {
        porNome.set(chave, {
          id: a.id, name: a.name, priceCents: a.priceCents,
          maxQty: Math.max(1, a.maxQty || 1),
        });
      } else if ((a.maxQty || 1) > atual.maxQty) {
        atual.maxQty = a.maxQty;
      }
    }
  }
  let addons = [...porNome.values()];
  if (!addons.length) {
    addons = def.freeToppings.map((name) => ({
      id: `livre:${slugify(name)}`, name, priceCents: 0, maxQty: 3,
    }));
  }
  return {
    segment, name: def.name, description: def.description, priceCents, addons,
    existingId: existente ? existente.id : null,
    baseIngredients: existente && existente.baseIngredients && existente.baseIngredients.length
      ? existente.baseIngredients : def.baseIngredients,
  };
}
async function builderForStore(db, store) {
  const rows = await all(db, `
    SELECT c.name AS cname, p.id AS pid, p.name AS pname, p.description,
           p.price_cents, p.available, p.base_ingredients, p.model_kind,
           a.id AS aid, a.name AS aname, a.price_cents AS aprice, a.max_qty
    FROM categories c
    LEFT JOIN products p ON p.category_id = c.id
    LEFT JOIN addons a ON a.product_id = p.id
    WHERE c.establishment_id = ?`, store.id);
  const byProd = new Map();
  for (const r of rows) {
    if (!r.pid) continue;
    let prod = byProd.get(r.pid);
    if (!prod) {
      prod = {
        id: r.pid, name: r.pname, description: r.description, priceCents: r.price_cents,
        available: !!r.available, categoryName: r.cname, modelKind: r.model_kind, addons: [],
        baseIngredients: baseIngredientsOf(r),
      };
      byProd.set(r.pid, prod);
    }
    if (r.aid) prod.addons.push({ id: r.aid, name: r.aname, priceCents: r.aprice, maxQty: r.max_qty });
  }
  return builderFromData(store, [...byProd.values()]);
}

async function menuFor(db, store, publico = false) {
  const rows = await all(db, `
    SELECT c.id AS cid, c.name AS cname,
           p.id AS pid, p.name AS pname, p.description, p.price_cents, p.image, p.model_kind, p.available, p.base_ingredients,
           a.id AS aid, a.name AS aname, a.price_cents AS aprice, a.max_qty
    FROM categories c
    LEFT JOIN products p ON p.category_id = c.id
    LEFT JOIN addons a ON a.product_id = p.id
    WHERE c.establishment_id = ?
    ORDER BY c.sort, c.id, p.id, a.id`, store.id);
  const categories = [];
  const byCat = new Map(); const byProd = new Map();
  for (const r of rows) {
    let cat = byCat.get(r.cid);
    if (!cat) { cat = { id: r.cid, name: r.cname, products: [] }; byCat.set(r.cid, cat); categories.push(cat); }
    if (!r.pid) continue;
    let prod = byProd.get(r.pid);
    if (!prod) {
      prod = {
        id: r.pid, name: r.pname, description: r.description, priceCents: r.price_cents,
        image: r.image, modelKind: r.model_kind, available: !!r.available, addons: [],
        baseIngredients: baseIngredientsOf(r),
      };
      byProd.set(r.pid, prod); cat.products.push(prod);
    }
    if (r.aid) prod.addons.push({ id: r.aid, name: r.aname, priceCents: r.aprice, maxQty: r.max_qty });
  }
  if (publico) {
    const flat = categories.flatMap((cat) => cat.products.map((p) => ({ ...p, categoryName: cat.name })));
    for (const cat of categories) for (const p of cat.products) p.foodKind = foodKind({ ...p, categoryName: cat.name });
    const builder = builderFromData(store, flat);
    if (builder) {
      let entry;
      if (builder.existingId) {
        for (const cat of categories) {
          const idx = cat.products.findIndex((p) => p.id === builder.existingId);
          if (idx >= 0) { [entry] = cat.products.splice(idx, 1); break; }
        }
        entry = { ...entry, addons: builder.addons, baseIngredients: builder.baseIngredients, builder: true };
      } else {
        entry = {
          id: 'monte', name: builder.name, description: builder.description,
          priceCents: builder.priceCents, image: '', modelKind: 'plate', available: true,
          addons: builder.addons, baseIngredients: builder.baseIngredients, builder: true,
        };
      }
      categories.unshift({ id: 'monte', name: 'Monte do seu jeito', products: [entry] });
    }
  }
  return { store: publicStore(store), categories };
}

function assembleOrder(o, itemRows, review) {
  const items = [];
  const byItem = new Map();
  for (const r of itemRows) {
    let item = byItem.get(r.item_id);
    if (!item) {
      item = {
        id: r.item_id, productId: r.product_id, productName: r.product_name,
        unitPriceCents: r.unit_price_cents, qty: r.qty, lineTotalCents: r.line_total_cents,
        note: r.note, removedIngredients: parseBaseIngredients(r.removed_ingredients), addons: [],
      };
      byItem.set(r.item_id, item); items.push(item);
    }
    if (r.addon_name) item.addons.push({ name: r.addon_name, priceCents: r.addon_price, qty: r.addon_qty });
  }
  return {
    id: o.id, establishmentId: o.establishment_id, trackingCode: o.tracking_code,
    customerName: o.customer_name, customerWhatsapp: o.customer_whatsapp, fulfillment: o.fulfillment,
    address: o.address, paymentMethod: o.payment_method, paymentStatus: o.payment_status,
    pixPayload: o.pix_payload || '',
    pixExpiresAt: o.pix_expires_at || '',
    status: o.status, subtotalCents: o.subtotal_cents, deliveryFeeCents: o.delivery_fee_cents,
    serviceFeeCents: o.service_fee_cents || 0, source: o.source || 'cliente', channel: o.channel || 'cardapio',
    totalCents: o.total_cents, note: o.note, createdAt: o.created_at, items,
    review: review ? { stars: review.stars, comment: review.comment, createdAt: review.created_at } : null,
  };
}
async function orderView(db, o, opts = {}) {
  const itemRows = await all(db, `
    SELECT i.id AS item_id, i.product_id, i.product_name, i.unit_price_cents, i.qty, i.line_total_cents, i.note, i.removed_ingredients,
           a.addon_name, a.price_cents AS addon_price, a.qty AS addon_qty
    FROM order_items i LEFT JOIN order_item_addons a ON a.order_item_id = i.id
    WHERE i.order_id = ? ORDER BY i.id, a.id`, o.id);
  const review = await one(db, 'SELECT stars, comment, created_at FROM reviews WHERE order_id = ?', o.id);
  const view = assembleOrder(o, itemRows, review);
  view.pixQrImage = opts.includePixImage ? (o.pix_qr_image || '') : '';
  return view;
}
async function orderViews(db, orders) {
  if (!orders.length) return [];
  const ids = orders.map((o) => o.id);
  const marks = ids.map(() => '?').join(',');
  const itemRows = await all(db, `
    SELECT i.order_id, i.id AS item_id, i.product_id, i.product_name, i.unit_price_cents, i.qty, i.line_total_cents, i.note,
           a.addon_name, a.price_cents AS addon_price, a.qty AS addon_qty
    FROM order_items i LEFT JOIN order_item_addons a ON a.order_item_id = i.id
    WHERE i.order_id IN (${marks}) ORDER BY i.order_id, i.id, a.id`, ...ids);
  const reviews = await all(db, `SELECT order_id, stars, comment, created_at FROM reviews WHERE order_id IN (${marks})`, ...ids);
  const reviewByOrder = new Map(reviews.map((r) => [r.order_id, r]));
  const itemsByOrder = new Map();
  for (const r of itemRows) {
    if (!itemsByOrder.has(r.order_id)) itemsByOrder.set(r.order_id, []);
    itemsByOrder.get(r.order_id).push(r);
  }
  return orders.map((o) => {
    const view = assembleOrder(o, itemsByOrder.get(o.id) || [], reviewByOrder.get(o.id));
    view.pixQrImage = '';
    return view;
  });
}

/* --- módulo Salão: mesas e comandas (só painel do dono) --- */
const TAB_PAYMENT_METHODS = ['pix', 'dinheiro', 'cartao'];
async function tabViews(db, tabs) {
  if (!tabs.length) return [];
  const ids = tabs.map((t) => t.id);
  const marks = ids.map(() => '?').join(',');
  const itemRows = await all(db, `
    SELECT i.tab_id, i.id AS item_id, i.product_id, i.product_name, i.unit_price_cents, i.qty, i.line_total_cents, i.note, i.created_at AS item_created_at,
           a.addon_name, a.price_cents AS addon_price, a.qty AS addon_qty
    FROM tab_items i LEFT JOIN tab_item_addons a ON a.tab_item_id = i.id
    WHERE i.tab_id IN (${marks}) ORDER BY i.tab_id, i.id, a.id`, ...ids);
  const itemsByTab = new Map();
  const lastItemByTab = new Map();
  for (const r of itemRows) {
    if (r.item_created_at && r.item_created_at > (lastItemByTab.get(r.tab_id) || '')) {
      lastItemByTab.set(r.tab_id, r.item_created_at);
    }
    if (!itemsByTab.has(r.tab_id)) itemsByTab.set(r.tab_id, new Map());
    const byItem = itemsByTab.get(r.tab_id);
    let item = byItem.get(r.item_id);
    if (!item) {
      item = {
        id: r.item_id, productId: r.product_id, productName: r.product_name,
        unitPriceCents: r.unit_price_cents, qty: r.qty, lineTotalCents: r.line_total_cents,
        note: r.note, removedIngredients: parseBaseIngredients(r.removed_ingredients), addons: [],
      };
      byItem.set(r.item_id, item);
    }
    if (r.addon_name) item.addons.push({ name: r.addon_name, priceCents: r.addon_price, qty: r.addon_qty });
  }
  return tabs.map((t) => {
    const items = [...(itemsByTab.get(t.id)?.values() || [])];
    return {
      id: t.id, establishmentId: t.establishment_id, tableId: t.table_id, tableName: t.table_name,
      customerName: t.customer_name, status: t.status, paymentMethod: t.payment_method,
      totalCents: t.total_cents, openedAt: t.opened_at, closedAt: t.closed_at,
      items,
      itemsCount: items.reduce((sum, i) => sum + i.qty, 0),
      lastItemAt: lastItemByTab.get(t.id) || null,
      hasOrdered: items.length > 0,
    };
  });
}
async function tabView(db, tab) { return (await tabViews(db, [tab]))[0]; }
async function recalcTabTotal(db, tabId) {
  const row = await one(db, 'SELECT COALESCE(SUM(line_total_cents), 0) AS total FROM tab_items WHERE tab_id = ?', tabId);
  await run(db, 'UPDATE tabs SET total_cents = ? WHERE id = ?', row.total, tabId);
  return row.total;
}
/* Fecha o ciclo mesa/comanda: abrir comanda marca a mesa ocupada;
   encerrar a última comanda aberta libera a mesa (o dono pode remarcar
   ocupada no botão alternável quando quiser). */
async function syncTableOccupied(db, tableId) {
  if (!tableId) return;
  const open = await one(db, "SELECT COUNT(*) AS n FROM tabs WHERE table_id = ? AND status = 'aberta'", tableId);
  await run(db, 'UPDATE dining_tables SET occupied = ? WHERE id = ?', open.n > 0 ? 1 : 0, tableId);
}
async function salonView(db, store, tz) {
  const today = dayKey(nowIso(), tz);
  const [tableRows, openRows, historyRows] = await readMany(db, [
    ['SELECT * FROM dining_tables WHERE establishment_id = ? ORDER BY sort, id', store.id],
    ["SELECT * FROM tabs WHERE establishment_id = ? AND status = 'aberta' ORDER BY opened_at, id", store.id],
    [`SELECT * FROM tabs WHERE establishment_id = ? AND status != 'aberta' AND date(closed_at, '-3 hours') = ?
      ORDER BY closed_at DESC, id DESC LIMIT 100`, store.id, today],
  ]);
  const [openTabs, historyToday] = await Promise.all([tabViews(db, openRows), tabViews(db, historyRows)]);
  // Tempos da mesa: desde quando está no local (comanda aberta mais antiga),
  // último pedido lançado e se já pediu alguma coisa.
  const tables = tableRows.map((r) => {
    const tabsHere = openTabs.filter((t) => t.tableId === r.id);
    const openedAt = tabsHere.length ? tabsHere.map((t) => t.openedAt).sort()[0] : null;
    const itemTimes = tabsHere.map((t) => t.lastItemAt).filter(Boolean).sort();
    return {
      id: r.id, name: r.name, seats: r.seats,
      occupied: !!r.occupied || tabsHere.length > 0,
      manualOccupied: !!r.occupied, hasOpenTab: tabsHere.length > 0,
      openTabs: tabsHere.length,
      openTotalCents: tabsHere.reduce((sum, t) => sum + t.totalCents, 0),
      oldestOpenedAt: openedAt, openedAt,
      lastOrderAt: itemTimes.length ? itemTimes[itemTimes.length - 1] : null,
      hasOrdered: tabsHere.some((t) => t.hasOrdered),
    };
  });
  return { tables, openTabs, historyToday };
}
function defaultTableStatements(storeId) {
  return Array.from({ length: 8 }, (_, i) => [
    'INSERT OR IGNORE INTO dining_tables (establishment_id, name, seats, sort, created_at) VALUES (?, ?, 0, ?, ?)',
    storeId, `Mesa ${i + 1}`, i + 1, nowIso(),
  ]);
}

/**
 * Preço SEMPRE recalculado no servidor a partir dos ids/quantidades:
 * qualquer preço vindo do navegador é ignorado. Usado pelo pedido do
 * cliente e pelo lançamento manual do dono.
 */
async function priceOrderLines(db, store, itemsIn) {
  const productIds = [...new Set(itemsIn.map((it) => Number(it.productId)).filter((n) => Number.isInteger(n) && n > 0))];
  const temMonte = itemsIn.some((it) => String(it.productId) === 'monte');
  if (!productIds.length && !temMonte) return { error: fail(400, 'Um dos produtos não está disponível nesta loja.', 'product_unavailable') };
  const marks = productIds.map(() => '?').join(',');
  const productRows = productIds.length
    ? await all(db, `SELECT * FROM products WHERE establishment_id = ? AND id IN (${marks})`, store.id, ...productIds) : [];
  const addonRows = productIds.length
    ? await all(db, `SELECT * FROM addons WHERE product_id IN (${marks})`, ...productIds) : [];
  const productById = new Map(productRows.map((p) => [p.id, p]));
  const addonById = new Map(addonRows.map((a) => [a.id, a]));
  const lines = [];
  let subtotal = 0;
  let builderCache;
  for (const it of itemsIn) {
    /* Montador automatico: preco base e adicionais (reais da loja ou
       coberturas incluidas sem preco) recalculados/validados aqui. */
    const produtoExistente = productById.get(Number(it.productId));
    if (String(it.productId) === 'monte'
      || (produtoExistente && /monte|montar|montagem|do seu jeito/.test(plainKey(produtoExistente.name)))) {
      if (builderCache === undefined) builderCache = await builderForStore(db, store);
      const builder = builderCache;
      if (!builder || (builder.existingId && builder.existingId !== Number(it.productId))) {
        return { error: fail(400, 'Um dos produtos não está disponível nesta loja.', 'product_unavailable') };
      }
      const qty = intIn(it.qty, 1, 50, 1);
      const byId = new Map(builder.addons.map((a) => [String(a.id), a]));
      const addons = [];
      let addonsTotal = 0;
      for (const ad of Array.isArray(it.addons) ? it.addons : []) {
        const addon = byId.get(String(ad.addonId));
        if (!addon) return { error: fail(400, 'Adicional inválido para este produto.', 'addon_invalid') };
        if (Number(ad.qty) > addon.maxQty) return { error: fail(400, `Quantidade do adicional "${addon.name}" acima do máximo (${addon.maxQty}).`, 'addon_qty') };
        const aq = intIn(ad.qty, 1, addon.maxQty, 1);
        addons.push({ name: addon.name, priceCents: addon.priceCents, qty: aq });
        addonsTotal += addon.priceCents * aq;
      }
      const removidos = parseBaseIngredients(it.removedIngredients)
        .filter((nome) => builder.baseIngredients.some((b) => b.toLowerCase() === nome.toLowerCase()))
        .map((nome) => builder.baseIngredients.find((b) => b.toLowerCase() === nome.toLowerCase()));
      const lineTotal = (builder.priceCents + addonsTotal) * qty;
      subtotal += lineTotal;
      lines.push({
        product: {
          id: builder.existingId || null,
          name: produtoExistente ? produtoExistente.name : builder.name,
          price_cents: builder.priceCents,
        },
        qty, addons, lineTotal, note: str(it.note, 200), removedIngredients: removidos,
      });
      continue;
    }
    const product = productById.get(Number(it.productId));
    if (!product || !product.available) return { error: fail(400, 'Um dos produtos não está disponível nesta loja.', 'product_unavailable') };
    const qty = intIn(it.qty, 1, 50, 1);
    const addons = [];
    let addonsTotal = 0;
    for (const ad of Array.isArray(it.addons) ? it.addons : []) {
      const addon = addonById.get(Number(ad.addonId));
      if (!addon || addon.product_id !== product.id) return { error: fail(400, 'Adicional inválido para este produto.', 'addon_invalid') };
      const aq = intIn(ad.qty, 1, addon.max_qty, 1);
      if (Number(ad.qty) > addon.max_qty) return { error: fail(400, `Quantidade do adicional "${addon.name}" acima do máximo (${addon.max_qty}).`, 'addon_qty') };
      addons.push({ name: addon.name, priceCents: addon.price_cents, qty: aq });
      addonsTotal += addon.price_cents * aq;
    }
    const lineTotal = (product.price_cents + addonsTotal) * qty;
    subtotal += lineTotal;
    /* Remocoes validadas contra os ingredientes base do produto:
       o cliente so exclui o que realmente vem no produto. */
    const baseDoProduto = baseIngredientsOf(product);
    const removidos = parseBaseIngredients(it.removedIngredients)
      .filter((nome) => baseDoProduto.some((b) => b.toLowerCase() === nome.toLowerCase()))
      .map((nome) => baseDoProduto.find((b) => b.toLowerCase() === nome.toLowerCase()));
    lines.push({ product, qty, addons, lineTotal, note: str(it.note, 200), removedIngredients: removidos });
  }
  return { lines, subtotal };
}

function deliveryFeeFor(store, fulfillment, subtotal) {
  if (fulfillment === 'retirada') return 0;
  return store.free_above_cents > 0 && subtotal >= store.free_above_cents ? 0 : store.delivery_fee_cents;
}

/** Insere pedido + itens + adicionais já precificados; devolve a linha. */
async function insertOrder(db, store, fields) {
  let trackingCode = auth.randomTrackingCode();
  while (await one(db, 'SELECT id FROM orders WHERE tracking_code = ?', trackingCode)) trackingCode = auth.randomTrackingCode();
  const info = await run(db, `INSERT INTO orders (establishment_id, tracking_code, customer_name, customer_whatsapp, fulfillment, address, payment_method, payment_status, status, subtotal_cents, delivery_fee_cents, service_fee_cents, source, channel, total_cents, note, created_at, client_key)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'novo', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    store.id, trackingCode, fields.customerName, fields.customerWhatsapp, fields.fulfillment,
    fields.address || '', fields.paymentMethod, fields.paymentStatus,
    fields.subtotal, fields.deliveryFee, fields.serviceFee, fields.source, fields.channel,
    fields.subtotal + fields.deliveryFee + fields.serviceFee, fields.note || '', nowIso(), fields.clientKey || '');
  const orderId = lastId(info);
  const itemResults = await batch(db, fields.lines.map((line) => [
    'INSERT INTO order_items (order_id, product_id, product_name, unit_price_cents, qty, line_total_cents, note, removed_ingredients) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    orderId, line.product.id, line.product.name, line.product.price_cents, line.qty, line.lineTotal, line.note,
    JSON.stringify(line.removedIngredients || []),
  ]));
  const addonStmts = [];
  fields.lines.forEach((line, i) => {
    const itemId = lastId(itemResults[i]);
    for (const a of line.addons) {
      addonStmts.push(['INSERT INTO order_item_addons (order_item_id, addon_name, price_cents, qty) VALUES (?, ?, ?, ?)', itemId, a.name, a.priceCents, a.qty]);
    }
  });
  await batch(db, addonStmts);
  return one(db, 'SELECT * FROM orders WHERE id = ?', orderId);
}

/* --- financeiro mensal --- */
function validMonth(value) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(value || '')) ? String(value) : null;
}
function currentMonthKey(tz) { return dayKey(nowIso(), tz).slice(0, 7); }
/** Intervalo UTC do mês no fuso da loja (America/Sao_Paulo = UTC-3 fixo). */
function monthUtcRange(month) {
  const [y, m] = month.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1, 3, 0, 0));
  const end = new Date(Date.UTC(y, m, 1, 3, 0, 0));
  return [start.toISOString(), end.toISOString()];
}

/**
 * Resumo financeiro de um mês: pedidos (sem cancelados, pela data do
 * pedido), comandas fechadas (pela data do fechamento) e lançamentos
 * manuais. A taxa de serviço já está dentro do total do pedido — entra
 * no faturamento uma vez só e aparece separada em serviceFeesCents.
 */
async function financeSummary(db, storeId, month) {
  const [start, end] = monthUtcRange(month);
  const lidos = await readMany(db, [
    [`
    SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS revenue,
           COALESCE(SUM(service_fee_cents), 0) AS service_fees,
           COALESCE(SUM(delivery_fee_cents), 0) AS delivery_fees
    FROM orders WHERE establishment_id = ? AND status != 'cancelado' AND created_at >= ? AND created_at < ?`,
    storeId, start, end],
    [`
    SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS revenue
    FROM tabs WHERE establishment_id = ? AND status = 'fechada' AND closed_at >= ? AND closed_at < ?`,
    storeId, start, end],
    [`
    SELECT kind, category, COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS total
    FROM finance_entries WHERE establishment_id = ? AND entry_date LIKE ?
    GROUP BY kind, category`, storeId, `${month}-%`],
    [`
    SELECT name, SUM(qty) AS qty, SUM(total_cents) AS total_cents FROM (
      SELECT i.product_name AS name, i.qty AS qty, i.line_total_cents AS total_cents
      FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE o.establishment_id = ? AND o.status != 'cancelado' AND o.created_at >= ? AND o.created_at < ?
      UNION ALL
      SELECT ti.product_name AS name, ti.qty AS qty, ti.line_total_cents AS total_cents
      FROM tab_items ti JOIN tabs t ON t.id = ti.tab_id
      WHERE t.establishment_id = ? AND t.status = 'fechada' AND t.closed_at >= ? AND t.closed_at < ?
    ) GROUP BY name ORDER BY qty DESC, total_cents DESC LIMIT 5`,
    storeId, start, end, storeId, start, end],
  ]);
  const orders = lidos[0][0];
  const tabs = lidos[1][0];
  const entries = lidos[2];
  const topRows = lidos[3];
  let manualIncomeCents = 0;
  let expensesCents = 0;
  const expensesByCategory = [];
  for (const row of entries) {
    if (row.kind === 'receita') manualIncomeCents += row.total;
    else {
      expensesCents += row.total;
      expensesByCategory.push({ category: row.category, totalCents: row.total, count: row.n });
    }
  }
  expensesByCategory.sort((a, b) => b.totalCents - a.totalCents);
  const ordersRevenueCents = orders.revenue;
  const tabsRevenueCents = tabs.revenue;
  const revenueCents = ordersRevenueCents + tabsRevenueCents + manualIncomeCents;
  const salesCount = orders.n + tabs.n;
  return {
    month,
    ordersRevenueCents, tabsRevenueCents, manualIncomeCents, revenueCents,
    serviceFeesCents: orders.service_fees, deliveryFeesCents: orders.delivery_fees,
    expensesCents, expensesByCategory,
    resultCents: revenueCents - expensesCents,
    ordersCount: orders.n, tabsCount: tabs.n, salesCount,
    avgTicketCents: salesCount ? Math.round((ordersRevenueCents + tabsRevenueCents) / salesCount) : 0,
    topProducts: topRows.map((t) => ({ name: t.name, qty: t.qty, totalCents: t.total_cents })),
  };
}

function financeEntryView(r) {
  return {
    id: r.id, establishmentId: r.establishment_id, kind: r.kind, category: r.category,
    description: r.description, amountCents: r.amount_cents, entryDate: r.entry_date,
    source: r.source, shoppingItemId: r.shopping_item_id, createdAt: r.created_at,
  };
}
function validEntryDate(value) {
  const v = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : null;
}

async function requireOwner(env, db, request, storeId) {
  /* sessão e loja na mesma ida ao banco; storeId vazio = loja da sessão */
  const token = requestToken(request);
  const { session, store } = token ? await auth.getSessionAndStore(db, token) : {};
  if (!session) return { error: fail(401, 'Sessão expirada ou ausente. Faça login no painel.', 'unauthorized') };
  if (storeId !== null && Number(session.establishment_id) !== Number(storeId)) {
    return { error: fail(403, 'Esta sessão não tem acesso a esta loja.', 'forbidden_tenant') };
  }
  if (!store) return { error: fail(404, 'Loja não encontrada.', 'not_found') };
  if (store.suspended) return { error: storeSuspended() };
  return { session, store };
}

/* --- personalização / configurações do dono ---
   PUT /api/owner/store/settings (e /api/owner/:id/store/settings):
   aceita qualquer subconjunto de {theme, productLayout, logoUploadId,
   coverUploadId, tagline, openingHours, heroCall, isOpen,
   whatsappAiEnabled, dashboardTheme, dashboardAccent}. Logo e capa
   precisam ser uploads da própria
   loja. whatsappAiEnabled é só a preferência do dono: a IA do WhatsApp
   ainda NÃO responde — depende da API oficial do WhatsApp Business
   (ver src/whatsapp.js); o toggle passa a valer quando conectar. */
async function updateStoreSettings(db, store, body) {
  const sets = [];
  const params = [];
  if (body.theme !== undefined) {
    if (!STORE_THEMES.includes(body.theme)) return { error: fail(400, 'Tema inválido. Escolha uma das paletas disponíveis.', 'theme_invalid') };
    sets.push('theme = ?'); params.push(body.theme);
  }
  if (body.productLayout !== undefined) {
    if (!PRODUCT_LAYOUTS.includes(body.productLayout)) return { error: fail(400, 'Layout inválido. Escolha lista ou grade.', 'layout_invalid') };
    sets.push('product_layout = ?'); params.push(body.productLayout);
  }
  if (body.logoUploadId !== undefined) {
    if (body.logoUploadId === null) {
      sets.push('logo_upload_id = NULL');
    } else {
      const logoId = Number(body.logoUploadId);
      if (!Number.isInteger(logoId) || logoId <= 0) return { error: fail(400, 'Logo inválida. Envie a foto pelo painel antes de salvar.', 'logo_invalid') };
      const row = await one(db, 'SELECT id FROM uploads WHERE id = ? AND establishment_id = ?', logoId, store.id);
      if (!row) return { error: fail(403, 'Esta foto não pertence à sua loja.', 'logo_forbidden') };
      sets.push('logo_upload_id = ?'); params.push(logoId);
    }
  }
  if (body.coverUploadId !== undefined) {
    if (body.coverUploadId === null) {
      sets.push('cover_upload_id = NULL');
    } else {
      const coverId = Number(body.coverUploadId);
      if (!Number.isInteger(coverId) || coverId <= 0) return { error: fail(400, 'Capa inválida. Envie a foto pelo painel antes de salvar.', 'cover_invalid') };
      const row = await one(db, 'SELECT id FROM uploads WHERE id = ? AND establishment_id = ?', coverId, store.id);
      if (!row) return { error: fail(403, 'Esta foto não pertence à sua loja.', 'cover_forbidden') };
      sets.push('cover_upload_id = ?'); params.push(coverId);
    }
  }
  if (body.tagline !== undefined) {
    sets.push('tagline = ?'); params.push(str(body.tagline, 120));
  }
  if (body.openingHours !== undefined) {
    sets.push('opening_hours = ?'); params.push(str(body.openingHours, 120));
  }
  if (body.heroCall !== undefined) {
    sets.push('hero_call = ?'); params.push(str(body.heroCall, 60));
  }
  if (body.isOpen !== undefined) {
    if (typeof body.isOpen !== 'boolean') return { error: fail(400, 'Informe se a loja está aberta (true) ou fechada (false).', 'is_open_invalid') };
    sets.push('is_open = ?'); params.push(body.isOpen ? 1 : 0);
  }
  if (body.whatsappAiEnabled !== undefined) {
    if (typeof body.whatsappAiEnabled !== 'boolean') return { error: fail(400, 'Informe true ou false para a IA do WhatsApp.', 'whatsapp_ai_invalid') };
    sets.push('whatsapp_ai_enabled = ?'); params.push(body.whatsappAiEnabled ? 1 : 0);
  }
  if (body.dashboardTheme !== undefined) {
    if (!DASHBOARD_THEMES.includes(body.dashboardTheme)) return { error: fail(400, 'Tema da dashboard inválido. Escolha escuro ou claro.', 'dashboard_theme_invalid') };
    sets.push('dashboard_theme = ?'); params.push(body.dashboardTheme);
  }
  if (body.dashboardAccent !== undefined) {
    const accent = normalizeDashboardAccent(body.dashboardAccent);
    if (!accent) return { error: fail(400, 'Cor de destaque inválida. Use uma cor no formato #rrggbb.', 'dashboard_accent_invalid') };
    sets.push('dashboard_accent = ?'); params.push(accent);
  }
  if (!sets.length) return { error: fail(400, 'Nenhuma configuração enviada.', 'settings_empty') };
  await run(db, `UPDATE establishments SET ${sets.join(', ')} WHERE id = ?`, ...params, store.id);
  await auth.audit(db, store.id, 'store_settings_updated', sets.map((s) => s.split(' ')[0]).join(','));
  return { store: await getStoreById(db, store.id) };
}

/* --- importação de cardápio (foto OCR / texto colado, automática) ---
   POST /api/owner/menu/import (e /api/owner/:id/menu/import).
   O painel sobe sozinho o que foi lido, sem conferência obrigatória:
   - item (produto ou adicional) SEM preço legível (priceCents null ou
     ausente) NÃO sobe com preço inventado: fica fora e volta listado em
     skippedNoPrice para o dono completar depois (aba Produtos ou nova
     importação). Preço presente mas inválido (negativo, quebrado) recusa
     a importação inteira sem criar nada, como antes.
   - reimportar NÃO duplica silenciosamente: categoria já existente (mesmo
     nome, ignorando maiúsculas/acentos) é reaproveitada e produto com o
     mesmo nome na mesma categoria (já no banco ou repetido no próprio
     envio) é pulado e listado em skippedDuplicates. Para atualizar preço
     de item existente, o dono edita na aba Produtos.
   - PROTEÇÃO ANTI-BUGADO (leitura de foto errada, ex.: OCR de pizzaria em
     duas colunas gerando "Presunto R$ 500,00"): preço acima de R$ 300,00
     (30000 centavos) e nome com lixo evidente (R$/RS + dígitos, preço
     embutido tipo 22.80, excesso de símbolos) NÃO sobem automático —
     ficam fora e voltam listados em skippedSuspect com o motivo, para o
     dono confirmar/cadastrar na aba Produtos. Descrição com R$/outro
     preço é limpa cortando a partir do preço; se sobrar lixo, vai vazia.
     Vale para produto e adicional, venha da visão, do OCR ou do texto.
   As gravações vão em batches D1 (categorias, produtos, adicionais). */
function importNameKey(name) {
  return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

/* Teto do preço que sobe sozinho na importação. Acima disso é quase
   sempre leitura errada (coluna misturada, dígito a mais): não sobe,
   vai para skippedSuspect. O dono cadastra na aba Produtos se for real. */
const SUSPECT_PRICE_CENTS = 30000;

/* Nome com lixo evidente de leitura? Devolve o motivo ou null.
   Não barra nome legítimo com número ("Pizza 35cm", "Coca 1,5L",
   "Combo 2"): só preço embutido (22.80 / 22,80), R$/RS com dígito,
   excesso de símbolos ou nome quase sem letras. */
function suspectNameReason(name) {
  const s = String(name || '');
  if (/R\s*\$\s*\d/i.test(s) || /\bRS\s*\d/i.test(s)) return 'nome com preço na leitura (lixo) — confirmar';
  if (/\b\d{1,4}[.,]\d{2}\b/.test(s)) return 'nome com preço embutido na leitura (lixo) — confirmar';
  const letters = (s.match(/\p{L}/gu) || []).length;
  if (letters < 2) return 'nome ilegível na leitura (lixo) — confirmar';
  const symbols = s.replace(/[\p{L}\p{N}\s\-'&()./]/gu, '').length;
  if (symbols >= 3 || (symbols >= 2 && symbols / Math.max(1, s.length) > 0.25)) {
    return 'nome com símbolos demais na leitura (lixo) — confirmar';
  }
  return null;
}

/* Descrição limpa: corta a partir do primeiro R$/preço que vazou da
   coluna vizinha e tira o lixo do final. Se o que sobrar ainda for lixo
   (símbolos demais, quase sem letras), descrição vazia — nunca sobe
   descrição com preço dentro. */
function cleanImportDescription(value) {
  let s = str(value, 300);
  const cut = /(R\s*\$|\bRS\s*\d|\b\d{1,4}[.,]\d{2}\b)/i.exec(s);
  if (cut) s = s.slice(0, cut.index);
  s = s.replace(/\s+/g, ' ').replace(/^[\s\-–—:;,.|/\\]+/, '').replace(/[\s\-–—:;,.|/\\]+$/, '').trim();
  if (!s) return '';
  const letters = (s.match(/\p{L}/gu) || []).length;
  const symbols = s.replace(/[\p{L}\p{N}\s\-'&().,/]/gu, '').length;
  if (letters < 3 || symbols >= 3 || (symbols >= 2 && symbols / s.length > 0.25)) return '';
  return s;
}

/* Qualidade mínima para publicar AUTOMÁTICO (mesmos limiares do painel,
   public/painel/menu-parser.js): leitura de foto cheia de lixo não sobe
   sozinha nem se o painel for contornado. Só vale quando o painel manda
   autoPublish:true; na revisão manual o dono viu/editou e decide. */
function brokenImportName(name, isCategory = false) {
  const s = String(name || '').trim();
  if (!s) return true;
  if (suspectNameReason(s)) return true;
  const key = importNameKey(s);
  const words = key.split(' ');
  if (!isCategory) {
    if (['doces', 'tradicionais', 'especiais', 'bebidas', 'lanches', 'pizzas',
      'cardapio', 'menu', 'adicionais', 'porcoes', 'sobremesas'].includes(key)) return true;
    if (words.length >= 3 && ['tradicionais', 'especiais', 'doces', 'bebidas'].includes(words[words.length - 1])) return true;
    if (s.includes(',') && words.length >= 4) return true;
  }
  const shortTokens = words.filter((w) => w.replace(/[^\p{L}\p{N}]/gu, '').length <= 2).length;
  if (words.length >= 3 && shortTokens >= 3) return true;
  if (/^[^\p{L}\p{N}]/u.test(s)) return true;
  return false;
}

function assessImportQuality(categoriesIn) {
  let total = 0, valid = 0, noPrice = 0, suspect = 0, broken = 0, genericCat = 0;
  for (const catIn of categoriesIn || []) {
    const catName = str(catIn && catIn.name, 60);
    const catBroken = brokenImportName(catName, true);
    const catGeneric = ['cardapio', 'menu', 'geral', 'produtos', 'itens'].includes(importNameKey(catName));
    for (const prodIn of (Array.isArray(catIn && catIn.products) ? catIn.products : [])) {
      total++;
      if (catGeneric) genericCat++;
      const nameBroken = catBroken || brokenImportName(str(prodIn && prodIn.name, 80));
      if (nameBroken) broken++;
      const price = prodIn ? prodIn.priceCents : null;
      if (price === null || price === undefined) { noPrice++; continue; }
      if (!Number.isInteger(price) || price < 0 || price > SUSPECT_PRICE_CENTS || nameBroken) { suspect++; continue; }
      valid++;
    }
  }
  const bad = total - valid;
  const badRatio = total ? bad / total : 1;
  const brokenRatio = total ? broken / total : 1;
  const genericRatio = total ? genericCat / total : 0;
  const reasons = [];
  if (valid < 3) reasons.push(`só ${valid} produto(s) válido(s) com preço (mínimo 3)`);
  if (total && badRatio > 0.4) reasons.push(`${Math.round(badRatio * 100)}% dos itens sem preço ou barrados (limite 40%)`);
  if (total && brokenRatio > 0.25) reasons.push(`${Math.round(brokenRatio * 100)}% dos nomes quebrados/ilegíveis (limite 25%)`);
  if (genericRatio >= 0.5 && badRatio > 0.25) reasons.push('quase tudo caiu numa categoria genérica, sinal de colunas misturadas');
  return { ok: reasons.length === 0, total, valid, noPrice, suspect, broken, bad, badRatio, brokenRatio, genericRatio, reasons };
}

function validateMenuImport(body) {
  const bad = (msg) => ({ error: fail(400, msg, 'menu_import_invalid') });
  const categoriesIn = body ? body.categories : null;
  if (!Array.isArray(categoriesIn) || !categoriesIn.length) return bad('Envie pelo menos uma categoria para importar.');
  if (categoriesIn.length > 50) return bad('Importação grande demais: no máximo 50 categorias por vez.');
  const priceOk = (v) => Number.isInteger(v) && v >= 0;
  const priceMissing = (v) => v === null || v === undefined;
  const suspectPrice = (v) => Number.isInteger(v) && v > SUSPECT_PRICE_CENTS;
  const suspectPriceReason = 'preço suspeito acima de R$ 300,00 — confirmar';
  let totalProducts = 0;
  let seenProducts = 0;
  const categories = [];
  const skippedNoPrice = [];
  const skippedSuspect = [];
  for (const catIn of categoriesIn) {
    const catName = str(catIn && catIn.name, 60);
    if (!catName) return bad('Toda categoria precisa de nome.');
    const productsIn = Array.isArray(catIn.products) ? catIn.products : null;
    if (!productsIn) return bad(`A categoria "${catName}" precisa da lista de produtos.`);
    if (productsIn.length > 200) return bad(`A categoria "${catName}" tem produtos demais (máx. 200).`);
    const catSuspect = suspectNameReason(catName);
    const products = [];
    for (const prodIn of productsIn) {
      const name = str(prodIn && prodIn.name, 80);
      if (!name) return bad(`Produto sem nome na categoria "${catName}". Confira antes de publicar.`);
      seenProducts++;
      const nameSuspect = catSuspect
        ? 'categoria com lixo na leitura — confirmar'
        : (suspectNameReason(name)
          || (brokenImportName(name) ? 'nome quebrado na leitura (lixo) — confirmar' : null));
      if (nameSuspect) {
        skippedSuspect.push({
          category: catName, name, kind: 'produto',
          priceCents: Number.isInteger(prodIn.priceCents) ? prodIn.priceCents : null,
          reason: nameSuspect,
        });
        continue;
      }
      if (priceMissing(prodIn.priceCents)) {
        skippedNoPrice.push({ category: catName, name, kind: 'produto' });
        continue;
      }
      if (!priceOk(prodIn.priceCents)) return bad(`Preço inválido para "${name}". Confira o valor antes de publicar.`);
      if (suspectPrice(prodIn.priceCents)) {
        skippedSuspect.push({
          category: catName, name, kind: 'produto',
          priceCents: prodIn.priceCents, reason: suspectPriceReason,
        });
        continue;
      }
      const addonsIn = prodIn.addons === undefined ? [] : prodIn.addons;
      if (!Array.isArray(addonsIn) || addonsIn.length > 30) return bad(`Adicionais inválidos em "${name}" (máx. 30).`);
      const addons = [];
      const seenAddons = new Set();
      for (const addonIn of addonsIn) {
        const addonName = str(addonIn && addonIn.name, 60);
        if (!addonName) return bad(`Adicional sem nome em "${name}".`);
        const addonNameSuspect = suspectNameReason(addonName);
        if (addonNameSuspect) {
          skippedSuspect.push({
            category: catName, name: addonName, kind: 'adicional', product: name,
            priceCents: Number.isInteger(addonIn.priceCents) ? addonIn.priceCents : null,
            reason: addonNameSuspect,
          });
          continue;
        }
        if (priceMissing(addonIn.priceCents)) {
          skippedNoPrice.push({ category: catName, name: addonName, kind: 'adicional', product: name });
          continue;
        }
        if (!priceOk(addonIn.priceCents)) return bad(`Preço inválido do adicional "${addonName}" em "${name}".`);
        if (suspectPrice(addonIn.priceCents)) {
          skippedSuspect.push({
            category: catName, name: addonName, kind: 'adicional', product: name,
            priceCents: addonIn.priceCents, reason: suspectPriceReason,
          });
          continue;
        }
        const maxQty = addonIn.maxQty === undefined ? 1 : addonIn.maxQty;
        if (!Number.isInteger(maxQty) || maxQty < 1 || maxQty > 20) return bad(`Quantidade máxima inválida do adicional "${addonName}".`);
        const addonKey = importNameKey(addonName);
        if (seenAddons.has(addonKey)) continue;
        seenAddons.add(addonKey);
        addons.push({ name: addonName, priceCents: addonIn.priceCents, maxQty });
      }
      products.push({ name, priceCents: prodIn.priceCents, description: cleanImportDescription(prodIn.description), addons });
      totalProducts++;
    }
    if (products.length) categories.push({ name: catName, products });
  }
  if (totalProducts > 500) return bad('Importação grande demais: no máximo 500 produtos por vez.');
  if (!seenProducts) return bad('Nenhum produto para importar. Confira o cardápio lido antes de publicar.');
  return { categories, skippedNoPrice, skippedSuspect };
}

async function importMenu(db, store, categories, skippedNoPrice = [], skippedSuspect = []) {
  /* Estado atual da loja para deduplicar: categoria pelo nome normalizado
     e produtos já existentes dentro de cada categoria. */
  const existingRows = await all(db, `
    SELECT c.id AS cid, c.name AS cname, p.id AS pid, p.name AS pname, a.name AS aname
    FROM categories c
    LEFT JOIN products p ON p.category_id = c.id
    LEFT JOIN addons a ON a.product_id = p.id
    WHERE c.establishment_id = ?`, store.id);
  const byCategory = new Map();
  for (const row of existingRows) {
    const key = importNameKey(row.cname);
    if (!byCategory.has(key)) byCategory.set(key, { id: row.cid, products: new Map() });
    if (row.pname) {
      const entry = byCategory.get(key);
      const prodKey = importNameKey(row.pname);
      if (!entry.products.has(prodKey)) entry.products.set(prodKey, { id: row.pid, addonKeys: new Set() });
      if (row.aname) entry.products.get(prodKey).addonKeys.add(importNameKey(row.aname));
    }
  }
  const baseSort = byCategory.size;
  const skippedDuplicates = [];
  const newCategories = [];
  const productRows = [];
  /* Adicionais faltantes de produto já existente: se uma importação
     anterior gravou o produto mas falhou nos adicionais (ex.: batch
     grande recusado pelo D1), reimportar a mesma foto completa o que
     falta em vez de só pular o duplicado para sempre. */
  const missingAddonStmts = [];
  let reusedCategories = 0;
  for (const cat of categories) {
    const catKey = importNameKey(cat.name);
    let entry = byCategory.get(catKey);
    if (!entry) {
      entry = { id: null, products: new Map(), planIndex: newCategories.length };
      byCategory.set(catKey, entry);
      newCategories.push(cat);
    } else if (entry.id !== null && !entry.countedReuse) {
      entry.countedReuse = true;
      reusedCategories++;
    }
    for (const p of cat.products) {
      const prodKey = importNameKey(p.name);
      const existing = entry.products.get(prodKey);
      if (existing) {
        skippedDuplicates.push({ category: cat.name, name: p.name, kind: 'produto' });
        if (existing.id) {
          for (const a of p.addons || []) {
            const addonKey = importNameKey(a.name);
            if (existing.addonKeys.has(addonKey)) continue;
            existing.addonKeys.add(addonKey);
            missingAddonStmts.push(['INSERT INTO addons (product_id, name, price_cents, max_qty) VALUES (?, ?, ?, ?)',
              existing.id, a.name, a.priceCents, a.maxQty]);
          }
        }
        continue;
      }
      entry.products.set(prodKey, { id: null, addonKeys: new Set((p.addons || []).map((a) => importNameKey(a.name))) });
      productRows.push({ categoryEntry: entry, ...p });
    }
  }
  /* Categoria nova que só tinha duplicados não é criada. */
  const categoriesToCreate = newCategories.filter((cat) => productRows.some(
    (p) => p.categoryEntry.planIndex === newCategories.indexOf(cat)));
  const catResults = await batch(db, categoriesToCreate.map((cat, i) => [
    'INSERT INTO categories (establishment_id, name, sort) VALUES (?, ?, ?)', store.id, cat.name, baseSort + i,
  ]));
  categoriesToCreate.forEach((cat, i) => {
    byCategory.get(importNameKey(cat.name)).id = lastId(catResults[i]);
  });
  const prodResults = await batch(db, productRows.map((p) => [
    'INSERT INTO products (establishment_id, category_id, name, description, price_cents, image, model_kind, available, base_ingredients) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)',
    store.id, p.categoryEntry.id, p.name, p.description, p.priceCents, '', 'plate',
    JSON.stringify(baseIngredientsOf({ description: p.description })),
  ]));
  const addonStmts = [];
  productRows.forEach((p, i) => {
    const productId = lastId(prodResults[i]);
    for (const a of p.addons) {
      addonStmts.push(['INSERT INTO addons (product_id, name, price_cents, max_qty) VALUES (?, ?, ?, ?)', productId, a.name, a.priceCents, a.maxQty]);
    }
  });
  await batch(db, [...addonStmts, ...missingAddonStmts]);
  const counts = {
    categories: categoriesToCreate.length, products: productRows.length,
    addons: addonStmts.length + missingAddonStmts.length,
  };
  await auth.audit(db, store.id, 'menu_imported',
    `${counts.categories} categorias, ${counts.products} produtos, ${counts.addons} adicionais`
    + (skippedNoPrice.length ? `, ${skippedNoPrice.length} sem preço fora` : '')
    + (skippedSuspect.length
      ? `, ${skippedSuspect.length} suspeitos fora (${skippedSuspect.map((i) => i.name).join('; ').slice(0, 400)})`
      : '')
    + (skippedDuplicates.length ? `, ${skippedDuplicates.length} duplicados pulados` : ''));
  return { ...counts, reusedCategories, skippedNoPrice, skippedSuspect, skippedDuplicates };
}

/* --- leitura avançada da foto (Workers AI visão) ---
   POST /api/owner/menu/import-photo (e /api/owner/:id/menu/import-photo),
   mesma autenticação de dono do menu/import. Recebe { imageDataUrl } e
   devolve só a leitura estruturada { categories, model, source:'vision' }
   — NÃO importa direto: o painel importa pelo fluxo existente, respeitando
   a revisão opcional e as proteções anti-bugado do servidor.
   Sem binding AI ou com limite diário estourado, responde 503 com código
   honesto e o painel cai para a leitura simples (OCR no navegador).
   Licença Meta: o modelo exige aceite único por conta (requisição inicial
   com prompt "agree"). A dona da plataforma autorizou explicitamente esse
   aceite em 2026-12-22 ("Sim, aceita a licença e liga a leitura
   avançada"), então, se a leitura falhar por licença pendente, o sistema
   envia o "agree" UMA vez e repete a leitura na mesma requisição.
   Nenhuma outra licença/termo é aceita aqui, nada de cartão/plano pago. */
const MAX_VISION_IMAGE_CHARS = 3_000_000; // ~3 MB de base64 (foto já reduzida no painel)

/* Evita reenviar o "agree" a cada requisição no mesmo isolate; entre
   isolates o reenvio é idempotente e barato (só acontece se a leitura
   voltar a falhar por licença). */
let visionLicenseAgreeSent = false;

function visionUpstreamDetail(err) {
  /* Mensagem E código: o Workers AI pode devolver código numérico (ex.:
     5016 = licença) com mensagem genérica — olhar só a mensagem fazia a
     detecção de licença não casar e o "agree" nunca ser enviado. */
  const parts = [err && err.code, err && err.message, err && err.name]
    .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
    .map((v) => String(v));
  const raw = parts.length ? [...new Set(parts)].join(' | ') : String(err || 'erro desconhecido');
  return raw.replace(/\s+/g, ' ').slice(0, 300);
}

function isVisionLicenseError(err) {
  const detail = visionUpstreamDetail(err).toLowerCase();
  return /5016|model agreement|agreement|license|licence|agree|meta.*terms|terms.*meta/.test(detail);
}

function visionErrorResponse(err, attempts) {
  const detail = visionUpstreamDetail(err);
  const lower = detail.toLowerCase();
  let code = 'vision_unavailable';
  let message = 'A leitura avançada está indisponível agora. Usando a leitura simples por enquanto.';
  if (isVisionLicenseError(err)) {
    code = 'vision_license_needed';
    message = 'A leitura avançada ainda precisa do aceite único da licença do modelo na conta Cloudflare. Usando a leitura simples por enquanto.';
  } else if (/429|rate.?limit|quota|neuron|usage limit|daily limit|too many requests|capacity|4006|3036/.test(lower)) {
    code = 'vision_limit';
    message = 'A leitura avançada atingiu o limite gratuito de hoje. Usando a leitura simples por enquanto.';
  }
  console.error(`vision: leitura avançada falhou (${code}): ${detail}`);
  return json(503, {
    ok: false, error: message, code,
    upstreamError: detail,
    ...(attempts && attempts.length ? { visionAttempts: attempts } : {}),
  });
}

async function readMenuPhotoWithVision(env, db, store, body) {
  const imageDataUrl = body && typeof body.imageDataUrl === 'string' ? body.imageDataUrl : '';
  if (imageDataUrl.length > MAX_VISION_IMAGE_CHARS) {
    return fail(413, 'A foto está grande demais para a leitura avançada (máx. ~3 MB). O painel reduz a foto antes de enviar.', 'vision_image_too_large');
  }
  const imageMatch = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(imageDataUrl);
  if (!imageMatch) {
    return fail(400, 'Envie a foto do cardápio em JPG, PNG ou WebP.', 'vision_image_invalid');
  }
  if (!env.AI || typeof env.AI.run !== 'function') {
    return visionErrorResponse(new Error('binding AI ausente neste servidor (env.AI.run indisponível)'));
  }
  const cleanDataUrl = imageDataUrl.replace(/\s/g, '');

  /* Aceite único da licença Meta, autorizado pela dona da plataforma em
     2026-12-22: enviado só quando o modelo de reserva (Llama) for usado,
     antes da primeira leitura dele em cada isolate.
     Idempotente e barato; falha aqui não bloqueia a tentativa de leitura,
     mas fica registrada com o detalhe upstream. */
  const acceptLicense = async () => {
    if (visionLicenseAgreeSent) return;
    try {
      await env.AI.run(VISION_MODEL, { prompt: 'agree' });
      visionLicenseAgreeSent = true;
      console.log('vision: aceite da licença Meta enviado (autorizado pela dona da plataforma em 2026-12-22)');
      await auth.audit(db, store.id, 'vision_license_accepted',
        `Aceite único da licença Meta (${VISION_MODEL}) enviado com prompt "agree"; autorizado pela dona da plataforma em 2026-12-22.`);
    } catch (agreeErr) {
      console.error(`vision: envio do aceite da licença falhou: ${visionUpstreamDetail(agreeErr)}`);
    }
  };

  const attempts = [];
  let lastErr = null;
  for (const { name: formatName, model, input, needsLicense } of visionRequests(cleanDataUrl)) {
    try {
      if (needsLicense) await acceptLicense();
      const response = await env.AI.run(model, input);
      const text = visionText(response);
      const { categories } = parseVisionMenu(text);
      const totalProducts = categories.reduce((sum, cat) => sum + cat.products.length, 0);
      if (totalProducts) {
        await auth.audit(db, store.id, 'menu_import_photo_vision',
          `${categories.length} categorias, ${totalProducts} produtos lidos (${model})`);
        return json(200, { ok: true, categories, model, source: 'vision', visionFormat: formatName });
      }
      lastErr = new Error(`modelo respondeu sem itens estruturados (formato ${formatName}): ${String(text ?? '').replace(/\s+/g, ' ').slice(0, 200)}`);
      attempts.push(`${formatName}: sem itens`);
      console.error(`vision: ${visionUpstreamDetail(lastErr)}`);
    } catch (err) {
      lastErr = err;
      attempts.push(`${formatName}: ${visionUpstreamDetail(err)}`);
      console.error(`vision: formato ${formatName} falhou: ${visionUpstreamDetail(err)}`);
    }
  }
  return visionErrorResponse(lastErr || new Error('leitura avançada sem resposta'), attempts);
}

/* --- super-admin --- */
function adminRequestToken(request) {
  const h = request.headers.get('authorization') || '';
  if (h.startsWith('Bearer ')) return h.slice(7);
  return parseCookies(request).admin_session || request.headers.get('x-admin-token') || '';
}
async function getAdminSession(db, token) {
  if (!token) return null;
  const hash = await sha256Hex(token);
  const row = await one(db, 'SELECT * FROM admin_sessions WHERE token_hash = ?', hash);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await run(db, 'DELETE FROM admin_sessions WHERE token_hash = ?', hash);
    return null;
  }
  return row;
}
async function requireAdmin(env, db, request) {
  if (await getAdminSession(db, adminRequestToken(request))) return true;
  if (await adminOk(env, request)) return true;
  return false;
}

/* Limite antiabuso do cadastro público (tabela rate_limits). */
async function registerRateLimited(db, ip) {
  const since = new Date(Date.now() - 3600_000).toISOString();
  const row = await one(db, 'SELECT COUNT(*) AS n FROM rate_limits WHERE key = ? AND created_at >= ?', `register:${ip}`, since);
  return !!row && row.n >= 10;
}
async function noteRegisterAttempt(db, ip) {
  await batch(db, [
    ['INSERT INTO rate_limits (key, created_at) VALUES (?, ?)', `register:${ip}`, nowIso()],
    ['DELETE FROM rate_limits WHERE created_at < ?', new Date(Date.now() - 86400_000).toISOString()],
  ]);
}

async function readJsonBody(request, limit = 1_000_000) {
  const text = await request.text();
  if (text.length > limit) throw new Error('body_too_large');
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw new Error('invalid_json'); }
}

export async function handleApi(env, request, url) {
  const db = env.DB;
  const method = request.method;
  const seg = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const origin = url.origin;
  const secure = url.protocol === 'https:';

  // --- webhook do WhatsApp (Meta) ---
  if (url.pathname === '/api/whatsapp/webhook') {
    if (method === 'GET') {
      const mode = url.searchParams.get('hub.mode');
      const token = url.searchParams.get('hub.verify_token');
      const challenge = url.searchParams.get('hub.challenge');
      const expected = env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '';
      if (mode === 'subscribe' && expected && (await secureEqual(token, expected))) {
        return new Response(challenge || '', { status: 200, headers: { 'Content-Type': 'text/plain' } });
      }
      return fail(403, 'Verificação do webhook recusada.', 'webhook_verify_failed');
    }
    if (method === 'POST') {
      const raw = await request.arrayBuffer();
      const secret = env.WHATSAPP_APP_SECRET || '';
      if (secret) {
        const sigHeader = request.headers.get('x-hub-signature-256') || '';
        const m = /^sha256=([0-9a-f]+)$/i.exec(sigHeader);
        let valid = false;
        if (m) {
          const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
          const sigBytes = new Uint8Array(m[1].match(/.{2}/g).map((h) => parseInt(h, 16)));
          valid = await crypto.subtle.verify('HMAC', key, sigBytes, raw);
        }
        if (!valid) return fail(401, 'Assinatura do webhook inválida.', 'webhook_signature');
      }
      let payload = {};
      try { payload = JSON.parse(new TextDecoder().decode(raw) || '{}'); } catch { payload = {}; }
      const applied = [];
      for (const reply of whatsapp.parseButtonReplies(payload)) {
        const order = await one(db, 'SELECT * FROM orders WHERE id = ?', reply.orderId);
        if (!order) continue;
        const store = await getStoreById(db, order.establishment_id);
        if (!store || store.suspended) continue;
        if (!whatsapp.samePhone(reply.from, store.whatsapp)) continue;
        if (!whatsapp.canAdvance(order.status, reply.status)) continue;
        await run(db, 'UPDATE orders SET status = ? WHERE id = ?', reply.status, order.id);
        const updated = await one(db, 'SELECT * FROM orders WHERE id = ?', order.id);
        await whatsapp.notifyCustomer(env, db, updated, store, origin);
        await auth.audit(db, store.id, 'order_status_whatsapp', `#${order.id} -> ${reply.status}`);
        applied.push({ orderId: order.id, status: reply.status });
      }
      return json(200, { ok: true, applied });
    }
  }

  /* Upload de foto e leitura avançada da foto carregam imagem em base64:
     corpo maior que o padrão de 1 MB (a foto em si é limitada na rota). */
  const isUpload = method === 'POST' && seg[1] === 'owner' && (
    seg[3] === 'uploads'
    || (seg[2] === 'menu' && seg[3] === 'import-photo')
    || (seg[3] === 'menu' && seg[4] === 'import-photo'));
  let body = {};
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    try { body = await readJsonBody(request, isUpload ? 4_000_000 : 1_000_000); }
    catch (e) { return fail(400, 'Corpo da requisição inválido.', e.message); }
  }

  // --- saúde e configuração pública ---
  if (method === 'GET' && url.pathname === '/api/health') {
    return json(200, { ok: true, service: 'cardapio-digital-cloudflare', time: nowIso() });
  }
  if (method === 'GET' && url.pathname === '/api/config') {
    const base = env.BASE_DOMAIN || '';
    const cfg = payments.asaasConfig(env);
    return json(200, {
      publicTest: isPublicTest(env),
      firstAccessRequiresSetupToken: isPublicTest(env),
      baseDomain: base || null,
      addresses: base
        ? { cardapio: `https://cardapio.${base}`, painel: `https://painel.${base}`, admin: `https://admin.${base}`, api: `https://api.${base}` }
        : { cardapio: '/loja/{slug}', painel: '/painel', admin: '/admin', api: '/api' },
      payments: {
        asaasConfigured: !!cfg.key,
        asaasSandbox: cfg.sandbox,
        pixRequiresCpf: !!cfg.key,
      },
      whatsapp: { businessApiConfigured: !!(env.WHATSAPP_API_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID) },
    });
  }

  // --- foto enviada pelo dono (pública para o cardápio mostrar) ---
  if (method === 'GET' && seg[1] === 'uploads' && seg[2]) {
    const row = await one(db, 'SELECT mime, data, byte_size FROM uploads WHERE id = ?', Number(seg[2]));
    if (!row) return fail(404, 'Foto não encontrada.', 'not_found');
    return new Response(row.data, {
      status: 200,
      headers: {
        'Content-Type': row.mime,
        'Content-Length': String(row.byte_size || (row.data ? row.data.byteLength : 0)),
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  // --- lojas públicas (suspensas ficam fora da vitrine) ---
  if (method === 'GET' && url.pathname === '/api/stores') {
    const rows = await all(db, `${STORE_WITH_RATING} WHERE e.suspended = 0 ORDER BY e.id`);
    return json(200, { stores: rows.map(publicStore) });
  }

  // --- cadastro público de loja: o dono se cadastra sozinho ---
  if (method === 'POST' && url.pathname === '/api/stores/register') {
    const ip = clientIp(request);
    if (await registerRateLimited(db, ip)) return fail(429, 'Muitos cadastros seguidos. Aguarde um pouco e tente de novo.', 'register_rate_limited');
    const name = str(body.name, 80);
    const kind = str(body.kind, 30).toLowerCase();
    const whatsappNumber = str(body.whatsapp, 30);
    const password = String(body.password || '');
    if (!name) return fail(400, 'Nome da loja é obrigatório.');
    if (!STORE_KINDS.includes(kind)) return fail(400, 'Tipo de loja inválido. Escolha hamburgueria, pizzaria, restaurante ou outro.', 'kind_invalid');
    if (whatsappNumber.replace(/\D/g, '').length < 10) return fail(400, 'Informe o WhatsApp da loja com DDD.', 'whatsapp_invalid');
    if (password.length < 8) return fail(400, 'A senha do dono precisa ter pelo menos 8 caracteres.', 'password_too_short');
    const slug = slugify(body.slug || name);
    if (!slug || slug.length < 3 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || RESERVED_SLUGS.has(slug)) {
      return fail(400, 'Endereço da loja inválido. Use letras, números e hífens (mínimo 3 caracteres).', 'slug_invalid');
    }
    if (await getStoreBySlug(db, slug)) return fail(409, 'Este endereço de loja já está em uso. Escolha outro.', 'slug_taken');
    await noteRegisterAttempt(db, ip);
    const passwordHash = await auth.hashPassword(env, password);
    const info = await run(db, `INSERT INTO establishments (slug, name, kind, tagline, address, whatsapp, delivery_fee_cents, eta_min, eta_max, free_above_cents, is_open, owner_password_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      slug, name, kind, str(body.tagline, 120), str(body.address, 200), whatsappNumber,
      intIn(body.deliveryFeeCents, 0, 100000, 0), intIn(body.etaMin, 0, 600, 30), intIn(body.etaMax, 0, 900, 50),
      intIn(body.freeAboveCents, 0, 10000000, 0), passwordHash, nowIso());
    const store = await getStoreById(db, lastId(info));
    await batch(db, [
      ...(INITIAL_CATEGORIES[kind] || INITIAL_CATEGORIES.outro).map((catName, i) => [
        'INSERT INTO categories (establishment_id, name, sort) VALUES (?, ?, ?)', store.id, catName, i,
      ]),
      ...defaultTableStatements(store.id), // salão pronto: Mesa 1 a 8
    ]);
    await auth.audit(db, store.id, 'store_registered', store.slug);
    const s = await auth.createSession(env, db, store.id);
    return json(201, {
      token: s.token, expiresAt: s.expiresAt, store: ownerStore(store),
      menuUrl: `/loja/${store.slug}`,
      categories: INITIAL_CATEGORIES[kind] || INITIAL_CATEGORIES.outro,
    }, { 'Set-Cookie': sessionCookie('session', s.token, s.expiresAt, secure) });
  }

  if (method === 'POST' && url.pathname === '/api/stores') {
    const adminToken = env.PLATFORM_ADMIN_TOKEN || '';
    if (isPublicTest(env) && !(await adminOk(env, request))) return fail(403, 'Criação de lojas bloqueada no teste público sem token de administração.', 'admin_required');
    if (!isPublicTest(env) && adminToken && !(await secureEqual(request.headers.get('x-admin-token'), adminToken))) return fail(401, 'Token de administração da plataforma exigido.', 'admin_required');
    const name = str(body.name, 80);
    const password = String(body.password || '');
    if (!name) return fail(400, 'Nome da loja é obrigatório.');
    if (password.length < 6) return fail(400, 'A senha do dono precisa ter pelo menos 6 caracteres.');
    const slug = slugify(body.slug || name);
    if (!slug || (await getStoreBySlug(db, slug))) return fail(409, 'Este endereço de loja (slug) já está em uso.', 'slug_taken');
    const passwordHash = await auth.hashPassword(env, password);
    const info = await run(db, `INSERT INTO establishments (slug, name, kind, tagline, address, whatsapp, delivery_fee_cents, eta_min, eta_max, free_above_cents, is_open, owner_password_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      slug, name, str(body.kind, 30) || 'outro', str(body.tagline, 120), str(body.address, 200), str(body.whatsapp, 30),
      intIn(body.deliveryFeeCents, 0, 100000, 0), intIn(body.etaMin, 0, 600, 30), intIn(body.etaMax, 0, 900, 50),
      intIn(body.freeAboveCents, 0, 10000000, 0), passwordHash, nowIso());
    const store = await getStoreById(db, lastId(info));
    await batch(db, defaultTableStatements(store.id));
    await auth.audit(db, store.id, 'store_created', store.slug);
    return json(201, { store: publicStore(store) });
  }

  if (method === 'GET' && seg[1] === 'stores' && seg[3] === 'menu') {
    const store = await getStoreBySlug(db, seg[2]);
    if (!store) return fail(404, 'Loja não encontrada.', 'not_found');
    if (store.suspended) return storeSuspended();
    return json(200, await menuFor(db, store, true));
  }

  // --- avaliação pós-entrega (só quem comprou, uma vez, pelo código) ---
  if (seg[1] === 'stores' && seg[3] === 'reviews' && seg[4]) {
    const store = await getStoreBySlug(db, seg[2]);
    if (!store) return fail(404, 'Loja não encontrada.', 'not_found');
    const code = str(seg[4], 20).toUpperCase();
    const order = await one(db, 'SELECT * FROM orders WHERE tracking_code = ? AND establishment_id = ?', code, store.id);
    if (!order) return fail(404, 'Pedido não encontrado para este código nesta loja.', 'not_found');
    const existing = await one(db, 'SELECT * FROM reviews WHERE order_id = ?', order.id);
    if (method === 'GET') {
      return json(200, {
        store: { name: store.name, slug: store.slug, rating: ratingOf(store) },
        order: { id: order.id, status: order.status, totalCents: order.total_cents },
        canReview: order.status === 'entregue' && !existing,
        alreadyReviewed: !!existing,
        review: existing ? { stars: existing.stars, comment: existing.comment, createdAt: existing.created_at } : null,
      });
    }
    if (method === 'POST') {
      if (existing) return fail(409, 'Este pedido já foi avaliado. Obrigado!', 'already_reviewed');
      if (order.status !== 'entregue') return fail(409, 'A avaliação abre depois que o pedido é entregue.', 'order_not_delivered');
      const stars = Number(body.stars);
      if (!Number.isInteger(stars) || stars < 1 || stars > 5) return fail(400, 'Escolha de 1 a 5 estrelas.', 'stars_invalid');
      const info = await run(db, 'INSERT INTO reviews (order_id, establishment_id, stars, comment, created_at) VALUES (?, ?, ?, ?, ?)',
        order.id, store.id, stars, str(body.comment, 500), nowIso());
      await auth.audit(db, store.id, 'review_created', `pedido #${order.id}: ${stars} estrela(s)`);
      const fresh = await getStoreById(db, store.id);
      return json(201, { id: lastId(info), stars, rating: ratingOf(fresh) });
    }
  }

  // --- pedido do cliente (preço recalculado no servidor) ---
  if (method === 'POST' && seg[1] === 'stores' && seg[3] === 'orders') {
    const store = await getStoreBySlug(db, seg[2]);
    if (!store) return fail(404, 'Loja não encontrada.', 'not_found');
    if (store.suspended) return storeSuspended();
    /* Reenvio do mesmo pedido (a resposta se perdeu no caminho): devolve o
       que já existe, sem criar outro nem avisar a loja de novo. */
    const clientKey = /^[\w-]{16,64}$/.test(String(body.clientKey || '')) ? String(body.clientKey) : '';
    const jaEnviado = async () => {
      const repetido = clientKey && await one(db, 'SELECT * FROM orders WHERE establishment_id = ? AND client_key = ?', store.id, clientKey);
      if (!repetido) return null;
      const aviso = await one(db, "SELECT channel FROM notifications WHERE order_id = ? AND recipient = 'loja' ORDER BY id LIMIT 1", repetido.id);
      const form = await whatsapp.buildOrderForm(db, repetido, store);
      return json(200, {
        order: await orderView(db, repetido, { includePixImage: true }), repeated: true,
        whatsapp: { storeForm: form, storeWaLink: whatsapp.waLink(store.whatsapp, form), storeChannel: aviso ? aviso.channel : 'manual_wa_me' },
      });
    };
    const anterior = await jaEnviado();
    if (anterior) return anterior;
    if (!store.is_open) return fail(409, 'A loja está fechada no momento.', 'store_closed');
    const customerName = str(body.customerName, 80);
    const customerWhatsapp = str(body.customerWhatsapp, 30);
    const fulfillment = body.fulfillment === 'retirada' ? 'retirada' : 'entrega';
    const paymentMethod = ['pix', 'cartao', 'dinheiro'].includes(body.paymentMethod) ? body.paymentMethod : 'pix';
    if (!customerName || customerWhatsapp.replace(/\D/g, '').length < 8) return fail(400, 'Informe nome e WhatsApp válido.');
    if (fulfillment === 'entrega' && !str(body.address, 300)) return fail(400, 'Informe o endereço de entrega.');
    const gatewayActive = !!payments.asaasConfig(env).key;
    const customerCpfCnpj = gatewayActive && paymentMethod !== 'dinheiro'
      ? payments.validCpfCnpj(body.customerCpfCnpj ?? body.cpfCnpj)
      : '';
    if (gatewayActive && paymentMethod !== 'dinheiro' && !customerCpfCnpj) {
      return fail(400, 'Para pagar pelo Pix, informe um CPF ou CNPJ válido. Ele é usado só para gerar a cobrança.', 'cpf_required');
    }
    const itemsIn = Array.isArray(body.items) ? body.items : [];
    if (!itemsIn.length) return fail(400, 'O pedido precisa de pelo menos um item.');
    const priced = await priceOrderLines(db, store, itemsIn);
    if (priced.error) return priced.error;
    const { lines, subtotal } = priced;
    const fee = deliveryFeeFor(store, fulfillment, subtotal);
    // Taxa de serviço fixa de R$ 0,99 (entrega e retirada), no servidor.
    const inserted = await insertOrder(db, store, {
      customerName, customerWhatsapp, fulfillment, address: str(body.address, 300),
      paymentMethod, paymentStatus: 'aguardando_pagamento',
      subtotal, deliveryFee: fee, serviceFee: SERVICE_FEE_CENTS,
      source: 'cliente', channel: 'cardapio', note: str(body.note, 300), lines, clientKey,
    }).catch(async (err) => {
      /* dois envios iguais ao mesmo tempo: o índice único barra o segundo */
      const r = await jaEnviado(); if (r) return { repetido: r }; throw err;
    });
    if (inserted.repetido) return inserted.repetido;
    const orderId = inserted.id;
    let order = await one(db, 'SELECT * FROM orders WHERE id = ?', orderId);
    try {
      const charge = await payments.createCharge(env, db, { order, store, customerCpfCnpj });
      await run(db, 'UPDATE orders SET payment_status = ?, payment_ref = ?, pix_payload = ?, pix_qr_image = ?, pix_expires_at = ?, asaas_customer_id = ? WHERE id = ?',
        charge.status, charge.ref, charge.pixPayload || '', charge.pixQrImage || '', charge.pixExpiresAt || '', charge.asaasCustomerId || '', orderId);
    } catch (err) {
      await run(db, 'UPDATE orders SET payment_status = ?, payment_ref = ? WHERE id = ?', 'erro_gateway', String(err.message).slice(0, 200), orderId);
    }
    order = await one(db, 'SELECT * FROM orders WHERE id = ?', orderId);
    const toStore = await whatsapp.sendOrderToStore(env, db, order, store);
    const note = await whatsapp.notifyCustomer(env, db, order, store, origin);
    return json(201, {
      order: await orderView(db, order, { includePixImage: true }),
      whatsapp: {
        message: note.message, channel: note.channel, waLink: note.waLink,
        storeForm: toStore.form, storeWaLink: toStore.waLink, storeChannel: toStore.channel,
        storeButtonsSent: toStore.buttonsSent,
      },
    });
  }

  // --- acompanhamento com código ---
  if (method === 'GET' && url.pathname === '/api/orders/track') {
    const code = str(url.searchParams.get('code'), 20).toUpperCase();
    if (!code) return fail(400, 'Informe o código de acompanhamento do pedido.', 'code_required');
    let order = await one(db, 'SELECT * FROM orders WHERE tracking_code = ?', code);
    if (!order) return fail(404, 'Pedido não encontrado para este código.', 'not_found');
    order = await payments.refreshPixQr(env, db, order);
    const store = await getStoreById(db, order.establishment_id);
    const notifications = await all(db, "SELECT message, channel, created_at FROM notifications WHERE order_id = ? AND recipient = 'cliente' ORDER BY id", order.id);
    const view = await orderView(db, order, { includePixImage: true });
    return json(200, {
      order: view,
      store: { name: store.name, slug: store.slug, etaMin: store.eta_min, etaMax: store.eta_max, rating: ratingOf(store) },
      notifications,
      review: {
        reviewed: !!view.review,
        stars: view.review ? view.review.stars : null,
        canReview: order.status === 'entregue' && !view.review,
        reviewPath: whatsapp.reviewPath(store, order),
      },
    });
  }

  // --- webhook Asaas ---
  if (method === 'POST' && url.pathname === '/api/payments/asaas/webhook') {
    const r = await payments.handleAsaasWebhook(env, db, body, request.headers);
    return json(r.status, { ok: r.ok, ignored: !!r.ignored });
  }

  // --- autenticação do dono ---
  if (method === 'POST' && (url.pathname === '/api/auth/login' || url.pathname === '/api/auth/first-access')) {
    const store = body.slug ? await getStoreBySlug(db, slugify(body.slug)) : await getStoreById(db, Number(body.storeId));
    if (!store) return fail(404, 'Loja não encontrada.', 'not_found');
    if (store.suspended) return storeSuspended();
    const ip = clientIp(request);
    if (await auth.isLocked(env, db, store.id, ip)) return fail(429, 'Muitas tentativas erradas. Aguarde alguns minutos e tente de novo.', 'locked');
    const password = String(body.password || '');
    if (url.pathname.endsWith('first-access')) {
      if (store.owner_password_hash) return fail(409, 'Esta loja já tem senha do dono. Use o login normal.', 'password_exists');
      if (isPublicTest(env) && !(await setupTokenOk(env, request))) {
        await auth.recordAttempt(db, store.id, ip, false);
        return fail(403, 'Definir a senha desta loja exige o token de configuração da plataforma.', 'setup_token_required');
      }
      if (password.length < 6) return fail(400, 'A senha precisa ter pelo menos 6 caracteres.');
      await run(db, 'UPDATE establishments SET owner_password_hash = ? WHERE id = ?', await auth.hashPassword(env, password), store.id);
      await auth.audit(db, store.id, 'first_access_password_set', store.slug);
      const s = await auth.createSession(env, db, store.id);
      return json(200, { token: s.token, expiresAt: s.expiresAt, store: ownerStore(await getStoreById(db, store.id)) },
        { 'Set-Cookie': sessionCookie('session', s.token, s.expiresAt, secure) });
    }
    if (!store.owner_password_hash) return fail(409, 'Esta loja ainda não tem senha do dono. Faça o primeiro acesso para definir a senha.', 'needs_first_access');
    const ok = await auth.verifyPassword(env, password, store.owner_password_hash);
    await auth.recordAttempt(db, store.id, ip, ok);
    if (!ok) return fail(401, 'Senha do dono incorreta. Acesso ao painel negado.', 'bad_password');
    const s = await auth.createSession(env, db, store.id);
    return json(200, { token: s.token, expiresAt: s.expiresAt, store: ownerStore(store) },
      { 'Set-Cookie': sessionCookie('session', s.token, s.expiresAt, secure) });
  }
  if (method === 'POST' && url.pathname === '/api/auth/logout') {
    await auth.destroySession(db, requestToken(request));
    return json(200, { ok: true }, { 'Set-Cookie': clearCookie('session', secure) });
  }
  if (method === 'GET' && url.pathname === '/api/auth/me') {
    const session = await auth.getSession(db, requestToken(request));
    if (!session) return fail(401, 'Sessão expirada ou ausente.', 'unauthorized');
    const meStore = await getStoreById(db, session.establishment_id);
    if (!meStore) return fail(404, 'Loja não encontrada.', 'not_found');
    if (meStore.suspended) return storeSuspended();
    return json(200, { store: ownerStore(meStore), expiresAt: session.expires_at });
  }

  // --- super-admin da plataforma (só a dona da plataforma) ---
  if (seg[1] === 'admin') {
    if (method === 'POST' && url.pathname === '/api/admin/login') {
      const ip = clientIp(request);
      if (await auth.isLocked(env, db, null, ip)) return fail(429, 'Muitas tentativas erradas. Aguarde alguns minutos e tente de novo.', 'locked');
      const ok = await adminTokenValid(env, String(body.token || ''));
      await auth.recordAttempt(db, null, ip, ok);
      if (!ok) return fail(401, 'Token de administração incorreto.', 'admin_bad_token');
      const token = randomToken();
      const ttlHours = Number(env.ADMIN_SESSION_TTL_HOURS || 12);
      const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();
      await run(db, 'INSERT INTO admin_sessions (token_hash, expires_at, created_at) VALUES (?, ?, ?)',
        await sha256Hex(token), expiresAt, nowIso());
      await auth.audit(db, null, 'admin_login', '');
      return json(200, { token, expiresAt }, { 'Set-Cookie': sessionCookie('admin_session', token, expiresAt, secure) });
    }
    if (method === 'POST' && url.pathname === '/api/admin/logout') {
      const t = adminRequestToken(request);
      if (t) await run(db, 'DELETE FROM admin_sessions WHERE token_hash = ?', await sha256Hex(t));
      return json(200, { ok: true }, { 'Set-Cookie': clearCookie('admin_session', secure) });
    }
    if (!(await requireAdmin(env, db, request))) {
      return fail(401, 'Acesso de administração exige login com o token da plataforma.', 'admin_unauthorized');
    }
    const storeStats = async (store) => {
      const agg = await one(db, "SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS revenue, MAX(created_at) AS last FROM orders WHERE establishment_id = ? AND status != 'cancelado'", store.id);
      return {
        ...publicStore(store),
        suspendedReason: store.suspended_reason || '',
        ordersCount: agg.n, revenueCents: agg.revenue, lastOrderAt: agg.last || null,
        createdAt: store.created_at,
      };
    };
    if (method === 'GET' && url.pathname === '/api/admin/me') return json(200, { ok: true, role: 'platform_admin' });
    if (method === 'GET' && url.pathname === '/api/admin/overview') {
      const stores = await all(db, `${STORE_WITH_RATING} ORDER BY e.id`);
      const totals = await one(db, "SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS revenue FROM orders WHERE status != 'cancelado'");
      const reviews = await one(db, 'SELECT COUNT(*) AS n FROM reviews');
      return json(200, {
        storesTotal: stores.length,
        storesActive: stores.filter((s) => !s.suspended).length,
        storesSuspended: stores.filter((s) => s.suspended).length,
        ordersTotal: totals.n,
        revenueCents: totals.revenue,
        reviewsTotal: reviews.n,
      });
    }
    if (method === 'GET' && url.pathname === '/api/admin/stores') {
      const stores = await all(db, `${STORE_WITH_RATING} ORDER BY e.id`);
      const stats = [];
      for (const s of stores) stats.push(await storeStats(s));
      return json(200, { stores: stats });
    }
    if (seg[2] === 'stores' && seg[3]) {
      const store = await getStoreById(db, Number(seg[3]));
      if (!store) return fail(404, 'Loja não encontrada.', 'not_found');
      if (method === 'PATCH' && seg[4] === 'suspend') {
        const suspended = body.suspended === true;
        await run(db, 'UPDATE establishments SET suspended = ?, suspended_reason = ? WHERE id = ?',
          suspended ? 1 : 0, suspended ? str(body.reason, 200) : '', store.id);
        if (suspended) await run(db, 'DELETE FROM sessions WHERE establishment_id = ?', store.id);
        await auth.audit(db, store.id, suspended ? 'store_suspended' : 'store_reactivated', str(body.reason, 200));
        return json(200, { store: await storeStats(await getStoreById(db, store.id)) });
      }
      if (method === 'POST' && seg[4] === 'reset-password') {
        const newPassword = String(body.newPassword || '');
        if (newPassword.length < 6) return fail(400, 'A nova senha precisa ter pelo menos 6 caracteres.');
        await run(db, 'UPDATE establishments SET owner_password_hash = ? WHERE id = ?', await auth.hashPassword(env, newPassword), store.id);
        await run(db, 'DELETE FROM sessions WHERE establishment_id = ?', store.id);
        await auth.audit(db, store.id, 'admin_password_reset', '');
        return json(200, { ok: true, store: await storeStats(await getStoreById(db, store.id)) });
      }
    }
    return fail(404, 'Rota de administração não encontrada.', 'not_found');
  }

  // --- área do dono (isolamento multi-tenant) ---
  // Rotas com id (/api/owner/:id/...) e aliases do contrato sem id
  // (/api/owner/store/settings, /api/owner/menu/import,
  // /api/owner/orders/manual), onde a loja vem da sessão do dono.
  if (seg[1] === 'owner') {
    let storeId;
    let rest;
    if (/^\d+$/.test(seg[2] || '')) {
      storeId = Number(seg[2]);
      rest = seg.slice(3);
    } else {
      storeId = null;
      rest = seg.slice(2);
    }
    const ctx = await requireOwner(env, db, request, storeId);
    if (ctx.error) return ctx.error;
    const { store } = ctx;
    storeId = Number(store.id);

    if (method === 'GET' && rest.length === 1 && rest[0] === 'store') return json(200, { store: ownerStore(store) });
    /* Resumo da aba Início: só números reais da loja (hoje no fuso de
       São Paulo, mesmo critério do financeiro), isolamento pelo
       requireOwner acima. Nada inventado: sem pedido, vem zero/vazio. */
    if (method === 'GET' && rest.length === 1 && rest[0] === 'home-summary') {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
      const start = `${today}T03:00:00.000Z`;
      const end = new Date(new Date(start).getTime() + 86400000).toISOString();
      const inicio7 = new Date(new Date(start).getTime() - 6 * 86400000).toISOString();
      const inicio8 = new Date(new Date(start).getTime() - 7 * 86400000).toISOString();
      const fimSemana = new Date(new Date(inicio8).getTime() + 86400000).toISOString();
      /* todas as leituras numa ida só ao banco */
      const lidos = await readMany(db, [
        [`
        SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS revenue,
               SUM(CASE WHEN status = 'novo' THEN 1 ELSE 0 END) AS new_count
        FROM orders WHERE establishment_id = ? AND status != 'cancelado'
          AND created_at >= ? AND created_at < ?`, store.id, start, end],
        [`
        SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS revenue
        FROM tabs WHERE establishment_id = ? AND status = 'fechada'
          AND closed_at >= ? AND closed_at < ?`, store.id, start, end],
        [`
        SELECT COUNT(*) AS total,
               SUM(CASE WHEN occupied = 1 OR EXISTS (
                 SELECT 1 FROM tabs t WHERE t.table_id = dining_tables.id AND t.status = 'aberta'
               ) THEN 1 ELSE 0 END) AS occupied
        FROM dining_tables WHERE establishment_id = ?`, store.id],
        [`SELECT name, qty, unit FROM inventory_items
        WHERE establishment_id = ? AND qty <= min_qty ORDER BY name LIMIT 4`, store.id],
        [`SELECT COUNT(*) AS n FROM inventory_items
        WHERE establishment_id = ? AND qty <= min_qty`, store.id],
        [`SELECT id, customer_name, fulfillment, status, total_cents, created_at
        FROM orders WHERE establishment_id = ? ORDER BY id DESC LIMIT 5`, store.id],
        ['SELECT COUNT(*) AS n FROM products WHERE establishment_id = ?', store.id],
        /* últimos 8 dias (hoje e o mesmo dia da semana passada), no horário de Brasília */
        [`SELECT dia, SUM(total) AS total, SUM(n) AS n FROM (
            SELECT substr(datetime(created_at, '-3 hours'), 1, 10) AS dia, SUM(total_cents) AS total, COUNT(*) AS n FROM orders
            WHERE establishment_id = ? AND status != 'cancelado' AND created_at >= ? AND created_at < ? GROUP BY dia
            UNION ALL
            SELECT substr(datetime(closed_at, '-3 hours'), 1, 10) AS dia, SUM(total_cents) AS total, COUNT(*) AS n FROM tabs
            WHERE establishment_id = ? AND status = 'fechada' AND closed_at >= ? AND closed_at < ? GROUP BY dia
          ) GROUP BY dia`, store.id, inicio8, end, store.id, inicio8, end],
        [`SELECT i.product_name AS name, SUM(i.qty) AS qty, SUM(i.line_total_cents) AS total FROM order_items i
          JOIN orders o ON o.id = i.order_id
          WHERE o.establishment_id = ? AND o.status != 'cancelado' AND o.created_at >= ? AND o.created_at < ?
          GROUP BY i.product_name ORDER BY qty DESC, total DESC LIMIT 5`, store.id, inicio7, end],
        [`SELECT id, customer_name, fulfillment, status, total_cents, created_at FROM orders
          WHERE establishment_id = ? AND status NOT IN ('entregue', 'cancelado') ORDER BY id DESC LIMIT 30`, store.id],
        /* vendas por hora: hoje e o mesmo dia da semana passada */
        [`SELECT hora, SUM(total) AS total FROM (
            SELECT substr(datetime(created_at, '-3 hours'), 1, 13) AS hora, total_cents AS total FROM orders
            WHERE establishment_id = ? AND status != 'cancelado' AND ((created_at >= ? AND created_at < ?) OR (created_at >= ? AND created_at < ?))
            UNION ALL
            SELECT substr(datetime(closed_at, '-3 hours'), 1, 13) AS hora, total_cents AS total FROM tabs
            WHERE establishment_id = ? AND status = 'fechada' AND ((closed_at >= ? AND closed_at < ?) OR (closed_at >= ? AND closed_at < ?))
          ) GROUP BY hora`, store.id, start, end, inicio8, fimSemana, store.id, start, end, inicio8, fimSemana],
      ]);
      const ordersToday = lidos[0][0];
      const tabsToday = lidos[1][0];
      const tables = lidos[2][0];
      const low = lidos[3];
      const lowCount = lidos[4][0];
      const recent = lidos[5];
      const products = lidos[6][0];
      return json(200, {
        date: today,
        ordersToday: ordersToday.n || 0,
        newOrders: ordersToday.new_count || 0,
        revenueTodayCents: (ordersToday.revenue || 0) + (tabsToday.revenue || 0),
        tabsClosedToday: tabsToday.n || 0,
        tablesOccupied: tables.occupied || 0,
        tablesTotal: tables.total || 0,
        lowStockCount: lowCount.n || 0,
        lowStock: low.map((r) => ({ name: r.name, qty: r.qty, unit: r.unit })),
        rating: ratingOf(store),
        productsCount: products.n || 0,
        days: Array.from({ length: 8 }, (_, i) => {
          const date = new Date(new Date(`${today}T12:00:00Z`).getTime() - (7 - i) * 86400000).toISOString().slice(0, 10);
          const r = lidos[7].find((d) => d.dia === date);
          return { date, totalCents: r ? r.total || 0 : 0, sales: r ? r.n || 0 : 0 };
        }),
        hours: (() => {
          const semana = new Date(new Date(`${today}T12:00:00Z`).getTime() - 7 * 86400000).toISOString().slice(0, 10);
          const de = (dia) => Array.from({ length: 24 }, (_, h) => { const r = lidos[10].find((x) => x.hora === `${dia} ${String(h).padStart(2, '0')}`); return r ? r.total || 0 : 0; });
          return { today: de(today), lastWeek: de(semana) };
        })(),
        topProducts: lidos[8].map((r) => ({ name: r.name, qty: r.qty, totalCents: r.total })),
        openOrders: lidos[9].map((r) => ({
          id: r.id, customerName: r.customer_name, fulfillment: r.fulfillment,
          status: r.status, totalCents: r.total_cents, createdAt: r.created_at,
        })),
        recentOrders: recent.map((r) => ({
          id: r.id, customerName: r.customer_name, fulfillment: r.fulfillment,
          status: r.status, totalCents: r.total_cents, createdAt: r.created_at,
        })),
      });
    }
    if (rest.length === 2 && rest[0] === 'store' && rest[1] === 'settings') {
      if (method === 'GET') return json(200, { store: ownerStore(store), settings: settingsOf(store) });
      if (method === 'PUT') {
        const result = await updateStoreSettings(db, store, body);
        if (result.error) return result.error;
        return json(200, { store: ownerStore(result.store), settings: settingsOf(result.store) });
      }
    }
    if (method === 'POST' && rest.length === 2 && rest[0] === 'menu' && rest[1] === 'import') {
      /* Automático só com leitura confiável: lixo não publica nem
         contornando o painel — inclusive painel antigo/cacheado que não
         manda autoPublish (caso real 22/12: aba aberta com JS antigo
         publicou OCR lixo). Só a revisão manual explícita do painel
         (manualReview:true, dono viu/editou) passa sem a trava. */
      if (!(body && body.manualReview === true)) {
        const quality = assessImportQuality(body.categories);
        const severeGarbage = !quality.ok && quality.total >= 6
          && (quality.badRatio > 0.5 || quality.brokenRatio > 0.3);
        if ((body && body.autoPublish === true && !quality.ok) || severeGarbage) {
          return json(422, {
            ok: false, code: 'import_low_quality', quality,
            error: 'A leitura dessa foto não ficou confiável, nada foi publicado. Tente outra foto, revise/edite antes de subir ou cole o texto do cardápio.',
          });
        }
      }
      const validated = validateMenuImport(body);
      if (validated.error) return validated.error;
      const result = await importMenu(db, store, validated.categories, validated.skippedNoPrice, validated.skippedSuspect);
      const created = { categories: result.categories, products: result.products, addons: result.addons };
      return json(201, {
        ok: true, created, ...created,
        reusedCategories: result.reusedCategories,
        skippedNoPrice: result.skippedNoPrice,
        skippedSuspect: result.skippedSuspect,
        skippedDuplicates: result.skippedDuplicates,
      });
    }
    if (method === 'POST' && rest.length === 2 && rest[0] === 'menu' && rest[1] === 'import-photo') {
      return readMenuPhotoWithVision(env, db, store, body);
    }
    if (method === 'GET' && rest.length === 1 && rest[0] === 'reviews') {
      const rows = await all(db, 'SELECT * FROM reviews WHERE establishment_id = ? ORDER BY id DESC LIMIT 50', store.id);
      return json(200, {
        rating: ratingOf(store),
        reviews: rows.map((r) => ({ id: r.id, orderId: r.order_id, stars: r.stars, comment: r.comment, createdAt: r.created_at })),
      });
    }
    if (method === 'PUT' && rest.length === 1 && rest[0] === 'store') {
      const newPassword = String(body.newPassword || '');
      if (newPassword) {
        if (!(await auth.verifyPassword(env, String(body.currentPassword || ''), store.owner_password_hash))) {
          return fail(401, 'Senha atual incorreta para trocar a senha.', 'bad_password');
        }
        if (newPassword.length < 6) return fail(400, 'A nova senha precisa ter pelo menos 6 caracteres.');
        await run(db, 'UPDATE establishments SET owner_password_hash = ? WHERE id = ?', await auth.hashPassword(env, newPassword), store.id);
        await auth.audit(db, store.id, 'password_changed', '');
      }
      await run(db, `UPDATE establishments SET name = ?, kind = ?, tagline = ?, address = ?, whatsapp = ?, delivery_fee_cents = ?, eta_min = ?, eta_max = ?, free_above_cents = ?, is_open = ? WHERE id = ?`,
        str(body.name, 80) || store.name, str(body.kind, 30) || store.kind, str(body.tagline, 120), str(body.address, 200), str(body.whatsapp, 30),
        intIn(body.deliveryFeeCents, 0, 100000, store.delivery_fee_cents), intIn(body.etaMin, 0, 600, store.eta_min),
        intIn(body.etaMax, 0, 900, store.eta_max), intIn(body.freeAboveCents, 0, 10000000, store.free_above_cents),
        body.isOpen === undefined ? store.is_open : (body.isOpen ? 1 : 0), store.id);
      await auth.audit(db, store.id, 'store_updated', '');
      return json(200, { store: ownerStore(await getStoreById(db, store.id)) });
    }
    if (method === 'DELETE' && rest.length === 1 && rest[0] === 'store') {
      if (!(await auth.verifyPassword(env, String(body.password || ''), store.owner_password_hash))) {
        return fail(401, 'Senha incorreta para excluir a loja.', 'bad_password');
      }
      await run(db, 'DELETE FROM establishments WHERE id = ?', store.id);
      return json(200, { ok: true });
    }

    if (rest[0] === 'uploads') {
      if (method === 'POST' && rest.length === 1) {
        const photo = parsePhotoDataUrl(body.dataUrl);
        if (photo.error) return fail(400, photo.error, 'photo_invalid');
        const count = await one(db, 'SELECT COUNT(*) AS n FROM uploads WHERE establishment_id = ?', store.id);
        if (count.n >= 200) return fail(409, 'Limite de fotos da loja atingido. Exclua produtos antigos antes de enviar novas fotos.', 'photo_limit');
        const info = await run(db, 'INSERT INTO uploads (establishment_id, mime, data, byte_size, created_at) VALUES (?, ?, ?, ?, ?)',
          store.id, photo.mime, photo.bytes, photo.bytes.length, nowIso());
        const id = lastId(info);
        await auth.audit(db, store.id, 'product_photo_uploaded', `upload:${id} ${photo.mime} ${photo.bytes.length} bytes`);
        return json(201, { id, image: `upload:${id}`, url: `/api/uploads/${id}`, byteSize: photo.bytes.length });
      }
    }

    if (rest[0] === 'categories') {
      if (method === 'GET') return json(200, { categories: (await menuFor(db, store)).categories });
      if (method === 'POST') {
        const name = str(body.name, 60);
        if (!name) return fail(400, 'Nome da categoria é obrigatório.');
        const info = await run(db, 'INSERT INTO categories (establishment_id, name, sort) VALUES (?, ?, ?)', store.id, name, intIn(body.sort, 0, 999, 0));
        return json(201, { id: lastId(info), name });
      }
      const cat = await one(db, 'SELECT * FROM categories WHERE id = ? AND establishment_id = ?', Number(rest[1]), store.id);
      if (!cat) return fail(404, 'Categoria não encontrada nesta loja.', 'not_found');
      if (method === 'PUT') { await run(db, 'UPDATE categories SET name = ? WHERE id = ?', str(body.name, 60) || cat.name, cat.id); return json(200, { ok: true }); }
      if (method === 'DELETE') { await run(db, 'DELETE FROM categories WHERE id = ?', cat.id); await auth.audit(db, store.id, 'category_deleted', cat.name); return json(200, { ok: true }); }
    }

    if (rest[0] === 'products') {
      if (method === 'GET') return json(200, { categories: (await menuFor(db, store)).categories });
      const saveAddons = async (productId) => {
        const stmts = [['DELETE FROM addons WHERE product_id = ?', productId]];
        for (const a of Array.isArray(body.addons) ? body.addons : []) {
          stmts.push(['INSERT INTO addons (product_id, name, price_cents, max_qty) VALUES (?, ?, ?, ?)',
            productId, str(a.name, 60), intIn(a.priceCents, 0, 1000000, 0), intIn(a.maxQty, 1, 20, 1)]);
        }
        await batch(db, stmts);
      };
      if (method === 'POST') {
        const cat = await one(db, 'SELECT * FROM categories WHERE id = ? AND establishment_id = ?', Number(body.categoryId), store.id);
        if (!cat) return fail(400, 'Categoria inválida para esta loja.');
        const image = await validProductImage(db, store.id, body.image);
        if (!image.ok) return fail(400, 'Foto inválida para esta loja. Envie a foto pelo painel antes de salvar o produto.', 'photo_invalid');
        const info = await run(db, 'INSERT INTO products (establishment_id, category_id, name, description, price_cents, image, model_kind, available, base_ingredients) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          store.id, cat.id, str(body.name, 80), str(body.description, 300), intIn(body.priceCents, 0, 10000000, 0), image.value, str(body.modelKind, 20) || 'plate', body.available === false ? 0 : 1,
          JSON.stringify(parseBaseIngredients(body.baseIngredients)));
        const productId = lastId(info);
        await saveAddons(productId);
        await auth.audit(db, store.id, 'product_created', str(body.name, 80));
        return json(201, { id: productId });
      }
      const product = await one(db, 'SELECT * FROM products WHERE id = ? AND establishment_id = ?', Number(rest[1]), store.id);
      if (!product) return fail(404, 'Produto não encontrado nesta loja.', 'not_found');
      if (method === 'PUT') {
        const newPrice = intIn(body.priceCents, 0, 10000000, product.price_cents);
        const image = await validProductImage(db, store.id, body.image === undefined ? product.image : body.image);
        if (!image.ok) return fail(400, 'Foto inválida para esta loja. Envie a foto pelo painel antes de salvar o produto.', 'photo_invalid');
        await run(db, 'UPDATE products SET name = ?, description = ?, price_cents = ?, image = ?, model_kind = ?, available = ?, base_ingredients = ? WHERE id = ?',
          str(body.name, 80) || product.name, str(body.description, 300), newPrice, image.value || product.image, str(body.modelKind, 20) || product.model_kind, body.available === false ? 0 : 1,
          JSON.stringify(parseBaseIngredients(body.baseIngredients === undefined ? product.base_ingredients : body.baseIngredients)), product.id);
        await saveAddons(product.id);
        if (image.value && image.value !== product.image) await deleteUploadIfOwned(db, store.id, product.image);
        if (newPrice !== product.price_cents) await auth.audit(db, store.id, 'price_changed', `${product.name}: ${product.price_cents} -> ${newPrice}`);
        return json(200, { ok: true });
      }
      if (method === 'DELETE') {
        await run(db, 'DELETE FROM products WHERE id = ?', product.id);
        await deleteUploadIfOwned(db, store.id, product.image);
        await auth.audit(db, store.id, 'product_deleted', product.name);
        return json(200, { ok: true });
      }
    }

    if (rest[0] === 'orders') {
      if (method === 'GET' && rest.length === 1) {
        const limit = intIn(url.searchParams.get('limit'), 1, 100, 60);
        const rows = await all(db, 'SELECT * FROM orders WHERE establishment_id = ? ORDER BY id DESC LIMIT ?', store.id, limit);
        return json(200, { orders: await orderViews(db, rows) });
      }
      if (method === 'POST' && rest[1] === 'manual' && rest.length === 2) {
        const customerName = str(body.customerName, 80);
        const customerWhatsapp = str(body.customerWhatsapp, 30);
        const fulfillment = body.fulfillment === 'retirada' ? 'retirada' : 'entrega';
        const paymentMethod = ['pix', 'cartao', 'dinheiro'].includes(body.paymentMethod) ? body.paymentMethod : 'dinheiro';
        const channel = ['telefone', 'balcao', 'whatsapp'].includes(body.channel) ? body.channel : null;
        if (!customerName) return fail(400, 'Informe o nome do cliente.');
        if (!channel) return fail(400, 'Canal inválido. Use telefone, balcao ou whatsapp.', 'channel_invalid');
        if (fulfillment === 'entrega' && !str(body.address, 300)) return fail(400, 'Informe o endereço de entrega.');
        const itemsIn = Array.isArray(body.items) ? body.items : [];
        if (!itemsIn.length) return fail(400, 'O pedido precisa de pelo menos um item.');
        const priced = await priceOrderLines(db, store, itemsIn);
        if (priced.error) return priced.error;
        // Taxa de R$ 0,99 padrão também no manual; o dono pode desmarcar
        // (includeServiceFee: false) quando não quiser cobrar do cliente.
        const serviceFee = body.includeServiceFee === false ? 0 : SERVICE_FEE_CENTS;
        const order = await insertOrder(db, store, {
          customerName, customerWhatsapp, fulfillment, address: str(body.address, 300),
          paymentMethod,
          // Sem cobrança Asaas no manual: dinheiro paga na entrega/retirada;
          // Pix/cartão ficam aguardando o dono confirmar o recebimento.
          paymentStatus: paymentMethod === 'dinheiro' ? 'pagar_na_entrega' : 'aguardando_pagamento',
          subtotal: priced.subtotal, deliveryFee: deliveryFeeFor(store, fulfillment, priced.subtotal),
          serviceFee, source: 'manual', channel, note: str(body.note, 300), lines: priced.lines,
        });
        await auth.audit(db, store.id, 'manual_order_created', `#${order.id} ${channel} total ${order.total_cents}`);
        return json(201, { order: await orderView(db, order) });
      }
      const order = await one(db, 'SELECT * FROM orders WHERE id = ? AND establishment_id = ?', Number(rest[1]), store.id);
      if (!order) return fail(404, 'Pedido não encontrado nesta loja.', 'not_found');
      if (method === 'GET' && rest[2] === 'notifications') {
        const rows = await all(db, 'SELECT * FROM notifications WHERE order_id = ? ORDER BY id', order.id);
        return json(200, { notifications: rows.map((n) => ({ id: n.id, message: n.message, channel: n.channel, waLink: n.wa_link, recipient: n.recipient || 'cliente', createdAt: n.created_at })) });
      }
      if (method === 'PATCH' && rest[2] === 'status') {
        const status = str(body.status, 30);
        if (!ORDER_STATUSES.includes(status)) return fail(400, 'Status inválido.');
        if (TERMINAL.includes(order.status)) return fail(409, 'Pedido já encerrado; o status não pode mudar.', 'order_closed');
        if (!(STATUS_TRANSITIONS[order.status] || []).includes(status)) {
          return fail(409, `Transição de status inválida: ${order.status} -> ${status}.`, 'invalid_transition');
        }
        await run(db, 'UPDATE orders SET status = ? WHERE id = ?', status, order.id);
        const updated = await one(db, 'SELECT * FROM orders WHERE id = ?', order.id);
        const note = await whatsapp.notifyCustomer(env, db, updated, store, origin);
        await auth.audit(db, store.id, 'order_status', `#${order.id} -> ${status}`);
        return json(200, { order: await orderView(db, updated), whatsapp: { message: note.message, channel: note.channel, waLink: note.waLink } });
      }
    }

    if (rest[0] === 'finance') {
      const tz = env.TZ_NAME || 'America/Sao_Paulo';

      /* lançamentos manuais (despesas e receitas) */
      if (rest[1] === 'entries') {
        if (method === 'GET' && rest.length === 2) {
          const month = validMonth(url.searchParams.get('month')) || currentMonthKey(tz);
          const rows = await all(db, `SELECT * FROM finance_entries
            WHERE establishment_id = ? AND entry_date LIKE ? ORDER BY entry_date DESC, id DESC`,
            store.id, `${month}-%`);
          return json(200, { month, entries: rows.map(financeEntryView) });
        }
        const parseEntry = (base = {}) => {
          const kind = str(body.kind ?? base.kind, 20).toLowerCase();
          if (!['despesa', 'receita'].includes(kind)) return { error: fail(400, 'Tipo de lançamento inválido. Use despesa ou receita.', 'kind_invalid') };
          const amountCents = Number(body.amountCents ?? base.amount_cents);
          if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > 100000000) {
            return { error: fail(400, 'Valor do lançamento precisa ser maior que zero.', 'amount_invalid') };
          }
          const entryDate = validEntryDate(body.entryDate ?? base.entry_date);
          if (!entryDate) return { error: fail(400, 'Data do lançamento inválida. Use AAAA-MM-DD.', 'date_invalid') };
          return {
            kind, amountCents, entryDate,
            category: str(body.category ?? base.category, 60) || 'Outros',
            description: str(body.description ?? base.description, 200),
          };
        };
        if (method === 'POST' && rest.length === 2) {
          const entry = parseEntry();
          if (entry.error) return entry.error;
          const info = await run(db, `INSERT INTO finance_entries (establishment_id, kind, category, description, amount_cents, entry_date, source, shopping_item_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 'manual', NULL, ?)`,
            store.id, entry.kind, entry.category, entry.description, entry.amountCents, entry.entryDate, nowIso());
          await auth.audit(db, store.id, 'finance_entry_created', `${entry.kind} ${entry.category} ${entry.amountCents}`);
          const row = await one(db, 'SELECT * FROM finance_entries WHERE id = ?', lastId(info));
          return json(201, { entry: financeEntryView(row) });
        }
        const existing = await one(db, 'SELECT * FROM finance_entries WHERE id = ? AND establishment_id = ?', Number(rest[2]), store.id);
        if (!existing) return fail(404, 'Lançamento não encontrado nesta loja.', 'not_found');
        if (method === 'PUT' && rest.length === 3) {
          const entry = parseEntry(existing);
          if (entry.error) return entry.error;
          await run(db, `UPDATE finance_entries SET kind = ?, category = ?, description = ?, amount_cents = ?, entry_date = ? WHERE id = ?`,
            entry.kind, entry.category, entry.description, entry.amountCents, entry.entryDate, existing.id);
          await auth.audit(db, store.id, 'finance_entry_updated', `#${existing.id}`);
          const row = await one(db, 'SELECT * FROM finance_entries WHERE id = ?', existing.id);
          return json(200, { entry: financeEntryView(row) });
        }
        if (method === 'DELETE' && rest.length === 3) {
          await run(db, 'DELETE FROM finance_entries WHERE id = ?', existing.id);
          await auth.audit(db, store.id, 'finance_entry_deleted', `#${existing.id}`);
          return json(200, { ok: true });
        }
        return fail(404, 'Rota do financeiro não encontrada.', 'not_found');
      }

      /* IA financeira determinística: responde com os dados da loja */
      if (method === 'POST' && rest[1] === 'ask' && rest.length === 2) {
        const question = str(body.question, 500);
        if (!question) return fail(400, 'Faça uma pergunta sobre o financeiro da loja.', 'question_required');
        const parsed = parseFinanceQuestion(question, currentMonthKey(tz));
        const summaries = {};
        await Promise.all([...neededMonths(parsed)].map(async (month) => { summaries[month] = await financeSummary(db, store.id, month); }));
        const lowRows = await all(db, 'SELECT * FROM inventory_items WHERE establishment_id = ? AND qty <= min_qty ORDER BY name', store.id);
        const lowStock = lowRows.map((r) => ({ id: r.id, name: r.name, qty: r.qty, unit: r.unit, minQty: r.min_qty }));
        return json(200, answerFinanceQuestion(parsed, { summaries, lowStock }));
      }

      if (method === 'GET' && rest.length === 1) {
      const today = dayKey(nowIso(), tz);
      // created_at é UTC; America/Sao_Paulo é UTC-3 sem horário de verão desde 2019.
      const lidos = await readMany(db, [
        [`
        SELECT
          COALESCE(SUM(CASE WHEN date(created_at, '-3 hours') = ? THEN total_cents ELSE 0 END), 0) AS today_cents,
          SUM(CASE WHEN date(created_at, '-3 hours') = ? THEN 1 ELSE 0 END) AS today_orders,
          COALESCE(SUM(CASE WHEN date(created_at, '-3 hours') >= ? THEN total_cents ELSE 0 END), 0) AS week_cents,
          SUM(CASE WHEN date(created_at, '-3 hours') >= ? THEN 1 ELSE 0 END) AS week_orders,
          COALESCE(SUM(CASE WHEN date(created_at, '-3 hours') >= ? THEN total_cents ELSE 0 END), 0) AS month_cents,
          SUM(CASE WHEN date(created_at, '-3 hours') >= ? THEN 1 ELSE 0 END) AS month_orders,
          SUM(CASE WHEN status = 'novo' THEN 1 ELSE 0 END) AS pending
        FROM orders WHERE establishment_id = ? AND status != 'cancelado'`,
        today, today, shiftDay(today, -6), shiftDay(today, -6), shiftDay(today, -29), shiftDay(today, -29), store.id],
        [`
        SELECT day, COALESCE(SUM(total), 0) AS total FROM (
          SELECT date(created_at, '-3 hours') AS day, total_cents AS total
          FROM orders WHERE establishment_id = ? AND status != 'cancelado' AND date(created_at, '-3 hours') >= ?
          UNION ALL
          SELECT date(closed_at, '-3 hours') AS day, total_cents AS total
          FROM tabs WHERE establishment_id = ? AND status = 'fechada' AND date(closed_at, '-3 hours') >= ?
        ) GROUP BY day`, store.id, shiftDay(today, -6), store.id, shiftDay(today, -6)],
        [`
        SELECT
          COALESCE(SUM(CASE WHEN date(closed_at, '-3 hours') = ? THEN total_cents ELSE 0 END), 0) AS today_cents,
          SUM(CASE WHEN date(closed_at, '-3 hours') = ? THEN 1 ELSE 0 END) AS today_count,
          COALESCE(SUM(CASE WHEN date(closed_at, '-3 hours') >= ? THEN total_cents ELSE 0 END), 0) AS week_cents,
          SUM(CASE WHEN date(closed_at, '-3 hours') >= ? THEN 1 ELSE 0 END) AS week_count,
          COALESCE(SUM(CASE WHEN date(closed_at, '-3 hours') >= ? THEN total_cents ELSE 0 END), 0) AS month_cents,
          SUM(CASE WHEN date(closed_at, '-3 hours') >= ? THEN 1 ELSE 0 END) AS month_count
        FROM tabs WHERE establishment_id = ? AND status = 'fechada'`,
        today, today, shiftDay(today, -6), shiftDay(today, -6), shiftDay(today, -29), shiftDay(today, -29), store.id],
        [`
        SELECT name, SUM(qty) AS qty, SUM(total_cents) AS total_cents FROM (
          SELECT i.product_name AS name, i.qty AS qty, i.line_total_cents AS total_cents
          FROM order_items i JOIN orders o ON o.id = i.order_id
          WHERE o.establishment_id = ? AND o.status != 'cancelado' AND date(o.created_at, '-3 hours') >= ?
          UNION ALL
          SELECT ti.product_name AS name, ti.qty AS qty, ti.line_total_cents AS total_cents
          FROM tab_items ti JOIN tabs t ON t.id = ti.tab_id
          WHERE t.establishment_id = ? AND t.status = 'fechada' AND date(t.closed_at, '-3 hours') >= ?
        ) GROUP BY name ORDER BY qty DESC LIMIT 5`, store.id, shiftDay(today, -29), store.id, shiftDay(today, -29)],
      ]);
      const agg = lidos[0][0];
      const dailyRows = lidos[1];
      const tabAgg = lidos[2][0];
      const topProducts = lidos[3];
      const dailyByKey = new Map(dailyRows.map((r) => [r.day, r.total]));
      const daily = [];
      for (let i = 6; i >= 0; i--) {
        const key = shiftDay(today, -i);
        daily.push({ day: dayLabel(key), totalCents: dailyByKey.get(key) || 0 });
      }
      // Comandas fechadas do salão entram como venda na data do fechamento
      // (sem dupla contagem: pedido e comanda são registros distintos).
      const todayCents = agg.today_cents + tabAgg.today_cents;
      const todayOrders = (agg.today_orders || 0) + (tabAgg.today_count || 0);
      const weekCents = agg.week_cents + tabAgg.week_cents;
      const weekOrders = (agg.week_orders || 0) + (tabAgg.week_count || 0);
      const monthCents = agg.month_cents + tabAgg.month_cents;
      const monthOrders = (agg.month_orders || 0) + (tabAgg.month_count || 0);
      const legacy = {
        todayCents, todayOrders,
        weekCents, weekOrders,
        monthCents, monthOrders,
        avgTicketCents: monthOrders ? Math.round(monthCents / monthOrders) : 0,
        pendingCount: agg.pending || 0,
        salonTodayCents: tabAgg.today_cents,
        salonTodayCount: tabAgg.today_count || 0,
        daily,
        topProducts: topProducts.map((t) => ({ name: t.name, qty: t.qty, totalCents: t.total_cents })),
      };
        const month = validMonth(url.searchParams.get('month')) || currentMonthKey(tz);
        const compareMonth = validMonth(url.searchParams.get('compare')) || shiftMonth(month, -1);
        const anterior = shiftMonth(month, -1);
        const [summary, previous, outro] = await Promise.all([
          financeSummary(db, store.id, month), financeSummary(db, store.id, anterior),
          compareMonth === anterior ? null : financeSummary(db, store.id, compareMonth),
        ]);
        const compareSummary = outro || previous;
        const catMap = new Map();
        for (const c of summary.expensesByCategory) catMap.set(c.category, { category: c.category, currentCents: c.totalCents, compareCents: 0 });
        for (const c of compareSummary.expensesByCategory) {
          const row = catMap.get(c.category) || { category: c.category, currentCents: 0, compareCents: 0 };
          row.compareCents = c.totalCents;
          catMap.set(c.category, row);
        }
        const comparison = {
          month: compareMonth,
          summary: compareSummary,
          expensesDiffCents: summary.expensesCents - compareSummary.expensesCents,
          revenueDiffCents: summary.revenueCents - compareSummary.revenueCents,
          resultDiffCents: summary.resultCents - compareSummary.resultCents,
          categories: [...catMap.values()]
            .map((c) => ({ ...c, diffCents: c.currentCents - c.compareCents }))
            .sort((a, b) => Math.abs(b.diffCents) - Math.abs(a.diffCents)),
        };
        return json(200, { ...legacy, month, summary, previous, comparison });
      }
      return fail(404, 'Rota do financeiro não encontrada.', 'not_found');
    }

    if (rest[0] === 'inventory') {
      const view = (r) => ({ id: r.id, name: r.name, qty: r.qty, unit: r.unit, minQty: r.min_qty, costCents: r.cost_cents || 0, low: r.qty <= r.min_qty });
      if (method === 'GET') {
        const rows = await all(db, 'SELECT * FROM inventory_items WHERE establishment_id = ? ORDER BY name', store.id);
        return json(200, { items: rows.map(view) });
      }
      if (method === 'POST' && rest.length === 1) {
        const info = await run(db, 'INSERT INTO inventory_items (establishment_id, name, qty, unit, min_qty, cost_cents) VALUES (?, ?, ?, ?, ?, ?)',
          store.id, str(body.name, 80), Number(body.qty) || 0, str(body.unit, 10) || 'un', Number(body.minQty) || 0,
          intIn(body.costCents, 0, 100000000, 0));
        return json(201, { id: lastId(info) });
      }
      const item = await one(db, 'SELECT * FROM inventory_items WHERE id = ? AND establishment_id = ?', Number(rest[1]), store.id);
      if (!item) return fail(404, 'Item de estoque não encontrado nesta loja.', 'not_found');
      if (method === 'POST' && rest[2] === 'adjust') {
        const next = Math.max(0, item.qty + (Number(body.delta) || 0));
        await run(db, 'UPDATE inventory_items SET qty = ? WHERE id = ?', next, item.id);
        return json(200, { item: view({ ...item, qty: next }) });
      }
      if (method === 'PUT') {
        await run(db, 'UPDATE inventory_items SET name = ?, qty = ?, unit = ?, min_qty = ?, cost_cents = ? WHERE id = ?',
          str(body.name, 80) || item.name, Number(body.qty ?? item.qty), str(body.unit, 10) || item.unit, Number(body.minQty ?? item.min_qty),
          intIn(body.costCents, 0, 100000000, item.cost_cents || 0), item.id);
        return json(200, { ok: true });
      }
      if (method === 'DELETE') { await run(db, 'DELETE FROM inventory_items WHERE id = ?', item.id); return json(200, { ok: true }); }
    }

    if (rest[0] === 'shopping') {
      const view = (r) => ({
        id: r.id, name: r.name, qty: r.qty, unit: r.unit, bought: !!r.bought, createdAt: r.created_at,
        estimatedPriceCents: r.estimated_price_cents || 0, paidPriceCents: r.paid_price_cents || 0,
        boughtAt: r.bought_at || '',
      });
      if (method === 'GET') {
        const rows = await all(db, 'SELECT * FROM shopping_items WHERE establishment_id = ? ORDER BY bought, id DESC', store.id);
        return json(200, { items: rows.map(view) });
      }
      if (method === 'POST' && rest[1] === 'from-low-stock') {
        const low = await all(db, 'SELECT * FROM inventory_items WHERE establishment_id = ? AND qty <= min_qty', store.id);
        const existing = await all(db, 'SELECT name FROM shopping_items WHERE establishment_id = ? AND bought = 0', store.id);
        const existingNames = new Set(existing.map((r) => r.name));
        const stmts = low.filter((item) => !existingNames.has(item.name)).map((item) => {
          const qty = Math.max(1, item.min_qty - item.qty + 1);
          return [
            'INSERT INTO shopping_items (establishment_id, name, qty, unit, bought, estimated_price_cents, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)',
            store.id, item.name, qty, item.unit, Math.round((item.cost_cents || 0) * qty), nowIso(),
          ];
        });
        await batch(db, stmts);
        return json(200, { added: stmts.length });
      }
      if (method === 'POST' && rest.length === 1) {
        const info = await run(db, 'INSERT INTO shopping_items (establishment_id, name, qty, unit, bought, estimated_price_cents, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)',
          store.id, str(body.name, 80), Number(body.qty) || 1, str(body.unit, 10) || 'un',
          intIn(body.estimatedPriceCents, 0, 100000000, 0), nowIso());
        return json(201, { id: lastId(info) });
      }
      const item = await one(db, 'SELECT * FROM shopping_items WHERE id = ? AND establishment_id = ?', Number(rest[1]), store.id);
      if (!item) return fail(404, 'Item da lista não encontrado nesta loja.', 'not_found');
      if (method === 'POST' && rest[2] === 'buy') {
        // Recompra não duplica despesa nem entrada de estoque: 409.
        if (item.bought) return fail(409, 'Este item já foi marcado como comprado.', 'already_bought');
        const paidPriceCents = intIn(body.paidPriceCents, 0, 100000000, 0);
        const generateExpense = body.generateExpense !== false;
        const addToStock = body.addToStock !== false;
        const boughtAt = nowIso();
        await run(db, 'UPDATE shopping_items SET bought = 1, paid_price_cents = ?, bought_at = ? WHERE id = ?',
          paidPriceCents, boughtAt, item.id);
        let expenseId = null;
        if (generateExpense && paidPriceCents > 0) {
          const tz = env.TZ_NAME || 'America/Sao_Paulo';
          const info = await run(db, `INSERT INTO finance_entries (establishment_id, kind, category, description, amount_cents, entry_date, source, shopping_item_id, created_at)
            VALUES (?, 'despesa', 'Ingredientes/Mercado', ?, ?, ?, 'lista_mercado', ?, ?)`,
            store.id, `Compra na lista de mercado: ${item.name}`, paidPriceCents,
            dayKey(boughtAt, tz), item.id, boughtAt);
          expenseId = lastId(info);
        }
        let inventoryItem = null;
        if (addToStock) {
          const unitCost = paidPriceCents > 0 && item.qty > 0 ? Math.round(paidPriceCents / item.qty) : 0;
          const existingInv = await one(db, 'SELECT * FROM inventory_items WHERE establishment_id = ? AND lower(name) = lower(?)', store.id, item.name);
          if (existingInv) {
            await run(db, 'UPDATE inventory_items SET qty = ?, cost_cents = ? WHERE id = ?',
              existingInv.qty + item.qty, unitCost || existingInv.cost_cents || 0, existingInv.id);
            inventoryItem = { id: existingInv.id, name: existingInv.name, qty: existingInv.qty + item.qty, unit: existingInv.unit, costCents: unitCost || existingInv.cost_cents || 0 };
          } else {
            const info = await run(db, 'INSERT INTO inventory_items (establishment_id, name, qty, unit, min_qty, cost_cents) VALUES (?, ?, ?, ?, 0, ?)',
              store.id, item.name, item.qty, item.unit, unitCost);
            inventoryItem = { id: lastId(info), name: item.name, qty: item.qty, unit: item.unit, costCents: unitCost };
          }
        }
        await auth.audit(db, store.id, 'shopping_item_bought', `${item.name} ${paidPriceCents}`);
        const fresh = await one(db, 'SELECT * FROM shopping_items WHERE id = ?', item.id);
        return json(200, { item: view(fresh), expenseId, inventoryItem });
      }
      if (method === 'PUT') {
        const bought = body.bought === undefined ? !!item.bought : !!body.bought;
        await run(db, `UPDATE shopping_items SET name = ?, qty = ?, unit = ?, bought = ?,
          estimated_price_cents = ?, paid_price_cents = ?, bought_at = ? WHERE id = ?`,
          str(body.name, 80) || item.name, Number(body.qty ?? item.qty), str(body.unit, 10) || item.unit,
          bought ? 1 : 0,
          intIn(body.estimatedPriceCents, 0, 100000000, item.estimated_price_cents || 0),
          intIn(body.paidPriceCents, 0, 100000000, item.paid_price_cents || 0),
          bought ? (item.bought_at || nowIso()) : '', item.id);
        return json(200, { ok: true });
      }
      if (method === 'DELETE') { await run(db, 'DELETE FROM shopping_items WHERE id = ?', item.id); return json(200, { ok: true }); }
    }

    // --- salão: mesas e comandas (só dono, isolamento por loja) ---
    if (rest[0] === 'salon' || rest[0] === 'tables' || rest[0] === 'tabs') {
      const tz = env.TZ_NAME || 'America/Sao_Paulo';
      if (method === 'GET' && rest[0] === 'salon' && rest.length === 1) {
        return json(200, await salonView(db, store, tz));
      }
      if (rest[0] === 'tables') {
        if (method === 'POST' && rest[1] === 'setup') {
          const count = intIn(body.count, 1, 50, 8);
          const before = await one(db, 'SELECT COUNT(*) AS n FROM dining_tables WHERE establishment_id = ?', store.id);
          await batch(db, Array.from({ length: count }, (_, i) => [
            'INSERT OR IGNORE INTO dining_tables (establishment_id, name, seats, sort, created_at) VALUES (?, ?, 0, ?, ?)',
            store.id, `Mesa ${i + 1}`, i + 1, nowIso(),
          ]));
          const after = await one(db, 'SELECT COUNT(*) AS n FROM dining_tables WHERE establishment_id = ?', store.id);
          await auth.audit(db, store.id, 'tables_setup', `${after.n - before.n} mesa(s) criada(s)`);
          return json(201, { created: after.n - before.n, ...(await salonView(db, store, tz)) });
        }
        if (method === 'POST' && rest.length === 1) {
          const name = str(body.name, 40);
          if (!name) return fail(400, 'Nome/número da mesa é obrigatório.');
          const total = await one(db, 'SELECT COUNT(*) AS n FROM dining_tables WHERE establishment_id = ?', store.id);
          if (total.n >= 200) return fail(409, 'Limite de mesas da loja atingido.', 'table_limit');
          const dup = await one(db, 'SELECT id FROM dining_tables WHERE establishment_id = ? AND lower(name) = lower(?)', store.id, name);
          if (dup) return fail(409, 'Já existe uma mesa com esse nome nesta loja.', 'table_exists');
          const seats = intIn(body.seats, 0, 50, 0);
          const info = await run(db, 'INSERT INTO dining_tables (establishment_id, name, seats, sort, created_at) VALUES (?, ?, ?, ?, ?)',
            store.id, name, seats, intIn(body.sort, 0, 999, total.n + 1), nowIso());
          await auth.audit(db, store.id, 'table_created', name);
          return json(201, { id: lastId(info), name, seats });
        }
        const table = await one(db, 'SELECT * FROM dining_tables WHERE id = ? AND establishment_id = ?', Number(rest[1]), store.id);
        if (!table) return fail(404, 'Mesa não encontrada nesta loja.', 'not_found');
        if (method === 'DELETE' && rest.length === 2) {
          const open = await one(db, "SELECT COUNT(*) AS n FROM tabs WHERE table_id = ? AND status = 'aberta'", table.id);
          if (open.n > 0) return fail(409, 'Esta mesa tem comanda aberta. Feche ou transfira a comanda antes de excluir a mesa.', 'table_busy');
          await run(db, 'DELETE FROM dining_tables WHERE id = ?', table.id);
          await auth.audit(db, store.id, 'table_deleted', table.name);
          return json(200, { ok: true });
        }
        if (method === 'PUT' && rest[2] === 'occupied' && rest.length === 3) {
          if (typeof body.occupied !== 'boolean') return fail(400, 'Informe se a mesa está ocupada (true) ou desocupada (false).', 'occupied_invalid');
          if (!body.occupied) {
            // Desocupar com comanda aberta com itens NUNCA perde itens em
            // silêncio: recusa e orienta fechar/cancelar a comanda antes.
            // Comanda aberta vazia é cancelada (nada a perder) e libera.
            const openTabs = await all(db, "SELECT id FROM tabs WHERE table_id = ? AND status = 'aberta'", table.id);
            for (const t of openTabs) {
              const items = await one(db, 'SELECT COUNT(*) AS n FROM tab_items WHERE tab_id = ?', t.id);
              if (items.n > 0) {
                return fail(409, `A ${table.name} tem comanda aberta com itens. Feche a comanda (recebendo o pagamento) ou cancele antes de marcar desocupada — nada foi alterado.`, 'table_has_open_tab');
              }
            }
            for (const t of openTabs) {
              await run(db, "UPDATE tabs SET status = 'cancelada', closed_at = ? WHERE id = ?", nowIso(), t.id);
              await auth.audit(db, store.id, 'tab_cancelled', `#${t.id} (mesa desocupada sem itens)`);
            }
          }
          await run(db, 'UPDATE dining_tables SET occupied = ? WHERE id = ?', body.occupied ? 1 : 0, table.id);
          await auth.audit(db, store.id, body.occupied ? 'table_occupied' : 'table_freed', table.name);
          return json(200, await salonView(db, store, tz));
        }
      }
      if (rest[0] === 'tabs') {
        const ownTable = async (tableId) => {
          if (tableId === null || tableId === undefined || tableId === '') return { table: null };
          const table = await one(db, 'SELECT * FROM dining_tables WHERE id = ? AND establishment_id = ?', Number(tableId), store.id);
          return table ? { table } : { error: fail(404, 'Mesa não encontrada nesta loja.', 'not_found') };
        };
        if (method === 'POST' && rest.length === 1) {
          const { table, error } = await ownTable(body.tableId);
          if (error) return error;
          const info = await run(db, `INSERT INTO tabs (establishment_id, table_id, table_name, customer_name, status, opened_at)
            VALUES (?, ?, ?, ?, 'aberta', ?)`,
            store.id, table ? table.id : null, table ? table.name : '', str(body.customerName, 80), nowIso());
          const tab = await one(db, 'SELECT * FROM tabs WHERE id = ?', lastId(info));
          if (table) await run(db, 'UPDATE dining_tables SET occupied = 1 WHERE id = ?', table.id);
          await auth.audit(db, store.id, 'tab_opened', `#${tab.id} ${table ? table.name : 'balcão'}`);
          return json(201, { tab: await tabView(db, tab) });
        }
        const tab = await one(db, 'SELECT * FROM tabs WHERE id = ? AND establishment_id = ?', Number(rest[1]), store.id);
        if (!tab) return fail(404, 'Comanda não encontrada nesta loja.', 'not_found');
        if (method === 'GET' && rest.length === 2) return json(200, { tab: await tabView(db, tab) });
        const closedError = tab.status !== 'aberta'
          ? fail(409, 'Esta comanda já foi encerrada e não aceita alterações.', 'tab_closed') : null;
        const freshTab = async () => tabView(db, await one(db, 'SELECT * FROM tabs WHERE id = ?', tab.id));
        if (method === 'POST' && rest[2] === 'items' && rest.length === 3) {
          if (closedError) return closedError;
          // Preço SEMPRE do cardápio da loja; qualquer preço enviado é ignorado.
          const product = await one(db, 'SELECT * FROM products WHERE id = ? AND establishment_id = ?', Number(body.productId), store.id);
          if (!product || !product.available) return fail(400, 'Produto não disponível nesta loja.', 'product_unavailable');
          const qty = intIn(body.qty, 1, 50, 1);
          const addons = [];
          let addonsTotal = 0;
          for (const ad of Array.isArray(body.addons) ? body.addons : []) {
            const addon = await one(db, 'SELECT * FROM addons WHERE id = ? AND product_id = ?', Number(ad.addonId), product.id);
            if (!addon) return fail(400, 'Adicional inválido para este produto.', 'addon_invalid');
            if (Number(ad.qty) > addon.max_qty) return fail(400, `Quantidade do adicional "${addon.name}" acima do máximo (${addon.max_qty}).`, 'addon_qty');
            const aq = intIn(ad.qty, 1, addon.max_qty, 1);
            addons.push({ name: addon.name, priceCents: addon.price_cents, qty: aq });
            addonsTotal += addon.price_cents * aq;
          }
          const lineTotal = (product.price_cents + addonsTotal) * qty;
          const info = await run(db, `INSERT INTO tab_items (tab_id, product_id, product_name, unit_price_cents, qty, line_total_cents, note, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            tab.id, product.id, product.name, product.price_cents, qty, lineTotal, str(body.note, 200), nowIso());
          const itemId = lastId(info);
          if (addons.length) {
            await batch(db, addons.map((a) => [
              'INSERT INTO tab_item_addons (tab_item_id, addon_name, price_cents, qty) VALUES (?, ?, ?, ?)',
              itemId, a.name, a.priceCents, a.qty,
            ]));
          }
          await recalcTabTotal(db, tab.id);
          await auth.audit(db, store.id, 'tab_item_added', `#${tab.id} ${qty}x ${product.name}`);
          return json(201, { tab: await freshTab() });
        }
        if (method === 'PUT' && rest[2] === 'items' && rest.length === 4) {
          if (closedError) return closedError;
          const item = await one(db, 'SELECT * FROM tab_items WHERE id = ? AND tab_id = ?', Number(rest[3]), tab.id);
          if (!item) return fail(404, 'Item não encontrado nesta comanda.', 'not_found');
          const qty = Number(body.qty);
          if (!Number.isInteger(qty) || qty < 0 || qty > 50) return fail(400, 'Quantidade inválida. Use de 0 (remove o item) a 50.', 'qty_invalid');
          if (qty === 0) {
            await run(db, 'DELETE FROM tab_items WHERE id = ?', item.id);
            await auth.audit(db, store.id, 'tab_item_removed', `#${tab.id} ${item.product_name}`);
          } else {
            // Total da linha recalculado no servidor: preço unitário e
            // adicionais já lançados (preço do navegador é ignorado).
            const addons = await one(db, 'SELECT COALESCE(SUM(price_cents * qty), 0) AS total FROM tab_item_addons WHERE tab_item_id = ?', item.id);
            await run(db, 'UPDATE tab_items SET qty = ?, line_total_cents = ? WHERE id = ?',
              qty, (item.unit_price_cents + addons.total) * qty, item.id);
            await auth.audit(db, store.id, 'tab_item_qty', `#${tab.id} ${item.product_name} -> ${qty}x`);
          }
          await recalcTabTotal(db, tab.id);
          return json(200, { tab: await freshTab() });
        }
        if (method === 'DELETE' && rest[2] === 'items' && rest.length === 4) {
          if (closedError) return closedError;
          const item = await one(db, 'SELECT * FROM tab_items WHERE id = ? AND tab_id = ?', Number(rest[3]), tab.id);
          if (!item) return fail(404, 'Item não encontrado nesta comanda.', 'not_found');
          await run(db, 'DELETE FROM tab_items WHERE id = ?', item.id);
          await recalcTabTotal(db, tab.id);
          await auth.audit(db, store.id, 'tab_item_removed', `#${tab.id} ${item.product_name}`);
          return json(200, { tab: await freshTab() });
        }
        if (method === 'POST' && rest[2] === 'transfer') {
          if (closedError) return closedError;
          const { table, error } = await ownTable(body.tableId);
          if (error) return error;
          const previousTableId = tab.table_id;
          await run(db, 'UPDATE tabs SET table_id = ?, table_name = ? WHERE id = ?', table ? table.id : null, table ? table.name : '', tab.id);
          await syncTableOccupied(db, previousTableId);
          if (table) await run(db, 'UPDATE dining_tables SET occupied = 1 WHERE id = ?', table.id);
          await auth.audit(db, store.id, 'tab_transferred', `#${tab.id} -> ${table ? table.name : 'balcão'}`);
          return json(200, { tab: await freshTab() });
        }
        if (method === 'POST' && rest[2] === 'close') {
          if (closedError) return closedError;
          const paymentMethod = str(body.paymentMethod, 20).toLowerCase();
          if (!TAB_PAYMENT_METHODS.includes(paymentMethod)) return fail(400, 'Forma de pagamento inválida. Escolha Pix, dinheiro ou cartão.', 'payment_invalid');
          const itemsCount = await one(db, 'SELECT COUNT(*) AS n FROM tab_items WHERE tab_id = ?', tab.id);
          if (!itemsCount.n) return fail(409, 'Comanda sem itens: adicione itens ou cancele a comanda.', 'tab_empty');
          const total = await recalcTabTotal(db, tab.id);
          // Pix/cartão aqui é registro do pagamento recebido no balcão,
          // não cobrança automática pelo gateway.
          await run(db, "UPDATE tabs SET status = 'fechada', payment_method = ?, total_cents = ?, closed_at = ? WHERE id = ?",
            paymentMethod, total, nowIso(), tab.id);
          await syncTableOccupied(db, tab.table_id);
          await auth.audit(db, store.id, 'tab_closed', `#${tab.id} ${paymentMethod} ${total}`);
          return json(200, { tab: await freshTab() });
        }
        if (method === 'POST' && rest[2] === 'cancel') {
          if (closedError) return closedError;
          await run(db, "UPDATE tabs SET status = 'cancelada', closed_at = ? WHERE id = ?", nowIso(), tab.id);
          await syncTableOccupied(db, tab.table_id);
          await auth.audit(db, store.id, 'tab_cancelled', `#${tab.id}`);
          return json(200, { tab: await freshTab() });
        }
      }
      return fail(404, 'Rota do salão não encontrada.', 'not_found');
    }

    if (method === 'GET' && rest[0] === 'audit') {
      const rows = await all(db, 'SELECT * FROM audit_log WHERE establishment_id = ? ORDER BY id DESC LIMIT 50', store.id);
      return json(200, { entries: rows.map((r) => ({ id: r.id, action: r.action, detail: r.detail, createdAt: r.created_at })) });
    }
  }

  return fail(404, 'Rota da API não encontrada.', 'not_found');
}
