import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { lerp, rng } from './util';
import { add, cm, sphG } from './models';
import { TRUNK_HEX, DEAD_HEX, GRASS_PROP } from './palette';
import { blob, mergeAll, pal3, ramp, hex, sstep, vnoise3, yawPitch, GLSL_NOISE, type Pal3, type ColorFn } from './stylize';
import { applySnow } from './fx';

/* =====================================================================
   Природа: деревья, камни, кусты.
   Каждое дерево / камень собирается из множества примитивов (ярусы, «лапы»,
   кроны-кластеры, сучья, корни, валуны, щебень), которые сливаются в одну геометрию.
   Раскраска «запекается» в вершины по граням: светлее к верху, лёгкий разброс —
   получается гранёная low-poly фактура, а общий оттенок задаёт instanceColor.
   ===================================================================== */

type V3 = [number, number, number];
interface Paint { color?: THREE.ColorRepresentation; lo?: number; hi?: number; vary?: number }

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

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
/** кватернион: ось +Y примитива → направление dir */
const aim = (dir: V3) => new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(...dir).normalize());

/** Кусок геометрии: сместить / повернуть / масштабировать и раскрасить по граням. */
function piece(src: THREE.BufferGeometry, pos: V3, rot: V3 | THREE.Quaternion | null, sc: number | V3, p: Paint = {}, rand: () => number = Math.random) {
  const g = src.index ? src.toNonIndexed() : src.clone();
  g.deleteAttribute('uv');
  if (rot instanceof THREE.Quaternion) _q.copy(rot); else _q.setFromEuler(_e.set(rot?.[0] ?? 0, rot?.[1] ?? 0, rot?.[2] ?? 0));
  const s = typeof sc === 'number' ? [sc, sc, sc] : sc;
  _m.compose(_p.set(pos[0], pos[1], pos[2]), _q, _s.set(s[0], s[1], s[2]));
  g.applyMatrix4(_m);
  g.computeBoundingBox();
  const bb = g.boundingBox!, h = Math.max(1e-4, bb.max.y - bb.min.y);
  const c = new THREE.Color(p.color ?? 0xffffff), pa = g.attributes.position as THREE.BufferAttribute;
  const n = pa.count, arr = new Float32Array(n * 3);
  const lo = p.lo ?? 0.8, hi = p.hi ?? 1.1, vr = p.vary ?? 0.1;
  for (let i = 0; i + 2 < n; i += 3) {
    const yc = (pa.getY(i) + pa.getY(i + 1) + pa.getY(i + 2)) / 3;
    const k = lerp(lo, hi, (yc - bb.min.y) / h) * (1 + (rand() - 0.5) * vr * 2);
    for (let j = 0; j < 3; j++) { arr[(i + j) * 3] = c.r * k; arr[(i + j) * 3 + 1] = c.g * k; arr[(i + j) * 3 + 2] = c.b * k; }
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}
const merge = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts, false)!;
const cone = (r: number, h: number, seg: number, open = false) => new THREE.ConeGeometry(r, h, seg, 1, open);
const cyl = (rt: number, rb: number, h: number, seg: number, hs = 1) => new THREE.CylinderGeometry(rt, rb, h, seg, hs);
const ico = (r: number, d: number, jit: number, seed: number) => jitter(new THREE.IcosahedronGeometry(r, d), jit, seed);

