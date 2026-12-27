/* =====================================================================
   Торговая пристань (сюжет «Торговый Град», Первый Град).

   • Стройка. Уникальное здание строится ВРУЧНУЮ: игрок выделяет стройку и «довозит» в неё ресурсы из своих запасов (дерево, камень, железо).
     Привезённое хранится в g.flags.pierHave, доля готовности (= доля привезённого) показывается на стройке; когда привезено всё — пристань готова.
     Стройку ставит кат-сцена с ладьёй (cutscene.ts → playTradeShip) на побережье у нашей ладьи; всё, что стояло на этом месте, сносится.
   • Готовая пристань (g.flags.pierBuilt): рынок приносит втрое больше серебра (ai.ts), казна вмещает больше (game.recalcCaps)
     и время от времени к пирсу приплывают ладьи с гостями — чужими крестьянами и купцами (guests.ts). Они сходят по сходням, гуляют по граду,
     заходят в рынок и на пристань, а потом возвращаются на борт, и ладья уходит.
   ===================================================================== */
import * as THREE from 'three';
import type { Game } from './game';
import type { Building, Unit } from './entities';
import { BDEFS, MAPCFG, type Res } from './defs';
import { CS, GW } from './world';
import { makeLadya, LADYA_WATERLINE, rowLadya } from './ladya';
import { GUEST_KINDS, guestQueue, retireGuest, spawnGuest, type GStep, type GuestKind } from './guests';
import { _t } from '../i18n';

export const PIER_RES: Res[] = ['iron', 'wood', 'stone'];
const WATER = 0.23;

export const pierBuilding = (g: Game): Building | null => g.buildings.find(b => b.type === 'tradepier' && !b.dead) ?? null;
export function pierHave(g: Game): Record<string, number> { return (g.flags.pierHave ??= { iron: 0, wood: 0, stone: 0 }); }
export function pierTotals(g: Game) {
  const cost = BDEFS.tradepier.cost as Record<string, number>, have = pierHave(g);
  let need = 0, got = 0;
  for (const k of Object.keys(cost)) { need += cost[k]; got += Math.min(cost[k], have[k] ?? 0); }
  return { cost, have, need, got, frac: need ? got / need : 1 };
}
/** сколько ещё можно довезти этого ресурса */
export const pierLeft = (g: Game, r: Res) => Math.max(0, ((BDEFS.tradepier.cost as Record<string, number>)[r] ?? 0) - (pierHave(g)[r] ?? 0));

/** Привезти на стройку ресурс из запасов града. Возвращает, сколько реально привезли. */
export function depositToPier(g: Game, r: Res, n: number): number {
  const b = pierBuilding(g); if (!b || b.done) return 0;
  const take = Math.floor(Math.min(n, pierLeft(g, r), g.res[r]));
  if (take <= 0) { g.notify(g.res[r] < 1 ? _t('На складе нет нужного ресурса') : _t('Этого ресурса на стройку больше не нужно'), 'warn'); return 0; }
  g.pay({ [r]: take } as Partial<Record<Res, number>>, 'pier');
  pierHave(g)[r] = (pierHave(g)[r] ?? 0) + take;
  g.puff(b.x, 1.2, b.z, 'dust', 6);
  siteTick(g, b);
  g.emit();
  return take;
}

