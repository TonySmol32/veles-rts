import * as THREE from 'three';
import { smooth, rng } from './util';

/* =====================================================================
   Листва: текстуры листьев и сезонный цикл.

   • leafAtlas() — атлас 1024² на 6 вариантов (2 «купола» + 4 «веера», см. LEAF_CELLS): крупные листья-мазки в три слоя —
     холодная тёмная глубина, середина и светлые листья с тёплыми кончиками; край у каждого листа мягкий. Каналы:
       R — яркость листа, G — «номер» листа (0.12…1: по нему листья осыпаются по одному), B — оттенок (0 холодный … 1 тёплый), A — форма листа.
     Крона лиственных — «листовые кластеры» с настоящими UV в этом атласе (stylize.ts → addCluster, trees.ts → leafCut): рваный силуэт,
     видны отдельные листья, а осенью они пропадают по одному — крона редеет, зимой остаются голые ветви.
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

/* ---------- атлас листвы 1024² ----------
   6 вариантов в одной текстуре (раскладку читают treegen.ts и stylize.ts через LEAF_CELLS / cellUV):
     • 2 «купола» 512² — плотная листва-мазки, листья растут от центра диска к краю (дальше UV купола — азимутальная проекция);
     • 4 «веера» 256×512 — ветка с листьями от основания (внизу) вверх, для карточек.
   Каналы: R — яркость листа, G — «номер» листа (0.12…1: по нему листья осыпаются по одному), B — оттенок
   (0 — холодная глубина, 1 — тёплый кончик), A — форма листа с мягким краем (≈3 px). */
export const ATLAS_SIZE = 1024;
export interface LeafCell { x: number; y: number; w: number; h: number; kind: 'dome' | 'fan' }
export const LEAF_CELLS: LeafCell[] = [
  { x: 0, y: 0, w: 512, h: 512, kind: 'dome' },
  { x: 512, y: 0, w: 512, h: 512, kind: 'dome' },
  { x: 0, y: 512, w: 256, h: 512, kind: 'fan' },
  { x: 256, y: 512, w: 256, h: 512, kind: 'fan' },
  { x: 512, y: 512, w: 256, h: 512, kind: 'fan' },
  { x: 768, y: 512, w: 256, h: 512, kind: 'fan' },
];
export const DOME_CELLS = [0, 1];
export const FAN_CELLS = [2, 3, 4, 5];
/** UV ячейки [u0, v0, u1, v1]; v растёт по строкам вниз (текстура не переворачивается). */
export function cellUV(i: number): [number, number, number, number] {
  const c = LEAF_CELLS[i], S = ATLAS_SIZE;
  return [c.x / S, c.y / S, (c.x + c.w) / S, (c.y + c.h) / S];
}

