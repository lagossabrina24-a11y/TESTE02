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
const centsOf = (value) => Math.round(parseFloat(String(value ?? '').replace(',', '.')) * 100) || 0;
const reaisOf = (cents) => (Number(cents || 0) / 100).toFixed(2);
const FIN_CATEGORIES = ['Ingredientes/Mercado', 'Equipe', 'Aluguel', 'Energia/Água', 'Gás', 'Embalagens', 'Marketing', 'Taxas', 'Outros'];
/* Relógio ao vivo (30s): atualiza só os tempos [data-since] e os alertas
   [data-alert-after], sem re-renderizar — formulários abertos não somem. */
let tickTimer = null;
function elapsedLabel(iso) {
  if (!iso) return '';
  const min = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`;
}
function tickTimes() {
  document.querySelectorAll('[data-since]').forEach((el) => { el.textContent = elapsedLabel(el.dataset.since); });
  document.querySelectorAll('[data-alert-after]').forEach((el) => {
    const min = (Date.now() - new Date(el.dataset.alertSince).getTime()) / 60000;
    el.classList.toggle('hidden', !(min > Number(el.dataset.alertAfter)));
  });
}
function startTick() { clearInterval(tickTimer); tickTimes(); tickTimer = setInterval(tickTimes, 30000); }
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
function syncOpenToggle() {
  const toggle = $('#store-open-toggle');
  if (!toggle || !store) return;
  toggle.checked = store.isOpen !== false;
  $('#store-open-label').textContent = toggle.checked ? 'Loja aberta' : 'Loja fechada';
}
function closeSidebar() {
  $('#sidebar')?.classList.remove('open');
  $('#sidebar-overlay')?.classList.add('hidden');
}
function enterApp() {
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#btn-logout').classList.remove('hidden');
  $('#btn-menu').classList.remove('hidden');
  $('#sidebar').classList.remove('hidden');
  $('#open-toggle-wrap').classList.remove('hidden');
  $('#top-store').textContent = store.name;
  syncOpenToggle();
  showTab('orders');
}
async function showTab(tab) {
  clearInterval(tickTimer);
  closeSidebar();
  document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  const box = $('#tab-content');
  box.innerHTML = '<div class="card">Carregando...</div>';
  try {
    if (tab === 'orders') await renderOrders(box);
    if (tab === 'finance') await renderFinance(box);
    if (tab === 'salon') await renderSalon(box);
    if (tab === 'products') await renderMenu(box);
    if (tab === 'categories') await renderCategories(box);
    if (tab === 'addons') await renderAddons(box);
    if (tab === 'inventory') await renderInventory(box);
    if (tab === 'shopping') await renderShopping(box);
    if (tab === 'whatsapp') await renderWhatsApp(box);
    if (tab === 'personalization') await renderPersonalization(box);
    if (tab === 'import') await renderImport(box);
    if (tab === 'settings' || tab === 'store') await renderStore(box);
  } catch (e) {
    if (e.status === 401) { logout(); return; }
    box.innerHTML = `<div class="card"><p class="error">${esc(e.message)}</p></div>`;
  }
}
function logout() {
  token = ''; store = null; sessionStorage.removeItem('ownerToken');
  api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  $('#app').classList.add('hidden'); $('#login').classList.remove('hidden'); $('#btn-logout').classList.add('hidden');
  $('#btn-menu').classList.add('hidden'); $('#sidebar').classList.add('hidden');
  $('#open-toggle-wrap').classList.add('hidden'); closeSidebar();
}

const ORDER_COLUMNS = [
  { title: 'Novos', statuses: ['novo'] },
  { title: 'Confirmados e preparando', statuses: ['confirmado', 'preparando'] },
  { title: 'Prontos e saiu', statuses: ['pronto_retirada', 'saiu_para_entrega'] },
  { title: 'Entregues e cancelados', statuses: ['entregue', 'cancelado'] },
];
const CHANNEL_LABEL = { cardapio: 'Cardápio', telefone: 'Telefone', balcao: 'Balcão', whatsapp: 'WhatsApp' };
function orderCard(o) {
  const open = !['entregue', 'cancelado'].includes(o.status);
  const lateAfter = o.status === 'novo' ? 10 : 45;
  return `<article class="order">
    <div class="row spread"><strong>Pedido #${o.id}</strong><span class="pill">${STATUS_LABEL[o.status] || o.status}</span></div>
    <p class="muted small">${open ? `esperando há <strong data-since="${o.createdAt}">${elapsedLabel(o.createdAt)}</strong>` : `criado em ${new Date(o.createdAt).toLocaleString('pt-BR')}`}
      ${open ? `<span class="pill low hidden" data-alert-after="${lateAfter}" data-alert-since="${o.createdAt}">⚠ atrasado</span>` : ''}</p>
    <p class="muted small">${esc(o.customerName)} · ${esc(o.customerWhatsapp)} · ${o.fulfillment} · ${o.paymentMethod} (${o.paymentStatus}) · código ${o.trackingCode}
      ${o.source === 'manual' ? `· <span class="pill">manual · ${CHANNEL_LABEL[o.channel] || o.channel}</span>` : ''}</p>
    <ul>${o.items.map((i) => `<li>${i.qty}x ${esc(i.productName)}${i.addons.length ? ` (${i.addons.map((a) => `${a.qty}x ${esc(a.name)}`).join(', ')})` : ''} — ${money(i.lineTotalCents)}</li>`).join('')}</ul>
    <p class="small">Subtotal ${money(o.subtotalCents)} · Entrega ${money(o.deliveryFeeCents)} · Taxa de serviço ${money(o.serviceFeeCents || 0)} · <strong>Total ${money(o.totalCents)}</strong></p>
    ${o.address ? `<p class="muted small">Endereço: ${esc(o.address)}</p>` : ''}${o.note ? `<p class="muted small">Obs.: ${esc(o.note)}</p>` : ''}
    ${o.review ? `<p><span class="pill ok">Avaliação do cliente: ${'★'.repeat(o.review.stars)}${'☆'.repeat(5 - o.review.stars)}</span>${o.review.comment ? ` <span class="muted small">“${esc(o.review.comment)}”</span>` : ''}</p>` : ''}
    <div class="row">${(NEXT_STATUS[o.status] || []).map((st) => `<button class="btn ${st === 'cancelado' ? 'danger' : 'primary'}" data-status="${st}" data-order="${o.id}" type="button">${STATUS_LABEL[st]}</button>`).join('')}
    <button class="btn" data-notifs="${o.id}" type="button">Mensagens WhatsApp</button></div>
    <div id="notifs-${o.id}"></div>
  </article>`;
}
async function renderOrders(box) {
  const [{ orders }, menu] = await Promise.all([api(owner('/orders?limit=100')), api(owner('/categories'))]);
  const products = menu.categories.flatMap((c) => c.products).filter((p) => p.available);
  const productOptions = products.map((p) => `<option value="${p.id}">${esc(p.name)} — ${money(p.priceCents)}</option>`).join('');
  const itemRow = () => `<div class="row manual-item">
      <label style="flex:2">Produto <select name="productId" required>${productOptions}</select></label>
      <label>Qtd <input name="qty" type="number" min="1" max="50" value="1" style="width:70px"></label>
      <span data-addons></span>
      <button class="btn danger" data-remove-row type="button">Remover</button></div>`;
  box.innerHTML = `<div class="row spread"><h2>Pedidos</h2>
      <div class="row"><button class="btn primary" id="toggle-manual" type="button">Lançar pedido</button>
      <button class="btn" id="refresh-orders" type="button">Atualizar</button></div></div>
    <form id="manual-form" class="card hidden" style="margin-bottom:14px">
      <h3>Lançar pedido manual</h3>
      <p class="muted small">Para pedido recebido por telefone, balcão ou WhatsApp fora do cardápio. O preço é calculado pela loja; entra como pedido novo no quadro.</p>
      <div class="row">
        <label style="flex:2">Nome do cliente <input name="customerName" required maxlength="80"></label>
        <label style="flex:2">WhatsApp do cliente <input name="customerWhatsapp" placeholder="(11) 98888-0000"></label>
      </div>
      <div class="row">
        <label>Canal <select name="channel"><option value="telefone">Telefone</option><option value="balcao">Balcão</option><option value="whatsapp">WhatsApp</option></select></label>
        <label>Entrega ou retirada <select name="fulfillment"><option value="entrega">Entrega</option><option value="retirada">Retirada</option></select></label>
        <label>Pagamento <select name="paymentMethod"><option value="dinheiro">Dinheiro</option><option value="pix">Pix</option><option value="cartao">Cartão</option></select></label>
      </div>
      <label class="field">Endereço de entrega <input name="address" placeholder="Rua, número, bairro"></label>
      <div id="manual-items">${itemRow()}</div>
      <button class="btn" id="manual-add-row" type="button">+ Adicionar produto</button>
      <label class="check"><input type="checkbox" name="includeServiceFee" checked> Cobrar taxa de serviço de R$ 0,99
        <span class="muted small">(desmarque só se combinou o pedido sem a taxa)</span></label>
      <label class="field">Observação <input name="note" maxlength="300"></label>
      <button class="btn primary" type="submit">Lançar pedido</button>
      <p class="error" id="manual-error"></p>
    </form>
    <div class="board">${ORDER_COLUMNS.map((col) => {
      const list = orders.filter((o) => col.statuses.includes(o.status));
      return `<section class="board-col"><h3>${col.title} <span class="pill">${list.length}</span></h3>
        ${list.length ? list.map(orderCard).join('') : '<div class="card muted">Nenhum pedido aqui.</div>'}</section>`;
    }).join('')}</div>`;
  startTick();
  $('#refresh-orders').addEventListener('click', () => showTab('orders'));
  $('#toggle-manual').addEventListener('click', () => $('#manual-form').classList.toggle('hidden'));
  const fillAddons = (row) => {
    const product = products.find((p) => p.id === Number(row.querySelector('[name=productId]').value));
    row.querySelector('[data-addons]').innerHTML = product && product.addons.length
      ? product.addons.map((a) => `<span class="addon-qty">${esc(a.name)} (${money(a.priceCents)}) <input type="number" min="0" max="${a.maxQty}" value="0" data-addon-qty="${a.id}"></span>`).join('')
      : '';
  };
  const bindRow = (row) => {
    fillAddons(row);
    row.querySelector('[name=productId]').addEventListener('change', () => fillAddons(row));
    row.querySelector('[data-remove-row]').addEventListener('click', () => {
      if (box.querySelectorAll('.manual-item').length > 1) row.remove();
    });
  };
  box.querySelectorAll('.manual-item').forEach(bindRow);
  $('#manual-add-row').addEventListener('click', () => {
    const holder = document.createElement('div');
    holder.innerHTML = itemRow();
    const row = holder.firstElementChild;
    $('#manual-items').appendChild(row);
    bindRow(row);
  });
  $('#manual-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const items = [...box.querySelectorAll('.manual-item')].map((row) => ({
      productId: Number(row.querySelector('[name=productId]').value),
      qty: Number(row.querySelector('[name=qty]').value) || 1,
      addons: [...row.querySelectorAll('[data-addon-qty]')]
        .map((input) => ({ addonId: Number(input.dataset.addonQty), qty: Number(input.value) || 0 }))
        .filter((a) => a.qty > 0),
    }));
    try {
      await api(owner('/orders/manual'), {
        method: 'POST',
        body: JSON.stringify({
          customerName: fd.get('customerName'), customerWhatsapp: fd.get('customerWhatsapp'),
          channel: fd.get('channel'), fulfillment: fd.get('fulfillment'), address: fd.get('address'),
          paymentMethod: fd.get('paymentMethod'), includeServiceFee: fd.get('includeServiceFee') === 'on',
          note: fd.get('note'), items,
        }),
      });
      showTab('orders');
    } catch (err) { $('#manual-error').textContent = err.message; }
  });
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

const TAB_PAYMENT_LABEL = { pix: 'Pix', dinheiro: 'Dinheiro', cartao: 'Cartão' };
async function renderSalon(box) {
  const [salon, menu] = await Promise.all([api(owner('/salon')), api(owner('/categories'))]);
  const products = menu.categories.flatMap((c) => c.products).filter((p) => p.available);
  const productOptions = products.map((p) => `<option value="${p.id}">${esc(p.name)} — ${money(p.priceCents)}</option>`).join('');
  const tableOptions = (selected) => `<option value="">Balcão (sem mesa)</option>` + salon.tables.map((t) =>
    `<option value="${t.id}" ${Number(selected) === t.id ? 'selected' : ''}>${esc(t.name)}${t.occupied ? ' (ocupada)' : ''}</option>`).join('');
  box.innerHTML = `
    <div class="row spread"><h2>Salão — mesas e comandas</h2>
      <div class="row"><button class="btn primary" id="tab-balcao" type="button">Nova comanda de balcão</button>
      <button class="btn" id="refresh-salon" type="button">Atualizar</button></div></div>
    ${salon.tables.length ? `<div class="grid">${salon.tables.map((t) => `
      <div class="stat table-card ${t.occupied ? 'occupied' : ''}">
        <div class="row spread"><span class="big-name">${esc(t.name)}</span>
        <span class="pill ${t.occupied ? '' : 'ok'}">${t.occupied ? 'Ocupada' : 'Livre'}</span></div>
        <p class="muted small">${t.seats ? `${t.seats} lugares · ` : ''}${t.occupied
          ? `${t.openTabs} comanda(s) · ${money(t.openTotalCents)} em aberto<br>no local há <strong data-since="${t.openedAt}">${elapsedLabel(t.openedAt)}</strong> · ${t.hasOrdered
              ? `último pedido há <strong data-since="${t.lastOrderAt}">${elapsedLabel(t.lastOrderAt)}</strong>`
              : '<strong>sem pedido ainda</strong>'}`
          : 'Nenhuma comanda aberta'}</p>
        ${t.occupied && !t.hasOrdered ? `<p><span class="pill low hidden" data-alert-after="15" data-alert-since="${t.openedAt}">⚠ sem pedido há mais de 15 min</span></p>` : ''}
        ${t.occupied ? `<p><span class="pill low hidden" data-alert-after="120" data-alert-since="${t.openedAt}">⚠ comanda aberta há mais de 2h</span></p>` : ''}
        <div class="row"><button class="btn primary" data-open-tab="${t.id}" type="button">Nova comanda</button>
        ${t.occupied ? '' : `<button class="btn danger" data-del-table="${t.id}" type="button">Excluir mesa</button>`}</div>
      </div>`).join('')}</div>`
    : `<div class="card"><p>Esta loja ainda não tem mesas cadastradas.</p>
       <button class="btn primary" id="setup-tables" type="button">Criar mesas 1 a 8</button></div>`}
    <form id="table-form" class="card" style="margin-top:12px"><h3>Nova mesa</h3>
      <div class="row"><label>Nome/número <input name="name" required maxlength="40" placeholder="Ex.: Mesa 9 ou Varanda 1"></label>
      <label>Lugares <input name="seats" type="number" min="0" max="50" value="4" style="width:80px"></label>
      <button class="btn" type="submit">Adicionar mesa</button></div></form>
    <h3 style="margin-top:22px">Comandas abertas (${salon.openTabs.length})</h3>
    ${salon.openTabs.length ? salon.openTabs.map((t) => `
    <article class="order tab-card">
      <div class="row spread"><strong>Comanda #${t.id} · ${esc(t.tableName || 'Balcão')}${t.customerName ? ` · ${esc(t.customerName)}` : ''}</strong>
      <span class="pill">no local há <span data-since="${t.openedAt}">${elapsedLabel(t.openedAt)}</span></span></div>
      <p class="muted small">${t.hasOrdered
        ? `${t.itemsCount} item(ns) · último pedido há <strong data-since="${t.lastItemAt}">${elapsedLabel(t.lastItemAt)}</strong>`
        : '<strong>sem pedido ainda</strong>'}
        ${!t.hasOrdered ? `<span class="pill low hidden" data-alert-after="15" data-alert-since="${t.openedAt}">⚠ sem pedido há mais de 15 min</span>` : ''}
        <span class="pill low hidden" data-alert-after="120" data-alert-since="${t.openedAt}">⚠ comanda aberta há mais de 2h</span></p>
      ${t.items.length ? `<ul>${t.items.map((i) => `<li>${i.qty}x ${esc(i.productName)}${i.addons.length ? ` (${i.addons.map((a) => `${a.qty}x ${esc(a.name)}`).join(', ')})` : ''}${i.note ? ` — ${esc(i.note)}` : ''} — ${money(i.lineTotalCents)}
        <button class="btn danger" data-remove-item="${t.id}:${i.id}" type="button">Remover</button></li>`).join('')}</ul>`
        : '<p class="muted">Nenhum item ainda.</p>'}
      <p><strong>Total: ${money(t.totalCents)}</strong></p>
      <form class="tab-add" data-add-item="${t.id}">
        <label>Produto <select name="productId" required>${productOptions}</select></label>
        <label>Qtd <input name="qty" type="number" min="1" max="50" value="1" style="width:70px"></label>
        <label>Observação <input name="note" maxlength="200" placeholder="Ex.: sem cebola"></label>
        <span data-addons></span>
        <button class="btn primary" type="submit">Adicionar item</button>
      </form>
      <div class="row">
        <label>Transferir para <select data-transfer="${t.id}">${tableOptions(t.tableId)}</select></label>
        <button class="btn" data-do-transfer="${t.id}" type="button">Transferir</button>
        <label>Pagamento <select data-payment="${t.id}">
          <option value="pix">Pix</option><option value="dinheiro">Dinheiro</option><option value="cartao">Cartão</option></select></label>
        <button class="btn primary" data-close-tab="${t.id}" data-total="${t.totalCents}" type="button">Fechar comanda</button>
        <button class="btn danger" data-cancel-tab="${t.id}" type="button">Cancelar comanda</button>
      </div>
    </article>`).join('') : '<div class="card">Nenhuma comanda aberta. Abra uma comanda numa mesa ou no balcão.</div>'}
    <h3 style="margin-top:22px">Histórico de hoje</h3>
    ${salon.historyToday.length ? `<div class="card"><table><tr><th>Comanda</th><th>Mesa</th><th>Cliente</th><th>Situação</th><th>Pagamento</th><th>Total</th></tr>
      ${salon.historyToday.map((t) => `<tr><td>#${t.id}</td><td>${esc(t.tableName || 'Balcão')}</td><td>${esc(t.customerName || '—')}</td>
      <td>${t.status === 'fechada' ? 'Fechada' : 'Cancelada'}</td><td>${TAB_PAYMENT_LABEL[t.paymentMethod] || '—'}</td><td>${money(t.totalCents)}</td></tr>`).join('')}</table></div>`
      : '<div class="card">Nenhuma comanda encerrada hoje.</div>'}`;
  startTick();
  const rerender = () => showTab('salon');
  const guard = (fn) => async (e) => { try { await fn(e); } catch (err) { alert(err.message); } };
  $('#refresh-salon').addEventListener('click', rerender);
  const setupBtn = $('#setup-tables');
  if (setupBtn) setupBtn.addEventListener('click', guard(async () => {
    await api(owner('/tables/setup'), { method: 'POST', body: JSON.stringify({ count: 8 }) }); rerender();
  }));
  const openTab = async (tableId) => {
    const customerName = prompt('Nome do cliente (opcional):', '') || '';
    await api(owner('/tabs'), { method: 'POST', body: JSON.stringify({ tableId, customerName }) });
    rerender();
  };
  $('#tab-balcao').addEventListener('click', guard(() => openTab(null)));
  box.querySelectorAll('[data-open-tab]').forEach((b) => b.addEventListener('click', guard(() => openTab(Number(b.dataset.openTab)))));
  box.querySelectorAll('[data-del-table]').forEach((b) => b.addEventListener('click', guard(async () => {
    if (!confirm('Excluir esta mesa?')) return;
    await api(owner(`/tables/${b.dataset.delTable}`), { method: 'DELETE' }); rerender();
  })));
  $('#table-form').addEventListener('submit', guard(async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await api(owner('/tables'), { method: 'POST', body: JSON.stringify({ name: fd.get('name'), seats: Number(fd.get('seats')) || 0 }) });
    rerender();
  }));
  const fillAddons = (form) => {
    const product = products.find((p) => p.id === Number(form.querySelector('[name=productId]').value));
    const holder = form.querySelector('[data-addons]');
    holder.innerHTML = product && product.addons.length
      ? product.addons.map((a) => `<span class="addon-qty">${esc(a.name)} (${money(a.priceCents)}) <input type="number" min="0" max="${a.maxQty}" value="0" data-addon-qty="${a.id}"></span>`).join('')
      : '';
  };
  box.querySelectorAll('[data-add-item]').forEach((form) => {
    fillAddons(form);
    form.querySelector('[name=productId]').addEventListener('change', () => fillAddons(form));
    form.addEventListener('submit', guard(async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const addons = [...form.querySelectorAll('[data-addon-qty]')]
        .map((input) => ({ addonId: Number(input.dataset.addonQty), qty: Number(input.value) || 0 }))
        .filter((a) => a.qty > 0);
      await api(owner(`/tabs/${form.dataset.addItem}/items`), {
        method: 'POST',
        body: JSON.stringify({ productId: Number(fd.get('productId')), qty: Number(fd.get('qty')) || 1, note: fd.get('note'), addons }),
      });
      rerender();
    }));
  });
  box.querySelectorAll('[data-remove-item]').forEach((b) => b.addEventListener('click', guard(async () => {
    const [tabId, itemId] = b.dataset.removeItem.split(':');
    await api(owner(`/tabs/${tabId}/items/${itemId}`), { method: 'DELETE' }); rerender();
  })));
  box.querySelectorAll('[data-do-transfer]').forEach((b) => b.addEventListener('click', guard(async () => {
    const select = box.querySelector(`[data-transfer="${b.dataset.doTransfer}"]`);
    await api(owner(`/tabs/${b.dataset.doTransfer}/transfer`), {
      method: 'POST', body: JSON.stringify({ tableId: select.value === '' ? null : Number(select.value) }),
    });
    rerender();
  })));
  box.querySelectorAll('[data-close-tab]').forEach((b) => b.addEventListener('click', guard(async () => {
    const paymentMethod = box.querySelector(`[data-payment="${b.dataset.closeTab}"]`).value;
    if (!confirm(`Fechar a comanda em ${money(Number(b.dataset.total))} no ${TAB_PAYMENT_LABEL[paymentMethod]}?`)) return;
    await api(owner(`/tabs/${b.dataset.closeTab}/close`), { method: 'POST', body: JSON.stringify({ paymentMethod }) });
    rerender();
  })));
  box.querySelectorAll('[data-cancel-tab]').forEach((b) => b.addEventListener('click', guard(async () => {
    if (!confirm('Cancelar esta comanda? Ela não entra no financeiro.')) return;
    await api(owner(`/tabs/${b.dataset.cancelTab}/cancel`), { method: 'POST', body: '{}' });
    rerender();
  })));
}

let finMonth = '';
let finCompare = '';
let finEditingId = null;
const finChat = []; // histórico do "Pergunte ao financeiro" na sessão
const FIN_SUGGESTIONS = [
  'Gastei a mais neste mês do que no mês passado?',
  'Qual foi meu maior gasto neste mês?',
  'Quanto faturei neste mês?',
  'Qual foi o lucro deste mês?',
  'Qual é o ticket médio?',
  'Quantos pedidos tive neste mês?',
  'Quanto paguei de taxas de serviço?',
  'Qual o produto mais vendido?',
  'Resumo do mês',
  'O que está com estoque baixo?',
];
function monthLabelClient(month) {
  const [y, m] = String(month).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
async function renderFinance(box) {
  if (!finMonth) { const d = new Date(); finMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
  const query = `?month=${finMonth}${finCompare ? `&compare=${finCompare}` : ''}`;
  const [f, entriesData] = await Promise.all([
    api(owner(`/finance${query}`)),
    api(owner(`/finance/entries?month=${finMonth}`)),
  ]);
  finCompare = f.compareMonth;
  const sum = f.summary;
  const prev = f.previous;
  const comp = f.comparison;
  const entries = entriesData.entries;
  const maxCat = Math.max(1, ...sum.expensesByCategory.map((c) => c.totalCents));
  const deltaText = (cents, pct) => `${cents > 0 ? '+' : cents < 0 ? '−' : ''}${money(Math.abs(cents))}${pct === null || pct === undefined ? '' : ` (${pct > 0 ? '+' : ''}${String(pct).replace('.', ',')}%)`}`;
  const editing = entries.find((e) => e.id === finEditingId) || null;
  box.innerHTML = `<div class="row spread"><h2>Financeiro</h2>
      <div class="row">
        <label>Mês <input type="month" id="fin-month" value="${finMonth}"></label>
        <label>Comparar com <input type="month" id="fin-compare" value="${finCompare}"></label>
      </div></div>
    <p class="muted small">Hoje: ${money(f.todayCents)} em ${f.todayOrders} venda(s) · últimos 7 dias: ${money(f.weekCents)} · salão hoje: ${money(f.salonTodayCents)} em ${f.salonTodayCount} comanda(s).</p>
    <div class="grid">
      <div class="stat">Faturamento (${monthLabelClient(finMonth)})<strong>${money(sum.revenueCents)}</strong><span class="muted small">pedidos ${money(sum.ordersRevenueCents)} · comandas ${money(sum.tabsRevenueCents)} · receitas manuais ${money(sum.manualIncomeCents)}</span></div>
      <div class="stat">Despesas<strong>${money(sum.expensesCents)}</strong><span class="muted small">${entries.filter((e) => e.kind === 'despesa').length} lançamento(s) no mês</span></div>
      <div class="stat">Resultado<strong>${money(sum.resultCents)}</strong><span class="muted small">faturamento − despesas</span></div>
      <div class="stat">Ticket médio<strong>${money(sum.avgTicketCents)}</strong><span class="muted small">${sum.salesCount} venda(s)</span></div>
      <div class="stat">Pedidos<strong>${sum.ordersCount}</strong><span class="muted small">+ ${sum.tabsCount} comanda(s) fechada(s)</span></div>
      <div class="stat">Taxas de serviço<strong>${money(sum.serviceFeesCents)}</strong><span class="muted small">R$ 0,99 por pedido, já dentro do faturamento · entrega ${money(sum.deliveryFeesCents)}</span></div>
    </div>

    <div class="card" style="margin-top:14px"><h3>Pergunte ao financeiro</h3>
      <p class="muted small">Análise automática dos dados da sua loja — responde com os números reais do seu financeiro.</p>
      <div class="row">${FIN_SUGGESTIONS.map((q) => `<button class="btn" data-ask="${esc(q)}" type="button">${esc(q)}</button>`).join('')}</div>
      <div id="fin-chat" class="chat">${finChat.map((m) => `<p class="${m.who}"><strong>${m.who === 'me' ? 'Você' : 'Financeiro'}:</strong> ${esc(m.text)}</p>`).join('')}</div>
      <form id="fin-ask-form" class="row" style="margin-top:10px">
        <input name="question" placeholder="Ex.: gastei a mais neste mês do que em novembro?" style="flex:1" required maxlength="300">
        <button class="btn primary" type="submit">Perguntar</button>
      </form>
    </div>

    <div class="card" style="margin-top:14px"><h3>Despesas por categoria — ${monthLabelClient(finMonth)}</h3>
      ${sum.expensesByCategory.length ? sum.expensesByCategory.map((c) => `
        <div class="catbar"><span>${esc(c.category)} <span class="muted small">(${c.count})</span></span>
        <span class="catbar-track"><span class="catbar-fill" style="width:${Math.round((c.totalCents / maxCat) * 100)}%"></span></span>
        <strong>${money(c.totalCents)}</strong></div>`).join('')
        : '<p class="muted">Nenhuma despesa lançada neste mês.</p>'}
      <h3 style="margin-top:20px">Comparativo com ${monthLabelClient(finCompare)}</h3>
      <table><tr><th></th><th>${monthLabelClient(finMonth)}</th><th>${monthLabelClient(finCompare)}</th><th>Diferença</th></tr>
        <tr><td>Faturamento</td><td>${money(sum.revenueCents)}</td><td>${money(prev.revenueCents)}</td><td>${deltaText(comp.revenueDeltaCents, comp.revenueDeltaPct)}</td></tr>
        <tr><td>Despesas</td><td>${money(sum.expensesCents)}</td><td>${money(prev.expensesCents)}</td><td>${deltaText(comp.expensesDeltaCents, comp.expensesDeltaPct)}</td></tr>
        <tr><td>Resultado</td><td>${money(sum.resultCents)}</td><td>${money(prev.resultCents)}</td><td>${deltaText(comp.resultDeltaCents, comp.resultDeltaPct)}</td></tr>
      </table>
      ${comp.categories.length ? `<table style="margin-top:10px"><tr><th>Categoria</th><th>Este mês</th><th>Mês comparado</th><th>Diferença</th></tr>
        ${comp.categories.map((c) => `<tr><td>${esc(c.category)}</td><td>${money(c.currentCents)}</td><td>${money(c.previousCents)}</td><td>${deltaText(c.deltaCents, null)}</td></tr>`).join('')}</table>` : ''}
      <h3 style="margin-top:20px">Produtos mais vendidos no mês</h3>
      ${sum.topProducts.length ? `<table><tr><th>Produto</th><th>Qtd</th><th>Total</th></tr>${sum.topProducts.map((p) => `<tr><td>${esc(p.name)}</td><td>${p.qty}</td><td>${money(p.totalCents)}</td></tr>`).join('')}</table>` : '<p class="muted">Sem vendas no mês.</p>'}
    </div>

    <form id="entry-form" class="card" style="margin-top:14px">
      <h3>${editing ? 'Editar lançamento' : 'Novo lançamento'}</h3>
      <div class="row">
        <label>Tipo <select name="kind">
          <option value="despesa" ${editing?.kind === 'despesa' ? 'selected' : ''}>Despesa</option>
          <option value="receita" ${editing?.kind === 'receita' ? 'selected' : ''}>Receita</option></select></label>
        <label>Categoria <select name="category">${FIN_CATEGORIES.map((c) => `<option ${editing?.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
        <label>Valor (R$) <input name="amount" type="number" step="0.01" min="0.01" required value="${editing ? reaisOf(editing.amountCents) : ''}"></label>
        <label>Data <input name="entryDate" type="date" required value="${editing ? editing.entryDate : new Date().toLocaleDateString('en-CA')}"></label>
      </div>
      <label class="field">Descrição <input name="description" maxlength="200" placeholder="Ex.: mercado da semana" value="${editing ? esc(editing.description) : ''}"></label>
      <div class="row"><button class="btn primary" type="submit">${editing ? 'Salvar lançamento' : 'Adicionar lançamento'}</button>
      ${editing ? '<button class="btn" id="entry-cancel" type="button">Cancelar edição</button>' : ''}</div>
      <p class="error" id="entry-error"></p>
    </form>

    <div class="card" style="margin-top:14px"><h3>Lançamentos de ${monthLabelClient(finMonth)}</h3>
      ${entries.length ? `<table><tr><th>Data</th><th>Tipo</th><th>Categoria</th><th>Descrição</th><th>Valor</th><th></th></tr>
        ${entries.map((e) => `<tr><td>${e.entryDate.split('-').reverse().join('/')}</td>
          <td><span class="pill ${e.kind === 'receita' ? 'ok' : 'low'}">${e.kind}</span></td>
          <td>${esc(e.category)}</td><td>${esc(e.description)}${e.source === 'lista_mercado' ? ' <span class="muted small">(lista de mercado)</span>' : ''}</td>
          <td>${money(e.amountCents)}</td>
          <td><button class="btn" data-edit-entry="${e.id}" type="button">Editar</button>
          <button class="btn danger" data-del-entry="${e.id}" type="button">Excluir</button></td></tr>`).join('')}</table>`
        : '<p class="muted">Nenhum lançamento neste mês.</p>'}
    </div>`;
  $('#fin-month').addEventListener('change', (e) => { finMonth = e.target.value; finCompare = ''; finEditingId = null; showTab('finance'); });
  $('#fin-compare').addEventListener('change', (e) => { finCompare = e.target.value; showTab('finance'); });
  const ask = async (question) => {
    finChat.push({ who: 'me', text: question });
    try {
      const r = await api(owner('/finance/ask'), { method: 'POST', body: JSON.stringify({ question }) });
      finChat.push({ who: 'ai', text: r.answer });
    } catch (err) {
      finChat.push({ who: 'ai', text: err.message });
    }
    const chat = $('#fin-chat');
    if (chat) {
      chat.innerHTML = finChat.map((m) => `<p class="${m.who}"><strong>${m.who === 'me' ? 'Você' : 'Financeiro'}:</strong> ${esc(m.text)}</p>`).join('');
      chat.scrollTop = chat.scrollHeight;
    }
  };
  box.querySelectorAll('[data-ask]').forEach((b) => b.addEventListener('click', () => ask(b.dataset.ask)));
  $('#fin-ask-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = e.target.querySelector('[name=question]');
    const question = input.value.trim();
    if (!question) return;
    input.value = '';
    ask(question);
  });
  $('#entry-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = {
      kind: fd.get('kind'), category: fd.get('category'), description: fd.get('description'),
      amountCents: centsOf(fd.get('amount')), entryDate: fd.get('entryDate'),
    };
    try {
      if (finEditingId) await api(owner(`/finance/entries/${finEditingId}`), { method: 'PUT', body: JSON.stringify(payload) });
      else await api(owner('/finance/entries'), { method: 'POST', body: JSON.stringify(payload) });
      finEditingId = null;
      showTab('finance');
    } catch (err) { $('#entry-error').textContent = err.message; }
  });
  const cancelBtn = $('#entry-cancel');
  if (cancelBtn) cancelBtn.addEventListener('click', () => { finEditingId = null; showTab('finance'); });
  box.querySelectorAll('[data-edit-entry]').forEach((b) => b.addEventListener('click', () => {
    finEditingId = Number(b.dataset.editEntry);
    showTab('finance');
  }));
  box.querySelectorAll('[data-del-entry]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Excluir este lançamento?')) return;
    await api(owner(`/finance/entries/${b.dataset.delEntry}`), { method: 'DELETE' });
    if (finEditingId === Number(b.dataset.delEntry)) finEditingId = null;
    showTab('finance');
  }));
}

