import * as THREE from 'three';
import { fbm, rng, smooth, lerp } from './util';
import { SNOW_U } from './fx';
import { RAIN_U } from './rain';
import { softPlant } from './trees';
import { MAPCFG } from './defs';

/* =====================================================================
   НОВАЯ ФЛОРА: колоски, сизая и багряная трава, рогоз, цветы пяти видов и грибы трёх видов.

   Всё — InstancedMesh (крупные чанки 80×80 ед., отсечение камерой), по одному материалу на вид:
   • трава и цветы слегка качаются на ветру (softPlant), тонкие стебли расширяются вдали до ≈1.4 px (как у пучков травы в world.ts);
   • сезоны: каждый вид «вырастает» и «уходит» своим чередом (у каждого экземпляра свой порог), цвет плавно меняется,
     цветы — весной и летом, грибы — осенью, под снегом всё скрывается (общий SNOW_U);
   • в дождь всё темнеет вместе с землёй (RAIN_U.uWet);
   • расселение — пятнами по шуму и по зонам: цветы — на лугах и полянах, грибы — в рощах и борах, багряная трава — на сухих и каменистых местах,
     рогоз — у воды; вокруг построек экземпляры выметаются вместе с травой (World.clearVegetation).
   ===================================================================== */
type V = [number, number, number];
type C = [number, number, number];
const hexC = (h: string): C => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const gray = (v: number): C => [v, v, v];
const mul = (a: C, k: number): C => [a[0] * k, a[1] * k, a[2] * k];

/** Что нужно флоре от мира (World подходит как есть). */
export interface FloraHost {
  props: THREE.Group;
  heightAt(x: number, z: number): number;
  zoneAt(x: number, z: number): number;
  groveAt(x: number, z: number): number;
  landMetric(x: number, z: number): number;
  groundVar(x: number, z: number): { yel: number; bright: number; dry: number; bald: number; tramp: number; shore: number; gravel: number };
}

export type FloraKind = 'spike' | 'fescue' | 'redtuft' | 'cattail' | 'daisy' | 'poppy' | 'bluebell' | 'buttercup' | 'fireweed' | 'agaric' | 'bolete' | 'chanterelle';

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

/* ---------- виды ---------- */
const STEM0 = hexC('#2c5216'), STEM1 = hexC('#5b8c32'), LEAF = hexC('#3d7022');

