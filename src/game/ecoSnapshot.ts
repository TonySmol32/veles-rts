/* МИР-ПОДСЧЁТ, сторона игры: снимок экономики поселения для карты земель и применение того, что деревня «наработала» без игрока.
   Сам подсчёт лет — в worldSim.ts (лёгкий модуль без three.js). Здесь — только то, что нужно знать о живой игре. */
import type { Game } from './game';
import { MAPCFG, RES_LIST, seasonMulOf, type Res } from './defs';
import { readMap, writeMap } from './mapState';
import { KINDS, NAT_RES, type Eco, type Kind, type NatRes } from './worldTypes';
import { UDEFS } from './defs';
import { forecast, outlook, stateFromMeta, villageName, type Outlook } from './worldSim';
import type { SaveMeta } from './saveStore';
import { _t } from '../i18n';

/** Метки источников (Game.addRes, последний аргумент), которые не считаются постоянным доходом/расходом */
const IGNORE = new Set(['build', 'refund', 'kill', 'event', 'trade', 'capture', 'other', 'eat_v', 'eat_s', 'upkeep', 'fire']);
/** тип здания-добытчика → вид сезонного множителя. Не перечисленные считаются «без сезона» (flat). */
const KIND_OF_TAG: Record<string, Kind> = { farm: 'farm', sawmill: 'wood', lodge: 'hunt', pier: 'fish' };
const MUL_KIND = { farm: 'farm', wood: 'wood', hunt: 'hunt', fish: 'fish' } as const;

/** Окно наблюдений не короче минуты: иначе одна случайная доставка за пару секунд выглядела бы как огромный доход.
 *  Недостающие до минуты секунды берутся из прошлого снимка этого поселения (g.ecoPrior) — а не считаются нулями,
 *  иначе короткий заход в город занижал бы доход втрое и карта «морила голодом» град, который на самом деле кормит себя. */
const MIN_WINDOW = 60;

export function ecoOf(g: Game): Eco {
  const acc = Object.fromEntries(RES_LIST.map(r => [r.id, Object.fromEntries(KINDS.map(k => [k, 0])) as Record<Kind, number>])) as Record<Res, Record<Kind, number>>;
  const hist = g.ecoHist, n = Math.max(hist.length, MIN_WINDOW);
  // что добыто: легло на склад (f) + не поместилось, потому что склад полон (l). Деревня добыла и то и другое — склады при подсчёте лет заполняются сами (worldSim)
  const add = (r: string, tag: string, amount: number, season: number) => {
    if (IGNORE.has(tag)) return;
    const kind = KIND_OF_TAG[tag] ?? 'flat';
    const mul = kind === 'flat' ? 1 : seasonMulOf(MUL_KIND[kind], season);
    acc[r as Res][kind] += amount / Math.max(0.05, mul);
  };
  for (const e of hist) {
    for (const r in e.f) for (const tag in e.f[r as Res]) add(r, tag, e.f[r as Res][tag], e.s);
    for (const r in e.l) for (const tag in e.l[r as Res]) add(r, tag, e.l[r as Res][tag], e.s);
  }
  const gap = n - hist.length, prior = g.ecoPrior;
  for (const r of RES_LIST) for (const k of KINDS) {
    const old = prior?.inc?.[r.id]?.[k] ?? 0;
    acc[r.id][k] = +((acc[r.id][k] + old * gap) / n).toFixed(5);
  }

  const mine = g.units.filter(u => !u.dead && u.team === 'player');
  const heads = Math.max(1, mine.length), soldiers = mine.filter(u => u.isSoldier);
  let su = 0; for (const u of soldiers) su += u.def.silverUp * (g.techs.has('drill') ? 0.75 : 1);
  const eatMul = Math.max(0.05, g.seasonMul('eat'));
  const eatHead = g.foodUse > 0 ? g.foodUse / eatMul / heads : 0.055;

  // природные запасы на землях поселения (деревья, жилы) — в единицах ресурса
  const zones = new Set<number>(g.zones.filter(z => z.owner === 1).map(z => z.def.id));
  for (const b of g.buildings) if (b.done && !b.dead && b.type === 'sawmill') zones.add(b.zone);
  const reserve: Record<NatRes, number> = { wood: 0, stone: 0, iron: 0 };
  for (const t of g.world.trees) if (!t.scn && !t.prot && t.amt > 0 && zones.has(t.zone)) reserve.wood += t.amt;
  for (const nd of g.world.nodes) if (nd.amt > 0 && zones.has(nd.zone)) reserve[nd.kind] += nd.amt;
  for (const k of NAT_RES) reserve[k] = Math.round(reserve[k]);

  return {
    v: 1, inc: acc, eatHead: +eatHead.toFixed(5), silverSoldier: soldiers.length ? +(su / soldiers.length).toFixed(5) : 0.003, fireHead: 0.012,
    growth: !g.tut, reserve, win: hist.length,
  };
}

