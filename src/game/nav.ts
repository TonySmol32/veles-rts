/* Переходы между игрой и картой мира (всё локально, в браузере). Страница перезагружается, чтобы не оставалось «хвостов» прежней партии. */
import type { Game } from './game';
import { autosave, autosaveGuard, writeSave } from './save';
import { VIEW_KEY, writeMap } from './mapState';
import { deleteSave } from './saveStore';

function reloadToMap() {
  autosaveGuard.off = true; // дальше страница закрывается — повторно ничего не пишем
  try { sessionStorage.setItem(VIEW_KEY, 'map'); } catch { /* ignore */ }
  location.reload();
}

/** «Вернуться на карту»: поселение сохраняется в своём слоте (постройки, жители, ресурсы — всё как есть) */
export function returnToMap(g: Game): void {
  if (g.over === 'win') g.over = null; // победа уже записана на карте; иначе автосохранение пропустило бы партию
  if (g.sid && g.started) { autosave(g); writeMap({ current: g.sid }); }
  reloadToMap();
}

/** Конец обучения («Начать приключение» или «Пропустить»): обучающий лагерь становится Первым Градом — его состояние сохраняется, открывается карта.
 *  Если обучение пропущено (g = null), Первый Град будет основан с нуля при первом входе. */
export function finishTutorial(g: Game | null): void {
  deleteSave('s1'); deleteSave('s2');
  writeMap({ tutorialDone: true, s1Name: null, s2Name: null, s2Won: false, shown: [], current: 's1' });
  if (g) { g.sid = 's1'; writeSave(g, 's1', true); }
  reloadToMap();
}
