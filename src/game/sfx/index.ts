import { settings } from '../settings';
import { ZONES } from '../defs';
import type { Game } from '../game';
import type { Building, Unit } from '../entities';
import { initEngine, play2D, playAt, setListener, setEnvFn, gate, ready, L, type Env, type Voice } from './engine';
import { buildingSelect, BUILDING_AMBIENT } from './buildingSounds';
import { sample, seq, HIT_IDS } from './samples';
import { jit, rand, pick, type Recipe } from './recipe';
import { captureChime } from './capture';

/* =====================================================================
   ЗВУКИ ИГРЫ — единственная точка входа для остального кода (`import { sfx } from './sfx'`).

   Только записи (public/audio/sfx), ни одного синтезатора. Игра сообщает о событиях (`sfx.onHit(...)`, `sfx.onSelectBuilding(...)`),
   а здесь решается, что и откуда прозвучит. Каждый звук привязан к точке мира, где он рождается (клич — у воина, взмах — у того,
   кто бьёт, лязг — между бойцами, выстрел — у лучника, удар молотка — у КАЖДОГО строителя), а слышимость считается от КАМЕРЫ
   (engine.ts + spatialMath.ts): камера ушла или поднялась — звук стих и «потемнел»; источник правее центра экрана — звук правее,
   выше по экрану — выше. Положение и ориентация камеры (поворот, наклон, высота) берутся из camera.matrixWorld.
   ===================================================================== */

let G: Game | null = null;
const d2 = (ax: number, az: number, bx: number, bz: number) => (ax - bx) ** 2 + (az - bz) ** 2;
const ground = (x: number, z: number) => (G ? Math.max(0, G.world.heightAt(x, z)) : 0);

/** какое здесь эхо: определяется районом карты */
function envAt(x: number, z: number): Env {
  if (!G) return 'meadow';
  const zd = ZONES[G.world.zoneAt(x, z)];
  if (!zd) return 'meadow';
  if (zd.key === 'iron') return 'rock';
  if (zd.key === 'swamp') return 'swamp';
  if (zd.treeDensity >= 0.4) return 'forest';
  return 'meadow';
}

/** слышно ли событие игроку: свои — всегда, чужие — только на открытой (не затуманенной) земле */
const heard = (u: { team?: string; x: number; z: number }) => !G || u.team === 'player' || G.cellVisible(u.x, u.z);

/** воины ближнего боя — они кричат, когда бросаются в бой */
const SHOUTERS = new Set(['militia', 'spearman', 'swordsman', 'druzhinnik', 'bogatyr', 'bandit', 'ataman']);
/** люди (у людей бьются мечами; зверям и лешему лязг не нужен) */
const HUMANS = new Set(['villager', 'militia', 'spearman', 'archer', 'swordsman', 'druzhinnik', 'bogatyr', 'bandit', 'banditarcher', 'ataman']);
/** крупные воины: тяжёлый взмах */
const HEAVY = new Set(['bogatyr', 'ataman', 'leshy']);

/* ============================== ВЫБОР И ПРИКАЗЫ ============================== */
// Шагов и «звона снаряжения» больше нет: выбор юнитов тих. Голос воина слышен при атаке (см. shout).
function onSelectUnits(_list: Unit[]) { /* без звука */ }
function onSelectOther(_u: Unit) { /* без звука */ }

/** боевой клич воина: звук рождается у самого юнита (голос — шина 'voice') */
function shout(u: Unit, o: { delay?: number; vol?: number } = {}) {
  if (!G || !ready() || u.dead || !settings.sfxVoices) return;
  const now = performance.now();
  u.flags._atk = now;
  playAt(u.x, u.y + u.bodyH * 0.8, u.z, sample('attack', { vol: o.vol ?? 1, rate: jit(HEAVY.has(u.kind) ? 0.88 : 1, 0.07) }), { bus: 'voice', range: u.team === 'player' ? 1.7 : 1.3, delay: o.delay, life: 3.2 });
}

/** приказ атаковать: один из воинов (ближайший к центру экрана) отзывается боевым кличем сразу; остальные — следом, по мере того как берутся за дело (см. update) */
function onCommand(units: Unit[], kind: 'move' | 'attack' | 'work' | 'build') {
  if (!G || !ready() || kind !== 'attack') return;
  const list = units.filter(u => !u.dead && u.team === 'player' && SHOUTERS.has(u.kind));
  if (!list.length || !gate('cmd-attack', 500)) return;
  const cx = G.cam.x, cz = G.cam.z;
  list.sort((a, b) => d2(a.x, a.z, cx, cz) - d2(b.x, b.z, cx, cz));
  shout(list[0]);
}

