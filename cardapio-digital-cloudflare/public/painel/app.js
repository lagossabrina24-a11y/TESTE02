'use strict';
/* Painel do dono: login, cadastro da loja, pedidos, cardápio, financeiro,
   estoque, lista de mercado, avaliações e dados da loja. */

const app = document.getElementById('app');
const state = {
  store: null, tab: 'pedidos', ordersTimer: null, tickTimer: null, config: null,
  manualOpen: false, financeMonth: null, financeCompare: null, financeChat: [],
};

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
        <div class="field"><label for="regPassword">Crie a senha do dono (mínimo 8 caracteres)</label><input id="regPassword" type="password" autocomplete="new-password"></div>
        <div class="field"><label for="regPassword2">Confirme a senha</label><input id="regPassword2" type="password" autocomplete="new-password"></div>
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
      const password = document.getElementById('regPassword').value;
      if (password.length < 8) { showError('A senha do dono precisa ter pelo menos 8 caracteres.'); return; }
      if (password !== document.getElementById('regPassword2').value) { showError('As senhas não conferem.'); return; }
      try {
        const data = await api('/api/stores/register', {
          method: 'POST',
          body: {
            name: nameInput.value.trim(),
            slug: slugInput.value.trim(),
            kind: document.getElementById('regKind').value,
            whatsapp: document.getElementById('regWhats').value.trim(),
            password,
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
  ['pedidos', 'Pedidos'], ['salao', 'Salão'], ['cardapio', 'Cardápio'], ['financeiro', 'Financeiro'],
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
  clearInterval(state.tickTimer);
  state.tickTimer = setInterval(updateSinceLabels, 30000);
  const renderers = {
    pedidos: renderOrders, salao: renderSalao, cardapio: renderMenu, financeiro: renderFinance,
    estoque: renderInventory, mercado: renderShopping, avaliacoes: renderReviews, loja: renderStoreSettings,
  };
  renderers[state.tab]();
}

/* Atualiza só os rótulos de tempo ([data-since]) a cada 30s, sem apagar
   formulários abertos. data-alert-after = minutos para destacar atraso. */
function sinceLabel(iso) {
  if (!iso) return '';
  const min = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`;
}
function updateSinceLabels() {
  document.querySelectorAll('[data-since]').forEach((el) => {
    const iso = el.dataset.since;
    el.textContent = `${el.dataset.prefix || ''}${sinceLabel(iso)}`;
    if (el.dataset.alertAfter) {
      const min = (Date.now() - new Date(iso).getTime()) / 60000;
      el.classList.toggle('late', min > Number(el.dataset.alertAfter));
    }
  });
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

const ORDER_COLUMNS = [
  ['Novos', ['novo']],
  ['Confirmados e preparando', ['confirmado', 'preparando']],
  ['Prontos e saiu', ['pronto_retirada', 'saiu_para_entrega']],
  ['Entregues e cancelados', ['entregue', 'cancelado']],
];
const CHANNEL_LABELS = { cardapio: 'Cardápio', telefone: 'Telefone', balcao: 'Balcão', whatsapp: 'WhatsApp' };

function orderCardHtml(o) {
  const waitMin = (Date.now() - new Date(o.createdAt).getTime()) / 60000;
  const late = (o.status === 'novo' && waitMin > 10)
    || (!['entregue', 'cancelado'].includes(o.status) && waitMin > 45);
  return `
  <article class="order-card ${o.status === 'novo' ? 'new' : ''} ${late ? 'late-card' : ''}" data-order="${o.id}">
    <div class="order-head">
      <strong>Pedido #${o.id}</strong>
      <span class="status-chip ${o.status}">${STATUS_LABELS[o.status] || o.status}</span>
    </div>
    <div class="order-items">
      <span class="${late ? 'late' : ''}" data-since="${esc(o.createdAt)}" data-prefix="esperando há " data-alert-after="${o.status === 'novo' ? 10 : 45}">esperando há ${sinceLabel(o.createdAt)}</span>
      ${late ? ' · <strong class="late">atrasado</strong>' : ''}
      · ${esc(CHANNEL_LABELS[o.channel] || o.channel || 'Cardápio')}${o.source === 'manual' ? ' (manual)' : ''}
    </div>
    <div class="order-items">
      ${o.items.map((it) => `${it.qty}x ${esc(it.productName)} — ${money(it.lineTotalCents)}${it.addons.map((a) => `<div class="addon">+ ${a.qty}x ${esc(a.name)}</div>`).join('')}${it.note ? `<div class="addon">Obs.: ${esc(it.note)}</div>` : ''}`).join('')}
    </div>
    <div class="order-items">
      <strong>${esc(o.customerName)}</strong> · ${esc(o.customerWhatsapp)}<br>
      ${o.fulfillment === 'retirada' ? 'Retirada no balcão' : `Entrega: ${esc(o.address)}`}<br>
      Pagamento: ${esc(paymentLabel(o))} · Código: ${esc(o.trackingCode)}<br>
      Subtotal ${money(o.subtotalCents)} · Entrega ${money(o.deliveryFeeCents)} · Taxa de serviço ${money(o.serviceFeeCents)}
      · Total: <strong>${money(o.totalCents)}</strong><br>
      <small class="dim">${new Date(o.createdAt).toLocaleString('pt-BR')}${o.note ? ` · Obs.: ${esc(o.note)}` : ''}</small>
      ${o.review ? `<br>Avaliação do cliente: ${'★'.repeat(o.review.stars)}${o.review.comment ? ` — ${esc(o.review.comment)}` : ''}` : ''}
    </div>
    <div class="status-actions">
      ${(NEXT_ACTIONS[o.status] || []).map(([status, label], i) => `<button type="button" class="${i === 0 ? 'primary' : ''}" data-status="${status}">${label}</button>`).join('')}
      <button type="button" data-notifs>Mensagens de WhatsApp</button>
    </div>
    <div class="notif-area"></div>
  </article>`;
}

async function renderOrders() {
  const box = document.getElementById('tabContent');
  try {
    const { orders } = await ownerApi('/orders?limit=60');
    const newCount = orders.filter((o) => o.status === 'novo').length;
    const badge = document.getElementById('newBadge');
    if (badge) { badge.hidden = !newCount; badge.textContent = newCount; }
    const columns = ORDER_COLUMNS.map(([title, statuses]) => {
      const list = orders.filter((o) => statuses.includes(o.status));
      return `<section class="board-col">
        <h2>${title} <span class="dim">(${list.length})</span></h2>
        ${list.map(orderCardHtml).join('') || '<div class="card dim-card">Nenhum pedido aqui.</div>'}
      </section>`;
    }).join('');
    box.innerHTML = `
      <div class="topbar"><h1 style="font-size:20px">Pedidos</h1>
        <div class="row-actions" style="margin:0">
          <button class="btn" id="manualToggle" type="button">Lançar pedido</button>
          <button class="btn-ghost" id="refreshOrders" type="button">Atualizar</button>
        </div></div>
      <div id="manualBox"></div>
      ${orders.length ? `<div class="board">${columns}</div>`
        : '<div class="card">Nenhum pedido ainda. Compartilhe o link do seu cardápio ou lance um pedido manual.</div>'}`;

    document.getElementById('refreshOrders').addEventListener('click', renderOrders);
    document.getElementById('manualToggle').addEventListener('click', () => {
      state.manualOpen = !state.manualOpen;
      if (state.manualOpen) renderManualOrderForm();
      else document.getElementById('manualBox').innerHTML = '';
    });
    if (state.manualOpen) renderManualOrderForm();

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
  state.ordersTimer = setInterval(() => {
    // Não apaga o formulário de lançamento manual aberto.
    if (state.tab === 'pedidos' && !state.manualOpen) renderOrders();
  }, 20000);
}

/* Lançamento manual: telefone, balcão ou WhatsApp. Preço no servidor;
   taxa de R$ 0,99 marcada por padrão, o dono pode desmarcar. */
async function renderManualOrderForm() {
  const box = document.getElementById('manualBox');
  if (!box) return;
  try {
    const menu = await ownerApi('/categories');
    const products = menu.categories.flatMap((c) => c.products).filter((p) => p.available);
    const options = products.map((p) => `<option value="${p.id}">${esc(p.name)} — ${money(p.priceCents)}</option>`).join('');
    const itemRow = () => `<div class="manual-item row-actions" style="align-items:end">
      <label><small class="dim">Produto</small><br>
        <select class="inline-select" data-manual-product>${options}</select></label>
      <label><small class="dim">Qtd</small><br>
        <input class="mini-input" data-manual-qty type="number" min="1" max="50" value="1"></label>
      <span data-manual-addons></span>
      <button class="icon-btn" type="button" data-manual-remove>Remover</button>
    </div>`;
    box.innerHTML = `
    <div class="card">
      <h2>Lançar pedido manual</h2>
      <div id="manualError"></div>
      <div class="grid-2">
        <div class="field"><label>Nome do cliente</label><input id="manName" type="text" maxlength="80"></div>
        <div class="field"><label>WhatsApp do cliente</label><input id="manWhats" type="tel" maxlength="30" placeholder="(11) 99999-9999"></div>
        <div class="field"><label>Canal</label><select id="manChannel">
          <option value="telefone">Telefone</option><option value="balcao">Balcão</option><option value="whatsapp">WhatsApp</option>
        </select></div>
        <div class="field"><label>Entrega ou retirada</label><select id="manFulfillment">
          <option value="entrega">Entrega</option><option value="retirada">Retirada no balcão</option>
        </select></div>
        <div class="field"><label>Pagamento</label><select id="manPayment">
          <option value="dinheiro">Dinheiro</option><option value="pix">Pix</option><option value="cartao">Cartão</option>
        </select></div>
        <div class="field"><label>Endereço (se entrega)</label><input id="manAddress" type="text" maxlength="300"></div>
      </div>
      <div id="manualItems">${itemRow()}</div>
      <div class="row-actions">
        <button class="btn-ghost" id="manualAddItem" type="button">Adicionar item</button>
      </div>
      <div class="field" style="margin-top:12px">
        <label><input id="manFee" type="checkbox" checked style="width:auto">
        Cobrar taxa de serviço de R$ 0,99 (desmarque se não quiser cobrar neste pedido)</label>
      </div>
      <button class="btn" id="manualSubmit" type="button">Lançar pedido</button>
      <p><small class="dim">O preço é calculado pelo servidor a partir do cardápio.
      Pedido manual não gera cobrança automática nem mensagem automática de WhatsApp.</small></p>
    </div>`;
    const fillAddons = (row) => {
      const product = products.find((p) => p.id === Number(row.querySelector('[data-manual-product]').value));
      row.querySelector('[data-manual-addons]').innerHTML = product && product.addons.length
        ? product.addons.map((a) => `<span class="addon-qty">${esc(a.name)} (${money(a.priceCents)}) <input type="number" min="0" max="${a.maxQty}" value="0" data-manual-addon="${a.id}"></span>`).join('')
        : '';
    };
    const wireRow = (row) => {
      fillAddons(row);
      row.querySelector('[data-manual-product]').addEventListener('change', () => fillAddons(row));
      row.querySelector('[data-manual-remove]').addEventListener('click', () => row.remove());
    };
    box.querySelectorAll('.manual-item').forEach(wireRow);
    document.getElementById('manualAddItem').addEventListener('click', () => {
      const wrap = document.createElement('div');
      wrap.innerHTML = itemRow();
      const row = wrap.firstElementChild;
      document.getElementById('manualItems').appendChild(row);
      wireRow(row);
    });
    document.getElementById('manualSubmit').addEventListener('click', async () => {
      const errBox = document.getElementById('manualError');
      const items = [...box.querySelectorAll('.manual-item')].map((row) => ({
        productId: Number(row.querySelector('[data-manual-product]').value),
        qty: Number(row.querySelector('[data-manual-qty]').value) || 1,
        addons: [...row.querySelectorAll('[data-manual-addon]')]
          .map((input) => ({ addonId: Number(input.dataset.manualAddon), qty: Number(input.value) || 0 }))
          .filter((a) => a.qty > 0),
      }));
      try {
        await ownerApi('/orders/manual', {
          method: 'POST',
          body: {
            customerName: document.getElementById('manName').value.trim(),
            customerWhatsapp: document.getElementById('manWhats').value.trim(),
            channel: document.getElementById('manChannel').value,
            fulfillment: document.getElementById('manFulfillment').value,
            paymentMethod: document.getElementById('manPayment').value,
            address: document.getElementById('manAddress').value.trim(),
            includeServiceFee: document.getElementById('manFee').checked,
            items,
          },
        });
        state.manualOpen = false;
        renderOrders();
      } catch (err) { errBox.innerHTML = `<div class="error-box">${esc(err.message)}</div>`; }
    });
  } catch (err) {
    box.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
  }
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

/* ---------- salão: mesas e comandas ---------- */
function elapsedLabel(iso) {
  if (!iso) return '';
  const min = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`;
}
const TAB_PAYMENT_LABEL = { pix: 'Pix', dinheiro: 'Dinheiro', cartao: 'Cartão' };
async function renderSalao() {
  const box = document.getElementById('tabContent');
  try {
    const [salon, menu] = await Promise.all([ownerApi('/salon'), ownerApi('/categories')]);
    const products = menu.categories.flatMap((c) => c.products).filter((p) => p.available);
    const productOptions = products.map((p) => `<option value="${p.id}">${esc(p.name)} — ${money(p.priceCents)}</option>`).join('');
    const tableOptions = (selected) => `<option value="">Balcão (sem mesa)</option>` + salon.tables.map((t) =>
      `<option value="${t.id}" ${Number(selected) === t.id ? 'selected' : ''}>${esc(t.name)}${t.occupied ? ' (ocupada)' : ''}</option>`).join('');
    box.innerHTML = `
      <div class="topbar"><h1 style="font-size:20px">Salão — mesas e comandas</h1>
        <div class="row-actions" style="margin:0">
          <button class="btn" id="tabBalcao" type="button">Nova comanda de balcão</button>
          <button class="btn-ghost" id="refreshSalao" type="button">Atualizar</button>
        </div></div>
      ${salon.tables.length ? `<div class="salon-grid">${salon.tables.map((t) => `
        <div class="table-card ${t.occupied ? 'occupied' : ''}">
          <div class="order-head"><span class="big-name">${esc(t.name)}</span>
          <span class="state ${t.occupied ? 'busy' : 'free'}">${t.occupied ? 'Ocupada' : 'Livre'}</span></div>
          <p><small class="dim">${t.seats ? `${t.seats} lugares · ` : ''}${t.occupied
            ? `${t.openTabs} comanda(s) · ${money(t.openTotalCents)} em aberto`
            : 'Nenhuma comanda aberta'}</small></p>
          ${t.occupied ? `<p class="table-times">
            <span data-since="${esc(t.openedAt || '')}" data-prefix="no local há ">no local há ${elapsedLabel(t.openedAt)}</span> ·
            ${t.hasOrdered
              ? `<span data-since="${esc(t.lastOrderAt || '')}" data-prefix="último pedido há ">último pedido há ${elapsedLabel(t.lastOrderAt)}</span>`
              : `<span class="late" data-since="${esc(t.openedAt || '')}" data-prefix="sem pedido ainda · " data-alert-after="15">sem pedido ainda · ${elapsedLabel(t.openedAt)}</span>`}
          </p>` : ''}
          <div class="row-actions">
            <button class="btn" data-open-tab="${t.id}" type="button">Nova comanda</button>
            ${t.occupied ? '' : `<button class="btn-danger" data-del-table="${t.id}" type="button">Excluir mesa</button>`}
          </div>
        </div>`).join('')}</div>`
      : `<div class="card"><p>Esta loja ainda não tem mesas cadastradas.</p>
         <button class="btn" id="setupTables" type="button">Criar mesas 1 a 8</button></div>`}
      <div class="card"><h2>Nova mesa</h2>
        <form id="tableForm"><div class="grid-2">
          <div class="field"><label for="tableName">Nome/número</label>
            <input id="tableName" required maxlength="40" placeholder="Ex.: Mesa 9 ou Varanda 1"></div>
          <div class="field"><label for="tableSeats">Lugares</label>
            <input id="tableSeats" type="number" min="0" max="50" value="4"></div>
        </div><button class="btn-ghost" type="submit">Adicionar mesa</button></form></div>
      <h2>Comandas abertas (${salon.openTabs.length})</h2>
      ${salon.openTabs.length ? salon.openTabs.map((t) => `
      <div class="order-card">
        <div class="order-head"><strong>Comanda #${t.id} · ${esc(t.tableName || 'Balcão')}${t.customerName ? ` · ${esc(t.customerName)}` : ''}</strong>
        <span class="status-chip" data-since="${esc(t.openedAt)}" data-prefix="aberta há " data-alert-after="120">aberta há ${elapsedLabel(t.openedAt)}</span></div>
        <p class="table-times">${t.hasOrdered
          ? `<span data-since="${esc(t.lastItemAt || '')}" data-prefix="último pedido há ">último pedido há ${elapsedLabel(t.lastItemAt)}</span> · ${t.itemsCount} item(ns)`
          : `<span class="late" data-since="${esc(t.openedAt)}" data-prefix="sem pedido ainda · " data-alert-after="15">sem pedido ainda · ${elapsedLabel(t.openedAt)}</span>`}
        ${(Date.now() - new Date(t.openedAt).getTime()) > 2 * 3600 * 1000 ? ' · <strong class="late">comanda aberta há mais de 2h</strong>' : ''}</p>
        ${t.items.length ? `<div class="order-items">${t.items.map((i) => `
          <div>${i.qty}x ${esc(i.productName)}${i.addons.length ? ` (${i.addons.map((a) => `${a.qty}x ${esc(a.name)}`).join(', ')})` : ''}${i.note ? ` — ${esc(i.note)}` : ''} — ${money(i.lineTotalCents)}
          <button class="icon-btn" data-remove-item="${t.id}:${i.id}" type="button">Remover</button></div>`).join('')}</div>`
          : '<p><small class="dim">Nenhum item ainda.</small></p>'}
        <p><strong>Total: ${money(t.totalCents)}</strong></p>
        <form class="tab-add" data-add-item="${t.id}">
          <label>Produto <select name="productId" required>${productOptions}</select></label>
          <label>Qtd <input name="qty" type="number" min="1" max="50" value="1" style="width:70px"></label>
          <label>Observação <input name="note" maxlength="200" placeholder="Ex.: sem cebola"></label>
          <span data-addons></span>
          <button class="btn" type="submit">Adicionar item</button>
        </form>
        <div class="row-actions">
          <label><small class="dim">Transferir para</small>
            <select class="inline-select" data-transfer="${t.id}">${tableOptions(t.tableId)}</select></label>
          <button class="btn-ghost" data-do-transfer="${t.id}" type="button">Transferir</button>
          <label><small class="dim">Pagamento</small>
            <select class="inline-select" data-payment="${t.id}">
              <option value="pix">Pix</option><option value="dinheiro">Dinheiro</option><option value="cartao">Cartão</option>
            </select></label>
          <button class="btn" data-close-tab="${t.id}" data-total="${t.totalCents}" type="button">Fechar comanda</button>
          <button class="btn-danger" data-cancel-tab="${t.id}" type="button">Cancelar comanda</button>
        </div>
      </div>`).join('') : '<div class="card">Nenhuma comanda aberta. Abra uma comanda numa mesa ou no balcão.</div>'}
      <div class="card"><h2>Histórico de hoje</h2>
      ${salon.historyToday.length ? `<table><thead><tr><th>Comanda</th><th>Mesa</th><th>Cliente</th><th>Situação</th><th>Pagamento</th><th>Total</th></tr></thead>
        <tbody>${salon.historyToday.map((t) => `<tr><td>#${t.id}</td><td>${esc(t.tableName || 'Balcão')}</td><td>${esc(t.customerName || '—')}</td>
        <td>${t.status === 'fechada' ? 'Fechada' : 'Cancelada'}</td><td>${TAB_PAYMENT_LABEL[t.paymentMethod] || '—'}</td><td>${money(t.totalCents)}</td></tr>`).join('')}</tbody></table>`
        : '<p><small class="dim">Nenhuma comanda encerrada hoje.</small></p>'}
      </div>`;
    const guard = (fn) => async (e) => { try { await fn(e); } catch (err) { alert(err.message); } };
    document.getElementById('refreshSalao').addEventListener('click', renderSalao);
    const setupBtn = document.getElementById('setupTables');
    if (setupBtn) setupBtn.addEventListener('click', guard(async () => {
      await ownerApi('/tables/setup', { method: 'POST', body: { count: 8 } }); renderSalao();
    }));
    const openTab = async (tableId) => {
      const customerName = prompt('Nome do cliente (opcional):', '') || '';
      await ownerApi('/tabs', { method: 'POST', body: { tableId, customerName } });
      renderSalao();
    };
    document.getElementById('tabBalcao').addEventListener('click', guard(() => openTab(null)));
    box.querySelectorAll('[data-open-tab]').forEach((b) => b.addEventListener('click', guard(() => openTab(Number(b.dataset.openTab)))));
    box.querySelectorAll('[data-del-table]').forEach((b) => b.addEventListener('click', guard(async () => {
      if (!confirm('Excluir esta mesa?')) return;
      await ownerApi(`/tables/${b.dataset.delTable}`, { method: 'DELETE' }); renderSalao();
    })));
    document.getElementById('tableForm').addEventListener('submit', guard(async (e) => {
      e.preventDefault();
      await ownerApi('/tables', {
        method: 'POST',
        body: { name: document.getElementById('tableName').value, seats: Number(document.getElementById('tableSeats').value) || 0 },
      });
      renderSalao();
    }));
    const fillAddons = (form) => {
      const product = products.find((p) => p.id === Number(form.querySelector('[name=productId]').value));
      form.querySelector('[data-addons]').innerHTML = product && product.addons.length
        ? product.addons.map((a) => `<span class="addon-qty">${esc(a.name)} (${money(a.priceCents)}) <input type="number" min="0" max="${a.maxQty}" value="0" data-addon-qty="${a.id}"></span>`).join('')
        : '';
    };
    box.querySelectorAll('[data-add-item]').forEach((form) => {
      fillAddons(form);
      form.querySelector('[name=productId]').addEventListener('change', () => fillAddons(form));
      form.addEventListener('submit', guard(async (e) => {
        e.preventDefault();
        const addons = [...form.querySelectorAll('[data-addon-qty]')]
          .map((input) => ({ addonId: Number(input.dataset.addonQty), qty: Number(input.value) || 0 }))
          .filter((a) => a.qty > 0);
        await ownerApi(`/tabs/${form.dataset.addItem}/items`, {
          method: 'POST',
          body: {
            productId: Number(form.querySelector('[name=productId]').value),
            qty: Number(form.querySelector('[name=qty]').value) || 1,
            note: form.querySelector('[name=note]').value,
            addons,
          },
        });
        renderSalao();
      }));
    });
    box.querySelectorAll('[data-remove-item]').forEach((b) => b.addEventListener('click', guard(async () => {
      const [tabId, itemId] = b.dataset.removeItem.split(':');
      await ownerApi(`/tabs/${tabId}/items/${itemId}`, { method: 'DELETE' }); renderSalao();
    })));
    box.querySelectorAll('[data-do-transfer]').forEach((b) => b.addEventListener('click', guard(async () => {
      const select = box.querySelector(`[data-transfer="${b.dataset.doTransfer}"]`);
      await ownerApi(`/tabs/${b.dataset.doTransfer}/transfer`, {
        method: 'POST', body: { tableId: select.value === '' ? null : Number(select.value) },
      });
      renderSalao();
    })));
    box.querySelectorAll('[data-close-tab]').forEach((b) => b.addEventListener('click', guard(async () => {
      const paymentMethod = box.querySelector(`[data-payment="${b.dataset.closeTab}"]`).value;
      if (!confirm(`Fechar a comanda em ${money(Number(b.dataset.total))} no ${TAB_PAYMENT_LABEL[paymentMethod]}?`)) return;
      await ownerApi(`/tabs/${b.dataset.closeTab}/close`, { method: 'POST', body: { paymentMethod } });
      renderSalao();
    })));
    box.querySelectorAll('[data-cancel-tab]').forEach((b) => b.addEventListener('click', guard(async () => {
      if (!confirm('Cancelar esta comanda? Ela não entra no financeiro.')) return;
      await ownerApi(`/tabs/${b.dataset.cancelTab}/cancel`, { method: 'POST', body: {} });
      renderSalao();
    })));
  } catch (err) { tabError(err); }
}

/* ---------- financeiro ---------- */
const FINANCE_CATEGORIES = ['Ingredientes/Mercado', 'Equipe', 'Aluguel', 'Energia/Água', 'Gás', 'Embalagens', 'Marketing', 'Taxas', 'Outros'];
const FINANCE_SUGGESTIONS_UI = [
  'Quanto gastei a mais neste mês do que no mês passado?',
  'Qual foi meu maior gasto neste mês?',
  'Quanto faturei neste mês?',
  'Qual foi meu lucro neste mês?',
  'Qual é meu ticket médio?',
  'Quanto arrecadei de taxas de serviço?',
  'Qual o produto mais vendido?',
  'Me dá um resumo do mês',
  'O que está baixo no estoque?',
];
function monthOptions(selected) {
  const now = new Date();
  const opts = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    opts.push(`<option value="${value}" ${value === selected ? 'selected' : ''}>${label}</option>`);
  }
  return opts.join('');
}
function diffLabel(diffCents) {
  if (!diffCents) return 'igual';
  return `${diffCents > 0 ? '+' : '−'}${money(Math.abs(diffCents))}`;
}

async function renderFinance() {
  const box = document.getElementById('tabContent');
  try {
    if (!state.financeMonth) {
      const now = new Date();
      state.financeMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    }
    const month = state.financeMonth;
    const compare = state.financeCompare;
    const query = `?month=${month}${compare ? `&compare=${compare}` : ''}`;
    const [f, entriesData] = await Promise.all([
      ownerApi(`/finance${query}`),
      ownerApi(`/finance/entries?month=${month}`),
    ]);
    const s = f.summary;
    const cmp = f.comparison;
    const maxDaily = Math.max(1, ...f.daily.map((d) => d.totalCents));
    const maxCat = Math.max(1, ...s.expensesByCategory.map((c) => c.totalCents));
    box.innerHTML = `
      <div class="topbar"><h1 style="font-size:20px">Financeiro</h1>
        <div class="row-actions" style="margin:0;align-items:end">
          <label><small class="dim">Mês</small><br>
            <select class="inline-select" id="finMonth">${monthOptions(month)}</select></label>
          <label><small class="dim">Comparar com</small><br>
            <select class="inline-select" id="finCompare">${monthOptions(cmp.month)}</select></label>
        </div></div>
      <div class="stat-grid">
        <div class="stat"><div class="label">Faturamento do mês</div><div class="value">${money(s.revenueCents)}</div>
          <small class="dim">pedidos ${money(s.ordersRevenueCents)} · comandas ${money(s.tabsRevenueCents)}${s.manualIncomeCents ? ` · receitas ${money(s.manualIncomeCents)}` : ''}</small></div>
        <div class="stat"><div class="label">Despesas do mês</div><div class="value">${money(s.expensesCents)}</div>
          <small class="dim">${diffLabel(cmp.expensesDiffCents)} vs mês comparado</small></div>
        <div class="stat"><div class="label">Resultado</div><div class="value">${money(s.resultCents)}</div>
          <small class="dim">${diffLabel(cmp.resultDiffCents)} vs mês comparado</small></div>
        <div class="stat"><div class="label">Ticket médio</div><div class="value">${money(s.avgTicketCents)}</div>
          <small class="dim">${s.salesCount} vendas (${s.ordersCount} pedidos + ${s.tabsCount} comandas)</small></div>
        <div class="stat"><div class="label">Pedidos no mês</div><div class="value">${s.ordersCount}</div>
          <small class="dim">${f.pendingCount} aguardando confirmação</small></div>
        <div class="stat"><div class="label">Taxas de serviço</div><div class="value">${money(s.serviceFeesCents)}</div>
          <small class="dim">R$ 0,99 por pedido · entrega ${money(s.deliveryFeesCents)}</small></div>
      </div>
      <div class="card">
        <h2>Pergunte ao financeiro</h2>
        <p><small class="dim">Análise automática dos dados da sua loja — as respostas usam os
        pedidos, comandas e lançamentos registrados aqui, sem serviço externo.</small></p>
        <div id="finChat" class="fin-chat">
          ${state.financeChat.map((m) => `<div class="chat-msg ${m.role}">${esc(m.text)}</div>`).join('')
            || '<p><small class="dim">Ex.: “quanto gastei a mais neste mês do que no mês passado?”</small></p>'}
        </div>
        <div class="row-actions">
          ${FINANCE_SUGGESTIONS_UI.map((q) => `<button class="btn-ghost fin-suggestion" type="button" data-q="${esc(q)}">${esc(q)}</button>`).join('')}
        </div>
        <form id="finAskForm" class="row-actions" style="align-items:end">
          <input class="mini-input" id="finQuestion" type="text" maxlength="500"
            placeholder="Pergunte sobre gastos, faturamento, lucro…" style="flex:1;width:auto;min-width:220px">
          <button class="btn" type="submit">Perguntar</button>
        </form>
      </div>
      <div class="card">
        <h2>Despesas por categoria</h2>
        ${s.expensesByCategory.length ? s.expensesByCategory.map((c) => `
          <div class="cat-bar-row">
            <span>${esc(c.category)}</span>
            <span class="cat-bar"><span style="width:${Math.max(3, Math.round((c.totalCents / maxCat) * 100))}%"></span></span>
            <strong>${money(c.totalCents)}</strong>
          </div>`).join('')
          : '<p><small class="dim">Nenhuma despesa lançada neste mês.</small></p>'}
      </div>
      <div class="card">
        <h2>Comparativo com o mês escolhido</h2>
        <table><thead><tr><th>Categoria</th><th>Mês comparado</th><th>Este mês</th><th>Diferença</th></tr></thead>
        <tbody>
          ${cmp.categories.map((c) => `<tr><td>${esc(c.category)}</td><td>${money(c.compareCents)}</td>
            <td>${money(c.currentCents)}</td><td>${diffLabel(c.diffCents)}</td></tr>`).join('')
            || '<tr><td colspan="4"><small class="dim">Sem despesas nos dois meses.</small></td></tr>'}
          <tr><td><strong>Total de despesas</strong></td><td><strong>${money(cmp.summary.expensesCents)}</strong></td>
            <td><strong>${money(s.expensesCents)}</strong></td><td><strong>${diffLabel(cmp.expensesDiffCents)}</strong></td></tr>
          <tr><td><strong>Faturamento</strong></td><td><strong>${money(cmp.summary.revenueCents)}</strong></td>
            <td><strong>${money(s.revenueCents)}</strong></td><td><strong>${diffLabel(cmp.revenueDiffCents)}</strong></td></tr>
        </tbody></table>
      </div>
      <div class="card">
        <h2>Lançamentos do mês</h2>
        <div id="finEntryError"></div>
        <form id="finEntryForm">
          <input type="hidden" id="entryId" value="">
          <div class="grid-2">
            <div class="field"><label>Tipo</label><select id="entryKind">
              <option value="despesa">Despesa</option><option value="receita">Receita</option></select></div>
            <div class="field"><label>Categoria</label>
              <input id="entryCategory" type="text" maxlength="60" list="finCategories" placeholder="Ex.: Ingredientes/Mercado">
              <datalist id="finCategories">${FINANCE_CATEGORIES.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></div>
            <div class="field"><label>Descrição</label><input id="entryDescription" type="text" maxlength="200" placeholder="Ex.: compra no atacadão"></div>
            <div class="field"><label>Valor (R$)</label><input id="entryAmount" type="text" inputmode="decimal" placeholder="0,00"></div>
            <div class="field"><label>Data</label><input id="entryDate" type="date"></div>
          </div>
          <div class="row-actions">
            <button class="btn" type="submit" id="entrySave">Adicionar lançamento</button>
            <button class="btn-ghost" type="button" id="entryCancelEdit" hidden>Cancelar edição</button>
          </div>
        </form>
        <table><thead><tr><th>Data</th><th>Tipo</th><th>Categoria</th><th>Descrição</th><th>Valor</th><th></th></tr></thead>
        <tbody>
          ${entriesData.entries.map((e) => `<tr>
            <td>${esc(e.entryDate.split('-').reverse().join('/'))}</td>
            <td>${e.kind === 'receita' ? 'Receita' : 'Despesa'}</td>
            <td>${esc(e.category)}</td>
            <td>${esc(e.description)}${e.source === 'lista_mercado' ? ' <small class="dim">(lista de mercado)</small>' : ''}</td>
            <td>${e.kind === 'receita' ? '+' : '−'}${money(e.amountCents)}</td>
            <td>
              <button class="icon-btn" type="button" data-edit-entry="${e.id}">Editar</button>
              <button class="icon-btn" type="button" data-del-entry="${e.id}">Excluir</button>
            </td></tr>`).join('')
            || '<tr><td colspan="6"><small class="dim">Nenhum lançamento neste mês.</small></td></tr>'}
        </tbody></table>
      </div>
      <div class="stat-grid">
        <div class="stat"><div class="label">Hoje</div><div class="value">${money(f.todayCents)}</div><small class="dim">${f.todayOrders} vendas (pedidos + comandas)</small></div>
        <div class="stat"><div class="label">Últimos 7 dias</div><div class="value">${money(f.weekCents)}</div><small class="dim">${f.weekOrders} vendas</small></div>
        <div class="stat"><div class="label">Últimos 30 dias</div><div class="value">${money(f.monthCents)}</div><small class="dim">${f.monthOrders} vendas</small></div>
      </div>
      ${f.salonTodayCount ? `<div class="notice-box">Salão hoje: ${money(f.salonTodayCents)} em ${f.salonTodayCount} comanda(s) fechada(s) — já incluído nos totais acima.</div>` : ''}
      <div class="card">
        <h2>Últimos 7 dias</h2>
        <div class="bars">${f.daily.map((d) => `<div class="bar-wrap"><div class="bar" style="height:${Math.max(3, Math.round((d.totalCents / maxDaily) * 110))}px"></div>${esc(d.day)}<br>${money(d.totalCents)}</div>`).join('')}</div>
      </div>
      <div class="card">
        <h2>Mais vendidos no mês</h2>
        ${s.topProducts.length ? `<table><thead><tr><th>Produto</th><th>Quantidade</th><th>Total</th></tr></thead><tbody>
          ${s.topProducts.map((t) => `<tr><td>${esc(t.name)}</td><td>${t.qty}</td><td>${money(t.totalCents)}</td></tr>`).join('')}</tbody></table>`
          : '<p><small class="dim">Sem vendas neste mês.</small></p>'}
      </div>`;

    document.getElementById('finMonth').addEventListener('change', (e) => {
      state.financeMonth = e.target.value;
      renderFinance();
    });
    document.getElementById('finCompare').addEventListener('change', (e) => {
      state.financeCompare = e.target.value;
      renderFinance();
    });

    const ask = async (question) => {
      if (!question.trim()) return;
      state.financeChat.push({ role: 'user', text: question });
      renderFinanceChatOnly();
      try {
        const data = await ownerApi('/finance/ask', { method: 'POST', body: { question } });
        state.financeChat.push({ role: 'assistant', text: data.answer });
      } catch (err) {
        state.financeChat.push({ role: 'assistant', text: err.message });
      }
      renderFinanceChatOnly();
    };
    const renderFinanceChatOnly = () => {
      const chat = document.getElementById('finChat');
      if (!chat) return;
      chat.innerHTML = state.financeChat.map((m) => `<div class="chat-msg ${m.role}">${esc(m.text)}</div>`).join('');
      chat.scrollTop = chat.scrollHeight;
    };
    box.querySelectorAll('.fin-suggestion').forEach((btn) => btn.addEventListener('click', () => ask(btn.dataset.q)));
    document.getElementById('finAskForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('finQuestion');
      const question = input.value;
      input.value = '';
      ask(question);
    });

    const entryForm = document.getElementById('finEntryForm');
    document.getElementById('entryDate').value = new Date().toISOString().slice(0, 10);
    entryForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('entryId').value;
      const body = {
        kind: document.getElementById('entryKind').value,
        category: document.getElementById('entryCategory').value.trim() || 'Outros',
        description: document.getElementById('entryDescription').value.trim(),
        amountCents: centsFromInput(document.getElementById('entryAmount').value),
        entryDate: document.getElementById('entryDate').value,
      };
      try {
        if (id) await ownerApi(`/finance/entries/${id}`, { method: 'PUT', body });
        else await ownerApi('/finance/entries', { method: 'POST', body });
        renderFinance();
      } catch (err) {
        document.getElementById('finEntryError').innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
      }
    });
    document.getElementById('entryCancelEdit').addEventListener('click', renderFinance);
    box.querySelectorAll('[data-edit-entry]').forEach((btn) => btn.addEventListener('click', () => {
      const entry = entriesData.entries.find((e) => e.id === Number(btn.dataset.editEntry));
      if (!entry) return;
      document.getElementById('entryId').value = entry.id;
      document.getElementById('entryKind').value = entry.kind;
      document.getElementById('entryCategory').value = entry.category;
      document.getElementById('entryDescription').value = entry.description;
      document.getElementById('entryAmount').value = inputFromCents(entry.amountCents);
      document.getElementById('entryDate').value = entry.entryDate;
      document.getElementById('entrySave').textContent = 'Salvar alterações';
      document.getElementById('entryCancelEdit').hidden = false;
      entryForm.scrollIntoView({ behavior: 'smooth' });
    }));
    box.querySelectorAll('[data-del-entry]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!confirm('Excluir este lançamento?')) return;
      await ownerApi(`/finance/entries/${btn.dataset.delEntry}`, { method: 'DELETE' });
      renderFinance();
    }));
  } catch (err) { tabError(err); }
}

