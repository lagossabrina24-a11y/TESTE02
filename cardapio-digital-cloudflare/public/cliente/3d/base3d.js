/* Ferramentas de modelagem: ruído, superfícies de revolução deformadas e o
   material usado em toda a comida. Nada aqui é foto ou modelo pronto. */
export const T = await import('./three-0.170.0.module.min.js');

export const TAU = Math.PI * 2;
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const passo = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export function sorteio(s) { let a = (s * 2654435761) >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const h3 = (x, y, z) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177); n = Math.imul(n ^ (n >>> 13), 1103515245); return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1; };
export function ruido(x, y, z) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z); let u = x - X, v = y - Y, w = z - Z; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
  const f = (k) => lerp(lerp(h3(X, Y, Z + k), h3(X + 1, Y, Z + k), u), lerp(h3(X, Y + 1, Z + k), h3(X + 1, Y + 1, Z + k), u), v); return lerp(f(0), f(1), w);
}
export const nuvem = (x, y, z, o = 3) => { let s = 0, a = 0.55; for (let i = 0; i < o; i++) { s += a * ruido(x, y, z); x = x * 2.03 + 11.3; y = y * 2.03 + 5.1; z = z * 2.03 + 7.7; a *= 0.5; } return s; };
export const crista = (x, y, z, o = 3) => { let s = 0, a = 0.55; for (let i = 0; i < o; i++) { s += a * (1 - Math.abs(ruido(x, y, z)) * 2); x = x * 2.1 + 3.7; y = y * 2.1 + 9.2; z = z * 2.1 + 1.9; a *= 0.5; } return s; };

/* cor: misturas em espaço linear */
const memo = new Map();
export const cor = (hex) => { if (!memo.has(hex)) memo.set(hex, new T.Color(hex)); return memo.get(hex); };
export function mistura(sai, a, b, t) { const A = typeof a === 'number' ? cor(a) : a, B = typeof b === 'number' ? cor(b) : b; t = clamp(t); sai.r = lerp(A.r, B.r, t); sai.g = lerp(A.g, B.g, t); sai.b = lerp(A.b, B.b, t); return sai; }

function pronta(pos, cores, idx) {
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('color', new T.BufferAttribute(new Float32Array(cores), 3));
  g.setIndex(idx); g.computeVertexNormals(); return g;
}
/* Malha polar fechada. perfil: pontos [n, lado, y...] de cima para baixo; o
   primeiro e o último são polos. f devolve [x,y,z]; pinta escreve em c. */
