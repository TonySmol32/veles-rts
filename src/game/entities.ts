import * as THREE from 'three';
import { BDEFS, UDEFS, unitTitle, type BDef, type ProfId, type Res, type UDef } from './defs';
import { makeName, makeBanditName, randomFemale } from './names';
import { makeAnimal, makeLeshy, makeTotem, pose, setCarry, type Parts, boxG } from './models';
import { makeSoldierModel, makeVillagerModel } from './humans';
import { makeBuildingModel, makeScaffold, emptyScaffold } from './buildings';
import { CS, GW } from './world';
import { unitScale, unitHeight, MOVE_K } from './scale';
import { newCombatState, type CombatState } from '../combat/combat';
import { _t } from '../i18n';
import { freezeModel, pruneTinyShadows, skipWhenHidden } from './matfreeze';

/** радиус «кольца сопротивления» бойца (боевая система): на каком расстоянии друг от друга встают противники */
const BODY_R: Record<string, number> = { wolf: 0.3, boar: 0.32, bear: 0.55, leshy: 0.8, deer: 0.3 };

export type Team = 'player' | 'enemy' | 'wild';
export interface Order { type: 'none' | 'move' | 'attack' | 'attackmove' | 'build' | 'capture' | 'interact' | 'raid' | 'guard' | 'repair' | 'douse'; target?: any; x?: number; z?: number; zone?: number; fx?: number; fz?: number }

let uid = 1;
/** Счётчик id юнитов и зданий: сохранения выставляют его перед созданием сущности, чтобы она получила прежний id (см. save.ts) */
export const getUid = () => uid;
export const setUid = (n: number) => { uid = n; };
const hpBg = new THREE.MeshBasicMaterial({ color: 0x120a0a, depthTest: false, transparent: true, opacity: 0.8 });
const hpGreen = new THREE.MeshBasicMaterial({ color: 0x5ee05e, depthTest: false });
const hpRed = new THREE.MeshBasicMaterial({ color: 0xe05e4e, depthTest: false });
const hpBlue = new THREE.MeshBasicMaterial({ color: 0xf0c050, depthTest: false });

export function makeBar(w = 1.1) {
  const g = new THREE.Group();
  const bg = new THREE.Mesh(boxG(w + 0.1, 0.16, 0.02), hpBg); bg.renderOrder = 20;
  const fg = new THREE.Mesh(boxG(1, 0.1, 0.02), hpGreen); fg.renderOrder = 21;
  g.add(bg, fg);
  g.userData = { fg, w };
  g.visible = false;
  skipWhenHidden(g); // полоска скрыта почти всегда — её узлы в обходе матриц не участвуют
  return g;
}
export function setBar(bar: THREE.Group, frac: number, kind: 'hp' | 'prog' = 'hp') {
  const fg = bar.userData.fg as THREE.Mesh, w = bar.userData.w as number;
  frac = Math.max(0.001, Math.min(1, frac));
  fg.scale.x = w * frac; fg.position.x = -w / 2 + (w * frac) / 2;
  fg.material = kind === 'prog' ? hpBlue : frac > 0.5 ? hpGreen : hpRed;
}

