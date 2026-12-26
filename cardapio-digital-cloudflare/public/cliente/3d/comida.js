/* Os ingredientes. Cada receita recebe o apoio (o que está logo abaixo) e
   devolve a peça e a altura que ela ocupa, para queijo e molho dobrarem
   por fora da carne em vez de atravessá-la. */
import { T, TAU, lerp, clamp, passo, sorteio, ruido, nuvem, crista, cor, mistura, roda, grade, disco, setor, junta, move, material, malha, varios, branca, lasca, tubo } from './base3d.js';
import { BATATAS } from './batatas.js';

const grupo = (...xs) => { const g = new T.Group(); g.add(...xs); return g; };
const M = {}; const mat = (k, f) => (M[k] ||= f());

/* Dobra por cima da borda do apoio: reta até Rs, curva de raio rc, depois
   quase vertical. r é a distância medida sobre a superfície. */
function escorre(fora, rc = 0.075) {
  const amax = 1.42, sa = Math.sin(amax), ca = Math.cos(amax);
  return (r, th, y) => { const Rs = fora(th) - 0.035; if (r <= Rs) return [r, y]; const s = r - Rs, a = Math.min(s / rc, amax), sobra = Math.max(0, s - rc * amax); return [Rs + (rc + y) * Math.sin(a) + sobra * ca, -rc + (rc + y) * Math.cos(a) - sobra * sa]; };
}
const quadrado = (th, a, p) => a / Math.pow(Math.abs(Math.cos(th)) ** p + Math.abs(Math.sin(th)) ** p, 1 / p);

/* ---------- pães ---------- */
const PAES = {
  brioche: { topo: [0x7d3208, 0xb8611a, 0xdc9a45, 0xf3d9a0], miolo: 0xf6e3b8, tosta: 0xc98a3f, verniz: 0.75, gergelim: true },
  australiano: { topo: [0x24100a, 0x40200f, 0x5d3218, 0x7a4a28], miolo: 0x9a6b41, tosta: 0x5a3218, verniz: 0.35 },
};
function cupula(th, a, s) { /* a: 0 topo .. 1 borda mais larga */
  const f = a * Math.PI / 2, R = 1.09, H = 0.6, yb = 0.17; const n = 1 + 0.045 * nuvem(Math.cos(th) * a * 1.4 + s, 2.2, Math.sin(th) * a * 1.4, 2) + 0.006 * nuvem(Math.cos(th) * a * 7, s, Math.sin(th) * a * 7, 2);
  const r = R * Math.sin(f) ** 0.86 * n; return [r * Math.cos(th), yb + H * Math.cos(f) ** 0.82 * (0.94 + 0.06 * n), r * Math.sin(th)];
}
function paoTopo(tipo) {
  const P = PAES[tipo], s = tipo === 'brioche' ? 3 : 8; const perfil = []; for (let i = 0; i <= 34; i++) perfil.push([i / 34, 0]); for (let i = 1; i <= 9; i++) perfil.push([i / 9, 1]); for (let i = 9; i >= 0; i--) perfil.push([i / 10, 2]);
  const geo = roda(150, perfil, ([a, k], th) => { if (!k) return cupula(th, a, s); const b = cupula(th, 1, s), R = Math.hypot(b[0], b[2]); if (k === 1) { const e = a * Math.PI / 2, r = R - 0.13 * (1 - Math.cos(e)); return [r * Math.cos(th), 0.17 - 0.17 * Math.sin(e), r * Math.sin(th)]; } const r = (R - 0.13) * a; return [r * Math.cos(th), 0.012 * nuvem(r * 5 * Math.cos(th), 1, r * 5 * Math.sin(th)) * (1 - a), r * Math.sin(th)]; },
    (c, [a, k], th, q) => { const n = nuvem(q[0] * 2.1 + s, q[1] * 2.1, q[2] * 2.1, 3) * 0.5; if (k === 2) { mistura(c, P.miolo, P.tosta, passo(0.72, 0.98, a + n * 0.35)); return; } const y = q[1] + n * 0.13; if (y > 0.5) mistura(c, P.topo[1], P.topo[0], passo(0.5, 0.78, y)); else if (y > 0.24) mistura(c, P.topo[2], P.topo[1], passo(0.24, 0.5, y)); else mistura(c, P.topo[3], P.topo[2], passo(0.02, 0.24, y)); });
  const g = grupo(malha(geo, mat('topo' + tipo, () => material({ aspero: 0.42, verniz: P.verniz, vernizAspero: 0.24, grao: [13, 0.1, 0.09, 0.06], lado: -1 }))));
  const rnd = sorteio(5), itens = [], up = new T.Vector3(0, 1, 0), dir = new T.Vector3(); const N = P.gergelim ? 210 : 120;
  for (let i = 0; i < N; i++) { const a = Math.sqrt((i + 0.5) / N) * (P.gergelim ? 0.72 : 0.6) + (rnd() - 0.5) * 0.035, th = i * 2.39996 + (rnd() - 0.5) * 0.5; if (!P.gergelim && rnd() < 0.35) continue; const p = cupula(th, Math.max(0.01, a), s), p2 = cupula(th + 0.02, Math.max(0.01, a), s), p3 = cupula(th, a + 0.02, s); const A = new T.Vector3(...p), n = new T.Vector3(...p2).sub(A).cross(new T.Vector3(...p3).sub(A)).normalize(); if (n.y < 0) n.negate(); dir.copy(n);
    const q = new T.Quaternion().setFromUnitVectors(up, dir).multiply(new T.Quaternion().setFromAxisAngle(up, rnd() * TAU)); const k = 0.85 + rnd() * 0.35; itens.push({ p: A.addScaledVector(n, 0.006), q, s: P.gergelim ? new T.Vector3(0.021 * k, 0.013 * k, 0.035 * k) : new T.Vector3((0.03 + rnd() * 0.03) * k, 0.007, (0.02 + rnd() * 0.02) * k), c: P.gergelim ? [0xfff0cb, 0xf7dfa9, 0xffe9bd, 0xe9c98d][i % 4] : [0xd9b98a, 0xc49e6a, 0xe6cda2][i % 3] }); }
  const sem = branca(new T.SphereGeometry(1, 10, 7)); if (P.gergelim) { const a = sem.attributes.position; for (let i = 0; i < a.count; i++) { const z = a.getZ(i); a.setX(i, a.getX(i) * (1 - 0.42 * z)); } sem.computeVertexNormals(); }
  g.add(varios(sem, mat('semente', () => material({ aspero: 0.45, verniz: 0.3, grao: [30, 0.05, 0.05, 0], lado: -1 })), itens)); return { obj: g, h: 0.76, fora: () => 1.05 };
}
function paoBase(tipo) {
  const P = PAES[tipo], s = tipo === 'brioche' ? 1 : 6, h = 0.25; const borda = (th) => 1.06 + 0.025 * nuvem(Math.cos(th) * 1.5 + s, 0, Math.sin(th) * 1.5, 2);
  const geo = disco({ nT: 130, nR: 18, h, aresta: 0.13, borda, topo: (x, z) => 0.012 * nuvem(x * 6, s, z * 6), cor: (c, n, l, th, q) => { const k = nuvem(q[0] * 2.5, q[1] * 2 + s, q[2] * 2.5) * 0.5; if (l > 0) mistura(c, P.miolo, P.tosta, passo(0.75, 1, n + k * 0.3)); else mistura(c, P.topo[1], P.topo[3], passo(0.02, 0.24, q[1] + k * 0.08)); } });
  return { obj: grupo(malha(geo, mat('base' + tipo, () => material({ aspero: 0.62, verniz: 0.12, grao: [15, 0.17, 0.09, 0.08], lado: 1 })))), h, fora: borda, liso: true };
}

