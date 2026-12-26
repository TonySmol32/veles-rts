import * as THREE from 'three';
import type { Game } from './game';
import { Building, Unit, getUid, setUid } from './entities';
import { CAMP_PIECES, CAMP_FLOORS } from './campData';
import { CS, GW, GH } from './world';
import { FlameFx } from './burn';
import { face } from './ai';
import { tryAttack } from '../combat/combat';
import { dist } from './util';
import { _t } from '../i18n';

/* =====================================================================
   Лагерь разбойников. Модель public/models/razboi-camp.glb разрезана на узлы (tools/camp/split-camp.mjs):
   две вышки, две палатки (каждое здание разрушается — сгорает — отдельно), костёр, стол, ящики и мелкий скарб (неразрушаемы).
   Лагерь опущен в землю: плита под постройками осталась под землёй, видны только сами постройки.
   Начало лагеря стоит в углу клетки сетки (чётные координаты) — клетки проходимости посчитаны заранее (campData.ts):
   вокруг вышек, палаток, костра и стола персонажи ходят свободно, сквозь постройки — нет.
   ===================================================================== */

export const CAMP_TYPES: Record<string, string> = { towerL: 'campTowerL', towerR: 'campTowerR', tentA: 'campTentA', tentB: 'campTentB', fire: 'campFire', table: 'campTable', crates: 'campCrates', props: 'campProps' };
const ORDER = ['props', 'crates', 'table', 'fire', 'tentA', 'tentB', 'towerL', 'towerR'];
const ARCHER_HP = 70, ARCHER_RANGE = 15;

export interface CampOpts { units?: boolean; ids?: Record<string, number> }

export function spawnCamp(g: Game, ox: number, oz: number, opts: CampOpts = {}): Building[] {
  const keep = getUid();
  g.campOrigin = { x: ox, z: oz };
  // «земля» лагеря: срезаем бугры до нижней трети высот, чтобы постройки стояли ровно (плита модели ушла под землю)
  const hs: number[] = [];
  for (let dx = -8; dx <= 8; dx += 4) for (let dz = -8; dz <= 8; dz += 4) hs.push(g.world.heightAt(ox + dx, oz + dz));
  hs.sort((a, b) => a - b);
  const gh = Math.max(0.1, hs[Math.floor(hs.length * 0.3)]);
  g.world.flattenAt(ox, oz, 9.8, 9.2, gh);
  g.world.stampDirt(ox, oz, 9.5, 8.5); // двор лагеря — утоптанная земля
  const made: Building[] = [];
  for (const name of ORDER) {
    const d = CAMP_PIECES[name]; if (!d) continue;
    const idSaved = opts.ids?.[name]; if (idSaved) setUid(idSaved);
    const b = new Building(CAMP_TYPES[name], 0, 0, true);
    b.team = 'enemy'; b.piece = name;
    b.x = ox + d.x; b.z = oz + d.z; b.cx = Math.floor(b.x / CS); b.cz = Math.floor(b.z / CS);
    b.cells = [];
    for (const [i, j] of d.cells) { const cx = ox / CS + i, cz = oz / CS + j; if (cx >= 0 && cz >= 0 && cx < GW && cz < GH) b.cells.push(cz * GW + cx); }
    for (const idx of b.cells) if (g.world.landGrid[idx]) g.occ[idx] = b.id;
    const gy = Math.max(0.02, g.world.heightAt(b.x, b.z) - 0.02);
    b.group.position.set(b.x, gy, b.z);
    b.zone = g.world.zoneAt(b.x, b.z);
    b.top = d.h; b.door = { x: b.x, z: b.z + 3 };
    b.bar.position.set(0, d.h + 0.9, 0); b.bar.scale.setScalar(name.startsWith('tower') ? 1.1 : 0.9);
    b.scaffold.visible = false; b.group.userData.enemyBuilding = b;
    if (b.def.decor) { b.bar.visible = false; }
    for (const t of g.world.trees) if (t.amt > 0 && Math.abs(t.x - b.x) < d.h * 0.6 + 2.5 && Math.abs(t.z - b.z) < d.h * 0.6 + 2.5) { t.amt = 0; g.world.updateTree(t, g.seasonF % 4); }
    g.scene.add(b.group); g.enemyBuildings.push(b); made.push(b);
    if (name === 'fire') setupFire(g, b);
    if (name.startsWith('tower')) {
      b.floorY = (CAMP_FLOORS[name]?.[0]?.[0] ?? 2.5) + 0.03;
      if (opts.units !== false) {
        const a = g.spawnUnit('banditarcher', 'enemy', b.x, b.z);
        a.def = { ...a.def, range: ARCHER_RANGE, vision: 16 }; a.maxHp = a.hp = ARCHER_HP;
        a.flags.towerOf = b; a.y = gy + b.floorY; a.home = { x: b.x, z: b.z }; a.order = { type: 'guard' };
        b.archer = a;
      }
    }
  }
  setUid(Math.max(keep, getUid()));
  return made;
}

