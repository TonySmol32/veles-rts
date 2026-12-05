import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng } from './util';

/* =====================================================================
   Генераторы «мягких» форм в духе рисованной графики (Northgard):
   • blob() — сглаженный комок (крона, куст, валун): шумовое смещение, ПЛАВНЫЕ нормали,
     подмешанные к направлению «от центра кроны» — отдельные комки сливаются в один объём;
   • tube() — искривлённая труба со сбегом (ствол, ветка) и наплывами корней;
   • раскраска запекается в вершины функцией (p, n) → цвет: тень → свет, окклюзия, мох.
   ===================================================================== */
export type V3 = [number, number, number];
export type ColorFn = (p: THREE.Vector3, n: THREE.Vector3) => THREE.Color;

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const sstep = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const hash3 = (x: number, y: number, z: number) => { const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return h - Math.floor(h); };
/** трёхмерный value-noise, 0..1 */
export function vnoise3(x: number, y: number, z: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  return l(
    l(l(hash3(xi, yi, zi), hash3(xi + 1, yi, zi), u), l(hash3(xi, yi + 1, zi), hash3(xi + 1, yi + 1, zi), u), v),
    l(l(hash3(xi, yi, zi + 1), hash3(xi + 1, yi, zi + 1), u), l(hash3(xi, yi + 1, zi + 1), hash3(xi + 1, yi + 1, zi + 1), u), v), w);
}

export const hex = (h: string) => new THREE.Color(h);
/** три цвета: тень / середина / свет */
export interface Pal3 { sh: THREE.Color; mid: THREE.Color; lt: THREE.Color }
export const pal3 = (sh: string, mid: string, lt: string): Pal3 => ({ sh: hex(sh), mid: hex(mid), lt: hex(lt) });
const _c = new THREE.Color();
export function ramp(p: Pal3, L: number, out = _c) {
  L = clamp01(L);
  return L < 0.5 ? out.copy(p.sh).lerp(p.mid, L * 2) : out.copy(p.mid).lerp(p.lt, (L - 0.5) * 2);
}

export const yawPitch = (yaw: number, pitch = 0, roll = 0) => {
  const a = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  const b = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), pitch);
  const c = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), roll);
  return a.multiply(b).multiply(c);
};

export interface BlobOpts {
  detail: number; amp: number; seed: number;
  scale: V3 | number; pos: V3; q?: THREE.Quaternion;
  /** центр «общего объёма»: нормали подмешиваются к направлению от него */
  crown?: V3; normK?: number;
  color?: ColorFn;
  /** плоские сколы (для камней): число и глубина */
  cuts?: number; cutD?: number;
}

