import * as THREE from 'three';
import { blob, tube, mergeAll, pal3, hex, ramp, rampN, clamp01, sstep, vnoise3, crownBuf, crownGeo, addCluster, type V3, type Pal3 } from './stylize';
import { cellUV, DOME_CELLS, FAN_CELLS } from './leaves';
import { rng } from './util';

/* =====================================================================
   Деревья в стиле Northgard:
   • ель — СТРОЙНЫЙ ОСТРЫЙ конус: ярусы-«юбки» с зубчатыми свисающими лапами (каждая лапа — острый клык),
     каждый ярус заканчивается иглой, вершина — тонкий шпиль. Раскраска запекается в вершины:
     светлая молодая хвоя на верхней грани яруса, тёмные складки между лапами и под ярусом;
   • дуб и берёза — крона из 14–30 «листовых кластеров»-подушек (купол + веер карточек) на логичных ветвях: 3–5 основных ветвей видны
     сквозь крону, силуэт неровный, с «пальцами» и просветами. Нормали кластеров — сфера (направлены от центра кластера), цвет и AO запечены в вершины:
     низ подушки холодный сине-зелёный, верх тёплый жёлто-зелёный, в глубине кроны — холодная тень, но не чёрная. Атлас листьев — leaves.ts;
   • для карты теней у лиственных есть упрощённая крона (TreeParts.shadow) — карточки с вырезом тень не бросают.
   Пять форм на породу (у ели тоже), три уровня детализации. Все размеры — в игровых единицах (H — высота дерева).
   ===================================================================== */
/** Пять палитр ели (тень / середина / свет): у каждой формы свой оттенок хвои — тёмно-изумрудная, сизая голубая, молодая оливково-жёлтая,
 *  старая глубоко-бирюзовая и серо-оливковая с тёплыми сухими кончиками. Поверх — оттенок яруса, сезон (TREE_TINT) и оттенок самого дерева. */
export const FIR_PALS: Pal3[] = [
  // хвоя — тёмная, но тёплая и землистая (без сине-чёрных теней и бирюзы): родня оливковой траве и кронам лиственных
  pal3('#14281d', '#2b4a2c', '#5d7b3c'),
  pal3('#172d29', '#2f4e41', '#667f58'),
  pal3('#1c2d19', '#3d5a2a', '#82923f'),
  pal3('#15292a', '#2c4a3c', '#5b7757'),
  pal3('#28301e', '#4b5b35', '#8b9552'),
];
export const TREE_PAL = { fir: FIR_PALS[0] };
const BARK: Record<'fir' | 'birch' | 'oak', Pal3> = {
  fir: pal3('#24170f', '#4a3322', '#7b5a3a'),
  oak: pal3('#3a2a1d', '#6a5239', '#9a7b55'),
  birch: pal3('#6e6a5e', '#d6d2c2', '#f3f0e6'),
};

export interface TreeParts { foliage: THREE.BufferGeometry; trunk: THREE.BufferGeometry; cy: number; radius: number;
  /** упрощённая крона для карты теней (у лиственных: сама крона — карточки с вырезом — тень не бросает) */
  shadow?: THREE.BufferGeometry }

/** Раскраска кроны. Грани, смотрящие вверх (на солнце), глубже и темнее — «подкраска сверху»:
 *  иначе верх кроны под высоким солнцем и ACES-тонмаппингом выгорает в светло-жёлтый. */
const topTint = (c: THREE.Color, ny: number, hh: number) => {
  const up = sstep(0.45, 0.95, ny) * (0.55 + 0.45 * hh);
  c.multiplyScalar(1 - 0.31 * up);
  c.r *= 1 - 0.09 * up; c.b *= 1 + 0.06 * up;
  return c;
};
function barkColor(p: Pal3, seed: number) {
  const c = new THREE.Color();
  return (pt: THREE.Vector3, t: number) => ramp(p, 0.22 + t * 0.55 + (vnoise3(pt.x * 6 + seed, pt.y * 3, pt.z * 6) - 0.5) * 0.3, c);
}

/* ---------- ЕЛЬ ---------- */
/** Вершина яруса: положение и «смещение света» (apex светлее, складки и низ — темнее). */
interface FV { p: V3; b: number }
/** Параметры форм ели: число ярусов, ширина, начало кроны, разброс длины лап, «прореженность» нижних ярусов, лёгкая кривизна,
 *  палитра (FIR_PALS), показатель конуса (меньше — стройнее и острее, больше — «бочонок»), свисание лап. */