/* ---------- carnes e afins ---------- */
function smash({ v }, h = 0.17) {
  const borda = (th) => 1.1 + 0.035 * nuvem(Math.cos(th) * 2.2 + v * 5, 1, Math.sin(th) * 2.2) + 0.022 * ruido(Math.cos(th) * 9, v, Math.sin(th) * 9);
  const geo = disco({ nT: 230, nR: 40, h, aresta: Math.min(0.11, h * 0.44), borda, topo: (x, z) => -0.034 * clamp(0.6 - crista(x * 4.2 + v * 3, 0, z * 4.2, 3)), meio: (th, y) => -0.05 * Math.abs(nuvem(Math.cos(th) * 7, y * 9 + v, Math.sin(th) * 7, 3)),
    cor: (c, n, l, th, q) => { const a = nuvem(q[0] * 5, q[1] * 8 + v, q[2] * 5, 3), b = ruido(q[0] * 13, q[1] * 13, q[2] * 13); mistura(c, 0x5a2a16, 0x2a120a, 0.5 + a * 0.9); if (b > 0.35) mistura(c, c, 0x8f4a28, (b - 0.35) * 1.3); if (l === 0) mistura(c, c, 0x74371f, 0.35 + a * 0.3); } });
  return { obj: grupo(malha(geo, mat('smash', () => material({ aspero: 0.5, verniz: 0.42, vernizAspero: 0.3, grao: [17, 0.42, 0.2, 0.28] })))), h, fora: borda, liso: true };
}
function fios({ n, h, R, raio, comp, cores, seed, material: m, base, corBase }) {
  const rnd = sorteio(seed); const formas = [0, 1, 2, 3, 4].map((k) => { const a = rnd() * 0.5 + 0.35, b = rnd() * TAU; return tubo(12, 6, (t) => [(t - 0.5), 0.12 * Math.sin(t * 5 + b), a * Math.sin(t * Math.PI) - a * 0.6 + 0.05 * Math.sin(t * 9 + b)], (t) => 0.5 * raio * (0.35 + Math.sin(Math.PI * clamp(t, 0.04, 0.96)) ** 0.5) * (1 + 0.25 * ruido(t * 7, k, 1)), (c) => c.setRGB(1, 1, 1)); });
  const g = new T.Group(); if (base) g.add(malha(disco({ nT: 90, nR: 12, h: h * 0.8, borda: (th) => R * 0.9 + 0.05 * nuvem(Math.cos(th) * 3, seed, Math.sin(th) * 3), topo: (x, z) => 0.03 * nuvem(x * 6, seed, z * 6), cor: (c, a, b, t, q) => mistura(c, corBase, 0x1c0a05, 0.4 + 0.5 * nuvem(q[0] * 7, q[1] * 7, q[2] * 7)) }), m));
  const por = formas.map(() => []); for (let i = 0; i < n; i++) { const L = comp * (0.7 + rnd() * 0.6), rr = Math.sqrt(rnd()) * (R - 0.05), th = rnd() * TAU, giro = -th + Math.PI / 2 + (rnd() - 0.5) * (rr > R * 0.7 ? 0.7 : 3), y = raio * 0.6 + rnd() * (h - raio * 1.3); por[i % 5].push([rr * Math.cos(th), y, rr * Math.sin(th), (rnd() - 0.5) * 0.5, giro, (rnd() - 0.5) * 0.16, L, L * 0.9 + 0.1, L, cores[Math.floor(rnd() * cores.length)]]); }
  formas.forEach((f, k) => g.add(varios(f, m, por[k]))); return g;
}
const costela = ({ v }) => ({ obj: fios({ n: 210, h: 0.25, R: 1.06, raio: 0.12, comp: 0.62, seed: 21 + v, cores: [0x6b2a14, 0x8a3d1c, 0x4a1a0c, 0xa3562c, 0x5b2110], corBase: 0x4a1c0d, base: true, material: mat('costela', () => material({ aspero: 0.42, verniz: 0.65, vernizAspero: 0.25, grao: [16, 0.4, 0.22, 0.2] })) }), h: 0.25, fora: () => 1.1 });
const caramelizada = ({ v }) => ({ obj: fios({ n: 150, h: 0.12, R: 1.03, raio: 0.085, comp: 0.6, seed: 41 + v, cores: [0xb5651d, 0x8f4513, 0xcf8a35, 0x74330d, 0xa85518], corBase: 0x6d3210, base: true, material: mat('caram', () => material({ aspero: 0.3, verniz: 0.85, vernizAspero: 0.15, grao: [9, 0.16, 0.16, 0.05], brilho: 0x3a1503, forca: 0.35 })) }), h: 0.12, fora: () => 1.07 });
function frango({ v }) {
  const h = 0.3, borda = (th) => 1.08 + 0.055 * nuvem(Math.cos(th) * 1.8 + v, 4, Math.sin(th) * 1.8); const casca = (x, y, z) => crista(x * 3.6, y * 3.6 + v, z * 3.6, 3);
  const geo = disco({ nT: 230, nR: 40, h, aresta: 0.14, borda, topo: (x, z) => -0.06 * clamp(0.7 - casca(x, 0, z)), meio: (th, y) => -0.085 * clamp(0.75 - casca(Math.cos(th), y, Math.sin(th))), cor: (c, n, l, th, q) => { const a = casca(q[0], q[1], q[2]), b = nuvem(q[0] * 6, q[1] * 6, q[2] * 6); mistura(c, 0x9c4a10, 0xdf8f2c, clamp(a * 0.9 + 0.1)); mistura(c, c, 0xf3bd62, clamp((a - 0.55) * 1.4 + b * 0.35)); } });
  const rnd = sorteio(9 + v), l = [[], [], []]; for (let i = 0; i < 330; i++) { const th = rnd() * TAU, lateral = rnd() < 0.62, y = 0.05 + rnd() * 0.2, R = borda(th), r = lateral ? R - 0.045 - 0.12 * Math.abs(y / h - 0.5) ** 1.6 * 2 : Math.sqrt(rnd()) * 0.98, k = 0.018 + rnd() * 0.032; l[i % 3].push([r * Math.cos(th), lateral ? y : h - 0.022, r * Math.sin(th), rnd() * 6, rnd() * 6, rnd() * 6, k * 1.5, k * 0.55, k, [0xe39a38, 0xf2b95c, 0xc6741f, 0xb25d14][i % 4]]); }
  const m = mat('frango', () => material({ aspero: 0.62, verniz: 0.22, vernizAspero: 0.35, grao: [19, 0.4, 0.17, 0.18] })); return { obj: grupo(malha(geo, m), ...l.map((x, i) => varios(lasca(i + 1, 0.8), m, x))), h: h + 0.012, fora: borda, liso: true };
}
function grao({ v }) {
  const h = 0.27, borda = (th) => 1.07 + 0.03 * nuvem(Math.cos(th) * 2.4, 7 + v, Math.sin(th) * 2.4); const geo = disco({ nT: 200, nR: 34, h, aresta: 0.1, borda, topo: (x, z) => -0.035 * clamp(0.6 - crista(x * 3.8, v, z * 3.8)), meio: (th, y) => -0.045 * Math.abs(nuvem(Math.cos(th) * 6, y * 6, Math.sin(th) * 6)),
    cor: (c, n, l, th, q) => { const a = nuvem(q[0] * 4, q[1] * 4, q[2] * 4), e = ruido(q[0] * 17, q[1] * 17, q[2] * 17); mistura(c, 0xb9812f, 0x7a4413, 0.4 + a); if (e > 0.52) mistura(c, c, 0x3f6b1d, 0.85); else if (e < -0.6) mistura(c, c, 0xa8321a, 0.6); } });
  const rnd = sorteio(31), l = []; for (let i = 0; i < 62; i++) { const th = i * 2.4, lateral = i % 3 !== 0, R = borda(th), k = 0.05 + rnd() * 0.022; l.push([(lateral ? R - 0.055 : Math.sqrt(rnd()) * 0.95) * Math.cos(th), lateral ? 0.07 + rnd() * 0.13 : h - 0.045, 0, 0, 0, 0, k, k * 0.92, k, [0xdfb05a, 0xc99542, 0xe8c27a][i % 3]]); const u = l[l.length - 1]; const r = u[0] / Math.cos(th); u[2] = r * Math.sin(th); }
  const m = mat('grao', () => material({ aspero: 0.7, verniz: 0.15, vernizAspero: 0.4, grao: [18, 0.36, 0.16, 0.12] })); return { obj: grupo(malha(geo, m), varios(lasca(4, 0.18, 2), m, l)), h: h + 0.005, fora: borda, liso: true };
}

