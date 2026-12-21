/* =====================================================================
   Шрифты игры. Три режима (Настройки → «Шрифт»; хранится в settings.fontMode, применяется сразу, без перезагрузки):

   «СТАНДАРТНЫЙ» (по умолчанию) — древнерусские заголовки, обычный текст.
       Заголовки, названия, кнопки меню, заставки и загрузка — Monomakh (устав) и Ponomar (полуустав);
       весь мелкий текст и описания (настройки, подсказки, панели игры) — классические Philosopher / Inter, чтобы читалось без усилий.
   «СТАРИННЫЙ» — только древнерусский шрифт, везде: Monomakh (заголовки) и Ponomar (всё остальное).
   «КЛАССИЧЕСКИЙ» — Podkova (крупные заголовки), Philosopher (заголовки окон и интерфейс), Inter (текст). Без древнерусских начертаний.

   Как это устроено. В CSS шрифты названы по РОЛИ, а настоящие файлы под именем подставляются здесь, по режиму:

       имя в CSS     роль                                         классический   старинный   стандартный
       'Podkova'     крупные заголовки, название игры, карта      Podkova        Monomakh    Monomakh
       'VHead'       заголовки окон, названия, кнопки меню,       Philosopher    Ponomar     Ponomar
                     заставки и загрузка («древнерусские» надписи)
       'Philosopher' текст интерфейса, описания, подсказки        Philosopher    Ponomar     Philosopher
       'Inter'       текст по умолчанию (body)                    Inter          Ponomar     Inter

   Поэтому, чтобы надпись была «заголовком» (в стандартном режиме — древнерусской), в CSS пишем 'VHead' / 'Podkova',
   а чтобы «текстом» (в стандартном — читаемым) — 'Philosopher' / 'Inter'. Ни в одном месте не нужно проверять режим.
   Для удобства в CSS есть переменные --ff-head (= 'VHead', …) и --ff-text (= 'Philosopher', …), см. index.css.
   В каждый момент в странице объявлен ровно ОДИН набор файлов под этими именами (а не два, перекрывающих друг друга),
   поэтому выбор начертания никогда не зависит от порядка правил в каскаде.

   Древнерусские буквы (ѣ, ѳ, ѵ…): Inter, Philosopher и Podkova содержат cyrillic-ext, поэтому язык «Древнерусскій» работает при любом режиме.
   Рукописные Monomakh / Ponomar не имеют жирного начертания — их объявления идут с диапазоном веса 400–900, и «ненастоящий» жирный браузер не рисует.

   Отдельно, всегда, объявлены семейства «Monomakh» и «Ponomar» под собственными именами — ими набрана вступительная
   катсцена (чёрный экран с надписью). Файлы начинают качаться, только когда семейство впервые понадобилось.

   Почему шрифты лежат в сборке (@fontsource), а не приходят с Google Fonts: раньше они грузились с display=swap —
   браузер сначала рисовал запасной шрифт, а потом «перескакивал» на настоящий. Теперь шрифты качаются с первой секунды,
   а заставка (index.html + App.tsx) ждёт fontsReady() и убирается, только когда все начертания готовы.
   ===================================================================== */
import { settings, onSettings, type FontMode } from './game/settings';

import interLat400 from '@fontsource/inter/files/inter-latin-400-normal.woff2?url';
import interLat500 from '@fontsource/inter/files/inter-latin-500-normal.woff2?url';
import interLat600 from '@fontsource/inter/files/inter-latin-600-normal.woff2?url';
import interLat700 from '@fontsource/inter/files/inter-latin-700-normal.woff2?url';
import interCyr400 from '@fontsource/inter/files/inter-cyrillic-400-normal.woff2?url';
import interCyr500 from '@fontsource/inter/files/inter-cyrillic-500-normal.woff2?url';
import interCyr600 from '@fontsource/inter/files/inter-cyrillic-600-normal.woff2?url';
import interCyr700 from '@fontsource/inter/files/inter-cyrillic-700-normal.woff2?url';
import interExt400 from '@fontsource/inter/files/inter-cyrillic-ext-400-normal.woff2?url';
import interExt500 from '@fontsource/inter/files/inter-cyrillic-ext-500-normal.woff2?url';
import interExt600 from '@fontsource/inter/files/inter-cyrillic-ext-600-normal.woff2?url';
import interExt700 from '@fontsource/inter/files/inter-cyrillic-ext-700-normal.woff2?url';
import phiLat400 from '@fontsource/philosopher/files/philosopher-latin-400-normal.woff2?url';
import phiLat700 from '@fontsource/philosopher/files/philosopher-latin-700-normal.woff2?url';
import phiCyr400 from '@fontsource/philosopher/files/philosopher-cyrillic-400-normal.woff2?url';
import phiCyr700 from '@fontsource/philosopher/files/philosopher-cyrillic-700-normal.woff2?url';
import phiExt400 from '@fontsource/philosopher/files/philosopher-cyrillic-ext-400-normal.woff2?url';
import phiExt700 from '@fontsource/philosopher/files/philosopher-cyrillic-ext-700-normal.woff2?url';
import podLat600 from '@fontsource/podkova/files/podkova-latin-600-normal.woff2?url';
import podLat800 from '@fontsource/podkova/files/podkova-latin-800-normal.woff2?url';
import podCyr600 from '@fontsource/podkova/files/podkova-cyrillic-600-normal.woff2?url';
import podCyr800 from '@fontsource/podkova/files/podkova-cyrillic-800-normal.woff2?url';
import podExt600 from '@fontsource/podkova/files/podkova-cyrillic-ext-600-normal.woff2?url';
import podExt800 from '@fontsource/podkova/files/podkova-cyrillic-ext-800-normal.woff2?url';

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