/* ------------------------------------------------------------ место стройки ------------------------------------------------------------ */
/** Ищем место на берегу (район 0) у нашей ладьи: 4×5 клеток суши, западный край — у самой воды. Здание поворачивается лицом на запад (rot 3). */
export function findPierSite(g: Game): { cx: number; cz: number; rot: number } | null {
  // место выбирается один раз и запоминается (в сохранении): рынок Первого Града (marketSpot.ts) ставят рядом, но вне этого места
  const saved = g.flags.pierPlan as { cx: number; cz: number; rot: number } | undefined;
  if (saved && Number.isFinite(saved.cx) && Number.isFinite(saved.cz)) return saved;
  const site = computePierSite(g);
  if (site) g.flags.pierPlan = { ...site };
  return site;
}
function computePierSite(g: Game): { cx: number; cz: number; rot: number } | null {
  const w = g.world, FW = 4, FH = 5;
  let best: { cx: number; cz: number } | null = null, bs = 1e9;
  const ok = (cx: number, cz: number, strictZone: boolean) => {
    let hmin = 99, hmax = -99;
    for (let j = 0; j < FH; j++) for (let i = 0; i < FW; i++) {
      const idx = (cz + j) * GW + cx + i;
      if (!w.landGrid[idx] || w.block[idx] || (strictZone && w.zoneGrid[idx] !== 0)) return false;
      const h = w.heightAt((cx + i + 0.5) * CS, (cz + j + 0.5) * CS); hmin = Math.min(hmin, h); hmax = Math.max(hmax, h);
    }
    if (hmax - hmin > 2.4) return false;
    // с запада — вода: пристань уходит в море
    for (let j = 0; j < FH; j++) if (w.landGrid[(cz + j) * GW + cx - 1]) return false;
    const x = (cx + FW / 2) * CS, z = (cz + FH / 2) * CS;
    for (const b of g.buildings) if (!b.dead && b.type === 'townhall' && Math.hypot(b.x - x, b.z - z) < 12) return false;
    return true;
  };
  for (const strict of [true, false]) {
    for (let cz = 16; cz <= 38; cz++) for (let cx = 4; cx < 40; cx++) {
      if (!ok(cx, cz, strict)) continue;
      const z = (cz + FH / 2) * CS, sc = Math.abs(z - 60) + cx * 0.05;
      if (sc < bs) { bs = sc; best = { cx, cz }; }
      break; // первая «береговая» клетка в строке
    }
    if (best) break;
  }
  return best ? { ...best, rot: 3 } : null;
}

export interface Demolished { type: string; name: string; worker: Unit | null }
/** Поставить стройку. Всё, что стояло на месте, сносится (кроме градницы) — возвращаем список снесённого (рыбак пожалуется). */
export function startPierSite(g: Game): { b: Building | null; removed: Demolished[] } {
  const ex = pierBuilding(g); if (ex) return { b: ex, removed: [] };
  const site = findPierSite(g); if (!site) return { b: null, removed: [] };
  const removed: Demolished[] = [];
  const x0 = site.cx - 1, x1 = site.cx + 4 + 1, z0 = site.cz - 1, z1 = site.cz + 5 + 1; // с запасом в клетку
  for (const o of [...g.buildings]) {
    if (o.dead || o.type === 'townhall' || o.def.wall || o.def.gate) continue;
    if (o.cx + o.w <= x0 || o.cx >= x1 || o.cz + o.h <= z0 || o.cz >= z1) continue;
    const worker = o.workers.find(u => !u.dead) ?? null;
    removed.push({ type: o.type, name: o.def.name, worker });
    g.refund(o.def.cost, 0.5);
    g.destroyBuilding(o, true);
  }
  const b = g.spawnBuilding('tradepier', site.cx, site.cz, false, site.rot);
  b.setProgress(Math.max(0.06, pierTotals(g).frac));
  g.puff(b.x, 1.5, b.z, 'dust', 26);
  g.flags.pierSite = { cx: site.cx, cz: site.cz };
  g.emit();
  return { b, removed };
}

