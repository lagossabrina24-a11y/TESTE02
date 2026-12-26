/* Superfícies de foto para o 3D da pizza e das peças soltas.
   Cada ingrediente é uma folha com relevo: a altura vem do contorno do
   recorte (borda baixa, meio alto) e da luz da própria foto. A massa usa
   uma foto vista de cima, já ajustada para um círculo perfeito.
   Sem a foto (rede ruim), a peça modelada por código entra no lugar. */
import { T, TAU, clamp, lerp, passo, nuvem } from './base3d.js';

const PASTA = '/cliente/3d/fotos/'; const VERSAO = '?v=2'; const CELA = 256;
/* n: variações no arquivo; h: altura (diâmetro = 1); cheio: quanto a peça é abaulada; monte: punhado, sobe suave da borda ao meio; luz: relevo tirado da foto; t: tamanho em relação ao padrão */
const JEITO = {
  azeitona: { n: 3, h: 0.24, cheio: 0.5 }, bacon: { n: 3, h: 0.11, cheio: 0.25, luz: 0.09, t: 1.25 }, banana: { n: 3, h: 0.12 }, brocolis: { n: 3, h: 0.14, monte: 1, luz: 0.06, t: 1.05 },
  calabresa: { n: 1, h: 0.07, t: 1.12 }, camarao: { n: 3, h: 0.15, cheio: 0.8 }, carne_seca: { n: 3, h: 0.13, monte: 1, luz: 0.05, t: 1.25 }, cebola: { n: 3, h: 0.09, cheio: 0.3, t: 1.05 }, coco: { n: 3, h: 0.14, monte: 1, luz: 0.05 },
  cogumelo: { n: 3, h: 0.1, cheio: 0.2 }, frango: { tom: 0xfff0d8, n: 3, h: 0.13, monte: 1, luz: 0.05, t: 1.3 }, granola: { n: 3, h: 0.14, monte: 1, luz: 0.05 }, kiwi: { n: 2, h: 0.09 }, manjericao: { n: 3, h: 0.07, cheio: 0.4, luz: 0.05, t: 1.1 },
  morango: { n: 3, h: 0.24, cheio: 0.6 }, ninho: { n: 3, h: 0.14, monte: 1, luz: 0.05 }, ovo_cozido: { n: 3, h: 0.1, cheio: 0.15, luz: 0.03 }, ovomaltine: { n: 3, h: 0.14, monte: 1, luz: 0.05 }, pacoca: { n: 3, h: 0.14, monte: 1, luz: 0.05 },
  palmito: { n: 3, h: 0.13 }, parmesao: { tom: 0xffeec4, n: 3, h: 0.13, monte: 1, luz: 0.05 }, pepperoni: { n: 1, h: 0.06, t: 1.12 }, picles: { n: 3, h: 0.09 }, pimentao: { n: 4, h: 0.12, cheio: 0.35 }, presunto: { n: 3, h: 0.11, cheio: 0.7, t: 1.1 },
  rucula: { n: 3, h: 0.07, cheio: 0.4, luz: 0.05, t: 1.2 }, tomate: { n: 3, h: 0.075, luz: 0.02 }, uva: { n: 3, h: 0.3, cheio: 0.8 },
};
/* o estúdio tem luz forte: a foto entra um pouco mais escura e mais viva */
const viva = (m, tom = 0xffffff, sat = 1.32, luz = 0.8) => { m.color.set(tom).multiplyScalar(luz); m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
  { float lu=dot(diffuseColor.rgb,vec3(.3,.59,.11)); diffuseColor.rgb=max(vec3(0.),mix(vec3(lu),diffuseColor.rgb,${sat.toFixed(2)})); }`); }; m.customProgramCacheKey = () => `foto${sat}`; return m; };
const prontas = new Map(), pedidas = new Map(); let nitidez = 4;
export const usaNitidez = (n) => { nitidez = Math.min(8, n); };

function baixaImagem(url) { return new Promise((ok, erro) => { const i = new Image(); i.decoding = 'async'; i.onload = () => ok(i); i.onerror = erro; i.src = url; }); }
function textura(img) { const t = new T.Texture(img); t.colorSpace = T.SRGBColorSpace; t.anisotropy = nitidez; t.needsUpdate = true; return t; }
/* o mesmo arquivo serve de relevo fino, sem a correção de cor */
function relevo(img) { const t = new T.Texture(img); t.anisotropy = nitidez; t.needsUpdate = true; return t; }

const M = 26; /* malha por peça */
function folha(px, larg, v, n, o) {
  const A = new Float32Array((M + 1) ** 2), L = new Float32Array((M + 1) ** 2); const passoPx = CELA / M;
  for (let j = 0; j <= M; j++) for (let i = 0; i <= M; i++) { const x = Math.min(CELA - 1, Math.round(i * passoPx)) + v * CELA, y = Math.min(CELA - 1, Math.round(j * passoPx)), q = (y * larg + x) * 4; A[j * (M + 1) + i] = px[q + 3] / 255; L[j * (M + 1) + i] = (px[q] + px[q + 1] + px[q + 2]) / 765; }
  const borra = (s, k) => { let a = s; for (let w = 0; w < k; w++) { const b = new Float32Array(a.length); for (let j = 0; j <= M; j++) for (let i = 0; i <= M; i++) { let t = 0; for (let y = -1; y < 2; y++) for (let x = -1; x < 2; x++) { const u = i + x, z = j + y; if (u >= 0 && z >= 0 && u <= M && z <= M) t += a[z * (M + 1) + u]; } b[j * (M + 1) + i] = t / 9; } a = b; } return a; };
  const perto = borra(A, 1), longe = borra(A, 9), media = borra(L, 4), fina = borra(L, 1), pos = [], uv = [], ix = [], cheio = o.cheio || 0;
  for (let j = 0; j <= M; j++) for (let i = 0; i <= M; i++) { const k = j * (M + 1) + i; const quina = passo(0.42, 0.9, perto[k]); const alto = o.monte ? passo(0.12, 0.95, longe[k]) * passo(0.3, 0.7, perto[k]) + o.luz / o.h * quina * clamp((fina[k] - media[k]) * 5, -1, 1) : quina * lerp(1, 0.35 + 0.65 * passo(0.3, 0.85, longe[k]), cheio) + (o.luz || 0) / o.h * quina * clamp((fina[k] - media[k]) * 5, -1, 1); pos.push(i / M - 0.5, Math.max(0, alto) * o.h, j / M - 0.5); uv.push((v + i / M) / n, 1 - j / M); }
  const tem = (i, j) => perto[j * (M + 1) + i] > 0.02; for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) { if (!tem(i, j) && !tem(i + 1, j) && !tem(i, j + 1) && !tem(i + 1, j + 1)) continue; const a = j * (M + 1) + i, b = a + 1, c = a + M + 1, d = c + 1; ix.push(a, c, b, b, c, d); }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setIndex(ix); g.computeVertexNormals(); return g;
}
export function carregaPeca(k) {
  const o = JEITO[k]; if (!o) return null; if (pedidas.has(k)) return pedidas.get(k);
  const p = baixaImagem(`${PASTA}${k}.webp${VERSAO}`).then((img) => {
    const cv = document.createElement('canvas'); cv.width = CELA * o.n; cv.height = CELA; const c = cv.getContext('2d', { willReadFrequently: true }); c.drawImage(img, 0, 0); const px = c.getImageData(0, 0, cv.width, CELA).data;
    const mapa = textura(img), seco = /granola|coco|pacoca|ninho|ovomaltine|parmesao/.test(k), folhas = /manjericao|rucula|brocolis/.test(k);
    const m = viva(new T.MeshPhysicalMaterial({ map: mapa, bumpMap: relevo(img), bumpScale: seco ? 1.2 : 0.8, alphaTest: 0.5, alphaToCoverage: true, side: T.DoubleSide, roughness: seco || folhas ? 0.7 : 0.46, clearcoat: seco ? 0 : folhas ? 0.15 : 0.4, clearcoatRoughness: 0.3, specularIntensity: 0.5 }), o.tom);
    prontas.set(k, { mat: m, t: o.t || 1, geos: Array.from({ length: o.n }, (_, v) => ({ g: folha(px, cv.width, v, o.n, o), h: o.h * 0.8 })) });
  }).catch(() => { pedidas.delete(k); });
  pedidas.set(k, p); return p;
}
export const pecaDeFoto = (k) => prontas.get(k);

/* ---------- massa ---------- */
const bases = new Map();
export function carregaBase(est) {
  if (bases.has(est)) return bases.get(est).p; const b = {}; bases.set(est, b);
  b.p = baixaImagem(`${PASTA}pz-${est}.webp${VERSAO}`).then((img) => { const crua = /^crua/.test(est); b.mat = viva(new T.MeshPhysicalMaterial({ map: textura(img), bumpMap: relevo(img), bumpScale: crua ? 1 : 2.2, roughness: crua ? 0.8 : 0.52, clearcoat: crua ? 0 : 0.22, clearcoatRoughness: 0.38, specularIntensity: 0.45 }), 0xffffff, 1.28, 0.82); }).catch(() => { bases.delete(est); }); return b.p;
}
export const baseDeFoto = (est) => bases.get(est)?.mat;
export const temFoto = (k) => prontas.has(k) || !JEITO[k];

const RP = 1.62, FAT = TAU / 8, BORDA = 0.27;
const raio = (th) => RP + 0.03 * nuvem(Math.cos(th) * 2.2, 5, Math.sin(th) * 2.2, 2);
export function alturaFoto(r, th) { const x = r * Math.cos(th), z = r * Math.sin(th); return 0.088 + 0.016 * nuvem(x * 2.6, 1, z * 2.6) + 0.006 * nuvem(x * 8, 1, z * 8); }
/* Uma das oito fatias. As normais são calculadas com uma margem além do
   corte, para a pizza fechada não mostrar emenda. */
export function fatiaDeFoto(i, crua) {
  const nA = 30, m = 3, dentro = 22, arco = 18, J = dentro + arco + 1; const pos = [], uv = [], ix = [];
  for (let a = -m; a <= nA + m; a++) { const th = (i + a / nA) * FAT, R = raio(th), Ri = R - BORDA, gordo = (crua ? 0.1 : 0.125) + 0.03 * nuvem(Math.cos(th) * 6, 3, Math.sin(th) * 6, 2);
    for (let j = 0; j < J; j++) { let r, y, f; if (j <= dentro) { const n = j / dentro; r = Ri * n; y = alturaFoto(r, th); f = n * 0.835; } else { const t = (j - dentro) / arco, g = Math.PI * (0.94 - t * 1.32); const cx = Ri + BORDA * 0.5; r = cx + BORDA * 0.5 * Math.cos(g); y = 0.105 + gordo * 1.08 * Math.sin(g); const s = passo(0, 0.2, t); y = Math.max(0.004, lerp(alturaFoto(Ri, th), y, s)); r = lerp(Ri + BORDA * 0.12 * t, r, s); y += 0.016 * nuvem(Math.cos(th) * 13, t * 3, Math.sin(th) * 13, 2) * s; f = 0.835 + 0.155 * passo(-0.15, 1.05, t); }
      const c = Math.cos(th), s = Math.sin(th); pos.push(r * c, y, r * s); uv.push(0.5 + 0.5 * f * c, 0.5 - 0.5 * f * s); } }
  const L = nA + 2 * m; for (let a = 0; a < L; a++) for (let j = 0; j < J - 1; j++) { const p = a * J + j; ix.push(p, p + J, p + 1, p + J, p + J + 1, p + 1); }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setIndex(ix); g.computeVertexNormals();
  const corta = []; for (let a = m; a < nA + m; a++) for (let j = 0; j < J - 1; j++) { const p = a * J + j; corta.push(p, p + J, p + 1, p + J, p + J + 1, p + 1); } g.setIndex(corta);
  /* miolo da massa, visto quando a fatia sai */
  const lp = [], lc = [], lx = []; const c1 = new T.Color(crua ? 0xf3e3bf : 0xf4dca6), c2 = new T.Color(0xf7d56e), c3 = new T.Color(0xc98a42);
  for (const [lado, a] of [[0, m], [1, nA + m]]) { const b = lp.length / 3; const P = (j) => (a * J + j) * 3, R = (j) => Math.hypot(pos[P(j)], pos[P(j) + 2]); let E = J - 1; for (let j = dentro; j < J; j++) if (R(j) > R(E)) E = j;
    /* do ponto mais largo para dentro, o corte desce até a parte de baixo da borda */
    const piso = (r) => { for (let j = E; j < J - 1; j++) if (r <= R(j) && r >= R(j + 1)) return lerp(pos[P(j) + 1], pos[P(j + 1) + 1], (R(j) - r) / (R(j) - R(j + 1) || 1)); return 0.004; };
    for (let j = 0; j <= E; j++) { const k = P(j), y0 = piso(R(j)), y = pos[k + 1]; for (const [w, cor] of [[1, j <= dentro ? c2 : c3], [0.66, c1], [0.2, c1], [0, c3]]) { lp.push(pos[k], lerp(y0, y, w), pos[k + 2]); lc.push(cor.r, cor.g, cor.b); } } for (let j = 0; j < E; j++) for (let w = 0; w < 3; w++) { const p = b + j * 4 + w, q = p + 4, t = [p, q, p + 1, q, q + 1, p + 1]; if (lado) t.reverse(); lx.push(...t); } }
  const h = new T.BufferGeometry(); h.setAttribute('position', new T.Float32BufferAttribute(lp, 3)); h.setAttribute('color', new T.Float32BufferAttribute(lc, 3)); h.setIndex(lx); h.computeVertexNormals(); return [g, h];
}
