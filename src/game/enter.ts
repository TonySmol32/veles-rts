/* Вход в поселение с карты мира и сброс прогресса. Лёгкий модуль (без three.js) — им пользуется карта, пока игра ещё не загружена. */
import { hasSave, LOAD_KEY, deleteSave } from './saveStore';
import { SID_KEY, VIEW_KEY, clearMap, groveVisitedIn, readMap, writeMap, type Sid } from './mapState';
import { enterSettlement } from './worldSim';
import { SB_KEY } from './sandboxInfo';

/* МНОГО-ДЕРЕВЕНЬ: поселения сейчас жёстко 's1' | 's2' (см. worldTypes.Sid, GameApp.tsx: boot.sid, App.tsx: enter) */
export const NEW_KEY = 'veles-new-game';
export const SKIP_TUT = 'veles-skip-tutorial'; // то же значение, что SKIP_TUT_KEY в tutorial.ts (тот модуль тяжёлый — сюда его не тянем)

export const hasSettlementSave = (sid: Sid) => hasSave(sid);
/** Побывал ли игрок на участке с рощей: до этого карта не заговаривает о рынке, а после выхода из рощи просит назвать град */
export const groveVisited = (): boolean => groveVisitedIn(readMap(), hasSettlementSave('s2'));

/** Готовит запуск поселения: есть сохранение — загружаем его, иначе начинаем партию с нуля (для Града с Рощей — с брифинга) */
export function prepareEnter(sid: Sid): void {
  writeMap(sid === 's2' ? { current: sid, s2Visited: true } : sid === 's3' ? { current: sid, s3Visited: true } : { current: sid });
  enterSettlement(); // вошли в игру: счётчик «лет без игры» обнуляется, просьба о помощи снимается
  try {
    sessionStorage.removeItem(VIEW_KEY); sessionStorage.removeItem(SB_KEY); // песочница не должна «перехватить» вход в град
    if (hasSettlementSave(sid)) { sessionStorage.setItem(LOAD_KEY, sid); sessionStorage.removeItem(NEW_KEY); sessionStorage.removeItem(SID_KEY); }
    else { sessionStorage.removeItem(LOAD_KEY); sessionStorage.setItem(NEW_KEY, '1'); sessionStorage.setItem(SKIP_TUT, '1'); sessionStorage.setItem(SID_KEY, sid); }
  } catch { /* ignore */ }
}

/** Новая игра: карта мира и оба поселения стираются (ручные сохранения остаются) */
export function resetWorldProgress(): void {
  clearMap(); deleteSave('s1'); deleteSave('s2'); deleteSave('s3');
}
