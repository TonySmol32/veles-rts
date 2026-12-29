/* =====================================================================
   ОБОЗ ИЗ ИГРЫ (вкладка «Дипломатия»): отправить соседнему граду ресурс или попросить у него.
   Работает по тому же календарю, что и «Передача» на карте земель (worldSim.ts):
     • обоз едет год (на каждый отрезок пути); груз списывается сразу, а доезжает ровно в момент прибытия (Convoy.eta);
     • за год у града один обоз: пока он в пути, нового не отправить («обоз ещё не вернулся»);
     • обоз виден в списке «Поставки» на карте земель; если вышли на карту раньше, чем он доехал, а потом промотали год —
       груз доезжает в свой срок, и деревня уже жила с ним оставшееся время (worldSim.runTimeline);
     • груз к нам: пока мы в игре, принимаем его в момент прибытия (tickConvoys); груз к соседу — о нём только сообщаем,
       а сам приём происходит в расчёте мира при выходе на карту (там же появится запись в отчёте «пока вас не было»).
   ===================================================================== */
import type { Game } from './game';
import { DAY_LEN, RES_LIST, SEASON_LEN, YEAR_LEN, type Res, isSandbox } from './defs';
import { readMap, writeMap, yearOf, type Sid } from './mapState';
import { afterDelivery, depositTo, findPath, hopsOf, neighbors, pendingFor, projectVillage, villageName, withdrawFrom, zeroBag } from './worldSim';
import { readMeta } from './saveStore';
import type { Convoy, ResBag } from './worldTypes';
import { _t, plural } from '../i18n';

/** календарь мира в игре, с */
export const nowClock = (g: Game): number => g.time + g.calOff;
/** соседние грады, с которыми можно торговать обозом */
export function tradePartners(g: Game): Sid[] {
  if (!g.sid || g.tut || isSandbox()) return [];
  return neighbors(g.sid).filter(n => !!readMeta(n));
}
/** сколько секунд обоз этого града ещё занят (0 — свободен) */
export function wagonLeft(g: Game): number {
  if (!g.sid) return 0;
  return Math.max(0, (readMap().wagon?.[g.sid] ?? 0) - nowClock(g));
}
/** «через 2 сезона», «через 5 дней», «через год» */
export function fmtLeft(sec: number): string {
  if (sec >= YEAR_LEN * 0.98) return _t('год');
  if (sec >= SEASON_LEN * 0.98) { const n = Math.max(1, Math.round(sec / SEASON_LEN)); return `${n} ${plural(n, [_t('сезон'), _t('сезона'), _t('сезонов')], ['season', 'seasons'])}`; }
  const d = Math.max(1, Math.ceil(sec / DAY_LEN)); return `${d} ${plural(d, [_t('день'), _t('дня'), _t('дней')], ['day', 'days'])}`;
}
export const resLabel = (r: Res) => RES_LIST.find(x => x.id === r)!.name;
export const loadText = (res: Partial<Record<Res, number>>) => RES_LIST.filter(r => (res[r.id] ?? 0) > 0).map(r => `${r.name} ${res[r.id]}`).join(', ');

export interface TradeView {
  sid: Sid; name: string;
  /** сколько у соседа сейчас (по расчёту до этого момента) */
  theirs: ResBag;
  /** сколько можно у него попросить (не больше, чем есть, и не больше, чем уже отдано другим обозам) */
  canAsk: ResBag;
  /** сколько он ещё вместит */
  theirRoom: ResBag;
  /** сколько можем отдать мы / сколько ещё вместит наш склад (с учётом того, что уже едет) */
  canGive: ResBag; myRoom: ResBag;
}
export function tradeView(g: Game, n: Sid): TradeView | null {
  if (!g.sid) return null;
  const now = nowClock(g), map = readMap(), st = projectVillage(n, now), raw = readMeta(n);
  if (!st || !raw) return null;
  const pn = pendingFor(map, n), pm = pendingFor(map, g.sid);
  const theirs = zeroBag(), canAsk = zeroBag(), theirRoom = zeroBag(), canGive = zeroBag(), myRoom = zeroBag();
  for (const r of RES_LIST) {
    const id = r.id, stale = raw.res?.[id] ?? 0;
    theirs[id] = Math.max(0, Math.floor(st.res[id]));
    canAsk[id] = Math.max(0, Math.floor(Math.min(st.res[id], stale) - pn.outRes[id]));
    theirRoom[id] = Math.max(0, Math.floor(st.cap[id] - st.res[id] - pn.inRes[id]));
    canGive[id] = Math.max(0, Math.floor(g.res[id]));
    myRoom[id] = Math.max(0, Math.floor(g.cap[id] - g.res[id] - pm.inRes[id]));
  }
  return { sid: n, name: villageName(n), theirs, canAsk, theirRoom, canGive, myRoom };
}

