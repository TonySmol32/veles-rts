import * as THREE from 'three';
import { fbm, rng, smooth, lerp } from './util';
import { SNOW_U, TREE_U } from './fx';
import { RAIN_U } from './rain';
import { softPlant } from './trees';
import { MAPCFG } from './defs';
import { bendShader } from './trample';
import { Insects } from './insects';
import type { PlantMask } from './plantmask';
import type { Tree } from './world';

/* =====================================================================
   ФЛОРА: сизая трава (шесть видов), колоски, багряная трава, рогоз, цветы пяти видов, грибы трёх видов, мягкие тени, бабочки и пчёлы.

   Принцип — НЕ разбрасывать по земле, а расселять. Всё растёт колониями:
   • сизая трава — небольшие дерновины-скопления (3–15 пучков) на сочном зелёном покрове; в колонии есть «основной» вид и примеси
     (низкие подушки, высокие, с колоском, дугой согнутые, раскидистые), у колонии свой оттенок; к краю пучки мельчают;
   • колоски и багряная трава — на сухих, жёлтых и каменистых местах, тоже колониями;
   • цветы — поляны (20–40 букетиков) и небольшие островки; на поляне преобладает один вид, по краю — другие; над частью цветов — бабочки и пчёлы;
   • грибы — семейками у стволов деревьев (ель, берёза, дуб), иногда «ведьминым кругом»; только осенью и в конце лета полностью;
   • рогоз — на влажном берегу, но не в воде.
   Где расти — решает PlantMask (plantmask.ts): не в воде и на пляже, не на утоптанной земле и дорожках, не в постройках, не у ресурсов.

   Все растения (кроме грибов и рогоза) сгибаются под проходящими юнитами (trample.ts) и слегка качаются на ветру (softPlant).
   Под каждым пучком — мягкое пятно тени (одна общая «наклейка» на чанк для трав и одна для цветов).
   ===================================================================== */
type V = [number, number, number];
type C = [number, number, number];
const hexC = (h: string): C => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const gray = (v: number): C => [v, v, v];
const mul = (a: C, k: number): C => [a[0] * k, a[1] * k, a[2] * k];
const mix = (a: C, b: C, t: number): C => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** Что нужно флоре от мира (World подходит как есть). */
export interface FloraHost {
  props: THREE.Group;
  heightAt(x: number, z: number): number;
  zoneAt(x: number, z: number): number;
  groveAt(x: number, z: number): number;
  /** vis = true — картинный берег (с озером и материком за краем): рогоз растёт только у воды, которую игрок действительно видит */
  landMetric(x: number, z: number, vis?: boolean): number;
  /** тон земли в точке (линейный RGB) — от него зависит оттенок травы */
  groundColor(x: number, z: number): [number, number, number];
  groundVar(x: number, z: number): { yel: number; bright: number; dry: number; bald: number; tramp: number; shore: number; gravel: number };
  plant: PlantMask;
  trees: Tree[];
}

export type FloraKind =
  | 'spike' | 'spikeBent' | 'fescueLow' | 'fescueTall' | 'fescueEars' | 'fescueArch' | 'fescueSprawl' | 'fescueMix' | 'redtuft' | 'redArch' | 'cattail'
  | 'daisy' | 'poppy' | 'bluebell' | 'buttercup' | 'fireweed' | 'agaric' | 'bolete' | 'chanterelle';

/* ---------- конструктор геометрии ---------- */
function basis(n: V): [V, V, V] {
  const l = Math.hypot(n[0], n[1], n[2]) || 1, nx = n[0] / l, ny = n[1] / l, nz = n[2] / l;
  let e1: V = [ny, -nx, 0]; const m = Math.hypot(e1[0], e1[1]);
  e1 = m < 1e-4 ? [1, 0, 0] : [e1[0] / m, e1[1] / m, 0];
  const e2: V = [ny * e1[2] - nz * e1[1], nz * e1[0] - nx * e1[2], nx * e1[1] - ny * e1[0]];
  return [[nx, ny, nz], e1, e2];
}
class GB {
  pos: number[] = []; col: number[] = []; gw: number[] = []; soft: number[] = []; idx: number[] = [];
  v(x: number, y: number, z: number, c: C, soft = 0, gx = 0, gz = 0) {
    this.pos.push(x, y, z); this.col.push(c[0], c[1], c[2]); this.gw.push(gx, 0, gz); this.soft.push(soft);
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number) { this.idx.push(a, b, c); }
  quad(a: number, b: number, c: number, d: number) { this.idx.push(a, b, c, a, c, d); }
  /** лента вдоль ломаной: ширина в каждой точке (0 — остриё), wd — направление ширины в плане */
  ribbon(pts: V[], ws: number[], wd: [number, number], cols: C[]) {
    const ids: number[][] = [];
    for (let i = 0; i < pts.length; i++) {
      const [x, y, z] = pts[i], w = ws[i];
      if (w <= 0) ids.push([this.v(x, y, z, cols[i], 1)]);
      else ids.push([this.v(x - wd[0] * w, y, z - wd[1] * w, cols[i], 1, -wd[0], -wd[1]), this.v(x + wd[0] * w, y, z + wd[1] * w, cols[i], 1, wd[0], wd[1])]);
    }
    for (let i = 0; i < ids.length - 1; i++) {
      const A = ids[i], B = ids[i + 1];
      if (A.length === 1 && B.length === 2) this.tri(A[0], B[0], B[1]);
      else if (A.length === 2 && B.length === 1) this.tri(A[0], A[1], B[0]);
      else if (A.length === 2) this.quad(A[0], A[1], B[1], B[0]);
    }
  }
  /** тонкий стебель: призма из `sides` граней */
  prism(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r0: number, r1: number, c0: C, c1: C, sides = 3) {
    const a: number[] = [], b: number[] = [];
    for (let j = 0; j < sides; j++) {
      const an = (j / sides) * Math.PI * 2, cx = Math.cos(an), sz = Math.sin(an);
      a.push(this.v(x0 + cx * r0, y0, z0 + sz * r0, c0, 0, cx, sz));
      b.push(this.v(x1 + cx * r1, y1, z1 + sz * r1, c1, 0, cx, sz));
    }
    for (let j = 0; j < sides; j++) { const j2 = (j + 1) % sides; this.quad(a[j], a[j2], b[j2], b[j]); }
  }
  /** тело вращения (шляпка, ножка, колокольчик, воронка); профиль — от оси наружу; lean — наклон (сдвиг на единицу высоты) */
  lathe(profile: { r: number; y: number; c: C }[], seg: number, ox: number, oz: number, y0 = 0, lean: [number, number] = [0, 0]) {
    const rows: number[][] = [];
    for (const p of profile) {
      const row: number[] = [], lx = ox + lean[0] * p.y, lz = oz + lean[1] * p.y;
      if (p.r <= 1e-5) row.push(this.v(lx, y0 + p.y, lz, p.c));
      else for (let j = 0; j < seg; j++) { const a = (j / seg) * Math.PI * 2; row.push(this.v(lx + Math.cos(a) * p.r, y0 + p.y, lz + Math.sin(a) * p.r, p.c)); }
      rows.push(row);
    }
    for (let i = 0; i < rows.length - 1; i++) {
      const A = rows[i], B = rows[i + 1];
      for (let j = 0; j < seg; j++) {
        const j2 = (j + 1) % seg;
        if (A.length === 1 && B.length === 1) continue;
        if (A.length === 1) this.tri(A[0], B[j2], B[j]);
        else if (B.length === 1) this.tri(A[j], A[j2], B[0]);
        else this.quad(A[j], A[j2], B[j2], B[j]);
      }
    }
  }
  /** плоский диск (серединка цветка, пятна на шляпке) */
  fan(cx: number, cy: number, cz: number, n: V, seg: number, r: number, lift: number, c: C) {
    const [nn, e1, e2] = basis(n), c0 = this.v(cx + nn[0] * lift, cy + nn[1] * lift, cz + nn[2] * lift, c), ring: number[] = [];
    for (let j = 0; j < seg; j++) { const a = (j / seg) * Math.PI * 2, ca = Math.cos(a) * r, sa = Math.sin(a) * r; ring.push(this.v(cx + e1[0] * ca + e2[0] * sa, cy + e1[1] * ca + e2[1] * sa, cz + e1[2] * ca + e2[2] * sa, c)); }
    for (let j = 0; j < seg; j++) this.tri(c0, ring[j], ring[(j + 1) % seg]);
  }
  /** звезда-венчик: `seg` лепестков, центр приподнят, лепестки слегка опущены */
  star(cx: number, cy: number, cz: number, n: V, seg: number, rOut: number, rIn: number, lift: number, cOut: C, cIn: C) {
    const [nn, e1, e2] = basis(n), c0 = this.v(cx + nn[0] * lift, cy + nn[1] * lift, cz + nn[2] * lift, cIn), ring: number[] = [], N = seg * 2;
    for (let k = 0; k < N; k++) {
      const a = (k / N) * Math.PI * 2, rr = k % 2 === 0 ? rOut : rIn, l = k % 2 === 0 ? 0 : lift * 0.7, ca = Math.cos(a) * rr, sa = Math.sin(a) * rr;
      ring.push(this.v(cx + e1[0] * ca + e2[0] * sa + nn[0] * l, cy + e1[1] * ca + e2[1] * sa + nn[1] * l, cz + e1[2] * ca + e2[2] * sa + nn[2] * l, k % 2 === 0 ? cOut : cIn));
    }
    for (let k = 0; k < N; k++) this.tri(c0, ring[k], ring[(k + 1) % N]);
  }
  build(upNormals: boolean) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aGw', new THREE.Float32BufferAttribute(this.gw, 3));
    g.setIndex(this.idx); g.computeVertexNormals();
    // листья и травинки освещаются мягко, как земля: нормали почти вверх
    const nn = g.attributes.normal as THREE.BufferAttribute;
    for (let i = 0; i < nn.count; i++) if (upNormals || this.soft[i]) nn.setXYZ(i, nn.getX(i) * 0.25, 1, nn.getZ(i) * 0.25);
    return g;
  }
}

