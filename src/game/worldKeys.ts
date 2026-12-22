import type { Tree } from './world';

/* Стабильные ключи деревьев для сохранений.
   Раньше срубленные деревья писались индексом в массиве world.trees — любая правка генерации леса сдвигала индексы и «перепутывала» деревья
   во всех старых сохранениях. Теперь дерево опознаётся по своему положению: округлённые до сотых координаты, свёрнутые в одно число.
   Деревья ставятся не ближе ~1 ед. друг от друга, так что ключи не пересекаются (при редком совпадении побеждает первое). */

const OFF = 1 << 20; // сдвиг: координаты за краем карты бывают отрицательными
const SPAN = 1 << 22; // z-часть ключа: 2^21 · 2^22 = 2^43 — целое без потери точности

export const treeKey = (x: number, z: number): number => (Math.round(x * 100) + OFF) * SPAN + (Math.round(z * 100) + OFF);

/** Карта «ключ → дерево» для загрузки: в мир обращаемся только по ней, не по индексу */
export function treeIndex(trees: readonly Tree[]): Map<number, Tree> {
  const m = new Map<number, Tree>();
  for (const t of trees) { const k = treeKey(t.x, t.z); if (!m.has(k)) m.set(k, t); }
  return m;
}

/** Быстрый хэш мира (FNV-1a, 32 бита) от числа деревьев и координат первых 64: меняется при любой правке генерации леса */
export function worldHash(trees: readonly Tree[]): number {
  let h = 0x811c9dc5;
  const mix = (n: number) => { h ^= n | 0; h = Math.imul(h, 0x01000193); };
  mix(trees.length);
  const n = Math.min(64, trees.length);
  for (let i = 0; i < n; i++) { mix(Math.round(trees[i].x * 100)); mix(Math.round(trees[i].z * 100)); }
  return h >>> 0;
}
