import { settings, onSettings } from '../settings';
import { getCtx } from './engine';

/* =====================================================================
   ЗЕМЛЕТРЯСЕНИЕ (заставка с полётом змея).
   Записи землетрясения в игре нет, поэтому звук собирается на лету и следует за силой дрожи камеры (Game.shake):
   • глухой гул — «коричневый» шум через низкий фильтр (на маленьких колонках слышны его обертоны);
   • подземный бас — две низкие синусоиды с дрожью громкости и лёгкой перегрузкой (чтобы бас был слышен и на ноутбуке);
   • скрежет и треск породы — шум в средней полосе с неровной громкостью и случайные «щелчки» осыпающихся камней;
   • тяжёлые удары — редкие низкие «бумы» с падением тона, чаще и сильнее, когда дрожь на пике.
   Громкость — по ползунку эффектов (как у остальных сюжетных звуков), сила — по текущей дрожи.
   ===================================================================== */

const lvl = () => (settings.sfx ? Math.pow(Math.max(0, Math.min(1, settings.sfxVolume)), 2) : 0);

export class Quake {
  private c: AudioContext; private out: GainNode; private nodes: AudioScheduledSourceNode[] = [];
  private rumbleLP: BiquadFilterNode; private rumbleG: GainNode; private subG: GainNode; private grindG: GainNode; private grindBP: BiquadFilterNode;
  private noise: AudioBuffer; private k = 0; private target = 0; private stopped = false;
  private tCrack = 0; private tBoom = 1.2; private unsub: (() => void) | null = null;

  /** null — звук недоступен (нет аудио-контекста: не было жеста пользователя) */
  static create(): Quake | null { const c = getCtx(); return c && c.state === 'running' ? new Quake(c) : null; }

