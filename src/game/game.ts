import { nextGameFrame } from './matfreeze';
import { markS2Won, SETTLEMENTS } from './mapState';
import { readMeta } from './saveStore';
import * as THREE from 'three';
import {
  BASE_BUILDINGS, BDEFS, STORY_LOCKED_ZONES, DAY_LEN, MAPCFG, banditZoneId, leshyZoneId, seasonMulOf, type SeasonKind, PROFS, RES_LIST, SEASON_LEN, START_HOUR, START_RES, TECHS, UDEFS, ZONES,
  type Cost, type ProfId, type Res, type ZoneDef,
} from './defs';
import { W, H, CS, GW, GH, World, installFogPatch, fogU } from './world';
import { Building, Unit, setBar, type Team, type WallSeg } from './entities';
import { WallGrid, slotKey } from './walls';
import { onModelLoaded } from './assets';
import { clamp, dist, lerp, MinHeap, rng, smooth } from './util';
import { M, add, cm, boxG, cylG } from './models';
import { makeBuildingModel, buildingFile, buildingModelReady, makeVelesIdol, IDOL_FILE } from './buildings';
import { updateUnit, orderMove } from './ai';
import { Input } from './input';
import { initStory, updateStory, checkWarehouse, type GameEvent } from './story';
import { Tutorial } from './tutorial';
import { Cutscene } from './cutscene';
import { settings, onSettings, pixelRatioFor, msaaFor } from './settings';
import { terrainTone, toneColor } from './palette';
import { FX, SNOW_U, TREE_U } from './fx';
import { Post } from './post';
import { VillagePaths } from './villagepaths';
import { Shockwaves } from './shockwave';
import { onPost } from './ai';
import { lookU } from './look';
import { UNIT_LOD1, UNIT_LOD2, SHADOW_LAYER } from './lod';
import { BuildingLods, ShadowBox } from './bldLod';
import { Occlusion, type OccBox } from './occlusion';
import { setSpriteLight } from './rig';
import { BUILDING_ICONS } from './icons';
import { CAM_MIN_DIST, CAM_MAX_DIST } from './scale';
import { Rain } from './rain';
import { puffTexture, type PuffKind } from './smoke';
import { Burn } from './burn';
import { spawnCamp, spawnCampGuards, updateCamp, campStanding, onCampBuildingDestroyed } from './camp';
import { Sky } from './air';
import { snowCover } from './snow';
import { sfx } from './sfx';
import { applyDamage, hittable, type CombatHost } from '../combat/combat';
import { makeBeacon, updateBeacon } from './beacon';
import { setupSandboxGrove, spawnSandboxGrad } from './sandbox';
import { perf, S, opt } from './perf';
import { SpatialHash } from './spatial';
import { reportGameError } from './errors';
import { siteTick, updateHarbor } from './harbor';
import { _t } from '../i18n';

/** Фиксированный шаг симуляции: 30 Гц (в игровых секундах). Отрисовка идёт с частотой монитора, положения юнитов интерполируются между шагами. */
const SIM_DT = 1 / 30, MAX_TICKS = 8;

export interface ZoneState { def: ZoneDef; owner: 0 | 1; explored: number; hostile: number; ownBlend: number; capUnit: Unit | null; capT: number; banner: THREE.Group | null; buildCount: number; seen: boolean }
export interface Notice { id: number; text: string; kind: 'info' | 'good' | 'bad' | 'warn'; t: number; /** точка на карте: клик по уведомлению переносит туда камеру */ at?: { x: number; z: number } }

/** Дозорная башня: на сколько единиц бьёт по своей земле, и насколько далеко за границу района (чтобы стрелять через частокол по тем, кто его ломает) */
export const TOWER_RANGE = 17, TOWER_OUT = 7;
/** Высота идола Велеса на земле (раньше 4.6 — теперь вдвое меньше) */
const IDOL_H = 2.3;
export interface Projectile { m: THREE.Mesh; from: THREE.Vector3; to: THREE.Vector3; t: number; dur: number; target: Unit | Building; dmg: number; attacker: Unit | Building | null; land?: (hit: boolean) => void }
interface Puff { m: THREE.Sprite; kind: PuffKind; vx: number; vy: number; vz: number; life: number; max: number; grow: number; a: number; s0: number; rv: number; ph: number }

/* Общие «скретч»-объекты: в горячих циклах (каждый кадр / каждый юнит) вместо new Vector3/Quaternion/Matrix4. */
const _dayDir = new THREE.Vector3(), _moonDir = new THREE.Vector3(-0.45, 0.85, 0.35).normalize(), _dir = new THREE.Vector3(), _tg = new THREE.Vector3();
const _right = new THREE.Vector3(), _up = new THREE.Vector3(), _col = new THREE.Color(), _moonCol = new THREE.Color(0x8fb0ff);
const _rt = new THREE.Vector3(), _tv = new THREE.Vector3();
const _pv = new THREE.Matrix4(), _sph = new THREE.Sphere(), _q = new THREE.Quaternion(), _yAxis = new THREE.Vector3(0, 1, 0);
const _pos = new THREE.Vector3(), _prev = new THREE.Vector3(), _look = new THREE.Vector3();
const _hz = new THREE.Color();
const LIGHT_TINT = [[1.0, 1.0, 0.98], [1.02, 1.0, 0.95], [1.04, 0.97, 0.9], [0.94, 0.99, 1.07]];
const PUFF_COL = { smoke: 0x9a9a9a, dust: 0xb8a888, spark: 0xd04030, heal: 0x7aff9a, gold: 0xffd24a, water: 0x7fc8ff };

export class Game {
  container: HTMLElement;
  renderer!: THREE.WebGLRenderer;
  post!: Post; usePost = true; shock!: Shockwaves;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(42, 1, 0.25, 420);
  /** редкий дождь с лужами; осенью идёт чаще всего (rain.ts) */
  rain!: Rain;
  sun!: THREE.DirectionalLight; hemi!: THREE.HemisphereLight; fill!: THREE.DirectionalLight;
  world!: World;
  input!: Input;
  clock = new THREE.Clock();
  /** метка времени предыдущего кадра (мс) — из requestAnimationFrame, см. loop */
  private lastFrameT = 0;
  raf = 0;
  disposed = false;

  time = 0; speed = 1; paused = true; over: null | 'win' | 'lose' = null; started = false;
  res: Record<Res, number> = { ...START_RES };
  cap: Record<Res, number> = { food: 200, wood: 200, stone: 200, iron: 200, silver: 999, honey: 100, fur: 100, spirit: 60, tools: 100 };
  flow: Record<Res, number> = { food: 0, wood: 0, stone: 0, iron: 0, silver: 0, honey: 0, fur: 0, spirit: 0, tools: 0 };
  rate: Record<Res, number> = { food: 0, wood: 0, stone: 0, iron: 0, silver: 0, honey: 0, fur: 0, spirit: 0, tools: 0 };
  hist: Record<Res, number>[] = [];
  housing = 6; pop = 0; free = 0; working = 0; military = 0; foodUse = 0;
  growT = 0; starveT = 0; coldT = 0;
  /** вся деревня сгинула: не осталось ни одного жителя и воина (окно «Вся деревня сгинула», ui/ExtinctScreen.tsx). Не сохраняется — считается заново по живым юнитам */
  extinct = false;
  units: Unit[] = []; buildings: Building[] = [];
  villagePaths = new VillagePaths();
  /** LOD / инстансинг зданий, программное отсечение закрытого, зона карты теней (тени по дистанции) */
  bldLod!: BuildingLods; occl = new Occlusion(); shBox = new ShadowBox(); private occBoxes: OccBox[] = []; private occKey = -1;
  /** пространственная сетка юнитов (перестраивается в начале каждого шага симуляции) */
  sh = new SpatialHash(W, H);
  /** накопитель фиксированного шага (игровые секунды) и доля интерполяции 0…1 для отрисовки */
  simAcc = 0; alpha = 1; private wasFixed = false;
  occ = new Int32Array(GW * GH);
  /** вражеские здания (лагерь разбойников) лежат отдельно от g.buildings: на них не распространяются экономика, обзор, ремонт и сохранение построек */
  enemyBuildings: Building[] = []; campOrigin = { x: 0, z: 0 }; campDead: string[] = [];
  campPieces() {
    return [...this.enemyBuildings.map(b => ({ piece: b.piece, id: b.id, hp: b.hp, torches: b.torches, burning: b.burning, dead: false })), ...this.campDead.map(p => ({ piece: p, id: 0, hp: 0, torches: 0, burning: false, dead: true }))];
  }
  /** горение зданий: факелы, пламя, тушение (burn.ts) */
  burn = new Burn(this);
  zones: ZoneState[] = [];
  techs = new Set<string>();
  projectiles: Projectile[] = [];
  notices: Notice[] = []; nid = 1;
  events: GameEvent[] = [];
  flags: Record<string, any> = { leshy: 'unmet' };
  stats = { kills: {} as Record<string, number>, built: {} as Record<string, number>, trained: 0, lost: 0, starved: 0, remote: 0, captured: 0, peakPop: 0, produced: {} as Record<Res, number>, eventsDone: 0, builtRemote: 0 };
  objectives: { stage: number; title: string; items: { id: string; text: string; done: boolean; vis?: boolean; gated?: boolean }[] }[] = [];
  stageIdx = 0;
  icons: Record<string, string> = {};
  version = 0; evVersion = 0;
  /** неподвижные трупы-«обстановка» (флаг corpse): остаются в сцене, но не участвуют в симуляции и покадровой отрисовке юнитов */
  corpses: Unit[] = [];
  listeners = new Set<() => void>();
  townhall!: Building;
  /** обучающий уровень (null — обычная партия) */
  tut: Tutorial | null = null;
  /** игровая кат-сцена сюжета (cutscene.ts): налёт разбойников на пасеку; null — сцены нет */
  cut: Cutscene | null = null;
  /** дополнительные «глаза» на время кат-сцен: круги, которые считаются видимыми (см. updateFog) */
  fogExtra: { x: number; z: number; r: number }[] = [];
  /** ввод игрока закрыт: идёт сценка обучения или кат-сцена */
  get inputLocked() { return !!(this.tut?.locked || this.cut?.locked); }
  /** какое поселение сейчас играется: 's1' — Первый Град, 's2' — Град с Рощей (null — старая партия без карты мира) */
  sid: 's1' | 's2' | null = null;
  /** границы районов, поделённые на звенья для частокола / ворот, и занятые звенья */
  walls!: WallGrid; wallSlots = new Map<string, Building>(); offModels?: () => void;
  econT = 0; fogT = 0; uiT = 0; seasonKey = -1; respawnT = 0; regenT = 0;
  /** МИР-ПОДСЧЁТ: длинное окно (~5 мин) поресурсного прихода/расхода по источникам — по нему карта земель считает доход за год (ecoSnapshot.ts) */
  /** история потоков по секундам для снимка экономики (ecoSnapshot.ts): f — что реально легло на склад, l — что добыли, но не поместилось (склад полон) */
  ecoHist: { s: number; f: Record<Res, Record<string, number>>; l: Record<Res, Record<string, number>> }[] = [];
  /** потеря прихода из-за заполненного склада за текущую секунду (в доход поселения она всё равно входит: деревня добыла это на самом деле) */
  lostFlow = {} as Record<Res, Record<string, number>>;
  /** снимок экономики с прошлого сеанса в этом поселении: пока игрок наблюдает деревню мало, цифры опираются и на него (ecoSnapshot.ecoOf) */
  ecoPrior: import('./worldTypes').Eco | null = null;
  /** окно «Вернуться на карту?» с прогнозом на год (HUD.tsx) */
  mapPrompt = false;
  srcFlow = {} as Record<Res, Record<string, number>>; srcHist: Record<Res, Record<string, number>>[] = [];
  princeRel = 40; princeCd = 0; truceUntil = 0; woodBoostUntil = 0; woodBoostMul = 1; fertileUntil = 0; fertileMul = 1;
  wardUntil = 0; blessUntil = 0; curseWood = 1; pactWood = 1; recipeBonus = 1; badHarvestUntil = 0;
  // старт: камера ниже прежней — ближе на два «щелчка» колеса (52 → ≈42, один щелчок ×1.116) и с чуть более пологим наклоном (0.95 → 0.84 рад)
  /** амплитуда дрожи камеры (0 — нет); задаётся заставками обучения */
  shake = 0;
  /** gy — сглаженная опорная высота земли под камерой (NaN — взять заново, без плавного подъезда; см. camGround / updateCamera) */
  cam = { x: 40, z: 62, tx: 40, tz: 62, yaw: 0.55, ty: 0.55, pitch: 0.84, tp: 0.84, dist: 33, td: 33, gy: NaN };
  puffs: Puff[] = []; waves: { m: THREE.Mesh; t: number; max: number; z: number }[] = [];
  /** снег, лепестки, листопад, светлячки и летающие листья (см. air.ts) */
  sky!: Sky;
  lightLevel = 1;
  minimapBase!: HTMLCanvasElement;
  lastCounts = 0;
  floatLayer!: HTMLElement;
  hourNow = 0;

