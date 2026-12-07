/* Общие мелочи звуковой системы. Синтезатора в игре больше нет: все звуки — записи (см. samples.ts). */

/** «рецепт» звука: что и когда запустить на узле out (c — контекст, t — момент старта по часам контекста) */
export type Recipe = (c: BaseAudioContext, out: AudioNode, t: number) => void;

export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const pick = <T,>(arr: readonly T[]): T => arr[(Math.random() * arr.length) | 0];
/** «живой» разброс: v ± pct */
export const jit = (v: number, pct = 0.05) => v * (1 + (Math.random() * 2 - 1) * pct);
