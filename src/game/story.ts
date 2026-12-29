import type { Game } from './game';
import { BDEFS, DAY_LEN, MAPCFG, ZONES, type Cost, isSandbox } from './defs';
import { liveOutlook } from './ecoSnapshot';
import { neighbors, readVState, wipeStone } from './worldSim';
import { tickConvoys } from './trade';
import { mergeUnlocksFromSaves } from './worldStats';
import { GLOBAL_TALKS, GLOBAL_UNLOCKS, SILVER_AID, STONE_GOAL, markS2Won, readMap, settlementName, writeMap } from './mapState';
import { Cutscene } from './cutscene';
import { openFirstCityLands } from './s1lands';
import { marketQuest, showMarketSpot } from './marketSpot';
import { spawnForestBandits, spawnStoneBandits, campStanding } from './camp';
import { tributeText } from './shrine';
import { noticeDialog } from '../ui/dialog';
import { JOURNAL_NOTES, addJournal, closeJournal, syncJournalBuilds } from './journal';
import { Unit } from './entities';
import { orderMove } from './ai';
import { dist } from './util';
import { CS } from './world';
import { sfx } from './sfx';
import { sandboxObjectives, updateSandbox } from './sandbox';
import { _t } from '../i18n';

/** кто говорит в диалоговом окне (портрет и имя — ui/DialogueBox.tsx). Событие без `who` рисуется прежней карточкой. */
export type DlgWho = 'peasant' | 'peasant2' | 'militia' | 'druzhinnik' | 'bandit' | 'leshy' | 'volkhv' | 'messenger';
export interface EvOption { label: string; sub?: string; need?: Cost; act: () => void }
/** `soft` — «неотвеченное сообщение не считается»: пока игрок не нажал ответ, ничего не открыто, не записано в дневник и не сохранено (при выходе на карту, в меню, при перезагрузке
 *  сообщения как будто и не было). `rearm` — флаг сюжета, который это сообщение «взвёл»: в сохранение он не попадает, поэтому сообщение придёт снова, когда повод повторится. */
export interface GameEvent { id: string; arg?: number; title: string; text: string; icon: string; kind: 'good' | 'bad' | 'neutral' | 'mystic'; options: EvOption[]; expire?: number; defaultOpt?: number; who?: DlgWho; name?: string; soft?: boolean; rearm?: string }

/** `when` — когда задание появляется в списке (его открывает сюжет: диалог, захват земли, постройка) */
interface Item { id: string; text: string; check: (g: Game) => boolean; when?: (g: Game) => boolean; /** текст, который меняется по ходу дела (счётчик) */ dyn?: (g: Game) => string }
interface Stage { title: string; items: Item[] }

const has = (g: Game, t: string, n = 1) => (g.stats.built[t] ?? 0) >= n;
/** на здании этого типа есть работник (пристань — рыбак, пасека — пасечник) */
const staffed = (g: Game, t: string) => g.buildings.some(b => b.type === t && b.done && !b.dead && b.workers.some(u => !u.dead));
const fireOn = (g: Game) => !!g.flags.fireStarted;
/** пасека, подожжённая разбойниками, сгорела дотла (не успели потушить) — миссия на этом не провалена, а просто заканчивается */
const apiaryGone = (g: Game) => !!g.flags.apiaryBurned;
const apiaryBurning = (g: Game) => g.buildings.some(b => b.type === 'apiary' && !b.dead && b.burning);
const apiaryWhole = (g: Game) => g.buildings.some(b => b.type === 'apiary' && b.done && !b.dead && !b.burning && !b.repairReq && b.hp >= b.maxHp - 0.5);
const s1m = (g: Game) => !!g.flags.s1Mission;
/** открыт квест «Торговый Град» */
const tq = (g: Game) => !!g.flags.tradeQuest;
const marketOf = (g: Game) => g.buildings.find(b => b.type === 'market' && b.done && !b.dead) ?? null;
function pierQuestText(g: Game): string {
  const have = (g.flags.pierHave ?? {}) as Record<string, number>, c = BDEFS.tradepier.cost as Record<string, number>;
  const sum = (o: Record<string, number>) => Object.keys(c).reduce((a, k) => a + Math.min(c[k], o[k] ?? 0), 0), tot = Object.keys(c).reduce((a, k) => a + c[k], 0);
  return _t('Постройте торговую пристань (свезено ресурсов: {0} из {1})', sum(have), tot);
}
/** как игрок назвал соседний град (град у рощи) */
function neighborName(): string { return settlementName('s2') ?? _t('Град у рощи'); }
/** сколько жителей нужно, чтобы Первый Град считался процветающим */
const S1_POP = 20;
/** версия сценария: сохранения со старым сюжетом (разбойники с данью, Хозяин Рощи, капище) не переносят отметки о выполнении целей */
const STORY_VER = 2;
/** версия сценария Первого Града: 3 — помощь соседям вынесена в отдельный квест, появилось задание «наймите торговца»; 4 — помощь соседям = 100 серебра, «Главный град Велеса» — квест-заглушка ; 6 — после слов про усадьбы появляется квест «Постройте Усадьбу»; 5 — «Помощь соседям» разбита на два шага: накопить 100 серебра (счётчик, крестьянин говорит «хватит») → отправить обоз (старые отметки о выполнении по номерам заданий не подходят — цели пересчитываются) */
const S1_STORY_VER = 6;

/* Сюжет «Новая земля» (кампания). Зоны большой карты: 1 — Ягодная поляна, 4 — Каменистый берег, 3 — Железные горы (оттуда приходят разбойники).
   Этапы: развитие → кат-сцена с разбойниками (cutscene.ts) → «Потушите пожар» → «Совет деревень» (выход на глобальную карту).
   Хозяин Рощи, древнее капище, дань и набеги из сюжета пока убраны: код событий оставлен ниже (restoreEvent) — вернётся в следующих главах. */
/** сколько ополченцев нужно нанять в казармах (задание второй главы) */
/** сколько дозорных башен просит дружинник после победы на каменных скалах */
const TOWER_GOAL = 2;
const MILITIA_GOAL = 5;
/** через сколько секунд после разговора шайка прибежит из лагеря */
const RAID_DELAY = 240;
const CAMP_RAID_N = 5;
const militiaCount = (g: Game) => g.units.filter(u => !u.dead && u.team === 'player' && u.kind === 'militia').length;
const STAGES: Stage[] = [
  {
    title: _t('I. Развитие поселения'),
    items: [
      { id: 'expand', text: _t('Развивайте поселение, захватите ближайшие земли'), check: g => g.zones[4].owner === 1 && g.zones[1].owner === 1 },
      { id: 'pier', text: _t('Постройте рыбацкую пристань и назначьте рыбака'), when: g => !!g.flags.pierOpen, check: g => staffed(g, 'pier') },
      { id: 'apiary', text: _t('Постройте пасеку и назначьте пасечника'), when: g => !!g.flags.apiaryOpen, check: g => staffed(g, 'apiary') },
    ],
  },
  {
    title: _t('II. Потушите пожар'),
    items: [
      { id: 'douse', text: _t('Потушите пожар на пасеке'), when: fireOn, dyn: g => apiaryGone(g) ? _t('Пожар не потушен: пасека сгорела до основания') : _t('Потушите пожар на пасеке'), check: g => fireOn(g) && (apiaryGone(g) || !apiaryBurning(g)) },
      { id: 'repair', text: _t('Почините пасеку'), when: fireOn, dyn: g => apiaryGone(g) ? _t('Пасеку чинить не нужно: от неё ничего не осталось') : _t('Почините пасеку'), check: g => fireOn(g) && (apiaryGone(g) || (!apiaryBurning(g) && apiaryWhole(g))) },
    ],
  },
  {
    title: _t('III. Совет деревень'),
    items: [
      { id: 'council', text: _t('Выйдите на глобальную карту'), when: g => !!g.flags.councilCalled, check: g => !!g.flags.councilDone },
    ],
  },
  /* Вторая глава: серебро из Первого Града дошло → разбойники приходят за данью (cutscene.ts → playTribute) → отпор → новые земли → весточка из Первого Града */
  {
    title: _t('IV. Отпор разбойникам'),
    items: [
      { id: 'forestBandits', text: _t('Разберитесь с разбойниками в соседнем лесу'), when: g => !!g.flags.vengeTalk, check: g => !!g.flags.woodFire && !forestBandsAlive(g) },
      { id: 'craft', text: _t('Постройте дом ремесленника и наймите ремесленника'), when: g => !!g.flags.vengeTalk, check: g => staffed(g, 'craft') },
      { id: 'barracks', text: _t('Постройте Казармы и наймите минимум {0} ополченцев', MILITIA_GOAL), when: g => !!g.flags.vengeTalk,
        dyn: g => _t('Постройте Казармы и наймите минимум {0} ополченцев (ополченцев: {1} из {0})', MILITIA_GOAL, g.flags.militia5 ? MILITIA_GOAL : Math.min(MILITIA_GOAL, militiaCount(g))), check: g => !!g.flags.militia5 },
      // второй костёр — на каменных скалах (Железные горы). Пункт добавлен В КОНЕЦ списка этапа: номера прежних заданий в сохранениях не сдвигаются
      { id: 'stoneBandits', text: _t('Разберитесь с разбойниками на каменных карьерах (Железные горы)'), when: g => !!g.flags.vengeTalk && !!g.flags.stoneFire, check: g => !!g.flags.stoneFire && !stoneBandsAlive(g) },
    ],
  },
  {
    title: _t('V. Освойте новые земли'),
    items: [
      { id: 'wolves', text: _t('Избавьтесь от всех волков'), when: g => !!g.flags.newLands, check: g => !wolvesAlive(g) },
      { id: 'forest', text: _t('Захватите соседний лес (Сосновый бор)'), when: g => !!g.flags.newLands, check: g => g.zones[PINE]?.owner === 1 },
      { id: 'hunter', text: _t('Постройте угодья охотника и наймите охотника'), when: g => !!g.flags.newLands, check: g => staffed(g, 'lodge') },
    ],
  },
  {
    title: _t('VI. Весть из Первого Града'),
    items: [
      // камень добывать будем в следующей главе: пока задание только висит в списке
      { id: 'stone', text: _t('Раздобудьте камень для Первого Града'), when: g => !!g.flags.stoneQuest,
        dyn: () => _t('Раздобудьте камень для Первого Града (доставлено: {0} из {1})', Math.min(STONE_GOAL, readMap().stoneSent ?? 0), STONE_GOAL), check: () => !!readMap().stoneDone },
    ],
  },
  /* Разбойники на каменных скалах разбиты: шайка вернётся — нужны башни, а в Железных горах хватает камня и железа для оружейной */
  {
    title: _t('VII. Оборона земель'),
    items: [
      { id: 'towers', text: _t('Постройте дозорные башни (минимум {0})', TOWER_GOAL), when: g => !!g.flags.stoneCut,
        dyn: g => _t('Постройте дозорные башни (минимум {0}): построено {1} из {0}', TOWER_GOAL, Math.min(TOWER_GOAL, g.stats.built.tower ?? 0)), check: g => has(g, 'tower', TOWER_GOAL) },
      { id: 'armory', text: _t('Постройте Оружейную'), when: g => !!g.flags.armoryOpen, check: g => has(g, 'armory') },
    ],
  },
  /* Третья глава: шайка из лагеря нападает → отпор → изгнание разбойников (лагерь сжечь, землю занять) → кат-сцена с атаманом → древнее капище и дань богам.
     Этапы добавлены В КОНЕЦ списка: номера прежних заданий в сохранениях не сдвигаются. */
  {
    title: _t('VIII. Нападение шайки'),
    items: [
      { id: 'raid', text: _t('Держите оборону: разбойники нападут через {0}', fmtTime(RAID_DELAY)), when: g => !!g.flags.raidTalk, dyn: g => raidQuestText(g), check: g => !!g.flags.raidDone },
    ],
  },
  {
    title: _t('IX. Изгнать разбойников'),
    items: [
      { id: 'burnCamp', text: _t('Сожгите лагерь разбойников (вышки и палатки)'), when: g => !!g.flags.driveTalk, check: g => !campStanding(g) },
      { id: 'takeCamp', text: _t('Захватите земли разбойников'), when: g => !!g.flags.driveTalk, check: g => g.zones[7]?.owner === 1 },
    ],
  },
  {
    title: _t('X. Древнее капище'),
    items: [
      { id: 'volkhvHut', text: _t('Постройте Избу волхва и наймите волхва'), when: g => !!g.flags.shrineTalk, check: g => staffed(g, 'volkhvhut') },
      { id: 'takeShrine', text: _t('Захватите древнее капище'), when: g => !!g.flags.shrineOpen, check: g => g.zones[8]?.owner === 1 },
      { id: 'tribute', text: _t('Принесите дань древним богам: шкуры, мёд и серебро'), when: g => !!g.flags.tributeQuest, dyn: g => tributeText(g), check: g => !!g.flags.tributeDone },
    ],
  },
];
function fmtTime(sec: number): string { const m = Math.floor(sec / 60), r = Math.floor(sec % 60); return `${m}:${String(r).padStart(2, '0')}`; }
const campRaiders = (g: Game) => g.units.filter(u => !u.dead && u.flags.campRaid);
function raidQuestText(g: Game): string {
  if (g.flags.raidDone) return _t('Отбейтесь от разбойников из лагеря');
  if (!g.flags.raidSent) return _t('Держите оборону: разбойники нападут через {0}', fmtTime(Math.max(0, Math.ceil((g.flags.raidAt ?? g.time) - g.time))));
  return _t('Отбейтесь от разбойников из лагеря (разбойников: {0})', campRaiders(g).length);
}
/** соседний лес — Сосновый бор (район 2): там логово волков, дичь и костёр новой шайки */
const PINE = 2;
const forestBandsAlive = (g: Game) => g.units.some(u => !u.dead && u.flags.forestBand);
/** шайка у костра на каменных скалах (Железные горы, район 3) */
const STONE = 3;
const stoneBandsAlive = (g: Game) => g.units.some(u => !u.dead && u.flags.stoneBand);
const wolvesAlive = (g: Game) => g.units.some(u => !u.dead && u.kind === 'wolf' && !u.flags.temp);