export function roda(nT, perfil, f, pinta) {
  const pos = [], cs = [], idx = [], c = new T.Color(); const J = perfil.length;
  const poe = (p, th, j) => { const q = f(p, th, j); pos.push(q[0], q[1], q[2]); pinta(c, p, th, q); cs.push(Math.max(0, c.r), Math.max(0, c.g), Math.max(0, c.b)); };
  poe(perfil[0], 0, 0); for (let j = 1; j < J - 1; j++) for (let t = 0; t < nT; t++) poe(perfil[j], (t / nT) * TAU, j); poe(perfil[J - 1], 0, J - 1);
  const v = (j, t) => 1 + (j - 1) * nT + (t % nT); const fim = 1 + (J - 2) * nT;
  for (let t = 0; t < nT; t++) { idx.push(0, v(1, t + 1), v(1, t)); for (let j = 1; j < J - 2; j++) idx.push(v(j, t), v(j, t + 1), v(j + 1, t), v(j, t + 1), v(j + 1, t + 1), v(j + 1, t)); idx.push(v(J - 2, t), v(J - 2, t + 1), fim); }
  return pronta(pos, cs, idx);
}
/* Grade aberta ou fechada nas duas direções (fitas, tubos, anéis, folhas). */
export function grade(nu, nv, f, pinta, { fu = false, fv = false } = {}) {
  const pos = [], cs = [], idx = [], c = new T.Color(); const U = fu ? nu : nu + 1, V = fv ? nv : nv + 1;
  for (let i = 0; i < U; i++) for (let j = 0; j < V; j++) { const q = f(i / nu, j / nv); pos.push(...q); pinta(c, i / nu, j / nv, q); cs.push(c.r, c.g, c.b); }
  const v = (i, j) => (i % U) * V + (j % V); for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) idx.push(v(i, j), v(i, j + 1), v(i + 1, j), v(i, j + 1), v(i + 1, j + 1), v(i + 1, j));
  return pronta(pos, cs, idx);
}
/* Disco grosso de borda arredondada: carnes, queijos, molhos, rodelas. */
export function disco(o) {
  const { nT = 160, nR = 22, h, borda, curva = 1, topo = () => 0, fundo = () => 0, dobra, meio } = o; const e = o.aresta ?? h / 2; const perfil = [];
  for (let i = 0; i <= nR; i++) perfil.push([1 - (1 - i / nR) ** curva, 1, 0]); const m = 7; for (let i = 1; i < m; i++) perfil.push([1, 0, (i / m) * Math.PI]);
  const nB = Math.max(6, nR >> 1); for (let i = nB; i >= 0; i--) perfil.push([1 - (1 - i / nB) ** curva, -1, 0]);
  return roda(nT, perfil, ([n, l, a], th) => {
    const R = borda(th), H = o.espessura ? o.espessura(n, th) : h, E = Math.min(e, R * 0.9); let r = l ? n * (R - E) : R - E + E * Math.sin(a); let y = l > 0 ? H : l < 0 ? 0 : H / 2 + (H / 2) * Math.cos(a);
    const ux = Math.cos(th), uz = Math.sin(th); if (l > 0) y += topo(r * ux, r * uz, n, th); else if (l < 0) y += fundo(r * ux, r * uz, n, th); else y += lerp(fundo(r * ux, r * uz, 1, th), topo(r * ux, r * uz, 1, th), (1 + Math.cos(a)) / 2);
    if (meio && !l) r += meio(th, y) * Math.sin(a);
    if (dobra) { const d = dobra(r, th, y); r = d[0]; y = d[1]; } return [r * ux, y, r * uz];
  }, (c, [n, l], th, q) => o.cor(c, n, l, th, q));
}
/* Fatia fechada: pizza e rodela de limão com corte. */
export function setor(a0, a1, nA, perfil, f, pinta) {
  const pos = [], cs = [], idx = [], c = new T.Color(); const J = perfil.length;
  for (let t = 0; t <= nA; t++) for (let j = 0; j < J; j++) { const th = lerp(a0, a1, t / nA), q = f(perfil[j], th, t / nA); pos.push(...q); pinta(c, perfil[j], th, q); cs.push(c.r, c.g, c.b); }
  const v = (t, j) => t * J + j; for (let t = 0; t < nA; t++) for (let j = 0; j < J - 1; j++) idx.push(v(t, j), v(t + 1, j), v(t, j + 1), v(t + 1, j), v(t + 1, j + 1), v(t, j + 1));
  /* tampas laterais: vértices próprios para o corte ficar vivo */
  for (const t of [0, nA]) { const base = pos.length / 3; for (let j = 0; j < J; j++) { const k = v(t, j) * 3; pos.push(pos[k], pos[k + 1], pos[k + 2]); pinta(c, [perfil[j][0], 9, perfil[j][2]], t ? a1 : a0, [pos[k], pos[k + 1], pos[k + 2]]); cs.push(c.r, c.g, c.b); } for (let i = 0, k = J - 1; i < k - 1; i++, k--) { const q = [base + i, base + i + 1, base + k, base + i + 1, base + k - 1, base + k]; if (!t) idx.push(...q); else idx.push(q[0], q[2], q[1], q[3], q[5], q[4]); } }
  return pronta(pos, cs, idx);
}
export function junta(gs) {
  const n = gs.reduce((s, g) => s + g.attributes.position.count, 0), out = new T.BufferGeometry(); const p = new Float32Array(n * 3), m = new Float32Array(n * 3), c = new Float32Array(n * 3), ix = []; let o = 0;
  for (const g of gs) { p.set(g.attributes.position.array, o * 3); m.set(g.attributes.normal.array, o * 3); if (g.attributes.color) c.set(g.attributes.color.array, o * 3); else c.fill(1, o * 3, (o + g.attributes.position.count) * 3); const I = g.index; if (I) for (let i = 0; i < I.count; i++) ix.push(I.array[i] + o); else for (let i = 0; i < g.attributes.position.count; i++) ix.push(i + o); o += g.attributes.position.count; }
  out.setAttribute('position', new T.BufferAttribute(p, 3)); out.setAttribute('normal', new T.BufferAttribute(m, 3)); out.setAttribute('color', new T.BufferAttribute(c, 3)); out.setIndex(ix); return out;
}
export const move = (g, x = 0, y = 0, z = 0, ry = 0) => { if (ry) g.rotateY(ry); g.translate(x, y, z); return g; };

