import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { add, boxG, cylG, coneG, sphG, cm, M } from './models';
import { toneColor } from './palette';
import { rng } from './util';

/* =====================================================================
   Древнеславянская весельная ладья (процедурная, без GLB) — берег обучающей карты.

   Корпус клинкерный: семь обшивных поясов внахлёст, верхний — крашеный. Внутри — стенка борта, поднятая над водой палуба
   (воды на борту нет: настил выше ватерлинии и закрывает корпус изнутри), банки, шпангоуты, носовая и кормовая площадки.
   По бортам висят круглые щиты с узорами (коловрат, четверти, зубцы с розеткой, спираль, ромбы, знак Перуна), между ними на планшире
   лежат вёсла — лопастями к воде. На носу — резной конь, на корме — завиток, справа у кормы — рулевое весло, посередине — мачта
   с подтянутым полосатым парусом и вымпелом.

   Система координат: длина вдоль X (нос — в +X), высота — Y, ширина — Z; ватерлиния на высоте LADYA_WATERLINE.
   Все детали по окончании сборки склеиваются по материалам (bake) — вся ладья рисуется десятком вызовов, а не сотнями.
   ===================================================================== */

/** высота ватерлинии в системе координат ладьи: ставьте group.position.y = уровень_воды − LADYA_WATERLINE */
export const LADYA_WATERLINE = 0.62;

const L = 6.2;          // половина длины корпуса
const BEAM = 1.4;       // полуширина по планширю
const DECK = 1.0;       // высота настила
const THICK = 0.09;     // толщина борта
const STRAKES = 7;      // обшивных поясов
const SECT = 52;        // сечений вдоль корпуса

/* ---------- обводы ---------- */
function prof(s: number) {
  const a = Math.abs(s);
  const B = BEAM * Math.pow(Math.max(0.0005, 1 - Math.pow(a, 2.4)), 0.55);          // полуширина на планшире
  const H = 1.85 + 1.5 * Math.pow(a, 3) * (s > 0 ? 1 : 0.85);                       // высота планшира (к носу и корме поднимается)
  const K = 0.12 + 1.0 * Math.pow(a, 3);                                            // высота киля
  return { B, H, K };
}
/** какая доля полуширины на доле высоты u (0 — киль, 1 — планшир) */
const wU = (u: number) => Math.pow(Math.max(0, u), 0.45);
/** внешняя полуширина борта на высоте y в сечении s */
function outerZ(s: number, y: number) {
  const p = prof(s); const u = THREE.MathUtils.clamp((y - p.K) / (p.H - p.K), 0, 1);
  return p.B * wU(u);
}
/** полуширина внутри борта на высоте y (0 — если на такой высоте корпуса нет) */
function innerHalf(s: number, y: number) {
  const p = prof(s);
  if (y <= p.K + 0.02 || y >= p.H) return 0;
  return Math.max(0, outerZ(s, y) - THICK);
}
/** угол развала борта (от вертикали) на высоте y, рад */
function flare(s: number, y: number) {
  const e = 0.05; return Math.atan2(outerZ(s, y + e) - outerZ(s, y - e), 2 * e);
}
/** наклон линии борта в плане (dB/dx) */
function planSlope(s: number, y: number) {
  const e = 0.01; return (outerZ(s + e, y) - outerZ(s - e, y)) / (2 * e * L);
}