async function renderMenu(box) {
  const { categories } = await api(owner('/products'));
  box.innerHTML = `<h2>Produtos</h2>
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
    <table><tr><th>Produto</th><th>Preço</th><th>Adicionais</th><th></th></tr>${c.products.map((p) => `<tr><td>${p.image ? `<img src="${esc(photoSrc(p.image))}" alt="" style="width:56px;height:42px;object-fit:cover;border-radius:8px;vertical-align:middle;margin-right:8px">` : ''}<strong>${esc(p.name)}</strong><br><span class="muted small">${esc(p.description || '')}</span><br><span class="pill ${p.available ? 'ok' : 'low'}">${p.available ? 'Disponível' : 'Indisponível'}</span>
      <br><label class="small">Trocar foto <input type="file" accept="image/jpeg,image/png,image/webp" data-photo="${p.id}" style="max-width:190px"></label>
      <details><summary>Editar produto</summary>
        <form data-edit-product="${p.id}">
          <label class="field">Nome <input name="name" value="${esc(p.name)}" required></label>
          <label class="field">Descrição <input name="description" value="${esc(p.description || '')}"></label>
          <label class="field">Categoria <select name="categoryId">${categories.map((cc) => `<option value="${cc.id}" ${cc.id === c.id ? 'selected' : ''}>${esc(cc.name)}</option>`).join('')}</select></label>
          <label class="field">Tipo visual <select name="modelKind">${['burger', 'pizza', 'fries', 'drink', 'dessert', 'bowl', 'plate'].map((k) => `<option ${p.modelKind === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
          <label class="field">Adicionais (um por linha: nome; preço em R$; quantidade máxima)
            <textarea name="addons">${esc(p.addons.map((a) => `${a.name}; ${reaisOf(a.priceCents).replace('.', ',')}; ${a.maxQty}`).join('\n'))}</textarea></label>
          <label class="check"><input type="checkbox" name="available" ${p.available ? 'checked' : ''}> Disponível no cardápio</label>
          <button class="btn primary" type="submit">Salvar produto</button>
        </form>
      </details></td>
      <td><input type="number" step="0.01" min="0" value="${(p.priceCents / 100).toFixed(2)}" data-price="${p.id}" style="width:110px"></td>
      <td class="small">${p.addons.map((a) => `${esc(a.name)} ${money(a.priceCents)} (até ${a.maxQty})`).join('<br>') || '—'}</td>
      <td><button class="btn" data-save-price="${p.id}" type="button">Salvar preço</button> <button class="btn danger" data-del-product="${p.id}" type="button">Excluir</button></td></tr>`).join('')}</table></div>`).join('')}`;
  $('#cat-form').addEventListener('submit', async (e) => { e.preventDefault(); await api(owner('/categories'), { method: 'POST', body: JSON.stringify({ name: new FormData(e.target).get('name') }) }); showTab('products'); });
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
      showTab('products');
    } catch (err) { $('#product-error').textContent = err.message; }
  });
  box.querySelectorAll('[data-save-price]').forEach((b) => b.addEventListener('click', async () => {
    const input = box.querySelector(`[data-price="${b.dataset.savePrice}"]`);
    const product = categories.flatMap((c) => c.products).find((p) => p.id === Number(b.dataset.savePrice));
    await api(owner(`/products/${product.id}`), { method: 'PUT', body: JSON.stringify({ ...product, priceCents: Math.round(parseFloat(input.value) * 100) }) });
    showTab('products');
  }));
  box.querySelectorAll('[data-photo]').forEach((input) => input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    const product = categories.flatMap((c) => c.products).find((p) => p.id === Number(input.dataset.photo));
    try {
      const image = await uploadPhoto(file);
      await api(owner(`/products/${product.id}`), { method: 'PUT', body: JSON.stringify({ ...product, image, addons: product.addons.map((a) => ({ name: a.name, priceCents: a.priceCents, maxQty: a.maxQty })) }) });
      showTab('products');
    } catch (err) { alert(err.message); }
  }));
  box.querySelectorAll('[data-edit-product]').forEach((form) => form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const product = categories.flatMap((c) => c.products).find((x) => x.id === Number(form.dataset.editProduct));
    const fd = new FormData(form);
    const addons = String(fd.get('addons') || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const [name, price, max] = l.split(';').map((x) => x.trim());
      return { name, priceCents: centsOf(price), maxQty: Number(max) || 1 };
    });
    try {
      await api(owner(`/products/${product.id}`), {
        method: 'PUT',
        body: JSON.stringify({
          categoryId: Number(fd.get('categoryId')), name: fd.get('name'), description: fd.get('description'),
          priceCents: product.priceCents, image: product.image, modelKind: fd.get('modelKind'),
          available: fd.get('available') === 'on', addons,
        }),
      });
      showTab('products');
    } catch (err) { alert(err.message); }
  }));
  box.querySelectorAll('[data-del-product]').forEach((b) => b.addEventListener('click', async () => { if (confirm('Excluir este produto?')) { await api(owner(`/products/${b.dataset.delProduct}`), { method: 'DELETE' }); showTab('products'); } }));
  box.querySelectorAll('[data-del-cat]').forEach((b) => b.addEventListener('click', async () => { if (confirm('Excluir a categoria e os produtos dela?')) { await api(owner(`/categories/${b.dataset.delCat}`), { method: 'DELETE' }); showTab('products'); } }));
  box.querySelectorAll('[data-rename-cat]').forEach((b) => b.addEventListener('click', async () => {
    const name = prompt('Novo nome da categoria:');
    if (name) { await api(owner(`/categories/${b.dataset.renameCat}`), { method: 'PUT', body: JSON.stringify({ name }) }); showTab('products'); }
  }));
}

