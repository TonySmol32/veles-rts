import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import { Game } from './game/game';
import { useGame } from './ui/common';
import { BuildPanel, Minimap, SelectionPanel, DOCK_H } from './ui/Panels';
import { ResourceModal } from './ui/ResourceModal';
import { PopulationModal } from './ui/PopulationModal';
import { LandsModal } from './ui/LandsModal';
import { DiplomacyModal } from './ui/Diplomacy';
import { leshyKnown, banditsKnown } from './game/diplomacy';
import { tradePartners } from './game/trade';
import type { Res } from './game/defs';
import { AttackAlert, EndScreen, EventCard, EventDialog, MapExitButton, Notices, Objectives, PlacementBanner, SpeedStrip, StartScreen, TopBar } from './ui/HUD';
import { MainMenu } from './ui/MainMenu';
import { loadModels, CORE_MODELS } from './game/assets';
import { allBuildingFiles, IDOL_FILE } from './game/buildings';
import { SCENERY_FILES } from './game/mountain';
import { applySave, autosave, autosaveGuard, crashSave, LOAD_KEY, readSave, writeSave, AUTO_ID, type SaveData } from './game/save';
import { crashHooks } from './game/errors';
import { Boundary } from './ui/Boundary';
import { Loading } from './ui/Loading';
import { MobileHud, useIsMobile } from './ui/Mobile';
import { stylizeBuildingIcons } from './game/icons';
import { FpsCounter } from './ui/FpsCounter';
import { MAPCFG, enableSandbox, enableTutorialMap, isSandbox, resetMapConfig } from './game/defs';
import { SKIP_TUT_KEY } from './game/tutorial';
import { mapExitLocked, requestReturnToMap } from './game/nav';
import { ReturnToMapDialog } from './ui/ReturnToMap';
import { initCalendar } from './game/ecoSnapshot';
import { bootHold } from './boot';
import { warmupImages } from './game/imageWarmup';
import { resetWorldProgress } from './game/enter';
import { SID_KEY, type Sid } from './game/mapState';
import { SB_KEY, isSbMap, type SbMap } from './game/sandboxInfo';
import { TutorialLayer, TutorialTask } from './ui/TutorialUI';
import { IntroCutscene, preloadIntroVideo } from './ui/IntroCutscene';
import { isDialogOpen } from './ui/dialog';
import { showFirstCityIntro, syncGlobalUnlocks } from './game/story';
import { CutsceneLayer } from './ui/CutsceneUI';
import { ExtinctScreen } from './ui/ExtinctScreen';
import { _t } from './i18n';
import './ui/hud.css';

const NEW_KEY = 'veles-new-game';
const FAIL_KEY = 'veles-load-failed';

/* Действия запасного экрана Boundary: «Сохранить» и «В меню». Страница перезагружается только после того, как запись реально завершилась. */
function boundaryProps(g: Game) {
  return {
    onSave: g.tut ? undefined : async () => (await writeSave(g, g.sid ?? AUTO_ID, false)).ok,
    onMenu: () => {
      void autosave(g).catch(() => undefined).finally(() => { autosaveGuard.off = true; bootHold(_t('Возвращаемся в меню…')); location.reload(); });
    },
  };
}