/* ---------- буфер для лент корпуса (вершинные цвета) ---------- */
class Buf {
  pos: number[] = []; col: number[] = []; idx: number[] = [];
  /** flip — перевернуть намотку граней: при flatShading + DoubleSide свет считается по лицевой стороне, она должна смотреть наружу */
  strip(a: THREE.Vector3[], b: THREE.Vector3[], ca: THREE.Color, cb: THREE.Color, flip = false) {
    const base = this.pos.length / 3;
    for (let i = 0; i < a.length; i++) {
      this.pos.push(a[i].x, a[i].y, a[i].z); this.col.push(ca.r, ca.g, ca.b);
      this.pos.push(b[i].x, b[i].y, b[i].z); this.col.push(cb.r, cb.g, cb.b);
    }
    for (let i = 0; i < a.length - 1; i++) { const v = base + i * 2; if (flip) this.idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3); else this.idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); }
  }
  mesh(mat: THREE.Material) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setIndex(this.idx); geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; return m;
  }
}
const tone = (hex: number, k = 1) => toneColor(hex).multiplyScalar(k);
const sx = (i: number, n: number) => (i / n) * 2 - 1;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** корпус, борта изнутри, планширь, настил и площадки — всё на вершинных цветах */
function buildHull(): THREE.Mesh {
  const b = new Buf();
  const cA = tone(0x8f5e34, 1.3), cB = tone(0x73492a, 1.3), cTop = tone(0x8a3226, 1.2), cInner = tone(0x6a4526, 1.2), cCap = tone(0x3d2815), cGold = tone(0xe0b04a);
  for (const side of [1, -1]) {
    // наружная обшивка внахлёст: каждый пояс чуть выступает над нижним
    for (let k = 0; k < STRAKES; k++) {
      const lo: THREE.Vector3[] = [], hi: THREE.Vector3[] = [];
      for (let i = 0; i <= SECT; i++) {
        const s = sx(i, SECT), p = prof(s), x = s * L, lap = 0.05 * Math.min(1, p.B / 0.4);
        const u0 = k / STRAKES, u1 = (k + 1) / STRAKES;
        lo.push(V(x, p.K + (p.H - p.K) * u0, side * (p.B * wU(u0) + lap)));
        hi.push(V(x, p.K + (p.H - p.K) * u1, side * (p.B * wU(u1))));
      }
      const base = k === STRAKES - 1 ? cTop : k % 2 ? cB : cA;
      b.strip(lo, hi, base.clone().multiplyScalar(0.74), base, side > 0);
    }
    // золотая планка под верхним поясом
    {
      const lo: THREE.Vector3[] = [], hi: THREE.Vector3[] = [];
      for (let i = 0; i <= SECT; i++) {
        const s = sx(i, SECT), p = prof(s), x = s * L, u = (STRAKES - 1) / STRAKES;
        const y0 = p.K + (p.H - p.K) * u + 0.01, y1 = y0 + 0.07, z = (yy: number) => side * (outerZ(s, yy) + 0.06 * Math.min(1, p.B / 0.4) + 0.006);
        lo.push(V(x, y0, z(y0))); hi.push(V(x, y1, z(y1)));
      }
      b.strip(lo, hi, cGold, cGold, side > 0);
    }
    // борт изнутри: от настила (или киля) до планшира
    {
      const lo: THREE.Vector3[] = [], hi: THREE.Vector3[] = [];
      for (let i = 0; i <= SECT; i++) {
        const s = sx(i, SECT), p = prof(s), x = s * L, yb = Math.max(DECK, p.K + 0.02);
        lo.push(V(x, yb, side * Math.max(0, outerZ(s, yb) - THICK)));
        hi.push(V(x, p.H, side * Math.max(0, p.B - THICK)));
      }
      b.strip(lo, hi, cInner.clone().multiplyScalar(0.8), cInner, side < 0);
    }
    // планширь: верх и наружная кромка
    {
      const a: THREE.Vector3[] = [], c: THREE.Vector3[] = [], d: THREE.Vector3[] = [], e: THREE.Vector3[] = [];
      for (let i = 0; i <= SECT; i++) {
        const s = sx(i, SECT), p = prof(s), x = s * L;
        const zi = Math.max(0, p.B - THICK - 0.01), zo = p.B + 0.05;
        a.push(V(x, p.H + 0.04, side * zi)); c.push(V(x, p.H + 0.04, side * zo));
        d.push(V(x, p.H - 0.07, side * zo)); e.push(V(x, p.H + 0.04, side * zo));
      }
      b.strip(a, c, cCap, cCap, side < 0); b.strip(d, e, cCap.clone().multiplyScalar(0.8), cCap, side > 0);
    }
  }
  // настил: продольные доски двух оттенков
  const deck = (y: number, s0: number, s1: number, n: number, ca: THREE.Color, cb2: THREE.Color) => {
    const M2 = 40;
    for (let j = 0; j < n; j++) {
      const p0: THREE.Vector3[] = [], p1: THREE.Vector3[] = [];
      for (let i = 0; i <= M2; i++) {
        const s = s0 + (s1 - s0) * (i / M2), w = innerHalf(s, y) + 0.01, x = s * L;
        p0.push(V(x, y, -w + (2 * w * j) / n)); p1.push(V(x, y, -w + (2 * w * (j + 1)) / n));
      }
      const c = j % 2 ? cb2 : ca; b.strip(p0, p1, c, c);
    }
  };
  const dA = tone(0xa77a48), dB = tone(0x8d6338);
  deck(DECK, -0.985, 0.985, 9, dA, dB);
  deck(2.05, 0.7, 0.99, 5, dA.clone().multiplyScalar(1.04), dB);   // носовая площадка
  deck(1.85, -0.99, -0.68, 5, dA.clone().multiplyScalar(1.04), dB); // кормовая площадка
  return b.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, side: THREE.DoubleSide, flatShading: true }));
}

