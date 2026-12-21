/* =====================================================================
   Шрифты игры.

   ПО УМОЛЧАНИЮ (русский и English): Inter — текст интерфейса, Philosopher и Podkova — заголовки, меню, карта.
   ДРЕВНИЙ ОБЛИК (по умолчанию; отключается переключателем «Классический шрифт» в настройках, для языка «Древнерусскій» — всегда):
   Monomakh (устав) — заголовки, названия, кнопки меню; Ponomar (полуустав) — весь остальной текст.
   Оба знают ѣ, і, ѳ, ѵ, ѡ, ѧ, ѫ, ꙗ, ꙋ и др., поэтому годятся и для древнерусского, и для русского, и для английского.

   Чтобы не переписывать font-family в сотне мест интерфейса, мы подменяем сами семейства: в древнем облике имена
   Podkova → Monomakh, Philosopher и Inter → Ponomar. В каждый момент в странице объявлен ровно ОДИН набор файлов под этими
   именами (а не два, перекрывающих друг друга), поэтому выбор начертания никогда не зависит от порядка правил в каскаде,
   а переключатель в настройках действует сразу — без перезагрузки (в игре нет текста, нарисованного на canvas шрифтом).

   Отдельно, всегда, объявлены семейства «Monomakh» и «Ponomar» под собственными именами — ими набрана вступительная
   катсцена (чёрный экран с надписью). Файлы начинают качаться, только когда семейство впервые понадобилось.

   Почему шрифты лежат в сборке (@fontsource), а не приходят с Google Fonts: раньше они грузились с display=swap —
   браузер сначала рисовал запасной шрифт, а потом «перескакивал» на настоящий. Теперь шрифты качаются с первой секунды,
   а заставка (index.html + App.tsx) ждёт fontsReady() и убирается, только когда все начертания готовы.
   ===================================================================== */
import { isOld } from './i18n';
import { settings, onSettings } from './game/settings';

import interLat400 from '@fontsource/inter/files/inter-latin-400-normal.woff2?url';
import interLat500 from '@fontsource/inter/files/inter-latin-500-normal.woff2?url';
import interLat600 from '@fontsource/inter/files/inter-latin-600-normal.woff2?url';
import interLat700 from '@fontsource/inter/files/inter-latin-700-normal.woff2?url';
import interCyr400 from '@fontsource/inter/files/inter-cyrillic-400-normal.woff2?url';
import interCyr500 from '@fontsource/inter/files/inter-cyrillic-500-normal.woff2?url';
import interCyr600 from '@fontsource/inter/files/inter-cyrillic-600-normal.woff2?url';
import interCyr700 from '@fontsource/inter/files/inter-cyrillic-700-normal.woff2?url';
import phiLat400 from '@fontsource/philosopher/files/philosopher-latin-400-normal.woff2?url';
import phiLat700 from '@fontsource/philosopher/files/philosopher-latin-700-normal.woff2?url';
import phiCyr400 from '@fontsource/philosopher/files/philosopher-cyrillic-400-normal.woff2?url';
import phiCyr700 from '@fontsource/philosopher/files/philosopher-cyrillic-700-normal.woff2?url';
import podLat600 from '@fontsource/podkova/files/podkova-latin-600-normal.woff2?url';
import podLat800 from '@fontsource/podkova/files/podkova-latin-800-normal.woff2?url';
import podCyr600 from '@fontsource/podkova/files/podkova-cyrillic-600-normal.woff2?url';
import podCyr800 from '@fontsource/podkova/files/podkova-cyrillic-800-normal.woff2?url';

import monoLat from '@fontsource/monomakh/files/monomakh-latin-400-normal.woff2?url';
import monoCyr from '@fontsource/monomakh/files/monomakh-cyrillic-400-normal.woff2?url';
import monoExt from '@fontsource/monomakh/files/monomakh-cyrillic-ext-400-normal.woff2?url';
import ponLat from '@fontsource/ponomar/files/ponomar-latin-400-normal.woff2?url';
import ponCyr from '@fontsource/ponomar/files/ponomar-cyrillic-400-normal.woff2?url';
import ponExt from '@fontsource/ponomar/files/ponomar-cyrillic-ext-400-normal.woff2?url';

