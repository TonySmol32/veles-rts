/* =====================================================================
   КОНВЕРТАЦИЯ ИКОНОК ЗДАНИЙ  (node tools/build-icons.mjs <папка-с-артами> [имя ...])

   Арты из папки «veles images» (PNG ≈1671×941, 16:9) превращаются в иконки игры — ровно так же,
   как были сделаны все прежние:   центр-кроп до 4:3  →  320×240  →  WebP (quality 80).
   Результат кладётся в src/assets/icons/<имя>.webp, а привязка «здание → файл» — в src/game/icons.ts.

   Таблица ниже: исходный файл из папки артов → имя иконки в игре.
   Зависимость (не входит в игру):  npm i --no-save sharp
   ===================================================================== */
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'src/assets/icons');
const W = 320, H = 240, QUALITY = 80;

/** исходник → иконка. Имена исходников у автора бывают случайными (генератор), поэтому все соответствия — здесь. */
const MAP = {
  'chastokol.png': 'chastokol',                        // Частокол
  'vorota.png': 'vorota',                              // Крепостные ворота
  'kapish.png': 'kapish',                              // Капище
  'svyat.png': 'svyat',                                // Святилище
  'Max_a_это_изба._сгенерируй (2).png': 'bashnya',     // Дозорная башня (файл так назван по ошибке — на картинке башня)
  'volhv.webp': 'izba_volhva',                         // Изба волхва (раньше под этим именем лежала картинка башни)
  // прежние иконки (уже сконвертированы, пересобираются только по запросу):
  'ferm.png': 'ferma', 'grad.png': 'grad', 'izba.png': 'izba', 'kamenol.png': 'kamenol', 'kazar.png': 'kazar', 'konush.png': 'konush',
  'lesop.png': 'lesop', 'ohot.png': 'ohot', 'oruj.png': 'oruj', 'paseka.png': 'paseka', 'remes.png': 'remes', 'ribak.png': 'ribak',
  'rinok.png': 'rinok', 'rudn.png': 'rudn', 'sklad.png': 'sklad', 'usad.png': 'usad',
};
const NEW_ONLY = ['chastokol.png', 'vorota.png', 'kapish.png', 'svyat.png', 'Max_a_это_изба._сгенерируй (2).png', 'volhv.webp'];

const dir = process.argv[2];
if (!dir) { console.error('Укажите папку с артами: node tools/build-icons.mjs "<путь>/veles images" [имя ...]'); process.exit(1); }
const want = process.argv.slice(3);
const list = want.length ? Object.entries(MAP).filter(([, n]) => want.includes(n)) : Object.entries(MAP).filter(([f]) => NEW_ONLY.includes(f));

fs.mkdirSync(OUT, { recursive: true });
for (const [file, name] of list) {
  const src = path.join(dir, file);
  if (!fs.existsSync(src)) { console.log('нет файла, пропуск:', file); continue; }
  const dst = path.join(OUT, `${name}.webp`);
  await sharp(src).resize(W, H, { fit: 'cover', position: 'centre' }).webp({ quality: QUALITY }).toFile(dst);
  console.log(`${file}  →  src/assets/icons/${name}.webp  (${(fs.statSync(dst).size / 1024).toFixed(1)} КБ)`);
}
