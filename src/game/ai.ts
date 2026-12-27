import { MOVE_K } from './scale';
import { Building, Unit } from './entities';
import { setCarry } from './models';
import { dist, lerp } from './util';
import { CS } from './world';
import type { Game } from './game';
import type { Res } from './defs';
import { ZONES } from './defs';
import { sfx } from './sfx';
import { cancelSwing, tryAttack, updateCombat } from '../combat/combat';
import { canTorch, TORCH_RANGE } from './burn';
import { towerArcherAI } from './camp';
import { opt } from './perf';
import type { Unit as UnitT } from './entities';
import { guestAI } from './guests';
import { _t } from '../i18n';

const rnd = Math.random;
/** Кандидаты в соседи: из пространственной сетки (окно x ± r) либо — в «прежнем» режиме — весь список юнитов. Точную проверку расстояния делает вызывающий код. */
const _nbA: UnitT[] = [], _nbB: UnitT[] = [];
function near(g: Game, x: number, z: number, r: number, scratch: UnitT[]): UnitT[] { return opt.spatial ? g.sh.query(x, z, r, scratch) : g.units; }
function turn(a: number, b: number, k: number) {
  let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
  return a + d * Math.min(1, k);
}
export function face(u: Unit, x: number, z: number, dt = 0.1) { u.rot = turn(u.rot, Math.atan2(x - u.x, z - u.z), dt * 12); }

export function orderMove(g: Game, u: Unit, x: number, z: number, keep = false) {
  const enemy = u.team === 'enemy';
  let p = g.findPath(u.x, u.z, x, z, enemy);
  if (!p) p = g.blockedFor(x, z, enemy) ? [] : [{ x, z }];
  u.path = p; u.pi = 0; u.repath = 0.6;
  if (!keep) { u.order = { type: 'move', x, z }; u.target = null; }
  u.flags.building = false; u.flags.capturing = false;
}
export function moveTo(g: Game, u: Unit, x: number, z: number) {
  const enemy = u.team === 'enemy';
  // Негативный кэш: поиск в ту же недостижимую точку только что не удался — полчаса игровой секунды не повторяем (раньше такой воин искал путь на КАЖДОМ шаге).
  if (opt.acq && u.pfT > g.time && Math.abs(u.pfX - x) < 0.5 && Math.abs(u.pfZ - z) < 0.5) { u.path = []; u.pi = 0; return; }
  let p = g.findPath(u.x, u.z, x, z, enemy);
  if (!p) { if (g.blockedFor(x, z, enemy)) { p = []; u.pfT = g.time + 0.5; u.pfX = x; u.pfZ = z; } else p = [{ x, z }]; }
  u.path = p; u.pi = 0;
}
export function orderAttack(g: Game, u: Unit, t: Unit | Building) { u.order = { type: 'attack', target: t }; u.target = t; u.path = []; u.flags.building = false; void g; }

export function stepMove(g: Game, u: Unit, dt: number): boolean {
  if (u.pi >= u.path.length) { u.path = []; return false; }
  const p = u.path[u.pi];
  const dx = p.x - u.x, dz = p.z - u.z, d = Math.hypot(dx, dz);
  let sp = u.def.speed * u.speedMul * MOVE_K * g.seasonMul('move') * (g.coldT > 0 && u.team === 'player' ? 0.8 : 1);
  if (u.carry) sp *= 0.92;
  if (u.fleeT > 0) sp *= 1.15;
  if (u.flags.slow) sp *= 0.5;
  const step = sp * dt;
  const enemy = u.team === 'enemy';
  if (d <= step + 0.02) { u.x = p.x; u.z = p.z; u.pi++; if (u.pi >= u.path.length) u.path = []; }
  else {
    const nx = u.x + (dx / d) * step, nz = u.z + (dz / d) * step;
    if (enemy && !u.flags.ghost) { // ghost — запасной вариант кат-сцены: если обойти здание не вышло, постановочный разбойник идёт сквозь него, но не застревает
      const cell = Math.floor(nz / CS) * 80 + Math.floor(nx / CS);
      const o = g.occ[cell];
      if (o) { const b = g.buildingById(o); if (b && !b.dead && b.team !== 'enemy') { u.flags.blockedBy = b; return false; } }
    }
    u.x = nx; u.z = nz;
  }
  u.rot = turn(u.rot, Math.atan2(dx, dz), dt * 10);
  u.y = Math.max(0.0, g.world.heightAt(u.x, u.z));
  return true;
}

export function hostile(a: Unit, b: Unit, g: Game): boolean {
  if (a.dead || b.dead) return false;
  if (a.team === 'player') return b.team === 'enemy' || (b.team === 'wild' && (!!b.flags.hostile || (b.kind === 'leshy' && g.flags.leshy === 'hostile')));
  if (a.team === 'enemy') return b.team === 'player' && !b.flags.inTower; // часовой в башне врагу не виден
  return false;
}
/** Поиск цели с коротким кэшем: результат (в том числе «никого нет») живёт ≈0,1–0,18 с (у каждого юнита свой период — поиски не выстраиваются в один шаг).
 *  Кэш держится, пока цель жива, всё ещё враг и рядом; иначе поиск идёт сразу. */
function acquire(g: Game, u: Unit, r: number, vision = true): Unit | Building | null {
  if (opt.acq && u.acqR === r && g.time - u.acqT < 0.1 + (u.id % 5) * 0.02 && g.time >= u.acqT) {
    const c = u.acqRes;
    if (!c) return null;
    if (!(c as any).dead && (c instanceof Unit ? hostile(u, c, g) && (c.x - u.x) ** 2 + (c.z - u.z) ** 2 < r * r * 1.3 && !(u.team === 'player' && vision && !g.cellVisible(c.x, c.z)) : true)) return c;
  }
  const res = acquireScan(g, u, r, vision);
  u.acqT = g.time; u.acqR = r; u.acqRes = res;
  return res;
}
function acquireScan(g: Game, u: Unit, r: number, vision: boolean): Unit | Building | null {
  let best: Unit | Building | null = null, bd = r * r;
  for (const t of near(g, u.x, u.z, r, _nbB)) {
    if (!hostile(u, t, g)) continue;
    if (t.flags.towerOf && !u.def.ranged) continue; // лучника на вышке достанут только лучники
    if (u.team === 'player' && vision && !g.cellVisible(t.x, t.z)) continue;
    const d = (t.x - u.x) ** 2 + (t.z - u.z) ** 2;
    if (d < bd) { bd = d; best = t; }
  }
  if (u.team === 'enemy' && !best) {
    for (const b of g.buildings) {
      if (b.dead || b.def.wall || u.def.beast || !canTorch(b)) continue; // звери зданиям вреда не наносят; горящее (и обречённое) здание больше не поджигают
      const d = (b.x - u.x) ** 2 + (b.z - u.z) ** 2;
      if (d < bd * 0.5) { bd = d; best = b; }
    }
  }
  return best;
}