/** изогнутая травинка / лист: основание, середина, кончик */
function blade(g: GB, ox: number, oz: number, a: number, h: number, lean: number, w: number, cb: C, cm: C, ct: C, bend = 0) {
  const dx = Math.cos(a), dz = Math.sin(a), wd: [number, number] = [-dz, dx];
  g.ribbon([[ox, 0, oz], [ox + dx * lean * 0.35 + wd[0] * bend, h * 0.55, oz + dz * lean * 0.35 + wd[1] * bend], [ox + dx * lean + wd[0] * bend * 2, h * 0.95 - lean * 0.25, oz + dz * lean + wd[1] * bend * 2]], [w, w * 0.8, 0], wd, [cb, cm, ct]);
}
/** дуговая травинка: arch 0 — прямая, ~1 — тянется почти горизонтально, >1 — кончик свисает вниз (фонтан) */
function arcBlade(g: GB, ox: number, oz: number, a: number, h: number, lean: number, w: number, arch: number, cb: C, cm: C, ct: C, bend = 0, N = 3) {
  const dx = Math.cos(a), dz = Math.sin(a), wd: [number, number] = [-dz, dx], pts: V[] = [], ws: number[] = [], cols: C[] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N, d = lean * Math.pow(t, 1.9), y = Math.max(0.004, h * (t - arch * 0.5 * t * t)), bb = bend * t * t;
    pts.push([ox + dx * d + wd[0] * bb, y, oz + dz * d + wd[1] * bb]);
    ws.push(i === N ? 0 : w * Math.pow(1 - t, 0.75));
    cols.push(t < 0.5 ? mix(cb, cm, t * 2) : mix(cm, ct, (t - 0.5) * 2));
  }
  g.ribbon(pts, ws, wd, cols);
}

/* ---------- виды ---------- */
/* зелень цветов — приглушённая оливковая, в тон земле, кронам и мху (раньше — яркая «салатовая» #5b8c32 / #3d7022, она кричала на фоне луга) */
const STEM0 = hexC('#34461f'), STEM1 = hexC('#5f7439'), LEAF = hexC('#4b6330');

/** колос на конце стебля: веретено (две призмы + крестообразные ленты) вдоль направления tan */
function ear(g: GB, p: V, tan: V, len: number, rad: number, c0: C, c1: C, c2: C) {
  const l = Math.hypot(...tan) || 1, t: V = [tan[0] / l, tan[1] / l, tan[2] / l];
  const m: V = [p[0] + t[0] * len * 0.5, p[1] + t[1] * len * 0.5, p[2] + t[2] * len * 0.5], e: V = [p[0] + t[0] * len, p[1] + t[1] * len, p[2] + t[2] * len];
  const hl = Math.hypot(t[0], t[2]);
  const wdA: [number, number] = hl > 0.25 ? [-t[2] / hl, t[0] / hl] : [0, 1];
  g.ribbon([p, m, e], [rad * 0.25, rad, 0], wdA, [c0, c1, c2]);
  if (hl < 0.8) g.ribbon([p, m, e], [rad * 0.25, rad, 0], hl > 0.25 ? [t[0] / hl, t[2] / hl] : [1, 0], [c0, c1, c2]);
  g.prism(p[0], p[1], p[2], m[0], m[1], m[2], rad * 0.35, rad * 0.55, c0, c1, 3);
  g.prism(m[0], m[1], m[2], e[0], e[1], e[2], rad * 0.55, rad * 0.06, c1, c2, 3);
}

