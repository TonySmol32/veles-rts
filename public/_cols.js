// src/game/shrineCols.ts
import * as THREE from "three";
var KAPISH_COLUMNS = [
  { name: "veles", x: -5e-3, z: -0.585, r: 0.2 },
  { name: "bear", x: -0.41, z: -0.485, r: 0.17 },
  { name: "eagle", x: 0.455, z: -0.5, r: 0.25 },
  { name: "ram", x: 0.75, z: -0.04, r: 0.19 },
  { name: "horse", x: -0.78, z: 0.05, r: 0.19 }
];
var FLOOR_Y = -0.52;
var CENTER = { x: 0, z: 0.04 };
function extractKapishColumns(src, defs = KAPISH_COLUMNS) {
  let mesh = null;
  src.traverse((o) => {
    if (!mesh && o.isMesh) mesh = o;
  });
  if (!mesh) return { cols: [], material: null };
  const me = mesh;
  me.updateWorldMatrix(true, false);
  const geo = me.geometry, pa = geo.attributes.position, na = geo.attributes.normal, ua = geo.attributes.uv, ia = geo.index;
  const mw = me.matrixWorld, nm = new THREE.Matrix3().getNormalMatrix(mw);
  const n = pa.count, P = new Float32Array(n * 3), N = new Float32Array(n * 3), v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pa, i).applyMatrix4(mw);
    P[i * 3] = v.x;
    P[i * 3 + 1] = v.y;
    P[i * 3 + 2] = v.z;
    if (na) {
      v.fromBufferAttribute(na, i).applyMatrix3(nm).normalize();
      N[i * 3] = v.x;
      N[i * 3 + 1] = v.y;
      N[i * 3 + 2] = v.z;
    }
  }
  const tri = ia ? ia.count / 3 : n / 3, ix = (t, k) => ia ? ia.getX(t * 3 + k) : t * 3 + k;
  const buckets = defs.map(() => []);
  for (let t = 0; t < tri; t++) {
    const a = ix(t, 0), b = ix(t, 1), c = ix(t, 2);
    const ymax = Math.max(P[a * 3 + 1], P[b * 3 + 1], P[c * 3 + 1]);
    if (ymax < FLOOR_Y + 0.07) continue;
    const cx = (P[a * 3] + P[b * 3] + P[c * 3]) / 3, cz = (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) / 3;
    let best = -1, bd = 1e9;
    for (let i = 0; i < defs.length; i++) {
      const d = Math.hypot(cx - defs[i].x, cz - defs[i].z) / defs[i].r;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    if (best >= 0 && bd <= 1) buckets[best].push(t);
  }
  const cols = [];
  defs.forEach((d, ci) => {
    const map = /* @__PURE__ */ new Map(), pos = [], nor = [], uv = [], idx = [];
    const face = Math.atan2(CENTER.x - d.x, CENTER.z - d.z), cs = Math.cos(-face), sn = Math.sin(-face);
    const rot = (x, z) => [x * cs + z * sn, -x * sn + z * cs];
    for (const t of buckets[ci]) for (let k = 0; k < 3; k++) {
      const o = ix(t, k);
      let m = map.get(o);
      if (m === void 0) {
        m = pos.length / 3;
        map.set(o, m);
        const [px, pz] = rot(P[o * 3] - d.x, P[o * 3 + 2] - d.z);
        pos.push(px, P[o * 3 + 1] - FLOOR_Y, pz);
        const [qx, qz] = rot(N[o * 3], N[o * 3 + 2]);
        nor.push(qx, N[o * 3 + 1], qz);
        if (ua) uv.push(ua.getX(o), ua.getY(o));
      }
      idx.push(m);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    if (ua) g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    const bb = g.boundingBox;
    cols.push({ name: d.name, geo: g, height: bb.max.y, width: Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) });
  });
  return { cols, material: me.material };
}
function stoneMaterial(src, tint = 13618628, uHeight = { value: 4 }) {
  const s = src;
  const m = new THREE.MeshStandardMaterial({
    map: s?.map ?? null,
    normalMap: s?.normalMap ?? null,
    roughness: 0.96,
    metalness: 0,
    color: tint
  });
  if (s?.normalMap) m.normalScale.set(1.4, 1.4);
  m.name = "shrineStone";
  m.userData.shrineStone = true;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uColH = uHeight;
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying float vColY;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvColY = position.y;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vColY; uniform float uColH;").replace(
      "#include <map_fragment>",
      /* glsl */
      `
        #ifdef USE_MAP
          vec4 tx = texture2D(map, vMapUv);
          float l = dot(tx.rgb, vec3(0.30, 0.59, 0.11));
          // \u043D\u043E\u0440\u043C\u0438\u0440\u0443\u0435\u043C: \u0442\u0451\u043C\u043D\u044B\u0435 \u043A\u0440\u0430\u0441\u043D\u044B\u0435 \u0443\u0437\u043E\u0440\u044B \u2192 \u0442\u0451\u043C\u043D\u0430\u044F \u0432\u0440\u0435\u0437\u043A\u0430, \u0441\u0432\u0435\u0442\u043B\u043E\u0435 \u0434\u0435\u0440\u0435\u0432\u043E \u2192 \u0441\u0432\u0435\u0442\u043B\u044B\u0439 \u043A\u0430\u043C\u0435\u043D\u044C
          float s = smoothstep(0.03, 0.62, l);
          vec3 stone = mix(vec3(0.34, 0.345, 0.35), vec3(1.0, 0.99, 0.95), s);
          // \u043B\u0438\u0448\u0430\u0439\u043D\u0438\u043A \u0438 \u043C\u043E\u0445 \u0443 \u043E\u0441\u043D\u043E\u0432\u0430\u043D\u0438\u044F, \u043B\u0451\u0433\u043A\u0430\u044F \u043F\u0440\u043E\u0437\u0435\u043B\u0435\u043D\u044C
          float moss = smoothstep(0.30, 0.0, vColY / max(uColH, 0.001)) * (0.55 + 0.45 * s);
          stone = mix(stone, vec3(0.30, 0.40, 0.22) * (0.6 + 0.6 * s), moss * 0.55);
          diffuseColor.rgb *= stone;
        #endif
      `
    );
  };
  m.customProgramCacheKey = () => "shrineStone1";
  return m;
}
export {
  KAPISH_COLUMNS,
  extractKapishColumns,
  stoneMaterial
};
