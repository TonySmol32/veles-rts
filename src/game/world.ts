import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ZONES, MAPCFG, SB_GRAD_BANDITS, SB_GRAD_DEN, S1_DEN, S1_BEAR, SB_ROCKS, ROCKS_STONY } from './defs';
import { buildMountain } from './mountain';
import { clamp, dist, fbm, lerp, rng, smooth } from './util';
import { add, boxG, cylG, sphG, coneG, M, cm } from './models';
import {
  rockGeo, rockClusterGeo, makeStoneNode, rockMat,
} from './nature';
import { SNOW_U, TREE_U, GROUND_U, applySnow } from './fx';
import { leafState, litterTexture, autumnProgress, autumnTint } from './leaves';
import { Shrubs } from './shrubs';
import { WaterReflection, makeWaterUniforms, WATER_HEAD, WATER_MAP, WATER_NORMAL, WATER_FINAL } from './water';
import { Underwater } from './underwater';
import { SEASON_TINT, WATER_SEASON, TREE_TINT, ROCK_DECOR, GRASS_PROP, terrainTone } from './palette';
import { makeKits, softPlant, attachShadowProxy, groveOak, NVAR, type Species, type TreeKit } from './trees';
import { settings } from './settings';
import { opt } from './perf';
import { Fog, fogU, installFogPatch, EAST_X1, EAST_X2, EXT_X, EXT_Z, EXT_W, OUT_B } from './fog';
import { setHeightField } from './look';
import { RAIN_U } from './rain';
import { Flora } from './flora';
import { ShrineScene } from './shrineScene';
import { PlantMask } from './plantmask';
import { Trample, bendShader } from './trample';
import { SnowTracks, TRACK_U } from './snowtracks';
import { blob, mergeAll, ramp, pal3, type ColorFn } from './stylize';

export const W = 160, H = 110, CS = 2, GW = 80, GH = 55;
/** пикселей на единицу карты в текстуре границ зон */
const BORDER_PX = 8;
/** Сколько деревьев растёт (множитель плотности): ≈ вдвое меньше прежнего. */
const FOREST_K = 1.05;
/** Запас древесины Соснового бора (район 2 основной карты) в «деревьях по 42 ед.»: ≈5000 деревьев */
/** Первый Град (не песочница): в лесах нет каменных россыпей, каменистой земли, гальки и мёртвой травы — только живой лес */
const s1Forests = () => MAPCFG.free && !MAPCFG.sandbox;
/** обучение и Первый Град: номер района 3 здесь — южный лес, а не Железные горы, поэтому «горного» грунта нет */
const noMountains = () => MAPCFG.tutorial && !MAPCFG.sandbox;
/** песочница «Тёмные Скалы»: 9 участков под гигантской скалой-стеной (см. defs.SB_ROCKS) */
const rocks = () => MAPCFG.sandbox === 'rocks';
/** «каменистый» район: камень, редкие сухие травы, гальки много, зелёных пучков почти нет */
const stony = (zn: number) => (rocks() ? ROCKS_STONY.includes(zn) : (zn === 3 || zn === 4) && !s1Forests());

const PINE_WOOD_TREES = 5000;
/** Дальности смены уровня детализации деревьев (ед. от камеры): ближний LOD0 → LOD1 → LOD2.
 *  Камера держится в пределах CAM_MIN_DIST–95 ед. (scale.ts). LOD0 — всё, что мы видим в центре кадра даже на самом дальнем зуме (≈118 ед.),
 *  LOD1 (тот же силуэт, меньше полигонов, с тенями) — до ≈195, LOD2 — только у самого горизонта, уже в дымке. Смена уровня в зоне, где игрок рассматривает карту, не происходит. */
const LOD_NEAR = 118, LOD_MID = 195;
/** Число слотов инстанс-мешей: порода × вариант формы × уровень детализации */
const NV = NVAR, SLOTS = 4 * NV * 3;
const SPI: Record<Species, number> = { elka: 0, bereza: 1, dub: 2, dead: 3 };

/* ---------- туман войны: см. fog.ts ---------- */
export { fogU, installFogPatch };

export interface Tree { vi?: number; x: number; z: number; y: number; s: number; rot: number; kind: 'pine' | 'broad' | 'dead'; sp: Species; amt: number; max: number; zone: number; idx: number; gi: number; variant: number; hue: number; val: number; lod: number; prot: boolean; scn?: boolean; done?: boolean; }
export interface RNode { id: number; kind: 'stone' | 'iron'; x: number; z: number; amt: number; max: number; zone: number; group: THREE.Group; r: number; }

/** Трава без мерцания.
 *  • Трава НЕ исчезает с расстоянием вообще (раньше растворялась с 46–80 ед. — при отдалении камеры поляны лысели). Чтобы далёкие травинки не мерцали,
 *    они расширяются до ≈1.4 пикселя экрана.
 *  • Тень берётся в точке основания пучка, а не в каждом пикселе травинки: травинка тоньше текселя карты теней, и тень на ней
 *    «кипела» (то свет, то тень от кадра к кадру) — это и был блеск/мерцание. Теперь пучок освещён целиком, как земля под ним. */
function grassStable(mat: THREE.Material) {
  const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = function (this: THREE.Material, shader: any, renderer: any) {
    prev.call(this, shader, renderer);
    shader.uniforms.uSnowG = SNOW_U; shader.uniforms.uWetG = RAIN_U.uWet;
    shader.fragmentShader = 'uniform float uWetG;\n' + shader.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight *= mix(1.0, 0.7, uWetG);\n#include <opaque_fragment>');
    shader.vertexShader = 'attribute vec3 aGw; uniform float uSnowG;\n' + shader.vertexShader
      .replace('#include <project_vertex>', `{
          vec3 gp_ = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          float gh_ = fract(sin(dot(gp_.xz, vec2(12.9898, 78.233))) * 43758.5453);
          // травинка не тоньше ≈1.4 пикселя экрана: тоньше пикселя она то попадает в выборки MSAA, то нет — отсюда «сыпется» при движении камеры
          float sc_ = max(length(instanceMatrix[0].xyz), 0.2);
          transformed += aGw * max(0.0, distance(gp_, cameraPosition) * 0.0016 / sc_ - 0.045);
          // под снег трава уходит, а когда снег тает — вырастает из земли (у каждого пучка своя очередь)
          float gk_ = smoothstep(gh_ * 0.55, gh_ * 0.55 + 0.35, 1.0 - uSnowG); gk_ = 1.0 - (1.0 - gk_) * (1.0 - gk_);
          transformed *= gk_;
        }
        #include <project_vertex>`)
      .replace('#include <shadowmap_vertex>', `#ifdef USE_SHADOWMAP
          vec4 wpSave_ = worldPosition;
          worldPosition = modelMatrix * (instanceMatrix * vec4(0.0, 0.12, 0.0, 1.0));
        #endif
        #include <shadowmap_vertex>
        #ifdef USE_SHADOWMAP
          worldPosition = wpSave_;
        #endif`);
    bendShader(shader, 0.4); // пучки пригибаются под юнитами
  };
  mat.customProgramCacheKey = () => key + '|grassStable|bend';
  mat.needsUpdate = true;
  return mat;
}

/** То же для папоротников и прочей зелени: «уходят» под снег и прорастают, когда он тает. */
function snowSink(mat: THREE.Material) {
  const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = function (this: THREE.Material, shader: any, renderer: any) {
    prev.call(this, shader, renderer);
    shader.uniforms.uSnowG = SNOW_U; shader.uniforms.uWetG = RAIN_U.uWet;
    // листья папоротника освещаются одинаково с обеих сторон (иначе изнанка тёмная), плюс страховка от NaN / Inf в пикселе
    shader.fragmentShader = 'uniform float uWetG;\n' + shader.fragmentShader
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n#ifdef DOUBLE_SIDED\n  normal *= faceDirection;\n#endif')
      .replace('#include <opaque_fragment>', 'outgoingLight *= mix(1.0, 0.7, uWetG);\noutgoingLight = max(outgoingLight, vec3(0.0));\nif (any(isnan(outgoingLight)) || any(isinf(outgoingLight))) outgoingLight = diffuseColor.rgb * 0.45;\n#include <opaque_fragment>');
    shader.vertexShader = 'uniform float uSnowG;\n' + shader.vertexShader.replace('#include <project_vertex>', `{
        vec3 sp_ = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        float sh_ = fract(sin(dot(sp_.xz, vec2(12.9898, 78.233))) * 43758.5453);
        float sg_ = smoothstep(sh_ * 0.55, sh_ * 0.55 + 0.35, 1.0 - uSnowG); sg_ = 1.0 - (1.0 - sg_) * (1.0 - sg_);
        transformed *= sg_;
      }
      #include <project_vertex>`).replace('#include <shadowmap_vertex>', `#ifdef USE_SHADOWMAP
          vec4 wpSave_ = worldPosition;
          worldPosition = modelMatrix * (instanceMatrix * vec4(0.0, 0.12, 0.0, 1.0));
        #endif
        #include <shadowmap_vertex>
        #ifdef USE_SHADOWMAP
          worldPosition = wpSave_;
        #endif`);
    bendShader(shader, 0.5); // папоротники тоже пригибаются
  };
  mat.customProgramCacheKey = () => key + '|snowSink|bend';
  mat.needsUpdate = true;
  return mat;
}

