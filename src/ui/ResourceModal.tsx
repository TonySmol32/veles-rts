import type { Game } from '../game/game';
import { BDEFS, RES_LIST, TRADE_PRICES, ZONES, type Res } from '../game/defs';
import { Bar, ModalShell, ResIcon, fmtInt, fmtRate, fmtTime } from './common';
import { Store } from 'lucide-react';
import { _t } from '../i18n';

const TAG: Record<string, string> = {
  farm: _t('Фермы'), lodge: _t('Охотничьи дворы'), sawmill: _t('Лесопилки'), pier: _t('Рыбацкие пристани'), quarry: _t('Каменоломни'), mine: _t('Рудники'),
  apiary: _t('Пасеки'), craft: _t('Ремесленники'), market: _t('Торговцы на рынке'), idol: _t('Капища'), shrine: _t('Святилища'), volkhvhut: _t('Избы волхвов'),
  kill: _t('Трофеи с врагов и зверей'), trade: _t('Торговля на рынке'), event: _t('События, дары и находки'), build: _t('Строительство и улучшения'),
  train: _t('Найм воинов'), research: _t('Исследования'), magic: _t('Обряды и зелья'), diplomacy: _t('Дипломатия'), capture: _t('Захват земель'),
  refund: _t('Возврат при разборе / отмене'), eat_v: _t('Жители едят'), eat_s: _t('Воины едят'), upkeep: _t('Содержание дружины'),
  fire: _t('Дрова на отопление'), forage: _t('Сбор ягод свободными жителями'), other: _t('Прочее'),
};
/** Какие здания производят ресурс */
const PRODUCERS: Partial<Record<Res, string[]>> = {
  food: ['farm', 'lodge', 'pier'], wood: ['sawmill'], stone: ['quarry'], iron: ['mine'], silver: ['market'],
  honey: ['apiary'], fur: ['lodge'], spirit: ['idol', 'shrine', 'volkhvhut'], tools: ['craft'],
};

function Mods({ g, r }: { g: Game; r: Res }) {
  const m: { t: string; v: string; good: boolean }[] = [];
  const pct = (x: number) => `${x >= 1 ? '+' : '−'}${Math.abs(Math.round((x - 1) * 100))}%`;
  const add = (t: string, x: number) => { if (Math.abs(x - 1) > 0.005) m.push({ t, v: pct(x), good: x >= 1 }); };
  if (r === 'food') {
    add(_t('Сезон (фермы)'), g.seasonMul('farm')); add(_t('Сезон (охота)'), g.seasonMul('hunt')); add(_t('Сезон (рыбалка)'), g.seasonMul('fish'));
    if (g.techs.has('plow')) add(_t('Железный плуг'), 1.25); if (g.techs.has('hunt')) add(_t('Охотничьи луки'), 1.3);
    if (g.badHarvestUntil > g.time) add(_t('Плохой урожай'), 0.55);
    if (g.fertileUntil > g.time) m.push({ t: _t('Плодородие от Хозяина Рощи ({0})', fmtTime(g.fertileUntil - g.time)), v: pct(g.fertileMul), good: true });
    m.push({ t: _t('Расход еды: сезон'), v: `×${g.seasonMul('eat')}`, good: g.seasonMul('eat') <= 1 });
    if (g.techs.has('thrift')) add(_t('Запасливость (расход)'), 0.85);
  }
  if (r === 'wood') {
    add(_t('Сезон'), g.seasonMul('wood')); add(_t('Проклятие леса'), g.curseWood); add(_t('Договор с Хозяином Рощи (чаща)'), g.pactWood);
    if (g.woodBoostUntil > g.time) m.push({ t: _t('Дар Хозяину Рощи ({0})', fmtTime(g.woodBoostUntil - g.time)), v: pct(g.woodBoostMul), good: true });
    if (g.season === 3) m.push({ t: _t('Зимой нужны дрова'), v: _t('−{0}/мин', fmtInt(0.016 * g.pop * 60)), good: false });
  }
  if (r !== 'silver' && r !== 'spirit' && r !== 'tools') { if (g.techs.has('ancestors')) add(_t('Благословение предков'), 1.1); if (g.blessUntil > g.time) add(_t('Покровительство духов'), 1.25); if (g.coldT > 0) add(_t('Холод (нет дров)'), 0.7); }
  if (r === 'spirit') { if (g.techs.has('respect')) add(_t('Почтение духов'), 1.4); }
  if (!m.length) return null;
  return (
    <div>
      <div className="text-[11px] font-bold text-slate-300 mb-1">{_t('Влияет на добычу')}</div>
      <div className="flex flex-wrap gap-1">{m.map(x => <span key={x.t} className="chip px-2 py-0.5 text-[11px]">{x.t} <b className={x.good ? 'text-emerald-300' : 'text-red-300'}>{x.v}</b></span>)}</div>
    </div>
  );
}