/** колоски: пучок тонких стебельков, на конце каждого — колос + несколько узких листьев у земли. bent — колосья поникают дугой */
function spikeGeo(seed: number, n: number, bent: number) {
  const r = rng(seed), g = new GB(), CB = gray(0.34), CM = gray(0.74);
  for (let i = 0; i < n; i++) {
    const a = r() * 6.283, rad = Math.pow(r(), 0.65) * 0.1, centre = 1 - rad / 0.11;
    const h = 0.4 + r() * 0.3 + centre * 0.14, lean = 0.03 + r() * 0.12 + (1 - centre) * 0.08 + bent * (0.06 + r() * 0.12), la = a + (r() - 0.5);
    const ox = Math.cos(a) * rad, oz = Math.sin(a) * rad, dx = Math.cos(la), dz = Math.sin(la), wd: [number, number] = [-dz, dx];
    const arch = bent * (0.9 + r() * 0.7), pts: V[] = [], ws: number[] = [], cl: C[] = [];
    for (let k = 0; k <= 3; k++) {
      const t = k / 3, d = lean * Math.pow(t, 1.8), y = h * (t - arch * 0.5 * t * t) + 0.001;
      pts.push([ox + dx * d, y, oz + dz * d]); ws.push(0.011 * (1 - t * 0.6)); cl.push(mix(CB, CM, t));
    }
    g.ribbon(pts, ws, wd, cl);
    const p = pts[3], q = pts[2], tan: V = [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
    const tl = Math.hypot(...tan) || 1, el = 0.12 + r() * 0.07;
    // колос продолжает стебель (у поникающих — смотрит вбок и вниз)
    ear(g, [p[0], p[1] - 0.005, p[2]], [tan[0] / tl + dx * bent * 0.8, tan[1] / tl + 0.2 - bent * 0.9, tan[2] / tl + dz * bent * 0.8], el, 0.022 + r() * 0.008, [1, 0.95, 0.78], [0.96, 0.86, 0.56], [0.82, 0.66, 0.36]);
  }
  for (let i = 0; i < 4; i++) arcBlade(g, (r() - 0.5) * 0.1, (r() - 0.5) * 0.1, r() * 6.283, 0.22 + r() * 0.16, 0.12 + r() * 0.16, 0.013, 0.6, gray(0.3), gray(0.62), gray(0.9));
  return g.build(false);
}

/** сизая трава: настройки вида */
interface FescueOpt { seed: number; n: number; h: [number, number]; spread: number; lean: [number, number]; arch: number; w: [number, number]; N?: number; ears?: number; earH?: [number, number]; earBend?: number; short?: number }
function fescueGeo(o: FescueOpt) {
  const r = rng(o.seed), g = new GB(), cb = gray(0.3), cm = gray(0.72), ct = gray(1.0);
  for (let i = 0; i < o.n; i++) {
    const a = r() * 6.283, f = Math.pow(r(), 0.7), rad = f * o.spread;
    const h = lerp(o.h[0], o.h[1], (1 - f * 0.6) * (0.5 + 0.5 * r())), lean = lerp(o.lean[0], o.lean[1], f) * (0.7 + 0.6 * r());
    arcBlade(g, Math.cos(a) * rad, Math.sin(a) * rad, a + (r() - 0.5) * 0.7, h, lean, lerp(o.w[0], o.w[1], r()), o.arch * (0.6 + 0.8 * r()), cb, cm, ct, (r() - 0.5) * 0.06, o.N ?? 3);
  }
  for (let i = 0; i < (o.short ?? 0); i++) { // коротенькие листики-«подрост» у земли
    const a = r() * 6.283, rad = 0.02 + r() * o.spread * 1.2;
    arcBlade(g, Math.cos(a) * rad, Math.sin(a) * rad, a, 0.08 + r() * 0.07, 0.07 + r() * 0.06, 0.009, 0.8, cb, gray(0.6), gray(0.85));
  }
  for (let i = 0; i < (o.ears ?? 0); i++) { // колоски: тонкие стебельки, наверху — светлый метёлочный колос, часто поникший
    const a = r() * 6.283, rad = r() * o.spread * 0.6, h = lerp(o.earH![0], o.earH![1], r()), bend = (o.earBend ?? 0.4) * (0.5 + r()), lean = 0.04 + r() * 0.1;
    const ox = Math.cos(a) * rad, oz = Math.sin(a) * rad, dx = Math.cos(a), dz = Math.sin(a), pts: V[] = [], ws: number[] = [], cl: C[] = [];
    for (let k = 0; k <= 3; k++) { const t = k / 3, d = lean * Math.pow(t, 1.7), y = h * (t - bend * 0.35 * t * t); pts.push([ox + dx * d, y, oz + dz * d]); ws.push(0.0065 * (1 - t * 0.5)); cl.push(mix(gray(0.35), gray(0.85), t)); }
    g.ribbon(pts, ws, [-dz, dx], cl);
    const p = pts[3], q = pts[2];
    ear(g, [p[0], p[1], p[2]], [p[0] - q[0] + dx * bend * 0.5, p[1] - q[1] + 0.06 - bend * 0.35, p[2] - q[2] + dz * bend * 0.5], 0.1 + r() * 0.06, 0.016, [0.9, 0.95, 0.82], [1, 1, 0.88], [0.92, 0.9, 0.7]);
  }
  return g.build(true);
}
const fescueLow = () => fescueGeo({ seed: 41, n: 20, h: [0.1, 0.22], spread: 0.07, lean: [0.03, 0.13], arch: 0.7, w: [0.009, 0.014] });
const fescueTall = () => fescueGeo({ seed: 42, n: 15, h: [0.22, 0.42], spread: 0.045, lean: [0.02, 0.13], arch: 0.35, w: [0.009, 0.013], N: 4 });
const fescueEars = () => fescueGeo({ seed: 43, n: 12, h: [0.16, 0.32], spread: 0.05, lean: [0.03, 0.14], arch: 0.5, w: [0.009, 0.013], ears: 5, earH: [0.36, 0.56], earBend: 0.6, N: 4 });
const fescueArch = () => fescueGeo({ seed: 44, n: 13, h: [0.22, 0.4], spread: 0.025, lean: [0.12, 0.36], arch: 1.25, w: [0.009, 0.013], N: 4 });
const fescueSprawl = () => fescueGeo({ seed: 45, n: 13, h: [0.08, 0.16], spread: 0.1, lean: [0.1, 0.3], arch: 0.55, w: [0.009, 0.014] });
const fescueMix = () => fescueGeo({ seed: 46, n: 11, h: [0.12, 0.34], spread: 0.06, lean: [0.03, 0.2], arch: 0.6, w: [0.009, 0.015], N: 4, short: 4, ears: 2, earH: [0.34, 0.46], earBend: 0.8 });

/** багряная трава: широкие дугой изогнутые листья (цвет задаёт оттенок экземпляра) */
function redGeo(seed: number, n: number, arch: number, lean: [number, number], h: [number, number]) {
  const r = rng(seed), g = new GB();
  for (let i = 0; i < n; i++) {
    const a = r() * 6.283, o = Math.pow(r(), 0.7), rad = o * 0.05;
    arcBlade(g, Math.cos(a) * rad, Math.sin(a) * rad, a + (r() - 0.5) * 0.5, lerp(h[0], h[1], (1 - o * 0.35) * (0.6 + 0.4 * r())), lerp(lean[0], lean[1], o) * (0.7 + 0.6 * r()), 0.017 + r() * 0.011, arch * (0.7 + 0.6 * r()), gray(0.28), gray(0.7), gray(1.0), (r() - 0.5) * 0.08, 4);
  }
  return g.build(true);
}
const redtuftGeo = () => redGeo(13, 10, 0.55, [0.06, 0.26], [0.26, 0.42]);
const redArchGeo = () => redGeo(15, 9, 1.2, [0.14, 0.34], [0.22, 0.36]);

/** рогоз у воды: высокие стебли с тёмно-коричневыми «сосисками» и длинные листья */
function cattailGeo() {
  const r = rng(14), g = new GB(), SC0 = hexC('#3a5a22'), SC1 = hexC('#6e8a3a'), BR = hexC('#4a2c16'), BR2 = hexC('#2e1a0c');
  for (let i = 0; i < 3; i++) {
    const a = r() * 6.283, ox = Math.cos(a) * 0.07, oz = Math.sin(a) * 0.07, hh = 0.95 + r() * 0.35, lean = 0.05 + r() * 0.1, la = a + (r() - 0.5);
    const lx = Math.cos(la) * lean, lz = Math.sin(la) * lean, tx = ox + lx, tz = oz + lz;
    g.ribbon([[ox, 0, oz], [ox + lx * 0.3, hh * 0.5, oz + lz * 0.3], [tx, hh * 0.9, tz]], [0.012, 0.01, 0.007], [-Math.sin(la), Math.cos(la)], [SC0, SC1, SC1]);
    g.lathe([{ r: 0, y: 0, c: BR }, { r: 0.028, y: 0.02, c: BR }, { r: 0.034, y: 0.12, c: BR2 }, { r: 0.022, y: 0.2, c: BR2 }, { r: 0, y: 0.23, c: BR2 }], 5, tx, tz, hh * 0.66, [lx / hh * 0.3, lz / hh * 0.3]);
    g.ribbon([[tx, hh * 0.88, tz], [tx + lx * 0.1, hh * 1.03, tz + lz * 0.1]], [0.005, 0], [1, 0], [SC1, BR]);
  }
  for (let i = 0; i < 5; i++) blade(g, (r() - 0.5) * 0.1, (r() - 0.5) * 0.1, r() * 6.283, 0.75 + r() * 0.3, 0.18 + r() * 0.25, 0.024, SC0, SC1, SC1);
  return g.build(false);
}

/** вспомогательное: n цветков вокруг центра (разброс rad), каждый строит `make` */
function bunch(seed: number, n: number, rad: number, make: (g: GB, ox: number, oz: number, r: () => number) => void, up = false) {
  const r = rng(seed), g = new GB();
  for (let i = 0; i < n; i++) { const a = r() * 6.283, d = Math.sqrt(r()) * rad; make(g, Math.cos(a) * d, Math.sin(a) * d, r); }
  return g.build(up);
}
const lean2 = (r: () => number, k: number): [number, number] => [(r() - 0.5) * k, (r() - 0.5) * k];

/** ромашки: белая звезда-венчик + жёлтая серединка */
function daisyGeo() {
  const PET = hexC('#f4f1e6'), PET2 = hexC('#d9d6c6'), YEL = hexC('#e6a91c');
  return bunch(21, 5, 0.3, (g, ox, oz, r) => {
    const h = 0.28 + r() * 0.2, [lx, lz] = lean2(r, 0.14);
    g.prism(ox, 0, oz, ox + lx, h, oz + lz, 0.011, 0.008, STEM0, STEM1);
    blade(g, ox, oz, r() * 6.283, 0.11, 0.16, 0.02, STEM0, LEAF, LEAF);
    const n: V = [-lx * 2.5, 1, -lz * 2.5];
    g.star(ox + lx, h, oz + lz, n, 8, 0.1 + r() * 0.03, 0.045, 0.035, PET, PET2);
    g.fan(ox + lx, h, oz + lz, n, 6, 0.036, 0.03, YEL);
  });
}
/** маки: красная чаша с тёмной серединой */
function poppyGeo() {
  const D = hexC('#2a0c08'), R0 = hexC('#a31a10'), R1 = hexC('#d3301a'), R2 = hexC('#e5502d');
  return bunch(22, 4, 0.3, (g, ox, oz, r) => {
    const h = 0.32 + r() * 0.2, [lx, lz] = lean2(r, 0.16);
    g.prism(ox, 0, oz, ox + lx, h, oz + lz, 0.01, 0.007, STEM0, STEM1);
    blade(g, ox, oz, r() * 6.283, 0.13, 0.18, 0.02, STEM0, LEAF, LEAF);
    g.lathe([{ r: 0, y: 0, c: D }, { r: 0.045, y: 0.012, c: R0 }, { r: 0.095, y: 0.07, c: R1 }, { r: 0.125, y: 0.125, c: R2 }, { r: 0.108, y: 0.13, c: R1 }], 5, ox + lx, oz + lz, h, [-lx * 0.8, -lz * 0.8]);
  });
}
/** колокольчики: дугой изогнутый стебель с висящими фиолетово-синими колокольцами */
function bluebellGeo() {
  const B0 = hexC('#4a3fb0'), B1 = hexC('#6b5fd0'), B2 = hexC('#9a8ae6');
  return bunch(23, 4, 0.3, (g, ox, oz, r) => {
    const h = 0.34 + r() * 0.16, a = r() * 6.283, lean = 0.1 + r() * 0.1, dx = Math.cos(a), dz = Math.sin(a);
    const at = (t: number): V => [ox + dx * lean * t * t, h * t, oz + dz * lean * t * t];
    for (let s = 0; s < 3; s++) { const p0 = at(s / 3), p1 = at((s + 1) / 3); g.prism(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], 0.009 - s * 0.0015, 0.0085 - s * 0.0015, STEM0, STEM1); }
    blade(g, ox, oz, r() * 6.283, 0.14, 0.18, 0.02, STEM0, LEAF, LEAF);
    for (let k = 0; k < 3; k++) {
      const p = at(0.62 + k * 0.17), sc = 1 - k * 0.15;
      g.lathe([{ r: 0, y: 0, c: B0 }, { r: 0.02 * sc, y: -0.012 * sc, c: B0 }, { r: 0.04 * sc, y: -0.055 * sc, c: B1 }, { r: 0.062 * sc, y: -0.1 * sc, c: B2 }], 5, p[0] + dx * 0.03, p[2] + dz * 0.03, p[1]);
    }
  });
}
/** лютики / одуванчики: низкие, ярко-жёлтые */
function buttercupGeo() {
  const Y0 = hexC('#f0c014'), Y1 = hexC('#d99a0c');
  return bunch(24, 6, 0.3, (g, ox, oz, r) => {
    const h = 0.16 + r() * 0.16, [lx, lz] = lean2(r, 0.1);
    g.prism(ox, 0, oz, ox + lx, h, oz + lz, 0.009, 0.007, STEM0, STEM1);
    if (r() < 0.5) blade(g, ox, oz, r() * 6.283, 0.09, 0.14, 0.022, STEM0, LEAF, LEAF);
    g.star(ox + lx, h, oz + lz, [-lx * 2, 1, -lz * 2], 5 + Math.floor(r() * 2), 0.07 + r() * 0.02, 0.042, 0.025, Y0, Y1);
  });
}
/** иван-чай: высокий стебель с розово-пурпурным колосом из бутонов */
function fireweedGeo() {
  const P0 = hexC('#8a1f66'), P1 = hexC('#b8348a'), P2 = hexC('#d672b0'), P3 = hexC('#7a2a68');
  return bunch(25, 3, 0.26, (g, ox, oz, r) => {
    const h = 0.55 + r() * 0.25, [lx, lz] = lean2(r, 0.12), L = h * 0.5;
    g.prism(ox, 0, oz, ox + lx, h, oz + lz, 0.012, 0.008, STEM0, STEM1);
    for (let i = 0; i < 3; i++) blade(g, ox + lx * (0.25 + i * 0.2), oz + lz * (0.25 + i * 0.2), r() * 6.283, 0.2 + i * 0.12, 0.1 + r() * 0.08, 0.018, STEM0, LEAF, LEAF);
    g.lathe([{ r: 0.016, y: 0, c: P0 }, { r: 0.04, y: L * 0.2, c: P1 }, { r: 0.046, y: L * 0.5, c: P2 }, { r: 0.032, y: L * 0.8, c: P1 }, { r: 0.012, y: L * 0.98, c: P3 }, { r: 0, y: L, c: P3 }], 5, ox + lx * 0.5, oz + lz * 0.5, h * 0.5, [lx / h * 0.5, lz / h * 0.5]);
  });
}

