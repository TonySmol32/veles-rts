/* =====================================================================
   Шрифты игры: Inter (текст интерфейса), Philosopher и Podkova (заголовки, меню, карта).

   Почему раньше шрифты «перескакивали»:
   1. Они приходили с Google Fonts с display=swap: браузер сразу рисовал запасной (Georgia / системный),
      а настоящий шрифт подставлял, когда тот докачается, — отсюда видимая смена начертания.
   2. Адрес был указан дважды (<link> в index.html и @import в index.css), а Inter тянулся только оттуда —
      то есть по сети, из чужого домена, цепочкой «CSS → woff2», и начинал качаться лишь тогда,
      когда на экране впервые появлялся текст этим шрифтом.
   3. Заставка загрузки снималась по готовности картинок, про шрифты она ничего не знала.

   Теперь: шрифты лежат в самой сборке (@fontsource), качаются с первой секунды вместе со страницей,
   а заставка (index.html + App.tsx) ждёт fontsReady() и убирается, только когда все начертания готовы.
   ===================================================================== */
import '@fontsource/inter/cyrillic-400.css';
import '@fontsource/inter/cyrillic-500.css';
import '@fontsource/inter/cyrillic-600.css';
import '@fontsource/inter/cyrillic-700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/philosopher/cyrillic-400.css';
import '@fontsource/philosopher/cyrillic-700.css';
import '@fontsource/philosopher/latin-400.css';
import '@fontsource/philosopher/latin-700.css';
import '@fontsource/podkova/cyrillic-600.css';
import '@fontsource/podkova/cyrillic-800.css';
import '@fontsource/podkova/latin-600.css';
import '@fontsource/podkova/latin-800.css';

/** какие начертания реально используются в интерфейсе (вес и семейство) */
const FACES = [
  '400 16px Inter', '500 16px Inter', '600 16px Inter', '700 16px Inter',
  '400 16px Philosopher', '700 16px Philosopher',
  '600 16px Podkova', '800 16px Podkova',
];
/** образец текста: кириллица + латиница + цифры — браузер подтянет оба подмножества (cyrillic / latin) */
const SAMPLE = 'Велес Земли АБВ абв Aa Zz 0123456789 ѣѢіІѳѲѵ';

let ready: Promise<void> | null = null;

/** Запускает загрузку всех начертаний (один раз) и возвращает обещание «все готовы». Не отклоняется, ждёт не дольше maxMs. */
export function fontsReady(maxMs = 3500): Promise<void> {
  if (!ready) {
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    const all = fonts
      ? Promise.all(FACES.map(f => fonts.load(f, SAMPLE).catch(() => []))).then(() => fonts.ready).then(() => undefined)
      : Promise.resolve();
    ready = Promise.race([all, new Promise<void>(res => window.setTimeout(res, maxMs))]).then(() => undefined);
  }
  return ready;
}
