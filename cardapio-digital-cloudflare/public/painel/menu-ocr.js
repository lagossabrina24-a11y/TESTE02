'use strict';
/* Leitor de foto de cardápio no próprio navegador, sem mandar a foto para
   fora e sem depender de site de terceiros: o Tesseract e o idioma
   português ficam em /painel/ocr/.
   1) prepara a foto: tamanho certo, sombra removida, fundo escuro
      invertido, foto torta endireitada;
   2) lê as palavras com a posição de cada uma;
   3) MenuParser.linesFromWords remonta "nome ... preço" por coluna. */
(function (root) {
  const PASTA = '/painel/ocr';
  const LADO_MAX = 2600; // celular guarda 4000px+; acima disto só fica lento
  const LADO_MIN = 1900; // foto pequena é ampliada: letra miúda não lê

  function tela(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }

  async function abrir(file) {
    if (root.createImageBitmap) {
      try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* tenta pelo <img> */ }
    }
    const url = URL.createObjectURL(file);
    try {
      return await new Promise((ok, erro) => {
        const img = new Image();
        img.onload = () => ok(img);
        img.onerror = () => erro(Object.assign(new Error('Não consegui abrir essa foto. Envie em JPG ou PNG (um print da tela também serve).'), { fotoInvalida: true }));
        img.src = url;
      });
    } finally { setTimeout(() => URL.revokeObjectURL(url), 2000); }
  }

  /* cinza com a luz igualada: divide cada ponto pelo brilho médio em volta */
  function limpar(origem) {
    const w = origem.width; const h = origem.height; const ctx = origem.getContext('2d', { willReadFrequently: true });
    const img = ctx.getImageData(0, 0, w, h); const d = img.data; const n = w * h; const g = new Uint8Array(n);
    for (let i = 0; i < n; i++) g[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8;
    const passo = Math.max(12, Math.round(Math.max(w, h) / 60)); const mw = Math.ceil(w / passo); const mh = Math.ceil(h / passo);
    const soma = new Float32Array(mw * mh); const conta = new Uint32Array(mw * mh);
    for (let y = 0; y < h; y++) { const my = ((y / passo) | 0) * mw; for (let x = 0; x < w; x++) { const k = my + ((x / passo) | 0); soma[k] += g[y * w + x]; conta[k]++; } }
    let fundo = soma.map((s, i) => s / conta[i]);
    const ordenado = Float32Array.from(fundo).sort(); const escuro = ordenado[ordenado.length >> 1] < 105;
    if (escuro) { for (let i = 0; i < n; i++) g[i] = 255 - g[i]; fundo = fundo.map((v) => 255 - v); }
    const suave = new Float32Array(mw * mh);
    for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
      let s = 0; let c = 0;
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const yy = y + j; const xx = x + i; if (yy < 0 || xx < 0 || yy >= mh || xx >= mw) continue; s += fundo[yy * mw + xx]; c++; }
      suave[y * mw + x] = s / c;
    }
    for (let y = 0; y < h; y++) {
      const fy = Math.min(mh - 1.001, Math.max(0, y / passo - 0.5)); const y0 = fy | 0; const ty = fy - y0; const y1 = Math.min(mh - 1, y0 + 1);
      for (let x = 0; x < w; x++) {
        const fx = Math.min(mw - 1.001, Math.max(0, x / passo - 0.5)); const x0 = fx | 0; const tx = fx - x0; const x1 = Math.min(mw - 1, x0 + 1);
        const b = (suave[y0 * mw + x0] * (1 - tx) + suave[y0 * mw + x1] * tx) * (1 - ty) + (suave[y1 * mw + x0] * (1 - tx) + suave[y1 * mw + x1] * tx) * ty;
        const v = Math.max(0, Math.min(255, (g[y * w + x] / Math.max(20, b) - 0.35) * 425)); const o = (y * w + x) * 4;
        d[o] = v; d[o + 1] = v; d[o + 2] = v; d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return origem;
  }

  /* ângulo em que as linhas de texto ficam mais "deitadas" */
  function inclinacao(c) {
    const k = Math.min(1, 900 / Math.max(c.width, c.height)); const p = tela(c.width * k, c.height * k); const ctx = p.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(c, 0, 0, p.width, p.height); const d = ctx.getImageData(0, 0, p.width, p.height).data; const pts = [];
    const mx = p.width * 0.04; const my = p.height * 0.04;
    for (let y = my | 0; y < p.height - my; y++) for (let x = mx | 0; x < p.width - mx; x += 2) if (d[(y * p.width + x) * 4] < 120) pts.push(x, y);
    if (pts.length < 400) return 0;
    const nota = (graus) => {
      const t = Math.tan(graus * Math.PI / 180); const linhas = new Uint32Array(p.height * 2 + 4); const m = p.height / 2;
      for (let i = 0; i < pts.length; i += 2) { const y = Math.round(pts[i + 1] - pts[i] * t + m); if (y >= 0 && y < linhas.length) linhas[y]++; }
      let s = 0; for (let i = 1; i < linhas.length; i++) { const v = linhas[i] - linhas[i - 1]; s += v * v; } return s;
    };
    let melhor = 0; let topo = nota(0) * 1.02;
    for (let a = -8; a <= 8; a += 0.5) { const v = nota(a); if (v > topo) { topo = v; melhor = a; } }
    for (let a = melhor - 0.4; a <= melhor + 0.4; a += 0.1) { const v = nota(a); if (v > topo) { topo = v; melhor = a; } }
    return melhor;
  }
  function girar(c, graus) {
    if (Math.abs(graus) < 0.15) return c;
    const r = -graus * Math.PI / 180; const s = Math.abs(Math.sin(r)); const k = Math.abs(Math.cos(r)); const n = tela(c.width * k + c.height * s, c.width * s + c.height * k); const ctx = n.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, n.width, n.height); ctx.translate(n.width / 2, n.height / 2); ctx.rotate(r); ctx.drawImage(c, -c.width / 2, -c.height / 2); return n;
  }

  async function preparar(file) {
    const img = await abrir(file); const w = img.width || img.naturalWidth; const h = img.height || img.naturalHeight; const lado = Math.max(w, h);
    const k = lado > LADO_MAX ? LADO_MAX / lado : lado < LADO_MIN ? Math.min(2.2, LADO_MIN / lado) : 1;
    const c = tela(w * k, h * k); const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.imageSmoothingQuality = 'high'; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
    if (img.close) img.close();
    limpar(c); return girar(c, inclinacao(c));
  }

  /* Lê a foto. Devolve { categories, text, quality }. Tenta dois modos de
     leitura e fica com o que achou mais produtos com preço. */
  async function ler(file, { aoProgredir = () => {}, cancelado = () => false, registrar = () => {} } = {}) {
    aoProgredir('preparando a foto', 0); const imagem = await preparar(file); if (cancelado()) return null;
    const worker = await root.Tesseract.createWorker('por', 1, {
      workerPath: `${PASTA}/worker.min.js`, corePath: PASTA, langPath: PASTA, workerBlobURL: false,
      logger: (m) => { if (m && m.status === 'recognizing text') aoProgredir('lendo a foto', m.progress); else aoProgredir('preparando o leitor (só na primeira vez)', 0); },
    });
    registrar(worker);
    let melhor = null;
    for (const modo of ['11', '3']) {
      if (cancelado()) break;
      await worker.setParameters({ tessedit_pageseg_mode: modo, preserve_interword_spaces: '1' });
      const { data } = await worker.recognize(imagem);
      const linhas = root.MenuParser.linesFromWords(data.words || [], data.lines || []); const lido = root.MenuParser.parseMenuText(linhas.join('\n'));
      const quality = root.MenuParser.assessImportQuality(lido.categories); const r = { categories: lido.categories, text: linhas.join('\n'), quality };
      if (!melhor || quality.valid - quality.bad * 0.5 > melhor.quality.valid - melhor.quality.bad * 0.5) melhor = r;
      if (quality.ok && quality.badRatio < 0.12) break;
    }
    return melhor;
  }
  root.MenuOcr = { ler, preparar };
})(window);