/* ---------- грибы: крупные, контрастные, с узнаваемым силуэтом ---------- */
type Prof = { r: number; y: number; c: C };
/** шляпка по профилю (в долях радиуса R), возвращает функцию высоты верхней поверхности для пятен */
function capRows(R: number, rows: [number, number, C][]): Prof[] { return rows.map(([rr, yy, c]) => ({ r: rr * R, y: yy * R, c })); }

/** семейка: главный гриб + два поменьше; mk строит один гриб в точке (ox,oz) с масштабом s */
function family(seed: number, mk: (g: GB, ox: number, oz: number, s: number, lean: [number, number], r: () => number) => void) {
  const r = rng(seed), g = new GB();
  mk(g, 0, 0, 1, lean2(r, 0.1), r);
  mk(g, 0.2 + r() * 0.04, 0.12, 0.62, lean2(r, 0.3), r);
  mk(g, -0.14, 0.17 + r() * 0.03, 0.4, lean2(r, 0.3), r);
  return g.build(false);
}
/** мухомор: красная шляпка в белых «хлопьях», юбочка-кольцо на белой ножке с клубнем */
function agaricGeo() {
  const CAP0 = hexC('#a8160e'), CAP1 = hexC('#d3261a'), CAP2 = hexC('#ec4a2a'), UND = hexC('#f0e6cc'), ST = hexC('#f3ecd8'), ST2 = hexC('#d2c5a4'), SP = hexC('#fbf6ea'), SK = hexC('#fffaf0');
  const top: [number, number][] = [[1.0, 0.16], [0.96, 0.3], [0.8, 0.45], [0.52, 0.58], [0.22, 0.66], [0, 0.68]];
  const capY = (rho: number) => { for (let i = 0; i < top.length - 1; i++) if (rho <= top[i][0] && rho >= top[i + 1][0]) { const t = (top[i][0] - rho) / (top[i][0] - top[i + 1][0] || 1); return lerp(top[i][1], top[i + 1][1], t); } return 0.68; };
  return family(31, (g, ox, oz, s, lean, r) => {
    const R = 0.2 * s, sh = (0.2 + r() * 0.04) * s, yb = sh - 0.1 * R;
    g.lathe([{ r: 0.058 * s, y: 0, c: ST2 }, { r: 0.066 * s, y: 0.035 * s, c: ST }, { r: 0.04 * s, y: 0.09 * s, c: ST }, { r: 0.034 * s, y: sh * 0.65, c: ST }, { r: 0.04 * s, y: sh + 0.01, c: ST }], 6, ox, oz, 0, lean);
    g.lathe([{ r: 0.036 * s, y: sh * 0.62, c: ST }, { r: 0.085 * s, y: sh * 0.62 - 0.03 * s, c: SK }, { r: 0.08 * s, y: sh * 0.62 - 0.042 * s, c: ST2 }], 7, ox + lean[0] * sh * 0.62, oz + lean[1] * sh * 0.62);
    g.lathe(capRows(R, [[0, 0.1, UND], [0.55, 0.07, UND], [0.92, 0.09, ST2], [1.0, 0.16, CAP0], [0.96, 0.3, CAP0], [0.8, 0.45, CAP1], [0.52, 0.58, CAP1], [0.22, 0.66, CAP2], [0, 0.68, CAP2]]), 8, ox, oz, yb, lean);
    for (let k = 0; k < 8; k++) {
      const a = r() * 6.283, rho = 0.1 + r() * 0.78, y = yb + capY(rho) * R + 0.004 * s, sl = Math.min(2.2, rho * 1.5);
      g.fan(ox + lean[0] * y + Math.cos(a) * rho * R, y, oz + lean[1] * y + Math.sin(a) * rho * R, [Math.cos(a) * sl, 1, Math.sin(a) * sl], 5, (0.018 + r() * 0.016) * s, 0.003, SP);
    }
  });
}
/** белый гриб (боровик): толстая бочонковидная ножка и тёплая каштановая «булка» шляпки со светлой кромкой */
function boleteGeo() {
  const CAP0 = hexC('#7c4420'), CAP1 = hexC('#a1622c'), CAP2 = hexC('#b97d3c'), RIM = hexC('#d9b273'), UND = hexC('#e2d28e'), ST = hexC('#eadcb4'), ST2 = hexC('#c2a672');
  return family(32, (g, ox, oz, s, lean, r) => {
    const R = 0.215 * s, sh = (0.17 + r() * 0.03) * s, yb = sh - 0.08 * R;
    g.lathe([{ r: 0.06 * s, y: 0, c: ST2 }, { r: 0.1 * s, y: sh * 0.28, c: ST }, { r: 0.092 * s, y: sh * 0.65, c: ST }, { r: 0.068 * s, y: sh + 0.01, c: ST }], 7, ox, oz, 0, lean);
    g.lathe(capRows(R, [[0, 0.1, UND], [0.6, 0.08, UND], [0.96, 0.12, RIM], [1.0, 0.2, RIM], [0.95, 0.33, CAP2], [0.78, 0.45, CAP1], [0.5, 0.54, CAP1], [0.2, 0.59, CAP0], [0, 0.6, CAP0]]), 8, ox, oz, yb, lean);
  });
}
/** лисички: яркие жёлто-оранжевые воронки на упругих ножках (в семье — несколько штук) */
function chanterelleGeo() {
  const O0 = hexC('#d98a14'), O1 = hexC('#f0a624'), O2 = hexC('#ffc94a'), IN = hexC('#c97a12');
  return family(33, (g, ox, oz, s, lean, r) => {
    const k = (1.15 + r() * 0.2) * s;
    g.lathe([{ r: 0.024 * k, y: 0, c: O0 }, { r: 0.034 * k, y: 0.07 * k, c: O1 }, { r: 0.066 * k, y: 0.12 * k, c: O1 }, { r: 0.12 * k, y: 0.158 * k, c: O2 }, { r: 0.138 * k, y: 0.178 * k, c: O2 }, { r: 0.108 * k, y: 0.17 * k, c: IN }, { r: 0.05 * k, y: 0.14 * k, c: IN }, { r: 0, y: 0.13 * k, c: IN }], 7, ox, oz, 0, lean);
  });
}

