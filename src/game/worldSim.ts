/* =====================================================================
   ГЛОБАЛЬНАЯ СТРАТЕГИЯ: ГОДЫ, ЭКОНОМИКА ДЕРЕВЕНЬ БЕЗ ИГРОКА, ОБОЗЫ И ДРУЖИНЫ.
   Лёгкий модуль (без three.js): работает прямо с сохранениями в localStorage, пока игра не загружена.

   Что здесь есть
   • simulate()       — один отрезок времени для деревни (по сезонам): приход, расход, зима, голод, рост, переполнение складов;
   • forecast()       — прогноз на год и «на сколько хватит» — для окна «Вернуться на карту?» и окна деревни;
   • planConvoy()     — приказ отправить обоз / дружину (с проверкой складов и жилья);
   • endYear()        — кнопка «Конец года»: год по событиям (runTimeline): деревни живут, обозы выезжают и доезжают ровно в свой срок (Convoy.eta), отчёт — по отрезкам «до поставки / поставка / после»;
   • leaveSettlement()— выход из поселения на карту: календарь мира догоняет время, проведённое в игре, остальные деревни живут за это время; обозы, успевшие доехать, доставлены в свой срок.
   • обозы из игры (вкладка «Дипломатия») — game/trade.ts: тот же Convoy, но с готовыми departAt / eta.

   МНОГО-ДЕРЕВЕНЬ — места, которые нужно обобщить, когда деревень станет больше:
     1. mapState.ts: тип Sid, SETTLEMENTS, LINKS;  2. ui/worldmap/data.ts: POINTS, ROADS, VILLAGE_OF_POINT;
     3. здесь: findPath() — поиск в ширину по LINKS уже работает для любого числа деревень;
     4. pickHelpSid() — сейчас «Вашей деревне требуется помощь» выбирает деревню по самому короткому запасу еды;
     5. leaveSettlement(): обозы в пути во время долгого пребывания игрока в поселении стоят на месте — двигаются только по «Концу года».
   ===================================================================== */
import { DAY_LEN, RES_LIST, SEASON_LEN, YEAR_LEN, UDEFS, seasonMulOf, type Res } from './defs';
import { CLIFFS_NAME, IDLE_LIMIT, LINKS, SETTLEMENTS, SILVER_AID, STONE_GOAL, readMap, writeMap, yearOf, type MapState } from './mapState';
import { commitSave, readMeta, readSave, type SaveMeta } from './saveStore';
import { closeJournal } from './journal';
import { KINDS, NAT_RES, type Arrival, type Convoy, type Forecast, type Kind, type MoveRep, type NatRes, type ResBag, type Sid, type VState, type VillageDelta, type VillageSeg, type VillageSnap, type WorldReport } from './worldTypes';
import { _t } from '../i18n';

export const zeroBag = (): ResBag => Object.fromEntries(RES_LIST.map(r => [r.id, 0])) as ResBag;
const bagOf = (src: Record<string, number> | undefined | null, dflt = 0): ResBag => {
  const o = zeroBag(); for (const r of RES_LIST) { const v = src?.[r.id]; o[r.id] = typeof v === 'number' && Number.isFinite(v) ? v : dflt; } return o;
};
const cloneBag = (b: ResBag): ResBag => ({ ...b });
const kindMul = (k: Kind, season: number) => (k === 'flat' ? 1 : seasonMulOf(k, season));
/** полезные названия */
export const resName = (r: Res) => RES_LIST.find(x => x.id === r)!.name;
export const unitName = (k: string) => UDEFS[k]?.name ?? k;
export const isSoldierKind = (k: string) => k !== 'villager' && !!UDEFS[k] && !UDEFS[k].beast;

/* ---------- состояние деревни из сводки сохранения ---------- */
export function stateFromMeta(sid: Sid, m: SaveMeta): VState {
  const armyBy: Record<string, number> = { ...(m.armyBy ?? {}) };
  return { sid, res: bagOf(m.res), cap: bagOf(m.cap, 200), pop: m.pop ?? 0, army: armyBy, housing: m.housing ?? 0, eco: m.eco ?? null };
}
export function readVState(sid: Sid): VState | null { const m = readMeta(sid); return m ? stateFromMeta(sid, m) : null; }
const armyTotal = (a: Record<string, number>) => Object.values(a).reduce((x, y) => x + y, 0);
const snapOf = (v: VState): VillageSnap => ({ res: cloneBag(v.res), cap: cloneBag(v.cap), pop: v.pop, army: armyTotal(v.army), housing: v.housing });
const cloneState = (v: VState): VState => ({ ...v, res: cloneBag(v.res), cap: cloneBag(v.cap), army: { ...v.army }, eco: v.eco ? { ...v.eco, reserve: { ...v.eco.reserve } } : null, carry: v.carry ? { ...v.carry } : undefined });

/* =====================================================================
   РАСЧЁТ ОДНОГО ОТРЕЗКА ВРЕМЕНИ

   Время идёт короткими шагами (STEP = сутки, не длиннее сезона), в каждом шаге — всё, что в живой игре делает econTick:
   приход по видам добычи × сезон, еда жителям (зимой ×1.5), серебро дружине, дрова зимой, потолок складов, голод, рост населения.
   Раньше считался целый сезон одним куском: приход и расход «слипались», склад не мог ни переполниться, ни опустеть посреди сезона,
   а один плохой сезон давал сразу кучу смертей. Шаг в сутки ближе к игре: еда кончается тогда, когда кончается.
   ===================================================================== */
export interface SimOut {
  gain: ResBag; spend: ResBag; wasted: ResBag;
  births: number; deaths: number;
  /** из умерших — воины, по видам (остальные — крестьяне): голод не щадит и дружину */
  lostArmy: Record<string, number>;
  /** сколько природного ресурса взято с земель */
  taken: Record<NatRes, number>;
  starved: boolean; cold: boolean;
}
const newOut = (): SimOut => ({ gain: zeroBag(), spend: zeroBag(), wasted: zeroBag(), births: 0, deaths: 0, lostArmy: {}, taken: { wood: 0, stone: 0, iron: 0 }, starved: false, cold: false });
/** шаг расчёта, с: одни игровые сутки */
export const SIM_STEP = DAY_LEN;
/** в игре голодающий умирает раз в 14 секунд (game.econTick: starveT) */
const STARVE_SECS = 14;
/** в игре новый житель рождается раз в 26 секунд (при множителе роста 1) */
const GROW_SECS = 26;

/** Переживёт ли деревня ближайший год, если в ней станет на extra жителей больше (рост выключен, чтобы не уйти в рекурсию).
 *  Это и есть условие рождения: летом родился — зимой умер никто не должен. Учитывает потолок складов, зиму, дрова и серебро для дружины. */
function survivesYear(v: VState, t: number, extra: number): boolean {
  const w = cloneState(v); w.pop += extra; w.housing = Math.max(w.housing, w.pop);
  if (w.eco) { w.eco.growth = false; w.eco.eatHead *= 1.06; } // запас прочности 6 %: не растём «впритык» к нулю еды
  const o = simulate(w, t, t + YEAR_LEN);
  return !o.starved && o.deaths === 0;
}

