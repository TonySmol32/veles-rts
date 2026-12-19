import type { Unit } from '../game/entities';
import { hasNativeClip } from '../game/rig';
import {
  BEAST_SWING, DEATH_FEMALE, DEATH_MALE, FLY_FEMALE, FLY_MALE, HEAVY_SWINGS, NORMAL_SWINGS, SHOT_FEMALE, SHOT_MALE, TUNING,
  type SwingClip,
} from './clips';
import { _t } from '../i18n';

/* =====================================================================
   БОЕВАЯ СИСТЕМА (переносимый модуль).

   Как это работает
   ────────────────
   1. Ближний бой — «дуэль по очереди». Когда два врага сходятся, они встают лицом друг к другу в боевых стойках
      (Combat_Stance), потом бьют ПО ОЧЕРЕДИ: пока один проигрывает серию ударов, второй стоит в стойке.
      Серия подбирается случайно: charged_upward, double_combo, triple_combo, axe_spin_attack, left_slash, weapon_combo.
   2. Тяжёлый удар (Double_Blade_Spin / Weapon_Combo_1): перед убийством ВСЕГДА, иногда — «просто так».
      Последний удар серии отбрасывает противника: живой — отлетает, падает и встаёт; убитый — умирает в одной из
      анимаций смерти. Удары больших существ (Богатырь, Атаман, Медведь, Хозяин Рощи) отбрасывают обычных
      так же — каждым ударом.
   3. Лучники стреляют Archery_Shot (стрела летит и попадает через ~0.3–0.6 с).
   4. БАЛАНС ПРЕЖНИЙ. Урон за удар считается по старой формуле max(1, dmg − armor·0.6) (+40% копейщика по зверям),
      а затем умножается на R / cd, где R — время между началом двух ударов этого бойца (его серия + ход соперника + пауза).
      Значит средний урон в секунду = dmg / cd, ровно как раньше, просто он выдаётся «пачками» по ходам.
   5. Существа без скелета (волки, медведи, кабаны, Хозяин Рощи) участвуют в той же очереди, но их анимации процедурные.

   Точки интеграции с основной игрой (см. COMBAT_PORTING.md):
     • в ai.ts → engage(): вместо `u.swing`/`g.damage()` — вызвать tryAttack(host, u, target);
     • каждый кадр для каждого живого юнита — updateCombat(host, u, dt) ДО движения;
     • game.damage()/killUnit() заменяются на applyDamage()/die() отсюда (или вызываются из них);
     • у Rig (rig.ts) появились playClip/clipTime/release; а в stance у солдат — Combat_Stance.
   ===================================================================== */

export type Phase = 'free' | 'swing' | 'fly' | 'down' | 'getup' | 'dying';

export interface Plan {
  target: Unit; clip: SwingClip | null; name: string;
  L: number;                       // реальная длительность серии, сек
  hits: { at: number; dmg: number }[]; // at — реальное время от начала серии
  launch: boolean;                 // последний удар отбрасывает
  finisher: boolean;               // тяжёлая серия
  ranged: boolean; rest: number;   // пауза после серии
  D: number;
}
export interface CombatState {
  phase: Phase; t: number; rest: number; lastL: number;
  plan: Plan | null; hitIdx: number; lastClip: string;
  engaged: boolean;
  /** сколько серий сделано с момента схождения (первая серия «зарабатывает» меньше урона — иначе первый ударивший получает аванс) */
  n: number;
  flinch: number;
  /** скольжение при отлёте/смерти */
  kb: { dx: number; dz: number; dist: number; T: number; t: number; done: number } | null;
  flyT: number; downT: number; getT: number; flyClip: string;
  /** 0..1: падение процедурных существ (звери) */
  fall: number; fallDir: number;
  lastAttacker: Unit | null;
  stats: { dealt: number; taken: number; kills: number; swings: number };
}
export const newCombatState = (): CombatState => ({
  phase: 'free', t: 0, rest: 0, lastL: 1.8, plan: null, hitIdx: 0, lastClip: '', engaged: false, n: 0, flinch: 0, kb: null,
  flyT: 0, downT: 0, getT: 0, flyClip: '', fall: 0, fallDir: 1, lastAttacker: null, stats: { dealt: 0, taken: 0, kills: 0, swings: 0 },
});

export interface CombatHost {
  rand(): number;
  /** тех-бонусы основной игры (броня / урон); в тесте не нужны */
  armorOf?(u: Unit): number;
  dmgMul?(u: Unit): number;
  spark(x: number, y: number, z: number, n: number, color?: number): void;
  dust(x: number, y: number, z: number, n: number): void;
  popup(u: Unit, text: string, color: string): void;
  arrow(from: Unit, to: Unit, speed: number, onLand: (hit: boolean) => void): void;
  log(text: string, team: 'player' | 'enemy' | 'wild' | 'sys'): void;
  onKill?(victim: Unit, killer: Unit | null): void;
  /** попадание удара / стрелы (звуки, провокация, сброс «боя») */
  onHit?(att: Unit, vic: Unit, ranged: boolean): void;
}