/** колоски: пучок тонких стебельков, на конце каждого — колос (две пересечённые «веретёнца») + несколько узких листьев у земли */
function spikeGeo() {
  const r = rng(11), g = new GB(), CB = gray(0.34), CM = gray(0.74);
  for (let i = 0; i < 9; i++) {
    const a = r() * 6.283, rad = Math.pow(r(), 0.65) * 0.11, ox = Math.cos(a) * rad, oz = Math.sin(a) * rad, centre = 1 - rad / 0.12;
    const h = 0.5 + r() * 0.35 + centre * 0.18, lean = 0.04 + r() * 0.16 + (1 - centre) * 0.1, la = a + (r() - 0.5);
    const lx = Math.cos(la) * lean, lz = Math.sin(la) * lean, wd: [number, number] = [-Math.sin(la), Math.cos(la)];
    g.ribbon([[ox, 0, oz], [ox + lx * 0.3, h * 0.5, oz + lz * 0.3], [ox + lx, h, oz + lz]], [0.0125, 0.009, 0.006], wd, [CB, CM, CM]);
    const el = 0.14 + r() * 0.08, ew = 0.026 + r() * 0.01, tx = ox + lx, tz = oz + lz, ex = tx + lx * 0.3, ez = tz + lz * 0.3;
    for (const ph of [la + Math.PI / 2, la]) {
      g.ribbon([[tx, h - 0.01, tz], [(tx + ex) / 2, h + el * 0.45, (tz + ez) / 2], [ex, h + el, ez]], [0.002, ew, 0], [Math.cos(ph), Math.sin(ph)], [[1, 0.95, 0.78], [0.96, 0.86, 0.56], [0.82, 0.66, 0.36]]);
    }
  }
  for (let i = 0; i < 4; i++) blade(g, (r() - 0.5) * 0.1, (r() - 0.5) * 0.1, r() * 6.283, 0.3 + r() * 0.2, 0.15 + r() * 0.18, 0.014, gray(0.3), gray(0.62), gray(0.9));
  return g.build(false);
}
/** сизая дерновина: много тонких коротких листьев, ложатся дугой */
function fescueGeo() {
  const r = rng(12), g = new GB();
  for (let i = 0; i < 15; i++) {
    const a = r() * 6.283, o = Math.pow(r(), 0.7), rad = o * 0.05;
    blade(g, Math.cos(a) * rad, Math.sin(a) * rad, a + (r() - 0.5) * 0.6, (0.3 - o * 0.1) * (0.7 + r() * 0.5), 0.04 + o * 0.2 + r() * 0.05, 0.011 + r() * 0.006, gray(0.3), gray(0.72), gray(1.0), (r() - 0.5) * 0.05);
  }
  return g.build(true);
}
/** багряная трава: широкие дугой изогнутые листья (цвет задаёт оттенок экземпляра) */
function redGeo() {
  const r = rng(13), g = new GB();
  for (let i = 0; i < 11; i++) {
    const a = r() * 6.283, o = Math.pow(r(), 0.7), rad = o * 0.06;
    blade(g, Math.cos(a) * rad, Math.sin(a) * rad, a + (r() - 0.5) * 0.5, (0.55 - o * 0.2) * (0.7 + r() * 0.5), 0.08 + o * 0.3 + r() * 0.06, 0.02 + r() * 0.012, gray(0.28), gray(0.7), gray(1.0), (r() - 0.5) * 0.08);
  }
  return g.build(true);
}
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
    for (let s = 0; s < 3; s++) { const p0 = at(s / 3 + (s === 0 ? 0 : 0.0)), p1 = at((s + 1) / 3); g.prism(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], 0.009 - s * 0.0015, 0.0085 - s * 0.0015, STEM0, STEM1); }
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