/* ============================== ЗДАНИЯ И ЗЕМЛИ ============================== */
/** звук выбранного здания: одновременно звучит только один — выбрали другое, предыдущее плавно стихает */
let selVoice: Voice | null = null;
function onSelectBuilding(b: Building) {
  if (!G || !gate('sel-bld', 130)) return;
  selVoice?.stop(0.18);
  // near — нижняя граница слышимости клика (раньше 0.8 — клик по зданию гремел даже издалека); теперь он подчиняется расстоянию
  selVoice = playAt(b.x, b.group.position.y + 1.5, b.z, buildingSelect(b.type, b.done), { near: 0.22, life: 7 });
}
function onSelectZone() { if (gate('sel-zone', 200)) play2D(sample('tap', { vol: 0.5, rate: 1.1 }), { life: 0.4 }); }
/** старт строительства — тихий стук прямо на стройплощадке (дальше бьют молотками сами строители, см. constructionSounds) */
function onPlace(b: Building) {
  if (!G || !gate('place', 100)) return;
  playAt(b.x, b.group.position.y + 1, b.z, sample('knock', { vol: 1, rate: jit(b.def.wall || b.def.gate ? 1.1 : 1, 0.04) }), { near: 0.3, life: 1.5 });
}
// Звуков завершения стройки, обрушения, отмены, найма, рождения и доставки ресурсов больше нет (по ТЗ — тихо).
function onBuilt(_b: Building) { /* стройка завершена: без звука */ }
function onCollapse(_b: Building) { /* без звука */ }
function onCancelBuild(_b: Building) { /* без звука */ }
/** захват земли: гонг, колокольчики и «воздушная» волна — слышно из любой точки карты */
function onCapture() { if (gate('capture', 1500)) play2D(captureChime, { bus: 'world', vol: 0.85, rev: 0.4, env: 'hall', life: 4.2, prio: 1 }); }
function onTech() { /* без звука */ }
function onTrained(_u: Unit) { /* без звука */ }
function onBirth(_u: Unit) { /* без звука */ }
function onDeliver(_res: string, _x: number, _z: number) { /* без звука */ }

/* ============================== БОЙ ==============================
   Взмах — у того, кто бьёт (mah / mah2 по очереди, копьё — kope, богатыри — mah_bog).
   Лязг мечей (swords) — в драке человека с человеком, в точке между бойцами, чуть позже взмаха.
   Выстрел (strela) — у лучника или башни. Ограничение частоты считается на каждого бойца отдельно. */
