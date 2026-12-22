'use strict';
/* App do cliente: cardápio, sacola, checkout e acompanhamento.
   O navegador manda só ids e quantidades; valores finais vêm do servidor. */
const $ = (s) => document.querySelector(s);
const money = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const STATUS_LABEL = { novo: 'Recebido', confirmado: 'Confirmado', preparando: 'Preparando', pronto_retirada: 'Pronto para retirada', saiu_para_entrega: 'Saiu para entrega', entregue: 'Entregue', cancelado: 'Cancelado' };
const PAY_LABEL = { pago: 'Pagamento confirmado', aguardando_pagamento: 'Aguardando pagamento', pagar_na_entrega: 'Pagar na entrega/retirada', vencido: 'Pix vencido', pagamento_cancelado: 'Pagamento cancelado', estornado: 'Pagamento estornado', erro_gateway: 'Erro ao gerar o pagamento' };
let gatewayActive = false;
/* Taxa de serviço fixa por pedido (entrega e retirada). O valor final é
   sempre recalculado pela loja ao confirmar; aqui é só a prévia. */
const SERVICE_FEE_CENTS = 99;

const reviewRoute = (() => {
  const m = location.pathname.match(/\/loja\/([^/]+)\/avaliar\/([^/]+)/);
  return m ? { slug: decodeURIComponent(m[1]), code: decodeURIComponent(m[2]) } : null;
})();
let slug = (() => {
  if (reviewRoute) return reviewRoute.slug;
  const m = location.pathname.match(/\/loja\/([^/]+)/);
  if (m) return decodeURIComponent(m[1]);
  return new URLSearchParams(location.search).get('loja') || '';
})();
let menu = null;
let cart = [];
let modalProduct = null;
let modalQty = 1;
let modalAddons = new Map();
let trackTimer = null;
/* Paletas por loja: aplicadas via variáveis CSS a partir do payload público. */
const STORE_THEMES = {
  atual: { accent: '#ea580c', accentDark: '#9a3412' },
  'padrao-azul': { accent: '#2563eb', accentDark: '#1e40af' },
  'acai-roxo': { accent: '#7c3aed', accentDark: '#5b21b6' },
  'hamburguer-laranja': { accent: '#f97316', accentDark: '#c2410c' },
  'hotdog-vermelho': { accent: '#dc2626', accentDark: '#991b1b' },
};
function applyStoreLook(store) {
  const theme = STORE_THEMES[store.theme] || STORE_THEMES.atual;
  document.documentElement.style.setProperty('--accent', theme.accent);
  document.documentElement.style.setProperty('--accent-dark', theme.accentDark);
  document.body.dataset.theme = store.theme || 'atual';
  document.body.dataset.productLayout = store.productLayout === 'grade' ? 'grade' : 'lista';
  const logo = $('#store-logo');
  if (store.logoUrl) {
    logo.src = store.logoUrl;
    logo.alt = store.name || '';
    logo.classList.remove('hidden');
    $('#store-logo-fallback').classList.add('hidden');
  } else {
    logo.classList.add('hidden');
    $('#store-logo-fallback').classList.remove('hidden');
  }
  const closed = store.isOpen === false;
  $('#closed-banner').classList.toggle('hidden', !closed);
  const submit = $('#checkout-submit');
  if (submit) { submit.disabled = closed; submit.textContent = closed ? 'Loja fechada' : 'Fazer pedido'; }
}

