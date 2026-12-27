import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng } from './util';

/* =====================================================================
   ДОЩАТЫЙ НАСТИЛ ДВОРИКА ГРАДНИЦЫ

   В модели градницы (grad.glb) слева от дома — огороженный дворик. Его пол в текстуре модели закрыт красным узорчатым ковром.
   Ковёр «запечён» в атлас вместе с остальной отделкой, поэтому вместо перерисовки текстуры мы кладём на пол настоящие
   деревянные доски (отдельный меш): настил переживёт любую пересборку модели (tools/window-glass/detect.mjs), а ковёр под ним просто не виден.

   • Доски лежат поперёк дворика (вдоль оси X), с тёмными щелями между ними; часть досок «стыкуется» посередине — как у настоящего настила.
   • У каждой доски свой оттенок и своё смещение рисунка древесины. Рисунок — маленькая процедурная текстура; перекраска дерева зданий
     (woodTint.ts) и снег (fx.ts → applySnow) подхватывают её так же, как остальные материалы GLB-здания (buildings.ts → patchGlbMaterial).
   • Координаты — в системе самой модели grad.glb (до масштабирования здания): пол дворика — y ≈ −0.59, x от −0.92 (ограда) до −0.49 (стена дома), z от −0.50 до 0.50.
     Если модель градницы заменят — поменяйте числа DECK ниже («ковёр дворика» — это грани, смотрящие вверх, с y ≈ −0.59 и x < −0.5).
   • Настил сам тень не отбрасывает (userData.noCast — см. makeBuildingModel), но получает её от стен и ограды.
   ===================================================================== */

/** где лежит настил: границы по X и Z, уровень пола (верх ковра) и толщина досок — в единицах модели grad.glb */
const DECK = { x0: -0.922, x1: -0.492, z0: -0.498, z1: 0.5, floor: -0.59, thick: 0.014, lift: 0.004 };
/** число досок поперёк дворика и ширина щели между ними */
const BOARDS = 18, GAP = 0.004;

let grain: THREE.CanvasTexture | null = null;
/** Рисунок древесины: горизонтальные волокна, сучки и тонкие тёмные прожилки; повторяется по обеим осям. */
function grainTex(): THREE.CanvasTexture {
  if (grain) return grain;
  const R = rng(4242), S = 128;
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d')!;
  c.fillStyle = '#b98b58'; c.fillRect(0, 0, S, S);
  // широкие полосы разного тона (годовые слои)
  for (let y = 0; y < S; y += 4) {
    const l = 46 + R() * 14;
    c.fillStyle = `hsl(${27 + R() * 6},${44 + R() * 10}%,${l}%)`; c.fillRect(0, y, S, 4);
  }
  // тонкие тёмные волокна по длине доски
  for (let i = 0; i < 70; i++) {
    const y = Math.floor(R() * S), x = R() * S, len = 20 + R() * 70;
    c.fillStyle = `rgba(52,28,10,${0.16 + R() * 0.22})`; c.fillRect(x, y, len, 1);
    if (x + len > S) c.fillRect(0, y, x + len - S, 1); // шов тайла: волокно продолжается с другой стороны
  }
  // светлые блики вдоль волокон
  for (let i = 0; i < 26; i++) { const y = Math.floor(R() * S), x = R() * S; c.fillStyle = 'rgba(236,196,140,.20)'; c.fillRect(x, y, 14 + R() * 34, 1); }
  // пара сучков
  for (let i = 0; i < 2; i++) {
    const x = 14 + R() * (S - 28), y = 14 + R() * (S - 28);
    c.strokeStyle = 'rgba(58,30,12,.55)'; c.lineWidth = 1;
    for (let r = 2; r < 8; r += 2) { c.beginPath(); c.ellipse(x, y, r * 2.2, r, 0, 0, Math.PI * 2); c.stroke(); }
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return grain = t;
}

/** коробка [x0..x1]×[y0..y1]×[z0..z1] с плоской проекцией рисунка (u — вдоль X; v — поперёк доски), одним цветом на все вершины */
function box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, col: THREE.Color, uo: number, vo: number, vscale: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv, cl = new Float32Array(p.count * 3);
  const U = 1 / 0.43; // один повтор рисунка на всю длину доски (ширина дворика)
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), ny = Math.abs(n.getY(i)), nx = Math.abs(n.getX(i));
    let u: number, v: number;
    if (ny > 0.5) { u = x * U + uo; v = (z - z0) * vscale + vo; }          // верх и низ: рисунок вдоль доски
    else if (nx > 0.5) { u = z * U * 0.5 + uo; v = (y - y0) * vscale + vo; } // торцы
    else { u = x * U + uo; v = (y - y0) * vscale + vo; }                    // длинные боковые стороны
    uv.setXY(i, u, v);
    cl[i * 3] = col.r; cl[i * 3 + 1] = col.g; cl[i * 3 + 2] = col.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cl, 3));
  return g;
}

/** Меш настила для модели градницы (добавлять к сцене загруженного grad.glb, в её собственных координатах). */
export function makeYardDeck(): THREE.Mesh {
  const R = rng(777), parts: THREE.BufferGeometry[] = [];
  const { x0, x1, z0, z1, floor, thick, lift } = DECK;
  const top = floor + lift;
  // подложка: тёмное дерево во всю площадь — перекрывает ковёр и темнеет в щелях между досками
  parts.push(box(x0, x1, floor - 0.012, top, z0, z1, new THREE.Color(0.2, 0.14, 0.09), 0, 0, 4));
  const pitch = (z1 - z0) / BOARDS, w = pitch - GAP;
  for (let i = 0; i < BOARDS; i++) {
    const za = z0 + i * pitch + GAP / 2, zb = za + w;
    // у каждой доски свой оттенок: светлее / темнее, чуть теплее или холоднее
    const piece = (xa: number, xb: number) => {
      const m = 0.8 + R() * 0.3, warm = R();
      const col = new THREE.Color(m, m * (0.95 + warm * 0.06), m * (0.88 + warm * 0.12));
      // доски чуть разной толщины: настил не выглядит идеально ровным
      const th = thick * (0.9 + R() * 0.2);
      parts.push(box(xa, xb, top - 0.002, top - 0.002 + th, za, zb, col, R() * 4, R() * 4, 1 / w));
    };
    if (R() < 0.55) { // стык посередине: две доски встык
      const xj = x0 + (x1 - x0) * (0.3 + R() * 0.4);
      piece(x0, xj - GAP / 2); piece(xj + GAP / 2, x1);
    } else piece(x0, x1);
  }
  const geo = mergeGeometries(parts, false)!;
  parts.forEach(p => p.dispose());
  const mat = new THREE.MeshStandardMaterial({ name: 'YardDeck', map: grainTex(), vertexColors: true, roughness: 0.92, metalness: 0 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'yardDeck'; mesh.userData.noCast = true; mesh.userData.yardDeck = true;
  return mesh;
}
