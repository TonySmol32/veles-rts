import { RES_LIST, SEASONS } from '../game/defs';
import { NAT_RES, type Forecast, type NatRes } from '../game/worldTypes';
import { _t, plural } from '../i18n';

/* Таблица «что будет с деревней за год» — общая для окна «Вернуться на карту?» (в игре) и окна деревни (на карте земель).
   Лёгкий компонент: без иконок игры и без three.js. Цифры считает worldSim.forecast(). */

export const signed = (v: number) => (Math.round(v) > 0 ? `+${Math.round(v)}` : Math.round(v) < 0 ? `−${Math.abs(Math.round(v))}` : '0');
/** срок в годах → слова: «≈ 3 сезона», «≈ 5 лет» */
export function fmtSpan(years: number): string {
  if (!Number.isFinite(years)) return '—';
  if (years < 1) { const s = Math.max(1, Math.round(years * 4)); return `≈ ${s} ${plural(s, [_t('сезон'), _t('сезона'), _t('сезонов')], ['season', 'seasons'])}`; }
  if (years >= 100) return _t('более 100 лет');
  const y = Math.round(years);
  return `≈ ${y} ${plural(y, [_t('год'), _t('года'), _t('лет')], ['year', 'years'])}`;
}
const NAT_NAME: Record<NatRes, string> = { wood: _t('Лес'), stone: _t('Камень'), iron: _t('Железная руда') };

export function ForecastTable({ f, stock, compact }: { f: Forecast; stock?: Record<string, number>; compact?: boolean }) {
  if (!f.known) return <div className="text-xs text-slate-400 leading-snug">{_t('Эту деревню ещё не изучали: зайдите в неё и поработайте несколько минут — тогда на карте можно будет считать её годы.')}</div>;
  const rows = RES_LIST.filter(r => Math.abs(f.gain[r.id]) > 0.5 || Math.abs(f.spend[r.id]) > 0.5 || Math.abs(f.delta[r.id]) > 0.5);
  const small = compact ? 'text-[11px]' : 'text-[12.5px]';
  return (
    <div className={small}>
      <div className="grid gap-x-3 gap-y-[3px] items-center" style={{ gridTemplateColumns: stock ? 'minmax(86px,1.2fr) .8fr .8fr .8fr .9fr 1.3fr' : 'minmax(86px,1.2fr) .8fr .8fr .9fr 1.3fr' }}>
        <div className="text-slate-400">{_t('Ресурс')}</div>{stock && <div className="text-slate-400 text-right">{_t('Запас')}</div>}
        <div className="text-emerald-300/80 text-right">{_t('Приход')}</div><div className="text-red-300/80 text-right">{_t('Расход')}</div>
        <div className="text-slate-300 text-right">{_t('За год')}</div><div className="text-slate-400">{_t('Хватит на')}</div>
        {rows.map(r => {
          const d = f.delta[r.id], last = f.lasts[r.id];
          return (
            <div key={r.id} className="contents">
              <div className="flex items-center gap-1.5"><i className="inline-block w-2 h-2 rounded-full" style={{ background: r.color }} />{r.name}</div>
              {stock && <div className="text-right tabular-nums text-slate-300">{Math.floor(stock[r.id] ?? 0)}</div>}
              <div className="text-right tabular-nums text-emerald-300">+{Math.round(f.gain[r.id])}</div>
              <div className="text-right tabular-nums text-red-300">−{Math.round(f.spend[r.id])}</div>
              <div className={`text-right tabular-nums font-bold ${Math.round(d) > 0 ? 'text-emerald-300' : Math.round(d) < 0 ? 'text-red-300' : 'text-slate-300'}`}>{signed(d)}</div>
              <div className={last !== undefined ? 'text-red-200' : 'text-slate-500'}>{last !== undefined ? fmtSpan(last) : Math.round(d) >= 0 ? _t('не убывает') : '—'}</div>
            </div>
          );
        })}
      </div>
      {RES_LIST.some(r => f.wasted[r.id] > 1) && (
        <div className="mt-2 text-amber-200/90">{_t('Не помещается на складах и пропадает:')} {RES_LIST.filter(r => f.wasted[r.id] > 1).map(r => `${r.name} ${Math.round(f.wasted[r.id])}`).join(', ')}.</div>
      )}
      {f.risks.length > 0 && (
        <div className="mt-2 rounded border border-red-400/35 bg-red-950/35 px-2 py-1.5 text-red-200 leading-snug">
          {f.risks.map((x, i) => (
            <div key={i}>⚠ {x.kind === 'food'
              ? <>{SEASONS[x.season]}: {_t('не хватит еды — жители будут голодать')}{x.deaths > 0 ? _t(', умрёт: {0}', x.deaths) : ''}.</>
              : <>{SEASONS[x.season]}: {_t('не хватит дров — люди будут мёрзнуть, добыча упадёт')}.</>}</div>
          ))}
        </div>
      )}
      <div className="mt-1.5 text-slate-300">{_t('Жители за год:')} <b className={f.dpop > 0 ? 'text-emerald-300' : f.dpop < 0 ? 'text-red-300' : ''}>{signed(f.dpop)}</b></div>
      <div className="mt-1.5 text-slate-400 leading-snug">
        {_t('Запасы на землях при нынешней добыче:')}{' '}
        {NAT_RES.map(n => <span key={n} className="mr-2 whitespace-nowrap">{NAT_NAME[n]} — <b className="text-slate-200">{f.reserveYears[n] !== undefined ? fmtSpan(f.reserveYears[n]!) : _t('не добывается')}</b></span>)}
      </div>
      {f.win < 90 && <div className="mt-1 text-[10.5px] text-slate-500">{_t('Оценка грубая: деревню наблюдали всего')} {Math.round(f.win)}  {_t('с игры.')}</div>}
    </div>
  );
}
