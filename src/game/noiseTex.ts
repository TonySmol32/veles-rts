import * as THREE from 'three';

/* =====================================================================
   ОБЩАЯ ТЕКСТУРА ШУМА (256×256, RGBA8, тайлится).

   Раньше облачные тени и «мазки кисти» считались в КАЖДОМ пикселе всех материалов сцены: по 8–16 хэш-вычислений value-noise на пиксель.
   Теперь шум запечён один раз в маленькую текстуру: тот же гладкий value-noise (сглаживание smoothstep), но пиксель платит
   одной-двумя выборками текстуры вместо десятков арифметических операций. Картинка та же — нагрузка на видеокарту заметно меньше.

   Каналы — независимые решётки value-noise, по 32 ячейки на тайл (8 текселей на ячейку):
     R, G — облака (две октавы; см. fog.ts), B, A — «мазки кисти» на текстурах зданий и юнитов (look.ts).
   Mip-уровни включены: на дальнем плане мелкий шум плавно усредняется, а не мерцает.
   ===================================================================== */
export const NOISE_CELLS = 32;
const SIZE = 256, PER = SIZE / NOISE_CELLS;

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function make() {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let ch = 0; ch < 4; ch++) {
    const rnd = mulberry(1013 + ch * 7919), lat = new Float32Array(NOISE_CELLS * NOISE_CELLS);
    for (let i = 0; i < lat.length; i++) lat[i] = rnd();
    const L = (x: number, y: number) => lat[(y % NOISE_CELLS) * NOISE_CELLS + (x % NOISE_CELLS)];
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      // тексель (x, y) хранит значение шума в узле решётки (x / PER, y / PER); билинейный фильтр между текселями гладко продолжает кривую
      const gx = x / PER, gy = y / PER, ix = Math.floor(gx), iy = Math.floor(gy);
      let fx = gx - ix, fy = gy - iy; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
      const a = L(ix, iy), b = L(ix + 1, iy), c = L(ix, iy + 1), d = L(ix + 1, iy + 1);
      const v = (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
      data[(y * SIZE + x) * 4 + ch] = Math.round(v * 255);
    }
  }
  const t = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 1; t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Общая текстура шума. В шейдерах: uNoiseT; координата = (мировая координата × частота) / NOISE_CELLS. */
export const noiseTex = make();