/** мухоморы: красная шляпка с белыми пятнами на светлой ножке */
function agaricGeo() {
  const CAP0 = hexC('#9e1a12'), CAP1 = hexC('#c92a1c'), CAP2 = hexC('#e24a2c'), UND = hexC('#e9dcbc'), ST = hexC('#efe4cc'), ST2 = hexC('#cdbf9c'), SP = hexC('#f7f1e4');
  const R = 0.17, prof: [number, number][] = [[0, 0.55], [0.33, 0.52], [0.66, 0.43], [0.92, 0.27], [1.0, 0.14], [0.78, 0.08], [0.25, 0.1]];
  const capY = (rho: number) => { for (let i = 0; i < 3; i++) if (rho <= prof[i + 1][0]) { const t = (rho - prof[i][0]) / (prof[i + 1][0] - prof[i][0]); return lerp(prof[i][1], prof[i + 1][1], t); } return prof[3][1]; };
  return bunch(31, 3, 0.26, (g, ox, oz, r) => {
    const s = 0.65 + r() * 0.6, sh = (0.14 + r() * 0.08) * s, lean = lean2(r, 0.14), yb = sh - 0.1 * R * s;
    g.lathe([{ r: 0.045 * s, y: 0, c: ST2 }, { r: 0.034 * s, y: sh * 0.4, c: ST }, { r: 0.03 * s, y: sh * 0.8, c: ST }, { r: 0.036 * s, y: sh + 0.01, c: ST }], 6, ox, oz, 0, lean);
    const cl: { r: number; y: number; c: C }[] = prof.map(([rr, yy], i) => ({ r: rr * R * s, y: yy * R * s, c: i < 2 ? CAP0 : i < 4 ? CAP1 : i === 4 ? CAP2 : UND }));
    g.lathe(cl, 7, ox, oz, yb, lean);
    for (let k = 0; k < 6; k++) {
      const a = r() * 6.283, rho = 0.12 + r() * 0.5, y = yb + capY(rho) * R * s + 0.006 * s;
      g.fan(ox + lean[0] * y + Math.cos(a) * rho * R * s, y, oz + lean[1] * y + Math.sin(a) * rho * R * s, [0, 1, 0], 5, (0.016 + r() * 0.012) * s, 0.002, SP);
    }
  });
}
/** боровики: коричневая шляпка-«булка» на толстой ножке */
function boleteGeo() {
  const CAP0 = hexC('#6a3c1c'), CAP1 = hexC('#8c5428'), CAP2 = hexC('#a8743c'), UND = hexC('#d8c98a'), ST = hexC('#dccba0'), ST2 = hexC('#b79a64');
  const R = 0.17, prof: [number, number][] = [[0, 0.62], [0.4, 0.58], [0.75, 0.46], [0.97, 0.28], [1.0, 0.15], [0.8, 0.1], [0.3, 0.12]];
  return bunch(32, 3, 0.26, (g, ox, oz, r) => {
    const s = 0.65 + r() * 0.6, sh = (0.15 + r() * 0.06) * s, lean = lean2(r, 0.1), yb = sh - 0.06 * s;
    g.lathe([{ r: 0.055 * s, y: 0, c: ST2 }, { r: 0.08 * s, y: sh * 0.3, c: ST }, { r: 0.07 * s, y: sh * 0.7, c: ST }, { r: 0.056 * s, y: sh + 0.01, c: ST }], 6, ox, oz, 0, lean);
    g.lathe(prof.map(([rr, yy], i) => ({ r: rr * R * s, y: yy * R * s, c: i < 2 ? CAP0 : i < 4 ? CAP1 : i === 4 ? CAP2 : UND })), 7, ox, oz, yb, lean);
  });
}
/** лисички: оранжевые воронки */
function chanterelleGeo() {
  const O0 = hexC('#c97a14'), O1 = hexC('#e5a02a'), O2 = hexC('#f0bb4c');
  return bunch(33, 5, 0.26, (g, ox, oz, r) => {
    const s = 0.7 + r() * 0.6, lean = lean2(r, 0.2);
    g.lathe([{ r: 0.026 * s, y: 0, c: O0 }, { r: 0.034 * s, y: 0.07 * s, c: O1 }, { r: 0.07 * s, y: 0.125 * s, c: O1 }, { r: 0.125 * s, y: 0.17 * s, c: O2 }, { r: 0.115 * s, y: 0.178 * s, c: O2 }, { r: 0.06 * s, y: 0.148 * s, c: O0 }, { r: 0, y: 0.135 * s, c: O0 }], 6, ox, oz, 0, lean);
  });
}

/* ---------- материал: рост по сезонам, снег, дождь, расширение тонких частей вдали ---------- */
function floraMat(grow: { value: number }, sway: number, widen: boolean) {
  const base = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
  const mat = sway > 0 ? softPlant(base, false, sway) : base;
  const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = function (this: THREE.Material, shader: any, renderer: any) {
    prev.call(this, shader, renderer);
    shader.uniforms.uSnowG = SNOW_U; shader.uniforms.uWetG = RAIN_U.uWet; shader.uniforms.uGrow = grow;
    shader.fragmentShader = 'uniform float uWetG;\n' + shader.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight *= mix(1.0, 0.72, uWetG);\n#include <opaque_fragment>');
    shader.vertexShader = 'attribute vec3 aGw; uniform float uSnowG; uniform float uGrow;\n' + shader.vertexShader.replace('#include <project_vertex>', `{
        vec3 fp_ = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        float fh_ = fract(sin(dot(fp_.xz, vec2(12.9898, 78.233))) * 43758.5453);
        ${widen ? 'float fs_ = max(length(instanceMatrix[0].xyz), 0.2); transformed += aGw * max(0.0, distance(fp_, cameraPosition) * 0.0016 / fs_ - 0.04);' : ''}
        float fk_ = smoothstep(fh_ * 0.55, fh_ * 0.55 + 0.35, min(uGrow, 1.0 - uSnowG)); fk_ = 1.0 - (1.0 - fk_) * (1.0 - fk_);
        transformed *= fk_;
      }
      #include <project_vertex>`);
  };
  mat.customProgramCacheKey = () => key + `|flora${widen ? 'W' : 'N'}`;
  mat.userData.noLook = true; // как у травы: контактная тень «лука» затемнила бы всё низкое целиком
  mat.needsUpdate = true;
  return mat;
}

