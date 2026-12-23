'use strict';
/* Cardápio do cliente: lojas, cardápio com visual realista do produto,
   carrinho, checkout com pagamento, acompanhamento por código e
   avaliação pós-entrega. */

const app = document.getElementById('app');
const footer = document.getElementById('footer');
const sheetBackdrop = document.getElementById('sheetBackdrop');
const sheetContent = document.getElementById('sheetContent');

/* Taxa de serviço fixa de R$ 0,99 por pedido (o servidor recalcula e
   confirma no total; aqui é só a exibição no fechamento). */
const SERVICE_FEE_CENTS = 99;

const state = {
  config: null,
  store: null,
  menu: null,
  cart: [], // {product, qty, addons:[{addon, qty}], note}
  search: '',
  productView: null,
  trackTimer: null,
};

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function money(cents) {
  return (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
function imageUrl(image) {
  if (!image) return '/cliente/assets/placeholder-drink.svg';
  const m = /^upload:(\d+)$/.exec(image);
  if (m) return `/api/uploads/${m[1]}`;
  return `/cliente/assets/${image}`;
}
/* Fotos de demonstração de pizza: produto de pizzaria SEM foto própria
   mostra a imagem do sabor pelo nome, só na exibição (nada muda nos
   dados da loja). A foto enviada pelo dono tem prioridade e substitui
   na hora. As imagens vivem embutidas em pizza-images.js (texto) e só
   são carregadas quando a loja é pizzaria. */
const DEMO_PIZZA_IMAGES = [
  [/chocolate|prestigio|nutella|doce|morango|banana|brigadeiro/, 'doce'],
  [/queijo/, 'queijos'],
  [/calabresa|pepperoni|baiana|bacon/, 'calabresa'],
  [/portuguesa|frango|presunto|milho|lombo|carne de sol|file|moda/, 'portuguesa'],
  [/mussarela|marguerita|margherita|napolitana/, 'mussarela'],
];
let pizzaImagesPromise = null;
function demoPizzaData(key) {
  return (window.DEMO_PIZZA_DATA && window.DEMO_PIZZA_DATA[key]) || null;
}
function ensurePizzaImages() {
  if (window.DEMO_PIZZA_DATA) return Promise.resolve();
  if (!pizzaImagesPromise) {
    pizzaImagesPromise = new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = '/cliente/pizza-images.js?v=20261223a';
      script.onload = () => resolve();
      script.onerror = () => resolve();
      document.head.appendChild(script);
    });
  }
  return pizzaImagesPromise;
}
function menuNeedsPizzaImages(menu) {
  const store = menu.store || {};
  if (store.kind === 'pizzaria' || /pizza/.test(plainText(store.name))) return true;
  return (menu.categories || []).some((cat) => /pizza/.test(plainText(cat.name))
    || cat.products.some((p) => !p.image && /pizza/.test(plainText(p.name))));
}
function plainText(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
function productImageUrl(product, categoryName) {
  if (product && product.image) return imageUrl(product.image);
  const name = plainText(product && product.name);
  const cat = plainText(categoryName);
  const store = state.store || {};
  const isPizzeria = store.kind === 'pizzaria' || /pizza/.test(plainText(store.name)) || /pizza/.test(cat) || /pizza/.test(name);
  if (isPizzeria) {
    if (/bebida|refrigerante|suco|agua|cerveja/.test(cat) || /refrigerante|suco|agua mineral|cerveja/.test(name)) {
      return /refrigerante/.test(name) ? '/cliente/assets/refrigerante.jpg' : '/cliente/assets/placeholder-drink.svg';
    }
    for (const [pattern, key] of DEMO_PIZZA_IMAGES) {
      if (pattern.test(name)) return demoPizzaData(key) || '/cliente/assets/placeholder-drink.svg';
    }
    if (/doce/.test(cat)) return demoPizzaData('doce') || '/cliente/assets/placeholder-drink.svg';
    return demoPizzaData('generica') || '/cliente/assets/placeholder-drink.svg';
  }
  return imageUrl(product && product.image);
}
function categoryNameOf(productId) {
  for (const cat of (state.menu ? state.menu.categories : [])) {
    if (cat.products.some((p) => p.id === productId)) return cat.name;
  }
  return '';
}
/* Tema de cores da loja: vem do payload público (store.theme) e é aplicado
   nas variáveis CSS da página. 'atual' é a identidade padrão. */
const THEME_VARS = {
  atual: { '--accent': '#ff7a1a', '--accent-2': '#ffb347', '--glass': 'rgba(24, 16, 10, 0.55)', '--glass-strong': 'rgba(24, 16, 10, 0.78)', '--on-accent': '#1c0f04' },
  'padrao-azul': { '--accent': '#2563eb', '--accent-2': '#7dd3fc', '--glass': 'rgba(8, 18, 38, 0.58)', '--glass-strong': 'rgba(8, 18, 38, 0.82)', '--on-accent': '#ffffff' },
  'acai-roxo': { '--accent': '#7c3aed', '--accent-2': '#d8b4fe', '--glass': 'rgba(26, 10, 44, 0.58)', '--glass-strong': 'rgba(26, 10, 44, 0.82)', '--on-accent': '#ffffff' },
  'hamburguer-laranja': { '--accent': '#ea580c', '--accent-2': '#fcd34d', '--glass': 'rgba(32, 16, 4, 0.58)', '--glass-strong': 'rgba(32, 16, 4, 0.82)', '--on-accent': '#1c0f04' },
  'hotdog-vermelho': { '--accent': '#dc2626', '--accent-2': '#fca5a5', '--glass': 'rgba(38, 8, 8, 0.58)', '--glass-strong': 'rgba(38, 8, 8, 0.82)', '--on-accent': '#ffffff' },
};
function applyStoreTheme(store) {
  const vars = THEME_VARS[store && store.theme] || THEME_VARS.atual;
  for (const [name, value] of Object.entries(vars)) {
    document.documentElement.style.setProperty(name, value);
  }
  document.documentElement.dataset.theme = (store && store.theme) || 'atual';
}
async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo deu errado. Tente de novo.');
  return data;
}
function openSheet(html) {
  sheetContent.innerHTML = html;
  sheetBackdrop.hidden = false;
  document.body.style.overflow = 'hidden';
}
function closeSheet() {
  sheetBackdrop.hidden = true;
  document.body.style.overflow = '';
  if (state.productView) { state.productView.dispose(); state.productView = null; }
  if (state.trackTimer) { clearInterval(state.trackTimer); state.trackTimer = null; }
}
document.getElementById('sheetClose').addEventListener('click', closeSheet);
sheetBackdrop.addEventListener('click', (e) => { if (e.target === sheetBackdrop) closeSheet(); });
document.getElementById('trackOpen').addEventListener('click', () => openTrackForm());

/* ---------- roteamento ---------- */
function route() {
  const parts = location.pathname.split('/').filter(Boolean);
  if (parts[0] === 'loja' && parts[1] && parts[2] === 'avaliar' && parts[3]) {
    return renderReview(parts[1], parts[3]);
  }
  if (parts[0] === 'loja' && parts[1]) return renderMenu(parts[1]);
  return renderStoreList();
}

/* ---------- lista de lojas ---------- */
async function renderStoreList() {
  applyStoreTheme(null);
  footer.textContent = 'Cardápio Digital';
  app.innerHTML = '<div class="loading">Carregando lojas…</div>';
  try {
    const { stores } = await api('/api/stores');
    if (!stores.length) {
      app.innerHTML = '<div class="glass">Nenhuma loja disponível no momento.</div>';
      return;
    }
    app.innerHTML = `
      <div class="glass">
        <h1 style="margin:0 0 6px">Peça direto com a loja</h1>
        <p style="margin:0;color:var(--ink-dim)">Sem comissão de aplicativo: o pedido vai direto para o WhatsApp do estabelecimento.</p>
      </div>
      <div class="store-list">
        ${stores.map((s) => `
          <a class="store-card" href="/loja/${esc(s.slug)}">
            ${s.logoUrl ? `<img class="store-logo" src="${esc(s.logoUrl)}" alt="">` : ''}
            <h3>${esc(s.name)}</h3>
            <p>${esc(s.tagline || '')}</p>
            <div class="meta-row" style="margin-top:10px">
              <span class="chip ${s.isOpen ? 'open' : 'closed'}">${s.isOpen ? 'Aberta agora' : 'Fechada'}</span>
              <span class="chip">Entrega ${money(s.deliveryFeeCents)}</span>
              <span class="chip">${s.etaMin}–${s.etaMax} min</span>
              ${s.rating.count ? `<span class="chip">★ ${s.rating.average.toFixed(1)} (${s.rating.count})</span>` : ''}
            </div>
          </a>`).join('')}
      </div>`;
  } catch (err) {
    app.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
  }
}