/* ---------- трубка переменного сечения (форштевень, завиток, шея коня) ---------- */
function tubeAlong(pts: THREE.Vector3[], rFn: (t: number) => number, mat: THREE.Material, radial = 8, segs = 40): THREE.Mesh {
  const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5);
  const fr = curve.computeFrenetFrames(segs, false);
  const pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, P = curve.getPointAt(t), r = rFn(t);
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2, c = Math.cos(a) * r, s = Math.sin(a) * r;
      pos.push(P.x + fr.normals[i].x * c + fr.binormals[i].x * s, P.y + fr.normals[i].y * c + fr.binormals[i].y * s, P.z + fr.normals[i].z * c + fr.binormals[i].z * s);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
    const a = i * (radial + 1) + j, c = a + radial + 1; idx.push(a, c, a + 1, a + 1, c, c + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; return m;
}

const UP = new THREE.Vector3(0, 1, 0);
/** цилиндр-«верёвка» между двумя точками */
function rod(g: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material, seg = 5) {
  const d = b.clone().sub(a), len = d.length();
  const m = add(g, cylG(r, r, len, seg), mat, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  m.quaternion.setFromUnitVectors(UP, d.normalize()); return m;
}

/* ---------- узоры на щитах ---------- */
type Ctx = CanvasRenderingContext2D;
const CREAM = '#eadfc2', RED = '#b3302a', DRED = '#7d1f1a', GOLD = '#dcb54c', BLUE = '#2d5a86', DBLUE = '#1f3c5c', GREEN = '#3f6a3c', INK = '#1c1a1e';
const SHIELDS: ((c: Ctx) => void)[] = [
  // коловрат: красное поле, восемь загнутых лучей
  c => {
    c.fillStyle = RED; c.fillRect(0, 0, 256, 256);
    c.strokeStyle = CREAM; c.lineWidth = 6; c.beginPath(); c.arc(128, 128, 108, 0, 7); c.stroke();
    c.save(); c.translate(128, 128); c.lineCap = 'round'; c.lineWidth = 12; c.strokeStyle = GOLD;
    for (let k = 0; k < 8; k++) { c.rotate(Math.PI / 4); c.beginPath(); c.moveTo(0, -22); c.quadraticCurveTo(42, -44, 30, -92); c.quadraticCurveTo(28, -100, 46, -98); c.stroke(); }
    c.restore(); c.fillStyle = CREAM; c.beginPath(); c.arc(128, 128, 20, 0, 7); c.fill(); c.fillStyle = DRED; c.beginPath(); c.arc(128, 128, 9, 0, 7); c.fill();
  },
  // четверти: синее и кремовое, красное кольцо в центре
  c => {
    c.fillStyle = CREAM; c.fillRect(0, 0, 256, 256);
    c.fillStyle = BLUE; c.fillRect(0, 0, 128, 128); c.fillRect(128, 128, 128, 128);
    c.strokeStyle = GOLD; c.lineWidth = 10; c.beginPath(); c.arc(128, 128, 112, 0, 7); c.stroke();
    c.fillStyle = RED; c.beginPath(); c.arc(128, 128, 46, 0, 7); c.fill();
    c.strokeStyle = CREAM; c.lineWidth = 6; c.beginPath(); c.arc(128, 128, 30, 0, 7); c.stroke();
    c.fillStyle = GOLD; for (const [x, y] of [[64, 64], [192, 64], [64, 192], [192, 192]]) { c.beginPath(); c.arc(x, y, 9, 0, 7); c.fill(); }
  },
  // зубцы по краю и шестилепестковая розетка
  c => {
    c.fillStyle = DBLUE; c.fillRect(0, 0, 256, 256);
    c.save(); c.translate(128, 128); c.fillStyle = CREAM;
    for (let k = 0; k < 24; k++) { c.rotate(Math.PI / 12); c.beginPath(); c.moveTo(-12, -126); c.lineTo(12, -126); c.lineTo(0, -96); c.fill(); }
    c.restore();
    c.strokeStyle = RED; c.lineWidth = 9; c.beginPath(); c.arc(128, 128, 86, 0, 7); c.stroke();
    c.strokeStyle = GOLD; c.lineWidth = 7;
    for (let k = 0; k < 6; k++) { const a = (k * Math.PI) / 3; c.beginPath(); c.arc(128 + Math.cos(a) * 38, 128 + Math.sin(a) * 38, 38, 0, 7); c.stroke(); }
    c.fillStyle = GOLD; c.beginPath(); c.arc(128, 128, 9, 0, 7); c.fill();
  },
  // золотое поле, красная спираль-«солнце»
  c => {
    c.fillStyle = GOLD; c.fillRect(0, 0, 256, 256);
    c.strokeStyle = DRED; c.lineCap = 'round'; c.lineWidth = 13; c.beginPath();
    for (let t = 0; t <= 1.001; t += 0.01) { const a = t * Math.PI * 6, r = 6 + t * 88, x = 128 + Math.cos(a) * r, y = 128 + Math.sin(a) * r; t === 0 ? c.moveTo(x, y) : c.lineTo(x, y); }
    c.stroke();
    c.fillStyle = DRED; c.save(); c.translate(128, 128);
    for (let k = 0; k < 20; k++) { c.rotate(Math.PI / 10); c.beginPath(); c.arc(0, -114, 6, 0, 7); c.fill(); }
    c.restore();
  },
  // кремовое поле, ромб с точками («засеянное поле»)
  c => {
    c.fillStyle = CREAM; c.fillRect(0, 0, 256, 256);
    const rh = (r: number, col: string) => { c.fillStyle = col; c.beginPath(); c.moveTo(128, 128 - r); c.lineTo(128 + r, 128); c.lineTo(128, 128 + r); c.lineTo(128 - r, 128); c.closePath(); c.fill(); };
    rh(104, INK); rh(94, RED); rh(60, CREAM); rh(40, BLUE); rh(14, GOLD);
    c.fillStyle = RED; for (const [x, y] of [[40, 40], [216, 40], [40, 216], [216, 216]]) { c.beginPath(); c.arc(x, y, 11, 0, 7); c.fill(); }
    c.fillStyle = INK; for (const [x, y] of [[128, 20], [128, 236], [20, 128], [236, 128]]) { c.beginPath(); c.arc(x, y, 6, 0, 7); c.fill(); }
  },
  // тёмное поле, золотой знак Перуна (шесть спиц)
  c => {
    c.fillStyle = INK; c.fillRect(0, 0, 256, 256);
    c.strokeStyle = RED; c.lineWidth = 12; c.beginPath(); c.arc(128, 128, 112, 0, 7); c.stroke();
    c.save(); c.translate(128, 128); c.strokeStyle = GOLD; c.fillStyle = GOLD; c.lineWidth = 12; c.lineCap = 'round';
    for (let k = 0; k < 6; k++) { c.rotate(Math.PI / 3); c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -78); c.stroke(); c.beginPath(); c.arc(0, -86, 9, 0, 7); c.fill(); }
    c.restore();
    c.strokeStyle = GOLD; c.lineWidth = 6; c.beginPath(); c.arc(128, 128, 50, 0, 7); c.stroke();
    c.fillStyle = GREEN; c.beginPath(); c.arc(128, 128, 18, 0, 7); c.fill();
  },
];

