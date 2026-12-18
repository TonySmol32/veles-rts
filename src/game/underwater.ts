import * as THREE from 'three';
import { rng } from './util';

/* =====================================================================
   Подводная жизнь: водоросли и рыба.

   • Водоросли — одна слитая сетка лент; в вершинном шейдере по ним бежит течение: бегущая волна, у кончиков размах больше, у корня лента стоит.
     У каждой ленты своя фаза, поэтому заросли колышутся не в такт. Растут там, где дно глубже ≈ 0.45 под уровнем воды (кончики всегда под поверхностью).
   • Рыба — ОДИН InstancedMesh: обтекаемое тело с хвостом и плавниками (хвост изгибается в вершинном шейдере), цвет — instanceColor.
     Рыбки мелкие (≈ 0.2–0.35 ед. длиной, крупные карпы-кои до 0.5), ходят стайками; у каждой стайки своя траектория:
     блуждание от точки к точке, эллиптический обход, «восьмёрка». Внутри стайки каждая рыбка держится у своей точки рядом с центром, по-своему покачивается,
     изредка делает рывок в сторону. Мелководье и берег огибаются. Зимой рыба из озёр уходит (подо льдом её не видно), в море — держится глубоко.
   ===================================================================== */
export interface UnderwaterCfg {
  W: number; H: number;
  ponds: { x: number; z: number; r: number }[];
  hAt: (x: number, z: number) => number;
  waterU: { uWTime: { value: number } };
}

const PALETTE: [number, number, number][] = [
  [1.0, 0.42, 0.1],   // оранжевый кои
  [1.0, 0.72, 0.18],  // золотой
  [0.9, 0.2, 0.12],   // красный
  [0.72, 0.8, 0.82],  // серебристая плотва
  [0.5, 0.64, 0.28],  // оливковый окунь
  [0.3, 0.5, 0.78],   // голубая
  [0.95, 0.86, 0.78], // белый кои
  [0.42, 0.34, 0.22], // тёмный карп
  [0.85, 0.5, 0.55],  // розоватый
];

interface School { type: number; hx: number; hz: number; rx: number; rz: number; x: number; z: number; tx: number; tz: number; sp: number; w1: number; w2: number; p1: number; p2: number; next: number; lake: boolean; vx: number; vz: number }
interface Fish { s: School; x: number; z: number; hd: number; sp: number; ox: number; oz: number; wob: number; ph: number; layer: number; size: number; dash: number; dx: number; dz: number; solo: boolean }

function fishGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  const paint = (g: THREE.BufferGeometry, f: (x: number, y: number, z: number) => [number, number, number]) => {
    const p = g.attributes.position as THREE.BufferAttribute, c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { const k = f(p.getX(i), p.getY(i), p.getZ(i)); c[i * 3] = k[0]; c[i * 3 + 1] = k[1]; c[i * 3 + 2] = k[2]; }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g;
  };
  const flat = (g: THREE.BufferGeometry) => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); n.computeVertexNormals(); return n; };
  // тело: капля — голова толще, к хвосту сужается
  const body = new THREE.SphereGeometry(0.5, 12, 8); body.deleteAttribute('uv');
  const bp = body.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < bp.count; i++) {
    const x = bp.getX(i), t = (x + 0.5), tap = x < 0 ? 0.35 + 0.65 * Math.pow(t * 2, 0.8) : 1;
    bp.setXYZ(i, x * 1.0, bp.getY(i) * 0.42 * tap, bp.getZ(i) * 0.26 * tap);
  }
  body.computeVertexNormals();
  parts.push(paint(body, (x, y) => { const back = Math.min(1, Math.max(0, y / 0.17)), belly = Math.min(1, Math.max(0, -y / 0.17)); const k = 0.82 + 0.3 * belly - 0.3 * back + (x > 0.3 ? -0.04 : 0); return [k, k, k]; }));
  const tri = (pts: number[][], col: [number, number, number]) => {
    const g = new THREE.BufferGeometry(); const a: number[] = []; for (const p of pts) a.push(...p);
    g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3)); g.computeVertexNormals(); return paint(g, () => col);
  };
  const fin: [number, number, number] = [1.05, 0.92, 0.8];
  // хвост (раздвоенный, в плоскости XY) и спинной / грудные плавники
  parts.push(tri([[-0.4, 0, 0], [-0.82, 0.24, 0], [-0.68, 0, 0], [-0.4, 0, 0], [-0.68, 0, 0], [-0.82, -0.24, 0]], fin));
  parts.push(tri([[0.12, 0.16, 0], [-0.22, 0.17, 0], [-0.3, 0.38, 0]], fin));
  parts.push(tri([[0.12, -0.04, 0.08], [-0.08, -0.09, 0.2], [-0.12, -0.03, 0.08]], fin));
  parts.push(tri([[0.12, -0.04, -0.08], [-0.12, -0.03, -0.08], [-0.08, -0.09, -0.2]], fin));
  const merged = parts.map(g => flat(g));
  for (const g of merged) g.deleteAttribute('uv');
  let total = 0; for (const g of merged) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3); let o = 0;
  for (const g of merged) {
    pos.set(g.attributes.position.array as Float32Array, o * 3); nor.set(g.attributes.normal.array as Float32Array, o * 3); col.set(g.attributes.color.array as Float32Array, o * 3); o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

export class Underwater {
  group = new THREE.Group();
  private fish: Fish[] = [];
  private schools: School[] = [];
  private fm: THREE.InstancedMesh | null = null;
  private R = rng(4242);
  private d = new THREE.Object3D();

  constructor(private cfg: UnderwaterCfg) {
    this.buildAlgae(); this.buildFish();
  }

  private inMap(x: number, z: number) { return x > 2 && z > 2 && x < this.cfg.W - 2 && z < this.cfg.H - 2; }

  /* ---------- водоросли ---------- */
  private buildAlgae() {
    const { W, H, ponds, hAt } = this.cfg, R = this.R;
    const sites: [number, number][] = [];
    for (const p of ponds) for (let i = 0; i < 34; i++) { const a = R() * 6.283, r = Math.sqrt(R()) * p.r * 0.95; const x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r; if (hAt(x, z) <= -0.42) sites.push([x, z]); }
    let sea = 0;
    for (let i = 0; i < 7000 && sea < 190; i++) { const x = 2 + R() * (W - 4), z = 2 + R() * (H - 4); if (hAt(x, z) <= -0.5) { sites.push([x, z]); sea++; } }
    const pos: number[] = [], col: number[] = [], sway: number[] = [], phs: number[] = [], idx: number[] = [], SEG = 6;
    for (const [sx, sz] of sites) {
      const n = 7 + Math.floor(R() * 7), tone = R(), kind = R(); // kind: 0 — длинные ленты, 1 — густой низкий пучок, 2 — бурые
      for (let s = 0; s < n; s++) {
        const a0 = R() * 6.283, rr = R() * 0.5, bx = sx + Math.cos(a0) * rr, bz = sz + Math.sin(a0) * rr, by = hAt(bx, bz);
        if (!this.inMap(bx, bz)) continue;
        const short = kind > 0.7;
        const len = Math.min((short ? 0.35 + R() * 0.45 : 0.75 + R() * 1.15), -0.3 - by); if (len < 0.18) continue;
        const wd = (short ? 0.1 : 0.13) + R() * 0.11, ya = R() * 3.14, la = R() * 6.283, lean = len * (0.1 + R() * 0.3), ph = R() * 6.283;
        const rx = Math.cos(ya), rz = Math.sin(ya), base = pos.length / 3;
        const g0 = 0.16 + tone * 0.14 + R() * 0.05, brown = kind > 0.88;
        for (let j = 0; j <= SEG; j++) {
          const t = j / SEG, cx = bx + Math.cos(la) * lean * t * t, cz = bz + Math.sin(la) * lean * t * t, cy = by - 0.04 + len * t, hw = wd * 0.5 * (1 - t * 0.8) * (1 + 0.25 * Math.sin(t * 5 + ph));
          for (const sg of [-1, 1]) {
            pos.push(cx + rx * hw * sg, cy, cz + rz * hw * sg); sway.push(t); phs.push(ph);
            if (brown) col.push(0.16 + 0.14 * t, 0.15 + 0.12 * t, 0.04 + 0.03 * t); else col.push(0.07 + 0.12 * t + tone * 0.05, g0 + 0.3 * t, 0.05 + 0.06 * t);
          }
          if (j < SEG) { const q = base + j * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
        }
      }
    }
    if (!idx.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setAttribute('aSway', new THREE.Float32BufferAttribute(sway, 1)); geo.setAttribute('aPh', new THREE.Float32BufferAttribute(phs, 1)); geo.setIndex(idx); geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 }), U = this.cfg.waterU;
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = function (this: THREE.Material, shader: any, renderer: any) {
      prev.call(this, shader, renderer);
      shader.uniforms.uWT = U.uWTime;
      shader.vertexShader = 'attribute float aSway; attribute float aPh; uniform float uWT;\n' + shader.vertexShader.replace('#include <begin_vertex>',
        `#include <begin_vertex>
         { float sw_ = aSway * aSway, ph_ = dot(position.xz, vec2(0.9, 0.55)) * 1.4 - uWT * 1.5 + aPh;
           float s1_ = sin(ph_), s2_ = sin(ph_ * 2.3 + 1.7 + uWT * 0.8);
           transformed.x += (s1_ * 0.22 + s2_ * 0.08) * sw_;
           transformed.z += (cos(ph_ * 0.9 + 0.6) * 0.15 + s2_ * 0.05) * sw_;
           transformed.y -= abs(s1_) * 0.05 * sw_; }`);
    };
    mat.customProgramCacheKey = () => 'algae2';
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, mat); m.receiveShadow = false; m.frustumCulled = false; this.group.add(m);
  }

  /* ---------- рыба ---------- */
  private buildFish() {
    const { W, H, ponds, hAt } = this.cfg, R = this.R;
    const okAt = (x: number, z: number, lim = -0.45) => this.inMap(x, z) && hAt(x, z) <= lim;
    const mkSchool = (lake: boolean, hx: number, hz: number, rx: number, rz: number): School => ({
      type: Math.floor(R() * 3), hx, hz, rx, rz, x: hx, z: hz, tx: hx, tz: hz, sp: lake ? 0.28 + R() * 0.25 : 0.5 + R() * 0.45,
      w1: 0.16 + R() * 0.16, w2: 0.23 + R() * 0.2, p1: R() * 6.283, p2: R() * 6.283, next: 0, lake, vx: 0, vz: 0,
    });
    const addFish = (s: School, n: number, size: [number, number], solo = false) => {
      for (let i = 0; i < n; i++) {
        const a = R() * 6.283, r = (solo ? 0 : 0.18 + R() * 0.55);
        this.fish.push({ s, x: s.x + Math.cos(a) * r, z: s.z + Math.sin(a) * r, hd: R() * 6.283, sp: 0.8 + R() * 0.5, ox: Math.cos(a) * r, oz: Math.sin(a) * r, wob: 0.6 + R() * 1.2, ph: R() * 6.283, layer: R(), size: size[0] + R() * (size[1] - size[0]), dash: 0, dx: 0, dz: 0, solo });
      }
    };
    const placeSchool = (lake: boolean, cx: number, cz: number, rx: number, rz: number, n: number, size: [number, number], solo = false) => {
      const s = mkSchool(lake, cx, cz, rx, rz); this.schools.push(s); addFish(s, n, size, solo);
    };
    for (const p of ponds) {
      // озёро: 2–3 мелкие стайки и 1–2 одиночных карпа-кои — у каждого своя траектория
      for (let k = 0, made = 0; k < 80 && made < 3; k++) {
        const a = R() * 6.283, r = R() * p.r * 0.45, cx = p.x + Math.cos(a) * r, cz = p.z + Math.sin(a) * r, rx = 0.9 + R() * 1.3, rz = 0.8 + R() * 1.1;
        if (okAt(cx, cz) && okAt(cx + rx, cz) && okAt(cx - rx, cz) && okAt(cx, cz + rz) && okAt(cx, cz - rz)) { placeSchool(true, cx, cz, rx, rz, 3 + Math.floor(R() * 4), [0.24, 0.34]); made++; }
      }
      for (let k = 0, made = 0; k < 40 && made < 2; k++) {
        const a = R() * 6.283, r = R() * p.r * 0.35, cx = p.x + Math.cos(a) * r, cz = p.z + Math.sin(a) * r;
        if (okAt(cx, cz)) { placeSchool(true, cx, cz, 1.2 + R(), 1.0 + R() * 0.9, 1, [0.42, 0.55], true); made++; }
      }
    }
    for (let i = 0, seaN = 0; i < 9000 && seaN < 9; i++) {
      const cx = 4 + R() * (W - 8), cz = 4 + R() * (H - 8), rx = 2 + R() * 3, rz = 1.6 + R() * 2.6;
      if (okAt(cx, cz, -0.9) && okAt(cx + rx, cz, -0.5) && okAt(cx - rx, cz, -0.5)) { placeSchool(false, cx, cz, rx, rz, 4 + Math.floor(R() * 5), [0.26, 0.38]); seaN++; }
    }
    if (!this.fish.length) return;
    const geo = fishGeometry(), n = this.fish.length;
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.05, side: THREE.DoubleSide }), U = this.cfg.waterU;
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = function (this: THREE.Material, shader: any, renderer: any) {
      prev.call(this, shader, renderer);
      shader.uniforms.uWT = U.uWTime;
      shader.vertexShader = 'attribute vec2 aFish; uniform float uWT;\n' + shader.vertexShader.replace('#include <begin_vertex>',
        `#include <begin_vertex>
         { float tl_ = clamp(-position.x * 1.15 - 0.05, 0.0, 1.0);
           float w_ = sin(uWT * aFish.y + aFish.x - position.x * 6.0);
           transformed.z += w_ * 0.17 * tl_ * tl_ * 1.6;
           transformed.x *= 1.0 - 0.04 * abs(w_) * tl_; }`);
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += diffuseColor.rgb * 0.32;');
    };
    mat.customProgramCacheKey = () => 'fish2';
    const fm = new THREE.InstancedMesh(geo, mat, n), col = new THREE.Color(), af = new Float32Array(n * 2);
    this.fish.forEach((f, i) => {
      const p = PALETTE[f.solo ? Math.floor(R() * 3) + (R() < 0.5 ? 0 : 6) : Math.floor(R() * PALETTE.length)];
      // стайка — одного вида (чуть разные оттенки), одиночные карпы — яркие
      const sc = f.s.p1 / 6.283, base = f.solo ? p : PALETTE[Math.floor(sc * PALETTE.length) % PALETTE.length], v = 0.88 + R() * 0.24;
      col.setRGB(base[0] * v, base[1] * v, base[2] * v); fm.setColorAt(i, col);
      af[i * 2] = R() * 6.283; af[i * 2 + 1] = 8 + R() * 5;
    });
    geo.setAttribute('aFish', new THREE.InstancedBufferAttribute(af, 2));
    fm.frustumCulled = false; fm.castShadow = false; fm.receiveShadow = false; this.fm = fm; this.group.add(fm);
  }

  /** лёд 0…1: озёрная рыба уходит, морская держится на глубине */
  update(t: number, dt: number, ice: number) {
    const fm = this.fm; if (!fm) return;
    const { hAt } = this.cfg, d = this.d, R = Math.random;
    dt = Math.min(dt, 0.1);
    // центры стаек
    for (const s of this.schools) {
      if (s.type === 1) { s.x = s.hx + Math.cos(t * s.w1 * 0.9 + s.p1) * s.rx; s.z = s.hz + Math.sin(t * s.w1 * 0.9 + s.p1) * s.rz; }
      else if (s.type === 2) { s.x = s.hx + Math.sin(t * s.w1 + s.p1) * s.rx; s.z = s.hz + Math.sin(t * s.w2 + s.p2) * s.rz; }
      else { // блуждание: плавно тянемся к случайной точке в своей области, потом выбираем следующую
        if (t > s.next || Math.hypot(s.tx - s.x, s.tz - s.z) < 0.25) {
          for (let k = 0; k < 8; k++) { const a = R() * 6.283, r = Math.sqrt(R()), x = s.hx + Math.cos(a) * s.rx * 1.2 * r, z = s.hz + Math.sin(a) * s.rz * 1.2 * r; if (hAt(x, z) <= (s.lake ? -0.5 : -0.9)) { s.tx = x; s.tz = z; break; } }
          s.next = t + 5 + R() * 9;
        }
        const dx = s.tx - s.x, dz = s.tz - s.z, dl = Math.hypot(dx, dz) || 1, sp = Math.min(s.sp, dl * 1.5);
        s.vx += (dx / dl * sp - s.vx) * Math.min(1, dt * 1.2); s.vz += (dz / dl * sp - s.vz) * Math.min(1, dt * 1.2);
        s.x += s.vx * dt; s.z += s.vz * dt;
      }
    }
    const lim = (lake: boolean) => lake ? -0.45 : -0.45 - ice * 0.8;
    for (let i = 0; i < this.fish.length; i++) {
      const f = this.fish[i], s = f.s;
      if (s.lake && ice > 0.45) { d.scale.setScalar(0); d.position.set(0, -5, 0); d.updateMatrix(); fm.setMatrixAt(i, d.matrix); continue; }
      // желаемая точка: свой «слот» возле центра стайки, покачивающийся по-своему
      const wob = f.solo ? 0 : 1, wx = Math.sin(t * 0.55 * f.wob + f.ph) * 0.34 * wob, wz = Math.cos(t * 0.47 * f.wob + f.ph * 1.3) * 0.34 * wob;
      let tx = s.x + f.ox + wx, tz = s.z + f.oz + wz;
      if (f.dash > 0) { f.dash -= dt; tx = f.x + f.dx * 2; tz = f.z + f.dz * 2; } else if (R() < dt * 0.06) { const a = R() * 6.283; f.dx = Math.cos(a); f.dz = Math.sin(a); f.dash = 0.35 + R() * 0.3; }
      if (hAt(tx, tz) > lim(s.lake)) { tx = s.hx; tz = s.hz; } // мелко — к центру своей области
      const dx = tx - f.x, dz = tz - f.z, dl = Math.hypot(dx, dz);
      const spMax = (f.dash > 0 ? 1.5 : 0.55 + s.sp * 0.7) * f.sp * (0.7 + 0.3 * Math.min(1, dl * 2));
      const stp = Math.min(dl, spMax * dt * (f.dash > 0 ? 1 : Math.min(1, dl * 2.2 + 0.15)));
      let nx = f.x, nz = f.z;
      if (dl > 1e-4) { nx = f.x + dx / dl * stp; nz = f.z + dz / dl * stp; }
      if (hAt(nx, nz) > lim(s.lake) + 0.05) { nx = f.x; nz = f.z; f.dash = 0; }
      const mvx = nx - f.x, mvz = nz - f.z;
      if (Math.hypot(mvx, mvz) > 1e-4) { const want = Math.atan2(mvz, mvx); let da = want - f.hd; da = Math.atan2(Math.sin(da), Math.cos(da)); f.hd += da * Math.min(1, dt * 6); }
      f.x = nx; f.z = nz;
      const h = hAt(f.x, f.z), y = Math.min(-0.3, Math.max(h + 0.14, -0.38 - f.layer * 0.5 + Math.sin(t * 0.7 + f.ph) * 0.05));
      d.position.set(f.x, y, f.z); d.rotation.set(0, -f.hd, 0); d.scale.setScalar(f.size); d.updateMatrix(); fm.setMatrixAt(i, d.matrix);
    }
    fm.instanceMatrix.needsUpdate = true;
  }
}
