/* Montagem do lanche: cada ingrediente é uma imagem realista com fundo
   transparente, todas no mesmo ângulo e com a mesma luz. Aqui elas caem,
   empilham, fazem sombra uma na outra e saem quando o cliente tira.

   INGREDIENTE NOVO: salvar <nome>.webp e mini-<nome>.webp em
   /cliente/montagem/, medir em MEDIDAS (tamanho, ponto de apoio e quanto
   ele levanta a pilha) e ensinar o nome em RECONHECER. */
import { Cena, VERSAO, descrever, prepararCena, retratoDaCena, miniaturaDaCena } from './cenas.js?v=5';

const MEDIDAS = {
  base: { w: 817, h: 447, ax: 407, ay: 289, sobe: 121 },
  carne: { w: 829, h: 466, ax: 411, ay: 301, sobe: 130 },
  carne2: { w: 829, h: 466, ax: 411, ay: 301, sobe: 130 },
  queijo: { w: 1053, h: 525, ax: 528, ay: 175, sobe: 12 },
  queijo2: { w: 1057, h: 527, ax: 530, ay: 175, sobe: 12 },
  alface: { w: 1000, h: 483, ax: 503, ay: 194, sobe: 26 },
  alface2: { w: 1045, h: 483, ax: 503, ay: 195, sobe: 26 },
  bacon: { w: 966, h: 363, ax: 480, ay: 161, sobe: 20 },
  bacon2: { w: 995, h: 374, ax: 501, ay: 173, sobe: 20 },
  topo: { w: 881, h: 536, ax: 440, ay: 354, sobe: 200 },
  ovo: { w: 946, h: 418, ax: 473, ay: 176, sobe: 18 },
  empanado: { w: 828, h: 488, ax: 414, ay: 320, sobe: 128 },
  grelhado: { w: 828, h: 442, ax: 414, ay: 274, sobe: 88 },
  tomate: { w: 902, h: 398, ax: 465, ay: 186, sobe: 24 },
  picles: { w: 897, h: 397, ax: 459, ay: 186, sobe: 18 },
  cebola_l: { w: 873, h: 397, ax: 443, ay: 182, sobe: 16 },
  calabresa_l: { w: 896, h: 394, ax: 453, ay: 185, sobe: 24 },
  rucula_l: { w: 1052, h: 459, ax: 541, ay: 175, sobe: 24 },
  cebolacar: { w: 1086, h: 486, ax: 543, ay: 179, sobe: 30 },
  palha: { w: 1066, h: 488, ax: 533, ay: 187, sobe: 38 },
  presunto_l: { w: 936, h: 442, ax: 474, ay: 171, sobe: 16 },
  prato: { w: 1053, h: 525, ax: 528, ay: 175, sobe: 12 },
  prato2: { w: 1057, h: 527, ax: 530, ay: 175, sobe: 12 },
  mussarela: { w: 1053, h: 525, ax: 528, ay: 175, sobe: 12 },
  mussarela2: { w: 1057, h: 527, ax: 530, ay: 175, sobe: 12 },
};
/* tipo: imagens que se alternam quando o ingrediente repete */
const IMAGENS = {
  carne: ['carne', 'carne2'], empanado: ['empanado'], grelhado: ['grelhado'],
  queijo: ['queijo', 'queijo2'], prato: ['prato', 'prato2'], mussarela: ['mussarela', 'mussarela2'],
  presunto: ['presunto_l'], calabresa: ['calabresa_l'], bacon: ['bacon', 'bacon2'], ovo: ['ovo'], cebolacar: ['cebolacar'], palha: ['palha'],
  cebola: ['cebola_l'], picles: ['picles'], tomate: ['tomate'], rucula: ['rucula_l'], alface: ['alface', 'alface2'],
};
const RECHEIO = ['carne', 'empanado', 'grelhado', 'calabresa', 'presunto'];
const QUEIJOS = ['queijo', 'prato', 'mussarela'];
const semAcento = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/* A ordem importa: o primeiro que bater vale. null = não temos a imagem. */
const RECONHECER = [
  [/catupiry|requeijao|cremoso|cream cheese|gorgonzola|parmesao|coalho|molho|maionese|ketchup|catchup|mostarda|barbecue|geleia|farofa/, null],
  [/soja|vegetal|vegan|vegetarian|carne (seca|de sol|louca|moida|desfiada)|desfiad|atum|camarao|falafel|grao de bico|salsicha|cupim|costela/, null],
  [/\bpao\b|\bpaes\b|brioche|gergelim|australiano/, 'pao'],
  [/bacon|panceta/, 'bacon'], [/\bovos?\b|\begg\b/, 'ovo'],
  [/batata palha|\bpalha\b/, 'palha'], [/cebola (caramelizada|crispy|frita|na chapa|empanada)|onion/, 'cebolacar'], [/cebola/, 'cebola'],
  [/picles|pepino/, 'picles'], [/tomate/, 'tomate'], [/rucula|agriao|espinafre/, 'rucula'],
  [/frango grelhado|file de frango|peito de frango(?!.*(empanad|crocante|crispy))/, 'grelhado'], [/frango|chicken|empanad|peixe|tilapia|fish/, 'empanado'],
  [/calabresa|linguica|pepperoni|toscana/, 'calabresa'], [/presunto|peito de peru|mortadela|lombo|salame/, 'presunto'],
  [/cheddar/, 'queijo'], [/mussarela|muzzarela|mozzarella|mucarela|provolone|queijo (branco|minas)/, 'mussarela'], [/queijo/, 'prato'],
  [/alface|salada|\bfolhas\b/, 'alface'],
  [/carne|hamburguer|burger|smash|blend|picanha|\bbife\b|contra ?file/, 'carne'],
];
export function reconhecer(nome) {
  const n = semAcento(nome);
  const achado = RECONHECER.find(([re]) => re.test(n));
  return achado ? achado[1] : null;
}
/* "Alface e tomate" são duas camadas. */
export function reconhecerTodos(nome) {
  const partes = String(nome || '').split(/,|\/|\+|&|\be\b|\bcom\b/i).filter((p) => p.trim()); const lista = [];
  for (const p of partes) { const t = reconhecer(p); if (t && !lista.includes(t)) lista.push(t); }
  if (!lista.length) { const t = reconhecer(nome); if (t) lista.push(t); }
  return lista;
}
/* Molho e creme vão num potinho ao lado do lanche, cada um com a sua cor. */
const POTE = { w: 331, h: 246, ax: 165, ay: 192, sobe: 0 };
const MOLHOS = [
  ['barbecue', /barbecue|\bbbq\b/], ['ketchup', /ketchup|catchup|molho de tomate/], ['mostarda', /mostarda/],
  ['verde', /verde|ervas|pesto|chimichurri|salsinha|cebolinha|temperada/],
  ['cheddar', /cheddar (cremoso|liquido|derretido)|(creme|molho|calda) de cheddar/],
  ['pimenta', /molho.*pimenta|pimenta.*molho|picante|sriracha|geleia|apimentad/],
  ['cremoso', /catupiry|requeijao|cream cheese|cremoso|molho (branco|ranch|de alho|de queijo)|creme de alho|gorgonzola|tartaro/],
  ['maionese', /maionese|aioli/], ['especial', /molho/],
];
for (const [cor] of MOLHOS) MEDIDAS[`pote-${cor}`] = POTE;
export function reconhecerMolho(nome) {
  const n = semAcento(nome);
  if (reconhecer(nome) || /frango|carne|peixe|calabresa|chocolate|doce de leite|bits|sem molho/.test(n)) return null;
  const achado = MOLHOS.find(([, re]) => re.test(n));
  return achado ? achado[0] : null;
}
const MINI_DA_CAMADA = { pao: 'base', presunto: 'presunto_l', calabresa: 'calabresa_l', cebola: 'cebola_l', rucula: 'rucula_l' };
export function miniatura(nome, forma = 'lanche') {
  if (forma !== 'lanche') return miniaturaDaCena(nome, forma);
  const molho = reconhecerMolho(nome);
  if (molho) return `/cliente/montagem/mini-pote-${molho}.webp?v=${VERSAO}`;
  const tipo = reconhecer(nome);
  return tipo ? `/cliente/montagem/mini-${MINI_DA_CAMADA[tipo] || tipo}.webp?v=${VERSAO}` : miniaturaDaCena(nome, 'porcao');
}