/** Один шаг: secs секунд, начиная с момента календаря t (сезон 0 весна … 3 зима — по нему). Меняет v. */
function step(v: VState, t: number, secs: number, out: SimOut): void {
  const eco = v.eco; if (!eco || secs <= 0) return;
  const season = ((Math.floor(t / SEASON_LEN + 1e-9) % 4) + 4) % 4;
  const heads = v.pop, soldiers = Math.min(heads, armyTotal(v.army)), villagers = Math.max(0, heads - soldiers);
  const carry = (v.carry ??= { starve: 0, grow: 0, sk: 0 });
  const eatRate = eco.eatHead * seasonMulOf('eat', season);   // еды на одного жителя в секунду
  const eatChunk = eatRate * secs;                              // … за этот шаг
  const pos = zeroBag(), neg = zeroBag();
  for (const r of RES_LIST) {
    for (const k of KINDS) {
      const x = eco.inc[r.id]?.[k] ?? 0; if (!x) continue;
      const q = x * kindMul(k, season) * secs;
      if (q >= 0) pos[r.id] += q; else neg[r.id] -= q;
    }
  }
  // без крестьян работать некому: деревня, где остались одни воины (или никого), ничего не добывает
  if (villagers <= 0) for (const r of RES_LIST) pos[r.id] = 0;
  // природные запасы: нельзя добыть больше, чем осталось на землях
  for (const n of NAT_RES) {
    const left = Math.max(0, eco.reserve[n] ?? 0);
    if (pos[n] > left) pos[n] = left;
    eco.reserve[n] = left - pos[n]; out.taken[n] += pos[n];
  }
  neg.food += eatChunk * heads;
  neg.silver += eco.silverSoldier * soldiers * secs;
  if (season === 3) neg.wood += eco.fireHead * heads * secs;
  let foodShort = 0;
  for (const r of RES_LIST) {
    const id = r.id, before = v.res[id], target = before + pos[id] - neg[id];
    const cap = Math.max(v.cap[id], 0);
    const end = Math.min(cap, Math.max(0, target));
    if (target < 0) { if (id === 'food') foodShort = -target; if (id === 'wood' && season === 3) out.cold = true; }
    if (target > cap) out.wasted[id] += target - Math.max(cap, before);
    v.res[id] = end;
    out.gain[id] += pos[id]; out.spend[id] += Math.min(neg[id], before + pos[id]);
  }
  // голод: в игре при нуле еды раз в 14 с умирает один житель — любой: крестьянин или воин, и даже последний (деревня может сгинуть целиком).
  // Здесь — столько, сколько нужно, чтобы остальным хватило (каждый ушедший «экономит» половину шага еды), но не больше, чем успело бы умереть за этот шаг, и не больше 40 % людей
  let starving = false;
  if (heads > 0 && foodShort > eatChunk * heads * 0.02 && eatChunk > 0) { // нехватка меньше 2 % суточной нормы — это округление, а не голод
    starving = true; out.starved = true;
    carry.starve += foodShort / (eatChunk * 0.5);
    const max = Math.min(heads, Math.ceil(heads * 0.4), Math.ceil(secs / STARVE_SECS));
    const want = Math.floor(carry.starve + 1e-9), dead = Math.min(max, want);
    if (dead > 0) {
      // кто умирает: поровну по долям (воинов столько же процентов, сколько их в деревне); крестьяне кончились — умирают воины
      let vl = villagers, sl = soldiers, killed = 0;
      for (let i = 0; i < dead && vl + sl > 0; i++) {
        carry.sk = (carry.sk ?? 0) + sl / (vl + sl);
        if (sl > 0 && (vl <= 0 || carry.sk >= 1 - 1e-9)) {
          sl--; carry.sk = Math.max(0, carry.sk - 1);
          const k = Object.keys(v.army).filter(x => v.army[x] > 0).sort((a, b) => v.army[b] - v.army[a])[0];
          if (k) { v.army[k]--; out.lostArmy[k] = (out.lostArmy[k] ?? 0) + 1; }
        } else vl--;
        killed++;
      }
      v.pop -= killed; out.deaths += killed;
    }
    carry.starve = Math.min(1, carry.starve - dead);
  } else carry.starve = 0;
  // рост населения: пока есть жильё, еда на складе и деревня кормит людей и в среднем за год
  if (eco.growth && !starving && v.pop < v.housing && v.res.food >= 15 && v.pop - armyTotal(v.army) > 0) { // родиться некому, если нет ни одного крестьянина
    carry.grow = Math.min(carry.grow + secs * seasonMulOf('grow', season) / GROW_SECS, 12);
    const byTime = Math.min(Math.floor(carry.grow), v.housing - v.pop);
    if (byTime > 0) {
      let born = 0;
      while (born < byTime && survivesYear(v, t + secs, born + 1)) born++;
      if (born > 0) { v.pop += born; out.births += born; carry.grow -= born; }
      else carry.grow = Math.min(carry.grow, 1);
    }
  }
}

/** Прожить отрезок календаря [from, to) секунд: по суткам, не пересекая границу сезона. Меняет v. */
export function simulate(v: VState, from: number, to: number): SimOut {
  const out = newOut();
  let t = from, guard = 0;
  while (t < to - 1e-6 && guard++ < 200000) {
    const end = Math.min(to, (Math.floor(t / SIM_STEP + 1e-9) + 1) * SIM_STEP); // шаги привязаны к сетке календаря: расчёт кусками = расчёт одним куском
    step(v, t, end - t, out);
    t = end;
  }
  return out;
}

/** Прогноз на ближайший год от момента fromClock (для окна выхода из деревни и окна деревни на карте) */
export function forecast(v0: VState, fromClock: number): Forecast {
  const known = !!v0.eco;
  const empty: Forecast = { gain: zeroBag(), spend: zeroBag(), delta: zeroBag(), wasted: zeroBag(), dpop: 0, lasts: {}, reserveYears: {}, reserve: { wood: 0, stone: 0, iron: 0 }, win: v0.eco?.win ?? 0, known, risks: [] };
  if (!v0.eco) return empty;
  // ровно тот же год, что проживёт «Конец года» на карте (endYear): те же шаги, тот же календарь — цифры сойдутся
  const v = cloneState(v0), before = cloneBag(v.res), pop0 = v.pop;
  const gain = zeroBag(), spend = zeroBag(), wasted = zeroBag(), risks: Forecast['risks'] = [];
  const to = fromClock + YEAR_LEN;
  for (let t = fromClock, guard = 0; t < to - 1e-6 && guard++ < 8;) {
    const idx = Math.floor(t / SEASON_LEN + 1e-9), end = Math.min(to, (idx + 1) * SEASON_LEN), season = ((idx % 4) + 4) % 4;
    const o = simulate(v, t, end);
    for (const r of RES_LIST) { gain[r.id] += o.gain[r.id]; spend[r.id] += o.spend[r.id]; wasted[r.id] += o.wasted[r.id]; }
    if (o.starved) risks.push({ kind: 'food', season, deaths: o.deaths });
    if (o.cold) risks.push({ kind: 'cold', season, deaths: 0 });
    t = end;
  }
  const delta = zeroBag(); for (const r of RES_LIST) delta[r.id] = v.res[r.id] - before[r.id];
  // на сколько хватит: идём сезон за сезоном до 40 лет; считаем и «провалы» внутри года (зимой еда кончилась, летом снова набралась)
  const lasts: Partial<Record<Res, number>> = {};
  const w = cloneState(v0), t0 = fromClock;
  for (let i = 0; i < 160; i++) {
    simulate(w, t0 + i * SEASON_LEN, t0 + (i + 1) * SEASON_LEN);
    for (const r of RES_LIST) if (lasts[r.id] === undefined && v0.res[r.id] > 1 && w.res[r.id] <= 0.5 && (spend[r.id] > 0.5 || delta[r.id] < 0)) lasts[r.id] = (i + 1) / 4;
  }
  // природные запасы земель при текущей добыче (без ограничения запасом, иначе всегда «бесконечно»)
  const reserveYears: Partial<Record<NatRes, number>> = {};
  for (const n of NAT_RES) {
    let yearly = 0;
    for (let s = 0; s < 4; s++) for (const k of KINDS) { const x = v0.eco.inc[n]?.[k] ?? 0; if (x > 0) yearly += x * kindMul(k, s) * SEASON_LEN; }
    if (yearly > 0.5) reserveYears[n] = (v0.eco.reserve[n] ?? 0) / yearly;
  }
  return { gain, spend, delta, wasted, dpop: v.pop - pop0, lasts, reserveYears, reserve: { ...v0.eco.reserve }, win: v0.eco.win, known, risks };
}