/** Номера этапов миссии Первого Града (g.objectives[i]) */
const S1_CORE = 0, S1_HELP = 1, S1_TRADE = 3;
/** Миссия Первого Града после совета деревень (включается диалогом крестьянина при первом входе — showFirstCityIntro).
 *  Три независимых блока:
 *   • «Цели миссии» — рынок, торговец на рынке, 20 жителей. Когда выполнены все три, крестьянин заводит разговор «Град растёт» и открываются усадьбы (cityGrowsEvent);
 *   • «Помощь соседям» — собрать на рынке 100 серебра и отправить в соседний град (карта мира: передача припасов). Идёт сам по себе и на усадьбы не влияет;
 *   • «Квест: Главный град Велеса» — квест на будущее: без описания, не выполняется (висит только в Первом Граде). */
const S1_STAGES: Stage[] = [{
  title: _t('Цели миссии'),
  items: [
    { id: 'market', text: _t('Постройте рынок'), when: s1m, dyn: g => (marketQuest(g) ? _t('Постройте рынок на берегу — место отмечено золотым лучом') : _t('Постройте рынок')), check: g => has(g, 'market') },
    // s1Done: сохранения, где этап уже был пройден до появления этого задания, получают его выполненным
    { id: 'trader', text: _t('Наймите торговца на рынок'), when: s1m, check: g => !!g.flags.s1Done || staffed(g, 'market') },
    { id: 'prosper', text: _t('Постройте процветающий Град'), when: s1m, dyn: g => _t('Постройте процветающий Град (жителей: {0} из {1})', Math.min(S1_POP, g.stats.peakPop), S1_POP), check: g => g.stats.peakPop >= S1_POP },
  ],
}, {
  title: _t('Помощь соседям'),
  items: [
    // шаг 1: счётчик серебра в казне (серебро собирают торговлей на рынке). Дошло до 100 — крестьянин говорит «этого хватит» (helpEnoughEvent), флаг helpEnough запоминает это навсегда
    { id: 'collect', text: _t('Соберите {0} серебра для соседей', SILVER_AID), when: s1m,
      dyn: g => _t('Соберите {0} серебра для соседей (серебра: {1} из {2})', SILVER_AID, g.flags.helpEnough ? SILVER_AID : Math.min(SILVER_AID, Math.floor(g.res.silver)), SILVER_AID),
      check: g => !!g.flags.helpEnough },
    // шаг 2: обоз. Появляется, когда серебра набрали; выполнен, когда серебро дошло до соседнего града (карта мира: worldSim → MapState.helped)
    { id: 'send', text: _t('Отправьте обоз со {0} серебра в соседний град', SILVER_AID), when: g => !!g.flags.helpEnough,
      dyn: () => { const n = Math.min(SILVER_AID, readMap().silverSent ?? 0); const t = _t('Отправьте обоз со {0} серебра в «{1}»', SILVER_AID, neighborName()); return n > 0 && !readMap().helped ? _t('{0} (дошло: {1} из {2})', t, n, SILVER_AID) : t; },
      check: () => !!readMap().helped },
  ],
}, {
  // появляется, когда крестьянин сказал про усадьбы (cityGrowsEvent)
  title: _t('Рост града'),
  items: [
    { id: 'manor', text: _t('Постройте Усадьбу'), when: g => !!g.flags.s1Grown, check: g => has(g, 'manor') },
  ],
}, {
  // открывается, когда в Первый Град доехало 200 камня и крестьянин рассказал про торговый град (tradeCityEvent)
  title: _t('Торговый Град'),
  items: [
    { id: 'tlands', text: _t('Захватите все земли в округе'), when: tq,
      dyn: g => _t('Захватите все земли в округе (захвачено: {0} из {1})', g.zones.filter(z => z.owner === 1).length, g.zones.length), check: g => g.zones.every(z => z.owner === 1) },
    { id: 'tmarket', text: _t('Прокачайте Рынок до максимального уровня'), when: tq, dyn: g => _t('Прокачайте Рынок до максимального уровня (уровень: {0} из 3)', marketOf(g)?.level ?? 0), check: g => (marketOf(g)?.level ?? 0) >= 3 },
    { id: 'ttraders', text: _t('Посадите торговцев на все места Рынка'), when: tq,
      dyn: g => { const m = marketOf(g); return _t('Посадите торговцев на все места Рынка (торговцев: {0} из {1})', m ? m.workers.filter(u => !u.dead).length : 0, m ? m.slots : 4); },
      check: g => { const m = marketOf(g); return !!m && m.level >= 3 && m.workers.filter(u => !u.dead).length >= m.slots; } },
  ],
}, {
  // после кат-сцены с ладьёй: уникальное здание, которое строится вручную (ресурсы свозят на стройку)
  title: _t('Торговая пристань'),
  items: [
    { id: 'tradepier', text: _t('Постройте торговую пристань'), when: g => !!g.flags.pierQuest, dyn: g => pierQuestText(g), check: g => !!g.flags.pierBuilt },
  ],
}];
/** этап миссии Первого Града выполнен целиком */
const s1StageDone = (g: Game, i: number) => !!g.objectives[i]?.items.length && g.objectives[i].items.every(it => it.done);

/** Условий победы у «Новой земли» пока нет: миссия заканчивается выходом на глобальную карту (совет деревень) */
export const VICTORY: { id: string; text: string; check: (g: Game) => boolean }[] = [];

/** набег, который пока некуда выпустить (нет допустимой точки появления) — ждёт, пока она появится */
export interface PendingRaid { type: 'raid' | 'small' | 'wolf'; n: number }
export interface StoryState { v?: number; t: number; chk: number; nextEvent: number; lastEv: string; raidAt: number; season: number; smallAt: number; councilAt?: number; pending?: PendingRaid[]; cool?: Record<string, number> }

export function initStory(g: Game) {
  const s1 = !!(MAPCFG.tutorial && MAPCFG.free); // Первый Град — своя миссия
  (g as any).story = { v: s1 ? S1_STORY_VER : STORY_VER, t: 0, chk: 0, nextEvent: EVENT_FIRST, lastEv: '', raidAt: -1, season: -1, smallAt: -1, councilAt: -1, pending: [], cool: {} } as StoryState;
  if (isSandbox()) { g.objectives = sandboxObjectives(); return; } // песочница: свои задачи, без сюжета
  if (MAPCFG.cliffs) { // Скальный Град: своя короткая глава
    (g as any).story.v = CLIFFS_STORY_VER;
    g.objectives = CLIFFS_STAGES.map((st, i) => ({ stage: i, title: st.title, items: st.items.map(it => ({ id: it.id, text: it.text, done: false, vis: !it.when, gated: !!it.when })) }));
    return;
  }
  const stages = s1 ? S1_STAGES : STAGES;
  g.objectives = stages.map((st, i) => ({ stage: i, title: st.title, items: st.items.map(it => ({ id: it.id, text: it.text, done: false, vis: !it.when, gated: !!it.when })) }));
}

/** Диалог ждёт ответа: игра стоит на паузе (камера свободна — можно оглядеться, но время не идёт) */
function holdPause(g: Game) { if (!g.paused) { g.paused = true; g.flags._evPause = true; } }
function releasePause(g: Game) { if (g.flags._evPause && !g.events.some(e => e.who)) { g.flags._evPause = false; g.paused = false; } }

export function resolveEvent(g: Game, ev: GameEvent, i: number) {
  const o = ev.options[i]; if (!o) return;
  if (o.need && !g.canAfford(o.need)) { g.notify(_t('Не хватает ресурсов для этого выбора'), 'warn'); return; }
  if (o.need) g.pay(o.need, 'event');
  g.events = g.events.filter(e => e !== ev);
  releasePause(g);
  if (ev.soft) noteJournal(g, ev); // «мягкое» сообщение попадает в дневник только когда игрок на него ответил
  const jn = JOURNAL_NOTES[ev.id]; // дневник: на карте земель запись об этом решении уходит в архив
  if (jn?.closeOnPick && g.sid) closeJournal(`${ev.id}:${g.sid}`, `${jn.doneNote ?? _t('Ответ дан')}: ${o.label}`, g.year);
  o.act(); g.stats.eventsDone++; g.emit();
}
/** Дневник: всё, что нам сказали люди (game/journal.ts → JOURNAL_NOTES), записывается — на карте земель это раздел «Дневник» */
function noteJournal(g: Game, ev: GameEvent) {
  const n = JOURNAL_NOTES[ev.id]; if (!n || !g.sid) return;
  addJournal({ id: `${ev.id}:${g.sid}`, sid: g.sid, kind: n.kind, title: n.title, who: ev.who ?? 'chronicle', said: ev.text, meaning: n.meaning, build: n.build, year: g.year });
}
export function pushEvent(g: Game, ev: GameEvent) {
  if (g.events.some(e => e.id === ev.id)) return;
  if (ev.who) { ev.expire = undefined; ev.defaultOpt = undefined; holdPause(g); } // диалог без таймера: решает игрок
  g.events.push(ev);
  if (!ev.soft) noteJournal(g, ev);
  if (!ev.who) g.notify(_t('Событие: {0}', ev.title), ev.kind === 'bad' ? 'warn' : 'info', true);
  sfx.onEvent(ev.kind);
}

/* ---------- открытие построек ---------- */
/** Открыть постройку и подсветить её в меню строительства (подсветка гаснет, когда игрок нажмёт на неё — Game.seeBuilding) */
export function unlockBuilding(g: Game, id: string) {
  (g.flags.unlock ??= {})[id] = true; (g.flags.hl ??= {})[id] = true;
  if ((GLOBAL_UNLOCKS as readonly string[]).includes(id)) syncGlobalUnlocks(g);
}

/** Общие для всех градов открытия. Пристань рыбака и склад, открытые в одном граде, открыты везде; их разговоры звучат один раз на весь мир.
 *  Работает в обе стороны: что открыто здесь — уходит в карту мира (MapState.unlocked / told), что открыто в других градах — приходит сюда без подсветки и без диалога.
 *  Вызывается при входе в град, раз в полсекунды из updateStory и при выходе на карту (nav.returnToMap). Старые сохранения подтягиваются тем же путём. */
let savesMerged = false;
export function syncGlobalUnlocks(g: Game) {
  if (g.tut || isSandbox()) return; // настоящее обучение идёт по своему сценарию; песочница не связана с картой земель
  if (!savesMerged) { savesMerged = true; try { mergeUnlocksFromSaves(); } catch { /* ignore */ } } // один раз за сеанс: подтянуть открытия из сохранений других градов
  const m = readMap(), un = { ...(m.unlocked ?? {}) }, told = { ...(m.told ?? {}) };
  let changed = false;
  for (const id of GLOBAL_UNLOCKS) {
    if (g.flags.unlock?.[id] && !un[id]) { un[id] = true; changed = true; }
    if (un[id] && !g.flags.unlock?.[id]) (g.flags.unlock ??= {})[id] = true; // тихо: «Новое» здесь не нужно, игрок об этой постройке уже знает
  }
  for (const t of GLOBAL_TALKS) {
    if (g.flags[t] && !told[t]) { told[t] = true; changed = true; }
    if (told[t] && !g.flags[t]) g.flags[t] = true; // уже рассказали в другом граде — не повторяем
  }
  if (changed) writeMap({ unlocked: un, told });
}

/** Точка рядом с (cx, cz), где можно появиться налётчику (не наша земля, не неразведанная, не вода). Сама (cx, cz) уже проверена. */
function landPoint(g: Game, cx: number, cz: number, r: number): { x: number; z: number } {
  for (let k = 0; k < 40; k++) {
    const a = Math.random() * 6.28, rr = r * (0.5 + Math.random() * 0.5);
    const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
    if (g.raidSpawnOk(x, z)) return { x, z };
  }
  return { x: cx, z: cz };
}
/** Выпустить набег; если сейчас нет ни одной допустимой точки — поставить в очередь (повтор каждые полсекунды) */
function launch(g: Game, p: PendingRaid) {
  if (spawnPending(g, p)) return;
  const s = (g as any).story as StoryState; (s.pending ??= []).push(p);
}
function spawnPending(g: Game, p: PendingRaid) { return p.type === 'raid' ? spawnRaid(g, p.n) : p.type === 'small' ? spawnSmallRaid(g, p.n) : wolfPack(g); }

/* ---------- Хозяин Рощи ---------- */
function leshyEvent(g: Game): GameEvent | null {
  const le = g.units.find(u => u.kind === 'leshy' && !u.dead);
  if (!le) return null;
  return {
    id: 'leshy', title: _t('Хозяин Рощи'), icon: '🌲', kind: 'mystic', who: 'leshy',
    text: _t('Чужаки пришли на мои земли… Оставьте священную рощу нетронутой, и лес станет добр к вам: дичь пойдёт в ваши силки, а дерево — в ваши руки. Ступите в рощу с топором — и я не пощажу.'),
    options: [
      { label: _t('Принять договор'), sub: _t('Роща неприкосновенна. +25% дерева в чаще, дары леса, путь в чащу открыт.'), act: () => { g.flags.leshy = 'friendly'; g.flags.leshyDecided = true; g.pactWood = 1.25; g.addRes('fur', 4, undefined, undefined, 'event'); g.addRes('honey', 3, undefined, undefined, 'event'); g.addRes('spirit', 8, undefined, undefined, 'event'); g.notify(_t('Договор с Хозяином Рощи заключён. Лес благосклонен к вам.'), 'good'); } },
      { label: _t('Отказаться'), sub: _t('Хозяин Рощи будет нападать на лесорубов в чаще. Чащу нельзя занять, пока он не смирится.'), act: () => { g.flags.leshy = 'wary'; g.flags.leshyDecided = true; g.notify(_t('Хозяин Рощи недоволен. Лесорубам в чаще грозит беда. Его можно найти и договориться позже.'), 'warn'); } },
      { label: _t('Напасть на Хозяина Рощи'), sub: _t('Опасный бой (450 здоровья). Победа даст духовную силу, но лес проклянёт лесорубов (−15% дерева).'), act: () => { g.flags.leshy = 'hostile'; g.flags.leshyDecided = true; le.flags.hostile = true; g.notify(_t('Вы бросили вызов Хозяину Рощи! Лес гневается!'), 'bad'); } },
    ],
  };
}
export function offerLeshy(g: Game) {
  if (['friendly', 'hostile', 'dead'].includes(g.flags.leshy)) return;
  const ev = leshyEvent(g); if (ev) pushEvent(g, ev);
}

