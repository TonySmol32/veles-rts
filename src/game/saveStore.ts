/* Хранилище сохранений без тяжёлых зависимостей: им пользуется лёгкое главное меню, пока код игры ещё не загружен.

   КАК УСТРОЕНО
   • Тела сохранений (большие JSON) — в IndexedDB (saveDb.ts), записываются асинхронно и не блокируют кадр. localStorage — запасной путь,
     если IndexedDB недоступна или не пишет, а также хранилище коротких «meta» для списка (синхронное чтение, нужно меню и карте мира).
   • Двойная буферизация: у каждого сохранения id два буфера `id.a` и `id.b`. Новая запись идёт в тот буфер, на который meta НЕ указывает,
     и только после того, как тело записано, указатель `meta.buf` переключается. Если запись оборвалась на полпути — остаётся предыдущее целое сохранение.
     Для страховки в теле хранится `savedAt` (= meta.ts): если указатель и тело разошлись, readSave берёт тот буфер, который целый и свежий.
   • Чтение синхронное (readSave / readMeta): тела при старте приложения один раз загружаются в память (initSaveStorage), запись — «сквозная»
     (сразу в память, затем в IndexedDB). Пока запись не завершена, readMeta/readSave уже отдают новое состояние.
   • Версии и миграции: SAVE_VERSION — формат; MIGRATIONS[v] превращает данные версии v в v+1, readSave применяет цепочку до SAVE_VERSION.
     GEN_VER — «версия генерации мира»: её нужно вручную увеличивать при ЛЮБОМ изменении генерации (деревья, камни, рельеф). */
import { SEASONS } from './defs';
import { MAP_KEY, type Sid } from './mapState';
import type { Eco } from './worldTypes';
import { _t, locale } from '../i18n';
import { idbClear, idbDelete, idbGetAll, idbPut, isQuotaError } from './saveDb';
import { logError } from './errors';

/** Формат сохранения. 2: деревья — по стабильному ключу (а не индексу), добавлены genVer / worldHash / savedAt. */
export const SAVE_VERSION = 2;
/** ВЕРСИЯ ГЕНЕРАЦИИ МИРА. Увеличивайте вручную при любом изменении того, как строятся деревья, камни и рельеф (world.ts, flora.ts, trees…). */
export const GEN_VER = 1;
export const SLOT_COUNT = 5;
export const AUTO_ID = 'auto';
/** слот аварийного сохранения: пишется при первой ошибке за сессию */
export const CRASH_ID = 'crash';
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
  /** какой из двух буферов данных (`id.a` / `id.b`) — последнее целое сохранение; нет поля — старое сохранение в одном буфере `id` */
  buf?: 'a' | 'b';
  /** какому поселению принадлежит партия и как оно названо (подпись в списке) */
  sid?: Sid | null; label?: string;
  /** партия песочницы (карта) — «Продолжить» в главном меню ведёт сюда, а не на карту земель */
  sb?: 'grad' | 'grove' | 'rocks';
  /** запасы, вместимость складов, прирост в минуту и число воинов — для общей статистики Велеса на карте мира */
  res?: Record<string, number>; cap?: Record<string, number>; rate?: Record<string, number>; army?: number;
  /** для глобальной стратегии (worldSim.ts): жильё, воины по видам, снимок экономики и календарь мира на момент записи */
  housing?: number; armyBy?: Record<string, number>; eco?: Eco; clock?: number;
}



/* ---------- здоровье записи: красная точка на кнопке меню ---------- */
export const saveHealth = { failed: false, error: '' };
const healthSubs = new Set<() => void>();
export function setSaveHealth(failed: boolean, error = ''): void {
  if (saveHealth.failed === failed && saveHealth.error === error) return;
  saveHealth.failed = failed; saveHealth.error = error;
  healthSubs.forEach(f => { try { f(); } catch { /* ignore */ } });
}
export const subscribeSaveHealth = (f: () => void) => { healthSubs.add(f); return () => { healthSubs.delete(f); }; };
export const saveFailedSnapshot = () => saveHealth.failed;