/* =====================================================================
   ОБРЕЧЕНА ЛИ ДЕРЕВНЯ: хватит ли жителям еды, чтобы дожить до выздоровления
   ===================================================================== */
export interface Outlook {
  /** без помощи извне почти все крестьяне вымрут раньше, чем хозяйство оправится (новые не придут: родиться без еды некому) */
  doomed: boolean;
  /** наименьшее число крестьян за горизонт расчёта (расчёт может убить и последнего: «0» значит «вымерли все») */
  minVillagers: number;
  deaths: number;
  /** в течение ближайшего года еда кончалась (голод) */
  starvedYear: boolean;
  /** как изменится запас еды ровно через год */
  foodYear: number;
  known: boolean;
}
/** Живём дальше по снимку экономики (как в forecast), но смотрим не на таблицу, а на людей: сколько крестьян останется в худшую минуту.
 *  Горизонт — два года: хватает, чтобы увидеть и зиму, и следующую весну, когда уже можно оправиться. */
export function outlook(v0: VState, fromClock: number, years = 2): Outlook {
  if (!v0.eco) return { doomed: false, minVillagers: Math.max(0, v0.pop - armyTotal(v0.army)), deaths: 0, starvedYear: false, foodYear: 0, known: false };
  const w = cloneState(v0);
  const villagersOf = (x: VState) => Math.max(0, x.pop - Math.min(x.pop, armyTotal(x.army)));
  const start = villagersOf(w), food0 = w.res.food, to = fromClock + years * YEAR_LEN, y1 = fromClock + YEAR_LEN;
  let minV = start, deaths = 0, starvedYear = false, foodYear = 0, gotYear = false;
  for (let t = fromClock, guard = 0; t < to - 1e-6 && guard++ < 40;) {
    const idx = Math.floor(t / SEASON_LEN + 1e-9);
    let end = Math.min(to, (idx + 1) * SEASON_LEN); if (t < y1 - 1e-6) end = Math.min(end, y1);
    const o = simulate(w, t, end);
    deaths += o.deaths; if (t < y1 - 1e-6 && o.starved) starvedYear = true;
    minV = Math.min(minV, villagersOf(w));
    t = end;
    if (!gotYear && t >= y1 - 1e-6) { gotYear = true; foodYear = w.res.food - food0; }
  }
  const doomed = start >= 2 && deaths > 0 && minV <= Math.max(1, Math.floor(start * 0.2));
  return { doomed, minVillagers: minV, deaths, starvedYear, foodYear, known: true };
}

/* =====================================================================
   ДОКУМЕНТ ДЕРЕВНИ: сводка + сохранение. Изменения воинов и жителей пишутся прямо в сохранение,
   чтобы при входе в деревню там стояли те самые солдаты.
   ===================================================================== */
interface Doc { sid: Sid; meta: SaveMeta; save: any | null; v: VState; dirty: boolean }

function openDoc(sid: Sid): Doc | null {
  const meta = readMeta(sid); if (!meta) return null;
  return { sid, meta, save: readSave<any>(sid), v: stateFromMeta(sid, meta), dirty: false };
}
function closeDoc(d: Doc): void {
  const m = d.meta, v = d.v;
  m.res = Object.fromEntries(RES_LIST.map(r => [r.id, Math.round(v.res[r.id])]));
  m.pop = v.pop; m.army = armyTotal(v.army); m.armyBy = { ...v.army }; m.housing = v.housing;
  if (v.eco) m.eco = v.eco;
  // meta и тело пишутся одной операцией через общее хранилище (двойной буфер, указатель последним); тело — только если оно было прочитано
  const json = d.save ? (() => { d.save.res = { ...d.save.res, ...m.res }; try { return JSON.stringify(d.save); } catch (e) { console.warn('world save failed', e); return null; } })() : null;
  void commitSave(d.sid, m, json).then(r => { if (!r.ok) console.warn('world save failed', r.error); });
}