  constructor(container: HTMLElement) {
    this.container = container;
    if (MAPCFG.tutorial && !MAPCFG.free) this.tut = new Tutorial(this);
    installFogPatch();
    // MSAA у холста не нужен, когда картинка идёт через постобработку (сцена рисуется в свой MSAA-буфер, см. post.ts); он нужен только на «Низком»
    this.renderer = new THREE.WebGLRenderer({ antialias: settings.quality === 'low', powerPreference: 'high-performance', stencil: false });
    this.renderer.setPixelRatio(this.curPR());
    this.renderer.info.autoReset = false; // постобработка рисует в несколько проходов — счётчики сбрасываем сами раз за кадр (см. renderFrame)
    // Матрицы сцены пересчитываются РОВНО ОДИН раз за кадр (renderFrame → scene.updateMatrixWorld). Иначе каждый renderer.render()
    // (отражение воды, основной проход) заново обходил весь граф сцены и пересобирал матрицы всех объектов.
    this.scene.matrixWorldAutoUpdate = false;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // в three r187 PCF — мягкий (радиус задаёт sun.shadow.radius)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.domElement.style.display = 'block';
    container.appendChild(this.renderer.domElement);
    this.floatLayer = document.createElement('div');
    this.floatLayer.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden';
    container.appendChild(this.floatLayer);
    this.scene.background = new THREE.Color(0x070b10);
    // лёгкая атмосферная дымка: даль чуть светлеет и голубеет (цвет и плотность меняются в updateLighting)
    this.scene.fog = new THREE.FogExp2(0x9fb4c4, 0.0025);
    this.rain = new Rain(this.scene, () => this.seasonF);
    this.post = new Post(this.renderer, this.scene, this.camera, msaaFor(settings.quality) || 2);
    this.shock = new Shockwaves(this.scene);

    this.sun = new THREE.DirectionalLight(0xffffff, 2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera; sc.layers.enable(SHADOW_LAYER); /* камера теней видит и слой «только для тени» */ sc.left = -55; sc.right = 55; sc.top = 55; sc.bottom = -55; sc.near = 1; sc.far = 260;
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.06; this.sun.shadow.radius = 3.6; // мягкая кромка (PCF), тень не отрывается от основания
    this.sun.shadow.autoUpdate = false; // карту теней обновляем сами и только когда что-то изменилось
    this.hemi = new THREE.HemisphereLight(0xbfe0ff, 0x6a7a4a, 1.0);
    this.sun.shadow.intensity = 0.8; // тень пропускает немного света — не чёрная, а «глубокая» (заполняющий свет и небо добирают остальное)
    // Заполняющий свет: холодный отражённый свет неба со стороны, противоположной солнцу. Без теней и без лишних draw-call'ов —
    // придаёт объём затенённым сторонам домов, стволам и юнитам и убирает «чёрные дыры» в тенях.
    this.fill = new THREE.DirectionalLight(0xaecbff, 0.0);
    this.fill.castShadow = false;
    this.scene.add(this.sun, this.sun.target, this.hemi, this.fill, this.fill.target);

    this.icons = this.makeIcons();
    this.world = new World(this.scene);
    this.walls = new WallGrid(this.world);
    this.bldLod = new BuildingLods(this.scene);
    // модель догрузилась (в т.ч. после сбоя сети) — здания-заглушки заменяются настоящими
    this.offModels = onModelLoaded(f => this.refreshModels(f));
    fogU.fogTex.value = this.world.fog.tex;
    this.world.hiddenFn = t => this.treeHiddenCheck(t);
    this.zones = ZONES.map(def => ({ def, owner: 0, explored: 0, hostile: 0, ownBlend: 0, capUnit: null, capT: 0, banner: null, buildCount: 0, seen: false }));
    this.zones[0].owner = 1; this.zones[0].ownBlend = 1;
    this.sky = new Sky(this.scene);
    this.spawnWorld();
    this.refreshCounts(); this.recalcCaps();
    (window as any).__defs = { BDEFS, UDEFS };
    this.minimapBase = this.makeMinimapBase();
    this.input = new Input(this);
    initStory(this);
    this.world.setBorderColors(this.zones.map(z => z.ownBlend), this.zones.map(() => false));
    this.updateFog(true);
    this.resize();
    window.addEventListener('resize', this.resize);
    if (this.tut) this.tut.initCamera(); else this.centerOn(this.townhall.x, this.townhall.z, true);
    this.applySettings(); this.offSettings = onSettings(() => this.applySettings());
    sfx.attach(this);
    this.clock.start(); this.lastFrameT = performance.now();
    // Монитор производительности (F3). Карта теней: замеряем отдельно, обернув shadowMap.render (внутри renderer.render он вызывается каждый кадр, но рисует только когда sun.shadow.needsUpdate).
    perf.attach(this);
    perf.gpu.init(this.renderer); // таймер-запросы GPU нужны и адаптивному разрешению (оно смотрит на нагрузку GPU, а не на частоту rAF)
    {
      const sm = this.renderer.shadowMap as any, orig = sm.render.bind(sm);
      sm.render = (l: unknown, s: unknown, c: unknown) => {
        if (!perf.enabled) return orig(l, s, c);
        const t = perf.t(); perf.gpuPush('shadow'); orig(l, s, c); perf.gpuPop(); perf.add(S.Shadow, t);
      };
    }
    this.warmup();
    this.loop();
  }

  /** Прогрев: один кадр под экраном загрузки — компилируются шейдеры и грузятся текстуры, чтобы игра не «спотыкалась»
   *  в момент старта; затем холст очищается (карта на экране не мелькает). */
  private warmup() {
    let undo: (() => void) | null = null;
    try {
      undo = this.prewarmBuildings();
      this.visuals(0.016, 0);
      this.updateShadowSchedule(0.016);
      this.renderFrame(0.016);
      this.renderer.setRenderTarget(null); this.renderer.setClearColor(0x05080c, 1); this.renderer.clear();
      this.renderer.setClearColor(0x000000, 1);
    } catch (e) { console.warn('warmup failed', e); } finally { undo?.(); }
  }

  /** Прогрев зданий под экраном загрузки: по одному экземпляру каждой модели и каждого призрака попадает в кадр — шейдеры компилируются,
   *  текстуры уходят в видеопамять. Иначе это случилось бы при первой стройке (и дало бы «подвисание» призрака). Возвращает «убрать». */
  private prewarmBuildings(): () => void {
    const objs: THREE.Object3D[] = []; let i = 0;
    const put = (m: THREE.Object3D) => {
      m.traverse(o => { o.frustumCulled = false; });
      m.position.set(this.cam.x + (i % 6) * 5 - 12, 0, this.cam.z + Math.floor(i / 6) * 5 - 6);
      this.scene.add(m); objs.push(m); i++;
    };
    for (const id of Object.keys(BDEFS)) {
      if (id === 'townhall' || !buildingFile(id) || !buildingModelReady(id)) continue; // градница уже в сцене (и у неё есть свет — новый источник заставил бы перекомпилировать всё)
      const m = makeBuildingModel(id);
      m.traverse(o => { if (o.userData.glass) o.visible = true; }); // шейдер ночных окон тоже компилируем заранее
      put(m);
    }
    for (const m of this.input.prewarmGhosts()) put(m);
    return () => { for (const o of objs) this.scene.remove(o); };
  }
  /** Файл модели догрузился: здания, стоявшие с заглушкой, получают настоящую модель. */
  refreshModels(file: string) {
    let n = 0;
    for (const b of [...this.buildings, ...this.enemyBuildings]) if (!b.dead && buildingFile(b.type) === file && b.model.userData.standin && b.swapModel()) n++;
    // файл идола догрузился — запасные флаги на захваченных землях заменяются идолами
    if (file === IDOL_FILE) for (const z of this.zones) if (z.banner?.userData.fallback) {
      const old = z.banner, nb = this.makeBanner(old.position.x, old.position.z, false);
      nb.scale.copy(old.scale); this.scene.remove(old); z.banner = nb; n++;
    }
    if (n) { this.shForce = true; this.emit(); }
  }

  dispose() {
    this.offModels?.();
    this.bldLod?.dispose();
    sfx.detach(); perf.detach(this);
    this.disposed = true; this.offSettings?.();
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
    this.input.dispose();
    this.post.dispose();
    // освобождаем GPU-память: геометрии, материалы, текстуры сцены (общие кэши потом перезальются сами)
    const seen = new Set<unknown>();
    const freeMat = (m: THREE.Material) => {
      if (seen.has(m)) return; seen.add(m);
      for (const k in m) { const v = (m as any)[k]; if (v && v.isTexture && !seen.has(v)) { seen.add(v); v.dispose(); } }
      m.dispose();
    };
    this.scene.traverse(o => {
      const m = o as THREE.Mesh;
      if (m.geometry && !seen.has(m.geometry)) { seen.add(m.geometry); m.geometry.dispose(); }
      if (m.material) for (const mm of ([] as THREE.Material[]).concat(m.material)) freeMat(mm);
    });
    this.world?.fog.dispose();
    this.sun.shadow.map?.dispose();
    this.renderer.dispose(); this.renderer.forceContextLoss();
    this.container.innerHTML = '';
  }
  hideScene = true; offSettings?: () => void;
  frustum = new THREE.Frustum();
  /* расписание обновления карты теней (см. updateShadowSchedule) */
  shForce = true; private shSoft = false; private shAcc = 0; private shQx = NaN; private shQy = NaN; private shDir = new THREE.Vector3(); private dynNow = false;
  private puffPool: Puff[] = [];
  /* Адаптивное разрешение. ВАЖНО: смена pixelRatio / размера очищает холст (canvas.width = ...), а после adaptRes() в кадре уже ничего не рисовалось —
     отсюда чёрные «моргания» (по одному на каждый шаг 1 → 0.88 → 0.76 → 0.65 в первые секунды, пока шейдеры и текстуры ещё прогреваются).
     Теперь: (1) первые 10 секунд ничего не меняем; (2) выбросы времени кадра (компиляция шейдеров, подгрузка) в среднее не входят;
     (3) разрешение не падает ниже нативного (1 пиксель экрана) и не ниже 0.8 от настройки; (4) после любой смены размера кадр сразу перерисовывается (см. resize). */
  private dynScale = 1; private ftAvg = 16; private dynT = 0; private runT = 0;
  shown = false; onShown?: () => void;
  curPR() { const dpr = window.devicePixelRatio || 1; return Math.max(Math.min(1, dpr), pixelRatioFor(settings.quality) * this.dynScale); }
  /* Цель — стабильные 60 кадров в секунду. Решение принимается по НАГРУЗКЕ, а не по частоте requestAnimationFrame:
     • есть таймер-запросы GPU (EXT_disjoint_timer_query_webgl2, см. perf.ts) — смотрим на реальное время GPU за кадр: ниже ~95% периода кадра
       разрешение опускается шагами по 0.1 (на «Высоком» 1.25 → 1.0 от размера экрана: при 4× MSAA картинка почти не меняется, а нагрузка падает на треть);
       если и на родном разрешении GPU не успевает — последний шаг: MSAA 4× → 2×. Возврат вверх — только при запасе (~28%) и после паузы, которая растёт при каждой просадке;
     • таймера нет (Firefox, Safari) — смотрим на интервал между кадрами, но лишь когда он длиннее периода развёртки дисплея (частота экрана оценивается по самому
       короткому интервалу) и кадр не упёрся в процессор (его снижением разрешения не вылечить). Монитор на 30 или 144 Гц, vsync и фоновая вкладка разрешение не трогают. */
  private dynHold = 0; private dynFlips = 0; private msaaDrop = false;
  private cpuAvg = 8; private refreshMs = 16.7; private winMin = 1e9;
  private adaptRes(real: number, cpuMs: number) {
    const ms = Math.min(real * 1000, 100);
    this.cpuAvg += (Math.min(cpuMs, 60) - this.cpuAvg) * 0.04;
    this.ftAvg += (Math.min(ms, 45) - this.ftAvg) * 0.04;
    if (ms >= 5 && ms < this.winMin) this.winMin = ms;
    this.runT += real; if (this.runT < 8) return; // первые секунды — компиляция шейдеров и подгрузка, не нагрузка
    this.dynT += real; if (this.dynT < 2) return;
    const dtCheck = this.dynT; this.dynT = 0; this.dynHold = Math.max(0, this.dynHold - dtCheck);
    // период развёртки дисплея: самый короткий интервал за окно; вниз — сразу, вверх — очень медленно (чтобы просадка не сошла за «частоту экрана»)
    if (this.winMin < this.refreshMs) this.refreshMs = Math.max(5, this.winMin); else if (this.winMin < 40) this.refreshMs += (this.winMin - this.refreshMs) * 0.02;
    this.winMin = 1e9;
    const B = Math.max(16.7, this.refreshMs), gpu = perf.gpu, timed = gpu.supported && gpu.has;
    const cpuFree = this.cpuAvg < this.ftAvg * 0.8; // кадр упёрся не в процессор
    const down = timed ? gpu.total > B * 0.95 : this.ftAvg > B * 1.1 && cpuFree;
    const msaaCut = timed ? gpu.total > B * 1.05 : this.ftAvg > B * 1.2 && cpuFree;
    const up = timed ? gpu.total < B * 0.72 : this.ftAvg < B * 1.05;
    let s = this.dynScale;
    const floor = Math.max(0.8, Math.min(1, window.devicePixelRatio || 1) / pixelRatioFor(settings.quality));
    if (down && s > floor + 1e-6) { s = Math.max(floor, +(s - 0.1).toFixed(2)); this.dynHold = Math.min(600, 60 * Math.pow(2, this.dynFlips++)); this.ftAvg = B; }
    else if (msaaCut && s <= floor + 1e-6 && !this.msaaDrop && settings.quality === 'high') { this.msaaDrop = true; this.post.setSamples(2); this.dynHold = 120; this.ftAvg = B; this.resize(); return; }
    else if (up && s < 1 && this.dynHold <= 0) s = Math.min(1, +(s + 0.1).toFixed(2));
    if (s !== this.dynScale) { this.dynScale = s; this.renderer.setPixelRatio(this.curPR()); this.resize(); }
  }
  applySettings() {
    this.renderer.setPixelRatio(this.curPR());
    this.msaaDrop = false; this.post.setSamples(msaaFor(settings.quality) || 2);
    this.sun.castShadow = settings.shadows && settings.quality !== 'low';
    this.usePost = settings.quality !== 'low';
    this.post.setAO(settings.quality === 'high'); // SSAO — только на «Высоком» (на «Среднем» и «Низком» выключено, чтобы не потерять FPS)
    if (!this.usePost) this.post.release();
    this.world?.setGrassQuality(settings.quality);
    this.sun.shadow.radius = settings.quality === 'high' ? 4.2 : 2.8;
    const sz = settings.quality === 'high' ? 2048 : 1024;
    if (this.sun.shadow.mapSize.x !== sz) { this.sun.shadow.mapSize.set(sz, sz); this.sun.shadow.map?.dispose(); (this.sun.shadow as any).map = null; }
    this.shForce = true;
    this.resize();
  }
  private rsW = 0; private rsH = 0; private rsPR = 0;
  resize = () => {
    const w = this.container.clientWidth || window.innerWidth, h = this.container.clientHeight || window.innerHeight, pr = this.renderer.getPixelRatio();
    const changed = w !== this.rsW || h !== this.rsH || pr !== this.rsPR;
    if (changed) { this.renderer.setSize(w, h); this.rsW = w; this.rsH = h; this.rsPR = pr; } // setSize очищает холст — без нужды не вызываем
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    if (this.usePost) this.post?.setSize(w, h);
    // холст очищен — сразу рисуем кадр, иначе до следующего requestAnimationFrame (а он может ждать тяжёлой перестройки буферов) будет чёрный экран
    if (changed && this.shown && !this.hideScene) { try { this.renderFrame(0.016); } catch (e) { console.warn(e); } }
  };
  /** кадр: через постобработку (bloom, цветокоррекция) либо напрямую на слабых настройках */
  renderFrame(dt = 0.016) {
    this.renderer.info.reset();
    // единственный за кадр пересчёт матриц всей сцены; дальше все проходы (отражение, тени, основной, SSAO) читают готовые матрицы
    this.scene.updateMatrixWorld();
    nextGameFrame(); // Skeleton.update — один раз за кадр, а не на каждый renderer.render() (отражение + основной проход)
    const tR = perf.t();
    // GPU-таймер: полная панель (F3) — по проходам; иначе один «лёгкий» запрос на весь кадр — нужен адаптивному разрешению
    const lite = !perf.enabled && perf.gpu.supported;
    if (perf.enabled) perf.gpu.begin(); else if (lite) { perf.gpu.begin(); perf.gpu.push('frame'); }
    if (this.usePost && this.world) {
      const t0 = perf.t(); perf.gpuPush('reflect');
      // отражение воды (только если вода в кадре); если в этом кадре обновляется карта теней — отражение по возможности сдвигается на соседний кадр
      this.world.reflectPass(this.renderer, this.camera, this.frustum, this.cam.dist, settings.quality, this.sun.shadow.needsUpdate);
      perf.gpuPop(); perf.add(S.Reflect, t0);
    }
    if (this.usePost) { this.post.farK = smooth(38, 92, this.cam.dist); this.post.setShocks(this.shock.forPost()); this.post.render(dt); }
    else { const t0 = perf.t(); perf.gpuPush('scene'); this.renderer.render(this.scene, this.camera); perf.gpuPop(); perf.add(S.Scene, t0); }
    if (perf.enabled) perf.gpu.end(); else if (lite) { perf.gpu.pop(); perf.gpu.end(); }
    perf.add(S.Render, tR);
  }
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  /** Явное обновление интерфейса (действие игрока, событие): перерисовываются все подписчики. */
  emit() { this.version++; this.evVersion++; this.listeners.forEach(f => f()); }
  /** Периодический «пульс» (4 раза в секунду): подписчики useGame перерисуются, а компоненты с подписью (useGameSig) — только если изменилось то, что они показывают. */
  tick() { this.version++; this.listeners.forEach(f => f()); }

  /* ---------- иконки зданий (рендер 3D-моделей) ---------- */
  makeIcons() {
    // арты из папки icons — для всех зданий, у которых они есть; остальным рисуем иконку с 3D-модели
    const out: Record<string, string> = { ...BUILDING_ICONS };
    if (Object.keys(BDEFS).every(id => out[id])) return out;
    try {
      const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      const S = 160; r.setSize(S, S); r.setPixelRatio(1);
      r.toneMapping = THREE.ACESFilmicToneMapping; r.shadowMap.enabled = false;
      const sc = new THREE.Scene();
      sc.add(new THREE.HemisphereLight(0xdfeeff, 0x7a7a4a, 1.5));
      const dl = new THREE.DirectionalLight(0xfff0d8, 2.6); dl.position.set(-6, 10, 8); sc.add(dl);
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.1, 24), new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(...terrainTone(0.43, 0.62, 0.24)), roughness: 1 }));
      for (const id of Object.keys(BDEFS)) {
        if (out[id]) continue;
        const m = makeBuildingModel(id);
        const box = new THREE.Box3().setFromObject(m);
        const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
        const R = Math.max(size.x, size.z) * 0.62 + 0.5;
        disc.scale.set(R * 1.15, 1, R * 1.15); disc.position.set(0, -0.05, 0);
        sc.add(m, disc);
        const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
        const ext = Math.max(R * 1.15, size.y * 0.75) * 1.05;
        cam.left = -ext; cam.right = ext; cam.top = ext * 0.95 + size.y * 0.1; cam.bottom = -ext * 1.05 + size.y * 0.1; cam.updateProjectionMatrix();
        cam.position.set(ctr.x + 18, size.y * 0.5 + 20, ctr.z + 22); cam.lookAt(ctr.x, size.y * 0.35, ctr.z);
        r.render(sc, cam);
        out[id] = r.domElement.toDataURL('image/png');
        sc.remove(m); sc.remove(disc);
      }
      r.dispose();
    } catch (e) { console.warn('icons failed', e); }
    return out;
  }

  /* ---------- мини-карта ---------- */
  makeMinimapBase() {
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const c = cv.getContext('2d')!; const img = c.createImageData(W, H);
    const w = this.world;
    // цвета зон — те же, что у земли в игре (в тон моделям), переведённые в sRGB
    const zc = ZONES.map(z => { const [r, g, b] = terrainTone(z.color[0], z.color[1], z.color[2]); const hex = new THREE.Color().setRGB(r * 1.15, g * 1.15, b * 1.15).getHex(); return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255]; });
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const h = w.heightAt(i + 0.5, j + 0.5), o = (j * W + i) * 4;
      if (h < 0.05) { img.data[o] = 30; img.data[o + 1] = 70; img.data[o + 2] = 88; }
      else {
        const z = zc[w.zoneAt(i, j)]; const sh = 0.8 + Math.min(1, h / 4) * 0.35;
        img.data[o] = z[0] * sh; img.data[o + 1] = z[1] * sh; img.data[o + 2] = z[2] * sh;
      }
      img.data[o + 3] = 255;
    }
    c.putImageData(img, 0, 0);
    return cv;
  }

  /* ---------- время, сезоны, свет ---------- */
  get hour() { return this.tut ? 10.5 : (START_HOUR + (this.time / DAY_LEN) * 24) % 24; } // в обучении время суток не меняется
  /** calOff — сдвиг календаря мира: в поселении год и сезон идут по общему календарю карты земель (см. worldSim.ts), а не по часам самого поселения */
  calOff = 0;
  /** вкладка «Дипломатия» открыта (в сюжете — после вести о камне; в песочнице всегда) и ещё не замечена игроком (подсветка) */
  dipOpen = false; dipNew = false;
  get seasonF() { return this.tut ? 1.12 : (this.time + this.calOff) / SEASON_LEN; } // и сезон тоже (середина лета)
  get season() { return (Math.floor(this.seasonF) % 4) as 0 | 1 | 2 | 3; }
  get year() { return Math.floor(this.seasonF / 4) + 1; }
  seasonMul(kind: SeasonKind) { return seasonMulOf(kind, this.season); }
  updateLighting(dt: number) {
    const h = this.hour; this.hourNow = h;
    const d = h < 4 ? 0 : h < 6 ? smooth(4, 6, h) : h < 18 ? 1 : h < 20 ? 1 - smooth(18, 20, h) : 0;
    const night = 1 - d; this.lightLevel = d; setSpriteLight(d);
    const t = clamp((h - 5) / 14, 0, 1);
    const elev = Math.sin(Math.PI * t) * 0.85 + 0.15;
    const az = (t - 0.5) * Math.PI * 1.1;
    _dayDir.set(Math.sin(az), 0.3 + elev * 0.42, 0.75 - Math.cos(az) * 0.25).normalize(); // в полдень ≈ 50° над горизонтом, утром и вечером — низкое солнце и длинные тени
    _dir.copy(_dayDir).lerp(_moonDir, night).normalize();
    const f = this.seasonF % 4; const sIdx = Math.floor(f); const nx = (sIdx + 1) % 4; const sf = smooth(0.8, 1, f - sIdx);
    const ta = LIGHT_TINT[sIdx], tb = LIGHT_TINT[nx];
    _col.setRGB(1, (0.6 + 0.4 * Math.min(1, elev * 1.4)) * 0.97, (0.34 + 0.66 * Math.min(1, elev * 1.6)) * 0.92).lerp(_moonCol, night);
    _col.r *= lerp(ta[0], tb[0], sf); _col.g *= lerp(ta[1], tb[1], sf); _col.b *= lerp(ta[2], tb[2], sf);
    this.sun.color.copy(_col);
    this.sun.intensity = lerp(1.0, 2.7 * (0.5 + 0.5 * Math.min(1, elev * 1.5)), d); // чуть мягче прежних 2.9: меньше разрыв света и тени
    // Положение солнца «прилипает» к сетке текселей карты теней: при движении камеры тени не плывут и не мерцают,
    // а карта пересчитывается только когда сетка сдвинулась или солнце заметно повернулось.
    const sc = this.sun.shadow.camera, texel = (2 * sc.right) / this.sun.shadow.mapSize.x;
    _right.set(0, 1, 0).cross(_dir).normalize(); _up.crossVectors(_dir, _right);
    const px = this.cam.x, pz = this.cam.z, tx = px * _right.x + pz * _right.z, ty = px * _up.x + pz * _up.z;
    const qx = Math.round(tx / texel) * texel, qy = Math.round(ty / texel) * texel;
    _tg.set(px, 0, pz).addScaledVector(_right, qx - tx).addScaledVector(_up, qy - ty);
    this.sun.target.position.copy(_tg);
    this.sun.position.copy(_tg).addScaledVector(_dir, 110);
    if (qx !== this.shQx || qy !== this.shQy || _dir.distanceToSquared(this.shDir) > 4e-6) {
      // Поворот солнца — сразу. Сдвиг сетки текселей от движения камеры — «мягкий» запрос (не чаще 30 раз/с, см. updateShadowSchedule):
      // карта теней рисуется на той же мировой решётке текселей, поэтому содержимое от частоты обновления не зависит — просто окно карты запаздывает не больше чем на 1/30 с.
      const turned = _dir.distanceToSquared(this.shDir) > 4e-6;
      this.shQx = qx; this.shQy = qy; this.shDir.copy(_dir);
      if (turned || !opt.shadowCap) this.shForce = true; else this.shSoft = true;
    }
    const golden = d * Math.max(0, 1 - elev * 1.5); // «золотой час»: чем ниже солнце, тем теплее небо и длиннее мягкий оранжевый свет
    this.hemi.color.setRGB(lerp(0.34, 0.62, d) + golden * 0.14, lerp(0.46, 0.8, d) + golden * 0.03, lerp(0.78, 1.0, d) - golden * 0.16); // небо — голубая тень, на закате — тёплая
    this.sun.intensity *= 1 + golden * 0.25;
    this.hemi.groundColor.setRGB(lerp(0.17, 0.52, d), lerp(0.19, 0.48, d), lerp(0.24, 0.32, d)); // отсвет тёплой зелёно-бурой земли
    this.hemi.intensity = lerp(0.85, 1.1, d) * (this.season === 3 ? 1.08 : 1);
    this.fill.position.set(this.sun.target.position.x - _dir.x * 60, 26, this.sun.target.position.z - _dir.z * 60);
    this.fill.target.position.copy(this.sun.target.position);
    this.fill.color.setRGB(lerp(0.5, 0.72, d), lerp(0.62, 0.82, d), 1.0);
    this.fill.intensity = lerp(0.05, 0.5, d);
    fogU.cloud.value = d * (1 - 0.65 * (this.season === 3 ? 1 : 0));
    this.renderer.toneMappingExposure = lerp(1.15, 1.0, d);
    // атмосфера: цвет дымки следует за небом и временем суток (на рассвете и закате — тёплая), зимой плотнее и бледнее
    {
      const dusk = Math.max(0, 1 - Math.abs(d * 2 - 1)) * (d > 0.001 && d < 0.999 ? 1 : 0);
      _hz.setRGB(lerp(0.03, 0.56, d) + dusk * 0.2, lerp(0.045, 0.68, d) + dusk * 0.07, lerp(0.1, 0.8, d) - dusk * 0.1);
      const fg = this.scene.fog as THREE.FogExp2, winter = this.season === 3 ? 1 : 0;
      fg.color.copy(_hz).lerp(_col.setRGB(0.7, 0.74, 0.8), winter * 0.35 * d); fg.density = lerp(0.0030, 0.0016, d) * (1 + winter * 0.18); // дымка отодвинута дальше: дома на заднем плане и при отдалении камеры остаются чёткими
      (this.scene.background as THREE.Color).setRGB(0.011, 0.015, 0.032).multiplyScalar(lerp(0.42, 1, d)); // = цвет глубокого тумана войны (fog.ts): за краем карты — та же тьма, а не светлый прямоугольник
      // «лук» материалов: контровой небесный свет, тёплая подсветка со стороны солнца
      lookU.uRimCol.value.setRGB(lerp(0.045, 0.19, d), lerp(0.07, 0.27, d), lerp(0.16, 0.4, d));
      lookU.uSunW.value.copy(_dir); lookU.uSunC.value.copy(this.sun.color).multiplyScalar(0.35 + 0.65 * d);
    }
    // ночью в окнах загорается мягкий тёплый свет с лёгким дрожанием (GLB-дома — см. buildings.ts, процедурные — M.win)
    const nightK = smooth(0.15, 0.85, night), ts = performance.now() / 1000;
    FX.night = night; FX.windowGlow = nightK;
    M.win.emissiveIntensity = (0.16 + nightK * 0.95) * (nightK > 0.05 ? 0.92 + Math.sin(ts * 8.1) * 0.05 + Math.sin(ts * 19.3) * 0.04 : 1);
    // снегопад — в самом конце осени, затем снег постепенно ложится пятнами; во второй половине зимы «растворяется» (см. snow.ts)
    SNOW_U.value = snowCover(this.seasonF);
    TREE_U.uTime.value = (ts % 1000); TREE_U.uSunDir.value.copy(_dir); TREE_U.uSunCol.value.copy(this.sun.color).multiplyScalar(Math.min(1, this.sun.intensity / 2.4));
    fogU.fogTime.value = ts % 4000; fogU.fogLum.value = lerp(0.42, 1, d); // дымка тумана войны темнеет вместе со сценой
    this.post?.update(night, ts);
    const li = this.townhall?.model.userData.light as THREE.PointLight | undefined;
    if (li) li.userData.base = 1.0 + night * 2.4;
    this.rain.applyLighting(this.sun, this.hemi, this.scene.fog as THREE.FogExp2, d);
    if (this.world) { // небо для отражения в воде: горизонт — цвет дымки, зенит — цвет полусферы неба
      const wu = this.world.waterU;
      wu.uSkyH.value.copy((this.scene.fog as THREE.FogExp2).color).multiplyScalar(0.62);
      wu.uSkyZ.value.copy(this.hemi.color).multiplyScalar(0.3 + 0.35 * d);
    }
    void dt;
  }

  /** Карта теней обновляется не каждый кадр: сразу — если сдвинулась сетка / повернулось солнце / перестроился лес;
   *  иначе по расписанию: 36 раз/с пока в кадре кто-то движется, 10 раз/с — в покое, 4 раза/с — на паузе. */
  private updateShadowSchedule(real: number) {
    const sh = this.sun.shadow;
    if (!this.sun.castShadow) { this.shForce = true; return; }
    this.shAcc += real;
    const interval = this.paused ? 0.25 : this.dynNow ? 0.033 : 0.1; // 30 обновлений/с вместо 36: на глаз не отличить, а карта теней (самый тяжёлый проход кадра) рисуется реже
    if (this.shForce || (this.shSoft && this.shAcc >= 0.033) || this.shAcc >= interval) { sh.needsUpdate = true; this.shAcc = 0; this.shForce = false; this.shSoft = false; }
  }

  /* ---------- сущности ---------- */
  spawnUnit(kind: string, team: Team, x: number, z: number, female?: boolean) {
    const u = new Unit(kind, team, x, z, female);
    u.y = this.world.heightAt(x, z); u.py = u.ry = u.y; u.pr = u.rr = u.rot;
    u.group.position.set(x, u.y, z);
    u.zone = this.world.zoneAt(x, z);
    this.scene.add(u.group);
    this.units.push(u);
    if (team === 'player') this.applyTechsTo(u);
    return u;
  }
  spawnBuilding(type: string, cx: number, cz: number, preDone = false, rot = 0) {
    const b = new Building(type, cx, cz, preDone, rot);
    let hsum = 0, n = 0;
    for (let i = 0; i <= 2; i++) for (let j = 0; j <= 2; j++) { hsum += this.world.heightAt(b.x + (i - 1) * b.w * 0.9, b.z + (j - 1) * b.h * 0.9); n++; }
    const avgH = Math.max(0, hsum / n - 0.05);
    b.group.position.set(b.x, avgH, b.z);
    // выравниваем землю под зданием — опускаем вершины террейна до уровня фундамента
    this.world.flattenAt(b.x, b.z, b.w * CS * 0.55, b.h * CS * 0.55, avgH);
    b.zone = this.world.zoneAt(b.x, b.z);
    for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) { const idx = (cz + j) * GW + cx + i; if (idx >= 0 && idx < GW * GH && !b.def.gate) this.occ[idx] = b.id; else if (b.def.gate) this.occ[idx] = b.id; }
    // убрать деревья под зданием
    for (const t of this.world.trees) if (t.amt > 0 && Math.abs(t.x - b.x) < b.w * CS / 2 + 0.8 && Math.abs(t.z - b.z) < b.h * CS / 2 + 0.8) { t.amt = 0; this.world.updateTree(t, this.seasonF % 4); }
    this.scene.add(b.group);
    if (b.w * b.h >= 4 && !['pier', 'farm', 'apiary'].includes(type)) this.world.stampDirt(b.x, b.z, b.w * CS * 0.5 + 0.15, b.h * CS * 0.5 + 0.15); // двор вокруг здания — утоптанная земля
    this.buildings.push(b);
    if (preDone) this.onBuilt(b, true);
    return b;
  }
  /** Звено ограды на границе районов: тип, цепочка границы, номер первого звена (ворота занимают два звена). */
  spawnWall(type: 'palisade' | 'gate', chain: number, k: number, preDone = false): Building {
    const c = this.walls.chains[chain], span = type === 'gate' ? 2 : 1;
    const geo = this.walls.geo(c, k, span, z => this.zones[z].owner === 1);
    const h0 = this.world.heightAt(geo.x0, geo.z0), h1 = this.world.heightAt(geo.x1, geo.z1);
    const seg: WallSeg = { chain, k: this.walls.wrap(c, k), span, ...geo, tilt: clamp(Math.atan2(h1 - h0, geo.len), -0.5, 0.5) };
    return this.placeWall(type, seg, preDone);
  }
  /** Ставит звено ограды по готовой геометрии (spawnWall считает её по границе; сохранение хранит её как есть — стена встаёт точно так же). */
  placeWall(type: 'palisade' | 'gate', seg: WallSeg, preDone = false): Building {
    const c = this.walls.chains[seg.chain], k = seg.k, chain = seg.chain, span = seg.span;
    const h0 = this.world.heightAt(seg.x0, seg.z0), h1 = this.world.heightAt(seg.x1, seg.z1);
    const b = new Building(type, 0, 0, preDone, 0, seg);
    b.group.position.set(b.x, Math.max(0, (h0 + h1) / 2 - 0.04), b.z); // землю под оградой не выравниваем — стена идёт по рельефу
    b.zone = seg.zone;
    for (const idx of seg.cells) {
      if (!this.world.landGrid[idx]) continue;
      const o = this.occ[idx];
      if (!o) this.occ[idx] = b.id;
      else if (type === 'gate') { const ob = this.buildingById(o); if (ob && ob.def.wall) this.occ[idx] = b.id; } // створки ворот открывают проход и там, где стык со стеной
    }
    for (const t of this.world.trees) { // деревья на линии ограды убираем
      if (t.amt <= 0 || Math.abs(t.x - b.x) > seg.len || Math.abs(t.z - b.z) > seg.len) continue;
      const vx = seg.x1 - seg.x0, vz = seg.z1 - seg.z0, f = clamp(((t.x - seg.x0) * vx + (t.z - seg.z0) * vz) / (vx * vx + vz * vz || 1), 0, 1);
      if (Math.hypot(t.x - (seg.x0 + vx * f), t.z - (seg.z0 + vz * f)) < 1.2) { t.amt = 0; this.world.updateTree(t, this.seasonF % 4); }
    }
    this.walls.slotsOf(c, k, span).forEach(s => this.wallSlots.set(slotKey(chain, s), b));
    this.scene.add(b.group); this.buildings.push(b);
    if (preDone) this.onBuilt(b, true);
    return b;
  }
  buildingById(id: number) { return this.buildings.find(b => b.id === id) ?? this.enemyBuildings.find(b => b.id === id); }
  spawnWorld() {
    if (this.tut) { this.tut.spawnWorld(); return; }
    if (MAPCFG.sandbox === 'grad') { new Tutorial(this).spawnFreeWorld(true); spawnSandboxGrad(this); return; } // песочница: Первый Град с лагерем разбойников и волчьей пещерой
    if (MAPCFG.tutorial) { new Tutorial(this).spawnFreeWorld(); return; } // «Первый Град»: карта обучения без сценария
    const th = this.spawnBuilding('townhall', 18, 29, true);
    this.townhall = th;
    for (let i = 0; i < 5; i++) { const u = this.spawnUnit('villager', 'player', th.x - 4 + i * 2, th.z + 7 + (i % 2), i % 2 === 1); u.flags.born = true; }
    const d = this.spawnUnit('druzhinnik', 'player', th.x + 2, th.z + 8, false); d.prof = 'warrior';
    const r = rng(42);
    const animals = (kind: string, n: number, cx: number, cz: number, rad: number, team: Team = 'wild') => {
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < 20; k++) {
          const a = r() * 6.28, rr = r() * rad; const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
          if (this.world.heightAt(x, z) < 0.3 || this.world.zoneAt(x, z) === 8) continue;
          const u = this.spawnUnit(kind, team, x, z); u.home = { x: cx, z: cz }; break;
        }
      }
    };
    animals('deer', 4, 28, 70, 14); animals('deer', 2, 60, 52, 10);
    animals('deer', 5, 74, 66, 16); animals('boar', 4, 68, 82, 12);
    animals('wolf', 4, 92, 86, 5, 'enemy');
    animals('bear', 1, 94, 16, 3);
    animals('deer', 3, 108, 62, 12);
    // лагерь разбойников: вышки, палатки, костёр, стол (camp.ts) и стража вокруг костра; пока стоят вышки и палатки — лагерь не захватить (captureCheck)
    spawnCamp(this, ZONES[7].cx, ZONES[7].cz);
    spawnCampGuards(this, [['bandit', 4], ['banditarcher', 2], ['ataman', 1]]);
    if (MAPCFG.sandbox === 'grove') { const le = this.spawnUnit('leshy', 'wild', 114, 56); le.home = { x: 114, z: 56 }; le.flags.leshy = true; } // Хозяин Рощи — только в песочнице; в сюжете «Новой земли» его пока нет
    for (const u of this.units) if (u.team === 'enemy' && u.kind !== 'wolf') { u.order = { type: 'guard' }; }
    for (const u of this.units) if (u.kind === 'wolf') u.order = { type: 'guard' };
    // барьер капища
    (this.world.specials.barrier as THREE.Object3D).visible = true;
    this.setShrineBlock(true);
    if (!MAPCFG.sandbox) { // сюжет: древнего капища пока нет — под завесой не видно ни алтаря, ни идолов (остаются закрытые земли)
      const bar = this.world.specials.barrier as THREE.Object3D, sh = this.world.specials.shrine as THREE.Object3D;
      for (const c of sh.children) if (c !== bar) c.visible = false;
    }
    if (MAPCFG.sandbox === 'grove') setupSandboxGrove(this); // песочница: капище открыто, Хозяин Рощи ждёт решения
    this.applyStoryLocks(); // сюжет: в рощу и в лагерь разбойников пока не пройти
  }
  /** Районы, в которые сюжет «Новой земли» пока не пускает юнитов: Древняя чаща (роща) и Лагерь разбойников. Преграда — бит 4 (своих не пускает, враги проходят).
   *  Открывает район сюжет: flags.zoneOpen[id] = true (story.openStoryZone). Преграда не сохраняется — ставится заново при создании мира и при загрузке. */
  applyStoryLocks() {
    if (MAPCFG.tutorial || MAPCFG.sandbox) return;
    const w = this.world;
    for (let i = 0; i < GW * GH; i++) {
      const zn = w.zoneGrid[i];
      if (!w.landGrid[i] || (zn !== 6 && zn !== 7)) continue;
      if (this.flags.zoneOpen?.[zn]) w.block[i] &= ~4; else w.block[i] |= 4;
    }
  }
  /** точка внутри района, закрытого сюжетом для юнитов (роща, лагерь разбойников) */
  storyLockAt(x: number, z: number): boolean {
    if (MAPCFG.tutorial || MAPCFG.sandbox) return false;
    const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
    return cx >= 0 && cz >= 0 && cx < GW && cz < GH && this.world.block[cz * GW + cx] === 4;
  }
  /** Сюжет открыл древнее капище: завеса исчезает, алтарь и идолы становятся видны, к ним можно пройти */
  unsealShrine() {
    const bar = this.world.specials.barrier as THREE.Object3D, sh = this.world.specials.shrine as THREE.Object3D;
    if (bar) bar.visible = false;
    this.setShrineBlock(false);
    if (sh) for (const c of sh.children) if (c !== bar) c.visible = true;
  }
  /** Разведчики нашли место: туман войны там снят навсегда (район считается разведанным) */
  revealZone(zi: number) {
    const f = this.world.fog, zg = this.world.zoneGrid;
    for (let i = 0; i < zg.length; i++) if (zg[i] === zi) f.explored[i] = 1;
    this.updateFog(true);
  }
  setShrineBlock(on: boolean) {
    for (let cz = 0; cz < GH; cz++) for (let cx = 0; cx < GW; cx++) {
      const x = (cx + 0.5) * CS, z = (cz + 0.5) * CS;
      if (dist(x, z, 146, 62) < 13.5) { if (on) this.world.block[cz * GW + cx] |= 2; else this.world.block[cz * GW + cx] &= ~2; }
    }
  }
  treeHiddenCheck(t: { x: number; z: number }) {
    void t; return false;
  }

  /* ---------- ресурсы ---------- */
  canAfford(c: Cost) { for (const k in c) if (this.res[k as Res] < (c[k as Res] ?? 0)) return false; return true; }
  pay(c: Cost, tag = 'build') { for (const k in c) this.addRes(k as Res, -(c[k as Res] ?? 0), undefined, undefined, tag); }
  refund(c: Cost, f = 1) { for (const k in c) this.addRes(k as Res, Math.floor((c[k as Res] ?? 0) * f), undefined, undefined, 'refund'); }
  addRes(r: Res, amt: number, wx?: number, wz?: number, tag = 'other') {
    const before = this.res[r];
    this.res[r] = clamp(before + amt, 0, this.cap[r]);
    const real = this.res[r] - before;
    this.flow[r] += real;
    if (Math.abs(real) > 1e-9) { const m = (this.srcFlow[r] ??= {}); m[tag] = (m[tag] ?? 0) + real; }
    if (amt > real + 1e-9) { const m = (this.lostFlow[r] ??= {}); m[tag] = (m[tag] ?? 0) + (amt - real); } // не поместилось на склад — для расчёта «сколько деревня добывает на самом деле»
    if (amt > 0) this.stats.produced[r] = (this.stats.produced[r] ?? 0) + real;
    // впервые упёрлись в потолок запасов — сюжет (story.checkWarehouse) откроет склад. Духи и серебро склад не расширяет — они не в счёт
    if (amt > 0.01 && real < amt - 0.01 && this.res[r] >= this.cap[r] - 0.01 && !this.flags.capHit && !this.tut && r !== 'spirit' && r !== 'silver') this.flags.capHit = r;
    if (wx !== undefined && real >= 1) this.floatText(wx, wz!, `+${Math.round(real)}`, RES_LIST.find(x => x.id === r)!.color, r);
    return real;
  }
  recalcCaps() {
    let storage = 0, spirit = 0, housing = 0;
    for (const b of this.buildings) {
      if (!b.done || b.dead) continue;
      const lv = 1 + (b.level - 1) * 0.5;
      storage += (b.def.storage ?? 0) * (b.def.id === 'townhall' ? 1 + (b.level - 1) * 0.5 : 1);
      spirit += b.def.spiritCap ?? 0;
      housing += Math.floor((b.def.housing ?? 0) * (b.def.housing && b.def.id !== 'townhall' ? 1 + (b.level - 1) * 0.25 : lv));
    }
    const barns = this.techs.has('barns') ? 150 : 0;
    const base = storage + barns;
    this.cap.food = base; this.cap.wood = base; this.cap.stone = base; this.cap.iron = base;
    this.cap.honey = 60 + base * 0.2; this.cap.fur = 60 + base * 0.2; this.cap.tools = 40 + base * 0.1;
    this.cap.spirit = 40 + spirit + (this.techs.has('ancestors') ? 40 : 0);
    this.cap.silver = 999 + (this.flags.pierBuilt ? 2500 : 0); // Торговая пристань: казна вмещает больше
    this.housing = housing + (this.tut ? 12 : 0); // в обучении жилья хватает (избы не нужны)
  }
  floatText(x: number, z: number, text: string, color: string, res?: string) {
    const p = new THREE.Vector3(x, this.world.heightAt(x, z) + 2.4, z).project(this.camera);
    if (p.z > 1 || Math.abs(p.x) > 1.1 || Math.abs(p.y) > 1.1) return;
    if (this.floatLayer.childElementCount > 24) return;
    const d = document.createElement('div');
    d.className = 'floater';
    d.style.left = `${(p.x * 0.5 + 0.5) * 100}%`; d.style.top = `${(-p.y * 0.5 + 0.5) * 100}%`; d.style.color = color;
    d.textContent = text + (res ? ` ${({ food: '🍞', wood: '🪵', stone: '🪨', iron: '⛏', silver: '🪙', honey: '🍯', fur: '🦊', spirit: '✨', tools: '🔨' } as any)[res] ?? ''}` : '');
    this.floatLayer.appendChild(d);
    setTimeout(() => d.remove(), 1400);
  }
  notify(text: string, kind: Notice['kind'] = 'info', quiet = false, at?: { x: number; z: number }) {
    if (!quiet) sfx.onNotice(kind);
    this.notices.push({ id: this.nid++, text, kind, t: performance.now(), at });
    if (this.notices.length > 7) this.notices.shift();
  }

  /* ---------- навигация ---------- */
  private gS = new Float32Array(GW * GH); private gP = new Int32Array(GW * GH); private gV = new Uint32Array(GW * GH); private gStamp = 1;
  private gD = new Uint32Array(GW * GH); private gHeap = new MinHeap<number>();
  cellPassable(cx: number, cz: number, enemy: boolean) {
    if (cx < 0 || cz < 0 || cx >= GW || cz >= GH) return false;
    const i = cz * GW + cx;
    const bl = this.world.block[i]; if (bl && !(enemy && bl === 4)) return false; // бит 4 — барьер обучения: своих не пускает, враги проходят
    const o = this.occ[i];
    if (o) { const eb = this.buildingById(o); if (eb && eb.team === 'enemy') return false; if (enemy) return true; const b = this.buildingById(o); return !!b && b.def.gate === true && b.done; }
    return true;
  }
  cellCost(cx: number, cz: number, enemy: boolean) { return enemy && this.occ[cz * GW + cx] ? 14 : 1; }
  blockedFor(x: number, z: number, enemy: boolean) { return !this.cellPassable(Math.floor(x / CS), Math.floor(z / CS), enemy); }
  lineClear(ax: number, az: number, bx: number, bz: number, enemy: boolean) {
    const d = dist(ax, az, bx, bz), n = Math.ceil(d / 0.9);
    for (let i = 1; i < n; i++) { const t = i / n; if (this.blockedFor(lerp(ax, bx, t), lerp(az, bz, t), enemy)) return false; }
    return true;
  }
  nearestPassable(cx: number, cz: number, enemy: boolean): [number, number] | null {
    if (this.cellPassable(cx, cz, enemy)) return [cx, cz];
    for (let r = 1; r < 9; r++) {
      let best: [number, number] | null = null, bd = 1e9;
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
        if (this.cellPassable(cx + i, cz + j, enemy)) { const d = i * i + j * j; if (d < bd) { bd = d; best = [cx + i, cz + j]; } }
      }
      if (best) return best;
    }
    return null;
  }
  findPath(sx: number, sz: number, tx: number, tz: number, enemy = false): { x: number; z: number }[] | null {
    let scx = clamp(Math.floor(sx / CS), 0, GW - 1), scz = clamp(Math.floor(sz / CS), 0, GH - 1);
    const tt = this.nearestPassable(clamp(Math.floor(tx / CS), 0, GW - 1), clamp(Math.floor(tz / CS), 0, GH - 1), enemy);
    if (!tt) return null;
    const [tcx, tcz] = tt;
    const stamp = ++this.gStamp, S = this.gS, P = this.gP, V = this.gV;
    const heap = this.gHeap; heap.clear(); // куча и массив «закрытых» клеток переиспользуются: поиск пути больше не создаёт их заново на каждый вызов
    const si = scz * GW + scx, ti = tcz * GW + tcx;
    S[si] = 0; P[si] = -1; V[si] = stamp; heap.push(0, si);
    let iter = 0, found = false;
    const done = this.gD;
    while (heap.size && iter++ < 7000) {
      const cur = heap.pop()!;
      if (done[cur] === stamp) continue; done[cur] = stamp;
      if (cur === ti) { found = true; break; }
      const cx = cur % GW, cz = (cur / GW) | 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nx = cx + dx, nz = cz + dz;
        if (!this.cellPassable(nx, nz, enemy)) continue;
        if (dx && dz && (!this.cellPassable(cx + dx, cz, enemy) || !this.cellPassable(cx, cz + dz, enemy))) continue;
        const ni = nz * GW + nx;
        const g = S[cur] + (dx && dz ? 1.414 : 1) * this.cellCost(nx, nz, enemy);
        if (V[ni] !== stamp || g < S[ni]) {
          V[ni] = stamp; S[ni] = g; P[ni] = cur;
          const ddx = Math.abs(nx - tcx), ddz = Math.abs(nz - tcz);
          heap.push(g + (ddx + ddz) + (1.414 - 2) * Math.min(ddx, ddz), ni);
        }
      }
    }
    if (!found) return null;
    const pts: { x: number; z: number }[] = [];
    for (let c = ti; c !== -1 && c !== si; c = P[c]) pts.push({ x: ((c % GW) + 0.5) * CS, z: (((c / GW) | 0) + 0.5) * CS });
    pts.reverse();
    // замена последней точки на точную цель, если цель проходима
    if (pts.length && this.cellPassable(Math.floor(tx / CS), Math.floor(tz / CS), enemy)) pts[pts.length - 1] = { x: tx, z: tz };
    // сглаживание
    const res: { x: number; z: number }[] = [];
    let cur = { x: sx, z: sz }, i = 0;
    while (i < pts.length) {
      let j = pts.length - 1;
      while (j > i && !this.lineClear(cur.x, cur.z, pts[j].x, pts[j].z, enemy)) j--;
      res.push(pts[j]); cur = pts[j]; i = j + 1;
    }
    return res;
  }

  /* ---------- применение технологий ---------- */
  dmgMul(u: Unit) {
    let m = 1;
    if (u.team === 'player' && u.isSoldier) { if (this.techs.has('weapons')) m *= 1.2; if (this.res.silver <= 0) m *= 0.75; }
    return m;
  }
  armorOf(u: Unit) { return u.def.armor + (u.team === 'player' && u.isSoldier && this.techs.has('armor') ? 2 : 0); }
  applyTechsTo(u: Unit) {
    if (u.team !== 'player') return;
    const base = u.def.hp * (u.kind === 'villager' && u.prof === 'hunter' ? 1.6 : 1) * (u.isSoldier && this.techs.has('vigor') ? 1.25 : 1);
    const frac = u.hp / u.maxHp; u.maxHp = base; u.hp = base * frac;
    u.speedMul = (u.isSoldier && this.techs.has('drill') ? 1.1 : 1);
  }
  applyTechsAll() { for (const u of this.units) if (!u.dead) this.applyTechsTo(u); this.recalcCaps(); }

  /* ---------- бой ---------- */
  /** хозяин боевой системы (src/combat/combat.ts): спецэффекты, стрелы, технологии и убийства — через основную игру */
  chost: CombatHost = {
    rand: () => Math.random(),
    armorOf: u => this.armorOf(u),
    dmgMul: u => this.dmgMul(u),
    spark: (x, y, z, n) => this.puff(x, y, z, 'spark', n),
    dust: (x, y, z, n) => this.puff(x, y, z, 'dust', n),
    popup: () => { /* числа урона в игре не показываем */ },
    log: () => { /* журнал боя нужен только на стенде */ },
    arrow: (from, to, speed, onLand) => {
      const fy = from.y + from.bodyH * 0.72, ty = to.y + to.bodyH * 0.6;
      const d = Math.hypot(to.x - from.x, to.z - from.z, ty - fy);
      this.shoot(from, to, 0, from.x, fy, from.z, { land: onLand, dur: Math.max(0.2, d / speed) });
    },
    onKill: (victim, killer) => this.killUnit(victim, killer, true),
    onHit: (att, vic, ranged) => {
      vic.lastHit = 0; vic.provoked = att;
      sfx.onHit(att, vic, ranged);
    },
  };
  damage(attacker: Unit | Building | null, target: Unit | Building, dmg: number, ranged = false) {
    if ((target as any).dead) return;
    if (!(target instanceof Unit)) return; // здания не ломаются оружием — только огнём (burn.ts); звери зданиям вреда не наносят
    const isU = target instanceof Unit;
    const armor = isU ? this.armorOf(target as Unit) : 0;
    let d = Math.max(1, dmg - armor * 0.6);
    if (attacker instanceof Unit) {
      d *= this.dmgMul(attacker);
      if (isU && (target as Unit).def.beast && attacker.kind === 'spearman') d *= 1.4;
    }
    if (isU) {
      // удар по юниту идёт через боевую систему (src/combat): падение, отлёт, анимации смерти; звук и провокация — в chost.onHit
      const t = target as Unit;
      if (!(attacker instanceof Unit)) { sfx.onHit(attacker, t, true); t.lastHit = 0; } // башня и прочие не-юниты
      applyDamage(this.chost, attacker instanceof Unit ? attacker : null, t, d, { ranged });
    }
  }
  /** pre — юнит уже помечен мёртвым боевой системой (она проиграла анимацию смерти): выполняем остальное — добычу, учёт, уведомления */
  killUnit(u: Unit, by: Unit | null, pre = false, quiet = false) {
    if (u.dead && !pre) return;
    u.dead = true; u.state = 'dead'; u.deadT = 0; u.hp = 0; u.killedBy = by; u.target = null; u.path = [];
    sfx.onDeath(u);
    if (u.selected) { u.selected = false; this.input?.removeSel(u); }
    this.unassign(u, true);
    u.bar.visible = false;
    if (u.team === 'player') {
      this.stats.lost++;
      if (!quiet) this.notify(u.female ? _t('{0} ({1}) погибла', u.name, u.title) : _t('{0} ({1}) погиб', u.name, u.title), 'bad');
      return;
    }
    this.stats.kills[u.kind] = (this.stats.kills[u.kind] ?? 0) + 1;
    if (u.kind === 'totem') { // тотем разбойников рухнул: путь к захвату лагеря открыт
      this.flags.banditTotemDown = true;
      this.puff(u.x, u.y + 2.2, u.z, 'dust', 26); this.puff(u.x, u.y + 3.5, u.z, 'spark', 12);
      this.shock.add(u.x, u.y, u.z, 20, 3.2);
      this.notify(_t('Тотем разбойников разрушён! Путь к лагерю открыт.'), 'good', false, { x: u.x, z: u.z });
      if (by && by.team === 'player') this.addRes('silver', 15, u.x, u.z, 'kill');
      return;
    }
    if (by && by.team === 'player') {
      const k = u.kind;
      const isHunter = by.job && by.job.type === 'lodge';
      if (u.kind === 'deer' || u.kind === 'boar') {
        if (isHunter) { u.carcass = true; u.loot = 1; }
        else this.addRes('food', 5, u.x, u.z, 'kill');
      }
      if (k === 'wolf') this.addRes('fur', 1, u.x, u.z, 'kill');
      if (k === 'bear') { this.addRes('fur', 3, u.x, u.z, 'kill'); this.addRes('food', 8, undefined, undefined, 'kill'); }
      if (k === 'bandit' || k === 'banditarcher') this.addRes('silver', 4, u.x, u.z, 'kill');
      if (k === 'ataman') this.addRes('silver', 25, u.x, u.z, 'kill');
      if (k === 'leshy') { this.addRes('spirit', 20, u.x, u.z, 'kill'); this.flags.leshy = 'dead'; this.curseWood = 0.85; this.notify(_t('Хозяин Рощи повержен. Лес помнит это...'), 'warn'); }
    }
  }
  destroyBuilding(b: Building, voluntary = false) {
    if (b.dead) return;
    b.dead = true;
    this.burn.clear(b);
    for (const u of b.dousers) { if (u.order.type === 'douse') u.order = { type: 'none' }; u.flags.dousing = false; }
    b.dousers = [];
    if (b.team === 'enemy') { // здание лагеря сгорело
      for (const idx of b.cells) if (this.occ[idx] === b.id) this.occ[idx] = 0;
      this.puff(b.x, b.group.position.y + 1.5, b.z, 'dust', 22); this.puff(b.x, b.group.position.y + 2.5, b.z, 'smoke', 8);
      this.shock.add(b.x, b.group.position.y, b.z, 14, 2.2);
      sfx.onCollapse(b);
      this.scene.remove(b.group);
      this.enemyBuildings = this.enemyBuildings.filter(x => x !== b); this.campDead.push(b.piece);
      onCampBuildingDestroyed(this, b);
      this.notify(_t('{0} сгорела дотла', b.def.name), 'good', false, { x: b.x, z: b.z });
      this.emit();
      return;
    }
    for (const idx of b.cells) if (this.occ[idx] === b.id) this.occ[idx] = 0;
    if (b.seg) {
      const c = this.walls.chains[b.seg.chain];
      for (const s of this.walls.slotsOf(c, b.seg.k, b.seg.span)) if (this.wallSlots.get(slotKey(b.seg.chain, s)) === b) this.wallSlots.delete(slotKey(b.seg.chain, s));
      // клетки, которые делили со снесённым звеном соседи, возвращаются соседям — в стене не остаётся прохода
      for (const o of this.buildings) if (o !== b && !o.dead && o.seg) for (const idx of o.cells) if (!this.occ[idx] && this.world.landGrid[idx]) this.occ[idx] = o.id;
    }
    for (const u of [...b.workers]) this.unassign(u);
    for (const u of b.builders) { u.order = { type: 'none' }; }
    for (const u of b.repairers) { u.order = { type: 'none' }; u.flags.repairing = false; }
    this.puff(b.x, 1.5, b.z, 'dust', 16);
    if (voluntary) sfx.onCancelBuild(b); else sfx.onCollapse(b);
    this.scene.remove(b.group);
    this.buildings = this.buildings.filter(x => x !== b);
    if (this.input.selBuilding === b) this.input.clearSel();
    if (!voluntary) {
      if (b.type === 'apiary' && this.flags.fireBid === b.id) { // пасека, подожжённая разбойниками в кат-сцене, сгорела дотла: миссия не провалена, она просто заканчивается
        this.flags.apiaryBurned = true;
        this.notify(_t('Разбойники сожгли пасеку до основания! Спасать и чинить здесь больше нечего.'), 'bad', true, { x: b.x, z: b.z });
      } else this.notify(_t('{0} разрушено', b.def.name), 'bad');
    }
    this.recalcCaps();
    if (b.type === 'townhall') this.finish('lose');
  }
  shoot(from: Unit | Building, target: Unit | Building, dmg: number, fx: number, fy: number, fz: number, cb?: { land: (hit: boolean) => void; dur: number }) {
    sfx.onShoot(from);
    const m = new THREE.Mesh(cylG(0.02, 0.02, 0.6, 3), cm(0xe8d9a0));
    m.rotation.x = Math.PI / 2; m.castShadow = false;
    const g = new THREE.Group(); g.add(m); this.scene.add(g);
    const tx = target.x, tz = target.z;
    const ty = target instanceof Unit ? target.y + target.bodyH * 0.55 : (target as Building).group.position.y + 1.5;
    const to = new THREE.Vector3(tx, ty, tz), fr = new THREE.Vector3(fx, fy, fz);
    const d = fr.distanceTo(to);
    this.projectiles.push({ m: g as any, from: fr, to, t: 0, dur: cb ? cb.dur : Math.max(0.2, d / 22), target, dmg, attacker: from, land: cb?.land });
  }
  updateProjectiles(dt: number) {
    let w = 0;
    for (const p of this.projectiles) {
      p.t += dt;
      const k = Math.min(1, p.t / p.dur);
      if (!(p.target as any).dead && p.target instanceof Unit) { p.to.set(p.target.x, p.target.y + p.target.bodyH * 0.55, p.target.z); }
      _pos.lerpVectors(p.from, p.to, k); _pos.y += Math.sin(k * Math.PI) * 0.5;
      _prev.copy(p.m.position);
      p.m.position.copy(_pos);
      _look.copy(_pos).sub(_prev); _look.y -= 0.001; _look.add(_pos);
      p.m.lookAt(_look);
      if (k >= 1) {
        if (p.land) p.land(p.target instanceof Unit && hittable(p.target)); // стрела боевой системы: урон уже посчитан (броня, технологии)
        else if (!(p.target as any).dead) this.damage(p.attacker, p.target, p.dmg, true);
        this.scene.remove(p.m);
      } else this.projectiles[w++] = p;
    }
    this.projectiles.length = w;
  }

  /* ---------- эффекты ---------- */
  puff(x: number, y: number, z: number, kind: PuffKind, n = 1) {
    for (let i = 0; i < n; i++) {
      if (this.puffs.length > 260) return;
      // частицы берутся из пула и возвращаются в него — без создания материалов на каждый клуб дыма
      let p = this.puffPool.pop();
      if (!p) p = { m: new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false })), kind, vx: 0, vy: 0, vz: 0, life: 0, max: 1, grow: 0, a: 0.6, s0: 1, rv: 0, ph: 0 };
      const m = p.m, mat = m.material as THREE.SpriteMaterial, soft = kind === 'smoke' || kind === 'dust';
      p.kind = kind; p.ph = Math.random() * 6.28;
      mat.map = puffTexture(kind, Math.floor(Math.random() * 3));
      mat.blending = soft ? THREE.NormalBlending : THREE.AdditiveBlending;
      mat.rotation = Math.random() * 6.28; mat.opacity = 0;
      if (kind === 'smoke') { const g = 0.1 + 0.34 * this.lightLevel; mat.color.setRGB(g, g * 1.01, g * 1.04); } // серый дым: днём светлее, ночью почти чёрный
      else mat.color.setHex(PUFF_COL[kind]);
      m.position.set(x + (kind === 'smoke' ? (Math.random() - 0.5) * 0.12 : 0), y, z + (kind === 'smoke' ? (Math.random() - 0.5) * 0.12 : 0)); this.scene.add(m);
      if (kind === 'smoke') {
        p.vx = 0.28 + Math.random() * 0.2; p.vy = 0.75 + Math.random() * 0.35; p.vz = (Math.random() - 0.5) * 0.16;
        p.max = 4.6 + Math.random() * 1.6; p.s0 = 0.5 + Math.random() * 0.15; p.grow = 3.6 + Math.random() * 1.2; p.a = 0.5 + Math.random() * 0.12; p.rv = (Math.random() - 0.5) * 0.35;
      } else {
        const sp = kind === 'dust' ? 1.4 : kind === 'spark' ? 1.4 : 1.2;
        p.vx = (Math.random() - 0.5) * sp; p.vz = (Math.random() - 0.5) * sp;
        p.vy = kind === 'spark' ? 1.5 + Math.random() : 0.8 + Math.random() * 0.8;
        p.max = kind === 'spark' ? 0.5 : 1.0 + Math.random() * 0.6;
        p.s0 = kind === 'spark' ? 0.2 : kind === 'dust' ? 0.9 : 0.5; p.grow = kind === 'spark' ? 0 : kind === 'dust' ? 1.3 : 0.8;
        p.a = kind === 'dust' ? 0.5 : kind === 'spark' ? 0.9 : 0.75; p.rv = (Math.random() - 0.5) * 0.8;
      }
      m.scale.set(p.s0, p.s0, 1); p.life = 0;
      this.puffs.push(p);
    }
  }
  updatePuffs(dt: number) {
    this.shock.update(dt, this.usePost);
    let w = 0;
    for (const p of this.puffs) {
      p.life += dt; const k = Math.min(1, p.life / p.max), m = p.m, mat = m.material as THREE.SpriteMaterial, smoke = p.kind === 'smoke';
      const tur = smoke ? Math.sin(p.life * 1.6 + p.ph) * 0.2 : 0; // дым слегка «вьётся» на ветру
      m.position.x += (p.vx + tur) * dt; m.position.y += p.vy * (smoke ? 1 - 0.6 * k : 1) * dt; m.position.z += (p.vz + tur * 0.6) * dt;
      const sc = p.s0 * (1 + k * p.grow); m.scale.set(sc, sc, 1);
      mat.rotation += p.rv * dt;
      mat.opacity = p.a * Math.min(1, p.life / (smoke ? 0.8 : 0.08)) * Math.pow(1 - k, smoke ? 1.4 : 1);
      if (p.life >= p.max) { this.scene.remove(m); this.puffPool.push(p); } else this.puffs[w++] = p;
    }
    this.puffs.length = w;
    for (const w of this.waves) {
      w.t += dt; const k = w.t / 2.6;
      w.m.scale.setScalar(2 + k * w.max); (w.m.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - k);
    }
    for (const w of this.waves) if (w.t >= 2.6) { this.scene.remove(w.m); }
    this.waves = this.waves.filter(w => w.t < 2.6);
  }

  /* ---------- здания: готовность, обновление ---------- */
  onBuilt(b: Building, silent = false) {
    b.done = true; b.hp = b.maxHp; b.setProgress(1); b.doneAt = this.time;
    b.group.position.y = b.group.position.y; // без изменений
    b.builders.forEach(u => { if (u.order.type === 'build') u.order = { type: 'none' }; u.flags.building = false; });
    b.builders = [];
    this.stats.built[b.type] = (this.stats.built[b.type] ?? 0) + 1;
    if (this.flags.hl?.[b.type]) delete this.flags.hl[b.type]; // построили — подсвечивать больше не нужно
    if (b.zone !== 0 && b.def.cat === 'economy') this.stats.builtRemote++;
    if (b.type === 'pier') b.spot = this.findFishSpot(b); // место лова нужно только пристани: рынок работает где угодно
    this.recalcCaps();
    if (!silent) { this.notify(_t('{0} построено', b.def.name), 'good'); this.puff(b.x, 1.5, b.z, 'dust', 10); sfx.onBuilt(b); }
  }
  findFishSpot(b: Building) {
    let best: { x: number; z: number } | null = null, bd = 1e9;
    for (let a = 0; a < 48; a++) for (let r = 2; r < 16; r += 0.7) {
      const x = b.x + Math.cos(a / 48 * 6.283) * r, z = b.z + Math.sin(a / 48 * 6.283) * r;
      if (this.world.heightAt(x, z) < 0.0) {
        const px = lerp(x, b.x, 0.12), pz = lerp(z, b.z, 0.12);
        // точка у кромки воды
        for (let k = 0; k < 14; k++) { const qx = lerp(x, b.x, k / 14), qz = lerp(z, b.z, k / 14); if (this.world.heightAt(qx, qz) > 0.25) { if (r + k < bd && !this.blockedFor(qx, qz, false)) { bd = r; best = { x: qx, z: qz }; } break; } }
        void px; void pz; break;
      }
    }
    return best;
  }
  updateBuilding(b: Building, dt: number) {
    if (b.dead) return;
    b.animScaffold(dt);
    if (b.builders.length) b.builders = b.builders.filter(u => !u.dead && u.order.target === b); // пустой список не пересоздаём на каждом шаге
    if (!b.done && b.type === 'tradepier') { siteTick(this, b); b.bar.visible = true; setBar(b.bar, b.progress, 'prog'); return; } // стройка вручную: прогресс — доля привезённых ресурсов
    if (!b.done) {
      const active = b.builders.filter(u => u.flags.building).length;
      if (active > 0) {
        b.setProgress(Math.min(1, b.progress + (dt / b.def.time) * Math.pow(Math.min(active, 3), 0.85)));
        if (Math.random() < dt * 2) this.puff(b.x + (Math.random() - 0.5) * b.w * CS * 0.8, 0.5, b.z + (Math.random() - 0.5) * b.h * CS * 0.8, 'dust', 1);
        if (b.progress >= 1) this.onBuilt(b);
      }
      b.bar.visible = true; setBar(b.bar, b.progress, 'prog');
      return;
    }
    if (b.repairReq) { // ремонт идёт, пока рядом работает хотя бы один крестьянин; без него — ждёт, пока кто-то из свободных придёт
      b.repairers = b.repairers.filter(u => !u.dead && u.order.type === 'repair' && u.order.target === b);
      const act = b.repairers.filter(u => u.flags.repairing).length;
      if (act > 0) {
        b.hp = Math.min(b.maxHp, b.hp + (b.maxHp / (b.def.time * 1.3)) * Math.pow(Math.min(act, 3), 0.85) * dt);
        if (Math.random() < dt * 2.5) this.puff(b.x + (Math.random() - 0.5) * b.w * CS * 0.8, 0.8 + Math.random(), b.z + (Math.random() - 0.5) * b.h * CS * 0.8, 'dust', 1);
      }
      if (b.hp >= b.maxHp - 0.01) {
        b.hp = b.maxHp; b.repairReq = false;
        for (const u of b.repairers) { u.order = { type: 'none' }; u.flags.repairing = false; }
        b.repairers = [];
        this.puff(b.x, 2, b.z, 'gold', 8); this.notify(_t('{0} отремонтировано', b.def.name), 'good'); this.emit();
      }
    }
    if (b.queue.length) {
      const q = b.queue[0];
      q.t = Math.min(q.total, q.t + dt);
      if (q.t >= q.total) {
        const v = this.units.filter(u => !u.dead && u.team === 'player' && u.kind === 'villager' && u.prof === 'free' && !this.isCapturer(u)).sort((a, c) => dist(a.x, a.z, b.x, b.z) - dist(c.x, c.z, b.x, b.z))[0];
        if (v) {
          v.setKind(q.kind); v.prof = 'warrior'; v.carry = null; this.applyTechsTo(v); v.hp = v.maxHp;
          v.order = { type: 'none' }; v.ws = 'seek';
          orderMove(this, v, b.door.x + (Math.random() - 0.5) * 3, b.door.z + 1 + Math.random() * 2);
          this.stats.trained++; this.notify(v.female ? _t('{0} — {1} — готова к бою', v.name, v.title.toLowerCase()) : _t('{0} — {1} — готов к бою', v.name, v.title.toLowerCase()), 'good');
          b.queue.shift(); this.puff(v.x, 1.5, v.z, 'gold', 6); sfx.onTrained(v);
        } else { b.stallMsg = _t('Нет свободных жителей'); }
      } else b.stallMsg = '';
    }
    if (b.research) {
      b.research.t += dt;
      if (b.research.t >= b.research.total) {
        const t = TECHS.find(x => x.id === b.research!.id)!;
        this.techs.add(t.id); this.notify(_t('Изучено: {0}', t.name), 'good'); b.research = null; this.applyTechsAll();
        this.puff(b.x, 3, b.z, 'gold', 14); sfx.onTech();
      }
    }
    if (b.type === 'townhall') { // градница стреляет со своей башни, как и раньше: без часового, по всему радиусу
      b.cd -= dt;
      if (b.cd <= 0) {
        let best: Unit | null = null, bd = TOWER_RANGE * TOWER_RANGE;
        for (const u of this.units) { if (u.dead || !this.isFoe(u)) continue; const d = (u.x - b.x) ** 2 + (u.z - b.z) ** 2; if (d < bd) { bd = d; best = u; } }
        if (best) { this.shoot(b, best, 9 * (this.techs.has('weapons') ? 1.2 : 1), b.x + b.shootFrom[0], b.group.position.y + b.shootFrom[1], b.z + b.shootFrom[2]); b.cd = 1.5; }
        else b.cd = 0.4;
      }
    } else if (b.def.tower) this.updateTower(b, dt);
    if (b.buff > 0) b.buff -= dt;
    if (b.hp < b.maxHp && b.hp > 0 && !b.burning) b.hp = Math.min(b.maxHp, b.hp + dt * 0.8);
    b.smokeT -= dt;
    if (b.smokeT <= 0 && b.smokeAt.length) {
      const night = 1 - this.lightLevel, cold = this.season === 3 || night > 0.5;
      b.smokeT = cold ? 0.4 : 0.85;
      if (b.type === 'townhall' || b.workers.length > 0 || b.type === 'hut' || cold) for (const p of b.smokeAt) this.puff(b.x + p[0], b.group.position.y + p[1], b.z + p[2], 'smoke', 1);
    }
    b.bar.visible = b.selected || b.hp < b.maxHp * 0.99;
    if (b.bar.visible) setBar(b.bar, b.hp / b.maxHp);
  }

  /* ---------- какие постройки открыты: сначала шесть основных, остальные открывает сюжет (story.ts → unlockBuilding); закрытые видны в меню серыми ---------- */
  /** районы, где дичь восстанавливается сама: [район, сколько зверей держится, раз в сколько секунд появляется новый] */
  respawnPlan(): [number, number, number][] {
    if (this.tut || MAPCFG.sandbox) return [];
    if (MAPCFG.tutorial) return this.flags.s1Open ? [[2, 3, 100], [3, 3, 100], [4, 3, 100], [7, 3, 100], [8, 3, 100]] : [];
    return [[0, 3, 60], [2, 6, 90], [6, 3, 90]];
  }
  isUnlocked(id: string): boolean {
    return !!MAPCFG.sandbox || BASE_BUILDINGS.includes(id) || !!this.flags.unlock?.[id] || (this.sid === 's1' && id === 'market') || ((id === 'barracks' || id === 'tower') && (this.stats.built[id] ?? 0) > 0); // песочница: открыто всё
  }
  /** Постройки «только одна на град» (рынок): если уже есть (или строится) — текст отказа, иначе null */
  uniqueMsg(id: string): string | null {
    const d = BDEFS[id];
    return d?.unique && this.buildings.some(b => b.type === id && !b.dead) ? _t('«{0}» уже есть — второй строить нельзя', d.name) : null;
  }
  /** постройка только что открыта сюжетом и ещё не «замечена» игроком: в меню строительства она подсвечена (flags.hl) */
  /** Воины возвращаются к мирной жизни: человек остаётся в поселении (место в жилье и еда те же), но откладывает оружие и становится свободным крестьянином */
  disbandToPeasants(list: Unit[]): number {
    if (this.tut) return 0;
    let n = 0;
    for (const u of list) {
      if (u.dead || !u.isSoldier) continue;
      u.prof = 'free'; u.setKind('villager');
      u.carry = null; u.target = null; u.job = null; u.order = { type: 'none' }; u.ws = 'seek'; u.stance = 'aggr'; u.state = 'idle';
      this.applyTechsTo(u); u.hp = Math.min(u.hp, u.maxHp);
      this.puff(u.x, 1.5, u.z, 'heal', 6); n++;
    }
    if (n) { this.notify(n === 1 ? _t('Воин сложил оружие и снова стал крестьянином') : _t('Воины сложили оружие и стали крестьянами: {0}', n), 'info'); sfx.onCommand(list.filter(u => !u.dead), 'move'); this.emit(); }
    return n;
  }
  isHighlighted(id: string): boolean { return !!this.flags.hl?.[id] && this.isUnlocked(id); }
  /** игрок заметил подсвеченную постройку (нажал на неё) — подсветка гаснет */
  seeBuilding(id: string) { if (this.flags.hl?.[id]) { delete this.flags.hl[id]; this.emit(); } }
  get hasHighlight(): boolean { return !!this.flags.hl && Object.keys(this.flags.hl).some(id => this.isUnlocked(id)); }

  /* ---------- ремонт: нужен свободный крестьянин — он приходит к зданию и чинит его не мгновенно ---------- */
  repairCost(b: Building): Cost {
    const frac = 1 - b.hp / b.maxHp, c: Cost = {};
    for (const [k, v] of Object.entries(b.def.cost)) c[k as Res] = Math.ceil((v as number) * frac * 0.5);
    if (Object.values(c).every(v => !v)) c.wood = 1;
    return c;
  }
  /** Заказать ремонт. Возвращает текст ошибки или null. Ресурсы списываются сразу, здание чинится, пока рядом работает крестьянин. */
  requestRepair(b: Building): string | null {
    if (!b.done || b.dead) return _t('Здание ещё не достроено');
    if (b.burning) return _t('Сначала потушите пожар');
    if (b.repairReq) return _t('Ремонт уже идёт');
    if (b.hp >= b.maxHp * 0.99) return _t('Здание целое');
    const cost = this.repairCost(b);
    if (!this.canAfford(cost)) return _t('Не хватает ресурсов для ремонта');
    const v = this.units.filter(u => !u.dead && u.team === 'player' && u.kind === 'villager' && u.prof === 'free' && !this.isCapturer(u)).sort((a, c) => dist(a.x, a.z, b.x, b.z) - dist(c.x, c.z, b.x, b.z))[0];
    if (!v) return _t('Нет свободных крестьян: освободите работника — он придёт чинить');
    this.pay(cost, 'repair'); b.repairReq = true;
    v.order = { type: 'repair', target: b }; v.path = []; v.flags.building = false; v.flags.fleeing = false; v.ws = 'seek';
    this.notify(_t('{0} идёт чинить «{1}»', v.name, b.def.name), 'info');
    return null;
  }

  /* ---------- работники ---------- */
  assign(u: Unit, b: Building) {
    if (!b.done || b.dead || !b.def.prof || b.workers.length >= b.slots || u.kind !== 'villager' || u.dead) return false;
    if (b.type === 'pier' && !b.spot) { this.notify(_t('У этой пристани нет доступа к воде'), 'warn'); return false; }
    if (this.isCapturer(u)) { this.notify(_t('Поселенец занят захватом земли — сначала отмените захват'), 'warn'); return false; }
    this.unassign(u);
    u.job = b; b.workers.push(u); u.setProf(b.def.prof);
    u.ws = 'seek'; u.wt = 0; u.carry = null; u.order = { type: 'none' }; u.target = null; u.path = [];
    if (u.carry === null) { /* ok */ }
    this.applyTechsTo(u);
    this.puff(u.x, 1.6, u.z, 'gold', 4);
    return true;
  }
  unassign(u: Unit, silent = false) {
    if (u.flags.inTower) { u.flags.inTower = null; u.flags.sentryTry = 0; u.group.visible = true; } // покинул башню — снова на виду
    if (u.job) { u.job.workers = u.job.workers.filter(w => w !== u); u.job = null; }
    if (u.prof !== 'free' && u.kind === 'villager') { if (!silent) u.setProf('free'); }
    u.carry = null; if (u.parts) { const c = u.parts.carry; if (c) c.children.forEach(x => (x.visible = false)); }
    u.ws = 'seek';
    if (u.kind === 'villager') this.applyTechsTo(u);
  }
  profBuilding(prof: ProfId): string[] { return Object.values(BDEFS).filter(b => b.prof === prof).map(b => b.id); }
  setProfession(u: Unit, prof: ProfId) {
    if (u.kind !== 'villager') return _t('Это воин');
    if (prof === 'free') { this.unassign(u); orderMove(this, u, this.townhall.door.x + Math.random() * 4 - 2, this.townhall.door.z + 2); return null; }
    const cands = this.buildings.filter(b => b.done && b.def.prof === prof && b.workers.length < b.slots).sort((a, c) => dist(a.x, a.z, u.x, u.z) - dist(c.x, c.z, u.x, u.z));
    if (!cands.length) {
      const any = this.buildings.some(b => b.done && b.def.prof === prof);
      return any ? _t('Во всех зданиях нет свободных мест') : _t('Нужно построить: {0}', this.profBuilding(prof).map(id => BDEFS[id].name).join(' / '));
    }
    return this.assign(u, cands[0]) ? null : _t('Не удалось назначить');
  }
  depotFor(b: Building, u: Unit): { b: Building; full: boolean } {
    let best: Building | null = null, bd = 1e9;
    for (const d of this.buildings) {
      if (!d.done || d.dead || !(d.type === 'townhall' || d.type === 'warehouse')) continue;
      if (d.zone !== b.zone && d.type !== 'townhall') continue;
      if (d.zone !== b.zone && d.type === 'townhall') continue;
      const dd = dist(u.x, u.z, d.x, d.z);
      if (dd < bd) { bd = dd; best = d; }
    }
    if (best) return { b: best, full: true };
    return { b, full: false };
  }

  /* ---------- зоны ---------- */
  /** район закрыт сюжетом «Новой земли» (скалы, роща, болото, лагерь разбойников) — пока сюжет его не откроет */
  zoneLocked(zi: number): boolean { return !MAPCFG.tutorial && !MAPCFG.sandbox && STORY_LOCKED_ZONES.includes(zi) && !this.flags.zoneOpen?.[zi]; }
  zonesOwned() { return this.zones.filter(z => z.owner === 1).length; }
  expansionLimit() { return 1 + Math.floor(this.pop / 3); }
  captureCheck(zi: number): string | null {
    const z = this.zones[zi];
    if (z.owner === 1) return _t('Уже ваша земля');
    if (this.tut) { const e = this.tut.captureGate(zi); if (e) return e; }
    if (z.capUnit) return _t('Захват уже идёт');
    if (MAPCFG.tutorial && !this.tut && !MAPCFG.sandbox && !this.flags.s1Open) return _t('Дремучий лес — пройти здесь пока нельзя. Эти земли ещё ждут своего часа.');
    if (this.zoneLocked(zi)) return _t('Путь туда пока закрыт — эти земли откроются по ходу истории');
    if (!MAPCFG.tutorial && zi === 8 && !this.flags.shrineUnlocked) return MAPCFG.sandbox ? _t('Капище запечатано завесой') : _t('Путь дальше закрыт');
    const adj = [...this.world.neighbors[zi]].some(n => this.zones[n].owner === 1) || (zi === 8 && !!this.flags.shrineOpen); // тропа к капищу открыта сюжетом
    if (!adj) return _t('Нет границы с вашими землями');
    if (z.explored < 0.12) return _t('Район не разведан — отправьте юнитов');
    if (zi === banditZoneId() && this.banditTotemAlive()) return _t('Сначала сожгите вышки и палатки разбойников');
    if (!(zi === 8 && this.flags.shrineOpen) && !(zi === banditZoneId() && this.flags.driveTalk) && this.zonesOwned() >= this.expansionLimit()) return _t('Лимит владений ({0}) — нужно больше жителей', this.expansionLimit());
    if (z.hostile > 0 && z.def.needsClear) return _t('Сначала уничтожьте врагов в районе');
    if (zi === leshyZoneId() && this.units.some(u => u.kind === 'leshy' && !u.dead) && !['friendly', 'dead'].includes(this.flags.leshy)) return _t('Хозяин Рощи не позволит: заключите договор или победите его');
    if (this.res.silver < z.def.cost) return _t('Нужно серебра: {0}', z.def.cost);
    if (!this.units.some(u => !u.dead && u.team === 'player' && u.kind === 'villager' && u.prof === 'free' && !this.isCapturer(u))) return _t('Нужен свободный крестьянин (поселенец)');
    return null;
  }
  /** тотем разбойников ещё стоит */
  banditTotemAlive() { return campStanding(this) || this.units.some(u => u.kind === 'totem' && !u.dead); }
  zonePoint(zi: number) {
    const d = ZONES[zi];
    const c = this.world.zoneCells[zi]; let best = c[0], bd = 1e9;
    for (const i of c) { const x = ((i % GW) + 0.5) * CS, z = (((i / GW) | 0) + 0.5) * CS; const dd = dist(x, z, d.cx, d.cz); if (dd < bd && this.cellPassable(i % GW, (i / GW) | 0, false)) { bd = dd; best = i; } }
    return { x: ((best % GW) + 0.5) * CS, z: (((best / GW) | 0) + 0.5) * CS };
  }
  /** Где поселенец стоит во время захвата. В обучении — слева от идола (чтобы не стоять внутри него); fx/fz — точка самого идола, на неё он смотрит. */
  captureStand(zi: number) {
    const p = this.zonePoint(zi);
    if (!this.tut) return { x: p.x, z: p.z, fx: p.x, fz: p.z };
    const yaw = this.cam.ty, lx = -Math.cos(yaw), lz = Math.sin(yaw); // «влево» на экране при текущем повороте камеры
    for (const k of [1.55, 1.35, 1.8, 1.15]) { // идол стоит совсем рядом с мастером (раньше — в 2.3 ед.)
      const x = p.x + lx * k, z = p.z + lz * k;
      if (!this.blockedFor(x, z, false) && this.world.heightAt(x, z) > 0.3) return { x, z, fx: p.x, fz: p.z };
    }
    return { x: p.x, z: p.z, fx: p.x, fz: p.z };
  }
  startCapture(zi: number) {
    const err = this.captureCheck(zi);
    if (err) { this.notify(err, 'warn'); return false; }
    const z = this.zones[zi];
    const p = this.zonePoint(zi);
    const u = this.units.filter(u => !u.dead && u.team === 'player' && u.kind === 'villager' && u.prof === 'free' && !this.isCapturer(u)).sort((a, c) => dist(a.x, a.z, p.x, p.z) - dist(c.x, c.z, p.x, p.z))[0];
    this.addRes('silver', -z.def.cost, undefined, undefined, 'capture');
    z.capUnit = u; z.capT = 0;
    const st = this.captureStand(zi);
    u.order = { type: 'capture', zone: zi, x: st.x, z: st.z, fx: st.fx, fz: st.fz }; u.ws = 'go';
    orderMove(this, u, st.x, st.z, true);
    this.notify(_t('Поселенец отправлен занять «{0}»', z.def.name), 'info');
    return true;
  }
  /** поселенец уже занят захватом какой-либо земли */
  isCapturer(u: Unit) { return this.zones.some(z => z.capUnit === u); }
  /** Отмена захвата (пока идёт): поселенец освобождается, серебро возвращается — полностью, если он ещё не начал занимать землю, иначе наполовину. */
  cancelCapture(zi: number) {
    const z = this.zones[zi]; if (!z || !z.capUnit) return;
    const u = z.capUnit, fresh = z.capT < 0.02;
    z.capUnit = null; z.capT = 0;
    if (!u.dead) { u.flags.capturing = false; u.order = { type: 'none' }; u.path = []; u.state = 'idle'; u.ws = 'seek'; }
    this.refund({ silver: z.def.cost }, fresh ? 1 : 0.5);
    this.notify(_t('Захват «{0}» отменён{1}', z.def.name, fresh ? '' : _t(' (возвращена половина серебра)')), 'info');
    this.emit();
  }
  /** Отмена стройки: здание убирается, ресурсы возвращаются (полностью, если стройка не начиналась; иначе 75% от неизрасходованной доли). */
  cancelBuild(b: Building) {
    if (b.done || b.dead || this.tut) return; // в обучении стройку не отменить
    const frac = b.progress < 0.01 ? 1 : 0.75 * (1 - b.progress);
    for (const u of b.builders) { u.flags.building = false; u.path = []; u.state = 'idle'; if (u.flags.lastBuild === b) u.flags.lastBuild = null; }
    this.refund(b.def.cost, frac);
    const nm = b.def.name;
    this.destroyBuilding(b, true);
    this.notify(_t('Строительство «{0}» отменено', nm), 'info');
    this.emit();
  }
  /** Метка захваченной земли: идол Велеса (idol-veles.glb). Пока файл не загружен — прежний флаг (userData.fallback), он сам заменится идолом. */
  makeBanner(x: number, zz: number, grow: boolean): THREE.Group {
    let b = makeVelesIdol(IDOL_H);
    if (!b) {
      b = new THREE.Group(); add(b, cylG(0.1, 0.12, 6, 6), M.dark, 0, 3, 0); add(b, boxG(1.8, 1.2, 0.06), M.cloth, 1.0, 5.2, 0); add(b, cylG(0.34, 0.34, 0.07, 10), M.gold, 1.0, 5.2, 0.04).rotation.x = Math.PI / 2;
      b.userData.fallback = true; b.userData.full = 0.5; // запасной флаг — вдвое меньше прежнего, как и идол
    }
    b.position.set(x, this.world.heightAt(x, zz), zz); b.scale.setScalar(grow ? 0.01 : (b.userData.full ?? 1)); this.scene.add(b);
    return b;
  }
  finishCapture(zi: number) {
    const z = this.zones[zi]; z.owner = 1; z.capUnit = null; z.ownBlend = 0.01;
    this.stats.captured++;
    const p = this.zonePoint(zi);
    this.shock.add(p.x, this.world.heightAt(p.x, p.z), p.z, 26, 3.6); // тонкая волна-искажение вместо прежнего толстого кольца
    if (!z.banner) z.banner = this.makeBanner(p.x, p.z, true);
    this.puff(p.x, 2, p.z, 'gold', 20);
    this.notify(_t('Территория «{0}» теперь под вашей властью!', z.def.name), 'good', true);
    sfx.onCapture();
  }

  /* ---------- туман войны ---------- */
  cellVisible(x: number, z: number) { return this.world.fog.visible[clamp(Math.floor(z / CS), 0, GH - 1) * GW + clamp(Math.floor(x / CS), 0, GW - 1)] === 1; }
  cellExplored(x: number, z: number) { return this.world.fog.explored[clamp(Math.floor(z / CS), 0, GH - 1) * GW + clamp(Math.floor(x / CS), 0, GW - 1)] === 1; }
  updateFog(force = false) {
    const f = this.world.fog;
    if (MAPCFG.tutorial && !MAPCFG.sandbox && !this.flags.s1Open) { // в обучении (и в Первом Граде, пока окрестные леса не открыты — game/s1lands.ts) открыты только побережье (район 0) и поляна с местом под Град (район 1); всё остальное — в тумане
      const zg = this.world.zoneGrid;
      for (let i = 0; i < zg.length; i++) { const open = zg[i] <= 1 ? 1 : 0; f.visible[i] = open; f.explored[i] = open; }
      f.refresh(force);
      this.zones.forEach((z, i) => { z.explored = i <= 1 ? 1 : 0; });
      for (const u of this.units) u.group.visible = u.team === 'player' ? !u.flags.inTower && !u.flags.cutHidden : this.cellVisible(u.x, u.z); // враги и павшие видны только на открытой земле: шайка выходит из тумана
      return;
    }
    f.visible.fill(0);
    const rev = (x: number, z: number, r: number) => {
      const cx = Math.floor(x / CS), cz = Math.floor(z / CS), n = Math.ceil(r / CS);
      for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
        const X = cx + i, Z = cz + j; if (X < 0 || Z < 0 || X >= GW || Z >= GH) continue;
        if ((i * i + j * j) * CS * CS <= r * r) { const k = Z * GW + X; f.visible[k] = 1; f.explored[k] = 1; }
      }
    };
    for (const u of this.units) if (!u.dead && u.team === 'player') rev(u.x, u.z, u.def.vision);
    for (const b of this.buildings) if (!b.dead && b.def.vision && (b.done || true)) rev(b.x, b.z, b.def.vision! * (b.level > 1 ? 1.15 : 1));
    for (const e of this.fogExtra) rev(e.x, e.z, e.r); // кат-сцена: место действия видно целиком
    for (const z of this.zones) if (z.owner === 1 && force) { /* территории не открываются сами */ }
    f.refresh(force);
    // доли разведки
    const cnt = ZONES.map(() => 0);
    for (let i = 0; i < GW * GH; i++) if (f.explored[i]) cnt[this.world.zoneGrid[i]]++;
    this.zones.forEach((z, i) => { z.explored = cnt[i] / Math.max(1, this.world.zoneCells[i].length); });
    // видимость нейтральных/вражеских юнитов
    for (const u of this.units) {
      if (u.team === 'player') { u.group.visible = !u.flags.inTower && !u.flags.cutHidden; continue; } // часовой на посту скрыт внутри башни
      const vis = this.cellVisible(u.x, u.z);
      u.group.visible = vis || u.dead && vis;
      if (vis && !this.flags['seen_' + u.kind]) { this.flags['seen_' + u.kind] = true; }
    }
  }

  /* ---------- центр камеры ---------- */
  centerOn(x: number, z: number, instant = false) {
    this.cam.tx = x; this.cam.tz = z;
    if (instant) { this.cam.x = x; this.cam.z = z; this.cam.gy = NaN; }
  }
  /** мгновенно поставить камеру в её целевое положение (без плавного подъезда) */
  snapCamera() { const c = this.cam; c.x = c.tx; c.z = c.tz; c.dist = c.td; c.yaw = c.ty; c.pitch = c.tp; c.gy = NaN; }
  /** Опорная высота земли под камерой. Голый heightAt() в одной точке — билинейная сетка 1×1 с шумом (и обрезкой у воды): излом высоты
      приходится на каждую клетку, а при прокрутке WASD камера проходит ~30 клеток в секунду. Камера, привязанная к такой высоте, повторяла
      каждый излом и «тряслась» по вертикали (рывок кадра до 10–20 px). Поэтому берём среднее по двум кольцам точек вокруг цели —
      шум и изломы сетки гасятся, остаётся только общий уклон местности. */
  private camGround(x: number, z: number, dist: number) {
    const w = this.world, r = clamp(dist * 0.14, 2.5, 10);
    let s = Math.max(0.3, w.heightAt(x, z)) * 2, n = 2;
    for (let i = 0; i < 8; i++) {
      const a = i * (Math.PI / 4), ca = Math.cos(a), sa = Math.sin(a);
      s += Math.max(0.3, w.heightAt(x + ca * r * 0.5, z + sa * r * 0.5));
      s += Math.max(0.3, w.heightAt(x + ca * r, z + sa * r));
      n += 2;
    }
    return s / n;
  }
  updateCamera(dt: number) {
    const c = this.cam;
    // экспоненциальное сглаживание: ход камеры не зависит от частоты кадров (линейное dt*9 при неровном dt давало неравномерный «подъезд»)
    const k = 1 - Math.exp(-Math.min(dt, 0.1) * 10);
    c.td = clamp(c.td, CAM_MIN_DIST, CAM_MAX_DIST);
    c.x += (c.tx - c.x) * k; c.z += (c.tz - c.z) * k;
    c.dist += (c.td - c.dist) * k; c.yaw += (c.ty - c.yaw) * k; c.pitch += (c.tp - c.pitch) * k;
    /* Экспоненциальное сглаживание само не доходит до цели: «хвост» тянулся больше секунды, и всё это время камера считалась движущейся —
       сдвигалась сетка карты теней, лес пересчитывал видимость, отражение воды шло каждый кадр. Когда остаток меньше доли пикселя — прижимаем к цели. */
    if (Math.abs(c.tx - c.x) < 0.004 && Math.abs(c.tz - c.z) < 0.004) { c.x = c.tx; c.z = c.tz; }
    if (Math.abs(c.td - c.dist) < 0.0015 * c.td) c.dist = c.td;
    if (Math.abs(c.ty - c.yaw) < 0.00012) c.yaw = c.ty;
    if (Math.abs(c.tp - c.pitch) < 0.00012) c.pitch = c.tp;
    const cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
    // высота камеры: усреднённая по области земля + дополнительное сглаживание по времени (мягче, чем движение по x/z)
    const gTarget = this.camGround(c.x, c.z, c.dist);
    if (!Number.isFinite(c.gy)) c.gy = gTarget;
    else {
      c.gy += (gTarget - c.gy) * (1 - Math.exp(-Math.min(dt, 0.1) * 8));
      if (Math.abs(gTarget - c.gy) < 0.005) c.gy = gTarget; // «хвост» сглаживания не тянем — иначе камера ещё секунду считалась бы движущейся (лес, тени, отражения — см. выше)
    }
    const gy = c.gy;
    this.camera.position.set(c.x + Math.sin(c.yaw) * cp * c.dist, gy + sp * c.dist, c.z + Math.cos(c.yaw) * cp * c.dist);
    // Землетрясение (заставки обучения): трясётся сама земля — весь кадр сдвигается разом (и камера, и точка обзора),
    // толчки идут сериями: плавная качка вдоль земли, резкие рывки, вертикальные подскоки и лёгкий крен.
    let qx = 0, qy = 0, qz = 0, qroll = 0;
    if (this.shake > 0.001) {
      const t = performance.now() / 1000, a = this.shake;
      const burst = 0.55 + 0.45 * Math.max(0, Math.sin(t * 2.3) * Math.sin(t * 3.7 + 1.0) + 0.25); // серии толчков: то сильнее, то тише
      const hi = Math.sin(t * 31.0) * Math.sin(t * 7.9 + 0.5);                                      // мелкая дрожь поверх (гул)
      const sway = Math.sin(t * 5.3) * 0.55 + Math.sin(t * 9.1 + 1.7) * 0.35;                       // медленная качка
      const jerk = Math.sin(t * 14.7 + 0.4) * Math.sin(t * 3.1);                                    // резкие рывки
      const k = a * 3.0 * burst;
      qx = (sway + jerk * 0.7 + hi * 0.25) * k;
      qz = (Math.sin(t * 4.1 + 2.2) * 0.5 + Math.sin(t * 11.3 + 0.9) * 0.4 + hi * 0.2) * k * 0.7;
      qy = (Math.sin(t * 19.3 + 1.1) * 0.5 + Math.sin(t * 27.7) * 0.3 + jerk * 0.5) * k * 0.45;
      qroll = (Math.sin(t * 6.7 + 0.3) * 0.6 + jerk * 0.4) * a * 0.1 * burst;
      this.camera.position.x += qx; this.camera.position.y += qy; this.camera.position.z += qz;
    }
    this.camera.lookAt(c.x + qx, gy + qy, c.z + qz);
    if (qroll) this.camera.rotateZ(qroll);
    // область карты теней подстраивается под зум: ближе камера — резче тени (карта та же, а покрывает меньше)
    const ext = clamp(c.dist * 0.85 + 10, 34, 72), sc = this.sun.shadow.camera;
    if (Math.abs(sc.right - ext) > 0.75) { sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.updateProjectionMatrix(); this.shForce = true; }
  }

  /* ---------- экономика (раз в секунду) ---------- */
  refreshCounts() {
    const units = this.units.filter(u => !u.dead && u.team === 'player');
    this.pop = units.length;
    this.military = units.filter(u => u.isSoldier).length;
    this.free = units.filter(u => u.kind === 'villager' && u.prof === 'free').length;
    this.working = units.filter(u => u.kind === 'villager' && u.prof !== 'free').length;
    return units;
  }
  /** Разбивка прихода/расхода ресурса в минуту за последние ~минуту игрового времени */
  breakdown(r: Res) {
    const n = Math.max(1, this.srcHist.length);
    const inc: Record<string, number> = {}, out: Record<string, number> = {};
    for (const h of this.srcHist) { const m = h[r]; if (!m) continue; for (const k in m) { if (m[k] >= 0) inc[k] = (inc[k] ?? 0) + m[k]; else out[k] = (out[k] ?? 0) + m[k]; } }
    for (const k in inc) inc[k] = inc[k] / n * 60;
    for (const k in out) out[k] = -out[k] / n * 60;
    return { inc, out };
  }
  /** Нет ни одного юнита — вся деревня сгинула (голод, набеги, холод). Игра встаёт на паузу, показывается окно: восстановить деревню можно только крестьянами из соседних деревень (карта земель → «Отправить людей»). */
  checkExtinct() {
    if (this.tut || MAPCFG.sandbox || !this.started || this.over || this.cut?.active || this.disposed) return;
    const alive = this.units.some(u => !u.dead && u.team === 'player');
    if (alive) { if (this.extinct) { this.extinct = false; this.emit(); } return; }
    if (this.extinct) return;
    // деревня одна (старая партия без карты) или помочь больше некому — это конец
    const helpers = this.sid ? SETTLEMENTS.filter(s => s !== this.sid && (readMeta(s)?.pop ?? 0) > 0) : [];
    if (!helpers.length) { this.finish('lose'); return; }
    this.extinct = true; this.paused = true;
    this.input?.clearSel?.();
    this.emit();
  }
  econTick() {
    const units = this.refreshCounts();
    this.checkExtinct();
    this.stats.peakPop = Math.max(this.stats.peakPop, this.pop);
    this.recalcCaps();
    // питание
    let useV = 0, useS = 0;
    for (const u of units) { const v = 0.055 * u.def.upkeep; if (u.isSoldier) useS += v; else useV += v; }
    const eatMul = this.seasonMul('eat') * (this.techs.has('thrift') ? 0.85 : 1) * (this.tut ? 0.3 : 1);
    useV *= eatMul; useS *= eatMul;
    const use = useV + useS;
    this.foodUse = use;
    this.addRes('food', -useV, undefined, undefined, 'eat_v');
    this.addRes('food', -useS, undefined, undefined, 'eat_s');
    if (this.res.food <= 0.01 && !this.tut) {
      this.starveT += 1;
      if (this.starveT === 1) this.notify(_t('Нет еды! Жители голодают!'), 'bad');
      if (this.starveT >= 14) {
        this.starveT = 0;
        // голод не щадит никого: умереть может и крестьянин, и воин, и последний житель — деревня способна сгинуть целиком
        const v = units[Math.floor(Math.random() * units.length)];
        if (v) {
          this.stats.starved++; this.killUnit(v, null, false, true);
          this.notify(v.isSoldier ? (v.female ? _t('Воин {0} умерла от голода', v.name) : _t('Воин {0} умер от голода', v.name)) : (v.female ? _t('{0} умерла от голода', v.name) : _t('{0} умер от голода', v.name)), 'bad');
        }
      }
    } else this.starveT = 0;
    // серебро: содержание дружины
    let su = 0; for (const u of units) su += u.def.silverUp * (this.techs.has('drill') && u.isSoldier ? 0.75 : 1);
    if (su > 0) this.addRes('silver', -su, undefined, undefined, 'upkeep');
    // зима: дрова
    if (this.season === 3) {
      this.addRes('wood', -0.012 * this.pop, undefined, undefined, 'fire');
      this.coldT = this.res.wood <= 0.01 ? this.coldT + 1 : 0;
      if (this.coldT === 1) this.notify(_t('Нет дров! Люди мёрзнут, добыча падает'), 'bad');
    } else this.coldT = 0;
    // рост населения
    const canGrow = !this.tut && this.pop < this.housing && this.res.food >= 15 && this.free + this.working > 0; // родиться некому, если не осталось ни одного крестьянина
    if (canGrow) {
      this.growT += this.seasonMul('grow');
      if (this.growT >= 26) {
        this.growT = 0;
        const t = this.townhall;
        const u = this.spawnUnit('villager', 'player', t.x + (Math.random() - 0.5) * 4, t.z + 6);
        this.puff(u.x, 1.5, u.z, 'heal', 8);
        this.notify(_t('{0} - новый житель готов к работе', u.name), 'good', true);
        sfx.onBirth(u);
      }
    }
    // дичь восстанавливается — МЕДЛЕННО: по одному зверю в несколько минут на район, пока их меньше нормы. Сосновый бор (район 2 «Новой земли») — раз в 90 секунд,
    // леса Первого Града (после открытия окрестных земель) — раз в 100 секунд. Зверь появляется вдали от глаз; если весь район на виду — на краю обзора, но не рядом с нашими.
    this.respawnT += 1;
    if (!this.tut && !MAPCFG.sandbox) {
      const first = MAPCFG.tutorial;
      if (!first || this.flags.s1Open) {
        const plan = this.respawnPlan();
        for (const [zi, want, every] of plan) {
          if (this.respawnT % every !== 0) continue;
          const n = this.units.filter(u => !u.dead && (u.kind === 'deer' || u.kind === 'boar') && u.zone === zi).length;
          if (n >= want) continue;
          const d = ZONES[zi];
          for (let k = 0; k < 30; k++) {
            const a = Math.random() * 6.28, r = 6 + Math.random() * 14; const x = d.cx + Math.cos(a) * r, z = d.cz + Math.sin(a) * r;
            if (this.world.heightAt(x, z) < 0.3 || this.world.zoneAt(x, z) !== zi || this.blockedFor(x, z, false)) continue;
            if (k < 15 ? this.cellVisible(x, z) : this.units.some(u => !u.dead && u.team === 'player' && dist(u.x, u.z, x, z) < 18)) continue;
            const u = this.spawnUnit(Math.random() < 0.7 ? 'deer' : 'boar', 'wild', x, z); u.home = { x: d.cx, z: d.cz }; break;
          }
        }
      }
    }
    // враги в районах
    for (const z of this.zones) z.hostile = 0;
    for (const u of this.units) if (!u.dead && (u.team === 'enemy' || (u.kind === 'bear') || (u.kind === 'leshy' && ['hostile', 'wary'].includes(this.flags.leshy)))) this.zones[u.zone].hostile++;
    // скорость производства (скользящее среднее за 20 с)
    this.hist.push({ ...this.flow }); if (this.hist.length > 20) this.hist.shift();
    for (const r of RES_LIST) { const first = this.hist[0][r.id]; void first; }
    const tot: Record<string, number> = {};
    for (const r of RES_LIST) tot[r.id] = this.hist.reduce((a, h) => a + h[r.id], 0) / this.hist.length * 60;
    for (const r of RES_LIST) this.rate[r.id] = tot[r.id];
    this.srcHist.push(this.srcFlow); if (this.srcHist.length > 60) this.srcHist.shift();
    this.ecoHist.push({ s: this.season, f: this.srcFlow, l: this.lostFlow }); if (this.ecoHist.length > 300) this.ecoHist.shift();
    this.srcFlow = {} as Record<Res, Record<string, number>>;
    this.lostFlow = {} as Record<Res, Record<string, number>>;
    for (const r of RES_LIST) this.flow[r.id] = 0;
    for (const r of RES_LIST) this.hist[this.hist.length - 1][r.id] = this.hist[this.hist.length - 1][r.id];
  }

  /* ---------- главный цикл ---------- */
  finish(r: 'win' | 'lose') {
    if (this.over) return;
    if (r === 'win') { if (this.flags.wonShown) return; this.flags.wonShown = true; if (this.sid === 's2') markS2Won(); } // победа объявляется один раз; после «Продолжить играть» экран не возвращается
    this.over = r; this.paused = true; sfx.onFinish(r === 'win'); this.emit(); }
  /* ---------- защита шага симуляции от сбоев ----------
     Исключение в одном юните / здании / подсистеме не должно останавливать остальное: сбой сюжета не гасит экономику, сломанный юнит не вешает кадр.
     Сообщения в консоль — по одному на юнита и редко на подсистему; все сбои пишутся в журнал (errors.ts), первый за сессию — аварийное сохранение. */
  private sysErr = new Map<string, number>();
  /** выполнить подсистему отдельно от остальных */
  private sys(name: string, fn: () => void) {
    try { fn(); } catch (e) {
      const n = (this.sysErr.get(name) ?? 0) + 1; this.sysErr.set(name, n);
      if (n === 1 || n % 500 === 0) console.error(`[step:${name}] сбой подсистемы (раз: ${n})`, e);
      reportGameError('system', e, name);
    }
  }
  /** updateUnit с ловушкой. flags.err — счётчик сбоев юнита: с 3-го — безопасное состояние (без пути и приказа, стоит), на 10-м — юнит выводится из симуляции */
  private safeUnit(u: Unit, dt: number) {
    if (u.flags.retired) return;
    try { updateUnit(this, u, dt); } catch (e) {
      const n = u.flags.err = (u.flags.err ?? 0) + 1;
      if (n === 1) console.error(`updateUnit: сбой у юнита #${u.id} (${u.kind})`, e); // один console.error на юнита
      reportGameError('unit', e, `#${u.id} ${u.kind}`);
      if (n >= 10) this.retireUnit(u);
      else if (n >= 3) { u.path = []; u.pi = 0; u.order = { type: 'none' }; u.state = 'idle'; u.target = null; }
    }
  }
  /** юнит выводится из симуляции: он «мёртв» для всей логики, модель убирается; из массива units его удалит обычная чистка в step */
  private retireUnit(u: Unit) {
    if (u.flags.retired) return;
    u.flags.retired = true;
    try { if (u.selected) { u.selected = false; this.input?.removeSel(u); } this.unassign(u, true); } catch { /* ссылки на сломанного юнита уже неважны */ }
    u.dead = true; u.state = 'dead'; u.hp = 0; u.path = []; u.target = null; u.order = { type: 'none' };
    try { u.bar.visible = false; this.scene.remove(u.group); u.dispose(); } catch { /* ignore */ }
    (u as any).gone = true;
    console.error(`юнит #${u.id} (${u.kind}) выведен из симуляции после повторных сбоев`);
    if (u.team === 'player') this.notify(_t('Сбой: {0} выведен из игры', u.name), 'warn', true);
  }
  /** сбой анимации одного юнита в visuals(): кадр не страдает; после серии сбоев модель юнита скрывается */
  private unitVisFail(u: Unit, e: unknown) {
    const n = u.flags.verr = (u.flags.verr ?? 0) + 1;
    if (n === 1) console.error(`visuals: сбой анимации юнита #${u.id} (${u.kind})`, e);
    reportGameError('visuals', e, `#${u.id} ${u.kind}`);
    if (n >= 10) { u.flags.vbad = true; try { u.group.visible = false; } catch { /* ignore */ } }
  }

  step(dt: number) {
    this.time += dt;
    this.econT += dt;
    const tAI = perf.t();
    this.sys('grid', () => this.sh.rebuild(this.units)); // один раз за шаг: соседи ищутся по сетке, а не перебором всех юнитов
    for (const u of this.units) this.safeUnit(u, dt);
    perf.add(S.AI, tAI);
    const tW = perf.t();
    // удаляем мёртвых после анимации (новый массив — только когда кто-то реально ушёл, а не на каждом шаге)
    this.sys('cleanup', () => {
      let anyGone = false;
      for (const u of this.units) {
        if ((u as any).gone) { anyGone = true; continue; } // выведен из симуляции (retireUnit)
        if (!u.dead) continue;
        if (!u.flags.corpse) { if (u.deadT > 4) { this.scene.remove(u.group); u.dispose(); (u as any).gone = true; anyGone = true; } }
        // «вечный» труп (обстановка обучения): после того как отрисовка уложила его в позу — выводим из общего списка юнитов: ИИ, сетка соседей, анимация и поиск целей его больше не перебирают
        else if (u.flags._posed) { this.corpses.push(u); (u as any).gone = true; anyGone = true; }
      }
      if (anyGone) this.units = this.units.filter(u => !(u as any).gone);
    });
    this.sys('buildings', () => {
      for (const b of this.buildings) {
        try { this.updateBuilding(b, dt); } catch (e) { this.sysFailKey(`building:${b.type}`, e); } // сломанная постройка не останавливает остальные
      }
    });
    this.sys('camp', () => updateCamp(this, dt));
    // при фиксированном шаге полёт стрел и факелов идёт покадрово (см. loop) — иначе они двигались бы рывками по 30 раз в секунду
    if (!opt.fixed) this.sys('projectiles', () => { this.burn.update(dt); this.updateProjectiles(dt); });
    this.sys('economy', () => { while (this.econT >= 1) { this.econT -= 1; this.econTick(); } });
    // захват зон
    this.sys('capture', () => {
      for (const z of this.zones) {
        if (z.capUnit) {
          if (z.capUnit.dead) { z.capUnit = null; z.capT = 0; this.notify(_t('Поселенец погиб — захват сорван'), 'bad'); }
          else if (z.capUnit.flags.capturing) {
            z.capT += dt / (this.tut ? 3 : 8); // в обучении захват втрое быстрее
            if (z.capT >= 1) { const u = z.capUnit; u.flags.capturing = false; u.order = { type: 'none' }; this.finishCapture(z.def.id); }
          }
        }
      }
    });
    // регенерация вне боя
    this.sys('regen', () => {
      for (const u of this.units) if (!u.dead && u.team === 'player' && u.hp < u.maxHp) {
        const nearTown = dist(u.x, u.z, this.townhall.x, this.townhall.z) < 14;
        if (u.lastHit > 6 && (u.state === 'idle' || nearTown)) u.hp = Math.min(u.maxHp, u.hp + dt * (nearTown ? 1.2 : 0.4));
      }
    });
    this.fogT -= dt;
    if (this.fogT <= 0) { this.fogT = 0.35; this.sys('fog', () => this.updateFog()); }
    this.sys('story', () => updateStory(this, dt));
    this.sys('harbor', () => updateHarbor(this, dt)); // Торговая пристань: стройка и гости (harbor.ts)
    this.sys('warehouse', () => checkWarehouse(this)); // идёт и в «Первом Граде» (там updateStory не работает: сценария нет)
    this.invT -= dt; if (this.invT <= 0) { this.invT = 0.4; this.sys('alarm', () => this.updateInvaders()); }
    perf.add(S.World, tW);
  }
  /** сбой отдельного объекта внутри подсистемы (здание): счётчик по ключу, консоль — редко */
  private sysFailKey(name: string, e: unknown) {
    const n = (this.sysErr.get(name) ?? 0) + 1; this.sysErr.set(name, n);
    if (n === 1 || n % 500 === 0) console.error(`[step:${name}] сбой (раз: ${n})`, e);
    reportGameError('system', e, name);
  }
  /** запомнить состояние юнитов перед шагом симуляции: между «до» и «после» отрисовка интерполирует положение */
  private snapshotUnits() { for (const u of this.units) { u.px = u.x; u.py = u.y; u.pz = u.z; u.pr = u.rot; } }

  /* ---------- нападение: враги на землях игрока ---------- */
  /** враги (и разъярённые звери), которые сейчас находятся на территории игрока; пока список не пуст — идёт нападение */
  invaders: Unit[] = []; invaderText = ''; invT = 0; invFocus = 0; towerAlertAt = -1e9;
  /** интерфейс скрыт (клавиша U / кнопка в верхней панели): остаётся только мир и маленькая кнопка «показать» */
  uiHidden = false;
  /** окно «Поселение» (обзор) открыто: показывается по клику на сезон в верхнем углу, пока ничего не выбрано */
  overviewOpen = false;
  toggleUi() { this.uiHidden = !this.uiHidden; this.emit(); }
  isInvader(u: Unit) {
    if (u.dead) return false;
    const hostile = u.team === 'enemy' || (u.team === 'wild' && !!u.flags.hostile);
    return hostile && !u.flags.scripted && this.zones[u.zone]?.owner === 1; // «постановочные» разбойники кат-сцены тревоги не поднимают
  }
  /** противник для башни и градницы: враждебная команда либо спровоцированный зверь, готовый драться.
   *  Постановочные разбойники игровой кат-сцены (flags.cutscene — см. cutscene.ts) не цель: пока идёт сцена, градница и башни по ним не стреляют. */
  isFoe(u: Unit) { return !u.flags.cutscene && (u.team === 'enemy' || (u.team === 'wild' && !!u.provoked && u.def.dmg > 0 && !!u.flags.hostile)); }
  /** наша ли земля в точке (район, которым владеет игрок) */
  ownedAt(x: number, z: number) { return this.zones[this.world.zoneAt(x, z)].owner === 1; }
  /** Достанет ли башня до точки: свою землю — на весь радиус; за границей района — только узкая полоса (TOWER_OUT ед. после последней нашей точки на линии выстрела). */
  towerReach(b: Building, x: number, z: number) {
    const dx = x - b.x, dz = z - b.z, d = Math.hypot(dx, dz);
    if (d > TOWER_RANGE) return false;
    if (this.ownedAt(x, z)) return true;
    const n = Math.max(1, Math.ceil(d));
    for (let i = n - 1; i >= 0; i--) { const t = i / n; if (this.ownedAt(b.x + dx * t, b.z + dz * t)) return d * (1 - t) <= TOWER_OUT; }
    return false;
  }
  /** подпись для группы врагов: «Разбойники ×5 · Волки ×3» */
  groupText(list: Unit[]) {
    const GROUP: Record<string, [string, string, string]> = {
      bandit: ['b', _t('Разбойник'), _t('Разбойники')], banditarcher: ['b', _t('Разбойник'), _t('Разбойники')], ataman: ['b', _t('Разбойник'), _t('Разбойники')],
      wolf: ['w', _t('Волк'), _t('Волки')], bear: ['r', _t('Медведь'), _t('Медведи')], boar: ['p', _t('Кабан'), _t('Кабаны')], leshy: ['l', _t('Хозяин Рощи'), _t('Хозяева Рощи')],
    };
    const cnt = new Map<string, { n: number; one: string; many: string }>();
    for (const u of list) {
      const gr = GROUP[u.kind] ?? ['x', _t('Враг'), _t('Враги')];
      const c = cnt.get(gr[0]) ?? { n: 0, one: gr[1], many: gr[2] }; c.n++; cnt.set(gr[0], c);
    }
    return [...cnt.values()].map(c => (c.n === 1 ? c.one : `${c.many} ×${c.n}`)).join(' · ');
  }
  /** Дозорная башня: 1) предупреждает о врагах поблизости (даже без часового); 2) стреляет из лука ТОЛЬКО если на посту часовой. */
  updateTower(b: Building, dt: number) {
    const vis = (b.def.vision ?? 24) * (b.level > 1 ? 1.15 : 1);
    // --- осмотр окрестностей: раз в ~0.7 с
    b.watchT -= dt;
    if (b.watchT <= 0) {
      b.watchT = 0.7;
      const near = this.units.filter(u => !u.dead && this.isFoe(u) && (u.x - b.x) ** 2 + (u.z - b.z) ** 2 < vis * vis);
      if (near.length) {
        b.calmFor = 0;
        const again = b.alarmOn && this.time - b.alarmAt > 60; // враги задержались — напоминаем раз в минуту
        if ((!b.alarmOn || again) && this.started && this.time - this.towerAlertAt > 4) {
          b.alarmOn = true; b.alarmAt = this.time; this.towerAlertAt = this.time;
          let cx = 0, cz = 0; for (const u of near) { cx += u.x; cz += u.z; }
          const manned = b.workers.some(w => onPost(w, b));
          this.notify(_t('Дозорная башня: {0} рядом!{1}', this.groupText(near), manned ? '' : _t(' В башне нет часового — она не стреляет.')), 'bad', false, { x: cx / near.length, z: cz / near.length });
        } else b.alarmOn = true;
      } else if (b.alarmOn && (b.calmFor += 0.7) > 10) b.alarmOn = false;
    }
    // --- стрельба: только с часовым на посту
    let guards = 0; for (const w of b.workers) if (onPost(w, b)) guards++; // без filter(): не создаём массив на каждом шаге
    b.cd -= dt;
    if (b.cd > 0) return;
    if (!guards) { b.cd = 0.5; return; }
    let best: Unit | null = null, bd = TOWER_RANGE * TOWER_RANGE;
    for (const u of this.units) {
      if (u.dead || !this.isFoe(u)) continue;
      const d = (u.x - b.x) ** 2 + (u.z - b.z) ** 2; if (d >= bd) continue;
      if (!this.towerReach(b, u.x, u.z)) continue;
      bd = d; best = u;
    }
    if (best) { this.shoot(b, best, 9 * (this.techs.has('weapons') ? 1.2 : 1), b.x + b.shootFrom[0], b.group.position.y + b.shootFrom[1], b.z + b.shootFrom[2]); b.cd = 1.5 / (1 + 0.5 * (Math.min(guards, 3) - 1)); }
    else b.cd = 0.4;
  }

  /* ---------- где могут появляться налётчики ---------- */
  /** Налётчики (разбойники, волки набега) НИКОГДА не появляются на нашей земле, на воде и в районах, о которых у игрока ещё нет ни клочка карты. */
  raidSpawnOk(x: number, z: number) {
    if (x < 3 || z < 3 || x > GW * CS - 3 || z > GH * CS - 3) return false;
    const ci = Math.floor(z / CS) * GW + Math.floor(x / CS);
    if (!this.world.landGrid[ci] || this.world.heightAt(x, z) < 0.4) return false;
    const zi = this.world.zoneGrid[ci], zs = this.zones[zi];
    if (zi === 8 && !this.flags.shrineUnlocked) return false; // запечатанное капище
    return zs.owner !== 1 && zs.explored > 0 && !this.blockedFor(x, z, true);
  }
  /** Точка появления группы у (cx, cz) в радиусе r. Если там нельзя (земля ваша или неразведана) — ближайшая допустимая точка карты
   *  (по возможности вне поля зрения, не ближе away.d от away). null — допустимых мест сейчас нет вообще (налёт откладывается). */
  raidSpawnPoint(cx: number, cz: number, r: number, away?: { x: number; z: number; d: number }): { x: number; z: number } | null {
    const okp = (x: number, z: number) => this.raidSpawnOk(x, z) && (!away || dist(x, z, away.x, away.z) >= away.d);
    for (let k = 0; k < 40; k++) {
      const a = Math.random() * 6.283, rr = r * (0.5 + Math.random() * 0.5);
      const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
      if (okp(x, z)) return { x, z };
    }
    const cand: { x: number; z: number; d: number }[] = [];
    for (let zi = 0; zi < this.zones.length; zi++) {
      const zs = this.zones[zi]; if (zs.owner === 1 || zs.explored <= 0) continue;
      for (const i of this.world.zoneCells[zi]) {
        const x = ((i % GW) + 0.5) * CS, z = (Math.floor(i / GW) + 0.5) * CS;
        if (okp(x, z)) cand.push({ x, z, d: (x - cx) ** 2 + (z - cz) ** 2 });
      }
    }
    cand.sort((a, c) => a.d - c.d);
    const near = cand.slice(0, 24), hid = near.filter(c => !this.cellVisible(c.x, c.z)), pool = hid.length ? hid : near;
    return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
  }

  /** «Сигнальный огонь» изучен и есть хотя бы одна готовая дозорная башня, на которой он горит */
  beaconReady = false;
  /** огонь на башнях зажжён: враги на нашей земле, а сигнал работает */
  get beaconLit() { return this.beaconReady && this.invaders.length > 0; }
  updateInvaders() {
    const list = this.units.filter(u => this.isInvader(u));
    const text = this.groupText(list);
    const changed = list.length !== this.invaders.length || text !== this.invaderText;
    this.beaconReady = this.techs.has('beacon') && this.buildings.some(b => b.type === 'tower' && b.done && !b.dead);
    const fresh = list.length > 0 && (this.invaders.length === 0 || list.length >= this.invaders.length + 3);
    // рог тревоги: враги впервые вступили на нашу землю (или подошла новая волна)
    if (this.started && fresh) sfx.onAlarm();
    // сигнальный огонь: башни зажигают огонь, воины на наших землях спешат к врагам
    if (this.started && fresh && this.beaconReady) {
      const rally = this.units.filter(u => !u.dead && u.team === 'player' && u.isSoldier && u.stance !== 'hold' && u.order.type === 'none' && this.zones[u.zone]?.owner === 1).length;
      let cx = 0, cz = 0; for (const u of list) { cx += u.x; cz += u.z; }
      this.notify(rally ? _t('Сигнальный огонь! Воины ({0}) спешат на защиту', rally) : _t('Сигнальный огонь зажжён!'), 'warn', false, { x: cx / list.length, z: cz / list.length });
    }
    this.invaders = list; this.invaderText = text;
    if (!list.length) this.invFocus = 0;
    if (changed) this.emit();
  }
  /** Клик по красному уведомлению: камера уходит к врагам на нашей земле (повторные клики — к следующей группе, если врагов несколько мест) */
  focusInvaders() {
    this.updateInvaders();
    const list = this.invaders; if (!list.length) return;
    // группы по близости (одиночная связь, 14 ед.): самая многочисленная — первой
    const groups: Unit[][] = [];
    for (const u of list) {
      const hit = groups.filter(gr => gr.some(o => dist(o.x, o.z, u.x, u.z) < 14));
      if (!hit.length) groups.push([u]);
      else { hit[0].push(u); for (let i = 1; i < hit.length; i++) { hit[0].push(...hit[i]); groups.splice(groups.indexOf(hit[i]), 1); } }
    }
    groups.sort((a, b) => b.length - a.length);
    const gr = groups[this.invFocus++ % groups.length];
    let x = 0, z = 0; for (const u of gr) { x += u.x; z += u.z; }
    this.centerOn(x / gr.length, z / gr.length);
    if (this.cam.td > 60) this.cam.td = 60; // совсем издалека врагов не разглядеть — слегка приближаем
  }
  /** жаровня «Сигнального огня» над башней: появляется после изучения, пламя — пока враги на нашей земле */
  beaconVisual(b: Building, now: number, real: number) {
    const has = this.techs.has('beacon');
    if (has && !b.beacon) { b.beacon = makeBeacon(); b.beacon.position.set(0, b.top - 0.15, 0); b.group.add(b.beacon); }
    if (!b.beacon) return;
    b.beacon.visible = has;
    if (!has) return;
    const burning = updateBeacon(b.beacon, now, real, this.beaconLit);
    if (burning && !this.paused && (b.beaconT -= real) <= 0) {
      b.beaconT = 0.28 + Math.random() * 0.12;
      const y = b.group.position.y + b.top + 2.3;
      this.puff(b.x, y, b.z, 'smoke', 1);
      if (Math.random() < 0.5) this.puff(b.x + (Math.random() - 0.5) * 0.3, y - 0.4, b.z + (Math.random() - 0.5) * 0.3, 'spark', 1);
    }
  }
  lastSeason = -1;
  loop = (ts?: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    /* Время кадра берём из метки requestAnimationFrame, а не из performance.now() внутри колбэка (Clock.getDelta): метка привязана к началу кадра
       браузера и идёт ровными шагами развёртки, а «сейчас» внутри колбэка плавает на миллисекунды в зависимости от загрузки потока.
       Камера движется на скорость × dt — шум в dt в ±1 мс давал горизонтальные подёргивания до ~5 px на каждом кадре при прокрутке WASD. */
    const now = ts ?? performance.now();
    const real = clamp((now - this.lastFrameT) / 1000, 0, 0.1); this.lastFrameT = now;
    // меню открыто / игра ещё не показана: сцены не видно — не считаем, не рисуем и не дёргаем интерфейс
    if (this.hideScene) { perf.idle(); return; }
    const tCpu0 = performance.now();
    const pf0 = perf.frameStart(tCpu0);
    /* Пока экран загрузки не снят, камера не должна никуда «ехать»: к первому показанному кадру она стоит ровно на своей цели
       (иначе после входа в град вид плавно съезжал от стартовой точки / от недосчитанного положения из сохранения — «камера летит вверх»),
       а мышь считается «не показывавшейся», пока игрок сам её не двинет (см. Input.mouse.seen). */
    if (!this.shown) { this.snapCamera(); this.input.mouse.seen = false; this.input.mouse.inside = false; }
    this.input.update(real);
    if (this.tut) this.sys('tutorial', () => this.tut!.tick(real));
    if (this.cut) this.sys('cutscene', () => this.cut!.tick(real));
    if (!this.paused && !this.over) {
      const tS = perf.t();
      if (opt.fixed) {
        // Фиксированный шаг 30 Гц: симуляция не зависит от частоты кадров (каждый шаг — ровно 1/30 игровой секунды, при ускорении ×N шагов в N раз больше),
        // а отрисовка в каждом кадре показывает положение между двумя последними шагами (this.alpha).
        if (!this.wasFixed) { this.wasFixed = true; this.simAcc = 0; this.snapshotUnits(); }
        this.simAcc += real * this.speed;
        let n = 0;
        while (this.simAcc >= SIM_DT && n < MAX_TICKS) { this.snapshotUnits(); this.step(SIM_DT); this.simAcc -= SIM_DT; n++; }
        if (this.simAcc >= SIM_DT) this.simAcc %= SIM_DT; // не успеваем за ускорением — лишнее время отбрасываем, а не копим «спираль смерти»
      } else {
        this.wasFixed = false; this.simAcc = 0;
        const steps = Math.max(1, Math.round(this.speed * 2));
        const dt = (real * this.speed) / steps;
        for (let i = 0; i < steps; i++) this.step(dt);
      }
      perf.add(S.Sim, tS);
    }
    const sdt = this.paused ? 0 : real * this.speed;
    this.alpha = opt.fixed && this.wasFixed ? this.simAcc / SIM_DT : 1;
    if (opt.fixed && sdt > 0 && !this.over) this.sys('projectiles', () => { this.burn.update(sdt); this.updateProjectiles(sdt); }); // стрелы и факелы — плавно, каждый кадр
    this.sys('visuals', () => this.visuals(real, sdt));
    const tSfx = perf.t(); this.sys('sfx', () => sfx.update(this, real)); perf.add(S.Sfx, tSfx); // слушатель-камера, звуки работы, природа
    this.updateShadowSchedule(real);
    this.renderFrame(real);
    if (!this.shown) { this.shown = true; this.onShown?.(); } // первый настоящий кадр показан — экран загрузки можно снимать
    this.adaptRes(real, performance.now() - tCpu0);
    this.uiT += real;
    if (this.uiT > 0.25) { this.uiT = 0; this.tick(); }
    perf.frameEnd(pf0);
  };
  visuals(real: number, sdt: number) {
    this.updateCamera(real);
    _rt.set(this.cam.x, this.world.heightAt(this.cam.x, this.cam.z), this.cam.z);
    if (!this.tut) this.rain.update(real, sdt, _rt, this.cam.dist, SNOW_U.value); // в обучении погода не меняется
    this.updateLighting(real);
    const cam = this.camera, fr = this.frustum;
    cam.updateMatrixWorld();
    _pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); fr.setFromProjectionMatrix(_pv);
    const tFl = perf.t();
    const sf = this.seasonF % 4;
    if (Math.abs(sf - this.seasonKey) > 0.01 || this.seasonKey < 0) { this.seasonKey = sf; this.world.applySeason(sf); this.shForce = true; }
    if (this.world.setLeaf(this.seasonF)) this.shForce = true; // листва по сезонам: распускается, желтеет, осыпается, зимой — голые ветви
    if (this.world.updateForestView(cam)) { if (opt.shadowCap) this.shSoft = true; else this.shForce = true; } // рисуем только деревья в кадре, дальние — упрощённым LOD
    this.world.tickForestSeason(); // сезонная перекраска деревьев — порциями по кадрам (см. world.updateForestSeason)
    perf.add(S.Flora, tFl);
    const tWo = perf.t();
    this.world.fog.tick(real);
    this.world.update(this.time);
    perf.add(S.World, tWo);
    const tTr = perf.t();
    this.world.trampleUpdate(real, this.units, this.cam.x, this.cam.z, this.renderer); // юниты пригибают траву и цветы
    perf.add(S.Flora, tTr);
    const tVp = perf.t();
    this.villagePaths.tick(this, real); // тропы между домами проступают со временем
    perf.add(S.World, tVp);
    const now = performance.now() / 1000, season = this.season;
    let dyn = this.projectiles.length > 0;
    for (const b of this.buildings) {
      // здания вне кадра не анимируем (мерцание окон, флюгеры и т.п.) и не поворачиваем к ним полоски здоровья
      _sph.center.set(b.x, b.group.position.y + 2, b.z); _sph.radius = Math.max(b.w, b.h) * CS * 0.75 + 5;
      if (!fr.intersectsSphere(_sph)) continue;
      const u = b.model.userData.update as ((t: number) => void) | undefined;
      if (u && b.done) u(now);
      if (b.type === 'tower' && b.done) this.beaconVisual(b, now, real);
      if (b.bar.visible) b.bar.quaternion.copy(cam.quaternion);
      if (!b.done && b.builders.length) dyn = true;
      const crops = b.model.userData.crops as THREE.MeshStandardMaterial[] | undefined;
      if (crops && b.model.userData.cropSeason !== season) { b.model.userData.cropSeason = season; for (const m of crops) toneColor([0x7ac04a, 0x7fbf3a, 0xd6b24a, 0xdfe8ee][season], m.color); }
    }
    for (const z of this.zones) {
      if (z.owner === 1 && z.ownBlend < 1) { z.ownBlend = Math.min(1, z.ownBlend + real * 0.5); this.world.setBorderColors(this.zones.map(q => q.ownBlend), this.zones.map(q => q.def.id === banditZoneId() && q.owner === 0 && q.hostile > 0 && q.explored > 0.1 || q.def.id === leshyZoneId() && ['hostile'].includes(this.flags.leshy))); }
      if (z.banner) { const fu = z.banner.userData.full ?? 1, s = Math.min(fu, z.banner.scale.x + real * 0.7 * fu); z.banner.scale.setScalar(Math.max(0.01, s)); if (z.banner.userData.fallback) z.banner.children[1].rotation.y = Math.sin(now * 2.5) * 0.15; }
    }
    {
      // Дальние здания: LOD1 / LOD2 + инстансинг, закрытые горой / крупным домом — не рисуются, дом вне зоны карты теней в неё не идёт (bldLod.ts, occlusion.ts)
      const tOc = perf.t();
      this.shBox.set(this.sun.position, this.sun.target.position, this.sun.shadow.camera.right);
      let doneN = 0; for (const b of this.buildings) if (b.done) doneN++;
      const okey = this.buildings.length * 4096 + doneN;
      if (okey !== this.occKey) { // крупные достроенные здания — «внутренние коробки» (стены без крыши): занижены, чтобы закрытым считалось только закрытое наверняка
        this.occKey = okey; const bx = this.occBoxes; bx.length = 0;
        for (const b of this.buildings) if (b.done && !b.dead && !b.seg && b.w * b.h >= 6 && b.top > 2) {
          const hy = Math.min(b.top * 0.5, 7) * 0.5, hw = b.w * CS * 0.5 * 0.78, hd = b.h * CS * 0.5 * 0.78;
          bx.push({ x: b.x, y: b.group.position.y + hy, z: b.z, hx: hw, hy, hz: hd });
        }
      }
      this.occl.update(cam, this.world, W, H, this.occBoxes, now, okey);
      this.bldLod.update(this.buildings, cam, fr, this.occl, this.shBox);
      perf.add(S.World, tOc);
    }
    const tU = perf.t(), al = this.alpha;
    // Как далеко от юнита может упасть его тень: длина тени ≈ высота × (горизонталь / вертикаль) направления на солнце. Нужна, чтобы юнит чуть за краем кадра
    // не пропадал вместе с тенью, которая в кадр заходит. Если тени выключены — 0.
    _tv.subVectors(this.sun.position, this.sun.target.position);
    const shReach = this.sun.castShadow ? Math.min(4, Math.hypot(_tv.x, _tv.z) / Math.max(0.12, _tv.y)) : 0;
    for (const u of this.units) {
     if (u.flags.vbad || u.flags.cutHidden) { u.group.visible = false; u.bar.visible = false; continue; } // анимация юнита ломалась 10 раз — модель скрыта
     try { // сбой одной модели не должен ронять весь кадр
      // положение для отрисовки: при фиксированном шаге — между состоянием до и после последнего шага; телепорт (> 3 ед. за шаг) не «растягиваем»
      let rx = u.x, ry = u.y, rz = u.z, rr = u.rot;
      if (al < 1) {
        const ddx = u.x - u.px, ddz = u.z - u.pz;
        if (ddx * ddx + ddz * ddz < 9) {
          rx = u.px + ddx * al; rz = u.pz + ddz * al; ry = u.py + (u.y - u.py) * al;
          let dr = u.rot - u.pr; while (dr > Math.PI) dr -= Math.PI * 2; while (dr < -Math.PI) dr += Math.PI * 2;
          rr = u.pr + dr * al;
        }
      }
      u.rx = rx; u.ry = ry; u.rz = rz; u.rr = rr;
      u.group.position.set(rx, ry, rz);
      u.group.rotation.y = rr;
      /* Отсечение по кадру для людей на скелете (у них frustumCulled выключен): в кадре — рисуем везде; вне кадра, но тень может упасть в кадр — только в карту
         теней (слой SHADOW_LAYER); иначе не рисуем совсем. Раньше такой юнит уходил на GPU во всех трёх проходах. Звери и прочие — обычные меши, их отсекает three.js. */
      const setCull = u.parts.setCull;
      if (setCull) {
        _sph.center.set(rx, ry + u.bodyH * 0.5, rz); _sph.radius = u.bodyH * 0.8 + 3;
        let mode = 2;
        if (u.group.visible) {
          if (fr.intersectsSphere(_sph)) {
            mode = 0;
            // закрыт горой / домом: на экран не рисуем (3 подтверждения подряд — прячем, 1 — показываем), только тень, если она может попасть в карту
            if (this.occl.enabled && !u.dead) {
              const r = Math.max(0.5, u.bodyH * 0.45);
              if (this.occl.isHidden(rx, ry + u.bodyH * 0.5, rz, r, u.bodyH * 0.5 + 0.15, r)) u.occN++; else u.occN = 0;
              if (u.occN >= 3) mode = 1;
            } else u.occN = 0;
          } else if (shReach > 0) { _sph.radius += u.bodyH * shReach; if (fr.intersectsSphere(_sph)) mode = 1; }
        }
        // тени по дистанции: юнит вне зоны карты теней в неё не отправляется (его тень всё равно не нарисуется), а «только тень» без зоны — не рисуем вовсе
        const inSh = !opt.shadowDist || this.shBox.inside(rx, ry, rz, u.bodyH * 0.8 + 2);
        if (mode === 1 && !inSh) mode = 2;
        u.parts.setShadow?.(!opt.shadowDist || inSh);
        setCull(mode);
      }
      if (u.dead) {
        if (u.flags.corpse) u.deadT = 1; else u.deadT += sdt; // павшие на берегу лежат вечно (уложены один раз — дальше вне списка, см. step)
        const dk = Math.max(0.3, u.bodyH / 2.5), cbk = u.cb;
        if (cbk.phase === 'dying') {
          // погиб в бою: люди падают клипом смерти (боевая система), звери и Хозяин Рощи — процедурно (cb.fall)
          if (u.parts.rig) { u.animate(sdt, 'idle'); u.parts.root.position.y = -Math.max(0, u.deadT - 2.4) * 0.4 * dk; }
          else {
            const f = cbk.fall;
            u.parts.root.rotation.z = f * cbk.fallDir * (Math.PI / 2) * 0.95; u.parts.root.position.x = f * 0.3 * dk * cbk.fallDir;
            u.parts.root.position.y = -Math.max(0, u.deadT - 2.4) * 0.4 * dk + f * 0.12 * dk;
          }
          if (u.deadT < 3) dyn = true;
        } else { // умер не в бою (голод и т.п.): просто ложится
          const k = Math.min(1, u.deadT / 0.6);
          u.parts.root.rotation.z = k * (Math.PI / 2) * (u.team === 'player' ? 1 : 0.95);
          u.parts.root.position.y = -Math.max(0, u.deadT - 2.4) * 0.4 * dk + (k * 0.12 * dk);
          u.parts.root.position.x = k * 0.3 * dk;
          if (u.deadT < 1) dyn = true;
          else if (u.flags.corpse) u.flags._posed = true; // поза «лежит» применена — дальше труп неподвижен
        }
        continue;
      }
      // юнит вне кадра (или скрытый туманом) не анимируется: скелет, позы и полоски здоровья считаются только для видимых
      _sph.center.set(u.x, u.y + u.bodyH * 0.5, u.z); _sph.radius = u.bodyH * 0.8 + 1.5;
      const inView = u.group.visible && fr.intersectsSphere(_sph);
      // бой с юнитом: человек ждёт в стойке, пока не идёт удар (клип играет Rig.playClip), зверь машет процедурно только во время удара
      const fightU = u.state === 'attack' && !u.flags.bld, cbp = u.cb.phase;
      if (fightU && cbp === 'swing' && u.cb.plan && !u.parts.rig) u.atkPh = (u.cb.t / u.cb.plan.L) * Math.PI * 2;
      if (u.parts.rig) {
        // короткий «откат» корпуса при попадании
        const f = cbp === 'free' || cbp === 'swing' ? u.cb.flinch * u.cb.flinch : 0;
        u.parts.root.rotation.x = -0.2 * f;
      } else if (u.cb.fall > 0 || u.flags._fl) { // зверь сбит с ног: падает / встаёт процедурно
        const f = u.cb.fall, dk = Math.max(0.3, u.bodyH / 2.5); u.flags._fl = f > 0 ? 1 : 0;
        u.parts.root.rotation.z = f * u.cb.fallDir * (Math.PI / 2) * 0.95; u.parts.root.position.x = f * 0.3 * dk * u.cb.fallDir; u.parts.root.position.y = f * 0.12 * dk;
      }
      const mode = fightU && (u.parts.rig ? true : cbp !== 'swing') ? 'idle' : u.state === 'walk' ? 'walk' : u.state === 'work' ? 'work' : u.state === 'attack' ? 'attack' : u.state === 'graze' ? 'graze' : u.state === 'forage' ? 'forage' : 'idle';
      if (inView) {
        // LOD юнита по расстоянию до камеры (с гистерезисом): <45 — полная модель, 45–80 — тело ~700 тр. без аксессуаров (анимация реже), >80 — спрайт
        let step = sdt;
        if (u.parts.setLod) {
          const dx = u.x - cam.position.x, dy = u.y - cam.position.y, dz = u.z - cam.position.z, dd = Math.sqrt(dx * dx + dy * dy + dz * dz);
          let l = dd < UNIT_LOD1 ? 0 : dd < UNIT_LOD2 ? 1 : 2;
          if (l !== u.lod) {
            if (u.lod === 0 && dd < UNIT_LOD1 + 4) l = 0;
            else if (u.lod === 1 && dd > UNIT_LOD1 - 4 && dd < UNIT_LOD2 + 4) l = 1;
            else if (u.lod === 2 && dd > UNIT_LOD2 - 4) l = 2;
          }
          if (l !== u.lod) { u.lod = l; u.parts.setLod(l); }
          if (l === 2) step = 0;
          else if (l === 1) { u.lodAcc += sdt; if (++u.lodTick % 3 !== 0) step = 0; else { step = u.lodAcc; u.lodAcc = 0; } }
        }
        if (step > 0) { const tA = perf.t(); u.animate(step, mode); perf.add(S.Anim, tA); }
        if (mode !== 'idle') dyn = true;
      }
      const showBar = !u.flags.noBar && (u.selected || u.hp < u.maxHp * 0.99); // noBar — сюжетная схватка обучения: жизней не видно
      u.bar.visible = showBar && u.group.visible;
      if (showBar && inView) {
        setBar(u.bar, u.hp / u.maxHp);
        // полоска всегда смотрит в камеру: компенсируем поворот группы юнита
        _q.setFromAxisAngle(_yAxis, u.rot).invert(); u.bar.quaternion.copy(cam.quaternion).premultiply(_q);
      }
      if (u.kind === 'leshy' && u.parts.glow) (u.parts.glow as THREE.PointLight).intensity = 0.5 + (1 - this.lightLevel) * 1.5;
     } catch (e) { this.unitVisFail(u, e); }
    }
    perf.add(S.Units, tU);
    this.dynNow = dyn;
    this.updatePuffs(sdt);
    this.sky.update({ dt: sdt, camX: this.cam.x, camZ: this.cam.z, seasonF: this.seasonF, season: this.season, night: 1 - this.lightLevel, leafFall: this.world.leafFall, pixelRatio: this.renderer.getPixelRatio() });
    this.input.updateOverlays();
  }
  /* ---------- сводки для интерфейса ---------- */
  selectedUnitsByProf() { return null; }
}
export { PROFS };
