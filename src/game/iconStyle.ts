/* =====================================================================
   Стилизация иконок зданий для карточек строительства.
   Арты нарисованы на белом фоне — он выбивается из атмосферы игры. Здесь (один раз при загрузке) фон вырезается
   заливкой от краёв кадра, кромка сглаживается, а здание ставится на «сумеречный» фон: тёмная хвойная глубь,
   тёплое свечение за крышей, лёгкая дымка у земли и мягкая тень под постройкой.
   Работает для любых новых артов на белом фоне — ничего вручную готовить не нужно.
   ===================================================================== */

type Ctx = CanvasRenderingContext2D;

/** вырезает светлый фон: возвращает RGBA, где у фона alpha = 0, а кромка смягчена */
export function cutoutWhite(src: ImageData): ImageData {
  const { width: w, height: h, data: d } = src, n = w * h;
  const bg = new Uint8Array(n);
  // «почти белый и почти бесцветный» пиксель
  const light = (p: number, minC: number, maxSat: number) => {
    const o = p * 4, r = d[o], g = d[o + 1], b = d[o + 2];
    const mn = Math.min(r, g, b), mx = Math.max(r, g, b);
    return mn >= minC && mx - mn <= maxSat;
  };
  // 1) заливка от краёв
  const stack = new Int32Array(n); let sp = 0;
  const seed = (p: number) => { if (!bg[p] && light(p, 214, 30)) { bg[p] = 1; stack[sp++] = p; } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  while (sp) {
    const p = stack[--sp], x = p % w, y = (p / w) | 0;
    if (x > 0) seed(p - 1); if (x < w - 1) seed(p + 1); if (y > 0) seed(p - w); if (y < h - 1) seed(p + w);
  }
  // 2) замкнутые «окна» белого между постройкой и реквизитом: крупные связные области почти чистого белого
  const seen = new Uint8Array(n), comp = new Int32Array(n);
  for (let s = 0; s < n; s++) {
    if (bg[s] || seen[s] || !light(s, 238, 14)) continue;
    let cn = 0, cs = 0; comp[cs++] = s; seen[s] = 1;
    while (cn < cs) {
      const p = comp[cn++], x = p % w, y = (p / w) | 0;
      const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
      for (const q of nb) if (q >= 0 && !seen[q] && !bg[q] && light(q, 238, 14)) { seen[q] = 1; comp[cs++] = q; }
    }
    if (cs > 90) for (let i = 0; i < cs; i++) bg[comp[i]] = 1;
  }
  // 3) кромка: расстояние до фона (в пикселях) → прозрачность; пиксели у самого фона загрязнены белым — их убираем
  const dist = new Uint8Array(n).fill(255);
  let frontier: number[] = [];
  for (let p = 0; p < n; p++) if (bg[p]) { dist[p] = 0; frontier.push(p); }
  for (let step = 1; step <= 3; step++) {
    const next: number[] = [];
    for (const p of frontier) {
      const x = p % w, y = (p / w) | 0;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) if (q >= 0 && dist[q] === 255) { dist[q] = step; next.push(q); }
    }
    frontier = next;
  }
  const out = new ImageData(w, h), o = out.data;
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    o[i] = d[i]; o[i + 1] = d[i + 1]; o[i + 2] = d[i + 2];
    const k = dist[p];
    // у самой кромки — «светлость» пикселя: чем белее, тем прозрачнее (убирает белую обводку)
    const mn = Math.min(d[i], d[i + 1], d[i + 2]);
    const whiteness = Math.max(0, Math.min(1, (mn - 150) / 90));
    o[i + 3] = k === 0 ? 0 : k === 1 ? Math.round(255 * 0.25 * (1 - whiteness)) : k === 2 ? Math.round(255 * (0.7 - 0.5 * whiteness)) : 255;
  }
  return out;
}

