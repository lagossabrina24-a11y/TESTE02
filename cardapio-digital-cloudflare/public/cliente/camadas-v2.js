'use strict';
/* Composição fotorrealista em camadas (substitui o modelo 3D
   procedural, rejeitado no aparelho: achatado, bolinhas na borda,
   borrado). Cada ingrediente é uma FOTO com transparência, empilhada
   com profundidade: arrastar inclina o conjunto suavemente como
   UM objeto só (camadas praticamente coladas, separação mínima
   só para dar profundidade — pedido da Sabrina: mexer é o
   produto em si, ingredientes não se separam), pinça/rolagem
   dá zoom, Centralizar volta. Ingrediente adicionado CAI de cima e
   pousa; excluído sobe e sai. Escala muda com o tamanho escolhido.
   Limite honesto: inclinação suave de foto composta, não giro 360
   de objeto. */
(function () {
  const reduzMovimento = window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Estrutura que sempre sustenta o produto, mesmo quando a
     descrição do dono só lista a cobertura (ex.: "Calabresa, cebola
     e mussarela" — a massa e o molho entram por baixo). Se o dono
     cadastrou a estrutura em "o que já vem" e o cliente excluiu,
     ela sai de verdade. */
  const ESTRUTURA = {
    pizzaria: ['massa', 'molho'],
    hamburgueria: ['paoBaixo'],
    acaiteria: ['acai'],
    restaurante: ['prato'],
    generico: ['massa'],
  };
  const TOPO = { hamburgueria: 'paoTopo' };
  /* Posição/escala de cada camada no palco (fração do palco). */
  const POSE = {
    pizzaria: { padrao: { w: 0.86, x: 0.5, y: 0.52 }, cobertura: { w: 0.7, x: 0.5, y: 0.52 } },
    acaiteria: { padrao: { w: 0.76, x: 0.5, y: 0.54 }, cobertura: { w: 0.52, x: 0.5, y: 0.5 } },
    restaurante: { padrao: { w: 0.52, x: 0.5, y: 0.52 } },
    generico: { padrao: { w: 0.84, x: 0.5, y: 0.52 }, cobertura: { w: 0.72, x: 0.5, y: 0.52 } },
  };
  const POSE_RESTAURANTE = {
    arroz: { w: 0.56, x: 0.38, y: 0.44 }, feijao: { w: 0.4, x: 0.68, y: 0.38 },
    carne: { w: 0.54, x: 0.64, y: 0.62 }, frango: { w: 0.54, x: 0.64, y: 0.62 },
    salada: { w: 0.44, x: 0.3, y: 0.66 }, fritas: { w: 0.46, x: 0.72, y: 0.3 },
    farofa: { w: 0.36, x: 0.5, y: 0.3 }, ovo: { w: 0.42, x: 0.42, y: 0.6 },
    chocolate: { w: 0.56, x: 0.5, y: 0.52 }, queijo: { w: 0.6, x: 0.5, y: 0.52 },
  };
  const ESPESSURA_BURGER = {
    paoBaixo: 0.09, carne: 0.085, queijo: 0.045, ovo: 0.055, bacon: 0.05,
    alface: 0.06, alfaceTomate: 0.06, tomate: 0.04, cebola: 0.04,
    molho: 0.025, catupiry: 0.04, paoTopo: 0.14, fritas: 0.06, oregano: 0.01,
  };
  /* Ordem canônica da montagem: massa embaixo, cobertura por cima,
     independente da ordem em que o dono listou os ingredientes. */
  const ORDEM_CAMADA = {
    massa: 0, paoBaixo: 0, acai: 0, arroz: 0,
    molho: 1, feijao: 1,
    queijo: 2, carne: 2,
    frango: 3, calabresa: 4, presunto: 4, bacon: 4, ovo: 4,
    tomate: 5, alface: 5, alfaceTomate: 5, salada: 5,
    milho: 6, cebola: 6, catupiry: 5, borda: 8, pimentao: 6, cogumelo: 6, carneMoida: 4, palmito: 6,
    massaCrua: 0, molhoEspiral: 1, queijoRalado: 2,
    tigelaVazia: 0, tigelaAcai: 1, pratoVazio: 0,
    morango: 3, banana: 4, granola: 5, pacoca: 6, leite: 7, leiteCondensado: 8,
    chocolate: 9, oregano: 10, manjericao: 9, azeitona: 7, fritas: 6, farofa: 6,
    paoTopo: 99,
  };

  function mountCamadas(container, opts) {
    const { segmento, pack, product, chosen, removidos } = opts;
    const palco = container.querySelector('.vr-canvas');
    if (!palco || !pack || !pack.camadas) {
      container.classList.add('vr-sem3d');
      const dica = container.querySelector('.vr-dica');
      if (dica) dica.textContent = 'Visual não carregou agora — feche e abra o produto de novo.';
      return { update() {}, dispose() {} };
    }
    /* Fundo neutro claro e geometria em estilo INLINE, com nome de
       arquivo novo (camadas-v2.js): mesmo que o aparelho tenha CSS
       antigo em cache (fundo escuro, sem as classes .cam-*), o
       visual monta igual. NENHUM mix-blend-mode: as camadas tem
       alpha proprio e opaco (defeito do Samsung Internet 23/12:
       tomate invisivel sobre fundo escuro com multiply). */
    container.style.cssText += ';position:relative;width:100%;height:372px;'
      + 'margin-bottom:2px;overflow:hidden;touch-action:none;'
      + 'cursor:grab;user-select:none;-webkit-user-select:none;'
      + 'background:radial-gradient(circle at 50% 46%,rgba(255,122,26,0.22) 0%,rgba(255,122,26,0.06) 42%,rgba(255,122,26,0) 68%)';
    palco.style.cssText += ';position:absolute;inset:0;touch-action:none;z-index:2;perspective:900px';
    palco.innerHTML = '<div class="cam-sombra"></div><div class="cam-pilha"></div><div class="cam-brilho"></div>';
    container.querySelectorAll('.vr-controles button').forEach((b) => {
      b.style.cssText += ';background:rgba(255,255,255,0.1);color:#fff;'
        + 'border:1px solid rgba(255,255,255,0.22);border-radius:999px;min-width:34px;'
        + 'backdrop-filter:blur(8px);'
        + 'height:34px;padding:0 12px;font-size:15px;font-weight:700';
    });
    const controlesEl = container.querySelector('.vr-controles');
    if (controlesEl) controlesEl.style.cssText += ';position:absolute;right:10px;bottom:10px;'
      + 'display:flex;gap:6px;z-index:5';
    const carregandoEl = container.querySelector('.vr-carregando');
    if (carregandoEl) carregandoEl.style.display = 'none';
    const dicaEl = container.querySelector('.vr-dica');
    if (dicaEl) dicaEl.style.cssText += ';position:absolute;left:12px;bottom:16px;'
      + 'max-width:58%;font-size:11.5px;line-height:1.35;color:rgba(255,255,255,0.55);'
      + 'pointer-events:none;z-index:5';
    /* A foto de espera sai do DOM assim que as camadas montam:
       nunca sobrepõe a montagem, mesmo com CSS antigo em cache. */
    const fotoEspera = container.querySelector('.vr-fallback');
    if (fotoEspera) fotoEspera.remove();
    const pilha = palco.querySelector('.cam-pilha');
    const sombra = palco.querySelector('.cam-sombra');
    const brilho = palco.querySelector('.cam-brilho');
    /* SEM transition no transform: ela brigava com o dedo e dava a
       sensacao de travado/artificial. O movimento e fisico (rAF):
       arrastar responde 1:1, soltar tem inercia e retorno elastico. */
    pilha.style.cssText += ';position:absolute;inset:0;transform-style:preserve-3d;'
      + 'transition:none;will-change:transform;transform-origin:50% 52%';
    brilho.style.cssText += ';position:absolute;left:50%;top:42%;width:96%;height:72%;'
      + 'translate:-50% -50%;border-radius:50%;pointer-events:none;z-index:3;opacity:0.5;'
      + 'background:radial-gradient(ellipse at 38% 30%,rgba(255,255,255,0.34),rgba(255,255,255,0) 58%);'
      + 'will-change:transform,opacity';
    sombra.style.cssText += ';position:absolute;left:50%;top:80%;width:78%;height:46px;'
      + 'translate:-50% -50%;border-radius:50%;pointer-events:none;'
      + 'background:radial-gradient(ellipse at center,rgba(0,0,0,0.74),transparent 68%);'
      + 'filter:blur(6px)';
    const elementos = new Map(); /* id -> {el, pose} */
    let disposed = false;
    let inclinacaoX = 0; let inclinacaoY = 0; let zoom = 1; let panX = 0; let panY = 0;
    /* fisica do gesto: inclinacao ampla (topo/bordas/lados bem
       visiveis), velocidade para inercia e mola de retorno */
    const MAX_Y = 14; const MAX_X_CIMA = -10; const MAX_X_BAIXO = 12; /* discreto: produto e o centro, nao o truque de inclinar */
    let velX = 0; let velY = 0; let alvoZoom = null;
    let arrastando = false; let rafId = 0; let ultimoQuadro = 0;
    function limiteSuave(v, min, max) {
      if (v > max) return max + (v - max) * 0.32;
      if (v < min) return min + (v - min) * 0.32;
      return v;
    }

    function camadasDesejadas() {
      const lista = [];
      const selos = [];
      /* MONTADOR ETAPA A ETAPA (reel, prints da Sabrina 23/12):
         comeca na massa crua clara / tigela vazia / prato vazio /
         pao de baixo; molho espalha em espiral, queijo ralado cai,
         coberturas frescas caem e se espalham a cada toque. Produto
         pronto (sem montagem) abre ja montado, como antes. */
      if (opts.montagem && opts.montagem.ativo) {
        const nivel = opts.montagem.nivel || 0;
        const por = (chave, ordem) => {
          if (pack.camadas[chave]) lista.push({ id: `montagem:${chave}`, chave, ordem });
        };
        if (segmento === 'pizzaria' || segmento === 'generico') {
          por('massaCrua', 0);
          if (nivel >= 1) por('molhoEspiral', 1);
          if (nivel >= 2) por('queijoRalado', 2);
        } else if (segmento === 'acaiteria') {
          por(nivel >= 1 ? 'tigelaAcai' : 'tigelaVazia', 0);
          if (!pack.camadas.tigelaVazia && nivel < 1) por('acai', 0);
        } else if (segmento === 'restaurante') {
          por('pratoVazio', 0);
          if (!pack.camadas.pratoVazio) por('prato', 0);
        } else if (segmento === 'hamburgueria') {
          por('paoBaixo', 0);
        }
        const adicionais = [...product.addons].sort(
          (a, b) => opts.ordemDoAdicional(a) - opts.ordemDoAdicional(b));
        for (const addon of adicionais) {
          const qty = chosen[addon.id] || 0;
          if (!qty) continue;
          const chave = opts.camadaDoAdicional(segmento, addon.name);
          /* tamanho/molho/queijo/borda ja aparecem nas etapas proprias */
          if (['massa', 'molho', 'queijo', 'borda', 'pao'].includes(chave)) continue;
          if (chave && pack.camadas[chave]) {
            for (let i = 0; i < Math.min(qty, 6); i++) {
              lista.push({ id: `addon:${addon.id}:${i}`, chave, ordem: 100 + (ORDEM_CAMADA[chave] ?? 5) + i * 0.1, repeticao: i });
            }
            if (qty > 6) selos.push(`${addon.name} ×${qty}`);
          } else {
            selos.push(qty > 1 ? `${addon.name} ×${qty}` : addon.name);
          }
        }
        if (segmento === 'hamburgueria' && opts.montagem.final && pack.camadas.paoTopo) {
          lista.push({ id: 'topo:paoTopo', chave: 'paoTopo', ordem: 999 });
        }
        lista.sort((a, b) => a.ordem - b.ordem);
        return { lista, selos };
      }
      const base = Array.isArray(product.baseIngredients) ? product.baseIngredients : [];
      const removido = (nome) => removidos && removidos.has(nome);
      const chavesBase = base.map((nome) => ({ nome, chave: opts.camadaDoAdicional(segmento, nome) }));
      for (const chave of (ESTRUTURA[segmento] || [])) {
        const cadastrada = chavesBase.find((b) => b.chave === chave);
        if (cadastrada && removido(cadastrada.nome)) continue;
        if (pack.camadas[chave]) lista.push({ id: `estrutura:${chave}`, chave, ordem: -10 });
      }
      chavesBase.forEach(({ nome, chave }, i) => {
        if (removido(nome)) return;
        /* prato feito: arroz/feijao/carne/salada ja estao na foto do
           prato base -- camada separada viraria colagem */
        if (segmento === 'restaurante' && ['arroz', 'feijao', 'carne', 'salada'].includes(chave)) return;
        if ((ESTRUTURA[segmento] || []).includes(chave)) return;
        if (chave && pack.camadas[chave]) lista.push({ id: `base:${nome}`, chave, ordem: 10 + (ORDEM_CAMADA[chave] ?? 5) });
        else if (chave) selos.push(nome);
      });
      const adicionais = [...product.addons].sort(
        (a, b) => opts.ordemDoAdicional(a) - opts.ordemDoAdicional(b));
      for (const addon of adicionais) {
        const qty = chosen[addon.id] || 0;
        if (!qty) continue;
        const chave = opts.camadaDoAdicional(segmento, addon.name);
        if (chave && pack.camadas[chave]) {
          for (let i = 0; i < Math.min(qty, 6); i++) {
            lista.push({ id: `addon:${addon.id}:${i}`, chave, ordem: 100 + (ORDEM_CAMADA[chave] ?? 5) + i * 0.1, repeticao: i });
          }
          if (qty > 6) selos.push(`${addon.name} ×${qty}`);
        } else {
          selos.push(qty > 1 ? `${addon.name} ×${qty}` : addon.name);
        }
      }
      const topo = TOPO[segmento];
      if (topo && pack.camadas[topo]) {
        const paoCadastrado = chavesBase.find((b) => b.chave === 'pao');
        if (!paoCadastrado || !removido(paoCadastrado.nome)) {
          lista.push({ id: `topo:${topo}`, chave: topo, ordem: 999 });
        }
      }
      if (!lista.length && pack.base) lista.push({ id: 'base:foto', chave: '__base', ordem: 0 });
      lista.sort((a, b) => a.ordem - b.ordem);
      return { lista, selos };
    }

    function poseDe(item, indice, total) {
      if (segmento === 'hamburgueria') {
        return { w: 0.78, x: 0.5, y: 0, burger: true, indice };
      }
      if (['prato', 'pratoVazio', 'tigelaVazia', 'tigelaAcai'].includes(item.chave)) return { w: 0.9, x: 0.5, y: 0.52 };
      if (segmento === 'restaurante' && POSE_RESTAURANTE[item.chave]) {
        return { ...POSE_RESTAURANTE[item.chave] };
      }
      const poses = POSE[segmento] || POSE.generico;
      const ehEstrutura = (ESTRUTURA[segmento] || []).includes(item.chave)
        || item.chave === 'acai' || item.chave === '__base';
      const pose = { ...(ehEstrutura ? poses.padrao : (poses.cobertura || poses.padrao)) };
      /* Pizza mesma camera: todas as coberturas foram editadas sobre
         a mesma base e recortadas no mesmo quadro -- mesma escala
         (0,76) para empilhar como uma foto so, igual ao reel. */
      if (segmento === 'pizzaria' || segmento === 'generico') {
        if (['massa', 'borda', 'massaCrua', 'molhoEspiral', 'queijoRalado'].includes(item.chave)) pose.w = 0.95;
        else if (item.chave === 'molho') pose.w = 0.78;
        else pose.w = 0.76;
        pose.x = 0.5; pose.y = 0.52;
      }
      if (item.chave === 'granola') { pose.w = 0.44; pose.x = 0.58; pose.y = 0.46; }
      if (item.chave === 'morango') { pose.x = 0.42; pose.y = 0.56; }
      if (item.chave === 'banana') { pose.x = 0.6; pose.y = 0.58; }
      return pose;
    }

    /* Layout das camadas (posicao/tamanho): so na montagem e na
       sincronizacao. Durante o gesto e a fisica, so transform
       muda (60fps, sem recalcular layout a cada movimento). */
    function layoutCamadas() {
      let alturaBurger = 0;
      const ordenados = [...elementos.values()].sort((a, b) => a.ordem - b.ordem);
      ordenados.forEach((item, indice) => {
        item.fracao = ordenados.length > 1 ? indice / (ordenados.length - 1) : 0;
        let y = item.pose.y;
        if (item.pose.burger) {
          const esp = ESPESSURA_BURGER[item.chave] || 0.04;
          y = 0.88 - alturaBurger - esp / 2;
          alturaBurger += esp;
          item.el.style.height = 'auto';
          item.el.style.objectFit = 'contain';
        }
        const rep = item.repeticao || 0;
        const GIRO = { calabresa: 18, cebola: 47, tomate: 9, catupiry: 63, azeitona: 31,
          milho: 22, presunto: 54, frango: 12, bacon: 71, ovo: 26, pimentao: 39,
          cogumelo: 58, manjericao: 15, palmito: 44, carneMoida: 33 };
        item.giro = (segmento === 'hamburgueria' || segmento === 'restaurante') ? 0
          : (GIRO[item.chave] || 0) + (rep ? (rep % 2 ? 7 : -7) * Math.ceil(rep / 2) : 0);
        const desloc = rep ? rep * 0.008 : 0;
        item.el.style.left = `${(item.pose.x + desloc) * 100}%`;
        item.el.style.top = `${y * 100}%`;
        item.el.style.width = `${item.pose.w * 100}%`;
        item.el.style.zIndex = String(10 + item.ordem);
      });
    }

    /* Render do gesto/fisica: apenas transform e opacity. O
       produto inteiro mexe junto (separacao maxima de 1,5px entre
       camadas), a sombra acompanha dando peso e o brilho desliza
       com a inclinacao, como luz sobre comida de verdade. */
    function renderizar() {
      const escala = opts.escalaDoModelo(product, chosen);
      pilha.style.transform = `translate3d(${panX}px, ${panY}px, 0) rotateX(${inclinacaoX}deg) rotateY(${inclinacaoY}deg) scale(${zoom * escala})`;
      const forca = Math.min(1, (Math.abs(inclinacaoY) / MAX_Y + Math.abs(inclinacaoX) / 26) / 2);
      sombra.style.transform = `translate3d(${panX * 0.6 - inclinacaoY * 2.1}px, ${panY * 0.4 + Math.abs(inclinacaoX) * 0.7}px, 0) scale(${zoom * escala * (1 - forca * 0.16)}, ${zoom * escala * (1 - forca * 0.3)})`;
      sombra.style.opacity = String(1 - forca * 0.35);
      brilho.style.transform = `translate3d(${-inclinacaoY * 2.6}px, ${inclinacaoX * 2.2}px, 0)`;
      brilho.style.opacity = String(0.38 + forca * 0.4);
      for (const item of elementos.values()) {
        const px = (inclinacaoY / MAX_Y) * (item.fracao || 0) * 1.5;
        const py = -(inclinacaoX / 26) * (item.fracao || 0) * 1.2;
        item.el.style.transform = `translate(calc(-50% + ${px}px), calc(-50% + ${py}px)) rotate(${item.giro || 0}deg)`;
      }
    }

    function aplicarTransformacoes() { layoutCamadas(); renderizar(); }

    /* Fisica ao soltar: a velocidade do dedo continua (inercia) e
       uma mola amortecida traz o produto de volta ao centro com
       assentamento elastico, sem corte seco. Zoom de botao/roda e
       Centralizar entram no mesmo ciclo, animados. */
    function passoFisica(agora) {
      rafId = 0;
      if (disposed) return;
      const dt = Math.min(0.032, Math.max(0.001, (agora - ultimoQuadro) / 1000 || 0.016));
      ultimoQuadro = agora;
      let ativo = false;
      if (alvoZoom !== null) {
        zoom += (alvoZoom - zoom) * (1 - Math.exp(-dt * 14));
        if (Math.abs(alvoZoom - zoom) < 0.002) { zoom = alvoZoom; alvoZoom = null; }
        else ativo = true;
      }
      if (!arrastando && (Math.abs(inclinacaoX) > 0.04 || Math.abs(inclinacaoY) > 0.04
        || Math.abs(velX) > 1.5 || Math.abs(velY) > 1.5)) {
        const mola = 58; const amortecimento = 8.6;
        velY += (-mola * inclinacaoY - amortecimento * velY) * dt;
        velX += (-mola * inclinacaoX - amortecimento * velX) * dt;
        inclinacaoY += velY * dt;
        inclinacaoX += velX * dt;
        ativo = true;
      } else if (!arrastando) {
        inclinacaoX = 0; inclinacaoY = 0; velX = 0; velY = 0;
      }
      renderizar();
      if (ativo) rafId = requestAnimationFrame(passoFisica);
    }
    function iniciarFisica() {
      if (reduzMovimento) { renderizar(); return; }
      if (!rafId) { ultimoQuadro = performance.now(); rafId = requestAnimationFrame(passoFisica); }
    }

    function sincronizar(animarNovas) {
      const { lista, selos } = camadasDesejadas();
      if (opts.onSelos) opts.onSelos(selos);
      const desejados = new Map(lista.map((item, i) => [item.id, { ...item, indice: i }]));
      for (const [id, atual] of [...elementos.entries()]) {
        if (!desejados.has(id)) {
          elementos.delete(id);
          if (reduzMovimento) atual.el.remove();
          else {
            atual.el.classList.add('cam-sai');
            setTimeout(() => atual.el.remove(), 320);
          }
        }
      }
      let novas = 0;
      for (const item of lista) {
        const existente = elementos.get(item.id);
        if (existente) {
          existente.ordem = item.ordem;
          existente.pose = poseDe(item, item.indice, lista.length);
          continue;
        }
        const img = document.createElement('img');
        img.className = 'cam-camada';
        /* geometria e opacidade inline: nao depende do CSS em cache
           nem de blend mode; ingrediente opaco de verdade */
        img.style.cssText += ';position:absolute;opacity:1;mix-blend-mode:normal;'
          + 'pointer-events:none;user-select:none;-webkit-user-drag:none;'
          + (['pizzaria', 'generico'].includes(segmento)
            ? 'filter:none'
            : 'filter:saturate(1.12) contrast(1.08) drop-shadow(2px 4px 3px rgba(20,8,0,0.35))');
        /* Mascara circular: some o halo quadrado claro das bordas da
           foto sobre o fundo escuro (a "folha de papel"). */
        if (segmento === 'hamburgueria') {
          img.style.cssText += ';-webkit-mask-image:linear-gradient(90deg,transparent,#000 14%,#000 86%,transparent);'
            + 'mask-image:linear-gradient(90deg,transparent,#000 14%,#000 86%,transparent)';
        } else if (['pizzaria', 'generico', 'acaiteria', 'restaurante'].includes(segmento)) {
          img.style.cssText += ';-webkit-mask-image:radial-gradient(ellipse closest-side at 50% 50%,#000 90%,transparent 99%);'
            + 'mask-image:radial-gradient(ellipse closest-side at 50% 50%,#000 90%,transparent 99%)';
        }
        img.dataset.camada = item.chave;
        img.alt = '';
        img.draggable = false;
        img.src = item.chave === '__base' ? pack.base : pack.camadas[item.chave];
        if (animarNovas && !reduzMovimento) {
          img.classList.add('cam-cai');
          img.style.animationDelay = `${novas * 0.14}s`;
          novas++;
        }
        pilha.appendChild(img);
        elementos.set(item.id, {
          el: img, chave: item.chave, ordem: item.ordem,
          repeticao: item.repeticao || 0, pose: poseDe(item, item.indice, lista.length),
        });
      }
      aplicarTransformacoes();
    }

    /* Gestos: arrastar responde 1:1 ao dedo com inclinacao ampla;
       pinca da zoom fluido e dois dedos movem o produto; soltar
       tem inercia e retorno elastico ao centro. */
    const ponteiros = new Map();
    let ultimoX = 0; let ultimoY = 0; let ultimoTempo = 0;
    let pincaInicial = 0; let zoomInicial = 1; let meioX = 0; let meioY = 0;
    function distanciaPinca() {
      const [a, b] = [...ponteiros.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    }
    function meioPinca() {
      const [a, b] = [...ponteiros.values()];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
    palco.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { palco.setPointerCapture(e.pointerId); } catch (_) { /* ok */ }
      ponteiros.set(e.pointerId, { x: e.clientX, y: e.clientY });
      ultimoX = e.clientX; ultimoY = e.clientY; ultimoTempo = e.timeStamp;
      arrastando = true; velX = 0; velY = 0; alvoZoom = null;
      container.style.cursor = 'grabbing';
      if (ponteiros.size === 2) {
        pincaInicial = distanciaPinca(); zoomInicial = zoom;
        const m = meioPinca(); meioX = m.x; meioY = m.y;
      }
      container.classList.add('vr-mexeu');
    });
    palco.addEventListener('pointermove', (e) => {
      if (!ponteiros.has(e.pointerId)) return;
      e.preventDefault();
      ponteiros.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ponteiros.size === 2) {
        const d = distanciaPinca();
        if (pincaInicial > 0) zoom = Math.max(0.7, Math.min(2.4, zoomInicial * d / pincaInicial));
        const m = meioPinca();
        panX += m.x - meioX; panY += m.y - meioY;
        meioX = m.x; meioY = m.y;
      } else {
        const dx = e.clientX - ultimoX; const dy = e.clientY - ultimoY;
        const dt = Math.max(1, e.timeStamp - ultimoTempo) / 1000;
        const dY = dx * 0.28; const dX = -dy * 0.24;
        inclinacaoY = limiteSuave(inclinacaoY + dY, -MAX_Y, MAX_Y);
        inclinacaoX = limiteSuave(inclinacaoX + dX, MAX_X_CIMA, MAX_X_BAIXO);
        /* velocidade do dedo (graus/segundo) para a inercia */
        velY = Math.max(-280, Math.min(280, velY * 0.65 + (dY / dt) * 0.35));
        velX = Math.max(-240, Math.min(240, velX * 0.65 + (dX / dt) * 0.35));
      }
      ultimoX = e.clientX; ultimoY = e.clientY; ultimoTempo = e.timeStamp;
      renderizar();
    });
    const soltar = (e) => {
      ponteiros.delete(e.pointerId);
      if (ponteiros.size === 1) {
        const [restante] = [...ponteiros.values()];
        ultimoX = restante.x; ultimoY = restante.y; ultimoTempo = e.timeStamp;
        velX = 0; velY = 0;
      }
      if (!ponteiros.size) {
        arrastando = false;
        container.style.cursor = 'grab';
        iniciarFisica();
      }
    };
    palco.addEventListener('pointerup', soltar);
    palco.addEventListener('pointercancel', soltar);
    palco.addEventListener('wheel', (e) => {
      e.preventDefault();
      alvoZoom = Math.max(0.7, Math.min(2.4, (alvoZoom ?? zoom) * (e.deltaY < 0 ? 1.1 : 0.91)));
      iniciarFisica();
    }, { passive: false });
    function centralizar() {
      panX = 0; panY = 0; alvoZoom = 1;
      if (reduzMovimento) {
        inclinacaoX = 0; inclinacaoY = 0; velX = 0; velY = 0; zoom = 1; alvoZoom = null;
        renderizar();
        return;
      }
      velX = 0; velY = 0;
      iniciarFisica();
    }
    container.querySelectorAll('[data-vr-zoom]').forEach((btn) => {
      btn.addEventListener('click', () => {
        alvoZoom = Math.max(0.7, Math.min(2.4, (alvoZoom ?? zoom) * (btn.dataset.vrZoom === '1' ? 1.22 : 0.82)));
        iniciarFisica();
      });
    });
    const reset = container.querySelector('[data-vr-reset]');
    if (reset) reset.addEventListener('click', centralizar);
    palco.addEventListener('dblclick', centralizar);

    sincronizar(false);
    /* montagem inicial: as camadas caem em cascata, como nos vídeos */
    if (!reduzMovimento) {
      [...elementos.values()].sort((a, b) => a.ordem - b.ordem).forEach((item, i) => {
        item.el.classList.add('cam-cai');
        item.el.style.animationDelay = `${i * 0.16}s`;
      });
    }
    container.classList.add('vr-pronto');

    return {
      update() { if (!disposed) sincronizar(true); },
      dispose() { disposed = true; if (rafId) cancelAnimationFrame(rafId); palco.innerHTML = ''; },
    };
  }

  window.mountCamadas = mountCamadas;
})();
