/**
 * Leitura avançada de cardápio por foto (Workers AI, modelo de visão).
 *
 * Por que existe: cardápio de pizzaria em duas colunas quebra o OCR simples
 * (Tesseract no navegador) — ele mistura as colunas, gera nomes com lixo e
 * preços absurdos (ex.: "Presunto R$ 500,00"). O modelo de visão lê a foto
 * respeitando colunas/seções e devolve JSON estruturado; o painel então
 * importa pelo fluxo existente (POST /api/owner/menu/import), que continua
 * com as proteções anti-bugado no servidor (preço suspeito e nome com lixo
 * não sobem). Se a visão estiver indisponível, o painel cai para o OCR.
 *
 * Modelos: gemma-4-26b-a4b-it e, de reserva, llama-3.2-11b-vision-instruct
 * (Workers AI). As notas de licença abaixo valem só para o de reserva.
 * - Plano gratuito: 10.000 neurons/dia na conta (sem cartão). Estourou o
 *   limite do dia, a chamada falha e o endpoint responde 503
 *   `vision_limit` — o painel usa a leitura simples (OCR).
 * - A Meta exige aceitar a licença do modelo UMA vez por conta antes do
 *   primeiro uso (requisição inicial com prompt "agree"). A dona da
 *   plataforma autorizou explicitamente esse aceite em 2026-12-22, então
 *   o endpoint (src/api.js) envia o "agree" uma vez se a leitura falhar
 *   por licença pendente e repete a leitura; se ainda falhar, responde
 *   503 `vision_license_needed` e o painel usa a leitura simples.
 *
 * REGRA DE TAMANHOS (tabela "Tamanhos e Preços" por categoria):
 * quando a categoria tem preços por tamanho (ex.: Tradicionais — Pequena
 * R$ 35, Média R$ 45, Grande R$ 55), cada sabor vira UM produto com
 * priceCents do MENOR tamanho e adicionais de tamanho com a DIFERENÇA
 * (ex.: addon "Tamanho Média" +1000, "Tamanho Grande" +2000, maxQty 1).
 * Assim o preço continua exato no servidor: menor tamanho + adicional de
 * tamanho = preço daquele tamanho, sem inventar produto por tamanho.
 *
 * Seção "Adicionais": os adicionais da foto são anexados como addons aos
 * produtos das categorias principais (pizzas, lanches, pratos), nunca a
 * bebidas/doces; sem categoria principal clara, anexa a todos exceto
 * bebidas.
 *
 * Este módulo é puro (sem env/rede) para ser testável em Node:
 * `parseVisionMenu(texto)` normaliza a resposta do modelo.
 */

export const VISION_MODEL = '@cf/meta/llama-3.2-11b-vision-instruct';
/* Primeira opção: modelo mais novo, com leitura de imagem e sem o aceite
   de licença da Meta. O llama acima continua como reserva. */
export const VISION_MODEL_PRINCIPAL = '@cf/google/gemma-4-26b-a4b-it';

/* Texto da resposta nos formatos que o Workers AI devolve:
   { response }, { result: { response } } ou { choices: [{ message }] }. */
export function visionText(response) {
  if (typeof response === 'string' || !response) return response;
  const r = response.result && typeof response.result === 'object' ? response.result : response;
  const choice = Array.isArray(r.choices) && r.choices[0];
  if (choice) return (choice.message && choice.message.content) ?? choice.text ?? '';
  return r.response ?? r;
}

/* Pedidos na ordem em que são tentados. A documentação do Workers AI
   marca o campo "image" solto como obsoleto: a imagem vai dentro da
   mensagem (image_url). O formato antigo fica só como último recurso. */
export function visionRequests(dataUrl) {
  const messages = [{ role: 'user', content: [
    { type: 'text', text: MENU_VISION_PROMPT },
    { type: 'image_url', image_url: { url: dataUrl } },
  ] }];
  return [
    { name: 'gemma', model: VISION_MODEL_PRINCIPAL, input: { messages, max_tokens: 8192, temperature: 0, chat_template_kwargs: { enable_thinking: false } } },
    { name: 'llama', model: VISION_MODEL, needsLicense: true, input: { messages, max_tokens: 4096, temperature: 0 } },
    { name: 'llama-formato-antigo', model: VISION_MODEL, needsLicense: true, input: { messages: [{ role: 'user', content: MENU_VISION_PROMPT }], image: dataUrl, max_tokens: 4096, temperature: 0 } },
  ];
}