const MAX_CAMADAS = 12;
const MAX_POTES = 4;
const LUGARES = [[472, 66], [-472, 66], [215, 132], [-215, 132]]; /* direita, esquerda e à frente */
const LARGURA = 1080; /* unidades do desenho que cabem na largura da tela */
const imagens = new Map();
const novaTela = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); return c; };
function baixar(k) {
  if (!imagens.has(k)) {
    const img = new Image(); img.src = `/cliente/montagem/${k}.webp?v=${VERSAO}`;
    imagens.set(k, img.decode().then(() => ({ img, sombra: fazerSombra(img, MEDIDAS[k]) })).catch((e) => { imagens.delete(k); throw e; }));
  }
  return imagens.get(k);
}
/* Silhueta borrada em 1/8 do tamanho, feita uma vez por imagem. */
function fazerSombra(img, m) {
  const p = 12; let t = novaTela(Math.ceil(m.w / 8) + p * 2, Math.ceil(m.h / 8) + p * 2); let g = t.getContext('2d');
  g.drawImage(img, p, p, m.w / 8, m.h / 8); g.globalCompositeOperation = 'source-in'; g.fillStyle = '#1c0803'; g.fillRect(0, 0, t.width, t.height);
  for (let n = 0; n < 3; n++) {
    const b = novaTela(t.width, t.height); g = b.getContext('2d'); g.globalAlpha = 1 / 9; g.globalCompositeOperation = 'lighter';
    for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) g.drawImage(t, x * 1.6, y * 1.6);
    t = b;
  }
  return t;
}
/* Baixa o pão, a carne e o que mais o produto usa. */
export async function preparar(nomes = []) {
  const chaves = new Set(['base', 'topo', 'carne']);
  for (const n of nomes) {
    for (const t of reconhecerTodos(n)) for (const k of IMAGENS[t] || []) chaves.add(k);
    const molho = reconhecerMolho(n); if (molho) chaves.add(`pote-${molho}`);
  }
  await Promise.all([...chaves].map(baixar));
}
/* ---------- descrição do lanche ----------
   O que vai entre os pães: o que a loja cadastrou ou, sem cadastro, o
   que o nome e a descrição citam. null = recheio sem imagem. */