/* ---------- набег ---------- */
function spawnRaid(g: Game, n: number): boolean {
  const a = g.raidSpawnPoint(112, 27, 6); if (!a) return false;
  const raiders: Unit[] = [];
  for (let i = 0; i < n; i++) {
    const kind = i === 0 && n >= 6 ? 'ataman' : i % 3 === 2 ? 'banditarcher' : 'bandit';
    const p = landPoint(g, a.x, a.z, 3);
    const u = g.spawnUnit(kind, 'enemy', p.x, p.z);
    u.home = { x: 116, z: 20 }; u.order = { type: 'raid', target: g.townhall };
    raiders.push(u);
  }
  g.flags.raiders = raiders; g.flags.raidSent = true;
  g.notify(_t('Разбойников: {0}. Они идут к вашему поселению!', n), 'bad');
  return true;
}
function spawnSmallRaid(g: Game, n: number): boolean {
  const a = g.raidSpawnPoint(112, 27, 6); if (!a) return false;
  const list: Unit[] = [];
  for (let i = 0; i < n; i++) {
    const p = landPoint(g, a.x, a.z, 3);
    const u = g.spawnUnit(i === 2 ? 'banditarcher' : 'bandit', 'enemy', p.x, p.z);
    u.home = { x: 116, z: 20 }; u.order = { type: 'raid', target: g.townhall }; u.flags.small = true;
    list.push(u);
  }
  g.flags.smallRaiders = list;
  g.notify(_t('Шайка из {0} разбойников вышла на тропу к вашему поселению!', n), 'bad');
  return true;
}
const banditsAlive = (g: Game) => g.units.some(u => !u.dead && u.team === 'enemy' && ['bandit', 'banditarcher', 'ataman'].includes(u.kind));
function wolfPack(g: Game): boolean {
  const t = g.townhall;
  const ang = Math.random() * 6.28;
  // стая выходит из леса за пределами нашей земли и неразведанных районов; не ближе 18 ед. к граднице
  const a = g.raidSpawnPoint(t.x + Math.cos(ang) * 30, t.z + Math.sin(ang) * 26, 6, { x: t.x, z: t.z, d: 18 }); if (!a) return false;
  for (let i = 0; i < 3; i++) {
    const p = landPoint(g, a.x, a.z, 2.5);
    const u = g.spawnUnit('wolf', 'enemy', p.x, p.z);
    u.home = { x: t.x, z: t.z }; u.order = { type: 'raid', target: t }; u.flags.temp = true;
  }
  g.notify(_t('Волчья стая у границ поселения!'), 'bad');
  return true;
}

/* ---------- случайные события (говорят люди между собой, вслух — игрок решает, как поступить) ---------- */
/** Случайные события редки: первое — не раньше, чем через 8 минут игры, дальше — раз в 7–11 минут. Волки и неурожай, кроме того, имеют свой долгий «отдых»
    (EVENT_COOL), поэтому подряд и часто они прийти не могут. */
const EVENT_FIRST = 480;
const EVENT_GAP = (): number => 420 + Math.random() * 240;
const EVENT_COOL: Record<string, number> = { wolfpack: 1500, badharvest: 2100, forestgift: 700 };
const cooled = (g: Game, id: string) => g.time >= (((g as any).story as StoryState).cool?.[id] ?? 0);
function eventPool(g: Game): { id: string; w: number; ok: boolean; make: () => GameEvent }[] {
  return ([
    {
      id: 'wolfpack', w: 1, ok: g.buildings.length > 5 && g.time > 700 && cooled(g, 'wolfpack'), make: () => ({
        id: 'wolfpack', title: _t('Волки у околицы'), icon: '🐺', kind: 'bad', who: 'peasant',
        text: _t('Беда! Мужики у околицы волков приметили — целая стая, голодная. Скотина мечется, а бабы за ворота выйти боятся. Что делать станем?'),
        options: [
          { label: _t('Дать отпор'), sub: _t('Три волка нападут. Нужны воины. Шкуры — трофеи.'), act: () => launch(g, { type: 'wolf', n: 3 }) },
          { label: _t('Бросить стае мяса (−30 еды)'), sub: _t('Волки наедятся и уйдут.'), need: { food: 30 }, act: () => g.notify(_t('Волки ушли, получив мясо.'), 'info') },
        ],
      }),
    },
    {
      // Приход ведьмы пока отключён (ok: false) — код оставлен, вернём позже
      id: 'witch', w: 2, ok: false, make: () => ({
        id: 'witch', title: _t('Старая ведьма'), icon: '🧙', kind: 'mystic', expire: g.time + 90, defaultOpt: 2,
        text: _t('В деревню пришла сгорбленная старуха с мешком трав. «Редкий рецепт отвара для всходов — за серебро. Или за кувшин мёда…»'),
        options: [
          { label: _t('Купить рецепт (35 серебра)'), sub: _t('Навсегда: +12% еды с ферм.'), need: { silver: 35 }, act: () => { g.flags.recipe = true; g.notify(_t('Ведьмин рецепт улучшил урожаи!'), 'good'); } },
          { label: _t('Угостить мёдом (3 мёда)'), sub: _t('Ведьма поделится силой трав: +12 духа.'), need: { honey: 3 }, act: () => { g.addRes('spirit', 12, undefined, undefined, 'event'); g.notify(_t('Ведьма довольна и делится силой.'), 'good'); } },
          { label: _t('Прогнать'), sub: _t('Ничего не происходит.'), act: () => g.notify(_t('Ведьма ушла, ворча проклятия.'), 'info') },
        ],
      }),
    },
    {
      id: 'badharvest', w: 1, ok: g.season !== 3 && (g.stats.built.farm ?? 0) > 0 && g.time > 800 && cooled(g, 'badharvest'), make: () => ({
        id: 'badharvest', title: _t('Плохой урожай'), icon: '🌾', kind: 'bad', who: 'peasant',
        text: _t('С урожаем неладно: градом посевы побило, а на колосьях ржа. Коли сидеть сложа руки, половина поля пропадёт. Как поступим?'),
        options: [
          { label: _t('Выделить семена (−25 еды, −10 дерева)'), sub: _t('Посевы пересеют — урожай удастся спасти.'), need: { food: 25, wood: 10 }, act: () => g.notify(_t('Посевы пересеяны. Беда миновала.'), 'info') },
          { label: _t('Потерпеть'), sub: _t('Еда с ферм −45% на 2 минуты.'), act: () => { g.badHarvestUntil = g.time + 120; g.notify(_t('Плохой урожай: фермы дают меньше 2 минуты.'), 'warn'); } },
        ],
      }),
    },
    {
      id: 'forestgift', w: 3, ok: g.flags.leshy === 'friendly', make: () => ({
        id: 'forestgift', title: _t('Лесной дар'), icon: '🍃', kind: 'good', who: 'leshy',
        text: _t('Оставил я у края рощи короба с дичью, мёдом да шкурами. То мой поклон вам за то, что роща цела.'),
        options: [
          { label: _t('Принять дар'), sub: _t('+30 еды, +3 меха, +2 мёда.'), act: () => { g.addRes('food', 30, undefined, undefined, 'event'); g.addRes('fur', 3, undefined, undefined, 'event'); g.addRes('honey', 2, undefined, undefined, 'event'); g.notify(_t('Дары леса приняты.'), 'good'); } },
          { label: _t('Вернуть мёд духам (3 мёда)'), sub: _t('+15 духа и +40 дерева от благодарного леса.'), need: { honey: 3 }, act: () => { g.addRes('spirit', 15, undefined, undefined, 'event'); g.addRes('wood', 40, undefined, undefined, 'event'); g.notify(_t('Лес отплатил щедро.'), 'good'); } },
        ],
      }),
    },
  ]) as any;
}
function randomEvent(g: Game) {
  const s = (g as any).story as StoryState;
  const pool = eventPool(g).filter(e => e.ok && e.id !== s.lastEv);
  if (!pool.length) return;
  const tot = pool.reduce((a, e) => a + e.w, 0); let r = Math.random() * tot; let pick = pool[0];
  for (const e of pool) { r -= e.w; if (r <= 0) { pick = e; break; } }
  s.lastEv = pick.id;
  (s.cool ??= {})[pick.id] = g.time + (EVENT_COOL[pick.id] ?? 0);
  pushEvent(g, pick.make());
}

/* ---------- сюжетные диалоги: открытие построек, дань разбойникам, совет градов ---------- */
function shoreEvent(): GameEvent {
  return {
    id: 'shoreTalk', title: _t('Побережье'), icon: '🎣', kind: 'good', who: 'peasant',
    text: _t('Поглядите на берег! Тихая бухта, а рыбы в воде — видимо-невидимо. Лучшего места для лова не сыскать. Поставим тут пристань да посадим рыбака — будет и хлеб-соль на столе, и запас на зиму.'),
    options: [{ label: _t('Построим пристань'), sub: _t('Открыта постройка: Рыбацкая пристань.'), act: () => g0.notify(_t('Открыта постройка: Рыбацкая пристань'), 'good') }],
  };
}
function berryEvent(): GameEvent {
  return {
    id: 'berryTalk', title: _t('Ягодная поляна'), icon: '🐝', kind: 'good', who: 'peasant',
    text: _t('Сколько цветов-то, и пчёлы гудят над каждым кустом! Славное место для пасеки. Мёд — товар дорогой: и торговому люду продать можно, и духов задобрить.'),
    options: [{ label: _t('Заведём пасеку'), sub: _t('Открыта постройка: Пасека.'), act: () => g0.notify(_t('Открыта постройка: Пасека'), 'good') }],
  };
}
/** подсказка для notify из диалогов без замыкания на игру (игра подставляется перед показом) */
let g0!: Game;

const TRIBUTE = 40;
function tributeEvent(g: Game): GameEvent {
  return {
    id: 'tribute', title: _t('Дань разбойникам'), icon: '🗡️', kind: 'bad', who: 'bandit',
    text: _t('Слушайте все! Эти тропы — владения атамана Кудеяра, и всякий, кто здесь обживается, платит дань. Серебром. Не заплатите — придём сами, и от ваших изб останется один пепел.'),
    options: [
      { label: _t('Заплатить дань ({0} серебра)', TRIBUTE), sub: _t('Набегов не будет 3 минуты. Дальше шайка снова придёт за данью.'), need: { silver: TRIBUTE }, act: () => { g.truceUntil = Math.min(g.time + 900, Math.max(g.time, g.truceUntil) + 180); g.notify(_t('Посланец взял серебро и ушёл. Набегов не будет три минуты.'), 'info'); } },
      { label: _t('Отказать'), sub: _t('Разбойники не прощают отказа — скоро жди налёта.'), act: () => { const s = (g as any).story as StoryState; s.smallAt = g.time + 50; g.notify(_t('Посланец плюнул под ноги: «Ждите гостей».'), 'bad'); } },
    ],
  };
}
function councilEvent(): GameEvent {
  return {
    id: 'council', title: _t('Совет градов'), icon: '🏛️', kind: 'neutral', who: 'peasant',
    text: _t('Одним нам не сдюжить: и разбойники у порога, и зверь в лесу, и дальние земли зовут. Надобно созвать совет градов. Выйдем на карту земель Велеса — там и порешим, как нам дальше жить.'),
    options: [{ label: _t('Отправимся на карту земель'), sub: _t('Окно «Земли» → «На карту мира».'), act: () => g0.notify(_t('Откройте окно «Земли» и нажмите «На карту мира».'), 'info') }],
  };
}
/** Первый вход в Первый Град после совета деревень: крестьянин говорит о людях с побережья, дальше — миссия «Процветающий Град» (рынок подсвечен в меню) */
export function marketIntroEvent(g: Game): GameEvent {
  const city = settlementName('s1') ?? _t('Первый Град');
  return {
    id: 'marketIntro', title: _t('Люди с побережья'), icon: '⚖️', kind: 'good', who: 'peasant',
    text: _t('Слыхали вести? К нам с побережья потянется люд несметный — кто за работой, кто за защитой. Надобно быть готовыми принять всех. Верю я: быть «{0}» градом процветающим!', city),
    options: [{
      label: _t('Принять всех, кто придёт'),
      sub: _t('Миссия: постройте рынок и наймите торговца, вырастите процветающий Град. Отдельное задание — помочь соседям справиться с разбойниками.'),
      act: () => { g.flags.s1Mission = true; g.notify(_t('Новая миссия: «Процветающий Град»'), 'info', true); showMarketSpot(g, true); g.emit(); }, // камера подъезжает к берегу: там золотым лучом отмечено место рынка
    }],
  };
}
/** Вызывается при входе в Первый Град. Говорит крестьянин один раз — и только после того, как на карте прошёл совет деревень (MapState.marketTip). */
export function showFirstCityIntro(g: Game) {
  g0 = g; applyStoneGone(g);
  if (g.sid !== 's1' || g.tut || MAPCFG.sandbox || !readMap().marketTip) return;
  // Окрестные леса Первого Града открываются, когда во втором граде (Град у рощи) занят Сосновый бор (MapState.s2Forest, пишет updateStory второго града)
  let opened = false;
  if (!g.flags.s1Open && readMap().s2Forest) { openFirstCityLands(g, true); opened = true; }
  const landsTalk = () => { if (opened && !g.flags.s1LandsTalk) { g.flags.s1LandsTalk = true; pushEvent(g, s1LandsEvent(g)); } };
  if (g.flags.marketIntro) { // сохранение из прежней версии: разговор уже был — миссию включаем без повторного диалога
    if (!g.flags.s1Mission && !g.events.some(e => e.id === 'marketIntro')) g.flags.s1Mission = true;
    landsTalk();
    return;
  }
  g.flags.marketIntro = true; (g.flags.hl ??= {}).market = true;
  pushEvent(g, marketIntroEvent(g));
  landsTalk();
}
/** весть из Града у рощи: лес там занят — в Первом Граде можно занимать все окрестные земли */
function s1LandsEvent(g: Game): GameEvent {
  const city2 = neighborName();
  return {
    id: 's1LandsTalk', title: _t('Земли открыты'), icon: '🌲', kind: 'good', who: 'peasant',
    text: _t('Добрые вести из «{0}»! Соседи взяли под себя бор — стало быть, и нам дорога в лес не заказана. Можно разведывать и занимать все земли окрест: дерева там вдоволь, а в лесах водится дичь — её и бьют, и она понемногу сама возвращается. Камня и разбойников там нет, да берегитесь волков и медведя.', city2),
    options: [{ label: _t('Займём окрестные земли'), act: () => { g.notify(_t('Все окрестные земли открыты для захвата'), 'good', true); g.emit(); } }],
  };
}

