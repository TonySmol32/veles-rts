import { lazy, Suspense, useState } from 'react';
import { MainMenu } from './ui/MainMenu';
import { Loading } from './ui/Loading';

/* Главное меню — отдельная лёгкая оболочка: пока оно открыто, грузятся только React, меню и menu-bg.
   Код игры (three.js, мир, интерфейс), портреты, иконки и GLB-модели подтягиваются после «Новая игра». */
const GameApp = lazy(() => import('./GameApp'));
const NEW_KEY = 'veles-new-game';

export default function App() {
  // «Новая игра» при уже идущей партии перезагружает страницу и помечает это в sessionStorage — тогда меню пропускаем
  const [launched, setLaunched] = useState(() => { try { return sessionStorage.getItem(NEW_KEY) === '1'; } catch { return false; } });
  if (launched) {
    return (
      <div className="relative w-full h-full overflow-hidden bg-black">
        <Suspense fallback={<Loading text="Загрузка игры…" />}><GameApp /></Suspense>
      </div>
    );
  }
  return (
    <div className="relative w-full h-full overflow-hidden bg-black">
      <div className="absolute inset-0 pointer-events-auto">
        <MainMenu started={false} onContinue={() => setLaunched(true)} onNew={() => setLaunched(true)} />
      </div>
    </div>
  );
}