const CLASSICOS = [[/x[- ]?tudo|completo|monstro/, 'Bacon, Ovo, Presunto, Alface, Tomate'], [/x[- ]?salada/, 'Alface, Tomate'], [/x[- ]?egg/, 'Ovo'], [/x[- ]?bacon/, 'Bacon'], [/x[- ]?frango/, 'Frango grelhado'], [/x[- ]?calabresa/, 'Calabresa']];
const SEM_IMAGEM = /soja|vegetal|vegan|vegetarian|carne (seca|de sol|louca|moida|desfiada)|atum|camarao|falafel|grao de bico|cupim|costela|pulled|pernil|natural|misto quente|queijo quente/;
/* só o 3D sabe mostrar estes (op.tres) */
const SO_TRES = /costela|cupim|pulled|pernil|carne (seca|de sol|louca|desfiada)|soja|vegetal|vegan|vegetarian|falafel|grao de bico/;
function descreverLanche(produto, op) {
  const nome = semAcento(produto.name); const tudo = `${nome} ${semAcento(produto.description)}`; const base = Array.isArray(produto.baseIngredients) ? produto.baseIngredients : [];
  const tres = !!op.tres && SO_TRES.test(tudo) && !/misto|queijo quente|natural/.test(nome);
  if (SEM_IMAGEM.test(nome) && !tres) return /misto|queijo quente/.test(nome) ? descrever(produto, 'porcao', op) : null;
  const tirados = op.tirados || new Set(); const lista = []; const tipos = new Set();
  const por = (n) => { if (tres && SO_TRES.test(semAcento(n))) { if (!tipos.has('tres')) { tipos.add('tres'); lista.push(n); } return; } if (op.tres && !reconhecerTodos(n).length && (reconhecerMolho(n) || /coalho/.test(semAcento(n)))) { lista.push(n); return; } const novos = reconhecerTodos(n).filter((t) => !tipos.has(t)); if (novos.length) { novos.forEach((t) => tipos.add(t)); lista.push(n); } };
  (base.length ? base : produto.builder ? [] : String(produto.description || '').split(/,|;|\n/)).forEach(por);
  if (!base.length && !produto.builder) {
    const c = CLASSICOS.find(([re]) => re.test(nome)); if (c && lista.length < 2) c[1].split(', ').forEach(por);
    if (/bacon|ovo|egg|cheddar|frango|chicken|calabresa|cebola|picles/.test(nome)) por(produto.name);
  }
  if (tres && !tipos.has('tres')) { tipos.add('tres'); lista.push(SO_TRES.test(nome) ? produto.name : 'Costela'); }
  if (!tipos.has('tres') && !RECHEIO.slice(0, 4).some((t) => tipos.has(t))) {
    if (SEM_IMAGEM.test(tudo)) return null;
    const t = reconhecerTodos(produto.name).find((x) => RECHEIO.includes(x)) || 'carne'; const n = { carne: 'Carne', empanado: 'Frango empanado', grelhado: 'Frango grelhado', calabresa: 'Calabresa', presunto: 'Presunto' }[t]; tipos.add(t); lista.push(n);
  }
  if (!tipos.has('pao')) lista.unshift('Pão');
  if (!QUEIJOS.some((t) => tipos.has(t)) && (produto.builder || !base.length) && (produto.builder || lista.length <= 2 || /\bx[- ]/.test(nome))) lista.push('Queijo');
  const andares = /tripl/.test(nome) ? 3 : /dupl|double/.test(nome) ? 2 : 1;
  const nc = /\b([2-4]|dois|duas|tres)\s+(carnes|hamburgueres|smashs|smash|blends|burgers)/.exec(tudo); const carnes = nc ? Number(nc[1]) || (nc[1] === 'tres' ? 3 : 2) : andares;
  const itens = lista.filter((n) => !tirados.has(n)).map((n) => { const t = reconhecer(n); return { id: `base:${n}`, nome: n, qtd: RECHEIO.slice(0, 3).includes(t) ? carnes : QUEIJOS.includes(t) ? andares : 1, adicional: false }; });
  for (const e of op.extras || []) itens.push({ id: `extra:${e.id}`, nome: e.nome, qtd: e.qtd, adicional: true });
  return { lanche: true, itens, semPao: [...tirados].some((n) => reconhecer(n) === 'pao') };
}
/* Produto + forma -> o que desenhar. null = usar a foto da loja. */
export function cenaDoProduto(produto, forma, op = {}) {
  if (!forma) return null;
  return forma === 'lanche' ? descreverLanche(produto, op) : descrever(produto, forma, op);
}
export async function montar(caixa, spec) {
  if (!spec.lanche) { await prepararCena(spec); return new Cena(caixa, spec); }
  await preparar(spec.itens.map((i) => i.nome));
  return new Montagem(caixa, spec);
}
/* Baixa antes o que os adicionais podem pedir. */
export function adiantar(produto, forma, nomes) {
  if (forma === 'lanche') return preparar(nomes);
  const c = descrever(produto, forma, { extras: nomes.map((nome, i) => ({ id: i, nome, qtd: 1 })) });
  return c ? prepararCena(c) : Promise.resolve();
}
/* Imagem parada do produto pronto, para a lista. */
export async function retrato(spec, w, h) {
  if (!spec.lanche) return retratoDaCena(spec, w, h);
  await preparar(spec.itens.map((i) => i.nome));
  for (const k of new Set(['base', 'topo', 'carne', ...spec.itens.flatMap((i) => reconhecerTodos(i.nome).flatMap((t) => IMAGENS[t] || []))])) prontas.set(k, await baixar(k));
  const m = new Montagem(null, spec, { w, h }); for (let i = 0; i < 700 && m.passo(0.02); i++); m.desenhar(); return m.tela;
}
const ORDEM = ['carne', 'empanado', 'grelhado', 'calabresa', 'queijo', 'prato', 'mussarela', 'presunto', 'bacon', 'ovo', 'cebolacar', 'palha', 'cebola', 'picles', 'tomate', 'rucula', 'alface'];
const POR_ANDAR = new Set(['carne', 'empanado', 'grelhado', 'queijo', 'prato', 'mussarela']);