const GROUND_PATCH: [number, number][] = [[0.3, 0.45], [0.75, 0.8], [1, 1], [0.7, 0.75]]; // [пожухлая, пожелтевшая] — весна, лето, осень, зима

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
  terrainU = { uMacro: { value: null as THREE.Texture | null }, uBorder: { value: null as THREE.Texture | null }, uWorld: { value: new THREE.Vector2(W, H) }, uDirtTex: { value: null as THREE.Texture | null }, uRockTex: { value: null as THREE.Texture | null }, uTramp: { value: null as THREE.Texture | null }, uMacro2: { value: null as THREE.Texture | null }, uShoreTex: { value: null as THREE.Texture | null }, uMacro3: { value: null as THREE.Texture | null } };
  /** «утоптанность» земли: 2 пикселя на единицу карты, рисуется при постройке зданий (stampDirt) */
  private trampData = new Uint8Array(W * 2 * H * 2);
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
  /** древнее капище: тотемы, постамент и Шар духов (shrineScene.ts) */
  shrineScene: ShrineScene | null = null;
  wisps: THREE.Mesh[] = [];
  ripples: THREE.Mesh[] = [];
  flats = rocks() ? [{ x: 26, z: 23, r: 25, h: 1.0 }, { x: SB_ROCKS.mountain.x, z: SB_ROCKS.mountain.z, r: 21, h: 1.1 }, { x: 24, z: 56, r: 14, h: 1.0 }, ...SB_ROCKS.caves.map(c => ({ x: c.x, z: c.z, r: 6, h: 1.1 }))] : MAPCFG.tutorial ? [{ x: 44, z: 56, r: 24, h: 0.75 }, { x: 88, z: 56, r: 27, h: 1.0 }, ...(MAPCFG.sandbox === 'grad' ? [{ x: SB_GRAD_BANDITS.x, z: SB_GRAD_BANDITS.z, r: 11, h: 1.1 }, { x: SB_GRAD_DEN.x, z: SB_GRAD_DEN.z, r: 7, h: 0.95 }] : [])] : [
    { x: 40, z: 62, r: 22, h: 1.0 }, { x: 116, z: 20, r: 11, h: 1.2 }, { x: 114, z: 56, r: 9, h: 1.0 }, { x: 146, z: 62, r: 10, h: 1.7 },
    { x: 92, z: 86, r: 7, h: 0.9 }, { x: 94, z: 16, r: 6, h: 1.4 }, { x: 38, z: 24, r: 10, h: 0.9 },
  ];
  ponds = rocks() ? [SB_ROCKS.lake] : MAPCFG.tutorial ? [] as { x: number; z: number; r: number }[] : [{ x: 114, z: 99, r: 4.5 }, { x: 129, z: 86, r: 3.6 }, { x: 28, z: 32, r: 4.6 }];
  hSeed = 3;
  /** маски посадки: где можно расти растениям (вода, пляж, вытоптанное, постройки, ресурсы — нельзя) */
  plant!: PlantMask;
  /** карта пригибания травы: юниты оставляют в ней след, шейдеры растений его читают */
  trample!: Trample;
  snowTracks!: SnowTracks;
  /** колоски, сизая и багряная трава, рогоз, цветы и грибы (flora.ts) */
  flora!: Flora;
  protGrove = MAPCFG.tutorial ? { x: -60, z: -60, r: 1 } : { x: 114, z: 56, r: 9 };
  /** кусты с ягодами на Ягодной поляне — сюда ходят собирать ягоды свободные крестьяне */
  berrySpots: { x: number; z: number }[] = [];
  /** кусты и ягодные кусты — листовые кластеры, как у деревьев (shrubs.ts) */
  shrubs = new Shrubs();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    fogU.mainland.value = this.mainland ? 1 : 0;
    this.genHeights();
    setHeightField(this.hv, W, H);
    this.genExt();
    this.genZones();
    this.buildTerrain();
    this.buildWater();
    this.buildUnderwater();
    this.genTrees();
    this.paintForestFloor();
    this.genNodes();
    this.genDecor();
    this.trample = new Trample(W, H);
    this.snowTracks = new SnowTracks(W, H);
    this.plant = new PlantMask(this, W, H);
    this.genGrass();
    this.genScatter();
    this.flora = new Flora(this);
    this.batchDecor();
    this.genSpecials();
    this.buildBorders();
    scene.add(this.props);
    this.freezeStatics();
  }

  /** Статичные меши с единичной матрицей не пересчитывают её каждый кадр. */
  private freezeStatics() {
    const still: (THREE.Object3D | undefined)[] = [this.terrain, ...this.terrainChunks, ...this.grassChunks.map(c => c.mesh), ...this.scatter.map(c => c.mesh), ...this.rockMeshes, ...this.tMesh, ...this.fMesh, ...this.farChunks];
    for (const o of still) if (o) o.matrixAutoUpdate = false;
  }

  /** «Картинная» суша востока: на игровую карту (hv) не влияет, только на вид. За восточным краем остров продолжается материком
   *  (лес — но лишь узкой полосой: дальше край мира скрыт дымкой, см. OUT_A / OUT_B в fog.ts), а берег в северо-восточном и юго-восточном углах плавно уходит в сушу. */
  landMetric(x: number, z: number, vis = false) {
    if (rocks()) { // прямоугольная карта: суша везде; игровой край — узкая «кромка» (юниты не выйдут), а за ней картинный лес и скала
      let L = 60;
      if (!vis) {
        const d = Math.min(x - 3, W - 3 - x, z - 3, H - 3 - z) + (fbm(x * 0.15, z * 0.15, 11) - 0.5) * 2.2;
        L = d * 1.6;
      }
      if (x >= 0 && x <= W && z >= 0 && z <= H) for (const p of this.ponds) L = Math.min(L, dist(x, z, p.x, p.z) - p.r + (fbm(x * 0.2, z * 0.2, 4) - 0.5) * 1.5);
      return L;
    }
    const ex = (x - 80) / 82, ez = (z - 55) / 57;
    const r = Math.sqrt(ex * ex + ez * ez) + (fbm(x * 0.05, z * 0.05, 11) - 0.5) * 0.2;
    let L = (1 - r) * 55 + (vis ? 170 * smooth(EAST_X1, EAST_X2, x) : 0);
    if (MAPCFG.tutorial) { // обучающая карта: широкий материк, море только на западе (извилистый берег)
      const coast = 25 + 4 * Math.sin(z * 0.06 + 1) + (fbm(x * 0.04, z * 0.04, 11) - 0.5) * 6;
      L = Math.min(L + 22, (x - coast) * 1.15);
    }
    if (vis && this.mainland) L = Math.max(L, -this.lakeMetric(x, z)); // картинный «материк»: вокруг острова суша, водой остаётся только озеро
    if (x >= 0 && x <= W && z >= 0 && z <= H) for (const p of this.ponds) L = Math.min(L, dist(x, z, p.x, p.z) - p.r + (fbm(x * 0.2, z * 0.2, 4) - 0.5) * 1.5);
    return L;
  }
  /** Большая карта: вокруг острова со всех сторон лес (картинный мир за краем карты), а водой остаётся одно огромное озеро — только у Каменистого берега,
   *  в юго-западном углу: оно омывает юго-западный берег острова и выходит за западный и южный края карты, но не тянется вдоль всего запада, как раньше
   *  (там, где прежде было «море», теперь лес — берег озера упирается в западную границу примерно на уровне z ≈ 70, а на юге — в район x ≈ 60).
   *  Только картинка (игровая карта hv не меняется). >0 внутри озера, примерно в единицах длины от берега. */
  lakeMetric(x: number, z: number) {
    const ex = (x + 60) / 135, ez = (z - 150) / 90;
    const r = Math.sqrt(ex * ex + ez * ez) + (fbm(x * 0.03, z * 0.03, 17) - 0.5) * 0.16 + (fbm(x * 0.09, z * 0.09, 23) - 0.5) * 0.05;
    return (1 - r) * 100;
  }
  /** на большой карте картинный мир окружает остров со всех сторон (EXT_W на запад, EXT_Z на север и юг, EXT_X на восток) */
  mainland = !MAPCFG.tutorial || rocks();
  extW = MAPCFG.tutorial && !rocks() ? 0 : EXT_W;
  rawHeight(x: number, z: number, vis = false) {
    const far = x < 0 || x > W || z < 0 || z > H; // за краем карты горы, поляны и холмы зон не нужны — только общий рельеф
    if (rocks()) {
      let h = 1.2 + (fbm(x * 0.035, z * 0.035, this.hSeed) - 0.5) * 1.5 + (fbm(x * 0.12, z * 0.12, 8) - 0.5) * 0.4;
      if (!far) {
        const rk = Math.max(smooth(46, 58, x), smooth(68, 78, z)); // каменные районы — неровный рельеф с валами; стоянка и лес — ровнее
        h += rk * (fbm(x * 0.06 + 9, z * 0.06 + 4, 29) - 0.5) * 2.0 + rk * (fbm(x * 0.2, z * 0.2, 33) - 0.5) * 0.5;
        for (const f of this.flats) { const t = smooth(f.r, f.r * 0.45, dist(x, z, f.x, f.z)); h = lerp(h, f.h + (fbm(x * 0.2, z * 0.2, 2) - 0.5) * 0.12, t); }
      }
      if (vis) h += this.cliffAt(x, z);
      return lerp(-1.5, h, smooth(0, 6, this.landMetric(x, z, vis)));
    }
    let h = 0.6 + fbm(x * 0.035, z * 0.035, this.hSeed) * 2.4 + fbm(x * 0.12, z * 0.12, 8) * 0.5;
    if (!far && !MAPCFG.tutorial) {
      // горы в железной зоне
      const dm = dist(x, z, 82, 24);
      h += smooth(28, 6, dm) * (1.6 + fbm(x * 0.09, z * 0.09, 21) * 3.4);
      h += smooth(14, 2, dist(x, z, 146, 62)) * 0.6;
      for (const f of this.flats) { const t = smooth(f.r, f.r * 0.45, dist(x, z, f.x, f.z)); h = lerp(h, f.h + (fbm(x * 0.2, z * 0.2, 2) - 0.5) * 0.15, t); }
    }
    if (!far && MAPCFG.tutorial) for (const f of this.flats) { const t = smooth(f.r, f.r * 0.45, dist(x, z, f.x, f.z)); h = lerp(h, f.h + (fbm(x * 0.2, z * 0.2, 2) - 0.5) * 0.12, t); }
    const L = this.landMetric(x, z, vis);
    const t = smooth(0, 6, L);
    return lerp(-1.5, h, t);
  }

  /** Гигантская скала-стена (только картинка): закрывает весь север карты и уходит по востоку вниз до середины, где сменяется лесом. */
  cliffAt(x: number, z: number) {
    const nw = smooth(3.5, -5, z);
    const ew = smooth(W - 4, W + 4, x) * (1 - smooth(30, 50, z));
    const w = Math.max(nw, ew);
    if (w <= 0) return 0;
    const jag = 0.78 + 0.5 * fbm(x * 0.07 + 3, z * 0.07 + 8, 61) + (fbm(x * 0.22, z * 0.22, 63) - 0.5) * 0.35;
    return w * 17 * jag + w * (fbm(x * 0.5, z * 0.5, 65) - 0.5) * 1.6;
  }

  /* ---------- «материк» за восточным краем (только картинка) ---------- */
  /** сетка картинных высот: узел = 1 ед.; x от egX0 до W + EXT_X, z от −EXT_Z до H + EXT_Z */
  eg!: Float32Array; egX0 = MAPCFG.tutorial && !rocks() ? 96 : -EXT_W; egNX = 0; egNZ = 0;
  genExt() {
    const x0 = this.egX0, nx = W + EXT_X - x0 + 1, nz = H + 2 * EXT_Z + 1;
    this.egNX = nx; this.egNZ = nz; this.eg = new Float32Array(nx * nz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) this.eg[j * nx + i] = this.rawHeight(x0 + i, j - EXT_Z, true);
  }
  /** картинная высота в узле целочисленной сетки */
  visAt(i: number, j: number) {
    if (this.egX0 > 0 && i < this.egX0) return this.hv[clamp(j, 0, H) * (W + 1) + Math.max(0, i)];
    return this.eg[(clamp(j, -EXT_Z, H + EXT_Z) + EXT_Z) * this.egNX + (clamp(i, this.egX0, W + EXT_X) - this.egX0)];
  }
  visHeightAt(x: number, z: number) {
    if (this.egX0 > 0 && x < this.egX0) return this.heightAt(x, z);
    const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
    return lerp(lerp(this.visAt(i, j), this.visAt(i + 1, j), fx), lerp(this.visAt(i, j + 1), this.visAt(i + 1, j + 1), fx), fz);
  }
  /** нормаль по разности картинных высот — одинакова по обе стороны шва между картой и материком */
  private visNormal(x: number, z: number, out: THREE.Vector3) {
    out.set(this.visAt(x - 1, z) - this.visAt(x + 1, z), 2, this.visAt(x, z - 1) - this.visAt(x, z + 1)).normalize();
  }
  private patchEdgeNormals(g: THREE.BufferGeometry) {
    const nor = g.attributes.normal as THREE.BufferAttribute, v = new THREE.Vector3(), S1 = W + 1;
    const set = (i: number, j: number) => { this.visNormal(i, j, v); nor.setXYZ(j * S1 + i, v.x, v.y, v.z); };
    for (let j = 0; j <= H; j++) { set(W, j); if (this.mainland) set(0, j); }
    for (let i = this.mainland ? 0 : EAST_X1 - 4; i < W; i++) { set(i, 0); set(i, H); }
  }
  farChunks: THREE.Mesh[] = []; private farBase: Float32Array[] = [];
  /** Земля за краем карты: восток и продолжения севера / юга. Тот же материал и шейдер, что у земли карты, чанки 40×40 с отсечением по камере. */
  private buildFarLand(mat: THREE.Material) {
    const CKF = 40, X1 = this.mainland ? -this.extW : EAST_X1 - 4;
    const parts: [number, number, number, number][] = [[W, W + EXT_X, -EXT_Z, H + EXT_Z], [X1, W, -EXT_Z, 0], [X1, W, H, H + EXT_Z]];
    if (this.mainland) parts.push([-this.extW, 0, 0, H]); // запад: полоса между краем карты и озером / лесом
    const m: number[] = [], nrm = new THREE.Vector3();
    for (const [px0, px1, pz0, pz1] of parts) for (let z0 = pz0; z0 < pz1; z0 += CKF) for (let x0 = px0; x0 < px1; x0 += CKF) {
      const x1 = Math.min(px1, x0 + CKF), z1 = Math.min(pz1, z0 + CKF), nx = x1 - x0 + 1, nz = z1 - z0 + 1, n = nx * nz;
      const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), spl = new Float32Array(n * 3), uv = new Float32Array(n * 2);
      let k = 0;
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) {
        const x = x0 + i, z = z0 + j, h = this.visAt(x, z);
        pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z; uv[k * 2] = x / W; uv[k * 2 + 1] = 1 - z / H;
        this.visNormal(x, z, nrm); nor[k * 3] = nrm.x; nor[k * 3 + 1] = nrm.y; nor[k * 3 + 2] = nrm.z;
        // цвет: те же зоны и тот же общий тон, что у земли карты; под лесом темнее
        this.zoneMetric(x, z, m);
        let mn = 1e9; for (const v of m) mn = Math.min(mn, v);
        let r = 0, gg = 0, b = 0, ws = 0;
        for (let q = 0; q < m.length; q++) { const w = Math.exp(-(m[q] - mn) / 2.6); r += ZONES[q].color[0] * w; gg += ZONES[q].color[1] * w; b += ZONES[q].color[2] * w; ws += w; }
        r /= ws; gg /= ws; b /= ws;
        const v = 1 + (fbm(x * 0.25, z * 0.25, 6) - 0.5) * 0.35 + (fbm(x * 0.8, z * 0.8, 9) - 0.5) * 0.18;
        r *= v; gg *= v; b *= v;
        const sand = smooth(0.7, 0.1, h); r = lerp(r, 0.78, sand * 0.8); gg = lerp(gg, 0.7, sand * 0.8); b = lerp(b, 0.5, sand * 0.8);
        const sl = smooth(2.2, 3.8, h); { const sk = rocks() ? Math.min(1, sl * 0.6 + smooth(4, 8, h) * 0.4) : sl * 0.6; r = lerp(r, rocks() && h > 4 ? 0.36 : 0.52, sk); gg = lerp(gg, rocks() && h > 4 ? 0.35 : 0.5, sk); b = lerp(b, rocks() && h > 4 ? 0.35 : 0.48, sk); }
        [r, gg, b] = terrainTone(r, gg, b);
        const f = h > 0.3 ? Math.min(0.82, this.groveAt(x, z) * 0.95) : 0;
        col[k * 3] = r * (1 - f * 0.5); col[k * 3 + 1] = gg * (1 - f * 0.34); col[k * 3 + 2] = b * (1 - f * 0.55);
        const L = this.landMetric(x, z, true), coast = smooth(4.2, 1.2, L) * smooth(0.05, 0.4, h);
        spl[k * 3 + 1] = Math.max(smooth(0.93, 0.8, nrm.y), smooth(2.6, 4.2, h) * 0.85, coast * 0.55);
        spl[k * 3 + 2] = Math.max(smooth(8, 2.5, L) * 0.75, smooth(0.9, 0.82, nrm.y) * 0.6);
      }
      const idx: number[] = [];
      for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, b = (j + 1) * nx + i, c = (j + 1) * nx + i + 1, d = j * nx + i + 1; idx.push(a, b, d, b, c, d); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('aSplat', new THREE.BufferAttribute(spl, 3)); g.setIndex(idx);
      const mesh = new THREE.Mesh(g, mat); mesh.receiveShadow = true; mesh.renderOrder = 10;
      this.scene.add(mesh); this.farChunks.push(mesh); this.farBase.push(col.slice());
    }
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
      const h = this.visAt(i, j);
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
      const p = smooth(8, 2.5, dt + nz * 8) * 0.85;
      r = lerp(r, 0.6, p); gg = lerp(gg, 0.53, p); b = lerp(b, 0.4, p);
      // пляж
      const sand = smooth(0.7, 0.1, h);
      r = lerp(r, 0.78, sand * 0.8); gg = lerp(gg, 0.7, sand * 0.8); b = lerp(b, 0.5, sand * 0.8);
      // скалы на склонах
      const sl = smooth(2.2, 3.8, h);
      { const sk = rocks() ? Math.min(1, sl * 0.6 + smooth(4, 8, h) * 0.4) : sl * 0.6; r = lerp(r, rocks() && h > 4 ? 0.36 : 0.52, sk); gg = lerp(gg, rocks() && h > 4 ? 0.35 : 0.5, sk); b = lerp(b, rocks() && h > 4 ? 0.35 : 0.48, sk); }
      // приводим к общему тону моделей: темнее, теплее, землистее (см. palette.ts)
      [r, gg, b] = terrainTone(r, gg, b);
      this.baseColors[k * 3] = r; this.baseColors[k * 3 + 1] = gg; this.baseColors[k * 3 + 2] = b;
      col[k * 3] = r; col[k * 3 + 1] = gg; col[k * 3 + 2] = b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    this.patchEdgeNormals(g);
    /* Сплат-веса для смешивания текстур: x — утоптанная земля у поселения, y — камень (склоны, высота, каменистый берег), z — мох (берега, границы карты).
       Остальное — трава. В шейдере веса дополнительно «рвутся» шумом текстур, поэтому границы получаются неровными и естественными. */
    {
      const nrm = g.attributes.normal as THREE.BufferAttribute, sp = new Float32Array(n * 3), zm: number[] = [];
      for (let k = 0; k < n; k++) {
        const x = pos.getX(k), z = pos.getZ(k), h = pos.getY(k), ny = nrm.getY(k), nn = fbm(x * 0.3, z * 0.3, 17) - 0.5;
        let dirt = smooth(5.2, 1.8, dist(x, z, 40, 62) + nn * 8) * 0.85;
        for (let q = 1; q < this.flats.length; q++) { const f = this.flats[q]; dirt = Math.max(dirt, smooth(f.r * 0.5, f.r * 0.15, dist(x, z, f.x, f.z) + nn * 4) * 0.4); }
        const L = this.landMetric(x, z, true);
        const coast = smooth(4.2, 1.2, L) * smooth(0.05, 0.4, h);
        // Железные горы: земля там каменная целиком — сплошной скальный грунт с редкими заплатками травы и мха
        this.zoneMetric(x, z, zm); let zmn = 1e9; for (const q of zm) zmn = Math.min(zmn, q);
        let zs = 0, zi = 0; for (let q = 0; q < zm.length; q++) { const w = Math.exp(-(zm[q] - zmn) / 3.2); zs += w; if (rocks() ? ROCKS_STONY.includes(q) : q === 3) zi += w; }
        const ironW = noMountains() ? 0 : zi / zs;
        const rock = Math.max(smooth(0.93, 0.8, ny), smooth(2.6, 4.2, h) * 0.85, coast * 0.55, smooth(0.55, 0.95, ironW) * 0.14); // горный грунт и переход от травы рисует блок «ГОРНАЯ МЕСТНОСТЬ» в шейдере; здесь — лишь редкие пятна скалы в глубине
        const moss = Math.max(smooth(8, 2.5, L) * 0.75, smooth(0.9, 0.82, ny) * 0.6);
        sp[k * 3] = dirt * (h < 0.45 ? 0.3 : 1); sp[k * 3 + 1] = rock; sp[k * 3 + 2] = moss;
      }
      g.setAttribute('aSplat', new THREE.BufferAttribute(sp, 3));
    }
    this.terrainU.uDirtTex.value = this.makeDetailTex('dirt');
    this.terrainU.uRockTex.value = this.makeDetailTex('rock');
    const tr = new THREE.DataTexture(this.trampData, W * 2, H * 2, THREE.RedFormat, THREE.UnsignedByteType);
    tr.magFilter = tr.minFilter = THREE.LinearFilter; tr.wrapS = tr.wrapT = THREE.ClampToEdgeWrapping; tr.unpackAlignment = 1; tr.needsUpdate = true;
    this.terrainU.uTramp.value = tr;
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
    const MS = 3, mw = W * MS, mh = H * MS, md = new Uint8Array(mw * mh * 4), md2 = new Uint8Array(mw * mh * 4), md3 = new Uint8Array(mw * mh * 4), gv = this._gv;
    for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
      const wx = (x + 0.5) / MS, wz = (y + 0.5) / MS, o = (y * mw + x) * 4;
      this.groundVar(wx, wz, gv);
      md[o] = Math.round(gv.yel * 255); md[o + 1] = Math.round(gv.bright * 255); md[o + 2] = Math.round(gv.dry * 255); md[o + 3] = Math.round(gv.bald * 255);
      md2[o] = Math.round(gv.tramp * 255); md2[o + 1] = Math.round(gv.shore * 255); md2[o + 2] = Math.round(gv.gravel * 255); md2[o + 3] = 255;
      // горы: R — доля горной земли, G / B / A — три шумовых поля (скальные выходы, осыпи, светлый грунт)
      const mtw = this.mountW(wx, wz); md3[o] = Math.round(mtw * 255);
      if (mtw > 0.003) {
        md3[o + 1] = Math.round(clamp(fbm(wx * 0.055 + 11, wz * 0.055 + 4, 211, 3), 0, 1) * 255);
        md3[o + 2] = Math.round(clamp(fbm(wx * 0.1 + 7, wz * 0.1 + 2, 223, 3), 0, 1) * 255);
        md3[o + 3] = Math.round(clamp(fbm(wx * 0.075 + 1, wz * 0.075 + 17, 227, 3), 0, 1) * 255);
      } else { md3[o + 1] = md3[o + 2] = md3[o + 3] = 128; }
    }
    const mkMacro = (data: Uint8Array) => { const t = new THREE.DataTexture(data, mw, mh, THREE.RGBAFormat); t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true; return t; };
    const macro = mkMacro(md);
    this.terrainU.uMacro2.value = mkMacro(md2);
    this.terrainU.uMacro3.value = mkMacro(md3);
    this.terrainU.uShoreTex.value = this.makeShoreTex();
    this.terrainU.uMacro.value = macro;
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: tex, roughness: 0.95, metalness: 0 });
    mat.userData.noLook = true;
    {
      const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey(), TU = this.terrainU;
      mat.onBeforeCompile = function (this: THREE.Material, shader: any, renderer: any) {
        prev.call(this, shader, renderer);
        shader.uniforms.uSnowT = SNOW_U; shader.uniforms.uMacro = TU.uMacro; shader.uniforms.uBorder = TU.uBorder; shader.uniforms.uWorld = TU.uWorld; shader.uniforms.uDirtTex = TU.uDirtTex; shader.uniforms.uRockTex = TU.uRockTex; shader.uniforms.uTramp = TU.uTramp; shader.uniforms.uMacro2 = TU.uMacro2; shader.uniforms.uShoreTex = TU.uShoreTex; shader.uniforms.uPatch = GROUND_U.uPatch; shader.uniforms.uWetT = RAIN_U.uWet; shader.uniforms.uPudT = RAIN_U.uPud; shader.uniforms.uTimeR = RAIN_U.uTime; shader.uniforms.uRingI = RAIN_U.uRing; shader.uniforms.uMacro3 = TU.uMacro3; shader.uniforms.uTrackTex = TRACK_U.uTrackTex;
        shader.vertexShader = 'attribute vec3 aSplat; varying vec3 vSplat;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vSplat = aSplat;');
        shader.fragmentShader = 'uniform float uSnowT; uniform sampler2D uMacro; uniform sampler2D uBorder; uniform vec2 uWorld; uniform sampler2D uDirtTex; uniform sampler2D uRockTex; uniform sampler2D uTramp; uniform sampler2D uMacro2; uniform sampler2D uShoreTex; uniform vec2 uPatch; uniform float uWetT; uniform float uPudT; uniform float uTimeR; uniform float uRingI; uniform sampler2D uMacro3; uniform sampler2D uTrackTex; varying vec3 vSplat;\n' + shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvec3 gB_ = vec3(0.0); float gP_ = 0.0; vec2 gM_ = vec2(0.0);')
          .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor, 0.05, gP_);')
          .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = normalize(normal + (viewMatrix * vec4(-gB_.x, 0.0, -gB_.y, 0.0)).xyz * gB_.z * 0.6 + (viewMatrix * vec4(-gM_.x, 0.0, -gM_.y, 0.0)).xyz);')
          // 1 выборка текстуры травы (стандартный map_fragment) вместо двух
          .replace('#include <map_fragment>', '#include <map_fragment>\n            diffuseColor.rgb *= 1.03;')
          .replace('#include <color_fragment>', `#include <color_fragment>
            {
              vec2 wuv_ = 1.0 - abs(1.0 - mod(vWPos.xz / uWorld, 2.0)); // за краем карты текстуры масок отражаются (материк), а не тянутся полосами
              vec4 mc_ = texture2D(uMacro, wuv_);   // R — жёлтая трава, G — яркость пятен, B — пожухлая, A — проплешины
              vec4 m2_ = texture2D(uMacro2, wuv_);  // R — вытоптанное, G — близость к воде, B — галька (1) / песок (0)
              vec3 dT_ = texture2D(uDirtTex, vWPos.xz * 0.21).rgb, rT_ = texture2D(uRockTex, vWPos.xz * 0.085).rgb;
              vec3 rT2_ = texture2D(uRockTex, vWPos.xz * 0.47 + 0.3).rgb; // мелкий масштаб — зерно камня, заметное вблизи
              float dN_ = texture2D(uDirtTex, vWPos.zx * 0.37 + 0.31).r;
              // МИКРО-РЕЛЬЕФ земли: кочки и неровности дерна. Градиент мягкого шума слегка наклоняет нормаль — низкое солнце рисует по траве
              // светлые и тёмные склоны, поляна перестаёт быть плоской «ковровой» заливкой. Вдали гасится (там его всё равно не разглядеть).
              {
                // два масштаба шума с АНАЛИТИЧЕСКИМ градиентом (одна решётка вместо трёх на октаву); вдали (> 90 ед.) наклон нормали гаснет
                float mf_ = 1.0 - smoothstep(30.0, 90.0, distance(cameraPosition, vWPos));
                vec3 na_ = fgND_(vWPos.xz * 0.9 + 0.17), nb_ = fgND_(vWPos.xz * 0.21 + 3.1);
                gM_ = (na_.yz * 0.085 + nb_.yz * 0.2) * mf_;
                diffuseColor.rgb *= (0.95 + 0.1 * (na_.x * 0.4 + nb_.x * 0.6)) * vec3(1.02, 0.98, 0.92); // бугорки чуть светлее, ложбинки темнее; трава — мягкая, оливковая, без «неона»
              }
              vec3 sP_ = texture2D(uShoreTex, vWPos.xz * 0.37).rgb; // R — плоские камушки, G — номер камушка, B — песчинки
              // трава: поляны жёлто-зелёной и тёмно-зелёной травы
              vec3 tint_ = mix(vec3(0.77, 0.92, 0.85), vec3(1.0, 0.99, 0.77), mc_.r * uPatch.y);
              diffuseColor.rgb *= tint_ * (0.82 + 0.36 * mc_.g);
              // пожелтевшие участки — мягко-золотистые
              diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.28, 1.14, 0.68) + vec3(0.025, 0.018, 0.004), smoothstep(0.62, 0.92, mc_.r + (dN_ - 0.5) * 0.3) * uPatch.y * 0.45);
              // пожухлая трава: соломенно-бурые пятна с рваными краями
              float dr_ = smoothstep(0.33, 0.64, mc_.b + (dN_ - 0.5) * 0.5) * uPatch.x;
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.37, 0.285, 0.125) * (0.62 + 0.75 * dT_.r), dr_ * 0.85);
              // вытоптанные места и звериные тропы: трава редеет, проступает земля
              float tm_ = smoothstep(0.22, 0.7, m2_.r + (dT_.r - 0.5) * 0.55);
              diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb, vec3(0.31, 0.235, 0.115) * (0.55 + 0.9 * dT_.r), 0.62) * vec3(1.04, 1.0, 0.92), tm_ * 0.62);
              // смешивание слоёв: трава → утоптанная земля → камень / мох (по весам вершин, рваные края — по шуму текстур)
              float tr_ = texture2D(uTramp, wuv_).r;
              float dirt_ = clamp(vSplat.x + tr_, 0.0, 1.0);
              float dw_ = smoothstep(0.4, 0.62, dirt_ + (dT_.r - 0.5) * 0.75);
              float rw_ = smoothstep(0.4, 0.58, vSplat.y + (rT_.r - 0.5) * 0.85);
              float moss_ = clamp(vSplat.z * 1.15 + (mc_.g - 0.5) * 1.0, 0.0, 1.0);
              vec3 dirtC_ = vec3(0.3, 0.2, 0.105) * (0.5 + 1.0 * dT_.r);
              // камень: серый → тёплый бурый по крупным пятнам, ржавые разводы (железо), лишайник и мох во впадинах, два масштаба зерна
              float rn_ = texture2D(uDirtTex, vWPos.xz * 0.037 + 0.6).r;
              float rr_ = rT_.r * 0.64 + rT2_.r * 0.36;
              vec3 rockB_ = mix(vec3(0.25, 0.235, 0.215), vec3(0.33, 0.255, 0.18), smoothstep(0.35, 0.65, rn_));
              rockB_ = mix(rockB_, vec3(0.4, 0.2, 0.1), smoothstep(0.55, 0.85, rT2_.b * 0.6 + rn_ * 0.55 + (dN_ - 0.5) * 0.3) * 0.3);
              vec3 rockC_ = mix(rockB_, vec3(0.105, 0.15, 0.06), moss_) * (0.26 + 0.95 * rr_);
              rockC_ = mix(rockC_, vec3(0.36, 0.41, 0.24) * (0.6 + rr_), clamp(rT_.b * 0.8 + rT2_.b * 0.4, 0.0, 1.0) * 0.38 * (1.0 - moss_));
              // неровность: градиент высоты камня → наклон нормали (в normal_fragment_maps)
              {
                vec2 ru_ = vWPos.xz * 0.085, ru2_ = vWPos.xz * 0.47 + 0.3;
                float h0_ = texture2D(uRockTex, ru_).g, h1_ = texture2D(uRockTex, ru2_).g;
                float hx_ = texture2D(uRockTex, ru_ + vec2(0.004, 0.0)).g, hz_ = texture2D(uRockTex, ru_ + vec2(0.0, 0.004)).g;
                float hx2_ = texture2D(uRockTex, ru2_ + vec2(0.004, 0.0)).g, hz2_ = texture2D(uRockTex, ru2_ + vec2(0.0, 0.004)).g;
                gB_ = vec3(((hx_ - h0_) * 0.085 + (hx2_ - h1_) * 0.47 * 0.5) * 110.0, ((hz_ - h0_) * 0.085 + (hz2_ - h1_) * 0.47 * 0.5) * 110.0, rw_ * (1.0 - moss_ * 0.5));
              }
              diffuseColor.rgb = mix(diffuseColor.rgb, dirtC_, dw_ * 0.8);
              diffuseColor.rgb = mix(diffuseColor.rgb, rockC_, rw_ * 0.95);
              diffuseColor.rgb *= 1.0 - 0.2 * moss_ * (1.0 - rw_);
              // ГОРНАЯ МЕСТНОСТЬ. Плавный переход от травы: сначала трава редеет, проступают пятна серого сухого грунта с редким щебнем, дальше — серый
              // каменистый грунт, и только в глубине гор — крупные плиты и скальные выходы. Граница рваная (по шуму текстур), без линии.
              float inMap_ = step(0.0, vWPos.x) * step(vWPos.x, uWorld.x) * step(0.0, vWPos.z) * step(vWPos.z, uWorld.y);
              vec4 m3_ = texture2D(uMacro3, wuv_);   // R — «насколько это горы», G — поля скальных выходов, B — осыпей, A — светлого грунта
              float mt0_ = m3_.r * inMap_;
              float edgeN_ = (dN_ - 0.5) * 0.55 + (rT_.r - 0.5) * 0.4 + (m3_.g - 0.5) * 0.35;
              float mt_ = smoothstep(0.03, 0.88, clamp(mt0_ * 1.1 + edgeN_ * 0.5 * smoothstep(0.0, 0.22, mt0_) * (1.0 - smoothstep(0.7, 1.0, mt0_)), 0.0, 1.0));
              if (mt_ > 0.002) {
                float soN_ = m3_.a + (dN_ - 0.5) * 0.4;
                // серый грунт: тёмный и светлый, лёгкий зеленоватый налёт от сухой травы (бурого нет)
                vec3 soilA_ = vec3(0.118, 0.116, 0.108) * (0.65 + 0.8 * dT_.r);
                vec3 soilB_ = vec3(0.215, 0.208, 0.195) * (0.7 + 0.7 * dT_.r);
                vec3 mSoil_ = mix(soilA_, soilB_, smoothstep(0.36, 0.64, soN_));
                mSoil_ = mix(mSoil_, vec3(0.135, 0.14, 0.118) * (0.7 + 0.6 * dT_.r), smoothstep(0.52, 0.76, 1.0 - m3_.g + (dN_ - 0.5) * 0.4) * 0.4 * (1.0 - rw_));
                vec3 sG_ = texture2D(uShoreTex, vWPos.xz * 0.55 + 0.37).rgb;
                float scree_ = smoothstep(0.38, 0.66, m3_.b + (dT_.g - 0.5) * 0.35);
                vec3 stn_ = mix(vec3(0.115, 0.11, 0.104), vec3(0.245, 0.235, 0.22), fract(sG_.g * 13.7)) * (0.7 + 0.45 * sG_.r);
                float stoneK_ = smoothstep(0.3, 0.55, sG_.r) * step(0.2, fract(sG_.g * 7.3 + 0.1)) * (0.25 + 0.7 * scree_);
                vec3 mGr_ = mix(mSoil_, stn_, stoneK_);
                mGr_ *= mix(1.0, 0.62 + 0.8 * texture2D(uRockTex, vWPos.xz * 0.034 + 0.37).r, 0.7); // крупные камни проступают и сквозь грунт — мягко, без швов
                // скальные выходы — только вглубь гор
                float rkW_ = smoothstep(0.44, 0.6, m3_.g + (rT_.r - 0.5) * 0.3 + rw_ * 0.14 - 0.02) * smoothstep(0.3, 0.75, mt_);
                vec3 rkA_ = vec3(0.12, 0.118, 0.112), rkB_ = vec3(0.175, 0.17, 0.16), rkC_ = vec3(0.235, 0.228, 0.215);
                // плиты: крупный неглубокий рисунок камней разного размера (вложенное деление в текстуре), координаты слегка «плывут» — сетки нет
                vec2 mu_ = vWPos.xz * 0.034 + (dT_.rg - 0.5) * 0.05;
                vec3 rM_ = texture2D(uRockTex, mu_).rgb;
                float rrM_ = mix(0.55, rM_.r, 0.8);
                vec3 mRock_ = mix(mix(rkA_, rkB_, smoothstep(0.3, 0.7, rn_)), rkC_, smoothstep(0.55, 0.85, rT2_.b * 0.5 + rn_ * 0.5)) * (0.45 + 1.0 * rrM_);
                // неглубокий рельеф: градиент высоты плит в одном масштабе (раньше добавлялся ещё мелкий — он и давал «вафельную» глубину)
                float eM_ = 0.0035, hMx_ = texture2D(uRockTex, mu_ + vec2(eM_, 0.0)).g, hMz_ = texture2D(uRockTex, mu_ + vec2(0.0, eM_)).g;
                // трава → грунт: пятнами (шум), а не равномерным серым налётом
                float wM_ = mix(mt_, smoothstep(0.34, 0.62, mt_ * 1.1 + (dT_.r - 0.5) * 0.75 + (dN_ - 0.5) * 0.35) * smoothstep(0.0, 0.1, mt_), 0.65);
                // тёплый землистый оттенок камня (палитра игры): нейтральный серый под голубым небом читался холодным «лунным»
                diffuseColor.rgb = mix(diffuseColor.rgb, mix(mGr_, mRock_, rkW_) * vec3(1.06, 0.96, 0.84), clamp(wM_, 0.0, 1.0) * 0.97);
                gB_.xy = mix(gB_.xy, vec2(hMx_ - rM_.g, hMz_ - rM_.g) * (0.034 / eM_) * 0.45, rkW_);
                gB_.z = mix(gB_.z, rkW_ * 0.3, mt_);
                rw_ = mix(rw_, rkW_, mt_);
              }
              // проплешины: голая земля с редкими плоскими камушками
              float bd_ = smoothstep(0.3, 0.52, mc_.a + (dT_.r - 0.5) * 0.7);
              float pmB_ = smoothstep(0.35, 0.55, sP_.r) * step(0.64, sP_.g);
              vec3 stB_ = mix(vec3(0.17, 0.16, 0.14), vec3(0.47, 0.43, 0.37), fract(sP_.g * 13.7)) * (0.7 + 0.5 * sP_.r);
              vec3 baldC_ = mix(vec3(0.3, 0.2, 0.105) * (0.5 + 0.95 * dT_.r), stB_, pmB_ * 0.92);
              diffuseColor.rgb = mix(diffuseColor.rgb, baldC_, bd_ * (1.0 - rw_ * 0.5) * (1.0 - mt_));
              // берег: трава → земля с мелкими плоскими камушками → песок или галька → мокрая кромка у воды
              float rag_ = (dT_.r - 0.5) * 0.5 + (sP_.b - 0.5) * 0.2;
              float band_ = smoothstep(0.3, 0.52, m2_.g + rag_);
              float wet_ = smoothstep(0.8, 0.97, m2_.g + rag_ * 0.5);
              float soil_ = smoothstep(0.04, 0.3, m2_.g + rag_ * 0.6) * (1.0 - band_);
              float pmS_ = smoothstep(0.35, 0.55, sP_.r);
              vec3 stC_ = mix(vec3(0.17, 0.16, 0.14), vec3(0.5, 0.45, 0.38), fract(sP_.g * 13.7)) * (0.72 + 0.5 * sP_.r);
              vec3 sandC_ = vec3(0.47, 0.37, 0.2) * (0.8 + 0.34 * sP_.b) * (0.9 + 0.2 * dT_.r);
              vec3 gravC_ = mix(mix(vec3(0.15, 0.125, 0.095), sandC_, 0.35), stC_, pmS_ * 0.95);
              vec3 shoreC_ = mix(sandC_, gravC_, m2_.b);
              shoreC_ *= mix(vec3(1.0), vec3(0.5, 0.46, 0.42), wet_);
              vec3 soilC_ = mix(vec3(0.3, 0.2, 0.105) * (0.5 + 0.95 * dT_.r), stC_, pmS_ * step(0.5, sP_.g) * 0.85);
              diffuseColor.rgb = mix(diffuseColor.rgb, soilC_, soil_ * 0.9);
              diffuseColor.rgb = mix(diffuseColor.rgb, shoreC_, band_);
              // дождь: земля темнеет, в низинах и на ровных местах собираются лужи (растут вместе с uPudT)
              {
                float wetG_ = uWetT * (1.0 - 0.3 * rw_);
                diffuseColor.rgb *= mix(1.0, 0.7, wetG_);
                float pn_ = texture2D(uDirtTex, vWPos.xz * 0.05 + 0.17).r * 0.65 + texture2D(uDirtTex, vWPos.zx * 0.11).r * 0.35;
                float pm_ = smoothstep(0.69 - 0.13 * uPudT, 0.72 - 0.13 * uPudT, pn_ + (dT_.r - 0.5) * 0.06) * (1.0 - rw_) * (1.0 - band_) * (1.0 - 0.85 * mt_) * step(0.4, vWPos.y) * step(0.001, uPudT);
                gP_ = pm_;
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.045, 0.06, 0.07), pm_ * 0.75);
              }
              // снег: ложится и тает пятнами (у каждой точки свой порог), на голых скалах держится хуже
              float pn_ = clamp((mc_.g - 0.28) * 2.0 + (dT_.r - 0.5) * 0.8, 0.0, 1.0);
              float cov_ = smoothstep(pn_ * 0.7, pn_ * 0.7 + 0.3, uSnowT) * (1.0 - 0.4 * rw_);
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6, 0.64, 0.7) * (0.9 + 0.22 * dT_.r), cov_);
              // следы юнитов на снегу (snowtracks.ts): примятый снег — темнее и голубее, виден только там, где снег лежит
              {
                float trk_ = texture2D(uTrackTex, vec2(vWPos.x / uWorld.x, vWPos.z / uWorld.y)).r;
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.27, 0.32, 0.41) * (0.9 + 0.2 * dT_.r), clamp(trk_ * 1.25, 0.0, 1.0) * cov_ * 0.85);
              }
            }`)
          // границы зон читаются из той же канвас-текстуры одной выборкой (раньше — второй полноразмерный прозрачный меш на 35 тыс. треугольников)
          .replace('#include <opaque_fragment>', `{
              if (gP_ > 0.001) { // лужа: отражает небо (цвет дымки), круги от капель
                vec3 V_ = normalize(cameraPosition - vWPos);
                float fr_ = pow(1.0 - clamp(V_.y, 0.0, 1.0), 2.5);
                vec2 cp_ = vWPos.xz * 3.6, id_ = floor(cp_), f_ = fract(cp_) - 0.5; // круги мельче прежних
                float h1_ = fract(sin(dot(id_, vec2(12.9898, 78.233))) * 43758.5453), h2_ = fract(sin(dot(id_, vec2(39.3468, 11.135))) * 24634.6345);
                float ph_ = fract(uTimeR * (0.55 + 0.4 * h1_) + h2_), rd_ = length(f_ - (vec2(h1_, h2_) - 0.5) * 0.45);
                // круги только пока идёт дождь (uRingI): после ливня лужи гладкие; слабее дождь — меньше колец
                float rOn_ = step(h1_, uRingI * 1.1 - 0.1) * smoothstep(0.0, 0.2, uRingI);
                float ring_ = smoothstep(0.042, 0.0, abs(rd_ - ph_ * 0.42)) * (1.0 - ph_) * (1.0 - ph_) * rOn_;
                vec3 sky_ = fogColor * 0.7 + 0.015;
                outgoingLight = mix(outgoingLight, sky_ * (0.45 + 0.55 * fr_) + ring_ * 0.2, gP_ * (0.22 + 0.5 * fr_ + ring_ * 0.25));
              }
              // брызги дождя на земле: у каждой клетки сетки своя капля — кольцо и четыре летящие в стороны капельки. Капель мало (редкая крупная сетка), они крупнее и прозрачнее
              {
                float sk_ = uRingI * (1.0 - smoothstep(30.0, 75.0, distance(cameraPosition, vWPos))) * step(0.4, vWPos.y);
                if (sk_ > 0.01) {
                  vec2 sq_ = vWPos.xz * 1.9, sid_ = floor(sq_), sf_ = fract(sq_) - 0.5;
                  float s1_ = fract(sin(dot(sid_, vec2(12.9898, 78.233))) * 43758.5453), s2_ = fract(sin(dot(sid_, vec2(39.3468, 11.135))) * 24634.6345), s3_ = fract(sin(dot(sid_, vec2(26.651, 91.17))) * 31415.9265);
                  float sp_ = fract(uTimeR * (0.8 + 0.6 * s1_) + s2_);
                  vec2 sc_ = (vec2(s1_, s3_) - 0.5) * 0.5;
                  float ringS_ = smoothstep(0.07, 0.0, abs(length(sf_ - sc_) - (0.05 + sp_ * 0.25))) * (1.0 - sp_) * (1.0 - sp_);
                  float crown_ = 0.0;
                  for (int k = 0; k < 4; k++) { float an_ = s1_ * 6.28 + float(k) * 1.5708; crown_ += smoothstep(0.075, 0.0, length(sf_ - (sc_ + vec2(cos(an_), sin(an_)) * sp_ * 0.22))); }
                  crown_ *= smoothstep(0.75, 0.0, sp_);
                  float onS_ = step(s3_, 0.06 + 0.2 * uRingI);
                  outgoingLight += vec3(0.8, 0.9, 1.0) * (ringS_ * 0.4 + crown_ * 0.5) * onS_ * sk_ * 0.3;
                }
              }
              vec4 bd_ = texture2D(uBorder, vec2(vWPos.x / uWorld.x, 1.0 - vWPos.z / uWorld.y));
              outgoingLight = mix(outgoingLight, bd_.rgb, bd_.a);
            }
            #include <opaque_fragment>`);
      };
      mat.customProgramCacheKey = () => key + '|terrain7';
      mat.needsUpdate = true;
    }
    /* Чанки земли 20×20 ед.: невидимые камере чанки не рисуются (раньше вся сетка 160×110 — 35 200 треугольников — шла каждый кадр).
       Все чанки делят одни атрибуты (позиции, нормали, цвета) — сезонная перекраска меняет их разом. */
    this.terrainGeo = g; this.terrain = new THREE.Group();
    const CKT = 20, S1 = W + 1;
    for (let j0 = 0; j0 < H; j0 += CKT) for (let i0 = 0; i0 < W; i0 += CKT) {
      const i1 = Math.min(W, i0 + CKT), j1 = Math.min(H, j0 + CKT), idx: number[] = []; let hMin = 1e9, hMax = -1e9;
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) { const a = j * S1 + i, b = (j + 1) * S1 + i, c = (j + 1) * S1 + i + 1, d = j * S1 + i + 1; idx.push(a, b, d, b, c, d); }
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const h = pos.getY(j * S1 + i); hMin = Math.min(hMin, h); hMax = Math.max(hMax, h); }
      const cg = new THREE.BufferGeometry();
      for (const n of ['position', 'normal', 'uv', 'color', 'aSplat']) cg.setAttribute(n, g.getAttribute(n));
      cg.setIndex(idx);
      cg.boundingSphere = new THREE.Sphere(new THREE.Vector3((i0 + i1) / 2, (hMin + hMax) / 2, (j0 + j1) / 2), Math.hypot((i1 - i0) / 2, (j1 - j0) / 2, (hMax - hMin) / 2) + 0.5);
      const m = new THREE.Mesh(cg, mat); m.receiveShadow = true; m.renderOrder = 10; // земля — последней среди непрозрачных: её тяжёлый шейдер не считается под деревьями, домами и людьми (ранний тест глубины)
      this.terrain.add(m); this.terrainChunks.push(m);
    }
    this.scene.add(this.terrain);
    this.buildFarLand(mat);
  }

  /** Локальные «пятна» земли (все маски 0…1). Одна и та же функция кормит запечённые текстуры земли и раскладку пучков травы,
   *  поэтому пожухлые, пожелтевшие, вытоптанные места и проплешины в 3D-траве совпадают с цветом земли под ней. */
  _gv = { yel: 0, bright: 0, dry: 0, bald: 0, tramp: 0, shore: 0, gravel: 0 };
  private _zm: number[] = [];
  /** 0…1 — насколько точка принадлежит Железным горам (та же формула, что у сплат-весов земли) */
  mountW(x: number, z: number) {
    if (rocks()) { const zm = this._zm; this.zoneMetric(x, z, zm); let zmn = 1e9; for (const q of zm) zmn = Math.min(zmn, q); let zs = 0, zi = 0; for (let q = 0; q < zm.length; q++) { const w = Math.exp(-(zm[q] - zmn) / 9); zs += w; if (ROCKS_STONY.includes(q)) zi += w; } return smooth(0.1, 0.8, zi / zs); }
    if (noMountains()) return 0; // обучение и Первый Град: «Железных гор» нет — район 3 там просто южный лес
    const zm = this._zm; this.zoneMetric(x, z, zm);
    let zmn = 1e9; for (const q of zm) zmn = Math.min(zmn, q);
    // широкий мягкий переход (раньше было резко, ≈4 ед.): трава постепенно сменяется серым каменистым грунтом на ≈10–12 ед.
    let zs = 0, zi = 0; for (let q = 0; q < zm.length; q++) { const w = Math.exp(-(zm[q] - zmn) / 14); zs += w; if (q === 3) zi = w; }
    return smooth(0.06, 0.72, zi / zs);
  }
  groundVar(x: number, z: number, out = this._gv) {
    const h = this.visHeightAt(x, z);
    out.yel = Math.max(smooth(0.32, 0.68, fbm(x * 0.032, z * 0.032, 41)) * 0.9, smooth(0.56, 0.78, fbm(x * 0.075 + 7, z * 0.075 + 3, 71, 3)));
    out.bright = clamp(fbm(x * 0.11 + 5, z * 0.11 + 5, 43), 0, 1);
    out.dry = smooth(0.57, 0.8, fbm(x * 0.055 + 30, z * 0.055 + 11, 61, 3) * 0.65 + fbm(x * 0.21, z * 0.21, 62, 3) * 0.35);
    out.bald = smooth(0.66, 0.74, fbm(x * 0.085 + 13, z * 0.085 + 21, 81, 3) + (fbm(x * 0.45, z * 0.45, 83, 2) - 0.5) * 0.1) * smooth(0.5, 1.0, h);
    const ridge = 1 - Math.abs(fbm(x * 0.03 + 70, z * 0.03 + 33, 95, 3) * 2 - 1);
    out.tramp = Math.max(smooth(0.6, 0.76, fbm(x * 0.045 + 50, z * 0.045 + 9, 91, 3)) * 0.85, smooth(0.9, 0.975, ridge) * 0.6);
    out.shore = smooth(1.2 + (fbm(x * 0.12 + 4, z * 0.12 + 8, 101, 3) - 0.5) * 1.2, 0.1, h);
    out.gravel = smooth(0.4, 0.62, fbm(x * 0.07 + 3, z * 0.07 + 17, 103, 3));
    return out;
  }
  /** Тайлящаяся текстура «берег / грунт»: R — плоские камушки (мягкая маска со «вздутием» к центру), G — номер камушка (тон и наличие), B — песчинки. */
  private makeShoreTex() {
    const S = 256, P = 9, cv = document.createElement('canvas'); cv.width = cv.height = S; const c = cv.getContext('2d')!;
    const img = c.createImageData(S, S), rn = rng(131);
    const cx: number[] = [], cy: number[] = [], rr: number[] = [], an: number[] = [], id: number[] = [];
    for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) { cx.push((i + 0.5 + (rn() - 0.5) * 0.5) / P); cy.push((j + 0.5 + (rn() - 0.5) * 0.5) / P); rr.push((0.27 + rn() * 0.13) / P); an.push(rn() * 3.14); id.push(rn()); }
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S; let best = 9, bi = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ci = Math.floor(u * P) + di, cj = Math.floor(v * P) + dj, wi = ((ci % P) + P) % P, wj = ((cj % P) + P) % P, k = wj * P + wi;
        const dx = u - (cx[k] + (ci - wi) / P), dy = v - (cy[k] + (cj - wj) / P), ca = Math.cos(an[k]), sa = Math.sin(an[k]);
        const d = Math.hypot((dx * ca + dy * sa) * 0.8, (-dx * sa + dy * ca) * 1.25) / rr[k]; // плоский овал со своим поворотом
        if (d < best) { best = d; bi = k; }
      }
      const m = 1 - Math.min(1, Math.max(0, (best - 0.78) / 0.22)), o = (y * S + x) * 4;
      img.data[o] = Math.round(255 * m * (0.78 + 0.22 * (1 - Math.min(1, best)))); img.data[o + 1] = Math.round(255 * id[bi]); img.data[o + 2] = Math.round(255 * (0.5 + (rn() - 0.5) * 0.9)); img.data[o + 3] = 255;
    }
    c.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
    return t;
  }

  lastSeasonKey = ''; lastSeasonVal = -1;
  applySeason(s: number) {
    const a = Math.floor(s) % 4, b = (a + 1) % 4, f = smooth(0.8, 1, s - Math.floor(s));
    const key = `${a}${f.toFixed(2)}|${Math.round(autumnProgress(s) * 60)}|${Math.round(SNOW_U.value * 40)}`;
    if (key === this.lastSeasonKey) return;
    this.lastSeasonKey = key; this.lastSeasonVal = s;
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
    for (let c = 0; c < this.farChunks.length; c++) { // материк за краем карты красится по сезонам так же
      const fg = this.farChunks[c].geometry, fc = fg.attributes.color as THREE.BufferAttribute, fp = fg.attributes.position as THREE.BufferAttribute, fb = this.farBase[c];
      for (let k = 0; k < fc.count; k++) {
        let r = fb[k * 3] * T[0], g = fb[k * 3 + 1] * T[1], bl = fb[k * 3 + 2] * T[2];
        const amt = T[6] * (fp.getY(k) < 0.45 ? 0.35 : 1);
        fc.setXYZ(k, lerp(r, T[3], amt), lerp(g, T[4], amt), lerp(bl, T[5], amt));
      }
      fc.needsUpdate = true;
    }
    // сезонная заметность пожухлых (x) и пожелтевших (y) участков травы: весной свежо, к осени — всё больше
    const PA = GROUND_PATCH[a], PB = GROUND_PATCH[b]; GROUND_U.uPatch.value.set(lerp(PA[0], PB[0], f), lerp(PA[1], PB[1], f));
    this.updateGrass(a, f);
    this.updateScatter(a, f);
    this.shrubs.setSeason(s);
    this.flora.updateSeason(a, f);
    // вода и лёд: озёра замерзают целиком, море — полосой у берега (граница льда считается в шейдере, см. water.ts)
    const ice = a === 3 ? 1 - smooth(0.7, 1.0, s - Math.floor(s)) : b === 3 ? f : 0; // лёд тает вместе со снегом
    const WS = WATER_SEASON, WA = WS[a], WB = WS[b], wu = this.waterU;
    wu.uWShallow.value.setRGB(lerp(WA[0], WB[0], f), lerp(WA[1], WB[1], f), lerp(WA[2], WB[2], f));
    wu.uWDeep.value.setRGB(lerp(WA[3], WB[3], f), lerp(WA[4], WB[4], f), lerp(WA[5], WB[5], f));
    wu.uIce.value = ice; wu.uAmp.value = 1;
    this.waterMat.roughness = lerp(0.55, 0.6, ice);
    this.updateForestSeason(s);
  }

  waterRefl = new WaterReflection(0.02 + 0.21);
  waterU = { uSea: { value: null as THREE.Texture | null }, uSeaDom: { value: new THREE.Vector4() }, uWTime: { value: 0 }, uAmp: { value: 1 }, uLevel: { value: 0.02 },
    ...makeWaterUniforms(this.ponds, SNOW_U, TREE_U.uSunDir, TREE_U.uSunCol), ...this.waterRefl.U };
  buildWater() {
    // карта «воды» без рисованных штрихов: всё считает шейдер (water.ts). Текстура осталась пустой заглушкой — на неё ссылается update().
    const cv = document.createElement('canvas'); cv.width = cv.height = 2;
    this.waterTex = new THREE.CanvasTexture(cv);
    this.waterMat = new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 1, roughness: 0.55, metalness: 0 });
    this.waterMat.userData.noLook = true;
    /* Прибой: плоскость воды лежит чуть выше среднего уровня (на амплитуду волны), а видимая часть определяется в шейдере — уровень воды качается
       «вперёд-назад» (медленный накат + мелкая зыбь), и по карте высот дна урез то наползает на берег, то отступает; на кромке — пена и прозрачная мелкая вода.
       Карта высот дна: 1 текселя на единицу, весь картинный мир (вместе с материком за краем). */
    const ew = this.extW, sx = W + EXT_X + ew + 1, sz = H + 2 * EXT_Z + 1, sd = new Uint16Array(sx * sz);
    const wetCells = new Map<number, [number, number, number, number]>();
    for (let j = 0; j < sz; j++) for (let i = 0; i < sx; i++) {
      const zz = j - EXT_Z;
      const hv = this.egX0 > 0 && i < this.egX0 ? (zz >= 0 && zz <= H ? this.hv[zz * (W + 1) + i] : -1.5) : this.eg[j * this.egNX + (i - ew - this.egX0)];
      sd[j * sx + i] = THREE.DataUtils.toHalfFloat(hv);
      if (hv < this.waterU.uLevel.value + 0.25) { const ci = Math.floor(i / 8), cj = Math.floor(j / 8), key = cj * 4096 + ci; if (!wetCells.has(key)) wetCells.set(key, [ci * 8 - ew, cj * 8 - EXT_Z, ci * 8 + 8 - ew, cj * 8 + 8 - EXT_Z]); }
    }
    this.waterRefl.setWet([...wetCells.values()]);
    const seaTex = new THREE.DataTexture(sd, sx, sz, THREE.RedFormat, THREE.HalfFloatType);
    seaTex.magFilter = seaTex.minFilter = THREE.LinearFilter; seaTex.wrapS = seaTex.wrapT = THREE.ClampToEdgeWrapping; seaTex.generateMipmaps = false; seaTex.unpackAlignment = 1; seaTex.needsUpdate = true;
    this.waterU.uSea.value = seaTex; this.waterU.uSeaDom.value.set(-ew, -EXT_Z, sx, sz);
    const U = this.waterU, prevC = this.waterMat.onBeforeCompile, key = this.waterMat.customProgramCacheKey();
    this.waterMat.onBeforeCompile = function (this: THREE.Material, shader: any, renderer: any) {
      prevC.call(this, shader, renderer);
      Object.assign(shader.uniforms, U);
      shader.fragmentShader = WATER_HEAD + shader.fragmentShader
        .replace('#include <map_fragment>', WATER_MAP)
        .replace('#include <normal_fragment_maps>', WATER_NORMAL)
        .replace('#include <opaque_fragment>', WATER_FINAL);
    };
    this.waterMat.customProgramCacheKey = () => key + '|sea2';
    this.water = new THREE.Mesh(new THREE.PlaneGeometry(W + 700, H + 700).rotateX(-Math.PI / 2), this.waterMat); // огромная: край плоскости никогда не попадает в кадр
    this.water.position.set(W / 2, this.waterU.uLevel.value + 0.21, H / 2);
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
    const tut = MAPCFG.tutorial;
    const avoid = rocks() ? [{ x: SB_ROCKS.town.x, z: SB_ROCKS.town.z, r: 11 }, { x: SB_ROCKS.mountain.x, z: SB_ROCKS.mountain.z + 2, r: 17 }, { x: SB_ROCKS.wolfwood.x, z: SB_ROCKS.wolfwood.z, r: 5.5 }, ...SB_ROCKS.caves.map(c => ({ x: c.x, z: c.z, r: 5 }))] : tut ? [{ x: 44, z: 56, r: 11 }, ...(MAPCFG.sandbox === 'grad' ? [{ x: SB_GRAD_BANDITS.x, z: SB_GRAD_BANDITS.z, r: 10 }, { x: SB_GRAD_DEN.x, z: SB_GRAD_DEN.z, r: 5 }] : [])] : [{ x: 40, z: 62, r: 13 }, { x: 114, z: 56, r: 10.5 }, { x: 116, z: 20, r: 8 }, { x: 146, z: 62, r: 9 }, { x: 92, z: 86, r: 4 }, { x: 94, z: 16, r: 4 }, { x: 38, z: 24, r: 3 }];
    const extra: { x: number; z: number; r: number; d: number; kind: string }[] = tut ? [] : [{ x: 22, z: 56, r: 9, d: 0.8, kind: 'mixed' }, { x: 58, z: 76, r: 8, d: 0.7, kind: 'pine' }, { x: 26, z: 76, r: 6, d: 0.5, kind: 'pine' }];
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
    /* ---- Сосновый бор (районы карты земель, вторая карта): ~5000 «деревьев» древесины ----
       МИР-ПОДСЧЁТ: PINE_WOOD_TREES — целевой запас Соснового бора в «деревьях» (1 дерево = 42 ед. древесины, как у ели).
       Сначала бор добиваем густым вторым проходом (свой генератор случайных чисел, идёт ПОСЛЕ основного списка, поэтому номера
       прежних деревьев и сохранения не ломаются), затем запас делится между всеми деревьями района поровну — геометрически
       на участке столько стволов физически не помещается, поэтому каждому достаётся больше древесины. Лесорубы по-прежнему
       рубят ствол за стволом, а лес не кончается годами. Ищите PINE_WOOD_TREES, если нужно поменять объём. */
    if (!tut) {
      const PINE_ZONE = 2, rp = rng(5150), PS = 0.8;
      for (let gz = 1; gz < H - 1; gz += PS) for (let gx = 1; gx < W - 1; gx += PS) {
        const x = gx + (rp() - 0.5) * PS * 0.9, z = gz + (rp() - 0.5) * PS * 0.9;
        if (this.zoneAt(x, z) !== PINE_ZONE) continue;
        const h = this.heightAt(x, z);
        if (h < 0.35 || avoid.some(a => dist(x, z, a.x, a.z) < a.r)) continue;
        const g = this.groveAt(x, z);
        if (rp() > 0.55 * (0.25 + 1.6 * g)) continue;
        const sp: Species = rp() < 0.94 ? 'elka' : 'bereza';
        if (!free(x, z, sp)) continue;
        const s = sp === 'bereza' ? 0.85 + rp() * 0.5 : (0.66 + rp() * 0.4) * (0.76 + 0.44 * g);
        const clump = fbm(x * 0.13 + 40, z * 0.13 + 7, 31);
        const hue = clamp((clump - 0.5) * 2.4 + (rp() - 0.5) * 0.9, -1, 1), val = clamp((rp() - 0.5) * 1.7 + (g - 0.5) * 0.3, -1, 1);
        const base = sp === 'elka' ? 42 : 28;
        const tr: Tree = { x, z, y: h - 0.05, s, rot: rp() * 6.28, kind: sp === 'elka' ? 'pine' : 'broad', sp, amt: base, max: base, zone: PINE_ZONE, idx: 0, gi: 0, variant: Math.floor(rp() * 3), hue, val, lod: 0, prot: false };
        this.trees.push(tr);
        const key = gk(Math.floor(x / HC), Math.floor(z / HC)); let a = grid.get(key); if (!a) grid.set(key, a = []); a.push(tr);
      }
      const pine = this.trees.filter(t => t.zone === PINE_ZONE && !t.prot);
      const mul = pine.length ? Math.max(1, PINE_WOOD_TREES / pine.length) : 1;
      for (const t of pine) { t.amt = t.max = Math.round(t.max * mul); }
    }

    /* ---- Лес за краем карты (только картинка) ----
       Деревья выше по списку — настоящие, и их порядок, положение и номера не меняются (сохранения совместимы). Эти добавляются в самый конец,
       со своим генератором случайных чисел, и идут через ту же отсечку по камере, LOD и сезонную окраску, но в игровой логике не участвуют
       (не в treeBuckets: рубить и считать их нельзя). Растут там, где настоящего леса не было: за восточным краем и в «морских» углах карты. */
    {
      for (const t of this.trees) if (t.x > EAST_X1) t.y = this.visHeightAt(t.x, t.z) - 0.05; // берег на востоке поднят в картинке — деревья стоят на новой земле
      const rs = rng(4242), ST = 1.35, k2 = (ST * ST) / (1.7 * 1.7), MAXN = this.mainland ? 34000 : 14000;
      const x0 = this.mainland ? -this.extW + 3 : EAST_X1 - 6, x1 = W + EXT_X - 4, z0 = -EXT_Z + 3, z1 = H + EXT_Z - 3;
      let made = 0;
      for (let gz = z0; gz < z1 && made < MAXN; gz += ST) for (let gx = x0; gx < x1 && made < MAXN; gx += ST) {
        const x = gx + (rs() - 0.5) * ST * 0.9, z = gz + (rs() - 0.5) * ST * 0.9;
        const inMap = x >= 0 && x <= W && z >= 0 && z <= H;
        if (inMap && this.heightAt(x, z) > 0.4) continue;
        const out = Math.max(x - W, -x, -z, z - H, 0);
        if (out > OUT_B + 2) continue; // дальше за краем всё скрыто сплошной дымкой (fog.ts) — деревья там никто не увидит
        const h = this.visHeightAt(x, z);
        if (h < 0.5) continue;
        if (rocks() && h > 3.4) continue; // на скале-стене деревьев нет
        const g = this.groveAt(x, z);
        const p = 0.85 * FOREST_K * (0.1 + 2.4 * g * g) * k2;
        if (rs() > p) continue;
        const pine = rs() < 0.62, u = rs();
        const sp: Species = pine ? 'elka' : u < 0.5 ? 'bereza' : 'dub';
        if (!free(x, z, sp)) continue;
        const s = (sp === 'bereza' ? 0.95 + rs() * 0.5 : (0.78 + rs() * 0.45) * (0.8 + 0.45 * g));
        const clump = fbm(x * 0.13 + 40, z * 0.13 + 7, 31);
        const hue = clamp((clump - 0.5) * 2.4 + (rs() - 0.5) * 0.9, -1, 1), val = clamp((rs() - 0.5) * 1.7 + (g - 0.5) * 0.3, -1, 1);
        const tr: Tree = { x, z, y: h - 0.05, s, rot: rs() * 6.28, kind: pine ? 'pine' : 'broad', sp, amt: 1, max: 1, zone: -1, idx: 0, gi: 0, variant: Math.floor(rs() * 3), hue, val, lod: 0, prot: true, scn: true };
        this.trees.push(tr); made++;
        const key = gk(Math.floor(x / HC), Math.floor(z / HC)); let a = grid.get(key); if (!a) grid.set(key, a = []); a.push(tr);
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
    // форма дерева — один из NV вариантов (по хэшу координат: не зависит от порядка генерации, сохранения не ломаются)
    this.tv = new Uint8Array(this.trees.length);
    const vcnt = new Int32Array(4 * NV);
    this.trees.forEach((t, i) => { const kv = this.kits[t.sp].vars.length; const hh = Math.sin(t.x * 91.17 + t.z * 47.31) * 43758.5453; t.vi = Math.min(kv - 1, Math.floor((hh - Math.floor(hh)) * kv)); this.tv[i] = t.vi; vcnt[SPI[t.sp] * NV + t.vi]++; });
    SP.forEach((sp, si) => {
      const kit = this.kits[sp];
      kit.vars.forEach((lods, v) => {
        const cap = Math.max(1, vcnt[si * NV + v]);
        lods.forEach((lod, l) => {
          const slot = (si * NV + v) * 3 + l;
          this.tMesh[slot] = mk(lod.trunk, l === 0 ? kit.tMat : kit.tMatFar, cap, l < 2, l < 2);
          if (lod.foliage && kit.fMat) {
            const fm = this.fMesh[slot] = mk(lod.foliage, kit.fMat, cap, l < 2, l < 2);
            // лиственные: крона из карточек с вырезом тень не бросает — вместо неё в карту теней рисуется упрощённая крона (см. trees.ts → attachShadowProxy)
            if (lod.shadow && kit.sMat) this.fSh[slot] = attachShadowProxy(fm, lod.shadow, kit.sMat, l < 2);
          }
        });
      });
    });
    for (const t of this.trees) {
      if (t.scn) continue;
      const key = `${Math.floor(t.x / 8)},${Math.floor(t.z / 8)}`;
      let arr = this.treeBuckets.get(key as any as number); if (!arr) { arr = []; this.treeBuckets.set(key as any as number, arr); }
      arr.push(t);
    }
    this.buildLitter();
    this.buildChunks();
    this.updateForestSeason(0);
  }

  /* ---------- листва по сезонам ---------- */
  litter?: THREE.InstancedMesh; litterOf = new Int32Array(0); leafFall = 0;
  private buildLitter() {
    const broad = this.trees.filter(t => !t.scn && (t.sp === 'bereza' || t.sp === 'dub')), n = Math.max(1, broad.length);
    this.litterOf = new Int32Array(this.trees.length).fill(-1);
    const mat = new THREE.MeshLambertMaterial({ map: litterTexture(), transparent: true, depthWrite: false, opacity: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    mat.userData.noLook = true;
    const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat, n);
    m.frustumCulled = false; m.receiveShadow = true; m.castShadow = false; m.renderOrder = 1; m.visible = false; m.count = broad.length;
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    broad.forEach((t, i) => { this.litterOf[t.gi] = i; const k = 0.85 + (t.hue + 1) * 0.5 * 0.28; m.instanceColor!.setXYZ(i, k * (1 + t.val * 0.08), k, k * (1 - t.val * 0.1)); });
    this.litter = m; this.scene.add(m);
  }
  /** Каждый кадр: сколько листвы на ветвях (uniform), виден ли ковёр опавших листьев; зимой крона не рисуется и не отбрасывает тень. true — тени надо пересчитать. */
  setLeaf(seasonF: number): boolean {
    const st = leafState(seasonF); TREE_U.uLeaf.value = st.leaf; this.leafFall = st.fall;
    if (this.litter) {
      const op = st.litter * (1 - SNOW_U.value * 0.94), mat = this.litter.material as THREE.MeshLambertMaterial;
      mat.opacity = op; this.litter.visible = op > 0.01;
    }
    let changed = this.shrubs.setLeaf(st.leaf); const bare = st.leaf < 0.02, cast = st.leaf > 0.55;
    for (let s = 3 * NV; s <= 9 * NV - 1; s++) { // слоты лиственных пород (берёза, дуб) × варианты × 3 уровня детализации
      const fm = this.fMesh[s]; if (!fm) continue;
      if (fm.visible === bare) { fm.visible = !bare; changed = true; }
      const sh = this.fSh[s] ?? fm; // тень бросает упрощённая крона (двойник), если она есть
      if (sh.castShadow !== (cast && s % 3 < 2)) { sh.castShadow = cast && s % 3 < 2; changed = true; }
    }
    return changed;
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
    if (t.scn) { // картинный лес: матрицы не меняются, при смене сезона пересчитывается только цвет кроны
      hidden = false;
      if (t.done) {
        if (kit.lods[0].foliage) { const c = this.treeColor(t, kit, a, nx, ff, season); this.fFc[gi * 3] = c.r; this.fFc[gi * 3 + 1] = c.g; this.fFc[gi * 3 + 2] = c.b; this.forestDirty = true; }
        return;
      }
    }
    const winter = (a === 3 ? 1 : 0) * (1 - ff) + (nx === 3 ? ff : 0) * (a === 3 ? 0 : 1);
    const alive = t.amt > 0 && !hidden;
    const sc = alive ? t.s * (0.6 + 0.4 * t.amt / t.max) : 0;
    // подстилка из опавших листьев под лиственным деревом (виден ковёр осенью, см. setLeaf)
    const li = this.litterOf[gi];
    if (li >= 0 && this.litter) { const lr = alive ? Math.max(kit.radius, 1.4) * t.s * 2.9 : 0; d.position.set(t.x, t.y + 0.1, t.z); d.rotation.set(0, t.rot, 0); d.scale.set(lr, 1, lr); d.updateMatrix(); this.litter.setMatrixAt(li, d.matrix); this.litter.instanceMatrix.needsUpdate = true; }
    d.position.set(t.x, t.y, t.z); d.rotation.set(0, t.rot, 0);
    const wv = 1 + t.val * 0.13 + t.hue * 0.05; // каждое дерево чуть шире / уже — форма не повторяется
    d.scale.set(sc * wv, sc, sc * wv); d.updateMatrix(); d.matrix.toArray(this.fT, gi * 16);
    // радиус и высота центра — для отсечения по камере
    this.fR[gi] = alive ? Math.max(kit.height * 0.5, kit.radius) * sc * 1.1 : 0; this.fY[gi] = kit.height * 0.5 * sc;
    const k = 1 + t.val * 0.1; this.tcol.setRGB(k, k * (1 + t.hue * 0.02), k * (1 - t.hue * 0.03));
    this.fTc[gi * 3] = this.tcol.r; this.fTc[gi * 3 + 1] = this.tcol.g; this.fTc[gi * 3 + 2] = this.tcol.b;
    this.forestDirty = true;
    if (t.scn) t.done = true;
    if (!kit.lods[0].foliage) return;
    // лиственные зимой сбрасывают листву: крона сжимается вокруг своего центра
    const fk = 1; void winter; // зимой листвы нет вовсе (скрывается в setLeaf), а не «усыхает» вдвое
    d.position.y = t.y + kit.cy * sc * (1 - fk); d.scale.set(sc * fk * wv, sc * fk, sc * fk * wv); d.updateMatrix(); d.matrix.toArray(this.fF, gi * 16);
    const c = this.treeColor(t, kit, a, nx, ff, season);
    this.fFc[gi * 3] = c.r; this.fFc[gi * 3 + 1] = c.g; this.fFc[gi * 3 + 2] = c.b;
  }
  /** оттенок кроны: множитель сезона × свой оттенок дерева (рощи окрашены похоже, но каждое чуть светлее / темнее / желтее) */
  private _aut: [number, number, number] = [1, 1, 1];
  treeColor(t: Tree, kit: TreeKit, a: number, b: number, f: number, season = 0) {
    const set = TREE_TINT[kit.group === 'conifer' ? 'conifer' : 'broad'], broad = kit.group !== 'conifer';
    // у лиственных осень задаётся отдельно (ниже): до неё и после неё — «летний» оттенок, а не резкий скачок цвета в конце сезона
    const ia = broad && a === 2 ? 1 : a, ib = broad && (b === 2 || (a === 2 && b === 3)) ? 1 : b;
    const A = set[ia][t.variant % 3], B = set[ib][t.variant % 3];
    const c = this.tcol.setRGB(lerp(A[0], B[0], f), lerp(A[1], B[1], f), lerp(A[2], B[2], f)).multiply(kit.base);
    c.r *= 1 + t.val * 0.13 + t.hue * 0.09; c.g *= 1 + t.val * 0.11 + t.hue * 0.02; c.b *= 1 + t.val * 0.1 - t.hue * 0.13; // от тёплых оливковых до чуть более прохладных крон (мягко, без кислотных сдвигов)
    if (t.zone === 6 && a < 3) c.multiplyScalar(0.84); // Древняя чаща — гуще и темнее
    if (t.zone === 5) c.multiplyScalar(0.8); // болото
    if (broad) {
      const p = autumnProgress(season);
      if (p > 0) {
        // «жребий» дерева: рощи окрашены похоже (hue — по пятнам), но каждое дерево чуть отличается
        const h1 = Math.sin(t.x * 12.9898 + t.z * 78.233) * 43758.5453, h2 = Math.sin(t.x * 39.346 + t.z * 11.135) * 24634.6345;
        const u = Math.min(0.999, Math.max(0, (h1 - Math.floor(h1)) * 0.62 + (t.hue * 0.5 + 0.5) * 0.38)), off = (h2 - Math.floor(h2)) * 0.34;
        const m = autumnTint(u, p, off, this._aut), v = 1 + t.val * 0.14;
        c.r = lerp(c.r, this._aut[0] * v * kit.base.r, m); c.g = lerp(c.g, this._aut[1] * v * kit.base.g, m); c.b = lerp(c.b, this._aut[2] * v * kit.base.b, m);
      }
    }
    return c;
  }
  /** Сезонная перекраска деревьев. Первый вызов (старт / загрузка) — сразу для всех. Дальше, пока идёт переход сезона, applySeason вызывается каждые ~0,7 с и раньше
   *  пересчитывал ВСЕ деревья за один кадр (скачок времени кадра). Теперь работа делится на порции по кадрам (tickForestSeason): итоговые цвета те же,
   *  просто последние деревья перекрашиваются на несколько кадров позже — разница одного шага 0,01 сезона глазом не видна. */
  private fsSeason = 0; private fsCursor = -1; private fsInit = false;
  updateForestSeason(s: number) {
    if (!opt.seasonSlice || !this.fsInit) { this.fsInit = true; this.fsCursor = -1; for (const t of this.trees) this.updateTree(t, s, t.scn ? false : this.treeHidden(t)); return; }
    this.fsSeason = s; this.fsCursor = 0;
  }
  /** каждый кадр: очередная порция деревьев сезонной перекраски */
  tickForestSeason(budget = 1200) {
    if (this.fsCursor < 0) return;
    const T = this.trees, s = this.fsSeason, end = Math.min(T.length, this.fsCursor + budget);
    let i = this.fsCursor;
    for (; i < end; i++) { const t = T[i]; this.updateTree(t, s, t.scn ? false : this.treeHidden(t)); }
    this.fsCursor = i >= T.length ? -1 : i;
  }
  hiddenFn: (t: Tree) => boolean = () => false;
  treeHidden(t: Tree) { return this.hiddenFn(t); }

  /** Статистика леса за последний кадр (для отладки): сколько деревьев нарисовано на каждом уровне детализации. */
  forestStats = { visible: 0, lod: [0, 0, 0] };
  private frustum = new THREE.Frustum(); private pv = new THREE.Matrix4(); private pvProj = new THREE.Matrix4(); private sph = new THREE.Sphere(); private viewM = new Float64Array(18);
  /**
   * Заполняет инстанс-меши ТОЛЬКО деревьями, попавшими в камеру (пирамида видимости + запас на тени).
   * Уровень детализации — по расстоянию до камеры (с гистерезисом, чтобы не мерцало на границе).
   * Перестраивается только когда камера сдвинулась или дерево изменилось.
   */
  /** Чанки леса 16×16 ед.: сначала отсекаются целые участки карты, потом — деревья только в уцелевших. */
  private chunkIdx: Int32Array[] = []; private chunkX: number[] = []; private chunkZ: number[] = [];
  private buildChunks() {
    // сетка чанков покрывает и картинный лес за краем: по x от 0 до W + EXT_X, по z от −EXT_Z до H + EXT_Z (EXT_Z кратно 16 — границы чанков настоящего леса те же)
    const CK = 16, ew = this.extW, cols = Math.ceil((W + EXT_X + ew) / CK), rows = Math.ceil((H + 2 * EXT_Z) / CK), lists: number[][] = Array.from({ length: cols * rows }, () => []);
    this.trees.forEach((t, i) => lists[clamp(Math.floor((t.z + EXT_Z) / CK), 0, rows - 1) * cols + clamp(Math.floor((t.x + ew) / CK), 0, cols - 1)].push(i));
    lists.forEach((l, c) => { if (!l.length) return; this.chunkIdx.push(Int32Array.from(l)); this.chunkX.push(((c % cols) + 0.5) * CK - ew); this.chunkZ.push((Math.floor(c / cols) + 0.5) * CK - EXT_Z); });
  }
  /** true — набор видимых деревьев перестроен (тогда и карту теней надо обновить) */
  updateForestView(cam: THREE.PerspectiveCamera): boolean {
    cam.updateMatrixWorld();
    const e = cam.matrixWorld.elements;
    /* Перестраиваем набор видимых деревьев, как только изменилось ЛЮБОЕ число матрицы камеры (или её проекции).
       Раньше здесь был один «хэш» — взвешенная сумма нескольких чисел: при движении камеры вдоль направления, где взвешенная сумма не меняется,
       ключ оставался прежним, лес не перестраивался, и деревья по краям кадра появлялись разом лишь когда камера останавливалась («сыпались»). */
    const vm = this.viewM; let moved = this.forestDirty;
    if (!moved) { for (let i = 0; i < 16; i++) if (Math.abs(e[i] - vm[i]) > 1e-5) { moved = true; break; } }
    if (!moved && (Math.abs(cam.aspect - vm[16]) > 1e-6 || Math.abs(cam.fov - vm[17]) > 1e-6)) moved = true;
    if (!moved) return false;
    for (let i = 0; i < 16; i++) vm[i] = e[i];
    vm[16] = cam.aspect; vm[17] = cam.fov; this.forestDirty = false;
    /* Пирамида видимости для отбора чуть шире настоящей (≈ на 7 %): деревья у самой кромки кадра уже на месте до того, как въедут в него,
       и тени деревьев, стоящих за кадром, тоже успевают попасть на экран */
    const pj = this.pvProj.copy(cam.projectionMatrix); pj.elements[0] *= 0.93; pj.elements[5] *= 0.93;
    this.pv.multiplyMatrices(pj, cam.matrixWorldInverse); this.frustum.setFromProjectionMatrix(this.pv);
    const cnt = this.slotCount; cnt.fill(0);
    const cx = e[12], cy = e[13], cz = e[14], stats = this.forestStats; stats.visible = 0; stats.lod[0] = stats.lod[1] = stats.lod[2] = 0;
    const trees = this.trees, fR = this.fR, fT = this.fT, fF = this.fF, fTc = this.fTc, fFc = this.fFc, sph = this.sph, fr = this.frustum;
    const lk = settings.quality === 'high' ? 1 : settings.quality === 'medium' ? 0.8 : 0.62; // на слабых устройствах дальности LOD короче
    const LN = LOD_NEAR * lk, LM = LOD_MID * lk, N2 = LN * LN, M2 = LM * LM;
    for (let c = 0; c < this.chunkIdx.length; c++) {
      sph.center.set(this.chunkX[c], 3, this.chunkZ[c]); sph.radius = 26; // 11.3 (полудиагональ) + деревья + запас на тени
      if (!fr.intersectsSphere(sph)) continue;
      const ids = this.chunkIdx[c];
      for (let n = 0; n < ids.length; n++) {
        const i = ids[n], rad = fR[i]; if (rad <= 0) continue;
        const t = trees[i], sy = t.y + this.fY[i];
        sph.center.set(t.x, sy, t.z); sph.radius = rad + 6; // +6: тени соседних деревьев падают в кадр, плюс качание кроны на ветру
        if (!fr.intersectsSphere(sph)) continue;
        const dx = cx - t.x, dy = cy - sy, dz = cz - t.z, d2 = dx * dx + dy * dy + dz * dz;
        let lod = d2 < N2 ? 0 : d2 < M2 ? 1 : 2;
        if (lod !== t.lod) { // гистерезис
          const dd = Math.sqrt(d2);
          if (t.lod === 0 && dd < LN + 6) lod = 0;
          else if (t.lod === 1 && dd > LN - 6 && dd < LM + 6) lod = 1;
          else if (t.lod === 2 && dd > LM - 6) lod = 2;
        }
        t.lod = lod;
        const kit = this.kits[t.sp], slot = (SPI[t.sp] * NV + this.tv[i]) * 3 + Math.min(lod, kit.lods.length - 1), q = cnt[slot]++;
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
    for (let s = 0; s < SLOTS; s++) {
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
  tMesh: (THREE.InstancedMesh | undefined)[] = []; fMesh: (THREE.InstancedMesh | undefined)[] = []; fSh: (THREE.InstancedMesh | undefined)[] = [];
  private slotCount = new Int32Array(SLOTS); tv = new Uint8Array(0); forestDirty = true;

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
    if (rocks()) { // камень и железо — во всех районах, кроме стоянки и Волчьего леса; у Тёмной Горы — жилы для шахты
      const S: [number, number][] = [[70, 14], [88, 24], [60, 30], [124, 12], [142, 26], [112, 28], [112, 50], [146, 46], [128, 66], [46, 78], [20, 96], [36, 102], [64, 84], [90, 98], [74, 104], [120, 84], [146, 98], [128, 102], [70, 60], [92, 64], [66, 52]];
      const F: [number, number][] = [[78, 28], [100, 16], [134, 22], [140, 40], [120, 58], [144, 62], [34, 84], [14, 80], [76, 86], [100, 92], [132, 88], [150, 82], [90, 62], [68, 60], [94, 46]];
      S.forEach(([x, z]) => { if (this.heightAt(x, z) > 0.4) place('stone', x, z); });
      F.forEach(([x, z]) => { if (this.heightAt(x, z) > 0.4) place('iron', x, z); });
      return;
    }
    if (MAPCFG.tutorial) {
      [[102, 66], [107, 62], [100, 71], [106, 70]].forEach(([x, z]) => place('stone', x, z));
      if (MAPCFG.sandbox === 'grad') { // песочница: руда и камень есть и в лесах — их можно занять и разрабатывать
        [[132, 48], [139, 64], [146, 50]].forEach(([x, z]) => place('iron', x, z));
        [[134, 58], [145, 62], [60, 18], [72, 12], [62, 94], [72, 102], [36, 22], [38, 92], [100, 24]].forEach(([x, z]) => { if (this.heightAt(x, z) > 0.4) place('stone', x, z); });
        [[68, 22], [60, 100]].forEach(([x, z]) => place('iron', x, z));
      }
      // Первый Град: в окрестных лесах камня и железа нет вовсе (каменного биома нет) — россыпи есть только на самой поляне (прежние номера не меняются)
      return;
    }
    // старт
    [[54, 54], [27, 72], [50, 46]].forEach(([x, z]) => place('stone', x, z));
    // берег
    [[44, 100], [28, 98], [52, 90], [38, 104], [20, 88]].forEach(([x, z]) => { if (this.heightAt(x, z) > 0.4) place('stone', x, z); });
    // горы
    // последняя жила лежала ровно на границе с лагерем разбойников (100, 30) — сдвинута в сторону Железных гор
    [[70, 20], [90, 20], [84, 38], [74, 34], [93.5, 31]].forEach(([x, z]) => place('iron', x, z));
    [[66, 28], [88, 30]].forEach(([x, z]) => place('stone', x, z));
    place('stone', 44, 20); place('stone', 70, 80);
  }
  /** Деревянные части горы (портал, кран, навес) — показываются, когда достроена шахта */
  setMineWood(on: boolean) { const o = this.specials.rocksWood; if (o) o.visible = on; this.mineWood = on; }
  mineWood = false;
  /** непроходимый эллипс (подножие горы) */
  markEllipse(cx: number, cz: number, rx: number, rz: number) {
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      const dx = ((i + 0.5) * CS - cx) / rx, dz = ((j + 0.5) * CS - cz) / rz;
      if (dx * dx + dz * dz < 1) this.block[j * GW + i] = 1;
    }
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
      const want = stony(zn) ? 0.7 : 0.18; // в лесах Первого Града (районы 3 и 4) каменистой пустоши нет
      if (r() > want) continue;
      if (dist(x, z, rocks() ? SB_ROCKS.town.x : 40, rocks() ? SB_ROCKS.town.z : 62) < 9) continue;
      if (rocks() && dist(x, z, SB_ROCKS.mountain.x, SB_ROCKS.mountain.z + 2) < 15) continue;
      const m = rockMeshes[Math.floor(r() * RV)]; if (m.count >= cap) continue;
      const s = (0.2 + r() * ((rocks() ? stony(zn) : zn === 3 && !s1Forests()) ? 0.9 : 0.5)) * 0.8;
      d.position.set(x, h + s * 0.1, z); d.rotation.set((r() - 0.5) * 0.4, r() * 6.28, (r() - 0.5) * 0.4); d.scale.set(s, s * (0.8 + r() * 0.5), s); d.updateMatrix();
      const rc = new THREE.Color(rockCols[Math.floor(r() * rockCols.length)]).multiplyScalar(0.85 + r() * 0.3);
      if (rocks() ? stony(zn) : zn === 3 && !s1Forests()) rc.multiply(new THREE.Color().setRGB(0.95, 0.8, 0.72)); // в горах камни землистее и без яркого мха
      m.setMatrixAt(m.count, d.matrix); m.setColorAt(m.count, rc);
      this.rocks.push({ m, mat: d.matrix.toArray(), col: rc, x, y: h, z, r: 3.4 * s * Math.max(1, d.scale.y / s) });
      m.count++; n++;
    }
    // цветы и грибы — в flora.ts (раньше здесь были разбросанные цветные шарики: они читались как камушки)
    // кусты: листовые кластеры, как у деревьев (shrubs.ts), а не «облачка» — ягодные на Ягодной поляне и обычные по карте
    const hsh = (x: number, z: number, k: number) => { const q = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453; return q - Math.floor(q); };
    for (let i = 0; i < 26; i++) {
      const a = r() * 6.28, rr = 3 + r() * 11;
      const x = 38 + Math.cos(a) * rr * 1.2, z = 24 + Math.sin(a) * rr;
      if (this.heightAt(x, z) < 0.3 || this.zoneAt(x, z) !== 1) continue;
      const sc = 0.95 + r() * 0.5, rot = r() * 6;
      if (MAPCFG.tutorial) continue; // обучение: на поляне и побережье кустов нет (сквозь них проходят герои в заставках)
      const berry = i % 2 === 0;
      this.shrubs.add({ x, y: this.heightAt(x, z) - 0.04, z, s: sc, rot, v: berry ? 3 + (i % 4 === 0 ? 0 : 1) : Math.floor(hsh(x, z, 1) * 3), hue: hsh(x, z, 2) * 2 - 1, val: hsh(x, z, 3) * 2 - 1 });
      if (berry) this.berrySpots.push({ x, z });
    }
    for (let i = 0; i < 40; i++) {
      const x = r() * W, z = r() * H; if (this.heightAt(x, z) < 0.3 || r() > 0.4) continue;
      const zn = this.zoneAt(x, z); if (rocks() ? stony(zn) : (zn === 3 || zn === 4 || zn === 7)) continue;
      if (dist(x, z, 40, 62) < 10) continue;
      const sc = 0.8 + r() * 0.5;
      if (MAPCFG.tutorial && !rocks() && zn <= 1) continue; // обучение: кустов на побережье и на поляне нет (сквозь них проходят герои в заставках)
      this.shrubs.add({ x, y: this.heightAt(x, z) - 0.04, z, s: sc, rot: hsh(x, z, 4) * 6.28, v: Math.floor(hsh(x, z, 1) * 3), hue: hsh(x, z, 2) * 2 - 1, val: hsh(x, z, 3) * 2 - 1 });
    }
    this.shrubs.build(); this.props.add(this.shrubs.group);
    if (this.lastSeasonVal >= 0) this.shrubs.setSeason(this.lastSeasonVal); // сезон мог быть применён раньше, чем кусты собраны
    // грибы
    let mushN = 0; // обучающая карта: на поляне растут ровно два гриба
    for (let i = 0; i < (MAPCFG.tutorial ? 4000 : 220); i++) {
      if (MAPCFG.tutorial && mushN >= 2) break;
      const x = r() * W, z = r() * H; const zn = this.zoneAt(x, z);
      if (this.heightAt(x, z) < 0.3 || ![1, 5, 6].includes(zn) || r() > 0.5) continue;
      if (!MAPCFG.tutorial && zn !== 6) continue; // обычные грибы теперь растут в flora.ts (у деревьев); здесь остались светящиеся синие в чаще
      if (MAPCFG.tutorial && (zn !== 1 || x < 70 || x > 100 || z < 40 || z > 74 || this.groveAt(x, z) > 0.3 || dist(x, z, 84, 57) < 7)) continue; // не в чаще, не у границы и не у идола
      mushN++;
      const m = new THREE.Group(); const s = 0.5 + r() * 0.8;
      add(m, cylG(0.05, 0.07, 0.25, 5), M.white, 0, 0.12, 0); add(m, coneG(0.18, 0.15, 6), cm(zn === 6 ? 0x4ad8ff : 0xc23a2a, 0.6, zn === 6 ? 0x1a98d0 : undefined, zn === 6 ? 0.9 : 0), 0, 0.3, 0);
      m.position.set(x, this.heightAt(x, z), z); m.scale.setScalar(s); m.userData.noShadow = true; this.props.add(m); this.deco.push(m);
    }
    // тростник у воды
    for (let i = 0; i < 160; i++) {
      const x = r() * W, z = r() * H; const h = this.heightAt(x, z);
      if (h < 0.05 || h > 0.4 || this.landMetric(x, z, true) > 2.5) continue; // тростник — только у настоящей воды (картинный берег: учитывает озеро, а не весь «морской» край карты)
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

  /* ---------- подводная жизнь: водоросли и рыба (underwater.ts) ---------- */
  underwater!: Underwater; private lastUT = 0;
  buildUnderwater() {
    this.underwater = new Underwater({ W, H, ponds: this.ponds, hAt: (x, z) => this.heightAt(x, z), waterU: this.waterU });
    this.scene.add(this.underwater.group);
  }
  updateUnderwater(t: number) {
    const dt = Math.max(0, Math.min(0.1, t - this.lastUT)); this.lastUT = t;
    this.underwater?.update(t, dt, this.waterU.uIce.value);
  }
  /** Проход отражения воды: вызывается раз в кадр перед основным рендером (game.renderFrame). */
  reflectPass(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, fr: THREE.Frustum, camDist: number, quality: string, shadowBusy = false) {
    this.waterRefl.render(renderer, this.scene, camera, fr, [this.water, this.underwater.group], camDist, quality, shadowBusy);
  }

  /* ---------- особые места ---------- */
  genSpecials() {
    const P = this.props;
    const sbg = MAPCFG.sandbox === 'grad', s1 = MAPCFG.free && !MAPCFG.sandbox, DEN = sbg ? SB_GRAD_DEN : s1 ? S1_DEN : { x: 92, z: 86 }, BEAR = s1 ? S1_BEAR : { x: 94, z: 16 }; // песочница: логова стоят в лесах карты Первого Града
    const at = (o: THREE.Object3D, x: number, z: number, dy = 0) => { o.position.set(x, this.heightAt(x, z) + dy, z); P.add(o); return o; };
    // логово волков
    { const g = new THREE.Group(); for (let i = 0; i < 7; i++) { const a = i * 0.9; add(g, rockGeo(i), cm(0x6a6a70), Math.cos(a) * 2.5, 0.6, Math.sin(a) * 2.5 + 1, i, i, 0).scale.set(1.3, 1.1, 1.3); } add(g, boxG(2.4, 1.6, 1.5), cm(0x120e0c), 0, 0.8, -0.2);
      for (let i = 0; i < 5; i++) add(g, boxG(0.5, 0.08, 0.08), M.white, (i - 2) * 0.5, 0.1, 2.8 + (i % 2), 0, i, 0);
      add(g, sphG(0.25, 0), M.white, 1.2, 0.2, 3); at(g, DEN.x, DEN.z); this.specials.wolfDen = g; }
    // пещера медведя
    { const g = new THREE.Group(); for (let i = 0; i < 6; i++) { const a = i * 1.0; add(g, rockGeo(i + 20), cm(0x77706a), Math.cos(a) * 2.4, 0.8, Math.sin(a) * 2 + 0.6, i, i, 0).scale.set(1.5, 1.4, 1.4); } add(g, boxG(2.0, 1.8, 1.4), cm(0x0e0a08), 0, 0.9, 0); at(g, BEAR.x, BEAR.z); this.specials.bearCave = g; }
    // священная роща Хозяина Рощи
    { const g = new THREE.Group();
      for (let i = 0; i < 11; i++) { const a = i * 6.28 / 11; const h = 1.4 + (i % 3) * 0.4; add(g, boxG(0.7, h, 0.5), cm(0x9aa49a), Math.cos(a) * 6.5, h / 2, Math.sin(a) * 6.5, 0, -a, (i % 2 - 0.5) * 0.1); add(g, boxG(0.3, 0.08, 0.1), M.rune, Math.cos(a) * 6.2, h * 0.7, Math.sin(a) * 6.2, 0, -a, 0); }
      const go = groveOak(); // дуб рощи — те же листовые кластеры и материал кроны, что у обычных дубов
      go.trunk.scale.setScalar(3.2); go.trunk.castShadow = true; g.add(go.trunk);
      go.fol.scale.setScalar(3.2); g.add(go.fol); (this.specials as any).groveFoliage = go.fol;
      for (let i = 0; i < 14; i++) { const a = i * 0.9, rr = 2.5 + (i % 4) * 0.9; const m = new THREE.Group(); add(m, cylG(0.06, 0.08, 0.3, 5), M.white, 0, 0.15, 0); add(m, coneG(0.22, 0.2, 6), cm(0x4ad8ff, 0.5, 0x1a98d0, 1.0), 0, 0.38, 0); m.position.set(Math.cos(a) * rr, 0, Math.sin(a) * rr); m.scale.setScalar(1.2); g.add(m); }
      at(g, 114, 56); this.specials.grove = g; }
    // лагерь разбойников — целиком из public/models/razboi-camp.glb (camp.ts → spawnCamp), процедурных моделей здесь больше нет
    // капище
    { const g = new THREE.Group();
      // круг каменных тотемов (из модели «Капище»), ступенчатый постамент и Шар духов — см. shrineScene.ts
      const SX = 146, SZ = 62, gy = this.heightAt(SX, SZ);
      const sc = new ShrineScene(g, (dx, dz) => this.heightAt(SX + dx, SZ + dz) - gy);
      sc.bindFog(this.fog, Math.floor(SZ / CS) * GW + Math.floor(SX / CS));
      this.shrineScene = sc; this.anim.push(t => sc.update(t));
      const dome = new THREE.Mesh(new THREE.SphereGeometry(13, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x66ccff, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
      g.add(dome); this.specials.barrier = dome;
      at(g, 146, 62); this.specials.shrine = g; }
    // «Тёмные Скалы»: гора с пещерой (модель рудника без деревянных деталей), четыре волчьих пещеры у горы и пещера в лесу
    if (rocks()) {
      const wolfCave = (x: number, z: number, seed: number) => {
        const g = new THREE.Group();
        for (let i = 0; i < 8; i++) { const a = i * 0.8 + seed; add(g, rockGeo(i + seed), cm(0x6a6a70), Math.cos(a) * 2.7, 0.6, Math.sin(a) * 2.4 + 0.6, i, i, 0).scale.set(1.35, 1.2, 1.35); }
        add(g, boxG(2.6, 1.7, 1.5), cm(0x120e0c), 0, 0.85, 0);
        for (let i = 0; i < 5; i++) add(g, boxG(0.5, 0.08, 0.08), M.white, (i - 2) * 0.5, 0.1, 2.8 + (i % 2), 0, i, 0);
        add(g, sphG(0.25, 0), M.white, 1.2, 0.2, 3);
        g.position.set(x, this.heightAt(x, z), z); g.rotation.y = 0.2 * seed; P.add(g); return g;
      };
      this.specials.wolfCaveWood = wolfCave(SB_ROCKS.wolfwood.x, SB_ROCKS.wolfwood.z, 1);
      SB_ROCKS.caves.forEach((c, i) => { this.specials['wolfCave' + i] = wolfCave(c.x, c.z, 2 + i); });
      const m = SB_ROCKS.mountain;
      buildMountain(this, m.x, m.z, m.k);
      this.markEllipse(m.x, m.z - 0.8, 10.2, 6.2);
    }
    // болотные огоньки и лужи
    for (let i = 0; i < 6; i++) { const x = 108 + i * 6, z = 88 + (i % 3) * 5; if (this.zoneAt(x, z) !== 5 || this.heightAt(x, z) < 0.1) continue; const w = new THREE.Mesh(sphG(0.18, 1), new THREE.MeshBasicMaterial({ color: 0x7affd8 })); w.position.set(x, 1.2, z); P.add(w); this.wisps.push(w); }
    for (let i = 0; i < 14; i++) { const x = 104 + (i * 7.3) % 36, z = 80 + (i * 5.1) % 24; if (this.zoneAt(x, z) !== 5 || this.heightAt(x, z) < 0.2) continue; const p = new THREE.Mesh(new THREE.CircleGeometry(0.9 + (i % 3) * 0.4, 9).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x2c4a3a, roughness: 0.2, transparent: true, opacity: 0.85 })); p.position.set(x, this.heightAt(x, z) + 0.03, z); P.add(p); }
    // рябь на воде (рыба) — тонкие мелкие кольца, бледные и прозрачные. Кольцо растёт максимум до ≈3.7 своих радиусов, и на всей этой площади
    // дно должно быть заметно глубже уреза (с запасом на накат волны): рябь остаётся на воде и не заходит на берег.
    if (MAPCFG.tutorial) for (const [k, o] of Object.entries(this.specials)) o.visible = (sbg && k === 'wolfDen') || (rocks() && (k.startsWith('wolfCave') || k === 'rocksHill')); // (в Первом Граде логово и берлога появляются, когда открываются окрестные земли — game/s1lands.ts) // логова, роща, лагерь и капище основной карты в обучении не нужны
    let rn = 0;
    for (let i = 0; i < 2500 && rn < 14; i++) {
      const x = 4 + Math.random() * 60, z = 70 + Math.random() * 38;
      const hc = this.heightAt(x, z); if (hc > -0.6 || hc < -1.3) continue;
      const baseR = 0.12 + Math.random() * 0.18, reach = baseR * 3.8 + 0.7;
      let deep = true;
      for (let k = 0; deep && k < 12; k++) {
        const an = k * Math.PI / 6, ca = Math.cos(an), sa = Math.sin(an);
        if (this.heightAt(x + ca * reach, z + sa * reach) > -0.45 || this.heightAt(x + ca * reach * 0.5, z + sa * reach * 0.5) > -0.45) deep = false;
      }
      if (!deep) continue;
      const thickness = 0.018 + Math.random() * 0.02;
      const rp = new THREE.Mesh(new THREE.RingGeometry(baseR, baseR + thickness, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16 + Math.random() * 0.08, depthWrite: false }));
      rp.position.set(x, 0.25, z); P.add(rp); this.ripples.push(rp); rn++;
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
    this.borderChains = this.chainBorders();
    const S = BORDER_PX;
    this.borderCv = document.createElement('canvas'); this.borderCv.width = W * S; this.borderCv.height = H * S;
    this.borderTex = new THREE.CanvasTexture(this.borderCv); this.borderTex.colorSpace = THREE.SRGBColorSpace; this.borderTex.anisotropy = 4;
    // границы рисуются прямо в шейдере земли (см. buildTerrain): отдельного меша больше нет
    this.terrainU.uBorder.value = this.borderTex;
    this.setBorderColors(ZONES.map(() => 0), ZONES.map(() => false));
  }
  /** Границы зон как плавные кривые. Зоны лежат на клеточной сетке 2×2 ед., и «сырая» граница — лесенка из прямых углов.
   *  Отрезки одной пары зон склеиваются в цепочки (до стыков трёх зон / берега), затем каждая цепочка сглаживается:
   *  несколько проходов усреднения вершин (лесенка превращается в плавную дугу, концы на стыках неподвижны)
   *  и два шага срезания углов Чайкина. На игру это не влияет — зоны по-прежнему считаются по клеткам. */
  borderChains: { a: number; b: number; closed: boolean; pts: [number, number][] }[] = [];
  private chainBorders() {
    const byPair = new Map<string, number[]>();
    this.borderSegs.forEach(([a, b], s) => { const k = a < b ? `${a}|${b}` : `${b}|${a}`; let l = byPair.get(k); if (!l) byPair.set(k, l = []); l.push(s); });
    const smooth = (path: [number, number][], closed: boolean): [number, number][] => {
      let P = path.map(p => [p[0], p[1]] as [number, number]);
      if (closed) P.pop(); // последняя точка повторяет первую
      for (let it = 0; it < 6; it++) {
        const n = P.length, Q = P.map(p => [p[0], p[1]] as [number, number]);
        for (let i = 0; i < n; i++) {
          if (!closed && (i === 0 || i === n - 1)) continue;
          const p0 = P[(i - 1 + n) % n], p2 = P[(i + 1) % n];
          Q[i] = [(p0[0] + 2 * P[i][0] + p2[0]) / 4, (p0[1] + 2 * P[i][1] + p2[1]) / 4];
        }
        P = Q;
      }
      for (let it = 0; it < 2; it++) {
        const n = P.length, R: [number, number][] = [];
        if (!closed) R.push(P[0]);
        for (let i = 0; i < (closed ? n : n - 1); i++) {
          const p = P[i], q = P[(i + 1) % n];
          R.push([p[0] * 0.75 + q[0] * 0.25, p[1] * 0.75 + q[1] * 0.25], [p[0] * 0.25 + q[0] * 0.75, p[1] * 0.25 + q[1] * 0.75]);
        }
        if (!closed) R.push(P[n - 1]);
        P = R;
      }
      if (closed) P.push(P[0]);
      return P;
    };
    const out: { a: number; b: number; closed: boolean; pts: [number, number][] }[] = [];
    for (const [k, segs] of byPair) {
      const [za, zb] = k.split('|').map(Number);
      const adj = new Map<string, { to: string; s: number }[]>(), pos = new Map<string, [number, number]>();
      const add = (u: string, v: string, s: number) => { let l = adj.get(u); if (!l) adj.set(u, l = []); l.push({ to: v, s }); };
      for (const s of segs) {
        const [x0, z0, x1, z1] = this.borderLines[s], u = `${x0},${z0}`, v = `${x1},${z1}`;
        pos.set(u, [x0, z0]); pos.set(v, [x1, z1]); add(u, v, s); add(v, u, s);
      }
      const used = new Set<number>();
      const walk = (start: string) => {
        const path = [start]; let cur = start;
        for (;;) {
          const nx = adj.get(cur)!.find(e => !used.has(e.s)); if (!nx) break;
          used.add(nx.s); path.push(nx.to); cur = nx.to;
          if (cur === start || adj.get(cur)!.length !== 2) break;
        }
        const closed = path.length > 3 && path[0] === path[path.length - 1];
        out.push({ a: za, b: zb, closed, pts: smooth(path.map(id => pos.get(id)!), closed) });
      };
      for (const [v, l] of adj) if (l.length !== 2) while (adj.get(v)!.some(e => !used.has(e.s))) walk(v); // открытые цепочки: от стыков и концов
      for (const s of segs) if (!used.has(s)) walk(`${this.borderLines[s][0]},${this.borderLines[s][1]}`); // замкнутые кольца
    }
    return out;
  }
  setBorderColors(own: number[], hostile: boolean[]) {
    const ctx = this.borderCv.getContext('2d')!, S = BORDER_PX;
    ctx.clearRect(0, 0, this.borderCv.width, this.borderCv.height);
    const groups = new Map<string, { chains: number[]; internal: boolean }>();
    this.borderChains.forEach(({ a, b }, ci) => {
      const oa = own[a], ob = own[b], o = Math.max(oa, ob);
      const hz = hostile[a] || hostile[b];
      const bothOwned = oa > 0.5 && ob > 0.5; // оба района принадлежат игроку — внутренняя граница
      // цвета зон: Хозяин Рощи (zone 6) — жёлто-зелёный, Разбойники (zone 7) — жёлтый
      const isLeshy = !rocks() && (a === 6 || b === 6) && !bothOwned;
      const isBandit = !rocks() && (a === 7 || b === 7) && !bothOwned;
      let r: number, g: number, bl: number;
      if (isLeshy && o < 0.5) {
        r = 160; g = 190; bl = 50; // жёлто-зелёный
      } else if (isBandit && o < 0.5) {
        r = 210; g = 190; bl = 50; // жёлтый
      } else {
        // нейтральная — глухой тёмно-красный, ваша земля — тёплый алый, враждебный район — кровавый
        r = 150; g = 52; bl = 46;
        if (hz) { r = 190; g = 38; bl = 40; }
        r = lerp(r, 214, o); g = lerp(g, 74, o); bl = lerp(bl, 54, o);
      }
      const key = `${Math.round(r / 6) * 6},${Math.round(g / 6) * 6},${Math.round(bl / 6) * 6}|${bothOwned ? 1 : 0}`;
      let entry = groups.get(key); if (!entry) groups.set(key, entry = { chains: [], internal: bothOwned }); entry.chains.push(ci);
    });
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    // мягкое гало + тонкая сердцевина; внутренние границы тоньше и бледнее
    const passesNormal: [number, number][] = [[3.4, 0.04], [1.7, 0.085], [0.7, 0.2], [0.24, 0.3]];
    const passesInternal: [number, number][] = [[1.9, 0.02], [0.9, 0.04], [0.34, 0.1]];
    for (const [key, entry] of groups) {
      const colorKey = key.split('|')[0];
      const passes = entry.internal ? passesInternal : passesNormal;
      for (const [wd, al] of passes) {
        ctx.beginPath();
        for (const ci of entry.chains) {
          const { pts, closed } = this.borderChains[ci];
          pts.forEach(([x, z], i) => (i ? ctx.lineTo(x * S, z * S) : ctx.moveTo(x * S, z * S)));
          if (closed) ctx.closePath();
        }
        ctx.strokeStyle = `rgba(${colorKey},${al})`; ctx.lineWidth = wd * S; ctx.stroke();
      }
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
    /* Пучок — 9 изогнутых травинок разной высоты: высокие в центре, короткие по краям, каждая сужается к кончику и загибается (2 звена = 3 треугольника).
       Цвет: тёмное сочное основание → средний тон → светлый, чуть желтоватый кончик (подсвеченный на просвет). */
    const NB = 11;
    for (let i = 0; i < NB; i++) {
      const a = r() * 6.283, rad = Math.pow(r(), 0.7) * 0.085, centre = 1 - rad / 0.09;
      const h = (0.24 + r() * 0.26 + centre * 0.2), w = 0.02 + r() * 0.012, lean = 0.015 + r() * 0.1 + (1 - centre) * 0.05, bend = (r() - 0.5) * 0.2;
      const ox = Math.cos(a) * rad, oz = Math.sin(a) * rad, fa = a + (r() - 0.5) * 1.4, dx = -Math.sin(fa), dz = Math.cos(fa); // плоскость травинки — своя, не радиальная
      const ldx = Math.cos(a + (r() - 0.5) * 1.2), ldz = Math.sin(a + (r() - 0.5) * 1.2);
      const mx = ldx * lean * 0.3, mz = ldz * lean * 0.3, tx = ldx * lean + dx * bend, tz = ldz * lean + dz * bend;
      const hm = h * 0.55, ht = h * 0.9 - lean * 0.3;
      const bv = 0.3 + r() * 0.14, mv = 0.62 + r() * 0.2, tv = 0.86 + r() * 0.2;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([
        ox - dx * w, 0, oz - dz * w,  ox + dx * w, 0, oz + dz * w,
        ox + mx - dx * w * 0.7, hm, oz + mz - dz * w * 0.7,  ox + mx + dx * w * 0.7, hm, oz + mz + dz * w * 0.7,
        ox + tx, ht, oz + tz,
      ], 3));
      const c0: number[] = [bv, bv * 1.1, bv * 0.75], c1: number[] = [mv, mv * 1.06, mv * 0.78], c2: number[] = [tv * 1.06, tv * 1.04, tv * 0.74];
      g.setAttribute('color', new THREE.Float32BufferAttribute([...c0, ...c0, ...c1, ...c1, ...c2], 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
      g.setAttribute('aGw', new THREE.Float32BufferAttribute([-dx, 0, -dz, dx, 0, dz, -dx * 0.7, 0, -dz * 0.7, dx * 0.7, 0, dz * 0.7, 0, 0, 0], 3));
      g.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]); parts.push(g);
    }
    const geo = mergeGeometries(parts, false)!;
    const mat = grassStable(softPlant(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }), false, 0.1));
    mat.userData.noLook = true;
    // Трава НЕ пишет в буфер глубины: иначе тысячи тонких травинок попадали в SSAO (он читает глубину), и тень от «пикселя к пикселю» кипела;
    // теперь SSAO видит гладкую землю под травой. Рисуется последней в проходе непрозрачных (renderOrder), поэтому корректно скрывается за деревьями и домами.
    mat.depthWrite = false;
    // раскладываем пучки по чанкам (порядок внутри чанка случайный — «первые k» всегда равномерная выборка для разрежения вдали)
    const CK = 24, cols = Math.ceil(W / CK), rows = Math.ceil(H / CK);
    const lists: { x: number; z: number; h: number; m: number[]; jit: number[] }[][] = Array.from({ length: cols * rows }, () => []);
    const d = new THREE.Object3D(); let n = 0; const cap = 7500; // пучков чуть больше, но каждый — из 9 изогнутых травинок
    // оттенки пучков: у каждого — свой тон (сочный, светло-салатовый, тёмный, сизоватый, жёлто-оливковый…)
    const TONES: [number, number, number][] = [[1, 1, 1], [1.1, 1.04, 0.78], [0.86, 0.94, 0.82], [0.95, 1.02, 0.9], [1.14, 1.0, 0.7], [0.8, 0.88, 0.76], [1.03, 1.08, 0.9], [0.9, 0.97, 0.8]]; // тёплая оливковая гамма: голубоватых и «мятных» оттенков нет
    for (let tries = 0; tries < 260000 && n < cap; tries++) {
      const x = 1 + r() * (W - 2), z = 1 + r() * (H - 2);
      // пучки растут скоплениями: крупные пятна покрова × мелкие островки (по шуму), между ними — голая трава
      const macro = smooth(0.3, 0.62, fbm(x * 0.06 + 3, z * 0.06 + 9, 505, 3)), micro = smooth(0.42, 0.62, fbm(x * 0.4 + 5, z * 0.4 + 1, 507, 2));
      const dens = 0.05 + 0.95 * micro * (0.3 + 0.7 * macro);
      if (r() > dens) continue;
      const h = this.heightAt(x, z), zn = this.zoneAt(x, z);
      if ((rocks() ? stony(zn) : zn === 3) && r() > 0.08 && !noMountains()) continue; // в горах зелёных пучков почти нет: там свои сухие травы (flora.ts)
      if (zn === 4 && !rocks() && r() > 0.45 && !s1Forests()) continue;
      const fit = this.plant.fit(x, z); // вода, пляж, вытоптанное, постройки, ресурсы, стволы — маски посадки
      if (fit <= 0 || r() > fit) continue;
      const gv = this.groundVar(x, z);
      if (r() > 0.25 + 0.75 * this.plant.green(x, z)) continue; // на сухой жёлтой земле — реже
      const s = 0.42 + r() * 0.42; // мелкие пучки
      d.position.set(x, h - 0.02, z); d.rotation.set((r() - 0.5) * 0.14, r() * 6.28, (r() - 0.5) * 0.14); d.scale.set(s * (0.75 + r() * 0.5), s * (0.7 + r() * 0.75), s * (0.75 + r() * 0.5)); d.updateMatrix();
      const dry = r() < 0.12 ? 0.4 + r() * 0.6 : 0, dark = r() < 0.14 ? 0.7 : 1;
      const tn = TONES[Math.floor(r() * TONES.length)], tj = 0.9 + r() * 0.2;
      lists[Math.min(rows - 1, Math.floor(z / CK)) * cols + Math.min(cols - 1, Math.floor(x / CK))].push({ x, z, h, m: d.matrix.toArray(), jit: [dark * (0.74 + r() * 0.52), (r() - 0.5) * 2, dry, gv.dry, gv.yel, tn[0] * tj, tn[1] * tj, tn[2] * tj] });
      n++;
    }
    lists.forEach((l, c) => {
      if (!l.length) return;
      const m = new THREE.InstancedMesh(geo, mat, l.length);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(l.length * 3), 3);
      const idx = new Int32Array(l.length), jit = new Float32Array(l.length * 8);
      l.forEach((t, i) => { m.instanceMatrix.array.set(t.m, i * 16); idx[i] = Math.round(t.z) * (W + 1) + Math.round(t.x); jit.set(t.jit, i * 8); });
      m.receiveShadow = true; m.instanceMatrix.needsUpdate = true; m.renderOrder = 5;
      const ccx = ((c % cols) + 0.5) * CK, ccz = (Math.floor(c / cols) + 0.5) * CK;
      m.boundingSphere = new THREE.Sphere(new THREE.Vector3(ccx, 2, ccz), CK * 0.75 + 3); // frustumCulled остаётся включённым — чанки вне кадра не рисуются
      this.props.add(m);
      this.grassChunks.push({ mesh: m, cx: ccx, cz: ccz, n: l.length, idx, jit });
    });
    this.grassCount = n;
  }
  /** густота травы по настройке качества: на слабых устройствах пучков меньше */
  setGrassQuality(q: 'low' | 'medium' | 'high') { this.grassQ = q === 'high' ? 1 : q === 'medium' ? 0.55 : 0.25; this.flora?.setQuality(this.grassQ); this.forestDirty = true; }
  /** разрежение травы по расстоянию до камеры (вызывается из updateForestView) */
  private updateGrassView(cx: number, cy: number, cz: number) {
    this.flora?.setVisible(this.grassOn);
    for (const c of this.grassChunks) {
      // число пучков в чанке от камеры не зависит (иначе трава «выскакивает»): дальность решает шейдер (grassStable), здесь — только отбрасывание далёких чанков целиком
      const d = Math.hypot(cx - c.cx, cy - 1, cz - c.cz) - 17, cnt = Math.floor(c.n * this.grassQ);
      c.mesh.count = cnt; c.mesh.visible = this.grassOn && cnt > 0; void d; // трава видна на любом зуме — отсекает только рамка камеры
    }
    for (const c of this.scatter) {
      const d = Math.hypot(cx - c.cx, cy - 1, cz - c.cz) - 12;
      // галька видна всегда (отсекается только рамкой камеры): раньше целые куски гальки исчезали при отдалении и в «низком» качестве
      // и это сильно бросалось в глаза. Папоротники и кусты — по-прежнему по дальности и качеству.
      c.mesh.visible = c.kind === 'pebble' || c.kind === 'flat' || c.kind === 'clod' || (this.grassOn && this.grassQ > 0.3); void d; // не исчезают при отдалении камеры
    }
  }
  /** «Земляной» тон (линейный RGB, без сезонной окраски) в точке: от него флора берёт оттенок травы, чтобы пучки не выбивались из общей картины. */
  groundColor(x: number, z: number): [number, number, number] {
    const k = Math.max(0, Math.min(H, Math.round(z))) * (W + 1) + Math.max(0, Math.min(W, Math.round(x))), b = this.baseColors;
    return [b[k * 3], b[k * 3 + 1], b[k * 3 + 2]];
  }
  /** цвет пучка = цвет земли в этой точке (сезонный) × светлее × свой оттенок; зимой под снегом травы не видно */
  updateGrass(a: number, f: number) {
    void a; void f;
    if (!this.grassChunks.length) return;
    this.grassOn = SNOW_U.value < 0.985; this.forestDirty = true; // под сплошным снегом пучки не рисуются; раньше — они «уходят в землю» в шейдере
    const col = this.terrainGeo.attributes.color as THREE.BufferAttribute, pa = GROUND_U.uPatch.value, dk = pa.x, yk = pa.y, fr = SNOW_U.value * 0.4;
    for (const c of this.grassChunks) {
      const ic = c.mesh.instanceColor!, J = c.jit;
      for (let i = 0; i < c.n; i++) {
        const k = c.idx[i], j = J[i * 8], hue = J[i * 8 + 1], dry = Math.min(1, J[i * 8 + 2] + J[i * 8 + 3] * dk * 1.1), yel = J[i * 8 + 4] * yk;
        // пожухлые пучки — тусклые соломенно-бурые, пожелтевшие — жёлтые; под первым снегом — слегка припорошены
        let r = col.getX(k) * 1.95 * j * (1 + hue * 0.1 + dry * 0.38) * (1 + yel * 0.24) * J[i * 8 + 5], g = col.getY(k) * 2.2 * j * (1 + hue * 0.03 - dry * 0.2) * (1 + yel * 0.1) * J[i * 8 + 6], b = col.getZ(k) * 1.55 * j * (1 - hue * 0.1 - dry * 0.4) * (1 - yel * 0.42) * J[i * 8 + 7];
        r += (0.62 - r) * fr; g += (0.66 - g) * fr; b += (0.72 - b) * fr;
        ic.setXYZ(i, r, g, b);
      }
      ic.needsUpdate = true;
    }
  }


  /* ---------- «утоптанная» земля у построек ---------- */
  /** Рисует на карте утоптанности скруглённый прямоугольник вокруг здания: земля у построек превращается в тропу и двор. */
  stampDirt(cx: number, cz: number, rx: number, rz: number) {
    const T = 2, tw = W * T, th = H * T, d = this.trampData, pad = 1.15; // pad было 2.2: двор — узкая полоса у стен, а не огромное пятно
    const i0 = Math.max(0, Math.floor((cx - rx - pad) * T)), i1 = Math.min(tw - 1, Math.ceil((cx + rx + pad) * T));
    const j0 = Math.max(0, Math.floor((cz - rz - pad) * T)), j1 = Math.min(th - 1, Math.ceil((cz + rz + pad) * T));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = (i + 0.5) / T, z = (j + 0.5) / T;
      const q = Math.pow(Math.abs(x - cx) / (rx + pad), 3) + Math.pow(Math.abs(z - cz) / (rz + pad), 3) + (fbm(x * 0.45, z * 0.45, 3) - 0.5) * 0.55;
      const v = Math.round(smooth(1, 0.35, q) * 235);
      if (v > d[j * tw + i]) d[j * tw + i] = v;
    }
    const t = this.terrainU.uTramp.value; if (t) t.needsUpdate = true;
    this.clearVegetation(cx, cz, rx, rz, pad);
  }
  /** Убирает пучки травы, цветы, папоротники и кустики (и мягкие тени под ними) с вытоптанной площадки (та же форма и тот же шум, что у stampDirt): на дворе у домов травы нет. */
  clearVegetation(cx: number, cz: number, rx: number, rz: number, pad = 1.15) {
    const R = Math.max(rx, rz) + pad + 2.5;
    const inside = (x: number, z: number) => {
      if (Math.abs(x - cx) > rx + pad + 0.3 || Math.abs(z - cz) > rz + pad + 0.3) return false;
      const q = Math.pow(Math.abs(x - cx) / (rx + pad), 3) + Math.pow(Math.abs(z - cz) / (rz + pad), 3) + (fbm(x * 0.45, z * 0.45, 3) - 0.5) * 0.55;
      return q < 1.0;
    };
    this.sweepAll(inside, cx, cz, R);
    this.plant.block(cx, cz, Math.min(rx, rz) * 0.8); // сердцевина под зданием — навсегда запретна
  }
  /** Выметает всю траву, цветы, папоротники и кусты, чьё основание попадает в область (грубая рамка cx, cz, R). */
  sweepAll(inside: (x: number, z: number) => boolean, cx: number, cz: number, R: number) {
    const sweep = (m: THREE.InstancedMesh, ccx: number, ccz: number, half: number) => {
      if (Math.abs(ccx - cx) > half + R || Math.abs(ccz - cz) > half + R) return;
      const a = m.instanceMatrix.array as Float32Array; let ch = false;
      for (let i = 0; i < m.instanceMatrix.count; i++) {
        const o = i * 16; if (a[o] === 0 && a[o + 5] === 0 && a[o + 10] === 0) continue;
        if (inside(a[o + 12], a[o + 14])) { a.fill(0, o, o + 16); ch = true; }
      }
      if (ch) m.instanceMatrix.needsUpdate = true;
    };
    for (const c of this.grassChunks) sweep(c.mesh, c.cx, c.cz, 12 * 1.5);
    this.flora?.sweep(inside, cx, cz, R);
    this.shrubs.sweep(inside);
    for (const c of this.scatter) if (c.kind === 'fern' || c.kind === 'shrub') sweep(c.mesh, c.cx, c.cz, 20 * 1.5);
  }
  /** Утоптанность земли в точке (0…255): двор у построек, тропы между домами */
  trampAt(x: number, z: number) {
    const T = 2, i = Math.floor(x * T), j = Math.floor(z * T);
    if (i < 0 || j < 0 || i >= W * T || j >= H * T) return 0;
    return this.trampData[j * W * T + i];
  }
  /** Протоптанная тропа вдоль ломаной: strength 0…1 — насколько она вытоптана (на карте утоптанности берётся максимум, так что тропа только крепнет).
   *  seed даёт тропе «неровное» дыхание: она то шире, то уже, а слабая — прерывистая. Растения под тропой убираются. */
  stampPath(pts: [number, number][], strength: number, seed: number) {
    const T = 2, tw = W * T, th = H * T, d = this.trampData, hw = 0.3 + 0.28 * strength;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const pad = hw + 0.5, i0 = Math.max(0, Math.floor((x0 - pad) * T)), i1 = Math.min(tw - 1, Math.ceil((x1 + pad) * T)), j0 = Math.max(0, Math.floor((z0 - pad) * T)), j1 = Math.min(th - 1, Math.ceil((z1 + pad) * T));
    const amp = Math.round(60 + 150 * strength);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = (i + 0.5) / T, z = (j + 0.5) / T;
      let best = 1e9, along = 0, acc = 0;
      for (let k = 0; k < pts.length - 1; k++) {
        const ax = pts[k][0], az = pts[k][1], bx = pts[k + 1][0], bz = pts[k + 1][1], vx = bx - ax, vz = bz - az, l2 = vx * vx + vz * vz || 1;
        const t = clamp(((x - ax) * vx + (z - az) * vz) / l2, 0, 1), dd = Math.hypot(x - (ax + vx * t), z - (az + vz * t));
        if (dd < best) { best = dd; along = acc + t * Math.sqrt(l2); }
        acc += Math.sqrt(l2);
      }
      if (best > hw + 0.35) continue;
      // ширина «дышит» вдоль тропы; слабая тропа — прерывистая (пятна вытоптанного)
      const wv = hw * (0.8 + 0.4 * fbm(along * 0.7 + seed, seed * 0.37, 77, 2)), patchy = strength > 0.8 ? 1 : 0.55 + 0.45 * smooth(0.25, 0.7, fbm(along * 0.9 + seed * 3.1, best * 2.0, 78, 2) + strength * 0.5);
      const v = Math.round(amp * smooth(wv + 0.3, wv * 0.35, best) * patchy);
      if (v > d[j * tw + i]) d[j * tw + i] = v;
    }
    const t = this.terrainU.uTramp.value; if (t) t.needsUpdate = true;
    if (strength >= 0.4) { // тропа уже заметна — трава на ней не растёт
      const w2 = hw + 0.05;
      const inside = (x: number, z: number) => {
        for (let k = 0; k < pts.length - 1; k++) {
          const ax = pts[k][0], az = pts[k][1], vx = pts[k + 1][0] - ax, vz = pts[k + 1][1] - az, l2 = vx * vx + vz * vz || 1;
          const tt = clamp(((x - ax) * vx + (z - az) * vz) / l2, 0, 1);
          if (Math.hypot(x - (ax + vx * tt), z - (az + vz * tt)) < w2) return true;
        }
        return false;
      };
      this.sweepAll(inside, (x0 + x1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, z1 - z0) / 2 + 3);
    }
  }
  /** Юниты пригибают траву: каждый кадр «штампуют» след в карту пригибания, трава сама распрямляется. */
  trampleUpdate(dt: number, units: { x: number; z: number; rot: number; state: string; dead: boolean; bodyH: number; group: THREE.Object3D }[], camX: number, camZ: number, renderer?: THREE.WebGLRenderer) {
    for (const u of units) {
      if (u.dead || !u.group.visible) continue;
      if (Math.abs(u.x - camX) > 90 || Math.abs(u.z - camZ) > 90) continue;
      const moving = u.state === 'walk';
      this.trample.stamp(u.x, u.z, Math.sin(u.rot), Math.cos(u.rot), clamp(0.32 + u.bodyH * 0.2, 0.5, 1.3), moving ? 1 : 0.6);
    }
    this.trample.update(dt, renderer);
    this.snowTracks.update(dt, units, SNOW_U.value, camX, camZ); // следы на снегу
  }

  /** Выравнивает террейн под зданием: высоты вершин, которые выше среднего уровня, мягко опускаются к целевой высоте,
   *  чтобы куски земли не торчали сквозь фундамент (особенно актуально для фермы на холмах). */
  flattenAt(cx: number, cz: number, rx: number, rz: number, targetH: number) {
    const pos = this.terrainGeo?.attributes?.position as THREE.BufferAttribute;
    if (!pos) return;
    const S1 = W + 1;
    const i0 = Math.max(0, Math.floor(cx - rx - 1)), i1 = Math.min(W, Math.ceil(cx + rx + 1));
    const j0 = Math.max(0, Math.floor(cz - rz - 1)), j1 = Math.min(H, Math.ceil(cz + rz + 1));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = (i - cx) / (rx + 0.5), dz = (j - cz) / (rz + 0.5);
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d > 1.3) continue;
      const blend = d < 0.9 ? 1 : 1 - (d - 0.9) / 0.4;
      const vi = j * S1 + i;
      const h = this.hv[vi];
      if (h > targetH + 0.08) {
        const nh = lerp(h, targetH + 0.03, blend * 0.85);
        this.hv[vi] = nh;
        // обновляем геометрию террейна
        const idx = j * S1 + i;
        if (idx < pos.count) pos.setY(idx, nh);
      } else if (pos.getY(vi) > targetH + 0.08) { // картинный берег на востоке поднят выше игровой высоты — здание не должно тонуть
        pos.setY(vi, lerp(pos.getY(vi), targetH + 0.03, blend * 0.85));
      }
    }
    pos.needsUpdate = true;
    this.terrainGeo.computeVertexNormals();
  }

  /** Тайлящиеся «детальные» текстуры для смешивания: утоптанная земля (комки, камешки) и камень (плиты с трещинами). Серые, значение — яркость. */
  /** Каменный грунт (Железные горы, склоны): 512², тайлится. R — яркость с запечённым боковым светом (грани плит светлее, щели тёмные),
   *  G — высота (шейдер строит по ней неровность нормалей), B — лишайник / ржавые разводы. Плиты Вороного с фасками и трещинами,
   *  слоистость (страты), крапинки и сколы. */
  private makeRockTex() {
    /* Каменный грунт гор: тайлится, 512². R — яркость (тон у каждого камня свой, швы лишь слегка темнее), G — высота (неглубокая: мягкие скосы, без «вафельных» ям),
       B — лишайник. Камни РАЗНОГО размера: взвешенная диаграмма Вороного (у ячейки свой вес) на трёх уровнях — крупные плиты, часть которых
       раскалывается на средние, а часть средних — на мелкие. Так рядом лежат и большие валуны, и мелкая крошка, а регулярной сетки нет. */
    const S = 512, rnd = rng(97);
    const hh = (i: number, j: number, Pp: number, sd: number) => { const a = ((i % Pp) + Pp) % Pp, b = ((j % Pp) + Pp) % Pp, v = Math.sin(a * 127.1 + b * 311.7 + sd * 74.7) * 43758.5453; return v - Math.floor(v); };
    const vn = (x: number, y: number, Pp: number, sd: number) => {
      const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      return lerp(lerp(hh(xi, yi, Pp, sd), hh(xi + 1, yi, Pp, sd), u), lerp(hh(xi, yi + 1, Pp, sd), hh(xi + 1, yi + 1, Pp, sd), u), v);
    };
    // уровень: P×P ячеек с «вес»-ом (размер камня 0.78…1.28) — таблицы считаются один раз, внутри цикла по пикселям хэшей нет
    const layer = (P: number, sd: number) => {
      const ox = new Float32Array(P * P), oy = new Float32Array(P * P), ow = new Float32Array(P * P), oi = new Float32Array(P * P);
      for (let b = 0; b < P; b++) for (let a = 0; a < P; a++) { const k = b * P + a; ox[k] = 0.12 + hh(a, b, P, sd) * 0.76; oy[k] = 0.12 + hh(b, a, P, sd + 1) * 0.76; ow[k] = 0.78 + hh(a, b, P, sd + 3) * 0.5; oi[k] = hh(a, b, P, sd + 2); }
      const res = { e: 0, id: 0 };
      return (px: number, py: number) => {
        const ci = Math.floor(px), cj = Math.floor(py); let f1 = 9, f2 = 9, id = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const ni = ci + di, nj = cj + dj, k = (((nj % P) + P) % P) * P + (((ni % P) + P) % P);
          const d = Math.hypot(px - (ni + ox[k]), (py - (nj + oy[k])) * 1.08) / ow[k];
          if (d < f1) { f2 = f1; f1 = d; id = oi[k]; } else if (d < f2) f2 = d;
        }
        res.e = f2 - f1; res.id = id; return res;
      };
    };
    const L1 = layer(3, 5), L2 = layer(6, 15), L3 = layer(13, 25);
    const ss = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const Ht = new Float32Array(S * S), Tn = new Float32Array(S * S), Cr = new Float32Array(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      const A = L1(u * 3, v * 3), idA = A.id, eA = A.e;
      let gap = ss(0, 0.2, eA), crack = 1 - ss(0, 0.045, eA), tone = idA;
      if (idA > 0.34) { // ≈ две трети плит раскалываются на средние камни
        const B = L2(u * 6, v * 6); gap = Math.min(gap, ss(0, 0.24, B.e)); crack = Math.max(crack, 1 - ss(0, 0.05, B.e)); tone = tone * 0.4 + B.id * 0.6;
        if (B.id > 0.56) { // часть средних — на мелкие
          const C = L3(u * 13, v * 13); gap = Math.min(gap, ss(0, 0.3, C.e)); crack = Math.max(crack, 1 - ss(0, 0.06, C.e)); tone = tone * 0.5 + C.id * 0.5;
        }
      }
      const rough = vn(u * 20, v * 20, 20, 11) * 0.55 + vn(u * 56, v * 56, 56, 12) * 0.3 + vn(u * 130, v * 130, 130, 13) * 0.15;
      const swell = vn(u * 9, v * 9, 9, 3); // лёгкая «подушка» поверхности камня
      Ht[y * S + x] = Math.pow(gap, 0.85) * 0.42 + (rough - 0.5) * 0.12 + (swell - 0.5) * 0.14 + tone * 0.1;
      Tn[y * S + x] = 0.3 + tone * 0.44 + (vn(u * 7, v * 7, 7, 8) - 0.5) * 0.14;
      Cr[y * S + x] = crack;
      Tn[y * S + x] *= 0.78 + 0.22 * gap; // у швов камень чуть темнее
    }
    const cv = document.createElement('canvas'); cv.width = cv.height = S; const c = cv.getContext('2d')!, img = c.createImageData(S, S);
    const at = (x: number, y: number) => Ht[((y + S) % S) * S + ((x + S) % S)];
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const k = y * S + x, shade = (at(x - 1, y - 1) - at(x + 1, y + 1)) * 1.1, o = k * 4;
      let val = Tn[k] * (0.9 + 0.2 * Ht[k]) + shade * 0.16 + (rnd() - 0.5) * 0.06;
      val *= 1 - Cr[k] * 0.22;
      const lich = Math.max(0, vn(x / S * 7, y / S * 7, 7, 21) - 0.6) * 2.2 * (0.3 + Ht[k]) + Math.max(0, vn(x / S * 16, y / S * 16, 16, 22) - 0.62) * 1.3;
      img.data[o] = Math.round(Math.max(0, Math.min(1, val)) * 255); img.data[o + 1] = Math.round(Math.max(0, Math.min(1, Ht[k])) * 255);
      img.data[o + 2] = Math.round(Math.max(0, Math.min(1, lich)) * 255); img.data[o + 3] = 255;
    }
    c.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.colorSpace = THREE.NoColorSpace;
    return t;
  }
  private makeDetailTex(kind: 'dirt' | 'rock') {
    if (kind === 'rock') return this.makeRockTex();
    const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S; const c = cv.getContext('2d')!;
    const img = c.createImageData(S, S), rnd = rng(kind === 'dirt' ? 71 : 83);
    const hh = (i: number, j: number, P: number, sd: number) => { const a = ((i % P) + P) % P, b = ((j % P) + P) % P, v = Math.sin(a * 127.1 + b * 311.7 + sd * 74.7) * 43758.5453; return v - Math.floor(v); };
    const vn = (x: number, y: number, P: number, sd: number) => {
      const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      return lerp(lerp(hh(xi, yi, P, sd), hh(xi + 1, yi, P, sd), u), lerp(hh(xi, yi + 1, P, sd), hh(xi + 1, yi + 1, P, sd), u), v);
    };
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S; let val: number;
      if (kind === 'dirt') {
        val = 0.5 + (vn(u * 4, v * 4, 4, 1) - 0.5) * 0.34 + (vn(u * 12, v * 12, 12, 2) - 0.5) * 0.28 + (vn(u * 32, v * 32, 32, 3) - 0.5) * 0.2 + (rnd() - 0.5) * 0.1;
      } else {
        // ячейки Вороного (плиты): тёмные швы по границам, у каждой плиты свой тон
        const P = 7, px = u * P, py = v * P, ci = Math.floor(px), cj = Math.floor(py); let f1 = 9, f2 = 9, id = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const ni = ci + di, nj = cj + dj, fx = ni + hh(ni, nj, P, 5), fy = nj + hh(nj, ni, P, 6), d = Math.hypot(px - fx, py - fy);
          if (d < f1) { f2 = f1; f1 = d; id = hh(ni, nj, P, 7); } else if (d < f2) f2 = d;
        }
        const edge = Math.min(1, (f2 - f1) / 0.16);
        val = (0.42 + id * 0.4) * (0.55 + 0.45 * edge) + (vn(u * 24, v * 24, 24, 9) - 0.5) * 0.22 + (vn(u * 9, v * 9, 9, 8) - 0.5) * 0.14;
      }
      val = Math.max(0, Math.min(1, val)); const o = (y * S + x) * 4, b = Math.round(val * 255);
      img.data[o] = b; img.data[o + 1] = b; img.data[o + 2] = b; img.data[o + 3] = 255;
    }
    c.putImageData(img, 0, 0);
    if (kind === 'dirt') { // камешки и комки: светлые бугорки с тёмной тенью, с переносом через края
      for (let i = 0; i < 150; i++) {
        const x = rnd() * S, y = rnd() * S, r = 1.2 + rnd() * 3.4, ang = rnd() * 3;
        for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
          if (x + ox < -8 || x + ox > S + 8 || y + oy < -8 || y + oy > S + 8) continue;
          c.fillStyle = 'rgba(0,0,0,0.3)'; c.beginPath(); c.ellipse(x + ox + 0.9, y + oy + 1.1, r, r * 0.8, ang, 0, 7); c.fill();
          const l = 150 + rnd() * 90; c.fillStyle = `rgba(${l},${l},${l},0.85)`; c.beginPath(); c.ellipse(x + ox, y + oy, r, r * 0.8, ang, 0, 7); c.fill();
        }
      }
    }
    const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
    return t;
  }

  /* ---------- объёмная детализация поляны: папоротники, кусты, галька (всё через InstancedMesh, чанками 24×24 ед. с отсечением) ---------- */
  scatter: { mesh: THREE.InstancedMesh; cx: number; cz: number; maxD: number; kind: 'fern' | 'shrub' | 'pebble' | 'flat' | 'clod'; base: Float32Array; vr: Uint8Array; n: number }[] = [];
  genScatter() {
    const r = rng(907);
    // — папоротник / широкий лист: 6 изогнутых листьев по 3 сегмента, тёмный корень → светлый кончик
    const fernGeo = (() => {
      // Крупный пучок дикой травы: 15 длинных травинок, сужающихся к острию, дугой от центра наружу; центральные — прямые и высокие, внешние — полёглые.
      // Каждая — 3 звена (5 треугольников), тёмное основание → сочная середина → светлый чуть желтоватый кончик.
      const pos: number[] = [], col: number[] = [], idx: number[] = [], NB = 15;
      for (let l = 0; l < NB; l++) {
        const a = r() * Math.PI * 2, outer = Math.pow(r(), 0.75), rad = outer * 0.07;
        const h = (0.5 - outer * 0.2) * (0.65 + r() * 0.6), lean = 0.04 + outer * 0.34 + r() * 0.08, w0 = 0.022 + r() * 0.016;
        const ldx = Math.cos(a), ldz = Math.sin(a), pa = a + Math.PI / 2 + (r() - 0.5) * 0.9, wdx = Math.cos(pa), wdz = Math.sin(pa), side = (r() - 0.5) * 0.12;
        const base = pos.length / 3, shade = 0.85 + r() * 0.3;
        for (let i = 0; i <= 3; i++) {
          const t = i / 3, d = rad + lean * Math.pow(t, 1.7), y = h * t * (1 - 0.22 * t) + 0.01, w = w0 * Math.pow(1 - t, 0.75) * (i === 3 ? 0 : 1);
          const cx = ldx * d + wdx * side * t * t, cz = ldz * d + wdz * side * t * t, v = (0.26 + t * 0.78) * shade, yel = t * t * 0.18;
          if (i < 3) { pos.push(cx - wdx * w, y, cz - wdz * w, cx + wdx * w, y, cz + wdz * w); col.push(v * (0.9 + yel), v * 1.08, v * (0.72 - yel), v * (0.9 + yel), v * 1.08, v * (0.72 - yel)); }
          else { pos.push(cx, y - 0.02, cz); col.push(v * 1.1, v * 1.1, v * 0.6); }
        }
        idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4, base + 3, base + 5, base + 4, base + 4, base + 5, base + 6);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx); g.computeVertexNormals();
      const nn = g.attributes.normal as THREE.BufferAttribute; for (let i = 0; i < nn.count; i++) nn.setXYZ(i, nn.getX(i) * 0.25, 1, nn.getZ(i) * 0.25); // нормали вверх — мягкое освещение, как у земли
      return g;
    })();
    // — кустик: 3 слитых «облачка» с градиентом тень → свет
    const shrubCol: ColorFn = (p, n) => { const L = Math.min(1, Math.max(0, 0.3 + p.y * 0.9 + n.y * 0.25)); return ramp(pal3('#24331c', '#475f2d', '#788a42'), L, new THREE.Color()); };
    const shrubGeo = mergeAll([
      blob({ detail: 1, amp: 0.2, seed: 3, scale: [0.46, 0.36, 0.42], pos: [0, 0.3, 0], color: shrubCol, crown: [0, 0.2, 0], normK: 0.6 }),
      blob({ detail: 0, amp: 0.2, seed: 5, scale: [0.34, 0.28, 0.32], pos: [0.36, 0.22, 0.12], color: shrubCol, crown: [0.1, 0.2, 0], normK: 0.6 }),
      blob({ detail: 0, amp: 0.2, seed: 8, scale: [0.3, 0.26, 0.3], pos: [-0.3, 0.2, -0.16], color: shrubCol, crown: [-0.1, 0.2, 0], normK: 0.6 }),
    ]);
    // — галька: горка из трёх мелких камней
    const stoneCol: ColorFn = (p) => { const v = 0.56 + Math.min(0.3, p.y * 0.6); return new THREE.Color(v * 1.02, v * 0.97, v * 0.9); }; // тёплый серый камень, а не белый
    const pebbleGeo = mergeAll([
      blob({ detail: 0, amp: 0.25, seed: 2, scale: [0.2, 0.13, 0.17], pos: [0, 0.07, 0], color: stoneCol, cuts: 3, cutD: 0.7 }),
      blob({ detail: 0, amp: 0.25, seed: 6, scale: [0.12, 0.09, 0.11], pos: [0.24, 0.05, 0.1], color: stoneCol, cuts: 3, cutD: 0.7 }),
    ]);
    const fernMat = snowSink(softPlant(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }), false, 0.1)); fernMat.userData.noLook = true;
    const shrubMat = softPlant(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }), true, 0.012);
    type It = { x: number; y: number; z: number; s: number; rot: number; c: [number, number, number]; v: number };
    const make = (kind: 'fern' | 'shrub' | 'pebble' | 'flat' | 'clod', geo: THREE.BufferGeometry, mat: THREE.Material, items: It[], maxD: number, shadow: boolean) => {
      const CK = 40, cols = Math.ceil(W / CK), rows = Math.ceil(H / CK), lists: It[][] = Array.from({ length: cols * rows }, () => []);
      for (const it of items) lists[Math.min(rows - 1, Math.floor(it.z / CK)) * cols + Math.min(cols - 1, Math.floor(it.x / CK))].push(it);
      const d = new THREE.Object3D();
      lists.forEach((l, ci) => {
        if (!l.length) return;
        const m = new THREE.InstancedMesh(geo, mat, l.length), base = new Float32Array(l.length * 3), vr = new Uint8Array(l.length);
        m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(l.length * 3), 3);
        l.forEach((it, i) => {
          d.position.set(it.x, it.y, it.z); d.rotation.set((r() - 0.5) * 0.12, it.rot, (r() - 0.5) * 0.12); d.scale.set(it.s * (0.85 + r() * 0.3), it.s, it.s * (0.85 + r() * 0.3)); d.updateMatrix();
          m.setMatrixAt(i, d.matrix); base.set(it.c, i * 3); vr[i] = it.v; m.instanceColor!.setXYZ(i, it.c[0], it.c[1], it.c[2]);
        });
        m.castShadow = shadow; m.receiveShadow = true; m.instanceMatrix.needsUpdate = true;
        const ccx = ((ci % cols) + 0.5) * CK, ccz = (Math.floor(ci / cols) + 0.5) * CK;
        m.boundingSphere = new THREE.Sphere(new THREE.Vector3(ccx, 2, ccz), CK * 0.75 + 3);
        this.props.add(m); this.scatter.push({ mesh: m, cx: ccx, cz: ccz, maxD, kind, base, vr, n: l.length });
      });
    };
    const ferns: It[] = [], shrubs: It[] = [], pebbles: It[] = [];
    for (let tries = 0; tries < 120000 && (ferns.length < 1900 || pebbles.length < 400); tries++) {
      const x = 1 + r() * (W - 2), z = 1 + r() * (H - 2), h = this.heightAt(x, z);
      if (h < 0.42) continue;
      const zn = this.zoneAt(x, z), g = this.groveAt(x, z), dS = dist(x, z, 40, 62), L = this.landMetric(x, z), q = r();
      const v = Math.floor(r() * 3);
      // папоротники — в подлеске и на опушках
      if (q < 0.5 && ferns.length < 1900 && dS > 9 && (r() < 0.13 + g * g * 0.87) && !(rocks() ? stony(zn) : (zn === 3 || zn === 4)) && r() < 0.12 + 0.88 * smooth(0.42, 0.6, fbm(x * 0.28 + 2, z * 0.28 + 6, 509, 2)) && r() < this.plant.fit(x, z)) { // папоротники — семейками
        // цвет пучка — от тона земли в точке (раньше константа лаймового [0.42, 0.62, 0.24] была ≈ в 2,3 раза ярче земли и «кричала» на лугу):
        // к кончикам чуть светлее и теплее земли, основание темнее; в лесу и на разных землях пучок сам подстраивается
        const k = 0.88 + r() * 0.24, gc = this.groundColor(x, z); ferns.push({ x, y: h - 0.02, z, s: 0.55 + r() * 0.55, rot: r() * 6.28, c: [gc[0] * 1.2 * k, gc[1] * 1.15 * k, gc[2] * 1.3 * k], v });
      } else if (false as boolean && q < 0.75 && dS > 11 && g > 0.08 && g < 0.75 && zn !== 3) { // круглые кустики-«комочки» на земле убраны
        const t = r(), c: [number, number, number] = t < 0.7 ? [0.85, 1.0, 0.7] : t < 0.9 ? [1.05, 0.9, 0.55] : [0.8, 0.7, 0.75]; // зелёные / охристые / сизые
        const k = (0.75 + r() * 0.5) * 0.66; shrubs.push({ x, y: h - 0.04, z, s: 0.7 + r() * 0.9, rot: r() * 6.28, c: [c[0] * k, c[1] * k, c[2] * k], v });
      } else if (pebbles.length < 400 && ((L < 4.5 && r() < 0.55) || (stony(zn) && r() < 0.5)) && dS > 5 && this.plant.free(x, z)) { // галька — только по берегам и в горах (раньше сыпалась и по лугам вокруг стоянки)
        const k = 0.3 + r() * 0.24; pebbles.push({ x, y: h - 0.01, z, s: 0.55 + r() * 1.1, rot: r() * 6.28, c: [k, k * 0.96, k * 0.9], v });
      }
    }
    // горы: россыпи щебня — гуще на осыпях (то же поле, что в шейдере земли)
    for (let tries = 0; tries < 40000 && pebbles.length < 1050; tries++) {
      const x = 1 + r() * (W - 2), z = 1 + r() * (H - 2), h = this.heightAt(x, z);
      const mw1 = h < 0.5 ? 0 : this.mountW(x, z);
      if (mw1 < 0.1 || r() > smooth(0.1, 0.55, mw1)) continue; // на кромке перехода щебня меньше, вглубь гор — больше
      if (r() > 0.2 + 0.8 * smooth(0.4, 0.62, fbm(x * 0.1 + 7, z * 0.1 + 2, 223, 3))) continue;
      const k = 0.24 + r() * 0.2; pebbles.push({ x, y: h - 0.01, z, s: 0.6 + r() * 1.5, rot: r() * 6.28, c: [k, k * 0.95, k * 0.88], v: 0 });
    }
    make('fern', fernGeo, fernMat, ferns, 44, false);
    make('shrub', shrubGeo, shrubMat, shrubs, 56, false);
    make('pebble', pebbleGeo, rockMat, pebbles, 48, false);
    /* — плоские камушки и комки грунта: у берега (по песку и гальке), на проплешинах и редко на вытоптанном — мелкие детали, которые ловят свет */
    const piece = (geo: THREE.BufferGeometry, sx: number, sy: number, sz: number, px: number, py: number, pz: number, ry: number, col: [number, number, number]) => {
      geo.deleteAttribute('uv'); geo.scale(sx, sy, sz); geo.rotateY(ry); geo.translate(px, py, pz); geo.computeVertexNormals();
      const n = geo.attributes.position.count, ca = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { const t = 0.8 + Math.min(0.35, geo.attributes.position.getY(i) / Math.max(0.01, sy) * 0.2); ca[i * 3] = col[0] * t; ca[i * 3 + 1] = col[1] * t; ca[i * 3 + 2] = col[2] * t; }
      geo.setAttribute('color', new THREE.BufferAttribute(ca, 3)); return geo;
    };
    const flatGeo = mergeGeometries([
      piece(new THREE.IcosahedronGeometry(1, 0), 0.2, 0.034, 0.15, 0, 0.02, 0, 0.3, [0.8, 0.76, 0.69]),
      piece(new THREE.IcosahedronGeometry(1, 0), 0.13, 0.03, 0.1, 0.27, 0.015, 0.1, 1.1, [0.66, 0.63, 0.58]),
      piece(new THREE.IcosahedronGeometry(1, 0), 0.1, 0.025, 0.075, -0.2, 0.012, 0.17, 2.0, [0.84, 0.79, 0.7]),
    ], false)!;
    const clodGeo = mergeGeometries([
      piece(new THREE.IcosahedronGeometry(1, 1), 0.2, 0.09, 0.17, 0, 0.03, 0, 0.5, [0.22, 0.145, 0.08]),
      piece(new THREE.IcosahedronGeometry(1, 0), 0.11, 0.06, 0.1, 0.22, 0.02, 0.08, 1.7, [0.26, 0.17, 0.095]),
    ], false)!;
    const clodMat = applySnow(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }), { lo: 0.3, hi: 0.6, all: 0.2 });
    const flats: It[] = [], clods: It[] = [], gv = this._gv;
    for (let tries = 0; tries < 110000 && (flats.length < 900 || clods.length < 110); tries++) {
      const x = 1 + r() * (W - 2), z = 1 + r() * (H - 2), h = this.heightAt(x, z);
      if (h < 0.08) continue;
      this.groundVar(x, z, gv);
      if (!this.plant.free(x, z)) continue;
      const pf = gv.shore * (0.2 + 0.55 * gv.gravel) + gv.bald * 0.5, pc = gv.bald * 0.3; // комки грунта — только на голых проплешинах (на лугу они читались как грибы)
      if (flats.length < 900 && r() < pf * 0.9) { const k = 0.4 + r() * 0.22; flats.push({ x, y: h - 0.005, z, s: 0.65 + r() * 0.9, rot: r() * 6.28, c: [k, k * 0.97, k * 0.92], v: 0 }); }
      else if (clods.length < 110 && r() < pc * 0.6) { const k = 0.8 + r() * 0.4; clods.push({ x, y: h - 0.01, z, s: 0.6 + r() * 0.9, rot: r() * 6.28, c: [k, k, k], v: 0 }); }
    }
    // горы: плоские камни и комки грунта между скальными выходами
    for (let tries = 0, nf = 0, nc = 0; tries < 40000 && (nf < 600 || nc < 90); tries++) {
      const x = 1 + r() * (W - 2), z = 1 + r() * (H - 2), h = this.heightAt(x, z);
      const mw2 = h < 0.5 ? 0 : this.mountW(x, z);
      if (mw2 < 0.1 || r() > smooth(0.1, 0.55, mw2)) continue;
      const sn = smooth(0.4, 0.62, fbm(x * 0.1 + 7, z * 0.1 + 2, 223, 3));
      if (nf < 600 && r() < 0.16 + 0.5 * sn) { const k = 0.27 + r() * 0.15; flats.push({ x, y: h - 0.005, z, s: 0.7 + r() * 1.0, rot: r() * 6.28, c: [k, k * 0.97, k * 0.92], v: 0 }); nf++; }
      else if (nc < 90 && r() < 0.14) { const k = 0.7 + r() * 0.4; clods.push({ x, y: h - 0.01, z, s: 0.7 + r() * 1.0, rot: r() * 6.28, c: [k * 0.85, k * 1.3, k * 2.3], v: 0 }); nc++; } // в горах комки грунта серые (цвет модели бурый — гасим множителем)
    }
    make('flat', flatGeo, rockMat, flats, 70, false);
    make('clod', clodGeo, clodMat, clods, 70, false);
  }
  /** сезонный цвет кустов и папоротников (те же множители, что у крон деревьев, но мягче) */
  updateScatter(a: number, f: number) {
    const b = (a + 1) % 4, c = new THREE.Color();
    for (const sc of this.scatter) {
      if (sc.kind === 'pebble' || sc.kind === 'flat' || sc.kind === 'clod') continue;
      const set = TREE_TINT[sc.kind === 'fern' ? 'conifer' : 'broad'], ic = sc.mesh.instanceColor!;
      for (let i = 0; i < sc.n; i++) {
        const A = set[a][sc.vr[i]], B = set[b][sc.vr[i]], k = sc.kind === 'fern' ? 0.55 : 0.7;
        const mr = Math.min(2.5, 1 + (lerp(A[0], B[0], f) - 1) * k * 0.45), mg = Math.min(1.9, 1 + (lerp(A[1], B[1], f) - 1) * k * 0.45), mb = 1 + (lerp(A[2], B[2], f) - 1) * k;
        c.setRGB(sc.base[i * 3] * mr, sc.base[i * 3 + 1] * mg, sc.base[i * 3 + 2] * mb); ic.setXYZ(i, c.r, c.g, c.b);
      }
      ic.needsUpdate = true;
    }
  }

  update(t: number) {
    this.waterU.uWTime.value = performance.now() / 1000;
    this.updateUnderwater(t);
    this.wisps.forEach((w, i) => { w.position.y = 1.2 + Math.sin(t * 1.5 + i) * 0.4; w.position.x += Math.sin(t * 0.5 + i) * 0.003; });
    this.ripples.forEach((r, i) => { const speed = 0.25 + (i % 5) * 0.08; const k = (t * speed + i * 0.47) % 1; const maxScale = 1.3 + (i % 3) * 0.75; r.scale.setScalar(1 + k * maxScale); (r.material as THREE.MeshBasicMaterial).opacity = (0.15 + (i % 4) * 0.03) * (1 - k) * (1 - k); });
    for (const a of this.anim) a(t);
    this.flora.tick();
  }
}
void M;
