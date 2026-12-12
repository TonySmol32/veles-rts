import * as THREE from 'three';
import { TREE_U } from './fx';
import { rng } from './util';

/* =====================================================================
   БАБОЧКИ И ПЧЁЛЫ над цветочными полянами.

   Два InstancedMesh (по одному вызову отрисовки). Вся анимация — в вершинном шейдере: у каждого насекомого есть «якорь» над цветком
   (в матрице экземпляра) и параметры петли (радиус, скорость, фаза); положение и курс считаются из них аналитически,
   крылья машут по синусу. Процессор их не трогает. Днём, в тепло и без дождя — активны, ночью, зимой и в ливень — прячутся (масштаб 0).
   ===================================================================== */
export const INSECT_U = { uAct: { value: 0 } };

type V3 = [number, number, number];
class Mesher {
  pos: number[] = []; col: number[] = []; w: number[] = []; idx: number[] = [];
  v(p: V3, c: V3, w = 0) { this.pos.push(...p); this.col.push(...c); this.w.push(w); return this.w.length - 1; }
  tri(a: number, b: number, c: number) { this.idx.push(a, b, c); }
  /** веер из корня по точкам контура (крыло) */
  fan(root: V3, rc: V3, pts: V3[], pc: V3[], w: number) {
    const r = this.v(root, rc, w), ids = pts.map((p, i) => this.v(p, pc[i], w));
    for (let i = 0; i < ids.length - 1; i++) this.tri(r, ids[i], ids[i + 1]);
  }
  /** кольцо вершин вокруг оси Z */
  ring(z: number, rad: number, c: V3, seg = 5) { const o: number[] = []; for (let j = 0; j < seg; j++) { const a = (j / seg) * 6.283; o.push(this.v([Math.cos(a) * rad, Math.sin(a) * rad * 0.9, z], c)); } return o; }
  band(z0: number, r0: number, z1: number, r1: number, c: V3, seg = 5) {
    const A = this.ring(z0, r0, c, seg), B = this.ring(z1, r1, c, seg);
    for (let j = 0; j < seg; j++) { const k = (j + 1) % seg; this.tri(A[j], A[k], B[k]); this.tri(A[j], B[k], B[j]); }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aW', new THREE.Float32BufferAttribute(this.w, 1));
    g.setIndex(this.idx);
    const n = new Float32Array(this.w.length * 3); for (let i = 0; i < this.w.length; i++) n[i * 3 + 1] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
    return g;
  }
}

function butterflyGeo() {
  const m = new Mesher(), dark: V3 = [0.12, 0.1, 0.09];
  // тельце
  const b0 = m.v([0, 0, 0.065], dark), b1 = m.v([0, 0, -0.055], dark), b2 = m.v([-0.011, 0.006, 0.005], dark), b3 = m.v([0.011, 0.006, 0.005], dark), b4 = m.v([0, -0.008, 0.005], dark);
  m.tri(b0, b2, b3); m.tri(b1, b3, b2); m.tri(b0, b3, b4); m.tri(b0, b4, b2); m.tri(b1, b4, b3); m.tri(b1, b2, b4);
  for (const s of [-1, 1]) {
    // переднее крыло: большое, округлое
    m.fan([0, 0.002, 0.025], [0.55, 0.55, 0.55], [[s * 0.045, 0, 0.095], [s * 0.11, 0, 0.09], [s * 0.15, 0, 0.05], [s * 0.135, 0, -0.005], [s * 0.04, 0, 0.0]],
      [[0.8, 0.8, 0.8], [1, 1, 1], [0.92, 0.92, 0.92], [0.7, 0.7, 0.7], [0.75, 0.75, 0.75]], s);
    // заднее крыло: меньше, со «шлейфом»
    m.fan([0, 0.002, -0.005], [0.5, 0.5, 0.5], [[s * 0.11, 0, -0.01], [s * 0.115, 0, -0.06], [s * 0.07, 0, -0.1], [s * 0.025, 0, -0.065]],
      [[0.85, 0.85, 0.85], [0.95, 0.95, 0.95], [0.6, 0.6, 0.6], [0.7, 0.7, 0.7]], s);
  }
  return m.build();
}

function beeGeo() {
  const m = new Mesher(), Y: V3 = [0.95, 0.72, 0.1], K: V3 = [0.1, 0.07, 0.05], F: V3 = [0.62, 0.42, 0.14];
  m.band(0.058, 0.007, 0.075, 0.012, K); m.band(0.075, 0.012, 0.08, 0.004, K); // голова
  m.band(0.025, 0.016, 0.058, 0.014, F); m.band(0.058, 0.014, 0.058, 0.014, F); // грудь
  m.band(-0.012, 0.0185, 0.025, 0.016, Y); m.band(-0.04, 0.019, -0.012, 0.0185, K); m.band(-0.062, 0.015, -0.04, 0.019, Y); m.band(-0.082, 0.004, -0.062, 0.015, K); // полосатое брюшко
  for (const s of [-1, 1]) m.fan([s * 0.008, 0.016, 0.04], [0.85, 0.9, 1], [[s * 0.07, 0.025, 0.06], [s * 0.085, 0.02, 0.01], [s * 0.03, 0.014, -0.012]], [[0.9, 0.94, 1], [0.9, 0.94, 1], [0.9, 0.94, 1]], s);
  return m.build();
}

