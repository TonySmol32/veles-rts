import { settings, onSettings } from '../settings';
import type { Recipe } from './recipe';
import { loadSamples } from './samples';
import { newPose, poseFromMatrix, spatialize, type Pose, type Spat, type SpatialOpts } from './spatialMath';
import { connectSpatial } from './chain';

/* =====================================================================
   ЗВУКОВОЙ ДВИЖОК

   • Один AudioContext, создаётся и «будится» с первого жеста пользователя (политика автозапуска браузеров).
   • Цепочка звука «на земле»:
       голос → громкость по расстоянию → срез верхов (воздух) → PannerNode (HRTF: право/лево, верх/низ, спереди/сзади)
             → [лёгкий баланс для колонок] → общий регулятор → фильтры микса → компрессор-ограничитель → колонки
                    ╰→ отправка в «эхо местности» (луг, лес, горы, болото)
   • Слушатель — КАМЕРА: её положение и ориентация берутся из camera.matrixWorld каждый кадр (см. spatialMath.ts).
     Камеру можно двигать, вращать, наклонять, поднимать и опускать — звук следует за ней: направление, расстояние,
     «воздух» и эхо пересчитываются для каждого нового звука, а длинные звуки считаются в момент старта.
   • play2D — звук интерфейса (без места в мире).
   • Громкость: ползунки настроек × калибровка уровней (MASTER_K, BUS_DB здесь; TRIM_DB по записям — в samples.ts).
   ===================================================================== */

export type Bus = 'ui' | 'voice' | 'world' | 'ambient';
export type Env = 'meadow' | 'forest' | 'rock' | 'swamp' | 'hall';

/* ---------- КАЛИБРОВКА УРОВНЕЙ ----------
   Записи подготовлены с одинаковой средней громкостью (≈ −21 дБFS), как и музыка (≈ −24 дБFS при ползунке 0.6).
   Раньше поверх этого шёл общий множитель ×1.5, а у петуха и волка — ещё ×2.4, поэтому эффекты звучали вровень с музыкой и громче.
   Теперь эффекты — «слой поверх музыки»: общий множитель MASTER_K (−6 дБ к прежнему; с учётом новой кривой расстояния и HRTF
   обычные эффекты — ≈ −9 дБ), дальше баланс по записям (TRIM_DB в samples.ts: выбор зданий, старт стройки, петух, волк — отдельно). */
const MASTER_K = 0.75;
/** подстройка шин (дБ) поверх ползунков (0 — только ползунок) */
const BUS_DB: Record<Bus, number> = { ui: 0, voice: 0, world: 0, ambient: 0 };

let ctx: AudioContext | null = null;
let master: GainNode;
const revs: Partial<Record<Env, ConvolverNode>> = {};
let active = 0;
const MAX_ACTIVE = 44;

const curve = (v: number) => { v = Math.max(0, Math.min(1, v)); return v * v; };
const db2lin = (db: number) => Math.pow(10, db / 20);
const busVol = (b: Bus) => curve(b === 'ui' ? settings.sfxUiVolume : b === 'voice' ? settings.sfxVoiceVolume : b === 'world' ? settings.sfxWorldVolume : settings.sfxAmbientVolume) * db2lin(BUS_DB[b]);

export const getCtx = () => ctx;
/** можно ли сейчас играть звуки */
export function ready(): boolean { return !!ctx && ctx.state === 'running' && settings.sfx && settings.sfxVolume > 0.001; }

/* ---------- слушатель (камера) ---------- */
export const L: Pose & { tx: number; tz: number; dist: number; wetMul: number } = { ...newPose(), tx: 0, tz: 0, dist: 33, wetMul: 1 };
/** вызывается каждый кадр: матрица камеры (camera.matrixWorld.elements), точка обзора и расстояние до неё */
export function setListener(matrixWorld: ArrayLike<number>, tx: number, tz: number, dist: number) {
  poseFromMatrix(L, matrixWorld);
  L.tx = tx; L.tz = tz; L.dist = dist;
}

/** по координатам мира — какое здесь эхо (задаётся игрой: зависит от района и сезона) */
let envFn: ((x: number, z: number) => Env) | null = null;
export function setEnvFn(fn: ((x: number, z: number) => Env) | null) { envFn = fn; }
export function setWetMul(v: number) { L.wetMul = v; }

