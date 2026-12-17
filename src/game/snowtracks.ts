import * as THREE from 'three';

/* =====================================================================
   СЛЕДЫ НА СНЕГУ

   Карта следов — маленькая одноканальная текстура (8 пикселей на единицу карты). Идущие по снегу юниты (люди и звери) оставляют
   в ней отпечатки ног: левая — правая поочерёдно, овал вытянут по ходу движения. Шейдер земли (world.ts) читает карту и там, где
   лежит снег, подмешивает к нему тёмный голубовато-серый цвет «примятого» снега. Следы медленно заметает (≈ 2 минуты),
   а когда снег тает, пропадают вместе с ним — шейдер умножает след на покрытие снегом.
   ===================================================================== */
const RES = 8;
const FADE = 130;      // секунд до «заметания» (постоянная времени экспоненты)
const MIN_SNOW = 0.28; // при меньшем покрове следы не оставляются

const blank = new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType);
blank.needsUpdate = true;
/** Общий uniform: подставляется в шейдер земли (shader.uniforms.uTrackTex = TRACK_U.uTrackTex) */
export const TRACK_U = { uTrackTex: { value: blank as THREE.Texture } };

interface Walker { x: number; z: number; acc: number; side: number; seen: number }
interface Mover { x: number; z: number; rot: number; state: string; dead: boolean; bodyH: number; group: THREE.Object3D }

export class SnowTracks {
  private w: number; private h: number;
  private data: Uint8Array; private val: Float32Array;
  private act: Uint8Array; private list: number[] = [];
  private tex: THREE.DataTexture;
  private dirty = false; private upT = 0; private clock = 0;
  private walkers = new Map<object, Walker>();

  constructor(W: number, H: number) {
    this.w = W * RES; this.h = H * RES;
    this.data = new Uint8Array(this.w * this.h);
    this.val = new Float32Array(this.w * this.h);
    this.act = new Uint8Array(this.w * this.h);
    const t = new THREE.DataTexture(this.data, this.w, this.h, THREE.RedFormat, THREE.UnsignedByteType);
    t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.generateMipmaps = false; t.unpackAlignment = 1; t.needsUpdate = true;
    this.tex = t; TRACK_U.uTrackTex.value = t;
  }

  /** отпечаток-овал: (x,z) — центр, (hx,hz) — единичное направление хода, a / b — полуоси вдоль и поперёк хода */
  private print(x: number, z: number, hx: number, hz: number, a: number, b: number, str: number) {
    const r = a + 0.05;
    const i0 = Math.max(0, Math.floor((x - r) * RES)), i1 = Math.min(this.w - 1, Math.ceil((x + r) * RES));
    const j0 = Math.max(0, Math.floor((z - r) * RES)), j1 = Math.min(this.h - 1, Math.ceil((z + r) * RES));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = (i + 0.5) / RES - x, dz = (j + 0.5) / RES - z;
      const u = (dx * hx + dz * hz) / a, v = (-dx * hz + dz * hx) / b;
      const e = u * u + v * v; if (e >= 1) continue;
      const s = Math.min(1, (1 - e) * 2.2) * str, k = j * this.w + i;
      if (s <= this.val[k]) continue;
      this.val[k] = s; this.data[k] = Math.round(s * 255);
      if (!this.act[k]) { this.act[k] = 1; this.list.push(k); }
      this.dirty = true;
    }
  }

  /** Каждый кадр: новые отпечатки идущих юнитов (только при снеге) и заметание старых. dt — реальное время, snow — покров 0…1 */
  update(dt: number, units: Mover[], snow: number, camX: number, camZ: number) {
    this.clock += dt;
    if (snow > MIN_SNOW) {
      for (const u of units) {
        if (u.dead || !u.group.visible) continue;
        if (Math.abs(u.x - camX) > 90 || Math.abs(u.z - camZ) > 90) continue;
        let w = this.walkers.get(u);
        if (!w) { w = { x: u.x, z: u.z, acc: 0, side: Math.random() < 0.5 ? 1 : -1, seen: this.clock }; this.walkers.set(u, w); continue; }
        w.seen = this.clock;
        const dx = u.x - w.x, dz = u.z - w.z, d = Math.hypot(dx, dz);
        if (d < 0.02) continue;
        w.x = u.x; w.z = u.z;
        if (d > 3 || u.state !== 'walk') { w.acc = 0; continue; } // телепорт или стоит на месте — следов нет
        w.acc += d;
        const big = Math.min(1.5, 0.8 + u.bodyH * 0.18), stride = 0.62 * big;
        if (w.acc < stride) continue;
        w.acc -= stride; w.side = -w.side;
        const hx = dx / d, hz = dz / d, off = 0.15 * big * w.side;
        this.print(u.x - hz * off - hx * 0.1, u.z + hx * off - hz * 0.1, hx, hz, 0.27 * big, 0.14 * big, 1);
      }
      if (this.walkers.size > 400) for (const [k, w] of this.walkers) if (this.clock - w.seen > 2) this.walkers.delete(k);
    }
    // заметание
    if (this.list.length) {
      const k = Math.exp(-dt / FADE), L = this.list; let n = 0;
      for (let q = 0; q < L.length; q++) {
        const c = L[q]; let v = this.val[c] * k;
        if (v < 0.03) { v = 0; this.act[c] = 0; this.data[c] = 0; } else { L[n++] = c; this.data[c] = Math.round(v * 255); }
        this.val[c] = v;
      }
      L.length = n; this.dirty = true;
    }
    // загрузка текстуры не чаще 8 раз в секунду
    this.upT -= dt;
    if (this.dirty && this.upT <= 0) { this.tex.needsUpdate = true; this.dirty = false; this.upT = 0.12; }
  }

  dispose() { this.tex.dispose(); this.walkers.clear(); TRACK_U.uTrackTex.value = blank; }
}
