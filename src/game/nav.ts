/* Переходы между поселением и картой мира (всё локально, в браузере).

   Раньше здесь стояла перезагрузка страницы (location.reload()): игрок нажимал
   «Вернуться на карту» — документ перезагружался целиком, и браузер несколько секунд
   показывал пустой экран со своим колесиком загрузки. На GitHub Pages, где бандл
   отдаётся заново, это особенно заметно.

   Теперь карта открывается в этой же странице: её код и картинки уже загружены (игрок
   шёл меню → карта → поселение), а поселение при размонтировании полностью освобождает
   память — Game.dispose() гасит кадры, слушатели и GPU-ресурсы, так что «хвостов» от
   прежней партии не остаётся. Настройки мира (defs.resetMapConfig) сбрасываются при
   входе в следующее поселение, а не перезагрузкой.

   Пока экран переключается, видна заставка загрузки (index.html + src/boot.ts): она
   рисуется ДО того, как мы начнём разбирать поселение, поэтому ожидание видно и понятно.
   Перезагрузка осталась аварийным путём — если приёмника перехода в App нет. */

import type { Game } from './game';
import { autosave, autosaveGuard, writeSave } from './save';
import { FIRST_CLOCK, VIEW_KEY, readMap, writeMap } from './mapState';
import { MAPCFG } from './defs';
import { leaveSettlement } from './worldSim';
import { settleBeforeLeave } from './trade';
import { closeJournal, syncJournalBuilds } from './journal';
import { syncGlobalUnlocks } from './story';
import { deleteSave } from './saveStore';
import { bootHold } from '../boot';
import { _t } from '../i18n';

/** защита от двойного клика: переход уже начался */
let leavingAt = 0;

/** Открыть карту земель. Без перезагрузки; перезагрузка — только если приёмника нет. */
function goMap(): void {
  const now = performance.now();
  if (now - leavingAt < 800) return; // второй клик по кнопке, пока идёт переход
  leavingAt = now;

  bootHold(_t('Открываем карту земель…'));
  // два кадра: сначала браузер успевает нарисовать заставку, потом уже разбираем поселение
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (window.__velesGo?.('map')) return;
    try { sessionStorage.setItem(VIEW_KEY, 'map'); } catch { /* ignore */ }
    location.reload();
  }));
}

/** «Вернуться на карту»: поселение сохраняется в своём слоте (постройки, жители, ресурсы — всё как есть) */
export function returnToMap(g: Game): void {
  if (g.over === 'win') g.over = null; // победа уже записана на карте; иначе автосохранение пропустило бы партию
  // «совет градов» (задание в Граде у рощи): игрок вышел на карту земель
  if (g.sid === 's2' && g.flags.councilCalled && !g.flags.councilDone) { g.flags.councilDone = true; writeMap({ councilDone: true }); }
  // побывали у рощи и что-то построили — на карте можно назвать град (страховка: обычно флаг уже выставил story.updateStory)
  if (g.sid === 's2' && g.started && g.buildings.some(b => b.done && !b.dead && b.type !== 'townhall')) { g.flags.s2Built = true; writeMap({ s2Built: true }); }
  if (g.sid && g.started) {
    settleBeforeLeave(g); // груз, успевший доехать до нас, принимаем здесь
    syncGlobalUnlocks(g); // пристань и склад, открытые здесь, станут доступны и в других градах
    syncJournalBuilds(g.sid, g.stats.built, g.year); // что построили — уходит из «Актуального» дневника в архив
    if (g.sid === 's2' && g.flags.councilDone) { closeJournal('council:s2', _t('Совет созван'), g.year); closeJournal('councilTalk:s2', _t('Совет созван'), g.year); }
    const saved = autosave(g); writeMap({ current: g.sid }); // запись асинхронна; чтение сразу видит новое состояние
    // календарь мира догоняет время, проведённое в поселении; остальные деревни проживают эти годы без игрока (worldSim.ts)
    leaveSettlement(g.sid, g.time + g.calOff);
    // карту открываем, когда запись завершена: если придётся перезагружать страницу, сохранение не потеряется
    void saved.catch(() => undefined).finally(goMap);
    return;
  }
  goMap();
}
/** Кнопки «На карту» / «Вернуться на карту» сначала спрашивают игрока и показывают прогноз деревни на год (ui/ReturnToMap.tsx) */
/** Выход на карту мира закрыт сюжетом: в Граде у рощи кнопка «На карту мира» (окно «Земли», под миникартой, меню) оживает после сообщения «Глобальная карта» (story.showMapNotice) */
export function mapExitLocked(g: Game): boolean {
  return g.sid === 's2' && !g.tut && !MAPCFG.sandbox && !g.flags.councilDone && !readMap().councilDone && (!g.flags.councilCalled || !!g.flags.mapNoticeOpen);
}
export function requestReturnToMap(g: Game): void {
  if (!g.sid || !g.started) return;
  if (mapExitLocked(g)) { g.notify(_t('Выход на карту мира пока закрыт: он откроется по ходу истории'), 'warn'); return; }
  g.mapPrompt = true; g.emit();
}

/** Конец обучения («Начать приключение» или «Пропустить»): обучающий лагерь становится Первым Градом — его состояние сохраняется, открывается карта.
 *  Если обучение пропущено (g = null), Первый Град будет основан с нуля при первом входе. */
export function finishTutorial(g: Game | null): void {
  deleteSave('s1'); deleteSave('s2'); deleteSave('s3');
  // календарь: год 1 — обучение, дальше мир живёт со 2-го года; обозы, счётчики и отчёты начинаются заново
  writeMap({ tutorialDone: true, s1Name: null, s2Name: null, s2Won: false, councilDone: false, s2Forest: false, marketTip: false, helped: false, silverSent: 0, helpTalk: false, s2Built: false, s2Visited: false, s3Visited: false, unlocked: {}, told: {}, shown: [], current: 's1', clock: FIRST_CLOCK, asOf: {}, idle: 0, help: null, convoys: [], arrivals: {}, nextId: 1, wagon: {}, dipOpen: false, dipSeen: false, stoneGone: false, stoneSent: 0, stoneDone: false, deplete: {}, report: null, journal: [] });
  const saved = g ? (g.sid = 's1', writeSave(g, 's1', true)) : Promise.resolve(null);
  autosaveGuard.off = true; // дальше с поселения не пишем: сохранили сами строчкой выше
  void saved.catch(() => undefined).finally(goMap);
}