let swapT = 0;
/** Каждый тик стройки: прогресс = доля привезённого; достроено, когда привезено всё */
export function siteTick(g: Game, b: Building) {
  if (b.done || b.dead) return;
  const t = pierTotals(g);
  if (Math.abs(b.progress - t.frac) > 0.002) b.setProgress(Math.max(0.06, t.frac));
  if ((swapT += 1) % 120 === 0 && b.model.userData.standin) b.swapModel();
  if (t.frac >= 0.9999) completePier(g, b);
}
function completePier(g: Game, b: Building) {
  g.flags.pierBuilt = true;
  g.onBuilt(b); // done, статистика, склады; здесь же пересчитается вместимость казны
  g.recalcCaps();
  g.puff(b.x, 2, b.z, 'gold', 30);
  g.notify(_t('Торговая пристань построена! Рынок приносит втрое больше серебра, казна вмещает больше. К пирсу будут приплывать гости.'), 'good', true);
  g.emit();
}

/* ------------------------------------------------------------ геометрия пристани ------------------------------------------------------------ */
/** из системы координат модели пристани (лицо +Z — в море) в мировую */
export function pierToWorld(b: Building, lx: number, lz: number) {
  const a = b.rot * Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
  return { x: b.x + lx * c + lz * s, z: b.z - lx * s + lz * c };
}
/** высота настила пристани над миром */
export const pierDeckY = (b: Building) => b.group.position.y + 0.62;

/* ------------------------------------------------------------ ладьи ------------------------------------------------------------ */
const TINTS = [0xffffff, 0xcde0ff, 0xffe0b8, 0xd6f5cf, 0xf1d1ee];
export function makeShip(variant: number): THREE.Group {
  const grp = makeLadya();
  const tint = new THREE.Color(TINTS[variant % TINTS.length]);
  if (variant % TINTS.length) grp.traverse(o => {
    const m = o as THREE.Mesh; if (!m.isMesh) return;
    const mat = (m.material as THREE.MeshStandardMaterial).clone(); mat.color.multiply(tint); m.material = mat;
  });
  const holder = new THREE.Group(); holder.add(grp);
  holder.userData.hull = grp;
  return holder;
}
/** поставить ладью: x, z — центр, yaw — поворот (нос — в +X при yaw 0), t — время для качки */
export function poseShip(h: THREE.Group, x: number, z: number, yaw: number, t: number, moored = false) {
  const k = moored ? 0.35 : 1;
  h.position.set(x, WATER - LADYA_WATERLINE + Math.sin(t * 1.3) * 0.05 * k, z);
  h.rotation.set(Math.sin(t * 0.9) * 0.012 * k, yaw, Math.sin(t * 1.1 + 1) * 0.02 * k);
  if (h.userData.hull) rowLadya(h.userData.hull, t, !moored); // плывёт — вёсла гребут, у причала — лежат на бортах
  h.updateMatrixWorld(true);
}
export const SHIP_DECK_Y = WATER - LADYA_WATERLINE + 1.0;
/** сдвинуть точку из системы корабля (нос +X, борт ±Z) в мировую при повороте yaw */
export function shipToWorld(x: number, z: number, yaw: number, lx: number, lz: number) {
  return { x: x + lx * Math.cos(yaw) + lz * Math.sin(yaw), z: z - lx * Math.sin(yaw) + lz * Math.cos(yaw) };
}
const ease = (k: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, k)), 2.2);
const lerpAng = (a: number, b: number, k: number) => { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return a + d * k; };

/** Заплыв: позиция и поворот по пути from → to (кривая), t в 0..1; в конце ладья выравнивается на endYaw */
export function sailPose(from: { x: number; z: number }, to: { x: number; z: number }, endYaw: number, t: number) {
  const k = ease(t), x = from.x + (to.x - from.x) * k, z = from.z + (to.z - from.z) * k;
  const head = -Math.atan2(to.z - from.z, to.x - from.x);
  return { x, z, yaw: lerpAng(head, endYaw, Math.min(1, Math.max(0, (t - 0.55) / 0.45))) };
}

/* ------------------------------------------------------------ визиты гостей ------------------------------------------------------------ */
interface Visit {
  ship: THREE.Group; phase: 'in' | 'moored' | 'out'; t: number; clock: number; guests: Unit[];
  from: { x: number; z: number }; dock: { x: number; z: number }; variant: number; sentOff: boolean; plank: THREE.Mesh | null;
}
interface HState { next: number; visit: Visit | null; ships: number }
const state = new WeakMap<Game, HState>();
const rnd = Math.random;

