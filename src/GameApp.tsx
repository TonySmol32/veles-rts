import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Game } from './game/game';
import { useGame } from './ui/common';
import { BuildPanel, Minimap, SelectionPanel, DOCK_H } from './ui/Panels';
import { ResourceModal } from './ui/ResourceModal';
import { PopulationModal } from './ui/PopulationModal';
import { LandsModal } from './ui/LandsModal';
import { DiplomacyModal } from './ui/Diplomacy';
import { leshyKnown, banditsKnown } from './game/diplomacy';
import type { Res } from './game/defs';
import { AttackAlert, EndScreen, EventCard, HelpModal, Notices, Objectives, PlacementBanner, SpeedStrip, StartScreen, TopBar } from './ui/HUD';
import { MainMenu } from './ui/MainMenu';
import { loadModels, CORE_MODELS } from './game/assets';
import { allBuildingFiles } from './game/buildings';
import { Loading } from './ui/Loading';
import { MobileHud, useIsMobile } from './ui/Mobile';
import { stylizeBuildingIcons } from './game/icons';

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

  /* Esc по слоям: отмена стройки / атаки-марша (это делает input.ts) → закрыть справку или окно → брифинг назад в меню →
     иначе открыть меню. Когда меню уже открыто, Esc обрабатывает само меню (закрыть окно настроек / продолжить игру). */
  const escRef = useRef<(e: KeyboardEvent) => void>(() => {});
  escRef.current = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.repeat || menu) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    if (g.over) return;
    const eat = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (help) { eat(); setHelp(false); return; }
    if (panel) { eat(); setPanel(null); return; }
    if (briefing) { eat(); setBriefing(false); g.hideScene = true; setMenu(true); g.emit(); return; }
    if (g.input.placing || g.input.attackMode) return;
    eat(); openMenu();
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => escRef.current(e);
    window.addEventListener('keydown', h, true); // в фазе перехвата — раньше обработчика input.ts
    return () => window.removeEventListener('keydown', h, true);
  }, []);

  return (
    <div className={`absolute inset-0 pointer-events-none ${mobile ? 'mobile-ui' : ''}`} onContextMenu={e => e.preventDefault()}>
      {mobile ? (
        <MobileHud g={g} parties={parties} onMenu={openMenu} onHelp={() => setHelp(true)}
          onRes={r => toggle({ k: 'res', r })} onPop={() => toggle({ k: 'pop' })} onLands={() => toggle({ k: 'lands' })} onDip={() => toggle({ k: 'dip' })} />
      ) : (
        <>
          <TopBar g={g} parties={parties} onMenu={openMenu} onHelp={() => setHelp(true)} onRes={r => toggle({ k: 'res', r })} onPop={() => toggle({ k: 'pop' })} onLands={() => toggle({ k: 'lands' })} onDip={() => toggle({ k: 'dip' })}
            openRes={panel?.k === 'res' ? panel.r : null} popOpen={panel?.k === 'pop'} landsOpen={panel?.k === 'lands'} dipOpen={panel?.k === 'dip'} />
          <div className="absolute left-2 top-[62px]"><Notices g={g} /></div>
          <div className="absolute right-2 top-[62px]"><Objectives g={g} /></div>
          {/* верх по центру: красное уведомление о нападении, ниже — событие или пауза */}
          <div className="absolute top-[62px] left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 pointer-events-none">
            <AttackAlert g={g} />
            {ev && g.started && <EventCard g={g} ev={ev} />}
            {g.paused && g.started && !g.over && !ev && <div className="panel panel-slim px-6 py-1.5 font-title text-xl text-amber-200 tracking-[.3em]">ПАУЗА</div>}
          </div>
          {g.input.placing && <div className="absolute left-1/2 -translate-x-1/2" style={{ bottom: DOCK_H + 18 }}><PlacementBanner g={g} /></div>}
          {g.input.attackMode && <div className="absolute left-1/2 -translate-x-1/2 panel panel-slim px-4 py-2 text-sm text-red-300 font-semibold" style={{ bottom: DOCK_H + 18 }}>⚔ Атака-марш: кликните ЛКМ по цели на карте (ПКМ — отмена)</div>}
          <div className="absolute bottom-0 inset-x-0 p-2 flex items-end justify-between gap-2">
            <div className="flex flex-col gap-1.5 w-[238px] shrink-0">
              <SpeedStrip g={g} />
              <Minimap g={g} />
            </div>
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
  // до создания игры грузим ВСЕ модели (крестьяне и все здания) — тогда призрак здания появляется мгновенно, а стройка никогда не ждёт сеть (assets.ts)
  useEffect(() => { let on = true; Promise.all([loadModels([...CORE_MODELS, ...allBuildingFiles()], (d, t) => on && setProg(d / t)).catch(e => console.warn(e)), stylizeBuildingIcons().catch(e => console.warn(e))]).finally(() => on && setReady(true)); return () => { on = false; }; }, []);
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
