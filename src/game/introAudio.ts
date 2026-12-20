import { settings, onSettings } from './settings';
import { duckMusic } from './music';

/* =====================================================================
   Звук вступительной катсцены (src/ui/IntroCutscene.tsx): шум моря, дождь и ветер + музыка игры.

   Всё море синтезируется на лету из шума (Web Audio) — без файлов:
   • прибой — коричневый шум через фильтр низких частот: «дыхание» волн (два медленных генератора с разным периодом
     поднимают громкость и открывают фильтр — волна нарастает, падает, и повторы никогда не совпадают);
   • пена — розовый шум в полосе 2–3 кГц, шипит на гребне волны;
   • гул глубины — самый низ спектра;
   • дождь — белый шум в средне-верхней полосе (в ролике идёт дождь);
   • ветер — розовый шум в полосе ~500 Гц, гуляет по частоте и громкости порывами;
   • редкие события: удар воды о борт, скрип дерева, далёкий гром.
   Музыку здесь не воспроизводим: играет обычный OST игры (он уже запущен при «Новой игре»), а мы только плавно
   приглушаем и поднимаем его через duckMusic (music.ts): тихо на чёрном экране → полный голос на видео → стихает в конце.

   Уровень учитывает настройки: «Звуковые эффекты», «Громкость эффектов», «Природа вокруг», а музыка — «Музыка».
   ===================================================================== */

export interface IntroAudio {
  /** чёрный экран: море едва слышно издалека, музыка приглушена */
  begin(): void;
  /** началось видео: море, дождь и ветер набирают полную силу, музыка поднимается */
  toVideo(): void;
  /** видео заканчивается: всё затихает */
  toOutro(): void;
  /** остановить звук (за fade секунд) и вернуть музыке обычную громкость */
  end(fade?: number): void;
}

type Noise = 'white' | 'pink' | 'brown';

