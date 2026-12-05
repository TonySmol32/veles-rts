/* =====================================================================
   Иконки зданий — ваши арты из папки «icons» (src/assets/icons, 320×240, WebP).
   Здания без арта (башня, частокол, ворота, капище, святилище) по-прежнему
   получают иконку-рендер 3D-модели (см. Game.makeIcons).
   ===================================================================== */
const urls = import.meta.glob('../assets/icons/*.webp', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

/** id здания → имя файла арта (без .webp) */
const ICON_FILE: Record<string, string> = {
  townhall: 'grad', hut: 'izba', manor: 'usad', craft: 'remes',
  farm: 'ferma', lodge: 'ohot', sawmill: 'lesop', pier: 'ribak', quarry: 'kamenol', mine: 'rudn',
  apiary: 'paseka', market: 'rinok', warehouse: 'sklad',
  barracks: 'kazar', armory: 'oruj', stable: 'konush',
  volkhvhut: 'izba_volhva',
};

const byName = new Map<string, string>();
for (const [p, u] of Object.entries(urls)) byName.set(p.split('/').pop()!.replace('.webp', ''), u);

export const BUILDING_ICONS: Record<string, string> = {};
for (const [id, f] of Object.entries(ICON_FILE)) { const u = byName.get(f); if (u) BUILDING_ICONS[id] = u; }
