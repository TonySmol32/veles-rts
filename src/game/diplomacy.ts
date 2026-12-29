import type { Game } from './game';
import { banditZoneId, type Cost, isSandbox } from './defs';
import { offerLeshy } from './story';
import { dist } from './util';
import { _t } from '../i18n';

export const PRINCE_NAME = _t('Князь Всеволод');
export const clampRel = (v: number) => Math.max(0, Math.min(100, v));

/* ---------- Князь ---------- */
export function princeTier(rel: number): { name: string; color: string; text: string } {
  if (rel < 20) return { name: _t('Опала'), color: '#ff7a6a', text: _t('Князь гневается на ваше молчание.') };
  if (rel < 40) return { name: _t('Прохладно'), color: '#ffb36a', text: _t('Князь помнит о вас, но без особой радости.') };
  if (rel < 60) return { name: _t('Ровно'), color: '#e8d27a', text: _t('Князь ждёт вестей и подношений.') };
  if (rel < 80) return { name: _t('Дружественно'), color: '#9fe08a', text: _t('Князь доволен новой землёй и щедр на слово.') };
  return { name: _t('Милость князя'), color: '#7ee0ff', text: _t('Князь считает вас верным удельным владельцем.') };
}

export const FUR_GIFTS = [{ n: 3, rel: 7 }, { n: 10, rel: 26 }];
export function giftFur(g: Game, i: number): boolean {
  const o = FUR_GIFTS[i];
  if (g.res.fur < o.n) { g.notify(_t('Не хватает мехов'), 'warn'); return false; }
  g.pay({ fur: o.n }, 'diplomacy');
  g.princeRel = clampRel(g.princeRel + o.rel);
  g.notify(_t('{0} принял дар: {1} мех. Расположение +{2}', PRINCE_NAME, o.n, o.rel), 'good');
  return true;
}

export interface RetinueTier { id: string; name: string; kind: string; n: number; silver: number; minRel: number; cd: number; relCost: number; desc: string }
export const RETINUE: RetinueTier[] = [
  { id: 'small', name: _t('Малая дружина'), kind: 'druzhinnik', n: 2, silver: 45, minRel: 25, cd: 90, relCost: 4, desc: _t('2 княжьих дружинника') },
  { id: 'large', name: _t('Большая дружина'), kind: 'druzhinnik', n: 4, silver: 110, minRel: 55, cd: 150, relCost: 8, desc: _t('4 княжьих дружинника') },
  { id: 'bogatyr', name: _t('Богатырь на подмогу'), kind: 'bogatyr', n: 1, silver: 170, minRel: 80, cd: 220, relCost: 10, desc: _t('Один могучий богатырь') },
];
export const retinuePrice = (g: Game, t: RetinueTier) => Math.round(t.silver * (g.princeRel >= 70 ? 0.8 : 1));
export function retinueBlock(g: Game, t: RetinueTier): string | null {
  if (g.princeRel < t.minRel) return _t('Нужно расположение князя: {0}', t.minRel);
  if (g.time < g.princeCd) return _t('Князь ещё собирает людей: {0} с', Math.ceil(g.princeCd - g.time));
  if (g.res.silver < retinuePrice(g, t)) return _t('Нужно серебра: {0}', retinuePrice(g, t));
  return null;
}
export function requestRetinue(g: Game, t: RetinueTier): boolean {
  const err = retinueBlock(g, t);
  if (err) { g.notify(err, 'warn'); return false; }
  g.pay({ silver: retinuePrice(g, t) }, 'diplomacy');
  g.princeCd = g.time + t.cd;
  g.princeRel = clampRel(g.princeRel - t.relCost);
  const th = g.townhall;
  for (let i = 0; i < t.n; i++) {
    const u = g.spawnUnit(t.kind, 'player', th.door.x + (i - t.n / 2) * 1.6 + 0.8, th.door.z + 3 + (i % 2), false);
    u.prof = 'warrior'; u.home = { x: u.x, z: u.z }; g.applyTechsTo(u); u.hp = u.maxHp;
    g.puff(u.x, 1.5, u.z, 'gold', 8);
  }
  g.notify(_t('{0} прислал подмогу: {1}', PRINCE_NAME, t.desc), 'good');
  return true;
}

/* ---------- Хозяин Рощи ---------- */
export function leshyKnown(g: Game) { return !!(g.flags.seen_leshy || g.flags.leshyMet || g.flags.leshyDecided); }
export interface Gift { id: string; name: string; cost: Cost; mul: number; dur: number; desc: string }
export const LESHY_HONEY: Gift[] = [
  { id: 'h1', name: _t('Горшочек мёда'), cost: { honey: 3 }, mul: 1.2, dur: 180, desc: _t('+20% дерева на 3 мин') },
  { id: 'h2', name: _t('Борть мёда'), cost: { honey: 8 }, mul: 1.4, dur: 360, desc: _t('+40% дерева на 6 мин') },
];
export const LESHY_SPIRIT: Gift[] = [
  { id: 's1', name: _t('Малое подношение'), cost: { spirit: 10 }, mul: 1.25, dur: 180, desc: _t('Плодородие полей +25% на 3 мин') },
  { id: 's2', name: _t('Великое подношение'), cost: { spirit: 25 }, mul: 1.5, dur: 360, desc: _t('Плодородие полей +50% на 6 мин') },
];
const leshyUnit = (g: Game) => g.units.find(u => u.kind === 'leshy' && !u.dead);
function leshyFx(g: Game) { const le = leshyUnit(g); if (le) g.puff(le.x, 2.5, le.z, 'heal', 10); }

