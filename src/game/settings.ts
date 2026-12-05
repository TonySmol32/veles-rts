/* Пользовательские настройки (хранятся в localStorage) */
export type Quality = 'low' | 'medium' | 'high';

export interface Settings {
  quality: Quality;
  shadows: boolean;
  edgeScroll: boolean;
  camSpeed: number; // чувствительность камеры (свайп / мышь)
  zoomSpeed: number;
  menuAnim: boolean;
}

export const isTouchDevice = () =>
  typeof window !== 'undefined' && (('ontouchstart' in window) || navigator.maxTouchPoints > 0) && window.matchMedia?.('(pointer: coarse)').matches;

const KEY = 'veles-settings-v1';
const defaults = (): Settings => ({
  quality: isTouchDevice() ? 'medium' : 'high',
  shadows: true,
  edgeScroll: !isTouchDevice(),
  camSpeed: 1,
  zoomSpeed: 1,
  menuAnim: true,
});

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...defaults(), ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return defaults();
}

export const settings: Settings = load();
const listeners = new Set<() => void>();

export function updateSettings(patch: Partial<Settings>) {
  Object.assign(settings, patch);
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* ignore */ }
  listeners.forEach(f => f());
}
export function onSettings(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
export function resetSettings() { updateSettings(defaults()); }

/** Потолок плотности пикселей. Раньше на High было до 2 (на Retina/4K нагрузка росла в 2–4 раза ради почти незаметной разницы
 *  под «замыленной» рисованной картинкой). Дополнительно Game снижает множитель на лету, если кадр не укладывается в бюджет. */
export function pixelRatioFor(q: Quality) {
  const dpr = window.devicePixelRatio || 1;
  return q === 'low' ? Math.min(dpr, 1) : q === 'medium' ? Math.min(dpr, 1.25) : Math.min(dpr, 1.5);
}
/** число MSAA-выборок единственного HDR-буфера сцены */
export function msaaFor(q: Quality) { return q === 'high' ? 4 : q === 'medium' ? 2 : 0; }
