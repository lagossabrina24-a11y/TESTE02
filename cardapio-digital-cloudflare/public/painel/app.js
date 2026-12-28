'use strict';
/* Painel do dono com menu lateral: pedidos (lançamento manual), financeiro
   com IA, mesas e comandas, produtos, categorias, adicionais, estoque,
   lista de mercado, avaliações, personalização (tema, layout,
   logo e QR Code), importar cardápio por foto e configurações. */

const app = document.getElementById('app');
const state = {
  store: null, tab: 'inicio', ordersTimer: null, tickTimer: null, config: null,
  manualOpen: false, financeMonth: null, financeCompare: null, financeChat: [],
  pendingProductId: null, visita: 0,
};

/* "1 item", "2 itens" */
const qtos = (n, um, varios = `${um}s`) => `${n} ${Number(n) === 1 ? um : varios}`;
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
/* foto enviada pelo dono; as de exemplo só entram se não houver montagem */
function fotoDoDono(p) { return /^upload:/.test(p.image || ''); }
async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      credentials: 'same-origin',
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new Error('Sem conexão no momento. Confira a internet e tente de novo.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'Algo deu errado. Tente de novo.');
    err.code = data.code;
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}
/* ---------- dados guardados entre as abas ----------
   Leitura já feita aparece na hora e é conferida no servidor por trás;
   se algo mudou, a aba se atualiza sozinha (nunca em cima de um campo que
   o dono está preenchendo). Qualquer gravação esvazia tudo. */
const guardado = new Map(); // caminho -> { data, texto, em }
const pedindo = new Map();  // leitura em andamento, para não pedir duas vezes
const FRESCO_MS = 4000;
let versaoDados = 0;
function esquecerDados() { guardado.clear(); pedindo.clear(); versaoDados++; }
function buscarNoServidor(path) {
  if (pedindo.has(path)) return pedindo.get(path);
  const versao = versaoDados;
  const p = api(`/api/owner/${state.store.id}${path}`).then((data) => {
    if (versao === versaoDados) guardado.set(path, { data, texto: JSON.stringify(data), em: Date.now() });
    return data;
  }).finally(() => { if (pedindo.get(path) === p) pedindo.delete(path); });
  pedindo.set(path, p);
  return p;
}
function editando() {
  const el = document.activeElement; const box = document.getElementById('tabContent');
  return state.manualOpen || !!document.querySelector('.modal-overlay')
    || !!(el && box && box.contains(el) && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
    || !!(box && box.dataset.mexido);
}
const nuncaTermina = new Promise(() => {});
function ownerApi(path, opts) {
  if (opts && opts.method && opts.method !== 'GET') {
    esquecerDados();
    return api(`/api/owner/${state.store.id}${path}`, opts).finally(esquecerDados);
  }
  const visita = state.visita;
  /* o dono já foi para outra aba: a resposta atrasada não desenha nada */
  const seAinda = (data) => (visita === state.visita ? structuredClone(data) : nuncaTermina);
  const temos = guardado.get(path);
  if (!temos) return buscarNoServidor(path).then(seAinda, (err) => { if (visita !== state.visita) return nuncaTermina; throw err; });
  if (Date.now() - temos.em > FRESCO_MS) {
    buscarNoServidor(path).then((data) => {
      if (visita === state.visita && JSON.stringify(data) !== temos.texto && !editando()) desenharAba();
    }).catch((err) => { if (err.status === 401 && visita === state.visita) tabError(err); });
  }
  return Promise.resolve(structuredClone(temos.data));
}

/* ---------- modal próprio (sem confirm/alert/prompt nativos) ----------
   A confirmação nativa do navegador não aparece para automação e
   trava fluxos como a limpeza de itens; este modal vive dentro do
   painel, é tocável no celular e mantém a proteção contra exclusão
   acidental (foco inicial no botão de voltar nas ações destrutivas). */
function painelModal({ message, confirmLabel = 'Confirmar', cancelLabel = 'Voltar', danger = false, okOnly = false, input = null }) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box" role="dialog" aria-modal="true" aria-label="${esc(message)}">
        <p class="modal-message">${esc(message)}</p>
        ${input ? `<input class="modal-input" type="text" value="${esc(input.value || '')}" ${input.readonly ? 'readonly' : ''} aria-label="${esc(message)}">` : ''}
        <div class="modal-actions">
          ${okOnly ? '' : `<button type="button" class="btn-ghost modal-cancel">${esc(cancelLabel)}</button>`}
          <button type="button" class="${danger ? 'btn-danger modal-danger' : 'btn'} modal-confirm">${esc(confirmLabel)}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const inputEl = overlay.querySelector('.modal-input');
    const confirmBtn = overlay.querySelector('.modal-confirm');
    const cancelBtn = overlay.querySelector('.modal-cancel');
    const done = (value) => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(value); };
    const cancelValue = input ? null : false;
    const onKey = (e) => {
      if (e.key === 'Escape') done(cancelValue);
      if (e.key === 'Enter' && inputEl && document.activeElement === inputEl) done(inputEl.value);
    };
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) done(cancelValue); });
    if (cancelBtn) cancelBtn.addEventListener('click', () => done(cancelValue));
    confirmBtn.addEventListener('click', () => done(input ? inputEl.value : true));
    if (inputEl) { inputEl.focus(); inputEl.select(); }
    else if (danger && cancelBtn) cancelBtn.focus();
    else confirmBtn.focus();
  });
}
function confirmarModal(message, confirmLabel = 'Confirmar', danger = false) {
  return painelModal({ message, confirmLabel, danger });
}
function avisoModal(message) {
  return painelModal({ message, confirmLabel: 'Entendi', okOnly: true });
}
function entradaModal(message, value = '', readonly = false) {
  return painelModal({ message, confirmLabel: readonly ? 'Fechar' : 'Confirmar', input: { value, readonly } });
}

/* ---------- autenticação ---------- */
function renderAuth(mode = 'login') {
  clearInterval(state.ordersTimer);
  const isRegister = mode === 'register';
  const isFirst = mode === 'first';
  app.innerHTML = `
    <div class="card entrada">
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

/* ---------- painel: menu lateral + topo com abrir/fechar ---------- */
/* As 13 telas continuam existindo (e com o mesmo endereço), agrupadas em
   sete áreas: cada área abre a primeira tela e mostra as outras no topo. */
const TABS = [
  ['inicio', 'Início'], ['pedidos', 'Pedidos'], ['financeiro', 'Financeiro'], ['salao', 'Mesas e comandas'],
  ['produtos', 'Produtos'], ['categorias', 'Categorias'], ['adicionais', 'Adicionais'],
  ['estoque', 'Estoque'], ['mercado', 'Lista de mercado'], ['avaliacoes', 'Avaliações'],
  ['personalizacao', 'Personalização'],
  ['importar', 'Importar Cardápio'], ['configuracoes', 'Configurações'],
];
const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const AREAS = [
  { id: 'hoje', cor: 'piscina', nome: 'Início', telas: ['inicio'], icone: svg('<path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/>') },
  { id: 'pedidos', cor: 'goiaba', nome: 'Pedidos', telas: ['pedidos'], icone: svg('<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9.5 8h5M9.5 12h5"/>') },
  { id: 'cardapio', cor: 'manga', nome: 'Cardápio', telas: ['produtos', 'categorias', 'adicionais', 'importar'], icone: svg('<path d="M7 3v7a2 2 0 0 0 4 0V3M9 12v9M16 3c-2 1.5-3 4-3 7 0 2 1 3 3 3v8"/>') },
  { id: 'salao', cor: 'menta', nome: 'Mesas', telas: ['salao'], icone: svg('<path d="M3 9h18M5 9l1.5 11M19 9l-1.5 11M12 9v11"/>') },
  { id: 'estoque', cor: 'lilas', nome: 'Estoque', telas: ['estoque', 'mercado'], icone: svg('<path d="m4 8 8-4 8 4v8l-8 4-8-4z"/><path d="m4 8 8 4 8-4M12 12v8"/>') },
  { id: 'financeiro', cor: 'piscina', nome: 'Financeiro', telas: ['financeiro'], icone: svg('<path d="M4 20V10M10 20V4M16 20v-8M21 20H3"/>') },
  { id: 'avaliacoes', cor: 'manga', nome: 'Avaliações', telas: ['avaliacoes'], icone: svg('<path d="m12 4 2.5 5 5.5.8-4 3.9 1 5.5-5-2.6-5 2.6 1-5.5-4-3.9 5.5-.8z"/>') },
  { id: 'loja', cor: 'goiaba', nome: 'Minha loja', telas: ['personalizacao', 'configuracoes'], icone: svg('<path d="M4 9 5.5 4h13L20 9M4 9v11h16V9M4 9a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0A2.7 2.7 0 0 0 20 9M10 20v-5h4v5"/>') },
];
const areaDa = (tab) => AREAS.find((a) => a.telas.includes(tab)) || AREAS[0];
const nomeDaTela = (id) => (TABS.find(([t]) => t === id) || [])[1] || '';
/* No celular: quatro áreas ao alcance do polegar e o resto em "Mais". */
const BARRA_CELULAR = ['hoje', 'pedidos', 'cardapio', 'salao'];

/* Salva configurações da loja (tema, layout, logo, abrir/fechar)
   e atualiza o estado local com a resposta do servidor. */
async function saveSettings(partial) {
  const data = await ownerApi('/store/settings', { method: 'PUT', body: partial });
  state.store = data.store;
  applyDashboardTheme(state.store);
  return data.settings;
}

/* Tema da dashboard (só este painel; o cardápio do cliente tem o tema
   dele na mesma aba Personalização). Escuro/claro + cor de destaque por
   loja, salvos no servidor e aplicados via variáveis CSS. O texto sobre
   a cor de destaque e a variação legível dela são calculados aqui para
   manter contraste nos dois temas, mesmo com cor escolhida à mão. */
const DASHBOARD_ACCENTS_UI = [
  ['#ff7a1a', 'Padrão (cobalto)'], ['#f97316', 'Laranja'], ['#7c3aed', 'Roxo'],
  ['#dc2626', 'Vermelho'], ['#16a34a', 'Verde'], ['#db2777', 'Rosa'],
  ['#d97706', 'Âmbar'], ['#0891b2', 'Ciano'],
];
function hexToRgb(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex(rgb) {
  return `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}
function luminance(rgb) {
  const f = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
}
function mixRgb(rgb, target, amount) {
  return rgb.map((v, i) => v + (target[i] - v) * amount);
}
function applyDashboardTheme(store) {
  const root = document.documentElement;
  const theme = store && store.dashboardTheme === 'claro' ? 'claro' : 'escuro';
  /* '#ff7a1a' é o valor gravado em loja que nunca escolheu cor: usa a da plataforma */
  let accent = store && hexToRgb(store.dashboardAccent) ? store.dashboardAccent.toLowerCase() : '#ff7a1a';
  if (accent === '#ff7a1a') accent = '#3b46f1';
  root.dataset.dashboardTheme = theme;
  const rgb = hexToRgb(accent);
  /* Texto sobre a cor de destaque: preto ou branco, o de maior contraste. */
  const onAccent = luminance(rgb) > 0.32 ? '#1c0f04' : '#ffffff';
  /* Variação legível como texto (valores, destaques): clareia no escuro e
     escurece no claro até sair da zona de baixo contraste. */
  let readable = rgb;
  for (let i = 0; i < 8; i++) {
    const lum = luminance(readable);
    if (theme === 'escuro' && lum >= 0.22) break;
    if (theme === 'claro' && lum <= 0.18) break;
    readable = mixRgb(readable, theme === 'escuro' ? [255, 255, 255] : [0, 0, 0], 0.18);
  }
  root.style.setProperty('--accent', accent);
  root.style.setProperty('--accent-2', rgbToHex(readable));
  root.style.setProperty('--accent-deep', rgbToHex(mixRgb(rgb, [0, 0, 0], 0.16)));
  root.style.setProperty('--on-accent', onAccent);
}

/* Carrega biblioteca externa sob demanda (QR Code, OCR) — só quando o
   dono abre a função, como a montagem do cardápio do cliente. */
const loadedScripts = {};
function loadScriptOnce(src) {
  if (!loadedScripts[src]) {
    loadedScripts[src] = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = () => { delete loadedScripts[src]; reject(new Error('Não foi possível carregar a biblioteca. Verifique a internet e tente de novo.')); };
      document.head.appendChild(script);
    });
  }
  return loadedScripts[src];
}

function botaoDaArea(a, classe) {
  const ativa = areaDa(state.tab).id === a.id;
  return `<button class="${classe} cor-${a.cor} ${ativa ? 'active' : ''}" type="button" data-area="${a.id}" ${ativa ? 'aria-current="page"' : ''}><i class="area-icone">${a.icone}</i><span>${a.nome}</span>${a.id === 'pedidos' ? '<b class="badge" data-novos hidden></b>' : ''}</button>`;
}
function renderPanel() {
  const s = state.store;
  applyDashboardTheme(s);
  const open = !!s.isOpen;
  app.innerHTML = `
    <div class="layout">
      <aside class="sidebar" id="sidebar" aria-label="Menu do painel">
        <div class="sidebar-store">
          ${s.logoUrl ? `<img class="sidebar-logo" src="${esc(s.logoUrl)}" alt="">` : `<span class="sidebar-logo iniciais" aria-hidden="true">${esc((s.name || '•').trim()[0].toUpperCase())}</span>`}
          <div><strong>${esc(s.name)}</strong><small class="dim">/${esc(s.slug)}</small></div>
        </div>
        <nav class="sidebar-nav">${AREAS.map((a) => botaoDaArea(a, 'nav-item')).join('')}</nav>
        <a class="nav-item nav-link" href="/loja/${esc(s.slug)}" target="_blank" rel="noopener">${svg('<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>')}<span>Ver cardápio</span></a>
        <button class="nav-item nav-sair" id="logout" type="button">${svg('<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h9"/>')}<span>Sair</span></button>
      </aside>
      <div class="content">
        <header class="topbar principal">
          <div><h1 id="tituloTela">${esc(tituloDaTela())}</h1><p class="data-hoje">${new Date().toLocaleDateString('pt-BR', { weekday: 'long' }).replace('-feira', '')}, ${new Date().toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' })}</p></div>
          <label class="open-toggle" title="Abrir ou fechar a loja para pedidos do cliente">
            <span id="openLabel" class="${open ? 'is-open' : 'is-closed'}">${open ? 'Loja aberta' : 'Loja fechada'}</span>
            <input type="checkbox" id="openSwitch" ${open ? 'checked' : ''} aria-label="Loja aberta para pedidos">
            <span class="switch" aria-hidden="true"></span>
          </label>
        </header>
        <nav class="subtelas" id="subtelas" aria-label="Partes desta área"></nav>
        <div id="tabContent"><div class="loading">Carregando…</div></div>
      </div>
    </div>
    <nav class="barra-celular" aria-label="Menu">
      ${BARRA_CELULAR.map((id) => botaoDaArea(AREAS.find((a) => a.id === id), 'barra-item')).join('')}
      <button class="barra-item ${BARRA_CELULAR.includes(areaDa(state.tab).id) ? '' : 'active'}" type="button" id="abrirMais" aria-expanded="false">${svg('<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>')}<span>Mais</span></button>
    </nav>
    <div class="mais-fundo" id="maisFundo" hidden>
      <div class="mais-folha" role="dialog" aria-label="Mais opções">
        ${AREAS.filter((a) => !BARRA_CELULAR.includes(a.id)).map((a) => botaoDaArea(a, 'nav-item')).join('')}
        <a class="nav-item nav-link" href="/loja/${esc(s.slug)}" target="_blank" rel="noopener">${svg('<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>')}<span>Ver cardápio</span></a>
        <button class="nav-item nav-sair" type="button" id="logoutMais">${svg('<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h9"/>')}<span>Sair</span></button>
      </div>
    </div>`;

  const mais = document.getElementById('maisFundo');
  const abrirMais = document.getElementById('abrirMais');
  const mostrarMais = (sim) => { mais.hidden = !sim; abrirMais.setAttribute('aria-expanded', String(sim)); };
  abrirMais.addEventListener('click', () => mostrarMais(mais.hidden));
  mais.addEventListener('click', (e) => { if (e.target === mais || e.target.closest('[data-area]')) mostrarMais(false); });
  document.getElementById('logoutMais').addEventListener('click', () => document.getElementById('logout').click());
  desenharSubtelas();
  mostrarNovos(state.novos || 0);
  document.getElementById('logout').addEventListener('click', async () => {
    await enviarTudo();
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    esquecerDados();
    state.store = null; state.tab = 'inicio';
    history.replaceState(null, '', location.pathname);
    applyDashboardTheme(null);
    renderAuth('login');
  });
  app.querySelectorAll('[data-area]').forEach((btn) => {
    const primeira = AREAS.find((a) => a.id === btn.dataset.area).telas[0];
    btn.addEventListener('click', () => irPara(primeira));
    /* o dedo ou o mouse chegou no botão: já vai buscando */
    btn.addEventListener('pointerenter', () => adiantar(primeira));
    btn.addEventListener('pointerdown', () => adiantar(primeira));
  });
  /* Abrir/fechar: imposto no servidor — loja fechada recusa pedido do
     cliente (409); pedido manual do dono continua permitido. */
  document.getElementById('openSwitch').addEventListener('change', async (event) => {
    const wanted = event.target.checked;
    event.target.disabled = true;
    try {
      await saveSettings({ isOpen: wanted });
      renderPanel();
    } catch (err) {
      event.target.checked = !wanted;
      event.target.disabled = false;
      await avisoModal(err.message);
    }
  });
  desenharAba();
  adiantarTudo();
}