const R_LAT = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const R_CYR = 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116';
const R_EXT = 'U+0460-052F,U+1C80-1C8A,U+20B4,U+2DE0-2DFF,U+A640-A69F,U+FE2E-FE2F';

/** одно начертание: семейство, вес (число или диапазон «400 900»), файл, диапазон знаков */
function face(family: string, weight: string, url: string, range: string): string {
  return `@font-face{font-family:'${family}';font-style:normal;font-display:block;font-weight:${weight};src:url(${url}) format('woff2');unicode-range:${range};}`;
}

/** обычный облик: Inter / Philosopher / Podkova */
const MODERN = [
  face('Inter', '400', interCyr400, R_CYR), face('Inter', '400', interLat400, R_LAT),
  face('Inter', '500', interCyr500, R_CYR), face('Inter', '500', interLat500, R_LAT),
  face('Inter', '600', interCyr600, R_CYR), face('Inter', '600', interLat600, R_LAT),
  face('Inter', '700', interCyr700, R_CYR), face('Inter', '700', interLat700, R_LAT),
  face('Philosopher', '400', phiCyr400, R_CYR), face('Philosopher', '400', phiLat400, R_LAT),
  face('Philosopher', '700', phiCyr700, R_CYR), face('Philosopher', '700', phiLat700, R_LAT),
  face('Podkova', '600', podCyr600, R_CYR), face('Podkova', '600', podLat600, R_LAT),
  face('Podkova', '800', podCyr800, R_CYR), face('Podkova', '800', podLat800, R_LAT),
].join('\n');

const MONO: [string, string][] = [[monoLat, R_LAT], [monoCyr, R_CYR], [monoExt, R_EXT]];
const PON: [string, string][] = [[ponLat, R_LAT], [ponCyr, R_CYR], [ponExt, R_EXT]];
const set = (family: string, weight: string, files: [string, string][]) => files.map(([u, r]) => face(family, weight, u, r)).join('\n');

/** древний облик: под прежними именами — Monomakh и Ponomar; «рукописные» шрифты не имеют жирного и курсива — не рисуем «ненастоящие» */
const OLD = [
  set('Podkova', '400 900', MONO),
  set('Philosopher', '400 900', PON),
  set('Inter', '100 900', PON),
  `*{font-synthesis:none;}`,
  `body{font-feature-settings:"liga" 1;}`,
].join('\n');

/** шрифты вступительной катсцены и прочих сюжетных надписей — под собственными именами, не зависят от настройки */
const OWN = [set('Monomakh', '400', MONO), set('Ponomar', '400', PON)].join('\n');

/** включён ли сейчас древний облик: язык «Древнерусскій» всегда, остальные языки — по переключателю в настройках */
export const oldFontOn = (): boolean => isOld || settings.oldFont;

let styleEl: HTMLStyleElement | null = null;
let applied: boolean | null = null;

function apply(): void {
  if (typeof document === 'undefined') return;
  const old = oldFontOn();
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.setAttribute('data-veles-fonts', '');
    document.head.appendChild(styleEl);
  }
  if (applied === old) return;
  applied = old;
  styleEl.textContent = [old ? OLD : MODERN, OWN].join('\n');
  document.documentElement.dataset.fontStyle = old ? 'old' : 'modern';
}

/** Подключает шрифты игры. Вызывается один раз при старте, до первой отрисовки (main.tsx); дальше следит за переключателем в настройках. */
export function installFonts(): void {
  apply();
  onSettings(apply);
}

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

/** Ждёт, пока загрузится указанное собственное семейство (например «Monomakh») — чтобы надпись не мигнула запасным шрифтом. */
export function ownFontReady(family: 'Monomakh' | 'Ponomar', sample: string, maxMs = 2500): Promise<void> {
  const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
  if (!fonts) return Promise.resolve();
  return Promise.race([
    fonts.load(`400 24px ${family}`, sample).then(() => undefined, () => undefined),
    new Promise<void>(res => window.setTimeout(res, maxMs)),
  ]);
}
