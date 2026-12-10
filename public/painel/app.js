'use strict';
/* Painel do dono: login por loja + senha, sessão validada no servidor em tudo. */
const $ = (s) => document.querySelector(s);
const money = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const STATUS_LABEL = { novo: 'Novo', confirmado: 'Confirmado', preparando: 'Preparando', pronto_retirada: 'Pronto p/ retirada', saiu_para_entrega: 'Saiu p/ entrega', entregue: 'Entregue', cancelado: 'Cancelado' };
const NEXT_STATUS = { novo: ['confirmado', 'cancelado'], confirmado: ['preparando', 'cancelado'], preparando: ['pronto_retirada', 'saiu_para_entrega', 'cancelado'], pronto_retirada: ['entregue'], saiu_para_entrega: ['entregue'], entregue: [], cancelado: [] };

let token = sessionStorage.getItem('ownerToken') || '';
let store = null;
let stores = [];
let config = null;

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Algo deu errado.'); e.code = data.code; e.status = res.status; throw e; }
  return data;
}
const owner = (suffix) => `/api/owner/${store.id}${suffix}`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function photoSrc(image) {
  if (!image) return '';
  const up = /^upload:(\d+)$/.exec(String(image));
  if (up) return `/api/uploads/${up[1]}`;
  if (String(image).startsWith('/')) return image;
  return `/assets/${image}`;
}
async function photoToDataUrl(file) {
  if (!file) return null;
  if (!/^image\/(jpeg|png|webp)$/.test(file.type || '')) throw new Error('Escolha uma foto JPG, PNG ou WebP.');
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) {
    if (file.size > 2_000_000) throw new Error('A foto passa de 2 MB. Escolha uma foto menor.');
    return await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); });
  }
  const maxSide = 1200;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}
async function uploadPhoto(file) {
  const dataUrl = await photoToDataUrl(file);
  if (!dataUrl) return '';
  const r = await api(owner('/uploads'), { method: 'POST', body: JSON.stringify({ dataUrl }) });
  return r.image;
}

async function init() {
  config = await api('/api/config').catch(() => null);
  const data = await api('/api/stores');
  stores = data.stores;
  $('#login-store').innerHTML = stores.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
  updateFirstAccessHint();
  $('#login-store').addEventListener('change', updateFirstAccessHint);
  if (token) {
    try {
      const me = await api('/api/auth/me');
      store = me.store;
      enterApp();
      return;
    } catch { token = ''; sessionStorage.removeItem('ownerToken'); }
  }
}
function updateFirstAccessHint() {
  const s = stores.find((x) => x.id === Number($('#login-store').value));
  const first = s && !s.hasOwnerPassword;
  $('#first-access-hint').classList.toggle('hidden', !first);
  $('#setup-token-field').classList.toggle('hidden', !(first && config?.firstAccessRequiresSetupToken));
  $('#login-submit').textContent = first ? 'Definir senha e entrar' : 'Entrar no painel';
}
function enterApp() {
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#btn-logout').classList.remove('hidden');
  $('#top-store').textContent = store.name;
  showTab('orders');
}
async function showTab(tab) {
  document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  const box = $('#tab-content');
  box.innerHTML = '<div class="card">Carregando...</div>';
  try {
    if (tab === 'orders') await renderOrders(box);
    if (tab === 'finance') await renderFinance(box);
    if (tab === 'menu') await renderMenu(box);
    if (tab === 'inventory') await renderInventory(box);
    if (tab === 'shopping') await renderShopping(box);
    if (tab === 'store') await renderStore(box);
  } catch (e) {
    if (e.status === 401) { logout(); return; }
    box.innerHTML = `<div class="card"><p class="error">${esc(e.message)}</p></div>`;
  }
}
function logout() {
  token = ''; store = null; sessionStorage.removeItem('ownerToken');
  api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  $('#app').classList.add('hidden'); $('#login').classList.remove('hidden'); $('#btn-logout').classList.add('hidden');
}

