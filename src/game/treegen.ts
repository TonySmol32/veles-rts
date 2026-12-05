import * as THREE from 'three';
import { blob, tube, mergeAll, pal3, ramp, clamp01, vnoise3, yawPitch, type V3, type ColorFn, type Pal3 } from './stylize';
import { rng } from './util';

/* =====================================================================
   Деревья в стиле Northgard — собираются из мягких комков:
   • ель — ярусы «лап» (вытянутые комки, опущенные вниз), тёмно-бирюзовая тень → жёлто-зелёный свет;
   • дуб — густая «цветная капуста» из больших и малых комков, толстый ствол с наплывом корней;
   • берёза — лёгкая овальная крона, тонкий белый ствол.
   Раскраска запекается в вершины (тень снизу и внутри, свет сверху), нормали сглажены и
   направлены от центра кроны — отдельные комки читаются как один пушистый объём.
   Три уровня детализации на породу. Все размеры — в игровых единицах (H — высота дерева).
   ===================================================================== */
export const TREE_PAL: Record<'fir' | 'birch' | 'oak', Pal3> = {
  fir: pal3('#0a2d34', '#256638', '#9ec24c'),
  birch: pal3('#2f6a34', '#6aa236', '#bcd65a'),
  oak: pal3('#1a4730', '#478a30', '#9fc048'),
};
const BARK: Record<'fir' | 'birch' | 'oak', Pal3> = {
  fir: pal3('#24170f', '#4a3322', '#7b5a3a'),
  oak: pal3('#2a1d14', '#54402c', '#8a6c4a'),
  birch: pal3('#6e6a5e', '#d6d2c2', '#f3f0e6'),
};

export interface TreeParts { foliage: THREE.BufferGeometry; trunk: THREE.BufferGeometry; cy: number; radius: number }

function foliageColor(p: Pal3, y0: number, y1: number, seed: number, upW: number, hW: number): ColorFn {
  const c = new THREE.Color();
  return (pt, n) => {
    const hh = clamp01((pt.y - y0) / (y1 - y0));
    const nz = vnoise3(pt.x * 2.4 + seed, pt.y * 2.4, pt.z * 2.4);
    const L = (n.y * 0.5 + 0.5) * upW + hh * hW - 0.12 + (nz - 0.5) * 0.42;
    return ramp(p, L, c);
  };
}
function barkColor(p: Pal3, seed: number) {
  const c = new THREE.Color();
  return (pt: THREE.Vector3, t: number) => ramp(p, 0.22 + t * 0.55 + (vnoise3(pt.x * 6 + seed, pt.y * 3, pt.z * 6) - 0.5) * 0.3, c);
}

