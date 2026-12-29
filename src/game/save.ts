import type { Game } from './game';
import { Unit, Building, setUid, getUid, type WallSeg } from './entities';
import { DAY_LEN, START_RES, MAPCFG, banditZoneId, leshyZoneId, type Res, isSandbox } from './defs';
import { settlementName, type Sid } from './mapState';
import { restoreEvent } from './story';
import { spawnCamp, clearCamp, spawnWoodFire } from './camp';
import { releaseName, reserveName } from './names';
import { ecoOf, applyOffscreenWork } from './ecoSnapshot';
import { calendarOffset } from './worldSim';
import { SAVE_VERSION, GEN_VER, AUTO_ID, CRASH_ID, autosaveGuard, commitSave, readMeta, setSaveHealth, type SaveMeta } from './saveStore';
import { treeKey, treeIndex, worldHash } from './worldKeys';
import { openFirstCityLands } from './s1lands';
import type { Tree } from './world';
import { logError } from './errors';
import { _t } from '../i18n';
export * from './saveStore';

/* =====================================================================
   СИСТЕМА СОХРАНЕНИЙ.

   Что хранится: время и ресурсы, технологии, сюжет и цели, события, все живые юниты (с приказами, работой, ношей),
   все здания и звенья ограды (стройка, очередь, исследования), районы (владелец, захват, идол), срубленные деревья,
   запасы рудных камней, разведанная часть карты и камера. Мир сам (рельеф, деревья, камни) строится по тому же зерну,
   поэтому в сохранение попадают только отличия.

   Где хранится: см. saveStore.ts — тело в IndexedDB (запасной путь localStorage) в двух буферах `<id>.a` / `<id>.b`, короткая сводка
   `veles-save:<id>:meta` (с указателем на целый буфер) в localStorage. id: `auto` — автосохранение, `crash` — аварийное, `1`…`SLOT_COUNT` — ячейки.

   Деревья: срубленные пишутся по СТАБИЛЬНОМУ КЛЮЧУ (координаты, см. worldKeys.ts), а не по индексу. В сохранении лежат genVer (GEN_VER из saveStore.ts —
   вручную поднимать при любой правке генерации мира) и worldHash (хэш числа деревьев и первых 64). Не совпал хэш — игрок получает уведомление,
   а применяются только деревья, ключ которых нашёлся.

   Загрузка: игра перезагружает страницу и кладёт id в sessionStorage (LOAD_KEY); GameApp создаёт мир как обычно
   и применяет сохранение поверх (applySave). Так нет «хвостов» от прежней партии.
   ===================================================================== */
