/* Прогресс на карте мира (localStorage, без сервера): какие места открыты, как названы города и какой град был открыт последним.
   Само состояние поселений (постройки, жители, ресурсы) лежит в сохранениях `s1` и `s2` — см. saveStore.ts / save.ts.
   Модуль лёгкий (без three.js): им пользуются и карта, и игра. */

import { YEAR_LEN } from './defs';
import { _t } from '../i18n';
import type { Arrival, Convoy, Sid, WorldReport } from './worldTypes';
import type { JournalEntry } from './journal';
export type { Sid };

export const MAP_KEY = 'veles-map';
/** запрос «показать карту при старте страницы» (после возврата из игры страница перезагружается) */
export const VIEW_KEY = 'veles-view';
/** какое поселение запустить в только что созданной партии без сохранения */
export const SID_KEY = 'veles-sid';

/** Этапы, которые открываются на карте по очереди, каждый раз с анимацией (проигранные запоминаются в shown) */
/** p1/p2 — города, p3 (скалы) и p4 (поля) — заглушки-продолжения, r12/r23/r24 — тропы, mt (Белый Хребет) и wf (Гремучий Порог) — достопримечательности, которые открываются по ходу истории */
export type Reveal = 'p1' | 'r12' | 'p2' | 'mt' | 'r23' | 'p3' | 'r24' | 'p4' | 'wf';

export interface MapState {
  v: 1;
  /** обучение пройдено (или пропущено) — карта открыта */
  tutorialDone: boolean;
  s1Name: string | null;
  s2Name: string | null;
  /** уровень с Хозяином Рощи пройден: разбойники разбиты, капище исследовано */
  s2Won: boolean;
  /** совет градов созван (игрок вышел на карту из Града у рощи): имя второму граду даётся сразу, новые земли — только после победы над разбойниками */
  councilDone?: boolean;
  /** Сосновый бор в Граде у рощи занят: в Первом Граде открывается захват окрестных земель (game/s1lands.ts) */
  s2Forest?: boolean;
  /** в соседний град дошло достаточно серебра (SILVER_AID): задача первого города «Помогите соседям справиться с разбойниками» */
  helped?: boolean;
  /** сколько серебра дошло обозами до соседнего града (задача первого града: 100 серебра на выкуп и снаряжение дружины) */
  silverSent?: number;
  /** серебро дошло — на карте крестьянин соседнего града ещё не поблагодарил (показывается один раз) */
  helpTalk?: boolean;
  /** на карте уже прошёл разговор на совете деревень (в нём же рассказали про рынок на берегу первого града) */
  marketTip?: boolean;
  /** в Граде у рощи уже что-то достроено: с этого момента ему можно дать имя и сделать градом (передача припасов между градами) — победа над разбойниками для этого не нужна */
  s2Built?: boolean;
  /** игрок уже побывал на участке с рощей (вошёл в него с карты). До этого карта молчит про рынок, а после выхода из рощи просит дать граду имя */
  s2Visited?: boolean;
  /** игрок уже входил в Тёмные Скалы (третий град) */
  s3Visited?: boolean;
  /** постройки, открытые сюжетом в одном граде, но доступные во ВСЕХ градах (пристань рыбака, склад) — см. story.syncGlobalUnlocks */
  unlocked?: Record<string, boolean>;
  /** разговоры, которые уже прозвучали в каком-то граде и не должны повторяться в других (shoreTalk, warehouseTalk) */
  told?: Record<string, boolean>;
  shown: Reveal[];
  /** где игрок был в последний раз */
  current: Sid | null;

  /* ---------- глобальная стратегия (годы, обозы, дружины) — см. worldSim.ts ---------- */
  /** календарь мира в секундах от прибытия: год 1 — обучение (YEAR_LEN на год) */
  clock: number;
  /** до какого момента календаря рассчитана каждая деревня (все равны clock, кроме мгновения выхода из поселения) */
  asOf: Partial<Record<Sid, number>>;
  /** сколько раз подряд нажали «Конец года», не заходя ни в одну деревню (предел — IDLE_LIMIT) */
  idle: number;
  /** деревня, которой «требуется помощь» — игрока просят зайти в игру */
  help: Sid | null;
  /** запланированные и идущие обозы / дружины */
  convoys: Convoy[];
  /** что доехало до деревни, а игрок ещё не заходил: при входе об этом скажут (и запись сотрётся) */
  arrivals?: Partial<Record<Sid, Arrival[]>>;
  nextId: number;
  /** обоз деревни, в которой играет игрок (окно «Дипломатия»): до какого момента календаря он занят. За год — один груз: отправленный или полученный */
  wagon?: Partial<Record<Sid, number>>;
  /** вкладка «Дипломатия» открыта сюжетом (после вести о камне) */
  dipOpen?: boolean;
  /** игрок уже открывал вкладку «Дипломатия» (подсветка гаснет) */
  dipSeen?: boolean;
  /** сколько камня доехало в Первый Град обозами (любыми: нашими и запрошенными) */
  stoneSent?: number;
  /** 200 камня доехали в Первый Град: задание «Раздобудьте камень» выполнено, в Первом Граде открывается «Торговый Град» */
  stoneDone?: boolean;
  /** запасы камня Первого Града утонули, россыпи иссякли: в нём больше нет камня */
  stoneGone?: boolean;
  /** сколько природного ресурса деревня взяла со своих земель, пока игрока там не было: применяется при входе (деревья срубаются, жилы истощаются) */
  deplete: Partial<Record<Sid, { wood?: number; stone?: number; iron?: number }>>;
  /** отчёт «пока вас не было» — показывается один раз, когда игрок вышел на карту */
  report: WorldReport | null;
  /** дневник: что нам говорили в градах и что это значит (game/journal.ts) */
  journal?: JournalEntry[];
}