/* intro — идёт вступительная катсцена новой игры (ui/IntroCutscene.tsx): обучение стартует только после неё */
function Hud({ g, resume, intro }: { g: Game; resume: boolean; intro: boolean }) {
  useGame(g);
  const mobile = useIsMobile();
  // сюда попадаем уже после «Новой игры» (главное меню — отдельно, см. App.tsx): сразу показываем брифинг
  const [menu, setMenu] = useState(false);
  const [briefing, setBriefing] = useState(!resume && !g.tut); // обучение стартует без брифинга (g.tut.start()) // партия из сохранения идёт сразу, без брифинга
  const wasPaused = useRef(true);
  type Panel = { k: 'res'; r: Res } | { k: 'pop' } | { k: 'lands' } | { k: 'dip' } | null;
  const [panel, setPanel] = useState<Panel>(null);
  const bp = boundaryProps(g);
  useEffect(() => {
    try {
      sessionStorage.removeItem(NEW_KEY); sessionStorage.removeItem(LOAD_KEY); sessionStorage.removeItem(SKIP_TUT_KEY); sessionStorage.removeItem(SID_KEY); sessionStorage.removeItem(SB_KEY);
      if (sessionStorage.getItem(FAIL_KEY)) { sessionStorage.removeItem(FAIL_KEY); g.notify(_t('Не удалось загрузить сохранение — начата новая игра'), 'warn', true); }
    } catch { /* ignore */ }
  }, [g]);
  useEffect(() => { if (!intro) g.tut?.start(); }, [g, intro]); // start() безопасно звать повторно: катсцена сама запускает обучение в момент затемнения
  useEffect(() => { syncGlobalUnlocks(g); }, [g]); // пристань рыбака и склад, открытые в другом граде, доступны и здесь
  useEffect(() => { if (g.sid === 's1' && !g.tut) showFirstCityIntro(g); }, [g]); // Первый Град: после совета деревень крестьянин говорит о людях с побережья и о рынке (один раз)
  useLayoutEffect(() => { g.hideScene = menu; }, [g, menu]); // до первой отрисовки — без «мелькающей» карты
  const toggle = (p: NonNullable<Panel>) => setPanel(cur => (cur && cur.k === p.k && (p.k !== 'res' || (cur as any).r === p.r) ? null : p));
  const parties = (isSandbox() ? 1 : 0) + tradePartners(g).length + (leshyKnown(g) ? 1 : 0) + (banditsKnown(g) ? 1 : 0);
  const ev = g.events[0];
  const talkEv = g.events.find(e => e.who); // диалог людей: встаёт внизу на место информационной панели
  const cardEv = g.events.find(e => !e.who);  // обычное событие: карточка сверху по центру

  // hideScene переключаем синхронно (до перерисовки React): иначе между меню и картой мелькает пустой кадр
  const openMenu = () => { g.uiHidden = false; wasPaused.current = g.paused; g.paused = true; g.input.cancelPlacing(); g.hideScene = true; setMenu(true); g.emit(); };
  const startGame = () => { g.started = true; g.paused = false; g.hideScene = false; setBriefing(false); setMenu(false); g.emit(); };
  const onContinue = () => {
    g.hideScene = false;
    if (!g.started) { setMenu(false); setBriefing(true); return; }
    g.paused = wasPaused.current; setMenu(false); g.emit();
  };
  // перезапуск страницы с новой партией / загруженным сохранением: автосохранение старой партии не пишем (игрок сам решил её оставить)
  const restart = (loadId?: string) => {
    autosaveGuard.off = true;
    const sb = isSandbox() ? MAPCFG.sandbox : null; // песочница перезапускается на той же карте и не трогает прогресс сюжета
    if (!loadId && !sb) resetWorldProgress(); // новая игра начинается с обучения, карта мира и оба града — с нуля
    try { if (loadId) { sessionStorage.setItem(LOAD_KEY, loadId); sessionStorage.removeItem(NEW_KEY); } else { sessionStorage.setItem(NEW_KEY, '1'); sessionStorage.removeItem(LOAD_KEY); if (sb) { sessionStorage.setItem(SB_KEY, sb); sessionStorage.setItem(SKIP_TUT_KEY, '1'); } } } catch { /* ignore */ }
    // страница сейчас перезагрузится — показываем ту же заставку, что и на входе, чтобы не было пустого экрана
    bootHold(loadId ? _t('Загружаем поселение…') : _t('Начинаем новую партию…'));
    location.reload();
  };
  const onNew = () => {
    if (!g.started) { g.hideScene = false; setMenu(false); setBriefing(true); return; }
    restart();
  };

  /* Esc по слоям: отмена стройки / атаки-марша (это делает input.ts) → закрыть окно → брифинг назад в меню →
     иначе открыть меню. Когда меню уже открыто, Esc обрабатывает само меню (закрыть окно настроек / продолжить игру). */
  const escRef = useRef<(e: KeyboardEvent) => void>(() => {});
  escRef.current = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.repeat || intro || g.cut?.locked || (menu && !g.mapPrompt) || isDialogOpen()) return; // во время катсцены Esc — «пропустить» (её обработчик)
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    if (g.mapPrompt) { e.preventDefault(); e.stopImmediatePropagation(); g.mapPrompt = false; g.emit(); return; } // окно «Вернуться на карту?»
    if (g.over) return;
    const eat = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (g.uiHidden) { eat(); g.toggleUi(); return; } // интерфейс скрыт: Esc сначала возвращает его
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
    <div className={`hud-root absolute inset-0 pointer-events-none ${mobile ? 'mobile-ui' : ''}`} onContextMenu={e => e.preventDefault()}>
      {g.tut?.cinematic || g.cut?.cinematic ? null : g.uiHidden ? (
        <button className="ui-restore pointer-events-auto" title={_t('Показать интерфейс (U)')} onClick={() => g.toggleUi()}><Eye size={17} /></button>
      ) : mobile ? (
        <Boundary name="MobileHUD" {...bp}><MobileHud g={g} parties={parties} onMenu={openMenu}
          onRes={r => toggle({ k: 'res', r })} onPop={() => toggle({ k: 'pop' })} onLands={() => toggle({ k: 'lands' })} onDip={() => toggle({ k: 'dip' })} /></Boundary>
      ) : (
        <>
          <Boundary name="TopBar" {...bp}><TopBar g={g} parties={parties} onMenu={openMenu} onRes={r => toggle({ k: 'res', r })} onPop={() => toggle({ k: 'pop' })} onLands={() => toggle({ k: 'lands' })} onDip={() => toggle({ k: 'dip' })}
            openRes={panel?.k === 'res' ? panel.r : null} popOpen={panel?.k === 'pop'} landsOpen={panel?.k === 'lands'} dipOpen={panel?.k === 'dip'} /></Boundary>
          <div className="absolute left-2 top-[92px]"><Boundary name="Notices" {...bp}><Notices g={g} /></Boundary></div>
          <div className="absolute right-2 top-[84px]"><Boundary name="Objectives" {...bp}>{g.tut ? <TutorialTask g={g} /> : <Objectives g={g} />}</Boundary></div>
          {/* верх по центру: красное уведомление о нападении, ниже — событие или пауза */}
          <div className="absolute top-[62px] left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 pointer-events-none">
            <Boundary name="AttackAlert" {...bp}><AttackAlert g={g} /></Boundary>
            {cardEv && g.started && !talkEv && <Boundary name="EventCard" {...bp}><EventCard g={g} ev={cardEv} /></Boundary>}
            {g.paused && g.started && !g.over && !ev && <div className="panel panel-slim px-6 py-1.5 font-title text-xl text-amber-200 tracking-[.3em]">{_t('ПАУЗА')}</div>}
          </div>
          {g.input.placing && <div className="absolute left-1/2 -translate-x-1/2" style={{ bottom: DOCK_H + 18 }}><Boundary name="PlacementBanner" {...bp}><PlacementBanner g={g} /></Boundary></div>}
          {g.input.attackMode && <div className="absolute left-1/2 -translate-x-1/2 panel panel-slim px-4 py-2 text-sm text-red-300 font-semibold" style={{ bottom: DOCK_H + 18 }}>{_t('⚔ Атака-марш: кликните ЛКМ по цели на карте (ПКМ — отмена)')}</div>}
          <div className="absolute bottom-0 inset-x-0 p-2 flex items-end justify-between gap-2">
            <div className="flex flex-col gap-1.5 w-[238px] shrink-0">
              <Boundary name="SpeedStrip" {...bp}><SpeedStrip g={g} /></Boundary>
              <Boundary name="Minimap" {...bp}><Minimap g={g} /></Boundary>
              <Boundary name="MapExit" {...bp}><MapExitButton g={g} /></Boundary>
            </div>
            <Boundary name={talkEv && g.started ? 'EventDialog' : 'SelectionPanel'} {...bp}>{talkEv && g.started ? <EventDialog g={g} ev={talkEv} dock /> : <SelectionPanel g={g} />}</Boundary>
            <Boundary name="BuildPanel" {...bp}><BuildPanel g={g} /></Boundary>
          </div>
        </>
      )}
      {g.started && !g.uiHidden && panel?.k === 'res' && <Boundary name="ResourceModal" variant="screen" {...bp} onClose={() => setPanel(null)}><ResourceModal g={g} r={panel.r} onClose={() => setPanel(null)} /></Boundary>}
      {g.started && !g.uiHidden && panel?.k === 'pop' && <Boundary name="PopulationModal" variant="screen" {...bp} onClose={() => setPanel(null)}><PopulationModal g={g} onClose={() => setPanel(null)} /></Boundary>}
      {g.started && !g.uiHidden && panel?.k === 'lands' && <Boundary name="LandsModal" variant="screen" {...bp} onClose={() => setPanel(null)}><LandsModal g={g} onClose={() => setPanel(null)} /></Boundary>}
      {g.started && !g.uiHidden && panel?.k === 'dip' && <Boundary name="DiplomacyModal" variant="screen" {...bp} onClose={() => setPanel(null)}><DiplomacyModal g={g} onClose={() => setPanel(null)} /></Boundary>}
      <Boundary name="Tutorial" {...bp}><TutorialLayer g={g} /></Boundary>
      <Boundary name="Cutscene" {...bp}><CutsceneLayer g={g} /></Boundary>
      {briefing && <Boundary name="StartScreen" variant="screen" {...bp}><StartScreen onStart={startGame} /></Boundary>}
      {g.extinct && !g.over && <Boundary name="ExtinctScreen" variant="screen" {...bp}><ExtinctScreen g={g} /></Boundary>}
      {g.over && <Boundary name="EndScreen" variant="screen" {...bp}><EndScreen g={g} /></Boundary>}
      {menu && <div className="pointer-events-auto"><Boundary name="Menu" variant="screen" {...bp}><MainMenu started={g.started} onContinue={onContinue} onNew={onNew} onLoad={id => restart(id)}
        onMap={g.sid && g.started && !mapExitLocked(g) ? () => requestReturnToMap(g) : undefined}
        onHome={isSandbox() && g.started ? () => { void autosave(g).catch(() => undefined).finally(() => { autosaveGuard.off = true; bootHold(_t('Возвращаемся в меню…')); location.reload(); }); } : undefined}
        onSave={g.started && !g.over && !g.tut ? id => writeSave(g, id, true) : undefined} onQuit={() => autosave(g)} onWipe={() => restart()} /></Boundary></div>}
      {g.mapPrompt && g.sid && <Boundary name="ReturnToMap" variant="screen" {...bp}><ReturnToMapDialog g={g} /></Boundary>}
    </div>
  );
}

