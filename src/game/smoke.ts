import * as THREE from 'three';

/* =====================================================================
   Текстуры частиц (дым, пыль, искры, свечение).
   Раньше частица была низкополигональным шариком (20 граней) — отсюда «ромбики» вместо дыма.
   Теперь это спрайт с мягкой «облачной» текстурой: несколько перекрывающихся радиальных градиентов
   со светлой верхней и серой нижней частью (клуб дыма имеет объём), края всегда плавно растворяются.
   Текстуры белые/серые — цвет и прозрачность задаёт материал спрайта.
   ===================================================================== */
export type PuffKind = 'smoke' | 'dust' | 'spark' | 'heal' | 'gold' | 'water';

const cache = new Map<string, THREE.CanvasTexture>();
const S = 128;

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function cloud(seed: number, blobs: number, spread: number, rmin: number, rmax: number) {
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d')!, r = mulberry(seed), h = S / 2;
  // тело клуба: мягкие пятна, нижние чуть темнее — объём без освещения
  for (let i = 0; i < blobs; i++) {
    const a = r() * 6.283, d = Math.sqrt(r()) * spread * h, x = h + Math.cos(a) * d, y = h + Math.sin(a) * d * 0.9;
    const rad = (rmin + r() * (rmax - rmin)) * h, shade = Math.round(255 - Math.max(0, (y - h) / h) * 58 - r() * 22);
    const g = c.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, `rgba(${shade},${shade},${shade},${0.2 + r() * 0.16})`); g.addColorStop(0.55, `rgba(${shade},${shade},${shade},${0.09 + r() * 0.06})`); g.addColorStop(1, `rgba(${shade},${shade},${shade},0)`);
    c.fillStyle = g; c.fillRect(0, 0, S, S);
  }
  // общая маска: к краю текстуры всё растворяется (спрайт никогда не показывает квадрат)
  c.globalCompositeOperation = 'destination-in';
  const m = c.createRadialGradient(h, h, 0, h, h, h);
  m.addColorStop(0, 'rgba(0,0,0,1)'); m.addColorStop(0.62, 'rgba(0,0,0,0.85)'); m.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = m; c.fillRect(0, 0, S, S);
  return cv;
}

function glow(core: number) {
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d')!, h = S / 2, g = c.createRadialGradient(h, h, 0, h, h, h);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(core, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  return cv;
}

/** Текстура частицы нужного вида (3 варианта «клуба» — чтобы дым не выглядел копией одного спрайта). */
export function puffTexture(kind: PuffKind, variant = 0): THREE.CanvasTexture {
  const v = ((variant % 3) + 3) % 3, key = (kind === 'smoke' || kind === 'dust') ? `${kind}${v}` : kind;
  let t = cache.get(key);
  if (!t) {
    const cv = kind === 'smoke' ? cloud(11 + v * 7, 15, 0.42, 0.2, 0.42)
      : kind === 'dust' ? cloud(31 + v * 5, 9, 0.5, 0.26, 0.48)
        : kind === 'spark' ? glow(0.18) : glow(0.32);
    t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true;
    cache.set(key, t);
  }
  return t;
}
