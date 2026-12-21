/* =====================================================================
   МАСШТАБЫ СУЩЕСТВ.
   Эталон — входные двери GLB-зданий: верх проёма (с высотой крыльца)
   ≈ 1.0–1.1 ед. над землёй. Поэтому крестьянин теперь ≈ 1.05 ед.
   (раньше было 2.5 — выше дверей в 2.4 раза).
   Все «ручки» размеров собраны здесь.
   ===================================================================== */

/** Границы зума камеры (расстояние до точки обзора). Минимум был 28, затем 9, затем 14; теперь 22 — в поселении камера уже не подъезжает вплотную
 *  (при 14 кадр занимали два-три дома и земля под ногами), но всё ещё ближе прежних 28: жителей и постройки можно разглядеть. */
export const CAM_MIN_DIST = 22, CAM_MAX_DIST = 95;

/** Множитель для людей (крестьяне, воины, разбойники, атаман): было 1.4 → крестьянин ≈ 1.05 ед. */
export const HUMAN_K = 0.58;
/** Множители зверей: подобраны так, чтобы олень с рогами был ≈ 0.95, волк ≈ 0.5, кабан ≈ 0.5, медведь ≈ 1.0 ед. */
export const BEAST_K: Record<string, number> = { deer: 0.40, wolf: 0.44, boar: 0.47, bear: 0.41 };
/** Хозяин Рощи: сохраняет прежнее соотношение с людьми (≈ в 2.3 раза выше крестьянина). */
export const LESHY_K = 0.41;

/** «родная» высота модели при scale = 1 (с шапкой / рогами) — для полосок здоровья, прицеливания и выделения */
const NATIVE_H: Record<string, number> = { human: 1.95, deer: 2.4, wolf: 1.15, boar: 1.1, bear: 1.75, leshy: 2.6 };

/** Общий множитель скорости передвижения всех существ (было 1.0 — теперь всё двигается медленнее). */
export const MOVE_K = 0.72;

export const isBeast = (kind: string) => kind in BEAST_K;

/** итоговый масштаб корня модели юнита */
export function unitScale(kind: string, defScale = 1) {
  if (kind === 'totem') return defScale; // тотем строится сразу в мировых единицах
  if (kind === 'leshy') return defScale * LESHY_K;
  if (isBeast(kind)) return defScale * BEAST_K[kind];
  return defScale * HUMAN_K;
}
/** высота тела юнита в мировых единицах */
export function unitHeight(kind: string, defScale = 1) {
  if (kind === 'totem') return 4.9 * defScale; // = TOTEM_H (models.ts)
  const n = kind === 'leshy' ? NATIVE_H.leshy : isBeast(kind) ? NATIVE_H[kind] : NATIVE_H.human;
  return n * unitScale(kind, defScale);
}