const rnd = () => Math.random();
function nextUid(save: any): number {
  let mx = save.uid || 1; for (const u of save.units ?? []) mx = Math.max(mx, u.id + 1); for (const b of save.buildings ?? []) mx = Math.max(mx, b.id + 1);
  return mx;
}
function townhallPos(save: any): { x: number; z: number } {
  const t = (save.buildings ?? []).find((b: any) => b.type === 'townhall');
  return t ? { x: t.cx * 2 + 4, z: t.cz * 2 + 4 } : { x: 40, z: 62 };
}
const isSoldierSave = (u: any) => u.team === 'player' && u.kind !== 'villager';
/** крестьяне в обозе: отдельный «вид» в составе (troops.villager); в дружину они не входят и жильё занимают так же, как воины */
export const PEASANT = 'villager';
/** убрать из сохранения n воинов (или крестьян) вида kind; вернуть их сохранения. Крестьян берём сначала свободных, потом занятых работой */
function takeSoldiers(d: Doc, kind: string, n: number): unknown[] {
  if (!d.save) return [];
  const units: any[] = d.save.units;
  const cand: number[] = [];
  for (let i = units.length - 1; i >= 0; i--) {
    const u = units[i];
    if (kind === PEASANT ? (u.team === 'player' && u.kind === PEASANT) : (isSoldierSave(u) && u.kind === kind)) cand.push(i);
  }
  if (kind === PEASANT) cand.sort((a, b) => (units[a].prof === 'free' ? 0 : 1) - (units[b].prof === 'free' ? 0 : 1));
  const idx = cand.slice(0, Math.max(0, n));
  const out = idx.map(i => units[i]);
  const gone = new Set(idx);
  d.save.units = units.filter((_, i) => !gone.has(i));
  return out;
}
/** поставить воинов у градницы */
function placeSoldiers(d: Doc, data: unknown[]): void {
  if (!d.save) return;
  let id = nextUid(d.save); const th = townhallPos(d.save);
  data.forEach((raw, i) => {
    const u = JSON.parse(JSON.stringify(raw)); const a = i * 2.4 + rnd(), r = 6 + (i % 4) * 1.4;
    const x = th.x + Math.cos(a) * r, z = th.z + 5 + Math.sin(a) * r;
    Object.assign(u, { id: id++, x, z, path: [], pi: 0, order: { type: 'none' }, target: null, job: null, cd: 0, ws: 'seek', wt: 0, carry: null, site: null, home: { x, z }, wanderT: 0, state: 'idle', provoked: null, fleeT: 0, lastHit: 99, flags: {}, hp: u.maxHp ?? u.hp });
    if (u.kind === PEASANT) u.prof = 'free'; // пришёл крестьянин: прежней работы у него здесь нет
    d.save.units.push(u);
  });
  d.save.uid = id;
}
function addVillagers(d: Doc, n: number): void {
  if (!d.save || n <= 0) return;
  const tpl = d.save.units.find((u: any) => u.team === 'player' && u.kind === 'villager'); if (!tpl) return;
  const data: unknown[] = []; for (let i = 0; i < n; i++) { const c = JSON.parse(JSON.stringify(tpl)); c.prof = 'free'; c.seed = Math.floor(rnd() * 1000); c.female = rnd() < 0.5; c.hp = c.maxHp; data.push(c); }
  placeSoldiers(d, data); // та же раскладка: у градницы, без приказов
}
function killVillagers(d: Doc, n: number): void {
  if (!d.save || n <= 0) return;
  const units: any[] = d.save.units; const vs = units.map((u, i) => ({ u, i })).filter(x => x.u.team === 'player' && x.u.kind === 'villager');
  vs.sort((a, b) => (a.u.prof === 'free' ? 0 : 1) - (b.u.prof === 'free' ? 0 : 1));
  const kill = new Set(vs.slice(0, Math.min(n, vs.length)).map(x => x.i)); // голод не щадит и последнего: деревня может сгинуть целиком
  d.save.units = units.filter((_, i) => !kill.has(i));
}
/** воины, умершие от голода: убрать из сохранения по видам */
function killSoldiers(d: Doc, lost: Record<string, number>): void {
  if (!d.save) return;
  for (const k in lost) { const n = lost[k]; if (n > 0) takeSoldiers(d, k, n); }
}
/** деревня опустела: в ней не осталось ни крестьян, ни воинов */
export const isExtinct = (v: { pop: number }) => v.pop <= 0;

/* =====================================================================
   КАРТА: названия, тропы, маршруты
   ===================================================================== */
export function villageName(sid: Sid): string {
  const m = readMap();
  return (sid === 's1' ? m.s1Name ?? _t('Первый Град') : sid === 's3' ? CLIFFS_NAME() : m.s2Name ?? _t('Град у рощи'));
}
export const neighbors = (sid: Sid): Sid[] => LINKS.flatMap(([a, b]) => (a === sid ? [b] : b === sid ? [a] : []));
/** МНОГО-ДЕРЕВЕНЬ: кратчайший путь по тропам (поиск в ширину); null — дороги нет */
export function findPath(from: Sid, to: Sid): Sid[] | null {
  if (from === to) return [from];
  const prev = new Map<Sid, Sid | null>([[from, null]]); const q: Sid[] = [from];
  while (q.length) {
    const cur = q.shift()!;
    for (const n of neighbors(cur)) {
      if (prev.has(n)) continue; prev.set(n, cur);
      if (n === to) { const path: Sid[] = [to]; let c: Sid | null = cur; while (c) { path.unshift(c); c = prev.get(c) ?? null; } return path; }
      q.push(n);
    }
  }
  return null;
}
/** Состояние деревни sid на момент now календаря: по сводке сохранения плюс расчёт до now (ничего не записывается). Нужно окну «Дипломатия»: показать, что у соседей есть сейчас. */
export function projectVillage(sid: Sid, now: number): VState | null {
  const v0 = readVState(sid); if (!v0) return null;
  const v = cloneState(v0), map = readMap(), from = map.asOf[sid] ?? map.clock;
  if (now > from + 1e-6) simulate(v, from, now);
  return v;
}
/** Снять ресурсы со склада деревни sid (запись идёт в её сохранение). Возвращает, сколько реально снято. */
export function withdrawFrom(sid: Sid, res: Partial<Record<Res, number>>): Partial<Record<Res, number>> {
  const d = openDoc(sid); if (!d) return {};
  const took: Partial<Record<Res, number>> = {};
  for (const r of RES_LIST) { const n = res[r.id] ?? 0; if (n <= 0) continue; const t = Math.min(n, Math.floor(d.v.res[r.id])); if (t > 0) { d.v.res[r.id] -= t; took[r.id] = t; } }
  d.dirty = true; closeDoc(d); return took;
}
/** В деревне больше нет камня: склад пуст, россыпи на землях выработаны (запись идёт в сохранение деревни). Возвращает, сколько камня было на складе. */
export function wipeStone(sid: Sid): number {
  const d = openDoc(sid); if (!d) return 0;
  const had = Math.floor(d.v.res.stone); d.v.res.stone = 0;
  if (d.v.eco) { d.v.eco.reserve.stone = 0; for (const k of KINDS) if (d.v.eco.inc.stone) d.v.eco.inc.stone[k] = 0; }
  if (d.save) d.save.nodes = Array.from({ length: 24 }, (_, i) => [i + 1, 0]); // все каменные россыпи (и неведомые номера) — пусты
  d.dirty = true; closeDoc(d); return had;
}
/** Положить ресурсы на склад деревни sid (что не влезло — пропало) */
export function depositTo(sid: Sid, res: Partial<Record<Res, number>>): void {
  const d = openDoc(sid); if (!d) return;
  giveBack(d, { res, units: {} }); closeDoc(d);
}

/** деревни, которые сейчас можно считать: основаны (есть сводка сохранения) */
export const activeVillages = (): Sid[] => SETTLEMENTS.filter(s => !!readMeta(s));

/* ---------- что уже зарезервировано обозами ---------- */
export function pendingFor(map: MapState, sid: Sid) {
  const outRes = zeroBag(), inRes = zeroBag(); const outTroops: Record<string, number> = {}; let inTroops = 0;
  for (const c of map.convoys) {
    if (c.from === sid && !c.loaded) { for (const r of RES_LIST) outRes[r.id] += c.res[r.id] ?? 0; for (const k in c.troops) outTroops[k] = (outTroops[k] ?? 0) + c.troops[k]; }
    if (c.to === sid) { for (const r of RES_LIST) inRes[r.id] += c.res[r.id] ?? 0; for (const k in c.troops) inTroops += c.troops[k]; }
  }
  return { outRes, inRes, outTroops, inTroops };
}