/* ---------- материалы ---------- */
/** рост по сезонам, снег, дождь, расширение тонких частей вдали; bend > 0 — стебли пригибаются под юнитами (опорная высота) */
function floraMat(grow: { value: number }, sway: number, widen: boolean, bend: number, plain = false) {
  const base = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
  const mat = sway > 0 ? softPlant(base, false, sway) : base;
  const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = function (this: THREE.Material, shader: any, renderer: any) {
    prev.call(this, shader, renderer);
    shader.uniforms.uSnowG = SNOW_U; shader.uniforms.uWetG = RAIN_U.uWet; shader.uniforms.uGrow = grow;
    shader.fragmentShader = 'uniform float uWetG;\n' + shader.fragmentShader.replace('#include <opaque_fragment>', `outgoingLight *= mix(1.0, 0.72, uWetG);
      // страховка: NaN / Inf / отрицательный свет в одном пикселе травинки — это чёрная (или белая) точка на весь кадр, а при размытии bloom — целое пятно
      outgoingLight = max(outgoingLight, vec3(0.0));
      if (any(isnan(outgoingLight)) || any(isinf(outgoingLight))) outgoingLight = diffuseColor.rgb * 0.45;
      #include <opaque_fragment>`);
    // Травинки и листья освещаются одинаково с обеих сторон («как земля»): у DoubleSide-материала three переворачивает нормаль на изнанке,
    // а нормали у них почти вертикальные — изнанка получала свет «снизу» и становилась тёмной. Пучок из десятков тонких лент,
    // где лицевые и изнаночные стороны чередуются, на расстоянии превращался в тёмную крапчатую кашу.
    if (plain) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n#ifdef DOUBLE_SIDED\n  normal *= faceDirection;\n#endif');
    shader.vertexShader = 'attribute vec3 aGw; uniform float uSnowG; uniform float uGrow;\n' + shader.vertexShader.replace('#include <project_vertex>', `{
        vec3 fp_ = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        float fh_ = fract(sin(dot(fp_.xz, vec2(12.9898, 78.233))) * 43758.5453);
        float fk_ = smoothstep(fh_ * 0.55, fh_ * 0.55 + 0.35, min(uGrow, 1.0 - uSnowG)); fk_ = 1.0 - (1.0 - fk_) * (1.0 - fk_);
        ${widen ? `float fs_ = max(length(instanceMatrix[0].xyz), 0.2), dc_ = distance(fp_, cameraPosition);
        // тоньше ≈1.4 пикселя травинка не бывает: тоньше она то попадает в выборки MSAA, то нет — отсюда «сыпется» при движении камеры
        transformed += aGw * max(0.0, dc_ * 0.0016 / fs_ - 0.04);
        // Дальний план: на отдалении пучков на пиксель всё больше, и они превращаются в рассыпанное конфетти. Поэтому вдали часть пучков
        // плавно уменьшается до нуля (у каждого — своя устойчивая «очередь» по хэшу позиции, значит ничего не мерцает и не выскакивает),
        // а оставшиеся чуть крупнеют: покров остаётся, но уже сплошными мазками, а не пылью из субпиксельных травинок.
        float fz_ = smoothstep(58.0, 175.0, dc_);
        float fq_ = fract(sin(dot(fp_.xz, vec2(39.3468, 11.1351))) * 24634.6345);
        float lt_ = 1.0 - smoothstep(1.0 - 0.6 * fz_, 1.12 - 0.6 * fz_, fq_);
        fk_ *= lt_ * (1.0 + 0.22 * fz_);` : ''}
        transformed *= fk_;
      }
      #include <project_vertex>`)
      // тень берётся один раз в точке основания пучка (как у земли под ним), а не в каждой вершине тонкой травинки:
      // иначе при отдалении камеры (карта теней растягивается) травинки тоньше текселя «кипят» чёрными пятнами
      .replace('#include <shadowmap_vertex>', `#ifdef USE_SHADOWMAP
          vec4 wpSave_ = worldPosition;
          worldPosition = modelMatrix * (instanceMatrix * vec4(0.0, 0.12, 0.0, 1.0));
        #endif
        #include <shadowmap_vertex>
        #ifdef USE_SHADOWMAP
          worldPosition = wpSave_;
        #endif`);
    if (bend > 0) bendShader(shader, bend);
  };
  mat.customProgramCacheKey = () => key + `|flora${widen ? 'W' : 'N'}${plain ? 'P' : ''}${bend > 0 ? 'B' + bend : ''}`;
  mat.userData.noLook = true; // как у травы: контактная тень «лука» затемнила бы всё низкое целиком
  mat.needsUpdate = true;
  return mat;
}

/* ---------- сезоны: множитель цвета и «рост» (0 — нет, 1 — полный) для [весна, лето, осень, зима] ---------- */
interface Season { tint: C[]; grow: number[] }
const S_GRASS: Season = { tint: [[0.9, 1.1, 0.95], [1, 1, 1], [1.08, 0.94, 0.8], [0.9, 0.9, 0.9]], grow: [1, 1, 1, 0.8] };
const S_SPIKE: Season = { tint: [[0.82, 1.06, 0.78], [1, 1, 1], [1.1, 0.88, 0.7], [0.86, 0.82, 0.78]], grow: [1, 1, 1, 0.8] };
const S_RED: Season = { tint: [[0.8, 1.1, 0.7], [1, 1, 1], [1.12, 0.9, 0.8], [0.88, 0.84, 0.82]], grow: [1, 1, 1, 0.8] };
const S_FLOWER = (g: number[], autumn = [0.9, 0.85, 0.75]): Season => ({ tint: [[1, 1, 1], [1, 1, 1], autumn as C, [1, 1, 1]], grow: g });
const S_MUSH = (g: number[]): Season => ({ tint: [[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]], grow: g });

interface KindDef {
  geo: () => THREE.BufferGeometry; sway: number; thin: boolean; bend: number; season: Season;
  scale: [number, number]; shadow?: 'grass' | 'flower'; sr?: number;
}
/* масштабы: пучки заметно мельче прежних, цветы — в 1.5–2 раза */
const KINDS: Record<FloraKind, KindDef> = {
  fescueLow: { geo: fescueLow, sway: 0.02, thin: true, bend: 0.28, season: S_GRASS, scale: [0.8, 1.2], shadow: 'grass', sr: 0.2 },
  fescueTall: { geo: fescueTall, sway: 0.022, thin: true, bend: 0.42, season: S_GRASS, scale: [0.7, 1.05], shadow: 'grass', sr: 0.17 },
  fescueEars: { geo: fescueEars, sway: 0.026, thin: true, bend: 0.5, season: S_GRASS, scale: [0.7, 1.0], shadow: 'grass', sr: 0.17 },
  fescueArch: { geo: fescueArch, sway: 0.022, thin: true, bend: 0.4, season: S_GRASS, scale: [0.65, 1.0], shadow: 'grass', sr: 0.22 },
  fescueSprawl: { geo: fescueSprawl, sway: 0.016, thin: true, bend: 0.2, season: S_GRASS, scale: [0.8, 1.25], shadow: 'grass', sr: 0.24 },
  fescueMix: { geo: fescueMix, sway: 0.022, thin: true, bend: 0.38, season: S_GRASS, scale: [0.7, 1.05], shadow: 'grass', sr: 0.19 },
  spike: { geo: () => spikeGeo(11, 9, 0), sway: 0.03, thin: true, bend: 0.5, season: S_SPIKE, scale: [0.5, 0.85], shadow: 'grass', sr: 0.17 },
  spikeBent: { geo: () => spikeGeo(12, 8, 0.9), sway: 0.03, thin: true, bend: 0.45, season: S_SPIKE, scale: [0.5, 0.85], shadow: 'grass', sr: 0.2 },
  redtuft: { geo: redtuftGeo, sway: 0.028, thin: true, bend: 0.38, season: S_RED, scale: [0.62, 1.0], shadow: 'grass', sr: 0.2 },
  redArch: { geo: redArchGeo, sway: 0.028, thin: true, bend: 0.32, season: S_RED, scale: [0.62, 1.0], shadow: 'grass', sr: 0.26 },
  cattail: { geo: cattailGeo, sway: 0.02, thin: true, bend: 0, season: { tint: [[0.9, 1.1, 0.8], [1, 1, 1], [1.1, 0.9, 0.75], [0.9, 0.86, 0.8]], grow: [0.8, 1, 1, 0.7] }, scale: [0.9, 1.4] },
  daisy: { geo: daisyGeo, sway: 0.025, thin: true, bend: 0.3, season: S_FLOWER([0.55, 1, 0.38, 0]), scale: [0.5, 0.76], shadow: 'flower', sr: 0.3 },
  poppy: { geo: poppyGeo, sway: 0.025, thin: true, bend: 0.3, season: S_FLOWER([0.4, 1, 0.3, 0], [0.85, 0.8, 0.75]), scale: [0.38, 0.55], shadow: 'flower', sr: 0.3 },
  bluebell: { geo: bluebellGeo, sway: 0.025, thin: true, bend: 0.3, season: S_FLOWER([0.8, 0.9, 0.3, 0], [0.9, 0.85, 0.85]), scale: [0.5, 0.76], shadow: 'flower', sr: 0.3 },
  buttercup: { geo: buttercupGeo, sway: 0.02, thin: true, bend: 0.22, season: S_FLOWER([0.8, 1, 0.4, 0], [0.9, 0.9, 0.8]), scale: [0.5, 0.76], shadow: 'flower', sr: 0.3 },
  fireweed: { geo: fireweedGeo, sway: 0.02, thin: true, bend: 0.38, season: S_FLOWER([0.2, 0.9, 0.55, 0], [0.85, 0.8, 0.8]), scale: [0.52, 0.78], shadow: 'flower', sr: 0.28 },
  agaric: { geo: agaricGeo, sway: 0, thin: false, bend: 0, season: S_MUSH([0.25, 0.55, 1, 0]), scale: [0.95, 1.4] },
  bolete: { geo: boleteGeo, sway: 0, thin: false, bend: 0, season: S_MUSH([0.2, 0.5, 1, 0]), scale: [0.95, 1.4] },
  chanterelle: { geo: chanterelleGeo, sway: 0, thin: false, bend: 0, season: S_MUSH([0.15, 0.6, 1, 0]), scale: [0.95, 1.4] },
};
const ALL = Object.keys(KINDS) as FloraKind[];