/* ---------- cardápio ---------- */
async function renderMenu(slug) {
  app.innerHTML = '<div class="loading">Carregando cardápio…</div>';
  state.cart = loadCart(slug);
  try {
    const menu = await api(`/api/stores/${encodeURIComponent(slug)}/menu`);
    state.menu = menu;
    state.store = menu.store;
    applyStoreTheme(menu.store);
    footer.textContent = `${menu.store.name} · cardápio digital`;
    drawMenu();
    if (menuNeedsPizzaImages(menu) && !window.DEMO_PIZZA_DATA) {
      ensurePizzaImages().then(() => { if (state.menu === menu) drawMenu(); });
    }
  } catch (err) {
    app.innerHTML = `<div class="glass"><h1 style="margin-top:0">Cardápio indisponível</h1><p>${esc(err.message)}</p><p><a href="/" style="color:var(--accent-2)">Ver outras lojas</a></p></div>`;
  }
}

function loadCart(slug) {
  try { return JSON.parse(localStorage.getItem(`cart:${slug}`) || '[]'); } catch { return []; }
}
function saveCart() {
  if (state.store) localStorage.setItem(`cart:${state.store.slug}`, JSON.stringify(state.cart));
}

function drawMenu() {
  const s = state.store;
  const q = state.search.trim().toLowerCase();
  const cats = state.menu.categories.map((cat) => ({
    ...cat,
    products: cat.products.filter((p) => !q || p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q)),
  })).filter((cat) => cat.products.length);

  app.innerHTML = `
    ${storeHero(s)}
    ${s.isOpen ? '' : '<div class="closed-banner" role="status">A loja está fechada no momento. Você pode ver o cardápio, mas os pedidos voltam quando ela abrir.</div>'}
    <input class="search" id="search" type="search" placeholder="Buscar no cardápio…" value="${esc(state.search)}">
    ${cats.length ? cats.map((cat) => `
      <h2 class="cat-title">${esc(cat.name)}</h2>
      <div class="product-grid ${s.productLayout === 'grade' ? 'layout-grade' : 'layout-lista'}">
        ${cat.products.map((p) => `
          <button class="product-card ${p.available ? '' : 'unavailable'}" type="button" data-product="${p.id}" ${p.available ? '' : 'disabled'}>
            <img src="${esc(productImageUrl(p, cat.name))}" alt="${esc(p.name)}" loading="lazy">
            <span class="info">
              <h3>${esc(p.name)}</h3>
              <p>${esc(p.description)}</p>
              <div class="price">${money(p.priceCents)}${p.available ? '' : ' · indisponível'}</div>
            </span>
          </button>`).join('')}
      </div>`).join('') : '<div class="glass">Nenhum item encontrado.</div>'}
    <button class="cart-bar" id="cartBar" type="button" hidden></button>`;

  const search = document.getElementById('search');
  search.addEventListener('input', () => {
    state.search = search.value;
    drawMenu();
    const el = document.getElementById('search');
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  });
  app.querySelectorAll('[data-product]').forEach((btn) => {
    btn.addEventListener('click', () => openProduct(Number(btn.dataset.product)));
  });
  updateCartBar();
}


/* ---------- topo padrão da loja ----------
   Capa com foto de comida borrada, logo/nome em destaque, slogan, barra
   de informações translúcida e divisor "Nosso Cardápio". É o padrão de
   toda loja; o dono muda capa, logo, slogan, horário e chamada a
   qualquer momento na personalização da loja. Loja sem
   capa/logo/slogan ganha o padrão do segmento — nunca fica vazia. */
const KIND_COVER = {
  hamburgueria: '/cliente/assets/smash.jpg',
  restaurante: '/cliente/assets/duplo.jpg',
  outro: '/cliente/assets/combo.jpg',
};
const KIND_SLOGAN = {
  hamburgueria: 'Sabor de verdade, direto da chapa',
  pizzaria: 'Sabor em cada fatia',
  restaurante: 'Comida feita com capricho',
  outro: 'Peça sem sair de casa',
};
function storeHero(s) {
  const cover = s.coverUrl || (s.kind === 'pizzaria' ? (demoPizzaData('generica') || KIND_COVER.outro) : KIND_COVER[s.kind]) || KIND_COVER.outro;
  const slogan = (s.tagline || '').trim() || KIND_SLOGAN[s.kind] || KIND_SLOGAN.outro;
  const hours = (s.openingHours || '').trim();
  const call = (s.heroCall || '').trim() || 'Peça já a sua!';
  const deliveryText = s.deliveryFeeCents
    ? `Entrega ${money(s.deliveryFeeCents)}${s.freeAboveCents ? ` · grátis acima de ${money(s.freeAboveCents)}` : ''}`
    : 'Entrega grátis';
  return `
    <section class="store-hero">
      <img class="hero-cover" src="${esc(cover)}" alt="" fetchpriority="high" decoding="async">
      <div class="hero-shade" aria-hidden="true"></div>
      <div class="hero-body">
        ${s.logoUrl ? `<img class="hero-logo" src="${esc(s.logoUrl)}" alt="Logo de ${esc(s.name)}">` : ''}
        <h1 class="hero-name">${esc(s.name)}</h1>
        <p class="hero-slogan">${esc(slogan)}</p>
        <div class="hero-info">
          <div class="hero-info-block">
            <span class="hero-info-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></span>
            <span><small>Funcionamento</small><strong>${esc(hours || (s.isOpen ? 'Aberta agora' : 'Fechada no momento'))}</strong>${hours ? `<em class="${s.isOpen ? 'ok' : 'closed'}">${s.isOpen ? 'Aberta agora' : 'Fechada no momento'}</em>` : ''}</span>
          </div>
          <div class="hero-info-block">
            <span class="hero-info-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17h2l2-6h8l3 4h3"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/><path d="M9 18h6M13 7h4l2 4"/></svg></span>
            <span><small>Entrega rápida e segura</small><strong>${s.etaMin}–${s.etaMax} min</strong><em>${esc(deliveryText)}</em></span>
          </div>
          <div class="hero-info-block hero-call"><strong>${esc(call)}</strong></div>
        </div>
        ${s.rating.count ? `<p class="hero-rating">★ ${s.rating.average.toFixed(1)} (${s.rating.count} avaliações)</p>` : ''}
        ${s.address ? `<p class="hero-address">${esc(s.address)}</p>` : ''}
      </div>
    </section>
    <div class="menu-divider" aria-hidden="true"><span>Nosso Cardápio</span></div>`;
}

function findProduct(id) {
  for (const cat of state.menu.categories) {
    const p = cat.products.find((x) => x.id === id);
    if (p) return p;
  }
  return null;
}
function cartCount() { return state.cart.reduce((s, i) => s + i.qty, 0); }
function cartSubtotal() {
  return state.cart.reduce((s, i) => s + (i.product.priceCents + i.addons.reduce((a, x) => a + x.addon.priceCents * x.qty, 0)) * i.qty, 0);
}
function deliveryFee() {
  const s = state.store;
  const sub = cartSubtotal();
  return s.freeAboveCents > 0 && sub >= s.freeAboveCents ? 0 : s.deliveryFeeCents;
}
function updateCartBar() {
  const bar = document.getElementById('cartBar');
  if (!bar) return;
  const count = cartCount();
  if (!count || (state.store && !state.store.isOpen)) { bar.hidden = true; return; }
  bar.hidden = false;
  bar.innerHTML = `<span>Ver pedido (${count} ${count === 1 ? 'item' : 'itens'})</span><span>${money(cartSubtotal() + deliveryFee() + SERVICE_FEE_CENTS)}</span>`;
  bar.onclick = openCheckout;
}