async function renderOrders(box) {
  const { orders } = await api(owner('/orders?limit=60'));
  box.innerHTML = `<div class="row spread"><h2>Pedidos</h2><button class="btn" id="refresh-orders" type="button">Atualizar</button></div>` +
    (orders.length ? orders.map((o) => `
    <article class="order">
      <div class="row spread"><strong>Pedido #${o.id}</strong><span class="pill">${STATUS_LABEL[o.status] || o.status}</span></div>
      <p class="muted small">${esc(o.customerName)} · ${esc(o.customerWhatsapp)} · ${o.fulfillment} · ${o.paymentMethod} (${o.paymentStatus}) · código ${o.trackingCode}</p>
      <ul>${o.items.map((i) => `<li>${i.qty}x ${esc(i.productName)}${i.addons.length ? ` (${i.addons.map((a) => `${a.qty}x ${esc(a.name)}`).join(', ')})` : ''} — ${money(i.lineTotalCents)}</li>`).join('')}</ul>
      <p>Subtotal ${money(o.subtotalCents)} · Entrega ${money(o.deliveryFeeCents)} · <strong>Total ${money(o.totalCents)}</strong></p>
      ${o.address ? `<p class="muted small">Endereço: ${esc(o.address)}</p>` : ''}${o.note ? `<p class="muted small">Obs.: ${esc(o.note)}</p>` : ''}
      ${o.review ? `<p><span class="pill ok">Avaliação do cliente: ${'★'.repeat(o.review.stars)}${'☆'.repeat(5 - o.review.stars)}</span>${o.review.comment ? ` <span class="muted small">“${esc(o.review.comment)}”</span>` : ''}</p>` : ''}
      <div class="row">${(NEXT_STATUS[o.status] || []).map((s) => `<button class="btn ${s === 'cancelado' ? 'danger' : 'primary'}" data-status="${s}" data-order="${o.id}" type="button">${STATUS_LABEL[s]}</button>`).join('')}
      <button class="btn" data-notifs="${o.id}" type="button">Mensagens WhatsApp</button></div>
      <div id="notifs-${o.id}"></div>
    </article>`).join('') : '<div class="card">Nenhum pedido ainda.</div>');
  $('#refresh-orders').addEventListener('click', () => showTab('orders'));
  box.querySelectorAll('[data-status]').forEach((b) => b.addEventListener('click', async () => {
    await api(owner(`/orders/${b.dataset.order}/status`), { method: 'PATCH', body: JSON.stringify({ status: b.dataset.status }) });
    showTab('orders');
  }));
  box.querySelectorAll('[data-notifs]').forEach((b) => b.addEventListener('click', async () => {
    const { notifications } = await api(owner(`/orders/${b.dataset.notifs}/notifications`));
    document.getElementById(`notifs-${b.dataset.notifs}`).innerHTML = notifications.map((n) => `
      <p class="small"><strong>${n.recipient === 'loja' ? 'Para a loja' : 'Para o cliente'}:</strong> ${esc(n.message)}<br>${n.waLink ? `<a href="${n.waLink}" target="_blank" rel="noopener">Enviar pelo WhatsApp</a> ` : ''}<span class="muted">(${n.channel === 'whatsapp_api' ? 'enviada pela API' : 'envio manual'})</span></p>`).join('') || '<p class="muted small">Sem mensagens.</p>';
  }));
}

async function renderFinance(box) {
  const f = await api(owner('/finance'));
  const max = Math.max(1, ...f.daily.map((d) => d.totalCents));
  box.innerHTML = `<h2>Financeiro</h2><div class="grid">
    <div class="stat">Hoje<strong>${money(f.todayCents)}</strong><span class="muted">${f.todayOrders} pedidos</span></div>
    <div class="stat">Últimos 7 dias<strong>${money(f.weekCents)}</strong><span class="muted">${f.weekOrders} pedidos</span></div>
    <div class="stat">Últimos 30 dias<strong>${money(f.monthCents)}</strong><span class="muted">${f.monthOrders} pedidos</span></div>
    <div class="stat">Ticket médio (30d)<strong>${money(f.avgTicketCents)}</strong><span class="muted">${f.pendingCount} aguardando</span></div></div>
    <div class="card" style="margin-top:14px"><h3>Últimos 7 dias</h3><div class="bars">${f.daily.map((d) => `<div class="bar" style="height:${Math.max(3, (d.totalCents / max) * 100)}%" title="${d.day}: ${money(d.totalCents)}"><span>${d.day}</span></div>`).join('')}</div>
    <h3 style="margin-top:34px">Produtos mais vendidos (30d)</h3>${f.topProducts.length ? `<table><tr><th>Produto</th><th>Qtd</th><th>Total</th></tr>${f.topProducts.map((p) => `<tr><td>${esc(p.name)}</td><td>${p.qty}</td><td>${money(p.totalCents)}</td></tr>`).join('')}</table>` : '<p class="muted">Sem vendas no período.</p>'}</div>`;
}

