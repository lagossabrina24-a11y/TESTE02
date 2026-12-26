/* Montagem de tudo que não é hambúrguer: pizza, açaí, prato, marmita,
   hot dog, porção e as comidas de "vitrine" (sobremesa, sushi, bebida…).
   São imagens realistas com fundo transparente. A base cai, os
   ingredientes chovem por cima e assentam com sombra; tirou, sai.

   INGREDIENTE NOVO: p-<nome>.webp (peças de 200 px lado a lado) em
   PECAS, ou <nome>.webp em PORCOES, e ensinar o nome em NOMES. */
export const VERSAO = '5';
export const semAcento = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const endereco = (k) => `/cliente/montagem/${k}.webp?v=${VERSAO}`;

const CELULA = 200; /* lado de cada peça dentro do arquivo p-* */
/* n = quantos desenhos diferentes; t = tamanho numa pizza de 760; q = quantas caem */
const PECAS = {
  calabresa: { n: 3, t: 104, q: 10 }, pepperoni: { n: 3, t: 104, q: 10 }, cebola: { n: 4, t: 98, q: 9 }, tomate: { n: 4, t: 132, q: 7 },
  manjericao: { n: 3, t: 104, q: 6 }, azeitona: { n: 3, t: 54, q: 9 }, bacon: { n: 4, t: 88, q: 10 }, frango: { n: 5, t: 116, q: 9 },
  milho: { n: 3, t: 72, q: 11 }, ervilha: { n: 4, t: 58, q: 10 }, pimentao: { n: 4, t: 116, q: 6 }, cogumelo: { n: 4, t: 96, q: 8 },
  presunto: { n: 3, t: 92, q: 11 }, ovo_cozido: { n: 3, t: 104, q: 6 }, catupiry: { n: 5, t: 96, q: 8 }, rucula: { n: 3, t: 128, q: 8 },
  brocolis: { n: 5, t: 98, q: 8 }, palmito: { n: 4, t: 92, q: 7 }, carne_seca: { n: 5, t: 100, q: 9 }, camarao: { n: 4, t: 98, q: 8 },
  picles: { n: 3, t: 98, q: 7 }, parmesao: { n: 4, t: 96, q: 7 }, queijo_p: { n: 5, t: 92, q: 7 },
  morango: { n: 3, t: 112, q: 7 }, banana: { n: 3, t: 104, q: 7 }, kiwi: { n: 3, t: 112, q: 5 }, uva: { n: 5, t: 84, q: 8 },
  granola: { n: 5, t: 112, q: 7 }, confete: { n: 8, t: 48, q: 15 }, chocobola: { n: 5, t: 58, q: 11 }, coco: { n: 5, t: 108, q: 10 },
  pacoca: { n: 5, t: 108, q: 6 }, ninho: { n: 5, t: 116, q: 6 }, ovomaltine: { n: 5, t: 108, q: 6 }, sorvete: { n: 5, t: 250, q: 1 },
};
const SO_FRUTA = new Set(['morango', 'banana', 'kiwi', 'uva']);
/* largura e altura de cada imagem; "onde" é a área em que os ingredientes caem */
const PORCOES = {
  arroz: [340, 224], feijao: [340, 219], feijao_preto: [340, 258], bife: [340, 252], frango_grelhado: [340, 156], fritas: [340, 283], salada: [340, 298],
  farofa: [340, 263], peixe: [340, 132], macarrao: [340, 293], strogonoff: [340, 248], parmegiana: [340, 270], linguica: [340, 336], pure: [340, 274],
  vinagrete: [340, 270], batata_palha: [340, 309], ovo: [776, 343],
};
const PROTEINA = new Set(['bife', 'frango_grelhado', 'peixe', 'strogonoff', 'parmegiana', 'linguica', 'macarrao', 'ovo']);
const BASES = {
  pz_mussarela: [760, 712], pz_branca: [760, 712], pz_doce: [760, 712], pz_molho: [760, 712], pz_so_molho: [760, 712], pz_massa: [760, 712],
  ac_tigela: [760, 645], ac_copo: [760, 864], pr_prato: [760, 560], pr_marmita: [760, 508], hotdog: [760, 364],
  po_fritas: [760, 474], po_onion: [760, 487], po_nuggets: [760, 499], po_coxinha: [760, 508], po_pastel: [760, 542], po_calabresa: [760, 505],
  po_mandioca: [760, 477], po_isca: [760, 525], po_misto: [760, 458], esfiha: [760, 525], ms_lasanha: [760, 439],
  sb_brownie: [760, 553], sb_pudim: [760, 484], sb_bolo: [760, 490], sb_petit: [760, 465], sb_sorvete: [440, 715],
  su_combinado: [760, 501], su_hotroll: [760, 459], su_temaki: [420, 635],
  mk_chocolate: [350, 822], mk_morango: [350, 790], mk_baunilha: [350, 792], be_suco: [380, 785], be_lata: [360, 779], be_agua: [270, 839], be_cerveja: [380, 824],
};
/* centro e raios da área de cobertura, em relação ao canto da imagem */
const ONDE = {
  pizza: [380, 352, 272, 250], ac_tigela: [380, 268, 285, 158], ac_copo: [384, 268, 275, 150], hotdog: [380, 150, 292, 38],
  po: [380, 205, 205, 105], esfiha: [380, 250, 250, 140], ms_lasanha: [380, 130, 150, 58], sb_brownie: [380, 170, 150, 80], sb_pudim: [370, 60, 120, 34],
  sb_bolo: [400, 60, 150, 34], sb_petit: [250, 60, 100, 36], sb_sorvete: [220, 110, 120, 50], su: [380, 210, 230, 110],
  mk: [175, 120, 92, 46],
};
const CALDA = [560, 401];
const POTE = [331, 246];

