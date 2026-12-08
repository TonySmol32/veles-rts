import type { Game } from '../game/game';
import { BDEFS, RES_LIST, TRADE_PRICES, ZONES, type Res } from '../game/defs';
import { Bar, ModalShell, ResIcon, fmtTime } from './common';
import { Store } from 'lucide-react';

const TAG: Record<string, string> = {
  farm: 'Фермы', lodge: 'Охотничьи дворы', sawmill: 'Лесопилки', pier: 'Рыбацкие пристани', quarry: 'Каменоломни', mine: 'Рудники',
  apiary: 'Пасеки', craft: 'Ремесленники', market: 'Торговцы на рынке', idol: 'Капища', shrine: 'Святилища', volkhvhut: 'Избы волхвов',
  kill: 'Трофеи с врагов и зверей', trade: 'Торговля на рынке', event: 'События, дары и находки', build: 'Строительство и улучшения',
  train: 'Найм воинов', research: 'Исследования', magic: 'Обряды и зелья', diplomacy: 'Дипломатия', capture: 'Захват земель',
  refund: 'Возврат при разборе / отмене', eat_v: 'Жители едят', eat_s: 'Воины едят', upkeep: 'Содержание дружины',
  fire: 'Дрова на отопление', forage: 'Сбор ягод свободными жителями', other: 'Прочее',
};
/** Какие здания производят ресурс */
const PRODUCERS: Partial<Record<Res, string[]>> = {
  food: ['farm', 'lodge', 'pier'], wood: ['sawmill'], stone: ['quarry'], iron: ['mine'], silver: ['market'],
  honey: ['apiary'], fur: ['lodge'], spirit: ['idol', 'shrine', 'volkhvhut'], tools: ['craft'],
};
const sgn = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1);