export function giftLeshyHoney(g: Game, gift: Gift): boolean {
  if (g.flags.leshy !== 'friendly') return false;
  if (!g.canAfford(gift.cost)) { g.notify(_t('Не хватает мёда'), 'warn'); return false; }
  g.pay(gift.cost, 'diplomacy');
  const prevW = g.woodBoostUntil > g.time ? g.woodBoostMul : 1;
  g.woodBoostUntil = Math.min(g.time + 720, Math.max(g.time, g.woodBoostUntil) + gift.dur);
  g.woodBoostMul = Math.max(prevW, gift.mul);
  g.notify(_t('Хозяин Рощи доволен: деревья растут быстрее — лесорубам прибавка!'), 'good'); leshyFx(g);
  return true;
}
export function giftLeshySpirit(g: Game, gift: Gift): boolean {
  if (g.flags.leshy !== 'friendly') return false;
  if (!g.canAfford(gift.cost)) { g.notify(_t('Не хватает духовной силы'), 'warn'); return false; }
  g.pay(gift.cost, 'diplomacy');
  const prevF = g.fertileUntil > g.time ? g.fertileMul : 1;
  g.fertileUntil = Math.min(g.time + 720, Math.max(g.time, g.fertileUntil) + gift.dur);
  g.fertileMul = Math.max(prevF, gift.mul);
  g.notify(_t('Хозяин Рощи благословил землю: поля плодороднее!'), 'good'); leshyFx(g);
  return true;
}
export function appeaseLeshy(g: Game): boolean {
  const st = g.flags.leshy as string, le = leshyUnit(g);
  if (st === 'wary') {
    if (g.res.honey < 8) { g.notify(_t('Нужно 8 мёда'), 'warn'); return false; }
    g.pay({ honey: 8 }, 'diplomacy');
    g.flags.leshy = 'friendly'; g.pactWood = 1.25;
    if (le) { le.flags.hostile = false; le.provoked = null; }
    g.notify(_t('Хозяин Рощи принял мёд и заключил с вами договор.'), 'good'); leshyFx(g); return true;
  }
  if (st === 'hostile') {
    if (g.res.spirit < 30) { g.notify(_t('Нужно 30 духа'), 'warn'); return false; }
    g.pay({ spirit: 30 }, 'diplomacy');
    g.flags.leshy = 'wary';
    if (le) { le.flags.hostile = false; le.provoked = null; le.target = null; }
    g.notify(_t('Хозяин Рощи остыл. Он больше не нападает, но ещё не доверяет вам.'), 'good'); leshyFx(g); return true;
  }
  return false;
}
export function talkLeshy(g: Game) { offerLeshy(g); }

/* ---------- Разбойники ---------- */
export function banditsKnown(g: Game) { if (!isSandbox()) return false; /* в сюжете откупа от разбойников нет */ return !!(g.flags.seen_bandit || g.flags.seen_banditarcher || g.flags.seen_ataman || g.flags.raidSent); }
export function banditsGone(g: Game) { return !!g.flags.banditsDefeated || g.zones[banditZoneId()]?.owner === 1; }
export const BRIBES = [
  { id: 'b1', name: _t('Малый откуп'), silver: 40, dur: 180, desc: _t('Набегов не будет 3 минуты') },
  { id: 'b2', name: _t('Большой откуп'), silver: 100, dur: 480, desc: _t('Набегов не будет 8 минут') },
];
export function bribeBandits(g: Game, b: typeof BRIBES[number]): boolean {
  if (g.res.silver < b.silver) { g.notify(_t('Нужно серебра: {0}', b.silver), 'warn'); return false; }
  g.pay({ silver: b.silver }, 'diplomacy');
  g.truceUntil = Math.min(g.time + 900, Math.max(g.time, g.truceUntil) + b.dur);
  // уже идущие налётчики отступают
  let n = 0;
  for (const u of g.units) {
    if (u.dead || u.team !== 'enemy' || !['bandit', 'banditarcher', 'ataman'].includes(u.kind)) continue;
    if (u.order.type === 'raid') { u.order = { type: 'guard' }; u.target = null; u.path = []; u.flags.retreated = true; n++; }
  }
  g.notify(n ? _t('Атаман взял серебро — {0} разбойников отступают в лагерь.', n) : _t('Атаман взял серебро и придержал шайку.'), 'good');
  return true;
}
export const truceLeft = (g: Game) => Math.max(0, g.truceUntil - g.time);
void dist;