/* ---------- queijos ---------- */
function fatia({ apoio, v }, tons, nome) {
  const h = 0.045, liso = apoio.liso, fora = liso ? apoio.fora : () => 9, giro = (v % 2) * Math.PI / 4 + 0.12; const lim = Math.max(0.03, Math.min(apoio.queda, 0.5) - 0.05);
  const borda = (th) => { const r = quadrado(th + giro, liso ? 1.0 : 0.88, 7) * (1 + 0.02 * nuvem(Math.cos(th) * 3, v, Math.sin(th) * 3)); return liso ? Math.min(r + 0.05 * Math.max(0, r - fora(th)), fora(th) + 0.04 + lim) : r; };
  const geo = disco({ nT: 220, nR: 40, curva: 1.7, h, borda, dobra: liso ? escorre(fora) : null, topo: (x, z) => 0.006 * nuvem(x * 3, v, z * 3), espessura: (n) => h * (1 + 0.35 * passo(0.8, 1, n)), cor: (c, n, l, th, q) => { const a = nuvem(q[0] * 2, q[1] * 2 + v, q[2] * 2) * 0.5; mistura(c, tons[0], tons[1], 0.45 + a + 0.2 * passo(0.8, 1, n)); } });
  return { obj: grupo(malha(geo, mat(nome, () => material({ aspero: 0.36, verniz: 0.55, vernizAspero: 0.2, grao: [5, 0.035, 0.03, 0.05], brilho: tons[2], forca: 0.22 })))), h, fora: (th) => (liso ? Math.max(apoio.fora(th), Math.min(borda(th), apoio.fora(th) + 0.1)) : borda(th)), liso };
}
const cheddar = (c) => fatia(c, [0xf59a12, 0xe57a05, 0xc25200], 'cheddar');
const prato = (c) => fatia(c, [0xf8d774, 0xefc04a, 0xb98618], 'prato');
function coalho({ v }) {
  const h = 0.18, borda = (th) => quadrado(th + 0.3, 0.9, 9) * (1 + 0.012 * nuvem(Math.cos(th) * 4, v, Math.sin(th) * 4)); const geo = disco({ nT: 220, nR: 44, h, aresta: 0.05, borda, topo: (x, z) => 0.01 * nuvem(x * 6, 1, z * 6), cor: (c, n, l, th, q) => { const a = nuvem(q[0] * 4, 3, q[2] * 4); mistura(c, 0xfbeec8, 0xf2d99a, 0.5 + a); if (l) { const x = q[0] * Math.cos(0.3) + q[2] * Math.sin(0.3); const g = passo(0.35, 0.95, Math.cos(x * 15)) * passo(1.02, 0.85, n); mistura(c, c, 0xd99a3e, passo(-0.1, 0.5, a + 0.12) * 0.75); mistura(c, c, 0x7a3a10, g * (0.75 + a * 0.5)); } else mistura(c, c, 0xdca457, passo(0.05, 0.4, a) * 0.6); } });
  return { obj: grupo(malha(geo, mat('coalho', () => material({ aspero: 0.45, verniz: 0.35, vernizAspero: 0.3, grao: [10, 0.12, 0.05, 0.12], brilho: 0x8a6a30, forca: 0.1 })))), h, fora: borda };
}

/* ---------- bacon e ovo ---------- */
function tiraBacon(seed, L, W) {
  const s = seed * 7.3; return grade(100, 36, (u, k) => { const a = k * TAU, x = (u - 0.5) * L, r = Math.abs(x) - 0.98; const cs = Math.cos(a), sn = Math.sin(a), w = W * (0.94 + 0.09 * nuvem(u * 6, s, 1)) * (r > L / 2 - 1.04 ? 0.9 : 1); const zz = Math.sign(cs) * Math.abs(cs) ** 0.55 * w / 2; const y = 0.062 + 0.03 * Math.sin(u * 21 + s) + 0.014 * Math.sin(u * 37 + zz * 9 + s) + (r > 0 ? r * r * 0.35 : 0); return [x, y + Math.sign(sn) * Math.abs(sn) ** 0.6 * 0.017, zz + 0.022 * Math.sin(u * 9 + s)]; },
    (c, u, k, q) => { const z = Math.sign(Math.cos(k * TAU)) * Math.abs(Math.cos(k * TAU)) ** 0.55, f = Math.sin(z * 4.4 + 1.1 * nuvem(u * 5, s, z) * 2 + s); mistura(c, 0x8f2413, 0x5e130a, 0.5 + nuvem(u * 14, z * 3, s) * 0.8); mistura(c, c, 0xe9b98a, passo(0.25, 0.62, f)); mistura(c, c, 0x4b1408, passo(0.25, 0.7, nuvem(u * 9, z * 2, s + 5)) * 0.55); }, { fv: true });
}
function bacon({ v }) { const g = junta([-0.44, 0, 0.44].map((z, i) => move(tiraBacon(i + v * 3 + 1, i === 1 ? 2.42 : 2.16, 0.385), 0, 0, z))); g.rotateY(0.5 + v * 1.2); return { obj: grupo(malha(g, mat('bacon', () => material({ aspero: 0.36, verniz: 0.6, vernizAspero: 0.2, grao: [12, 0.18, 0.14, 0.12] })))), h: 0.125, fora: () => 1.1 }; }
function ovo({ apoio, v }) {
  const liso = apoio.liso, fora = liso ? apoio.fora : () => 9, h = 0.05, lim = Math.max(0.02, Math.min(apoio.queda, 0.22) - 0.04); const cx = 0.12, cz = 0.1;
  const borda = (th) => { const r = 1.06 + 0.13 * nuvem(Math.cos(th) * 1.5 + v, 2, Math.sin(th) * 1.5) + 0.03 * ruido(Math.cos(th) * 6, v, Math.sin(th) * 6); return Math.min(r, liso ? fora(th) + lim : 1.02); };
  const queOvo = (x, z, n) => passo(0.72, 1, n) * (0.075 + 0.05 * nuvem(x * 2.6, 9, z * 2.6)); const alto = (x, z) => 0.085 * Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / 0.16);
  const geo = disco({ nT: 190, nR: 40, h, borda, dobra: liso ? escorre(fora) : null, topo: (x, z, n) => alto(x, z) + 0.016 * nuvem(x * 4, v, z * 4) * (1 - n * 0.5) + 0.012 * passo(0.86, 0.97, n) * (1 + ruido(x * 12, 1, z * 12)) - (liso ? 0 : queOvo(x, z, n)), fundo: (x, z, n) => (liso ? 0 : -queOvo(x, z, n)), cor: (c, n, l, th, q) => { const a = nuvem(q[0] * 7, 2, q[2] * 7); mistura(c, 0xffffff, 0xfff4df, 0.4 + a); mistura(c, c, 0xc27a2c, passo(0.88, 1, n + a * 0.1) * 0.85); mistura(c, c, 0x7a3a10, passo(0.965, 1, n + a * 0.07) * 0.7); } });
  const gema = roda(70, Array.from({ length: 17 }, (_, i) => [i / 16]).concat([[0]]), ([a], th, j) => (j === 17 ? [cx, 0.05, cz] : [cx + 0.37 * Math.sin(a * Math.PI / 2) ** 0.8 * Math.cos(th), 0.06 + 0.105 * Math.cos(a * Math.PI / 2) ** 0.75, cz + 0.37 * Math.sin(a * Math.PI / 2) ** 0.8 * Math.sin(th)]), (c, [a]) => mistura(c, 0xff9d0a, 0xf27a00, a));
  return { obj: grupo(malha(geo, mat('clara', () => material({ aspero: 0.38, verniz: 0.5, vernizAspero: 0.18, grao: [8, 0.06, 0.02, 0.05], brilho: 0xfff0d8, forca: 0.16 }))), malha(gema, mat('gema', () => material({ aspero: 0.22, verniz: 1, vernizAspero: 0.06, grao: [3, 0.01, 0.02, 0], brilho: 0xb84a00, forca: 0.3 })))), h: 0.165, fora: () => 1.08 };
}

