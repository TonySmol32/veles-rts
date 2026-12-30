import './menu.css';
import { _t, lang } from '../i18n';

/* Общие украшения: SVG-определения (камень для заголовка, узоры, градиенты кнопок), орнаментальная полоса
   и логотип «Велес» — один и тот же в главном меню и на заставке. Логотип собран кодом (а не картинкой),
   поэтому ромб, полосы и надпись всегда целиком, на любом размере экрана — ничего не обрезается. */

export function SvgDefs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
      <defs>
        {/* «каменная» фактура и трещины для заголовка */}
        <filter id="vm-stone" x="-6%" y="-6%" width="112%" height="115%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="3" seed="4" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="5" xChannelSelector="R" yChannelSelector="G" result="d" />
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="9" result="grain" />
          <feColorMatrix in="grain" type="matrix" values="0 0 0 0 0.12  0 0 0 0 0.1  0 0 0 0 0.08  0 0 0 -1.7 1.05" result="gm" />
          <feComposite in="gm" in2="d" operator="in" result="specks" />
          <feTurbulence type="turbulence" baseFrequency="0.018 0.05" numOctaves="2" seed="21" result="crk" />
          <feColorMatrix in="crk" type="matrix" values="0 0 0 0 0.05  0 0 0 0 0.04  0 0 0 0 0.03  -14 0 0 0 1.0" result="cm" />
          <feComposite in="cm" in2="d" operator="in" result="cracks" />
          <feMerge><feMergeNode in="d" /><feMergeNode in="specks" /><feMergeNode in="cracks" /></feMerge>
        </filter>
        <pattern id="vm-rh" width="14" height="14" patternUnits="userSpaceOnUse">
          <path d="M7 1 L13 7 L7 13 L1 7Z" fill="#b3261e" stroke="#3a0b09" strokeWidth="1" />
          <path d="M7 4.4 L9.6 7 L7 9.6 L4.4 7Z" fill="#ead9b4" />
        </pattern>
        <pattern id="vm-rh2" width="10" height="10" patternUnits="userSpaceOnUse">
          <path d="M5 0.8 L9.2 5 L5 9.2 L0.8 5Z" fill="none" stroke="#c2352b" strokeWidth="1.3" />
          <circle cx="5" cy="5" r="1" fill="#ead9b4" />
        </pattern>
        {/* кнопки главного меню (MenuButton.tsx): золотая окантовка, тёмный камень, красный выбор */}
        <linearGradient id="vm-gold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f2d58f" /><stop offset=".35" stopColor="#b88a3e" /><stop offset=".62" stopColor="#7d5a22" /><stop offset="1" stopColor="#d6ac5a" />
        </linearGradient>
        <linearGradient id="vm-bt-dark" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3d3c42" /><stop offset=".45" stopColor="#2b2a2f" /><stop offset="1" stopColor="#1b1a1e" />
        </linearGradient>
        <linearGradient id="vm-bt-red" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c0352c" /><stop offset=".5" stopColor="#8c1d18" /><stop offset="1" stopColor="#560d0a" />
        </linearGradient>
        <linearGradient id="vm-bd-dark" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3a393f" /><stop offset="1" stopColor="#141317" />
        </linearGradient>
        <linearGradient id="vm-bd-red" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#d8453d" /><stop offset="1" stopColor="#74130f" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function OrnBand({ cls, mini }: { cls: string; mini?: boolean }) {
  return (
    <svg className={`vm-orn ${cls}`} viewBox="0 0 420 46" style={{ overflow: 'visible' }}>
      <rect x="6" y="19" width="408" height="2.4" fill="#a8261e" />
      <rect x="6" y="36" width="408" height="2.4" fill="#a8261e" />
      <rect x="6" y="22.5" width="408" height="13" fill="url(#vm-rh2)" opacity=".95" />
      {[0, 1, 2, 3].map(i => <rect key={i} x={12 + i * 24} y="14" width="3" height="3" fill="#c2352b" transform={`rotate(45 ${13.5 + i * 24} 15.5)`} />)}
      {!mini && (
        <g transform="translate(210 28) scale(.72)">
          <path d="M0 -24 L24 0 L0 24 L-24 0Z" fill="#a8261e" stroke="#2e0806" strokeWidth="3" />
          <path d="M0 -17 L17 0 L0 17 L-17 0Z" fill="#7e1510" stroke="#d9c79a" strokeWidth="1.2" />
          <path d="M0 -10 L3 -3 L10 0 L3 3 L0 10 L-3 3 L-10 0 L-3 -3Z" fill="#ead9b4" />
          <path d="M0 -24 l0 -5 M24 0 l5 0 M0 24 l0 5 M-24 0 l-5 0" stroke="#a8261e" strokeWidth="3" />
          <rect x="-75" y="-1.5" width="42" height="3" fill="#7e1510" /><rect x="33" y="-1.5" width="42" height="3" fill="#7e1510" />
        </g>
      )}
    </svg>
  );
}

