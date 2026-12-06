import * as THREE from 'three';
import { blob, tube, mergeAll, pal3, ramp, clamp01, sstep, vnoise3, yawPitch, type V3, type ColorFn, type Pal3 } from './stylize';
import { rng } from './util';

/* =====================================================================
   Деревья в стиле Northgard:
   • ель — СТРОЙНЫЙ ОСТРЫЙ конус: ярусы-«юбки» с зубчатыми свисающими лапами (каждая лапа — острый клык),
     каждый ярус заканчивается иглой, вершина — тонкий шпиль. Раскраска запекается в вершины:
     светлая молодая хвоя на верхней грани яруса, тёмные складки между лапами и под ярусом;
   • дуб — густая «цветная капуста» из больших и малых комков, толстый ствол с наплывом корней;
   • берёза — лёгкая овальная крона, тонкий белый ствол.
   У лиственных раскраска запекается в вершины (тень снизу и внутри, свет сверху), нормали сглажены и
   направлены от центра кроны — отдельные комки читаются как один пушистый объём.
   Верх кроны приглушён (темнее и зеленее), чтобы под высоким солнцем не «выгорал» в жёлтый.
   Три уровня детализации на породу. Все размеры — в игровых единицах (H — высота дерева).
   ===================================================================== */
export const TREE_PAL: Record<'fir' | 'birch' | 'oak', Pal3> = {
  fir: pal3('#08272d', '#1b5032', '#4f7c38'),
  // лиственные: темнее и холоднее прежнего (изумрудно-зелёные, свет без жёлтизны) — крона читается на жёлто-оливковой траве, а не сливается с ней
  birch: pal3('#1d4a30', '#33702f', '#58893a'),
  oak: pal3('#0f2e26', '#245a28', '#427030'),
};
const BARK: Record<'fir' | 'birch' | 'oak', Pal3> = {
  fir: pal3('#24170f', '#4a3322', '#7b5a3a'),
  oak: pal3('#2a1d14', '#54402c', '#8a6c4a'),
  birch: pal3('#6e6a5e', '#d6d2c2', '#f3f0e6'),
};

export interface TreeParts { foliage: THREE.BufferGeometry; trunk: THREE.BufferGeometry; cy: number; radius: number }

/** Раскраска кроны. Грани, смотрящие вверх (на солнце), глубже и темнее — «подкраска сверху»:
 *  иначе верх кроны под высоким солнцем и ACES-тонмаппингом выгорает в светло-жёлтый. */
const topTint = (c: THREE.Color, ny: number, hh: number) => {
  const up = sstep(0.45, 0.95, ny) * (0.55 + 0.45 * hh);
  c.multiplyScalar(1 - 0.31 * up);
  c.r *= 1 - 0.09 * up; c.b *= 1 + 0.06 * up;
  return c;
};
function foliageColor(p: Pal3, y0: number, y1: number, seed: number, upW: number, hW: number): ColorFn {
  const c = new THREE.Color();
  return (pt, n) => {
    const hh = clamp01((pt.y - y0) / (y1 - y0));
    const nz = vnoise3(pt.x * 2.4 + seed, pt.y * 2.4, pt.z * 2.4);
    const L = (n.y * 0.5 + 0.5) * upW + hh * hW - 0.12 + (nz - 0.5) * 0.42;
    return topTint(ramp(p, L, c), n.y, hh);
  };
}
function barkColor(p: Pal3, seed: number) {
  const c = new THREE.Color();
  return (pt: THREE.Vector3, t: number) => ramp(p, 0.22 + t * 0.55 + (vnoise3(pt.x * 6 + seed, pt.y * 3, pt.z * 6) - 0.5) * 0.3, c);
}