interface UnitSave {
  id: number; kind: string; team: string; x: number; z: number; rot: number; hp: number; maxHp: number; female: boolean; name: string; seed: number; prof: string;
  job: number | null; path: [number, number][]; pi: number; order: any; target: any; cd: number; stance: string; ws: string; wt: number; carry: any; site: any;
  home: { x: number; z: number }; wanderT: number; state: string; provoked: any; fleeT: number; lastHit: number; carcass: boolean; loot: number; speedMul: number; zoneT: number; flags: any;
}
interface BuildingSave {
  id: number; type: string; cx: number; cz: number; rot: number; done: boolean; progress: number; hp: number; maxHp: number; level: number; rp?: boolean; bn?: number;
  queue: { kind: string; t: number; total: number }[]; research: { id: string; t: number; total: number } | null;
  cd: number; growT: number; spot: { x: number; z: number } | null; stallMsg: string; buff: number; ritualT: number; scaffoldT: number; seg: WallSeg | null; doneAt?: number;
}
export interface SaveData {
  v: number; uid: number;
  /** версия генерации мира (GEN_VER) и хэш деревьев на момент записи; legacyTrees — деревья ещё записаны индексами (сохранение версии 1) */
  genVer: number; worldHash: number; legacyTrees?: boolean;
  /** метка записи (= meta.ts): по ней readSave отличает целый свежий буфер от отставшего */
  savedAt?: number;
  /** лагерь разбойников: начало, состояние каждой постройки (прочность, огонь, сгорела ли) */
  camp?: { ox: number; oz: number; pieces: { piece: string; id: number; hp: number; torches: number; burning: boolean; dead: boolean }[] };
  /** календарь мира (с) на момент записи: по нему деревня встаёт на общий год при входе (worldSim.calendarOffset). В обучении не пишется. */
  clock?: number;
  /** поселение (карта мира) и тип карты: main — основная, grad1 — обучающая карта без сценария («Первый Град») */
  sid?: Sid | null; map?: 'main' | 'grad1';
  /** песочница: какая карта (без сюжета, все постройки открыты) */
  sandbox?: 'grad' | 'grove' | 'rocks' | null;
  time: number; speed: number; res: Record<string, number>; techs: string[];
  nums: Record<string, number>;
  stats: any; flags: any; story: any; objectives: boolean[][]; events: { id: string; arg?: number; expire?: number }[];
  cam: Record<string, number>;
  zones: { owner: 0 | 1; capUnit: number | null; capT: number; banner: [number, number] | null; buildCount: number; seen: boolean }[];
  buildings: BuildingSave[]; units: UnitSave[];
  trees: [number, number][]; nodes: [number, number][]; fog: number[];
}

/** числовые поля Game, которые просто копируются */
const NUM_KEYS = [
  'growT', 'starveT', 'coldT', 'econT', 'respawnT', 'regenT', 'princeRel', 'princeCd', 'truceUntil', 'woodBoostUntil', 'woodBoostMul', 'fertileUntil', 'fertileMul',
  'wardUntil', 'blessUntil', 'curseWood', 'pactWood', 'recipeBonus', 'badHarvestUntil',
] as const;

/* ---------- ссылки на объекты внутри JSON: юнит {$u}, здание {$b}, дерево {$t}, рудный камень {$n} ---------- */
/** служебные флаги защиты от сбоев (game.ts) — в сохранение не попадают */
const TRANSIENT_FLAGS = new Set(['verr', 'vbad', 'cutHidden']);
function enc(v: any, depth = 0, skip?: Set<string>): any {
  if (v === null) return null;
  const t = typeof v;
  if (v === undefined || t === 'function' || t === 'symbol') return undefined;
  if (t === 'number') return Number.isFinite(v) ? v : 0;
  if (t !== 'object') return v;
  if (v instanceof Unit) return { $u: v.id };
  if (v instanceof Building) return { $b: v.id };
  if (v.isObject3D || v.isMaterial || v.isTexture) return undefined;
  if (typeof v.gi === 'number' && typeof v.max === 'number' && 'sp' in v) return { $t: treeKey(v.x, v.z) }; // дерево — по стабильному ключу
  if (v.group && typeof v.max === 'number' && typeof v.id === 'number' && 'kind' in v) return { $n: v.id }; // рудный камень
  if (depth > 8) return undefined;
  if (Array.isArray(v)) { const out: any[] = []; for (const x of v) { const e = enc(x, depth + 1); if (e !== undefined) out.push(e); } return out; }
  const o: any = {};
  for (const k in v) { if (skip?.has(k)) continue; const e = enc(v[k], depth + 1); if (e !== undefined) o[k] = e; }
  return o;
}
interface Maps { U: Map<number, Unit>; B: Map<number, Building>; g: Game; trees: Map<number, Tree>; legacy: boolean }
function dec(v: any, m: Maps): any {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) { const out: any[] = []; for (const x of v) { const d = dec(x, m); if (d !== undefined) out.push(d); } return out; }
  if ('$u' in v) return m.U.get(v.$u);
  if ('$b' in v) return m.B.get(v.$b);
  if ('$t' in v) return m.legacy ? m.g.world.trees[v.$t] : m.trees.get(v.$t); // старые сохранения: индекс, новые: ключ
  if ('$n' in v) return m.g.world.nodes.find(n => n.id === v.$n);
  const o: any = {};
  for (const k in v) { const d = dec(v[k], m); if (d !== undefined) o[k] = d; }
  return o;
}