/* ---------- material ----------
   Físico, com verniz. O relevo fino e as manchas são calculados no próprio
   shader, então continuam nítidos de perto sem nenhuma textura. */
export const luz = { fechado: { value: 1 } };
const GLSL = `
uniform mat3 normalMatrix; uniform vec4 uGrao; uniform float uLado; uniform float uFechado; varying vec3 vObj; varying vec3 vNob;
float hh(vec3 p){ p=fract(p*.3183099+vec3(.71,.113,.419)); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
vec4 rd(vec3 x){ vec3 p=floor(x),w=fract(x),u=w*w*w*(w*(w*6.-15.)+10.),du=30.*w*w*(w*(w-2.)+1.);
 float a=hh(p),b=hh(p+vec3(1,0,0)),c=hh(p+vec3(0,1,0)),d=hh(p+vec3(1,1,0)),e=hh(p+vec3(0,0,1)),f=hh(p+vec3(1,0,1)),g=hh(p+vec3(0,1,1)),h=hh(p+vec3(1,1,1));
 float k1=b-a,k2=c-a,k3=e-a,k4=a-b-c+d,k5=a-c-e+g,k6=a-b-e+f,k7=-a+b+c-d+e-f-g+h;
 return vec4(-1.+2.*(a+k1*u.x+k2*u.y+k3*u.z+k4*u.x*u.y+k5*u.y*u.z+k6*u.z*u.x+k7*u.x*u.y*u.z), 2.*du*vec3(k1+k4*u.y+k6*u.z+k7*u.y*u.z,k2+k5*u.z+k4*u.x+k7*u.z*u.x,k3+k6*u.x+k5*u.y+k7*u.x*u.y)); }
`;
export function material(o = {}) {
  const m = new T.MeshPhysicalMaterial({ vertexColors: true, roughness: o.aspero ?? 0.6, clearcoat: o.verniz ?? 0, clearcoatRoughness: o.vernizAspero ?? 0.22, side: o.dois ? T.DoubleSide : T.FrontSide, transparent: !!o.opaco, opacity: o.opaco ?? 1, emissive: o.brilho ?? 0, emissiveIntensity: o.forca ?? 1, specularIntensity: o.especular ?? 0.8 });
  if (o.sheen) { m.sheen = o.sheen; m.sheenRoughness = 0.5; m.sheenColor = new T.Color(o.sheenCor ?? 0xffffff); }
  const u = { uGrao: { value: new T.Vector4(...(o.grao || [10, 0.12, 0.08, 0.1])) }, uLado: { value: o.lado ?? 0 }, uFechado: luz.fechado };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj; varying vec3 vNob;').replace('#include <begin_vertex>', `#include <begin_vertex>
      vObj=position; vNob=normal;
      #ifdef USE_INSTANCING
      vObj=(instanceMatrix*vec4(position,1.)).xyz; vNob=normalize(mat3(instanceMatrix)*normal);
      #endif`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n' + GLSL)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec4 n1=rd(vObj*uGrao.x), n2=rd(vObj*uGrao.x*2.7+4.3), n0=rd(vObj*uGrao.x*.27+9.1);
        diffuseColor.rgb*=1.+uGrao.z*(n0.x*1.1+n1.x*.7+n2.x*.35);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=clamp(roughnessFactor+uGrao.w*(n1.x+n0.x),.04,1.);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec3 g=normalMatrix*(n1.yzw+n2.yzw*.55)*uGrao.y; normal=normalize(normal-(g-dot(g,normal)*normal)); }`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        { float lado=uLado==0.?1.:smoothstep(.0,.6,vNob.y*uLado); float r=length(vObj.xz); float ao=mix(1.,mix(.16,1.,smoothstep(.7,1.09,r)),lado*uFechado);
          ao*=mix(.72,1.,smoothstep(-1.,.35,n1.x*.8+n2.x*.3)*.6+.4);
          reflectedLight.indirectDiffuse*=ao; reflectedLight.indirectSpecular*=ao;
          #ifdef USE_CLEARCOAT
          clearcoatSpecularIndirect*=ao;
          #endif
        }`);
  };
  m.customProgramCacheKey = () => 'comida'; return m;
}
export function malha(g, m, { sombra = true } = {}) { const x = new T.Mesh(g, m); x.castShadow = sombra; x.receiveShadow = true; return x; }
const _m = new T.Matrix4(), _q = new T.Quaternion(), _e = new T.Euler(), _p = new T.Vector3(), _s = new T.Vector3();
/* itens: [x,y,z, rx,ry,rz, sx,sy,sz, cor] ou {p,q,s,c} */
export function varios(g, m, itens) {
  const x = new T.InstancedMesh(g, m, itens.length); itens.forEach((i, k) => { if (Array.isArray(i)) { _p.set(i[0], i[1], i[2]); _q.setFromEuler(_e.set(i[3], i[4], i[5])); _s.set(i[6], i[7], i[8]); x.setMatrixAt(k, _m.compose(_p, _q, _s)); x.setColorAt(k, cor(i[9] ?? 0xffffff)); } else { x.setMatrixAt(k, _m.compose(i.p, i.q, i.s)); x.setColorAt(k, cor(i.c)); } });
  x.castShadow = true; x.receiveShadow = true; x.computeBoundingSphere(); return x;
}
export const branca = (g) => { g.setAttribute('color', new T.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3)); return g; };
/* pedacinho irregular: farelo, casquinha, bacon picado */
export function lasca(seed, amassa = 0.35, det = 1) { const g = new T.IcosahedronGeometry(1, det), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + amassa * ruido(x * 1.7 + seed * 9, y * 1.7, z * 1.7); p.setXYZ(i, x * k, y * k, z * k); } g.computeVertexNormals(); return branca(g); }
/* tubo que segue uma função t -> [x,y,z], com raio variável */
export function tubo(n, m, linha, raio, pinta) {
  const P = [], N = [], B = []; const a = new T.Vector3(), t = new T.Vector3(); for (let i = 0; i <= n; i++) P.push(new T.Vector3(...linha(i / n)));
  let nn = new T.Vector3(0, 1, 0); for (let i = 0; i <= n; i++) { t.copy(P[Math.min(n, i + 1)]).sub(P[Math.max(0, i - 1)]).normalize(); if (Math.abs(t.dot(nn)) > 0.98) nn.set(1, 0, 0); nn.addScaledVector(t, -t.dot(nn)).normalize(); N.push(nn.clone()); B.push(a.crossVectors(t, nn).clone()); }
  return grade(n, m, (u, v) => { const i = Math.round(u * n), an = v * TAU, r = raio(u, v); return [P[i].x + (N[i].x * Math.cos(an) + B[i].x * Math.sin(an)) * r, P[i].y + (N[i].y * Math.cos(an) + B[i].y * Math.sin(an)) * r, P[i].z + (N[i].z * Math.cos(an) + B[i].z * Math.sin(an)) * r]; }, pinta, { fv: true });
}