/** Склад: упёрлись в потолок запасов — крестьянин говорит, что хранить негде. Склад открывается ТОЛЬКО когда игрок нажал «Построим склад».
 *  Пока ответа нет, сообщение «мягкое» (soft): флаг warehouseTalk не выставлен, склад закрыт, в дневнике записи нет, в сохранение оно не попадает.
 *  Не заметили (ушли на карту мира, в меню, перезагрузили) — считается, что сообщения не было, и оно придёт снова, когда запасы опять упрутся в потолок (rearm: capHit). */
function warehouseEvent(g: Game): GameEvent {
  return {
    id: 'warehouseTalk', title: _t('Негде хранить'), icon: '📦', kind: 'good', who: 'peasant', soft: true, rearm: 'capHit',
    text: _t('Закрома полны до краёв — новое добро класть некуда, и пропадает оно зазря. Негде нам товар хранить! Надобен склад: и запасов прибавится, и работникам не придётся ходить с полными руками.'),
    options: [{
      label: _t('Построим склад'), sub: _t('Открыта постройка: Склад (+150 к вместимости запасов).'),
      act: () => {
        g.flags.warehouseTalk = true; // сначала отметка «рассказали» — unlockBuilding сразу разнесёт её и открытие склада по всем градам (syncGlobalUnlocks)
        unlockBuilding(g, 'warehouse');
        g.notify(_t('Открыта постройка: Склад'), 'good'); g.emit();
      },
    }],
  };
}
/** Вызывается каждый игровой тик из Game (и в «Первом Граде» тоже): когда игрок упёрся в потолок какого-нибудь ресурса, крестьянин предлагает склад.
 *  Сам по себе вызов ничего не открывает и не отмечает — это делает только ответ игрока (warehouseEvent). */
export function checkWarehouse(g: Game) {
  if (MAPCFG.sandbox || !g.flags.capHit || g.flags.warehouseTalk || g.tut || !g.started || g.over) return;
  if (g.events.some(e => e.who)) return; // идёт другой диалог (в том числе сам «склад», ещё без ответа) — подождём
  g0 = g;
  syncGlobalUnlocks(g); // вдруг склад уже открыт игроком в другом граде — тогда он тихо открыт здесь, а flags.warehouseTalk выставлен
  if (g.flags.warehouseTalk) return;
  pushEvent(g, warehouseEvent(g));
}
/** Сохранения прежних версий: диалог про склад отмечал склад открытым ещё до ответа игрока и сохранялся «в ожидании». Раз событие лежит в сохранении — ответа не было:
 *  откатываем открытие (если склад так и не построили), сообщение считается несостоявшимся и придёт само, когда запасы снова упрутся в потолок. */
function revertUnansweredWarehouse(g: Game): null {
  const built = (g.stats.built.warehouse ?? 0) > 0 || g.buildings.some(b => b.type === 'warehouse' && !b.dead);
  if (built) return null; // склад уже есть — значит, игрок ответил
  delete g.flags.warehouseTalk; delete g.flags.unlock?.warehouse; delete g.flags.hl?.warehouse;
  if (!g.tut && g.sid) { // общая карта мира: «склад открыт» записал выход на карту с неотвеченным диалогом
    const m = readMap(), un = { ...(m.unlocked ?? {}) }, told = { ...(m.told ?? {}) };
    if (un.warehouse || told.warehouseTalk) { delete un.warehouse; delete told.warehouseTalk; writeMap({ unlocked: un, told }); }
  }
  return null;
}

function raidEvent(g: Game): GameEvent {
  return {
    id: 'raid', title: _t('Набег разбойников!'), icon: '🪓', kind: 'bad', who: 'peasant',
    text: _t('Дозорные кричат: Кудеяр всю шайку собрал и идёт на нас с востока! Хотят припасы забрать да избы пожечь. Сбирать ли нам дружину — или попробуем откупиться?'),
    options: [
      { label: _t('К бою!'), sub: _t('Налёт: 7 разбойников (с атаманом).'), act: () => launch(g, { type: 'raid', n: 7 }) },
      { label: _t('Откупиться (60 серебра)'), sub: _t('Разбойников придёт только 4.'), need: { silver: 60 }, act: () => launch(g, { type: 'raid', n: 4 }) },
    ],
  };
}
function smallRaidEvent(g: Game, n: number): GameEvent {
  return {
    id: 'smallraid', arg: n, title: _t('Дань за покой'), icon: '🗡️', kind: 'bad', who: 'bandit',
    text: _t('Срок вышел — подавайте дань! А не дадите, так наша шайка из {0} душ придёт и возьмёт сама. (Постоянный откуп — во вкладке «Дипломатия».)', n),
    options: [
      { label: _t('Встретить шайку'), sub: _t('Соберите воинов — разбойники скоро будут у поселения.'), act: () => launch(g, { type: 'small', n }) },
      { label: _t('Откупиться (35 серебра)'), sub: _t('Шайка повернёт обратно.'), need: { silver: 35 }, act: () => g.notify(_t('Разбойники взяли серебро и ушли.'), 'info') },
    ],
  };
}
function shrineOpenEvent(g: Game): GameEvent {
  return { id: 'shrineopen', title: _t('Путь открыт'), icon: '✨', kind: 'mystic', text: _t('С разгромом разбойников волшебная завеса вокруг заброшенного капища рассеялась. Идите к алтарю в глубине леса — на востоке.'), options: [{ label: _t('Понятно'), act: () => g.centerOn(146, 62) }] };
}
function shrineEvent(g: Game): GameEvent {
  return {
        id: 'shrine', title: _t('Древнее капище'), icon: '🏺', kind: 'mystic',
        text: _t('Под мхом открылась плита с рунами. Алтарь теплится голубым светом, а в нише лежит артефакт предков — Оберег Прародителей. Над поляной звучат голоса богов: они говорят о Белом Хребте — снежных пиках, где рождаются все воды Велеса. «Придёт час — и вы дойдёте туда». Этот край будет отмечен на карте земель.'),
        options: [
          { label: _t('Взять Оберег'), sub: _t('+30 духа, +10% ко всей добыче навсегда.'), act: () => { g.flags.shrineExplored = true; g.flags.artifact = 'amulet'; g.addRes('spirit', 30, undefined, undefined, 'event'); g.techs.add('ancestors'); g.notify(_t('Артефакт получен: Оберег Прародителей!'), 'good'); g.notify(_t('Боги поведали о Белом Хребте — он появится на карте земель.'), 'good'); } },
          { label: _t('Почтить духов и взять руну'), sub: _t('+50 духа, +5 мёда, +20 серебра.'), act: () => { g.flags.shrineExplored = true; g.flags.artifact = 'rune'; g.addRes('spirit', 50, undefined, undefined, 'event'); g.addRes('honey', 5, undefined, undefined, 'event'); g.addRes('silver', 20, undefined, undefined, 'event'); g.notify(_t('Руна предков принята. Духи благосклонны.'), 'good'); g.notify(_t('Боги поведали о Белом Хребте — он появится на карте земель.'), 'good'); } },
        ],
      };
}

/** Восстановление отложенного события из сохранения (варианты выбора — замыкания, поэтому событие собирается заново по id). */
export function restoreEvent(g: Game, id: string, arg?: number): GameEvent | null {
  g0 = g;
  switch (id) {
    case 'leshy': return leshyEvent(g);
    case 'raid': return raidEvent(g);
    case 'smallraid': return smallRaidEvent(g, arg ?? 2);
    case 'shrineopen': return shrineOpenEvent(g);
    case 'shrine': return shrineEvent(g);
    case 'shoreTalk': return shoreEvent();
    case 'berryTalk': return berryEvent();
    case 'tribute': return tributeEvent(g);
    case 'council': return councilEvent();
    case 'nameTalk': return null; // старые сохранения: диалога «назовём град» больше нет, имя просят на карте при выходе из рощи
    case 'marketIntro': return marketIntroEvent(g);
    case 'fireTalk': return fireTalkEvent(g);
    case 'vengeTalk': return vengeEvent(g);
    case 'vengeTalk2': return vengeTalk2Event(g);
    case 'newLandsTalk': return newLandsEvent(g);
    case 'stoneTalk': return stoneEvent(g);
    case 's1LandsTalk': return s1LandsEvent(g);
    case 'stoneWarn': return stoneWarnEvent(g);
    case 'stoneRich': return stoneRichEvent(g);
    case 'councilTalk': return councilTalkEvent(g);
    case 'cityGrows': return cityGrowsEvent(g);
    case 'depletedWood': case 'depletedStone': case 'depletedIron': return depletedEvent(g, DEPL_BY_EVENT[id]);
    case 'famine': return famineEvent(g);
    case 'famineFarms': return famineFarmsEvent(g);
    case 'helpEnough': return helpEnoughEvent(g);
    case 'raidTalk': return raidTalkEvent(g);
    case 'driveTalk': return driveTalkEvent(g);
    case 'shrineFound': return shrineFoundEvent(g);
    case 'shrineRoad': return shrineRoadEvent(g);
    case 'tributeDone': return tributeDoneEvent(g);
    case 'tributeDone2': return tributeDone2Event(g);
    case 'cliffsTalk': return cliffsTalkEvent(g);
    case 'cliffsAutumn': return cliffsAutumnEvent(g);
    case 'cliffsSurvived': return cliffsSurvivedEvent(g);
    case 'tributeDone3': return tributeDone3Event(g);
    case 'warehouseTalk': return revertUnansweredWarehouse(g); // новые сохранения этот диалог не хранят (soft); он лежит только в старых
    default: return eventPool(g).find(e => e.id === id)?.make() ?? null;
  }
}

