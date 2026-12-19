import * as THREE from 'three';
import { add, boxG, cylG, coneG, sphG, cm, M } from './models';

/* =====================================================================
   Декор обучающей карты (процедурный, без GLB): ладья (ladya.ts),
   обломки досок, бочки и мешки на берегу, временный лагерь на месте будущей градницы.
   ===================================================================== */

/** Ладья — см. ladya.ts (отдельный файл: корпус внахлёст, щиты с узорами, вёсла, резной конь) */
export { makeLadya, LADYA_WATERLINE } from './ladya';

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
