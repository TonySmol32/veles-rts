import * as THREE from 'three';
import { simplifyGeometry, SHADOW_LAYER } from './lod';
import { opt } from './perf';
import type { Occlusion } from './occlusion';
import { CS } from './world';

/* =====================================================================
   LOD ЗДАНИЙ (GLB-дома: 10–47 тыс. треугольников каждый)

   • LOD0 (ближе BLD_LOD1) — исходная модель, как была.
   • LOD1 (BLD_LOD1…BLD_LOD2, ≈ 26% треугольников) и LOD2 (дальше, ≈ 6%) — те же вершинные атрибуты и ТЕ ЖЕ текстуры/материал: упрощение идёт с учётом
     нормалей и UV (meshoptimizer, см. lod.ts), поэтому на расстоянии пропадает только мелкая резьба/ставни/доски, а цвет, окна и силуэт остаются.
     Геометрии строятся один раз на файл модели (prepareBuildingLods при загрузке GLB) и общие для всех домов.
   • Инстансинг: дом на LOD1/LOD2 не рисуется своим мешем — его матрица уходит в InstancedMesh «тип дома × деталь × LOD» (один draw call на все одинаковые дома).
     Исходные меши прячутся слоем SHADOW_LAYER (основная камера и отражение воды их не видят), а теневые двойники (дети мешей) продолжают бросать тень как раньше.
   • Закрытое горой / крупным зданием (occlusion.ts) — меши тоже прячутся, и инстанс не добавляется.
   • Тени по дистанции: двойник дома отправляется в карту теней, только если дом в зоне карты (ShadowBox) — вне её тень всё равно не видна.
   ===================================================================== */
export const BLD_LOD1 = 58, BLD_LOD2 = 112;
const SHADOW_MASK = 1 << SHADOW_LAYER;

interface Lods { g1: THREE.BufferGeometry | null; g2: THREE.BufferGeometry | null }
const store = new WeakMap<THREE.BufferGeometry, Lods>();
const triCount = (g: THREE.BufferGeometry) => (g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count) / 3;
export const lodsOf = (g: THREE.BufferGeometry) => store.get(g);

/** Построить LOD1/LOD2 для всех мешей загруженной модели (один раз на файл). Вызывать после initSimplifier(). */
export function prepareBuildingLods(root: THREE.Object3D, name = '') {
  let t0 = 0, t1 = 0, t2 = 0;
  root.traverse(o => {
    const m = o as THREE.Mesh; if (!m.isMesh || !m.geometry || store.has(m.geometry)) return;
    const mat = m.material as THREE.Material & { alphaTest?: number; alphaMap?: unknown };
    if (Array.isArray(m.material) || mat.name === 'WindowGlass' || mat.transparent || (mat.alphaTest && mat.alphaTest > 0) || mat.alphaMap || !m.geometry.getIndex()) return;
    const t = triCount(m.geometry); if (t < 2500) return;
    const g1 = simplifyGeometry(m.geometry, Math.max(900, t * 0.26), false, 0.03);
    const g2 = simplifyGeometry(g1 ?? m.geometry, Math.max(350, t * 0.06), false, 0.12);
    if (g1) g1.computeBoundingSphere(); if (g2) g2.computeBoundingSphere();
    store.set(m.geometry, { g1, g2 });
    t0 += t; t1 += g1 ? triCount(g1) : t; t2 += g2 ? triCount(g2) : t;
  });
  if (t0) console.info(`[bldLod] ${name}: ${t0} → LOD1 ${t1} → LOD2 ${t2} тр.`);
}