/* ---------- produto + visual realista ----------
   Foto fotorrealista flutuando em fundo neutro cinza claro (como a
   referência da dona do produto), com profundidade: arrastar para os
   lados GIRA o produto de verdade — a base troca entre as fotos de
   ângulo do pack (frente/esquerda/direita) com crossfade, arrastar
   para baixo mostra o topo e para cima mostra o fundo, com pan
   reduzido acompanhando, inércia ao soltar, pinça/rolagem/botões de
   zoom e botão para voltar ao centro. Sem ângulos no pack (ou com
   foto própria do dono, foto única) vale o cartão flutuante: pan
   livre com inclinação, sem trocar a imagem. As camadas
   fotorrealistas dos adicionais CAEM de cima sobre o produto a cada
   unidade adicionada (3 ovos = 3 quedas escalonadas), sobem ao
   remover, e o modelo aumenta/diminui com o tamanho escolhido e com
   a quantidade de adicionais. O segmento é automático
   (loja/produto/categoria); foto própria do produto é a base e tem
   prioridade. As imagens de cada segmento vivem em
   visual-<segmento>.js (texto, data URI:
   { base, baseSobremesa?, angulos: { frente, esquerda, direita, topo,
   fundo }, camadas: { nome: dataURI } }) e só carregam ao abrir o
   produto — a abertura do cardápio não paga esse peso. */
const VISUAL_VERSION = '20261223b';
function segmentoDoProduto(product, categoryName) {
  const loja = state.store || {};
  const prod = plainText(product && product.name);
  const cat = plainText(categoryName);
  const nomeLoja = plainText(loja.name);
  const texto = `${prod} ${cat}`;
  if (/acai/.test(texto) || /acai/.test(nomeLoja) || loja.theme === 'acai-roxo') return 'acaiteria';
  if (/pizza/.test(texto)) return 'pizzaria';
  if ((product && product.modelKind === 'burger') || /burger|hamburg|smash|lanche/.test(texto)) return 'hamburgueria';
  if (/marmita|prato feito|almoco|refeicao|executivo/.test(texto)) return 'restaurante';
  if (loja.kind === 'pizzaria' || /pizza/.test(nomeLoja)) return 'pizzaria';
  if (loja.kind === 'hamburgueria') return 'hamburgueria';
  if (loja.kind === 'restaurante') return 'restaurante';
  return 'generico';
}
const CAMADAS_POR_SEGMENTO = {
  hamburgueria: [
    [/ovo/, 'ovo'], [/bacon/, 'bacon'],
    [/queijo|cheddar|mussarela|catupiry|requeijao/, 'queijo'],
    [/alface|tomate|salada/, 'alfaceTomate'], [/cebola/, 'cebola'],
    [/molho|maionese|barbecue|ketchup|mostarda/, 'molho'],
    [/oregano/, 'oregano'], [/batata frita|fritas|batata/, 'fritas'],
  ],
  pizzaria: [
    [/borda/, 'borda'], [/catupiry|requeijao|cream cheese/, 'catupiry'],
    [/calabresa|pepperoni|bacon|presunto|lombo|salame/, 'calabresa'],
    [/frango/, 'frango'], [/milho|ervilha/, 'milho'],
    [/queijo|mussarela|parmesao|cheddar|gorgonzola|provolone/, 'queijo'],
    [/oregano/, 'oregano'], [/batata frita|fritas|batata/, 'fritas'],
  ],
  acaiteria: [
    [/morango/, 'morango'], [/banana/, 'banana'],
    [/granola|aveia|pacoca|castanha|amendoim/, 'granola'],
    [/leite ninho|leite condensado|ninho|condensado/, 'leite'],
    [/chocolate|nutella|brigadeiro|calda|ovomaltine/, 'chocolate'],
  ],
  restaurante: [
    [/fritas|batata/, 'fritas'], [/ovo/, 'ovo'],
    [/salada|alface|tomate|vinagrete/, 'salada'], [/farofa/, 'farofa'],
    [/frango/, 'frango'],
  ],
  generico: [
    [/chocolate|nutella|brigadeiro/, 'chocolate'],
    [/fritas|batata/, 'fritas'], [/queijo|cheddar|mussarela/, 'queijo'],
  ],
};
function camadaDoAdicional(segmento, nomeAdicional) {
  const nome = plainText(nomeAdicional);
  for (const [padrao, camada] of (CAMADAS_POR_SEGMENTO[segmento] || [])) {
    if (padrao.test(nome)) return camada;
  }
  return null;
}
function ehAdicionalDeTamanho(nome) {
  return /tamanho/.test(nome)
    || /^(pequena|media|grande|familia|gigante|broto)\b/.test(nome)
    || /\b(pizza|acai|copo|porcao)\s+(pequena|media|grande|familia|gigante)\b/.test(nome);
}
function escalaPorMl(ml) {
  if (ml <= 300) return 0.86;
  if (ml <= 400) return 0.95;
  if (ml <= 500) return 1.04;
  if (ml <= 700) return 1.14;
  return 1.24;
}
/* O modelo aumenta ou diminui conforme a seleção: tamanho escolhido
   (inclusive adicional "Tamanho Média/Grande"), volume em ml, lanche
   simples/duplo/triplo e um crescimento suave por adicional empilhado. */
function escalaDoModelo(product, chosen) {
  let escala = 1;
  let escalaMl = null;
  let adicionais = 0;
  const nomeProduto = plainText(product.name);
  const mlProduto = /(\d{3,4})\s*ml/.exec(nomeProduto);
  if (mlProduto) escalaMl = escalaPorMl(Number(mlProduto[1]));
  if (/triplo/.test(nomeProduto)) escala *= 1.22;
  else if (/duplo/.test(nomeProduto)) escala *= 1.12;
  else if (/\bsimples\b/.test(nomeProduto)) escala *= 0.94;
  for (const addon of product.addons) {
    const qty = chosen[addon.id] || 0;
    if (!qty) continue;
    const nome = plainText(addon.name);
    const ml = /(\d{3,4})\s*ml/.exec(nome);
    if (ml) { escalaMl = escalaPorMl(Number(ml[1])); continue; }
    if (ehAdicionalDeTamanho(nome)) {
      if (/extra grande|gigante|familia/.test(nome)) escala *= 1.3;
      else if (/grande/.test(nome)) escala *= 1.2;
      else if (/media/.test(nome)) escala *= 1.02;
      else if (/pequena|broto/.test(nome)) escala *= 0.84;
      continue;
    }
    if (/carne extra|hamburguer extra|file extra|proteina extra/.test(nome)) escala *= 1 + 0.08 * qty;
    adicionais += qty;
  }
  if (escalaMl !== null) escala *= escalaMl;
  escala *= 1 + Math.min(0.14, adicionais * 0.02);
  return Math.max(0.72, Math.min(1.45, escala));
}
const visualPackPromises = {};
function ensureVisualPack(segmento) {
  if (window.VISUAL_REALISTA && window.VISUAL_REALISTA[segmento]) return Promise.resolve();
  if (!visualPackPromises[segmento]) {
    visualPackPromises[segmento] = new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = `/cliente/visual-${segmento}.js?v=${VISUAL_VERSION}`;
      script.onload = () => resolve();
      script.onerror = () => resolve();
      document.head.appendChild(script);
    });
  }
  return visualPackPromises[segmento];
}
/* Posição/tamanho de cada camada sobre a base (% do palco). Repetir a
   quantidade desloca e gira a camada: 3 ovos = 3 ovos visíveis. */
