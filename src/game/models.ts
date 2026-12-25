import * as THREE from 'three';
import { rng } from './util';
import type { Rig } from './rig';
import { toneColor } from './palette';

/* ---------- текстуры (рисуются процедурно, «рукописный» стиль) ---------- */
function canvasTex(size: number, draw: (c: CanvasRenderingContext2D, s: number) => void) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  draw(cv.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const R = rng(77);
export const logTex = canvasTex(128, (c, s) => {
  c.fillStyle = '#c28a52'; c.fillRect(0, 0, s, s);
  for (let y = 0; y < s; y += 16) {
    const g = c.createLinearGradient(0, y, 0, y + 16);
    g.addColorStop(0, '#d9a468'); g.addColorStop(0.5, '#b57a43'); g.addColorStop(1, '#6e4624');
    c.fillStyle = g; c.fillRect(0, y, s, 15);
    c.fillStyle = 'rgba(60,30,10,.35)';
    for (let i = 0; i < 6; i++) c.fillRect(R() * s, y + 2 + R() * 10, 8 + R() * 20, 1);
  }
});
export const plankTex = canvasTex(128, (c, s) => {
  for (let x = 0; x < s; x += 16) {
    c.fillStyle = `hsl(${28 + R() * 6},${40 + R() * 10}%,${42 + R() * 10}%)`; c.fillRect(x, 0, 15, s);
    c.fillStyle = 'rgba(40,20,5,.4)'; c.fillRect(x + 15, 0, 1, s);
    c.fillStyle = 'rgba(40,20,5,.2)';
    for (let i = 0; i < 5; i++) c.fillRect(x + R() * 14, R() * s, 1, 10 + R() * 20);
  }
});
export const thatchTex = canvasTex(128, (c, s) => {
  c.fillStyle = '#c9a04a'; c.fillRect(0, 0, s, s);
  for (let i = 0; i < 420; i++) {
    c.strokeStyle = `hsl(${38 + R() * 12},${55 + R() * 20}%,${38 + R() * 28}%)`;
    c.lineWidth = 1 + R() * 1.5;
    const x = R() * s, y = R() * s;
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + (R() - 0.5) * 4, y + 8 + R() * 14); c.stroke();
  }
  c.fillStyle = 'rgba(70,40,10,.25)';
  for (let y = 0; y < s; y += 22) c.fillRect(0, y, s, 2);
});
export const shingleTex = canvasTex(128, (c, s) => {
  c.fillStyle = '#7b3a28'; c.fillRect(0, 0, s, s);
  for (let r = 0; r < 8; r++) for (let x = -8; x < s; x += 16) {
    c.fillStyle = `hsl(${12 + R() * 8},${45 + R() * 12}%,${28 + R() * 12}%)`;
    c.beginPath(); c.arc(x + 8 + (r % 2) * 8, r * 16 + 6, 9, 0, Math.PI); c.lineTo(x + 17 + (r % 2) * 8, r * 16); c.lineTo(x - 1 + (r % 2) * 8, r * 16); c.fill();
  }
});
export const stoneTex = canvasTex(128, (c, s) => {
  c.fillStyle = '#8c929a'; c.fillRect(0, 0, s, s);
  for (let r = 0; r < 4; r++) for (let x = 0; x < 4; x++) {
    c.fillStyle = `hsl(215,${6 + R() * 8}%,${48 + R() * 20}%)`;
    c.fillRect(x * 32 + (r % 2) * 16 - 16, r * 32, 30, 30);
  }
});

/* ---------- материалы ---------- */
const matCache = new Map<string, THREE.MeshStandardMaterial>();
/** Материал из цвета. Обычные цвета приводятся к общему тону мира (см. palette.ts);
 *  светящиеся (emissive) — огонь, руны, кристаллы — остаются яркими. */