/* ---------------- вспомогательное ---------------- */
export const isBig = (u: Unit) => (u.def.scale ?? 1) >= 1.2;
const hasRig = (u: Unit) => !!u.parts.rig && u.kind !== 'leshy';
/** неподвижные цели (тотем разбойников): удар их не отбрасывает и не роняет — иначе столб «прыгал» и падал от каждого удара */
const isStatic = (u: Unit) => u.kind === 'totem';
export const hittable = (u: Unit) => !u.dead && (u.cb.phase === 'free' || u.cb.phase === 'swing');
const pick = <T,>(a: T[], r: number) => a[Math.min(a.length - 1, Math.floor(r * a.length))];
const rr = (h: CombatHost, [a, b]: [number, number]) => a + (b - a) * h.rand();
const yawTo = (a: Unit, b: Unit) => Math.atan2(b.x - a.x, b.z - a.z);

/** Урон одного «виртуального» удара — формула прежней игры (damage() в game.ts) */
export function perHitDamage(h: CombatHost, a: Unit, t: Unit): number {
  const armor = h.armorOf ? h.armorOf(t) : t.def.armor;
  let d = Math.max(1, a.def.dmg - armor * 0.6);
  d *= h.dmgMul ? h.dmgMul(a) : 1;
  if (t.def.beast && a.kind === 'spearman') d *= 1.4;
  return d;
}

/* ---------------- начало удара ---------------- */
/** Вызывается каждый кадр, пока юнит стоит в зоне боя и смотрит на цель. Возвращает true, если удар начат. */
export function tryAttack(h: CombatHost, u: Unit, t: Unit): boolean {
  const c = u.cb;
  if (!c.engaged) { c.engaged = true; c.n = 0; c.rest = Math.max(c.rest, rr(h, TUNING.faceOff)); } // первая пауза: стоят лицом к лицу
  if (c.phase !== 'free' || c.rest > 0 || t.dead || !hittable(t)) return false;
  const partner = !u.def.ranged && !t.def.ranged && t.target === u ? t : null;
  if (partner && partner.cb.phase === 'swing') return false; // ход соперника
  if (u.def.ranged) startShot(h, u, t); else startSwing(h, u, t, partner);
  return true;
}

function clipsFor(u: Unit, list: SwingClip[]) {
  return list.filter(c => (!c.maleOnly || !u.female) && hasNativeClip(u.female, c.clip));
}

function startSwing(h: CombatHost, u: Unit, t: Unit, partner: Unit | null) {
  const c = u.cb, rig = hasRig(u) ? u.parts.rig! : null;
  const perHit = perHitDamage(h, u, t);
  const partnerL = partner ? partner.cb.lastL : 1.8;
  const bigHit = isBig(u) && !isBig(t);
  // 1. выбор серии
  let clip: SwingClip | null = null, finisher = false, name = '';
  let L: number;
  if (rig) {
    const nominalR = c.n === 0 ? 1.8 + TUNING.gap : 1.8 + partnerL + TUNING.gap;
    const lethal = perHit * nominalR / u.def.cd >= t.hp * 0.95;
    const heavy = lethal || h.rand() < TUNING.heavyChance;
    const heavyList = clipsFor(u, HEAVY_SWINGS), normal = clipsFor(u, NORMAL_SWINGS);
    if (heavy && heavyList.length) { clip = pick(heavyList, h.rand()); finisher = true; }
    else {
      const list = normal.filter(x => x.id !== c.lastClip);
      clip = pick(list.length ? list : normal, h.rand());
    }
    if (!clip) clip = normal[0] ?? null;
    L = clip ? (clip.to - clip.from) / clip.ts : 1.2; name = clip?.id ?? 'swing';
  } else { L = BEAST_SWING[u.kind] ?? 1.1; name = 'bite'; }
  // 2. урон: R — время между началами двух ударов этого бойца → средний DPS = dmg / cd, как в прежней игре
  const rest = (partner ? partnerL : L) + TUNING.gap;
  const R = c.n === 0 ? L + TUNING.gap : L + rest; // первая серия: только то, что «заработано» за сам удар
  const D = perHit * R / u.def.cd;
  const hits: Plan['hits'] = [];
  if (clip) {
    const sw = clip.hits.reduce((s, x) => s + x.w, 0);
    for (const x of clip.hits) hits.push({ at: (x.t - clip.from) / clip.ts, dmg: D * x.w / sw });
  } else hits.push({ at: L * 0.5, dmg: D });
  const launch = (bigHit || finisher) && !isBig(t);
  c.plan = { target: t, clip, name, L, hits, launch, finisher, ranged: false, rest, D };
  c.phase = 'swing'; c.t = 0; c.hitIdx = 0; c.lastClip = clip?.id ?? ''; c.stats.swings++; c.n++;
  if (rig && clip) rig.playClip(clip.clip, { from: clip.from, to: clip.to, ts: clip.ts, fade: 0.18, rootK: clip.rootK });
  h.log(_t('{0} → {1}: {2}{3}{4}, ≈{5} урона', u.def.name, t.def.name, name, finisher ? _t(' (тяжёлый)') : '', launch ? _t(' ⇢ отлёт') : '', D.toFixed(0)), u.team);
}