/** убрать лагерь (загрузка сохранения) */
export function clearCamp(g: Game) {
  for (const b of g.enemyBuildings) { g.burn.clear(b); g.scene.remove(b.group); for (const idx of b.cells) if (g.occ[idx] === b.id) g.occ[idx] = 0; }
  g.enemyBuildings = [];
}

function setupFire(g: Game, b: Building) {
  void g;
  const pts: [number, number, number][] = [[0, 0.15, 0], [0.22, 0.12, 0.1], [-0.2, 0.12, -0.12], [0.08, 0.1, -0.22], [-0.1, 0.1, 0.2]];
  const fx = new FlameFx(pts, 1.25, 7);
  fx.light = new THREE.PointLight(0xff9a40, 1.2, 15, 1.6); fx.light.position.set(0, 1.3, 0); fx.group.add(fx.light);
  b.group.add(fx.group); b.flames = fx;
}

/** разбойники: стража вокруг костра */
export function spawnCampGuards(g: Game, list: [string, number][]) {
  const f = g.enemyBuildings.find(b => b.piece === 'fire'), cx = f ? f.x : g.campOrigin.x, cz = f ? f.z : g.campOrigin.z;
  for (const [kind, n] of list) for (let i = 0; i < n; i++) {
    for (let k = 0; k < 40; k++) {
      const a = Math.random() * 6.28, r = 2.4 + Math.random() * 3.6, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      if (g.world.heightAt(x, z) < 0.3 || g.blockedFor(x, z, true) || g.world.zoneAt(x, z) !== g.world.zoneAt(cx, cz)) continue;
      const u = g.spawnUnit(kind, 'enemy', x, z); u.home = { x: cx, z: cz }; u.order = { type: 'guard' }; u.rot = Math.random() * 6.28; break;
    }
  }
}

/** ещё стоит что-то, что надо разрушить, чтобы взять лагерь (вышки и палатки) */
export const campStanding = (g: Game) => g.enemyBuildings.some(b => !b.dead && !b.def.decor);

/** здание лагеря сгорело */
export function onCampBuildingDestroyed(g: Game, b: Building) {
  const a = b.archer;
  if (a && !a.dead) { // вышка рухнула — лучник падает на землю и становится обычным стрелком
    delete a.flags.towerOf; a.y = Math.max(0, g.world.heightAt(a.x, a.z)); a.def = { ...a.def, range: 10 };
    a.hp = Math.max(8, a.hp * 0.6); a.x += (Math.random() - 0.5) * 2; a.z += 2;
    g.puff(a.x, a.y + 1, a.z, 'dust', 8);
  }
  b.archer = null;
  if (!campStanding(g) && !g.flags.banditTotemDown) {
    g.flags.banditTotemDown = true;
    g.notify(_t('Лагерь разбойников разорён! Путь к захвату земли открыт.'), 'good', false, { x: b.x, z: b.z });
    g.addRes('silver', 15, b.x, b.z, 'kill');
  }
}