export function cm(color: number | string, rough = 0.85, emissive?: number, ei = 0): THREE.MeshStandardMaterial {
  const key = `${color}|${rough}|${emissive}|${ei}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: emissive !== undefined ? new THREE.Color(color) : toneColor(color), roughness: rough, metalness: 0.02, flatShading: true });
    if (emissive !== undefined) { m.emissive = new THREE.Color(emissive); m.emissiveIntensity = ei; }
    matCache.set(key, m);
  }
  return m;
}
/** множитель в линейном пространстве — чтобы текстуры построек не светились ярче GLB-моделей */
const lin = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b);
const tm = (map: THREE.Texture, color: THREE.Color = lin(1, 1, 1), rough = 0.9) => new THREE.MeshStandardMaterial({ map, color, roughness: rough, flatShading: true });
export const M = {
  log: tm(logTex, lin(0.5, 0.42, 0.34)), plank: tm(plankTex, lin(0.6, 0.54, 0.5)), thatch: tm(thatchTex, lin(0.52, 0.47, 0.42)), shingle: tm(shingleTex, lin(0.85, 0.85, 0.85)), stone: tm(stoneTex, lin(0.55, 0.54, 0.52)),
  dark: cm(0x4a2f1a), wood: cm(0x8a5a30), stoneDk: cm(0x5d636c), iron: cm(0x6b7480, 0.5), gold: cm(0xe0b04a, 0.45), red: cm(0xb3302a), white: cm(0xeee6d4),
  win: new THREE.MeshStandardMaterial({ color: 0x2a1c10, emissive: 0xffb347, emissiveIntensity: 0.25, flatShading: true }),
  fire: new THREE.MeshBasicMaterial({ color: 0xff9a2a }),
  rune: new THREE.MeshBasicMaterial({ color: 0x6fd8ff }),
  soil: cm(0x4b3322, 1), hay: cm(0xd6b856), green: cm(0x4f8a35), cloth: cm(0xa8302a, 0.9),
};
(M.thatch as any).side = THREE.DoubleSide;

/* ---------- геометрия ---------- */
const geoCache = new Map<string, THREE.BufferGeometry>();
export function boxG(w: number, h: number, d: number) {
  const k = `b${w.toFixed(2)}_${h.toFixed(2)}_${d.toFixed(2)}`;
  let g = geoCache.get(k);
  if (!g) {
    const b = new THREE.BoxGeometry(w, h, d);
    const uv = b.attributes.uv as THREE.BufferAttribute;
    const sc = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) { const n = f * 4 + i; uv.setXY(n, uv.getX(n) * sc[f][0] / 2.5, uv.getY(n) * sc[f][1] / 2.5); }
    geoCache.set(k, b); g = b;
  }
  return g;
}
export function cylG(rt: number, rb: number, h: number, seg = 7) {
  const k = `c${rt.toFixed(2)}_${rb.toFixed(2)}_${h.toFixed(2)}_${seg}`;
  let g = geoCache.get(k);
  if (!g) { g = new THREE.CylinderGeometry(rt, rb, h, seg); geoCache.set(k, g); }
  return g;
}
export function sphG(r: number, detail = 1) {
  const k = `s${r.toFixed(2)}_${detail}`;
  let g = geoCache.get(k);
  if (!g) { g = new THREE.IcosahedronGeometry(r, detail); geoCache.set(k, g); }
  return g;
}
export function coneG(r: number, h: number, seg = 7) {
  const k = `n${r.toFixed(2)}_${h.toFixed(2)}_${seg}`;
  let g = geoCache.get(k);
  if (!g) { g = new THREE.ConeGeometry(r, h, seg); geoCache.set(k, g); }
  return g;
}
export function prismG(w: number, h: number, d: number) {
  const k = `p${w.toFixed(2)}_${h.toFixed(2)}_${d.toFixed(2)}`;
  let g = geoCache.get(k);
  if (!g) {
    const s = new THREE.Shape();
    s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(0, h); s.closePath();
    const e = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false });
    e.translate(0, 0, -d / 2);
    const uv = e.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.4, uv.getY(i) * 0.4);
    geoCache.set(k, e); g = e;
  }
  return g;
}
export function add(parent: THREE.Object3D, g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z); o.rotation.set(rx, ry, rz);
  o.castShadow = true; o.receiveShadow = true;
  parent.add(o);
  return o;
}

/* ---------- люди ---------- */
export interface Parts {
  root: THREE.Group; body: THREE.Group; head: THREE.Object3D; armL: THREE.Group; armR: THREE.Group; legL: THREE.Group; legR: THREE.Group;
  rig?: Rig; carry?: THREE.Group; legs4?: THREE.Group[]; tail?: THREE.Object3D; tool?: string; skirt?: THREE.Object3D; quad?: boolean; glow?: THREE.Object3D;
  /** уровень детализации (0 — полный, 1 — тело ~700 тр. без аксессуаров, 2 — спрайт); есть только у людей на скелете */
  setLod?: (level: number) => void;
  /** отсечение по кадру (только скелетные тела): 0 — рисуется везде, 1 — только в карту теней, 2 — не рисуется */
  setCull?: (mode: number) => void;
  /** включить / выключить отбрасывание тени моделью (юнит вне зоны карты теней) */
  setShadow?: (on: boolean) => void;
}
export interface HumanOpts {
  shirt: string; pants: string; skin?: string; hat?: string; hatKind?: string; tool?: string; female?: boolean; beard?: string; hair?: string;
  armor?: boolean; combat?: boolean; keepClothes?: boolean; seed?: number; shield?: string; cloak?: string; trim?: string; scale?: number; apron?: string; quiver?: boolean; chunky?: number;
}
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export function buildTool(kind: string, hand: THREE.Group) {
  const a = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => add(hand, g, m, x, y, z, rx, ry, rz);
  switch (kind) {
    case 'axe': a(cylG(0.035, 0.035, 1.0, 5), M.wood, 0, 0.2, 0.1, 0.2); // лезвие смотрит ВПЕРЁД (по +z): обух на верхушке рукояти, клин лезвия и светлая режущая кромка впереди
      a(boxG(0.075, 0.17, 0.11), M.iron, 0, 0.62, 0.17, 0.2);
      a(boxG(0.04, 0.3, 0.26), M.iron, 0, 0.62, 0.31, 0.2);
      a(boxG(0.014, 0.33, 0.035), cm(0xd5dce4, 0.3), 0, 0.62, 0.45, 0.2); break;
    case 'pick': a(cylG(0.035, 0.035, 0.95, 5), M.wood, 0, 0.2, 0.1, 0.2); a(boxG(0.6, 0.09, 0.07), M.iron, 0, 0.66, 0.2, 0.2); break;
    case 'hammer': a(cylG(0.035, 0.035, 0.6, 5), M.wood, 0, 0.1, 0.1, 0.2); a(boxG(0.15, 0.15, 0.32), M.iron, 0, 0.42, 0.2, 0.2); a(boxG(0.17, 0.17, 0.035), cm(0xaab2bc, 0.4), 0, 0.42, 0.37, 0.2); break;
    case 'spear': a(cylG(0.03, 0.03, 2.3, 5), M.wood, 0, 0.55, 0.15); a(coneG(0.07, 0.3, 4), M.iron, 0, 1.8, 0.15); break;
    case 'sword': a(boxG(0.07, 0.85, 0.02), cm(0xcdd6e0, 0.3), 0, 0.5, 0.1); a(boxG(0.28, 0.05, 0.05), M.gold, 0, 0.1, 0.1); break;
    case 'bigsword': a(boxG(0.12, 1.3, 0.03), cm(0xdde5ee, 0.25), 0, 0.7, 0.1); a(boxG(0.4, 0.07, 0.07), M.gold, 0, 0.1, 0.1); break;
    case 'bow': { const t = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.03, 4, 10, Math.PI), M.wood); t.rotation.set(0, Math.PI / 2, Math.PI / 2); t.position.set(0, 0.15, 0.2); t.castShadow = true; hand.add(t); a(cylG(0.006, 0.006, 1.0, 3), M.white, 0, 0.15, 0.2); break; }
    case 'basket': a(cylG(0.2, 0.15, 0.22, 8), cm(0xa8783a), 0, -0.05, 0.12); break;
    case 'rod': a(cylG(0.02, 0.02, 1.7, 4), M.wood, 0, 0.5, 0.5, 1.0); a(cylG(0.004, 0.004, 0.9, 3), M.white, 0, 0.6, 1.2, 0.2); break;
    case 'staff': a(cylG(0.035, 0.045, 1.9, 5), M.wood, 0, 0.45, 0.1); a(sphG(0.1, 1), cm(0x9fe3ff, 0.3, 0x3aaaff, 0.9), 0, 1.45, 0.1); a(cylG(0.015, 0.02, 0.4, 4), M.wood, 0.14, 1.4, 0.1, 0, 0, -0.7); a(cylG(0.015, 0.02, 0.4, 4), M.wood, -0.14, 1.4, 0.1, 0, 0, 0.7); break;
    case 'fork': a(cylG(0.03, 0.03, 1.5, 5), M.wood, 0, 0.35, 0.1); for (const x of [-0.1, 0, 0.1]) a(cylG(0.012, 0.012, 0.3, 3), M.iron, x, 1.2, 0.1); a(boxG(0.22, 0.03, 0.03), M.iron, 0, 1.08, 0.1); break;
    case 'sack': a(sphG(0.2, 1), cm(0xb89a60), 0, -0.1, 0.15); break;
    case 'torch': { // факел: древко, просмоленная «голова» и огонь (flame — для мерцания, см. Rig.step)
      a(cylG(0.03, 0.035, 0.78, 5), M.wood, 0, 0.3, 0.1); a(cylG(0.07, 0.05, 0.2, 6), cm(0x1c1410), 0, 0.72, 0.1);
      const fl = a(coneG(0.1, 0.38, 6), cm(0xffa030, 0.5, 0xff7a10, 1.6), 0, 0.98, 0.1); fl.castShadow = false; hand.userData.flame = fl;
      const fl2 = a(coneG(0.06, 0.26, 5), cm(0xffe08a, 0.5, 0xffd060, 2.0), 0, 0.95, 0.1); fl2.castShadow = false; break; }
    case 'bucket': { // ведро с водой
      a(cylG(0.15, 0.115, 0.24, 9), M.wood, 0, 0.0, 0.2); a(cylG(0.157, 0.157, 0.03, 9), M.iron, 0, 0.08, 0.2); a(cylG(0.125, 0.125, 0.03, 9), M.iron, 0, -0.07, 0.2);
      a(cylG(0.135, 0.135, 0.01, 9), cm(0x4fa8e8, 0.2, 0x2a78c0, 0.5), 0, 0.1, 0.2); a(new THREE.TorusGeometry(0.15, 0.008, 4, 10, Math.PI), M.iron, 0, 0.12, 0.2); break; }
    case 'scythe': a(cylG(0.03, 0.03, 1.5, 5), M.wood, 0, 0.35, 0.1); a(boxG(0.5, 0.05, 0.03), M.iron, 0.25, 1.1, 0.1, 0, 0, 0.2); break;
  }
}

export function makeCarry() {
  const c = new THREE.Group();
  c.position.set(0, 1.0, -0.28);
  const mk = (name: string, build: (g: THREE.Group) => void) => { const g = new THREE.Group(); g.name = name; g.visible = false; build(g); c.add(g); };
  mk('wood', g => { for (let i = 0; i < 4; i++) add(g, cylG(0.08, 0.08, 0.7, 6), M.wood, (i % 2) * 0.16 - 0.08, 0.1 + (i > 1 ? 0.14 : 0), 0, 0, 0, Math.PI / 2).rotation.set(Math.PI / 2, 0, 0); });
  mk('food', g => { add(g, sphG(0.22, 1), cm(0xd8c27a), 0, 0.1, -0.02); add(g, sphG(0.1, 0), cm(0xc23a2a), 0.12, 0.28, 0); });
  mk('stone', g => { add(g, sphG(0.22, 0), cm(0xaab6c6), 0, 0.1, 0); add(g, sphG(0.16, 0), cm(0x93a2b6), 0.15, 0.25, 0); });
  mk('iron', g => { add(g, sphG(0.2, 0), cm(0x6a5a55), 0, 0.1, 0); add(g, boxG(0.12, 0.14, 0.12), cm(0xc86a2c, 0.4, 0x5a2008, 0.4), 0.1, 0.25, 0); });
  mk('fur', g => { add(g, boxG(0.34, 0.12, 0.3), cm(0x9a6a44), 0, 0.1, 0); add(g, boxG(0.3, 0.1, 0.26), cm(0xb8865a), 0, 0.2, 0); });
  mk('honey', g => { add(g, cylG(0.13, 0.13, 0.26, 8), cm(0xe0a030), 0, 0.12, 0); add(g, cylG(0.14, 0.14, 0.05, 8), M.wood, 0, 0.27, 0); });
  mk('silver', g => { add(g, sphG(0.17, 1), cm(0xb89a60), 0, 0.1, 0); add(g, sphG(0.05, 0), M.gold, 0, 0.3, 0); });
  mk('tools', g => { add(g, boxG(0.3, 0.07, 0.07), M.wood, 0, 0.12, 0, 0, 0, 0.4); add(g, boxG(0.25, 0.1, 0.1), M.iron, 0, 0.22, 0, 0, 0, 0.4); });
  mk('spirit', g => { add(g, sphG(0.14, 1), cm(0x9fe3ff, 0.3, 0x3aaaff, 0.9), 0, 0.2, 0); });
  return c;
}

export function setCarry(p: Parts, res: string | null) {
  if (!p.carry) return;
  p.carry.children.forEach(c => (c.visible = c.name === res));
}

/* ---------- Хозяин Рощи ---------- */
export function makeLeshy(): Parts {
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  const bark = cm(0x5a4028), moss = cm(0x4a8a3a), dark = cm(0x3a2a1a);
  const mkLeg = (x: number) => { const l = new THREE.Group(); l.position.set(x, 0.7, 0); body.add(l); add(l, cylG(0.12, 0.2, 0.75, 6), bark, 0, -0.35, 0); for (let i = 0; i < 3; i++) add(l, coneG(0.05, 0.4, 4), dark, (i - 1) * 0.12, -0.7, 0.1, 1.4); return l; };
  const legL = mkLeg(-0.2), legR = mkLeg(0.2);
  add(body, cylG(0.34, 0.4, 0.8, 7), bark, 0, 1.0, 0);
  add(body, sphG(0.38, 1), moss, 0, 1.35, -0.05).scale.set(1.2, 0.5, 1);
  for (let i = 0; i < 6; i++) add(body, coneG(0.08, 0.45, 4), moss, Math.sin(i * 1.1) * 0.38, 0.75 + (i % 3) * 0.22, 0.3, Math.PI);
  const head = new THREE.Group(); head.position.set(0, 1.7, 0.05); body.add(head);
  add(head, sphG(0.3, 1), cm(0x7a5a38), 0, 0, 0);
  add(head, boxG(0.1, 0.1, 0.18), cm(0x6a4a2a), 0, -0.04, 0.28);
  add(head, sphG(0.06, 0), cm(0x7aff7a, 0.3, 0x44ff44, 2), -0.12, 0.07, 0.25); add(head, sphG(0.06, 0), cm(0x7aff7a, 0.3, 0x44ff44, 2), 0.12, 0.07, 0.25);
  add(head, coneG(0.16, 0.6, 5), moss, 0, -0.38, 0.15, Math.PI);
  for (const s of [-1, 1]) { add(head, cylG(0.03, 0.05, 0.6, 4), dark, s * 0.2, 0.4, 0, 0, 0, -s * 0.4); add(head, cylG(0.02, 0.03, 0.35, 4), dark, s * 0.4, 0.6, 0, 0, 0, s * 0.5); add(head, cylG(0.02, 0.03, 0.3, 4), dark, s * 0.32, 0.55, 0, 0, 0, -s * 0.5); }
  add(head, sphG(0.15, 1), cm(0x5a9a3a), 0, 0.25, -0.08);
  add(body, sphG(0.1, 0), cm(0xd04a3a), 0.35, 1.4, 0.15); add(body, cylG(0.03, 0.03, 0.1, 4), M.white, 0.35, 1.32, 0.15);
  const mkArm = (x: number) => { const a = new THREE.Group(); a.position.set(x, 1.4, 0); body.add(a); add(a, cylG(0.09, 0.12, 0.9, 5), bark, 0, -0.45, 0); for (let i = 0; i < 3; i++) add(a, coneG(0.03, 0.3, 4), dark, (i - 1) * 0.07, -0.98, 0.04, Math.PI); add(a, sphG(0.1, 0), moss, 0, -0.1, 0); return a; };
  const armL = mkArm(-0.5), armR = mkArm(0.5);
  const glow = new THREE.PointLight(0x80ff80, 0.6, 7); glow.position.set(0, 1.8, 0.4); body.add(glow);
  root.scale.setScalar(1.0);
  return { root, body, head, armL, armR, legL, legR, glow };
}

/* ---------- тотем разбойников ---------- */
/** Высота тотема в мировых единицах (модель строится сразу в них, без множителя людей — см. scale.ts) */
export const TOTEM_H = 4.9;
/** Тотем разбойников: каменный курган с черепами, тёмный резной столб с тремя «ликами», перекладина с рогами и лоскутами, череп с рогами и красными глазами на вершине.
 *  Не похож на золотого идола Велеса: тёмное дерево, кости и багровый цвет. Стоит неподвижно; падает, когда разрушен. */
export function makeTotem(): Parts {
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const wood = cm(0x4a3626), dark = cm(0x2a1d14), bone = cm(0xd9d2bd), red = cm(0x8a1c16), eye = cm(0xff4020, 0.4, 0xff2a10, 2.2);
  // курган из камней и черепов
  add(body, cylG(1.0, 1.3, 0.4, 8), cm(0x6a6a66), 0, 0.2, 0);
  for (let i = 0; i < 7; i++) { const a = i * 0.9 + 0.3; add(body, sphG(0.2, 0), bone, Math.cos(a) * 0.95, 0.38, Math.sin(a) * 0.95).scale.set(1, 0.85, 1.1); }
  // столб и три резных «лика»
  add(body, cylG(0.26, 0.34, 3.8, 7), wood, 0, 2.3, 0);
  for (const [y, w] of [[1.15, 0.84], [2.1, 0.74], [3.0, 0.66]]) {
    add(body, boxG(w, 0.72, w), dark, 0, y, 0);
    add(body, boxG(w + 0.05, 0.08, w + 0.05), red, 0, y + 0.34, 0);
    add(body, boxG(0.13, 0.08, 0.05), eye, -0.16, y + 0.1, w / 2 + 0.01); add(body, boxG(0.13, 0.08, 0.05), eye, 0.16, y + 0.1, w / 2 + 0.01);
    add(body, boxG(0.36, 0.07, 0.05), bone, 0, y - 0.14, w / 2 + 0.01);
  }
  // перекладина с рогами и красными лоскутами
  add(body, boxG(2.1, 0.14, 0.14), wood, 0, 3.55, 0);
  for (const s of [-1, 1]) {
    add(body, coneG(0.12, 0.75, 5), bone, s * 1.05, 3.95, 0, 0, 0, -s * 0.35);
    for (let i = 0; i < 3; i++) add(body, boxG(0.11, 0.5 + i * 0.1, 0.02), red, s * (0.4 + i * 0.28), 3.25 - i * 0.04, 0.06, 0, 0, s * 0.08 * (i - 1));
  }
  // череп с рогами на вершине
  add(body, sphG(0.34, 1), bone, 0, 4.12, 0).scale.set(1, 1.05, 1.1);
  add(body, boxG(0.3, 0.2, 0.3), bone, 0, 3.86, 0.1);
  add(body, sphG(0.085, 0), eye, -0.13, 4.15, 0.3); add(body, sphG(0.085, 0), eye, 0.13, 4.15, 0.3);
  for (const s of [-1, 1]) add(body, coneG(0.1, 0.6, 5), bone, s * 0.3, 4.5, 0, 0, 0, -s * 0.6);
  const head = new THREE.Group(); body.add(head); // заглушки: у тотема нет рук и ног, но интерфейс ждёт их у любого существа
  return { root, body, head, armL: new THREE.Group(), armR: new THREE.Group(), legL: new THREE.Group(), legR: new THREE.Group() };
}

/* ---------- звери ---------- */
export function makeAnimal(kind: string): Parts {
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  let col = 0x8a6a48, len = 1.1, h = 0.5, w = 0.45, legH = 0.5, headCol = col;
  if (kind === 'wolf') { col = 0x7a7f88; len = 1.0; h = 0.42; w = 0.34; legH = 0.5; headCol = 0x8a8f98; }
  if (kind === 'bear') { col = 0x5a3d26; len = 1.3; h = 0.8; w = 0.7; legH = 0.55; headCol = 0x6a4a30; }
  if (kind === 'boar') { col = 0x4a3a2e; len = 0.95; h = 0.5; w = 0.5; legH = 0.35; headCol = 0x5a4a3c; }
  if (kind === 'deer') { col = 0xb88a58; len = 1.0; h = 0.45; w = 0.35; legH = 0.75; headCol = 0xc89a68; }
  const bm = cm(col, 0.95);
  add(body, boxG(w, h, len), bm, 0, legH + h / 2, 0);
  if (kind === 'bear') add(body, sphG(0.45, 1), bm, 0, legH + h + 0.05, 0.3).scale.set(1, 0.7, 1);
  if (kind === 'wolf') add(body, boxG(w * 0.9, 0.1, len * 0.5), cm(0x5a5f68), 0, legH + h + 0.03, 0.15);
  if (kind === 'deer') add(body, boxG(0.3, 0.14, 0.4), M.white, 0, legH + 0.2, -len / 2 - 0.0);
  const head = new THREE.Group(); head.position.set(0, legH + h * 0.85, len / 2); body.add(head);
  if (kind === 'deer') {
    add(head, cylG(0.1, 0.14, 0.6, 5), bm, 0, 0.25, 0.1, 0.6); head.position.y = legH + h * 0.9;
    const hh = add(head, boxG(0.2, 0.2, 0.35), cm(headCol), 0, 0.55, 0.38);
    hh.rotation.x = 0.2;
    for (const s of [-1, 1]) { add(head, cylG(0.015, 0.025, 0.6, 4), M.wood, s * 0.1, 0.9, 0.3, 0, 0, -s * 0.4); add(head, cylG(0.012, 0.02, 0.3, 4), M.wood, s * 0.22, 1.05, 0.3, 0.3, 0, -s * 0.2); }
  } else {
    const hs = kind === 'bear' ? 0.55 : kind === 'boar' ? 0.38 : 0.34;
    add(head, boxG(hs, hs * 0.9, hs * 0.9), cm(headCol), 0, 0.05, 0.1);
    add(head, boxG(hs * 0.55, hs * 0.4, hs * 0.6), cm(headCol), 0, -0.02, 0.1 + hs * 0.6);
    add(head, boxG(0.08, 0.06, 0.08), cm(0x111111), 0, 0.03, 0.1 + hs * 0.95);
    for (const s of [-1, 1]) { add(head, coneG(0.07, 0.16, 4), cm(headCol), s * hs * 0.32, hs * 0.55, 0); add(head, sphG(0.03, 0), cm(kind === 'wolf' ? 0xffd040 : 0x111111, 0.4, kind === 'wolf' ? 0xffaa00 : undefined, 1), s * hs * 0.25, 0.1, 0.1 + hs * 0.45); }
    if (kind === 'boar') for (const s of [-1, 1]) add(head, coneG(0.03, 0.18, 4), M.white, s * 0.12, -0.05, 0.4, 1.2);
    if (kind === 'wolf') add(head, boxG(0.12, 0.03, 0.18), M.white, 0, -0.1, 0.35);
  }
  const tail = add(body, kind === 'wolf' ? coneG(0.08, 0.6, 4) : boxG(0.1, 0.1, 0.18), cm(col), 0, legH + h * 0.8, -len / 2 - 0.1, kind === 'wolf' ? -2.0 : 0.5);
  const legs4: THREE.Group[] = [];
  for (const [x, z] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
    const l = new THREE.Group(); l.position.set(x * w * 0.38, legH, z * len * 0.36); body.add(l);
    add(l, boxG(kind === 'bear' ? 0.2 : 0.12, legH, kind === 'bear' ? 0.2 : 0.12), cm(kind === 'deer' ? 0x7a5a38 : col), 0, -legH / 2, 0);
    add(l, boxG(0.14, 0.06, 0.18), cm(0x2a1a10), 0, -legH + 0.02, 0.03);
    legs4.push(l);
  }
  return { root, body, head, armL: legs4[0], armR: legs4[1], legL: legs4[2], legR: legs4[3], legs4, tail, quad: true };
}

/* ---------- анимация ---------- */
export function pose(p: Parts, mode: string, ph: number, tool?: string) {
  const b = p.body;
  if (p.quad) {
    const l = p.legs4!;
    b.position.y = 0; b.rotation.set(0, 0, 0); p.head.rotation.x = 0;
    if (mode === 'walk') {
      const s = Math.sin(ph) * 0.7;
      l[0].rotation.x = s; l[3].rotation.x = s; l[1].rotation.x = -s; l[2].rotation.x = -s;
      b.position.y = Math.abs(Math.cos(ph)) * 0.04;
    } else if (mode === 'attack') {
      const t = (ph % (Math.PI * 2)) / (Math.PI * 2);
      p.head.rotation.x = t < 0.5 ? -0.3 : 0.5; b.rotation.x = t < 0.5 ? -0.15 : 0.1; l.forEach(x => (x.rotation.x = 0));
    } else {
      l.forEach(x => (x.rotation.x = 0));
      p.head.rotation.x = mode === 'graze' ? 0.7 + Math.sin(ph) * 0.1 : Math.sin(ph * 0.5) * 0.05;
    }
    if (p.tail) p.tail.rotation.z = Math.sin(ph * 1.3) * 0.2;
    return;
  }
  p.legL.rotation.x = 0; p.legR.rotation.x = 0; b.rotation.set(0, 0, 0); b.position.y = 0; b.scale.y = 1;
  p.armL.rotation.set(0, 0, 0); p.armR.rotation.set(0, 0, 0); p.head.rotation.set(0, 0, 0);
  const tl = tool ?? p.tool;
  const hold = tl === 'spear' || tl === 'axe' || tl === 'pick' ? -0.5 : tl === 'bow' ? -1.2 : -0.25;
  switch (mode) {
    case 'walk': {
      const s = Math.sin(ph) * 0.8;
      p.legL.rotation.x = s; p.legR.rotation.x = -s;
      p.armL.rotation.x = -s * 0.7; p.armR.rotation.x = hold * 0.6 + s * 0.3;
      b.position.y = Math.abs(Math.cos(ph)) * 0.05; b.rotation.z = Math.sin(ph) * 0.03;
      if (p.skirt) p.skirt.rotation.z = Math.sin(ph) * 0.05;
      break;
    }
    case 'work': {
      const s = Math.sin(ph);
      if (tl === 'bow') { p.armR.rotation.x = -1.3; p.armL.rotation.x = -1.4; b.rotation.x = 0.05; }
      else if (tl === 'rod') { p.armR.rotation.x = -0.9 + s * 0.15; p.armL.rotation.x = -0.6; }
      else if (tl === 'staff') { p.armR.rotation.x = -0.4; p.armL.rotation.x = -1.2 + s * 0.4; p.armL.rotation.z = 0.4; b.position.y = 0.04 + s * 0.04; p.head.rotation.x = -0.3; }
      else if (tl === 'basket' || tl === 'scythe' || tl === 'fork' || !tl || tl === 'sack') { b.rotation.x = 0.45 + s * 0.2; p.armR.rotation.x = -0.4 + s * 0.8; p.armL.rotation.x = -0.3 + s * 0.6; p.head.rotation.x = -0.2; }
      else { b.rotation.x = 0.12 + (s > 0 ? s * 0.2 : 0); p.armR.rotation.x = -1.2 - s * 1.0; p.armL.rotation.x = -0.4 - s * 0.6; }
      break;
    }
    case 'attack': {
      const t = (ph % (Math.PI * 2)) / (Math.PI * 2);
      if (tl === 'bow') { p.armR.rotation.x = -1.4; p.armL.rotation.x = -1.4; b.rotation.x = t > 0.6 ? -0.1 : 0; }
      else if (tl === 'spear') { p.armR.rotation.x = t < 0.5 ? -0.6 : -1.5; b.rotation.x = t < 0.5 ? -0.1 : 0.25; p.armL.rotation.x = -0.8; }
      else { p.armR.rotation.x = t < 0.45 ? -2.5 * (t / 0.45) : -2.5 + 3.4 * Math.min(1, (t - 0.45) / 0.15); b.rotation.x = t < 0.45 ? -0.12 : 0.28; p.armL.rotation.x = -0.6; }
      break;
    }
    case 'forage': { const s = Math.sin(ph * 1.8); b.rotation.x = 1.0; b.position.y = -0.12; p.head.rotation.x = -0.4; p.armL.rotation.x = -1.3 + s * 0.4; p.armR.rotation.x = -0.9; break; }
    case 'dance': p.armL.rotation.z = 2.4; p.armR.rotation.z = -2.4; b.position.y = Math.abs(Math.sin(ph * 2)) * 0.1; break;
    default: {
      b.scale.y = 1 + Math.sin(ph * 0.6) * 0.012;
      p.armL.rotation.x = Math.sin(ph * 0.6) * 0.04; p.armR.rotation.x = hold + Math.sin(ph * 0.6 + 1) * 0.04;
      if (tl === 'bow') p.armR.rotation.x = -0.2;
    }
  }
}
export const Vec3 = V;