let hitBudgetT = 0, hitBudget = 0;
function swingFor(a: Unit): Recipe | null {
  const k = a.kind;
  if (k === 'wolf' || k === 'bear' || k === 'deer' || k === 'boar') return null;
  if (HEAVY.has(k)) return sample('mah_bog', { vol: 1, rate: jit(k === 'leshy' ? 0.75 : k === 'ataman' ? 0.95 : 1, 0.04) });
  if (k === 'spearman') return sample('kope', { vol: 1, rate: jit(1, 0.04) });
  // «чередуй»: взмахи mah и mah2 идут по очереди
  const flip = !a.flags._mh; a.flags._mh = flip;
  return sample(flip ? 'mah' : 'mah2', { vol: 1, rate: jit(1, 0.05) });
}
function onHit(attacker: Unit | Building | null, target: Unit | Building, ranged: boolean) {
  if (!G || !ready() || ranged || !attacker) return;
  if ((attacker as Unit).kind === undefined) return; // здание (башня) — выстрел звучит в onShoot
  const a = attacker as Unit, tU = (target as Unit).kind !== undefined;
  const involvesPlayer = a.team === 'player' || (tU && (target as Unit).team === 'player');
  if (!involvesPlayer && !G.cellVisible(target.x, target.z)) return;
  const now = performance.now();
  if (now - hitBudgetT > 100) { hitBudgetT = now; hitBudget = 10; }
  if (hitBudget <= 0) return;
  const swing = swingFor(a);
  if (!swing || !gate('swing-' + a.id, 150)) return;
  hitBudget--;
  playAt(a.x, a.y + a.bodyH * 0.7, a.z, swing, { range: 1.2, life: 1 });
  // лязг клинков: человек бьёт человека
  if (tU) {
    const t = target as Unit;
    if (HUMANS.has(a.kind) && HUMANS.has(t.kind) && (a.kind !== 'spearman' || Math.random() < 0.4) && gate('clash-' + t.id, 230)) {
      const mx = (a.x + t.x) / 2, mz = (a.z + t.z) / 2, my = (a.y + a.bodyH * 0.6 + t.y + t.bodyH * 0.6) / 2;
      playAt(mx, my, mz, sample('swords', { vol: 1, rate: jit(1, 0.06) }), { range: 1.3, life: 1, delay: rand(0.05, 0.1) });
    }
  }
}
let shotBudgetT = 0, shotBudget = 0;
function onShoot(from: Unit | Building) {
  if (!G || !ready() || !gate('shoot-' + (from as any).id, 90)) return;
  if (!heard({ team: (from as Unit).team ?? 'player', x: from.x, z: from.z })) return;
  const now = performance.now();
  if (now - shotBudgetT > 100) { shotBudgetT = now; shotBudget = 6; }
  if (shotBudget <= 0) return;
  shotBudget--;
  playAt(from.x, ((from as Unit).y ?? from.group.position.y) + 1.4, from.z, sample('strela', { vol: 1, rate: jit(1, 0.05) }), { range: 1.2, life: 1 });
}
function onDeath(_u: Unit) { /* без звука */ }

/* ============================== ИНТЕРФЕЙС ============================== */
// Синтезированных колокольчиков, рогов и пера больше нет — уведомления тихие. Остался мягкий «тук» по кнопкам.
function onNotice(_kind: 'info' | 'good' | 'bad' | 'warn') { /* без звука */ }
function onEvent(_kind: 'good' | 'bad' | 'neutral' | 'mystic') { /* без звука */ }
function onQuest() { /* без звука */ }
function onStage() { /* без звука */ }
function onAlarm() { /* без звука */ }
function onFinish(_win: boolean) { /* без звука */ }

const tap = (rate = 1, vol = 0.5): Recipe => sample('tap', { vol, rate });
const denyTap: Recipe = seq([tap(0.72, 0.55), 0], [tap(0.62, 0.5), 0.12]);

/** образец звука для ползунков громкости */
function preview(cat: 'master' | 'ui' | 'voice' | 'world' | 'ambient') {
  if (!gate('preview', 250)) return;
  switch (cat) {
    case 'master': case 'ui': play2D(tap(1, 0.7), { bus: 'ui', life: 0.4 }); break;
    case 'voice': play2D(sample('attack', { vol: 1 }), { bus: 'voice', life: 3 }); break;
    case 'world': play2D(seq([sample('hit2'), 0], [sample('hit5'), 0.42], [sample('mah'), 0.9], [sample('swords'), 1.02]), { bus: 'world', life: 2.2 }); break;
    case 'ambient': play2D(sample('rooster'), { bus: 'ambient', life: 4 }); break;
  }
}

/* ===== клики по всем кнопкам интерфейса: один обработчик на документ ===== */
const CLICKABLE = 'button, [role="button"], [role="switch"], .vm-switch, .mrow, a[href]';
function installUiClicks() {
  document.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const el = (e.target as HTMLElement | null)?.closest?.(CLICKABLE) as HTMLElement | null;
    if (!el || el.closest('[data-nosfx]')) return;
    const off = (el as HTMLButtonElement).disabled || el.classList.contains('off') || el.getAttribute('aria-disabled') === 'true';
    const isSwitch = el.getAttribute('role') === 'switch';
    play2D(off ? denyTap : isSwitch ? tap(!el.classList.contains('on') ? 1.18 : 0.86) : tap(el.classList.contains('gold') ? 1.12 : jit(1, 0.03)), { life: 0.6 });
  }, true);
}

