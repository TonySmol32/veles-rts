import { FALL } from './data';
import { makeSprite, rand } from './textures';

/* Живой водопад поверх нарисованного: падающие струи (ускоряются вниз), тёмные прожилки для глубины,
   белая пена на гребне, мерцающие блики и брызги у подножия. Форму водопада задаёт маска (waterfall-mask.png),
   поэтому вода не заходит на скалы. Холст лежит в системе мира и масштабируется вместе с картой. */
export function createWaterfall(canvas: HTMLCanvasElement, mask: HTMLImageElement) {
  const S = 6; // пикселей холста на единицу мира — хватает для максимального приближения
  const cw = (canvas.width = Math.round(FALL.w * S)), ch = (canvas.height = Math.round(FALL.h * S));
  const ctx = canvas.getContext('2d')!;
  const off = document.createElement('canvas'); off.width = cw; off.height = ch;
  const o = off.getContext('2d')!;
  const foamSp = makeSprite([255, 255, 255], 48), spraySp = makeSprite([236, 244, 250], 64);

  /* Градиент каждой струи строим один раз, а не 120 штук на каждый кадр (раньше это была заметная часть
     нагрузки: 7200 объектов в секунду). Струя рисуется в сдвинутой системе координат, градиент — от 0 до -len. */
  const streaks = Array.from({ length: 120 }, (_, i) => {
    const x = rand(0.1, 1.02) * cw, w = rand(0.5, 1.9) * S * 0.5, sp = rand(0.5, 1.25), off = Math.random(), len = rand(0.1, 0.38) * ch;
    const a = rand(0.22, 0.62), dark = i % 4 === 0, sway = rand(0, 6.28);
    const col = dark ? '58,92,138' : '255,255,255';
    const grad = o.createLinearGradient(0, -len, 0, 0);
    grad.addColorStop(0, `rgba(${col},0)`); grad.addColorStop(1, `rgba(${col},${(dark ? a * 0.7 : a).toFixed(3)})`);
    return { x, w, sp, off, len, a, dark, sway, grad };
  });
  const foam = Array.from({ length: 46 }, () => ({ x: rand(0.1, 1.02) * cw, y: rand(0.075, 0.15) * ch, s: rand(8, 22) * S * 0.5, ph: rand(0, 6.28), sp: rand(1.2, 3) }));
  const bands = [{ w: 0.2, sp: 0.07, a: 0.12 }, { w: 0.12, sp: -0.05, a: 0.1 }, { w: 0.3, sp: 0.035, a: 0.07 }];
  type Spray = { x: number; y: number; vx: number; vy: number; life: number; max: number; s: number; a: number };
  const spray: Spray[] = []; let acc = 0;

  return function draw(t: number, dt: number) {
    /* 1. вода на отдельном холсте — потом вырежем по маске */
    o.globalCompositeOperation = 'source-over'; o.clearRect(0, 0, cw, ch); o.lineCap = 'round';
    for (const s of streaks) {
      const p = (t * s.sp * 0.5 + s.off) % 1;                       // цикл падения 0..1
      const y = Math.pow(p, 1.3) * (ch * 1.1 + s.len) - s.len + ch * 0.06; // чем ниже, тем быстрее
      const x = s.x + Math.sin(t * 0.9 + s.sway) * S * 0.25;
      o.save(); o.translate(x, y); o.strokeStyle = s.grad; o.lineWidth = s.w;
      o.beginPath(); o.moveTo(0, -s.len); o.lineTo(0, 0); o.stroke(); o.restore();
    }
    o.globalCompositeOperation = 'lighter';
    for (const b of bands) { // полосы света скользят по потоку
      const x = (((t * b.sp) % 1.4) + 1.4) % 1.4 * cw - 0.2 * cw, g = o.createLinearGradient(x, 0, x + b.w * cw, 0);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, `rgba(255,255,255,${b.a})`); g.addColorStop(1, 'rgba(255,255,255,0)');
      o.fillStyle = g; o.fillRect(x, 0, b.w * cw, ch);
    }
    for (const f of foam) { // пена на гребне: пузырится
      const k = 0.5 + 0.5 * Math.sin(t * f.sp + f.ph), s = f.s * (0.7 + k * 0.6);
      o.globalAlpha = 0.25 + k * 0.5; o.drawImage(foamSp, f.x - s / 2, f.y + Math.sin(t * 1.3 + f.ph) * S - s / 2, s, s);
    }
    o.globalAlpha = 1;
    o.globalCompositeOperation = 'destination-in'; o.drawImage(mask, 0, 0, cw, ch);
    o.globalCompositeOperation = 'source-over';

    /* 2. на основной холст: вода + брызги у подножия */
    ctx.clearRect(0, 0, cw, ch); ctx.globalAlpha = 0.92; ctx.drawImage(off, 0, 0); ctx.globalAlpha = 1;
    acc += 20 * dt;
    while (acc >= 1 && spray.length < 64) {
      acc -= 1;
      spray.push({ x: rand(0.34, 1.0) * cw, y: rand(0.74, 0.9) * ch, vx: rand(-5, 9) * S * 0.3, vy: -rand(4, 15) * S * 0.45, life: 0, max: rand(1.6, 3.4), s: rand(16, 40) * S * 0.5, a: rand(0.22, 0.42) });
    }
    if (acc > 3) acc = 0;
    for (let i = spray.length - 1; i >= 0; i--) {
      const p = spray[i]; p.life += dt;
      if (p.life >= p.max) { spray.splice(i, 1); continue; }
      const l = p.life / p.max; p.x += (p.vx + Math.sin(t * 2 + i) * S * 0.5) * dt; p.y += p.vy * dt;
      const s = p.s * (0.7 + l * 1.1);
      ctx.globalAlpha = p.a * Math.sin(Math.PI * l); ctx.drawImage(spraySp, p.x - s / 2, p.y - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
  };
}