export const MENU_VISION_PROMPT = `Você lê a foto de um cardápio de restaurante/pizzaria/lanchonete brasileiro e devolve os itens estruturados.

REGRAS OBRIGATÓRIAS:
1. Leia SOMENTE o que está escrito na imagem. Nunca invente produto, preço, descrição ou adicional. Se um trecho estiver ilegível, omita o item em vez de chutar.
2. Respeite as COLUNAS e SEÇÕES do cardápio: item da coluna da esquerda não se mistura com preço ou descrição da coluna da direita. Cada produto fica na sua categoria/seção.
3. Preços sempre em CENTAVOS, como número inteiro: R$ 35,00 vira 3500; R$ 45,90 vira 4590; R$ 6 vira 600.
4. Item sem preço legível na foto: priceCents = null. Nunca estime preço.
5. Nome do produto limpo, sem preço, sem "R$" e sem símbolos de leitura. Descrição só com os ingredientes/descrição do item, sem preço dentro dela; sem descrição legível, use "".
6. TAMANHOS: se houver tabela de tamanhos e preços por categoria (ex.: Tradicionais Pequena R$ 35, Média R$ 45, Grande R$ 55), crie UM produto por sabor com priceCents do MENOR tamanho e adicionais de tamanho com a DIFERENÇA de preço: {"name":"Tamanho Média","priceCents":1000,"maxQty":1} e {"name":"Tamanho Grande","priceCents":2000,"maxQty":1}. Não crie um produto separado por tamanho e não repita o preço cheio no adicional.
7. ADICIONAIS: se houver uma seção de adicionais/extras com preços, anexe cada adicional como addon (com o preço dele em centavos) aos produtos das categorias principais (pizzas, lanches, pratos principais). NÃO anexe adicionais a bebidas nem a doces/sobremesas. Se não houver categoria principal clara, anexe a todos os produtos exceto bebidas. Adicional sem preço legível: priceCents = null.
8. maxQty: 1, exceto quando a foto disser um limite (ex.: "até 3"), aí use esse número.
9. Não inclua telefone, endereço, horário, taxa de entrega nem promoções como produtos.

Responda SÓ com JSON válido, sem texto antes ou depois, sem cercas de markdown, exatamente neste formato:
{"categories":[{"name":"Nome da categoria","products":[{"name":"Nome do produto","description":"ingredientes ou descrição","priceCents":3500,"addons":[{"name":"Nome do adicional","priceCents":500,"maxQty":1}]}]}]}`;

/* Alias curto (o endpoint usa MENU_VISION_PROMPT). */
export const prompt = MENU_VISION_PROMPT;

const MAX_CATEGORIES = 50;
const MAX_PRODUCTS_PER_CATEGORY = 200;
const MAX_ADDONS_PER_PRODUCT = 30;
const MAX_TOTAL_PRODUCTS = 500;

function cleanText(value, max) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function nameKey(name) {
  return String(name || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

/* priceCents inteiro ou null. Aceita número (centavos, como pedido no
   prompt) e, por robustez, string de preço ("R$ 35,00", "35.00", "3500").
   Negativo, vazio ou ilegível vira null — nunca inventa preço. Preço alto
   NÃO é descartado aqui: quem barra preço suspeito é o servidor na
   importação (skippedSuspect), para o item aparecer no resumo. */
function normalizePriceCents(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return null;
    return Math.round(value);
  }
  if (typeof value === 'string') {
    const s = value.replace(/R\$\s*/i, '').trim();
    const reais = /^(\d{1,6})[.,](\d{2})$/.exec(s);
    if (reais) return Number(reais[1]) * 100 + Number(reais[2]);
    if (/^\d{1,9}$/.test(s)) return Number(s);
    return null;
  }
  return null;
}

function normalizeMaxQty(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return 1;
  return Math.min(20, n);
}

function normalizeAddons(addonsIn) {
  if (!Array.isArray(addonsIn)) return [];
  const addons = [];
  const seen = new Set();
  for (const addonIn of addonsIn) {
    if (addons.length >= MAX_ADDONS_PER_PRODUCT) break;
    const name = cleanText(addonIn && addonIn.name, 60);
    if (!name) continue;
    const key = nameKey(name);
    if (seen.has(key)) continue;
    seen.add(key);
    addons.push({
      name,
      priceCents: normalizePriceCents(addonIn.priceCents),
      maxQty: normalizeMaxQty(addonIn.maxQty),
    });
  }
  return addons;
}

/* Extrai o objeto JSON da resposta do modelo mesmo com cercas de markdown
   (```json ... ```) ou texto ao redor. Sem JSON aproveitável, devolve
   null — quem chama trata como leitura indisponível, sem inventar itens. */
function extractJson(text) {
  if (text && typeof text === 'object') return text;
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const unfenced = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
  for (const candidate of [unfenced, raw]) {
    try { return JSON.parse(candidate); } catch { /* tenta recortar abaixo */ }
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try { return JSON.parse(candidate.slice(start, end + 1)); } catch { /* próximo */ }
    }
  }
  return null;
}

/**
 * Normaliza a resposta do modelo de visão para o formato da importação:
 * { categories: [{ name, products: [{ name, description, priceCents,
 * addons: [{ name, priceCents, maxQty }] }] }] }
 * priceCents é inteiro ou null. Categorias repetidas são mescladas,
 * itens sem nome são descartados e os limites da importação são
 * respeitados. Resposta ilegível devolve { categories: [] }.
 */
export function parseVisionMenu(text) {
  const data = extractJson(text);
  const categoriesIn = Array.isArray(data)
    ? data
    : (data && Array.isArray(data.categories) ? data.categories : null);
  if (!categoriesIn) return { categories: [] };

  const categories = [];
  const byKey = new Map();
  let totalProducts = 0;
  for (const catIn of categoriesIn) {
    if (categories.length >= MAX_CATEGORIES && !byKey.has(nameKey(catIn && catIn.name))) continue;
    const catName = cleanText(catIn && catIn.name, 60);
    if (!catName) continue;
    const productsIn = Array.isArray(catIn.products) ? catIn.products : [];
    let category = byKey.get(nameKey(catName));
    if (!category) {
      category = { name: catName, products: [] };
      byKey.set(nameKey(catName), category);
      categories.push(category);
    }
    for (const prodIn of productsIn) {
      if (totalProducts >= MAX_TOTAL_PRODUCTS) break;
      if (category.products.length >= MAX_PRODUCTS_PER_CATEGORY) break;
      const name = cleanText(prodIn && prodIn.name, 80);
      if (!name) continue;
      category.products.push({
        name,
        description: cleanText(prodIn.description, 300),
        priceCents: normalizePriceCents(prodIn.priceCents),
        addons: normalizeAddons(prodIn.addons),
      });
      totalProducts++;
    }
  }
  return { categories: categories.filter((cat) => cat.products.length) };
}