/* ---------- que ingrediente é este? ---------- */
const CALDAS = [
  ['condensado', /leite condensado|leite moca/], ['caramelo', /caramelo|doce de leite|\bmel\b|calda de acucar/],
  ['morango', /(calda|geleia|cobertura|recheio).*(morango|frutas vermelhas)|goiabada|geleia/],
  ['chocolate', /nutella|calda.*chocolate|chocolate|brigadeiro|ganache|creme de avela|prestigio/],
  ['cheddar', /cheddar/], ['barbecue', /barbecue|\bbbq\b/], ['ketchup', /ketchup|catchup/], ['mostarda', /mostarda/],
  ['maionese', /maionese|aioli|molho (branco|ranch|de alho|da casa|especial)/],
];
const NOMES = [
  ['ovomaltine', /ovomaltine|crocante de chocolate|farofa doce|bis\b|biscoito|oreo|negresco|kit ?kat|cookie/],
  ['chocobola', /gotas de chocolate|bolinhas? de chocolate|chocoball|granulado|choco ?ball|sucrilhos de chocolate|trufa/],
  ['confete', /confete|m&m|confeti|gotas coloridas|jujuba|granulado colorido/], ['pacoca', /pacoca|amendoim|castanha|\bnozes\b|farinha lactea/],
  ['ninho', /leite ninho|\bninho\b|leite em po/], ['granola', /granola|aveia|sucrilhos|flocos|cereal/], ['coco', /\bcoco\b/],
  ['sorvete', /sorvete|chantilly|chantili|creme de ninho|marshmallow/],
  ['morango', /morango/], ['banana', /banana/], ['kiwi', /kiwi/], ['uva', /\buvas?\b|mirtilo|blueberry/],
  ['calabresa', /calabresa|linguica|toscana/], ['pepperoni', /pepperoni|peperoni|salame/], ['bacon', /bacon|panceta/],
  ['carne_seca', /carne (seca|de sol|desfiada|moida|louca)|charque|costela|pernil|cupim/], ['camarao', /camarao/],
  ['frango', /frango|peru desfiado/], ['presunto', /presunto|lombo|peito de peru|mortadela/], ['ovo_cozido', /\bovos?\b/],
  ['tomate', /tomate(?! seco)|marguerita|margherita/], ['cebola', /cebola/], ['azeitona', /azeitona/], ['milho', /milho/], ['ervilha', /ervilha/],
  ['pimentao', /pimentao/], ['cogumelo', /cogumelo|champignon|funghi|shitake|shimeji/], ['palmito', /palmito/], ['brocolis', /brocolis/],
  ['rucula', /rucula|agriao|espinafre|escarola/], ['manjericao', /manjericao|\bervas\b/], ['picles', /picles|pepino/],
  ['catupiry', /catupiry|requeijao|cream cheese|gorgonzola|creme de leite/], ['parmesao', /parmesao/], ['queijo_p', /provolone|queijo extra|(mussarela|muzzarela|mucarela|queijo) (extra|dobr)|coalho|\bbrie\b|queijo ralado/],
];
const NO_PRATO = [
  ['feijao_preto', /feijao preto|feijoada/], ['feijao', /feijao|tutu|tropeiro/], ['arroz', /arroz|risoto|baiao/], ['batata_palha', /batata palha/],
  ['strogonoff', /strogonoff|estrogonofe|strogonof|molho madeira|fricasse/], ['parmegiana', /parmegiana|milanesa/],
  ['macarrao', /macarr|espaguete|spaghetti|talharim|penne|massa|nhoque|yakisoba|lamen/], ['peixe', /peixe|tilapia|salmao|merluza|pescada|atum|camarao/],
  ['frango_grelhado', /frango|galinha|sobrecoxa|\bcoxa\b/], ['linguica', /linguica|calabresa|toscana/], ['ovo', /\bovos?\b|omelete/],
  ['pure', /pure|polenta|angu/], ['fritas', /batata|frita|mandioca|macaxeira|aipim/], ['farofa', /farofa|farinha/], ['vinagrete', /vinagrete|molho a campanha/],
  ['salada', /salada|alface|legume|verdura|couve|rucula|brocolis|tomate|repolho/], ['bife', /carne|bife|picanha|file|contra|alcatra|churrasco|costela|maminha|lombo|bisteca|proteina|pernil|cupim|assad/],
];
const primeiro = (tabela, n) => { const a = tabela.find(([, re]) => re.test(n)); return a ? a[0] : null; };
const pedacos = (nome) => semAcento(nome).split(/,|;|\/|\+|&|\be\b|\bcom\b|[()]/).map((x) => x.trim()).filter(Boolean);
/* Um nome pode trazer mais de um: "frango com catupiry" são dois. */
function acharPecas(nome) {
  const lista = []; for (const p of pedacos(nome)) { const k = primeiro(NOMES, p); if (k && !lista.includes(k)) lista.push(k); } return lista;
}
export const POTES = [
  ['barbecue', /barbecue|\bbbq\b/], ['ketchup', /ketchup|catchup|molho de tomate|molho sugo/], ['mostarda', /mostarda/],
  ['verde', /verde|ervas|pesto|chimichurri|salsinha|cebolinha|temperada/],
  ['cheddar', /cheddar/], ['pimenta', /molho.*pimenta|pimenta.*molho|picante|sriracha|geleia|apimentad|agridoce/],
  ['cremoso', /catupiry|requeijao|cream cheese|cremoso|molho (branco|ranch|de alho|de queijo)|creme de alho|gorgonzola|tartaro/],
  ['maionese', /maionese|aioli/], ['especial', /molho|shoyu|tare/],
];

/* ---------- o que cada comida mostra ---------- */
const SABORES = [
  [/portuguesa/, 'presunto, ovo, cebola, azeitona, ervilha'], [/marguerita|margherita|margarita/, 'tomate, manjericão'], [/napolitana/, 'tomate, parmesão'],
  [/(quatro|4|cinco|5|tres|3) queijos/, 'catupiry, parmesão, provolone'], [/baiana/, 'calabresa, cebola, pimentão'], [/toscana/, 'linguiça, cebola'],
  [/vegetariana|vegana/, 'tomate, brócolis, palmito, champignon'], [/\bmoda\b|especial da casa/, 'calabresa, presunto, milho, bacon, azeitona'], [/pepperoni/, 'pepperoni'],
  [/romeu/, 'catupiry, goiabada'], [/sensacao/, 'chocolate, morango'], [/prestigio/, 'chocolate, coco'], [/confete|m&m/, 'chocolate, confete'],
  [/banana/, 'banana, leite condensado'], [/chocolate|brigadeiro|nutella/, 'chocolate'],
];
const DOCE = /chocolate|prestigio|nutella|doce|brigadeiro|sensacao|romeu|banana|morango|leite condensado|confete|ovomaltine|goiabada/;
const VITRINES = [
  ['po_onion', /onion|aneis de cebola/], ['po_nuggets', /nugget|empanadinho|frango a passarinho|bolinh|croquete|dadinho|isca de frango/], ['po_isca', /isca|tilapia|peixe|palito|polenta|tirinha|mussarela empanad/],
  ['po_coxinha', /coxinha|kibe|quibe|salgad|risole|bolinha/], ['po_pastel', /pastel|pasteis|empada/], ['po_mandioca', /mandioca|macaxeira|aipim|batata doce/],
  ['po_calabresa', /calabresa|linguica|provolone|torresmo/], ['po_fritas', /frita|batata/],
  ['po_misto', /misto quente|tostex|sanduiche de forma|bauru|queijo quente/], ['esfiha', /esfiha|esfirra/], ['ms_lasanha', /lasanha|canelone|rondelli|escondidinho/],
  ['sb_brownie', /brownie/], ['sb_pudim', /pudim|flan/], ['sb_petit', /petit|gateau|vulcao/], ['sb_bolo', /bolo|torta/], ['sb_sorvete', /sorvete|sundae|taca|casquinha|gelato/],
  ['su_hotroll', /hot ?roll|hot philadelphia|empanad/], ['su_temaki', /temaki/], ['su_combinado', /sushi|sashimi|uramaki|hossomaki|niguiri|combinado|japones|joy|jyo/],
  ['mk_morango', /(shake|vitamina|smoothie|frappe).*(morango|frutas)|morango.*shake/], ['mk_chocolate', /(shake|vitamina|smoothie|frappe).*(chocolate|ovomaltine|nutella|oreo)|chocolate.*shake|achocolatado/], ['mk_baunilha', /shake|vitamina|smoothie|frappe/],
  ['be_agua', /\bagua\b/], ['be_cerveja', /cerveja|chopp|long neck/], ['be_suco', /\bsucos?\b|limonada|\bcha\b/], ['be_lata', /refrigerante|\blata\b|guarana|coca|fanta|sprite|pepsi|energetico/],
];
const PADRAO_DA_FORMA = { porcao: null, copo: 'ac_copo', massa: null, sushi: 'su_combinado', bebida: null, sobremesa: null };
export function vitrineDe(nome) { return primeiro(VITRINES, semAcento(nome)); }

/* Descreve a cena de um produto. null = não temos imagem à altura:
   quem chama mostra a foto da loja.
   op: { base:[nomes], extras:[{id,nome,qtd}], tirados:Set, nivel, escala, copo } */
