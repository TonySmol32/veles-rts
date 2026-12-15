import { RES_LIST } from '../game/defs';
import { NAT_RES, type Forecast, type NatRes } from '../game/worldTypes';

/* Таблица «что будет с деревней за год» — общая для окна «Вернуться на карту?» (в игре) и окна деревни (на карте земель).
   Лёгкий компонент: без иконок игры и без three.js. Цифры считает worldSim.forecast(). */

export const signed = (v: number) => (Math.round(v) > 0 ? `+${Math.round(v)}` : Math.round(v) < 0 ? `−${Math.abs(Math.round(v))}` : '0');
/** срок в годах → слова: «≈ 3 сезона», «≈ 5 лет» */
export function fmtSpan(years: number): string {
  if (!Number.isFinite(years)) return '—';
  if (years < 1) { const s = Math.max(1, Math.round(years * 4)); return `≈ ${s} ${s === 1 ? 'сезон' : s < 5 ? 'сезона' : 'сезонов'}`; }
  if (years >= 100) return 'более 100 лет';
  const y = Math.round(years), m10 = y % 10, m100 = y % 100;
  return `≈ ${y} ${m10 === 1 && m100 !== 11 ? 'год' : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'года' : 'лет'}`;
}
const NAT_NAME: Record<NatRes, string> = { wood: 'Лес', stone: 'Камень', iron: 'Железная руда' };

export function ForecastTable({ f, stock, compact }: { f: Forecast; stock?: Record<string, number>; compact?: boolean }) {
  if (!f.known) return <div className="text-xs text-slate-400 leading-snug">Эту деревню ещё не изучали: зайдите в неё и поработайте несколько минут — тогда на карте можно будет считать её годы.</div>;
  const rows = RES_LIST.filter(r => Math.abs(f.gain[r.id]) > 0.5 || Math.abs(f.spend[r.id]) > 0.5 || Math.abs(f.delta[r.id]) > 0.5);
  const small = compact ? 'text-[11px]' : 'text-[12.5px]';
  return (
    <div className={small}>
      <div className="grid gap-x-3 gap-y-[3px] items-center" style={{ gridTemplateColumns: stock ? 'minmax(86px,1.2fr) .8fr .8fr .8fr .9fr 1.3fr' : 'minmax(86px,1.2fr) .8fr .8fr .9fr 1.3fr' }}>
        <div className="text-slate-400">Ресурс</div>{stock && <div className="text-slate-400 text-right">Запас</div>}
        <div className="text-emerald-300/80 text-right">Приход</div><div className="text-red-300/80 text-right">Расход</div>
        <div className="text-slate-300 text-right">За год</div><div className="text-slate-400">Хватит на</div>
        {rows.map(r => {
          const d = f.delta[r.id], last = f.lasts[r.id];
          return (
            <div key={r.id} className="contents">
              <div className="flex items-center gap-1.5"><i className="inline-block w-2 h-2 rounded-full" style={{ background: r.color }} />{r.name}</div>
              {stock && <div className="text-right tabular-nums text-slate-300">{Math.floor(stock[r.id] ?? 0)}</div>}
              <div className="text-right tabular-nums text-emerald-300">+{Math.round(f.gain[r.id])}</div>
              <div className="text-right tabular-nums text-red-300">−{Math.round(f.spend[r.id])}</div>
              <div className={`text-right tabular-nums font-bold ${Math.round(d) > 0 ? 'text-emerald-300' : Math.round(d) < 0 ? 'text-red-300' : 'text-slate-300'}`}>{signed(d)}</div>
              <div className={last !== undefined ? 'text-red-200' : 'text-slate-500'}>{last !== undefined ? fmtSpan(last) : Math.round(d) >= 0 ? 'не убывает' : '—'}</div>
            </div>
          );
        })}
      </div>
      {RES_LIST.some(r => f.wasted[r.id] > 1) && (
        <div className="mt-2 text-amber-200/90">Не помещается на складах и пропадает: {RES_LIST.filter(r => f.wasted[r.id] > 1).map(r => `${r.name} ${Math.round(f.wasted[r.id])}`).join(', ')}.</div>
      )}
      <div className="mt-1.5 text-slate-300">Жители за год: <b className={f.dpop > 0 ? 'text-emerald-300' : f.dpop < 0 ? 'text-red-300' : ''}>{signed(f.dpop)}</b></div>
      <div className="mt-1.5 text-slate-400 leading-snug">
        Запасы на землях при нынешней добыче:{' '}
        {NAT_RES.map(n => <span key={n} className="mr-2 whitespace-nowrap">{NAT_NAME[n]} — <b className="text-slate-200">{f.reserveYears[n] !== undefined ? fmtSpan(f.reserveYears[n]!) : 'не добывается'}</b></span>)}
      </div>
      {f.win < 90 && <div className="mt-1 text-[10.5px] text-slate-500">Оценка грубая: деревню наблюдали всего {Math.round(f.win)} с игры.</div>}
    </div>
  );
}
