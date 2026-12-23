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
    restaurante: [],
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
    paoBaixo: 0.06, carne: 0.055, queijo: 0.022, ovo: 0.035, bacon: 0.03,
    alface: 0.04, alfaceTomate: 0.04, tomate: 0.03, cebola: 0.03,
    molho: 0.02, catupiry: 0.024, paoTopo: 0.085, fritas: 0.045, oregano: 0.01,
  };
  /* Ordem canônica da montagem: massa embaixo, cobertura por cima,
     independente da ordem em que o dono listou os ingredientes. */
  const ORDEM_CAMADA = {
    massa: 0, paoBaixo: 0, acai: 0, arroz: 0,
    molho: 1, feijao: 1,
    queijo: 2, carne: 2,
    frango: 3, calabresa: 4, presunto: 4, bacon: 4, ovo: 4,
    tomate: 5, alface: 5, alfaceTomate: 5, salada: 5,
    milho: 6, cebola: 7, catupiry: 8, borda: 8,
    morango: 3, banana: 4, granola: 5, pacoca: 6, leite: 7, leiteCondensado: 8,
    chocolate: 9, oregano: 10, manjericao: 10, azeitona: 10, fritas: 6, farofa: 6,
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
    palco.innerHTML = '<div class="cam-sombra"></div><div class="cam-pilha"></div>';
    /* A foto de espera sai do DOM assim que as camadas montam:
       nunca sobrepõe a montagem, mesmo com CSS antigo em cache. */
    const fotoEspera = container.querySelector('.vr-fallback');
    if (fotoEspera) fotoEspera.remove();
    const pilha = palco.querySelector('.cam-pilha');
    const sombra = palco.querySelector('.cam-sombra');
    const elementos = new Map(); /* id -> {el, pose} */
    let disposed = false;
    let inclinacaoX = 0; let inclinacaoY = 0; let zoom = 1; let panX = 0; let panY = 0;

    function camadasDesejadas() {
      const lista = [];
      const selos = [];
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
        return { w: 0.64, x: 0.5, y: 0, burger: true, indice };
      }
      if (segmento === 'restaurante' && POSE_RESTAURANTE[item.chave]) {
        return { ...POSE_RESTAURANTE[item.chave] };
      }
      const poses = POSE[segmento] || POSE.generico;
      const ehEstrutura = (ESTRUTURA[segmento] || []).includes(item.chave)
        || item.chave === 'acai' || item.chave === '__base';
      const pose = { ...(ehEstrutura ? poses.padrao : (poses.cobertura || poses.padrao)) };
      /* Pizza: mesmo centro, diâmetros concêntricos — massa maior,
         molho dentro da borda, queijo e cobertura alinhados. */
      if (segmento === 'pizzaria' || segmento === 'generico') {
        if (item.chave === 'massa') pose.w = 0.78;
        else if (item.chave === 'molho') pose.w = 0.69;
        else if (item.chave === 'queijo') pose.w = 0.71;
        else if (item.chave === 'borda') pose.w = 0.8;
        else if (item.chave === 'tomate') pose.w = 0.62;
        else if (['oregano', 'manjericao', 'azeitona', 'presunto',
          'pimentao', 'cogumelo', 'carneMoida'].includes(item.chave)) pose.w = 0.67;
        else pose.w = 0.64;
        pose.x = 0.5; pose.y = 0.52;
      }
      if (item.chave === 'granola') { pose.w = 0.44; pose.x = 0.58; pose.y = 0.46; }
      if (item.chave === 'morango') { pose.x = 0.42; pose.y = 0.56; }
      if (item.chave === 'banana') { pose.x = 0.6; pose.y = 0.58; }
      return pose;
    }

    function aplicarTransformacoes() {
      const escala = opts.escalaDoModelo(product, chosen);
      pilha.style.transform = `translate(${panX}px, ${panY}px) rotateX(${inclinacaoX}deg) rotateY(${inclinacaoY}deg) scale(${zoom * escala})`;
      sombra.style.transform = `translate(${panX * 0.6 - inclinacaoY * 1.6}px, ${panY * 0.4}px) scale(${zoom * escala * (1 - Math.abs(inclinacaoX) / 160)})`;
      let alturaBurger = 0;
      const ordenados = [...elementos.values()].sort((a, b) => a.ordem - b.ordem);
      ordenados.forEach((item, indice) => {
        const profundidade = item.ordem;
        /* Profundidade normalizada 0..1 entre as camadas presentes:
           separação máxima de ~1,5px na inclinação total, para o
           produto se mexer como um objeto só, sem ingrediente
           descolar dos outros. */
        const fracao = ordenados.length > 1 ? indice / (ordenados.length - 1) : 0;
        const px = (inclinacaoY / 12) * fracao * 1.5;
        const py = -(inclinacaoX / 11) * fracao * 1.2;
        let y = item.pose.y;
        if (item.pose.burger) {
          const esp = ESPESSURA_BURGER[item.chave] || 0.04;
          y = 0.8 - alturaBurger - esp / 2;
          alturaBurger += esp;
          /* foto da camada recortada em faixa: empilha como fatia */
          item.el.style.height = `${esp * 260}%`;
          item.el.style.objectFit = 'cover';
        }
        const rep = item.repeticao || 0;
        const giro = rep ? (rep % 2 ? 7 : -7) * Math.ceil(rep / 2) : 0;
        const desloc = rep ? rep * 0.008 : 0;
        item.el.style.left = `${(item.pose.x + desloc) * 100}%`;
        item.el.style.top = `${y * 100}%`;
        item.el.style.width = `${item.pose.w * 100}%`;
        item.el.style.zIndex = String(10 + profundidade);
        item.el.style.setProperty('--cam-px', `${px}px`);
        item.el.style.setProperty('--cam-py', `${py}px`);
        item.el.style.setProperty('--cam-giro', `${giro}deg`);
      });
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

    /* gestos: arrastar inclina o conjunto, pinça/rolagem zoom,
       dois dedos movem, botões e Centralizar */
    const ponteiros = new Map();
    let ultimoX = 0; let ultimoY = 0; let pincaInicial = 0; let zoomInicial = 1;
    function distanciaPinca() {
      const [a, b] = [...ponteiros.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    }
    palco.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { palco.setPointerCapture(e.pointerId); } catch (_) { /* ok */ }
      ponteiros.set(e.pointerId, { x: e.clientX, y: e.clientY });
      ultimoX = e.clientX; ultimoY = e.clientY;
      if (ponteiros.size === 2) { pincaInicial = distanciaPinca(); zoomInicial = zoom; }
      container.classList.add('vr-mexeu');
    });
    palco.addEventListener('pointermove', (e) => {
      if (!ponteiros.has(e.pointerId)) return;
      e.preventDefault();
      ponteiros.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ponteiros.size === 2) {
        const d = distanciaPinca();
        if (pincaInicial > 0) zoom = Math.max(0.7, Math.min(2.4, zoomInicial * d / pincaInicial));
      } else {
        const dx = e.clientX - ultimoX; const dy = e.clientY - ultimoY;
        inclinacaoY = Math.max(-12, Math.min(12, inclinacaoY + dx * 0.09));
        inclinacaoX = Math.max(-9, Math.min(11, inclinacaoX - dy * 0.07));
      }
      ultimoX = e.clientX; ultimoY = e.clientY;
      aplicarTransformacoes();
    });
    const soltar = (e) => { ponteiros.delete(e.pointerId); };
    palco.addEventListener('pointerup', soltar);
    palco.addEventListener('pointercancel', soltar);
    palco.addEventListener('wheel', (e) => {
      e.preventDefault();
      zoom = Math.max(0.7, Math.min(2.4, zoom * (e.deltaY < 0 ? 1.08 : 0.93)));
      aplicarTransformacoes();
    }, { passive: false });
    function centralizar() {
      inclinacaoX = 0; inclinacaoY = 0; zoom = 1; panX = 0; panY = 0;
      aplicarTransformacoes();
    }
    container.querySelectorAll('[data-vr-zoom]').forEach((btn) => {
      btn.addEventListener('click', () => {
        zoom = Math.max(0.7, Math.min(2.4, zoom * (btn.dataset.vrZoom === '1' ? 1.18 : 0.85)));
        aplicarTransformacoes();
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
      dispose() { disposed = true; palco.innerHTML = ''; },
    };
  }

  window.mountCamadas = mountCamadas;
})();