async function renderInventory(box) {
  const { items } = await api(owner('/inventory'));
  const lowCount = items.filter((i) => i.low).length;
  box.innerHTML = `<h2>Estoque</h2>
  ${lowCount ? `<p><span class="pill low">⚠ ${lowCount} item(ns) com estoque baixo</span></p>` : ''}
  <form id="inv-form" class="card"><div class="row">
    <input name="name" placeholder="Item" required style="flex:2">
    <input name="qty" type="number" step="0.01" placeholder="Qtd" required>
    <input name="unit" placeholder="un" value="un">
    <input name="minQty" type="number" step="0.01" placeholder="Mínimo">
    <input name="cost" type="number" step="0.01" min="0" placeholder="Custo unit. (R$)">
    <button class="btn primary" type="submit">Adicionar</button></div></form>
  <div class="card" style="margin-top:12px"><div class="row spread"><h3>Itens</h3><button class="btn" id="send-low" type="button">Enviar itens baixos para a lista de mercado</button></div>
  <table><tr><th>Item</th><th>Quantidade</th><th>Mínimo</th><th>Custo unitário</th><th>Valor em estoque</th><th>Situação</th><th></th></tr>${items.map((i) => `<tr><td>${esc(i.name)}</td><td>${i.qty} ${esc(i.unit)}</td><td>${i.minQty}</td>
    <td><input type="number" step="0.01" min="0" value="${reaisOf(i.costCents)}" data-cost="${i.id}" style="width:100px"> <button class="btn" data-save-cost="${i.id}" type="button">Salvar</button></td>
    <td>${money(Math.round(i.qty * i.costCents))}</td>
    <td><span class="pill ${i.low ? 'low' : 'ok'}">${i.low ? '⚠ Baixo' : 'Ok'}</span></td>
    <td><button class="btn" data-adj="${i.id}" data-delta="1" type="button">+1</button> <button class="btn" data-adj="${i.id}" data-delta="-1" type="button">−1</button> <button class="btn danger" data-del-inv="${i.id}" type="button">Excluir</button></td></tr>`).join('')}</table></div>`;
  $('#inv-form').addEventListener('submit', async (e) => { e.preventDefault(); const fd = new FormData(e.target); await api(owner('/inventory'), { method: 'POST', body: JSON.stringify({ name: fd.get('name'), qty: Number(fd.get('qty')), unit: fd.get('unit'), minQty: Number(fd.get('minQty')) || 0, costCents: centsOf(fd.get('cost')) }) }); showTab('inventory'); });
  $('#send-low').addEventListener('click', async () => { const r = await api(owner('/shopping/from-low-stock'), { method: 'POST', body: '{}' }); alert(`${r.added} item(ns) enviado(s) para a lista de mercado.`); });
  box.querySelectorAll('[data-save-cost]').forEach((b) => b.addEventListener('click', async () => {
    const item = items.find((i) => i.id === Number(b.dataset.saveCost));
    const input = box.querySelector(`[data-cost="${item.id}"]`);
    await api(owner(`/inventory/${item.id}`), { method: 'PUT', body: JSON.stringify({ name: item.name, qty: item.qty, unit: item.unit, minQty: item.minQty, costCents: centsOf(input.value) }) });
    showTab('inventory');
  }));
  box.querySelectorAll('[data-adj]').forEach((b) => b.addEventListener('click', async () => { await api(owner(`/inventory/${b.dataset.adj}/adjust`), { method: 'POST', body: JSON.stringify({ delta: Number(b.dataset.delta) }) }); showTab('inventory'); }));
  box.querySelectorAll('[data-del-inv]').forEach((b) => b.addEventListener('click', async () => { await api(owner(`/inventory/${b.dataset.delInv}`), { method: 'DELETE' }); showTab('inventory'); }));
}