let shieldMats: THREE.MeshStandardMaterial[] | null = null;
function getShieldMats() {
  if (shieldMats) return shieldMats;
  shieldMats = SHIELDS.map(draw => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 256;
    const c = cv.getContext('2d')!;
    draw(c);
    // доски щита и затемнение к краю
    c.save(); c.beginPath(); c.arc(128, 128, 128, 0, 7); c.clip();
    c.fillStyle = 'rgba(0,0,0,.16)'; for (let x = 36; x < 256; x += 46) c.fillRect(x, 0, 3, 256);
    const gr = c.createRadialGradient(128, 128, 90, 128, 128, 128); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,.4)');
    c.fillStyle = gr; c.fillRect(0, 0, 256, 256); c.restore();
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return new THREE.MeshStandardMaterial({ map: t, color: new THREE.Color().setRGB(0.8, 0.78, 0.76), roughness: 0.85, metalness: 0.02 });
  });
  return shieldMats;
}
let sailMat: THREE.MeshStandardMaterial | null = null;
function getSailMat() {
  if (sailMat) return sailMat;
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 8;
  const c = cv.getContext('2d')!;
  for (let k = 0; k < 8; k++) { c.fillStyle = k % 2 ? '#e4d8ba' : '#b3302a'; c.fillRect(k * 32, 0, 32, 8); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping;
  sailMat = new THREE.MeshStandardMaterial({ map: t, color: new THREE.Color().setRGB(0.78, 0.76, 0.74), roughness: 0.95, flatShading: true });
  return sailMat;
}

/** склеивает все меши группы по материалам: сотни деталей → несколько вызовов отрисовки */
function bake(root: THREE.Group): THREE.Group {
  root.updateMatrixWorld(true);
  const groups = new Map<THREE.Material, THREE.BufferGeometry[]>();
  root.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    const mat = o.material as THREE.Material, g = o.geometry.clone(); g.applyMatrix4(o.matrixWorld);
    const list = groups.get(mat); if (list) list.push(g); else groups.set(mat, [g]);
  });
  const out = new THREE.Group();
  groups.forEach((geos, mat) => {
    const colored = (mat as THREE.MeshStandardMaterial).vertexColors;
    const names = colored ? ['position', 'normal', 'uv', 'color'] : ['position', 'normal', 'uv'];
    const needFlat = geos.some(g => !g.index);
    const fixed = geos.map(g => {
      for (const n of Object.keys(g.attributes)) if (!names.includes(n)) g.deleteAttribute(n);
      const cnt = g.attributes.position.count;
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(cnt * 2), 2));
      if (colored && !g.attributes.color) g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(cnt * 3).fill(1), 3));
      return needFlat && g.index ? g.toNonIndexed() : g;
    });
    const merged = mergeGeometries(fixed, false);
    if (!merged) return;
    const m = new THREE.Mesh(merged, mat); m.castShadow = true; m.receiveShadow = true; out.add(m);
  });
  return out;
}

