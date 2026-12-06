import { settings, onSettings } from './settings';

/* =====================================================================
   ФОНОВАЯ МУЗЫКА

   Один трек (public/audio/bg-music.mp3) играет по кругу и в главном меню, и в игре.
   Плеер — обычный <audio> вне React, поэтому не прерывается при смене экранов.

   • Браузеры запрещают звук до первого действия пользователя, поэтому сначала пробуем запустить сразу,
     а если не вышло — стартуем с первого клика / касания / нажатия клавиши (обычно это «Новая игра»).
   • Включение и громкость — в настройках (settings.music / settings.musicVolume), там же сохраняются.
   • Музыка плавно нарастает при старте, затихает при выключении и ставится на паузу, пока вкладка скрыта.
   • Адрес файла — относительно страницы (document.baseURI), как и у моделей: работает в подпапке GitHub Pages.
   ===================================================================== */

const MUSIC_VER = '1'; // поднимать при замене файла (иначе браузер отдаст старый из кэша)
const FADE_IN_MS = 2600;
const FADE_OUT_MS = 450;
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'] as const;

let audio: HTMLAudioElement | null = null;
let inited = false;
let raf = 0;

/** громкость <audio>: квадратичная кривая — ползунок ведёт себя на слух равномерно */
const gain = () => { const v = Math.max(0, Math.min(1, settings.musicVolume)); return v * v; };

function getAudio(): HTMLAudioElement {
  if (!audio) {
    audio = new Audio();
    audio.loop = true;
    audio.preload = 'auto';
    audio.volume = 0;
    audio.src = new URL(`audio/bg-music.mp3?v=${MUSIC_VER}`, document.baseURI).href;
  }
  return audio;
}

function cancelFade() { if (raf) { cancelAnimationFrame(raf); raf = 0; } }

/** плавное изменение громкости; done вызывается, только если плавный переход не был прерван */
function fadeTo(target: number, ms: number, done?: () => void) {
  cancelFade();
  const a = getAudio(), from = a.volume, t0 = performance.now();
  const step = (t: number) => {
    const k = Math.min(1, (t - t0) / ms);
    a.volume = Math.max(0, Math.min(1, from + (target - from) * k));
    if (k < 1) raf = requestAnimationFrame(step); else { raf = 0; done?.(); }
  };
  raf = requestAnimationFrame(step);
}

function removeGestureListeners() { for (const e of GESTURES) window.removeEventListener(e, onGesture, true); }
function onGesture() { tryPlay(); }

/** запускает воспроизведение, если оно включено и разрешено браузером */
function tryPlay() {
  if (!settings.music || document.hidden) return;
  const a = getAudio();
  if (!a.paused) return;
  a.volume = 0;
  a.play().then(() => {
    removeGestureListeners();
    if (!settings.music || document.hidden) { a.pause(); return; } // пока стартовало, музыку выключили
    fadeTo(gain(), FADE_IN_MS);
  }).catch(() => { /* автозапуск запрещён — ждём жеста пользователя (слушатели остаются) */ });
}

function applySettings() {
  const a = getAudio();
  if (!settings.music) {
    if (!a.paused) fadeTo(0, FADE_OUT_MS, () => a.pause());
    return;
  }
  if (a.paused) { tryPlay(); return; }
  cancelFade();
  a.volume = gain();
}

/** вызывается один раз при старте приложения (main.tsx) */
export function initMusic() {
  if (inited || typeof window === 'undefined') return;
  inited = true;
  getAudio();
  for (const e of GESTURES) window.addEventListener(e, onGesture, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    const a = getAudio();
    if (document.hidden) { cancelFade(); if (!a.paused) a.pause(); } else tryPlay();
  });
  onSettings(applySettings);
  tryPlay();
}
