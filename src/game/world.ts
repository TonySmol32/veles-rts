import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ZONES } from './defs';
import { clamp, dist, fbm, lerp, rng, smooth } from './util';
import { add, boxG, cylG, sphG, coneG, M, cm, prismG } from './models';
import {
  rockGeo, rockClusterGeo, makeStoneNode, makeBush, rockMat,
} from './nature';
import { oakParts } from './treegen';
import { SNOW_U } from './fx';
import { SEASON_TINT, WATER_COLOR, ICE_COLOR, TREE_TINT, ROCK_DECOR, FLOWER_COLORS, GRASS_PROP, terrainTone } from './palette';
import { makeKits, softPlant, type Species, type TreeKit } from './trees';
import { Fog, fogU, installFogPatch } from './fog';

export const W = 160, H = 110, CS = 2, GW = 80, GH = 55;
/** пикселей на единицу карты в текстуре границ зон */
const BORDER_PX = 6;
/** Сколько деревьев растёт (множитель плотности): ≈ вдвое меньше прежнего. */
const FOREST_K = 1.05;
/** Дальности смены уровня детализации деревьев (ед. от камеры): ближний LOD0 → LOD1 → LOD2.
 *  Камера держится в пределах 28–95 ед. (CAM_MIN_DIST / CAM_MAX_DIST), поэтому прежние 62 / 108 означали «почти всё — LOD0/LOD1,
 *  LOD2 не бывает никогда»: тысячи деревьев с полной геометрией и в тенях. Теперь LOD0 — только вблизи (≈ нижняя половина зума),
 *  LOD2 (самый простой силуэт, без теней) — с середины карты и дальше. */
const LOD_NEAR = 36, LOD_MID = 60;
const SPI: Record<Species, number> = { elka: 0, bereza: 1, dub: 2, dead: 3 };

/* ---------- туман войны: см. fog.ts ---------- */
export { fogU, installFogPatch };

