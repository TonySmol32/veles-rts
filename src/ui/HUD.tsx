import { memo, useEffect, useRef, useState } from 'react';
import type { Game } from '../game/game';
import { RES_LIST, SEASONS, MAPCFG, type Res, isSandbox } from '../game/defs';
import { mapExitLocked, requestReturnToMap } from '../game/nav';
import { marketQuest } from '../game/marketSpot';
import { resolveEvent, VICTORY, type GameEvent } from '../game/story';
import { CostRow, ResIcon, fmtRate, live, useGameSig, useObjOpen } from './common';
import { Moon, SunMedium, ChevronDown, ChevronUp, RotateCw, Handshake, EyeOff, Globe2 } from 'lucide-react';
import { OrnBand, SvgDefs } from './MainMenu';
import { IcBook, IcFir, IcGear, IcPause, IcPeople, IcPin, IcPlay, IcPlay2, IcPlay3, IcSwords, SeasonEmblem } from './hudIcons';
import { DialogueBox } from './DialogueBox';
import { SaveDot } from './SaveDot';
import { DOCK_H } from './Panels';
import { _t } from '../i18n';

const SEASON_COLOR = ['#9fe08a', '#ffd25a', '#ff9a4a', '#9fd8ff'];

interface TopBarProps {
  g: Game; parties: number;
  onMenu: () => void; onRes: (r: Res) => void; onPop: () => void; onLands: () => void; onDip: () => void;
  openRes: Res | null; popOpen: boolean; landsOpen: boolean; dipOpen: boolean;
}

