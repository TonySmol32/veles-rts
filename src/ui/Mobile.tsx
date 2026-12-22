import { useEffect, useState } from 'react';
import { SaveDot } from './SaveDot';
import type { Game } from '../game/game';
import { BDEFS, BUILD_ORDER, CAT_NAME, RES_LIST, SEASONS, type BCat, type Res } from '../game/defs';
import { useGame, CostRow, ResIcon, fmtRate } from './common';
import { Minimap, SelectionContent, selectionTitle } from './Panels';
import { Objectives, Notices, EventCard, AttackAlert } from './HUD';
import { Hammer, Map as MapIcon, MoreHorizontal, Menu, Pause, Play, Users, ChevronDown, ChevronUp, X, Globe2, Handshake, Target, Crosshair, Flower2, Sun, Leaf, Snowflake, Moon, SunMedium, Check, Swords, Home, EyeOff } from 'lucide-react';
import { _t } from '../i18n';

const SEASON_ICON = [Flower2, Sun, Leaf, Snowflake];
const SEASON_COLOR = ['#9fe08a', '#ffd25a', '#ff9a4a', '#9fd8ff'];

/** Мобильная раскладка: сенсорный экран или узкое окно */
export function useIsMobile() {
  const calc = () => {
    const w = window.innerWidth, h = window.innerHeight;
    const coarse = window.matchMedia?.('(pointer: coarse)').matches;
    return w < 760 || (coarse && Math.min(w, h) < 820);
  };
  const [m, setM] = useState(calc);
  useEffect(() => {
    const f = () => setM(calc());
    window.addEventListener('resize', f); window.addEventListener('orientationchange', f);
    return () => { window.removeEventListener('resize', f); window.removeEventListener('orientationchange', f); };
  }, []);
  return m;
}

interface Props {
  g: Game; parties: number;
  onRes: (r: Res) => void; onPop: () => void; onLands: () => void; onDip: () => void; onMenu: () => void;
}

const Fab = ({ icon, label, on, onClick, gold, pulse }: { icon: React.ReactNode; label: string; on?: boolean; onClick: () => void; gold?: boolean; pulse?: boolean }) => (
  <button onClick={onClick} className={`fab pointer-events-auto ${on ? 'on' : ''} ${gold ? 'gold' : ''} ${pulse ? 'tut-pulse' : ''}`}>{icon}<span>{label}</span></button>
);

