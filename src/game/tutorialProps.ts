import * as THREE from 'three';
import { add, boxG, cylG, coneG, sphG, cm, M } from './models';

/* =====================================================================
   Декор обучающей карты (процедурный, без GLB): древнеславянская весельная ладья,
   обломки досок, бочки и мешки на берегу, временный лагерь на месте будущей градницы.
   ===================================================================== */

/** профиль корпуса ладьи в сечении s ∈ [−1 (корма) … +1 (нос)] */
function hull(s: number) {
  const a = Math.abs(s);
  const half = 1.55 * Math.pow(Math.max(0.02, 1 - Math.pow(a, 2.6)), 0.55);
  const sheer = 1.1 + 1.55 * Math.pow(a, 3.2) * (s > 0 ? 1.12 : 0.82);
  const keel = 0.22 + 0.9 * Math.pow(a, 3);
  return { half, sheer, keel };
}

/** Ладья: длина вдоль оси X (нос — в +X), ≈ 12 ед. Борта подняты к носу и корме, по бортам — щиты, на носу — резная голова коня, вёсла, свёрнутый парус. */
export function makeLadya(): THREE.Group {
  const g = new THREE.Group();
  const L = 6.2, N = 30, MC = 12;
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const cA = new THREE.Color(0x7d5632), cB = new THREE.Color(0x5f3f20);
  for (let i = 0; i <= N; i++) {
    const s = (i / N) * 2 - 1, { half, sheer, keel } = hull(s);
    for (let j = 0; j <= MC; j++) {
      const th = (j / MC) * Math.PI, t = Math.pow(Math.sin(th), 0.75);
      pos.push(s * L, keel + (sheer - keel) * (1 - t), Math.cos(th) * half);
      const c = Math.floor((j / MC) * 11) % 2 ? cA : cB; col.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < MC; j++) {
    const a = i * (MC + 1) + j, b = a + 1, c = a + MC + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx); geo.computeVertexNormals();
  const hullMesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, side: THREE.DoubleSide, flatShading: true }));
  hullMesh.castShadow = true; hullMesh.receiveShadow = true; g.add(hullMesh);
  // дно внутри и скамьи-банки
  add(g, boxG(L * 1.5, 0.08, 1.7), M.plank, -0.2, 0.62, 0);
  for (let k = -3; k <= 3; k++) { const x = k * 1.45 - 0.2, h = hull(x / L); add(g, boxG(0.22, 0.14, h.half * 1.8), M.wood, x, 1.02, 0); }
  // щиты по бортам
  const shieldCols = [0xb3302a, 0xd9b44a, 0xe6dcc0, 0x2f5f8a];
  for (let k = 0; k < 8; k++) {
    const s = -0.78 + k * 0.2, h = hull(s), x = s * L;
    for (const side of [-1, 1]) {
      const sh = add(g, cylG(0.46, 0.46, 0.06, 12), cm(shieldCols[(k + (side > 0 ? 1 : 0)) % 4], 0.8), x, h.sheer - 0.32, side * (h.half * 0.9 + 0.1), Math.PI / 2, 0, 0);
      sh.rotation.x = Math.PI / 2;
      add(g, sphG(0.1, 0), M.iron, x, h.sheer - 0.32, side * (h.half * 0.9 + 0.16));
    }
  }
  // вёсла: часть торчит за борт, часть сложена внутри
  for (let k = 0; k < 5; k++) {
    const s = -0.55 + k * 0.28, h = hull(s), x = s * L;
    for (const side of [-1, 1]) {
      const o = new THREE.Group();
      add(o, cylG(0.045, 0.05, 4.4, 5), M.wood, 0, 0, 0);
      add(o, boxG(0.55, 0.05, 0.22), M.wood, 0, -2.1, 0).rotation.y = 0.0;
      o.position.set(x, h.sheer + 0.05, side * (h.half + 0.35));
      o.rotation.set(side * 0.35, 0, k % 2 ? 0.55 : -0.5); // лежат наклонно: рукоять внутри, лопасть снаружи
      o.rotation.x = side * 1.15; o.rotation.z = 0.12 * (k % 3 - 1);
      g.add(o);
    }
  }
  // резной нос — голова коня, и невысокий загнутый хвост на корме
  const bow = hull(1), st = hull(-1);
  add(g, cylG(0.13, 0.17, 1.5, 6), M.dark, L * 0.995, bow.sheer + 0.45, 0, 0, 0, -0.35);
  add(g, sphG(0.34, 1), M.dark, L * 1.045, bow.sheer + 1.2, 0);
  add(g, coneG(0.2, 0.62, 6), M.dark, L * 1.14, bow.sheer + 1.05, 0, 0, 0, -Math.PI / 2 - 0.25);
  add(g, coneG(0.1, 0.34, 5), M.gold, L * 1.06, bow.sheer + 1.62, 0.12, 0, 0, 0.25);
  add(g, coneG(0.1, 0.34, 5), M.gold, L * 1.06, bow.sheer + 1.62, -0.12, 0, 0, 0.25);
  add(g, cylG(0.1, 0.14, 1.2, 6), M.dark, -L * 0.995, st.sheer + 0.3, 0, 0, 0, 0.4);
  add(g, sphG(0.22, 1), M.dark, -L * 1.06, st.sheer + 0.95, 0);
  // мачта и свёрнутый парус на райне
  add(g, cylG(0.09, 0.13, 6.4, 6), M.wood, 0.9, 3.5, 0);
  add(g, cylG(0.06, 0.06, 4.6, 6), M.wood, 0.9, 5.7, 0, Math.PI / 2, 0, 0);
  add(g, cylG(0.19, 0.19, 4.2, 8), cm(0xcdbf9a, 0.95), 0.9, 5.45, 0, Math.PI / 2, 0, 0);
  // ящики и сорванный груз
  add(g, boxG(0.8, 0.6, 0.7), M.plank, -2.6, 0.95, 0.35, 0, 0.3, 0);
  add(g, cylG(0.34, 0.34, 0.7, 8), M.wood, -3.4, 0.98, -0.45);
  add(g, boxG(0.6, 0.4, 0.8), cm(0x8a7a5a, 0.95), 2.8, 0.82, -0.3, 0, -0.4, 0);
  return g;
}

