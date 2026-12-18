import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';

/* =====================================================================
   Упрощение сеток в браузере (meshoptimizer, WASM ≈ 50 КБ) — для LOD юнитов и теневых «двойников» зданий.
   Все атрибуты исходной геометрии (в т.ч. skinIndex / skinWeight) переносятся на оставшиеся вершины,
   поэтому упрощённое тело можно привязать к тому же скелету, что и полное.
   ===================================================================== */
let ready = false;
let readyP: Promise<void> | null = null;
export function initSimplifier(): Promise<void> {
  if (!readyP) readyP = MeshoptSimplifier.ready.then(() => { ready = true; }).catch(e => { console.warn('simplifier недоступен', e); });
  return readyP;
}

/** Уровни детализации юнитов (расстояние от камеры, ед.): до LOD1 (≈115 ед. — всё, что видно в центре кадра даже на самом дальнем зуме) — полная модель с аксессуарами, дальше — тело ~700 тр.
 *  без аксессуаров, ещё дальше — плоский спрайт. */
export const UNIT_LOD1 = 115, UNIT_LOD2 = 185;
export const UNIT_LOD1_TRIS = 700;
/** Слой «рисуется только в карту теней»: основная камера и камера отражения воды его не видят, а камера теней (sun.shadow.camera.layers.enable) — видит.
 *  На нём лежат упрощённые теневые двойники: юнитов вблизи (rig.ts) и зданий (ниже). */
export const SHADOW_LAYER = 1;

/**
 * Возвращает упрощённую копию геометрии (~targetTris треугольников) или null, если упростить не вышло.
 * Швы (UV-разрывы, границы) и веса скиннинга учитываются как атрибуты, чтобы сетка не «ломалась» на сгибах.
 */
export function simplifyGeometry(src: THREE.BufferGeometry, targetTris: number, lockBorder = false, maxError = 0.35): THREE.BufferGeometry | null {
  if (!ready) return null;
  try {
    const pos = src.getAttribute('position'), index = src.getIndex(), n = pos.count;
    if (!index || index.count / 3 <= targetTris) return null;
    const P = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { P[i * 3] = pos.getX(i); P[i * 3 + 1] = pos.getY(i); P[i * 3 + 2] = pos.getZ(i); }
    const I = new Uint32Array(index.count); for (let i = 0; i < I.length; i++) I[i] = index.getX(i);
    // атрибуты, по которым считается «цена» схлопывания ребра: нормаль, UV и веса костей
    const nor = src.getAttribute('normal'), uv = src.getAttribute('uv'), sw = src.getAttribute('skinWeight');
    const comps: { a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute; w: number }[] = [];
    if (nor) comps.push({ a: nor, w: 0.6 }); if (uv) comps.push({ a: uv, w: 0.4 }); if (sw) comps.push({ a: sw, w: 1.2 });
    const stride = comps.reduce((s, c) => s + c.a.itemSize, 0), A = new Float32Array(n * stride), W: number[] = [];
    let o = 0;
    for (const c of comps) {
      for (let k = 0; k < c.a.itemSize; k++) W.push(c.w);
      for (let i = 0; i < n; i++) { const b = i * stride + o; A[b] = c.a.getX(i); if (c.a.itemSize > 1) A[b + 1] = c.a.getY(i); if (c.a.itemSize > 2) A[b + 2] = c.a.getZ(i); if (c.a.itemSize > 3) A[b + 3] = c.a.getW(i); }
      o += c.a.itemSize;
    }
    const [out] = MeshoptSimplifier.simplifyWithAttributes(I, P, 3, A, stride, W, null, targetTris * 3, maxError, lockBorder ? ['LockBorder'] : []);
    if (!out.length) return null;
    // компактная перенумерация вершин: берём только те, что остались в индексах
    const remap = new Int32Array(n).fill(-1), keep: number[] = [];
    const idx = new Uint32Array(out.length);
    for (let i = 0; i < out.length; i++) { const v = out[i]; if (remap[v] < 0) { remap[v] = keep.length; keep.push(v); } idx[i] = remap[v]; }
    const g = new THREE.BufferGeometry();
    for (const name of Object.keys(src.attributes)) {
      const a = src.getAttribute(name), Ctor = (a.array as any).constructor as new (n: number) => ArrayLike<number> & { [i: number]: number };
      const na = new THREE.BufferAttribute(new Ctor(keep.length * a.itemSize) as any, a.itemSize, a.normalized);
      for (let i = 0; i < keep.length; i++) {
        const v = keep[i]; na.setX(i, a.getX(v)); if (a.itemSize > 1) na.setY(i, a.getY(v)); if (a.itemSize > 2) na.setZ(i, a.getZ(v)); if (a.itemSize > 3) na.setW(i, a.getW(v));
      }
      g.setAttribute(name, na);
    }
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    return g;
  } catch (e) { console.warn('simplify failed', e); return null; }
}