class Montagem {
  constructor(caixa, spec, fixo) {
    this.caixa = caixa; this.fixo = fixo;
    this.tela = document.createElement('canvas'); this.g = this.tela.getContext('2d');
    this.pilha = novaTela(1, 1); this.gp = this.pilha.getContext('2d');
    if (!fixo) caixa.querySelector('.vr-canvas').replaceChildren(this.tela);
    this.camadas = []; this.potes = []; this.saindo = []; this.desvio = 0; this.semImagem = []; this.fim = false; this.quadroId = 0; this.vez = 0;
    this.quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.medir(); this.zoom = 0;
    if (!fixo) this.observa = new ResizeObserver(() => { this.medir(); this.desenhar(); this.acordar(); }); if (!fixo) this.observa.observe(caixa.querySelector('.vr-canvas'));
    this.aplicar(spec, true);
    if (!fixo) caixa.classList.add('vr-pronto');
  }

  medir() {
    if (this.fixo) { this.d = 1; this.w = this.fixo.w; this.h = this.fixo.h; this.folga = 0; for (const c of [this.tela, this.pilha]) { c.width = this.w; c.height = this.h; } return; }
    const r = this.caixa.querySelector('.vr-canvas').getBoundingClientRect();
    this.d = Math.min(2, window.devicePixelRatio || 1); this.w = r.width; this.h = r.height;
    this.folga = Math.max(0, r.height - this.caixa.clientHeight); /* o desenho passa por trás do título */
    for (const c of [this.tela, this.pilha]) { c.width = Math.max(1, r.width * this.d); c.height = Math.max(1, r.height * this.d); }
  }