/** Ладья: длина ≈ 12.4 + резьба на носу и корме, нос — в +X, ватерлиния — LADYA_WATERLINE. */
export function makeLadya(): THREE.Group {
  const g = new THREE.Group();
  const r = rng(4242);
  g.add(buildHull());

  /* ---- банки и шпангоуты ---- */
  const BENCH = 1.42;
  for (let k = -3; k <= 3; k++) {
    const x = k * 1.4 - 0.05, s = x / L, w = innerHalf(s, BENCH);
    if (w <= 0.1) continue;
    add(g, boxG(0.34, 0.09, w * 2 + 0.05), M.wood, x, BENCH, 0);
    for (const side of [1, -1]) {
      const yc = (DECK + prof(s).H) / 2, hh = prof(s).H - DECK - 0.06;
      add(g, boxG(0.13, hh, 0.09), M.dark, x, yc, side * (innerHalf(s, yc) - 0.01), side * flare(s, yc), 0, 0);
      add(g, boxG(0.2, 0.08, 0.3), M.dark, x, BENCH - 0.12, side * (w - 0.1), 0, 0, 0); // кница под банкой
    }
  }
  // стенки носовой и кормовой площадок
  for (const [s, y] of [[0.7, 2.05], [-0.68, 1.85]] as [number, number][]) add(g, boxG(0.1, y - DECK, innerHalf(s, y) * 2), M.wood, s * L, (DECK + y) / 2, 0);

  /* ---- щиты по бортам ---- */
  const mats = getShieldMats();
  for (let k = 0; k < 9; k++) {
    const x = (k - 4) * 0.98, s = x / L, p = prof(s), y = p.H - 0.42;
    for (const side of [1, -1]) {
      const pivot = new THREE.Group(), tilt = new THREE.Group(), ts = planSlope(s, y);
      pivot.position.set(x, y, side * (outerZ(s, y) + 0.1));
      pivot.rotation.y = side > 0 ? -Math.atan(ts) : Math.PI + Math.atan(ts);
      tilt.rotation.x = flare(s, y); pivot.add(tilt); g.add(pivot);
      add(tilt, new THREE.CircleGeometry(0.4, 20), mats[(k + (side > 0 ? 0 : 3)) % mats.length], 0, 0, 0.032).castShadow = false;
      add(tilt, cylG(0.4, 0.4, 0.05, 20), M.dark, 0, 0, 0, Math.PI / 2, 0, 0);
      add(tilt, new THREE.TorusGeometry(0.4, 0.034, 5, 22), M.iron, 0, 0, 0.012);
      add(tilt, sphG(0.085, 1), M.iron, 0, 0, 0.05).scale.set(1, 1, 0.55);
    }
  }

  /* ---- вёсла: на планшире между щитами, лопастями к воде ---- */
  const bladeMat = cm(0xa8794a, 0.85), tipMat = cm(0xb3302a, 0.85);
  const oarRoot = new THREE.Group(), oarList: OarRig[] = [];
  for (let k = 0; k < 8; k++) {
    const x = (k - 3.5) * 0.98, s = x / L, p = prof(s);
    for (const side of [1, -1]) {
      const ph = p.H + 0.11, LO = 3.1;
      const pitch = Math.asin(THREE.MathUtils.clamp((ph - (LADYA_WATERLINE + 0.06)) / LO, 0, 0.9)) + (r() - 0.5) * 0.06;
      const sweep = -0.04 + (r() - 0.5) * 0.08;
      add(g, boxG(0.16, 0.2, 0.16), M.dark, x, p.H + 0.12, side * (p.B - 0.02)); // уключина
      const yaw = new THREE.Group(); yaw.position.set(x, ph, side * (p.B - 0.02));
      const yaw0 = (side > 0 ? -Math.PI / 2 : Math.PI / 2) + side * sweep;
      yaw.rotation.y = yaw0;
      const pivot = new THREE.Group(); pivot.rotation.z = -pitch; yaw.add(pivot);
      // весло собирается отдельно и склеивается само по себе: его двигает гребля (rowLadya), корпус остаётся одним целым
      const oar = new THREE.Group();
      add(oar, cylG(0.045, 0.05, LO + 1.2, 6), M.wood, (LO - 1.2) / 2, 0, 0, 0, 0, Math.PI / 2);
      add(oar, boxG(1.15, 0.3, 0.045), bladeMat, LO - 0.5, 0, 0);
      add(oar, boxG(0.34, 0.31, 0.05), tipMat, LO - 0.14, 0, 0);
      add(oar, boxG(0.14, 0.09, 0.1), M.dark, -1.15, 0, 0); // рукоять
      pivot.add(bake(oar)); oarRoot.add(yaw);
      oarList.push({ yaw, pivot, yaw0, pitch0: -pitch, side, ph: k * 0.0 });
    }
  }

  /* ---- нос: резной конь ---- */
  const wood = cm(0x5a3320, 0.85);
  const stem: THREE.Vector3[] = [V(6.1, 1.0, 0), V(6.2, 2.1, 0), V(6.42, 3.1, 0), V(6.78, 3.98, 0), V(7.02, 4.74, 0)];
  g.add(tubeAlong(stem, t => 0.25 - 0.07 * t, wood));
  const head = new THREE.Group(); head.position.set(7.02, 4.74, 0); head.rotation.z = -0.62; head.scale.setScalar(1.45); g.add(head);
  add(head, sphG(0.27, 1), wood, 0.16, 0.1, 0).scale.set(1.25, 1, 0.85);           // череп
  add(head, boxG(0.72, 0.27, 0.27), wood, 0.62, -0.02, 0);                        // морда
  add(head, boxG(0.5, 0.13, 0.22), wood, 0.55, -0.2, 0, 0, 0, -0.08);             // челюсть
  add(head, boxG(0.07, 0.31, 0.31), M.gold, 0.4, -0.02, 0);                       // золотая оковка
  add(head, boxG(0.07, 0.32, 0.32), M.gold, 0.88, -0.02, 0);
  for (const sd of [1, -1]) {
    add(head, coneG(0.085, 0.34, 4), wood, -0.02, 0.45, sd * 0.1, 0, 0, 0.35);    // уши
    add(head, sphG(0.055, 1), M.white, 0.3, 0.2, sd * 0.19);                      // глаза
    add(head, sphG(0.03, 0), M.dark, 0.33, 0.2, sd * 0.235);
    add(head, sphG(0.045, 0), M.dark, 0.99, 0.02, sd * 0.09);                     // ноздри
  }
  const neck = new THREE.CatmullRomCurve3(stem, false, 'catmullrom', 0.5);
  for (let i = 0; i < 6; i++) { // грива вдоль шеи
    const P = neck.getPointAt(0.4 + i * 0.1);
    add(g, coneG(0.07, 0.36, 4), M.gold, P.x - 0.2, P.y, 0, 0, 0, 1.25 + i * 0.05);
  }
  add(g, cylG(0.22, 0.22, 0.06, 8), M.gold, 6.34, 2.82, 0, 0, 0, -0.35);          // золотой пояс на стебле
  /* ---- корма: завиток ---- */
  const cx = -6.2, cy = 4.55, sp: THREE.Vector3[] = [];
  for (let t = 0; t <= 1.0001; t += 0.07) { const a = 3.8 - t * Math.PI * 2.3, rr = 0.78 - t * 0.62; sp.push(V(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 0)); }
  const tail: THREE.Vector3[] = [V(-6.1, 1.0, 0), V(-6.2, 2.1, 0), V(-6.45, 3.2, 0)];
  g.add(tubeAlong([...tail, ...sp], t => 0.17 - 0.1 * t, wood, 8, 60));
  add(g, sphG(0.1, 1), M.gold, sp[sp.length - 1].x, sp[sp.length - 1].y, 0);
  add(g, cylG(0.2, 0.2, 0.06, 8), M.gold, -6.28, 2.5, 0, 0, 0, 0.28);

  /* ---- рулевое весло у правого борта кормы ---- */
  {
    const a = V(-5.0, 3.1, 1.12), bpt = V(-4.25, 0.5, 1.72), dir = bpt.clone().sub(a).normalize();
    rod(g, a, bpt, 0.065, M.wood, 6);
    const bl = add(g, boxG(0.07, 1.5, 0.55), bladeMat, bpt.x + dir.x * 0.5, bpt.y + dir.y * 0.5, bpt.z + dir.z * 0.5); bl.quaternion.setFromUnitVectors(UP, dir);
    add(g, boxG(0.2, 0.2, 0.2), M.dark, -4.95, 3.0, 1.1); add(g, boxG(0.5, 0.07, 0.09), M.wood, -5.0, 3.1, 1.12, 0, 0, 0.1); // румпель
    rod(g, V(-5.0, 2.7, 1.04), V(-4.78, 2.7, 1.3), 0.04, M.dark);
  }

  /* ---- мачта, парус, снасти ---- */
  const MX = 1.2, rope = cm(0x8a7550, 0.95);
  add(g, boxG(1.0, 0.18, 0.5), M.dark, MX, 1.1, 0);                                  // степс (подмачтье)
  add(g, cylG(0.1, 0.14, 6.0, 7), M.wood, MX, 4.0, 0);                                // мачта
  add(g, sphG(0.15, 1), M.gold, MX, 7.05, 0);
  add(g, cylG(0.055, 0.055, 5.0, 6), M.wood, MX, 6.2, 0, Math.PI / 2, 0, 0);          // рей
  add(g, cylG(0.25, 0.25, 4.3, 10), getSailMat(), MX, 6.0, 0, Math.PI / 2, 0, 0);     // подтянутый парус
  add(g, cylG(0.28, 0.28, 0.12, 8), M.dark, MX, 6.0, 1.3, Math.PI / 2, 0, 0);
  add(g, cylG(0.28, 0.28, 0.12, 8), M.dark, MX, 6.0, -1.3, Math.PI / 2, 0, 0);
  const pen = new THREE.Shape(); pen.moveTo(0, 0.14); pen.lineTo(1.5, 0.02); pen.lineTo(1.0, -0.06); pen.lineTo(1.7, -0.32); pen.lineTo(0, -0.14);
  const pm = new THREE.Mesh(new THREE.ShapeGeometry(pen), Object.assign(M.cloth.clone(), { side: THREE.DoubleSide }));
  pm.position.set(MX + 0.08, 6.82, 0); pm.rotation.y = -0.12; pm.castShadow = true; g.add(pm);
  for (const side of [1, -1]) for (const dx of [-0.35, 0.3]) {
    const s = (MX + dx) / L, p = prof(s); // ванты к бортам
    rod(g, V(MX, 5.7, 0), V(MX + dx * 2.2, p.H + 0.05, side * (p.B - 0.04)), 0.022, rope, 4);
  }
  rod(g, V(MX, 6.9, 0), V(6.9, 4.3, 0), 0.022, rope, 4);                              // штаги к носу и корме
  rod(g, V(MX, 6.9, 0), V(-6.5, 4.0, 0), 0.022, rope, 4);

  /* ---- груз: чисто, без воды на борту ---- */
  add(g, boxG(0.85, 0.55, 0.7), M.plank, -2.7, DECK + 0.28, 0.3, 0, 0.25, 0);
  add(g, boxG(0.6, 0.4, 0.55), M.plank, -2.55, DECK + 0.75, 0.3, 0, 0.5, 0);
  add(g, cylG(0.3, 0.27, 0.62, 9), M.wood, -3.5, DECK + 0.31, -0.45);
  add(g, cylG(0.31, 0.31, 0.05, 9), M.iron, -3.5, DECK + 0.18, -0.45); add(g, cylG(0.31, 0.31, 0.05, 9), M.iron, -3.5, DECK + 0.44, -0.45);
  add(g, boxG(0.7, 0.45, 0.9), cm(0x8a7a5a, 0.95), 2.9, DECK + 0.23, -0.35, 0, -0.4, 0);
  for (const [x, z] of [[3.5, 0.4], [-1.6, -0.5]]) add(g, sphG(0.3, 1), cm(0xb9a67a, 0.95), x, DECK + 0.2, z).scale.set(1, 0.8, 0.85);
  add(g, new THREE.TorusGeometry(0.26, 0.07, 5, 14), rope, 0.0, DECK + 0.08, 0.45, Math.PI / 2, 0, 0); // бухта каната
  add(g, new THREE.TorusGeometry(0.17, 0.065, 5, 12), rope, 0.0, DECK + 0.15, 0.45, Math.PI / 2, 0, 0);
  // якорь на носовой площадке
  add(g, boxG(0.1, 0.8, 0.1), M.iron, 5.2, 2.5, -0.4, 0, 0, 0.5); add(g, boxG(0.7, 0.09, 0.09), M.iron, 5.2, 2.2, -0.4, 0, 0, 0.5);

  const out = bake(g);
  out.add(oarRoot); out.userData.oars = oarList; out.userData.rowAmp = 0;
  return out;
}

