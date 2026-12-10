'use strict';
/* Burger 3D realista (Three.js) — carregado sob demanda, só quando um
   produto do tipo burger abre no modal. Texturas geradas em canvas
   (pão tostado, carne com marcas de grelha), queijo derretido escorrendo,
   alface ondulada, bacon, ovo com gema, iluminação de estúdio e sombras.
   API: Burger3D.init(host) -> bool, Burger3D.update(counts),
   Burger3D.setActive(bool) pausa/retoma a renderização. */
(function () {
  var renderer = null, scene = null, camera = null, group = null, MATS = null;
  var ready = false, active = false, dragging = false, lastX = 0, rafId = 0;
  var reducedMotion = false;
  try { reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* segue sem */ }

  function canvasTexture(draw, w, h) {
    var c = document.createElement('canvas'); c.width = w || 256; c.height = h || 256;
    draw(c.getContext('2d'), c.width, c.height);
    var t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  function bunTexture() {
    return canvasTexture(function (x, w, h) {
      var g = x.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#d98d3a'); g.addColorStop(.55, '#c97a26'); g.addColorStop(1, '#a85e18');
      x.fillStyle = g; x.fillRect(0, 0, w, h);
      for (var i = 0; i < 900; i++) { x.fillStyle = 'rgba(120,60,10,' + (Math.random() * .14) + ')'; x.fillRect(Math.random() * w, Math.random() * h, 2.4, 2.4); }
      for (var j = 0; j < 260; j++) { x.fillStyle = 'rgba(255,225,170,' + (Math.random() * .16) + ')'; x.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    });
  }
  function meatTexture() {
    return canvasTexture(function (x, w, h) {
      x.fillStyle = '#5a2d16'; x.fillRect(0, 0, w, h);
      for (var i = 0; i < 2600; i++) { var s = Math.random(); x.fillStyle = s < .5 ? 'rgba(30,14,5,.35)' : 'rgba(150,85,40,.28)'; x.fillRect(Math.random() * w, Math.random() * h, 3, 3); }
      x.fillStyle = 'rgba(20,8,2,.5)';
      for (var k = 0; k < 5; k++) x.fillRect(0, 22 + k * 48, w, 7);
    });
  }
  function makeMats() {
    var bunTex = bunTexture();
    return {
      bunTop: new THREE.MeshStandardMaterial({ map: bunTex, color: 0xb98a56, roughness: .42 }),
      bunBot: new THREE.MeshStandardMaterial({ map: bunTex, color: 0xb98a56, roughness: .5 }),
      meat: new THREE.MeshStandardMaterial({ map: meatTexture(), roughness: .82 }),
      cheese: new THREE.MeshStandardMaterial({ color: 0xf6a812, roughness: .32 }),
      lettuce: new THREE.MeshStandardMaterial({ color: 0x4e9a34, roughness: .65, side: THREE.DoubleSide }),
      tomato: new THREE.MeshStandardMaterial({ color: 0xd63a24, roughness: .38 }),
      pickle: new THREE.MeshStandardMaterial({ color: 0x6d9c3f, roughness: .45 }),
      eggW: new THREE.MeshStandardMaterial({ color: 0xfff6e8, roughness: .35 }),
      eggY: new THREE.MeshStandardMaterial({ color: 0xf59b12, roughness: .25 }),
      bacon: new THREE.MeshStandardMaterial({ color: 0x8f3a1e, roughness: .5 }),
      onion: new THREE.MeshStandardMaterial({ color: 0xf3e3f7, roughness: .4 }),
      sauce: new THREE.MeshStandardMaterial({ color: 0xe8b04b, roughness: .18 }),
      generic: new THREE.MeshStandardMaterial({ color: 0xd8c39a, roughness: .6 }),
      seed: new THREE.MeshStandardMaterial({ color: 0xffe9bd, roughness: .55 }),
      plate: new THREE.MeshStandardMaterial({ color: 0x1c110a, roughness: .35, metalness: .25 })
    };
  }
  function lathe(points, mat) {
    var pts = points.map(function (p) { return new THREE.Vector2(p[0], p[1]); });
    var m = new THREE.Mesh(new THREE.LatheGeometry(pts, 48), mat);
    m.castShadow = true; m.receiveShadow = true; return m;
  }
  function disc(r, h, mat, seg) {
    var m = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.98, h, seg || 48), mat);
    m.castShadow = true; m.receiveShadow = true; return m;
  }
  function cheeseSlice(r) {
    var grp = new THREE.Group();
    var s = new THREE.Mesh(new THREE.BoxGeometry(r * 1.66, 0.045, r * 1.66), MATS.cheese);
    s.rotation.y = Math.PI / 4; s.castShadow = true; grp.add(s);
    for (var i = 0; i < 4; i++) {
      var d = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.15, 0.045), MATS.cheese);
      var a = i * Math.PI / 2 + Math.PI / 4;
      d.position.set(Math.cos(a) * r, -0.06, Math.sin(a) * r);
      d.rotation.z = Math.cos(a) * 0.45; d.rotation.x = -Math.sin(a) * 0.45;
      grp.add(d);
    }
    return grp;
  }
  function lettuceDisc(r) {
    var geo = new THREE.CylinderGeometry(r, r, 0.05, 64, 1);
    var pos = geo.attributes.position;
    for (var i = 0; i < pos.count; i++) {
      var x = pos.getX(i), z = pos.getZ(i), d = Math.sqrt(x * x + z * z);
      if (d > r * 0.7) pos.setY(i, pos.getY(i) + Math.sin(Math.atan2(z, x) * 7) * 0.05);
    }
    geo.computeVertexNormals();
    var m = new THREE.Mesh(geo, MATS.lettuce); m.castShadow = true; return m;
  }
  function baconStrip(len) {
    var geo = new THREE.BoxGeometry(len, 0.045, 0.34, 16, 1, 1);
    var pos = geo.attributes.position;
    for (var i = 0; i < pos.count; i++) pos.setY(i, pos.getY(i) + Math.sin((pos.getX(i) / len) * Math.PI * 2.4) * 0.045);
    geo.computeVertexNormals();
    var m = new THREE.Mesh(geo, MATS.bacon); m.castShadow = true; return m;
  }
  function eggLayer() {
    var grp = new THREE.Group();
    var w = disc(1.06, 0.07, MATS.eggW); w.scale.x = 1.08; grp.add(w);
    var y = new THREE.Mesh(new THREE.SphereGeometry(0.34, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2), MATS.eggY);
    y.position.set(0.18, 0.02, 0.1); y.scale.y = 0.55; y.castShadow = true; grp.add(y);
    return grp;
  }
  function onionRing(r) {
    var m = new THREE.Mesh(new THREE.TorusGeometry(r * 0.55, 0.05, 10, 40), MATS.onion);
    m.rotation.x = Math.PI / 2; m.castShadow = true; return m;
  }
  function sauceDisc(r) {
    var m = disc(r * 0.94, 0.035, MATS.sauce);
    m.scale.x = 1.06; return m;
  }

  function clearGroup() {
    while (group.children.length) {
      var child = group.children[0];
      group.remove(child);
      child.traverse(function (o) { if (o.geometry) o.geometry.dispose(); });
    }
  }

  /* counts: { patty, cheese, bacon, egg, onion, tomato, pickle, lettuce, sauce, generic } */
  function build(counts) {
    if (!ready) return;
    clearGroup();
    var R = 1.22, y = 0, i;
    var plate = disc(1.75, 0.07, MATS.plate); plate.position.y = -0.05; group.add(plate);
    var bot = lathe([[0.01, 0], [0.95, 0], [1.2, 0.06], [1.24, 0.2], [1.1, 0.3], [0.6, 0.34], [0.01, 0.34]], MATS.bunBot);
    bot.position.y = y; group.add(bot); y += 0.34;
    var let1 = lettuceDisc(R * 1.04); let1.position.y = y + 0.03; group.add(let1); y += 0.09;
    var tom = disc(R * 0.82, 0.09, MATS.tomato); tom.position.y = y + 0.045; group.add(tom); y += 0.1;

    var patties = 1 + (counts.patty || 0);
    for (var p = 0; p < patties; p++) {
      var pat = disc(R, 0.21, MATS.meat); pat.position.y = y + 0.105; group.add(pat); y += 0.21;
      var ch = cheeseSlice(R * 0.92); ch.position.y = y + 0.01; group.add(ch); y += 0.07;
    }
    for (i = 0; i < (counts.cheese || 0); i++) {
      var cx = cheeseSlice(R * 0.9); cx.position.y = y + 0.01; cx.rotation.y = i * 0.7 + 0.4; group.add(cx); y += 0.055;
    }
    for (i = 0; i < (counts.bacon || 0); i++) {
      for (var s2 = 0; s2 < 2; s2++) {
        var bs = baconStrip(2.5);
        bs.position.y = y + 0.05; bs.rotation.y = i * 0.9 + s2 * 1.35;
        group.add(bs);
      }
      y += 0.06;
    }
    for (i = 0; i < (counts.egg || 0); i++) {
      var eg = eggLayer(); eg.position.y = y + 0.05; eg.rotation.y = i * 1.1; group.add(eg); y += 0.11;
    }
    for (i = 0; i < (counts.onion || 0); i++) {
      var on = onionRing(R); on.position.y = y + 0.05; on.rotation.z = i * 0.5; group.add(on); y += 0.07;
    }
    for (i = 0; i < (counts.tomato || 0); i++) {
      var td = disc(R * 0.8, 0.08, MATS.tomato); td.position.y = y + 0.04; group.add(td); y += 0.09;
    }
    for (i = 0; i < (counts.pickle || 0); i++) {
      var pk = disc(R * 0.62, 0.05, MATS.pickle); pk.position.y = y + 0.03; pk.position.x = (i % 2 ? 0.18 : -0.15); group.add(pk); y += 0.06;
    }
    for (i = 0; i < (counts.lettuce || 0); i++) {
      var lx = lettuceDisc(R * 1.02); lx.position.y = y + 0.03; lx.rotation.y = i * 0.8; group.add(lx); y += 0.08;
    }
    for (i = 0; i < (counts.sauce || 0); i++) {
      var sd = sauceDisc(R); sd.position.y = y + 0.02; sd.rotation.y = i * 0.6; group.add(sd); y += 0.05;
    }
    for (i = 0; i < (counts.generic || 0); i++) {
      var gd = disc(R * 0.9, 0.07, MATS.generic); gd.position.y = y + 0.04; gd.rotation.y = i * 0.9; group.add(gd); y += 0.08;
    }

    var top = lathe([[0.01, 0], [0.7, 0.02], [1.08, 0.1], [1.24, 0.26], [1.2, 0.44], [0.95, 0.66], [0.5, 0.8], [0.01, 0.84]], MATS.bunTop);
    top.position.y = y; group.add(top);
    var seeds = new THREE.InstancedMesh(new THREE.SphereGeometry(0.045, 8, 6), MATS.seed, 26);
    var dummy = new THREE.Object3D();
    for (i = 0; i < 26; i++) {
      var a2 = Math.random() * Math.PI * 2, rr = Math.random() * 0.85;
      dummy.position.set(Math.cos(a2) * rr, y + 0.84 - rr * rr * 0.32 + 0.01, Math.sin(a2) * rr);
      dummy.scale.set(1, 0.55, 0.7); dummy.rotation.y = a2;
      dummy.updateMatrix(); seeds.setMatrixAt(i, dummy.matrix);
    }
    group.add(seeds);

    var totalH = y + 0.84;
    group.position.y = -totalH / 2 + 0.15;
    /* Afasta a câmera quando o lanche cresce, para caber inteiro. */
    var dist = 5.7 + Math.max(0, totalH - 2.2) * 1.15;
    camera.position.set(dist * 0.62, dist * 0.26, dist * 0.76);
    camera.lookAt(0, 0.05, 0);
  }

  function resize(host) {
    if (!renderer || !host) return;
    var w = host.clientWidth || 600, h = host.clientHeight || 300;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function loop() {
    if (!active) return;
    rafId = requestAnimationFrame(loop);
    if (!dragging && !reducedMotion) group.rotation.y += 0.006;
    renderer.render(scene, camera);
  }

  function init(host) {
    if (ready) { resize(host); return true; }
    if (typeof THREE === 'undefined' || !host) return false;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch (e) { return false; }
    try {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      host.appendChild(renderer.domElement);
      scene = new THREE.Scene();
      try {
        var pmrem = new THREE.PMREMGenerator(renderer);
        scene.environment = pmrem.fromScene(new THREE.RoomEnvironment(), 0.04).texture;
      } catch (e) { /* sem ambiente de estúdio: as luzes abaixo seguram a cena */ }
      camera = new THREE.PerspectiveCamera(38, 2, 0.1, 100);
      camera.position.set(3.6, 1.45, 4.4); camera.lookAt(0, 0.05, 0);
      var key = new THREE.DirectionalLight(0xfff1dd, 2.2); key.position.set(3.5, 6, 3); key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024); scene.add(key);
      var fill = new THREE.DirectionalLight(0xffd9b0, 0.55); fill.position.set(-4, 2.5, -2); scene.add(fill);
      scene.add(new THREE.AmbientLight(0xffe6c8, 0.32));
      MATS = makeMats();
      Object.keys(MATS).forEach(function (k) { MATS[k].envMapIntensity = 0.35; });
      group = new THREE.Group(); scene.add(group);
      resize(host);
      var cv = renderer.domElement;
      cv.addEventListener('pointerdown', function (e) { dragging = true; lastX = e.clientX; try { cv.setPointerCapture(e.pointerId); } catch (err) { /* ok */ } });
      cv.addEventListener('pointermove', function (e) { if (dragging) { group.rotation.y += (e.clientX - lastX) * 0.012; lastX = e.clientX; } });
      cv.addEventListener('pointerup', function () { dragging = false; });
      cv.addEventListener('pointercancel', function () { dragging = false; });
      ready = true;
      return true;
    } catch (e2) {
      ready = false;
      return false;
    }
  }

  function setActive(on) {
    if (!ready) return;
    if (on && !active) { active = true; loop(); }
    else if (!on && active) { active = false; cancelAnimationFrame(rafId); }
  }

  window.Burger3D = {
    init: init,
    update: function (counts) { build(counts || {}); },
    setActive: setActive,
    resize: resize,
    isReady: function () { return ready; }
  };
})();
