import { useMemo } from 'react';
import type { Game } from '../game/game';
import { liveForecast } from '../game/ecoSnapshot';
import { returnToMap } from '../game/nav';
import { seasonOf, yearOf } from '../game/mapState';
import { SEASONS } from '../game/defs';
import { ModalShell } from './common';
import { ForecastTable } from './ForecastTable';
import { _t } from '../i18n';

/* «Вы хотите вернуться на карту земель?» — перед выходом из деревни показываем, что с ней будет за год:
   приход, расход и итог по каждому ресурсу с учётом сезонов и зимы, на сколько хватит запасов и природных богатств земель. */
export function ReturnToMapDialog({ g }: { g: Game }) {
  const { forecast, calendar } = useMemo(() => liveForecast(g), [g]);
  const close = () => { g.mapPrompt = false; g.emit(); };
  const stock = useMemo(() => ({ ...g.res }) as Record<string, number>, [g]);
  return (
    <div className="absolute inset-0 z-[60] pointer-events-auto">
      <ModalShell onClose={close} width={720} title={_t('Вы хотите вернуться на карту земель?')}
        footer={<div className="flex justify-end gap-3">
          <button className="btn !px-5 !py-2" onClick={close}>{_t('Остаться в деревне')}</button>
          <button className="btn gold !px-6 !py-2" onClick={() => { g.mapPrompt = false; returnToMap(g); }}>{_t('Вернуться на карту')}</button>
        </div>}>
        <div className="text-xs text-slate-300 mb-3 leading-snug">
          {_t('Сейчас')} {SEASONS[seasonOf(calendar)].toLowerCase()}{_t(', год')} {yearOf(calendar)}{_t('. Пока вы в других местах, деревня живёт без вас такой, какой вы её оставили. В таблице — прогноз ровно на год вперёд с учётом сезонов (зимой расход еды выше, нужны дрова, поля почти не дают урожая). Эти же цифры вы увидите на карте, когда год пройдёт.')}</div>
        <ForecastTable f={forecast} stock={stock} />
      </ModalShell>
    </div>
  );
}