function tituloDaTela() {
  const a = areaDa(state.tab);
  return a.telas.length > 1 ? a.nome : nomeDaTela(state.tab);
}
function desenharSubtelas() {
  const caixa = document.getElementById('subtelas'); if (!caixa) return;
  const { telas } = areaDa(state.tab); caixa.hidden = telas.length < 2;
  caixa.innerHTML = telas.length < 2 ? '' : telas.map((t) => `<button type="button" class="subtela ${t === state.tab ? 'active' : ''}" data-tab="${t}" ${t === state.tab ? 'aria-current="page"' : ''}>${nomeDaTela(t)}</button>`).join('');
  caixa.querySelectorAll('[data-tab]').forEach((b) => {
    b.addEventListener('click', () => irPara(b.dataset.tab));
    b.addEventListener('pointerdown', () => adiantar(b.dataset.tab));
  });
}
/* Quantos pedidos esperam confirmação: no menu, no título da aba do
   navegador e, quando chega um novo, um toque curto. */
function mostrarNovos(n) {
  const antes = state.novos; state.novos = n;
  document.querySelectorAll('[data-novos]').forEach((b) => { b.hidden = !n; b.textContent = n; });
  document.title = `${n ? `(${n}) ` : ''}${state.store ? state.store.name : 'Painel do dono'} — painel`;
  if (antes !== undefined && n > antes) tocarAviso();
}
let audio = null;
window.addEventListener('pointerdown', () => {
  try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch { audio = null; }
}, { passive: true });
function tocarAviso() {
  if (!audio || audio.state !== 'running') return;
  [[880, 0], [1175, 0.16], [880, 0.42], [1175, 0.58]].forEach(([hz, em]) => {
    const o = audio.createOscillator(); const g = audio.createGain(); const t = audio.currentTime + em;
    o.frequency.value = hz; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.32);
  });
}
/* De olho nos pedidos mesmo com outra tela aberta. */
setInterval(() => {
  if (!state.store || !document.getElementById('tabContent') || state.tab === 'pedidos') return;
  const loja = state.store.id;
  api(`/api/owner/${loja}/home-summary`).then((d) => {
    if (!state.store || state.store.id !== loja) return;
    mostrarNovos(d.openOrders ? d.openOrders.filter((o) => o.status === 'novo').length : d.newOrders);
  }).catch(() => {});
}, 30000);

/* Leituras que cada aba faz ao abrir. */
function leiturasDaAba(tab) {
  const mes = state.financeMonth || new Date().toLocaleDateString('en-CA').slice(0, 7);
  return {
    inicio: ['/home-summary'], pedidos: ['/orders?limit=60'],
    financeiro: [`/finance?month=${mes}${state.financeCompare ? `&compare=${state.financeCompare}` : ''}`, `/finance/entries?month=${mes}`],
    salao: ['/salon', '/categories'], produtos: ['/categories'], categorias: ['/categories'], adicionais: ['/categories'],
    estoque: ['/inventory'], mercado: ['/shopping'], avaliacoes: ['/reviews'], personalizacao: ['/store'],
    configuracoes: ['/store', '/audit'],
  }[tab] || [];
}
function adiantar(tab) {
  for (const path of leiturasDaAba(tab)) if (!guardado.has(path) && state.store) buscarNoServidor(path).catch(() => {});
}
/* Depois que a primeira aba aparece, busca as outras uma a uma, com calma. */
let adiantando = false;
async function adiantarTudo() {
  if (adiantando || (navigator.connection && navigator.connection.saveData)) return;
  adiantando = true;
  await new Promise((r) => { setTimeout(r, 700); });
  const loja = state.store && state.store.id;
  for (const tab of ['pedidos', 'produtos', 'salao', 'financeiro', 'estoque', 'mercado', 'personalizacao', 'avaliacoes']) {
    for (const path of leiturasDaAba(tab)) {
      if (!state.store || state.store.id !== loja) { adiantando = false; return; }
      if (!guardado.has(path)) await buscarNoServidor(path).catch(() => {});
    }
  }
  adiantando = false;
}