async function renderMenu(box) {
  const { categories } = await api(owner('/products'));
  box.innerHTML = `<h2>Cardápio</h2>
  <form id="cat-form" class="card"><h3>Nova categoria</h3><div class="row"><input name="name" placeholder="Nome da categoria" required><button class="btn primary" type="submit">Criar</button></div></form>
  <form id="product-form" class="card" style="margin-top:12px"><h3>Novo produto</h3>
    <label class="field">Categoria<select name="categoryId">${categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
    <label class="field">Nome<input name="name" required></label>
    <label class="field">Descrição<input name="description"></label>
    <div class="row"><label class="field" style="flex:1">Preço (R$)<input name="price" type="number" step="0.01" min="0" required></label>
    <label class="field" style="flex:1">Foto do produto<input name="photo" type="file" accept="image/jpeg,image/png,image/webp"></label>
    <label class="field" style="flex:1">Tipo visual<select name="modelKind"><option>burger</option><option>pizza</option><option>fries</option><option>drink</option><option>dessert</option><option>bowl</option><option>plate</option></select></label></div>
    <p class="muted small">A foto é reduzida automaticamente para o cardápio abrir rápido no celular. Sem foto, o produto aparece com imagem provisória até você trocar.</p>
    <label class="field">Adicionais (um por linha: nome; preço em R$; quantidade máxima)<textarea name="addons" placeholder="Ovo frito; 3,00; 3"></textarea></label>
    <button class="btn primary" type="submit">Salvar produto</button><p class="error" id="product-error"></p></form>
  ${categories.map((c) => `<div class="card" style="margin-top:12px"><div class="row spread"><h3>${esc(c.name)}</h3><span><button class="btn" data-rename-cat="${c.id}" type="button">Renomear</button> <button class="btn danger" data-del-cat="${c.id}" type="button">Excluir categoria</button></span></div>
    <table><tr><th>Produto</th><th>Preço</th><th>Adicionais</th><th></th></tr>${c.products.map((p) => `<tr><td>${p.image ? `<img src="${esc(photoSrc(p.image))}" alt="" style="width:56px;height:42px;object-fit:cover;border-radius:8px;vertical-align:middle;margin-right:8px">` : ''}<strong>${esc(p.name)}</strong><br><span class="muted small">${esc(p.description || '')}</span><br><label class="small">Trocar foto <input type="file" accept="image/jpeg,image/png,image/webp" data-photo="${p.id}" style="max-width:190px"></label></td>
      <td><input type="number" step="0.01" min="0" value="${(p.priceCents / 100).toFixed(2)}" data-price="${p.id}" style="width:110px"></td>
      <td class="small">${p.addons.map((a) => `${esc(a.name)} ${money(a.priceCents)} (até ${a.maxQty})`).join('<br>') || '—'}</td>
      <td><button class="btn" data-save-price="${p.id}" type="button">Salvar preço</button> <button class="btn danger" data-del-product="${p.id}" type="button">Excluir</button></td></tr>`).join('')}</table></div>`).join('')}`;
  $('#cat-form').addEventListener('submit', async (e) => { e.preventDefault(); await api(owner('/categories'), { method: 'POST', body: JSON.stringify({ name: new FormData(e.target).get('name') }) }); showTab('menu'); });
  $('#product-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const addons = String(fd.get('addons') || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const [name, price, max] = l.split(';').map((x) => x.trim());
      return { name, priceCents: Math.round(parseFloat(String(price).replace(',', '.')) * 100) || 0, maxQty: Number(max) || 1 };
    });
    try {
      const photoFile = fd.get('photo');
      const image = photoFile && photoFile.size ? await uploadPhoto(photoFile) : '';
      await api(owner('/products'), { method: 'POST', body: JSON.stringify({ categoryId: Number(fd.get('categoryId')), name: fd.get('name'), description: fd.get('description'), priceCents: Math.round(parseFloat(String(fd.get('price')).replace(',', '.')) * 100), image, modelKind: fd.get('modelKind'), addons }) });
      showTab('menu');
    } catch (err) { $('#product-error').textContent = err.message; }
  });
  box.querySelectorAll('[data-save-price]').forEach((b) => b.addEventListener('click', async () => {
    const input = box.querySelector(`[data-price="${b.dataset.savePrice}"]`);
    const product = categories.flatMap((c) => c.products).find((p) => p.id === Number(b.dataset.savePrice));
    await api(owner(`/products/${product.id}`), { method: 'PUT', body: JSON.stringify({ ...product, priceCents: Math.round(parseFloat(input.value) * 100) }) });
    showTab('menu');
  }));
  box.querySelectorAll('[data-photo]').forEach((input) => input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    const product = categories.flatMap((c) => c.products).find((p) => p.id === Number(input.dataset.photo));
    try {
      const image = await uploadPhoto(file);
      await api(owner(`/products/${product.id}`), { method: 'PUT', body: JSON.stringify({ ...product, image, addons: product.addons.map((a) => ({ name: a.name, priceCents: a.priceCents, maxQty: a.maxQty })) }) });
      showTab('menu');
    } catch (err) { alert(err.message); }
  }));
  box.querySelectorAll('[data-del-product]').forEach((b) => b.addEventListener('click', async () => { if (confirm('Excluir este produto?')) { await api(owner(`/products/${b.dataset.delProduct}`), { method: 'DELETE' }); showTab('menu'); } }));
  box.querySelectorAll('[data-del-cat]').forEach((b) => b.addEventListener('click', async () => { if (confirm('Excluir a categoria e os produtos dela?')) { await api(owner(`/categories/${b.dataset.delCat}`), { method: 'DELETE' }); showTab('menu'); } }));
  box.querySelectorAll('[data-rename-cat]').forEach((b) => b.addEventListener('click', async () => {
    const name = prompt('Novo nome da categoria:');
    if (name) { await api(owner(`/categories/${b.dataset.renameCat}`), { method: 'PUT', body: JSON.stringify({ name }) }); showTab('menu'); }
  }));
}