export class Unit {
  id = uid++;
  kind: string; def: UDef; team: Team;
  x = 0; z = 0; y = 0; rot = 0;
  hp: number; maxHp: number;
  group = new THREE.Group();
  parts!: Parts;
  bar = makeBar();
  prof: ProfId = 'free';
  job: Building | null = null;
  path: { x: number; z: number }[] = [];
  pi = 0; repath = 0;
  order: Order = { type: 'none' };
  target: Unit | Building | null = null;
  cd = 0; stance: 'aggr' | 'hold' = 'aggr';
  ws = 'seek'; wt = 0; carry: { res: Res; amt: number; extra?: Partial<Record<Res, number>> } | null = null; site: any = null;
  home = { x: 0, z: 0 }; wanderT = 0; zone = 0;
  state = 'idle'; deadT = 0; dead = false; ph = Math.random() * 6;
  selected = false; seed = Math.floor(Math.random() * 1000);
  provoked: Unit | null = null; fleeT = 0; lastHit = 99; carcass = false; loot = 0;
  attackPh = 0; swing = 0; speedMul = 1; zoneT = 0;
  flags: Record<string, any> = {};
  killedBy: Unit | null = null;
  female = false; name = '';
  /** высота тела в мировых единицах (для полосок здоровья, прицеливания, выбора) */
  bodyH = 1;
  /** уровень детализации модели (см. lod.ts) и накопленное время для редкой анимации на LOD1 */
  lod = 0; lodAcc = 0; lodTick = 0;
  /** сколько кадров подряд юнит закрыт горой / домом (occlusion.ts): прячем после 3 */
  occN = 0;
  /** боевая система (src/combat): очередь ударов, отлёты, смерть; радиус тела; фаза процедурного удара у зверей */
  cb: CombatState = newCombatState();
  radius = 0.25; atkPh = 0;
  /** состояние на начало последнего шага симуляции (для интерполяции при фиксированном шаге 30 Гц, см. Game.loop) и то, что реально нарисовано */
  px = 0; py = 0; pz = 0; pr = 0; rx = 0; ry = 0; rz = 0; rr = 0;
  /** кэш поиска цели (ai.acquire): время последнего поиска, радиус, результат */
  acqT = -1; acqR = 0; acqRes: Unit | Building | null = null;
  /** «путь не нашёлся»: до какого времени игры не искать повторно в ту же точку (ai.moveTo) */
  pfT = -1; pfX = 0; pfZ = 0;
  constructor(kind: string, team: Team, x: number, z: number, female?: boolean) {
    this.kind = kind; this.def = UDEFS[kind]; this.team = team;
    this.px = this.rx = x; this.pz = this.rz = z;
    if (team === 'player' || ['bandit', 'banditarcher', 'ataman'].includes(kind)) {
      this.female = team === 'player' ? (female ?? randomFemale()) : false;
      this.name = team === 'player' ? makeName(this.female) : makeBanditName();
    } else if (kind === 'leshy') this.name = _t('Боровик');
    if (kind === 'ataman') this.name = _t('Кудеяр');
    this.x = x; this.z = z;
    this.hp = this.maxHp = this.def.hp;
    this.home = { x, z };
    this.buildModel();
    this.group.add(this.bar);
    this.group.userData.unit = this;
  }
  buildModel() {
    if (this.parts) { this.group.remove(this.parts.root); this.parts.rig?.dispose(); } // старый скелет — на выброс: освобождаем его костную текстуру
    const k = this.kind;
    if (k === 'villager') this.parts = makeVillagerModel(this.prof, this.seed, this.female);
    else if (k === 'leshy') this.parts = makeLeshy();
    else if (k === 'totem') this.parts = makeTotem();
    else if (['wolf', 'bear', 'deer', 'boar'].includes(k)) this.parts = makeAnimal(k);
    else this.parts = makeSoldierModel(k, this.female, this.seed);
    // размеры существ подобраны под двери GLB-зданий (см. scale.ts)
    const sc = unitScale(k, this.def.scale ?? 1);
    this.bodyH = unitHeight(k, this.def.scale ?? 1);
    this.parts.root.scale.multiplyScalar(sc); this.lod = 0; this.lodAcc = 0;
    if (this.parts.rig) pruneTinyShadows(this.parts.root); // мелочь на юните (пряжки, наконечники) в карту теней не идёт — меньше draw call'ов в проходе теней
    this.radius = (BODY_R[k] ?? 0.24) * (k === 'leshy' ? 1 : Math.max(1, (this.def.scale ?? 1) * 0.9));
    this.group.add(this.parts.root);
    this.bar.position.y = this.bodyH + (k === 'leshy' ? 0.5 : k === 'totem' ? 0.7 : 0.32);
    this.bar.scale.setScalar(k === 'leshy' ? 1.2 : k === 'totem' ? 1.5 : 0.7);
    if (this.carry) setCarry(this.parts, this.carry.res);
  }
  /** Юнит окончательно уходит из игры: снимаем с него то, что не освобождается само (костная текстура скелета). */
  dispose() { this.parts?.rig?.dispose(); }
  setKind(kind: string) {
    this.kind = kind; this.def = UDEFS[kind];
    const frac = this.hp / this.maxHp;
    this.maxHp = this.def.hp; this.hp = this.maxHp * Math.max(0.5, frac);
    this.buildModel();
  }
  setProf(p: ProfId) { if (this.prof === p) return; this.prof = p; if (this.kind === 'villager') this.buildModel(); }
  /** Должность / вид с учётом пола: «Лесорубка», «Копейщик» */
  get title() { return unitTitle(this.kind, this.prof, this.female); }
  /** «Любава (Лесорубка)» */
  get label() { return this.name ? `${this.name}` : this.def.name; }
  get verbDied() { return this.female ? _t('погибла') : _t('погиб'); }
  get isSoldier() { return this.team === 'player' && this.kind !== 'villager'; }
  animate(dt: number, mode: string) {
    if (this.kind === 'totem') return; // неподвижный столб
    this.parts.rig?.setAlt((this.flags.alt as string | undefined) ?? null); // факел / ведро в руке
    if (this.parts.rig) { if (this.group.visible) this.parts.rig.step(dt, mode, this.def.speed * this.speedMul); return; }
    if (mode === 'attack' && this.cb.plan && !this.flags.bld) { pose(this.parts, 'attack', this.atkPh, undefined); return; } // удар зверя / Хозяина Рощи: фаза идёт от боевой очереди
    this.ph += dt * (mode === 'walk' ? (this.def.speed > 4 ? 13 : 10.5) * MOVE_K : mode === 'attack' ? 4.5 : mode === 'work' ? 5 : 2);
    pose(this.parts, mode, this.ph, undefined);
  }
}