/* ---------- ХВОЯ ---------- */
/** 8 ярусов конусов, «лапы» по краю каждого яруса и тонкий шпиль (≈330 треугольников) */
export function pineFoliageGeo() {
  const r = rng(11), parts: THREE.BufferGeometry[] = [];
  const N = 8;
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1);
    const rad = lerp(1.62, 0.46, Math.pow(t, 0.9)), h = lerp(1.35, 0.95, t), yb = 0.7 + t * 2.6;
    parts.push(piece(jitter(cone(rad, h, 9), 0.13, 5 + i), [0, yb + h / 2, 0], [0, r() * 6.28, 0], 1, { lo: 0.7, hi: 1.15, vary: 0.07 }, r));
    if (i < N - 2) for (let k = 0; k < 3; k++) {
      const a = r() * 6.28 + k * 2.09, rim = rad * 0.8;
      const dir: V3 = [Math.cos(a) * 0.85, -0.4, Math.sin(a) * 0.85];
      const len = 0.62 * (0.7 + 0.5 * (1 - t));
      parts.push(piece(cone(0.2 + 0.2 * (1 - t), len, 5), [Math.cos(a) * rim + dir[0] * 0.18, yb + 0.1 + dir[1] * 0.18, Math.sin(a) * rim + dir[2] * 0.18], aim(dir), 1, { lo: 0.62, hi: 1.0, vary: 0.08 }, r));
    }
  }
  parts.push(piece(cone(0.14, 0.75, 5), [0, 4.35, 0], null, 1, { lo: 0.95, hi: 1.25, vary: 0.04 }, r));
  return merge(parts);
}
/** ствол с расширением у корней и сучками (≈160 треугольников) */
export function pineTrunkGeo() {
  const r = rng(21), parts: THREE.BufferGeometry[] = [], bark = new THREE.Color(TRUNK_HEX);
  parts.push(piece(jitter(cyl(0.14, 0.26, 2.1, 8, 3), 0.04, 31), [0, 1.05, 0], null, 1, { color: bark, lo: 0.7, hi: 1.05, vary: 0.1 }, r));
  parts.push(piece(cyl(0.26, 0.42, 0.32, 8), [0, 0.16, 0], null, 1, { color: bark, lo: 0.6, hi: 0.8, vary: 0.08 }, r));
  for (let i = 0; i < 3; i++) {
    const a = r() * 6.28, y = 0.9 + i * 0.4, dir: V3 = [Math.cos(a), 0.35, Math.sin(a)];
    parts.push(piece(cyl(0.02, 0.05, 0.5, 5), [dir[0] * 0.22, y + 0.08, dir[2] * 0.22], aim(dir), 1, { color: bark, lo: 0.8, hi: 1.0 }, r));
  }
  return merge(parts);
}

