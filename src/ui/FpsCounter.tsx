import { useEffect, useRef, useSyncExternalStore } from 'react';
import { settings, onSettings } from '../game/settings';
import type { Game } from '../game/game';
import { _t } from '../i18n';

/* ВРЕМЕННО: счётчик FPS для проверки производительности.
   Как убрать: удалить этот файл и строку <FpsCounter g={game} /> в GameApp.tsx — больше ничего трогать не нужно.
   Считает кадры браузера (requestAnimationFrame), а не только кадры игры, поэтому показывает то, что видит игрок.
   Строка: FPS · среднее время кадра · худший кадр за полсекунды · draw-call'ы · треугольники (в тысячах) · плотность пикселей (динамическое разрешение). */
export function FpsCounter({ g }: { g: Game | null }) {
  const on = useSyncExternalStore(onSettings, () => settings.showFps); // включается в «Настройках» (внизу), по умолчанию выключен
  if (!on) return null;
  return <FpsView g={g} />;
}
function FpsView({ g }: { g: Game | null }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0, last = performance.now(), t0 = last, frames = 0, acc = 0, worst = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = now - last; last = now; frames++; acc += dt; if (dt > worst) worst = dt;
      if (now - t0 < 500) return;
      const fps = (frames * 1000) / acc, el = ref.current;
      if (el) {
        const col = fps >= 55 ? '#7dff9a' : fps >= 40 ? '#ffd25a' : '#ff6a5a';
        const inf = g?.renderer.info.render;
        const paused = !g || g.hideScene;
        el.innerHTML = `<b style="color:${col};font-size:13px">${fps.toFixed(0)} FPS</b>`
          + _t('<span> · {0} мс</span><span style="opacity:.7"> · макс {1}</span>', (acc / frames).toFixed(1), worst.toFixed(0))
          + (paused || !inf ? _t('<span style="opacity:.6"> · меню</span>') : `<span style="opacity:.7"> · ${inf.calls} dc · ${(inf.triangles / 1000).toFixed(0)}k △ · ×${g!.renderer.getPixelRatio().toFixed(2)}</span>`);
      }
      frames = 0; acc = 0; worst = 0; t0 = now;
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [g]);
  return <div ref={ref} className="pointer-events-none fixed left-2 top-[58px] z-[200] rounded-md bg-black/60 px-2 py-0.5 font-mono text-[11px] leading-5 text-slate-200 tabular-nums whitespace-nowrap" style={{ textShadow: '0 1px 2px #000' }}>— FPS</div>;
}
