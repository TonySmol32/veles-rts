/* Песочница: игра без сюжета. Никаких диалогов, событий и карты земель — только карта, открытые постройки, свободный захват районов и список задач.
   Выполнил все задачи — уровень пройден (можно продолжать играть). Две карты:
   · «grad»  — Первый Град (побережье, поляна, леса). В лесах: лагерь разбойников (район 5) и пещера волков (район 6).
   · «grove» — участок с рощей (Новая земля, 9 районов): лагерь разбойников (район 7) и Хозяин Рощи (район 6). */
import type { Game } from './game';
import { spawnCamp, spawnCampGuards } from './camp';
import { MAPCFG, SB_GRAD_BANDITS, SB_GRAD_DEN, SB_ROCKS, type Res } from './defs';
import { rng } from './util';
import { sfx } from './sfx';
import { _t } from '../i18n';

/** стартовые запасы песочницы — щедрее сюжетных */
const SB_RES: Partial<Record<Res, number>> = { food: 220, wood: 320, stone: 120, iron: 40, silver: 160, honey: 10, fur: 6, tools: 8 };

interface Item { id: string; text: string; check: (g: Game) => boolean }
interface Stage { title: string; items: Item[] }

const built = (g: Game, t: string) => (g.stats.built[t] ?? 0) >= 1;
const owned = (g: Game, z: number) => g.zones[z]?.owner === 1;
const noWolves = (g: Game) => !g.units.some(u => !u.dead && u.kind === 'wolf' && u.team === 'enemy');
const totemDown = (g: Game) => !!g.flags.banditTotemDown || (g.units.length > 0 && !g.banditTotemAlive());

const GRAD: Stage[] = [
  { title: _t('I. Развитие града'), items: [
    { id: 'pop', text: _t('Население достигло 12 человек'), check: g => g.stats.peakPop >= 12 },
    { id: 'market', text: _t('Постройте рынок'), check: g => built(g, 'market') },
    { id: 'forests', text: _t('Займите Северную и Южную чащи'), check: g => owned(g, 2) && owned(g, 3) },
  ] },
  { title: _t('II. Волчья пещера'), items: [
    { id: 'wolves', text: _t('Перебейте волчью стаю'), check: noWolves },
    { id: 'den', text: _t('Займите район «Волчья пещера»'), check: g => owned(g, 6) },
  ] },
  { title: _t('III. Лагерь разбойников'), items: [
    { id: 'army', text: _t('Соберите дружину (6 воинов)'), check: g => g.military >= 6 },
    { id: 'totem', text: _t('Разрушьте тотем разбойников'), check: totemDown },
    { id: 'camp', text: _t('Займите лагерь разбойников'), check: g => owned(g, 5) },
  ] },
];

const GROVE: Stage[] = [
  { title: _t('I. Развитие поселения'), items: [
    { id: 'berry', text: _t('Займите Ягодную поляну'), check: g => owned(g, 1) },
    { id: 'shore', text: _t('Займите Каменистый берег'), check: g => owned(g, 4) },
    { id: 'pop', text: _t('Население достигло 12 человек'), check: g => g.stats.peakPop >= 12 },
    { id: 'market', text: _t('Постройте рынок'), check: g => built(g, 'market') },
  ] },
  { title: _t('II. Лагерь разбойников'), items: [
    { id: 'army', text: _t('Соберите дружину (6 воинов)'), check: g => g.military >= 6 },
    { id: 'totem', text: _t('Разрушьте тотем разбойников'), check: totemDown },
    { id: 'camp', text: _t('Займите лагерь разбойников'), check: g => owned(g, 7) },
  ] },
  { title: _t('III. Хозяин Рощи'), items: [
    { id: 'exploreL', text: _t('Разведайте Древнюю чащу'), check: g => g.zones[6].explored > 0.2 },
    { id: 'leshy', text: _t('Решите судьбу Хозяина Рощи: договор или победа'), check: g => ['friendly', 'dead'].includes(g.flags.leshy) },
    { id: 'grove', text: _t('Займите Древнюю чащу'), check: g => owned(g, 6) },
  ] },
  { title: _t('IV. Древнее капище'), items: [
    { id: 'shrine', text: _t('Займите заброшенное капище'), check: g => owned(g, 8) },
  ] },
];

