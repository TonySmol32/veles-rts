import { useEffect, useRef, useState } from 'react';
import { Game } from './game/game';
import { useGame } from './ui/common';
import { BuildPanel, Minimap, SelectionPanel } from './ui/Panels';
import { ResourceModal } from './ui/ResourceModal';
import { PopulationModal } from './ui/PopulationModal';
import { LandsModal } from './ui/LandsModal';
import { DiplomacyModal } from './ui/Diplomacy';
import { leshyKnown, banditsKnown } from './game/diplomacy';
import type { Res } from './game/defs';
import { Globe2, Handshake } from 'lucide-react';
import { EndScreen, EventCard, HelpModal, Notices, Objectives, PlacementBanner, StartScreen, TopBar } from './ui/HUD';

function Hud({ g }: { g: Game }) {
  useGame(g);
  const [help, setHelp] = useState(false);
  type Panel = { k: 'res'; r: Res } | { k: 'pop' } | { k: 'lands' } | { k: 'dip' } | null;
  const [panel, setPanel] = useState<Panel>(null);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') setPanel(null); };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, []);
  const toggle = (p: NonNullable<Panel>) => setPanel(cur => (cur && cur.k === p.k && (p.k !== 'res' || (cur as any).r === p.r) ? null : p));
  const parties = 1 + (leshyKnown(g) ? 1 : 0) + (banditsKnown(g) ? 1 : 0);
  const ev = g.events[0];
  return (
    <div className="absolute inset-0 pointer-events-none" onContextMenu={e => e.preventDefault()}>
      <TopBar g={g} onHelp={() => setHelp(true)} onRes={r => toggle({ k: 'res', r })} onPop={() => toggle({ k: 'pop' })} openRes={panel?.k === 'res' ? panel.r : null} popOpen={panel?.k === 'pop'} />
      <div className="absolute left-2 top-[104px]"><Notices g={g} /></div>
      <div className="absolute right-2 top-[88px]"><Objectives g={g} /></div>
      {ev && g.started && <div className="absolute top-[96px] left-1/2 -translate-x-1/2"><EventCard g={g} ev={ev} /></div>}
      {g.input.placing && <div className="absolute bottom-[222px] left-1/2 -translate-x-1/2"><PlacementBanner g={g} /></div>}
      {g.input.attackMode && <div className="absolute bottom-[222px] left-1/2 -translate-x-1/2 panel px-4 py-2 text-sm text-red-300 font-semibold">⚔ Атака-марш: кликните ЛКМ по цели на карте (ПКМ — отмена)</div>}
      {g.paused && g.started && !g.over && <div className="absolute top-[92px] left-1/2 -translate-x-1/2 panel px-6 py-2 font-title text-2xl text-amber-200 tracking-widest" style={{ display: ev ? 'none' : 'block' }}>ПАУЗА</div>}
      <div className="absolute left-2 bottom-[192px] flex gap-1.5 pointer-events-auto">
        <button className={`btn !py-1 !px-2.5 !text-xs ${panel?.k === 'lands' ? 'gold' : ''}`} title="Земли: что известно об исследованных территориях" onClick={() => toggle({ k: 'lands' })}><Globe2 size={14} /> Земли</button>
        <button className={`btn !py-1 !px-2.5 !text-xs ${panel?.k === 'dip' ? 'gold' : ''}`} title="Дипломатия: князь, Леший, разбойники" onClick={() => toggle({ k: 'dip' })}><Handshake size={14} /> Дипломатия <span className="rounded-full bg-black/40 px-1.5 text-[10px] text-amber-200">{parties}</span></button>
      </div>
      <div className="absolute bottom-0 inset-x-0 p-2 flex items-end justify-between gap-2">
        <Minimap g={g} />
        <SelectionPanel g={g} />
        <BuildPanel g={g} />
      </div>
      {g.started && panel?.k === 'res' && <ResourceModal g={g} r={panel.r} onClose={() => setPanel(null)} />}
      {g.started && panel?.k === 'pop' && <PopulationModal g={g} onClose={() => setPanel(null)} />}
      {g.started && panel?.k === 'lands' && <LandsModal g={g} onClose={() => setPanel(null)} />}
      {g.started && panel?.k === 'dip' && <DiplomacyModal g={g} onClose={() => setPanel(null)} />}
      {!g.started && <StartScreen onStart={() => { g.started = true; g.paused = false; g.emit(); }} />}
      {g.over && <EndScreen g={g} />}
      {help && <HelpModal onClose={() => setHelp(false)} />}
    </div>
  );
}

export default function App() {
  const ref = useRef<HTMLDivElement>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let g: Game | null = null;
    try { g = new Game(ref.current!); (window as any).__game = g; setGame(g); }
    catch (e: any) { console.error(e); setErr(String(e?.stack ?? e)); }
    return () => { g?.dispose(); };
  }, []);
  return (
    <div className="relative w-full h-full overflow-hidden bg-black">
      <div ref={ref} className="absolute inset-0" />
      {game && <Hud g={game} />}
      {err && <pre className="absolute inset-0 z-[100] bg-black text-red-300 p-6 text-xs overflow-auto">{err}</pre>}
    </div>
  );
}