/* ---------- основной цикл сюжета ---------- */
export function updateStory(g: Game, dt: number) {
  syncDipFlags(g, dt);
  if (isSandbox()) { updateSandbox(g, dt); return; } // песочница: только задачи, без диалогов и событий
  if (MAPCFG.cliffs) { updateCliffs(g, dt); return; } // Скальный Град: своя глава
  // дневник: построили то, что просили люди, — запись уходит в архив (работает и в Первом Граде, где сюжет выключен)
  if (g.sid && g.started && !g.tut) { const f = g.flags; f._jt = (f._jt ?? 0) + dt; if (f._jt > 1.5) { f._jt = 0; syncJournalBuilds(g.sid, g.stats.built, g.year); syncGlobalUnlocks(g); } }
  checkFamine(g, dt); // «нам не выжить без еды» — во всех поселениях, кроме обучения и песочницы
  checkDepletion(g, dt); // «рубить больше нечего»: дерево, камень или руда на наших землях кончились
  if (g.tut) return; // обучающий уровень идёт по своему сценарию (tutorial.ts)
  if (MAPCFG.tutorial) { updateFirstCity(g, dt); return; } // Первый Град: своя миссия (после совета деревень)
  const s = (g as any).story as StoryState;
  g0 = g;
  s.t += dt; s.chk -= dt;
  // просроченные события
  for (const ev of [...g.events]) if (ev.expire !== undefined && g.time > ev.expire) resolveEvent(g, ev, ev.defaultOpt ?? ev.options.length - 1);
  if (s.chk > 0) return;
  s.chk = 0.5;

  // смена сезона
  if (s.season !== g.season) {
    const prev = s.season; s.season = g.season;
    if (prev >= 0) {
      const msgs = [_t('Весна: природа оживает. Время сеять и строить.'), _t('Лето: сытая пора, фермы дают больше. Копите!'), _t('Осень: готовьте запасы — скоро зима. Стройте склады!'), _t('ЗИМА! Расход еды ×1.5, фермы почти встали, нужны дрова. Надеемся на запасы.')];
      g.notify(msgs[g.season], g.season === 3 ? 'bad' : 'info');
    }
  }

  const scene = !!g.cut?.active; // идёт кат-сцена
  const talking = scene || g.events.some(e => e.who); // пока идёт диалог или сцена, новых не начинаем

  // захват побережья и ягодной поляны: крестьянин подсказывает, что здесь строить; здание открывается
  if (g.zones[4].owner === 1 && !g.flags.shoreTalk && !talking) {
    g.flags.shoreTalk = true; g.flags.pierOpen = true; unlockBuilding(g, 'pier'); pushEvent(g, shoreEvent()); syncGlobalUnlocks(g);
  } else if (g.zones[1].owner === 1 && !g.flags.berryTalk && !talking) {
    g.flags.berryTalk = true; g.flags.apiaryOpen = true; unlockBuilding(g, 'apiary'); pushEvent(g, berryEvent());
  }
  // Град у рощи: первая достроенная постройка запоминается на карте. Имя граду просит сама карта — окном при выходе из рощи (диалога в самой роще нет).
  if (g.sid === 's2' && !g.flags.s2Built && g.buildings.some(b => b.done && !b.dead && b.type !== 'townhall')) {
    g.flags.s2Built = true; writeMap({ s2Built: true });
  }
  // ополченцы: казармы стоят и нанято нужное число — запоминаем навсегда (потом их могут и перебить)
  if (g.flags.vengeTalk && !g.flags.militia5 && has(g, 'barracks') && militiaCount(g) >= MILITIA_GOAL) {
    g.flags.militia5 = true; g.notify(_t('Дружина собрана: ополченцев — {0}', MILITIA_GOAL), 'good', true);
  }
  // сохранения, где «Отпор» уже начался: казармы и башня открыты и без повторного диалога
  if (g.flags.vengeTalk) for (const id of ['barracks', 'craft']) if (!g.flags.unlock?.[id]) (g.flags.unlock ??= {})[id] = true;
  // весть о камне получена и ополчение собрано: оживает вкладка «Дипломатия»
  if (g.flags.stoneQuest && g.flags.militia5 && !readMap().dipOpen && !talking) activateDiplomacy(g);
  // цели
  let cur = -1;
  g.objectives.forEach((st, i) => {
    let fresh = 0;
    st.items.forEach((it, k) => {
      const def = STAGES[i].items[k];
      it.vis = !def.when || it.done || def.when(g);
      if (def.dyn) it.text = def.dyn(g);
      if (!it.done && it.vis && def.check(g)) { it.done = true; fresh++; }
    });
    if (fresh && g.started) { sfx.onQuest(); if (st.items.every(it => it.done)) sfx.onStage(); } // «зачёркивание» задания
    if (cur < 0 && st.items.some(it => !it.done)) cur = i;
  });
  g.stageIdx = cur < 0 ? g.objectives.length : cur;
  // условия победы тоже «зачёркиваются»
  const vd: Record<string, boolean> = (g.flags._vd ??= {});
  for (const v of VICTORY) { const ok = v.check(g); if (ok && !vd[v.id]) { vd[v.id] = true; if (g.started && v.id !== 'found') sfx.onQuest(); } }

  // Кат-сцена с разбойниками: пристань и пасека построены, рыбак и пасечник назначены (все задания первого этапа выполнены).
  // Экран темнеет, разбойники приходят на пасеку и поджигают её (cutscene.ts) — после этого начинается миссия «Потушите пожар».
  const stage1 = !!g.objectives[0]?.items.every(it => it.done);
  if (stage1 && !g.flags.banditCut && !talking && g.events.length === 0 && g.started && !g.over) {
    g.flags._cutT = (g.flags._cutT ?? 0) + 0.5;
    if (g.flags._cutT >= 3) { g.flags._cutT = 0; g.cut = new Cutscene(g); void g.cut.playBandits(); return; }
  } else g.flags._cutT = 0;
  // Пожар потушен, пасека починена: крестьянин и дружинник решают собрать совет деревень.
  if (g.flags.fireStarted && !g.flags.fireTalk && !talking && g.events.length === 0 && g.objectives[1]?.items.every(it => it.done)) {
    g.flags.fireTalk = true; delete g.flags.fireBid;
    pushEvent(g, fireTalkEvent(g));
  }
  // Вторая глава. Серебро из Первого Града дошло до нас (карта мира) — разбойники приходят за данью (кат-сцена, cutscene.ts → playTribute)
  if (g.sid === 's2' && g.flags.councilDone && readMap().helped && !g.flags.tributeCut && !talking && g.events.length === 0 && g.started && !g.over) {
    g.flags._tribT = (g.flags._tribT ?? 0) + 0.5;
    if (g.flags._tribT >= 3) { g.flags._tribT = 0; g.cut = new Cutscene(g); void g.cut.playTribute(); return; }
  } else g.flags._tribT = 0;
  // после дани: «не будем терпеть» → дом ремесленника, шайка в соседнем лесу
  if (g.flags.tributeCut && !g.flags.vengeAsked && !talking && g.events.length === 0) { g.flags.vengeAsked = true; pushEvent(g, vengeEvent(g)); }
  // Сосновый бор в нашей власти: на карте мира запоминаем — в Первом Граде открывается захват окрестных земель
  if (g.sid === 's2' && !g.flags.s2ForestSent && g.zones[PINE]?.owner === 1) { g.flags.s2ForestSent = true; writeMap({ s2Forest: true }); g.notify(_t('Весть об этом дойдёт до Первого Града: там откроются окрестные земли'), 'info', true); }
  // наши напоролись на шайку со скал: «туда идти опасно»
  if (g.flags.stoneFire && !g.flags.stoneWarned && g.units.filter(u => !u.dead && u.team === 'player' && u.kind !== 'villager').length < MILITIA_GOAL && !talking && g.events.length === 0 && g.started && !g.over && g.units.some(u => !u.dead && u.flags.stoneBand && u.target && !u.target.dead && (u.target as Unit).team === 'player')) {
    g.flags.stoneWarned = true; pushEvent(g, stoneWarnEvent(g));
  }
  // шайка на каменных скалах разбита → кат-сцена (cutscene.ts → playStoneVictory)
  if (g.flags.stoneFire && g.flags.vengeTalk && !g.flags.stoneCut && !stoneBandsAlive(g) && !talking && g.events.length === 0 && g.started && !g.over) {
    g.flags._stoneT = (g.flags._stoneT ?? 0) + 0.5;
    if (g.flags._stoneT >= 2) { g.flags._stoneT = 0; g.cut = new Cutscene(g); void g.cut.playStoneVictory(g.flags.stoneFire); return; }
  } else g.flags._stoneT = 0;
  // после сцены: «здесь много камня и железа» → открывается Оружейная
  if (g.flags.stoneCut && !g.flags.stoneRichAsked && !talking && g.events.length === 0) { g.flags.stoneRichAsked = true; pushEvent(g, stoneRichEvent(g)); }
  // кат-сцена с убегающим разбойником показана: теперь открываются дозорные башни
  if (g.flags.stoneCut && !g.flags.towerOpen && !scene) {
    g.flags.towerOpen = true; unlockBuilding(g, 'tower');
    g.notify(_t('Открыта постройка: Дозорная башня'), 'good', true);
  }
  // каменные скалы (Железные горы) захвачены: открывается Рудник
  if (g.zones[STONE]?.owner === 1 && !g.flags.mineOpen && !talking && g.events.length === 0) {
    g.flags.mineOpen = true; unlockBuilding(g, 'mine');
    pushEvent(g, mineEvent(g));
  }
  // шайка у костра разбита → «освоим новые земли»
  if (g.flags.vengeTalk && g.flags.woodFire && !g.flags.newLandsAsked && !forestBandsAlive(g) && !talking && g.events.length === 0) { g.flags.newLandsAsked = true; pushEvent(g, newLandsEvent(g)); }
  // волки перебиты, лес наш, угодья охотника стоят → весточка из Первого Града
  if (g.flags.newLands && !g.flags.stoneAsked && g.objectives[4]?.items.every(it => it.done)) {
    if (g.flags.stoneReadyAt === undefined) g.flags.stoneReadyAt = g.time; // гонец приходит не сразу, а хотя бы через 10 секунд
    if (g.time - g.flags.stoneReadyAt >= 10 && !talking && g.events.length === 0) { g.flags.stoneAsked = true; pushEvent(g, stoneEvent(g)); }
  }
  if (updateChapter3(g, talking, scene)) return; // третья глава: оборона, изгнание разбойников, древнее капище
  // Случайные события: не во время кат-сцены и не пока идёт пожар. Хозяин Рощи, капище, дань и набеги разбойников в сюжете «Новой земли» пока не звучат.
  if (!scene && !(g.flags.fireStarted && !g.flags.fireTalk) && g.time > s.nextEvent && g.events.length < 2 && !g.over) {
    s.nextEvent = g.time + EVENT_GAP();
    randomEvent(g);
  }
  void orderMove; void CS; void dist; void banditsAlive;
}

/* ---------- вторая глава «Новой земли»: отпор, новые земли, весть из Первого Града ---------- */
/** после дани: люди не хотят больше терпеть */
function vengeEvent(g: Game): GameEvent {
  return {
    id: 'vengeTalk', title: _t('Не стерпим!'), icon: '⚔️', kind: 'bad', who: 'peasant',
    text: _t('Сгубили нашего человека ни за что ни про что! Не станем мы боле терпеть такого лиха. Надобно дать отпор — всеми силами, какие только есть!'),
    options: [{ label: _t('Продолжить'), act: () => pushEvent(g, vengeTalk2Event(g)) }],
  };
}
function vengeTalk2Event(g: Game): GameEvent {
  return {
    id: 'vengeTalk2', title: _t('Казармы и Дом ремесленника'), icon: '⚔️', kind: 'neutral', who: 'druzhinnik',
    text: _t('Построим казармы — обучим ополченцев. Но воину мало одной воли: ему нужно оружие, а оружие делает ремесленник, поэтому поставим ему Дом ремесленника и наймём мастера. Дозорные вышки пока строить рано — сперва надобно узнать, откуда ждать врага: они откроются чуть позже. Шайка же стоит станом в соседнем лесу, у костра, да ещё одна — на каменных скалах, у карьеров. Разобьём обе, а прежде того — окрепнем.'),
    options: [{
      label: _t('К оружию!'),
      sub: _t('Открыты постройки: Казармы и Дом ремесленника. Дозорные башни откроются позже.'),
      act: () => {
        g.flags.vengeTalk = true; unlockBuilding(g, 'craft'); unlockBuilding(g, 'barracks');
        const at = spawnForestBandits(g, PINE);
        const atS = spawnStoneBandits(g, STONE); // второй костёр — на каменных скалах (Железные горы)
        g.notify(_t('Открыта постройка: Казармы'), 'good');
        g.notify(_t('Открыта постройка: Дом ремесленника'), 'good');
        g.notify(_t('Новая цель: постройте Казармы и наймите {0} ополченцев', MILITIA_GOAL), 'info', true);
        g.notify(_t('Новая цель: разберитесь с разбойниками в соседнем лесу'), 'info', true, at);
        g.notify(_t('Новая цель: разберитесь с разбойниками на каменных карьерах'), 'info', true, atS);
        g.emit();
      },
    }],
  };
}
/** шайка у костра разбита: лес и дичь — надолго */
function newLandsEvent(g: Game): GameEvent {
  return {
    id: 'newLandsTalk', title: _t('Новые земли'), icon: '🌲', kind: 'good', who: 'peasant',
    text: _t('Разбили мы шайку! Гляньте, люди добрые, какой здесь бор: и леса, и дичи нам хватит надолго. Надобно лишь волков повывести да взять лес под себя. Поставим угодья охотника — будут и мясо, и шкуры.'),
    options: [{
      label: _t('Освоим новые земли'),
      act: () => {
        g.flags.newLands = true; unlockBuilding(g, 'lodge');
        g.notify(_t('Открыта постройка: Охотничий двор (угодья охотника)'), 'good');
        g.notify(_t('Новая цель: освойте новые земли'), 'info', true);
        g.emit();
      },
    }],
  };
}
/** гонец из Первого Града. В Первом Граде камня больше нет: россыпи выработаны, а последние запасы утонули в море при погрузке в ладью. */
function stoneEvent(g: Game): GameEvent {
  const s1 = !!readVState('s1'); // Первый Град основан — значит, камень у него к этому времени уже был
  const alive = !!g.flags.stoneFire && stoneBandsAlive(g);
  // где брать камень: на каменных скалах Железных гор — и там либо ещё сидит шайка, либо уже расчищено
  const where = alive
    ? _t(' Камень есть на каменных скалах — это Железные горы, на северо-востоке от вашего града, у каменных карьеров. Да только засела там шайка разбойников: пятеро у костра и стрелок меж ними. Без боя к камню не подступиться — соберите дружину покрепче, выбейте их оттуда, займите скалы и ставьте каменоломню. Нужно набрать 200 камня и отправить его в Первый Град обозом (вкладка «Дипломатия»).')
    : _t(' Камень есть на каменных скалах — это Железные горы, на северо-востоке от вашего града, у каменных карьеров. Шайку оттуда вы выбили, так что занимайте скалы и ставьте каменоломню. Нужно набрать 200 камня и отправить его в Первый Град обозом (вкладка «Дипломатия»).');
  const text0 = s1
    ? _t('Здравы будьте! Прибыл я из Первого Града — несу тяжкую весть. Камня у нас больше нет: россыпи на наших землях выбраны подчистую, а последние запасы мы грузили в ладью — да утонули они в море вместе с бортом. Просят вас соседи о помощи: нужно им 200 камня позарез. За него посулили платить серебром.')
    : _t('Здравы будьте! Прибыл я из Первого Града — несу вам весточку. Просят вас соседи о помощи: нет в их землях камня совсем, а нужно им 200 камня позарез. За него посулили платить серебром.');
  const text = text0 + where;
  return {
    id: 'stoneTalk', title: _t('Весть из Первого Града'), icon: '📜', kind: 'neutral', who: 'messenger', text,
    options: [{
      label: _t('Раздобудем камень'),
      sub: alive ? _t('Камень — на каменных скалах (Железные горы). Там засели разбойники.') : _t('Камень — на каменных скалах (Железные горы).'),
      act: () => {
        g.flags.stoneQuest = true;
        writeMap({ stoneGone: true }); wipeStone('s1'); // в Первом Граде камня больше нет: ни на карте, ни на складе
        g.notify(_t('Новая цель: раздобудьте 200 камня для Первого Града'), 'info', true);
        g.notify(alive ? _t('Камень — на каменных скалах (Железные горы), но там засели разбойники') : _t('Камень — на каменных скалах (Железные горы)'), alive ? 'warn' : 'info', true);
        const f = g.flags.stoneFire; if (f && typeof f.x === 'number') g.centerOn(f.x, f.z); else { const d = g.zones[STONE]?.def; if (d) g.centerOn(d.cx, d.cz); }
        g.emit();
      },
    }],
  };
}
/** Наши напоролись на шайку у костра на каменных скалах: туда идти опасно */
function stoneWarnEvent(g: Game): GameEvent {
  return {
    id: 'stoneWarn', title: _t('Осторожно: разбойники!'), icon: '⚠️', kind: 'bad', who: 'druzhinnik',
    text: _t('Стой, люди гибнут! На каменных скалах стоит шайка разбойников — пятеро у костра, и стрелок меж ними. Идти туда опасно: без крепкой дружины нас порубят. Отводите людей назад, соберите ополчение — тогда и пойдём на них всем миром.'),
    options: [{ label: _t('Отступаем'), act: () => { for (const u of g.units) if (!u.dead && u.team === 'player' && u.zone === STONE && u.kind === 'villager') { u.path = []; u.state = 'idle'; } g.notify(_t('На каменных скалах — шайка разбойников. Сначала соберите дружину'), 'warn', true); g.emit(); } }],
  };
}
/** Скалы наши: в Железных горах есть жилы — можно ставить рудник */
function mineEvent(g: Game): GameEvent {
  return {
    id: 'mineTalk', title: _t('Рудник'), icon: '⛏️', kind: 'good', who: 'peasant2',
    text: _t('Скалы теперь наши! Гляньте, как руда поблёскивает в породе — железа здесь вдоволь. Поставим рудник, посадим рудокопов: железо нужно и оружейной, и кузнецам, и стройке.'),
    options: [{ label: _t('Построим рудник'), sub: _t('Открыта постройка: Рудник.'), act: () => { g.notify(_t('Открыта постройка: Рудник'), 'good'); g.emit(); } }],
  };
}
/** Шайка на скалах разбита (после кат-сцены): камня и железа здесь вдоволь — открывается Оружейная */
function stoneRichEvent(g: Game): GameEvent {
  return {
    id: 'stoneRich', title: _t('Камень и железо'), icon: '⛏️', kind: 'good', who: 'peasant',
    text: _t('Глядите, люди добрые, что за земля! Камня здесь — горы, и железной руды вдоволь. Это нам очень поможет: из камня — крепкие стены, из железа — мечи и броня. В стане разбойников и слитки нашлись — пусть пойдут в дело. Поставим Оружейную! А берлогу медведя обойдём стороной: занять эти земли можно, когда зверя прогоним.'),
    options: [{
      label: _t('Построим Оружейную'),
      sub: _t('Открыта постройка: Оружейная. Земли Железных гор можно занимать, когда в них не останется врагов. +25 железа из стана разбойников.'),
      act: () => {
        g.flags.armoryOpen = true; unlockBuilding(g, 'armory'); openStoryZone(g, STONE);
        g.addRes('iron', 25, undefined, undefined, 'event');
        g.notify(_t('Открыта постройка: Оружейная'), 'good');
        g.notify(_t('Новая цель: постройте Оружейную'), 'info', true);
        g.notify(_t('Железные горы открыты для захвата'), 'info', true);
        g.emit();
      },
    }],
  };
}
/** сюжет открыл район: его можно занять (и юнитам войти, если он был закрыт преградой) */
function openStoryZone(g: Game, zi: number) {
  (g.flags.zoneOpen ??= {})[zi] = true; g.applyStoryLocks();
}
/** Вкладка «Дипломатия» оживает: в ней появляется соседний град (сообщение по центру, кнопка на верхней панели подсвечена, пока её не откроют) */
function activateDiplomacy(g: Game) {
  writeMap({ dipOpen: true, dipSeen: false });
  g.dipOpen = true; g.dipNew = true;
  const name = settlementName('s1') ?? _t('Первый Град');
  g.notify(_t('Открыта вкладка «Дипломатия»'), 'good', true);
  const was = g.paused; g.paused = true; g.emit();
  void noticeDialog(
    _t('Дипломатия'),
    _t('Теперь вкладка «Дипломатия» (кнопка с рукопожатием на верхней панели, она подсвечена) активна. В ней — соседний град «{0}»: ему можно отправить ресурс обозом или попросить ресурс у него. Обоз идёт год, и за год у града один обоз: пока он не вернулся, нового не отправить.', name),
  ).then(() => { if (!g.events.some(e => e.who)) g.paused = was; g.emit(); });
}
/** В Первом Граде камня больше нет (после вести гонца): россыпи выработаны, склад пуст. Вызывается при входе в град — на случай, если его ещё не было в сохранении. */
export function applyStoneGone(g: Game) {
  if (g.sid !== 's1' || g.tut || MAPCFG.sandbox || !readMap().stoneGone) return;
  // склад обнуляем только один раз и только пока в град не доехал камень: привезённый обозом камень должен лежать на складе
  if (!g.flags.stoneWiped && !(readMap().stoneSent ?? 0)) g.res.stone = 0;
  g.flags.stoneWiped = true;
  for (const n of g.world.nodes) if (n.kind === 'stone' && n.amt > 0) { n.amt = 0; n.group.visible = false; }
  g.emit();
}
/** то, что нужно сверять раз в секунду: открыта ли вкладка «Дипломатия», пришёл ли обоз */
function syncDipFlags(g: Game, dt: number) {
  const f = g.flags; f._dyT = (f._dyT ?? 0) + dt;
  if (f._dyT < 1) return;
  f._dyT = 0;
  const m = readMap(), open = isSandbox() || (!g.tut && !!m.dipOpen), isNew = open && !isSandbox() && !m.dipSeen;
  if (g.dipOpen !== open || g.dipNew !== isNew) { g.dipOpen = open; g.dipNew = isNew; g.emit(); }
  tickConvoys(g);
}