/* ---------- folhas e legumes ---------- */
function folha(seed, y0, R) {
  return grade(300, 34, (u, w) => { const th = u * TAU, n = w, r0 = (R + 0.07 * nuvem(Math.cos(th) * 2, seed, Math.sin(th) * 2)) * n, k = passo(0.8, 1, n), k2 = passo(0.62, 0.95, n); const fase = th * 14 + 3 * nuvem(Math.cos(th) * 2, seed + 3, Math.sin(th) * 2); const y = y0 + 0.014 * nuvem(r0 * 3 * Math.cos(th), seed, r0 * 3 * Math.sin(th)) + k * 0.085 * Math.sin(fase) + k * k * 0.018 * Math.sin(fase * 2.1 + seed) + k2 * 0.02 * Math.sin(th * 23 + seed) - 0.05 * k * k; const r = r0 + k * 0.045 * Math.cos(fase + 1) - 0.03 * k; return [r * Math.cos(th), y, r * Math.sin(th)]; },
    (c, u, n, q) => { const th = u * TAU, veia = passo(0.82, 1, Math.abs(Math.cos(th * 6.5 + 3 * nuvem(n * 2, seed, u * 9)))) * (1 - n * 0.6); mistura(c, 0xcfe08a, 0x7fb534, passo(0.3, 0.85, n + 0.15 * nuvem(q[0] * 5, seed, q[2] * 5))); mistura(c, c, 0x3d8a1f, passo(0.84, 1, n)); mistura(c, c, 0xe6efb6, veia * 0.55); }, { fu: true });
}
const alface = ({ v }) => { const g = junta([folha(3 + v * 2, 0.032, 1.25), move(folha(12 + v * 2, 0.075, 1.18), 0, 0, 0, 0.35)]); return { obj: grupo(malha(g, mat('alface', () => material({ aspero: 0.45, verniz: 0.4, vernizAspero: 0.25, grao: [9, 0.16, 0.08, 0.05], dois: true, brilho: 0x2f5a08, forca: 0.32 })))), h: 0.115, fora: () => 1.16, aba: true }; };
const TRES = [0, 1, 2].map((i) => [0.585 * Math.cos(i * TAU / 3 + 0.4), 0.585 * Math.sin(i * TAU / 3 + 0.4)]);
function rodelaTomate(s) {
  const lob = 5 + (s % 2); return disco({ nT: 110, nR: 26, h: 0.105, aresta: 0.045, borda: (th) => 0.492 + 0.012 * Math.sin(th * 3 + s), topo: (x, z, n, th) => { const f = Math.abs(Math.sin(th * lob / 2 + s)); return n > 0.3 && n < 0.82 && f > 0.35 ? -0.016 * passo(0.35, 0.6, f) * passo(0.3, 0.42, n) * passo(0.82, 0.74, n) : 0; },
    cor: (c, n, l, th, q) => { if (!l) { mistura(c, 0xc9150c, 0xe0301a, 0.5); return; } const f = Math.abs(Math.sin(th * lob / 2 + s)), oco = passo(0.3, 0.55, f) * passo(0.26, 0.4, n) * passo(0.84, 0.74, n); mistura(c, 0xe8452f, 0xf07a5a, passo(0.4, 0, n) * 0.8 + 0.3 * nuvem(q[0] * 9, s, q[2] * 9)); mistura(c, c, 0xb5230f, oco * 0.85); const sm = ruido(q[0] * 19 + s, 1, q[2] * 19); if (oco > 0.6 && sm > 0.42) mistura(c, c, 0xf2cf7a, 0.85); if (n > 0.93) mistura(c, c, 0xc9150c, 0.7); } });
}
const tomate = ({ v }) => ({ obj: grupo(malha(junta(TRES.map(([x, z], i) => move(rodelaTomate(i + v), x, 0, z, i * 1.3))), mat('tomate', () => material({ aspero: 0.25, verniz: 0.85, vernizAspero: 0.1, grao: [9, 0.07, 0.06, 0.04], brilho: 0x5a0a04, forca: 0.28 })))), h: 0.105, fora: () => 1.09 });
function anel(R, s) { const w = 0.043, h = 0.075; return grade(80, 14, (u, k) => { const th = u * TAU, a = k * TAU, r = R * (1 + 0.035 * Math.sin(th * 2 + s) + 0.02 * nuvem(Math.cos(th) * 2, s, Math.sin(th) * 2)) + Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.5 * w / 2, y = h / 2 + 0.004 + Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.5 * h / 2; return [r * Math.cos(th), y, r * Math.sin(th)]; }, (c, u, k) => { const x = Math.cos(k * TAU); mistura(c, 0xf8e6f0, 0xe7bcd6, 0.4 + 0.4 * ruido(u * 30, s, 1)); if (x > 0.55) mistura(c, c, 0x7d1a59, passo(0.55, 0.85, x)); }, { fu: true, fv: true }); }
const roxa = ({ v }) => ({ obj: grupo(malha(junta(TRES.flatMap(([x, z], i) => [0.46, 0.375, 0.285, 0.19].filter((_, j) => (i + j) % 5 !== 3).map((R, j) => move(anel(R, i * 4 + j + v), x + 0.012 * j, 0, z, i)))), mat('roxa', () => material({ aspero: 0.3, verniz: 0.65, vernizAspero: 0.14, grao: [8, 0.05, 0.04, 0.04], brilho: 0x6a3355, forca: 0.14 })))), h: 0.084, fora: () => 1.07 });
function picle(s) { return disco({ nT: 132, nR: 16, h: 0.062, aresta: 0.02, borda: (th) => 0.285 * (1 + 0.03 * Math.sin(th * 22)), topo: (x, z) => 0.008 * Math.sin(x * 44 + s), cor: (c, n, l, th, q) => { mistura(c, 0xb9bf55, 0x9aa838, 0.5 + nuvem(q[0] * 9, s, q[2] * 9)); if (n > 0.86 || !l) mistura(c, 0x4c6a16, 0x6d8a22, 0.5 + 0.5 * Math.sin(th * 22)); else if (n > 0.3 && n < 0.62) { const e = passo(0.5, 0.9, Math.abs(Math.sin(th * 6))); mistura(c, c, 0xdfe09c, e * 0.7); } } }); }
const picles = ({ v }) => ({ obj: grupo(malha(junta([...Array.from({ length: 6 }, (_, i) => move(picle(i), 0.775 * Math.cos(i * TAU / 6 + v), 0, 0.775 * Math.sin(i * TAU / 6 + v), i)), move(picle(9), 0, 0, 0)]), mat('picles', () => material({ aspero: 0.28, verniz: 0.8, vernizAspero: 0.1, grao: [10, 0.08, 0.07, 0.04], brilho: 0x3a4a08, forca: 0.22 })))), h: 0.068, fora: () => 1.06 });

/* ---------- molhos ---------- */
function molho({ apoio, v }, tons, nome) {
  const liso = apoio.liso, fora = liso ? apoio.fora : () => 9, h = 0.038, rnd = sorteio(nome.length * 13 + v * 7 + 2), lim = Math.max(0, Math.min(apoio.queda, 0.42) - 0.07); const gotas = [];
  if (liso && lim > 0.04) for (let i = 0; i < 9; i++) gotas.push([i * TAU / 9 + (rnd() - 0.5) * 0.42, 0.062 + rnd() * 0.034, lim * (0.35 + rnd() * 0.65)]);
  const lobo = (th) => { let m = 0; for (const [a, w, L] of gotas) { const d = Math.abs(((th - a + Math.PI * 3) % TAU) - Math.PI) / w; m = Math.max(m, L * (d < 1 ? Math.sqrt(1 - d ** 2.6) : 0), 0.05 * Math.exp(-((d / 1.7) ** 2))); } return m; };
  const borda = (th) => (liso ? fora(th) + 0.03 + 0.018 * nuvem(Math.cos(th) * 4, v, Math.sin(th) * 4) + lobo(th) : 0.97 + 0.05 * nuvem(Math.cos(th) * 3, v + 2, Math.sin(th) * 3));
  const geo = disco({ nT: 420, nR: 46, curva: 1.9, h, aresta: 0.03, borda, dobra: liso ? escorre(fora, 0.07) : null, espessura: (n, th) => h + (liso ? 0.03 * passo(0.05, 0.25, lobo(th)) * passo(0.86, 0.97, n) : 0.012 * passo(0.75, 0.95, n)), topo: (x, z) => 0.008 * nuvem(x * 4, v, z * 4), cor: (c, n, l, th, q) => { mistura(c, tons[0], tons[1], 0.5 + nuvem(q[0] * 4, q[1] * 4, q[2] * 4)); if (tons[3] && ruido(q[0] * 23, q[1] * 23, q[2] * 23) > 0.5) mistura(c, c, tons[3], 0.8); } });
  return { obj: grupo(malha(geo, mat(nome, () => material({ aspero: 0.24, verniz: 0.95, vernizAspero: 0.08, grao: [6, 0.03, 0.03, 0.03], brilho: tons[2], forca: 0.16 })))), h, fora: (th) => (liso ? fora(th) + 0.06 : borda(th)), liso };
}
const casa = (c) => molho(c, [0xf0935c, 0xe07a44, 0xa04015, 0xb03a1a], 'casa');
const verde = (c) => molho(c, [0xb8d27a, 0x9cc05a, 0x4a6a18, 0x3f7a1c], 'verde');
const barbecue = (c) => molho(c, [0x4a140a, 0x2c0a05, 0x1a0502], 'barbecue');

