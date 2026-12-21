import { useEffect, useRef, useState } from 'react';
import './splash.css';
import { imagesReady } from '../game/imageWarmup';
import { fontsReady } from '../fonts';
import { consumeUnlockGesture, musicNeedsGesture } from '../game/music';
import { _t } from '../i18n';
import { OrnBand, SvgDefs, VelesLogo } from './ornaments';

/* Начальные заставки перед главным меню — все на одном фоне в духе игры (тёмная, приглушённая картина главного меню с туманом и искрами):
     1. логотип студии Subnet Ghost Games — появляется и исчезает с глитчем;
     2. надпись «The Game In Development»;
     3. логотип «Велес» (тот же, что в меню, собран кодом — ромб, полосы и название целиком, ничего не обрезается) и под ним «Построй новый мир»;
     → затухание заставки, под ней открывается главное меню (оно монтируется в момент начала затухания, поэтому его анимации стартуют «с нуля»).
   Музыка (главная тема) стартует независимо и сразу — из main.tsx → initMusic(), ещё до первой заставки. Если браузер не пускает звук без жеста
   (автовоспроизведение запрещено), на заставке появляется подсказка, а первый клик / клавиша включает музыку и заставку не пропускает;
   следующие клики / клавиши перелистывают заставки. */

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
const STUDIO_URL = new URL('logo/studio.webp', document.baseURI).href;

const STUDIO_IN = 1100;     // мс: логотип студии проявляется с глитчем
const STUDIO_HOLD = 1900;   // мс: логотип на экране (с редкими всплесками помех)
const STUDIO_OUT = 950;     // мс: исчезает с глитчем
const GAP = 450;            // мс: пустой фон между заставками
const FADE_IN = 1800;       // мс: проявление надписи
const HOLD = 1700;          // мс: надпись на экране целиком
const FADE_TXT_OUT = 900;   // мс: надпись гаснет
const LOGO_IN = 1500;       // мс: проявление логотипа «Велес»
const LOGO_HOLD = 2600;     // мс: логотип на экране целиком
const FADE_OUT = 1600;      // мс: затухание заставки → меню
const MIN_BEFORE_SKIP = 700;
const HINT_AFTER = 1200;    // мс: если за это время звук так и не включился — показываем подсказку

type Step = 'wait' | 'studio-in' | 'studio-hold' | 'studio-out' | 'gap1' | 'text' | 'gap2' | 'logo' | 'out';

/** что за чем и через сколько мс */
const NEXT: Partial<Record<Step, [Step, number]>> = {
  'studio-in': ['studio-hold', STUDIO_IN],
  'studio-hold': ['studio-out', STUDIO_HOLD],
  'studio-out': ['gap1', STUDIO_OUT],
  gap1: ['text', GAP],
  text: ['gap2', FADE_IN + HOLD],
  gap2: ['logo', FADE_TXT_OUT + 300],
  logo: ['out', LOGO_IN + LOGO_HOLD],
};

const MOTES = Array.from({ length: 16 }, (_, i) => ({
  left: `${(i * 37 + 11) % 100}%`, size: 2 + (i % 3), dur: 11 + (i * 7) % 9, delay: -((i * 5) % 14), drift: ((i % 5) - 2) * 18,
}));

