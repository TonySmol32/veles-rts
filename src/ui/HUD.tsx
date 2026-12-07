import { useEffect, useState } from 'react';
import type { Game } from '../game/game';
import { RES_LIST, SEASONS, SEASON_LEN, type Res } from '../game/defs';
import { resolveEvent, VICTORY, type GameEvent } from '../game/story';
import { CostRow, ResIcon, Tip } from './common';
import { Pause, Play, HelpCircle, Snowflake, Sun, Leaf, Flower2, Moon, SunMedium, Users, ChevronDown, ChevronUp, Swords, Menu, RotateCw, Globe2, Handshake } from 'lucide-react';
import { MusicToggle, SfxToggle } from './MusicToggle';
import { OrnBand, SvgDefs } from './MainMenu';

const SEASON_ICON = [Flower2, Sun, Leaf, Snowflake];
const SEASON_COLOR = ['#9fe08a', '#ffd25a', '#ff9a4a', '#9fd8ff'];

interface TopBarProps {
  g: Game; parties: number;
  onMenu: () => void; onHelp: () => void; onRes: (r: Res) => void; onPop: () => void; onLands: () => void; onDip: () => void;
  openRes: Res | null; popOpen: boolean; landsOpen: boolean; dipOpen: boolean;
}

/** Одна компактная карточка на всю ширину: время и сезон · ресурсы · население и воины · земли и дипломатия */
export function TopBar({ g, parties, onMenu, onHelp, onRes, onPop, onLands, onDip, openRes, popOpen, landsOpen, dipOpen }: TopBarProps) {
  const SI = SEASON_ICON[g.season], col = SEASON_COLOR[g.season];
  const h = g.hour, hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
  const night = h >= 20 || h < 4;
  const seasonProg = g.seasonF % 1;
  const winterSoon = g.season === 2 && seasonProg > 0.4;
  return (
    <div className="absolute top-2 inset-x-2 pointer-events-none">
      <div className="panel panel-gold panel-slim pointer-events-auto flex items-center gap-2.5 h-11 px-3.5">
        {/* время и сезон */}
        <Tip side="bottom-start" tip={<div>Сезон длится {SEASON_LEN / 60} мин. Зима: расход еды ×1.5, фермы почти встают, нужны дрова.</div>}>
          <div className="relative flex items-center gap-2 pb-[3px] min-w-[188px]">
            <SI size={17} color={col} className="shrink-0" />
            <div className="font-title text-[15px] leading-none whitespace-nowrap" style={{ color: col }}>{SEASONS[g.season]} <span className="text-[11px] text-slate-400 font-sans">· год {g.year}</span></div>
            <div className="flex items-center gap-1 text-xs text-slate-300 tabular-nums leading-none">{night ? <Moon size={12} /> : <SunMedium size={12} />}{String(hh).padStart(2, '0')}:{String(mm).padStart(2, '0')}</div>
            {winterSoon && <span className="text-[10px] text-sky-200 font-bold leading-none pulse-red rounded px-1 py-0.5">❄ зима</span>}
            <div className="absolute left-0 right-0 bottom-[-4px] h-[2px] rounded-full bg-white/10 overflow-hidden"><i className="block h-full rounded-full" style={{ width: `${seasonProg * 100}%`, background: col }} /></div>
          </div>
        </Tip>

        <div className="hud-sep" />

        {/* ресурсы — без отдельных карточек: значок, число, прирост и тонкая шкала заполнения склада */}
        <div className="flex items-center gap-0.5 flex-1 min-w-0 overflow-x-auto no-scrollbar justify-center">
          {RES_LIST.map(r => {
            const v = Math.floor(g.res[r.id]), cap = Math.floor(g.cap[r.id]), rt = g.rate[r.id];
            const full = v >= cap - 0.5 && r.id !== 'silver', low = r.id === 'food' && (v < 30 || (rt < 0 && v < 80));
            return (
              <button key={r.id} onClick={() => onRes(r.id)} className={`tb-res ${openRes === r.id ? 'open' : ''} ${low ? 'pulse-red' : ''}`}
                title={`${r.name}: ${v} / ${cap} · ${rt >= 0 ? '+' : ''}${rt.toFixed(1)} в минуту — нажмите, чтобы увидеть подробности`}>
                <ResIcon r={r.id} size={16} />
                <span className={`text-[13px] font-bold tabular-nums ${full ? 'text-amber-300' : low ? 'text-red-300' : 'text-white'}`}>{v}</span>
                <span className={`hidden min-[1420px]:inline-block min-w-[26px] text-[10px] tabular-nums font-semibold ${rt > 0.05 ? 'text-emerald-400' : rt < -0.05 ? 'text-red-400' : 'text-slate-600'}`}>{rt >= 0 ? '+' : ''}{rt.toFixed(1)}</span>
                {r.id !== 'silver' && <span className="cap"><i style={{ width: `${Math.min(1, v / Math.max(1, cap)) * 100}%`, background: full ? '#f2c14e' : r.color, opacity: full ? 1 : 0.75 }} /></span>}
              </button>
            );
          })}
        </div>

        <div className="hud-sep" />

        {/* население и воины */}
        <button className={`tb-btn ${popOpen ? 'on' : ''}`} title={`Население: ${g.pop} из ${g.housing} · свободных ${g.free} · работают ${g.working}`} onClick={onPop}>
          <Users size={16} className="text-amber-200" /><span className="tabular-nums">{g.pop}<span className="text-[10px] text-slate-400 font-semibold">/{g.housing}</span></span>
        </button>
        <button className={`tb-btn ${g.military ? '' : 'opacity-55'}`} title="Выделить всех воинов (повторный клик — показать их на карте)" onClick={() => g.input.selectArmy()}>
          <Swords size={16} className="text-amber-200" /><span className="tabular-nums">{g.military}</span>
        </button>

        <div className="hud-sep" />

        {/* земли и дипломатия */}
        <button className={`tb-btn ${landsOpen ? 'on' : ''}`} title="Земли: что известно об исследованных территориях" onClick={onLands}><Globe2 size={17} /></button>
        <button className={`tb-btn ${dipOpen ? 'on' : ''}`} title="Дипломатия: князь, Леший, разбойники" onClick={onDip}><Handshake size={17} /><span className="badge">{parties}</span></button>

        <div className="hud-sep" />
        <MusicToggle bare />
        <SfxToggle bare />
        <button className="tb-btn dim" title="Справка" onClick={onHelp}><HelpCircle size={16} /></button>
        <button className="tb-btn dim" title="Меню (Esc)" onClick={onMenu}><Menu size={16} /></button>
      </div>
    </div>
  );
}

