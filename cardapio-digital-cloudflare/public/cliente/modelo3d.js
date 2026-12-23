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
  const THREE_URL = '/cliente/three.module.min.js?v=20261223g';
  let threePromise = null;
  function loadThree() {
    if (!threePromise) threePromise = import(THREE_URL);
    return threePromise;
  }

  window.mountModelo3D = function mountModelo3D(container, opts) {
    const { segmento, pack, camadaDoAdicional, escalaDoModelo, ordemDoAdicional, product, chosen, onSelos } = opts;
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
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      wrap.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      /* Câmera afastada: produto INTEIRO flutuando no fundo neutro,
         com margem em todos os segmentos (pizza Ø4,32 a 10,6 de
         distância com fov 38 ocupa ~57% da altura visível). */
      const DISTANCIA_CAMERA = 10.6;
      const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
      camera.position.set(0, 3.0, DISTANCIA_CAMERA);
      camera.lookAt(0, 0.2, 0);

      scene.add(new THREE.HemisphereLight(0xffffff, 0xcfc8bd, 1.15));
      const sol = new THREE.DirectionalLight(0xfff2e0, 2.4);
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
      const camadaTex = (nome) => textura(pack && pack.camadas && pack.camadas[nome]);
      const mat = (cor, extra) => new THREE.MeshStandardMaterial(
        Object.assign({ color: cor, roughness: 0.72, metalness: 0 }, extra || {}));
      const matTex = (tex, cor, extra) => new THREE.MeshStandardMaterial(
        Object.assign({ map: tex || null, color: tex ? 0xffffff : cor, roughness: 0.68, metalness: 0 }, extra || {}));

      function mesh(geo, material, x, y, z) {
        const m = new THREE.Mesh(geo, material);
        m.position.set(x || 0, y || 0, z || 0);
        m.castShadow = true;
        m.receiveShadow = true;
        return m;
      }
      const cil = (rt, rb, h, seg) => new THREE.CylinderGeometry(rt, rb, h, seg || 48);
      const esfera = (r) => new THREE.SphereGeometry(r, 36, 24);

      /* ---------- modelos por segmento ---------- */
      const modelos = {
        hamburgueria() {
          const g = new THREE.Group();
          const pao = matTex(baseTex, 0xe0a458, { roughness: 0.85 });
          const paoSimples = mat(0xe3a75c, { roughness: 0.85 });
          const base = mesh(esfera(1.55), paoSimples, 0, -0.78, 0);
          base.scale.set(1, 0.34, 1);
          g.add(base);
          const carne = mesh(cil(1.5, 1.5, 0.42), mat(0x5a3420, { roughness: 0.95 }), 0, -0.42, 0);
          g.add(carne);
          const queijo = mesh(cil(1.62, 1.62, 0.09), matTex(camadaTex('queijo'), 0xf5b921, { roughness: 0.35 }), 0, -0.17, 0);
          g.add(queijo);
          for (let i = 0; i < 7; i++) {
            const a = (i / 7) * Math.PI * 2;
            const gota = mesh(esfera(0.13), queijo.material, Math.cos(a) * 1.55, -0.3 - (i % 3) * 0.07, Math.sin(a) * 1.55);
            gota.scale.set(1, 1.7, 1);
            g.add(gota);
          }
          const tomate = mesh(cil(1.42, 1.42, 0.14), mat(0xd63a26, { roughness: 0.4 }), 0, -0.02, 0);
          g.add(tomate);
          const alface = mesh(cil(1.72, 1.72, 0.07, 64), matTex(camadaTex('alfaceTomate'), 0x63b23e, { roughness: 0.8 }), 0, 0.1, 0);
          const pos = alface.geometry.attributes.position;
          for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i); const z = pos.getZ(i);
            const r = Math.hypot(x, z);
            if (r > 1.2) pos.setY(i, pos.getY(i) + Math.sin(Math.atan2(z, x) * 9) * 0.09);
          }
          alface.geometry.computeVertexNormals();
          g.add(alface);
          const topo = mesh(esfera(1.58), pao, 0, 0.32, 0);
          topo.scale.set(1, 0.62, 1);
          g.add(topo);
          const gergelim = mat(0xfff3d6, { roughness: 0.6 });
          for (let i = 0; i < 42; i++) {
            const a = Math.random() * Math.PI * 2;
            const r = Math.sqrt(Math.random()) * 1.25;
            const y = 0.32 + Math.sqrt(Math.max(0, 1 - (r / 1.58) ** 2)) * 1.58 * 0.62;
            const s = mesh(esfera(0.055), gergelim, Math.cos(a) * r, y + 0.01, Math.sin(a) * r);
            s.scale.set(1.6, 0.55, 1);
            s.rotation.y = a;
            g.add(s);
          }
          return { grupo: g, topoY: 0.55 };
        },
        pizzaria() {
          const g = new THREE.Group();
          const massa = mat(0xe8bd7d, { roughness: 0.9 });
          const fundo = mat(0xc98f4e, { roughness: 0.95 });
          const disco = new THREE.Mesh(cil(2.05, 2.05, 0.16, 64),
            [massa, massa, fundo]);
          disco.castShadow = true; disco.receiveShadow = true;
          g.add(disco);
          /* Topo circular: a foto entra recortada no círculo do disco
             (repeat/offset cortam os cantos escuros da foto quadrada),
             nunca vazando como quadrado; a borda em toro emoldura. */
          let topoTex = baseTex;
          if (baseTex) {
            topoTex = baseTex.clone();
            topoTex.repeat.set(0.92, 0.92);
            topoTex.offset.set(0.04, 0.04);
            topoTex.needsUpdate = true;
          }
          const topo = mesh(new THREE.CircleGeometry(1.94, 64),
            matTex(topoTex, 0xf2c14e, { roughness: 0.45 }), 0, 0.085, 0);
          topo.rotation.x = -Math.PI / 2;
          g.add(topo);
          const borda = mesh(new THREE.TorusGeometry(1.92, 0.24, 20, 72), massa, 0, 0.1, 0);
          borda.rotation.x = Math.PI / 2;
          g.add(borda);
          const queijo = mesh(new THREE.CircleGeometry(1.8, 64),
            matTex(camadaTex('queijo'), 0xf6c453, { roughness: 0.32, transparent: true, opacity: 0.35 }), 0, 0.1, 0);
          queijo.rotation.x = -Math.PI / 2;
          g.add(queijo);
          return { grupo: g, topoY: 0.22 };
        },
        acaiteria() {
          const g = new THREE.Group();
          const copo = mesh(cil(1.25, 0.92, 2.1, 48),
            mat(0xffffff, { transparent: true, opacity: 0.28, roughness: 0.15 }), 0, -0.25, 0);
          g.add(copo);
          const camadas = [0x3d1454, 0xf3ead8, 0x4a1a66, 0xf3ead8, 0x38104e];
          camadas.forEach((cor, i) => {
            const r = 0.98 + i * 0.055;
            g.add(mesh(cil(r, r - 0.05, 0.4, 48), mat(cor, { roughness: 0.55 }), 0, -1.05 + i * 0.4, 0));
          });
          const cobertura = mesh(esfera(1.22), matTex(baseTex, 0x43165e, { roughness: 0.5 }), 0, 0.85, 0);
          cobertura.scale.set(1, 0.38, 1);
          g.add(cobertura);
          return { grupo: g, topoY: 1.18 };
        },
        restaurante() {
          const g = new THREE.Group();
          const bandeja = mesh(new THREE.BoxGeometry(3.6, 0.32, 2.7), mat(0xf2f0eb, { roughness: 0.5 }), 0, -0.75, 0);
          g.add(bandeja);
          const borda = mesh(new THREE.BoxGeometry(3.85, 0.14, 2.95), mat(0xe6e2d9, { roughness: 0.5 }), 0, -0.58, 0);
          g.add(borda);
          const monte = (x, z, cor, tex, escala) => {
            const m = mesh(esfera(0.78), matTex(tex, cor, { roughness: 0.9 }), x, -0.42, z);
            m.scale.set(escala || 1, 0.42, 0.85);
            g.add(m);
          };
          monte(-1.05, -0.55, 0xf7f3e8, null, 1); /* arroz */
          monte(-1.1, 0.62, 0x7a4a26, null, 0.95); /* feijão */
          monte(0.95, -0.5, 0x5e3a22, camadaTex('frango'), 1.1); /* carne/frango */
          monte(1.0, 0.65, 0x6fae3f, camadaTex('salada'), 0.9); /* salada */
          for (let i = 0; i < 9; i++) {
            const f = mesh(new THREE.BoxGeometry(0.13, 0.13, 1.05),
              matTex(camadaTex('fritas'), 0xf2c14e, { roughness: 0.7 }),
              -0.15 + (Math.random() - 0.5) * 0.5, -0.28 + i * 0.035, 0.15 + (Math.random() - 0.5) * 0.5);
            f.rotation.y = Math.random() * 0.9 - 0.45;
            g.add(f);
          }
          return { grupo: g, topoY: 0.05 };
        },
        generico() {
          const g = new THREE.Group();
          const prato = mesh(cil(1.95, 1.45, 0.16, 56), mat(0xf2f0eb, { roughness: 0.4 }), 0, -0.72, 0);
          g.add(prato);
          const bolo = mesh(cil(1.5, 1.5, 1.05, 56),
            [mat(0x8a5a34, { roughness: 0.85 }), matTex(baseTex, 0x6b3d22, { roughness: 0.5 }), mat(0x8a5a34)],
            0, -0.12, 0);
          g.add(bolo);
          const calda = mesh(cil(1.54, 1.54, 0.16, 56),
            matTex(camadaTex('chocolate'), 0x4a2712, { roughness: 0.3 }), 0, 0.46, 0);
          g.add(calda);
          return { grupo: g, topoY: 0.62 };
        },
      };
      const { grupo, topoY } = (modelos[segmento] || modelos.generico)();
      const produto = new THREE.Group();
      produto.add(grupo);
      scene.add(produto);
      const ingredientes = new THREE.Group();
      produto.add(ingredientes);

      /* ---------- ingredientes 3D que caem ---------- */
      function ingrediente3D(camada) {
        const g = new THREE.Group();
        const tex = camadaTex(camada);
        const discoTex = (r, cor) => mesh(cil(r, r, 0.09, 40), matTex(tex, cor, { roughness: 0.5 }));
        switch (camada) {
          case 'pao': {
            const paoTopo = mesh(esfera(1.58), matTex(tex, 0xe0a458, { roughness: 0.85 }), 0, 0.05, 0);
            paoTopo.scale.set(1, 0.5, 1);
            g.add(paoTopo);
            break;
          }
          case 'carne': {
            g.add(mesh(cil(1.52, 1.52, 0.42), matTex(tex, 0x5a3420, { roughness: 0.95 })));
            break;
          }
          case 'ovo': {
            const clara = mesh(esfera(0.62), mat(0xfffaf0, { roughness: 0.45 }));
            clara.scale.set(1, 0.16, 1);
            const gema = mesh(esfera(0.3), mat(0xf59b12, { roughness: 0.3 }), 0, 0.1, 0);
            gema.scale.set(1, 0.62, 1);
            g.add(clara, gema);
            break;
          }
          case 'bacon': case 'calabresa': {
            if (camada === 'calabresa') {
              for (let i = 0; i < 6; i++) {
                const a = (i / 6) * Math.PI * 2;
                g.add(mesh(cil(0.34, 0.34, 0.08, 28), matTex(tex, 0xa83226, { roughness: 0.55 }),
                  Math.cos(a) * 0.95, 0, Math.sin(a) * 0.95));
              }
              g.add(mesh(cil(0.34, 0.34, 0.08, 28), matTex(tex, 0xa83226), 0, 0.02, 0));
            } else {
              for (let i = 0; i < 3; i++) {
                const tira = mesh(new THREE.BoxGeometry(2.3, 0.07, 0.42),
                  matTex(tex, 0xb23a2a, { roughness: 0.6 }), 0, i * 0.05, -0.5 + i * 0.5);
                tira.rotation.y = (i - 1) * 0.22;
                g.add(tira);
              }
            }
            break;
          }
          case 'queijo': {
            const fatia = mesh(new THREE.BoxGeometry(2.15, 0.07, 2.15),
              matTex(tex, 0xf5b921, { roughness: 0.32 }), 0, 0, 0);
            fatia.rotation.y = Math.PI / 4;
            g.add(fatia);
            break;
          }
          case 'oregano': {
            const geo = new THREE.BufferGeometry();
            const pts = [];
            for (let i = 0; i < 260; i++) {
              const a = Math.random() * Math.PI * 2;
              const r = Math.sqrt(Math.random()) * 1.65;
              pts.push(Math.cos(a) * r, Math.random() * 0.08, Math.sin(a) * r);
            }
            geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
            const pontos = new THREE.Points(geo, new THREE.PointsMaterial(
              { color: 0x3f6b2a, size: 0.055, sizeAttenuation: true }));
            g.add(pontos);
            break;
          }
          case 'fritas': {
            for (let i = 0; i < 12; i++) {
              const f = mesh(new THREE.BoxGeometry(0.15, 0.15, 1.35),
                matTex(tex, 0xf2c14e, { roughness: 0.7 }),
                (Math.random() - 0.5) * 1.1, i * 0.045, (Math.random() - 0.5) * 0.8);
              f.rotation.y = Math.random() * 1.2 - 0.6;
              g.add(f);
            }
            break;
          }
          case 'morango': {
            for (let i = 0; i < 5; i++) {
              const a = (i / 5) * Math.PI * 2;
              const m = mesh(new THREE.ConeGeometry(0.26, 0.55, 24),
                matTex(tex, 0xd92b3a, { roughness: 0.35 }),
                Math.cos(a) * 0.62, 0.18, Math.sin(a) * 0.62);
              m.rotation.x = Math.PI;
              g.add(m);
            }
            break;
          }
          case 'banana': {
            for (let i = 0; i < 5; i++) {
              const a = (i / 5) * Math.PI * 2 + 0.4;
              g.add(mesh(cil(0.27, 0.27, 0.1, 24), matTex(tex, 0xf7e3a1, { roughness: 0.6 }),
                Math.cos(a) * 0.66, 0.05, Math.sin(a) * 0.66));
            }
            break;
          }
          case 'granola': case 'farofa': case 'milho': {
            const cor = camada === 'milho' ? 0xf6c93c : 0xb07a3e;
            for (let i = 0; i < 46; i++) {
              const a = Math.random() * Math.PI * 2;
              const r = Math.sqrt(Math.random()) * 0.95;
              const s = mesh(esfera(0.09 + Math.random() * 0.05),
                matTex(tex, cor, { roughness: 0.9 }), Math.cos(a) * r, Math.random() * 0.12, Math.sin(a) * r);
              g.add(s);
            }
            break;
          }
          case 'chocolate': case 'leite': case 'molho': case 'catupiry': {
            const cor = camada === 'chocolate' ? 0x4a2712 : 0xfff6e6;
            const calda = mesh(esfera(1.05), matTex(tex, cor, { roughness: 0.28 }));
            calda.scale.set(1, 0.22, 1);
            g.add(calda);
            break;
          }
          case 'alfaceTomate': case 'salada': {
            const folha = mesh(cil(1.55, 1.55, 0.08, 56), matTex(tex, 0x63b23e, { roughness: 0.8 }));
            g.add(folha);
            break;
          }
          case 'cebola': {
            for (let i = 0; i < 6; i++) {
              const anel = mesh(new THREE.TorusGeometry(0.3, 0.055, 10, 28),
                matTex(tex, 0xe8d8c8, { roughness: 0.5 }),
                (Math.random() - 0.5) * 1.4, i * 0.03, (Math.random() - 0.5) * 1.4);
              anel.rotation.x = Math.PI / 2;
              g.add(anel);
            }
            break;
          }
          case 'frango': {
            for (let i = 0; i < 7; i++) {
              const pedaco = mesh(esfera(0.34), matTex(tex, 0xd9a05e, { roughness: 0.85 }),
                (Math.random() - 0.5) * 1.7, 0.08, (Math.random() - 0.5) * 1.7);
              pedaco.scale.set(1.4, 0.55, 0.8);
              pedaco.rotation.y = Math.random() * 3;
              g.add(pedaco);
            }
            break;
          }
          case 'borda': {
            const anel = mesh(new THREE.TorusGeometry(1.92, 0.3, 20, 72),
              matTex(tex, 0xe8bd7d, { roughness: 0.85 }));
            anel.rotation.x = Math.PI / 2;
            g.add(anel);
            break;
          }
          default:
            g.add(discoTex(0.95, 0xd9c9a8));
        }
        return g;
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
        pao: 0.55, carne: 0.46, queijo: 0.13, ovo: 0.2, bacon: 0.18,
        alfaceTomate: 0.12, salada: 0.14, cebola: 0.12, molho: 0.13,
        oregano: 0.06, fritas: 0.38, calabresa: 0.12, frango: 0.22,
        milho: 0.14, catupiry: 0.16, borda: 0.12, morango: 0.34,
        banana: 0.16, granola: 0.2, farofa: 0.18, leite: 0.16, chocolate: 0.18,
      };
      let alturaTorre = 0; /* quanto a pilha passou do topo base */
      function update() {
        aplicar();
        const desejadas = new Map();
        const selos = [];
        let ordem = 0;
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
          yPilha += ESPESSURA[camada] || 0.16;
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
