import { useEffect, useRef, useState } from 'react';
import { imagesReady } from '../game/imageWarmup';
import { fontsReady } from '../fonts';

/* Начальная заставка перед главным меню: чёрный экран и белая надпись «The Game In Development».
   Музыка (главная тема) стартует независимо — из main.tsx → initMusic(); если браузер ещё не разрешил звук,
   она включится с первого клика / нажатия клавиши — а это ровно то, чем можно пропустить заставку.
   Порядок: ждём шрифты и картинки меню (под заставкой из index.html) → надпись проявляется → держится → гаснет вместе с чёрным
   фоном, и открывается главное меню (оно монтируется в момент начала затухания, поэтому его анимации стартуют «с нуля»). */

/** после смены языка страница перезагружается — повторно показывать заставку не нужно */
export const SKIP_SPLASH_KEY = 'veles-skip-splash';
/** нужна ли заставка при этом запуске (флаг одноразовый) */
export function consumeSplashFlag(): boolean {
  try { const skip = sessionStorage.getItem(SKIP_SPLASH_KEY) === '1'; sessionStorage.removeItem(SKIP_SPLASH_KEY); return !skip; } catch { return true; }
}

const TEXT = 'The Game In Development';
const FADE_IN = 1800;      // мс: проявление надписи
const HOLD = 2200;         // мс: надпись на экране целиком
const FADE_OUT = 1600;     // мс: затухание заставки → меню
const MIN_BEFORE_SKIP = 700;

export function Splash({ onReveal, onDone }: { onReveal: () => void; onDone: () => void }) {
  const [phase, setPhase] = useState<'wait' | 'in' | 'out'>('wait');
  const shownAt = useRef(0);
  const cb = useRef({ onReveal, onDone });
  cb.current = { onReveal, onDone };

  // 1) ждём шрифты и картинки, затем (когда заставка из index.html уже ушла) начинаем
  useEffect(() => {
    let on = true;
    const timers: number[] = [];
    void Promise.all([imagesReady(), fontsReady()]).then(() => {
      if (!on) return;
      timers.push(window.setTimeout(() => { if (on) { shownAt.current = performance.now(); setPhase('in'); } }, 450));
    });
    return () => { on = false; timers.forEach(clearTimeout); };
  }, []);

  // 2) показываем, держим, гасим
  useEffect(() => {
    if (phase !== 'in') return;
    const t = window.setTimeout(() => setPhase('out'), FADE_IN + HOLD);
    return () => clearTimeout(t);
  }, [phase]);
  useEffect(() => {
    if (phase !== 'out') return;
    cb.current.onReveal();
    const t = window.setTimeout(() => cb.current.onDone(), FADE_OUT + 100);
    return () => clearTimeout(t);
  }, [phase]);

  // клик / клавиша / касание — пропустить (заодно это тот самый жест, который разрешает браузеру включить музыку)
  useEffect(() => {
    if (phase !== 'in') return;
    const skip = () => { if (performance.now() - shownAt.current > MIN_BEFORE_SKIP) setPhase('out'); };
    const evs = ['pointerdown', 'keydown'] as const;
    evs.forEach(e => window.addEventListener(e, skip));
    return () => evs.forEach(e => window.removeEventListener(e, skip));
  }, [phase]);

  const out = phase === 'out';
  return (
    <div
      className="absolute inset-0 z-[200] flex items-center justify-center select-none"
      style={{
        background: '#000',
        opacity: out ? 0 : 1,
        transition: `opacity ${FADE_OUT}ms ease-in-out`,
        pointerEvents: out ? 'none' : 'auto',
      }}
    >
      <div
        style={{
          color: '#fff',
          fontFamily: "'Philosopher', Georgia, serif",
          fontSize: 'clamp(20px, 3.6vw, 46px)',
          letterSpacing: '.28em',
          paddingLeft: '.28em',
          textAlign: 'center',
          lineHeight: 1.3,
          textShadow: '0 0 24px rgba(255,255,255,.28)',
          opacity: phase === 'in' ? 1 : 0,
          transition: phase === 'in' ? `opacity ${FADE_IN}ms ease-out` : `opacity ${FADE_OUT * 0.6}ms ease-in`,
        }}
      >
        {TEXT}
      </div>
    </div>
  );
}
