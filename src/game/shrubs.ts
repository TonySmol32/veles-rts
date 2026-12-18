import * as THREE from 'three';
import { addCluster, crownBuf, crownGeo, tube, mergeAll, blob, rampN, hex, ramp, pal3, clamp01, sstep, vnoise3, type V3 } from './stylize';
import { cellUV, DOME_CELLS, FAN_CELLS, autumnProgress, autumnTint } from './leaves';
import { rng, smooth, lerp } from './util';
import { applySnow } from './fx';
import { TREE_SNOW, TREE_TINT } from './palette';
import { leafCut, softPlant, attachShadowProxy, shadowProxyMat } from './trees';

/* =====================================================================
   Кусты и ягодные кусты — собраны ТАК ЖЕ, как кроны дуба и берёзы (treegen.ts → broadParts):
   • «листовые кластеры» (купол + веер карточек с листьями из атласа leaves.ts), нормали — сфера куста, цвет и AO запечены в вершины;
   • у каждого кластера — своя гибкая веточка от корня (зимой, когда листва сброшена, остаётся ажурный голый куст под снегом);
   • тот же материал листвы (trees.ts → leafCut): те же осенние цвета, листопад, подповерхностный свет, снег; ветер чуть сильнее, чем у деревьев;
   • ягоды — гроздья мелких блестящих шариков на поверхности кластеров (только летом и осенью).
   Пять форм: 0 — круглый, 1 — низкий раскидистый, 2 — высокий прямой, 3 — ягодный (красные ягоды), 4 — ягодный (синие ягоды).
   Всё рисуется через InstancedMesh: по четыре меша на форму (листва, ветки, ягоды, упрощённая крона для теней).
   Где крутить: размеры и число кластеров — SHRUB_SPECS (n, rad, hgt, rc), цвета — stops, ягоды — BERRY_COL.
   ===================================================================== */
interface ShrubSpec {
  /** число кластеров, разброс корней, высота центров кластеров (у края … в середине), радиус кластера */
  n: number; rad: number; hgt: [number, number]; rc: [number, number];
  flat: number; cards: [number, number]; fingers: number;
  berry: 0 | 1 | 2; stops: string[];
}
export const SHRUB_SPECS: ShrubSpec[] = [
  { n: 9, rad: 0.46, hgt: [0.2, 0.74], rc: [0.2, 0.29], flat: 0.88, cards: [2, 3], fingers: 2, berry: 0, stops: ['#294a2a', '#456a30', '#6d9040', '#9bb352'] },
  { n: 8, rad: 0.7, hgt: [0.14, 0.46], rc: [0.2, 0.28], flat: 0.7, cards: [2, 3], fingers: 3, berry: 0, stops: ['#2b4825', '#4b6c2e', '#73903c', '#a3b04c'] },
  { n: 8, rad: 0.32, hgt: [0.34, 1.18], rc: [0.17, 0.25], flat: 0.95, cards: [2, 3], fingers: 2, berry: 0, stops: ['#27472c', '#42653a', '#689043', '#97b255'] },
  { n: 10, rad: 0.5, hgt: [0.22, 0.8], rc: [0.2, 0.28], flat: 0.86, cards: [2, 3], fingers: 2, berry: 1, stops: ['#244a2c', '#3b6a38', '#5f9244', '#8fb352'] },
  { n: 10, rad: 0.5, hgt: [0.22, 0.8], rc: [0.2, 0.28], flat: 0.86, cards: [2, 3], fingers: 2, berry: 2, stops: ['#234634', '#3a6741', '#5a8e4c', '#88b057'] },
];
export const SHRUB_VARIANTS = SHRUB_SPECS.length;
const BARK = pal3('#33261b', '#5d4631', '#8c6f4c');
const BERRY_COL: (string[] | null)[] = [null, ['#7d1220', '#c0283a', '#ee5a5c'], ['#1a2257', '#34499a', '#6f86d1']];

interface ShrubParts { foliage: THREE.BufferGeometry; twigs: THREE.BufferGeometry; berries: THREE.BufferGeometry | null; shadow: THREE.BufferGeometry; radius: number }
const norm3 = (v: V3): V3 => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