/* ---------- сезоны: множитель цвета и «рост» (0 — нет, 1 — полный) для [весна, лето, осень, зима] ---------- */
const SEASON: Record<FloraKind, { tint: C[]; grow: number[] }> = {
  spike: { tint: [[0.82, 1.06, 0.78], [1, 1, 1], [1.1, 0.88, 0.7], [0.86, 0.82, 0.78]], grow: [1, 1, 1, 0.8] },
  fescue: { tint: [[0.9, 1.1, 0.95], [1, 1, 1], [1.08, 0.94, 0.8], [0.9, 0.9, 0.9]], grow: [1, 1, 1, 0.8] },
  redtuft: { tint: [[0.8, 1.1, 0.7], [1, 1, 1], [1.12, 0.9, 0.8], [0.88, 0.84, 0.82]], grow: [1, 1, 1, 0.8] },
  cattail: { tint: [[0.9, 1.1, 0.8], [1, 1, 1], [1.1, 0.9, 0.75], [0.9, 0.86, 0.8]], grow: [0.8, 1, 1, 0.7] },
  daisy: { tint: [[1, 1, 1], [1, 1, 1], [0.9, 0.85, 0.75], [1, 1, 1]], grow: [0.55, 1, 0.38, 0] },
  poppy: { tint: [[1, 1, 1], [1, 1, 1], [0.85, 0.8, 0.75], [1, 1, 1]], grow: [0.4, 1, 0.3, 0] },
  bluebell: { tint: [[1, 1, 1], [1, 1, 1], [0.9, 0.85, 0.85], [1, 1, 1]], grow: [0.8, 0.9, 0.3, 0] },
  buttercup: { tint: [[1, 1, 1], [1, 1, 1], [0.9, 0.9, 0.8], [1, 1, 1]], grow: [0.8, 1, 0.4, 0] },
  fireweed: { tint: [[1, 1, 1], [1, 1, 1], [0.85, 0.8, 0.8], [1, 1, 1]], grow: [0.2, 0.9, 0.55, 0] },
  agaric: { tint: [[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]], grow: [0.25, 0.55, 1, 0] },
  bolete: { tint: [[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]], grow: [0.2, 0.5, 1, 0] },
  chanterelle: { tint: [[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]], grow: [0.15, 0.6, 1, 0] },
};