/** обломок доски / бревнышка: лежит на песке */
export function makePlank(len: number, thick = 0.09): THREE.Mesh {
  const m = new THREE.Mesh(boxG(len, thick, 0.2 + Math.random() * 0.12), M.plank);
  m.castShadow = true; m.receiveShadow = true; return m;
}
export function makeBarrel(): THREE.Group {
  const g = new THREE.Group();
  add(g, cylG(0.34, 0.3, 0.72, 9), M.wood, 0, 0.36, 0);
  add(g, cylG(0.355, 0.355, 0.05, 9), M.iron, 0, 0.18, 0); add(g, cylG(0.355, 0.355, 0.05, 9), M.iron, 0, 0.56, 0);
  return g;
}
export function makeSack(): THREE.Mesh {
  const m = new THREE.Mesh(sphG(0.32, 1), cm(0xb9a67a, 0.95)); m.scale.set(1, 0.8, 0.85); m.castShadow = true; return m;
}

/** Временный лагерь переселенцев на месте будущей градницы: кострище, ящики, мешки, стопка брёвен, навес. Возвращает также пламя (для мерцания). */
export function makeCamp(): { group: THREE.Group; flames: THREE.Mesh[] } {
  const g = new THREE.Group(), flames: THREE.Mesh[] = [];
  for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; add(g, sphG(0.26, 0), cm(0x7a7d84, 0.95), Math.cos(a) * 0.95, 0.15, Math.sin(a) * 0.95).scale.set(1, 0.7, 1); }
  for (let i = 0; i < 4; i++) { const a = i * 0.8 + 0.3; add(g, cylG(0.07, 0.08, 1.3, 5), M.dark, Math.cos(a) * 0.2, 0.2, Math.sin(a) * 0.2, 0, a, Math.PI / 2 - 0.25); }
  for (const [s, h, x] of [[0.34, 0.9, 0], [0.24, 0.6, 0.15], [0.22, 0.65, -0.15]] as [number, number, number][]) {
    const f = add(g, coneG(s, h, 6), M.fire, x, 0.55, 0); f.castShadow = false; flames.push(f);
  }
  const light = new THREE.PointLight(0xff9a40, 1.4, 14, 1.6); light.position.set(0, 1.1, 0); g.add(light); light.userData.flicker = true;
  add(g, boxG(1.2, 0.9, 1.0), M.plank, 3.4, 0.45, -1.2, 0, 0.35, 0); add(g, boxG(1.0, 0.8, 0.9), M.plank, 4.4, 0.4, -0.2, 0, -0.2, 0); add(g, boxG(0.9, 0.7, 0.9), M.plank, 3.9, 1.2, -0.7, 0, 0.7, 0);
  for (const [x, z] of [[2.6, 1.8], [3.2, 2.4], [-3.4, 1.6], [-3.9, 2.1]]) { const s = new THREE.Mesh(sphG(0.34, 1), cm(0xb9a67a, 0.95)); s.scale.set(1, 0.85, 0.9); s.position.set(x, 0.28, z); s.castShadow = true; g.add(s); }
  for (let i = 0; i < 6; i++) add(g, cylG(0.18, 0.18, 2.4, 7), M.log, -3.5, 0.2 + Math.floor(i / 3) * 0.32, -2.2 + (i % 3) * 0.38 - (Math.floor(i / 3)) * 0.19, Math.PI / 2, 0.2, 0);
  // навес на двух шестах
  add(g, cylG(0.08, 0.1, 2.2, 6), M.dark, -3.2, 1.1, 4.2); add(g, cylG(0.08, 0.1, 1.8, 6), M.dark, -0.8, 0.9, 4.4);
  const tarp = add(g, boxG(3.0, 0.06, 2.4), cm(0x9a8a62, 0.95), -2.0, 1.85, 3.4, 0.42, 0.05, 0.0); tarp.rotation.x = 0.35;
  return { group: g, flames };
}
