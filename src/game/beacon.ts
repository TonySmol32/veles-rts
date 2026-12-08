import * as THREE from 'three';

/* =====================================================================
   «Сигнальный огонь» — жаровня на шесте над крышей дозорной башни.
   Появляется, когда изучено улучшение «Сигнальный огонь». В покое — тёмная жаровня с поленьями;
   когда враги вступают на наши земли — вспыхивает пламя (плавно разгорается, мерцает, ярко светится).
   Геометрии и текстуры общие; ни одного PointLight — только спрайты с аддитивным смешиванием.
   ===================================================================== */

let flameTex: THREE.CanvasTexture | null = null, glowTex: THREE.CanvasTexture | null = null;
let poleGeo: THREE.CylinderGeometry | null = null, bowlGeo: THREE.CylinderGeometry, logGeo: THREE.CylinderGeometry;
let poleMat: THREE.MeshLambertMaterial, ironMat: THREE.MeshLambertMaterial, logMat: THREE.MeshLambertMaterial;

function flameTexture() {
  if (flameTex) return flameTex;
  const cv = document.createElement('canvas'); cv.width = 64; cv.height = 128;
  const c = cv.getContext('2d')!;
  // язык пламени: широкое основание, острая вершина, светлое ядро и тёмно-красные края
  c.beginPath(); c.moveTo(32, 4); c.bezierCurveTo(40, 38, 62, 62, 52, 98); c.bezierCurveTo(46, 118, 18, 118, 12, 98); c.bezierCurveTo(2, 62, 24, 38, 32, 4); c.closePath();
  const g = c.createRadialGradient(32, 96, 2, 32, 82, 56);
  g.addColorStop(0, 'rgba(255,252,220,1)'); g.addColorStop(0.28, 'rgba(255,208,84,0.97)'); g.addColorStop(0.62, 'rgba(255,112,28,0.8)'); g.addColorStop(1, 'rgba(190,36,10,0)');
  c.fillStyle = g; c.fill();
  flameTex = new THREE.CanvasTexture(cv); flameTex.colorSpace = THREE.SRGBColorSpace;
  return flameTex;
}
function glowTexture() {
  if (glowTex) return glowTex;
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d')!;
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,190,100,1)'); g.addColorStop(0.35, 'rgba(255,130,40,0.45)'); g.addColorStop(1, 'rgba(255,90,20,0)');
  c.fillStyle = g; c.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(cv); glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}
function shared() {
  if (poleGeo) return;
  poleGeo = new THREE.CylinderGeometry(0.07, 0.09, 1.3, 6);
  bowlGeo = new THREE.CylinderGeometry(0.46, 0.2, 0.34, 10, 1, true);
  logGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.7, 5);
  poleMat = new THREE.MeshLambertMaterial({ color: 0x4a3524 });
  ironMat = new THREE.MeshLambertMaterial({ color: 0x2c2f33, side: THREE.DoubleSide });
  logMat = new THREE.MeshLambertMaterial({ color: 0x3a2a1c });
}

interface BeaconState { k: number; ph: number; flames: THREE.Sprite[]; glow: THREE.Sprite }

/** Жаровня на шесте. Начало координат — основание шеста (там, где он выходит из крыши). */
export function makeBeacon(): THREE.Group {
  shared();
  const g = new THREE.Group();
  const pole = new THREE.Mesh(poleGeo!, poleMat); pole.position.y = 0.65; g.add(pole);
  const bowl = new THREE.Mesh(bowlGeo, ironMat); bowl.position.y = 1.4; g.add(bowl);
  for (let i = 0; i < 3; i++) {
    const log = new THREE.Mesh(logGeo, logMat);
    log.position.set(0, 1.5, 0); log.rotation.set(Math.PI / 2 - 0.5, ((i * Math.PI) / 3) * 2, 0); g.add(log);
  }
  // у каждой жаровни свои материалы пламени (прозрачность разгорания у башен разная)
  const flames: THREE.Sprite[] = [];
  for (let i = 0; i < 3; i++) {
    const mat = new THREE.SpriteMaterial({ map: flameTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: i === 0 ? 0xffffff : 0xffc080, opacity: 0 });
    const s = new THREE.Sprite(mat); s.position.set((i - 1) * 0.16, 1.5, 0); s.renderOrder = 6; s.visible = false; g.add(s); flames.push(s);
  }
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
  glow.position.set(0, 1.9, 0); glow.renderOrder = 5; glow.visible = false; g.add(glow);
  g.traverse(o => { o.castShadow = false; o.receiveShadow = false; });
  g.userData.beacon = { k: 0, ph: Math.random() * 100, flames, glow } as BeaconState;
  return g;
}

/** Покадровая анимация: lit — огонь должен гореть (враги на нашей земле). Возвращает true, пока пламя видно. */
export function updateBeacon(g: THREE.Group, t: number, dt: number, lit: boolean): boolean {
  const st = g.userData.beacon as BeaconState;
  st.k += ((lit ? 1 : 0) - st.k) * Math.min(1, dt * (lit ? 2.6 : 1.4));
  const on = st.k > 0.02, ph = st.ph, k = st.k;
  const fl = 0.9 + 0.1 * Math.sin(t * 13 + ph) + 0.06 * Math.sin(t * 27.3 + ph * 2);
  for (let i = 0; i < st.flames.length; i++) {
    const s = st.flames[i]; s.visible = on;
    const w = [1.0, 0.7, 0.6][i], h = [1.55, 1.15, 0.95][i], f = fl + 0.12 * Math.sin(t * (9 + i * 4.1) + ph + i);
    s.scale.set(w * k * (0.95 + 0.08 * Math.sin(t * 17 + i * 2 + ph)), h * k * f, 1);
    s.position.x = (i - 1) * 0.2 * k + Math.sin(t * 8 + i + ph) * 0.05;
    s.position.y = 1.5 + s.scale.y * 0.5 - 0.12;
    (s.material as THREE.SpriteMaterial).opacity = Math.min(1, k * 1.3);
  }
  st.glow.visible = on;
  const gs = (3.4 + Math.sin(t * 6 + ph) * 0.35) * k; st.glow.scale.set(gs, gs, 1);
  st.glow.position.y = 1.9 + k * 0.3;
  (st.glow.material as THREE.SpriteMaterial).opacity = 0.55 * k;
  return on;
}