/* ---------- правила расселения ---------- */
// зоны: 0 стоянка, 1 ягодная поляна, 2 бор, 3 горы, 4 берег, 5 болото, 6 чаща, 7 разбойники, 8 капище
interface Ctx { x: number; z: number; h: number; zn: number; g: number; r: () => number; gv: ReturnType<FloraHost['groundVar']>; wd: number; sl: number }
interface Rule {
  kind: FloraKind; target: number; scale: [number, number]; tints: { c: string; w: number }[]; water?: boolean; maxSlope: number;
  p: (c: Ctx) => number;
}
const patch = (x: number, z: number, seed: number, sc: number, lo: number, hi: number) => smooth(lo, hi, fbm(x * sc, z * sc, seed, 3));
const zw = (a: number[], zn: number) => a[zn] ?? 0;
const WHITE = [{ c: '#ffffff', w: 1 }];
const RULES: Rule[] = [
  { kind: 'spike', target: 820, scale: [0.58, 1.0], maxSlope: 0.8, tints: [{ c: '#d8b050', w: 4.5 }, { c: '#cfc07a', w: 2.5 }, { c: '#9fb050', w: 2.5 }, { c: '#cfd2a8', w: 1 }, { c: '#c0683a', w: 0.7 }],
    p: c => zw([1, 1, 0.45, 0.3, 0.5, 0.7, 0.35, 0.7, 0.9], c.zn) * (0.2 + 0.8 * patch(c.x, c.z, 301, 0.045, 0.36, 0.62)) * (1 - c.g * 0.55) * (0.7 + 0.6 * c.gv.dry) },
  { kind: 'fescue', target: 620, scale: [0.9, 1.5], maxSlope: 0.9, tints: [{ c: '#8fb2a6', w: 4 }, { c: '#9db27a', w: 3 }, { c: '#a6a65a', w: 3 }],
    p: c => zw([0.9, 0.8, 0.6, 0.5, 0.7, 0.5, 0.5, 0.8, 0.8], c.zn) * (0.25 + 0.75 * patch(c.x, c.z, 302, 0.06, 0.42, 0.66)) },
  { kind: 'redtuft', target: 230, scale: [0.8, 1.3], maxSlope: 0.9, tints: [{ c: '#c4501e', w: 3.5 }, { c: '#8a2030', w: 2.5 }, { c: '#d8782a', w: 2.5 }, { c: '#c9a03a', w: 1.5 }, { c: '#b04058', w: 0.7 }],
    p: c => zw([0.25, 0.12, 0.35, 0.35, 0.6, 0.3, 0.12, 0.8, 0.45], c.zn) * patch(c.x, c.z, 303, 0.05, 0.46, 0.7) * (0.6 + 0.8 * c.gv.dry) * (1 - c.g * 0.6) },
  { kind: 'cattail', target: 130, scale: [0.9, 1.4], maxSlope: 0.6, water: true, tints: WHITE, p: c => (c.zn === 5 ? 0.9 : 0.55) * (c.wd < 3 ? 1 : 0.2) },
  { kind: 'daisy', target: 210, scale: [0.85, 1.3], maxSlope: 0.55, tints: WHITE,
    p: c => zw([0.9, 1, 0.12, 0, 0.08, 0.2, 0.3, 0.25, 0.7], c.zn) * patch(c.x, c.z, 311, 0.06, 0.5, 0.68) * (1 - c.g * 0.85) * (0.4 + 0.6 * (1 - c.gv.dry)) },
  { kind: 'poppy', target: 120, scale: [0.6, 0.92], maxSlope: 0.55, tints: WHITE,
    p: c => zw([0.6, 0.7, 0.05, 0, 0.05, 0.05, 0.1, 0.5, 0.6], c.zn) * patch(c.x, c.z, 312, 0.055, 0.54, 0.72) * (1 - c.g * 0.85) * (0.5 + 0.6 * c.gv.dry) },
  { kind: 'bluebell', target: 160, scale: [0.85, 1.3], maxSlope: 0.55, tints: WHITE,
    p: c => zw([0.5, 0.8, 0.35, 0, 0.05, 0.7, 0.8, 0.1, 0.4], c.zn) * patch(c.x, c.z, 313, 0.06, 0.5, 0.68) * (0.3 + 0.7 * Math.min(1, c.g * 2.2)) * (1 - Math.max(0, c.g - 0.75)) },
  { kind: 'buttercup', target: 230, scale: [0.85, 1.3], maxSlope: 0.55, tints: WHITE,
    p: c => zw([0.8, 1, 0.2, 0.04, 0.2, 0.5, 0.2, 0.3, 0.6], c.zn) * patch(c.x, c.z, 314, 0.07, 0.46, 0.64) * (1 - c.g * 0.7) },
  { kind: 'fireweed', target: 95, scale: [0.9, 1.3], maxSlope: 0.7, tints: WHITE,
    p: c => zw([0.3, 0.4, 0.5, 0.03, 0.12, 0.2, 0.2, 0.6, 0.3], c.zn) * patch(c.x, c.z, 315, 0.05, 0.56, 0.74) * (1 - c.g * 0.6) },
  { kind: 'agaric', target: 95, scale: [0.8, 1.3], maxSlope: 0.6, tints: WHITE,
    p: c => zw([0.15, 0.55, 0.45, 0, 0, 0.5, 0.7, 0.1, 0.1], c.zn) * smooth(0.2, 0.65, c.g) * patch(c.x, c.z, 321, 0.08, 0.44, 0.62) },
  { kind: 'bolete', target: 85, scale: [0.8, 1.3], maxSlope: 0.6, tints: WHITE,
    p: c => zw([0.1, 0.2, 1, 0.02, 0.03, 0.1, 0.5, 0.2, 0.1], c.zn) * smooth(0.25, 0.75, c.g) * patch(c.x, c.z, 322, 0.08, 0.44, 0.62) },
  { kind: 'chanterelle', target: 85, scale: [0.8, 1.3], maxSlope: 0.6, tints: WHITE,
    p: c => zw([0.15, 0.3, 0.6, 0, 0, 0.3, 0.8, 0.1, 0.1], c.zn) * smooth(0.2, 0.7, c.g) * patch(c.x, c.z, 323, 0.08, 0.44, 0.62) },
];

