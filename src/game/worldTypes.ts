/* Типы глобальной стратегии на карте земель (подсчёт лет, обозы, дружины).
   Лёгкий модуль без three.js и без чтения localStorage: его импортируют и игра (снимок экономики), и карта земель.

   ───────────── КАК ЭТО УСТРОЕНО ─────────────
   • Календарь мира — секунды от прибытия (MapState.clock). Год 1 — обучение, после обучения начинается год 2 (defs.YEAR_LEN).
   • При выходе из поселения оно кладёт в свою сводку (SaveMeta.eco) «снимок экономики» — Eco: сколько ресурсов даёт и тратит
     в секунду при множителе сезона 1. По нему worldSim.ts считает любые годы вперёд, пока игрок в других местах.
   • Конец года на карте → worldSim.endYear(): отправка и доставка обозов/дружин → расчёт года для каждой деревни → отчёт для анимации.

   Ищите в коде пометки «МНОГО-ДЕРЕВЕНЬ» — там то, что нужно обобщить, когда на карте станет больше двух деревень. */
import type { Res } from './defs';

export type ResBag = Record<Res, number>;
export type Sid = 's1' | 's2' | 's3'; // МНОГО-ДЕРЕВЕНЬ: сейчас две деревни; для новых — расширить тип и SETTLEMENTS/LINKS в mapState.ts

/** вид добычи по сезонному множителю (defs.seasonMulOf); 'flat' — без сезона (камень, руда, рынок, духи, орудия…) */
export type Kind = 'farm' | 'wood' | 'hunt' | 'fish' | 'flat';
export const KINDS: Kind[] = ['farm', 'wood', 'hunt', 'fish', 'flat'];
export type NatRes = 'wood' | 'stone' | 'iron';
export const NAT_RES: NatRes[] = ['wood', 'stone', 'iron'];

/** Снимок экономики поселения на момент выхода на карту (см. ecoSnapshot.ts) */
export interface Eco {
  v: 1;
  /** приход (+) и «производственный» расход (−, например орудия) в секунду при множителе сезона 1, по видам добычи */
  inc: Record<Res, Record<Kind, number>>;
  /** еда на одного жителя в секунду при сезонном множителе еды 1 (с учётом технологий) */
  eatHead: number;
  /** серебро на содержание одного воина в секунду */
  silverSoldier: number;
  /** дрова на одного жителя в секунду зимой */
  fireHead: number;
  /** население растёт (в обучении — нет) */
  growth: boolean;
  /** сколько природного ресурса осталось на землях поселения: деревья, каменные и рудные жилы (в единицах ресурса) */
  reserve: Record<NatRes, number>;
  /** сколько секунд игры наблюдали, чтобы получить эти числа (мало — оценка грубая) */
  win: number;
}

/** Состояние деревни для подсчёта (собирается из сводки сохранения) */
export interface VState {
  sid: Sid;
  res: ResBag; cap: ResBag;
  pop: number; army: Record<string, number>; housing: number;
  eco: Eco | null;
  /** дробные доли между шагами расчёта (голод, рождаемость) — не сохраняются; нужны, чтобы небольшой недобор не округлялся в ноль на каждом шаге */
  carry?: { starve: number; grow: number; /** доля воинов среди умерших (чтобы воины умирали поровну с крестьянами) */ sk?: number };
}