function MarketRow({ g, r }: { g: Game; r: Res }) {
  const p = TRADE_PRICES[r];
  const hasMarket = g.buildings.some(b => b.type === 'market' && b.done && !b.dead);
  if (!hasMarket) return null;
  return (
    <div className="mt-4 pt-3 border-t border-white/10">
      <div className="flex items-center gap-2 mb-2"><Store size={16} className="text-amber-200" /><div className="font-title text-amber-200 text-base">{_t('Рынок')}</div></div>
      {!p ? <div className="text-xs text-slate-400">{_t('Этот ресурс на рынке не продаётся и не покупается.')}</div> : (
        <div className="flex flex-wrap gap-2">
          {[10, 50].map(n => {
            const buy = Math.ceil(p.buy * n), sell = Math.floor(p.sell * n);
            const canBuy = g.res.silver >= buy && g.res[r] + n <= g.cap[r], canSell = g.res[r] >= n;
            return (
              <div key={n} className="chip px-3 py-2 flex items-center gap-2 text-xs">
                <ResIcon r={r} size={16} /><b>{n}</b>
                <button className={`btn !py-1 !px-2 !text-xs ${canBuy ? '' : 'off'}`} onClick={() => { if (!canBuy) return; g.addRes('silver', -buy, undefined, undefined, 'trade'); g.addRes(r, n, undefined, undefined, 'trade'); g.emit(); }}>{_t('Купить ·')} {buy} <ResIcon r="silver" size={12} /></button>
                <button className={`btn !py-1 !px-2 !text-xs ${canSell ? '' : 'off'}`} onClick={() => { if (!canSell) return; g.addRes(r, -n, undefined, undefined, 'trade'); g.addRes('silver', sell, undefined, undefined, 'trade'); g.emit(); }}>{_t('Продать ·')} {sell} <ResIcon r="silver" size={12} /></button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ResourceModal({ g, r, onClose }: { g: Game; r: Res; onClose: () => void }) {
  const def = RES_LIST.find(x => x.id === r)!;
  const v = g.res[r], cap = g.cap[r], rate = g.rate[r];
  const { inc, out } = g.breakdown(r);
  const incTot = Object.values(inc).reduce((a, b) => a + b, 0), outTot = Object.values(out).reduce((a, b) => a + b, 0);
  const prod = (PRODUCERS[r] ?? []).map(t => {
    const bs = g.buildings.filter(b => b.type === t && b.done && !b.dead);
    return { t, n: bs.length, workers: bs.reduce((a, b) => a + b.workers.length, 0), slots: bs.reduce((a, b) => a + b.slots, 0), zones: [...new Set(bs.map(b => ZONES[b.zone].name))], stall: bs.find(b => b.stallMsg)?.stallMsg };
  });
  const prodTags = new Set(prod.map(p => p.t));
  const extraInc = Object.entries(inc).filter(([k]) => !prodTags.has(k)).sort((a, b) => b[1] - a[1]);
  const outList = Object.entries(out).sort((a, b) => b[1] - a[1]);
  let forecast: string | null = null;
  if (rate < -0.05 && v > 0) forecast = _t('При таком расходе запаса хватит примерно на {0}', fmtTime(v / (-rate) * 60));
  else if (rate > 0.05 && v < cap - 0.5) forecast = _t('Хранилище заполнится через {0}', fmtTime((cap - v) / rate * 60));
  else if (v >= cap - 0.5 && r !== 'silver') forecast = _t('Хранилище заполнено — лишнее пропадает. Постройте склад.');
  return (
    <ModalShell onClose={onClose} width={720}
      icon={<span className="rounded-lg p-1.5" style={{ background: `${def.color}22`, border: `1px solid ${def.color}66` }}><ResIcon r={r} size={22} /></span>}
      title={<span style={{ color: def.color }}>{def.name}</span>}>
      <div className="text-xs text-slate-300 mb-3">{def.hint}</div>
      <div className="grid grid-cols-3 gap-2 mb-3">
        <div className="chip p-2"><div className="text-[10px] text-slate-400">{_t('Запас')}</div><div className="text-xl font-bold tabular-nums">{Math.floor(v)}<span className="text-xs text-slate-500">/{Math.floor(cap)}</span></div><Bar v={v / Math.max(1, cap)} color={def.color} h={6} /></div>
        <div className="chip p-2"><div className="text-[10px] text-slate-400">{_t('Баланс в минуту')}</div><div className={`text-xl font-bold tabular-nums ${Math.round(rate) > 0 ? 'text-emerald-400' : Math.round(rate) < 0 ? 'text-red-400' : 'text-slate-300'}`}>{fmtRate(rate)}</div><div className="text-[10px] text-slate-400">{_t('за последние 20 с')}</div></div>
        <div className="chip p-2 text-[11px] leading-snug"><div><span className="text-emerald-400">{_t('▲ приход')}</span> <b>{fmtInt(incTot)}</b>{_t('/мин')}</div><div><span className="text-red-400">{_t('▼ расход')}</span> <b>{fmtInt(outTot)}</b>{_t('/мин')}</div><div className="text-slate-500">{_t('среднее за ~')}{Math.max(1, g.srcHist.length)}  {_t('с')}</div></div>
      </div>
      {forecast && <div className={`text-xs mb-3 px-3 py-1.5 rounded-lg border ${rate < -0.05 ? 'border-red-400/40 bg-red-900/20 text-red-200' : 'border-amber-300/30 bg-amber-900/10 text-amber-100'}`}>{forecast}</div>}

      <div className="grid grid-cols-2 gap-3">
        <div>
          <div className="text-[11px] font-bold text-emerald-300 mb-1">{_t('▲ Что приносит')}</div>
          <div className="space-y-1">
            {prod.map(p => (
              <div key={p.t} className="chip px-2 py-1.5 text-xs">
                <div className="flex justify-between gap-2"><b>{TAG[p.t]}</b><b className={(inc[p.t] ?? 0) > 0 ? 'text-emerald-300' : 'text-slate-500'}>+{fmtInt(inc[p.t] ?? 0)}{_t('/мин')}</b></div>
                {p.n > 0 ? <div className="text-[10px] text-slate-400">{_t('зданий:')} {p.n}  {_t('· работников')} {p.workers}/{p.slots}{p.zones.length ? ` · ${p.zones.join(', ')}` : ''}</div> : <div className="text-[10px] text-slate-500">{_t('не построено —')} {BDEFS[p.t].desc.split('.')[0]}</div>}
                {p.stall && <div className="text-[10px] text-red-300">⚠ {p.stall}</div>}
              </div>
            ))}
            {extraInc.map(([k, x]) => <div key={k} className="chip px-2 py-1.5 text-xs flex justify-between"><span>{TAG[k] ?? k}</span><b className="text-emerald-300">+{fmtInt(x)}{_t('/мин')}</b></div>)}
            {!prod.length && !extraInc.length && <div className="text-xs text-slate-500">{_t('Пока ничего не приходит.')}</div>}
          </div>
        </div>
        <div>
          <div className="text-[11px] font-bold text-red-300 mb-1">{_t('▼ Что потребляет')}</div>
          <div className="space-y-1">
            {outList.map(([k, x]) => <div key={k} className="chip px-2 py-1.5 text-xs flex justify-between"><span>{TAG[k] ?? k}</span><b className="text-red-300">−{fmtInt(x)}{_t('/мин')}</b></div>)}
            {r === 'food' && !outList.some(([k]) => k === 'eat_v') && <div className="text-xs text-slate-500">{_t('Расход считается каждую секунду…')}</div>}
            {!outList.length && r !== 'food' && <div className="text-xs text-slate-500">{_t('Расходов за последнюю минуту не было.')}</div>}
            {r === 'food' && <div className="text-[10px] text-slate-400 px-1">{_t('Каждый человек ест 0.055/с · зимой ×1.5 · воины чуть больше. Едоков:')} {g.pop}.</div>}
            {r === 'silver' && <div className="text-[10px] text-slate-400 px-1">{_t('Серебро тратится на захват земель, найм, дипломатию и содержание дружины.')}</div>}
          </div>
        </div>
      </div>
      <div className="mt-3"><Mods g={g} r={r} /></div>
      <MarketRow g={g} r={r} />
    </ModalShell>
  );
}
