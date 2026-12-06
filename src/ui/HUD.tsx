import { useEffect, useState } from 'react';
import type { Game } from '../game/game';
import { RES_LIST, SEASONS, SEASON_LEN, type Res } from '../game/defs';
import { resolveEvent, VICTORY, type GameEvent } from '../game/story';
import { Bar, CostRow, ResIcon, Tip } from './common';
import { Pause, Play, FastForward, HelpCircle, Snowflake, Sun, Leaf, Flower2, Moon, SunMedium, Users, ChevronDown, ChevronUp, Swords, Menu, RotateCw, Maximize, Minimize } from 'lucide-react';
import { fullscreenSupported, toggleFullscreen, useFullscreen } from '../game/fullscreen';

const SEASON_ICON = [Flower2, Sun, Leaf, Snowflake];
const SEASON_COLOR = ['#9fe08a', '#ffd25a', '#ff9a4a', '#9fd8ff'];

export function TopBar({ g, onMenu, onHelp, onRes, onPop, openRes, popOpen }: { g: Game; onMenu: () => void; onHelp: () => void; onRes: (r: Res) => void; onPop: () => void; openRes: Res | null; popOpen: boolean }) {
  const fs = useFullscreen();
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
        <button title="Выделить всех воинов (повторный клик — показать их на карте)" onClick={() => g.input.selectArmy()} className={`panel panel-gold flex items-center gap-1.5 px-2.5 py-1.5 h-full cursor-pointer hover:brightness-125 ${g.military ? '' : 'opacity-60'}`}>
          <Swords size={20} className="text-amber-200" />
          <div className="leading-tight text-left text-[11px] font-bold text-amber-100">Все<br />войска <span className="text-slate-400 font-semibold tabular-nums">{g.military}</span></div>
        </button>
        <div className="panel panel-gold flex items-center gap-1 px-2 py-1.5">
          <button className={`btn !p-1.5 ${g.paused ? 'gold' : ''}`} title="Пауза (P)" onClick={() => { g.paused = !g.paused; g.emit(); }}>{g.paused ? <Play size={15} /> : <Pause size={15} />}</button>
          {[1, 2, 4].map(s => <button key={s} title={`Скорость ×${s} (${s === 4 ? 3 : s})`} className={`btn !px-2 !py-1.5 ${g.speed === s ? 'gold' : ''}`} onClick={() => { g.speed = s; g.emit(); }}>{s === 1 ? '×1' : <>×{s}</>}</button>)}
          <FastForward size={0} />
          <button className="btn !p-1.5" title="Справка" onClick={onHelp}><HelpCircle size={15} /></button>
          {fullscreenSupported() && <button className="btn !p-1.5" title={fs ? 'Выйти из полноэкранного режима' : 'На весь экран'} onClick={() => toggleFullscreen()}>{fs ? <Minimize size={15} /> : <Maximize size={15} />}</button>}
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
    <div className="vm-obj pointer-events-auto">
      <button className="vm-obj-head" onClick={() => setOpen(!open)}>
        <span style={{ color: '#f0c050' }}>◆</span><span className="flex-1 text-left">Миссия: «Новая земля»</span>{open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {open && (
        <div className="vm-obj-body">
          {doneStages.map(st => <div key={st.stage} className="it done"><i /><span>{st.title}</span></div>)}
          {g.stageIdx < g.objectives.length && (
            <div>
              <div className="stage">{cur.title}</div>
              {cur.items.map(it => <div key={it.id} className={`it ${it.done ? 'done' : ''}`}><i /><span>{it.text}</span></div>)}
              <div className="hint">{cur.hint}</div>
            </div>
          )}
          <div className="sep">
            <div className="vt">Условия победы</div>
            {VICTORY.map(v => { const ok = v.check(g); return <div key={v.id} className={`it ${ok ? 'done' : ''}`}><i /><span>{v.text}</span></div>; })}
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

/** Красное уведомление «На вас напали!»: висит сверху по центру, пока на нашей земле есть враги. Клик — камера к врагам. */
export function AttackAlert({ g, compact = false }: { g: Game; compact?: boolean }) {
  if (!g.started || g.over || !g.invaders.length) return null;
  return (
    <button type="button" className={`attack-alert pointer-events-auto ${compact ? 'compact' : ''}`} onClick={() => g.focusInvaders()} title="Нажмите, чтобы перейти к врагам на вашей земле">
      <span className="aa-ico">⚔</span>
      <span className="aa-txt"><b>На вас напали!</b><span>{g.invaderText} на ваших землях</span></span>
      <span className="aa-go">К врагам ›</span>
    </button>
  );
}

export function EventCard({ g, ev }: { g: Game; ev: GameEvent }) {
  const left = ev.expire !== undefined ? Math.max(0, ev.expire - g.time) : null;
  const tone = { good: '#7ee08a', bad: '#ff8a6a', neutral: '#e8c26a', mystic: '#b8a8ff' }[ev.kind];
  return (
    <div className="panel panel-gold pop-in pointer-events-auto w-[540px] max-w-[94vw] p-3 sm:p-4" style={{ background: 'linear-gradient(180deg, rgba(27,37,50,.8), rgba(12,17,25,.84))', boxShadow: `0 0 40px ${tone}33, 0 10px 40px rgba(0,0,0,.6)` }}>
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
      <div className="mt-1 flex items-center justify-center gap-2 text-[11px] text-slate-300">
        <span><b className="text-amber-200">Колесо мыши</b> / <b className="text-amber-200">R</b> — повернуть здание на 90°</span>
        <button className="vm-cbtn dark pointer-events-auto !min-h-0 !py-0.5 !px-2 !text-xs inline-flex items-center gap-1" onClick={() => g.input.rotatePlacing()} title="Повернуть (колесо мыши / R)"><RotateCw size={12} /> {(g.input.placeRot * 90) % 360}°</button>
      </div>
    </div>
  );
}

function HudOrn() {
  return (
    <svg viewBox="0 0 420 22" className="block w-full h-auto" style={{ overflow: 'visible' }}>
      <defs>
        <pattern id="hud-rh" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M5 0.8 L9.2 5 L5 9.2 L0.8 5Z" fill="none" stroke="#c2352b" strokeWidth="1.3" /><circle cx="5" cy="5" r="1" fill="#ead9b4" /></pattern>
      </defs>
      <rect x="6" y="3" width="408" height="2" fill="#a8261e" /><rect x="6" y="18" width="408" height="2" fill="#a8261e" />
      <rect x="6" y="6.5" width="408" height="10" fill="url(#hud-rh)" opacity=".95" />
      <g transform="translate(210 11.5)"><path d="M0 -11 L16 0 L0 11 L-16 0Z" fill="#a8261e" stroke="#2e0806" strokeWidth="2" /><path d="M0 -6 L7 0 L0 6 L-7 0Z" fill="#ead9b4" /></g>
    </svg>
  );
}

export function StartScreen({ onStart, onBack }: { onStart: () => void; onBack: () => void }) {
  const K = ({ children }: { children: React.ReactNode }) => <b>{children}</b>;
  return (
    <div className="vm-modal-bg pointer-events-auto" style={{ zIndex: 60 }}>
      <div className="vm-modal vm-brief">
        <div className="vm-modal-head"><h2>ВЕЛЕС</h2></div>
        <div className="vm-brief-body">
          <div className="kicker">Стратегия в реальном времени</div>
          <div className="mission">Миссия «Новая земля»</div>
          <HudOrn />
          <p>
            Князь отправил небольшую дружину переселенцев в неведомые земли. Основайте деревню, освойте окрестные леса, найдите древнее капище в чаще.
            Но земля не пуста: в лесах рыщут волки, в чаще хозяйничает Леший, а неподалёку встала лагерем шайка разбойников. Готовьтесь и к зиме — она не прощает безрассудных.
          </p>
          <div className="keys hidden [@media(pointer:fine)]:grid">
            <div><K>ЛКМ</K> — выбрать · <K>рамка</K> — группа</div>
            <div><K>ПКМ</K> — приказ / профессия</div>
            <div><K>WASD</K> / края экрана — камера</div>
            <div><K>Колесо</K> — зум · <K>Q/E</K> — поворот</div>
            <div><K>Колесо при стройке</K> — повернуть здание</div>
            <div><K>Средняя кнопка</K> — наклон камеры</div>
            <div><K>X</K> стоять · <K>H</K> держать · <K>F</K> марш</div>
            <div><K>P</K> пауза · <K>1/2/3</K> скорость</div>
          </div>
          <div className="keys grid [@media(pointer:fine)]:hidden" style={{ gridTemplateColumns: '1fr' }}>
            <div>👆 <K>Тап</K> — выбрать; с выбранными жителями — приказ</div>
            <div>↔ <K>Свайп</K> — камера · 🤏 <K>щипок</K> — зум</div>
            <div>⏺ <K>Долгое нажатие + протяжка</K> — рамка</div>
            <div>🔨 <K>«Строить»</K> — меню строительства, ⟳ — повернуть здание</div>
          </div>
          <div className="btns">
            <button className="vm-cbtn dark" onClick={onBack}>← В меню</button>
            <button className="vm-cbtn" onClick={onStart}>В путь!</button>
          </div>
          <div className="foot">Сутки — 24 минуты, ночь с 20:00 до 4:00. Один сезон — 4,5 минуты.</div>
        </div>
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
      <div className="panel panel-gold pop-in w-[720px] max-w-[96vw] max-h-[94vh] overflow-y-auto p-4 sm:p-7" style={{ background: win ? 'radial-gradient(circle at 50% 0%, rgba(90,70,20,.6), rgba(10,14,20,.84) 70%)' : 'radial-gradient(circle at 50% 0%, rgba(90,20,20,.6), rgba(10,14,20,.84) 70%)' }}>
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
    ['Профессии', 'Выделите жителя и кликните ПРАВОЙ кнопкой по профессиональному зданию (Лесопилка → лесоруб, Охотничий двор → охотник, Пристань → рыбак…). Либо выберите профессию в панели жителя. Градница возвращает в свободные.'],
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