/* ---------- o que as lojas também usam ---------- */
const grelhado = ({ v }) => { const h = 0.2, borda = (th) => 1.03 + 0.07 * nuvem(Math.cos(th) * 1.4 + v, 2, Math.sin(th) * 1.4); return { obj: grupo(malha(disco({ nT: 180, nR: 40, h, aresta: 0.085, borda, topo: (x, z) => 0.02 * nuvem(x * 3, v, z * 3), cor: (c, n, l, th, q) => corGrelha(c, q, l, n, [0xf0c98a, 0xd59a4e]) }), mat('grelhado', () => material({ aspero: 0.5, verniz: 0.4, vernizAspero: 0.3, grao: [12, 0.22, 0.1, 0.15] })))), h, fora: borda, liso: true }; };
export function corGrelha(c, q, l, n, tons) { const a = nuvem(q[0] * 4, q[1] * 6, q[2] * 4); mistura(c, tons[0], tons[1], 0.45 + a); const x = q[0] * 0.8 + q[2] * 0.6; if (l > 0) mistura(c, c, 0x5a2a0c, passo(0.55, 0.95, Math.cos(x * 17)) * passo(1.02, 0.86, n) * 0.85); else mistura(c, c, 0xa8652a, 0.3); }
const mussarela = (c) => fatia(c, [0xfff3d2, 0xfae3ac, 0xc8a050], 'mussarela');
const presunto = (c) => fatia(c, [0xf3a9a0, 0xe48b86, 0x8a3030], 'presunto');
const cremoso = (c) => molho(c, [0xfff6e2, 0xf7e7c4, 0xb89a60], 'cremoso');
const ketchup = (c) => molho(c, [0xd4200f, 0xb5140a, 0x500500], 'ketchup');
const mostarda = (c) => molho(c, [0xf4bd1c, 0xe0a010, 0x7a5000], 'mostarda');
const pimenta = (c) => molho(c, [0xd8380f, 0xb8240a, 0x501000, 0xf3c05a], 'pimenta');
const creme = (c) => molho(c, [0xf8a01a, 0xef8a08, 0x904000], 'cheddarc');
const seisDiscos = (f, r, R) => junta([...Array.from({ length: 6 }, (_, i) => move(f(i), R * Math.cos(i * TAU / 6), 0, R * Math.sin(i * TAU / 6), i)), f(7)]);
const calabresa = () => ({ obj: grupo(malha(seisDiscos((s) => rodelaEmbutida(0.37, 0.075, s), 0.37, 0.76), MATP.embutido())), h: 0.08, fora: () => 1.12 });
export function rodelaEmbutida(R, h, s, claro = 0.38) { return disco({ nT: 56, nR: 14, h, aresta: h * 0.4, borda: (th) => R * (1 + 0.02 * Math.sin(th * 3 + s)), topo: (x, z, n) => h * 0.35 * n * n * n, cor: (c, n, l, th, q) => { mistura(c, 0xc2341a, 0x9c1f10, 0.5 + nuvem(q[0] * 14 + s, 1, q[2] * 14)); if (ruido(q[0] * 26 + s, 3, q[2] * 26) > claro) mistura(c, c, 0xf0b58c, 0.75); mistura(c, c, 0x4f1006, passo(0.86, 1, n) * 0.8); } }); }
const palha = ({ v }) => ({ obj: fios({ n: 260, h: 0.16, R: 1.02, raio: 0.05, comp: 0.62, seed: 61 + v, cores: [0xf2b84a, 0xe6a032, 0xf8cf72, 0xd88f28], material: matPalha() }), h: 0.13, fora: () => 1.08 });
export const matPalha = () => mat('palha', () => material({ aspero: 0.55, verniz: 0.2, grao: [14, 0.12, 0.08, 0.1], brilho: 0x7a4400, forca: 0.22 }));
const rucula = ({ v }) => { const r = sorteio(8 + v), gs = []; for (let i = 0; i < 26; i++) { const a = i * 2.4, R = 0.2 + 0.85 * Math.sqrt((i + 0.5) / 26), g = folhinha(0.62, a + r() - 0.5, i, 0.34); move(g, R * Math.cos(a), (i % 3) * 0.02, R * Math.sin(a)); gs.push(g); } return { obj: grupo(malha(junta(gs), MATP.manj())), h: 0.1, fora: () => 1.12, aba: true }; };

/* Tabela: nome, preço como adicional, como fazer. */
export const ING = {
  brioche: { nome: 'Pão brioche', pao: true, topo: () => paoTopo('brioche'), base: () => paoBase('brioche') },
  australiano: { nome: 'Pão australiano', pao: true, topo: () => paoTopo('australiano'), base: () => paoBase('australiano') },
  smash: { nome: 'Smash', preco: 1200, forte: true, faz: smash }, costela: { nome: 'Costela desfiada', preco: 1500, forte: true, faz: costela }, frango: { nome: 'Frango crocante', preco: 1200, forte: true, faz: frango }, grao: { nome: 'Burger de grão-de-bico', preco: 1100, forte: true, faz: grao },
  cheddar: { nome: 'Cheddar', preco: 450, queijo: true, faz: cheddar }, prato: { nome: 'Queijo prato', preco: 400, queijo: true, faz: prato }, coalho: { nome: 'Queijo coalho', preco: 650, queijo: true, faz: coalho }, bacon: { nome: 'Bacon', preco: 600, queijo: true, faz: bacon }, ovo: { nome: 'Ovo', preco: 400, queijo: true, faz: ovo },
  alface: { nome: 'Alface', preco: 200, faz: alface }, tomate: { nome: 'Tomate', preco: 250, faz: tomate }, roxa: { nome: 'Cebola roxa', preco: 200, faz: roxa }, caramelizada: { nome: 'Cebola caramelizada', preco: 400, faz: caramelizada }, picles: { nome: 'Picles', preco: 200, faz: picles },
  casa: { nome: 'Molho da casa', preco: 250, molho: true, faz: casa }, verde: { nome: 'Maionese verde', preco: 300, molho: true, faz: verde }, barbecue: { nome: 'Barbecue', preco: 300, molho: true, faz: barbecue },
  carne: { faz: (c) => smash(c, 0.26) }, grelhado: { faz: grelhado }, mussarela_f: { queijo: true, faz: mussarela }, presunto: { queijo: true, faz: presunto }, calabresa_l: { faz: calabresa }, palha: { faz: palha }, rucula: { faz: rucula },
  cremoso: { molho: true, faz: cremoso }, ketchup: { molho: true, faz: ketchup }, mostarda: { molho: true, faz: mostarda }, pimenta: { molho: true, faz: pimenta }, cheddarc: { molho: true, faz: creme },
  massa: { nome: 'Massa de pizza' }, mussarela: { nome: 'Mussarela' }, calabresa: { nome: 'Calabresa' }, manjericao: { nome: 'Manjericão' },
  fritas: { nome: 'Batata frita' }, creme: { nome: 'Cheddar cremoso', preco: 700, usa: ['cheddar'] }, farofa: { nome: 'Farofa de bacon', preco: 600, usa: ['bacon'] },
  hibisco: { nome: 'Chá de hibisco' }, gelo: { nome: 'Gelo', preco: 0 }, limao: { nome: 'Limão', preco: 150 }, hortela: { nome: 'Hortelã', preco: 100 },
};