/* ---------- ЕЛЬ ---------- */
/** Вершина яруса: положение и «смещение света» (apex светлее, складки и низ — темнее). */
interface FV { p: V3; b: number }
export function firParts(H: number, lod: number, seed: number): TreeParts {
  const TAU = Math.PI * 2;
  // ФОРМА дерева одна на всех LOD: число ярусов, их высота, радиус, поворот и наклон зависят только от seed.
  // Дальний LOD отличается лишь числом зубчатых лап на ярус (K0) и отсутствием тёмного «низа» ярусов — силуэт тот же.
  const T = 9, K0 = [11, 9, 7][lod]; // ярусов (всегда 9); лап на нижнем ярусе
  const Rmax = H * 0.25;
  const pos: number[] = [], cl: number[] = [], nr: number[] = [];
  const col = new THREE.Color(), P = new THREE.Vector3(), nn = new THREE.Vector3(), rn = new THREE.Vector3();
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), fn = new THREE.Vector3(), hv = new THREE.Vector3();

  /** Цвет вершины: свет сверху + высота + пятна шума + смещение яруса, потом «подкраска сверху». */
  const paint = (p: THREE.Vector3, n: THREE.Vector3, bias: number) => {
    const hh = clamp01((p.y - H * 0.1) / (H * 0.9));
    const nz = vnoise3(p.x * 2.6 + seed, p.y * 2.6, p.z * 2.6);
    const L = (n.y * 0.5 + 0.5) * 0.46 + hh * 0.4 - 0.08 + (nz - 0.5) * 0.34 + bias;
    return topTint(ramp(TREE_PAL.fir, L, col), n.y, hh);
  };
  /** Треугольник без индексов: ориентируется наружу по hint, нормаль — граневая, чуть смягчённая «от оси». */
  const tri = (a: FV, b: FV, c: FV, hint: V3) => {
    A.set(a.p[0], a.p[1], a.p[2]); B.set(b.p[0], b.p[1], b.p[2]); C.set(c.p[0], c.p[1], c.p[2]);
    fn.crossVectors(e1.subVectors(B, A), e2.subVectors(C, A));
    if (fn.dot(hv.set(hint[0], hint[1], hint[2])) < 0) { const t = b; b = c; c = t; fn.negate(); }
    fn.normalize();
    for (const v of [a, b, c]) {
      P.set(v.p[0], v.p[1], v.p[2]);
      rn.set(P.x, (P.y - H * 0.45) * 0.5, P.z).normalize();
      nn.copy(fn).lerp(rn, 0.3).normalize();
      pos.push(P.x, P.y, P.z); nr.push(nn.x, nn.y, nn.z);
      const k = paint(P, nn, v.b); cl.push(k.r, k.g, k.b);
    }
  };

  for (let i = 0; i < T; i++) {
    const t = i / (T - 1);
    const yb = H * (0.13 + 0.64 * Math.pow(t, 0.92));                // нижняя кромка яруса (основание клыков)
    const top = i === T - 1 ? H : yb + H * (0.27 - 0.08 * t);         // вершина яруса — острие; у последнего — вершина дерева
    const h = top - yb;
    const ri = Rmax * (1 - 0.88 * Math.pow(t, 0.8));                  // радиус по кончикам лап
    const rnd = rng(seed * 7 + 1 + i * 977);                          // свой поток случайных чисел у каждого яруса
    const rot = rnd() * TAU, lx = (rnd() - 0.5) * H * 0.016, lz = (rnd() - 0.5) * H * 0.016, kj = rnd(); // поворот, лёгкий наклон оси (не зависят от LOD)
    const K = Math.max(4, Math.round(K0 * (1 - 0.42 * t) + (kj - 0.5) * 1.1));
    const N = K * 2;
    const yA = yb + h * 0.5;
    const droop = Math.min(H * (0.035 + 0.02 * (1 - t)), ri * 0.55 + H * 0.01);
    const apex: FV = { p: [lx, top, lz], b: 0.16 };
    const base: FV = { p: [lx, yb + h * 0.22, lz], b: -0.34 };
    const ringA: FV[] = [], ringB: FV[] = [];
    for (let j = 0; j < N; j++) {
      const tip = j % 2 === 0;
      const a = rot + (j / N) * TAU + (tip ? (rnd() - 0.5) * 0.2 : 0), ca = Math.cos(a), sa = Math.sin(a);
      if (tip) {
        const rt = ri * (0.8 + 0.32 * rnd()), d = droop * (0.6 + 0.9 * rnd());
        ringA.push({ p: [lx + ca * rt * 0.4, yA + h * 0.03 * (rnd() - 0.5), lz + sa * rt * 0.4], b: 0.05 });
        ringB.push({ p: [lx + ca * rt, yb - d, lz + sa * rt], b: -0.02 });
      } else {
        ringA.push({ p: [lx + ca * ri * 0.24, yA + h * 0.07, lz + sa * ri * 0.24], b: -0.08 });
        ringB.push({ p: [lx + ca * ri * (0.46 + 0.1 * rnd()), yb + h * (0.13 + 0.05 * rnd()), lz + sa * ri * (0.46 + 0.1 * rnd())], b: -0.22 });
      }
    }
    for (let j = 0; j < N; j++) {
      const j1 = (j + 1) % N, a0 = ringA[j], a1 = ringA[j1], b0 = ringB[j], b1 = ringB[j1];
      // верхний конус яруса: остриё → кольцо A
      tri(apex, a0, a1, [(a0.p[0] + a1.p[0]) * 0.5 - lx, 0.5, (a0.p[2] + a1.p[2]) * 0.5 - lz]);
      // «юбка»: кольцо A → зубчатая кромка B
      const hx = (a0.p[0] + a1.p[0] + b0.p[0] + b1.p[0]) * 0.25 - lx, hz = (a0.p[2] + a1.p[2] + b0.p[2] + b1.p[2]) * 0.25 - lz;
      tri(a0, b0, b1, [hx, 0.25, hz]); tri(a0, b1, a1, [hx, 0.25, hz]);
      // низ яруса — тёмный, снизу почти не виден
      if (lod < 2) tri(b0, b1, base, [0, -1, 0]);
    }
  }

  const foliage = new THREE.BufferGeometry();
  foliage.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  foliage.setAttribute('normal', new THREE.Float32BufferAttribute(nr, 3));
  foliage.setAttribute('color', new THREE.Float32BufferAttribute(cl, 3));

  const hp: V3[] = [], rd: number[] = [], seg = lod === 0 ? 7 : 5, N = 6;
  for (let i = 0; i < N; i++) { const t = i / (N - 1); hp.push([Math.sin(t * 2 + seed) * H * 0.008, -H * 0.04 + t * H * 0.84, 0]); rd.push(H * (0.046 - 0.033 * t)); }
  return { foliage, trunk: tube(hp, rd, seg, barkColor(BARK.fir, seed), 0.55, seed), cy: H * 0.52, radius: Rmax * 1.04 };
}

