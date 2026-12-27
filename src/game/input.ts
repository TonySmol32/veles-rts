import * as THREE from 'three';
import type { Game } from './game';
import { Building, Unit, wallRot } from './entities';
import { BDEFS, BUILD_ORDER, MAPCFG, NEED_TEXT, RES_NAME, SHORE_ZONE_KEYS, ZONES, type BDef, type Cost, type Res } from './defs';
import { WallOverlay, slotKey, RUN_MAX, SNAP_R, type WallChain } from './walls';
import { onModelLoaded } from './assets';
import { CS, GW, GH, W, H } from './world';
import { clamp, dist } from './util';
import { makeBuildingModel, buildingModelReady, ensureBuildingModel } from './buildings';
import { orderAttack, orderMove } from './ai';
import { focusMarketSpot, marketPlacementError, marketSlotLimit, marketSnap, marketSpot, marketQuest } from './marketSpot';
import { sfx } from './sfx';
import { settings } from './settings';
import { CAM_MIN_DIST, CAM_MAX_DIST } from './scale';
import { SelShapes, SHAPE_OF } from './selshapes';
import { _t, plural } from '../i18n';

const ghostOk = new THREE.MeshStandardMaterial({ color: 0x7dff9a, transparent: true, opacity: 0.55, emissive: 0x2a8a3a, emissiveIntensity: 0.6, depthWrite: false });
const ghostBad = new THREE.MeshStandardMaterial({ color: 0xff6a5a, transparent: true, opacity: 0.55, emissive: 0x8a2a1a, emissiveIntensity: 0.6, depthWrite: false });
const ringGeo = new THREE.RingGeometry(0.62, 0.78, 28).rotateX(-Math.PI / 2);
/** Максимум колец выделения в одном InstancedMesh (если выбрано больше — лишние просто не рисуются). */
const RING_CAP = 400;
/** скорость камеры на стрелках относительно WASD */
const ARROW_K = 0.25;
const RING_PLAYER = new THREE.Color(0x7dff9a), RING_HOSTILE = new THREE.Color(0xff5a4a), RING_NEUTRAL = new THREE.Color(0xffd24a);
/* скретч-объекты: ни одного new Vector3 / Matrix4 внутри циклов по юнитам */
const _m4 = new THREE.Matrix4(), _p3 = new THREE.Vector3(), _s3 = new THREE.Vector3(), _qI = new THREE.Quaternion();
const _ndc = new THREE.Vector2(), _gp = new THREE.Vector3(), _qY = new THREE.Quaternion(), _yUp = new THREE.Vector3(0, 1, 0);

export class Input {
  g: Game; el: HTMLCanvasElement;
  keys = new Set<string>();
  /* seen — мышь уже сообщила свои настоящие координаты. Раньше при входе в град курсор считался «внутри» холста
     (mouseenter срабатывает от самой перестройки страницы), а координаты оставались (0, 0) — левый верхний угол.
     Прокрутка у края экрана видела мышь в углу и сама уводила камеру вверх-влево, пока игрок не шевельнёт мышью. */
  mouse = { x: 0, y: 0, inside: false, seen: false };
  lmb = { down: false, x: 0, y: 0, box: false };
  rmb = { down: false, x: 0, y: 0, moved: false, lx: 0, ly: 0 };
  mmb = { down: false, lx: 0, ly: 0 };
  selUnits: Unit[] = []; selBuilding: Building | null = null; selZone: number | null = null; selOther: Unit | null = null;
  placing: BDef | null = null; placeMsg = ''; placeOk = false;
  /** поворот призрака здания (×90°), меняется колесом мыши / клавишей R */
  placeRot = 0;
  attackMode = false;
  ghost: THREE.Group | null = null; ghostPlane: THREE.Mesh | null = null; ghostCell = { cx: 0, cz: 0 };
  /** все кольца выделения — один InstancedMesh (одна отрисовка, один материал) */
  rings: THREE.InstancedMesh; shapes: SelShapes; frame: THREE.Group; zoneRing: THREE.Mesh;
  boxEl: HTMLDivElement;
  raycaster = new THREE.Raycaster();
  /** дома на LOD1/LOD2 и закрытые прячутся слоем SHADOW_LAYER (bldLod.ts) — выбор мышью должен видеть их так же, как раньше */
  private bRay = (() => { const r = new THREE.Raycaster(); r.layers.enable(1); return r; })();
  /* --- сенсорное управление --- */
  touchMode = false;
  tpts = new Map<number, { x: number; y: number }>();
  tmode: 'none' | 'pending' | 'pan' | 'pinch' | 'box' = 'none';
  tstart = { x: 0, y: 0, t: 0 }; tlast = { x: 0, y: 0 };
  pinch = { dist: 0, ang: 0, mx: 0, my: 0 };
  longT = 0;