/** На каком расстоянии боец встаёт от противника (боевая система): «кольцо сопротивления» — сумма радиусов тел + запас под длину оружия */
function engageDist(u: Unit, t: Unit) {
  if (u.def.ranged) return u.def.range * 0.85;
  return 0.7 + u.radius + t.radius + Math.max(0, u.def.range - 1.8) * 0.45;
}

/** Схватка с юнитом по правилам боевой системы (src/combat): сходятся, стоят лицом к лицу в стойке, бьют по очереди сериями ударов;
 *  последний удар тяжёлой серии отбрасывает. Сам удар, урон, падение и смерть считает combat.ts, здесь — только подход и поворот. */
function duel(g: Game, u: Unit, t: Unit, dt: number): 'moving' | 'attacking' {
  const c = u.cb, d = dist(u.x, u.z, t.x, t.z);
  u.target = t; // условие дуэли в combat.ts: «цель моей цели — я»
  if (c.phase === 'swing') { u.path = []; face(u, t.x, t.z, dt * 0.85); u.state = 'attack'; return 'attacking'; } // идёт серия — стоим на месте, смотрим на врага
  const eng = engageDist(u, t);
  if (d > eng + 0.05) {
    c.engaged = false;
    u.repath -= dt;
    if (u.repath <= 0 || !u.path.length) {
      u.repath = 0.7;
      if (d < 4 || (u.def.ranged && d < eng + 5)) u.path = [{ x: t.x, z: t.z }];
      else moveTo(g, u, t.x, t.z);
      u.pi = 0;
    }
    u.state = 'walk';
    if (!stepMove(g, u, dt)) { if (u.path.length === 0 && d > eng + 2) u.repath = 0; }
    return 'moving';
  }
  u.path = [];
  face(u, t.x, t.z, dt); u.state = 'attack';
  tryAttack(g.chost, u, t);
  return 'attacking';
}

function engage(g: Game, u: Unit, t0: Unit | Building, dt: number): 'moving' | 'attacking' | 'done' {
  let t = t0;
  if ((t as any).dead) return 'done';
  // лучника на вышке достают только лучники: остальные бьют саму вышку (факелами); лучники по вышке стреляют по стрелку
  if (t instanceof Unit && t.flags.towerOf && !u.def.ranged) t = t.flags.towerOf as Building;
  if (t instanceof Building && t.archer && !t.archer.dead && u.def.ranged && u.kind !== 'villager') t = t.archer;
  if ((t as any).dead) return 'done';
  u.flags._eng = 1; // юнит идёт в бой (получил приказ атаки или сам выбрал цель) — звуковой слой издаст боевой клич сразу, не дожидаясь схватки (см. sfx/index.ts)
  const isB = t instanceof Building;
  // схватки с юнитами — боевая система (src/combat); здания — только огонь: боец берёт факел и бросает его с расстояния TORCH_RANGE; охота крестьян — прежняя схема
  u.flags.bld = isB || u.kind === 'villager';
  if (!u.flags.bld) return duel(g, u, t as Unit, dt);
  if (isB) {
    const bt = t as Building;
    if (u.def.beast) { u.state = 'idle'; u.path = []; return 'done'; } // зверям здания не по зубам
    if (!canTorch(bt)) return 'done'; // горящее (или уже обречённое) здание подожжено — идём дальше
    u.flags.alt = 'torch';
    const reach = TORCH_RANGE + Math.max(bt.w, bt.h) * CS * 0.3;
    const d = dist(u.x, u.z, bt.x, bt.z);
    if (d > reach) {
      u.repath -= dt;
      if (u.repath <= 0 || !u.path.length) { u.repath = 0.7; if (d < 4) u.path = [{ x: bt.x, z: bt.z }]; else moveTo(g, u, bt.x, bt.z); u.pi = 0; }
      u.state = 'walk';
      if (!stepMove(g, u, dt)) { if (u.path.length === 0 && d > reach + 2) u.repath = 0; }
      return 'moving';
    }
    u.path = [];
    face(u, bt.x, bt.z, dt); u.state = 'attack';
    // бросок: клип attack:torch (1.3 с) — рука выносит факел на ≈0.65 с
    u.flags.tp = (u.flags.tp ?? 0) + dt;
    if (u.flags.tp >= 0.65 && !u.flags.tt) { u.flags.tt = true; g.burn.throwTorch(u, bt); }
    if (u.flags.tp >= 1.3) { u.flags.tp = 0; u.flags.tt = false; }
    return 'attacking';
  }
  const reach = u.def.range + 0.6;
  const d = dist(u.x, u.z, t.x, t.z);
  // отложенный удар (охота крестьян)
  if (u.swing > 0) {
    u.swing -= dt;
    if (u.swing <= 0 && !(t as any).dead && d < reach + 1.2) {
      if (u.def.ranged) g.shoot(u, t, u.def.dmg, u.x, u.y + u.bodyH * 0.7, u.z);
      else g.damage(u, t, u.def.dmg);
    }
  }
  if (d > reach) {
    u.repath -= dt;
    if (u.repath <= 0 || !u.path.length) {
      u.repath = 0.7;
      if (d < 4 || (u.def.ranged && d < reach + 5)) u.path = [{ x: t.x, z: t.z }];
      else moveTo(g, u, t.x, t.z);
      u.pi = 0;
    }
    u.state = 'walk';
    if (!stepMove(g, u, dt)) { if (u.path.length === 0 && d > reach + 2) { u.repath = 0; } }
    return 'moving';
  }
  u.path = [];
  face(u, t.x, t.z, dt); u.state = 'attack';
  u.cd -= dt;
  if (u.cd <= 0 && u.swing <= 0) { u.cd = u.def.cd; u.swing = 0.35; }
  return 'attacking';
}

function wander(g: Game, u: Unit, dt: number, radius = 8, speedF = 0.5, graze = false) {
  u.wanderT -= dt;
  if (u.path.length) {
    const sm = u.speedMul; u.speedMul = sm * speedF; const m = stepMove(g, u, dt); u.speedMul = sm;
    u.state = m ? 'walk' : (graze ? 'graze' : 'idle'); return;
  }
  u.state = graze && u.wanderT > 0 ? 'graze' : 'idle';
  if (u.wanderT <= 0) {
    u.wanderT = 2 + rnd() * 6;
    for (let k = 0; k < 6; k++) {
      const a = rnd() * 6.28, r = rnd() * radius; const x = u.home.x + Math.cos(a) * r, z = u.home.z + Math.sin(a) * r;
      if (g.world.heightAt(x, z) > 0.3 && !g.blockedFor(x, z, false) && g.world.zoneAt(x, z) === u.zone && (u.team !== 'wild' || u.kind === 'leshy' || g.world.zoneAt(x, z) !== 8)) { u.path = [{ x, z }]; u.pi = 0; break; }
    }
  }
}