export function descrever(produto, forma, op = {}) {
  const nome = semAcento(produto.name); const desc = semAcento(produto.description); const tudo = `${nome} ${desc}`;
  const tirados = op.tirados || new Set(); const extras = op.extras || [];
  const cadastrados = (Array.isArray(produto.baseIngredients) ? produto.baseIngredients : []);
  const vale = (n) => !tirados.has(n);
  const cena = { tipo: forma, base: null, itens: [], escala: op.escala || 1, abre: [] };
  const vistos = new Set();
  const soma = (id, k, tipo, qtd = 1, nomeItem = '') => { cena.itens.push({ id, k, tipo, qtd, nome: nomeItem }); };
  const baseUmaVez = (id, k, tipo) => { if (!vistos.has(k)) { vistos.add(k); soma(id, k, tipo); } };

  if (forma === 'pizza') {
    const lista = cadastrados.length ? cadastrados : (produto.builder ? [] : pedacos(`${produto.name}, ${produto.description || ''}`));
    const doce = !/frango|calabresa|presunto|queijo coalho/.test(nome) && (DOCE.test(nome) || (/doce/.test(op.categoria || '') && !produto.builder));
    const temMolho = !lista.length || !cadastrados.length || lista.some((n) => /molho|massa/.test(semAcento(n))) || !lista.some((n) => /creme|branc/.test(semAcento(n)));
    const semMolho = [...tirados].some((n) => /molho/.test(semAcento(n))) || !temMolho || doce;
    const semQueijo = [...tirados].some((n) => /mussarela|muzzarela|mucarela|^queijo/.test(semAcento(n)));
    const nivel = op.nivel === undefined ? 2 : op.nivel;
    const chocolate = /chocolate|prestigio|nutella|brigadeiro|sensacao|confete|ovomaltine/.test(nome);
    cena.base = nivel < 1 ? 'pz_massa' : nivel < 2 ? 'pz_molho' : doce && chocolate ? 'pz_doce' : semQueijo ? (semMolho ? 'pz_massa' : 'pz_so_molho') : semMolho ? 'pz_branca' : 'pz_mussarela';
    if (nivel >= 2 && cena.base !== 'pz_massa') cena.abre = semMolho ? ['pz_massa'] : ['pz_massa', 'pz_molho'];
    for (const n of lista.filter(vale)) {
      if (/^(molho|massa|mussarela|muzzarela|mucarela|queijo)( |$)/.test(semAcento(n).trim()) && !/coalho|brie/.test(semAcento(n))) continue;
      const c = primeiro(CALDAS, semAcento(n));
      if (c && !(c === 'chocolate' && cena.base === 'pz_doce') && c !== 'maionese' && !/^molho/.test(semAcento(n))) baseUmaVez(`base:${n}`, c, 'calda');
      else for (const k of acharPecas(n)) baseUmaVez(`base:${n}`, k, 'peca');
    }
    if (!cena.itens.length && !cadastrados.length && !produto.builder) {
      const s = SABORES.find(([re]) => re.test(nome));
      if (s) for (const n of s[1].split(', ')) { const c = primeiro(CALDAS, semAcento(n)); if (c && !(c === 'chocolate' && cena.base === 'pz_doce')) baseUmaVez(`base:${n}`, c, 'calda'); else for (const k of acharPecas(n)) baseUmaVez(`base:${n}`, k, 'peca'); }
    }
    if (/oregano/.test(tudo) || (!doce && !produto.builder)) cena.oregano = nivel >= 2;
  } else if (forma === 'tigela' || forma === 'copo') {
    const v = forma === 'copo' && !/acai|cupuacu/.test(tudo) ? vitrineDe(produto.name) : null;
    if (v) { cena.tipo = 'vitrine'; cena.base = v; } else {
      cena.base = op.copo || forma === 'copo' || /copo|\d{3} ?ml/.test(tudo) ? 'ac_copo' : 'ac_tigela';
      const lista = cadastrados.length ? cadastrados : produto.builder ? [] : pedacos(`${produto.name}, ${produto.description || ''}`);
      for (const n of lista.filter(vale)) { const c = primeiro(CALDAS, semAcento(n)); if (c && !/gotas|bol[ai]|granulado/.test(semAcento(n))) baseUmaVez(`base:${n}`, c, 'calda'); else for (const k of acharPecas(n)) baseUmaVez(`base:${n}`, k, 'peca'); }
    }
  } else if (forma === 'prato' || forma === 'marmita') {
    cena.base = forma === 'marmita' ? 'pr_marmita' : 'pr_prato';
    const lista = (cadastrados.length ? [...cadastrados, ...(produto.builder ? [] : pedacos(produto.name))] : pedacos(`${produto.name}, ${produto.description || ''}`))
      .filter((n) => !/^(prato|marmita|marmitex|executivo|almoco|janta)\b/.test(semAcento(n)) || cadastrados.includes(n));
    for (const n of lista.filter(vale)) { const k = primeiro(NO_PRATO, semAcento(n)); if (k && !(k === 'feijao' && vistos.has('feijao_preto'))) baseUmaVez(`base:${n}`, k, 'porcao'); }
    /* prato sem descrição: arroz e feijão acompanham quando a proteína aparece */
    if (!cadastrados.length && !produto.builder && !desc && cena.itens.length === 1 && PROTEINA.has(cena.itens[0].k) && cena.itens[0].k !== 'macarrao') { baseUmaVez('padrao:arroz', 'arroz', 'porcao'); if (cena.itens[0].k !== 'strogonoff') baseUmaVez('padrao:feijao', 'feijao', 'porcao'); else baseUmaVez('padrao:palha', 'batata_palha', 'porcao'); }
    if (!cena.itens.length && !produto.builder) return null;
  } else if (forma === 'massa') {
    if (/lasanha|canelone|rondelli/.test(tudo)) { cena.tipo = 'vitrine'; cena.base = 'ms_lasanha'; } else { cena.base = 'pr_prato'; soma('base:massa', 'macarrao', 'porcao'); }
  } else if (forma === 'hotdog') {
    cena.base = 'hotdog';
    const lista = cadastrados.length ? cadastrados : pedacos(produto.description || '');
    for (const n of lista.filter(vale)) por(n, (id, k, t) => baseUmaVez(id, k, t), `base:${n}`);
    if (!cena.itens.length && !cadastrados.length) { baseUmaVez('padrao:mostarda', 'mostarda', 'calda'); baseUmaVez('padrao:palha', 'batata_palha', 'solta'); }
  } else {
    const k = vitrineDe(produto.name) || (vitrineDe(op.categoria || '') && forma === 'sushi' ? vitrineDe(op.categoria) : null) || PADRAO_DA_FORMA[forma] || null;
    if (!k) return null;
    cena.tipo = 'vitrine'; cena.base = k;
    if (forma === 'porcao') for (const n of cadastrados.filter(vale)) { const s = semAcento(n); if (/cheddar/.test(s)) baseUmaVez(`base:${n}`, 'cheddar', 'calda'); else if (/bacon/.test(s) && k === 'po_fritas') baseUmaVez(`base:${n}`, 'bacon', 'peca'); }
    if (forma === 'porcao' && !cadastrados.length && k === 'po_fritas') { if (/cheddar/.test(tudo)) baseUmaVez('nome:cheddar', 'cheddar', 'calda'); if (/bacon/.test(tudo)) baseUmaVez('nome:bacon', 'bacon', 'peca'); }
  }
  function por(n, f, id) {
    const s = semAcento(n);
    if (forma === 'hotdog') {
      if (/palha/.test(s)) return f(id, 'batata_palha', 'solta'); if (/pure/.test(s)) return f(id, 'pure', 'solta'); if (/vinagrete/.test(s)) return f(id, 'vinagrete', 'solta');
      if (/salsicha|\bpao\b/.test(s)) return null;
    }
    const c = primeiro(CALDAS, s); if (c) return f(id, c, 'calda');
    for (const k of acharPecas(n)) f(id, k, 'peca');
    return null;
  }
  for (const e of extras) {
    const s = semAcento(e.nome); const id = `extra:${e.id}`; const antes = cena.itens.length;
    const dentro = ['pizza', 'tigela', 'copo'].includes(forma) && cena.tipo !== 'vitrine';
    if (cena.base === 'pr_prato' || cena.base === 'pr_marmita') {
      const k = primeiro(NO_PRATO, s); const pote = !k && primeiro(POTES, s);
      if (k) soma(id, k, 'porcao', e.qtd, e.nome); else if (pote) soma(id, pote, 'pote', e.qtd, e.nome); else for (const p of acharPecas(e.nome)) soma(id, p, 'monte', e.qtd, e.nome);
    } else if (forma === 'hotdog') por(e.nome, (i, k, t) => soma(i, k, t, e.qtd, e.nome), id);
    else if (dentro) {
      const c = primeiro(CALDAS, s); const pecaDeChocolate = /gotas|bol[ai]|granulado|confete|raspas|biscoito|ovomaltine/.test(s);
      if (/borda/.test(s)) { /* a borda recheada não muda o desenho */ } else if (c && !pecaDeChocolate && !(forma === 'pizza' && c === 'maionese')) soma(id, c, 'calda', e.qtd, e.nome);
      else { for (const k of acharPecas(e.nome)) soma(id, k, 'peca', e.qtd, e.nome); if (forma === 'pizza' && cena.itens.length === antes && /mussarela|muzzarela|mucarela|queijo/.test(s)) soma(id, 'queijo_p', 'peca', e.qtd, e.nome); }
    } else {
      const porCima = cena.base && ONDE[areaDe(cena.base)] && !/^(be|su)/.test(cena.base);
      const c = primeiro(CALDAS, s); const pote = primeiro(POTES, s);
      if (/molho|maionese|ketchup|catchup|mostarda|barbecue|shoyu|tare/.test(s) && pote) soma(id, pote, 'pote', e.qtd, e.nome);
      else if (c && porCima) soma(id, c, 'calda', e.qtd, e.nome); else if (pote && !acharPecas(e.nome).length) soma(id, pote, 'pote', e.qtd, e.nome);
      else for (const k of acharPecas(e.nome)) soma(id, k, porCima ? 'peca' : 'monte', e.qtd, e.nome);
    }
    if (cena.itens.length === antes && !/borda|oregano/.test(s)) soma(id, null, 'texto', e.qtd, e.nome);
  }
  return cena;
}
function areaDe(base) { return ONDE[base] ? base : /^pz/.test(base) ? 'pizza' : base.slice(0, 2); }