let alertAt = -1e9;
/** покадровое обновление лагеря: костёр, дозор вышек (тревога стражи) */
export function updateCamp(g: Game, dt: number) {
  const now = performance.now() / 1000, night = 1 - g.lightLevel;
  for (const b of g.enemyBuildings.slice()) {
    if (b.dead) continue;
    if ((b.piece === 'fire' || b.piece === 'woodfire') && b.flames) {
      b.flames.update(now, 1, night);
      if (Math.random() < dt * 3) g.puff(b.x + (Math.random() - 0.5) * 0.4, b.group.position.y + 1.1, b.z + (Math.random() - 0.5) * 0.4, 'smoke', 1);
      if (Math.random() < dt * 5) g.puff(b.x + (Math.random() - 0.5) * 0.5, b.group.position.y + 0.6, b.z + (Math.random() - 0.5) * 0.5, 'spark', 1);
    }
    // туман войны: постройки лагеря показываются, когда область впервые попала в поле зрения (дальше остаются на карте)
    if (!b.group.userData.seen && g.cellVisible(b.x, b.z)) b.group.userData.seen = true;
    b.group.visible = !!b.group.userData.seen;
    if (!b.group.visible) continue;
    b.bar.visible = !b.def.decor && b.hp < b.maxHp * 0.995;
    if (b.bar.visible) { b.bar.quaternion.copy(g.camera.quaternion); }
    // дозор: вышка с лучником замечает чужих в пределах обзора (он меньше, чем у вашей башни) и поднимает стражу
    const a = b.archer;
    if (!a || a.dead || !b.def.vision) continue;
    b.watchT -= dt; if (b.watchT > 0) continue;
    b.watchT = 0.6;
    let best: Unit | null = null, bd = (b.def.vision * 1.0) ** 2;
    for (const u of g.units) { if (u.dead || u.team !== 'player' || u.flags.inTower) continue; const d = (u.x - b.x) ** 2 + (u.z - b.z) ** 2; if (d < bd) { bd = d; best = u; } }
    if (best) {
      if (!b.alarmOn && g.time - alertAt > 25) { alertAt = g.time; g.notify(_t('Дозорный разбойников поднял тревогу!'), 'warn', false, { x: b.x, z: b.z }); }
      b.alarmOn = true;
      for (const u of g.units) {
        if (u.dead || u.team !== 'enemy' || u.flags.towerOf || u.flags.scripted || !['bandit', 'banditarcher', 'ataman'].includes(u.kind)) continue;
        if (dist(u.home.x, u.home.z, b.x, b.z) > 28 || (u.target && !(u.target as any).dead)) continue;
        if (dist(u.x, u.z, best.x, best.z) < 40) u.target = best;
      }
    } else b.alarmOn = false;
  }
}

/** ИИ лучника на вышке: стоит на площадке, стреляет по ближайшему чужому. Сбить его могут только лучники (см. ai.ts → acquire / engage). */
export function towerArcherAI(g: Game, u: Unit, dt: number) {
  const b = u.flags.towerOf as Building;
  if (!b || b.dead) { delete u.flags.towerOf; return; }
  u.x = b.x; u.z = b.z; u.y = b.group.position.y + b.floorY; u.cb.kb = null; u.path = [];
  let best: Unit | null = null, bd = u.def.range * u.def.range;
  for (const t of g.units) { if (t.dead || t.team !== 'player' || t.flags.inTower) continue; const d = (t.x - u.x) ** 2 + (t.z - u.z) ** 2; if (d < bd) { bd = d; best = t; } }
  if (best) { u.target = best; face(u, best.x, best.z, dt); u.state = 'attack'; tryAttack(g.chost, u, best); }
  else { u.target = null; u.state = 'idle'; }
}

/* ---------- костёр разбойников в лесу (сюжет Новой земли, вторая глава) ----------
   Тот же костёр, что и в лагере (узел «fire» модели лагеря), но сам по себе: вокруг него стоят пятеро разбойников из шайки, что приходила за данью.
   Положение костра запоминается в g.flags.woodFire — при загрузке сохранения костёр ставится на то же место (save.ts). Сами разбойники сохраняются как обычные юниты. */
export const WOODFIRE_BAND = 'forestBand';