/** сколько серебра нужно отправить соседнему граду, чтобы он откупился от разбойников и снарядил дружину */
export const SILVER_AID = 100;
/** сколько камня должно доехать в Первый Град (любым обозом) */
export const STONE_GOAL = 200;

/** Больше стольких лет подряд проматывать на карте нельзя: нужно вернуться в игру («Вашей деревне требуется помощь») */
export const IDLE_LIMIT = 5;

/** МНОГО-ДЕРЕВЕНЬ: список деревень, которые участвуют в подсчёте лет. Добавили деревню — допишите сюда. */
export const SETTLEMENTS: Sid[] = ['s1', 's2', 's3'];
/** МНОГО-ДЕРЕВЕНЬ: тропы между деревнями (пунктирные линии на карте). Обоз идёт только по ним, по одному отрезку за год.
 *  Совпадает с ROADS в ui/worldmap/data.ts (r12 = s1–s2). Новую тропу — сюда и в ROADS. */
export const LINKS: [Sid, Sid][] = [['s1', 's2'], ['s2', 's3']];

/* Календарь после обучения идёт со второго года: первый год — обучение (годы одинаковы на всех картах) */
export const FIRST_CLOCK = YEAR_LEN;
const blank = (): MapState => ({
  v: 1, tutorialDone: false, s1Name: null, s2Name: null, s2Won: false, shown: [], current: null,
  clock: FIRST_CLOCK, asOf: {}, idle: 0, help: null, convoys: [], nextId: 1, deplete: {}, report: null, journal: [],
});
/** календарь мира: номер года (1 — обучение) и сезон 0–3 */
export const yearOf = (clock: number) => Math.floor(clock / YEAR_LEN) + 1;
export const seasonOf = (clock: number) => Math.floor((clock % YEAR_LEN) / (YEAR_LEN / 4)) as 0 | 1 | 2 | 3;

export function readMap(): MapState {
  try {
    const r = localStorage.getItem(MAP_KEY);
    if (!r) return blank();
    const d = JSON.parse(r) as MapState;
    return d && d.v === 1 ? { ...blank(), ...d, shown: Array.isArray(d.shown) ? d.shown : [], convoys: Array.isArray(d.convoys) ? d.convoys : [], arrivals: d.arrivals ?? {}, asOf: d.asOf ?? {}, deplete: d.deplete ?? {}, journal: Array.isArray(d.journal) ? d.journal : [], unlocked: d.unlocked ?? {}, told: d.told ?? {} } : blank();
  } catch { return blank(); }
}
export function writeMap(patch: Partial<MapState>): MapState {
  const s = { ...readMap(), ...patch };
  try { localStorage.setItem(MAP_KEY, JSON.stringify(s)); } catch { /* ignore */ }
  return s;
}
export function clearMap(): void { try { localStorage.removeItem(MAP_KEY); } catch { /* ignore */ } }
export const hasMapProgress = () => readMap().tutorialDone;

/** Постройки, которые, однажды открывшись в любом граде, открыты сразу везде */
/** Любая постройка, которую открыл сюжет (кроме рынка — он строится только в Первом Граде), становится доступна во всех градах. Список полный: см. story.unlockBuilding. */
export const GLOBAL_UNLOCKS = ['pier', 'apiary', 'lodge', 'warehouse', 'manor', 'craft', 'mine', 'barracks', 'armory', 'tower', 'volkhvhut'] as const;
/** Разговоры, которые звучат один раз на весь мир (в каком граде случится первым — там и скажут) */
export const GLOBAL_TALKS = ['shoreTalk', 'warehouseTalk'] as const;

/** Игрок уже бывал на участке с рощей? (старые сохранения: достаточно любого следа — постройки, победы, совета или сохранения самого града) */
export function groveVisitedIn(m: MapState, hasSave: boolean): boolean {
  return !!m.s2Visited || !!m.s2Built || m.s2Won || !!m.councilDone || hasSave;
}

/** Победа в Граде с Рощей: на карте можно дать имя городу и открывается третья точка */
export function markS2Won(): void { writeMap({ s2Won: true }); }

/** третий град (Тёмные Скалы) имени от игрока не просит: у него есть собственное */
export const CLIFFS_NAME = () => _t('Скальный Град');
export const settlementName = (sid: Sid | null | undefined): string | null => {
  if (!sid) return null;
  const m = readMap();
  return sid === 's1' ? m.s1Name : sid === 's3' ? CLIFFS_NAME() : m.s2Name;
};

/** Какие этапы раскрытия уже доступны по прогрессу (в порядке появления) */
export function availableReveals(m: MapState): Reveal[] {
  const out: Reveal[] = [];
  if (m.tutorialDone) out.push('p1');
  if (m.s1Name) out.push('r12', 'p2');
  // Белый Хребет: о нём поведали боги на древнем капище — пункт появляется сразу, как только пройдена миссия с Рощей
  // (ещё до того, как дадим имя новому граду), поэтому он стоит в очереди раньше троп.
  if (m.s2Won) out.push('mt');
  // Роща пройдена и град назван — открываются сразу два пути: к скалам (p3) и к полям (p4). Пока это заглушки.
  // (имя града не требуется: пути открывает сам рассказ волхва на капище)
  if (m.s2Won) out.push('r23', 'p3', 'r24', 'p4', 'wf');
  return out;
}
