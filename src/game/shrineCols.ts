import * as THREE from 'three';

/* =====================================================================
   Колонны для древнего капища — берём из модели «Капище» (public/models/kapish.glb): в ней пять резных столбов-тотемов
   (конь, медведь, Велес-старейшина, орёл, баран). Файл один (один меш), поэтому столбы вырезаются по треугольникам:
   у каждого — своя ось (x, z в системе модели) и радиус захвата. Платформа, ковры, лестница, заборчик и чаша остаются в здании.
   Результат — пять независимых геометрий: основание столба на y = 0, ось в начале координат, «лицо» смотрит в +Z.
   ===================================================================== */

export interface ColumnSrc { name: string; x: number; z: number; r: number }
/** Оси столбов и радиусы захвата — в координатах модели kapish.glb (после матрицы узла). Земля платформы — y = -0.52 */
export const KAPISH_COLUMNS: ColumnSrc[] = [
  { name: 'veles', x: -0.005, z: -0.585, r: 0.2 },
  { name: 'bear', x: -0.41, z: -0.485, r: 0.17 },
  { name: 'eagle', x: 0.455, z: -0.5, r: 0.25 },
  { name: 'ram', x: 0.75, z: -0.04, r: 0.19 },
  { name: 'horse', x: -0.78, z: 0.05, r: 0.19 },
];
const FLOOR_Y = -0.52, CENTER = { x: 0, z: 0.04 };

export interface ColumnGeo { name: string; geo: THREE.BufferGeometry; height: number; width: number }

export function extractKapishColumns(src: THREE.Object3D, defs: ColumnSrc[] = KAPISH_COLUMNS): { cols: ColumnGeo[]; material: THREE.Material | null } {
  let mesh: THREE.Mesh | null = null;
  src.traverse(o => { if (!mesh && (o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh; });
  if (!mesh) return { cols: [], material: null };
  const me = mesh as THREE.Mesh;
  me.updateWorldMatrix(true, false);
  const geo = me.geometry, pa = geo.attributes.position, na = geo.attributes.normal, ua = geo.attributes.uv, ia = geo.index;
  const mw = me.matrixWorld, nm = new THREE.Matrix3().getNormalMatrix(mw);
  const n = pa.count, P = new Float32Array(n * 3), N = new Float32Array(n * 3), v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pa, i).applyMatrix4(mw); P[i * 3] = v.x; P[i * 3 + 1] = v.y; P[i * 3 + 2] = v.z;
    if (na) { v.fromBufferAttribute(na, i).applyMatrix3(nm).normalize(); N[i * 3] = v.x; N[i * 3 + 1] = v.y; N[i * 3 + 2] = v.z; }
  }
  const tri = ia ? ia.count / 3 : n / 3, ix = (t: number, k: number) => ia ? ia.getX(t * 3 + k) : t * 3 + k;
  const buckets: number[][] = defs.map(() => []);
  for (let t = 0; t < tri; t++) {
    const a = ix(t, 0), b = ix(t, 1), c = ix(t, 2);
    const ymax = Math.max(P[a * 3 + 1], P[b * 3 + 1], P[c * 3 + 1]);
    if (ymax < FLOOR_Y + 0.07) continue; // плоскости платформы
    const cx = (P[a * 3] + P[b * 3] + P[c * 3]) / 3, cz = (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) / 3, cy = (P[a * 3 + 1] + P[b * 3 + 1] + P[c * 3 + 1]) / 3;
    let best = -1, bd = 1e9;
    for (let i = 0; i < defs.length; i++) { const d = Math.hypot(cx - defs[i].x, cz - defs[i].z) / defs[i].r; if (d < bd) { bd = d; best = i; } }
    if (best >= 0 && bd <= 1 && !(cy < FLOOR_Y + 0.12 && bd > 0.62)) buckets[best].push(t); // обрывки каймы платформы у основания не берём
  }
  const cols: ColumnGeo[] = [];
  defs.forEach((d, ci) => {
    const map = new Map<number, number>(), pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
    // «лицо» столба смотрит к центру платформы: разворачиваем так, чтобы оно смотрело в +Z
    const face = Math.atan2(CENTER.x - d.x, CENTER.z - d.z), cs = Math.cos(-face), sn = Math.sin(-face);
    const rot = (x: number, z: number): [number, number] => [x * cs + z * sn, -x * sn + z * cs];
    for (const t of buckets[ci]) for (let k = 0; k < 3; k++) {
      const o = ix(t, k); let m = map.get(o);
      if (m === undefined) {
        m = pos.length / 3; map.set(o, m);
        const [px, pz] = rot(P[o * 3] - d.x, P[o * 3 + 2] - d.z); pos.push(px, P[o * 3 + 1] - FLOOR_Y, pz);
        const [qx, qz] = rot(N[o * 3], N[o * 3 + 2]); nor.push(qx, N[o * 3 + 1], qz);
        if (ua) uv.push(ua.getX(o), ua.getY(o));
      }
      idx.push(m);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    if (ua) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeBoundingBox(); g.computeBoundingSphere();
    const bb = g.boundingBox!;
    cols.push({ name: d.name, geo: g, height: bb.max.y, width: Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) });
  });
  return { cols, material: me.material as THREE.Material };
}

/** Материал «под камень»: берём яркость исходной раскраски (резьба и узоры читаются как светлые и тёмные грани), а цвет — серый камень
 *  с лёгким оттенком, мхом у основания (по высоте в локальных координатах) и тёмными стыками. */
export function stoneMaterial(src: THREE.Material | null, tint = 0xcfcdc4, uHeight = { value: 4 }): THREE.MeshStandardMaterial {
  const s = src as THREE.MeshStandardMaterial | null;
  const m = new THREE.MeshStandardMaterial({
    map: s?.map ?? null, normalMap: s?.normalMap ?? null, roughness: 0.96, metalness: 0, color: tint,
  });
  if (s?.normalMap) m.normalScale.set(1.4, 1.4);
  m.name = 'shrineStone';
  m.userData.shrineStone = true;
  m.onBeforeCompile = (sh, rd) => {
    sh.uniforms.uColH = uHeight;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vColY;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvColY = position.y;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vColY; uniform float uColH;')
      .replace('#include <map_fragment>', /* glsl */`
        #ifdef USE_MAP
          vec4 tx = texture2D(map, vMapUv);
          float l = dot(tx.rgb, vec3(0.30, 0.59, 0.11));
          // нормируем: тёмные красные узоры → тёмная врезка, светлое дерево → светлый камень
          float s = smoothstep(0.03, 0.62, l);
          vec3 stone = mix(vec3(0.34, 0.345, 0.35), vec3(1.0, 0.99, 0.95), s);
          // лишайник и мох у основания, лёгкая прозелень
          float moss = smoothstep(0.30, 0.0, vColY / max(uColH, 0.001)) * (0.55 + 0.45 * s);
          stone = mix(stone, vec3(0.30, 0.40, 0.22) * (0.6 + 0.6 * s), moss * 0.55);
          diffuseColor.rgb *= stone;
        #endif
      `);
    THREE.Material.prototype.onBeforeCompile.call(m, sh, rd); // общий патч тумана войны (fog.ts) — его нельзя перекрывать
  };
  m.customProgramCacheKey = () => 'shrineStone1';
  return m;
}