/** Звено ограды на границе района (см. walls.ts): положение, поворот вдоль границы, наклон по рельефу, клетки под хордой. */
export interface WallSeg {
  chain: number; k: number; span: number; x0: number; z0: number; x1: number; z1: number; x: number; z: number; len: number;
  yaw: number; tilt: number; nx: number; nz: number; cells: number[]; zone: number;
}

/** Поворот модели звена ограды. Частокол развёрнут «лицом» НАРУЖУ (от нашего района), раньше смотрел внутрь: разворот на 180° вокруг вертикальной оси,
 *  поэтому наклон по рельефу меняет знак (склон остаётся тем же). Ворота — как были. */
export function wallRot(palisade: boolean, yaw: number, tilt: number): [number, number, number] { return palisade ? [0, yaw + Math.PI, -tilt] : [0, yaw, tilt]; }

export class Building {
  id = uid++;
  type: string; def: BDef;
  cx: number; cz: number; w: number; h: number;
  x: number; z: number;
  done = false; progress = 0; hp: number; maxHp: number; level = 1;
  /** игровое время достройки (для троп между домами, см. villagepaths.ts); −1 — ещё не достроено */
  doneAt = -1;
  workers: Unit[] = []; builders: Unit[] = [];
  /** ремонт заказан (ресурсы уплачены) и крестьяне, которые чинят здание */
  repairReq = false; repairers: Unit[] = [];
  group = new THREE.Group();
  model!: THREE.Group; scaffold: THREE.Group;
  bar = makeBar(2.4);
  zone = 0; dead = false;
  queue: { kind: string; t: number; total: number }[] = [];
  research: { id: string; t: number; total: number } | null = null;
  cd = 0; growT = 0; spot: { x: number; z: number } | null = null; door = { x: 0, z: 0 };
  /** LOD / отсечение здания (bldLod.ts): уровень 0–2 с гистерезисом, применённое состояние (0 — рисуется мешем, 1–2 — инстанс, 3 — закрыто), счётчик подтверждений «закрыто» */
  lod = 0; lodApplied = 0; occN = 0;
  smokeT = 0; smokeAt: number[][] = []; selected = false; stallMsg = '';
  buff = 0; ritualT = 0;
  /** дозорная башня: таймер осмотра, «тревога включена», сколько секунд вокруг спокойно */
  watchT = 0; alarmOn = false; calmFor = 0; alarmAt = -1e9;
  /** высота модели над основанием; жаровня «Сигнального огня» — над крышей башни (создаётся при первом показе, см. game.ts → beaconVisual) */
  top = 0; beacon: THREE.Group | null = null; beaconT = 0;
  /** откуда летит стрела (для башен): смещение от центра здания */
  shootFrom = [0, 6, 0];
  /** сборка лесов: 0 — нет, 1 — собраны (растёт во время стройки, убывает после завершения) */
  scaffoldT = 0;
  /** поворот здания: 0..3 (×90°); при нечётном w и h меняются местами, «лицо» здания смотрит на +Z → +X → −Z → −X */
  rot = 0;
  /** звено ограды (частокол / ворота) на границе района; у обычных зданий — undefined */
  seg?: WallSeg;
  /** клетки сетки, которые занимает здание (для проходимости); у ограды — клетки под хордой */
  cells: number[] = [];
  /** растяжение модели вдоль оси X (звено ограды подгоняется по длине хорды) */
  sx = 1;
  /** чьё здание: вражеские (лагерь разбойников) лежат отдельно, в g.enemyBuildings; piece — имя узла в razboi-camp.glb */
  team: 'player' | 'enemy' = 'player'; piece = '';
  /** вышка разбойников: лучник на площадке (отдельный юнит со своим здоровьем) и высота площадки над основанием */
  archer: Unit | null = null; floorY = 0;
  /** горение: брошенные факелы (упавшие / в полёте), время с последнего, горит ли, заказано ли тушение, кто тушит, прогресс тушения; визуал пламени */
  torches = 0; torchIn = 0; torchT = 0; burning = false; burnT = 0; douseReq = false; dousers: Unit[] = []; douseP = 0; flames: any = null;
  constructor(type: string, cx: number, cz: number, preDone = false, rot = 0, seg?: WallSeg) {
    this.type = type; this.def = BDEFS[type];
    this.rot = ((rot % 4) + 4) % 4;
    const odd = this.rot % 2 === 1;
    this.cx = cx; this.cz = cz; this.w = odd ? this.def.size[1] : this.def.size[0]; this.h = odd ? this.def.size[0] : this.def.size[1];
    this.x = (cx + this.w / 2) * CS; this.z = (cz + this.h / 2) * CS;
    this.maxHp = this.hp = this.def.hp;
    const ang = (this.rot * Math.PI) / 2, fs = Math.sin(ang), fc = Math.cos(ang);
    const reach = ((odd ? this.w : this.h) * CS) / 2 + 1.1;
    this.door = { x: this.x + fs * reach, z: this.z + fc * reach };
    if (seg) {
      this.seg = seg; this.x = seg.x; this.z = seg.z; this.cx = Math.floor(seg.x / CS); this.cz = Math.floor(seg.z / CS);
      this.door = { x: seg.x + seg.nx * 1.9, z: seg.z + seg.nz * 1.9 }; // дверь — со стороны своего района
      this.cells = seg.cells.slice();
      this.sx = Math.min(1.4, Math.max(0.7, seg.len / (this.def.gate ? 4 : 2)));
    } else for (let j = 0; j < this.h; j++) for (let i = 0; i < this.w; i++) this.cells.push((cz + j) * GW + cx + i);
    this.model = makeBuildingModel(type);
    if (seg) this.model.rotation.set(...wallRot(type === 'palisade', seg.yaw, seg.tilt)); else this.model.rotation.y = ang;
    this.group.add(this.model);
    if (this.model.userData.staticModel) freezeModel(this.model); // GLB-дом неподвижен: его ~135 узлов не пересчитываются каждый кадр (matfreeze.ts)
    const top = new THREE.Box3().setFromObject(this.model).max.y; this.top = top;
    this.scaffold = this.def.wall || this.def.gate ? emptyScaffold() : makeScaffold(this.w * CS * 0.95, this.h * CS * 0.95, Math.min(7.5, Math.max(2.2, top * 0.85)));
    skipWhenHidden(this.scaffold); // леса (сотни досок) после стройки скрыты — поддерево не обходится, пока они не нужны
    this.scaffold.visible = !preDone;
    const tw = this.model.userData.tower as number[] | undefined;
    if (tw) this.shootFrom = [tw[0] * fc + tw[2] * fs, tw[1], -tw[0] * fs + tw[2] * fc];
    this.group.add(this.scaffold);
    this.group.add(this.bar);
    this.bar.position.set(0, seg ? Math.max(1.6, top + 0.7) : 4.6, 0); // у низкой ограды полоска здоровья — прямо над ней
    this.smokeAt = ((this.model.userData.smoke ?? []) as number[][]).map(p => [p[0] * fc + p[2] * fs, p[1], -p[0] * fs + p[2] * fc]);
    this.group.userData.building = this;
    this.setProgress(preDone ? 1 : 0);
    if (preDone) { this.done = true; this.progress = 1; }
  }
  /** Заменяет модель-заглушку настоящей GLB-моделью, когда та догрузилась. Возвращает true, если замена выполнена. */
  swapModel(): boolean {
    const nm = makeBuildingModel(this.type);
    if (nm.userData.standin) return false;
    const old = this.model;
    this.group.remove(old);
    nm.rotation.copy(old.rotation); nm.scale.copy(old.scale); nm.visible = old.visible;
    this.model = nm; this.group.add(nm);
    if (nm.userData.staticModel) freezeModel(nm);
    const nt = new THREE.Box3().setFromObject(nm).max.y - this.group.position.y; if (nt > 0.5) { this.top = nt; if (this.beacon) this.beacon.position.y = nt - 0.15; }
    const ang = (this.rot * Math.PI) / 2, fs = Math.sin(ang), fc = Math.cos(ang);
    const tw = nm.userData.tower as number[] | undefined;
    if (tw) this.shootFrom = [tw[0] * fc + tw[2] * fs, tw[1], -tw[0] * fs + tw[2] * fc];
    this.smokeAt = ((nm.userData.smoke ?? []) as number[][]).map(p => [p[0] * fc + p[2] * fs, p[1], -p[0] * fs + p[2] * fc]);
    return true;
  }
  get slots() { return this.def.slots > 0 ? this.def.slots + (this.level - 1) : 0; }
  /** леса собираются, пока здание строится, и разбираются, когда оно готово */
  animScaffold(dt: number) {
    const want = this.done ? 0 : 1, prev = this.scaffoldT;
    if (prev === want) return;
    const rate = this.done ? 1 / 3.2 : 1 / 4.5;
    this.scaffoldT = want > prev ? Math.min(1, prev + dt * rate) : Math.max(0, prev - dt * rate);
    (this.scaffold.userData.setAssembly as (t: number) => void)(this.scaffoldT);
    this.scaffold.visible = this.scaffoldT > 0.001;
  }
  setProgress(p: number) {
    this.progress = p;
    const done = p >= 1;
    this.model.scale.set(this.sx, done ? 1 : 0.08 + 0.92 * p, 1);
    this.model.visible = true;
  }
}
