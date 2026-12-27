/* =====================================================================
   Гости града — чужие крестьяне и купцы, что приплывают на ладьях к Торговой пристани (harbor.ts) и в кат-сцене «Ладья с гостями».
   Это не наши люди: team 'wild', помечены флагом guest. Они не защищаются, не работают и в сохранение не попадают.
   Каждым гостем управляет очередь шагов (flags.gq): пройти по трапу, дойти до точки, постоять, зайти внутрь здания, исчезнуть.
   ===================================================================== */
import type { Game } from './game';
import type { Unit } from './entities';
import { face, stepMove } from './ai';
import { CS } from './world';
import { MOVE_K } from './scale';
import { makeName, releaseName } from './names';
import { _t } from '../i18n';
import type { ProfId } from './defs';

export type GStep =
  | { k: 'free'; x: number; z: number; y: number }   // прямо, без поиска пути (трап, палуба)
  | { k: 'go'; x: number; z: number }                // по земле, с поиском пути
  | { k: 'wait'; t: number }
  | { k: 'enter'; x: number; z: number; t: number }  // дойти до двери и скрыться внутри на t секунд
  | { k: 'gone' };

export interface GuestKind { id: string; prof: ProfId; title: string; from: string; about: string }
export const GUEST_KINDS: GuestKind[] = [
  { id: 'merchant', prof: 'trader', title: _t('Заморский купец'), from: _t('из-за Варяжского моря'), about: _t('Привёз меха, янтарь и пряности. Ищет, где выгодно сбыть товар и что присмотреть в обмен.') },
  { id: 'fisher', prof: 'fisher', title: _t('Рыбак-северянин'), from: _t('с дальних северных берегов'), about: _t('Пришёл на ладье с уловом. Дивится, как у нас ловят рыбу, и приценивается к сетям.') },
  { id: 'hunter', prof: 'hunter', title: _t('Охотник с дальних земель'), from: _t('с Белого берега'), about: _t('Меняет шкуры и рога на соль да железные наконечники для стрел.') },
  { id: 'craft', prof: 'craftsman', title: _t('Заезжий мастеровой'), from: _t('из торгового города за морем'), about: _t('Ищет заказы и редкие материалы. Хвалит нашу пристань — говорит, лучше не видал.') },
  { id: 'pilgrim', prof: 'volkhv', title: _t('Странник-богомолец'), from: _t('из дальних земель'), about: _t('Обходит грады, кланяется Велесу и рассказывает вести из-за моря.') },
  { id: 'farmer', prof: 'farmer', title: _t('Переселенец-земледелец'), from: _t('с южных нив'), about: _t('Приплыл посмотреть, как живётся в нашем граде, и не остаться ли тут насовсем.') },
  { id: 'miner', prof: 'miner', title: _t('Рудокоп-чужеземец'), from: _t('из горного края'), about: _t('Привёз образцы руды и ищет, у кого купить лишний уголь.') },
];

/** Создать гостя на палубе / у трапа. Пол и профессия определяют внешний вид. */
export function spawnGuest(g: Game, kind: GuestKind, x: number, z: number, y?: number): Unit {
  const female = kind.id !== 'merchant' && kind.id !== 'miner' && kind.id !== 'hunter' && Math.random() < 0.45;
  const u = g.spawnUnit('villager', 'wild', x, z, female);
  u.female = female; u.prof = kind.prof; u.name = makeName(female); u.buildModel();
  u.flags.guest = true; u.flags.guestKind = kind.id; u.flags.immortal = true; u.flags.noBar = true; u.bar.visible = false;
  u.flags.gq = [] as GStep[];
  if (y !== undefined) { u.y = y; u.py = u.ry = y; u.group.position.y = y; }
  return u;
}
export const guestKind = (u: Unit): GuestKind | undefined => GUEST_KINDS.find(k => k.id === u.flags.guestKind);
export const guestQueue = (u: Unit): GStep[] => (u.flags.gq ??= []) as GStep[];
export const guestIdle = (u: Unit) => u.dead || (!u.flags.cutHidden && guestQueue(u).length === 0);

/** Убрать гостя из игры насовсем */
export function retireGuest(g: Game, u: Unit) {
  if ((u as unknown as { gone?: boolean }).gone) return;
  releaseName(u.name);
  u.flags.retired = true; u.flags.cutHidden = false; u.dead = true; u.state = 'dead'; u.hp = 0; u.path = []; u.target = null;
  const inp = g.input as unknown as { selOther: Unit | null };
  if (inp.selOther === u) inp.selOther = null;
  try { u.bar.visible = false; g.scene.remove(u.group); u.dispose(); } catch { /* ignore */ }
  (u as unknown as { gone: boolean }).gone = true;
}

