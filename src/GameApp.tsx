import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
import { AttackAlert, EndScreen, EventCard, HelpModal, Notices, Objectives, PlacementBanner, StartScreen, TopBar } from './ui/HUD';
import { MainMenu } from './ui/MainMenu';
import { loadModels, CORE_MODELS } from './game/assets';
import { Loading } from './ui/Loading';
import { MobileHud, useIsMobile } from './ui/Mobile';
import { MusicToggle } from './ui/MusicToggle';

const NEW_KEY = 'veles-new-game';

function Hud({ g }: { g: Game }) {
  useGame(g);
  const mobile = useIsMobile();
  const [help, setHelp] = useState(false);
  // сюда попадаем уже после «Новой игры» (главное меню — отдельно, см. App.tsx): сразу показываем брифинг
  const [menu, setMenu] = useState(false);
  const [briefing, setBriefing] = useState(true);
  const wasPaused = useRef(true);
  type Panel = { k: 'res'; r: Res } | { k: 'pop' } | { k: 'lands' } | { k: 'dip' } | null;
  const [panel, setPanel] = useState<Panel>(null);
  useEffect(() => { try { sessionStorage.removeItem(NEW_KEY); } catch { /* ignore */ } }, []);
  useLayoutEffect(() => { g.hideScene = menu; }, [g, menu]); // до первой отрисовки — без «мелькающей» карты
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') setPanel(null); };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, []);
  const toggle = (p: NonNullable<Panel>) => setPanel(cur => (cur && cur.k === p.k && (p.k !== 'res' || (cur as any).r === p.r) ? null : p));
  const parties = 1 + (leshyKnown(g) ? 1 : 0) + (banditsKnown(g) ? 1 : 0);
  const ev = g.events[0];

  // hideScene переключаем синхронно (до перерисовки React): иначе между меню и картой мелькает пустой кадр
  const openMenu = () => { wasPaused.current = g.paused; g.paused = true; g.input.cancelPlacing(); g.hideScene = true; setMenu(true); g.emit(); };
  const startGame = () => { g.started = true; g.paused = false; g.hideScene = false; setBriefing(false); setMenu(false); g.emit(); };
  const onContinue = () => {
    g.hideScene = false;
    if (!g.started) { setMenu(false); setBriefing(true); return; }
    g.paused = wasPaused.current; setMenu(false); g.emit();
  };
  const onNew = () => {
    if (!g.started) { g.hideScene = false; setMenu(false); setBriefing(true); return; }
    try { sessionStorage.setItem(NEW_KEY, '1'); } catch { /* ignore */ }
    location.reload();
  };

  return (
    <div className={`absolute inset-0 pointer-events-none ${mobile ? 'mobile-ui' : ''}`} onContextMenu={e => e.preventDefault()}>
      {mobile ? (
        <MobileHud g={g} parties={parties} onMenu={openMenu} onHelp={() => setHelp(true)}
          onRes={r => toggle({ k: 'res', r })} onPop={() => toggle({ k: 'pop' })} onLands={() => toggle({ k: 'lands' })} onDip={() => toggle({ k: 'dip' })} />
      ) : (
        <>
          <TopBar g={g} onMenu={openMenu} onHelp={() => setHelp(true)} onRes={r => toggle({ k: 'res', r })} onPop={() => toggle({ k: 'pop' })} openRes={panel?.k === 'res' ? panel.r : null} popOpen={panel?.k === 'pop'} />
          <div className="absolute left-2 top-[104px]"><Notices g={g} /></div>
          <div className="absolute right-2 top-[88px]"><Objectives g={g} /></div>
          {/* верх по центру: красное уведомление о нападении, ниже — событие или пауза */}
          <div className="absolute top-[88px] left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 pointer-events-none">
            <AttackAlert g={g} />
            {ev && g.started && <EventCard g={g} ev={ev} />}
            {g.paused && g.started && !g.over && !ev && <div className="panel px-6 py-2 font-title text-2xl text-amber-200 tracking-widest">ПАУЗА</div>}
          </div>
          {g.input.placing && <div className="absolute bottom-[222px] left-1/2 -translate-x-1/2"><PlacementBanner g={g} /></div>}
          {g.input.attackMode && <div className="absolute bottom-[222px] left-1/2 -translate-x-1/2 panel px-4 py-2 text-sm text-red-300 font-semibold">⚔ Атака-марш: кликните ЛКМ по цели на карте (ПКМ — отмена)</div>}
          <div className="absolute left-2 bottom-[192px] flex gap-1.5 pointer-events-auto">
            <button className={`btn !py-1 !px-2.5 !text-xs ${panel?.k === 'lands' ? 'gold' : ''}`} title="Земли: что известно об исследованных территориях" onClick={() => toggle({ k: 'lands' })}><Globe2 size={14} /> Земли</button>
            <button className={`btn !py-1 !px-2.5 !text-xs ${panel?.k === 'dip' ? 'gold' : ''}`} title="Дипломатия: князь, Леший, разбойники" onClick={() => toggle({ k: 'dip' })}><Handshake size={14} /> Дипломатия <span className="rounded-full bg-black/40 px-1.5 text-[10px] text-amber-200">{parties}</span></button>
            <MusicToggle className="!py-1 !px-2" />
          </div>
          <div className="absolute bottom-0 inset-x-0 p-2 flex items-end justify-between gap-2">
            <Minimap g={g} />
            <SelectionPanel g={g} />
            <BuildPanel g={g} />
          </div>
        </>
      )}
      {g.started && panel?.k === 'res' && <ResourceModal g={g} r={panel.r} onClose={() => setPanel(null)} />}
      {g.started && panel?.k === 'pop' && <PopulationModal g={g} onClose={() => setPanel(null)} />}
      {g.started && panel?.k === 'lands' && <LandsModal g={g} onClose={() => setPanel(null)} />}
      {g.started && panel?.k === 'dip' && <DiplomacyModal g={g} onClose={() => setPanel(null)} />}
      {briefing && <StartScreen onStart={startGame} onBack={() => { setBriefing(false); setMenu(true); }} />}
      {g.over && <EndScreen g={g} />}
      {help && <HelpModal onClose={() => setHelp(false)} />}
      {menu && <div className="pointer-events-auto"><MainMenu started={g.started} onContinue={onContinue} onNew={onNew} /></div>}
    </div>
  );
}

