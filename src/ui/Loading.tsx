import { _t } from '../i18n';
import bg from '../assets/menu-bg.webp';
import { Crest } from './MenuLogo';
import './loading.css';

/** Экран загрузки: показывается, пока подгружается код игры и стартовые модели.
 *  Оформление — как у главного меню (герб, золотые линии, затемнённая картина), полоса загрузки — красная, прежняя.
 *  Надписи — «древнерусские» (роль заголовка, см. src/fonts.ts): в «Стандартном» и «Старинном» режимах Monomakh / Ponomar, в «Классическом» — Podkova / Philosopher. */
export function Loading({ prog = 0, text = _t('Загрузка…') }: { prog?: number; text?: string }) {
  const p = Math.max(6, Math.min(100, prog * 100));
  return (
    <div className="ld-root absolute inset-0 z-[90]" role="status" aria-live="polite">
      <div className="ld-bg" style={{ backgroundImage: `url(${bg})` }} />
      <div className="ld-veil" />
      <div className="ld-box">
        <div className="ld-crest-row">
          <b /><Crest className="ld-crest" animated={false} /><b />
        </div>
        <div className="ld-title">{_t('ЗЕМЛИ ВЕЛЕСА')}</div>
        <div className="ld-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p)}>
          <i className="l" /><i className="r" />
          <div className="mm-bar" style={{ ['--p' as string]: `${p}%` }}><span /></div>
        </div>
        <div className="ld-cap">{text}</div>
      </div>
    </div>
  );
}