/* ---------- создание контекста ---------- */
function create() {
  const AC: typeof AudioContext | undefined = window.AudioContext || (window as any).webkitAudioContext;
  if (!AC) return;
  try { ctx = new AC({ latencyHint: 'interactive' }); } catch { ctx = null; return; }
  master = ctx.createGain();
  // «клей» и защита от перегруза: срабатывает только в большом бою, обычные звуки её не трогают
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -22; comp.knee.value = 18; comp.ratio.value = 3.5; comp.attack.value = 0.004; comp.release.value = 0.25;
  // мягкий «потолок» верхов на всём миксе: ничего слишком высокого и режущего слух
  const shelf = ctx.createBiquadFilter(); shelf.type = 'highshelf'; shelf.frequency.value = 4500; shelf.gain.value = -5;
  const ceil = ctx.createBiquadFilter(); ceil.type = 'lowpass'; ceil.frequency.value = 11000; ceil.Q.value = 0.5;
  master.connect(shelf); shelf.connect(ceil); ceil.connect(comp); comp.connect(ctx.destination);
  applyMaster(true);
  loadSamples(ctx); // записанные звуки (public/audio/sfx)
}

function applyMaster(instant = false) {
  if (!ctx) return;
  const v = settings.sfx ? curve(settings.sfxVolume) * MASTER_K : 0;
  if (instant) master.gain.value = v; else master.gain.setTargetAtTime(v, ctx.currentTime, 0.04);
}

const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'] as const;
function unlock() {
  if (!ctx) create();
  if (!ctx) return;
  if (ctx.state === 'suspended' && !document.hidden) ctx.resume().catch(() => { /* ждём следующего жеста */ });
  if (ctx.state === 'running') for (const e of GESTURES) window.removeEventListener(e, unlock, true);
}

/** один раз при старте приложения */
export function initEngine() {
  if (typeof window === 'undefined') return;
  for (const e of GESTURES) window.addEventListener(e, unlock, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend().catch(() => {}); else ctx.resume().catch(() => {});
  });
  onSettings(() => applyMaster());
}

/* ---------- реверберация: импульсные характеристики «местности» ---------- */
interface IRSpec { len: number; decay: number; dark: number; early: number[]; earlyAmp: number }
const IR: Record<Env, IRSpec> = {
  meadow: { len: 1.5, decay: 3.4, dark: 0.45, early: [0.045, 0.09, 0.15], earlyAmp: 0.5 },                       // открытое поле: мягкое, лёгкое эхо
  forest: { len: 1.0, decay: 5.6, dark: 0.7, early: [0.02, 0.035, 0.05, 0.07, 0.095, 0.12, 0.15, 0.18], earlyAmp: 0.4 }, // лес: частые отражения от стволов, тёплый «ватный» хвост
  rock: { len: 3.0, decay: 1.9, dark: 0.25, early: [0.16, 0.34, 0.58, 0.83], earlyAmp: 1.1 },                    // горы: отчётливое эхо
  swamp: { len: 0.7, decay: 7.5, dark: 0.85, early: [0.03], earlyAmp: 0.2 },                                    // болото: глухо, всё поглощено
  hall: { len: 2.1, decay: 2.7, dark: 0.2, early: [0.02, 0.04, 0.07], earlyAmp: 0.35 },                          // «пластина» для интерфейса
};

function makeIR(c: AudioContext, s: IRSpec): AudioBuffer {
  const sr = c.sampleRate, n = Math.floor(sr * s.len);
  const buf = c.createBuffer(2, n, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let y = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr, k = t / s.len;
      const e = Math.exp(-t * s.decay) * Math.min(1, t / 0.012); // плавное начало — без щелчка
      const a = 0.85 - (0.85 - (1 - s.dark) * 0.5) * Math.min(1, k * 1.6) - 0.05; // фильтр темнеет к хвосту
      const x = Math.random() * 2 - 1;
      y += (x - y) * Math.max(0.04, a);
      d[i] = y * e;
    }
    for (const te of s.early) {
      const j = Math.floor((te * (1 + (ch ? 0.07 : -0.05))) * sr);
      for (let q = 0; q < 24 && j + q < n; q++) d[j + q] += (Math.random() * 2 - 1) * s.earlyAmp * (1 - q / 24) * 0.9;
    }
  }
  return buf;
}