/* ---------- снимок игры ---------- */
const sbTitle = () => (MAPCFG.sandbox === 'grad' ? _t('Первый Град') : MAPCFG.sandbox === 'rocks' ? _t('Тёмные Скалы') : _t('Участок с рощей'));
const bag = (src: Record<string, number>, digits: number) => Object.fromEntries(Object.entries(src).map(([k, v]) => [k, Number.isFinite(v) ? +v.toFixed(digits) : 0]));
function metaOf(g: Game, id: string): SaveMeta {
  return {
    id, sid: g.sid, label: isSandbox() ? _t('Песочница: {0}', sbTitle()) : settlementName(g.sid) ? `«${settlementName(g.sid)}»` : undefined, sb: isSandbox() ? MAPCFG.sandbox ?? undefined : undefined, ts: Date.now(), time: g.time, day: Math.floor(g.time / DAY_LEN) + 1, season: g.season, year: g.year,
    pop: g.units.filter(u => !u.dead && u.team === 'player').length,
    buildings: g.buildings.filter(b => !b.dead && !b.def.wall && !b.def.gate).length,
    zones: g.zonesOwned(),
    res: bag(g.res, 0), cap: bag(g.cap, 0), rate: bag(g.rate, 1),
    army: g.units.filter(u => !u.dead && u.isSoldier).length,
    // глобальная стратегия: жильё, состав дружины, снимок экономики (по нему карта считает годы), календарь мира
    housing: g.housing - (g.tut ? 12 : 0),
    armyBy: g.units.reduce((a, u) => { if (!u.dead && u.isSoldier) a[u.kind] = (a[u.kind] ?? 0) + 1; return a; }, {} as Record<string, number>),
    eco: g.tut ? undefined : ecoOf(g), clock: g.tut ? undefined : g.time + g.calOff,
  };
}