  async atualizar(spec) {
    const vez = ++this.vez;
    try { await preparar(spec.itens.map((i) => i.nome)); } catch { /* sem rede: monta o que já tem */ }
    if (!this.fim && vez === this.vez) this.aplicar(spec, false);
  }

  /* Compara o que está montado com o que foi pedido: cai o que falta, sai o que sobra. */
  aplicar(spec, primeira) {
    const quer = new Map(); this.semImagem = []; const querPotes = [];
    let total = 0;
    for (const it of spec.itens) {
      const molho = it.adicional && reconhecerMolho(it.nome);
      if (molho) {
        const cabe = Math.min(it.qtd, MAX_POTES - querPotes.length);
        for (let n = 0; n < cabe; n++) querPotes.push({ id: `${it.id}#${n}`, k: `pote-${molho}` });
        if (cabe < it.qtd) this.semImagem.push(`${cabe ? '+ ' : ''}${it.qtd - cabe}x ${it.nome}`);
        continue;
      }
      const tipos = reconhecerTodos(it.nome).filter((t) => IMAGENS[t]);
      if (!tipos.length) { if (it.adicional) this.semImagem.push(it.qtd > 1 ? `${it.qtd}x ${it.nome}` : it.nome); continue; }
      for (const tipo of tipos) {
        const cabe = Math.min(it.qtd, MAX_CAMADAS - total); total += cabe;
        if (cabe < it.qtd) this.semImagem.push(`+ ${it.qtd - cabe}x ${it.nome}`);
        if (cabe) quer.set(`${it.id}|${tipo}`, { tipo, qtd: cabe });
      }
    }
    for (let i = this.camadas.length - 1; i >= 0; i--) {
      const c = this.camadas[i]; if (c.pao) continue;
      const q = quer.get(c.id); const tem = this.camadas.filter((x) => x.id === c.id).length;
      if (!q || tem > q.qtd) this.tirar(i);
    }
    const novos = [];
    for (const [id, q] of quer) for (let n = this.camadas.filter((c) => c.id === id).length; n < q.qtd; n++) novos.push({ id, tipo: q.tipo, andar: n });
    /* na abertura monta por andares: carne e queijo, carne e queijo, o resto por cima */
    if (primeira) {
      const nivel = (x) => (POR_ANDAR.has(x.tipo) ? x.andar : 9);
      novos.sort((a, b) => nivel(a) - nivel(b) || ORDEM.indexOf(a.tipo) - ORDEM.indexOf(b.tipo));
    }
    const temPao = this.camadas.some((c) => c.pao);
    if (temPao && spec.semPao) for (let i = this.camadas.length - 1; i >= 0; i--) if (this.camadas[i].pao) this.tirar(i);
    if (!temPao && !spec.semPao) { this.camadas.unshift(this.nova('pao', 'base', true)); this.camadas.push(this.nova('pao', 'topo', true)); }
    const fecha = () => { const i = this.camadas.findIndex((c) => c.k === 'topo'); return i < 0 ? this.camadas.length : i; };
    for (const n of novos) {
      const lista = IMAGENS[n.tipo]; const iguais = this.camadas.filter((c) => c.tipo === n.tipo).length;
      const c = this.nova(n.id, lista[iguais % lista.length], false, n.tipo); this.camadas.splice(fecha(), 0, c);
    }
    this.assentar();
    if (primeira) this.camadas.forEach((c, i) => { c.y = c.alvo + 1300; c.espera = i * 0.13; });
    else {
      const caindo = this.camadas.filter((c) => c.nova && c.k !== 'topo');
      caindo.forEach((c, i) => { c.y = c.alvo + 900; c.espera = 0.12 + i * 0.12; });
      const topo = this.camadas[fecha()];
      if (topo && caindo.length) { if (topo.nova) topo.y = topo.alvo + 430; topo.espera = 0.5 + caindo.length * 0.12; topo.levanta = true; }
    }
    this.camadas.forEach((c) => { c.nova = false; });
    this.arrumarPotes(querPotes, primeira ? this.camadas.length * 0.13 : 0.1);
    this.acordar();
  }