/** волки района (включая пещеры у горы): живые, враждебные */
const wolvesIn = (g: Game, zone: number) => g.units.filter(u => !u.dead && u.kind === 'wolf' && u.team === 'enemy' && u.zone === zone).length;

const ROCKS: Stage[] = [
  { title: _t('I. Стоянка у озера'), items: [
    { id: 'pop', text: _t('Население достигло 12 человек'), check: g => g.stats.peakPop >= 12 },
    { id: 'farm', text: _t('Постройте ферму'), check: g => built(g, 'farm') },
    { id: 'pier', text: _t('Постройте рыбацкую пристань у озера'), check: g => built(g, 'pier') },
  ] },
  { title: _t('II. Волчий лес'), items: [
    { id: 'wwolves', text: _t('Перебейте волков в лесу'), check: g => wolvesIn(g, 3) === 0 },
    { id: 'wood', text: _t('Займите Волчий лес'), check: g => owned(g, 3) },
  ] },
  { title: _t('III. Тёмная Гора'), items: [
    { id: 'army', text: _t('Соберите дружину (6 воинов)'), check: g => g.military >= 6 },
    { id: 'mwolves', text: _t('Перебейте всех волков у Тёмной Горы (4 пещеры)'), check: g => wolvesIn(g, 4) === 0 },
    { id: 'mine', text: _t('Захватите шахту: займите Тёмную Гору'), check: g => owned(g, 4) },
  ] },
];

const stagesOf = (): Stage[] => (MAPCFG.sandbox === 'grad' ? GRAD : MAPCFG.sandbox === 'rocks' ? ROCKS : GROVE);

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
  if (MAPCFG.sandbox === 'rocks' && !g.world.mineWood && g.buildings.some(b => b.type === 'mine' && b.done && !b.dead && b.zone === 4)) g.world.setMineWood(true);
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
  // лагерь разбойников (camp.ts): вышки, палатки, костёр и стража; пока стоят вышки и палатки, лагерь не взять
  spawnCamp(g, C.x, C.z);
  spawnCampGuards(g, [['bandit', 4], ['banditarcher', 2], ['ataman', 1]]);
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
  g.world.shrineScene?.setOrb(true, true);
  g.flags.leshy = 'wary'; g.flags.leshyMet = true; g.flags.leshyDecided = true; g.flags.seen_leshy = true;
  g.recalcCaps();
}

/** карта «Тёмные Скалы»: поселение у озера, волки в лесу и по четыре стаи у Тёмной Горы, дичь в лесу */
/** стартовые запасы Скального Града: скромные, еды в обрез — зиму без складов и помощи соседей не пережить */
const CLIFFS_RES: Partial<Record<Res, number>> = { food: 120, wood: 180, stone: 40, iron: 0, silver: 30, honey: 0, fur: 0, tools: 4 };
export function spawnSandboxRocks(g: Game) {
  const r = rng(515);
  Object.assign(g.res, MAPCFG.cliffs ? CLIFFS_RES : SB_RES);
  const T = SB_ROCKS.town;
  const th = g.spawnBuilding('townhall', Math.round(T.x / 2 - 4), Math.round(T.z / 2 - 4), true);
  g.townhall = th;
  for (let i = 0; i < 5; i++) { const u = g.spawnUnit('villager', 'player', th.x - 4 + i * 2, th.z + 7 + (i % 2), i % 2 === 1); u.flags.born = true; }
  for (let i = 0; i < 2; i++) { const u = g.spawnUnit('militia', 'player', th.x + 1 + i * 2, th.z + 9); u.prof = 'warrior'; }
  const d = g.spawnUnit('druzhinnik', 'player', th.x + 2, th.z + 8, false); d.prof = 'warrior';
  // волчья пещера в лесу (район 3) и четыре пещеры у горы (район 4)
  const W = SB_ROCKS.wolfwood;
  scatter(g, 'wolf', 'enemy', 4, W.x + 1, W.z + 3, 6, 3, r);
  const counts = [3, 3, 3, 3];
  SB_ROCKS.caves.forEach((c, i) => scatter(g, 'wolf', 'enemy', counts[i], c.x, c.z + 3, 5.5, 4, r));
  // дичь в лесу — она восполняется сама (Game.respawnPlan)
  scatter(g, 'deer', 'wild', 5, 28, 52, 14, 3, r); scatter(g, 'boar', 'wild', 3, 20, 48, 12, 3, r);
  g.recalcCaps();
}