/* ---------- после пожара: совет деревень ---------- */
function fireTalkEvent(g: Game): GameEvent {
  return {
    id: 'fireTalk', title: _t('После пожара'), icon: '🔥', kind: 'neutral', who: 'peasant',
    text: g.flags.apiaryBurned
      ? _t('Сожгли пасеку до основания, душегубы — одни головешки остались! Надобно нам помыслить, как дальше быть. С этими разбойниками житья нам здесь не будет.')
      : _t('Надобно нам помыслить, как дальше быть. С этими разбойниками житья нам здесь не будет.'),
    options: [{ label: _t('Продолжить'), act: () => pushEvent(g, councilTalkEvent(g)) }],
  };
}
function councilTalkEvent(g: Game): GameEvent {
  return {
    id: 'councilTalk', title: _t('Совет деревень'), icon: '🏛️', kind: 'neutral', who: 'druzhinnik',
    text: _t('Созываем совет деревень.'),
    options: [{ label: _t('Отправимся на глобальную карту'), act: () => { g.flags.councilCalled = true; g.flags.mapNoticeOpen = true; showMapNotice(g); } }],
  };
}
/** окно по центру экрана: миссия «Выйдите на глобальную карту» */
function showMapNotice(g: Game) {
  g.notify(_t('Новая цель: выйдите на глобальную карту'), 'info', true);
  const was = g.paused; g.paused = true; g.emit();
  void noticeDialog(
    _t('Глобальная карта'),
    _t('Вы можете вернуться на глобальную карту в любой момент, но не бросайте деревню в убытке: деревни существуют и без вас. Кнопка «На карту мира» теперь открыта. Выйти на карту можно не только кнопкой «На карту мира» в окне «Земли» (кнопка на верхней панели), но и узкой кнопкой «На карту мира» под миникартой.'),
  ).then(() => { delete g.flags.mapNoticeOpen; if (!g.events.some(e => e.who)) g.paused = was; g.emit(); }); // кнопка «На карту мира» оживает, когда игрок закрыл сообщение
}

/* ---------- Первый Град: миссия «Процветающий Град» ---------- */
/** Когда миссия выполнена, крестьяне говорят, что град растёт и скоро станет главным в Велесе: открывается Усадьба и появляется второй этап миссии */
function cityGrowsEvent(g: Game): GameEvent {
  const city = settlementName('s1') ?? _t('Первый Град');
  return {
    id: 'cityGrows', title: _t('Град растёт'), icon: '🏰', kind: 'good', who: 'peasant',
    text: _t('Гляди-ка, люд честной, как наш «{0}» разросся! Что ни день — то новые избы да новые люди. Скоро станем мы главным градом всего Велеса.', city),
    options: [{
      label: _t('Возведём усадьбы'),
      sub: _t('Открыта постройка: Усадьба.'),
      act: () => {
        g.flags.s1Grown = true; unlockBuilding(g, 'manor');
        g.notify(_t('Открыта постройка: Усадьба'), 'good'); g.emit();
      },
    }],
  };
}
/** 200 камня доехали в Первый Град (любым обозом), игрок в граде: крестьянин говорит, что пора становиться торговым градом — открывается квест «Торговый Град» */
function tradeCityEvent(g: Game): GameEvent {
  return {
    id: 'tradeCity', title: _t('Камень прибыл!'), icon: '🪨', kind: 'good', who: 'peasant',
    text: _t('Камень доехал — вот и выручили нас соседи! Теперь можно и стены крепить, и избы ставить. Но на одном камне град не растёт. Надобно нам стать градом процветающим — торговым, чтоб о нас слава шла по всему Велесу. Займём все земли в округе, прокачаем Рынок до самого высокого уровня да посадим на него торговцев — пусть звон серебра слышен будет аж за морем!'),
    options: [{
      label: _t('Станем Торговым Градом!'),
      sub: _t('Новый квест: «Торговый Град» — захватить все земли, прокачать рынок полностью и посадить на него торговцев.'),
      act: () => { g.flags.tradeQuest = true; g.notify(_t('Новый квест: «Торговый Град»'), 'info', true); g.emit(); },
    }],
  };
}
/** Серебро для соседей собрано: крестьянин говорит, что столько хватит, и что пора слать обоз в соседний град */
function helpEnoughEvent(g: Game): GameEvent {
  const from = settlementName('s1') ?? _t('Первый Град'), to = neighborName();
  return {
    id: 'helpEnough', title: _t('Серебра довольно'), icon: '🪙', kind: 'good', who: 'peasant',
    text: _t('Гляньте-ка, люд честной: {0} монет в казне! Столько соседям будет в самый раз — и откупиться от разбойников на первое время, и дружину снарядить. Надобно теперь снарядить обоз и отправить его в «{1}».', SILVER_AID, to),
    options: [
      {
        label: _t('Отправим обоз'),
        sub: _t('Окно «Земли» → «На карту мира» → «Передача»: отправьте {0} серебра из «{1}» в «{2}». Обоз выедет в конце года.', SILVER_AID, from, to),
        act: () => { g.notify(_t('Новая цель: отправьте обоз со {0} серебра в «{1}»', SILVER_AID, to), 'info', true); if (g.sid && g.started) g.mapPrompt = true; g.emit(); },
      },
      { label: _t('Позже'), sub: _t('Серебро никуда не денется. Задание ждёт в дневнике на карте земель.'), act: () => g.notify(_t('Задание остаётся в дневнике: отправить серебро соседям.'), 'info') },
    ],
  };
}
/** Дневник на карте земель: с начала миссии там висит задание «отправить 100 серебра из первого града во второй, чтобы соседи справились с разбойниками» */
const HELP_JOURNAL = 'helpNeighbors:s1';
function addHelpJournal(g: Game) {
  addJournal({
    id: HELP_JOURNAL, sid: 's1', kind: 'quest', who: 'peasant', year: g.year,
    title: _t('Отправьте {0} серебра в «{city2}»', SILVER_AID),
    said: _t('Соседям одним с разбойниками не сладить. Соберём серебра — откупятся они на первое время да дружину снарядят. Подсобим им, люди добрые!'),
    meaning: _t('Соберите в граде «{city}» {0} серебра (его приносит торговля на рынке) и отправьте обозом в «{city2}», чтобы соседи справились с разбойниками. На карте земель нажмите «Передача», выберите, откуда и куда, положите в обоз серебро и закончите год: обоз выедет в конце года.', SILVER_AID),
  });
}

function updateFirstCity(g: Game, dt: number) {
  const f = g.flags; f._s1T = (f._s1T ?? 0) + dt;
  if (f._s1T < 0.5) return;
  f._s1T = 0;
  if (!f.s1Mission || !g.started || g.over) return;
  if (!f.helpJournal) { f.helpJournal = true; addHelpJournal(g); } // задание в дневнике карты земель
  // серебра накопилось (или соседям уже помогли — сохранение другой версии): запоминаем навсегда, даже если потом серебро потратят
  if (!f.helpEnough && (g.res.silver >= SILVER_AID || readMap().helped)) { f.helpEnough = true; if (readMap().helped) f.helpEnoughTalk = true; }
  if (readMap().helped && !f.helpJournalClosed) { f.helpJournalClosed = true; closeJournal(HELP_JOURNAL, _t('Серебро доставлено'), g.year); }
  if (f.s1Done && f.s1HelpDone === undefined) f.s1HelpDone = true; // сохранение прежней версии: «помощь соседям» входила в первый этап — раз он пройден, соседям уже помогли (сообщение второй раз не нужно)
  let fresh = 0;
  g.objectives.forEach((st, si) => st.items.forEach((it, k) => {
    const def = S1_STAGES[si]?.items[k]; if (!def) return;
    it.vis = !def.when || it.done || def.when(g);
    if (def.dyn) it.text = def.dyn(g);
    if (!it.done && it.vis && def.check(g)) { it.done = true; fresh++; }
  }));
  const cur = g.objectives.findIndex(st => st.items.some(it => !it.done));
  g.stageIdx = cur < 0 ? g.objectives.length : cur;
  // этап «Цели миссии» (рынок + торговец + 20 жителей) и «Помощь соседям» друг от друга не зависят
  const core = s1StageDone(g, S1_CORE), help = s1StageDone(g, S1_HELP);
  if (fresh) {
    sfx.onQuest();
    if (core && !f.s1Done) { f.s1Done = true; f.s1HelpDone ??= false; sfx.onStage(); g.notify(_t('Миссия выполнена: Град процветает!'), 'good', true); }
    if (help && !f.s1HelpDone) { f.s1HelpDone = true; g.notify(_t('Задание выполнено: серебро доставлено соседям!'), 'good', true); }
  }
  // серебра набрали: крестьянин говорит, что столько хватит и нужно отправить обоз в соседний град (один раз, когда никто другой не говорит)
  if (f.helpEnough && !f.helpEnoughTalk && !g.cut?.active && !g.events.some(e => e.who)) { f.helpEnoughTalk = true; g0 = g; pushEvent(g, helpEnoughEvent(g)); }
  // 200 камня доехали, мы в Первом Граде: разговор про торговый град (открывает квест). Разговор идёт один раз, когда никто больше не говорит
  if (readMap().stoneDone && !f.tradeTalk && !g.cut?.active && !g.events.some(e => e.who)) { f.tradeTalk = true; g0 = g; pushEvent(g, tradeCityEvent(g)); }
  // квест «Торговый Град» выполнен — кат-сцена: к берегу приплывает ладья с гостями
  if (f.tradeQuest && !f.tradeCut && s1StageDone(g, S1_TRADE) && !g.cut?.active && !g.events.some(e => e.who)) {
    f._tcT = (f._tcT ?? 0) + 0.5;
    if (f._tcT >= 2) { f._tcT = 0; f.tradeCut = true; g0 = g; g.cut = new Cutscene(g); void g.cut.playTradeShip(); return; }
  }
  // рынок есть, торговец нанят, жителей 20: крестьянин говорит, что град растёт (один раз), когда никто больше не говорит — открываются усадьбы и квест про них
  if (core && !f.s1GrowTalk && !g.cut?.active && !g.events.some(e => e.who)) { f.s1GrowTalk = true; g0 = g; pushEvent(g, cityGrowsEvent(g)); }
}

