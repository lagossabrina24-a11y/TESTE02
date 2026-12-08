'use strict';
/* App do cliente: cardápio, sacola, checkout e acompanhamento.
   O navegador manda só ids e quantidades; valores finais vêm do servidor. */
const $ = (s) => document.querySelector(s);
const money = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const STATUS_LABEL = { novo: 'Recebido', confirmado: 'Confirmado', preparando: 'Preparando', pronto_retirada: 'Pronto para retirada', saiu_para_entrega: 'Saiu para entrega', entregue: 'Entregue', cancelado: 'Cancelado' };

let slug = (() => {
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
function imgSrc(image) { return image ? `/assets/${image}` : '/assets/placeholder-drink.svg'; }

async function init() {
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
  menu = await api(`/api/stores/${encodeURIComponent(slug)}/menu`);
  const s = menu.store;
  document.title = `${s.name} · Cardápio Digital`;
  $('#store-name').textContent = s.name;
  $('#store-tagline').textContent = s.tagline || '';
  $('#foot-store').textContent = s.name;
  $('#store-info').classList.remove('hidden');
  $('#store-info').innerHTML = `<strong>${s.isOpen ? 'Aberta agora' : 'Fechada no momento'}</strong>
    <span class="muted"> · ${s.address || ''} · Entrega ${money(s.deliveryFeeCents)}${s.freeAboveCents ? ` (grátis acima de ${money(s.freeAboveCents)})` : ''} · ${s.etaMin}–${s.etaMax} min</span>`;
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
    return `<h2 class="cat-title" id="cat-${c.id}">${c.name}</h2><div class="grid">${products.map((p) => `
      <article class="product">
        <img src="${imgSrc(p.image)}" alt="${p.name}" loading="lazy">
        <div class="product-body">
          <strong>${p.name}</strong><span class="muted small">${p.description || ''}</span>
          <span class="price">${money(p.priceCents)}</span>
          <button class="btn primary" data-product="${p.id}" ${p.available ? '' : 'disabled'}>${p.available ? 'Adicionar' : 'Indisponível'}</button>
        </div>
      </article>`).join('')}</div>`;
  }).join('') || '<div class="glass card">Nenhum item encontrado.</div>';
  document.querySelectorAll('[data-product]').forEach((b) => b.addEventListener('click', () => openModal(Number(b.dataset.product))));
}