/** Зона карты теней: что вне её, в тень не попадёт (ортографическая камера солнца, см. game.ts → updateLighting) */
export class ShadowBox {
  private X = new THREE.Vector3(); private Y = new THREE.Vector3(); private Z = new THREE.Vector3(); private T = new THREE.Vector3();
  half = 55; valid = false;
  set(sunPos: THREE.Vector3, target: THREE.Vector3, half: number) {
    this.Z.subVectors(sunPos, target); if (this.Z.lengthSq() < 1e-6) { this.valid = false; return; } this.Z.normalize();
    this.X.set(this.Z.z, 0, -this.Z.x); if (this.X.lengthSq() < 1e-8) this.X.set(1, 0, 0); this.X.normalize(); // up × Z при up = (0, 1, 0)
    this.Y.crossVectors(this.Z, this.X); this.T.copy(target); this.half = half; this.valid = true;
  }
  /** точка (x, y, z) с запасом r — в зоне карты теней? (запас на сдвиг сетки текселей и длину тени) */
  inside(x: number, y: number, z: number, r: number) {
    if (!this.valid) return true;
    const dx = x - this.T.x, dy = y - this.T.y, dz = z - this.T.z;
    const lim = this.half + r + 6;
    return Math.abs(dx * this.X.x + dy * this.X.y + dz * this.X.z) <= lim && Math.abs(dx * this.Y.x + dy * this.Y.y + dz * this.Y.z) <= lim;
  }
}

export interface BlPart { mesh: THREE.Mesh; g1: THREE.BufferGeometry | null; g2: THREE.BufferGeometry | null }
export interface Bl { id: string; parts: BlPart[]; twins: THREE.Mesh[]; mw: Float32Array | null }

/** Собрать описание LOD для только что склонированной модели здания (до добавления теневых двойников) */
export function collectBl(root: THREE.Object3D, id: string): Bl | null {
  const parts: BlPart[] = [];
  root.traverse(o => {
    const m = o as THREE.Mesh; if (!m.isMesh || m.userData.glass || m.userData.shadowTwin) return;
    const l = store.get(m.geometry); if (l && (l.g1 || l.g2)) parts.push({ mesh: m, g1: l.g1, g2: l.g2 });
  });
  return parts.length ? { id, parts, twins: [], mw: null } : null;
}

/** что нужно знать о здании менеджеру (см. entities.ts → Building) */
export interface LodBuilding {
  x: number; z: number; w: number; h: number; top: number; done: boolean; dead: boolean; seg?: unknown;
  group: THREE.Group; model: THREE.Group; lod: number; lodApplied: number; occN: number;
}

interface Inst { mesh: THREE.InstancedMesh; cap: number; n: number; geo: THREE.BufferGeometry; mat: THREE.Material }
const _s = new THREE.Sphere(), _m = new THREE.Matrix4();

export class BuildingLods {
  private groups = new Map<string, Inst>();
  /** для панели производительности: сколько домов на каждом уровне / спрятано / закрыто */
  count = [0, 0, 0, 0];
  constructor(private scene: THREE.Scene) {}

  private inst(key: string, geo: THREE.BufferGeometry, src: THREE.Mesh, need: number): Inst {
    let g = this.groups.get(key);
    if (!g || g.cap < need) {
      const old = g, cap = Math.max(16, g ? g.cap * 2 : 16, need);
      const mesh = new THREE.InstancedMesh(geo, src.material as THREE.Material, cap);
      if (old) { (mesh.instanceMatrix.array as Float32Array).set((old.mesh.instanceMatrix.array as Float32Array).subarray(0, old.n * 16)); this.scene.remove(old.mesh); old.mesh.dispose(); } // уже записанные в этом кадре матрицы переносим
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.receiveShadow = true; mesh.castShadow = false; mesh.frustumCulled = false; mesh.renderOrder = src.renderOrder; mesh.count = 0; mesh.matrixAutoUpdate = false; mesh.visible = false;
      mesh.userData.bldLod = true;
      this.scene.add(mesh);
      g = { mesh, cap, n: old ? old.n : 0, geo, mat: src.material as THREE.Material };
      this.groups.set(key, g);
    }
    return g;
  }

  private apply(b: LodBuilding, bl: Bl, state: number) {
    if (b.lodApplied === state) return;
    b.lodApplied = state;
    const mask = state === 0 ? 1 : SHADOW_MASK; // 1 — слой по умолчанию (рисуется), SHADOW_MASK — только в карту теней
    for (const p of bl.parts) p.mesh.layers.mask = mask;
  }