/* ---------- ресурс иссяк: «рубить больше нечего» ---------- */
type Depl = 'wood' | 'stone' | 'iron';
/** какая постройка добывает ресурс и как он зовётся в речи */
const DEPL: Record<Depl, { id: string; bld: string; name: () => string; intro: () => string }> = {
  wood: { id: 'depletedWood', bld: 'sawmill', name: () => _t('дерево'), intro: () => _t('Беда, люд честной! Вокруг нашего града не осталось ни одного дерева: лесорубам рубить нечего, а без дерева ни избы не поставить, ни стену не возвести.') },
  stone: { id: 'depletedStone', bld: 'quarry', name: () => _t('камень'), intro: () => _t('Беда, люд честной! Россыпи камня в наших землях выбраны подчистую: каменотёсам добывать больше нечего, а без камня крепкого дома не построить.') },
  iron: { id: 'depletedIron', bld: 'mine', name: () => _t('железо'), intro: () => _t('Беда, люд честной! Железная руда в наших землях иссякла: рудокопам добывать больше нечего, а без железа нет ни оружия, ни добрых орудий.') },
};
const DEPL_BY_EVENT: Record<string, Depl> = { depletedWood: 'wood', depletedStone: 'stone', depletedIron: 'iron' };
/** есть ли хоть одно дерево / жила этого ресурса на заданных землях (own: true — на наших, false — на ещё не занятых и доступных для захвата) */
function resourceOn(g: Game, r: Depl, own: boolean): boolean {
  const ok = (zi: number) => {
    const z = g.zones[zi]; if (!z) return false;
    if (own) return z.owner === 1;
    if (z.owner === 1 || g.zoneLocked(zi)) return false;
    if (MAPCFG.tutorial && !g.flags.s1Open && zi > 1) return false; // Первый Град: леса ещё закрыты
    if (!MAPCFG.tutorial && zi === 8 && !g.flags.shrineUnlocked) return false;
    return true;
  };
  if (r === 'wood') { for (const t of g.world.trees) if (t.amt > 0 && !t.prot && ok(t.zone)) return true; return false; }
  for (const n of g.world.nodes) if (n.kind === r && n.amt > 0 && ok(n.zone)) return true;
  return false;
}
const hasMarketBuilt = (g: Game) => g.buildings.some(b => b.type === 'market' && b.done && !b.dead);
/** у кого-то из соседей есть чем поделиться (хотя бы 20 единиц) */
function neighborHas(g: Game, r: Depl): boolean {
  return !!g.sid && neighbors(g.sid).some(n => (readVState(n)?.res[r] ?? 0) >= 20);
}
/** Речь о том, что ресурс на наших землях кончился. Что посоветовать — зависит от града:
 *   • есть рынок — купить на рынке (и просить у соседей, если у них есть);
 *   • рынка нет — только просить у соседей;
 *   • и в обоих случаях — занять новые земли, где этот ресурс ещё есть. */
function depletedEvent(g: Game, r: Depl): GameEvent {
  const d = DEPL[r], name = d.name();
  const market = hasMarketBuilt(g), ask = neighborHas(g, r), lands = resourceOn(g, r, false);
  let text = d.intro() + ' ';
  if (market && ask) text += _t('Выход у нас такой: попросить {0} у соседей — обоз придёт по карте мира, — либо купить на рынке за серебро.', name);
  else if (market) text += _t('Выход у нас такой: купить {0} на рынке за серебро.', name);
  else if (ask) text += _t('Остаётся одно: попросить {0} у соседей — обоз придёт по карте мира.', name);
  else if (!lands) text += _t('Худо наше дело: просить не у кого, а своего больше нет. Будем беречь, что осталось.');
  if (lands) text += (market || ask ? ' ' : '') + _t('А ещё можно занять новые земли, где этого добра вдоволь.');
  const options: EvOption[] = [];
  if (ask) options.push({ label: _t('Попросим у соседей'), sub: _t('Окно «Земли» → «На карту мира» → «Передача»: отправьте обоз с ресурсом «{0}» из соседнего града.', name), act: () => { if (g.sid && g.started) { g.mapPrompt = true; g.emit(); } } });
  if (market) options.push({ label: _t('Купим на рынке'), sub: _t('Нажмите на значок «{0}» на верхней панели: в окне ресурса можно купить за серебро.', name), act: () => g.notify(_t('Купить {0} можно на рынке: нажмите на значок ресурса на верхней панели.', name), 'info', true) });
  if (lands) options.push({ label: _t('Поищем новые земли'), sub: _t('Окно «Земли»: займите район рядом с вашими, где ещё осталось {0}.', name), act: () => g.notify(_t('Откройте окно «Земли» и займите район, где ещё осталось {0}.', name), 'info', true) });
  if (!options.length) options.push({ label: _t('Понятно'), act: () => g.notify(_t('Ресурс «{0}» на наших землях иссяк.', name), 'warn') });
  return { id: d.id, title: _t('Ресурс иссяк'), icon: r === 'wood' ? '🪵' : r === 'stone' ? '🪨' : '⛏️', kind: 'bad', who: 'peasant', options, text };
}
/** Раз в несколько секунд: на наших землях не осталось ни деревьев, ни камня, ни руды, а добывающая постройка уже стоит — крестьянин говорит об этом (один раз, пока ресурс снова не появится). */
function checkDepletion(g: Game, dt: number) {
  if (g.tut || isSandbox() || !g.sid || !g.started || g.over) return;
  const f = g.flags; f._dpT = (f._dpT ?? 0) + dt;
  if (f._dpT < 5) return;
  f._dpT = 0;
  const told: Record<string, boolean> = (f.deplTold ??= {});
  for (const r of ['wood', 'stone', 'iron'] as Depl[]) {
    const working = g.buildings.some(b => b.type === DEPL[r].bld && b.done && !b.dead);
    if (!working || resourceOn(g, r, true)) { if (told[r] && working) told[r] = false; continue; } // ресурс снова есть (заняли новые земли) — в следующий раз скажем опять
    if (told[r]) continue;
    if (g.cut?.active || g.events.some(e => e.who)) return; // кто-то говорит — подождём
    told[r] = true; g0 = g; pushEvent(g, depletedEvent(g, r));
    return; // за раз — одна речь
  }
}

/* ---------- голод: «без еды нам не выжить» ---------- */
/** Что говорит крестьянин, зависит от времени года. Осенью и зимой запасать еду уже поздно — остаётся просить помощи у соседей (famineEvent).
 *  Весной и летом ещё можно успеть вырастить хлеб: крестьянин говорит, что зиму мы не переживём, и зовёт строить фермы (famineFarmsEvent). */
function famineEvent(g: Game): GameEvent {
  return {
    id: 'famine', title: _t('Голод!'), icon: '🌾', kind: 'bad', who: 'peasant',
    text: _t('Беда лютая! Закрома пусты, а до новой жатвы нам не дотянуть: перемрём мы все до единого, ежели соседи не подсобят. Без хлеба не выжить нам! Надобно просить подмоги у соседнего града — выйти на карту мира и направить к нам обоз с едой.'),
    options: [
      { label: _t('Выйти на карту мира'), sub: _t('Окно «Земли» → «На карту мира». Отправьте обоз с едой из соседнего града.'), act: () => { if (g.sid && g.started) { g.mapPrompt = true; g.emit(); } } },
      { label: _t('Потерпим ещё'), sub: _t('Положимся на свои силы.'), act: () => g.notify(_t('Люди затянули пояса и надеются на лучшее.'), 'warn') },
    ],
  };
}
function famineFarmsEvent(g: Game): GameEvent {
  return {
    id: 'famineFarms', title: _t('Зиму не пережить'), icon: '🌾', kind: 'bad', who: 'peasant',
    text: _t('Худо дело, люд честной! Еды у нас мало, а ртов много. Коли так пойдёт, зиму нам не пережить: зимой поля встанут, а есть мы станем куда больше. Надобно больше еды! Давайте строить фермы, пока земля родит.'),
    options: [{
      label: _t('Построим фермы'),
      sub: _t('Поставьте больше ферм и назначьте на них земледельцев: летом поля дают больше всего еды.'),
      act: () => {
        if (g.isUnlocked('farm')) (g.flags.hl ??= {}).farm = true; // ферма подсвечена в меню строительства
        g.notify(_t('Новая цель: стройте фермы — к зиме нужно больше еды'), 'info', true); g.emit();
      },
    }],
  };
}
/** есть ли у кого просить помощи: соседний град основан и у него есть чем поделиться */
function neighborHasFood(g: Game): boolean {
  return !!g.sid && neighbors(g.sid).some(n => (readVState(n)?.res.food ?? 0) >= 30);
}
/** Раз в несколько секунд прикидываем: если оставить град как есть — доживут ли люди до того, как хозяйство оправится? Если почти все крестьяне вымрут
 *  (расчёт тот же, что на карте земель), крестьянин бьёт тревогу. Осенью и зимой (и когда еды уже в обрез) — просит помощи соседей; весной и летом —
 *  говорит, что зиму не пережить, и зовёт строить фермы. Каждая речь звучит один раз за беду: снова — только когда беда минует и вернётся. */
function checkFamine(g: Game, dt: number) {
  if (g.tut || isSandbox() || !g.sid || !g.started || g.over) return;
  const f = g.flags; f._fmT = (f._fmT ?? 0) + dt;
  if (f._fmT < 4) return;
  f._fmT = 0;
  if (g.ecoHist.length < 90 || g.time < 480) return; // первые минуты игры хозяйство только налаживается, а прогноз ещё сырой: тревогу не бьём
  const o = liveOutlook(g);
  if (!o.doomed) { f._fmOk = (f._fmOk ?? 0) + 4; if (f._fmOk >= 60) { f.famineSent = false; f.famineFarmsSent = false; } return; }
  f._fmOk = 0;
  if (g.cut?.active || g.events.some(e => e.who)) return;
  if (g.season >= 2) { // осень, зима: хлеб уже не вырастить — помощь соседей
    const scarce = g.res.food <= Math.max(25, g.foodUse * DAY_LEN * 2); // еды осталось меньше чем на двое суток (или голод уже начался)
    if (f.famineSent || !scarce || !neighborHasFood(g)) return;
    f.famineSent = true; g0 = g; pushEvent(g, famineEvent(g));
  } else { // весна, лето: ещё можно успеть — стройте фермы
    if (f.famineFarmsSent) return;
    f.famineFarmsSent = true; g0 = g; pushEvent(g, famineFarmsEvent(g));
  }
}

/* ---------- третья глава «Новой земли»: оборона, изгнание разбойников, древнее капище ---------- */
/** шайки в лесу и на скалах разбиты, башни и оружейная стоят: можно ждать мести */
function defenseReady(g: Game): boolean {
  return !!g.flags.woodFire && !forestBandsAlive(g) && !!g.flags.stoneCut && !stoneBandsAlive(g) && has(g, 'armory') && has(g, 'tower', TOWER_GOAL);
}
function raidTalkEvent(g: Game): GameEvent {
  return {
    id: 'raidTalk', title: _t('Быть беде!'), icon: '🛡️', kind: 'bad', who: 'druzhinnik',
    text: _t('Слушайте, люди добрые! Шайки в бору и на скалах мы разогнали, башни стоят, оружейная работает — да только разбойники такого не прощают. Дозорные сказывают: в стане за Железными горами уже точат ножи. Скоро на нас нападут! Держим оборону: стрелков — на башни, ополчение — к градницe, и никого не пропускать!'),
    options: [{
      label: _t('Держим оборону!'),
      sub: _t('Через несколько минут из лагеря прибегут 5 разбойников. Таймер — в списке заданий.'),
      act: () => {
        g.flags.raidTalk = true; g.flags.raidAt = g.time + RAID_DELAY;
        g.notify(_t('Новая цель: держите оборону — разбойники нападут через {0}', fmtTime(RAID_DELAY)), 'warn', true); g.emit();
      },
    }],
  };
}
/** из лагеря (район 7) выбегают пять разбойников и идут на градницу */
function spawnCampRaid(g: Game): boolean {
  const z = ZONES[7], th = g.townhall; if (!z || !th) return false;
  const kinds = ['bandit', 'bandit', 'banditarcher', 'bandit', 'bandit'];
  for (let i = 0; i < CAMP_RAID_N; i++) {
    let p: { x: number; z: number } | null = null;
    for (let k = 0; k < 60 && !p; k++) {
      const a = Math.random() * 6.28, r = 7 + Math.random() * 8, x = z.cx + Math.cos(a) * r, zz = z.cz + Math.sin(a) * r;
      if (g.world.heightAt(x, zz) > 0.4 && !g.blockedFor(x, zz, true)) p = { x, z: zz };
    }
    p ??= { x: z.cx, z: z.cz + 9 };
    const u = g.spawnUnit(kinds[i], 'enemy', p.x, p.z);
    u.home = { x: z.cx, z: z.cz }; u.order = { type: 'raid', target: th }; u.flags.campRaid = true;
  }
  g.flags.raidSent = true;
  g.notify(_t('Разбойники выбежали из лагеря и идут на град: {0}!', CAMP_RAID_N), 'bad', true, { x: z.cx, z: z.cz });
  return true;
}
/** отбились: «выбьем разбойников из наших земель» */
function driveTalkEvent(g: Game): GameEvent {
  return {
    id: 'driveTalk', title: _t('Выбьем разбойников!'), icon: '🔥', kind: 'good', who: 'druzhinnik',
    text: _t('Отбились, слава богам! Но покуда их стан стоит у нас под боком, покоя не видать: оправятся — и придут снова. Не станем ждать! Выбьем разбойников из наших земель: сожжём их лагерь дотла — и вышки, и палатки — да займём землю, на которой они хозяйничали.'),
    options: [{
      label: _t('Выбьем их!'),
      sub: _t('Сожгите лагерь (факелами воинов) и захватите земли разбойников. За победу — серебро.'),
      act: () => {
        g.flags.driveTalk = true; openStoryZone(g, 7);
        g.notify(_t('Новая цель: разберитесь с разбойниками — сожгите лагерь и захватите их земли'), 'info', true);
        g.centerOn(ZONES[7].cx, ZONES[7].cz); g.emit();
      },
    }],
  };
}
/** после смерти атамана: разведчики нашли древнее капище */
function shrineFoundEvent(g: Game): GameEvent {
  return {
    id: 'shrineFound', title: _t('Древнее капище'), icon: '🏺', kind: 'mystic', who: 'peasant',
    text: _t('Слышь, люд честной, вести у меня! Разведчики наши ходили по дальним лесам, на восток от разбойничьего стана, — и нашли там древнее капище. Идолы стоят старые, мхом поросли, а на алтаре руны светятся… Место непростое, силой веет. Надобно его изучить, а без волхва тут не обойтись. Поставим Избу волхва!'),
    options: [{
      label: _t('Построим Избу волхва'),
      sub: _t('Открыта постройка: Изба волхва. Когда она встанет и в ней поселится волхв — откроется путь к древнему капищу.'),
      act: () => {
        g.flags.shrineTalk = true; unlockBuilding(g, 'volkhvhut');
        g.notify(_t('Открыта постройка: Изба волхва'), 'good'); g.notify(_t('Новая цель: постройте Избу волхва и наймите волхва'), 'info', true); g.emit();
      },
    }],
  };
}
/** изба волхва стоит: завеса над капищем спала, путь открыт */
function shrineRoadEvent(g: Game): GameEvent {
  return {
    id: 'shrineRoad', title: _t('Путь к капищу'), icon: '✨', kind: 'mystic', who: 'volkhv',
    text: _t('Духи откликнулись на мою избу: завеса над древним капищем спала, а над алтарём в глуши зажёгся Шар духов — я чувствую его свет даже отсюда. Тропа открыта. Ступайте на восток и займите это место, пока им не завладел недобрый глаз. Войдите с почтением: земля там помнит богов.'),
    options: [{
      label: _t('Идём к капищу'),
      act: () => {
        g.notify(_t('Новая цель: захватите древнее капище'), 'info', true); g.centerOn(146, 62);
        window.setTimeout(() => g.world.shrineScene?.setOrb(true), 700); // камера успевает дойти — шар загорается на глазах
        g.emit();
      },
    }],
  };
}
/* Дань принесена: монолог волхва в три реплики (каждая — отдельное окно диалога, следующая появляется после ответа). Пути на карте открываются после последней. */
function tributeDoneEvent(g: Game): GameEvent {
  return {
    id: 'tributeDone', title: _t('Дань принесена'), icon: '🌟', kind: 'mystic', who: 'volkhv',
    text: _t('Боги приняли дары! Слышите, как гудит земля под ногами? Шар засиял ярче — духи подтвердили своё слово: ответы ждут нас на Белом Хребте.'),
    options: [{
      label: _t('Слава древним богам!'), sub: _t('+30 духа.'),
      act: () => { g.addRes('spirit', 30, undefined, undefined, 'event'); g.notify(_t('Дань древним богам принесена'), 'good', true); pushEvent(g, tributeDone2Event(g)); g.emit(); },
    }],
  };
}
function tributeDone2Event(g: Game): GameEvent {
  return {
    id: 'tributeDone2', title: _t('Воля богов'), icon: '🏔️', kind: 'mystic', who: 'volkhv',
    text: _t('Боги направляют нас к Белому Хребту, но путь туда полон трудностей. Горы суровы, зимы долги, а силы нам понадобятся немалые: нужны нам поля плодородные, чтобы вдоволь кормить людей, и шахты — камень да железо, без которых в горах не выстоять.'),
    options: [{ label: _t('Слушаем, волхв'), act: () => { pushEvent(g, tributeDone3Event(g)); g.emit(); } }],
  };
}
function tributeDone3Event(g: Game): GameEvent {
  return {
    id: 'tributeDone3', title: _t('Пути открыты'), icon: '🗺️', kind: 'mystic', who: 'volkhv',
    text: _t('Боги открыли мне пути, что помогут нам сделать Велес процветающим. Один ведёт к Тёмным скалам — там камень и железо, но земля скудна. Другой — к Широким полям, где чернозём да простор. Идите на карту земель, и пусть путь ваш будет лёгок!'),
    options: [{
      label: _t('Идём на карту земель'),
      act: () => { g.flags.tributeEnd = true; if (g.sid === 's2') markS2Won(); g.notify(_t('На карте земель открылись новые пути: Тёмные скалы и Широкие поля'), 'good', true); g.emit(); },
    }],
  };
}

