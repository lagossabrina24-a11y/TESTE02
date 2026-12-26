/* Luz de estúdio: caixas de luz grandes refletidas no verniz, uma luz
   principal com sombra suave e um chão que só recebe sombra. */
import { T } from './base3d.js';
export function estudio(r) {
  r.outputColorSpace = T.SRGBColorSpace; r.toneMapping = T.ACESFilmicToneMapping; r.toneMappingExposure = 1.12; r.shadowMap.enabled = true; r.shadowMap.type = T.PCFSoftShadowMap; r.setClearColor(0, 0);
  const sala = new T.Scene(); sala.background = new T.Color(0x2b2724); const caixa = (w, h, x, y, z, i, c = 0xffffff) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(c).multiplyScalar(i), side: T.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0.5, 0); sala.add(m); };
  caixa(7, 5, -6, 6, 5, 7.5, 0xfff3e2); caixa(3, 8, 8, 3, 1.5, 4.6, 0xfff8f0); caixa(8, 3, 1, 9, -4, 5, 0xffffff); caixa(5, 4, -7, 2.5, -6, 3.2, 0xffe2c4); caixa(16, 16, 0, -6, 0, 0.5, 0xffe9d2); caixa(4, 1, 2, 1.2, 9, 2.2);
  const pm = new T.PMREMGenerator(r), env = pm.fromScene(sala, 0.025).texture; pm.dispose();
  const cena = new T.Scene(); cena.environment = env; cena.environmentIntensity = 0.62;
  const sol = new T.DirectionalLight(0xfff0dc, 2.5); sol.position.set(-3.6, 6.2, 4.4); sol.castShadow = true; sol.shadow.mapSize.set(1536, 1536); const s = sol.shadow.camera; s.left = s.bottom = -3.2; s.right = s.top = 3.6; s.near = 1; s.far = 18; sol.shadow.bias = -0.0006; sol.shadow.normalBias = 0.018; sol.shadow.radius = 6; cena.add(sol, sol.target); sol.target.position.y = 0.9;
  const contra = new T.DirectionalLight(0xffe0c0, 1.1); contra.position.set(4, 3, -4.5); cena.add(contra);
  const chao = new T.Mesh(new T.PlaneGeometry(40, 40), new T.ShadowMaterial({ opacity: 0.3, color: 0x140404 })); chao.rotation.x = -Math.PI / 2; chao.position.y = -0.002; chao.receiveShadow = true; cena.add(chao);
  /* sombra de contato, desenhada por código */
  const cv = document.createElement('canvas'); cv.width = cv.height = 128; const g = cv.getContext('2d'), d = g.createRadialGradient(64, 64, 18, 64, 64, 63); d.addColorStop(0, 'rgba(20,4,4,.85)'); d.addColorStop(0.55, 'rgba(20,4,4,.38)'); d.addColorStop(1, 'rgba(20,4,4,0)'); g.fillStyle = d; g.fillRect(0, 0, 128, 128);
  const contato = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({ map: new T.CanvasTexture(cv), transparent: true, depthWrite: false, toneMapped: false })); contato.rotation.x = -Math.PI / 2; contato.position.y = 0.001; contato.scale.setScalar(3.3); contato.renderOrder = -1; cena.add(contato);
  return { cena, sol, chao, contato, env };
}
