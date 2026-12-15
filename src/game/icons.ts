/* =====================================================================
   Иконки зданий — ваши арты из папки «icons» (src/assets/icons, 320×240, WebP;
   делаются из исходных PNG скриптом tools/build-icons.mjs).
   Теперь арт есть у всех зданий. Если для нового здания арта ещё нет — оно по-прежнему
   получит иконку-рендер 3D-модели (см. Game.makeIcons).
   ===================================================================== */
import { composeIcon } from './iconStyle';

/* Арты лежат в src/assets/icons и собираются через import.meta.glob: файлы попадают в сборку,
   а адреса Vite считает от base ('./' — работает и в корне, и в подпапке GitHub Pages).
   Добавили новый арт — допишите его имя сюда. */
const ICON_NAMES = ['bashnya', 'chastokol', 'ferma', 'grad', 'izba', 'izba_volhva', 'kamenol', 'kapish', 'kazar', 'konush', 'lesop', 'ohot', 'oruj', 'paseka', 'remes', 'ribak', 'rinok', 'rudn', 'sklad', 'svyat', 'usad', 'vorota'];
const ART = import.meta.glob<string>('../assets/icons/*.webp', { eager: true, query: '?url', import: 'default' });
const urls: Record<string, string> = {};
for (const n of ICON_NAMES) { const u = ART[`../assets/icons/${n}.webp`]; if (u) urls[`../assets/icons/${n}.webp`] = u; }
/** Адреса исходных артов (до стилизации) — их заранее скачивает imageWarmup.ts, чтобы иконки в панели построек появлялись сразу. */
export const ICON_ART_URLS: string[] = Object.values(urls);

/** id здания → имя файла арта (без .webp) */
const ICON_FILE: Record<string, string> = {
  townhall: 'grad', hut: 'izba', manor: 'usad', craft: 'remes',
  farm: 'ferma', lodge: 'ohot', sawmill: 'lesop', pier: 'ribak', quarry: 'kamenol', mine: 'rudn',
  apiary: 'paseka', market: 'rinok', warehouse: 'sklad',
  barracks: 'kazar', armory: 'oruj', stable: 'konush',
  tower: 'bashnya', palisade: 'chastokol', gate: 'vorota',
  idol: 'kapish', shrine: 'svyat', volkhvhut: 'izba_volhva',
};

const byName = new Map<string, string>();
for (const [p, u] of Object.entries(urls)) byName.set(p.split('/').pop()!.replace('.webp', ''), u);

export const BUILDING_ICONS: Record<string, string> = {};
for (const [id, f] of Object.entries(ICON_FILE)) { const u = byName.get(f); if (u) BUILDING_ICONS[id] = u; }

/** Один раз при загрузке игры: вырезает белый фон у артов и ставит здания на атмосферный сумеречный фон (см. iconStyle.ts).
 *  Подменяет ссылки в BUILDING_ICONS на готовые картинки; при любой ошибке остаётся исходный арт. */
export async function stylizeBuildingIcons(): Promise<void> {
  const make = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return { c, ctx: c.getContext('2d', { willReadFrequently: true })! }; };
  await Promise.all(Object.entries(BUILDING_ICONS).map(async ([id, url]) => {
    try {
      const img = new Image(); img.src = url; await img.decode();
      const cv = composeIcon(img, 320, 240, make) as HTMLCanvasElement;
      BUILDING_ICONS[id] = cv.toDataURL('image/webp', 0.9);
    } catch (e) { console.warn('icon style failed', id, e); }
  }));
}
