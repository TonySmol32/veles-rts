import { createElement, memo, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ResGlyph } from './hudIcons';
import type { Game } from '../game/game';
import type { Unit } from '../game/entities';
import type { Cost, Res } from '../game/defs';
/* Портреты лежат в src/assets (общий список — game/portraits.ts): Vite кладёт их в сборку
   и сам подставляет адрес с учётом base ('./' — работает и на GitHub Pages).
   Тот же список читает imageWarmup.ts и скачивает портреты заранее, ещё до первого показа. */
import { PORTRAITS } from '../game/portraits';
import { _t } from '../i18n';
const { woman, woodcutter, hunter, druzhinnik, volkhv, bogatyr, leshy, wolf, bear, bandit } = PORTRAITS;

/** Полная подписка: перерисовка при каждом «пульсе» интерфейса (4 раза в секунду) и при явном g.emit(). Для окон, которые открыты редко и целиком живые. */
export function useGame(g: Game) {
  useSyncExternalStore(g.subscribe, () => g.version);
  return g;
}
/** Подписка «по подписи»: компонент перерисуется при явном g.emit() (действие игрока, событие) и на «пульсе» — только если изменилась строка sig(),
 *  то есть то, что он реально показывает. Раньше весь HUD целиком перерисовывался 4 раза в секунду независимо от того, менялось ли что-то. */
export function useGameSig(g: Game, sig: () => string) {
  useSyncExternalStore(g.subscribe, () => g.evVersion + '|' + sig());
  return g;
}
/** Открыто ли окно заданий. По умолчанию закрыто; выбор игрока помним на всю сессию — окно (и его тексты) пересоздаётся
 *  при каждой заставке, но не должно «захлопываться» заново. forceOpen — окно показано отдельно (мобильное «Миссия»), там оно всегда раскрыто. */
const objOpenMem: Record<'mission' | 'tutorial', boolean> = { mission: false, tutorial: true };
/** kind: 'mission' — обычные задания (по умолчанию свёрнуты), 'tutorial' — задания обучения: список раскрыт сразу, иначе новичок его не заметит.
 *  Память у каждого вида своя: свернул задания обучения — они остаются свёрнутыми до конца сессии, на миссии это не влияет. */
export function useObjOpen(forceOpen = false, kind: 'mission' | 'tutorial' = 'mission'): [boolean, () => void] {
  const [open, setOpen] = useState(objOpenMem[kind]);
  return [forceOpen || open, () => { objOpenMem[kind] = !open; setOpen(!open); }];
}
/** Оболочка «живого» компонента: он подписан сам (на каждый пульс) и не перерисовывается из-за перерисовки родителя. Для панелей, которые показывают много меняющихся данных. */
export function live<P extends { g: Game }>(C: ComponentType<P>) {
  const L = memo(function Live(p: P) { useGame(p.g); return createElement(C, p); });
  L.displayName = `Live(${C.displayName || C.name || 'C'})`;
  return L;
}

const IMG: Record<string, string> = { woman, woodcutter, hunter, druzhinnik, volkhv, bogatyr, leshy, wolf, bear, bandit };
export function portraitKey(kind: string, prof: string, seed = 0, female = false): string {
  void seed;
  if (female) return 'woman';
  switch (kind) {
    case 'villager':
      if (prof === 'hunter' || prof === 'sentry') return 'hunter';
      if (prof === 'volkhv') return 'volkhv';
      if (prof === 'warrior') return 'druzhinnik';
      return 'woodcutter';
    case 'militia': return 'woodcutter';
    case 'spearman': case 'swordsman': case 'druzhinnik': return 'druzhinnik';
    case 'archer': return 'hunter';
    case 'bogatyr': return 'bogatyr';
    case 'wolf': return 'wolf';
    case 'bear': return 'bear';
    case 'bandit': case 'banditarcher': case 'ataman': return 'bandit';
    case 'leshy': return 'leshy';
    default: return kind;
  }
}
export function Portrait({ kind, prof = 'free', seed = 0, size = 64, gold = false, hp, female = false }: { kind: string; prof?: string; seed?: number; size?: number; gold?: boolean; hp?: number; female?: boolean }) {
  const k = portraitKey(kind, prof, seed, female);
  const src = IMG[k];
  return (
    <div className={`wc-frame ${gold ? 'gold' : ''} shrink-0`} style={{ width: size, height: size }}>
      {src ? <img src={src} alt={kind} draggable={false} decoding="sync" /> : <div className="w-full h-full flex items-center justify-center" style={{ fontSize: size * 0.55 }}>{k === 'deer' ? '🦌' : k === 'boar' ? '🐗' : k === 'totem' ? '🗿' : '❔'}</div>}
      {hp !== undefined && <div className="absolute left-0 right-0 bottom-0 h-1.5 bg-black/70"><div className="h-full" style={{ width: `${Math.max(0, hp) * 100}%`, background: hp > 0.5 ? '#5ee05e' : hp > 0.25 ? '#e0c04e' : '#e05e4e' }} /></div>}
    </div>
  );
}
export function UnitPortrait({ u, size = 64, hp = false }: { u: Unit; size?: number; hp?: boolean }) {
  return <Portrait kind={u.kind} prof={u.prof} seed={u.seed} size={size} hp={hp ? u.hp / u.maxHp : undefined} gold={u.isSoldier} female={u.female} />;
}