/* ---------- empilhar um lanche ----------
   camadas: [{id,k}] de baixo para cima, sem o pão. Devolve peças com a
   altura de repouso de cada uma. */
const pronto = new Map();
const guarda = (ch, f) => { if (!pronto.has(ch)) pronto.set(ch, f()); return pronto.get(ch); };
function clona(o) { const g = new T.Group(); for (const c of o.children) g.add(c.isInstancedMesh ? Object.assign(new T.InstancedMesh(c.geometry, c.material, 0), { count: c.count, instanceMatrix: c.instanceMatrix, instanceColor: c.instanceColor, boundingSphere: c.boundingSphere, castShadow: true, receiveShadow: true }) : malha(c.geometry, c.material, { sombra: c.castShadow })); g.children.forEach((x, i) => { x.renderOrder = o.children[i].renderOrder; x.castShadow = o.children[i].castShadow; }); return g; }
export function empilha(pao, camadas) {
  const out = []; let y = 0; const pilha = [];
  const poe = (id, k, ch, f) => { const r = guarda(ch, f); out.push({ id, k, ch, y, h: r.h, faz: () => clona(r.obj) }); pilha.push({ h: r.h, fora: r.fora, liso: !!r.liso, ch, aba: r.aba }); y += r.h; };
  if (pao) poe('base', pao, `b:${pao}`, ING[pao].base); const conta = {};
  for (const c of camadas) {
    const v = conta[c.k] = (conta[c.k] ?? -1) + 1, ab = pilha[pilha.length - 1] || { fora: () => 9, liso: false, h: 0, ch: '' }; let queda = 0; const r0 = ab.fora(0.7);
    if (ab.liso) { queda = ab.h; for (let i = pilha.length - 2; i >= 0 && pilha[i].liso && !pilha[i].aba && pilha[i].fora(0.7) <= r0 + 0.02 && pilha[i].h > 0.1; i--) queda += pilha[i].h; }
    const usa = ING[c.k].queijo || ING[c.k].molho; const ch = `${c.k}:${v % 3}:${usa ? `${ab.ch}/${Math.round(queda * 50)}` : ''}`; poe(c.id, c.k, ch, () => ING[c.k].faz({ v: v % 3, apoio: { ...ab, queda } }));
  }
  if (pao) poe('topo', pao, `t:${pao}`, ING[pao].topo); return out;
}
/* peça avulsa, para o ícone do ingrediente */
export function avulso(k) {
  const I = ING[k]; if (I.pao) { const p = empilha(k, []); const g = new T.Group(); for (const x of p) { const o = x.faz(); o.position.y = x.y; g.add(o); } return g; }
  if (I.faz) return clona(guarda(`i:${k}`, () => I.faz({ v: 0, apoio: { liso: false, fora: () => 1, queda: 0, h: 0 } })).obj); return null;
}

/* ================= pizza ================= */
const RP = 1.62, FAT = TAU / 8;
const perfilPizza = (() => { const p = []; for (let i = 0; i <= 26; i++) p.push([i / 26, 1, 0]); for (let i = 1; i <= 12; i++) p.push([1, 0, i / 12]); for (let i = 38; i >= 0; i--) p.push([i / 38, -1, 0]); return p; })();
const alturaPizza = (r, th) => { const x = r * Math.cos(th), z = r * Math.sin(th); return 0.085 + 0.018 * nuvem(x * 3, 1, z * 3) + 0.008 * nuvem(x * 9, 1, z * 9); };
export function massaFatia(i, est) {
  const a0 = i * FAT + 0.006, a1 = (i + 1) * FAT - 0.006, Rb = (th) => RP + 0.035 * nuvem(Math.cos(th) * 2.5, 5, Math.sin(th) * 2.5); const cru = est === 'crua' || est === 'crua_molho', doce = est === 'doce', molhoS = est === 'molho' || est === 'crua_molho', branca = est === 'branca';
  return setor(a0, a1, 26, perfilPizza, ([n, l, t], th) => { const R = Rb(th), Ri = R - 0.2, gordo = 0.105 + 0.022 * nuvem(Math.cos(th) * 7, 3, Math.sin(th) * 7); let r, y; if (l === 1) { r = Ri * n; y = alturaPizza(r, th) + 0.012 * passo(0.05, 0, (1 - n) * Ri) * 0; } else if (l === 0) { const a = Math.PI * (1.06 - t * 1.5), cy = 0.112, rr = gordo; r = Ri + 0.1 + rr * Math.cos(a); y = cy + rr * 1.05 * Math.sin(a); if (t < 0.12) { y = lerp(alturaPizza(Ri, th), y, t / 0.12); r = lerp(Ri, r, t / 0.12); } y = Math.max(0.004, y); r += 0.012 * nuvem(th * 14, t * 5, 2); } else { r = (Ri + 0.04) * n; y = 0; } return [r * Math.cos(th), y, r * Math.sin(th)]; },
    (c, [n, l, t], th, q) => { const x = q[0], z = q[2], a = nuvem(x * 3.4, 2, z * 3.4), b = nuvem(x * 8, 7, z * 8); if (l === 9) { mistura(c, 0xf2dcae, 0xe2bf83, 0.5 + b); if (q[1] > 0.06 && n < 0.99) mistura(c, 0xf7dd98, 0xefc569, 0.5); return; } if (l < 0) { mistura(c, 0xd8a45c, 0x8a4a18, 0.35 + a); return; }
      if (l === 1) {
        if (doce) { mistura(c, 0x5a2a12, 0x32140a, 0.5 + a); } else if (molhoS) { mistura(c, 0xc9300f, 0x9a1a08, 0.5 + a); if (cru) mistura(c, c, 0xefdcae, passo(0.86, 0.97, n + b * 0.08)); } else if (cru) mistura(c, 0xf6e8c6, 0xead6a6, 0.5 + a); else { mistura(c, branca ? 0xfff0c8 : 0xffd982, branca ? 0xf6d58c : 0xf2ab3a, 0.35 + a * 0.9); mistura(c, c, 0xb9601a, passo(0.22, 0.6, b + a * 0.4) * (branca ? 0.4 : 0.75)); if (!branca) mistura(c, c, 0xc7320f, passo(0.12, 0.5, nuvem(x * 4.5, 11, z * 4.5)) * 0.6 + passo(0.93, 1, n) * 0.85); }
      } else if (cru) mistura(c, 0xf6e8c6, 0xe6cf9c, 0.4 + a); else { mistura(c, 0xe3a552, 0xb0601a, passo(0.05, 0.4, t) * 0.75 + a * 0.7); mistura(c, c, 0x4a1e08, passo(0.28, 0.6, b + a * 0.5) * 0.85 * passo(0.05, 0.25, t)); mistura(c, c, doce ? 0x32140a : 0xc7320f, passo(0.12, 0, t) * (branca ? 0 : 0.8)); } });
}
const s0 = (r) => r() * 40; const pinta1 = (g, hex) => { const c = cor(hex), a = g.attributes.color; for (let i = 0; i < a.count; i++) a.setXYZ(i, c.r, c.g, c.b); return g; };
export function folhinha(L, giro, s, lobos = 0) { const g = grade(16, 10, (u, v) => { const x = (u - 0.5) * L, w = L * 0.27 * Math.sin(Math.PI * clamp(u, 0.02, 1)) ** 0.75 * (1 - 0.25 * u) * (1 - lobos * (0.5 + 0.5 * Math.cos(u * 26))), z = (v - 0.5) * 2 * w; return [x, 0.035 + 0.02 * Math.cos(u * 4) - 0.014 * Math.cos(v * TAU) + 0.008 * Math.sin(u * 14 + s) * Math.abs(v - 0.5), z]; }, (c, u, v) => { mistura(c, 0x2f7a1c, 0x5fae35, 0.5 + 0.4 * Math.sin(u * 18 + Math.abs(v - 0.5) * 9)); mistura(c, c, 0x9ccc6a, passo(0.06, 0, Math.abs(v - 0.5)) * 0.8); }); g.rotateY(giro); return g; }
const MATP = {
  embutido: () => mat('embutido', () => material({ aspero: 0.36, verniz: 0.65, vernizAspero: 0.16, grao: [16, 0.14, 0.1, 0.1] })), roxa: () => { avulso('roxa'); return M.roxa; }, tomate: () => { avulso('tomate'); return M.tomate; }, bacon: () => { avulso('bacon'); return M.bacon; }, costela: () => { avulso('costela'); return M.costela; }, caram: () => { avulso('caramelizada'); return M.caram; },
  manj: () => mat('manj', () => material({ aspero: 0.4, verniz: 0.5, grao: [18, 0.12, 0.06, 0.05], dois: true, brilho: 0x1a4a08, forca: 0.3 })), massa: () => mat('massa', () => material({ aspero: 0.46, verniz: 0.42, vernizAspero: 0.24, grao: [11, 0.17, 0.09, 0.2] })),
};
/* Fios de queijo entre a fatia puxada e as vizinhas. */
export function fiosDeQueijo() {
  const N = 13, S = 14, V = 7; const pos = new Float32Array(N * (S + 1) * V * 3), cs = new Float32Array(pos.length).fill(1), ix = []; const c = cor(0xf6d489); for (let i = 0; i < cs.length; i += 3) { cs[i] = c.r; cs[i + 1] = c.g; cs[i + 2] = c.b; }
  for (let n = 0; n < N; n++) for (let s = 0; s < S; s++) for (let v = 0; v < V; v++) { const o = n * (S + 1) * V, a = o + s * V + v, b = o + s * V + (v + 1) % V; ix.push(a, b, a + V, b, b + V, a + V); }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('color', new T.BufferAttribute(cs, 3)); g.setIndex(ix); const m = malha(g, mat('fio', () => material({ aspero: 0.3, verniz: 0.7, vernizAspero: 0.15, grao: [6, 0.03, 0.02, 0.02], brilho: 0xa06a18, forca: 0.22 }))); m.frustumCulled = false;
  const rnd = sorteio(77), f = Array.from({ length: N }, (_, i) => ({ lado: i % 2 ? 1 : -1, r: 0.35 + rnd() * 1.02, raio: 0.016 + rnd() * 0.022, limite: 0.55 + rnd() * 0.75, desvio: (rnd() - 0.5) * 0.12 }));
  /* d: vetor de deslocamento da fatia; ang: direção do meio da fatia */
  m.estica = (ang, dx, dy, dz) => { const L = Math.hypot(dx, dy, dz); m.visible = L > 0.02; if (!m.visible) return; f.forEach((q, n) => { const th = ang + q.lado * (FAT / 2 + 0.012), thf = ang + q.lado * (FAT / 2 - 0.02); const A = [q.r * Math.cos(th), 0.1, q.r * Math.sin(th)], B = [(q.r + q.desvio) * Math.cos(thf) + dx, 0.1 + dy, (q.r + q.desvio) * Math.sin(thf) + dz]; const t = L / q.limite, rompeu = t > 1, queda = (0.05 + 0.16 * L) * (1 - passo(0.7, 1, t) * 0.6);
    for (let s = 0; s <= S; s++) { let u = s / S; let fin = 1 - 0.72 * Math.sin(Math.PI * u) * passo(0, 0.9, t); if (rompeu) { const k = clamp(1 - (t - 1) * 2.2, 0.08, 1) * 0.42; const l = u < 0.5; u = l ? u * 2 * k : 1 - (1 - u) * 2 * k; fin = l ? 1 - s / S * 1.9 : 1 - (1 - s / S) * 1.9; fin = Math.max(0.12, fin); } const cai = rompeu ? (u < 0.5 ? u : 1 - u) * -0.35 : -queda * 4 * u * (1 - u); const px = lerp(A[0], B[0], u), py = Math.max(0.03, lerp(A[1], B[1], u) + cai), pz = lerp(A[2], B[2], u); const vx = B[0] - A[0], vz = B[2] - A[2], hh = Math.hypot(vx, vz) || 1; const nx = -vz / hh, nz = vx / hh, R = q.raio * fin;
      for (let v = 0; v < V; v++) { const an = v / V * TAU, o = ((n * (S + 1) + s) * V + v) * 3; pos[o] = px + nx * Math.cos(an) * R; pos[o + 1] = py + Math.sin(an) * R; pos[o + 2] = pz + nz * Math.cos(an) * R; } } }); g.attributes.position.needsUpdate = true; g.computeVertexNormals(); };
  return m;
}

