import * as THREE from 'three';

/* =====================================================================
   Фигуры выделения. Жители, звери и прочие — круг (как раньше), а военные юниты выделяются своей минималистичной фигурой —
   по ней сразу видно, кто в отряде:
     ополченец — скруглённый квадрат (щит), копейщик — треугольник (наконечник), лучник — ромб (стрела),
     мечник — крест (гарда меча), богатырь — звезда, княжий дружинник — геральдический щит.
   Фигура — тонкая линия постоянной толщины, лежит на земле и повёрнута так, чтобы «верх» фигуры всегда смотрел вверх по экрану.
   ===================================================================== */
export type SelShape = 'circle' | 'square' | 'triangle' | 'diamond' | 'cross' | 'star' | 'shield';

export const SHAPE_OF: Record<string, SelShape> = {
  militia: 'square', spearman: 'triangle', archer: 'diamond', swordsman: 'cross', bogatyr: 'star', druzhinnik: 'shield',
  // разбойники — «родня» по роду войск, чтобы по фигуре читалась и вражеская рать
  bandit: 'square', banditarcher: 'diamond', ataman: 'star',
};

type P = [number, number];
const T = 0.15; // толщина линии

/** вершины контура против часовой стрелки (x вправо, y — «вверх по экрану») */
function outline(shape: Exclude<SelShape, 'circle'>): P[] {
  const pts: P[] = [];
  switch (shape) {
    case 'square': { // скруглённый квадрат
      const h = 0.66, r = 0.22;
      for (const [cx, cy, a0] of [[h - r, h - r, 0], [-(h - r), h - r, 90], [-(h - r), -(h - r), 180], [h - r, -(h - r), 270]] as [number, number, number][])
        for (let k = 0; k <= 5; k++) { const a = ((a0 + (k / 5) * 90) * Math.PI) / 180; pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
      break;
    }
    case 'triangle': { const R = 0.98; for (const a of [90, 210, 330]) pts.push([Math.cos((a * Math.PI) / 180) * R, Math.sin((a * Math.PI) / 180) * R - 0.12]); break; }
    case 'diamond': pts.push([0.7, 0], [0, 1.0], [-0.7, 0], [0, -1.0]); break;
    case 'cross': { const L = 0.95, w = 0.24; pts.push([w, -L], [w, -w], [L, -w], [L, w], [w, w], [w, L], [-w, L], [-w, w], [-L, w], [-L, -w], [-w, -w], [-w, -L]); break; }
    case 'star': { for (let k = 0; k < 10; k++) { const a = Math.PI / 2 + (k * Math.PI) / 5, r = k % 2 ? 0.46 : 1.02; pts.push([Math.cos(a) * r, Math.sin(a) * r - 0.04]); } break; }
    case 'shield': { // плоский верх, выпуклые бока и острый низ
      const w = 0.72, top = 0.8, N = 7;
      pts.push([0, -1.0]);
      for (let k = 1; k <= N; k++) { const t = k / N; pts.push([w * (1 - Math.pow(1 - t, 1.8)), -1.0 + t * 1.05]); }
      pts.push([w, top], [-w, top]);
      for (let k = N; k >= 1; k--) { const t = k / N; pts.push([-w * (1 - Math.pow(1 - t, 1.8)), -1.0 + t * 1.05]); }
      break;
    }
  }
  // против часовой
  let area = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; area += a[0] * b[1] - b[0] * a[1]; }
  return area < 0 ? pts.reverse() : pts;
}

/** лента постоянной толщины вокруг замкнутого контура (острые углы — со срезанным «шипом») */
function strip(pts: P[]): THREE.BufferGeometry {
  const n = pts.length, pos: number[] = [], idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p = pts[i], p1 = pts[(i + 1) % n];
    const e0 = [p[0] - p0[0], p[1] - p0[1]], e1 = [p1[0] - p[0], p1[1] - p[1]];
    const l0 = Math.hypot(e0[0], e0[1]) || 1, l1 = Math.hypot(e1[0], e1[1]) || 1;
    const n0 = [e0[1] / l0, -e0[0] / l0], n1 = [e1[1] / l1, -e1[0] / l1]; // наружу (контур против часовой)
    let bx = n0[0] + n1[0], by = n0[1] + n1[1]; const bl = Math.hypot(bx, by) || 1; bx /= bl; by /= bl;
    const m = Math.min(2.1, 1 / Math.max(0.45, bx * n1[0] + by * n1[1])), o = (T / 2) * m;
    pos.push(p[0] + bx * o, 0, p[1] + by * o, p[0] - bx * o, 0, p[1] - by * o);
  }
  for (let i = 0; i < n; i++) { const a = i * 2, b = ((i + 1) % n) * 2; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(n * 2).fill(0).flatMap(() => [0, 1, 0]), 3));
  return g;
}

/** Инстанс-меши фигур выделения (по одному на фигуру); круг рисует Input сам. */
export class SelShapes {
  private meshes = new Map<SelShape, THREE.InstancedMesh>(); private counts = new Map<SelShape, number>();
  constructor(scene: THREE.Scene, private cap = 160) {
    const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide });
    for (const sh of ['square', 'triangle', 'diamond', 'cross', 'star', 'shield'] as const) {
      const m = new THREE.InstancedMesh(strip(outline(sh)), mat, cap);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3); m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      m.renderOrder = 6; m.frustumCulled = false; m.count = 0; scene.add(m);
      this.meshes.set(sh, m); this.counts.set(sh, 0);
    }
  }
  begin() { for (const k of this.counts.keys()) this.counts.set(k, 0); }
  add(shape: SelShape, matrix: THREE.Matrix4, color: THREE.Color) {
    const m = this.meshes.get(shape); if (!m) return;
    const k = this.counts.get(shape)!; if (k >= this.cap) return;
    m.setMatrixAt(k, matrix); m.setColorAt(k, color); this.counts.set(shape, k + 1);
  }
  end() {
    for (const [sh, m] of this.meshes) {
      const k = this.counts.get(sh)!; if (k === m.count && k === 0) continue;
      m.count = k;
      for (const at of [m.instanceMatrix, m.instanceColor!]) { at.clearUpdateRanges(); if (k > 0) at.addUpdateRange(0, k * at.itemSize); at.needsUpdate = true; }
    }
  }
}
