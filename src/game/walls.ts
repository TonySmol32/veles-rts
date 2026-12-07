import * as THREE from 'three';
import { CS, GW, GH, type World } from './world';

/* =====================================================================
   Частокол и ворота строятся только на ГРАНИЦАХ РАЙОНОВ.

   Границы районов (world.borderChains) — гладкие кривые. Каждая цепочка делится на «звенья» длиной ≈ 2 ед.
   (SLOT_LEN): звено k занимает дугу [k·L, (k+1)·L] цепочки. Частокол — одно звено, ворота — два соседних.
   Звено ставится по хорде своей дуги, поэтому:
     • соседние звенья всегда стыкуются концами и поворачиваются вместе с границей;
     • одно и то же место границы всегда делится одинаково — построенное раньше и построенное позже сходятся без щелей.
   Игрок ставит звено, а следующим кликом на той же границе (до RUN_MAX звеньев от последнего) достраивает ограду между ними.
   ===================================================================== */
export const SLOT_LEN = 2;
/** на сколько звеньев от последнего можно отодвинуть следующий клик (все они строятся разом, если хватает ресурсов) */
export const RUN_MAX = 5;
/** на каком расстоянии от линии границы (ед.) курсор ещё «прилипает» к ней */
export const SNAP_R = 6;

export interface WallChain {
  idx: number; a: number; b: number; closed: boolean;
  pts: [number, number][]; cum: number[]; len: number;
  /** число звеньев на цепочке и длина одного звена по дуге */
  n: number; segL: number;
  box: [number, number, number, number];
}
export interface SlotGeo {
  x0: number; z0: number; x1: number; z1: number; x: number; z: number; len: number;
  /** поворот модели вокруг Y: её ось X идёт вдоль границы, «лицо» (+Z) смотрит на свою сторону */
  yaw: number; nx: number; nz: number;
  /** клетки сетки под хордой (для проходимости) */
  cells: number[];
  /** район, которому принадлежит стена (ваш, если один из соседних ваш) */
  zone: number;
}
export const slotKey = (chain: number, k: number) => `${chain}:${k}`;

/** Клетки, через которые проходит отрезок. Шаг — по одной оси за раз, поэтому цепочка клеток 4-связна и «сквозь угол» не пройти. */
export function lineCells(x0: number, z0: number, x1: number, z1: number, out: number[] = []): number[] {
  let cx = Math.floor(x0 / CS), cz = Math.floor(z0 / CS);
  const ex = Math.floor(x1 / CS), ez = Math.floor(z1 / CS);
  const dx = x1 - x0, dz = z1 - z0;
  const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
  const tdx = dx !== 0 ? CS / Math.abs(dx) : Infinity, tdz = dz !== 0 ? CS / Math.abs(dz) : Infinity;
  let tx = dx > 0 ? ((cx + 1) * CS - x0) / dx : dx < 0 ? (x0 - cx * CS) / -dx : Infinity;
  let tz = dz > 0 ? ((cz + 1) * CS - z0) / dz : dz < 0 ? (z0 - cz * CS) / -dz : Infinity;
  const push = () => { if (cx >= 0 && cz >= 0 && cx < GW && cz < GH) { const i = cz * GW + cx; if (!out.includes(i)) out.push(i); } };
  push();
  for (let guard = 0; (cx !== ex || cz !== ez) && guard < 64; guard++) {
    if (tx < tz) { cx += sx; tx += tdx; } else { cz += sz; tz += tdz; }
    push();
  }
  return out;
}

export class WallGrid {
  chains: WallChain[] = [];
  constructor(private world: World) {
    world.borderChains.forEach((ch, idx) => {
      const pts = ch.pts, cum = [0];
      let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
      for (let i = 0; i < pts.length; i++) {
        if (i) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
        x0 = Math.min(x0, pts[i][0]); x1 = Math.max(x1, pts[i][0]); z0 = Math.min(z0, pts[i][1]); z1 = Math.max(z1, pts[i][1]);
      }
      const len = cum[cum.length - 1] || 0;
      const n = len < 1.5 ? 0 : Math.max(ch.closed ? 3 : 1, Math.round(len / SLOT_LEN));
      this.chains.push({ idx, a: ch.a, b: ch.b, closed: ch.closed, pts, cum, len, n, segL: n ? len / n : SLOT_LEN, box: [x0, z0, x1, z1] });
    });
  }

