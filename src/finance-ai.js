'use strict';
/**
 * "Pergunte ao financeiro" — análise automática e determinística dos dados
 * da própria loja. NÃO é um modelo de linguagem e não usa chave externa:
 * interpreta a pergunta por palavras-chave e responde com os números reais
 * do financeiro (resumos mensais calculados no servidor). Sem dados, diz
 * isso com honestidade em vez de inventar valor.
 *
 * Função pura: recebe { question, currentMonth: 'YYYY-MM',
 * summaries: { 'YYYY-MM': summary }, lowStock: [{name, qty, unit, minQty}] }
 * e devolve { answer, intent, data, suggestions }.
 */
const MONTH_NAMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const SUGGESTIONS = [
  'Gastei a mais neste mês do que no mês passado?',
  'Qual foi meu maior gasto neste mês?',
  'Quanto faturei neste mês?',
  'Qual foi o lucro deste mês?',
  'Qual é o ticket médio?',
  'Quantos pedidos tive neste mês?',
  'Quanto paguei de taxas de serviço?',
  'Qual o produto mais vendido?',
  'Resumo do mês',
  'O que está com estoque baixo?',
];

function money(cents) {
  return (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
function normalize(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
function monthLabel(month) {
  const [y, m] = month.split('-').map(Number);
  return `${MONTH_NAMES[m - 1]} de ${y}`;
}
function pct(delta, base) {
  if (!base) return null;
  const v = (delta / Math.abs(base)) * 100;
  return `${v >= 0 ? '+' : ''}${v.toFixed(1).replace('.', ',')}%`;
}
function emptySummary(month) {
  return {
    month, ordersRevenueCents: 0, tabsRevenueCents: 0, manualIncomeCents: 0,
    revenueCents: 0, serviceFeesCents: 0, deliveryFeesCents: 0, expensesCents: 0,
    expensesByCategory: [], resultCents: 0, ordersCount: 0, tabsCount: 0,
    salesCount: 0, avgTicketCents: 0, topProducts: [],
  };
}

/** Mês nomeado na pergunta ("dezembro", "novembro de 2025") ou null. */
function namedMonth(q, currentMonth) {
  const plain = MONTH_NAMES.map((n) => normalize(n));
  for (let i = 0; i < 12; i++) {
    if (new RegExp(`\\b${plain[i]}\\b`).test(q)) {
      const yearMatch = q.match(/\b(20\d{2})\b/);
      const [cy, cm] = currentMonth.split('-').map(Number);
      let year = yearMatch ? Number(yearMatch[1]) : cy;
      // Sem ano: mês futuro em relação a hoje é o do ano passado
      // (em janeiro, "dezembro" é dezembro passado).
      if (!yearMatch && i + 1 > cm) year = cy - 1;
      return `${year}-${String(i + 1).padStart(2, '0')}`;
    }
  }
  return null;
}

function categoryMap(summary) {
  const map = new Map();
  for (const c of summary.expensesByCategory || []) map.set(c.category, c.totalCents);
  return map;
}

function answerFinanceQuestion(input) {
  const question = String(input.question || '');
  const q = normalize(question);
  const currentMonth = input.currentMonth;
  const summaries = input.summaries || {};
  const lowStock = Array.isArray(input.lowStock) ? input.lowStock : [];
  const get = (month) => summaries[month] || emptySummary(month);
  const named = namedMonth(q, currentMonth);
  const previousMonth = shiftMonth(currentMonth, -1);
  // Mês-alvo das perguntas simples: nomeado, "mês passado" ou o atual.
  const targetMonth = named || (q.includes('mes passado') ? previousMonth : currentMonth);
  const target = get(targetMonth);
  const reply = (intent, answer, data) => ({ answer, intent, data: data || {}, suggestions: SUGGESTIONS });

  // --- estoque baixo ---
  if (/estoque|acabando|faltando|reposicao|repor/.test(q)) {
    if (!lowStock.length) {
      return reply('estoque_baixo',
        'Nenhum item está no nível mínimo ou abaixo dele no estoque agora. Quando algo baixar, eu aviso aqui.',
        { lowStock: [] });
    }
    const list = lowStock.map((i) => `${i.name}: ${i.qty} ${i.unit || 'un'} (mínimo ${i.minQty})`).join('; ');
    return reply('estoque_baixo',
      `Estão com estoque baixo ${lowStock.length} item(ns): ${list}. Você pode enviar os itens baixos para a lista de mercado na aba Estoque.`,
      { lowStock });
  }

  // --- comparativo de gastos (mês atual x mês passado / mês nomeado) ---
  const isCompare = /gast/.test(q) && (/mais|menos|compar|diferenca|versus|\bvs\b|mes passado/.test(q) || !!named);
  if (isCompare) {
    const compareMonth = named && named !== currentMonth ? named : previousMonth;
    const cur = get(currentMonth);
    const prev = get(compareMonth);
    const delta = cur.expensesCents - prev.expensesCents;
    const curCats = categoryMap(cur);
    const prevCats = categoryMap(prev);
    const categories = [...new Set([...curCats.keys(), ...prevCats.keys()])]
      .map((category) => ({
        category,
        currentCents: curCats.get(category) || 0,
        previousCents: prevCats.get(category) || 0,
        deltaCents: (curCats.get(category) || 0) - (prevCats.get(category) || 0),
      }))
      .sort((a, b) => Math.abs(b.deltaCents) - Math.abs(a.deltaCents));
    const data = {
      month: currentMonth, compareMonth,
      currentExpensesCents: cur.expensesCents, previousExpensesCents: prev.expensesCents,
      deltaCents: delta, deltaPct: prev.expensesCents ? Math.round((delta / prev.expensesCents) * 1000) / 10 : null,
      categories,
    };
    if (!cur.expensesCents && !prev.expensesCents) {
      return reply('comparativo_gastos',
        `Ainda não há despesas lançadas em ${monthLabel(currentMonth)} nem em ${monthLabel(compareMonth)}, então não consigo comparar. Lance as despesas na aba Financeiro e pergunte de novo.`,
        data);
    }
    const direction = delta > 0 ? `${money(delta)} a mais` : delta < 0 ? `${money(-delta)} a menos` : 'o mesmo valor';
    const pctText = pct(delta, prev.expensesCents);
    const top = categories.filter((c) => c.deltaCents !== 0).slice(0, 3)
      .map((c) => `${c.category}: ${money(c.currentCents)} (antes ${money(c.previousCents)}, ${c.deltaCents > 0 ? '+' : '−'}${money(Math.abs(c.deltaCents))})`)
      .join('; ');
    return reply('comparativo_gastos',
      `Em ${monthLabel(currentMonth)} você gastou ${money(cur.expensesCents)} em despesas, contra ${money(prev.expensesCents)} em ${monthLabel(compareMonth)} — ${direction}${pctText ? ` (${pctText})` : ''}.` +
      (top ? ` Categorias que mais variaram: ${top}.` : ' Nenhuma categoria variou.'),
      data);
  }

  // --- maior gasto / categoria ---
  if (/(maior|mais).*(gasto|categoria|despesa)|onde (eu )?gastei|gastei mais (em|com)/.test(q)) {
    const cats = target.expensesByCategory || [];
    if (!cats.length || !target.expensesCents) {
      return reply('maior_gasto',
        `Ainda não há despesas lançadas em ${monthLabel(targetMonth)}, então não há maior gasto para mostrar.`,
        { month: targetMonth, expensesCents: target.expensesCents, topCategory: null });
    }
    const top = [...cats].sort((a, b) => b.totalCents - a.totalCents)[0];
    const share = pct(top.totalCents, target.expensesCents);
    return reply('maior_gasto',
      `Seu maior gasto em ${monthLabel(targetMonth)} foi com ${top.category}: ${money(top.totalCents)} em ${top.count} lançamento(s)${share ? `, ${share.replace('+', '')} das despesas do mês` : ''}. Total de despesas do mês: ${money(target.expensesCents)}.`,
      { month: targetMonth, expensesCents: target.expensesCents, topCategory: top });
  }

  // --- taxas de serviço ---
  if (/taxa/.test(q)) {
    return reply('taxas_servico',
      target.serviceFeesCents
        ? `Em ${monthLabel(targetMonth)}, as taxas de serviço de R$ 0,99 por pedido somaram ${money(target.serviceFeesCents)} em ${target.ordersCount} pedido(s). Esse valor já está dentro do total de cada pedido e do faturamento.`
        : `Em ${monthLabel(targetMonth)} ainda não houve pedidos com taxa de serviço registrados.`,
      { month: targetMonth, serviceFeesCents: target.serviceFeesCents, ordersCount: target.ordersCount });
  }

  // --- ticket médio ---
  if (/ticket/.test(q)) {
    return reply('ticket_medio',
      target.salesCount
        ? `O ticket médio de ${monthLabel(targetMonth)} é ${money(target.avgTicketCents)}, calculado sobre ${target.salesCount} venda(s) (pedidos + comandas fechadas).`
        : `Ainda não há vendas em ${monthLabel(targetMonth)} para calcular o ticket médio.`,
      { month: targetMonth, avgTicketCents: target.avgTicketCents, salesCount: target.salesCount });
  }

  // --- quantos pedidos/vendas ---
  if (/quantos|quantas|numero de|qtd/.test(q) && /pedido|venda|comanda/.test(q)) {
    return reply('quantidade_pedidos',
      `Em ${monthLabel(targetMonth)} foram ${target.ordersCount} pedido(s) e ${target.tabsCount} comanda(s) fechada(s) no salão — ${target.salesCount} venda(s) no total.`,
      { month: targetMonth, ordersCount: target.ordersCount, tabsCount: target.tabsCount, salesCount: target.salesCount });
  }

  // --- produto mais vendido ---
  if (/mais vendido|produto.*vend|vende mais/.test(q)) {
    const top = (target.topProducts || [])[0];
    if (!top) {
      return reply('produto_mais_vendido',
        `Ainda não há vendas em ${monthLabel(targetMonth)} para apontar o produto mais vendido.`,
        { month: targetMonth, topProduct: null });
    }
    return reply('produto_mais_vendido',
      `O produto mais vendido em ${monthLabel(targetMonth)} foi ${top.name}: ${top.qty} unidade(s), somando ${money(top.totalCents)}.`,
      { month: targetMonth, topProduct: top });
  }

  // --- faturamento ---
  if (/fatur|receita|vendi|vendas do mes|quanto.*vend/.test(q)) {
    return reply('faturamento',
      target.revenueCents
        ? `O faturamento de ${monthLabel(targetMonth)} é ${money(target.revenueCents)}: ${money(target.ordersRevenueCents)} em pedidos, ${money(target.tabsRevenueCents)} em comandas do salão e ${money(target.manualIncomeCents)} em receitas lançadas manualmente.`
        : `Ainda não há faturamento registrado em ${monthLabel(targetMonth)}.`,
      { month: targetMonth, revenueCents: target.revenueCents, ordersRevenueCents: target.ordersRevenueCents, tabsRevenueCents: target.tabsRevenueCents, manualIncomeCents: target.manualIncomeCents });
  }

  // --- lucro / resultado ---
  if (/lucro|resultado|sobrou|saldo/.test(q)) {
    if (!target.revenueCents && !target.expensesCents) {
      return reply('resultado',
        `Ainda não há vendas nem despesas lançadas em ${monthLabel(targetMonth)}, então o resultado está zerado.`,
        { month: targetMonth, revenueCents: 0, expensesCents: 0, resultCents: 0 });
    }
    return reply('resultado',
      `O resultado de ${monthLabel(targetMonth)} é ${money(target.resultCents)}: faturamento de ${money(target.revenueCents)} menos despesas de ${money(target.expensesCents)}.`,
      { month: targetMonth, revenueCents: target.revenueCents, expensesCents: target.expensesCents, resultCents: target.resultCents });
  }

  // --- quanto gastei (sem comparativo) ---
  if (/gast|despesa/.test(q)) {
    const cats = [...(target.expensesByCategory || [])].sort((a, b) => b.totalCents - a.totalCents);
    return reply('despesas',
      target.expensesCents
        ? `Você gastou ${money(target.expensesCents)} em despesas em ${monthLabel(targetMonth)}${cats.length ? `. Por categoria: ${cats.map((c) => `${c.category} ${money(c.totalCents)}`).join('; ')}` : ''}.`
        : `Ainda não há despesas lançadas em ${monthLabel(targetMonth)}.`,
      { month: targetMonth, expensesCents: target.expensesCents, expensesByCategory: cats });
  }

  // --- resumo do mês ---
  if (/resumo|como foi|balanco|mes/.test(q)) {
    const top = (target.topProducts || [])[0];
    const topCat = [...(target.expensesByCategory || [])].sort((a, b) => b.totalCents - a.totalCents)[0];
    return reply('resumo_mes',
      `Resumo de ${monthLabel(targetMonth)}: faturamento de ${money(target.revenueCents)} (${target.ordersCount} pedido(s) + ${target.tabsCount} comanda(s)), ` +
      `despesas de ${money(target.expensesCents)}, resultado de ${money(target.resultCents)} e ticket médio de ${money(target.avgTicketCents)}. ` +
      `Taxas de serviço somaram ${money(target.serviceFeesCents)}.` +
      (topCat ? ` Maior gasto: ${topCat.category} (${money(topCat.totalCents)}).` : '') +
      (top ? ` Produto mais vendido: ${top.name} (${top.qty} un).` : ''),
      { month: targetMonth, summary: target });
  }

  // --- não reconhecida: diz o que sabe, sem fingir ---
  return reply('nao_reconhecida',
    'Essa eu ainda não sei responder. Sou uma análise automática dos dados da sua loja e sei responder sobre: comparação de gastos entre meses, maior gasto, faturamento, lucro/resultado, ticket médio, quantidade de pedidos, taxas de serviço, produto mais vendido, resumo do mês e estoque baixo. Toque em uma sugestão abaixo ou reformule a pergunta.',
    {});
}

module.exports = { answerFinanceQuestion, SUGGESTIONS, MONTH_NAMES, shiftMonth, monthLabel };