/* ---------- ЕЛЬ ---------- */
export function firParts(H: number, lod: number, seed: number): TreeParts {
  const rnd = rng(seed * 7 + 1), parts: THREE.BufferGeometry[] = [];
  const tiers = [8, 6, 4][lod], detail = lod === 0 ? 1 : 0, mulN = [1, 0.75, 0.5][lod];
  const Rmax = H * 0.27, col = foliageColor(TREE_PAL.fir, H * 0.1, H, seed, 0.6, 0.55);
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const yb = H * (0.17 + 0.7 * Math.pow(t, 0.92));
    const ri = Rmax * (1 - 0.87 * Math.pow(t, 0.82));
    const n = Math.max(3, Math.round((8.5 - 5.5 * t) * mulN));
    const off = rnd() * 6.283;
    const crown: V3 = [0, yb - ri * 0.25, 0];
    for (let k = 0; k < n; k++) {
      const a = off + ((k + (rnd() - 0.5) * 0.5) / n) * 6.2832;
      const reach = ri * (0.5 + 0.12 * rnd());
      const len = ri * (0.62 + 0.16 * rnd()), wid = ri * (0.38 + 0.08 * rnd()), hgt = ri * (0.27 + 0.06 * rnd());
      const droop = 0.3 + 0.2 * rnd();
      parts.push(blob({
        detail, amp: 0.2, seed: seed + i * 11 + k, scale: [len, hgt, wid], pos: [Math.cos(a) * reach, yb - reach * 0.16 + hgt * 0.15, Math.sin(a) * reach],
        q: yawPitch(-a, -droop), crown, normK: 0.62, color: col,
      }));
    }
    parts.push(blob({ detail, amp: 0.16, seed: seed + i * 5, scale: [ri * 0.62, ri * 0.4, ri * 0.62], pos: [0, yb + ri * 0.1, 0], crown, normK: 0.5, color: col }));
  }
  parts.push(blob({ detail: 0, amp: 0.1, seed: seed + 99, scale: [H * 0.05, H * 0.1, H * 0.05], pos: [0, H * 0.935, 0], crown: [0, H * 0.8, 0], normK: 0.4, color: col }));
  const hp: V3[] = [], rd: number[] = [], seg = lod === 0 ? 7 : 5, N = 6;
  for (let i = 0; i < N; i++) { const t = i / (N - 1); hp.push([Math.sin(t * 2 + seed) * H * 0.01, -H * 0.04 + t * H * 0.9, 0]); rd.push(H * (0.05 - 0.036 * t)); }
  return { foliage: mergeAll(parts), trunk: tube(hp, rd, seg, barkColor(BARK.fir, seed), 0.55, seed), cy: H * 0.52, radius: Rmax * 1.02 };
}

/* ---------- ДУБ ---------- */
export function oakParts(H: number, lod: number, seed: number): TreeParts {
  const rnd = rng(seed * 5 + 3), parts: THREE.BufferGeometry[] = [];
  const Rc = H * 0.3, cc: V3 = [0, H * 0.66, 0], d0 = lod === 0 ? 2 : lod === 1 ? 1 : 0, d1 = lod === 0 ? 1 : 0;
  const col = foliageColor(TREE_PAL.oak, H * 0.4, H, seed, 0.7, 0.55);
  const add = (x: number, y: number, z: number, r: number, sq: number, det: number, amp = 0.22) =>
    parts.push(blob({ detail: det, amp, seed: seed + parts.length * 3, scale: [r, r * sq, r], pos: [x, y, z], q: yawPitch(rnd() * 6), crown: cc, normK: 0.72, color: col }));
  add(0, H * 0.68, 0, Rc, 0.86, d0);
  if (lod < 2) {
    const nRing = lod === 0 ? 6 : 5;
    for (let k = 0; k < nRing; k++) { const a = (k / nRing) * 6.283 + rnd() * 0.5; add(Math.cos(a) * H * 0.235, H * (0.6 + rnd() * 0.14), Math.sin(a) * H * 0.235, H * 0.2 * (0.9 + rnd() * 0.25), 0.85, d0); }
    add(H * 0.04, H * 0.89, -H * 0.03, H * 0.17, 0.85, d1); if (lod === 0) add(-H * 0.07, H * 0.84, H * 0.06, H * 0.15, 0.85, d1);
    const nLow = lod === 0 ? 4 : 3;
    for (let k = 0; k < nLow; k++) { const a = (k / nLow) * 6.283 + 0.8; add(Math.cos(a) * H * 0.31, H * 0.52, Math.sin(a) * H * 0.31, H * 0.14, 0.8, d1); }
    if (lod === 0) for (let k = 0; k < 11; k++) {
      const a = rnd() * 6.283, e = (rnd() - 0.3) * 1.3, rr = Rc * 1.08;
      add(cc[0] + Math.cos(a) * Math.cos(e) * rr, cc[1] + Math.sin(e) * rr * 0.9, cc[2] + Math.sin(a) * Math.cos(e) * rr, H * (0.075 + rnd() * 0.03), 0.9, 1, 0.28);
    }
  } else {
    add(H * 0.14, H * 0.8, H * 0.05, H * 0.18, 0.85, 0); add(-H * 0.15, H * 0.6, -H * 0.05, H * 0.2, 0.85, 0);
  }
  const seg = lod === 0 ? 8 : 5, N = 6, hp: V3[] = [], rd: number[] = [];
  for (let i = 0; i < N; i++) { const t = i / (N - 1); hp.push([Math.sin(t * 2.4 + seed) * H * 0.025, -H * 0.04 + t * H * 0.7, Math.cos(t * 1.9 + seed) * H * 0.02]); rd.push(H * (0.062 - 0.03 * t)); }
  const trunks: THREE.BufferGeometry[] = [tube(hp, rd, seg, barkColor(BARK.oak, seed), 0.7, seed)];
  if (lod < 2) for (let k = 0; k < 3; k++) {
    const a = k * 2.1 + rnd(), L = H * 0.26;
    const bp: V3[] = [[0, H * 0.4, 0], [Math.cos(a) * L * 0.5, H * 0.52, Math.sin(a) * L * 0.5], [Math.cos(a) * L, H * 0.66, Math.sin(a) * L]];
    trunks.push(tube(bp, [H * 0.032, H * 0.024, H * 0.014], 5, barkColor(BARK.oak, seed + k), 0, seed));
  }
  return { foliage: mergeAll(parts), trunk: mergeAll(trunks), cy: cc[1], radius: Rc * 1.55 };
}

