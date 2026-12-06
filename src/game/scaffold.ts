import * as THREE from 'three';

/* =====================================================================
   СТРОИТЕЛЬНЫЕ ЛЕСА — по-древнерусски.

   Никакого металла и «трубных» лесов: тонкие свежесрубленные жерди, вкопанные в землю,
   перекладины-«лежни», притянутые к стойкам лыковой обвязкой, настилы из тёсаных досок,
   косые подпорки, лестница-стремянка с перекладинами, «журавль» с бадьёй для подъёма брёвен
   и поленница с досками у подножия.

   Анимация: userData.setAssembly(t), t = 0..1.
   Стойки врастают в землю, лежни и подпорки тянутся вдоль своей оси, доски и обвязка «опускаются» на место.
   Разборка — это та же функция в обратную сторону (доски снимаются первыми, стойки уходят последними).
   ===================================================================== */

const mat = (color: number, rough = 0.95) => new THREE.MeshStandardMaterial({ color, roughness: rough, flatShading: true });
const M_POLE = mat(0xa0703f), M_POLE_D = mat(0x7d5533), M_BOARD = mat(0xcfa96f, 0.9), M_BOARD_D = mat(0xb08a55, 0.9), M_ROPE = mat(0xc9b07a, 1), M_BARK = mat(0x8a6a44);

const geos = new Map<string, THREE.BufferGeometry>();
/** жердь: основание в начале координат, растёт вдоль +Y */
function cyl(r: number, len: number, seg = 6) {
  const k = `c${r}|${len.toFixed(2)}|${seg}`; let g = geos.get(k);
  if (!g) { g = new THREE.CylinderGeometry(r * 0.88, r, len, seg).translate(0, len / 2, 0); geos.set(k, g); }
  return g;
}
function box(x: number, y: number, z: number) {
  const k = `b${x.toFixed(2)}|${y.toFixed(2)}|${z.toFixed(2)}`; let g = geos.get(k);
  if (!g) { g = new THREE.BoxGeometry(x, y, z); geos.set(k, g); }
  return g;
}

type Mode = 'grow' | 'pop';
interface Part { n: THREE.Object3D; k0: number; k1: number; mode: Mode; y: number }
const UP = new THREE.Vector3(0, 1, 0), _d = new THREE.Vector3();

