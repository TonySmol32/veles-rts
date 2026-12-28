import * as THREE from 'three';
import { MAPCFG, SB_ROCKS } from './defs';
import { smooth } from './util';

/* =====================================================================
   МАСКИ ПОСАДКИ

   Единое место, где решается «можно ли тут расти траве, цветам, грибам».
   Всё, что генерирует растительность (flora.ts, пучки травы и папоротники в world.ts), спрашивает fit(x, z).

   Запрещено (fit = 0) или почти запрещено:
   • вода и пляжный склон, полоса песка / гальки у берега (там изредка — одинокая жёсткая травинка, см. sparse);
   • утоптанная земля: вытоптанные места, звериные тропы, двор у построек, тропы между домами (карта утоптанности мира),
     стоянка у начала игры;
   • проплешины голой земли и каменистый горный грунт;
   • ресурсные россыпи (камень, железо), валуны, кусты, стволы деревьев, особые места (логова, лагерь, капище, роща, пруды);
   • здания — через карту утоптанности: двор вокруг здания всегда вытоптан, а World.clearVegetation выметает уже посаженное.

   green(x, z) — насколько это сочный зелёный травяной покров (на пожухлой, жёлтой траве сизые пучки не растут).
   ===================================================================== */
export interface MaskHost {
  heightAt(x: number, z: number): number;
  groundVar(x: number, z: number, out?: any): { yel: number; bright: number; dry: number; bald: number; tramp: number; shore: number; gravel: number };
  mountW(x: number, z: number): number;
  trampAt(x: number, z: number): number;
  trees: { x: number; z: number; s: number; amt: number; scn?: boolean }[];
  nodes: { x: number; z: number; r: number }[];
  rocks: { x: number; z: number; r: number }[];
  deco: THREE.Object3D[];
}

const T = 2, STATIC = 1, TRUNK = 2;

export class PlantMask {
  private grid: Uint8Array; private w: number; private h: number;
  private gv = { yel: 0, bright: 0, dry: 0, bald: 0, tramp: 0, shore: 0, gravel: 0 };

  constructor(private host: MaskHost, W: number, H: number) {
    this.w = W * T; this.h = H * T; this.grid = new Uint8Array(this.w * this.h);
    // ресурсные россыпи: сама куча камней (≈ r·1.2) и осыпь вокруг
    for (const n of host.nodes) this.disc(n.x, n.z, n.r * 1.2 + 1.5, STATIC);
    // валуны-россыпи
    for (const r of host.rocks) this.disc(r.x, r.z, Math.max(0.7, r.r * 0.55), STATIC);
    // кусты и тростник
    for (const d of host.deco) this.disc(d.position.x, d.position.z, 0.75, STATIC);
    // стволы деревьев
    for (const t of host.trees) if (!t.scn && t.amt > 0) this.disc(t.x, t.z, 0.42 * Math.sqrt(t.s) + 0.12, TRUNK);
    if (MAPCFG.sandbox === 'rocks') { // Тёмные Скалы: гора и волчьи пещеры
      this.disc(SB_ROCKS.mountain.x, SB_ROCKS.mountain.z, 13, STATIC);
      for (const c of [...SB_ROCKS.caves, SB_ROCKS.wolfwood]) this.disc(c.x, c.z, 4.5, STATIC);
    }
    if (!MAPCFG.tutorial) {
      this.disc(92, 86, 5, STATIC); // логово волков
      this.disc(94, 16, 5, STATIC); // пещера медведя
      this.disc(114, 56, 3.8, STATIC); // священный дуб
      for (let i = 0; i < 11; i++) { const a = i * 6.28 / 11; this.disc(114 + Math.cos(a) * 6.5, 56 + Math.sin(a) * 6.5, 0.9, STATIC); }
      this.disc(116, 20, 7.5, STATIC); // лагерь разбойников
      this.disc(146, 62, 4, STATIC); // алтарь капища
      for (let i = 0; i < 9; i++) { const a = i * 6.28 / 9; this.disc(146 + Math.cos(a) * 7, 62 + Math.sin(a) * 7, 1.0, STATIC); }
      for (const [x, z, r] of [[114, 99, 4.5], [129, 86, 3.6], [28, 32, 4.6]]) this.disc(x, z, r + 2.2, STATIC); // пруды и их топкие берега
    }
  }