async function renderShopping(box) {
  const { items } = await api(owner('/shopping'));
  const estimatedPending = items.filter((i) => !i.bought).reduce((s, i) => s + i.estimatedPriceCents, 0);
  const paidTotal = items.filter((i) => i.bought).reduce((s, i) => s + i.paidPriceCents, 0);
  box.innerHTML = `<h2>Lista de mercado</h2>
  <div class="grid" style="margin-bottom:12px">
    <div class="stat">Estimado (a comprar)<strong>${money(estimatedPending)}</strong><span class="muted small">${items.filter((i) => !i.bought).length} item(ns) pendente(s)</span></div>
    <div class="stat">Pago (comprado)<strong>${money(paidTotal)}</strong><span class="muted small">${items.filter((i) => i.bought).length} item(ns) comprado(s)</span></div>
  </div>
  <form id="shop-form" class="card"><div class="row">
    <input name="name" placeholder="Item" required style="flex:2">
    <input name="qty" type="number" step="0.01" value="1">
    <input name="unit" value="un">
    <input name="estimated" type="number" step="0.01" min="0" placeholder="Preço estimado (R$)">
    <button class="btn primary" type="submit">Adicionar</button></div></form>
  <div class="card" style="margin-top:12px"><table><tr><th>Item</th><th>Qtd</th><th>Estimado</th><th>Pago</th><th></th></tr>
  ${items.map((i) => `<tr>
    <td style="${i.bought ? 'text-decoration:line-through' : ''}">${esc(i.name)}${i.boughtAt ? `<br><span class="muted small">comprado em ${new Date(i.boughtAt).toLocaleDateString('pt-BR')}</span>` : ''}</td>
    <td>${i.qty} ${esc(i.unit)}</td>
    <td>${i.bought ? money(i.estimatedPriceCents) : `<input type="number" step="0.01" min="0" value="${reaisOf(i.estimatedPriceCents)}" data-estimated="${i.id}" style="width:100px"> <button class="btn" data-save-estimated="${i.id}" type="button">Salvar</button>`}</td>
    <td>${i.bought ? money(i.paidPriceCents) : '—'}</td>
    <td>${i.bought
      ? `<button class="btn" data-unbuy="${i.id}" type="button">Desmarcar</button>`
      : `<form data-buy="${i.id}" class="buy-form">
          <label>Pago (R$) <input name="paid" type="number" step="0.01" min="0" value="${reaisOf(i.estimatedPriceCents)}" style="width:100px"></label>
          <label class="check"><input type="checkbox" name="generateExpense" checked> Gerar despesa no financeiro</label>
          <label class="check"><input type="checkbox" name="addToStock" checked> Dar entrada no estoque</label>
          <button class="btn primary" type="submit">Comprado</button>
        </form>`}
      <button class="btn danger" data-del-shop="${i.id}" type="button">Excluir</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Lista vazia.</td></tr>'}</table></div>`;
  $('#shop-form').addEventListener('submit', async (e) => { e.preventDefault(); const fd = new FormData(e.target); await api(owner('/shopping'), { method: 'POST', body: JSON.stringify({ name: fd.get('name'), qty: Number(fd.get('qty')) || 1, unit: fd.get('unit'), estimatedPriceCents: centsOf(fd.get('estimated')) }) }); showTab('shopping'); });
  box.querySelectorAll('[data-save-estimated]').forEach((b) => b.addEventListener('click', async () => {
    const input = box.querySelector(`[data-estimated="${b.dataset.saveEstimated}"]`);
    await api(owner(`/shopping/${b.dataset.saveEstimated}`), { method: 'PUT', body: JSON.stringify({ estimatedPriceCents: centsOf(input.value) }) });
    showTab('shopping');
  }));
  box.querySelectorAll('[data-buy]').forEach((form) => form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const paidPriceCents = centsOf(fd.get('paid'));
    try {
      await api(owner(`/shopping/${form.dataset.buy}/buy`), {
        method: 'POST',
        body: JSON.stringify({
          paidPriceCents,
          // Com preço pago, despesa/estoque nascem ligados (desmarcáveis).
          generateExpense: paidPriceCents > 0 && fd.get('generateExpense') === 'on',
          addToStock: fd.get('addToStock') === 'on',
        }),
      });
      showTab('shopping');
    } catch (err) { alert(err.message); }
  }));
  box.querySelectorAll('[data-unbuy]').forEach((b) => b.addEventListener('click', async () => { await api(owner(`/shopping/${b.dataset.unbuy}`), { method: 'PUT', body: JSON.stringify({ bought: false }) }); showTab('shopping'); }));
  box.querySelectorAll('[data-del-shop]').forEach((b) => b.addEventListener('click', async () => { await api(owner(`/shopping/${b.dataset.delShop}`), { method: 'DELETE' }); showTab('shopping'); }));
}