/** Голые ветви лиственных: зимой, когда листвы нет, остаётся эта сеть ветвей (летом она спрятана в кроне).
 *  Главные сучья расходятся от ствола вверх и в стороны, на каждом — по несколько веточек. */
function bareLimbs(H: number, lod: number, seed: number, R: number, pal: Pal3, y0: number, y1: number): THREE.BufferGeometry[] {
  const rnd = rng(seed * 13 + 5), out: THREE.BufferGeometry[] = [], col = barkColor(pal, seed + 3), nL = [7, 5, 4][lod], r0 = H * 0.016;
  for (let k = 0; k < nL; k++) {
    const a = (k / nL) * Math.PI * 2 + rnd() * 0.8, yb = H * (y0 + rnd() * (y1 - y0)), reach = R * (0.5 + rnd() * 0.35), up = H * (0.2 + rnd() * 0.18), c = Math.cos(a), s = Math.sin(a);
    const p0: V3 = [0, yb, 0], p1: V3 = [c * reach * 0.5, yb + up * 0.5, s * reach * 0.5], p2: V3 = [c * reach, yb + up, s * reach];
    out.push(lod === 2 ? tube([p0, p2], [r0, r0 * 0.4], 3, col, 0, seed + k) : tube([p0, p1, p2], [r0, r0 * 0.65, r0 * 0.3], 4, col, 0, seed + k));
    if (lod < 2) for (let q = 0; q < (lod === 0 ? 3 : 1); q++) {
      const f = 0.3 + q * 0.3, ps: V3 = f < 0.5 ? [p0[0] + (p1[0] - p0[0]) * f * 2, p0[1] + (p1[1] - p0[1]) * f * 2, p0[2] + (p1[2] - p0[2]) * f * 2] : [p1[0] + (p2[0] - p1[0]) * (f - 0.5) * 2, p1[1] + (p2[1] - p1[1]) * (f - 0.5) * 2, p1[2] + (p2[2] - p1[2]) * (f - 0.5) * 2];
      const b = a + (rnd() - 0.5) * 1.8, len = H * (0.1 + rnd() * 0.07);
      out.push(tube([ps, [ps[0] + Math.cos(b) * len, ps[1] + len * 0.75, ps[2] + Math.sin(b) * len]], [r0 * 0.5, r0 * 0.2], 3, col, 0, seed + k * 3 + q));
    }
  }
  return out;
}

