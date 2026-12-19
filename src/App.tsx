import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { MainMenu } from './ui/MainMenu';
import { WorldMap } from './ui/WorldMap';
import { Loading } from './ui/Loading';
import { LOAD_KEY, latestSaveId, readMeta } from './game/saveStore';
import { SB_KEY, type SbMap } from './game/sandboxInfo';
import { hasMapProgress, SID_KEY, VIEW_KEY } from './game/mapState';
import { NEW_KEY, SKIP_TUT, prepareEnter, resetWorldProgress } from './game/enter';
import { startGameMusic, startMapMusic } from './game/music';
import { bootDone } from './boot';
import { imagesReady } from './game/imageWarmup';
import { fontsReady } from './fonts';
import { confirmDialog } from './ui/dialog';
import { Splash, consumeSplashFlag } from './ui/Splash';
import { _t } from './i18n';

/* Три экрана: главное меню → карта земель Велеса → игра (поселение).
   Меню и карта — лёгкие оболочки: пока они открыты, грузятся только React, меню, карта и её картинка.
   Код игры (three.js, мир, интерфейс), портреты, иконки и GLB-модели подтягиваются при входе в поселение или в обучение. */
/* МНОГО-ДЕРЕВЕНЬ: enter(sid) принимает только 's1' | 's2' — расширить вместе с Sid */
const GameApp = lazy(() => import('./GameApp'));
type View = 'menu' | 'map' | 'game';