/* ---------- estoque ---------- */
async function renderInventory() {
  const box = document.getElementById('tabContent');
  try {
    const { items } = await ownerApi('/inventory');
    const lowCount = items.filter((i) => i.low).length;
    const stockValue = items.reduce((sum, i) => sum + Math.round((i.costCents || 0) * i.qty), 0);
    box.innerHTML = `
      <div class="card">
        <h2>Estoque</h2>
        ${lowCount ? `<div class="notice-box">${lowCount} item(ns) no nível mínimo ou abaixo dele.
          <button class="btn-ghost" id="invToList" type="button">Enviar itens em falta para a lista de mercado</button></div>` : ''}
        <div class="row-actions">
          <input class="mini-input" id="invName" type="text" maxlength="80" placeholder="Item" style="width:200px">
          <input class="mini-input" id="invQty" type="number" step="any" placeholder="Qtd">
          <input class="mini-input" id="invUnit" type="text" maxlength="10" placeholder="un" style="width:70px">
          <input class="mini-input" id="invMin" type="number" step="any" placeholder="Mínimo">
          <input class="mini-input" id="invCost" type="text" inputmode="decimal" placeholder="Custo un. R$" style="width:110px">
          <button class="btn" id="invAdd" type="button">Adicionar</button>
        </div>
        <div id="invError"></div>
        <table><thead><tr><th>Item</th><th>Quantidade</th><th>Mínimo</th><th>Custo unitário</th><th>Valor em estoque</th><th></th></tr></thead><tbody>
          ${items.map((i) => `<tr>
            <td>${esc(i.name)}${i.low ? ' <span class="low">· em falta</span>' : ''}</td>
            <td><button class="icon-btn" type="button" data-adjust="${i.id}:-1">−</button> <strong>${i.qty}</strong> ${esc(i.unit)} <button class="icon-btn" type="button" data-adjust="${i.id}:1">+</button></td>
            <td>${i.minQty} ${esc(i.unit)}</td>
            <td><input class="mini-input" type="text" inputmode="decimal" data-cost="${i.id}" value="${inputFromCents(i.costCents)}" style="width:90px"></td>
            <td>${money(Math.round((i.costCents || 0) * i.qty))}</td>
            <td><button class="icon-btn" type="button" data-del-inv="${i.id}">Excluir</button></td>
          </tr>`).join('') || '<tr><td colspan="6"><small class="dim">Nenhum item de estoque.</small></td></tr>'}
        </tbody></table>
        <p><small class="dim">Valor total estimado em estoque: <strong>${money(stockValue)}</strong>
        (quantidade × custo unitário). Compras pela lista de mercado atualizam o custo sozinhas.</small></p>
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
            costCents: centsFromInput(document.getElementById('invCost').value),
          },
        });
        renderInventory();
      } catch (err) { document.getElementById('invError').innerHTML = `<div class="error-box">${esc(err.message)}</div>`; }
    });
    const toList = document.getElementById('invToList');
    if (toList) toList.addEventListener('click', async () => {
      const result = await ownerApi('/shopping/from-low-stock', { method: 'POST' });
      alert(result.added ? `${result.added} item(ns) adicionado(s) à lista de mercado.` : 'Os itens em falta já estão na lista.');
    });
    box.querySelectorAll('[data-adjust]').forEach((btn) => btn.addEventListener('click', async () => {
      const [id, delta] = btn.dataset.adjust.split(':');
      await ownerApi(`/inventory/${id}/adjust`, { method: 'POST', body: { delta: Number(delta) } });
      renderInventory();
    }));
    box.querySelectorAll('[data-cost]').forEach((input) => input.addEventListener('change', async () => {
      const item = items.find((i) => i.id === Number(input.dataset.cost));
      await ownerApi(`/inventory/${item.id}`, {
        method: 'PUT',
        body: { name: item.name, qty: item.qty, unit: item.unit, minQty: item.minQty, costCents: centsFromInput(input.value) },
      });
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
    const pending = items.filter((i) => !i.bought);
    const bought = items.filter((i) => i.bought);
    const estimatedTotal = pending.reduce((sum, i) => sum + (i.estimatedPriceCents || 0), 0);
    const paidTotal = bought.reduce((sum, i) => sum + (i.paidPriceCents || 0), 0);
    box.innerHTML = `
      <div class="card">
        <h2>Lista de mercado</h2>
        <div class="stat-grid">
          <div class="stat"><div class="label">Estimado (a comprar)</div><div class="value">${money(estimatedTotal)}</div><small class="dim">${pending.length} item(ns)</small></div>
          <div class="stat"><div class="label">Pago (comprado)</div><div class="value">${money(paidTotal)}</div><small class="dim">${bought.length} item(ns)</small></div>
        </div>
        <div class="row-actions">
          <input class="mini-input" id="shopName" type="text" maxlength="80" placeholder="Item" style="width:200px">
          <input class="mini-input" id="shopQty" type="number" step="any" placeholder="Qtd">
          <input class="mini-input" id="shopUnit" type="text" maxlength="10" placeholder="un" style="width:70px">
          <input class="mini-input" id="shopEstimated" type="text" inputmode="decimal" placeholder="Estimado R$" style="width:110px">
          <button class="btn" id="shopAdd" type="button">Adicionar</button>
          <button class="btn-ghost" id="shopFromStock" type="button">Adicionar itens em falta do estoque</button>
        </div>
        <div id="shopError"></div>
        <table><thead><tr><th>Item</th><th>Quantidade</th><th>Estimado</th><th>Pago / comprar</th><th></th></tr></thead><tbody>
          ${items.map((i) => `<tr>
            <td style="${i.bought ? 'text-decoration:line-through;color:var(--ink-dim)' : ''}">${esc(i.name)}
              ${i.bought ? `<br><small class="dim">comprado${i.boughtAt ? ` em ${new Date(i.boughtAt).toLocaleDateString('pt-BR')}` : ''}</small>` : ''}</td>
            <td>${i.qty} ${esc(i.unit)}</td>
            <td>${i.estimatedPriceCents ? money(i.estimatedPriceCents) : '—'}</td>
            <td>${i.bought
              ? `<strong>${money(i.paidPriceCents)}</strong>
                 <button class="icon-btn" type="button" data-unbuy="${i.id}">Desfazer</button>`
              : `<input class="mini-input" type="text" inputmode="decimal" data-paid="${i.id}"
                   placeholder="Pago R$" value="${i.estimatedPriceCents ? inputFromCents(i.estimatedPriceCents) : ''}" style="width:100px">
                 <label class="check-inline"><input type="checkbox" data-gen-expense="${i.id}" checked> gerar despesa</label>
                 <label class="check-inline"><input type="checkbox" data-add-stock="${i.id}" checked> entrar no estoque</label>
                 <button class="btn" type="button" data-buy="${i.id}" style="padding:8px 14px">Comprado</button>`}
            </td>
            <td><button class="icon-btn" type="button" data-del-shop="${i.id}">Excluir</button></td>
          </tr>`).join('') || '<tr><td colspan="5"><small class="dim">Lista vazia.</small></td></tr>'}
        </tbody></table>
        <p><small class="dim">Ao marcar como comprado com preço pago, a despesa entra no financeiro
        (categoria Ingredientes/Mercado) e a quantidade entra no estoque com o custo unitário calculado.</small></p>
      </div>`;
    document.getElementById('shopAdd').addEventListener('click', async () => {
      try {
        await ownerApi('/shopping', {
          method: 'POST',
          body: {
            name: document.getElementById('shopName').value.trim(),
            qty: Number(document.getElementById('shopQty').value) || 1,
            unit: document.getElementById('shopUnit').value.trim() || 'un',
            estimatedPriceCents: centsFromInput(document.getElementById('shopEstimated').value),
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
    box.querySelectorAll('[data-buy]').forEach((btn) => btn.addEventListener('click', async () => {
      const id = btn.dataset.buy;
      try {
        await ownerApi(`/shopping/${id}/buy`, {
          method: 'POST',
          body: {
            paidPriceCents: centsFromInput(box.querySelector(`[data-paid="${id}"]`).value),
            generateExpense: box.querySelector(`[data-gen-expense="${id}"]`).checked,
            addToStock: box.querySelector(`[data-add-stock="${id}"]`).checked,
          },
        });
        renderShopping();
      } catch (err) { document.getElementById('shopError').innerHTML = `<div class="error-box">${esc(err.message)}</div>`; }
    }));
    box.querySelectorAll('[data-unbuy]').forEach((btn) => btn.addEventListener('click', async () => {
      const item = items.find((i) => i.id === Number(btn.dataset.unbuy));
      await ownerApi(`/shopping/${item.id}`, { method: 'PUT', body: { ...item, bought: false } });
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