/* Foto pequena do ingrediente, para os botões. */
export function miniaturaDaCena(nome, forma) {
  const s = semAcento(nome);
  if (forma === 'prato' || forma === 'marmita') { const k = primeiro(NO_PRATO, s); if (k) return endereco(`mini-${k}`); }
  if (forma === 'hotdog') { const k = /palha/.test(s) ? 'batata_palha' : /pure/.test(s) ? 'pure' : /vinagrete/.test(s) ? 'vinagrete' : null; if (k) return endereco(`mini-${k}`); }
  if (/^molho de tomate/.test(s) && forma === 'pizza') return endereco('mini-pz_molho');
  if (/^(mussarela|muzzarela|mucarela|queijo)( ralada)?$/.test(s) && forma === 'pizza') return endereco('mini-pz_mussarela');
  if (/borda/.test(s)) return endereco('mini-pz_branca');
  const pecaDeChocolate = /gotas|bol[ai]|granulado|confete|raspas|biscoito/.test(s);
  if (forma !== 'pizza' && !pecaDeChocolate && /molho|maionese|ketchup|mostarda|barbecue|cheddar|shoyu/.test(s)) return endereco(`mini-pote-${primeiro(POTES, s) || 'especial'}`);
  const c = primeiro(CALDAS, s);
  if (c && !pecaDeChocolate && !(forma === 'pizza' && c === 'maionese')) return endereco(`calda-${c}`);
  const p = acharPecas(nome)[0]; if (p) return endereco(`mini-${p}`);
  if (forma === 'pizza' && /mussarela|muzzarela|queijo/.test(s)) return endereco('mini-queijo_p');
  return '';
}

/* ---------- imagens ---------- */
const novaTela = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const baixadas = new Map(); const prontas = new Map();
export function baixar(k) {
  if (!baixadas.has(k)) {
    const img = new Image(); img.src = endereco(k);
    baixadas.set(k, img.decode().then(() => { const r = { img, sombra: null }; prontas.set(k, r); return r; }).catch((e) => { baixadas.delete(k); throw e; }));
  }
  return baixadas.get(k);
}
/* silhueta borrada, em tamanho pequeno, feita uma vez por peça */
function sombraDe(k, q, x, w, h) {
  const r = prontas.get(k); r.sombra = r.sombra || [];
  if (!r.sombra[q]) {
    const e = 40 / Math.max(w, h); const p = 10; let t = novaTela(w * e + p * 2, h * e + p * 2); let g = t.getContext('2d');
    g.drawImage(r.img, x, 0, w, h, p, p, w * e, h * e); g.globalCompositeOperation = 'source-in'; g.fillStyle = '#26060c'; g.fillRect(0, 0, t.width, t.height);
    for (let n = 0; n < 2; n++) { const b = novaTela(t.width, t.height); g = b.getContext('2d'); g.globalAlpha = 1 / 9; g.globalCompositeOperation = 'lighter'; for (let a = -1; a < 2; a++) for (let c = -1; c < 2; c++) g.drawImage(t, a * 1.4, c * 1.4); t = b; }
    r.sombra[q] = { t, e, p };
  }
  return r.sombra[q];
}
/* mancha macia e irregular: por onde o queijo sobe na borda do ingrediente */
let manchas = null;
function mancha(i) {
  if (!manchas) manchas = [0, 1, 2, 3].map((n) => { const t = novaTela(64, 64); const g = t.getContext('2d'); const s = sorteio(`mancha${n}`); for (let k = 0; k < 9; k++) { const a = s() * 6.283; const d = s() * 13; const r = 10 + s() * 9; const q = g.createRadialGradient(32 + Math.cos(a) * d, 32 + Math.sin(a) * d, r * 0.45, 32 + Math.cos(a) * d, 32 + Math.sin(a) * d, r); q.addColorStop(0, 'rgba(0,0,0,.95)'); q.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = q; g.fillRect(0, 0, 64, 64); } return t; });
  return manchas[i % 4];
}
const arquivoDe = (it, base) => (it.tipo === 'porcao' && base === 'pr_marmita' && LEITO.has(it.k) ? `mm_${it.k}` : arquivoSimples(it));
const arquivoSimples = (it) => (it.tipo === 'peca' || it.tipo === 'monte' ? `p-${it.k}` : it.tipo === 'calda' ? `calda-${it.k}` : it.tipo === 'pote' ? `pote-${it.k}` : it.k);
export async function prepararCena(cena) {
  const ks = new Set([cena.base, ...cena.abre]); for (const it of cena.itens) if (it.k) ks.add(arquivoDe(it, cena.base)); if (cena.oregano) ks.add('p-rucula');
  await Promise.all([...ks].map(baixar));
}
/* sorteio sempre igual para o mesmo ingrediente: a pizza não muda a cada visita */
function sorteio(texto) { let h = 2166136261; for (const c of texto) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; }; }

/* lugares das porções no prato: x, y (fração do raio) e largura */
const FORMATO = { azeitona: 0.4, milho: 0.42, bacon: 0.42, presunto: 0.42, cebola: 0.42, confete: 0.44 };
const LUGARES_DO_PRATO = [
  [], [[0, 0, 0.98]], [[-0.37, -0.12, 0.74], [0.36, 0.14, 0.76]], [[-0.4, -0.3, 0.68], [0.4, -0.3, 0.68], [0.02, 0.32, 0.72]],
  [[-0.42, -0.34, 0.62], [0.4, -0.36, 0.62], [-0.38, 0.3, 0.62], [0.4, 0.32, 0.66]], [[-0.48, -0.22, 0.58], [0, -0.48, 0.56], [0.48, -0.22, 0.58], [-0.34, 0.38, 0.58], [0.34, 0.38, 0.62]],
  [[-0.5, -0.24, 0.54], [0, -0.52, 0.52], [0.5, -0.24, 0.54], [-0.46, 0.34, 0.52], [0.02, 0.06, 0.52], [0.42, 0.4, 0.56]],
];
const ORDEM_NO_PRATO = ['salada', 'arroz', 'fritas', 'pure', 'batata_palha', 'feijao', 'feijao_preto', 'farofa', 'vinagrete', 'ovo', 'macarrao', 'linguica', 'strogonoff', 'parmegiana', 'peixe', 'frango_grelhado', 'bife'];
const LADOS = [[1, 0.62], [-1, 0.62], [0.72, 1.02], [-0.72, 1.02]];

/* Marmita, montada como na cozinha: arroz, feijão e o que é de colher
   formam o leito (mm_<nome>.webp, comida já servida na embalagem) e se
   misturam grão a grão na divisa; carne, batata, salada e ovo vão
   inteiros por cima. */
const LEITO = new Set(['arroz', 'feijao', 'feijao_preto', 'farofa', 'pure', 'macarrao', 'strogonoff', 'vinagrete']);
const CANTOS = [[34, 200], [408, 62], [724, 203], [310, 394]]; /* esquerda, fundo, direita, frente */
const PARTES = [[0, 0, 1, 1], [0.5, 0, 1, 1], [0, 0.56, 0.62, 1], [0.62, 0, 1, 0.42], [0, 0, 0.3, 0.5]];
const POR_CIMA = [[], [[24, 6, 390]], [[128, -56, 318], [-40, 34, 338]], [[-178, -62, 262], [70, -112, 268], [62, 26, 340]], [[-196, -58, 240], [-6, -128, 238], [200, -78, 246], [10, 32, 330]], [[-196, -58, 230], [-6, -128, 226], [200, -86, 236], [-70, 22, 270], [140, 16, 290]], [[-196, -58, 226], [-20, -128, 220], [190, -92, 226], [-110, 16, 240], [60, -30, 220], [150, 34, 270]]];
const naMarmita = (u, v) => { const [e, f, d, t] = CANTOS; const m = (i) => e[i] * (1 - u) * (1 - v) + f[i] * u * (1 - v) + d[i] * u * v + t[i] * (1 - u) * v; return [m(0), m(1)]; };
const pedacosProntos = new Map();
/* A divisa segue o desenho da própria comida: onde há um grão claro ele
   avança, onde há sombra ele recua. Feito uma vez e guardado. */
