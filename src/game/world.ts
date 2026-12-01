import * as THREE from 'three';
import { ZONES } from './defs';
import { clamp, dist, fbm, lerp, rng, smooth } from './util';
import {
  add, boxG, cylG, sphG, coneG, M, cm, pineFoliageGeo, pineTrunkGeo, broadFoliageGeo, broadTrunkGeo, deadTrunkGeo, rockGeo, makeStoneNode, makeBush, prismG,
} from './models';

export const W = 160, H = 110, CS = 2, GW = 80, GH = 55;

/* ---------- туман войны: патч шейдеров всех материалов ---------- */
const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
white.needsUpdate = true;
export const fogU = { fogTex: { value: white as THREE.Texture }, fogSize: { value: new THREE.Vector2(W, H) } };
export function installFogPatch() {
  (THREE.Material.prototype as any).onBeforeCompile = function (shader: any) {
    shader.uniforms.fogTex = fogU.fogTex;
    shader.uniforms.fogSize = fogU.fogSize;
    shader.vertexShader = 'varying vec3 vWPos;\n' + shader.vertexShader.replace('#include <project_vertex>',
      `#include <project_vertex>
       vec4 _wp = vec4(transformed, 1.0);
       #ifdef USE_INSTANCING
       _wp = instanceMatrix * _wp;
       #endif
       vWPos = (modelMatrix * _wp).xyz;`);
    shader.fragmentShader = 'uniform sampler2D fogTex; uniform vec2 fogSize; varying vec3 vWPos;\n' + shader.fragmentShader.replace('#include <dithering_fragment>',
      `#include <dithering_fragment>
       float _f = texture2D(fogTex, vec2(vWPos.x / fogSize.x, vWPos.z / fogSize.y)).r;
       gl_FragColor.rgb *= _f;`);
  };
}

export class Fog {
  explored = new Uint8Array(GW * GH);
  visible = new Uint8Array(GW * GH);
  data = new Uint8Array(GW * GH * 4);
  tex: THREE.DataTexture;
  constructor() {
    this.tex = new THREE.DataTexture(this.data, GW, GH, THREE.RGBAFormat);
    this.tex.magFilter = THREE.LinearFilter; this.tex.minFilter = THREE.LinearFilter;
    this.tex.wrapS = this.tex.wrapT = THREE.ClampToEdgeWrapping;
    this.refresh();
  }
  refresh() {
    for (let i = 0; i < GW * GH; i++) {
      const v = this.visible[i] ? 255 : this.explored[i] ? 120 : 5;
      this.data[i * 4] = v; this.data[i * 4 + 1] = v; this.data[i * 4 + 2] = v; this.data[i * 4 + 3] = 255;
    }
    this.tex.needsUpdate = true;
  }
}

export interface Tree { x: number; z: number; y: number; s: number; rot: number; kind: 'pine' | 'broad' | 'dead'; amt: number; max: number; zone: number; idx: number; variant: number; prot: boolean; }
export interface RNode { id: number; kind: 'stone' | 'iron'; x: number; z: number; amt: number; max: number; zone: number; group: THREE.Group; r: number; }

const SEASON_TINT: [number, number, number, number, number, number, number][] = [
  [1.04, 1.1, 0.92, 0.6, 0.85, 0.3, 0.0], // весна
  [1, 1, 1, 0.6, 0.85, 0.3, 0.0], // лето
  [1.0, 0.92, 0.8, 0.72, 0.46, 0.14, 0.5], // осень
  [1, 1, 1, 0.9, 0.94, 1.0, 0.82], // зима
];