/* ---------- расселение ---------- */
// зоны: 0 стоянка, 1 ягодная поляна, 2 бор, 3 горы, 4 берег, 5 болото, 6 чаща, 7 разбойники, 8 капище
const zw = (a: number[], zn: number) => a[zn] ?? 0;
const patch = (x: number, z: number, seed: number, sc: number, lo: number, hi: number) => smooth(lo, hi, fbm(x * sc, z * sc, seed, 3));
const WHITE: C = [1, 1, 1];
/** Оттенки сизой травы — НЕ абсолютные цвета, а множители к тону земли в точке посадки (см. World.groundColor):
 *  пучок чуть светлее и теплее земли под ним (к кончикам), без голубовато-мятного сдвига, который раньше выбивался из палитры игры.
 *  Тёплая палитра: оливковый, жёлто-оливковый («выгоревший» на солнце), тёмный лесной, золотистый — как кроны берёз и дубов. */
const FESCUE_TINTS: { c: C; w: number }[] = [{ c: [1.5, 1.4, 1.0], w: 4 }, { c: [1.4, 1.38, 1.05], w: 2.5 }, { c: [1.68, 1.44, 0.88], w: 2 }, { c: [1.26, 1.26, 1.0], w: 2 }, { c: [1.82, 1.46, 0.84], w: 0.8 }];
const SPIKE_TINTS: { c: C; w: number }[] = [{ c: hexC('#d8b050'), w: 4.5 }, { c: hexC('#cfc07a'), w: 2.5 }, { c: hexC('#9fb050'), w: 2.5 }, { c: hexC('#cfd2a8'), w: 1 }, { c: hexC('#c0683a'), w: 0.7 }];
const RED_TINTS: { c: C; w: number }[] = [{ c: hexC('#c4501e'), w: 3.5 }, { c: hexC('#8a2030'), w: 2.5 }, { c: hexC('#d8782a'), w: 2.5 }, { c: hexC('#c9a03a'), w: 1.5 }, { c: hexC('#b04058'), w: 0.7 }];
const pickW = <T extends { w: number }>(r: () => number, a: T[]): T => { let t = r() * a.reduce((s, e) => s + e.w, 0); for (const e of a) { if (t < e.w) return e; t -= e.w; } return a[0]; };

/** «характеры» колоний сизой травы: набор видов и веса */
const FESCUE_CHAR: { k: FloraKind; w: number }[][] = [
  [{ k: 'fescueLow', w: 3 }, { k: 'fescueMix', w: 2.5 }, { k: 'fescueTall', w: 1.5 }, { k: 'fescueEars', w: 1 }, { k: 'fescueArch', w: 1 }, { k: 'fescueSprawl', w: 1 }], // луговая
  [{ k: 'fescueTall', w: 3.5 }, { k: 'fescueEars', w: 3 }, { k: 'fescueArch', w: 2 }, { k: 'fescueMix', w: 1.5 }],                                                    // высокая стоячая
  [{ k: 'fescueLow', w: 5 }, { k: 'fescueSprawl', w: 3.5 }, { k: 'fescueMix', w: 1.5 }],                                                                          // «газонная»
  [{ k: 'fescueArch', w: 5 }, { k: 'fescueTall', w: 2 }, { k: 'fescueEars', w: 2 }, { k: 'fescueLow', w: 1 }],                                                     // ветреная, полёглая
];
/** цветы: веса по зонам (как раньше) */
const FZONE: Record<string, number[]> = {
  daisy: [0.9, 1, 0.12, 0, 0.08, 0.2, 0.3, 0.25, 0.7], poppy: [0.6, 0.7, 0.05, 0, 0.05, 0.05, 0.1, 0.5, 0.6], bluebell: [0.5, 0.8, 0.35, 0, 0.05, 0.7, 0.8, 0.1, 0.4],
  buttercup: [0.8, 1, 0.2, 0.04, 0.2, 0.5, 0.2, 0.3, 0.6], fireweed: [0.3, 0.4, 0.5, 0.03, 0.12, 0.2, 0.2, 0.6, 0.3],
};
const FLOWERS: FloraKind[] = ['daisy', 'poppy', 'bluebell', 'buttercup', 'fireweed'];

interface Item { x: number; y: number; z: number; s: number; rot: number; c: C; sy: number }
interface Chunk { mesh: THREE.InstancedMesh; kind: FloraKind; cx: number; cz: number; n: number; base: Float32Array }
interface Decal { mesh: THREE.InstancedMesh; group: 'grass' | 'flower'; cx: number; cz: number; n: number }

export class Flora {
  chunks: Chunk[] = [];
  decals: Decal[] = [];
  insects: Insects;
  private grow = {} as Record<FloraKind, { value: number }>;
  private q = 1; private on = true;
  private seasonKey = '';

  constructor(host: FloraHost) {
    const CK = 80, cols = Math.ceil(160 / CK), rows = Math.ceil(110 / CK), r = rng(5150), d = new THREE.Object3D();
    const tut = MAPCFG.tutorial, P = host.plant;
    const items = {} as Record<FloraKind, Item[]>; for (const k of ALL) items[k] = [];
    const spots: { x: number; y: number; z: number }[] = [];
    const slopeAt = (x: number, z: number) => Math.hypot(host.heightAt(x + 0.7, z) - host.heightAt(x - 0.7, z), host.heightAt(x, z + 0.7) - host.heightAt(x, z - 0.7)) / 1.4;
    const put = (kind: FloraKind, x: number, z: number, s: number, c: C) => {
      items[kind].push({ x, y: host.heightAt(x, z) - 0.02, z, s, rot: r() * 6.283, c, sy: 0.85 + r() * 0.35 });
    };
    const sc = (kind: FloraKind) => lerp(KINDS[kind].scale[0], KINDS[kind].scale[1], r());
    const jit = (c: C): C => mul(c, 0.92 + r() * 0.16);
    /** множитель оттенка × тон земли в точке (так пучок всегда «из этой земли») */
    const onGround = (t: C, x: number, z: number): C => { const g = host.groundColor(x, z); return [g[0] * t[0], g[1] * t[1], g[2] * t[2]]; };
    /** не ближе gap друг к другу (пуассоновский отбор центров колоний) */
    const spacing = (gap: number) => {
      const cell = new Map<number, [number, number][]>(), key = (i: number, j: number) => i * 4096 + j;
      return (x: number, z: number) => {
        const ci = Math.floor(x / gap), cj = Math.floor(z / gap);
        for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) for (const p of cell.get(key(i, j)) ?? []) if ((p[0] - x) ** 2 + (p[1] - z) ** 2 < gap * gap) return false;
        const k = key(ci, cj); let a = cell.get(k); if (!a) cell.set(k, a = []); a.push([x, z]); return true;
      };
    };
    /** n точек вокруг центра, плотнее к середине; ft — пригодность места, put — что посадить (d — доля радиуса 0…1) */
    const around = (cx: number, cz: number, R: number, n: number, ft: (x: number, z: number) => number, maxSl: number, make: (x: number, z: number, d: number) => void) => {
      for (let i = 0; i < n; i++) {
        const a = r() * 6.283, dd = R * Math.pow(r(), 0.6), x = cx + Math.cos(a) * dd, z = cz + Math.sin(a) * dd;
        if (x < 1 || z < 1 || x > 159 || z > 109) continue;
        if (r() > ft(x, z) || slopeAt(x, z) > maxSl) continue;
        make(x, z, dd / R);
      }
    };

