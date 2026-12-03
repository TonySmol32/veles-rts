import { useEffect, useState } from 'react';
import type { Game } from '../game/game';
import { RES_LIST, SEASONS, SEASON_LEN, type Res } from '../game/defs';
import { resolveEvent, VICTORY, type GameEvent } from '../game/story';
import { Bar, CostRow, ResIcon, Tip } from './common';
import { Check, Circle, Pause, Play, FastForward, HelpCircle, Snowflake, Sun, Leaf, Flower2, Moon, SunMedium, Users, ChevronDown, ChevronUp, Swords, Menu } from 'lucide-react';

const SEASON_ICON = [Flower2, Sun, Leaf, Snowflake];
const SEASON_COLOR = ['#9fe08a', '#ffd25a', '#ff9a4a', '#9fd8ff'];

export function TopBar({ g, onMenu, onHelp, onRes, onPop, openRes, popOpen }: { g: Game; onMenu: () => void; onHelp: () => void; onRes: (r: Res) => void; onPop: () => void; openRes: Res | null; popOpen: boolean }) {
  const SI = SEASON_ICON[g.season];
  const h = g.hour, hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
  const night = h >= 20 || h < 4;
  const seasonProg = g.seasonF % 1;
  const winterSoon = g.season === 2 && seasonProg > 0.4;
  const rate = (r: Res) => g.rate[r];
  return (
    <div className="absolute top-0 inset-x-0 flex items-start justify-between gap-2 p-2 pointer-events-none">
      {/* время и сезон */}
      <div className="panel panel-gold pointer-events-auto flex items-center gap-3 px-3 py-1.5 min-w-[232px]">
        <div className="rounded-full p-2" style={{ background: `${SEASON_COLOR[g.season]}22`, border: `1px solid ${SEASON_COLOR[g.season]}77` }}><SI size={22} color={SEASON_COLOR[g.season]} /></div>
        <div className="flex-1 leading-tight">
          <div className="font-title text-lg" style={{ color: SEASON_COLOR[g.season] }}>{SEASONS[g.season]} <span className="text-xs text-slate-400 font-sans">· год {g.year}</span></div>
          <div className="flex items-center gap-1.5 text-xs text-slate-300">{night ? <Moon size={12} /> : <SunMedium size={12} />} {String(hh).padStart(2, '0')}:{String(mm).padStart(2, '0')}</div>
          <Tip tip={<div>Сезон длится {SEASON_LEN / 60} мин. Зима: расход еды ×1.5, фермы почти встают, нужны дрова.</div>} side="bottom"><div className="mt-0.5"><Bar v={seasonProg} color={SEASON_COLOR[g.season]} h={5} /></div></Tip>
        </div>
        {winterSoon && <div className="text-[10px] text-sky-200 font-bold leading-tight text-center pulse-red rounded px-1">❄ Скоро<br />зима!</div>}
      </div>

      {/* ресурсы */}
      <div className="panel panel-gold pointer-events-auto flex items-stretch gap-1 px-2 py-1.5">
        {RES_LIST.map(r => {
          const v = Math.floor(g.res[r.id]), cap = Math.floor(g.cap[r.id]), rt = rate(r.id);
          const full = v >= cap - 0.5 && r.id !== 'silver', low = r.id === 'food' && (v < 30 || (rt < 0 && v < 80));
          return (
            <button key={r.id} title={`${r.name}: нажмите, чтобы увидеть подробности`} onClick={() => onRes(r.id)} className={`text-left flex items-center gap-1.5 px-2 py-0.5 rounded-lg transition cursor-pointer ${low ? 'pulse-red bg-red-900/30' : openRes === r.id ? 'bg-amber-300/20' : 'bg-white/5 hover:bg-white/15'} border ${openRes === r.id ? 'border-amber-300/70' : 'border-white/5'} min-w-[74px]`}>
              <ResIcon r={r.id} size={20} />
              <div className="leading-none">
                <div className={`text-sm font-bold tabular-nums ${full ? 'text-amber-300' : 'text-white'}`}>{v}<span className="text-[10px] text-slate-500 font-medium">/{cap}</span></div>
                <div className={`text-[10px] tabular-nums font-semibold ${rt > 0.05 ? 'text-emerald-400' : rt < -0.05 ? 'text-red-400' : 'text-slate-500'}`}>{rt >= 0 ? '+' : ''}{rt.toFixed(1)}/м</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* население и скорость */}
      <div className="flex gap-2 pointer-events-auto">
        <button title="Список населения" onClick={onPop} className={`panel panel-gold flex items-center gap-2 px-3 py-1.5 h-full cursor-pointer hover:brightness-125 ${popOpen ? 'ring-2 ring-amber-300/60' : ''}`}>
          <Users size={20} className="text-amber-200" />
          <div className="leading-tight text-left"><div className="text-base font-bold tabular-nums">{g.pop}<span className="text-xs text-slate-400">/{g.housing}</span></div>
            <div className="text-[10px] text-slate-400 flex items-center gap-1"><Swords size={10} />{g.military} · свободных {g.free}</div></div>
        </button>
        <div className="panel panel-gold flex items-center gap-1 px-2 py-1.5">
          <button className={`btn !p-1.5 ${g.paused ? 'gold' : ''}`} title="Пауза (P)" onClick={() => { g.paused = !g.paused; g.emit(); }}>{g.paused ? <Play size={15} /> : <Pause size={15} />}</button>
          {[1, 2, 4].map(s => <button key={s} title={`Скорость ×${s} (${s === 4 ? 3 : s})`} className={`btn !px-2 !py-1.5 ${g.speed === s ? 'gold' : ''}`} onClick={() => { g.speed = s; g.emit(); }}>{s === 1 ? '×1' : <>×{s}</>}</button>)}
          <FastForward size={0} />
          <button className="btn !p-1.5" title="Справка" onClick={onHelp}><HelpCircle size={15} /></button>
          <button className="btn !p-1.5" title="Главное меню" onClick={onMenu}><Menu size={15} /></button>
        </div>
      </div>
    </div>
  );
}

export function Objectives({ g }: { g: Game }) {
  const [open, setOpen] = useState(true);
  const cur = g.objectives[Math.min(g.stageIdx, g.objectives.length - 1)];
  const doneStages = g.objectives.filter((_, i) => i < g.stageIdx);
  return (
    <div className="panel pointer-events-auto w-[300px] p-3 text-sm">
      <button className="w-full flex items-center justify-between" onClick={() => setOpen(!open)}>
        <div className="font-title text-amber-200 text-base">Миссия: «Новая земля»</div>{open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          {doneStages.map(s => <div key={s.stage} className="text-xs text-emerald-300/80 flex items-center gap-1"><Check size={12} />{s.title}</div>)}
          {g.stageIdx < g.objectives.length && (
            <div>
              <div className="text-xs font-bold text-amber-100 mb-1">{cur.title}</div>
              <div className="space-y-1">
                {cur.items.map(it => (
                  <div key={it.id} className={`flex items-start gap-1.5 text-xs leading-snug ${it.done ? 'text-emerald-300' : 'text-slate-200'}`}>
                    {it.done ? <Check size={13} className="mt-0.5 shrink-0" /> : <Circle size={13} className="mt-0.5 shrink-0 text-slate-500" />}<span className={it.done ? 'line-through opacity-70' : ''}>{it.text}</span>
                  </div>
                ))}
              </div>
              <div className="mt-2 text-[11px] text-slate-400 leading-snug border-l-2 border-amber-300/40 pl-2">{cur.hint}</div>
            </div>
          )}
          <div className="pt-1 border-t border-white/10">
            <div className="text-[11px] font-bold text-slate-300 mb-1">Условия победы</div>
            {VICTORY.map(v => { const ok = v.check(g); return <div key={v.id} className={`text-[11px] flex items-center gap-1 ${ok ? 'text-emerald-300' : 'text-slate-400'}`}>{ok ? <Check size={11} /> : <Circle size={11} />}{v.text}</div>; })}
          </div>
        </div>
      )}
    </div>
  );
}

export function Notices({ g, max = 8 }: { g: Game; max?: number }) {
  const [, force] = useState(0);
  useEffect(() => { const id = setInterval(() => force(x => x + 1), 500); return () => clearInterval(id); }, []);
  const now = performance.now();
  const list = g.notices.filter(n => now - n.t < 8000).slice(-max);
  const col = { info: 'border-sky-300/40', good: 'border-emerald-400/60', bad: 'border-red-400/70', warn: 'border-amber-300/70' };
  return (
    <div className="flex flex-col gap-1.5 w-[300px] max-w-full">
      {list.map(n => (
        <div key={n.id} className={`panel pop-in border-l-4 ${col[n.kind]} px-3 py-1.5 text-xs`} style={{ animation: 'pop .25s ease-out, fadeout 8s linear forwards' }}>{n.text}</div>
      ))}
    </div>
  );
}

export function EventCard({ g, ev }: { g: Game; ev: GameEvent }) {
  const left = ev.expire !== undefined ? Math.max(0, ev.expire - g.time) : null;
  const tone = { good: '#7ee08a', bad: '#ff8a6a', neutral: '#e8c26a', mystic: '#b8a8ff' }[ev.kind];
  return (
    <div className="panel panel-gold pop-in pointer-events-auto w-[540px] max-w-[94vw] p-3 sm:p-4" style={{ background: 'linear-gradient(180deg,#1b2532,#0c1119)', boxShadow: `0 0 40px ${tone}33, 0 10px 40px rgba(0,0,0,.6)` }}>
      <div className="flex gap-3">
        <div className="text-4xl w-14 h-14 rounded-xl flex items-center justify-center shrink-0" style={{ background: `${tone}22`, border: `1px solid ${tone}88` }}>{ev.icon}</div>
        <div className="flex-1">
          <div className="font-title text-xl leading-tight" style={{ color: tone }}>{ev.title}</div>
          <div className="text-sm text-slate-200 leading-snug mt-1">{ev.text}</div>
        </div>
      </div>
      <div className="mt-3 flex flex-col gap-1.5">
        {ev.options.map((o, i) => {
          const can = !o.need || g.canAfford(o.need);
          return (
            <button key={i} className={`btn !justify-between !items-start text-left !py-2 ${can ? '' : 'off'}`} onClick={() => resolveEvent(g, ev, i)}>
              <span><b className="text-sm">{o.label}</b>{o.sub && <span className="block text-[11px] font-normal text-slate-300 leading-snug">{o.sub}</span>}</span>
              {o.need && <CostRow cost={o.need} g={g} />}
            </button>
          );
        })}
      </div>
      {left !== null && <div className="mt-2 text-[11px] text-slate-400 text-right">Решение нужно принять за {Math.ceil(left)} с</div>}
    </div>
  );
}

export function PlacementBanner({ g }: { g: Game }) {
  const p = g.input.placing; if (!p) return null;
  return (
    <div className="panel pointer-events-none px-4 py-2 text-center text-sm">
      <div className="font-title text-amber-200">{p.name}</div>
      {g.input.placeMsg ? <div className="text-red-300 text-xs font-semibold">✖ {g.input.placeMsg}</div> : <div className="text-emerald-300 text-xs font-semibold">✔ Можно строить · ЛКМ — поставить · ПКМ / Esc — отмена</div>}
    </div>
  );
}

export function StartScreen({ onStart, onBack }: { onStart: () => void; onBack: () => void }) {
  const K = ({ children }: { children: React.ReactNode }) => <b className="text-amber-200">{children}</b>;
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm pointer-events-auto p-2">
      <div className="panel panel-gold pop-in w-[820px] max-w-full max-h-full overflow-y-auto p-4 sm:p-8 text-center" style={{ background: 'radial-gradient(circle at 50% 0%, rgba(80,60,20,.55), rgba(10,14,20,.96) 70%)' }}>
        <div className="text-amber-300/80 tracking-[0.3em] sm:tracking-[0.4em] text-[10px] sm:text-xs mb-1">СТРАТЕГИЯ В РЕАЛЬНОМ ВРЕМЕНИ</div>
        <h1 className="font-title text-4xl sm:text-6xl font-bold text-amber-200" style={{ textShadow: '0 0 30px rgba(232,194,106,.5), 0 3px 0 #5a3d10' }}>ВЕЛЕС</h1>
        <div className="font-title text-lg sm:text-2xl text-slate-200 mt-1 mb-3">Миссия «Новая земля»</div>
        <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-[640px] mx-auto">
          Князь отправил небольшую дружину переселенцев в неведомые земли. Основайте деревню, освойте окрестные леса, найдите древнее капище в чаще.
          Но земля не пуста: в лесах рыщут волки, в чаще хозяйничает Леший, а неподалёку встала лагерем шайка разбойников. Готовьтесь и к зиме — она не прощает безрассудных.
        </p>
        <div className="hidden [@media(pointer:fine)]:grid grid-cols-2 gap-x-6 gap-y-1 text-left text-xs text-slate-300 mt-5 max-w-[680px] mx-auto">
          <div><K>ЛКМ</K> — выбрать · <K>рамка</K> — группа</div>
          <div><K>ПКМ</K> — приказ · <K>ПКМ по зданию</K> — назначить профессию</div>
          <div><K>WASD / края экрана / ПКМ-тяга</K> — двигать камеру</div>
          <div><K>Колесо</K> — зум · <K>Q/E</K> — поворот</div>
          <div><K>Средняя кнопка</K> — вращать и наклонять камеру</div>
          <div><K>X</K> стоять · <K>H</K> держать · <K>F</K> атака-марш</div>
          <div><K>Пробел</K> — к выбранному / поселению</div>
          <div><K>P</K> пауза · <K>1/2/3</K> скорость ×1/×2/×4</div>
        </div>
        <div className="[@media(pointer:fine)]:hidden grid grid-cols-1 gap-y-1.5 text-left text-xs text-slate-300 mt-4 max-w-[420px] mx-auto">
          <div>👆 <K>Тап</K> — выбрать жителя, здание или район</div>
          <div>👆 <K>Тап по земле / врагу / зданию</K> с выбранными жителями — приказ</div>
          <div>↔ <K>Свайп</K> — двигать камеру · 🤏 <K>щипок</K> — зум · <K>два пальца вращают</K> — поворот</div>
          <div>⏺ <K>Долгое нажатие + протяжка</K> — выделить группу рамкой</div>
          <div>🔨 Кнопка <K>«Строить»</K> раскрывает меню зодчества, <K>«Ещё»</K> — миссия, земли, дипломатия, скорость</div>
        </div>
        <div className="flex flex-wrap justify-center gap-3 mt-5">
          <button className="btn !text-base !px-5 !min-h-[46px]" onClick={onBack}>← В меню</button>
          <button className="btn gold !text-lg !px-10 !py-3 !min-h-[46px]" onClick={onStart}>В путь!</button>
        </div>
        <div className="text-[11px] text-slate-500 mt-3">Сутки длятся 24 минуты: ночь с 20:00 до 4:00. Один сезон — 4.5 минуты.</div>
      </div>
    </div>
  );
}

export function EndScreen({ g }: { g: Game }) {
  const win = g.over === 'win';
  const s = g.stats;
  const mins = Math.floor(g.time / 60), secs = Math.floor(g.time % 60);
  const kills = Object.values(s.kills).reduce((a, b) => a + b, 0);
  const built = Object.values(s.built).reduce((a, b) => a + b, 0);
  const rows: [string, string | number][] = [
    ['Время в игре', `${mins} мин ${secs} с`], ['Пик населения', s.peakPop], ['Территорий под властью', g.zonesOwned()], ['Построено зданий', built], ['Обучено воинов', s.trained],
    ['Побеждено врагов и зверей', kills], ['Потеряно жителей и воинов', s.lost], ['Умерло от голода', s.starved], ['Принято решений в событиях', s.eventsDone],
    ['Артефакт', g.flags.artifact === 'amulet' ? 'Оберег Прародителей' : g.flags.artifact === 'rune' ? 'Руна предков' : '—'],
  ];
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm pointer-events-auto">
      <div className="panel panel-gold pop-in w-[720px] max-w-[96vw] max-h-[94vh] overflow-y-auto p-4 sm:p-7" style={{ background: win ? 'radial-gradient(circle at 50% 0%, rgba(90,70,20,.6), rgba(10,14,20,.97) 70%)' : 'radial-gradient(circle at 50% 0%, rgba(90,20,20,.6), rgba(10,14,20,.97) 70%)' }}>
        <div className="text-center">
          <div className="text-5xl mb-1">{win ? '🏆' : '💀'}</div>
          <h2 className="font-title text-4xl font-bold" style={{ color: win ? '#f2d27a' : '#ff8a7a' }}>{win ? 'Миссия выполнена!' : 'Поселение погибло'}</h2>
          <p className="text-sm text-slate-300 mt-2 max-w-[560px] mx-auto">{win ? 'Новая земля стала домом. Разбойники разбиты, древнее капище открыло тайну, а над деревней поднялся дым мирных очагов. Князь будет доволен.' : 'Огни погасли, и лес вернул себе эти земли. Но каждая неудача — урок для следующих переселенцев.'}</p>
        </div>
        <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 mt-5">
          {rows.map(([k, v]) => <div key={k} className="flex justify-between text-sm border-b border-white/10 pb-1"><span className="text-slate-300">{k}</span><b className="text-amber-200">{v}</b></div>)}
        </div>
        <div className="mt-4">
          <div className="text-xs text-slate-400 mb-1">Добыто за игру</div>
          <div className="flex flex-wrap gap-2">{RES_LIST.map(r => <span key={r.id} className="chip px-2 py-1 text-xs flex items-center gap-1"><ResIcon r={r.id} size={14} />{Math.floor(s.produced[r.id] ?? 0)}</span>)}</div>
        </div>
        <div className="flex justify-center gap-3 mt-6">
          <button className="btn gold !px-8 !py-2.5 !text-base" onClick={() => location.reload()}>Играть снова</button>
          {win && <button className="btn !px-6" onClick={() => { g.over = null; g.paused = false; g.emit(); }}>Продолжить играть</button>}
        </div>
      </div>
    </div>
  );
}

