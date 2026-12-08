import type { Recipe } from './recipe';

/* =====================================================================
   Звук захвата земли: глубокий удар-гонг (идол встаёт из земли), чистый колокольный аккорд и воздушная «волна», что расходится
   вместе с кольцом-искажением. Записей для этого события нет, поэтому звук собирается из нескольких осцилляторов (WebAudio) — файлов
   не нужно, весит ноль. Играется как звук интерфейса (play2D): захват — важное событие, оно слышно, где бы ни была камера.
   Длительность ≈ 3.6 с — столько же, сколько живёт волна.
   ===================================================================== */
export const captureChime: Recipe = (c, out, t) => {
  const master = c.createGain();
  master.gain.value = 0.9;
  // мягкий срез верхов — чтобы блеск колокольчиков не резал слух
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6200; lp.Q.value = 0.4;
  master.connect(lp); lp.connect(out);

  const tone = (type: OscillatorType, f0: number, f1: number, at: number, attack: number, hold: number, vol: number, f1At = hold) => {
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t + at);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + at + f1At);
    g.gain.setValueAtTime(0.0001, t + at);
    g.gain.exponentialRampToValueAtTime(vol, t + at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + at + hold);
    o.connect(g); g.connect(master);
    o.start(t + at); o.stop(t + at + hold + 0.05);
    o.onended = () => { o.disconnect(); g.disconnect(); };
  };

  // 1) удар: низкая «бочка» с падением высоты + глухой обертон
  tone('sine', 96, 44, 0, 0.012, 1.7, 0.95, 0.9);
  tone('triangle', 192, 88, 0, 0.01, 0.8, 0.22, 0.5);

  // 2) гонг: неточные (колокольные) обертоны от ≈ 147 Гц, чем выше — тем быстрее гаснет
  const base = 147;
  [[1, 0.5, 3.2], [2.0, 0.34, 2.6], [2.76, 0.22, 2.1], [4.07, 0.15, 1.5], [5.4, 0.1, 1.0], [8.1, 0.05, 0.6]].forEach(([k, v, d], i) => {
    tone('sine', base * k, base * k * 0.995, 0.02 + i * 0.004, 0.006, d, v * 0.55, d);
  });

  // 3) колокольчики победы: чистый квинтовый аккорд (D5 — A5 — D6 — F♯6), вразбежку
  [[587.33, 0.5], [880, 0.62], [1174.66, 0.74], [1479.98, 0.86]].forEach(([f, at], i) => {
    tone('sine', f, f, at, 0.008, 1.5 - i * 0.12, 0.16 - i * 0.02);
    tone('triangle', f * 2.005, f * 2.005, at, 0.006, 0.55, 0.035);
  });

  // 4) воздушная волна: шум через полосовой фильтр, частота идёт вверх вместе с радиусом кольца
  const len = Math.floor(c.sampleRate * 3.2), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource(); src.buffer = buf;
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2.4;
  bp.frequency.setValueAtTime(260, t + 0.05); bp.frequency.exponentialRampToValueAtTime(3400, t + 2.6);
  const ng = c.createGain();
  ng.gain.setValueAtTime(0.0001, t + 0.05);
  ng.gain.exponentialRampToValueAtTime(0.2, t + 0.55);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 3.0);
  src.connect(bp); bp.connect(ng); ng.connect(master);
  src.start(t + 0.05); src.stop(t + 3.3);
  src.onended = () => { src.disconnect(); bp.disconnect(); ng.disconnect(); master.disconnect(); lp.disconnect(); };
};
