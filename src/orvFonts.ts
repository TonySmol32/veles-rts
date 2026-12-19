/* Шрифты древнерусского языка.
   Monomakh (устав) — заголовки, названия, кнопки меню; Ponomar (полуустав) — весь остальной текст. Оба знают ѣ, і, ѳ, ѵ, ѡ, ѧ, ѫ, ꙗ, ꙋ и др.
   Чтобы не переписывать font-family в сотне мест интерфейса, мы подменяем сами семейства: пока включён язык «orv», имена Podkova → Monomakh,
   Philosopher и Inter → Ponomar (те же имена, но другие файлы; объявления идут позже fontsource, поэтому побеждают).
   При других языках этот модуль ничего не делает, а шрифты лежат в сборке, но не скачиваются, пока не понадобятся. */
import monoLat from '@fontsource/monomakh/files/monomakh-latin-400-normal.woff2?url';
import monoCyr from '@fontsource/monomakh/files/monomakh-cyrillic-400-normal.woff2?url';
import monoExt from '@fontsource/monomakh/files/monomakh-cyrillic-ext-400-normal.woff2?url';
import ponLat from '@fontsource/ponomar/files/ponomar-latin-400-normal.woff2?url';
import ponCyr from '@fontsource/ponomar/files/ponomar-cyrillic-400-normal.woff2?url';
import ponExt from '@fontsource/ponomar/files/ponomar-cyrillic-ext-400-normal.woff2?url';

const R_LAT = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const R_CYR = 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116';
const R_EXT = 'U+0460-052F,U+1C80-1C8A,U+20B4,U+2DE0-2DFF,U+A640-A69F,U+FE2E-FE2F';

function faces(family: string, weights: string, files: [string, string][]): string {
  return files.map(([url, range]) =>
    `@font-face{font-family:'${family}';font-style:normal;font-display:block;font-weight:${weights};src:url(${url}) format('woff2');unicode-range:${range};}`).join('\n');
}

export function installOrvFonts(): void {
  if (typeof document === 'undefined') return;
  const mono: [string, string][] = [[monoLat, R_LAT], [monoCyr, R_CYR], [monoExt, R_EXT]];
  const pon: [string, string][] = [[ponLat, R_LAT], [ponCyr, R_CYR], [ponExt, R_EXT]];
  const css = [
    faces('Podkova', '400 900', mono),
    faces('Philosopher', '400 900', pon),
    faces('Inter', '100 900', pon),
    // рукописные шрифты не имеют жирного и курсива: не рисуем «ненастоящие»
    `html[lang="orv"] *{font-synthesis:none;}`,
    `html[lang="orv"] body{font-feature-settings:"liga" 1;}`,
  ].join('\n');
  const st = document.createElement('style');
  st.setAttribute('data-orv-fonts', '');
  st.textContent = css;
  document.head.appendChild(st);
}
