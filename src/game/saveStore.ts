/* Хранилище сохранений (localStorage) без тяжёлых зависимостей: им пользуется лёгкое главное меню, пока код игры ещё не загружен. */
import { SEASONS } from './defs';
import { MAP_KEY, type Sid } from './mapState';
import type { Eco } from './worldTypes';
import { _t, locale } from '../i18n';

export const SAVE_VERSION = 1;
export const SLOT_COUNT = 5;
export const AUTO_ID = 'auto';
export const LOAD_KEY = 'veles-load';
const PREFIX = 'veles-save:';
export const key = (id: string, part: 'meta' | 'data') => `${PREFIX}${id}:${part}`;

/** Пока true — автосохранение не пишется (новая игра / загрузка другого сохранения / удаление прогресса) */
export const autosaveGuard = { off: false };

export interface SaveMeta {
  id: string; ts: number;
  /** игровое время (с), сутки, сезон (0–3), год */
  time: number; day: number; season: number; year: number;
  pop: number; buildings: number; zones: number;
  thumb?: string;
  /** какому поселению принадлежит партия и как оно названо (подпись в списке) */
  sid?: Sid | null; label?: string;
  /** партия песочницы (карта) — «Продолжить» в главном меню ведёт сюда, а не на карту земель */
  sb?: 'grad' | 'grove';
  /** запасы, вместимость складов, прирост в минуту и число воинов — для общей статистики Велеса на карте мира */
  res?: Record<string, number>; cap?: Record<string, number>; rate?: Record<string, number>; army?: number;
  /** для глобальной стратегии (worldSim.ts): жильё, воины по видам, снимок экономики и календарь мира на момент записи */
  housing?: number; armyBy?: Record<string, number>; eco?: Eco; clock?: number;
}


export function readMeta(id: string): SaveMeta | null {
  try { const r = localStorage.getItem(key(id, 'meta')); return r ? (JSON.parse(r) as SaveMeta) : null; } catch { return null; }
}
export function readSave<T = any>(id: string): (T & { v: number }) | null {
  try {
    const r = localStorage.getItem(key(id, 'data')); if (!r) return null;
    const d = JSON.parse(r) as T & { v: number };
    return d && d.v === SAVE_VERSION ? d : null;
  } catch { return null; }
}
export const slotIds = () => Array.from({ length: SLOT_COUNT }, (_, i) => String(i + 1));
/** все существующие сохранения: автосохранение первым, затем ячейки по порядку */
export function listSaves(): SaveMeta[] { return [AUTO_ID, ...slotIds()].map(readMeta).filter((m): m is SaveMeta => !!m); }
export const hasSaves = () => listSaves().length > 0;
/** самое свежее сохранение (для «Продолжить») */
export function latestSaveId(): string | null {
  let best: SaveMeta | null = null;
  for (const m of listSaves()) if (!best || m.ts > best.ts) best = m;
  return best ? best.id : null;
}

export function deleteSave(id: string): void {
  try { localStorage.removeItem(key(id, 'meta')); localStorage.removeItem(key(id, 'data')); } catch { /* ignore */ }
}
/** Удаление всего прогресса: автосохранение и все ячейки */
export function clearAllSaves(): void {
  try {
    const rm: string[] = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(PREFIX)) rm.push(k); }
    rm.forEach(k => localStorage.removeItem(k));
    localStorage.removeItem(MAP_KEY); // и прогресс на карте мира
  } catch { /* ignore */ }
}

/** Подписи для списка */
export function describeMeta(m: SaveMeta) {
  return {
    title: _t('{0}День {1} · {2}, год {3}', m.label ? _t('Град {0} · ', m.label) : '', m.day, SEASONS[m.season], m.year),
    stats: _t('Жителей: {0} · Построек: {1} · Земель: {2}', m.pop, m.buildings, m.zones),
    date: new Date(m.ts).toLocaleString(locale, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
  };
}