/* ============================== СТРОЙКА ==============================
   У КАЖДОГО строителя — свой молоток: свой ритм и свои удары (записи hit1…hit10 — одиночные удары из записей стройки), и каждый
   удар рождается в точке, где этот рабочий стоит сейчас (на уровне рук, чуть ближе к стене). Поэтому:
     • сдвинул камеру влево — все удары уехали вправо; повернул или наклонил камеру — они поехали вслед за домом;
     • один рабочий слева от дома, другой справа — их слышно с разных сторон, у ближнего стук громче и чётче;
     • подъехал камерой — удары громче и ярче, отъехал — тише, глуше и больше эха.
   Ритм человеческий: серия из 2–5 ударов в темпе рабочего (0.6–0.9 с), потом пауза (поправил доску, взял гвоздь); темпы и фазы
   у всех разные, поэтому «в унисон» не бьют. Рабочих нет или стройка закончена — тишина. */
interface Hammer { t: number; left: number; tempo: number; last: string }
const hammers = new WeakMap<Unit, Hammer>();
let hitBudT = 0, hitBud = 0;
const HEAR_BUILD = 150; // дальше этого от точки обзора рабочих даже не обсчитываем

function constructionSounds(g: Game, real: number) {
  const sp = Math.min(2, Math.max(1, g.speed)); // при ускорении игры работают чаще (но не до трескотни)
  for (const b of g.buildings) {
    if (b.done || b.dead || !b.builders.length) continue;
    for (const u of b.builders) {
      if (u.dead || !u.flags.building) continue;
      if (d2(u.x, u.z, g.cam.x, g.cam.z) > HEAR_BUILD * HEAR_BUILD) continue;
      let h = hammers.get(u);
      if (!h) { h = { t: rand(0.05, 0.9), left: 0, tempo: rand(0.6, 0.92), last: '' }; hammers.set(u, h); }
      h.t -= real * sp;
      if (h.t > 0) continue;
      const first = h.left <= 0;
      if (first) h.left = 2 + ((Math.random() * 4) | 0);       // новая серия: 2–5 ударов
      h.left--;
      h.t = h.left > 0 ? h.tempo * rand(0.93, 1.08) : rand(0.55, 1.5); // темп внутри серии / пауза после неё
      const now = performance.now();
      if (now - hitBudT > 100) { hitBudT = now; hitBud = 8; }
      if (hitBud <= 0) continue;
      let id: string; do { id = pick(HIT_IDS); } while (id === h.last && HIT_IDS.length > 1);
      h.last = id;
      hitBud--;
      // точка удара: у инструмента — на уровне рук, на полметра ближе к стене
      const k = 0.5 / Math.max(0.5, Math.hypot(b.x - u.x, b.z - u.z));
      playAt(u.x + (b.x - u.x) * k, u.y + u.bodyH * 0.5, u.z + (b.z - u.z) * k,
        sample(id as (typeof HIT_IDS)[number], { vol: first ? 1 : rand(0.8, 0.96), rate: jit(1, 0.05) }), { life: 0.6 });
    }
  }
}

/* ============================== ВРЕМЯ СУТОК ============================== */
let prevHour: number | null = null;

/** рассвет: поёт ОДИН петух — «ку-ка-ре-ку» один раз, в одном дворе (из трёх ближайших к камере, чтобы он был слышен). Камера далеко — не слышно. */
function dawn(g: Game) {
  const homes = g.buildings.filter(b => b.done && !b.dead && (b.type === 'hut' || b.type === 'manor' || b.type === 'farm' || b.type === 'craft'));
  if (!homes.length || !gate('dawn', 20000)) return; // второй раз за рассвет — никогда
  homes.sort((a, b) => d2(a.x, a.z, g.cam.x, g.cam.z) - d2(b.x, b.z, g.cam.x, g.cam.z));
  const b = pick(homes.slice(0, 3));
  playAt(b.x, ground(b.x, b.z) + 1.6, b.z, sample('rooster', { rate: jit(1, 0.03) }), { bus: 'ambient', range: 1.6, life: 4.5 });
}
/** наступила ночь: воет волк — один раз, у одного из живых волков, а если их нет — далеко за околицей */
function dusk(g: Game) {
  if (!gate('dusk', 20000)) return;
  const wolves = g.units.filter(u => u.kind === 'wolf' && !u.dead);
  let x: number, z: number;
  if (wolves.length) { const w = pick(wolves); x = w.x; z = w.z; }
  else { const th = g.townhall, a = rand(0, 6.283); x = (th?.x ?? g.cam.x) + Math.cos(a) * 85; z = (th?.z ?? g.cam.z) + Math.sin(a) * 85; }
  playAt(x, ground(x, z) + 1, z, sample('wolf', { rate: jit(1, 0.04) }), { bus: 'ambient', range: 2.2, life: 8 });
}
function dayCycle(g: Game) {
  const h = g.hour, p = prevHour;
  prevHour = h;
  if (p === null) return;
  const dh = h - p;
  if (dh <= 0 || dh > 2) return; // сутки перевалили через полночь
  if (p < 5.5 && h >= 5.5) dawn(g);
  if (p < 20.5 && h >= 20.5) dusk(g);
}