function layerClass(name) {
  const n = name.toLowerCase();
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
  renderAddons(); renderLayers(); updateModalPrice();
  $('#modal').classList.remove('hidden');
}
function renderAddons() {
  $('#modal-addons').innerHTML = modalProduct.addons.length ? '<h4>Adicionais</h4>' + modalProduct.addons.map((a) => `
    <div class="addon"><span>${a.name} · <strong>${money(a.priceCents)}</strong></span>
    <span class="stepper"><button data-dec="${a.id}" type="button">−</button><span>${modalAddons.get(a.id) || 0}</span><button data-inc="${a.id}" type="button">+</button></span></div>`).join('')
    : '<p class="muted">Sem adicionais para este item.</p>';
  document.querySelectorAll('[data-inc]').forEach((b) => b.addEventListener('click', () => {
    const a = modalProduct.addons.find((x) => x.id === Number(b.dataset.inc));
    modalAddons.set(a.id, Math.min(a.maxQty, (modalAddons.get(a.id) || 0) + 1));
    renderAddons(); renderLayers(); updateModalPrice();
  }));
  document.querySelectorAll('[data-dec]').forEach((b) => b.addEventListener('click', () => {
    const id = Number(b.dataset.dec);
    modalAddons.set(id, Math.max(0, (modalAddons.get(id) || 0) - 1));
    renderAddons(); renderLayers(); updateModalPrice();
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
  return { subtotal, fee, total: subtotal + fee };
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
    <div class="row grand"><span>Total estimado</span><span>${money(t.total)}</span></div>`;
}

async function track(code) {
  const data = await api(`/api/orders/track?code=${encodeURIComponent(code)}`);
  const o = data.order;
  $('#track-result').innerHTML = `<p>Pedido <strong>#${o.id}</strong> · ${data.store.name} · <span class="status-pill">${STATUS_LABEL[o.status] || o.status}</span></p>
    <p class="muted">Total ${money(o.totalCents)} · ${o.paymentMethod} · ${o.fulfillment}</p>
    <ul class="timeline">${data.notifications.map((n) => `<li>${n.message}</li>`).join('')}</ul>`;
  return data;
}

document.addEventListener('DOMContentLoaded', () => {
  init().catch((e) => { document.querySelector('.wrap').innerHTML = `<div class="glass card">${e.message}</div>`; });
  $('#search').addEventListener('input', renderMenu);
  $('#modal-close').addEventListener('click', () => $('#modal').classList.add('hidden'));
  $('#qty-plus').addEventListener('click', () => { modalQty = Math.min(50, modalQty + 1); updateModalPrice(); });
  $('#qty-minus').addEventListener('click', () => { modalQty = Math.max(1, modalQty - 1); updateModalPrice(); });
  $('#modal-add').addEventListener('click', () => {
    cart.push({ productId: modalProduct.id, qty: modalQty, note: $('#modal-note').value.trim(), addons: [...modalAddons.entries()].filter(([, q]) => q > 0).map(([addonId, qty]) => ({ addonId, qty })) });
    saveCart(); $('#modal').classList.add('hidden'); renderCart(); $('#cart').classList.remove('hidden');
  });
  $('#btn-cart').addEventListener('click', () => { renderCart(); $('#cart').classList.remove('hidden'); });
  $('#cart-close').addEventListener('click', () => $('#cart').classList.add('hidden'));
  document.querySelector('[name=fulfillment]').addEventListener('change', renderCart);
  $('#btn-track').addEventListener('click', () => {
    $('#track-area').classList.toggle('hidden');
    $('#track-area').scrollIntoView({ behavior: 'smooth' });
  });
  $('#track-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await track($('#track-code').value.trim()); } catch (err) { $('#track-result').innerHTML = `<p class="error">${err.message}</p>`; }
  });
  $('#checkout').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#checkout-error').textContent = '';
    if (!cart.length) { $('#checkout-error').textContent = 'Sua sacola está vazia.'; return; }
    const fd = new FormData(e.target);
    try {
      const data = await api(`/api/stores/${encodeURIComponent(slug)}/orders`, {
        method: 'POST',
        body: JSON.stringify({
          customerName: fd.get('customerName'), customerWhatsapp: fd.get('customerWhatsapp'),
          fulfillment: fd.get('fulfillment'), address: fd.get('address'), paymentMethod: fd.get('paymentMethod'),
          note: fd.get('note'), items: cart,
        }),
      });
      cart = []; saveCart(); renderCart();
      $('#checkout').classList.add('hidden');
      const done = $('#order-done');
      done.classList.remove('hidden');
      done.innerHTML = `<h3>Pedido recebido!</h3><p>Pedido <strong>#${data.order.id}</strong> · Total <strong>${money(data.order.totalCents)}</strong></p>
        <p class="muted">Guarde seu código de acompanhamento:</p><div class="code-big">${data.order.trackingCode}</div>
        <p class="muted">${data.whatsapp.message}</p>
        <button class="btn primary big" id="done-track" type="button">Acompanhar agora</button>`;
      $('#done-track').addEventListener('click', async () => {
        $('#cart').classList.add('hidden');
        $('#track-area').classList.remove('hidden');
        $('#track-code').value = data.order.trackingCode;
        await track(data.order.trackingCode);
        clearInterval(trackTimer);
        trackTimer = setInterval(() => track(data.order.trackingCode).catch(() => {}), 15000);
      });
    } catch (err) { $('#checkout-error').textContent = err.message; }
  });
});
