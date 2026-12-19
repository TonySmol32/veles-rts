import { useEffect, useRef, useState } from 'react';
import { imagesReady } from '../game/imageWarmup';
import { fontsReady } from '../fonts';
import { lang } from '../i18n';

/* Начальная заставка перед главным меню: чёрный экран и белая надпись «The Game In Development», а следом — логотип игры «Велес»
   (русский, английский или древнерусский — по языку игры; картинки public/logo/logo-<язык>.webp собирает tools/worldmap/localize-map.py).
   Музыка (главная тема) стартует независимо — из main.tsx → initMusic(); если браузер ещё не разрешил звук,
   она включится с первого клика / нажатия клавиши — а это ровно то, чем можно пропустить заставку.
   Порядок: ждём шрифты и картинки меню (под заставкой из index.html) → надпись проявляется → держится → гаснет вместе с чёрным
   фоном, и открывается главное меню (оно монтируется в момент начала затухания, поэтому его анимации стартуют «с нуля»). */

/** Заставка показывается ТОЛЬКО при запуске игры (первая загрузка страницы в этой вкладке).
 *  Любая перезагрузка страницы внутри игры — смена языка, «В главное меню» из песочницы, «Играть снова», новая партия —
 *  заставку не повторяет: запуск уже состоялся, и флаг об этом лежит в sessionStorage (живёт, пока открыта вкладка).
 *  Закрыли вкладку и открыли игру заново — это новый запуск, заставка снова будет. */
export const SKIP_SPLASH_KEY = 'veles-skip-splash';
const SPLASH_SEEN_KEY = 'veles-splash-seen';
/** нужна ли заставка при этом запуске (проверка одноразовая: сразу помечает, что запуск уже был) */
export function consumeSplashFlag(): boolean {
  try {
    sessionStorage.removeItem(SKIP_SPLASH_KEY); // старый одноразовый флаг (после смены языка) больше не нужен — хватает SEEN
    if (sessionStorage.getItem(SPLASH_SEEN_KEY) === '1') return false;
    sessionStorage.setItem(SPLASH_SEEN_KEY, '1');
    return true;
  } catch { return true; }
}

const TEXT = 'The Game In Development';
const LOGO_URL = new URL(`logo/logo-${lang}.webp`, document.baseURI).href;
const FADE_IN = 1800;      // мс: проявление надписи
const HOLD = 1700;         // мс: надпись на экране целиком
const FADE_TXT_OUT = 900;  // мс: надпись гаснет
const LOGO_IN = 1500;      // мс: проявление логотипа
const LOGO_HOLD = 2300;    // мс: логотип на экране целиком
const FADE_OUT = 1600;     // мс: затухание заставки → меню
const MIN_BEFORE_SKIP = 700;

type Phase = 'wait' | 'text' | 'gap' | 'logo' | 'out';

export function Splash({ onReveal, onDone }: { onReveal: () => void; onDone: () => void }) {
  const [phase, setPhase] = useState<Phase>('wait');
  const shownAt = useRef(0);
  const logoOk = useRef(false);
  const cb = useRef({ onReveal, onDone });
  cb.current = { onReveal, onDone };
  const go = (p: Phase) => { shownAt.current = performance.now(); setPhase(p); };

  // 1) ждём шрифты, картинки и сам логотип (декодированный), затем (когда заставка из index.html уже ушла) начинаем
  useEffect(() => {
    let on = true;
    const timers: number[] = [];
    const logo = new Image(); logo.src = LOGO_URL;
    const logoReady = (logo.decode ? logo.decode() : Promise.resolve()).then(() => { logoOk.current = true; }, () => { logoOk.current = false; });
    void Promise.all([imagesReady(), fontsReady(), Promise.race([logoReady, new Promise(r => window.setTimeout(r, 2500))])]).then(() => {
      if (!on) return;
      timers.push(window.setTimeout(() => { if (on) go('text'); }, 450));
    });
    return () => { on = false; timers.forEach(clearTimeout); };
  }, []);

  // 2) надпись: проявляется → держится → гаснет → короткая пауза → логотип (если картинка не загрузилась — сразу меню)
  useEffect(() => {
    if (phase !== 'text') return;
    const t = window.setTimeout(() => go('gap'), FADE_IN + HOLD);
    return () => clearTimeout(t);
  }, [phase]);
  useEffect(() => {
    if (phase !== 'gap') return;
    const t = window.setTimeout(() => go(logoOk.current ? 'logo' : 'out'), FADE_TXT_OUT + 250);
    return () => clearTimeout(t);
  }, [phase]);
  // 3) логотип: проявляется → держится → заставка гаснет вместе с ним, и открывается главное меню
  useEffect(() => {
    if (phase !== 'logo') return;
    const t = window.setTimeout(() => go('out'), LOGO_IN + LOGO_HOLD);
    return () => clearTimeout(t);
  }, [phase]);
  useEffect(() => {
    if (phase !== 'out') return;
    cb.current.onReveal();
    const t = window.setTimeout(() => cb.current.onDone(), FADE_OUT + 100);
    return () => clearTimeout(t);
  }, [phase]);

  // клик / клавиша / касание — перейти дальше (надпись → логотип → меню); заодно это жест, который разрешает браузеру включить музыку
  useEffect(() => {
    if (phase !== 'text' && phase !== 'logo' && phase !== 'gap') return;
    const skip = () => {
      if (performance.now() - shownAt.current < MIN_BEFORE_SKIP) return;
      go(phase === 'logo' || !logoOk.current ? 'out' : 'logo');
    };
    const evs = ['pointerdown', 'keydown'] as const;
    evs.forEach(e => window.addEventListener(e, skip));
    return () => evs.forEach(e => window.removeEventListener(e, skip));
  }, [phase]);

  const out = phase === 'out';
  const textOn = phase === 'text';
  const logoOn = phase === 'logo' || phase === 'out';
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
          position: 'absolute',
          color: '#fff',
          fontFamily: "'Philosopher', Georgia, serif",
          fontSize: 'clamp(20px, 3.6vw, 46px)',
          letterSpacing: '.28em',
          paddingLeft: '.28em',
          textAlign: 'center',
          lineHeight: 1.3,
          textShadow: '0 0 24px rgba(255,255,255,.28)',
          opacity: textOn ? 1 : 0,
          transition: textOn ? `opacity ${FADE_IN}ms ease-out` : `opacity ${FADE_TXT_OUT}ms ease-in`,
        }}
      >
        {TEXT}
      </div>
      {/* логотип игры: мягкое тёмно-синее свечение позади и едва заметное «оседание» при появлении */}
      <div
        style={{
          position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: 'radial-gradient(ellipse 55% 45% at 50% 50%, rgba(22,44,70,.55), rgba(0,0,0,0) 72%)',
          opacity: logoOn ? 1 : 0,
          transition: `opacity ${LOGO_IN}ms ease-out`,
          pointerEvents: 'none',
        }}
      >
        <img
          src={LOGO_URL} alt="" draggable={false}
          style={{
            width: 'min(82vw, 780px)', height: 'auto', display: 'block',
            transform: logoOn ? 'scale(1)' : 'scale(1.06)',
            transition: `transform ${LOGO_IN + LOGO_HOLD}ms cubic-bezier(.2,.7,.2,1)`,
            filter: 'drop-shadow(0 10px 30px rgba(0,0,0,.7))',
          }}
        />
      </div>
    </div>
  );
}