export function snapshot(g: Game): SaveData {
  const units: UnitSave[] = [];
  for (const u of g.units) {
    if (u.dead || u.flags.guest) continue; // гости града (harbor.ts) в сохранение не идут
    units.push({
      id: u.id, kind: u.kind, team: u.team, x: u.x, z: u.z, rot: u.rot, hp: u.hp, maxHp: u.maxHp, female: u.female, name: u.name, seed: u.seed, prof: u.prof,
      job: u.job && !u.job.dead ? u.job.id : null, path: u.path.map(p => [p.x, p.z] as [number, number]), pi: u.pi,
      order: enc(u.order), target: enc(u.target) ?? null, cd: u.cd, stance: u.stance, ws: u.ws, wt: u.wt, carry: enc(u.carry) ?? null, site: enc(u.site) ?? null,
      home: { x: u.home.x, z: u.home.z }, wanderT: u.wanderT, state: u.state, provoked: enc(u.provoked) ?? null, fleeT: u.fleeT, lastHit: u.lastHit,
      carcass: u.carcass, loot: u.loot, speedMul: u.speedMul, zoneT: u.zoneT, flags: enc(u.flags, 0, TRANSIENT_FLAGS),
    });
  }
  const buildings: BuildingSave[] = g.buildings.filter(b => !b.dead).map(b => ({
    id: b.id, type: b.type, cx: b.cx, cz: b.cz, rot: b.rot, done: b.done, progress: b.progress, hp: b.hp, maxHp: b.maxHp, level: b.level, rp: b.repairReq, bn: b.burning ? 1 : 0,
    queue: b.queue.map(q => ({ ...q })), research: b.research ? { ...b.research } : null, cd: b.cd, growT: b.growT, spot: b.spot ? { ...b.spot } : null,
    stallMsg: b.stallMsg, buff: b.buff, ritualT: b.ritualT, scaffoldT: b.scaffoldT, seg: b.seg ? { ...b.seg, cells: b.seg.cells.slice() } : null, doneAt: b.doneAt,
  }));
  // деревья: только те, что срублены / надрублены; рудные камни — только тронутые
  const trees: [number, number][] = [];
  for (const t of g.world.trees) if (t.amt !== t.max) trees.push([treeKey(t.x, t.z), t.amt]);
  const nodes: [number, number][] = [];
  for (const n of g.world.nodes) if (n.amt !== n.max) nodes.push([n.id, n.amt]);
  // разведанная карта: длины серий 0/1 по очереди (начиная с нулей)
  const ex = g.world.fog.explored, fog: number[] = []; let cur = 0, run = 0;
  for (let i = 0; i < ex.length; i++) { const b = ex[i] ? 1 : 0; if (b === cur) run++; else { fog.push(run); cur = b; run = 1; } }
  fog.push(run);
  const nums: Record<string, number> = {};
  for (const k of NUM_KEYS) nums[k] = (g as any)[k];
  const c = g.cam;
  // «мягкие» сообщения без ответа (story.ts, GameEvent.soft) в сохранение не идут: как будто их не было — а флаг-повод (rearm) сбрасывается, чтобы сообщение пришло снова
  const flags = enc(g.flags) ?? {};
  const events = g.events.filter(e => !e.soft);
  for (const e of g.events) if (e.soft && e.rearm) delete flags[e.rearm];
  delete flags.mapNoticeOpen; // окно «Глобальная карта» в сохранение не попадает — кнопка выхода на карту после загрузки открыта
  if (!events.some(e => e.who)) delete flags._evPause; // пауза «на время диалога» без самого диалога в сохранении не нужна
  return {
    v: SAVE_VERSION, genVer: GEN_VER, worldHash: worldHash(g.world.trees), clock: g.tut ? undefined : g.time + g.calOff, sid: g.sid, map: MAPCFG.tutorial ? 'grad1' : 'main', sandbox: MAPCFG.sandbox, uid: getUid(), time: g.time, speed: g.speed, res: { ...g.res }, techs: [...g.techs], nums,
    stats: JSON.parse(JSON.stringify(g.stats)), flags, story: { ...(g as any).story },
    objectives: g.objectives.map(o => o.items.map(i => i.done)),
    events: events.map(e => ({ id: e.id, arg: e.arg, expire: e.expire })),
    cam: { x: c.x, z: c.z, tx: c.tx, tz: c.tz, yaw: c.yaw, ty: c.ty, pitch: c.pitch, tp: c.tp, dist: c.dist, td: c.td },
    zones: g.zones.map(z => ({ owner: z.owner, capUnit: z.capUnit && !z.capUnit.dead ? z.capUnit.id : null, capT: z.capT, banner: z.banner ? [z.banner.position.x, z.banner.position.z] as [number, number] : null, buildCount: z.buildCount, seen: z.seen })),
    buildings, units, trees, nodes, fog,
    camp: g.enemyBuildings.length || g.campOrigin.x ? { ox: g.campOrigin.x, oz: g.campOrigin.z, pieces: g.campPieces() } : undefined,
  };
}