function pedaco(k, i) {
  const chave = `${k}|${i}`; if (pedacosProntos.has(chave)) return pedacosProntos.get(chave);
  const { img } = prontas.get(`mm_${k}`); const [W, H] = BASES.pr_marmita; const t = novaTela(W, H); const g = t.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, W, H);
  if (i) {
    const [u0, v0, u1, v1] = PARTES[i]; const f = (x) => (x <= 0 ? -0.3 : x >= 1 ? 1.3 : x); const r = novaTela(W / 14, H / 14); const q = r.getContext('2d'); q.beginPath();
    [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].forEach(([u, v], n) => { const [x, y] = naMarmita(f(u), f(v)); if (n) q.lineTo(x / 14, y / 14); else q.moveTo(x / 14, y / 14); }); q.closePath(); q.fill();
    const rampa = novaTela(W, H); const gr = rampa.getContext('2d', { willReadFrequently: true }); gr.imageSmoothingQuality = 'high'; gr.drawImage(r, 0, 0, W, H);
    const mini = novaTela(W / 20, H / 20); mini.getContext('2d').drawImage(t, 0, 0, W / 20, H / 20); const media = novaTela(W, H); const gm = media.getContext('2d', { willReadFrequently: true }); gm.drawImage(mini, 0, 0, W, H);
    const d = g.getImageData(0, 0, W, H); const a = gr.getImageData(0, 0, W, H).data; const m = gm.getImageData(0, 0, W, H).data; const p = d.data;
    for (let n = 0; n < p.length; n += 4) {
      const luz = (p[n] - m[n] + p[n + 1] - m[n + 1] + p[n + 2] - m[n + 2]) / 3; const x = (n / 4) % W; const y = Math.floor(n / 4 / W);
      const onda = Math.sin(x * 0.043 + y * 0.021) * 0.12 + Math.sin(x * 0.11 - y * 0.09) * 0.07; const v = (a[n + 3] / 255 + Math.max(-0.42, Math.min(0.42, luz / 105)) + onda - 0.46) / 0.09; p[n + 3] *= Math.max(0, Math.min(1, v));
    }
    g.putImageData(d, 0, 0);
  }
  pedacosProntos.set(chave, t); return t;
}

export class Cena {
  /* caixa = elemento da página; ou medida fixa {w,h} para gerar um retrato */
  constructor(caixa, cena, fixo) {
    this.caixa = caixa; this.fixo = fixo; this.tela = document.createElement('canvas'); this.g = this.tela.getContext('2d'); this.aux = novaTela(1, 1); this.camada = novaTela(1, 1);
    this.corpos = []; this.caldas = []; this.bases = []; this.saindo = []; this.semImagem = []; this.fim = false; this.quadroId = 0; this.vez = 0; this.zoom = 0; this.folga = 0; this.esc = cena.escala;
    this.quieto = !!fixo || matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.medir();
    if (!fixo) {
      const area = caixa.querySelector('.vr-canvas'); area.replaceChildren(this.tela);
      this.observa = new ResizeObserver(() => { this.medir(); this.desenhar(); this.acordar(); }); this.observa.observe(area);
    }
    this.aplicar(cena, true);
    if (!fixo) caixa.classList.add('vr-pronto');
  }

  medir() {
    if (this.fixo) { this.w = this.fixo.w; this.h = this.fixo.h; this.d = 1; } else {
      const r = this.caixa.querySelector('.vr-canvas').getBoundingClientRect(); this.d = Math.min(2, window.devicePixelRatio || 1); this.w = r.width; this.h = r.height; this.folga = Math.max(0, r.height - this.caixa.clientHeight);
    }
    this.tela.width = Math.max(1, this.w * this.d); this.tela.height = Math.max(1, this.h * this.d);
  }

  async atualizar(cena) {
    const vez = ++this.vez; try { await prepararCena(cena); } catch { /* sem rede: usa o que já tem */ }
    if (!this.fim && vez === this.vez) this.aplicar(cena, false);
  }

  aplicar(cena, primeira) {
    this.cena = cena; this.semImagem = cena.itens.filter((i) => i.tipo === 'texto').map((i) => (i.qtd > 1 ? `${i.qtd}x ${i.nome}` : i.nome));
    this.trocarBase(cena, primeira);
    const [bw, bh] = BASES[cena.base]; const area = ONDE[areaDe(cena.base)] || [bw / 2, bh * 0.4, bw * 0.28, bh * 0.16];
    this.area = [area[0] - bw / 2, area[1] - bh / 2, area[2], area[3]];
    /* quantas peças de cada ingrediente; com muitos sabores cai menos de cada */
    const quer = new Map(); const soltos = cena.itens.filter((i) => i.tipo === 'peca' || i.tipo === 'solta');
    const cheio = Math.min(1, 34 / Math.max(1, soltos.reduce((s, i) => s + (PECAS[i.k] ? PECAS[i.k].q : 5) * Math.min(2, i.qtd), 0)));
    const pequena = Math.min(1, (this.area[2] * this.area[3]) / (cena.base.startsWith('ac') ? 30000 : 40000));
    const ladosUsados = [];
    for (const it of cena.itens) {
      if (it.tipo === 'peca' || it.tipo === 'solta') {
        const p = PECAS[it.k] || { q: 5 }; const n = Math.max(it.k === 'sorvete' ? 1 : 3, Math.round(p.q * Math.max(0.55, cheio) * Math.max(cena.base === 'hotdog' ? 0.75 : 0.42, pequena))) * Math.min(3, it.qtd);
        for (let i = 0; i < Math.min(n, it.k === 'sorvete' ? 2 : 22); i++) quer.set(`${it.id}|${it.k}#${i}`, { it, i });
      } else if (it.tipo === 'pote') for (let i = 0; i < it.qtd && ladosUsados.length < LADOS.length; i++) { ladosUsados.push(1); quer.set(`${it.id}|pote#${i}`, { it, i, lado: true }); }
      else if (it.tipo === 'monte') { if (ladosUsados.length < LADOS.length) { ladosUsados.push(1); for (let i = 0; i < 4; i++) quer.set(`${it.id}|${it.k}#${i}`, { it, i, lado: true, monte: true }); } } else if (it.tipo === 'porcao') quer.set(`${it.id}|${it.k}`, { it, i: 0 });
    }
    for (let i = this.corpos.length - 1; i >= 0; i--) if (!quer.has(this.corpos[i].id) && !(this.corpos[i].oregano && cena.oregano)) { const [c] = this.corpos.splice(i, 1); this.saindo.push(Object.assign(c, { vx: c.x < 0 ? -1100 : 1100, v: 700, a: 1 })); }
    const chegada = primeira ? (cena.base.startsWith('pz') && cena.abre.length ? 0.28 + cena.abre.length * 0.42 : 0.42) : 0.04; let ordem = 0; const novos = [];
    if (cena.oregano && !this.corpos.some((c) => c.oregano)) { const s = sorteio('oregano'); for (let i = 0; i < 26; i++) { const a = s() * 6.283; const r = Math.sqrt(s()) * 0.94; novos.push(this.novo({ id: `oregano#${i}`, oregano: true, k: 'p-rucula', q: i % 3, w: 13 + s() * 7, x: this.area[0] + Math.cos(a) * r * this.area[2], y: this.area[1] + Math.sin(a) * r * this.area[3], giro: s() * 6.283, espera: chegada + s() * 0.3 })); } }
    for (const [id, q] of quer) {
      if (this.corpos.some((c) => c.id === id)) continue;
      const s = sorteio(id); const { it } = q; let c;
      if (it.tipo === 'peca' || it.tipo === 'monte') {
        const p = PECAS[it.k]; const w = p.t * (cena.base === 'hotdog' ? 0.62 : cena.base.startsWith('pz') ? 1 : 0.92) * (0.92 + s() * 0.16);
        c = { k: `p-${it.k}`, q: q.i % p.n, w, giro: (s() - 0.5) * (['milho', 'ervilha', 'catupiry', 'frango', 'granola', 'sorvete', 'pacoca', 'ninho', 'brocolis'].includes(it.k) ? 0.9 : 6.2) };
      } else if (it.tipo === 'solta') c = { k: it.k, q: 0, w: it.k === 'batata_palha' ? 168 : 140, giro: (s() - 0.5) * 1.2 };
      else if (it.tipo === 'pote') c = { k: `pote-${it.k}`, q: 0, w: 214, giro: 0 };
      else c = { k: it.k, q: 0, w: 200, giro: 0, porcao: true, mm: cena.base === 'pr_marmita' && LEITO.has(it.k) };
      c = this.novo({ ...c, id, item: it.id, espera: chegada + ordem * (primeira ? 0.022 : 0.03) + s() * 0.06 });
      if (it.tipo === 'peca' || it.tipo === 'solta') Object.assign(c, this.vaga(c, s, [...this.corpos, ...novos])); else if (q.lado) { c.lado = true; c.monte = !!q.monte; c.i = q.i; } else { c.espera = chegada + ordem * 0.12; c.nova = true; }
      novos.push(c); ordem++;
    }
    this.corpos.push(...novos);
    this.arrumarPrato(); this.arrumarLados();
    for (const c of novos) { if (c.tx !== undefined) { c.x = c.tx; c.y = c.ty; if (c.tw) c.w = c.tw; } c.alt = primeira ? 1150 : 820; }
    if (this.temPorcao) this.corpos.sort((a, b) => (a.lado ? 1 : 0) - (b.lado ? 1 : 0) || (a.ty ?? a.y) - (b.ty ?? b.y));
    /* caldas: um fio por unidade, até três */
    const fios = new Map(); for (const it of cena.itens) if (it.tipo === 'calda') for (let i = 0; i < Math.min(3, it.qtd); i++) fios.set(`${it.id}|${it.k}#${i}`, { k: `calda-${it.k}`, i });
    this.caldas = this.caldas.filter((c) => { if (fios.has(c.id)) return true; c.some = true; return c.p > 0; });
    let nf = 0; for (const [id, f] of fios) if (!this.caldas.some((c) => c.id === id)) this.caldas.push({ id, k: f.k, vira: this.caldas.filter((c) => !c.some).length % 2, i: f.i, p: 0, a: 1, espera: chegada + (primeira ? Math.min(0.8, ordem * 0.022) + 0.45 : 0.1) + nf++ * 0.35 });
    this.acordar();
  }