/* ---------- ЛИСТВЕННЫЕ ---------- */
/** 6 больших и 8 малых кластеров листвы (≈640 треугольников) */
export function broadFoliageGeo() {
  const r = rng(29), parts: THREE.BufferGeometry[] = [];
  const big: [number, number, number, number][] = [[0, 2.9, 0, 1.25], [0.75, 2.35, 0.35, 0.95], [-0.7, 2.4, -0.3, 1.0], [0.1, 3.55, 0.1, 0.9], [-0.35, 2.5, 0.75, 0.85], [0.45, 2.9, -0.7, 0.8]];
  big.forEach(([x, y, z, rad], i) => parts.push(piece(ico(rad, 1, 0.36 * rad, 30 + i), [x, y, z], [r() * 3, r() * 6, 0], [1, 0.88, 1], { lo: 0.68, hi: 1.2, vary: 0.1 }, r)));
  for (let i = 0; i < 8; i++) {
    const a = i * 0.785 + r() * 0.5, d = 1.15 + r() * 0.5, rad = 0.38 + r() * 0.2;
    parts.push(piece(ico(rad, 0, 0.3 * rad, 50 + i), [Math.cos(a) * d, 2.05 + r() * 1.35, Math.sin(a) * d], [r() * 3, r() * 3, 0], 1, { lo: 0.62, hi: 1.12, vary: 0.12 }, r));
  }
  return merge(parts);
}
/** ствол: расширение, наружные корни, три сучка-ветви (≈190 треугольников) */
export function broadTrunkGeo() {
  const r = rng(41), parts: THREE.BufferGeometry[] = [], bark = new THREE.Color(TRUNK_HEX);
  parts.push(piece(jitter(cyl(0.2, 0.34, 2.5, 8, 3), 0.05, 61), [0, 1.25, 0], null, 1, { color: bark, lo: 0.7, hi: 1.05, vary: 0.1 }, r));
  parts.push(piece(cyl(0.34, 0.56, 0.36, 8), [0, 0.17, 0], null, 1, { color: bark, lo: 0.6, hi: 0.8, vary: 0.08 }, r));
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + r(), y = 1.75 + i * 0.22, dir: V3 = [Math.cos(a) * 0.65, 0.8, Math.sin(a) * 0.65];
    parts.push(piece(cyl(0.07, 0.13, 1.2, 5), [dir[0] * 0.55 + Math.cos(a) * 0.12, y + dir[1] * 0.5, dir[2] * 0.55 + Math.sin(a) * 0.12], aim(dir), 1, { color: bark, lo: 0.85, hi: 1.1, vary: 0.08 }, r));
  }
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + 1 + r(), dir: V3 = [Math.cos(a), -0.12, Math.sin(a)];
    parts.push(piece(cone(0.12, 0.8, 5), [dir[0] * 0.52, 0.06, dir[2] * 0.52], aim(dir), 1, { color: bark, lo: 0.6, hi: 0.85 }, r));
  }
  return merge(parts);
}
/** сухое дерево: изломанный ствол, шесть сучьев, веточки (≈150 треугольников) */
export function deadTrunkGeo() {
  const r = rng(53), parts: THREE.BufferGeometry[] = [], bark = new THREE.Color(DEAD_HEX);
  parts.push(piece(jitter(cyl(0.1, 0.3, 3.4, 6, 4), 0.07, 71), [0, 1.7, 0], null, 1, { color: bark, lo: 0.65, hi: 1.05, vary: 0.1 }, r));
  parts.push(piece(cyl(0.3, 0.46, 0.3, 6), [0, 0.15, 0], null, 1, { color: bark, lo: 0.6, hi: 0.8 }, r));
  const br: [number, number, number][] = [[0.5, 2.4, 0.8], [-0.5, 2.0, -0.7], [0.3, 2.9, -0.6], [-0.4, 2.7, 0.6], [0.6, 1.7, -0.4], [-0.2, 3.2, 0.3]];
  br.forEach(([x, y, a], i) => {
    const ang = a * 3 + i * 1.3, dir: V3 = [Math.cos(ang), 0.75, Math.sin(ang)], L = 1.1 - i * 0.08;
    parts.push(piece(cyl(0.025, 0.08, L, 4), [dir[0] * 0.3 + x * 0.1, y + dir[1] * L * 0.35, dir[2] * 0.3 + x * 0.1], aim(dir), 1, { color: bark, lo: 0.8, hi: 1.1 }, r));
    parts.push(piece(cyl(0.01, 0.03, 0.5, 3), [dir[0] * (0.3 + L * 0.7), y + dir[1] * L * 0.7 + 0.15, dir[2] * (0.3 + L * 0.7)], aim([dir[0] + 0.5, 1, dir[2] - 0.4]), 1, { color: bark, lo: 0.85, hi: 1.1 }, r));
  });
  return merge(parts);
}

/* ---------- КАМНИ ----------
   Валуны — сглаженные «речные» глыбы со сколами: шумовое смещение, плоские грани, мягкие нормали,
   запечённая раскраска (тёплый серо-бежевый, тень снизу, светлые кромки, мох сверху). */
const STONE_PAL = pal3('#4a4038', '#8c7e69', '#d0bf9a');
const IRON_PAL = pal3('#3c2a25', '#7a5646', '#b58a6c');
const MOSS_A = hex('#68843b'), MOSS_B = hex('#465d2b'); // мох — олива в тон кронам и траве (был ярко-зелёный)

