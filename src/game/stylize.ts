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

/* =====================================================================
   Листовые кластеры («подушки») — из них собрана крона дуба и берёзы.
   Кластер = купол (сфера, у которой кромка подвёрнута под низ) + веер из 2–4 карточек-«веток с листьями».
   • Нормали у ВСЕХ вершин кластера — сфера: направлены от его центра, поэтому свет читается мягкими подушками
     (верх тёплый, низ холодный), а не гранями.
   • UV купола — азимутальная проекция в ячейку атласа (листья растут от макушки к кромке); UV карточки — ячейка-«веер»
     (основание карточки внизу ячейки).
   • Цвет и AO запекаются в вершины: paint(p, n, ao, thin) → цвет; ao(p) — затенение от центра кроны.
   • Дополнительный атрибут aCr = (ao, thin, cold): шейдер листвы берёт из него AO, «толщину» слоя листьев для просвечивания и долю «холодной» окраски (низ и глубина подушки).
   ===================================================================== */
/** Прямоугольник ячейки атласа [u0, v0, u1, v1] */
export type Rect4 = [number, number, number, number];

/** Четырёхцветная рампа (холодная глубина → холодный → средний → тёплый свет). */
export function rampN(stops: THREE.Color[], L: number, out = _c) {
  const x = clamp01(L) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x));
  return out.copy(stops[i]).lerp(stops[i + 1], x - i);
}

export interface CrownBuf { pos: number[]; nor: number[]; col: number[]; uv: number[]; cr: number[]; idx: number[] }
export const crownBuf = (): CrownBuf => ({ pos: [], nor: [], col: [], uv: [], cr: [], idx: [] });
export function crownGeo(b: CrownBuf): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
  g.setAttribute('aLeafUv', new THREE.Float32BufferAttribute(b.uv, 2));
  g.setAttribute('aCr', new THREE.Float32BufferAttribute(b.cr, 3));
  g.setIndex(b.pos.length / 3 > 65000 ? new THREE.Uint32BufferAttribute(b.idx, 1) : new THREE.Uint16BufferAttribute(b.idx, 1));
  return g;
}

export interface ClusterOpts {
  c: V3; r: number; axis: V3; seed: number; rnd: () => number;
  /** сплюснутость вдоль оси купола (0.6…1) и вытянутость поперёк (≥ 1) */
  squash?: number; stretch?: number;
  /** неровность контура и число «пальцев» (лепестки по кромке) */
  amp?: number; fingers?: number;
  segs: number; rings: number;
  /** веер: число карточек (0 — без веера), сегментов на сторону, длина / ширина в радиусах кластера, свисание, наклон от оси */
  cards: number; cardSegs?: number; cardLen?: number; cardW?: number; droop?: number; tilt?: [number, number];
  domeUv: Rect4; fanUv: Rect4[];
  ao: (p: THREE.Vector3) => number;
  paint: (p: THREE.Vector3, n: THREE.Vector3, ao: number, thin: number) => THREE.Color;
  /** центр всей кроны и доля «общей» нормали (0 — каждая подушка светится как отдельный шар, 1 — крона как один цельный шар):
   *  смешивание убирает эффект «цветной капусты» — свет читается крупными массами, а подушки лишь слегка лепят объём */
  nCenter?: V3; nMix?: number;
}