/* ---------- главный диспетчер ---------- */
export function updateUnit(g: Game, u: Unit, dt: number) {
  // боевая система: очередь ударов, отлёт, падение, подъём (для погибших — только скольжение при отлёте)
  const px = u.x, pz = u.z;
  updateCombat(g.chost, u, dt);
  if (u.x !== px || u.z !== pz) {
    if (g.blockedFor(u.x, u.z, false) || g.world.heightAt(u.x, u.z) < 0.3) { u.x = px; u.z = pz; u.cb.kb = null; } // не отлетать в воду, стены и здания
    u.y = Math.max(0, g.world.heightAt(u.x, u.z));
  }
  if (u.dead) return;
  u.flags.alt = u.flags.scriptAlt ?? null; if (u.state !== 'attack') { u.flags.tp = 0; u.flags.tt = false; } // факел / ведро в руке — выставляет только ИИ в этом кадре
  if (u.flags.towerOf) { towerArcherAI(g, u, dt); if (u.cb.phase === 'swing' && u.state !== 'attack') cancelSwing(u); return; } // лучник на вышке
  const cph = u.cb.phase;
  if (cph === 'fly' || cph === 'down' || cph === 'getup') { u.state = 'idle'; u.lastHit += dt; return; } // сбитый с ног лежит / встаёт — ИИ не двигает его
  u.zoneT = (u.zoneT ?? 0) - dt;
  if (u.zoneT <= 0) { u.zoneT = 0.5; u.zone = g.world.zoneAt(u.x, u.z); }
  if (u.fleeT > 0) u.fleeT -= dt;
  u.lastHit += dt;
  if (u.flags.hold && u.team === 'player') { u.state = 'idle'; u.path = []; return; } // «замри»: заставки обучения — войска и жители стоят там, где стояли
  if (u.team === 'player') { if (u.kind === 'villager') villagerAI(g, u, dt); else soldierAI(g, u, dt); }
  else if (u.team === 'enemy') { if (u.kind === 'totem') { u.state = 'idle'; return; } if (u.flags.scripted) { if (u.path.length) { const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle'; } else u.state = (u.flags.scriptState as string | undefined) ?? 'idle'; } else enemyAI(g, u, dt); } // scripted — «постановочные» разбойники обучения: идут по пути и никого не трогают, пока идёт заставка // тотем разбойников только стоит
  else if (u.flags.guest) guestAI(g, u, dt);
  else wildAI(g, u, dt);
  if (u.cb.phase === 'swing' && u.state !== 'attack') cancelSwing(u); // серия прервана (цель сменилась, приказ отдан) — возвращаемся в стойку
  // расталкивание
  if (u.state === 'idle' || u.state === 'work') {
    for (const o of near(g, u.x, u.z, 0.75, _nbA)) {
      if (o === u || o.dead) continue;
      const dx = u.x - o.x, dz = u.z - o.z, d2 = dx * dx + dz * dz;
      if (d2 < 0.5 && d2 > 0.0001) { const d = Math.sqrt(d2), p = (0.7 - d) * dt * 2.5; const nx = u.x + (dx / d) * p, nz = u.z + (dz / d) * p; if (!g.blockedFor(nx, nz, false)) { u.x = nx; u.z = nz; } }
    }
    u.y = Math.max(0, g.world.heightAt(u.x, u.z));
  } else if (u.state === 'attack' && !u.flags.bld) {
    // бойцы в схватке не встают друг в друга: мягко расходятся по радиусам тел (радиус тела ≤ ~1 ед.: окно запроса с запасом)
    for (const o of near(g, u.x, u.z, (u.radius + 1.1) * 1.05, _nbA)) {
      if (o === u || o.dead) continue;
      const dx = u.x - o.x, dz = u.z - o.z, d2 = dx * dx + dz * dz, m = (u.radius + o.radius) * 1.05;
      if (d2 >= m * m || d2 < 1e-6) continue;
      const d = Math.sqrt(d2), p = (m - d) * Math.min(1, dt * 6), nx = u.x + (dx / d) * p, nz = u.z + (dz / d) * p;
      if (!g.blockedFor(nx, nz, false)) { u.x = nx; u.z = nz; }
    }
    u.y = Math.max(0, g.world.heightAt(u.x, u.z));
  }
}

/* ---------- крестьяне и работники ---------- */
/** Точка у стены здания со стороны юнита: строить можно с ЛЮБОЙ стороны, а не только от двери. */
function buildSpot(g: Game, u: Unit, b: Building) {
  const hw = b.w * CS / 2 + 0.9, hh = b.h * CS / 2 + 0.9;
  const a0 = Math.hypot(u.x - b.x, u.z - b.z) < 0.01 ? 0 : Math.atan2(u.z - b.z, u.x - b.x);
  for (const da of [0, 0.35, -0.35, 0.75, -0.75, 1.2, -1.2, 1.8, -1.8, 2.5, -2.5, 3.14]) {
    const an = a0 + da, dx = Math.cos(an), dz = Math.sin(an);
    const t = Math.min(Math.abs(dx) > 1e-4 ? hw / Math.abs(dx) : 1e9, Math.abs(dz) > 1e-4 ? hh / Math.abs(dz) : 1e9);
    const x = b.x + dx * t, z = b.z + dz * t;
    if (!g.blockedFor(x, z, false)) return { x, z };
  }
  return { x: b.door.x + (rnd() - 0.5) * 3, z: b.door.z };
}
function threatNear(g: Game, u: Unit, r: number): Unit | null {
  let best: Unit | null = null, bd = r * r;
  for (const t of near(g, u.x, u.z, r, _nbB)) { if (t.dead || !(t.team === 'enemy' || (t.team === 'wild' && t.flags.hostile))) continue; const d = (t.x - u.x) ** 2 + (t.z - u.z) ** 2; if (d < bd) { bd = d; best = t; } }
  return best;
}

function villagerAI(g: Game, u: Unit, dt: number) {
  u.wanderT -= dt;
  const o = u.order;
  if (o.type !== 'none' && u.flags.forageT > 0) { u.flags.forageT = 0; u.flags.forageGo = false; } // отвлекли приказом — сбор прерван
  // бегство от опасности (кроме охотников)
  if (u.prof !== 'hunter' && o.type === 'none' && u.fleeT <= 0 && u.ws !== 'wait') {
    const th = threatNear(g, u, 6.5);
    if (th) { u.fleeT = 3; const t = g.townhall; orderMove(g, u, t.door.x + (rnd() - 0.5) * 3, t.door.z + 1, true); u.order = { type: 'none' }; u.flags.fleeing = true; u.flags.forageT = 0; u.flags.forageGo = false; }
  }
  if (u.flags.fleeing) {
    const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle';
    if (!m || u.fleeT <= 0) u.flags.fleeing = false;
    return;
  }
  // Задание «захват земли» не теряется: если поселенца отвлекли (приказ «идти» выполнен, убегал от врага…), он возвращается занимать землю
  if (o.type === 'none' && u.kind === 'villager') {
    const cz = g.zones.find(z => z.capUnit === u);
    if (cz) { const p = g.captureStand(cz.def.id); u.order = { type: 'capture', zone: cz.def.id, x: p.x, z: p.z, fx: p.fx, fz: p.fz }; u.ws = 'go'; u.path = []; return; }
  }
  switch (o.type) {
    case 'move': { const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle'; if (!m) { u.order = { type: 'none' }; if (!u.job) u.flags.park = { x: u.x, z: u.z }; } return; }
    case 'build': {
      const b = o.target as Building;
      if (!b || b.dead || b.done) { u.order = { type: 'none' }; u.flags.building = false; return; }
      u.flags.lastBuild = b; // стройка — задание юнита: если отвлекли, вернётся
      // расстояние до стены здания (а не до центра и не до двери): строитель работает у любой стороны
      const gap = Math.hypot(Math.max(0, Math.abs(u.x - b.x) - b.w * CS / 2), Math.max(0, Math.abs(u.z - b.z) - b.h * CS / 2));
      if (gap > 1.7) {
        u.flags.building = false;
        if (!u.path.length) { const sp = buildSpot(g, u, b); moveTo(g, u, sp.x, sp.z); if (!u.path.length) { u.x = lerp(u.x, b.x, 0.02); } }
        const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle';
        return;
      }
      u.flags.building = true; u.state = 'work'; face(u, b.x, b.z, dt);
      if (!b.builders.includes(u)) b.builders.push(u);
      return;
    }
    case 'repair': {
      const b = o.target as Building;
      if (!b || b.dead || !b.repairReq) { u.order = { type: 'none' }; u.flags.repairing = false; return; }
      const gap = Math.hypot(Math.max(0, Math.abs(u.x - b.x) - b.w * CS / 2), Math.max(0, Math.abs(u.z - b.z) - b.h * CS / 2));
      if (gap > 1.7) { // идёт к зданию
        u.flags.repairing = false;
        if (!u.path.length) { const sp = buildSpot(g, u, b); moveTo(g, u, sp.x, sp.z); if (!u.path.length) { u.x = lerp(u.x, b.x, 0.02); } }
        const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle';
        return;
      }
      u.flags.repairing = true; u.state = 'work'; face(u, b.x, b.z, dt); // на месте — чинит
      if (!b.repairers.includes(u)) b.repairers.push(u);
      return;
    }
    case 'douse': {
      const b = o.target as Building;
      if (!b || b.dead || !b.burning) { u.order = { type: 'none' }; u.flags.dousing = false; return; }
      u.flags.alt = 'bucket';
      const gap = Math.hypot(Math.max(0, Math.abs(u.x - b.x) - b.w * CS / 2), Math.max(0, Math.abs(u.z - b.z) - b.h * CS / 2));
      if (gap > 3.4) { // бежит к огню с ведром
        u.flags.dousing = false;
        if (!u.path.length) { const sp = buildSpot(g, u, b); moveTo(g, u, sp.x, sp.z); if (!u.path.length) { u.x = lerp(u.x, b.x, 0.02); } }
        const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle';
        return;
      }
      u.flags.dousing = true; u.state = 'work'; face(u, b.x, b.z, dt); // на месте — льёт воду
      if (!b.dousers.includes(u)) b.dousers.push(u);
      return;
    }
    case 'capture': {
      const m = u.path.length ? stepMove(g, u, dt) : false;
      if (m) { u.state = 'walk'; return; }
      if (dist(u.x, u.z, o.x!, o.z!) > 4) { moveTo(g, u, o.x!, o.z!); if (!u.path.length) u.flags.capturing = true; return; }
      u.flags.capturing = true; u.state = 'work';
      if (o.fx !== undefined && o.fz !== undefined) face(u, o.fx, o.fz, dt); // смотрит на идол
      return;
    }
  }
  if (u.job) { u.flags.park = undefined; u.flags.forageT = 0; u.flags.forageGo = false; workerAI(g, u, dt); return; }
  // свободный: сбор ягод, стройка или праздное хождение
  if (u.flags.forageT > 0) { // наклонился и собирает что-то с земли
    u.state = 'forage'; u.flags.forageT -= dt;
    if (u.flags.forageT <= 0) { u.flags.forageT = 0; u.state = 'idle'; forageGather(g, u); }
    return;
  }
  u.state = u.path.length ? 'walk' : 'idle';
  if (u.path.length) {
    const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle';
    if (!m && u.flags.forageGo) { u.flags.forageGo = false; beginForage(u); }
    return;
  }
  if (u.flags.forageGo) { u.flags.forageGo = false; beginForage(u); return; }
  // отвлечённый строитель возвращается на свою стройку
  const lb = u.flags.lastBuild as Building | null | undefined;
  if (lb) {
    if (lb.done || lb.dead) u.flags.lastBuild = null;
    else if (lb.builders.length < 4 && g.zones[lb.zone].owner === 1) { u.order = { type: 'build', target: lb }; if (!lb.builders.includes(u)) lb.builders.push(u); return; }
  }
  if (u.wanderT <= 0) {
    u.wanderT = 1 + rnd() * 2;
    // здание ждёт ремонта — свободный крестьянин идёт чинить
    let rb: Building | null = null, rd = 80 * 80;
    for (const b of g.buildings) {
      if (!b.done || b.dead || !b.repairReq || b.repairers.length >= 2 || g.zones[b.zone].owner !== 1) continue;
      const d = (b.x - u.x) ** 2 + (b.z - u.z) ** 2; if (d < rd) { rd = d; rb = b; }
    }
    let db: Building | null = null, dd = 80 * 80; // горящее здание, которое уже заказали тушить, — свободные крестьяне помогают
    for (const b of g.buildings) { if (b.dead || !b.burning || !b.douseReq || b.dousers.length >= 3) continue; const d = (b.x - u.x) ** 2 + (b.z - u.z) ** 2; if (d < dd) { dd = d; db = b; } }
    if (db) { u.order = { type: 'douse', target: db }; return; }
    if (rb) { u.order = { type: 'repair', target: rb }; return; }
    let best: Building | null = null, bd = 80 * 80;
    for (const b of g.buildings) {
      if (b.done || b.dead || b.type === 'tradepier' || b.builders.length >= 3) continue;
      if (g.zones[b.zone].owner !== 1) continue;
      const d = (b.x - u.x) ** 2 + (b.z - u.z) ** 2; if (d < bd) { bd = d; best = b; }
    }
    if (best) { u.order = { type: 'build', target: best }; best.builders.push(u); return; }
    u.wanderT = 3 + rnd() * 5;
    const t = g.townhall, pk = u.flags.park as { x: number; z: number } | undefined;
    const forage = g.season !== 3 && rnd() < 0.6; // зимой ягод нет — просто бродят
    // на Ягодной поляне идут к кусту с ягодами, в остальных местах — к случайной точке рядом (и там наклоняются)
    if (forage && ZONES[u.zone]?.key === 'berry' && g.world.berrySpots.length) {
      let bs: { x: number; z: number } | null = null, bd2 = 16 * 16;
      for (const sp of g.world.berrySpots) { const d = (sp.x - u.x) ** 2 + (sp.z - u.z) ** 2; if (d < bd2 && rnd() < 0.5) { bd2 = d; bs = sp; } }
      if (bs) {
        const a = rnd() * 6.28, x = bs.x + Math.cos(a) * 1.2, z = bs.z + Math.sin(a) * 1.2;
        if (!g.blockedFor(x, z, false)) { u.path = [{ x, z }]; u.pi = 0; u.flags.forageGo = true; return; }
      }
    }
    const a = rnd() * 6.28, r = pk ? 1.5 + rnd() * 5 : 3 + rnd() * 6;
    const x = pk ? pk.x + Math.cos(a) * r : t.x + Math.cos(a) * r + (rnd() - 0.5) * 4, z = pk ? pk.z + Math.sin(a) * r : t.z + 6 + Math.sin(a) * r * 0.6;
    if (!g.blockedFor(x, z, false) && g.world.heightAt(x, z) > 0.3) { u.path = [{ x, z }]; u.pi = 0; if (forage) u.flags.forageGo = true; }
    else if (forage) beginForage(u);
  }
}

/** Свободный житель наклоняется и собирает с земли ягоды, коренья, грибы (≈ 3,4 с). */
function beginForage(u: Unit) {
  u.flags.forageT = 3.4; u.path = []; u.wanderT = 3.4 + 1 + rnd() * 2.5; u.state = 'forage';
  u.rot += (rnd() - 0.5) * 1.2;
}
/** Добыча за один сбор. Совсем немного еды; на Ягодной поляне — заметно больше, а у самого куста с ягодами — ещё больше. Зимой ягод нет. */
function forageGather(g: Game, u: Unit) {
  const sk = [0.8, 1.25, 1.0, 0][g.season];
  if (sk <= 0) return;
  const meadow = ZONES[u.zone]?.key === 'berry';
  let near = false;
  if (meadow) for (const b of g.world.berrySpots) if ((b.x - u.x) ** 2 + (b.z - u.z) ** 2 < 2.8 * 2.8) { near = true; break; }
  const amt = (meadow ? (near ? 1.5 : 1.1) : 0.5) * sk;
  g.addRes('food', amt, u.x, u.z, 'forage');
}

function prodMul(g: Game, b: Building, kind: 'farm' | 'wood' | 'hunt' | 'fish' | 'other'): number {
  let m = 1 + 0.3 * (b.level - 1);
  if (kind === 'farm') { m *= g.seasonMul('farm') * ZONES[b.zone].fertility * (g.techs.has('plow') ? 1.25 : 1); if (g.badHarvestUntil > g.time) m *= 0.55; if (g.fertileUntil > g.time) m *= g.fertileMul; }
  if (kind === 'wood') m *= g.seasonMul('wood') * g.curseWood * (b.zone === 6 ? g.pactWood : 1) * (g.woodBoostUntil > g.time ? g.woodBoostMul : 1);
  if (kind === 'hunt') m *= g.seasonMul('hunt') * (g.techs.has('hunt') ? 1.3 : 1);
  if (kind === 'fish') m *= g.seasonMul('fish');
  if (g.techs.has('ancestors')) m *= 1.1;
  if (g.blessUntil > g.time) m *= 1.25;
  if (g.coldT > 0) m *= 0.7;
  return m;
}

function deliver(g: Game, u: Unit, b: Building, full: boolean) {
  if (!u.carry) return;
  const f = full ? 1 : 0.7;
  const amt = u.carry.amt * f;
  g.addRes(u.carry.res, amt, u.x, u.z, b.type);
  sfx.onDeliver(u.carry.res, u.x, u.z);
  if (u.carry.extra) for (const k in u.carry.extra) g.addRes(k as Res, (u.carry.extra[k as Res] ?? 0) * f, undefined, undefined, b.type);
  if (b.zone !== 0) g.stats.remote += amt;
  u.carry = null; setCarry(u.parts, null);
}

function workerAI(g: Game, u: Unit, dt: number) {
  const b = u.job!;
  if (!b || b.dead || !b.done) { g.unassign(u); return; }
  u.wt -= dt;
  if (b.type === 'tower') { sentryAI(g, u, b, dt); return; }
  if (b.type === 'lodge' && hunterUpdate(g, u, dt)) return;
  switch (u.ws) {
    case 'wait': u.state = 'idle'; if (u.wt <= 0) u.ws = 'seek'; return;
    case 'seek': { if (b.type === 'lodge') return hunterSeek(g, u, b); seek(g, u, b); return; }
    case 'go': {
      const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle';
      if (!m) {
        const s = u.site;
        if (s && dist(u.x, u.z, s.x, s.z) > 3.5) { u.repath -= dt; if (u.repath <= 0) { moveTo(g, u, s.x, s.z); u.repath = 1.5; if (!u.path.length) { u.ws = 'wait'; u.wt = 2; } } return; }
        u.ws = 'gather'; u.wt = u.site?.time ?? 6;
        if (b.type === 'craft') { if (g.res.wood < 2 || g.res.iron < 1) { u.ws = 'wait'; u.wt = 3; b.stallMsg = _t('Не хватает дерева или железа'); return; } b.stallMsg = ''; g.addRes('wood', -2, undefined, undefined, 'craft'); g.addRes('iron', -1, undefined, undefined, 'craft'); }
      }
      return;
    }
    case 'gather': {
      u.state = 'work'; if (u.site) face(u, u.site.x, u.site.z, dt);
      if (u.wt <= 0) finishGather(g, u, b);
      return;
    }
    case 'return': {
      const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle';
      if (!m) {
        const dp = u.flags.depot as Building | undefined;
        if (dp && !dp.dead && dist(u.x, u.z, dp.door.x, dp.door.z) > 4.5) { u.repath -= dt; if (u.repath <= 0) { moveTo(g, u, dp.door.x, dp.door.z); u.repath = 1.5; if (!u.path.length) { deliver(g, u, b, u.flags.depotFull); u.ws = 'seek'; } } return; }
        deliver(g, u, b, u.flags.depotFull !== false);
        u.ws = 'seek';
      }
      return;
    }
  }
  u.ws = 'seek';
}

/** Часовой: идёт к двери башни и поднимается на пост — внутри его не видно (и враги его не трогают), а башня начинает стрелять. */
function sentryAI(g: Game, u: Unit, b: Building, dt: number) {
  if (u.flags.inTower === b) { u.state = 'idle'; u.path = []; return; }
  const d = dist(u.x, u.z, b.door.x, b.door.z);
  if (d <= 2.2 || (!u.path.length && d < 4.5 && u.flags.sentryTry)) {
    u.flags.inTower = b; u.flags.sentryTry = 0; u.path = []; u.state = 'idle'; u.selected = false;
    u.group.visible = false; g.input?.removeSel(u);
    g.notify(u.female ? _t('{0} заступила на пост в дозорной башне', u.name) : _t('{0} заступил на пост в дозорной башне', u.name), 'good', true);
    g.emit();
    return;
  }
  if (!u.path.length) {
    u.repath -= dt;
    if (u.repath <= 0) { moveTo(g, u, b.door.x, b.door.z); u.repath = 1.5; u.flags.sentryTry = 1; }
  }
  const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle';
}
/** Часовой на посту прямо сейчас? */
export const onPost = (u: Unit, b: Building) => !u.dead && u.flags.inTower === b;

function startGo(g: Game, u: Unit, x: number, z: number, time: number, extra: any = {}) {
  u.site = { x, z, time, ...extra }; u.ws = 'go'; u.repath = 1.5;
  moveTo(g, u, x, z);
}

function seek(g: Game, u: Unit, b: Building) {
  const w = (b.w * CS) / 2 - 0.6, h = (b.h * CS) / 2 - 0.6;
  switch (b.type) {
    case 'farm': startGo(g, u, b.x + (rnd() - 0.5) * 2 * w, b.z + (rnd() - 0.5) * 2 * h, 7); return;
    case 'apiary': startGo(g, u, b.x + (rnd() - 0.5) * 2.2, b.z + (rnd() - 0.5) * 2.2, 9); return;
    case 'sawmill': {
      const t = g.world.nearestTree(b.x, b.z, 28, tr => g.zones[tr.zone].owner === 1);
      if (!t) { u.ws = 'wait'; u.wt = 4; b.stallMsg = _t('Вокруг не осталось деревьев'); return; }
      b.stallMsg = '';
      const a = Math.atan2(b.x - t.x, b.z - t.z);
      startGo(g, u, t.x + Math.sin(a) * 0.9, t.z + Math.cos(a) * 0.9, 5, { tree: t, fx: t.x, fz: t.z }); return;
    }
    case 'quarry': case 'mine': {
      const kind = b.type === 'mine' ? 'iron' : 'stone';
      let best: any = null, bd = 28 * 28;
      for (const n of g.world.nodes) { if (n.kind !== kind || n.amt <= 0 || g.zones[n.zone].owner !== 1) continue; const d = (n.x - b.x) ** 2 + (n.z - b.z) ** 2; if (d < bd) { bd = d; best = n; } }
      if (!best) { u.ws = 'wait'; u.wt = 5; b.stallMsg = _t('Месторождение истощено'); return; }
      b.stallMsg = '';
      const a = Math.atan2(b.x - best.x, b.z - best.z);
      startGo(g, u, best.x + Math.sin(a) * 2.6, best.z + Math.cos(a) * 2.6, 6, { node: best, fx: best.x, fz: best.z }); return;
    }
    case 'pier': { if (!b.spot) { u.ws = 'wait'; u.wt = 5; return; } startGo(g, u, b.spot.x + (rnd() - 0.5), b.spot.z + (rnd() - 0.5), 7); return; }
    case 'craft': startGo(g, u, b.x + 2.3, b.z + 1.6, 9); return;
    case 'market': startGo(g, u, b.x + (rnd() - 0.5) * 3.5, b.z + 3.4 + rnd(), 15); return; // сделка ещё дольше (было 8 → 12 → 15 с): рынок приносит серебро пассивно, и немного
    case 'idol': case 'shrine': case 'volkhvhut': startGo(g, u, b.x + (rnd() - 0.5) * 3, b.z + b.h + 1.8, 12); return;
  }
  u.ws = 'wait'; u.wt = 3;
}

function finishGather(g: Game, u: Unit, b: Building) {
  const s = u.site || {};
  const depotInfo = () => g.depotFor(b, u);
  const sendBack = (res: Res, amt: number, extra?: any) => {
    u.carry = { res, amt, extra }; setCarry(u.parts, res);
    const d = depotInfo(); u.flags.depot = d.b; u.flags.depotFull = d.full;
    u.ws = 'return'; u.repath = 1.5; moveTo(g, u, d.b.door.x + (rnd() - 0.5) * 2, d.b.door.z); u.wt = 0;
  };
  switch (b.type) {
    case 'farm': sendBack('food', Math.max(1, Math.round(4 * prodMul(g, b, 'farm')))); return;
    case 'apiary': sendBack('honey', Math.max(1, Math.round(1.6 * prodMul(g, b, 'other')))); return;
    case 'sawmill': {
      const t = s.tree; if (t && t.amt > 0) { t.amt = Math.max(0, t.amt - 5); g.world.updateTree(t, g.seasonF % 4); } else { u.ws = 'seek'; return; }
      sendBack('wood', Math.max(1, Math.round(5 * prodMul(g, b, 'wood')))); return;
    }
    case 'quarry': case 'mine': {
      const n = s.node; if (!n || n.amt <= 0) { u.ws = 'seek'; return; }
      n.amt = Math.max(0, n.amt - 5);
      const k = Math.max(0.25, n.amt / n.max); n.group.scale.setScalar(1.2 * (0.45 + 0.55 * k));
      if (n.amt <= 0) { n.group.visible = false; g.notify(_t('{0} истощена', b.type === 'mine' ? _t('Рудная жила') : _t('Каменная россыпь')), 'warn'); }
      sendBack(b.type === 'mine' ? 'iron' : 'stone', Math.max(1, Math.round(5 * prodMul(g, b, 'other')))); return;
    }
    case 'pier': sendBack('food', Math.max(1, Math.round(5 * prodMul(g, b, 'fish')))); return;
    case 'craft': g.addRes('tools', 1, u.x, u.z, 'craft'); u.ws = 'seek'; return;
    case 'market': g.addRes('silver', Math.max(1, Math.round(0.9 * prodMul(g, b, 'other') * (g.flags.pierBuilt ? 3 : 1))), u.x, u.z, 'market'); u.ws = 'seek'; return; // было 3, потом 2 (1.5), теперь 1 серебро за сделку: рынок приносил слишком много
    case 'idol': case 'shrine': case 'volkhvhut': {
      const base = b.type === 'shrine' ? 2.4 : b.type === 'idol' ? 1.2 : 1.6;
      g.addRes('spirit', Math.max(1, Math.round(base * prodMul(g, b, 'other') * ZONES[b.zone].magic * (g.techs.has('respect') ? 1.4 : 1))), u.x, u.z, b.type);
      u.ws = 'seek'; return;
    }
  }
  u.ws = 'seek';
}

/* ---------- охотник ---------- */
function hunterSeek(g: Game, u: Unit, b: Building) {
  let best: Unit | null = null, bd = 1e9;
  for (const a of g.units) {
    if (a.dead || a.team !== 'wild' || (a.kind !== 'deer' && a.kind !== 'boar')) continue;
    if (g.zones[a.zone].owner !== 1) continue;
    const d = dist(a.x, a.z, b.x, b.z) + (a.kind === 'boar' ? 14 : 0);
    if (d < bd && d < 70) { bd = d; best = a; }
  }
  if (!best) {
    // дичь в этих землях восстанавливается сама — охотники просто ждут, а не «сидят без дичи»
    const refills = g.respawnPlan().some(([zi]) => g.zones[zi]?.owner === 1 && (b.zone === zi || dist(ZONES[zi].cx, ZONES[zi].cz, b.x, b.z) < 70));
    u.ws = 'wait'; u.wt = 4; b.stallMsg = refills ? _t('Охотники ждут восполнения дичи') : _t('Нет дичи в ваших землях'); return;
  }
  b.stallMsg = '';
  u.target = best; u.ws = 'hunt'; u.repath = 0;
}
export function hunterUpdate(g: Game, u: Unit, dt: number): boolean {
  if (u.ws !== 'hunt' && u.ws !== 'butcher') return false;
  const b = u.job!;
  const t = u.target as Unit | null;
  if (u.hp < u.maxHp * 0.4 && t && !t.dead && t.def.dmg > 0) { u.target = null; u.ws = 'return'; const d = g.depotFor(b, u); u.flags.depot = d.b; u.flags.depotFull = d.full; moveTo(g, u, d.b.door.x, d.b.door.z); g.notify(u.female ? _t('{0} ранена и отступает', u.name) : _t('{0} ранен и отступает', u.name), 'warn'); return true; }
  if (u.ws === 'hunt') {
    if (!t) { u.ws = 'seek'; return true; }
    if (t.dead) { if (t.carcass) { u.ws = 'butcher'; u.wt = 2.6; moveTo(g, u, t.x, t.z); } else u.ws = 'seek'; return true; }
    const r = engageH(g, u, t, dt);
    if (r === 'gone') u.ws = 'seek';
    return true;
  }
  // butcher
  if (!t) { u.ws = 'seek'; return true; }
  if (u.path.length) { const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle'; return true; }
  if (dist(u.x, u.z, t.x, t.z) > 2.6) { moveTo(g, u, t.x, t.z); if (!u.path.length) u.ws = 'seek'; return true; }
  u.state = 'work'; face(u, t.x, t.z, dt);
  u.wt -= dt;
  if (u.wt <= 0) {
    const m = prodMul(g, b, 'hunt');
    const meat = Math.round((t.kind === 'boar' ? 10 : 8) * m), fur = t.kind === 'boar' ? 1 : 1;
    t.carcass = false; t.deadT = Math.max(t.deadT, 2.6);
    u.carry = { res: 'food', amt: meat, extra: { fur: fur * (m >= 1 ? 1 : 1) } }; setCarry(u.parts, 'fur');
    const d = g.depotFor(b, u); u.flags.depot = d.b; u.flags.depotFull = d.full;
    u.ws = 'return'; moveTo(g, u, d.b.door.x, d.b.door.z); u.target = null;
  }
  return true;
}
function engageH(g: Game, u: Unit, t: Unit, dt: number): 'ok' | 'gone' {
  if (g.zones[t.zone].owner !== 1 || dist(t.x, t.z, b0(u).x, b0(u).z) > 55 || g.zones[u.zone].owner !== 1) { u.target = null; return 'gone'; }
  const hunterDef = { ...u.def, dmg: 8 * (g.techs.has('hunt') ? 1.15 : 1), range: 8, cd: 1.3, ranged: true };
  const saved = u.def; u.def = hunterDef as any;
  const r = engage(g, u, t, dt);
  u.def = saved;
  void r;
  return 'ok';
}
const b0 = (u: Unit) => u.job ?? ({ x: u.x, z: u.z } as any);

/** Ближайший враг для воина, который стоит на нашей земле (g.invaders считается каждые 0.4 с).
 *  Обычно воин защищает только район, в котором стоит. С изученным «Сигнальным огнём» (Дозорная башня) на тревогу бегут ВСЕ воины на наших землях —
 *  к ближайшему врагу в любом из наших районов. */
function nearestInvader(g: Game, u: Unit): Unit | null {
  if (g.zones[u.zone]?.owner !== 1) return null;
  const beacon = g.beaconReady;
  let best: Unit | null = null, bd = 1e12;
  for (const t of g.invaders) {
    if (t.dead || (!beacon && t.zone !== u.zone)) continue;
    const d = (t.x - u.x) ** 2 + (t.z - u.z) ** 2;
    if (d < bd) { bd = d; best = t; }
  }
  return best;
}

/* ---------- воины игрока ---------- */
function soldierAI(g: Game, u: Unit, dt: number) {
  const o = u.order;
  const detect = u.def.range > 5 ? 14 : 11;
  switch (o.type) {
    case 'move': {
      const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle';
      if (!m) { u.order = { type: 'none' }; u.home = { x: u.x, z: u.z }; }
      return;
    }
    case 'attack': {
      const t = o.target as Unit | Building;
      if (!t || (t as any).dead) { u.order = { type: 'none' }; u.home = { x: u.x, z: u.z }; break; }
      if (t instanceof Unit && t.team === 'wild' && !t.flags.hostile) { t.provoked = u; t.flags.hostile = true; }
      if (t instanceof Building && !canTorch(t)) { u.order = { type: 'none' }; u.target = null; u.home = { x: u.x, z: u.z }; break; } // здание уже горит — готово
      engage(g, u, t, dt); return;
    }
    case 'attackmove': {
      const t = acquire(g, u, detect);
      if (t) { engage(g, u, t, dt); return; }
      if (!u.path.length) { moveTo(g, u, o.x!, o.z!); if (!u.path.length) { u.order = { type: 'none' }; return; } }
      const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle';
      if (!m) { u.order = { type: 'none' }; u.home = { x: u.x, z: u.z }; }
      return;
    }
  }
  // оборона земли: враги зашли в район, где стоит воин, — он сам бежит на защиту и атакует (кроме «держать позицию»)
  if (u.stance !== 'hold') {
    const inv = nearestInvader(g, u);
    if (inv) { engage(g, u, inv, dt); return; }
  }
  // ожидание
  const r = u.stance === 'hold' ? u.def.range + 1.5 : detect;
  const t = acquire(g, u, r);
  if (t && (u.stance === 'hold' || dist(t.x, t.z, u.home.x, u.home.z) < 24)) { engage(g, u, t, dt); return; }
  u.swing = 0;
  if (u.stance !== 'hold' && dist(u.x, u.z, u.home.x, u.home.z) > 3) {
    if (!u.path.length) moveTo(g, u, u.home.x, u.home.z);
    const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle'; return;
  }
  u.state = 'idle';
}

/* ---------- враги ---------- */
function enemyAI(g: Game, u: Unit, dt: number) {
  const o = u.order;
  const wardOn = g.wardUntil > g.time && (u.kind === 'wolf' || u.kind === 'bear');
  const peace = g.techs.has('peace') && (u.kind === 'wolf' || u.kind === 'bear') ? 0.6 : 1;
  let radius = (o.type === 'raid' ? 10 : u.def.vision * 0.75) * peace;
  if (wardOn && !u.provoked) radius = 2.5;
  if (u.flags.blockedBy) {
    const b = u.flags.blockedBy as Building; u.flags.blockedBy = null;
    if (!b.dead && !u.def.beast && canTorch(b)) { u.target = b; u.flags.breakT = 3; } // преграду жгут факелами; звери зданий не трогают
  }
  if (u.target && ((u.target as any).dead)) u.target = null;
  if (u.target instanceof Building && (u.def.beast || !canTorch(u.target))) u.target = null; // подожжённое здание бросаем: идём дальше
  if (u.flags.breakT > 0) u.flags.breakT -= dt;
  // сюжетная схватка обучения: разбойник бьётся с ближайшим нашим воином (где бы он ни был) и никогда не отвлекается на постройки
  if (u.flags.duel) {
    u.flags.blockedBy = null;
    if (u.target && (((u.target as any).dead) || !(u.target instanceof Unit))) u.target = null;
    if (!u.target) {
      let best: Unit | null = null, bd = 1e9;
      for (const t of g.units) { if (t.dead || t.team !== 'player' || !t.isSoldier) continue; const d = (t.x - u.x) ** 2 + (t.z - u.z) ** 2; if (d < bd) { bd = d; best = t; } }
      u.target = best;
    }
    if (u.target) { engage(g, u, u.target, dt); return; }
    u.state = 'idle'; return;
  }
  // цель
  if (!u.target || (u.target instanceof Unit && o.type !== 'raid' && dist(u.x, u.z, u.home.x, u.home.z) > 20)) {
    const t = acquire(g, u, radius);
    if (t && (o.type === 'raid' || dist(t.x, t.z, u.home.x, u.home.z) < 22)) u.target = t; else if (!t) u.target = null;
  }
  if (u.target) {
    if (o.type === 'guard' && dist(u.x, u.z, u.home.x, u.home.z) > 26) { u.target = null; return; }
    if (u.target instanceof Unit && u.target.team === 'player' && u.target.dead) u.target = null;
    else { engage(g, u, u.target, dt); return; }
  }
  u.swing = 0;
  if (o.type === 'raid') {
    // идём к цели рейда
    const goal = o.target as Building | undefined;
    const gx = goal && !goal.dead ? goal.door.x : g.townhall.door.x, gz = goal && !goal.dead ? goal.door.z : g.townhall.door.z;
    if (dist(u.x, u.z, gx, gz) < 5) { const tb = goal && !goal.dead ? goal : g.townhall; u.target = tb; return; }
    if (!u.path.length) moveTo(g, u, gx, gz);
    const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle';
    return;
  }
  // страж: вернуться / бродить рядом
  if (dist(u.x, u.z, u.home.x, u.home.z) > 8) {
    if (!u.path.length) moveTo(g, u, u.home.x, u.home.z);
    const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle'; return;
  }
  wander(g, u, dt, 5, 0.4);
}

/* ---------- нейтральные существа ---------- */
function wildAI(g: Game, u: Unit, dt: number) {
  switch (u.kind) {
    case 'deer': {
      if (u.provoked && u.lastHit < 3) {
        u.fleeT = Math.max(u.fleeT, 1.2);
        const a = Math.atan2(u.x - u.provoked.x, u.z - u.provoked.z);
        const x = u.x + Math.sin(a) * 8, z = u.z + Math.cos(a) * 8;
        if (!g.blockedFor(x, z, false) && g.world.heightAt(x, z) > 0.3 && g.world.zoneAt(x, z) === u.zone) { u.path = [{ x, z }]; u.pi = 0; }
        const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle'; return;
      }
      // пугается людей рядом
      for (const o of near(g, u.x, u.z, 5, _nbB)) if (!o.dead && o.team === 'player' && (o.x - u.x) ** 2 + (o.z - u.z) ** 2 < 25 && o.prof !== 'hunter') { u.fleeT = 1; const a = Math.atan2(u.x - o.x, u.z - o.z); const fx = u.x + Math.sin(a) * 6, fz = u.z + Math.cos(a) * 6; if (g.world.zoneAt(fx, fz) === u.zone && !g.blockedFor(fx, fz, false)) { u.path = [{ x: fx, z: fz }]; u.pi = 0; } break; }
      wander(g, u, dt, 12, 0.4, true); return;
    }
    case 'boar': case 'bear': {
      const peace = g.techs.has('peace') ? 0.6 : 1;
      const warded = g.wardUntil > g.time;
      if (u.kind === 'bear' && !u.flags.hostile && !warded) {
        for (const o of near(g, u.x, u.z, 7.5 * peace, _nbB)) if (!o.dead && o.team === 'player' && dist(o.x, o.z, u.x, u.z) < 7.5 * peace) { u.flags.hostile = true; u.provoked = o; g.notify(_t('Медведь заметил ваших людей!'), 'warn'); break; }
      }
      if (u.flags.hostile) {
        const t = (u.provoked && !u.provoked.dead) ? u.provoked : acquireNearPlayer(g, u, 12);
        if (!t || dist(t.x, t.z, u.home.x, u.home.z) > 26 || (u.kind === 'boar' && dist(t.x, t.z, u.x, u.z) > 22)) { u.flags.hostile = false; u.provoked = null; u.target = null; return; }
        engage(g, u, t, dt); return;
      }
      wander(g, u, dt, u.kind === 'bear' ? 5 : 10, 0.4, true); return;
    }
    case 'leshy': leshyAI(g, u, dt); return;
  }
  wander(g, u, dt, 6, 0.4);
}
function acquireNearPlayer(g: Game, u: Unit, r: number): Unit | null {
  let best: Unit | null = null, bd = r * r;
  for (const t of near(g, u.x, u.z, r, _nbB)) { if (t.dead || t.team !== 'player' || t.flags.inTower) continue; const d = (t.x - u.x) ** 2 + (t.z - u.z) ** 2; if (d < bd) { bd = d; best = t; } }
  return best;
}
function leshyAI(g: Game, u: Unit, dt: number) {
  const st = g.flags.leshy as string;
  let target: Unit | null = null;
  if (st === 'hostile') target = acquireNearPlayer(g, u, 15);
  else if (st === 'wary') {
    for (const t of g.units) if (!t.dead && t.team === 'player' && t.prof === 'lumberjack' && dist(t.x, t.z, u.x, u.z) < 16 && t.zone === 6) { target = t; break; }
    if (u.provoked && !u.provoked.dead && dist(u.provoked.x, u.provoked.z, u.x, u.z) < 14) target = u.provoked;
  }
  if (target && dist(target.x, target.z, u.home.x, u.home.z) < 32) { u.flags.hostile = st === 'hostile'; engage(g, u, target, dt); return; }
  u.swing = 0;
  if (dist(u.x, u.z, u.home.x, u.home.z) > 6) { if (!u.path.length) moveTo(g, u, u.home.x, u.home.z); const m = stepMove(g, u, dt); u.state = m ? 'walk' : 'idle'; return; }
  wander(g, u, dt, 4, 0.35, false);
}
