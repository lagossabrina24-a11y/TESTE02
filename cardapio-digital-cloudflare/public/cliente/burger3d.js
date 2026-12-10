/**
 * Visualização 3D do lanche (Three.js, carregado sob demanda).
 * As camadas empilham em tempo real conforme os adicionais escolhidos:
 * cada ovo, bacon ou queijo extra aparece no modelo.
 * API: const view = mountBurger3D(container, layers); view.update(layers); view.dispose();
 * layers: { egg, bacon, cheese, lettuce, tomato, onion } (quantidades)
 */
import * as THREE from './three.module.min.js';

function canvasTexture(draw, size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const bunTexture = () => canvasTexture((ctx, s) => {
  const grad = ctx.createRadialGradient(s / 2, s / 2, 10, s / 2, s / 2, s / 2);
  grad.addColorStop(0, '#f3b96a');
  grad.addColorStop(0.7, '#dd943f');
  grad.addColorStop(1, '#b96f24');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(120,64,10,${Math.random() * 0.12})`;
    ctx.fillRect(Math.random() * s, Math.random() * s, 2, 2);
  }
});
const pattyTexture = () => canvasTexture((ctx, s) => {
  ctx.fillStyle = '#5a3320';
  ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < 1400; i++) {
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(30,16,8,0.35)' : 'rgba(150,90,50,0.3)';
    ctx.fillRect(Math.random() * s, Math.random() * s, 3, 2);
  }
  ctx.fillStyle = 'rgba(20,10,4,0.55)';
  for (let i = 0; i < 5; i++) ctx.fillRect(0, 20 + i * 48, s, 10); // marcas de grelha
});
const baconTexture = () => canvasTexture((ctx, s) => {
  ctx.fillStyle = '#a63a2e';
  ctx.fillRect(0, 0, s, s);
  ctx.fillStyle = '#e8b08a';
  for (let i = 0; i < 4; i++) ctx.fillRect(0, 18 + i * 62, s, 16);
  for (let i = 0; i < 500; i++) {
    ctx.fillStyle = 'rgba(70,20,10,0.25)';
    ctx.fillRect(Math.random() * s, Math.random() * s, 3, 2);
  }
});

function bunTop() {
  const points = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const angle = t * Math.PI * 0.52;
    points.push(new THREE.Vector2(Math.max(0.001, Math.cos(angle) * 1.0), Math.sin(angle) * 0.62));
  }
  const geo = new THREE.LatheGeometry(points, 40);
  const mat = new THREE.MeshStandardMaterial({ map: bunTexture(), roughness: 0.65 });
  const mesh = new THREE.Mesh(geo, mat);
  const group = new THREE.Group();
  group.add(mesh);
  // gergelim
  const seedGeo = new THREE.SphereGeometry(0.045, 8, 6);
  const seedMat = new THREE.MeshStandardMaterial({ color: 0xf7e3b0, roughness: 0.5 });
  for (let i = 0; i < 26; i++) {
    const seed = new THREE.Mesh(seedGeo, seedMat);
    const a = Math.random() * Math.PI * 2;
    const r = Math.random() * 0.72;
    seed.position.set(Math.cos(a) * r, Math.sqrt(Math.max(0, 0.62 ** 2 * (1 - (r / 1.0) ** 2))) + 0.01, Math.sin(a) * r);
    seed.scale.set(1, 0.45, 0.7);
    seed.rotation.y = Math.random() * Math.PI;
    group.add(seed);
  }
  group.userData.height = 0.62;
  return group;
}
function bunBottom() {
  const geo = new THREE.CylinderGeometry(1.0, 0.92, 0.3, 40);
  const mat = new THREE.MeshStandardMaterial({ map: bunTexture(), roughness: 0.7 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.height = 0.3;
  return mesh;
}
function patty() {
  const geo = new THREE.CylinderGeometry(1.02, 1.02, 0.34, 40);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i); const z = pos.getZ(i);
    const d = Math.hypot(x, z);
    if (d > 0.9) {
      const jitter = 1 + (Math.sin(Math.atan2(z, x) * 9) * 0.02);
      pos.setX(i, x * jitter); pos.setZ(i, z * jitter);
    }
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: pattyTexture(), roughness: 0.95 }));
  mesh.userData.height = 0.34;
  return mesh;
}
function cheeseSlice() {
  const geo = new THREE.BoxGeometry(1.7, 0.05, 1.7, 8, 1, 8);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i); const z = pos.getZ(i);
    const edge = Math.max(Math.abs(x), Math.abs(z));
    if (edge > 0.62) pos.setY(i, pos.getY(i) - (edge - 0.62) * 0.55); // pontas escorrendo
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xf5a623, roughness: 0.35 }));
  mesh.rotation.y = Math.PI / 4;
  mesh.userData.height = 0.07;
  return mesh;
}
function lettuce() {
  const geo = new THREE.CircleGeometry(1.14, 48);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i); const y = pos.getY(i);
    const d = Math.hypot(x, y);
    pos.setZ(i, Math.sin(Math.atan2(y, x) * 7) * 0.07 * d);
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x6abe30, roughness: 0.6, side: THREE.DoubleSide }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.userData.height = 0.1;
  return mesh;
}
function tomato() {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.82, 0.82, 0.13, 36),
    new THREE.MeshStandardMaterial({ color: 0xd63c2a, roughness: 0.4 }),
  );
  mesh.userData.height = 0.13;
  return mesh;
}
function onion() {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xf3e8f7, roughness: 0.35 });
  for (let i = 0; i < 3; i++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.34 + i * 0.12, 0.035, 8, 28), mat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set((Math.random() - 0.5) * 0.3, 0.03 + i * 0.02, (Math.random() - 0.5) * 0.3);
    group.add(ring);
  }
  group.userData.height = 0.09;
  return group;
}
function egg() {
  const group = new THREE.Group();
  const white = new THREE.Mesh(
    new THREE.SphereGeometry(0.78, 28, 16),
    new THREE.MeshStandardMaterial({ color: 0xfff6e8, roughness: 0.45 }),
  );
  white.scale.set(1.05, 0.16, 0.95);
  group.add(white);
  const yolk = new THREE.Mesh(
    new THREE.SphereGeometry(0.3, 24, 16),
    new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.3 }),
  );
  yolk.scale.set(1, 0.55, 1);
  yolk.position.y = 0.09;
  group.add(yolk);
  group.userData.height = 0.2;
  return group;
}
function baconStrip() {
  const geo = new THREE.BoxGeometry(1.9, 0.045, 0.34, 16, 1, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, pos.getY(i) + Math.sin(pos.getX(i) * 5.5) * 0.035);
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: baconTexture(), roughness: 0.55 }));
  mesh.userData.height = 0.09;
  return mesh;
}

function buildBurger(layers) {
  const group = new THREE.Group();
  let y = 0;
  const add = (obj) => {
    const h = obj.userData.height || 0.1;
    obj.position.y = y + h / 2;
    y += h;
    group.add(obj);
  };
  add(bunBottom());
  add(patty());
  const cheeseCount = 1 + Math.max(0, layers.cheese || 0);
  for (let i = 0; i < cheeseCount; i++) add(cheeseSlice());
  if (layers.lettuce) add(lettuce());
  if (layers.tomato) add(tomato());
  if (layers.onion) add(onion());
  for (let i = 0; i < (layers.egg || 0); i++) add(egg());
  const baconCount = layers.bacon || 0;
  for (let i = 0; i < baconCount; i++) {
    const strip = baconStrip();
    strip.rotation.y = i * 0.5 - 0.25;
    strip.position.z = (i - (baconCount - 1) / 2) * 0.22;
    add(strip);
  }
  add(bunTop());
  group.position.y = -y / 2;
  return group;
}

export function mountBurger3D(container, layers) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  camera.position.set(3.4, 2.2, 4.2);
  camera.lookAt(0, 0, 0);

  scene.add(new THREE.HemisphereLight(0xfff2df, 0x2a1a0e, 0.9));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(3, 5, 2);
  key.castShadow = true;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xffb347, 0.7);
  rim.position.set(-3, 2, -3);
  scene.add(rim);

  const plate = new THREE.Mesh(
    new THREE.CylinderGeometry(1.7, 1.45, 0.09, 44),
    new THREE.MeshStandardMaterial({ color: 0x2b2b2e, roughness: 0.4 }),
  );
  plate.position.y = -1.28;
  plate.receiveShadow = true;
  scene.add(plate);

  let burger = buildBurger(layers);
  burger.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(burger);

  let angle = 0.6;
  let dragging = false;
  let lastX = 0;
  const el = renderer.domElement;
  el.addEventListener('pointerdown', (e) => { dragging = true; lastX = e.clientX; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', (e) => { if (dragging) { angle += (e.clientX - lastX) * 0.01; lastX = e.clientX; } });
  el.addEventListener('pointerup', () => { dragging = false; });

  function resize() {
    const w = container.clientWidth || 300;
    const h = container.clientHeight || 260;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);

  let raf = 0;
  let disposed = false;
  function tick() {
    if (disposed) return;
    if (!dragging) angle += 0.008;
    burger.rotation.y = angle;
    renderer.render(scene, camera);
    raf = requestAnimationFrame(tick);
  }
  tick();

  return {
    update(nextLayers) {
      const old = burger;
      burger = buildBurger(nextLayers);
      burger.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      burger.rotation.y = angle;
      scene.add(burger);
      scene.remove(old);
      old.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      renderer.dispose();
      el.remove();
    },
  };
}