  /** Раз в кадр (после проверки кадра камерой): выбрать уровень каждому дому, спрятать закрытые, заполнить буферы инстансов. */
  update(blds: LodBuilding[], cam: THREE.PerspectiveCamera, fr: THREE.Frustum, occ: Occlusion | null, sbox: ShadowBox | null) {
    const on = opt.bldLod, cp = cam.position;
    for (const g of this.groups.values()) g.n = 0;
    const cnt = this.count; cnt[0] = cnt[1] = cnt[2] = cnt[3] = 0;
    for (const b of blds) {
      const bl = b.model.userData.bl as Bl | undefined; if (!bl) continue;
      // тени по дистанции: двойник дома рисуется в карту теней, только когда дом в зоне карты
      if (bl.twins.length) { const v = !opt.shadowDist || !sbox || sbox.inside(b.x, 0, b.z, Math.max(b.w, b.h) * CS * 0.5 + 2); for (const t of bl.twins) if (t.visible !== v) t.visible = v; }
      if (b.dead || !b.group.visible || !b.model.visible) continue;
      if (!b.done) { this.apply(b, bl, 0); b.lod = 0; b.occN = 0; continue; } // стройка: модель растёт по высоте — только LOD0
      const hw = b.w * CS * 0.5, hd = b.h * CS * 0.5, y = b.group.position.y + b.top * 0.5, rad = Math.max(hw, hd) + 2 + b.top * 0.5;
      _s.center.set(b.x, y, b.z); _s.radius = rad;
      if (!fr.intersectsSphere(_s)) continue; // вне кадра: уровень не трогаем, в инстансы не добавляем
      // закрыт ли горой / зданием: прячем после 3 подтверждений подряд, показываем сразу
      if (occ && occ.enabled && !b.seg) {
        if (occ.isHidden(b.x, y, b.z, hw + 0.5, b.top * 0.5 + 0.3, hd + 0.5)) b.occN++; else b.occN = 0;
        if (b.occN >= 3) { this.apply(b, bl, 3); cnt[3]++; continue; }
      } else b.occN = 0;
      if (!on) { this.apply(b, bl, 0); b.lod = 0; cnt[0]++; continue; }
      // уровень по расстоянию до ближнего края здания (с гистерезисом ±4 ед., чтобы не мигало на границе)
      const dx = b.x - cp.x, dy = y - cp.y, dz = b.z - cp.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz) - Math.max(hw, hd) * 0.9;
      let l = d < BLD_LOD1 ? 0 : d < BLD_LOD2 ? 1 : 2;
      if (l !== b.lod) {
        if (b.lod === 0 && d < BLD_LOD1 + 4) l = 0;
        else if (b.lod === 1 && d > BLD_LOD1 - 4 && d < BLD_LOD2 + 4) l = 1;
        else if (b.lod === 2 && d > BLD_LOD2 - 4) l = 2;
      }
      b.lod = l; cnt[l]++;
      if (l === 0) { this.apply(b, bl, 0); continue; }
      // матрицы деталей считаем один раз: достроенное здание неподвижно
      if (!bl.mw) { b.group.updateMatrixWorld(true); bl.mw = new Float32Array(bl.parts.length * 16); bl.parts.forEach((p, i) => p.mesh.matrixWorld.toArray(bl.mw!, i * 16)); }
      this.apply(b, bl, l);
      for (let i = 0; i < bl.parts.length; i++) {
        const p = bl.parts[i], geo = l === 1 ? (p.g1 ?? p.g2)! : (p.g2 ?? p.g1)!;
        const key = `${bl.id}|${i}|${l}`;
        const g = this.inst(key, geo, p.mesh, (this.groups.get(key)?.n ?? 0) + 1);
        _m.fromArray(bl.mw, i * 16); g.mesh.setMatrixAt(g.n++, _m);
      }
    }
    for (const g of this.groups.values()) { g.mesh.count = g.n; g.mesh.visible = g.n > 0; if (g.n) g.mesh.instanceMatrix.needsUpdate = true; }
  }

  dispose() { for (const g of this.groups.values()) { this.scene.remove(g.mesh); g.mesh.dispose(); } this.groups.clear(); }
}