  /* Quem já estava fica onde está; o potinho novo cai no lugar livre. */
  arrumarPotes(quer, espera) {
    for (let i = this.potes.length - 1; i >= 0; i--) {
      if (quer.some((q) => q.id === this.potes[i].id)) continue;
      const [p] = this.potes.splice(i, 1); const [px, py] = LUGARES[p.lugar];
      this.saindo.push(Object.assign(p, { x: px, y: p.y - py, vx: px < 0 ? -1500 : 1500, v: 500, a: 1 }));
    }
    for (const q of quer) {
      if (this.potes.some((p) => p.id === q.id)) continue;
      const lugar = LUGARES.findIndex((_, i) => !this.potes.some((p) => p.lugar === i));
      this.potes.push(Object.assign(this.nova(q.id, q.k), { lugar, y: 1000, espera }));
    }
    this.potes.sort((a, b) => LUGARES[a.lugar][1] - LUGARES[b.lugar][1]);
  }

  nova(id, k, pao, tipo) { return { id, k, pao, tipo, y: 0, v: 0, alvo: 0, espera: 0, amassa: 0, giro: (Math.random() - 0.5) * 0.16, r: 0, nova: true }; }

  tirar(i) { const [c] = this.camadas.splice(i, 1); this.saindo.push(Object.assign(c, { x: 0, vx: 1500, v: 500, a: 1 })); }

  assentar() { let y = 0; for (const c of this.camadas) { c.alvo = y; y += MEDIDAS[c.k].sobe; } return y; }