/** Тонкая полоска управления временем — над миникартой */
export function SpeedStrip({ g }: { g: Game }) {
  return (
    <div className="strip pointer-events-auto">
      <button className={g.paused ? 'on' : ''} title="Пауза (P)" onClick={() => { g.paused = !g.paused; g.emit(); }}>{g.paused ? <Play size={10} fill="currentColor" /> : <Pause size={10} fill="currentColor" />}</button>
      <i />
      {[1, 2, 4].map(s => <button key={s} className={g.speed === s ? 'on' : ''} title={`Скорость ×${s} (${s === 4 ? 3 : s})`} onClick={() => { g.speed = s; g.emit(); }}>×{s}</button>)}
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
  const col = { info: '#7dd3fc', good: '#34d399', bad: '#f87171', warn: '#fcd34d' };
  return (
    <div className="flex flex-col gap-1.5 w-[290px] max-w-full">
      {list.map(n => (
        <div key={n.id} className="panel panel-slim pop-in flex items-start gap-2 px-3 py-1.5 text-xs leading-snug" style={{ animation: 'pop .25s ease-out, fadeout 8s linear forwards' }}>
          <i className="mt-[5px] block w-1.5 h-1.5 rotate-45 shrink-0" style={{ background: col[n.kind], boxShadow: `0 0 6px ${col[n.kind]}` }} /><span>{n.text}</span>
        </div>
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
    <div className="panel panel-gold pop-in pointer-events-auto w-[540px] max-w-[94vw] p-3 sm:p-4" style={{ ['--panel-bg' as any]: 'linear-gradient(180deg, rgba(27,37,50,.82), rgba(12,17,25,.88))', boxShadow: `0 0 40px ${tone}33, 0 10px 40px rgba(0,0,0,.6)` }}>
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
    <div className="panel panel-slim pointer-events-none px-4 py-1.5 text-center text-xs">
      <div className="flex items-center justify-center gap-3">
        <span className="font-title text-sm text-amber-200">{p.name}</span>
        {g.input.placeMsg ? <span className="text-red-300 font-semibold">✖ {g.input.placeMsg}</span> : <span className="text-emerald-300 font-semibold">✔ Можно строить</span>}
        {(p.wall || p.gate) && g.input.wallInfo && <span className="text-amber-100/90">{g.input.wallInfo}</span>}
      </div>
      <div className="mt-0.5 flex items-center justify-center gap-2 text-[11px] text-slate-400">
        {p.wall || p.gate
          ? <span>ЛКМ по <b className="text-amber-200/90">золотой границе</b> — {p.wall ? 'поставить звено · следующий клик до 5 звеньев от последнего достроит стену' : 'поставить ворота (2 звена, заменят частокол)'} · ПКМ / Esc — отмена</span>
          : <span>ЛКМ — поставить · <b className="text-amber-200/90">Колесо</b> / <b className="text-amber-200/90">R</b> — повернуть · ПКМ / Esc — отмена</span>}
        {!(p.wall || p.gate) && <button className="vm-cbtn dark pointer-events-auto !min-h-0 !py-0.5 !px-2 !text-xs inline-flex items-center gap-1" onClick={() => g.input.rotatePlacing()} title="Повернуть (колесо мыши / R)"><RotateCw size={12} /> {(g.input.placeRot * 90) % 360}°</button>}
      </div>
    </div>
  );
}

/** Брифинг перед стартом: красивая надпись «Новая земля», описание задания и кнопки */
export function StartScreen({ onStart, onBack }: { onStart: () => void; onBack: () => void }) {
  return (
    <div className="vm-modal-bg pointer-events-auto" style={{ zIndex: 60 }}>
      <SvgDefs />
      <div className="vm-modal vm-brief">
        <div className="vm-brief-body">
          <OrnBand cls="top" />
          <div className="vm-brief-title-wrap"><div className="vm-title-glow" /><div className="vm-title-shadow"><span className="vm-title">Новая земля</span></div></div>
          <OrnBand cls="bot" mini />
          <p>
            Князь отправил небольшую дружину переселенцев в неведомые земли. Основайте деревню, освойте окрестные леса, найдите древнее капище в чаще.
            Но земля не пуста: в лесах рыщут волки, в чаще хозяйничает Леший, а неподалёку встала лагерем шайка разбойников. Готовьтесь и к зиме — она не прощает безрассудных.
          </p>
          <div className="btns">
            <button className="vm-cbtn dark" onClick={onBack}>← В меню</button>
            <button className="vm-cbtn" onClick={onStart}>В путь!</button>
          </div>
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
      <div className="panel panel-gold pop-in w-[720px] max-w-[96vw] max-h-[94vh] overflow-y-auto p-4 sm:p-7" style={{ ['--panel-bg' as any]: win ? 'radial-gradient(circle at 50% 0%, rgba(90,70,20,.6), rgba(10,14,20,.88) 70%)' : 'radial-gradient(circle at 50% 0%, rgba(90,20,20,.6), rgba(10,14,20,.88) 70%)' }}>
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