const DOCK = { lx: 3.55, lz: 12.5 }; // где в системе пристани стоит ладья: сбоку от настила, нос к берегу

/** гости сходят на пристань и гуляют */
function disembark(g: Game, b: Building, v: Visit) {
  const n = 3 + Math.floor(rnd() * 3);
  const kinds = [...GUEST_KINDS].sort(() => rnd() - 0.5);
  const dy = pierDeckY(b);
  const market = g.buildings.find(o => o.type === 'market' && o.done && !o.dead) ?? null;
  const base = pierToWorld(b, 0, 4.3);
  for (let i = 0; i < n; i++) {
    const kind: GuestKind = i === 0 ? GUEST_KINDS[0] : kinds[i % kinds.length];
    const lx = -2.4 + i * 1.15, lz = (i % 2 ? 0.5 : -0.5);
    const p = shipToWorld(v.dock.x, v.dock.z, 0, lx, lz);
    const u = spawnGuest(g, kind, p.x, p.z, SHIP_DECK_Y);
    const q = guestQueue(u);
    // с палубы на настил (по сходням), потом по пирсу к берегу
    const edge = pierToWorld(b, 1.1, DOCK.lz + (i - n / 2) * 0.9);
    q.push({ k: 'wait', t: i * 1.4 + 0.5 });
    q.push({ k: 'free', x: edge.x, z: edge.z, y: dy });
    const mid = pierToWorld(b, 0, 8);
    q.push({ k: 'free', x: mid.x, z: mid.z, y: dy }, { k: 'free', x: base.x, z: base.z, y: Math.max(0, g.world.heightAt(base.x, base.z)) });
    // по городу: пристань, рынок, площадь
    const front = pierToWorld(b, 0, -5.3);
    q.push({ k: 'enter', x: front.x, z: front.z, t: 4 + rnd() * 4 });
    if (market) q.push({ k: 'enter', x: market.door.x, z: market.door.z, t: 5 + rnd() * 5 });
    const th = g.townhall;
    for (let k = 0; k < 2; k++) {
      const a = rnd() * 6.28, r = 5 + rnd() * 9, cx = (th?.x ?? b.x + 20) * 0.35 + (market?.x ?? b.x + 12) * 0.65;
      const cz = (th?.z ?? b.z) * 0.35 + (market?.z ?? b.z) * 0.65;
      q.push({ k: 'go', x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r }, { k: 'wait', t: 2 + rnd() * 4 });
    }
    if (market && rnd() < 0.7) q.push({ k: 'enter', x: market.door.x, z: market.door.z, t: 4 + rnd() * 4 });
    u.flags.gHome = i; // порядок возвращения
    v.guests.push(u);
  }
  g.notify(_t('К пристани причалила ладья с гостями'), 'info', true);
}
/** когда гости нагулялись — идут обратно на борт */
function board(b: Building, v: Visit) {
  const dy = pierDeckY(b);
  for (const u of v.guests) {
    if (u.dead) continue;
    const q = guestQueue(u);
    q.length = 0; u.flags.gS = false; u.flags.cutHidden = false; u.group.visible = true;
    const base = pierToWorld(b, 0, 4.3), mid = pierToWorld(b, 0, 8), edge = pierToWorld(b, 1.1, DOCK.lz + (rnd() - 0.5) * 3);
    const deck = shipToWorld(v.dock.x, v.dock.z, 0, -2 + rnd() * 4, rnd() - 0.5);
    q.push({ k: 'go', x: base.x, z: base.z }, { k: 'free', x: mid.x, z: mid.z, y: dy }, { k: 'free', x: edge.x, z: edge.z, y: dy },
      { k: 'free', x: deck.x, z: deck.z, y: SHIP_DECK_Y }, { k: 'gone' } as GStep);
  }
}

