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

const A = 3211, B = 3212, C = 3214, MOCK = 3213;
const serverA = startServer(A, { SERVICE_MODE: 'single', PUBLIC_TEST: 'true', SETUP_TOKEN: 'setup-token-de-teste', PLATFORM_ADMIN_TOKEN: 'admin-token-de-teste', BASE_DOMAIN: '', ASAAS_API_KEY: '', ASAAS_BASE_URL: '' }, '/tmp/cardapio-test-a.db');
const serverB = startServer(B, { SERVICE_MODE: 'auto', PUBLIC_TEST: 'false', BASE_DOMAIN: 'example.com', ASAAS_API_KEY: '', ASAAS_BASE_URL: '' }, '/tmp/cardapio-test-b.db');

/* Asaas falso local: imita a API oficial (customers, payments, pixQrCode)
   e registra o que recebeu para os testes conferirem o fluxo inteiro. */
const mockState = { customers: [], payments: [], qrRequests: [], authFailures: 0 };
const mockAsaas = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const send = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.headers.access_token !== 'chave-mock') { mockState.authFailures++; return send(401, { errors: [{ description: 'chave inválida' }] }); }
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch {}
    if (req.method === 'POST' && req.url === '/v3/customers') {
      if (!body.name || !body.cpfCnpj) return send(400, { errors: [{ description: 'name e cpfCnpj obrigatórios' }] });
      const customer = { id: `cus_mock_${mockState.customers.length + 1}`, ...body };
      mockState.customers.push(customer);
      return send(200, customer);
    }
    if (req.method === 'POST' && req.url === '/v3/payments') {
      if (!body.customer) return send(400, { errors: [{ description: 'customer obrigatório' }] });
      const payment = { id: `pay_mock_${mockState.payments.length + 1}`, status: 'PENDING', ...body };
      mockState.payments.push(payment);
      return send(200, payment);
    }
    const qrMatch = /^\/v3\/payments\/([^/]+)\/pixQrCode$/.exec(req.url);
    if (req.method === 'GET' && qrMatch) {
      mockState.qrRequests.push(qrMatch[1]);
      return send(200, {
        encodedImage: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
        payload: `00020126MOCKPIX-${qrMatch[1]}-copia-e-cola`,
        expirationDate: '2026-12-10 23:59:59',
      });
    }
    return send(404, { errors: [{ description: 'rota não encontrada' }] });
  });
});
await new Promise((resolve) => mockAsaas.listen(MOCK, '127.0.0.1', resolve));
const serverC = startServer(C, {
  SERVICE_MODE: 'single', PUBLIC_TEST: 'true', SETUP_TOKEN: 'setup-token-de-teste', PLATFORM_ADMIN_TOKEN: 'admin-token-de-teste', BASE_DOMAIN: '',
  ASAAS_API_KEY: 'chave-mock', ASAAS_BASE_URL: `http://127.0.0.1:${MOCK}/v3`, ASAAS_WEBHOOK_TOKEN: 'segredo-webhook',
}, '/tmp/cardapio-test-c.db');

/* Meta Graph falso local: registra as mensagens que o servidor enviaria
   pela API do WhatsApp Business (texto, botões e modelos). */
const D = 3215, MOCK_META = 3216;
const metaState = { sent: [], authFailures: 0 };
const mockMeta = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const send = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.headers.authorization !== 'Bearer token-meta-mock') { metaState.authFailures++; return send(401, { error: { message: 'token inválido' } }); }
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch {}
    if (req.method === 'POST' && req.url === '/123456/messages') {
      metaState.sent.push(body);
      return send(200, { messaging_product: 'whatsapp', messages: [{ id: `wamid.mock.${metaState.sent.length}` }] });
    }
    return send(404, { error: { message: 'rota não encontrada' } });
  });
});
await new Promise((resolve) => mockMeta.listen(MOCK_META, '127.0.0.1', resolve));
const serverD = startServer(D, {
  SERVICE_MODE: 'single', PUBLIC_TEST: 'true', SETUP_TOKEN: 'setup-token-de-teste', PLATFORM_ADMIN_TOKEN: 'admin-token-de-teste', BASE_DOMAIN: '',
  ASAAS_API_KEY: '', ASAAS_BASE_URL: '',
  WHATSAPP_API_TOKEN: 'token-meta-mock', WHATSAPP_PHONE_NUMBER_ID: '123456',
  WHATSAPP_API_BASE_URL: `http://127.0.0.1:${MOCK_META}`, WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'verify-teste',
}, '/tmp/cardapio-test-d.db');

