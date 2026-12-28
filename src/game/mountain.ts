/* Тёмная Гора (песочница «Тёмные Скалы»).
   Гора — это модель рудника (public/models/rudn.glb), из которой убраны все деревянные детали: остались только скала и тёмный зев пещеры
   (rudn-hill.glb). Сами деревянные детали — портал входа, кран с бадьёй, навес, перила — лежат в rudn-wood.glb в той же системе координат:
   когда игрок достроит шахту, их показывает World.setMineWood(true) (они встают ровно на свои места на горе).
   Сборка файлов — tools/models-src/README-rudn.md. Здесь только расстановка: фабрика частей задаётся из buildings.ts (там материалы зданий),
   а модели грузятся на экране загрузки — если файл ещё не пришёл, гора появится, как только он загрузится. */
import * as THREE from 'three';
import { gltfOf, onModelLoaded } from './assets';
import type { World } from './world';

export const SCENERY_FILES = ['rudn-hill', 'rudn-wood'];
type Factory = (file: string, k: number) => THREE.Group | null;
let factory: Factory | null = null;
export function setSceneryFactory(f: Factory) { factory = f; }

/** Поставить гору в точку (x, z); k — масштаб модели (ширина горы ≈ 1.9·k). Деревянные части создаются скрытыми. */
export function buildMountain(world: World, x: number, z: number, k: number) {
  const put = (file: string, key: string, visible: boolean) => {
    const make = () => {
      if (world.specials[key] || !factory || !gltfOf(file)) return false;
      const g = factory(file, k); if (!g) return false;
      g.position.set(x, world.heightAt(x, z) + 0.5 * k * 0.95 - 0.12, z); // нижняя грань модели — в земле
      g.visible = visible || (file === 'rudn-wood' && world.mineWood); world.props.add(g); world.specials[key] = g;
      for (const o of [g]) o.updateMatrixWorld(true);
      return true;
    };
    if (make()) return;
    const off = onModelLoaded(n => { if (n === file && make()) off(); });
  };
  put('rudn-hill', 'rocksHill', true);
  put('rudn-wood', 'rocksWood', false);
}
