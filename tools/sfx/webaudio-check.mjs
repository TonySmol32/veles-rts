/* Проверка на РЕАЛЬНОМ Web Audio (node-web-audio-api: OfflineAudioContext + HRTF PannerNode): та же цепочка chain.ts, что в игре.
   Шум пропускается через цепочку для источников на экране слева/справа, сверху/снизу и т.д.; измеряются левый и правый каналы.
   Установка библиотеки (без записи в package.json):  npm i --no-save node-web-audio-api
   Запуск: node tools/sfx/webaudio-check.mjs */
import { build } from 'esbuild';
import { pathToFileURL, fileURLToPath } from 'url';
import path from 'path';
import * as THREE from 'three';
import { OfflineAudioContext } from 'node-web-audio-api';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = path.join(root, 'node_modules', '.cache-webaudio-check.mjs');
await build({
  stdin: { contents: "export * from './src/game/sfx/spatialMath.ts'; export * from './src/game/sfx/chain.ts';", resolveDir: root, loader: 'ts' },
  bundle: true, format: 'esm', outfile: out, logLevel: 'silent',
});
const M = await import(pathToFileURL(out).href);

const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.5, 400);
const P = M.newPose();
const base = { x: 40, z: 60, yaw: 0.55, pitch: 0.84, dist: 33 };
function setCam(c) {
  const cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
  camera.position.set(c.x + Math.sin(c.yaw) * cp * c.dist, 0.3 + sp * c.dist, c.z + Math.cos(c.yaw) * cp * c.dist);
  camera.lookAt(c.x, 0.3, c.z); camera.updateMatrixWorld(); M.poseFromMatrix(P, camera.matrixWorld.elements);
}

const SR = 44100, N = Math.floor(SR * 0.5);
const noise = new Float32Array(N); let seed = 12345;
for (let i = 0; i < N; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; noise[i] = (seed / 2 ** 31 - 1) * (i < N - 4000 ? 1 : 0.0); }

/** рендерит шум через цепочку игры, возвращает { L, R } (RMS, дБ) и энергии по полосам */
async function render(x, y, z, hrtf = true, o = {}) {
  const sp = M.spatialize(P, x, y, z, o);
  if (!sp) return null;
  const c = new OfflineAudioContext(2, N, SR);
  const buf = c.createBuffer(1, N, SR); buf.copyToChannel(noise, 0);
  const src = c.createBufferSource(); src.buffer = buf;
  const g = c.createGain(); g.gain.value = sp.att;
  src.connect(g);
  M.connectSpatial(c, g, sp, hrtf, c.destination);
  src.start();
  const r = await c.startRendering();
  const ch = [r.getChannelData(0), r.getChannelData(1)];
  const rms = (a) => 20 * Math.log10(Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length) + 1e-12);
  // энергия в полосах (простые разностные фильтры через FFT не нужны: берём Гёрцеля на сетке частот)
  const band = (a, f0, f1) => { let e = 0; for (let f = f0; f <= f1; f += (f1 - f0) / 12) { let re = 0, im = 0; const w = 2 * Math.PI * f / SR; for (let i = 0; i < N; i += 2) { re += a[i] * Math.cos(w * i); im += a[i] * Math.sin(w * i); } e += re * re + im * im; } return 10 * Math.log10(e + 1e-12); };
  const mono = ch[0].map((v, i) => v + ch[1][i]);
  return { sp, L: rms(ch[0]), R: rms(ch[1]), hi: band(mono, 6000, 10000), mid: band(mono, 1000, 3000) };
}

let fails = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.log('  ✗ ПРОВАЛ:', m); } };
const f = (r) => `L ${r.L.toFixed(1).padStart(6)} дБ  R ${r.R.toFixed(1).padStart(6)} дБ  (R−L = ${(r.R - r.L).toFixed(1).padStart(5)} дБ)`;