function Mods({ g, r }: { g: Game; r: Res }) {
  const m: { t: string; v: string; good: boolean }[] = [];
  const pct = (x: number) => `${x >= 1 ? '+' : '−'}${Math.abs(Math.round((x - 1) * 100))}%`;
  const add = (t: string, x: number) => { if (Math.abs(x - 1) > 0.005) m.push({ t, v: pct(x), good: x >= 1 }); };
  if (r === 'food') {
    add('Сезон (фермы)', g.seasonMul('farm')); add('Сезон (охота)', g.seasonMul('hunt')); add('Сезон (рыбалка)', g.seasonMul('fish'));
    if (g.techs.has('plow')) add('Железный плуг', 1.25); if (g.techs.has('hunt')) add('Охотничьи луки', 1.3);
    if (g.badHarvestUntil > g.time) add('Плохой урожай', 0.55);
    if (g.fertileUntil > g.time) m.push({ t: `Плодородие от Лешего (${fmtTime(g.fertileUntil - g.time)})`, v: pct(g.fertileMul), good: true });
    m.push({ t: 'Расход еды: сезон', v: `×${g.seasonMul('eat')}`, good: g.seasonMul('eat') <= 1 });
    if (g.techs.has('thrift')) add('Запасливость (расход)', 0.85);
  }
  if (r === 'wood') {
    add('Сезон', g.seasonMul('wood')); add('Проклятие леса', g.curseWood); add('Договор с Лешим (чаща)', g.pactWood);
    if (g.woodBoostUntil > g.time) m.push({ t: `Дар Лешему (${fmtTime(g.woodBoostUntil - g.time)})`, v: pct(g.woodBoostMul), good: true });
    if (g.season === 3) m.push({ t: 'Зимой нужны дрова', v: `−${(0.016 * g.pop * 60).toFixed(1)}/мин`, good: false });
  }
  if (r !== 'silver' && r !== 'spirit' && r !== 'tools') { if (g.techs.has('ancestors')) add('Благословение предков', 1.1); if (g.blessUntil > g.time) add('Покровительство духов', 1.25); if (g.coldT > 0) add('Холод (нет дров)', 0.7); }
  if (r === 'spirit') { if (g.techs.has('respect')) add('Почтение духов', 1.4); }
  if (!m.length) return null;
  return (
    <div>
      <div className="text-[11px] font-bold text-slate-300 mb-1">Влияет на добычу</div>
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
      <div className="flex items-center gap-2 mb-2"><Store size={16} className="text-amber-200" /><div className="font-title text-amber-200 text-base">Рынок</div></div>
      {!p ? <div className="text-xs text-slate-400">Этот ресурс на рынке не продаётся и не покупается.</div> : (
        <div className="flex flex-wrap gap-2">
          {[10, 50].map(n => {
            const buy = Math.ceil(p.buy * n), sell = Math.floor(p.sell * n);
            const canBuy = g.res.silver >= buy && g.res[r] + n <= g.cap[r], canSell = g.res[r] >= n;
            return (
              <div key={n} className="chip px-3 py-2 flex items-center gap-2 text-xs">
                <ResIcon r={r} size={16} /><b>{n}</b>
                <button className={`btn !py-1 !px-2 !text-xs ${canBuy ? '' : 'off'}`} onClick={() => { if (!canBuy) return; g.addRes('silver', -buy, undefined, undefined, 'trade'); g.addRes(r, n, undefined, undefined, 'trade'); g.emit(); }}>Купить · {buy} <ResIcon r="silver" size={12} /></button>
                <button className={`btn !py-1 !px-2 !text-xs ${canSell ? '' : 'off'}`} onClick={() => { if (!canSell) return; g.addRes(r, -n, undefined, undefined, 'trade'); g.addRes('silver', sell, undefined, undefined, 'trade'); g.emit(); }}>Продать · {sell} <ResIcon r="silver" size={12} /></button>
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
  if (rate < -0.05 && v > 0) forecast = `При таком расходе запаса хватит примерно на ${fmtTime(v / (-rate) * 60)}`;
  else if (rate > 0.05 && v < cap - 0.5) forecast = `Хранилище заполнится через ${fmtTime((cap - v) / rate * 60)}`;
  else if (v >= cap - 0.5 && r !== 'silver') forecast = 'Хранилище заполнено — лишнее пропадает. Постройте склад.';
  return (
    <ModalShell onClose={onClose} width={720}
      icon={<span className="rounded-lg p-1.5" style={{ background: `${def.color}22`, border: `1px solid ${def.color}66` }}><ResIcon r={r} size={22} /></span>}
      title={<span style={{ color: def.color }}>{def.name}</span>}>
      <div className="text-xs text-slate-300 mb-3">{def.hint}</div>
      <div className="grid grid-cols-3 gap-2 mb-3">
        <div className="chip p-2"><div className="text-[10px] text-slate-400">Запас</div><div className="text-xl font-bold tabular-nums">{Math.floor(v)}<span className="text-xs text-slate-500">/{Math.floor(cap)}</span></div><Bar v={v / Math.max(1, cap)} color={def.color} h={6} /></div>
        <div className="chip p-2"><div className="text-[10px] text-slate-400">Баланс в минуту</div><div className={`text-xl font-bold tabular-nums ${rate > 0.05 ? 'text-emerald-400' : rate < -0.05 ? 'text-red-400' : 'text-slate-300'}`}>{sgn(rate)}</div><div className="text-[10px] text-slate-400">за последние 20 с</div></div>
        <div className="chip p-2 text-[11px] leading-snug"><div><span className="text-emerald-400">▲ приход</span> <b>{incTot.toFixed(1)}</b>/мин</div><div><span className="text-red-400">▼ расход</span> <b>{outTot.toFixed(1)}</b>/мин</div><div className="text-slate-500">среднее за ~{Math.max(1, g.srcHist.length)} с</div></div>
      </div>
      {forecast && <div className={`text-xs mb-3 px-3 py-1.5 rounded-lg border ${rate < -0.05 ? 'border-red-400/40 bg-red-900/20 text-red-200' : 'border-amber-300/30 bg-amber-900/10 text-amber-100'}`}>{forecast}</div>}

      <div className="grid grid-cols-2 gap-3">
        <div>
          <div className="text-[11px] font-bold text-emerald-300 mb-1">▲ Что приносит</div>
          <div className="space-y-1">
            {prod.map(p => (
              <div key={p.t} className="chip px-2 py-1.5 text-xs">
                <div className="flex justify-between gap-2"><b>{TAG[p.t]}</b><b className={(inc[p.t] ?? 0) > 0 ? 'text-emerald-300' : 'text-slate-500'}>+{(inc[p.t] ?? 0).toFixed(1)}/мин</b></div>
                {p.n > 0 ? <div className="text-[10px] text-slate-400">зданий: {p.n} · работников {p.workers}/{p.slots}{p.zones.length ? ` · ${p.zones.join(', ')}` : ''}</div> : <div className="text-[10px] text-slate-500">не построено — {BDEFS[p.t].desc.split('.')[0]}</div>}
                {p.stall && <div className="text-[10px] text-red-300">⚠ {p.stall}</div>}
              </div>
            ))}
            {extraInc.map(([k, x]) => <div key={k} className="chip px-2 py-1.5 text-xs flex justify-between"><span>{TAG[k] ?? k}</span><b className="text-emerald-300">+{x.toFixed(1)}/мин</b></div>)}
            {!prod.length && !extraInc.length && <div className="text-xs text-slate-500">Пока ничего не приходит.</div>}
          </div>
        </div>
        <div>
          <div className="text-[11px] font-bold text-red-300 mb-1">▼ Что потребляет</div>
          <div className="space-y-1">
            {outList.map(([k, x]) => <div key={k} className="chip px-2 py-1.5 text-xs flex justify-between"><span>{TAG[k] ?? k}</span><b className="text-red-300">−{x.toFixed(1)}/мин</b></div>)}
            {r === 'food' && !outList.some(([k]) => k === 'eat_v') && <div className="text-xs text-slate-500">Расход считается каждую секунду…</div>}
            {!outList.length && r !== 'food' && <div className="text-xs text-slate-500">Расходов за последнюю минуту не было.</div>}
            {r === 'food' && <div className="text-[10px] text-slate-400 px-1">Каждый человек ест 0.055/с · зимой ×1.5 · воины чуть больше. Едоков: {g.pop}.</div>}
            {r === 'silver' && <div className="text-[10px] text-slate-400 px-1">Серебро тратится на захват земель, найм, дипломатию и содержание дружины.</div>}
          </div>
        </div>
      </div>
      <div className="mt-3"><Mods g={g} r={r} /></div>
      <MarketRow g={g} r={r} />
    </ModalShell>
  );
}