/* Troca de aba sem redesenhar o painel inteiro: só o conteúdo muda. */
function irPara(tab, { historico = true } = {}) {
  if (!TABS.some(([id]) => id === tab)) return;
  const mudou = state.tab !== tab;
  state.tab = tab;
  const area = areaDa(tab).id;
  app.querySelectorAll('[data-area]').forEach((b) => { const sim = b.dataset.area === area; b.classList.toggle('active', sim); if (sim) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  const maisBtn = document.getElementById('abrirMais'); if (maisBtn) maisBtn.classList.toggle('active', !BARRA_CELULAR.includes(area));
  const titulo = document.getElementById('tituloTela'); if (titulo) titulo.textContent = tituloDaTela();
  desenharSubtelas();
  if (mudou && historico) history.pushState({ tab }, '', `#${tab}`);
  desenharAba();
  if (mudou) window.scrollTo(0, 0);
}
window.addEventListener('popstate', () => {
  const tab = location.hash.slice(1) || 'inicio';
  if (state.store && document.getElementById('tabContent')) irPara(tab, { historico: false });
});

function desenharAba() {
  const visita = ++state.visita;
  clearInterval(state.ordersTimer);
  clearInterval(state.tickTimer);
  state.tickTimer = setInterval(updateSinceLabels, 30000);
  const box = document.getElementById('tabContent');
  if (!box) return;
  delete box.dataset.mexido;
  box.oninput = () => { box.dataset.mexido = '1'; };
  const renderers = {
    inicio: renderHome, pedidos: renderOrders, financeiro: renderFinance, salao: renderSalao,
    produtos: renderProducts, categorias: renderCategories, adicionais: renderAddons,
    estoque: renderInventory, mercado: renderShopping, avaliacoes: renderReviews,
    personalizacao: renderPersonalizacao,
    importar: renderImport, configuracoes: renderStoreSettings,
  };
  /* só mostra que está carregando se passar de um piscar de olhos */
  const espera = setTimeout(() => { if (visita === state.visita) box.classList.add('esperando'); }, 120);
  Promise.resolve((renderers[state.tab] || renderHome)()).catch((err) => { if (visita === state.visita) tabError(err); })
    .finally(() => { clearTimeout(espera); if (visita === state.visita) box.classList.remove('esperando'); });
}

/* Atualiza só os rótulos de tempo ([data-since]) a cada 30s, sem apagar
   formulários abertos. data-alert-after = minutos para destacar atraso. */
function sinceLabel(iso) {
  if (!iso) return '';
  const min = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  if (min >= 2880) return `${Math.floor(min / 1440)} dias`;
  if (min >= 1440) return '1 dia';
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
  if (err.status === 401) { esquecerDados(); state.store = null; renderAuth('login'); return; }
  const box = document.getElementById('tabContent');
  if (box) box.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
}


/* ---------- início (bem-vindo) ---------- */
/* Dicas honestas para o dono, uma por dia (rodam pelo dia do ano). */
const HOME_TIPS = [
  'Foto real e bonita do prato vende mais que foto genérica: capriche na luz e mostre o tamanho de verdade.',
  'Confira o estoque antes do horário de pico: item que acaba no meio do serviço vira pedido cancelado.',
  'Responda rápido no WhatsApp: cliente que espera demais pede no concorrente.',
  'Deixe o QR Code da mesa visível e limpo: cliente que escaneia sozinho não espera o garçom para pedir.',
  'Adicionais com preço justo aumentam o ticket: ovo, bacon e borda recheada são os clássicos.',
  'Atualize o horário de funcionamento na Personalização sempre que mudar: cliente confia em informação certa.',
  'Pedido de hoje parado em "novo" por muito tempo esfria: confirme logo que receber.',
  'Revise os preços do cardápio uma vez por mês: custo de ingrediente muda e margem some sem avisar.',
  'Avaliação boa é propaganda gratuita: peça para o cliente avaliar depois da entrega.',
  'Lista de mercado com preço vira despesa e estoque de uma vez: lance na compra, não de memória depois.',
  'Mesa ocupada sem pedido há muito tempo merece uma visita gentil da equipe.',
  'Combo simples (lanche + bebida) ajuda quem está indeciso a fechar o pedido.',
  'Feche a loja no botão quando não for atender: pedido recusado pelo sistema é melhor que cliente esperando.',
  'Olhe o financeiro toda semana, não só no fim do mês: gasto fora da curva aparece cedo.',
];
function homeTip() {
  const now = new Date();
  const day = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 86400000);
  return HOME_TIPS[day % HOME_TIPS.length];
}
/* Vendas somadas ao longo do dia; a linha tracejada é o mesmo dia da
   semana passada, para saber se o dia vai bem ou mal. */
function graficoDoDia(hours, nomeDoDia) {
  if (!hours) return ''; const soma = (l) => { let t = 0; return l.map((v) => { t += v; return t; }); };
  const agora = new Date().getHours(); const hoje = soma(hours.today); const antes = soma(hours.lastWeek); const ativo = (l) => l.findIndex((v) => v > 0);
  const ini = Math.max(0, Math.min(...[ativo(hours.today), ativo(hours.lastWeek), 10].filter((x) => x >= 0)) - 1); const fim = 23; const max = Math.max(hoje[23], antes[23], 1);
  if (!hoje[23] && !antes[23]) return '<p class="grafico-vazio dim">As vendas aparecem aqui hora a hora, comparadas com a semana passada.</p>';
  const W = 640; const H = 240; const X = (h) => ((h - ini) / (fim - ini)) * W; const Y = (v) => H - 6 - (v / max) * (H - 22);
  const linha = (l, ate) => l.map((v, h) => [h, v]).filter(([h]) => h >= ini && h <= ate).map(([h, v], i) => `${i ? 'L' : 'M'}${X(h).toFixed(1)} ${Y(v).toFixed(1)}`).join('');
  const dif = hoje[agora] - antes[agora]; const marcas = []; for (let h = Math.ceil(ini / 3) * 3; h <= fim; h += 3) marcas.push(h);
  return `<p class="comparacao">${antes[23] ? `${dif >= 0 ? `<b class="sobe">${money(dif)} a mais</b>` : `<b class="desce">${money(-dif)} a menos</b>`} que ${esc(nomeDoDia)} passada até esta hora`.replace(/(sábado|domingo) passada/, '$1 passado') : `Sem vendas na ${esc(nomeDoDia)} passada para comparar`.replace(/na (sábado|domingo) passada/, 'no $1 passado')}</p>
    <div class="grafico"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Vendas acumuladas hoje: ${money(hoje[agora])}">
      <path class="g-area" d="${linha(hoje, agora)}L${X(agora).toFixed(1)} ${H}L${X(ini)} ${H}Z"/>${antes[23] ? `<path class="g-antes" d="${linha(antes, fim)}"/>` : ''}<path class="g-hoje" d="${linha(hoje, agora)}"/></svg>
      <i class="g-ponto" style="left:${((X(agora) / W) * 100).toFixed(2)}%;top:${Y(hoje[agora]).toFixed(1)}px"></i>
      <div class="g-horas">${marcas.map((h) => `<span style="left:${((X(h) / W) * 100).toFixed(2)}%">${h}h</span>`).join('')}</div></div>`;
}
async function renderHome() {
  const box = document.getElementById('tabContent');
  const s = state.store;
  const hour = new Date().getHours();
  const menuUrl = `${location.origin}/loja/${s.slug}`;
  let d = null;
  await enviarTudo();
  try { d = await ownerApi('/home-summary'); } catch (err) { tabError(err); return; }
  const abertos = d.openOrders || []; const novos = abertos.filter((o) => o.status === 'novo');
  mostrarNovos(novos.length);
  const recentes = abertos.filter((o) => Date.now() - new Date(o.createdAt).getTime() < 86400000);
  const esquecidos = abertos.length - recentes.length;
  const dias = (d.days || []).slice(1); const hoje = dias[dias.length - 1] || { totalCents: d.revenueTodayCents, sales: d.ordersToday };
  const passado = (d.days || [])[0]; const maior = Math.max(1, ...dias.map((x) => x.totalCents));
  const nomeDia = (iso, longo) => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { weekday: longo ? 'long' : 'short' }).replace('.', '');
  const curto = (c) => (c >= 100000 ? `${(c / 100000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : Math.round(c / 100).toLocaleString('pt-BR'));
  const topo = Math.max(1, ...(d.topProducts || []).map((t) => t.qty));
  const conta = (...st) => recentes.filter((o) => st.includes(o.status)).length;
  const etapas = [['novo', 'Novos', novos.length, 0], ['confirmado', 'Na fila', conta('confirmado'), 1], ['preparando', 'Preparando', conta('preparando'), 2], ['saiu_para_entrega', 'Prontos e a caminho', conta('saiu_para_entrega', 'pronto_retirada'), 3]];
  const lista = [...recentes].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, 4);
  const alertas = [];
  if (esquecidos) alertas.push(['pedidos', 'goiaba', `${esquecidos} ${esquecidos === 1 ? 'pedido antigo ainda aberto' : 'pedidos antigos ainda abertos'}`, 'Marque como entregue ou cancele']);
  if (d.lowStockCount) alertas.push(['estoque', 'manga', `${d.lowStockCount} ${d.lowStockCount === 1 ? 'item acabando' : 'itens acabando'}`, d.lowStock.map((i) => i.name).join(', ')]);
  if (!d.productsCount) alertas.push(['importar', 'piscina', 'Seu cardápio está vazio', 'Importe por foto em poucos minutos']);
  const ticket = d.ordersToday + d.tabsClosedToday ? Math.round(d.revenueTodayCents / (d.ordersToday + d.tabsClosedToday)) : 0;
  box.innerHTML = `
    <section class="esteira" aria-label="Pedidos em andamento">
      ${etapas.map(([st, nome, n, col]) => `<button type="button" class="etapa et-${st} ${n ? '' : 'zero'}" data-go="pedidos" data-coluna-ir="${col}"><strong>${n}</strong><span>${nome}</span></button>`).join('')}
    </section>
    <div class="mosaico">
      <section class="card bloco-vendas">
        <div class="vendas-topo">
          <div><h2>Vendas de hoje</h2><strong class="numero">${money(d.revenueTodayCents)}</strong></div>
          <dl class="pares"><div><dt>Pedidos</dt><dd>${d.ordersToday}</dd></div><div><dt>Valor médio</dt><dd>${ticket ? money(ticket) : 'sem vendas'}</dd></div></dl>
        </div>
        ${graficoDoDia(d.hours, passado ? nomeDia(passado.date, true) : '')}
      </section>
      <section class="card bloco-agora">
        <h2>Em andamento</h2>
        ${lista.length ? lista.map((o) => `
          <button class="home-order et-${o.status}" type="button" data-go="pedidos" data-coluna-ir="${colunaDe(o.status)}">
            <i class="ponto" aria-hidden="true"></i>
            <span><strong>${esc(o.customerName || 'Cliente')}</strong><small>${esc(STATUS_LABELS[o.status] || o.status)}, há <span data-since="${esc(o.createdAt)}">${sinceLabel(o.createdAt)}</span></small></span>
            <b>${money(o.totalCents)}</b>
          </button>`).join('') : `<div class="calmo"><p>${s.isOpen ? 'Nenhum pedido aberto agora.' : 'Loja fechada: os clientes veem o cardápio, mas não conseguem pedir.'}</p></div>`}
        <div class="row-actions"><button class="btn" type="button" data-go="pedidos" data-manual="1">Lançar pedido</button><button class="btn-ghost" id="homeCopyLink" type="button">Copiar link do cardápio</button></div>
      </section>
      <section class="card bloco-ranking">
        <h2>Mais pedidos da semana</h2>
        ${(d.topProducts || []).length ? `<ol class="ranking">${d.topProducts.map((t) => `<li><span class="ranking-foto" data-nome-retrato="${esc(t.name)}"></span><span class="ranking-nome">${esc(t.name)}<i style="width:${Math.max(6, Math.round((t.qty / topo) * 100))}%"></i></span><b>${t.qty}</b></li>`).join('')}</ol>` : '<p class="dim">Aparecem aqui depois dos primeiros pedidos.</p>'}
      </section>
      <section class="card bloco-semana">
        <h2>Últimos 7 dias</h2>
        <div class="semana" role="img" aria-label="${esc(dias.map((x) => `${nomeDia(x.date, true)} ${money(x.totalCents)}`).join(', '))}">
          ${dias.map((x, i) => `<div class="dia ${i === dias.length - 1 ? 'hoje' : ''}" title="${esc(`${nomeDia(x.date, true)}: ${money(x.totalCents)}, ${qtos(x.sales, 'venda')}`)}"><small>${x.totalCents ? curto(x.totalCents) : ''}</small><span style="height:${Math.max(2, Math.round((x.totalCents / maior) * 100))}%"></span><em>${i === dias.length - 1 ? 'hoje' : esc(nomeDia(x.date))}</em></div>`).join('')}
        </div>
      </section>
      <section class="bloco-lado">
        ${alertas.map(([tela, cor, titulo, sub]) => `<button class="alerta cor-${cor}" type="button" data-go="${tela}"><strong>${esc(titulo)}</strong><small>${esc(sub)}</small></button>`).join('')}
        <button type="button" class="alerta cor-menta" data-go="salao"><strong>${d.tablesTotal ? `${d.tablesOccupied} de ${d.tablesTotal} mesas ocupadas` : 'Cadastre suas mesas'}</strong><small>${d.tablesTotal ? 'Abrir mesas e comandas' : 'Para usar comandas no salão'}</small></button>
        <button type="button" class="alerta cor-lilas" data-go="avaliacoes"><strong>${d.rating && d.rating.count ? `Nota ${String(d.rating.average).replace('.', ',')} de 5` : 'Ainda sem avaliações'}</strong><small>${d.rating && d.rating.count ? `${d.rating.count} ${d.rating.count === 1 ? 'avaliação' : 'avaliações'} de clientes` : 'Chegam depois da entrega'}</small></button>
      </section>
    </div>
    <p class="dica">${esc(homeTip())}</p>`;
  ownerApi('/categories').then(({ categories }) => {
    box.querySelectorAll('[data-nome-retrato]').forEach((el) => {
      const cat = categories.find((c) => c.products.some((p) => p.name === el.dataset.nomeRetrato)); if (!cat) return; const p = cat.products.find((x) => x.name === el.dataset.nomeRetrato);
      if (fotoDoDono(p)) el.innerHTML = `<img src="${esc(imageUrl(p.image))}" alt="">`; else { el.dataset.retrato = p.id; el.dataset.cat = cat.name; }
    });
    ligarRetratosDoPainel(box, categories);
  }).catch(() => {});
  box.querySelectorAll('[data-go]').forEach((el) => el.addEventListener('click', () => {
    if (el.dataset.manual) state.manualOpen = true;
    if (el.dataset.colunaIr) state.colunaPedidos = Number(el.dataset.colunaIr);
    irPara(el.dataset.go);
  }));
  const copy = document.getElementById('homeCopyLink');
  if (copy) copy.addEventListener('click', async () => {
    await navigator.clipboard.writeText(menuUrl).catch(() => {});
    copy.textContent = 'Link copiado!';
  });
}

/* ---------- pedidos ---------- */
const STATUS_LABELS = {
  novo: 'Novo', confirmado: 'Confirmado', preparando: 'Em preparo', pronto_retirada: 'Pronto para retirada',
  saiu_para_entrega: 'Saiu para entrega', entregue: 'Entregue', cancelado: 'Cancelado',
};
/* Próximo passo de cada etapa: [status, texto do botão]. */
const NEXT_ACTIONS = {
  novo: [['confirmado', 'Aceitar pedido']],
  confirmado: [['preparando', 'Começar o preparo']],
  preparando: [['saiu_para_entrega', 'Saiu para entrega'], ['pronto_retirada', 'Pronto para retirar']],
  pronto_retirada: [['entregue', 'Cliente retirou']],
  saiu_para_entrega: [['entregue', 'Pedido entregue']],
  entregue: [], cancelado: [],
};
const ICONE_ETAPA = {
  confirmado: svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>'), preparando: svg('<path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z"/>'),
  saiu_para_entrega: svg('<circle cx="6" cy="17" r="2.6"/><circle cx="18" cy="17" r="2.6"/><path d="M8.6 17h6.8L13 9H9m4 0h3.5l1.5 5.5M4 12h4"/>'), pronto_retirada: svg('<path d="M5 8h14l-1 12H6zM9 8V7a3 3 0 0 1 6 0v1"/>'),
  entregue: svg('<path d="m3.5 12.5 4 4L15 9M11 15l1.5 1.5L20.5 8"/>'),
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
  ['Novos', ['novo'], 'novo'],
  ['Na fila', ['confirmado'], 'confirmado'],
  ['Preparando', ['preparando'], 'preparando'],
  ['Prontos e a caminho', ['pronto_retirada', 'saiu_para_entrega'], 'saiu_para_entrega'],
];
const colunaDe = (status) => Math.max(0, ORDER_COLUMNS.findIndex(([, st]) => st.includes(status)));
const CHANNEL_LABELS = { cardapio: 'Cardápio', telefone: 'Telefone', balcao: 'Balcão', whatsapp: 'WhatsApp' };

function orderCardHtml(o) {
  const waitMin = (Date.now() - new Date(o.createdAt).getTime()) / 60000;
  const late = (o.status === 'novo' && waitMin > 10)
    || (!['entregue', 'cancelado'].includes(o.status) && waitMin > 45);
  const itens = `    <ul class="order-itens">
      ${o.items.map((it) => `<li><b>${it.qty}</b><span>${esc(it.productName)}${it.addons.length ? `<small>${it.addons.map((a) => `+ ${a.qty}x ${esc(a.name)}`).join(', ')}</small>` : ''}${it.note ? `<small class="obs">${esc(it.note)}</small>` : ''}</span></li>`).join('')}
    </ul>
    ${o.note ? `<p class="obs">Obs.: ${esc(o.note)}</p>` : ''}
    <p class="order-pagamento">${esc(paymentLabel(o))}</p>`;
  const fechado = ['entregue', 'cancelado'].includes(o.status);
  return `
  <article class="order-card et-${o.status} ${late ? 'late-card' : ''}" data-order="${o.id}">
    <div class="order-head">
      <div><strong class="order-nome">${esc(o.customerName)}</strong>
        <span class="order-meta">#${o.id}, ${o.fulfillment === 'retirada' ? 'retirada' : 'entrega'}${fechado || o.status === 'pronto_retirada' || o.status === 'saiu_para_entrega' ? `, ${STATUS_LABELS[o.status].toLowerCase()}` : ''}, <span class="${late ? 'late' : ''}" data-since="${esc(o.createdAt)}" data-prefix="há " data-alert-after="${o.status === 'novo' ? 10 : 45}">há ${sinceLabel(o.createdAt)}</span></span></div>
      <strong class="order-total">${money(o.totalCents)}</strong>
    </div>
    ${fechado ? '' : itens}
    <details class="order-detalhe"><summary>${fechado ? 'Ver o pedido' : 'Endereço e valores'}</summary>${fechado ? itens : ''}
      <p>${o.fulfillment === 'retirada' ? 'Retirada no balcão' : esc(o.address)}<br>${esc(o.customerWhatsapp)}</p>
      <p>Subtotal ${money(o.subtotalCents)}<br>Entrega ${money(o.deliveryFeeCents)}<br>Taxa de serviço ${money(o.serviceFeeCents)}</p>
      <p>Código ${esc(o.trackingCode)}<br>${esc(CHANNEL_LABELS[o.channel] || o.channel || 'Cardápio')}${o.source === 'manual' ? ' (manual)' : ''}, ${new Date(o.createdAt).toLocaleString('pt-BR')}${o.review ? `<br>Avaliação: ${'★'.repeat(o.review.stars)} ${esc(o.review.comment || '')}` : ''}</p>
    </details>
    <div class="status-actions">
      ${(NEXT_ACTIONS[o.status] || []).filter(([st]) => st !== (o.fulfillment === 'retirada' ? 'saiu_para_entrega' : 'pronto_retirada')).map(([status, label]) => `<button type="button" class="avancar et-${status}" data-status="${status}">${ICONE_ETAPA[status]}<span>${label}</span></button>`).join('')}
      ${avisosWhats.has(o.id) ? `<a class="btn-whats" href="${esc(avisosWhats.get(o.id))}" target="_blank" rel="noopener" data-avisado>Avisar o cliente</a>` : ''}
      <button type="button" class="discreto" data-notifs>Mensagens</button>
      ${fechado || ['pronto_retirada', 'saiu_para_entrega'].includes(o.status) ? '' : '<button type="button" class="discreto cancelar" data-status="cancelado">Cancelar</button>'}
    </div>
    <div class="notif-area"></div>
  </article>`;
}

/* ---------- troca de etapa ----------
   O pedido muda de coluna no toque. O servidor (e a mensagem ao cliente)
   só recebe depois de alguns segundos, tempo de desfazer um engano; se a
   página fechar antes, a troca é enviada na saída. */
const TEMPO_DE_DESFAZER = 4500;
const trocas = new Map(); /* id -> { de, para, relogio, enviando } */
const avisosWhats = new Map();
let pedidosNaTela = [];
function comTrocas(orders) { return orders.map((o) => (trocas.has(o.id) ? { ...o, status: trocas.get(o.id).para } : o)); }
function trocarEtapa(id, para) {
  const o = pedidosNaTela.find((x) => x.id === id); if (!o || trocas.has(id)) return; /* clique repetido não conta */
  const de = o.status; avisosWhats.delete(id);
  const troca = { de, para, relogio: setTimeout(() => enviarTroca(id), TEMPO_DE_DESFAZER) }; trocas.set(id, troca);
  if (navigator.vibrate) navigator.vibrate(18);
  state.colunaPedidos = state.colunaPedidos ?? 0;
  desenharQuadro(); avisoDeTroca(id, o, para);
}
function desfazerTroca(id) {
  const t = trocas.get(id); if (!t || t.enviando) return; clearTimeout(t.relogio); trocas.delete(id); fecharAviso(id); desenharQuadro();
}
const enviarTudo = () => Promise.all([...trocas.keys()].map((id) => enviarTroca(id)));
async function enviarTroca(id, saindo) {
  const t = trocas.get(id); if (!t || t.enviando) return; t.enviando = true; clearTimeout(t.relogio); fecharAviso(id);
  if (saindo) { fetch(`/api/owner/${state.store.id}/orders/${id}/status`, { method: 'PATCH', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: t.para }) }).catch(() => {}); return; }
  try {
    const r = await ownerApi(`/orders/${id}/status`, { method: 'PATCH', body: { status: t.para } });
    const o = pedidosNaTela.find((x) => x.id === id); if (o) o.status = t.para;
    if (r.whatsapp && r.whatsapp.channel !== 'whatsapp_api' && r.whatsapp.waLink) avisosWhats.set(id, r.whatsapp.waLink);
    trocas.delete(id); desenharQuadro();
  } catch (err) {
    trocas.delete(id); desenharQuadro(); await avisoModal(`O pedido #${id} não mudou de etapa e voltou para onde estava. ${err.status ? err.message : 'Confira a internet e toque de novo.'}`);
    if (state.tab === 'pedidos') renderOrders();
  }
}
window.addEventListener('pagehide', () => { for (const id of trocas.keys()) enviarTroca(id, true); });
function avisoDeTroca(id, o, para) {
  let pilha = document.getElementById('avisosTroca');
  if (!pilha) { pilha = document.createElement('div'); pilha.id = 'avisosTroca'; pilha.setAttribute('aria-live', 'polite'); document.body.appendChild(pilha); }
  const el = document.createElement('div'); el.className = `aviso-troca et-${para}`; el.dataset.troca = id;
  el.innerHTML = `<span><strong>${esc(o.customerName)}</strong> ${para === 'cancelado' ? 'foi cancelado' : `em “${esc(STATUS_LABELS[para])}”`}</span><button type="button">Desfazer</button><i style="animation-duration:${TEMPO_DE_DESFAZER}ms"></i>`;
  el.querySelector('button').addEventListener('click', () => desfazerTroca(id)); pilha.appendChild(el);
}
function fecharAviso(id) { const el = document.querySelector(`[data-troca="${id}"]`); if (el) { el.classList.add('sai'); setTimeout(() => el.remove(), 220); } }

