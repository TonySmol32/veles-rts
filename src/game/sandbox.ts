/* Песочница: игра без сюжета. Никаких диалогов, событий и карты земель — только карта, открытые постройки, свободный захват районов и список задач.
   Выполнил все задачи — уровень пройден (можно продолжать играть). Две карты:
   · «grad»  — Первый Град (побережье, поляна, леса). В лесах: лагерь разбойников (район 5) и пещера волков (район 6).
   · «grove» — участок с рощей (Новая земля, 9 районов): лагерь разбойников (район 7) и Хозяин Рощи (район 6). */
import type { Game } from './game';
import { MAPCFG, SB_GRAD_BANDITS, SB_GRAD_DEN, type Res } from './defs';
import { rng } from './util';
import { sfx } from './sfx';

/** стартовые запасы песочницы — щедрее сюжетных */
const SB_RES: Partial<Record<Res, number>> = { food: 220, wood: 320, stone: 120, iron: 40, silver: 160, honey: 10, fur: 6, tools: 8 };

interface Item { id: string; text: string; check: (g: Game) => boolean }
interface Stage { title: string; items: Item[] }

const built = (g: Game, t: string) => (g.stats.built[t] ?? 0) >= 1;
const owned = (g: Game, z: number) => g.zones[z]?.owner === 1;
const noWolves = (g: Game) => !g.units.some(u => !u.dead && u.kind === 'wolf' && u.team === 'enemy');
const totemDown = (g: Game) => !!g.flags.banditTotemDown || (g.units.length > 0 && !g.banditTotemAlive());

const GRAD: Stage[] = [
  { title: 'I. Развитие града', items: [
    { id: 'pop', text: 'Население достигло 12 человек', check: g => g.stats.peakPop >= 12 },
    { id: 'market', text: 'Постройте рынок', check: g => built(g, 'market') },
    { id: 'forests', text: 'Займите Северную и Южную чащи', check: g => owned(g, 2) && owned(g, 3) },
  ] },
  { title: 'II. Волчья пещера', items: [
    { id: 'wolves', text: 'Перебейте волчью стаю', check: noWolves },
    { id: 'den', text: 'Займите район «Волчья пещера»', check: g => owned(g, 6) },
  ] },
  { title: 'III. Лагерь разбойников', items: [
    { id: 'army', text: 'Соберите дружину (6 воинов)', check: g => g.military >= 6 },
    { id: 'totem', text: 'Разрушьте тотем разбойников', check: totemDown },
    { id: 'camp', text: 'Займите лагерь разбойников', check: g => owned(g, 5) },
  ] },
];

const GROVE: Stage[] = [
  { title: 'I. Развитие поселения', items: [
    { id: 'berry', text: 'Займите Ягодную поляну', check: g => owned(g, 1) },
    { id: 'shore', text: 'Займите Каменистый берег', check: g => owned(g, 4) },
    { id: 'pop', text: 'Население достигло 12 человек', check: g => g.stats.peakPop >= 12 },
    { id: 'market', text: 'Постройте рынок', check: g => built(g, 'market') },
  ] },
  { title: 'II. Лагерь разбойников', items: [
    { id: 'army', text: 'Соберите дружину (6 воинов)', check: g => g.military >= 6 },
    { id: 'totem', text: 'Разрушьте тотем разбойников', check: totemDown },
    { id: 'camp', text: 'Займите лагерь разбойников', check: g => owned(g, 7) },
  ] },
  { title: 'III. Хозяин Рощи', items: [
    { id: 'exploreL', text: 'Разведайте Древнюю чащу', check: g => g.zones[6].explored > 0.2 },
    { id: 'leshy', text: 'Решите судьбу Хозяина Рощи: договор или победа', check: g => ['friendly', 'dead'].includes(g.flags.leshy) },
    { id: 'grove', text: 'Займите Древнюю чащу', check: g => owned(g, 6) },
  ] },
  { title: 'IV. Древнее капище', items: [
    { id: 'shrine', text: 'Займите заброшенное капище', check: g => owned(g, 8) },
  ] },
];

const stagesOf = (): Stage[] => (MAPCFG.sandbox === 'grad' ? GRAD : GROVE);

/** список задач для HUD (вызывается из initStory) */
export function sandboxObjectives(): Game['objectives'] {
  return stagesOf().map((s, i) => ({ stage: i, title: s.title, items: s.items.map(it => ({ id: it.id, text: it.text, done: false, vis: true })) }));
}