function startShot(h: CombatHost, u: Unit, t: Unit) {
  const c = u.cb, rig = hasRig(u) ? u.parts.rig! : null;
  const perHit = perHitDamage(h, u, t);
  const clip = u.female || !hasNativeClip(false, SHOT_MALE.clip) ? SHOT_FEMALE : SHOT_MALE;
  const L = rig ? (clip.to - clip.from) / clip.ts : 0.9;
  const at = rig ? (clip.hits[0].t - clip.from) / clip.ts : L * 0.6;
  c.plan = { target: t, clip: rig ? clip : null, name: clip.id, L, hits: [{ at, dmg: perHit }], launch: false, finisher: false, ranged: true, rest: Math.max(0.15, u.def.cd - L), D: perHit };
  c.phase = 'swing'; c.t = 0; c.hitIdx = 0; c.stats.swings++;
  if (rig) rig.playClip(clip.clip, { from: clip.from, to: clip.to, ts: clip.ts, fade: 0.15 });
  h.log(_t('{0} стреляет в {1} ({2})', u.def.name, t.def.name, clip.id), u.team);
}

/* ---------------- попадание, смерть, отлёт ---------------- */
export function applyDamage(h: CombatHost, att: Unit | null, vic: Unit, dmg: number, o: { launch?: boolean; protect?: boolean; ranged?: boolean } = {}) {
  if (!hittable(vic)) return;
  if (vic.flags.immortal) return; // обучение: крестьяне неуязвимы
  vic.hp -= dmg;
  if (typeof vic.flags.minHp === 'number' && vic.hp < vic.flags.minHp) vic.hp = vic.flags.minHp; // сюжетная бронь (обучение): не опускаемся ниже порога
  if (o.protect && vic.hp <= 0) vic.hp = 1; // нелетальные удары тяжёлой серии не убивают — добивает последний
  const c = vic.cb; c.flinch = 1; c.stats.taken += dmg; c.lastAttacker = att;
  if (att) { att.cb.stats.dealt += dmg; h.onHit?.(att, vic, !!o.ranged); }
  h.spark(vic.x, vic.y + vic.bodyH * 0.65, vic.z, 4, 0xffe9b0);
  h.popup(vic, String(Math.max(1, Math.round(dmg))), vic.team === 'player' ? '#ff8a7a' : '#ffe08a');
  if (vic.hp <= 0) { vic.hp = 0; die(h, vic, att, !!o.launch || (!!att && isBig(att) && !isBig(vic))); return; }
  if (o.launch && !isBig(vic) && !vic.flags.noKnock && !isStatic(vic)) knockDown(h, vic, att); // noKnock — «стойкий» (дружинник в сюжетной схватке): с ног не сбить
}

function slide(u: Unit, from: Unit | null, dist: number, T: number) {
  const a = from ? Math.atan2(u.x - from.x, u.z - from.z) : u.rot + Math.PI;
  u.cb.kb = { dx: Math.sin(a), dz: Math.cos(a), dist, T, t: 0, done: 0 };
}

export function die(h: CombatHost, u: Unit, killer: Unit | null, launch: boolean) {
  const c = u.cb;
  u.dead = true; c.phase = 'dying'; c.t = 0; c.plan = null; u.target = null;
  if (killer) { if (!isStatic(u)) u.rot = yawTo(u, killer); killer.cb.stats.kills++; } // падает «от» убийцы
  const big = !!killer && isBig(killer);
  if (isStatic(u)) launch = false;
  if (!isStatic(u)) slide(u, killer, launch ? (big ? TUNING.flyDistBig : TUNING.flyDist) : 0.3, launch ? TUNING.flyTime : 0.4);
  let name = 'fall';
  if (hasRig(u)) {
    const list = (u.female ? DEATH_FEMALE : DEATH_MALE).filter(n => hasNativeClip(u.female, n));
    // при отлёте у женской модели — «Shot_and_Blown_Back» (её полёт), у мужской — любая смерть
    name = launch && u.female && list.includes(FLY_FEMALE) ? FLY_FEMALE : pick(list, h.rand());
    u.parts.rig!.playClip(name, { ts: 1.35, fade: 0.08, hold: true });
  } else { c.fall = 0.001; c.fallDir = h.rand() < 0.5 ? 1 : -1; }
  if (launch) h.dust(u.x, u.y + 0.1, u.z, 8);
  h.log(_t('✖ {0} {1} погиб{2} — {3}{4}', u.def.name, u.team === 'player' ? _t('(наш)') : '', killer ? _t(' от {0}', killer.def.name) : '', name, launch ? _t(', отлёт') : ''), 'sys');
  h.onKill?.(u, killer);
}