export interface VillageView {
  sid: Sid; name: string; v: VState; forecast: Forecast;
  /** без чужой помощи все крестьяне умрут от голода раньше, чем деревня оправится (см. outlook) */
  doom: boolean;
  /** сколько можно отдать (запас минус уже запланированное) и сколько ещё поместится (вместимость минус то, что едет) */
  give: ResBag; room: ResBag; giveTroops: Record<string, number>; roomPeople: number;
  heads: number; villagers: number;
  /** вся деревня сгинула: ни крестьян, ни воинов — восстановить её можно, только прислав людей из соседних деревень */
  extinct: boolean;
}
export function viewVillage(sid: Sid, map = readMap()): VillageView | null {
  const v = readVState(sid); if (!v) return null;
  const p = pendingFor(map, sid), give = zeroBag(), room = zeroBag();
  for (const r of RES_LIST) { give[r.id] = Math.max(0, Math.floor(v.res[r.id] - p.outRes[r.id])); room[r.id] = Math.max(0, Math.floor(v.cap[r.id] - v.res[r.id] - p.inRes[r.id])); }
  const army = armyTotal(v.army), villagers = Math.max(0, v.pop - army);
  // крестьяне идут первой строкой; в граде всегда остаётся хотя бы один крестьянин
  const giveTroops: Record<string, number> = { [PEASANT]: Math.max(0, villagers - 1 - (p.outTroops[PEASANT] ?? 0)) };
  for (const k in v.army) if (k !== PEASANT) giveTroops[k] = Math.max(0, v.army[k] - (p.outTroops[k] ?? 0));
  return { sid, name: villageName(sid), v, forecast: forecast(v, map.clock), doom: outlook(v, map.clock).doomed, give, room, giveTroops, roomPeople: Math.max(0, v.housing - v.pop - p.inTroops), heads: v.pop, villagers, extinct: isExtinct(v) };
}

/* =====================================================================
   ПРИКАЗЫ: обоз и дружина
   ===================================================================== */
export type PlanInput = { from: Sid; to: Sid; res: Partial<Record<Res, number>>; troops: Record<string, number> };
export function planConvoy(inp: PlanInput): { ok: true; convoy: Convoy } | { ok: false; error: string } {
  const map = readMap();
  if (inp.from === inp.to) return { ok: false, error: _t('Выберите другую деревню.') };
  const res: Partial<Record<Res, number>> = {}, troops: Record<string, number> = {};
  for (const r of RES_LIST) { const n = Math.floor(inp.res[r.id] ?? 0); if (n > 0) res[r.id] = n; }
  for (const k in inp.troops) { const n = Math.floor(inp.troops[k] ?? 0); if (n > 0) troops[k] = n; }
  const nTroops = Object.values(troops).reduce((a, b) => a + b, 0);
  if (!Object.keys(res).length && !nTroops) return { ok: false, error: _t('Выберите, что отправить: ресурсы, крестьян или воинов.') };
  const path = findPath(inp.from, inp.to);
  if (!path) return { ok: false, error: _t('Между этими деревнями нет тропы.') };
  const a = viewVillage(inp.from, map), b = viewVillage(inp.to, map);
  if (!a || !b) return { ok: false, error: _t('Деревня ещё не основана.') };
  for (const r of RES_LIST) {
    const n = res[r.id] ?? 0; if (!n) continue;
    if (n > a.give[r.id]) return { ok: false, error: _t('В «{0}» не хватает ресурса «{1}»: свободно {2}.', a.name, r.name, a.give[r.id]) };
    if (n > b.room[r.id]) return { ok: false, error: _t('В «{0}» не хватит места на складе: «{1}» — можно принять не больше {2}.', b.name, r.name, b.room[r.id]) };
  }
  for (const k in troops) if (troops[k] > (a.giveTroops[k] ?? 0)) return { ok: false, error: _t('В «{0}» нет столько людей: {1} — доступно {2}.', a.name, unitName(k), a.giveTroops[k] ?? 0) };
  if (nTroops > b.roomPeople) return { ok: false, error: _t('В «{0}» негде расселить людей (свободного жилья: {1}) — отправка невозможна.', b.name, b.roomPeople) };
  const convoy: Convoy = { id: map.nextId, from: inp.from, to: inp.to, path, leg: 0, loaded: false, res, troops, units: {}, year: yearOf(map.clock) };
  writeMap({ convoys: [...map.convoys, convoy], nextId: map.nextId + 1 });
  return { ok: true, convoy };
}
/* ---------- очередь поставок: что, откуда и куда приедет ---------- */
export interface QueueItem {
  c: Convoy;
  /** сколько «Концов года» осталось до прибытия (1 — приедет в течение ближайшего года) */
  yearsLeft: number;
  thisYear: boolean;
  /** сколько секунд календаря осталось до прибытия (если обоз уже в пути) */
  left?: number;
}
/** число отрезков пути (1 отрезок = 1 год дороги) */
export const hopsOf = (c: Pick<Convoy, 'path'>) => Math.max(1, c.path.length - 1);
/** Момент прибытия обоза (календарь мира, с). У обоза из старого сохранения момента нет — считаем по прежнему правилу: по году на отрезок от нынешнего календаря. */
export function etaOf(c: Convoy, map: MapState): number | undefined {
  if (c.eta !== undefined) return c.eta;
  if (c.loaded) return map.clock + Math.max(1, hopsOf(c) - c.leg) * YEAR_LEN;
  return undefined;
}
/** сколько секунд календаря осталось ехать (undefined — обоз ещё не выехал) */
export function etaLeft(c: Convoy, now: number, map: MapState = readMap()): number | undefined {
  const eta = etaOf(c, map); return eta === undefined ? undefined : Math.max(0, eta - now);
}
/** Все запланированные и идущие обозы / дружины: сначала те, что приедут раньше, потом те, что ещё в дороге */
export function deliveryQueue(map: MapState = readMap()): QueueItem[] {
  return map.convoys
    .map(c => {
      const left = etaLeft(c, map.clock, map);
      const yearsLeft = left !== undefined ? Math.max(1, Math.ceil(left / YEAR_LEN - 1e-6)) : Math.max(1, hopsOf(c) - c.leg);
      return { c, yearsLeft, thisYear: yearsLeft <= 1, left };
    })
    .sort((a, b) => (a.left ?? a.yearsLeft * YEAR_LEN) - (b.left ?? b.yearsLeft * YEAR_LEN) || a.c.id - b.c.id);
}
/** сколько всего ресурсов и воинов везёт обоз (для строки очереди) */
export const convoyLoad = (c: Pick<Convoy, 'res' | 'troops'>) => ({
  res: RES_LIST.reduce((n, r) => n + (c.res[r.id] ?? 0), 0),
  troops: Object.values(c.troops).reduce((n, k) => n + k, 0),
});

/** Сколько можно отправить за один приказ: не больше запаса в отправляющем граде (за вычетом уже запланированного) и не больше свободного места в принимающем */
export function sendLimits(from: Sid, to: Sid, map: MapState = readMap()): { res: ResBag; troops: Record<string, number>; people: number } | null {
  const a = viewVillage(from, map), b = viewVillage(to, map); if (!a || !b) return null;
  const res = zeroBag(); for (const r of RES_LIST) res[r.id] = Math.max(0, Math.min(a.give[r.id], b.room[r.id]));
  return { res, troops: { ...a.giveTroops }, people: b.roomPeople };
}

export function cancelConvoy(id: number): void {
  const map = readMap(); writeMap({ convoys: map.convoys.filter(c => !(c.id === id && !c.loaded)) });
}

/* =====================================================================
   КОНЕЦ ГОДА
   ===================================================================== */
