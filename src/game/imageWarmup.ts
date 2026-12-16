/* =====================================================================
   Тёплая загрузка картинок интерфейса.

   Раньше портреты, иконки зданий и фон меню начинали качаться только в тот момент, когда их
   впервые показывал интерфейс: меню открывалось с пустым фоном, а в поселении портреты и иконки
   «проявлялись» по мере скачивания. Теперь все картинки запускаются одним пачком сразу при старте
   (main.tsx), а заставка из index.html и экран загрузки игры ждут, пока они скачаются и декодируются, —
   на экране они появляются уже готовыми.

   Файлы маленькие (весь набор — меньше мегабайта), поэтому на общую загрузку это почти не влияет,
   а на медленной сети заставка не висит вечно: imagesReady() ждёт не дольше maxMs, остальное
   догружается в фоне.
   ===================================================================== */
import menuBg from '../assets/menu-bg.webp';
import { PORTRAITS } from './portraits';
import { ICON_ART_URLS } from './icons';

/* ПРИЧИНА «портреты прогружаются не сразу»: прогретые картинки жили только внутри промиса и после загрузки терялись —
   сборщик мусора забирал элементы Image, а вместе с ними браузер выбрасывал из памяти и сам ресурс с декодированным кадром.
   Когда интерфейс потом создавал свой <img> с тем же адресом (портрет работника в панели здания), браузеру приходилось
   заново доставать файл из кэша и декодировать 512×512 — отсюда «проявление» портрета. Теперь картинки держатся за ссылку. */
const keep: HTMLImageElement[] = [];

/** скачать и декодировать одну картинку; ошибка сети не должна ломать ожидание */
function load(src: string): Promise<void> {
  return new Promise(resolve => {
    const img = new Image(); keep.push(img);
    img.decoding = 'async';
    let settled = false;
    const finish = () => { if (!settled) { settled = true; resolve(); } };
    img.onerror = finish; // нет файла или сеть недоступна — не держим заставку
    img.onload = () => {
      if (typeof img.decode === 'function') img.decode().then(finish, finish);
      else finish();
    };
    img.src = src;
  });
}

let warm: Promise<void> | null = null;

/** Скачивает и декодирует все картинки интерфейса. Запускается один раз; промис не отклоняется. */
export function warmupImages(): Promise<void> {
  if (!warm) {
    const all = [menuBg, ...Object.values(PORTRAITS), ...ICON_ART_URLS];
    warm = Promise.all(all.map(load)).then(() => undefined);
  }
  return warm;
}

/** То же ожидание, но с ограничением времени: на медленной сети заставка не должна висеть вечно. */
export function imagesReady(maxMs = 6000): Promise<void> {
  return Promise.race([warmupImages(), new Promise<void>(resolve => window.setTimeout(resolve, maxMs))]);
}