/* ---------- восстановление ---------- */
/** Применяет сохранение к только что созданной игре: стартовые юниты и здания убираются, на их месте — сохранённые. */
export function applySave(g: Game, d: SaveData): void {
  if (!d || d.v !== SAVE_VERSION) throw new Error(_t('Неизвестная версия сохранения'));
  const sc = g.scene;
  // 1. убрать стартовый мир
  for (const u of g.units) { sc.remove(u.group); u.dispose(); releaseName(u.name); }
  for (const u of g.corpses) { sc.remove(u.group); u.dispose(); }
  g.units = []; g.corpses = []; g.campDead = [];
  for (const b of g.buildings) sc.remove(b.group);
  clearCamp(g);
  g.buildings = []; g.occ.fill(0); g.wallSlots.clear();
  for (const p of g.projectiles) sc.remove(p.m);
  g.projectiles = []; g.events = []; g.notices = []; g.invaders = [];

  // 2. общее состояние
  g.time = d.time; g.speed = d.speed || 1;
  g.calOff = g.tut ? 0 : calendarOffset(d.time, d.clock); // общий календарь мира: год в поселении = год на карте
  g.ecoPrior = g.tut || !d.sid ? null : readMeta(d.sid)?.eco ?? null; // прошлый снимок экономики: пока игрока в городе мало, ecoOf опирается и на него
  g.res = { ...START_RES, ...d.res } as Record<Res, number>;
  g.techs = new Set(d.techs);
  for (const k of NUM_KEYS) if (typeof d.nums?.[k] === 'number') (g as any)[k] = d.nums[k];
  g.stats = { ...g.stats, ...d.stats };
  const U = new Map<number, Unit>(), B = new Map<number, Building>();
  const maps: Maps = { U, B, g, trees: treeIndex(g.world.trees), legacy: !!d.legacyTrees };
  g.zones.forEach((z, i) => {
    const s = d.zones[i]; if (!s) return;
    z.owner = s.owner; z.ownBlend = s.owner === 1 ? 1 : 0; z.capT = s.capT; z.buildCount = s.buildCount; z.seen = s.seen; z.capUnit = null;
    if (z.banner) { sc.remove(z.banner); z.banner = null; }
    if (s.banner) z.banner = g.makeBanner(s.banner[0], s.banner[1], false);
  });
  for (const w of g.waves) sc.remove(w.m);
  g.waves = [];

  // 3. здания и звенья ограды — в том же порядке, в каком они строились (ворота поверх частокола занимают клетки как раньше)
  let maxId = 0;
  for (const s of d.buildings) {
    maxId = Math.max(maxId, s.id); setUid(s.id);
    const b = s.seg ? g.placeWall(s.type as 'palisade' | 'gate', s.seg, s.done) : g.spawnBuilding(s.type, s.cx, s.cz, s.done, s.rot);
    b.maxHp = s.maxHp; b.hp = s.hp; b.level = s.level; b.repairReq = !!s.rp; b.queue = s.queue; b.research = s.research;
    if (s.bn && s.done) { g.burn.ignite(b); b.hp = s.hp; b.burnT = 3; } // здание горело — продолжает гореть (потушить нужно по-прежнему)
    b.doneAt = s.done ? (typeof s.doneAt === 'number' ? s.doneAt : d.time - DAY_LEN * 2) : -1; // возраст здания — для троп между домами
    b.cd = s.cd; b.growT = s.growT; b.spot = s.spot; b.stallMsg = s.stallMsg; b.buff = s.buff; b.ritualT = s.ritualT;
    if (!s.done) {
      b.setProgress(s.progress); b.scaffoldT = s.scaffoldT;
      (b.scaffold.userData.setAssembly as ((t: number) => void) | undefined)?.(b.scaffoldT);
      b.scaffold.visible = b.scaffoldT > 0.001;
    }
    B.set(s.id, b);
  }
  // лагерь разбойников: вышки / палатки / костёр — с прежними id, прочностью и огнём
  if (d.camp) {
    const ids: Record<string, number> = {}; for (const p of d.camp.pieces) ids[p.piece] = p.id;
    spawnCamp(g, d.camp.ox, d.camp.oz, { units: false, ids });
    for (const p of d.camp.pieces) {
      const b = g.enemyBuildings.find(x => x.piece === p.piece);
      if (!b) continue;
      if (p.dead) { g.scene.remove(b.group); for (const idx of b.cells) if (g.occ[idx] === b.id) g.occ[idx] = 0; g.enemyBuildings = g.enemyBuildings.filter(x => x !== b); g.campDead.push(p.piece); continue; }
      b.hp = p.hp; b.torches = p.torches;
      if (p.burning) { g.burn.ignite(b); b.hp = p.hp; b.burnT = 3; }
    }
    for (const b of g.enemyBuildings) B.set(b.id, b);
  }
  const th = [...B.values()].find(b => b.type === 'townhall');
  if (!th) throw new Error(_t('В сохранении нет градницы'));
  g.townhall = th;

  // 4. юниты
  const made: [Unit, UnitSave][] = [];
  for (const s of d.units) {
    maxId = Math.max(maxId, s.id); setUid(s.id);
    const u = g.spawnUnit(s.kind, s.team as any, s.x, s.z, s.female);
    releaseName(u.name); reserveName(s.name);
    u.name = s.name; u.female = s.female; u.seed = s.seed; u.prof = s.prof as any; u.carry = s.carry ?? null;
    u.buildModel(); // вид зависит от профессии, пола и зерна — собираем модель заново
    u.rot = s.rot; u.maxHp = s.maxHp; u.hp = s.hp; u.pi = s.pi; u.cd = s.cd; u.stance = s.stance as any; u.ws = s.ws; u.wt = s.wt;
    u.home = { x: s.home.x, z: s.home.z }; u.wanderT = s.wanderT; u.state = s.state; u.fleeT = s.fleeT; u.lastHit = s.lastHit;
    u.carcass = s.carcass; u.loot = s.loot; u.speedMul = s.speedMul; u.zoneT = s.zoneT;
    U.set(s.id, u); made.push([u, s]);
  }
  setUid(Math.max(d.uid || 1, maxId + 1, getUid()));

  // 5. связи между объектами (приказы, цели, работа, захват районов)
  for (const [u, s] of made) {
    u.path = (s.path ?? []).map(([x, z]) => ({ x, z }));
    u.order = dec(s.order, maps) ?? { type: 'none' };
    const o = u.order;
    if (['build', 'attack', 'interact'].includes(o.type) && !o.target) u.order = { type: 'none' };
    else if (o.type === 'raid' && !o.target) o.target = th;
    u.target = dec(s.target, maps) ?? null;
    u.provoked = dec(s.provoked, maps) ?? null;
    u.site = dec(s.site, maps) ?? null;
    u.flags = dec(s.flags, maps) ?? {};
    if (u.flags.towerOf instanceof Building) { const tb = u.flags.towerOf; tb.archer = u; u.def = { ...u.def, range: 15, vision: 16 }; }
    if (s.job != null) { const b = B.get(s.job); if (b && !b.dead) { u.job = b; b.workers.push(u); } }
    if (u.order.type === 'build' && u.order.target instanceof Building && !u.order.target.builders.includes(u)) u.order.target.builders.push(u);
  }
  g.zones.forEach((z, i) => { const id = d.zones[i]?.capUnit; if (id != null) z.capUnit = U.get(id) ?? null; });
  g.flags = dec(d.flags, maps) ?? { leshy: 'unmet' };
  if (g.flags.s1Open) openFirstCityLands(g, false); // Первый Град: окрестные леса уже открыты — снимаем барьер (звери лежат в самом сохранении)
  if (g.flags.woodFire && typeof g.flags.woodFire.x === 'number') spawnWoodFire(g, g.flags.woodFire.x, g.flags.woodFire.z); // костёр разбойников в лесу (вторая глава Новой земли)
  if (g.flags.stoneFire && typeof g.flags.stoneFire.x === 'number') spawnWoodFire(g, g.flags.stoneFire.x, g.flags.stoneFire.z); // костёр разбойников на каменных скалах
  g.applyStoryLocks(); // в рощу и лагерь разбойников юнитов пока не пускают (если сюжет их не открыл)

  // 6. мир: деревья, камни, завеса капища, туман войны
  // деревья: ищем по ключу (индексом — только старые сохранения версии 1); чего не нашли — пропускаем и говорим об этом игроку
  const sf = g.seasonF % 4;
  const want = new Map<Tree, number>();
  let treesMissing = 0;
  for (const [k, amt] of d.trees ?? []) {
    const t = d.legacyTrees ? g.world.trees[k] : maps.trees.get(k);
    if (t && !t.prot && Number.isFinite(amt)) want.set(t, Math.max(0, Math.min(t.max, amt))); else treesMissing++;
  }
  const hashNow = worldHash(g.world.trees);
  const worldChanged = !d.legacyTrees && (d.genVer !== GEN_VER || d.worldHash !== hashNow);
  if (worldChanged || treesMissing) console.warn(`save: мир изменился (genVer ${d.genVer}→${GEN_VER}, hash ${d.worldHash}→${hashNow}), деревьев не найдено: ${treesMissing}`);
  for (const t of g.world.trees) { const w = want.get(t) ?? t.max; if (t.amt !== w) { t.amt = w; g.world.updateTree(t, sf); } }
  const nm = new Map(d.nodes);
  for (const n of g.world.nodes) {
    const want = nm.get(n.id) ?? n.max; n.amt = want;
    n.group.scale.setScalar(1.2 * (0.45 + 0.55 * Math.max(0.25, want / n.max))); n.group.visible = want > 0;
  }
  if (!MAPCFG.tutorial) { const open = !!g.flags.shrineUnlocked; (g.world.specials.barrier as any).visible = !open; g.setShrineBlock(!open); if (open) g.unsealShrine(); g.world.shrineScene?.setOrb(open, true); }
  if (MAPCFG.tutorial) for (const u of g.units) for (const k of ['hold', 'immortal', 'minHp', 'noKnock', 'noBar', 'engT', 'scripted']) delete u.flags[k]; // следы сценария обучения
  const ex = g.world.fog.explored; ex.fill(0);
  { let p = 0, v = 0; for (const run of d.fog) { if (v) ex.fill(1, p, p + run); p += run; v ^= 1; } }

  // 7. сюжет, цели, события
  const storyVer = (g as any).story.v; // версия сценария этой сборки (Object.assign ниже перезаписал бы её сохранённой, и проверка ничего бы не значила)
  Object.assign((g as any).story, d.story);
  (g as any).story.v = storyVer;
  if (d.story?.v === storyVer) g.objectives.forEach((o, i) => o.items.forEach((it, k) => { it.done = !!d.objectives?.[i]?.[k]; })); // сохранение со старым сценарием: цели пересчитает сюжет сам
  for (const s of d.events ?? []) {
    const ev = restoreEvent(g, s.id, s.arg);
    if (ev) { if (s.expire !== undefined) ev.expire = s.expire; g.events.push(ev); }
  }

  // 8. камера и пересчёт всего производного
  Object.assign(g.cam, d.cam);
  g.started = true; g.over = null; g.paused = false; if (d.sid) g.sid = d.sid;
  g.recalcCaps(); g.refreshCounts();
  g.updateFog(true);
  for (const z of g.zones) z.hostile = 0;
  for (const u of g.units) if (!u.dead && (u.team === 'enemy' || u.kind === 'bear' || (u.kind === 'leshy' && ['hostile', 'wary'].includes(g.flags.leshy)))) g.zones[u.zone].hostile++;
  g.world.setBorderColors(g.zones.map(q => q.ownBlend), g.zones.map(q => (q.def.id === banditZoneId() && q.owner === 0 && q.hostile > 0 && q.explored > 0.1) || (q.def.id === leshyZoneId() && g.flags.leshy === 'hostile')));
  g.seasonKey = -1; g.shForce = true; g.world.forestDirty = true;
  g.updateInvaders();
  applyOffscreenWork(g); // что деревня добыла, пока игрока не было (лес, жилы)
  g.notify(_t('Игра загружена'), 'good', true);
  if (worldChanged || treesMissing) g.notify(_t('Мир обновлён, часть леса восстановлена'), 'warn', true);
  g.emit();
}

