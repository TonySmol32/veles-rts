import { _t } from '../i18n';
import { OrnBand, TitleText } from './ornaments';
import './mainmenu.css';

/* Герб «Велеса»: рога и резной ромб с киноварным сердцем. Рисуется кодом (без картинок), поэтому чёткий на любом экране.
   Используется в логотипе главного меню и на экране загрузки. */
export function Crest({ animated = true, className = 'mm-crest' }: { animated?: boolean; className?: string }) {
  const draw = (d: string) => (animated ? { className: 'mm-draw', style: { ['--d' as string]: d } } : {});
  return (
    <svg viewBox="0 0 64 42" className={className} aria-hidden>
      <path d="M14 22 C8 14, 10 5, 19 3 C16 8, 17 13, 22 17" fill="none" stroke="#e6be6c" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" pathLength={1} {...draw('.05s')} />
      <path d="M50 22 C56 14, 54 5, 45 3 C48 8, 47 13, 42 17" fill="none" stroke="#e6be6c" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" pathLength={1} {...draw('.05s')} />
      <path d="M32 4 L48 21 L32 38 L16 21 Z" fill="rgba(16, 20, 26, .72)" stroke="#e6be6c" strokeWidth="1.9" strokeLinejoin="round" pathLength={1} {...draw('.18s')} />
      <path d="M32 10 L42 21 L32 32 L22 21 Z" fill="none" stroke="rgba(230, 190, 108, .55)" strokeWidth="1" strokeLinejoin="round" />
      <path d="M32 15.5 L37.5 21 L32 26.5 L26.5 21 Z" fill="#b52d22" stroke="#f0cf88" strokeWidth=".9" />
      <circle cx="32" cy="21" r="1.4" fill="#f7e4b6" />
    </svg>
  );
}

/** Логотип главного меню: герб + золотая линия, название игры («каменное», шрифт игры), красная вышивка и девиз. */
export function MenuLogo({ animated }: { animated: boolean }) {
  return (
    <header className="mm-logo">
      <div className="mm-crest-row">
        <Crest animated={animated} />
        <svg viewBox="0 0 220 12" className="mm-rule" aria-hidden>
          <line x1="0" y1="6" x2="210" y2="6" stroke="rgba(230, 190, 108, .42)" strokeWidth="1" pathLength={1} {...(animated ? { className: 'mm-draw', style: { ['--d' as string]: '.32s' } } : {})} />
          <path d="M6 6 L11 2 L16 6 L11 10 Z" fill="#e6be6c" fillOpacity=".82" />
          <circle cx="212" cy="6" r="2" fill="rgba(230, 190, 108, .72)" />
        </svg>
      </div>
      <div className="mm-title-box">
        <div className="mm-title-glow" />
        <div className="vm-title-shadow"><h1 className="vm-title mm-title" style={{ margin: 0 }} aria-label={_t('Земли Велеса')}><TitleText /></h1></div>
        {animated && <div className="mm-sheen" aria-hidden />}
      </div>
      <div className="mm-orn"><OrnBand cls="mm" mini /></div>
      <div className="mm-sub"><i /><span>{_t('Построй новый мир')}</span><b /></div>
    </header>
  );
}
