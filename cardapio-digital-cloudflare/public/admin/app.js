'use strict';
/* Controle da plataforma (super-admin): só a dona da plataforma entra,
   com o token PLATFORM_ADMIN_TOKEN definido nos segredos do Worker. */

const app = document.getElementById('app');

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function money(cents) {
  return (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo deu errado. Tente de novo.');
  return data;
}

function renderLogin() {
  app.innerHTML = `
    <div class="card" style="max-width:480px;margin:40px auto">
      <h1>Controle da plataforma</h1>
      <p style="color:var(--ink-dim)">Área exclusiva da dona da plataforma. Entre com o token de administração (PLATFORM_ADMIN_TOKEN) definido nos segredos do Worker.</p>
      <div id="loginError"></div>
      <div class="field"><label for="adminToken">Token de administração</label><input id="adminToken" type="password" autocomplete="current-password"></div>
      <button class="btn" id="adminGo" type="button" style="width:100%">Entrar</button>
    </div>`;
  document.getElementById('adminGo').addEventListener('click', async () => {
    try {
      await api('/api/admin/login', { method: 'POST', body: { token: document.getElementById('adminToken').value.trim() } });
      renderDashboard();
    } catch (err) {
      document.getElementById('loginError').innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
    }
  });
}

async function renderDashboard() {
  app.innerHTML = '<div class="loading">Carregando lojas…</div>';
  try {
    const [overview, { stores }] = await Promise.all([api('/api/admin/overview'), api('/api/admin/stores')]);
    app.innerHTML = `
      <div class="topbar">
        <h1>Controle da plataforma</h1>
        <button class="btn-ghost" id="adminLogout" type="button">Sair</button>
      </div>
      <div class="stat-grid">
        <div class="stat"><div class="label">Lojas</div><div class="value">${overview.storesTotal}</div><small class="dim">${overview.storesActive} ativas · ${overview.storesSuspended} suspensas</small></div>
        <div class="stat"><div class="label">Pedidos (sem cancelados)</div><div class="value">${overview.ordersTotal}</div></div>
        <div class="stat"><div class="label">Faturamento das lojas</div><div class="value">${money(overview.revenueCents)}</div></div>
        <div class="stat"><div class="label">Avaliações</div><div class="value">${overview.reviewsTotal}</div></div>
      </div>
      <div id="adminMsg"></div>
      <div class="card">
        <h2>Lojas da plataforma</h2>
        <div class="table-wrap"><table>
          <thead><tr><th>Loja</th><th>Status</th><th>Pedidos</th><th>Faturamento</th><th>Nota</th><th>Último pedido</th><th>Ações</th></tr></thead>
          <tbody>
            ${stores.map((s) => `<tr>
              <td><strong>${esc(s.name)}</strong><br><small class="dim">/loja/${esc(s.slug)} · ${esc(s.kind)} · ${s.hasOwnerPassword ? 'com senha' : 'sem senha definida'}</small></td>
              <td><span class="chip ${s.suspended ? 'suspended' : ''}">${s.suspended ? 'Suspensa' : 'Ativa'}</span>${s.suspended && s.suspendedReason ? `<br><small class="dim">${esc(s.suspendedReason)}</small>` : ''}</td>
              <td>${s.ordersCount}</td>
              <td>${money(s.revenueCents)}</td>
              <td>${s.rating.count ? `${s.rating.average.toFixed(1)} (${s.rating.count})` : '—'}</td>
              <td>${s.lastOrderAt ? new Date(s.lastOrderAt).toLocaleString('pt-BR') : '—'}</td>
              <td>
                ${s.suspended
                  ? `<button class="icon-btn" type="button" data-reactivate="${s.id}">Reativar</button>`
                  : `<button class="icon-btn" type="button" data-suspend="${s.id}">Suspender</button>`}
                <button class="icon-btn" type="button" data-reset="${s.id}">Redefinir senha do dono</button>
                <a class="icon-btn" href="/loja/${esc(s.slug)}" target="_blank" rel="noopener" style="text-decoration:none">Cardápio</a>
              </td>
            </tr>`).join('') || '<tr><td colspan="7">Nenhuma loja cadastrada.</td></tr>'}
          </tbody>
        </table></div>
      </div>`;

    const msg = document.getElementById('adminMsg');
    document.getElementById('adminLogout').addEventListener('click', async () => {
      await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
      renderLogin();
    });
    app.querySelectorAll('[data-suspend]').forEach((btn) => btn.addEventListener('click', async () => {
      const reason = prompt('Motivo da suspensão (opcional):') || '';
      try {
        await api(`/api/admin/stores/${btn.dataset.suspend}/suspend`, { method: 'PATCH', body: { suspended: true, reason } });
        renderDashboard();
      } catch (err) { msg.innerHTML = `<div class="error-box">${esc(err.message)}</div>`; }
    }));
    app.querySelectorAll('[data-reactivate]').forEach((btn) => btn.addEventListener('click', async () => {
      try {
        await api(`/api/admin/stores/${btn.dataset.reactivate}/suspend`, { method: 'PATCH', body: { suspended: false } });
        renderDashboard();
      } catch (err) { msg.innerHTML = `<div class="error-box">${esc(err.message)}</div>`; }
    }));
    app.querySelectorAll('[data-reset]').forEach((btn) => btn.addEventListener('click', async () => {
      const newPassword = prompt('Nova senha do dono desta loja (mínimo 6 caracteres). Passe a senha para o dono por um canal seguro:');
      if (!newPassword) return;
      try {
        await api(`/api/admin/stores/${btn.dataset.reset}/reset-password`, { method: 'POST', body: { newPassword } });
        msg.innerHTML = '<div class="ok-box">Senha redefinida. As sessões antigas do dono foram encerradas.</div>';
      } catch (err) { msg.innerHTML = `<div class="error-box">${esc(err.message)}</div>`; }
    }));
  } catch (err) {
    if (/administra/i.test(err.message)) renderLogin();
    else app.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
  }
}

(async () => {
  try {
    await api('/api/admin/me');
    renderDashboard();
  } catch {
    renderLogin();
  }
})();