async function renderInventory(box) {
  const { items } = await api(owner('/inventory'));
  box.innerHTML = `<h2>Estoque</h2>
  <form id="inv-form" class="card"><div class="row"><input name="name" placeholder="Item" required style="flex:2"><input name="qty" type="number" step="0.01" placeholder="Qtd" required><input name="unit" placeholder="un" value="un"><input name="minQty" type="number" step="0.01" placeholder="Mínimo"><button class="btn primary" type="submit">Adicionar</button></div></form>
  <div class="card" style="margin-top:12px"><div class="row spread"><h3>Itens</h3><button class="btn" id="send-low" type="button">Enviar itens baixos para a lista de mercado</button></div>
  <table><tr><th>Item</th><th>Quantidade</th><th>Mínimo</th><th>Situação</th><th></th></tr>${items.map((i) => `<tr><td>${esc(i.name)}</td><td>${i.qty} ${esc(i.unit)}</td><td>${i.minQty}</td>
    <td><span class="pill ${i.low ? 'low' : 'ok'}">${i.low ? 'Baixo' : 'Ok'}</span></td>
    <td><button class="btn" data-adj="${i.id}" data-delta="1" type="button">+1</button> <button class="btn" data-adj="${i.id}" data-delta="-1" type="button">−1</button> <button class="btn danger" data-del-inv="${i.id}" type="button">Excluir</button></td></tr>`).join('')}</table></div>`;
  $('#inv-form').addEventListener('submit', async (e) => { e.preventDefault(); const fd = new FormData(e.target); await api(owner('/inventory'), { method: 'POST', body: JSON.stringify({ name: fd.get('name'), qty: Number(fd.get('qty')), unit: fd.get('unit'), minQty: Number(fd.get('minQty')) || 0 }) }); showTab('inventory'); });
  $('#send-low').addEventListener('click', async () => { const r = await api(owner('/shopping/from-low-stock'), { method: 'POST', body: '{}' }); alert(`${r.added} item(ns) enviado(s) para a lista de mercado.`); });
  box.querySelectorAll('[data-adj]').forEach((b) => b.addEventListener('click', async () => { await api(owner(`/inventory/${b.dataset.adj}/adjust`), { method: 'POST', body: JSON.stringify({ delta: Number(b.dataset.delta) }) }); showTab('inventory'); }));
  box.querySelectorAll('[data-del-inv]').forEach((b) => b.addEventListener('click', async () => { await api(owner(`/inventory/${b.dataset.delInv}`), { method: 'DELETE' }); showTab('inventory'); }));
}

