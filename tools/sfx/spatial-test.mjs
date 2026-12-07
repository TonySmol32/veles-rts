/* Проверка 3D-математики звука на НАСТОЯЩЕЙ камере three.js (та же схема, что в Game.updateCamera).
   Запуск: node tools/sfx/spatial-test.mjs */
import { build } from 'esbuild';
import { pathToFileURL, fileURLToPath } from 'url';
import path from 'path';
import * as THREE from 'three';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = path.join(root, 'node_modules', '.cache-spatial-test.mjs');
await build({ entryPoints: [path.join(root, 'src/game/sfx/spatialMath.ts')], bundle: true, format: 'esm', outfile: out, logLevel: 'silent' });
const M = await import(pathToFileURL(out).href);

const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.5, 400);
const P = M.newPose();
/** то же, что Game.updateCamera: положение от yaw/pitch/dist, взгляд в точку обзора */
function setCam(c) {
  const cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
  camera.position.set(c.x + Math.sin(c.yaw) * cp * c.dist, 0.3 + sp * c.dist, c.z + Math.cos(c.yaw) * cp * c.dist);
  camera.lookAt(c.x, 0.3, c.z); camera.updateMatrixWorld();
  M.poseFromMatrix(P, camera.matrixWorld.elements);
}
/** экранные координаты −1…1 источника на земле (то, что видит игрок) */
const screen = (x, y, z) => { const v = new THREE.Vector3(x, y, z).project(camera); return { sx: v.x, sy: v.y }; };

let fails = 0, n = 0;
const ok = (cond, msg) => { n++; if (!cond) { fails++; console.log('  ✗ ПРОВАЛ:', msg); } };
const fmt = (s) => `лево/право ${(s.lat * 100).toFixed(0).padStart(4)}%  угол ${(s.az * 57.3).toFixed(0).padStart(4)}°  высота ${(s.el * 57.3).toFixed(0).padStart(4)}°  d=${s.d.toFixed(0).padStart(3)}  громк ${(20 * Math.log10(s.att)).toFixed(1).padStart(6)} дБ  срез ${(s.lp / 1000).toFixed(1)} кГц`;
const S = (x, z, o) => M.spatialize(P, x, 0.9, z, o);

const base = { x: 40, z: 60, yaw: 0.55, pitch: 0.84, dist: 33 };
console.log('— 1. Источник в точке обзора, слева и справа на экране (разные повороты камеры)');
for (const yaw of [0, 0.55, 1.6, 3.0, -2.2]) {
  setCam({ ...base, yaw });
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);           // «вправо» по экрану в мире
  const R = S(base.x + rx * 8, base.z + rz * 8), Lf = S(base.x - rx * 8, base.z - rz * 8), C = S(base.x, base.z);
  console.log(`  yaw ${yaw.toFixed(2)}: справа от центра экрана → ${fmt(R)} | слева → ${fmt(Lf)}`);
  ok(screen(base.x + rx * 8, 0.9, base.z + rz * 8).sx > 0, 'тест-геометрия: справа должно быть справа на экране');
  ok(R.px > 0.2 && R.lat > 0.2, `yaw ${yaw}: источник справа на экране должен звучать справа`);
  ok(Lf.px < -0.2 && Lf.lat < -0.2, `yaw ${yaw}: источник слева на экране должен звучать слева`);
  ok(Math.abs(C.px) < 0.02, `yaw ${yaw}: источник в центре экрана — по центру`);
}