/** Состояние деревни по живой игре — в том же виде, в каком его считает карта (worldSim) */
function liveState(g: Game) {
  const eco = ecoOf(g);
  const meta: Partial<SaveMeta> = {
    res: Object.fromEntries(RES_LIST.map(r => [r.id, g.res[r.id]])), cap: Object.fromEntries(RES_LIST.map(r => [r.id, g.cap[r.id]])),
    pop: g.units.filter(u => !u.dead && u.team === 'player').length, housing: g.housing - (g.tut ? 12 : 0), eco,
  };
  const armyBy: Record<string, number> = {};
  for (const u of g.units) if (!u.dead && u.isSoldier) armyBy[u.kind] = (armyBy[u.kind] ?? 0) + 1;
  return stateFromMeta(g.sid ?? 's1', { ...(meta as SaveMeta), armyBy });
}

/** Прогноз на год для окна «Вернуться на карту?» — по живому состоянию игры */
export function liveForecast(g: Game) {
  const v = liveState(g), calendar = g.time + g.calOff;
  return { forecast: forecast(v, calendar), calendar };
}

/** Что будет с людьми, если сейчас оставить деревню как есть (голод, вымирание) — для сообщений о беде и целей миссии */
export function liveOutlook(g: Game): Outlook {
  return outlook(liveState(g), g.time + g.calOff);
}

/** После загрузки поселения: применить то, что деревня взяла со своих земель, пока игрока не было (срубленный лес, выработанные жилы) */
/** Вошли в деревню, куда доехал обоз: говорим, что именно приехало (и стираем запись) */
export function announceArrivals(g: Game): void {
  const sid = g.sid; if (!sid) return;
  const map = readMap(), list = map.arrivals?.[sid]; if (!list?.length) return;
  for (const a of list) {
    const parts = [
      ...RES_LIST.filter(r => (a.res[r.id] ?? 0) > 0).map(r => `${r.name} ${a.res[r.id]}`),
      ...Object.entries(a.troops).filter(([, n]) => n > 0).map(([k, n]) => `${UDEFS[k]?.name ?? k} ×${n}`),
    ];
    if (parts.length) g.notify(_t('Прибыл обоз из «{0}»: {1}', villageName(a.from), parts.join(', ')), 'good');
  }
  const rest = { ...(map.arrivals ?? {}) }; delete rest[sid]; writeMap({ arrivals: rest });
}

export function applyOffscreenWork(g: Game): void {
  const sid = g.sid; if (!sid) return;
  announceArrivals(g);
  const map = readMap(), dep = map.deplete?.[sid]; if (!dep) return;
  const th = g.townhall, sf = g.seasonF % 4;
  const zones = new Set<number>(g.zones.filter(z => z.owner === 1).map(z => z.def.id));
  for (const b of g.buildings) if (b.done && !b.dead && b.type === 'sawmill') zones.add(b.zone);
  let wood = Math.round(dep.wood ?? 0);
  if (wood > 0) {
    const trees = g.world.trees.filter(t => !t.scn && !t.prot && t.amt > 0 && zones.has(t.zone));
    trees.sort((a, b) => Math.hypot(a.x - th.x, a.z - th.z) - Math.hypot(b.x - th.x, b.z - th.z));
    for (const t of trees) { if (wood <= 0) break; const take = Math.min(t.amt, wood); t.amt -= take; wood -= take; g.world.updateTree(t, sf); }
  }
  for (const kind of ['stone', 'iron'] as const) {
    let left = Math.round(dep[kind] ?? 0); if (left <= 0) continue;
    const nodes = g.world.nodes.filter(n => n.kind === kind && n.amt > 0 && zones.has(n.zone));
    nodes.sort((a, b) => Math.hypot(a.x - th.x, a.z - th.z) - Math.hypot(b.x - th.x, b.z - th.z));
    for (const n of nodes) {
      if (left <= 0) break; const take = Math.min(n.amt, left); n.amt -= take; left -= take;
      n.group.scale.setScalar(1.2 * (0.45 + 0.55 * Math.max(0.25, n.amt / n.max))); n.group.visible = n.amt > 0;
    }
  }
  g.world.forestDirty = true;
  writeMap({ deplete: { ...map.deplete, [sid]: {} } });
}

/** Для новой партии без сохранения (например, первый вход в Град у рощи): часы деревни идут по календарю мира */
export function initCalendar(g: Game): void {
  if (g.tut || MAPCFG.sandbox) { g.calOff = 0; return; } // обучение и песочница живут своим календарём
  g.calOff = readMap().clock - g.time;
}