export default function GameApp() {
  const ref = useRef<HTMLDivElement>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [err, setErr] = useState('');
  const [ready, setReady] = useState(false);
  const [prog, setProg] = useState(0);
  const [shown, setShown] = useState(false); // первый настоящий кадр уже на экране: до этого держим экран загрузки (иначе — тёмный холст между загрузкой и картой)
  // до создания игры грузим только то, что нужно сразу: крестьяне и градница. Остальные здания — по первой постройке (assets.ts)
  useEffect(() => { let on = true; loadModels(CORE_MODELS, (d, t) => on && setProg(d / t)).catch(e => console.warn(e)).finally(() => on && setReady(true)); return () => { on = false; }; }, []);
  useEffect(() => {
    if (!ready) return;
    let g: Game | null = null;
    try { g = new Game(ref.current!); (window as any).__game = g; g.onShown = () => requestAnimationFrame(() => setShown(true)); setGame(g); }
    catch (e: any) { console.error(e); setErr(String(e?.stack ?? e)); }
    const prevent = (e: Event) => e.preventDefault();
    document.addEventListener('gesturestart', prevent as any);
    return () => { document.removeEventListener('gesturestart', prevent as any); g?.dispose(); };
  }, [ready]);
  return (
    <div className="relative w-full h-full overflow-hidden bg-black">
      <div ref={ref} className="absolute inset-0" />
      {game && <Hud g={game} />}
      {(!ready || !game || !shown) && !err && <Loading prog={prog} text={ready ? 'Создаём мир…' : 'Загрузка моделей…'} />}
      {err && <pre className="absolute inset-0 z-[100] bg-black text-red-300 p-6 text-xs overflow-auto">{err}</pre>}
    </div>
  );
}