/** Какую деревню просим о помощи: пока — ту, где раньше всего кончится еда; иначе ту, где игрок был последним. МНОГО-ДЕРЕВЕНЬ: сюда придут настоящие события. */
function pickHelpSid(map: MapState): Sid {
  let best: Sid | null = null, bestY = Infinity;
  for (const sid of activeVillages()) { const v = readVState(sid); if (!v) continue; const y = forecast(v, map.clock).lasts.food ?? Infinity; if (y < bestY) { bestY = y; best = sid; } }
  return best ?? map.current ?? SETTLEMENTS[0];
}

/** Догнать деревни до момента toClock (все, кроме except). Складывает результаты в docs; возвращает изменения. */
function advanceDocs(docs: Doc[], map: MapState, fromOf: (sid: Sid) => number, toClock: number, deplete: MapState['deplete']): Map<Sid, { sim: SimOut; before: VillageSnap }> {
  const res = new Map<Sid, { sim: SimOut; before: VillageSnap }>();
  for (const d of docs) {
    const from = fromOf(d.sid); if (from >= toClock - 1e-6) continue;
    const before = snapOf(d.v), sim = simulate(d.v, from, toClock);
    if (sim.births) addVillagers(d, sim.births);
    if (sim.deaths) { const sold = Object.values(sim.lostArmy).reduce((a, b) => a + b, 0); killSoldiers(d, sim.lostArmy); killVillagers(d, sim.deaths - sold); }
    const dep = (deplete[d.sid] ??= {});
    for (const n of NAT_RES) if (sim.taken[n] > 0) dep[n] = (dep[n] ?? 0) + sim.taken[n];
    d.dirty = true; res.set(d.sid, { sim, before });
  }
  void map;
  return res;
}

const notesOf = (sim: SimOut, d: VState): string[] => {
  const n: string[] = [];
  if (d.pop <= 0 && sim.deaths > 0) n.push(_t('Вся деревня сгинула! Чтобы её восстановить, пришлите крестьян из соседних деревень.'));
  if (sim.starved) n.push(sim.deaths ? _t('Голод: умерло жителей — {0}.', sim.deaths) : _t('Еды в обрез: жители голодают.'));
  if (sim.cold) n.push(_t('Зимой не хватило дров — люди мёрзли.'));
  const lost = RES_LIST.filter(r => sim.wasted[r.id] > 1).map(r => `${r.name} ${Math.round(sim.wasted[r.id])}`);
  if (lost.length) n.push(_t('Склады переполнены, пропало: {0}.', lost.join(', ')));
  if (sim.births) n.push(_t('Родилось жителей: {0}.', sim.births));
  for (const nr of NAT_RES) if (d.eco && d.eco.reserve[nr] <= 0.5 && sim.taken[nr] > 0) n.push(_t('{0} на землях деревни истощены.', nr === 'wood' ? _t('Лес') : nr === 'stone' ? _t('Каменные жилы') : _t('Рудные жилы')));
  return n;
};

/* =====================================================================
   ХРОНОЛОГИЯ: обозы едут по календарю, а не «по концам года»

   У каждого обоза есть момент выезда (departAt) и момент прибытия (eta = выезд + год на каждый отрезок пути). Когда проматывается время (год на карте или
   «пока вас не было» после выхода из города), мы идём по событиям в порядке времени: деревня живёт до момента события, потом событие (обоз уехал / обоз приехал),
   потом снова живёт. Поэтому:
     • груз, который был в пути, до прибытия НЕ тратится: расход «до поставки» считается без него;
     • если обоз доехал за два сезона до конца года, то оставшиеся два сезона деревня живёт уже с привезённым грузом (и тратит его);
     • отчёт хранит каждый отрезок отдельно (VillageDelta.segs): «что потрачено до поставки → поставка → что потрачено после».
   ===================================================================== */
const evZero = () => ({ gain: zeroBag(), spend: zeroBag(), wasted: zeroBag(), births: 0, deaths: 0 });
const mergeOut = (a: SimOut, b: SimOut): void => {
  for (const r of RES_LIST) { a.gain[r.id] += b.gain[r.id]; a.spend[r.id] += b.spend[r.id]; a.wasted[r.id] += b.wasted[r.id]; }
  a.births += b.births; a.deaths += b.deaths; a.starved ||= b.starved; a.cold ||= b.cold;
  for (const k in b.lostArmy) a.lostArmy[k] = (a.lostArmy[k] ?? 0) + b.lostArmy[k];
  for (const n of NAT_RES) a.taken[n] += b.taken[n];
};

interface Run {
  map: MapState; docs: Doc[]; byId: Map<Sid, Doc>;
  /** до какого момента календаря рассчитана каждая деревня */
  cur: Map<Sid, number>;
  sims: Map<Sid, SimOut>; segs: Map<Sid, VillageSeg[]>;
  deplete: MapState['deplete']; arrivals: NonNullable<MapState['arrivals']>;
  moves: MoveRep[]; notes: string[];
  /** обозы, которые остались (в пути или ждут своего города) */
  keep: Convoy[];
}
const newRun = (map: MapState, docs: Doc[], startOf: (sid: Sid) => number): Run => ({
  map, docs, byId: new Map(docs.map(d => [d.sid, d] as const)), cur: new Map(docs.map(d => [d.sid, startOf(d.sid)] as const)),
  sims: new Map(), segs: new Map(docs.map(d => [d.sid, [] as VillageSeg[]] as const)),
  deplete: JSON.parse(JSON.stringify(map.deplete ?? {})), arrivals: JSON.parse(JSON.stringify(map.arrivals ?? {})), moves: [], notes: [], keep: [],
});

/** прожить деревню d до момента t календаря: отрезок «жизни» в хронологии */
function liveTo(run: Run, d: Doc, t: number): void {
  const from = run.cur.get(d.sid) ?? t; if (t <= from + 1e-6) return;
  const before = snapOf(d.v), sim = simulate(d.v, from, t);
  if (sim.births) addVillagers(d, sim.births);
  if (sim.deaths) { const sold = Object.values(sim.lostArmy).reduce((a, b) => a + b, 0); killSoldiers(d, sim.lostArmy); killVillagers(d, sim.deaths - sold); }
  const dep = (run.deplete[d.sid] ??= {});
  for (const n of NAT_RES) if (sim.taken[n] > 0) dep[n] = (dep[n] ?? 0) + sim.taken[n];
  d.dirty = true; run.cur.set(d.sid, t);
  const acc = run.sims.get(d.sid) ?? newOut(); mergeOut(acc, sim); run.sims.set(d.sid, acc);
  run.segs.get(d.sid)!.push({ kind: 'life', from, to: t, before, after: snapOf(d.v), gain: sim.gain, spend: sim.spend, wasted: sim.wasted, births: sim.births, deaths: sim.deaths });
}