function shrubParts(v: number): ShrubParts {
  const S = SHRUB_SPECS[v], seed = 31 + v * 17, rnd = rng(seed * 13 + 5), stops = S.stops.map(hex);
  const buf = crownBuf(), twigs: THREE.BufferGeometry[] = [], domeUv = DOME_CELLS.map(cellUV), fanUv = FAN_CELLS.map(cellUV);
  const col = new THREE.Color(), bc = new THREE.Color(), maxH = S.hgt[1] + S.rc[1];
  const cc: V3 = [0, maxH * 0.45, 0], TAU = Math.PI * 2, GA = 2.39996;
  const aoAt = (p: THREE.Vector3) => {
    const d = Math.hypot(p.x / (S.rad + S.rc[1]), (p.y - cc[1]) / (maxH * 0.6), p.z / (S.rad + S.rc[1]));
    return (0.42 + 0.58 * sstep(0.15, 1.05, d)) * (0.78 + 0.22 * sstep(0.0, 0.5, p.y));
  };
  const paint = (p: THREE.Vector3, n: THREE.Vector3, ao: number, thin: number) => {
    const up = n.y * 0.5 + 0.5, hh = clamp01(p.y / maxH);
    const nz = vnoise3(p.x * 4.2 + seed, p.y * 4.2, p.z * 4.2) * 0.62 + vnoise3(p.x * 9.1 + seed * 0.7, p.y * 9.1, p.z * 9.1) * 0.38;
    const L = (0.06 + 0.58 * up + 0.2 * hh + (nz - 0.5) * 0.34 + thin * 0.03) * (0.63 + 0.37 * ao);
    rampN(stops, L, col);
    const t = sstep(0.6, 0.97, n.y) * (0.5 + 0.5 * hh); col.multiplyScalar(1 - 0.14 * t);
    return col;
  };
  const cl: { p: V3; r: number; sq: number; st: number }[] = [];
  for (let i = 0; i < S.n; i++) {
    const a = i * GA + rnd() * 0.5, q = Math.sqrt((i + 0.4) / S.n), rho = S.rad * q * (0.6 + 0.4 * rnd());
    const y = lerp(S.hgt[1], S.hgt[0], Math.pow(rho / S.rad, 1.2)) + (rnd() - 0.5) * 0.12;
    const r = (S.rc[0] + (S.rc[1] - S.rc[0]) * (0.25 + 0.75 * rnd())) * (i === 0 ? 1.1 : 1);
    cl.push({ p: [Math.cos(a) * rho, y, Math.sin(a) * rho], r, sq: S.flat * (0.9 + 0.2 * rnd()), st: 1.05 + 0.2 * rnd() });
  }
  // веточки: от корня к центру каждого кластера (кривые, чуть вверх), на концах — развилки
  cl.forEach((c, i) => {
    const rr = rng(seed * 7 + i * 31), ra = rr() * TAU, rx = Math.cos(ra) * 0.05, rz = Math.sin(ra) * 0.05;
    const end: V3 = [c.p[0], c.p[1] - c.r * 0.25, c.p[2]];
    const mid: V3 = [rx + (end[0] - rx) * 0.45, end[1] * 0.5 + 0.04, rz + (end[2] - rz) * 0.45];
    twigs.push(tube([[rx, -0.05, rz], [rx + (mid[0] - rx) * 0.3, mid[1] * 0.4, rz + (mid[2] - rz) * 0.3], mid, end], [0.034 - 0.006 * rr(), 0.026, 0.016, 0.008], 4,
      (pt, t) => ramp(BARK, 0.18 + t * 0.5 + (vnoise3(pt.x * 8 + i, pt.y * 5, pt.z * 8) - 0.5) * 0.3, bc), 0.5 + rr() * 0.2, seed + i));
    for (let f = 0; f < 2; f++) {
      const fa = rr() * TAU, ln = c.r * (0.55 + 0.4 * rr());
      twigs.push(tube([end, [end[0] + Math.cos(fa) * ln, end[1] + ln * (0.5 + 0.5 * rr()), end[2] + Math.sin(fa) * ln]], [0.011, 0.003], 3, (_pt, t) => ramp(BARK, 0.3 + t * 0.4, bc), 0, seed + i + f));
    }
  });
  // кластеры
  cl.forEach((c, i) => {
    const cr = rng(seed * 131 + i * 17 + 7), out = Math.hypot(c.p[0], c.p[2]) + 1e-3;
    const ax = norm3([c.p[0] / out * 0.75, 0.95, c.p[2] / out * 0.75]);
    addCluster(buf, {
      c: c.p, r: c.r, axis: ax, seed: seed + i * 3, rnd: cr, squash: c.sq, stretch: c.st, amp: 0.26, fingers: cr() < 0.5 ? S.fingers : 0,
      segs: 8, rings: 3, cards: S.cards[0] + Math.floor(cr() * (S.cards[1] - S.cards[0] + 1)), cardSegs: 1, cardLen: 0.95 + 0.2 * cr(), cardW: 1.1 + 0.25 * cr(), tilt: [0.4, 1.05], droop: 0.06,
      domeUv: domeUv[cr() < 0.5 ? 0 : 1], fanUv, ao: aoAt, paint, nCenter: cc, nMix: 0.5,
    });
  });
  // ягоды: гроздья по 3–4 шарика на внешней стороне кластеров
  let berries: THREE.BufferGeometry | null = null;
  if (S.berry) {
    const bs = BERRY_COL[S.berry]!.map(hex), parts: THREE.BufferGeometry[] = [], br = rng(seed * 3 + 11), bcol = new THREE.Color();
    cl.forEach(c => {
      const nb = 2 + (br() < 0.6 ? 1 : 0);
      for (let k = 0; k < nb; k++) {
        const th = br() * TAU, el = 0.1 + br() * 0.9, rh = Math.sqrt(1 - el * el * 0.6), dx = Math.cos(th) * rh, dz = Math.sin(th) * rh, dy = el * 0.8;
        const bx = c.p[0] + dx * c.r * c.st * 0.98, by = c.p[1] + dy * c.r * c.sq * 0.98, bz = c.p[2] + dz * c.r * c.st * 0.98;
        const m = 3 + Math.floor(br() * 2);
        for (let q = 0; q < m; q++) {
          const rr = 0.034 + br() * 0.016, ox = (br() - 0.5) * 0.09, oy = (br() - 0.5) * 0.07, oz = (br() - 0.5) * 0.09;
          const g = new THREE.IcosahedronGeometry(rr, 1); g.deleteAttribute('uv'); g.translate(bx + ox, by + oy, bz + oz);
          const pa = g.attributes.position as THREE.BufferAttribute, na = g.attributes.normal as THREE.BufferAttribute, cs = new Float32Array(pa.count * 3);
          const tone = 0.7 + br() * 0.3;
          for (let j = 0; j < pa.count; j++) { rampN(bs, clamp01(0.2 + 0.6 * (na.getY(j) * 0.5 + 0.5) * tone), bcol); cs[j * 3] = bcol.r; cs[j * 3 + 1] = bcol.g; cs[j * 3 + 2] = bcol.b; }
          g.setAttribute('color', new THREE.BufferAttribute(cs, 3)); parts.push(g);
        }
      }
    });
    berries = parts.length ? mergeAll(parts) : null;
  }
  // упрощённая крона для карты теней
  const shadow = mergeAll([
    blob({ detail: 1, amp: 0.07, seed: seed + 3, scale: [S.rad + S.rc[1] * 0.8, (maxH - 0.05) * 0.5, S.rad + S.rc[1] * 0.8], pos: [0, maxH * 0.5, 0] }),
  ]);
  return { foliage: crownGeo(buf), twigs: mergeAll(twigs), berries, shadow, radius: S.rad + S.rc[1] * 1.4 };
}

