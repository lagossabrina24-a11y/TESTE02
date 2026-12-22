'use strict';
/* Portal da plataforma (raiz, modo link único): criar conta e entrar.
   A sessão do dono vai para sessionStorage 'ownerToken' e o painel
   (/painel/) a reconhece — a senha é sempre validada no servidor. */
const $ = (s) => document.querySelector(s);

async function api(path, opts) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...(opts || {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo deu errado. Tente de novo.');
  return data;
}
function slugify(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}
function enterPanel(token) {
  sessionStorage.setItem('ownerToken', token);
  location.href = '/painel/';
}

async function init() {
  try {
    const { stores } = await api('/api/stores');
    $('#login-store').innerHTML = stores.map((s) =>
      `<option value="${s.slug}">${s.name.replace(/[<>&"]/g, '')}</option>`).join('');
  } catch {
    $('#login-store').innerHTML = '<option value="">(digite o endereço da loja abaixo)</option>';
  }
}

document.addEventListener('DOMContentLoaded', () => {
  init();
  $('#reg-name').addEventListener('input', () => {
    const slug = slugify($('#reg-name').value);
    $('#reg-slug').value = slug;
    $('#reg-slug-preview').textContent = slug || 'sua-loja';
  });
  $('#reg-slug').addEventListener('input', () => {
    $('#reg-slug-preview').textContent = slugify($('#reg-slug').value) || 'sua-loja';
  });
  $('#register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#register-error').textContent = '';
    const fd = new FormData(e.target);
    if (String(fd.get('password')).length < 8) {
      $('#register-error').textContent = 'A senha precisa ter pelo menos 8 caracteres.';
      return;
    }
    if (fd.get('password') !== fd.get('password2')) {
      $('#register-error').textContent = 'As senhas não conferem. Digite a mesma senha nos dois campos.';
      return;
    }
    try {
      const r = await api('/api/stores/register', {
        method: 'POST',
        body: JSON.stringify({
          name: fd.get('name'), slug: slugify(fd.get('slug')), kind: fd.get('kind'),
          whatsapp: fd.get('whatsapp'), password: fd.get('password'),
        }),
      });
      enterPanel(r.token);
    } catch (err) { $('#register-error').textContent = err.message; }
  });
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#login-error').textContent = '';
    const slug = slugify($('#login-slug').value) || $('#login-store').value;
    if (!slug) { $('#login-error').textContent = 'Escolha a loja ou digite o endereço dela.'; return; }
    try {
      const r = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ slug, password: $('#login-password').value }),
      });
      enterPanel(r.token);
    } catch (err) { $('#login-error').textContent = err.message; }
  });
});
