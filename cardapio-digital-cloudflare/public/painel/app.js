'use strict';
/* Painel do dono: login, cadastro da loja, pedidos, cardápio, financeiro,
   estoque, lista de mercado, avaliações e dados da loja. */

const app = document.getElementById('app');
const state = { store: null, tab: 'pedidos', ordersTimer: null, config: null };

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function money(cents) {
  return (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
function centsFromInput(v) {
  const n = Number(String(v || '').replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}
function inputFromCents(c) { return (Number(c || 0) / 100).toFixed(2).replace('.', ','); }
function imageUrl(image) {
  if (!image) return '';
  const m = /^upload:(\d+)$/.exec(image);
  if (m) return `/api/uploads/${m[1]}`;
  return `/cliente/assets/${image}`;
}
async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    credentials: 'same-origin',
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'Algo deu errado. Tente de novo.');
    err.code = data.code;
    err.status = res.status;
    throw err;
  }
  return data;
}
function ownerApi(path, opts) { return api(`/api/owner/${state.store.id}${path}`, opts); }

/* ---------- autenticação ---------- */
function renderAuth(mode = 'login') {
  clearInterval(state.ordersTimer);
  const isRegister = mode === 'register';
  const isFirst = mode === 'first';
  app.innerHTML = `
    <div class="card" style="max-width:520px;margin:40px auto">
      <h1>Painel do dono</h1>
      <p style="color:var(--ink-dim)">${isRegister
        ? 'Crie sua loja e comece a receber pedidos pelo cardápio digital.'
        : isFirst
          ? 'Primeiro acesso: defina a senha do dono desta loja.'
          : 'Entre com o endereço da sua loja e a senha do dono.'}</p>
      <div id="authError"></div>
      ${isRegister ? `
        <div class="field"><label for="regName">Nome da loja</label><input id="regName" type="text" maxlength="80"></div>
        <div class="field"><label for="regSlug">Endereço da loja (link do cardápio)</label><input id="regSlug" type="text" maxlength="60" placeholder="minha-loja"><small class="dim" id="slugPreview"></small></div>
        <div class="field"><label for="regKind">Tipo de estabelecimento</label>
          <select id="regKind">
            <option value="hamburgueria">Hamburgueria</option>
            <option value="pizzaria">Pizzaria</option>
            <option value="restaurante">Restaurante</option>
            <option value="outro">Outro</option>
          </select></div>
        <div class="field"><label for="regWhats">WhatsApp da loja (com DDD)</label><input id="regWhats" type="tel" maxlength="30" placeholder="(11) 99999-9999"></div>
        <div class="field"><label for="regPassword">Crie a senha do dono</label><input id="regPassword" type="password" autocomplete="new-password"></div>
        <button class="btn" id="authGo" type="button" style="width:100%">Criar minha loja</button>
        <div class="row-actions"><button class="btn-ghost" id="toLogin" type="button">Já tenho loja — entrar</button></div>
      ` : `
        <div class="field"><label for="loginSlug">Endereço da loja</label><input id="loginSlug" type="text" maxlength="60" placeholder="brasa-burger"></div>
        ${isFirst ? '<div class="field"><label for="setupToken">Token de configuração da plataforma</label><input id="setupToken" type="password"><small class="dim">Só a dona da plataforma tem esse token. Ele é exigido apenas para definir a primeira senha.</small></div>' : ''}
        <div class="field"><label for="loginPassword">${isFirst ? 'Defina a senha do dono' : 'Senha do dono'}</label><input id="loginPassword" type="password" autocomplete="${isFirst ? 'new-password' : 'current-password'}"></div>
        <button class="btn" id="authGo" type="button" style="width:100%">${isFirst ? 'Definir senha e entrar' : 'Entrar no painel'}</button>
        <div class="row-actions">
          ${isFirst ? '<button class="btn-ghost" id="toLogin" type="button">Voltar ao login</button>' : '<button class="btn-ghost" id="toFirst" type="button">Primeiro acesso (loja sem senha)</button>'}
          <button class="btn-ghost" id="toRegister" type="button">Criar minha loja</button>
        </div>
      `}
    </div>`;

  const errBox = document.getElementById('authError');
  const showError = (msg) => { errBox.innerHTML = `<div class="error-box">${esc(msg)}</div>`; };

  if (isRegister) {
    const slugInput = document.getElementById('regSlug');
    const nameInput = document.getElementById('regName');
    const preview = document.getElementById('slugPreview');
    const updatePreview = () => {
      const slug = (slugInput.value || nameInput.value).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      preview.textContent = slug ? `Seu cardápio: ${location.origin}/loja/${slug}` : '';
    };
    slugInput.addEventListener('input', updatePreview);
    nameInput.addEventListener('input', updatePreview);
    document.getElementById('toLogin').addEventListener('click', () => renderAuth('login'));
    document.getElementById('authGo').addEventListener('click', async () => {
      try {
        const data = await api('/api/stores/register', {
          method: 'POST',
          body: {
            name: nameInput.value.trim(),
            slug: slugInput.value.trim(),
            kind: document.getElementById('regKind').value,
            whatsapp: document.getElementById('regWhats').value.trim(),
            password: document.getElementById('regPassword').value,
          },
        });
        state.store = data.store;
        renderPanel();
      } catch (err) { showError(err.message); }
    });
    return;
  }

  const toLogin = document.getElementById('toLogin');
  if (toLogin) toLogin.addEventListener('click', () => renderAuth('login'));
  const toFirst = document.getElementById('toFirst');
  if (toFirst) toFirst.addEventListener('click', () => renderAuth('first'));
  document.getElementById('toRegister').addEventListener('click', () => renderAuth('register'));
  document.getElementById('authGo').addEventListener('click', async () => {
    const slug = document.getElementById('loginSlug').value.trim();
    const password = document.getElementById('loginPassword').value;
    try {
      if (isFirst) {
        const token = document.getElementById('setupToken').value.trim();
        const data = await api('/api/auth/first-access', {
          method: 'POST',
          headers: token ? { 'X-Setup-Token': token } : {},
          body: { slug, password },
        });
        state.store = data.store;
      } else {
        const data = await api('/api/auth/login', { method: 'POST', body: { slug, password } });
        state.store = data.store;
      }
      renderPanel();
    } catch (err) {
      if (err.code === 'needs_first_access') {
        renderAuth('first');
        const slugEl = document.getElementById('loginSlug');
        if (slugEl) slugEl.value = slug;
        document.getElementById('authError').innerHTML = '<div class="notice-box">Esta loja ainda não tem senha. Defina a senha no primeiro acesso.</div>';
        return;
      }
      showError(err.message);
    }
  });
}