/** рисует иконку: сумеречный фон + вырезанное здание. `make` создаёт холст (в браузере — document.createElement) */
export function composeIcon(img: CanvasImageSource, w: number, h: number, make: (w: number, h: number) => { c: HTMLCanvasElement | any; ctx: Ctx }): any {
  const a = make(w, h);
  a.ctx.drawImage(img, 0, 0, w, h);
  const cut = cutoutWhite(a.ctx.getImageData(0, 0, w, h));
  a.ctx.putImageData(cut, 0, 0);

  const out = make(w, h), c = out.ctx;
  // небо/лес: холодный верх → тёмно-зелёный низ
  const sky = c.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#34495a'); sky.addColorStop(0.45, '#26433f'); sky.addColorStop(1, '#101a14');
  c.fillStyle = sky; c.fillRect(0, 0, w, h);
  // тёплое свечение за зданием
  const glow = c.createRadialGradient(w * 0.5, h * 0.5, 4, w * 0.5, h * 0.5, w * 0.62);
  glow.addColorStop(0, 'rgba(255,205,130,0.34)'); glow.addColorStop(0.55, 'rgba(255,170,90,0.10)'); glow.addColorStop(1, 'rgba(255,170,90,0)');
  c.fillStyle = glow; c.fillRect(0, 0, w, h);
  // дальний лес: два слоя тёмных «ёлочных» силуэтов
  const forest = (base: number, amp: number, step: number, col: string, ph: number) => {
    c.fillStyle = col; c.beginPath(); c.moveTo(0, h);
    for (let x = 0; x <= w + step; x += step) {
      const k = Math.sin(x * 0.045 + ph) * 0.5 + Math.sin(x * 0.11 + ph * 2) * 0.5;
      c.lineTo(x - step * 0.5, base - amp * (0.55 + 0.45 * k)); c.lineTo(x, base + amp * 0.1);
    }
    c.lineTo(w, h); c.closePath(); c.fill();
  };
  forest(h * 0.52, h * 0.2, 9, 'rgba(14,30,28,0.55)', 1.3);
  forest(h * 0.62, h * 0.16, 12, 'rgba(10,22,18,0.65)', 4.1);
  // земля
  const gr = c.createLinearGradient(0, h * 0.7, 0, h);
  gr.addColorStop(0, 'rgba(34,48,30,0)'); gr.addColorStop(0.35, 'rgba(34,48,30,0.85)'); gr.addColorStop(1, '#0d140d');
  c.fillStyle = gr; c.fillRect(0, h * 0.7, w, h * 0.3);
  // тень под постройкой
  c.save(); c.translate(w * 0.5, h * 0.9); c.scale(1, 0.2);
  const sh = c.createRadialGradient(0, 0, 0, 0, 0, w * 0.5);
  sh.addColorStop(0, 'rgba(0,0,0,0.65)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = sh; c.beginPath(); c.arc(0, 0, w * 0.5, 0, 6.2832); c.fill(); c.restore();
  // здание
  c.save(); c.shadowColor = 'rgba(0,0,0,0.55)'; c.shadowBlur = 9; c.shadowOffsetY = 4;
  c.drawImage(a.c, 0, 0); c.restore();
  c.drawImage(a.c, 0, 0);
  // дымка у земли
  for (const [x, y, rx, al] of [[0.22, 0.93, 0.34, 0.16], [0.7, 0.95, 0.4, 0.14], [0.5, 0.86, 0.5, 0.07]] as const) {
    c.save(); c.translate(w * x, h * y); c.scale(1, 0.16);
    const m = c.createRadialGradient(0, 0, 0, 0, 0, w * rx);
    m.addColorStop(0, `rgba(190,215,225,${al})`); m.addColorStop(1, 'rgba(190,215,225,0)');
    c.fillStyle = m; c.beginPath(); c.arc(0, 0, w * rx, 0, 6.2832); c.fill(); c.restore();
  }
  // лёгкий тёплый свет сверху-слева и виньетка
  const light = c.createLinearGradient(0, 0, w, h);
  light.addColorStop(0, 'rgba(255,225,170,0.10)'); light.addColorStop(0.5, 'rgba(255,225,170,0)');
  c.fillStyle = light; c.fillRect(0, 0, w, h);
  const vg = c.createRadialGradient(w * 0.5, h * 0.52, h * 0.35, w * 0.5, h * 0.52, w * 0.78);
  vg.addColorStop(0, 'rgba(4,8,10,0)'); vg.addColorStop(1, 'rgba(4,8,10,0.55)');
  c.fillStyle = vg; c.fillRect(0, 0, w, h);
  return out.c;
}