const sstep01 = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function paintAtlas(): Uint8Array {
  const S = ATLAS_SIZE, px = new Uint8Array(S * S * 4);
  // фон: нейтральные данные с нулевой прозрачностью — края и мип-уровни не «чернеют»
  for (let i = 0; i < S * S; i++) { px[i * 4] = 140; px[i * 4 + 1] = 128; px[i * 4 + 2] = 100; px[i * 4 + 3] = 0; }
  const rnd = rng(90211);
  const R = (a: number, b: number) => a + (b - a) * rnd();

  /** Один лист-мазок. Прямая (не премультиплицированная) альфа: на краю цвет листа остаётся полным. */
  const leaf = (c: LeafCell, cx: number, cy: number, ang: number, L: number, Wd: number, b0: number, t0: number, id: number, curve: number) => {
    const ca = Math.cos(ang), sa = Math.sin(ang), rad = Math.hypot(L * 0.5, Wd * 0.6) + 4;
    const xa = Math.max(c.x + 3, Math.floor(cx - rad)), xb = Math.min(c.x + c.w - 3, Math.ceil(cx + rad));
    const ya = Math.max(c.y + 3, Math.floor(cy - rad)), yb = Math.min(c.y + c.h - 3, Math.ceil(cy + rad));
    const idb = Math.round(255 * id);
    for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      const al = dx * ca + dy * sa; let ac = -dx * sa + dy * ca;
      const t = al / L + 0.5; if (t < 0 || t > 1) continue;
      ac += curve * L * t * t * 0.5; // лёгкий изгиб листа
      const prof = Math.pow(Math.sin(Math.PI * Math.pow(t, 0.68)), 0.78) * (1 - 0.35 * Math.pow(t, 5));
      const hw = Wd * 0.5 * prof, d = hw - Math.abs(ac);
      if (d < -0.8) continue;
      const a = sstep01(-0.8, 2.6, d); if (a <= 0) continue;
      const edge = sstep01(0, 6, d), sd = Math.max(-1, Math.min(1, ac / (hw + 0.5)));
      const rib = 1 - 0.24 * Math.exp(-(ac * ac) / 2.2) * (1 - t * 0.55); // тёмная средняя жилка
      const br = b0 * (0.72 + 0.36 * t) * (1 + 0.15 * sd) * rib * (0.78 + 0.22 * edge);
      const warm = Math.min(1, Math.max(0, t0 + 0.6 * sstep01(0.5, 1, t) + 0.28 * (1 - edge) * t));
      const o = (y * S + x) * 4, A0 = px[o + 3] / 255, A1 = a + A0 * (1 - a), k = a / A1;
      px[o] += (Math.min(255, Math.max(0, br * 255)) - px[o]) * k;
      px[o + 1] += (idb - px[o + 1]) * k;
      px[o + 2] += (warm * 255 - px[o + 2]) * k;
      px[o + 3] = A1 * 255;
    }
  };
  const cov = (x: number, y: number) => px[(Math.floor(y) * S + Math.floor(x)) * 4 + 3] > 128;

  // ---- «купола»: три слоя мазков (глубина → середина → свет), листья смотрят от центра к краю ----
  for (const ci of DOME_CELLS) {
    const c = LEAF_CELLS[ci], mx = c.x + c.w / 2, my = c.y + c.h / 2, RR = c.w * 0.5;
    const layers: { sp: number; p: number; b: [number, number]; t: [number, number]; L: [number, number] }[] = [
      // листья средние (между «лопухами» старого атласа и слишком мелкими: издалека мелкая фактура даёт рваный силуэт и мерцание)
      { sp: 50, p: 0.86, b: [0.28, 0.5], t: [0, 0.1], L: [78, 118] },      // тёмная глубина
      { sp: 56, p: 0.74, b: [0.5, 0.76], t: [0.06, 0.3], L: [72, 108] },    // середина
      { sp: 62, p: 0.62, b: [0.66, 1.0], t: [0.24, 0.66], L: [64, 96] },    // свет, чуть более тёплые кончики
    ];
    for (const ly of layers) for (let gy = c.y; gy < c.y + c.h; gy += ly.sp) for (let gx = c.x; gx < c.x + c.w; gx += ly.sp) {
      if (rnd() > ly.p) continue;
      const x = gx + R(0, ly.sp), y = gy + R(0, ly.sp), r = Math.hypot(x - mx, y - my); if (r > RR * 1.02) continue;
      if (rnd() < sstep01(RR * 0.62, RR * 1.0, r) * 0.28) continue; // к кромке купола листья лишь слегка редеют: подол из отдельных листьев, но без «лохмотьев»
      const L = R(ly.L[0], ly.L[1]);
      leaf(c, x, y, Math.atan2(y - my, x - mx) + R(-0.85, 0.85) + (r < 14 ? R(-3, 3) : 0), L, L * R(0.4, 0.56), R(ly.b[0], ly.b[1]), R(ly.t[0], ly.t[1]), R(0.12, 1), R(-0.3, 0.3));
    }
    // добиваем до ≈ 86 % покрытия диска: просветы остаются, но мелкие и рваные
    for (let pass = 0; pass < 4; pass++) {
      let tot = 0, hit = 0; const holes: [number, number][] = [];
      for (let y = c.y; y < c.y + c.h; y += 4) for (let x = c.x; x < c.x + c.w; x += 4) {
        if (Math.hypot(x - mx, y - my) > RR * 0.7) continue; // покрытие добиваем только в основной части диска — кромка остаётся рваной
        tot++; if (cov(x, y)) hit++; else holes.push([x, y]);
      }
      if (hit / tot >= 0.92) break;
      for (let i = holes.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = holes[i]; holes[i] = holes[j]; holes[j] = t; }
      const need = Math.ceil((0.92 - hit / tot) * tot * 0.9);
      for (let k = 0, n = 0; k < holes.length && n < need * 0.7; k++) {
        const [x, y] = holes[k]; if (cov(x, y)) continue;
        const L = R(58, 88);
        leaf(c, x, y, Math.atan2(y - my, x - mx) + R(-0.9, 0.9), L, L * R(0.44, 0.58), R(0.4, 0.8), R(0.1, 0.4), R(0.12, 1), R(-0.25, 0.25)); n++;
      }
    }
  }

  // ---- «веера»: три побега из одной точки внизу, на каждом пары листьев; кончики тёплые, основание холодное ----
  for (let k = 0; k < FAN_CELLS.length; k++) {
    const c = LEAF_CELLS[FAN_CELLS[k]], bx = c.x + c.w / 2 + R(-8, 8), by = c.y + c.h - 10;
    const stems = k % 2 === 0 ? 3 : 4, big = 1 + 0.12 * (k - 1.5);
    const order: number[] = []; for (let i = 0; i < stems; i++) order.push(i);
    order.sort((a, b) => Math.abs(b - (stems - 1) / 2) - Math.abs(a - (stems - 1) / 2)); // сначала боковые (глубже), центральный — поверх
    for (const si of order) {
      const f = si / (stems - 1) - 0.5;
      const sang = -Math.PI / 2 + f * R(1.0, 1.3) + R(-0.08, 0.08), len = (si === order[order.length - 1] || Math.abs(f) < 0.2 ? R(360, 440) : R(280, 350)), curve = R(-0.12, 0.12);
      const nP = Math.round(R(6, 8)); // пары листьев на побеге (листья крупнее, чем были, — побег читается цельной веткой)
      // сам побег — тонкий тёмный «лист-стебель»
      leaf(c, bx + Math.cos(sang) * len * 0.5, by + Math.sin(sang) * len * 0.5, sang, len, R(4, 6), 0.28, 0.0, 0.5, curve * 0.5);
      for (let p = 0; p < nP; p++) {
        const s = 0.16 + (p / (nP - 1)) * 0.74, ex = bx + Math.cos(sang) * len * s, ey = by + Math.sin(sang) * len * s;
        for (const side of [-1, 1]) {
          const L = R(96, 150) * (1 - 0.34 * s) * big, a = sang + side * R(0.5, 1.0);
          leaf(c, ex + Math.cos(a) * L * 0.46, ey + Math.sin(a) * L * 0.46, a, L, L * R(0.4, 0.56), R(0.42, 0.95) * (0.8 + 0.3 * s), R(0, 0.3) + 0.22 * s, R(0.12, 1), side * R(0.05, 0.25));
        }
      }
      const L = R(100, 134) * big;
      leaf(c, bx + Math.cos(sang) * (len + L * 0.35), by + Math.sin(sang) * (len + L * 0.35), sang + R(-0.15, 0.15), L, L * R(0.42, 0.54), R(0.7, 1.0), R(0.4, 0.8), R(0.12, 1), R(-0.12, 0.12));
    }
  }
  return px;
}

let _atlas: THREE.DataTexture | null = null;
export function leafAtlas() {
  if (_atlas) return _atlas;
  const t = new THREE.DataTexture(paintAtlas(), ATLAS_SIZE, ATLAS_SIZE, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.anisotropy = 4; t.generateMipmaps = true;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true;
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