/** одно весло ладьи: yaw — поворот в плане (взмах), pivot — наклон (лопасть в воде / над водой) */
export interface OarRig { yaw: THREE.Group; pivot: THREE.Group; yaw0: number; pitch0: number; side: number; ph: number }
/** Гребля: все вёсла работают в такт — лопасти уходят в воду, идёт гребок назад, потом лопасти поднимаются и возвращаются вперёд.
 *  rowing = false — вёсла плавно возвращаются в покой (на планшир). t — время, с. */
export function rowLadya(ship: THREE.Object3D, t: number, rowing: boolean) {
  const oars = ship.userData.oars as OarRig[] | undefined; if (!oars) return;
  const target = rowing ? 1 : 0;
  const amp = ship.userData.rowAmp = (ship.userData.rowAmp ?? 0) + (target - (ship.userData.rowAmp ?? 0)) * 0.08;
  if (amp < 0.002 && !rowing) { if (ship.userData.rowAmp !== 0) { ship.userData.rowAmp = 0; for (const o of oars) { o.yaw.rotation.y = o.yaw0; o.pivot.rotation.z = o.pitch0; } } return; }
  const ph = t * 3.4; // около 0,55 гребка в секунду
  const sw = Math.sin(ph), lift = Math.max(0, Math.cos(ph)); // cos > 0 — лопасти возвращаются вперёд над водой
  for (const o of oars) {
    o.yaw.rotation.y = o.yaw0 + o.side * sw * 0.5 * amp;
    o.pivot.rotation.z = o.pitch0 + lift * 0.3 * amp;
  }
}
