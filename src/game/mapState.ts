/* Прогресс на карте мира (localStorage, без сервера): какие места открыты, как названы города и какой град был открыт последним.
   Само состояние поселений (постройки, жители, ресурсы) лежит в сохранениях `s1` и `s2` — см. saveStore.ts / save.ts.
   Модуль лёгкий (без three.js): им пользуются и карта, и игра. */

export type Sid = 's1' | 's2';
export const MAP_KEY = 'veles-map';
/** запрос «показать карту при старте страницы» (после возврата из игры страница перезагружается) */
export const VIEW_KEY = 'veles-view';
/** какое поселение запустить в только что созданной партии без сохранения */
export const SID_KEY = 'veles-sid';

/** Этапы, которые открываются на карте по очереди, каждый раз с анимацией (проигранные запоминаются в shown) */
/** p1/p2/p3 — места, r12/r23 — тропы между ними, mt (Белый Хребет) и wf (Гремучий Порог) — достопримечательности, которые открываются по ходу истории */
export type Reveal = 'p1' | 'r12' | 'p2' | 'mt' | 'r23' | 'p3' | 'wf';

export interface MapState {
  v: 1;
  /** обучение пройдено (или пропущено) — карта открыта */
  tutorialDone: boolean;
  s1Name: string | null;
  s2Name: string | null;
  /** уровень с Хозяином Рощи пройден: разбойники разбиты, капище исследовано */
  s2Won: boolean;
  shown: Reveal[];
  /** где игрок был в последний раз */
  current: Sid | null;
}

const blank = (): MapState => ({ v: 1, tutorialDone: false, s1Name: null, s2Name: null, s2Won: false, shown: [], current: null });

export function readMap(): MapState {
  try {
    const r = localStorage.getItem(MAP_KEY);
    if (!r) return blank();
    const d = JSON.parse(r) as MapState;
    return d && d.v === 1 ? { ...blank(), ...d, shown: Array.isArray(d.shown) ? d.shown : [] } : blank();
  } catch { return blank(); }
}
export function writeMap(patch: Partial<MapState>): MapState {
  const s = { ...readMap(), ...patch };
  try { localStorage.setItem(MAP_KEY, JSON.stringify(s)); } catch { /* ignore */ }
  return s;
}
export function clearMap(): void { try { localStorage.removeItem(MAP_KEY); } catch { /* ignore */ } }
export const hasMapProgress = () => readMap().tutorialDone;

/** Победа в Граде с Рощей: на карте можно дать имя городу и открывается третья точка */
export function markS2Won(): void { writeMap({ s2Won: true }); }

export const settlementName = (sid: Sid | null | undefined): string | null => {
  if (!sid) return null;
  const m = readMap();
  return sid === 's1' ? m.s1Name : m.s2Name;
};

/** Какие этапы раскрытия уже доступны по прогрессу (в порядке появления) */
export function availableReveals(m: MapState): Reveal[] {
  const out: Reveal[] = [];
  if (m.tutorialDone) out.push('p1');
  if (m.s1Name) out.push('r12', 'p2', 'mt');
  if (m.s2Won && m.s2Name) out.push('r23', 'p3', 'wf');
  return out;
}