export function ResIcon({ r, size = 18 }: { r: Res; size?: number }) {
  return <ResGlyph r={r} size={size} />;
}

export function CostRow({ cost, g, size = 14 }: { cost: Cost; g: Game; size?: number }) {
  const ks = Object.keys(cost) as Res[];
  if (!ks.length) return <span className="text-xs text-emerald-300">{_t('Бесплатно')}</span>;
  return (
    <span className="inline-flex flex-wrap gap-x-2 gap-y-0.5">
      {ks.map(k => {
        const lack = g.res[k] < (cost[k] ?? 0);
        return <span key={k} className={`inline-flex items-center gap-0.5 text-xs font-semibold ${lack ? 'text-red-400' : 'text-amber-100'}`}><ResIcon r={k} size={size} />{cost[k]}</span>;
      })}
    </span>
  );
}

export function Bar({ v, color = '#e8c26a', h = 8, label }: { v: number; color?: string; h?: number; label?: ReactNode }) {
  return (
    <div className="hud-bar" style={{ height: h }}>
      <div className="h-full bar-fill rounded-full transition-[width] duration-200" style={{ width: `${Math.max(0, Math.min(1, v)) * 100}%`, backgroundColor: color }} />
      {label && <div className="hb-label">{label}</div>}
    </div>
  );
}

type TipSide = 'top' | 'bottom' | 'left' | 'bottom-start' | 'bottom-end';
const TIP_W = 256;
/** Подсказка при наведении. Рисуется через портал в <body> с fixed-позицией, поэтому её не обрезают
 *  прокручиваемые контейнеры (меню строительства, панель выбора) и не сдвигают окна с backdrop-filter. */
export function Tip({ children, tip, side = 'top' }: { children: ReactNode; tip: ReactNode; side?: TipSide }) {
  const ref = useRef<HTMLDivElement>(null);
  const [r, setR] = useState<DOMRect | null>(null);
  let box: React.CSSProperties | null = null;
  if (r) {
    const vw = window.innerWidth, vh = window.innerHeight, clampX = (x: number) => Math.max(8, Math.min(vw - TIP_W - 8, x));
    box = { position: 'fixed', width: TIP_W, zIndex: 9999 };
    if (side === 'top') { box.left = clampX(r.left + r.width / 2 - TIP_W / 2); box.bottom = vh - r.top + 8; }
    else if (side === 'bottom') { box.left = clampX(r.left + r.width / 2 - TIP_W / 2); box.top = r.bottom + 8; }
    else if (side === 'bottom-start') { box.left = clampX(r.left); box.top = r.bottom + 12; }
    else if (side === 'bottom-end') { box.left = clampX(r.right - TIP_W); box.top = r.bottom + 12; }
    else { box.left = clampX(r.left - TIP_W - 8); box.top = Math.max(8, r.top); }
  }
  return (
    <div ref={ref} className="relative" onPointerEnter={() => setR(ref.current?.getBoundingClientRect() ?? null)} onPointerLeave={() => setR(null)}>
      {children}
      {box && createPortal(<div className="pointer-events-none panel panel-gold p-3 text-xs leading-snug text-[#e9e4d6]" style={box}>{tip}</div>, document.body)}
    </div>
  );
}

export const PROF_EMOJI: Record<string, string> = { free: '🏠', farmer: '🌾', lumberjack: '🪓', hunter: '🏹', fisher: '🎣', mason: '🧱', miner: '⛏️', craftsman: '⚒️', trader: '💰', volkhv: '🔮', sentry: '🛡️', warrior: '⚔️' };

export function ModalShell({ title, icon, onClose, children, width = 760, footer }: { title: ReactNode; icon?: ReactNode; onClose: () => void; children: ReactNode; width?: number; footer?: ReactNode }) {
  return (
    <div className="modal-area z-40 flex items-start justify-center pt-3 pb-2 bg-black/30 pointer-events-auto" onMouseDown={onClose} onContextMenu={e => { e.preventDefault(); onClose(); }}>
      <div className="panel panel-gold pop-in flex flex-col max-h-full overflow-hidden" style={{ width, maxWidth: '96vw' }} onMouseDown={e => e.stopPropagation()} onContextMenu={e => { e.preventDefault(); e.stopPropagation(); }}>
        <div className="flex items-center gap-2 px-5 py-2.5 border-b border-[#e8c26a]/15">
          {icon}
          <div className="font-title text-xl text-amber-200 flex-1 leading-none">{title}</div>
          <button className="btn !p-1 !min-w-[32px]" onClick={onClose} title={_t('Закрыть (Esc)')}>✕</button>
        </div>
        <div className="overflow-y-auto px-5 py-4 flex-1">{children}</div>
        {footer && <div className="px-5 py-2.5 border-t border-[#e8c26a]/15">{footer}</div>}
      </div>
    </div>
  );
}

export const fmtTime = (s: number) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** Приход / расход в минуту — всегда целое число: «+12», «−3», «0» (без знака, если после округления ноль) */
export const fmtRate = (v: number) => { const r = Math.round(v); return r > 0 ? `+${r}` : r < 0 ? `−${Math.abs(r)}` : '0'; };
/** Целое «в минуту» без знака (для сумм прихода и расхода) */
export const fmtInt = (v: number) => String(Math.round(Math.abs(v)));