function rockColor(seed: number, pal: Pal3, moss: number): ColorFn {
  const c = new THREE.Color(), m = new THREE.Color();
  return (p, n) => {
    const nz = vnoise3(p.x * 3.1 + seed, p.y * 3.1, p.z * 3.1), nz2 = vnoise3(p.x * 9 + seed, p.y * 9 - seed, p.z * 9);
    const L = (n.y * 0.5 + 0.5) * 0.5 + (nz - 0.5) * 0.55 + (nz2 - 0.5) * 0.2 + 0.04;
    ramp(pal, L, c);
    if (moss > 0) { const k = sstep(0.45, 0.8, n.y + (nz - 0.5) * 0.6) * moss; m.copy(MOSS_B).lerp(MOSS_A, nz2); c.lerp(m, Math.min(1, k * 1.15)); }
    return c;
  };
}
/** один валун: pos — центр, sc — полуоси, detail 0–2, moss 0..1 — доля мха сверху */
function boulder(seed: number, pos: V3, sc: V3, yaw: number, pal: Pal3, moss: number, detail = 1) {
  return blob({ detail, amp: 0.26, seed, scale: sc, pos, q: yawPitch(yaw), cuts: 6, cutD: 0.64, color: rockColor(seed, pal, moss) });
}

export const rockMat = (() => {
  const mat = applySnow(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94 }), { lo: 0.42, hi: 0.7 });
  const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = function (this: THREE.Material, shader: any, renderer: any) {
    prev.call(this, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + GLSL_NOISE)
      .replace('#include <color_fragment>', `#include <color_fragment>
        { float g_ = vn3_(vWPos * 7.0) * 0.6 + vn3_(vWPos * 19.0) * 0.4; diffuseColor.rgb *= 0.86 + 0.28 * g_; }`);
  };
  mat.customProgramCacheKey = () => key + '|rock';
  mat.needsUpdate = true;
  return mat;
})();

/** простой валун — для логовищ, пещер и т.п. (без раскраски: цвет задаёт материал) */
export function rockGeo(seed = 3) {
  const g = boulder(seed, [0, 0, 0], [1, 1, 1], seed, STONE_PAL, 0, 1);
  g.deleteAttribute('color'); return g;
}
/** Кластер для россыпи: главный валун, 2–3 спутника, щебень. Цвет — через instanceColor (почти белый множитель). */
export function rockClusterGeo(seed: number) {
  const r = rng(seed * 7 + 3), parts: THREE.BufferGeometry[] = [];
  parts.push(boulder(seed, [0, 0.14, 0], [1.05, 0.74, 0.95], r() * 6, STONE_PAL, 0.8, 2));
  const n = 2 + Math.floor(r() * 2);
  for (let i = 0; i < n; i++) {
    const a = r() * 6.28, d = 0.9 + r() * 0.5, s = 0.34 + r() * 0.28;
    parts.push(boulder(seed + i + 1, [Math.cos(a) * d, s * 0.2, Math.sin(a) * d], [s * 1.1, s * 0.8, s], r() * 6, STONE_PAL, 0.4, 1));
  }
  for (let i = 0; i < 4; i++) {
    const a = r() * 6.28, d = 1.25 + r() * 0.9, s = 0.09 + r() * 0.1;
    parts.push(boulder(seed + 9 + i, [Math.cos(a) * d, s * 0.35, Math.sin(a) * d], [s * 1.2, s * 0.75, s], r() * 6, STONE_PAL, 0, 0));
  }
  return mergeAll(parts);
}