/* ============================== ЖИВОЙ МИР ============================== */
let bldT = 2;
const bldNext = new WeakMap<Building, number>();

function buildingLife(g: Game, now: number) {
  for (const b of g.buildings) {
    if (!b.done || b.dead) continue;
    const def = BUILDING_AMBIENT[b.type]; if (!def) continue;
    if (d2(b.x, b.z, g.cam.x, g.cam.z) > 60 * 60) continue;
    const nxt = bldNext.get(b);
    if (nxt === undefined) { bldNext.set(b, now + rand(...def.every) * 1000 * Math.random()); continue; }
    if (now < nxt) continue;
    bldNext.set(b, now + rand(...def.every) * 1000);
    if ((def.day && g.lightLevel < 0.5) || (def.night && g.lightLevel > 0.5)) continue;
    playAt(b.x, b.group.position.y + 1.4, b.z, def.rec(), { bus: 'ambient', range: def.range, vol: def.vol, life: 6 });
  }
}

/** раз в кадр из игрового цикла */
function update(g: Game, real: number) {
  // слушатель — камера
  setListener(g.camera.matrixWorld.elements, g.cam.x, g.cam.z, g.cam.dist);
  L.wetMul = g.season === 3 ? 0.65 : 1; // снег глушит эхо
  if (!ready() || g.paused || g.over || !g.started) return;
  const now = performance.now();

  // Боевой клич — в момент, когда воин ВЫСТУПИЛ в бой: получил приказ атаки или сам выбрал цель (ai.ts → engage ставит u.flags._eng).
  // Не дожидаемся схватки: враг может быть далеко, клич — это предупреждение, что скоро начнётся бой. Хор растягивается во времени (по 110 мс).
  for (const u of g.units) {
    if (u.dead) continue;
    const eng = u.flags._eng === 1; u.flags._eng = 0;
    const was = u.flags._wasEng === true; u.flags._wasEng = eng;
    if (eng && !was && SHOUTERS.has(u.kind)) u.flags._shoutPend = now + 1500; // новая атака — клич ждёт своей очереди не дольше 1,5 с
    const pend = u.flags._shoutPend as number | undefined;
    if (!pend) continue;
    if (now > pend || now - (u.flags._atk ?? -1e9) < 6000 || d2(u.x, u.z, L.x, L.z) > 220 * 220 || !heard(u)) { u.flags._shoutPend = 0; continue; }
    if (!gate('atk-shout', 110)) continue; // очередь занята — попробуем в следующем кадре
    u.flags._shoutPend = 0;
    shout(u, { delay: rand(0, 0.12), vol: 1 });
  }
  constructionSounds(g, real);
  dayCycle(g);
  bldT -= real; if (bldT <= 0) { bldT = 1.5; buildingLife(g, now); }
}

/* ============================== ПУБЛИЧНЫЙ API ============================== */
export const sfx = {
  /** один раз при запуске приложения */
  init() { initEngine(); installUiClicks(); },
  attach(g: Game) { G = g; prevHour = null; setEnvFn(envAt); },
  detach() { selVoice?.stop(0.1); selVoice = null; G = null; setEnvFn(null); },
  update,
  preview,
  // выбор и приказы
  onSelectUnits, onSelectOther, onSelectBuilding, onSelectZone, onCommand,
  // здания и земли
  onPlace, onBuilt, onCollapse, onCancelBuild, onCapture, onTech, onTrained, onBirth, onDeliver,
  // бой
  onHit, onShoot, onDeath,
  // интерфейс
  onNotice, onEvent, onQuest, onStage, onAlarm, onFinish,
  deny() { if (gate('deny', 250)) play2D(denyTap, { life: 0.6 }); },
  cancel() { /* без звука */ },
};
export default sfx;