async function renderStore(box) {
  const addr = config?.addresses || {};
  box.innerHTML = `<h2>Configurações</h2>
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
      store = r.store; $('#top-store').textContent = store.name; syncOpenToggle();
      alert('Dados salvos.');
    } catch (err) { $('#store-error').textContent = err.message; }
  });
}

/* --- Categorias e Adicionais (abas próprias, mesmos dados do cardápio) --- */
async function renderCategories(box) {
  const { categories } = await api(owner('/categories'));
  box.innerHTML = `<h2>Categorias</h2>
  <form id="cat-form" class="card"><h3>Nova categoria</h3><div class="row"><input name="name" placeholder="Nome da categoria" required style="flex:1"><button class="btn primary" type="submit">Criar categoria</button></div></form>
  <div class="card" style="margin-top:12px"><table><tr><th>Categoria</th><th>Produtos</th><th></th></tr>
  ${categories.map((c) => `<tr><td><strong>${esc(c.name)}</strong></td><td>${c.products.length}</td>
    <td><button class="btn" data-rename-cat="${c.id}" type="button">Renomear</button>
    <button class="btn danger" data-del-cat="${c.id}" type="button">Excluir categoria</button></td></tr>`).join('') || '<tr><td colspan="3" class="muted">Nenhuma categoria ainda.</td></tr>'}
  </table><p class="muted small">Excluir uma categoria exclui também os produtos dela. Para cadastrar produtos, use a aba Produtos.</p></div>`;
  $('#cat-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await api(owner('/categories'), { method: 'POST', body: JSON.stringify({ name: new FormData(e.target).get('name') }) });
    showTab('categories');
  });
  box.querySelectorAll('[data-del-cat]').forEach((b) => b.addEventListener('click', async () => {
    if (confirm('Excluir a categoria e os produtos dela?')) { await api(owner(`/categories/${b.dataset.delCat}`), { method: 'DELETE' }); showTab('categories'); }
  }));
  box.querySelectorAll('[data-rename-cat]').forEach((b) => b.addEventListener('click', async () => {
    const name = prompt('Novo nome da categoria:');
    if (name) { await api(owner(`/categories/${b.dataset.renameCat}`), { method: 'PUT', body: JSON.stringify({ name }) }); showTab('categories'); }
  }));
}

async function renderAddons(box) {
  const { categories } = await api(owner('/products'));
  const products = categories.flatMap((c) => c.products.map((p) => ({ ...p, categoryName: c.name })));
  box.innerHTML = `<h2>Adicionais</h2>
  <p class="muted">Adicionais de cada produto, com preço e quantidade máxima que o cliente pode escolher (ex.: até 3 ovos). Edite um por linha: nome; preço em R$; quantidade máxima.</p>
  ${products.length ? products.map((p) => `<form class="card" style="margin-top:12px" data-addons-form="${p.id}">
    <h3>${esc(p.name)} <span class="muted small">(${esc(p.categoryName)} · ${money(p.priceCents)})</span></h3>
    <p class="small">${p.addons.length ? p.addons.map((a) => `<span class="pill">${esc(a.name)} ${money(a.priceCents)} (até ${a.maxQty})</span>`).join(' ') : '<span class="muted">Sem adicionais.</span>'}</p>
    <label class="field">Adicionais (um por linha: nome; preço em R$; quantidade máxima)
      <textarea name="addons" placeholder="Ovo frito; 3,00; 3">${esc(p.addons.map((a) => `${a.name}; ${reaisOf(a.priceCents).replace('.', ',')}; ${a.maxQty}`).join('\n'))}</textarea></label>
    <button class="btn primary" type="submit">Salvar adicionais</button>
  </form>`).join('') : '<div class="card">Cadastre um produto na aba Produtos para adicionar adicionais.</div>'}`;
  box.querySelectorAll('[data-addons-form]').forEach((form) => form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const product = products.find((p) => p.id === Number(form.dataset.addonsForm));
    const addons = String(new FormData(form).get('addons') || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const [name, price, max] = l.split(';').map((x) => x.trim());
      return { name, priceCents: centsOf(price), maxQty: Number(max) || 1 };
    });
    try {
      await api(owner(`/products/${product.id}`), {
        method: 'PUT',
        body: JSON.stringify({
          categoryId: categories.find((c) => c.products.some((p) => p.id === product.id))?.id,
          name: product.name, description: product.description, priceCents: product.priceCents,
          image: product.image, modelKind: product.modelKind, available: product.available, addons,
        }),
      });
      showTab('addons');
    } catch (err) { alert(err.message); }
  }));
}

/* --- WhatsApp: pedido cai no WhatsApp da loja; IA é preferência guardada ---
   Honestidade: sem a API oficial do WhatsApp Business conectada, a IA NÃO
   responde ninguém. O toggle guarda a preferência da loja e passa a valer
   quando a conexão oficial existir. Sem API, o pedido vai pelo botão que
   abre o WhatsApp com tudo preenchido (wa.me). */
async function renderWhatsApp(box) {
  const [{ settings }] = await Promise.all([api('/api/owner/store/settings')]);
  const menuUrl = `${location.origin}/loja/${store.slug}`;
  box.innerHTML = `<h2>WhatsApp</h2>
  <div class="card">
    <h3>Pedidos no WhatsApp da loja</h3>
    <p class="muted">Número da loja: <strong>${esc(store.whatsapp || 'não informado')}</strong> (altere em Configurações).</p>
    <p class="muted small">Ao finalizar no cardápio, o pedido vai com o formulário completo para o WhatsApp da loja. Sem a API oficial, isso acontece pelo botão que abre o WhatsApp já preenchido; os botões automáticos de status dependem da API oficial do WhatsApp Business.</p>
    <p><a class="btn" href="https://wa.me/?text=${encodeURIComponent(`Veja nosso cardápio e peça aqui: ${menuUrl}`)}" target="_blank" rel="noopener">Compartilhar cardápio no WhatsApp</a></p>
  </div>
  <div class="card" style="margin-top:12px">
    <h3>IA do WhatsApp</h3>
    <p><span class="pill ${settings.whatsappAiConnected ? 'ok' : 'low'}">${settings.whatsappAiConnected ? 'Conectado' : 'Não conectado — depende da API oficial do WhatsApp Business'}</span></p>
    <p class="muted small">${esc(settings.whatsappAiMessage)} Enquanto não conectar, nada responde automaticamente pelo seu número — o toggle abaixo só guarda a sua preferência.</p>
    <label class="toggle-row"><input type="checkbox" id="whatsapp-ai-toggle" ${settings.whatsappAiEnabled ? 'checked' : ''}>
      <span>IA do WhatsApp ${settings.whatsappAiEnabled ? 'ligada' : 'desligada'} <span class="muted small">(preferência guardada; valerá quando a API oficial conectar)</span></span></label>
    <p class="error" id="whatsapp-error"></p>
  </div>`;
  $('#whatsapp-ai-toggle').addEventListener('change', async (e) => {
    try {
      const r = await api('/api/owner/store/settings', { method: 'PUT', body: JSON.stringify({ whatsappAiEnabled: e.target.checked }) });
      store = r.store;
      showTab('whatsapp');
    } catch (err) { $('#whatsapp-error').textContent = err.message; e.target.checked = !e.target.checked; }
  });
}

/* --- Personalização: tema, layout, logo e QR Code do cardápio --- */
const THEME_OPTIONS = [
  { id: 'atual', label: 'Atual', accent: '#ea580c', dark: '#9a3412' },
  { id: 'padrao-azul', label: 'Padrão azul', accent: '#2563eb', dark: '#1e40af' },
  { id: 'acai-roxo', label: 'Açaí roxo', accent: '#7c3aed', dark: '#5b21b6' },
  { id: 'hamburguer-laranja', label: 'Hambúrguer laranja', accent: '#f97316', dark: '#c2410c' },
  { id: 'hotdog-vermelho', label: 'Hot dog vermelho', accent: '#dc2626', dark: '#991b1b' },
];
let qrLibPromise = null;
function loadQrLib() {
  // Biblioteca de QR sob demanda via CDN (como o 3D preguiçoso do cliente).
  if (!qrLibPromise) {
    qrLibPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/qrcode@1.5.3/build/qrcode.min.js';
      s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }
  return qrLibPromise;
}
async function renderPersonalization(box) {
  const { settings } = await api('/api/owner/store/settings');
  const menuUrl = `${location.origin}/loja/${store.slug}`;
  let current = { ...settings };
  box.innerHTML = `<h2>Personalização</h2>
  <div class="card">
    <h3>Tema de cores do cardápio</h3>
    <p class="muted small">A cor escolhida aparece no cardápio do cliente da sua loja.</p>
    <div class="theme-grid">${THEME_OPTIONS.map((t) => `
      <button type="button" class="theme-card ${current.theme === t.id ? 'active' : ''}" data-theme="${t.id}">
        <span class="theme-swatch"><span style="background:${t.accent}"></span><span style="background:${t.dark}"></span></span>
        <strong>${t.label}</strong>
      </button>`).join('')}</div>
    <h3>Layout dos produtos</h3>
    <div class="row">
      <button type="button" class="btn ${current.productLayout === 'lista' ? 'primary' : ''}" data-layout="lista">Lista</button>
      <button type="button" class="btn ${current.productLayout === 'grade' ? 'primary' : ''}" data-layout="grade">Grade</button>
    </div>
    <h3 style="margin-top:20px">Logo da loja</h3>
    <div class="row">
      ${current.logoUrl ? `<img class="logo-preview" id="logo-preview" src="${esc(current.logoUrl)}" alt="Logo da loja">` : '<span class="muted" id="logo-preview">Sem logo ainda.</span>'}
      <label>Enviar logo <input type="file" id="logo-file" accept="image/jpeg,image/png,image/webp"></label>
      ${current.logoUrl ? '<button type="button" class="btn danger" id="logo-remove">Remover logo</button>' : ''}
    </div>
    <p class="error" id="personalization-error"></p>
    <p class="muted small" id="personalization-ok"></p>
  </div>
  <div class="card qr-box" style="margin-top:12px">
    <h3>QR Code do cardápio</h3>
    <p class="muted small">Imprima para a mesa/balcão ou compartilhe. Quem apontar a câmera cai no cardápio da sua loja.</p>
    <div id="qr-holder"><p class="muted">Gerando QR Code...</p></div>
    <p class="link-box" id="menu-link">${esc(menuUrl)}</p>
    <label class="check" style="justify-content:center"><input type="checkbox" id="qr-logo-center" ${current.logoUrl ? 'checked' : 'disabled'}> Logo no centro do QR Code</label>
    <div class="row" style="justify-content:center">
      <button type="button" class="btn primary" id="qr-download">Baixar PNG</button>
      <a class="btn" href="https://wa.me/?text=${encodeURIComponent(`Veja nosso cardápio e peça aqui: ${menuUrl}`)}" target="_blank" rel="noopener">Compartilhar no WhatsApp</a>
      <button type="button" class="btn" id="copy-menu-link">Copiar link</button>
      <a class="btn" href="${esc(menuUrl)}" target="_blank" rel="noopener">Ver cardápio público</a>
    </div>
  </div>`;

  const save = async (patch) => {
    const r = await api('/api/owner/store/settings', { method: 'PUT', body: JSON.stringify(patch) });
    current = { ...r.settings };
    store = r.store;
    $('#personalization-ok').textContent = 'Salvo. Já vale no cardápio do cliente.';
    return r;
  };
  const drawQr = async () => {
    const holder = $('#qr-holder');
    if (!holder) return;
    try {
      await loadQrLib();
      const theme = THEME_OPTIONS.find((t) => t.id === current.theme) || THEME_OPTIONS[0];
      const canvas = document.createElement('canvas');
      canvas.width = 640; canvas.height = 640;
      await window.QRCode.toCanvas(canvas, menuUrl, {
        width: 640, margin: 2, errorCorrectionLevel: 'H',
        color: { dark: theme.dark, light: '#ffffff' },
      });
      const withLogo = $('#qr-logo-center')?.checked && current.logoUrl;
      if (withLogo) {
        await new Promise((resolve) => {
          const img = new Image();
          img.onload = () => {
            const ctx = canvas.getContext('2d');
            const size = 140; const x = (640 - size) / 2; const y = (640 - size) / 2;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(x - 10, y - 10, size + 20, size + 20);
            ctx.drawImage(img, x, y, size, size);
            resolve();
          };
          img.onerror = resolve;
          img.src = current.logoUrl;
        });
      }
      holder.innerHTML = '';
      holder.appendChild(canvas);
    } catch {
      // Fallback sem biblioteca: mostra o link para compartilhar do mesmo jeito.
      holder.innerHTML = `<p class="muted">Não foi possível gerar o QR Code agora (biblioteca não carregou). Use o link do cardápio abaixo:</p><p class="link-box">${esc(menuUrl)}</p>`;
    }
  };
  box.querySelectorAll('[data-theme]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await save({ theme: b.dataset.theme });
      box.querySelectorAll('[data-theme]').forEach((x) => x.classList.toggle('active', x.dataset.theme === current.theme));
      drawQr();
    } catch (err) { $('#personalization-error').textContent = err.message; }
  }));
  box.querySelectorAll('[data-layout]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await save({ productLayout: b.dataset.layout });
      box.querySelectorAll('[data-layout]').forEach((x) => x.classList.toggle('primary', x.dataset.layout === current.productLayout));
    } catch (err) { $('#personalization-error').textContent = err.message; }
  }));
  $('#logo-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const image = await uploadPhoto(file); // "upload:<id>" da própria loja
      const logoUploadId = Number(String(image).replace('upload:', ''));
      await save({ logoUploadId });
      showTab('personalization');
    } catch (err) { $('#personalization-error').textContent = err.message; }
  });
  const removeBtn = $('#logo-remove');
  if (removeBtn) removeBtn.addEventListener('click', async () => {
    try { await save({ logoUploadId: null }); showTab('personalization'); }
    catch (err) { $('#personalization-error').textContent = err.message; }
  });
  $('#qr-logo-center').addEventListener('change', drawQr);
  $('#qr-download').addEventListener('click', () => {
    const canvas = $('#qr-holder canvas');
    if (!canvas) { alert('QR Code ainda não gerou. Use o link do cardápio.'); return; }
    canvas.toBlob((blob) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `qr-cardapio-${store.slug}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, 'image/png');
  });
  $('#copy-menu-link').addEventListener('click', async (e) => {
    try { await navigator.clipboard.writeText(menuUrl); e.target.textContent = 'Link copiado!'; }
    catch { prompt('Copie o link do cardápio:', menuUrl); }
    setTimeout(() => { e.target.textContent = 'Copiar link'; }, 2500);
  });
  drawQr();
}

