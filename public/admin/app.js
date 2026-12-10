'use strict';
/* Super-admin da plataforma: login com o token da plataforma, sessão
   validada no servidor em tudo. Nenhum dono de loja entra aqui. */
const $ = (s) => document.querySelector(s);
const money = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let token = sessionStorage.getItem('adminToken') || '';

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Algo deu errado.'); e.status = res.status; throw e; }
  return data;
}

function enterApp() {
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#btn-logout').classList.remove('hidden');
  loadAll();
}
function logout() {
  token = '';
  sessionStorage.removeItem('adminToken');
  api('/api/admin/logout', { method: 'POST' }).catch(() => {});
  $('#app').classList.add('hidden');
  $('#login').classList.remove('hidden');
  $('#btn-logout').classList.add('hidden');
}

async function loadAll() {
  $('#admin-error').textContent = '';
  try {
    const [overview, data] = await Promise.all([api('/api/admin/overview'), api('/api/admin/stores')]);
    $('#overview').innerHTML = `
      <div class="stat">Lojas<strong>${overview.storesTotal}</strong><span class="muted">${overview.storesActive} ativas · ${overview.storesSuspended} suspensas</span></div>
      <div class="stat">Pedidos<strong>${overview.ordersTotal}</strong><span class="muted">sem contar cancelados</span></div>
      <div class="stat">Faturamento das lojas<strong>${money(overview.revenueCents)}</strong><span class="muted">soma de todas as lojas</span></div>
      <div class="stat">Avaliações<strong>${overview.reviewsTotal}</strong><span class="muted">avaliações de clientes</span></div>`;
    $('#stores-box').innerHTML = data.stores.length ? `<table>
      <tr><th>Loja</th><th>Status</th><th>Pedidos</th><th>Faturamento</th><th>Avaliação</th><th>Ações</th></tr>
      ${data.stores.map((s) => `<tr>
        <td><strong>${esc(s.name)}</strong><br><span class="muted small">/loja/${esc(s.slug)} · ${esc(s.kind)} · ${esc(s.whatsapp || 'sem WhatsApp')}</span>
        ${s.suspended && s.suspendedReason ? `<br><span class="muted small">Motivo: ${esc(s.suspendedReason)}</span>` : ''}</td>
        <td><span class="pill ${s.suspended ? 'low' : 'ok'}">${s.suspended ? 'Suspensa' : 'Ativa'}</span><br><span class="muted small">${s.hasOwnerPassword ? 'senha definida' : 'sem senha ainda'}</span></td>
        <td>${s.ordersCount}</td>
        <td>${money(s.revenueCents)}</td>
        <td>${s.rating.count ? `★ ${String(s.rating.average).replace('.', ',')} (${s.rating.count})` : '—'}</td>
        <td>
          ${s.suspended
            ? `<button class="btn primary" data-reactivate="${s.id}" type="button">Reativar</button>`
            : `<button class="btn danger" data-suspend="${s.id}" type="button">Suspender</button>`}
          <button class="btn" data-reset="${s.id}" type="button">Redefinir senha</button>
        </td>
      </tr>`).join('')}</table>` : '<p class="muted">Nenhuma loja cadastrada ainda.</p>';
    document.querySelectorAll('[data-suspend]').forEach((b) => b.addEventListener('click', async () => {
      const reason = prompt('Motivo da suspensão (opcional, fica registrado):') || '';
      if (!confirm('Suspender esta loja? O cardápio público e o painel do dono ficam bloqueados até reativar.')) return;
      await api(`/api/admin/stores/${b.dataset.suspend}/suspend`, { method: 'PATCH', body: JSON.stringify({ suspended: true, reason }) });
      loadAll();
    }));
    document.querySelectorAll('[data-reactivate]').forEach((b) => b.addEventListener('click', async () => {
      await api(`/api/admin/stores/${b.dataset.reactivate}/suspend`, { method: 'PATCH', body: JSON.stringify({ suspended: false }) });
      loadAll();
    }));
    document.querySelectorAll('[data-reset]').forEach((b) => b.addEventListener('click', async () => {
      const newPassword = prompt('Nova senha do dono desta loja (mínimo 6 caracteres). As sessões abertas dela serão encerradas:');
      if (!newPassword) return;
      try {
        await api(`/api/admin/stores/${b.dataset.reset}/reset-password`, { method: 'POST', body: JSON.stringify({ newPassword }) });
        alert('Senha redefinida. Passe a nova senha ao dono por um canal seguro.');
      } catch (e) { $('#admin-error').textContent = e.message; }
    }));
  } catch (e) {
    if (e.status === 401) { logout(); return; }
    $('#admin-error').textContent = e.message;
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  $('#btn-logout').addEventListener('click', logout);
  $('#refresh').addEventListener('click', loadAll);
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#login-error').textContent = '';
    try {
      const r = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ token: $('#login-token').value }) });
      token = r.token;
      sessionStorage.setItem('adminToken', token);
      enterApp();
    } catch (err) { $('#login-error').textContent = err.message; }
  });
  if (token) {
    try { await api('/api/admin/me'); enterApp(); } catch { token = ''; sessionStorage.removeItem('adminToken'); }
  }
});
