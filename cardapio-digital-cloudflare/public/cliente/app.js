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
  const m = /^upload:(\d+)$/.exec(image);
  if (m) return `/api/uploads/${m[1]}`;
  return `/cliente/assets/${image}`;
}
function plainText(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
/* Na lista a foto aparece com 96 px: usa a versão leve (15 KB em vez de
   200 KB) das fotos de exemplo. Foto enviada pelo dono vai como está. */
function fotoDaLista(url) {
  return url.replace(/^\/cliente\/assets\/([\w-]+)\.jpg$/, '/cliente/assets/mini/$1.webp');
}
/* Foto da loja, se houver. Produto sem foto ganha o retrato montado com
   os próprios ingredientes (montagem.js), feito aqui no aparelho. */
function productImageUrl(product) {
  return product && /^upload:/.test(product.image || '') ? imageUrl(product.image) : '';
}
/* Foto de banco que vem com a plataforma: só entra quando não há como
   montar o prato, para todos os produtos da loja terem o mesmo padrão. */
function fotoDeExemplo(product) { return product && product.image && !productImageUrl(product) ? imageUrl(product.image) : ''; }
function categoryNameOf(productId) {
  for (const cat of (state.menu ? state.menu.categories : [])) {
    if (cat.products.some((p) => String(p.id) === String(productId))) return cat.name;
  }
  return '';
}
/* Tema de cores da loja: vem do payload público (store.theme) e é aplicado
   nas variáveis CSS da página. 'atual' é a identidade padrão. */
const THEME_VARS = {
  atual: { '--accent': '#2f3bf0', '--accent-2': '#7f8bff', '--on-accent': '#ffffff' },
  'padrao-azul': { '--accent': '#0a6fd8', '--accent-2': '#7cc4f7', '--on-accent': '#ffffff' },
  'acai-roxo': { '--accent': '#6d28d9', '--accent-2': '#c9b2ff', '--on-accent': '#ffffff' },
  'hamburguer-laranja': { '--accent': '#e5480a', '--accent-2': '#ffc93c', '--on-accent': '#ffffff' },
  'hotdog-vermelho': { '--accent': '#d3123c', '--accent-2': '#ff9bb0', '--on-accent': '#ffffff' },
};
/* Cor do bloco atrás da comida: uma por categoria, para o olho achar a
   seção pela cor. Escolhidas para contrastar com comida (que é quente). */
const BLOCOS = ['piscina', 'goiaba', 'lilas', 'manga', 'menta'];
function blocoDaCategoria(indice) { return BLOCOS[Math.max(0, indice) % BLOCOS.length]; }
function blocoDoProduto(id) {
  const reais = (state.menu ? state.menu.categories : []).filter((c) => !(c.products[0] && c.products[0].builder));
  const i = reais.findIndex((c) => c.products.some((p) => String(p.id) === String(id))); return i < 0 ? 'manga' : blocoDaCategoria(i);
}
function applyStoreTheme(store) {
  const vars = THEME_VARS[store && store.theme] || THEME_VARS.atual;
  for (const [name, value] of Object.entries(vars)) {
    document.documentElement.style.setProperty(name, value);
  }
  document.documentElement.dataset.theme = (store && store.theme) || 'atual';
}
async function api(path, opts = {}) {
  /* semResposta: não dá para saber se o servidor recebeu (rede caiu, demorou
     demais ou erro interno). É diferente de um pedido recusado. */
  const corte = new AbortController(); const prazo = setTimeout(() => corte.abort(), opts.prazo || 25000);
  try {
    let res; let data;
    try {
      res = await fetch(path, { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined, signal: corte.signal });
      data = await res.json().catch((e) => { if (res.ok) throw e; return {}; });
    } catch { throw Object.assign(new Error('Sem conexão no momento. Confira a internet e tente de novo.'), { semResposta: true }); }
    if (!res.ok) throw Object.assign(new Error(data.error || 'Algo deu errado. Tente de novo.'), { code: data.code, status: res.status, semResposta: res.status >= 500 });
    return data;
  } finally { clearTimeout(prazo); }
}
function openSheet(html) {
  sheetContent.innerHTML = html;
  sheetBackdrop.hidden = false;
  sheetContent.closest('.sheet').scrollTop = 0; /* não herda a rolagem do produto anterior */
  document.body.style.overflow = 'hidden';
}
function closeSheet() {
  sheetBackdrop.hidden = true;
  document.body.style.overflow = '';
  if (state.productView) { state.productView.dispose(); state.productView = null; }
  if (state.trackTimer) { clearInterval(state.trackTimer); state.trackTimer = null; }
  if (state.menuNovo) { const f = state.menuNovo; state.menuNovo = null; f(); }
}
document.getElementById('sheetClose').addEventListener('click', closeSheet);
sheetBackdrop.addEventListener('click', (e) => { if (e.target === sheetBackdrop) closeSheet(); });
document.getElementById('trackOpen').addEventListener('click', () => openTrackForm(ultimoPedido()));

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
  document.body.classList.remove('na-loja');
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
      <header class="lojas-topo">
        <h1>Peça direto com a loja</h1>
        <p>Sem comissão de aplicativo: seu pedido vai direto para quem prepara.</p>
      </header>
      <div class="store-list">
        ${stores.map((s) => `
          <a class="store-card" href="/loja/${esc(s.slug)}">
            <img class="store-card-capa" src="${esc(capaDaLoja(s))}" alt="" loading="lazy" decoding="async">
            <span class="store-card-corpo">
              ${s.logoUrl ? `<img class="store-logo" src="${esc(s.logoUrl)}" alt="">` : `<span class="store-logo iniciais" aria-hidden="true">${esc(iniciais(s.name))}</span>`}
              <span class="store-card-texto">
                <strong>${esc(s.name)}</strong>
                <small>${esc(s.tagline || KIND_SLOGAN[s.kind] || KIND_SLOGAN.outro)}</small>
                <span class="store-card-info"><i class="${s.isOpen ? 'aberta' : 'fechada'}">${s.isOpen ? 'Aberta' : 'Fechada'}</i> ${s.etaMin}–${s.etaMax} min, entrega ${s.deliveryFeeCents ? money(s.deliveryFeeCents) : 'grátis'}${s.rating.count ? `, ★ ${s.rating.average.toFixed(1)}` : ''}</span>
              </span>
            </span>
          </a>`).join('')}
      </div>`;
  } catch (err) {
    app.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
  }
}

/* ---------- cardápio ---------- */
/* O último cardápio visto abre na hora e é conferido por trás. O preço
   que vale é sempre o do servidor, recalculado no pedido. */
function cardapioGuardado(slug) {
  try { return JSON.parse(localStorage.getItem(`menu:${slug}`) || 'null'); } catch { return null; }
}
async function renderMenu(slug) {
  state.cart = loadCart(slug);
  let naTela = '';
  const mostrar = (menu, texto) => {
    naTela = texto;
    state.menu = menu;
    state.store = menu.store;
    applyStoreTheme(menu.store);
    footer.textContent = `${menu.store.name} · cardápio digital`;
    drawMenu();
  };
  const antigo = cardapioGuardado(slug);
  if (antigo && antigo.store && Array.isArray(antigo.categories)) mostrar(antigo, JSON.stringify(antigo));
  else app.innerHTML = '<div class="loading">Carregando cardápio…</div>';
  try {
    const menu = await api(`/api/stores/${encodeURIComponent(slug)}/menu`);
    const texto = JSON.stringify(menu);
    try { localStorage.setItem(`menu:${slug}`, texto); } catch { /* sem espaço: segue sem guardar */ }
    if (texto !== naTela) {
      /* não troca a tela debaixo de um produto aberto */
      if (naTela && !sheetBackdrop.hidden) { state.menuNovo = () => mostrar(menu, texto); } else mostrar(menu, texto);
    }
    prepararMotor();
  } catch (err) {
    try { localStorage.removeItem(`menu:${slug}`); } catch { /* ok */ }
    app.innerHTML = `<div class="glass"><h1 style="margin-top:0">Cardápio indisponível</h1><p>${esc(err.message)}</p><p><a href="/" style="color:var(--accent-2)">Ver outras lojas</a></p></div>`;
  }
}
/* Com o cardápio na tela e o aparelho livre, já baixa a montagem: o
   primeiro produto abre sem espera. Respeita a economia de dados. */
function prepararMotor() {
  if (navigator.connection && navigator.connection.saveData) return;
  const quandoLivre = window.requestIdleCallback || ((f) => setTimeout(f, 1200));
  quandoLivre(() => carregarMontagem(), { timeout: 2500 });
}

function loadCart(slug) {
  try { return JSON.parse(localStorage.getItem(`cart:${slug}`) || '[]'); } catch { return []; }
}
function saveCart() {
  if (state.store) localStorage.setItem(`cart:${state.store.slug}`, JSON.stringify(state.cart));
}

const ICONE = {
  lixo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>',
  certo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  casa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 11 8-7 8 7v8a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"/></svg>',
  nota: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9.5 8h5M9.5 12h5"/></svg>',
  etiqueta: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12V4h8l8 8-8 8z"/><circle cx="8.5" cy="8.5" r="1"/></svg>',
  busca: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/></svg>',
  relogio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  moto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M9 17h6l-3-8H9m3 0h4l2 5M4 11h4"/></svg>',
  local: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
  sacola: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 8h14l-1 12H6L5 8z"/><path d="M9 8V7a3 3 0 0 1 6 0v1"/></svg>',
};
function fotoDoCartao(p) {
  const url = productImageUrl(p);
  return url ? `<span class="foto"><img src="${esc(fotoDaLista(url))}" alt="" loading="lazy" decoding="async"></span>`
    : `<span class="foto retrato" data-retrato="${esc(p.id)}"></span>`;
}
function cartaoDeProduto(p, bloco = 'piscina') {
  if (p.builder) {
    return `
      <button class="monte-faixa bloco-manga ${p.available ? '' : 'unavailable'}" type="button" data-product="${esc(p.id)}" ${p.available ? '' : 'disabled'}>
        <span class="monte-texto"><strong>${esc(p.name)}</strong><span>${esc(p.description)}</span>
        <span class="monte-acao">Montar o meu</span><small>A partir de ${money(p.priceCents)}</small></span>
        ${fotoDoCartao(p)}
      </button>`;
  }
  return `
    <button class="product-card bloco-${bloco} ${p.available ? '' : 'unavailable'}" type="button" data-product="${esc(p.id)}" ${p.available ? '' : 'disabled'}>
      <span class="info">
        <strong class="nome">${esc(p.name)}</strong>
        ${p.description ? `<span class="descricao">${esc(p.description)}</span>` : ''}
        <span class="price">${money(p.priceCents)}${p.available ? '' : ' <em>indisponível</em>'}</span>
      </span>
      ${fotoDoCartao(p)}
      ${p.available ? '<span class="mais" aria-hidden="true">+</span>' : ''}
    </button>`;
}
function drawMenu() {
  const s = state.store;
  app.innerHTML = `
    ${storeHero(s)}
    ${s.isOpen ? '' : '<div class="closed-banner" role="status"><strong>A loja está fechada agora.</strong> Pode olhar o cardápio à vontade; os pedidos voltam quando ela abrir.</div>'}
    <label class="busca">${ICONE.busca}<input id="search" type="search" placeholder="${{ hamburgueria: 'Buscar lanche, combo, batata…', pizzaria: 'Buscar sabor, bebida…', restaurante: 'Buscar prato, marmita…' }[s.kind] || 'Buscar no cardápio'}" aria-label="Buscar no cardápio" value="${esc(state.search)}"></label>
    <nav class="circulos" id="catCirculos" aria-label="Categorias"></nav>
    <nav class="cat-abas" id="catAbas" aria-label="Categorias, atalho"></nav>
    <div id="listaCardapio"></div>
    <button class="cart-bar" id="cartBar" type="button" hidden></button>
    <nav class="nav-baixo" aria-label="Menu">
      <button type="button" class="ativa" data-ir="inicio"><i>${ICONE.casa}</i>Início</button><button type="button" data-ir="buscar"><i>${ICONE.busca}</i>Buscar</button>
      <button type="button" data-ir="pedidos"><i>${ICONE.nota}</i>Pedidos</button><button type="button" data-ir="sacola" id="navSacola"><i>${ICONE.sacola}</i><span>Sacola</span></button>
    </nav>`;
  document.body.classList.add('na-loja');
  app.querySelector('.nav-baixo').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ir]'); if (!b) return; const ir = b.dataset.ir; const campo = document.getElementById('search');
    if (ir === 'inicio') { if (state.search) { state.search = ''; campo.value = ''; desenharLista(); } window.scrollTo({ top: 0, behavior: 'smooth' }); }
    else if (ir === 'buscar') { campo.focus({ preventScroll: true }); window.scrollTo({ top: campo.getBoundingClientRect().top + window.scrollY - 14, behavior: 'smooth' }); }
    else if (ir === 'pedidos') openTrackForm(ultimoPedido());
    else if (cartCount() && state.store.isOpen) openCheckout();
    else openSheet(`<h2>Sua sacola</h2><p class="desc">${state.store.isOpen ? 'Ainda está vazia. Escolha um item do cardápio e toque em Adicionar.' : 'A loja está fechada agora. Os pedidos voltam quando ela abrir.'}</p><button class="primary-btn" type="button" id="voltarAoCardapio">Ver o cardápio</button>`);
    const v = document.getElementById('voltarAoCardapio'); if (v) v.addEventListener('click', closeSheet);
  });
  const search = document.getElementById('search');
  search.addEventListener('input', () => { state.search = search.value; desenharLista(); });
  document.getElementById('listaCardapio').addEventListener('click', (e) => {
    const b = e.target.closest('[data-product]'); if (b) openProduct(b.dataset.product);
  });
  desenharLista(); adiantar3d();
  updateCartBar();
}
/* Só a lista muda enquanto se digita: capa e busca ficam no lugar. */
function miniDaCategoria(cat) {
  const p = cat.products.find((x) => !productImageUrl(x)) || cat.products[0]; const url = productImageUrl(p);
  return url ? `<img src="${esc(fotoDaLista(url))}" alt="" class="cheia">` : `<span data-retrato="${esc(p.id)}"></span>`;
}
function desenharLista() {
  const s = state.store; const q = plainText(state.search).trim();
  const cats = state.menu.categories.map((cat) => ({
    ...cat, products: cat.products.filter((p) => !q || plainText(`${p.name} ${p.description} ${cat.name}`).includes(q)),
  })).filter((cat) => cat.products.length);
  const abas = document.getElementById('catAbas'); const comAbas = cats.filter((c) => !c.products[0].builder);
  const circulos = document.getElementById('catCirculos'); abas.hidden = circulos.hidden = comAbas.length < 2;
  abas.innerHTML = comAbas.map((cat, i) => `<button type="button" class="cat-aba ${i ? '' : 'ativa'}" data-cat="${cats.indexOf(cat)}">${esc(cat.name)}</button>`).join('');
  circulos.innerHTML = comAbas.map((cat) => `<button type="button" class="circulo" data-cat="${cats.indexOf(cat)}"><span class="aba-foto bloco-${blocoDoProduto(cat.products[0].id)}">${miniDaCategoria(cat)}</span>${esc(cat.name)}</button>`).join('');
  document.getElementById('listaCardapio').innerHTML = cats.length ? cats.map((cat, i) => `
      <section class="categoria">
      ${cat.products[0].builder && cat.products.length === 1 ? '' : `<h2 class="cat-title" id="cat-${i}">${esc(cat.name)}</h2>`}
      <div class="product-grid ${s.productLayout === 'grade' ? 'layout-grade' : 'layout-lista'}">${cat.products.map((p) => cartaoDeProduto(p, blocoDoProduto(p.id))).join('')}</div>
      </section>`).join('')
    : `<div class="vazio"><strong>Nada com “${esc(state.search)}”</strong><span>Tente outro nome ou veja o cardápio inteiro.</span><button type="button" class="secondary-btn" id="limparBusca">Ver tudo</button></div>`;
  const limpar = document.getElementById('limparBusca');
  if (limpar) limpar.addEventListener('click', () => { state.search = ''; document.getElementById('search').value = ''; desenharLista(); });
  ligarAbasDeCategoria();
  ligarRetratos();
}
/* ---------- retratos ----------
   Desenhados quando o cartão chega perto da tela, um por vez, e
   guardados: rolar e buscar não refaz nada. */
const retratos = new Map(); let observadorRetratos = null;
function ligarRetratos() {
  if (observadorRetratos) observadorRetratos.disconnect();
  observadorRetratos = new IntersectionObserver((itens) => {
    for (const it of itens) if (it.isIntersecting) { observadorRetratos.unobserve(it.target); porRetrato(it.target); }
  }, { rootMargin: '500px 0px' });
  app.querySelectorAll('[data-retrato]').forEach((el) => {
    const pronto = retratos.get(chaveDoRetrato(el));
    if (pronto) colocarRetrato(el, pronto); else observadorRetratos.observe(el);
  });
}
function colocarRetrato(el, url) { el.innerHTML = `<img src="${url}" alt="" decoding="async">`; el.classList.add('pronto'); }
/* Quatro por vez: uma imagem lenta não segura as outras. O mesmo prato
   (topo, aba e lista) é montado uma vez só. */
const pistas = Array.from({ length: 4 }, () => Promise.resolve()); let proximaPista = 0; const montando = new Map();
function chaveDoRetrato(el) { const p = findProduct(el.dataset.retrato); return `${state.store.slug}:${el.dataset.retrato}${p && (p.builder || el.dataset.grande) ? ':g' : ''}`; }
function porRetrato(el) {
  const product = findProduct(el.dataset.retrato); if (!product) return; const chave = chaveDoRetrato(el);
  if (!montando.has(chave)) {
    const i = proximaPista++ % pistas.length; const categoria = categoryNameOf(product.id); const grande = chave.endsWith(':g');
    const feito = pistas[i].then(async () => {
      const m = await carregarMontagem(); if (!m) return '';
      const cena = m.cenaDoProduto(product, formaDoProduto(product, categoria), { categoria: plainText(categoria), nivel: product.builder ? 2 : undefined, extras: product.builder ? exemploDoMontador(product, categoria) : [] });
      if (!cena) return '';
      const tela = await m.retrato(cena, grande ? 640 : 340, grande ? 560 : 300);
      const blob = await new Promise((ok) => { tela.toBlob(ok, 'image/webp', 0.86); });
      const url = URL.createObjectURL(blob); retratos.set(chave, url); return url;
    }).catch(() => '');
    pistas[i] = feito; montando.set(chave, feito); feito.then((url) => { if (!url) montando.delete(chave); });
  }
  montando.get(chave).then((url) => {
    if (url) { colocarRetrato(el, url); return; }
    const foto = fotoDeExemplo(product); if (!foto) { el.classList.add('sem-foto'); return; }
    el.classList.remove('retrato'); colocarRetrato(el, fotoDaLista(foto));
  });
}
/* A chamada do "Monte" mostra um exemplo com adicionais da própria loja. */
function exemploDoMontador(product, categoria) {
  const seg = segmentoDoProduto(product, categoria); const bons = { pizzaria: /calabresa|tomate|manjericao|azeitona|cebola/, hamburgueria: /alface|tomate|bacon|cebola/, acaiteria: /morango|banana|granola|condensado/, restaurante: /carne|bife|frango|batata|salada/ }[seg];
  return bons ? product.addons.filter((a) => bons.test(plainText(a.name))).slice(0, 4).map((a) => ({ id: a.id, nome: a.name, qtd: 1 })) : [];
}
/* Abas de categoria: tocar rola até ela; rolar acende a aba certa. */
let observadorCategorias = null; let observadorCirculos = null;
function ligarAbasDeCategoria() {
  if (observadorCategorias) observadorCategorias.disconnect();
  const barra = document.getElementById('catAbas');
  if (!barra) return;
  let travaAte = 0;
  const acender = (i) => {
    barra.querySelectorAll('.cat-aba').forEach((b) => b.classList.toggle('ativa', b.dataset.cat === String(i)));
    const aba = barra.querySelector('.ativa');
    if (aba) barra.scrollTo({ left: aba.offsetLeft - barra.clientWidth / 2 + aba.clientWidth / 2, behavior: 'smooth' });
  };
  const circulos = document.getElementById('catCirculos');
  barra.onclick = circulos.onclick = (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    travaAte = Date.now() + 900;
    acender(b.dataset.cat);
    document.getElementById(`cat-${b.dataset.cat}`).scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  /* círculos saíram por cima: entra a barra fina */
  if (observadorCirculos) observadorCirculos.disconnect();
  observadorCirculos = new IntersectionObserver(([k]) => barra.classList.toggle('presa', !k.isIntersecting && k.boundingClientRect.top < 0)); observadorCirculos.observe(circulos);
  observadorCategorias = new IntersectionObserver((itens) => {
    if (Date.now() < travaAte) return;
    const visivel = itens.find((k) => k.isIntersecting);
    if (visivel) acender(visivel.target.id.slice(4));
  }, { rootMargin: '-70px 0px -65% 0px' });
  app.querySelectorAll('.cat-title').forEach((t) => observadorCategorias.observe(t));
}


/* ---------- topo da loja ----------
   Capa, logo, nome e o que o cliente precisa saber antes de pedir. Loja
   sem capa própria ganha a do tipo de comida que vende. */
const KIND_SLOGAN = {
  hamburgueria: 'Sabor de verdade, direto da chapa',
  pizzaria: 'Sabor em cada fatia',
  restaurante: 'Comida feita com capricho',
  outro: 'Peça sem sair de casa',
};
function capaDaLoja(s) {
  if (s.coverUrl) return s.coverUrl;
  const acai = s.theme === 'acai-roxo' || /acai|sorvet|gelat/.test(plainText(s.name));
  return `/cliente/assets/capa-${acai ? 'acai' : { hamburgueria: 'burger', pizzaria: 'pizza', restaurante: 'prato' }[s.kind] || 'burger'}.webp`;
}
function iniciais(nome) {
  return String(nome || '').split(/\s+/).filter((p) => p.length > 2 || /[A-Z0-9]/.test(p)).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '•';
}
function storeHero(s) {
  const slogan = (s.tagline || '').trim() || KIND_SLOGAN[s.kind] || KIND_SLOGAN.outro;
  const hours = (s.openingHours || '').trim(); const call = (s.heroCall || '').trim(); const reais = (c) => money(c).replace(/,00$/, '');
  const terceiro = s.rating.count ? [`<span class="estrela" aria-hidden="true">★</span> ${s.rating.average.toFixed(1).replace('.', ',')}`, `${s.rating.count} ${s.rating.count === 1 ? 'avaliação' : 'avaliações'}`] : ['Grátis', 'retirar no balcão'];
  return `
    <section class="store-hero">
      <img class="hero-cover" src="${esc(capaDaLoja(s))}" alt="" fetchpriority="high" decoding="async">
      <div class="hero-body">
        ${s.logoUrl ? `<img class="hero-logo" src="${esc(s.logoUrl)}" alt="Logo de ${esc(s.name)}">` : `<span class="hero-logo iniciais" aria-hidden="true">${esc(iniciais(s.name))}</span>`}
        <div><h1 class="hero-name">${esc(s.name)}</h1>
        <p class="hero-status"><i class="luz ${s.isOpen ? 'aberta' : 'fechada'}" aria-hidden="true"></i><span>${s.isOpen ? 'Aberta agora' : 'Fechada agora'}${hours ? `, ${esc(hours)}` : ''}</span></p></div>
        <p class="hero-slogan">${esc(slogan)}</p>
      </div>
    </section>
    <dl class="numeros">
      <div><dt>min de entrega</dt><dd>${s.etaMin} a ${s.etaMax}</dd></div>
      <div><dt>taxa de entrega</dt><dd>${s.deliveryFeeCents ? reais(s.deliveryFeeCents) : 'Grátis'}</dd></div>
      <div><dt>${terceiro[1]}</dt><dd>${terceiro[0]}</dd></div>
    </dl>
    <ul class="hero-linhas">
      ${s.deliveryFeeCents && s.freeAboveCents ? `<li>${ICONE.moto}Entrega grátis acima de ${money(s.freeAboveCents)}</li>` : ''}
      ${s.address ? `<li class="hero-endereco">${ICONE.local}${esc(s.address)}</li>` : ''}
    </ul>
    ${call ? `<p class="hero-call">${ICONE.etiqueta}<span>${esc(call).replace(/R\$ /g, 'R$\u00a0')}</span></p>` : ''}`;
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
  const nav = document.getElementById('navSacola'); const vale = count && state.store && state.store.isOpen;
  if (nav) { nav.classList.toggle('cheia', !!vale); nav.innerHTML = `<i>${ICONE.sacola}</i>${vale ? `<b>${count}</b>` : ''}<span>${vale ? money(cartSubtotal() + deliveryFee() + SERVICE_FEE_CENTS) : 'Sacola'}</span>`; nav.setAttribute('aria-label', vale ? `Sacola, ${count} ${count === 1 ? 'item' : 'itens'}` : 'Sacola vazia'); }
  if (!count || (state.store && !state.store.isOpen)) { bar.hidden = true; return; }
  bar.hidden = false;
  bar.innerHTML = `<span class="cart-qtd">${ICONE.sacola}<b>${count}</b></span><span class="cart-rotulo">Ver pedido</span><strong>${money(cartSubtotal() + deliveryFee() + SERVICE_FEE_CENTS)}</strong>`;
  bar.onclick = () => openCheckout();
}

/* ---------- montagem do pedido ----------
   montagem.js e cenas.js (baixados à parte) montam qualquer comida com
   imagens realistas: cada adicional tocado cai no lugar; tirado, sai.
   O que ainda não tem imagem aparece escrito, com o preço de sempre. */
const VISUAL_VERSION = '20261228a';
const FORMAS_DE_COMIDA = [
  ['bebida', /refrigerante|\bsucos?\b|\bagua\b|cerveja|\blata\b|guarana|coca|long neck|chopp|drink|caipirinha|\bcha\b|\bcafe\b/],
  ['hotdog', /hot ?dog|cachorro.?quente|dogao/],
  ['copo', /milk.?shake|vitamina|smoothie|frappe|acai.*(copo|\d{3} ?ml)|copo.*acai|sorvete|sundae|casquinha/],
  ['tigela', /acai|cupuacu/],
  ['pizza', /pizza|esfiha/],
  ['sushi', /sushi|sashimi|temaki|uramaki|hossomaki|hot roll|niguiri|japones/],
  ['lanche', /burger|hamburg|smash|lanche|sanduiche|\bx[- ]|misto quente|beirute|bauru/],
  ['porcao', /porcao|porcoes|petisco|fritas|batatas? (frita|com|rustica|cheddar)|onion|nugget|coxinha|bolinho|croquete|pastel|pasteis|salgad|isca|mandioca frita|polenta frita|aneis de/],
  ['massa', /macarr|espaguete|spaghetti|nhoque|lasanha|talharim|penne|yakisoba|ravioli|fettuccine/],
  ['sobremesa', /brownie|\bbolos?\b|torta|pudim|mousse|petit gateau|cheesecake|sobremesa/],
  ['marmita', /marmita|marmitex|quentinha/],
  ['prato', /prato|almoco|janta|executivo|refeicao|\bpf\b|strogonoff|estrogonofe|feijoada|parmegiana|churrasco|grelhad|\bfile\b|\bbife\b|peixe|arroz|salada|picanha|omelete/],
];
function formaDaComida(product, categoryName) {
  const nome = plainText(product && product.name); const cat = plainText(categoryName);
  /* o nome manda; "Brownie com Sorvete" é brownie, não sorvete */
  const achadas = FORMAS_DE_COMIDA.map(([forma, re]) => [forma, nome.search(re)]).filter(([, i]) => i >= 0);
  if (achadas.length) return achadas.sort((a, b) => a[1] - b[1])[0][0];
  if (product && product.foodKind === 'pizza') return 'pizza'; /* sabor de pizza em loja que também vende lanche */
  for (const [forma, re] of FORMAS_DE_COMIDA) if (re.test(cat)) return forma;
  if (/bebida/.test(cat)) return 'bebida';
  if (product && product.modelKind === 'burger') return 'lanche';
  if (product && ['drink', 'dessert'].includes(product.modelKind)) return null;
  return { hamburgueria: 'lanche', pizzaria: 'pizza', acaiteria: 'tigela', restaurante: 'prato' }[segmentoDoProduto(product, categoryName)] || null;
}
const SEGMENTO_DA_FORMA = {
  lanche: 'hamburgueria', hotdog: 'hamburgueria', pizza: 'pizzaria', tigela: 'acaiteria', copo: 'acaiteria',
  prato: 'restaurante', marmita: 'restaurante',
};
function segmentoDoProduto(product, categoryName) {
  const loja = state.store || {};
  const prod = plainText(product && product.name);
  const cat = plainText(categoryName);
  const nomeLoja = plainText(loja.name);
  const texto = `${prod} ${cat}`;
  if (product && product.foodKind === 'pizza') return 'pizzaria';
  if (/acai/.test(texto) || /acai/.test(nomeLoja) || loja.theme === 'acai-roxo') return 'acaiteria';
  if (/pizza/.test(texto)) return 'pizzaria';
  if ((product && product.modelKind === 'burger') || /burger|hamburg|smash|lanche/.test(texto)) return 'hamburgueria';
  if (/marmita|prato feito|almoco|refeicao|executivo/.test(texto)) return 'restaurante';
  if (loja.kind === 'pizzaria' || /pizza/.test(nomeLoja)) return 'pizzaria';
  if (loja.kind === 'hamburgueria') return 'hamburgueria';
  if (loja.kind === 'restaurante') return 'restaurante';
  return 'generico';
}
/* ---------- montador passo a passo ----------
   Referência da Sabrina (reels do app Carte, "Build your burger"):
   etapas claras (Pão → Carne → Queijo → Adicionais → Molho), a cada
   toque a camada cai e empilha no lanche, que vai ficando alto,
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
/* Etapas que têm itens reais nesta loja (etapa vazia some do fluxo). */
function etapasDoProduto(segmento, product, montador) {
  const definicoes = ETAPAS_POR_SEGMENTO[segmento] || ETAPAS_POR_SEGMENTO.generico;
  return definicoes
    .map((etapa, indice) => ({
      ...etapa,
      indice,
      itens: product.addons.filter((a) => etapaDoAdicional(segmento, a.name) === etapa.id),
    }))
    /* pizza doce: morango e banana não são "Vegetais" */
    .map((etapa) => (etapa.itens.length && etapa.itens.some((x) => /morango|banana|confete|condensado|chocolate|coco|nutella/.test(plainText(x.name))) && segmento === 'pizzaria' ? { ...etapa, titulo: 'Coberturas', dica: 'Toque para colocar na pizza' } : etapa))
    /* Montador estilo reel: Molho e Queijo existem sempre (ja vem
       incluido; o toque espalha/cai na pizza), mesmo sem adicional
       cadastrado. Tamanho vira pilulas P/M/G no topo da tela. */
    .filter((etapa) => etapa.id !== 'tamanho'
      && (etapa.itens.length
        || (montador && segmento === 'pizzaria' && ['molho', 'queijo'].includes(etapa.id))));
}
/* "Monte sua pizza/lanche/açaí" monta etapa a etapa; produto pronto do
   cardápio abre já montado, com o próprio nome no título. */
function ehProdutoMontador(product) {
  return !!product.builder || /monte|montar|montagem|do seu jeito/.test(plainText(product.name));
}
function ehAdicionalDeTamanho(nome) {
  return /tamanho/.test(nome)
    || /^(pequena|media|grande|familia|gigante|broto)\b/.test(nome)
    || /\b(pizza|acai|copo|porcao)\s+(pequena|media|grande|familia|gigante)\b/.test(nome);
}
let montagemPromise = null;
let montador = null;
function carregarMontagem() {
  if (!montagemPromise) {
    const baixar = () => import(`/cliente/montagem.js?v=${VISUAL_VERSION}`);
    montagemPromise = baixar()
      .catch(() => new Promise((ok) => { setTimeout(ok, 1200); }).then(() => import(`/cliente/montagem.js?v=${VISUAL_VERSION}b`)))
      .then((m) => { montador = m; return m; })
      .catch(() => { montagemPromise = null; return null; });
  }
  return montagemPromise;
}
const FORMA_DO_SEGMENTO = { hamburgueria: 'lanche', pizzaria: 'pizza', acaiteria: 'tigela', restaurante: 'prato' };
function formaDoProduto(product, categoryName) {
  return product.builder ? FORMA_DO_SEGMENTO[segmentoDoProduto(product, categoryName)] || null : formaDaComida(product, categoryName);
}
/* Tamanho escolhido muda o tamanho da comida na tela. */
function escalaDoTamanho(product, chosen) {
  const a = product.addons.find((x) => chosen[x.id] && (ehAdicionalDeTamanho(plainText(x.name)) || /\d{3,4}\s*ml/.test(plainText(x.name)))); if (!a) return 1;
  const n = plainText(a.name); const ml = /(\d{3,4})\s*ml/.exec(n);
  if (ml) return Math.max(0.74, Math.min(1.04, 0.66 + Number(ml[1]) / 2000));
  return /broto/.test(n) ? 0.72 : /pequena|\bp\b/.test(n) ? 0.8 : /media|\bm\b/.test(n) ? 0.9 : /familia|gigante/.test(n) ? 1.05 : 1;
}
/* O 3D fica em /cliente/3d. Sem ele (aparelho antigo, sem rede, economia
   de dados) a montagem em imagem continua no lugar. */
let promessa3d = null;
function carregar3d() {
  promessa3d ||= import(`/cliente/3d/vista.js?v=${VISUAL_VERSION}`).then((v) => { v.vista3d(); return v; }).catch((e) => { console.warn('Sem 3D:', e); return null; });
  return promessa3d;
}
/* baixa o 3D quando a página já está parada, para o primeiro toque abrir rápido */
function adiantar3d() {
  if (navigator.connection && navigator.connection.saveData) return;
  const f = () => { carregar3d(); }; if (window.requestIdleCallback) requestIdleCallback(f, { timeout: 6000 }); else setTimeout(f, 3000);
}
function cenaEscolhida(product, chosen, removidos, montagem, tres = false) {
  const categoria = categoryNameOf(product.id);
  return montador.cenaDoProduto(product, formaDoProduto(product, categoria), {
    tres, categoria: plainText(categoria), tirados: removidos, nivel: montagem ? montagem.nivel : undefined, escala: escalaDoTamanho(product, chosen),
    extras: product.addons.filter((a) => chosen[a.id] && !ehAdicionalDeTamanho(plainText(a.name)) && !/^\d{3,4}\s*ml/.test(plainText(a.name))).map((a) => ({ id: a.id, nome: a.name, qtd: chosen[a.id] })),
  });
}
function mountMontagem(container, product, chosen, removidos, montagem, acoes) {
  const selosEl = container.querySelector('.vr-selos');
  let view = null; let disposed = false; let tres = false;
  const cena = () => cenaEscolhida(product, chosen, removidos, montagem, tres);
  /* adicional escolhido que ainda não tem imagem: aparece escrito */
  const mostrarSelos = () => {
    selosEl.innerHTML = view.estado().semImagem.map((texto) => `<span class="vr-selo">${esc(texto)}</span>`).join('');
  };
  const semVisual = () => { if (container.querySelector('.vr-fallback')) container.classList.add('vr-semvisual'); else container.remove(); };
  async function emImagem(m) {
    tres = false; container.classList.remove('vr-3d'); const c = cena(); if (!c) { semVisual(); return; }
    const v = await m.montar(container, c); if (disposed) { v.destruir(); return; }
    view = v; view.atualizar(cena()).then(mostrarSelos);
    m.adiantar(product, formaDoProduto(product, categoryNameOf(product.id)), product.addons.map((a) => a.name)).catch(() => {});
  }
  Promise.all([carregarMontagem(), carregar3d()]).then(async ([m, m3]) => {
    if (disposed || !container.isConnected) return;
    if (!m) { semVisual(); return; }
    try {
      tres = true; const c = m3 ? cena() : null;
      if (m3 && m3.temModelo(c)) {
        try {
          const v = m3.vista3d(); await v.prepara(c); if (disposed || !container.isConnected) return; v.liga(container, m, acoes); v.aplicar(cena(), true); view = v; mostrarSelos();
          v.aoMorrer = () => { v.destruir(); view = null; if (!disposed) emImagem(m).catch(semVisual); };
          /* as fotos dos adicionais descem antes do toque */
          const todos = m.cenaDoProduto(product, formaDoProduto(product, categoryNameOf(product.id)), { extras: product.addons.map((a) => ({ id: a.id, nome: a.name, qtd: 1 })) }); setTimeout(() => { if (!disposed) { v.prepara(todos); if (montagem && todos) for (const base of ['pz_molho', 'pz_mussarela']) if (/^pz_/.test(todos.base)) v.prepara({ base, itens: [] }); } }, 700); return;
        } catch (err) { console.error(err); }
      }
      await emImagem(m);
    } catch (err) { console.error(err); semVisual(); }
  });
  return {
    update() { if (view) view.atualizar(cena()).then(() => { if (!disposed && view) mostrarSelos(); }); },
    dispose() { disposed = true; if (view) view.destruir(); },
    /* entrega o 3D para o preparo; quem recebe destrói no fim */
    entrega() { if (!view || !view.preparar || matchMedia('(prefers-reduced-motion: reduce)').matches) return null; const v = view; view = null; disposed = true; return v; },
  };
}
/* Fogo, embalagem e voo até a sacola. O item já está salvo: a animação é
   só enfeite, e um toque pula. */
/* no celular a sacola fica na barra de baixo; no computador, na barra flutuante */
function alvoDaSacola() { const n = document.getElementById('navSacola'); return n && n.offsetParent !== null && n.getBoundingClientRect().width ? n : document.getElementById('cartBar'); }
async function animarPreparo(v) {
  const el = document.createElement('div'); el.className = 'preparo'; el.innerHTML = '<div class="preparo-area"></div><p class="preparo-texto" role="status"></p><button type="button" class="preparo-pula">Pular</button>'; document.body.append(el);
  const texto = el.querySelector('.preparo-texto'); const css = getComputedStyle(document.documentElement); el.onclick = () => { if (v.pular) v.pular(); };
  try {
    await Promise.race([v.preparar({
      area: el.querySelector('.preparo-area'), marca: state.store ? state.store.name : '', tinta: css.getPropertyValue('--accent').trim() || '#2f3bf0', papel: '#ffffff',
      legenda: (t) => { texto.textContent = t; }, destino: () => alvoDaSacola().getBoundingClientRect(), voando: () => el.classList.add('voando'),
    }), new Promise((ok) => { setTimeout(ok, 12000); })]);
  } catch (err) { console.error(err); }
  v.destruir(); el.remove(); const bar = alvoDaSacola(); if (bar) { bar.classList.remove('chegou'); void bar.offsetWidth; bar.classList.add('chegou'); }
}
function openProduct(productId) {
  const product = findProduct(productId);
  if (!product) return;
  const chosen = {};
  const removidos = new Set();
  const ingredientesBase = Array.isArray(product.baseIngredients) ? product.baseIngredients : [];
  let qty = 1;
  const categoryName = categoryNameOf(product.id);
  const segmentoLoja = segmentoDoProduto(product, categoryName);
  const forma = formaDoProduto(product, categoryName);
  const segmento = (forma && SEGMENTO_DA_FORMA[forma]) || (forma ? 'generico' : segmentoLoja);
  /* bebida pronta e item que não dá para identificar ficam com a foto */
  const mostrarVisual = !!forma;
  /* foto da própria loja vale mais quando não há nada para montar */
  const temMontagem = !!forma && !(productImageUrl(product) && !product.addons.length && !['lanche', 'pizza', 'tigela', 'prato', 'marmita', 'hotdog'].includes(forma));
  const fotoPropria = productImageUrl(product) || (temMontagem ? '' : fotoDeExemplo(product));
  /* Montador passo a passo só onde há etapas e adicionais reais;
     bebida/sem visual mantém a lista simples de sempre. */
  const ehMontador = mostrarVisual && ehProdutoMontador(product);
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
  function tituloDoProduto(texto) {
    const partes = String(texto || '').trim().split(/\s+/);
    if (partes.length < 2) return esc(texto);
    return esc(partes.join(' '));
  }
  openSheet(`
    <div class="produto-tela ${montarPorEtapas ? 'com-etapas' : ''} bloco-${product.builder ? 'manga' : blocoDoProduto(product.id)}">
    <div class="produto-topo">
    <h2 class="produto-titulo">${tituloDoProduto(ehMontador ? TITULO_MONTADOR[segmento] : product.name)}</h2>
    <p class="produto-sub">${esc(product.description)}</p>
    ${itensTamanho.length && !temMontagem ? '<div class="tam-topo" id="tamTopo" aria-label="Tamanho"></div>' : ''}
    ${temMontagem ? `
    <div class="visual-realista" id="visualRealista" role="img" aria-label="Montagem: ${esc(product.name)}">
      <div class="vr-canvas" aria-hidden="true"></div>
      ${fotoPropria ? `<img class="vr-fallback" src="${esc(fotoPropria)}" alt="" draggable="false">` : ''}
      <div class="vr-selos" aria-hidden="true"></div>
      <div class="vr-dica">Imagem ilustrativa</div>
      ${itensTamanho.length ? '<div class="tam-topo" id="tamTopo" aria-label="Tamanho"></div>' : ''}
    </div>` : fotoPropria ? `<img class="product-photo" src="${esc(fotoPropria)}" alt="${esc(product.name)}">` : ''}
    </div><div class="produto-folha">
    ${montarPorEtapas ? '<div class="montador" id="montador"></div>' : `
    <div id="addonList"></div>`}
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
      addBtn.innerHTML = `<span>Adicionar</span><strong>${money(lineTotal())}</strong>`;
      addBtn.disabled = false;
    }
    const totalMontador = sheetContent.querySelector('.montador-total');
    if (totalMontador) totalMontador.textContent = money(lineTotal());
    if (state.productView) state.productView.update();
  }
  /* Foto do ingrediente; sem foto ainda, um + simples. */
  const usaFotoDeIngrediente = !!forma;
  function fotoIngrediente(nome) {
    const foto = usaFotoDeIngrediente && montador ? montador.miniatura(nome, forma) : '';
    return foto
      ? `<img ${/\/calda-/.test(foto) ? 'class="calda"' : ''} src="${foto}" alt="" draggable="false">`
      : '<span class="ing-inicial" aria-hidden="true">+</span>';
  }
  function circuloIngrediente(a) {
    const qtd = chosen[a.id] || 0;
    return `
      <div class="ing ${qtd ? 'escolhido' : ''}">
        <button type="button" class="ing-circulo" data-inc="${a.id}"
          aria-label="Adicionar ${esc(a.name)}" ${qtd >= a.maxQty ? 'disabled' : ''}>
          ${fotoIngrediente(a.name)}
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
    const ativo = montagem && montagem.nivel >= (etapaId === 'molho' ? 1 : 2);
    const nome = etapaId === 'molho' ? 'Molho de tomate' : 'Mussarela ralada';
    return `<div class="ing-grade"><div class="ing ${ativo ? 'escolhido' : ''}">
      <button type="button" class="ing-circulo" data-virtual="${etapaId}"
        aria-label="${ativo ? 'Tirar' : 'Adicionar'} ${nome}" aria-pressed="${!!ativo}">
        ${fotoIngrediente(nome)}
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
    /* tamanho é escolha única, nas pílulas do topo: aqui duplicaria a cobrança */
    const soltos = product.addons.filter((a) => !itensTamanho.includes(a));
    caixa.innerHTML = mostrarVisual && soltos.length
      ? `<div class="montador-titulo">Adicionais</div>
         <div class="montador-dica">Toque no ingrediente para adicionar</div>
         ${gradeIngredientes(soltos)}`
      : soltos.map((a) => `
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
  else desenharGradeSimples();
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
    const v = state.productView && state.productView.entrega ? state.productView.entrega() : null;
    if (v) { state.productView = null; animarPreparo(v); }
    closeSheet();
    updateCartBar();
  });
  refresh();

  if (temMontagem) {
    const container = document.getElementById('visualRealista');
    if (container) state.productView = mountMontagem(container, product, chosen, removidos, montagem, {
      /* "Tirar" na camada aberta faz o mesmo que os botões de baixo */
      pode: (id) => id.startsWith('extra:') || ingredientesBase.includes(id.replace(/^base:/, '')),
      tirar(id) {
        if (id.startsWith('base:')) { const b = [...sheetContent.querySelectorAll('[data-base-ingrediente]')].find((x) => x.dataset.baseIngrediente === id.slice(5)); if (b && !b.classList.contains('removido')) b.click(); return; }
        const k = id.slice(6); if (!chosen[k]) return; chosen[k] -= 1; if (montarPorEtapas) desenharMontador(); else desenharGradeSimples(); refresh();
      },
    });
  }
  /* abriu antes de as fotos dos ingredientes chegarem: redesenha uma vez */
  if (usaFotoDeIngrediente && !montador) {
    carregarMontagem().then((m) => {
      if (!m || document.getElementById('addToCart') !== addBtn) return;
      if (montarPorEtapas) desenharMontador(); else if (mostrarVisual) desenharGradeSimples();
    });
  }
}

/* ---------- checkout ---------- */
/* Pedido enviado que ficou sem resposta. Fica guardado no aparelho com a
   mesma chave: reenviar nunca cria um segundo pedido. */
const chavePendente = () => `pedido-pendente:${state.store.slug}`;
function pedidoPendente() { try { return JSON.parse(localStorage.getItem(chavePendente())); } catch { return null; } }
function guardarPendente(p) { try { if (p) localStorage.setItem(chavePendente(), JSON.stringify(p)); else localStorage.removeItem(chavePendente()); } catch { /* segue só nesta tela */ } }
const novaChave = () => (crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''));

async function enviarPedido(body, aoEsperar) {
  guardarPendente(body);
  for (let vez = 0; ; vez++) {
    try {
      const r = await api(`/api/stores/${encodeURIComponent(state.store.slug)}/orders`, { method: 'POST', body, prazo: 20000 });
      guardarPendente(null); return r;
    } catch (err) {
      if (!err.semResposta) { guardarPendente(null); throw err; }
      if (vez >= 2) throw err;
      aoEsperar(); await new Promise((ok) => { setTimeout(ok, 1500 * (vez + 1)); });
    }
  }
}
function pedidoFeito(result) { state.cart = []; saveCart(); updateCartBar(); showOrderSuccess(result); }

function abrirPendente(body) {
  openSheet(`
    <h2>Seu pedido ficou sem resposta</h2>
    <p class="desc">A internet falhou bem na hora do envio, então ainda não sabemos se a loja recebeu. Toque para conferir: se ele já chegou, não será enviado de novo.</p>
    <div id="checkoutError" role="alert"></div>
    <button class="primary-btn" id="conferirPedido" type="button">Conferir e enviar</button>
    <button class="secondary-btn" id="outroPedido" type="button">Começar outro pedido</button>
    <p class="dica-campo">Se começar outro, a loja pode receber os dois.</p>`);
  const b = document.getElementById('conferirPedido');
  b.addEventListener('click', async () => {
    b.disabled = true; b.textContent = 'Conferindo…'; document.getElementById('checkoutError').innerHTML = '';
    try { pedidoFeito(await enviarPedido(body, () => { b.textContent = 'Internet lenta, tentando de novo…'; })); }
    catch (err) { if (!b.isConnected) return; if (!err.semResposta) { openCheckout(err.message); return; } document.getElementById('checkoutError').innerHTML = `<div class="error-box">${esc(err.message)}</div>`; b.disabled = false; b.textContent = 'Conferir e enviar'; }
  });
  document.getElementById('outroPedido').addEventListener('click', () => { guardarPendente(null); openCheckout(); });
}

const formataFone = (v) => { const d = v.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : v; };

function openCheckout(avisoInicial = '') {
  const s = state.store;
  const pendente = pedidoPendente(); if (pendente) { abrirPendente(pendente); return; }
  let fulfillment = 'entrega';
  let payment = 'pix';
  let tirado = null; /* último item removido, para desfazer */
  const pixNeedsCpf = !!(state.config && state.config.payments && state.config.payments.pixRequiresCpf);
  const el = (id) => document.getElementById(id);
  const taxa = () => (fulfillment === 'retirada' ? 0 : deliveryFee());
  const total = () => cartSubtotal() + taxa() + SERVICE_FEE_CENTS;

  const linhaTirada = () => `<div class="cart-tirado" role="status"><span>${esc(tirado.item.product.name)} saiu da sacola</span><button type="button" data-desfazer>Desfazer</button></div>`;
  function desenharItens() {
    const linhas = state.cart.map((item, idx) => `
        <div class="cart-item">
          <div class="head">
            <strong>${esc(item.product.name)}</strong>
            <span>${money((item.product.priceCents + item.addons.reduce((a, x) => a + x.addon.priceCents * x.qty, 0)) * item.qty)}</span>
          </div>
          ${item.addons.length ? `<div class="addons">${item.addons.map((x) => `+ ${x.qty}x ${esc(x.addon.name)}`).join('<br>')}</div>` : ''}
          ${(item.removedIngredients || []).length ? `<div class="addons">Sem: ${item.removedIngredients.map(esc).join(', ')}</div>` : ''}
          ${item.note ? `<div class="addons">Obs.: ${esc(item.note)}</div>` : ''}
          <div class="stepper"><button type="button" data-menos="${idx}" aria-label="${item.qty > 1 ? 'Diminuir' : 'Tirar'} ${esc(item.product.name)}">${item.qty > 1 ? '−' : ICONE.lixo}</button><span class="qty" aria-live="polite">${item.qty}</span><button type="button" data-mais="${idx}" aria-label="Mais um ${esc(item.product.name)}" ${item.qty >= 50 ? 'disabled' : ''}>+</button></div>
        </div>`);
    if (tirado) linhas.splice(tirado.idx, 0, linhaTirada());
    el('cartItems').innerHTML = linhas.join('') + (state.cart.length ? '' : '<p class="desc">Sua sacola ficou vazia.</p>');
    el('restoPedido').hidden = !state.cart.length;
    desenharTotal();
  }
  function desenharTotal() {
    const fee = taxa(); const falta = s.freeAboveCents - cartSubtotal();
    el('totals').innerHTML = `
      <div class="row"><span>Subtotal</span><span>${money(cartSubtotal())}</span></div>
      <div class="row"><span>${fulfillment === 'retirada' ? 'Retirada no balcão' : 'Taxa de entrega'}</span><span>${fee ? money(fee) : 'Grátis'}</span></div>
      <div class="row"><span>Taxa de serviço</span><span>${money(SERVICE_FEE_CENTS)}</span></div>
      <div class="row total"><span>Total</span><span>${money(total())}</span></div>
      ${fee && s.freeAboveCents && falta > 0 ? `<p class="falta">Faltam ${money(falta)} para a entrega grátis.</p>` : ''}`;
    const b = el('confirmOrder'); if (b && !b.disabled) b.innerHTML = `<span>Confirmar pedido</span><span>${money(total())}</span>`;
  }

  const campo = (id, rotulo, attrs, extra = '') => `<div class="field" id="campo-${id}" ${extra}><label for="${id}">${rotulo}</label><input id="${id}" ${attrs} aria-describedby="erro-${id}"><p class="erro-campo" id="erro-${id}" role="alert"></p></div>`;
  openSheet(`
    <h2>Seu pedido</h2>
    <div id="cartItems"></div>
    <button class="secondary-btn" id="maisItens" type="button">Adicionar mais itens</button>
    <div id="restoPedido">
    <h2 class="secao">Como você quer receber?</h2>
    <div class="radio-row" id="fulfillmentRow">
      <button class="radio-pill active" type="button" aria-pressed="true" data-ful="entrega">Entrega</button>
      <button class="radio-pill" type="button" aria-pressed="false" data-ful="retirada">Retirada no balcão</button>
    </div>

    <h2 class="secao">Seus dados</h2>
    ${campo('coName', 'Nome', 'type="text" maxlength="80" autocomplete="name"')}
    ${campo('coWhats', 'WhatsApp com DDD', 'type="tel" maxlength="30" autocomplete="tel" placeholder="(11) 99999-9999"')}
    ${campo('coAddress', 'Endereço de entrega', 'type="text" maxlength="300" autocomplete="street-address" placeholder="Rua, número, bairro, complemento"')}
    ${campo('coNote', 'Observações do pedido (opcional)', 'type="text" maxlength="300"')}

    <h2 class="secao">Pagamento</h2>
    <div class="radio-row" id="paymentRow">
      <button class="radio-pill active" type="button" aria-pressed="true" data-pay="pix">Pix</button>
      <button class="radio-pill" type="button" aria-pressed="false" data-pay="cartao">Cartão</button>
      <button class="radio-pill" type="button" aria-pressed="false" data-pay="dinheiro">Dinheiro</button>
    </div>
    ${campo('coCpf', 'CPF ou CNPJ (para gerar a cobrança Pix)', 'type="text" maxlength="18" inputmode="numeric" placeholder="Somente números"', pixNeedsCpf ? '' : 'hidden')}
    <p class="dica-campo" id="payNotice"></p>
    <div class="totals" id="totals"></div>
    <div id="checkoutError" role="alert">${avisoInicial ? `<div class="error-box">${esc(avisoInicial)}</div>` : ''}</div>
    <button class="primary-btn dividido" id="confirmOrder" type="button"></button>
    </div>`);
  desenharItens();

  function refreshPayNotice() {
    const configured = state.config && state.config.payments && state.config.payments.asaasConfigured;
    if (payment === 'dinheiro') el('payNotice').textContent = `Você paga em dinheiro ao ${fulfillment === 'retirada' ? 'retirar' : 'receber'} o pedido.`;
    else if (configured) el('payNotice').textContent = 'Após confirmar, você recebe o QR Code do Pix para pagar aqui mesmo. O pedido é confirmado quando o pagamento cai.';
    else el('payNotice').textContent = 'O pagamento online ainda não está ativo nesta loja. Ao confirmar, o pedido vai para o WhatsApp da loja e o pagamento é combinado por lá.';
    el('campo-coCpf').hidden = !(pixNeedsCpf && payment !== 'dinheiro');
  }
  refreshPayNotice();

  /* erros junto do campo: só depois da primeira tentativa, nunca durante a digitação */
  const REGRAS = {
    coName: (v) => (v ? '' : 'Escreva seu nome para a loja chamar você.'),
    coWhats: (v) => { const n = v.replace(/\D/g, '').length; return !n ? 'Escreva seu WhatsApp com DDD.' : n < 10 ? 'Faltam números. Confira o DDD, como em (11) 99999-9999.' : ''; },
    coAddress: (v) => (fulfillment === 'retirada' || v ? '' : 'Escreva a rua, o número e o bairro.'),
    coCpf: (v) => { if (el('campo-coCpf').hidden) return ''; const n = v.replace(/\D/g, '').length; return n === 11 || n === 14 ? '' : 'O CPF tem 11 números e o CNPJ tem 14.'; },
  };
  let tentou = false;
  const mostrarErro = (id, texto) => { el(`erro-${id}`).textContent = texto; el(`campo-${id}`).classList.toggle('com-erro', !!texto); el(id).setAttribute('aria-invalid', texto ? 'true' : 'false'); };
  const conferir = (id) => { const t = REGRAS[id](el(id).value.trim()); mostrarErro(id, t); return !t; };
  for (const id of Object.keys(REGRAS)) {
    el(id).addEventListener('blur', () => { if (id === 'coWhats') el(id).value = formataFone(el(id).value); if (tentou) conferir(id); });
    el(id).addEventListener('input', () => { if (el(`erro-${id}`).textContent && !REGRAS[id](el(id).value.trim())) mostrarErro(id, ''); });
  }

  el('cartItems').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || (el('confirmOrder') && el('confirmOrder').disabled)) return;
    if (b.dataset.mais !== undefined) { state.cart[+b.dataset.mais].qty += 1; tirado = null; }
    else if (b.dataset.menos !== undefined) { const i = +b.dataset.menos; tirado = null; if (state.cart[i].qty > 1) state.cart[i].qty -= 1; else tirado = { item: state.cart.splice(i, 1)[0], idx: i }; }
    else if (b.dataset.desfazer !== undefined) { state.cart.splice(tirado.idx, 0, tirado.item); tirado = null; }
    else return;
    const foco = b.dataset.mais !== undefined ? `[data-mais="${b.dataset.mais}"]` : b.dataset.menos !== undefined ? (tirado ? '[data-desfazer]' : `[data-menos="${b.dataset.menos}"]`) : '';
    saveCart(); desenharItens(); updateCartBar(); if (foco) el('cartItems').querySelector(foco)?.focus({ preventScroll: true });
  });
  el('maisItens').addEventListener('click', closeSheet);
  const escolher = (sel, btn) => sheetContent.querySelectorAll(sel).forEach((b) => { b.classList.toggle('active', b === btn); b.setAttribute('aria-pressed', b === btn); });
  sheetContent.querySelectorAll('[data-ful]').forEach((btn) => btn.addEventListener('click', () => {
    fulfillment = btn.dataset.ful; escolher('[data-ful]', btn);
    el('campo-coAddress').hidden = fulfillment === 'retirada'; desenharTotal(); refreshPayNotice();
  }));
  sheetContent.querySelectorAll('[data-pay]').forEach((btn) => btn.addEventListener('click', () => {
    payment = btn.dataset.pay; escolher('[data-pay]', btn); refreshPayNotice();
  }));

  el('confirmOrder').addEventListener('click', async () => {
    const btn = el('confirmOrder'); const errBox = el('checkoutError');
    errBox.innerHTML = ''; tentou = true;
    const ruins = Object.keys(REGRAS).filter((id) => !conferir(id));
    if (ruins.length) { el(ruins[0]).focus({ preventScroll: true }); el(`campo-${ruins[0]}`).scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
    btn.disabled = true; btn.textContent = 'Enviando pedido…'; el('restoPedido').inert = true;
    const body = {
      clientKey: novaChave(),
      customerName: el('coName').value.trim(), customerWhatsapp: el('coWhats').value.trim(), fulfillment,
      address: el('coAddress').value.trim(), note: el('coNote').value.trim(),
      paymentMethod: payment, customerCpfCnpj: el('coCpf').value.trim(),
      items: state.cart.map((item) => ({
        productId: item.product.id, qty: item.qty, note: item.note || '',
        removedIngredients: item.removedIngredients || [],
        addons: item.addons.map((x) => ({ addonId: x.addon.id, qty: x.qty })),
      })),
    };
    try { pedidoFeito(await enviarPedido(body, () => { btn.textContent = 'Internet lenta, tentando de novo…'; })); }
    catch (err) {
      if (err.semResposta) { if (btn.isConnected) abrirPendente(body); return; }
      if (!btn.isConnected) return;
      btn.disabled = false; el('restoPedido').inert = false; desenharTotal();
      if (err.code === 'cpf_required') { mostrarErro('coCpf', 'Esse CPF ou CNPJ não é válido. Confira os números.'); el('coCpf').focus(); return; }
      errBox.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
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
      <p class="dica-campo">Assim que o pagamento for confirmado, o status do pedido atualiza sozinho aqui.</p>
    </div>` : '';
  openSheet(`
    <div class="pedido-ok"><i>${ICONE.certo}</i><h2>Pedido #${order.id} enviado</h2></div>
    <p class="desc">Acompanhe aqui ou pelo botão Pedidos, com este código:</p>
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
      <p class="dica-campo">Toque no botão para a loja receber seu pedido com todos os detalhes.</p>` : `
      <div class="notice-box">Seu pedido já foi enviado para o WhatsApp da loja. Você recebe os avisos de preparo e entrega por lá.</div>`}
    <div id="trackBox"></div>`);
  const copyBtn = document.getElementById('copyPix');
  if (copyBtn) copyBtn.addEventListener('click', async () => {
    const input = document.getElementById('pixPayload');
    try { await navigator.clipboard.writeText(input.value); copyBtn.textContent = 'Código copiado'; }
    catch { input.select(); document.execCommand('copy'); copyBtn.textContent = 'Código copiado'; }
    setTimeout(() => { copyBtn.textContent = 'Copiar código Pix'; }, 2500);
  });
  startTracking(order.trackingCode, document.getElementById('trackBox'), null, true);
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
function ultimoPedido() { try { return localStorage.getItem('ultimo-pedido') || ''; } catch { return ''; } }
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

async function startTracking(code, box, errBox, curto = false) {
  if (state.trackTimer) clearInterval(state.trackTimer);
  let ultima = null;
  async function load() {
    try {
      const data = await api(`/api/orders/track?code=${encodeURIComponent(code)}`);
      try { localStorage.setItem('ultimo-pedido', code); } catch { /* ok */ }
      if (errBox) errBox.innerHTML = '';
      box.innerHTML = trackHtml(data, curto); ultima = new Date();
      const reviewBtn = box.querySelector('[data-review]');
      if (reviewBtn) reviewBtn.addEventListener('click', () => { location.href = data.review.reviewPath; });
    } catch (err) {
      /* sem internet: mantém o que já aparece, diz de quando é e segue tentando */
      if (err.semResposta && ultima) { let a = box.querySelector('.sem-rede'); if (!a) { a = document.createElement('p'); a.className = 'sem-rede'; a.setAttribute('role', 'status'); box.prepend(a); } a.textContent = `Sem conexão. Mostrando a situação das ${ultima.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`; return; }
      if (errBox) errBox.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
      if (err.semResposta) return;
      if (state.trackTimer) { clearInterval(state.trackTimer); state.trackTimer = null; }
    }
  }
  await load();
  state.trackTimer = setInterval(load, 15000);
}

function trackHtml(data, curto = false) {
  const { order, store, notifications, review } = data;
  const idx = statusIndex(order.status);
  const cancelled = order.status === 'cancelado';
  return `
    <div class="glass" style="margin-top:14px">
      <h3 style="margin-top:0">${curto ? 'Situação do pedido' : `Pedido #${order.id} na ${esc(store.name)}`}</h3>
      ${cancelled
        ? '<div class="error-box">Este pedido foi cancelado.</div>'
        : `<div class="status-steps">${STATUS_STEPS.map(([s, label], i) => `<div class="step ${i <= idx ? 'done' : ''} ${i === idx ? 'agora' : ''}" ${i === idx ? 'aria-current="step"' : ''}>${label}</div>`).join('')}</div>`}
      <p class="dica-campo">Tempo estimado: ${store.etaMin} a ${store.etaMax} minutos.</p>
      ${curto ? '' : `<div class="totals">
        ${order.items.map((it) => `
          <div class="row"><span>${it.qty}x ${esc(it.productName)}</span><span>${money(it.lineTotalCents)}</span></div>
          ${it.addons.map((a) => `<div class="row" style="color:var(--ink-dim);font-size:13px"><span>&nbsp;&nbsp;+ ${a.qty}x ${esc(a.name)}</span><span>${money(a.priceCents * a.qty)}</span></div>`).join('')}`).join('')}
        <div class="row"><span>Subtotal</span><span>${money(order.subtotalCents)}</span></div>
        <div class="row"><span>Entrega</span><span>${order.deliveryFeeCents ? money(order.deliveryFeeCents) : 'Grátis'}</span></div>
        ${order.serviceFeeCents ? `<div class="row"><span>Taxa de serviço</span><span>${money(order.serviceFeeCents)}</span></div>` : ''}
        <div class="row total"><span>Total</span><span>${money(order.totalCents)}</span></div>
        <div class="row"><span>Pagamento</span><span>${esc(paymentLabel(order))}</span></div>
      </div>`}
      ${!curto && order.pixPayload && order.paymentStatus === 'aguardando_pagamento' ? `
        ${order.pixQrImage ? `<img class="pix-qr" src="data:image/png;base64,${esc(order.pixQrImage)}" alt="QR Code do Pix">` : ''}
        <div class="field"><label>Código Pix copia-e-cola</label><input type="text" readonly value="${esc(order.pixPayload)}" onclick="this.select()"></div>` : ''}
      ${review.canReview ? '<button class="primary-btn" type="button" data-review>Avalie a loja</button>' : ''}
      ${review.reviewed ? `<div class="notice-box">Você avaliou com ${'★'.repeat(review.stars)}${'☆'.repeat(5 - review.stars)}. Obrigado!</div>` : ''}
      ${notifications.length ? `<h3>Avisos</h3>${notifications.map((n) => `<div class="notif">${esc(n.message)}<time>${new Date(n.created_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</time></div>`).join('')}` : ''}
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