/** Ресурсная россыпь: 6–8 валунов, «шапки» сверху, щебень по кругу; у железа — рудные наросты и кристаллы. */
export function makeStoneNode(kind: 'stone' | 'iron', seed: number) {
  const g = new THREE.Group();
  const r = rng(seed);
  const pal = kind === 'stone' ? STONE_PAL : IRON_PAL, moss = kind === 'stone' ? 0.7 : 0.15;
  const parts: THREE.BufferGeometry[] = [];
  const n = 6 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    const s = 0.5 + r() * 1.05, a = r() * 6.28, d = r() * 1.35;
    parts.push(boulder(seed + i, [Math.cos(a) * d, s * 0.4, Math.sin(a) * d], [s, s * (0.65 + r() * 0.4), s * (0.85 + r() * 0.3)], r() * 6, pal, moss, 2));
  }
  for (let i = 0; i < 2; i++) {
    const s = 0.42 + r() * 0.25;
    parts.push(boulder(seed + 40 + i, [(r() - 0.5) * 0.9, 0.95 + r() * 0.35, (r() - 0.5) * 0.9], [s, s * 0.75, s], r() * 6, pal, moss, 1));
  }
  for (let i = 0; i < 9; i++) {
    const s = 0.1 + r() * 0.14, a = r() * 6.28, d = 1.5 + r() * 1.0;
    parts.push(boulder(seed + 60 + i, [Math.cos(a) * d, s * 0.4, Math.sin(a) * d], [s * 1.2, s * 0.7, s], r() * 6, pal, 0, 0));
  }
  const body = new THREE.Mesh(mergeAll(parts), rockMat); body.castShadow = true; body.receiveShadow = true; g.add(body);
  if (kind === 'iron') {
    const ore: THREE.BufferGeometry[] = [], cry: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 10; i++) {
      const a = r() * 6.28, d = r() * 1.2;
      ore.push(piece(ico(1, 0, 0.3, seed + 80 + i), [Math.cos(a) * d, 0.55 + r() * 0.9, Math.sin(a) * d], [r() * 3, r() * 3, r() * 3], [0.2, 0.2 * (1.2 + r() * 0.8), 0.2], {}, r));
    }
    for (let i = 0; i < 6; i++) {
      const a = r() * 6.28, d = r() * 1.2;
      cry.push(piece(new THREE.OctahedronGeometry(0.16, 0), [Math.cos(a) * d, 0.7 + r() * 0.8, Math.sin(a) * d], [(r() - 0.5) * 0.8, r() * 6, (r() - 0.5) * 0.8], [0.8, 2.2 + r(), 0.8], {}, r));
    }
    const o = new THREE.Mesh(merge(ore), cm(0xb8602c, 0.5, 0x5a2008, 0.35)); o.castShadow = true; g.add(o);
    const c = new THREE.Mesh(merge(cry), cm(0x8fb2e0, 0.3, 0x2a4a80, 0.6)); c.castShadow = true; g.add(c);
  }
  return g;
}

/* ---------- КУСТЫ ---------- */
const bushMats = new Map<number, THREE.Material>();
/** кусты зимой покрываются снегом */
const bushMat = (h: number) => { let m = bushMats.get(h); if (!m) { m = applySnow(new THREE.MeshStandardMaterial({ color: h, roughness: 0.9 }), { lo: 0.3, hi: 0.6, all: 0.5 }); bushMats.set(h, m); } return m; };
const bushGeos = [0, 1, 2].map(i => { const g = blob({ detail: 1, amp: 0.2, seed: 5 + i * 3, scale: 1, pos: [0, 0, 0] }); g.deleteAttribute('color'); return g; });
export function makeBush(berries: boolean) {
  const g = new THREE.Group();
  const gc = GRASS_PROP.bush;
  const blobs: [number, number, number, number, number][] = [[0, 0.4, 0, 0.55, 0], [0.4, 0.3, 0.1, 0.4, 1], [-0.3, 0.3, -0.2, 0.4, 2], [0.05, 0.64, -0.05, 0.35, 1], [-0.38, 0.28, 0.25, 0.3, 0], [0.3, 0.3, -0.3, 0.3, 2], [0.0, 0.3, 0.42, 0.28, 1]];
  blobs.forEach(([x, y, z, rr, c], i) => { const m = add(g, bushGeos[i % 3], bushMat(gc[c]), x, y, z); m.scale.set(rr * 1.05, rr * (i === 0 ? 0.8 : 0.92), rr * 1.05); });
  if (berries) for (let i = 0; i < 9; i++) add(g, sphG(0.07, 0), cm(0xb8323c, 0.5), Math.sin(i * 2.4) * 0.62, 0.35 + (i % 3) * 0.14, Math.cos(i * 2.4) * 0.62);
  return g;
}