/** Отправить обоз соседу (mode 'send': наш груз — ему) или попросить (mode 'ask': его груз — к нам). Один ресурс за раз. */
export function dispatchWagon(g: Game, to: Sid, mode: 'send' | 'ask', r: Res, amount: number): { ok: true } | { ok: false; error: string } {
  if (!g.sid || g.tut) return { ok: false, error: _t('Сейчас обоз отправить нельзя.') };
  const n = Math.floor(amount);
  if (!(n > 0)) return { ok: false, error: _t('Выберите, сколько отправить.') };
  const left = wagonLeft(g);
  if (left > 0) return { ok: false, error: _t('Обоз ещё не вернулся: ждать ещё {0}.', fmtLeft(left)) };
  const path = findPath(mode === 'send' ? g.sid : to, mode === 'send' ? to : g.sid);
  if (!path) return { ok: false, error: _t('Между этими деревнями нет тропы.') };
  const v = tradeView(g, to); if (!v) return { ok: false, error: _t('Деревня ещё не основана.') };
  const name = v.name, now = nowClock(g);
  if (mode === 'send') {
    if (n > v.canGive[r]) return { ok: false, error: _t('У нас нет столько: «{0}» — {1}.', resLabel(r), v.canGive[r]) };
    if (n > v.theirRoom[r]) return { ok: false, error: _t('В «{0}» не хватит места на складе: «{1}» — не больше {2}.', name, resLabel(r), v.theirRoom[r]) };
    g.pay({ [r]: n }, 'trade');
  } else {
    if (n > v.canAsk[r]) return { ok: false, error: _t('У них нет столько: «{0}» — {1}.', resLabel(r), v.canAsk[r]) };
    if (n > v.myRoom[r]) return { ok: false, error: _t('У нас не хватит места на складе: «{0}» — не больше {1}.', resLabel(r), v.myRoom[r]) };
    const took = withdrawFrom(to, { [r]: n });
    if ((took[r] ?? 0) < n) return { ok: false, error: _t('У них нет столько: «{0}».', resLabel(r)) };
  }
  const map = readMap(), hops = hopsOf({ path });
  const convoy: Convoy = {
    id: map.nextId, from: path[0], to: path[path.length - 1], path, leg: 0, loaded: true, res: { [r]: n }, troops: {}, units: {},
    year: yearOf(now), departAt: now, eta: now + hops * YEAR_LEN, inGame: true,
  };
  writeMap({ convoys: [...map.convoys, convoy], nextId: map.nextId + 1, wagon: { ...(map.wagon ?? {}), [g.sid]: now + YEAR_LEN } });
  const years = hops === 1 ? _t('год') : `${hops} ${plural(hops, [_t('год'), _t('года'), _t('лет')], ['year', 'years'])}`;
  g.notify(mode === 'send'
    ? _t('Груз отправлен в «{0}»: {1} {2}. Обоз прибудет через {3}.', name, resLabel(r), n, years)
    : _t('Обоз за грузом отправлен к «{0}»: {1} {2}. Груз прибудет через {3}.', name, resLabel(r), n, years), 'good');
  g.emit();
  return { ok: true };
}

/** Обозы, которые касаются этого града (едут к нам или от нас) */
export function convoysOf(g: Game): Convoy[] {
  const sid = g.sid; if (!sid) return [];
  return readMap().convoys.filter(c => c.from === sid || c.to === sid);
}

/** Раз в секунду: груз, который едет к нам, принимаем в момент прибытия; о доехавшем до соседа сообщаем (сама доставка — в расчёте мира при выходе на карту) */
export function tickConvoys(g: Game): void {
  const sid = g.sid; if (!sid || !g.started || g.tut || isSandbox()) return;
  const map = readMap(); if (!map.convoys.length) return;
  const now = nowClock(g); let changed = false; const keep: Convoy[] = [];
  for (const c of map.convoys) {
    if (!c.loaded || c.eta === undefined || c.eta > now + 1e-6) { keep.push(c); continue; }
    if (c.to === sid && !Object.keys(c.troops).length) { receive(g, c); changed = true; continue; }
    if (c.from === sid && c.to !== sid && !c.told) { c.told = true; changed = true; g.notify(_t('«{0}» получил наш груз: {1}.', villageName(c.to), loadText(c.res)), 'good', true); }
    keep.push(c);
  }
  if (changed) { writeMap({ convoys: keep }); g.emit(); }
}
function receive(g: Game, c: Convoy): void {
  const got: Partial<Record<Res, number>> = {}, left: Partial<Record<Res, number>> = {};
  for (const r of RES_LIST) {
    const n = c.res[r.id] ?? 0; if (n <= 0) continue;
    const take = Math.min(n, Math.max(0, Math.floor(g.cap[r.id] - g.res[r.id])));
    if (take > 0) { g.addRes(r.id, take, undefined, undefined, 'trade'); got[r.id] = take; }
    if (take < n) left[r.id] = n - take;
  }
  if (Object.keys(got).length) g.flags.convoyGot = true; // для сюжета Скального Града: помощь соседей дошла
  if (Object.keys(got).length) g.notify(_t('Прибыл обоз из «{0}»: {1}.', villageName(c.from), loadText(got)), 'good', true);
  if (Object.keys(left).length) { depositTo(c.from, left); g.notify(_t('На складе не хватило места: {0} вернулось в «{1}».', loadText(left), villageName(c.from)), 'warn'); }
  afterDelivery(c, got, c.eta ?? nowClock(g));
}
/** Перед выходом на карту: всё, что успело доехать до нас, принимаем здесь (чтобы расчёт мира не пытался положить груз в город, где мы играем) */
export function settleBeforeLeave(g: Game): void { tickConvoys(g); }