export function knockDown(h: CombatHost, u: Unit, att: Unit | null) {
  if (isStatic(u)) return;
  const c = u.cb;
  c.plan = null; c.phase = 'fly'; c.t = 0;
  if (att) u.rot = yawTo(u, att);
  slide(u, att, att && isBig(att) ? TUNING.flyDistBig : TUNING.flyDist, TUNING.flyTime);
  if (hasRig(u)) {
    c.flyClip = u.female && hasNativeClip(true, FLY_FEMALE) ? FLY_FEMALE : FLY_MALE;
    c.flyT = u.parts.rig!.playClip(c.flyClip, { ts: 2.2, fade: 0.06, hold: true });
  } else { c.flyT = 0.4; c.fall = 0.001; c.fallDir = h.rand() < 0.5 ? 1 : -1; }
  c.downT = rr(h, TUNING.downTime);
  h.dust(u.x, u.y + 0.1, u.z, 6);
  h.log(_t('↯ {0} сбит с ног', u.def.name), 'sys');
}

/* ---------------- покадровое обновление ---------------- */
export function updateCombat(h: CombatHost, u: Unit, dt: number) {
  const c = u.cb;
  c.flinch = Math.max(0, c.flinch - dt * 5);
  if (c.kb) { // скольжение: быстрое в начале, затухающее (ease-out)
    const k = c.kb; k.t = Math.min(k.T, k.t + dt);
    const p = k.t / k.T, e = 1 - (1 - p) * (1 - p), step = (e - k.done) * k.dist;
    k.done = e; u.x += k.dx * step; u.z += k.dz * step;
    if (k.t >= k.T) c.kb = null;
  }
  switch (c.phase) {
    case 'free': if (c.rest > 0) c.rest -= dt; break;
    case 'swing': {
      const p = c.plan!; c.t += dt;
      while (c.hitIdx < p.hits.length && c.t >= p.hits[c.hitIdx].at) { fireHit(h, u, p, c.hitIdx); c.hitIdx++; if (c.phase !== 'swing') return; }
      if (c.t >= p.L) { c.phase = 'free'; c.lastL = p.L; c.rest = p.rest; c.plan = null; }
      break;
    }
    case 'fly': c.t += dt; if (c.t >= c.flyT) { c.phase = 'down'; c.t = 0; } break;
    case 'down': c.t += dt; if (c.t >= c.downT) {
      c.phase = 'getup'; c.t = 0;
      c.getT = hasRig(u) ? u.parts.rig!.playClip(c.flyClip, { ts: -2.4, fade: 0 }) : 0.45; // подъём = тот же клип падения, проигранный назад
    } break;
    case 'getup': c.t += dt; if (c.t >= c.getT) { c.phase = 'free'; c.rest = 0.35; c.t = 0; c.fall = 0; } break;
    case 'dying': c.t += dt; break;
  }
  // процедурное падение зверей / Хозяина Рощи
  if (!hasRig(u)) {
    if (c.phase === 'dying' || c.phase === 'fly') c.fall = Math.min(1, c.fall + dt * 4);
    else if (c.phase === 'getup') c.fall = Math.max(0, 1 - c.t / Math.max(0.01, c.getT));
  }
}

function fireHit(h: CombatHost, u: Unit, p: Plan, i: number) {
  const t = p.target, hit = p.hits[i], last = i === p.hits.length - 1;
  if (p.ranged) {
    if (t.dead) return;
    const d = hit.dmg;
    h.arrow(u, t, TUNING.arrowSpeed, ok => { if (ok && hittable(t)) applyDamage(h, u, t, d, { ranged: true }); });
    return;
  }
  if (!hittable(t)) return;
  const reach = u.def.range + 1.8 + u.radius + t.radius;
  if (Math.hypot(t.x - u.x, t.z - u.z) > reach) return; // противник уже далеко — промах
  applyDamage(h, u, t, hit.dmg, { launch: last && p.launch, protect: p.finisher && !last });
}

/** прервать серию (например, юнита сбили или у него сменилась цель) */
export function cancelSwing(u: Unit) { if (u.cb.phase === 'swing') { u.cb.phase = 'free'; u.cb.plan = null; u.parts.rig?.release(); } }