  passo(dt) {
    let vivo = false;
    for (const c of this.camadas) {
      if (c.levanta) { c.espera -= dt; c.y += (c.alvo + 430 - c.y) * Math.min(1, dt * 13); c.v = 0; if (c.espera <= 0) c.levanta = false; vivo = true; }
      else if (c.espera > 0) { c.espera -= dt; vivo = true; }
      else if (c.y > c.alvo + 0.5 || c.v > 0) {
        c.v -= 6200 * dt; c.y += c.v * dt; vivo = true;
        if (c.y <= c.alvo) {
          c.y = c.alvo; const f = Math.min(1, -c.v / 2600); c.amassa = f; c.v = c.v < -900 ? -c.v * 0.13 : 0;
          for (const b of this.camadas) { if (b === c) break; b.amassa = Math.max(b.amassa, f * 0.6); }
        }
      } else if (c.y < c.alvo - 0.5) { c.y += (c.alvo - c.y) * Math.min(1, dt * 16); vivo = true; } else { c.y = c.alvo; c.v = 0; }
      if (c.amassa > 0.004) { c.amassa *= Math.exp(-dt * 11); vivo = true; } else c.amassa = 0;
      c.r = c.giro * Math.min(1, Math.max(0, (c.y - c.alvo) / 600));
    }
    for (const p of this.potes) {
      if (p.espera > 0) { p.espera -= dt; vivo = true; } else if (p.y > 0.5 || p.v > 0) {
        p.v -= 6200 * dt; p.y += p.v * dt; vivo = true;
        if (p.y <= 0) { p.y = 0; p.v = p.v < -900 ? -p.v * 0.12 : 0; }
      } else { p.y = 0; p.v = 0; }
      p.r = p.giro * Math.min(1, p.y / 600);
    }
    for (const c of this.saindo) { c.x += c.vx * dt; c.v -= 2600 * dt; c.y += c.v * dt; c.a -= dt * 2.6; c.r = c.x / 2600; vivo = true; }
    this.saindo = this.saindo.filter((c) => c.a > 0);
    /* abre espaço para os potinhos e recentraliza quando há só um lado */
    const dir = this.potes.some((p) => p.lugar === 0); const esq = this.potes.some((p) => p.lugar === 1);
    const desvio = dir === esq ? 0 : dir ? -56 : 56;
    if (Math.abs(desvio - this.desvio) > 0.5) { this.desvio += (desvio - this.desvio) * Math.min(1, dt * 8); vivo = true; } else this.desvio = desvio;
    const alvo = Math.min((this.w * (dir || esq ? 0.93 : 0.88)) / (dir && esq ? 1290 : dir || esq ? 1190 : LARGURA), ((this.h - this.folga) * 0.9) / (this.assentar() + 440));
    if (!this.zoom) this.zoom = alvo;
    if (Math.abs(alvo - this.zoom) > 0.0004) { this.zoom += (alvo - this.zoom) * Math.min(1, dt * 7); vivo = true; }
    return vivo;
  }