console.log('— 2. Камеру сдвигаем ВЛЕВО (клавиша A / край экрана): стройка остаётся на месте → звук уезжает ВПРАВО');
{
  const site = { x: 40, z: 60 };
  let prev = null;
  for (const step of [0, 4, 8, 12, 16]) {
    const yaw = 0.55, rx = Math.cos(yaw), rz = -Math.sin(yaw);
    setCam({ ...base, x: base.x - rx * step, z: base.z - rz * step, yaw });   // камера уехала влево по экрану
    const s = S(site.x, site.z), sc = screen(site.x, 0.9, site.z);
    console.log(`  камера влево на ${String(step).padStart(2)}: на экране x=${sc.sx.toFixed(2)} → ${fmt(s)}`);
    if (prev) { ok(s.lat > prev.lat, 'камера влево → звук правее'); ok(sc.sx > prev.sx, 'тест-геометрия'); }
    prev = { ...s, sx: sc.sx };
  }
  ok(prev.lat > 0.3, 'после сдвига камеры на 16 влево звук должен быть явно справа');
}

console.log('— 3. Камеру сдвигаем ВПЕРЁД (W) и НАЗАД (S): объект уходит вниз/вверх экрана — звук ближе/дальше, ниже/выше');
{
  const yaw = 0.55, fx = -Math.sin(yaw), fz = -Math.cos(yaw), site = { x: 40, z: 60 };
  let prev = null;
  for (const step of [-14, -7, 0, 7, 14]) {          // камера едет назад (−) / вперёд (+) по земле
    setCam({ ...base, x: base.x + fx * step, z: base.z + fz * step, yaw });
    const s = S(site.x, site.z), sc = screen(site.x, 0.9, site.z);
    console.log(`  камера вперёд на ${String(step).padStart(3)}: на экране y=${sc.sy.toFixed(2).padStart(5)} → ${fmt(s)}`);
    if (prev) { ok(sc.sy < prev.sy, 'тест-геометрия: камера вперёд → объект ниже на экране'); ok(s.el < prev.el, 'объект ниже на экране → звук ниже'); ok(s.d < prev.d, 'камера ближе → расстояние меньше'); ok(s.att >= prev.att, 'ближе → не тише'); }
    prev = { ...s, sy: sc.sy };
  }
}

console.log('— 4. Верх и низ экрана при одной камере');
{
  setCam(base);
  const yaw = base.yaw, fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const top = S(base.x + fx * 12, base.z + fz * 12), bot = S(base.x - fx * 12, base.z - fz * 12);
  console.log(`  верх экрана  → ${fmt(top)}\n  низ экрана   → ${fmt(bot)}`);
  ok(top.el > 0.05 && bot.el < -0.05, 'верх экрана — выше, низ — ниже');
  ok(top.py > 0 && bot.py < 0, 'вектор направления: верх +y, низ −y');
  ok(top.d > bot.d && top.att < bot.att, 'верх экрана (дальше от камеры) тише, низ (ближе) громче');
  ok(top.lp < bot.lp, 'верх экрана глуше (воздух)');
}

console.log('— 5. Поднимаем/опускаем камеру (зум 17 → 95) при источнике в центре');
{
  let prev = null;
  for (const dist of [17, 25, 33, 50, 70, 95]) {
    setCam({ ...base, dist });
    const s = S(base.x, base.z);
    console.log(`  высота/зум ${String(dist).padStart(2)}: ${fmt(s)}  эхо ${(s.wet * 100).toFixed(0)}%`);
    if (prev) { ok(s.att < prev.att, 'дальше камера → тише'); ok(s.lp < prev.lp, 'дальше → глуше'); ok(s.wet > prev.wet, 'дальше → больше эха'); }
    prev = s;
  }
  ok(20 * Math.log10(prev.att) < -12, 'на максимальном отдалении звук заметно тише (≥ 12 дБ)');
}

console.log('— 6. Наклон камеры (pitch 0.32 … 1.38) — расстояние и высота звука меняются, лево/право не ломается');
{
  for (const pitch of [0.32, 0.6, 0.84, 1.1, 1.38]) {
    setCam({ ...base, pitch });
    const rx = Math.cos(base.yaw), rz = -Math.sin(base.yaw);
    const R = S(base.x + rx * 8, base.z + rz * 8), T = S(base.x - Math.sin(base.yaw) * 10, base.z - Math.cos(base.yaw) * 10);
    console.log(`  pitch ${pitch.toFixed(2)}: справа → ${fmt(R)}`);
    ok(R.px > 0.1, `pitch ${pitch}: справа остаётся справа`);
    ok(T.el > 0, `pitch ${pitch}: дальняя часть кадра выше взгляда центра`);
  }
}

