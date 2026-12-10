import { lazy, Suspense, useState } from 'react';
import { MainMenu } from './ui/MainMenu';
import { Loading } from './ui/Loading';
import { LOAD_KEY, latestSaveId } from './game/saveStore';
import { startGameMusic } from './game/music';

/* Главное меню — отдельная лёгкая оболочка: пока оно открыто, грузятся только React, меню и menu-bg.
   Код игры (three.js, мир, интерфейс), портреты, иконки и GLB-модели подтягиваются после «Новая игра». */
const GameApp = lazy(() => import('./GameApp'));
const NEW_KEY = 'veles-new-game';

export default function App() {
  // «Новая игра» при уже идущей партии перезагружает страницу и помечает это в sessionStorage — тогда меню пропускаем
  // то же — после «Загрузить игру» из партии: сохранение лежит в sessionStorage (LOAD_KEY), его применит GameApp
  const [launched, setLaunched] = useState(() => { try { return sessionStorage.getItem(NEW_KEY) === '1' || sessionStorage.getItem(LOAD_KEY) !== null; } catch { return false; } });
  const launchNew = () => { try { sessionStorage.removeItem(LOAD_KEY); } catch { /* ignore */ } startGameMusic(); setLaunched(true); }; // загрузка началась: главная тема затихает, стартует OST
  const launchLoad = (id: string) => { try { sessionStorage.setItem(LOAD_KEY, id); } catch { /* ignore */ } startGameMusic(); setLaunched(true); };
  if (launched) {
    return (
      <div className="relative w-full h-full overflow-hidden bg-black">
        <Suspense fallback={<Loading text="Начинаем приключение…" />}><GameApp /></Suspense>
      </div>
    );
  }
  return (
    <div className="relative w-full h-full overflow-hidden bg-black">
      <div className="absolute inset-0 pointer-events-auto">
        <MainMenu started={false} onContinue={() => { const id = latestSaveId(); if (id) launchLoad(id); else launchNew(); }} onNew={launchNew} onLoad={launchLoad} />
      </div>
    </div>
  );
}