export function HelpModal({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    ['Профессии', 'Выделите жителя и кликните ПРАВОЙ кнопкой по профессиональному зданию (Лесопилка → лесоруб, Охотничий двор → охотник, Пристань → рыбак…). Либо выберите профессию в панели жителя. Зодчество возвращает в свободные.'],
    ['Строительство', 'Выберите здание в меню справа внизу и поставьте на землю вашего района. Каждый район даёт свои ресурсы, поэтому дома нужно ставить там, где есть лес, руда, вода, дичь или цветы. Строят свободные крестьяне.'],
    ['Территории', 'Кликните ЛКМ по соседнему району и нажмите «Захватить». Нужны серебро, свободный поселенец, разведанная земля и чтобы врагов не осталось. Число земель ограничено численностью населения.'],
    ['Война', 'Казармы, Оружейная и Конюшня обучают воинов из свободных жителей. Воины сами ищут врагов. ПКМ — идти/атаковать, X — стоять, H — держать позицию, F + ЛКМ — атака-марш.'],
    ['Развитие', 'Хозяйство — в Доме ремесленника, Военное дело — в Оружейной, Духовный путь — в Святилище. Выберите здание и изучайте.'],
    ['Зима', 'Зимой еда уходит на 50% быстрее, фермы почти не дают урожая, нужны дрова. Копите еду, стройте склады и пасеки заранее!'],
    ['Камера', 'WASD или края экрана, ПКМ-тяга по карте, колесо — зум, Q/E — поворот, СРЕДНЯЯ кнопка мыши (зажать и двигать) — вращение и наклон.'],
  ];
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm pointer-events-auto" onClick={onClose}>
      <div className="panel panel-gold pop-in w-[760px] max-w-[94vw] max-h-[88vh] overflow-y-auto p-6" onClick={e => e.stopPropagation()}>
        <div className="font-title text-2xl text-amber-200 mb-3">Справка</div>
        <div className="space-y-2.5">{rows.map(([t, d]) => <div key={t}><b className="text-amber-100">{t}.</b> <span className="text-sm text-slate-300">{d}</span></div>)}</div>
        <div className="text-right mt-4"><button className="btn gold" onClick={onClose}>Закрыть</button></div>
      </div>
    </div>
  );
}