  novo(c) { return { x: 0, y: 0, alt: 0, v: 0, amassa: 0, r: 0, ...c }; }

  /* a base muda abrindo do centro para a borda: molho espalha, queijo derrete */
  trocarBase(cena, primeira) {
    const atual = this.bases[this.bases.length - 1];
    if (primeira) {
      const fila = [...cena.abre, cena.base]; this.bases = fila.map((k, i) => ({ k, p: i ? 0 : 1, espera: i ? 0.3 + (i - 1) * 0.42 : 0 }));
      this.chao = { alt: 760, v: 0, amassa: 0, espera: 0 };
    } else if (!atual || atual.k !== cena.base) {
      const fila = this.bases.filter((b) => b.p > 0.5).slice(-1);
      if (cena.base.startsWith('pz') && atual) {
        const passos = atual.k === 'pz_massa' && cena.base !== 'pz_molho' && cena.abre.includes('pz_molho') ? ['pz_molho', cena.base] : [cena.base];
        this.bases = [...fila, ...passos.map((k, i) => ({ k, p: 0, espera: i * 0.4 }))];
      } else { this.bases = [{ k: cena.base, p: 1, espera: 0 }]; this.chao = { alt: 500, v: 0, amassa: 0, espera: 0 }; }
    }
  }

  /* escolhe, entre vários pontos, o mais longe das peças que já estão lá */
  vaga(c, s, outros) {
    const [ax, ay, rx, ry] = this.area; let bom = null; let nota = -1e9; const meio = Math.min(0.42, (c.w / 2) / rx); const fila = this.cena.base === 'hotdog';
    const perto = outros.filter((o) => !o.oregano && !o.lado && !o.porcao);
    if (c.w > 200) return { x: ax, y: ay - ry * 0.35 };
    for (let n = 0; n < 26; n++) {
      const a = s() * 6.283; const r = Math.sqrt(s()) * (1 - meio * 0.72); const x = ax + (fila ? (s() * 2 - 1) * rx * 0.92 : Math.cos(a) * r * rx); const y = ay + (fila ? (s() * 2 - 1) * ry : Math.sin(a) * r * ry);
      let d = 260; for (const o of perto) d = Math.min(d, Math.hypot(x - o.x, (y - o.y) * (rx / ry) * (fila ? 0.12 : 1)) - (o.w + c.w) * 0.3 * (o.item === c.item ? 1.25 : 1));
      if (d > nota) { nota = d; bom = { x, y }; }
    }
    if (/^ac|^sb|^mk|^hot/.test(this.cena.base)) bom.y -= Math.min(26, perto.filter((o) => Math.hypot(o.x - bom.x, o.y - bom.y) < 60).length * 9); /* empilha */
    return bom;
  }

  /* reparte o prato; quem já estava desliza para abrir espaço */
  arrumarPrato() {
    const p = this.corpos.filter((c) => c.porcao); this.temPorcao = p.length > 0; if (!p.length) return;
    const marmita = this.cena.base === 'pr_marmita'; const mostra = p.slice(0, 6); for (const c of p.slice(6)) { this.corpos.splice(this.corpos.indexOf(c), 1); const it = this.cena.itens.find((i) => i.id === c.item); if (it && it.nome) this.semImagem.push(it.nome); }
    const lugares = LUGARES_DO_PRATO[mostra.length]; const fila = [...mostra].sort((a, b) => ORDEM_NO_PRATO.indexOf(a.k) - ORDEM_NO_PRATO.indexOf(b.k));
    if (marmita) {
      const leito = fila.filter((c) => LEITO.has(c.k)).slice(0, PARTES.length); const cima = fila.filter((c) => !leito.includes(c));
      leito.forEach((c, i) => { c.mm = true; c.parte = i; c.tx = 0; c.ty = -900 + i; c.x = 0; });
      cima.forEach((c, i) => { const [x, y, w] = POR_CIMA[cima.length][i]; const [w0, h0] = PORCOES[c.k]; const it = this.cena.itens.find((q) => q.id === c.item && q.k === c.k); c.mm = false; c.tx = x; c.ty = y; c.tw = w * (h0 / w0 < 0.5 ? 1.12 : h0 / w0 > 0.8 ? 0.9 : 1) * (it && it.qtd > 1 ? 1.12 : 1); });
      return;
    }
    fila.forEach((c, i) => {
      const [fx, fy, fw] = lugares[i]; const it = this.cena.itens.find((q) => q.id === c.item && q.k === c.k); const mais = it && it.qtd > 1 ? 1 + Math.min(3, it.qtd - 1) * 0.1 : 1; const [w0, h0] = PORCOES[c.k];
      const fino = h0 / w0 < 0.5 ? 1.16 : h0 / w0 > 0.8 ? 0.86 : 1;
      { c.tx = fx * 330; c.ty = fy * 205 - 16; c.tw = (mostra.length === 1 ? 480 : 640) * fw * mais * fino; }
    });
  }

  arrumarLados() {
    const [bw, bh] = BASES[this.cena.base]; const usados = new Map(); const grupos = [];
    for (const c of this.corpos) if (c.lado) { const g = c.monte ? c.item : c.id; if (!grupos.includes(g)) grupos.push(g); usados.set(c, grupos.indexOf(g)); }
    this.nLados = grupos.length; const longe = Math.max(bw / 2, 250) + 92;
    for (const [c, g] of usados) {
      const [lx, ly] = LADOS[g % LADOS.length]; const x = lx * longe * (g > 1 ? 0.92 : 1); const y = (ly - 0.5) * Math.min(bh, 560) * 0.72 + (bh > 640 ? bh * 0.12 : 0);
      if (c.monte) { const m = [[-34, 6], [36, 10], [2, -20], [4, 26]][c.i]; c.tx = x + m[0]; c.ty = y + m[1]; c.tw = PECAS[c.k.slice(2)].t * 0.86; } else { c.tx = x; c.ty = y; }
    }
  }