/* ---------- painel ---------- */
const TABS = [
  ['pedidos', 'Pedidos'], ['cardapio', 'Cardápio'], ['financeiro', 'Financeiro'],
  ['estoque', 'Estoque'], ['mercado', 'Lista de mercado'], ['avaliacoes', 'Avaliações'], ['loja', 'Minha loja'],
];

function renderPanel() {
  const s = state.store;
  app.innerHTML = `
    <div class="topbar">
      <h1>${esc(s.name)}</h1>
      <div class="row-actions" style="margin:0">
        <a class="btn-ghost" href="/loja/${esc(s.slug)}" target="_blank" rel="noopener" style="text-decoration:none">Ver cardápio</a>
        <button class="btn-ghost" id="logout" type="button">Sair</button>
      </div>
    </div>
    <div class="tabs" id="tabs">
      ${TABS.map(([id, label]) => `<button class="tab ${state.tab === id ? 'active' : ''}" type="button" data-tab="${id}">${label}${id === 'pedidos' ? '<span class="badge" id="newBadge" hidden></span>' : ''}</button>`).join('')}
    </div>
    <div id="tabContent"><div class="loading">Carregando…</div></div>`;
  document.getElementById('logout').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    state.store = null;
    renderAuth('login');
  });
  app.querySelectorAll('[data-tab]').forEach((btn) => btn.addEventListener('click', () => {
    state.tab = btn.dataset.tab;
    renderPanel();
  }));
  clearInterval(state.ordersTimer);
  const renderers = {
    pedidos: renderOrders, cardapio: renderMenu, financeiro: renderFinance,
    estoque: renderInventory, mercado: renderShopping, avaliacoes: renderReviews, loja: renderStoreSettings,
  };
  renderers[state.tab]();
}

function tabError(err) {
  if (err.status === 401) { state.store = null; renderAuth('login'); return; }
  document.getElementById('tabContent').innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
}

/* ---------- pedidos ---------- */
const STATUS_LABELS = {
  novo: 'Novo', confirmado: 'Confirmado', preparando: 'Em preparo', pronto_retirada: 'Pronto para retirada',
  saiu_para_entrega: 'Saiu para entrega', entregue: 'Entregue', cancelado: 'Cancelado',
};
const NEXT_ACTIONS = {
  novo: [['confirmado', 'Confirmar recebido'], ['cancelado', 'Cancelar']],
  confirmado: [['preparando', 'Em preparação'], ['cancelado', 'Cancelar']],
  preparando: [['saiu_para_entrega', 'Saiu para entrega'], ['pronto_retirada', 'Pronto para retirada'], ['cancelado', 'Cancelar']],
  pronto_retirada: [['entregue', 'Entregue']],
  saiu_para_entrega: [['entregue', 'Entregue']],
  entregue: [], cancelado: [],
};
function paymentLabel(order) {
  const method = { pix: 'Pix', cartao: 'Cartão', dinheiro: 'Dinheiro' }[order.paymentMethod] || order.paymentMethod;
  const status = {
    pago: 'pago', aguardando_pagamento: 'aguardando pagamento', pagar_na_entrega: 'pagar na entrega',
    vencido: 'Pix vencido', pagamento_cancelado: 'pagamento cancelado', estornado: 'estornado', erro_gateway: 'erro no gateway',
  }[order.paymentStatus] || order.paymentStatus;
  return `${method} · ${status}`;
}