  private disc(x: number, z: number, r: number, bit: number) {
    const i0 = Math.max(0, Math.floor((x - r) * T)), i1 = Math.min(this.w - 1, Math.ceil((x + r) * T));
    const j0 = Math.max(0, Math.floor((z - r) * T)), j1 = Math.min(this.h - 1, Math.ceil((z + r) * T));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = (i + 0.5) / T - x, dz = (j + 0.5) / T - z;
      if (dx * dx + dz * dz <= r * r) this.grid[j * this.w + i] |= bit;
    }
  }
  /** Занять круг (например, новая постройка или ресурс, появившиеся после генерации) */
  block(x: number, z: number, r: number) { this.disc(x, z, r, STATIC); }

  /** 0 — расти нельзя, 1 — свободно. sparse — доля, оставляемая «жёстким» видам на песке и гальке (почти ничего не растёт). ignoreTrunks — грибы растут вплотную к стволам. */
  fit(x: number, z: number, sparse = 0, ignoreTrunks = false, hardy = false): number {
    const h = this.host.heightAt(x, z);
    if (h < 0.46) return 0; // вода и мокрый пляж
    const i = Math.floor(x * T), j = Math.floor(z * T);
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return 0;
    const m = this.grid[j * this.w + i];
    if (m & STATIC) return 0;
    if ((m & TRUNK) && !ignoreTrunks) return 0;
    const tp = this.host.trampAt(x, z) / 255;
    if (tp > 0.3) return 0; // двор, тропа между домами, стоянка
    const gv = this.host.groundVar(x, z, this.gv);
    let f = smooth(0.46, 0.66, h); // пляжный склон — плавно
    // песок и галька: почти ничего не растёт
    const sand = 1 - smooth(0.1, 0.4, gv.shore);
    f *= sparse > 0 ? Math.max(sand, sparse * smooth(0.55, 0.3, gv.shore)) : sand;
    f *= 1 - smooth(0.18, 0.5, gv.tramp); // звериные тропы и вытоптанные места
    f *= hardy ? 1 - smooth(0.5, 0.8, gv.bald) : 1 - smooth(0.25, 0.5, gv.bald); // проплешины голой земли
    f *= 1 - smooth(0.04, 0.3, tp);
    f *= hardy ? 1 - 0.75 * smooth(0.45, 0.95, this.host.mountW(x, z)) : 1 - smooth(0.25, 0.75, this.host.mountW(x, z)); // горный каменистый грунт (жёсткие травы там ещё держатся)
    // стоянка (начало игры): земля утоптана
    if (!MAPCFG.tutorial) { const ds = Math.hypot(x - 40, z - 62); f *= 1 - smooth(9, 4.5, ds); }
    return f;
  }

  /** Свободно ли место физически: не постройка, не ресурс, не ствол, не утоптано (высота и берег не проверяются) */
  free(x: number, z: number): boolean {
    const i = Math.floor(x * T), j = Math.floor(z * T);
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return false;
    return this.grid[j * this.w + i] === 0 && this.host.trampAt(x, z) < 70;
  }

  /** Насколько тут «зелёная трава» (0…1): жёлтые и пожухлые луга, голая и каменистая земля — не зелёные. */
  green(x: number, z: number): number {
    const gv = this.host.groundVar(x, z, this.gv);
    return Math.max(0, (1 - 0.8 * smooth(0.3, 0.75, gv.dry)) * (1 - 0.4 * smooth(0.35, 0.95, gv.yel)) * (1 - 0.6 * smooth(0.1, 0.4, gv.shore)));
  }
}
