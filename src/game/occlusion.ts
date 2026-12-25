import * as THREE from 'three';
import { opt } from './perf';

/* =====================================================================
   ПРОГРАММНОЕ ОТСЕЧЕНИЕ ЗАКРЫТОГО (occlusion culling)

   Что не нужно рисовать: дома и юнитов, которые целиком закрыты горой (рельефом) или большим зданием. На GPU такой объект всё равно проходил бы
   вершинный этап (до 18 тыс. тр. у дома, скиннинг у человека) и затенялся бы фрагментами, а потом перекрывался землёй — рельеф у игры рисуется последним.

   Как работает (всё на CPU, ~1 мс, без запросов к GPU и без задержки на кадр):
   1. Буфер глубины 160×90. В него растеризуются ОККЛЮДЕРЫ: грубая сетка рельефа (шаг 4 ед.) и «внутренние коробки» крупных зданий.
   2. Окклюдеры строятся КОНСЕРВАТИВНО — только занижая: высота вершины рельефа — минимум по окрестности ±3 ед. минус запас 0.35; клетки под водой
      окклюдерами не считаются; у здания берётся коробка меньше самого дома (стены без крыши). Поэтому «закрыто» никогда не означает «закрыто, возможно».
   3. Объект закрыт, только если ВСЕ пиксели его экранного прямоугольника (расширенного на 1 пиксель) перекрыты окклюдером, который ближе к камере,
      чем ближайшая точка объекта, с запасом по глубине. Одного непокрытого пикселя достаточно, чтобы объект остался на экране.
   4. Решение «спрятать» принимается после нескольких подряд подтверждений (см. вызывающий код), «показать» — сразу: мигания у кромки горы нет.
   ===================================================================== */
const BW = 160, BH = 90, CELL = 4, NEAR = 0.6;
const _v = new THREE.Vector4();

export interface OccBox { x: number; y: number; z: number; hx: number; hy: number; hz: number }
interface HeightSrc { heightAt(x: number, z: number): number; hv?: Float32Array }

export class Occlusion {
  /** 1 / w ближайшего окклюдера в пикселе (0 — пусто) */
  private inv = new Float32Array(BW * BH);
  private nx = 0; private nz = 0; private hz = new Float32Array(0);
  private builtAt = -1e9; private bKey = -1; private camKey = new Float64Array(16 + 2); private dirty = true;
  private boxes: OccBox[] = [];
  /** сколько объектов проверено / закрыто (для панели производительности) */
  tested = 0; hidden = 0; enabled = false;
  private cx = new Float32Array(0); private cy = new Float32Array(0); private cw = new Float32Array(0); private cok = new Uint8Array(0);
  private vp = new THREE.Matrix4();

  /** высоты вершин грубой сетки рельефа: минимум по окрестности — не выше настоящей поверхности */
  private buildHeights(world: HeightSrc, W: number, H: number) {
    this.nx = Math.floor(W / CELL) + 1; this.nz = Math.floor(H / CELL) + 1;
    const n = this.nx * this.nz; if (this.hz.length !== n) { this.hz = new Float32Array(n); this.cx = new Float32Array(n); this.cy = new Float32Array(n); this.cw = new Float32Array(n); this.cok = new Uint8Array(n); }
    for (let j = 0; j < this.nz; j++) for (let i = 0; i < this.nx; i++) {
      let mn = 1e9; const x0 = i * CELL, z0 = j * CELL;
      for (let dz = -3; dz <= 3; dz += 1.5) for (let dx = -3; dx <= 3; dx += 1.5) { const h = world.heightAt(x0 + dx, z0 + dz); if (h < mn) mn = h; }
      this.hz[j * this.nx + i] = mn < 0.45 ? -50 : mn - 0.35; // вода и берег — не окклюдер
    }
  }

