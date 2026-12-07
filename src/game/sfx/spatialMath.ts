/* =====================================================================
   МАТЕМАТИКА 3D-ЗВУКА (чистые функции, без Web Audio — поэтому проверяется тестом tools/sfx/spatial-test.mjs)

   Слушатель — КАМЕРА (как в RTS: Northgard, Age of Empires). Положение и ориентация берутся прямо из camera.matrixWorld:
     right (колонка 0) · up (колонка 1) · back (колонка 2, камера смотрит в −back) · position (колонка 3).
   Любой источник переводится в систему координат камеры:
     cx > 0 — правее центра экрана, cx < 0 — левее
     cy > 0 — выше центра экрана (по взгляду камеры), cy < 0 — ниже
     cz < 0 — впереди камеры (в кадре), cz > 0 — позади неё
   Эти же оси совпадают с осями Web Audio (слушатель по умолчанию: +X вправо, +Y вверх, −Z вперёд), так что направление
   можно отдавать PannerNode как есть. Поворот камеры (Q/E, средняя кнопка), наклон, подъём/спуск (зум) и сдвиг по карте
   меняют ТРИ вещи одновременно — и никаких «особых случаев» для них не нужно:
     1) направление (лево/право, верх/низ экрана) — через cx, cy, cz;
     2) расстояние до камеры — громкость, «воздух» (срез верхов) и доля эха;
     3) небольшая задержка по расстоянию.
   ===================================================================== */

/** положение и оси слушателя (камеры) в мире */
export interface Pose {
  x: number; y: number; z: number;
  rx: number; ry: number; rz: number;   // right
  ux: number; uy: number; uz: number;   // up
  bx: number; by: number; bz: number;   // back (−forward)
}

export const newPose = (): Pose => ({ x: 0, y: 30, z: 0, rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0, bx: 0, by: 0, bz: 1 });

/** заполняет Pose из матрицы Object3D.matrixWorld.elements (колонки: right, up, back, position) */
export function poseFromMatrix(P: Pose, m: ArrayLike<number>) {
  P.rx = m[0]; P.ry = m[1]; P.rz = m[2];
  P.ux = m[4]; P.uy = m[5]; P.uz = m[6];
  P.bx = m[8]; P.by = m[9]; P.bz = m[10];
  P.x = m[12]; P.y = m[13]; P.z = m[14];
}

/* ---------- параметры модели (всё в мировых единицах игры: камера отъезжает на 17…95 от точки обзора) ---------- */
/** до этого расстояния звук не становится громче (самый близкий зум камеры ≈ 17) */
export const D_REF = 20;
/** крутизна спада: 1 = −6 дБ на удвоение расстояния; чуть круче — в RTS это читается лучше */
export const ROLLOFF = 1.25;
/** за этим расстоянием (с учётом range) звук не слышен совсем */
export const D_MAX = 230;
/** насколько «растягиваем» угол по экрану: край экрана (≈ ±34°) → ≈ ±68°, иначе в стерео разницы почти не слышно */
export const AZ_GAIN = 2.0, AZ_MAX = 86 * Math.PI / 180;
/** то же для высоты на экране (верх кадра ≈ +21° → ≈ +46°) */
export const EL_GAIN = 2.2, EL_MAX = 55 * Math.PI / 180;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** мягкое ограничение с сохранением знака: почти линейно у нуля (наклон k), плавно упирается в max */
const soft = (a: number, k: number, max: number) => max * Math.tanh((a * k) / max);

export interface Spat {
  /** расстояние от камеры */
  d: number;
  /** громкость по расстоянию 0…1 */
  att: number;
  /** положение источника в системе камеры (мировые единицы) */
  cx: number; cy: number; cz: number;
  /** реальный угол: вправо от центра экрана (рад, +вправо) и вверх (рад, +вверх) */
  az: number; el: number;
  /** направление для PannerNode (единичный вектор: +x вправо, +y вверх, −z вперёд), с растяжением углов */
  px: number; py: number; pz: number;
  /** −1…+1: насколько звук сдвинут влево/вправо (для лёгкой подстраховки на колонках) */
  lat: number;
  /** срез верхов, Гц (воздух съедает высокие частоты) */
  lp: number;
  /** доля эха 0…1 */
  wet: number;
  /** задержка, сек */
  delay: number;
}

export interface SpatialOpts {
  /** во сколько раз звук слышен дальше обычного (рог, вой — 2…3; пчёлы — 0.5) */
  range?: number;
  /** 0…1: звук, вызванный самим игроком (клик по зданию) — не тише этого уровня */
  near?: number;
  /** своя кривая [полная громкость, тишина] в ед. расстояния */
  fall?: [number, number];
}

/** все расчёты положения звука относительно камеры; null — звук слишком далёк и не слышен */
export function spatialize(P: Pose, x: number, y: number, z: number, o: SpatialOpts = {}): Spat | null {
  const range = o.range ?? 1, near = o.near ?? 0, fall = o.fall;
  const dx = x - P.x, dy = y - P.y, dz = z - P.z;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const de = d / range; // «эффективное» расстояние: у громких звуков (range > 1) мир как будто меньше

  let att = fall
    ? Math.pow(clamp01((fall[1] - d) / (fall[1] - fall[0])), 2)
    : Math.pow(D_REF / Math.max(de, D_REF), ROLLOFF) * (1 - smooth(D_MAX * 0.6, D_MAX, de));
  if (att < (fall ? 0.01 : 0.02) && !near) return null;
  if (near) att = Math.max(att, near);

  // в систему координат камеры
  const cx = dx * P.rx + dy * P.ry + dz * P.rz;
  const cy = dx * P.ux + dy * P.uy + dz * P.uz;
  const cz = dx * P.bx + dy * P.by + dz * P.bz;

  const hz = Math.hypot(cx, cz) || 1e-6;
  const az = Math.atan2(cx, -cz);                 // 0 — прямо по взгляду, + вправо
  const el = Math.atan2(cy, hz);                  // 0 — на уровне взгляда, + вверх
  // боковой угол без учёта «спереди/сзади»: источник за камерой остаётся с той же стороны
  const theta = Math.atan2(cx, Math.abs(cz));
  const k = near ? AZ_GAIN * 0.65 : AZ_GAIN;      // звук клика игрока — мягче, чтобы не «приклеивать» его к краю
  const thetaP = soft(theta, k, AZ_MAX);
  const elP = soft(el, near ? EL_GAIN * 0.65 : EL_GAIN, EL_MAX);
  const front = cz <= 0;
  const azP = front ? thetaP : (thetaP < 0 ? -1 : 1) * (Math.PI - Math.abs(thetaP));
  const ce = Math.cos(elP);
  const px = Math.sin(azP) * ce, py = Math.sin(elP), pz = -Math.cos(azP) * ce;

  const kk0 = clamp01((de - 12) / 150);           // «дальность» 0…1
  const kk = near ? Math.min(kk0, 0.2) : kk0;
  const lp = 18000 * Math.pow(900 / 18000, Math.pow(kk, 0.7));
  return { d, att, cx, cy, cz, az, el, px, py, pz, lat: Math.sin(azP), lp, wet: 0.07 + 0.42 * kk, delay: Math.min(0.06, d / 1500) };
}