const FIR_V = [
  { T: 9, R: 1.0, s: 0.13, j: 0.1, sparse: 0.0, lean: 0.016, pal: 0, cone: 0.8, dr: 1.0 },   // классическая
  { T: 11, R: 0.9, s: 0.15, j: 0.17, sparse: 0.0, lean: 0.024, pal: 1, cone: 0.8, dr: 1.0 },  // многоярусная сизая
  { T: 8, R: 1.12, s: 0.2, j: 0.13, sparse: 0.3, lean: 0.03, pal: 2, cone: 0.8, dr: 1.0 },    // молодая, с редкими нижними ярусами
  { T: 13, R: 0.74, s: 0.1, j: 0.09, sparse: 0.0, lean: 0.01, pal: 3, cone: 0.68, dr: 0.7 },  // узкий шпиль: частые короткие ярусы до земли
  { T: 7, R: 1.22, s: 0.22, j: 0.22, sparse: 0.45, lean: 0.05, pal: 4, cone: 1.1, dr: 1.5 },  // старая широкая: «бочонок» с длинными свисающими лапами
];
export function firParts(H: number, lod: number, seed: number, v = 0): TreeParts {
  const vp = FIR_V[v % FIR_V.length];
  const TAU = Math.PI * 2;
  // ФОРМА дерева одна на всех LOD: число ярусов, их высота, радиус, поворот и наклон зависят только от seed.
  // Дальний LOD отличается лишь числом зубчатых лап на ярус (K0) и отсутствием тёмного «низа» ярусов — силуэт тот же.
  const T = vp.T, K0 = [14, 10, 7][lod]; // ярусов (по варианту); лап на нижнем ярусе
  const Rmax = H * 0.25 * vp.R, fpal = FIR_PALS[vp.pal];
  let tierTint: V3 = [1, 1, 1], tierBias = 0; // у каждого яруса свой лёгкий оттенок и яркость — ель не «покрашена одним цветом»
  const pos: number[] = [], cl: number[] = [], nr: number[] = [];
  const col = new THREE.Color(), P = new THREE.Vector3(), nn = new THREE.Vector3(), rn = new THREE.Vector3();
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), fn = new THREE.Vector3(), hv = new THREE.Vector3();

  /** Цвет вершины: свет сверху + высота + пятна шума + смещение яруса, потом «подкраска сверху». */
  const paint = (p: THREE.Vector3, n: THREE.Vector3, bias: number) => {
    const hh = clamp01((p.y - H * 0.1) / (H * 0.9));
    const nz = vnoise3(p.x * 2.6 + seed, p.y * 2.6, p.z * 2.6);
    const L = (n.y * 0.5 + 0.5) * 0.46 + hh * 0.4 - 0.08 + (nz - 0.5) * 0.34 + bias + tierBias;
    ramp(fpal, L, col); col.r *= tierTint[0]; col.g *= tierTint[1]; col.b *= tierTint[2];
    return topTint(col, n.y, hh);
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
    const yb = H * (vp.s + (0.77 - vp.s) * Math.pow(t, 0.92));                // нижняя кромка яруса (основание клыков)
    const top = i === T - 1 ? H : yb + H * (0.27 - 0.08 * t);         // вершина яруса — острие; у последнего — вершина дерева
    const h = top - yb;
    const ri = Rmax * (1 - 0.88 * Math.pow(t, vp.cone));                  // радиус по кончикам лап
    const rnd = rng(seed * 7 + 1 + i * 977);                          // свой поток случайных чисел у каждого яруса
    const tr = rng(seed * 11 + 5 + i * 31);                           // отдельный поток для оттенка яруса: форма от него не зависит
    tierBias = (tr() - 0.5) * 0.2; tierTint = [1 + (tr() - 0.5) * 0.2, 1 + (tr() - 0.5) * 0.1, 1 + (tr() - 0.5) * 0.24];
    const rot = rnd() * TAU, lx = (rnd() - 0.5) * H * vp.lean, lz = (rnd() - 0.5) * H * vp.lean, kj = rnd(), rj = 0.9 + rnd() * 0.2, thin = rnd() < vp.sparse * (1 - t) ? 0.55 : 1; // rj — своя ширина яруса, thin — редкий ярус (виден ствол) // поворот, лёгкий наклон оси (не зависят от LOD)
    const riJ = ri * rj * (0.9 + 0.1 * thin);
    const K = Math.max(4, Math.round(K0 * (1 - 0.42 * t) * (0.7 + 0.3 * thin) + (kj - 0.5) * 1.1));
    const N = K * 2;
    const yA = yb + h * 0.5;
    const droop = Math.min(H * (0.035 + 0.02 * (1 - t)) * vp.dr, riJ * 0.55 + H * 0.01);
    const apex: FV = { p: [lx, top, lz], b: 0.16 };
    const base: FV = { p: [lx, yb + h * 0.22, lz], b: -0.34 };
    const ringA: FV[] = [], ringB: FV[] = [];
    for (let j = 0; j < N; j++) {
      const tip = j % 2 === 0;
      const a = rot + (j / N) * TAU + (tip ? (rnd() - 0.5) * 0.2 : 0), ca = Math.cos(a), sa = Math.sin(a);
      if (tip) {
        const rt = riJ * (0.88 - vp.j + (0.24 + 2 * vp.j) * rnd()), d = droop * (0.45 + 1.1 * rnd());
        ringA.push({ p: [lx + ca * rt * 0.4, yA + h * 0.03 * (rnd() - 0.5), lz + sa * rt * 0.4], b: 0.05 });
        ringB.push({ p: [lx + ca * rt, yb - d, lz + sa * rt], b: -0.02 });
      } else {
        ringA.push({ p: [lx + ca * riJ * 0.24, yA + h * 0.07, lz + sa * riJ * 0.24], b: -0.08 });
        ringB.push({ p: [lx + ca * riJ * (0.46 + 0.1 * rnd()), yb + h * (0.13 + 0.05 * rnd()), lz + sa * riJ * (0.46 + 0.1 * rnd())], b: -0.22 });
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
  for (let i = 0; i < N; i++) { const t = i / (N - 1); hp.push([Math.sin(t * 2 + seed) * H * 0.008, -H * 0.04 + t * H * 0.84, 0]); rd.push(H * (0.046 - 0.033 * t) * (i === 0 ? 1.45 : i === 1 ? 1.15 : 1)); }
  const firTrunks: THREE.BufferGeometry[] = [tube(hp, rd, seg, barkColor(BARK.fir, seed), 0.55, seed)];
  if (lod < 2) { // корневые лапы и обломанные нижние сучья — ствол не «карандаш»
    const rr = rng(seed * 3 + 17), bc = barkColor(BARK.fir, seed + 5);
    for (let k = 0; k < 4; k++) { const a = k * 1.6 + rr(), c = Math.cos(a), s2 = Math.sin(a); firTrunks.push(tube([[c * H * 0.012, H * 0.03, s2 * H * 0.012], [c * H * 0.04, H * 0.0, s2 * H * 0.04], [c * H * 0.075, -H * 0.03, s2 * H * 0.075]], [H * 0.02, H * 0.014, H * 0.006], 4, bc, 0, seed + k)); }
    const nSt = v === 0 ? 2 : 4;
    for (let k = 0; k < nSt; k++) { const a = rr() * 6.28, y0 = H * (0.05 + rr() * (vp.s + 0.03 - 0.05)), L = H * (0.05 + rr() * 0.05); firTrunks.push(tube([[0, y0, 0], [Math.cos(a) * L, y0 + L * 0.35, Math.sin(a) * L]], [H * 0.009, H * 0.004], 3, bc, 0, seed + k)); }
  }
  return { foliage, trunk: mergeAll(firTrunks), cy: H * 0.52, radius: Rmax * 1.04 };
}

/* =====================================================================
   ЛИСТВЕННЫЕ (дуб, берёза): крона собрана из «листовых кластеров»-подушек на логичных ветвях.
   1) Скелет: ствол → развилка → 3–5 основных ветвей (изогнутые, тянутся вверх и в стороны) + «вожак» (продолжение ствола).
   2) Кластеры: на конце каждой ветви, на боковых веточках, на макушке, «юбочные» свисающие и добивка по поверхности кроны (14–30 штук).
      Каждый кластер соединён веточкой с ветвью — летом ветви видны сквозь просветы и из-под кроны, зимой остаётся полноценный голый скелет.
   3) Кластер = купол + веер карточек (см. stylize.ts → addCluster), нормали — сфера, цвет и AO запечены в вершины.
   4) Для теней — упрощённая крона: несколько низкополигональных эллипсоидов по группам кластеров (TreeParts.shadow).
   ФОРМА дерева не зависит от LOD: расположение и размер кластеров берутся из одного потока случайных чисел, LOD меняет только детализацию
   кластеров (сегменты купола, карточки) и число веточек.
   ===================================================================== */
/** Раскраска кроны: холодная глубина → холодный сине-зелёный (низ подушки) → средний зелёный → тёплый жёлто-зелёный (свет сверху / в центре). */
const CROWN_STOPS: Record<'oak' | 'birch', THREE.Color[]> = {
  // приглушённые землистые зелёные (мох, олива): тень — глубокий зелёный с чуть холодной нотой, свет — тёплая олива, без бирюзы и лайма
  oak: ['#1e3326', '#2f4a29', '#4f6733', '#7c8a42'].map(hex),
  birch: ['#233a29', '#385530', '#5e7739', '#93a04d'].map(hex),
};

interface BroadSpec {
  /** высота развилки (доля H), число основных ветвей */
  fork: number; limbs: number;
  /** центр кроны по высоте и полуоси (доли H), наклон кроны (доли H по x, z) */
  cy: number; rx: number; ry: number; lean: [number, number];
  /** число кластеров, радиус кластера (доли H) */
  n: number; rc: [number, number];
  /** подъём концов ветвей (в долях ry) */
  rise: [number, number];
  /** свисание кластеров и карточек (берёза-плакучая — 0.7), сплюснутость подушек */
  droop: number; flat: number;
  /** карточек на кластер, «пальцев» по кромке, доля «юбочных» кластеров, число окон-просветов в кроне */
  cards: [number, number]; fingers: number; skirt: number; gaps: number;
  /** толщина ствола (доля H), корневые наплывы */
  trunkR: number; flare: number;
  /** второй ствол (двухствольное дерево): смещение (доли H) и масштаб */
  twin?: { ox: number; oz: number; k: number };
}
interface Cl { p: V3; r: number; grp: number }
interface CrownLod { segs: number; rings: number; cs: number; cardMul: number; limbSeg: number; twigs: boolean; forks: boolean; grow: number }
const CROWN_LOD: CrownLod[] = [
  { segs: 9, rings: 3, cs: 2, cardMul: 1, limbSeg: 5, twigs: true, forks: true, grow: 1 },
  { segs: 7, rings: 2, cs: 1, cardMul: 0.5, limbSeg: 4, twigs: true, forks: false, grow: 1.08 },
  { segs: 6, rings: 2, cs: 1, cardMul: 0, limbSeg: 3, twigs: false, forks: false, grow: 1.2 },
];
const TAU = Math.PI * 2;
const norm3 = (v: V3): V3 => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

function broadParts(H: number, lod: number, seed: number, S: BroadSpec, sp: 'oak' | 'birch'): TreeParts {
  const LD = CROWN_LOD[lod], stops = CROWN_STOPS[sp], bark = BARK[sp], buf = crownBuf(), trunks: THREE.BufferGeometry[] = [], shadow: THREE.BufferGeometry[] = [];
  /* Крона естественнее: подушек больше (×NK), но они мельче (×RK) и разного размера; нормали частично общие на всю крону (NMIX) —
     свет ложится крупными массами, а не отдельными шарами («цветная капуста»); карточки-веера короче и уже. */
  const NK = 1.4, RK = 0.8, NMIX = 0.62;
  const domeUv = DOME_CELLS.map(cellUV), fanUv = FAN_CELLS.map(cellUV);
  const col = new THREE.Color(), pv = new THREE.Vector3();
  const nAll = Math.round(S.n * NK);
  const stems = S.twin ? [{ ox: 0, oz: 0, k: 1, n: Math.ceil(nAll * 0.55) }, { ox: S.twin.ox * H, oz: S.twin.oz * H, k: S.twin.k, n: Math.floor(nAll * 0.45) }] : [{ ox: 0, oz: 0, k: 1, n: nAll }];
  let radius = 0, cyOut = 0;

  stems.forEach((st, si) => {
    const h = H * st.k, rnd = rng(seed * 5 + 3 + si * 977), nTarget = st.n;
    const cc: V3 = [st.ox + h * S.lean[0], h * S.cy, st.oz + h * S.lean[1]];
    const rx = h * S.rx, ry = h * S.ry, rz = rx * (0.88 + 0.24 * rnd());
    if (si === 0) cyOut = cc[1];
    /** AO от центра кроны: в глубине и снизу темнее (но не чёрное — цвет уходит в холодную глубину) */
    const aoAt = (p: THREE.Vector3) => {
      const ex = (p.x - cc[0]) / rx, ey = (p.y - cc[1]) / ry, ez = (p.z - cc[2]) / rz, d = Math.sqrt(ex * ex + ey * ey + ez * ez);
      return (0.4 + 0.6 * sstep(0.2, 1.05, d)) * (0.84 + 0.16 * sstep(-1.0, 0.7, ey));
    };
    const paint = (p: THREE.Vector3, n: THREE.Vector3, ao: number, thin: number) => {
      const up = n.y * 0.5 + 0.5, hh = clamp01((p.y - (cc[1] - ry)) / (2 * ry)), nz = vnoise3(p.x * 2.2 + seed, p.y * 2.2, p.z * 2.2) * 0.62 + vnoise3(p.x * 6.1 + seed * 0.7, p.y * 6.1, p.z * 6.1) * 0.38; // два масштаба пятен: крупные массы + мелкая «листовая» пестрота
      const L = (0.05 + 0.6 * up + 0.2 * hh + (nz - 0.5) * 0.3 + thin * 0.03) * (0.63 + 0.37 * ao);
      rampN(stops, L, col);
      // верх кроны под высоким солнцем не должен «выгорать»: чуть приглушаем самые светлые верхние грани
      const t = sstep(0.6, 0.97, n.y) * (0.5 + 0.5 * hh); col.multiplyScalar(1 - 0.16 * t);
      return col;
    };

    /* ---- ствол и «вожак» ---- */
    const forkY = h * S.fork, fx0 = st.ox + (cc[0] - st.ox) * 0.3, fz0 = st.oz + (cc[2] - st.oz) * 0.3, NT = 6;
    const tp: V3[] = [], tr: number[] = [];
    for (let i = 0; i < NT; i++) {
      const t = i / (NT - 1);
      tp.push([st.ox + (fx0 - st.ox) * t * t + Math.sin(t * 2.4 + seed + si) * h * 0.018, -h * 0.04 + t * (forkY + h * 0.04), st.oz + (fz0 - st.oz) * t * t + Math.cos(t * 1.9 + seed) * h * 0.014]);
      tr.push(h * S.trunkR * (1 - 0.38 * t));
    }
    const fx = tp[NT - 1][0], fz = tp[NT - 1][2]; // вожак и ветви начинаются ровно там, где кончается ствол — без ступеньки
    const tseg = lod === 0 ? 8 : 5, bc = barkColor(bark, seed + si * 7);
    trunks.push(tube(tp, tr, tseg, bc, S.flare, seed + si));
    const top: V3 = [cc[0] + (rnd() - 0.5) * rx * 0.2, cc[1] + ry * (0.62 + 0.15 * rnd()), cc[2] + (rnd() - 0.5) * rz * 0.2];
    const lead: V3[] = [[fx, forkY, fz], [fx + (top[0] - fx) * 0.35 + (rnd() - 0.5) * h * 0.02, forkY + (top[1] - forkY) * 0.4, fz + (top[2] - fz) * 0.35], [fx + (top[0] - fx) * 0.7, forkY + (top[1] - forkY) * 0.75, fz + (top[2] - fz) * 0.7], top];
    const r0 = h * S.trunkR * 0.62;
    trunks.push(tube(lead, [r0, r0 * 0.78, r0 * 0.55, r0 * 0.3], LD.limbSeg, barkColor(bark, seed + si * 7 + 1), 0, seed));

    /* ---- основные ветви ---- */
    const nL = S.twin ? Math.max(3, S.limbs - 1) : S.limbs, a0 = rnd() * TAU, limbs: { pts: V3[]; a: number; r: number }[] = [];
    const bz = (p0: V3, p1: V3, p2: V3, t: number): V3 => { const u = 1 - t; return [u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1], u * u * p0[2] + 2 * u * t * p1[2] + t * t * p2[2]]; };
    for (let k = 0; k < nL; k++) {
      const a = a0 + (k + (rnd() - 0.5) * 0.55) * TAU / nL, ex = 0.5 + 0.38 * rnd(), rise = S.rise[0] + (S.rise[1] - S.rise[0]) * rnd();
      const T: V3 = [cc[0] + Math.cos(a) * rx * ex, cc[1] + ry * rise, cc[2] + Math.sin(a) * rz * ex];
      const S0: V3 = [fx, forkY * (0.9 + 0.1 * rnd()), fz];
      const C1: V3 = [S0[0] + (T[0] - S0[0]) * 0.35, S0[1] + Math.max(T[1] - S0[1], ry * 0.3) * 0.82, S0[2] + (T[2] - S0[2]) * 0.35];
      const pts: V3[] = [0, 1 / 3, 2 / 3, 1].map(t => bz(S0, C1, T, t));
      const lr = h * S.trunkR * (0.5 + 0.12 * rnd());
      limbs.push({ pts, a, r: lr });
      trunks.push(tube(pts, [lr, lr * 0.74, lr * 0.5, lr * 0.28], LD.limbSeg, barkColor(bark, seed + si * 7 + 2 + k), 0, seed + k));
    }

    /* ---- кластеры ---- */
    const cl: Cl[] = [], twigs: { pts: V3[]; r: number }[] = [];
    // размер подушки: чаще средние, изредка крупные «массы» и мелкие «спутники» — силуэт не из одинаковых шаров
    const rcOf = () => { const q = rnd(); return h * (S.rc[0] * 0.78 + (S.rc[1] * 1.04 - S.rc[0] * 0.78) * q * q * (3 - 2 * q)) * 0.9 * RK; };
    const envNorm = (p: V3) => Math.hypot((p[0] - cc[0]) / rx, (p[1] - cc[1]) / ry, (p[2] - cc[2]) / rz);
    const add = (p: V3, r: number, grp: number) => { if (cl.length < nTarget) cl.push({ p, r, grp }); };
    limbs.forEach((lb, k) => {
      const tip = lb.pts[3], dx = Math.cos(lb.a), dz = Math.sin(lb.a), r = rcOf() * 1.12;
      add([tip[0] + dx * r * 0.22, tip[1] + r * 0.1, tip[2] + dz * r * 0.22], r, k);
      const nT = 2 + (rnd() < 0.5 ? 1 : 0);
      for (let q = 0; q < nT; q++) {
        const tb = 0.42 + 0.5 * rnd(), Pb = bz(lb.pts[0], lb.pts[1], lb.pts[3], tb), dl = (rnd() < 0.5 ? -1 : 1) * (0.55 + 0.7 * rnd());
        const dir = norm3([Math.cos(lb.a + dl), 0.25 + 0.35 * rnd() - S.droop * 0.6, Math.sin(lb.a + dl)]);
        const rr = rcOf() * (0.9 + 0.2 * rnd()); let len = rr * (1.5 + 0.9 * rnd());
        let E: V3 = [Pb[0] + dir[0] * len, Pb[1] + dir[1] * len, Pb[2] + dir[2] * len];
        const en = envNorm(E); if (en > 1.18) { len *= 1.12 / en; E = [Pb[0] + dir[0] * len, Pb[1] + dir[1] * len, Pb[2] + dir[2] * len]; }
        twigs.push({ pts: [Pb, [(Pb[0] + E[0]) / 2, (Pb[1] + E[1]) / 2 + len * 0.06, (Pb[2] + E[2]) / 2], E], r: lb.r * 0.34 });
        add(E, rr, k);
        if (rnd() < S.skirt) { // «юбочный» кластер свисает ниже веточки — пальцы вниз по силуэту
          const sp2: V3 = [E[0] + (rnd() - 0.5) * rr * 0.6, E[1] - rr * (0.8 + 0.5 * rnd()), E[2] + (rnd() - 0.5) * rr * 0.6];
          twigs.push({ pts: [E, sp2], r: lb.r * 0.2 }); add(sp2, rr * 0.74, k);
        }
      }
    });
    { // макушка: главный кластер на вожаке + пара вокруг
      const r = rcOf() * 1.15; add([top[0], top[1] + r * 0.35, top[2]], r, nL);
      for (let q = 0; q < 2; q++) { const a = rnd() * TAU, rr = rcOf() * 0.85, E: V3 = [top[0] + Math.cos(a) * r * 0.85, top[1] - rr * 0.1, top[2] + Math.sin(a) * r * 0.85]; twigs.push({ pts: [lead[2], E], r: r0 * 0.32 }); add(E, rr, nL); }
    }
    // окна-просветы: направления (азимут), в которых добивка кроны не ставится — там видны ветви и небо
    const gapA: number[] = []; for (let g = 0; g < S.gaps; g++) gapA.push(rnd() * TAU);
    for (let tries = 0; tries < 200 && cl.length < nTarget; tries++) {
      const az = rnd() * TAU, ey = -0.2 + 1.2 * rnd(), e = 0.78 + 0.22 * rnd(), cr = Math.sqrt(Math.max(0, 1 - ey * ey));
      if (gapA.some(g => Math.abs(((az - g) % TAU + 3 * Math.PI) % TAU - Math.PI) < 0.42)) { rnd(); continue; }
      const p: V3 = [cc[0] + Math.cos(az) * cr * rx * e, cc[1] + ey * ry * e, cc[2] + Math.sin(az) * cr * rz * e], r = rcOf() * (0.9 + 0.2 * rnd());
      if (cl.some(c => Math.hypot(c.p[0] - p[0], c.p[1] - p[1], c.p[2] - p[2]) < 0.82 * Math.max(r, c.r))) continue;
      let bd = 1e9, bq: V3 = lead[1], bg = nL;
      limbs.forEach((lb, k) => lb.pts.forEach(q => { const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]); if (d < bd) { bd = d; bq = q; bg = k; } }));
      twigs.push({ pts: [bq, [(bq[0] + p[0]) / 2, (bq[1] + p[1]) / 2 + bd * 0.05, (bq[2] + p[2]) / 2], p], r: r0 * 0.3 });
      cl.push({ p, r, grp: bg });
    }

    /* ---- геометрия веточек ---- */
    if (LD.twigs) twigs.forEach((tw, i) => trunks.push(tube(tw.pts, tw.pts.length === 3 ? [tw.r, tw.r * 0.7, tw.r * 0.4] : [tw.r, tw.r * 0.45], 3, barkColor(bark, seed + 11 + i), 0, seed + i)));

    /* ---- кластеры в геометрию ---- */
    cl.forEach((c, ci) => {
      const cr = rng(seed * 131 + si * 7919 + ci * 17 + 7);
      const ax = norm3([(c.p[0] - cc[0]) / rx, (c.p[1] - cc[1]) / ry + 0.3 - S.droop * 0.8, (c.p[2] - cc[2]) / rz]);
      const dome = domeUv[cr() < 0.5 ? 0 : 1], nc = Math.round((S.cards[0] + Math.floor(cr() * (S.cards[1] - S.cards[0] + 1))) * LD.cardMul);
      const sqz = S.flat * (0.9 + 0.2 * cr()), stc = 1.05 + 0.2 * cr(), fing = cr() < 0.55 ? S.fingers : 0;
      addCluster(buf, {
        c: c.p, r: c.r * LD.grow, axis: ax, seed: seed + ci * 3, rnd: cr, squash: sqz, stretch: stc, amp: 0.27, fingers: fing,
        segs: LD.segs, rings: LD.rings, cards: nc, cardSegs: LD.cs, cardLen: 1.0 + 0.22 * cr(), cardW: 1.15 + 0.25 * cr(), tilt: [0.4, 1.05], droop: 0.05 + S.droop * 0.5, // карточки короче и лежат ближе к куполу: не торчат из кроны «лопатами»
       
        domeUv: dome, fanUv, ao: aoAt, paint, nCenter: cc, nMix: NMIX,
      });
      radius = Math.max(radius, Math.hypot(c.p[0], c.p[2]) + c.r * 1.3);
      if (LD.forks) for (let f = 0; f < 2; f++) { // голые развилки на концах веточек — зимой кончики не «обрублены»
        const a = cr() * TAU, ln = c.r * (0.4 + 0.32 * cr()), p1: V3 = [c.p[0] + Math.cos(a) * ln, c.p[1] + ln * (0.5 + 0.4 * cr()), c.p[2] + Math.sin(a) * ln];
        trunks.push(tube([c.p, p1], [h * 0.006, h * 0.002], 3, bc, 0, seed + ci + f));
      }
    });

    /* ---- упрощённая крона для карты теней ---- */
    const nG = nL + 1;
    for (let g = 0; g < nG; g++) {
      const mem = cl.filter(c => c.grp === g); if (!mem.length) continue;
      pv.set(0, 0, 0); mem.forEach(c => pv.add(new THREE.Vector3(c.p[0], c.p[1], c.p[2]))); pv.multiplyScalar(1 / mem.length);
      let sx = 0, sy = 0, sz = 0; mem.forEach(c => { sx = Math.max(sx, Math.abs(c.p[0] - pv.x) + c.r * 0.8); sy = Math.max(sy, Math.abs(c.p[1] - pv.y) + c.r * 0.66); sz = Math.max(sz, Math.abs(c.p[2] - pv.z) + c.r * 0.8); });
      shadow.push(blob({ detail: lod === 0 ? 1 : 0, amp: 0.06, seed: seed + g * 5, scale: [sx, sy, sz], pos: [pv.x, pv.y, pv.z] }));
    }
    shadow.push(blob({ detail: lod === 0 ? 1 : 0, amp: 0.05, seed: seed + 91, scale: [rx * 0.6, ry * 0.62, rz * 0.6], pos: [cc[0], cc[1] + ry * 0.05, cc[2]] }));

    if (lod < 2) { // корневые наплывы
      const rr = rng(seed * 3 + 29 + si), rc = barkColor(bark, seed + 9), nr = sp === 'oak' ? 5 : 3, rk = sp === 'oak' ? 1 : 0.5;
      for (let k = 0; k < nr; k++) { const a = k * 1.3 + rr(), c = Math.cos(a), s2 = Math.sin(a); trunks.push(tube([[st.ox + c * h * 0.02, h * 0.06, st.oz + s2 * h * 0.02], [st.ox + c * h * 0.06 * rk * 1.2, h * 0.01, st.oz + s2 * h * 0.06 * rk * 1.2], [st.ox + c * h * 0.12 * rk, -h * 0.035, st.oz + s2 * h * 0.12 * rk]], [h * S.trunkR * 0.52, h * S.trunkR * 0.36, h * S.trunkR * 0.12], 4, rc, 0, seed + k)); }
    }
  });

  return { foliage: crownGeo(buf), trunk: mergeAll(trunks), shadow: mergeAll(shadow), cy: cyOut, radius };
}