/* ---------- миграции ---------- */
/** MIGRATIONS[v] превращает данные версии v в версию v+1. Добавляя формат, поднимите SAVE_VERSION и допишите шаг. */
export const MIGRATIONS: Record<number, (d: any) => any> = {
  // v1 → v2: деревья хранились индексом в массиве мира. Индекс ↔ дерево можно сопоставить только имея мир, поэтому шаг лишь помечает
  // данные (legacyTrees), а applySave переводит индексы в ключи по текущему миру. genVer 0 / worldHash 0 — «неизвестно».
  1: d => ({ ...d, v: 2, genVer: 0, worldHash: 0, legacyTrees: true }),
};
export function migrate(d: any): any | null {
  if (!d || typeof d !== 'object' || typeof d.v !== 'number' || d.v < 1 || d.v > SAVE_VERSION) return null; // v > SAVE_VERSION — из более новой версии игры
  try {
    while (d.v < SAVE_VERSION) {
      const step = MIGRATIONS[d.v]; if (!step) return null;
      const from = d.v; d = step(d);
      if (!d || d.v !== from + 1) return null;
    }
    return d;
  } catch (e) { logError('migrate', e); return null; }
}

/* ---------- слой данных ---------- */
/** имя буфера: `id.a` / `id.b`; без буфера — старое сохранение (`id`) */
const nm = (id: string, buf?: 'a' | 'b') => (buf ? `${id}.${buf}` : id);
const lsData = (name: string) => `${PREFIX}${name}:data`;
const cache = new Map<string, string>();       // тела сохранений в памяти
const metaMem = new Map<string, SaveMeta>();    // meta, записанные, но ещё не зафиксированные в localStorage
let idbOk = false;
const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsDel = (k: string) => { try { localStorage.removeItem(k); } catch { /* ignore */ } };

let initP: Promise<void> | null = null;
/** Один раз при старте приложения: поднимает IndexedDB, грузит тела в память, переносит старые сохранения из localStorage. Не падает и не висит. */
export function initSaveStorage(): Promise<void> {
  return (initP ??= Promise.race([
    (async () => {
      const all = await idbGetAll();
      if (!all) return;
      idbOk = true;
      for (const [k, v] of all) cache.set(k, v);
      const legacy: [string, string][] = [];
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i), m = k && /^veles-save:(.+):data$/.exec(k);
          if (m) legacy.push([k as string, m[1]]);
        }
      } catch { /* ignore */ }
      for (const [k, name] of legacy) {
        const v = lsGet(k); if (v === null) continue;
        if (cache.has(name)) { lsDel(k); continue; } // уже в IndexedDB
        try { await idbPut(name, v); cache.set(name, v); lsDel(k); } catch { cache.set(name, v); /* оставляем в localStorage */ }
      }
    })().catch(e => logError('saveinit', e)),
    new Promise<void>(r => setTimeout(r, 8000)),
  ]).then(() => undefined));
}
export const storageMode = () => (idbOk ? 'indexeddb' : 'localstorage');

const readRaw = (name: string): string | null => cache.get(name) ?? lsGet(lsData(name));
function dropNames(names: string[]) {
  for (const n of names) { cache.delete(n); lsDel(lsData(n)); }
  void idbDelete(names);
}

export function readMeta(id: string): SaveMeta | null {
  const m = metaMem.get(id); if (m) return m;
  try { const r = localStorage.getItem(key(id, 'meta')); return r ? (JSON.parse(r) as SaveMeta) : null; } catch { return null; }
}
function writeMetaLS(m: SaveMeta): boolean {
  try { localStorage.setItem(key(m.id, 'meta'), JSON.stringify(m)); return true; }
  catch {
    if (!m.thumb) return false;
    const t = m.thumb; m.thumb = undefined; // миниатюра — первое, чем жертвуем
    try { localStorage.setItem(key(m.id, 'meta'), JSON.stringify(m)); return true; } catch { m.thumb = t; return false; }
  }
}

/** Прочитать и довести до актуального формата. Берёт буфер, на который указывает meta; если он пуст / повреждён / отстаёт от meta — другой. */
export function readSave<T = any>(id: string): (T & { v: number }) | null {
  const meta = readMeta(id);
  const order: (('a' | 'b') | undefined)[] = meta?.buf ? [meta.buf, meta.buf === 'a' ? 'b' : 'a'] : [undefined, 'a', 'b'];
  let best: any = null;
  for (const b of order) {
    const raw = readRaw(nm(id, b)); if (!raw) continue;
    let d: any;
    try { d = migrate(JSON.parse(raw)); } catch (e) { logError('readSave', e, `${id}${b ? '.' + b : ''}`); continue; }
    if (!d) continue;
    if (!meta || typeof d.savedAt !== 'number' || d.savedAt === meta.ts) return d as T & { v: number }; // целое и совпадает с указателем
    if (!best || (d.savedAt ?? 0) > (best.savedAt ?? 0)) best = d; // иначе запоминаем более свежее из целых
  }
  return best;
}
/** есть ли у сохранения тело (в любом из буферов) */
export const hasSave = (id: string): boolean => ([undefined, 'a', 'b'] as const).some(b => readRaw(nm(id, b)) !== null);