  passo(dt) {
    let vivo = false; const b = this.chao;
    if (b.alt > 0.5 || b.v > 0) { b.v -= 5200 * dt; b.alt += b.v * dt; vivo = true; if (b.alt <= 0) { b.alt = 0; const f = Math.min(1, -b.v / 2600); b.amassa = f; b.v = b.v < -900 ? -b.v * 0.1 : 0; } } else { b.alt = 0; b.v = 0; }
    if (b.amassa > 0.004) { b.amassa *= Math.exp(-dt * 10); vivo = true; } else b.amassa = 0;
    if (b.alt < 1) for (const [i, k] of this.bases.entries()) if (i && k.p < 1) { if (k.espera > 0) k.espera -= dt; else k.p = Math.min(1, k.p + dt * 2.3); vivo = true; }
    for (const c of this.corpos) {
      if (c.espera > 0) { c.espera -= dt; vivo = true; } else if (c.alt > 0.5 || c.v > 0) {
        c.v -= 6000 * dt; c.alt += c.v * dt; vivo = true;
        if (c.alt <= 0) { c.alt = 0; const f = Math.min(1, -c.v / 2600); c.amassa = f; c.v = c.v < -1100 ? -c.v * (c.w > 170 ? 0.1 : 0.2) : 0; if (c.w > 170) b.amassa = Math.max(b.amassa, f * 0.5); else b.amassa = Math.max(b.amassa, f * 0.12); }
      } else { c.alt = 0; c.v = 0; }
      if (c.amassa > 0.004) { c.amassa *= Math.exp(-dt * 12); vivo = true; } else c.amassa = 0;
      if (!c.alt && c.espera <= 0 && (c.fundido || 0) < 1) { c.fundido = Math.min(1, (c.fundido || 0) + dt * 2.6); vivo = true; }
      c.r = c.giro + Math.min(1, c.alt / 700) * (c.w > 170 ? 0.16 : 1.1);
      if (c.tx !== undefined && !c.mm) for (const [de, para] of [['x', 'tx'], ['y', 'ty'], ['w', 'tw']]) if (c[para] !== undefined && Math.abs(c[para] - c[de]) > 0.4) { c[de] += (c[para] - c[de]) * Math.min(1, dt * 9); vivo = true; }
    }
    for (const c of this.caldas) { if (c.some) { c.a -= dt * 3.4; vivo = true; } else if (c.espera > 0) { c.espera -= dt; vivo = true; } else if (c.p < 1) { c.p = Math.min(1, c.p + dt * 1.7); vivo = true; } }
    this.caldas = this.caldas.filter((c) => c.a > 0);
    for (const c of this.saindo) { c.x += c.vx * dt; c.v -= 2600 * dt; c.alt += c.v * dt; c.a -= dt * 2.8; c.r += dt * 2; vivo = true; }
    this.saindo = this.saindo.filter((c) => c.a > 0);
    if (Math.abs(this.cena.escala - this.esc) > 0.002) { this.esc += (this.cena.escala - this.esc) * Math.min(1, dt * 8); vivo = true; } else this.esc = this.cena.escala;
    const [bw, bh] = BASES[this.cena.base]; const lados = Math.min(2, this.nLados || 0); const larg = bw + (lados ? (lados === 1 ? 300 : 470) : 0) + (this.fixo ? 90 : 90); const alt = bh + (this.nLados > 2 ? 150 : 0) + (this.fixo ? 110 : 120);
    const alvo = Math.min(this.w / larg, (this.h - this.folga) / alt); if (!this.zoom) this.zoom = alvo;
    const lado = lados === 1 ? -92 : 0; if (this.desvio === undefined) this.desvio = lado;
    if (Math.abs(lado - this.desvio) > 0.5) { this.desvio += (lado - this.desvio) * Math.min(1, dt * 8); vivo = true; } else this.desvio = lado;
    if (Math.abs(alvo - this.zoom) > 0.0004) { this.zoom += (alvo - this.zoom) * Math.min(1, dt * 7); vivo = true; } else this.zoom = alvo;
    return vivo;
  }

