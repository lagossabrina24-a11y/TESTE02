/**
 * Suíte de fumaça local: sobe o Worker com `wrangler dev --local` (D1 local
 * via Miniflare), um Asaas falso e uma Meta falsa, e exercita os fluxos
 * principais. Rode com: npm test
 *
 * Os tokens abaixo são só de teste local (.dev.vars, fora do Git).
 */
import { spawn, execSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'http://127.0.0.1:8799';
const SETUP_TOKEN = 'test-setup-token';
const ADMIN_TOKEN = 'test-admin-token';
const WA_SECRET = 'test-app-secret';
const VALID_CPF = '52998224725'; // CPF de teste com dígitos verificadores válidos
const TINY_JPEG = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==';

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

async function req(method, pathName, { body, headers = {}, cookie } = {}) {
  const res = await fetch(`${BASE}${pathName}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, data, text, headers: res.headers };
}
function cookieOf(res, name) {
  const raw = res.headers.get('set-cookie') || '';
  const m = new RegExp(`${name}=([^;]+)`).exec(raw);
  return m ? `${name}=${m[1]}` : '';
}

/* ---------- serviços falsos ---------- */
const metaCalls = [];
const fakeMeta = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    metaCalls.push({ url: req.url, body: JSON.parse(body || '{}') });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ messages: [{ id: 'wamid.test' }] }));
  });
});
const fakeAsaas = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url === '/customers') return res.end(JSON.stringify({ id: 'cus_test' }));
    if (req.url === '/payments') return res.end(JSON.stringify({ id: 'pay_test' }));
    if (/\/payments\/.+\/pixQrCode/.test(req.url)) {
      return res.end(JSON.stringify({ payload: 'pix-copia-e-cola-teste', encodedImage: 'iVBORw0KGgo=', expirationDate: '2026-12-10T00:00:00Z' }));
    }
    res.end(JSON.stringify({}));
  });
});

/* ---------- sobe o Worker ---------- */
writeFileSync(path.join(root, '.dev.vars'), [
  `SETUP_TOKEN=${SETUP_TOKEN}`,
  `PLATFORM_ADMIN_TOKEN=${ADMIN_TOKEN}`,
  'ASAAS_API_KEY=test-asaas-key',
  'ASAAS_BASE_URL=http://127.0.0.1:8899',
  'ASAAS_WEBHOOK_TOKEN=test-asaas-webhook',
  'WHATSAPP_API_TOKEN=test-wa-token',
  'WHATSAPP_PHONE_NUMBER_ID=123456789',
  'WHATSAPP_API_BASE_URL=http://127.0.0.1:8898',
  'WHATSAPP_WEBHOOK_VERIFY_TOKEN=test-verify-token',
  `WHATSAPP_APP_SECRET=${WA_SECRET}`,
  '',
].join('\n'));
rmSync(path.join(root, '.wrangler', 'state'), { recursive: true, force: true });
execSync('npx wrangler d1 migrations apply cardapio-digital --local', { cwd: root, stdio: 'pipe' });

await new Promise((r) => fakeAsaas.listen(8899, r));
await new Promise((r) => fakeMeta.listen(8898, r));

let worker = null;
async function startWorker() {
  worker = spawn('npx', ['wrangler', 'dev', '--local', '--port', '8799'], { cwd: root, stdio: 'pipe', detached: true });
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch { /* ainda subindo */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('Worker não subiu em 60s');
}
async function stopWorker() {
  if (!worker) return;
  try { process.kill(-worker.pid, 'SIGTERM'); } catch { worker.kill('SIGTERM'); }
  worker = null;
  for (let i = 0; i < 40; i++) {
    try { await fetch(`${BASE}/api/health`); } catch { return; }
    await new Promise((r) => setTimeout(r, 300));
  }
}

try {
  await startWorker();

  /* saúde e configuração */
  let r = await req('GET', '/api/health');
  check('health', r.status === 200 && r.data.ok === true);
  r = await req('GET', '/api/config');
  check('config com Asaas ativo pede CPF', r.data.payments.asaasConfigured === true && r.data.payments.pixRequiresCpf === true);

  /* lojas e cardápio */
  r = await req('GET', '/api/stores');
  check('lista de lojas com Brasa e teste.01', r.data.stores.length === 2 && r.data.stores.some((s) => s.slug === 'brasa-burger'));
  r = await req('GET', '/api/stores/teste-01/menu');
  const burger = r.data.categories.flatMap((c) => c.products).find((p) => p.name === 'Burger de Teste');
  check('cardápio teste.01 com Burger de Teste R$ 19,90', !!burger && burger.priceCents === 1990);
  const ovo = burger.addons.find((a) => a.name === 'Ovo frito');
  const bacon = burger.addons.find((a) => a.name === 'Bacon crocante');
  const refri = r.data.categories.flatMap((c) => c.products).find((p) => p.name.includes('Refrigerante'));

  /* pedido: CPF exigido, preço recalculado, Pix e WhatsApp */
  const orderBody = {
    customerName: 'Cliente Teste', customerWhatsapp: '(11) 98888-0000', fulfillment: 'entrega',
    address: 'Rua de Teste, 100', paymentMethod: 'pix',
    items: [
      { productId: burger.id, qty: 1, priceCents: 1, addons: [{ addonId: ovo.id, qty: 3 }, { addonId: bacon.id, qty: 1 }] },
      { productId: refri.id, qty: 1, priceCents: 1, addons: [] },
    ],
  };
  r = await req('POST', '/api/stores/teste-01/orders', { body: orderBody });
  check('Pix sem CPF é recusado', r.status === 400 && r.data.code === 'cpf_required', JSON.stringify(r.data));
  r = await req('POST', '/api/stores/teste-01/orders', { body: { ...orderBody, customerCpfCnpj: VALID_CPF } });
  const order = r.data.order;
  check('pedido criado com total recalculado R$ 46,90', r.status === 201 && order.totalCents === 4690, JSON.stringify(r.data));
  check('Pix com QR/copia-e-cola na resposta', order.pixPayload === 'pix-copia-e-cola-teste' && !!order.pixQrImage);
  check('pedido enviado ao WhatsApp da loja com botões', r.data.whatsapp.storeChannel === 'whatsapp_api' && r.data.whatsapp.storeButtonsSent === true);
  const formCall = metaCalls.find((c) => c.body.type === 'text' && String(c.body.text?.body || '').includes('Novo pedido'));
  const buttonsCall = metaCalls.find((c) => c.body.type === 'interactive');
  const formText = String(formCall?.body.text?.body || '').replace(/\s+/g, ' ');
  check('Meta falsa recebeu formulário completo', !!formCall && formText.includes('3x Ovo frito') && formText.includes('R$ 46,90'), formText.slice(0, 200));
  check('Meta falsa recebeu os 3 botões de status', !!buttonsCall && buttonsCall.body.interactive.action.buttons.length === 3);
  const code = order.trackingCode;

  /* acompanhamento */
  r = await req('GET', '/api/orders/track');
  check('acompanhamento sem código é recusado', r.status === 400);
  r = await req('GET', '/api/orders/track?code=XXXX-XXXX');
  check('acompanhamento com código errado é 404', r.status === 404);
  r = await req('GET', `/api/orders/track?code=${code}`);
  check('acompanhamento com código mostra o pedido', r.status === 200 && r.data.order.id === order.id && r.data.order.paymentStatus === 'aguardando_pagamento');

  /* webhook Asaas */
  r = await req('POST', '/api/payments/asaas/webhook', { body: { event: 'PAYMENT_RECEIVED', payment: { id: 'pay_test', externalReference: code } } });
  check('webhook Asaas sem token é recusado', r.status === 401);
  r = await req('POST', '/api/payments/asaas/webhook', {
    body: { event: 'PAYMENT_RECEIVED', payment: { id: 'pay_test', externalReference: code } },
    headers: { 'asaas-access-token': 'test-asaas-webhook' },
  });
  check('webhook Asaas marca pago', r.status === 200);
  r = await req('GET', `/api/orders/track?code=${code}`);
  check('acompanhamento mostra pagamento confirmado', r.data.order.paymentStatus === 'pago');

  /* webhook WhatsApp */
  r = await req('GET', '/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=test-verify-token&hub.challenge=abc123');
  check('verificação do webhook da Meta', r.status === 200 && r.text === 'abc123');
  r = await req('GET', '/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=abc123');
  check('verificação com token errado é recusada', r.status === 403);
  const waPayload = (from) => ({
    entry: [{ changes: [{ value: { messages: [{ from, interactive: { button_reply: { id: `order:${order.id}:preparando` } } }] } }] }],
  });
  async function waPost(payload, secret = WA_SECRET) {
    const raw = JSON.stringify(payload);
    const sig = createHmac('sha256', secret).update(raw).digest('hex');
    const res = await fetch(`${BASE}/api/whatsapp/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${sig}` },
      body: raw,
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  }
  r = await waPost(waPayload('5511977770000'), 'segredo-errado');
  check('webhook WhatsApp com assinatura inválida é recusado', r.status === 401);
  r = await waPost(waPayload('5511977770000'));
  check('botão de número estranho é ignorado', r.status === 200 && r.data.applied.length === 0);
  const metaBefore = metaCalls.length;
  r = await waPost(waPayload('5511999990000')); // número da loja teste.01
  check('botão da loja avança o status', r.status === 200 && r.data.applied.length === 1 && r.data.applied[0].status === 'preparando');
  const tplCall = metaCalls.slice(metaBefore).find((c) => c.body.type === 'template');
  check('cliente avisado pelo modelo pedido_em_preparo', !!tplCall && tplCall.body.template.name === 'pedido_em_preparo');

  /* avaliação antes da entrega */
  r = await req('GET', `/api/stores/teste-01/reviews/${code}`);
  check('avaliação fechada antes da entrega', r.data.canReview === false);
  r = await req('POST', `/api/stores/teste-01/reviews/${code}`, { body: { stars: 5 } });
  check('avaliar antes da entrega é recusado', r.status === 409);

  /* dono: primeiro acesso, login, isolamento, status, financeiro */
  r = await req('POST', '/api/auth/first-access', { body: { slug: 'teste-01', password: 'teste123' } });
  check('primeiro acesso sem SETUP_TOKEN é recusado', r.status === 403 && r.data.code === 'setup_token_required');
  r = await req('POST', '/api/auth/first-access', { body: { slug: 'teste-01', password: 'teste123' }, headers: { 'X-Setup-Token': SETUP_TOKEN } });
  check('primeiro acesso com SETUP_TOKEN define a senha', r.status === 200);
  const ownerCookie = cookieOf(r, 'session');
  r = await req('POST', '/api/auth/login', { body: { slug: 'teste-01', password: 'errada123' } });
  check('senha errada é recusada', r.status === 401 && r.data.code === 'bad_password');
  r = await req('POST', '/api/auth/login', { body: { slug: 'teste-01', password: 'teste123' } });
  check('login correto abre o painel', r.status === 200);
  const testeId = r.data.store.id;
  r = await req('GET', '/api/owner/1/orders', { cookie: ownerCookie });
  check('isolamento: dono não acessa outra loja', r.status === 403 && r.data.code === 'forbidden_tenant');
  r = await req('GET', `/api/owner/${testeId}/orders`, { cookie: ownerCookie });
  check('pedido aparece no painel do dono', r.data.orders.some((o) => o.id === order.id));
  r = await req('PATCH', `/api/owner/${testeId}/orders/${order.id}/status`, { cookie: ownerCookie, body: { status: 'entregue' } });
  check('transição inválida preparando→entregue é recusada', r.status === 409 && r.data.code === 'invalid_transition');
  r = await req('PATCH', `/api/owner/${testeId}/orders/${order.id}/status`, { cookie: ownerCookie, body: { status: 'saiu_para_entrega' } });
  check('status avança para saiu para entrega', r.status === 200 && r.data.order.status === 'saiu_para_entrega');
  r = await req('PATCH', `/api/owner/${testeId}/orders/${order.id}/status`, { cookie: ownerCookie, body: { status: 'entregue' } });
  check('status avança para entregue', r.status === 200 && r.data.order.status === 'entregue');
  r = await req('GET', `/api/owner/${testeId}/finance`, { cookie: ownerCookie });
  check('financeiro do dia inclui o pedido', r.data.todayCents >= 4690, JSON.stringify(r.data));

  /* avaliação depois da entrega */
  r = await req('POST', `/api/stores/teste-01/reviews/${code}`, { body: { stars: 4, comment: 'Muito bom' } });
  check('avaliação após a entrega é aceita', r.status === 201 && r.data.rating.average === 4);
  r = await req('POST', `/api/stores/teste-01/reviews/${code}`, { body: { stars: 5 } });
  check('segunda avaliação é recusada', r.status === 409);
  r = await req('GET', '/api/stores/teste-01/menu');
  check('nota média aparece no cardápio', r.data.store.rating.average === 4 && r.data.store.rating.count === 1);

  /* pedido em dinheiro (sem CPF) */
  r = await req('POST', '/api/stores/teste-01/orders', {
    body: { customerName: 'Cliente Dinheiro', customerWhatsapp: '(11) 97777-0000', fulfillment: 'retirada', paymentMethod: 'dinheiro', items: [{ productId: refri.id, qty: 1, addons: [] }] },
  });
  check('pedido em dinheiro sem CPF é aceito', r.status === 201 && r.data.order.paymentStatus === 'pagar_na_entrega' && r.data.order.totalCents === 600);

  /* upload de foto + isolamento de foto */
  r = await req('POST', `/api/owner/${testeId}/uploads`, { cookie: ownerCookie, body: { dataUrl: `data:image/jpeg;base64,${TINY_JPEG}` } });
  check('upload de foto do dono é aceito', r.status === 201 && r.data.image.startsWith('upload:'), JSON.stringify(r.data));
  const uploadId = r.data.id;
  const upRes = await fetch(`${BASE}/api/uploads/${uploadId}`);
  check('foto enviada é servida publicamente', upRes.status === 200 && (upRes.headers.get('content-type') || '').includes('image/jpeg'));
  r = await req('POST', '/api/auth/first-access', { body: { slug: 'brasa-burger', password: 'brasa123' }, headers: { 'X-Setup-Token': SETUP_TOKEN } });
  const brasaCookie = cookieOf(r, 'session');
  const brasaId = r.data.store.id;
  r = await req('GET', `/api/owner/${brasaId}/categories`, { cookie: brasaCookie });
  const brasaCat = r.data.categories[0].id;
  r = await req('POST', `/api/owner/${brasaId}/products`, { cookie: brasaCookie, body: { categoryId: brasaCat, name: 'Produto com foto alheia', priceCents: 1000, image: `upload:${uploadId}` } });
  check('produto com foto de outra loja é recusado', r.status === 400 && r.data.code === 'photo_invalid');

  /* lockout (Brasa, loja separada dos outros testes de login) */
  for (let i = 0; i < 5; i++) await req('POST', '/api/auth/login', { body: { slug: 'brasa-burger', password: 'errada' } });
  r = await req('POST', '/api/auth/login', { body: { slug: 'brasa-burger', password: 'brasa123' } });
  check('bloqueio após 5 senhas erradas', r.status === 429 && r.data.code === 'locked');

  /* cadastro público de loja */
  r = await req('POST', '/api/stores/register', {
    body: { name: 'Pizza da Esquina', slug: 'pizza-da-esquina', kind: 'pizzaria', whatsapp: '(11) 96666-0000', password: 'pizza123' },
  });
  check('cadastro de loja nova (pizzaria)', r.status === 201 && r.data.categories.includes('Pizzas'), JSON.stringify(r.data));
  const pizzaId = r.data.store.id;
  const pizzaCookie = cookieOf(r, 'session');
  r = await req('POST', '/api/stores/register', {
    body: { name: 'Outra Pizza', slug: 'pizza-da-esquina', kind: 'pizzaria', whatsapp: '(11) 96666-0000', password: 'pizza123' },
  });
  check('endereço de loja repetido é recusado', r.status === 409 && r.data.code === 'slug_taken');
  r = await req('POST', '/api/stores/register', {
    body: { name: 'Loja Admin', slug: 'admin', kind: 'outro', whatsapp: '(11) 96666-0000', password: 'pizza123' },
  });
  check('endereço reservado é recusado', r.status === 400 && r.data.code === 'slug_invalid');
  r = await req('GET', `/api/owner/${testeId}/orders`, { cookie: pizzaCookie });
  check('dono novo isolado das outras lojas', r.status === 403);

  /* super-admin */
  r = await req('GET', '/api/admin/stores');
  check('admin sem token é recusado', r.status === 401);
  r = await req('POST', '/api/admin/login', { body: { token: 'token-errado' } });
  check('admin com token errado é recusado', r.status === 401);
  r = await req('POST', '/api/admin/login', { body: { token: ADMIN_TOKEN } });
  check('admin entra com o token da plataforma', r.status === 200);
  const adminCookie = cookieOf(r, 'admin_session');
  r = await req('GET', '/api/admin/overview', { cookie: adminCookie });
  check('visão geral do admin', r.data.storesTotal === 3 && r.data.reviewsTotal === 1, JSON.stringify(r.data));
  r = await req('PATCH', `/api/admin/stores/${pizzaId}/suspend`, { cookie: adminCookie, body: { suspended: true, reason: 'teste' } });
  check('admin suspende a loja', r.status === 200 && r.data.store.suspended === true);
  r = await req('GET', '/api/stores/pizza-da-esquina/menu');
  check('loja suspensa some do cardápio público', r.status === 403 && r.data.code === 'store_suspended');
  r = await req('POST', '/api/auth/login', { body: { slug: 'pizza-da-esquina', password: 'pizza123' } });
  check('dono de loja suspensa não entra', r.status === 403);
  r = await req('PATCH', `/api/admin/stores/${pizzaId}/suspend`, { cookie: adminCookie, body: { suspended: false } });
  check('admin reativa a loja', r.status === 200 && r.data.store.suspended === false);
  r = await req('POST', `/api/admin/stores/${pizzaId}/reset-password`, { cookie: adminCookie, body: { newPassword: 'nova-senha-1' } });
  check('admin redefine a senha do dono', r.status === 200);
  r = await req('POST', '/api/auth/login', { body: { slug: 'pizza-da-esquina', password: 'nova-senha-1' } });
  check('dono entra com a senha redefinida', r.status === 200);

  /* separação das superfícies */
  r = await req('GET', '/cliente/app.js');
  check('app do cliente sem referência a painel/admin', r.status === 200 && !/painel|\/admin/i.test(r.text));
  r = await req('GET', '/loja/brasa-burger');
  check('página do cliente sem entrada para o painel', r.status === 200 && r.text.includes('Cardápio Digital') && !/Painel do dono/i.test(r.text));
  r = await req('GET', '/painel/');
  check('painel com noindex', r.status === 200 && /noindex/i.test(r.text));
  r = await req('GET', '/admin/');
  check('admin com noindex', r.status === 200 && /noindex/i.test(r.text));
  r = await req('GET', '/painel');
  check('/painel redireciona para /painel/', r.status === 302);
  r = await req('GET', '/cliente/assets/smash.jpg');
  check('foto do cardápio servida como arquivo estático', r.status === 200);
  r = await req('GET', '/loja/teste-01/avaliar/TEST-0010');
  check('página de avaliação abre pelo link do cliente', r.status === 200 && r.text.includes('Cardápio Digital'));

  /* bootstrap completo: banco zerado (sem migrations) cria tabelas + lojas */
  await stopWorker();
  rmSync(path.join(root, '.wrangler', 'state'), { recursive: true, force: true });
  await startWorker();
  r = await req('GET', '/api/stores');
  check('primeira abertura cria tabelas e lojas de exemplo sozinha', r.data.stores.length === 2, JSON.stringify(r.data));
  r = await req('GET', '/api/stores/brasa-burger/menu');
  check('cardápio funciona após o bootstrap', r.status === 200 && r.data.store.slug === 'brasa-burger');
} finally {
  await stopWorker();
  fakeAsaas.close();
  fakeMeta.close();
}

console.log(`\nResultado: ${passed} passaram, ${failed} falharam.`);
process.exit(failed ? 1 : 0);