export default function App() {
  // «Новая игра» при уже идущей партии перезагружает страницу и помечает это в sessionStorage — тогда меню пропускаем;
  // то же — после «Загрузить игру» из партии (сохранение лежит в sessionStorage, его применит GameApp).
  // Возврат из поселения на карту переключает экран без перезагрузки (VIEW_KEY остаётся только аварийным путём —
  // если страница всё-таки перезагрузилась, по нему восстанавливается, что нужно показать карту).
  const [boot] = useState(() => {
    let v: View = 'menu';
    try {
      if (sessionStorage.getItem(NEW_KEY) === '1' || sessionStorage.getItem(LOAD_KEY) !== null) v = 'game';
      else if (sessionStorage.getItem(VIEW_KEY) === 'map') { sessionStorage.removeItem(VIEW_KEY); if (hasMapProgress()) v = 'map'; }
    } catch { /* ignore */ }
    // заставка «The Game In Development» — только при обычном запуске в главное меню (не при «Новой игре» с перезагрузкой и не после смены языка)
    return { view: v, splash: v === 'menu' && consumeSplashFlag() };
  });
  const [view, setViewState] = useState<View>(boot.view);
  // show — чёрная заставка поверх; reveal — меню уже открыто, заставка гаснет; off — убрана
  const [splash, setSplash] = useState<'show' | 'reveal' | 'off'>(boot.splash ? 'show' : 'off');
  /* Единственная точка смены экрана. Раньше заставка «The Game In Development» решалась один раз при запуске (useState-инициализатор),
     а «Назад» с карты просто делал setView('menu') без перезагрузки страницы — и заставка больше не появлялась.
     Теперь при каждом входе в главное меню из другого экрана заставка запускается заново (Splash при этом монтируется с нуля). */
  const viewRef = useRef<View>(boot.view);
  const setView = useCallback((v: View) => {
    if (v === 'menu' && viewRef.current !== 'menu') setSplash('show');
    viewRef.current = v;
    setViewState(v);
  }, []);
  /* Карта земель звучит главной темой, а не OST поселения. Эффект держим здесь, в App,
     а не в WorldMap: экран меняется снаружи компонента (возврат из поселения и с карты в меню),
     и после смены тему нужно поднять заново — иначе карта открывается в тишине. */
  useEffect(() => { if (view === 'map') startMapMusic(); }, [view]);

  /* Возврат из поселения на карту приходит сюда, а не перезагрузкой страницы (см. game/nav.ts):
     карта и её картинки в этой странице уже загружены, а поселение на размонтировании
     освобождает память (Game.dispose). Заставку nav.ts показывает ДО переключения. */
  useEffect(() => {
    window.__velesGo = (v) => { setView(v); return true; };
    return () => { window.__velesGo = undefined; };
  }, [setView]);
  /* Первый нарисованный кадр — заставку из index.html (src/boot.ts) можно убирать.
     Но сначала ждём картинки интерфейса (фон меню, портреты, иконки зданий): их загрузка идёт
     с самого старта (main.tsx → imageWarmup.ts), и заставка прикрывает её, чтобы меню открылось
     сразу с фоном, а не проявлялось по частям. Ждём не дольше 6 с — при медленной сети картинки
     догрузятся уже на экране. Карту убирает сам WorldMap: у неё своя анимация проявления. */
  useEffect(() => {
    if (view === 'map') return;
    let on = true;
    // заставку снимаем, только когда готовы и картинки, и шрифты: меню сразу рисуется настоящими шрифтами, без «перескока»
    void Promise.all([imagesReady(), fontsReady()]).then(() => {
      if (!on) return;
      requestAnimationFrame(() => requestAnimationFrame(bootDone));
    });
    return () => { on = false; };
  }, [view]);

  const doNew = () => {
    resetWorldProgress();
    try { sessionStorage.removeItem(LOAD_KEY); sessionStorage.removeItem(SKIP_TUT); sessionStorage.removeItem(SID_KEY); } catch { /* ignore */ }
    startGameMusic(); setView('game'); // загрузка началась: главная тема затихает, стартует OST
  };
  const launchNew = () => {
    if (!hasMapProgress()) { doNew(); return; }
    // игровое окно вместо системного window.confirm
    void confirmDialog({
      title: _t('Новая игра'), danger: true, yes: _t('Начать заново'),
      text: _t('Карта земель и оба града (Первый Град и град у рощи) будут стёрты. Ручные сохранения останутся.'),
    }).then(ok => { if (ok) doNew(); });
  };
  const launchLoad = (id: string) => { try { sessionStorage.setItem(LOAD_KEY, id); } catch { /* ignore */ } startGameMusic(); setView('game'); };
  // песочница: карта выбрана — новая партия без сюжета, обучения и карты земель (прогресс сюжета не трогаем)
  const launchSandbox = (map: SbMap) => {
    try { sessionStorage.removeItem(LOAD_KEY); sessionStorage.removeItem(SKIP_TUT); sessionStorage.removeItem(SID_KEY); sessionStorage.setItem(NEW_KEY, '1'); sessionStorage.setItem(SKIP_TUT, '1'); sessionStorage.setItem(SB_KEY, map); } catch { /* ignore */ }
    startGameMusic(); setView('game');
  };
  const enter = (sid: 's1' | 's2') => { prepareEnter(sid); startGameMusic(); setView('game'); };
  // «Продолжить»: если игрок уже дошёл до карты — открываем её с последним прогрессом; иначе, как раньше, последнее сохранение
  const onContinue = () => {
    const last = latestSaveId();
    if (last && readMeta(last)?.sb) { launchLoad(last); return; } // последней играли в песочнице — продолжаем её
    if (hasMapProgress()) { setView('map'); return; }
    const id = last; if (id) launchLoad(id); else launchNew();
  };

  if (view === 'game') {
    return (
      <div className="relative w-full h-full overflow-hidden bg-black">
        <Suspense fallback={<Loading text={_t('Начинаем приключение…')} />}><GameApp /></Suspense>
      </div>
    );
  }
  if (view === 'map') {
    return (
      <div className="relative w-full h-full overflow-hidden bg-black">
        <WorldMap onBack={() => setView('menu')} onEnter={enter} />
      </div>
    );
  }
  return (
    <div className="relative w-full h-full overflow-hidden bg-black">
      {splash !== 'show' && (
        <div className="absolute inset-0 pointer-events-auto">
          <MainMenu started={false} onContinue={onContinue} onNew={launchNew} onLoad={launchLoad} onSandbox={launchSandbox} />
        </div>
      )}
      {splash !== 'off' && <Splash onReveal={() => setSplash('reveal')} onDone={() => setSplash('off')} />}
    </div>
  );
}