/** настоящие шрифты: по весу — [латиница, кириллица, кириллица-ext (ѣ, ѳ, ѵ…)] */
type Real = [weight: string, lat: string, cyr: string, ext: string][];
const INTER: Real = [['400', interLat400, interCyr400, interExt400], ['500', interLat500, interCyr500, interExt500], ['600', interLat600, interCyr600, interExt600], ['700', interLat700, interCyr700, interExt700]];
const PHILOSOPHER: Real = [['400', phiLat400, phiCyr400, phiExt400], ['700', phiLat700, phiCyr700, phiExt700]];
const PODKOVA: Real = [['600', podLat600, podCyr600, podExt600], ['800', podLat800, podCyr800, podExt800]];
const real = (family: string, list: Real) => list.map(([w, lat, cyr, ext]) => [face(family, w, cyr, R_CYR), face(family, w, lat, R_LAT), face(family, w, ext, R_EXT)].join('\n')).join('\n');

const MONO: [string, string][] = [[monoLat, R_LAT], [monoCyr, R_CYR], [monoExt, R_EXT]];
const PON: [string, string][] = [[ponLat, R_LAT], [ponCyr, R_CYR], [ponExt, R_EXT]];
/** рукописные шрифты: один вес, но объявлены на весь диапазон — «ненастоящий» жирный браузер не рисует */
const set = (family: string, weight: string, files: [string, string][]) => files.map(([u, r]) => face(family, weight, u, r)).join('\n');

/** текст интерфейса: настоящие Inter и Philosopher — в «Классическом» и «Стандартном» режимах */
const CLASSIC_TEXT = [real('Inter', INTER), real('Philosopher', PHILOSOPHER)].join('\n');
const LIGA = `body{font-feature-settings:"liga" 1;}`;

const CSS: Record<FontMode, string> = {
  /** Классический: всё настоящее; заголовки окон 'VHead' — тот же Philosopher */
  classic: [CLASSIC_TEXT, real('Podkova', PODKOVA), real('VHead', PHILOSOPHER)].join('\n'),
  /** Старинный: под всеми именами — древнерусские Monomakh и Ponomar; «рукописные» шрифты не имеют жирного и курсива — не рисуем «ненастоящие» */
  old: [
    set('Podkova', '400 900', MONO), set('VHead', '400 900', PON), set('Philosopher', '400 900', PON), set('Inter', '100 900', PON),
    `*{font-synthesis:none;}`, LIGA,
  ].join('\n'),
  /** Стандартный: заголовки — Monomakh / Ponomar, текст — настоящие Philosopher / Inter */
  standard: [CLASSIC_TEXT, set('Podkova', '400 900', MONO), set('VHead', '400 900', PON), LIGA].join('\n'),
};

/** шрифты вступительной катсцены и прочих сюжетных надписей — под собственными именами, не зависят от настройки */
const OWN = [set('Monomakh', '400', MONO), set('Ponomar', '400', PON)].join('\n');

/** текущий режим шрифта */
export const fontMode = (): FontMode => settings.fontMode;

let styleEl: HTMLStyleElement | null = null;
let applied: FontMode | null = null;

function apply(): void {
  if (typeof document === 'undefined') return;
  const mode = fontMode();
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.setAttribute('data-veles-fonts', '');
    document.head.appendChild(styleEl);
  }
  if (applied === mode) return;
  const first = applied === null;
  applied = mode;
  styleEl.textContent = [CSS[mode], OWN].join('\n');
  // атрибут нужен стилям, которые зависят от режима (например, крупнее меню и настройки в «Стандартном»): html[data-font="standard"]
  document.documentElement.dataset.font = mode;
  if (!first) void loadFaces(); // режим сменили на лету — файлы нового набора начинают качаться сразу, а не при первой отрисовке текста
}

/** Подключает шрифты игры. Вызывается один раз при старте, до первой отрисовки (main.tsx); дальше следит за выбором в настройках. */
export function installFonts(): void {
  apply();
  onSettings(apply);
}

/** какие начертания реально используются в интерфейсе (вес и семейство) */
const FACES = [
  '400 16px Inter', '500 16px Inter', '600 16px Inter', '700 16px Inter',
  '400 16px Philosopher', '700 16px Philosopher',
  '600 16px Podkova', '800 16px Podkova',
  '400 16px VHead', '700 16px VHead',
];
/** образец текста: кириллица + латиница + цифры — браузер подтянет оба подмножества (cyrillic / latin) */
const SAMPLE = 'Велес Земли АБВ абв Aa Zz 0123456789 ѣѢіІѳѲѵ';

let ready: Promise<void> | null = null;

/** загрузка всех начертаний текущего набора */
function loadFaces(): Promise<void> {
  const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
  if (!fonts) return Promise.resolve();
  return Promise.all(FACES.map(f => fonts.load(f, SAMPLE).catch(() => []))).then(() => fonts.ready).then(() => undefined);
}

/** Запускает загрузку всех начертаний (один раз) и возвращает обещание «все готовы». Не отклоняется, ждёт не дольше maxMs. */
export function fontsReady(maxMs = 3500): Promise<void> {
  if (!ready) ready = Promise.race([loadFaces(), new Promise<void>(res => window.setTimeout(res, maxMs))]).then(() => undefined);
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