  desenhar() {
    const { g } = this; const w = this.tela.width; const h = this.tela.height; if (!this.zoom || !this.cena) return;
    const s = this.zoom * this.d; const sobra = this.folga * this.d; const e = this.esc; const [bw, bh] = BASES[this.cena.base];
    const cx = w / 2 + this.desvio * s; const cy = sobra + (h - sobra) / 2 - (this.fixo ? 22 * s : 0) + (this.nLados > 2 ? -50 * s : 0); const alt = this.chao.alt * s; const plana = /^(pz|pr_prato|po_|sb_[bp]|su_[ch]|ms)/.test(this.cena.base);
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h);
    /* sombra no chão */
    const perto = Math.max(0.12, 1 - this.chao.alt / 700); g.save(); const [sx, sy, sr, sa] = plana ? [14, 34 - bh * 0.05, bw * 0.515, 0.56] : this.cena.base === 'pr_marmita' ? [-26, bh * 0.5 - 52, bw * 0.36, 0.3] : [14, bh * 0.5 - bw * 0.09, bw * 0.4, 0.3];
    g.translate(cx + sx * s * e, cy + (sy + (plana ? 14 : 0)) * s * e); g.scale(1, plana ? (bh / bw) * 1.02 : sa);
    for (const [m, a] of [[1.06, 0.26], [0.99, 0.4]]) { const r = sr * m * s * e; const q = g.createRadialGradient(0, 0, r * 0.6, 0, 0, r); q.addColorStop(0, `rgba(43,14,44,${a * perto})`); q.addColorStop(1, 'rgba(43,14,44,0)'); g.fillStyle = q; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); }
    g.restore();
    /* base */
    g.save(); g.translate(cx, cy - alt + (bh / 2) * s * e); g.scale((1 + this.chao.amassa * 0.018) * e, (1 - this.chao.amassa * 0.045) * e); g.translate(0, (-bh / 2) * s);
    const cheia = this.bases.reduce((m, b, i) => (b.p >= 1 && prontas.has(b.k) ? i : m), 0);
    for (const [ib, b] of this.bases.entries()) {
      if (ib < cheia) continue; const im = this.pronta(b.k); if (!im || b.p <= 0) continue;
      if (b.p >= 1) { g.drawImage(im.img, (-bw / 2) * s, (-bh / 2) * s, bw * s, bh * s); continue; }
      const a = this.aux; const aw = Math.ceil(bw * s); const ah = Math.ceil(bh * s); if (a.width !== aw || a.height !== ah) { a.width = aw; a.height = ah; }
      const t = a.getContext('2d'); t.globalCompositeOperation = 'source-over'; t.clearRect(0, 0, aw, ah); t.drawImage(im.img, 0, 0, aw, ah); t.globalCompositeOperation = 'destination-in';
      const r = Math.max(1, (0.08 + b.p * 1.02) * aw * 0.56); t.save(); t.translate(aw / 2, ah / 2); t.scale(1, ah / aw); const q = t.createRadialGradient(0, 0, r * 0.8, 0, 0, r); q.addColorStop(0, '#000'); q.addColorStop(1, 'rgba(0,0,0,0)'); t.fillStyle = q; t.fillRect(-aw, -aw, aw * 2, aw * 2); t.restore();
      g.drawImage(a, (-bw / 2) * s, (-bh / 2) * s);
    }
    const cobre = this.caldas.length && !this.temPorcao;
    if (/^(pz_[mbds][^a]|pz_so|ac_|po_fritas)/.test(this.cena.base) || this.cena.base === 'pz_mussarela') this.assados(g, s, bw, bh);
    else if (this.cena.base === 'pr_marmita') {
      for (const c of this.corpos) if (c.mm) this.servido(g, c, s);
      /* o que está assentado fica atrás da borda da frente */
      g.save(); g.beginPath(); const p = (x, y) => [(x - bw / 2) * s, (y - bh / 2) * s]; g.moveTo(...p(-400, -1600)); g.lineTo(...p(1200, -1600)); g.lineTo(...p(1200, 196)); g.lineTo(...p(716, 210)); g.lineTo(...p(500, 316)); g.quadraticCurveTo(...p(390, 380), ...p(312, 390)); g.quadraticCurveTo(...p(270, 392), ...p(230, 366)); g.lineTo(...p(48, 222)); g.lineTo(...p(-400, 180)); g.closePath(); g.clip();
      for (const c of this.corpos) if (!c.mm && !c.lado && c.alt < 30) this.peca(g, c, s, 1); g.restore();
      for (const c of this.corpos) if (!c.mm && !c.lado && c.alt >= 30) this.peca(g, c, s, 1);
    } else for (const c of this.corpos) if (!c.lado) this.peca(g, c, s, 1);
    if (this.cena.base === 'hotdog') this.paoDaFrente(g, s, bw, bh);
    if (cobre) this.fios(g, s);
    g.restore();
    g.save(); g.translate(cx, cy); for (const c of this.corpos) if (c.lado) { this.chaoDoLado(g, c, s); this.peca(g, c, s, 1); }
    for (const c of this.saindo) if (c.mm) this.servido(g, c, s, Math.max(0, c.a)); else this.peca(g, c, s, Math.max(0, c.a)); g.restore();
  }

  /* Ingrediente assentado se funde com o que está embaixo: a mistura é
     feita numa camada à parte e a borda some por baixo do queijo/açaí. */
  assados(g, s, bw, bh) {
    const L = this.camada; const w = Math.ceil(bw * s * 1.1); const h = Math.ceil(bh * s * 1.1); if (L.width !== w || L.height !== h) { L.width = w; L.height = h; }
    const t = L.getContext('2d'); t.setTransform(1, 0, 0, 1, 0, 0); t.clearRect(0, 0, w, h); t.translate(w / 2, h / 2);
    const acai = this.cena.base.startsWith('ac'); const caindo = [];
    for (const c of this.corpos) {
      if (c.lado) continue; if (c.alt > 1 || c.espera > 0) { caindo.push(c); continue; }
      this.peca(t, c, s, 1); if (c.oregano || c.k === 'p-sorvete') continue;
      const q = sorteio(c.id + 'f'); const f = c.fundido || 0; const n = acai ? 3 : 4; t.save(); t.globalCompositeOperation = 'destination-out'; t.globalAlpha = (acai ? 0.55 : 0.92) * f;
      const fw = c.w * (FORMATO[c.k.slice(2)] || 0.46);
      for (let i = 0; i < n; i++) { const a = acai ? 0.5 + (i + q() * 0.7) * 0.72 : q() * 1.4 + i * (6.283 / n); const r = c.w * (acai ? 0.24 : 0.26 + q() * 0.2) * s; const d = fw * (acai ? 1.16 : 1.06 + q() * 0.1); t.drawImage(mancha(i + c.q), (c.x + Math.cos(a) * d) * s - r, (c.y + Math.sin(a) * d * 0.9) * s - r, r * 2, r * 2); }
      t.restore();
    }
    g.drawImage(L, -w / 2, -h / 2); for (const c of caindo) this.peca(g, c, s, 1);
  }

  paoDaFrente(g, s, bw, bh) {
    const im = this.pronta('hotdog'); if (!im) return; const X = (x) => (x - bw / 2) * s; const Y = (y) => (y - bh / 2) * s;
    g.save(); g.beginPath(); g.moveTo(X(-10), Y(400)); g.lineTo(X(-10), Y(250)); g.quadraticCurveTo(X(60), Y(212), X(180), Y(206)); g.lineTo(X(600), Y(203)); g.quadraticCurveTo(X(720), Y(206), X(780), Y(232)); g.lineTo(X(780), Y(400)); g.closePath(); g.clip();
    g.drawImage(im.img, X(0), Y(0), bw * s, bh * s); g.restore();
  }

  /* comida do leito: cai inteira e escurece de leve a vizinha */
  servido(g, c, s, alfa = 1) {
    if (!this.pronta(`mm_${c.k}`) || (c.espera > 0 && c.alt > 600)) return;
    const [bw, bh] = BASES.pr_marmita; const t = pedaco(c.k, c.parte || 0); const x = (c.x - bw / 2) * s; const y = (-bh / 2 - c.alt + c.amassa * 7) * s;
    if (c.parte && alfa === 1 && c.alt < 60) { const m = c.sombra || (c.sombra = novaTela(bw / 6, bh / 6)); if (c.sombraDe !== t) { const q = m.getContext('2d'); q.clearRect(0, 0, m.width, m.height); q.drawImage(t, 0, 0, m.width, m.height); q.globalCompositeOperation = 'source-in'; q.fillStyle = '#1a0a03'; q.fillRect(0, 0, m.width, m.height); q.globalCompositeOperation = 'source-over'; c.sombraDe = t; } g.save(); g.globalAlpha = 0.34; g.drawImage(m, x - 5 * s, y - 3 * s, bw * s, bh * s); g.restore(); }
    g.save(); g.globalAlpha = alfa; g.drawImage(t, x, y, bw * s, bh * s); g.restore();
  }

  chaoDoLado(g, c, s) { if (c.monte) return; const f = Math.max(0, 1 - c.alt / 520); g.save(); g.translate((c.x + 8) * s, (c.y + 40) * s); g.scale(1, 0.42); const q = g.createRadialGradient(0, 0, 40 * s, 0, 0, 128 * s); q.addColorStop(0, `rgba(43,14,44,${0.55 * f})`); q.addColorStop(1, 'rgba(43,14,44,0)'); g.fillStyle = q; g.beginPath(); g.arc(0, 0, 128 * s, 0, 7); g.fill(); g.restore(); }

  peca(g, c, s, alfa) {
    const im = this.pronta(c.k); if (!im) return; if (c.espera > 0 && c.alt > 600) return;
    const folha = c.k.startsWith('p-'); const lw = folha ? CELULA : im.img.naturalWidth; const lh = folha ? CELULA : im.img.naturalHeight; const w = c.w * s; const h = (w * lh) / lw; const sx = folha ? (c.q || 0) * CELULA : 0;
    const f = Math.max(0, 1 - c.alt / 420);
    if (f > 0 && !c.oregano && !c.k.startsWith('pote') && alfa === 1) {
      const m = sombraDe(c.k, c.q || 0, sx, lw, lh); const k = w / (lw * m.e); g.save(); g.globalAlpha = (c.porcao ? 0.62 : 0.72) * f * f; g.translate((c.x + 5) * s, (c.y + (c.porcao ? 13 : 8) + c.alt * 0.05) * s); g.rotate(c.r); g.drawImage(m.t, -(m.t.width * k) / 2, -(m.t.height * k) / 2, m.t.width * k, m.t.height * k); g.restore();
    }
    g.save(); g.globalAlpha = alfa; g.translate(c.x * s, (c.y - c.alt) * s + (c.amassa * h) * 0.05); g.scale(1 + c.amassa * 0.05, 1 - c.amassa * 0.12); g.rotate(c.r); g.drawImage(im.img, sx, 0, lw, lh, -w / 2, -h / 2, w, h); g.restore();
  }

  fios(g, s) {
    const [ax, ay, rx, ry] = this.area; const hot = this.cena.base === 'hotdog';
    for (const c of this.caldas) {
      const im = this.pronta(c.k); if (!im || c.p <= 0) continue;
      const w = rx * 2 * (hot ? 0.98 : 1.02) * s; const h = Math.max(ry * 2.05, hot ? 92 : 0) * s; g.save(); g.globalAlpha = Math.max(0, c.a); g.translate((ax + (c.i - 0.5) * 6) * s, (ay - (hot ? 4 : 6)) * s); if (c.vira) g.scale(-1, 1); if (c.i === 2) g.scale(1, -1);
      g.beginPath(); g.rect(-w / 2 - 4, -h, w * c.p + 4, h * 2); g.clip();
      g.save(); g.globalAlpha *= 0.32; g.filter = 'none'; const m = sombraDe(c.k, 0, 0, im.img.naturalWidth, im.img.naturalHeight); const k = w / (im.img.naturalWidth * m.e); g.drawImage(m.t, -(m.t.width * k) / 2 + 3 * s, -(m.t.height * (h / (im.img.naturalHeight * m.e))) / 2 + 9 * s, m.t.width * k, m.t.height * (h / (im.img.naturalHeight * m.e))); g.restore();
      g.drawImage(im.img, -w / 2, -h / 2, w, h); g.restore();
    }
  }

  pronta(k) { const v = prontas.get(k); if (v) return v; baixar(k).then(() => this.acordar()).catch(() => {}); return null; }

  acordar() {
    if (this.quadroId || this.fim || this.fixo) return; let antes = 0;
    const quadro = (t) => {
      this.quadroId = 0; if (this.fim) return; const dt = Math.min(0.034, antes ? (t - antes) / 1000 : 0.016); antes = t; let vivo = true;
      if (this.quieto) { this.assentarTudo(); vivo = false; } else { this.passo(dt / 2); vivo = this.passo(dt / 2); }
      this.desenhar(); if (vivo) this.quadroId = requestAnimationFrame(quadro);
    };
    this.quadroId = requestAnimationFrame(quadro);
  }

  assentarTudo() { let vivo = true; for (let i = 0; i < 500 && vivo; i++) vivo = this.passo(0.02); }

  estado() { return { cena: this.cena.base, pecas: this.corpos.map((c) => c.k), caldas: this.caldas.filter((c) => !c.some).map((c) => c.k), semImagem: this.semImagem, parado: !this.quadroId }; }

  destruir() { this.fim = true; cancelAnimationFrame(this.quadroId); if (this.observa) this.observa.disconnect(); this.tela.remove(); }
}
/* Retrato parado do produto pronto, para a lista do cardápio. */
export async function retratoDaCena(cena, w, h) { await prepararCena(cena); const c = new Cena(null, cena, { w, h }); c.assentarTudo(); c.desenhar(); return c.tela; }
