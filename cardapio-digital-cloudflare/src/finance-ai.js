/**
 * IA financeira determinística (sem chave externa, sem fingir LLM):
 * interpreta perguntas em português sobre o financeiro da loja e responde
 * com os números reais do banco, calculados pelo servidor (api.js monta os
 * resumos mensais e passa para cá). Funções puras — testáveis isoladas.
 *
 * Contrato: POST /api/owner/:id/finance/ask { question }
 *   -> { answer, intent, data, suggestions }
 */

export const FINANCE_SUGGESTIONS = [
  'Quanto gastei a mais neste mês do que no mês passado?',
  'Qual foi meu maior gasto neste mês?',
  'Quanto faturei neste mês?',
  'Qual foi meu lucro neste mês?',
  'Qual é meu ticket médio?',
  'Quantos pedidos tive neste mês?',
  'Quanto arrecadei de taxas de serviço?',
  'Qual o produto mais vendido?',
  'Me dá um resumo do mês',
  'O que está baixo no estoque?',
];

const MONTH_NAMES = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

export function money(cents) {
  return (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
function monthLabel(month) {
  const [y, m] = String(month).split('-').map(Number);
  return `${MONTH_NAMES[m - 1] || month} de ${y}`;
}
export function shiftMonth(month, delta) {
  const [y, m] = String(month).split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
function normalize(text) {
  return String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}
function pct(diff, base) {
  if (!base) return null;
  return Math.round((diff / base) * 1000) / 10;
}
function pctText(diff, base) {
  const p = pct(diff, base);
  if (p === null) return '';
  const sign = p > 0 ? '+' : '';
  return ` (${sign}${String(p).replace('.', ',')}%)`;
}

/**
 * Interpreta a pergunta: devolve { intent, month, compareMonth }.
 * month = mês principal (padrão: mês atual); compareMonth só no comparativo.
 * `currentMonth` é 'YYYY-MM' no fuso da loja, calculado por quem chama.
 */
export function parseFinanceQuestion(question, currentMonth) {
  const q = normalize(question);
  const previousMonth = shiftMonth(currentMonth, -1);

  // Mês nomeado: "junho", "junho de 2026", "em junho/2026"
  let namedMonth = null;
  MONTH_NAMES.forEach((name, i) => {
    const plain = normalize(name);
    // Fronteira de palavra: "maior gasto" não é o mês de maio.
    const match = new RegExp(`\\b${plain}\\b`).exec(q);
    if (!match) return;
    const idx = match.index;
    const after = q.slice(idx + plain.length, idx + plain.length + 12);
    const yearMatch = /(?:de\s+|\/)?(20\d{2})/.exec(after);
    let year = yearMatch ? Number(yearMatch[1]) : Number(currentMonth.slice(0, 4));
    const candidate = `${year}-${String(i + 1).padStart(2, '0')}`;
    // Sem ano explícito e mês ainda no futuro: é o ano passado.
    if (!yearMatch && candidate > currentMonth) year -= 1;
    namedMonth = `${year}-${String(i + 1).padStart(2, '0')}`;
  });

  const wantsPrevious = /mes passado|mes anterior|mes retrasado/.test(q);
  const month = namedMonth && !/a mais|a menos|compar|versus|\bvs\b|do que/.test(q)
    ? namedMonth
    : currentMonth;

  let intent = 'desconhecida';
  if (/estoque|em falta|acabando|reposicao|repor/.test(q)) intent = 'estoque_baixo';
  else if (/taxa(s)? de servico|taxas arrecadadas|arrecadei de taxa/.test(q)) intent = 'taxas_servico';
  else if (/ticket medio|valor medio/.test(q)) intent = 'ticket_medio';
  else if (/mais vendido|produto.*vende|vende mais|top produto/.test(q)) intent = 'produto_mais_vendido';
  else if (/quantos pedidos|numero de pedidos|quantas vendas|quantos pedidos|pedidos tive|pedidos foram/.test(q)) intent = 'quantidade_pedidos';
  else if (/maior gasto|maior despesa|gasto maior|onde.*gast|gastei mais com|categoria.*gasto/.test(q)) intent = 'maior_gasto';
  else if (/(gastei|gastou|gasto|despesa|despesas).*(a mais|a menos|compar|do que|versus|\bvs\b)|compar.*(gasto|despesa)/.test(q)) intent = 'comparativo_despesas';
  else if (/lucro|resultado|sobrou|saldo do mes/.test(q)) intent = 'lucro';
  else if (/fatur|receita|vendi|vendas do mes|entrou/.test(q)) intent = 'faturamento';
  else if (/resumo|como foi|balanco|visao geral/.test(q)) intent = 'resumo_mes';
  else if (/gastei|gasto|despesa/.test(q)) intent = wantsPrevious || namedMonth ? 'comparativo_despesas' : 'maior_gasto';

  let compareMonth = null;
  if (intent === 'comparativo_despesas') {
    compareMonth = namedMonth && namedMonth !== currentMonth ? namedMonth : previousMonth;
  }
  const mainMonth = intent === 'comparativo_despesas' ? currentMonth : month;
  return { intent, month: mainMonth, compareMonth, currentMonth, previousMonth };
}

/** Meses que o servidor precisa resumir para responder. */
export function neededMonths(parsed) {
  const months = new Set([parsed.month]);
  if (parsed.compareMonth) months.add(parsed.compareMonth);
  return [...months];
}

function noData(month) {
  return `Ainda não tenho lançamentos nem vendas registrados em ${monthLabel(month)} para analisar. `
    + 'Quando houver pedidos, comandas fechadas ou despesas lançadas, eu respondo com os números.';
}
function hasData(s) {
  return !!s && (s.revenueCents > 0 || s.expensesCents > 0 || s.salesCount > 0);
}

/**
 * Monta a resposta. `summaries` é um objeto { 'YYYY-MM': summary } no formato
 * de GET /finance (summary), `lowStock` é [{ name, qty, unit, minQty }].
 */
export function answerFinanceQuestion(parsed, { summaries = {}, lowStock = [] } = {}) {
  const s = summaries[parsed.month];
  const done = (answer, data = {}) => ({
    answer, intent: parsed.intent, data, suggestions: FINANCE_SUGGESTIONS,
  });

  switch (parsed.intent) {
    case 'estoque_baixo': {
      if (!lowStock.length) {
        return done('Nenhum item está no nível mínimo ou abaixo dele no estoque agora. Está tudo abastecido.', { lowStock: [] });
      }
      const list = lowStock.map((i) => `${i.name}: ${i.qty} ${i.unit} (mínimo ${i.minQty} ${i.unit})`).join('; ');
      return done(`Estão baixos no estoque (${lowStock.length} item(ns)): ${list}. Você pode mandar esses itens para a lista de mercado na aba Estoque.`, { lowStock });
    }
    case 'comparativo_despesas': {
      const other = summaries[parsed.compareMonth];
      if (!hasData(s) && !hasData(other)) return done(noData(parsed.month), {});
      const cur = s?.expensesCents || 0;
      const prev = other?.expensesCents || 0;
      const diff = cur - prev;
      const direction = diff > 0 ? 'a mais' : diff < 0 ? 'a menos' : 'o mesmo valor';
      const cats = new Map();
      for (const c of s?.expensesByCategory || []) cats.set(c.category, { category: c.category, currentCents: c.totalCents, compareCents: 0 });
      for (const c of other?.expensesByCategory || []) {
        const row = cats.get(c.category) || { category: c.category, currentCents: 0, compareCents: 0 };
        row.compareCents = c.totalCents;
        cats.set(c.category, row);
      }
      const variations = [...cats.values()]
        .map((c) => ({ ...c, diffCents: c.currentCents - c.compareCents }))
        .sort((a, b) => Math.abs(b.diffCents) - Math.abs(a.diffCents));
      const top = variations.filter((c) => c.diffCents !== 0).slice(0, 3);
      let answer = `Em ${monthLabel(parsed.month)} você gastou ${money(cur)} em despesas, contra ${money(prev)} em ${monthLabel(parsed.compareMonth)}: `
        + (diff === 0 ? 'o mesmo valor nos dois meses.' : `${money(Math.abs(diff))} ${direction}${pctText(diff, prev)}.`);
      if (top.length) {
        answer += ' Categorias que mais variaram: ' + top.map((c) =>
          `${c.category} ${money(c.compareCents)} → ${money(c.currentCents)} (${c.diffCents > 0 ? '+' : '−'}${money(Math.abs(c.diffCents))})`).join('; ') + '.';
      }
      return done(answer, {
        month: parsed.month, compareMonth: parsed.compareMonth,
        expensesCents: cur, compareExpensesCents: prev, diffCents: diff, categories: variations,
      });
    }
    case 'maior_gasto': {
      if (!hasData(s) || !s.expensesByCategory.length) {
        return done(`Não há despesas lançadas em ${monthLabel(parsed.month)} ainda. Lance as despesas na aba Financeiro (ou compre pela lista de mercado gerando a despesa) e eu mostro onde o dinheiro está indo.`, { month: parsed.month });
      }
      const [top, ...rest] = s.expensesByCategory;
      const share = s.expensesCents ? Math.round((top.totalCents / s.expensesCents) * 1000) / 10 : 0;
      let answer = `Seu maior gasto em ${monthLabel(parsed.month)} foi ${top.category}: ${money(top.totalCents)}`
        + ` (${String(share).replace('.', ',')}% das despesas de ${money(s.expensesCents)}).`;
      if (rest.length) {
        answer += ' Depois vêm: ' + rest.slice(0, 3).map((c) => `${c.category} ${money(c.totalCents)}`).join(', ') + '.';
      }
      return done(answer, { month: parsed.month, topCategory: top, expensesByCategory: s.expensesByCategory });
    }
    case 'faturamento': {
      if (!hasData(s)) return done(noData(parsed.month), { month: parsed.month });
      return done(
        `Em ${monthLabel(parsed.month)} o faturamento foi ${money(s.revenueCents)}: `
        + `${money(s.ordersRevenueCents)} de pedidos (${s.ordersCount}), ${money(s.tabsRevenueCents)} de comandas do salão (${s.tabsCount})`
        + (s.manualIncomeCents ? ` e ${money(s.manualIncomeCents)} de receitas lançadas à mão` : '') + '.',
        { month: parsed.month, revenueCents: s.revenueCents, ordersRevenueCents: s.ordersRevenueCents, tabsRevenueCents: s.tabsRevenueCents, manualIncomeCents: s.manualIncomeCents },
      );
    }
    case 'lucro': {
      if (!hasData(s)) return done(noData(parsed.month), { month: parsed.month });
      const sign = s.resultCents >= 0 ? 'positivo' : 'negativo';
      return done(
        `O resultado de ${monthLabel(parsed.month)} foi ${money(s.resultCents)} (${sign}): `
        + `${money(s.revenueCents)} de faturamento menos ${money(s.expensesCents)} de despesas lançadas. `
        + 'É o resultado sobre o que está registrado no sistema — despesa não lançada não entra na conta.',
        { month: parsed.month, resultCents: s.resultCents, revenueCents: s.revenueCents, expensesCents: s.expensesCents },
      );
    }
    case 'ticket_medio': {
      if (!hasData(s) || !s.salesCount) return done(`Ainda não há vendas registradas em ${monthLabel(parsed.month)} para calcular o ticket médio.`, { month: parsed.month });
      return done(
        `O ticket médio de ${monthLabel(parsed.month)} é ${money(s.avgTicketCents)}, calculado sobre ${s.salesCount} venda(s) (pedidos + comandas) que somaram ${money(s.ordersRevenueCents + s.tabsRevenueCents)}.`,
        { month: parsed.month, avgTicketCents: s.avgTicketCents, salesCount: s.salesCount },
      );
    }
    case 'quantidade_pedidos': {
      if (!hasData(s)) return done(noData(parsed.month), { month: parsed.month });
      return done(
        `Em ${monthLabel(parsed.month)} foram ${s.ordersCount} pedido(s) pelo cardápio/manual e ${s.tabsCount} comanda(s) fechada(s) no salão — ${s.salesCount} venda(s) no total, somando ${money(s.ordersRevenueCents + s.tabsRevenueCents)}.`,
        { month: parsed.month, ordersCount: s.ordersCount, tabsCount: s.tabsCount, salesCount: s.salesCount },
      );
    }
    case 'taxas_servico': {
      if (!hasData(s)) return done(noData(parsed.month), { month: parsed.month });
      return done(
        `As taxas de serviço de ${monthLabel(parsed.month)} somaram ${money(s.serviceFeesCents)} `
        + `(R$ 0,99 por pedido do cardápio; pedido manual só entra se a taxa foi mantida no lançamento). `
        + `Elas já estão dentro do faturamento de ${money(s.revenueCents)}, não são um valor por fora.`,
        { month: parsed.month, serviceFeesCents: s.serviceFeesCents },
      );
    }
    case 'produto_mais_vendido': {
      if (!hasData(s) || !s.topProducts.length) return done(`Ainda não há itens vendidos registrados em ${monthLabel(parsed.month)}.`, { month: parsed.month });
      const [top, ...rest] = s.topProducts;
      let answer = `O produto mais vendido em ${monthLabel(parsed.month)} foi ${top.name}: ${top.qty} unidade(s), ${money(top.totalCents)}.`;
      if (rest.length) answer += ' Na sequência: ' + rest.slice(0, 3).map((p) => `${p.name} (${p.qty})`).join(', ') + '.';
      return done(answer, { month: parsed.month, topProducts: s.topProducts });
    }
    case 'resumo_mes': {
      if (!hasData(s)) return done(noData(parsed.month), { month: parsed.month });
      const topCat = s.expensesByCategory[0];
      const topProd = s.topProducts[0];
      return done(
        `Resumo de ${monthLabel(parsed.month)}: faturamento de ${money(s.revenueCents)} em ${s.salesCount} venda(s) `
        + `(ticket médio ${money(s.avgTicketCents)}), despesas de ${money(s.expensesCents)}`
        + (topCat ? ` (maior: ${topCat.category}, ${money(topCat.totalCents)})` : '')
        + ` e resultado de ${money(s.resultCents)}. Taxas de serviço: ${money(s.serviceFeesCents)}`
        + (topProd ? `. Produto mais vendido: ${topProd.name} (${topProd.qty} un.)` : '') + '.',
        { month: parsed.month, summary: s },
      );
    }
    default:
      return done(
        'Ainda não sei responder isso. Eu analiso os dados da sua loja e sei responder sobre: '
        + 'comparativo de gastos entre meses, maior gasto por categoria, faturamento, lucro/resultado, '
        + 'ticket médio, quantidade de pedidos, taxas de serviço, produto mais vendido, resumo do mês e estoque baixo. '
        + 'Toque numa sugestão abaixo ou reformule a pergunta.',
        {},
      );
  }
}
