/* Общая статистика всего Велеса: сумма по всем основанным градам (слоты s1 и s2).
   Лёгкий модуль (без three.js) — им пользуется карта мира. Данные берутся из сводки сохранения (meta.res…),
   а для старых сохранений без неё — из самого сохранения. */
import { RES_LIST, type Res } from './defs';
import { readMeta, readSave } from './saveStore';
import { GLOBAL_UNLOCKS, readMap, writeMap, type Sid } from './mapState';

export type ResBag = Record<Res, number>;
const zero = (): ResBag => Object.fromEntries(RES_LIST.map(r => [r.id, 0])) as ResBag;
const pick = (src: Record<string, number> | undefined | null): ResBag | null => {
  if (!src) return null;
  const o = zero(); for (const r of RES_LIST) o[r.id] = Number.isFinite(src[r.id]) ? src[r.id] : 0;
  return o;
};

export interface CityStat {
  sid: Sid; res: ResBag; cap: ResBag | null; rate: ResBag | null;
  pop: number; buildings: number; zones: number; army: number | null; day: number; year: number; ts: number;
}
export interface WorldStats {
  cities: CityStat[];
  total: { res: ResBag; cap: ResBag; rate: ResBag; hasRate: boolean; pop: number; buildings: number; zones: number; army: number };
}

export function readWorldStats(): WorldStats {
  const cities: CityStat[] = [];
  for (const sid of ['s1', 's2', 's3'] as Sid[]) {
    const m = readMeta(sid); if (!m) continue;
    let res = pick(m.res);
    if (!res) { const d = readSave<{ res: Record<string, number> }>(sid); res = pick(d?.res); }
    cities.push({
      sid, res: res ?? zero(), cap: pick(m.cap), rate: pick(m.rate), pop: m.pop ?? 0, buildings: m.buildings ?? 0, zones: m.zones ?? 0,
      army: typeof m.army === 'number' ? m.army : null, day: m.day ?? 1, year: m.year ?? 1, ts: m.ts ?? 0,
    });
  }
  const total = { res: zero(), cap: zero(), rate: zero(), hasRate: false, pop: 0, buildings: 0, zones: 0, army: 0 };
  for (const c of cities) {
    for (const r of RES_LIST) {
      total.res[r.id] += c.res[r.id];
      if (c.cap) total.cap[r.id] += c.cap[r.id];
      if (c.rate) { total.rate[r.id] += c.rate[r.id]; total.hasRate = true; }
    }
    total.pop += c.pop; total.buildings += c.buildings; total.zones += c.zones; total.army += c.army ?? 0;
  }
  return { cities, total };
}

/** Старые партии: постройки, открытые в сохранённом граде (например дом ремесленника во втором), не попали на карту мира —
 *  читаем их прямо из сохранений s1/s2/s3 и делаем общими. Возвращает true, если карта изменилась. */
export function mergeUnlocksFromSaves(): boolean {
  const m = readMap(), un = { ...(m.unlocked ?? {}) };
  let changed = false;
  for (const sid of ['s1', 's2', 's3'] as Sid[]) {
    if (!readMeta(sid)) continue;
    const u = readSave<{ flags?: { unlock?: Record<string, boolean> } }>(sid)?.flags?.unlock;
    if (!u) continue;
    for (const id of GLOBAL_UNLOCKS) if (u[id] && !un[id]) { un[id] = true; changed = true; }
  }
  if (changed) writeMap({ unlocked: un });
  return changed;
}