function startVisit(g: Game, b: Building, h: HState) {
  const dock = pierToWorld(b, DOCK.lx, DOCK.lz);
  const variant = h.ships++ % TINTS.length;
  const ship = makeShip(variant);
  const from = { x: Math.max(-8, dock.x - 34), z: dock.z + 14 + rnd() * 6 };
  const s0 = sailPose(from, dock, 0, 0);
  poseShip(ship, s0.x, s0.z, s0.yaw, 0);
  g.scene.add(ship);
  // сходни — доска от борта к настилу
  const pa = shipToWorld(dock.x, dock.z, 0, 0, 0);
  const plank = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.08, 1.0), new THREE.MeshStandardMaterial({ color: 0x8a6a42, roughness: 0.9 }));
  const edge = pierToWorld(b, 1.5, DOCK.lz); plank.position.set((edge.x + pa.x) / 2, pierDeckY(b) - 0.05, edge.z); plank.castShadow = true; plank.visible = false;
  g.scene.add(plank); plank.updateMatrixWorld(true);
  h.visit = { ship, phase: 'in', t: 0, clock: 0, guests: [], from, dock, variant, sentOff: false, plank };
}
function endVisit(g: Game, h: HState) {
  const v = h.visit; if (!v) return;
  for (const u of v.guests) retireGuest(g, u);
  g.scene.remove(v.ship); if (v.plank) { g.scene.remove(v.plank); v.plank.geometry.dispose(); }
  h.visit = null;
}

/** Раз в шаг игры (game.step → updateHarbor) */
export function updateHarbor(g: Game, dt: number) {
  if (!MAPCFG.tutorial || !MAPCFG.free || MAPCFG.sandbox || g.tut) return;
  const b = pierBuilding(g);
  if (!b) return;
  if (!b.done) { siteTick(g, b); return; }
  if (!g.flags.pierBuilt) { g.flags.pierBuilt = true; g.recalcCaps(); }
  let h = state.get(g);
  if (!h) { h = { next: 18, visit: null, ships: Math.floor(rnd() * 5) }; state.set(g, h); }
  if (!g.started || g.over || g.cut?.active) return;
  const v = h.visit;
  if (!v) {
    h.next -= dt;
    if (h.next <= 0) { h.next = 75 + rnd() * 70; startVisit(g, b, h); }
    return;
  }
  v.clock += dt;
  const gt = g.time;
  if (v.phase === 'in') {
    v.t += dt / 14;
    const p = sailPose(v.from, v.dock, 0, v.t);
    poseShip(v.ship, p.x, p.z, p.yaw, gt);
    if (v.t >= 1) { v.phase = 'moored'; v.clock = 0; if (v.plank) v.plank.visible = true; disembark(g, b, v); }
  } else if (v.phase === 'moored') {
    poseShip(v.ship, v.dock.x, v.dock.z, 0, gt, true);
    v.guests = v.guests.filter(u => !u.dead);
    if (!v.sentOff && v.clock > 70 + v.guests.length * 4) { v.sentOff = true; board(b, v); }
    if (v.sentOff && (v.guests.length === 0 || v.clock > 170)) { v.phase = 'out'; v.t = 0; if (v.plank) v.plank.visible = false; for (const u of v.guests) retireGuest(g, u); v.guests = []; }
  } else {
    v.t += dt / 12;
    const to = { x: v.dock.x - 30, z: v.dock.z + 16 };
    const k = ease(v.t * 0.9 + 0.02), x = v.dock.x + (to.x - v.dock.x) * k, z = v.dock.z + (to.z - v.dock.z) * k;
    const yaw = -Math.atan2(to.z - v.dock.z, to.x - v.dock.x) * Math.min(1, v.t * 2.5);
    poseShip(v.ship, x, z, yaw, gt);
    if (v.t >= 1) endVisit(g, h);
  }
}
