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
      script.src = '/cliente/pizza-images.js?v=20261223aa';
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
    if (cat.products.some((p) => String(p.id) === String(productId))) return cat.name;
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
          <button class="product-card ${p.builder ? 'monte-card' : ''} ${p.available ? '' : 'unavailable'}" type="button" data-product="${p.id}" ${p.available ? '' : 'disabled'}>
            <img src="${esc(productImageUrl(p, cat.name))}" alt="${esc(p.name)}" loading="lazy">
            <span class="info">
              <h3>${esc(p.name)}${p.builder ? ' <span class="monte-selo">Monte do seu jeito</span>' : ''}</h3>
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
    btn.addEventListener('click', () => openProduct(btn.dataset.product));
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
    const p = cat.products.find((x) => String(x.id) === String(id));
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

/* ---------- produto montado em camadas ----------
   Composição fotorrealista em camadas (camadas.js, carregado sob
   demanda só ao abrir o produto): cada ingrediente é uma foto com
   transparência do pack do segmento (visual-<segmento>.js),
   empilhada com profundidade em fundo neutro claro. Arrastar
   inclina o conjunto com parallax, pinça/rolagem dá zoom e
   Centralizar volta. Ingrediente adicionado CAI de cima e pousa
   (3 ovos = 3 quedas), excluído sobe e sai, e o conjunto aumenta/
   diminui com o tamanho escolhido. O 3D procedural foi abandonado
   (rejeitado no aparelho). Segmento automático (loja/produto/
   categoria); foto própria do dono é prioridade na lista e
   fallback enquanto as camadas carregam. */
