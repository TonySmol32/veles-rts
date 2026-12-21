/* Пользовательские настройки (хранятся в localStorage) */
import { lang as currentLang, type Lang } from '../i18n';
export type Quality = 'low' | 'medium' | 'high';
/** Шрифт интерфейса (Настройки → Шрифт):
 *  standard — «Стандартный»: заголовки, меню и заставки древнерусские (Monomakh / Ponomar), весь мелкий текст и описания — классические (Inter / Philosopher);
 *  old — «Старинный»: только древнерусский шрифт, везде (Monomakh — устав, Ponomar — полуустав);
 *  classic — «Классический»: Podkova / Philosopher / Inter, без древнерусских начертаний. */
export type FontMode = 'standard' | 'old' | 'classic';
export const FONT_MODES: readonly FontMode[] = ['standard', 'old', 'classic'];

export interface Settings {
  /** язык интерфейса: применяется при загрузке страницы (см. i18n.ts) */
  lang: Lang;
  /** шрифт интерфейса: «Стандартный» (по умолчанию), «Старинный», «Классический» — см. FontMode и fonts.ts. Применяется сразу, без перезагрузки */
  fontMode: FontMode;
  quality: Quality;
  shadows: boolean;
  edgeScroll: boolean;
  camSpeed: number; // чувствительность камеры (свайп / мышь)
  zoomSpeed: number;
  menuAnim: boolean;
  /** счётчик FPS в углу экрана (по умолчанию выключен) */
  showFps: boolean;
  /** фоновая музыка включена */
  music: boolean;
  /** громкость музыки, 0…1 (на слух применяется с квадратичной кривой — см. music.ts) */
  musicVolume: number;
  /* ---- звуковые эффекты (src/game/sfx) ---- */
  /** звуковые эффекты включены */
  sfx: boolean;
  /** общая громкость эффектов, 0…1 (квадратичная кривая) */
  sfxVolume: number;
  /** интерфейс и уведомления: клики, колокольчики, рог тревоги, зачёркивание заданий */
  sfxUiVolume: number;
  /** шаги и звон снаряжения при выборе и приказах (голосов в игре больше нет) */
  sfxVoiceVolume: number;
  /** звуки мира: стройка, добыча, охота, бой, выбор зданий */
  sfxWorldVolume: number;
  /** природа: птицы, сверчки, ветер, потрескивание костра */
  sfxAmbientVolume: number;
  /** реплики людей («хм», «ой», «гой!») при выделении и приказах */
  sfxVoices: boolean;
  /** объёмный звук: панорама по экрану, дальний звук глуше, эхо зависит от местности */
  sfxSpatial: boolean;
  /** 3D-звук по головной передаче (HRTF): лево/право, верх/низ и «спереди/сзади» — лучше всего в наушниках; выключено — простая стерео-панорама для колонок */
  sfxHrtf: boolean;
  /** поменять левый и правый каналы местами: на случай, если звук идёт с противоположной стороны (перепутаны каналы устройства / наушники надеты наоборот) */
  sfxSwapLR: boolean;
}

export const isTouchDevice = () =>
  typeof window !== 'undefined' && (('ontouchstart' in window) || navigator.maxTouchPoints > 0) && window.matchMedia?.('(pointer: coarse)').matches;

/** Боевые кличи, объёмный звук с эхом и 3D для наушников — всегда включены (пункты из настроек убраны; старые сохранённые значения игнорируем) */
const ALWAYS_ON = { sfxVoices: true, sfxSpatial: true, sfxHrtf: true } as const;
const KEY = 'veles-settings-v1';
const defaults = (): Settings => ({
  lang: currentLang,
  fontMode: 'standard',
  quality: isTouchDevice() ? 'medium' : 'high',
  shadows: true,
  edgeScroll: !isTouchDevice(),
  camSpeed: 1,
  zoomSpeed: 1,
  menuAnim: true,
  showFps: false,
  music: true,
  musicVolume: 0.6,
  sfx: true,
  sfxVolume: 0.8,
  sfxUiVolume: 0.8,
  sfxVoiceVolume: 0.85,
  sfxWorldVolume: 0.85,
  sfxAmbientVolume: 0.6,
  sfxVoices: true,
  sfxSpatial: true,
  sfxHrtf: true,
  sfxSwapLR: false,
});

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      // миграция со старого переключателя «Классический шрифт» (oldFont): раньше по умолчанию был древнерусский шрифт везде —
      // теперь по умолчанию «Стандартный» (древнерусские заголовки + читаемый текст), поэтому старое «значение по умолчанию» переводим в него.
      // Тех, кто сам включил классический шрифт (oldFont = false при fontDefault = 2), оставляем на «Классическом».
      if (!FONT_MODES.includes(saved.fontMode)) saved.fontMode = saved.fontDefault === 2 && saved.oldFont === false ? 'classic' : 'standard';
      delete saved.oldFont;
      return { ...defaults(), ...saved, ...ALWAYS_ON };
    }
  } catch { /* ignore */ }
  return defaults();
}

export const settings: Settings = load();
const listeners = new Set<() => void>();

export function updateSettings(patch: Partial<Settings>) {
  Object.assign(settings, patch, ALWAYS_ON);
  try { localStorage.setItem(KEY, JSON.stringify({ ...settings, fontDefault: 2 })); } catch { /* ignore */ }
  listeners.forEach(f => f());
}
export function onSettings(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
export function resetSettings() { updateSettings({ ...defaults(), lang: settings.lang }); } // язык не сбрасываем: он меняется только отдельным переключателем

/** Потолок плотности пикселей. Раньше на High было до 2 (на Retina/4K нагрузка росла в 2–4 раза ради почти незаметной разницы
 *  под «замыленной» рисованной картинкой). Дополнительно Game снижает множитель на лету, если кадр не укладывается в бюджет. */
export function pixelRatioFor(q: Quality) {
  const dpr = window.devicePixelRatio || 1;
  // «Высокое»: на обычном экране (dpr = 1) рисуем с запасом 1.25× (сглаживание тонких травинок и ветвей), на Retina — до 1.75×.
  // Раньше потолок был 1.5, а динамическое разрешение дополнительно опускало картинку до 0.65× от нативной — отсюда «низкое разрешение».
  return q === 'low' ? Math.min(dpr, 1) : q === 'medium' ? Math.min(dpr, 1.25) : dpr <= 1 ? 1.25 : Math.min(dpr, 1.75);
}
/** число MSAA-выборок единственного HDR-буфера сцены */
export function msaaFor(q: Quality) { return q === 'high' ? 4 : q === 'medium' ? 2 : 0; }
