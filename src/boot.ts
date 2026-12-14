/* Мостик к заставке загрузки, которая лежит прямо в index.html — вне React.
   Заставка видна с первого кадра страницы (её рисует HTML+CSS, без скрипта), поэтому
   ни первый вход, ни возврат на карту, ни перезагрузка не показывают пустой экран
   с колесиком браузера. Здесь только ручки: показать, заполнить полосу, спрятать.
   Если заставки нет (юнит-тесты, сторонний хост) — все вызовы тихо ничего не делают. */

type BootApi = {
  /** показать заставку; text — подпись под полосой */
  hold(text?: string): void;
  /** 0..1 — полоса заполняется по известному объёму (возврат на карту — не скачивание, там полоса идёт сама) */
  progress(v: number): void;
  /** спрятать: нужный экран уже нарисован */
  done(): void;
};

declare global {
  interface Window {
    __velesBoot?: BootApi;
    /** переключение экрана без перезагрузки страницы — ставит App.tsx, зовёт nav.ts */
    __velesGo?: (v: 'menu' | 'map' | 'game') => boolean;
  }
}

const api = (): BootApi | undefined => (typeof window === 'undefined' ? undefined : window.__velesBoot);

export function bootHold(text?: string): void { api()?.hold(text); }
export function bootProgress(v: number): void { api()?.progress(v); }
export function bootDone(): void { api()?.done(); }