async function renderOrders() {
  const box = document.getElementById('tabContent');
  try {
    const { orders } = await ownerApi('/orders?limit=60');
    const newCount = orders.filter((o) => o.status === 'novo').length;
    const badge = document.getElementById('newBadge');
    if (badge) { badge.hidden = !newCount; badge.textContent = newCount; }
    if (!orders.length) {
      box.innerHTML = '<div class="card">Nenhum pedido ainda. Compartilhe o link do seu cardápio para começar a vender.</div>';
      return;
    }
    box.innerHTML = orders.map((o) => `
      <article class="order-card ${o.status === 'novo' ? 'new' : ''}" data-order="${o.id}">
        <div class="order-head">
          <strong>Pedido #${o.id}</strong>
          <span class="status-chip ${o.status}">${STATUS_LABELS[o.status] || o.status}</span>
        </div>
        <div class="order-items">
          ${o.items.map((it) => `${it.qty}x ${esc(it.productName)} — ${money(it.lineTotalCents)}${it.addons.map((a) => `<div class="addon">+ ${a.qty}x ${esc(a.name)}</div>`).join('')}${it.note ? `<div class="addon">Obs.: ${esc(it.note)}</div>` : ''}`).join('')}
        </div>
        <div class="order-items">
          <strong>${esc(o.customerName)}</strong> · ${esc(o.customerWhatsapp)}<br>
          ${o.fulfillment === 'retirada' ? 'Retirada no balcão' : `Entrega: ${esc(o.address)}`}<br>
          Pagamento: ${esc(paymentLabel(o))} · Total: <strong>${money(o.totalCents)}</strong> · Código: ${esc(o.trackingCode)}<br>
          <small class="dim">${new Date(o.createdAt).toLocaleString('pt-BR')}${o.note ? ` · Obs.: ${esc(o.note)}` : ''}</small>
          ${o.review ? `<br>Avaliação do cliente: ${'★'.repeat(o.review.stars)}${o.review.comment ? ` — ${esc(o.review.comment)}` : ''}` : ''}
        </div>
        <div class="status-actions">
          ${(NEXT_ACTIONS[o.status] || []).map(([status, label], i) => `<button type="button" class="${i === 0 ? 'primary' : ''}" data-status="${status}">${label}</button>`).join('')}
          <button type="button" data-notifs>Mensagens de WhatsApp</button>
        </div>
        <div class="notif-area"></div>
      </article>`).join('');

    box.querySelectorAll('[data-order]').forEach((card) => {
      const orderId = Number(card.dataset.order);
      card.querySelectorAll('[data-status]').forEach((btn) => btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          const result = await ownerApi(`/orders/${orderId}/status`, { method: 'PATCH', body: { status: btn.dataset.status } });
          const area = card.querySelector('.notif-area');
          if (result.whatsapp && result.whatsapp.channel !== 'whatsapp_api') {
            area.innerHTML = `<div class="notif-box">${esc(result.whatsapp.message)}\n\n<a class="btn-whats" href="${esc(result.whatsapp.waLink)}" target="_blank" rel="noopener">Enviar no WhatsApp do cliente</a></div>`;
          }
          setTimeout(renderOrders, 600);
        } catch (err) { alert(err.message); btn.disabled = false; }
      }));
      card.querySelector('[data-notifs]').addEventListener('click', async () => {
        const area = card.querySelector('.notif-area');
        try {
          const { notifications } = await ownerApi(`/orders/${orderId}/notifications`);
          area.innerHTML = notifications.map((n) => `
            <div class="notif-box"><small class="dim">${n.recipient === 'loja' ? 'Para a loja' : 'Para o cliente'} · ${n.channel === 'whatsapp_api' ? 'enviado pela API' : 'manual (wa.me)'} · ${new Date(n.createdAt).toLocaleString('pt-BR')}</small>\n${esc(n.message)}${n.waLink ? `\n\n<a class="btn-whats" href="${esc(n.waLink)}" target="_blank" rel="noopener">Abrir no WhatsApp</a>` : ''}</div>`).join('') || '<div class="notif-box">Nenhuma mensagem registrada.</div>';
        } catch (err) { area.innerHTML = `<div class="error-box">${esc(err.message)}</div>`; }
      });
    });
  } catch (err) { tabError(err); return; }
  clearInterval(state.ordersTimer);
  state.ordersTimer = setInterval(() => { if (state.tab === 'pedidos') renderOrders(); }, 20000);
}

