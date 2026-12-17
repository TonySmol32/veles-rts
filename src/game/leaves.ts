import * as THREE from 'three';
import { smooth } from './util';

/* =====================================================================
   Листва: текстуры листьев и сезонный цикл.

   • leafAtlas() — тайлящаяся текстура-«вырез» из сотен отдельных листочков. Каналы:
       R — яркость листа, G — «номер» листа (0.1…1: по нему листья осыпаются по одному), B — оттенок, A — форма листа.
     Крона лиственных рисуется через неё (см. trees.ts → leafCut): рваный силуэт, видны отдельные листья, а осенью они
     пропадают по одному — крона редеет, зимой остаются голые ветви.
   • litterTexture() — «ковёр» из опавших листьев под деревом (жёлтые, оранжевые, красные, бурые).
   • leafSprite() — листик для падающих листьев.
   • leafState() — сезонное состояние: сколько листвы на ветвях и сколько лежит на земле.
   ===================================================================== */

const hash = (n: number) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

/** Контур листа длиной L и шириной W вокруг (0,0), вытянут вдоль оси Y. */
function leafPath(c: CanvasRenderingContext2D, L: number, W: number) {
  c.beginPath();
  c.moveTo(0, -L / 2);
  c.bezierCurveTo(W * 0.75, -L * 0.28, W * 0.62, L * 0.2, 0, L / 2);
  c.bezierCurveTo(-W * 0.62, L * 0.2, -W * 0.75, -L * 0.28, 0, -L / 2);
  c.closePath();
}