console.log('— 7. Источник за камерой (не в кадре): не пропадает и сохраняет сторону');
{
  setCam(base);
  const back = M.spatialize(P, P.x + P.rx * 6 + P.bx * 10, P.y + P.ry * 6 + P.by * 10, P.z + P.rz * 6 + P.bz * 10); // 3D-точка за камерой
  console.log(`  позади-справа → ${fmt(back)} (cz=${back.cz.toFixed(1)})`);
  ok(back.cz > 0 && back.px > 0 && back.pz > 0, 'сзади-справа: x>0, z>0 (позади)');
}

console.log('— 8. Слишком далеко — звук отсекается, клик игрока (near) слышен всегда');
{
  setCam({ ...base, dist: 95 });
  ok(S(base.x + 300, base.z) === null, 'за 230 ед. — тишина');
  ok(S(base.x + 300, base.z, { near: 0.4 }) !== null && S(base.x + 300, base.z, { near: 0.4 }).att >= 0.4, 'near держит минимум');
  ok(S(base.x + 90, base.z, { range: 2.2 }) !== null, 'громкие звуки (range) слышны дальше');
}

console.log('— 9. Уровни «было → стало» (стандартный зум 33, ползунки по умолчанию), дБ');
{
  const cv = (v) => v * v, db = (v) => 20 * Math.log10(v);
  const oldAtt = (d, range, near = 0) => Math.max(1 / (1 + Math.pow(d / (40 * range), 2.4)), near);
  const OLD_MASTER = cv(0.8) * 1.5, NEW_MASTER = cv(0.8) * 0.75;
  const bus = { ui: cv(0.8), voice: cv(0.85), world: cv(0.85), ambient: cv(0.6) };
  const rows = [
    // имя, шина, [старая vol, range, near], [новая vol, trim дБ, range, near], записей пик (дБFS)
    ['удар молотка стройки (раньше петля)', 'world', [0.95, 1.15, 0], [0.9, 0, 1, 0]],
    ['взмах меча (mah)', 'world', [1, 1.2, 0], [1, 0, 1.2, 0]],
    ['лязг мечей (swords)', 'world', [0.95, 1.3, 0], [1, -2, 1.3, 0]],
    ['выстрел лучника', 'world', [0.95, 1.2, 0], [1, 0, 1.2, 0]],
    ['боевой клич', 'voice', [0.9, 1.3, 0], [1, -3, 1.3, 0]],
    ['выбор здания', 'world', [1, 1, 0.8], [1, -1, 1, 0.4]],
    ['старт строительства (knock)', 'world', [0.85, 1.3, 0.6], [1, -4.5, 1, 0.3]],
    ['петух на рассвете', 'ambient', [2.4, 2, 0], [1, 3, 1.6, 0]],
    ['вой волка ночью', 'ambient', [2.4, 2.2, 0], [1, 3, 2.2, 0]],
  ];
  for (const [name, b, [ov, orange, onear], [nv, ntrim, nrange, nnear]] of rows) {
    for (const d of [20, 33, 60]) {
      const o = db(OLD_MASTER * bus[b] * ov * oldAtt(d, orange, onear));
      const att = Math.max(Math.pow(20 / Math.max(d / nrange, 20), 1.25), nnear);
      const w = db(NEW_MASTER * bus[b] * nv * Math.pow(10, ntrim / 20) * att);
      if (d === 33) { console.log(`  ${name.padEnd(36)} ${o.toFixed(1).padStart(6)} → ${w.toFixed(1).padStart(6)}  (${(w - o).toFixed(1)} дБ)`); ok(w < o - 5, name + ' должен стать заметно тише'); }
    }
  }
}

console.log(`\n${n - fails}/${n} проверок пройдено`);
process.exit(fails ? 1 : 0);
