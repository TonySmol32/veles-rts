import type { Game } from '../game/game';
import { returnToMap } from '../game/nav';
import { live } from './common';
import { _t } from '../i18n';

/* «Вся деревня сгинула» — не осталось ни крестьян, ни воинов (голод, набеги, холод). Это не конец игры: деревня остаётся на карте земель,
   а восстановить её можно, только прислав крестьян из соседних деревень (карта земель → окно соседнего града → «Отправить людей»; люди придут в конце года). */
function ExtinctScreenView({ g }: { g: Game }) {
  if (!g.extinct) return null;
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm pointer-events-auto">
      <div className="panel panel-gold pop-in w-[560px] max-w-[94vw] p-5 sm:p-7 text-center" style={{ ['--panel-bg' as any]: 'radial-gradient(circle at 50% 0%, rgba(70,40,30,.65), rgba(10,14,20,.9) 70%)' }}>
        <div className="text-5xl mb-1">☠️</div>
        <h2 className="font-title text-3xl sm:text-4xl font-bold" style={{ color: '#ff9a7a' }}>{_t('Вся деревня сгинула')}</h2>
        <p className="text-sm text-slate-300 mt-3 leading-relaxed">
          {_t('Не осталось ни одного жителя и ни одного воина: избы пусты, очаги погасли. Чтобы возродить деревню, нужно прислать крестьян из соседних деревень.')}
        </p>
        <p className="text-xs text-slate-400 mt-2 leading-snug">
          {_t('Выйдите на карту земель, откройте соседний град и нажмите «Отправить людей». Крестьяне придут в конце года.')}
        </p>
        <div className="flex justify-center gap-3 mt-6">
          <button className="btn gold !px-8 !py-2.5 !text-base" onClick={() => returnToMap(g)}>{_t('На карту земель')}</button>
        </div>
      </div>
    </div>
  );
}
export const ExtinctScreen = live(ExtinctScreenView);
