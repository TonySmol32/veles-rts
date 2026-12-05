import { useSyncExternalStore } from 'react';

/* =====================================================================
   Полноэкранный режим. Браузер разрешает его только по действию пользователя (клик / тап),
   поэтому сохранять «всегда запускать на весь экран» нельзя — переключатель действует сразу.
   Esc / F11 выходят из режима сами — состояние берётся из события fullscreenchange.
   ===================================================================== */
const root = () => document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
const doc = () => document as Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void };

/** iPhone Safari не умеет полноэкранный режим для страниц — там кнопку не показываем. */
export const fullscreenSupported = () => typeof document !== 'undefined' && !!(root().requestFullscreen || root().webkitRequestFullscreen);
export const isFullscreen = () => !!(doc().fullscreenElement || doc().webkitFullscreenElement);

export async function setFullscreen(on: boolean) {
  try {
    if (on && !isFullscreen()) {
      if (root().requestFullscreen) await root().requestFullscreen({ navigationUI: 'hide' });
      else await root().webkitRequestFullscreen?.();
    } else if (!on && isFullscreen()) {
      if (doc().exitFullscreen) await doc().exitFullscreen();
      else await doc().webkitExitFullscreen?.();
    }
  } catch (e) { console.warn('fullscreen failed', e); }
}
export const toggleFullscreen = () => setFullscreen(!isFullscreen());

function subscribe(fn: () => void) {
  document.addEventListener('fullscreenchange', fn); document.addEventListener('webkitfullscreenchange', fn);
  return () => { document.removeEventListener('fullscreenchange', fn); document.removeEventListener('webkitfullscreenchange', fn); };
}
/** React-хук: true, пока окно в полноэкранном режиме. */
export function useFullscreen() { return useSyncExternalStore(subscribe, isFullscreen, () => false); }
