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
import { writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'http://127.0.0.1:8799';
const SETUP_TOKEN = 'test-setup-token';
const ADMIN_TOKEN = 'test-admin-token';
const WA_SECRET = 'test-app-secret';
const VALID_CPF = '52998224725'; // CPF de teste com dígitos verificadores válidos
const TINY_JPEG = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==';

import { parseFinanceQuestion } from '../src/finance-ai.js';
import { parseVisionMenu, MENU_VISION_PROMPT, VISION_MODEL, visionRequests, visionText } from '../src/menu-vision.js';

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
  /* IA financeira: interpretação de mês nomeado (unidade, sem servidor) */
  const parsedCompare = parseFinanceQuestion('Quanto gastei a mais do que em novembro?', '2026-12');
  const parsedNamed = parseFinanceQuestion('Me dá um resumo de outubro', '2026-12');
  const parsedMaior = parseFinanceQuestion('Qual foi meu maior gasto neste mês?', '2026-12');
  check('IA: mês nomeado no comparativo e no resumo',
    parsedCompare.intent === 'comparativo_despesas' && parsedCompare.compareMonth === '2026-11'
    && parsedNamed.intent === 'resumo_mes' && parsedNamed.month === '2026-10'
    && parsedMaior.intent === 'maior_gasto' && parsedMaior.month === '2026-12',
    JSON.stringify({ parsedCompare, parsedNamed, parsedMaior }));

  /* leitura avançada (visão): normalização da resposta do modelo, com
     cercas de markdown e a regra de tamanhos já convertida pelo prompt
     (menor tamanho + adicionais com a diferença) */
  check('leitura avançada: imagem dentro da mensagem e resposta lida nos 3 formatos',
    visionRequests('data:image/png;base64,AA')[0].input.messages[0].content[1].image_url.url === 'data:image/png;base64,AA'
    && visionText({ response: 'a' }) === 'a' && visionText({ result: { response: 'b' } }) === 'b'
    && visionText({ choices: [{ message: { content: 'c' } }] }) === 'c');
  const visionParsed = parseVisionMenu([
    '```json',
    JSON.stringify({
      categories: [
        {
          name: 'Tradicionais',
          products: [
            {
              name: 'Mussarela', description: 'molho, mussarela e orégano', priceCents: 3500,
              addons: [
                { name: 'Tamanho Média', priceCents: 1000, maxQty: 1 },
                { name: 'Tamanho Grande', priceCents: 2000, maxQty: 1 },
                { name: 'Borda recheada', priceCents: 'R$ 8,00' },
              ],
            },
            { name: 'Calabresa', description: 'calabresa e cebola', priceCents: null, addons: [] },
            { name: '  ', priceCents: 1000 },
          ],
        },
        { name: 'Bebidas', products: [{ name: 'Refrigerante lata', priceCents: 600 }] },
        { name: 'Tradicionais', products: [{ name: 'Portuguesa', priceCents: 4200.4 }] },
      ],
    }),
    '```',
  ].join('\n'));
  const visionMussarela = visionParsed.categories[0]?.products.find((prod) => prod.name === 'Mussarela');
  const visionCalabresa = visionParsed.categories[0]?.products.find((prod) => prod.name === 'Calabresa');
  check('visão: parseVisionMenu normaliza JSON de pizzaria (tamanhos, sem preço, mescla categoria)',
    VISION_MODEL === '@cf/meta/llama-3.2-11b-vision-instruct'
    && visionParsed.categories.map((cat) => cat.name).join(',') === 'Tradicionais,Bebidas'
    && visionMussarela.priceCents === 3500
    && visionMussarela.addons.length === 3
    && visionMussarela.addons[0].name === 'Tamanho Média' && visionMussarela.addons[0].priceCents === 1000
    && visionMussarela.addons[1].priceCents === 2000 && visionMussarela.addons[1].maxQty === 1
    && visionMussarela.addons[2].priceCents === 800 && visionMussarela.addons[2].maxQty === 1
    && visionCalabresa.priceCents === null
    && visionParsed.categories[0].products.some((prod) => prod.name === 'Portuguesa' && prod.priceCents === 4200)
    && visionParsed.categories[0].products.length === 3,
    JSON.stringify(visionParsed));
  check('visão: resposta sem JSON vira vazio e prompt manda só JSON com regra de tamanhos/adicionais',
    parseVisionMenu('não consegui ler').categories.length === 0
    && parseVisionMenu('').categories.length === 0
    && MENU_VISION_PROMPT.includes('Responda SÓ com JSON')
    && MENU_VISION_PROMPT.includes('Tamanho Média')
    && MENU_VISION_PROMPT.includes('COLUNAS')
    && MENU_VISION_PROMPT.includes('priceCents = null'),
    MENU_VISION_PROMPT.slice(0, 80));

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
  check('pedido criado com total recalculado + taxa de serviço R$ 47,89', r.status === 201 && order.totalCents === 4789
    && order.subtotalCents === 4190 && order.deliveryFeeCents === 500 && order.serviceFeeCents === 99
    && order.source === 'cliente' && order.channel === 'cardapio', JSON.stringify(r.data));
  check('Pix com QR/copia-e-cola na resposta', order.pixPayload === 'pix-copia-e-cola-teste' && !!order.pixQrImage);
  check('pedido enviado ao WhatsApp da loja com botões', r.data.whatsapp.storeChannel === 'whatsapp_api' && r.data.whatsapp.storeButtonsSent === true);
  const formCall = metaCalls.find((c) => c.body.type === 'text' && String(c.body.text?.body || '').includes('Novo pedido'));
  const buttonsCall = metaCalls.find((c) => c.body.type === 'interactive');
  const formText = String(formCall?.body.text?.body || '').replace(/\s+/g, ' ');
  check('Meta falsa recebeu formulário completo com taxa de serviço', !!formCall && formText.includes('3x Ovo frito')
    && formText.includes('Taxa de serviço: R$ 0,99') && formText.includes('R$ 47,89'), formText.slice(0, 300));
  check('Meta falsa recebeu os 3 botões de status', !!buttonsCall && buttonsCall.body.interactive.action.buttons.length === 3);
  const code = order.trackingCode;

  /* acompanhamento */
  {
    const chave = 'teste-reenvio-0123456789'; const corpo = { ...orderBody, customerCpfCnpj: VALID_CPF, clientKey: chave };
    const a = await req('POST', '/api/stores/teste-01/orders', { body: corpo }); const b = await req('POST', '/api/stores/teste-01/orders', { body: corpo });
    check('reenviar o mesmo pedido não cria outro', a.status === 201 && b.status === 200 && a.data.order.id === b.data.order.id && b.data.repeated === true && !!b.data.whatsapp.storeWaLink);
    const dois = await Promise.all([1, 2].map(() => req('POST', '/api/stores/teste-01/orders', { body: { ...corpo, clientKey: `${chave}-junto` } })));
    check('dois envios juntos viram um pedido só', dois.every((x) => x.status < 300) && dois[0].data.order.id === dois[1].data.order.id, dois.map((x) => x.status).join());
    const c = await req('POST', '/api/stores/teste-01/orders', { body: { ...corpo, clientKey: `${chave}-outro` } });
    check('chave diferente cria pedido novo', c.status === 201 && c.data.order.id !== a.data.order.id);
  }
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

  /* dono: demonstração teste.01/teste00, primeiro acesso da Brasa, isolamento */
  r = await req('POST', '/api/auth/first-access', { body: { slug: 'brasa-burger', password: 'brasa123' } });
  check('primeiro acesso sem SETUP_TOKEN é recusado', r.status === 403 && r.data.code === 'setup_token_required');
  r = await req('POST', '/api/auth/login', { body: { slug: 'teste-01', password: 'teste00' } });
  check('login de demonstração teste.01/teste00 abre o painel', r.status === 200, JSON.stringify(r.data));
  const ownerCookie = cookieOf(r, 'session');
  r = await req('POST', '/api/auth/login', { body: { slug: 'teste-01', password: 'errada123' } });
  check('senha errada é recusada', r.status === 401 && r.data.code === 'bad_password');
  r = await req('POST', '/api/auth/login', { body: { slug: 'teste-01', password: 'teste00' } });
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
  check('financeiro do dia inclui o pedido com taxa', r.data.todayCents >= 4789, JSON.stringify(r.data));

  /* aba Início: resumo do dia com números reais e isolamento */
  r = await req('GET', `/api/owner/${testeId}/home-summary`, { cookie: ownerCookie });
  check('início: resumo do dia traz pedido e faturamento reais',
    r.status === 200 && r.data.ordersToday >= 1 && r.data.revenueTodayCents >= 4789
    && r.data.recentOrders.some((o) => o.id === order.id)
    && typeof r.data.tablesOccupied === 'number' && typeof r.data.lowStockCount === 'number'
    && typeof r.data.rating.average === 'number' && r.data.productsCount >= 1, JSON.stringify(r.data));
  r = await req('GET', `/api/owner/${testeId}/home-summary`);
  check('início: resumo exige login do dono', r.status === 401, JSON.stringify(r.data));

  /* financeiro mensal + IA determinística (dados [demo] da teste.01) */
  const moneyText = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s+/g, ' ');
  const norm = (t) => String(t || '').replace(/\s+/g, ' ');
  r = await req('GET', `/api/owner/${testeId}/finance`, { cookie: ownerCookie });
  const finSummary = r.data.summary;
  check('resumo mensal: despesas [demo] do mês e do anterior',
    finSummary.expensesCents === 680000 && r.data.previous.expensesCents === 635000
    && r.data.comparison.expensesDiffCents === 45000 && finSummary.serviceFeesCents >= 594
    && finSummary.expensesByCategory[0].category === 'Ingredientes/Mercado'
    && finSummary.expensesByCategory[0].totalCents === 240000
    && finSummary.revenueCents === finSummary.ordersRevenueCents + finSummary.tabsRevenueCents + finSummary.manualIncomeCents
    && finSummary.resultCents === finSummary.revenueCents - finSummary.expensesCents,
    JSON.stringify({ s: finSummary, prev: r.data.previous.expensesCents }));
  r = await req('POST', `/api/owner/${testeId}/finance/ask`, {
    cookie: ownerCookie, body: { question: 'Quanto gastei a mais neste mês do que no mês passado?' },
  });
  check('IA: comparativo de gastos confere com o seed [demo]',
    r.status === 200 && r.data.intent === 'comparativo_despesas' && r.data.data.diffCents === 45000
    && norm(r.data.answer).includes('R$ 450,00') && norm(r.data.answer).includes('Ingredientes/Mercado')
    && norm(r.data.answer).includes('R$ 2.100,00') && norm(r.data.answer).includes('R$ 2.400,00')
    && Array.isArray(r.data.suggestions) && r.data.suggestions.length > 0,
    JSON.stringify(r.data));
  r = await req('POST', `/api/owner/${testeId}/finance/ask`, {
    cookie: ownerCookie, body: { question: 'Qual foi meu maior gasto neste mês?' },
  });
  check('IA: maior categoria de gasto', r.data.intent === 'maior_gasto'
    && norm(r.data.answer).includes('Ingredientes/Mercado') && norm(r.data.answer).includes('R$ 2.400,00'),
    JSON.stringify(r.data));
  r = await req('POST', `/api/owner/${testeId}/finance/ask`, {
    cookie: ownerCookie, body: { question: 'Quanto arrecadei de taxas de serviço?' },
  });
  check('IA: taxas de serviço conferem com o resumo', r.data.intent === 'taxas_servico'
    && r.data.data.serviceFeesCents === finSummary.serviceFeesCents
    && norm(r.data.answer).includes(moneyText(finSummary.serviceFeesCents)),
    JSON.stringify(r.data));
  r = await req('POST', `/api/owner/${testeId}/inventory`, {
    cookie: ownerCookie, body: { name: 'Queijo teste', qty: 1, unit: 'un', minQty: 5, costCents: 250 },
  });
  const queijoInvId = r.data.id;
  r = await req('GET', `/api/owner/${testeId}/inventory`, { cookie: ownerCookie });
  const queijoInv = r.data.items.find((i) => i.id === queijoInvId);
  r = await req('POST', `/api/owner/${testeId}/finance/ask`, {
    cookie: ownerCookie, body: { question: 'O que está baixo no estoque?' },
  });
  check('IA: estoque baixo + custo unitário no estoque',
    r.data.intent === 'estoque_baixo' && r.data.answer.includes('Queijo teste')
    && queijoInv.costCents === 250 && queijoInv.low === true,
    JSON.stringify(r.data));
  r = await req('POST', `/api/owner/${testeId}/finance/ask`, {
    cookie: ownerCookie, body: { question: 'Qual a previsão do tempo amanhã?' },
  });
  check('IA: pergunta desconhecida lista o que sabe', r.data.intent === 'desconhecida' && r.data.suggestions.length > 0);
  r = await req('POST', `/api/owner/${testeId}/finance/ask`, { body: { question: 'resumo do mês' } });
  check('IA: exige dono autenticado', r.status === 401);

  /* lançamentos: CRUD + validação */
  r = await req('POST', `/api/owner/${testeId}/finance/entries`, {
    cookie: ownerCookie,
    body: { kind: 'despesa', category: 'Gás', description: 'Botijão de teste', amountCents: 12345, entryDate: `${finSummary.month}-01` },
  });
  const entryId = r.data.entry?.id;
  const entryCreated = r.status === 201 && r.data.entry.amountCents === 12345 && r.data.entry.source === 'manual';
  r = await req('PUT', `/api/owner/${testeId}/finance/entries/${entryId}`, {
    cookie: ownerCookie, body: { amountCents: 15000 },
  });
  const entryUpdated = r.status === 200 && r.data.entry.amountCents === 15000 && r.data.entry.category === 'Gás';
  r = await req('POST', `/api/owner/${testeId}/finance/entries`, {
    cookie: ownerCookie, body: { kind: 'despesa', category: 'Gás', amountCents: 0, entryDate: `${finSummary.month}-01` },
  });
  const entryInvalid = r.status === 400;
  r = await req('GET', `/api/owner/${testeId}/finance/entries?month=${finSummary.month}`, { cookie: ownerCookie });
  const entryListed = r.data.entries.some((e) => e.id === entryId && e.amountCents === 15000)
    && r.data.entries.filter((e) => e.description.startsWith('[demo]')).length === 5;
  r = await req('DELETE', `/api/owner/${testeId}/finance/entries/${entryId}`, { cookie: ownerCookie });
  check('lançamentos: criar, editar, validar, listar e excluir',
    entryCreated && entryUpdated && entryInvalid && entryListed && r.status === 200,
    `criou=${entryCreated} editou=${entryUpdated} invalido=${entryInvalid} listou=${entryListed}`);

  /* pedido manual com e sem taxa */
  r = await req('POST', `/api/owner/${testeId}/orders/manual`, {
    cookie: ownerCookie,
    body: {
      customerName: 'Cliente Telefone', customerWhatsapp: '(11) 96666-1111', fulfillment: 'entrega',
      address: 'Rua Manual, 10', paymentMethod: 'dinheiro', channel: 'telefone',
      items: [{ productId: burger.id, qty: 1, priceCents: 1, addons: [] }],
    },
  });
  check('pedido manual com taxa padrão e preço do servidor',
    r.status === 201 && r.data.order.source === 'manual' && r.data.order.channel === 'telefone'
    && r.data.order.serviceFeeCents === 99 && r.data.order.totalCents === 1990 + 500 + 99
    && r.data.order.paymentStatus === 'pagar_na_entrega' && !!r.data.order.trackingCode,
    JSON.stringify(r.data));
  r = await req('POST', `/api/owner/${testeId}/orders/manual`, {
    cookie: ownerCookie,
    body: {
      customerName: 'Cliente Balcão', customerWhatsapp: '', fulfillment: 'retirada',
      paymentMethod: 'pix', channel: 'balcao', includeServiceFee: false,
      items: [{ productId: refri.id, qty: 1, addons: [] }],
    },
  });
  check('pedido manual sem taxa quando o dono desmarca',
    r.status === 201 && r.data.order.serviceFeeCents === 0 && r.data.order.totalCents === 600
    && r.data.order.paymentStatus === 'aguardando_pagamento',
    JSON.stringify(r.data));

  /* lista de mercado: comprar gera despesa + estoque, sem duplicar */
  r = await req('POST', `/api/owner/${testeId}/shopping`, {
    cookie: ownerCookie, body: { name: 'Queijo teste', qty: 2, unit: 'un', estimatedPriceCents: 4000 },
  });
  const shopItemId = r.data.id;
  r = await req('POST', `/api/owner/${testeId}/shopping/${shopItemId}/buy`, {
    cookie: ownerCookie, body: { paidPriceCents: 5000, generateExpense: true, addToStock: true },
  });
  const buyOk = r.status === 200 && r.data.item.bought === true && r.data.item.paidPriceCents === 5000
    && !!r.data.item.boughtAt && !!r.data.expenseId
    && r.data.inventoryItem.qty === 3 && r.data.inventoryItem.costCents === 2500;
  r = await req('POST', `/api/owner/${testeId}/shopping/${shopItemId}/buy`, {
    cookie: ownerCookie, body: { paidPriceCents: 5000, generateExpense: true, addToStock: true },
  });
  const rebuyStatus = r.status;
  r = await req('GET', `/api/owner/${testeId}/finance/entries?month=${finSummary.month}`, { cookie: ownerCookie });
  const marketExpenses = r.data.entries.filter((e) => e.source === 'lista_mercado');
  r = await req('GET', `/api/owner/${testeId}/inventory`, { cookie: ownerCookie });
  const queijoAfter = r.data.items.find((i) => i.id === queijoInvId);
  check('comprar na lista gera despesa e entrada no estoque sem duplicar',
    buyOk && rebuyStatus === 409 && marketExpenses.length === 1
    && marketExpenses[0].amountCents === 5000 && marketExpenses[0].category === 'Ingredientes/Mercado'
    && queijoAfter.qty === 3 && queijoAfter.costCents === 2500,
    `buy=${buyOk} recompra=${rebuyStatus} despesas=${marketExpenses.length} estoque=${JSON.stringify(queijoAfter)}`);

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
  check('pedido em dinheiro sem CPF é aceito e retirada também tem taxa de R$ 0,99',
    r.status === 201 && r.data.order.paymentStatus === 'pagar_na_entrega' && r.data.order.totalCents === 699
    && r.data.order.serviceFeeCents === 99 && r.data.order.deliveryFeeCents === 0, JSON.stringify(r.data));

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
    body: { name: 'Loja Senha Curta', slug: 'loja-senha-curta', kind: 'outro', whatsapp: '(11) 96666-0000', password: 'curta12' },
  });
  check('cadastro com senha menor que 8 é recusado', r.status === 400 && r.data.code === 'password_too_short');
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
  r = await req('POST', `/api/owner/${testeId}/finance/entries`, {
    cookie: ownerCookie,
    body: { kind: 'despesa', category: 'Outros', description: 'Isolamento', amountCents: 100, entryDate: `${finSummary.month}-02` },
  });
  const isoEntryId = r.data.entry.id;
  r = await req('PUT', `/api/owner/${testeId}/finance/entries/${isoEntryId}`, { cookie: pizzaCookie, body: { amountCents: 999 } });
  const isoPut = r.status;
  r = await req('DELETE', `/api/owner/${pizzaId}/finance/entries/${isoEntryId}`, { cookie: pizzaCookie });
  const isoDelete = r.status;
  await req('DELETE', `/api/owner/${testeId}/finance/entries/${isoEntryId}`, { cookie: ownerCookie });
  check('lançamento isolado: outro dono não edita nem exclui', isoPut === 403 && isoDelete === 404,
    `put=${isoPut} delete=${isoDelete}`);

  /* salão: mesas e comandas */
  r = await req('GET', `/api/owner/${testeId}/finance`, { cookie: ownerCookie });
  const finBefore = r.data;
  r = await req('GET', `/api/owner/${testeId}/salon`);
  const salonNoAuth = r.status;
  r = await req('GET', `/api/owner/${testeId}/salon`, { cookie: pizzaCookie });
  const salonCross = r.status;
  r = await req('POST', `/api/owner/${testeId}/tables/setup`, { cookie: ownerCookie, body: { count: 8 } });
  const setupCreated = r.data.created;
  const mesa1 = r.data.tables.find((t) => t.name === 'Mesa 1');
  const mesa2 = r.data.tables.find((t) => t.name === 'Mesa 2');
  const mesa8 = r.data.tables.find((t) => t.name === 'Mesa 8');
  r = await req('POST', `/api/owner/${testeId}/tables/setup`, { cookie: ownerCookie, body: { count: 8 } });
  const setupAgain = r.data.created;
  r = await req('GET', `/api/owner/${pizzaId}/salon`, { cookie: pizzaCookie });
  const pizzaTables = r.data.tables.length;
  const pizzaTableId = r.data.tables[0].id;
  check('salão exige dono e setup cria mesas 1 a 8 (loja nova já nasce com mesas)',
    salonNoAuth === 401 && salonCross === 403 && setupCreated === 8 && setupAgain === 0 && pizzaTables === 8,
    `semAuth=${salonNoAuth} outraLoja=${salonCross} criadas=${setupCreated} deNovo=${setupAgain} mesasPizza=${pizzaTables}`);
  r = await req('POST', `/api/owner/${testeId}/tabs`, { cookie: ownerCookie, body: { tableId: mesa1.id, customerName: 'Cliente Mesa' } });
  const tab1Id = r.data.tab.id;
  const tabSemPedido = r.data.tab.hasOrdered === false && r.data.tab.itemsCount === 0 && r.data.tab.lastItemAt === null;
  r = await req('GET', `/api/owner/${testeId}/salon`, { cookie: ownerCookie });
  const mesaSemPedido = r.data.tables.find((t) => t.id === mesa1.id);
  check('mesa sem pedido: tempos do salão antes do primeiro item',
    tabSemPedido && mesaSemPedido.occupied === true && mesaSemPedido.hasOrdered === false
    && !!mesaSemPedido.openedAt && mesaSemPedido.lastOrderAt === null,
    JSON.stringify(mesaSemPedido));
  r = await req('POST', `/api/owner/${testeId}/tabs/${tab1Id}/items`, {
    cookie: ownerCookie,
    body: { productId: burger.id, qty: 1, priceCents: 1, totalCents: 1, note: 'ponto da casa', addons: [{ addonId: ovo.id, qty: 3, priceCents: 1 }, { addonId: bacon.id, qty: 1 }] },
  });
  const totalBurger = r.data.tab.totalCents;
  r = await req('POST', `/api/owner/${testeId}/tabs/${tab1Id}/items`, { cookie: ownerCookie, body: { productId: refri.id, qty: 2, priceCents: 1 } });
  const totalComRefri = r.data.tab.totalCents;
  const refriItemId = r.data.tab.items.find((i) => i.productId === refri.id).id;
  r = await req('DELETE', `/api/owner/${testeId}/tabs/${tab1Id}/items/${refriItemId}`, { cookie: ownerCookie });
  const tabAfterRemove = r.data.tab;
  r = await req('GET', `/api/owner/${testeId}/salon`, { cookie: ownerCookie });
  const mesaComPedido = r.data.tables.find((t) => t.id === mesa1.id);
  const tabComPedido = r.data.openTabs.find((t) => t.id === tab1Id);
  check('mesa com pedido: último pedido e itens da comanda',
    mesaComPedido.hasOrdered === true && !!mesaComPedido.lastOrderAt && !!mesaComPedido.openedAt
    && tabComPedido.hasOrdered === true && tabComPedido.itemsCount === 1 && !!tabComPedido.lastItemAt,
    JSON.stringify({ mesa: mesaComPedido, tab: tabComPedido && { itemsCount: tabComPedido.itemsCount, lastItemAt: tabComPedido.lastItemAt } }));
  check('comanda: item com adicionais recalculado no servidor (adulteração ignorada) e remoção',
    totalBurger === 3590 && totalComRefri === 4790 && tabAfterRemove.totalCents === 3590 && tabAfterRemove.items.length === 1,
    `burger+adicionais=${totalBurger} comRefri=${totalComRefri} aposRemover=${tabAfterRemove.totalCents}`);
  r = await req('POST', `/api/owner/${testeId}/tabs`, { cookie: ownerCookie, body: { tableId: mesa1.id, customerName: 'Segundo Cliente' } });
  const tab2Id = r.data.tab.id;
  await req('POST', `/api/owner/${testeId}/tabs/${tab2Id}/items`, { cookie: ownerCookie, body: { productId: refri.id, qty: 1 } });
  r = await req('GET', `/api/owner/${testeId}/salon`, { cookie: ownerCookie });
  const mesa1Now = r.data.tables.find((t) => t.id === mesa1.id);
  r = await req('POST', `/api/owner/${testeId}/tabs/${tab2Id}/transfer`, { cookie: ownerCookie, body: { tableId: mesa2.id } });
  const transferredTo = r.data.tab.tableId;
  r = await req('DELETE', `/api/owner/${testeId}/tables/${mesa2.id}`, { cookie: ownerCookie });
  const delBusy = r.status;
  r = await req('DELETE', `/api/owner/${testeId}/tables/${mesa8.id}`, { cookie: ownerCookie });
  const delFree = r.status;
  r = await req('POST', `/api/owner/${testeId}/tables/setup`, { cookie: ownerCookie, body: { count: 8 } });
  check('mesa ocupada com 2 comandas, transferência e exclusão só de mesa livre',
    mesa1Now.occupied === true && mesa1Now.openTabs === 2 && mesa1Now.openTotalCents === 4190 && !!mesa1Now.oldestOpenedAt
    && transferredTo === mesa2.id && delBusy === 409 && delFree === 200 && r.data.created === 1,
    `ocupada=${mesa1Now.occupied} comandas=${mesa1Now.openTabs} aberto=${mesa1Now.openTotalCents} excluirOcupada=${delBusy} excluirLivre=${delFree}`);
  r = await req('GET', '/api/stores/brasa-burger/menu');
  const smash = r.data.categories.flatMap((c) => c.products).find((p) => p.name === 'Smash Clássico');
  r = await req('POST', `/api/owner/${testeId}/tabs/${tab1Id}/items`, { cookie: ownerCookie, body: { productId: smash.id, qty: 1 } });
  const crossProduct = r.status;
  r = await req('POST', `/api/owner/${testeId}/tabs`, { cookie: ownerCookie, body: { tableId: pizzaTableId } });
  const crossTable = r.status;
  r = await req('POST', `/api/owner/${testeId}/tabs/${tab1Id}/close`, { cookie: pizzaCookie, body: { paymentMethod: 'pix' } });
  check('salão isolado: produto/mesa de outra loja e fechamento por outro dono recusados',
    crossProduct === 400 && crossTable === 404 && r.status === 403,
    `produtoAlheio=${crossProduct} mesaAlheia=${crossTable} fecharAlheio=${r.status}`);
  r = await req('POST', `/api/owner/${testeId}/tabs/${tab1Id}/close`, { cookie: ownerCookie, body: { paymentMethod: 'pix' } });
  const closedTab = r.data.tab;
  r = await req('POST', `/api/owner/${testeId}/tabs/${tab1Id}/items`, { cookie: ownerCookie, body: { productId: refri.id, qty: 1 } });
  const addAfterClose = r.status;
  r = await req('POST', `/api/owner/${testeId}/tabs/${tab1Id}/close`, { cookie: ownerCookie, body: { paymentMethod: 'pix' } });
  const closeAgain = r.status;
  r = await req('POST', `/api/owner/${testeId}/tabs/${tab2Id}/cancel`, { cookie: ownerCookie, body: {} });
  const cancelledTab = r.data.tab;
  r = await req('POST', `/api/owner/${testeId}/tabs`, { cookie: ownerCookie, body: { customerName: 'Balcão' } });
  const balcaoTabId = r.data.tab.id;
  r = await req('POST', `/api/owner/${testeId}/tabs/${balcaoTabId}/close`, { cookie: ownerCookie, body: { paymentMethod: 'dinheiro' } });
  const closeEmpty = r.status;
  await req('POST', `/api/owner/${testeId}/tabs/${balcaoTabId}/cancel`, { cookie: ownerCookie, body: {} });
  r = await req('GET', `/api/owner/${testeId}/finance`, { cookie: ownerCookie });
  const finAfter = r.data;
  r = await req('GET', `/api/owner/${testeId}/salon`, { cookie: ownerCookie });
  check('fechar comanda entra no financeiro; cancelada não; encerrada não aceita item',
    closedTab.status === 'fechada' && closedTab.totalCents === 3590 && addAfterClose === 409 && closeAgain === 409
    && cancelledTab.status === 'cancelada' && closeEmpty === 409
    && finAfter.todayCents === finBefore.todayCents + 3590 && finAfter.todayOrders === finBefore.todayOrders + 1
    && finAfter.salonTodayCents >= 3590 && finAfter.salonTodayCount >= 1
    && r.data.historyToday.some((t) => t.id === tab1Id && t.status === 'fechada')
    && r.data.historyToday.some((t) => t.id === tab2Id && t.status === 'cancelada')
    && r.data.openTabs.length === 0,
    `hojeAntes=${finBefore.todayCents} hojeDepois=${finAfter.todayCents} vendas=${finBefore.todayOrders}->${finAfter.todayCents} salaoHoje=${finAfter.salonTodayCents}`);

  /* mesa ocupada/desocupada: botão alternável persistido + acessar mesa */
  r = await req('PUT', `/api/owner/${testeId}/tables/${mesa2.id}/occupied`, { cookie: ownerCookie, body: { occupied: true } });
  const mesaMarcada = r.data.tables.find((t) => t.id === mesa2.id);
  r = await req('GET', `/api/owner/${testeId}/salon`, { cookie: ownerCookie });
  const mesaMarcadaPersistida = r.data.tables.find((t) => t.id === mesa2.id);
  check('alternar mesa para ocupada persiste sem comanda aberta',
    mesaMarcada.occupied === true && mesaMarcada.manualOccupied === true && mesaMarcada.hasOpenTab === false
    && mesaMarcadaPersistida.occupied === true,
    JSON.stringify(mesaMarcadaPersistida));
  r = await req('PUT', `/api/owner/${testeId}/tables/${mesa2.id}/occupied`, { cookie: pizzaCookie, body: { occupied: false } });
  const toggleCross = r.status;
  r = await req('PUT', `/api/owner/${pizzaId}/tables/${mesa2.id}/occupied`, { cookie: pizzaCookie, body: { occupied: false } });
  check('alternar mesa de outra loja é recusado (isolamento)', toggleCross === 403 && r.status === 404,
    `sessaoAlheia=${toggleCross} mesaAlheia=${r.status}`);
  r = await req('POST', `/api/owner/${testeId}/tabs`, { cookie: ownerCookie, body: { tableId: mesa2.id, customerName: 'Mesa Dois' } });
  const tabMesa2Id = r.data.tab.id;
  r = await req('POST', `/api/owner/${testeId}/tabs/${tabMesa2Id}/items`, { cookie: ownerCookie, body: { productId: refri.id, qty: 2 } });
  const refriMesa2ItemId = r.data.tab.items[0].id;
  const totalMesa2Antes = r.data.tab.totalCents;
  r = await req('PUT', `/api/owner/${testeId}/tabs/${tabMesa2Id}/items/${refriMesa2ItemId}`, { cookie: ownerCookie, body: { qty: 3, priceCents: 1 } });
  const totalMesa2Qtd3 = r.data.tab.totalCents;
  r = await req('GET', `/api/owner/${testeId}/tabs/${tabMesa2Id}`, { cookie: ownerCookie });
  check('acessar mesa: ver tudo que pediu e mudar quantidade com preço do servidor',
    totalMesa2Antes === 1200 && totalMesa2Qtd3 === 1800
    && r.data.tab.items.length === 1 && r.data.tab.items[0].qty === 3
    && r.data.tab.items[0].lineTotalCents === 1800 && r.data.tab.totalCents === 1800,
    JSON.stringify(r.data.tab));
  r = await req('PUT', `/api/owner/${testeId}/tables/${mesa2.id}/occupied`, { cookie: ownerCookie, body: { occupied: false } });
  const desocuparComItens = r.status;
  const desocuparCode = r.data.code;
  r = await req('GET', `/api/owner/${testeId}/salon`, { cookie: ownerCookie });
  const mesaAposRecusa = r.data.tables.find((t) => t.id === mesa2.id);
  const tabAposRecusa = r.data.openTabs.find((t) => t.id === tabMesa2Id);
  check('desocupar com comanda aberta com itens recusa sem perder nada',
    desocuparComItens === 409 && desocuparCode === 'table_has_open_tab'
    && mesaAposRecusa.occupied === true && tabAposRecusa && tabAposRecusa.totalCents === 1800,
    `status=${desocuparComItens} code=${desocuparCode} mesa=${JSON.stringify(mesaAposRecusa)}`);
  r = await req('PUT', `/api/owner/${testeId}/tabs/${tabMesa2Id}/items/${refriMesa2ItemId}`, { cookie: ownerCookie, body: { qty: 0 } });
  check('quantidade 0 remove o item da comanda', r.status === 200 && r.data.tab.items.length === 0 && r.data.tab.totalCents === 0);
  r = await req('PUT', `/api/owner/${testeId}/tables/${mesa2.id}/occupied`, { cookie: ownerCookie, body: { occupied: false } });
  const mesaLiberada = r.data.tables.find((t) => t.id === mesa2.id);
  check('desocupar com comanda vazia cancela a comanda e libera a mesa',
    r.status === 200 && mesaLiberada.occupied === false && mesaLiberada.hasOpenTab === false
    && r.data.openTabs.length === 0
    && r.data.historyToday.some((t) => t.id === tabMesa2Id && t.status === 'cancelada'),
    JSON.stringify(mesaLiberada));

  /* parser do cardápio (foto OCR / texto colado) */
  const parserSandbox = { module: { exports: {} }, console };
  vm.runInNewContext(readFileSync(path.join(root, 'public', 'painel', 'menu-parser.js'), 'utf8'), parserSandbox);
  const parsed = parserSandbox.module.exports.parseMenuText([
    'LANCHES',
    'X-Burger - pão brioche, carne 180g e queijo R$ 24,90',
    '+ Ovo frito +R$ 3,00 (até 3)',
    '+ Bacon crocante +R$ 5,00',
    'X-Salada R$ 27,90',
    'Batata frita',
    'BEBIDAS',
    'Refrigerante lata R$ 6,00',
    'Suco natural',
  ].join('\n'));
  const parsedBurger = parsed.categories[0]?.products.find((p) => p.name === 'X-Burger');
  const parsedBatata = parsed.categories[0]?.products.find((p) => p.name === 'Batata frita');
  const parsedSuco = parsed.categories[1]?.products.find((p) => p.name === 'Suco natural');
  check('parser estrutura categorias, produtos, preços e adicionais com quantidade',
    parsed.categories.map((c) => c.name).join(',') === 'Lanches,Bebidas'
    && parsedBurger.priceCents === 2490 && parsedBurger.description.includes('pão brioche')
    && parsedBurger.addons.length === 2
    && parsedBurger.addons[0].name === 'Ovo frito' && parsedBurger.addons[0].priceCents === 300 && parsedBurger.addons[0].maxQty === 3
    && parsedBurger.addons[1].priceCents === 500,
    JSON.stringify(parsed));
  check('parser marca item sem preço como confirmar',
    parsedBatata.needsConfirm === true && parsedBatata.priceCents === null
    && parsedSuco.needsConfirm === true && parsedSuco.priceCents === null,
    JSON.stringify(parsed));
  /* qualidade mínima: leitura lixo (caso real pizzaria duas colunas) não
     passa para o automático; cardápio limpo passa */
  const lixoQuality = parserSandbox.module.exports.assessImportQuality([{
    name: 'Cardápio',
    products: [
      { name: 'Chocolate, coco ralado Tradicionais', priceCents: 3500 },
      { name: 'eleite condensado Especiais', priceCents: 4200 },
      { name: 'Doces', priceCents: 3800 },
      { name: 'Catupiry', priceCents: 600 },
      { name: 'Mussarela extra', priceCents: 700 },
      { name: '* Mo óRAS', priceCents: null },
      { name: 'PESE e ".. ão', priceCents: null },
      { name: '(Va EO a lo O Re', priceCents: null },
      { name: 'PE F po', priceCents: null },
      { name: 'Mussarela 4 Queijos ã', priceCents: null },
      { name: 'Calabresa parmesããe Catubiy seo', priceCents: null },
      { name: 'Port Bacon Especial VBA', priceCents: null },
      { name: 'Moda da Casa', priceCents: null },
    ],
  }]);
  const limpoQuality = parserSandbox.module.exports.assessImportQuality([
    { name: 'Lanches', products: [
      { name: 'X-Burger', priceCents: 2490 }, { name: 'X-Salada', priceCents: 2790 },
      { name: 'Batata frita', priceCents: 1800 }, { name: 'Suco do dia', priceCents: null },
    ] },
    { name: 'Bebidas', products: [
      { name: 'Refrigerante lata', priceCents: 600 }, { name: 'Água mineral', priceCents: 350 },
    ] },
  ]);
  check('qualidade mínima barra leitura lixo e libera cardápio limpo',
    lixoQuality.ok === false && lixoQuality.valid === 2 && lixoQuality.total === 13
    && lixoQuality.badRatio > 0.4 && lixoQuality.reasons.length >= 2
    && limpoQuality.ok === true && limpoQuality.valid === 5,
    `lixo=${JSON.stringify(lixoQuality)} limpo=${JSON.stringify(limpoQuality)}`);

  /* personalização: tema, layout e logo refletem no payload público */
  r = await req('PUT', '/api/owner/store/settings', {
    cookie: ownerCookie,
    body: { theme: 'acai-roxo', productLayout: 'grade', logoUploadId: uploadId },
  });
  const settingsSaved = r.status === 200 && r.data.settings.theme === 'acai-roxo'
    && r.data.settings.productLayout === 'grade' && r.data.settings.logoUploadId === uploadId;
  r = await req('GET', '/api/stores/teste-01/menu');
  check('settings salva e reflete no payload público (tema, layout, logo, aberta)',
    settingsSaved && r.data.store.theme === 'acai-roxo' && r.data.store.productLayout === 'grade'
    && r.data.store.logoUrl === `/api/uploads/${uploadId}` && r.data.store.isOpen === true,
    JSON.stringify(r.data.store));
  r = await req('GET', '/api/stores/brasa-burger/menu');
  check('tema/logo de uma loja não vazam para outra',
    r.data.store.theme === 'atual' && r.data.store.productLayout === 'lista' && r.data.store.logoUrl === null,
    JSON.stringify(r.data.store));
  r = await req('PUT', '/api/owner/store/settings', { cookie: ownerCookie, body: { theme: 'tema-inventado' } });
  const badTheme = r.status;
  r = await req('PUT', '/api/owner/store/settings', { cookie: ownerCookie, body: { productLayout: 'mosaico' } });
  check('tema e layout inválidos são recusados', badTheme === 400 && r.status === 400, `tema=${badTheme} layout=${r.status}`);
  r = await req('PUT', '/api/owner/store/settings', { cookie: brasaCookie, body: { logoUploadId: uploadId } });
  check('logo de outra loja é recusada', r.status === 403 && r.data.code === 'logo_forbidden', JSON.stringify(r.data));
  r = await req('GET', `/api/owner/${testeId}/store/settings`, { cookie: pizzaCookie });
  check('settings de outra loja são isoladas', r.status === 403);

  /* topo da loja: capa, slogan, horário e chamada refletem no cliente */
  r = await req('PUT', '/api/owner/store/settings', {
    cookie: ownerCookie,
    body: { coverUploadId: uploadId, tagline: 'Sabor em cada fatia', openingHours: 'Todos os dias, das 18h às 23h', heroCall: 'Peça já a sua!' },
  });
  const heroSaved = r.status === 200 && r.data.settings.coverUploadId === uploadId
    && r.data.settings.tagline === 'Sabor em cada fatia'
    && r.data.settings.openingHours === 'Todos os dias, das 18h às 23h'
    && r.data.settings.heroCall === 'Peça já a sua!';
  r = await req('GET', '/api/stores/teste-01/menu');
  check('topo da loja salva e reflete no payload público (capa, slogan, horário, chamada)',
    heroSaved && r.data.store.coverUrl === `/api/uploads/${uploadId}`
    && r.data.store.tagline === 'Sabor em cada fatia'
    && r.data.store.openingHours === 'Todos os dias, das 18h às 23h'
    && r.data.store.heroCall === 'Peça já a sua!',
    JSON.stringify(r.data.store));
  r = await req('GET', '/api/stores/brasa-burger/menu');
  check('capa/horário/chamada de uma loja não vazam para outra (padrão vazio)',
    r.data.store.coverUrl === null && r.data.store.openingHours === '' && r.data.store.heroCall === '',
    JSON.stringify(r.data.store));
  r = await req('PUT', '/api/owner/store/settings', { cookie: brasaCookie, body: { coverUploadId: uploadId } });
  check('capa de outra loja é recusada', r.status === 403 && r.data.code === 'cover_forbidden', JSON.stringify(r.data));
  r = await req('PUT', '/api/owner/store/settings', { cookie: ownerCookie, body: { coverUploadId: null, openingHours: '', heroCall: '' } });
  check('remover capa e limpar textos volta ao padrão',
    r.status === 200 && r.data.settings.coverUploadId === null && r.data.settings.coverUrl === null
    && r.data.settings.openingHours === '' && r.data.settings.heroCall === '');

  /* tema da dashboard: escuro/claro + cor de destaque, por loja */
  r = await req('PUT', '/api/owner/store/settings', {
    cookie: ownerCookie, body: { dashboardTheme: 'claro', dashboardAccent: '#2563EB' },
  });
  const dashSaved = r.status === 200 && r.data.settings.dashboardTheme === 'claro'
    && r.data.settings.dashboardAccent === '#2563eb';
  r = await req('GET', '/api/owner/store/settings', { cookie: brasaCookie });
  const dashIsolated = r.data.settings.dashboardTheme === 'escuro'
    && r.data.settings.dashboardAccent === '#ff7a1a';
  r = await req('GET', '/api/stores/teste-01/menu');
  check('tema da dashboard salva por loja, isolada e fora do payload público',
    dashSaved && dashIsolated
    && r.data.store.dashboardTheme === undefined && r.data.store.dashboardAccent === undefined,
    JSON.stringify(r.data.store));
  r = await req('PUT', '/api/owner/store/settings', { cookie: ownerCookie, body: { dashboardTheme: 'neon' } });
  const badDashTheme = r.status;
  r = await req('PUT', '/api/owner/store/settings', { cookie: ownerCookie, body: { dashboardAccent: 'vermelho' } });
  const badDashAccent = r.status;
  r = await req('PUT', '/api/owner/store/settings', { cookie: ownerCookie, body: { dashboardAccent: '#12' } });
  const badDashAccent2 = r.status;
  r = await req('GET', '/api/owner/store/settings', { cookie: ownerCookie });
  check('tema/cor da dashboard inválidos são recusados sem alterar o salvo',
    badDashTheme === 400 && badDashAccent === 400 && badDashAccent2 === 400
    && r.data.settings.dashboardTheme === 'claro' && r.data.settings.dashboardAccent === '#2563eb',
    `tema=${badDashTheme} cor=${badDashAccent}/${badDashAccent2}`);
  r = await req('PUT', '/api/owner/store/settings', {
    cookie: ownerCookie, body: { dashboardTheme: 'escuro', dashboardAccent: '#ff7a1a' },
  });
  check('tema da dashboard volta ao padrão escuro/laranja',
    r.status === 200 && r.data.settings.dashboardTheme === 'escuro'
    && r.data.settings.dashboardAccent === '#ff7a1a');

  /* toggle IA do WhatsApp persiste (preferência; API oficial ainda não) */
  r = await req('PUT', '/api/owner/store/settings', { cookie: ownerCookie, body: { whatsappAiEnabled: true } });
  const waAiSaved = r.status === 200 && r.data.settings.whatsappAiEnabled === true;
  r = await req('GET', '/api/owner/store/settings', { cookie: ownerCookie });
  const waAiPersisted = r.data.settings.whatsappAiEnabled === true;
  r = await req('GET', '/api/stores/teste-01/menu');
  check('toggle IA do WhatsApp persiste e não vai no payload público',
    waAiSaved && waAiPersisted && r.data.store.whatsappAiEnabled === undefined,
    JSON.stringify(r.data.store));

  /* loja fechada: cliente recusado (409), manual do dono permitido */
  r = await req('PUT', '/api/owner/store/settings', { cookie: ownerCookie, body: { isOpen: false } });
  const closedSaved = r.status === 200 && r.data.settings.isOpen === false;
  r = await req('GET', '/api/stores/teste-01/menu');
  const closedPublic = r.data.store.isOpen === false;
  r = await req('POST', '/api/stores/teste-01/orders', {
    body: { customerName: 'Cliente Fechado', customerWhatsapp: '(11) 97777-0000', fulfillment: 'retirada', paymentMethod: 'dinheiro', items: [{ productId: refri.id, qty: 1, addons: [] }] },
  });
  const closedClient = r.status === 409 && r.data.code === 'store_closed';
  r = await req('POST', '/api/owner/orders/manual', {
    cookie: ownerCookie,
    body: { customerName: 'Cliente Manual', fulfillment: 'retirada', paymentMethod: 'dinheiro', channel: 'balcao', items: [{ productId: refri.id, qty: 1, addons: [] }] },
  });
  check('loja fechada recusa pedido do cliente (409) mas aceita manual do dono',
    closedSaved && closedPublic && closedClient && r.status === 201 && r.data.order.serviceFeeCents === 99 && r.data.order.totalCents === 699,
    `fechou=${closedSaved} publico=${closedPublic} cliente409=${closedClient} manual=${r.status} ${JSON.stringify(r.data)}`);
  r = await req('PUT', '/api/owner/store/settings', { cookie: ownerCookie, body: { isOpen: true } });
  const reopened = r.status === 200 && r.data.settings.isOpen === true;
  r = await req('POST', '/api/stores/teste-01/orders', {
    body: { customerName: 'Cliente Reaberto', customerWhatsapp: '(11) 97777-0000', fulfillment: 'retirada', paymentMethod: 'dinheiro', items: [{ productId: refri.id, qty: 1, addons: [] }] },
  });
  check('reabrir a loja volta a aceitar pedido do cliente', reopened && r.status === 201, JSON.stringify(r.data));

  /* importação de cardápio conferida pelo dono */
  r = await req('POST', '/api/owner/menu/import', {
    cookie: ownerCookie,
    body: {
      categories: [
        {
          name: 'Lanches Importados',
          products: [
            { name: 'X-Importado', priceCents: 2490, description: 'Lido da foto', addons: [{ name: 'Ovo frito', priceCents: 300, maxQty: 3 }] },
            { name: 'X-Simples Importado', priceCents: 1990, addons: [] },
          ],
        },
        { name: 'Bebidas Importadas', products: [{ name: 'Suco Importado', priceCents: 900 }] },
      ],
    },
  });
  const importCounts = r.status === 201 && r.data.created.categories === 2
    && r.data.created.products === 3 && r.data.created.addons === 1;
  r = await req('GET', '/api/stores/teste-01/menu');
  const imported = r.data.categories.flatMap((c) => c.products).find((p) => p.name === 'X-Importado');
  r = await req('GET', '/api/stores/brasa-burger/menu');
  const importIsolated = !r.data.categories.flatMap((c) => c.products).some((p) => p.name === 'X-Importado');
  check('importação cria categorias/produtos/adicionais só na loja do dono',
    importCounts && !!imported && imported.priceCents === 2490
    && imported.addons.length === 1 && imported.addons[0].maxQty === 3 && importIsolated,
    JSON.stringify(imported));
  r = await req('POST', '/api/owner/menu/import', {
    cookie: ownerCookie,
    body: { categories: [{ name: 'Categoria Inválida', products: [{ name: 'Preço Quebrado', priceCents: -100 }] }] },
  });
  const badImport = r.status;
  r = await req('GET', `/api/owner/${testeId}/categories`, { cookie: ownerCookie });
  check('importação com preço inválido é rejeitada sem criar nada',
    badImport === 400 && !r.data.categories.some((c) => c.name === 'Categoria Inválida'),
    `status=${badImport}`);
  r = await req('POST', '/api/owner/menu/import', {
    body: { categories: [{ name: 'Sem Dono', products: [{ name: 'X', priceCents: 100 }] }] },
  });
  check('importação sem login do dono é recusada', r.status === 401);

  /* importação automática: sem preço fica fora, sem preço inventado */
  const autoPayload = {
    categories: [{
      name: 'Automáticos',
      products: [
        { name: 'X-Automático', priceCents: 2190, addons: [
          { name: 'Queijo extra', priceCents: 400, maxQty: 2 },
          { name: 'Molho da casa', priceCents: null },
        ] },
        { name: 'X-Automático', priceCents: 2190, addons: [] },
        { name: 'Item Sem Preço', priceCents: null, addons: [] },
      ],
    }],
  };
  r = await req('POST', '/api/owner/menu/import', { cookie: ownerCookie, body: autoPayload });
  const autoCounts = r.status === 201 && r.data.created.categories === 1
    && r.data.created.products === 1 && r.data.created.addons === 1;
  const autoSkipped = (r.data.skippedNoPrice || []).map((i) => i.name).sort().join(',');
  const autoDupInPayload = (r.data.skippedDuplicates || []).length === 1;
  r = await req('GET', '/api/stores/teste-01/menu');
  const autoProducts = r.data.categories.flatMap((c) => c.products);
  const autoBurger = autoProducts.find((prod) => prod.name === 'X-Automático');
  check('importação automática: sem preço fora (listado), duplicado no envio pulado',
    autoCounts && autoSkipped === 'Item Sem Preço,Molho da casa' && autoDupInPayload
    && autoProducts.filter((prod) => prod.name === 'X-Automático').length === 1
    && !autoProducts.some((prod) => prod.name === 'Item Sem Preço')
    && autoBurger.addons.length === 1 && autoBurger.addons[0].name === 'Queijo extra',
    `counts=${autoCounts} skipped=${autoSkipped} dup=${autoDupInPayload}`);
  /* reimportar o mesmo cardápio não duplica: reaproveita e pula */
  r = await req('POST', '/api/owner/menu/import', { cookie: ownerCookie, body: autoPayload });
  const reimportCounts = r.status === 201 && r.data.created.categories === 0
    && r.data.created.products === 0 && r.data.created.addons === 0
    && r.data.reusedCategories === 1 && (r.data.skippedDuplicates || []).length === 2;
  r = await req('GET', '/api/stores/teste-01/menu');
  check('reimportar não duplica categoria nem produto (avisa os pulados)',
    reimportCounts
    && r.data.categories.filter((c) => c.name === 'Automáticos').length === 1
    && r.data.categories.flatMap((c) => c.products).filter((prod) => prod.name === 'X-Automático').length === 1,
    JSON.stringify(r.data.categories.map((c) => c.name)));
  /* tudo sem preço: nada sobe, resumo lista o que ficou fora */
  r = await req('POST', '/api/owner/menu/import', {
    cookie: ownerCookie,
    body: { categories: [{ name: 'Só Sem Preço', products: [{ name: 'Mistério', priceCents: null }] }] },
  });
  check('importação só com item sem preço não cria nada e lista o item',
    r.status === 201 && r.data.created.products === 0 && r.data.created.categories === 0
    && (r.data.skippedNoPrice || []).some((i) => i.name === 'Mistério'),
    JSON.stringify(r.data));

  /* proteção anti-bugado: leitura de pizzaria em duas colunas não sobe
     preço absurdo nem nome com lixo; descrição com R$ é limpa */
  r = await req('POST', '/api/owner/menu/import', {
    cookie: ownerCookie,
    body: {
      categories: [{
        name: 'Pizzas Suspeitas',
        products: [
          { name: 'Presunto', priceCents: 50000, addons: [] },
          { name: 'Calabresa R$ 45,00 |||', priceCents: 4500, addons: [] },
          { name: 'Frango Catupiry 22.80', priceCents: 2280, addons: [] },
          {
            name: 'Mussarela Boa', priceCents: 4000,
            description: 'molho e queijo R$ 99,00 coluna vizinha ###',
            addons: [
              { name: 'Bacon Ouro', priceCents: 50000, maxQty: 1 },
              { name: 'Ovo 22.80', priceCents: 300, maxQty: 1 },
              { name: 'Queijo extra', priceCents: 500, maxQty: 2 },
            ],
          },
          { name: 'Portuguesa Boa', priceCents: 4200, description: 'R$ 10,00 lixo', addons: [] },
        ],
      }],
    },
  });
  const suspectList = r.data.skippedSuspect || [];
  const suspectNames = suspectList.map((item) => item.name).sort().join(',');
  const suspectCounts = r.status === 201 && r.data.created.products === 2 && r.data.created.addons === 1;
  r = await req('GET', '/api/stores/teste-01/menu');
  const suspectMenu = r.data.categories.flatMap((cat) => cat.products);
  const mussarelaBoa = suspectMenu.find((prod) => prod.name === 'Mussarela Boa');
  const portuguesaBoa = suspectMenu.find((prod) => prod.name === 'Portuguesa Boa');
  check('anti-bugado: Presunto R$ 500 e nome com lixo não sobem, skippedSuspect lista com motivo',
    suspectCounts
    && suspectNames === 'Bacon Ouro,Calabresa R$ 45,00 |||,Frango Catupiry 22.80,Ovo 22.80,Presunto'
    && suspectList.find((item) => item.name === 'Presunto')?.priceCents === 50000
    && suspectList.every((item) => item.reason && item.category === 'Pizzas Suspeitas')
    && !suspectMenu.some((prod) => prod.name === 'Presunto' || prod.priceCents > 30000)
    && mussarelaBoa.description === 'molho e queijo'
    && mussarelaBoa.addons.length === 1 && mussarelaBoa.addons[0].name === 'Queijo extra'
    && portuguesaBoa.description === '',
    `counts=${suspectCounts} suspect=${JSON.stringify(suspectList)} mussarela=${JSON.stringify(mussarelaBoa)}`);

  /* leitura avançada da foto: exige dono; local sem AI responde 503 honesto
     (o painel cai para a leitura simples) e imagem inválida é 400 */
  const visionNoLogin = await req('POST', '/api/owner/menu/import-photo', {
    body: { imageDataUrl: `data:image/jpeg;base64,${TINY_JPEG}` },
  });
  const visionNoLoginId = await req('POST', `/api/owner/${testeId}/menu/import-photo`, {
    body: { imageDataUrl: `data:image/jpeg;base64,${TINY_JPEG}` },
  });
  check('import-photo sem login do dono é recusado (alias e com id)',
    visionNoLogin.status === 401 && visionNoLoginId.status === 401,
    `alias=${visionNoLogin.status} id=${visionNoLoginId.status}`);
  r = await req('POST', '/api/owner/menu/import-photo', {
    cookie: ownerCookie,
    body: { imageDataUrl: 'não é uma foto' },
  });
  check('import-photo com imagem inválida é recusado', r.status === 400 && r.data.code === 'vision_image_invalid',
    JSON.stringify(r.data));
  r = await req('POST', '/api/owner/menu/import-photo', {
    cookie: ownerCookie,
    body: { imageDataUrl: `data:image/jpeg;base64,${TINY_JPEG}` },
  });
  check('import-photo local sem AI utilizável responde 503 honesto (fallback OCR no painel)',
    r.status === 503 && ['vision_unavailable', 'vision_license_needed', 'vision_limit'].includes(r.data.code)
    && typeof r.data.upstreamError === 'string' && r.data.upstreamError.length > 0,
    `status=${r.status} ${JSON.stringify(r.data)}`);

  /* qualidade mínima no servidor: automático com lixo = 422 e nada criado;
     automático limpo sobe; revisão manual (sem autoPublish) continua
     liberada mesmo com itens ruins fora (dono viu/editou) */
  const lixoPayload = {
    autoPublish: true,
    categories: [{
      name: 'Cardápio',
      products: [
        { name: 'Chocolate, coco ralado Tradicionais', priceCents: 3500 },
        { name: 'Doces', priceCents: 3800 },
        { name: 'Catupiry Qualidade', priceCents: 600 },
        { name: '* Mo óRAS', priceCents: null },
        { name: 'PE F po', priceCents: null },
        { name: 'Mussarela 4 Queijos ã', priceCents: null },
        { name: 'Port Bacon Especial VBA', priceCents: null },
        { name: 'Moda da Casa Qualidade', priceCents: null },
      ],
    }],
  };
  r = await req('POST', '/api/owner/menu/import', { cookie: ownerCookie, body: lixoPayload });
  const lixoStatus = r.status; const lixoCode = r.data.code; const lixoQualityApi = r.data.quality;
  r = await req('GET', '/api/stores/teste-01/menu');
  const lixoNaoSubiu = !r.data.categories.flatMap((c) => c.products)
    .some((prod) => prod.name === 'Catupiry Qualidade' || prod.name === 'Doces');
  check('automático com leitura lixo é barrado (422) e nada é publicado',
    lixoStatus === 422 && lixoCode === 'import_low_quality' && lixoNaoSubiu
    && lixoQualityApi && lixoQualityApi.ok === false && lixoQualityApi.valid < 3,
    `status=${lixoStatus} code=${lixoCode} quality=${JSON.stringify(lixoQualityApi)}`);
  r = await req('POST', '/api/owner/menu/import', {
    cookie: ownerCookie,
    body: {
      autoPublish: true,
      categories: [{ name: 'Limpos Automáticos', products: [
        { name: 'Item Limpo Um', priceCents: 1000 },
        { name: 'Item Limpo Dois', priceCents: 1200 },
        { name: 'Item Limpo Três', priceCents: 1400 },
        { name: 'Item Limpo Sem Preço', priceCents: null },
      ] }],
    },
  });
  check('automático com leitura limpa continua subindo',
    r.status === 201 && r.data.created.products === 3
    && (r.data.skippedNoPrice || []).some((i) => i.name === 'Item Limpo Sem Preço'),
    JSON.stringify(r.data));
  r = await req('POST', '/api/owner/menu/import', {
    cookie: ownerCookie,
    body: { categories: lixoPayload.categories },
  });
  check('lixo severo sem flag nenhuma é barrado (painel antigo não publica bugado)',
    r.status === 422 && r.data.code === 'import_low_quality',
    `status=${r.status} ${JSON.stringify(r.data)}`);
  r = await req('POST', '/api/owner/menu/import', {
    cookie: ownerCookie,
    body: { categories: lixoPayload.categories, manualReview: true },
  });
  check('revisão manual explícita não passa pela trava de qualidade (dono decide)',
    r.status === 201 && r.data.created.products === 1,
    JSON.stringify(r.data));

  /* Caso real 22/12 18:53 ("lê mas não envia as informações"): a foto da
     pizzaria lida pela visão gera 26 produtos e ~270 adicionais (13 por
     pizza + tamanhos). Gravar isso num batch D1 único estoura o teto de
     statements do D1 em produção e o envio inteiro falhava. O fluxo
     visão (parseVisionMenu) -> painel (autoPublish) -> servidor precisa
     publicar tudo, e reimportar não duplica nem perde adicional. */
  const fotoAddons = [['Borda recheada', 1000], ['Catupiry', 600], ['Cheddar', 600],
    ['Mussarela extra', 700], ['Bacon', 700], ['Calabresa', 600], ['Frango', 600],
    ['Presunto', 500], ['Milho', 400], ['Ovo', 300], ['Cebola', 300], ['Azeitona', 300],
    ['Chocolate extra', 600]].map(([name, priceCents]) => ({ name, priceCents, maxQty: 1 }));
  const fotoPizza = (name, priceCents) => ({
    name, description: 'mussarela e molho de tomate', priceCents,
    addons: [{ name: 'Tamanho Média', priceCents: 1000, maxQty: 1 },
      { name: 'Tamanho Grande', priceCents: 2000, maxQty: 1 }, ...fotoAddons],
  });
  const visionJson = JSON.stringify({ categories: [
    { name: 'Pizzas Tradicionais Foto', products: ['Mussarela', 'Calabresa', 'Marguerita', 'Portuguesa',
      'Frango', 'Frango com Catupiry', 'Presunto', 'Milho com Bacon', 'Napolitana', 'Baiana']
      .map((n) => fotoPizza(n, 3500)) },
    { name: 'Pizzas Especiais Foto', products: ['4 Queijos', '5 Queijos', 'Bacon Especial',
      'Lombo Canadense', 'Moda da Casa', 'Carne de Sol', 'Pepperoni', 'Filé com Cheddar']
      .map((n) => fotoPizza(n, 4200)) },
    { name: 'Pizzas Doces Foto', products: ['Chocolate', 'Prestígio']
      .map((n) => ({ name: n, description: 'chocolate', priceCents: 3800, addons: [] })) },
    { name: 'Bebidas Foto', products: [['Refrigerante lata 350 ml', 600], ['Refrigerante 600 ml', 900],
      ['Refrigerante 1 litro', 1100], ['Refrigerante 2 litros', 1500], ['Água mineral 500 ml', 350],
      ['Suco lata', 700]].map(([name, priceCents]) => ({ name, description: '', priceCents, addons: [] })) },
  ] });
  const fotoCategories = parseVisionMenu(visionJson).categories;
  r = await req('POST', '/api/owner/menu/import', {
    cookie: ownerCookie,
    body: { categories: fotoCategories, autoPublish: true, manualReview: false },
  });
  check('foto da pizzaria inteira publica: 26 produtos e 270 adicionais enviados',
    r.status === 201 && r.data.created.categories === 4 && r.data.created.products === 26
    && r.data.created.addons === 270,
    `status=${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
  r = await req('POST', '/api/owner/menu/import', {
    cookie: ownerCookie,
    body: { categories: fotoCategories, autoPublish: true, manualReview: false },
  });
  check('reimportar a mesma foto não duplica produto nem adicional',
    r.status === 201 && r.data.created.products === 0 && r.data.created.addons === 0
    && (r.data.skippedDuplicates || []).length === 26,
    `status=${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);

  /* Importação anterior que gravou produto sem adicionais: reimportar
     completa os adicionais faltantes em vez de pular o duplicado. */
  r = await req('POST', '/api/owner/menu/import', {
    cookie: ownerCookie,
    body: { autoPublish: true, categories: [{ name: 'Foto Incompleta', products: [
      { name: 'Pizza Sem Adicional', priceCents: 4000, addons: [] },
      { name: 'Pizza Companheira Um', priceCents: 4100, addons: [] },
      { name: 'Pizza Companheira Dois', priceCents: 4200, addons: [] },
    ] }] },
  });
  const incompletaStatus = r.status;
  r = await req('POST', '/api/owner/menu/import', {
    cookie: ownerCookie,
    body: { autoPublish: true, categories: [{ name: 'Foto Incompleta', products: [
      { name: 'Pizza Sem Adicional', priceCents: 4000,
        addons: [{ name: 'Borda recheada', priceCents: 1000, maxQty: 1 },
          { name: 'Catupiry', priceCents: 600, maxQty: 1 }] },
      { name: 'Pizza Companheira Um', priceCents: 4100, addons: [] },
      { name: 'Pizza Companheira Dois', priceCents: 4200, addons: [] },
    ] }] },
  });
  check('reimportar completa adicionais faltantes de produto já existente',
    incompletaStatus === 201 && r.status === 201 && r.data.created.products === 0
    && r.data.created.addons === 2,
    `status=${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);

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
  check('app do cliente sem referência a painel/admin/salão', r.status === 200 && !/painel|\/admin|comanda|salão/i.test(r.text));
  r = await req('GET', '/loja/brasa-burger');
  check('página do cliente sem entrada para o painel', r.status === 200 && r.text.includes('Cardápio Digital') && !/Painel do dono/i.test(r.text));
  r = await req('GET', '/painel/');
  check('painel com noindex', r.status === 200 && /noindex/i.test(r.text));
  /* CSP: só o painel libera compilar o Wasm do OCR ('wasm-unsafe-eval');
     sem isso o Chrome Android trava a leitura da foto. Cliente, nunca. */
  const cspPainel = r.headers.get('content-security-policy') || '';
  r = await req('GET', '/loja/brasa-burger');
  const cspCliente = r.headers.get('content-security-policy') || '';
  const headersFile = readFileSync(path.join(root, 'public', '_headers'), 'utf8');
  const painelHeaders = headersFile.split('/painel/*')[1] || '';
  const clienteHeaders = (headersFile.split('/cliente/*')[1] || '').split('\n\n')[0];
  check("CSP do painel libera 'wasm-unsafe-eval' (OCR) e a do cliente não",
    cspPainel.includes("'wasm-unsafe-eval'") && !cspCliente.includes('wasm-unsafe-eval')
    && painelHeaders.includes("'wasm-unsafe-eval'") && !clienteHeaders.includes('wasm-unsafe-eval'),
    `painel=${cspPainel} cliente=${cspCliente}`);
  r = await req('GET', '/painel/app.js');
  check('painel com aba Salão (mesas e comandas)', r.status === 200 && r.text.includes('Salão') && r.text.includes('renderSalao'));
  check('painel sem confirm/alert/prompt nativos, com modal próprio tocável',
    !/\b(confirm|alert|prompt)\s*\(/.test(r.text)
    && r.text.includes('confirmarModal') && r.text.includes('avisoModal') && r.text.includes('entradaModal')
    && r.text.includes("confirmarModal('Excluir este produto?', 'Excluir', true)")
    && r.text.includes("confirmarModal('Excluir esta categoria e todos os produtos dela?', 'Excluir', true)"));
  check('painel com quadro de pedidos, lançamento manual e IA financeira',
    r.text.includes('Novos') && r.text.includes('AREAS') && r.text.includes('Prontos e a caminho') && r.text.includes('Lançar pedido')
    && r.text.includes('Pergunte ao financeiro') && r.text.includes('Taxa de serviço'));
  {
    const toml = readFileSync(path.join(root, 'wrangler.toml'), 'utf8'); const real = toml.split('[previews.vars]')[0];
    check('pizzaria de exemplo só na prévia: o site real não tem PREVIA nem a loja', !/PREVIA/.test(real) && /PREVIA = "true"/.test(toml) && (await req('GET', '/api/stores')).text.includes('bella-massa') === false);
  }
  check('troca de etapa: muda no toque, trava repetição, desfaz e envia ao sair',
    r.text.includes('if (!o || trocas.has(id)) return;') && r.text.includes('desfazerTroca') && r.text.includes("addEventListener('pagehide'")
    && r.text.includes('keepalive: true') && r.text.includes('voltou para onde estava'));
  check('painel com menu lateral e abas novas (Personalização, Importar), sem aba WhatsApp',
    r.text.includes('sidebar') && r.text.includes('Personalização') && r.text.includes('Importar Cardápio')
    && r.text.includes('Loja aberta') && !r.text.includes("['whatsapp', 'WhatsApp']")
    && !r.text.includes('renderWhatsApp'));
  check('leitor de foto no próprio site, com limite de tempo e sem CDN',
    r.text.includes("'/painel/ocr/tesseract.min.js'") && r.text.includes('window.MenuOcr.ler')
    && r.text.includes('OCR_TIMEOUT_MS = 120_000') && !r.text.includes('npm/tesseract')
    && !cspPainel.includes('projectnaptha'));
  for (const arquivo of ['menu-ocr.js', 'ocr/worker.min.js', 'ocr/tesseract-core-simd-lstm.wasm.js', 'ocr/por.traineddata.gz']) {
    const resposta = await fetch(`${BASE}/painel/${arquivo}`);
    check(`leitor de foto: ${arquivo} servido pelo site`, resposta.status === 200);
    await resposta.arrayBuffer();
  }
  r = await req('GET', '/painel/menu-parser.js');
  r = await req('GET', '/painel/app.js');
  check('painel barra leitura lixo e mostra motivo da visão indisponível',
    r.text.includes('A leitura dessa foto não ficou confiável, nada foi publicado')
    && r.text.includes('assessImportQuality') && r.text.includes('import_low_quality')
    && r.text.includes('vision_license_needed')
    && r.text.includes('falta aceitar a licença do leitor avançado na Cloudflare')
    && r.text.includes('vision_limit')
    && r.text.includes('Revisar/editar antes de subir')
    && r.text.includes('Tentar outra foto'));
  check('painel com tema da dashboard, importação automática e chat do financeiro delimitado',
    r.text.includes('Tema da dashboard') && r.text.includes('Tema do cardápio')
    && r.text.includes('Cardápio digital pronto') && r.text.includes('Não subiu por falta de preço')
    && r.text.includes('Tempo estimado') && r.text.includes('Revisar antes de subir')
    && r.text.includes('fin-chat-card')
    && r.text.indexOf('Mais vendidos no mês') < r.text.indexOf('Pergunte ao financeiro'));
  check('parser do cardápio servido no painel', r.status === 200 && r.text.includes('parseMenuText'));
  r = await req('GET', '/cliente/app.js');
  check('cliente aplica tema/layout/logo e aviso de fechado do payload público',
    r.text.includes('THEME_VARS') && r.text.includes('layout-grade') && r.text.includes('logoUrl')
    && r.text.includes('A loja está fechada agora'));
  r = await req('GET', '/');
  check('portal na raiz com Criar conta, Entrar e demonstração',
    r.status === 200 && r.text.includes('Criar conta') && r.text.includes('Entrar')
    && r.text.includes('teste00') && r.text.includes('/loja/brasa-burger'), r.text.slice(0, 200));
  r = await req('GET', '/portal/');
  check('/portal/ serve o portal', r.status === 200 && r.text.includes('Criar conta'));
  r = await req('GET', '/portal/app.js');
  check('portal cadastra e entra pela API', r.status === 200
    && r.text.includes('/api/stores/register') && r.text.includes('/api/auth/login'));
  r = await req('GET', '/cliente/app.js');
  check('cliente mostra taxa de serviço sem referência a painel/admin',
    r.text.includes('Taxa de serviço') && !/painel|\/admin/i.test(r.text));
  r = await req('GET', '/admin/');
  check('admin com noindex', r.status === 200 && /noindex/i.test(r.text));
  r = await req('GET', '/painel');
  check('/painel redireciona para /painel/', r.status === 302);
  r = await req('GET', '/cliente/assets/smash.jpg');
  check('foto do cardápio servida como arquivo estático', r.status === 200);
  r = await req('GET', '/cliente/app.js');
  {
    const ler3d = (f) => readFileSync(path.join(root, 'public/cliente/3d', f), 'utf8');
    const v = ler3d('vista.js'), pc = ler3d('pecas.js'), pr = ler3d('preparo.js'), cenas = readFileSync(path.join(root, 'public/cliente/cenas.js'), 'utf8');
    check('3D: módulos no próprio site, sem CDN, com volta para a montagem em imagem',
      ['base3d.js', 'comida.js', 'estudio.js', 'batatas.js'].every((f) => ler3d(f).length > 200) && ler3d('base3d.js').includes("import('./three-0.170.0.module.min.js')")
      && r.text.includes('emImagem(m)') && r.text.includes('carregar3d()') && ![v, pc, pr].some((t) => /https?:\/\/(?!www\.w3\.org)/.test(t)));
    const doCardapio = [...cenas.slice(cenas.indexOf('const PECAS = {'), cenas.indexOf('const SO_FRUTA')).matchAll(/(\w+): \{ n:/g)].map((m) => m[1]);
    const porcoes = [...cenas.slice(cenas.indexOf('const PORCOES = {'), cenas.indexOf('const PROTEINA')).matchAll(/(\w+): \[/g)].map((m) => m[1]);
    check('3D: todo ingrediente do cardápio tem modelo', doCardapio.length > 25 && doCardapio.every((k) => new RegExp(`\\b${k}: \\{ faz:`).test(pc)) && porcoes.every((k) => new RegExp(`\\b${k}: \\(\\) =>`).test(pc)), doCardapio.filter((k) => !new RegExp(`\\b${k}: \\{ faz:`).test(pc)).join() + porcoes.filter((k) => !new RegExp(`\\b${k}: \\(\\) =>`).test(pc)).join());
    check('3D: preparo por comida, pular com um toque e item salvo antes da animação',
      ['forno()', 'chapa()', 'fritadeira()', 'nevoa(', 'fazCaixa('].every((t) => pr.includes(t)) && r.text.includes('v.pular()') && r.text.indexOf('saveCart();\n    const v = state.productView') > 0);
  }
  check('produto sem foto ganha o retrato montado; a foto da loja tem prioridade',
    r.text.includes('data-retrato') && r.text.includes('m.cenaDoProduto(') && r.text.includes("/^upload:/.test(product.image || '') ? imageUrl(product.image)") && r.text.includes('fotoDeExemplo'));
  {
    const caixa = {}; caixa.window = caixa; vm.runInNewContext(readFileSync(path.join(root, 'public/painel/menu-parser.js'), 'utf8'), caixa);
    const ler = (t) => caixa.MenuParser.parseMenuText(t).categories;
    const resumo = (c) => c.map((k) => `${k.name}>${k.products.map((q) => `${q.name}=${q.priceCents}`).join(',')}`).join('|');
    let c = ler('PIZZAS\nP M G\nCalabresa 35,00 45,00 55,00\nMussarela 33,00 43,00 53,00');
    check('parser: preço por tamanho vira adicional com a diferença', resumo(c) === 'Pizzas>Calabresa=3500,Mussarela=3300'
      && c[0].products[0].addons.map((a) => `${a.name}${a.priceCents}`).join() === 'Tamanho Média1000,Tamanho Grande2000', JSON.stringify(c));
    c = ler('LANCHES\nX-Burger R$ 18,00\nX-Bacon R$ 25,00\nADICIONAIS\nOvo R$ 3,00\nBacon R$ 6,00\nBEBIDAS\nSuco R$ 9,00');
    check('parser: seção Adicionais vai para os lanches, não para bebidas', resumo(c) === 'Lanches>X-Burger=1800,X-Bacon=2500|Bebidas>Suco=900'
      && c[0].products[1].addons.length === 2 && c[1].products[0].addons.length === 0, JSON.stringify(c));
    c = ler('Bebidas\nRefrigerante\nR$ 7,00\nSuco Natural\nR$ 10,00\nBurgers\nBacon Lovers\nMuito bacon e cheddar\nR$ 29,90');
    check('parser: preço embaixo do nome', resumo(c) === 'Bebidas>Refrigerante=700,Suco Natural=1000|Burgers>Bacon Lovers=2990', JSON.stringify(c));
    c = ler('PORÇÕES\nBatata frita 28\nMandioca 26\nCalabresa 35');
    check('parser: preço sem centavos', resumo(c) === 'Porções>Batata frita=2800,Mandioca=2600,Calabresa=3500', JSON.stringify(c));
  }
  /* montagem do lanche com imagens dos ingredientes */
  const fonteMontagem = readFileSync(path.join(root, 'public/cliente/montagem.js'), 'utf8');
  const comoModulo = (t) => `data:text/javascript;base64,${Buffer.from(t).toString('base64')}`;
  const fonteCenas = readFileSync(path.join(root, 'public/cliente/cenas.js'), 'utf8');
  const cenas = await import(comoModulo(fonteCenas));
  const mont = await import(comoModulo(fonteMontagem.replace(/'\.\/cenas\.js[^']*'/, `'${comoModulo(fonteCenas)}'`)));
  const cena = (nome, forma, desc = '', op = {}) => mont.cenaDoProduto({ name: nome, description: desc, baseIngredients: op.base || [], builder: op.builder }, forma, op);
  const ks = (c) => c.itens.map((i) => i.k).sort().join();
  check('montagem: pizza mostra os ingredientes do sabor', ks(cena('Calabresa', 'pizza', 'Calabresa, cebola e mussarela')) === 'calabresa,cebola'
    && ks(cena('Portuguesa', 'pizza')) === 'azeitona,cebola,ervilha,ovo_cozido,presunto' && ks(cena('Marguerita', 'pizza', '', { base: ['molho de tomate', 'mussarela', 'tomate em rodelas', 'manjericão'] })) === 'manjericao,tomate'
    && cena('Chocolate com Morango', 'pizza').base === 'pz_doce' && cena('Monte sua pizza', 'pizza', '', { builder: true, nivel: 0, base: ['Massa', 'Molho de tomate', 'Mussarela'] }).base === 'pz_massa'
    && cena('Monte sua pizza', 'pizza', '', { builder: true, nivel: 0, base: ['Massa', 'Molho de tomate', 'Mussarela'] }).itens.length === 0);
  check('montagem: tirar ingrediente tira da pizza', !ks(cena('Calabresa', 'pizza', '', { base: ['calabresa', 'cebola'], tirados: new Set(['cebola']) })).includes('cebola'));
  check('montagem: açaí, prato, marmita, hot dog, porção e vitrine', cena('Açaí 500 ml', 'copo').base === 'ac_copo' && ks(cena('Açaí na tigela', 'tigela', 'banana, granola e leite condensado')) === 'banana,condensado,granola'
    && ks(cena('Prato feito', 'prato', 'arroz, feijão, fritas e bife')) === 'arroz,bife,feijao,fritas' && cena('Marmita de frango', 'marmita', 'arroz e feijão').base === 'pr_marmita'
    && cena('Hot dog', 'hotdog').base === 'hotdog' && cena('Batata frita', 'porcao').base === 'po_fritas' && cena('Pudim', 'sobremesa').base === 'sb_pudim' && cena('Mousse', 'sobremesa') === null);
  check('montagem: adicional sem imagem aparece escrito, não some', cena('Calabresa', 'pizza', '', { extras: [{ id: 1, nome: 'Aliche', qtd: 1 }] }).itens.some((i) => i.tipo === 'texto' && i.nome === 'Aliche'));
  check('montagem: lanche de frango não leva carne; recheio sem imagem usa a foto', !cena('Frango Crocante', 'lanche', 'frango empanado, queijo').itens.some((i) => mont.reconhecer(i.nome) === 'carne') && cena('Hambúrguer de soja', 'lanche') === null);
  for (const f of new Set([...fonteCenas.matchAll(/\b((?:pz|ac|pr|po|sb|su|mk|be|ms)_[a-z]+(?:_[a-z]+)*)(?=')/g)].map((m) => m[1]))) check(`imagem ${f} existe`, existsSync(path.join(root, `public/cliente/montagem/${f}.webp`)) && (f === 'pz_so_molho' || existsSync(path.join(root, `public/cliente/montagem/mini-${f}.webp`))));

  const reconhece = (n) => mont.reconhecer(n);
  check('montagem: reconhece os ingredientes que têm imagem',
    [['Pão brioche', 'pao'], ['smash de 90 g', 'carne'], ['Hambúrguer extra', 'carne'], ['Cheddar extra', 'queijo'], ['Queijo prato', 'prato'],
      ['Queijo extra', 'prato'], ['Muçarela', 'mussarela'], ['Bacon crocante', 'bacon'], ['Ovo frito', 'ovo'], ['X-Egg', 'ovo'], ['Alface', 'alface'], ['Presunto', 'presunto'], ['Picles', 'picles'], ['Tomate', 'tomate'], ['Frango empanado', 'empanado']]
      .every(([n, t]) => reconhece(n) === t));
  check('montagem: ingrediente sem imagem não vira outro parecido',
    ['Frango desfiado', 'Carne seca', 'Hambúrguer de soja', 'Povo'].every((n) => !reconhece(n)) && mont.reconhecerTodos('Alface e tomate').join() === 'alface,tomate');
  check('montagem: molho e creme vão para o potinho da cor certa',
    [['Molho barbecue', 'barbecue'], ['Maionese da casa', 'maionese'], ['Maionese verde', 'verde'], ['Molho extra', 'especial'], ['Molho da casa', 'especial'],
      ['Ketchup', 'ketchup'], ['Mostarda e mel', 'mostarda'], ['Cheddar cremoso', 'cheddar'], ['Catupiry', 'cremoso'], ['Geleia de pimenta', 'pimenta']]
      .every(([n, t]) => mont.reconhecerMolho(n) === t && mont.miniatura(n).includes(`mini-pote-${t}.webp`))
    && ['Cheddar extra', 'Bacon', 'Frango com catupiry', 'Calda de chocolate', 'Picles', 'Queijo extra'].every((n) => !mont.reconhecerMolho(n)));
  for (const f of ['montagem.js', ...['maionese', 'barbecue', 'ketchup', 'mostarda', 'especial', 'verde', 'cheddar', 'cremoso', 'pimenta'].flatMap((n) => [`montagem/pote-${n}.webp`, `montagem/mini-pote-${n}.webp`]), 'assets/monte-hamburgueria.webp', ...['base', 'topo', 'carne', 'carne2', 'queijo', 'queijo2', 'prato', 'prato2', 'mussarela', 'mussarela2', 'bacon', 'bacon2', 'alface', 'alface2', 'ovo'].map((n) => `montagem/${n}.webp`),
    ...['base', 'carne', 'queijo', 'prato', 'mussarela', 'bacon', 'alface', 'ovo'].map((n) => `montagem/mini-${n}.webp`)]) {
    const resposta = await fetch(`${BASE}/cliente/${f}`);
    check(`montagem: ${f} servido`, resposta.status === 200); await resposta.arrayBuffer();
  }
  r = await req('GET', '/cliente/app.js');
  check('montagem: carga preguiçosa, forma pelo nome do produto e foto quando não há montagem',
    r.text.includes('carregarMontagem') && r.text.includes('formaDaComida') && r.text.includes('formaDoProduto')
    && r.text.includes('product-photo') && r.text.includes('imageUrl(product.image)') && !/comida3d|three/.test(r.text));
  check('tamanho é escolha única: não se repete na lista de adicionais', r.text.includes('!itensTamanho.includes(a)') && r.text.includes('gradeIngredientes(soltos)'));
  check('adicionais: lista desenhada ao abrir, com e sem etapas',
    /desenharTamTopo\(\);\s+if \(montarPorEtapas\) desenharMontador\(\);\s+else desenharGradeSimples\(\);\s+document/.test(r.text));
  check('montador: etapas por nicho com adicionais reais mapeados por palavra-chave',
    r.text.includes('ETAPAS_POR_SEGMENTO') && r.text.includes('etapaDoAdicional')
    && r.text.includes("titulo: 'Pão'") && r.text.includes("titulo: 'Carne'")
    && r.text.includes("titulo: 'Queijo'") && r.text.includes("titulo: 'Molho'")
    && r.text.includes("titulo: 'Tamanho'") && r.text.includes("titulo: 'Molho'")
    && r.text.includes("titulo: 'Carnes'") && r.text.includes("titulo: 'Vegetais'")
    && r.text.includes("titulo: 'Finalizar'")
    && r.text.includes("titulo: 'Coberturas'") && r.text.includes("titulo: 'Caldas'")
    && r.text.includes("titulo: 'Prato'") && r.text.includes("titulo: 'Acompanhamentos'")
    && r.text.includes('etapasDoProduto') && r.text.includes('montarPorEtapas'));
  check('montador: navegar/voltar etapa, preco ao vivo, revisao e sugestoes',
    r.text.includes('data-etapa') && r.text.includes('data-nav')
    && r.text.includes('montador-total') && r.text.includes('Revisar montagem')
    && r.text.includes('sugestoesAcompanhamento') && r.text.includes('data-sugestao')
    && r.text.includes('Math.min(addon.maxQty'));
  check('montador premium: titulo, pilulas com contador, circulos com foto, tamanho P/M/G',
    r.text.includes('tituloDoProduto') && r.text.includes('produto-tela')
    && r.text.includes('chip-contador') && r.text.includes('circuloIngrediente')
    && r.text.includes('ing-circulo') && r.text.includes('fotoIngrediente')
    && r.text.includes('pilulaTamanho') && r.text.includes('data-tamanho')
    && r.text.includes('produto-rodape'));
  r = await req('GET', '/cliente/style.css');
  check('montador: página escura com tom por categoria, grade de circulos, botao grande',
    r.text.includes('--fundo: #101013') && r.text.includes('.bloco-goiaba') && !r.text.includes('#0a1430') && r.text.includes('.ing-grade')
    && r.text.includes('.tam-pilula') && r.text.includes('.produto-add')
    && !r.text.includes('#e7e7ea'));
  r = await req('GET', '/cliente/app.js');
  check('montador reel: massa crua, molho em espiral, queijo ralado, tamanho no topo, progresso',
    r.text.includes('ehProdutoMontador') && r.text.includes('circuloVirtual')
    && r.text.includes('tam-topo') && r.text.includes('montador-progresso')
    && r.text.includes('sincronizarMontagem'));
  r = await req('GET', '/cliente/index.html');
  check('cliente: index referencia app/style na versao nova', r.status === 200
    && /\/cliente\/app\.js\?v=2026122\d[a-z]/.test(r.text) && /\/cliente\/style\.css\?v=2026122\d[a-z]/.test(r.text));
  r = await req('GET', '/loja/teste-01/avaliar/TEST-0010');
  check('página de avaliação abre pelo link do cliente', r.status === 200 && r.text.includes('Cardápio Digital'));


  /* ingredientes base: dono cadastra o que ja vem, cliente exclui e
     adiciona, pedido e WhatsApp levam remocoes + adicionais */
  {
    const parserSandbox2 = {};
    vm.runInNewContext(readFileSync(path.join(root, 'public', 'painel', 'menu-parser.js'), 'utf8'), parserSandbox2);
    const parsed = parserSandbox2.MenuParser.parseMenuText([
      'PIZZAS TRADICIONAIS (MÉDIA 6 FATIAS)',
      'Calabresa - Calabresa, cebola e mussarela R$ 45,00',
      'PIZZAS ESPECIAIS (MÉDIA 6 FATIAS)',
      '4 Queijos - Mussarela e provolone R$ 52,00',
      'PIZZAS DOCES (MÉDIA 6 FATIAS)',
      'Chocolate - Chocolate e granulado R$ 48,00',
      'BEBIDAS',
      'Refrigerante lata 350 ml R$ 6,00',
    ].join('\n'));
    check('parser: titulo de categoria com parenteses vira categoria sem o parenteses',
      parsed.categories.map((c) => c.name).join('|') === 'Pizzas Tradicionais|Pizzas Especiais|Pizzas Doces|Bebidas',
      JSON.stringify(parsed.categories.map((c) => c.name)));

    r = await req('GET', `/api/owner/${testeId}/products`, { cookie: ownerCookie });
    const catTeste = r.data.categories[0];
    r = await req('POST', `/api/owner/${testeId}/products`, {
      cookie: ownerCookie,
      body: {
        categoryId: catTeste.id, name: 'Pizza de Calabresa', description: 'Calabresa, cebola e mussarela',
        priceCents: 4500, image: '', modelKind: 'plate', available: true,
        baseIngredients: ['Massa', 'Molho de tomate', 'Mussarela', 'Calabresa', 'Cebola'],
        addons: [{ name: 'Catupiry', priceCents: 600, maxQty: 5 }],
      },
    });
    check('dono cadastra produto com o que ja vem', r.status === 201, JSON.stringify(r.data));
    const pizzaId = r.data.id;
    r = await req('GET', '/api/stores/teste-01/menu');
    const pizza = r.data.categories.flatMap((c) => c.products).find((x) => x.id === pizzaId);
    check('cardapio do cliente recebe ingredientes base',
      !!pizza && pizza.baseIngredients.join('|') === 'Massa|Molho de tomate|Mussarela|Calabresa|Cebola',
      JSON.stringify(pizza && pizza.baseIngredients));
    const catupiry = pizza.addons.find((a) => a.name === 'Catupiry');
    const callsAntes = metaCalls.length;
    r = await req('POST', '/api/stores/teste-01/orders', {
      body: {
        customerName: 'Cliente Base', customerWhatsapp: '11999998888', fulfillment: 'retirada',
        paymentMethod: 'dinheiro', note: 'capricha no catupiry',
        items: [{
          productId: pizzaId, qty: 1, note: 'ponto da massa crocante',
          removedIngredients: ['Cebola', 'IngredienteInventado'],
          addons: [{ addonId: catupiry.id, qty: 1 }],
        }],
      },
    });
    check('pedido com remocao + adicional recalcula preco e taxa R$ 0,99',
      r.status === 201 && r.data.order.totalCents === 4500 + 600 + 99
      && r.data.order.items[0].removedIngredients.join('|') === 'Cebola',
      JSON.stringify(r.data.order && r.data.order.items));
    const formNovo = metaCalls.slice(callsAntes)
      .map((c) => JSON.stringify(c.body)).join(' ');
    check('WhatsApp leva sem cebola, adicional e observacao',
      formNovo.includes('sem: Cebola') && formNovo.includes('Catupiry')
      && formNovo.includes('ponto da massa crocante'), formNovo.slice(0, 300));
    r = await req('GET', '/cliente/app.js');
    check('cliente: o que ja vem com excluir e remocoes no pedido',
      r.text.includes('O que já vem') && r.text.includes('data-base-ingrediente')
      && r.text.includes('removedIngredients'));
    r = await req('GET', '/painel/app.js');
    check('painel: campo o que ja vem no produto',
      r.text.includes('O que já vem no produto') && r.text.includes('pfBase'));
    r = await req('GET', '/cliente/app.js');
    check('montagem: ingredientes base montam e excluem no visual',
      r.text.includes('tirados: removidos'));
  }


  /* montador automatico: loja real sem produto "monte" ganha a entrada
     no topo do cardapio publico, com adicionais reais da loja (uniao)
     e preco base = menor produto do segmento; pedido recalculado. */
  {
    r = await req('GET', '/api/stores/brasa-burger/menu');
    const monte = r.data.categories[0].products[0];
    check('montador automatico no topo do cardapio (hamburgueria)',
      r.data.categories[0].name === 'Monte do seu jeito' && monte.id === 'monte'
      && monte.name === 'Monte seu lanche' && monte.builder === true
      && monte.addons.length > 0 && monte.addons.every((a) => typeof a.id === 'number'),
      JSON.stringify(r.data.categories[0]).slice(0, 300));
    const monteAddon = monte.addons[0];
    r = await req('POST', '/api/stores/brasa-burger/orders', {
      body: {
        customerName: 'Cliente Monte', customerWhatsapp: '11999998888', fulfillment: 'retirada',
        paymentMethod: 'dinheiro',
        items: [{ productId: 'monte', qty: 1, addons: [{ addonId: monteAddon.id, qty: 1 }] }],
      },
    });
    check('pedido do montador recalcula base + adicional real + taxa',
      r.status === 201 && r.data.order.items[0].productName === 'Monte seu lanche'
      && r.data.order.totalCents === monte.priceCents + monteAddon.priceCents + 99,
      JSON.stringify(r.data).slice(0, 300));
    r = await req('POST', '/api/stores/brasa-burger/orders', {
      body: {
        customerName: 'Cliente Monte', customerWhatsapp: '11999998888', fulfillment: 'retirada',
        paymentMethod: 'dinheiro',
        items: [{ productId: 'monte', qty: 1, addons: [{ addonId: 'livre:calabresa', qty: 1 }] }],
      },
    });
    check('montador com adicional inventado e recusado', r.status === 400 && r.data.code === 'addon_invalid');

    /* pizzaria sem nenhum adicional: coberturas padrao incluidas (0),
       escolha nomeada no pedido, sem preco inventado */
    r = await req('POST', '/api/stores/register', {
      body: { name: 'Pizza Sem Adicional', slug: 'pizza-sem-adicional', kind: 'pizzaria', whatsapp: '(11) 96666-1111', password: 'pizza123' },
    });
    const semCookie = cookieOf(r, 'session');
    const semId = r.data.store.id;
    r = await req('GET', `/api/owner/${semId}/categories`, { cookie: semCookie });
    const semCat = r.data.categories[0].id;
    await req('POST', `/api/owner/${semId}/products`, {
      cookie: semCookie,
      body: { categoryId: semCat, name: 'Mussarela', description: 'Mussarela, tomate e orégano', priceCents: 4500, addons: [] },
    });
    r = await req('GET', '/api/stores/pizza-sem-adicional/menu');
    const montePizza = r.data.categories[0].products[0];
    check('pizzaria sem adicionais ganha Monte sua pizza com coberturas incluidas',
      montePizza.name === 'Monte sua pizza' && montePizza.priceCents === 4500
      && montePizza.addons.length >= 10
      && montePizza.addons.every((a) => a.priceCents === 0 && String(a.id).startsWith('livre:')),
      JSON.stringify(montePizza).slice(0, 300));
    const calabresaLivre = montePizza.addons.find((a) => a.name === 'Calabresa');
    r = await req('POST', '/api/stores/pizza-sem-adicional/orders', {
      body: {
        customerName: 'Cliente Monte', customerWhatsapp: '11999998888', fulfillment: 'retirada',
        paymentMethod: 'dinheiro',
        items: [{ productId: 'monte', qty: 1, removedIngredients: ['Mussarela'], addons: [{ addonId: calabresaLivre.id, qty: 1 }] }],
      },
    });
    check('pedido monte sem adicionais: cobertura incluida nomeada, total so base + taxa',
      r.status === 201 && r.data.order.totalCents === 4500 + 99
      && r.data.order.items[0].addons[0].name === 'Calabresa'
      && r.data.order.items[0].removedIngredients.join('|') === 'Mussarela',
      JSON.stringify(r.data).slice(0, 300));
    r = await req('GET', `/api/owner/${semId}/products`, { cookie: semCookie });
    check('montador automatico nao polui o painel do dono',
      !r.data.categories.flatMap((c) => c.products).some((x) => x.id === 'monte'));
  }

  /* loja que vende lanche e pizza: um não contamina o outro */
  {
    r = await req('POST', '/api/stores/register', {
      body: { name: 'Lanches e Pizzas', slug: 'mista', kind: 'hamburgueria', whatsapp: '(11) 96666-1111', password: 'mista12345' },
    });
    const ck = cookieOf(r, 'session'); const mid = r.data.store.id;
    r = await req('GET', `/api/owner/${mid}/categories`, { cookie: ck }); const cat = r.data.categories[0].id;
    r = await req('POST', `/api/owner/${mid}/categories`, { cookie: ck, body: { name: 'Sabores' } });
    r = await req('GET', `/api/owner/${mid}/categories`, { cookie: ck }); const sab = r.data.categories.find((c) => c.name === 'Sabores').id;
    const tam = [{ name: 'Tamanho Média', priceCents: 1000, maxQty: 1 }, { name: 'Tamanho Grande', priceCents: 2000, maxQty: 1 }];
    const por = (categoryId, name, priceCents, addons = []) => req('POST', `/api/owner/${mid}/products`, { cookie: ck, body: { categoryId, name, description: '', priceCents, addons } });
    await por(sab, 'Marguerita', 4500, tam); await por(sab, 'Calabresa', 1500, tam); await por(cat, 'Lanchinho', 259000);
    r = await req('GET', '/api/stores/mista/menu');
    check('loja mista: só pizza e lanche com preço absurdo não geram "Monte seu lanche"', !r.data.categories.some((c) => c.id === 'monte'), JSON.stringify(r.data.categories[0]).slice(0, 200));
    check('loja mista: sabor de pizza é reconhecido em hamburgueria',
      r.data.categories.find((c) => c.name === 'Sabores').products.every((p) => p.foodKind === 'pizza'));
    await por(cat, 'X-Salada', 2200, [{ name: 'Bacon', priceCents: 500, maxQty: 2 }]); await por(cat, 'Batata frita', 900, [{ name: 'Queijo ralado', priceCents: 300, maxQty: 1 }]);
    r = await req('GET', '/api/stores/mista/menu'); const m = r.data.categories[0].products[0];
    check('loja mista: "Monte seu lanche" usa preço e adicionais só de lanche',
      m.id === 'monte' && m.priceCents === 2200 && m.addons.map((a) => a.name).join() === 'Bacon', JSON.stringify(m).slice(0, 300));
    r = await req('POST', '/api/stores/mista/orders', { body: { customerName: 'Ana', customerWhatsapp: '11999998888', fulfillment: 'retirada', paymentMethod: 'dinheiro',
      items: [{ productId: 'monte', qty: 1, addons: [{ addonId: m.addons[0].id, qty: 2 }] }] } });
    check('loja mista: pedido do montador cobra o mesmo preço mostrado', r.status === 201 && r.data.order.totalCents === 2200 + 1000 + 99, JSON.stringify(r.data).slice(0, 200));
  }

  /* bootstrap completo: banco zerado (sem migrations) cria tabelas + lojas */
  await stopWorker();
  rmSync(path.join(root, '.wrangler', 'state'), { recursive: true, force: true });
  await startWorker();
  r = await req('GET', '/api/stores');
  check('primeira abertura cria tabelas e lojas de exemplo sozinha', r.data.stores.length === 2, JSON.stringify(r.data));
  r = await req('GET', '/api/stores/brasa-burger/menu');
  check('cardápio funciona após o bootstrap (com colunas de personalização)',
    r.status === 200 && r.data.store.slug === 'brasa-burger' && r.data.store.theme === 'atual'
    && r.data.store.productLayout === 'lista' && r.data.store.logoUrl === null && r.data.store.isOpen === true);
  r = await req('POST', '/api/auth/login', { body: { slug: 'teste-01', password: 'teste00' } });
  const bootCookie = cookieOf(r, 'session');
  const bootTesteId = r.data.store?.id;
  check('bootstrap: login de demonstração teste.01/teste00', r.status === 200 && !!bootCookie, JSON.stringify(r.data));
  r = await req('GET', '/api/owner/store/settings', { cookie: bootCookie });
  check('bootstrap: tema da dashboard padrão escuro/laranja sem migration',
    r.status === 200 && r.data.settings.dashboardTheme === 'escuro'
    && r.data.settings.dashboardAccent === '#ff7a1a', JSON.stringify(r.data.settings));
  r = await req('GET', `/api/owner/${bootTesteId}/finance`, { cookie: bootCookie });
  check('bootstrap: financeiro [demo] presente sem migration',
    r.data.summary.expensesCents === 680000 && r.data.previous.expensesCents === 635000
    && r.data.summary.serviceFeesCents >= 594,
    JSON.stringify(r.data.summary));
  r = await req('GET', '/');
  check('bootstrap: portal na raiz', r.status === 200 && r.text.includes('Criar conta'));
} finally {
  await stopWorker();
  fakeAsaas.close();
  fakeMeta.close();
}

console.log(`\nResultado: ${passed} passaram, ${failed} falharam.`);
process.exit(failed ? 1 : 0);
