import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { Game } from '../game/game';
import type { Res } from '../game/defs';
import { RES_NAME } from '../game/defs';
import type { HaulSpec } from '../game/haul';
import { ResIcon } from './common';
import { _t } from '../i18n';

/** Панель «привезти»: по одной строке на ресурс — сколько уже на месте, сколько привезти (−/+), кнопки «Привезти» и «Всё» */
export function HaulPanel({ g, spec }: { g: Game; spec: HaulSpec }) {
  const [amt, setAmt] = useState<Record<string, number>>({});
  return (
    <div className="space-y-1">
      <div className="text-[11px] text-amber-200/90 leading-tight">{spec.title}. <span className="text-slate-400">{spec.hint}</span></div>
      {spec.rows.map(r => {
        const left = Math.max(0, r.need - r.have), stock = Math.floor(g.res[r.res]), max = Math.max(0, Math.min(left, stock));
        const n = Math.max(1, Math.min(amt[r.res] ?? Math.min(10, Math.max(1, left)), Math.max(1, left)));
        const set = (v: number) => setAmt(a => ({ ...a, [r.res]: Math.max(1, Math.min(Math.max(1, left), v)) }));
        const can = left > 0 && max > 0;
        return (
          <div key={r.res} className="flex items-center gap-1.5 text-xs">
            <span className="inline-flex items-center gap-1 w-[104px] shrink-0 text-amber-100"><ResIcon r={r.res as Res} size={14} />{RES_NAME[r.res as Res]}</span>
            <span className={`w-[64px] shrink-0 tabular-nums ${left <= 0 ? 'text-emerald-300' : 'text-slate-200'}`}>{r.have}/{r.need}{left <= 0 ? ' ✓' : ''}</span>
            {left > 0 ? (
              <>
                <button className="btn !p-0.5" onClick={() => set(n - 5)} title="−5"><Minus size={12} /></button>
                <input type="number" min={1} max={left} value={n} onChange={e => set(parseInt(e.target.value || '1', 10) || 1)} className="w-[46px] bg-black/40 border border-amber-300/30 rounded text-center text-amber-50 text-xs py-0.5" />
                <button className="btn !p-0.5" onClick={() => set(n + 5)} title="+5"><Plus size={12} /></button>
                <button className={`btn !py-0.5 !px-2 !text-xs ${can ? '' : 'off'}`} onClick={() => { if (can) spec.deposit(r.res as Res, n); else g.notify(_t('На складе нет нужного ресурса'), 'warn'); }}>{_t('Привезти')}</button>
                <button className={`btn !py-0.5 !px-2 !text-xs ${can ? '' : 'off'}`} onClick={() => { if (can) spec.deposit(r.res as Res, left); else g.notify(_t('На складе нет нужного ресурса'), 'warn'); }}>{_t('Всё ({0})', left)}</button>
                <span className="text-[10.5px] text-slate-500">{_t('на складе: {0}', stock)}</span>
              </>
            ) : <span className="text-emerald-300 text-[11px]">{_t('привезено полностью')}</span>}
          </div>
        );
      })}
    </div>
  );
}