let _atlas: THREE.CanvasTexture | null = null;
export function leafAtlas() {
  if (_atlas) return _atlas;
  const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d')!;
  for (let i = 0; i < 400; i++) {
    const x = hash(i * 3.1) * S, y = hash(i * 5.7 + 1) * S, a = hash(i * 7.3 + 2) * 6.283, L = 26 + hash(i * 11.1 + 3) * 22, W = L * (0.34 + hash(i * 13.7 + 4) * 0.14);
    const shade = Math.round(255 * (0.42 + hash(i * 17.9 + 5) * 0.58)), id = Math.round(255 * (0.12 + hash(i * 19.3 + 6) * 0.88)), tint = Math.round(255 * hash(i * 23.9 + 7));
    c.fillStyle = `rgb(${shade},${id},${tint})`;
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
      if (x + ox < -L || x + ox > S + L || y + oy < -L || y + oy > S + L) continue;
      c.save(); c.translate(x + ox, y + oy); c.rotate(a); leafPath(c, L, W); c.fill(); c.restore();
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return (_atlas = t);
}

// ковёр опавших листьев: в основном оранжевые и красные, немного жёлтых
const LITTER_COLORS = ['#d9701a', '#e0701a', '#c4381a', '#b4521a', '#c8421a', '#d4601a', '#e0b01e', '#9a3a16', '#a8301a', '#e8c446'];
let _litter: THREE.CanvasTexture | null = null;
export function litterTexture() {
  if (_litter) return _litter;
  const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d')!;
  for (let i = 0; i < 230; i++) {
    // плотнее к центру (под стволом), реже к краю
    const a = hash(i * 2.3) * 6.283, r = Math.pow(hash(i * 4.1 + 1), 0.7) * S * 0.46, x = S / 2 + Math.cos(a) * r, y = S / 2 + Math.sin(a) * r;
    const rot = hash(i * 6.7 + 2) * 6.283, L = 11 + hash(i * 8.9 + 3) * 10, W = L * 0.42;
    c.fillStyle = LITTER_COLORS[Math.floor(hash(i * 10.3 + 4) * LITTER_COLORS.length)];
    c.globalAlpha = 0.78 + hash(i * 12.7 + 5) * 0.22;
    c.save(); c.translate(x, y); c.rotate(rot); leafPath(c, L, W); c.fill(); c.restore();
  }
  c.globalAlpha = 1;
  // к краю подстилка растворяется
  c.globalCompositeOperation = 'destination-in';
  const m = c.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  m.addColorStop(0, 'rgba(0,0,0,1)'); m.addColorStop(0.7, 'rgba(0,0,0,0.9)'); m.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = m; c.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return (_litter = t);
}

let _sprite: THREE.CanvasTexture | null = null;
export function leafSprite() {
  if (_sprite) return _sprite;
  const S = 64, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d')!;
  c.translate(S / 2, S / 2); c.rotate(0.6);
  c.fillStyle = '#fff'; leafPath(c, S * 0.9, S * 0.4); c.fill();
  c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = 2; c.beginPath(); c.moveTo(0, -S * 0.4); c.lineTo(0, S * 0.4); c.stroke();
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  return (_sprite = t);
}
/** цвета падающих листьев */
// летящие листья: оранжевые и красные преобладают, жёлтых — немного
export const FALL_COLORS = [0xe3b21c, 0xe8c446, 0xdc7418, 0xd9731a, 0xe0661a, 0xc4381a, 0xd0401a, 0xb02e1a, 0xcc5018, 0xa04a18].map(h => new THREE.Color(h));

export interface LeafState {
  /** доля листвы на ветвях: 0 — голые ветви, 1 — полная крона */
  leaf: number;
  /** доля опавших листьев на земле (до учёта снега) */
  litter: number;
  /** интенсивность листопада 0…1 */
  fall: number;
}
/** seasonF — время в сезонах (0 = начало весны).
 *  Листва на лиственных деревьях есть ВСЕГДА, кроме зимы: весна и лето — полная крона (в самом начале игры — тоже),
 *  осенью крона окрашивается (см. autumnProgress) и только в самом конце осени листья опадают; зимой — голые ветви;
 *  с началом следующей весны листва быстро распускается. */
export function leafState(seasonF: number): LeafState {
  const a = Math.floor(seasonF) % 4, fr = seasonF - Math.floor(seasonF), year = Math.floor(seasonF / 4);
  if (a === 0) return { leaf: year === 0 ? 1 : smooth(0.0, 0.1, fr), litter: 0, fall: 0 };
  if (a === 1) return { leaf: 1, litter: 0, fall: 0 };
  if (a === 2) {
    const leaf = 1 - smooth(0.8, 0.99, fr);
    return { leaf, litter: smooth(0.84, 1.0, fr), fall: smooth(0.74, 0.86, fr) * (1 - smooth(0.95, 1.0, fr)) };
  }
  return { leaf: 0, litter: 1 - smooth(0.72, 1.0, fr), fall: 0 }; // под снегом; к концу зимы, когда снег тает, подстилка перегнивает
}

/** Как далеко зашла осень: 0 — крона зелёная, 1 — вся окрашена. Окраска начинается в самом конце лета и идёт почти всю осень. */
export function autumnProgress(seasonF: number): number {
  const a = Math.floor(seasonF) % 4, fr = seasonF - Math.floor(seasonF);
  return a === 1 ? Math.max(0, fr - 0.88) : a === 2 ? 0.12 + fr * 0.88 : a === 3 ? 1 : 0;
}
/** Осенние цвета (множители к зелёной раскраске кроны, линейный RGB): светло-жёлтый, золотой, оранжевый, красно-оранжевый, багряный, ярко-алый.
 *  Осень тёплая и мягкая (без «неоновых» красного и оранжевого): оранжевых и красных крон — подавляющее большинство, жёлтых (первые два цвета) — лишь немногие. */
const AUTUMN: [number, number, number][] = [[8.2, 4.6, 1.1], [8.6, 3.3, 1.0], [8.8, 2.5, 0.95], [8.6, 1.8, 0.9], [7.4, 1.15, 1.0], [9.0, 2.0, 0.85]];
/** Границы «жребия» u (он собирается из хэша и пятна рощи, т.е. сосредоточен около 0.5): ≈ 12 % жёлтых, ≈ 28 % оранжевых, ≈ 28 % красно-оранжевых, остальное — багряные и алые */
const AUTUMN_CUM = [0.19, 0.27, 0.45, 0.59, 0.73, 1.0];
/** Осенняя окраска дерева: u — «жребий» дерева 0..1 (одинаковый у соседей одной рощи примерно, но не у всех), p — autumnProgress. */
export function autumnTint(u: number, p: number, off: number, out: [number, number, number]) {
  let k = 0; while (k < AUTUMN_CUM.length - 1 && u > AUTUMN_CUM[k]) k++;
  const c = AUTUMN[k], m = smooth(off, off + 0.42, p); // у каждого дерева своё время начала — крона желтеет не разом
  out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
  return m;
}