/** Шаг ИИ гостя (вызывается из ai.updateUnit для юнитов с флагом guest) */
export function guestAI(g: Game, u: Unit, dt: number) {
  const q = guestQueue(u);
  if (u.flags.cutHidden) { // зашёл внутрь здания
    u.flags.insideT = (u.flags.insideT ?? 0) - dt;
    if (u.flags.insideT <= 0) { u.flags.cutHidden = false; u.group.visible = true; }
    u.state = 'idle'; return;
  }
  const s = q[0];
  if (!s) { u.state = 'idle'; return; }
  u.flags.gT = (u.flags.gT ?? 0) + dt;
  const next = () => { q.shift(); u.flags.gT = 0; u.flags.gS = false; };
  switch (s.k) {
    case 'free': {
      const dx = s.x - u.x, dz = s.z - u.z, d = Math.hypot(dx, dz), sp = u.def.speed * MOVE_K * 0.85 * dt;
      face(u, s.x, s.z, dt);
      u.y += (s.y - u.y) * Math.min(1, dt * 4);
      if (d <= sp + 0.02) { u.x = s.x; u.z = s.z; u.y = s.y; next(); } else { u.x += dx / d * sp; u.z += dz / d * sp; u.state = 'walk'; }
      return;
    }
    case 'go': case 'enter': {
      if (!u.flags.gS) { u.flags.gS = true; u.flags.gStuck = 0; u.flags.gPx = u.x; u.flags.gPz = u.z; u.flags.gPt = 0; guestRoute(g, u, s.x, s.z, 0); }
      const m = stepMove(g, u, dt);
      u.state = m ? 'walk' : 'idle';
      // не стоим на месте: если за секунду почти не сдвинулись (упёрлись в препятствие) — строим путь заново от того места, где стоим, и обходим
      if (u.path.length) {
        u.flags.gPt += dt;
        if (u.flags.gPt >= 1) {
          const moved = Math.hypot(u.x - u.flags.gPx, u.z - u.flags.gPz); u.flags.gPt = 0; u.flags.gPx = u.x; u.flags.gPz = u.z;
          if (moved < 0.35) { u.flags.gStuck = (u.flags.gStuck ?? 0) + 1; guestRoute(g, u, s.x, s.z, u.flags.gStuck); } else u.flags.gStuck = 0;
        }
      }
      if (!m && !u.path.length) {
        if (s.k === 'enter') { u.flags.cutHidden = true; u.flags.insideT = s.t; u.group.visible = false; u.state = 'idle'; }
        next();
      } else if (u.flags.gT > 25) { // застрял — просто переносим
        if (!g.blockedFor(s.x, s.z, false)) { u.x = s.x; u.z = s.z; u.y = Math.max(0, g.world.heightAt(s.x, s.z)); u.path = []; }
        if (s.k === 'enter') { u.flags.cutHidden = true; u.flags.insideT = s.t; u.group.visible = false; }
        next();
      }
      return;
    }
    case 'wait': { u.state = 'idle'; s.t -= dt; if (s.t <= 0) next(); return; }
    case 'gone': { retireGuest(g, u); return; }
  }
}

/** Подпись для панели выбора */
export function guestLine(u: Unit): string {
  const k = guestKind(u);
  return k ? `${k.title} ${k.from}` : _t('Гость града');
}

/** Путь гостя к точке: обходит дома, деревья и воду, не упирается в преграды.
 *  attempt > 0 — гость уже застревал: ищем путь от ближайшей свободной клетки, а если и так не выходит — идём через промежуточные точки по дуге в сторону. */
function guestRoute(g: Game, u: Unit, tx: number, tz: number, attempt: number) {
  const free = (x: number, z: number) => !g.blockedFor(x, z, false) && g.world.heightAt(x, z) > 0.05;
  // откуда ищем: если стоим в занятой клетке (угол пристани, куст) — сперва выходим в ближайшую свободную
  let sx = u.x, sz = u.z; const pre: { x: number; z: number }[] = [];
  if (!free(sx, sz)) {
    const c = g.nearestPassable(Math.floor(sx / CS), Math.floor(sz / CS), false);
    if (c) { sx = (c[0] + 0.5) * CS; sz = (c[1] + 0.5) * CS; pre.push({ x: sx, z: sz }); }
  }
  let p = g.findPath(sx, sz, tx, tz, false);
  if (!p && !g.blockedFor(tx, tz, false)) {
    // слишком далеко для одного поиска (или зажали со всех сторон): идём к точке посередине и ищем дальше оттуда
    const mx = (sx + tx) / 2, mz = (sz + tz) / 2, c = g.nearestPassable(Math.floor(mx / CS), Math.floor(mz / CS), false);
    if (c) { const px = (c[0] + 0.5) * CS, pz = (c[1] + 0.5) * CS, a = g.findPath(sx, sz, px, pz, false); if (a) p = [...a, ...(g.findPath(px, pz, tx, tz, false) ?? [{ x: tx, z: tz }])]; }
  }
  if (!p && attempt > 0) { // последняя попытка: короткий шаг в сторону от препятствия, потом снова поиск
    for (let k = 0; k < 10; k++) {
      const a = Math.random() * 6.28, r = 2.5 + Math.random() * 2.5, x = sx + Math.cos(a) * r, z = sz + Math.sin(a) * r;
      if (free(x, z) && g.lineClear(sx, sz, x, z, false)) { p = [{ x, z }]; break; }
    }
  }
  if (!p) p = [{ x: tx, z: tz }];
  u.path = [...pre, ...p]; u.pi = 0;
}
