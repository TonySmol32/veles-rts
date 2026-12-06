import { useSyncExternalStore, type ReactNode } from 'react';
import { Wheat, TreePine, Mountain, Pickaxe, Coins, Hexagon, PawPrint, Sparkles, Hammer } from 'lucide-react';
import type { Game } from '../game/game';
import type { Unit } from '../game/entities';
import { RES_LIST, type Cost, type Res } from '../game/defs';
import woman from '../assets/woman.webp';
import woodcutter from '../assets/woodcutter.webp';
import hunter from '../assets/hunter.webp';
import druzhinnik from '../assets/druzhinnik.webp';
import volkhv from '../assets/volkhv.webp';
import bogatyr from '../assets/bogatyr.webp';
import leshy from '../assets/leshy.webp';
import wolf from '../assets/wolf.webp';
import bear from '../assets/bear.webp';
import bandit from '../assets/bandit.webp';

export function useGame(g: Game) {
  useSyncExternalStore(g.subscribe, () => g.version);
  return g;
}

const IMG: Record<string, string> = { woman, woodcutter, hunter, druzhinnik, volkhv, bogatyr, leshy, wolf, bear, bandit };
export function portraitKey(kind: string, prof: string, seed = 0, female = false): string {
  void seed;
  if (female) return 'woman';
  switch (kind) {
    case 'villager':
      if (prof === 'hunter') return 'hunter';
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
      {src ? <img src={src} alt={kind} draggable={false} /> : <div className="w-full h-full flex items-center justify-center" style={{ fontSize: size * 0.55 }}>{k === 'deer' ? '🦌' : k === 'boar' ? '🐗' : '❔'}</div>}
      {hp !== undefined && <div className="absolute left-0 right-0 bottom-0 h-1.5 bg-black/70"><div className="h-full" style={{ width: `${Math.max(0, hp) * 100}%`, background: hp > 0.5 ? '#5ee05e' : hp > 0.25 ? '#e0c04e' : '#e05e4e' }} /></div>}
    </div>
  );
}
export function UnitPortrait({ u, size = 64, hp = false }: { u: Unit; size?: number; hp?: boolean }) {
  return <Portrait kind={u.kind} prof={u.prof} seed={u.seed} size={size} hp={hp ? u.hp / u.maxHp : undefined} gold={u.isSoldier} female={u.female} />;
}

export function ResIcon({ r, size = 18 }: { r: Res; size?: number }) {
  const color = RES_LIST.find(x => x.id === r)!.color;
  const P = { size, color, strokeWidth: 2.2 };
  switch (r) {
    case 'food': return <Wheat {...P} />;
    case 'wood': return <TreePine {...P} />;
    case 'stone': return <Mountain {...P} />;
    case 'iron': return <Pickaxe {...P} />;
    case 'silver': return <Coins {...P} />;
    case 'honey': return <Hexagon {...P} fill={color} fillOpacity={0.3} />;
    case 'fur': return <PawPrint {...P} />;
    case 'spirit': return <Sparkles {...P} />;
    case 'tools': return <Hammer {...P} />;
  }
}

export function CostRow({ cost, g, size = 14 }: { cost: Cost; g: Game; size?: number }) {
  const ks = Object.keys(cost) as Res[];
  if (!ks.length) return <span className="text-xs text-emerald-300">Бесплатно</span>;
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
    <div className="relative w-full rounded-full overflow-hidden bg-black/60 border border-white/10" style={{ height: h }}>
      <div className="h-full bar-fill rounded-full transition-[width] duration-200" style={{ width: `${Math.max(0, Math.min(1, v)) * 100}%`, backgroundColor: color }} />
      {label && <div className="absolute inset-0 flex items-center justify-center text-[10px] font-bold text-white drop-shadow">{label}</div>}
    </div>
  );
}

export function Tip({ children, tip, side = 'top' }: { children: ReactNode; tip: ReactNode; side?: 'top' | 'bottom' | 'left' }) {
  return (
    <div className="relative group" style={{ zIndex: 'auto' }}>
      {children}
      <div className={`pointer-events-none absolute hidden group-hover:block w-64 panel panel-gold p-3 text-xs leading-snug ${side === 'top' ? 'bottom-full mb-2 left-1/2 -translate-x-1/2' : side === 'bottom' ? 'top-full mt-2 left-1/2 -translate-x-1/2' : 'right-full mr-2 top-0'}`} style={{ zIndex: 9999 }}>{tip}</div>
    </div>
  );
}

export const PROF_EMOJI: Record<string, string> = { free: '🏠', farmer: '🌾', lumberjack: '🪓', hunter: '🏹', fisher: '🎣', mason: '🧱', miner: '⛏️', craftsman: '⚒️', trader: '💰', volkhv: '🔮', warrior: '⚔️' };

export function ModalShell({ title, icon, onClose, children, width = 760, footer }: { title: ReactNode; icon?: ReactNode; onClose: () => void; children: ReactNode; width?: number; footer?: ReactNode }) {
  return (
    <div className="modal-area z-40 flex items-start justify-center pt-3 pb-2 bg-black/30 pointer-events-auto" onMouseDown={onClose} onContextMenu={e => { e.preventDefault(); onClose(); }}>
      <div className="panel panel-gold pop-in flex flex-col max-h-full overflow-hidden" style={{ width, maxWidth: '96vw' }} onMouseDown={e => e.stopPropagation()} onContextMenu={e => { e.preventDefault(); e.stopPropagation(); }}>
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-white/10">
          {icon}
          <div className="font-title text-xl text-amber-200 flex-1 leading-none">{title}</div>
          <button className="btn !p-1.5 !min-w-[40px]" onClick={onClose} title="Закрыть (Esc)">✕</button>
        </div>
        <div className="overflow-y-auto p-4 flex-1">{children}</div>
        {footer && <div className="px-4 py-2.5 border-t border-white/10">{footer}</div>}
      </div>
    </div>
  );
}

export const fmtTime = (s: number) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
