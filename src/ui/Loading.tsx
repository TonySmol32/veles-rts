import { _t } from '../i18n';
/** Экран загрузки: показывается, пока подгружается код игры и стартовые модели. */
export function Loading({ prog = 0, text = _t('Загрузка…') }: { prog?: number; text?: string }) {
  return (
    <div className="absolute inset-0 z-[90] flex flex-col items-center justify-center gap-4" style={{ background: 'radial-gradient(ellipse at 50% 40%, #1c1a1f, #05080c 75%)', fontFamily: "'Philosopher', Georgia, serif" }}>
      <div className="text-4xl font-bold tracking-[0.2em] text-[#e9e0cb]" style={{ fontFamily: "'Podkova', 'Philosopher', serif", textShadow: '0 3px 0 #3b3228' }}>{_t('ВЕЛЕС')}</div>
      <div className="w-56 h-2 rounded-sm overflow-hidden bg-black/60 border border-[#15130f]"><div className="h-full" style={{ width: `${Math.max(6, prog * 100)}%`, background: 'linear-gradient(180deg,#d4413a,#7c1612)', transition: 'width .25s' }} /></div>
      <div className="text-xs tracking-[0.3em] text-[#b8aa88] uppercase">{text}</div>
    </div>
  );
}