/* ---------- ДУБ: 5 форм ---------- */
const OAK_V: BroadSpec[] = [
  // 0 — классическая округлая широкая крона
  { fork: 0.35, limbs: 4, cy: 0.69, rx: 0.29, ry: 0.2, lean: [0, 0], n: 26, rc: [0.105, 0.135], rise: [0.0, 0.7], droop: 0, flat: 0.86, cards: [2, 4], fingers: 2, skirt: 0.35, gaps: 2, trunkR: 0.062, flare: 0.7 },
  // 1 — высокая овальная, ветви круто вверх
  { fork: 0.32, limbs: 3, cy: 0.7, rx: 0.22, ry: 0.27, lean: [0, 0.02], n: 22, rc: [0.1, 0.13], rise: [0.25, 0.95], droop: 0, flat: 0.92, cards: [2, 3], fingers: 3, skirt: 0.25, gaps: 2, trunkR: 0.058, flare: 0.6 },
  // 2 — раскидистая низкая («дуб-великан» с длинными горизонтальными ветвями)
  { fork: 0.29, limbs: 5, cy: 0.61, rx: 0.37, ry: 0.15, lean: [0, 0], n: 28, rc: [0.105, 0.14], rise: [-0.2, 0.45], droop: 0.12, flat: 0.74, cards: [2, 4], fingers: 3, skirt: 0.45, gaps: 3, trunkR: 0.068, flare: 0.8 },
  // 3 — несимметричная, наклонена в сторону, один пальцеобразный отросток
  { fork: 0.33, limbs: 4, cy: 0.66, rx: 0.28, ry: 0.2, lean: [0.09, 0.03], n: 24, rc: [0.1, 0.14], rise: [0.05, 0.8], droop: 0.05, flat: 0.82, cards: [2, 4], fingers: 4, skirt: 0.4, gaps: 2, trunkR: 0.064, flare: 0.65 },
  // 4 — двухствольный: две сросшихся кроны разной высоты
  { fork: 0.27, limbs: 4, cy: 0.67, rx: 0.2, ry: 0.19, lean: [-0.02, 0], n: 28, rc: [0.1, 0.13], rise: [0.05, 0.75], droop: 0, flat: 0.86, cards: [2, 3], fingers: 2, skirt: 0.3, gaps: 1, trunkR: 0.056, flare: 0.6, twin: { ox: 0.2, oz: 0.05, k: 0.82 } },
];
export function oakParts(H: number, lod: number, seed: number, v = 0): TreeParts {
  return broadParts(H, lod, seed, OAK_V[v % OAK_V.length], 'oak');
}