for (const hrtf of [true, false]) {
  console.log(`\n=== ${hrtf ? 'HRTF (наушники)' : 'equalpower (колонки)'} ===`);
  setCam(base);
  const rx = Math.cos(base.yaw), rz = -Math.sin(base.yaw);
  const right = await render(base.x + rx * 8, 0.9, base.z + rz * 8, hrtf);
  const left = await render(base.x - rx * 8, 0.9, base.z - rz * 8, hrtf);
  const mid = await render(base.x, 0.9, base.z, hrtf);
  console.log('источник справа на экране: ', f(right)); console.log('источник слева на экране:  ', f(left)); console.log('источник в центре экрана:  ', f(mid));
  ok(right.R - right.L > 2, 'справа на экране → правый канал громче');
  ok(left.L - left.R > 2, 'слева на экране → левый канал громче');
  ok(Math.abs(mid.R - mid.L) < (hrtf ? 2.5 : 1.0), 'в центре — баланс почти ровный (у самого HRTF-набора своя небольшая асимметрия)');

  console.log('камера уезжает ВЛЕВО (стройка стоит на месте) → звук должен смещаться ВПРАВО:');
  let prev = null;
  for (const step of [0, 5, 10, 16]) {
    setCam({ ...base, x: base.x - rx * step, z: base.z - rz * step });
    const r = await render(base.x, 0.9, base.z, hrtf);
    console.log(`  камера влево на ${String(step).padStart(2)}: ${f(r)}`);
    if (prev !== null) ok(r.R - r.L > prev - 0.05, 'камера влево → R−L растёт'); prev = r.R - r.L;
  }
  ok(prev > 2, 'после сдвига влево на 16 — явно справа');

  console.log('вращение камеры (Q/E): источник всегда справа на экране → справа в звуке');
  for (const yaw of [0, 1.5, 3.1, -2]) {
    setCam({ ...base, yaw });
    const r = await render(base.x + Math.cos(yaw) * 8, 0.9, base.z - Math.sin(yaw) * 8, hrtf);
    console.log(`  yaw ${yaw.toFixed(1).padStart(4)}: ${f(r)}`);
    ok(r.R - r.L > 2, `yaw ${yaw}: справа`);
  }

  setCam(base);
  const fx = -Math.sin(base.yaw), fz = -Math.cos(base.yaw);
  const top = await render(base.x + fx * 12, 0.9, base.z + fz * 12, hrtf), bot = await render(base.x - fx * 12, 0.9, base.z - fz * 12, hrtf);
  console.log('верх экрана (дальше):', `уровень ${(Math.max(top.L, top.R)).toFixed(1)} дБ, верха/середины ${(top.hi - top.mid).toFixed(1)} дБ, высота ${(top.sp.el * 57.3).toFixed(0)}°`);
  console.log('низ экрана (ближе):  ', `уровень ${(Math.max(bot.L, bot.R)).toFixed(1)} дБ, верха/середины ${(bot.hi - bot.mid).toFixed(1)} дБ, высота ${(bot.sp.el * 57.3).toFixed(0)}°`);
  ok(Math.max(bot.L, bot.R) > Math.max(top.L, top.R) + 3, 'низ экрана (ближе) заметно громче верха');
  ok(bot.hi - bot.mid > top.hi - top.mid, 'низ экрана (ближе) ярче верха');

  console.log('зум (высота камеры):');
  let pl = null, ph = null;
  for (const dist of [17, 33, 60, 95]) {
    setCam({ ...base, dist });
    const r = await render(base.x, 0.9, base.z, hrtf), lvl = Math.max(r.L, r.R);
    console.log(`  dist ${String(dist).padStart(2)}: уровень ${lvl.toFixed(1).padStart(6)} дБ, верха/середины ${(r.hi - r.mid).toFixed(1).padStart(6)} дБ`);
    if (pl !== null) { ok(lvl < pl - 1.5, 'дальше → тише'); ok(r.hi - r.mid < ph + 0.8, 'дальше → не ярче (допуск на погрешность измерения у близких зумов)'); if (dist >= 60) ok(r.hi - r.mid < ph - 3, 'на большой высоте заметно глуше'); } pl = lvl; ph = r.hi - r.mid;
  }
}

console.log(`\n${n - fails}/${n} проверок пройдено`);
process.exit(fails ? 1 : 0);