  /** точка на цепочке по длине дуги s (у замкнутой — по кругу) */
  pointAt(c: WallChain, s: number): [number, number] {
    const t = c.closed ? ((s % c.len) + c.len) % c.len : Math.min(c.len, Math.max(0, s));
    let lo = 0, hi = c.cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c.cum[m] <= t) lo = m; else hi = m; }
    const seg = c.cum[hi] - c.cum[lo] || 1, f = (t - c.cum[lo]) / seg;
    return [c.pts[lo][0] + (c.pts[hi][0] - c.pts[lo][0]) * f, c.pts[lo][1] + (c.pts[hi][1] - c.pts[lo][1]) * f];
  }

  /** ближайшая к (x, z) точка допустимых цепочек: цепочка, длина дуги s и расстояние d */
  nearest(x: number, z: number, ok: (c: WallChain) => boolean, maxD = SNAP_R): { c: WallChain; s: number; d: number } | null {
    let best: { c: WallChain; s: number; d: number } | null = null, bd = maxD;
    for (const c of this.chains) {
      if (!c.n || !ok(c)) continue;
      const b = c.box;
      if (x < b[0] - bd || x > b[2] + bd || z < b[1] - bd || z > b[3] + bd) continue;
      for (let i = 1; i < c.pts.length; i++) {
        const ax = c.pts[i - 1][0], az = c.pts[i - 1][1], vx = c.pts[i][0] - ax, vz = c.pts[i][1] - az, l2 = vx * vx + vz * vz;
        if (l2 < 1e-9) continue;
        const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / l2));
        const d = Math.hypot(x - (ax + vx * t), z - (az + vz * t));
        if (d < bd) { bd = d; best = { c, s: c.cum[i - 1] + Math.sqrt(l2) * t, d }; }
      }
    }
    return best;
  }

  /** номер звена, на которое приходится дуга s */
  slotOf(c: WallChain, s: number) { return this.wrap(c, Math.floor(s / c.segL), true); }
  /** номер звена с учётом замкнутости цепочки (у открытой — ограничение 0…n-1, если clamp) */
  wrap(c: WallChain, k: number, clamp = false) {
    if (c.closed) return ((k % c.n) + c.n) % c.n;
    return clamp ? Math.min(c.n - 1, Math.max(0, k)) : k;
  }
  /** сколько звеньев от k0 до k1 (со знаком; у замкнутой цепочки — кратчайшим путём по кругу) */
  delta(c: WallChain, k0: number, k1: number) {
    if (!c.closed) return k1 - k0;
    let d = (((k1 - k0) % c.n) + c.n) % c.n;
    if (d > c.n / 2) d -= c.n;
    return d;
  }
  /** номера звеньев (с учётом замкнутости), занятые объектом из span звеньев, начиная с k */
  slotsOf(c: WallChain, k: number, span: number) { const r: number[] = []; for (let i = 0; i < span; i++) r.push(this.wrap(c, k + i)); return r; }

  /** геометрия объекта из span звеньев (1 — частокол, 2 — ворота), начиная со звена k */
  geo(c: WallChain, k: number, span: number, owned: (zone: number) => boolean): SlotGeo {
    const pts: [number, number][] = [];
    for (let i = 0; i <= span; i++) pts.push(this.pointAt(c, (k + i) * c.segL));
    let [x0, z0] = pts[0], [x1, z1] = pts[span];
    const cells: number[] = [];
    for (let i = 0; i < span; i++) lineCells(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], cells);
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
    let len = Math.hypot(x1 - x0, z1 - z0) || 1e-6;
    let nx = -(z1 - z0) / len, nz = (x1 - x0) / len; // левая нормаль к направлению x0→x1
    const zf = this.world.zoneAt(mx + nx * 1.6, mz + nz * 1.6), zb = this.world.zoneAt(mx - nx * 1.6, mz - nz * 1.6);
    let front = zf;
    // «лицо» (внутренняя сторона, крепёжные брусья, створки) — в сторону вашего района
    if (!owned(zf) && owned(zb)) { [x0, x1] = [x1, x0]; [z0, z1] = [z1, z0]; nx = -nx; nz = -nz; front = zb; }
    len = Math.hypot(x1 - x0, z1 - z0) || 1e-6;
    const zone = owned(front) ? front : owned(c.a) ? c.a : c.b;
    return { x0, z0, x1, z1, x: mx, z: mz, len, yaw: Math.atan2(-(z1 - z0), x1 - x0), nx, nz, cells, zone };
  }
}

/** Подсветка границ, на которых можно строить ограду: золотая лента поверх земли. Видна только пока выбран частокол / ворота. */
export class WallOverlay {
  group = new THREE.Group();
  private meshes: (THREE.Mesh | null)[] = [];
  private mat = new THREE.MeshBasicMaterial({ color: 0xffd45a, transparent: true, opacity: 0.42, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  constructor(private grid: WallGrid, private world: World) { this.group.visible = false; this.group.renderOrder = 3; }
  /** перестроить ленты по текущему рельефу (земля под зданиями выравнивается) */
  rebuild() {
    for (const m of this.meshes) if (m) { this.group.remove(m); m.geometry.dispose(); }
    this.meshes = this.grid.chains.map(c => {
      if (!c.n) return null;
      const steps = Math.max(2, Math.ceil(c.len / 0.8)), P: [number, number][] = [];
      for (let i = 0; i <= steps; i++) P.push(this.grid.pointAt(c, (c.len * i) / steps));
      const pos: number[] = [], idx: number[] = [];
      for (let i = 0; i < P.length; i++) {
        const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
        let tx = b[0] - a[0], tz = b[1] - a[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
        for (const s of [-1, 1]) { const x = P[i][0] - tz * 0.3 * s, z = P[i][1] + tx * 0.3 * s; pos.push(x, this.world.heightAt(x, z) + 0.16, z); }
        if (i) { const k = i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
      const m = new THREE.Mesh(g, this.mat); m.frustumCulled = false; m.renderOrder = 3; m.visible = false;
      this.group.add(m); return m;
    });
  }
  update(show: boolean, ok: (c: WallChain) => boolean) {
    this.group.visible = show;
    if (!show) return;
    this.grid.chains.forEach((c, i) => { const m = this.meshes[i]; if (m) m.visible = ok(c); });
  }
}