/* --- Importar cardápio por foto ou texto ---
   OCR no navegador sob demanda (Tesseract.js via CDN, português), sem chave
   de IA externa e sem custo. Foto borrada pode ler errado: por isso a tela
   de conferência é editável e nada publica sem o dono confirmar; item sem
   preço fica marcado "confirmar" e bloqueia a publicação até preencher. */
let ocrLibPromise = null;
function loadOcrLib() {
  if (!ocrLibPromise) {
    ocrLibPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
      s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }
  return ocrLibPromise;
}
let importDraft = null;
async function renderImport(box) {
  box.innerHTML = `<h2>Importar Cardápio</h2>
  <div class="card">
    <h3>Importar cardápio por foto</h3>
    <p class="muted small">Envie foto(s) nítidas do cardápio impresso. A leitura acontece no seu navegador (OCR em português, sem custo). Depois você confere e corrige tudo antes de publicar — nada entra no cardápio sem a sua confirmação.</p>
    <label class="field">Foto(s) do cardápio<input type="file" id="import-photos" accept="image/*" multiple></label>
    <button type="button" class="btn primary" id="import-ocr">Ler foto(s)</button>
    <p class="muted small" id="import-status"></p>
    <h3 style="margin-top:20px">Ou cole o texto do cardápio</h3>
    <label class="field">Texto do cardápio
      <textarea id="import-text" class="paste-menu" placeholder="LANCHES&#10;Smash Clássico R$ 24,90&#10;+ Ovo frito (até 3) +R$ 3,00"></textarea></label>
    <button type="button" class="btn" id="import-parse-text">Ler texto colado</button>
    <p class="error" id="import-error"></p>
  </div>
  <div id="import-review" class="import-review"></div>`;

  const status = (msg) => { $('#import-status').textContent = msg; };
  const parseAndReview = (text) => {
    const parsed = window.MenuParser.parseMenuText(text);
    importDraft = parsed.categories;
    renderImportReview(box);
    if (!importDraft.length) {
      $('#import-error').textContent = 'Não consegui estruturar itens desse texto. Confira a foto/texto e tente de novo.';
    } else {
      $('#import-error').textContent = '';
      status(`Estruturei ${importDraft.length} categoria(s). Confira abaixo antes de publicar.`);
    }
  };
  $('#import-parse-text').addEventListener('click', () => parseAndReview($('#import-text').value));
  $('#import-ocr').addEventListener('click', async () => {
    const files = [...($('#import-photos').files || [])];
    if (!files.length) { $('#import-error').textContent = 'Escolha pelo menos uma foto do cardápio.'; return; }
    $('#import-error').textContent = '';
    try {
      status('Carregando o leitor de foto (OCR)...');
      await loadOcrLib();
      const texts = [];
      for (let i = 0; i < files.length; i++) {
        status(`Lendo foto ${i + 1} de ${files.length}...`);
        const result = await window.Tesseract.recognize(files[i], 'por', {
          logger: (m) => {
            if (m.status === 'recognizing text') status(`Lendo foto ${i + 1} de ${files.length}: ${Math.round((m.progress || 0) * 100)}%`);
          },
        });
        texts.push(result.data.text || '');
      }
      const text = texts.join('\n');
      $('#import-text').value = text;
      parseAndReview(text);
    } catch {
      status('');
      $('#import-error').textContent = 'Não consegui ler a foto agora (o leitor não carregou ou a foto está ilegível). Tente uma foto mais nítida ou cole o texto do cardápio.';
    }
  });
  if (importDraft && importDraft.length) renderImportReview(box);
}
function importDraftProblems() {
  const problems = [];
  if (!importDraft || !importDraft.length) return ['Nenhum item para publicar.'];
  importDraft.forEach((cat, ci) => {
    if (!String(cat.name || '').trim()) problems.push(`Categoria ${ci + 1} sem nome.`);
    cat.products.forEach((prod) => {
      if (!String(prod.name || '').trim()) problems.push('Produto sem nome.');
      if (prod.priceCents === null || prod.priceCents === undefined || !Number.isInteger(prod.priceCents) || prod.priceCents < 0) {
        problems.push(`"${prod.name || 'produto'}" está sem preço (confirmar).`);
      }
      (prod.addons || []).forEach((ad) => {
        if (!String(ad.name || '').trim()) problems.push('Adicional sem nome.');
        if (ad.priceCents === null || ad.priceCents === undefined || !Number.isInteger(ad.priceCents) || ad.priceCents < 0) {
          problems.push(`Adicional "${ad.name || ''}" está sem preço (confirmar).`);
        }
      });
    });
  });
  return problems;
}
function renderImportReview(box) {
  const holder = box.querySelector('#import-review');
  if (!holder || !importDraft) return;
  const problems = importDraftProblems();
  holder.innerHTML = `<div class="card" style="margin-top:12px">
    <h3>Confira antes de publicar</h3>
    <p class="muted small">Corrija nomes e preços. Item marcado <span class="confirm-badge">confirmar</span> está sem preço legível e bloqueia a publicação até você preencher. Nada é publicado sem você tocar em "Publicar no cardápio".</p>
    ${problems.length ? `<p class="error">${problems.map(esc).join('<br>')}</p>` : '<p class="muted small">Tudo conferido: pronto para publicar.</p>'}
  </div>
  ${importDraft.map((cat, ci) => `<div class="card cat-block">
    <div class="row spread">
      <label style="flex:1">Categoria <input data-cat-name="${ci}" value="${esc(cat.name)}"></label>
      <button type="button" class="btn danger" data-del-cat="${ci}">Excluir categoria</button>
    </div>
    ${cat.products.map((prod, pi) => `<div class="order" style="margin-top:10px">
      <div class="row">
        <label style="flex:2">Produto <input data-prod-name="${ci}:${pi}" value="${esc(prod.name)}"></label>
        <label>Preço (R$) <input data-prod-price="${ci}:${pi}" inputmode="decimal" placeholder="0,00"
          value="${prod.priceCents === null || prod.priceCents === undefined ? '' : reaisOf(prod.priceCents).replace('.', ',')}"></label>
        ${prod.priceCents === null || prod.priceCents === undefined ? '<span class="confirm-badge">confirmar</span>' : ''}
        <button type="button" class="btn danger" data-del-prod="${ci}:${pi}">Excluir</button>
      </div>
      <label class="field">Descrição <input data-prod-desc="${ci}:${pi}" value="${esc(prod.description || '')}"></label>
      <label class="field">Adicionais (um por linha: nome; preço em R$; quantidade máxima)
        <textarea data-prod-addons="${ci}:${pi}" placeholder="Ovo frito; 3,00; 3">${esc((prod.addons || []).map((a) => `${a.name}; ${a.priceCents === null || a.priceCents === undefined ? '' : reaisOf(a.priceCents).replace('.', ',')}; ${a.maxQty || 1}`).join('\n'))}</textarea></label>
    </div>`).join('')}
    <button type="button" class="btn" data-add-prod="${ci}">+ Adicionar produto</button>
  </div>`).join('')}
  <div class="card" style="margin-top:12px">
    <button type="button" class="btn" id="import-add-cat">+ Adicionar categoria</button>
    <button type="button" class="btn primary big" id="import-publish" style="margin-top:10px" ${problems.length ? 'disabled' : ''}>Publicar no cardápio</button>
    <p class="error" id="import-publish-error"></p>
    <p class="muted small" id="import-publish-ok"></p>
  </div>`;

  const syncFromInputs = () => {
    holder.querySelectorAll('[data-cat-name]').forEach((input) => { importDraft[Number(input.dataset.catName)].name = input.value; });
    holder.querySelectorAll('[data-prod-name]').forEach((input) => {
      const [ci, pi] = input.dataset.prodName.split(':').map(Number);
      importDraft[ci].products[pi].name = input.value;
    });
    holder.querySelectorAll('[data-prod-price]').forEach((input) => {
      const [ci, pi] = input.dataset.prodPrice.split(':').map(Number);
      const raw = input.value.trim();
      importDraft[ci].products[pi].priceCents = raw === '' ? null : centsOf(raw);
      importDraft[ci].products[pi].needsConfirm = importDraft[ci].products[pi].priceCents === null;
    });
    holder.querySelectorAll('[data-prod-desc]').forEach((input) => {
      const [ci, pi] = input.dataset.prodDesc.split(':').map(Number);
      importDraft[ci].products[pi].description = input.value;
    });
    holder.querySelectorAll('[data-prod-addons]').forEach((input) => {
      const [ci, pi] = input.dataset.prodAddons.split(':').map(Number);
      importDraft[ci].products[pi].addons = input.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
        const [name, price, max] = l.split(';').map((x) => x.trim());
        return { name: name || '', priceCents: !price ? null : centsOf(price), maxQty: Number(max) || 1 };
      });
    });
  };
  holder.querySelectorAll('input, textarea').forEach((input) => input.addEventListener('change', () => {
    syncFromInputs();
    renderImportReview(box);
  }));
  holder.querySelectorAll('[data-del-cat]').forEach((b) => b.addEventListener('click', () => {
    syncFromInputs();
    importDraft.splice(Number(b.dataset.delCat), 1);
    renderImportReview(box);
  }));
  holder.querySelectorAll('[data-del-prod]').forEach((b) => b.addEventListener('click', () => {
    syncFromInputs();
    const [ci, pi] = b.dataset.delProd.split(':').map(Number);
    importDraft[ci].products.splice(pi, 1);
    renderImportReview(box);
  }));
  holder.querySelectorAll('[data-add-prod]').forEach((b) => b.addEventListener('click', () => {
    syncFromInputs();
    importDraft[Number(b.dataset.addProd)].products.push({ name: '', priceCents: null, description: '', addons: [], needsConfirm: true });
    renderImportReview(box);
  }));
  holder.querySelector('#import-add-cat').addEventListener('click', () => {
    syncFromInputs();
    importDraft.push({ name: '', products: [{ name: '', priceCents: null, description: '', addons: [], needsConfirm: true }] });
    renderImportReview(box);
  });
  holder.querySelector('#import-publish').addEventListener('click', async () => {
    syncFromInputs();
    const currentProblems = importDraftProblems();
    if (currentProblems.length) { renderImportReview(box); return; }
    try {
      const payload = {
        categories: importDraft.map((cat) => ({
          name: cat.name.trim(),
          products: cat.products.map((prod) => ({
            name: prod.name.trim(), priceCents: prod.priceCents, description: prod.description || '',
            addons: (prod.addons || []).map((ad) => ({ name: ad.name.trim(), priceCents: ad.priceCents, maxQty: ad.maxQty || 1 })),
          })),
        })),
      };
      const r = await api('/api/owner/menu/import', { method: 'POST', body: JSON.stringify(payload) });
      importDraft = null;
      holder.innerHTML = `<div class="card" style="margin-top:12px"><h3>Cardápio importado!</h3>
        <p>${r.created.categories} categoria(s), ${r.created.products} produto(s) e ${r.created.addons} adicional(is) criados na sua loja.</p>
        <button type="button" class="btn primary" id="import-go-products">Ver produtos</button></div>`;
      holder.querySelector('#import-go-products').addEventListener('click', () => showTab('products'));
    } catch (err) {
      const el = holder.querySelector('#import-publish-error');
      if (el) el.textContent = err.message;
    }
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
    if (String(fd.get('password')).length < 8) { $('#register-error').textContent = 'A senha precisa ter pelo menos 8 caracteres.'; return; }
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
  $('#btn-menu').addEventListener('click', () => {
    $('#sidebar').classList.add('open');
    $('#sidebar-overlay').classList.remove('hidden');
  });
  $('#sidebar-overlay').addEventListener('click', closeSidebar);
  $('#store-open-toggle').addEventListener('change', async (e) => {
    const isOpen = e.target.checked;
    try {
      const r = await api('/api/owner/store/settings', { method: 'PUT', body: JSON.stringify({ isOpen }) });
      store = r.store;
      syncOpenToggle();
    } catch (err) {
      alert(err.message);
      syncOpenToggle();
    }
  });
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