    /* ===== сизая трава: колонии на зелёном покрове ===== */
    {
      const free = spacing(2.4); let made = 0;
      const target = tut ? 150 : 330;
      for (let tries = 0; tries < 70000 && made < target; tries++) {
        const x = 1 + r() * 158, z = 1 + r() * 108, zn = host.zoneAt(x, z), g = host.groveAt(x, z);
        const f = P.fit(x, z); if (f < 0.6) continue;
        const gr = P.green(x, z);
        const p = zw([0.9, 0.85, 0.6, 0.15, 0.55, 0.5, 0.5, 0.7, 0.8], zn) * (0.18 + 0.82 * patch(x, z, 302, 0.055, 0.34, 0.62)) * (1 - g * 0.4) * (0.2 + 0.8 * gr) * f;
        if (r() > p || !free(x, z)) continue;
        made++;
        const R = 0.7 + Math.pow(r(), 1.5) * 2.5, n = Math.round(3 + R * R * (1.3 + r() * 1.7)), ch = FESCUE_CHAR[Math.floor(r() * FESCUE_CHAR.length)], tint = pickW(r, FESCUE_TINTS).c, s0 = 0.82 + r() * 0.28;
        around(x, z, R, n, (px, pz) => P.fit(px, pz) * (0.3 + 0.7 * P.green(px, pz)), 0.9, (px, pz, dd) => {
          const kind = r() < 0.04 ? 'redtuft' : pickW(r, ch.map(e => ({ k: e.k, w: e.w }))).k;
          put(kind, px, pz, sc(kind) * s0 * (1 - 0.25 * dd) * (0.85 + r() * 0.25), kind === 'redtuft' ? jit(pickW(r, RED_TINTS).c) : jit(onGround(tint, px, pz)));
        });
      }
    }
    /* ===== колоски (золотистые): на сухих и жёлтых местах, редко на гальке ===== */
    {
      const free = spacing(3); let made = 0;
      for (let tries = 0; tries < 50000 && made < (tut ? 40 : 105); tries++) {
        const x = 1 + r() * 158, z = 1 + r() * 108, zn = host.zoneAt(x, z), g = host.groveAt(x, z);
        const f = P.fit(x, z, 0.1, false, true); if (f < 0.3) continue;
        const gv = host.groundVar(x, z), dryk = Math.max(gv.dry, gv.yel * 0.8);
        const p = zw([1, 1, 0.45, 0.3, 0.5, 0.7, 0.35, 0.7, 0.9], zn) * patch(x, z, 301, 0.045, 0.38, 0.62) * (1 - g * 0.6) * (0.25 + 0.75 * dryk) * f;
        if (r() > p || !free(x, z)) continue;
        made++;
        const R = 0.6 + Math.pow(r(), 1.4) * 1.9, n = Math.round(3 + R * R * (1.2 + r() * 1.4)), tint = pickW(r, SPIKE_TINTS).c, bentW = r() < 0.4 ? 0.7 : 0.25;
        around(x, z, R, n, (px, pz) => P.fit(px, pz, 0.1, false, true), 0.9, (px, pz, dd) => {
          const kind: FloraKind = r() < bentW ? 'spikeBent' : 'spike';
          put(kind, px, pz, sc(kind) * (1 - 0.2 * dd), jit(tint));
        });
      }
    }
    /* ===== багряная трава: сухие, каменистые и жаркие места ===== */
    {
      const free = spacing(3.4); let made = 0;
      for (let tries = 0; tries < 50000 && made < (tut ? 14 : 55); tries++) {
        const x = 1 + r() * 158, z = 1 + r() * 108, zn = host.zoneAt(x, z), g = host.groveAt(x, z);
        const f = P.fit(x, z, 0.12, false, true); if (f < 0.3) continue;
        const gv = host.groundVar(x, z);
        const p = zw([0.25, 0.12, 0.35, 0.6, 0.6, 0.3, 0.12, 0.8, 0.45], zn) * patch(x, z, 303, 0.05, 0.46, 0.7) * (0.3 + 0.9 * gv.dry) * (1 - g * 0.6) * f;
        if (r() > p || !free(x, z)) continue;
        made++;
        const R = 0.6 + Math.pow(r(), 1.4) * 1.5, n = Math.round(3 + R * R * (1 + r() * 1.2)), tint = pickW(r, RED_TINTS).c;
        around(x, z, R, n, (px, pz) => P.fit(px, pz, 0.12, false, true), 0.95, (px, pz, dd) => {
          const kind: FloraKind = r() < 0.4 ? 'redArch' : 'redtuft';
          put(kind, px, pz, sc(kind) * (1 - 0.2 * dd), jit(tint));
        });
      }
    }
    /* ===== рогоз: на влажном берегу, но не в воде ===== */
    {
      let made = 0;
      for (let tries = 0; tries < 60000 && made < (tut ? 40 : 120); tries++) {
        const x = 1 + r() * 158, z = 1 + r() * 108, h = host.heightAt(x, z);
        if (h < 0.17 || h > 0.5) continue;
        const wd = host.landMetric(x, z, true); if (wd > 4.2) continue;
        const zn = host.zoneAt(x, z);
        if (r() > (zn === 5 ? 0.9 : 0.5) * patch(x, z, 304, 0.08, 0.3, 0.55)) continue;
        if (!P.free(x, z)) continue; // постройки, ресурсы, стволы, тропы — не здесь
        if (slopeAt(x, z) > 0.6) continue;
        const R = 0.5 + r() * 1.1;
        around(x, z, R, 2 + Math.floor(r() * 4), (px, pz) => { const hh = host.heightAt(px, pz); return hh > 0.17 && hh < 0.5 && P.free(px, pz) ? 1 : 0; }, 0.6, (px, pz) => put('cattail', px, pz, sc('cattail'), WHITE));
        made++;
      }
    }

    /* ===== цветы: поляны и островки ===== */
    {
      const flowerP = (k: FloraKind, zn: number) => zw(FZONE[k], zn);
      const pickFlower = (zn: number, excl?: FloraKind): FloraKind => {
        const w = FLOWERS.filter(k => k !== excl && !(tut && k === 'poppy')).map(k => ({ k, w: flowerP(k, zn) + 0.03 }));
        return pickW(r, w).k;
      };
      const glades = (count: number, big: boolean) => {
        const free = spacing(big ? 11 : 5); let made = 0;
        for (let tries = 0; tries < 60000 && made < count; tries++) {
          const x = 1 + r() * 158, z = 1 + r() * 108, zn = host.zoneAt(x, z), g = host.groveAt(x, z);
          if (g > 0.55 || slopeAt(x, z) > 0.45) continue;
          const f = P.fit(x, z); if (f < 0.7) continue;
          const zs = Math.max(...FLOWERS.map(k => flowerP(k, zn)));
          const p = zs * patch(x, z, big ? 310 : 311, 0.05, 0.4, 0.62) * (0.3 + 0.7 * P.green(x, z)) * (1 - g * 0.8) * f;
          if (r() > p || !free(x, z)) continue;
          made++;
          const dom = pickFlower(zn), sec = pickFlower(zn, dom), thr = pickFlower(zn, sec);
          const R = big ? 2.4 + r() * r() * 3.2 : 0.8 + r() * 1.0, n = big ? Math.min(44, Math.round(R * R * (1.15 + r() * 0.9))) : 3 + Math.floor(r() * 6);
          const cfg = r() < 0.5 ? 0.6 : 0.8; // доля главного вида в середине
          around(x, z, R, n, (px, pz) => P.fit(px, pz) * (0.35 + 0.65 * P.green(px, pz)), 0.55, (px, pz, dd) => {
            const t = r(), kind = dd < 0.62 ? (t < cfg ? dom : t < 0.92 ? sec : thr) : (t < 0.3 ? dom : t < 0.75 ? sec : thr);
            put(kind, px, pz, sc(kind) * (0.88 + r() * 0.24), WHITE);
            if (r() < (big ? 0.12 : 0.35)) spots.push({ x: px, y: 0.2 + 0.1 * sc(kind), z: pz });
          });
          // у края поляны — пара пучков сизой травы: цветы не растут «в пустоте»
          if (big) around(x, z, R * 1.15, Math.round(R * 1.2), (px, pz) => P.fit(px, pz) * P.green(px, pz), 0.8, (px, pz) => { const kind: FloraKind = r() < 0.5 ? 'fescueMix' : 'fescueLow'; put(kind, px, pz, sc(kind) * 0.85, jit(onGround(FESCUE_TINTS[0].c, px, pz))); });
        }
      };
      glades(tut ? 0 : 58, true);
      glades(tut ? 14 : 100, false);
      if (tut) this.poppyClusters(host, r, items, spots, put);
    }