export interface Tree { x: number; z: number; y: number; s: number; rot: number; kind: 'pine' | 'broad' | 'dead'; sp: Species; amt: number; max: number; zone: number; idx: number; gi: number; variant: number; hue: number; val: number; lod: number; prot: boolean; }
export interface RNode { id: number; kind: 'stone' | 'iron'; x: number; z: number; amt: number; max: number; zone: number; group: THREE.Group; r: number; }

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
  /** земля — чанки 20×20 ед. с отсечением по камере; все чанки делят одни и те же атрибуты (terrainGeo) */
  terrain!: THREE.Group; terrainGeo!: THREE.BufferGeometry; terrainChunks: THREE.Mesh[] = [];
  terrainU = { uMacro: { value: null as THREE.Texture | null }, uBorder: { value: null as THREE.Texture | null }, uWorld: { value: new THREE.Vector2(W, H) } };
  water!: THREE.Mesh;
  waterMat!: THREE.MeshStandardMaterial;
  waterTex!: THREE.CanvasTexture;
  scene: THREE.Scene;
  fog = new Fog(GW, GH, W, H);
  kits!: Record<Species, TreeKit>;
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
    this.paintForestFloor();
    this.genNodes();
    this.genDecor();
    this.genGrass();
    this.batchDecor();
    this.genSpecials();
    this.buildBorders();
    scene.add(this.props);
    this.freezeStatics();
  }

  /** Статичные меши с единичной матрицей не пересчитывают её каждый кадр. */
  private freezeStatics() {
    const still: (THREE.Object3D | undefined)[] = [this.terrain, ...this.terrainChunks, ...this.grassChunks.map(c => c.mesh), this.flowersMesh, ...this.rockMeshes, ...this.tMesh, ...this.fMesh];
    for (const o of still) if (o) o.matrixAutoUpdate = false;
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
      // приводим к общему тону моделей: темнее, теплее, землистее (см. palette.ts)
      [r, gg, b] = terrainTone(r, gg, b);
      this.baseColors[k * 3] = r; this.baseColors[k * 3 + 1] = gg; this.baseColors[k * 3 + 2] = b;
      col[k * 3] = r; col[k * 3 + 1] = gg; col[k * 3 + 2] = b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    /* Рисованная трава: тайлящаяся текстура (мягкие пятна + штрихи травинок) и шейдерный «макро-шум» —
       большие поляны жёлто-зелёной травы и тёмно-зелёные заросли, без заметного повтора плитки. */
    const tex = (() => {
      const S = 512, cv = document.createElement('canvas'); cv.width = cv.height = S; const c = cv.getContext('2d')!;
      const r = rng(5);
      c.fillStyle = '#dcdcdc'; c.fillRect(0, 0, S, S);
      const wrap = (x: number, y: number, ext: number, fn: (ox: number, oy: number) => void) => {
        for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { if (x + ox + ext < 0 || x + ox - ext > S || y + oy + ext < 0 || y + oy - ext > S) continue; fn(ox, oy); }
      };
      for (let i = 0; i < 300; i++) {
        const x = r() * S, y = r() * S, rad = 16 + r() * 48, light = r() < 0.55, a = 0.05 + r() * 0.08, col = light ? '255,255,255' : '110,125,100';
        wrap(x, y, rad, (ox, oy) => { const g = c.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad); g.addColorStop(0, `rgba(${col},${a})`); g.addColorStop(1, `rgba(${col},0)`); c.fillStyle = g; c.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2); });
      }
      c.lineCap = 'round';
      for (let i = 0; i < 5200; i++) {
        const x = r() * S, y = r() * S, a = -Math.PI / 2 + (r() - 0.5) * 1.1, len = 5 + r() * 9, light = r() < 0.55;
        const v = light ? 255 : 150 + r() * 40;
        c.strokeStyle = `rgba(${v},${v},${v},${0.18 + r() * 0.22})`; c.lineWidth = 0.9 + r() * 1.3;
        wrap(x, y, len, (ox, oy) => { c.beginPath(); c.moveTo(x + ox, y + oy); c.quadraticCurveTo(x + ox + Math.cos(a) * len * 0.5 + (r() - 0.5) * 3, y + oy + Math.sin(a) * len * 0.5, x + ox + Math.cos(a) * len, y + oy + Math.sin(a) * len); c.stroke(); });
      }
      for (let i = 0; i < 260; i++) { const x = r() * S, y = r() * S; c.fillStyle = `rgba(70,60,45,${0.06 + r() * 0.08})`; wrap(x, y, 4, (ox, oy) => { c.beginPath(); c.arc(x + ox, y + oy, 1 + r() * 2.2, 0, 7); c.fill(); }); }
      const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(W / 10, H / 10); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
    })();
    /* Макро-пятна земли (тёплые поляны / тёмные заросли и общая «пятнистость») раньше считались в шейдере на КАЖДЫЙ пиксель:
       два fbm2 (по 3 value-noise), ещё один value-noise и 2 выборки текстуры травы. Теперь они запечены один раз в маленькую текстуру
       (R — доля «жёлтой» травы, G — яркость пятен; 3 пикселя на единицу карты), а в шейдере — выборка вместо ~7 шумов. */
    const MS = 3, mw = W * MS, mh = H * MS, md = new Uint8Array(mw * mh * 4);
    for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
      const wx = (x + 0.5) / MS, wz = (y + 0.5) / MS, o = (y * mw + x) * 4;
      md[o] = Math.round(smooth(0.32, 0.68, fbm(wx * 0.032, wz * 0.032, 41)) * 255);
      md[o + 1] = Math.round(clamp(fbm(wx * 0.11 + 5, wz * 0.11 + 5, 43), 0, 1) * 255);
      md[o + 3] = 255;
    }
    const macro = new THREE.DataTexture(md, mw, mh, THREE.RGBAFormat); macro.magFilter = macro.minFilter = THREE.LinearFilter; macro.wrapS = macro.wrapT = THREE.ClampToEdgeWrapping; macro.needsUpdate = true;
    this.terrainU.uMacro.value = macro;
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: tex, roughness: 1, metalness: 0 });
    {
      const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey(), TU = this.terrainU;
      mat.onBeforeCompile = function (this: THREE.Material, shader: any, renderer: any) {
        prev.call(this, shader, renderer);
        shader.uniforms.uSnowT = SNOW_U; shader.uniforms.uMacro = TU.uMacro; shader.uniforms.uBorder = TU.uBorder; shader.uniforms.uWorld = TU.uWorld;
        shader.fragmentShader = 'uniform float uSnowT; uniform sampler2D uMacro; uniform sampler2D uBorder; uniform vec2 uWorld;\n' + shader.fragmentShader
          // 1 выборка текстуры травы (стандартный map_fragment) вместо двух
          .replace('#include <map_fragment>', '#include <map_fragment>\n            diffuseColor.rgb *= 1.14;')
          .replace('#include <color_fragment>', `#include <color_fragment>
            {
              vec4 mc_ = texture2D(uMacro, vWPos.xz / uWorld);
              vec3 tint_ = mix(vec3(0.78, 0.97, 0.84), vec3(1.1, 1.05, 0.72), mc_.r);
              tint_ = mix(tint_, vec3(1.0), uSnowT * 0.9);
              diffuseColor.rgb *= tint_ * (0.82 + 0.36 * mc_.g);
            }`)
          // границы зон читаются из той же канвас-текстуры одной выборкой (раньше — второй полноразмерный прозрачный меш на 35 тыс. треугольников)
          .replace('#include <opaque_fragment>', `{
              vec4 bd_ = texture2D(uBorder, vec2(vWPos.x / uWorld.x, 1.0 - vWPos.z / uWorld.y));
              outgoingLight = mix(outgoingLight, bd_.rgb, bd_.a);
            }
            #include <opaque_fragment>`);
      };
      mat.customProgramCacheKey = () => key + '|terrain2';
      mat.needsUpdate = true;
    }
    /* Чанки земли 20×20 ед.: невидимые камере чанки не рисуются (раньше вся сетка 160×110 — 35 200 треугольников — шла каждый кадр).
       Все чанки делят одни атрибуты (позиции, нормали, цвета) — сезонная перекраска меняет их разом. */
    this.terrainGeo = g; this.terrain = new THREE.Group();
    const CKT = 20, S1 = W + 1;
    for (let j0 = 0; j0 < H; j0 += CKT) for (let i0 = 0; i0 < W; i0 += CKT) {
      const i1 = Math.min(W, i0 + CKT), j1 = Math.min(H, j0 + CKT), idx: number[] = []; let hMin = 1e9, hMax = -1e9;
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) { const a = j * S1 + i, b = (j + 1) * S1 + i, c = (j + 1) * S1 + i + 1, d = j * S1 + i + 1; idx.push(a, b, d, b, c, d); }
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const h = this.hv[j * S1 + i]; hMin = Math.min(hMin, h); hMax = Math.max(hMax, h); }
      const cg = new THREE.BufferGeometry();
      for (const n of ['position', 'normal', 'uv', 'color']) cg.setAttribute(n, g.getAttribute(n));
      cg.setIndex(idx);
      cg.boundingSphere = new THREE.Sphere(new THREE.Vector3((i0 + i1) / 2, (hMin + hMax) / 2, (j0 + j1) / 2), Math.hypot((i1 - i0) / 2, (j1 - j0) / 2, (hMax - hMin) / 2) + 0.5);
      const m = new THREE.Mesh(cg, mat); m.receiveShadow = true;
      this.terrain.add(m); this.terrainChunks.push(m);
    }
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
    const col = this.terrainGeo.attributes.color as THREE.BufferAttribute;
    const pos = this.terrainGeo.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < col.count; k++) {
      let r = this.baseColors[k * 3] * T[0], g = this.baseColors[k * 3 + 1] * T[1], bl = this.baseColors[k * 3 + 2] * T[2];
      const h = pos.getY(k);
      const amt = T[6] * (h < 0.45 ? 0.35 : 1);
      r = lerp(r, T[3], amt); g = lerp(g, T[4], amt); bl = lerp(bl, T[5], amt);
      col.setXYZ(k, r, g, bl);
    }
    col.needsUpdate = true;
    this.updateGrass(a, f);
    // вода и лёд
    const ice = a === 3 ? 1 : b === 3 ? f : a === 2 && false ? 0 : 0;
    this.waterMat.color.setRGB(lerp(WATER_COLOR[0], ICE_COLOR[0], ice), lerp(WATER_COLOR[1], ICE_COLOR[1], ice), lerp(WATER_COLOR[2], ICE_COLOR[2], ice));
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
    this.waterMat = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(...WATER_COLOR), map: this.waterTex, transparent: true, opacity: 0.84, roughness: 0.12, metalness: 0.1 });
    this.water = new THREE.Mesh(new THREE.PlaneGeometry(W + 80, H + 80).rotateX(-Math.PI / 2), this.waterMat);
    this.water.position.set(W / 2, 0, H / 2);
    this.water.receiveShadow = true;
    this.scene.add(this.water);
  }

  /* =====================================================================
     ДЕРЕВЬЯ.
     Как у Northgard: деревья растут РОЩАМИ с чёткими опушками и полянами между ними,
     в сердце рощи — высокие и тёмные, по краям — молодые и светлее; у каждого свой размер
     и оттенок; под рощей земля темнеет («лесная трава»). Деревьев вдвое меньше прежнего.
     Рисуются только видимые камере деревья, дальние — упрощённым LOD (updateForestView).
     ===================================================================== */
  /** поле «рощ»: 0 — поляна, 1 — сердце леса */
  groveAt(x: number, z: number) { return smooth(0.4, 0.64, fbm(x * 0.065, z * 0.065, 9)); }
  genTrees() {
    const r = rng(1234);
    const avoid = [{ x: 40, z: 62, r: 13 }, { x: 114, z: 56, r: 10.5 }, { x: 116, z: 20, r: 8 }, { x: 146, z: 62, r: 9 }, { x: 92, z: 86, r: 4 }, { x: 94, z: 16, r: 4 }, { x: 38, z: 24, r: 3 }];
    const extra = [{ x: 22, z: 56, r: 9, d: 0.8, kind: 'mixed' }, { x: 58, z: 76, r: 8, d: 0.7, kind: 'pine' }, { x: 26, z: 76, r: 6, d: 0.5, kind: 'pine' }];
    /** минимальная дистанция между стволами: чаща плотная, но деревья не слипаются в кашу */
    const MIN_D: Record<Species, number> = { elka: 1.9, bereza: 1.25, dub: 2.5, dead: 2.6 };
    const HC = 3, grid = new Map<number, Tree[]>(), gk = (i: number, j: number) => i * 4096 + j;
    const free = (x: number, z: number, sp: Species) => {
      const ci = Math.floor(x / HC), cj = Math.floor(z / HC);
      for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
        const a = grid.get(gk(i, j)); if (!a) continue;
        for (const o of a) if (dist(x, z, o.x, o.z) < (MIN_D[sp] + MIN_D[o.sp]) * 0.5 * Math.min(o.s, 1.2)) return false;
      }
      return true;
    };
    const STEP = 1.15, cellK = (STEP * STEP) / (1.7 * 1.7);
    for (let gz = 1; gz < H - 1; gz += STEP) for (let gx = 1; gx < W - 1; gx += STEP) {
      const x = gx + (r() - 0.5) * STEP * 0.9, z = gz + (r() - 0.5) * STEP * 0.9;
      const h = this.heightAt(x, z);
      if (h < 0.35) continue;
      if (avoid.some(a => dist(x, z, a.x, a.z) < a.r)) continue;
      const zn = this.zoneAt(x, z), zd = ZONES[zn];
      let dens = zd.treeDensity, kind = zd.treeKind as string;
      for (const e of extra) if (dist(x, z, e.x, e.z) < e.r) { dens = Math.max(dens, e.d); kind = e.kind; }
      if (zd.treeClear && dist(x, z, zd.cx, zd.cz) < zd.treeClear) continue;
      const g = this.groveAt(x, z);
      // рощи: в чаще густо, на полянах — редкие одиночные деревья
      const p = dens * FOREST_K * (0.07 + 2.5 * g * g) * (h > 3.4 ? 0.3 : 1) * cellK;
      if (r() > p) continue;
      let k: 'pine' | 'broad' | 'dead';
      if (kind === 'pine') k = r() < 0.92 ? 'pine' : 'broad';
      else if (kind === 'broad') k = r() < 0.92 ? 'broad' : 'pine';
      else if (kind === 'dead') k = r() < 0.6 ? 'dead' : 'broad';
      else k = r() < 0.5 ? 'pine' : 'broad';
      // порода: ель / берёза / дуб; берёзы и дубы растут пятнами, а не вперемешку по одному
      const thr = zn === 6 ? 0.12 : zn === 1 ? 0.72 : zn === 8 ? 0.55 : zn === 5 ? 0.5 : 0.45;
      const u = clamp(r() * 0.55 + fbm(x * 0.1 + 17, z * 0.1, 13) * 0.45, 0, 1);
      const sp: Species = k === 'pine' ? 'elka' : k === 'dead' ? 'dead' : u < thr * 0.9 + 0.05 ? 'bereza' : 'dub';
      if (!free(x, z, sp)) continue;
      // размер: берёзы — невысокие (чуть выше человека), остальные крупнее в сердце рощи и мельче по краям, редкие «патриархи»
      let s: number;
      if (sp === 'bereza') s = 0.85 + r() * 0.5;
      else { s = (0.7 + r() * 0.42) * (0.76 + 0.44 * g); if (r() < 0.07) s *= 1.28; if (zn === 6) s *= 1.3; }
      // оттенок: рощи окрашены похоже (clump), внутри — случайный разброс
      const clump = fbm(x * 0.13 + 40, z * 0.13 + 7, 31);
      const hue = clamp((clump - 0.5) * 2.4 + (r() - 0.5) * 0.9, -1, 1), val = clamp((r() - 0.5) * 1.7 + (g - 0.5) * 0.3, -1, 1);
      const amt = sp === 'elka' ? 42 : sp === 'bereza' ? 28 : sp === 'dub' ? 52 : 15;
      const tr: Tree = { x, z, y: h - 0.05, s, rot: r() * 6.28, kind: k, sp, amt, max: amt, zone: zn, idx: 0, gi: 0, variant: Math.floor(r() * 3), hue, val, lod: 0, prot: false };
      this.trees.push(tr);
      const key = gk(Math.floor(x / HC), Math.floor(z / HC)); let a = grid.get(key); if (!a) grid.set(key, a = []); a.push(tr);
      // берёзы любят расти семейками по 2–3 деревца — получаются живые берёзовые рощицы
      if (sp === 'bereza') for (let q = 0; q < 3; q++) {
        if (r() > 0.5) continue;
        const an = r() * 6.28, dd = 1.0 + r() * 0.9, sx = x + Math.cos(an) * dd, sz = z + Math.sin(an) * dd, sh = this.heightAt(sx, sz);
        if (sh < 0.35 || avoid.some(o => dist(sx, sz, o.x, o.z) < o.r) || this.zoneAt(sx, sz) !== zn || !free(sx, sz, 'bereza')) continue;
        const sib: Tree = { ...tr, x: sx, z: sz, y: sh - 0.05, s: 0.72 + r() * 0.45, rot: r() * 6.28, variant: Math.floor(r() * 3), val: clamp(val + (r() - 0.5) * 0.6, -1, 1), hue: clamp(hue + (r() - 0.5) * 0.4, -1, 1) };
        this.trees.push(sib);
        const k2 = gk(Math.floor(sx / HC), Math.floor(sz / HC)); let a2 = grid.get(k2); if (!a2) grid.set(k2, a2 = []); a2.push(sib);
      }
    }
    this.kits = makeKits();
    const SP: Species[] = ['elka', 'bereza', 'dub', 'dead'];
    const cnt: Record<Species, number> = { elka: 0, bereza: 0, dub: 0, dead: 0 };
    this.trees.forEach((t, i) => { t.gi = i; t.idx = cnt[t.sp]++; });
    const n = Math.max(1, this.trees.length);
    this.fT = new Float32Array(n * 16); this.fF = new Float32Array(n * 16); this.fTc = new Float32Array(n * 3); this.fFc = new Float32Array(n * 3);
    this.fR = new Float32Array(n); this.fY = new Float32Array(n);
    // инстанс-меши: порода × уровень детализации × (крона / ствол); заполняются каждый кадр только видимыми деревьями
    const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, cap: number, shadow: boolean, recv: boolean) => {
      const m = new THREE.InstancedMesh(geo, mat, cap);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3); m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      m.castShadow = shadow; m.receiveShadow = recv; m.frustumCulled = false; m.count = 0;
      this.scene.add(m);
      return m;
    };
    SP.forEach((sp, si) => {
      const kit = this.kits[sp], cap = Math.max(1, cnt[sp]);
      kit.lods.forEach((lod, l) => {
        this.tMesh[si * 3 + l] = mk(lod.trunk, l === 0 ? kit.tMat : kit.tMatFar, cap, l < 2, l < 2);
        if (lod.foliage && kit.fMat) this.fMesh[si * 3 + l] = mk(lod.foliage, kit.fMat, cap, l < 2, l < 2);
      });
    });
    for (const t of this.trees) {
      const key = `${Math.floor(t.x / 8)},${Math.floor(t.z / 8)}`;
      let arr = this.treeBuckets.get(key as any as number); if (!arr) { arr = []; this.treeBuckets.set(key as any as number, arr); }
      arr.push(t);
    }
    this.buildChunks();
    this.updateForestSeason(0);
  }

  /** «лесная трава» (как в Northgard): под рощами земля темнее и зеленее, на полянах — светлая трава */
  paintForestFloor() {
    const pos = this.terrainGeo.attributes.position as THREE.BufferAttribute, n = pos.count;
    const vi = new Int32Array((W + 1) * (H + 1)).fill(-1);
    for (let k = 0; k < n; k++) vi[Math.round(pos.getZ(k)) * (W + 1) + Math.round(pos.getX(k))] = k;
    const dens = new Float32Array(n);
    for (const t of this.trees) {
      if (t.sp === 'dead') continue;
      const rr = (t.sp === 'bereza' ? 2.4 : 3.8) * Math.sqrt(t.s), w = t.sp === 'bereza' ? 0.3 : 0.5;
      for (let j = Math.max(0, Math.floor(t.z - rr)); j <= Math.min(H, Math.ceil(t.z + rr)); j++)
        for (let i = Math.max(0, Math.floor(t.x - rr)); i <= Math.min(W, Math.ceil(t.x + rr)); i++) {
          const d = Math.hypot(i - t.x, j - t.z); if (d >= rr) continue;
          const k = vi[j * (W + 1) + i]; if (k >= 0) dens[k] += w * (1 - d / rr) * (1 - d / rr);
        }
    }
    const b = this.baseColors;
    for (let k = 0; k < n; k++) {
      if (pos.getY(k) < 0.3) continue;
      const f = Math.min(0.82, dens[k]);
      b[k * 3] *= 1 - f * 0.5; b[k * 3 + 1] *= 1 - f * 0.34; b[k * 3 + 2] *= 1 - f * 0.55;
    }
  }

  private dummy = new THREE.Object3D();
  private tcol = new THREE.Color();
  updateTree(t: Tree, season: number, hidden = false) {
    const kit = this.kits[t.sp], d = this.dummy, gi = t.gi;
    const a = Math.floor(season) % 4, nx = (a + 1) % 4, ff = smooth(0.8, 1, season - Math.floor(season));
    const winter = (a === 3 ? 1 : 0) * (1 - ff) + (nx === 3 ? ff : 0) * (a === 3 ? 0 : 1);
    const alive = t.amt > 0 && !hidden;
    const sc = alive ? t.s * (0.6 + 0.4 * t.amt / t.max) : 0;
    d.position.set(t.x, t.y, t.z); d.rotation.set(0, t.rot, 0);
    const wv = 1 + t.val * 0.13 + t.hue * 0.05; // каждое дерево чуть шире / уже — форма не повторяется
    d.scale.set(sc * wv, sc, sc * wv); d.updateMatrix(); d.matrix.toArray(this.fT, gi * 16);
    // радиус и высота центра — для отсечения по камере
    this.fR[gi] = alive ? Math.max(kit.height * 0.5, kit.radius) * sc * 1.1 : 0; this.fY[gi] = kit.height * 0.5 * sc;
    const k = 1 + t.val * 0.1; this.tcol.setRGB(k, k * (1 + t.hue * 0.02), k * (1 - t.hue * 0.03));
    this.fTc[gi * 3] = this.tcol.r; this.fTc[gi * 3 + 1] = this.tcol.g; this.fTc[gi * 3 + 2] = this.tcol.b;
    this.forestDirty = true;
    if (!kit.lods[0].foliage) return;
    // лиственные зимой сбрасывают листву: крона сжимается вокруг своего центра
    const fk = kit.group === 'broad' ? 1 - 0.5 * winter : 1;
    d.position.y = t.y + kit.cy * sc * (1 - fk); d.scale.set(sc * fk * wv, sc * fk, sc * fk * wv); d.updateMatrix(); d.matrix.toArray(this.fF, gi * 16);
    const c = this.treeColor(t, kit, a, nx, ff);
    this.fFc[gi * 3] = c.r; this.fFc[gi * 3 + 1] = c.g; this.fFc[gi * 3 + 2] = c.b;
  }
  /** оттенок кроны: множитель сезона × свой оттенок дерева (рощи окрашены похоже, но каждое чуть светлее / темнее / желтее) */
  treeColor(t: Tree, kit: TreeKit, a: number, b: number, f: number) {
    const set = TREE_TINT[kit.group === 'conifer' ? 'conifer' : 'broad'];
    const A = set[a][t.variant % 3], B = set[b][t.variant % 3];
    const c = this.tcol.setRGB(lerp(A[0], B[0], f), lerp(A[1], B[1], f), lerp(A[2], B[2], f)).multiply(kit.base);
    c.r *= 1 + t.val * 0.14 + t.hue * 0.08; c.g *= 1 + t.val * 0.12 - t.hue * 0.02; c.b *= 1 + t.val * 0.1 - t.hue * 0.12;
    if (t.zone === 6 && a < 3) c.multiplyScalar(0.84); // Древняя чаща — гуще и темнее
    if (t.zone === 5) c.multiplyScalar(0.8); // болото
    return c;
  }
  updateForestSeason(s: number) {
    for (const t of this.trees) this.updateTree(t, s, this.treeHidden(t));
  }
  hiddenFn: (t: Tree) => boolean = () => false;
  treeHidden(t: Tree) { return this.hiddenFn(t); }

  /** Статистика леса за последний кадр (для отладки): сколько деревьев нарисовано на каждом уровне детализации. */
  forestStats = { visible: 0, lod: [0, 0, 0] };
  private frustum = new THREE.Frustum(); private pv = new THREE.Matrix4(); private sph = new THREE.Sphere(); private viewKey = -1;
  /**
   * Заполняет инстанс-меши ТОЛЬКО деревьями, попавшими в камеру (пирамида видимости + запас на тени).
   * Уровень детализации — по расстоянию до камеры (с гистерезисом, чтобы не мерцало на границе).
   * Перестраивается только когда камера сдвинулась или дерево изменилось.
   */
  /** Чанки леса 16×16 ед.: сначала отсекаются целые участки карты, потом — деревья только в уцелевших. */
  private chunkIdx: Int32Array[] = []; private chunkX: number[] = []; private chunkZ: number[] = [];
  private buildChunks() {
    const CK = 16, cols = Math.ceil(W / CK), rows = Math.ceil(H / CK), lists: number[][] = Array.from({ length: cols * rows }, () => []);
    this.trees.forEach((t, i) => lists[Math.min(rows - 1, Math.floor(t.z / CK)) * cols + Math.min(cols - 1, Math.floor(t.x / CK))].push(i));
    lists.forEach((l, c) => { if (!l.length) return; this.chunkIdx.push(Int32Array.from(l)); this.chunkX.push(((c % cols) + 0.5) * CK); this.chunkZ.push((Math.floor(c / cols) + 0.5) * CK); });
  }
  /** true — набор видимых деревьев перестроен (тогда и карту теней надо обновить) */
  updateForestView(cam: THREE.PerspectiveCamera): boolean {
    cam.updateMatrixWorld();
    const e = cam.matrixWorld.elements;
    const key = e[12] * 1.1 + e[13] * 1.7 + e[14] * 2.3 + e[0] * 5.1 + e[2] * 7.3 + e[6] * 11.7 + cam.aspect * 13 + cam.fov * 0.7;
    if (!this.forestDirty && Math.abs(key - this.viewKey) < 1e-4) return false;
    this.viewKey = key; this.forestDirty = false;
    this.pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); this.frustum.setFromProjectionMatrix(this.pv);
    const cnt = this.slotCount; cnt.fill(0);
    const cx = e[12], cy = e[13], cz = e[14], stats = this.forestStats; stats.visible = 0; stats.lod[0] = stats.lod[1] = stats.lod[2] = 0;
    const trees = this.trees, fR = this.fR, fT = this.fT, fF = this.fF, fTc = this.fTc, fFc = this.fFc, sph = this.sph, fr = this.frustum;
    const N2 = LOD_NEAR * LOD_NEAR, M2 = LOD_MID * LOD_MID;
    for (let c = 0; c < this.chunkIdx.length; c++) {
      sph.center.set(this.chunkX[c], 3, this.chunkZ[c]); sph.radius = 23; // 11.3 (полудиагональ) + деревья + запас на тени
      if (!fr.intersectsSphere(sph)) continue;
      const ids = this.chunkIdx[c];
      for (let n = 0; n < ids.length; n++) {
        const i = ids[n], rad = fR[i]; if (rad <= 0) continue;
        const t = trees[i], sy = t.y + this.fY[i];
        sph.center.set(t.x, sy, t.z); sph.radius = rad + 4; // +4: тени соседних деревьев падают в кадр
        if (!fr.intersectsSphere(sph)) continue;
        const dx = cx - t.x, dy = cy - sy, dz = cz - t.z, d2 = dx * dx + dy * dy + dz * dz;
        let lod = d2 < N2 ? 0 : d2 < M2 ? 1 : 2;
        if (lod !== t.lod) { // гистерезис
          const dd = Math.sqrt(d2);
          if (t.lod === 0 && dd < LOD_NEAR + 5) lod = 0;
          else if (t.lod === 1 && dd > LOD_NEAR - 5 && dd < LOD_MID + 5) lod = 1;
          else if (t.lod === 2 && dd > LOD_MID - 5) lod = 2;
        }
        t.lod = lod;
        const kit = this.kits[t.sp], slot = SPI[t.sp] * 3 + Math.min(lod, kit.lods.length - 1), q = cnt[slot]++;
        stats.visible++; stats.lod[lod]++;
        const tm = this.tMesh[slot]; if (!tm) continue;
        const ta = tm.instanceMatrix.array as Float32Array, tca = tm.instanceColor!.array as Float32Array, o = i * 16, qo = q * 16;
        for (let j = 0; j < 16; j++) ta[qo + j] = fT[o + j];
        tca[q * 3] = fTc[i * 3]; tca[q * 3 + 1] = fTc[i * 3 + 1]; tca[q * 3 + 2] = fTc[i * 3 + 2];
        const fm = this.fMesh[slot];
        if (fm) {
          const fa = fm.instanceMatrix.array as Float32Array, fca = fm.instanceColor!.array as Float32Array;
          for (let j = 0; j < 16; j++) fa[qo + j] = fF[o + j];
          fca[q * 3] = fFc[i * 3]; fca[q * 3 + 1] = fFc[i * 3 + 1]; fca[q * 3 + 2] = fFc[i * 3 + 2];
        }
      }
    }
    // россыпи камней — тоже только видимые
    for (const m of this.rockMeshes) m.count = 0;
    for (const rk of this.rocks) {
      sph.center.set(rk.x, rk.y + 0.5, rk.z); sph.radius = rk.r + 4;
      if (!fr.intersectsSphere(sph)) continue;
      const m = rk.m, q = m.count++, ma = m.instanceMatrix.array as Float32Array, ca = m.instanceColor!.array as Float32Array;
      for (let j = 0; j < 16; j++) ma[q * 16 + j] = rk.mat[j];
      ca[q * 3] = rk.col.r; ca[q * 3 + 1] = rk.col.g; ca[q * 3 + 2] = rk.col.b;
    }
    for (const m of this.rockMeshes) for (const at of [m.instanceMatrix, m.instanceColor!]) { at.clearUpdateRanges(); if (m.count > 0) at.addUpdateRange(0, m.count * at.itemSize); at.needsUpdate = true; }
    for (let s = 0; s < 12; s++) {
      for (const m of [this.tMesh[s], this.fMesh[s]]) {
        if (!m) continue;
        m.count = cnt[s];
        // грузим на GPU только заполненный диапазон матриц и цветов
        for (const at of [m.instanceMatrix, m.instanceColor!]) { at.clearUpdateRanges(); if (cnt[s] > 0) at.addUpdateRange(0, cnt[s] * at.itemSize); at.needsUpdate = true; }
      }
    }
    this.updateGrassView(cx, cy, cz);
    return true;
  }
  rocks: { m: THREE.InstancedMesh; mat: number[]; col: THREE.Color; x: number; y: number; z: number; r: number }[] = []; rockMeshes: THREE.InstancedMesh[] = [];
  fT!: Float32Array; fF!: Float32Array; fTc!: Float32Array; fFc!: Float32Array; fR!: Float32Array; fY!: Float32Array;
  tMesh: (THREE.InstancedMesh | undefined)[] = []; fMesh: (THREE.InstancedMesh | undefined)[] = [];
  private slotCount = new Int32Array(12); forestDirty = true;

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
    // россыпи камней: три варианта кластеров (валун + спутники + щебень), цвет — instanceColor
    const RV = 3, cap = 150;
    const rockMeshes = Array.from({ length: RV }, (_, i) => {
      const m = new THREE.InstancedMesh(rockClusterGeo(4 + i * 11), rockMat, cap);
      m.castShadow = true; m.receiveShadow = true; m.count = 0; m.frustumCulled = false; this.props.add(m); return m;
    });
    const rockCols = ROCK_DECOR.map(h => new THREE.Color(h));
    this.rockMeshes = rockMeshes;
    const d = new THREE.Object3D(); let n = 0;
    for (let i = 0; i < 1400 && n < RV * cap - 30; i++) {
      const x = r() * W, z = r() * H; const h = this.heightAt(x, z);
      if (h < 0.15) continue;
      const zn = this.zoneAt(x, z);
      const want = zn === 3 || zn === 4 ? 0.7 : 0.18;
      if (r() > want) continue;
      if (dist(x, z, 40, 62) < 9) continue;
      const m = rockMeshes[Math.floor(r() * RV)]; if (m.count >= cap) continue;
      const s = (0.2 + r() * (zn === 3 ? 0.9 : 0.5)) * 0.8;
      d.position.set(x, h + s * 0.1, z); d.rotation.set((r() - 0.5) * 0.4, r() * 6.28, (r() - 0.5) * 0.4); d.scale.set(s, s * (0.8 + r() * 0.5), s); d.updateMatrix();
      const rc = new THREE.Color(rockCols[Math.floor(r() * rockCols.length)]).multiplyScalar(0.85 + r() * 0.3);
      m.setMatrixAt(m.count, d.matrix); m.setColorAt(m.count, rc);
      this.rocks.push({ m, mat: d.matrix.toArray(), col: rc, x, y: h, z, r: 3.4 * s * Math.max(1, d.scale.y / s) });
      m.count++; n++;
    }
    // цветы и грибы
    const fl = new THREE.InstancedMesh(sphG(0.11, 0), new THREE.MeshStandardMaterial({ roughness: 0.7, flatShading: true }), 900);
    let fn = 0;
    const palette = FLOWER_COLORS;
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
      const b = makeBush(i % 2 === 0); b.position.set(x, this.heightAt(x, z) - 0.05, z); b.scale.setScalar(0.9 + r() * 0.6); b.rotation.y = r() * 6; this.props.add(b); this.deco.push(b);
    }
    for (let i = 0; i < 40; i++) {
      const x = r() * W, z = r() * H; if (this.heightAt(x, z) < 0.3 || r() > 0.4) continue;
      const zn = this.zoneAt(x, z); if (zn === 3 || zn === 4 || zn === 7) continue;
      if (dist(x, z, 40, 62) < 10) continue;
      const b = makeBush(false); b.position.set(x, this.heightAt(x, z) - 0.05, z); b.scale.setScalar(0.7 + r() * 0.6); this.props.add(b); this.deco.push(b);
    }
    // грибы
    for (let i = 0; i < 70; i++) {
      const x = r() * W, z = r() * H; const zn = this.zoneAt(x, z);
      if (this.heightAt(x, z) < 0.3 || ![1, 5, 6].includes(zn) || r() > 0.5) continue;
      const m = new THREE.Group(); const s = 0.5 + r() * 0.8;
      add(m, cylG(0.05, 0.07, 0.25, 5), M.white, 0, 0.12, 0); add(m, coneG(0.18, 0.15, 6), cm(zn === 6 ? 0x4ad8ff : 0xc23a2a, 0.6, zn === 6 ? 0x1a98d0 : undefined, zn === 6 ? 0.9 : 0), 0, 0.3, 0);
      m.position.set(x, this.heightAt(x, z), z); m.scale.setScalar(s); m.userData.noShadow = true; this.props.add(m); this.deco.push(m);
    }
    // тростник у воды
    for (let i = 0; i < 160; i++) {
      const x = r() * W, z = r() * H; const h = this.heightAt(x, z);
      if (h < 0.05 || h > 0.4 || this.landMetric(x, z) > 2.5) continue;
      const m = new THREE.Group();
      for (let q = 0; q < 3; q++) add(m, coneG(0.04, 1.0, 3), cm(GRASS_PROP.reed), (q - 1) * 0.12, 0.5, r() * 0.1, (r() - 0.5) * 0.3, 0, (r() - 0.5) * 0.3);
      m.position.set(x, h, z); m.userData.noShadow = true; this.props.add(m); this.deco.push(m);
    }
  }

  /** Мелкий декор (кусты, грибы, тростник — сотни отдельных мешей, т.е. сотни вызовов отрисовки) склеивается
   *  в несколько мешей на каждый квадрат карты 24×24 и материал: вызовов в разы меньше, а отсечение по камере остаётся. */
  deco: THREE.Object3D[] = [];
  batchDecor() {
    // ключ: квадрат карты + материал + «отбрасывает ли тень» (грибы и тростник — нет: тени не видно, а в теневой проход они попадали)
    const CH = 24, buckets = new Map<string, { geos: THREE.BufferGeometry[]; mat: THREE.Material; shadow: boolean }>();
    for (const g of this.deco) {
      g.updateMatrixWorld(true);
      const ck = `${Math.floor(g.position.x / CH)},${Math.floor(g.position.z / CH)}`, shadow = !g.userData.noShadow;
      g.traverse(o => {
        const m = o as THREE.Mesh; if (!m.isMesh) return;
        const geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
        for (const name of Object.keys(geo.attributes)) if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name);
        geo.applyMatrix4(m.matrixWorld);
        const mat = m.material as THREE.Material, key = `${ck}|${mat.uuid}|${shadow ? 1 : 0}`;
        let b = buckets.get(key); if (!b) buckets.set(key, b = { geos: [], mat, shadow });
        b.geos.push(geo);
      });
      this.props.remove(g);
    }
    for (const b of buckets.values()) {
      const merged = mergeGeometries(b.geos, false); if (!merged) continue;
      for (const gg of b.geos) gg.dispose();
      const mesh = new THREE.Mesh(merged, b.mat); mesh.castShadow = b.shadow; mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false; // геометрия уже в мировых координатах — матрица всегда единичная
      this.props.add(mesh);
    }
    this.deco = [];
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
      const op = oakParts(4.6, 0, 21);
      const trunk = new THREE.Mesh(op.trunk, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, color: new THREE.Color(0.85, 0.9, 0.9) })); trunk.scale.setScalar(3.2); trunk.castShadow = true; g.add(trunk);
      const fol = new THREE.Mesh(op.foliage, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, color: new THREE.Color(0.62, 1.1, 1.0) })); fol.scale.setScalar(3.2); fol.castShadow = true; g.add(fol); (this.specials as any).groveFoliage = fol;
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

  /* ---------- границы зон ----------
     Мягкая светящаяся линия, нарисованная на прозрачной «накладке» поверх земли: широкое еле заметное гало,
     средний ореол и тонкая сердцевина. Все линии одного цвета рисуются одним штрихом — на стыках нет «двойной» яркости. */
  borderLines: [number, number, number, number][] = [];
  borderCv!: HTMLCanvasElement; borderTex!: THREE.CanvasTexture;
  buildBorders() {
    for (let cz = 0; cz < GH; cz++) for (let cx = 0; cx < GW; cx++) {
      const i = cz * GW + cx; const a = this.zoneGrid[i];
      if (!this.landGrid[i]) continue;
      if (cx + 1 < GW && this.zoneGrid[i + 1] !== a && this.landGrid[i + 1]) { this.borderLines.push([(cx + 1) * CS, cz * CS, (cx + 1) * CS, (cz + 1) * CS]); this.borderSegs.push([a, this.zoneGrid[i + 1]]); }
      if (cz + 1 < GH && this.zoneGrid[i + GW] !== a && this.landGrid[i + GW]) { this.borderLines.push([cx * CS, (cz + 1) * CS, (cx + 1) * CS, (cz + 1) * CS]); this.borderSegs.push([a, this.zoneGrid[i + GW]]); }
    }
    const S = BORDER_PX;
    this.borderCv = document.createElement('canvas'); this.borderCv.width = W * S; this.borderCv.height = H * S;
    this.borderTex = new THREE.CanvasTexture(this.borderCv); this.borderTex.colorSpace = THREE.SRGBColorSpace; this.borderTex.anisotropy = 4;
    // границы рисуются прямо в шейдере земли (см. buildTerrain): отдельного меша больше нет
    this.terrainU.uBorder.value = this.borderTex;
    this.setBorderColors(ZONES.map(() => 0), ZONES.map(() => false));
  }
  setBorderColors(own: number[], hostile: boolean[]) {
    const ctx = this.borderCv.getContext('2d')!, S = BORDER_PX;
    ctx.clearRect(0, 0, this.borderCv.width, this.borderCv.height);
    const groups = new Map<string, number[]>();
    this.borderSegs.forEach(([a, b], s) => {
      const o = Math.max(own[a], own[b]), hz = hostile[a] || hostile[b];
      // нейтральная — глухой тёмно-красный, ваша земля — тёплый алый, враждебный район — кровавый (всё приглушено и прозрачно)
      let r = 150, g = 52, bl = 46;
      if (hz) { r = 190; g = 38; bl = 40; }
      r = lerp(r, 214, o); g = lerp(g, 74, o); bl = lerp(bl, 54, o);
      const key = `${Math.round(r / 6) * 6},${Math.round(g / 6) * 6},${Math.round(bl / 6) * 6}`;
      let arr = groups.get(key); if (!arr) groups.set(key, arr = []); arr.push(s);
    });
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const passes: [number, number][] = [[3.2, 0.04], [1.5, 0.085], [0.6, 0.22], [0.18, 0.3]];
    for (const [key, segs] of groups) for (const [wd, al] of passes) {
      ctx.beginPath();
      for (const s of segs) { const [x0, z0, x1, z1] = this.borderLines[s]; ctx.moveTo(x0 * S, z0 * S); ctx.lineTo(x1 * S, z1 * S); }
      ctx.strokeStyle = `rgba(${key},${al})`; ctx.lineWidth = wd * S; ctx.stroke();
    }
    this.borderTex.needsUpdate = true;
  }

  /* ---------- трава: пучки травинок (как кисть художника) ----------
     Раньше: один InstancedMesh на 14 000 крупных однотонных пучков (210 000 треугольников), всегда целиком, без отсечения —
     отсюда и нагрузка, и «пластиковый газон». Теперь:
       • пучок — 9 тонких травинок по одному треугольнику (9 тр. вместо 15), мельче и с градиентом «тёмное основание → светлый кончик»;
       • у каждого пучка свой оттенок (светлее / темнее, жёлто-зелёный, редкие сухие), своя высота и ширина;
       • пучки разложены по чанкам 24×24 ед.: рисуются только чанки в кадре, дальше ~50 ед. — реже, дальше ~84 — совсем нет. */
  grassChunks: { mesh: THREE.InstancedMesh; cx: number; cz: number; n: number; idx: Int32Array; jit: Float32Array }[] = [];
  grassOn = true; grassQ = 1; grassCount = 0;
  genGrass() {
    const r = rng(31), parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * 6.283 + r() * 0.8, h = 0.2 + r() * 0.28, w = 0.02 + r() * 0.012, lean = 0.04 + r() * 0.17, rad = 0.015 + r() * 0.07;
      const ox = Math.cos(a) * rad, oz = Math.sin(a) * rad, dx = -Math.sin(a), dz = Math.cos(a), lx = Math.cos(a) * lean, lz = Math.sin(a) * lean;
      const bv = 0.46 + r() * 0.2, tv = 0.95 + r() * 0.25;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([ox - dx * w, 0, oz - dz * w, ox + dx * w, 0, oz + dz * w, ox + lx, h, oz + lz], 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute([bv, bv * 1.1, bv * 0.9, bv, bv * 1.1, bv * 0.9, tv * 1.1, tv * 1.08, tv * 0.74], 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
      g.setIndex([0, 1, 2]); parts.push(g);
    }
    const geo = mergeGeometries(parts, false)!;
    const mat = softPlant(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }), false, 0.16);
    // раскладываем пучки по чанкам (порядок внутри чанка случайный — «первые k» всегда равномерная выборка для разрежения вдали)
    const CK = 24, cols = Math.ceil(W / CK), rows = Math.ceil(H / CK);
    const lists: { x: number; z: number; h: number; m: number[]; jit: number[] }[][] = Array.from({ length: cols * rows }, () => []);
    const d = new THREE.Object3D(); let n = 0; const cap = 16000;
    for (let tries = 0; tries < 100000 && n < cap; tries++) {
      const x = 1 + r() * (W - 2), z = 1 + r() * (H - 2), h = this.heightAt(x, z);
      if (h < 0.42) continue;
      const zn = this.zoneAt(x, z);
      if ((zn === 3 || zn === 4) && r() > 0.45) continue;
      if (dist(x, z, 40, 62) < 8 && r() > 0.12) continue;
      const s = 0.45 + r() * 0.6;
      d.position.set(x, h - 0.02, z); d.rotation.set((r() - 0.5) * 0.14, r() * 6.28, (r() - 0.5) * 0.14); d.scale.set(s * (0.75 + r() * 0.5), s * (0.7 + r() * 0.75), s * (0.75 + r() * 0.5)); d.updateMatrix();
      const dry = r() < 0.12 ? 0.4 + r() * 0.6 : 0, dark = r() < 0.14 ? 0.7 : 1;
      lists[Math.min(rows - 1, Math.floor(z / CK)) * cols + Math.min(cols - 1, Math.floor(x / CK))].push({ x, z, h, m: d.matrix.toArray(), jit: [dark * (0.82 + r() * 0.36), (r() - 0.5) * 2, dry] });
      n++;
    }
    lists.forEach((l, c) => {
      if (!l.length) return;
      const m = new THREE.InstancedMesh(geo, mat, l.length);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(l.length * 3), 3);
      const idx = new Int32Array(l.length), jit = new Float32Array(l.length * 3);
      l.forEach((t, i) => { m.instanceMatrix.array.set(t.m, i * 16); idx[i] = Math.round(t.z) * (W + 1) + Math.round(t.x); jit.set(t.jit, i * 3); });
      m.receiveShadow = true; m.instanceMatrix.needsUpdate = true;
      const ccx = ((c % cols) + 0.5) * CK, ccz = (Math.floor(c / cols) + 0.5) * CK;
      m.boundingSphere = new THREE.Sphere(new THREE.Vector3(ccx, 2, ccz), CK * 0.75 + 3); // frustumCulled остаётся включённым — чанки вне кадра не рисуются
      this.props.add(m);
      this.grassChunks.push({ mesh: m, cx: ccx, cz: ccz, n: l.length, idx, jit });
    });
    this.grassCount = n;
  }
  /** густота травы по настройке качества: на слабых устройствах пучков меньше */
  setGrassQuality(q: 'low' | 'medium' | 'high') { this.grassQ = q === 'high' ? 1 : q === 'medium' ? 0.55 : 0.25; this.forestDirty = true; }
  /** разрежение травы по расстоянию до камеры (вызывается из updateForestView) */
  private updateGrassView(cx: number, cy: number, cz: number) {
    for (const c of this.grassChunks) {
      const d = Math.hypot(cx - c.cx, cy - 1, cz - c.cz) - 12;
      const cnt = Math.floor(c.n * this.grassQ * (d < 50 ? 1 : d < 84 ? 0.35 : 0));
      c.mesh.count = cnt; c.mesh.visible = this.grassOn && cnt > 0;
    }
  }
  /** цвет пучка = цвет земли в этой точке (сезонный) × светлее × свой оттенок; зимой под снегом травы не видно */
  updateGrass(a: number, f: number) {
    if (!this.grassChunks.length) return;
    const snow = a === 3 ? 1 - f : a === 2 ? f : 0;
    this.grassOn = snow < 0.55; this.forestDirty = true;
    const col = this.terrainGeo.attributes.color as THREE.BufferAttribute;
    for (const c of this.grassChunks) {
      const ic = c.mesh.instanceColor!;
      for (let i = 0; i < c.n; i++) {
        const k = c.idx[i], j = c.jit[i * 3], hue = c.jit[i * 3 + 1], dry = c.jit[i * 3 + 2];
        ic.setXYZ(i, col.getX(k) * 2.1 * j * (1 + hue * 0.1 + dry * 0.35), col.getY(k) * 2.35 * j * (1 + hue * 0.03 - dry * 0.08), col.getZ(k) * 1.7 * j * (1 - hue * 0.1 - dry * 0.4));
      }
      ic.needsUpdate = true;
    }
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