/* ---------- БЕРЁЗА: 5 форм (лёгкие, ажурные кроны, тонкий белый ствол) ---------- */
const BIRCH_V: BroadSpec[] = [
  // 0 — стройная овальная
  { fork: 0.34, limbs: 4, cy: 0.69, rx: 0.17, ry: 0.26, lean: [0, 0], n: 20, rc: [0.085, 0.11], rise: [0.15, 0.85], droop: 0.1, flat: 0.9, cards: [2, 4], fingers: 3, skirt: 0.4, gaps: 2, trunkR: 0.026, flare: 0.25 },
  // 1 — плакучая: ветви дугой, пряди кластеров и карточек свисают вниз
  { fork: 0.38, limbs: 4, cy: 0.64, rx: 0.2, ry: 0.23, lean: [0.01, 0], n: 22, rc: [0.08, 0.105], rise: [0.3, 1.0], droop: 0.75, flat: 0.95, cards: [3, 4], fingers: 4, skirt: 0.7, gaps: 1, trunkR: 0.026, flare: 0.2 },
  // 2 — двухствольная
  { fork: 0.34, limbs: 4, cy: 0.66, rx: 0.14, ry: 0.24, lean: [-0.03, 0], n: 22, rc: [0.08, 0.1], rise: [0.15, 0.85], droop: 0.12, flat: 0.9, cards: [2, 3], fingers: 3, skirt: 0.35, gaps: 1, trunkR: 0.024, flare: 0.25, twin: { ox: 0.11, oz: 0.03, k: 0.88 } },
  // 3 — наклонённая ветром
  { fork: 0.36, limbs: 4, cy: 0.68, rx: 0.19, ry: 0.24, lean: [0.1, 0.02], n: 18, rc: [0.085, 0.11], rise: [0.1, 0.8], droop: 0.2, flat: 0.88, cards: [2, 4], fingers: 3, skirt: 0.45, gaps: 2, trunkR: 0.026, flare: 0.25 },
  // 4 — высокая ажурная: мало кластеров, много просветов
  { fork: 0.4, limbs: 3, cy: 0.72, rx: 0.15, ry: 0.29, lean: [0.02, -0.02], n: 14, rc: [0.075, 0.1], rise: [0.3, 1.0], droop: 0.05, flat: 0.92, cards: [2, 4], fingers: 3, skirt: 0.3, gaps: 3, trunkR: 0.024, flare: 0.2 },
];
export function birchParts(H: number, lod: number, seed: number, v = 0): TreeParts {
  return broadParts(H, lod, seed, BIRCH_V[v % BIRCH_V.length], 'birch');
}