/** бесшовный буфер шума (стык зациклен перекрёстным затуханием), приведённый к одному среднеквадратичному уровню */
function makeNoise(ctx: AudioContext, kind: Noise, seconds = 8): AudioBuffer {
  const sr = ctx.sampleRate, n = Math.floor(sr * seconds), f = Math.floor(sr * 0.5);
  const gen = new Float32Array(n + f);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  for (let i = 0; i < n + f; i++) {
    const w = Math.random() * 2 - 1;
    if (kind === 'white') gen[i] = w;
    else if (kind === 'pink') {
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
      gen[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362; b6 = w * 0.115926;
    } else { last = (last + 0.02 * w) / 1.02; gen[i] = last; }
  }
  const out = new Float32Array(n);
  out.set(gen.subarray(0, n));
  for (let i = 0; i < f; i++) { const x = (i / f) * Math.PI / 2; out[i] = gen[i] * Math.sin(x) + gen[n + i] * Math.cos(x); }
  let sum = 0; for (let i = 0; i < n; i++) sum += out[i] * out[i];
  const k = 0.25 / (Math.sqrt(sum / n) || 1);
  for (let i = 0; i < n; i++) out[i] *= k;
  const buf = ctx.createBuffer(1, n, sr);
  buf.copyToChannel(out, 0);
  return buf;
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/** уровень звуковых эффектов по настройкам игры (квадратичная кривая, как в sfx) */
const seaLevel = () => (settings.sfx ? Math.pow(Math.max(0, Math.min(1, settings.sfxVolume)), 2) * (0.5 + 0.5 * Math.max(0, Math.min(1, settings.sfxAmbientVolume))) * 0.5 : 0);  // 0.5 (было 1.3): море — фон под музыкой, а не поверх неё

export function createIntroAudio(): IntroAudio {
  let ctx: AudioContext | null = null;
  try {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    ctx = new AC();
  } catch { ctx = null; }

  // без Web Audio — только музыка: приглушаем и возвращаем OST по тем же этапам
  if (!ctx) {
    return {
      begin: () => duckMusic(0.35, 3), toVideo: () => duckMusic(0.85, 4), toOutro: () => duckMusic(0.25, 3),
      end: () => duckMusic(1, 3),
    };
  }
  const c = ctx;
  const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 3; comp.knee.value = 12; comp.connect(c.destination);
  const master = c.createGain(); master.gain.value = 0; master.connect(comp);
  const busSea = c.createGain(), busRain = c.createGain(), busWind = c.createGain();
  busSea.gain.value = 0; busRain.gain.value = 0; busWind.gain.value = 0;
  busSea.connect(master); busRain.connect(master); busWind.connect(master);

  const white = makeNoise(c, 'white'), pink = makeNoise(c, 'pink'), brown = makeNoise(c, 'brown');
  const nodes: AudioScheduledSourceNode[] = [];
  const timers: number[] = [];
  let alive = true;

  const ramp = (p: AudioParam, to: number, sec: number) => {
    const t = c.currentTime;
    p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(to, t + Math.max(0.02, sec));
  };
  const loop = (buf: AudioBuffer) => {
    const s = c.createBufferSource(); s.buffer = buf; s.loop = true; s.start(0, Math.random() * buf.duration); nodes.push(s); return s;
  };
  const filt = (type: BiquadFilterType, f: number, q = 0.7) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
  const gain = (v: number) => { const g = c.createGain(); g.gain.value = v; return g; };
  /** медленный генератор: его выход прибавляется к параметру (громкость, частота фильтра) */
  const lfo = (hz: number, depth: number, target: AudioParam) => {
    const o = c.createOscillator(); o.frequency.value = hz; const g = gain(depth); o.connect(g); g.connect(target); o.start(); nodes.push(o);
  };

  /* ---- постоянные слои ---- */
  // прибой: дыхание волн двумя несовпадающими периодами (≈9 с и ≈15 с)
  { const lp = filt('lowpass', 520, 0.7), g = gain(0.46);
    loop(brown).connect(lp); lp.connect(g); g.connect(busSea);
    lfo(0.11, 0.3, g.gain); lfo(0.067, 0.13, g.gain); lfo(0.11, 230, lp.frequency); }
  // пена на гребне
  { const bp = filt('bandpass', 2500, 0.45), g = gain(0.2);
    loop(pink).connect(bp); bp.connect(g); g.connect(busSea);
    lfo(0.143, 0.15, g.gain); lfo(0.11, 0.09, g.gain); }
  // гул глубины
  { const lp = filt('lowpass', 150, 0.6), g = gain(0.55);
    loop(brown).connect(lp); lp.connect(g); g.connect(busSea); lfo(0.05, 0.16, g.gain); }
  // дождь по воде
  { const hp = filt('highpass', 1400, 0.5), lp = filt('lowpass', 9500, 0.5), g = gain(0.11);
    loop(white).connect(hp); hp.connect(lp); lp.connect(g); g.connect(busRain); lfo(0.4, 0.014, g.gain); }
  // ветер порывами
  { const bp = filt('bandpass', 520, 1.4), g = gain(0.34);
    loop(pink).connect(bp); bp.connect(g); g.connect(busWind);
    lfo(0.06, 0.22, g.gain); lfo(0.045, 170, bp.frequency); }

  /* ---- редкие события ---- */
  const later = (fn: () => void, ms: number) => { timers.push(window.setTimeout(() => { if (alive) fn(); }, ms)); };
  const oneShot = (buf: AudioBuffer, lpHz: number, peak: number, attack: number, decay: number, dest: AudioNode) => {
    const s = c.createBufferSource(); s.buffer = buf;
    const lp = filt('lowpass', lpHz, 0.8), g = gain(0);
    s.connect(lp); lp.connect(g); g.connect(dest);
    const t = c.currentTime; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + attack); g.gain.exponentialRampToValueAtTime(0.0008, t + attack + decay);
    s.start(t, Math.random() * Math.max(0, buf.duration - attack - decay - 0.2)); s.stop(t + attack + decay + 0.1); nodes.push(s);
  };
  /** удар воды о борт */
  const slap = () => { oneShot(brown, rnd(220, 380), rnd(0.35, 0.8), 0.03, rnd(0.35, 0.7), busSea); later(slap, rnd(1500, 4200)); };
  /** скрип дерева: пила через узкий полосовой фильтр, с «плывущей» высотой и дрожью */
  const creak = () => {
    const t = c.currentTime, dur = rnd(0.55, 1.1), f0 = rnd(150, 240);
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f0 * rnd(0.65, 0.85), t + dur);
    const bp = filt('bandpass', rnd(380, 640), 7), g = gain(0);
    const trem = c.createOscillator(); trem.frequency.value = rnd(14, 24); const tg = gain(0.012); trem.connect(tg); tg.connect(g.gain);
    o.connect(bp); bp.connect(g); g.connect(busSea);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(rnd(0.02, 0.04), t + dur * 0.25); g.gain.linearRampToValueAtTime(0, t + dur);
    o.start(t); trem.start(t); o.stop(t + dur + 0.05); trem.stop(t + dur + 0.05); nodes.push(o, trem);
    later(creak, rnd(5000, 10000));
  };
  /** далёкий гром: низкий гул, нарастает и тает */
  const thunder = (peak = 0.9) => { oneShot(brown, 120, peak, rnd(1.2, 2), rnd(3.5, 5), busSea); };
  const thunderLoop = () => { thunder(rnd(0.6, 1)); later(thunderLoop, rnd(11000, 17000)); };

  /* ---- громкость по настройкам ---- */
  const applyLevel = () => ramp(master.gain, started && !ended ? seaLevel() : 0, 0.25);
  let started = false, ended = false;
  const offSettings = onSettings(() => { if (started && !ended) applyLevel(); });

  /* ---- жесты: браузер мог оставить контекст «спящим» до первого действия игрока ---- */
  const wake = () => { if (c.state !== 'running') c.resume().catch(() => { /* ждём жеста */ }); else off(); };
  const EV = ['pointerdown', 'keydown', 'touchend', 'click'] as const;
  const off = () => EV.forEach(e => window.removeEventListener(e, wake, true));
  EV.forEach(e => window.addEventListener(e, wake, true));
  void c.resume().catch(() => { /* ждём жеста */ });

  const stage = (sea: number, rain: number, wind: number, sec: number) => { ramp(busSea.gain, sea, sec); ramp(busRain.gain, rain, sec); ramp(busWind.gain, wind, sec); };

  return {
    begin() {
      if (started) return; started = true;
      ramp(master.gain, seaLevel(), 4);          // море проявляется из тишины
      stage(0.3, 0.3, 0.4, 0.1);
      duckMusic(0.35, 3);
      later(slap, 2500); later(creak, 4500); later(() => thunder(0.55), 5200); later(thunderLoop, 16000);
    },
    toVideo() { stage(0.7, 0.6, 0.6, 4.5); duckMusic(0.85, 4.5); },
    toOutro() { stage(0.0, 0.0, 0.0, 2.6); duckMusic(0.25, 3); },
    end(fade = 1.2) {
      if (ended) return; ended = true;
      ramp(master.gain, 0, fade);
      duckMusic(1, 3.5); // музыка возвращается к обычной громкости — начинается обучение
      off(); offSettings();
      window.setTimeout(() => {
        alive = false; timers.forEach(clearTimeout);
        for (const n of nodes) { try { n.stop(); } catch { /* уже остановлен */ } }
        c.close().catch(() => { /* ignore */ });
      }, fade * 1000 + 200);
    },
  };
}