  desenhar() {
    const { g, gp } = this; const w = this.tela.width; const ht = this.tela.height; if (!this.zoom) return;
    const s = this.zoom * this.d; const sobra = this.folga * this.d; const h = ht - sobra; const cx = w / 2 + this.desvio * s;
    const alto = this.assentar() + 340; /* do chão ao alto do pão, com a frente do pão de baixo */
    const chao = sobra + Math.min(h - 175 * s, h / 2 + (alto * s) / 2 - 150 * s);
    g.clearRect(0, 0, w, ht);
    const perto = Math.max(0.15, 1 - Math.max(0, this.camadas[0] ? this.camadas[0].y : 900) / 900);
    g.save(); g.translate(cx + 10 * s, chao + 20 * s); g.scale(1, 0.3);
    for (const [r, a] of [[560, 0.34], [430, 0.42]]) {
      const q = g.createRadialGradient(0, 0, r * 0.45 * s, 0, 0, r * s); q.addColorStop(0, `rgba(43,14,44,${a * perto})`); q.addColorStop(1, 'rgba(43,14,44,0)');
      g.fillStyle = q; g.beginPath(); g.arc(0, 0, r * s, 0, 7); g.fill();
    }
    g.restore();
    gp.setTransform(1, 0, 0, 1, 0, 0); gp.clearRect(0, 0, w, ht);
    let desce = 0;
    this.camadas.forEach((c, i) => {
      const m = MEDIDAS[c.k]; const im = this.pronta(c.k); if (!im) return;
      if (i) {
        const alt = Math.max(0, c.y - c.alvo); const f = Math.max(0, 1 - alt / 520);
        if (f > 0) {
          gp.save(); gp.globalCompositeOperation = 'source-atop'; gp.globalAlpha = 0.8 * f * f; const k = 8 * s;
          gp.drawImage(im.sombra, cx - m.ax * s - 12 * k, chao - c.alvo * s + desce - m.ay * s - 12 * k + (20 + alt * 0.05) * s, im.sombra.width * k, im.sombra.height * k); gp.restore();
        }
      }
      gp.save(); gp.translate(cx, chao - c.y * s + desce); gp.rotate(c.r); gp.scale(1 + c.amassa * 0.022, 1 - c.amassa * 0.07);
      gp.drawImage(im.img, -m.ax * s, -m.ay * s, m.w * s, m.h * s); gp.restore();
      desce += c.amassa * 0.07 * m.sobe * s;
    });
    g.drawImage(this.pilha, 0, 0);
    for (const p of this.potes) {
      const im = this.pronta(p.k); if (!im) continue;
      const [px, py] = LUGARES[p.lugar]; const x = cx + px * s; const y = chao + py * s; const f = Math.max(0, 1 - p.y / 520);
      g.save(); g.translate(x + 12 * s, y + 12 * s); g.scale(1, 0.42);
      const q = g.createRadialGradient(0, 0, 60 * s, 0, 0, 195 * s); q.addColorStop(0, `rgba(43,14,44,${0.62 * f})`); q.addColorStop(1, 'rgba(43,14,44,0)');
      g.fillStyle = q; g.beginPath(); g.arc(0, 0, 195 * s, 0, 7); g.fill(); g.restore();
      g.save(); g.translate(x, y - p.y * s); g.rotate(p.r); g.drawImage(im.img, -POTE.ax * s, -POTE.ay * s, POTE.w * s, POTE.h * s); g.restore();
    }
    for (const c of this.saindo) {
      const m = MEDIDAS[c.k]; const im = this.pronta(c.k); if (!im) continue;
      g.save(); g.globalAlpha = Math.max(0, c.a); g.translate(cx + c.x * s, chao - c.y * s); g.rotate(c.r); g.drawImage(im.img, -m.ax * s, -m.ay * s, m.w * s, m.h * s); g.restore();
    }
  }

  pronta(k) {
    const v = prontas.get(k); if (v) return v;
    baixar(k).then((x) => { prontas.set(k, x); this.acordar(); }).catch(() => {}); return null;
  }

  acordar() {
    if (this.quadroId || this.fim || this.fixo) return;
    let antes = 0;
    const quadro = (t) => {
      this.quadroId = 0; if (this.fim) return;
      const dt = Math.min(0.034, antes ? (t - antes) / 1000 : 0.016); antes = t;
      let vivo = true;
      if (this.quieto) { for (let i = 0; i < 300 && vivo; i++) vivo = this.passo(0.02); vivo = false; } else { this.passo(dt / 2); vivo = this.passo(dt / 2); }
      this.desenhar();
      if (vivo) this.quadroId = requestAnimationFrame(quadro);
    };
    this.quadroId = requestAnimationFrame(quadro);
  }

  estado() { return { camadas: this.camadas.map((c) => c.k), potes: this.potes.map((p) => p.k), semImagem: this.semImagem, parado: !this.quadroId }; }

  destruir() { this.fim = true; cancelAnimationFrame(this.quadroId); if (this.observa) this.observa.disconnect(); this.tela.remove(); }
}
const prontas = new Map();