const GEO: Record<FloraKind, () => THREE.BufferGeometry> = {
  spike: spikeGeo, fescue: fescueGeo, redtuft: redGeo, cattail: cattailGeo, daisy: daisyGeo, poppy: poppyGeo, bluebell: bluebellGeo,
  buttercup: buttercupGeo, fireweed: fireweedGeo, agaric: agaricGeo, bolete: boleteGeo, chanterelle: chanterelleGeo,
};
const SWAY: Record<FloraKind, number> = { spike: 0.03, fescue: 0.02, redtuft: 0.028, cattail: 0.02, daisy: 0.025, poppy: 0.025, bluebell: 0.025, buttercup: 0.02, fireweed: 0.02, agaric: 0, bolete: 0, chanterelle: 0 };
const THIN: FloraKind[] = ['spike', 'fescue', 'redtuft', 'cattail', 'daisy', 'poppy', 'bluebell', 'buttercup', 'fireweed'];

/** цветы (в обучении их на поляне мало) */
const FLOWERS: FloraKind[] = ['daisy', 'poppy', 'bluebell', 'buttercup', 'fireweed'];

interface Chunk { mesh: THREE.InstancedMesh; kind: FloraKind; cx: number; cz: number; n: number; base: Float32Array }

export class Flora {
  chunks: Chunk[] = [];
  private grow = {} as Record<FloraKind, { value: number }>;
  private q = 1; private on = true;
  private seasonKey = '';