/** Задачи «зачёркиваются» по мере выполнения; все выполнены — победа. Вызывается каждый игровой тик вместо сюжета. */
export function updateSandbox(g: Game, dt: number) {
  const f = g.flags;
  f._sbT = (f._sbT ?? 0) - dt;
  if (f._sbT > 0) return;
  f._sbT = 0.5;
  const stages = stagesOf();
  let cur = -1;
  g.objectives.forEach((st, i) => {
    let fresh = 0;
    st.items.forEach((it, k) => {
      const def = stages[i]?.items[k];
      if (!def || it.done) return;
      if (g.started && def.check(g)) { it.done = true; fresh++; }
    });
    if (fresh && g.started) { sfx.onQuest(); if (st.items.every(it => it.done)) sfx.onStage(); }
    if (cur < 0 && st.items.some(it => !it.done)) cur = i;
  });
  g.stageIdx = cur < 0 ? g.objectives.length : cur;
  if (!g.over && g.started && g.objectives.length && g.objectives.every(st => st.items.every(it => it.done))) g.finish('win');
  if (!g.over && g.pop === 0 && g.time > 5) g.finish('lose');
}

/** расставить отряд юнитов в круге вокруг точки (только суша и нужный район) */
function scatter(g: Game, kind: string, team: 'enemy' | 'wild', n: number, cx: number, cz: number, rad: number, zone: number, r: () => number) {
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 30; k++) {
      const a = r() * 6.28, rr = r() * rad, x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
      if (g.world.heightAt(x, z) < 0.35 || g.world.zoneAt(x, z) !== zone || g.blockedFor(x, z, false)) continue;
      const u = g.spawnUnit(kind, team, x, z); u.home = { x: cx, z: cz };
      if (team === 'enemy') u.order = { type: 'guard' };
      break;
    }
  }
}

/** карта Первого Града: разбойники и волки в лесах, дичь по всей округе, всё открыто */
export function spawnSandboxGrad(g: Game) {
  const r = rng(2024);
  Object.assign(g.res, SB_RES);
  const C = SB_GRAD_BANDITS, D = SB_GRAD_DEN;
  scatter(g, 'bandit', 'enemy', 4, C.x, C.z, 5, 5, r);
  scatter(g, 'banditarcher', 'enemy', 2, C.x, C.z - 1, 4, 5, r);
  scatter(g, 'ataman', 'enemy', 1, C.x + 1, C.z - 2, 1, 5, r);
  // тотем у входа в лагерь: пока он цел, лагерь не взять
  for (const [dx, dz] of [[-4.5, 5.5], [5.5, 6], [-6.5, 0.5], [0, 7]]) {
    const x = C.x + dx, z = C.z + dz;
    if (g.world.heightAt(x, z) < 0.35 || g.world.zoneAt(x, z) !== 5) continue;
    const t = g.spawnUnit('totem', 'enemy', x, z); t.home = { x, z }; t.rot = -0.7; break;
  }
  scatter(g, 'wolf', 'enemy', 5, D.x, D.z, 6, 6, r);
  // дичь: охотничьи дворы и пристани сразу найдут себе дело
  scatter(g, 'deer', 'wild', 4, 84, 58, 16, 1, r);
  scatter(g, 'deer', 'wild', 3, 66, 14, 12, 2, r); scatter(g, 'boar', 'wild', 2, 70, 16, 10, 2, r);
  scatter(g, 'deer', 'wild', 3, 66, 98, 12, 3, r); scatter(g, 'boar', 'wild', 2, 62, 96, 10, 3, r);
  scatter(g, 'deer', 'wild', 3, 136, 56, 12, 4, r);
  scatter(g, 'deer', 'wild', 3, 34, 12, 10, 7, r); scatter(g, 'deer', 'wild', 3, 34, 100, 10, 8, r);
  g.recalcCaps();
}

/** карта с рощей: обычный мир, но капище открыто, а Хозяин Рощи сразу известен (с ним можно договориться или сразиться) */
export function setupSandboxGrove(g: Game) {
  Object.assign(g.res, SB_RES);
  g.flags.shrineUnlocked = true;
  (g.world.specials.barrier as { visible: boolean }).visible = false;
  g.setShrineBlock(false);
  g.flags.leshy = 'wary'; g.flags.leshyMet = true; g.flags.leshyDecided = true; g.flags.seen_leshy = true;
  g.recalcCaps();
}