/** Та же полоса, но она «вышивается» на глазах — как узор вступительной катсцены (IntroCutscene): две красные линии тянутся от центра
    к краям, между ними по очереди от центра расцветают ромбы, в конце — медальон (если не mini). delay — секунды до начала. */
export function OrnBandDraw({ cls, mini, delay = 0 }: { cls: string; mini?: boolean; delay?: number }) {
  const idx = Array.from({ length: 33 }, (_, i) => i - 16);
  return (
    <svg className={`vm-orn ${cls}`} viewBox="0 0 420 46" style={{ overflow: 'visible' }} aria-hidden>
      {[20.2, 35.2].map(y => [-1, 1].map(sd => (
        <path key={`${y}${sd}`} className="oa-draw" style={{ ['--d' as any]: `${delay}s` }} pathLength={1} d={`M210 ${y} L${210 + sd * 204} ${y}`} stroke="#a8261e" strokeWidth="2.4" fill="none" />
      )))}
      {idx.map(i => {
        const x = 210 + i * 12, d = delay + 0.35 + Math.abs(i) * 0.05;
        return (
          <g key={i} className="oa-pop" style={{ ['--d' as any]: `${d}s` }}>
            <path d={`M${x} 22.2 L${x + 6} 28.2 L${x} 34.2 L${x - 6} 28.2Z`} fill="#b3261e" stroke="#3a0b09" strokeWidth="1" />
            <path d={`M${x} 25.6 L${x + 2.6} 28.2 L${x} 30.8 L${x - 2.6} 28.2Z`} fill="#ead9b4" />
          </g>
        );
      })}
      {!mini && (
        <g transform="translate(210 28) scale(.72)">
          <g className="oa-pop" style={{ ['--d' as any]: `${delay + 1.5}s` }}>
            <path d="M0 -24 L24 0 L0 24 L-24 0Z" fill="#a8261e" stroke="#2e0806" strokeWidth="3" />
            <path d="M0 -17 L17 0 L0 17 L-17 0Z" fill="#7e1510" stroke="#d9c79a" strokeWidth="1.2" />
            <path d="M0 -10 L3 -3 L10 0 L3 3 L0 10 L-3 3 L-10 0 L-3 -3Z" fill="#ead9b4" />
            <path d="M0 -24 l0 -5 M24 0 l5 0 M0 24 l0 5 M-24 0 l-5 0" stroke="#a8261e" strokeWidth="3" />
          </g>
        </g>
      )}
    </svg>
  );
}

/** Логотип «Велес»: полосы-орнаменты, «каменное» название и девиз под ним.
    Размер задаёт переменная --col на родителе (название = 0.4 --col). still — без анимации появления (на заставке её ведёт сама заставка) */
/** Название игры — «Земли Велеса» (Lands of Veles): две строки, малая «Земли» над крупным «Велеса». Один и тот же текст в меню, заставке и загрузке */
export const TITLE_PRE = lang === 'en' ? 'Lands of' : 'Земли';
export const TITLE_MAIN = lang === 'en' ? 'Veles' : 'Велеса';
export function TitleText() {
  return <><span className="vm-t-pre">{TITLE_PRE}</span><span className="vm-t-main">{TITLE_MAIN}</span></>;
}

export function VelesLogo({ still }: { still?: boolean }) {
  return (
    <div className={`vm-title-wrap ${still ? 'still' : ''}`}>
      <OrnBand cls="top" />
      <div className="vm-title-glow" />
      <div className="vm-title-shadow"><span className="vm-title"><TitleText /></span></div>
      <OrnBand cls="bot" mini />
      <div className="vm-sub">{_t('Построй новый мир')}</div>
      <div className="vm-sub-dot" />
    </div>
  );
}