  constructor(host: FloraHost) {
    const CK = 80, cols = Math.ceil(160 / CK), rows = Math.ceil(110 / CK), r = rng(5150), d = new THREE.Object3D();
    for (const rule of RULES) {
      const kind = rule.kind, grow = this.grow[kind] = { value: 1 };
      const items: { x: number; y: number; z: number; s: number; rot: number; c: C }[] = [];
      // обучающая карта: цветов на поляне заметно меньше, а красные (маки) растут редкими небольшими «островками» в разных частях поляны
      const tut = MAPCFG.tutorial, flowerKind = FLOWERS.includes(kind);
      const target = tut && flowerKind ? Math.round(rule.target * (kind === 'poppy' ? 0 : 0.28)) : tut && ['agaric', 'bolete', 'chanterelle'].includes(kind) ? 0 : rule.target; // в обучении грибы — только два отдельных (world.ts)
      if (tut && kind === 'poppy') this.poppyClusters(host, r, items);
      const tw = rule.tints.reduce((s, t) => s + t.w, 0), tints = rule.tints.map(t => ({ c: hexC(t.c), w: t.w }));
      for (let tries = 0; tries < 60000 && items.length < target; tries++) {
        const x = 1 + r() * 158, z = 1 + r() * 108, h = host.heightAt(x, z);
        if (rule.water ? (h < 0.06 || h > 0.7) : h < 0.42) continue;
        const wd = rule.water ? host.landMetric(x, z) : 99;
        if (rule.water && wd > 4.5) continue;
        const zn = host.zoneAt(x, z), dS = Math.hypot(x - 40, z - 62);
        if (dS < 8 && r() > 0.1) continue;
        const g = host.groveAt(x, z);
        const c: Ctx = { x, z, h, zn, g, r, gv: host.groundVar(x, z), wd, sl: 0 };
        if (!rule.water && (c.gv.bald > 0.45 || c.gv.shore > 0.42)) continue;
        if (c.gv.tramp > 0.3 && r() < c.gv.tramp * 0.75) continue;
        const sl = Math.hypot(host.heightAt(x + 0.7, z) - host.heightAt(x - 0.7, z), host.heightAt(x, z + 0.7) - host.heightAt(x, z - 0.7)) / 1.4;
        if (sl > rule.maxSlope) continue;
        if (r() > rule.p(c)) continue;
        let t = r() * tw, tc = tints[0].c; for (const e of tints) { if (t < e.w) { tc = e.c; break; } t -= e.w; }
        const j = 0.9 + r() * 0.2, s = lerp(rule.scale[0], rule.scale[1], r());
        items.push({ x, y: h - 0.02, z, s, rot: r() * 6.283, c: mul(tc, j) });
      }
      const geo = GEO[kind](), mat = floraMat(grow, SWAY[kind], THIN.includes(kind));
      const lists: typeof items[] = Array.from({ length: cols * rows }, () => []);
      for (const it of items) lists[Math.min(rows - 1, Math.floor(it.z / CK)) * cols + Math.min(cols - 1, Math.floor(it.x / CK))].push(it);
      lists.forEach((l, ci) => {
        if (!l.length) return;
        const m = new THREE.InstancedMesh(geo, mat, l.length), base = new Float32Array(l.length * 3);
        m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(l.length * 3), 3);
        l.forEach((it, i) => {
          d.position.set(it.x, it.y, it.z); d.rotation.set((r() - 0.5) * 0.12, it.rot, (r() - 0.5) * 0.12);
          d.scale.set(it.s * (0.85 + r() * 0.3), it.s * (0.8 + r() * 0.45), it.s * (0.85 + r() * 0.3)); d.updateMatrix();
          m.setMatrixAt(i, d.matrix); base.set(it.c, i * 3);
        });
        m.castShadow = false; m.receiveShadow = true; m.matrixAutoUpdate = false; m.instanceMatrix.needsUpdate = true;
        const cx = ((ci % cols) + 0.5) * CK, cz = (Math.floor(ci / cols) + 0.5) * CK;
        m.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, 2, cz), CK * 0.75 + 3);
        host.props.add(m); this.chunks.push({ mesh: m, kind, cx, cz, n: l.length, base });
      });
    }
    this.updateSeason(1, 0);
  }

  /** Обучающая карта: маки — 6 небольших скоплений в разных частях поляны (район 1), в каждом 3–5 пучков в кругу ≈ 2 ед. */
  private poppyClusters(host: FloraHost, r: () => number, items: { x: number; y: number; z: number; s: number; rot: number; c: C }[]) {
    const ok = (x: number, z: number) => host.heightAt(x, z) > 0.45 && host.zoneAt(x, z) === 1 && host.groundVar(x, z).bald < 0.4 && host.groundVar(x, z).shore < 0.4;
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
        const s = lerp(0.7, 1.0, r());
        items.push({ x, y: host.heightAt(x, z) - 0.02, z, s, rot: r() * 6.283, c: [0.92 + r() * 0.16, 0.92 + r() * 0.16, 0.92 + r() * 0.16] });
      }
    }
  }

  /** a — номер сезона 0…3, f — доля перехода к следующему (0…1) */
  updateSeason(a: number, f: number) {
    const b = (a + 1) % 4, key = `${a}|${f.toFixed(2)}`;
    if (key === this.seasonKey) return;
    this.seasonKey = key;
    for (const k of Object.keys(SEASON) as FloraKind[]) { const S = SEASON[k]; this.grow[k].value = lerp(S.grow[a], S.grow[b], f); }
    for (const ch of this.chunks) {
      const S = SEASON[ch.kind], A = S.tint[a], B = S.tint[b], ic = ch.mesh.instanceColor!, tr = lerp(A[0], B[0], f), tg = lerp(A[1], B[1], f), tb = lerp(A[2], B[2], f);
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
  }
}