export function Splash({ onReveal, onDone }: { onReveal: () => void; onDone: () => void }) {
  const [step, setStep] = useState<Step>('wait');
  const [needSound, setNeedSound] = useState(false);
  const shownAt = useRef(0);
  const mountedAt = useRef(performance.now());
  const studioOk = useRef(false);
  const cb = useRef({ onReveal, onDone });
  cb.current = { onReveal, onDone };
  const go = (s: Step) => { shownAt.current = performance.now(); setStep(s); };

  // 1) ждём шрифты, картинки и логотип студии (декодированный), затем начинаем
  useEffect(() => {
    let on = true;
    const timers: number[] = [];
    const logo = new Image(); logo.src = STUDIO_URL;
    const logoReady = (logo.decode ? logo.decode() : Promise.resolve()).then(() => { studioOk.current = true; }, () => { studioOk.current = false; });
    void Promise.all([imagesReady(), fontsReady(), Promise.race([logoReady, new Promise(r => window.setTimeout(r, 2500))])]).then(() => {
      if (!on) return;
      timers.push(window.setTimeout(() => { if (on) go(studioOk.current ? 'studio-in' : 'gap1'); }, 350));
    });
    return () => { on = false; timers.forEach(clearTimeout); };
  }, []);

  // 2) сценарий по таймерам
  useEffect(() => {
    const n = NEXT[step];
    if (!n) return;
    const t = window.setTimeout(() => go(n[0]), n[1]);
    return () => clearTimeout(t);
  }, [step]);
  useEffect(() => {
    if (step !== 'out') return;
    cb.current.onReveal();
    const t = window.setTimeout(() => cb.current.onDone(), FADE_OUT + 100);
    return () => clearTimeout(t);
  }, [step]);

  // 3) браузер не пускает музыку без жеста — подсказываем (и не даём первому такому жесту пропустить заставку)
  useEffect(() => {
    if (step === 'out') return;
    const id = window.setInterval(() => setNeedSound(performance.now() - mountedAt.current > HINT_AFTER && musicNeedsGesture()), 400);
    return () => clearInterval(id);
  }, [step]);

  // клик / клавиша / касание — перейти дальше (студия → надпись → логотип → меню)
  useEffect(() => {
    if (step === 'wait' || step === 'out') return;
    const skip = () => {
      if (consumeUnlockGesture()) return; // этот жест только включил музыку
      if (performance.now() - shownAt.current < MIN_BEFORE_SKIP) return;
      if (step === 'studio-in' || step === 'studio-hold') go('studio-out');
      else if (step === 'text') go('gap2');
      else if (step === 'logo') go('out');
      else if (step === 'gap1') go('text');
      else if (step === 'gap2') go('logo');
    };
    const evs = ['pointerdown', 'keydown'] as const;
    evs.forEach(e => window.addEventListener(e, skip));
    return () => evs.forEach(e => window.removeEventListener(e, skip));
  }, [step]);

  const out = step === 'out';
  const studio = step === 'studio-in' || step === 'studio-hold' || step === 'studio-out';
  const textOn = step === 'text';
  const logoOn = step === 'logo' || out;
  // чем дальше, тем теплее фон: на студии — почти чёрно-синий (красный логотип контрастнее), к «Велесу» разгорается янтарное свечение горизонта
  const glow = studio || step === 'wait' || step === 'gap1' ? 0.35 : step === 'text' || step === 'gap2' ? 0.65 : 1;

  return (
    <div className="sp-root" style={{ opacity: out ? 0 : 1, transition: `opacity ${FADE_OUT}ms ease-in-out`, pointerEvents: out ? 'none' : 'auto' }}>
      <SvgDefs />
      {/* минималистичный фон в красках картины главного меню: сине-серая дымка гор, тёплое свечение у горизонта, тёмная хвоя по краям */}
      <div className="sp-bg"><div className="sp-glow" style={{ opacity: glow }} /></div>
      <div className="sp-fogbox"><div className="vm-fog d" /><div className="vm-fog a" /><div className="vm-fog b" /><div className="vm-fog c" /></div>
      <div className="sp-motes" aria-hidden>
        {MOTES.map((m, i) => (
          <i key={i} style={{ left: m.left, width: m.size, height: m.size, animationDuration: `${m.dur}s`, animationDelay: `${m.delay}s`, ['--dx' as string]: `${m.drift}px` }} />
        ))}
      </div>
      <div className="sp-vig" />
      {studio && <div className="sp-scan" />}

      {/* 1. логотип студии */}
      {studio && (
        <div className="sp-scene">
          <div className={`sg ${step === 'studio-in' ? 'in' : step === 'studio-hold' ? 'hold' : 'out'}`}>
            <img className="sg-base" src={STUDIO_URL} alt="Subnet Ghost Games" draggable={false} />
            <div className="sg-fx" aria-hidden>
              <img className="sg-ghost r" src={STUDIO_URL} alt="" draggable={false} />
              <img className="sg-ghost c" src={STUDIO_URL} alt="" draggable={false} />
              <img className="sg-slice s1" src={STUDIO_URL} alt="" draggable={false} />
              <img className="sg-slice s2" src={STUDIO_URL} alt="" draggable={false} />
              <img className="sg-slice s3" src={STUDIO_URL} alt="" draggable={false} />
            </div>
          </div>
        </div>
      )}

      {/* 2. надпись о разработке */}
      <div className="sp-scene" style={{ pointerEvents: 'none' }}>
        <div className="sp-text" style={{ opacity: textOn ? 1 : 0, transition: textOn ? `opacity ${FADE_IN}ms ease-out` : `opacity ${FADE_TXT_OUT}ms ease-in` }}>
          <div className="sp-text-orn"><OrnBand cls="bot" mini /></div>
          <div className="sp-text-line">{TEXT}</div>
          <div className="sp-text-orn"><OrnBand cls="bot" mini /></div>
        </div>
      </div>

      {/* 3. логотип «Велес» и девиз */}
      <div className="sp-scene" style={{ pointerEvents: 'none' }}>
        <div className="sp-logo" style={{
          opacity: logoOn ? 1 : 0, transform: logoOn ? 'scale(1)' : 'scale(1.05)',
          transition: `opacity ${LOGO_IN}ms ease-out, transform ${LOGO_IN + LOGO_HOLD}ms cubic-bezier(.2,.7,.2,1)`,
        }}>
          <VelesLogo still />
        </div>
      </div>

      {needSound && !out && <div className="sp-hint">{_t('Нажмите, чтобы включить звук')}</div>}
    </div>
  );
}