const POSICAO_CAMADA = {
  ovo: [50, 36, 44], bacon: [50, 27, 62], queijo: [50, 45, 66],
  alfaceTomate: [50, 61, 66], cebola: [40, 31, 40], molho: [61, 55, 42],
  calabresa: [50, 42, 68], borda: [50, 87, 56], frango: [47, 41, 60],
  milho: [57, 53, 56], catupiry: [50, 48, 62], morango: [37, 35, 50],
  banana: [63, 37, 50], granola: [50, 59, 54], leite: [50, 44, 64],
  chocolate: [52, 51, 60], fritas: [69, 63, 48], oregano: [50, 40, 58],
  salada: [31, 33, 46],
  farofa: [35, 65, 44],
};
const DESLOCAMENTO_REPETICAO = [[0, 0], [-15, 11], [15, 9], [-9, -13], [11, 15], [0, 18]];

function mountVisualRealista(container, product, categoryName, segmento, chosen) {
  const palco = container.querySelector('.vr-palco');
  const baseImg = container.querySelector('.vr-base');
  const baseAlt = container.querySelector('.vr-base-alt');
  const bases = [baseImg, baseAlt].filter(Boolean);
  const camadasEl = container.querySelector('.vr-camadas');
  const selosEl = container.querySelector('.vr-selos');
  const sombra = container.querySelector('.vr-sombra');
  const fotoPropria = !!(product && product.image);
  const reduzMovimento = !!(window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  let panX = 0; let panY = 0; let zoom = 1;
  /* Giro real do produto: `giro` acumula graus ao arrastar para os
     lados e `vista` (-80..80) ao arrastar para cima/baixo. Conforme o
     setor, a base troca entre as fotos de ângulo do pack
     (frente/esquerda/direita/topo/fundo) com crossfade entre as duas
     imagens empilhadas — a sensação é de girar o produto e ver topo,
     fundo e bordas ao redor. Sem ângulos no pack (ou com foto própria
     do dono, que é foto única) vale o comportamento de cartão
     flutuante: pan livre com inclinação, sem trocar a imagem. */
  let giro = 0; let vista = 0;
  let angulos = null; let anguloAtual = null; let imgAtiva = 0;
  let escalaModelo = escalaDoModelo(product, chosen);
  let arrastando = false;
  const ponteiros = new Map();
  let distanciaPinca = 0;
  let velGiro = 0; let velVista = 0; let ultimoMov = 0; let inerciaId = 0;

  const limitar = (valor, min, max) => Math.max(min, Math.min(max, valor));
  function temGiro() { return !fotoPropria && !!angulos && bases.length > 1; }
  /* Setores: vista >= 30 mostra o topo (arrastar para baixo = olhar de
     cima), vista <= -30 mostra o fundo (arrastar para cima = olhar a
     base); senão o giro horizontal decide frente/direita/esquerda em
     setores de 90° (a "costas" sem foto volta para a frente, então
     arrastar sem parar gira em ciclo: frente → direita → frente →
     esquerda → frente). Ângulo ausente cai para a frente. */
  function chaveDoAngulo() {
    if (vista >= 30 && angulos.topo) return 'topo';
    if (vista <= -30 && angulos.fundo) return 'fundo';
    const fase = ((giro % 360) + 360) % 360;
    if (fase >= 45 && fase < 135) return angulos.direita ? 'direita' : 'frente';
    if (fase >= 225 && fase < 315) return angulos.esquerda ? 'esquerda' : 'frente';
    return 'frente';
  }
  /* Crossfade: a próxima foto entra na imagem escondida e as opacidades
     trocam (transição no CSS); instantâneo na carga e com movimento
     reduzido. */
  function mostrarAngulo(instantaneo) {
    if (!temGiro()) return;
    const chave = chaveDoAngulo();
    if (chave === anguloAtual && !instantaneo) return;
    const src = angulos[chave] || angulos.frente;
    if (!src) return;
    anguloAtual = chave;
    container.dataset.vrAngulo = chave;
    if (instantaneo || reduzMovimento) {
      if (bases[0].dataset.vrChave !== chave) { bases[0].src = src; bases[0].dataset.vrChave = chave; }
      bases[0].style.opacity = '1';
      bases[1].style.opacity = '0';
      imgAtiva = 0;
      return;
    }
    const proxima = bases[1 - imgAtiva];
    const atual = bases[imgAtiva];
    if (proxima.dataset.vrChave !== chave) { proxima.src = src; proxima.dataset.vrChave = chave; }
    proxima.style.opacity = '1';
    atual.style.opacity = '0';
    imgAtiva = 1 - imgAtiva;
  }

  function aplicarTransform() {
    let inclinacaoY; let inclinacaoX; let px = panX; let py = panY; let apertoX = 1;
    if (temGiro()) {
      /* Pan reduzido acompanhando o arrasto; a inclinação residual
         dentro do setor (zera no centro de cada foto e é máxima na
         troca) vende a rotação contínua entre as fotos de ângulo. */
      px = limitar(panX, -48, 48);
      py = limitar(panY, -34, 34);
      const restoSetor = (((giro + 45) % 90) + 90) % 90 - 45;
      inclinacaoY = restoSetor * 0.28;
      apertoX = 1 - 0.05 * (Math.abs(restoSetor) / 45);
      inclinacaoX = limitar(vista * 0.22, -17, 17);
      mostrarAngulo(false);
    } else {
      inclinacaoY = limitar(panX * 0.14, -22, 22);
      inclinacaoX = limitar(-panY * 0.11, -16, 16);
    }
    const escala = zoom * escalaModelo;
    palco.style.transition = (arrastando || inerciaId || reduzMovimento)
      ? 'none' : 'transform 0.45s cubic-bezier(0.22, 1, 0.36, 1)';
    palco.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) scale(${(escala * apertoX).toFixed(3)}, ${escala.toFixed(3)}) rotateX(${inclinacaoX.toFixed(1)}deg) rotateY(${inclinacaoY.toFixed(1)}deg)`;
    const sombraX = temGiro() ? escala * (1 - 0.1 * Math.abs(Math.sin(giro * Math.PI / 180))) : escala;
    sombra.style.transform = `translate(calc(-50% + ${(-px * 0.35).toFixed(1)}px), 0) scale(${sombraX.toFixed(3)}, ${escala.toFixed(3)})`;
    sombra.style.opacity = String(Math.max(0.35, 0.85 - Math.abs(py) / 220));
  }
  function limitarPan() {
    panX = limitar(panX, -110, 110);
    panY = limitar(panY, -85, 85);
  }
  function limitarZoom() { zoom = limitar(zoom, 0.7, 2.4); }
  function pararInercia() {
    if (inerciaId) cancelAnimationFrame(inerciaId);
    inerciaId = 0;
    container.classList.remove('vr-girando');
  }
  /* Inércia: ao soltar com velocidade, o giro continua um pouco e
     assenta com atrito; tocar de novo ou centralizar cancela. */
  function iniciarInercia() {
    if (reduzMovimento || !temGiro()) return;
    velGiro = limitar(velGiro, -1, 1) * 0.5;
    velVista = limitar(velVista, -0.8, 0.8) * 0.5;
    if (Math.abs(velGiro) < 0.04 && Math.abs(velVista) < 0.03) return;
    container.classList.add('vr-girando');
    let anterior = performance.now();
    const passo = (agora) => {
      const dt = Math.min(50, agora - anterior);
      anterior = agora;
      giro += velGiro * dt;
      vista = limitar(vista + velVista * dt, -80, 80);
      if (vista <= -80 || vista >= 80) velVista = 0;
      const atrito = Math.exp(-dt / 100);
      velGiro *= atrito;
      velVista *= atrito;
      aplicarTransform();
      if (Math.abs(velGiro) > 0.015 || Math.abs(velVista) > 0.012) {
        inerciaId = requestAnimationFrame(passo);
      } else {
        inerciaId = 0;
        container.classList.remove('vr-girando');
        aplicarTransform();
      }
    };
    inerciaId = requestAnimationFrame(passo);
  }
  function centralizar() { pararInercia(); panX = 0; panY = 0; zoom = 1; giro = 0; vista = 0; velGiro = 0; velVista = 0; aplicarTransform(); }

  container.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    pararInercia();
    velGiro = 0; velVista = 0; ultimoMov = performance.now();
    ponteiros.set(e.pointerId, { x: e.clientX, y: e.clientY });
    container.setPointerCapture(e.pointerId);
    arrastando = true;
    container.classList.add('vr-mexeu');
    if (temGiro()) container.classList.add('vr-girando');
    if (ponteiros.size === 2) {
      const [a, b] = [...ponteiros.values()];
      distanciaPinca = Math.hypot(a.x - b.x, a.y - b.y);
    }
  });
  container.addEventListener('pointermove', (e) => {
    const anterior = ponteiros.get(e.pointerId);
    if (!anterior) return;
    const dx = e.clientX - anterior.x;
    const dy = e.clientY - anterior.y;
    ponteiros.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const agora = performance.now();
    const dt = Math.max(1, agora - ultimoMov);
    ultimoMov = agora;
    if (ponteiros.size === 2) {
      const [a, b] = [...ponteiros.values()];
      const distancia = Math.hypot(a.x - b.x, a.y - b.y);
      if (distanciaPinca > 0) zoom *= distancia / distanciaPinca;
      distanciaPinca = distancia;
      panX += dx / 2; panY += dy / 2;
      velGiro = 0; velVista = 0;
      limitarZoom();
    } else {
      /* Arrastar para os lados gira o produto; para baixo mostra o
         topo, para cima mostra o fundo. O pan acompanha reduzido
         quando há giro e livre quando é foto única. */
      const dGiro = dx * 0.55;
      const dVista = dy * 0.45;
      giro += dGiro;
      vista = limitar(vista + dVista, -80, 80);
      if (temGiro()) { panX += dx * 0.3; panY += dy * 0.22; } else { panX += dx; panY += dy; }
      if (dt < 100) {
        velGiro = velGiro * 0.65 + (dGiro / dt) * 0.35;
        velVista = velVista * 0.65 + (dVista / dt) * 0.35;
      }
    }
    limitarPan();
    aplicarTransform();
  });
  const soltar = (e) => {
    ponteiros.delete(e.pointerId);
    if (!ponteiros.size) {
      arrastando = false;
      container.classList.remove('vr-girando');
      /* Parou o dedo antes de soltar: sem inércia. */
      if (performance.now() - ultimoMov > 80) { velGiro = 0; velVista = 0; }
      iniciarInercia();
      aplicarTransform();
    }
  };
  container.addEventListener('pointerup', soltar);
  container.addEventListener('pointercancel', soltar);
  container.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoom *= Math.exp(-e.deltaY * 0.0015);
    limitarZoom();
    aplicarTransform();
  }, { passive: false });
  container.addEventListener('dblclick', centralizar);
  container.querySelector('[data-vr-reset]').addEventListener('click', centralizar);
  container.querySelectorAll('[data-vr-zoom]').forEach((btn) => btn.addEventListener('click', () => {
    zoom *= Number(btn.dataset.vrZoom) > 0 ? 1.2 : 1 / 1.2;
    limitarZoom();
    aplicarTransform();
  }));

  function update() {
    escalaModelo = escalaDoModelo(product, chosen);
    aplicarTransform();
    const pack = window.VISUAL_REALISTA && window.VISUAL_REALISTA[segmento];
    const desejadas = new Map();
    const selos = [];
    for (const addon of product.addons) {
      const qty = chosen[addon.id] || 0;
      if (!qty) continue;
      const camada = camadaDoAdicional(segmento, addon.name);
      const temImagem = camada && pack && pack.camadas && pack.camadas[camada];
      if (temImagem) {
        const visiveis = Math.min(qty, DESLOCAMENTO_REPETICAO.length);
        for (let i = 0; i < visiveis; i++) {
          desejadas.set(`${addon.id}:${i}`, { camada, indice: i });
        }
        if (qty > visiveis) selos.push(`${addon.name} ×${qty}`);
      } else if (!camada || pack) {
        /* Sem camada conhecida (ou pack já carregado sem ela): selo
           discreto com nome e quantidade, nunca quebra o visual. */
        selos.push(qty > 1 ? `${addon.name} ×${qty}` : addon.name);
      }
    }
    /* Remover unidade: a camada sobe e sai com animação curta antes de
       deixar o DOM; readicionar no meio da saída cancela e ela cai de
       novo. Com movimento reduzido, troca direta. */
    for (const el of [...camadasEl.children]) {
      if (desejadas.has(el.dataset.chave)) {
        if (el.classList.contains('vr-sai')) {
          el.classList.remove('vr-sai');
          clearTimeout(el._vrTimer);
        }
      } else if (!el.classList.contains('vr-sai')) {
        if (reduzMovimento) el.remove();
        else {
          el.style.animationDelay = '0s';
          el.classList.add('vr-sai');
          el._vrTimer = setTimeout(() => el.remove(), 300);
        }
      }
    }
    const existentes = new Set([...camadasEl.children]
      .filter((el) => !el.classList.contains('vr-sai'))
      .map((el) => el.dataset.chave));
    let ordem = 0;
    let novas = 0;
    for (const [chave, { camada, indice }] of desejadas) {
      ordem++;
      if (existentes.has(chave)) continue;
      const [x, y, largura] = POSICAO_CAMADA[camada] || [50, 48, 56];
      const [dx, dy] = DESLOCAMENTO_REPETICAO[indice];
      const img = document.createElement('img');
      img.className = 'vr-camada';
      img.alt = '';
      img.src = pack.camadas[camada];
      img.dataset.chave = chave;
      img.style.left = `${x + dx}%`;
      img.style.top = `${y + dy}%`;
      img.style.width = `${largura * Math.max(0.72, 1 - indice * 0.09)}%`;
      img.style.zIndex = String(ordem);
      img.style.setProperty('--vr-rot', `${indice * 24 - 12}deg`);
      img.style.setProperty('--vr-z', `${8 + ordem * 7}px`);
      img.style.transform = 'translate(-50%, -50%) rotate(var(--vr-rot)) translateZ(var(--vr-z))';
      /* Ingrediente caindo: cada unidade nova cai de cima sobre o
         produto e pousa com quique; várias de uma vez caem
         escalonadas (3 ovos = 3 quedas). */
      if (!reduzMovimento) {
        img.classList.add('vr-cai');
        img.style.animationDelay = `${(novas * 0.13).toFixed(2)}s`;
      }
      novas++;
      camadasEl.appendChild(img);
    }
    selosEl.innerHTML = selos.map((texto) => `<span class="vr-selo">${esc(texto)}</span>`).join('');
  }

  function aoCarregarPack() {
    if (!container.isConnected) return;
    const pack = window.VISUAL_REALISTA && window.VISUAL_REALISTA[segmento];
    if (pack) {
      /* Pré-carrega ângulos e camadas (data URI: só decodifica) para o
         giro não piscar e o ingrediente cair sem esperar. */
      const urls = [
        ...Object.values(pack.angulos || {}),
        ...Object.values(pack.camadas || {}),
      ];
      for (const url of urls) {
        if (url) { const pre = new Image(); pre.src = url; }
      }
      if (!fotoPropria) {
        const ehSobremesa = segmento === 'generico'
          && /sobremesa|doce|brownie|bolo|sorvete/.test(plainText(`${product.name} ${categoryName}`));
        if (ehSobremesa && pack.baseSobremesa) {
          /* Sobremesa usa a foto própria dela, sem os ângulos da base. */
          baseImg.src = pack.baseSobremesa;
        } else if (pack.angulos
          && ['esquerda', 'direita', 'topo', 'fundo'].some((k) => pack.angulos[k])) {
          angulos = { ...pack.angulos };
          if (!angulos.frente && pack.base) angulos.frente = pack.base;
          mostrarAngulo(true);
        } else if (pack.base) {
          /* Pack sem ângulos: base única, comportamento anterior. */
          baseImg.src = pack.base;
        }
      }
    }
    aplicarTransform();
    update();
  }
  if (!fotoPropria || product.addons.length) {
    ensureVisualPack(segmento).then(aoCarregarPack);
  }
  aplicarTransform();
  update();
  return { update, dispose() { pararInercia(); ponteiros.clear(); } };
}
function openProduct(productId) {
  const product = findProduct(productId);
  if (!product) return;
  const chosen = {};
  let qty = 1;
  const categoryName = categoryNameOf(product.id);
  const segmento = segmentoDoProduto(product, categoryName);
  const ehBebida = /bebida|refrigerante|suco|agua|cerveja/.test(plainText(`${product.name} ${categoryName}`));
  const mostrarVisual = !!product.image || !ehBebida;

  openSheet(`
    <h2>${esc(product.name)}</h2>
    <p class="desc">${esc(product.description)}</p>
    ${mostrarVisual ? `
    <div class="visual-realista" id="visualRealista" data-segmento="${segmento}" role="img" aria-label="Visual de ${esc(product.name)}: ${product.image ? 'arraste para mover' : 'arraste para girar o produto'}, pinça para zoom">
      <div class="vr-sombra" aria-hidden="true"></div>
      <div class="vr-palco">
        <img class="vr-base ${product.image ? 'vr-foto-propria' : 'vr-base-segmento'}" src="${esc(product.image ? imageUrl(product.image) : productImageUrl(product, categoryName))}" alt="${esc(product.name)}" draggable="false">
        ${product.image ? '' : `<img class="vr-base vr-base-segmento vr-base-alt" src="${esc(productImageUrl(product, categoryName))}" alt="" aria-hidden="true" draggable="false">`}
        <div class="vr-camadas" aria-hidden="true"></div>
      </div>
      <div class="vr-selos" aria-hidden="true"></div>
      <div class="vr-controles">
        <button type="button" data-vr-zoom="-1" aria-label="Diminuir zoom">−</button>
        <button type="button" data-vr-reset>Centralizar</button>
        <button type="button" data-vr-zoom="1" aria-label="Aumentar zoom">+</button>
      </div>
      <div class="vr-dica">${product.image ? 'Arraste para mover' : 'Arraste para girar o produto · para cima/baixo vê o topo e o fundo'} · pinça ou rolagem para zoom · os adicionais caem no prato</div>
    </div>` : `<img class="product-photo" src="${esc(productImageUrl(product, categoryName))}" alt="${esc(product.name)}">`}
    <div id="addonList">
      ${product.addons.map((a) => `
        <div class="addon-row">
          <div>
            <div class="name">${esc(a.name)}</div>
            <div class="sub">${a.priceCents ? `+ ${money(a.priceCents)}` : 'Grátis'}${a.maxQty > 1 ? ` · até ${a.maxQty}` : ''}</div>
          </div>
          <div class="stepper">
            <button type="button" data-dec="${a.id}" aria-label="Diminuir">−</button>
            <span class="qty" id="qty-${a.id}">0</span>
            <button type="button" data-inc="${a.id}" aria-label="Aumentar">+</button>
          </div>
        </div>`).join('')}
    </div>
    <div class="field" style="margin-top:14px">
      <label for="itemNote">Observação (ex.: sem cebola, ponto da carne)</label>
      <input id="itemNote" type="text" maxlength="200" placeholder="Opcional">
    </div>
    <div class="addon-row">
      <div class="name">Quantidade</div>
      <div class="stepper">
        <button type="button" id="qtyDec" aria-label="Diminuir">−</button>
        <span class="qty" id="qtyMain">1</span>
        <button type="button" id="qtyInc" aria-label="Aumentar">+</button>
      </div>
    </div>
    <button class="primary-btn" id="addToCart" type="button"></button>`);

  const addBtn = document.getElementById('addToCart');
  function lineTotal() {
    let total = product.priceCents;
    for (const a of product.addons) total += a.priceCents * (chosen[a.id] || 0);
    return total * qty;
  }
  function refresh() {
    if (state.store && !state.store.isOpen) {
      addBtn.textContent = 'Loja fechada no momento';
      addBtn.disabled = true;
    } else {
      addBtn.textContent = `Adicionar ao pedido · ${money(lineTotal())}`;
      addBtn.disabled = false;
    }
    if (state.productView) state.productView.update();
  }
  sheetContent.querySelectorAll('[data-inc]').forEach((btn) => btn.addEventListener('click', () => {
    const id = Number(btn.dataset.inc);
    const addon = product.addons.find((a) => a.id === id);
    chosen[id] = Math.min(addon.maxQty, (chosen[id] || 0) + 1);
    document.getElementById(`qty-${id}`).textContent = chosen[id];
    refresh();
  }));
  sheetContent.querySelectorAll('[data-dec]').forEach((btn) => btn.addEventListener('click', () => {
    const id = Number(btn.dataset.dec);
    chosen[id] = Math.max(0, (chosen[id] || 0) - 1);
    document.getElementById(`qty-${id}`).textContent = chosen[id];
    refresh();
  }));
  document.getElementById('qtyInc').addEventListener('click', () => { qty = Math.min(50, qty + 1); document.getElementById('qtyMain').textContent = qty; refresh(); });
  document.getElementById('qtyDec').addEventListener('click', () => { qty = Math.max(1, qty - 1); document.getElementById('qtyMain').textContent = qty; refresh(); });
  addBtn.addEventListener('click', () => {
    state.cart.push({
      product: { id: product.id, name: product.name, priceCents: product.priceCents },
      qty,
      addons: product.addons.filter((a) => chosen[a.id]).map((a) => ({ addon: { id: a.id, name: a.name, priceCents: a.priceCents }, qty: chosen[a.id] })),
      note: document.getElementById('itemNote').value.trim(),
    });
    saveCart();
    closeSheet();
    updateCartBar();
  });
  refresh();

  if (mostrarVisual) {
    const container = document.getElementById('visualRealista');
    if (container) state.productView = mountVisualRealista(container, product, categoryName, segmento, chosen);
  }
}

/* ---------- checkout ---------- */
function openCheckout() {
  const s = state.store;
  let fulfillment = 'entrega';
  let payment = 'pix';
  const pixNeedsCpf = !!(state.config && state.config.payments && state.config.payments.pixRequiresCpf);

  function totalsHtml() {
    const sub = cartSubtotal();
    const fee = fulfillment === 'retirada' ? 0 : deliveryFee();
    return `
      <div class="row"><span>Subtotal</span><span>${money(sub)}</span></div>
      <div class="row"><span>${fulfillment === 'retirada' ? 'Retirada no balcão' : 'Taxa de entrega'}</span><span>${fee ? money(fee) : 'Grátis'}</span></div>
      <div class="row"><span>Taxa de serviço</span><span>${money(SERVICE_FEE_CENTS)}</span></div>
      <div class="row total"><span>Total</span><span>${money(sub + fee + SERVICE_FEE_CENTS)}</span></div>`;
  }

  openSheet(`
    <h2>Seu pedido</h2>
    <div id="cartItems">
      ${state.cart.map((item, idx) => `
        <div class="cart-item">
          <div class="head">
            <strong>${item.qty}x ${esc(item.product.name)}</strong>
            <span>${money((item.product.priceCents + item.addons.reduce((a, x) => a + x.addon.priceCents * x.qty, 0)) * item.qty)}</span>
          </div>
          ${item.addons.length ? `<div class="addons">${item.addons.map((x) => `+ ${x.qty}x ${esc(x.addon.name)}`).join('<br>')}</div>` : ''}
          ${item.note ? `<div class="addons">Obs.: ${esc(item.note)}</div>` : ''}
          <button class="remove" type="button" data-remove="${idx}">Remover</button>
        </div>`).join('')}
    </div>
    <div class="totals" id="totals">${totalsHtml()}</div>

    <h2 style="margin-top:22px">Como você quer receber?</h2>
    <div class="radio-row" id="fulfillmentRow">
      <button class="radio-pill active" type="button" data-ful="entrega">Entrega</button>
      <button class="radio-pill" type="button" data-ful="retirada">Retirada no balcão</button>
    </div>

    <h2 style="margin-top:22px">Seus dados</h2>
    <div class="field"><label for="coName">Nome</label><input id="coName" type="text" maxlength="80" autocomplete="name"></div>
    <div class="field"><label for="coWhats">Seu WhatsApp (com DDD)</label><input id="coWhats" type="tel" maxlength="30" autocomplete="tel" placeholder="(11) 99999-9999"></div>
    <div class="field" id="addressField"><label for="coAddress">Endereço de entrega</label><input id="coAddress" type="text" maxlength="300" autocomplete="street-address" placeholder="Rua, número, bairro, complemento"></div>
    <div class="field"><label for="coNote">Observações do pedido</label><input id="coNote" type="text" maxlength="300" placeholder="Opcional"></div>

    <h2 style="margin-top:22px">Pagamento</h2>
    <div class="radio-row" id="paymentRow">
      <button class="radio-pill active" type="button" data-pay="pix">Pix</button>
      <button class="radio-pill" type="button" data-pay="cartao">Cartão</button>
      <button class="radio-pill" type="button" data-pay="dinheiro">Dinheiro na entrega</button>
    </div>
    <div class="field" id="cpfField" ${pixNeedsCpf ? '' : 'hidden'}>
      <label for="coCpf">CPF ou CNPJ (para gerar a cobrança Pix)</label>
      <input id="coCpf" type="text" maxlength="18" inputmode="numeric" placeholder="Somente números">
    </div>
    <div class="notice-box" id="payNotice"></div>
    <div id="checkoutError"></div>
    <button class="primary-btn" id="confirmOrder" type="button">Confirmar pedido</button>`);

  const payNotice = document.getElementById('payNotice');
  function refreshPayNotice() {
    const configured = state.config && state.config.payments && state.config.payments.asaasConfigured;
    if (payment === 'dinheiro') payNotice.textContent = 'Você paga em dinheiro ao receber o pedido.';
    else if (configured) payNotice.textContent = 'Após confirmar, você recebe o QR Code do Pix para pagar aqui mesmo. O pedido é confirmado quando o pagamento cai.';
    else payNotice.textContent = 'O pagamento online ainda não está ativo nesta loja. Ao confirmar, o pedido vai para o WhatsApp da loja e o pagamento é combinado por lá.';
    document.getElementById('cpfField').hidden = !(pixNeedsCpf && payment !== 'dinheiro');
  }
  refreshPayNotice();

  sheetContent.querySelectorAll('[data-remove]').forEach((btn) => btn.addEventListener('click', () => {
    state.cart.splice(Number(btn.dataset.remove), 1);
    saveCart();
    if (!state.cart.length) { closeSheet(); updateCartBar(); return; }
    openCheckout();
    updateCartBar();
  }));
  sheetContent.querySelectorAll('[data-ful]').forEach((btn) => btn.addEventListener('click', () => {
    fulfillment = btn.dataset.ful;
    sheetContent.querySelectorAll('[data-ful]').forEach((b) => b.classList.toggle('active', b === btn));
    document.getElementById('addressField').hidden = fulfillment === 'retirada';
    document.getElementById('totals').innerHTML = totalsHtml();
  }));
  sheetContent.querySelectorAll('[data-pay]').forEach((btn) => btn.addEventListener('click', () => {
    payment = btn.dataset.pay;
    sheetContent.querySelectorAll('[data-pay]').forEach((b) => b.classList.toggle('active', b === btn));
    refreshPayNotice();
  }));

  document.getElementById('confirmOrder').addEventListener('click', async () => {
    const btn = document.getElementById('confirmOrder');
    const errBox = document.getElementById('checkoutError');
    errBox.innerHTML = '';
    btn.disabled = true;
    btn.textContent = 'Enviando pedido…';
    try {
      const result = await api(`/api/stores/${encodeURIComponent(s.slug)}/orders`, {
        method: 'POST',
        body: {
          customerName: document.getElementById('coName').value.trim(),
          customerWhatsapp: document.getElementById('coWhats').value.trim(),
          fulfillment,
          address: document.getElementById('coAddress').value.trim(),
          note: document.getElementById('coNote').value.trim(),
          paymentMethod: payment,
          customerCpfCnpj: document.getElementById('coCpf').value.trim(),
          items: state.cart.map((item) => ({
            productId: item.product.id,
            qty: item.qty,
            note: item.note || '',
            addons: item.addons.map((x) => ({ addonId: x.addon.id, qty: x.qty })),
          })),
        },
      });
      state.cart = [];
      saveCart();
      updateCartBar();
      showOrderSuccess(result);
    } catch (err) {
      errBox.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
      btn.disabled = false;
      btn.textContent = 'Confirmar pedido';
    }
  });
}

function showOrderSuccess(result) {
  const { order, whatsapp: wa } = result;
  const pixHtml = order.pixPayload ? `
    <div class="glass" style="margin-top:14px">
      <h3 style="margin-top:0">Pague com Pix</h3>
      ${order.pixQrImage ? `<img class="pix-qr" src="data:image/png;base64,${esc(order.pixQrImage)}" alt="QR Code do Pix">` : ''}
      <div class="field"><label>Código copia-e-cola</label><input id="pixPayload" type="text" readonly value="${esc(order.pixPayload)}"></div>
      <button class="secondary-btn" id="copyPix" type="button">Copiar código Pix</button>
      <p style="color:var(--ink-dim);font-size:13px">Assim que o pagamento for confirmado, o status do pedido atualiza sozinho aqui.</p>
    </div>` : '';
  openSheet(`
    <h2>Pedido #${order.id} confirmado</h2>
    <p class="desc">Guarde seu código de acompanhamento:</p>
    <div class="code-big">${esc(order.trackingCode)}</div>
    <div class="totals">
      <div class="row"><span>Subtotal</span><span>${money(order.subtotalCents)}</span></div>
      <div class="row"><span>Entrega</span><span>${order.deliveryFeeCents ? money(order.deliveryFeeCents) : 'Grátis'}</span></div>
      ${order.serviceFeeCents ? `<div class="row"><span>Taxa de serviço</span><span>${money(order.serviceFeeCents)}</span></div>` : ''}
      <div class="row total"><span>Total</span><span>${money(order.totalCents)}</span></div>
      <div class="row"><span>Pagamento</span><span>${esc(paymentLabel(order))}</span></div>
    </div>
    ${pixHtml}
    ${wa && wa.storeChannel !== 'whatsapp_api' ? `
      <a class="whats-btn" href="${esc(wa.storeWaLink)}" target="_blank" rel="noopener">Enviar pedido para o WhatsApp da loja</a>
      <p style="color:var(--ink-dim);font-size:13px;text-align:center">Toque no botão para a loja receber seu pedido com todos os detalhes.</p>` : `
      <div class="notice-box">Seu pedido já foi enviado para o WhatsApp da loja. Você recebe os avisos de preparo e entrega por lá.</div>`}
    <div id="trackBox"></div>`);
  const copyBtn = document.getElementById('copyPix');
  if (copyBtn) copyBtn.addEventListener('click', async () => {
    const input = document.getElementById('pixPayload');
    try { await navigator.clipboard.writeText(input.value); copyBtn.textContent = 'Código copiado'; }
    catch { input.select(); document.execCommand('copy'); copyBtn.textContent = 'Código copiado'; }
  });
  startTracking(order.trackingCode, document.getElementById('trackBox'));
}

function paymentLabel(order) {
  const method = { pix: 'Pix', cartao: 'Cartão', dinheiro: 'Dinheiro' }[order.paymentMethod] || order.paymentMethod;
  const status = {
    pago: 'pago', aguardando_pagamento: 'aguardando pagamento', pagar_na_entrega: 'pagar na entrega',
    vencido: 'Pix vencido', pagamento_cancelado: 'pagamento cancelado', estornado: 'estornado', erro_gateway: 'erro no pagamento',
  }[order.paymentStatus] || order.paymentStatus;
  return `${method} · ${status}`;
}

/* ---------- acompanhamento ---------- */
function openTrackForm(prefill = '') {
  openSheet(`
    <h2>Acompanhar pedido</h2>
    <p class="desc">Informe o código que você recebeu ao confirmar o pedido (ex.: ABCD-EFGH).</p>
    <div class="field"><label for="trackCode">Código do pedido</label><input id="trackCode" type="text" maxlength="20" value="${esc(prefill)}" placeholder="ABCD-EFGH"></div>
    <div id="trackError"></div>
    <button class="primary-btn" id="trackGo" type="button">Ver meu pedido</button>
    <div id="trackBox"></div>`);
  document.getElementById('trackGo').addEventListener('click', () => {
    const code = document.getElementById('trackCode').value.trim().toUpperCase();
    if (!code) return;
    startTracking(code, document.getElementById('trackBox'), document.getElementById('trackError'));
  });
  if (prefill) startTracking(prefill, document.getElementById('trackBox'), document.getElementById('trackError'));
}

const STATUS_STEPS = [
  ['novo', 'Recebido'], ['confirmado', 'Confirmado'], ['preparando', 'Em preparo'],
  ['saiu_para_entrega', 'Saiu para entrega'], ['entregue', 'Entregue'],
];
function statusIndex(status) {
  if (status === 'pronto_retirada') return 3;
  const idx = STATUS_STEPS.findIndex(([s]) => s === status);
  return idx === -1 ? 0 : idx;
}

async function startTracking(code, box, errBox) {
  if (state.trackTimer) clearInterval(state.trackTimer);
  async function load() {
    try {
      const data = await api(`/api/orders/track?code=${encodeURIComponent(code)}`);
      if (errBox) errBox.innerHTML = '';
      box.innerHTML = trackHtml(data);
      const reviewBtn = box.querySelector('[data-review]');
      if (reviewBtn) reviewBtn.addEventListener('click', () => { location.href = data.review.reviewPath; });
    } catch (err) {
      if (errBox) errBox.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
      if (state.trackTimer) { clearInterval(state.trackTimer); state.trackTimer = null; }
    }
  }
  await load();
  state.trackTimer = setInterval(load, 15000);
}

function trackHtml(data) {
  const { order, store, notifications, review } = data;
  const idx = statusIndex(order.status);
  const cancelled = order.status === 'cancelado';
  return `
    <div class="glass" style="margin-top:14px">
      <h3 style="margin-top:0">Pedido #${order.id} · ${esc(store.name)}</h3>
      ${cancelled
        ? '<div class="error-box">Este pedido foi cancelado.</div>'
        : `<div class="status-steps">${STATUS_STEPS.map(([s, label], i) => `<div class="step ${i <= idx ? 'done' : ''}">${label}</div>`).join('')}</div>`}
      <div class="totals">
        ${order.items.map((it) => `
          <div class="row"><span>${it.qty}x ${esc(it.productName)}</span><span>${money(it.lineTotalCents)}</span></div>
          ${it.addons.map((a) => `<div class="row" style="color:var(--ink-dim);font-size:13px"><span>&nbsp;&nbsp;+ ${a.qty}x ${esc(a.name)}</span><span>${money(a.priceCents * a.qty)}</span></div>`).join('')}`).join('')}
        <div class="row"><span>Subtotal</span><span>${money(order.subtotalCents)}</span></div>
        <div class="row"><span>Entrega</span><span>${order.deliveryFeeCents ? money(order.deliveryFeeCents) : 'Grátis'}</span></div>
        ${order.serviceFeeCents ? `<div class="row"><span>Taxa de serviço</span><span>${money(order.serviceFeeCents)}</span></div>` : ''}
        <div class="row total"><span>Total</span><span>${money(order.totalCents)}</span></div>
        <div class="row"><span>Pagamento</span><span>${esc(paymentLabel(order))}</span></div>
        <div class="row"><span>Tempo estimado</span><span>${store.etaMin}–${store.etaMax} min</span></div>
      </div>
      ${order.pixPayload && order.paymentStatus === 'aguardando_pagamento' ? `
        ${order.pixQrImage ? `<img class="pix-qr" src="data:image/png;base64,${esc(order.pixQrImage)}" alt="QR Code do Pix">` : ''}
        <div class="field"><label>Código Pix copia-e-cola</label><input type="text" readonly value="${esc(order.pixPayload)}" onclick="this.select()"></div>` : ''}
      ${review.canReview ? '<button class="primary-btn" type="button" data-review>Avalie a loja</button>' : ''}
      ${review.reviewed ? `<div class="notice-box">Você avaliou com ${'★'.repeat(review.stars)}${'☆'.repeat(5 - review.stars)}. Obrigado!</div>` : ''}
      ${notifications.length ? `<h3>Avisos</h3>${notifications.map((n) => `<div class="notif">${esc(n.message)}<time>${new Date(n.created_at).toLocaleString('pt-BR')}</time></div>`).join('')}` : ''}
    </div>`;
}

/* ---------- avaliação ---------- */
async function renderReview(slug, code) {
  footer.textContent = 'Avaliação do pedido';
  app.innerHTML = '<div class="loading">Carregando avaliação…</div>';
  try {
    const data = await api(`/api/stores/${encodeURIComponent(slug)}/reviews/${encodeURIComponent(code)}`);
    if (data.alreadyReviewed) {
      app.innerHTML = `<div class="glass"><h1 style="margin-top:0">Obrigado pela avaliação!</h1>
        <p>Você avaliou a ${esc(data.store.name)} com ${'★'.repeat(data.review.stars)}${'☆'.repeat(5 - data.review.stars)}.</p>
        <p><a href="/loja/${esc(slug)}" style="color:var(--accent-2)">Voltar ao cardápio</a></p></div>`;
      return;
    }
    if (!data.canReview) {
      app.innerHTML = `<div class="glass"><h1 style="margin-top:0">Avaliação ainda não liberada</h1>
        <p>A avaliação abre depois que o pedido é entregue. Status atual: ${esc(data.order.status)}.</p>
        <p><a href="/loja/${esc(slug)}" style="color:var(--accent-2)">Voltar ao cardápio</a></p></div>`;
      return;
    }
    let stars = 0;
    app.innerHTML = `
      <div class="glass">
        <h1 style="margin-top:0">Avalie a loja</h1>
        <p>Como foi seu pedido #${data.order.id} na ${esc(data.store.name)} (${money(data.order.totalCents)})?</p>
        <div class="stars" id="stars">
          ${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-star="${n}" aria-label="${n} estrelas">★</button>`).join('')}
        </div>
        <div class="field"><label for="reviewComment">Comentário (opcional)</label><textarea id="reviewComment" maxlength="500" placeholder="Conte como foi…"></textarea></div>
        <div id="reviewError"></div>
        <button class="primary-btn" id="sendReview" type="button">Enviar avaliação</button>
      </div>`;
    app.querySelectorAll('[data-star]').forEach((btn) => btn.addEventListener('click', () => {
      stars = Number(btn.dataset.star);
      app.querySelectorAll('[data-star]').forEach((b) => b.classList.toggle('active', Number(b.dataset.star) <= stars));
    }));
    document.getElementById('sendReview').addEventListener('click', async () => {
      const errBox = document.getElementById('reviewError');
      if (!stars) { errBox.innerHTML = '<div class="error-box">Escolha de 1 a 5 estrelas.</div>'; return; }
      try {
        const result = await api(`/api/stores/${encodeURIComponent(slug)}/reviews/${encodeURIComponent(code)}`, {
          method: 'POST',
          body: { stars, comment: document.getElementById('reviewComment').value.trim() },
        });
        app.innerHTML = `<div class="glass"><h1 style="margin-top:0">Avaliação enviada. Obrigado!</h1>
          <p>A ${esc(data.store.name)} agora tem nota média ${result.rating.average.toFixed(1)} (${result.rating.count} avaliações).</p>
          <p><a href="/loja/${esc(slug)}" style="color:var(--accent-2)">Voltar ao cardápio</a></p></div>`;
      } catch (err) {
        errBox.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
      }
    });
  } catch (err) {
    app.innerHTML = `<div class="glass"><h1 style="margin-top:0">Avaliação indisponível</h1><p>${esc(err.message)}</p></div>`;
  }
}

/* ---------- início ---------- */
(async () => {
  try { state.config = await api('/api/config'); } catch { state.config = null; }
  route();
})();
