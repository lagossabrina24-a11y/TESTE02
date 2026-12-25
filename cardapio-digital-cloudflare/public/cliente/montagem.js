/* Montagem do lanche: cada ingrediente é uma imagem realista com fundo
   transparente, todas no mesmo ângulo e com a mesma luz. Aqui elas caem,
   empilham, fazem sombra uma na outra e saem quando o cliente tira.

   INGREDIENTE NOVO: salvar <nome>.webp e mini-<nome>.webp em
   /cliente/montagem/, medir em MEDIDAS (tamanho, ponto de apoio e quanto
   ele levanta a pilha) e ensinar o nome em RECONHECER. */
const VERSAO = '1';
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
  prato: { w: 1053, h: 525, ax: 528, ay: 175, sobe: 12 },
  prato2: { w: 1057, h: 527, ax: 530, ay: 175, sobe: 12 },
  mussarela: { w: 1053, h: 525, ax: 528, ay: 175, sobe: 12 },
  mussarela2: { w: 1057, h: 527, ax: 530, ay: 175, sobe: 12 }
};
/* tipo: imagens que se alternam quando o ingrediente repete */
const IMAGENS = {
  carne: ['carne', 'carne2'], queijo: ['queijo', 'queijo2'], prato: ['prato', 'prato2'],
  mussarela: ['mussarela', 'mussarela2'], bacon: ['bacon', 'bacon2'], alface: ['alface', 'alface2'], ovo: ['ovo'],
};
const semAcento = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/* A ordem importa: o primeiro que bater vale. null = não temos a imagem. */
const RECONHECER = [
  [/catupiry|requeijao|cremoso|cream cheese|gorgonzola|provolone|parmesao|coalho|brie|molho|maionese|geleia|farofa|bits/, null],
  [/soja|vegetal|vegan|vegetarian|carne (seca|de sol|louca|moida|desfiada)|frango|peixe|tilapia|calabresa|linguica|salsicha|pernil|atum|camarao|falafel|grao de bico|desfiad|mortadela|presunto|cupim/, null],
  [/\bpao\b|\bpaes\b|brioche|gergelim/, 'pao'],
  [/bacon/, 'bacon'],
  [/\bovos?\b|\begg\b/, 'ovo'],
  [/cheddar/, 'queijo'],
  [/mussarela|muzzarela|mozzarella|mucarela|queijo (branco|minas)/, 'mussarela'],
  [/queijo/, 'prato'],
  [/alface|salada/, 'alface'],
  [/carne|hamburguer|burger|smash|blend|picanha|\bbife\b/, 'carne'],
];
export function reconhecer(nome) {
  const n = semAcento(nome);
  const achado = RECONHECER.find(([re]) => re.test(n));
  return achado ? achado[1] : null;
}
export function miniatura(nome) {
  const tipo = reconhecer(nome);
  return tipo ? `/cliente/montagem/mini-${tipo === 'pao' ? 'base' : tipo}.webp?v=${VERSAO}` : '';
}

const MAX_CAMADAS = 12;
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
  for (const n of nomes) for (const k of IMAGENS[reconhecer(n)] || []) chaves.add(k);
  await Promise.all([...chaves].map(baixar));
}
/* spec: { itens: [{ id, nome, qtd, adicional }], semPao } */
export async function montar(caixa, spec) {
  await preparar(spec.itens.map((i) => i.nome));
  return new Montagem(caixa, spec);
}
const ORDEM = ['carne', 'queijo', 'prato', 'mussarela', 'bacon', 'ovo', 'alface'];

class Montagem {
  constructor(caixa, spec) {
    this.caixa = caixa;
    this.tela = document.createElement('canvas'); this.g = this.tela.getContext('2d');
    this.pilha = novaTela(1, 1); this.gp = this.pilha.getContext('2d');
    caixa.querySelector('.vr-canvas').replaceChildren(this.tela);
    this.camadas = []; this.saindo = []; this.semImagem = []; this.fim = false; this.quadroId = 0; this.vez = 0;
    this.quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.medir(); this.zoom = 0;
    this.observa = new ResizeObserver(() => { this.medir(); this.desenhar(); this.acordar(); }); this.observa.observe(caixa.querySelector('.vr-canvas'));
    this.aplicar(spec, true);
    caixa.classList.add('vr-pronto');
  }

  medir() {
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
    const quer = new Map(); this.semImagem = [];
    let total = 0;
    for (const it of spec.itens) {
      const tipo = reconhecer(it.nome);
      if (!IMAGENS[tipo]) { if (it.adicional) this.semImagem.push(it.qtd > 1 ? `${it.qtd}x ${it.nome}` : it.nome); continue; }
      const cabe = Math.min(it.qtd, MAX_CAMADAS - total); total += cabe;
      if (cabe < it.qtd) this.semImagem.push(`+ ${it.qtd - cabe}x ${it.nome}`);
      if (cabe) quer.set(it.id, { tipo, qtd: cabe });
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
      const nivel = (x) => (ORDEM.indexOf(x.tipo) <= 3 ? x.andar : 9);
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
    this.acordar();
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
    for (const c of this.saindo) { c.x += c.vx * dt; c.v -= 2600 * dt; c.y += c.v * dt; c.a -= dt * 2.6; c.r = c.x / 2600; vivo = true; }
    this.saindo = this.saindo.filter((c) => c.a > 0);
    const alvo = Math.min((this.w * 0.88) / LARGURA, ((this.h - this.folga) * 0.9) / (this.assentar() + 440));
    if (!this.zoom) this.zoom = alvo;
    if (Math.abs(alvo - this.zoom) > 0.0004) { this.zoom += (alvo - this.zoom) * Math.min(1, dt * 7); vivo = true; }
    return vivo;
  }

  desenhar() {
    const { g, gp } = this; const w = this.tela.width; const ht = this.tela.height; if (!this.zoom) return;
    const s = this.zoom * this.d; const sobra = this.folga * this.d; const h = ht - sobra; const cx = w / 2;
    const alto = this.assentar() + 340; /* do chão ao alto do pão, com a frente do pão de baixo */
    const chao = sobra + Math.min(h - 175 * s, h / 2 + (alto * s) / 2 - 150 * s);
    g.clearRect(0, 0, w, ht);
    const perto = Math.max(0.15, 1 - Math.max(0, this.camadas[0] ? this.camadas[0].y : 900) / 900);
    g.save(); g.translate(cx + 10 * s, chao + 20 * s); g.scale(1, 0.3);
    for (const [r, a] of [[560, 0.34], [430, 0.42]]) {
      const q = g.createRadialGradient(0, 0, r * 0.45 * s, 0, 0, r * s); q.addColorStop(0, `rgba(66,28,10,${a * perto})`); q.addColorStop(1, 'rgba(66,28,10,0)');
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
    if (this.quadroId || this.fim) return;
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

  estado() { return { camadas: this.camadas.map((c) => c.k), semImagem: this.semImagem, parado: !this.quadroId }; }

  destruir() { this.fim = true; cancelAnimationFrame(this.quadroId); this.observa.disconnect(); this.tela.remove(); }
}
const prontas = new Map();
