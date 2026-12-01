import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng } from './util';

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
export function cm(color: number | string, rough = 0.85, emissive?: number, ei = 0): THREE.MeshStandardMaterial {
  const key = `${color}|${rough}|${emissive}|${ei}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.02, flatShading: true });
    if (emissive !== undefined) { m.emissive = new THREE.Color(emissive); m.emissiveIntensity = ei; }
    matCache.set(key, m);
  }
  return m;
}
const tm = (map: THREE.Texture, color = 0xffffff, rough = 0.9) => new THREE.MeshStandardMaterial({ map, color, roughness: rough, flatShading: true });
export const M = {
  log: tm(logTex, 0xffe2c0), plank: tm(plankTex, 0xffffff), thatch: tm(thatchTex, 0xffffff), shingle: tm(shingleTex, 0xffffff), stone: tm(stoneTex, 0xffffff),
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

/* ---------- деревья и камни (инстансы) ---------- */
function jitter(g: THREE.BufferGeometry, amt: number, seed: number) {
  const r = rng(seed);
  const p = g.attributes.position;
  const map = new Map<string, THREE.Vector3>();
  for (let i = 0; i < p.count; i++) {
    const k = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    let o = map.get(k);
    if (!o) { o = new THREE.Vector3((r() - 0.5) * amt, (r() - 0.5) * amt, (r() - 0.5) * amt); map.set(k, o); }
    p.setXYZ(i, p.getX(i) + o.x, p.getY(i) + o.y, p.getZ(i) + o.z);
  }
  g.computeVertexNormals();
  return g;
}
export function pineFoliageGeo() {
  const parts: THREE.BufferGeometry[] = [];
  const tiers = [[1.5, 1.7, 1.2], [1.2, 1.5, 2.1], [0.9, 1.3, 2.9], [0.55, 1.1, 3.6]];
  tiers.forEach(([r, h, y], i) => { const c = new THREE.ConeGeometry(r, h, 7); c.translate(0, y, 0); jitter(c, 0.12, 5 + i); parts.push(c); });
  return mergeGeometries(parts)!;
}
export function pineTrunkGeo() { const c = new THREE.CylinderGeometry(0.16, 0.26, 1.6, 6); c.translate(0, 0.8, 0); return c; }
export function broadFoliageGeo() {
  const parts: THREE.BufferGeometry[] = [];
  [[0, 2.7, 0, 1.25], [0.7, 2.2, 0.3, 0.9], [-0.6, 2.3, -0.3, 0.95], [0.1, 3.4, 0.1, 0.85]].forEach(([x, y, z, r], i) => {
    const s = new THREE.IcosahedronGeometry(r, 1); s.translate(x, y, z); jitter(s, 0.2, 30 + i); parts.push(s);
  });
  return mergeGeometries(parts)!;
}
export function broadTrunkGeo() {
  const parts: THREE.BufferGeometry[] = [];
  const t = new THREE.CylinderGeometry(0.2, 0.34, 2.4, 6); t.translate(0, 1.2, 0); parts.push(t);
  const b = new THREE.CylinderGeometry(0.08, 0.14, 1.2, 5); b.rotateZ(0.7); b.translate(0.4, 2.3, 0); parts.push(b);
  return mergeGeometries(parts)!;
}
export function deadTrunkGeo() {
  const parts: THREE.BufferGeometry[] = [];
  const t = new THREE.CylinderGeometry(0.1, 0.3, 3.2, 5); t.translate(0, 1.6, 0); parts.push(t);
  [[0.5, 2.4, 0.8], [-0.5, 2.0, -0.7], [0.3, 2.9, -0.6]].forEach(([x, y, r]) => { const b = new THREE.CylinderGeometry(0.03, 0.08, 1.3, 4); b.rotateZ(r); b.translate(x, y, 0); parts.push(b); });
  return mergeGeometries(parts)!;
}
export function rockGeo(seed = 3) { return jitter(new THREE.IcosahedronGeometry(1, 0), 0.5, seed); }

export function makeStoneNode(kind: 'stone' | 'iron', seed: number) {
  const g = new THREE.Group();
  const r = rng(seed);
  const n = 4 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    const s = 0.6 + r() * 1.1;
    const col = kind === 'stone' ? [0xa9b6c6, 0x93a2b6, 0xbac4d0][i % 3] : [0x7a6a62, 0x6a5a55, 0x8a766a][i % 3];
    const rk = add(g, rockGeo(seed + i), cm(col, 0.8), (r() - 0.5) * 2.4, s * 0.45, (r() - 0.5) * 2.4, r() * 3, r() * 3, r() * 3);
    rk.scale.set(s, s * (0.7 + r() * 0.4), s);
  }
  if (kind === 'iron') {
    for (let i = 0; i < 5; i++) add(g, boxG(0.25, 0.7, 0.25), cm(0xc86a2c, 0.4, 0x5a2008, 0.5), (r() - 0.5) * 2, 0.9 + r() * 0.5, (r() - 0.5) * 2, r(), r(), r());
    for (let i = 0; i < 4; i++) add(g, boxG(0.2, 0.6, 0.2), cm(0x8fb2e0, 0.3, 0x2a4a80, 0.5), (r() - 0.5) * 2, 0.9 + r() * 0.4, (r() - 0.5) * 2, r(), r(), r());
  }
  return g;
}
export function makeBush(berries: boolean) {
  const g = new THREE.Group();
  add(g, sphG(0.55, 1), cm(0x3f8a38), 0, 0.4, 0).scale.set(1, 0.8, 1);
  add(g, sphG(0.4, 1), cm(0x4b9a40), 0.4, 0.3, 0.1);
  add(g, sphG(0.4, 1), cm(0x357a30), -0.3, 0.3, -0.2);
  if (berries) for (let i = 0; i < 7; i++) add(g, sphG(0.08, 0), cm(0xd02a3a, 0.5), Math.sin(i * 2.4) * 0.6, 0.35 + (i % 3) * 0.14, Math.cos(i * 2.4) * 0.6);
  return g;
}

/* ---------- люди ---------- */
export interface Parts {
  root: THREE.Group; body: THREE.Group; head: THREE.Object3D; armL: THREE.Group; armR: THREE.Group; legL: THREE.Group; legR: THREE.Group;
  carry?: THREE.Group; legs4?: THREE.Group[]; tail?: THREE.Object3D; tool?: string; skirt?: THREE.Object3D; quad?: boolean; glow?: THREE.Object3D;
}
export interface HumanOpts {
  shirt: string; pants: string; skin?: string; hat?: string; hatKind?: string; tool?: string; female?: boolean; beard?: string; hair?: string;
  armor?: boolean; shield?: string; cloak?: string; trim?: string; scale?: number; apron?: string; quiver?: boolean; chunky?: number;
}
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function buildTool(kind: string, hand: THREE.Group) {
  const a = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => add(hand, g, m, x, y, z, rx, ry, rz);
  switch (kind) {
    case 'axe': a(cylG(0.035, 0.035, 1.0, 5), M.wood, 0, 0.2, 0.1, 0.2); a(boxG(0.34, 0.24, 0.05), M.iron, 0.12, 0.62, 0.2, 0.2); break;
    case 'pick': a(cylG(0.035, 0.035, 0.95, 5), M.wood, 0, 0.2, 0.1, 0.2); a(boxG(0.6, 0.09, 0.07), M.iron, 0, 0.66, 0.2, 0.2); break;
    case 'hammer': a(cylG(0.035, 0.035, 0.6, 5), M.wood, 0, 0.1, 0.1, 0.2); a(boxG(0.3, 0.16, 0.16), M.iron, 0, 0.42, 0.18, 0.2); break;
    case 'spear': a(cylG(0.03, 0.03, 2.3, 5), M.wood, 0, 0.55, 0.15); a(coneG(0.07, 0.3, 4), M.iron, 0, 1.8, 0.15); break;
    case 'sword': a(boxG(0.07, 0.85, 0.02), cm(0xcdd6e0, 0.3), 0, 0.5, 0.1); a(boxG(0.28, 0.05, 0.05), M.gold, 0, 0.1, 0.1); break;
    case 'bigsword': a(boxG(0.12, 1.3, 0.03), cm(0xdde5ee, 0.25), 0, 0.7, 0.1); a(boxG(0.4, 0.07, 0.07), M.gold, 0, 0.1, 0.1); break;
    case 'bow': { const t = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.03, 4, 10, Math.PI), M.wood); t.rotation.set(0, Math.PI / 2, Math.PI / 2); t.position.set(0, 0.15, 0.2); t.castShadow = true; hand.add(t); a(cylG(0.006, 0.006, 1.0, 3), M.white, 0, 0.15, 0.2); break; }
    case 'basket': a(cylG(0.2, 0.15, 0.22, 8), cm(0xa8783a), 0, -0.05, 0.12); break;
    case 'rod': a(cylG(0.02, 0.02, 1.7, 4), M.wood, 0, 0.5, 0.5, 1.0); a(cylG(0.004, 0.004, 0.9, 3), M.white, 0, 0.6, 1.2, 0.2); break;
    case 'staff': a(cylG(0.035, 0.045, 1.9, 5), M.wood, 0, 0.45, 0.1); a(sphG(0.1, 1), cm(0x9fe3ff, 0.3, 0x3aaaff, 0.9), 0, 1.45, 0.1); a(cylG(0.015, 0.02, 0.4, 4), M.wood, 0.14, 1.4, 0.1, 0, 0, -0.7); a(cylG(0.015, 0.02, 0.4, 4), M.wood, -0.14, 1.4, 0.1, 0, 0, 0.7); break;
    case 'fork': a(cylG(0.03, 0.03, 1.5, 5), M.wood, 0, 0.35, 0.1); for (const x of [-0.1, 0, 0.1]) a(cylG(0.012, 0.012, 0.3, 3), M.iron, x, 1.2, 0.1); a(boxG(0.22, 0.03, 0.03), M.iron, 0, 1.08, 0.1); break;
    case 'sack': a(sphG(0.2, 1), cm(0xb89a60), 0, -0.1, 0.15); break;
    case 'scythe': a(cylG(0.03, 0.03, 1.5, 5), M.wood, 0, 0.35, 0.1); a(boxG(0.5, 0.05, 0.03), M.iron, 0.25, 1.1, 0.1, 0, 0, 0.2); break;
  }
}

function makeCarry() {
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

export function makeHumanoid(o: HumanOpts): Parts {
  const skin = cm(o.skin ?? '#e8b890');
  const shirt = cm(o.shirt), pants = cm(o.pants), trim = cm(o.trim ?? '#b3302a');
  const ch = o.chunky ?? 1;
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  const mkLeg = (x: number) => {
    const l = new THREE.Group(); l.position.set(x, 0.62, 0); body.add(l);
    add(l, boxG(0.2 * ch, 0.5, 0.22 * ch), pants, 0, -0.27, 0);
    add(l, boxG(0.24 * ch, 0.16, 0.34), cm(0x3a2818), 0, -0.55, 0.05);
    add(l, boxG(0.2 * ch, 0.06, 0.2 * ch), cm(0xd9d0b8), 0, -0.44, 0.005); // онучи
    return l;
  };
  const legL = mkLeg(-0.13), legR = mkLeg(0.13);
  // торс
  add(body, boxG(0.52 * ch, 0.56, 0.32 * ch), shirt, 0, 0.9, 0);
  add(body, boxG(0.54 * ch, 0.07, 0.34 * ch), cm(0x3a2818), 0, 0.68, 0);
  add(body, boxG(0.54 * ch, 0.05, 0.34 * ch), trim, 0, 0.62, 0);
  add(body, boxG(0.34, 0.06, 0.33 * ch), trim, 0, 1.15, 0);
  add(body, boxG(0.1, 0.06, 0.33 * ch), M.gold, 0, 0.68, 0.01);
  let skirt: THREE.Object3D | undefined;
  if (o.female) {
    skirt = add(body, cylG(0.26, 0.4, 0.62, 8), cm(o.pants), 0, 0.36, 0);
    add(body, cylG(0.4, 0.41, 0.06, 8), trim, 0, 0.1, 0);
    add(body, boxG(0.3, 0.5, 0.05), M.white, 0, 0.42, 0.34);
    add(body, boxG(0.3, 0.04, 0.06), trim, 0, 0.18, 0.35);
  }
  if (o.apron) add(body, boxG(0.42, 0.62, 0.05), cm(o.apron), 0, 0.82, 0.18);
  if (o.armor) {
    add(body, boxG(0.56 * ch, 0.38, 0.36 * ch), cm(0x9aa4b0, 0.4), 0, 0.96, 0);
    add(body, boxG(0.6 * ch, 0.08, 0.38 * ch), cm(0x6a7480, 0.4), 0, 0.72, 0);
    add(body, sphG(0.15, 0), cm(0x8a94a0, 0.4), -0.33, 1.15, 0); add(body, sphG(0.15, 0), cm(0x8a94a0, 0.4), 0.33, 1.15, 0);
  }
  if (o.cloak) { const c = add(body, boxG(0.5, 0.9, 0.05), cm(o.cloak), 0, 0.85, -0.2); c.rotation.x = 0.1; add(body, sphG(0.17, 0), cm(o.cloak), 0.28, 1.15, -0.05); add(body, sphG(0.17, 0), cm(o.cloak), -0.28, 1.15, -0.05); }
  if (o.quiver) { add(body, cylG(0.07, 0.06, 0.55, 6), cm(0x6a4424), 0.12, 1.0, -0.22, 0.2); for (let i = 0; i < 3; i++) add(body, cylG(0.01, 0.01, 0.2, 3), M.white, 0.1 + i * 0.03, 1.32, -0.28); }
  // голова
  const head = new THREE.Group(); head.position.set(0, 1.46, 0); body.add(head);
  add(head, sphG(0.25 * (ch > 1 ? 1.05 : 1), 1), skin, 0, 0, 0);
  add(head, boxG(0.07, 0.07, 0.07), skin, 0, -0.03, 0.25);
  add(head, sphG(0.035, 0), cm(0x1a1a1a), -0.09, 0.05, 0.22); add(head, sphG(0.035, 0), cm(0x1a1a1a), 0.09, 0.05, 0.22);
  if (o.beard) { add(head, boxG(0.3, 0.2, 0.14), cm(o.beard), 0, -0.2, 0.15); add(head, coneG(0.14, 0.28, 5), cm(o.beard), 0, -0.34, 0.18, Math.PI); }
  const hair = cm(o.hair ?? '#6a4424');
  const hk = o.hatKind ?? 'none';
  const hatM = cm(o.hat ?? '#7a5a3a');
  if (hk === 'none' || hk === 'band') {
    add(head, sphG(0.27, 1), hair, 0, 0.05, -0.04).scale.set(1, 0.8, 1);
    if (hk === 'band') add(head, cylG(0.26, 0.26, 0.07, 8), trim, 0, 0.12, 0);
  }
  if (hk === 'kerchief') {
    add(head, sphG(0.29, 1), M.white, 0, 0.07, -0.04).scale.set(1, 0.85, 1.05);
    add(head, cylG(0.27, 0.27, 0.06, 8), trim, 0, 0.1, 0);
    add(head, boxG(0.34, 0.3, 0.08), M.white, 0, -0.15, -0.2);
  }
  if (hk === 'fur') {
    add(head, cylG(0.27, 0.29, 0.16, 8), cm(0xe8e0d0), 0, 0.15, 0);
    add(head, cylG(0.22, 0.27, 0.2, 8), hatM, 0, 0.3, 0);
  }
  if (hk === 'hood') { add(head, sphG(0.3, 1), hatM, 0, 0.04, -0.03).scale.set(1, 0.95, 1.02); add(head, coneG(0.2, 0.3, 5), hatM, 0, 0.28, -0.12, -0.5); }
  if (hk === 'straw') { add(head, cylG(0.5, 0.5, 0.04, 9), cm(0xd6b856), 0, 0.17, 0); add(head, cylG(0.2, 0.25, 0.2, 8), cm(0xd6b856), 0, 0.27, 0); }
  if (hk === 'cap') { add(head, cylG(0.26, 0.28, 0.14, 8), hatM, 0, 0.17, 0); add(head, cylG(0.25, 0.25, 0.04, 8), hatM, 0, 0.1, 0.1); }
  if (hk === 'helmet') { add(head, coneG(0.28, 0.5, 8), cm(0x9aa4b0, 0.35), 0, 0.3, 0); add(head, cylG(0.29, 0.29, 0.06, 8), cm(0x6a7480, 0.4), 0, 0.1, 0); add(head, boxG(0.05, 0.22, 0.04), cm(0x9aa4b0, 0.35), 0, -0.02, 0.27); add(head, sphG(0.05, 0), M.red, 0, 0.58, 0); }
  if (hk === 'goldhelm') { add(head, coneG(0.3, 0.55, 8), cm(0xe0b04a, 0.3), 0, 0.32, 0); add(head, cylG(0.31, 0.31, 0.08, 8), cm(0xb88a2a, 0.4), 0, 0.1, 0); add(head, boxG(0.06, 0.26, 0.04), cm(0xe0b04a, 0.3), 0, -0.02, 0.29); add(head, sphG(0.07, 0), M.red, 0, 0.62, 0); }
  if (hk === 'miner') { add(head, sphG(0.29, 1), cm(0x55555e, 0.5), 0, 0.08, -0.02).scale.set(1, 0.8, 1); add(head, sphG(0.06, 0), cm(0xffe08a, 0.3, 0xffcc44, 1), 0, 0.2, 0.27); }
  if (hk === 'wizard') { add(head, sphG(0.29, 1), cm(0xcfd8e6), 0, 0.05, -0.04).scale.set(1, 0.9, 1); add(head, cylG(0.24, 0.26, 0.08, 8), M.gold, 0, 0.14, 0); add(head, sphG(0.05, 0), cm(0x9fe3ff, 0.3, 0x3aaaff, 1), 0, 0.2, 0.27); }
  if (hk === 'merchant') { add(head, cylG(0.27, 0.3, 0.2, 8), cm(o.hat ?? '#d9b44a'), 0, 0.2, 0); add(head, cylG(0.3, 0.3, 0.05, 8), cm(0x6a1e1e), 0, 0.3, 0); }
  if (hk === 'iron') { add(head, sphG(0.28, 1), cm(0x7a8490, 0.4), 0, 0.08, -0.02).scale.set(1, 0.85, 1); add(head, boxG(0.05, 0.22, 0.04), cm(0x7a8490, 0.35), 0, -0.02, 0.27); }
  // руки
  const mkArm = (x: number, right: boolean) => {
    const a = new THREE.Group(); a.position.set(x, 1.15, 0); body.add(a);
    add(a, boxG(0.15 * ch, 0.5, 0.16 * ch), shirt, 0, -0.25, 0);
    add(a, boxG(0.16 * ch, 0.05, 0.17 * ch), trim, 0, -0.45, 0);
    add(a, sphG(0.09, 0), skin, 0, -0.52, 0);
    if (right) { const hand = new THREE.Group(); hand.position.set(0, -0.52, 0.02); a.add(hand); if (o.tool) buildTool(o.tool, hand); }
    return a;
  };
  const armL = mkArm(-0.34 * ch, false), armR = mkArm(0.34 * ch, true);
  if (o.shield) {
    const s = new THREE.Group(); s.position.set(-0.12, -0.35, 0.1); armL.add(s);
    add(s, cylG(0.34, 0.34, 0.06, 10), cm(o.shield), 0, 0, 0, 0, 0, Math.PI / 2).rotation.set(0, 0, Math.PI / 2);
    add(s, sphG(0.09, 0), M.gold, -0.05, 0, 0);
    add(s, cylG(0.35, 0.35, 0.04, 10), M.iron, -0.01, 0, 0).rotation.set(0, 0, Math.PI / 2);
  }
  const carry = makeCarry(); body.add(carry);
  root.scale.setScalar(o.scale ?? 1);
  return { root, body, head, armL, armR, legL, legR, carry, tool: o.tool, skirt };
}

export function setCarry(p: Parts, res: string | null) {
  if (!p.carry) return;
  p.carry.children.forEach(c => (c.visible = c.name === res));
}

export function makeVillagerModel(prof: string, seed: number, female = false): Parts {
  const skin = ['#e8b890', '#dba67a', '#efc7a0'][seed % 3];
  const hair = ['#6a4424', '#3a2a1a', '#a8742c', '#b88a44'][seed % 4];
  const base: HumanOpts = { shirt: '#ece4d0', pants: '#4a6a9a', skin, hair, hatKind: 'band', beard: seed % 3 === 0 ? hair : undefined };
  const fem = (o: HumanOpts): HumanOpts => {
    if (!female) return o;
    const r: HumanOpts = { ...o, female: true, beard: undefined, shirt: o.shirt === '#ece4d0' ? '#f2ecdc' : o.shirt, pants: o.pants === '#4a6a9a' || o.pants === '#6a4a30' ? ['#8a3a2c', '#9a4a30', '#3a5a8a', '#6a3a6a'][seed % 4] : o.pants };
    if (r.hatKind === 'band' || r.hatKind === 'straw' && prof === 'farmer') r.hatKind = 'kerchief';
    return r;
  };
  switch (prof) {
    case 'free': return makeHumanoid(fem(female ? { ...base, tool: 'basket' } : { ...base, pants: '#6a4a30', tool: undefined }));
    case 'farmer': return makeHumanoid(fem(female ? { ...base, pants: '#9a4a30', tool: 'scythe' } : { ...base, shirt: '#e9dcb0', pants: '#6a4a30', hatKind: 'straw', tool: 'fork' }));
    case 'lumberjack': return makeHumanoid(fem({ ...base, hatKind: 'fur', hat: '#7a5a3a', tool: 'axe', beard: '#7a4a24', chunky: 1.12, shirt: '#e6dcc4' }));
    case 'hunter': return makeHumanoid(fem({ ...base, shirt: '#6a7a4a', pants: '#4a3a28', hatKind: 'hood', hat: '#4a5a34', tool: 'bow', quiver: true, cloak: '#5a4630', beard: seed % 2 ? hair : undefined }));
    case 'fisher': return makeHumanoid(fem({ ...base, shirt: '#7aa3b8', pants: '#3a4a5a', hatKind: 'straw', tool: 'rod' }));
    case 'mason': return makeHumanoid(fem({ ...base, shirt: '#b8b8c0', pants: '#5a5a62', hatKind: 'cap', hat: '#8a8a92', tool: 'hammer', apron: '#6a5a4a', chunky: 1.1 }));
    case 'miner': return makeHumanoid(fem({ ...base, shirt: '#8d7a6a', pants: '#3a3a42', hatKind: 'miner', tool: 'pick', chunky: 1.08 }));
    case 'craftsman': return makeHumanoid(fem({ ...base, shirt: '#d8b88a', pants: '#5a3a24', hatKind: 'cap', hat: '#6a4a2a', tool: 'hammer', apron: '#5a3a24', beard: hair }));
    case 'trader': return makeHumanoid(fem({ ...base, shirt: '#a64a4a', pants: '#3a2a4a', hatKind: 'merchant', tool: 'sack', skin, beard: hair }));
    case 'volkhv': return makeHumanoid(fem({ ...base, shirt: '#e8e8f0', pants: '#cfd8e6', hatKind: 'wizard', tool: 'staff', beard: '#e8e8e8', cloak: '#6a7a9a', trim: '#4aa0c8' }));
  }
  return makeHumanoid(fem(base));
}

export function makeSoldierModel(kind: string, female = false): Parts {
  const p = makeSoldierBase(kind);
  return female ? makeHumanoid({ ...p, female: true, beard: undefined, chunky: Math.min(p.chunky ?? 1, 1.1) }) : makeHumanoid(p);
}
function makeSoldierBase(kind: string): HumanOpts {
  const makeHumanoid = (o: HumanOpts) => o;
  switch (kind) {
    case 'militia': return makeHumanoid({ shirt: '#c9b38a', pants: '#6a4a30', hatKind: 'iron', tool: 'fork', shield: '#8a5a30', beard: '#6a4424' });
    case 'spearman': return makeHumanoid({ shirt: '#a8402e', pants: '#4a3a2a', hatKind: 'helmet', tool: 'spear', shield: '#b3302a', armor: true, beard: '#4a3424' });
    case 'swordsman': return makeHumanoid({ shirt: '#8a929c', pants: '#3a3a44', hatKind: 'helmet', tool: 'sword', shield: '#b3302a', armor: true, cloak: '#7a2a2a', beard: '#7a4a24', chunky: 1.08 });
    case 'archer': return makeHumanoid({ shirt: '#5a7a46', pants: '#4a3a28', hatKind: 'hood', hat: '#3f5a34', tool: 'bow', quiver: true, cloak: '#3f5a34' });
    case 'bogatyr': return makeHumanoid({ shirt: '#c8a040', pants: '#6a2a2a', hatKind: 'goldhelm', tool: 'bigsword', shield: '#e0b04a', armor: true, cloak: '#a8302a', beard: '#b0602a', chunky: 1.3, scale: 1.25 });
    case 'druzhinnik': return makeHumanoid({ shirt: '#8a929c', pants: '#3a3a44', hatKind: 'helmet', tool: 'sword', shield: '#2a5aa0', armor: true, cloak: '#2a5aa0', beard: '#5a3a1a', chunky: 1.1, scale: 1.08 });
    case 'bandit': return makeHumanoid({ shirt: '#5a3a3a', pants: '#2a2a2a', hatKind: 'hood', hat: '#3a2a2a', tool: 'axe', skin: '#c8987a', trim: '#2a2a2a' });
    case 'banditarcher': return makeHumanoid({ shirt: '#4a4a3a', pants: '#2a2a2a', hatKind: 'hood', hat: '#2f2a22', tool: 'bow', quiver: true, skin: '#c8987a', trim: '#2a2a2a' });
    case 'ataman': return makeHumanoid({ shirt: '#7a2a2a', pants: '#2a2a2a', hatKind: 'fur', hat: '#2a2a2a', tool: 'bigsword', armor: true, cloak: '#2a2020', beard: '#2a1a0a', chunky: 1.25, scale: 1.2, trim: '#d0a030' });
  }
  return makeHumanoid({ shirt: '#ccc', pants: '#555' });
}

/* ---------- Леший ---------- */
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
    case 'dance': p.armL.rotation.z = 2.4; p.armR.rotation.z = -2.4; b.position.y = Math.abs(Math.sin(ph * 2)) * 0.1; break;
    default: {
      b.scale.y = 1 + Math.sin(ph * 0.6) * 0.012;
      p.armL.rotation.x = Math.sin(ph * 0.6) * 0.04; p.armR.rotation.x = hold + Math.sin(ph * 0.6 + 1) * 0.04;
      if (tl === 'bow') p.armR.rotation.x = -0.2;
    }
  }
}
export const Vec3 = V;
