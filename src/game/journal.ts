/* =====================================================================
   ДНЕВНИК на карте земель.
   Сюда попадает всё, что нам рассказали люди в градах: сам разговор («что нам здесь говорили») и пояснение, что это значит
   («в таком-то граде можно построить Рынок»). Пока дело не сделано, запись лежит в «Актуальном»; как только построили то, что требовалось
   (или игрок принял решение) — запись переходит в «Архив».

   Лёгкий модуль (без three.js): им пользуются и игра (story.ts, nav.ts), и карта (ui/worldmap/Journal.tsx).
   Хранится в карте мира (MapState.journal, localStorage), поэтому живёт между входами в города.

   ───────────── КАК ДОБАВИТЬ СВОЮ ЗАПИСЬ ─────────────
   1. Запись к диалогу сюжета — одной строкой в таблицу JOURNAL_NOTES: ключ — id события (game/story.ts), дальше заголовок, пояснение
      (`{city}` подставится названием града) и — если запись закрывается постройкой — id здания в `build`.
      Если запись закрывает не постройка, а ответ игрока, поставьте `closeOnPick: true`.
   2. Запись «из кода» (не диалог) — addJournal({...}) из любого места; закрыть — closeJournal(id).
   ===================================================================== */
import { readMap, writeMap, yearOf, type Sid } from './mapState';

export type JournalKind = 'build' | 'threat' | 'info';
export type JournalWho = 'peasant' | 'bandit' | 'leshy' | 'volkhv' | 'chronicle';

export interface JournalEntry {
  /** уникальный ключ: «событие:град» — одна и та же запись не добавляется дважды */
  id: string;
  sid: Sid | null;
  kind: JournalKind;
  title: string;
  who: JournalWho;
  /** что нам сказали (дословно) */
  said: string;
  /** что это значит; `{city}` — название града */
  meaning: string;
  /** id здания: запись закрывается, когда оно построено в этом граде */
  build?: string;
  /** год записи / год закрытия */
  year: number;
  done: boolean;
  doneYear?: number;
  /** как закрылась запись (для архива) */
  doneNote?: string;
}

export const WHO_LABEL: Record<JournalWho, string> = { peasant: 'Крестьянин', bandit: 'Посланец разбойников', leshy: 'Хозяин Рощи', volkhv: 'Волхв', chronicle: 'Летопись' };
export const KIND_LABEL: Record<JournalKind, string> = { build: 'Постройка', threat: 'Угроза', info: 'Весть' };

/** Таблица записей для диалогов сюжета (ключ — GameEvent.id) */
export interface JournalNote { kind: JournalKind; title: string; meaning: string; build?: string; closeOnPick?: boolean; doneNote?: string }
export const JOURNAL_NOTES: Record<string, JournalNote> = {
  marketIntro: {
    kind: 'build', title: 'Можно построить Рынок', build: 'market',
    meaning: 'В граде «{city}» можно построить Рынок на берегу. Через него идёт торговля с большой землёй и проплывающими кораблями; серебро нужно, чтобы снаряжать людей на захват новых земель.',
  },
  shoreTalk: {
    kind: 'build', title: 'Можно построить Рыбацкую пристань', build: 'pier',
    meaning: 'В граде «{city}» захвачено побережье: можно построить Рыбацкую пристань и нанять рыбака — это еда на столе и запас на зиму.',
  },
  berryTalk: {
    kind: 'build', title: 'Можно построить Пасеку', build: 'apiary',
    meaning: 'В граде «{city}» захвачена Ягодная поляна: можно построить Пасеку. Мёд — дорогой товар: его продают торговцам и им задабривают духов.',
  },
  warehouseTalk: {
    kind: 'build', title: 'Можно построить Склад', build: 'warehouse',
    meaning: 'В граде «{city}» открыт Склад: товаров становится много, а склады полны. Построив его, град сможет хранить больше припасов.',
  },
  nameTalk: {
    kind: 'info', title: 'Можно назвать град',
    meaning: 'Земли у рощи обжиты — первая постройка стоит. Выйдите на карту земель и дайте этому месту имя: оно станет настоящим градом, и между градами пойдут припасы и люди.',
  },
  wolfpack: {
    kind: 'threat', title: 'Волки у околицы', closeOnPick: true, doneNote: 'Решение принято',
    meaning: 'У града «{city}» замечена голодная стая. Можно дать отпор (нужны воины) или откупиться едой.',
  },
  badharvest: {
    kind: 'threat', title: 'Плохой урожай', closeOnPick: true, doneNote: 'Решение принято',
    meaning: 'В граде «{city}» побило посевы. Можно выделить семена и спасти урожай, а можно потерпеть — тогда фермы дадут меньше еды.',
  },
  tribute: {
    kind: 'threat', title: 'Разбойники требуют дань', closeOnPick: true, doneNote: 'Ответ дан',
    meaning: 'Шайка атамана Кудеяра требует дань с града «{city}». Откуп даёт покой на время; отказ — жди налёта.',
  },
  smallraid: {
    kind: 'threat', title: 'Дань за покой', closeOnPick: true, doneNote: 'Ответ дан',
    meaning: 'Разбойники снова пришли за данью к граду «{city}». Можно встретить шайку воинами или откупиться серебром.',
  },
  raid: {
    kind: 'threat', title: 'Набег разбойников', closeOnPick: true, doneNote: 'Ответ дан',
    meaning: 'Кудеяр собрал всю шайку и идёт на град «{city}». Нужна дружина — или откуп, тогда придёт меньше разбойников.',
  },
  council: {
    kind: 'info', title: 'Совет градов',
    meaning: 'Граду «{city}» одному не потянуть. Нужно выйти на карту земель и созвать совет градов.',
  },
  leshy: {
    kind: 'info', title: 'Хозяин Рощи', closeOnPick: true, doneNote: 'Судьба решена',
    meaning: 'Хозяин Рощи встретил нас у града «{city}». Он предлагает договор: роща остаётся нетронутой — лес будет добр к лесорубам.',
  },
};

export const readJournal = (): JournalEntry[] => readMap().journal ?? [];
const save = (j: JournalEntry[]) => writeMap({ journal: j });

/** Добавить запись (если такой id уже есть — ничего не делаем) */
export function addJournal(e: Omit<JournalEntry, 'done' | 'year'> & { year?: number }): void {
  const m = readMap(), j = m.journal ?? [];
  if (j.some(x => x.id === e.id)) return;
  save([...j, { ...e, year: e.year ?? yearOf(m.clock), done: false }]);
}
/** Перенести запись в архив */
export function closeJournal(id: string, note?: string, year?: number): void {
  const m = readMap(), j = m.journal ?? [];
  if (!j.some(x => x.id === id && !x.done)) return;
  save(j.map(x => (x.id === id && !x.done ? { ...x, done: true, doneYear: year ?? yearOf(m.clock), doneNote: note } : x)));
}
/** Закрыть записи града, которые требовали постройки: вызывается, пока игрок в поселении (story.ts) и при выходе на карту */
export function syncJournalBuilds(sid: Sid, built: Record<string, number>, year?: number): void {
  const j = readJournal();
  const hit = j.filter(x => !x.done && x.sid === sid && x.build && (built[x.build] ?? 0) >= 1);
  if (!hit.length) return;
  const m = readMap();
  save(j.map(x => (hit.includes(x) ? { ...x, done: true, doneYear: year ?? yearOf(m.clock), doneNote: 'Построено' } : x)));
}