/** Сглаженный комок. Всегда индексированный (чтобы склеиваться с трубами). */
export function blob(o: BlobOpts): THREE.BufferGeometry {
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, o.detail);
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  g = mergeVertices(g, 1e-3);
  const pa = g.attributes.position as THREE.BufferAttribute, v = new THREE.Vector3(), s = o.seed;
  const rnd = rng(Math.floor(s * 97 + 13));
  const planes: { n: THREE.Vector3; d: number }[] = [];
  for (let i = 0; i < (o.cuts ?? 0); i++) {
    const n = new THREE.Vector3(rnd() * 2 - 1, (rnd() * 2 - 1) * 0.8, rnd() * 2 - 1).normalize();
    planes.push({ n, d: (o.cutD ?? 0.7) * (0.85 + rnd() * 0.3) });
  }
  for (let i = 0; i < pa.count; i++) {
    v.fromBufferAttribute(pa, i).normalize();
    const n = vnoise3(v.x * 1.7 + s, v.y * 1.7 + s * 0.7, v.z * 1.7 - s) * 0.62 + vnoise3(v.x * 4.3 - s, v.y * 4.3, v.z * 4.3 + s * 1.3) * 0.38;
    v.multiplyScalar(1 + (n - 0.5) * 2 * o.amp);
    for (const pl of planes) { const d = v.dot(pl.n); if (d > pl.d) v.addScaledVector(pl.n, -(d - pl.d) * 0.92); }
    pa.setXYZ(i, v.x, v.y, v.z);
  }
  const sc = typeof o.scale === 'number' ? [o.scale, o.scale, o.scale] : o.scale;
  const m = new THREE.Matrix4().compose(new THREE.Vector3(...o.pos), o.q ?? new THREE.Quaternion(), new THREE.Vector3(sc[0], sc[1], sc[2]));
  g.applyMatrix4(m);
  g.computeVertexNormals();
  const na = g.attributes.normal as THREE.BufferAttribute, col = new Float32Array(pa.count * 3);
  const ctr = o.crown ? new THREE.Vector3(...o.crown) : null, k = o.normK ?? 0, p = new THREE.Vector3(), n = new THREE.Vector3(), r = new THREE.Vector3();
  for (let i = 0; i < pa.count; i++) {
    p.fromBufferAttribute(pa, i); n.fromBufferAttribute(na, i);
    if (ctr && k > 0) { r.copy(p).sub(ctr).normalize(); n.lerp(r, k).normalize(); na.setXYZ(i, n.x, n.y, n.z); }
    const c = o.color ? o.color(p, n) : _c.setRGB(1, 1, 1);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** Труба вдоль ломаной с радиусами; flare — наплывы корней у основания. */
export function tube(path: V3[], radii: number[], seg: number, color: (p: THREE.Vector3, t: number) => THREE.Color, flare = 0, seed = 1): THREE.BufferGeometry {
  const n = path.length, pos: number[] = [], col: number[] = [], idx: number[] = [];
  const T = new THREE.Vector3(), U = new THREE.Vector3(), Wv = new THREE.Vector3(), P = new THREE.Vector3(), ref = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const a = path[Math.max(0, i - 1)], b = path[Math.min(n - 1, i + 1)];
    T.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    ref.set(Math.abs(T.y) < 0.9 ? 0 : 1, Math.abs(T.y) < 0.9 ? 1 : 0, 0);
    U.crossVectors(T, ref).normalize(); Wv.crossVectors(T, U).normalize();
    for (let j = 0; j < seg; j++) {
      const th = (j / seg) * Math.PI * 2;
      let r = radii[i];
      if (flare > 0 && i < 2) r *= 1 + flare * Math.max(0, Math.cos(th * 3 + seed * 1.7)) * (i === 0 ? 1 : 0.35);
      r *= 1 + (vnoise3(Math.cos(th) * 2 + seed, i * 0.7, Math.sin(th) * 2) - 0.5) * 0.12;
      P.set(path[i][0], path[i][1], path[i][2]).addScaledVector(U, Math.cos(th) * r).addScaledVector(Wv, Math.sin(th) * r);
      pos.push(P.x, P.y, P.z);
      const c = color(P, i / (n - 1)); col.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) {
    const a = i * seg + j, b = i * seg + (j + 1) % seg, c = (i + 1) * seg + j, d = (i + 1) * seg + (j + 1) % seg;
    idx.push(a, c, b, b, c, d);
  }
  // колпачок сверху
  const top = pos.length / 3, last = path[n - 1];
  pos.push(last[0], last[1], last[2]); const ct = color(P.set(last[0], last[1], last[2]), 1); col.push(ct.r, ct.g, ct.b);
  for (let j = 0; j < seg; j++) idx.push((n - 1) * seg + j, top, (n - 1) * seg + (j + 1) % seg);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

export const mergeAll = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts, false)!;

/* ---------- общий «мягкий» материал-патч: рисованные пятна листвы, ветер, просвет ---------- */
export const GLSL_NOISE = `
float h31_(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vn3_(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h31_(i), h31_(i + vec3(1,0,0)), f.x), mix(h31_(i + vec3(0,1,0)), h31_(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31_(i + vec3(0,0,1)), h31_(i + vec3(1,0,1)), f.x), mix(h31_(i + vec3(0,1,1)), h31_(i + vec3(1,1,1)), f.x), f.y), f.z); }
float h21_(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn2_(vec2 x){ vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21_(i), h21_(i + vec2(1,0)), f.x), mix(h21_(i + vec2(0,1)), h21_(i + vec2(1,1)), f.x), f.y); }
float fbm2_(vec2 p){ return vn2_(p) * 0.5 + vn2_(p * 2.03 + 7.1) * 0.3 + vn2_(p * 4.1 + 3.7) * 0.2; }
`;
