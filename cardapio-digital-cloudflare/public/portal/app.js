'use strict';
/* Portal da plataforma: criar conta, entrar e demonstração.
   Superfície separada do cardápio do cliente (que nunca aponta para cá).
   A sessão do dono é cookie HttpOnly criado pelo servidor no cadastro/login. */

const $ = (id) => document.getElementById(id);
const errBox = $('authError');

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function showError(msg) { errBox.innerHTML = msg ? `<div class="error-box">${esc(msg)}</div>` : ''; }
function slugify(text) {
  return String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}
async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'Algo deu errado. Tente de novo.');
    err.code = data.code;
    throw err;
  }
  return data;
}

function showTab(which) {
  const isRegister = which === 'register';
  $('registerForm').hidden = !isRegister;
  $('loginForm').hidden = isRegister;
  $('tabRegister').classList.toggle('active', isRegister);
  $('tabLogin').classList.toggle('active', !isRegister);
  showError('');
  $('authCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
$('tabRegister').addEventListener('click', () => showTab('register'));
$('tabLogin').addEventListener('click', () => showTab('login'));
$('heroRegister').addEventListener('click', () => showTab('register'));
$('heroLogin').addEventListener('click', () => showTab('login'));
$('topLogin').addEventListener('click', () => showTab('login'));

/* criar conta */
const slugInput = $('regSlug');
const nameInput = $('regName');
function updatePreview() {
  const slug = slugify(slugInput.value || nameInput.value);
  $('slugPreview').textContent = slug ? `Seu cardápio: ${location.origin}/loja/${slug}` : '';
}
slugInput.addEventListener('input', updatePreview);
nameInput.addEventListener('input', updatePreview);

$('registerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('');
  const password = $('regPassword').value;
  if (password.length < 8) { showError('A senha do dono precisa ter pelo menos 8 caracteres.'); return; }
  if (password !== $('regPassword2').value) { showError('As senhas não conferem. Digite a mesma senha nos dois campos.'); return; }
  try {
    await api('/api/stores/register', {
      method: 'POST',
      body: {
        name: nameInput.value.trim(),
        slug: slugify(slugInput.value || nameInput.value),
        kind: $('regKind').value,
        whatsapp: $('regWhats').value.trim(),
        password,
      },
    });
    location.href = '/painel/';
  } catch (err) { showError(err.message); }
});

/* entrar */
async function loadStores() {
  const select = $('loginStore');
  try {
    const { stores } = await api('/api/stores');
    select.innerHTML = stores.map((s) =>
      `<option value="${esc(s.slug)}">${esc(s.name)} (${esc(s.slug)})</option>`).join('')
      + '<option value="__outra__">Outra loja (digitar o endereço)</option>';
  } catch {
    select.innerHTML = '<option value="__outra__">Digitar o endereço da loja</option>';
  }
  syncSlugField();
}
function syncSlugField() {
  $('loginSlugField').hidden = $('loginStore').value !== '__outra__';
}
$('loginStore').addEventListener('change', syncSlugField);

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('');
  const slug = $('loginStore').value === '__outra__'
    ? slugify($('loginSlug').value)
    : $('loginStore').value;
  if (!slug) { showError('Escolha a loja ou digite o endereço dela.'); return; }
  try {
    await api('/api/auth/login', { method: 'POST', body: { slug, password: $('loginPassword').value } });
    location.href = '/painel/';
  } catch (err) {
    if (err.code === 'needs_first_access') {
      showError('Esta loja ainda não tem senha do dono. O primeiro acesso é feito pelo painel com o token da plataforma.');
      return;
    }
    showError(err.message);
  }
});

/* já conectado? */
(async () => {
  loadStores();
  try {
    const me = await api('/api/auth/me');
    $('sessionBanner').innerHTML = `<div class="notice-box">Você já está conectado como
      <strong>${esc(me.store.name)}</strong>. <a href="/painel/">Abrir o painel</a></div>`;
  } catch { /* sem sessão: portal normal */ }
})();