async function renderShopping(box) {
  const { items } = await api(owner('/shopping'));
  box.innerHTML = `<h2>Lista de mercado</h2>
  <form id="shop-form" class="card"><div class="row"><input name="name" placeholder="Item" required style="flex:2"><input name="qty" type="number" step="0.01" value="1"><input name="unit" value="un"><button class="btn primary" type="submit">Adicionar</button></div></form>
  <div class="card" style="margin-top:12px"><table><tr><th>Item</th><th>Qtd</th><th></th></tr>${items.map((i) => `<tr><td style="${i.bought ? 'text-decoration:line-through' : ''}">${esc(i.name)}</td><td>${i.qty} ${esc(i.unit)}</td>
    <td><button class="btn" data-toggle="${i.id}" data-bought="${i.bought ? 0 : 1}" type="button">${i.bought ? 'Desmarcar' : 'Comprado'}</button> <button class="btn danger" data-del-shop="${i.id}" type="button">Excluir</button></td></tr>`).join('') || '<tr><td colspan="3" class="muted">Lista vazia.</td></tr>'}</table></div>`;
  $('#shop-form').addEventListener('submit', async (e) => { e.preventDefault(); const fd = new FormData(e.target); await api(owner('/shopping'), { method: 'POST', body: JSON.stringify({ name: fd.get('name'), qty: Number(fd.get('qty')) || 1, unit: fd.get('unit') }) }); showTab('shopping'); });
  box.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', async () => { await api(owner(`/shopping/${b.dataset.toggle}`), { method: 'PUT', body: JSON.stringify({ bought: b.dataset.bought === '1' }) }); showTab('shopping'); }));
  box.querySelectorAll('[data-del-shop]').forEach((b) => b.addEventListener('click', async () => { await api(owner(`/shopping/${b.dataset.delShop}`), { method: 'DELETE' }); showTab('shopping'); }));
}

async function renderStore(box) {
  const addr = config?.addresses || {};
  box.innerHTML = `<h2>Loja</h2>
  <form id="store-form" class="card">
    <label class="field">Nome<input name="name" value="${esc(store.name)}"></label>
    <label class="field">Slogan<input name="tagline" value="${esc(store.tagline)}"></label>
    <label class="field">Endereço<input name="address" value="${esc(store.address)}"></label>
    <label class="field">WhatsApp da loja<input name="whatsapp" value="${esc(store.whatsapp)}"></label>
    <div class="row"><label class="field" style="flex:1">Taxa de entrega (R$)<input name="deliveryFee" type="number" step="0.01" value="${(store.deliveryFeeCents / 100).toFixed(2)}"></label>
    <label class="field" style="flex:1">Grátis acima de (R$)<input name="freeAbove" type="number" step="0.01" value="${(store.freeAboveCents / 100).toFixed(2)}"></label></div>
    <div class="row"><label class="field" style="flex:1">Tempo mín. (min)<input name="etaMin" type="number" value="${store.etaMin}"></label>
    <label class="field" style="flex:1">Tempo máx. (min)<input name="etaMax" type="number" value="${store.etaMax}"></label>
    <label class="field" style="flex:1">Loja aberta<select name="isOpen"><option value="1" ${store.isOpen ? 'selected' : ''}>Sim</option><option value="0" ${!store.isOpen ? 'selected' : ''}>Não</option></select></label></div>
    <h3>Trocar senha (opcional)</h3>
    <label class="field">Senha atual<input name="currentPassword" type="password" autocomplete="current-password"></label>
    <label class="field">Nova senha<input name="newPassword" type="password" autocomplete="new-password"></label>
    <button class="btn primary" type="submit">Salvar</button><p class="error" id="store-error"></p>
  </form>
  <div class="card" style="margin-top:12px"><h3>Endereços separados</h3>
    <p><strong>Cardápio do cliente:</strong> ${config?.baseDomain ? `${addr.cardapio}/loja/${store.slug}` : `${location.origin}/loja/${store.slug}`}</p>
    <p><strong>Painel do dono:</strong> ${config?.baseDomain ? addr.painel : `${location.origin}/painel/`} <span class="muted">(só para o dono; fora dos buscadores)</span></p>
    <p class="muted small">Entregue ao cliente só o endereço do cardápio. O endereço do painel vai só para o dono, junto da senha dele. Cada dono cria a própria loja em “Criar minha loja” na tela de entrada do painel.</p>
  </div>
  <div class="card" style="margin-top:12px"><h3>Avaliações dos clientes</h3><div id="reviews-box">Carregando...</div></div>`;
  api(owner('/reviews')).then(({ rating, reviews }) => {
    const el = document.getElementById('reviews-box');
    if (!el) return;
    el.innerHTML = rating.count
      ? `<p><strong>Nota média: ★ ${String(rating.average).replace('.', ',')}</strong> <span class="muted">(${rating.count} avaliação(ões)) — aparece no seu cardápio</span></p>
         ${reviews.slice(0, 10).map((r) => `<p class="small">${'★'.repeat(r.stars)}${'☆'.repeat(5 - r.stars)} · Pedido #${r.orderId}${r.comment ? ` — “${esc(r.comment)}”` : ''}</p>`).join('')}`
      : '<p class="muted">Nenhuma avaliação ainda. Depois que um pedido é entregue, o cliente recebe o link “Avalie a loja”.</p>';
  }).catch(() => { const el = document.getElementById('reviews-box'); if (el) el.textContent = 'Não foi possível carregar as avaliações.'; });
  $('#store-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const r = await api(owner('/store'), { method: 'PUT', body: JSON.stringify({
        name: fd.get('name'), tagline: fd.get('tagline'), address: fd.get('address'), whatsapp: fd.get('whatsapp'),
        deliveryFeeCents: Math.round(parseFloat(fd.get('deliveryFee')) * 100), freeAboveCents: Math.round(parseFloat(fd.get('freeAbove')) * 100),
        etaMin: Number(fd.get('etaMin')), etaMax: Number(fd.get('etaMax')), isOpen: fd.get('isOpen') === '1',
        currentPassword: fd.get('currentPassword'), newPassword: fd.get('newPassword'),
      }) });
      store = r.store; $('#top-store').textContent = store.name;
      alert('Dados salvos.');
    } catch (err) { $('#store-error').textContent = err.message; }
  });
}