/** Обоз (ресурсы) и/или дружина (воины), идущие из деревни в деревню */
export interface Convoy {
  id: number;
  from: Sid; to: Sid;
  /** маршрут по тропам, включая начало и конец. МНОГО-ДЕРЕВЕНЬ: длина пути − 1 = число лет в дороге */
  path: Sid[];
  /** на каком отрезке пути сейчас обоз: path[leg] — деревня, откуда он идёт дальше */
  leg: number;
  /** false — ещё только запланирован (товар лежит на складе), true — товар уже погружен и едет */
  loaded: boolean;
  res: Partial<Record<Res, number>>;
  /** воины по видам (счёт) */
  troops: Record<string, number>;
  /** сохранения самих воинов (имя, здоровье…) — чтобы они прибыли теми же людьми */
  units: Record<string, unknown[]>;
  /** год, в который отдан приказ */
  year: number;
  /** «Конец года» назначил выезд: груз ещё лежит в отправляющем граде и будет погружен ровно в момент departAt */
  pickup?: boolean;
  /** когда обоз выехал (календарь мира, с) */
  departAt?: number;
  /** когда обоз доедет до конечного града (календарь мира, с): выезд + год на каждый отрезок пути. Доставка происходит ровно в этот момент, а не «в конце года» */
  eta?: number;
  /** обоз отправлен из окна «Дипломатия» прямо в игре (груз уже списан со склада) */
  inGame?: boolean;
  /** игрок в игре уже видел сообщение «обоз доехал» */
  told?: boolean;
}

/** Что приехало в деревню обозом: показывается при входе в неё («Прибыл обоз…»), чтобы было видно, откуда взялись припасы и люди */
export interface Arrival { from: Sid; res: Partial<Record<Res, number>>; troops: Record<string, number> }

export interface VillageSnap { res: ResBag; cap: ResBag; pop: number; army: number; housing: number }
/** Отрезок жизни деревни в отчёте: «жизнь» (приход/расход за время между событиями) или событие обоза (приехал / уехал) в точный момент календаря.
 *  Так видно, что ушло на траты ДО поставки, а что — уже после неё. */
export interface VillageSeg {
  kind: 'life' | 'arrive' | 'depart';
  from: number; to: number;
  before: VillageSnap; after: VillageSnap;
  gain: ResBag; spend: ResBag; wasted: ResBag;
  births: number; deaths: number;
  /** для arrive/depart: с кем и что */
  other?: Sid; res?: Partial<Record<Res, number>>; troops?: Record<string, number>; note?: string;
}
export interface VillageDelta {
  sid: Sid;
  before: VillageSnap; mid: VillageSnap; after: VillageSnap;
  /** за период: приход, расход, пропало из-за переполненных складов */
  gain: ResBag; spend: ResBag; wasted: ResBag;
  births: number; deaths: number;
  notes: string[];
  /** хронология отчёта (только если в этот период был обоз): жизнь → приезд/отъезд обоза → жизнь … */
  segs?: VillageSeg[];
}
export interface MoveRep {
  id: number; from: Sid; to: Sid; path: Sid[];
  /** отрезок пути, который прошёл обоз в этом году */
  hopFrom: Sid; hopTo: Sid;
  res: Partial<Record<Res, number>>; troops: Record<string, number>;
  /** обоз дошёл до конечной деревни */
  arrived: boolean;
  /** когда именно обоз доехал (календарь мира, с) */
  at?: number;
  note?: string;
}
export interface WorldReport {
  /** year — конец года по кнопке; away — «пока вас не было» (после выхода из поселения) */
  kind: 'year' | 'away';
  fromClock: number; toClock: number;
  /** сколько лет (дробное) прошло */
  years: number;
  villages: VillageDelta[];
  moves: MoveRep[];
  notes: string[];
}

export interface Forecast {
  /** за ближайший год: приход, расход, итог и сколько пропало из-за заполненного склада */
  gain: ResBag; spend: ResBag; delta: ResBag; wasted: ResBag;
  dpop: number;
  /** через сколько лет запас кончится при текущем ходе дел (только для убывающих ресурсов, не более 40) */
  lasts: Partial<Record<Res, number>>;
  /** на сколько лет хватит природного запаса на землях деревни при текущей добыче (лес, камень, руда) */
  reserveYears: Partial<Record<NatRes, number>>;
  reserve: Record<NatRes, number>;
  /** по какому времени наблюдений посчитано, с */
  win: number;
  known: boolean;
  /** беды, которые случатся в ближайший год, даже если итог за год в плюсе (зимой кончилась еда, нет дров): сезон 0–3, сколько жителей умрёт */
  risks: { kind: 'food' | 'cold'; season: number; deaths: number }[];
}
