import { useEffect, useRef } from 'react';
import { H, POINTS, W, type PlaceId } from './data';

/* Завеса тумана над неоткрытыми землями — на холсте, а не на CSS-маске.

   Раньше завеса была слоем размером с весь мир с маской из семи градиентов, а радиусы «просветов» анимировались переходом
   пользовательских свойств. Когда открывалось новое место, камера летела к нему с приближением ×2, и браузер на каждом шаге
   перерисовывал огромную маску в полном (масштабированном) разрешении: интерфейс мигал, плитки слоёв «сыпались» артефактами,
   на слабых видеокартах всё это превращалось в глитч.

   Теперь вся завеса — один холст 840×469 (туман мягкий, больше ему не нужно): тень, две дымки и «просветы» (destination-out).
   Видеокарта получает одну маленькую текстуру, а не перерасчёт маски на каждом кадре; в покое холст перерисовывается ~8 раз в секунду
   (дымка плывёт очень медленно), во время раскрытия места — на каждом кадре. */

const S = 0.6;                       // пикселей холста на единицу мира
const CW = Math.round(W * S), CH = Math.round(H * S);
const OPEN_MS = 3200;                // сколько расширяется просвет вокруг нового места
const IDS = Object.keys(POINTS) as PlaceId[];
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
// дымка: размер плитки (ед. мира), скорость (ед./с), направление, прозрачность, сдвиг по вертикали
const HAZE = [
  { tile: 640, speed: 640 / 160, dir: -1, alpha: 0.5, oy: 0 },
  { tile: 420, speed: 420 / 110, dir: 1, alpha: 0.36, oy: 0.45 * (H - 420) },
];

export function Veil({ radii, tiles, paused }: { radii: Record<PlaceId, number>; tiles: string[]; paused: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const radiiRef = useRef(radii); radiiRef.current = radii;
  const pausedRef = useRef(paused); pausedRef.current = paused;
  const imgs = useRef<(HTMLImageElement | null)[]>([null, null]);
  const dirty = useRef(true);
  const key = IDS.map(i => radii[i]).join(',');

  // плитки дымки: приходят по одной, в простое
  useEffect(() => {
    tiles.slice(0, 2).forEach((url, i) => {
      if (!url || imgs.current[i]?.dataset.src === url) return;
      const im = new Image(); im.dataset.src = url;
      im.onload = () => { imgs.current[i] = im; dirty.current = true; };
      im.src = url;
    });
  }, [tiles]);

  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const ctx = cv.getContext('2d'); if (!ctx) return;
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    const cur = { ...radiiRef.current } as Record<PlaceId, number>;   // что нарисовано сейчас (на старте — сразу итог, без анимации)
    let from = { ...cur }, to = { ...cur }, t0 = 0, anim = false;
    let haze = 0, lastDrawn = -1, raf = 0, last = performance.now();
    const pats: (CanvasPattern | null)[] = [null, null];
    const patOf = (i: number) => {
      const im = imgs.current[i]; if (!im) return null;
      if (!pats[i] || (pats[i] as unknown as { _im?: HTMLImageElement })._im !== im) {
        pats[i] = ctx.createPattern(im, 'repeat');
        if (pats[i]) (pats[i] as unknown as { _im?: HTMLImageElement })._im = im;
      }
      return pats[i];
    };

    const draw = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, CW, CH);
      const g = ctx.createLinearGradient(0, 0, 0, CH);
      g.addColorStop(0, 'rgba(8,19,31,.36)'); g.addColorStop(1, 'rgba(8,19,31,.5)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, CW, CH);
      HAZE.forEach((hz, i) => {
        const p = patOf(i), im = imgs.current[i]; if (!p || !im) return;
        const k = (hz.tile * S) / im.width;
        const shift = (haze * hz.speed) % hz.tile;
        const ox = (hz.dir < 0 ? -shift : shift - hz.tile) * S, oy = hz.oy * S;
        ctx.globalAlpha = hz.alpha; ctx.fillStyle = p;
        ctx.setTransform(k, 0, 0, k, ox, oy);
        ctx.fillRect(-ox / k, -oy / k, CW / k + 4, CH / k + 4);
      });
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'destination-out';
      const hole = (cx: number, cy: number, rx: number, ry: number) => {
        ctx.setTransform(S, 0, 0, S * (ry / rx), cx * S, cy * S);
        const g2 = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
        g2.addColorStop(0, 'rgba(0,0,0,1)'); g2.addColorStop(0.5, 'rgba(0,0,0,1)'); g2.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g2; ctx.fillRect(-rx, -rx, rx * 2, rx * 2); // в уже растянутой по Y системе координат — квадрат
      };
      hole(120, 400, 340, 580);                       // открытое море у берега — всегда чисто
      for (const id of IDS) if (cur[id] > 1) hole(POINTS[id].x, POINTS[id].y, cur[id], cur[id]);
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over';
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      if (document.hidden) return;
      // новые радиусы от родителя → запускаем раскрытие
      const want = radiiRef.current;
      if (!anim && IDS.some(i => Math.abs(want[i] - to[i]) > 0.5)) { from = { ...cur }; to = { ...want }; t0 = now; anim = true; }
      else if (anim && IDS.some(i => Math.abs(want[i] - to[i]) > 0.5)) { from = { ...cur }; to = { ...want }; t0 = now; }
      let need = dirty.current; dirty.current = false;
      if (anim) {
        const p = Math.min(1, (now - t0) / OPEN_MS), e = ease(p);
        for (const i of IDS) cur[i] = from[i] + (to[i] - from[i]) * e;
        if (p >= 1) { anim = false; for (const i of IDS) cur[i] = to[i]; }
        need = true;
      }
      if (!pausedRef.current) { haze += dt; if (haze - lastDrawn > 0.12 || lastDrawn < 0) need = true; }
      if (need) { lastDrawn = haze; draw(); }
    };
    draw();
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  return <canvas ref={ref} className="wm-veil" width={CW} height={CH} aria-hidden data-k={key} />;
}