  /** Пересобрать буфер глубины. Дёшево, если камера не двигалась и набор окклюдеров прежний. */
  update(camera: THREE.PerspectiveCamera, world: HeightSrc, W: number, H: number, boxes: OccBox[], now: number, bKey: number) {
    this.enabled = opt.occlusion; if (!this.enabled) { this.tested = this.hidden = 0; return; }
    if (this.hz.length === 0 || bKey !== this.bKey || now - this.builtAt > 4) { this.buildHeights(world, W, H); this.builtAt = now; this.bKey = bKey; this.dirty = true; }
    this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const e = this.vp.elements, k = this.camKey; let same = !this.dirty && boxes.length === this.boxes.length;
    for (let i = 0; i < 16; i++) { if (k[i] !== e[i]) same = false; k[i] = e[i]; }
    this.tested = this.hidden = 0;
    this.boxes = boxes;
    if (same) return;
    this.dirty = false;
    this.inv.fill(0);
    // вершины рельефа → экран
    const nx = this.nx, nz = this.nz;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const id = j * nx + i, h = this.hz[id];
      if (h < -10) { this.cok[id] = 0; continue; }
      this.project(i * CELL, h, j * CELL, id);
    }
    for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      if (this.cok[a] && this.cok[c] && this.cok[b]) this.tri(this.cx[a], this.cy[a], this.cw[a], this.cx[b], this.cy[b], this.cw[b], this.cx[c], this.cy[c], this.cw[c]);
      if (this.cok[b] && this.cok[c] && this.cok[d]) this.tri(this.cx[b], this.cy[b], this.cw[b], this.cx[d], this.cy[d], this.cw[d], this.cx[c], this.cy[c], this.cw[c]);
    }
    for (const bx of boxes) this.box(bx);
  }

  private project(x: number, y: number, z: number, id: number) {
    _v.set(x, y, z, 1).applyMatrix4(this.vp);
    if (_v.w < NEAR) { this.cok[id] = 0; return; }
    this.cx[id] = (_v.x / _v.w * 0.5 + 0.5) * BW; this.cy[id] = (0.5 - _v.y / _v.w * 0.5) * BH; this.cw[id] = _v.w; this.cok[id] = 1;
  }

  /** растеризация треугольника (экранные координаты в пикселях буфера, w — глубина вдоль взгляда); в буфере — максимум 1/w (ближайшее) */
  private tri(x0: number, y0: number, w0: number, x1: number, y1: number, w1: number, x2: number, y2: number, w2: number) {
    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxX = Math.min(BW - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxY = Math.min(BH - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (minX > maxX || minY > maxY) return;
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0); if (Math.abs(area) < 1e-6) return;
    const ia = 1 / area, i0 = 1 / w0, i1 = 1 / w1, i2 = 1 / w2, inv = this.inv;
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const l1 = ((px - x0) * (y2 - y0) - (x2 - x0) * (py - y0)) * ia, l2 = ((x1 - x0) * (py - y0) - (px - x0) * (y1 - y0)) * ia, l0 = 1 - l1 - l2;
        if (l0 < 0 || l1 < 0 || l2 < 0) continue;
        const v = l0 * i0 + l1 * i1 + l2 * i2, o = y * BW + x;
        if (v > inv[o]) inv[o] = v;
      }
    }
  }

  private box(b: OccBox) {
    const P: number[][] = []; let ok = true;
    for (let i = 0; i < 8; i++) {
      _v.set(b.x + (i & 1 ? b.hx : -b.hx), b.y + (i & 2 ? b.hy : -b.hy), b.z + (i & 4 ? b.hz : -b.hz), 1).applyMatrix4(this.vp);
      if (_v.w < NEAR) { ok = false; break; }
      P.push([(_v.x / _v.w * 0.5 + 0.5) * BW, (0.5 - _v.y / _v.w * 0.5) * BH, _v.w]);
    }
    if (!ok) return;
    const F = [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]];
    for (const f of F) { const a = P[f[0]], c = P[f[1]], d = P[f[2]], e = P[f[3]]; this.tri(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]); this.tri(a[0], a[1], a[2], d[0], d[1], d[2], e[0], e[1], e[2]); }
  }

  /** true — объект (AABB) точно закрыт окклюдерами. Любое сомнение — false. */
  isHidden(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number): boolean {
    if (!this.enabled) return false;
    this.tested++;
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, wMin = 1e9;
    for (let i = 0; i < 8; i++) {
      _v.set(cx + (i & 1 ? hx : -hx), cy + (i & 2 ? hy : -hy), cz + (i & 4 ? hz : -hz), 1).applyMatrix4(this.vp);
      if (_v.w < NEAR) return false;
      const sx = (_v.x / _v.w * 0.5 + 0.5) * BW, sy = (0.5 - _v.y / _v.w * 0.5) * BH;
      if (sx < minX) minX = sx; if (sx > maxX) maxX = sx; if (sy < minY) minY = sy; if (sy > maxY) maxY = sy; if (_v.w < wMin) wMin = _v.w;
    }
    // за краем буфера — не судим (там нет окклюдеров); расширяем на пиксель
    const x0 = Math.floor(minX) - 1, x1 = Math.ceil(maxX) + 1, y0 = Math.floor(minY) - 1, y1 = Math.ceil(maxY) + 1;
    if (x0 < 0 || y0 < 0 || x1 >= BW || y1 >= BH) return false;
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 900) return false;
    const need = 1 / Math.max(0.01, wMin - (1.0 + 0.02 * wMin)); // окклюдер должен быть ближе ближайшей точки объекта минимум на запас
    const inv = this.inv;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (inv[y * BW + x] < need) return false;
    this.hidden++;
    return true;
  }
}