/* =====================================================================
   ТЕНЕВЫЕ «ДВОЙНИКИ» ЗДАНИЙ

   У GLB-зданий 10–47 тысяч треугольников, и раньше все они уходили в карту теней (а карта перерисовывается до 30 раз в секунду).
   Теперь меши здания сами тени не бросают, а бросает их упрощённая копия (≈ 2 тыс. треугольников на здание), лежащая на слое «только для тени»
   (см. rig.ts → SHADOW_LAYER): основная камера и камера отражения воды её не видят. Геометрия общая для всех экземпляров здания и строится один раз.
   ===================================================================== */
/** сколько треугольников оставляем зданию в карте теней: ≈ 10% (но не меньше 8% и не больше 20%) от исходных.
 *  Замер на GLB-зданиях (grad 18.7k, izba 18.3k, ferma 47k): 2.9–4.4k тр., теневая проекция совпадает с оригиналом на 96–99% (края размывает PCF). */
export const BUILDING_SHADOW_RATIO = [0.08, 0.1, 0.2] as const;
const proxies = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry | null>();
const triCount = (g: THREE.BufferGeometry) => (g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count) / 3;

/** Меши, чьи тени можно считать по упрощённой копии: не стёкла, не с прозрачностью/альфа-отсечением (у них тень зависит от текстуры) */
function proxyable(m: THREE.Mesh): boolean {
  const mat = m.material as THREE.Material & { alphaTest?: number; alphaMap?: unknown };
  if (Array.isArray(m.material) || m.userData.glass || mat.name === 'WindowGlass') return false;
  return !mat.transparent && !(mat.alphaTest && mat.alphaTest > 0) && !mat.alphaMap;
}

/** Только позиции: «грубое» упрощение кластеризацией вершин. Здания собраны из множества отдельных деталей (доски, брёвна), обычное упрощение
 *  на них останавливается на ~50%, а для тени точная топология не нужна — важен силуэт. */
function sloppyShadowGeo(src: THREE.BufferGeometry, targetTris: number): THREE.BufferGeometry | null {
  const pos = src.getAttribute('position'), index = src.getIndex(); if (!index) return null;
  const n = pos.count, P = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { P[i * 3] = pos.getX(i); P[i * 3 + 1] = pos.getY(i); P[i * 3 + 2] = pos.getZ(i); }
  const I = new Uint32Array(index.count); for (let i = 0; i < I.length; i++) I[i] = index.getX(i);
  const [out] = MeshoptSimplifier.simplifySloppy(I, P, 3, null, Math.max(3, Math.round(targetTris) * 3), 0.05);
  if (!out.length) return null;
  const remap = new Int32Array(n).fill(-1), keep: number[] = [], idx = new Uint32Array(out.length);
  for (let i = 0; i < out.length; i++) { const v = out[i]; if (remap[v] < 0) { remap[v] = keep.length; keep.push(v); } idx[i] = remap[v]; }
  const pa = new Float32Array(keep.length * 3);
  for (let i = 0; i < keep.length; i++) { pa[i * 3] = P[keep[i] * 3]; pa[i * 3 + 1] = P[keep[i] * 3 + 1]; pa[i * 3 + 2] = P[keep[i] * 3 + 2]; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pa, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeBoundingSphere();
  return g;
}

/** Строит (один раз) теневые копии для всех мешей модели. Вызывать после initSimplifier(). Лёгкие модели и мелкие меши остаются как есть. */
export function prepareShadowProxies(root: THREE.Object3D) {
  if (!ready) return;
  const meshes: THREE.Mesh[] = []; let total = 0;
  root.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && m.geometry && proxyable(m)) { meshes.push(m); total += triCount(m.geometry); } });
  if (total < 6000) return; // и так лёгкое здание — без двойника
  const [lo, mid, hi] = BUILDING_SHADOW_RATIO, ratio = Math.min(hi, Math.max(lo, 4000 / total || mid));
  for (const m of meshes) {
    const g = m.geometry; if (proxies.has(g)) continue;
    const tris = triCount(g);
    proxies.set(g, tris < 300 || !g.getIndex() ? null : sloppyShadowGeo(g, Math.max(60, tris * ratio)));
  }
}
/** Готовая упрощённая геометрия для тени (или null — тогда меш отбрасывает тень сам) */
export function shadowProxyOf(g: THREE.BufferGeometry): THREE.BufferGeometry | null { return proxies.get(g) ?? null; }