function insectMat(bee: boolean) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = function (this: THREE.Material, shader: any, renderer: any) {
    prev.call(this, shader, renderer);
    shader.uniforms.uTimeI = TREE_U.uTime; shader.uniforms.uActI = INSECT_U.uAct;
    shader.vertexShader = 'attribute float aW; attribute vec4 aPar; uniform float uTimeI; uniform float uActI;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      vec3 transformed = vec3(position);
      {
        float t_ = uTimeI, ph_ = t_ * aPar.y + aPar.z, R_ = aPar.x;
        vec3 po_, ve_;
        ${bee ? `
        po_ = vec3(R_ * sin(ph_) + 0.35 * R_ * sin(ph_ * 3.7), 0.04 + 0.05 * sin(ph_ * 2.3) + 0.025 * sin(ph_ * 7.1), R_ * cos(ph_ * 0.83) + 0.3 * R_ * cos(ph_ * 4.1));
        ve_ = vec3(R_ * cos(ph_) + 1.295 * R_ * cos(ph_ * 3.7), 0.0, -0.83 * R_ * sin(ph_ * 0.83) - 1.23 * R_ * sin(ph_ * 4.1));
        float fl_ = sin(t_ * 125.0 + aPar.z * 5.0) * 0.75 + 0.2;` : `
        po_ = vec3(R_ * sin(ph_), 0.2 + 0.17 * sin(ph_ * 0.77 + 1.3) + 0.05 * sin(ph_ * 3.1), R_ * 0.75 * sin(ph_ * 0.5 + 0.6) * cos(ph_ * 0.31));
        ve_ = vec3(R_ * cos(ph_), 0.13 * cos(ph_ * 0.77 + 1.3), R_ * 0.75 * (0.5 * cos(ph_ * 0.5 + 0.6) * cos(ph_ * 0.31) - 0.31 * sin(ph_ * 0.5 + 0.6) * sin(ph_ * 0.31)));
        float fl_ = 0.5 + 0.85 * sin(t_ * 13.0 + aPar.z * 3.0) * (0.55 + 0.45 * sin(t_ * 0.9 + aPar.z));`}
        if (aW != 0.0) { float ax_ = abs(transformed.x); transformed.y += ax_ * sin(fl_); transformed.x = sign(transformed.x) * ax_ * cos(fl_); }
        transformed *= smoothstep(0.02, 0.5, uActI);
        float yaw_ = atan(ve_.x, ve_.z), cy_ = cos(yaw_), sy_ = sin(yaw_);
        transformed = vec3(transformed.x * cy_ + transformed.z * sy_, transformed.y, -transformed.x * sy_ + transformed.z * cy_) + po_ * smoothstep(0.02, 0.5, uActI);
      }`);
  };
  mat.customProgramCacheKey = () => key + (bee ? '|bee' : '|butterfly');
  mat.needsUpdate = true;
  return mat;
}

const BF_COLS = ['#f4efdc', '#f2d21c', '#ee7a1c', '#3f74d8', '#d8452c', '#f4efdc', '#f2d21c'];

/** spots — точки над цветками (x, y — высота цветка, z); часть из них получит бабочку или пчелу */
export class Insects {
  meshes: THREE.InstancedMesh[] = [];
  constructor(parent: THREE.Object3D, spots: { x: number; y: number; z: number }[]) {
    const r = rng(8812), make = (bee: boolean, n: number) => {
      const m = new THREE.InstancedMesh(bee ? beeGeo() : butterflyGeo(), insectMat(bee), Math.max(1, n));
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n) * 3), 3);
      const par = new Float32Array(Math.max(1, n) * 4), d = new THREE.Object3D(), c = new THREE.Color();
      for (let i = 0; i < n; i++) {
        const s = spots[Math.floor(r() * spots.length)];
        d.position.set(s.x, s.y + 0.04, s.z); d.updateMatrix(); m.setMatrixAt(i, d.matrix);
        if (bee) { c.setRGB(1, 1, 1); par.set([0.22 + r() * 0.45, 1.5 + r() * 0.9, r() * 100, 1], i * 4); }
        else { c.set(BF_COLS[Math.floor(r() * BF_COLS.length)]); par.set([0.9 + r() * 1.6, 0.5 + r() * 0.4, r() * 100, 0], i * 4); }
        m.setColorAt(i, c);
      }
      m.geometry.setAttribute('aPar', new THREE.InstancedBufferAttribute(par, 4));
      m.count = n; m.frustumCulled = false; m.castShadow = false; m.receiveShadow = false; m.matrixAutoUpdate = false; m.visible = false;
      m.instanceMatrix.needsUpdate = true; parent.add(m); this.meshes.push(m);
    };
    if (spots.length) { make(false, Math.min(60, Math.round(spots.length * 0.5))); make(true, Math.min(70, Math.round(spots.length * 0.6))); }
  }
  /** act 0…1: активность (день, тепло, нет дождя) */
  setActivity(act: number) {
    INSECT_U.uAct.value = act;
    const on = act > 0.02; for (const m of this.meshes) m.visible = on;
  }
}