const _AY = new THREE.Vector3(0, 1, 0), _AX = new THREE.Vector3(1, 0, 0);
/** Добавляет в буфер один кластер. Возвращает число добавленных вершин. */
export function addCluster(b: CrownBuf, o: ClusterOpts) {
  const rnd = o.rnd, TAU = Math.PI * 2, HP = Math.PI / 2, v0n = b.pos.length / 3;
  const C = new THREE.Vector3(o.c[0], o.c[1], o.c[2]), A = new THREE.Vector3(o.axis[0], o.axis[1], o.axis[2]).normalize();
  const T1 = new THREE.Vector3().crossVectors(A, Math.abs(A.y) < 0.9 ? _AY : _AX).normalize(), T2 = new THREE.Vector3().crossVectors(A, T1);
  const sq = o.squash ?? 0.85, st = o.stretch ?? 1.08, amp = o.amp ?? 0.2, th0 = -0.34, phi0 = rnd() * TAU, segs = o.segs, rings = o.rings;
  const nF = o.fingers ?? 0, fa: number[] = [], fk: number[] = [];
  for (let k = 0; k < nF; k++) { fa.push(rnd() * TAU); fk.push(0.4 + rnd() * 0.55); }
  const P = new THREE.Vector3(), N = new THREE.Vector3(), W = new THREE.Vector3(), D = new THREE.Vector3(), Nc = new THREE.Vector3(), Nc2 = new THREE.Vector3();
  const push = (p: THREE.Vector3, u: number, v: number, thin: number) => {
    N.copy(p).sub(C); if (N.lengthSq() < 1e-8) N.copy(A); N.normalize();
    if (o.nCenter && o.nMix) { // общая нормаль кроны: от центра дерева наружу
      Nc2.set(p.x - o.nCenter[0], p.y - o.nCenter[1], p.z - o.nCenter[2]);
      if (Nc2.lengthSq() > 1e-8) { Nc2.normalize(); N.multiplyScalar(1 - o.nMix).addScaledVector(Nc2, o.nMix).normalize(); }
    }
    const ao = o.ao(p), col = o.paint(p, N, ao, thin);
    b.pos.push(p.x, p.y, p.z); b.nor.push(N.x, N.y, N.z); b.col.push(col.r, col.g, col.b); b.uv.push(u, v); b.cr.push(ao, thin, 1 - sstep(0.1, 0.62, 0.5 + 0.5 * N.y - (1 - ao) * 0.35));
    return b.pos.length / 3 - 1;
  };
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), gn = new THREE.Vector3(), cen = new THREE.Vector3();
  /** треугольник; лицевая сторона — наружу от центра кластера (или по hint, если он задан) */
  const tri = (a: number, c: number, d: number, hint?: THREE.Vector3) => {
    const ps = b.pos;
    e1.set(ps[c * 3] - ps[a * 3], ps[c * 3 + 1] - ps[a * 3 + 1], ps[c * 3 + 2] - ps[a * 3 + 2]);
    e2.set(ps[d * 3] - ps[a * 3], ps[d * 3 + 1] - ps[a * 3 + 1], ps[d * 3 + 2] - ps[a * 3 + 2]);
    gn.crossVectors(e1, e2);
    if (hint) { if (gn.dot(hint) < 0) { const t = c; c = d; d = t; } }
    else { cen.set((ps[a * 3] + ps[c * 3] + ps[d * 3]) / 3, (ps[a * 3 + 1] + ps[c * 3 + 1] + ps[d * 3 + 1]) / 3, (ps[a * 3 + 2] + ps[c * 3 + 2] + ps[d * 3 + 2]) / 3).sub(C); if (gn.dot(cen) < 0) { const t = c; c = d; d = t; } }
    b.idx.push(a, c, d);
  };

  // ---- купол ----
  const [u0, v0, u1, v1] = o.domeUv, cu = (u0 + u1) / 2, cv = (v0 + v1) / 2, hu = (u1 - u0) * 0.5 * 0.97, hv = (v1 - v0) * 0.5 * 0.97;
  const rs: number[] = [];
  for (let i = 0; i <= rings; i++) {
    const th = th0 + (HP - th0) * (i / rings), ns = i === rings ? 1 : segs, cth = Math.cos(th), sth = Math.sin(th), rp = (HP - th) / (HP - th0);
    rs.push(b.pos.length / 3);
    const rim = 1 - sstep(th0, 0.95, th);
    for (let j = 0; j < ns; j++) {
      const ph = phi0 + (j / segs) * TAU, x1 = cth * Math.cos(ph), x2 = cth * Math.sin(ph);
      let rho = 1 + amp * 2 * (vnoise3(x1 * 1.9 + o.seed, sth * 1.9, x2 * 1.9 - o.seed) - 0.5) + amp * 1.1 * (vnoise3(x1 * 5.3 - o.seed, sth * 5.3 + 3, x2 * 5.3 + o.seed) - 0.5); // крупные бугры + мелкая «лиственная» неровность
      let fg = 0;
      for (let k = 0; k < nF; k++) { const dd = Math.abs((((ph - fa[k]) % TAU) + 3 * Math.PI) % TAU - Math.PI); fg = Math.max(fg, fk[k] * Math.exp(-(dd * dd) / 0.2)); }
      rho *= 1 + fg * rim * 0.62; // «пальцы» по кромке умереннее: издали они читались как торчащие шипы
      P.copy(C).addScaledVector(T1, x1 * o.r * st * rho).addScaledVector(T2, x2 * o.r * st * rho).addScaledVector(A, sth * o.r * sq * rho);
      push(P, cu + hu * rp * Math.cos(ph), cv + hv * rp * Math.sin(ph), 0.3 + 0.4 * rim);
    }
  }
  for (let i = 0; i < rings; i++) {
    const a0 = rs[i], a1 = rs[i + 1];
    for (let j = 0; j < segs; j++) {
      const j1 = (j + 1) % segs;
      if (i + 1 === rings) tri(a0 + j, a0 + j1, a1);
      else { tri(a0 + j, a0 + j1, a1 + j1); tri(a0 + j, a1 + j1, a1 + j); }
    }
  }

  // ---- веер карточек ----
  const ns = o.cardSegs ?? 2, tl = o.tilt ?? [0.55, 1.4];
  for (let k = 0; k < o.cards; k++) {
    const ph = phi0 + ((k + 0.2 + rnd() * 0.6) / o.cards) * TAU + 0.35, tilt = tl[0] + (tl[1] - tl[0]) * rnd();
    D.copy(A).multiplyScalar(Math.cos(tilt)).addScaledVector(T1, Math.sin(tilt) * Math.cos(ph)).addScaledVector(T2, Math.sin(tilt) * Math.sin(ph)).normalize();
    const Lc = o.r * (o.cardLen ?? 1.5) * (0.85 + 0.3 * rnd()), Wc = o.r * (o.cardW ?? 1.3) * (0.85 + 0.3 * rnd());
    W.crossVectors(D, A); if (W.lengthSq() < 0.05) W.crossVectors(D, T1); W.normalize();
    Nc.crossVectors(W, D).normalize(); if (Nc.y < 0) Nc.negate();
    const [fu0, fv0, fu1, fv1] = o.fanUv[Math.floor(rnd() * o.fanUv.length) % o.fanUv.length], flip = rnd() < 0.5;
    const first = b.pos.length / 3;
    for (let iy = 0; iy <= ns; iy++) for (let ix = 0; ix <= ns; ix++) {
      const fx = ix / ns, fy = iy / ns, s = (fx - 0.5) * Wc * (0.62 + 0.38 * fy), t = fy * Lc; // основание уже, к концу шире
      P.copy(C).addScaledVector(D, o.r * 0.3 + t).addScaledVector(W, s).addScaledVector(Nc, Lc * 0.11 * (1 - (2 * fx - 1) ** 2) * fy);
      P.y -= (o.droop ?? 0.08) * Lc * fy * fy;
      push(P, fu0 + (fu1 - fu0) * (flip ? 1 - fx : fx), fv1 + (fv0 - fv1) * fy, 1);
    }
    for (let iy = 0; iy < ns; iy++) for (let ix = 0; ix < ns; ix++) {
      const a = first + iy * (ns + 1) + ix, c = a + 1, d = a + ns + 1, e = d + 1;
      tri(a, c, e, Nc); tri(a, e, d, Nc);
    }
  }
  return b.pos.length / 3 - v0n;
}