/** Каждые полсекунды (из updateStory). true — запущена кат-сцена: остальной сюжет в этот тик не идёт. */
function updateChapter3(g: Game, talking: boolean, scene: boolean): boolean {
  const f = g.flags;
  const free = !talking && !scene && g.events.length === 0 && g.started && !g.over;
  g0 = g;
  // 1. победили шайки в лесу и на скалах, построили оружейную и башни — разговор о нападении
  if (!f.raidTalk && free && defenseReady(g)) pushEvent(g, raidTalkEvent(g));
  // 2. таймер вышел — из лагеря прибегают пятеро
  if (f.raidTalk && !f.raidSent && !scene && g.time >= f.raidAt) spawnCampRaid(g);
  // 3. отбились
  if (f.raidSent && !f.raidDone && campRaiders(g).length === 0) { f.raidDone = true; g.notify(_t('Нападение отбито!'), 'good', true); }
  if (f.raidDone && !f.driveAsked && free) { f.driveAsked = true; pushEvent(g, driveTalkEvent(g)); }
  // 4. лагерь сожжён, земля занята: серебро и кат-сцена с атаманом
  if (f.driveTalk && !f.campReward && g.zones[7]?.owner === 1 && !campStanding(g)) {
    f.campReward = true; g.addRes('silver', 120, undefined, undefined, 'kill');
    g.notify(_t('Лагерь разбойников сожжён, земли наши! Трофеи: +120 серебра'), 'good', true);
  }
  if (f.campReward && !f.campCut && free) {
    f._campT = (f._campT ?? 0) + 0.5;
    if (f._campT >= 2) { f._campT = 0; g.cut = new Cutscene(g); void g.cut.playCampFall(); return true; }
  } else f._campT = 0;
  // 5. разведчики нашли древнее капище
  if (f.campCut && !f.shrineAsked && free) { f.shrineAsked = true; pushEvent(g, shrineFoundEvent(g)); }
  // 6. изба волхва построена: завеса спадает, путь открыт, место разведано
  if (f.shrineTalk && !f.shrineOpen && staffed(g, 'volkhvhut') && !talking) { // мало построить избу — в ней должен поселиться нанятый волхв
    f.shrineOpen = true; f.shrineUnlocked = true; f.shrineOrb = true;
    g.unsealShrine(); g.revealZone(8); openStoryZone(g, 6);
    pushEvent(g, shrineRoadEvent(g));
  }
  // 7. капище захвачено — кат-сцена с волхвом
  if (f.shrineOpen && g.zones[8]?.owner === 1 && !f.shrineCut && free) {
    f._shrT = (f._shrT ?? 0) + 0.5;
    if (f._shrT >= 2) { f._shrT = 0; g.cut = new Cutscene(g); void g.cut.playShrine(); return true; }
  } else f._shrT = 0;
  // 8. дань принесена
  if (f.tributeDone && !f.tributeTalk && free) {
    f.tributeTalk = true; pushEvent(g, tributeDoneEvent(g));
    // монолог волхва закончится словами о путях — тогда (tributeEnd) на карте мира открываются Белый Хребет и два новых пути: Тёмные скалы и Широкие поля
  }
  if (f.tributeEnd && g.sid === 's2' && !readMap().s2Won) markS2Won(); // страховка: сохранение сделано между последней репликой и записью на карту
  return false;
}


/* =====================================================================
   Скальный Град (Тёмные Скалы, третий град: открывается рассказом волхва на древнем капище)
   Земля здесь скудная: зерном сыт не будешь. Главное — склады, запасливость и помощь соседних градов (обозы с карты земель).
   ===================================================================== */
const CLIFFS_STORY_VER = 1;
/** сколько еды нужно собрать до зимы и сколько складов построить */
const CLIFFS_FOOD = 300, CLIFFS_WH = 2;
const whCount = (g: Game) => g.buildings.filter(b => b.type === 'warehouse' && b.done && !b.dead).length;
const CLIFFS_STAGES: Stage[] = [{
  title: _t('I. Суровая зима в скалах'),
  items: [
    { id: 'cfwh', text: _t('Постройте склады'), when: g => !!g.flags.cfTalk, dyn: g => _t('Постройте склады (построено: {0} из {1})', Math.min(whCount(g), CLIFFS_WH), CLIFFS_WH), check: g => whCount(g) >= CLIFFS_WH },
    { id: 'cfhelp', text: _t('Попросите помощи у соседних градов: обоз с едой'), when: g => !!g.flags.cfTalk, check: g => !!g.flags.convoyGot },
    { id: 'cffood', text: _t('Запаситесь едой на зиму'), when: g => !!g.flags.cfTalk, dyn: g => _t('Запаситесь едой на зиму (еды: {0} из {1})', Math.min(CLIFFS_FOOD, Math.floor(g.res.food)), CLIFFS_FOOD), check: g => !!g.flags.cfFood || g.res.food >= CLIFFS_FOOD },
    { id: 'cfwinter', text: _t('Переживите первую зиму'), when: g => !!g.flags.cfTalk, check: g => !!g.flags.cfSurvived },
  ],
}];
function cliffsTalkEvent(g: Game): GameEvent {
  return {
    id: 'cliffsTalk', title: _t('Скалы'), icon: '⛰️', kind: 'neutral', who: 'peasant',
    text: _t('Ну и край, староста… Камень да скалы кругом, а земли плодородной тут почти нет — тонкий слой над камнем, хлеб здесь родит скудно. Сами мы тут не прокормимся. Нужна нам будет помощь соседних градов — пусть шлют обозы с едой, а мы им — камень да железо. И запасливость: зима в скалах суровая, длинная. Надобно ставить склады, чтобы мы могли прокормиться всю зиму!'),
    options: [{
      label: _t('Построим склады'), sub: _t('Открыта постройка: Склад (она будет доступна во всех градах). Обозы можно отправить и попросить на карте земель.'),
      act: () => {
        g.flags.cfTalk = true; g.flags.warehouseTalk = true; unlockBuilding(g, 'warehouse');
        g.notify(_t('Открыта постройка: Склад'), 'good'); g.notify(_t('Новая цель: постройте склады и запаситесь едой на зиму'), 'info', true); g.emit();
      },
    }],
  };
}
function cliffsAutumnEvent(g: Game): GameEvent {
  const low = g.res.food < CLIFFS_FOOD;
  return {
    id: 'cliffsAutumn', title: _t('Осень в скалах'), icon: '🍂', kind: low ? 'bad' : 'neutral', who: 'peasant',
    text: low
      ? _t('Осень на дворе, староста, а закрома пусты! В скалах зима лютая — одной охотой и рыбой не перебьёмся. Шлите весть соседним градам: пусть пришлют обоз с едой, и складывайте всё впрок. Без запаса мы зимой не выживем.')
      : _t('Осень на дворе, староста. Запасы у нас пока есть, но зима в скалах долгая. Не жалейте еды в закрома — и просите у соседей подмоги, пока тропы не замело.'),
    options: [{ label: _t('Запасёмся на зиму'), act: () => { g.notify(_t('Запасы еды — главное в этих землях: стройте склады и просите обозы у соседей'), 'info', true); g.emit(); } }],
  };
}
function cliffsSurvivedEvent(g: Game): GameEvent {
  return {
    id: 'cliffsSurvived', title: _t('Зима позади'), icon: '🌱', kind: 'good', who: 'peasant',
    text: _t('Пережили, староста! Метели стихли, а закрома не опустели — склады нас спасли. Видно, и в скалах жить можно, коли запас да взаимная выручка. Камень и железо у нас теперь свои — будет чем отплатить соседям добром.'),
    options: [{ label: _t('Слава запасливости!'), sub: _t('+20 серебра.'), act: () => { g.addRes('silver', 20, undefined, undefined, 'event'); g.emit(); } }],
  };
}
/** Каждые полсекунды: цели, разговор при входе, предупреждение осенью, итог зимы */
function updateCliffs(g: Game, dt: number) {
  const f = g.flags; f._cfT = (f._cfT ?? 0) - dt;
  if (f._cfT > 0) return;
  f._cfT = 0.5;
  g0 = g;
  if (g.sid && g.started && !g.over) { f._jt = (f._jt ?? 0) + 0.5; if (f._jt > 1.5) { f._jt = 0; syncJournalBuilds(g.sid, g.stats.built, g.year); syncGlobalUnlocks(g); } }
  checkFamine(g, 0.5); checkDepletion(g, 0.5);
  const talking = !!g.cut?.active || g.events.some(e => e.who);
  const free = !talking && g.events.length === 0 && g.started && !g.over;
  // 1. вход в скалы: крестьянин рассказывает про скудную землю
  if (!f.cfTalkAsked && free) { f.cfTalkAsked = true; pushEvent(g, cliffsTalkEvent(g)); }
  // еда собрана — запоминаем навсегда (зимой запас съедят, а цель уже выполнена)
  if (f.cfTalk && !f.cfFood && g.res.food >= CLIFFS_FOOD) f.cfFood = true;
  // 2. смена сезонов: осень — напоминание, весна после зимы — зима пережита
  const s = (g as any).story as StoryState;
  if (s.season !== g.season) {
    const prev = s.season; s.season = g.season;
    if (prev >= 0) {
      if (g.season === 2 && f.cfTalk && !f.cfAutumn) { f.cfAutumn = true; f.cfAutumnPending = true; }
      if (g.season === 3) f.cfWinter = true;
      if (g.season === 0 && f.cfWinter && f.cfTalk && !f.cfSurvived && g.pop > 0) { f.cfSurvived = true; f.cfSurvivedPending = true; }
    }
  }
  if (f.cfAutumnPending && free) { f.cfAutumnPending = false; pushEvent(g, cliffsAutumnEvent(g)); }
  else if (f.cfSurvivedPending && free) { f.cfSurvivedPending = false; pushEvent(g, cliffsSurvivedEvent(g)); }
  // 3. цели
  let cur = -1;
  g.objectives.forEach((st, i) => {
    let fresh = 0;
    st.items.forEach((it, k) => {
      const def = CLIFFS_STAGES[i]?.items[k]; if (!def) return;
      it.vis = !def.when || it.done || def.when(g);
      if (def.dyn) it.text = def.dyn(g);
      if (!it.done && it.vis && def.check(g)) { it.done = true; fresh++; }
    });
    if (fresh && g.started) { sfx.onQuest(); if (st.items.every(it => it.done)) sfx.onStage(); }
    if (cur < 0 && st.items.some(it => !it.done)) cur = i;
  });
  g.stageIdx = cur < 0 ? g.objectives.length : cur;
}