/** леса вокруг здания; w, d — габарит основания, h — высота здания */
export function makeScaffold(w: number, d: number, h: number): THREE.Group {
  const g = new THREE.Group(), parts: Part[] = [];
  const reg = (n: THREE.Object3D, mode: Mode, k0: number, k1: number) => { g.add(n); parts.push({ n, k0, k1, mode, y: n.position.y }); return n; };
  const mesh = (geom: THREE.BufferGeometry, m: THREE.Material, shadow = true) => { const o = new THREE.Mesh(geom, m); o.castShadow = shadow; o.receiveShadow = true; return o; };
  /** жердь от точки a до точки b — растёт вдоль собственной оси */
  const pole = (a: number[], b: number[], r: number, m: THREE.Material, k0: number, k1: number) => {
    _d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); const L = _d.length();
    const o = mesh(cyl(r, L), m); o.position.set(a[0], a[1], a[2]); o.quaternion.setFromUnitVectors(UP, _d.normalize());
    return reg(o, 'grow', k0, k1);
  };
  const board = (x: number, y: number, z: number, len: number, wid: number, ry: number, m: THREE.Material, k0: number, k1: number) => {
    const o = mesh(box(len, 0.055, wid), m); o.position.set(x, y, z); o.rotation.y = ry; return reg(o, 'pop', k0, k1);
  };
  const rope = (x: number, y: number, z: number, k: number) => { const o = mesh(box(0.17, 0.09, 0.17), M_ROPE, false); o.position.set(x, y, z); return reg(o, 'pop', k, k + 0.06); };

  const hw = (w / 2) * 1.1 + 0.3, hd = (d / 2) * 1.1 + 0.3;
  const nx = Math.max(1, Math.round((2 * hw) / 2.6)), nz = Math.max(1, Math.round((2 * hd) / 2.6));
  const xs = Array.from({ length: nx + 1 }, (_, i) => -hw + (2 * hw * i) / nx);
  const zs = Array.from({ length: nz + 1 }, (_, i) => -hd + (2 * hd * i) / nz);
  // стойки по периметру в порядке обхода (кольцо замкнуто)
  const ring: number[][] = [];
  for (const x of xs) ring.push([x, -hd]);
  for (let j = 1; j <= nz; j++) ring.push([hw, zs[j]]);
  for (let i = nx - 1; i >= 0; i--) ring.push([xs[i], hd]);
  for (let j = nz - 1; j >= 1; j--) ring.push([-hw, zs[j]]);
  const N = ring.length;

  const L = Math.max(2, Math.min(4, Math.floor((h - 0.2) / 0.95)));
  const ly = (l: number) => 0.8 + 0.95 * l;
  const top = ly(L - 1) + 1.05, Hpost = Math.max(h + 0.35, top);

  // 1) стойки — жерди, вкопанные в землю
  ring.forEach(([x, z], i) => {
    const k0 = 0.02 + i * 0.012, hh = Hpost + ((i * 37) % 7) / 7 * 0.35;
    pole([x, -0.1, z], [x, hh, z], 0.062, i % 2 ? M_POLE : M_POLE_D, k0, k0 + 0.2);
  });

  // 2) ярусы: лежни, настил, обвязка, перила
  for (let l = 0; l < L; l++) {
    const t0 = 0.3 + l * 0.15, y = ly(l);
    for (let i = 0; i < N; i++) {
      const a = ring[i], b = ring[(i + 1) % N], f = i / N;
      pole([a[0], y - 0.07, a[1]], [b[0], y - 0.07, b[1]], 0.055, M_POLE, t0 + f * 0.08, t0 + f * 0.08 + 0.07);
      // настил — тёсаная доска вдоль звена, чуть смещена внутрь
      const alongX = Math.abs(b[1] - a[1]) < 1e-6, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      const ox = alongX ? 0 : (mx > 0 ? -0.28 : 0.28), oz = alongX ? (mz > 0 ? -0.28 : 0.28) : 0;
      board(mx + ox, y + 0.01, mz + oz, len * 0.96, 0.5, alongX ? 0 : Math.PI / 2, (i + l) % 2 ? M_BOARD : M_BOARD_D, t0 + 0.1 + f * 0.06, t0 + 0.17 + f * 0.06);
      // перила — на двух верхних ярусах
      if (l >= L - 2) pole([a[0], y + 0.85, a[1]], [b[0], y + 0.85, b[1]], 0.04, M_POLE_D, t0 + 0.12 + f * 0.05, t0 + 0.19 + f * 0.05);
      // косая подпорка между ярусами через звено
      if (l < L - 1 && i % 2 === 0) {
        const up = l % 2 === 0;
        pole([up ? a[0] : b[0], y - 0.07, up ? a[1] : b[1]], [up ? b[0] : a[0], ly(l + 1) - 0.07, up ? b[1] : a[1]], 0.04, M_POLE_D, t0 + 0.14 + f * 0.04, t0 + 0.22 + f * 0.04);
      }
    }
    // лыковая обвязка в узлах «стойка — лежень»
    ring.forEach(([x, z]) => rope(x, y - 0.07, z, t0 + 0.06));
  }

  // 3) лестница-стремянка спереди (жерди с перекладинами)
  {
    const xl = -hw * 0.35, bot = [xl, 0.05, hd + 0.8], tp = [xl, ly(L - 1) + 0.55, hd + 0.05];
    pole([bot[0] - 0.23, bot[1], bot[2]], [tp[0] - 0.23, tp[1], tp[2]], 0.045, M_POLE_D, 0.74, 0.84);
    pole([bot[0] + 0.23, bot[1], bot[2]], [tp[0] + 0.23, tp[1], tp[2]], 0.045, M_POLE_D, 0.74, 0.84);
    const len = Math.hypot(tp[1] - bot[1], tp[2] - bot[2]), n = Math.max(4, Math.floor(len / 0.34));
    for (let i = 1; i <= n; i++) {
      const t = i / (n + 1), y = bot[1] + (tp[1] - bot[1]) * t, z = bot[2] + (tp[2] - bot[2]) * t, k = 0.8 + i * 0.006;
      pole([xl - 0.23, y, z], [xl + 0.23, y, z], 0.03, M_BOARD_D, k, k + 0.05);
    }
  }

  // 4) «журавль» с бадьёй — поднимать брёвна на верхний ярус
  {
    const bx = hw, bz = hd, by = Hpost - 0.2, ex = bx + 1.0, ey = by + 0.35, ez = bz + 0.55;
    pole([bx, by, bz], [ex, ey, ez], 0.045, M_POLE, 0.84, 0.92);
    pole([ex, ey, ez], [ex, ey - 1.15, ez], 0.012, M_ROPE, 0.9, 0.96);
    const bundle = mesh(box(0.34, 0.2, 0.3), M_BOARD_D); bundle.position.set(ex, ey - 1.25, ez); reg(bundle, 'pop', 0.93, 1);
  }

  // 5) поленница и стопка досок у подножия
  {
    const px = -hw - 0.95, pz = hd - 0.3;
    for (let r = 0; r < 3; r++) pole([px - 0.6, 0.09, pz + (r - 1) * 0.2], [px + 0.6, 0.09, pz + (r - 1) * 0.2], 0.09, M_BARK, 0.82 + r * 0.02, 0.9 + r * 0.02);
    for (let r = 0; r < 2; r++) pole([px - 0.6, 0.26, pz + (r - 0.5) * 0.2], [px + 0.6, 0.26, pz + (r - 0.5) * 0.2], 0.09, M_BARK, 0.9 + r * 0.02, 0.96 + r * 0.02);
    const stack = mesh(box(0.95, 0.22, 0.38), M_BOARD); stack.position.set(hw + 0.7, 0.11, hd - 1.0); reg(stack, 'pop', 0.9, 0.98);
  }

  const set = (t: number) => {
    for (const p of parts) {
      const q = Math.min(1, Math.max(0, (t - p.k0) / (p.k1 - p.k0)));
      if (q <= 0.001) { p.n.visible = false; continue; }
      p.n.visible = true;
      if (p.mode === 'grow') p.n.scale.y = 1 - Math.pow(1 - q, 3);
      else {
        const e = 1 + 2.70158 * Math.pow(q - 1, 3) + 1.70158 * Math.pow(q - 1, 2);
        p.n.scale.setScalar(Math.max(0.001, e)); p.n.position.y = p.y + (1 - q) * 0.5;
      }
    }
  };
  set(0);
  g.userData.setAssembly = set;
  return g;
}

/** пустые леса — для частокола и ворот (строятся за секунды, им леса не нужны) */
export function emptyScaffold(): THREE.Group {
  const g = new THREE.Group(); g.visible = false; g.userData.setAssembly = () => {}; return g;
}