async function api(path, opts) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...(opts || {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo deu errado. Tente de novo.');
  return data;
}
function cartKey() { return `cart:${slug}`; }
function saveCart() { localStorage.setItem(cartKey(), JSON.stringify(cart)); renderCartCount(); }
function loadCart() { try { cart = JSON.parse(localStorage.getItem(cartKey()) || '[]'); } catch { cart = []; } renderCartCount(); }
function renderCartCount() { $('#cart-count').textContent = cart.reduce((s, i) => s + i.qty, 0); }
function imgSrc(image) {
  if (!image) return '/assets/placeholder-drink.svg';
  const up = /^upload:(\d+)$/.exec(String(image));
  if (up) return `/api/uploads/${up[1]}`;
  if (String(image).startsWith('/')) return image;
  return `/assets/${image}`;
}

/* CPF/CNPJ: mesma validação do servidor (formato + dígitos verificadores). */
function validCpfCnpj(value) {
  const d = String(value || '').replace(/\D/g, '');
  if (/^(\d)\1+$/.test(d)) return false;
  if (d.length === 11) {
    const check = (len) => { let s = 0; for (let i = 0; i < len; i++) s += Number(d[i]) * (len + 1 - i); const r = (s * 10) % 11; return (r === 10 ? 0 : r) === Number(d[len]); };
    return check(9) && check(10);
  }
  if (d.length === 14) {
    const check = (len) => { let s = 0; let w = len - 7; for (let i = 0; i < len; i++) { s += Number(d[i]) * w; w = w === 2 ? 9 : w - 1; } const r = s % 11; return (r < 2 ? 0 : 11 - r) === Number(d[len]); };
    return check(12) && check(13);
  }
  return false;
}
function updateCpfField() {
  const method = $('#payment-method').value;
  const show = gatewayActive && method !== 'dinheiro';
  $('#cpf-field').classList.toggle('hidden', !show);
  $('#cpf-input').required = show;
  $('#pay-note').textContent = gatewayActive
    ? 'O total final é calculado pela loja no servidor ao confirmar. No Pix, você paga nesta página pelo QR Code.'
    : 'O total final é calculado pela loja no servidor ao confirmar. O pagamento online ainda não está ativo nesta loja: combine o pagamento com a loja.';
}

async function loadReview() {
  $('#review-area').classList.remove('hidden');
  $('#btn-cart').classList.add('hidden');
  const box = $('#review-box');
  try {
    const data = await api(`/api/stores/${encodeURIComponent(reviewRoute.slug)}/reviews/${encodeURIComponent(reviewRoute.code)}`);
    $('#store-name').textContent = data.store.name;
    $('#foot-store').textContent = data.store.name;
    if (data.alreadyReviewed) {
      box.innerHTML = `<p><strong>Obrigado pela avaliação!</strong></p>
        <p class="rating-line">${'★'.repeat(data.review.stars)}${'☆'.repeat(5 - data.review.stars)}</p>
        ${data.review.comment ? `<p class="muted">“${data.review.comment}”</p>` : ''}
        <p class="muted">Pedido #${data.order.id} · ${data.store.name}</p>`;
      return;
    }
    if (!data.canReview) {
      box.innerHTML = `<p>Seu pedido #${data.order.id} ainda está em andamento (${STATUS_LABEL[data.order.status] || data.order.status}).</p>
        <p class="muted">A avaliação abre assim que o pedido for entregue. Volte por este mesmo link depois da entrega.</p>`;
      return;
    }
    let stars = 0;
    box.innerHTML = `<p>Como foi seu pedido <strong>#${data.order.id}</strong> na <strong>${data.store.name}</strong>?</p>
      <div class="stars" role="radiogroup" aria-label="Nota de 1 a 5 estrelas">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-star="${n}" aria-label="${n} estrela(s)">★</button>`).join('')}</div>
      <label class="field">Comentário (opcional)<textarea id="review-comment" maxlength="500" placeholder="Conte como foi..."></textarea></label>
      <button class="btn primary big" id="review-send" type="button">Enviar avaliação</button>
      <p class="error" id="review-error"></p>`;
    box.querySelectorAll('[data-star]').forEach((b) => b.addEventListener('click', () => {
      stars = Number(b.dataset.star);
      box.querySelectorAll('[data-star]').forEach((x) => x.classList.toggle('on', Number(x.dataset.star) <= stars));
    }));
    $('#review-send').addEventListener('click', async () => {
      if (!stars) { $('#review-error').textContent = 'Toque nas estrelas para dar sua nota.'; return; }
      try {
        await api(`/api/stores/${encodeURIComponent(reviewRoute.slug)}/reviews/${encodeURIComponent(reviewRoute.code)}`, {
          method: 'POST', body: JSON.stringify({ stars, comment: $('#review-comment').value.trim() }),
        });
        box.innerHTML = `<p><strong>Obrigado pela avaliação!</strong></p><p class="rating-line">${'★'.repeat(stars)}${'☆'.repeat(5 - stars)}</p><p class="muted">Sua nota ajuda a loja a melhorar.</p>`;
      } catch (e) { $('#review-error').textContent = e.message; }
    });
  } catch (e) {
    box.innerHTML = `<p class="error">${e.message}</p><p class="muted">Confira se o link de avaliação está completo, com o código do pedido no final.</p>`;
  }
}

async function init() {
  if (reviewRoute) { await loadReview(); return; }
  try {
    const cfg = await api('/api/config');
    gatewayActive = !!(cfg.payments && cfg.payments.asaasConfigured);
  } catch { gatewayActive = false; }
  updateCpfField();
  if (!slug) {
    const { stores } = await api('/api/stores');
    $('#picker').classList.remove('hidden');
    $('#picker-list').innerHTML = stores.map((s) => `
      <button class="store-card" data-slug="${s.slug}">
        <strong>${s.name}</strong><br><span class="muted">${s.tagline || ''}</span><br>
        <span class="status-pill">${s.isOpen ? 'Aberta' : 'Fechada'}</span>
        <span class="muted small">Entrega ${money(s.deliveryFeeCents)} · ${s.etaMin}–${s.etaMax} min</span>
      </button>`).join('');
    document.querySelectorAll('[data-slug]').forEach((b) => b.addEventListener('click', () => {
      slug = b.dataset.slug;
      history.replaceState(null, '', `/loja/${slug}`);
      $('#picker').classList.add('hidden');
      loadStore();
    }));
    return;
  }
  loadStore();
}

async function loadStore() {
  try {
    menu = await api(`/api/stores/${encodeURIComponent(slug)}/menu`);
  } catch (e) {
    $('#store-info').classList.remove('hidden');
    $('#store-info').innerHTML = `<strong>Loja indisponível no momento</strong><p class="muted">${e.message}</p>`;
    return;
  }
  const s = menu.store;
  applyStoreLook(s);
  document.title = `${s.name} · Cardápio Digital`;
  $('#store-name').textContent = s.name;
  $('#store-tagline').textContent = s.tagline || '';
  $('#foot-store').textContent = s.name;
  $('#store-info').classList.remove('hidden');
  const ratingLine = s.rating && s.rating.count ? `<br><span class="rating-line">★ ${String(s.rating.average).replace('.', ',')}</span> <span class="muted">(${s.rating.count} avaliação(ões) de clientes)</span>` : '';
  $('#store-info').innerHTML = `<strong>${s.isOpen ? 'Aberta agora' : 'Fechada no momento'}</strong>
    <span class="muted"> · ${s.address || ''} · Entrega ${money(s.deliveryFeeCents)}${s.freeAboveCents ? ` (grátis acima de ${money(s.freeAboveCents)})` : ''} · ${s.etaMin}–${s.etaMax} min</span>${ratingLine}`;
  $('#menu-area').classList.remove('hidden');
  loadCart();
  renderMenu();
}

function renderMenu() {
  const q = ($('#search').value || '').toLowerCase();
  $('#cat-nav').innerHTML = menu.categories.map((c, i) => `<button data-cat="${c.id}" class="${i === 0 ? 'active' : ''}">${c.name}</button>`).join('');
  document.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('[data-cat]').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    document.getElementById(`cat-${b.dataset.cat}`)?.scrollIntoView({ behavior: 'smooth' });
  }));
  $('#menu').innerHTML = menu.categories.map((c) => {
    const products = c.products.filter((p) => !q || `${p.name} ${p.description}`.toLowerCase().includes(q));
    if (!products.length) return '';
    const layout = menu.store.productLayout === 'grade' ? 'grade' : 'lista';
    const closed = menu.store.isOpen === false;
    return `<h2 class="cat-title" id="cat-${c.id}">${c.name}</h2><div class="products layout-${layout}">${products.map((p) => `
      <article class="product">
        <img src="${imgSrc(p.image)}" alt="${p.name}" loading="lazy">
        <div class="product-body">
          <strong>${p.name}</strong><span class="muted small">${p.description || ''}</span>
          <span class="price">${money(p.priceCents)}</span>
          <button class="btn primary" data-product="${p.id}" ${p.available && !closed ? '' : 'disabled'}>${closed ? 'Loja fechada' : (p.available ? 'Adicionar' : 'Indisponível')}</button>
        </div>
      </article>`).join('')}</div>`;
  }).join('') || '<div class="glass card">Nenhum item encontrado.</div>';
  document.querySelectorAll('[data-product]').forEach((b) => b.addEventListener('click', () => openModal(Number(b.dataset.product))));
}

function layerClass(name) {
  const n = name.toLowerCase();
  if (n.includes('carne') || n.includes('smash extra')) return 'patty';
  if (n.includes('ovo')) return 'egg';
  if (n.includes('bacon')) return 'bacon';
  if (n.includes('queijo') || n.includes('cheddar')) return 'cheese';
  if (n.includes('cebola')) return 'onion';
  if (n.includes('molho') || n.includes('maionese') || n.includes('calda') || n.includes('chantilly')) return 'sauce';
  if (n.includes('alface')) return 'lettuce';
  if (n.includes('tomate') || n.includes('picles')) return 'tomato';
  return 'generic';
}
function renderLayers() {
  const p = modalProduct;
  const layers = [];
  if (p.modelKind === 'burger') {
    layers.push(['bun-bottom', 'pão'], ['patty', 'carne'], ['cheese', 'queijo'], ['lettuce', 'alface'], ['tomato', 'tomate']);
  } else if (p.modelKind === 'fries') {
    layers.push(['generic', 'batata'], ['generic', 'batata'], ['generic', 'batata']);
  } else if (p.modelKind === 'drink') {
    layers.push(['sauce', 'bebida'], ['generic', 'gelo']);
  } else if (p.modelKind === 'dessert') {
    layers.push(['patty', 'brownie'], ['egg', 'sorvete']);
  } else {
    layers.push(['generic', p.name]);
  }
  for (const a of p.addons) {
    const qty = modalAddons.get(a.id) || 0;
    for (let i = 0; i < qty; i++) layers.push([layerClass(a.name), a.name.toLowerCase()]);
  }
  if (p.modelKind === 'burger') layers.push(['bun-top', 'pão']);
  $('#layers').innerHTML = layers.map(([cls, label]) => `<div class="layer ${cls}">${label}</div>`).join('');
}

/* --- 3D realista do burger (Three.js sob demanda) ---
   O three.min.js (~865 KB) e o burger3d.js só são baixados na primeira
   abertura de um produto burger: a primeira tela do cardápio continua leve.
   Se o WebGL não estiver disponível, cai para a prévia em camadas. */
let threePromise = null;
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = reject;
    document.head.appendChild(s);
  });
}
function ensure3D() {
  if (!threePromise) {
    threePromise = loadScript('/three.min.js').then(() => loadScript('/burger3d.js'));
  }
  return threePromise;
}
function kind3D(name) {
  const n = name.toLowerCase();
  if (n.includes('picles')) return 'pickle';
  return layerClass(name);
}
function counts3D() {
  const counts = {};
  for (const a of modalProduct.addons) {
    const qty = modalAddons.get(a.id) || 0;
    if (!qty) continue;
    const k = kind3D(a.name);
    counts[k] = (counts[k] || 0) + qty;
  }
  return counts;
}
function showLayersFallback(note) {
  $('#gl-host').classList.add('hidden');
  $('#gl-loading').classList.add('hidden');
  $('#layers').classList.remove('hidden');
  renderLayers();
  $('#preview-note').textContent = note;
}
function renderPreview() {
  const isBurger = modalProduct.modelKind === 'burger';
  if (!isBurger) {
    $('#preview-label').textContent = 'Prévia do item — os adicionais aparecem conforme a quantidade';
    showLayersFallback('Prévia ilustrativa em camadas, montada conforme os adicionais escolhidos.');
    return;
  }
  $('#preview-label').textContent = 'Monte seu lanche em 3D';
  $('#preview-note').textContent = 'Arraste para girar. Os adicionais empilham conforme a quantidade.';
  if (window.Burger3D && window.Burger3D.isReady()) {
    $('#gl-host').classList.remove('hidden');
    $('#layers').classList.add('hidden');
    window.Burger3D.resize($('#gl-host'));
    window.Burger3D.update(counts3D());
    window.Burger3D.setActive(true);
    return;
  }
  /* Enquanto o 3D carrega (ou se falhar), a prévia em camadas segura a tela. */
  $('#gl-loading').classList.remove('hidden');
  renderLayers();
  ensure3D().then(() => {
    $('#gl-loading').classList.add('hidden');
    if ($('#modal').classList.contains('hidden') || !modalProduct || modalProduct.modelKind !== 'burger') return;
    if (window.Burger3D && window.Burger3D.init($('#gl-host'))) {
      $('#gl-host').classList.remove('hidden');
      $('#layers').classList.add('hidden');
      window.Burger3D.update(counts3D());
      window.Burger3D.setActive(true);
    } else {
      showLayersFallback('O 3D não carregou neste aparelho — mostrando a prévia em camadas.');
    }
  }).catch(() => {
    showLayersFallback('O 3D não carregou neste aparelho — mostrando a prévia em camadas.');
  });
}
function closeModal() {
  $('#modal').classList.add('hidden');
  if (window.Burger3D) window.Burger3D.setActive(false);
}
function modalTotal() {
  let total = modalProduct.priceCents;
  for (const a of modalProduct.addons) total += a.priceCents * (modalAddons.get(a.id) || 0);
  return total * modalQty;
}
function openModal(productId) {
  modalProduct = menu.categories.flatMap((c) => c.products).find((p) => p.id === productId);
  modalQty = 1; modalAddons = new Map();
  $('#modal-photo').src = imgSrc(modalProduct.image);
  $('#modal-title').textContent = modalProduct.name;
  $('#modal-desc').textContent = modalProduct.description || '';
  $('#modal-note').value = '';
  $('#modal').classList.remove('hidden');
  renderAddons(); renderPreview(); updateModalPrice();
}
function renderAddons() {
  $('#modal-addons').innerHTML = modalProduct.addons.length ? '<h4>Adicionais</h4>' + modalProduct.addons.map((a) => `
    <div class="addon"><span>${a.name} · <strong>${money(a.priceCents)}</strong></span>
    <span class="stepper"><button data-dec="${a.id}" type="button">−</button><span>${modalAddons.get(a.id) || 0}</span><button data-inc="${a.id}" type="button">+</button></span></div>`).join('')
    : '<p class="muted">Sem adicionais para este item.</p>';
  document.querySelectorAll('[data-inc]').forEach((b) => b.addEventListener('click', () => {
    const a = modalProduct.addons.find((x) => x.id === Number(b.dataset.inc));
    modalAddons.set(a.id, Math.min(a.maxQty, (modalAddons.get(a.id) || 0) + 1));
    renderAddons(); renderPreview(); updateModalPrice();
  }));
  document.querySelectorAll('[data-dec]').forEach((b) => b.addEventListener('click', () => {
    const id = Number(b.dataset.dec);
    modalAddons.set(id, Math.max(0, (modalAddons.get(id) || 0) - 1));
    renderAddons(); renderPreview(); updateModalPrice();
  }));
}
function updateModalPrice() { $('#qty-value').textContent = modalQty; $('#modal-price').textContent = money(modalTotal()); }

function cartTotals() {
  const byId = new Map(menu.categories.flatMap((c) => c.products).map((p) => [p.id, p]));
  let subtotal = 0;
  for (const item of cart) {
    const p = byId.get(item.productId); if (!p) continue;
    let line = p.priceCents;
    for (const a of item.addons) { const ad = p.addons.find((x) => x.id === a.addonId); if (ad) line += ad.priceCents * a.qty; }
    subtotal += line * item.qty;
  }
  const fulfillment = document.querySelector('[name=fulfillment]')?.value || 'entrega';
  const s = menu.store;
  const fee = fulfillment === 'retirada' ? 0 : (s.freeAboveCents > 0 && subtotal >= s.freeAboveCents ? 0 : s.deliveryFeeCents);
  return { subtotal, fee, serviceFee: SERVICE_FEE_CENTS, total: subtotal + fee + SERVICE_FEE_CENTS };
}
function renderCart() {
  const byId = new Map(menu.categories.flatMap((c) => c.products).map((p) => [p.id, p]));
  $('#cart-items').innerHTML = cart.length ? cart.map((item, idx) => {
    const p = byId.get(item.productId);
    const addons = item.addons.map((a) => { const ad = p.addons.find((x) => x.id === a.addonId); return ad ? `${a.qty}x ${ad.name}` : ''; }).filter(Boolean).join(', ');
    return `<div class="cart-line"><span><strong>${item.qty}x ${p.name}</strong><br><span class="muted small">${addons}${item.note ? ` · ${item.note}` : ''}</span></span>
      <span><button class="btn ghost" data-remove="${idx}" type="button">Remover</button></span></div>`;
  }).join('') : '<p class="muted">Sua sacola está vazia.</p>';
  document.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', () => { cart.splice(Number(b.dataset.remove), 1); saveCart(); renderCart(); }));
  const t = cartTotals();
  $('#cart-totals').innerHTML = `<div class="row"><span>Subtotal</span><span>${money(t.subtotal)}</span></div>
    <div class="row"><span>Entrega</span><span>${money(t.fee)}</span></div>
    <div class="row"><span>Taxa de serviço</span><span>${money(t.serviceFee)}</span></div>
    <div class="row grand"><span>Total estimado</span><span>${money(t.total)}</span></div>`;
}

function breakdownHtml(o) {
  return `<div class="totals">
    <div class="row"><span>Subtotal</span><span>${money(o.subtotalCents)}</span></div>
    <div class="row"><span>${o.fulfillment === 'retirada' ? 'Retirada' : 'Entrega'}</span><span>${money(o.deliveryFeeCents)}</span></div>
    <div class="row"><span>Taxa de serviço</span><span>${money(o.serviceFeeCents || 0)}</span></div>
    <div class="row grand"><span>Total</span><span>${money(o.totalCents)}</span></div></div>`;
}
function payStatusHtml(o) {
  const label = PAY_LABEL[o.paymentStatus] || o.paymentStatus;
  const cls = o.paymentStatus === 'pago' ? 'ok' : (['vencido', 'pagamento_cancelado', 'estornado', 'erro_gateway'].includes(o.paymentStatus) ? 'bad' : '');
  return `<span class="pay-status ${cls}">${label}</span>`;
}
function pixBoxHtml(o) {
  if (o.paymentMethod !== 'pix') return '';
  if (o.paymentStatus === 'pago') return `<div class="pix-box">${payStatusHtml(o)}<p class="muted">Recebemos seu Pix. Obrigado!</p></div>`;
  if (o.paymentStatus === 'vencido') return `<div class="pix-box">${payStatusHtml(o)}<p class="muted">Este Pix venceu. Faça um novo pedido ou fale com a loja pelo WhatsApp.</p></div>`;
  if (o.paymentStatus === 'pagamento_cancelado' || o.paymentStatus === 'estornado') return `<div class="pix-box">${payStatusHtml(o)}<p class="muted">Fale com a loja pelo WhatsApp para combinar outro pagamento.</p></div>`;
  if (o.paymentStatus === 'erro_gateway') return `<div class="pix-box">${payStatusHtml(o)}<p class="muted">Não conseguimos gerar o Pix agora. Seu pedido foi registrado: fale com a loja pelo WhatsApp.</p></div>`;
  if (o.pixPayload) {
    const img = o.pixQrImage ? `<img class="pix-qr" alt="QR Code do Pix" src="data:image/png;base64,${o.pixQrImage.replace(/^data:image\/png;base64,/, '')}">` : '';
    return `<div class="pix-box">${payStatusHtml(o)}
      <p><strong>Pague com Pix:</strong> aponte a câmera do banco para o QR Code ou copie o código.</p>
      ${img}
      <div class="pix-code">${o.pixPayload}</div>
      <button class="btn primary" type="button" data-copy-pix="${o.pixPayload}">Copiar código Pix</button>
      <p class="muted small">Esta tela atualiza sozinha quando o pagamento cair.</p></div>`;
  }
  if (gatewayActive) return `<div class="pix-box">${payStatusHtml(o)}<p class="muted">Gerando seu QR Code do Pix… esta tela atualiza sozinha.</p></div>`;
  return `<div class="pix-box">${payStatusHtml(o)}<p class="muted">Pagamento online ainda não ativo nesta loja: combine o Pix com a loja pelo WhatsApp.</p></div>`;
}
function bindCopyPix(root) {
  (root || document).querySelectorAll('[data-copy-pix]').forEach((b) => b.addEventListener('click', async () => {
    const code = b.dataset.copyPix;
    try { await navigator.clipboard.writeText(code); b.textContent = 'Código copiado!'; }
    catch {
      const ta = document.createElement('textarea');
      ta.value = code; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove(); b.textContent = 'Código copiado!';
    }
    setTimeout(() => { b.textContent = 'Copiar código Pix'; }, 2500);
  }));
}

async function track(code) {
  const data = await api(`/api/orders/track?code=${encodeURIComponent(code)}`);
  const o = data.order;
  const reviewBox = data.review && data.review.reviewed
    ? `<p><span class="rating-line">Sua avaliação: ${'★'.repeat(data.review.stars)}${'☆'.repeat(5 - data.review.stars)}</span></p>`
    : (data.review && data.review.canReview
      ? `<a class="wa-btn" href="${data.review.reviewPath}">Avalie a loja</a>`
      : '');
  $('#track-result').innerHTML = `<p>Pedido <strong>#${o.id}</strong> · ${data.store.name} · <span class="status-pill">${STATUS_LABEL[o.status] || o.status}</span></p>
    <p class="muted">Total ${money(o.totalCents)} · ${o.paymentMethod} · ${o.fulfillment}</p>
    ${breakdownHtml(o)}
    ${pixBoxHtml(o)}
    ${reviewBox}
    <ul class="timeline">${data.notifications.map((n) => `<li>${n.message}</li>`).join('')}</ul>`;
  bindCopyPix($('#track-result'));
  return data;
}
/* Atualiza sozinho: rápido enquanto o Pix não cai, depois acompanha a entrega. */
function startTrackPolling(code) {
  clearInterval(trackTimer);
  const tick = async () => {
    try {
      const data = await track(code);
      const o = data.order;
      const payPending = o.paymentMethod === 'pix' && o.paymentStatus === 'aguardando_pagamento';
      const orderOpen = !['entregue', 'cancelado'].includes(o.status);
      clearInterval(trackTimer);
      if (payPending) trackTimer = setInterval(tick, 4000);
      else if (orderOpen) trackTimer = setInterval(tick, 15000);
    } catch { /* tenta de novo no próximo ciclo */ }
  };
  trackTimer = setInterval(tick, 4000);
}

document.addEventListener('DOMContentLoaded', () => {
  init().catch((e) => { document.querySelector('.wrap').innerHTML = `<div class="glass card">${e.message}</div>`; });
  $('#search').addEventListener('input', renderMenu);
  $('#modal-close').addEventListener('click', closeModal);
  $('#qty-plus').addEventListener('click', () => { modalQty = Math.min(50, modalQty + 1); updateModalPrice(); });
  $('#qty-minus').addEventListener('click', () => { modalQty = Math.max(1, modalQty - 1); updateModalPrice(); });
  $('#modal-add').addEventListener('click', () => {
    cart.push({ productId: modalProduct.id, qty: modalQty, note: $('#modal-note').value.trim(), addons: [...modalAddons.entries()].filter(([, q]) => q > 0).map(([addonId, qty]) => ({ addonId, qty })) });
    saveCart(); closeModal(); renderCart(); $('#cart').classList.remove('hidden');
  });
  $('#btn-cart').addEventListener('click', () => { renderCart(); $('#cart').classList.remove('hidden'); });
  $('#cart-close').addEventListener('click', () => $('#cart').classList.add('hidden'));
  document.querySelector('[name=fulfillment]').addEventListener('change', renderCart);
  $('#payment-method').addEventListener('change', updateCpfField);
  $('#btn-track').addEventListener('click', () => {
    $('#track-area').classList.toggle('hidden');
    $('#track-area').scrollIntoView({ behavior: 'smooth' });
  });
  $('#track-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await track($('#track-code').value.trim()); startTrackPolling($('#track-code').value.trim()); } catch (err) { $('#track-result').innerHTML = `<p class="error">${err.message}</p>`; }
  });
  $('#checkout').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#checkout-error').textContent = '';
    if (menu && menu.store.isOpen === false) { $('#checkout-error').textContent = 'A loja está fechada no momento.'; return; }
    if (!cart.length) { $('#checkout-error').textContent = 'Sua sacola está vazia.'; return; }
    const fd = new FormData(e.target);
    if (gatewayActive && fd.get('paymentMethod') !== 'dinheiro' && !validCpfCnpj(fd.get('customerCpfCnpj'))) {
      $('#checkout-error').textContent = 'Informe um CPF ou CNPJ válido para gerar o Pix.';
      $('#cpf-input').focus();
      return;
    }
    try {
      const data = await api(`/api/stores/${encodeURIComponent(slug)}/orders`, {
        method: 'POST',
        body: JSON.stringify({
          customerName: fd.get('customerName'), customerWhatsapp: fd.get('customerWhatsapp'),
          customerCpfCnpj: fd.get('customerCpfCnpj') || '',
          fulfillment: fd.get('fulfillment'), address: fd.get('address'), paymentMethod: fd.get('paymentMethod'),
          note: fd.get('note'), items: cart,
        }),
      });
      cart = []; saveCart(); renderCart();
      $('#checkout').classList.add('hidden');
      const done = $('#order-done');
      done.classList.remove('hidden');
      const waBox = data.whatsapp.storeChannel === 'whatsapp_api'
        ? '<p><strong>Seu pedido foi enviado para o WhatsApp da loja.</strong></p><p class="muted">A loja confirma por lá e você recebe as atualizações de status.</p>'
        : `<p><strong>Último passo:</strong> envie seu pedido para o WhatsApp da loja — ele já vai preenchido com itens, total, pagamento e seu endereço.</p>
           <a class="wa-btn" href="${data.whatsapp.storeWaLink}" target="_blank" rel="noopener">Enviar pedido para o WhatsApp da loja</a>`;
      done.innerHTML = `<h3>Pedido recebido!</h3><p>Pedido <strong>#${data.order.id}</strong> · Total <strong>${money(data.order.totalCents)}</strong></p>
        ${breakdownHtml(data.order)}
        <div id="done-pay">${pixBoxHtml(data.order)}</div>
        ${waBox}
        <p class="muted">Guarde seu código de acompanhamento:</p><div class="code-big">${data.order.trackingCode}</div>
        <p class="muted">${data.whatsapp.message}</p>
        <button class="btn primary big" id="done-track" type="button">Acompanhar agora</button>`;
      bindCopyPix(done);
      /* Enquanto o Pix não cai, a caixinha de pagamento se atualiza sozinha. */
      if (data.order.paymentMethod === 'pix' && data.order.paymentStatus === 'aguardando_pagamento' && gatewayActive) {
        const payTimer = setInterval(async () => {
          try {
            const fresh = await api(`/api/orders/track?code=${encodeURIComponent(data.order.trackingCode)}`);
            const box = $('#done-pay');
            if (!box) { clearInterval(payTimer); return; }
            box.innerHTML = pixBoxHtml(fresh.order);
            bindCopyPix(box);
            if (fresh.order.paymentStatus !== 'aguardando_pagamento') clearInterval(payTimer);
          } catch { /* tenta de novo */ }
        }, 4000);
      }
      $('#done-track').addEventListener('click', async () => {
        $('#cart').classList.add('hidden');
        $('#track-area').classList.remove('hidden');
        $('#track-code').value = data.order.trackingCode;
        await track(data.order.trackingCode);
        startTrackPolling(data.order.trackingCode);
      });
    } catch (err) { $('#checkout-error').textContent = err.message; }
  });
});