/* ---------- БЕРЁЗА ---------- */
export function birchParts(H: number, lod: number, seed: number): TreeParts {
  const rnd = rng(seed * 3 + 9), parts: THREE.BufferGeometry[] = [];
  const cc: V3 = [0, H * 0.68, 0], det = lod === 0 ? 1 : 0, col = foliageColor(TREE_PAL.birch, H * 0.4, H, seed, 0.65, 0.5);
  const N = [9, 6, 3][lod];
  for (let k = 0; k < N; k++) {
    const t = N === 1 ? 0 : k / (N - 1), a = k * 2.4 + rnd();
    const r = H * (0.115 + 0.07 * rnd()), ring = H * 0.15 * (k === 0 ? 0 : 0.5 + 0.5 * rnd());
    parts.push(blob({ detail: det, amp: 0.32, seed: seed + k * 4, scale: [r, r * 1.1, r], pos: [Math.cos(a) * ring, H * (0.46 + 0.46 * t), Math.sin(a) * ring], q: yawPitch(rnd() * 6), crown: cc, normK: 0.65, color: col }));
  }
  if (lod < 2) parts.push(blob({ detail: det, amp: 0.2, seed: seed + 77, scale: [H * 0.12, H * 0.13, H * 0.12], pos: [H * 0.02, H * 0.97, 0], crown: cc, normK: 0.6, color: col }));
  const hp: V3[] = [], rd: number[] = [], Nn = 6, seg = lod === 0 ? 6 : 4;
  for (let i = 0; i < Nn; i++) { const t = i / (Nn - 1); hp.push([Math.sin(t * 3 + seed) * H * 0.03, -H * 0.03 + t * H * 0.8, Math.cos(t * 2.3 + seed) * H * 0.02]); rd.push(H * (0.028 - 0.016 * t)); }
  const trunks: THREE.BufferGeometry[] = [tube(hp, rd, seg, barkColor(BARK.birch, seed), 0.25, seed)];
  if (lod < 2) for (let k = 0; k < 2; k++) {
    const a = k * 3 + rnd(), L = H * 0.2;
    trunks.push(tube([[hp[3][0], H * 0.5, hp[3][2]], [hp[3][0] + Math.cos(a) * L * 0.5, H * 0.6, hp[3][2] + Math.sin(a) * L * 0.5], [hp[3][0] + Math.cos(a) * L, H * 0.72, hp[3][2] + Math.sin(a) * L]], [H * 0.012, H * 0.009, H * 0.006], 4, barkColor(BARK.birch, seed + k), 0, seed));
  }
  return { foliage: mergeAll(parts), trunk: mergeAll(trunks), cy: cc[1], radius: H * 0.3 };
}