  constructor(g: Game) {
    this.g = g; this.el = g.renderer.domElement;
    const el = this.el;
    el.addEventListener('mousedown', this.onDown);
    window.addEventListener('mouseup', this.onUp);
    el.addEventListener('mousemove', this.onMove);
    window.addEventListener('mousemove', this.onWinMove);
    el.addEventListener('mouseleave', () => { this.mouse.inside = false; });
    el.addEventListener('mouseenter', e => { this.mouse.x = e.clientX; this.mouse.y = e.clientY; this.mouse.inside = true; this.mouse.seen = true; });
    el.addEventListener('wheel', this.onWheel, { passive: false });
    el.addEventListener('contextmenu', e => e.preventDefault());
    el.style.touchAction = 'none';
    el.addEventListener('touchstart', this.onTouchStart, { passive: false });
    el.addEventListener('touchmove', this.onTouchMove, { passive: false });
    el.addEventListener('touchend', this.onTouchEnd, { passive: false });
    el.addEventListener('touchcancel', this.onTouchEnd, { passive: false });
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
    this.boxEl = document.createElement('div');
    this.boxEl.style.cssText = 'position:absolute;border:1px solid #7dff9a;background:rgba(125,255,154,.12);display:none;pointer-events:none;z-index:5';
    g.container.appendChild(this.boxEl);
    this.rings = new THREE.InstancedMesh(ringGeo, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.95, depthWrite: false }), RING_CAP);
    this.rings.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.rings.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(RING_CAP * 3), 3); this.rings.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.rings.renderOrder = 6; this.rings.frustumCulled = false; this.rings.count = 0; g.scene.add(this.rings);
    this.shapes = new SelShapes(g.scene);
    this.frame = new THREE.Group(); this.frame.visible = false; g.scene.add(this.frame);
    for (let i = 0; i < 4; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(1, 0.02, 0.06), new THREE.MeshBasicMaterial({ color: 0xffe2a8, depthTest: false, transparent: true, opacity: 0.38 })); m.renderOrder = 10; this.frame.add(m); }
    this.zoneRing = new THREE.Mesh(new THREE.RingGeometry(0.97, 1, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.8, depthWrite: false }));
    this.zoneRing.visible = false; g.scene.add(this.zoneRing);
  }
  dispose() {
    this.offModels();
    window.removeEventListener('mouseup', this.onUp); window.removeEventListener('mousemove', this.onWinMove);
    window.removeEventListener('keydown', this.onKey); window.removeEventListener('keyup', this.onKeyUp);
  }

  /* ---------- проекция и выбор ---------- */
  rect() { return this.el.getBoundingClientRect(); }
  ndc(sx: number, sy: number) { const r = this.rect(); return _ndc.set(((sx - r.left) / r.width) * 2 - 1, -((sy - r.top) / r.height) * 2 + 1); }
  groundAt(sx: number, sy: number): THREE.Vector3 | null {
    this.raycaster.setFromCamera(this.ndc(sx, sy), this.g.camera);
    const ray = this.raycaster.ray; if (Math.abs(ray.direction.y) < 1e-4) return null;
    let y = 1; const p = _gp;
    for (let i = 0; i < 5; i++) { const t = (y - ray.origin.y) / ray.direction.y; p.copy(ray.origin).addScaledVector(ray.direction, t); y = this.g.world.heightAt(p.x, p.z); }
    return p.clone(); // вызывающий код может хранить результат — отдаём копию (вызов редкий: клик / движение мыши)
  }
  project(x: number, y: number, z: number) {
    const v = _p3.set(x, y, z).project(this.g.camera); const r = this.rect();
    return { x: (v.x * 0.5 + 0.5) * r.width + r.left, y: (-v.y * 0.5 + 0.5) * r.height + r.top, z: v.z };
  }
  pickUnit(sx: number, sy: number, only?: (u: Unit) => boolean, pad = 0): Unit | null {
    let best: Unit | null = null, bd = 1e9;
    const camDist = this.g.cam.dist;
    for (const u of this.g.units) {
      if (u.dead || !u.group.visible) continue;
      if (only && !only(u)) continue;
      const sc = u.bodyH / 2.5; // 1.0 ≈ прежний «крупный» человек; сейчас фигуры мельче — но кликабельная зона не меньше 15 px
      const p = this.project(u.x, u.y + u.bodyH * 0.45, u.z);
      if (p.z > 1) continue;
      const d = Math.hypot(p.x - sx, p.y - sy);
      const rad = Math.max(15, (22 * sc * 46) / camDist + 5) + pad;
      if (d < rad && d < bd) { bd = d; best = u; }
    }
    return best;
  }
  /** здание вражеского лагеря под курсором (костёр, стол и ящики не в счёт) */
  pickEnemyBuilding(sx: number, sy: number): Building | null {
    this.raycaster.setFromCamera(this.ndc(sx, sy), this.g.camera);
    const hits = this.raycaster.intersectObjects(this.g.enemyBuildings.filter(b => !b.dead && !b.def.decor && b.group.visible).map(b => b.group), true);
    for (const h of hits) { let o: THREE.Object3D | null = h.object; while (o) { if (o.userData.enemyBuilding) return o.userData.enemyBuilding as Building; o = o.parent; } }
    return null;
  }
  pickBuilding(sx: number, sy: number): Building | null {
    this.bRay.setFromCamera(this.ndc(sx, sy), this.g.camera);
    const hits = this.bRay.intersectObjects(this.g.buildings.filter(b => b.group.visible).map(b => b.group), true);
    for (const h of hits) { let o: THREE.Object3D | null = h.object; while (o) { if (o.userData.building) return o.userData.building as Building; o = o.parent; } }
    return null;
  }

  /** Идол Велеса на захваченной земле под курсором: номер района или -1. Идол мал, поэтому цель — круг на экране вокруг него, а не точный луч. */
  pickIdol(sx: number, sy: number): number {
    let best = -1, bd = 1e9;
    this.g.zones.forEach((z, i) => {
      const b = z.banner; if (!b || z.owner !== 1) return;
      const sc = Math.max(0.05, b.scale.x), h = (b.userData.full ?? 1) * (b.userData.fallback ? 5 : 2.3);
      const c = this.project(b.position.x, b.position.y + h * sc * 0.5, b.position.z), t = this.project(b.position.x, b.position.y + h * sc, b.position.z);
      if (c.z > 1) return;
      const rad = Math.max(18, Math.abs(t.y - c.y) + 10), d = Math.hypot(c.x - sx, c.y - sy);
      if (d < rad && d < bd) { bd = d; best = i; }
    });
    return best;
  }
  idolEl: HTMLDivElement | null = null; idolZone = -1; idolT = 0;
  /** Табличка «Идол Велеса» над идолом: появляется по клику, следует за идолом при движении камеры, гаснет через ~5 с или при снятии выделения. */
  showIdolLabel(zi: number) {
    if (!this.idolEl) {
      const el = document.createElement('div'); el.className = 'idol-label'; el.innerHTML = _t('<div class="idol-plate"><i></i><span>Идол Велеса</span><i></i></div>');
      this.g.floatLayer.appendChild(el); this.idolEl = el;
    }
    const plate = this.idolEl.firstElementChild as HTMLElement;
    plate.style.animation = 'none'; void plate.offsetWidth; plate.style.animation = ''; // перезапуск появления при повторном клике
    this.idolZone = zi; this.idolT = performance.now(); this.idolEl.style.display = 'block';
    this.updateIdolLabel();
  }
  hideIdolLabel() { this.idolZone = -1; if (this.idolEl) this.idolEl.style.display = 'none'; }
  private updateIdolLabel() {
    if (this.idolZone < 0 || !this.idolEl) return;
    const b = this.g.zones[this.idolZone]?.banner;
    if (!b || performance.now() - this.idolT > 5200) { this.hideIdolLabel(); return; }
    const sc = Math.max(0.05, b.scale.x), h = (b.userData.full ?? 1) * (b.userData.fallback ? 5 : 2.3);
    const p = this.project(b.position.x, b.position.y + h * sc + 0.35, b.position.z), r = this.rect();
    if (p.z > 1) { this.idolEl.style.visibility = 'hidden'; return; }
    this.idolEl.style.visibility = 'visible';
    this.idolEl.style.transform = `translate(${Math.round(p.x - r.left)}px, ${Math.round(p.y - r.top)}px)`;
  }

  /* ---------- выделение ---------- */
  clearSel() {
    this.hideIdolLabel();
    this.selUnits.forEach(u => (u.selected = false)); this.selUnits = [];
    if (this.selBuilding) this.selBuilding.selected = false; this.selBuilding = null; this.selZone = null; this.selOther = null;
    this.g.emit();
  }
  removeSel(u: Unit) { this.selUnits = this.selUnits.filter(x => x !== u); if (this.selOther === u) this.selOther = null; }
  selectUnits(list: Unit[], add = false) {
    if (!add) this.clearSel(); else { if (this.selBuilding) { this.selBuilding.selected = false; this.selBuilding = null; } this.selZone = null; this.selOther = null; }
    for (const u of list) if (!this.selUnits.includes(u)) { this.selUnits.push(u); u.selected = true; }
    this.g.emit();
    sfx.onSelectUnits(list); // шорох и звон снаряжения выбранного жителя / воина
  }
  selectBuilding(b: Building) { this.clearSel(); this.selBuilding = b; b.selected = true; this.g.emit(); sfx.onSelectBuilding(b); }
  selectZone(z: number) { this.clearSel(); this.selZone = z; this.g.emit(); sfx.onSelectZone(); }
  selectOther(u: Unit) { this.clearSel(); this.selOther = u; this.g.emit(); sfx.onSelectOther(u); }

  /** Кнопка «Все войска»: выделить всех боевых юнитов; повторное нажатие — камера к войску. */
  selectArmy() {
    const g = this.g, army = g.units.filter(u => !u.dead && u.isSoldier);
    if (!army.length) { g.notify(_t('У вас пока нет воинов'), 'warn'); return; }
    if (this.selUnits.length === army.length && army.every(u => u.selected)) {
      let x = 0, z = 0; for (const u of army) { x += u.x; z += u.z; }
      g.centerOn(x / army.length, z / army.length); return;
    }
    this.selectUnits(army);
  }

  /* ---------- строительство ---------- */
  /* Призрак здания.
     Раньше модель грузилась при первом клике по зданию — призрак появлялся только после скачивания файла.
     Теперь все модели загружены и прогреты заранее (assets.ts, Game.warmup), а готовый призрак каждого здания собирается один раз
     (ghostFor) и дальше только клонируется — появление мгновенное. Если файл всё же не готов (сеть), сразу показывается
     полупрозрачная «плашка» по габариту здания, а когда модель придёт — подменяется настоящей (onModelLoaded). */
  private ghostTpl = new Map<string, THREE.Group>();
  private ghostIsStub = false;
  private curMat: THREE.Material = ghostOk;
  private offModels = onModelLoaded(file => {
    const d = this.placing;
    if (d && this.ghostIsStub && !d.wall && !d.gate && buildingModelReady(d.id)) { this.dropGhost(); this.makeGhost(d.id, d); }
    void file;
  });
  /* --- ограда на границе района (walls.ts) --- */
  /** последнее поставленное звено: от него следующий клик достраивает стену (до RUN_MAX звеньев) */
  wallAnchor: { chain: number; k: number } | null = null;
  /** строка для плашки: сколько звеньев и сколько это стоит */
  wallInfo = '';
  private wallPlan: { chain: number; fresh: number[]; replace: Building[]; cost: Cost; first: number; lastK: number } | null = null;
  private wallPick: { chain: number; k: number } | null = null;
  private wallGhosts: THREE.Group[] = [];
  private overlay: WallOverlay | null = null;

  startPlacing(id: string) {
    this.cancelPlacing();
    const def = BDEFS[id]; if (!def) return;
    if (!this.g.tut && !this.g.isUnlocked(id)) { this.g.notify(_t('Эта постройка пока недоступна'), 'warn'); return; }
    const lim = this.g.uniqueMsg(id); if (lim) { this.g.notify(lim, 'warn'); return; } // рынок: второй строить нельзя
    if (this.g.tut) this.placeRot = 0;
    this.placing = def; this.attackMode = false; this.wallAnchor = null; this.wallPlan = null; this.wallPick = null; this.wallInfo = '';
    if (id === 'market' && marketQuest(this.g)) { const ms = marketSpot(this.g); if (ms) { this.placeRot = ms.rot; focusMarketSpot(this.g); } } // Первый Град: рынок — только на золотой отметке, дверью к пристани; камера подъезжает к ней
    if (this.touchMode) this.centerMouse();
    if (def.wall || def.gate) { this.makeWallGhost(def); return; }
    void ensureBuildingModel(id); // на случай, если файл ещё не загружен (обычно он уже в памяти)
    this.makeGhost(id, def);
  }
  /** призрак здания: клон готового шаблона (модель + призрачный материал, без окон, света и плоских накладок) */
  ghostFor(id: string): THREE.Group | null {
    let t = this.ghostTpl.get(id);
    if (!t) {
      const grp = makeBuildingModel(id);
      if (grp.userData.standin) return null; // GLB ещё не загружен — заглушку не запоминаем
      // плоские «накладки» (пятно света от окон на земле) и стёкла окон в призрак не берём: иначе они красятся в цвет призрака; свет не нужен
      const drop: THREE.Object3D[] = []; grp.traverse(o => { if (o.userData.flat || o.userData.glass || o.userData.shadowTwin || (o as THREE.Light).isLight) drop.push(o); });
      drop.forEach(o => o.parent?.remove(o));
      grp.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.material = ghostOk; m.castShadow = false; m.receiveShadow = false; } });
      grp.userData = {};
      this.ghostTpl.set(id, t = grp);
    }
    return t.clone(true);
  }
  /** для прогрева шейдеров: по одному призраку каждого здания (см. Game.prewarmBuildings) */
  prewarmGhosts(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const id of BUILD_ORDER) { if (!BDEFS[id].wall && !BDEFS[id].gate && !buildingModelReady(id)) continue; const g = this.ghostFor(id); if (g) out.push(g); }
    return out;
  }
  /** временная плашка по габариту здания — показывается мгновенно, пока модель не готова */
  private stubGhost(def: BDef) {
    const g = new THREE.Group();
    const m = new THREE.Mesh(new THREE.BoxGeometry(def.size[0] * CS * 0.96, 2.6, def.size[1] * CS * 0.96), ghostOk); m.position.y = 1.3;
    g.add(m); return g;
  }
  private makeGhost(id: string, def: BDef) {
    let grp = buildingModelReady(id) ? this.ghostFor(id) : null;
    this.ghostIsStub = !grp;
    if (!grp) grp = this.stubGhost(def);
    this.curMat = ghostOk;
    this.ghost = grp; this.g.scene.add(grp);
    this.updateGhost();
    this.g.emit();
  }
  /** призрак ограды: пул из RUN_MAX звеньев (ворота — одно), показывается столько, сколько будет построено */
  private makeWallGhost(def: BDef) {
    const root = new THREE.Group(); this.wallGhosts = [];
    for (let i = 0; i < (def.gate ? 1 : RUN_MAX); i++) { const m = this.ghostFor(def.id) ?? this.stubGhost(def); m.visible = false; root.add(m); this.wallGhosts.push(m); }
    this.ghostIsStub = false; this.curMat = ghostOk;
    this.ghost = root; this.g.scene.add(root);
    if (!this.overlay) { this.overlay = new WallOverlay(this.g.walls, this.g.world); this.g.scene.add(this.overlay.group); }
    this.overlay.rebuild();
    this.updateGhost(); this.g.emit();
  }
  private dropGhost() { if (this.ghost) this.g.scene.remove(this.ghost); this.ghost = null; this.wallGhosts = []; }
  private setGhostMat(mat: THREE.Material) {
    if (!this.ghost || this.curMat === mat) return;
    this.curMat = mat;
    this.ghost.traverse(o => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = mat; });
  }
  cancelPlacing() {
    this.dropGhost();
    this.ghostPlane = null; this.placing = null; this.placeMsg = ''; this.wallAnchor = null; this.wallPlan = null; this.wallPick = null; this.wallInfo = '';
    this.overlay?.update(false, () => false);
    this.g.emit();
  }
  /** габарит в клетках с учётом поворота */
  footprint(def: BDef, rot = this.placeRot): [number, number] { return rot % 2 === 1 ? [def.size[1], def.size[0]] : [def.size[0], def.size[1]]; }
  rotatePlacing(dir = 1) {
    if (!this.placing || this.g.tut) return;
    this.placeRot = (this.placeRot + (dir > 0 ? 1 : 3)) % 4;
    this.updateGhost(); this.g.emit();
  }
  check(def: BDef, cx: number, cz: number): string | null {
    const g = this.g, [w, h] = this.footprint(def);
    if (g.tut) { const te = g.tut.placementError(def, cx, cz); if (te) return te; }
    if (cx < 0 || cz < 0 || cx + w > GW || cz + h > GH) return _t('За пределами карты');
    const once = g.uniqueMsg(def.id); if (once) return once;
    const mkt = marketPlacementError(g, def, cx, cz, w, h); if (mkt) return mkt; // Первый Град: рынок — только на отмеченном месте у пристани, и никто другой это место не займёт
    let zone = -1, hmin = 99, hmax = -99;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const idx = (cz + j) * GW + cx + i;
      if (!g.world.landGrid[idx]) return _t('Здесь вода');
      if (g.world.block[idx]) return _t('Здесь нельзя строить (скалы, преграда)');
      if (g.occ[idx]) return _t('Место занято');
      const zi = g.world.zoneGrid[idx];
      if (zone < 0) zone = zi; else if (zone !== zi) return _t('Нельзя строить через границу района');
      const hh = g.world.heightAt((cx + i + 0.5) * CS, (cz + j + 0.5) * CS); hmin = Math.min(hmin, hh); hmax = Math.max(hmax, hh);
    }
    if (hmax - hmin > 2.4) return _t('Слишком крутой склон');
    if (g.zones[zone].owner !== 1) return _t('Район не ваш — сначала захватите его');
    if (!def.wall && !def.gate) {
      const n = g.buildings.filter(b => b.zone === zone && !b.def.wall && !b.def.gate && !b.dead && b.type !== 'townhall').length + (zone === 0 ? 0 : 0);
      const lim = marketSlotLimit(g, def, zone, ZONES[zone].slots); // пока рынка нет, одно место побережья оставлено ему
      if (n >= lim) return lim < ZONES[zone].slots ? _t('В районе нет свободных мест ({0}) — одно оставлено под рынок', lim) : _t('В районе нет свободных мест ({0})', ZONES[zone].slots);
    }
    const x = (cx + w / 2) * CS, z = (cz + h / 2) * CS;
    if (def.needs) {
      let ok = false;
      switch (def.needs) {
        case 'tree': ok = !!g.world.nearestTree(x, z, 16, t => g.zones[t.zone].owner === 1); break;
        case 'iron': case 'stone': ok = g.world.nodes.some(n => n.kind === def.needs && n.amt > 0 && g.zones[n.zone].owner === 1 && dist(n.x, n.z, x, z) < 15); break;
        case 'water':
          if (def.shoreZone && (MAPCFG.sandbox || SHORE_ZONE_KEYS.includes(ZONES[zone].key))) { ok = true; break; } // рынок: в любом месте района побережья, а в песочнице — где угодно
          for (let a = 0; a < 16 && !ok; a++) for (let r = 3; r <= 8; r += 1.5) if (g.world.heightAt(x + Math.cos(a * 0.39) * r, z + Math.sin(a * 0.39) * r) < 0.0) { ok = true; break; }
          break;
        case 'game': ok = ZONES[zone].game; break;
        case 'fertile': ok = ZONES[zone].fertility > 0; break;
        case 'flowers': ok = ZONES[zone].flowers; break;
        default: ok = true;
      }
      if (!ok) return def.shoreZone ? _t('Рынок строится только в районе побережья') : _t('{0} (район «{1}»)', NEED_TEXT[def.needs], ZONES[zone].name);
    }
    if (!g.canAfford(def.cost)) return _t('Не хватает ресурсов');
    return null;
  }
  updateGhost() {
    if (!this.placing || !this.ghost) return;
    const def = this.placing;
    if (def.wall || def.gate) { this.updateWallGhost(def); return; }
    const p = this.groundAt(this.mouse.x, this.mouse.y);
    if (!p) return;
    const [fw, fh] = this.footprint(def);
    let cx = Math.round(p.x / CS - fw / 2), cz = Math.round(p.z / CS - fh / 2);
    const sp = this.g.tut?.spots[def.id] ?? marketSnap(this.g, def.id);
    if (sp && Math.abs(cx - sp.cx) <= 3 && Math.abs(cz - sp.cz) <= 3) { cx = sp.cx; cz = sp.cz; } // призрак «прилипает» к светящемуся месту
    this.ghostCell = { cx, cz };
    const x = (cx + fw / 2) * CS, z = (cz + fh / 2) * CS, y = this.g.world.heightAt(x, z);
    this.ghost.position.set(x, y, z);
    this.ghost.rotation.y = (this.placeRot * Math.PI) / 2;
    const err = this.check(def, cx, cz);
    this.placeOk = !err; this.placeMsg = err ?? '';
    this.setGhostMat(err ? ghostBad : ghostOk);
  }
  /** Частокол / ворота: призрак «прилипает» к границе района. Первый клик — одно звено; следующий клик на той же границе
   *  не дальше RUN_MAX звеньев от последнего достраивает стену между ними (если хватает ресурсов на все звенья). */
  private updateWallGhost(def: BDef) {
    const g = this.g, grid = g.walls;
    const ownedChain = (c: WallChain) => g.zones[c.a].owner === 1 || g.zones[c.b].owner === 1;
    const owned = (z: number) => g.zones[z].owner === 1;
    this.overlay?.update(true, ownedChain);
    const hide = () => this.wallGhosts.forEach(m => { m.visible = false; });
    const fail = (msg: string, bad = true) => { this.wallPlan = null; this.placeOk = false; this.placeMsg = msg; this.wallInfo = ''; hide(); if (bad) this.setGhostMat(ghostBad); };
    const p = this.groundAt(this.mouse.x, this.mouse.y);
    if (!p) return;
    const hit = grid.nearest(p.x, p.z, ownedChain, SNAP_R);
    this.wallPick = null;
    if (!hit) { fail(_t('{0} только на границе вашего района — наведите курсор на золотую линию', def.gate ? _t('Ворота ставятся') : _t('Частокол строится')), false); return; }
    const c = hit.c;
    // какие звенья затрагивает этот клик
    let slots: number[];
    if (def.gate) {
      if (c.n < 2) { fail(_t('Этот участок границы слишком короткий для ворот')); return; }
      const j = c.closed ? grid.wrap(c, Math.round(hit.s / c.segL)) : Math.min(c.n - 1, Math.max(1, Math.round(hit.s / c.segL)));
      slots = [grid.wrap(c, j - 1), grid.wrap(c, j)];
    } else {
      const k0 = grid.slotOf(c, hit.s), a = this.wallAnchor;
      slots = [k0];
      if (a && a.chain === c.idx) {
        const d = grid.delta(c, a.k, k0);
        if (d !== 0 && Math.abs(d) <= RUN_MAX) { slots = []; for (let i = 1; i <= Math.abs(d); i++) slots.push(grid.wrap(c, a.k + Math.sign(d) * i)); }
      }
    }
    // что уже стоит на этих звеньях
    const fresh: number[] = [], replace: Building[] = []; let err: string | null = null;
    for (const k of slots) {
      const ob = g.wallSlots.get(slotKey(c.idx, k));
      if (!ob) { fresh.push(k); continue; }
      if (!def.gate) continue; // частокол: звено уже построено — просто часть сплошной линии
      if (ob.def.gate) err = _t('Здесь уже стоят ворота'); else { if (!replace.includes(ob)) replace.push(ob); fresh.push(k); }
    }
    if (!def.gate && !fresh.length) {
      // кликнув по уже построенному звену, можно продолжить стену от него
      this.wallPick = { chain: c.idx, k: slots[slots.length - 1] };
      err = _t('Здесь уже стоит ограда — кликните, чтобы продолжить стену от этого звена');
    }
    // геометрия, свободно ли место, хватает ли ресурсов
    const geos = def.gate ? [grid.geo(c, slots[0], 2, owned)] : fresh.map(k => grid.geo(c, k, 1, owned));
    if (!err) for (const geo of geos) {
      if (!g.world.landGrid[Math.floor(geo.z / CS) * GW + Math.floor(geo.x / CS)]) { err = _t('Здесь вода'); break; }
      for (const idx of geo.cells) { const o = g.occ[idx]; if (!o) continue; const ob = g.buildingById(o); if (ob && !ob.def.wall && !ob.def.gate) { err = _t('Рядом стоит здание — место занято'); break; } }
      if (err) break;
    }
    const cost: Cost = {}; const mul = def.gate ? 1 : fresh.length;
    for (const r in def.cost) cost[r as Res] = (def.cost[r as Res] ?? 0) * mul;
    const costText = Object.entries(cost).map(([r, v]) => `${v} ${RES_NAME[r as Res].toLowerCase()}`).join(', ');
    if (!err && !g.canAfford(cost)) err = def.gate ? _t('Не хватает ресурсов (нужно: {0})', costText) : _t('Не хватает ресурсов на {0} {1} (нужно: {2})', fresh.length, plural(fresh.length, [_t('звено'), _t('звена'), _t('звеньев')], ['segment', 'segments']), costText);
    // призраки: по одному на каждое новое звено, вдоль границы
    for (let i = 0; i < this.wallGhosts.length; i++) {
      const m = this.wallGhosts[i], geo = geos[i];
      if (!geo) { m.visible = false; continue; }
      const y0 = g.world.heightAt(geo.x0, geo.z0), y1 = g.world.heightAt(geo.x1, geo.z1);
      m.visible = true;
      m.position.set(geo.x, Math.max(0, (y0 + y1) / 2 - 0.04), geo.z);
      m.rotation.set(...wallRot(!def.gate, geo.yaw, Math.min(0.5, Math.max(-0.5, Math.atan2(y1 - y0, geo.len)))));
      m.scale.set(Math.min(1.4, Math.max(0.7, geo.len / (def.gate ? 4 : 2))), 1, 1);
    }
    this.wallPlan = err ? null : { chain: c.idx, fresh, replace, cost, first: slots[0], lastK: slots[slots.length - 1] };
    this.wallInfo = !def.gate && !fresh.length ? '' : def.gate ? _t('Ворота · {0}{1}', costText, replace.length ? _t(' · заменят частокол') : '') : _t('Звеньев: {0} · {1}', fresh.length, costText);
    this.placeOk = !err; this.placeMsg = err ?? '';
    this.setGhostMat(err ? ghostBad : ghostOk);
  }
  private placeWalls(def: BDef) {
    const plan = this.wallPlan, g = this.g; if (!plan) return;
    for (const ob of plan.replace) { g.refund(ob.def.cost, ob.done ? 0.5 : ob.progress < 0.01 ? 1 : 0.75 * (1 - ob.progress)); g.destroyBuilding(ob, true); }
    g.pay(plan.cost);
    let last: Building | null = null;
    if (def.gate) last = g.spawnWall('gate', plan.chain, plan.first);
    else for (const k of plan.fresh) { last = g.spawnWall('palisade', plan.chain, k); g.puff(last.x, 0.5, last.z, 'dust', 3); }
    if (last) { g.puff(last.x, 0.5, last.z, 'dust', 6); sfx.onPlace(last); }
    this.wallAnchor = def.gate ? null : { chain: plan.chain, k: plan.lastK };
    this.updateGhost(); g.emit();
  }
  tryPlace() {
    if (!this.placing || !this.ghost) return;
    this.updateGhost();
    const def = this.placing;
    if (!this.placeOk) {
      if (def.wall && this.wallPick) { this.wallAnchor = this.wallPick; this.updateGhost(); this.g.emit(); return; } // продолжить стену от готового звена
      this.g.notify(this.placeMsg, 'warn'); return;
    }
    if (def.wall || def.gate) { this.placeWalls(def); return; }
    const { cx, cz } = this.ghostCell;
    this.g.pay(def.cost);
    const b = this.g.spawnBuilding(def.id, cx, cz, false, this.placeRot);
    this.g.puff(b.x, 0.5, b.z, 'dust', 8);
    sfx.onPlace(b); // стук молотков: стройка началась
    if (!this.keys.has('ShiftLeft') && !this.keys.has('ShiftRight')) this.cancelPlacing();
    else this.updateGhost();
    this.g.emit();
  }

  /* ---------- команды ---------- */
  commandAt(sx: number, sy: number) {
    const g = this.g;
    const sel = this.selUnits.filter(u => !u.dead && u.team === 'player');
    if (!sel.length) return;
    const vill = sel.filter(u => u.kind === 'villager'), sold = sel.filter(u => u.kind !== 'villager');
    const target = this.pickUnit(sx, sy, u => u.team !== 'player');
    if (target && sold.length) {
      if (target.kind === 'leshy' && g.flags.leshy !== 'hostile' && g.flags.leshy !== 'dead') {
        g.flags.leshy = 'hostile'; g.flags.leshyDecided = true; target.flags.hostile = true; g.notify(_t('Вы напали на Хозяина Рощи! Лес гневается!'), 'bad');
      }
      sold.forEach(u => orderAttack(g, u, target));
      vill.forEach(u => { u.ws = 'seek'; });
      this.pulse(target.x, target.z, 0xff5a4a);
      sfx.onCommand(sold, 'attack');
      return;
    }
    const eb = this.pickEnemyBuilding(sx, sy);
    if (eb && sold.length) { // вражеское здание: бойцы идут с факелами и жгут его (мечом здание не сломать)
      sold.forEach(u => orderAttack(g, u, eb));
      vill.forEach(u => { u.ws = 'seek'; });
      this.pulse(eb.x, eb.z, 0xff8a2a); sfx.onCommand(sold, 'attack');
      return;
    }
    const b = this.pickBuilding(sx, sy);
    if (b) {
      if (!b.done && b.type !== 'tradepier' && vill.length) {
        vill.forEach(u => { if (u.job) { g.unassign(u); } u.order = { type: 'build', target: b }; u.path = []; if (!b.builders.includes(u)) b.builders.push(u); });
        sold.forEach(u => orderMove(g, u, b.door.x + Math.random() * 3, b.door.z + 1));
        this.pulse(b.x, b.z, 0xffd24a); sfx.onCommand(vill, 'build'); return;
      }
      if (b.type === 'townhall' && vill.some(u => u.job)) {
        vill.forEach(u => { g.unassign(u); orderMove(g, u, b.door.x + (Math.random() - 0.5) * 4, b.door.z + 1 + Math.random() * 2); });
        g.notify(_t('Жители вернулись в Градницу и снова свободны'), 'info'); return;
      }
      if (b.done && b.def.prof && vill.length) {
        let ok = 0, full = 0;
        for (const u of vill) {
          if (u.job === b) continue;
          if (g.assign(u, b)) ok++; else full++;
        }
        if (ok) { g.notify(ok === 1 ? _t('1 житель теперь работает: {0}', b.def.name) : _t('{0} жителей теперь работают: {1}', ok, b.def.name), 'good'); this.pulse(b.x, b.z, 0x7dff9a); sfx.onCommand(vill, 'work'); }
        else if (full) g.notify(_t('{0}: нет свободных мест ({1}/{2})', b.def.name, b.workers.length, b.slots), 'warn');
        sold.forEach(u => orderMove(g, u, b.door.x + Math.random() * 3, b.door.z + 1));
        return;
      }
      sel.forEach(u => orderMove(g, u, b.door.x + (Math.random() - 0.5) * 3, b.door.z + 1 + Math.random()));
      return;
    }
    const p = this.groundAt(sx, sy); if (!p) return;
    this.moveGroup(sel, p.x, p.z);
    this.pulse(p.x, p.z, 0x7dff9a);
    sfx.onCommand(sel, 'move');
  }
  moveGroup(sel: Unit[], x: number, z: number, attack = false) {
    const n = sel.length, cols = Math.ceil(Math.sqrt(n));
    if (this.g.storyLockAt(x, z) && this.g.time - (this.g.flags._lockMsg ?? -99) > 6) { // роща и лагерь разбойников пока закрыты сюжетом
      this.g.flags._lockMsg = this.g.time; this.g.notify(_t('Путь туда пока закрыт: эти земли откроются по ходу истории'), 'warn');
    }
    sel.forEach((u, i) => {
      const ox = ((i % cols) - (cols - 1) / 2) * 1.6, oz = (Math.floor(i / cols) - (Math.ceil(n / cols) - 1) / 2) * 1.6;
      let tx = x + ox, tz = z + oz;
      if (this.g.blockedFor(tx, tz, false)) { tx = x; tz = z; }
      if (attack && u.kind !== 'villager') { u.order = { type: 'attackmove', x: tx, z: tz }; u.path = []; u.target = null; }
      else { orderMove(this.g, u, tx, tz); u.ws = 'seek'; u.flags.fleeing = false; }
      u.stance = 'aggr';
    });
  }
  pulse(x: number, z: number, color: number) {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.55, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false }));
    m.position.set(x, this.g.world.heightAt(x, z) + 0.3, z); this.g.scene.add(m);
    this.g.waves.push({ m, t: 1.9, max: 1.2, z: -1 });
  }
  stop() { for (const u of this.selUnits) if (u.team === 'player') { u.path = []; u.order = { type: 'none' }; u.target = null; u.home = { x: u.x, z: u.z }; u.stance = 'aggr'; if (u.kind === 'villager') u.ws = 'seek'; } }
  hold() { for (const u of this.selUnits) if (u.team === 'player' && u.kind !== 'villager') { u.path = []; u.order = { type: 'none' }; u.target = null; u.home = { x: u.x, z: u.z }; u.stance = 'hold'; } this.g.notify(_t('Воины держат позицию'), 'info'); this.g.emit(); }
  toggleAttackMove() { if (this.selUnits.some(u => u.isSoldier)) { this.attackMode = !this.attackMode; this.g.emit(); } }

  /* ---------- события мыши ---------- */
  onDown = (e: MouseEvent) => {
    if (this.g.inputLocked) return;
    this.mouse.x = e.clientX; this.mouse.y = e.clientY; this.mouse.inside = true; this.mouse.seen = true;
    if (e.button === 0) {
      this.lmb = { down: true, x: e.clientX, y: e.clientY, box: false };
      if (this.placing) this.tryPlace();
    } else if (e.button === 2) {
      this.rmb = { down: true, x: e.clientX, y: e.clientY, moved: false, lx: e.clientX, ly: e.clientY };
    } else if (e.button === 1) {
      e.preventDefault(); this.mmb = { down: true, lx: e.clientX, ly: e.clientY };
    }
  };
  onMove = (e: MouseEvent) => { this.mouse.x = e.clientX; this.mouse.y = e.clientY; this.mouse.inside = true; this.mouse.seen = true; };
  onWinMove = (e: MouseEvent) => {
    if (this.lmb.down && !this.placing) {
      const dx = e.clientX - this.lmb.x, dy = e.clientY - this.lmb.y;
      if (!this.lmb.box && Math.hypot(dx, dy) > 7) this.lmb.box = true;
      if (this.lmb.box) {
        const r = this.g.container.getBoundingClientRect();
        const x0 = Math.min(this.lmb.x, e.clientX) - r.left, y0 = Math.min(this.lmb.y, e.clientY) - r.top;
        Object.assign(this.boxEl.style, { display: 'block', left: x0 + 'px', top: y0 + 'px', width: Math.abs(dx) + 'px', height: Math.abs(dy) + 'px' });
      }
    }
    if (this.rmb.down) {
      const dx = e.clientX - this.rmb.lx, dy = e.clientY - this.rmb.ly;
      if (!this.rmb.moved && Math.hypot(e.clientX - this.rmb.x, e.clientY - this.rmb.y) > 6) this.rmb.moved = true;
      if (this.rmb.moved) this.pan(-dx, -dy, settings.camSpeed);
      this.rmb.lx = e.clientX; this.rmb.ly = e.clientY;
    }
    if (this.mmb.down) {
      const c = this.g.cam;
      c.ty -= (e.clientX - this.mmb.lx) * 0.006 * settings.camSpeed;
      c.tp = clamp(c.tp + (e.clientY - this.mmb.ly) * 0.005, 0.32, 1.38);
      this.mmb.lx = e.clientX; this.mmb.ly = e.clientY;
    }
  };
  pan(dx: number, dy: number, mul = 1) {
    const c = this.g.cam, k = c.dist * 0.0021 * mul;
    const fx = -Math.sin(c.ty), fz = -Math.cos(c.ty), rx = Math.cos(c.ty), rz = -Math.sin(c.ty);
    const fk = k / Math.max(0.35, Math.sin(c.tp));
    c.tx = clamp(c.tx + rx * dx * k - fx * dy * fk, 2, W - 2); c.tz = clamp(c.tz + rz * dx * k - fz * dy * fk, 2, H - 2);
    c.x = c.tx; c.z = c.tz;
  }
  onUp = (e: MouseEvent) => {
    const g = this.g;
    if (e.button === 0 && this.lmb.down) {
      const wasBox = this.lmb.box; this.lmb.down = false; this.boxEl.style.display = 'none'; (this as any)._lc = null;
      if (this.placing) return;
      if (e.target !== this.el && !wasBox) return;
      if (wasBox) {
        const x0 = Math.min(this.lmb.x, e.clientX), x1 = Math.max(this.lmb.x, e.clientX), y0 = Math.min(this.lmb.y, e.clientY), y1 = Math.max(this.lmb.y, e.clientY);
        const list = g.units.filter(u => { if (u.dead || u.team !== 'player') return false; const p = this.project(u.x, u.y + u.bodyH * 0.45, u.z); return p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1; });
        if (list.length) {
          const soldiers = list.filter(u => u.kind !== 'villager');
          this.selectUnits(soldiers.length && !e.shiftKey && list.length > soldiers.length ? soldiers : list, e.shiftKey);
        }
        return;
      }
      this.leftClick(e.clientX, e.clientY, e.shiftKey);
    } else if (e.button === 2 && this.rmb.down) {
      const moved = this.rmb.moved; this.rmb.down = false;
      if (e.target !== this.el) return;
      if (moved) return;
      if (this.placing) { this.cancelPlacing(); sfx.cancel(); return; }
      if (this.attackMode) { this.attackMode = false; g.emit(); return; }
      this.commandAt(e.clientX, e.clientY);
    } else if (e.button === 1) this.mmb.down = false;
  };
  leftClick(sx: number, sy: number, shift: boolean) {
    const g = this.g;
    if (this.attackMode) {
      const p = this.groundAt(sx, sy);
      if (p) { const sol = this.selUnits.filter(u => u.isSoldier); this.moveGroup(sol, p.x, p.z, true); this.pulse(p.x, p.z, 0xff5a4a); sfx.onCommand(sol, 'attack'); }
      this.attackMode = false; g.emit(); return;
    }
    const u = this.pickUnit(sx, sy);
    if (u) { if (u.team === 'player') this.selectUnits([u], shift); else this.selectOther(u); return; }
    const b = this.pickBuilding(sx, sy);
    if (b) { this.selectBuilding(b); return; }
    const idol = this.pickIdol(sx, sy);
    if (idol >= 0) { this.selectZone(idol); this.showIdolLabel(idol); return; }
    const p = this.groundAt(sx, sy);
    if (p) { const zi = g.world.zoneAt(p.x, p.z); if (g.world.landGrid[Math.floor(p.z / CS) * GW + Math.floor(p.x / CS)]) { this.selectZone(zi); return; } }
    this.clearSel();
  }
  onWheel = (e: WheelEvent) => {
    if (this.g.inputLocked) { e.preventDefault(); return; }
    e.preventDefault();
    // пока держим призрак здания — колесо поворачивает его на 90°, а не приближает камеру
    if (this.placing) { const now = performance.now(); if (now - this.wheelT > 90) { this.wheelT = now; this.rotatePlacing(e.deltaY > 0 ? 1 : -1); } return; }
    const c = this.g.cam;
    c.td = clamp(c.td * Math.exp(e.deltaY * 0.0011 * settings.zoomSpeed), CAM_MIN_DIST, CAM_MAX_DIST);
  };

  /* ---------- сенсорные события ---------- */
  centerMouse() { const r = this.rect(); this.mouse.x = r.left + r.width / 2; this.mouse.y = r.top + r.height * 0.46; }
  boxSelect(x0: number, y0: number, x1: number, y1: number, add: boolean) {
    const ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1);
    const list = this.g.units.filter(u => { if (u.dead || u.team !== 'player') return false; const p = this.project(u.x, u.y + u.bodyH * 0.45, u.z); return p.x >= ax && p.x <= bx && p.y >= ay && p.y <= by; });
    if (list.length) { const sol = list.filter(u => u.kind !== 'villager'); this.selectUnits(sol.length && list.length > sol.length ? sol : list, add); }
  }
  /** Масштаб панорамирования «палец = карта» */
  touchPanK() { const r = this.rect(); return (2 * Math.tan((this.g.camera.fov * Math.PI) / 360)) / (0.0021 * r.height); }
  onTouchStart = (e: TouchEvent) => {
    if (this.g.inputLocked) { e.preventDefault(); return; }
    e.preventDefault(); this.touchMode = true; this.mouse.inside = false;
    for (const t of Array.from(e.changedTouches)) this.tpts.set(t.identifier, { x: t.clientX, y: t.clientY });
    if (this.tpts.size === 1) {
      const t = e.changedTouches[0];
      this.tmode = 'pending'; this.tstart = { x: t.clientX, y: t.clientY, t: performance.now() }; this.tlast = { x: t.clientX, y: t.clientY };
      clearTimeout(this.longT);
      if (!this.placing) this.longT = window.setTimeout(() => {
        if (this.tmode === 'pending') { this.tmode = 'box'; try { navigator.vibrate?.(15); } catch { /* ignore */ } this.drawBox(this.tlast.x, this.tlast.y); }
      }, 480);
    } else if (this.tpts.size >= 2) {
      clearTimeout(this.longT); this.boxEl.style.display = 'none';
      this.tmode = 'pinch'; this.initPinch();
    }
  };
  initPinch() {
    const [a, b] = Array.from(this.tpts.values());
    this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, ang: Math.atan2(b.y - a.y, b.x - a.x), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }
  drawBox(x: number, y: number) {
    const r = this.g.container.getBoundingClientRect();
    const x0 = Math.min(this.tstart.x, x) - r.left, y0 = Math.min(this.tstart.y, y) - r.top;
    Object.assign(this.boxEl.style, { display: 'block', left: x0 + 'px', top: y0 + 'px', width: Math.abs(x - this.tstart.x) + 'px', height: Math.abs(y - this.tstart.y) + 'px' });
  }
  onTouchMove = (e: TouchEvent) => {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) if (this.tpts.has(t.identifier)) this.tpts.set(t.identifier, { x: t.clientX, y: t.clientY });
    const c = this.g.cam;
    if (this.tmode === 'pinch' && this.tpts.size >= 2) {
      const [a, b] = Array.from(this.tpts.values());
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, ang = Math.atan2(b.y - a.y, b.x - a.x), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const ratio = d / this.pinch.dist;
      c.td = clamp(c.td / Math.pow(ratio, settings.zoomSpeed), CAM_MIN_DIST, CAM_MAX_DIST); c.dist = c.td;
      let da = ang - this.pinch.ang; if (da > Math.PI) da -= Math.PI * 2; if (da < -Math.PI) da += Math.PI * 2;
      c.ty += da * -1; c.yaw = c.ty;
      this.pan(-(mx - this.pinch.mx), -(my - this.pinch.my), this.touchPanK() * settings.camSpeed);
      this.pinch = { dist: d, ang, mx, my };
      return;
    }
    const t = e.changedTouches[0]; if (!t || this.tpts.size !== 1) return;
    const x = t.clientX, y = t.clientY;
    if (this.tmode === 'pending' && Math.hypot(x - this.tstart.x, y - this.tstart.y) > 10) { this.tmode = 'pan'; clearTimeout(this.longT); }
    if (this.tmode === 'pan') this.pan(-(x - this.tlast.x), -(y - this.tlast.y), this.touchPanK() * settings.camSpeed);
    else if (this.tmode === 'box') this.drawBox(x, y);
    this.tlast = { x, y };
  };
  onTouchEnd = (e: TouchEvent) => {
    e.preventDefault();
    const ended = Array.from(e.changedTouches);
    for (const t of ended) this.tpts.delete(t.identifier);
    clearTimeout(this.longT);
    if (this.tpts.size >= 2) { this.initPinch(); return; }
    if (this.tpts.size === 1) { this.tmode = 'none'; return; }
    const mode = this.tmode; this.tmode = 'none';
    const t = ended[0]; if (!t || e.type === 'touchcancel') { this.boxEl.style.display = 'none'; return; }
    if (mode === 'box') { this.boxEl.style.display = 'none'; this.boxSelect(this.tstart.x, this.tstart.y, t.clientX, t.clientY, false); return; }
    if (mode === 'pending') this.touchTap(t.clientX, t.clientY);
  };
  touchTap(x: number, y: number) {
    this.mouse.x = x; this.mouse.y = y;
    if (this.placing) return;
    if (this.attackMode) { this.leftClick(x, y, false); return; }
    const sel = this.selUnits.filter(u => !u.dead && u.team === 'player');
    if (!sel.length) { this.leftClick(x, y, false); return; }
    const vill = sel.filter(u => u.kind === 'villager'), sold = sel.filter(u => u.kind !== 'villager');
    const own = this.pickUnit(x, y, u => u.team === 'player', 14);
    if (own) { this.selectUnits([own]); return; }
    const foe = this.pickUnit(x, y, u => u.team !== 'player', 14);
    if (foe) { if (sold.length) this.commandAt(x, y); else this.leftClick(x, y, false); return; }
    if (sold.length && this.pickEnemyBuilding(x, y)) { this.commandAt(x, y); return; }
    const b = this.pickBuilding(x, y);
    if (b) {
      if (!b.done && vill.length) this.commandAt(x, y);
      else if (b.done && b.def.prof && vill.length) this.commandAt(x, y);
      else if (b.type === 'townhall' && vill.some(u => u.job)) this.commandAt(x, y);
      else this.selectBuilding(b);
      return;
    }
    this.commandAt(x, y);
  }
  confirmPlace() { if (this.placing) { this.updateGhost(); this.tryPlace(); } }
  wheelT = 0;
  onKey = (e: KeyboardEvent) => {
    if (this.g.inputLocked) return;
    const t = e.target as HTMLElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    this.keys.add(e.code);
    const g = this.g;
    // Esc: отмена стройки / атаки-марша. Всё остальное (закрыть окно, открыть меню) решает интерфейс — см. GameApp.tsx
    if (e.code === 'Escape') { if (this.placing) this.cancelPlacing(); else if (this.attackMode) { this.attackMode = false; g.emit(); } }
    if (e.code === 'Space') { e.preventDefault(); const b = this.selBuilding; if (b) g.centerOn(b.x, b.z); else if (this.selUnits[0]) g.centerOn(this.selUnits[0].x, this.selUnits[0].z); else g.centerOn(g.townhall.x, g.townhall.z); }
    if (e.code === 'KeyR' && this.placing) this.rotatePlacing(e.shiftKey ? -1 : 1);
    if (e.code === 'KeyU' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) g.toggleUi(); // скрыть / показать интерфейс
    if (e.code === 'KeyX') this.stop();
    if (e.code === 'KeyH') this.hold();
    if (e.code === 'KeyF') this.toggleAttackMove();
    if (e.code === 'KeyP') { if (g.started) { g.paused = !g.paused; g.emit(); } }
    if (e.code === 'Digit1') { g.speed = 1; g.emit(); }
    if (e.code === 'Digit2') { g.speed = 2; g.emit(); }
    if (e.code === 'Digit3') { g.speed = 4; g.emit(); }
    if (e.code === 'Home') g.centerOn(g.townhall.x, g.townhall.z);
    if (e.code.startsWith('Arrow')) e.preventDefault();
  };
  onKeyUp = (e: KeyboardEvent) => { this.keys.delete(e.code); };

  /* ---------- каждый кадр ---------- */
  update(dt: number) {
    if (this.g.inputLocked) return;
    const c = this.g.cam, k = this.keys;
    let mx = 0, mz = 0;
    if (k.has('KeyW')) mz += 1;
    if (k.has('KeyS')) mz -= 1;
    if (k.has('KeyA')) mx -= 1;
    if (k.has('KeyD')) mx += 1;
    // стрелки двигают камеру в 4 раза медленнее, чем WASD (для точной подгонки вида)
    let ax = 0, az = 0;
    if (k.has('ArrowUp')) az += 1;
    if (k.has('ArrowDown')) az -= 1;
    if (k.has('ArrowLeft')) ax -= 1;
    if (k.has('ArrowRight')) ax += 1;
    if (settings.edgeScroll && !this.touchMode && this.mouse.inside && this.mouse.seen && !this.rmb.down && !this.mmb.down && !this.lmb.box && document.hasFocus()) {
      const r = this.rect(), m = 10;
      if (this.mouse.x < r.left + m) mx -= 1; if (this.mouse.x > r.right - m) mx += 1;
      if (this.mouse.y < r.top + m) mz += 1; if (this.mouse.y > r.bottom - m) mz -= 1;
    }
    if (k.has('KeyQ')) c.ty += dt * 1.7;
    if (k.has('KeyE')) c.ty -= dt * 1.7;
    if (mx || mz || ax || az) {
      const sp = c.td * 0.9 * (k.has('ShiftLeft') ? 2 : 1) * dt;
      const fx = -Math.sin(c.ty), fz = -Math.cos(c.ty), rx = Math.cos(c.ty), rz = -Math.sin(c.ty);
      const px = mx + ax * ARROW_K, pz = mz + az * ARROW_K;
      c.tx = clamp(c.tx + (rx * px + fx * pz) * sp, 2, W - 2); c.tz = clamp(c.tz + (rz * px + fz * pz) * sp, 2, H - 2);
    }
    if (this.placing) { if (this.touchMode) this.centerMouse(); this.updateGhost(); }
  }
  updateOverlays() {
    const g = this.g;
    this.updateIdolLabel();
    const rings = this.rings, n = this.selUnits.length + (this.selOther ? 1 : 0);
    let k = 0;
    this.shapes.begin();
    _qY.setFromAxisAngle(_yUp, g.cam.yaw + Math.PI); // «верх» фигуры — вверх по экрану при любом повороте камеры
    for (let i = 0; i < n && k < RING_CAP; i++) {
      const u = i < this.selUnits.length ? this.selUnits[i] : this.selOther;
      if (!u || u.dead) continue;
      const sc = Math.max(0.5, u.bodyH * (u.kind === 'leshy' ? 0.85 : u.kind === 'totem' ? 0.32 : 0.5));
      const col = u.team === 'player' ? RING_PLAYER : u.team === 'enemy' || u.flags.hostile ? RING_HOSTILE : RING_NEUTRAL, shape = SHAPE_OF[u.kind];
      // rx/ry/rz — положение, в котором юнит реально нарисован в этом кадре (интерполяция фиксированного шага): кольцо идёт вместе с моделью
      if (shape) { this.shapes.add(shape, _m4.compose(_p3.set(u.rx, u.ry + 0.12, u.rz), _qY, _s3.set(sc, sc, sc)), col); continue; } // военный юнит — фигура своей специальности
      rings.setMatrixAt(k, _m4.compose(_p3.set(u.rx, u.ry + 0.12, u.rz), _qI, _s3.set(sc, sc, sc)));
      rings.setColorAt(k, col);
      k++;
    }
    this.shapes.end();
    if (k !== rings.count || k > 0) {
      rings.count = k;
      for (const at of [rings.instanceMatrix, rings.instanceColor!]) { at.clearUpdateRanges(); if (k > 0) at.addUpdateRange(0, k * at.itemSize); at.needsUpdate = true; }
    }
    const b = this.selBuilding;
    if (b && !b.dead) {
      this.frame.visible = true;
      const w = b.seg ? b.seg.len : b.w * CS, h = b.seg ? 1.4 : b.h * CS, y = b.group.position.y + 0.3;
      const f = this.frame.children as THREE.Mesh[];
      this.frame.position.set(b.x, 0, b.z); this.frame.rotation.y = b.seg ? b.seg.yaw : 0; // рамка звена ограды повёрнута вдоль границы
      f[0].position.set(0, y, -h / 2); f[0].scale.set(w + 0.07, 1, 1);
      f[1].position.set(0, y, h / 2); f[1].scale.set(w + 0.07, 1, 1);
      f[2].position.set(-w / 2, y, 0); f[2].scale.set(h + 0.07, 1, 1); f[2].rotation.y = Math.PI / 2;
      f[3].position.set(w / 2, y, 0); f[3].scale.set(h + 0.07, 1, 1); f[3].rotation.y = Math.PI / 2;
    } else this.frame.visible = false;
    if (this.selZone !== null) {
      const z = ZONES[this.selZone]; const p = g.zonePoint(this.selZone);
      void z; this.zoneRing.visible = false; void p;
    } else this.zoneRing.visible = false;
  }
}