/* ---------- запись ---------- */
/** Маленький снимок экрана для списка сохранений (рисуется прямо сейчас — до показа кадра браузером) */
const THUMB_W = 160; // для списка хватает 160 px (было 256): меньше места в квоте
function thumbnail(g: Game): string | undefined {
  try {
    g.renderFrame(0.016);
    const src = g.renderer.domElement, w = THUMB_W, h = Math.max(1, Math.round((w * src.height) / Math.max(1, src.width)));
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    cv.getContext('2d')!.drawImage(src, 0, 0, w, h);
    const url = cv.toDataURL('image/jpeg', 0.6);
    return url.length > 100 ? url : undefined;
  } catch { return undefined; }
}

export type SaveResult = { ok: true; meta: SaveMeta } | { ok: false; error: string };
/**
 * Записать сохранение. Снимок и сериализация делаются сразу (состояние игры — на этот момент), сама запись идёт асинхронно: промис
 * завершается, когда тело записано и указатель в meta переключён. Перед location.reload() его нужно дождаться.
 * Результат всегда нужно проверять: ok:false — прогресс НЕ сохранён.
 */
export function writeSave(g: Game, id: string, withThumb = true, opts: { unloading?: boolean } = {}): Promise<SaveResult> {
  let meta: SaveMeta, json: string;
  try {
    meta = metaOf(g, id);
    if (withThumb) meta.thumb = thumbnail(g);
    const rep = (_k: string, v: any) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v);
    const snap = snapshot(g); snap.savedAt = meta.ts;
    json = JSON.stringify(snap, rep);
  } catch (e: any) {
    console.warn('save failed', e); logError('save', e, id);
    const error = _t('Не удалось сохранить игру');
    setSaveHealth(true, error);
    return Promise.resolve({ ok: false, error });
  }
  return commitSave(id, meta, json, opts).then((r): SaveResult => {
    if (r.ok) { setSaveHealth(false); return { ok: true, meta: readMeta(id) ?? meta }; }
    console.warn('save failed', r.error); setSaveHealth(true, r.error);
    return { ok: false, error: r.error };
  });
}

