// Testes de fumaça HTTP — sobem o servidor de verdade e exercitam a API.
// Servidor A: SERVICE_MODE=single + PUBLIC_TEST=true (teste público sem domínio).
// Servidor B: SERVICE_MODE=auto + BASE_DOMAIN=example.com (subdomínios futuros).
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';

const ROOT = new URL('..', import.meta.url).pathname;
let passed = 0, failed = 0;
const results = [];
function check(name, cond, evidence = '') {
  if (cond) { passed++; results.push(`PASS ${name} ${evidence}`); console.log(`PASS ${name} ${evidence}`); }
  else { failed++; results.push(`FAIL ${name} ${evidence}`); console.log(`FAIL ${name} ${evidence}`); }
}
async function waitHealth(port) {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/health`); if (r.ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}
function startServer(port, env, dbFile) {
  fs.rmSync(dbFile, { force: true });
  const child = spawn('node', ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), DB_PATH: dbFile, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stderr.on('data', (d) => process.stderr.write(`[server ${port}] ${d}`));
  return child;
}
function hostGet(port, host, path) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers: { Host: host } }, (res) => {
      let data = ''; res.on('data', (c) => data += c); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject); req.end();
  });
}
async function j(port, path, opts = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

const A = 3211, B = 3212;
const serverA = startServer(A, { SERVICE_MODE: 'single', PUBLIC_TEST: 'true', SETUP_TOKEN: 'setup-token-de-teste', PLATFORM_ADMIN_TOKEN: 'admin-token-de-teste', BASE_DOMAIN: '' }, '/tmp/cardapio-test-a.db');
const serverB = startServer(B, { SERVICE_MODE: 'auto', PUBLIC_TEST: 'false', BASE_DOMAIN: 'example.com' }, '/tmp/cardapio-test-b.db');

try {
  check('A health', await waitHealth(A));
  check('B health', await waitHealth(B));

  // --- modo serviço único (teste público sem domínio) ---
  const home = await fetch(`http://127.0.0.1:${A}/`);
  check('A cliente na raiz', home.status === 200 && (await home.text()).includes('Cardápio Digital'), `status=${home.status}`);
  const clientJs = await (await fetch(`http://127.0.0.1:${A}/app.js`)).text();
  check('A código do cliente sem painel', !/painel/i.test(clientJs) && !clientJs.includes('/api/owner'), 'app.js do cliente não contém painel nem rotas do dono');
  const painel = await fetch(`http://127.0.0.1:${A}/painel/`);
  check('A painel por rota com noindex', painel.status === 200 && (painel.headers.get('x-robots-tag') || '').includes('noindex') && (await painel.text()).includes('Painel do dono'), `status=${painel.status} robots=${painel.headers.get('x-robots-tag')}`);
  const loja = await fetch(`http://127.0.0.1:${A}/loja/teste-01`);
  check('A rota /loja/teste-01', loja.status === 200, `status=${loja.status}`);
  const cfg = await j(A, '/api/config');
  check('A config publicTest', cfg.data.publicTest === true && cfg.data.firstAccessRequiresSetupToken === true, JSON.stringify(cfg.data.addresses));

  const stores = await j(A, '/api/stores');
  const brasa = stores.data.stores.find((s) => s.slug === 'brasa-burger');
  const teste = stores.data.stores.find((s) => s.slug === 'teste-01');
  check('A seed lojas', !!brasa && !!teste && brasa.hasOwnerPassword === false && teste.hasOwnerPassword === true, `brasa.id=${brasa?.id} teste.id=${teste?.id}`);

  const menuBrasa = await j(A, '/api/stores/brasa-burger/menu');
  const smash = menuBrasa.data.categories.flatMap((c) => c.products).find((p) => p.name === 'Smash Clássico');
  check('A cardápio Brasa carrega', menuBrasa.status === 200 && smash?.priceCents === 2490, `Smash Clássico=${smash?.priceCents}`);

  // --- pedido com tentativa de adulterar preço ---
  const menuTeste = await j(A, '/api/stores/teste-01/menu');
  const prods = menuTeste.data.categories.flatMap((c) => c.products);
  const burger = prods.find((p) => p.name === 'Burger de Teste');
  const refri = prods.find((p) => p.name.includes('Refrigerante'));
  const ovo = burger.addons.find((a) => a.name === 'Ovo frito');
  const bacon = burger.addons.find((a) => a.name === 'Bacon crocante');
  const order = await j(A, '/api/stores/teste-01/orders', {
    method: 'POST',
    body: JSON.stringify({
      customerName: 'Cliente Teste HTTP', customerWhatsapp: '(11) 98888-0000', fulfillment: 'entrega',
      address: 'Rua de Teste, 100', paymentMethod: 'pix', priceCents: 1, totalCents: 1,
      items: [
        { productId: burger.id, qty: 1, priceCents: 1, addons: [{ addonId: ovo.id, qty: 3, priceCents: 1 }, { addonId: bacon.id, qty: 1 }] },
        { productId: refri.id, qty: 1 },
      ],
    }),
  });
  check('A pedido recalculado no servidor (adulteração ignorada)', order.status === 201 && order.data.order.subtotalCents === 4190 && order.data.order.deliveryFeeCents === 500 && order.data.order.totalCents === 4690,
    `status=${order.status} subtotal=${order.data.order?.subtotalCents} fee=${order.data.order?.deliveryFeeCents} total=${order.data.order?.totalCents}`);
  const code = order.data.order.trackingCode;
  check('A código de acompanhamento gerado', /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code || ''), `code=${code}`);

  const trackNoCode = await j(A, '/api/orders/track');
  const trackWrong = await j(A, '/api/orders/track?code=XXXX-XXXX');
  const trackOk = await j(A, `/api/orders/track?code=${code}`);
  check('A acompanhamento exige código', trackNoCode.status === 400 && trackWrong.status === 404 && trackOk.status === 200 && trackOk.data.order.status === 'novo',
    `sem=${trackNoCode.status} errado=${trackWrong.status} certo=${trackOk.status}`);

  // --- PUBLIC_TEST: visitante não define senha de loja sem senha ---
  const faNoToken = await j(A, '/api/auth/first-access', { method: 'POST', body: JSON.stringify({ storeId: brasa.id, password: 'senha-do-estranho' }) });
  const faWrongToken = await j(A, '/api/auth/first-access', { method: 'POST', headers: { 'X-Setup-Token': 'token-errado' }, body: JSON.stringify({ storeId: brasa.id, password: 'senha-do-estranho' }) });
  check('A PUBLIC_TEST bloqueia definir senha sem SETUP_TOKEN', faNoToken.status === 403 && faWrongToken.status === 403, `semToken=${faNoToken.status} tokenErrado=${faWrongToken.status} code=${faNoToken.data.code}`);
  const createNoAdmin = await j(A, '/api/stores', { method: 'POST', body: JSON.stringify({ name: 'Loja do Estranho', password: 'abc12345' }) });
  check('A PUBLIC_TEST bloqueia criar loja sem token', createNoAdmin.status === 403, `status=${createNoAdmin.status}`);

  // --- login de teste + dono ---
  const wrongLogin = await j(A, '/api/auth/login', { method: 'POST', body: JSON.stringify({ storeId: teste.id, password: 'errada' }) });
  const login = await j(A, '/api/auth/login', { method: 'POST', body: JSON.stringify({ storeId: teste.id, password: 'teste00' }) });
  check('A senha errada recusada / senha de teste entra', wrongLogin.status === 401 && login.status === 200 && !!login.data.token, `errada=${wrongLogin.status} certa=${login.status}`);
  const authH = { Authorization: `Bearer ${login.data.token}` };
  const ownerOrders = await j(A, `/api/owner/${teste.id}/orders`, { headers: authH });
  check('A dono lista pedidos (seed + novo)', ownerOrders.status === 200 && ownerOrders.data.orders.length >= 2 && ownerOrders.data.orders.some((o) => o.trackingCode === 'TEST-0010'),
    `qtd=${ownerOrders.data.orders?.length}`);
  const finance = await j(A, `/api/owner/${teste.id}/finance`, { headers: authH });
  check('A financeiro do dono', finance.status === 200 && finance.data.todayCents >= 4690 && finance.data.monthOrders >= 1,
    `hoje=${finance.data.todayCents} 7d=${finance.data.weekCents} 30d=${finance.data.monthCents} ticket=${finance.data.avgTicketCents}`);
  const isolation = await j(A, `/api/owner/${brasa.id}/orders`, { headers: authH });
  check('A isolamento multi-tenant', isolation.status === 403, `teste.01 lendo Brasa -> ${isolation.status}`);

  const newOrderId = order.data.order.id;
  const patch = await j(A, `/api/owner/${teste.id}/orders/${newOrderId}/status`, { method: 'PATCH', headers: authH, body: JSON.stringify({ status: 'confirmado' }) });
  const notifs = await j(A, `/api/owner/${teste.id}/orders/${newOrderId}/notifications`, { headers: authH });
  check('A status + mensagem WhatsApp com wa.me', patch.status === 200 && notifs.data.notifications.length >= 2 && notifs.data.notifications.every((n) => n.waLink.startsWith('https://wa.me/')),
    `patch=${patch.status} msgs=${notifs.data.notifications?.length}`);

  const inv = await j(A, `/api/owner/${teste.id}/inventory`, { headers: authH });
  const ovoItem = inv.data.items.find((i) => i.name === 'Ovo');
  await j(A, `/api/owner/${teste.id}/inventory/${ovoItem.id}/adjust`, { method: 'POST', headers: authH, body: JSON.stringify({ delta: -10 }) });
  const fromLow = await j(A, `/api/owner/${teste.id}/shopping/from-low-stock`, { method: 'POST', headers: authH, body: '{}' });
  const shopping = await j(A, `/api/owner/${teste.id}/shopping`, { headers: authH });
  check('A estoque baixo -> lista de mercado', fromLow.data.added >= 1 && shopping.data.items.some((i) => i.name === 'Ovo'), `added=${fromLow.data.added}`);

  // --- primeiro acesso COM token (só a Sabrina) ---
  const faOk = await j(A, '/api/auth/first-access', { method: 'POST', headers: { 'X-Setup-Token': 'setup-token-de-teste' }, body: JSON.stringify({ storeId: brasa.id, password: 'brasa-senha-de-teste' }) });
  const brasaLogin = await j(A, '/api/auth/login', { method: 'POST', body: JSON.stringify({ storeId: brasa.id, password: 'brasa-senha-de-teste' }) });
  const brasaOrders = await j(A, `/api/owner/${brasa.id}/orders`, { headers: { Authorization: `Bearer ${brasaLogin.data.token}` } });
  check('A primeiro acesso com SETUP_TOKEN funciona', faOk.status === 200 && brasaLogin.status === 200 && brasaOrders.status === 200 && brasaOrders.data.orders.length === 0,
    `firstAccess=${faOk.status} login=${brasaLogin.status} pedidos=${brasaOrders.data.orders?.length}`);

  // --- rate-limit / lockout ---
  const lockStore = await j(A, '/api/stores', { method: 'POST', headers: { 'X-Admin-Token': 'admin-token-de-teste' }, body: JSON.stringify({ name: 'Loja Lockout', password: 'lock12345' }) });
  const lockId = lockStore.data.store.id;
  let lastStatus = 0;
  for (let i = 0; i < 6; i++) {
    const r = await j(A, '/api/auth/login', { method: 'POST', body: JSON.stringify({ storeId: lockId, password: 'errada' }) });
    lastStatus = r.status;
  }
  const lockedCorrect = await j(A, '/api/auth/login', { method: 'POST', body: JSON.stringify({ storeId: lockId, password: 'lock12345' }) });
  check('A lockout após tentativas erradas', lockStore.status === 201 && lastStatus === 429 && lockedCorrect.status === 429,
    `6a tentativa=${lastStatus} senha certa bloqueada=${lockedCorrect.status}`);

  // --- modo subdomínios (depois do domínio) ---
  const cHome = await hostGet(B, 'cardapio.example.com', '/');
  const cPainel = await hostGet(B, 'cardapio.example.com', '/painel');
  check('B cardapio.* só cliente', cHome.status === 200 && cPainel.status === 404, `home=${cHome.status} /painel=${cPainel.status}`);
  const pHome = await hostGet(B, 'painel.example.com', '/');
  const pRobots = await hostGet(B, 'painel.example.com', '/robots.txt');
  check('B painel.* só dono + noindex', pHome.status === 200 && pHome.body.includes('Painel do dono') && (pHome.headers['x-robots-tag'] || '').includes('noindex') && pRobots.body.includes('Disallow: /'),
    `home=${pHome.status} robots=${pHome.headers['x-robots-tag']}`);
  const apiHome = await hostGet(B, 'api.example.com', '/');
  check('B api.* só API', apiHome.status === 200 && apiHome.body.includes('cardapio-digital api'), `status=${apiHome.status}`);
} finally {
  serverA.kill(); serverB.kill();
}

console.log(`\nResultado: ${passed} passaram, ${failed} falharam.`);
fs.writeFileSync(new URL('./RESULTADOS.md', import.meta.url), `# Resultados dos testes (tests/smoke.mjs)\n\nExecutados em ${new Date().toISOString()}\n\n\`\`\`\n${results.join('\n')}\nResultado: ${passed} passaram, ${failed} falharam.\n\`\`\`\n`);
process.exit(failed ? 1 : 0);
