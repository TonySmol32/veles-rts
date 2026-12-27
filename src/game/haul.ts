/* Что можно «свезти» на выделенное здание: стройка торговой пристани и дань древнему капищу (одна панель в интерфейсе — ui/Haul.tsx) */
import type { Game } from './game';
import type { Building } from './entities';
import type { Res } from './defs';
import { PIER_RES, depositToPier, pierHave, pierTotals } from './harbor';
import { TRIBUTE, TRIBUTE_RES, ancientShrine, depositToShrine, tributeHave } from './shrine';
import { _t } from '../i18n';

export interface HaulRow { res: Res; need: number; have: number }
export interface HaulSpec { title: string; hint: string; rows: HaulRow[]; deposit: (r: Res, n: number) => number }

export function haulSpec(g: Game, b: Building): HaulSpec | null {
  if (b.type === 'tradepier' && !b.done) {
    const t = pierTotals(g), have = pierHave(g);
    return {
      title: _t('Свезите ресурсы на стройку'), hint: _t('Пристань строится вручную: выберите, сколько привезти со склада.'),
      rows: PIER_RES.map(r => ({ res: r, need: t.cost[r] ?? 0, have: Math.min(t.cost[r] ?? 0, have[r] ?? 0) })).filter(r => r.need > 0),
      deposit: (r, n) => depositToPier(g, r, n),
    };
  }
  if (b === ancientShrine(g) && g.flags.tributeQuest && !g.flags.tributeDone) {
    const have = tributeHave(g);
    return {
      title: _t('Дань древним богам'), hint: _t('Отправьте к капищу шкуры, мёд и серебро — сколько нужно, вы выбираете сами.'),
      rows: TRIBUTE_RES.map(r => ({ res: r, need: TRIBUTE[r] ?? 0, have: Math.min(TRIBUTE[r] ?? 0, have[r] ?? 0) })),
      deposit: (r, n) => depositToShrine(g, r, n),
    };
  }
  return null;
}