/* ---------- ДУБ ---------- */
export function oakParts(H: number, lod: number, seed: number): TreeParts {
  const rnd = rng(seed * 5 + 3), parts: THREE.BufferGeometry[] = [];
  const Rc = H * 0.3, cc: V3 = [0, H * 0.66, 0], d0 = lod === 0 ? 2 : lod === 1 ? 1 : 0, d1 = lod === 0 ? 1 : 0;
  const col = foliageColor(TREE_PAL.oak, H * 0.4, H, seed, 0.7, 0.55);
  // ФОРМА кроны одна на всех LOD: расположение и размер каждого комка берутся в одном и том же порядке (случайные числа
  // расходуются всегда), а LOD меняет только детализацию комков и отбрасывает самые мелкие (maxLod — до какого LOD комок рисуется).
  let bi = 0; const gk = lod === 2 ? 1.06 : 1; // на дальнем LOD крупные комки чуть больше — вместо отброшенных нижних
  const add = (x: number, y: number, z: number, r: number, sq: number, det: number, amp = 0.22, maxLod = 2, big = false) => {
    const q = yawPitch(rnd() * 6), sd = seed + (bi++) * 3;
    if (lod > maxLod) return;
    const rr = big ? r * gk : r;
    parts.push(blob({ detail: det, amp, seed: sd, scale: [rr, rr * sq, rr], pos: [x, y, z], q, crown: cc, normK: 0.72, color: col }));
  };
  add(0, H * 0.68, 0, Rc, 0.86, d0, 0.22, 2, true);
  for (let k = 0; k < 6; k++) { const a = (k / 6) * 6.283 + rnd() * 0.5; add(Math.cos(a) * H * 0.235, H * (0.6 + rnd() * 0.14), Math.sin(a) * H * 0.235, H * 0.2 * (0.9 + rnd() * 0.25), 0.85, d0, 0.22, 2, true); }
  add(H * 0.04, H * 0.89, -H * 0.03, H * 0.17, 0.85, d1, 0.22, 2, true); add(-H * 0.07, H * 0.84, H * 0.06, H * 0.15, 0.85, d1, 0.22, 1);
  for (let k = 0; k < 4; k++) { const a = (k / 4) * 6.283 + 0.8; add(Math.cos(a) * H * 0.31, H * 0.52, Math.sin(a) * H * 0.31, H * 0.14, 0.8, d1, 0.22, 1); }
  for (let k = 0; k < 11; k++) {
    const a = rnd() * 6.283, e = (rnd() - 0.3) * 1.3, rr = Rc * 1.08;
    add(cc[0] + Math.cos(a) * Math.cos(e) * rr, cc[1] + Math.sin(e) * rr * 0.9, cc[2] + Math.sin(a) * Math.cos(e) * rr, H * (0.075 + rnd() * 0.03), 0.9, 1, 0.28, 0);
  }
  const seg = lod === 0 ? 8 : 5, N = 6, hp: V3[] = [], rd: number[] = [];
  for (let i = 0; i < N; i++) { const t = i / (N - 1); hp.push([Math.sin(t * 2.4 + seed) * H * 0.025, -H * 0.04 + t * H * 0.7, Math.cos(t * 1.9 + seed) * H * 0.02]); rd.push(H * (0.062 - 0.03 * t)); }
  const trunks: THREE.BufferGeometry[] = [tube(hp, rd, seg, barkColor(BARK.oak, seed), 0.7, seed)];
  if (lod < 2) for (let k = 0; k < 3; k++) {
    const a = k * 2.1 + rnd(), L = H * 0.26;
    const bp: V3[] = [[0, H * 0.4, 0], [Math.cos(a) * L * 0.5, H * 0.52, Math.sin(a) * L * 0.5], [Math.cos(a) * L, H * 0.66, Math.sin(a) * L]];
    trunks.push(tube(bp, [H * 0.032, H * 0.024, H * 0.014], 5, barkColor(BARK.oak, seed + k), 0, seed));
  }
  trunks.push(...bareLimbs(H, lod, seed, Rc, BARK.oak, 0.45, 0.62));
  return { foliage: mergeAll(parts), trunk: mergeAll(trunks), cy: cc[1], radius: Rc * 1.55 };
}