/** Верхняя полоса из трёх «капсул» (как на референсе): медальон сезона и время · ресурсы · население, воины, земли, меню */
function TopBarView({ g, parties, onMenu, onRes, onPop, onLands, onDip, openRes, popOpen, landsOpen, dipOpen }: TopBarProps) {
  const col = SEASON_COLOR[g.season];
  const h = g.hour, hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
  const night = h >= 20 || h < 4;
  const seasonProg = g.seasonF % 1;
  const winterSoon = g.season === 2 && seasonProg > 0.4;
  const peasants = g.free + g.working; // крестьяне: свободные и работающие (воины не в счёт)
  return (
    <div className="absolute top-2 inset-x-2 pointer-events-none">
      <div className="hud-top">
        {/* время и сезон */}
        <div className={`hud-season leaves-tl pointer-events-auto cursor-pointer ${g.overviewOpen ? 'ov-on' : ''}`} data-s={g.season} role="button" tabIndex={0}
          title={_t('Поселение «Новая земля»')}
          onClick={() => { g.overviewOpen = !g.overviewOpen; if (g.overviewOpen) g.input.clearSel(); g.emit(); }}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); g.overviewOpen = !g.overviewOpen; if (g.overviewOpen) g.input.clearSel(); g.emit(); } }}>
          <div className="medal"><SeasonEmblem season={g.season} size={34} /></div>
          <div className="hud-cap hud-pill">
            <div className="s-name">{SEASONS[g.season]}{winterSoon && <span className="text-[10px] text-sky-200 font-bold leading-none pulse-red rounded px-1 py-0.5">{_t('❄ зима')}</span>}</div>
            <div className="s-sub"><span>{_t('· год').replace(/^[^\p{L}\p{N}]+/u, '')} {g.year}</span><i className="dot" /><b className="tabular-nums">{night ? <Moon size={11} /> : <SunMedium size={11} />}{String(hh).padStart(2, '0')}:{String(mm).padStart(2, '0')}</b></div>
            <div className="s-bar"><i style={{ width: `${seasonProg * 100}%`, background: col }} /></div>
          </div>
        </div>

        {/* ресурсы — значок, число, прирост и тонкая шкала заполнения склада */}
        <div className="hud-cap tips hud-resbar pointer-events-auto">
          <div className="res-row flex items-center gap-0.5 flex-1 min-w-0 overflow-x-auto no-scrollbar justify-center">
            {RES_LIST.map(r => {
              const v = Math.floor(g.res[r.id]), cap = Math.floor(g.cap[r.id]), rt = g.rate[r.id], rr = Math.round(rt);
              const full = v >= cap - 0.5 && r.id !== 'silver', low = r.id === 'food' && (v < 30 || (rt < 0 && v < 80));
              return (
                <button key={r.id} onClick={() => onRes(r.id)} className={`tb-res ${openRes === r.id ? 'open' : ''} ${low ? 'pulse-red' : ''}`}
                  title={_t('{0}: {1} / {2} · {3} в минуту — нажмите, чтобы увидеть подробности', r.name, v, cap, fmtRate(rt))}>
                  <ResIcon r={r.id} size={21} />
                  <span className={`text-[13px] font-bold tabular-nums ${full ? 'text-amber-300' : low ? 'text-red-300' : 'text-white'}`}>{v}</span>
                  <span className={`tb-rate min-w-[26px] text-[10px] tabular-nums font-semibold ${rr > 0 ? 'text-emerald-400' : rr < 0 ? 'text-red-400' : 'text-slate-600'}`}>{fmtRate(rt)}</span>
                  {r.id !== 'silver' && <span className="cap"><i style={{ width: `${Math.min(1, v / Math.max(1, cap)) * 100}%`, background: full ? '#f2c14e' : r.color, opacity: full ? 1 : 0.75 }} /></span>}
                </button>
              );
            })}
          </div>
        </div>

        <div className="hud-cap tips hud-right pointer-events-auto">
          {/* население и воины: сколько всего людей, сколько из них крестьян и сколько может жить (жилья) */}
          <button className={`tb-btn tb-pop ${popOpen ? 'on' : ''}`} title={_t('Население: {0} из {1} мест · крестьян {2} (свободных {3}, работают {4}) · воинов {5}. Нажмите, чтобы открыть список жителей', g.pop, g.housing, peasants, g.free, g.working, g.military)} onClick={onPop}>
            <IcPeople size={25} className="text-amber-100 shrink-0" />
            <span className="flex flex-col items-start leading-[1.12] text-left">
              <span className="pop-main whitespace-nowrap"><span className="tabular-nums text-white">{g.pop}</span><span className={`tabular-nums ${g.pop >= g.housing ? 'text-red-300' : 'text-slate-300'}`}> / {g.housing}</span></span>
              <span className="pop-sub whitespace-nowrap" title={_t('Свободные крестьяне — без работы, готовы строить и занимать земли')}>{_t('свободных:')} <b className="tabular-nums">{g.free}</b></span>
            </span>
          </button>
          <button className={`tb-btn ${g.military ? '' : 'opacity-55'}`} title={_t('Выделить всех воинов (повторный клик — показать их на карте)')} onClick={() => g.input.selectArmy()}>
            <IcSwords size={22} className="text-amber-100" /><span className="tabular-nums text-[16px]">{g.military}</span>
          </button>

          {/* земли и дипломатия */}
          <button className={`tb-btn tb-lands ${landsOpen ? 'on' : ''} ${g.tut ? 'off' : ''}`} disabled={!!g.tut} aria-disabled={!!g.tut} title={g.tut ? _t('Земли станут доступны после обучения') : _t('Земли: что известно об исследованных территориях')} onClick={() => { if (!g.tut) onLands(); }}><IcBook size={25} /><span>{_t('Земли')}</span><i className="tb-fleur" /></button>
          <button className={`tb-btn ${dipOpen ? 'on' : ''} ${g.dipOpen ? '' : 'off'} ${g.dipNew ? 'tut-pulse' : ''}`} disabled={!g.dipOpen} aria-disabled={!g.dipOpen}
            title={g.dipOpen ? (g.dipNew ? _t('Дипломатия: новый сосед — отправляйте и просите ресурсы обозом') : _t('Дипломатия: соседние грады, обозы')) : _t('Дипломатия откроется позже по ходу истории')} onClick={() => { if (g.dipOpen) onDip(); }}><Handshake size={20} /><span className="badge">{parties}</span></button>

          <div className="hud-sep" />
          <button className="tb-btn dim" title={_t('Скрыть интерфейс (U)')} onClick={() => g.toggleUi()}><EyeOff size={18} /></button>
          <button className="tb-btn dim" style={{ position: 'relative' }} title={_t('Меню (Esc)')} onClick={onMenu}><IcGear size={23} /><SaveDot /></button>
        </div>
      </div>
    </div>
  );
}