let lastFailToast = -1e9;
/**
 * Автосохранение при выходе / сворачивании / по таймеру: только идущая партия, не законченная и не в брифинге.
 * Результат проверяется: при ok:false — тост «Автосохранение не удалось: освободите место» (не чаще раза в 5 минут) и красная точка
 * на кнопке меню (saveHealth). null — автосохранение сейчас не положено (guard).
 */
export function autosave(g: Game, opts: { unloading?: boolean } = {}): Promise<SaveResult | null> {
  if (autosaveGuard.off || !g.started || g.over || g.disposed) return Promise.resolve(null);
  return writeSave(g, g.sid ?? AUTO_ID, false, opts).then(r => { // у поселения свой слот (s1 / s2), у старой партии без карты — прежнее автосохранение
    if (!r.ok && !g.disposed && performance.now() - lastFailToast > 300000) {
      lastFailToast = performance.now();
      g.notify(_t('Автосохранение не удалось: освободите место'), 'bad');
    }
    g.emit();
    return r;
  });
}

/** Аварийная запись в отдельный слот 'crash' (первая ошибка за сессию). Миниатюры нет: рендерер мог пострадать. */
export function crashSave(g: Game): Promise<SaveResult | null> {
  if (!g.started || g.over || g.disposed || g.tut || g.cut?.active) return Promise.resolve(null);
  return writeSave(g, CRASH_ID, false).then(r => {
    if (!g.disposed) g.notify(r.ok ? _t('Произошла ошибка, прогресс сохранён') : _t('Произошла ошибка, сохранить прогресс не удалось'), r.ok ? 'warn' : 'bad');
    return r;
  });
}
