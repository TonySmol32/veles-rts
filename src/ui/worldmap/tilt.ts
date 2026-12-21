/* =====================================================================
   3D-наклон карты земель. Карта лежит на «сцене» (.wm-stage), сцена наклонена CSS-ом:
       родитель .wm-view { perspective: P }   +   сцена { transform: rotateX(a) }  (вокруг своего центра)
   Эти же формулы нужны в JS: чтобы перетаскивание «держало» точку карты под пальцем, чтобы зум шёл в точку курсора
   и чтобы значки и подписи, стоящие НАД картой (они не наклоняются, а «стоят» лицом к игроку), попадали ровно на свои места.
   Все координаты — от центра: u, v — на сцене (до наклона), x, y — на экране (после).
   ===================================================================== */

/** Куда попадает точка сцены (u, v) на экране; s — во сколько раз её увеличила перспектива (дальше — меньше, ближе — больше) */
export function project(u: number, v: number, a: number, P: number): { x: number; y: number; s: number } {
  const s = P / (P - v * Math.sin(a));
  return { x: u * s, y: v * Math.cos(a) * s, s };
}

/** Обратное: какая точка сцены лежит под экранной точкой (x, y). Для a = 0 это тождество. */
export function unproject(x: number, y: number, a: number, P: number): { u: number; v: number; s: number } {
  const v = (y * P) / (P * Math.cos(a) + y * Math.sin(a));
  const s = P / (P - v * Math.sin(a));
  return { u: x / s, v, s };
}

/** Во сколько раз сцена должна быть больше экрана (по ширине и по высоте), чтобы наклонённая карта закрывала весь экран:
 *  дальний (верхний) край после наклона сжимается, и без запаса над ним было бы видно пустоту. */
export function overscan(a: number, P: number, w: number, h: number): { ox: number; oy: number } {
  const hw = w / 2, hh = h / 2;
  let mu = hw, mv = hh;
  for (const y of [-hh, hh]) {
    const p = unproject(hw, y, a, P);
    mu = Math.max(mu, Math.abs(p.u)); mv = Math.max(mv, Math.abs(p.v));
  }
  return { ox: (2 * mu) / w + 0.02, oy: (2 * mv) / h + 0.02 };
}

/** Угол наклона по умолчанию (градусы): на узких экранах положе — иначе карта почти не видна */
export const TILT_DEG = 22;
export const TILT_DEG_NARROW = 15;
/** Сила перспективы: расстояние до «камеры» в высотах экрана (больше — спокойнее) */
export const PERSPECTIVE_K = 1.8;

export const TILT_KEY = 'veles-map3d';
export const readTilt = (): boolean => { try { return localStorage.getItem(TILT_KEY) !== '0'; } catch { return true; } };
export const writeTilt = (on: boolean): void => { try { localStorage.setItem(TILT_KEY, on ? '1' : '0'); } catch { /* ignore */ } };
