/* =====================================================================
   ОФЛАЙН-СБОРКА МАСОК ОКОН  (node tools/build-window-masks.mjs [имя ...])

   Раньше маска окон угадывалась в браузере при каждой загрузке — по цвету пикселей атласа
   (синеватые пятна) и ещё «расширялась» на соседние тёмные пиксели. Отсюда свет на крышах,
   коньках и горизонтальных гранях, а также лишняя работа процессора при загрузке.

   Теперь маска — обычный файл public/models/<имя>.win.webp (серая картинка в UV-развёртке
   атласа: белое — светится, чёрное — нет). Игра её только загружает и ничего не угадывает.
   Файл можно открыть и подправить вручную в любом редакторе — игра подхватит правку.

   Как маска строится (один раз, здесь):
     1. каждый треугольник модели растеризуется в UV-пространство, и каждому тексель-пикселю атласа
        ставится в соответствие ориентация грани: стена (|n.y| < WALL_NY) или «не стена»
        (крыша, конёк, карниз, ступени, пол);
     2. кандидаты в стёкла — тёмно-синие пятна атласа, но ТОЛЬКО на стенах (и только там,
        где текселя не делятся со «не стенами»);
     3. кандидаты группируются в связные пятна; отбрасываются пылинки, слишком крупные пятна
        (тени, тёмные доски) и пятна неоконной формы (длинные полосы, «кляксы»);
     4. маска НЕ расширяется на соседние пиксели — только лёгкое растушевание по краю самого стекла.

   Зависимости (не входят в игру): @gltf-transform/core, @gltf-transform/extensions, meshoptimizer, sharp.
   Для проверки глазами рядом кладётся tools/out/<имя>.debug.png (атлас: красное — окна, синее — «не стены»).
   ===================================================================== */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODELS = path.join(root, 'public/models'), OUT = path.join(root, 'tools/out');
const S = 1024;               // разрешение маски
const WALL_NY = 0.32;         // грань считается стеной, если |n.y| меньше
const MIN_AREA = 22;          // меньше (в пикселях маски) — пылинка
const MAX_AREA = 1500;         // больше — это не окно (крупные тёмно-синие участки атласа — тени и доски, а не стёкла)
const MIN_FILL = 0.5;         // доля заполнения габаритного прямоугольника пятна
const MAX_ASPECT = 4.2;       // допустимое отношение сторон пятна

/** Лёгкое гауссово растушевание (σ≈0.8, ядро 1-4-6-4-1/16 по строкам и столбцам) одноканального буфера S×S. */
function blur1(src, n) {
  if (src.length !== n * n) throw new Error(`blur1: ожидался буфер ${n * n} байт, получено ${src.length}`);
  const k = [1, 4, 6, 4, 1], tmp = new Float32Array(n * n), out = Buffer.alloc(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let s = 0; for (let i = -2; i <= 2; i++) { const xx = x + i; if (xx >= 0 && xx < n) s += src[y * n + xx] * k[i + 2]; }
    tmp[y * n + x] = s / 16;
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let s = 0; for (let i = -2; i <= 2; i++) { const yy = y + i; if (yy >= 0 && yy < n) s += tmp[yy * n + x] * k[i + 2]; }
    out[y * n + x] = Math.round(s / 16);
  }
  return out;
}

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
fs.mkdirSync(OUT, { recursive: true });

const want = process.argv.slice(2);
const files = fs.readdirSync(MODELS).filter(f => f.endsWith('.glb') && !f.startsWith('krestyan') && (!want.length || want.includes(f.replace('.glb', ''))));