export type StoreResult = { ok: true } | { ok: false; error: string; quota: boolean };
const chains = new Map<string, Promise<unknown>>();
/**
 * Записать сохранение: тело — в свободный буфер, затем (после фиксации тела) переключить указатель в meta.
 * Синхронная часть выполняется сразу: память и readMeta/readSave уже видят новое состояние. Промис завершается, когда запись зафиксирована
 * (перед location.reload() его нужно дождаться). json = null — обновить только meta (тело остаётся прежним).
 * unloading: страница закрывается — указатель переключаем немедленно (завершения транзакции уже не дождаться), защищает savedAt.
 */
export function commitSave(id: string, meta: SaveMeta, json: string | null, opts: { unloading?: boolean } = {}): Promise<StoreResult> {
  const prev = readMeta(id);
  const target: 'a' | 'b' = prev?.buf === 'a' ? 'b' : 'a';
  const m: SaveMeta = { ...meta, id, buf: json === null ? prev?.buf : target };
  const name = json === null ? '' : nm(id, target);
  const old = json === null ? undefined : cache.get(name);
  if (json !== null) cache.set(name, json);
  metaMem.set(id, m);
  if (opts.unloading) writeMetaLS(m);

  const run = async (): Promise<StoreResult> => {
    const fail = (e: any, fallbackQuota = false): StoreResult => {
      if (json !== null) { if (old === undefined) cache.delete(name); else cache.set(name, old); }
      if (metaMem.get(id) === m) metaMem.delete(id);
      const quota = fallbackQuota || isQuotaError(e);
      logError('save', e, id);
      return { ok: false, quota, error: quota ? _t('Не хватает места в хранилище браузера — удалите старые сохранения') : _t('Не удалось сохранить игру') };
    };
    if (json !== null) {
      let stored = false, err: any = null;
      if (idbOk) { try { await idbPut(name, json); stored = true; lsDel(lsData(name)); } catch (e) { err = e; } }
      if (!stored) { try { localStorage.setItem(lsData(name), json); stored = true; } catch (e) { err ??= e; } }
      if (!stored) return fail(err);
    }
    if (!writeMetaLS(m)) return fail(new Error('meta: нет места'), true); // указатель — последним
    if (metaMem.get(id) === m) metaMem.delete(id);
    if (json !== null && prev && !prev.buf) dropNames([id]); // старый одиночный буфер больше не нужен
    return { ok: true };
  };
  const p = (chains.get(id) ?? Promise.resolve()).then(run, run);
  chains.set(id, p);
  return p;
}

export const slotIds = () => Array.from({ length: SLOT_COUNT }, (_, i) => String(i + 1));
/** все существующие сохранения: автосохранение первым, затем аварийное, затем ячейки по порядку */
export function listSaves(): SaveMeta[] { return [AUTO_ID, CRASH_ID, ...slotIds()].map(readMeta).filter((m): m is SaveMeta => !!m); }
export const hasSaves = () => listSaves().length > 0;
/** самое свежее сохранение (для «Продолжить»); аварийный слот не в счёт — его выбирают вручную */
export function latestSaveId(): string | null {
  let best: SaveMeta | null = null;
  for (const m of listSaves()) if (m.id !== CRASH_ID && (!best || m.ts > best.ts)) best = m;
  return best ? best.id : null;
}

export function deleteSave(id: string): void {
  metaMem.delete(id); lsDel(key(id, 'meta'));
  dropNames([id, nm(id, 'a'), nm(id, 'b')]);
}
/** Удаление всего прогресса: автосохранение и все ячейки */
export function clearAllSaves(): void {
  try {
    const rm: string[] = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(PREFIX)) rm.push(k); }
    rm.forEach(k => localStorage.removeItem(k));
    localStorage.removeItem(MAP_KEY); // и прогресс на карте мира
  } catch { /* ignore */ }
  metaMem.clear(); cache.clear(); void idbClear();
  setSaveHealth(false);
}

/** Подписи для списка */
export function describeMeta(m: SaveMeta) {
  return {
    title: _t('{0}День {1} · {2}, год {3}', m.label ? _t('Град {0} · ', m.label) : '', m.day, SEASONS[m.season], m.year),
    stats: _t('Жителей: {0} · Построек: {1} · Земель: {2}', m.pop, m.buildings, m.zones),
    date: new Date(m.ts).toLocaleString(locale, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
  };
}