export class World {
  hv = new Float32Array((W + 1) * (H + 1));
  zoneGrid = new Uint8Array(GW * GH);
  landGrid = new Uint8Array(GW * GH);
  block = new Uint8Array(GW * GH);
  neighbors: Set<number>[] = ZONES.map(() => new Set<number>());
  zoneCells: number[][] = ZONES.map(() => []);
  trees: Tree[] = [];
  nodes: RNode[] = [];
  treeBuckets = new Map<number, Tree[]>();
  baseColors!: Float32Array;
  terrain!: THREE.Mesh;
  water!: THREE.Mesh;
  waterMat!: THREE.MeshStandardMaterial;
  waterTex!: THREE.CanvasTexture;
  scene: THREE.Scene;
  fog = new Fog();
  forest!: { meshes: Record<string, THREE.InstancedMesh>; };
  borderMesh!: THREE.Mesh;
  borderSegs: [number, number][] = [];
  props = new THREE.Group();
  specials: Record<string, THREE.Object3D> = {};
  anim: ((t: number) => void)[] = [];
  wisps: THREE.Mesh[] = [];
  ripples: THREE.Mesh[] = [];
  flats = [
    { x: 40, z: 62, r: 22, h: 1.0 }, { x: 116, z: 20, r: 11, h: 1.2 }, { x: 114, z: 56, r: 9, h: 1.0 }, { x: 146, z: 62, r: 10, h: 1.7 },
    { x: 92, z: 86, r: 7, h: 0.9 }, { x: 94, z: 16, r: 6, h: 1.4 }, { x: 38, z: 24, r: 10, h: 0.9 },
  ];
  ponds = [{ x: 114, z: 99, r: 4.5 }, { x: 129, z: 86, r: 3.6 }, { x: 28, z: 32, r: 4.6 }];
  hSeed = 3;
  flowersMesh!: THREE.InstancedMesh;
  protGrove = { x: 114, z: 56, r: 9 };

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.genHeights();
    this.genZones();
    this.buildTerrain();
    this.buildWater();
    this.genTrees();
    this.genNodes();
    this.genDecor();
    this.genSpecials();
    this.buildBorders();
    scene.add(this.props);
  }

  landMetric(x: number, z: number) {
    const ex = (x - 80) / 82, ez = (z - 55) / 57;
    const r = Math.sqrt(ex * ex + ez * ez) + (fbm(x * 0.05, z * 0.05, 11) - 0.5) * 0.2;
    let L = (1 - r) * 55;
    for (const p of this.ponds) L = Math.min(L, dist(x, z, p.x, p.z) - p.r + (fbm(x * 0.2, z * 0.2, 4) - 0.5) * 1.5);
    return L;
  }
  rawHeight(x: number, z: number) {
    let h = 0.6 + fbm(x * 0.035, z * 0.035, this.hSeed) * 2.4 + fbm(x * 0.12, z * 0.12, 8) * 0.5;
    // горы в железной зоне
    const dm = dist(x, z, 82, 24);
    h += smooth(28, 6, dm) * (1.6 + fbm(x * 0.09, z * 0.09, 21) * 3.4);
    h += smooth(14, 2, dist(x, z, 146, 62)) * 0.6;
    for (const f of this.flats) { const t = smooth(f.r, f.r * 0.45, dist(x, z, f.x, f.z)); h = lerp(h, f.h + (fbm(x * 0.2, z * 0.2, 2) - 0.5) * 0.15, t); }
    const L = this.landMetric(x, z);
    const t = smooth(0, 6, L);
    return lerp(-1.5, h, t);
  }
  genHeights() {
    for (let j = 0; j <= H; j++) for (let i = 0; i <= W; i++) this.hv[j * (W + 1) + i] = this.rawHeight(i, j);
  }
  heightAt(x: number, z: number) {
    x = clamp(x, 0, W - 0.001); z = clamp(z, 0, H - 0.001);
    const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j, s = W + 1;
    const a = this.hv[j * s + i], b = this.hv[j * s + i + 1], c = this.hv[(j + 1) * s + i], d = this.hv[(j + 1) * s + i + 1];
    return lerp(lerp(a, b, fx), lerp(c, d, fx), fz);
  }
  isWater(x: number, z: number) { return this.heightAt(x, z) < 0.05; }
  zoneMetric(x: number, z: number, out: number[]) {
    const warp = (fbm(x * 0.06, z * 0.06, 5) - 0.5) * 14;
    for (let i = 0; i < ZONES.length; i++) out[i] = dist(x, z, ZONES[i].cx, ZONES[i].cz) / ZONES[i].weight + warp * (i % 2 ? 1 : 0.7);
  }
  genZones() {
    const m: number[] = [];
    for (let cz = 0; cz < GH; cz++) for (let cx = 0; cx < GW; cx++) {
      const x = (cx + 0.5) * CS, z = (cz + 0.5) * CS;
      this.zoneMetric(x, z, m);
      let best = 0; for (let i = 1; i < m.length; i++) if (m[i] < m[best]) best = i;
      const idx = cz * GW + cx;
      this.zoneGrid[idx] = best;
      const land = this.heightAt(x, z) > 0.12 ? 1 : 0;
      this.landGrid[idx] = land;
      this.block[idx] = land ? 0 : 1;
      if (land) this.zoneCells[best].push(idx);
    }
    for (let cz = 0; cz < GH; cz++) for (let cx = 0; cx < GW; cx++) {
      const a = this.zoneGrid[cz * GW + cx];
      for (const [dx, dz] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
        const nx = cx + dx, nz = cz + dz;
        if (nx >= GW || nz >= GH || nz < 0) continue;
        const b = this.zoneGrid[nz * GW + nx];
        if (a !== b && this.landGrid[cz * GW + cx] && this.landGrid[nz * GW + nx]) { this.neighbors[a].add(b); this.neighbors[b].add(a); }
      }
    }
  }
  zoneAt(x: number, z: number) {
    const cx = clamp(Math.floor(x / CS), 0, GW - 1), cz = clamp(Math.floor(z / CS), 0, GH - 1);
    return this.zoneGrid[cz * GW + cx];
  }

  buildTerrain() {
    const g = new THREE.PlaneGeometry(W, H, W, H);
    g.rotateX(-Math.PI / 2);
    g.translate(W / 2, 0, H / 2);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const n = pos.count;
    this.baseColors = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const m: number[] = [];
    for (let k = 0; k < n; k++) {
      const x = pos.getX(k), z = pos.getZ(k);
      const i = Math.round(x), j = Math.round(z);
      const h = this.hv[j * (W + 1) + i];
      pos.setY(k, h);
      this.zoneMetric(x, z, m);
      let mn = 1e9; for (const v of m) mn = Math.min(mn, v);
      let r = 0, gg = 0, b = 0, ws = 0;
      for (let q = 0; q < m.length; q++) { const w = Math.exp(-(m[q] - mn) / 2.6); r += ZONES[q].color[0] * w; gg += ZONES[q].color[1] * w; b += ZONES[q].color[2] * w; ws += w; }
      r /= ws; gg /= ws; b /= ws;
      const nz = fbm(x * 0.25, z * 0.25, 6) - 0.5, nz2 = fbm(x * 0.8, z * 0.8, 9) - 0.5;
      const v = 1 + nz * 0.35 + nz2 * 0.18;
      r *= v; gg *= v; b *= v;
      // вытоптанная земля у поселения
      const dt = dist(x, z, 40, 62);
      const p = smooth(14, 4, dt + nz * 14) * 0.85;
      r = lerp(r, 0.6, p); gg = lerp(gg, 0.53, p); b = lerp(b, 0.4, p);
      // пляж
      const sand = smooth(0.7, 0.1, h);
      r = lerp(r, 0.78, sand * 0.8); gg = lerp(gg, 0.7, sand * 0.8); b = lerp(b, 0.5, sand * 0.8);
      // скалы на склонах
      const sl = smooth(2.2, 3.8, h);
      r = lerp(r, 0.52, sl * 0.6); gg = lerp(gg, 0.5, sl * 0.6); b = lerp(b, 0.48, sl * 0.6);
      this.baseColors[k * 3] = r; this.baseColors[k * 3 + 1] = gg; this.baseColors[k * 3 + 2] = b;
      col[k * 3] = r; col[k * 3 + 1] = gg; col[k * 3 + 2] = b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    const tex = (() => {
      const cv = document.createElement('canvas'); cv.width = cv.height = 256; const c = cv.getContext('2d')!;
      const r = rng(5);
      c.fillStyle = '#d8d8d8'; c.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 1800; i++) { const v = 170 + r() * 85; c.fillStyle = `rgba(${v},${v},${v},${0.25 + r() * 0.3})`; c.save(); c.translate(r() * 256, r() * 256); c.rotate(r() * 6.28); c.fillRect(0, 0, 3 + r() * 9, 1 + r() * 2.5); c.restore(); }
      for (let i = 0; i < 70; i++) { c.fillStyle = `rgba(90,90,90,${0.08 + r() * 0.1})`; c.beginPath(); c.arc(r() * 256, r() * 256, 2 + r() * 5, 0, 7); c.fill(); }
      const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(W / 8, H / 8); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
    })();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: tex, roughness: 1, metalness: 0 });
    this.terrain = new THREE.Mesh(g, mat);
    this.terrain.receiveShadow = true;
    this.scene.add(this.terrain);
  }

  lastSeasonKey = '';
  applySeason(s: number) {
    const a = Math.floor(s) % 4, b = (a + 1) % 4, f = smooth(0.8, 1, s - Math.floor(s));
    const key = `${a}${f.toFixed(2)}`;
    if (key === this.lastSeasonKey) return;
    this.lastSeasonKey = key;
    const A = SEASON_TINT[a], B = SEASON_TINT[b];
    const T = A.map((v, i) => lerp(v, B[i], f));
    const col = this.terrain.geometry.attributes.color as THREE.BufferAttribute;
    const pos = this.terrain.geometry.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < col.count; k++) {
      let r = this.baseColors[k * 3] * T[0], g = this.baseColors[k * 3 + 1] * T[1], bl = this.baseColors[k * 3 + 2] * T[2];
      const h = pos.getY(k);
      const amt = T[6] * (h < 0.45 ? 0.35 : 1);
      r = lerp(r, T[3], amt); g = lerp(g, T[4], amt); bl = lerp(bl, T[5], amt);
      col.setXYZ(k, r, g, bl);
    }
    col.needsUpdate = true;
    // вода и лёд
    const ice = a === 3 ? 1 : b === 3 ? f : a === 2 && false ? 0 : 0;
    this.waterMat.color.setRGB(lerp(0.17, 0.78, ice), lerp(0.42, 0.9, ice), lerp(0.56, 0.95, ice));
    this.waterMat.opacity = lerp(0.82, 0.97, ice);
    this.waterMat.roughness = lerp(0.12, 0.35, ice);
    this.updateForestSeason(s);
  }

  buildWater() {
    const cv = document.createElement('canvas'); cv.width = cv.height = 256; const c = cv.getContext('2d')!;
    const r = rng(9);
    c.fillStyle = '#fff'; c.fillRect(0, 0, 256, 256);
    c.strokeStyle = 'rgba(150,200,230,0.55)'; c.lineWidth = 2;
    for (let i = 0; i < 70; i++) { const x = r() * 256, y = r() * 256, l = 10 + r() * 24; c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + l / 2, y - 3, x + l, y); c.stroke(); }
    this.waterTex = new THREE.CanvasTexture(cv); this.waterTex.wrapS = this.waterTex.wrapT = THREE.RepeatWrapping; this.waterTex.repeat.set(30, 22); this.waterTex.colorSpace = THREE.SRGBColorSpace;
    this.waterMat = new THREE.MeshStandardMaterial({ color: 0x2b6b8f, map: this.waterTex, transparent: true, opacity: 0.84, roughness: 0.12, metalness: 0.1 });
    this.water = new THREE.Mesh(new THREE.PlaneGeometry(W + 80, H + 80).rotateX(-Math.PI / 2), this.waterMat);
    this.water.position.set(W / 2, 0, H / 2);
    this.water.receiveShadow = true;
    this.scene.add(this.water);
  }

  /* ---------- деревья ---------- */
  genTrees() {
    const r = rng(1234);
    const avoid = [{ x: 40, z: 62, r: 13 }, { x: 114, z: 56, r: 10.5 }, { x: 116, z: 20, r: 8 }, { x: 146, z: 62, r: 9 }, { x: 92, z: 86, r: 4 }, { x: 94, z: 16, r: 4 }, { x: 38, z: 24, r: 3 }];
    const extra = [{ x: 22, z: 56, r: 9, d: 0.8, kind: 'mixed' }, { x: 58, z: 76, r: 8, d: 0.7, kind: 'pine' }, { x: 26, z: 76, r: 6, d: 0.5, kind: 'pine' }];
    for (let gz = 1; gz < H - 1; gz += 1.7) for (let gx = 1; gx < W - 1; gx += 1.7) {
      const x = gx + (r() - 0.5) * 1.5, z = gz + (r() - 0.5) * 1.5;
      const h = this.heightAt(x, z);
      if (h < 0.35) continue;
      if (avoid.some(a => dist(x, z, a.x, a.z) < a.r)) continue;
      const zn = this.zoneAt(x, z), zd = ZONES[zn];
      let dens = zd.treeDensity, kind = zd.treeKind as string;
      for (const e of extra) if (dist(x, z, e.x, e.z) < e.r) { dens = Math.max(dens, e.d); kind = e.kind; }
      if (zd.treeClear && dist(x, z, zd.cx, zd.cz) < zd.treeClear) continue;
      const n = fbm(x * 0.07, z * 0.07, 9);
      const p = dens * (0.2 + 1.8 * smooth(0.3, 0.7, n)) * (h > 3.4 ? 0.3 : 1);
      if (r() > p) continue;
      let k: 'pine' | 'broad' | 'dead';
      if (kind === 'pine') k = r() < 0.92 ? 'pine' : 'broad';
      else if (kind === 'broad') k = r() < 0.92 ? 'broad' : 'pine';
      else if (kind === 'dead') k = r() < 0.6 ? 'dead' : 'broad';
      else k = r() < 0.5 ? 'pine' : 'broad';
      const s = (0.8 + r() * 0.6) * (zn === 6 ? 1.4 : 1);
      const amt = k === 'pine' ? 30 : k === 'broad' ? 40 : 15;
      this.trees.push({ x, z, y: h - 0.05, s, rot: r() * 6.28, kind: k, amt, max: amt, zone: zn, idx: 0, variant: Math.floor(r() * 3), prot: false });
    }
    // инстанс-меши
    const cnt = { pine: 0, broad: 0, dead: 0 };
    for (const t of this.trees) t.idx = cnt[t.kind]++;
    const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number, color: boolean) => {
      const m = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
      m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
      if (color) { m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n) * 3), 3); }
      this.scene.add(m);
      return m;
    };
    const foliageMat = new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true });
    const trunkMat = cm(0x6a4a2c);
    this.forest = {
      meshes: {
        pineF: mk(pineFoliageGeo(), foliageMat, cnt.pine, true), pineT: mk(pineTrunkGeo(), trunkMat, cnt.pine, false),
        broadF: mk(broadFoliageGeo(), foliageMat, cnt.broad, true), broadT: mk(broadTrunkGeo(), trunkMat, cnt.broad, false),
        deadT: mk(deadTrunkGeo(), cm(0x4a4038), cnt.dead, false),
      },
    };
    for (const t of this.trees) {
      const key = `${Math.floor(t.x / 8)},${Math.floor(t.z / 8)}`;
      let arr = this.treeBuckets.get(key as any as number); if (!arr) { arr = []; this.treeBuckets.set(key as any as number, arr); }
      arr.push(t);
    }
    this.updateForestSeason(0);
  }
  private dummy = new THREE.Object3D();
  private tmpCol = new THREE.Color();
  updateTree(t: Tree, season: number, hidden = false) {
    const f = this.forest.meshes;
    const d = this.dummy;
    const a = Math.floor(season) % 4, nx = (a + 1) % 4, ff = smooth(0.8, 1, season - Math.floor(season));
    const winter = (a === 3 ? 1 : 0) * (1 - ff) + (nx === 3 ? ff : 0) * (a === 3 ? 0 : 1);
    const alive = t.amt > 0 && !hidden;
    const sc = alive ? t.s * (0.6 + 0.4 * t.amt / t.max) : 0;
    d.position.set(t.x, t.y, t.z); d.rotation.set(0, t.rot, 0);
    d.scale.setScalar(sc); d.updateMatrix();
    const trunk = t.kind === 'pine' ? f.pineT : t.kind === 'broad' ? f.broadT : f.deadT;
    trunk.setMatrixAt(t.idx, d.matrix); trunk.instanceMatrix.needsUpdate = true;
    if (t.kind === 'dead') return;
    const fol = t.kind === 'pine' ? f.pineF : f.broadF;
    d.scale.setScalar(sc * (t.kind === 'broad' ? 1 - 0.65 * winter : 1));
    d.updateMatrix();
    fol.setMatrixAt(t.idx, d.matrix); fol.instanceMatrix.needsUpdate = true;
    // цвет
    const col = this.treeColor(t, a, nx, ff);
    fol.setColorAt(t.idx, col); if (fol.instanceColor) fol.instanceColor.needsUpdate = true;
  }
  treeColor(t: Tree, a: number, b: number, f: number) {
    this.tmpCol.copy(this.treeSeasonColor(t, a));
    const c2 = this.treeSeasonColor(t, b);
    return this.tmpCol.lerp(c2, f);
  }
  private tc2 = new THREE.Color();
  treeSeasonColor(t: Tree, s: number) {
    const v = t.variant, c = this.tc2;
    if (t.kind === 'pine') {
      if (s === 0) c.setRGB(0.2 + v * 0.03, 0.52 - v * 0.03, 0.26);
      else if (s === 1) c.setRGB(0.14 + v * 0.02, 0.42 - v * 0.02, 0.22);
      else if (s === 2) c.setRGB(0.16 + v * 0.03, 0.38, 0.2);
      else c.setRGB(0.78 + v * 0.04, 0.88, 0.94);
    } else {
      if (s === 0) c.setRGB(0.42 + v * 0.04, 0.74, 0.28);
      else if (s === 1) c.setRGB(0.26 + v * 0.03, 0.58 - v * 0.03, 0.2);
      else if (s === 2) { const o = [[0.92, 0.5, 0.1], [0.82, 0.22, 0.12], [0.95, 0.78, 0.2]][v]; c.setRGB(o[0], o[1], o[2]); }
      else c.setRGB(0.6, 0.64, 0.68);
    }
    if (t.zone === 6 && s < 3) c.multiplyScalar(0.8).offsetHSL(0.02, 0.0, 0);
    if (t.zone === 5) c.multiplyScalar(0.7);
    return c;
  }
  updateForestSeason(s: number) {
    for (const t of this.trees) this.updateTree(t, s, this.treeHidden(t));
  }
  hiddenFn: (t: Tree) => boolean = () => false;
  treeHidden(t: Tree) { return this.hiddenFn(t); }
  nearestTree(x: number, z: number, maxR: number, ok: (t: Tree) => boolean): Tree | null {
    let best: Tree | null = null, bd = maxR * maxR;
    const bx = Math.floor(x / 8), bz = Math.floor(z / 8), n = Math.ceil(maxR / 8);
    for (let i = bx - n; i <= bx + n; i++) for (let j = bz - n; j <= bz + n; j++) {
      const arr = this.treeBuckets.get(`${i},${j}` as any);
      if (!arr) continue;
      for (const t of arr) {
        if (t.amt <= 0 || t.prot || !ok(t)) continue;
        const d = (t.x - x) ** 2 + (t.z - z) ** 2;
        if (d < bd) { bd = d; best = t; }
      }
    }
    return best;
  }

  /* ---------- ресурсные камни ---------- */
  genNodes() {
    let id = 1;
    const place = (kind: 'stone' | 'iron', x: number, z: number) => {
      const zone = this.zoneAt(x, z);
      const grp = makeStoneNode(kind, id * 13);
      const h = this.heightAt(x, z);
      grp.position.set(x, h - 0.1, z);
      grp.rotation.y = id;
      const sc = 1.2; grp.scale.setScalar(sc);
      this.props.add(grp);
      const amt = kind === 'stone' ? 140 : 200;
      this.nodes.push({ id: id++, kind, x, z, amt, max: amt, zone, group: grp, r: 2.2 });
      this.markBlock(x, z, 2.2);
    };
    // старт
    [[54, 54], [27, 72], [50, 46]].forEach(([x, z]) => place('stone', x, z));
    // берег
    [[44, 100], [28, 98], [52, 90], [38, 104], [20, 88]].forEach(([x, z]) => { if (this.heightAt(x, z) > 0.4) place('stone', x, z); });
    // горы
    [[70, 20], [90, 20], [84, 38], [74, 34], [100, 30]].forEach(([x, z]) => place('iron', x, z));
    [[66, 28], [88, 30]].forEach(([x, z]) => place('stone', x, z));
    place('stone', 44, 20); place('stone', 70, 80);
  }
  markBlock(x: number, z: number, r: number) {
    for (let cz = 0; cz < GH; cz++) for (let cx = 0; cx < GW; cx++) {
      if (dist((cx + 0.5) * CS, (cz + 0.5) * CS, x, z) < r) this.block[cz * GW + cx] = 1;
    }
  }

  /* ---------- мелкий декор ---------- */
  genDecor() {
    const r = rng(777);
    // камни
    const rocks = new THREE.InstancedMesh(rockGeo(4), new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true }), 420);
    rocks.castShadow = true; rocks.receiveShadow = true;
    const d = new THREE.Object3D(); let n = 0;
    for (let i = 0; i < 900 && n < 420; i++) {
      const x = r() * W, z = r() * H; const h = this.heightAt(x, z);
      if (h < 0.15) continue;
      const zn = this.zoneAt(x, z);
      const want = zn === 3 || zn === 4 ? 0.7 : 0.18;
      if (r() > want) continue;
      if (dist(x, z, 40, 62) < 9) continue;
      const s = 0.2 + r() * (zn === 3 ? 0.9 : 0.5);
      d.position.set(x, h + s * 0.2, z); d.rotation.set(r() * 3, r() * 3, r() * 3); d.scale.set(s, s * 0.7, s * (0.8 + r() * 0.4)); d.updateMatrix();
      rocks.setMatrixAt(n, d.matrix);
      rocks.setColorAt(n, new THREE.Color().setHSL(0.6, 0.05 + r() * 0.08, 0.45 + r() * 0.2));
      n++;
    }
    rocks.count = n; this.props.add(rocks);
    // цветы и грибы
    const fl = new THREE.InstancedMesh(sphG(0.11, 0), new THREE.MeshStandardMaterial({ roughness: 0.7, flatShading: true }), 900);
    let fn = 0;
    const palette = [0xf05a8a, 0xffd23a, 0xffffff, 0xb07aff, 0xff7a3a];
    for (let i = 0; i < 4000 && fn < 900; i++) {
      const x = r() * W, z = r() * H; const h = this.heightAt(x, z);
      if (h < 0.3) continue;
      const zn = this.zoneAt(x, z);
      const want = zn === 1 ? 0.55 : zn === 0 ? 0.1 : zn === 8 ? 0.12 : 0.03;
      if (r() > want) continue;
      d.position.set(x, h + 0.12, z); d.rotation.set(0, 0, 0); d.scale.setScalar(0.8 + r() * 0.8); d.updateMatrix();
      fl.setMatrixAt(fn, d.matrix); fl.setColorAt(fn, new THREE.Color(palette[Math.floor(r() * palette.length)])); fn++;
    }
    fl.count = fn; this.props.add(fl);
    this.flowersMesh = fl;
    // кусты ягод
    for (let i = 0; i < 26; i++) {
      const a = r() * 6.28, rr = 3 + r() * 11;
      const x = 38 + Math.cos(a) * rr * 1.2, z = 24 + Math.sin(a) * rr;
      if (this.heightAt(x, z) < 0.3 || this.zoneAt(x, z) !== 1) continue;
      const b = makeBush(i % 2 === 0); b.position.set(x, this.heightAt(x, z) - 0.05, z); b.scale.setScalar(0.9 + r() * 0.6); b.rotation.y = r() * 6; this.props.add(b);
    }
    for (let i = 0; i < 40; i++) {
      const x = r() * W, z = r() * H; if (this.heightAt(x, z) < 0.3 || r() > 0.4) continue;
      const zn = this.zoneAt(x, z); if (zn === 3 || zn === 4 || zn === 7) continue;
      if (dist(x, z, 40, 62) < 10) continue;
      const b = makeBush(false); b.position.set(x, this.heightAt(x, z) - 0.05, z); b.scale.setScalar(0.7 + r() * 0.6); this.props.add(b);
    }
    // грибы
    for (let i = 0; i < 70; i++) {
      const x = r() * W, z = r() * H; const zn = this.zoneAt(x, z);
      if (this.heightAt(x, z) < 0.3 || ![1, 5, 6].includes(zn) || r() > 0.5) continue;
      const m = new THREE.Group(); const s = 0.5 + r() * 0.8;
      add(m, cylG(0.05, 0.07, 0.25, 5), M.white, 0, 0.12, 0); add(m, coneG(0.18, 0.15, 6), cm(zn === 6 ? 0x4ad8ff : 0xc23a2a, 0.6, zn === 6 ? 0x1a98d0 : undefined, zn === 6 ? 0.9 : 0), 0, 0.3, 0);
      m.position.set(x, this.heightAt(x, z), z); m.scale.setScalar(s); this.props.add(m);
    }
    // тростник у воды
    for (let i = 0; i < 160; i++) {
      const x = r() * W, z = r() * H; const h = this.heightAt(x, z);
      if (h < 0.05 || h > 0.4 || this.landMetric(x, z) > 2.5) continue;
      const m = new THREE.Group();
      for (let q = 0; q < 3; q++) add(m, coneG(0.04, 1.0, 3), cm(0x7a9a4a), (q - 1) * 0.12, 0.5, r() * 0.1, (r() - 0.5) * 0.3, 0, (r() - 0.5) * 0.3);
      m.position.set(x, h, z); this.props.add(m);
    }
  }

  /* ---------- особые места ---------- */
  genSpecials() {
    const P = this.props;
    const at = (o: THREE.Object3D, x: number, z: number, dy = 0) => { o.position.set(x, this.heightAt(x, z) + dy, z); P.add(o); return o; };
    // логово волков
    { const g = new THREE.Group(); for (let i = 0; i < 7; i++) { const a = i * 0.9; add(g, rockGeo(i), cm(0x6a6a70), Math.cos(a) * 2.5, 0.6, Math.sin(a) * 2.5 + 1, i, i, 0).scale.set(1.3, 1.1, 1.3); } add(g, boxG(2.4, 1.6, 1.5), cm(0x120e0c), 0, 0.8, -0.2);
      for (let i = 0; i < 5; i++) add(g, boxG(0.5, 0.08, 0.08), M.white, (i - 2) * 0.5, 0.1, 2.8 + (i % 2), 0, i, 0);
      add(g, sphG(0.25, 0), M.white, 1.2, 0.2, 3); at(g, 92, 86); this.specials.wolfDen = g; }
    // пещера медведя
    { const g = new THREE.Group(); for (let i = 0; i < 6; i++) { const a = i * 1.0; add(g, rockGeo(i + 20), cm(0x77706a), Math.cos(a) * 2.4, 0.8, Math.sin(a) * 2 + 0.6, i, i, 0).scale.set(1.5, 1.4, 1.4); } add(g, boxG(2.0, 1.8, 1.4), cm(0x0e0a08), 0, 0.9, 0); at(g, 94, 16); this.specials.bearCave = g; }
    // священная роща Лешего
    { const g = new THREE.Group();
      for (let i = 0; i < 11; i++) { const a = i * 6.28 / 11; const h = 1.4 + (i % 3) * 0.4; add(g, boxG(0.7, h, 0.5), cm(0x9aa49a), Math.cos(a) * 6.5, h / 2, Math.sin(a) * 6.5, 0, -a, (i % 2 - 0.5) * 0.1); add(g, boxG(0.3, 0.08, 0.1), M.rune, Math.cos(a) * 6.2, h * 0.7, Math.sin(a) * 6.2, 0, -a, 0); }
      const trunk = new THREE.Mesh(broadTrunkGeo(), cm(0x5a4028)); trunk.scale.setScalar(3.4); trunk.castShadow = true; g.add(trunk);
      const fol = new THREE.Mesh(broadFoliageGeo(), cm(0x2f7a46)); fol.scale.setScalar(3.4); fol.castShadow = true; g.add(fol); (this.specials as any).groveFoliage = fol;
      for (let i = 0; i < 14; i++) { const a = i * 0.9, rr = 2.5 + (i % 4) * 0.9; const m = new THREE.Group(); add(m, cylG(0.06, 0.08, 0.3, 5), M.white, 0, 0.15, 0); add(m, coneG(0.22, 0.2, 6), cm(0x4ad8ff, 0.5, 0x1a98d0, 1.0), 0, 0.38, 0); m.position.set(Math.cos(a) * rr, 0, Math.sin(a) * rr); m.scale.setScalar(1.2); g.add(m); }
      at(g, 114, 56); this.specials.grove = g; }
    // лагерь разбойников
    { const g = new THREE.Group();
      const tent = (x: number, z: number, ry: number, col: number) => { const t = add(g, prismG(3.2, 2.2, 3.6), cm(col, 0.95), x, 0, z); t.rotation.y = ry; add(g, boxG(1.0, 1.4, 0.08), cm(0x1a1208), x + Math.sin(ry) * 1.8, 0.7, z + Math.cos(ry) * 1.8, 0, ry, 0); };
      tent(-3.5, -2, 0.3, 0x6a4a34); tent(3.5, -2.5, -0.4, 0x5a3a2a); tent(0, -5, 0.1, 0x7a2a22);
      for (let i = 0; i < 7; i++) add(g, sphG(0.25, 0), cm(0x777e88), Math.cos(i * 0.9) * 0.6, 0.15, Math.sin(i * 0.9) * 0.6 + 1);
      add(g, coneG(0.28, 0.7, 5), M.fire, 0, 0.4, 1);
      add(g, cylG(0.08, 0.1, 5, 5), M.dark, 5.2, 2.5, 2.5); const fl = add(g, boxG(1.2, 0.9, 0.05), cm(0x1e1e22), 5.8, 4.4, 2.5); (this.specials as any).banditFlag = fl;
      add(g, boxG(0.3, 0.3, 0.06), M.white, 5.8, 4.4, 2.55);
      for (let i = 0; i < 12; i++) { const a = 0.4 + i * 0.28; const px = Math.cos(a) * 9, pz = Math.sin(a) * 9 + 1; if (this.heightAt(116 + px, 20 + pz) < 0.3) continue; add(g, cylG(0.2, 0.22, 2.2, 6), M.log, px, 1.1, pz); add(g, coneG(0.2, 0.4, 6), M.log, px, 2.4, pz); }
      for (const [x, z] of [[-1.5, 2.8], [2.2, 3.1]]) add(g, cylG(0.3, 0.3, 0.6, 8), M.wood, x, 0.3, z);
      add(g, boxG(0.8, 0.8, 0.8), M.plank, 1.5, 0.4, 3.5);
      at(g, 116, 20); this.specials.bandits = g; }
    // капище
    { const g = new THREE.Group();
      for (let i = 0; i < 9; i++) { const a = i * 6.28 / 9; const h = 2.4 + (i % 3) * 0.7 - (i === 4 ? 1.5 : 0); add(g, cylG(0.5, 0.58, h, 6), cm(0x8f9890), Math.cos(a) * 7, h / 2, Math.sin(a) * 7); if (i % 2) add(g, boxG(0.22, 0.6, 0.08), M.rune, Math.cos(a) * 6.45, h * 0.6, Math.sin(a) * 6.45, 0, -a + 1.57, 0); }
      add(g, cylG(2.6, 3.0, 0.4, 9), cm(0x80898a), 0, 0.2, 0); add(g, boxG(2.2, 1.2, 1.2), cm(0x6a7476), 0, 1.0, 0); add(g, boxG(2.4, 0.2, 1.4), cm(0x8a9496), 0, 1.7, 0);
      const orb = add(g, sphG(0.35, 1), M.rune, 0, 2.5, 0);
      const ring = add(g, new THREE.TorusGeometry(1.2, 0.05, 4, 24), M.rune, 0, 2.5, 0, Math.PI / 2, 0, 0);
      this.anim.push(t => { orb.position.y = 2.5 + Math.sin(t * 1.8) * 0.2; ring.rotation.z = t; });
      const dome = new THREE.Mesh(new THREE.SphereGeometry(13, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x66ccff, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
      g.add(dome); this.specials.barrier = dome;
      at(g, 146, 62); this.specials.shrine = g; }
    // болотные огоньки и лужи
    for (let i = 0; i < 6; i++) { const x = 108 + i * 6, z = 88 + (i % 3) * 5; if (this.zoneAt(x, z) !== 5 || this.heightAt(x, z) < 0.1) continue; const w = new THREE.Mesh(sphG(0.18, 1), new THREE.MeshBasicMaterial({ color: 0x7affd8 })); w.position.set(x, 1.2, z); P.add(w); this.wisps.push(w); }
    for (let i = 0; i < 14; i++) { const x = 104 + (i * 7.3) % 36, z = 80 + (i * 5.1) % 24; if (this.zoneAt(x, z) !== 5 || this.heightAt(x, z) < 0.2) continue; const p = new THREE.Mesh(new THREE.CircleGeometry(0.9 + (i % 3) * 0.4, 9).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x2c4a3a, roughness: 0.2, transparent: true, opacity: 0.85 })); p.position.set(x, this.heightAt(x, z) + 0.03, z); P.add(p); }
    // рябь на воде (рыба)
    let rn = 0;
    for (let i = 0; i < 400 && rn < 8; i++) {
      const x = 4 + Math.random() * 60, z = 70 + Math.random() * 38;
      if (this.heightAt(x, z) > -0.5 || this.heightAt(x, z) < -1.0) continue;
      const rp = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.5, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 }));
      rp.position.set(x, 0.06, z); P.add(rp); this.ripples.push(rp); rn++;
    }
  }

  /* ---------- границы зон ---------- */
  buildBorders() {
    const pos: number[] = [], idx: number[] = [];
    const w = 0.36, e = 0.4;
    const push = (x0: number, z0: number, x1: number, z1: number, vert: boolean, a: number, b: number) => {
      const base = pos.length / 3;
      const q = vert
        ? [[x0 - w, z0 - e], [x0 + w, z0 - e], [x0 + w, z1 + e], [x0 - w, z1 + e]]
        : [[x0 - e, z0 - w], [x1 + e, z0 - w], [x1 + e, z0 + w], [x0 - e, z0 + w]];
      for (const [x, z] of q) pos.push(x, this.heightAt(x, z) + 0.28, z);
      idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
      this.borderSegs.push([a, b]);
    };
    for (let cz = 0; cz < GH; cz++) for (let cx = 0; cx < GW; cx++) {
      const i = cz * GW + cx; const a = this.zoneGrid[i];
      if (!this.landGrid[i]) continue;
      if (cx + 1 < GW && this.zoneGrid[i + 1] !== a && this.landGrid[i + 1]) push((cx + 1) * CS, cz * CS, (cx + 1) * CS, (cz + 1) * CS, true, a, this.zoneGrid[i + 1]);
      if (cz + 1 < GH && this.zoneGrid[i + GW] !== a && this.landGrid[i + GW]) push(cx * CS, (cz + 1) * CS, (cx + 1) * CS, (cz + 1) * CS, false, a, this.zoneGrid[i + GW]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3));
    g.setIndex(idx);
    this.borderMesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }));
    this.borderMesh.renderOrder = 5;
    this.scene.add(this.borderMesh);
    this.setBorderColors(ZONES.map(() => 0), ZONES.map(() => false));
  }
  setBorderColors(own: number[], hostile: boolean[]) {
    const col = this.borderMesh.geometry.attributes.color as THREE.BufferAttribute;
    this.borderSegs.forEach(([a, b], s) => {
      const o = Math.max(own[a], own[b]);
      const hz = hostile[a] || hostile[b];
      let r = 0.62, g = 0.66, bl = 0.7;
      if (hz) { r = 0.85; g = 0.3; bl = 0.25; }
      r = lerp(r, 1.0, o); g = lerp(g, 0.8, o); bl = lerp(bl, 0.2, o);
      for (let k = 0; k < 4; k++) col.setXYZ(s * 4 + k, r, g, bl);
    });
    col.needsUpdate = true;
  }

  update(t: number) {
    this.waterTex.offset.set(t * 0.004, t * 0.003);
    this.water.position.y = Math.sin(t * 0.7) * 0.02;
    this.wisps.forEach((w, i) => { w.position.y = 1.2 + Math.sin(t * 1.5 + i) * 0.4; w.position.x += Math.sin(t * 0.5 + i) * 0.003; });
    this.ripples.forEach((r, i) => { const k = (t * 0.4 + i * 0.37) % 1; r.scale.setScalar(1 + k * 3); (r.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - k); });
    for (const a of this.anim) a(t);
  }
}
void M;