/** Подходящая поляна в районе: суша, проходимо, не у самого логова зверя (avoid — точки, от которых надо держаться подальше) */
function woodFireSpot(g: Game, zi: number, avoid: { x: number; z: number }[] = [{ x: 92, z: 86 }]): { x: number; z: number } {
  const c = g.zonePoint(zi);
  const okp = (x: number, z: number) => g.world.heightAt(x, z) > 0.45 && !g.blockedFor(x, z, true) && g.world.zoneAt(x, z) === zi && avoid.every(a => dist(x, z, a.x, a.z) > 14);
  // сначала ищем место, где вокруг костра хватает проходимой земли для всей шайки (камни и жилы вокруг не мешают встать)
  const roomy = (x: number, z: number) => { let n = 0; for (let k = 0; k < 12; k++) { const a = k / 12 * 6.283; if (okp(x + Math.cos(a) * 3.4, z + Math.sin(a) * 3.4)) n++; } return n >= 9; };
  for (const strict of [true, false]) for (let r = 0; r <= 24; r += 2) for (let k = 0; k < (r ? 14 : 1); k++) {
    const a = (k / 14) * 6.283 + r * 0.3, x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r;
    if (okp(x, z) && (!strict || roomy(x, z))) return { x, z };
  }
  return c;
}

/** поставить костёр (без людей); возвращает здание */
export function spawnWoodFire(g: Game, x: number, z: number): Building | null {
  const d = CAMP_PIECES.fire; if (!d) return null;
  const b = new Building(CAMP_TYPES.fire, 0, 0, true);
  b.team = 'enemy'; b.piece = 'woodfire';
  b.x = x; b.z = z; b.cx = Math.floor(x / CS); b.cz = Math.floor(z / CS);
  b.cells = [];
  const idx = b.cz * GW + b.cx;
  if (b.cx >= 0 && b.cz >= 0 && b.cx < GW && b.cz < GH && g.world.landGrid[idx]) { b.cells.push(idx); g.occ[idx] = b.id; }
  const gy = Math.max(0.02, g.world.heightAt(x, z) - 0.02);
  b.group.position.set(x, gy, z);
  b.zone = g.world.zoneAt(x, z);
  b.top = d.h; b.door = { x, z: z + 2 };
  b.bar.visible = false; b.scaffold.visible = false; b.group.userData.enemyBuilding = b;
  // поляна: деревья вокруг костра убираем, чтобы разбойникам было где встать
  for (const t of g.world.trees) if (t.amt > 0 && Math.hypot(t.x - x, t.z - z) < 6.2) { t.amt = 0; g.world.updateTree(t, g.seasonF % 4); }
  g.scene.add(b.group); g.enemyBuildings.push(b);
  setupFire(g, b);
  return b;
}

/** Костёр и пять разбойников вокруг него (4 бойца и стрелок). flag — метка шайки на юнитах, fireKey — где в g.flags запоминается положение костра */
function spawnBand(g: Game, zi: number, flag: string, fireKey: 'woodFire' | 'stoneFire', avoid?: { x: number; z: number }[]): { x: number; z: number } {
  const spot = woodFireSpot(g, zi, avoid);
  g.flags[fireKey] = { x: spot.x, z: spot.z };
  spawnWoodFire(g, spot.x, spot.z);
  const kinds = ['bandit', 'bandit', 'banditarcher', 'bandit', 'bandit'];
  kinds.forEach((kind, i) => {
    for (let k = 0; k < 40; k++) {
      const a = (i / kinds.length) * 6.283 + (k ? Math.random() * 0.5 : 0), r = k < 20 ? 2.8 + Math.random() * 0.8 : 2 + Math.random() * 4.5;
      const x = spot.x + Math.cos(a) * r, z = spot.z + Math.sin(a) * r;
      if (g.world.heightAt(x, z) < 0.3 || g.blockedFor(x, z, true)) continue;
      const u = g.spawnUnit(kind, 'enemy', x, z);
      u.home = { x: spot.x, z: spot.z }; u.order = { type: 'guard' }; u.rot = Math.atan2(spot.x - x, spot.z - z);
      u.flags[flag] = true;
      return;
    }
  });
  return spot;
}
/** костёр в соседнем лесу и пять разбойников вокруг него */
export function spawnForestBandits(g: Game, zi: number): { x: number; z: number } { return spawnBand(g, zi, WOODFIRE_BAND, 'woodFire'); }
/** костёр на каменных скалах (Железные горы) и пять разбойников; медвежья берлога (94, 16) остаётся в стороне */
export const STONEFIRE_BAND = 'stoneBand';
export function spawnStoneBandits(g: Game, zi: number): { x: number; z: number } { return spawnBand(g, zi, STONEFIRE_BAND, 'stoneFire', [{ x: 94, z: 16 }]); }