export interface ShrubSite { x: number; y: number; z: number; s: number; rot: number; v: number; hue: number; val: number }
interface VarMesh { fm: THREE.InstancedMesh; tm: THREE.InstancedMesh; bm: THREE.InstancedMesh | null; sm: THREE.InstancedMesh; sites: ShrubSite[] }

/** Все кусты карты. add() — расставить, build() — собрать меши (один раз), setSeason / setLeaf — по времени года, sweep — убрать под стройкой. */
export class Shrubs {
  group = new THREE.Group();
  private sites: ShrubSite[] = [];
  private vm: (VarMesh | null)[] = [];
  private lastBare = false; private lastCast = true;
  add(site: ShrubSite) { this.sites.push(site); }

  build() {
    const crownMat = leafCut(softPlant(applySnow(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 }), TREE_SNOW.broad), true, 0.03, true) as THREE.MeshStandardMaterial);
    const twigMat = softPlant(applySnow(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }), TREE_SNOW.trunk), false, 0.012);
    const berryMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.02 });
    const shMat = shadowProxyMat();
    const d = new THREE.Object3D(), c = new THREE.Color(1, 1, 1);
    for (let v = 0; v < SHRUB_VARIANTS; v++) {
      const sites = this.sites.filter(s => s.v === v); if (!sites.length) { this.vm.push(null); continue; }
      const P = shrubParts(v), n = sites.length;
      const fm = new THREE.InstancedMesh(P.foliage, crownMat, n), tm = new THREE.InstancedMesh(P.twigs, twigMat, n);
      sites.forEach((s, i) => {
        d.position.set(s.x, s.y, s.z); d.rotation.set(0, s.rot, 0); const wv = 1 + s.val * 0.12;
        d.scale.set(s.s * wv, s.s * (1 + s.hue * 0.06), s.s * wv); d.updateMatrix(); fm.setMatrixAt(i, d.matrix); c.setRGB(1, 1, 1); fm.setColorAt(i, c);
      });
      tm.instanceMatrix = fm.instanceMatrix;
      let bm: THREE.InstancedMesh | null = null;
      if (P.berries) { bm = new THREE.InstancedMesh(P.berries, berryMat, n); bm.instanceMatrix = fm.instanceMatrix; }
      const sm = attachShadowProxy(fm, P.shadow, shMat, true);
      for (const m of [fm, tm, bm]) if (m) { m.frustumCulled = false; m.matrixAutoUpdate = false; m.receiveShadow = true; }
      fm.castShadow = false; tm.castShadow = true; if (bm) bm.castShadow = false;
      this.group.add(fm, tm); if (bm) this.group.add(bm);
      this.vm.push({ fm, tm, bm, sm, sites });
    }
  }

  private _aut: [number, number, number] = [1, 1, 1];
  setSeason(seasonF: number) {
    const a = Math.floor(seasonF) % 4, b = (a + 1) % 4, f = smooth(0.8, 1, seasonF - Math.floor(seasonF)), set = TREE_TINT.broad, p = autumnProgress(seasonF);
    const ia = a === 2 ? 1 : a, ib = b === 2 || (a === 2 && b === 3) ? 1 : b, c = new THREE.Color();
    const fr = seasonF % 4, berriesOn = fr >= 1.3 && fr < 3.0;
    for (const m of this.vm) {
      if (!m) continue;
      const ic = m.fm.instanceColor!;
      m.sites.forEach((s, i) => {
        const A = set[ia][s.v % 3], B = set[ib][s.v % 3];
        c.setRGB(lerp(A[0], B[0], f), lerp(A[1], B[1], f), lerp(A[2], B[2], f));
        c.r *= 1 + s.val * 0.13 + s.hue * 0.09; c.g *= 1 + s.val * 0.11 + s.hue * 0.02; c.b *= 1 + s.val * 0.1 - s.hue * 0.13;
        if (p > 0) {
          const h1 = Math.sin(s.x * 12.9898 + s.z * 78.233) * 43758.5453, h2 = Math.sin(s.x * 39.346 + s.z * 11.135) * 24634.6345;
          const u = Math.min(0.999, Math.max(0, (h1 - Math.floor(h1)) * 0.62 + (s.hue * 0.5 + 0.5) * 0.38)), off = (h2 - Math.floor(h2)) * 0.34;
          const k = autumnTint(u, p, off, this._aut), vv = 1 + s.val * 0.14;
          c.r = lerp(c.r, this._aut[0] * vv, k); c.g = lerp(c.g, this._aut[1] * vv, k); c.b = lerp(c.b, this._aut[2] * vv, k);
        }
        ic.setXYZ(i, c.r, c.g, c.b);
      });
      ic.needsUpdate = true;
      if (m.bm) m.bm.visible = berriesOn;
    }
  }

  /** leaf — доля листвы (TREE_U.uLeaf). true — тени надо пересчитать. */
  setLeaf(leaf: number): boolean {
    const bare = leaf < 0.02, cast = leaf > 0.55; let changed = false;
    if (bare !== this.lastBare) { this.lastBare = bare; for (const m of this.vm) if (m) m.fm.visible = !bare; changed = true; }
    if (cast !== this.lastCast) { this.lastCast = cast; for (const m of this.vm) if (m) m.sm.castShadow = cast; changed = true; }
    return changed;
  }

  /** убирает кусты, стоящие в области (стройка, тропы) */
  sweep(inside: (x: number, z: number) => boolean) {
    for (const m of this.vm) {
      if (!m) continue; const arr = m.fm.instanceMatrix.array as Float32Array; let ch = false;
      m.sites.forEach((s, i) => { if (arr[i * 16] === 0 && arr[i * 16 + 5] === 0) return; if (inside(s.x, s.z)) { arr.fill(0, i * 16, i * 16 + 16); ch = true; } });
      if (ch) m.fm.instanceMatrix.needsUpdate = true;
    }
  }
}