async function renderOrders() {
  const box = document.getElementById('tabContent');
  try {
    const { orders } = await ownerApi('/orders?limit=60'); pedidosNaTela = orders;
    if (!box.querySelector('#quadro')) {
      box.innerHTML = `
      <div class="acoes-da-tela">
        <button class="btn" id="manualToggle" type="button">Lançar pedido</button>
        <button class="btn-ghost" id="refreshOrders" type="button">Atualizar</button>
      </div>
      <div id="manualBox"></div>
      <div id="quadro"></div>`;
      document.getElementById('refreshOrders').addEventListener('click', () => { esquecerDados(); renderOrders(); });
      document.getElementById('manualToggle').addEventListener('click', () => {
        state.manualOpen = !state.manualOpen;
        if (state.manualOpen) renderManualOrderForm(); else document.getElementById('manualBox').innerHTML = '';
      });
      document.getElementById('quadro').addEventListener('click', cliqueNoQuadro);
      if (state.manualOpen) renderManualOrderForm();
    }
    desenharQuadro();
  } catch (err) { tabError(err); return; }
  clearInterval(state.ordersTimer);
  state.ordersTimer = setInterval(() => { if (state.tab === 'pedidos' && !trocas.size) { guardado.delete('/orders?limit=60'); renderOrders(); } }, 15000);
}
/* Redesenha o quadro e faz cada cartão deslizar de onde estava. */
function desenharQuadro() {
  const quadro = document.getElementById('quadro'); if (!quadro) return;
  const orders = comTrocas(pedidosNaTela); mostrarNovos(orders.filter((o) => o.status === 'novo').length);
  const listas = ORDER_COLUMNS.map(([, st]) => orders.filter((o) => st.includes(o.status)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
  const finais = orders.filter((o) => ['entregue', 'cancelado'].includes(o.status));
  const aberta = state.colunaPedidos ?? Math.max(0, listas.findIndex((l) => l.length));
  const antes = new Map(); quadro.querySelectorAll('[data-order]').forEach((el) => { const r = el.getBoundingClientRect(); if (r.width) antes.set(el.dataset.order, r); });
  const detalhes = new Set([...quadro.querySelectorAll('[data-order] details[open]')].map((d) => d.closest('[data-order]').dataset.order));
  quadro.innerHTML = orders.length ? `
    <div class="filtro-colunas" role="tablist">${ORDER_COLUMNS.map(([, , et], i) => `<button type="button" role="tab" class="et-${et} ${i === aberta ? 'active' : ''}" data-ver-coluna="${i}"><b>${listas[i].length}</b>${['Novos', 'Fila', 'Preparo', 'Prontos'][i]}</button>`).join('')}</div>
    <div class="board">${ORDER_COLUMNS.map(([title, , et], i) => `<section class="board-col et-${et} ${i === aberta ? 'aberta' : ''}" data-coluna="${i}"><h2><span>${title}</span><b>${listas[i].length}</b></h2>${listas[i].map(orderCardHtml).join('') || '<p class="coluna-vazia">Nenhum pedido aqui</p>'}</section>`).join('')}</div>
    ${finais.length ? `<section class="finalizados"><h2>Finalizados</h2>${finais.slice(0, state.maisFinais ? 60 : 6).map(orderCardHtml).join('')}${finais.length > 6 && !state.maisFinais ? `<button type="button" class="btn-ghost" data-mais-finais>Ver mais ${finais.length - 6}</button>` : ''}</section>` : ''}`
    : '<div class="vazio"><strong>Nenhum pedido ainda</strong><span>Compartilhe o link do seu cardápio ou lance um pedido feito por telefone ou no balcão.</span></div>';
  const quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;
  quadro.querySelectorAll('[data-order]').forEach((el) => {
    if (detalhes.has(el.dataset.order)) { const d = el.querySelector('details'); if (d) d.open = true; }
    if (quieto) return; const a = antes.get(el.dataset.order); const r = el.getBoundingClientRect(); if (!r.width) return;
    if (a && (Math.abs(a.left - r.left) > 2 || Math.abs(a.top - r.top) > 2)) {
      const longe = Math.abs(a.left - r.left) > 40; el.style.zIndex = longe ? 5 : 1;
      el.animate([{ transform: `translate(${a.left - r.left}px, ${a.top - r.top}px)${longe ? ' rotate(-2deg) scale(1.02)' : ''}` }, { transform: 'none' }], { duration: longe ? 420 : 260, easing: 'cubic-bezier(.2,.85,.25,1)' }).onfinish = () => { el.style.zIndex = ''; };
    } else if (!a && antes.size) el.animate([{ opacity: 0, transform: 'scale(0.94)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'ease-out' });
  });
}
async function cliqueNoQuadro(e) {
  const ver = e.target.closest('[data-ver-coluna]'); if (ver) { state.colunaPedidos = Number(ver.dataset.verColuna); desenharQuadro(); return; }
  if (e.target.closest('[data-mais-finais]')) { state.maisFinais = true; desenharQuadro(); return; }
  const card = e.target.closest('[data-order]'); if (!card) return; const id = Number(card.dataset.order);
  if (e.target.closest('[data-avisado]')) { avisosWhats.delete(id); setTimeout(desenharQuadro, 300); return; }
  const muda = e.target.closest('[data-status]');
  if (muda) {
    if (muda.dataset.status === 'cancelado' && !await confirmarModal(`Cancelar o pedido #${id}?`, 'Cancelar pedido', true)) return;
    trocarEtapa(id, muda.dataset.status); return;
  }
  if (!e.target.closest('[data-notifs]')) return;
  const area = card.querySelector('.notif-area'); if (area.innerHTML) { area.innerHTML = ''; return; }
  try {
    const { notifications } = await ownerApi(`/orders/${id}/notifications`);
    area.innerHTML = notifications.map((n) => `
      <div class="notif-box"><small class="dim">${n.recipient === 'loja' ? 'Para a loja' : 'Para o cliente'}, ${n.channel === 'whatsapp_api' ? 'enviada' : 'envio manual'}, ${new Date(n.createdAt).toLocaleString('pt-BR')}</small>\n${esc(n.message)}${n.waLink ? `\n\n<a class="btn-whats" href="${esc(n.waLink)}" target="_blank" rel="noopener">Abrir no WhatsApp</a>` : ''}</div>`).join('') || '<div class="notif-box">Nenhuma mensagem registrada.</div>';
  } catch (err) { area.innerHTML = `<div class="error-box">${esc(err.message)}</div>`; }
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
      <h2>Lançar pedido</h2>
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
function semAcento(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
/* Produto sem foto mostra aqui a mesma imagem montada que o cliente vê. */
const retratosDoPainel = new Map(); const filasRetratos = [0, 1, 2, 3].map(() => Promise.resolve()); let vezRetrato = 0;
const FORMA_SIMPLES = [
  ['bebida', /refrigerante|\bsucos?\b|\bagua\b|cerveja|\blata\b|guarana|coca|chopp/], ['hotdog', /hot ?dog|cachorro.?quente/], ['copo', /milk.?shake|acai.*(copo|\d{3} ?ml)|sorvete/], ['tigela', /acai/],
  ['pizza', /pizza/], ['sushi', /sushi|temaki|uramaki|hot roll|combinado|japones/], ['lanche', /burger|hamburg|smash|lanche|sanduiche|\bx[- ]/],
  ['porcao', /porcao|porcoes|frita|onion|nugget|coxinha|pastel|salgad|isca|mandioca|esfiha/], ['massa', /macarr|espaguete|lasanha|nhoque|massa/], ['sobremesa', /brownie|\bbolos?\b|torta|pudim|gateau|sobremesa/],
  ['marmita', /marmit/], ['prato', /prato|almoco|executivo|refeicao|strogonoff|parmegiana|grelhad|feijoada|bife|peixe/],
];
function formaDoItem(p, cat) {
  const nome = semAcento(p.name); const c = semAcento(cat);
  const f = FORMA_SIMPLES.find(([, re]) => re.test(nome)) || FORMA_SIMPLES.find(([, re]) => re.test(c));
  return f ? f[0] : { pizzaria: 'pizza', hamburgueria: 'lanche', restaurante: 'prato' }[state.store.kind] || null;
}
function ligarRetratosDoPainel(box, categories) {
  const pintar = (el, url) => { el.innerHTML = url ? `<img src="${url}" alt="">` : ''; };
  const obs = new IntersectionObserver((itens) => {
    for (const it of itens) if (it.isIntersecting) {
      obs.unobserve(it.target); const el = it.target; const p = categories.flatMap((c) => c.products).find((x) => String(x.id) === el.dataset.retrato);
      const chave = `${p.id}:${p.name}:${p.description}:${(p.baseIngredients || []).join()}`;
      if (retratosDoPainel.has(chave)) { pintar(el, retratosDoPainel.get(chave)); continue; }
      const fila = vezRetrato++ % 4;
      filasRetratos[fila] = filasRetratos[fila].then(async () => {
        const m = await import('/cliente/montagem.js?v=20261228a'); const cena = m.cenaDoProduto(p, formaDoItem(p, el.dataset.cat), { categoria: semAcento(el.dataset.cat) });
        let url = p.image ? imageUrl(p.image) : '';
        if (cena) { const tela = await m.retrato(cena, 300, 270); const blob = await new Promise((ok) => { tela.toBlob(ok, 'image/webp', 0.86); }); url = URL.createObjectURL(blob); }
        retratosDoPainel.set(chave, url); if (el.isConnected) pintar(el, url);
      }).catch(() => {});
    }
  }, { rootMargin: '300px 0px' });
  box.querySelectorAll('[data-retrato]').forEach((el) => obs.observe(el));
}
async function renderProducts() {
  const box = document.getElementById('tabContent');
  try {
    const { categories } = await ownerApi('/categories');
    const total = categories.reduce((n, c) => n + c.products.length, 0);
    box.innerHTML = `
      <div id="productForm"></div>
      <div id="menuError"></div>
      ${total ? `<div class="acoes-da-tela"><input class="busca-painel" id="buscaProduto" type="search" placeholder="Buscar entre ${total} produtos" aria-label="Buscar produto" value="${esc(state.buscaProduto || '')}"></div>` : ''}
      ${categories.length ? categories.map((cat) => `
        <section class="cat-bloco">
          <div class="cat-head"><h3>${esc(cat.name)}</h3><button class="btn-ghost" type="button" data-new-product="${cat.id}">Novo produto</button></div>
          ${cat.products.length ? `<div class="produtos-grade">${cat.products.map((p) => `
            <article class="produto-item ${p.available ? '' : 'pausado'}" data-nome="${esc(semAcento(`${p.name} ${p.description} ${cat.name}`))}">
              <button class="produto-foto" type="button" data-edit-product="${p.id}" aria-label="Editar ${esc(p.name)}" ${fotoDoDono(p) ? '' : `data-retrato="${p.id}" data-cat="${esc(cat.name)}"`}>${fotoDoDono(p) ? `<img src="${esc(imageUrl(p.image))}" alt="" loading="lazy">` : ''}</button>
              <div class="produto-dados"><strong>${esc(p.name)}</strong><span class="produto-preco ${p.priceCents > 50000 ? 'low' : ''}">${money(p.priceCents)}</span>
                <small>${p.addons.length ? `${p.addons.length} ${p.addons.length === 1 ? 'adicional' : 'adicionais'}` : 'Sem adicionais'}${p.priceCents > 50000 ? '. <span class="low">Confira este preço</span>' : ''}</small></div>
              <div class="produto-acoes">
                <label class="open-toggle mini" title="Mostrar no cardápio"><input type="checkbox" data-disponivel="${p.id}" ${p.available ? 'checked' : ''} aria-label="${esc(p.name)} disponível"><span class="switch" aria-hidden="true"></span></label>
                <button class="link-btn" type="button" data-edit-product="${p.id}">Editar</button>
                <button class="link-btn perigo" type="button" data-delete-product="${p.id}">Excluir</button>
              </div>
            </article>`).join('')}</div>` : '<p class="coluna-vazia">Nenhum produto nesta categoria</p>'}
        </section>`).join('') : `<div class="vazio"><strong>Seu cardápio está vazio</strong><span>Fotografe o cardápio que você já usa e a importação cadastra tudo, ou crie a primeira categoria.</span><button class="btn" type="button" id="irImportar">Importar por foto</button></div>`}`;
    const irImportar = document.getElementById('irImportar'); if (irImportar) irImportar.addEventListener('click', () => irPara('importar'));
    const busca = document.getElementById('buscaProduto');
    const filtrar = () => {
      const q = semAcento(state.buscaProduto || '').trim();
      box.querySelectorAll('.produto-item').forEach((el) => { el.hidden = !!q && !el.dataset.nome.includes(q); });
      box.querySelectorAll('.cat-bloco').forEach((el) => { el.hidden = !!q && !el.querySelector('.produto-item:not([hidden])'); });
    };
    if (busca) { busca.addEventListener('input', (e) => { e.stopPropagation(); state.buscaProduto = busca.value; filtrar(); }); filtrar(); }
    const todos = categories.flatMap((c) => c.products.map((p) => ({ ...p, categoryId: c.id })));
    box.querySelectorAll('[data-disponivel]').forEach((el) => el.addEventListener('change', async () => {
      const p = todos.find((x) => x.id === Number(el.dataset.disponivel)); el.disabled = true;
      try {
        await ownerApi(`/products/${p.id}`, { method: 'PUT', body: {
          categoryId: p.categoryId, name: p.name, description: p.description, priceCents: p.priceCents, image: p.image, modelKind: p.modelKind,
          available: el.checked, baseIngredients: p.baseIngredients || [], addons: p.addons.map((a) => ({ name: a.name, priceCents: a.priceCents, maxQty: a.maxQty })),
        } });
        p.available = el.checked; el.closest('.produto-item').classList.toggle('pausado', !el.checked);
      } catch (err) { el.checked = !el.checked; await avisoModal(err.message); }
      el.disabled = false;
    }));
    ligarRetratosDoPainel(box, categories);

    const errBox = document.getElementById('menuError');
    const failMsg = (err) => { errBox.innerHTML = `<div class="error-box">${esc(err.message)}</div>`; };
    box.querySelectorAll('[data-delete-product]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!await confirmarModal('Excluir este produto?', 'Excluir', true)) return;
      try { await ownerApi(`/products/${btn.dataset.deleteProduct}`, { method: 'DELETE' }); renderProducts(); } catch (err) { failMsg(err); }
    }));
    box.querySelectorAll('[data-new-product]').forEach((btn) => btn.addEventListener('click', () => {
      renderProductForm(categories, null, Number(btn.dataset.newProduct));
    }));
    box.querySelectorAll('[data-edit-product]').forEach((btn) => btn.addEventListener('click', () => {
      const product = categories.flatMap((c) => c.products).find((p) => p.id === Number(btn.dataset.editProduct));
      const cat = categories.find((c) => c.products.some((p) => p.id === product.id));
      renderProductForm(categories, product, cat.id);
    }));
    if (state.pendingProductId) {
      const product = categories.flatMap((c) => c.products).find((p) => p.id === state.pendingProductId);
      state.pendingProductId = null;
      if (product) {
        const cat = categories.find((c) => c.products.some((p) => p.id === product.id));
        renderProductForm(categories, product, cat.id);
      }
    }
  } catch (err) { tabError(err); }
}

async function renderCategories() {
  const box = document.getElementById('tabContent');
  try {
    const { categories } = await ownerApi('/categories');
    box.innerHTML = `
      <div class="card">
        <h2 class="so-leitor">Categorias</h2>
        <div class="row-actions" style="margin:0 0 12px">
          <input class="mini-input" id="newCatName" type="text" maxlength="60" placeholder="Nova categoria" style="width:240px">
          <button class="btn" id="addCat" type="button">Adicionar categoria</button>
        </div>
        <div id="catError"></div>
        ${categories.map((cat) => `
          <div class="product-row">
            <div class="grow"><strong>${esc(cat.name)}</strong><br>
              <small class="dim">${qtos(cat.products.length, 'produto')}</small></div>
            <button class="icon-btn" type="button" data-rename-cat="${cat.id}">Renomear</button>
            <button class="icon-btn" type="button" data-delete-cat="${cat.id}">Excluir</button>
          </div>`).join('') || '<p><small class="dim">Nenhuma categoria ainda.</small></p>'}
      </div>`;
    const errBox = document.getElementById('catError');
    const failMsg = (err) => { errBox.innerHTML = `<div class="error-box">${esc(err.message)}</div>`; };
    document.getElementById('addCat').addEventListener('click', async () => {
      try {
        await ownerApi('/categories', { method: 'POST', body: { name: document.getElementById('newCatName').value.trim(), sort: categories.length } });
        renderCategories();
      } catch (err) { failMsg(err); }
    });
    box.querySelectorAll('[data-rename-cat]').forEach((btn) => btn.addEventListener('click', async () => {
      const name = await entradaModal('Novo nome da categoria:');
      if (!name) return;
      try { await ownerApi(`/categories/${btn.dataset.renameCat}`, { method: 'PUT', body: { name } }); renderCategories(); } catch (err) { failMsg(err); }
    }));
    box.querySelectorAll('[data-delete-cat]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!await confirmarModal('Excluir esta categoria e todos os produtos dela?', 'Excluir', true)) return;
      try { await ownerApi(`/categories/${btn.dataset.deleteCat}`, { method: 'DELETE' }); renderCategories(); } catch (err) { failMsg(err); }
    }));
  } catch (err) { tabError(err); }
}

/* Adicionais de todos os produtos, com inclusão/exclusão rápidas.
   A edição completa (nome, preço, quantidade máxima) fica no formulário
   do produto, na aba Produtos. */
async function renderAddons() {
  const box = document.getElementById('tabContent');
  try {
    const { categories } = await ownerApi('/categories');
    const products = categories.flatMap((c) => c.products.map((p) => ({ ...p, categoryId: c.id, categoryName: c.name })));
    box.innerHTML = `
      <div class="card">
        <h2 class="so-leitor">Adicionais</h2>
        <div id="addonError"></div>
        ${products.length ? `
        <div class="grid-2">
          <div class="field"><label>Produto</label>
            <select id="newAddonProduct">${products.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
          <div class="field"><label>Nome do adicional</label><input id="newAddonName" type="text" maxlength="60" placeholder="Ex.: Ovo frito"></div>
          <div class="field"><label>Preço (R$)</label><input id="newAddonPrice" type="text" inputmode="decimal" placeholder="3,00"></div>
          <div class="field"><label>Quantidade máxima</label><input id="newAddonMax" type="number" min="1" max="20" value="1"></div>
        </div>
        <button class="btn" id="addAddonQuick" type="button">Adicionar adicional</button>` : '<p><small class="dim">Cadastre produtos antes de criar adicionais.</small></p>'}
      </div>
      <div class="card">
        <h2>Adicionais cadastrados</h2>
        ${products.filter((p) => p.addons.length).map((p) => `
          <div class="cat-head"><h3>${esc(p.name)}</h3>
            <button class="icon-btn" type="button" data-edit-product-addons="${p.id}">Editar no produto</button></div>
          ${p.addons.map((a) => `
            <div class="product-row">
              <div class="grow"><strong>${esc(a.name)}</strong> · ${a.priceCents ? `+ ${money(a.priceCents)}` : 'Grátis'}
                <small class="dim"> · até ${a.maxQty}x por item</small></div>
              <button class="icon-btn" type="button" data-remove-addon="${p.id}:${a.id}">Excluir</button>
            </div>`).join('')}`).join('') || '<p><small class="dim">Nenhum adicional cadastrado ainda.</small></p>'}
      </div>`;
    const errBox = document.getElementById('addonError');
    const failMsg = (err) => { errBox.innerHTML = `<div class="error-box">${esc(err.message)}</div>`; };
    const saveProductAddons = async (product, addons) => {
      await ownerApi(`/products/${product.id}`, {
        method: 'PUT',
        body: {
          categoryId: product.categoryId, name: product.name, description: product.description,
          priceCents: product.priceCents, image: product.image, modelKind: product.modelKind,
          available: product.available, addons,
        },
      });
    };
    const addBtn = document.getElementById('addAddonQuick');
    if (addBtn) addBtn.addEventListener('click', async () => {
      const product = products.find((p) => p.id === Number(document.getElementById('newAddonProduct').value));
      const name = document.getElementById('newAddonName').value.trim();
      if (!name) { failMsg(new Error('Informe o nome do adicional.')); return; }
      try {
        await saveProductAddons(product, [
          ...product.addons.map((a) => ({ name: a.name, priceCents: a.priceCents, maxQty: a.maxQty })),
          { name, priceCents: centsFromInput(document.getElementById('newAddonPrice').value), maxQty: Math.min(20, Math.max(1, Number(document.getElementById('newAddonMax').value) || 1)) },
        ]);
        renderAddons();
      } catch (err) { failMsg(err); }
    });
    box.querySelectorAll('[data-remove-addon]').forEach((btn) => btn.addEventListener('click', async () => {
      const [productId, addonId] = btn.dataset.removeAddon.split(':').map(Number);
      const product = products.find((p) => p.id === productId);
      if (!await confirmarModal('Excluir este adicional?', 'Excluir', true)) return;
      try {
        await saveProductAddons(product, product.addons
          .filter((a) => a.id !== addonId)
          .map((a) => ({ name: a.name, priceCents: a.priceCents, maxQty: a.maxQty })));
        renderAddons();
      } catch (err) { failMsg(err); }
    }));
    box.querySelectorAll('[data-edit-product-addons]').forEach((btn) => btn.addEventListener('click', () => {
      state.pendingProductId = Number(btn.dataset.editProductAddons);
      irPara('produtos');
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
      <div class="field"><label>O que já vem no produto</label>
        <textarea id="pfBase" maxlength="600" placeholder="Um ingrediente por linha. Ex.:&#10;Massa&#10;Molho de tomate&#10;Mussarela&#10;Calabresa&#10;Cebola">${esc((product?.baseIngredients || []).join('\n'))}</textarea>
        <small class="dim">O cliente vê o produto montado com esses ingredientes e pode excluir o que não quiser. A foto acima é a referência visual.</small>
      </div>
      <div class="grid-2">
        <div class="field"><label>Categoria</label>
          <select id="pfCategory">${categories.map((c) => `<option value="${c.id}" ${c.id === categoryId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
        <div class="field"><label>Tipo de visual</label>
          <select id="pfModel">
            <option value="burger" ${product?.modelKind === 'burger' ? 'selected' : ''}>Lanche (monta com os adicionais)</option>
            <option value="fries" ${product?.modelKind === 'fries' ? 'selected' : ''}>Porção</option>
            <option value="drink" ${product?.modelKind === 'drink' ? 'selected' : ''}>Bebida</option>
            <option value="dessert" ${product?.modelKind === 'dessert' ? 'selected' : ''}>Sobremesa</option>
            <option value="plate" ${!product || product.modelKind === 'plate' ? 'selected' : ''}>Prato (foto)</option>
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
      baseIngredients: document.getElementById('pfBase').value.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean),
      addons: addons.filter((a) => a.name).map((a) => ({ name: a.name, priceCents: a.priceCents, maxQty: a.maxQty })),
    };
    try {
      if (isNew) await ownerApi('/products', { method: 'POST', body: payload });
      else await ownerApi(`/products/${product.id}`, { method: 'PUT', body: payload });
      renderProducts();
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
      <div class="acoes-da-tela" aria-label="Salão"><div class="row-actions" style="margin:0">
          <button class="btn" id="tabBalcao" type="button">Nova comanda de balcão</button>
          <button class="btn-ghost" id="refreshSalao" type="button">Atualizar</button>
        </div></div>
      ${salon.tables.length ? `<div class="salon-grid">${salon.tables.map((t) => `
        <div class="table-card ${t.occupied ? 'occupied' : ''}">
          <div class="order-head"><span class="big-name">${esc(t.name)}</span>
          <span class="state ${t.occupied ? 'busy' : 'free'}">${t.occupied ? 'Ocupada' : 'Desocupada'}</span></div>
          <p><small class="dim">${t.seats ? `${t.seats} lugares · ` : ''}${t.hasOpenTab
            ? `${qtos(t.openTabs, 'comanda')} · ${money(t.openTotalCents)} em aberto`
            : (t.occupied ? 'Ocupada, sem comanda aberta ainda' : 'Nenhuma comanda aberta')}</small></p>
          <label class="open-toggle table-occupied-toggle">
            <span>${t.occupied ? 'Mesa ocupada' : 'Mesa desocupada'}</span>
            <input type="checkbox" data-occupied-toggle="${t.id}" ${t.occupied ? 'checked' : ''}>
            <span class="switch" aria-hidden="true"></span>
          </label>
          ${t.occupied ? `<p class="table-times">
            <span data-since="${esc(t.openedAt || '')}" data-prefix="no local há ">no local há ${elapsedLabel(t.openedAt)}</span> ·
            ${t.hasOrdered
              ? `<span data-since="${esc(t.lastOrderAt || '')}" data-prefix="último pedido há ">último pedido há ${elapsedLabel(t.lastOrderAt)}</span>`
              : `<span class="late" data-since="${esc(t.openedAt || '')}" data-prefix="sem pedido ainda · " data-alert-after="15">sem pedido ainda · ${elapsedLabel(t.openedAt)}</span>`}
          </p>` : ''}
          <div class="row-actions">
            <button class="btn" data-access-table="${t.id}" type="button">Acessar mesa</button>
            <button class="btn-ghost" data-open-tab="${t.id}" type="button">Nova comanda</button>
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
      <div class="order-card" id="tab-card-${t.id}">
        <div class="order-head"><strong>Comanda #${t.id} · ${esc(t.tableName || 'Balcão')}${t.customerName ? ` · ${esc(t.customerName)}` : ''}</strong>
        <span class="status-chip" data-since="${esc(t.openedAt)}" data-prefix="aberta há " data-alert-after="120">aberta há ${elapsedLabel(t.openedAt)}</span></div>
        <p class="table-times">${t.hasOrdered
          ? `<span data-since="${esc(t.lastItemAt || '')}" data-prefix="último pedido há ">último pedido há ${elapsedLabel(t.lastItemAt)}</span> · ${qtos(t.itemsCount, 'item', 'itens')}`
          : `<span class="late" data-since="${esc(t.openedAt)}" data-prefix="sem pedido ainda · " data-alert-after="15">sem pedido ainda · ${elapsedLabel(t.openedAt)}</span>`}
        ${(Date.now() - new Date(t.openedAt).getTime()) > 2 * 3600 * 1000 ? ' · <strong class="late">comanda aberta há mais de 2h</strong>' : ''}</p>
        ${t.items.length ? `<div class="order-items">${t.items.map((i) => `
          <div class="tab-item-row"><span>${esc(i.productName)}${i.addons.length ? ` (${i.addons.map((a) => `${a.qty}x ${esc(a.name)}`).join(', ')})` : ''}${i.note ? ` — ${esc(i.note)}` : ''} — <strong>${money(i.lineTotalCents)}</strong></span>
          <span class="qty-stepper">
            <button class="icon-btn" data-item-qty="${t.id}:${i.id}:${i.qty - 1}" type="button" aria-label="Diminuir quantidade">−</button>
            <strong>${i.qty}</strong>
            <button class="icon-btn" data-item-qty="${t.id}:${i.id}:${i.qty + 1}" type="button" aria-label="Aumentar quantidade">+</button>
            <button class="icon-btn" data-remove-item="${t.id}:${i.id}" type="button">Remover</button>
          </span></div>`).join('')}</div>`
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
        <tbody>${salon.historyToday.map((t) => `<tr><td data-label="Comanda">#${t.id}</td><td data-label="Mesa">${esc(t.tableName || 'Balcão')}</td><td data-label="Cliente">${esc(t.customerName || '—')}</td>
        <td data-label="Situação">${t.status === 'fechada' ? 'Fechada' : 'Cancelada'}</td><td data-label="Pagamento">${TAB_PAYMENT_LABEL[t.paymentMethod] || '—'}</td><td data-label="Total">${money(t.totalCents)}</td></tr>`).join('')}</tbody></table>`
        : '<p><small class="dim">Nenhuma comanda encerrada hoje.</small></p>'}
      </div>`;
    const guard = (fn) => async (e) => { try { await fn(e); } catch (err) { await avisoModal(err.message); } };
    document.getElementById('refreshSalao').addEventListener('click', renderSalao);
    const setupBtn = document.getElementById('setupTables');
    if (setupBtn) setupBtn.addEventListener('click', guard(async () => {
      await ownerApi('/tables/setup', { method: 'POST', body: { count: 8 } }); renderSalao();
    }));
    const openTab = async (tableId) => {
      const customerName = await entradaModal('Nome do cliente (opcional):') || '';
      await ownerApi('/tabs', { method: 'POST', body: { tableId, customerName } });
      renderSalao();
    };
    document.getElementById('tabBalcao').addEventListener('click', guard(() => openTab(null)));
    box.querySelectorAll('[data-open-tab]').forEach((b) => b.addEventListener('click', guard(() => openTab(Number(b.dataset.openTab)))));
    box.querySelectorAll('[data-del-table]').forEach((b) => b.addEventListener('click', guard(async () => {
      if (!await confirmarModal('Excluir esta mesa?', 'Excluir', true)) return;
      await ownerApi(`/tables/${b.dataset.delTable}`, { method: 'DELETE' }); renderSalao();
    })));
    box.querySelectorAll('[data-occupied-toggle]').forEach((input) => input.addEventListener('change', guard(async () => {
      const wanted = input.checked;
      input.disabled = true;
      try {
        await ownerApi(`/tables/${input.dataset.occupiedToggle}/occupied`, { method: 'PUT', body: { occupied: wanted } });
      } catch (err) {
        // Ex.: desocupar com comanda aberta com itens — o servidor recusa
        // sem perder nada e a tela volta ao estado real.
        await avisoModal(err.message);
      }
      renderSalao();
    })));
    box.querySelectorAll('[data-access-table]').forEach((b) => b.addEventListener('click', guard(async () => {
      const tableId = Number(b.dataset.accessTable);
      const tab = salon.openTabs.find((t) => t.tableId === tableId);
      if (tab) {
        const card = document.getElementById(`tab-card-${tab.id}`);
        if (card) {
          card.scrollIntoView({ behavior: 'smooth', block: 'start' });
          card.classList.add('highlight');
          setTimeout(() => card.classList.remove('highlight'), 2200);
        }
        return;
      }
      if (await confirmarModal('Esta mesa ainda não tem comanda aberta. Abrir uma comanda agora?', 'Abrir comanda')) await openTab(tableId);
    })));
    box.querySelectorAll('[data-item-qty]').forEach((b) => b.addEventListener('click', guard(async () => {
      const [tabId, itemId, qty] = b.dataset.itemQty.split(':');
      await ownerApi(`/tabs/${tabId}/items/${itemId}`, { method: 'PUT', body: { qty: Number(qty) } });
      renderSalao();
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
      if (!await confirmarModal(`Fechar a comanda em ${money(Number(b.dataset.total))} no ${TAB_PAYMENT_LABEL[paymentMethod]}?`, 'Fechar comanda')) return;
      await ownerApi(`/tabs/${b.dataset.closeTab}/close`, { method: 'POST', body: { paymentMethod } });
      renderSalao();
    })));
    box.querySelectorAll('[data-cancel-tab]').forEach((b) => b.addEventListener('click', guard(async () => {
      if (!await confirmarModal('Cancelar esta comanda? Ela não entra no financeiro.', 'Cancelar comanda', true)) return;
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
      <div class="acoes-da-tela"><div class="row-actions" style="margin:0;align-items:end">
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
          ${cmp.categories.map((c) => `<tr><td data-label="Categoria">${esc(c.category)}</td><td data-label="Mês comparado">${money(c.compareCents)}</td>
            <td data-label="Este mês">${money(c.currentCents)}</td><td data-label="Diferença">${diffLabel(c.diffCents)}</td></tr>`).join('')
            || '<tr><td colspan="4"><small class="dim">Sem despesas nos dois meses.</small></td></tr>'}
          <tr><td data-label="Categoria"><strong>Total de despesas</strong></td><td data-label="Mês comparado"><strong>${money(cmp.summary.expensesCents)}</strong></td>
            <td data-label="Este mês"><strong>${money(s.expensesCents)}</strong></td><td data-label="Diferença"><strong>${diffLabel(cmp.expensesDiffCents)}</strong></td></tr>
          <tr><td data-label="Categoria"><strong>Faturamento</strong></td><td data-label="Mês comparado"><strong>${money(cmp.summary.revenueCents)}</strong></td>
            <td data-label="Este mês"><strong>${money(s.revenueCents)}</strong></td><td data-label="Diferença"><strong>${diffLabel(cmp.revenueDiffCents)}</strong></td></tr>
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
            <td data-label="Data">${esc(e.entryDate.split('-').reverse().join('/'))}</td>
            <td data-label="Tipo">${e.kind === 'receita' ? 'Receita' : 'Despesa'}</td>
            <td data-label="Categoria">${esc(e.category)}</td>
            <td data-label="Descrição">${esc(e.description)}${e.source === 'lista_mercado' ? ' <small class="dim">(lista de mercado)</small>' : ''}</td>
            <td data-label="Valor">${e.kind === 'receita' ? '+' : '−'}${money(e.amountCents)}</td>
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
      ${f.salonTodayCount ? `<div class="notice-box">Salão hoje: ${money(f.salonTodayCents)} em ${qtos(f.salonTodayCount, 'comanda fechada', 'comandas fechadas')} — já incluído nos totais acima.</div>` : ''}
      <div class="card">
        <h2>Últimos 7 dias</h2>
        <div class="bars">${f.daily.map((d) => `<div class="bar-wrap"><div class="bar" style="height:${Math.max(3, Math.round((d.totalCents / maxDaily) * 110))}px"></div>${esc(d.day)}<br>${money(d.totalCents)}</div>`).join('')}</div>
      </div>
      <div class="card">
        <h2>Mais vendidos no mês</h2>
        ${s.topProducts.length ? `<table><thead><tr><th>Produto</th><th>Quantidade</th><th>Total</th></tr></thead><tbody>
          ${s.topProducts.map((t) => `<tr><td data-label="Produto">${esc(t.name)}</td><td data-label="Quantidade">${t.qty}</td><td data-label="Total">${money(t.totalCents)}</td></tr>`).join('')}</tbody></table>`
          : '<p><small class="dim">Sem vendas neste mês.</small></p>'}
      </div>
      <div class="fin-chat-card">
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
        <form id="finAskForm" class="row-actions fin-ask" style="align-items:end">
          <input id="finQuestion" type="text" maxlength="500"
            placeholder="Pergunte sobre gastos, faturamento, lucro…">
          <button class="btn" type="submit">Perguntar</button>
        </form>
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
      if (!await confirmarModal('Excluir este lançamento?', 'Excluir', true)) return;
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
        <h2 class="so-leitor">Estoque</h2>
        ${lowCount ? `<div class="notice-box">${qtos(lowCount, 'item', 'itens')} no nível mínimo ou abaixo.
          <button class="btn-ghost" id="invToList" type="button">Enviar itens em falta para a lista de mercado</button></div>` : ''}
        <div class="row-actions form-itens">
          <label class="mini-campo largo"><span>Item</span><input class="mini-input" id="invName" type="text" maxlength="80" placeholder="Ex.: Mussarela"></label>
          <label class="mini-campo"><span>Quantidade</span><input class="mini-input" id="invQty" type="number" step="any" placeholder="0"></label>
          <label class="mini-campo"><span>Unidade</span><input class="mini-input" id="invUnit" type="text" maxlength="10" placeholder="kg"></label>
          <label class="mini-campo"><span>Mínimo</span><input class="mini-input" id="invMin" type="number" step="any" placeholder="0"></label>
          <label class="mini-campo"><span>Custo por unidade</span><input class="mini-input" id="invCost" type="text" inputmode="decimal" placeholder="0,00"></label>
          <button class="btn" id="invAdd" type="button">Adicionar</button>
        </div>
        <div id="invError"></div>
        <table><thead><tr><th>Item</th><th>Quantidade</th><th>Mínimo</th><th>Custo unitário</th><th>Valor em estoque</th><th></th></tr></thead><tbody>
          ${items.map((i) => `<tr>
            <td data-label="Item" class="cell-title">${esc(i.name)}${i.low ? ' <span class="low">· em falta</span>' : ''}</td>
            <td data-label="Quantidade"><button class="icon-btn" type="button" data-adjust="${i.id}:-1">−</button> <strong>${i.qty}</strong> ${esc(i.unit)} <button class="icon-btn" type="button" data-adjust="${i.id}:1">+</button></td>
            <td data-label="Mínimo">${i.minQty} ${esc(i.unit)}</td>
            <td data-label="Custo unitário"><input class="mini-input" type="text" inputmode="decimal" data-cost="${i.id}" value="${inputFromCents(i.costCents)}" style="width:90px"></td>
            <td data-label="Valor em estoque">${money(Math.round((i.costCents || 0) * i.qty))}</td>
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
      await avisoModal(result.added ? `${qtos(result.added, 'item adicionado', 'itens adicionados')} à lista de mercado.` : 'Os itens em falta já estão na lista.');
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
        <h2 class="so-leitor">Lista de mercado</h2>
        <div class="stat-grid">
          <div class="stat"><div class="label">Estimado (a comprar)</div><div class="value">${money(estimatedTotal)}</div><small class="dim">${qtos(pending.length, 'item', 'itens')}</small></div>
          <div class="stat"><div class="label">Pago (comprado)</div><div class="value">${money(paidTotal)}</div><small class="dim">${qtos(bought.length, 'item', 'itens')}</small></div>
        </div>
        <div class="row-actions form-itens">
          <label class="mini-campo largo"><span>Item</span><input class="mini-input" id="shopName" type="text" maxlength="80" placeholder="Ex.: Tomate"></label>
          <label class="mini-campo"><span>Quantidade</span><input class="mini-input" id="shopQty" type="number" step="any" placeholder="0"></label>
          <label class="mini-campo"><span>Unidade</span><input class="mini-input" id="shopUnit" type="text" maxlength="10" placeholder="kg"></label>
          <label class="mini-campo"><span>Preço estimado</span><input class="mini-input" id="shopEstimated" type="text" inputmode="decimal" placeholder="0,00"></label>
          <button class="btn" id="shopAdd" type="button">Adicionar</button>
          <button class="btn-ghost" id="shopFromStock" type="button">Adicionar itens em falta do estoque</button>
        </div>
        <div id="shopError"></div>
        <table><thead><tr><th>Item</th><th>Quantidade</th><th>Estimado</th><th>Pago / comprar</th><th></th></tr></thead><tbody>
          ${items.map((i) => `<tr>
            <td data-label="Item" class="cell-title" style="${i.bought ? 'text-decoration:line-through;color:var(--ink-dim)' : ''}">${esc(i.name)}
              ${i.bought ? `<br><small class="dim">comprado${i.boughtAt ? ` em ${new Date(i.boughtAt).toLocaleDateString('pt-BR')}` : ''}</small>` : ''}</td>
            <td data-label="Quantidade">${i.qty} ${esc(i.unit)}</td>
            <td data-label="Estimado">${i.estimatedPriceCents ? money(i.estimatedPriceCents) : '—'}</td>
            <td data-label="Pago / comprar">${i.bought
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
      await avisoModal(result.added ? `${qtos(result.added, 'item adicionado', 'itens adicionados')} à lista.` : 'Nenhum item em falta no estoque.');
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
        <h2 class="so-leitor">Avaliações dos clientes</h2>
        ${reviews.map((r) => `<div style="padding:10px 0;border-bottom:1px solid var(--line)">
          <strong>${'★'.repeat(r.stars)}${'☆'.repeat(5 - r.stars)}</strong> · pedido #${r.orderId}
          <small class="dim"> · ${new Date(r.createdAt).toLocaleString('pt-BR')}</small>
          ${r.comment ? `<div>${esc(r.comment)}</div>` : ''}
        </div>`).join('') || '<p><small class="dim">Nenhuma avaliação ainda. Elas chegam quando o cliente avalia após a entrega.</small></p>'}
      </div>`;
  } catch (err) { tabError(err); }
}

/* ---------- personalização: tema, layout, logo e QR Code ---------- */
const STORE_THEMES_UI = [
  ['atual', 'Cobalto', ['#2f3bf0', '#7f8bff', '#8fc9f7']],
  ['padrao-azul', 'Azul', ['#0a6fd8', '#7cc4f7', '#ffc93c']],
  ['acai-roxo', 'Açaí roxo', ['#6d28d9', '#c9b2ff', '#8fe0b8']],
  ['hamburguer-laranja', 'Hambúrguer laranja', ['#e5480a', '#ffc93c', '#8fc9f7']],
  ['hotdog-vermelho', 'Hot dog vermelho', ['#d3123c', '#ff9bb0', '#ffc93c']],
];
const THEME_QR_COLOR = {
  atual: '#2f3bf0', 'padrao-azul': '#1d4ed8', 'acai-roxo': '#6d28d9',
  'hamburguer-laranja': '#c2410c', 'hotdog-vermelho': '#b91c1c',
};

async function renderPersonalizacao() {
  const box = document.getElementById('tabContent');
  try {
    const { store: s } = await ownerApi('/store');
    state.store = s;
    applyDashboardTheme(s);
    const menuUrl = `${location.origin}/loja/${s.slug}`;
    const dashTheme = s.dashboardTheme === 'claro' ? 'claro' : 'escuro';
    const dashAccent = (s.dashboardAccent || '#ff7a1a').toLowerCase();
    box.innerHTML = `
      <div class="card">
        <h2>Tema do cardápio</h2>
        <p><small class="dim">Vale só para o cardápio da sua loja, na tela do cliente.</small></p>
        <div id="persError"></div>
        <div class="theme-grid">
          ${STORE_THEMES_UI.map(([id, label, colors]) => `
            <button class="theme-card ${s.theme === id ? 'active' : ''}" type="button" data-theme="${id}">
              <span class="theme-swatches">${colors.map((c) => `<span style="background:${c}"></span>`).join('')}</span>
              ${label}${s.theme === id ? ' · em uso' : ''}
            </button>`).join('')}
        </div>
      </div>
      <div class="card">
        <h2>Tema da dashboard</h2>
        <p><small class="dim">Vale só para este painel do dono — não muda o cardápio do cliente.
        Fica salvo na sua loja e volta do mesmo jeito no próximo login.</small></p>
        <div class="row-actions" style="margin:0 0 14px">
          <button class="${dashTheme === 'escuro' ? 'btn' : 'btn-ghost'}" type="button" data-dash-theme="escuro">Escuro${dashTheme === 'escuro' ? ' · em uso' : ''}</button>
          <button class="${dashTheme === 'claro' ? 'btn' : 'btn-ghost'}" type="button" data-dash-theme="claro">Claro${dashTheme === 'claro' ? ' · em uso' : ''}</button>
        </div>
        <p style="margin:0 0 10px"><small class="dim">Cor de destaque (botões e destaques do painel):</small></p>
        <div class="accent-grid">
          ${DASHBOARD_ACCENTS_UI.map(([color, label]) => `
            <button class="accent-swatch ${dashAccent === color ? 'active' : ''}" type="button"
              data-dash-accent="${color}" title="${label}" aria-label="Cor de destaque ${label}"
              style="background:${color === '#ff7a1a' ? '#3b46f1' : color}"></button>`).join('')}
          <label class="accent-picker">Outra cor
            <input type="color" id="dashAccentPicker" value="${esc(dashAccent)}" aria-label="Escolher outra cor de destaque">
          </label>
        </div>
      </div>
      <div class="card">
        <h2>Layout dos produtos</h2>
        <div class="row-actions" style="margin:0">
          <button class="${s.productLayout === 'lista' ? 'btn' : 'btn-ghost'}" type="button" data-layout="lista">Lista</button>
          <button class="${s.productLayout === 'grade' ? 'btn' : 'btn-ghost'}" type="button" data-layout="grade">Grade</button>
        </div>
        <p><small class="dim">Lista: um produto por linha, foto ao lado. Grade: cartões lado a lado, foto em cima.</small></p>
      </div>
      <div class="card">
        <h2>Logo da loja</h2>
        <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">
          ${s.logoUrl ? `<img class="logo-preview" src="${esc(s.logoUrl)}" alt="Logo atual">` : '<p><small class="dim">Nenhuma logo ainda. Ela aparece no topo do cardápio do cliente e pode ir no centro do QR Code.</small></p>'}
          <div>
            <input id="logoFile" type="file" accept="image/jpeg,image/png,image/webp">
            ${s.logoUrl ? '<div class="row-actions"><button class="btn-danger" id="logoRemove" type="button">Remover logo</button></div>' : ''}
          </div>
        </div>
      </div>
      <div class="card">
        <h2>Topo da loja</h2>
        <p><small class="dim">É a primeira tela que o cliente vê: capa com foto borrada, logo e nome em
        destaque, slogan e a barra de informações. Mude quando quiser — vale na hora no cardápio,
        sem republicar nada. Campo vazio usa o padrão bonito da plataforma.</small></p>
        <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap;margin-bottom:12px">
          ${s.coverUrl ? `<img class="cover-preview" src="${esc(s.coverUrl)}" alt="Capa atual">` : '<p><small class="dim">Sem capa própria: o cardápio usa a foto padrão do segmento, borrada ao fundo.</small></p>'}
          <div>
            <label class="field">Foto de capa
              <input id="coverFile" type="file" accept="image/jpeg,image/png,image/webp">
            </label>
            ${s.coverUrl ? '<div class="row-actions"><button class="btn-danger" id="coverRemove" type="button">Remover capa</button></div>' : ''}
          </div>
        </div>
        <div class="field"><label>Slogan (embaixo do nome da loja)</label>
          <input id="heroTagline" type="text" maxlength="120" value="${esc(s.tagline || '')}" placeholder="Ex.: Sabor em cada fatia"></div>
        <div class="field"><label>Horário de funcionamento</label>
          <input id="heroHours" type="text" maxlength="120" value="${esc(s.openingHours || '')}" placeholder="Ex.: Todos os dias, das 18h às 23h"></div>
        <div class="field"><label>Chamada do topo</label>
          <input id="heroCall" type="text" maxlength="60" value="${esc(s.heroCall || '')}" placeholder="Peça já a sua!"></div>
        <div class="row-actions">
          <button class="btn" id="heroSave" type="button">Salvar topo da loja</button>
          <a class="btn-ghost" href="/loja/${esc(s.slug)}" target="_blank" rel="noopener" style="text-decoration:none">Ver como ficou</a>
        </div>
      </div>
      <div class="card">
        <h2>QR Code do cardápio</h2>
        <p><small class="dim">Imprima para a mesa, a embalagem ou a vitrine. Aponta para o link público da sua loja:</small></p>
        <div class="link-box">${esc(menuUrl)}</div>
        <div class="qr-box">
          <canvas id="qrCanvas" width="280" height="280" hidden></canvas>
          <div>
            <div id="qrStatus"><small class="dim">Gerando QR Code…</small></div>
            <label class="field" style="margin-top:10px"><input type="checkbox" id="qrLogo" ${s.logoUrl ? 'checked' : 'disabled'} style="width:auto"> Logo no centro do QR Code</label>
            <div class="row-actions">
              <button class="btn" id="qrDownload" type="button" disabled>Baixar PNG</button>
              <a class="btn-whats" href="https://wa.me/?text=${encodeURIComponent(`Peça pelo nosso cardápio digital: ${menuUrl}`)}" target="_blank" rel="noopener">Compartilhar no WhatsApp</a>
              <button class="btn-ghost" id="qrCopy" type="button">Copiar link</button>
              <a class="btn-ghost" href="/loja/${esc(s.slug)}" target="_blank" rel="noopener" style="text-decoration:none">Ver cardápio público</a>
            </div>
          </div>
        </div>
      </div>`;

    const errBox = document.getElementById('persError');
    const failMsg = (err) => { errBox.innerHTML = `<div class="error-box">${esc(err.message)}</div>`; };
    box.querySelectorAll('[data-theme]').forEach((btn) => btn.addEventListener('click', async () => {
      try { await saveSettings({ theme: btn.dataset.theme }); renderPersonalizacao(); } catch (err) { failMsg(err); }
    }));
    box.querySelectorAll('[data-layout]').forEach((btn) => btn.addEventListener('click', async () => {
      try { await saveSettings({ productLayout: btn.dataset.layout }); renderPersonalizacao(); } catch (err) { failMsg(err); }
    }));
    box.querySelectorAll('[data-dash-theme]').forEach((btn) => btn.addEventListener('click', async () => {
      try { await saveSettings({ dashboardTheme: btn.dataset.dashTheme }); renderPersonalizacao(); } catch (err) { failMsg(err); }
    }));
    box.querySelectorAll('[data-dash-accent]').forEach((btn) => btn.addEventListener('click', async () => {
      try { await saveSettings({ dashboardAccent: btn.dataset.dashAccent }); renderPersonalizacao(); } catch (err) { failMsg(err); }
    }));
    document.getElementById('dashAccentPicker').addEventListener('change', async (event) => {
      try { await saveSettings({ dashboardAccent: event.target.value }); renderPersonalizacao(); } catch (err) { failMsg(err); }
    });
    document.getElementById('logoFile').addEventListener('change', async (event) => {
      const file = event.target.files[0];
      if (!file) return;
      try {
        const dataUrl = await resizePhoto(file);
        const uploaded = await ownerApi('/uploads', { method: 'POST', body: { dataUrl } });
        await saveSettings({ logoUploadId: uploaded.id });
        renderPanel();
      } catch (err) { failMsg(err); }
    });
    const logoRemove = document.getElementById('logoRemove');
    if (logoRemove) logoRemove.addEventListener('click', async () => {
      try { await saveSettings({ logoUploadId: null }); renderPanel(); } catch (err) { failMsg(err); }
    });
    document.getElementById('coverFile').addEventListener('change', async (event) => {
      const file = event.target.files[0];
      if (!file) return;
      try {
        const dataUrl = await resizePhoto(file);
        const uploaded = await ownerApi('/uploads', { method: 'POST', body: { dataUrl } });
        await saveSettings({ coverUploadId: uploaded.id });
        renderPersonalizacao();
      } catch (err) { failMsg(err); }
    });
    const coverRemove = document.getElementById('coverRemove');
    if (coverRemove) coverRemove.addEventListener('click', async () => {
      try { await saveSettings({ coverUploadId: null }); renderPersonalizacao(); } catch (err) { failMsg(err); }
    });
    document.getElementById('heroSave').addEventListener('click', async () => {
      try {
        await saveSettings({
          tagline: document.getElementById('heroTagline').value.trim(),
          openingHours: document.getElementById('heroHours').value.trim(),
          heroCall: document.getElementById('heroCall').value.trim(),
        });
        errBox.innerHTML = '<div class="ok-box">Topo da loja salvo. Já está valendo no cardápio do cliente.</div>';
      } catch (err) { failMsg(err); }
    });
    document.getElementById('qrCopy').addEventListener('click', async (event) => {
      try {
        await navigator.clipboard.writeText(menuUrl);
        event.target.textContent = 'Link copiado';
      } catch { await entradaModal('Copie o link do cardápio:', menuUrl, true); }
    });
    document.getElementById('qrDownload').addEventListener('click', () => {
      const canvas = document.getElementById('qrCanvas');
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `qr-cardapio-${s.slug}.png`;
      a.click();
    });
    const drawQr = () => drawQrCode(menuUrl, s);
    document.getElementById('qrLogo').addEventListener('change', drawQr);
    drawQr();
  } catch (err) { tabError(err); }
}

/* QR Code gerado no navegador, biblioteca carregada sob demanda via CDN.
   Se a biblioteca não carregar (sem internet), o link continua visível
   para copiar/compartilhar — nada fica fingido. */
async function drawQrCode(menuUrl, store) {
  const canvas = document.getElementById('qrCanvas');
  const status = document.getElementById('qrStatus');
  const downloadBtn = document.getElementById('qrDownload');
  if (!canvas) return;
  try {
    await loadScriptOnce('https://cdn.jsdelivr.net/npm/qrcode@1.5.3/build/qrcode.min.js');
    if (!window.QRCode || !window.QRCode.toCanvas) throw new Error('biblioteca de QR indisponível');
    await window.QRCode.toCanvas(canvas, menuUrl, {
      width: 280,
      margin: 2,
      errorCorrectionLevel: 'H',
      color: { dark: THEME_QR_COLOR[store.theme] || '#111111', light: '#ffffff' },
    });
    canvas.hidden = false;
    const withLogo = document.getElementById('qrLogo');
    if (store.logoUrl && withLogo && withLogo.checked) {
      await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          const ctx = canvas.getContext('2d');
          const size = Math.round(canvas.width * 0.22);
          const x = Math.round((canvas.width - size) / 2);
          const y = Math.round((canvas.height - size) / 2);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(x - 6, y - 6, size + 12, size + 12);
          ctx.drawImage(img, x, y, size, size);
          resolve();
        };
        img.onerror = resolve;
        img.src = store.logoUrl;
      });
    }
    status.innerHTML = '<small class="dim">QR Code pronto, na cor do tema da loja.</small>';
    downloadBtn.disabled = false;
  } catch {
    canvas.hidden = true;
    downloadBtn.disabled = true;
    status.innerHTML = '<div class="notice-box">Não foi possível gerar o QR Code agora (a biblioteca carrega da internet). Use o link acima: copie ou compartilhe no WhatsApp.</div>';
  }
}

/* ---------- importar cardápio por foto ou texto (automático) ---------- */
/* Leitura avançada primeiro: a foto (reduzida) vai para
   POST /api/owner/:id/menu/import-photo (Workers AI visão no servidor),
   que respeita colunas/seções — o OCR simples misturava as duas colunas
   de cardápio de pizzaria e gerava lixo/preço absurdo. Se a leitura
   avançada estiver indisponível (503: sem binding, limite diário ou
   licença pendente), a tela avisa e cai para a leitura simples: OCR no
   navegador (Tesseract.js via CDN, idioma português). Anexou a foto (ou
   colou o texto) → lê → organiza → sobe sozinho, com progresso por etapas
   e contagem regressiva do tempo estimado. Item sem preço legível NÃO
   sobe com preço inventado e item suspeito (preço acima de R$ 300, nome
   com lixo) também fica fora: o servidor devolve as listas para o resumo
   final. Reimportar não duplica (servidor reaproveita a categoria e pula
   produto já existente). A conferência editável continua disponível,
   desligada por padrão.
   Anti-travamento (bug real no celular): a CSP do painel libera
   'wasm-unsafe-eval' para o Chrome compilar o Wasm do Tesseract, a foto é
   reduzida para no máximo 1600px antes da leitura e cada foto tem um
   limite de 90s — se passar, o leitor é encerrado e a tela é liberada
   com erro claro, nunca fica em "quase lá" para sempre. */
async function renderImport() {
  const box = document.getElementById('tabContent');
  let draft = null; // {categories:[{name, products:[{name, priceCents, description, addons:[...]}]}]}
  let busy = false;
  box.innerHTML = `
    <div class="card">
      <h2>Importar cardápio por foto</h2>
      <p><small class="dim">Anexe a foto do cardápio impresso e pronto: a leitura avançada lê a foto
      respeitando colunas e seções, organiza categorias e preços e sobe para o seu cardápio
      automaticamente. Se ela estiver indisponível, o sistema avisa e usa a leitura simples aqui no
      navegador. Foto nítida e reta lê melhor. Item sem preço legível não sobe com preço inventado, e
      item com preço suspeito também fica fora — os dois aparecem no resumo final para você conferir.</small></p>
      <div class="field"><label>Foto(s) do cardápio</label>
        <input id="importFiles" type="file" accept="image/*" multiple></div>
      <label class="field" style="display:block">
        <input type="checkbox" id="importReviewToggle" style="width:auto">
        Revisar antes de subir <small class="dim">(opcional — desligado, sobe automático)</small>
      </label>
      <div id="importVisionNotice"></div>
      <div id="importStatus"></div>
      <div class="field" style="margin-top:16px"><label>Ou cole o texto do cardápio</label>
        <textarea id="importText" rows="8" placeholder="LANCHES&#10;X-Burger R$ 24,90&#10;+ Ovo frito +R$ 3,00 (até 3)"></textarea></div>
      <button class="btn" id="importParseText" type="button">Subir texto colado automaticamente</button>
    </div>
    <div id="importReview"></div>`;

  const status = document.getElementById('importStatus');
  const reviewToggle = document.getElementById('importReviewToggle');
  const filesInput = document.getElementById('importFiles');
  const textInput = document.getElementById('importText');
  const textBtn = document.getElementById('importParseText');
  const STEPS = ['Lendo a foto', 'Organizando categorias e preços', 'Subindo para o cardápio', 'Pronto'];
  let progressTimer = null;

  /* Leitor de foto hospedado no próprio site (/painel/ocr/): não depende
     de CDN, não manda a foto para terceiros e casa sempre a versão. */
  const OCR_SCRIPT_URL = '/painel/ocr/tesseract.min.js';
  const OCR_TIMEOUT_MS = 120_000; // por foto, incluindo o preparo
  const OCR_MAX_SIDE_PX = 2000;   // foto que vai para a leitura avançada
  const VISION_TIMEOUT_MS = 90_000; // por foto, na leitura avançada
  let visaoForaDoAr = false; // falhou nesta importação: não insiste foto a foto

  /* Pré-carrega o leitor ao abrir a aba, sem bloquear a tela. */
  loadScriptOnce(OCR_SCRIPT_URL).catch(() => {});

  /* Progresso honesto: tempo estimado em segundos + contagem regressiva +
     barra por etapas. Se passar da estimativa, diz que está quase lá em
     vez de fingir que terminou. */
  function showProgress(stepIndex, estimateSeconds, detail, firstStepLabel) {
    const steps = [firstStepLabel || STEPS[0], ...STEPS.slice(1)];
    const startedAt = Date.now();
    clearInterval(progressTimer);
    const draw = () => {
      const elapsed = (Date.now() - startedAt) / 1000;
      const remaining = Math.max(0, Math.ceil(estimateSeconds - elapsed));
      const pct = Math.min(96, Math.round((elapsed / Math.max(1, estimateSeconds)) * 100));
      status.innerHTML = `
        <div class="import-progress" role="status" aria-live="polite">
          <div class="eta">${remaining > 0
            ? `Tempo estimado: cerca de ${estimateSeconds} segundos · faltam ~${remaining}s`
            : 'Quase lá — levando um pouco mais que o estimado…'}</div>
          <div class="import-bar"><span style="width:${pct}%"></span></div>
          <ol class="import-steps">
            ${steps.map((label, i) => `<li class="${i < stepIndex ? 'done' : i === stepIndex ? 'doing' : ''}">
              ${i < stepIndex ? '✓' : i === stepIndex ? '…' : '○'} ${label}${i === stepIndex && detail ? ` — ${esc(detail)}` : ''}</li>`).join('')}
          </ol>
        </div>`;
    };
    draw();
    progressTimer = setInterval(draw, 500);
    return {
      setStep(nextIndex, nextDetail) { stepIndex = nextIndex; detail = nextDetail; draw(); },
      stop() { clearInterval(progressTimer); progressTimer = null; },
    };
  }
  function showError(html) {
    clearInterval(progressTimer);
    status.innerHTML = html;
  }
  function setBusy(value) {
    busy = value;
    filesInput.disabled = value;
    textBtn.disabled = value;
    reviewToggle.disabled = value;
  }

  function draftPayload() {
    return {
      categories: draft.categories.map((cat) => ({
        name: cat.name.trim(),
        products: cat.products.map((p) => ({
          name: p.name.trim(),
          priceCents: p.priceCents === undefined ? null : p.priceCents,
          description: (p.description || '').trim(),
          addons: p.addons.map((a) => ({
            name: a.name.trim(),
            priceCents: a.priceCents === undefined ? null : a.priceCents,
            maxQty: a.maxQty || 1,
          })),
        })),
      })).filter((cat) => cat.name && cat.products.length),
    };
  }

  function showDone(result) {
    clearInterval(progressTimer);
    status.innerHTML = '';
    const created = result.created || result;
    const noPrice = result.skippedNoPrice || [];
    const suspect = result.skippedSuspect || [];
    const duplicates = result.skippedDuplicates || [];
    const slug = state.store.slug;
    document.getElementById('importReview').innerHTML = `
      <div class="card import-done">
        <h2>Cardápio digital pronto</h2>
        <p>Subiram para a sua loja: <strong>${qtos(created.categories, 'categoria nova', 'categorias novas')}</strong>${result.reusedCategories ? ` (+ ${qtos(result.reusedCategories, 'reaproveitada')})` : ''},
        <strong>${qtos(created.products, 'produto')}</strong> e <strong>${qtos(created.addons, 'adicional', 'adicionais')}</strong>.</p>
        ${noPrice.length ? `
          <div class="notice-box"><strong>Não subiu por falta de preço</strong> (nenhum preço foi inventado):
            <ul style="margin:8px 0 0;padding-left:18px">
              ${noPrice.map((item) => `<li>${esc(item.name)}${item.kind === 'adicional' ? ` (adicional de ${esc(item.product || '')})` : ''} — categoria ${esc(item.category)}</li>`).join('')}
            </ul>
            Para completar: cadastre o item com o preço na aba <strong>Produtos</strong>, ou importe a foto de novo
            com o preço legível (o que já subiu não duplica).</div>` : ''}
        ${suspect.length ? `
          <div class="notice-box"><strong>Não subiu: preço suspeito/confirmar</strong>
            (a leitura pode ter misturado colunas — nada absurdo foi publicado):
            <ul style="margin:8px 0 0;padding-left:18px">
              ${suspect.map((item) => `<li>${esc(item.name)}${item.kind === 'adicional' ? ` (adicional de ${esc(item.product || '')})` : ''} — categoria ${esc(item.category)}${item.priceCents != null ? ` · lido como ${money(item.priceCents)}` : ''} · ${esc(item.reason || 'confirmar')}</li>`).join('')}
            </ul>
            Se o item for real, cadastre com o preço certo na aba <strong>Produtos</strong>.</div>` : ''}
        ${duplicates.length ? `
          <div class="notice-box"><strong>Já existia e não foi duplicado:</strong>
            ${duplicates.map((item) => esc(item.name)).join(', ')}.
            Para mudar preço de item existente, edite na aba <strong>Produtos</strong>.</div>` : ''}
        <div class="row-actions">
          <a class="btn" href="/loja/${esc(slug)}" target="_blank" rel="noopener" style="text-decoration:none">Ver cardápio</a>
          <button class="btn-ghost" id="importAgain" type="button">Importar outra foto</button>
        </div>
      </div>`;
    document.getElementById('importAgain').addEventListener('click', renderImport);
    document.getElementById('importReview').scrollIntoView({ behavior: 'smooth' });
  }

  async function uploadDraft(progress, autoPublish = false, manualReview = false) {
    if (progress) progress.setStep(2);
    const result = await ownerApi('/menu/import', {
      method: 'POST',
      body: { ...draftPayload(), autoPublish: !!autoPublish, manualReview: !!manualReview },
    });
    if (progress) progress.setStep(3);
    draft = null;
    showDone(result);
    return result;
  }

  async function processText(text, progress) {
    if (progress) progress.setStep(1);
    draft = window.MenuParser.parseMenuText(text);
    await processDraft(progress);
  }

  /* Leitura não confiável: NADA sobe automático. Tela honesta com o
     motivo (números da leitura) e três saídas: outra foto, revisar/
     editar o que foi lido, ou colar o texto. O draft fica guardado
     para a revisão — publicar depois da edição é decisão do dono. */
  function showLowQuality(quality) {
    clearInterval(progressTimer);
    status.innerHTML = '';
    const q = quality || {};
    document.getElementById('importReview').innerHTML = `
      <div class="card">
        <h2>A leitura dessa foto não ficou confiável, nada foi publicado</h2>
        <p>Para não subir item bugado para o seu cardápio, a publicação automática foi barrada.
        Leitura: <strong>${qtos(q.valid ?? 0, 'produto válido', 'produtos válidos')} com preço</strong> de ${q.total ?? 0} lido(s)${q.noPrice ? `, ${q.noPrice} sem preço` : ''}${q.broken ? `, ${q.broken} com nome quebrado` : ''}.</p>
        ${(q.reasons || []).length ? `<div class="notice-box"><strong>Por que barrou:</strong>
          <ul style="margin:8px 0 0;padding-left:18px">${q.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>` : ''}
        <p><small class="dim">Foto em duas colunas, com fundo muito desenhado ou texto pequeno costuma ler assim na leitura simples.
        Foto nítida, reta e de perto lê melhor.</small></p>
        <div class="row-actions">
          <button class="btn" id="lowQualityReview" type="button">Revisar/editar antes de subir</button>
          <button class="btn-ghost" id="lowQualityRetry" type="button">Tentar outra foto</button>
          <button class="btn-ghost" id="lowQualityPaste" type="button">Colar o texto do cardápio</button>
        </div>
      </div>`;
    document.getElementById('lowQualityReview').addEventListener('click', () => {
      status.innerHTML = '<div class="ok-box">Confira e edite abaixo. Só sobe quando você clicar em publicar.</div>';
      drawReview();
    });
    document.getElementById('lowQualityRetry').addEventListener('click', () => filesInput.click());
    document.getElementById('lowQualityPaste').addEventListener('click', () => {
      textInput.scrollIntoView({ behavior: 'smooth' });
      textInput.focus();
    });
    document.getElementById('importReview').scrollIntoView({ behavior: 'smooth' });
  }

  /* Sobe o draft já lido (visão, OCR ou texto), respeitando a revisão
     opcional. Leitura de FOTO (visão ou OCR) só sobe automática se
     passar na qualidade mínima; texto colado pelo dono e revisão
     manual não passam pela trava. */
  async function processDraft(progress, fromPhoto = false) {
    if (progress) progress.setStep(1);
    const total = draft.categories.reduce((sum, cat) => sum + cat.products.length, 0);
    if (!total) {
      if (progress) progress.stop();
      showError(`<div class="error-box">Não consegui estruturar itens desse conteúdo.
        Confira se a foto está nítida e reta, tente outra foto ou cole o texto do cardápio abaixo —
        ele sobe pelo mesmo fluxo automático.</div>`);
      textInput.focus();
      return;
    }
    if (reviewToggle.checked) {
      if (progress) progress.stop();
      status.innerHTML = '<div class="ok-box">Leitura pronta. Revise abaixo e clique em publicar quando estiver certo.</div>';
      drawReview();
      return;
    }
    if (fromPhoto && window.MenuParser && window.MenuParser.assessImportQuality) {
      const quality = window.MenuParser.assessImportQuality(draft.categories);
      if (!quality.ok) {
        if (progress) progress.stop();
        showLowQuality(quality);
        return;
      }
    }
    try {
      await uploadDraft(progress, fromPhoto);
    } catch (err) {
      if (progress) progress.stop();
      if (err && err.code === 'import_low_quality') {
        showLowQuality(err.data && err.data.quality);
        return;
      }
      /* A leitura NÃO se perde num erro de envio: o draft fica guardado
         e o botão reenvia as informações lidas sem precisar da foto. */
      showError(`<div class="error-box">Li o cardápio, mas o envio falhou agora (${esc(err.message)}).
        As informações lidas estão guardadas aqui — toque para enviar de novo, sem anexar a foto outra vez.</div>
        <div class="row-actions" style="margin-top:10px">
          <button class="btn" id="importRetryUpload" type="button">Enviar as informações lidas</button>
        </div>`);
      document.getElementById('importRetryUpload').addEventListener('click', async () => {
        setBusy(true);
        try { await processDraft(showProgress(2, 10), fromPhoto); }
        finally { setBusy(false); }
      });
    }
  }

  /* Foto de celular vem gigante (4000px+) e o OCR demora ou trava nela.
     Reduz o lado maior para 1600px em JPEG antes de ler; qualquer falha
     aqui devolve o arquivo original e a leitura segue do mesmo jeito. */
  async function resizePhotoForOcr(file) {
    let bitmap = null;
    let objectUrl = null;
    try {
      let source = null;
      if (window.createImageBitmap) {
        try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
        catch { try { bitmap = await createImageBitmap(file); } catch { bitmap = null; } }
        source = bitmap;
      }
      if (!source) {
        objectUrl = URL.createObjectURL(file);
        source = await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error('imagem ilegível'));
          img.src = objectUrl;
        });
      }
      const width = source.width || source.naturalWidth;
      const height = source.height || source.naturalHeight;
      if (!width || !height) return file;
      const scale = Math.min(1, OCR_MAX_SIDE_PX / Math.max(width, height));
      if (scale === 1) return file; // já está no tamanho certo
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
      return blob || file;
    } catch {
      return file;
    } finally {
      if (bitmap && bitmap.close) bitmap.close();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  }

  /* Lê uma foto com limite de tempo. Estourou, encerra o leitor e devolve
     erro marcado (ocrTimeout) para a tela liberar com aviso claro. */
  async function ocrPhoto(file, progress, prefix) {
    let worker = null;
    let timedOut = false;
    let timer = null;
    const timeoutError = new Error('A leitura da foto demorou demais e foi cancelada.');
    timeoutError.ocrTimeout = true;
    const work = (async () => {
      progress.setStep(0, `${prefix}preparando o leitor (só na primeira vez)`);
      await loadScriptOnce(OCR_SCRIPT_URL);
      if (!window.Tesseract || !window.MenuOcr) throw new Error('Leitor de foto indisponível.');
      const lido = await window.MenuOcr.ler(file, {
        cancelado: () => timedOut,
        registrar: (w) => { worker = w; if (timedOut) w.terminate(); },
        aoProgredir: (etapa, fracao) => progress.setStep(0, `${prefix}${etapa}${fracao ? ` · ${Math.round(fracao * 100)}%` : ''}`),
      });
      if (!lido) throw timeoutError;
      return lido;
    })();
    try {
      return await Promise.race([
        work,
        new Promise((resolve, reject) => {
          timer = setTimeout(() => { timedOut = true; reject(timeoutError); }, OCR_TIMEOUT_MS);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      if (worker) { try { await worker.terminate(); } catch { /* já encerrado */ } }
    }
  }

  /* Aviso visível (fica na tela durante o progresso e no resumo) quando a
     leitura avançada falha e a foto cai para a leitura simples. */
  function showVisionFallbackNotice(err) {
    const notice = document.getElementById('importVisionNotice');
    if (!notice) return;
    const code = err && err.code;
    let reason;
    if (code === 'vision_license_needed') {
      reason = 'falta aceitar a licença do leitor avançado na Cloudflare (aceite único da dona da plataforma — avise a Sabrina/plataforma para liberar)';
    } else if (code === 'vision_limit') {
      reason = 'a leitura avançada atingiu o limite gratuito de hoje (volta amanhã)';
    } else if (code === 'vision_image_too_large' || code === 'vision_image_invalid') {
      reason = 'a foto não foi aceita pela leitura avançada (formato ou tamanho)';
    } else if (err && (err.name === 'AbortError' || /abort/i.test(String(err.message || '')))) {
      reason = 'a leitura avançada demorou demais e foi cancelada';
    } else {
      reason = 'a leitura avançada está indisponível agora';
    }
    const upstream = err && err.data && err.data.upstreamError
      ? ` Detalhe do servidor: ${esc(String(err.data.upstreamError).slice(0, 220))}` : '';
    notice.innerHTML = `<div class="notice-box">Aviso: ${esc(reason)}. Lendo a foto aqui no navegador — confira os itens no resumo final. Se a leitura não ficar confiável, nada sobe automático.${upstream}</div>`;
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Não foi possível preparar a foto.'));
      reader.readAsDataURL(blob);
    });
  }

  /* Leitura avançada de uma foto: reduz (1600px, igual ao OCR), converte
     para data URL e manda para o servidor (Workers AI visão) com limite
     de 90s. Devolve as categorias lidas; qualquer erro (503 de limite/
     licença/indisponível, timeout, rede) sobe para o chamador cair no OCR. */
  async function visionPhoto(file, progress, prefix) {
    progress.setStep(0, `${prefix}lendo a foto (leitura avançada)`);
    const reduced = await resizePhotoForOcr(file);
    let imageDataUrl = ['image/jpeg', 'image/png', 'image/webp'].includes(reduced.type)
      ? await blobToDataUrl(reduced)
      : await resizePhoto(file); // formato estranho (ex.: HEIC): reencoda em JPEG 1200px
    if (imageDataUrl.length > 3_000_000) imageDataUrl = await resizePhoto(file);
    if (imageDataUrl.length > 3_000_000) throw new Error('Foto grande demais para a leitura avançada.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), VISION_TIMEOUT_MS);
    try {
      const result = await ownerApi('/menu/import-photo', {
        method: 'POST',
        body: { imageDataUrl },
        signal: controller.signal,
      });
      const categories = Array.isArray(result.categories) ? result.categories : [];
      if (!categories.some((cat) => (cat.products || []).length)) {
        throw new Error('A leitura avançada não estruturou itens dessa foto.');
      }
      return categories;
    } finally {
      clearTimeout(timer);
    }
  }

  /* Mescla as categorias de várias fotos (e de leituras diferentes):
     categoria de mesmo nome vira uma só e produto repetido na mesma
     categoria entra uma vez. */
  function mergeImportCategories(groups) {
    const keyOf = (name) => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/\s+/g, ' ').trim();
    const merged = [];
    const byCategory = new Map();
    for (const categories of groups) {
      for (const cat of categories || []) {
        const catName = String(cat.name || '').trim();
        if (!catName) continue;
        let entry = byCategory.get(keyOf(catName));
        if (!entry) {
          entry = { name: catName, products: [], seen: new Set() };
          byCategory.set(keyOf(catName), entry);
          merged.push(entry);
        }
        for (const prod of cat.products || []) {
          const prodName = String(prod.name || '').trim();
          if (!prodName || entry.seen.has(keyOf(prodName))) continue;
          entry.seen.add(keyOf(prodName));
          entry.products.push({
            name: prodName,
            description: prod.description || '',
            priceCents: prod.priceCents === undefined ? null : prod.priceCents,
            addons: Array.isArray(prod.addons) ? prod.addons : [],
          });
        }
      }
    }
    return merged
      .filter((cat) => cat.products.length)
      .map((cat) => ({ name: cat.name, products: cat.products }));
  }

  filesInput.addEventListener('change', async () => {
    const files = [...filesInput.files];
    if (!files.length || busy) return;
    setBusy(true);
    document.getElementById('importReview').innerHTML = '';
    document.getElementById('importVisionNotice').innerHTML = '';
    /* Estimativa realista: a leitura avançada leva alguns segundos por
       foto; se cair para a leitura simples, a primeira ainda baixa o
       leitor e o idioma português. */
    visaoForaDoAr = false;
    const estimate = 15 + files.length * 12;
    const progress = showProgress(0, estimate, files.length > 1 ? `foto 1 de ${files.length} · ` : '', 'Lendo a foto (leitura avançada)');
    try {
      const groups = [];
      const ocrTexts = [];
      for (let i = 0; i < files.length; i++) {
        const prefix = files.length > 1 ? `foto ${i + 1} de ${files.length} · ` : '';
        let avancada = null;
        if (!visaoForaDoAr) {
          try {
            avancada = await visionPhoto(files[i], progress, prefix);
          } catch (visionErr) {
            visaoForaDoAr = true;
            showVisionFallbackNotice(visionErr);
          }
        }
        const notaAvancada = avancada && window.MenuParser.assessImportQuality(avancada);
        if (notaAvancada && notaAvancada.ok) { groups.push(avancada); continue; }
        /* Avançada fora do ar ou com leitura ruim: lê no navegador e fica
           com a que trouxe mais produtos válidos. */
        const simples = await ocrPhoto(files[i], progress, prefix);
        if (notaAvancada && notaAvancada.valid > simples.quality.valid) { groups.push(avancada); continue; }
        ocrTexts.push(simples.text);
        groups.push(simples.categories);
      }
      if (ocrTexts.length) textInput.value = ocrTexts.join('\n');
      draft = { categories: mergeImportCategories(groups) };
      await processDraft(progress, true);
    } catch (err) {
      progress.stop();
      if (err && err.ocrTimeout) {
        showError(`<div class="error-box">A leitura da foto demorou demais e foi cancelada.
          Nada foi publicado. Tente de novo — com internet boa e foto nítida e reta costuma ler —
          ou cole o texto do cardápio abaixo, que ele sobe automaticamente do mesmo jeito.</div>`);
      } else {
        showError(`<div class="error-box">Não consegui ler a foto (${esc(err.message)}).
          Nada foi publicado. Tente uma foto mais nítida — ou cole o texto do cardápio abaixo,
          que ele sobe automaticamente do mesmo jeito.</div>`);
      }
      textInput.focus();
    } finally {
      setBusy(false);
      filesInput.value = '';
    }
  });

  textBtn.addEventListener('click', async () => {
    if (busy) return;
    const text = textInput.value;
    if (!text.trim()) {
      showError('<div class="error-box">Cole o texto do cardápio antes de subir.</div>');
      return;
    }
    setBusy(true);
    document.getElementById('importReview').innerHTML = '';
    const progress = showProgress(0, 5, '', 'Lendo o texto');
    try {
      await processText(text, progress);
    } catch (err) {
      progress.stop();
      showError(`<div class="error-box">${esc(err.message)} Nada foi publicado; confira o texto e tente de novo.</div>`);
    } finally {
      setBusy(false);
    }
  });

  function syncDraft() {
    if (!draft) return;
    document.querySelectorAll('[data-imp-cat-name]').forEach((input) => {
      draft.categories[Number(input.dataset.impCatName)].name = input.value;
    });
    document.querySelectorAll('[data-imp-prod]').forEach((input) => {
      const [ci, pi, field] = input.dataset.impProd.split(':');
      const product = draft.categories[Number(ci)].products[Number(pi)];
      if (field === 'price') {
        product.priceCents = input.value.trim() === '' ? null : centsFromInput(input.value);
        product.needsConfirm = product.priceCents === null;
      } else {
        product[field] = input.value;
      }
    });
    document.querySelectorAll('[data-imp-addon]').forEach((input) => {
      const [ci, pi, ai, field] = input.dataset.impAddon.split(':');
      const addon = draft.categories[Number(ci)].products[Number(pi)].addons[Number(ai)];
      if (field === 'price') {
        addon.priceCents = input.value.trim() === '' ? null : centsFromInput(input.value);
        addon.needsConfirm = addon.priceCents === null;
      } else if (field === 'maxQty') {
        addon.maxQty = Math.min(20, Math.max(1, Number(input.value) || 1));
      } else {
        addon[field] = input.value;
      }
    });
  }

  /* Na revisão opcional, item sem preço não bloqueia: ele simplesmente não
     sobe (e aparece no resumo). Só nome vazio impede publicar. */
  function draftProblems() {
    const problems = [];
    if (!draft || !draft.categories.length) return ['Nenhum item estruturado ainda.'];
    let products = 0;
    for (const cat of draft.categories) {
      if (!cat.name.trim()) problems.push('Categoria sem nome.');
      for (const p of cat.products) {
        products++;
        if (!p.name.trim()) problems.push('Produto sem nome.');
        for (const a of p.addons) {
          if (!a.name.trim()) problems.push(`Adicional sem nome em "${p.name}".`);
        }
      }
    }
    if (!products) problems.push('Nenhum produto para publicar.');
    return problems;
  }

  function drawReview() {
    const review = document.getElementById('importReview');
    if (!draft || !draft.categories.length) {
      review.innerHTML = '<div class="notice-box">Não consegui estruturar itens desse texto. Confira a foto/texto e tente de novo, ou cadastre na aba Produtos.</div>';
      return;
    }
    const problems = draftProblems();
    review.innerHTML = `
      <div class="card">
        <h2>Revisar antes de subir</h2>
        <p><small class="dim">Edite nomes, preços e descrições. Itens marcados <span class="confirm-tag">confirmar</span>
        estão sem preço legível: preencha o preço para eles subirem, ou deixe em branco e eles ficam de fora
        (aparecem no resumo final, nenhum preço é inventado).</small></p>
        <div id="importError"></div>
        ${draft.categories.map((cat, ci) => `
          <div class="import-cat">
            <div class="import-grid">
              <div class="field" style="margin:0"><label>Categoria</label>
                <input type="text" maxlength="60" value="${esc(cat.name)}" data-imp-cat-name="${ci}"></div>
              <span></span>
              <button class="icon-btn" type="button" data-imp-del-cat="${ci}">Excluir categoria</button>
            </div>
            ${cat.products.map((p, pi) => `
              <div class="import-product">
                <div class="import-grid">
                  <div class="field" style="margin:0"><label>Produto ${p.priceCents === null ? '<span class="confirm-tag">confirmar preço</span>' : ''}</label>
                    <input type="text" maxlength="80" value="${esc(p.name)}" data-imp-prod="${ci}:${pi}:name"></div>
                  <div class="field" style="margin:0"><label>Preço (R$)</label>
                    <input type="text" inputmode="decimal" class="${p.priceCents === null ? 'needs-confirm' : ''}"
                      value="${p.priceCents === null ? '' : inputFromCents(p.priceCents)}" placeholder="0,00" data-imp-prod="${ci}:${pi}:price"></div>
                  <button class="icon-btn" type="button" data-imp-del-prod="${ci}:${pi}">Excluir</button>
                </div>
                <div class="field" style="margin:8px 0 0"><label>Descrição</label>
                  <input type="text" maxlength="300" value="${esc(p.description || '')}" data-imp-prod="${ci}:${pi}:description"
                    style="width:100%;padding:9px;border-radius:8px;border:1px solid var(--line);background:var(--surface-soft);color:var(--ink)"></div>
                ${p.addons.map((a, ai) => `
                  <div class="import-addon-row">
                    <input type="text" maxlength="60" value="${esc(a.name)}" data-imp-addon="${ci}:${pi}:${ai}:name" aria-label="Nome do adicional">
                    <input type="text" inputmode="decimal" class="${a.priceCents === null ? 'needs-confirm' : ''}"
                      value="${a.priceCents === null ? '' : inputFromCents(a.priceCents)}" placeholder="Preço R$" data-imp-addon="${ci}:${pi}:${ai}:price" aria-label="Preço do adicional">
                    <input type="number" min="1" max="20" value="${a.maxQty || 1}" data-imp-addon="${ci}:${pi}:${ai}:maxQty" aria-label="Quantidade máxima">
                    <button class="icon-btn" type="button" data-imp-del-addon="${ci}:${pi}:${ai}">×</button>
                  </div>`).join('')}
                <button class="btn-ghost" type="button" data-imp-add-addon="${ci}:${pi}" style="margin:6px 0 0 18px">+ Adicional</button>
              </div>`).join('')}
            <button class="btn-ghost" type="button" data-imp-add-prod="${ci}">+ Produto nesta categoria</button>
          </div>`).join('')}
        <div class="row-actions">
          <button class="btn-ghost" id="impAddCat" type="button">+ Categoria</button>
          <button class="btn" id="impPublish" type="button" ${problems.length ? 'disabled' : ''}>Publicar no meu cardápio</button>
        </div>
        ${problems.length ? `<div class="notice-box">Para publicar, resolva: ${esc(problems.slice(0, 4).join(' '))}${problems.length > 4 ? ` (+${problems.length - 4})` : ''}</div>` : ''}
      </div>`;

    const redraw = () => { syncDraft(); drawReview(); };
    review.querySelectorAll('input').forEach((input) => input.addEventListener('change', redraw));
    review.querySelectorAll('[data-imp-del-cat]').forEach((btn) => btn.addEventListener('click', () => {
      syncDraft(); draft.categories.splice(Number(btn.dataset.impDelCat), 1); drawReview();
    }));
    review.querySelectorAll('[data-imp-del-prod]').forEach((btn) => btn.addEventListener('click', () => {
      syncDraft();
      const [ci, pi] = btn.dataset.impDelProd.split(':').map(Number);
      draft.categories[ci].products.splice(pi, 1); drawReview();
    }));
    review.querySelectorAll('[data-imp-del-addon]').forEach((btn) => btn.addEventListener('click', () => {
      syncDraft();
      const [ci, pi, ai] = btn.dataset.impDelAddon.split(':').map(Number);
      draft.categories[ci].products[pi].addons.splice(ai, 1); drawReview();
    }));
    review.querySelectorAll('[data-imp-add-prod]').forEach((btn) => btn.addEventListener('click', () => {
      syncDraft();
      draft.categories[Number(btn.dataset.impAddProd)].products.push(
        { name: '', priceCents: null, description: '', needsConfirm: true, addons: [] });
      drawReview();
    }));
    review.querySelectorAll('[data-imp-add-addon]').forEach((btn) => btn.addEventListener('click', () => {
      syncDraft();
      const [ci, pi] = btn.dataset.impAddAddon.split(':').map(Number);
      draft.categories[ci].products[pi].addons.push({ name: '', priceCents: null, maxQty: 1, needsConfirm: true });
      drawReview();
    }));
    document.getElementById('impAddCat').addEventListener('click', () => {
      syncDraft();
      draft.categories.push({ name: 'Nova categoria', products: [{ name: '', priceCents: null, description: '', needsConfirm: true, addons: [] }] });
      drawReview();
    });
    document.getElementById('impPublish').addEventListener('click', async () => {
      syncDraft();
      const problemsNow = draftProblems();
      const errBox = document.getElementById('importError');
      if (problemsNow.length) {
        errBox.innerHTML = `<div class="error-box">Confira antes de publicar: ${esc(problemsNow.join(' '))}</div>`;
        drawReview();
        return;
      }
      const progress = showProgress(2, 5);
      try {
        await uploadDraft(progress, false, true);
      } catch (err) {
        progress.stop();
        showError(`<div class="error-box">${esc(err.message)}</div>`);
      }
    });
  }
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
        const sw = document.getElementById('openSwitch');
        const lb = document.getElementById('openLabel');
        if (sw) sw.checked = !!data.store.isOpen;
        if (lb) {
          lb.textContent = data.store.isOpen ? 'Loja aberta' : 'Loja fechada';
          lb.className = data.store.isOpen ? 'is-open' : 'is-closed';
        }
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
      if (!await confirmarModal('Excluir a loja definitivamente?', 'Excluir loja', true)) return;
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
  const [config, me] = await Promise.all([api('/api/config').catch(() => null), api('/api/auth/me').catch(() => null)]);
  state.config = config;
  if (!me) { renderAuth('login'); return; }
  state.store = me.store;
  const tab = location.hash.slice(1);
  if (TABS.some(([id]) => id === tab)) state.tab = tab;
  renderPanel();
})();