const VISUAL_VERSION = '20261223aa';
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
    [/pao|brioche|australiano/, 'pao'],
    [/carne|hamburguer|blend|file/, 'carne'],
    [/ovo/, 'ovo'], [/bacon/, 'bacon'],
    [/queijo|cheddar|mussarela|catupiry|requeijao/, 'queijo'],
    [/tomate/, 'tomate'], [/alface|salada/, 'alfaceTomate'], [/cebola/, 'cebola'],
    [/molho|maionese|barbecue|ketchup|mostarda/, 'molho'],
    [/oregano/, 'oregano'], [/batata frita|fritas|batata/, 'fritas'],
  ],
  pizzaria: [
    [/massa/, 'massa'], [/molho/, 'molho'],
    [/cebola/, 'cebola'], [/azeitona/, 'azeitona'], [/presunto/, 'presunto'],
    [/tomate/, 'tomate'], [/manjericao/, 'manjericao'], [/pimentao/, 'pimentao'],
    [/cogumelo|champignon/, 'cogumelo'], [/pimenta/, 'oregano'],
    [/borda/, 'borda'], [/catupiry|requeijao|cream cheese/, 'catupiry'],
    [/bacon/, 'bacon'], [/ovo/, 'ovo'], [/palmito/, 'palmito'],
    [/carne moida|carne/, 'carneMoida'],
    [/calabresa|pepperoni|lombo|salame/, 'calabresa'],
    [/frango/, 'frango'], [/milho|ervilha/, 'milho'],
    [/queijo|mussarela|parmesao|cheddar|gorgonzola|provolone/, 'queijo'],
    [/oregano/, 'oregano'], [/batata frita|fritas|batata/, 'fritas'],
  ],
  acaiteria: [
    [/acai/, 'acai'],
    [/morango/, 'morango'], [/banana/, 'banana'],
    [/granola|aveia|pacoca|castanha|amendoim/, 'granola'],
    [/leite ninho|leite condensado|ninho|condensado/, 'leite'],
    [/chocolate|nutella|brigadeiro|calda|ovomaltine/, 'chocolate'],
  ],
  restaurante: [
    [/arroz/, 'arroz'], [/feijao/, 'feijao'], [/carne|bife|file|linguica/, 'carne'],
    [/fritas|batata/, 'fritas'], [/ovo/, 'ovo'],
    [/salada|alface|tomate|vinagrete/, 'salada'], [/farofa/, 'farofa'],
    [/frango/, 'frango'],
  ],
  generico: [
    [/massa/, 'massa'], [/molho/, 'molho'], [/cebola/, 'cebola'],
    [/calabresa|bacon|presunto/, 'calabresa'], [/frango/, 'frango'],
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
/* ---------- montador passo a passo ----------
   Referência da Sabrina (reels do app Carte, "Build your burger"):
   etapas claras (Pão → Carne → Queijo → Adicionais → Molho), a cada
   toque a camada cai e empilha no modelo 3D, que vai ficando alto,
   e o preço atualiza na hora. Os itens de cada etapa são os
   adicionais REAIS da loja, mapeados por palavra-chave — nenhum
   preço é inventado e adicional sem etapa conhecida cai em
   Adicionais (ou na etapa genérica do nicho). */
const ETAPAS_POR_SEGMENTO = {
  hamburgueria: [
    { id: 'pao', titulo: 'Pão', dica: 'Escolha o pão do seu lanche' },
    { id: 'carne', titulo: 'Carne', dica: 'Capriche na carne' },
    { id: 'queijo', titulo: 'Queijo', dica: 'Queijo derretendo por cima' },
    { id: 'adicionais', titulo: 'Adicionais', dica: 'Empilhe do seu jeito' },
    { id: 'molho', titulo: 'Molho', dica: 'Para fechar com chave de ouro' },
  ],
  pizzaria: [
    { id: 'tamanho', titulo: 'Tamanho', dica: 'Qual o tamanho da fome?' },
    { id: 'molho', titulo: 'Molho', dica: 'Molho generoso sobre a massa' },
    { id: 'queijo', titulo: 'Queijo', dica: 'Queijo cobrindo a pizza' },
    { id: 'carnes', titulo: 'Carnes', dica: 'Cada toque cobre a pizza inteira' },
    { id: 'vegetais', titulo: 'Vegetais', dica: 'Cor e frescor por cima' },
    { id: 'borda', titulo: 'Finalizar', dica: 'Borda recheada e toque final' },
  ],
  acaiteria: [
    { id: 'tamanho', titulo: 'Tamanho', dica: 'Qual o tamanho do copo?' },
    { id: 'coberturas', titulo: 'Coberturas', dica: 'Frutas e crocantes por cima' },
    { id: 'caldas', titulo: 'Caldas', dica: 'O toque final doce' },
  ],
  restaurante: [
    { id: 'prato', titulo: 'Prato', dica: 'A estrela do prato' },
    { id: 'acompanhamentos', titulo: 'Acompanhamentos', dica: 'Complete seu prato' },
  ],
  generico: [
    { id: 'adicionais', titulo: 'Adicionais', dica: 'Monte do seu jeito' },
  ],
};
function etapaDoAdicional(segmento, nomeAdicional) {
  const nome = plainText(nomeAdicional);
  if (segmento === 'hamburgueria') {
    if (/pao|brioche|australiano|gergelim/.test(nome)) return 'pao';
    if (/carne|hamburguer|blend|file|proteina|frango grelhado/.test(nome)) return 'carne';
    if (/queijo|cheddar|mussarela|catupiry|requeijao|provolone|gorgonzola|parmesao/.test(nome)) return 'queijo';
    if (/molho|maionese|barbecue|ketchup|mostarda|aioli|barbecue/.test(nome)) return 'molho';
    return 'adicionais';
  }
  if (segmento === 'pizzaria') {
    if (ehAdicionalDeTamanho(nome) || /\d{3,4}\s*ml/.test(nome)) return 'tamanho';
    if (/borda|oregano/.test(nome)) return 'borda';
    if (/molho/.test(nome)) return 'molho';
    if (/queijo|mussarela|catupiry|requeijao|parmesao|cheddar|gorgonzola|provolone|cream cheese/.test(nome)) return 'queijo';
    if (/calabresa|bacon|presunto|frango|lombo|pepperoni|salame|carne|ovo|atum|camarao/.test(nome)) return 'carnes';
    return 'vegetais';
  }
  if (segmento === 'acaiteria') {
    if (ehAdicionalDeTamanho(nome) || /\d{3,4}\s*ml/.test(nome)) return 'tamanho';
    if (/calda|chocolate|nutella|brigadeiro|ovomaltine|leite ninho|leite condensado|ninho|condensado/.test(nome)) return 'caldas';
    return 'coberturas';
  }
  if (segmento === 'restaurante') {
    if (/carne|frango|peixe|file|proteina|bife|linguica/.test(nome)) return 'prato';
    return 'acompanhamentos';
  }
  return 'adicionais';
}
/* Etapas que têm itens reais nesta loja (etapa vazia some do fluxo) e
   a ordem de empilhamento no modelo: a camada da etapa anterior fica
   embaixo da seguinte, como montar de verdade. */
function etapasDoProduto(segmento, product, montador) {
  const definicoes = ETAPAS_POR_SEGMENTO[segmento] || ETAPAS_POR_SEGMENTO.generico;
  return definicoes
    .map((etapa, indice) => ({
      ...etapa,
      indice,
      itens: product.addons.filter((a) => etapaDoAdicional(segmento, a.name) === etapa.id),
    }))
    /* Montador estilo reel: Molho e Queijo existem sempre (ja vem
       incluido; o toque espalha/cai na pizza), mesmo sem adicional
       cadastrado. Tamanho vira pilulas P/M/G no topo da tela. */
    .filter((etapa) => etapa.id !== 'tamanho'
      && (etapa.itens.length
        || (montador && segmento === 'pizzaria' && ['molho', 'queijo'].includes(etapa.id))));
}
/* Produto "monte" (ou so com a estrutura cadastrada) monta etapa a
   etapa a partir da massa crua; produto pronto do cardapio (ex.:
   Calabresa) abre ja montado com o que ja vem. */
function ehProdutoMontador(segmento, product) {
  if (/monte|montar|montagem|do seu jeito/.test(plainText(product.name))) return true;
  const base = Array.isArray(product.baseIngredients) ? product.baseIngredients : [];
  if (segmento === 'pizzaria' && base.length
    && base.every((n) => ['massa', 'molho', 'queijo'].includes(camadaDoAdicional(segmento, n)))) return true;
  return false;
}
function ordemDeEmpilhamento(segmento, product) {
  const etapas = etapasDoProduto(segmento, product);
  const ordem = {};
  etapas.forEach((etapa) => etapa.itens.forEach((a) => { ordem[a.id] = etapa.indice; }));
  return (addon) => (ordem[addon.id] ?? 99);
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
function carregarScript(src) {
  /* Tenta de novo uma vez: falha de rede/deploy não pode deixar o
     visualizador travado na foto para sempre. */
  return new Promise((resolve) => {
    let tentativas = 0;
    const tentar = () => {
      tentativas++;
      const script = document.createElement('script');
      script.src = src;
      script.onload = () => resolve(true);
      script.onerror = () => {
        if (tentativas < 2) setTimeout(tentar, 1200);
        else resolve(false);
      };
      document.head.appendChild(script);
    };
    tentar();
  });
}
const visualPackPromises = {};
function ensureVisualPack(segmento) {
  if (window.VISUAL_REALISTA && window.VISUAL_REALISTA[segmento]) return Promise.resolve();
  if (!visualPackPromises[segmento]) {
    visualPackPromises[segmento] = carregarScript(`/cliente/visual-${segmento}.js?v=${VISUAL_VERSION}`);
  }
  return visualPackPromises[segmento];
}
let camadasPromise = null;
function ensureCamadas() {
  if (window.mountCamadas) return Promise.resolve();
  if (!camadasPromise) {
    camadasPromise = carregarScript(`/cliente/camadas-v2.js?v=${VISUAL_VERSION}`);
  }
  return camadasPromise;
}
function mountProduto3D(container, product, categoryName, segmento, chosen, removidos, montagem) {
  const selosEl = container.querySelector('.vr-selos');
  let view = null;
  let disposed = false;
  Promise.all([ensureVisualPack(segmento), ensureCamadas()]).then(() => {
    if (disposed || !container.isConnected) return;
    if (!window.mountCamadas) {
      container.classList.add('vr-sem3d');
      const dica = container.querySelector('.vr-dica');
      if (dica) dica.textContent = 'Visual não carregou agora — feche e abra o produto de novo.';
      return;
    }
    const pack = window.VISUAL_REALISTA && window.VISUAL_REALISTA[segmento];
    view = window.mountCamadas(container, {
      segmento, pack, product, chosen, removidos: removidos || new Set(), montagem: montagem || null,
      fotoUrl: product.image ? imageUrl(product.image) : '',
      camadaDoAdicional, escalaDoModelo,
      ordemDoAdicional: ordemDeEmpilhamento(segmento, product),
      onSelos(selos) {
        selosEl.innerHTML = selos.map((texto) => `<span class="vr-selo">${esc(texto)}</span>`).join('');
      },
    });
  });
  return {
    update() { if (view) view.update(); },
    dispose() { disposed = true; if (view) view.dispose(); },
  };
}
function openProduct(productId) {
  const product = findProduct(productId);
  if (!product) return;
  const chosen = {};
  const removidos = new Set();
  const ingredientesBase = Array.isArray(product.baseIngredients) ? product.baseIngredients : [];
  let qty = 1;
  const categoryName = categoryNameOf(product.id);
  const segmento = segmentoDoProduto(product, categoryName);
  const ehBebida = /bebida|refrigerante|suco|agua|cerveja/.test(plainText(`${product.name} ${categoryName}`));
  const mostrarVisual = !!product.image || !ehBebida;
  /* Montador passo a passo só onde há modelo 3D e adicionais reais;
     bebida/sem visual mantém a lista simples de sempre. */
  const ehMontador = mostrarVisual && ehProdutoMontador(segmento, product);
  /* Estado visual da montagem etapa a etapa (reel): nivel 0 = massa
     crua/tigela vazia/prato vazio, 1 = molho espalhado/acai na
     tigela, 2 = queijo ralado por cima; final = pao de cima fecha. */
  const montagem = ehMontador ? { ativo: true, nivel: 0, final: false } : null;
  const etapas = mostrarVisual && (product.addons.length || ehMontador)
    ? etapasDoProduto(segmento, product, ehMontador) : [];
  const montarPorEtapas = etapas.length > 0;
  const itensTamanho = product.addons.filter((a) => etapaDoAdicional(segmento, a.name) === 'tamanho');
  let etapaAtual = 0; /* etapas.length = revisão final */

  const TITULO_MONTADOR = {
    pizzaria: 'Monte sua pizza', hamburgueria: 'Monte seu lanche',
    acaiteria: 'Monte seu açaí', restaurante: 'Monte seu prato', generico: 'Monte do seu jeito',
  };
  /* Título grande em duas cores, como no reel: última palavra na
     cor de destaque da loja. */
  function tituloDuasCores(texto) {
    const partes = String(texto || '').trim().split(/\s+/);
    if (partes.length < 2) return esc(texto);
    return `${esc(partes.slice(0, -1).join(' '))} <em>${esc(partes[partes.length - 1])}</em>`;
  }
  openSheet(`
    <div class="produto-tela">
    <div class="produto-kicker">${esc(state.store ? state.store.name : '')}${montarPorEtapas ? ' · monte do seu jeito' : ''}</div>
    <h2 class="produto-titulo">${tituloDuasCores(montarPorEtapas ? TITULO_MONTADOR[segmento] : product.name)}</h2>
    <p class="produto-sub">${montarPorEtapas && plainText(product.name) !== plainText(TITULO_MONTADOR[segmento]) ? `${esc(product.name)} · ` : ''}${esc(product.description)}</p>
    ${itensTamanho.length ? '<div class="tam-topo" id="tamTopo" aria-label="Tamanho"></div>' : ''}
    ${mostrarVisual ? `
    <div class="visual-realista" id="visualRealista" data-segmento="${segmento}" role="img" aria-label="Produto montado em camadas: ${esc(product.name)}. Arraste para inclinar e ver as camadas, pinça para zoom">
      <div class="vr-canvas" aria-hidden="true"></div>
      <div class="vr-carregando" aria-hidden="true">Montando seu produto…</div>
      <img class="vr-fallback" src="${esc(product.image ? imageUrl(product.image) : productImageUrl(product, categoryName))}" alt="${esc(product.name)}" draggable="false">
      <div class="vr-selos" aria-hidden="true"></div>
      <div class="vr-controles">
        <button type="button" data-vr-zoom="-1" aria-label="Diminuir zoom">−</button>
        <button type="button" data-vr-reset>Centralizar</button>
        <button type="button" data-vr-zoom="1" aria-label="Aumentar zoom">+</button>
      </div>
      <div class="vr-dica">Arraste para inclinar · pinça para zoom</div>
    </div>` : `<img class="product-photo" src="${esc(productImageUrl(product, categoryName))}" alt="${esc(product.name)}">`}
    ${ingredientesBase.length ? `
    <div class="base-ingredientes" id="baseIngredientes">
      <div class="montador-titulo">O que já vem</div>
      <div class="montador-dica">Toque no × para excluir o que você não quer</div>
      <div class="base-chips">
        ${ingredientesBase.map((nome) => `
          <button type="button" class="base-chip" data-base-ingrediente="${esc(nome)}" aria-pressed="false">
            <span>${esc(nome)}</span><span class="base-chip-x" aria-hidden="true">×</span>
          </button>`).join('')}
      </div>
    </div>` : ''}
    ${montarPorEtapas ? '<div class="montador" id="montador"></div>' : `
    <div id="addonList"></div>`}
    <div class="field produto-obs">
      <label for="itemNote">Observação (ex.: sem cebola, ponto da carne)</label>
      <input id="itemNote" type="text" maxlength="200" placeholder="Opcional">
    </div>
    <div class="addon-row produto-qtd">
      <div class="name">Quantidade</div>
      <div class="stepper">
        <button type="button" id="qtyDec" aria-label="Diminuir">−</button>
        <span class="qty" id="qtyMain">1</span>
        <button type="button" id="qtyInc" aria-label="Aumentar">+</button>
      </div>
    </div>
    <div class="produto-rodape">
      <button class="primary-btn produto-add" id="addToCart" type="button"></button>
    </div>
    </div>`);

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
    const totalMontador = sheetContent.querySelector('.montador-total');
    if (totalMontador) totalMontador.textContent = money(lineTotal());
    if (state.productView) state.productView.update();
  }
  /* Foto do ingrediente no círculo: a própria camada fotorrealista
     do pack do segmento, recortada em círculo. Sem camada conhecida,
     círculo com a inicial — nunca quebra. */
  function fotoIngrediente(a) {
    const pack = window.VISUAL_REALISTA && window.VISUAL_REALISTA[segmento];
    if (!pack || !pack.camadas) return '';
    let chave = camadaDoAdicional(segmento, a.name);
    if (chave === 'pao') chave = 'paoTopo';
    return (chave && pack.camadas[chave]) || '';
  }
  function circuloIngrediente(a) {
    const qtd = chosen[a.id] || 0;
    const foto = fotoIngrediente(a);
    return `
      <div class="ing ${qtd ? 'escolhido' : ''}">
        <button type="button" class="ing-circulo" data-inc="${a.id}"
          aria-label="Adicionar ${esc(a.name)}" ${qtd >= a.maxQty ? 'disabled' : ''}>
          ${foto ? `<img src="${foto}" alt="" draggable="false">`
            : `<span class="ing-inicial" aria-hidden="true">${esc((a.name.trim()[0] || '+').toUpperCase())}</span>`}
          ${qtd ? `<span class="ing-selo" aria-hidden="true">${qtd > 1 ? qtd : '✓'}</span>` : ''}
        </button>
        ${qtd ? `<button type="button" class="ing-menos" data-dec="${a.id}" aria-label="Diminuir ${esc(a.name)}">−</button>` : ''}
        <div class="ing-nome">${esc(a.name)}</div>
        <div class="ing-preco">${a.priceCents ? `+ ${money(a.priceCents)}` : 'Grátis'}</div>
      </div>`;
  }
  function gradeIngredientes(itens) {
    return `<div class="ing-grade">${itens.map(circuloIngrediente).join('')}</div>`;
  }
  /* Molho/queijo que ja vem incluido: circulo tocavel sem preco --
     o toque espalha o molho em espiral / derruba o queijo ralado. */
  function circuloVirtual(etapaId) {
    const pack = window.VISUAL_REALISTA && window.VISUAL_REALISTA[segmento];
    const chave = etapaId === 'molho' ? 'molhoEspiral' : 'queijoRalado';
    const foto = pack && pack.camadas ? pack.camadas[chave] : '';
    const ativo = montagem && montagem.nivel >= (etapaId === 'molho' ? 1 : 2);
    const nome = etapaId === 'molho' ? 'Molho de tomate' : 'Mussarela ralada';
    return `<div class="ing-grade"><div class="ing ${ativo ? 'escolhido' : ''}">
      <button type="button" class="ing-circulo" data-virtual="${etapaId}"
        aria-label="${ativo ? 'Tirar' : 'Adicionar'} ${nome}" aria-pressed="${!!ativo}">
        ${foto ? `<img src="${foto}" alt="" draggable="false">` : `<span class="ing-inicial" aria-hidden="true">${nome[0]}</span>`}
        ${ativo ? '<span class="ing-selo" aria-hidden="true">✓</span>' : ''}
      </button>
      ${ativo ? `<button type="button" class="ing-menos" data-virtual="${etapaId}" aria-label="Tirar ${nome}">−</button>` : ''}
      <div class="ing-nome">${nome}</div>
      <div class="ing-preco">Já vem incluído</div>
    </div></div>`;
  }
  function desenharTamTopo() {
    const caixa = document.getElementById('tamTopo');
    if (!caixa) return;
    caixa.innerHTML = itensTamanho.map((a) => {
      const nome = plainText(a.name);
      const ml = /(\d{3,4})\s*ml/.exec(nome);
      const rotulo = ml ? `${ml[1]}ml`
        : /pequena|broto/.test(nome) ? 'P'
        : /media/.test(nome) ? 'M'
        : /grande|familia|gigante/.test(nome) ? 'G' : a.name;
      return `<button type="button" class="tam-topo-pilula ${chosen[a.id] ? 'ativa' : ''}"
        data-tamanho="${a.id}" aria-pressed="${!!chosen[a.id]}"
        aria-label="Tamanho ${esc(a.name)}${a.priceCents ? `, mais ${money(a.priceCents)}` : ''}">${esc(rotulo)}</button>`;
    }).join('');
  }
  /* Avanca o estado visual conforme a etapa alcancada: sair do
     Molho espalha o molho, sair do Queijo derruba o queijo. */
  function sincronizarMontagem() {
    if (!montagem) return;
    const ids = etapas.map((e) => e.id);
    const alcancada = etapaAtual >= etapas.length ? ids.length : etapaAtual;
    if (segmento === 'pizzaria') {
      if (alcancada > ids.indexOf('molho')) montagem.nivel = Math.max(montagem.nivel, 1);
      if (alcancada > ids.indexOf('queijo')) montagem.nivel = Math.max(montagem.nivel, 2);
    } else if (segmento === 'acaiteria' && alcancada >= 1) {
      montagem.nivel = Math.max(montagem.nivel, 1);
    }
    montagem.final = etapaAtual >= etapas.length;
  }
  /* Tamanho em pílulas P/M/G, escolha única, como no reel. */
  function pilulaTamanho(a) {
    const qtd = chosen[a.id] || 0;
    const nome = plainText(a.name);
    const ml = /(\d{3,4})\s*ml/.exec(nome);
    const rotulo = ml ? `${ml[1]}ml`
      : /pequena|broto/.test(nome) ? 'P'
      : /media/.test(nome) ? 'M'
      : /grande|familia|gigante/.test(nome) ? 'G'
      : a.name;
    return `
      <button type="button" class="tam-pilula ${qtd ? 'ativa' : ''}" data-tamanho="${a.id}"
        aria-pressed="${!!qtd}" aria-label="Tamanho ${esc(a.name)}">
        <strong>${esc(rotulo)}</strong>
        <span>${esc(a.name)}${a.priceCents ? ` · + ${money(a.priceCents)}` : ''}</span>
      </button>`;
  }
  function desenharGradeSimples() {
    const caixa = document.getElementById('addonList');
    if (!caixa) return;
    caixa.innerHTML = mostrarVisual && product.addons.length
      ? `<div class="montador-titulo">Adicionais</div>
         <div class="montador-dica">Toque no ingrediente para adicionar</div>
         ${gradeIngredientes(product.addons)}`
      : product.addons.map((a) => `
        <div class="addon-row">
          <div>
            <div class="name">${esc(a.name)}</div>
            <div class="sub">${a.priceCents ? `+ ${money(a.priceCents)}` : 'Grátis'}${a.maxQty > 1 ? ` · até ${a.maxQty}` : ''}</div>
          </div>
          <div class="stepper">
            <button type="button" data-dec="${a.id}" aria-label="Diminuir">−</button>
            <span class="qty" id="qty-${a.id}">${chosen[a.id] || 0}</span>
            <button type="button" data-inc="${a.id}" aria-label="Aumentar">+</button>
          </div>
        </div>`).join('');
  }
  function sugestoesAcompanhamento() {
    const sugestoes = [];
    for (const cat of (state.menu ? state.menu.categories : [])) {
      for (const item of cat.products) {
        if (item.id === product.id || !item.available) continue;
        if (/bebida|refrigerante|suco|agua|cerveja|acompanhamento|fritas|sobremesa|doce/.test(
          plainText(`${cat.name} ${item.name}`))) sugestoes.push(item);
        if (sugestoes.length >= 3) return sugestoes;
      }
    }
    return sugestoes;
  }
  function desenharMontador() {
    const caixa = document.getElementById('montador');
    if (!caixa) return;
    const revisao = etapaAtual >= etapas.length;
    const etapa = etapas[Math.min(etapaAtual, etapas.length - 1)];
    const escolhidos = product.addons.filter((a) => chosen[a.id]);
    caixa.innerHTML = `
      <div class="montador-topo">
        <div>
          <div class="montador-titulo">${revisao ? 'Pronto! Confira sua montagem' : `${etapaAtual + 1} de ${etapas.length} · ${esc(etapa.titulo)}`}</div>
          <div class="montador-dica">${revisao ? 'Toque numa etapa para voltar e ajustar' : esc(etapa.dica)}</div>
        </div>
        <div class="montador-total">${money(lineTotal())}</div>
      </div>
      <div class="montador-progresso" aria-hidden="true">
        ${etapas.map((e, i) => `<span class="progresso-ponto ${i < etapaAtual || revisao ? 'feito' : ''} ${i === etapaAtual ? 'atual' : ''}"></span>`).join('')}
      </div>
      <div class="montador-etapas" role="tablist" aria-label="Etapas da montagem">
        ${etapas.map((e, i) => {
          const qtdEtapa = e.itens.reduce((soma, a) => soma + (chosen[a.id] || 0), 0);
          return `<button type="button" role="tab" data-etapa="${i}"
            class="montador-chip ${i === etapaAtual ? 'ativa' : ''} ${qtdEtapa ? 'com-escolha' : ''}"
            aria-selected="${i === etapaAtual}">${esc(e.titulo)}${qtdEtapa ? `<span class="chip-contador">${qtdEtapa}</span>` : ''}</button>`;
        }).join('')}
      </div>
      ${revisao ? `
        <div class="montador-resumo">
          <div class="addon-row"><div class="name">${esc(product.name)}</div><div>${money(product.priceCents)}</div></div>
          ${escolhidos.length ? escolhidos.map((a) => `
            <div class="addon-row"><div class="name">+ ${chosen[a.id]}x ${esc(a.name)}</div>
            <div>${a.priceCents ? money(a.priceCents * chosen[a.id]) : 'Grátis'}</div></div>`).join('')
            : '<p class="montador-dica">Nenhum adicional escolhido — do jeitinho do cardápio.</p>'}
        </div>
        ${sugestoesAcompanhamento().length ? `
        <div class="montador-sugestoes">
          <div class="montador-titulo">Vai um acompanhamento?</div>
          ${sugestoesAcompanhamento().map((item) => `
            <div class="addon-row">
              <div><div class="name">${esc(item.name)}</div><div class="sub">${money(item.priceCents)}</div></div>
              <button type="button" class="montador-add" data-sugestao="${item.id}">Adicionar</button>
            </div>`).join('')}
        </div>` : ''}`
      : etapa.id === 'tamanho'
        ? `<div class="tam-pilulas">${etapa.itens.map(pilulaTamanho).join('')}</div>`
        : `<div class="montador-itens">${etapa.itens.length ? gradeIngredientes(etapa.itens) : circuloVirtual(etapa.id)}</div>`}
      <div class="montador-nav">
        <button type="button" class="secondary-btn montador-voltar" data-nav="-1" ${etapaAtual === 0 ? 'disabled' : ''}>Voltar</button>
        ${revisao ? '' : `<button type="button" class="primary-btn montador-continuar" data-nav="1">${etapaAtual === etapas.length - 1 ? 'Revisar montagem' : `Continuar · ${esc(etapas[etapaAtual + 1].titulo)}`}</button>`}
      </div>`;
  }
  /* Delegação: os botões do montador são redesenhados a cada etapa,
     então um único ouvinte na folha trata toque, etapa e navegação.
     Cada toque atualiza preço e modelo na hora (refresh). */
  sheetContent.addEventListener('click', (e) => {
    if (document.getElementById('addToCart') !== addBtn) return; /* folha trocou */
    const inc = e.target.closest('[data-inc]');
    const dec = e.target.closest('[data-dec]');
    const chip = e.target.closest('[data-etapa]');
    const nav = e.target.closest('[data-nav]');
    const sugestao = e.target.closest('[data-sugestao]');
    const pilula = e.target.closest('[data-tamanho]');
    const chipBase = e.target.closest('[data-base-ingrediente]');
    const virtual = e.target.closest('[data-virtual]');
    if (virtual && montagem) {
      const nivelAlvo = virtual.dataset.virtual === 'molho' ? 1 : 2;
      montagem.nivel = montagem.nivel >= nivelAlvo ? nivelAlvo - 1 : nivelAlvo;
      desenharMontador();
      refresh();
      return;
    }
    if (pilula) {
      const id = pilula.dataset.tamanho;
      const jaEscolhido = !!chosen[id];
      for (const a of product.addons) {
        if (etapaDoAdicional(segmento, a.name) === 'tamanho') chosen[a.id] = 0;
      }
      chosen[id] = jaEscolhido ? 0 : 1;
      desenharTamTopo();
      if (montarPorEtapas) desenharMontador();
  else desenharGradeSimples();
  if (mostrarVisual) {
    ensureVisualPack(segmento).then(() => {
      if (document.getElementById('addToCart') !== addBtn) return;
      if (montarPorEtapas) desenharMontador();
      else desenharGradeSimples();
    });
  }
      refresh();
      return;
    }
    if (chipBase) {
      const nome = chipBase.dataset.baseIngrediente;
      if (removidos.has(nome)) removidos.delete(nome); else removidos.add(nome);
      const fora = removidos.has(nome);
      chipBase.classList.toggle('removido', fora);
      chipBase.setAttribute('aria-pressed', String(fora));
      chipBase.querySelector('.base-chip-x').textContent = fora ? '↩' : '×';
      refresh();
      return;
    }
    if (inc || dec) {
      const id = (inc || dec).dataset.inc || (inc || dec).dataset.dec;
      const addon = product.addons.find((a) => String(a.id) === String(id));
      if (!addon) return;
      chosen[id] = inc
        ? Math.min(addon.maxQty, (chosen[id] || 0) + 1)
        : Math.max(0, (chosen[id] || 0) - 1);
      /* Toque em molho/queijo muda a pizza na hora (reel) */
      if (montagem && segmento === 'pizzaria') {
        const etapaAddon = etapaDoAdicional(segmento, addon.name);
        if (inc && etapaAddon === 'molho') montagem.nivel = Math.max(montagem.nivel, 1);
        if (inc && etapaAddon === 'queijo') montagem.nivel = Math.max(montagem.nivel, 2);
      }
      if (montarPorEtapas) desenharMontador();
      else if (mostrarVisual) desenharGradeSimples();
      else {
        const el = document.getElementById(`qty-${id}`);
        if (el) el.textContent = chosen[id];
      }
      refresh();
    } else if (chip) {
      etapaAtual = Number(chip.dataset.etapa);
      sincronizarMontagem();
      desenharMontador();
      refresh();
    } else if (nav) {
      etapaAtual = Math.max(0, Math.min(etapas.length, etapaAtual + Number(nav.dataset.nav)));
      sincronizarMontagem();
      desenharMontador();
      refresh();
    } else if (sugestao && !sugestao.disabled) {
      const item = findProduct(Number(sugestao.dataset.sugestao));
      if (!item) return;
      state.cart.push({
        product: { id: item.id, name: item.name, priceCents: item.priceCents },
        qty: 1, addons: [], note: '',
      });
      saveCart();
      updateCartBar();
      sugestao.textContent = 'Adicionado ✓';
      sugestao.disabled = true;
    }
  });
  desenharTamTopo();
  if (montarPorEtapas) desenharMontador();
  document.getElementById('qtyInc').addEventListener('click', () => { qty = Math.min(50, qty + 1); document.getElementById('qtyMain').textContent = qty; refresh(); });
  document.getElementById('qtyDec').addEventListener('click', () => { qty = Math.max(1, qty - 1); document.getElementById('qtyMain').textContent = qty; refresh(); });
  addBtn.addEventListener('click', () => {
    state.cart.push({
      product: { id: product.id, name: product.name, priceCents: product.priceCents },
      qty,
      addons: product.addons.filter((a) => chosen[a.id]).map((a) => ({ addon: { id: a.id, name: a.name, priceCents: a.priceCents }, qty: chosen[a.id] })),
      removedIngredients: [...removidos],
      note: document.getElementById('itemNote').value.trim(),
    });
    saveCart();
    closeSheet();
    updateCartBar();
  });
  refresh();

  if (mostrarVisual) {
    const container = document.getElementById('visualRealista');
    if (container) state.productView = mountProduto3D(container, product, categoryName, segmento, chosen, removidos, montagem);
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
          ${(item.removedIngredients || []).length ? `<div class="addons">Sem: ${item.removedIngredients.map(esc).join(', ')}</div>` : ''}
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
            removedIngredients: item.removedIngredients || [],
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