/** Верхняя панель перерисовывается, только когда изменилось показанное: минуты игрового времени, значения ресурсов, население и т. п. */
export const TopBar = memo(function TopBar(p: TopBarProps) {
  const g = p.g;
  useGameSig(g, () => {
    const h = g.hour;
    let k = `${g.season}|${g.year}|${Math.floor(h * 60)}|${Math.floor((g.seasonF % 1) * 100)}|${g.pop}|${g.housing}|${g.free}|${g.working}|${g.military}|${!!g.tut}|${g.overviewOpen}|${g.dipOpen}|${g.dipNew}`;
    for (const r of RES_LIST) k += `|${Math.floor(g.res[r.id])}:${Math.floor(g.cap[r.id])}:${fmtRate(g.rate[r.id])}`;
    return k;
  });
  return <TopBarView {...p} />;
});

/** Тонкая полоска управления временем — над миникартой */
function SpeedStripView({ g }: { g: Game }) {
  return (
    <div className="strip pointer-events-auto">
      <button className={g.paused ? 'on' : ''} title={_t('Пауза (P)')} onClick={() => { g.paused = !g.paused; g.emit(); }}><IcPause size={15} /></button>
      <i />
      {[1, 2, 4].map(s => <button key={s} className={g.speed === s ? 'on' : ''} title={_t('Скорость ×{0} ({1})', s, s === 4 ? 3 : s)} onClick={() => { g.speed = s; g.emit(); }}>{s === 1 ? <IcPlay size={15} /> : s === 2 ? <IcPlay2 size={17} /> : <IcPlay3 size={19} />}</button>)}
    </div>
  );
}

export const SpeedStrip = memo(function SpeedStrip({ g }: { g: Game }) {
  useGameSig(g, () => `${g.paused}|${g.speed}`);
  return <SpeedStripView g={g} />;
});

/** Узкая кнопка под миникартой: выход на карту мира (с тем же вопросом и прогнозом на год, что и в окне «Земли»). Только в градах мира: в обучении и песочнице карты земель нет. */
export const MapExitButton = memo(function MapExitButton({ g }: { g: Game }) {
  useGameSig(g, () => `${g.sid}|${g.started}|${g.mapPrompt}|${mapExitLocked(g)}`);
  if (!g.sid || !g.started) return null;
  const locked = mapExitLocked(g); // в Граде у рощи кнопка оживает после сообщения «Глобальная карта»
  return (
    <button className={`mm-exit pointer-events-auto ${locked ? 'locked' : ''}`} disabled={locked} title={locked ? _t('Выход на карту мира откроется по ходу истории') : _t('Выйти на карту мира: деревня сохранится')} onClick={() => requestReturnToMap(g)}>
      <Globe2 size={14} /><span>{_t('На карту мира')}</span>
    </button>
  );
});

