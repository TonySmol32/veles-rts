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
import { GLOBAL_UNLOCKS, readMap, writeMap, yearOf, type Sid } from './mapState';
import { _t } from '../i18n';

export type JournalKind = 'build' | 'threat' | 'info' | 'quest';
export type JournalWho = 'peasant' | 'peasant2' | 'militia' | 'druzhinnik' | 'bandit' | 'leshy' | 'volkhv' | 'messenger' | 'chronicle';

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

export const WHO_LABEL: Record<JournalWho, string> = { peasant: _t('Крестьянин'), peasant2: _t('Крестьянин'), militia: _t('Ополченец'), druzhinnik: _t('Дружинник'), bandit: _t('Посланец разбойников'), leshy: _t('Хозяин Рощи'), volkhv: _t('Волхв'), messenger: _t('Гонец'), chronicle: _t('Летопись') };
export const KIND_LABEL: Record<JournalKind, string> = { build: _t('Постройка'), threat: _t('Угроза'), info: _t('Весть'), quest: _t('Задание') };

/** Таблица записей для диалогов сюжета (ключ — GameEvent.id) */
export interface JournalNote { kind: JournalKind; title: string; meaning: string; build?: string; closeOnPick?: boolean; doneNote?: string }
export const JOURNAL_NOTES: Record<string, JournalNote> = {
  marketIntro: {
    kind: 'build', title: _t('Можно построить Рынок'), build: 'market',
    meaning: _t('В первом граде «{city}» можно построить Рынок на берегу. Через него идёт торговля с большой землёй и проплывающими кораблями. Серебро нужно, чтобы откупиться от разбойников, содержать армию и снаряжать людей на захват новых земель.'),
  },
  shoreTalk: {
    kind: 'build', title: _t('Можно построить Рыбацкую пристань'), build: 'pier',
    meaning: _t('В граде «{city}» захвачено побережье: можно построить Рыбацкую пристань и нанять рыбака — это еда на столе и запас на зиму.'),
  },
  berryTalk: {
    kind: 'build', title: _t('Можно построить Пасеку'), build: 'apiary',
    meaning: _t('В граде «{city}» захвачена Ягодная поляна: можно построить Пасеку. Мёд — дорогой товар: его продают торговцам и им задабривают духов.'),
  },
  warehouseTalk: {
    kind: 'build', title: _t('Можно построить Склад'), build: 'warehouse',
    meaning: _t('В граде «{city}» открыт Склад: товаров становится много, а склады полны. Построив его, град сможет хранить больше припасов.'),
  },
  wolfpack: {
    kind: 'threat', title: _t('Волки у околицы'), closeOnPick: true, doneNote: _t('Решение принято'),
    meaning: _t('У града «{city}» замечена голодная стая. Можно дать отпор (нужны воины) или откупиться едой.'),
  },
  badharvest: {
    kind: 'threat', title: _t('Плохой урожай'), closeOnPick: true, doneNote: _t('Решение принято'),
    meaning: _t('В граде «{city}» побило посевы. Можно выделить семена и спасти урожай, а можно потерпеть — тогда фермы дадут меньше еды.'),
  },
  tribute: {
    kind: 'threat', title: _t('Разбойники требуют дань'), closeOnPick: true, doneNote: _t('Ответ дан'),
    meaning: _t('Шайка атамана Кудеяра требует дань с града «{city}». Откуп даёт покой на время; отказ — жди налёта.'),
  },
  smallraid: {
    kind: 'threat', title: _t('Дань за покой'), closeOnPick: true, doneNote: _t('Ответ дан'),
    meaning: _t('Разбойники снова пришли за данью к граду «{city}». Можно встретить шайку воинами или откупиться серебром.'),
  },
  raid: {
    kind: 'threat', title: _t('Набег разбойников'), closeOnPick: true, doneNote: _t('Ответ дан'),
    meaning: _t('Кудеяр собрал всю шайку и идёт на град «{city}». Нужна дружина — или откуп, тогда придёт меньше разбойников.'),
  },
  depletedWood: {
    kind: 'threat', title: _t('Не осталось дерева'), closeOnPick: true, doneNote: _t('Решение принято'),
    meaning: _t('На землях града «{city}» кончилось дерево. Есть рынок — можно купить; можно попросить у соседей обозом по карте мира или занять земли, где ещё есть лес.'),
  },
  depletedStone: {
    kind: 'threat', title: _t('Не осталось камня'), closeOnPick: true, doneNote: _t('Решение принято'),
    meaning: _t('На землях града «{city}» кончился камень. Есть рынок — можно купить; можно попросить у соседей обозом по карте мира или занять земли, где ещё есть камень.'),
  },
  depletedIron: {
    kind: 'threat', title: _t('Не осталось железа'), closeOnPick: true, doneNote: _t('Решение принято'),
    meaning: _t('На землях града «{city}» иссякла железная руда. Есть рынок — можно купить; можно попросить у соседей обозом по карте мира или занять земли, где ещё есть руда.'),
  },
  councilTalk: {
    kind: 'info', title: _t('Совет деревень'),
    meaning: _t('С разбойниками одному граду «{city}» не справиться. Нужно выйти на глобальную карту и собрать совет деревень.'),
  },
  council: {
    kind: 'info', title: _t('Совет градов'),
    meaning: _t('Граду «{city}» одному не потянуть. Нужно выйти на карту земель и созвать совет градов.'),
  },
  leshy: {
    kind: 'info', title: _t('Хозяин Рощи'), closeOnPick: true, doneNote: _t('Судьба решена'),
    meaning: _t('Хозяин Рощи встретил нас у града «{city}». Он предлагает договор: роща остаётся нетронутой — лес будет добр к лесорубам.'),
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
  const hit = j.filter(x => !x.done && x.build && (x.sid === sid || (GLOBAL_UNLOCKS as readonly string[]).includes(x.build)) && (built[x.build] ?? 0) >= 1); // пристань и склад общие: построили в любом граде — запись закрыта
  if (!hit.length) return;
  const m = readMap();
  save(j.map(x => (hit.includes(x) ? { ...x, done: true, doneYear: year ?? yearOf(m.clock), doneNote: _t('Построено') } : x)));
}