for (const f of files) {
  const name = f.replace('.glb', '');
  const doc = await io.read(path.join(MODELS, f));
  const wall = new Uint8Array(S * S), other = new Uint8Array(S * S);
  let atlas = null;

  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh(); if (!mesh) continue;
    const M = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      const mat = prim.getMaterial(), tex = mat?.getBaseColorTexture();
      if (tex && !atlas) {
        const { data, info } = await sharp(Buffer.from(tex.getImage())).resize(S, S, { fit: 'fill', kernel: 'lanczos3' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        atlas = { data, ch: info.channels };
      }
      const pos = prim.getAttribute('POSITION'), uv = prim.getAttribute(`TEXCOORD_${mat?.getBaseColorTextureInfo()?.getTexCoord() ?? 0}`), idx = prim.getIndices();
      if (!pos || !uv) continue;
      const n = idx ? idx.getCount() : pos.getCount();
      const P = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], T = [[0, 0], [0, 0], [0, 0]], tmp = [0, 0, 0], tmp2 = [0, 0];
      for (let t = 0; t + 2 < n; t += 3) {
        for (let k = 0; k < 3; k++) {
          const vi = idx ? idx.getScalar(t + k) : t + k;
          pos.getElement(vi, tmp); uv.getElement(vi, tmp2);
          P[k][0] = M[0] * tmp[0] + M[4] * tmp[1] + M[8] * tmp[2] + M[12];
          P[k][1] = M[1] * tmp[0] + M[5] * tmp[1] + M[9] * tmp[2] + M[13];
          P[k][2] = M[2] * tmp[0] + M[6] * tmp[1] + M[10] * tmp[2] + M[14];
          T[k][0] = tmp2[0] * S; T[k][1] = tmp2[1] * S;
        }
        const ax = P[1][0] - P[0][0], ay = P[1][1] - P[0][1], az = P[1][2] - P[0][2], bx = P[2][0] - P[0][0], by = P[2][1] - P[0][1], bz = P[2][2] - P[0][2];
        const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx, len = Math.hypot(nx, ny, nz);
        if (len < 1e-12) continue;
        const isWall = Math.abs(ny / len) < WALL_NY, buf = isWall ? wall : other;
        // растеризация треугольника в UV (с запасом в полтекселя — чтобы не оставалось щелей на стыках)
        const [x0, y0] = T[0], [x1, y1] = T[1], [x2, y2] = T[2];
        const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2) - 1)), maxX = Math.min(S - 1, Math.ceil(Math.max(x0, x1, x2) + 1));
        const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2) - 1)), maxY = Math.min(S - 1, Math.ceil(Math.max(y0, y1, y2) + 1));
        const den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2); if (Math.abs(den) < 1e-9) continue;
        const e = 0.5 / Math.sqrt(Math.abs(den)) * 2;
        for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
          const px = x + 0.5, py = y + 0.5;
          const l0 = ((y1 - y2) * (px - x2) + (x2 - x1) * (py - y2)) / den, l1 = ((y2 - y0) * (px - x2) + (x0 - x2) * (py - y2)) / den, l2 = 1 - l0 - l1;
          if (l0 >= -e && l1 >= -e && l2 >= -e) buf[y * S + x] = 1;
        }
      }
    }
  }
  if (!atlas) { console.log(name, '— нет текстуры, пропуск'); continue; }

  // 1) кандидаты: «стекло» по цвету, но только на стенах
  const d = atlas.data, ch = atlas.ch, cand = new Uint8Array(S * S), strength = new Uint8Array(S * S);
  for (let p = 0; p < S * S; p++) {
    if (!wall[p] || other[p]) continue;
    const o = p * ch, r = d[o], g = d[o + 1], b = d[o + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (b > r * 1.12 && b > g * 0.98 && mx < 150 && mx > 26 && (mx - mn) / mx > 0.14) { cand[p] = 1; strength[p] = Math.round(255 * Math.min(1, 0.72 + mx / 300)); }
  }
  // 2) связные пятна → фильтр по размеру и форме
  const comp = new Int32Array(S * S).fill(-1), keep = new Uint8Array(S * S), stats = []; let kept = 0, dropped = 0;
  const stack = [];
  for (let s0 = 0; s0 < S * S; s0++) {
    if (!cand[s0] || comp[s0] >= 0) continue;
    const id = stats.length; let area = 0, mnx = S, mny = S, mxx = 0, mxy = 0; const cells = [];
    stack.push(s0); comp[s0] = id;
    while (stack.length) {
      const p = stack.pop(); cells.push(p); area++;
      const x = p % S, y = (p / S) | 0; mnx = Math.min(mnx, x); mxx = Math.max(mxx, x); mny = Math.min(mny, y); mxy = Math.max(mxy, y);
      for (const q of [x > 0 ? p - 1 : -1, x < S - 1 ? p + 1 : -1, y > 0 ? p - S : -1, y < S - 1 ? p + S : -1]) if (q >= 0 && cand[q] && comp[q] < 0) { comp[q] = id; stack.push(q); }
    }
    const w = mxx - mnx + 1, h = mxy - mny + 1, fill = area / (w * h), aspect = Math.max(w / h, h / w);
    const ok = area >= MIN_AREA && area <= MAX_AREA && fill >= MIN_FILL && aspect <= MAX_ASPECT;
    stats.push({ area, w, h, fill: +fill.toFixed(2), ok });
    if (ok) { kept++; for (const p of cells) keep[p] = 1; } else dropped++;
  }
  // 3) итоговая маска: только отобранные пятна, лёгкое растушевание внутри самого стекла (без расширения наружу)
  const mask = Buffer.alloc(S * S);
  for (let p = 0; p < S * S; p++) if (keep[p]) mask[p] = strength[p];
  // ВАЖНО: растушёвку считаем сами. Раньше тут было sharp(...).blur(0.8).raw() — а в новых версиях sharp (≥0.34) такой вызов
  // для 1-канальной картинки отдаёт 3 канала (RGB), и soft[p] читал чужие байты: маска получалась «размазанной» в верхней трети
  // атласа, а окна ниже неё пропадали совсем (свет в окнах ночью не горел). Теперь буфер не зависит от поведения sharp.
  const soft = blur1(mask, S);
  const final = Buffer.alloc(S * S); let lit = 0;
  for (let p = 0; p < S * S; p++) { final[p] = Math.min(soft[p], keep[p] ? 255 : Math.round(soft[p] * 0.5)); if (final[p] > 8) lit++; }
  const areas = stats.filter(s => s.ok).map(s => s.area).sort((a, b) => a - b);
  console.log(`${name}: окон ${kept}, отброшено пятен ${dropped}, площадь ${(lit / (S * S) * 100).toFixed(2)}% атласа, медиана ${areas[areas.length >> 1] ?? 0}px`);

  if (!kept) { try { fs.unlinkSync(path.join(MODELS, `${name}.win.webp`)); } catch { /* нет файла */ } continue; }
  await sharp(final, { raw: { width: S, height: S, channels: 1 } }).webp({ quality: 88, effort: 5, smartSubsample: false }).toFile(path.join(MODELS, `${name}.win.webp`));

  // отладочная картинка: атлас, окна — красным, «не стены» — синим тоном
  const dbg = Buffer.alloc(S * S * 3);
  for (let p = 0; p < S * S; p++) {
    let r = d[p * ch], g = d[p * ch + 1], b = d[p * ch + 2];
    if (other[p] && !wall[p]) { r *= 0.8; g *= 0.8; b = b * 0.8 + 40; }
    if (final[p] > 8) { const k = final[p] / 255; r = r * (1 - k) + 255 * k; g *= 1 - k; b *= 1 - k; }
    dbg[p * 3] = r; dbg[p * 3 + 1] = g; dbg[p * 3 + 2] = b;
  }
  await sharp(dbg, { raw: { width: S, height: S, channels: 3 } }).png().toFile(path.join(OUT, `${name}.debug.png`));
}