/** выезд назначенного обоза: погрузка в момент t (берём, сколько есть) */
function pickupAt(run: Run, c: Convoy, t: number): boolean {
  const src = run.byId.get(c.from);
  if (!src) { run.notes.push(_t('Обоз не вышел: деревня-отправитель недоступна.')); return false; }
  liveTo(run, src, t);
  const b0 = snapOf(src.v);
  const load: Partial<Record<Res, number>> = {};
  for (const r of RES_LIST) { const want = c.res[r.id] ?? 0; if (!want) continue; const got = Math.min(want, Math.floor(src.v.res[r.id])); if (got > 0) { load[r.id] = got; src.v.res[r.id] -= got; } if (got < want) run.notes.push(_t('Обозу не хватило: «{0}» ({1}) — взято {2} из {3}.', resName(r.id), villageName(c.from), got, want)); }
  const troops: Record<string, number> = {}, units: Record<string, unknown[]> = {};
  for (const k in c.troops) {
    const have = k === PEASANT ? Math.max(0, src.v.pop - armyTotal(src.v.army) - 1) : (src.v.army[k] ?? 0); // крестьян оставляем хотя бы одного
    const got = takeSoldiers(src, k, Math.min(c.troops[k], have));
    if (got.length) { troops[k] = got.length; units[k] = got; if (k !== PEASANT) src.v.army[k] = (src.v.army[k] ?? 0) - got.length; src.v.pop -= got.length; }
  }
  c.res = load; c.troops = troops; c.units = units; c.loaded = true; c.pickup = false; src.dirty = true;
  if (!Object.keys(load).length && !Object.keys(troops).length) { run.notes.push(_t('Обоз ушёл пустым и вернулся — отменён.')); return false; }
  run.segs.get(src.sid)!.push({ ...evZero(), kind: 'depart', from: t, to: t, before: b0, after: snapOf(src.v), other: c.to, res: { ...load }, troops: { ...troops } });
  return true;
}

/** Что сделать после доставки груза (одинаково для карты и для игры): серебро соседнему граду — задача первого города */
export function afterDelivery(c: Pick<Convoy, 'to'>, got: Partial<Record<Res, number>>, at: number): void {
  if (c.to === 's1' && (got.stone ?? 0) > 0) {
    const m1 = readMap(), st = (m1.stoneSent ?? 0) + (got.stone ?? 0);
    writeMap(st >= STONE_GOAL && !m1.stoneDone ? { stoneSent: st, stoneDone: true } : { stoneSent: st });
  }
  if (c.to === 's2' && (got.silver ?? 0) > 0) {
    const m0 = readMap(), sent = (m0.silverSent ?? 0) + (got.silver ?? 0);
    const done = !m0.helped && sent >= SILVER_AID;
    writeMap(done ? { silverSent: sent, helped: true, helpTalk: true } : { silverSent: sent });
    if (done) closeJournal('helpNeighbors:s1', _t('Серебро доставлено'), yearOf(at)); // задание «отправить серебро соседям» уходит в архив дневника
  }
}

/** приезд обоза в момент t: деревня сначала доживает до этого момента без груза, потом принимает его. false — город назначения сейчас недоступен (обоз остаётся) */
function arriveAt(run: Run, c: Convoy, t: number, withMove: boolean): boolean {
  const dst = run.byId.get(c.to), home = run.byId.get(c.from);
  const hops = hopsOf(c);
  const mv: MoveRep = { id: c.id, from: c.from, to: c.to, path: c.path, hopFrom: c.path[Math.max(0, hops - 1)], hopTo: c.path[hops], res: { ...c.res }, troops: { ...c.troops }, arrived: true, at: t };
  if (!dst) return false; // город назначения сейчас недоступен (например, игрок в нём: игра сама примет груз) — обоз ждёт
  liveTo(run, dst, t);
  const b0 = snapOf(dst.v);
  const left = deliver(dst, c);
  const got: Arrival = { from: c.from, res: {}, troops: {} };
  for (const r of RES_LIST) { const n = (c.res[r.id] ?? 0) - (left.res[r.id] ?? 0); if (n > 0) got.res[r.id] = n; }
  for (const k in c.troops) { const n = c.troops[k] - (left.units[k]?.length ?? 0); if (n > 0) got.troops[k] = n; }
  if (Object.keys(got.res).length || Object.keys(got.troops).length) (run.arrivals[c.to] ??= []).push(got);
  afterDelivery(c, got.res, t);
  if (left.note) mv.note = left.note;
  if (home && (Object.keys(left.res).length || Object.keys(left.units).length)) { liveTo(run, home, t); giveBack(home, { res: left.res, units: left.units }); }
  dst.dirty = true;
  run.segs.get(dst.sid)!.push({ ...evZero(), kind: 'arrive', from: t, to: t, before: b0, after: snapOf(dst.v), other: c.from, res: got.res, troops: got.troops, note: left.note });
  if (withMove) run.moves.push(mv);
  return true;
}

/** Пройти хронологию до момента toClock: события обозов по порядку, потом все деревни доживают до конца. incl — какие обозы показывать в списке движений. */
function runTimeline(run: Run, toClock: number, inFlight: boolean): void {
  const map = run.map;
  const convoys = map.convoys.map(c => ({ ...c, res: { ...c.res }, troops: { ...c.troops } }));
  type Ev = { t: number; k: 0 | 1; c: Convoy };
  const evs: Ev[] = [];
  for (const c of convoys) {
    if (c.pickup && c.departAt !== undefined) evs.push({ t: c.departAt, k: 0, c });
    if (c.loaded || c.pickup) { const eta = c.eta ?? etaOf(c, map); if (eta !== undefined && eta <= toClock + 1e-6) evs.push({ t: eta, k: 1, c }); }
  }
  evs.sort((a, b) => a.t - b.t || a.k - b.k || a.c.id - b.c.id);
  const dead = new Set<number>();
  const hopMove = (c: Convoy, ref: number, arrived: boolean, at?: number): MoveRep => {
    const hops = hopsOf(c), idx = arrived ? hops - 1 : Math.max(0, Math.min(hops - 1, Math.floor((ref - (c.departAt ?? ref)) / YEAR_LEN + 1e-6)));
    return { id: c.id, from: c.from, to: c.to, path: c.path, hopFrom: c.path[idx], hopTo: c.path[idx + 1], res: { ...c.res }, troops: { ...c.troops }, arrived, at };
  };
  for (const e of evs) {
    const c = e.c; if (dead.has(c.id)) continue;
    const floor = (sid: Sid) => run.cur.get(sid) ?? e.t;
    if (e.k === 0) {
      const t = Math.max(e.t, floor(c.from));
      if (!pickupAt(run, c, t)) dead.add(c.id);
    } else {
      const dst = run.byId.get(c.to); const t = Math.max(e.t, dst ? floor(c.to) : e.t);
      if (arriveAt(run, c, t, true)) dead.add(c.id);
    }
  }
  // остальные: в пути (или ждут)
  for (const c of convoys) {
    if (dead.has(c.id)) continue;
    if (c.loaded || c.pickup) {
      const hops = hopsOf(c);
      if (c.departAt !== undefined) c.leg = Math.max(0, Math.min(hops - 1, Math.floor((toClock - c.departAt) / YEAR_LEN + 1e-6)));
      if (inFlight && c.loaded) run.moves.push(hopMove(c, Math.max(toClock - YEAR_LEN, c.departAt ?? 0), false));
    }
    run.keep.push(c);
  }
  for (const d of run.docs) liveTo(run, d, toClock);
}

/** итог по деревне за период: суммы по «жизни», снимки до/после, хронология — если в периоде был обоз */
function deltaOf(run: Run, d: Doc, before: VillageSnap): VillageDelta {
  const s = run.sims.get(d.sid) ?? newOut(), sg = run.segs.get(d.sid) ?? [];
  const firstEv = sg.find(x => x.kind !== 'life');
  return { sid: d.sid, before, mid: firstEv ? firstEv.after : before, after: snapOf(d.v), gain: s.gain, spend: s.spend, wasted: s.wasted, births: s.births, deaths: s.deaths, notes: notesOf(s, d.v), segs: firstEv ? sg : undefined };
}