/* ---------- БЕРЁЗА ---------- */
export function birchParts(H: number, lod: number, seed: number): TreeParts {
  const rnd = rng(seed * 3 + 9), parts: THREE.BufferGeometry[] = [];
  const cc: V3 = [0, H * 0.68, 0], det = lod === 0 ? 1 : 0, col = foliageColor(TREE_PAL.birch, H * 0.4, H, seed, 0.65, 0.5);
  // ФОРМА кроны одна на всех LOD: те же 9 комков в тех же местах (случайные числа берутся всегда одинаково).
  // На дальнем LOD рисуется каждый второй комок, чуть крупнее — по высоте и ширине крона та же.
  const N = 9;
  for (let k = 0; k < N; k++) {
    const t = k / (N - 1), a = k * 2.4 + rnd();
    const r = H * (0.115 + 0.07 * rnd()), ring = H * 0.15 * (k === 0 ? 0 : 0.5 + 0.5 * rnd());
    const q = yawPitch(rnd() * 6);
    if (lod === 2 && k % 2 === 1) continue;
    const rr = lod === 2 ? r * 1.22 : r;
    parts.push(blob({ detail: det, amp: 0.32, seed: seed + k * 4, scale: [rr, rr * 1.1, rr], pos: [Math.cos(a) * ring, H * (0.46 + 0.46 * t), Math.sin(a) * ring], q, crown: cc, normK: 0.65, color: col }));
  }
  if (lod < 2) parts.push(blob({ detail: det, amp: 0.2, seed: seed + 77, scale: [H * 0.12, H * 0.13, H * 0.12], pos: [H * 0.02, H * 0.97, 0], crown: cc, normK: 0.6, color: col }));
  const hp: V3[] = [], rd: number[] = [], Nn = 6, seg = lod === 0 ? 6 : 4;
  for (let i = 0; i < Nn; i++) { const t = i / (Nn - 1); hp.push([Math.sin(t * 3 + seed) * H * 0.03, -H * 0.03 + t * H * 0.8, Math.cos(t * 2.3 + seed) * H * 0.02]); rd.push(H * (0.028 - 0.016 * t)); }
  const trunks: THREE.BufferGeometry[] = [tube(hp, rd, seg, barkColor(BARK.birch, seed), 0.25, seed)];
  if (lod < 2) for (let k = 0; k < 2; k++) {
    const a = k * 3 + rnd(), L = H * 0.2;
    trunks.push(tube([[hp[3][0], H * 0.5, hp[3][2]], [hp[3][0] + Math.cos(a) * L * 0.5, H * 0.6, hp[3][2] + Math.sin(a) * L * 0.5], [hp[3][0] + Math.cos(a) * L, H * 0.72, hp[3][2] + Math.sin(a) * L]], [H * 0.012, H * 0.009, H * 0.006], 4, barkColor(BARK.birch, seed + k), 0, seed));
  }
  trunks.push(...bareLimbs(H, lod, seed, H * 0.24, BARK.birch, 0.4, 0.62)); // ветви не вылезают за крону летом
  return { foliage: mergeAll(parts), trunk: mergeAll(trunks), cy: cc[1], radius: H * 0.3 };
}
