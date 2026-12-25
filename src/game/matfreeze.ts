import * as THREE from 'three';
import { opt } from './perf';

/* =====================================================================
   МАТРИЦЫ: меньше работы на кадр

   scene.updateMatrixWorld() раз в кадр обходит ВСЕ узлы сцены. В городе на 130 юнитов и 35 домов это ≈ 20 000 узлов (юнит — ~110: 44 кости,
   30–48 мешей аксессуаров, держатели; GLB-дом — ~135 узлов), и у каждого стандартный three пересобирает локальную матрицу (compose) и умножает её на
   родительскую, хотя почти всё это неподвижно. Три приёма:

   1) freezeModel — статичная GLB-модель здания. Узлы внутри получают matrixAutoUpdate = false (локальные матрицы считаются один раз), а у корня модели
      обход поддерева выполняется ТОЛЬКО если что-то изменилось: позиция / поворот / масштаб корня (стройка меняет scale.y), матрица родителя
      (дом передвинули / посадили на землю) или число детей. Иначе — сравнение ~30 чисел вместо ~135 умножений матриц.
   2) freezeAccessories — шапки, броня, щиты, колчаны, инструменты на костях юнита: их локальные матрицы заданы один раз при сборке
      (compose на каждый кадр не нужен); мировые, разумеется, пересчитываются вместе с костью.
   3) skipWhenHidden — поддерево скрытого узла (юнит вне кадра, аксессуары на LOD1+, спрятанные факел / ведро / груз) не обходится.
      Узел помечается «матрица устарела» — как только он станет видимым, его поддерево целиком пересчитывается в том же кадре (до отрисовки).

   Ещё: Skeleton.update() (костные матрицы + загрузка костной текстуры) теперь выполняется один раз за игровой кадр. Раньше он вызывался заново при каждом
   renderer.render(): отражение воды и основной проход пересчитывали кости всех юнитов дважды (info.render.frame растёт на каждый вызов render).
   Все переключатели — в opt (perf.ts): matFreeze, skelOnce, tinyShadow.
   ===================================================================== */
const baseUMW = THREE.Object3D.prototype.updateMatrixWorld;

const same16 = (a: number[], b: number[]) => {
  for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return false;
  return true;
};

/** Статичная модель (GLB-здание): поддерево пересчитывается только при изменении корня или родителя. Вызывать после того, как модель собрана и повёрнута. */
export function freezeModel(root: THREE.Object3D) {
  if (root.userData.__frozen) return;
  root.userData.__frozen = true;
  root.updateMatrix();
  root.traverse(o => { if (o !== root) { o.updateMatrix(); o.matrixAutoUpdate = false; } });
  root.matrixAutoUpdate = false; // локальную матрицу корня обновляем сами — только когда он действительно изменился
  const p = new THREE.Vector3(NaN, 0, 0), q = new THREE.Quaternion(NaN, 0, 0, 1), s = new THREE.Vector3(1, 1, 1);
  const pm = new Array<number>(16).fill(NaN);
  let kids = -1;
  root.updateMatrixWorld = function (this: THREE.Object3D, force?: boolean) {
    void force;
    let dirty = this.matrixWorldNeedsUpdate || !opt.matFreeze;
    const P = this.position, Q = this.quaternion, S = this.scale;
    if (P.x !== p.x || P.y !== p.y || P.z !== p.z || Q.x !== q.x || Q.y !== q.y || Q.z !== q.z || Q.w !== q.w || S.x !== s.x || S.y !== s.y || S.z !== s.z) {
      p.copy(P); q.copy(Q); s.copy(S); this.updateMatrix(); dirty = true;
    }
    const par = this.parent;
    if (par) { const e = par.matrixWorld.elements; if (!same16(e, pm)) { for (let i = 0; i < 16; i++) pm[i] = e[i]; dirty = true; } }
    if (kids !== this.children.length) { kids = this.children.length; dirty = true; }
    if (dirty) { this.matrixWorldNeedsUpdate = true; baseUMW.call(this, true); }
  };
}

/** Аксессуары на костях: локальные матрицы больше не пересобираются каждый кадр. except — узлы, которые анимируются (пламя факела). */
export function freezeAccessories(holders: THREE.Object3D[], except: (THREE.Object3D | undefined)[] = []) {
  const ex = new Set(except);
  for (const h of holders) h.traverse(o => { if (ex.has(o)) return; o.updateMatrix(); o.matrixAutoUpdate = false; });
}

/** Скрытое поддерево не обходится (см. выше). Вызывать для корня юнита и для держателей аксессуаров. */
export function skipWhenHidden(node: THREE.Object3D) {
  node.updateMatrixWorld = function (this: THREE.Object3D, force?: boolean) {
    if (!this.visible && opt.matFreeze) { this.matrixWorldNeedsUpdate = true; return; }
    baseUMW.call(this, force);
  };
}

/* ---------------- Skeleton.update раз за игровой кадр ---------------- */
let gameFrame = 1;
/** Вызывается в начале Game.renderFrame (после пересчёта матриц сцены). */
export const nextGameFrame = () => { gameFrame++; };
const baseSkelUpdate = THREE.Skeleton.prototype.update;
THREE.Skeleton.prototype.update = function (this: THREE.Skeleton) {
  const sk = this as THREE.Skeleton & { __gf?: number };
  if (opt.skelOnce) { if (sk.__gf === gameFrame) return; sk.__gf = gameFrame; }
  baseSkelUpdate.call(this);
};

/* ---------------- тени от мелочи ---------------- */
const _box = new THREE.Box3(), _sz = new THREE.Vector3();
/** Карта теней покрывает ~110 ед. на 2048 текселей (≈ 0,054 ед./тексель): деталь меньше ~2 текселей (пряжки, наконечники, мелкие шарики) тени не даёт
 *  заметно — PCF (радиус 3,6) её размывает целиком. Такие меши не отправляются в проход теней. Модель должна быть в нейтральной позе;
 *  считаем один раз при сборке. Возвращает, сколько мешей отключено. */
export const TINY_SHADOW = 0.1;
export function pruneTinyShadows(root: THREE.Object3D): number {
  if (!opt.tinyShadow) return 0;
  root.updateMatrixWorld(true);
  let n = 0;
  root.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (m as THREE.SkinnedMesh).isSkinnedMesh || !m.castShadow || m.userData.shadowTwin) return;
    _box.setFromObject(m); _box.getSize(_sz);
    if (Math.max(_sz.x, _sz.y, _sz.z) < TINY_SHADOW) { m.castShadow = false; n++; }
  });
  return n;
}