function rev(env: Env): ConvolverNode | null {
  if (!ctx) return null;
  let r = revs[env];
  if (!r) {
    r = ctx.createConvolver(); r.buffer = makeIR(ctx, IR[env]);
    const out = ctx.createGain(); out.gain.value = 0.9;
    r.connect(out); out.connect(master);
    revs[env] = r;
  }
  return r;
}

/* ---------- ограничение частоты одинаковых звуков ---------- */
const last = new Map<string, number>();
/** true — можно играть; false — такой звук только что звучал */
export function gate(key: string, ms: number): boolean {
  const now = performance.now(), p = last.get(key) ?? -1e9;
  if (now - p < ms) return false;
  last.set(key, now);
  return true;
}

/** ручка звука: позволяет плавно заглушить его раньше срока (например, выбрали другое здание) */
export interface Voice { stop(fade?: number): void }

/* ---------- звук интерфейса ---------- */
export interface Play2D { bus?: Bus; vol?: number; delay?: number; /** уровень эха 0…1 */ rev?: number; env?: Env; pan?: number; life?: number; prio?: number }
export function play2D(fn: Recipe, o: Play2D = {}) {
  if (!ready()) return;
  const bus = o.bus ?? 'ui', vb = busVol(bus);
  if (vb < 0.001) return;
  if (active >= MAX_ACTIVE && !o.prio) return;
  const c = ctx!, t = c.currentTime + 0.012 + (o.delay ?? 0);
  const g = c.createGain(); g.gain.value = (o.vol ?? 1) * vb;
  let head: AudioNode = g;
  if (o.pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = o.pan; g.connect(p); head = p; }
  head.connect(master);
  if (o.rev && settings.sfxSpatial) {
    const r = rev(o.env ?? 'hall');
    if (r) { const s = c.createGain(); s.gain.value = o.rev; g.connect(s); s.connect(r); }
  }
  fn(c, g, t);
  hold(o.life ?? 1.6);
}

/* ---------- звук «на земле» ---------- */
export interface PlayAt extends SpatialOpts {
  bus?: Bus; vol?: number; delay?: number; env?: Env;
  life?: number; prio?: number;
}

/** все расчёты положения звука относительно камеры (см. spatialMath.ts); null — звук слишком далёк и не слышен */
export const spatial = (x: number, y: number, z: number, o: SpatialOpts = {}): Spat | null => spatialize(L, x, y, z, o);

export function playAt(x: number, y: number, z: number, fn: Recipe, o: PlayAt = {}): Voice | null {
  if (!ready()) return null;
  const bus = o.bus ?? 'world', vb = busVol(bus);
  if (vb < 0.001) return null;
  const sp = spatialize(L, x, y, z, o);
  if (!sp) return null;
  if (active >= MAX_ACTIVE && !o.prio) return null;
  if (bus === 'ambient' && active > 30) return null;
  const c = ctx!, t = c.currentTime + 0.01 + (settings.sfxSpatial ? sp.delay : 0) + (o.delay ?? 0);
  const g = c.createGain(); g.gain.value = (o.vol ?? 1) * sp.att * vb;
  if (settings.sfxSpatial) {
    const lp = connectSpatial(c, g, sp, settings.sfxHrtf, master, settings.sfxSwapLR); // срез верхов → PannerNode (направление) → [баланс] → микс
    const env = o.env ?? envFn?.(x, z) ?? 'meadow';
    const r = rev(env);
    const wet = sp.wet * L.wetMul * (env === 'swamp' ? 0.7 : 1) * (o.range && o.range > 1.5 ? 1.25 : 1);
    if (r && wet > 0.01) { const s = c.createGain(); s.gain.value = wet; lp.connect(s); s.connect(r); }
  } else g.connect(master);
  fn(c, g, t);
  hold(o.life ?? 1.3);
  return {
    stop(fade = 0.15) {
      const now = c.currentTime;
      g.gain.cancelScheduledValues(now); g.gain.setTargetAtTime(0, now, Math.max(0.01, fade / 4));
    },
  };
}

function hold(sec: number) { active++; setTimeout(() => { active = Math.max(0, active - 1); }, sec * 1000); }
export const activeVoices = () => active;