/* ---------- cardápio ---------- */
async function renderMenu() {
  const box = document.getElementById('tabContent');
  try {
    const { categories } = await ownerApi('/categories');
    box.innerHTML = `
      <div class="card">
        <h2>Categorias e produtos</h2>
        <div class="row-actions">
          <input class="mini-input" id="newCatName" type="text" maxlength="60" placeholder="Nova categoria" style="width:220px">
          <button class="btn" id="addCat" type="button">Adicionar categoria</button>
        </div>
        <div id="menuError"></div>
        ${categories.map((cat) => `
          <div class="cat-head">
            <h3>${esc(cat.name)}</h3>
            <span>
              <button class="icon-btn" type="button" data-rename-cat="${cat.id}">Renomear</button>
              <button class="icon-btn" type="button" data-delete-cat="${cat.id}">Excluir</button>
              <button class="icon-btn" type="button" data-new-product="${cat.id}">+ Produto</button>
            </span>
          </div>
          ${cat.products.map((p) => `
            <div class="product-row">
              ${p.image ? `<img src="${esc(imageUrl(p.image))}" alt="">` : ''}
              <div class="grow">
                <strong>${esc(p.name)}</strong> · ${money(p.priceCents)}${p.available ? '' : ' · <span class="low">indisponível</span>'}<br>
                <small class="dim">${esc(p.description)}${p.addons.length ? ` · ${p.addons.length} adicionais` : ''}</small>
              </div>
              <button class="icon-btn" type="button" data-edit-product="${p.id}">Editar</button>
              <button class="icon-btn" type="button" data-delete-product="${p.id}">Excluir</button>
            </div>`).join('') || '<p><small class="dim">Nenhum produto nesta categoria.</small></p>'}
        `).join('')}
      </div>
      <div id="productForm"></div>`;

    const errBox = document.getElementById('menuError');
    const failMsg = (err) => { errBox.innerHTML = `<div class="error-box">${esc(err.message)}</div>`; };
    document.getElementById('addCat').addEventListener('click', async () => {
      try {
        await ownerApi('/categories', { method: 'POST', body: { name: document.getElementById('newCatName').value.trim(), sort: categories.length } });
        renderMenu();
      } catch (err) { failMsg(err); }
    });
    box.querySelectorAll('[data-rename-cat]').forEach((btn) => btn.addEventListener('click', async () => {
      const name = prompt('Novo nome da categoria:');
      if (!name) return;
      try { await ownerApi(`/categories/${btn.dataset.renameCat}`, { method: 'PUT', body: { name } }); renderMenu(); } catch (err) { failMsg(err); }
    }));
    box.querySelectorAll('[data-delete-cat]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!confirm('Excluir esta categoria e todos os produtos dela?')) return;
      try { await ownerApi(`/categories/${btn.dataset.deleteCat}`, { method: 'DELETE' }); renderMenu(); } catch (err) { failMsg(err); }
    }));
    box.querySelectorAll('[data-delete-product]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!confirm('Excluir este produto?')) return;
      try { await ownerApi(`/products/${btn.dataset.deleteProduct}`, { method: 'DELETE' }); renderMenu(); } catch (err) { failMsg(err); }
    }));
    box.querySelectorAll('[data-new-product]').forEach((btn) => btn.addEventListener('click', () => {
      renderProductForm(categories, null, Number(btn.dataset.newProduct));
    }));
    box.querySelectorAll('[data-edit-product]').forEach((btn) => btn.addEventListener('click', () => {
      const product = categories.flatMap((c) => c.products).find((p) => p.id === Number(btn.dataset.editProduct));
      const cat = categories.find((c) => c.products.some((p) => p.id === product.id));
      renderProductForm(categories, product, cat.id);
    }));
  } catch (err) { tabError(err); }
}

