/* Локализация. Ключ перевода — исходная русская строка (так код остаётся читаемым), значение — английский текст.
   Подстановки в строках — {0}, {1}… (аргументы _t). Нет перевода — показываем русский оригинал.
   Язык выбирается в «Настройках» (хранится в localStorage вместе с остальными настройками) и применяется при загрузке страницы:
   часть текстов (названия зданий, ресурсов, карточки событий) собирается один раз при старте, поэтому смена языка перезагружает страницу.
   Этот модуль намеренно ничего не импортирует из игры — он подключается первым. */
import EN from './locales/en.json';

export type Lang = 'ru' | 'en';
const SETTINGS_KEY = 'veles-settings-v1';

function detect(): Lang {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) { const l = JSON.parse(raw)?.lang; if (l === 'ru' || l === 'en') return l; }
  } catch { /* ignore */ }
  const nav = (typeof navigator !== 'undefined' ? (navigator.languages?.[0] || navigator.language) : 'ru') || 'ru';
  return /^(ru|uk|be|kk)/i.test(nav) ? 'ru' : 'en';
}

/** текущий язык интерфейса (фиксируется на время жизни страницы) */
export const lang: Lang = detect();
/** BCP-47 локаль для форматирования чисел и дат */
export const locale = lang === 'en' ? 'en-US' : 'ru-RU';
if (typeof document !== 'undefined') {
  document.documentElement.lang = lang;
  document.title = lang === 'en' ? 'Veles — Build a New World' : 'Велес — построй новый мир';
}

const dict = EN as Record<string, string>;

/** перевод строки; args подставляются вместо {0}, {1}… */
export function _t(key: string, ...args: unknown[]): string {
  let s = lang === 'en' ? (dict[key] ?? key) : key;
  if (args.length) s = s.replace(/\{(\d+)\}/g, (_m, i) => String(args[+i] ?? ''));
  return s;
}
/** английское/русское слово по числу: plural(n, ['год','года','лет'], ['year','years']) */
export function plural(n: number, ru: [string, string, string], en: [string, string]): string {
  if (lang === 'en') return n === 1 ? en[0] : en[1];
  const a = Math.abs(n) % 100, b = a % 10;
  return a > 10 && a < 20 ? ru[2] : b === 1 ? ru[0] : b >= 2 && b <= 4 ? ru[1] : ru[2];
}