export function MobileHud({ g, parties, onRes, onPop, onLands, onDip, onMenu }: Props) {
  useGame(g);
  const [buildOpen, setBuildOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [selOpen, setSelOpen] = useState(true);
  const [objOpen, setObjOpen] = useState(false);
  const [cat, setCat] = useState<BCat>('housing');

  const sel = selectionTitle(g);
  const selKey = sel ? `${sel.title}|${g.input.selUnits.length}` : '';
  useEffect(() => { if (selKey) { setSelOpen(true); setBuildOpen(false); setMoreOpen(false); } }, [selKey]);

  const SI = SEASON_ICON[g.season];
  const h = g.hour, hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
  const night = h >= 20 || h < 4;
  const winterSoon = g.season === 2 && (g.seasonF % 1) > 0.4;
  const placing = g.input.placing;
  const ev = g.events[0];

  const box = 'panel panel-gold pointer-events-auto';
  const visible = (id: string) => (g.tut ? g.tut.allowed.has(id) : g.isUnlocked(id)); // закрытых построек в меню нет вовсе
  const cats: BCat[] = (['housing', 'economy', 'military', 'magic'] as BCat[]).filter(c => BUILD_ORDER.some(id => BDEFS[id].cat === c && visible(id)));
  const catIcon: Record<BCat, string> = { housing: '🏠', economy: '🌾', military: '⚔️', magic: '🔮' };
  const list = BUILD_ORDER.filter(id => BDEFS[id].cat === cat && visible(id));

  return (
    <div className="absolute inset-0 pointer-events-none">
      {/* ---------- верх ---------- */}
      <div className="absolute top-0 inset-x-0 p-1.5 flex flex-col gap-1.5" style={{ paddingTop: 'max(6px, env(safe-area-inset-top))', paddingLeft: 'max(6px, env(safe-area-inset-left))', paddingRight: 'max(6px, env(safe-area-inset-right))' }}>
        <div className="flex flex-wrap items-center gap-1.5">
          <button className={`${box} h-11 w-11 flex items-center justify-center relative`} onClick={onMenu} aria-label={_t('Меню')}><Menu size={22} /><SaveDot /></button>
          <div className={`${box} h-11 flex items-center gap-1.5 px-2.5`}>
            <SI size={20} color={SEASON_COLOR[g.season]} />
            <div className="leading-none">
              <div className="text-[11px] font-title" style={{ color: SEASON_COLOR[g.season] }}>{SEASONS[g.season]} · {g.year}</div>
              <div className="flex items-center gap-1 text-xs text-slate-200 mt-0.5">{night ? <Moon size={11} /> : <SunMedium size={11} />}{String(hh).padStart(2, '0')}:{String(mm).padStart(2, '0')}</div>
            </div>
            {winterSoon && <span className="text-[11px] text-sky-200 font-bold pulse-red rounded px-1">❄</span>}
          </div>
          <div className="order-last w-full min-w-0 min-[700px]:order-none min-[700px]:w-auto min-[700px]:flex-1">
            <div className={`${box} flex gap-1 overflow-x-auto no-scrollbar px-1.5 py-1`}>
              {RES_LIST.map(r => {
                const v = Math.floor(g.res[r.id]), cap = Math.floor(g.cap[r.id]), rt = g.rate[r.id], rr = Math.round(rt);
                const full = v >= cap - 0.5 && r.id !== 'silver', low = r.id === 'food' && (v < 30 || (rt < 0 && v < 80));
                return (
                  <button key={r.id} onClick={() => onRes(r.id)} className={`shrink-0 h-10 min-w-[62px] px-2 rounded-lg flex items-center gap-1.5 border ${low ? 'pulse-red bg-red-900/30 border-red-400/40' : 'bg-white/5 border-white/10'}`}>
                    <ResIcon r={r.id} size={20} />
                    <div className="leading-none text-left">
                      <div className={`text-sm font-bold tabular-nums ${full ? 'text-amber-300' : 'text-white'}`}>{v}</div>
                      <div className={`text-[10px] tabular-nums ${rr > 0 ? 'text-emerald-400' : rr < 0 ? 'text-red-400' : 'text-slate-500'}`}>{fmtRate(rt)}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
          <button className={`${box} h-11 px-2.5 flex items-center gap-1.5 ml-auto min-[700px]:ml-0`} onClick={onPop}>
            <Users size={19} className="text-amber-200" />
            <div className="leading-none text-left"><div className="text-sm font-bold tabular-nums">{g.pop}<span className="text-[11px] text-slate-400">/{g.housing}</span></div><div className="text-[10px] text-slate-400 flex items-center gap-0.5"><Swords size={9} />{g.military}</div></div>
          </button>
          <button className={`${box} h-11 w-11 flex items-center justify-center`} onClick={() => g.input.selectArmy()} aria-label={_t('Все войска')}><Swords size={20} className="text-amber-200" /></button>
          <button className={`${box} h-11 w-11 flex items-center justify-center ${g.paused ? '!border-amber-300 text-amber-200' : ''}`} onClick={() => { g.paused = !g.paused; g.emit(); }} aria-label={_t('Пауза')}>{g.paused ? <Play size={20} /> : <Pause size={20} />}</button>
        </div>
        <div className="self-center"><AttackAlert g={g} compact /></div>
        <div className="w-[min(72vw,300px)] pointer-events-none"><Notices g={g} max={3} /></div>
        {g.input.attackMode && (
          <div className={`${box} px-3 py-2 text-sm text-red-300 font-semibold flex items-center gap-2 self-start`}>{_t('⚔ Тапните по цели')}<button className="btn !py-1 !px-2" onClick={() => { g.input.attackMode = false; g.emit(); }}>{_t('Отмена')}</button></div>
        )}
      </div>

      {g.paused && g.started && !g.over && !ev && <div className="absolute left-1/2 top-[34%] -translate-x-1/2 panel px-5 py-1.5 font-title text-xl text-amber-200 tracking-widest">{_t('ПАУЗА')}</div>}

      {/* событие */}
      {ev && g.started && (
        <div className="absolute inset-x-2 top-1/2 -translate-y-1/2 flex justify-center max-h-[86%] overflow-y-auto pointer-events-auto z-30"><EventCard g={g} ev={ev} /></div>
      )}

      {/* миссия */}
      {objOpen && (
        <div className="absolute inset-0 z-30 flex items-start justify-center pt-16 bg-black/40 pointer-events-auto" onClick={() => setObjOpen(false)}>
          <div className="relative max-h-[78%] overflow-y-auto" onClick={e => e.stopPropagation()}><Objectives g={g} forceOpen /><button className="btn !p-2 absolute -top-2 -right-2 !rounded-full" onClick={() => setObjOpen(false)}><X size={16} /></button></div>
        </div>
      )}

      {/* прицел при строительстве */}
      {placing && <div className="absolute left-1/2 -translate-x-1/2 w-10 h-10 rounded-full border-2 border-emerald-300/70 pointer-events-none" style={{ top: '46%', marginTop: -20, boxShadow: '0 0 12px rgba(125,255,154,.5)' }}><div className="absolute left-1/2 top-1/2 w-1.5 h-1.5 -ml-[3px] -mt-[3px] rounded-full bg-emerald-300" /></div>}

      {/* ---------- низ ---------- */}
      <div className="absolute bottom-0 inset-x-0 p-1.5 flex flex-col gap-1.5" style={{ paddingBottom: 'max(6px, env(safe-area-inset-bottom))', paddingLeft: 'max(6px, env(safe-area-inset-left))', paddingRight: 'max(6px, env(safe-area-inset-right))' }}>
        {placing ? (
          <div className={`${box} p-2.5 flex flex-col gap-2 w-full max-w-[560px] self-center`}>
            <div className="flex items-center gap-2.5">
              {g.icons[placing.id] && <img src={g.icons[placing.id]} className="w-12 h-12 rounded-lg object-cover border border-amber-200/30" draggable={false} />}
              <div className="flex-1 min-w-0"><div className="font-title text-amber-200 leading-tight">{placing.name}</div><div className="mt-0.5"><CostRow cost={placing.cost} g={g} /></div></div>
            </div>
            {g.input.placeMsg
              ? <div className="text-red-300 text-xs font-semibold leading-snug">✖ {g.input.placeMsg}</div>
              : <div className="text-emerald-300 text-xs font-semibold">{_t('✔ Здесь можно строить')}</div>}
            <div className="flex items-center gap-2"><div className="flex-1 text-[11px] text-slate-400 leading-snug">{_t('Двигайте карту — здание встаёт в центр экрана (круг).')}</div>
              <button className="btn !min-h-[38px] !px-3 !text-xs" onClick={() => g.input.rotatePlacing()}>{_t('⟳ Повернуть')}</button></div>
            <div className="flex gap-2">
              <button className="btn red flex-1 !min-h-[48px] !text-sm" onClick={() => g.input.cancelPlacing()}><X size={18} />  {_t('Отмена')}</button>
              <button className={`btn gold flex-[2] !min-h-[48px] !text-base ${g.input.placeOk ? '' : 'off'}`} onClick={() => g.input.confirmPlace()}><Check size={20} />  {_t('Построить')}</button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-end justify-between gap-2">
              <div className="flex flex-col items-start gap-1.5">
                {mapOpen && <Minimap g={g} compact />}
                <Fab icon={<MapIcon size={22} />} label={_t('Карта')} on={mapOpen} onClick={() => setMapOpen(!mapOpen)} />
              </div>
              <div className="flex flex-col items-end gap-1.5">
                {moreOpen && (
                  <div className={`${box} p-1.5 flex flex-col gap-1 w-[210px]`}>
                    <button className="mrow" onClick={() => { setObjOpen(true); setMoreOpen(false); }}><Target size={18} />  {_t('Миссия')}</button>
                    <button className={`mrow ${g.tut ? 'opacity-40 pointer-events-none' : ''}`} disabled={!!g.tut} onClick={() => { onLands(); setMoreOpen(false); }}><Globe2 size={18} />  {_t('Земли')}</button>
                    <button className={`mrow ${g.dipOpen ? '' : 'opacity-40 pointer-events-none'} ${g.dipNew ? 'tut-pulse' : ''}`} disabled={!g.dipOpen} onClick={() => { onDip(); setMoreOpen(false); }}><Handshake size={18} />  {_t('Дипломатия')} <span className="ml-auto rounded-full bg-black/40 px-2 text-xs text-amber-200">{parties}</span></button>
                    <button className="mrow" onClick={() => { g.centerOn(g.townhall.x, g.townhall.z); setMoreOpen(false); }}><Crosshair size={18} />  {_t('К поселению')}</button>
                    <button className="mrow" onClick={() => { g.toggleUi(); setMoreOpen(false); }}><EyeOff size={18} />  {_t('Скрыть интерфейс')}</button>
                    <div className="flex gap-1 pt-1 border-t border-white/10">
                      {[1, 2, 4].map(s => <button key={s} className={`btn flex-1 !min-h-[42px] ${g.speed === s ? 'gold' : ''}`} onClick={() => { g.speed = s; g.emit(); }}>×{s}</button>)}
                    </div>
                  </div>
                )}
                <div className="flex gap-1.5">
                  <Fab icon={<MoreHorizontal size={22} />} label={_t('Ещё')} on={moreOpen} onClick={() => { setMoreOpen(!moreOpen); setBuildOpen(false); }} />
                  <Fab gold pulse={g.hasHighlight && !buildOpen} icon={<Hammer size={22} />} label={_t('Строить')} on={buildOpen} onClick={() => { setBuildOpen(!buildOpen); setMoreOpen(false); }} />
                </div>
              </div>
            </div>

            {buildOpen ? (
              <div className={`${box} p-2 flex flex-col max-h-[46vh]`}>
                <div className="flex gap-1 mb-1.5">
                  {cats.map(c => (
                    <button key={c} onClick={() => setCat(c)} className={`flex-1 h-12 rounded-lg text-[11px] font-semibold border leading-tight ${cat === c ? 'bg-amber-400/25 border-amber-300/70 text-amber-100' : 'bg-white/5 border-white/10 text-slate-300'}`}>
                      <div className="text-lg leading-none">{catIcon[c]}</div>{CAT_NAME[c]}
                    </button>
                  ))}
                  <button className="w-12 h-12 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center" onClick={() => setBuildOpen(false)} aria-label={_t('Свернуть')}><ChevronDown size={22} /></button>
                </div>
                <div className="overflow-y-auto grid grid-cols-3 min-[480px]:grid-cols-4 min-[640px]:grid-cols-6 min-[860px]:grid-cols-8 gap-1.5">
                  {list.map(id => {
                    const d = BDEFS[id], locked = !g.tut && !g.isUnlocked(id), afford = !locked && g.canAfford(d.cost);
                    return (
                      <button key={id} onClick={() => { g.seeBuilding(id); g.input.startPlacing(id); setBuildOpen(false); }}
                        className={`${g.isHighlighted(id) ? 'tut-pulse' : ''} rounded-lg overflow-hidden border border-amber-200/25 text-left flex flex-col active:brightness-125 ${locked ? 'opacity-40 grayscale' : afford && !g.uniqueMsg(id) ? '' : 'opacity-60'}`} style={{ background: 'linear-gradient(180deg,#2a3b2a,#17231a)' }}>
                        {g.icons[id] ? <img src={g.icons[id]} className="w-full aspect-[4/3] object-cover" draggable={false} /> : <div className="aspect-[4/3] flex items-center justify-center text-2xl">🏠</div>}
                        <div className="bg-black/70 px-1 py-1 flex-1">
                          <div className="text-[11px] leading-tight font-semibold truncate">{d.name}</div>
                          <CostRow cost={d.cost} g={g} size={12} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : sel && (
              <div className={`${box} @container`}>
                <div className="flex items-center h-12">
                  <button className="flex-1 min-w-0 h-full px-3 flex items-center gap-2 text-left" onClick={() => setSelOpen(!selOpen)}>
                    <span className="font-title text-amber-200 text-base truncate">{sel.title}</span>
                    {sel.sub && <span className="text-xs text-sky-200 truncate">{sel.sub}</span>}
                  </button>
                  <button className="w-12 h-full flex items-center justify-center text-slate-300" onClick={() => setSelOpen(!selOpen)} aria-label={_t('Свернуть')}>{selOpen ? <ChevronDown size={22} /> : <ChevronUp size={22} />}</button>
                  <button className="w-12 h-full flex items-center justify-center text-slate-300 border-l border-white/10" onClick={() => g.input.clearSel()} aria-label={_t('Снять выбор')}><X size={20} /></button>
                </div>
                {selOpen && <div className="px-2.5 pb-2.5 overflow-y-auto max-h-[min(32vh,300px)] max-[900px]:landscape:max-h-[30vh]"><SelectionContent g={g} /></div>}
              </div>
            )}
            {!sel && !buildOpen && g.started && (
              <div className="self-center text-[11px] text-slate-300/80 bg-black/35 rounded-full px-3 py-1 pointer-events-none flex items-center gap-1.5"><Home size={11} />  {_t('Тап — выбрать · Свайп — камера · Щипок — зум · Долгий тап — рамка')}</div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