/** В Первом Граде (карта обучения без сценария) целей миссии нет — только короткая подсказка */
function ObjectivesView({ g, forceOpen }: { g: Game; forceOpen?: boolean }) {
  if (isSandbox()) return <SandboxObjectives g={g} forceOpen={forceOpen} />;
  if (MAPCFG.tutorial && g.flags.s1Mission) return <MissionObjectives g={g} forceOpen={forceOpen} parallel title={g.flags.s1Grown ? _t('Миссия: «Главный град Велеса»') : _t('Миссия: «Процветающий Град»')} />;
  if (MAPCFG.tutorial) return (
    <div className="vm-obj pointer-events-auto" style={{ maxWidth: 300 }}>
      <div className="vm-obj-head"><IcFir size={24} className="oh-ico" /><span className="flex-1 text-left">{_t('Первый Град')}</span></div>
      <div className="vm-obj-body"><div className="text-[12px] leading-snug text-amber-100/80">{_t('Растите поселение: стройте избы и мастерские, копите запасы. Когда будете готовы — откройте окно «Земли» и нажмите «На карту мира», чтобы вернуться на карту земель Велеса.')}</div></div>
    </div>
  );
  return <MissionObjectives g={g} forceOpen={forceOpen} />;
}
/** Песочница: список задач выбранной карты, без сюжета */
function SandboxObjectives({ g, forceOpen }: { g: Game; forceOpen?: boolean }) {
  const [open, toggleOpen] = useObjOpen(forceOpen);
  const total = g.objectives.reduce((a, s) => a + s.items.length, 0), done = g.objectives.reduce((a, s) => a + s.items.filter(i => i.done).length, 0);
  return (
    <div className={`vm-obj pointer-events-auto ${open ? '' : 'closed'}`}>
      <button className="vm-obj-head" onClick={toggleOpen}>
        <IcFir size={24} className="oh-ico" /><span className="flex-1 text-left">{_t('Песочница:')} {MAPCFG.sandbox === 'grad' ? _t('Первый Град') : MAPCFG.sandbox === 'rocks' ? _t('Тёмные Скалы') : _t('Участок с рощей')}</span>
        <span className="oh-cnt tabular-nums"><IcPin size={15} />{done}/{total}</span>{open ? <ChevronUp size={13} className="shrink-0 opacity-60" /> : <ChevronDown size={13} className="shrink-0 opacity-60" />}
      </button>
      {open && (
        <div className="vm-obj-body">
          {g.objectives.map(st => (
            <div key={st.stage} style={{ opacity: st.items.every(it => it.done) ? 0.6 : 1 }}>
              <div className="stage">{st.title}</div>
              {st.items.map(it => <div key={it.id} className={`it ${it.done ? 'done' : ''}`}><i /><span>{it.text}</span></div>)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
/** parallel — этапы идут независимо друг от друга (Первый Град: «Цели миссии», отдельный квест «Помощь соседям», «Главный град Велеса»):
 *  показываем каждый этап, чьи задания уже открыты, своим блоком; выполненный этап сворачивается в одну зачёркнутую строку */
function MissionObjectives({ g, forceOpen, title, parallel }: { g: Game; forceOpen?: boolean; title?: string; parallel?: boolean }) {
  const [open, toggleOpen] = useObjOpen(forceOpen);
  const doneStages = g.objectives.filter((_, i) => i < g.stageIdx);
  return (
    <div className={`vm-obj pointer-events-auto ${open ? '' : 'closed'}`}>
      <button className="vm-obj-head" onClick={toggleOpen}>
        <IcFir size={24} className="oh-ico" /><span className="flex-1 text-left">{title ?? _t('Миссия: «Новая земля»')}</span>{open ? <ChevronUp size={13} className="shrink-0 opacity-60" /> : <ChevronDown size={13} className="shrink-0 opacity-60" />}
      </button>
      {open && (
        <div className="vm-obj-body">
          {parallel ? g.objectives.map(st => {
            if (!st.items.some(it => it.vis !== false)) return null; // задания этого этапа ещё не открыты
            if (st.items.every(it => it.done)) return <div key={st.stage} className="it done"><i /><span>{st.title}</span></div>;
            return (
              <div key={st.stage}>
                <div className="stage">{st.title}</div>
                {st.items.filter(it => it.vis !== false).map(it => <div key={it.id} className={`it ${it.done ? 'done' : ''}`}><i /><span>{it.text}</span></div>)}
              </div>
            );
          }) : <>
          {doneStages.map(st => <div key={st.stage} className="it done"><i /><span>{st.title}</span></div>)}
          {/* текущий этап + этапы, чьи задания уже открыл сюжет (например, «разбойники» идут параллельно с развитием) */}
          {g.objectives.map((st, i) => st.items.some(it => it.vis !== false) && (i === g.stageIdx || (i > g.stageIdx && st.items.some(it => it.gated && it.vis !== false && !it.done))) && (
            <div key={st.stage}>
              <div className="stage">{st.title}</div>
              {st.items.filter(it => it.vis !== false).map(it => <div key={it.id} className={`it ${it.done ? 'done' : ''}`}><i /><span>{it.text}</span></div>)}
            </div>
          ))}
          </>}
          <div className="sep" style={{ display: VICTORY.length ? undefined : 'none' }}>
            <div className="vt">{_t('Условия победы')}</div>
            {VICTORY.map(v => { const ok = v.check(g); return <div key={v.id} className={`it ${ok ? 'done' : ''}`}><i /><span>{v.text}</span></div>; })}
          </div>
        </div>
      )}
    </div>
  );
}

/** Подпись целей: что выполнено и что видно (задания открывает сюжет), плюс условия победы */
export const Objectives = memo(function Objectives({ g, forceOpen }: { g: Game; forceOpen?: boolean }) {
  useGameSig(g, () => {
    let k = `${g.stageIdx}|`;
    for (const st of g.objectives) for (const it of st.items) k += `${it.done ? 1 : 0}${it.vis === false ? 0 : 1}${it.gated ? 1 : 0}${it.text},`;
    k += g.flags.s1Mission ? 'm' : 'n';
    if (!MAPCFG.sandbox && !MAPCFG.tutorial) for (const v of VICTORY) k += v.check(g) ? 'v' : 'x';
    return k;
  });
  return <ObjectivesView g={g} forceOpen={forceOpen} />;
});

/** Уведомления живут по собственному таймеру (раз в 500 мс), поэтому от пульса интерфейса не зависят */
export const Notices = memo(NoticesView);
function NoticesView({ g, max = 8 }: { g: Game; max?: number }) {
  const [, force] = useState(0);
  useEffect(() => { const id = setInterval(() => force(x => x + 1), 500); return () => clearInterval(id); }, []);
  const now = performance.now();
  const list = g.notices.filter(n => now - n.t < 8000).slice(-max);
  const col = { info: '#7dd3fc', good: '#34d399', bad: '#f87171', warn: '#fcd34d' };
  return (
    <div className="flex flex-col gap-1.5 w-[290px] max-w-full">
      {list.map(n => (
        <div key={n.id} className={`panel panel-slim pop-in flex items-start gap-2 px-3 py-1.5 text-xs leading-snug ${n.at ? 'pointer-events-auto cursor-pointer hover:brightness-125' : ''}`} style={{ animation: 'pop .25s ease-out, fadeout 8s linear forwards' }}
          title={n.at ? _t('Нажмите, чтобы перейти к месту') : undefined} onClick={n.at ? () => g.centerOn(n.at!.x, n.at!.z) : undefined}>
          <i className="mt-[5px] block w-1.5 h-1.5 rotate-45 shrink-0" style={{ background: col[n.kind], boxShadow: `0 0 6px ${col[n.kind]}` }} /><span>{n.text}{n.at && <span className="text-amber-200"> ›</span>}</span>
        </div>
      ))}
    </div>
  );
}

/** Красное уведомление «На вас напали!»: висит сверху по центру, пока на нашей земле есть враги. Клик — камера к врагам. */
export const AttackAlert = memo(function AttackAlert({ g, compact = false }: { g: Game; compact?: boolean }) {
  useGameSig(g, () => `${g.started}|${g.over}|${g.invaders.length}|${g.invaders.length ? g.invaderText : ''}`);
  return <AttackAlertView g={g} compact={compact} />;
});
function AttackAlertView({ g, compact = false }: { g: Game; compact?: boolean }) {
  if (!g.started || g.over || !g.invaders.length) return null;
  return (
    <button type="button" className={`attack-alert pointer-events-auto ${compact ? 'compact' : ''}`} onClick={() => g.focusInvaders()} title={_t('Нажмите, чтобы перейти к врагам на вашей земле')}>
      <span className="aa-ico">⚔</span>
      <span className="aa-txt"><b>{_t('На вас напали!')}</b><span>{g.invaderText}  {_t('на ваших землях')}</span></span>
      <span className="aa-go">{_t('К врагам ›')}</span>
    </button>
  );
}

/** Событие в виде диалога: говорит крестьянин / посланец / Хозяин Рощи, внизу — варианты ответа. Камера не двигается, игра ждёт ответа. */
function EventDialogView({ g, ev, dock = false }: { g: Game; ev: GameEvent; dock?: boolean }) {
  const opts = ev.options.map((o, i) => ({
    label: o.label, sub: o.sub, cost: o.need ? <CostRow cost={o.need} g={g} /> : undefined,
    disabled: !!o.need && !g.canAfford(o.need), onPick: () => resolveEvent(g, ev, i),
  }));
  const bottom = typeof window !== 'undefined' && window.innerWidth < 900 ? 70 : DOCK_H + 16;
  return <DialogueBox key={ev.id} who={ev.who!} name={ev.name} kicker={ev.title} text={ev.text} options={opts} bottom={bottom} dock={dock} />;
}

function EventCardView({ g, ev }: { g: Game; ev: GameEvent }) {
  if (ev.who) return <EventDialog g={g} ev={ev} />;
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
              <span className="font-title"><b className="text-[18px] leading-tight font-normal tracking-wide">{o.label}</b>{o.sub && <span className="block text-[13.5px] font-normal text-slate-300 leading-snug">{o.sub}</span>}</span>
              {o.need && <CostRow cost={o.need} g={g} />}
            </button>
          );
        })}
      </div>
      {left !== null && <div className="mt-2 text-[11px] text-slate-400 text-right">{_t('Решение нужно принять за')} {Math.ceil(left)}  {_t('с')}</div>}
    </div>
  );
}

function PlacementBannerView({ g }: { g: Game }) {
  const p = g.input.placing; if (!p) return null;
  return (
    <div className="panel panel-slim pointer-events-none px-4 py-1.5 text-center text-xs">
      <div className="flex items-center justify-center gap-3">
        <span className="font-title text-sm text-amber-200">{p.name}</span>
        {g.input.placeMsg ? <span className="text-red-300 font-semibold">✖ {g.input.placeMsg}</span> : <span className="text-emerald-300 font-semibold">{_t('✔ Можно строить')}</span>}
        {(p.wall || p.gate) && g.input.wallInfo && <span className="text-amber-100/90">{g.input.wallInfo}</span>}
      </div>
      {p.id === 'market' && marketQuest(g) && <div className="mt-0.5 text-[11px] font-semibold text-amber-300">{_t('✦ Рынок встанет только на золотую отметку на берегу — рядом с будущей торговой пристанью')}</div>}
      <div className="mt-0.5 flex items-center justify-center gap-2 text-[11px] text-slate-400">
        {p.wall || p.gate
          ? <span>{_t('ЛКМ по')} <b className="text-amber-200/90">{_t('золотой границе')}</b> — {p.wall ? _t('поставить звено · следующий клик до 5 звеньев от последнего достроит стену') : _t('поставить ворота (2 звена, заменят частокол)')}  {_t('· ПКМ / Esc — отмена')}</span>
          : <span>{_t('ЛКМ — поставить ·')} <b className="text-amber-200/90">{_t('Колесо')}</b> / <b className="text-amber-200/90">R</b>  {_t('— повернуть · ПКМ / Esc — отмена')}</span>}
        {!(p.wall || p.gate) && <button className="vm-cbtn dark pointer-events-auto !min-h-0 !py-0.5 !px-2 !text-xs inline-flex items-center gap-1" onClick={() => g.input.rotatePlacing()} title={_t('Повернуть (колесо мыши / R)')}><RotateCw size={12} /> {(g.input.placeRot * 90) % 360}°</button>}
      </div>
    </div>
  );
}

/** Заставка перед стартом: только красивая надпись «Новая земля» — она проявляется, гаснет, и игра начинается сама (клик — пропустить) */
export const INTRO_MS = 4400;
export function StartScreen({ onStart }: { onStart: () => void }) {
  const go = useRef(onStart);
  go.current = onStart;
  useEffect(() => { const id = window.setTimeout(() => go.current(), INTRO_MS); return () => window.clearTimeout(id); }, []);
  return (
    <div className="vm-intro pointer-events-auto" style={{ zIndex: 60 }} onClick={() => go.current()}>
      <SvgDefs />
      <div className="vm-intro-in vm-fit">
        <OrnBand cls="top" />
        <div className="vm-title-glow" />
        <div className="vm-title-shadow"><span className="vm-title">{_t('Новая земля')}</span></div>
        <OrnBand cls="bot" mini />
      </div>
    </div>
  );
}

function EndScreenView({ g }: { g: Game }) {
  const win = g.over === 'win';
  const s = g.stats;
  const mins = Math.floor(g.time / 60), secs = Math.floor(g.time % 60);
  const kills = Object.values(s.kills).reduce((a, b) => a + b, 0);
  const built = Object.values(s.built).reduce((a, b) => a + b, 0);
  const rows: [string, string | number][] = [
    [_t('Время в игре'), _t('{0} мин {1} с', mins, secs)], [_t('Пик населения'), s.peakPop], [_t('Территорий под властью'), g.zonesOwned()], [_t('Построено зданий'), built], [_t('Обучено воинов'), s.trained],
    [_t('Побеждено врагов и зверей'), kills], [_t('Потеряно жителей и воинов'), s.lost], [_t('Умерло от голода'), s.starved], [_t('Принято решений в событиях'), s.eventsDone],
    [_t('Артефакт'), g.flags.artifact === 'amulet' ? _t('Оберег Прародителей') : g.flags.artifact === 'rune' ? _t('Руна предков') : '—'],
  ];
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm pointer-events-auto">
      <div className="panel panel-gold pop-in w-[720px] max-w-[96vw] max-h-[94vh] overflow-y-auto p-4 sm:p-7" style={{ ['--panel-bg' as any]: win ? 'radial-gradient(circle at 50% 0%, rgba(90,70,20,.6), rgba(10,14,20,.88) 70%)' : 'radial-gradient(circle at 50% 0%, rgba(90,20,20,.6), rgba(10,14,20,.88) 70%)' }}>
        <div className="text-center">
          <div className="text-5xl mb-1">{win ? '🏆' : '💀'}</div>
          <h2 className="font-title text-4xl font-bold" style={{ color: win ? '#f2d27a' : '#ff8a7a' }}>{win ? (MAPCFG.sandbox ? _t('Уровень пройден!') : _t('Миссия выполнена!')) : _t('Поселение погибло')}</h2>
          <p className="text-sm text-slate-300 mt-2 max-w-[560px] mx-auto">{win && MAPCFG.sandbox ? _t('Все задачи карты выполнены. Можно продолжить играть в своё удовольствие или вернуться в меню и выбрать другую карту.') : win ? _t('Новая земля стала домом. Разбойники разбиты, древнее капище открыло тайну, а боги указали путь к Белому Хребту. Над деревней поднялся дым мирных очагов — Князь будет доволен.') : _t('Огни погасли, и лес вернул себе эти земли. Но каждая неудача — урок для следующих переселенцев.')}</p>
        </div>
        <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 mt-5">
          {rows.map(([k, v]) => <div key={k} className="flex justify-between text-sm border-b border-white/10 pb-1"><span className="text-slate-300">{k}</span><b className="text-amber-200">{v}</b></div>)}
        </div>
        <div className="mt-4">
          <div className="text-xs text-slate-400 mb-1">{_t('Добыто за игру')}</div>
          <div className="flex flex-wrap gap-2">{RES_LIST.map(r => <span key={r.id} className="chip px-2 py-1 text-xs flex items-center gap-1"><ResIcon r={r.id} size={14} />{Math.floor(s.produced[r.id] ?? 0)}</span>)}</div>
        </div>
        <div className="flex justify-center gap-3 mt-6">
          {win && g.sid && <button className="btn gold !px-8 !py-2.5 !text-base" onClick={() => requestReturnToMap(g)}>{_t('На карту земель')}</button>}
          {(!win || !g.sid) && <button className="btn gold !px-8 !py-2.5 !text-base" onClick={() => location.reload()}>{MAPCFG.sandbox ? _t('В главное меню') : _t('Играть снова')}</button>}
          {win && <button className="btn !px-6" onClick={() => { g.over = null; g.paused = false; g.emit(); }}>{_t('Продолжить играть')}</button>}
        </div>
      </div>
    </div>
  );
}


/* Редкие, но «живые» окна подписаны сами (см. live в common.tsx): родитель их не перерисовывает, они обновляются на каждый пульс, пока показаны */
export const EventDialog = live(EventDialogView);
export const EventCard = live(EventCardView);
export const PlacementBanner = live(PlacementBannerView);
export const EndScreen = live(EndScreenView);