    /* ===== грибы: семейки у стволов (ель, берёза, дуб), иногда — «ведьмин круг» ===== */
    if (!tut) {
      const cand = host.trees.filter(t => !t.scn && t.amt > 0 && t.sp !== 'dead' && t.zone !== 3 && t.zone !== 4);
      const want = 78, cap = 190, cnt: Record<string, number> = { agaric: 0, bolete: 0, chanterelle: 0 };
      let made = 0;
      for (let tries = 0; tries < 6000 && made < want && cand.length; tries++) {
        const t = cand[Math.floor(r() * cand.length)], g = host.groveAt(t.x, t.z);
        if (r() > (0.25 + 0.75 * g) * (0.3 + 0.7 * patch(t.x, t.z, 330, 0.07, 0.36, 0.6))) continue;
        const mixes: { k: FloraKind; w: number }[] = t.sp === 'elka' ? [{ k: 'bolete', w: 4 }, { k: 'chanterelle', w: 3 }, { k: 'agaric', w: 2 }]
          : t.sp === 'bereza' ? [{ k: 'agaric', w: 5 }, { k: 'bolete', w: 3 }, { k: 'chanterelle', w: 1 }] : [{ k: 'bolete', w: 4 }, { k: 'chanterelle', w: 2.5 }, { k: 'agaric', w: 1.5 }];
        const main = pickW(r, mixes).k, second = pickW(r, mixes).k;
        const ring = main === 'agaric' && r() < 0.18, rr = (0.9 + r() * 1.3) * Math.sqrt(t.s), a0 = r() * 6.283;
        const R = ring ? rr : 0.35 + r() * 0.55, n = ring ? 7 + Math.floor(r() * 4) : 3 + Math.floor(r() * 4);
        const cx = ring ? t.x : t.x + Math.cos(a0) * rr, cz = ring ? t.z : t.z + Math.sin(a0) * rr;
        let placed = 0;
        for (let i = 0; i < n; i++) {
          const a = ring ? (i / n) * 6.283 + (r() - 0.5) * 0.25 : r() * 6.283, d = ring ? R * (0.95 + r() * 0.1) : R * Math.sqrt(r());
          const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
          if (x < 1 || z < 1 || x > 159 || z > 109 || P.fit(x, z, 0, false) <= 0.3 || slopeAt(x, z) > 0.6) continue;
          const kind = ring || r() < 0.72 ? main : second;
          if (cnt[kind] >= cap) continue;
          cnt[kind]++; placed++;
          put(kind, x, z, sc(kind) * (0.8 + r() * 0.35), WHITE);
        }
        if (placed) made++;
      }
    }

    /* ---- собираем меши: по виду и чанку 80×80, внутри чанка порядок случаен (разрежение по качеству — равномерное) ---- */
    const shuffle = <T,>(a: T[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const chunkOf = (it: { x: number; z: number }) => Math.min(rows - 1, Math.floor(it.z / CK)) * cols + Math.min(cols - 1, Math.floor(it.x / CK));
    for (const kind of ALL) {
      const def = KINDS[kind], grow = this.grow[kind] = { value: 1 };
      if (!items[kind].length) continue;
      const geo = def.geo(), mat = floraMat(grow, def.sway, def.thin, def.bend, /^(fescue|spike|red|cattail)/.test(kind));
      const lists: Item[][] = Array.from({ length: cols * rows }, () => []);
      for (const it of items[kind]) lists[chunkOf(it)].push(it);
      lists.forEach((l, ci) => {
        if (!l.length) return;
        shuffle(l);
        const m = new THREE.InstancedMesh(geo, mat, l.length), base = new Float32Array(l.length * 3);
        m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(l.length * 3), 3);
        l.forEach((it, i) => {
          d.position.set(it.x, it.y, it.z); d.rotation.set((r() - 0.5) * 0.12, it.rot, (r() - 0.5) * 0.12);
          d.scale.set(it.s * (0.85 + r() * 0.3), it.s * it.sy, it.s * (0.85 + r() * 0.3)); d.updateMatrix();
          m.setMatrixAt(i, d.matrix); base.set(it.c, i * 3);
        });
        m.castShadow = false; m.receiveShadow = true; m.matrixAutoUpdate = false; m.instanceMatrix.needsUpdate = true;
        const cx = ((ci % cols) + 0.5) * CK, cz = (Math.floor(ci / cols) + 0.5) * CK;
        m.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, 2, cz), CK * 0.75 + 3);
        host.props.add(m); this.chunks.push({ mesh: m, kind, cx, cz, n: l.length, base });
      });
    }
    /* Пятна-«тени» под пучками (тёмные полупрозрачные плоскости) убраны: на отдалении они склеивались в чёрные кляксы и мерцали (z-fighting с землёй). */
    this.insects = new Insects(host.props, spots);
    this.updateSeason(1, 0);
  }

  /** Обучающая карта: маки — 6 небольших скоплений в разных частях поляны (район 1), в каждом 3–5 пучков в кругу ≈ 2 ед. */
  private poppyClusters(host: FloraHost, r: () => number, items: Record<FloraKind, Item[]>, spots: { x: number; y: number; z: number }[], put: (kind: FloraKind, x: number, z: number, s: number, c: C) => void) {
    const ok = (x: number, z: number) => host.plant.fit(x, z) > 0.5 && host.zoneAt(x, z) === 1;
    const centers: [number, number][] = [];
    for (let tries = 0; tries < 4000 && centers.length < 6; tries++) {
      const x = 62 + r() * 46, z = 30 + r() * 52;
      if (!ok(x, z) || host.groveAt(x, z) > 0.3) continue;
      if (centers.some(c => Math.hypot(c[0] - x, c[1] - z) < 13)) continue; // скопления далеко друг от друга — по всей поляне
      centers.push([x, z]);
    }
    for (const [cx, cz] of centers) {
      const n = 3 + Math.floor(r() * 3);
      for (let i = 0; i < n; i++) {
        const a = r() * 6.283, d = Math.sqrt(r()) * 2.1, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
        if (!ok(x, z)) continue;
        put('poppy', x, z, lerp(0.42, 0.58, r()), [0.92 + r() * 0.16, 0.92 + r() * 0.16, 0.92 + r() * 0.16]);
        if (r() < 0.4) spots.push({ x, y: 0.25, z });
      }
    }
    void items;
  }

  /** Выметает растения (и их тени) внутри области: inside(x, z) — попадает ли основание; cx, cz, R — грубая рамка. */
  sweep(inside: (x: number, z: number) => boolean, cx: number, cz: number, R: number) {
    const half = 40 * 1.5;
    for (const c of [...this.chunks, ...this.decals]) {
      if (Math.abs(c.cx - cx) > half + R || Math.abs(c.cz - cz) > half + R) continue;
      const m = c.mesh, a = m.instanceMatrix.array as Float32Array; let ch = false;
      for (let i = 0; i < m.instanceMatrix.count; i++) {
        const o = i * 16; if (a[o] === 0 && a[o + 5] === 0 && a[o + 10] === 0) continue;
        if (inside(a[o + 12], a[o + 14])) { a.fill(0, o, o + 16); ch = true; }
      }
      if (ch) m.instanceMatrix.needsUpdate = true;
    }
  }

  /** a — номер сезона 0…3, f — доля перехода к следующему (0…1) */
  updateSeason(a: number, f: number) {
    const b = (a + 1) % 4, key = `${a}|${f.toFixed(2)}`;
    if (key === this.seasonKey) return;
    this.seasonKey = key;
    for (const k of ALL) { const S = KINDS[k].season; if (this.grow[k]) this.grow[k].value = lerp(S.grow[a], S.grow[b], f); }
    for (const ch of this.chunks) {
      const S = KINDS[ch.kind].season, A = S.tint[a], B = S.tint[b], ic = ch.mesh.instanceColor!, tr = lerp(A[0], B[0], f), tg = lerp(A[1], B[1], f), tb = lerp(A[2], B[2], f);
      for (let i = 0; i < ch.n; i++) ic.setXYZ(i, ch.base[i * 3] * tr, ch.base[i * 3 + 1] * tg, ch.base[i * 3 + 2] * tb);
      ic.needsUpdate = true;
    }
    this.refresh();
  }
  /** густота по настройке качества (как у травы) */
  setQuality(q: number) { this.q = q; this.refresh(); }
  /** трава в целом включена (под сплошным снегом — нет) */
  setVisible(on: boolean) { if (on !== this.on) { this.on = on; this.refresh(); } }
  private refresh() {
    for (const ch of this.chunks) {
      const cnt = Math.floor(ch.n * this.q);
      ch.mesh.count = cnt; ch.mesh.visible = this.on && cnt > 0 && this.grow[ch.kind].value > 0.02;
    }
    for (const dc of this.decals) {
      const cnt = Math.floor(dc.n * this.q), gk = dc.group === 'grass' ? 'fescueLow' : 'daisy';
      dc.mesh.count = cnt; dc.mesh.visible = this.on && cnt > 0 && this.grow[gk].value > 0.02;
    }
  }
  /** каждый кадр: бабочки и пчёлы активны днём, в тепло и без дождя */
  tick() {
    const sc = TREE_U.uSunCol.value, light = smooth(0.3, 0.7, Math.max(sc.r, sc.g, sc.b));
    const warm = Math.min(1, this.grow.daisy.value * 1.4) * (1 - SNOW_U.value);
    this.insects.setActivity(this.on ? light * warm * (1 - Math.min(1, RAIN_U.uWet.value * 1.5)) : 0);
  }
}