function renderProductForm(categories, product, categoryId) {
  const box = document.getElementById('productForm');
  const isNew = !product;
  const addons = product ? product.addons.map((a) => ({ ...a })) : [];
  let imageValue = product ? product.image : '';

  box.innerHTML = `
    <div class="card">
      <h2>${isNew ? 'Novo produto' : `Editar: ${esc(product.name)}`}</h2>
      <div id="prodError"></div>
      <div class="grid-2">
        <div class="field"><label>Nome</label><input id="pfName" type="text" maxlength="80" value="${esc(product?.name || '')}"></div>
        <div class="field"><label>Preço (R$)</label><input id="pfPrice" type="text" inputmode="decimal" value="${product ? inputFromCents(product.priceCents) : ''}" placeholder="24,90"></div>
      </div>
      <div class="field"><label>Descrição</label><textarea id="pfDesc" maxlength="300">${esc(product?.description || '')}</textarea></div>
      <div class="grid-2">
        <div class="field"><label>Categoria</label>
          <select id="pfCategory">${categories.map((c) => `<option value="${c.id}" ${c.id === categoryId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
        <div class="field"><label>Visualização 3D</label>
          <select id="pfModel">
            <option value="burger" ${product?.modelKind === 'burger' ? 'selected' : ''}>Lanche (3D com adicionais)</option>
            <option value="fries" ${product?.modelKind === 'fries' ? 'selected' : ''}>Porção</option>
            <option value="drink" ${product?.modelKind === 'drink' ? 'selected' : ''}>Bebida</option>
            <option value="dessert" ${product?.modelKind === 'dessert' ? 'selected' : ''}>Sobremesa</option>
            <option value="plate" ${!product || product.modelKind === 'plate' ? 'selected' : ''}>Prato (sem 3D)</option>
          </select></div>
      </div>
      <div class="field"><label>Foto do produto</label>
        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
          ${imageValue ? `<img class="photo-preview" id="pfPreview" src="${esc(imageUrl(imageValue))}" alt="">` : '<img class="photo-preview" id="pfPreview" alt="" hidden>'}
          <input id="pfPhoto" type="file" accept="image/jpeg,image/png,image/webp">
        </div>
        <small class="dim">A foto é reduzida automaticamente (máx. 1200 px) antes de enviar.</small>
      </div>
      <div class="field"><label><input id="pfAvailable" type="checkbox" ${!product || product.available ? 'checked' : ''} style="width:auto"> Disponível no cardápio</label></div>
      <h3>Adicionais</h3>
      <div id="addonEditor"></div>
      <button class="btn-ghost" id="addAddon" type="button">+ Adicional</button>
      <div class="row-actions">
        <button class="btn" id="saveProduct" type="button">${isNew ? 'Adicionar produto' : 'Salvar alterações'}</button>
        <button class="btn-ghost" id="cancelProduct" type="button">Cancelar</button>
      </div>
    </div>`;
  box.scrollIntoView({ behavior: 'smooth' });

  const errBox = document.getElementById('prodError');
  function drawAddons() {
    document.getElementById('addonEditor').innerHTML = addons.map((a, i) => `
      <div class="addon-editor-row">
        <input type="text" maxlength="60" placeholder="Nome (ex.: Ovo frito)" value="${esc(a.name)}" data-addon-name="${i}">
        <input type="text" inputmode="decimal" placeholder="Preço" value="${inputFromCents(a.priceCents)}" data-addon-price="${i}">
        <input type="number" min="1" max="20" placeholder="Qtd máx." value="${a.maxQty}" data-addon-max="${i}">
        <button class="icon-btn" type="button" data-addon-remove="${i}">×</button>
      </div>`).join('') || '<p><small class="dim">Sem adicionais.</small></p>';
    box.querySelectorAll('[data-addon-remove]').forEach((btn) => btn.addEventListener('click', () => {
      syncAddons();
      addons.splice(Number(btn.dataset.addonRemove), 1);
      drawAddons();
    }));
  }
  function syncAddons() {
    box.querySelectorAll('[data-addon-name]').forEach((input) => {
      const i = Number(input.dataset.addonName);
      addons[i].name = input.value.trim();
      addons[i].priceCents = centsFromInput(box.querySelector(`[data-addon-price="${i}"]`).value);
      addons[i].maxQty = Math.min(20, Math.max(1, Number(box.querySelector(`[data-addon-max="${i}"]`).value) || 1));
    });
  }
  drawAddons();
  document.getElementById('addAddon').addEventListener('click', () => { syncAddons(); addons.push({ name: '', priceCents: 0, maxQty: 1 }); drawAddons(); });
  document.getElementById('cancelProduct').addEventListener('click', () => { box.innerHTML = ''; });

  document.getElementById('pfPhoto').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const dataUrl = await resizePhoto(file);
      const uploaded = await ownerApi('/uploads', { method: 'POST', body: { dataUrl } });
      imageValue = uploaded.image;
      const preview = document.getElementById('pfPreview');
      preview.src = uploaded.url;
      preview.hidden = false;
    } catch (err) {
      errBox.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
    }
  });

  document.getElementById('saveProduct').addEventListener('click', async () => {
    syncAddons();
    const payload = {
      categoryId: Number(document.getElementById('pfCategory').value),
      name: document.getElementById('pfName').value.trim(),
      description: document.getElementById('pfDesc').value.trim(),
      priceCents: centsFromInput(document.getElementById('pfPrice').value),
      image: imageValue,
      modelKind: document.getElementById('pfModel').value,
      available: document.getElementById('pfAvailable').checked,
      addons: addons.filter((a) => a.name).map((a) => ({ name: a.name, priceCents: a.priceCents, maxQty: a.maxQty })),
    };
    try {
      if (isNew) await ownerApi('/products', { method: 'POST', body: payload });
      else await ownerApi(`/products/${product.id}`, { method: 'PUT', body: payload });
      renderMenu();
    } catch (err) {
      errBox.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
    }
  });
}

/** Reduz a foto para no máximo 1200 px e devolve um data URL JPEG. */
function resizePhoto(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxSide = 1200;
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error('Não foi possível ler essa foto.'));
    img.src = url;
  });
}

/* ---------- financeiro ---------- */
async function renderFinance() {
  const box = document.getElementById('tabContent');
  try {
    const f = await ownerApi('/finance');
    const maxDaily = Math.max(1, ...f.daily.map((d) => d.totalCents));
    box.innerHTML = `
      <div class="stat-grid">
        <div class="stat"><div class="label">Hoje</div><div class="value">${money(f.todayCents)}</div><small class="dim">${f.todayOrders} pedidos</small></div>
        <div class="stat"><div class="label">Últimos 7 dias</div><div class="value">${money(f.weekCents)}</div><small class="dim">${f.weekOrders} pedidos</small></div>
        <div class="stat"><div class="label">Últimos 30 dias</div><div class="value">${money(f.monthCents)}</div><small class="dim">${f.monthOrders} pedidos</small></div>
        <div class="stat"><div class="label">Ticket médio (30d)</div><div class="value">${money(f.avgTicketCents)}</div><small class="dim">${f.pendingCount} aguardando confirmação</small></div>
      </div>
      <div class="card">
        <h2>Últimos 7 dias</h2>
        <div class="bars">${f.daily.map((d) => `<div class="bar-wrap"><div class="bar" style="height:${Math.max(3, Math.round((d.totalCents / maxDaily) * 110))}px"></div>${esc(d.day)}<br>${money(d.totalCents)}</div>`).join('')}</div>
      </div>
      <div class="card">
        <h2>Mais vendidos (30 dias)</h2>
        ${f.topProducts.length ? `<table><thead><tr><th>Produto</th><th>Quantidade</th><th>Total</th></tr></thead><tbody>
          ${f.topProducts.map((t) => `<tr><td>${esc(t.name)}</td><td>${t.qty}</td><td>${money(t.totalCents)}</td></tr>`).join('')}</tbody></table>`
          : '<p><small class="dim">Sem vendas nos últimos 30 dias.</small></p>'}
      </div>`;
  } catch (err) { tabError(err); }
}

/* ---------- estoque ---------- */
async function renderInventory() {
  const box = document.getElementById('tabContent');
  try {
    const { items } = await ownerApi('/inventory');
    box.innerHTML = `
      <div class="card">
        <h2>Estoque</h2>
        <div class="row-actions">
          <input class="mini-input" id="invName" type="text" maxlength="80" placeholder="Item" style="width:200px">
          <input class="mini-input" id="invQty" type="number" step="any" placeholder="Qtd">
          <input class="mini-input" id="invUnit" type="text" maxlength="10" placeholder="un" style="width:70px">
          <input class="mini-input" id="invMin" type="number" step="any" placeholder="Mínimo">
          <button class="btn" id="invAdd" type="button">Adicionar</button>
        </div>
        <div id="invError"></div>
        <table><thead><tr><th>Item</th><th>Quantidade</th><th>Mínimo</th><th></th></tr></thead><tbody>
          ${items.map((i) => `<tr>
            <td>${esc(i.name)}${i.low ? ' <span class="low">· em falta</span>' : ''}</td>
            <td><button class="icon-btn" type="button" data-adjust="${i.id}:-1">−</button> <strong>${i.qty}</strong> ${esc(i.unit)} <button class="icon-btn" type="button" data-adjust="${i.id}:1">+</button></td>
            <td>${i.minQty} ${esc(i.unit)}</td>
            <td><button class="icon-btn" type="button" data-del-inv="${i.id}">Excluir</button></td>
          </tr>`).join('') || '<tr><td colspan="4"><small class="dim">Nenhum item de estoque.</small></td></tr>'}
        </tbody></table>
      </div>`;
    document.getElementById('invAdd').addEventListener('click', async () => {
      try {
        await ownerApi('/inventory', {
          method: 'POST',
          body: {
            name: document.getElementById('invName').value.trim(),
            qty: Number(document.getElementById('invQty').value) || 0,
            unit: document.getElementById('invUnit').value.trim() || 'un',
            minQty: Number(document.getElementById('invMin').value) || 0,
          },
        });
        renderInventory();
      } catch (err) { document.getElementById('invError').innerHTML = `<div class="error-box">${esc(err.message)}</div>`; }
    });
    box.querySelectorAll('[data-adjust]').forEach((btn) => btn.addEventListener('click', async () => {
      const [id, delta] = btn.dataset.adjust.split(':');
      await ownerApi(`/inventory/${id}/adjust`, { method: 'POST', body: { delta: Number(delta) } });
      renderInventory();
    }));
    box.querySelectorAll('[data-del-inv]').forEach((btn) => btn.addEventListener('click', async () => {
      await ownerApi(`/inventory/${btn.dataset.delInv}`, { method: 'DELETE' });
      renderInventory();
    }));
  } catch (err) { tabError(err); }
}

/* ---------- lista de mercado ---------- */
async function renderShopping() {
  const box = document.getElementById('tabContent');
  try {
    const { items } = await ownerApi('/shopping');
    box.innerHTML = `
      <div class="card">
        <h2>Lista de mercado</h2>
        <div class="row-actions">
          <input class="mini-input" id="shopName" type="text" maxlength="80" placeholder="Item" style="width:200px">
          <input class="mini-input" id="shopQty" type="number" step="any" placeholder="Qtd">
          <input class="mini-input" id="shopUnit" type="text" maxlength="10" placeholder="un" style="width:70px">
          <button class="btn" id="shopAdd" type="button">Adicionar</button>
          <button class="btn-ghost" id="shopFromStock" type="button">Adicionar itens em falta do estoque</button>
        </div>
        <div id="shopError"></div>
        <table><thead><tr><th></th><th>Item</th><th>Quantidade</th><th></th></tr></thead><tbody>
          ${items.map((i) => `<tr>
            <td><input type="checkbox" data-bought="${i.id}" ${i.bought ? 'checked' : ''} style="width:18px;height:18px"></td>
            <td style="${i.bought ? 'text-decoration:line-through;color:var(--ink-dim)' : ''}">${esc(i.name)}</td>
            <td>${i.qty} ${esc(i.unit)}</td>
            <td><button class="icon-btn" type="button" data-del-shop="${i.id}">Excluir</button></td>
          </tr>`).join('') || '<tr><td colspan="4"><small class="dim">Lista vazia.</small></td></tr>'}
        </tbody></table>
      </div>`;
    document.getElementById('shopAdd').addEventListener('click', async () => {
      try {
        await ownerApi('/shopping', {
          method: 'POST',
          body: {
            name: document.getElementById('shopName').value.trim(),
            qty: Number(document.getElementById('shopQty').value) || 1,
            unit: document.getElementById('shopUnit').value.trim() || 'un',
          },
        });
        renderShopping();
      } catch (err) { document.getElementById('shopError').innerHTML = `<div class="error-box">${esc(err.message)}</div>`; }
    });
    document.getElementById('shopFromStock').addEventListener('click', async () => {
      const result = await ownerApi('/shopping/from-low-stock', { method: 'POST' });
      alert(result.added ? `${result.added} item(ns) adicionado(s) à lista.` : 'Nenhum item em falta no estoque.');
      renderShopping();
    });
    box.querySelectorAll('[data-bought]').forEach((cb) => cb.addEventListener('change', async () => {
      const item = items.find((i) => i.id === Number(cb.dataset.bought));
      await ownerApi(`/shopping/${item.id}`, { method: 'PUT', body: { ...item, bought: cb.checked } });
      renderShopping();
    }));
    box.querySelectorAll('[data-del-shop]').forEach((btn) => btn.addEventListener('click', async () => {
      await ownerApi(`/shopping/${btn.dataset.delShop}`, { method: 'DELETE' });
      renderShopping();
    }));
  } catch (err) { tabError(err); }
}

/* ---------- avaliações ---------- */
async function renderReviews() {
  const box = document.getElementById('tabContent');
  try {
    const { rating, reviews } = await ownerApi('/reviews');
    box.innerHTML = `
      <div class="stat-grid">
        <div class="stat"><div class="label">Nota média</div><div class="value">${rating.count ? rating.average.toFixed(1) : '—'}</div><small class="dim">${rating.count} avaliações</small></div>
      </div>
      <div class="card">
        <h2>Avaliações dos clientes</h2>
        ${reviews.map((r) => `<div style="padding:10px 0;border-bottom:1px solid var(--line)">
          <strong>${'★'.repeat(r.stars)}${'☆'.repeat(5 - r.stars)}</strong> · pedido #${r.orderId}
          <small class="dim"> · ${new Date(r.createdAt).toLocaleString('pt-BR')}</small>
          ${r.comment ? `<div>${esc(r.comment)}</div>` : ''}
        </div>`).join('') || '<p><small class="dim">Nenhuma avaliação ainda. Elas chegam quando o cliente avalia após a entrega.</small></p>'}
      </div>`;
  } catch (err) { tabError(err); }
}

/* ---------- dados da loja ---------- */
async function renderStoreSettings() {
  const box = document.getElementById('tabContent');
  try {
    const { store: s } = await ownerApi('/store');
    state.store = s;
    const menuUrl = `${location.origin}/loja/${s.slug}`;
    const panelUrl = `${location.origin}/painel/`;
    box.innerHTML = `
      <div class="card">
        <h2>Endereços separados</h2>
        <p><small class="dim">O link do cliente nunca mostra o painel. Guarde o link do painel só para você.</small></p>
        <label><small class="dim">Cardápio (clientes)</small></label>
        <div class="link-box">${esc(menuUrl)}</div>
        <label><small class="dim">Painel do dono (só você)</small></label>
        <div class="link-box">${esc(panelUrl)}</div>
        <div class="row-actions">
          <button class="btn-ghost" id="copyMenu" type="button">Copiar link do cardápio</button>
          <button class="btn-ghost" id="copyPanel" type="button">Copiar link do painel</button>
        </div>
      </div>
      <div class="card">
        <h2>Dados da loja</h2>
        <div id="storeError"></div>
        <div class="grid-2">
          <div class="field"><label>Nome</label><input id="stName" type="text" maxlength="80" value="${esc(s.name)}"></div>
          <div class="field"><label>Tipo</label><select id="stKind">
            ${['hamburgueria', 'pizzaria', 'restaurante', 'outro'].map((k) => `<option value="${k}" ${s.kind === k ? 'selected' : ''}>${k}</option>`).join('')}
          </select></div>
        </div>
        <div class="field"><label>Frase da loja</label><input id="stTagline" type="text" maxlength="120" value="${esc(s.tagline)}"></div>
        <div class="field"><label>Endereço</label><input id="stAddress" type="text" maxlength="200" value="${esc(s.address)}"></div>
        <div class="field"><label>WhatsApp da loja (recebe os pedidos)</label><input id="stWhats" type="tel" maxlength="30" value="${esc(s.whatsapp)}"></div>
        <div class="grid-2">
          <div class="field"><label>Taxa de entrega (R$)</label><input id="stFee" type="text" inputmode="decimal" value="${inputFromCents(s.deliveryFeeCents)}"></div>
          <div class="field"><label>Entrega grátis acima de (R$, 0 = nunca)</label><input id="stFree" type="text" inputmode="decimal" value="${inputFromCents(s.freeAboveCents)}"></div>
          <div class="field"><label>Tempo mínimo (min)</label><input id="stEtaMin" type="number" value="${s.etaMin}"></div>
          <div class="field"><label>Tempo máximo (min)</label><input id="stEtaMax" type="number" value="${s.etaMax}"></div>
        </div>
        <div class="field"><label><input id="stOpen" type="checkbox" ${s.isOpen ? 'checked' : ''} style="width:auto"> Loja aberta para pedidos</label></div>
        <button class="btn" id="saveStore" type="button">Salvar dados da loja</button>
      </div>
      <div class="card">
        <h2>Senha do dono</h2>
        <div class="grid-2">
          <div class="field"><label>Senha atual</label><input id="pwCurrent" type="password" autocomplete="current-password"></div>
          <div class="field"><label>Nova senha</label><input id="pwNew" type="password" autocomplete="new-password"></div>
        </div>
        <button class="btn-ghost" id="changePassword" type="button">Trocar senha</button>
        <div id="pwMsg"></div>
      </div>
      <div class="card">
        <h2>Excluir loja</h2>
        <p><small class="dim">Apaga a loja, o cardápio e todos os pedidos. Não tem volta.</small></p>
        <div class="field"><label>Confirme com sua senha</label><input id="delPassword" type="password"></div>
        <button class="btn-danger" id="deleteStore" type="button">Excluir minha loja</button>
      </div>
      <div class="card">
        <h2>Histórico de alterações</h2>
        <div id="auditBox"><small class="dim">Carregando…</small></div>
      </div>`;

    const errBox = document.getElementById('storeError');
    document.getElementById('copyMenu').addEventListener('click', () => navigator.clipboard.writeText(menuUrl));
    document.getElementById('copyPanel').addEventListener('click', () => navigator.clipboard.writeText(panelUrl));
    document.getElementById('saveStore').addEventListener('click', async () => {
      try {
        const data = await ownerApi('/store', {
          method: 'PUT',
          body: {
            name: document.getElementById('stName').value.trim(),
            kind: document.getElementById('stKind').value,
            tagline: document.getElementById('stTagline').value.trim(),
            address: document.getElementById('stAddress').value.trim(),
            whatsapp: document.getElementById('stWhats').value.trim(),
            deliveryFeeCents: centsFromInput(document.getElementById('stFee').value),
            freeAboveCents: centsFromInput(document.getElementById('stFree').value),
            etaMin: Number(document.getElementById('stEtaMin').value),
            etaMax: Number(document.getElementById('stEtaMax').value),
            isOpen: document.getElementById('stOpen').checked,
          },
        });
        state.store = data.store;
        errBox.innerHTML = '<div class="ok-box">Dados salvos.</div>';
      } catch (err) { errBox.innerHTML = `<div class="error-box">${esc(err.message)}</div>`; }
    });
    document.getElementById('changePassword').addEventListener('click', async () => {
      const msg = document.getElementById('pwMsg');
      try {
        await ownerApi('/store', {
          method: 'PUT',
          body: {
            name: s.name, kind: s.kind, tagline: s.tagline, address: s.address, whatsapp: s.whatsapp,
            deliveryFeeCents: s.deliveryFeeCents, freeAboveCents: s.freeAboveCents,
            etaMin: s.etaMin, etaMax: s.etaMax, isOpen: s.isOpen,
            currentPassword: document.getElementById('pwCurrent').value,
            newPassword: document.getElementById('pwNew').value,
          },
        });
        msg.innerHTML = '<div class="ok-box">Senha trocada.</div>';
      } catch (err) { msg.innerHTML = `<div class="error-box">${esc(err.message)}</div>`; }
    });
    document.getElementById('deleteStore').addEventListener('click', async () => {
      if (!confirm('Excluir a loja definitivamente?')) return;
      try {
        await ownerApi('/store', { method: 'DELETE', body: { password: document.getElementById('delPassword').value } });
        state.store = null;
        renderAuth('login');
      } catch (err) { errBox.innerHTML = `<div class="error-box">${esc(err.message)}</div>`; }
    });
    const audit = await ownerApi('/audit');
    document.getElementById('auditBox').innerHTML = audit.entries.map((e) => `
      <div style="padding:7px 0;border-bottom:1px solid var(--line);font-size:13px">
        <strong>${esc(e.action)}</strong> ${esc(e.detail)} <small class="dim">· ${new Date(e.createdAt).toLocaleString('pt-BR')}</small>
      </div>`).join('') || '<small class="dim">Sem registros.</small>';
  } catch (err) { tabError(err); }
}

/* ---------- início ---------- */
(async () => {
  try { state.config = await api('/api/config'); } catch { state.config = null; }
  try {
    const me = await api('/api/auth/me');
    state.store = me.store;
    renderPanel();
  } catch {
    renderAuth('login');
  }
})();