export default function GameApp() {
  const ref = useRef<HTMLDivElement>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [err, setErr] = useState('');
  const [ready, setReady] = useState(false);
  const [prog, setProg] = useState(0);
  // что запускаем: сохранение (loadId) или новую партию; sid — какое поселение с карты мира («Первый Град» / «Град с Рощей»); free — обучающая карта без сценария
  const [boot] = useState(() => {
    let loadId: string | null = null, sid: Sid | null = null, data: (SaveData & { v: number }) | null = null, sandbox: SbMap | null = null;
    try { loadId = sessionStorage.getItem(LOAD_KEY); } catch { /* ignore */ }
    if (loadId) {
      data = readSave<SaveData>(loadId);
      sid = data?.sid ?? (loadId === 's1' || loadId === 's2' || loadId === 's3' ? loadId : null);
    } else { try { const s = sessionStorage.getItem(SID_KEY); sid = s === 's1' || s === 's2' || s === 's3' ? s : null; } catch { /* ignore */ } }
    if (data) sandbox = isSbMap(data.sandbox) ? data.sandbox : null;
    else if (!loadId) { try { const v = sessionStorage.getItem(SB_KEY); sandbox = isSbMap(v) ? v : null; } catch { /* ignore */ } }
    const cliffs = sid === 's3'; // Скальный Град — сюжетный град на карте «Тёмные Скалы»
    if (cliffs) sandbox = 'rocks';
    else if (sandbox) sid = null;
    const free = data ? data.map === 'grad1' : sid === 's1';
    return { loadId, sid, data, free, sandbox, cliffs };
  });
  const { loadId } = boot;
  const [resumed, setResumed] = useState(false);
  // новая игра начинается с обучающего уровня; из обучения («Далее») и при загрузке сохранения он пропускается
  const [tutorial] = useState(() => { if (boot.sandbox) return false; try { return sessionStorage.getItem(LOAD_KEY) === null && sessionStorage.getItem(SKIP_TUT_KEY) !== '1'; } catch { return true; } });
  /* вступительная катсцена: только в новой партии с обучением. Экран загрузки уходит в чёрный → узор и надпись → видео с ладьёй → затемнение → обучение.
     covered — катсцена уже закрыла экран загрузки чёрным (теперь его можно убрать без «скачка»); done — катсцена окончена или пропущена */
  const [introDone, setIntroDone] = useState(false);
  const [covered, setCovered] = useState(false);
  const intro = tutorial && !introDone;
  const [shown, setShown] = useState(false); // первый настоящий кадр уже на экране: до этого держим экран загрузки (иначе — тёмный холст между загрузкой и картой)
  // до создания игры грузим ВСЕ модели (крестьяне и все здания) — тогда призрак здания появляется мгновенно, а стройка никогда не ждёт сеть (assets.ts)
  // вместе с моделями и стилизацией иконок ждём картинки интерфейса (портреты, иконки, фон меню):
  // их загрузка началась ещё при старте приложения (imageWarmup.ts), так что к первому кадру поселения они уже готовы
  useEffect(() => { let on = true; Promise.all([loadModels([...CORE_MODELS, ...allBuildingFiles(), IDOL_FILE, ...(boot.sandbox === 'rocks' ? SCENERY_FILES : [])], (d, t) => on && setProg(d / t)).catch(e => console.warn(e)), stylizeBuildingIcons().catch(e => console.warn(e)), warmupImages()]).finally(() => on && setReady(true)); return () => { on = false; }; }, []);
  useEffect(() => {
    if (!ready) return;
    if (tutorial) preloadIntroVideo(); // ролик катсцены качается, пока строится мир
    let g: Game | null = null;
    let failed = false;
    try {
      // пришли на карту без перезагрузки: снимаем прошлые настройки мира (см. defs.resetMapConfig)
      autosaveGuard.off = false;
      if (boot.sandbox) enableSandbox(boot.sandbox, boot.cliffs); // песочница: своя карта, все постройки открыты, без сюжета
      else if (tutorial) { enableTutorialMap(); autosaveGuard.off = true; } // обучение: своя карта и без автосохранений
      else if (boot.free) enableTutorialMap(true); // Первый Град: та же карта, но без сценария — играем дальше
      else resetMapConfig(); // обычный большой мир: снимаем обстановку обучения, если в этом окне её уже играли
      g = new Game(ref.current!); (window as any).__game = g; g.sid = boot.sid; g.onShown = () => requestAnimationFrame(() => setShown(true));
      if (!loadId) initCalendar(g); // новая партия: год в поселении берётся из календаря мира
      if (loadId) { // продолжаем сохранённую партию: мир уже построен — накладываем сохранение поверх
        const data = boot.data;
        try { if (!data) throw new Error(_t('сохранение не найдено или повреждено')); applySave(g, data); setResumed(true); }
        catch (e) { console.error('Не удалось применить сохранение', e); failed = true; }
      }
      if (!failed && !loadId && boot.sandbox) { g.started = true; g.paused = false; setResumed(true); } // песочница: сразу в игру, без брифинга
      else if (!failed && !loadId && boot.free && !tutorial) { g.started = true; g.paused = false; setResumed(true); } // свежий Первый Град (обучение пропущено): без брифинга
      if (!failed) setGame(g);
    } catch (e: any) { console.error(e); setErr(String(e?.stack ?? e)); }
    if (failed) { // сохранение битое: начинаем новую партию (старый мир наполовину разобран — перезагрузка надёжнее)
      try { sessionStorage.removeItem(LOAD_KEY); sessionStorage.setItem(NEW_KEY, '1'); sessionStorage.setItem(FAIL_KEY, '1'); if (boot.sid) { sessionStorage.setItem(SID_KEY, boot.sid); sessionStorage.setItem(SKIP_TUT_KEY, '1'); } if (boot.sandbox) { sessionStorage.setItem(SB_KEY, boot.sandbox); sessionStorage.setItem(SKIP_TUT_KEY, '1'); } } catch { /* ignore */ }
      autosaveGuard.off = true; location.reload();
      return;
    }
    const prevent = (e: Event) => e.preventDefault();
    document.addEventListener('gesturestart', prevent as any);
    // автосохранение: при закрытии / сворачивании вкладки и раз в две минуты (только идущая партия — см. autosave)
    // результат autosave() проверяет сама функция: при ok:false — тост и красная точка на кнопке меню (см. save.ts)
    const auto = (unloading = false) => { if (g) void autosave(g, { unloading }); };
    const onHide = () => auto(true); // вкладка закрывается / сворачивается: транзакции уже не дождаться — указатель переключаем сразу
    const onVis = () => { if (document.visibilityState === 'hidden') auto(true); };
    window.addEventListener('pagehide', onHide); document.addEventListener('visibilitychange', onVis);
    const iv = window.setInterval(() => auto(false), 120000);
    // первая ошибка за сессию: слот 'crash' (сбой юнита / подсистемы / границы) и автосохранение (граница) — см. errors.ts
    crashHooks.crash = () => { if (g) void crashSave(g); };
    crashHooks.boundary = () => { if (g) void autosave(g); };
    return () => {
      document.removeEventListener('gesturestart', prevent as any);
      window.removeEventListener('pagehide', onHide); document.removeEventListener('visibilitychange', onVis); window.clearInterval(iv);
      crashHooks.crash = undefined; crashHooks.boundary = undefined;
      // возврат на карту размонтирует поселение в том же окне — сбой в разборе GPU-ресурсов
      // не должен утащить за собой переключение экрана
      try { g?.dispose(); } catch (e) { console.warn('dispose', e); }
    };
  }, [ready, loadId, tutorial, boot]);
  // пока играет катсцена, сцену под ней не рисуем (экономим видеокарту: ролик и звук идут без рывков); обучение само вернёт отрисовку (Tutorial.start)
  useEffect(() => { if (game && intro && shown) game.hideScene = true; }, [game, intro, shown]);
  return (
    <div className="relative w-full h-full overflow-hidden bg-black">
      <div ref={ref} className="absolute inset-0" />
      {game && <Boundary name="HUD" variant="screen" {...boundaryProps(game)} onCatch={() => { game.hideScene = false; }}><Hud g={game} resume={resumed} intro={intro} /></Boundary>}
      <Boundary name="FPS" {...(game ? boundaryProps(game) : {})}><FpsCounter g={game} /></Boundary>
      {(!ready || !game || !shown || (intro && !covered)) && !err && <Loading prog={prog} text={ready ? _t('Создаём мир…') : _t('Начинаем приключение…')} />}
      {intro && game && shown && !err && <IntroCutscene onCovered={() => setCovered(true)} onDone={() => { game.tut?.start(); setIntroDone(true); }} />}
      {err && <pre className="absolute inset-0 z-[100] bg-black text-red-300 p-6 text-xs overflow-auto">{err}</pre>}
    </div>
  );
}
