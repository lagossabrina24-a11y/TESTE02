'use strict';
/* Modelo 3D de verdade do produto (three.js, carregado sob demanda
   só ao abrir o produto): objeto contínuo por segmento — hambúrguer
   empilhado, pizza com borda, copo de açaí, marmita/prato e
   genérico — com as fotos fotorrealistas do pack do segmento como
   textura. Arrastar gira o objeto em qualquer direção (topo, fundo
   e bordas, sem troca de foto), pinça/rolagem dá zoom, dois dedos
   movem, e os ingredientes adicionados CAEM de cima e pousam
   empilhando no modelo; remover faz subir e sair. */
(function () {
  const THREE_URL = '/cliente/three.module.min.js?v=20261223h';
  let threePromise = null;
  function loadThree() {
    if (!threePromise) threePromise = import(THREE_URL);
    return threePromise;
  }

  window.mountModelo3D = function mountModelo3D(container, opts) {
    const { segmento, pack, camadaDoAdicional, escalaDoModelo, ordemDoAdicional, product, chosen, onSelos, removidos, fotoUrl } = opts;
    const reduzMovimento = !!(window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    let disposed = false;
    let api = null;
    const pending = [];
    const fallbackImg = container.querySelector('.vr-fallback');

    /* Se o three demorar ou falhar (rede/deploy), nunca fica "travado"
       na foto grande: mostra o estado e tenta de novo uma vez. */
    let tentativas = 0;
    function tentarCarregar() {
      tentativas++;
      const timeout = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('timeout')), 15000));
      Promise.race([loadThree(), timeout]).then((THREE) => {
        if (disposed || !container.isConnected) return;
        try {
          api = build(THREE);
        } catch (err) {
          container.classList.add('vr-sem3d');
          return;
        }
        for (const fn of pending.splice(0)) fn();
      }).catch(() => {
        if (disposed || !container.isConnected) return;
        if (tentativas < 2) { threePromise = null; setTimeout(tentarCarregar, 1200); return; }
        /* Sem WebGL/three: fica a foto do produto (fallback no DOM). */
        container.classList.add('vr-sem3d');
        const dica = container.querySelector('.vr-dica');
        if (dica) dica.textContent = 'Modelo 3D não carregou agora — feche e abra o produto de novo.';
      });
    }
    tentarCarregar();

    function build(THREE) {
      const wrap = container.querySelector('.vr-canvas');
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
      wrap.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      /* Fundo NEUTRO CLARO de verdade (referência da Sabrina): o
         canvas pinta o cinza claro, nunca escuro. */
      {
        const c = document.createElement('canvas'); c.width = 16; c.height = 256;
        const ctx = c.getContext('2d');
        const grad = ctx.createLinearGradient(0, 0, 0, 256);
        grad.addColorStop(0, '#f5f5f7'); grad.addColorStop(0.55, '#e9e9ec'); grad.addColorStop(1, '#dbdbdf');
        ctx.fillStyle = grad; ctx.fillRect(0, 0, 16, 256);
        const fundoTex = new THREE.CanvasTexture(c);
        fundoTex.colorSpace = THREE.SRGBColorSpace;
        scene.background = fundoTex;
      }
      /* Câmera afastada: produto INTEIRO flutuando no fundo neutro,
         com margem em todos os segmentos (pizza Ø4,32 a 10,6 de
         distância com fov 38 ocupa ~57% da altura visível). */
      const DISTANCIA_CAMERA = 8.7;
      const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
      camera.position.set(0, 3.0, DISTANCIA_CAMERA);
      camera.lookAt(0, 0.2, 0);

      scene.add(new THREE.HemisphereLight(0xffffff, 0xd8cfc0, 1.35));
      const sol = new THREE.DirectionalLight(0xfff1dd, 2.6);
      sol.position.set(4, 7, 5);
      sol.castShadow = true;
      sol.shadow.mapSize.set(1024, 1024);
      scene.add(sol);
      const fill = new THREE.DirectionalLight(0xdfe8ff, 0.7);
      fill.position.set(-5, 3, -4);
      scene.add(fill);

      const chao = new THREE.Mesh(
        new THREE.CircleGeometry(3.4, 40),
        new THREE.ShadowMaterial({ opacity: 0.28 }),
      );
      chao.rotation.x = -Math.PI / 2;
      chao.position.y = -1.55;
      chao.receiveShadow = true;
      scene.add(chao);

      const loader = new THREE.TextureLoader();
      const texCache = {};
      function textura(dataUri) {
        if (!dataUri) return null;
        if (!texCache[dataUri]) {
          const t = loader.load(dataUri);
          t.colorSpace = THREE.SRGBColorSpace;
          t.anisotropy = 4;
          texCache[dataUri] = t;
        }
        return texCache[dataUri];
      }
      const baseTex = textura(pack && pack.base);
      const fotoTex = fotoUrl ? textura(fotoUrl) : null;
      const camadaTex = (nome) => textura(pack && pack.camadas && pack.camadas[nome]);
      const texReal = (nome) => textura(pack && pack.texturas && pack.texturas[nome]);
      const mat = (cor, extra) => new THREE.MeshStandardMaterial(
        Object.assign({ color: cor, roughness: 0.72, metalness: 0 }, extra || {}));
      /* Textura de foto com relevo (bump da própria foto): a superfície
         deixa de ser chapada e parece comida de verdade. */
      const matTex = (tex, cor, extra) => new THREE.MeshStandardMaterial(
        Object.assign({
          map: tex || null, color: tex ? 0xffffff : cor,
          bumpMap: tex || null, bumpScale: tex ? 0.6 : 0,
          roughness: 0.62, metalness: 0,
        }, extra || {}));
      /* Ruído determinístico para bordas irregulares (nada de toro liso). */
      const ruido = (a, f) => Math.sin(a * f) * 0.5 + Math.sin(a * (f * 2.7) + 1.3) * 0.32 + Math.sin(a * (f * 5.1) + 4.1) * 0.18;
      function irregular(geo, amp, freq) {
        const pos = geo.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i); const z = pos.getZ(i);
          const r = Math.hypot(x, z);
          if (r < 0.05) continue;
          const a = Math.atan2(z, x);
          const f = 1 + ruido(a, freq || 7) * (amp || 0.03);
          pos.setX(i, x * f); pos.setZ(i, z * f);
        }
        geo.computeVertexNormals();
        return geo;
      }
      /* Disco polar com relevo: anéis concêntricos permitem levantar a
         borda da pizza e ondular a superfície como comida real. */
      function discoPolar(raio, aneis, setores, relevo) {
        const posicoes = []; const uvs = []; const indices = [];
        for (let i = 0; i <= aneis; i++) {
          const r = (i / aneis) * raio;
          for (let j = 0; j <= setores; j++) {
            const a = (j / setores) * Math.PI * 2;
            const x = Math.cos(a) * r; const z = Math.sin(a) * r;
            posicoes.push(x, relevo ? relevo(r / raio, a) : 0, z);
            uvs.push(0.5 + x / (raio * 2), 0.5 + z / (raio * 2));
          }
        }
        for (let i = 0; i < aneis; i++) {
          for (let j = 0; j < setores; j++) {
            const a = i * (setores + 1) + j; const b = a + setores + 1;
            indices.push(a, b, a + 1, b, b + 1, a + 1);
          }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(posicoes, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geo.setIndex(indices);
        geo.computeVertexNormals();
        return geo;
      }

      function mesh(geo, material, x, y, z) {
        const m = new THREE.Mesh(geo, material);
        m.position.set(x || 0, y || 0, z || 0);
        m.castShadow = true;
        m.receiveShadow = true;
        return m;
      }
      const cil = (rt, rb, h, seg) => new THREE.CylinderGeometry(rt, rb, h, seg || 48);
      const esfera = (r) => new THREE.SphereGeometry(r, 36, 24);

      const ingredientesBase = Array.isArray(product.baseIngredients) ? product.baseIngredients : [];
      const temBase = ingredientesBase.length > 0;
      /* Camada visual de um ingrediente (base ou adicional) com
         textura fotorrealista e relevo. `raio` adapta ao nicho. */
      function camadaVisual(camada, raio) {
        const g = new THREE.Group();
        const R = raio || 1.6;
        const disco = (r, tex, cor, extra, relevo) => {
          const m = mesh(discoPolar(r, 14, 72, relevo || ((t, a) => ruido(a, 9) * 0.02 * t)),
            matTex(tex, cor, extra || {}));
          m.material.side = THREE.DoubleSide;
          return m;
        };
        switch (camada) {
          case 'massa': {
            const lado = mesh(irregular(cil(R, R * 0.97, 0.2, 72), 0.02, 7),
              [matTex(texReal('massaBorda') || camadaTex('borda'), 0xdca968, { roughness: 0.9 }),
               matTex(texReal('massaBorda') || camadaTex('borda'), 0xdca968, { roughness: 0.9 }),
               matTex(texReal('massaFundo'), 0xc98f4e, { roughness: 0.95 })]);
            g.add(lado);
            /* Borda levantada e irregular com textura de massa assada. */
            const borda = disco(R, texReal('massaBorda') || camadaTex('borda'), 0xdca968,
              { roughness: 0.88 }, (t, a) => (t > 0.8 ? Math.pow((t - 0.8) / 0.2, 1.6) * (0.3 + ruido(a, 11) * 0.07) : 0.02));
            borda.position.y = 0.1;
            g.add(borda);
            break;
          }
          case 'molho': {
            const molho = disco(R * 0.86, null, 0xb23a1e, { roughness: 0.28 },
              (t, a) => 0.03 + ruido(a, 13) * 0.015 * t);
            molho.position.y = 0.12;
            g.add(molho);
            break;
          }
          case 'queijo': case 'catupiry': {
            const queijo = disco(R * 0.88, camadaTex('queijo') || texReal('queijo'), 0xf5b921,
              { roughness: 0.3 }, (t, a) => 0.05 + ruido(a, 15) * 0.03 * t + (t > 0.92 ? -0.05 : 0));
            queijo.position.y = 0.13;
            g.add(queijo);
            for (let i = 0; i < 8; i++) {
              const a = (i / 8) * Math.PI * 2 + 0.4;
              const gota = mesh(esfera(0.11), queijo.material,
                Math.cos(a) * R * 0.87, 0.06 - (i % 3) * 0.05, Math.sin(a) * R * 0.87);
              gota.scale.set(1, 1.8, 1);
              g.add(gota);
            }
            break;
          }
          case 'calabresa': case 'presunto': {
            const tex = camada === 'presunto' ? texReal('bacon') : (camadaTex('calabresa') || texReal('bacon'));
            for (let i = 0; i < 9; i++) {
              const a = (i / 9) * Math.PI * 2;
              const r = i === 8 ? 0 : R * 0.55;
              const fatia = mesh(irregular(cil(R * 0.21, R * 0.21, 0.07, 32), 0.05, 9),
                matTex(tex, 0xa83226, { roughness: 0.45 }),
                Math.cos(a) * r, 0.16 + (i % 2) * 0.02, Math.sin(a) * r);
              fatia.rotation.y = a;
              g.add(fatia);
            }
            break;
          }
          case 'cebola': {
            for (let i = 0; i < 10; i++) {
              const a = (i / 10) * Math.PI * 2 + 0.3;
              const anel = mesh(new THREE.TorusGeometry(R * 0.16, 0.035, 10, 32),
                matTex(camadaTex('cebola'), 0xf3e6d4, { roughness: 0.4 }),
                Math.cos(a) * R * 0.5, 0.2, Math.sin(a) * R * 0.5);
              anel.rotation.x = Math.PI / 2;
              anel.rotation.z = a;
              g.add(anel);
            }
            break;
          }
          case 'azeitona': {
            for (let i = 0; i < 8; i++) {
              const a = (i / 8) * Math.PI * 2;
              const o = mesh(esfera(0.13), mat(0x3a4028, { roughness: 0.3 }),
                Math.cos(a) * R * 0.62, 0.2, Math.sin(a) * R * 0.62);
              o.scale.set(1, 0.75, 1);
              g.add(o);
            }
            break;
          }
          case 'tomate': {
            for (let i = 0; i < 6; i++) {
              const a = (i / 6) * Math.PI * 2;
              g.add(mesh(cil(R * 0.26, R * 0.26, 0.09, 36),
                matTex(texReal('tomate'), 0xd63a26, { roughness: 0.35 }),
                Math.cos(a) * R * 0.48, 0.16, Math.sin(a) * R * 0.48));
            }
            break;
          }
          case 'manjericao': case 'alfaceTomate': case 'salada': {
            const folha = disco(R * 0.95, texReal('alface') || camadaTex('alfaceTomate') || camadaTex('salada'),
              0x63b23e, { roughness: 0.65 }, (t, a) => Math.sin(a * 9) * 0.07 * t * t);
            folha.position.y = 0.14;
            g.add(folha);
            break;
          }
          case 'pao': {
            const topo = mesh(esfera(R), matTex(texReal('pao'), 0xe0a458, { roughness: 0.75 }), 0, 0, 0);
            topo.scale.set(1, 0.58, 1);
            g.add(topo);
            break;
          }
          case 'carne': {
            const carne = mesh(irregular(cil(R * 0.98, R * 0.98, 0.42, 64), 0.035, 8),
              matTex(texReal('carne'), 0x5a3420, { roughness: 0.85 }));
            g.add(carne);
            break;
          }
          case 'bacon': {
            for (let i = 0; i < 3; i++) {
              const tira = mesh(new THREE.BoxGeometry(R * 1.7, 0.07, R * 0.34),
                matTex(texReal('bacon') || camadaTex('bacon'), 0xb23a2a, { roughness: 0.45 }),
                0, i * 0.05, -R * 0.36 + i * R * 0.36);
              tira.rotation.y = (i - 1) * 0.22;
              g.add(tira);
            }
            break;
          }
          case 'ovo': {
            const clara = disco(R * 0.55, texReal('ovo') || camadaTex('ovo'), 0xfffaf0,
              { roughness: 0.4 }, (t, a) => ruido(a, 6) * 0.03);
            clara.position.y = 0.1;
            const gema = mesh(esfera(R * 0.24), mat(0xf59b12, { roughness: 0.25 }), 0, 0.16, 0);
            gema.scale.set(1, 0.6, 1);
            g.add(clara, gema);
            break;
          }
          case 'frango': {
            for (let i = 0; i < 9; i++) {
              const a = (i / 9) * Math.PI * 2;
              const pedaco = mesh(esfera(R * 0.2), matTex(camadaTex('frango'), 0xd9a05e, { roughness: 0.8 }),
                Math.cos(a) * R * 0.5, 0.16, Math.sin(a) * R * 0.5);
              pedaco.scale.set(1.5, 0.55, 0.85);
              pedaco.rotation.y = a;
              g.add(pedaco);
            }
            break;
          }
          case 'milho': case 'granola': case 'farofa': {
            const tex = camada === 'granola' ? (texReal('granola') || camadaTex('granola')) : camadaTex(camada);
            const monte = disco(R * 0.8, tex, 0xf6c93c, { roughness: 0.85 },
              (t, a) => 0.1 * (1 - t) + ruido(a, 17) * 0.03);
            monte.position.y = 0.12;
            g.add(monte);
            break;
          }
          case 'morango': {
            const monte = disco(R * 0.85, texReal('morango') || camadaTex('morango'), 0xd92b3a,
              { roughness: 0.35 }, (t, a) => 0.08 * (1 - t) + ruido(a, 12) * 0.02);
            monte.position.y = 0.12;
            g.add(monte);
            break;
          }
          case 'banana': {
            for (let i = 0; i < 7; i++) {
              const a = (i / 7) * Math.PI * 2;
              g.add(mesh(cil(R * 0.2, R * 0.2, 0.1, 28),
                matTex(camadaTex('banana'), 0xf7e3a1, { roughness: 0.55 }),
                Math.cos(a) * R * 0.52, 0.16, Math.sin(a) * R * 0.52));
            }
            break;
          }
          case 'acai': {
            const superficie = disco(R * 0.92, texReal('acai'), 0x43165e,
              { roughness: 0.42 }, (t, a) => 0.06 * (1 - t) + ruido(a, 10) * 0.015);
            superficie.position.y = 0.1;
            g.add(superficie);
            break;
          }
          case 'arroz': case 'feijao': {
            const monte = mesh(esfera(R * 0.62), matTex(texReal(camada), camada === 'arroz' ? 0xf7f3e8 : 0x4a2c1a,
              { roughness: 0.8 }), 0, 0, 0);
            monte.scale.set(1, 0.42, 0.9);
            g.add(monte);
            break;
          }
          case 'fritas': {
            for (let i = 0; i < 14; i++) {
              const f = mesh(new THREE.BoxGeometry(0.15, 0.15, R * 0.95),
                matTex(texReal('fritas') || camadaTex('fritas'), 0xf2c14e, { roughness: 0.65 }),
                (Math.sin(i * 12.9) * R * 0.4), 0.1 + i * 0.04, (Math.cos(i * 7.7) * R * 0.35));
              f.rotation.y = Math.sin(i * 3.3) * 0.7;
              g.add(f);
            }
            break;
          }
          case 'chocolate': case 'leite': case 'molhoDoce': {
            const calda = disco(R * 0.9, camadaTex(camada === 'molhoDoce' ? 'chocolate' : camada),
              camada === 'leite' ? 0xfff6e6 : 0x4a2712, { roughness: 0.25 },
              (t, a) => 0.07 * (1 - t) + ruido(a, 8) * 0.02);
            calda.position.y = 0.12;
            g.add(calda);
            break;
          }
          case 'oregano': {
            const geo = new THREE.BufferGeometry();
            const pts = [];
            for (let i = 0; i < 320; i++) {
              const a = Math.random() * Math.PI * 2;
              const r = Math.sqrt(Math.random()) * R * 0.85;
              pts.push(Math.cos(a) * r, 0.2 + Math.random() * 0.05, Math.sin(a) * r);
            }
            geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
            g.add(new THREE.Points(geo, new THREE.PointsMaterial(
              { color: 0x3f6b2a, size: 0.06, sizeAttenuation: true })));
            break;
          }
          case 'borda': {
            const anel = disco(R, texReal('massaBorda') || camadaTex('borda'), 0xdca968,
              { roughness: 0.88 }, (t, a) => (t > 0.78 ? Math.pow((t - 0.78) / 0.22, 1.5) * (0.42 + ruido(a, 11) * 0.08) : 0));
            anel.position.y = 0.1;
            g.add(anel);
            break;
          }
          default: {
            const generica = disco(R * 0.8, camadaTex(camada), 0xd9c9a8, { roughness: 0.7 },
              (t, a) => 0.06 * (1 - t) + ruido(a, 9) * 0.02);
            generica.position.y = 0.12;
            g.add(generica);
          }
        }
        return g;
      }

      /* ---------- modelos por segmento ---------- */
      const modelos = {
        hamburgueria() {
          const g = new THREE.Group();
          if (!temBase) {
            const base = mesh(esfera(1.55), matTex(texReal('pao'), 0xe3a75c, { roughness: 0.8 }), 0, -0.72, 0);
            base.scale.set(1, 0.32, 1);
            g.add(base);
            const carne = camadaVisual('carne', 1.55); carne.position.y = -0.4; g.add(carne);
            const queijo = camadaVisual('queijo', 1.62); queijo.position.y = -0.16; g.add(queijo);
            const alface = camadaVisual('alfaceTomate', 1.66); alface.position.y = 0.02; g.add(alface);
            const topo = camadaVisual('pao', 1.58); topo.position.y = 0.34; g.add(topo);
          }
          return { grupo: g, topoY: temBase ? -0.85 : 0.62, raioBase: 1.58 };
        },
        pizzaria() {
          const g = new THREE.Group();
          if (!temBase) {
            /* Foto realista da pizza inteira (ou foto do dono) como
               topo com relevo — borda da foto, nada de toro liso. */
            const lado = mesh(irregular(cil(2.05, 2.0, 0.2, 80), 0.018, 7),
              [matTex(texReal('massaBorda'), 0xdca968, { roughness: 0.9 }),
               matTex(texReal('massaBorda'), 0xdca968, { roughness: 0.9 }),
               matTex(texReal('massaFundo'), 0xc98f4e, { roughness: 0.95 })], 0, -0.05, 0);
            g.add(lado);
            const topo = mesh(discoPolar(2.05, 22, 96, (t, a) =>
              (t > 0.82 ? Math.pow((t - 0.82) / 0.18, 1.7) * (0.3 + ruido(a, 11) * 0.06) : 0.03 + ruido(a, 14) * 0.02 * t)),
            matTex(fotoTex || baseTex, 0xf2c14e, { roughness: 0.38 }), 0, 0.06, 0);
            topo.material.side = THREE.DoubleSide;
            g.add(topo);
          }
          return { grupo: g, topoY: temBase ? -0.32 : 0.3, raioBase: 2.05 };
        },
        acaiteria() {
          const g = new THREE.Group();
          const pontos = [];
          for (let i = 0; i <= 12; i++) {
            const t = i / 12;
            pontos.push(new THREE.Vector2(0.55 + Math.pow(t, 0.7) * 0.85, -1.25 + t * 1.95));
          }
          const tigela = mesh(new THREE.LatheGeometry(pontos, 64),
            mat(0xf4f1ec, { roughness: 0.32, side: THREE.DoubleSide }));
          g.add(tigela);
          if (!temBase) {
            const topo = mesh(discoPolar(1.34, 18, 80, (t, a) => 0.1 * (1 - t) + ruido(a, 10) * 0.02),
              matTex(fotoTex || baseTex, 0x43165e, { roughness: 0.42 }), 0, 0.68, 0);
            topo.material.side = THREE.DoubleSide;
            g.add(topo);
          }
          return { grupo: g, topoY: temBase ? 0.42 : 0.88, raioBase: 1.34 };
        },
        restaurante() {
          const g = new THREE.Group();
          const pontos = [new THREE.Vector2(0.4, -0.85), new THREE.Vector2(1.5, -0.82),
            new THREE.Vector2(2.0, -0.62), new THREE.Vector2(2.18, -0.42)];
          const prato = mesh(new THREE.LatheGeometry(pontos, 72),
            mat(0xf6f4f0, { roughness: 0.3, side: THREE.DoubleSide }));
          g.add(prato);
          if (!temBase) {
            const arroz = camadaVisual('arroz', 1.15); arroz.position.set(-0.95, -0.45, -0.5); g.add(arroz);
            const feijao = camadaVisual('feijao', 1.05); feijao.position.set(-1.0, -0.45, 0.62); g.add(feijao);
            const carne = mesh(esfera(0.85), matTex(texReal('carne'), 0x5e3a22, { roughness: 0.8 }), 0.9, -0.42, -0.45);
            carne.scale.set(1.15, 0.42, 0.9); g.add(carne);
            const salada = camadaVisual('salada', 1.0); salada.position.set(0.95, -0.5, 0.62); g.add(salada);
            const fritas = camadaVisual('fritas', 1.1); fritas.position.set(0.05, -0.55, 0.1); g.add(fritas);
          }
          return { grupo: g, topoY: temBase ? -0.45 : 0.05, raioBase: 1.5 };
        },
        generico() {
          const g = new THREE.Group();
          const pontos = [new THREE.Vector2(0.4, -0.85), new THREE.Vector2(1.45, -0.82),
            new THREE.Vector2(1.95, -0.6), new THREE.Vector2(2.12, -0.4)];
          g.add(mesh(new THREE.LatheGeometry(pontos, 72),
            mat(0xf6f4f0, { roughness: 0.3, side: THREE.DoubleSide })));
          if (!temBase) {
            const monte = mesh(esfera(1.45), matTex(fotoTex || texReal('massa') || baseTex, 0xe8d9b8,
              { roughness: 0.55 }), 0, -0.35, 0);
            monte.scale.set(1, 0.45, 1);
            g.add(monte);
          }
          return { grupo: g, topoY: temBase ? -0.45 : 0.35, raioBase: 1.5 };
        },
      };
      const { grupo, topoY, raioBase } = (modelos[segmento] || modelos.generico)();
      const produto = new THREE.Group();
      produto.add(grupo);
      scene.add(produto);
      const ingredientes = new THREE.Group();
      produto.add(ingredientes);

      /* ---------- ingredientes 3D que caem ---------- */
      function ingrediente3D(camada) {
        return camadaVisual(camada, raioBase * 0.96);
      }

      /* ---------- interação: órbita contínua ---------- */
      let rotX = 0.32; let rotY = -0.5;
      let panX = 0; let panY = 0; let zoom = 1;
      let velX = 0; let velY = 0;
      const ponteiros = new Map();
      let distanciaPinca = 0;
      const limitar = (v, a, b) => Math.max(a, Math.min(b, v));

      let camDistancia = DISTANCIA_CAMERA;
      let camOlharY = 0.2;
      function aplicar() {
        produto.rotation.set(rotX, rotY, 0);
        /* Torre alta desce um pouco e a câmera afasta/sobe para
           enquadrar o lanche inteiro, sem cortar o topo. */
        produto.position.set(panX, panY - alturaTorre * 0.22, 0);
        const escala = escalaDoModelo(product, chosen);
        produto.scale.setScalar(escala);
        const distanciaAlvo = (DISTANCIA_CAMERA * (1 + Math.min(0.6, alturaTorre * 0.17))) / zoom;
        const olharAlvo = 0.2 + alturaTorre * 0.3;
        camDistancia += (distanciaAlvo - camDistancia) * 0.35;
        camOlharY += (olharAlvo - camOlharY) * 0.35;
        camera.position.set(0, (3.0 + alturaTorre * 0.45) / zoom, camDistancia);
        camera.lookAt(0, camOlharY, 0);
      }
      function centralizar() {
        rotX = 0.32; rotY = -0.5; panX = 0; panY = 0; zoom = 1; velX = 0; velY = 0;
        aplicar();
      }

      container.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button')) return;
        e.preventDefault();
        ponteiros.set(e.pointerId, { x: e.clientX, y: e.clientY });
        try { container.setPointerCapture(e.pointerId); } catch { /* ponteiro já solto */ }
        container.classList.add('vr-mexeu');
        velX = 0; velY = 0;
        if (ponteiros.size === 2) {
          const [a, b] = [...ponteiros.values()];
          distanciaPinca = Math.hypot(a.x - b.x, a.y - b.y);
        }
      });
      container.addEventListener('pointermove', (e) => {
        const anterior = ponteiros.get(e.pointerId);
        if (!anterior) return;
        e.preventDefault();
        const dx = e.clientX - anterior.x;
        const dy = e.clientY - anterior.y;
        ponteiros.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (ponteiros.size === 2) {
          const [a, b] = [...ponteiros.values()];
          const distancia = Math.hypot(a.x - b.x, a.y - b.y);
          if (distanciaPinca > 0) zoom = limitar(zoom * (distancia / distanciaPinca), 0.65, 2.6);
          distanciaPinca = distancia;
          panX = limitar(panX + dx * 0.006, -1.6, 1.6);
          panY = limitar(panY - dy * 0.006, -1.2, 1.2);
        } else {
          /* Giro contínuo do objeto: qualquer direção, topo/fundo/bordas. */
          rotY += dx * 0.011;
          rotX = limitar(rotX + dy * 0.011, -1.45, 1.45);
          velY = dx * 0.011; velX = dy * 0.011;
        }
        aplicar();
      });
      const soltar = (e) => { ponteiros.delete(e.pointerId); };
      container.addEventListener('pointerup', soltar);
      container.addEventListener('pointercancel', soltar);
      container.addEventListener('wheel', (e) => {
        e.preventDefault();
        zoom = limitar(zoom * Math.exp(-e.deltaY * 0.0015), 0.65, 2.6);
        aplicar();
      }, { passive: false });
      container.addEventListener('dblclick', centralizar);
      container.querySelector('[data-vr-reset]').addEventListener('click', centralizar);
      container.querySelectorAll('[data-vr-zoom]').forEach((btn) =>
        btn.addEventListener('click', () => {
          zoom = limitar(zoom * (Number(btn.dataset.vrZoom) > 0 ? 1.22 : 1 / 1.22), 0.65, 2.6);
          aplicar();
        }));

      /* ---------- queda e empilhamento ---------- */
      const ativos = new Map(); /* chave -> { obj, alvoY, estado, t, atraso } */
      /* Espessura de cada camada: a torre cresce de verdade conforme
         monta (pão e carne altos, molho e orégano finos). */
      const ESPESSURA = {
        pao: 0.5, carne: 0.42, queijo: 0.08, ovo: 0.16, bacon: 0.14,
        alfaceTomate: 0.1, salada: 0.1, cebola: 0.07, molho: 0.05,
        oregano: 0.05, fritas: 0.3, calabresa: 0.09, frango: 0.16,
        milho: 0.1, catupiry: 0.1, borda: 0.1, morango: 0.1,
        banana: 0.1, granola: 0.1, farofa: 0.12, leite: 0.1, chocolate: 0.12,
        massa: 0.16, presunto: 0.09, azeitona: 0.1, tomate: 0.1,
        manjericao: 0.08, acai: 0.12, arroz: 0.16, feijao: 0.14,
      };
      let alturaTorre = 0; /* quanto a pilha passou do topo base */
      function update() {
        aplicar();
        const desejadas = new Map();
        const selos = [];
        let ordem = 0;
        /* Ingredientes base que o dono cadastrou: o produto abre
           MONTADO camada a camada (massa, molho, mussarela,
           calabresa, cebola); excluir tira a camada do modelo. */
        ingredientesBase.forEach((nome, i) => {
          if (removidos && removidos.has(nome)) return;
          const camada = camadaDoAdicional(segmento, nome);
          if (camada) desejadas.set(`base:${i}`, { camada, ordem: ordem++ });
        });
        if (segmento === 'hamburgueria' && ingredientesBase.some((n) => camadaDoAdicional(segmento, n) === 'pao')
          && !ingredientesBase.some((n) => removidos && removidos.has(n) && camadaDoAdicional(segmento, n) === 'pao')) {
          desejadas.set('base:topo-pao', { camada: 'pao', ordem: 900 });
        }
        /* Empilha na ordem das etapas do montador (pão embaixo, molho
           por cima), não na ordem crua da lista da loja. */
        const ordenados = [...product.addons].sort((a, b) =>
          ((ordemDoAdicional ? ordemDoAdicional(a) : 0) - (ordemDoAdicional ? ordemDoAdicional(b) : 0)));
        for (const addon of ordenados) {
          const qty = chosen[addon.id] || 0;
          if (!qty) continue;
          const camada = camadaDoAdicional(segmento, addon.name);
          if (camada) {
            const visiveis = Math.min(qty, 6);
            for (let i = 0; i < visiveis; i++) {
              desejadas.set(`${addon.id}:${i}`, { camada, ordem: ordem++ });
            }
            if (qty > visiveis) selos.push(`${addon.name} ×${qty}`);
          } else {
            selos.push(qty > 1 ? `${addon.name} ×${qty}` : addon.name);
          }
        }
        onSelos(selos);
        let novas = 0;
        for (const [chave, item] of ativos) {
          if (!desejadas.has(chave) && item.estado !== 'saindo') {
            item.estado = 'saindo'; item.t = 0;
          }
        }
        let yPilha = topoY;
        const alvoPorChave = new Map();
        for (const [chave, { camada }] of desejadas) {
          alvoPorChave.set(chave, yPilha);
          if (!(segmento === 'restaurante' && chave.startsWith('base:'))) {
            yPilha += ESPESSURA[camada] || 0.16;
          }
        }
        alturaTorre = Math.max(0, yPilha - topoY);
        for (const [chave, { camada, ordem: ord }] of desejadas) {
          const alvoY = alvoPorChave.get(chave);
          const existente = ativos.get(chave);
          if (existente) {
            existente.alvoY = alvoY;
            if (existente.estado === 'saindo') { existente.estado = 'caindo'; existente.t = 0; }
            continue;
          }
          const obj = ingrediente3D(camada);
          if (segmento === 'restaurante' && chave.startsWith('base:')) {
            const idx = Number(chave.split(':')[1]);
            const posicoes = [[-0.9, -0.45], [-0.95, 0.55], [0.85, -0.4], [0.9, 0.58], [0, 0.05], [0, -0.7]];
            const [px, pz] = posicoes[idx % posicoes.length];
            obj.position.x = px; obj.position.z = pz;
            obj.scale.setScalar(0.72);
          }
          obj.position.y = reduzMovimento ? alvoY : alvoY + 3.4;
          obj.rotation.y = (ord % 5) * 0.5;
          ingredientes.add(obj);
          ativos.set(chave, {
            obj, alvoY, estado: reduzMovimento ? 'parado' : 'caindo',
            t: 0, atraso: novas * 0.16,
          });
          novas++;
        }
        aplicar();
      }

      function redimensionar() {
        const w = wrap.clientWidth || 320;
        const h = wrap.clientHeight || 340;
        renderer.setSize(w, h);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      }
      redimensionar();
      const ro = window.ResizeObserver ? new ResizeObserver(redimensionar) : null;
      if (ro) ro.observe(wrap);

      let raf = 0;
      let anterior = performance.now();
      function loop(agora) {
        if (disposed) return;
        raf = requestAnimationFrame(loop);
        const dt = Math.min(0.05, (agora - anterior) / 1000);
        anterior = agora;
        if (!ponteiros.size && !reduzMovimento && (Math.abs(velY) > 0.0004 || Math.abs(velX) > 0.0004)) {
          rotY += velY; rotX = limitar(rotX + velX, -1.45, 1.45);
          velY *= 0.94; velX *= 0.94;
          aplicar();
        }
        for (const [chave, item] of ativos) {
          if (item.estado === 'caindo') {
            if (item.atraso > 0) { item.atraso -= dt; continue; }
            item.t += dt / 0.62;
            const t = Math.min(1, item.t);
            const queda = 1 - (1 - t) * (1 - t); /* acelera e pousa */
            const quique = t > 0.82 ? Math.sin((t - 0.82) / 0.18 * Math.PI) * 0.07 : 0;
            item.obj.position.y = item.alvoY + (1 - queda) * 3.4 + quique;
            item.obj.rotation.y += dt * 1.6 * (1 - t);
            if (t >= 1) { item.obj.position.y = item.alvoY; item.estado = 'parado'; }
          } else if (item.estado === 'parado') {
            item.obj.position.y += (item.alvoY - item.obj.position.y) * Math.min(1, dt * 10);
          } else if (item.estado === 'saindo') {
            item.t += dt / 0.3;
            item.obj.position.y += dt * 7;
            const s = Math.max(0.01, 1 - item.t);
            item.obj.scale.setScalar(s);
            if (item.t >= 1) {
              ingredientes.remove(item.obj);
              ativos.delete(chave);
            }
          }
        }
        aplicar();
        renderer.render(scene, camera);
        if (!container.classList.contains('vr-pronto')) {
          container.classList.add('vr-pronto');
          if (fallbackImg) fallbackImg.remove();
        }
      }
      raf = requestAnimationFrame(loop);
      aplicar();
      update();

      return {
        update,
        dispose() {
          cancelAnimationFrame(raf);
          if (ro) ro.disconnect();
          scene.traverse((o) => {
            if (o.geometry) o.geometry.dispose();
            if (o.material) (Array.isArray(o.material) ? o.material : [o.material])
              .forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
          });
          renderer.dispose();
          renderer.domElement.remove();
        },
      };
    }

    return {
      update() { if (api) api.update(); else pending.push(() => api.update()); },
      dispose() { disposed = true; if (api) api.dispose(); },
    };
  };
})();