/* ================= batata ================= */
const superE = (th, a, b, p = 5) => 1 / Math.pow(Math.abs(Math.cos(th) / a) ** p + Math.abs(Math.sin(th) / b) ** p, 1 / p);
function bandeja() {
  const perf = [[0, 0.05]]; for (let i = 1; i <= 8; i++) perf.push([i / 8 * 0.94, 0.05]); for (let i = 0; i <= 14; i++) perf.push([1 + i, 'd']); perf.push([1, 'b'], [2, 'b'], [3, 'b']); for (let i = 14; i >= 0; i--) perf.push([1 + i, 'f']); for (let i = 7; i >= 1; i--) perf.push([i / 8, 0]); perf.push([0, 0]);
  const at = (t, esp, th) => { const y = 0.64 * t, r = superE(th, 0.8 + 0.22 * t, 0.6 + 0.18 * t); return [r - esp, y]; };
  return malha(roda(180, perf, ([n, k], th) => { let r, y; if (k === 'd') { const t = (n - 1) / 14; [r, y] = at(Math.max(t, 0.08), 0.03, th); y = Math.max(y, 0.05); } else if (k === 'f') [r, y] = at((n - 1) / 14, 0, th); else if (k === 'b') { const a = n / 4 * Math.PI; [r, y] = at(1, 0.015 + 0.02 * Math.cos(a), th); y += 0.016 * Math.sin(a); } else { r = superE(th, 0.8, 0.6) * n; y = k; } return [r * Math.cos(th), y, r * Math.sin(th)]; },
    (c, [n, k], th, q) => { if (k === 'f') { mistura(c, 0xfff3df, 0xf2b21b, passo(0.28, 0.3, q[1]) * passo(0.52, 0.5, q[1])); } else mistura(c, 0xfff3df, 0xf6e2bf, k === 'd' ? 0.6 : 0.2); }), mat('papel', () => material({ aspero: 0.75, grao: [26, 0.012, 0.015, 0.04] })));
}
const altB = guarda.bind(null, 'altB', () => { /* altura do monte, alargada e amaciada para o cheddar pousar por cima */
  const G = 72, L = 1.2, H = new Float32Array(G * G).fill(0.4); for (const [x0, y0, z0, x1, y1, z1] of BATATAS) for (let s = 0; s <= 18; s++) { const t = s / 18, x = lerp(x0, x1, t), y = lerp(y0, y1, t), z = lerp(z0, z1, t); for (let i = 0; i < G; i++) for (let j = Math.max(0, Math.floor(((z - 0.2) / L + 1) * G / 2)); j < Math.min(G, ((z + 0.2) / L + 1) * G / 2); j++) { const d = Math.hypot((i / (G - 1) * 2 - 1) * L - x, (j / (G - 1) * 2 - 1) * L - z); if (d < 0.17) H[i * G + j] = Math.max(H[i * G + j], y + 0.075 - Math.max(0, d - 0.12) * 0.9); } }
  let A = H; for (let k = 0; k < 9; k++) { const B = new Float32Array(G * G); for (let i = 0; i < G; i++) for (let j = 0; j < G; j++) { let s = 0, n = 0; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) { const u = i + a, v = j + b; if (u >= 0 && v >= 0 && u < G && v < G) { s += A[u * G + v]; n++; } } B[i * G + j] = s / n; } A = B; }
  return (x, z) => { const u = clamp((x / L + 1) / 2) * (G - 1), v = clamp((z / L + 1) / 2) * (G - 1), i = Math.min(G - 2, Math.floor(u)), j = Math.min(G - 2, Math.floor(v)), a = u - i, b = v - j; return lerp(lerp(A[i * G + j], A[(i + 1) * G + j], a), lerp(A[i * G + j + 1], A[(i + 1) * G + j + 1], a), b); };
});
function fritas() {
  const g = grupo(bandeja()); const base = grade(14, 28, (u0, k) => { const i = Math.round(u0 * 14), u = [0, 0, 0.012, 0.035, 0.12, 0.24, 0.36, 0.5, 0.64, 0.76, 0.88, 0.965, 0.988, 1, 1][i]; const a = k * TAU, x = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.28, y = Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.28, f = i === 0 || i === 14 ? 0 : i === 1 || i === 13 ? 0.72 : i === 2 || i === 12 ? 0.92 : 1; return [(u - 0.5), y * 0.5 * f * (1 + 0.1 * Math.sin(u * 7)), x * 0.5 * f * (1 + 0.08 * Math.sin(u * 5 + 1))]; }, (c, u, k) => { mistura(c, 0xffffff, 0xd98f3c, passo(0.4, 0.5, Math.abs(u - 0.5)) * 0.75 + 0.12 * ruido(u * 9, k * 9, 1)); }, { fv: true });
  const X = new T.Vector3(1, 0, 0), itens = BATATAS.map((b, i) => { const A = new T.Vector3(b[0], b[1], b[2]), B = new T.Vector3(b[3], b[4], b[5]), d = B.clone().sub(A), L = d.length() + 0.13; return { p: A.add(B).multiplyScalar(0.5), q: new T.Quaternion().setFromUnitVectors(X, d.normalize()).multiply(new T.Quaternion().setFromAxisAngle(X, i * 1.7)), s: new T.Vector3(L, 0.125, 0.125), c: [0xffc648, 0xfbb52e, 0xffd870, 0xf2a52a][i % 4] }; });
  g.add(varios(base, mat('batata', () => material({ aspero: 0.55, verniz: 0.18, vernizAspero: 0.4, grao: [14, 0.13, 0.08, 0.1], brilho: 0x8a4a00, forca: 0.22 })), itens)); return g;
}
function cobre(tons, nome, seed, R, dy, zig) {
  const H = altB(); if (zig) { const n = 7; const linha = (t) => { const x = (t - 0.5) * 1.35, z = 0.42 * (1 - Math.abs(t - 0.5) * 0.7) * Math.sin(t * Math.PI * n + seed); return [x, H(x, z) + dy + 0.03, z]; }; return malha(tubo(260, 9, linha, (t) => 0.034 * (0.4 + Math.min(1, Math.sin(Math.PI * clamp(t, 0.002, 0.998)) * 6) * 0.6) * (1 + 0.15 * ruido(t * 30, seed, 1)), (c) => mistura(c, tons[0], tons[1], 0.5)), M[nome] || (avulso(nome), M[nome])); }
  const rnd = sorteio(seed), g = Array.from({ length: 11 }, (_, i) => [i * TAU / 11 + rnd() * 0.35, 0.1 + rnd() * 0.07, 0.08 + rnd() * 0.2]); const borda = (th) => superE(th, R, R * 0.74, 3) + 0.04 * nuvem(Math.cos(th) * 3, seed, Math.sin(th) * 3) + g.reduce((m, [a, w, l]) => { const d = Math.abs(((th - a + 9.42478) % TAU) - Math.PI) / w; return Math.max(m, d < 1 ? l * Math.sqrt(1 - d * d) : 0); }, 0);
  return malha(disco({ nT: 300, nR: 46, h: 0.09, aresta: 0.045, borda, topo: (x, z) => H(x, z) + dy - 0.02 + 0.012 * nuvem(x * 5, 1, z * 5), fundo: (x, z) => H(x, z) + dy - 0.03, cor: (c, n, l, th, q) => mistura(c, tons[0], tons[1], 0.5 + nuvem(q[0] * 4, q[1] * 4, q[2] * 4)) }), mat('creme', () => material({ aspero: 0.26, verniz: 0.85, vernizAspero: 0.1, grao: [5, 0.03, 0.03, 0.03], brilho: 0xa04a00, forca: 0.2 })));
}
function farofa() { const H = altB(), rnd = sorteio(12), l = [[], [], []]; for (let i = 0; i < 260; i++) { const a = rnd() * TAU, r = Math.sqrt(rnd()) * 0.62, x = r * Math.cos(a), z = r * 0.72 * Math.sin(a), k = i % 4 === 0 ? 0.045 : 0.014 + rnd() * 0.02; l[i % 3].push([x, H(x, z) + 0.085 + k * 0.35, z, rnd() * 6, rnd() * 6, rnd() * 6, k * 1.2, k * 0.8, k, i % 4 === 0 ? [0x8f2413, 0x6b170b, 0xc9805a][i % 3] : [0xe0a95a, 0xc98a3c, 0xf0c57e, 0xa8652a][i % 4]]); } avulso('bacon'); return grupo(...l.map((x, i) => varios(lasca(i + 20, 0.9), M.bacon, x))); }
/* ================= caixa ================= */
export function fazCaixa(L, H, tinta, papel, nomeLoja) {
  const desenha = (prop) => { const cv = document.createElement('canvas'); cv.width = 512; cv.height = 512; const x = cv.getContext('2d'); x.fillStyle = papel; x.fillRect(0, 0, 512, 512); x.fillStyle = tinta; x.textAlign = 'center'; x.textBaseline = 'middle'; const pal = String(nomeLoja || '').trim().split(/\s+/), ls = []; const alvo = Math.max(9, ...pal.map((w) => w.length)); for (const w of pal) { if (ls.length && `${ls[ls.length - 1]} ${w}`.length <= alvo) ls[ls.length - 1] += ` ${w}`; else ls.push(w); } while (ls.length > 3) ls.pop(); let tam = 120; const mede = () => { x.font = `700 ${tam}px Titulo, sans-serif`; return Math.max(...ls.map((l) => x.measureText(l).width)); }; while (tam > 26 && (mede() > 420 || tam * ls.length * 1.1 > prop * 440)) tam -= 4; ls.forEach((l, i) => x.fillText(l, 256, 256 + (i - (ls.length - 1) / 2) * tam * 1.1)); const tx = new T.CanvasTexture(cv); tx.colorSpace = T.SRGBColorSpace; tx.anisotropy = 4; return tx; }; const tx = desenha(Math.min(1, H / L)), txT = desenha(1);
  const liso = new T.MeshStandardMaterial({ color: papel, roughness: 0.8, side: T.DoubleSide, emissive: papel, emissiveIntensity: 0.16 }), marca = new T.MeshStandardMaterial({ map: tx, roughness: 0.8, emissive: 0xffffff, emissiveMap: tx, emissiveIntensity: 0.16 }); const e = 0.03; const g = new T.Group(); const pain = (w, h, frente) => { const m = new T.Mesh(new T.BoxGeometry(w, h, e), [liso, liso, liso, liso, frente ? marca : liso, liso]); m.castShadow = m.receiveShadow = true; m.position.y = h / 2; const p = new T.Group(); p.add(m); return p; };
  const fundo = new T.Mesh(new T.BoxGeometry(L, e, L), liso); fundo.position.y = e / 2; fundo.receiveShadow = true; g.add(fundo); const par = []; for (let i = 0; i < 4; i++) { const eixo = new T.Group(); eixo.rotation.y = i * Math.PI / 2; const p = pain(L, H, true); const m = p.children[0]; if (H < L) { m.material = [liso, liso, liso, liso, marca.clone(), liso]; const t2 = tx.clone(); t2.repeat.set(1, H / L); t2.offset.set(0, (1 - H / L) / 2); t2.needsUpdate = true; m.material[4].map = m.material[4].emissiveMap = t2; } p.position.z = L / 2 - e / 2; eixo.add(p); g.add(eixo); par.push(p); }
  const tampa = pain(L, L, true); { const m = tampa.children[0], t = marca.clone(); t.map = t.emissiveMap = txT; m.material = [liso, liso, liso, liso, t, liso]; } tampa.position.set(0, H, -L / 2 + e / 2); g.add(tampa); g.fecha = (a, b) => { par.forEach((p, i) => { p.rotation.x = (1 - clamp(a * 1.45 - i * 0.15)) * Math.PI / 2; }); tampa.visible = a > 0.9; tampa.rotation.x = lerp(-0.35, Math.PI / 2, b); }; g.fecha(0, 0); return g;
}
export { FAT, RP, alturaPizza, altB, fritas, cobre, farofa, clona, guarda, grupo, mat, fios, anel, rodelaTomate, picle, folha, quadrado, superE, MATP, ovo as fazOvo, M as MATERIAIS };