/** обозы из старого сохранения (без eta): фиксируем момент прибытия один раз, чтобы он не «уезжал» вместе с календарём */
function normalizeConvoys(map: MapState): void {
  for (const c of map.convoys) if (c.loaded && c.eta === undefined) { c.eta = map.clock + Math.max(1, hopsOf(c) - c.leg) * YEAR_LEN; c.departAt = c.eta - hopsOf(c) * YEAR_LEN; }
}

export function endYear(): { ok: true; report: WorldReport } | { ok: false; help: Sid } {
  const map = readMap();
  if (map.idle >= IDLE_LIMIT) { const help = pickHelpSid(map); writeMap({ help }); return { ok: false, help }; }
  /* Ровно год от нынешнего момента — столько же, сколько показывает прогноз в окне «Вернуться на карту?» (forecast). Раньше год обрывался на границе
     календарного года, то есть всегда посреди зимы: прогноз «за год +» (с летним урожаем) и итог «осень + зима» расходились, и град «внезапно» голодал. */
  const from = map.clock, to = from + YEAR_LEN;
  normalizeConvoys(map);
  const docs = SETTLEMENTS.map(openDoc).filter((d): d is Doc => !!d);
  const deplete: MapState['deplete'] = JSON.parse(JSON.stringify(map.deplete ?? {}));
  // 0. деревни, отставшие от календаря, подтягиваем (на всякий случай — обычно все равны)
  advanceDocs(docs, map, sid => map.asOf[sid] ?? from, from, deplete);
  const before = new Map(docs.map(d => [d.sid, snapOf(d.v)] as const));
  // 1. новые приказы «Передачи» выезжают прямо сейчас и доедут ровно через год на каждый отрезок пути
  for (const c of map.convoys) if (!c.loaded && !c.pickup) { c.pickup = true; c.departAt = from; c.eta = from + hopsOf(c) * YEAR_LEN; }
  const run = newRun(map, docs, () => from); run.deplete = deplete;
  // 2. год по событиям: деревни живут, обозы выезжают и доезжают в свой срок
  runTimeline(run, to, true);
  const villages = docs.map(d => deltaOf(run, d, before.get(d.sid)!));
  docs.forEach(closeDoc);
  const asOf: MapState['asOf'] = {}; for (const d of docs) asOf[d.sid] = to;
  writeMap({ clock: to, asOf, idle: map.idle + 1, convoys: run.keep, arrivals: run.arrivals, deplete: run.deplete, help: null });
  return { ok: true, report: { kind: 'year', fromClock: from, toClock: to, years: (to - from) / YEAR_LEN, villages, moves: run.moves, notes: run.notes } };
}
/** доставка в деревню: что поместилось — принято, остальное возвращается */
function deliver(dst: Doc, c: Convoy): { res: Partial<Record<Res, number>>; units: Record<string, unknown[]>; note?: string } {
  const left: Partial<Record<Res, number>> = {}, leftUnits: Record<string, unknown[]> = {}; const parts: string[] = [];
  for (const r of RES_LIST) {
    const n = c.res[r.id] ?? 0; if (!n) continue;
    const free = Math.max(0, Math.floor(dst.v.cap[r.id] - dst.v.res[r.id])), take = Math.min(n, free);
    dst.v.res[r.id] += take; if (take < n) { left[r.id] = n - take; parts.push(_t('«{0}» не поместилось: {1}', resName(r.id), n - take)); }
  }
  let room = Math.max(0, dst.v.housing - dst.v.pop); const accept: unknown[] = [];
  for (const k in c.units) {
    const arr = c.units[k]; const take = Math.min(arr.length, room); room -= take;
    if (take > 0) { accept.push(...arr.slice(0, take)); if (k !== PEASANT) dst.v.army[k] = (dst.v.army[k] ?? 0) + take; dst.v.pop += take; }
    if (take < arr.length) { leftUnits[k] = arr.slice(take); parts.push(_t('негде расселить: {0} ×{1}', unitName(k), arr.length - take)); }
  }
  if (accept.length) placeSoldiers(dst, accept);
  return { res: left, units: leftUnits, note: parts.length ? _t('Не всё доехало: {0} — остаток вернулся.', parts.join('; ')) : undefined };
}
function giveBack(home: Doc, c: Pick<Convoy, 'res' | 'units'>): void {
  for (const r of RES_LIST) { const n = c.res[r.id] ?? 0; if (n) home.v.res[r.id] = Math.min(Math.max(home.v.cap[r.id], home.v.res[r.id]), home.v.res[r.id] + n); }
  const back: unknown[] = []; for (const k in c.units) { back.push(...c.units[k]); if (k !== PEASANT) home.v.army[k] = (home.v.army[k] ?? 0) + c.units[k].length; home.v.pop += c.units[k].length; }
  if (back.length) placeSoldiers(home, back);
  home.dirty = true;
}

/* =====================================================================
   ВЫХОД ИЗ ПОСЕЛЕНИЯ НА КАРТУ: календарь мира догоняет время, проведённое в игре
   ===================================================================== */
/** Вызывается после автосохранения поселения sid (его сводка уже в localStorage). clock — календарь мира на момент выхода, с. */
export function leaveSettlement(sid: Sid, clock: number): void {
  const map = readMap();
  const now = Math.max(map.clock, clock);
  normalizeConvoys(map);
  const docs = SETTLEMENTS.filter(s => s !== sid).map(openDoc).filter((d): d is Doc => !!d);
  const startOf = (s: Sid) => map.asOf[s] ?? map.clock;
  const run = newRun(map, docs, startOf);
  const before = new Map(docs.map(d => [d.sid, snapOf(d.v)] as const));
  // обозы, которые успели доехать, пока вы играли, доезжают в свой срок (а не «в конце года»): деревня до этого момента живёт без груза
  runTimeline(run, now, false);
  const villages: VillageDelta[] = [];
  for (const d of docs) { if ((run.segs.get(d.sid) ?? []).length) villages.push(deltaOf(run, d, before.get(d.sid)!)); }
  docs.forEach(closeDoc);
  const asOf: MapState['asOf'] = {}; for (const s of SETTLEMENTS) asOf[s] = now;
  const spent = (now - Math.min(...docs.map(d => startOf(d.sid)), now)) / YEAR_LEN;
  const report: WorldReport | null = villages.length && (spent > 0.02 || run.moves.length) ? { kind: 'away', fromClock: now - spent * YEAR_LEN, toClock: now, years: spent, villages, moves: run.moves, notes: run.notes } : null;
  writeMap({ clock: now, asOf, deplete: run.deplete, arrivals: run.arrivals, convoys: run.keep, current: sid, report, help: null });
}

/** Вход в деревню: счётчик «лет без игры» обнуляется, просьба о помощи снимается */
export function enterSettlement(): void { writeMap({ idle: 0, help: null }); }
/** сколько секунд календаря прошло на момент входа и как сдвинуть часы деревни (см. Game.calOff) */
export function calendarOffset(saveTime: number, saveClock?: number): number {
  const map = readMap(); return Math.max(map.clock, saveClock ?? 0) - saveTime;
}