try {
  check('A health', await waitHealth(A));
  check('B health', await waitHealth(B));

  // --- modo serviço único (teste público sem domínio) ---
  const home = await fetch(`http://127.0.0.1:${A}/`);
  const homeText = await home.text();
  const portalJs = await (await fetch(`http://127.0.0.1:${A}/portal/app.js`)).text();
  const portalCss = await fetch(`http://127.0.0.1:${A}/portal/style.css`);
  check('A portal na raiz (criar conta/entrar/demonstração)', home.status === 200 && homeText.includes('Criar conta') && homeText.includes('Entrar')
    && homeText.includes('/loja/brasa-burger') && homeText.includes('/loja/teste-01') && homeText.includes('teste00')
    && portalJs.includes('/api/stores/register') && portalJs.includes("sessionStorage.setItem('ownerToken'") && portalJs.includes('/painel/')
    && portalCss.status === 200, `status=${home.status} portalJs=${portalJs.length}b`);
  const clientJs = await (await fetch(`http://127.0.0.1:${A}/app.js`)).text();
  check('A código do cliente sem painel', !/painel/i.test(clientJs) && !clientJs.includes('/api/owner'), 'app.js do cliente não contém painel nem rotas do dono');
  const painel = await fetch(`http://127.0.0.1:${A}/painel/`);
  check('A painel por rota com noindex', painel.status === 200 && (painel.headers.get('x-robots-tag') || '').includes('noindex') && (await painel.text()).includes('Painel do dono'), `status=${painel.status} robots=${painel.headers.get('x-robots-tag')}`);
  const loja = await fetch(`http://127.0.0.1:${A}/loja/teste-01`);
  check('A rota /loja/teste-01', loja.status === 200, `status=${loja.status}`);
  // OCR do painel compila WebAssembly: sem 'wasm-unsafe-eval' o Chrome
  // Android trava a leitura da foto para sempre. Só o painel libera; o
  // cardápio do cliente segue estrito (sem WASM, sem CDN).
  const painelCsp = painel.headers.get('content-security-policy') || '';
  const clienteCsp = loja.headers.get('content-security-policy') || '';
  check('A CSP do painel libera WASM do OCR e a do cliente segue estrita',
    painelCsp.includes("'wasm-unsafe-eval'")
    && painelCsp.includes("script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net")
    && painelCsp.includes("worker-src 'self' blob: https://cdn.jsdelivr.net")
    && painelCsp.includes('img-src') && painelCsp.includes('blob:')
    && painelCsp.includes("connect-src 'self' https://cdn.jsdelivr.net https://tessdata.projectnaptha.com")
    && !clienteCsp.includes('wasm-unsafe-eval') && !clienteCsp.includes('cdn.jsdelivr.net'),
    `painelCsp=${painelCsp} clienteCsp=${clienteCsp}`);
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
      address: 'Rua de Teste, 100', paymentMethod: 'pix', priceCents: 1, totalCents: 1, serviceFeeCents: 0,
      items: [
        { productId: burger.id, qty: 1, priceCents: 1, addons: [{ addonId: ovo.id, qty: 3, priceCents: 1 }, { addonId: bacon.id, qty: 1 }] },
        { productId: refri.id, qty: 1 },
      ],
    }),
  });
  check('A pedido recalculado no servidor + taxa R$ 0,99 (adulteração ignorada)', order.status === 201 && order.data.order.subtotalCents === 4190 && order.data.order.deliveryFeeCents === 500
    && order.data.order.serviceFeeCents === 99 && order.data.order.totalCents === 4789
    && order.data.order.source === 'cliente' && order.data.order.channel === 'cardapio',
    `status=${order.status} subtotal=${order.data.order?.subtotalCents} entrega=${order.data.order?.deliveryFeeCents} taxa=${order.data.order?.serviceFeeCents} total=${order.data.order?.totalCents}`);
  const code = order.data.order.trackingCode;
  check('A código de acompanhamento gerado', /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code || ''), `code=${code}`);
  check('A stub sem chave: Pix sem QR falso', order.data.order.paymentStatus === 'aguardando_pagamento' && !order.data.order.pixPayload && !order.data.order.pixQrImage,
    `paymentStatus=${order.data.order.paymentStatus} pixPayload=${JSON.stringify(order.data.order.pixPayload)} pixQrImage=${JSON.stringify(order.data.order.pixQrImage)}`);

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
  check('A financeiro do dono', finance.status === 200 && finance.data.todayCents >= 4789 && finance.data.monthOrders >= 1,
    `hoje=${finance.data.todayCents} 7d=${finance.data.weekCents} 30d=${finance.data.monthCents} ticket=${finance.data.avgTicketCents}`);
  const isolation = await j(A, `/api/owner/${brasa.id}/orders`, { headers: authH });
  check('A isolamento multi-tenant', isolation.status === 403, `teste.01 lendo Brasa -> ${isolation.status}`);

  // --- foto do produto pelo painel ---
  const png1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  const upNoAuth = await j(A, `/api/owner/${teste.id}/uploads`, { method: 'POST', body: JSON.stringify({ dataUrl: png1x1 }) });
  const upBad = await j(A, `/api/owner/${teste.id}/uploads`, { method: 'POST', headers: authH, body: JSON.stringify({ dataUrl: 'data:image/png;base64,aGVsbG8=' }) });
  const up = await j(A, `/api/owner/${teste.id}/uploads`, { method: 'POST', headers: authH, body: JSON.stringify({ dataUrl: png1x1 }) });
  const upBytes = await fetch(`http://127.0.0.1:${A}/api/uploads/${up.data.id}`);
  const upBuf = Buffer.from(await upBytes.arrayBuffer());
  check('A upload de foto do dono (auth + validação + entrega)', upNoAuth.status === 401 && upBad.status === 400 && up.status === 201 && upBytes.status === 200 && (upBytes.headers.get('content-type') || '').includes('image/png') && upBuf[0] === 0x89,
    `semAuth=${upNoAuth.status} invalida=${upBad.status} upload=${up.status} get=${upBytes.status} tipo=${upBytes.headers.get('content-type')}`);
  const catTeste = menuTeste.data.categories[0];
  const prodFoto = await j(A, `/api/owner/${teste.id}/products`, { method: 'POST', headers: authH, body: JSON.stringify({ categoryId: catTeste.id, name: 'Produto com Foto Enviada', description: 'teste de upload', priceCents: 1500, image: up.data.image, modelKind: 'plate', addons: [] }) });
  const menuFoto = await j(A, '/api/stores/teste-01/menu');
  const prodNoMenu = menuFoto.data.categories.flatMap((c) => c.products).find((p) => p.name === 'Produto com Foto Enviada');
  check('A produto com foto enviada aparece no cardápio', prodFoto.status === 201 && prodNoMenu?.image === up.data.image, `criacao=${prodFoto.status} image=${prodNoMenu?.image}`);
  const crossPhoto = await j(A, `/api/owner/${teste.id}/products/${prodFoto.data.id}`, { method: 'PUT', headers: authH, body: JSON.stringify({ name: 'Produto com Foto Enviada', priceCents: 1500, image: 'upload:999999', addons: [] }) });
  check('A foto de outra loja/inexistente recusada', crossPhoto.status === 400, `status=${crossPhoto.status}`);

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

  // --- modelo de 3 links: formulário WhatsApp, cadastro, admin, avaliação ---
  const wa = order.data.whatsapp || {};
  const formText = wa.storeForm || '';
  const waDecoded = decodeURIComponent((wa.storeWaLink || '').split('?text=')[1] || '');
  check('A formulário WhatsApp completo p/ a loja (wa.me sem API)',
    wa.storeChannel === 'manual_wa_me' && (wa.storeWaLink || '').startsWith('https://wa.me/5511999990000?text=')
    && formText.includes('Novo pedido') && formText.includes('teste.01') && formText.includes(`Pedido #${order.data.order.id}`)
    && formText.includes('Burger de Teste') && formText.includes('3x Ovo frito') && formText.includes('1x Bacon crocante')
    && formText.includes('41,90') && formText.includes('5,00') && formText.includes('Taxa de serviço') && formText.includes('0,99') && formText.includes('47,89')
    && formText.includes('Pagamento: Pix') && formText.includes('Cliente Teste HTTP') && formText.includes('(11) 98888-0000')
    && formText.includes('Rua de Teste, 100') && waDecoded.includes('47,89') && waDecoded.includes('0,99'),
    `channel=${wa.storeChannel} link=${(wa.storeWaLink || '').slice(0, 42)}...`);
  const clienteIndex = await (await fetch(`http://127.0.0.1:${A}/loja/teste-01`)).text();
  check('A cliente: botão WhatsApp + avaliação, sem painel/admin',
    clientJs.includes('Enviar pedido para o WhatsApp da loja') && clientJs.includes('Avalie a loja') && clientJs.includes('avaliar')
    && clientJs.includes('Taxa de serviço') && !/painel/i.test(clientJs) && !/admin/i.test(clientJs) && !/admin/i.test(clienteIndex) && clienteIndex.includes('review-area'),
    'app.js/index do cliente com WhatsApp e avaliação, sem referências internas');
  const adminPage = await fetch(`http://127.0.0.1:${A}/admin/`);
  check('A página do super-admin com noindex', adminPage.status === 200 && (adminPage.headers.get('x-robots-tag') || '').includes('noindex') && (await adminPage.text()).includes('Administração da plataforma'),
    `status=${adminPage.status}`);

  // cadastro público: dono se cadastra sozinho e cai isolado no painel dele
  const reg = await j(A, '/api/stores/register', { method: 'POST', body: JSON.stringify({ name: 'Pizza do Bairro', slug: 'pizza-do-bairro', kind: 'pizzaria', whatsapp: '(11) 97777-1111', password: 'pizza12345' }) });
  const pizzaId = reg.data.store?.id;
  const pizzaAuth = { Authorization: `Bearer ${reg.data.token}` };
  const pizzaMenu = await j(A, '/api/stores/pizza-do-bairro/menu');
  check('A cadastro de loja nova (pizzaria) com categorias iniciais',
    reg.status === 201 && !!reg.data.token && pizzaMenu.status === 200
    && pizzaMenu.data.categories.map((c) => c.name).join('|') === 'Pizzas|Bebidas|Sobremesas',
    `status=${reg.status} cats=${pizzaMenu.data.categories?.map((c) => c.name).join(',')}`);
  const regDup = await j(A, '/api/stores/register', { method: 'POST', body: JSON.stringify({ name: 'Outra Pizza', slug: 'pizza-do-bairro', kind: 'pizzaria', whatsapp: '(11) 97777-2222', password: 'pizza12345' }) });
  const regBrasa = await j(A, '/api/stores/register', { method: 'POST', body: JSON.stringify({ name: 'Brasa Falsa', slug: 'brasa-burger', kind: 'hamburgueria', whatsapp: '(11) 97777-3333', password: 'invasor123' }) });
  const regKind = await j(A, '/api/stores/register', { method: 'POST', body: JSON.stringify({ name: 'Loja X', slug: 'loja-x', kind: 'mercado', whatsapp: '(11) 97777-4444', password: 'loja12345' }) });
  const regShort = await j(A, '/api/stores/register', { method: 'POST', body: JSON.stringify({ name: 'Loja Y', slug: 'loja-y', kind: 'outro', whatsapp: '(11) 97777-5555', password: '1234567' }) });
  const storesAfterReg = await j(A, '/api/stores');
  const brasaAfter = storesAfterReg.data.stores.find((s) => s.slug === 'brasa-burger');
  check('A cadastro não invade loja existente nem define senha da Brasa',
    regDup.status === 409 && regBrasa.status === 409 && regKind.status === 400 && regShort.status === 400 && brasaAfter.hasOwnerPassword === true,
    `dup=${regDup.status} brasa=${regBrasa.status} kind=${regKind.status} senhaCurta=${regShort.status} brasaComSenha=${brasaAfter.hasOwnerPassword}`);
  const pizzaOwn = await j(A, `/api/owner/${pizzaId}/orders`, { headers: pizzaAuth });
  const pizzaCross = await j(A, `/api/owner/${teste.id}/orders`, { headers: pizzaAuth });
  const pizzaCrossMenu = await j(A, `/api/owner/${teste.id}/products`, { method: 'POST', headers: pizzaAuth, body: JSON.stringify({ categoryId: catTeste.id, name: 'Invasão', priceCents: 1 }) });
  check('A dono novo isolado (só a loja dele)', pizzaOwn.status === 200 && pizzaCross.status === 403 && pizzaCrossMenu.status === 403,
    `propria=${pizzaOwn.status} alheia=${pizzaCross.status} escritaAlheia=${pizzaCrossMenu.status}`);

  // --- salão: mesas e comandas ---
  const finBefore = await j(A, `/api/owner/${teste.id}/finance`, { headers: authH });
  const salonNoAuth = await j(A, `/api/owner/${teste.id}/salon`);
  const salonCross = await j(A, `/api/owner/${teste.id}/salon`, { headers: pizzaAuth });
  const setupTables = await j(A, `/api/owner/${teste.id}/tables/setup`, { method: 'POST', headers: authH, body: JSON.stringify({ count: 8 }) });
  const setupAgain = await j(A, `/api/owner/${teste.id}/tables/setup`, { method: 'POST', headers: authH, body: JSON.stringify({ count: 8 }) });
  const pizzaSalon = await j(A, `/api/owner/${pizzaId}/salon`, { headers: pizzaAuth });
  check('A salão exige dono e setup cria mesas 1 a 8 (loja nova já nasce com mesas)',
    salonNoAuth.status === 401 && salonCross.status === 403 && setupTables.status === 201 && setupTables.data.created === 8
    && setupAgain.data.created === 0 && setupTables.data.tables.length === 8 && pizzaSalon.data.tables.length === 8,
    `semAuth=${salonNoAuth.status} outraLoja=${salonCross.status} criadas=${setupTables.data.created} deNovo=${setupAgain.data.created} mesasPizza=${pizzaSalon.data.tables?.length}`);
  const mesa1 = setupTables.data.tables.find((t) => t.name === 'Mesa 1');
  const mesa2 = setupTables.data.tables.find((t) => t.name === 'Mesa 2');
  const mesa8 = setupTables.data.tables.find((t) => t.name === 'Mesa 8');
  const tab1 = await j(A, `/api/owner/${teste.id}/tabs`, { method: 'POST', headers: authH, body: JSON.stringify({ tableId: mesa1.id, customerName: 'Cliente Mesa' }) });
  const tab1Id = tab1.data.tab.id;
  const addBurger = await j(A, `/api/owner/${teste.id}/tabs/${tab1Id}/items`, {
    method: 'POST', headers: authH,
    body: JSON.stringify({ productId: burger.id, qty: 1, priceCents: 1, totalCents: 1, note: 'ponto da casa', addons: [{ addonId: ovo.id, qty: 3, priceCents: 1 }, { addonId: bacon.id, qty: 1 }] }),
  });
  const addRefri = await j(A, `/api/owner/${teste.id}/tabs/${tab1Id}/items`, {
    method: 'POST', headers: authH, body: JSON.stringify({ productId: refri.id, qty: 2, priceCents: 1 }),
  });
  const refriItemId = addRefri.data.tab.items.find((i) => i.productId === refri.id).id;
  const removeRefri = await j(A, `/api/owner/${teste.id}/tabs/${tab1Id}/items/${refriItemId}`, { method: 'DELETE', headers: authH });
  check('A comanda: item com adicionais recalculado no servidor (adulteração ignorada) e remoção',
    tab1.status === 201 && addBurger.data.tab.totalCents === 3590 && addRefri.data.tab.totalCents === 4790
    && removeRefri.data.tab.totalCents === 3590 && removeRefri.data.tab.items.length === 1,
    `burger+adicionais=${addBurger.data.tab?.totalCents} comRefri=${addRefri.data.tab?.totalCents} aposRemover=${removeRefri.data.tab?.totalCents}`);
  const tab2 = await j(A, `/api/owner/${teste.id}/tabs`, { method: 'POST', headers: authH, body: JSON.stringify({ tableId: mesa1.id, customerName: 'Segundo Cliente' }) });
  const tab2Id = tab2.data.tab.id;
  await j(A, `/api/owner/${teste.id}/tabs/${tab2Id}/items`, { method: 'POST', headers: authH, body: JSON.stringify({ productId: refri.id, qty: 1 }) });
  const salonOccupied = await j(A, `/api/owner/${teste.id}/salon`, { headers: authH });
  const mesa1Now = salonOccupied.data.tables.find((t) => t.id === mesa1.id);
  const transfer = await j(A, `/api/owner/${teste.id}/tabs/${tab2Id}/transfer`, { method: 'POST', headers: authH, body: JSON.stringify({ tableId: mesa2.id }) });
  const delBusy = await j(A, `/api/owner/${teste.id}/tables/${mesa2.id}`, { method: 'DELETE', headers: authH });
  const delFree = await j(A, `/api/owner/${teste.id}/tables/${mesa8.id}`, { method: 'DELETE', headers: authH });
  const setupRecreate = await j(A, `/api/owner/${teste.id}/tables/setup`, { method: 'POST', headers: authH, body: JSON.stringify({ count: 8 }) });
  check('A mesa ocupada com 2 comandas, transferência e exclusão só de mesa livre',
    mesa1Now.occupied === true && mesa1Now.openTabs === 2 && mesa1Now.openTotalCents === 4190 && !!mesa1Now.oldestOpenedAt
    && transfer.data.tab.tableId === mesa2.id && delBusy.status === 409 && delFree.status === 200 && setupRecreate.data.created === 1,
    `ocupada=${mesa1Now.occupied} comandas=${mesa1Now.openTabs} aberto=${mesa1Now.openTotalCents} transferiu=${transfer.data.tab?.tableName} excluirOcupada=${delBusy.status} excluirLivre=${delFree.status}`);
  const crossProduct = await j(A, `/api/owner/${teste.id}/tabs/${tab1Id}/items`, { method: 'POST', headers: authH, body: JSON.stringify({ productId: smash.id, qty: 1 }) });
  const pizzaTableId = pizzaSalon.data.tables[0].id;
  const crossTable = await j(A, `/api/owner/${teste.id}/tabs`, { method: 'POST', headers: authH, body: JSON.stringify({ tableId: pizzaTableId }) });
  const crossClose = await j(A, `/api/owner/${teste.id}/tabs/${tab1Id}/close`, { method: 'POST', headers: pizzaAuth, body: JSON.stringify({ paymentMethod: 'pix' }) });
  check('A salão isolado: produto/mesa de outra loja e fechamento por outro dono recusados',
    crossProduct.status === 400 && crossTable.status === 404 && crossClose.status === 403,
    `produtoAlheio=${crossProduct.status} mesaAlheia=${crossTable.status} fecharAlheio=${crossClose.status}`);
  const closeTab1 = await j(A, `/api/owner/${teste.id}/tabs/${tab1Id}/close`, { method: 'POST', headers: authH, body: JSON.stringify({ paymentMethod: 'pix' }) });
  const addAfterClose = await j(A, `/api/owner/${teste.id}/tabs/${tab1Id}/items`, { method: 'POST', headers: authH, body: JSON.stringify({ productId: refri.id, qty: 1 }) });
  const closeAgain = await j(A, `/api/owner/${teste.id}/tabs/${tab1Id}/close`, { method: 'POST', headers: authH, body: JSON.stringify({ paymentMethod: 'pix' }) });
  const cancelTab2 = await j(A, `/api/owner/${teste.id}/tabs/${tab2Id}/cancel`, { method: 'POST', headers: authH, body: '{}' });
  const balcaoTab = await j(A, `/api/owner/${teste.id}/tabs`, { method: 'POST', headers: authH, body: JSON.stringify({ customerName: 'Balcão' }) });
  const closeEmpty = await j(A, `/api/owner/${teste.id}/tabs/${balcaoTab.data.tab.id}/close`, { method: 'POST', headers: authH, body: JSON.stringify({ paymentMethod: 'dinheiro' }) });
  await j(A, `/api/owner/${teste.id}/tabs/${balcaoTab.data.tab.id}/cancel`, { method: 'POST', headers: authH, body: '{}' });
  const finAfter = await j(A, `/api/owner/${teste.id}/finance`, { headers: authH });
  const salonFinal = await j(A, `/api/owner/${teste.id}/salon`, { headers: authH });
  check('A fechar comanda entra no financeiro; cancelada não; encerrada não aceita item',
    closeTab1.data.tab.status === 'fechada' && closeTab1.data.tab.totalCents === 3590 && addAfterClose.status === 409 && closeAgain.status === 409
    && cancelTab2.data.tab.status === 'cancelada' && closeEmpty.status === 409
    && finAfter.data.todayCents === finBefore.data.todayCents + 3590 && finAfter.data.todayOrders === finBefore.data.todayOrders + 1
    && finAfter.data.salonTodayCents >= 3590 && finAfter.data.salonTodayCount >= 1
    && salonFinal.data.historyToday.some((t) => t.id === tab1Id && t.status === 'fechada')
    && salonFinal.data.historyToday.some((t) => t.id === tab2Id && t.status === 'cancelada')
    && salonFinal.data.openTabs.length === 0 && !/comanda|salão/i.test(clientJs),
    `hojeAntes=${finBefore.data.todayCents} hojeDepois=${finAfter.data.todayCents} vendas=${finBefore.data.todayOrders}->${finAfter.data.todayOrders} salaoHoje=${finAfter.data.salonTodayCents}`);

  // transições de status + avaliação (pedido novo na teste.01)
  const order2 = await j(A, '/api/stores/teste-01/orders', {
    method: 'POST',
    body: JSON.stringify({ customerName: 'Cliente Avaliação', customerWhatsapp: '(11) 96666-0000', fulfillment: 'retirada', paymentMethod: 'dinheiro', items: [{ productId: burger.id, qty: 1 }] }),
  });
  const o2 = order2.data.order;
  const jumpBad = await j(A, `/api/owner/${teste.id}/orders/${o2.id}/status`, { method: 'PATCH', headers: authH, body: JSON.stringify({ status: 'saiu_para_entrega' }) });
  const reviewEarly = await j(A, `/api/stores/teste-01/reviews/${o2.trackingCode}`, { method: 'POST', body: JSON.stringify({ stars: 5 }) });
  const step = async (s) => j(A, `/api/owner/${teste.id}/orders/${o2.id}/status`, { method: 'PATCH', headers: authH, body: JSON.stringify({ status: s }) });
  const s1 = await step('confirmado'); const s2 = await step('preparando'); const s3 = await step('saiu_para_entrega'); const s4 = await step('entregue');
  const afterTerminal = await step('preparando');
  check('A transições recebida→preparo→saiu→entregue (pulo recusado)',
    jumpBad.status === 409 && s1.status === 200 && s2.status === 200 && s3.status === 200 && s4.status === 200 && afterTerminal.status === 409,
    `pulo=${jumpBad.status} cadeia=${s1.status}/${s2.status}/${s3.status}/${s4.status} posTerminal=${afterTerminal.status}`);
  const reviewWrong = await j(A, '/api/stores/teste-01/reviews/XXXX-XXXX', { method: 'POST', body: JSON.stringify({ stars: 5 }) });
  const reviewBadStars = await j(A, `/api/stores/teste-01/reviews/${o2.trackingCode}`, { method: 'POST', body: JSON.stringify({ stars: 6 }) });
  const reviewOk = await j(A, `/api/stores/teste-01/reviews/${o2.trackingCode}`, { method: 'POST', body: JSON.stringify({ stars: 5, comment: 'Lanche ótimo!' }) });
  const reviewAgain = await j(A, `/api/stores/teste-01/reviews/${o2.trackingCode}`, { method: 'POST', body: JSON.stringify({ stars: 1 }) });
  const menuRated = await j(A, '/api/stores/teste-01/menu');
  const ownerReviews = await j(A, `/api/owner/${teste.id}/reviews`, { headers: authH });
  check('A avaliação só com código, após entrega, uma única vez',
    reviewEarly.status === 409 && reviewWrong.status === 404 && reviewBadStars.status === 400 && reviewOk.status === 201 && reviewAgain.status === 409
    && menuRated.data.store.rating.count >= 1 && menuRated.data.store.rating.average === 5
    && ownerReviews.data.reviews.some((r) => r.orderId === o2.id && r.stars === 5),
    `cedo=${reviewEarly.status} codigoErrado=${reviewWrong.status} estrelas=${reviewBadStars.status} ok=${reviewOk.status} repetida=${reviewAgain.status} media=${menuRated.data.store.rating.average}/${menuRated.data.store.rating.count}`);

  // super-admin: sem token recusado, login, suspensão, redefinição de senha
  const admNoToken = await j(A, '/api/admin/stores');
  const admOwnerToken = await j(A, '/api/admin/stores', { headers: authH });
  const admBadLogin = await j(A, '/api/admin/login', { method: 'POST', body: JSON.stringify({ token: 'token-errado' }) });
  const admLogin = await j(A, '/api/admin/login', { method: 'POST', body: JSON.stringify({ token: 'admin-token-de-teste' }) });
  const admH = { Authorization: `Bearer ${admLogin.data.token}` };
  const admStores = await j(A, '/api/admin/stores', { headers: admH });
  const admOverview = await j(A, '/api/admin/overview', { headers: admH });
  const testeStats = admStores.data.stores?.find((s) => s.slug === 'teste-01');
  check('A super-admin exige token da plataforma (dono não entra)',
    admNoToken.status === 401 && admOwnerToken.status === 401 && admBadLogin.status === 401 && admLogin.status === 200
    && admStores.status === 200 && testeStats.ordersCount >= 3 && testeStats.revenueCents >= 9380
    && admOverview.data.storesTotal >= 4 && admOverview.data.revenueCents >= 9380,
    `sem=${admNoToken.status} dono=${admOwnerToken.status} loginErrado=${admBadLogin.status} login=${admLogin.status} pedidosTeste=${testeStats?.ordersCount} fat=${testeStats?.revenueCents}`);
  const suspend = await j(A, `/api/admin/stores/${pizzaId}/suspend`, { method: 'PATCH', headers: admH, body: JSON.stringify({ suspended: true, reason: 'teste de suspensão' }) });
  const menuSuspended = await j(A, '/api/stores/pizza-do-bairro/menu');
  const orderSuspended = await j(A, '/api/stores/pizza-do-bairro/orders', { method: 'POST', body: JSON.stringify({ customerName: 'X', customerWhatsapp: '(11) 90000-0000', items: [{ productId: 1, qty: 1 }] }) });
  const pizzaLoginSuspended = await j(A, '/api/auth/login', { method: 'POST', body: JSON.stringify({ storeId: pizzaId, password: 'pizza12345' }) });
  const pizzaSessionSuspended = await j(A, `/api/owner/${pizzaId}/orders`, { headers: pizzaAuth });
  const publicListSuspended = await j(A, '/api/stores');
  check('A loja suspensa bloqueada (cardápio, pedido e painel)',
    suspend.status === 200 && menuSuspended.status === 403 && menuSuspended.data.code === 'store_suspended'
    && orderSuspended.status === 403 && pizzaLoginSuspended.status === 403 && pizzaSessionSuspended.status === 401
    && !publicListSuspended.data.stores.some((s) => s.slug === 'pizza-do-bairro'),
    `menu=${menuSuspended.status} pedido=${orderSuspended.status} login=${pizzaLoginSuspended.status} sessaoAntiga=${pizzaSessionSuspended.status}`);
  const reactivate = await j(A, `/api/admin/stores/${pizzaId}/suspend`, { method: 'PATCH', headers: admH, body: JSON.stringify({ suspended: false }) });
  const menuBack = await j(A, '/api/stores/pizza-do-bairro/menu');
  const reset = await j(A, `/api/admin/stores/${pizzaId}/reset-password`, { method: 'POST', headers: admH, body: JSON.stringify({ newPassword: 'nova-senha-123' }) });
  const oldLogin = await j(A, '/api/auth/login', { method: 'POST', body: JSON.stringify({ storeId: pizzaId, password: 'pizza12345' }) });
  const newLogin = await j(A, '/api/auth/login', { method: 'POST', body: JSON.stringify({ storeId: pizzaId, password: 'nova-senha-123' }) });
  check('A reativar + redefinir senha pelo super-admin',
    reactivate.status === 200 && menuBack.status === 200 && reset.status === 200 && oldLogin.status === 401 && newLogin.status === 200,
    `reativar=${reactivate.status} menu=${menuBack.status} reset=${reset.status} antiga=${oldLogin.status} nova=${newLogin.status}`);


  // --- taxa na retirada, financeiro mensal, IA, mesa tempos, manual, lista ---
  const pizzaAuth2 = { Authorization: `Bearer ${newLogin.data.token}` };
  const retirada = await j(A, '/api/stores/teste-01/orders', {
    method: 'POST',
    body: JSON.stringify({
      customerName: 'Cliente Retirada', customerWhatsapp: '(11) 95555-0000', fulfillment: 'retirada',
      paymentMethod: 'dinheiro', serviceFeeCents: 0, totalCents: 1, items: [{ productId: burger.id, qty: 1, priceCents: 1 }],
    }),
  });
  check('A taxa R$ 0,99 também na retirada (preço falso ignorado)',
    retirada.status === 201 && retirada.data.order.subtotalCents === 1990 && retirada.data.order.deliveryFeeCents === 0
    && retirada.data.order.serviceFeeCents === 99 && retirada.data.order.totalCents === 2089
    && retirada.data.whatsapp.storeForm.includes('Taxa de serviço') && retirada.data.whatsapp.storeForm.includes('0,99'),
    `subtotal=${retirada.data.order?.subtotalCents} entrega=${retirada.data.order?.deliveryFeeCents} taxa=${retirada.data.order?.serviceFeeCents} total=${retirada.data.order?.totalCents}`);

  const nowMonth = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7);
  const shiftM = (month, delta) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  };
  const prevMonth = shiftM(nowMonth, -1);
  const finMonth = await j(A, `/api/owner/${teste.id}/finance?month=${nowMonth}&compare=${prevMonth}`, { headers: authH });
  const demoEntries = await j(A, `/api/owner/${teste.id}/finance/entries?month=${prevMonth}`, { headers: authH });
  check('A financeiro mensal + seed demo (resumo, anterior, comparativo, legados)',
    finMonth.status === 200 && finMonth.data.month === nowMonth && finMonth.data.compareMonth === prevMonth
    && finMonth.data.summary.month === nowMonth && finMonth.data.previous.month === prevMonth
    && finMonth.data.summary.expensesCents >= 695000 && finMonth.data.previous.expensesCents === 662000
    && finMonth.data.summary.serviceFeesCents >= 990 && finMonth.data.summary.topProducts.length >= 1
    && finMonth.data.comparison.expensesDeltaCents === finMonth.data.summary.expensesCents - 662000
    && typeof finMonth.data.todayCents === 'number' && Array.isArray(finMonth.data.daily)
    && demoEntries.data.entries.length === 6 && demoEntries.data.entries.every((e) => e.description.includes('[demo]')),
    `mes=${finMonth.data.month} despesas=${finMonth.data.summary?.expensesCents} anterior=${finMonth.data.previous?.expensesCents} taxas=${finMonth.data.summary?.serviceFeesCents} demo=${demoEntries.data.entries?.length}`);

  // IA comparativo conferindo com o resumo do mesmo instante
  const finNow = await j(A, `/api/owner/${teste.id}/finance?month=${nowMonth}&compare=${prevMonth}`, { headers: authH });
  const askCompare = await j(A, `/api/owner/${teste.id}/finance/ask`, {
    method: 'POST', headers: authH, body: JSON.stringify({ question: 'Gastei a mais neste mês do que no mês passado?' }),
  });
  const ingNow = finNow.data.summary.expensesByCategory.find((c) => c.category === 'Ingredientes/Mercado');
  const ingPrev = finNow.data.previous.expensesByCategory.find((c) => c.category === 'Ingredientes/Mercado');
  const ingAsk = askCompare.data.data?.categories?.find((c) => c.category === 'Ingredientes/Mercado');
  check('A IA comparativo de gastos confere com o financeiro (seed)',
    askCompare.status === 200 && askCompare.data.intent === 'comparativo_gastos'
    && askCompare.data.data.currentExpensesCents === finNow.data.summary.expensesCents
    && askCompare.data.data.previousExpensesCents === finNow.data.previous.expensesCents
    && askCompare.data.data.deltaCents === finNow.data.summary.expensesCents - finNow.data.previous.expensesCents
    && ingAsk?.currentCents === ingNow.totalCents && ingAsk?.previousCents === ingPrev.totalCents
    && ingNow.totalCents > ingPrev.totalCents && askCompare.data.answer.includes('Ingredientes/Mercado')
    && Array.isArray(askCompare.data.suggestions) && askCompare.data.suggestions.length >= 5,
    `atual=${askCompare.data.data?.currentExpensesCents} anterior=${askCompare.data.data?.previousExpensesCents} delta=${askCompare.data.data?.deltaCents}`);
  const monthNamesPt = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const prevMonthName = monthNamesPt[Number(prevMonth.split('-')[1]) - 1];
  const askNamed = await j(A, `/api/owner/${teste.id}/finance/ask`, {
    method: 'POST', headers: authH, body: JSON.stringify({ question: `Gastei a mais neste mês do que em ${prevMonthName}?` }),
  });
  const askTop = await j(A, `/api/owner/${teste.id}/finance/ask`, {
    method: 'POST', headers: authH, body: JSON.stringify({ question: 'Qual foi meu maior gasto neste mês?' }),
  });
  const askFees = await j(A, `/api/owner/${teste.id}/finance/ask`, {
    method: 'POST', headers: authH, body: JSON.stringify({ question: 'Quanto paguei de taxas de serviço?' }),
  });
  const askStock = await j(A, `/api/owner/${teste.id}/finance/ask`, {
    method: 'POST', headers: authH, body: JSON.stringify({ question: 'O que está com estoque baixo?' }),
  });
  const askUnknown = await j(A, `/api/owner/${teste.id}/finance/ask`, {
    method: 'POST', headers: authH, body: JSON.stringify({ question: 'Qual a previsão do tempo amanhã?' }),
  });
  const askCross = await j(A, `/api/owner/${teste.id}/finance/ask`, {
    method: 'POST', headers: pizzaAuth2, body: JSON.stringify({ question: 'Resumo do mês' }),
  });
  check('A IA maior categoria/taxas/estoque/mês nomeado/desconhecida/isolamento',
    askNamed.data.intent === 'comparativo_gastos' && askNamed.data.data.compareMonth === prevMonth
    && askTop.data.intent === 'maior_gasto' && askTop.data.data.topCategory.category === 'Ingredientes/Mercado'
    && askFees.data.intent === 'taxas_servico' && askFees.data.data.serviceFeesCents >= 990
    && askStock.data.intent === 'estoque_baixo' && askStock.data.answer.includes('Ovo')
    && askUnknown.data.intent === 'nao_reconhecida' && askUnknown.data.suggestions.length >= 5
    && askCross.status === 403,
    `nomeado=${askNamed.data.data?.compareMonth} maior=${askTop.data.data?.topCategory?.category} taxas=${askFees.data.data?.serviceFeesCents} estoque=${askStock.data.intent} outraLoja=${askCross.status}`);

  // CRUD de lançamentos + isolamento + validação
  const entryDate = `${nowMonth}-15`;
  const entryCreate = await j(A, `/api/owner/${teste.id}/finance/entries`, {
    method: 'POST', headers: authH,
    body: JSON.stringify({ kind: 'despesa', category: 'Marketing', description: 'Anúncio de teste', amountCents: 12345, entryDate }),
  });
  const entryId = entryCreate.data.entry?.id;
  const entryBadKind = await j(A, `/api/owner/${teste.id}/finance/entries`, {
    method: 'POST', headers: authH, body: JSON.stringify({ kind: 'outro', category: 'Marketing', amountCents: 100, entryDate }),
  });
  const entryBadAmount = await j(A, `/api/owner/${teste.id}/finance/entries`, {
    method: 'POST', headers: authH, body: JSON.stringify({ kind: 'despesa', category: 'Marketing', amountCents: 0, entryDate }),
  });
  const entryBadDate = await j(A, `/api/owner/${teste.id}/finance/entries`, {
    method: 'POST', headers: authH, body: JSON.stringify({ kind: 'despesa', category: 'Marketing', amountCents: 100, entryDate: '2026-02-30' }),
  });
  const entryCross = await j(A, `/api/owner/${pizzaId}/finance/entries/${entryId}`, {
    method: 'PUT', headers: pizzaAuth2, body: JSON.stringify({ amountCents: 1 }),
  });
  const entryUpdate = await j(A, `/api/owner/${teste.id}/finance/entries/${entryId}`, {
    method: 'PUT', headers: authH, body: JSON.stringify({ amountCents: 15000, description: 'Anúncio de teste (editado)' }),
  });
  const entriesList = await j(A, `/api/owner/${teste.id}/finance/entries?month=${nowMonth}`, { headers: authH });
  const entryDelete = await j(A, `/api/owner/${teste.id}/finance/entries/${entryId}`, { method: 'DELETE', headers: authH });
  const entriesAfterDelete = await j(A, `/api/owner/${teste.id}/finance/entries?month=${nowMonth}`, { headers: authH });
  check('A despesas CRUD + validação + isolamento (404 outra loja)',
    entryCreate.status === 201 && entryBadKind.status === 400 && entryBadAmount.status === 400 && entryBadDate.status === 400
    && entryCross.status === 404 && entryUpdate.status === 200 && entryUpdate.data.entry.amountCents === 15000
    && entriesList.data.entries.some((e) => e.id === entryId && e.amountCents === 15000)
    && entryDelete.status === 200 && !entriesAfterDelete.data.entries.some((e) => e.id === entryId),
    `criar=${entryCreate.status} kind=${entryBadKind.status} valor=${entryBadAmount.status} data=${entryBadDate.status} outraLoja=${entryCross.status} editar=${entryUpdate.status} excluir=${entryDelete.status}`);

  // mesa sem pedido -> com item (tempos do salão)
  const salonBefore = await j(A, `/api/owner/${teste.id}/salon`, { headers: authH });
  const freeTable = salonBefore.data.tables.find((t) => !t.occupied);
  const tabTimes = await j(A, `/api/owner/${teste.id}/tabs`, {
    method: 'POST', headers: authH, body: JSON.stringify({ tableId: freeTable.id, customerName: 'Cliente Tempos' }),
  });
  const salonNoOrder = await j(A, `/api/owner/${teste.id}/salon`, { headers: authH });
  const tableNoOrder = salonNoOrder.data.tables.find((t) => t.id === freeTable.id);
  const tabNoOrder = salonNoOrder.data.openTabs.find((t) => t.id === tabTimes.data.tab.id);
  await j(A, `/api/owner/${teste.id}/tabs/${tabTimes.data.tab.id}/items`, {
    method: 'POST', headers: authH, body: JSON.stringify({ productId: refri.id, qty: 2 }),
  });
  const salonOrdered = await j(A, `/api/owner/${teste.id}/salon`, { headers: authH });
  const tableOrdered = salonOrdered.data.tables.find((t) => t.id === freeTable.id);
  const tabOrdered = salonOrdered.data.openTabs.find((t) => t.id === tabTimes.data.tab.id);
  await j(A, `/api/owner/${teste.id}/tabs/${tabTimes.data.tab.id}/cancel`, { method: 'POST', headers: authH, body: '{}' });
  check('A mesa tempos: sem pedido -> com item (openedAt/lastOrderAt/hasOrdered)',
    tabTimes.status === 201 && tableNoOrder.occupied === true && !!tableNoOrder.openedAt
    && tableNoOrder.hasOrdered === false && tableNoOrder.lastOrderAt === null
    && tabNoOrder.itemsCount === 0 && tabNoOrder.hasOrdered === false && tabNoOrder.lastItemAt === null
    && tableOrdered.hasOrdered === true && !!tableOrdered.lastOrderAt
    && tabOrdered.itemsCount === 2 && tabOrdered.hasOrdered === true && !!tabOrdered.lastItemAt,
    `semPedido=${tableNoOrder.hasOrdered}/${tableNoOrder.lastOrderAt} comItem=${tableOrdered.hasOrdered}/${tabOrdered.itemsCount}`);

  // pedido manual com e sem taxa
  const manualFee = await j(A, `/api/owner/${teste.id}/orders/manual`, {
    method: 'POST', headers: authH,
    body: JSON.stringify({
      customerName: 'Cliente Telefone', customerWhatsapp: '(11) 94444-0000', fulfillment: 'entrega',
      address: 'Rua Manual, 10', paymentMethod: 'dinheiro', channel: 'telefone',
      items: [{ productId: burger.id, qty: 1, priceCents: 1, addons: [{ addonId: ovo.id, qty: 1 }] }],
    }),
  });
  const manualNoFee = await j(A, `/api/owner/${teste.id}/orders/manual`, {
    method: 'POST', headers: authH,
    body: JSON.stringify({
      customerName: 'Cliente Balcão', fulfillment: 'retirada', paymentMethod: 'pix', channel: 'balcao',
      includeServiceFee: false, items: [{ productId: refri.id, qty: 1 }],
    }),
  });
  const manualCross = await j(A, `/api/owner/${teste.id}/orders/manual`, {
    method: 'POST', headers: pizzaAuth2,
    body: JSON.stringify({ customerName: 'Invasor', channel: 'telefone', items: [{ productId: burger.id, qty: 1 }] }),
  });
  check('A pedido manual com taxa (padrão) e sem taxa (desmarcada), preço do servidor',
    manualFee.status === 201 && manualFee.data.order.source === 'manual' && manualFee.data.order.channel === 'telefone'
    && manualFee.data.order.status === 'novo' && !!manualFee.data.order.trackingCode
    && manualFee.data.order.subtotalCents === 2290 && manualFee.data.order.deliveryFeeCents === 500
    && manualFee.data.order.serviceFeeCents === 99 && manualFee.data.order.totalCents === 2889
    && manualFee.data.order.paymentStatus === 'pagar_na_entrega'
    && manualNoFee.status === 201 && manualNoFee.data.order.serviceFeeCents === 0
    && manualNoFee.data.order.totalCents === 600 && manualNoFee.data.order.channel === 'balcao'
    && manualNoFee.data.order.paymentStatus === 'aguardando_pagamento'
    && manualCross.status === 403,
    `comTaxa=${manualFee.data.order?.totalCents} semTaxa=${manualNoFee.data.order?.totalCents} outraLoja=${manualCross.status}`);

  // lista de mercado: comprar gera despesa + estoque, sem duplicar
  const shopCreate = await j(A, `/api/owner/${teste.id}/shopping`, {
    method: 'POST', headers: authH,
    body: JSON.stringify({ name: 'Queijo mussarela (teste compra)', qty: 2, unit: 'kg', estimatedPriceCents: 10000 }),
  });
  const shopItemId = shopCreate.data.id;
  const buy = await j(A, `/api/owner/${teste.id}/shopping/${shopItemId}/buy`, {
    method: 'POST', headers: authH,
    body: JSON.stringify({ paidPriceCents: 12000, generateExpense: true, addToStock: true }),
  });
  const buyAgain = await j(A, `/api/owner/${teste.id}/shopping/${shopItemId}/buy`, {
    method: 'POST', headers: authH,
    body: JSON.stringify({ paidPriceCents: 12000, generateExpense: true, addToStock: true }),
  });
  const entriesBuy = await j(A, `/api/owner/${teste.id}/finance/entries?month=${nowMonth}`, { headers: authH });
  const buyExpenses = entriesBuy.data.entries.filter((e) => e.shoppingItemId === shopItemId);
  const invAfterBuy = await j(A, `/api/owner/${teste.id}/inventory`, { headers: authH });
  const cheeseStock = invAfterBuy.data.items.find((i) => i.name === 'Queijo mussarela (teste compra)');
  const shopAfterBuy = await j(A, `/api/owner/${teste.id}/shopping`, { headers: authH });
  const shopItemAfter = shopAfterBuy.data.items.find((i) => i.id === shopItemId);
  check('A lista comprar -> despesa + estoque sem duplicar (409 na repetição)',
    shopCreate.status === 201 && buy.status === 200 && buy.data.item.bought === true
    && buy.data.item.paidPriceCents === 12000 && !!buy.data.item.boughtAt
    && buy.data.expense?.amountCents === 12000 && buy.data.expense?.category === 'Ingredientes/Mercado'
    && buy.data.expense?.source === 'lista_mercado'
    && buy.data.inventoryItem?.qty === 2 && buy.data.inventoryItem?.costCents === 6000
    && buyAgain.status === 409 && buyExpenses.length === 1
    && cheeseStock?.qty === 2 && cheeseStock?.costCents === 6000
    && shopItemAfter.estimatedPriceCents === 10000,
    `comprar=${buy.status} repetir=${buyAgain.status} despesas=${buyExpenses.length} estoque=${cheeseStock?.qty}/${cheeseStock?.costCents}`);



  // --- personalização, toggles, importação por foto/texto (22/12) ---
  const settingsSave = await j(A, '/api/owner/store/settings', {
    method: 'PUT', headers: authH,
    body: JSON.stringify({ theme: 'acai-roxo', productLayout: 'grade', logoUploadId: up.data.id }),
  });
  const menuThemed = await j(A, '/api/stores/teste-01/menu');
  const menuPizzaThemed = await j(A, '/api/stores/pizza-do-bairro/menu');
  check('A settings salva e reflete no payload público (isolamento)',
    settingsSave.status === 200 && settingsSave.data.settings.theme === 'acai-roxo'
    && menuThemed.data.store.theme === 'acai-roxo' && menuThemed.data.theme === 'acai-roxo'
    && menuThemed.data.store.productLayout === 'grade' && menuThemed.data.productLayout === 'grade'
    && menuThemed.data.store.logoUrl === `/api/uploads/${up.data.id}` && menuThemed.data.logoUrl === `/api/uploads/${up.data.id}`
    && menuThemed.data.store.isOpen === true && menuThemed.data.isOpen === true
    && menuPizzaThemed.data.store.theme === 'atual' && menuPizzaThemed.data.store.logoUrl === null,
    `tema=${menuThemed.data.store?.theme} layout=${menuThemed.data.store?.productLayout} logo=${menuThemed.data.store?.logoUrl} outraLoja=${menuPizzaThemed.data.store?.theme}/${menuPizzaThemed.data.store?.logoUrl}`);
  const badTheme = await j(A, '/api/owner/store/settings', { method: 'PUT', headers: authH, body: JSON.stringify({ theme: 'tema-inventado' }) });
  const badLayout = await j(A, '/api/owner/store/settings', { method: 'PUT', headers: authH, body: JSON.stringify({ productLayout: 'mosaico' }) });
  const menuAfterBad = await j(A, '/api/stores/teste-01/menu');
  check('A tema/layout inválidos recusados sem alterar',
    badTheme.status === 400 && badLayout.status === 400 && menuAfterBad.data.store.theme === 'acai-roxo' && menuAfterBad.data.store.productLayout === 'grade',
    `tema=${badTheme.status} layout=${badLayout.status} mantido=${menuAfterBad.data.store?.theme}/${menuAfterBad.data.store?.productLayout}`);
  const crossLogo = await j(A, '/api/owner/store/settings', { method: 'PUT', headers: pizzaAuth2, body: JSON.stringify({ logoUploadId: up.data.id }) });
  const menuPizzaAfterLogo = await j(A, '/api/stores/pizza-do-bairro/menu');
  check('A logo de outra loja recusada',
    (crossLogo.status === 403 || crossLogo.status === 400) && menuPizzaAfterLogo.data.store.logoUrl === null,
    `status=${crossLogo.status} logoPizza=${menuPizzaAfterLogo.data.store?.logoUrl}`);

  const closeStore = await j(A, '/api/owner/store/settings', { method: 'PUT', headers: authH, body: JSON.stringify({ isOpen: false }) });
  const menuClosed = await j(A, '/api/stores/teste-01/menu');
  const orderClosed = await j(A, '/api/stores/teste-01/orders', {
    method: 'POST',
    body: JSON.stringify({ customerName: 'Cliente Loja Fechada', customerWhatsapp: '(11) 93333-0000', fulfillment: 'retirada', paymentMethod: 'dinheiro', items: [{ productId: burger.id, qty: 1 }] }),
  });
  const manualClosed = await j(A, `/api/owner/${teste.id}/orders/manual`, {
    method: 'POST', headers: authH,
    body: JSON.stringify({ customerName: 'Cliente Balcão Fechado', fulfillment: 'retirada', paymentMethod: 'dinheiro', channel: 'balcao', items: [{ productId: burger.id, qty: 1 }] }),
  });
  check('A loja fechada recusa pedido do cliente (409) mas aceita manual',
    closeStore.status === 200 && menuClosed.data.store.isOpen === false && menuClosed.data.isOpen === false
    && orderClosed.status === 409 && /fechada/i.test(orderClosed.data.error || '')
    && manualClosed.status === 201,
    `fechar=${closeStore.status} cliente=${orderClosed.status} manual=${manualClosed.status}`);
  const reopenStore = await j(A, '/api/owner/store/settings', { method: 'PUT', headers: authH, body: JSON.stringify({ isOpen: true }) });
  const orderReopened = await j(A, '/api/stores/teste-01/orders', {
    method: 'POST',
    body: JSON.stringify({ customerName: 'Cliente Reabriu', customerWhatsapp: '(11) 93333-1111', fulfillment: 'retirada', paymentMethod: 'dinheiro', items: [{ productId: burger.id, qty: 1 }] }),
  });
  check('A reabrir loja volta a aceitar pedido do cliente',
    reopenStore.status === 200 && reopenStore.data.settings.isOpen === true && orderReopened.status === 201,
    `reabrir=${reopenStore.status} pedido=${orderReopened.status}`);

  const waAiOn = await j(A, '/api/owner/store/settings', { method: 'PUT', headers: authH, body: JSON.stringify({ whatsappAiEnabled: true }) });
  const settingsAfterWa = await j(A, '/api/owner/store/settings', { headers: authH });
  const settingsPizzaWa = await j(A, '/api/owner/store/settings', { headers: pizzaAuth2 });
  check('A toggle IA do WhatsApp persiste (sem fingir conexão)',
    waAiOn.status === 200 && settingsAfterWa.data.settings.whatsappAiEnabled === true
    && settingsAfterWa.data.settings.whatsappAiConnected === false
    && /API oficial do WhatsApp Business/i.test(settingsAfterWa.data.settings.whatsappAiMessage || '')
    && settingsPizzaWa.data.settings.whatsappAiEnabled === false,
    `ligado=${settingsAfterWa.data.settings?.whatsappAiEnabled} conectado=${settingsAfterWa.data.settings?.whatsappAiConnected} outraLoja=${settingsPizzaWa.data.settings?.whatsappAiEnabled}`);

  const importOk = await j(A, '/api/owner/menu/import', {
    method: 'POST', headers: authH,
    body: JSON.stringify({
      categories: [{
        name: 'Importados da Foto',
        products: [
          { name: 'Smash Importado', priceCents: 2490, description: 'Veio da foto', addons: [{ name: 'Ovo frito', priceCents: 300, maxQty: 3 }, { name: 'Bacon', priceCents: 500 }] },
          { name: 'Refri Importado', priceCents: 600 },
        ],
      }],
    }),
  });
  const menuImported = await j(A, '/api/stores/teste-01/menu');
  const importedCat = menuImported.data.categories.find((c) => c.name === 'Importados da Foto');
  const importedProd = importedCat?.products.find((p) => p.name === 'Smash Importado');
  const menuPizzaImported = await j(A, '/api/stores/pizza-do-bairro/menu');
  check('A importação cria categorias/produtos/adicionais com isolamento',
    importOk.status === 201 && importOk.data.created.categories === 1 && importOk.data.created.products === 2 && importOk.data.created.addons === 2
    && importedProd?.priceCents === 2490 && importedProd.addons.length === 2
    && importedProd.addons.find((a) => a.name === 'Ovo frito')?.maxQty === 3
    && !menuPizzaImported.data.categories.some((c) => c.name === 'Importados da Foto'),
    `status=${importOk.status} criados=${JSON.stringify(importOk.data.created)} produto=${importedProd?.priceCents} adicionais=${importedProd?.addons?.length}`);
  const importBad = await j(A, '/api/owner/menu/import', {
    method: 'POST', headers: authH,
    body: JSON.stringify({
      categories: [{
        name: 'Nao Deve Entrar',
        products: [
          { name: 'Produto Bom', priceCents: 1000 },
          { name: 'Produto Preço Quebrado', priceCents: -50 },
        ],
      }],
    }),
  });
  const importBadFloat = await j(A, '/api/owner/menu/import', {
    method: 'POST', headers: authH,
    body: JSON.stringify({ categories: [{ name: 'Tambem Nao Entra', products: [{ name: 'X', priceCents: 10.5 }] }] }),
  });
  const menuAfterBadImport = await j(A, '/api/stores/teste-01/menu');
  check('A importação rejeita preço inválido sem criar nada parcialmente',
    importBad.status === 400 && importBadFloat.status === 400
    && !menuAfterBadImport.data.categories.some((c) => c.name === 'Nao Deve Entrar' || c.name === 'Tambem Nao Entra'),
    `negativo=${importBad.status} quebrado=${importBadFloat.status}`);

  const { createRequire } = await import('node:module');
  const requireLocal = createRequire(import.meta.url);
  const { parseMenuText } = requireLocal('../public/painel/menu-parser.js');
  const parsed = parseMenuText([
    'LANCHES',
    'Smash Clássico ......... R$ 24,90',
    'Pão brioche, carne 160g, queijo e molho da casa',
    '+ Ovo frito (até 3) +R$ 3,00',
    '+ Bacon crocante +R$ 5,00',
    'X-Salada',
    'BEBIDAS',
    'Refrigerante lata R$ 6,00',
  ].join('\n'));
  const parsedSmash = parsed.categories[0]?.products.find((p) => p.name === 'Smash Clássico');
  check('A parser estrutura categorias/produtos/preços/adicionais',
    parsed.categories.map((c) => c.name).join('|') === 'LANCHES|BEBIDAS'
    && parsedSmash?.priceCents === 2490 && /brioche/i.test(parsedSmash.description || '')
    && parsedSmash.addons.length === 2
    && parsedSmash.addons[0].name === 'Ovo frito' && parsedSmash.addons[0].priceCents === 300 && parsedSmash.addons[0].maxQty === 3
    && parsedSmash.addons[1].priceCents === 500
    && parsed.categories[1].products[0].priceCents === 600,
    `cats=${parsed.categories.map((c) => c.name).join(',')} smash=${parsedSmash?.priceCents} adicionais=${JSON.stringify(parsedSmash?.addons)}`);
  const parsedPending = parsed.categories[0]?.products.find((p) => p.name === 'X-Salada');
  check('A parser marca item sem preço como confirmar',
    !!parsedPending && parsedPending.priceCents === null && parsedPending.needsConfirm === true
    && parsed.needsConfirm === true && parsed.pending.some((p) => p.product === 'X-Salada'),
    `xSalada=${JSON.stringify(parsedPending)} pending=${JSON.stringify(parsed.pending)}`);

  // --- tema da dashboard por loja (22/12): claro/escuro + destaque ---
  const dashSave = await j(A, '/api/owner/store/settings', {
    method: 'PUT', headers: authH,
    body: JSON.stringify({ dashboardTheme: 'escuro', dashboardAccent: '#2563EB' }),
  });
  const dashSettings = await j(A, '/api/owner/store/settings', { headers: authH });
  const dashPizza = await j(A, '/api/owner/store/settings', { headers: pizzaAuth2 });
  const menuDashPublic = await j(A, '/api/stores/teste-01/menu');
  check('A tema da dashboard salva por loja, normaliza cor e não vaza p/ o público',
    dashSave.status === 200 && dashSave.data.settings.dashboardTheme === 'escuro'
    && dashSave.data.settings.dashboardAccent === '#2563eb'
    && dashSettings.data.settings.dashboardTheme === 'escuro'
    && dashPizza.data.settings.dashboardTheme === 'claro'
    && dashPizza.data.settings.dashboardAccent === '#ea580c'
    && !('dashboardTheme' in menuDashPublic.data.store) && !('dashboardAccent' in menuDashPublic.data.store),
    `teste=${dashSettings.data.settings?.dashboardTheme}/${dashSettings.data.settings?.dashboardAccent} pizza=${dashPizza.data.settings?.dashboardTheme}/${dashPizza.data.settings?.dashboardAccent} publico=${'dashboardTheme' in menuDashPublic.data.store}`);
  const badDashTheme = await j(A, '/api/owner/store/settings', { method: 'PUT', headers: authH, body: JSON.stringify({ dashboardTheme: 'neon' }) });
  const badDashAccents = [];
  for (const dashboardAccent of ['azul', '#12345', '#gggggg', 123456, '']) {
    badDashAccents.push(await j(A, '/api/owner/store/settings', { method: 'PUT', headers: authH, body: JSON.stringify({ dashboardAccent }) }));
  }
  const dashAfterBad = await j(A, '/api/owner/store/settings', { headers: authH });
  check('A tema/cor da dashboard inválidos recusados sem alterar',
    badDashTheme.status === 400 && badDashAccents.every((r) => r.status === 400)
    && dashAfterBad.data.settings.dashboardTheme === 'escuro'
    && dashAfterBad.data.settings.dashboardAccent === '#2563eb',
    `tema=${badDashTheme.status} cores=${badDashAccents.map((r) => r.status).join(',')} mantido=${dashAfterBad.data.settings?.dashboardTheme}/${dashAfterBad.data.settings?.dashboardAccent}`);
  const dashAlias = await j(A, `/api/owner/${teste.id}/store/settings`, {
    method: 'PUT', headers: authH,
    body: JSON.stringify({ dashboardTheme: 'claro', dashboardAccent: '#ea580c' }),
  });
  check('A tema da dashboard também pela rota com id (volta ao padrão atual)',
    dashAlias.status === 200 && dashAlias.data.settings.dashboardTheme === 'claro'
    && dashAlias.data.settings.dashboardAccent === '#ea580c',
    `status=${dashAlias.status} tema=${dashAlias.data.settings?.dashboardTheme}/${dashAlias.data.settings?.dashboardAccent}`);

  // --- importação automática: sem preço fora + deduplicação (22/12) ---
  const importSemPreco = await j(A, '/api/owner/menu/import', {
    method: 'POST', headers: authH,
    body: JSON.stringify({
      categories: [
        {
          name: 'Auto Sem Preco',
          products: [
            { name: 'Com Preço Auto', priceCents: 1500, addons: [{ name: 'Extra Sem Preço', priceCents: null }, { name: 'Extra Com Preço', priceCents: 200 }] },
            { name: 'Sem Preço Auto', priceCents: null },
          ],
        },
        { name: 'Só Sem Preço', products: [{ name: 'Nunca Sobe', priceCents: null }] },
      ],
    }),
  });
  const menuSemPreco = await j(A, '/api/stores/teste-01/menu');
  const autoCat = menuSemPreco.data.categories.find((c) => c.name === 'Auto Sem Preco');
  const allProductNames = menuSemPreco.data.categories.flatMap((c) => c.products.map((x) => x.name));
  check('A importação automática: sem preço fica fora e é reportado (sem inventar)',
    importSemPreco.status === 201 && importSemPreco.data.created.categories === 1
    && importSemPreco.data.created.products === 1 && importSemPreco.data.created.addons === 1
    && importSemPreco.data.skippedCount === 3
    && importSemPreco.data.skipped.every((x) => x.reason === 'sem_preco')
    && importSemPreco.data.skipped.some((x) => x.product === 'Sem Preço Auto')
    && importSemPreco.data.skipped.some((x) => x.addon === 'Extra Sem Preço')
    && autoCat?.products.length === 1 && autoCat.products[0].addons.length === 1
    && !allProductNames.includes('Sem Preço Auto') && !allProductNames.includes('Nunca Sobe')
    && !menuSemPreco.data.categories.some((c) => c.name === 'Só Sem Preço'),
    `status=${importSemPreco.status} criados=${JSON.stringify(importSemPreco.data.created)} fora=${JSON.stringify(importSemPreco.data.skipped)}`);
  const importDeNovo = await j(A, '/api/owner/menu/import', {
    method: 'POST', headers: authH,
    body: JSON.stringify({
      categories: [{
        name: 'importados da foto',
        products: [
          { name: 'Smash Importado', priceCents: 2490, addons: [{ name: 'Ovo frito', priceCents: 300, maxQty: 3 }] },
          { name: 'Refri Importado', priceCents: 600 },
          { name: 'SMASH IMPORTADO', priceCents: 9999 },
        ],
      }],
    }),
  });
  const menuDeNovo = await j(A, '/api/stores/teste-01/menu');
  const catsImportadas = menuDeNovo.data.categories.filter((c) => c.name.toLowerCase() === 'importados da foto');
  const smashCount = menuDeNovo.data.categories.flatMap((c) => c.products)
    .filter((x) => x.name.toLowerCase() === 'smash importado');
  check('A importar de novo não duplica nem muda preço (deduplicação reportada)',
    importDeNovo.status === 201 && importDeNovo.data.created.categories === 0
    && importDeNovo.data.created.products === 0 && importDeNovo.data.created.addons === 0
    && importDeNovo.data.categoriesReused === 1 && importDeNovo.data.duplicatesCount === 3
    && catsImportadas.length === 1 && smashCount.length === 1 && smashCount[0].priceCents === 2490,
    `criados=${JSON.stringify(importDeNovo.data.created)} duplicados=${importDeNovo.data.duplicatesCount} reaproveitada=${importDeNovo.data.categoriesReused} smash=${smashCount.length}x${smashCount[0]?.priceCents}`);
  const importPizzaMesmoNome = await j(A, '/api/owner/menu/import', {
    method: 'POST', headers: pizzaAuth2,
    body: JSON.stringify({
      categories: [{ name: 'Importados da Foto', products: [{ name: 'Smash Importado', priceCents: 1111 }] }],
    }),
  });
  const menuTesteAposPizza = await j(A, '/api/stores/teste-01/menu');
  check('A deduplicação é por loja: outra loja importa o mesmo nome sem afetar a primeira',
    importPizzaMesmoNome.status === 201 && importPizzaMesmoNome.data.created.products === 1
    && menuTesteAposPizza.data.categories.flatMap((c) => c.products)
      .filter((x) => x.name === 'Smash Importado').length === 1,
    `pizza=${importPizzaMesmoNome.status}/${importPizzaMesmoNome.data.created?.products}`);

  const painelIndex = await (await fetch(`http://127.0.0.1:${A}/painel/`)).text();
  const painelJs = await (await fetch(`http://127.0.0.1:${A}/painel/app.js`)).text();
  const parserJs = await fetch(`http://127.0.0.1:${A}/painel/menu-parser.js`);
  const painelCss = await (await fetch(`http://127.0.0.1:${A}/painel/style.css`)).text();
  const tabLabels = ['Pedidos', 'Financeiro', 'Mesas e Comandas', 'Produtos', 'Categorias', 'Adicionais', 'Estoque', 'Lista de Mercado', 'WhatsApp', 'Personalização', 'Importar Cardápio', 'Configurações'];
  check('A painel menu lateral + personalização/QR/importação/WhatsApp honesto',
    tabLabels.every((label) => painelIndex.includes(label))
    && painelIndex.includes('store-open-toggle') && painelIndex.includes('Loja aberta')
    && !/cashback|cupons|nota fiscal|entregadores/i.test(painelIndex)
    && painelJs.includes('padrao-azul') && painelJs.includes('acai-roxo') && painelJs.includes('QRCode')
    && painelJs.includes('Baixar PNG') && painelJs.includes('Ver cardápio público')
    && painelJs.includes('Tesseract') && painelJs.includes("'por'") && painelJs.includes('confirmar')
    && painelJs.includes('tesseract.js@5.1.0/dist/tesseract.min.js')
    && painelJs.includes("createWorker('por', undefined")
    && painelJs.includes('tesseract.js@5.1.0/dist/worker.min.js')
    && painelJs.includes('tesseract.js-core@5.1.0')
    && painelJs.includes('https://tessdata.projectnaptha.com/4.0.0')
    && painelJs.includes('ocr_timeout') && painelJs.includes('90_000')
    && painelJs.includes('demorou demais e foi cancelada')
    && painelJs.includes('Não conectado — depende da API oficial do WhatsApp Business')
    && parserJs.status === 200,
    `abas=${tabLabels.filter((l) => painelIndex.includes(l)).length}/12 parser=${parserJs.status}`);
  check('A painel tema da dashboard + importação automática c/ progresso + chat do financeiro embaixo',
    painelIndex.includes('?v=20261222d')
    && painelJs.includes('Tema da dashboard') && painelJs.includes('Tema do cardápio')
    && painelJs.includes('dashboardTheme') && painelJs.includes('dashboardAccent')
    && painelJs.includes('data-dashboard-theme') && painelJs.includes('applyDashboardTheme')
    && painelCss.includes('data-dashboard-theme="escuro"') && painelCss.includes('--on-accent')
    && painelJs.includes('ao anexar, começa sozinho') && painelJs.includes('Revisar antes de subir')
    && painelJs.includes('Lendo a foto') && painelJs.includes('Organizando categorias e preços')
    && painelJs.includes('Subindo para o cardápio') && painelJs.includes('Tempo estimado')
    && painelJs.includes('Cardápio digital pronto') && painelJs.includes('não subiu por falta de preço')
    && painelJs.includes('Completar em Produtos') && painelJs.includes('Ver cardápio')
    && painelCss.includes('.import-progress') && painelCss.includes('.finance-chat-card')
    && painelJs.includes('finance-chat-card')
    && painelJs.indexOf('finance-chat-card') > painelJs.indexOf('Despesas por categoria')
    && painelJs.indexOf('finance-chat-card') > painelJs.indexOf('Lançamentos de'),
    `cssEscuro=${painelCss.includes('data-dashboard-theme="escuro"')} chatDepoisDasInfos=${painelJs.indexOf('finance-chat-card') > painelJs.indexOf('Lançamentos de')}`);
  check('A cliente aplica tema/layout/logo e aviso de fechado, sem referências internas',
    clientJs.includes('STORE_THEMES') && clientJs.includes('acai-roxo') && clientJs.includes('productLayout')
    && clientJs.includes('logoUrl') && clienteIndex.includes('Loja fechada no momento') && clientJs.includes('A loja está fechada no momento.')
    && !/painel/i.test(clientJs) && !/admin/i.test(clientJs) && !/painel/i.test(clienteIndex) && !/admin/i.test(clienteIndex),
    'app.js do cliente com tema/layout/logo/fechado; index limpo');

  // --- Pix real (Asaas falso local, servidor C) ---
  check('C health', await waitHealth(C));
  const cfgC = await j(C, '/api/config');
  check('C config gateway ativo pede CPF', cfgC.data.payments.asaasConfigured === true && cfgC.data.payments.pixRequiresCpf === true, JSON.stringify(cfgC.data.payments));
  const menuC = await j(C, '/api/stores/teste-01/menu');
  const burgerC = menuC.data.categories.flatMap((c) => c.products).find((p) => p.name === 'Burger de Teste');
  const baseOrderC = {
    customerName: 'Cliente Pix Teste', customerWhatsapp: '(11) 97777-0000', fulfillment: 'retirada',
    paymentMethod: 'pix', items: [{ productId: burgerC.id, qty: 1 }],
  };
  const pixNoCpf = await j(C, '/api/stores/teste-01/orders', { method: 'POST', body: JSON.stringify(baseOrderC) });
  const pixBadCpf = await j(C, '/api/stores/teste-01/orders', { method: 'POST', body: JSON.stringify({ ...baseOrderC, customerCpfCnpj: '111.111.111-11' }) });
  check('C Pix sem CPF / CPF inválido recusado', pixNoCpf.status === 400 && pixNoCpf.data.code === 'cpf_required' && pixBadCpf.status === 400,
    `semCpf=${pixNoCpf.status}/${pixNoCpf.data.code} invalido=${pixBadCpf.status}`);
  const pixOrder = await j(C, '/api/stores/teste-01/orders', { method: 'POST', body: JSON.stringify({ ...baseOrderC, customerCpfCnpj: '111.444.777-35' }) });
  const po = pixOrder.data.order || {};
  check('C Pix cria customer+cobrança+QR', pixOrder.status === 201 && po.paymentStatus === 'aguardando_pagamento'
    && po.pixPayload === '00020126MOCKPIX-pay_mock_1-copia-e-cola' && !!po.pixQrImage
    && mockState.customers.length === 1 && mockState.customers[0].cpfCnpj === '11144477735' && mockState.customers[0].mobilePhone === '11977770000'
    && mockState.payments.length === 1 && mockState.payments[0].customer === 'cus_mock_1' && mockState.payments[0].billingType === 'PIX'
    && mockState.payments[0].externalReference === po.trackingCode && mockState.qrRequests.includes('pay_mock_1'),
    `status=${pixOrder.status} payload=${po.pixPayload} customers=${mockState.customers.length} payments=${mockState.payments.length} qr=${mockState.qrRequests.join(',')}`);
  const trackPix = await j(C, `/api/orders/track?code=${po.trackingCode}`);
  check('C acompanhamento expõe QR e status', trackPix.status === 200 && trackPix.data.order.pixPayload === po.pixPayload && !!trackPix.data.order.pixQrImage && trackPix.data.order.paymentStatus === 'aguardando_pagamento',
    `status=${trackPix.status} paymentStatus=${trackPix.data.order?.paymentStatus}`);
  const pixOrder2 = await j(C, '/api/stores/teste-01/orders', { method: 'POST', body: JSON.stringify({ ...baseOrderC, customerCpfCnpj: '11144477735' }) });
  check('C customer reutilizado no 2º pedido', pixOrder2.status === 201 && mockState.customers.length === 1 && mockState.payments.length === 2 && mockState.payments[1].customer === 'cus_mock_1',
    `customers=${mockState.customers.length} payments=${mockState.payments.length}`);
  const moneyOrder = await j(C, '/api/stores/teste-01/orders', { method: 'POST', body: JSON.stringify({ ...baseOrderC, paymentMethod: 'dinheiro' }) });
  check('C dinheiro não exige CPF', moneyOrder.status === 201 && moneyOrder.data.order.paymentStatus === 'pagar_na_entrega', `status=${moneyOrder.status} paymentStatus=${moneyOrder.data.order?.paymentStatus}`);
  const hookBody = (event, status, ref) => ({ event, payment: { id: 'pay_mock_1', status, externalReference: ref } });
  const hookWrong = await j(C, '/api/payments/asaas/webhook', { method: 'POST', headers: { 'asaas-access-token': 'token-errado' }, body: JSON.stringify(hookBody('PAYMENT_RECEIVED', 'RECEIVED', po.trackingCode)) });
  const trackAfterWrong = await j(C, `/api/orders/track?code=${po.trackingCode}`);
  check('C webhook com token errado recusado', hookWrong.status === 401 && trackAfterWrong.data.order.paymentStatus === 'aguardando_pagamento',
    `webhook=${hookWrong.status} paymentStatus=${trackAfterWrong.data.order?.paymentStatus}`);
  const hookPaid = await j(C, '/api/payments/asaas/webhook', { method: 'POST', headers: { 'asaas-access-token': 'segredo-webhook' }, body: JSON.stringify(hookBody('PAYMENT_RECEIVED', 'RECEIVED', po.trackingCode)) });
  const trackPaid = await j(C, `/api/orders/track?code=${po.trackingCode}`);
  check('C webhook marca pago', hookPaid.status === 200 && trackPaid.data.order.paymentStatus === 'pago', `webhook=${hookPaid.status} paymentStatus=${trackPaid.data.order?.paymentStatus}`);
  await j(C, '/api/payments/asaas/webhook', { method: 'POST', headers: { 'asaas-access-token': 'segredo-webhook' }, body: JSON.stringify(hookBody('PAYMENT_OVERDUE', 'OVERDUE', po.trackingCode)) });
  const trackStillPaid = await j(C, `/api/orders/track?code=${po.trackingCode}`);
  const code2 = pixOrder2.data.order.trackingCode;
  await j(C, '/api/payments/asaas/webhook', { method: 'POST', headers: { 'asaas-access-token': 'segredo-webhook' }, body: JSON.stringify({ event: 'PAYMENT_OVERDUE', payment: { id: 'pay_mock_2', status: 'OVERDUE', externalReference: code2 } }) });
  const trackOverdue = await j(C, `/api/orders/track?code=${code2}`);
  const pixOrder3 = await j(C, '/api/stores/teste-01/orders', { method: 'POST', body: JSON.stringify({ ...baseOrderC, customerCpfCnpj: '11144477735' }) });
  const code3 = pixOrder3.data.order.trackingCode;
  await j(C, '/api/payments/asaas/webhook', { method: 'POST', headers: { 'asaas-access-token': 'segredo-webhook' }, body: JSON.stringify({ event: 'PAYMENT_DELETED', payment: { id: 'pay_mock_3', status: 'DELETED', externalReference: code3 } }) });
  const trackDeleted = await j(C, `/api/orders/track?code=${code3}`);
  check('C webhook vencido/cancelado (sem despagar)', trackStillPaid.data.order.paymentStatus === 'pago' && trackOverdue.data.order.paymentStatus === 'vencido' && trackDeleted.data.order.paymentStatus === 'pagamento_cancelado',
    `pago=${trackStillPaid.data.order?.paymentStatus} vencido=${trackOverdue.data.order?.paymentStatus} cancelado=${trackDeleted.data.order?.paymentStatus}`);
  const clientJsC = await (await fetch(`http://127.0.0.1:${C}/app.js`)).text();
  const indexC = await (await fetch(`http://127.0.0.1:${C}/loja/teste-01`)).text();
  check('C tela do cliente tem QR, copia-e-cola e CPF', clientJsC.includes('pixPayload') && clientJsC.includes('Copiar código Pix') && clientJsC.includes('Aguardando pagamento') && indexC.includes('customerCpfCnpj') && !/painel/i.test(clientJsC),
    'app.js com pixPayload/copiar/aguardando; index com campo CPF');

  // --- WhatsApp Business (Meta falsa local, servidor D) ---
  check('D health', await waitHealth(D));
  const menuD = await j(D, '/api/stores/teste-01/menu');
  const burgerD = menuD.data.categories.flatMap((c) => c.products).find((p) => p.name === 'Burger de Teste');
  const orderD = await j(D, '/api/stores/teste-01/orders', {
    method: 'POST',
    body: JSON.stringify({ customerName: 'Cliente WhatsApp', customerWhatsapp: '(11) 97777-0000', fulfillment: 'entrega', address: 'Rua Whats, 50', paymentMethod: 'dinheiro', items: [{ productId: burgerD.id, qty: 1 }] }),
  });
  const od = orderD.data.order || {};
  const toStoreMsgs = metaState.sent.filter((m) => m.to === '5511999990000');
  const buttonsMsg = toStoreMsgs.find((m) => m.type === 'interactive');
  const formMsg = toStoreMsgs.find((m) => m.type === 'text');
  check('D pedido cai no WhatsApp da loja com botões de status',
    orderD.status === 201 && orderD.data.whatsapp.storeChannel === 'whatsapp_api' && orderD.data.whatsapp.storeButtonsSent === true
    && !!formMsg && formMsg.text.body.includes('Novo pedido') && formMsg.text.body.includes('Cliente WhatsApp')
    && !!buttonsMsg && buttonsMsg.interactive.action.buttons.map((b) => b.reply.title).join('|') === 'Confirmar recebido|Em preparação|Saiu para entrega'
    && buttonsMsg.interactive.action.buttons[0].reply.id === `order:${od.id}:confirmado`,
    `status=${orderD.status} canal=${orderD.data.whatsapp?.storeChannel} botoes=${buttonsMsg?.interactive?.action?.buttons?.length}`);
  const custTemplate = metaState.sent.find((m) => m.to === '5511977770000' && m.type === 'template');
  check('D cliente avisado pelo modelo pedido_recebido',
    !!custTemplate && custTemplate.template.name === 'pedido_recebido'
    && custTemplate.template.components[0].parameters.map((p) => p.text).join('|') === `Cliente WhatsApp|#${od.id}|teste.01`,
    `template=${custTemplate?.template?.name}`);
  const verifyOk = await fetch(`http://127.0.0.1:${D}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=verify-teste&hub.challenge=abc123`);
  const verifyBad = await fetch(`http://127.0.0.1:${D}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=abc123`);
  check('D verificação do webhook da Meta', verifyOk.status === 200 && (await verifyOk.text()) === 'abc123' && verifyBad.status === 403,
    `ok=${verifyOk.status} errado=${verifyBad.status}`);
  const buttonPayload = (from, status) => ({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: { messages: [{ from, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: `order:${od.id}:${status}`, title: 'x' } } }] } }] }],
  });
  const hookPrep = await j(D, '/api/whatsapp/webhook', { method: 'POST', body: JSON.stringify(buttonPayload('5511999990000', 'preparando')) });
  const trackPrep = await j(D, `/api/orders/track?code=${od.trackingCode}`);
  const prepTemplate = metaState.sent.filter((m) => m.to === '5511977770000' && m.type === 'template').at(-1);
  check('D botão da loja avança status e avisa cliente (modelo preparo)',
    hookPrep.status === 200 && hookPrep.data.applied.length === 1 && trackPrep.data.order.status === 'preparando'
    && prepTemplate?.template?.name === 'pedido_em_preparo',
    `hook=${hookPrep.status} aplicados=${hookPrep.data.applied?.length} status=${trackPrep.data.order?.status} template=${prepTemplate?.template?.name}`);
  const hookWrongFrom = await j(D, '/api/whatsapp/webhook', { method: 'POST', body: JSON.stringify(buttonPayload('5511900000000', 'saiu_para_entrega')) });
  const trackStillPrep = await j(D, `/api/orders/track?code=${od.trackingCode}`);
  check('D botão de número estranho ignorado', hookWrongFrom.data.applied.length === 0 && trackStillPrep.data.order.status === 'preparando',
    `aplicados=${hookWrongFrom.data.applied?.length} status=${trackStillPrep.data.order?.status}`);
  const loginD = await j(D, '/api/auth/login', { method: 'POST', body: JSON.stringify({ slug: 'teste-01', password: 'teste00' }) });
  const authD = { Authorization: `Bearer ${loginD.data.token}` };
  const testeDId = loginD.data.store.id;
  await j(D, `/api/owner/${testeDId}/orders/${od.id}/status`, { method: 'PATCH', headers: authD, body: JSON.stringify({ status: 'saiu_para_entrega' }) });
  await j(D, `/api/owner/${testeDId}/orders/${od.id}/status`, { method: 'PATCH', headers: authD, body: JSON.stringify({ status: 'entregue' }) });
  const saiuTemplate = metaState.sent.filter((m) => m.type === 'template').find((m) => m.template.name === 'pedido_saiu_entrega');
  const entregueTemplate = metaState.sent.filter((m) => m.type === 'template').find((m) => m.template.name === 'pedido_entregue');
  const rateMsg = metaState.sent.find((m) => m.type === 'text' && m.text.body.includes(`/loja/teste-01/avaliar/${od.trackingCode}`));
  check('D saiu/entregue pelos modelos + pedido de avaliação',
    !!saiuTemplate && !!entregueTemplate && !!rateMsg && rateMsg.text.body.includes('Avalie a loja'),
    `saiu=${!!saiuTemplate} entregue=${!!entregueTemplate} avaliacao=${!!rateMsg}`);
  const reviewD = await j(D, `/api/stores/teste-01/reviews/${od.trackingCode}`, { method: 'POST', body: JSON.stringify({ stars: 4, comment: 'Muito bom' }) });
  const menuD2 = await j(D, '/api/stores/teste-01/menu');
  check('D avaliação pelo link do WhatsApp reflete no cardápio',
    reviewD.status === 201 && menuD2.data.store.rating.average === 4 && menuD2.data.store.rating.count === 1,
    `review=${reviewD.status} media=${menuD2.data.store.rating.average}/${menuD2.data.store.rating.count}`);

  // --- modo subdomínios (depois do domínio) ---
  const cHome = await hostGet(B, 'cardapio.example.com', '/');
  const cPainel = await hostGet(B, 'cardapio.example.com', '/painel');
  const cAdmin = await hostGet(B, 'cardapio.example.com', '/admin');
  const cPortal = await hostGet(B, 'cardapio.example.com', '/portal');
  const cPortalJs = await hostGet(B, 'cardapio.example.com', '/portal/app.js');
  check('B cardapio.* só cliente (sem portal)', cHome.status === 200 && cHome.body.includes('Cardápio Digital') && !cHome.body.includes('Criar conta')
    && cPainel.status === 404 && cAdmin.status === 404 && cPortal.status === 404 && cPortalJs.status === 404,
    `home=${cHome.status} /painel=${cPainel.status} /admin=${cAdmin.status} /portal=${cPortal.status}`);
  const aHome = await hostGet(B, 'admin.example.com', '/');
  const pAdmin = await hostGet(B, 'painel.example.com', '/admin');
  check('B admin.* só super-admin + noindex', aHome.status === 200 && aHome.body.includes('Administração da plataforma') && (aHome.headers['x-robots-tag'] || '').includes('noindex') && pAdmin.status === 404,
    `admin=${aHome.status} painel/admin=${pAdmin.status}`);
  const pHome = await hostGet(B, 'painel.example.com', '/');
  const pRobots = await hostGet(B, 'painel.example.com', '/robots.txt');
  check('B painel.* só dono + noindex', pHome.status === 200 && pHome.body.includes('Painel do dono') && (pHome.headers['x-robots-tag'] || '').includes('noindex') && pRobots.body.includes('Disallow: /'),
    `home=${pHome.status} robots=${pHome.headers['x-robots-tag']}`);
  const apiHome = await hostGet(B, 'api.example.com', '/');
  check('B api.* só API', apiHome.status === 200 && apiHome.body.includes('cardapio-digital api'), `status=${apiHome.status}`);
} finally {
  serverA.kill(); serverB.kill(); serverC.kill(); serverD.kill(); mockAsaas.close(); mockMeta.close();
}

console.log(`\nResultado: ${passed} passaram, ${failed} falharam.`);
fs.writeFileSync(new URL('./RESULTADOS.md', import.meta.url), `# Resultados dos testes (tests/smoke.mjs)\n\nExecutados em ${new Date().toISOString()}\n\n\`\`\`\n${results.join('\n')}\nResultado: ${passed} passaram, ${failed} falharam.\n\`\`\`\n`);
process.exit(failed ? 1 : 0);
