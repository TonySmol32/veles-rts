/* Процедурные текстуры карты: бесшовная дымка/дым и рябь воды рисуются один раз на холсте, дальше только двигаются через CSS. */
export const mod = (a: number, n: number) => ((a % n) + n) % n;
export const rand = (a: number, b: number) => a + Math.random() * (b - a);
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const sstep = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

const rng = (seed: number) => { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };
type Octave = { p: number; g: number[] };
const makeOcts = (seed: number, ps: number[]): Octave[] => { const r = rng(seed); return ps.map(p => ({ p, g: Array.from({ length: p * p }, r) })); };
/** бесшовный (периодический по 0..1) шум значений */
const noise = (o: Octave, u: number, v: number) => {
  const P = o.p, x = u * P, y = v * P, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const xa = mod(x0, P), xb = mod(x0 + 1, P), ya = mod(y0, P), yb = mod(y0 + 1, P);
  const a = o.g[ya * P + xa], b = o.g[ya * P + xb], c = o.g[yb * P + xa], d = o.g[yb * P + xb];
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
};
const fbm = (octs: Octave[], u: number, v: number, decay = 0.52) => {
  let n = 0, amp = 0.5, tot = 0;
  for (const o of octs) { n += noise(o, u, v) * amp; tot += amp; amp *= decay; }
  return n / tot;
};

const canvasOf = (size: number) => { const cv = document.createElement('canvas'); cv.width = cv.height = size; return cv; };

/** Клубящаяся дымка: искажённый шум + мягкая «светотень» (светлые верхушки, тёмные низы), чтобы дым выглядел объёмным. */
export function makeCloudTile(seed: number, light: [number, number, number], dark: [number, number, number], size = 256, density = 1): string {
  const octs = makeOcts(seed, [3, 6, 12, 24, 48]);
  const cv = canvasOf(size), ctx = cv.getContext('2d'); if (!ctx) return '';
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    const wx = fbm(octs, u + 0.37, v + 0.11) - 0.5, wy = fbm(octs, u + 0.71, v + 0.53) - 0.5;
    const n = fbm(octs, u + wx * 0.5, v + wy * 0.5);
    const a = Math.pow(sstep(0.4 - (density - 1) * 0.08, 0.74, n), 1.15) * 0.92;
    const sh = sstep(0.34, 0.82, fbm(octs, u * 2 + 0.2 + wx * 0.25, v * 2 + 0.4 + wy * 0.25));
    const k = 0.28 + 0.72 * sh, i = (y * size + x) * 4;
    img.data[i] = dark[0] + (light[0] - dark[0]) * k; img.data[i + 1] = dark[1] + (light[1] - dark[1]) * k; img.data[i + 2] = dark[2] + (light[2] - dark[2]) * k;
    img.data[i + 3] = Math.round(a * 255);
  }
  ctx.putImageData(img, 0, 0);
  return cv.toDataURL('image/png');
}

/** Рябь/блики воды: тонкие «изолинии» шума — похоже на каустику. */
export function makeRippleTile(seed: number, size = 256): string {
  const octs = makeOcts(seed, [5, 10, 20]);
  const cv = canvasOf(size), ctx = cv.getContext('2d'); if (!ctx) return '';
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const n = fbm(octs, x / size, y / size, 0.6), d = Math.abs(n - 0.5), a = Math.pow(Math.max(0, 1 - d / 0.02), 2), i = (y * size + x) * 4;
    img.data[i] = 205; img.data[i + 1] = 240; img.data[i + 2] = 255; img.data[i + 3] = Math.round(a * 200);
  }
  ctx.putImageData(img, 0, 0);
  return cv.toDataURL('image/png');
}

/** мягкий круглый спрайт для светляков, искр и клубов дыма */
export function makeSprite(rgb: [number, number, number], size = 64): HTMLCanvasElement {
  const cv = canvasOf(size), ctx = cv.getContext('2d')!; const [r, g, b] = rgb, h = size / 2;
  const gr = ctx.createRadialGradient(h, h, 0, h, h, h);
  gr.addColorStop(0, `rgba(${r},${g},${b},1)`); gr.addColorStop(0.22, `rgba(${r},${g},${b},.55)`); gr.addColorStop(0.55, `rgba(${r},${g},${b},.14)`); gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
  ctx.fillStyle = gr; ctx.fillRect(0, 0, size, size);
  return cv;
}

export const loadImg = (src: string) => new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });

/** точки, где в маске «что-то есть» (альфа выше порога): по ним расставляются блики воды, светляки и клубы дыма */
export function samplePoints(img: HTMLImageElement, W: number, H: number, minAlpha: number, step: number, take: number): [number, number][] {
  const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight;
  const cx = cv.getContext('2d', { willReadFrequently: true })!; cx.drawImage(img, 0, 0);
  const d = cx.getImageData(0, 0, cv.width, cv.height).data, all: [number, number][] = [];
  for (let y = 0; y < cv.height; y += step) for (let x = 0; x < cv.width; x += step) {
    if (d[(y * cv.width + x) * 4 + 3] > minAlpha) all.push([((x + Math.random() * step) / cv.width) * W, ((y + Math.random() * step) / cv.height) * H]);
  }
  const out: [number, number][] = [];
  for (let i = 0; i < take && all.length; i++) out.push(all[Math.floor(Math.random() * all.length)]);
  return out;
}