function slugifyClient(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

document.addEventListener('DOMContentLoaded', () => {
  init().catch((e) => { $('#login-error').textContent = e.message; });
  $('#btn-show-register').addEventListener('click', () => {
    $('#login-form').classList.add('hidden');
    $('#btn-show-register').classList.add('hidden');
    $('#register-form').classList.remove('hidden');
  });
  $('#btn-hide-register').addEventListener('click', () => {
    $('#register-form').classList.add('hidden');
    $('#login-form').classList.remove('hidden');
    $('#btn-show-register').classList.remove('hidden');
  });
  $('#reg-name').addEventListener('input', () => {
    const slug = slugifyClient($('#reg-name').value);
    $('#reg-slug').value = slug;
    $('#reg-slug-preview').textContent = slug || 'sua-loja';
  });
  $('#reg-slug').addEventListener('input', () => { $('#reg-slug-preview').textContent = slugifyClient($('#reg-slug').value) || 'sua-loja'; });
  $('#register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#register-error').textContent = '';
    const fd = new FormData(e.target);
    if (fd.get('password') !== fd.get('password2')) { $('#register-error').textContent = 'As senhas não conferem. Digite a mesma senha nos dois campos.'; return; }
    try {
      const r = await api('/api/stores/register', {
        method: 'POST',
        body: JSON.stringify({ name: fd.get('name'), slug: fd.get('slug'), kind: fd.get('kind'), whatsapp: fd.get('whatsapp'), password: fd.get('password') }),
      });
      token = r.token;
      sessionStorage.setItem('ownerToken', token);
      store = r.store;
      stores = [...stores.filter((s) => s.id !== store.id), store];
      enterApp();
      alert(`Loja criada! Seu cardápio: ${location.origin}${r.menuUrl}\nGuarde esse endereço para entregar aos clientes.`);
    } catch (err) { $('#register-error').textContent = err.message; }
  });
  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $('#btn-logout').addEventListener('click', logout);
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#login-error').textContent = '';
    const storeId = Number($('#login-store').value);
    const password = $('#login-password').value;
    const selected = stores.find((s) => s.id === storeId);
    const path = selected && !selected.hasOwnerPassword ? '/api/auth/first-access' : '/api/auth/login';
    try {
      const setupToken = $('#setup-token')?.value || '';
      const r = await api(path, { method: 'POST', headers: setupToken ? { 'X-Setup-Token': setupToken } : {}, body: JSON.stringify({ storeId, password }) });
      token = r.token; sessionStorage.setItem('ownerToken', token);
      store = r.store;
      enterApp();
    } catch (err) { $('#login-error').textContent = err.message; }
  });
});