  private constructor(c: AudioContext) {
    this.c = c;
    this.out = c.createGain(); this.out.gain.value = 0;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 4;
    this.out.connect(comp); comp.connect(c.destination);

    // 4 секунды коричневого шума — основа гула, скрежета и треска
    const n = c.sampleRate * 4, buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
    let y = 0; for (let i = 0; i < n; i++) { y = (y + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = y * 3.4; }
    // стык петли без щелчка
    for (let i = 0; i < 2000; i++) { const k = i / 2000; d[n - 1 - i] = d[n - 1 - i] * (1 - k) + d[i] * k; }
    this.noise = buf;
    const loop = (b: AudioBuffer, rate = 1) => { const s = c.createBufferSource(); s.buffer = b; s.loop = true; s.playbackRate.value = rate; s.start(c.currentTime, Math.random() * 3); this.nodes.push(s); return s; };

    // — гул
    const r = loop(buf, 0.9); this.rumbleLP = c.createBiquadFilter(); this.rumbleLP.type = 'lowpass'; this.rumbleLP.frequency.value = 120; this.rumbleLP.Q.value = 0.9;
    this.rumbleG = c.createGain(); this.rumbleG.gain.value = 0; r.connect(this.rumbleLP); this.rumbleLP.connect(this.rumbleG); this.rumbleG.connect(this.out);
    // медленное «дыхание» частоты среза — гул то нарастает, то отступает
    const lfoA = c.createOscillator(); lfoA.frequency.value = 0.31; const lfoAg = c.createGain(); lfoAg.gain.value = 40; lfoA.connect(lfoAg); lfoAg.connect(this.rumbleLP.frequency); lfoA.start(); this.nodes.push(lfoA);

    // — бас
    this.subG = c.createGain(); this.subG.gain.value = 0;
    const shaper = c.createWaveShaper(); const cv = new Float32Array(257); for (let i = 0; i < 257; i++) { const x = i / 128 - 1; cv[i] = Math.tanh(x * 2.6); } shaper.curve = cv;
    const trem = c.createGain(); trem.gain.value = 0.7;
    const tr = c.createOscillator(); tr.frequency.value = 6.3; const trg = c.createGain(); trg.gain.value = 0.3; tr.connect(trg); trg.connect(trem.gain); tr.start(); this.nodes.push(tr);
    for (const f of [31, 43.5, 58]) { const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f; const og = c.createGain(); og.gain.value = f > 50 ? 0.28 : 0.6; o.connect(og); og.connect(shaper); o.start(); this.nodes.push(o); }
    shaper.connect(trem); trem.connect(this.subG); this.subG.connect(this.out);

    // — скрежет
    const gs = loop(buf, 1.9); this.grindBP = c.createBiquadFilter(); this.grindBP.type = 'bandpass'; this.grindBP.frequency.value = 260; this.grindBP.Q.value = 0.8;
    this.grindG = c.createGain(); this.grindG.gain.value = 0; gs.connect(this.grindBP); this.grindBP.connect(this.grindG); this.grindG.connect(this.out);
    const lfoB = c.createOscillator(); lfoB.frequency.value = 1.7; const lfoBg = c.createGain(); lfoBg.gain.value = 110; lfoB.connect(lfoBg); lfoBg.connect(this.grindBP.frequency); lfoB.start(); this.nodes.push(lfoB);

    this.unsub = onSettings(() => this.apply());
  }

  private apply() {
    if (this.stopped) return;
    const t = this.c.currentTime, k = this.k, v = lvl();
    this.out.gain.setTargetAtTime(v * 1.35, t, 0.05);
    this.rumbleG.gain.setTargetAtTime(0.1 + k * 1.25, t, 0.12);
    this.rumbleLP.frequency.setTargetAtTime(90 + k * 130, t, 0.2);
    this.subG.gain.setTargetAtTime(0.1 + k * 0.7, t, 0.15);
    this.grindG.gain.setTargetAtTime(k * k * 0.5, t, 0.15);
  }

  /** shake — текущая сила дрожи камеры (Game.shake: 0…≈0.45), dt — секунды реального времени */
  update(dt: number, shake: number) {
    if (this.stopped) return;
    this.target = Math.max(0, Math.min(1, shake / 0.4));
    this.k += (this.target - this.k) * Math.min(1, dt * 4);
    this.apply();
    const c = this.c, k = this.k;
    if (k < 0.05) return;
    // осыпающиеся камни — короткие шумовые «щелчки»
    this.tCrack -= dt;
    if (this.tCrack <= 0) { this.tCrack = (0.05 + Math.random() * 0.35) / (0.4 + k * 1.6); this.crack(k); }
    // тяжёлые удары
    this.tBoom -= dt;
    if (this.tBoom <= 0) { this.tBoom = (1.6 + Math.random() * 2.0) / (0.5 + k); this.boom(k); }
    void c;
  }

  private crack(k: number) {
    const c = this.c, t = c.currentTime, len = 0.04 + Math.random() * 0.12;
    const s = c.createBufferSource(); s.buffer = this.noise; s.playbackRate.value = 3 + Math.random() * 4;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 500 + Math.random() * 2600; f.Q.value = 1.2;
    const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime((0.14 + Math.random() * 0.3) * k, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    s.connect(f); f.connect(g); g.connect(this.out); s.start(t, Math.random() * 3, len + 0.05);
  }
  private boom(k: number) {
    const c = this.c, t = c.currentTime, o = c.createOscillator(); o.type = 'sine';
    const f0 = 70 + Math.random() * 25; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(30, t + 0.7);
    const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.9 * k, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
    // «тело» удара — шум с низким фильтром
    const s = c.createBufferSource(); s.buffer = this.noise; const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 220;
    const ng = c.createGain(); ng.gain.setValueAtTime(0, t); ng.gain.linearRampToValueAtTime(0.9 * k, t + 0.015); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    o.connect(g); g.connect(this.out); s.connect(lp); lp.connect(ng); ng.connect(this.out);
    o.start(t); o.stop(t + 1); s.start(t, Math.random() * 3, 0.7);
  }

  /** плавно стихает и освобождает ресурсы */
  stop(fade = 1.6) {
    if (this.stopped) return; this.stopped = true; this.unsub?.();
    const c = this.c, t = c.currentTime;
    this.out.gain.cancelScheduledValues(t); this.out.gain.setTargetAtTime(0, t, fade / 4);
    setTimeout(() => { for (const n of this.nodes) { try { n.stop(); } catch { /* уже остановлен */ } } this.out.disconnect(); }, fade * 1000 + 200);
  }
}
