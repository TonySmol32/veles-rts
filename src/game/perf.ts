import * as THREE from 'three';
import type { Game } from './game';
import { errReport, getErrLog, sessionErrors } from './errors';
import { saveHealth, storageMode } from './saveStore';

/* =====================================================================
   PERFORMANCE MONITOR (клавиша F3)

   Отдельный диагностический слой: обычный DOM, не React. Пока панель закрыта, вся инструментация сводится к одной проверке `enabled`
   (performance.now() и GPU-запросы не вызываются). Панель обновляется 4 раза в секунду и сама почти ничего не стоит.

   Что измеряется:
   • время кадра — по интервалу между вызовами requestAnimationFrame (то, что видит игрок);
   • CPU-секции игрового кадра — performance.now() вокруг AI, юнитов, анимаций, растительности, мира, отправки команд рендера;
   • GPU — ТОЛЬКО через EXT_disjoint_timer_query_webgl2. Если расширения нет (Firefox, часть сборок Chrome/Safari) — «N/A».
     CPU-время отправки команд рендера никогда не выдаётся за GPU-время: в таблице проходов они стоят в разных столбцах;
   • счётчики — renderer.info, обход сцены раз в 250 мс.

   Переключатели оптимизаций (opt) нужны для честного A/B на одном и том же билде: кнопка «Opt» в панели (или F4) включает/выключает их все разом
   и возвращает прежнее («legacy») поведение каждой из них — так до/после сравниваются в одинаковых условиях.
   ===================================================================== */

/** Переключатели оптимизаций (сохраняются в localStorage). true — новое поведение, false — прежнее. */
export const opt = {
  /** фиксированный шаг симуляции 30 Гц + интерполяция отображения вместо «2 подшага на кадр» */
  fixed: true,
  /** пространственная сетка для соседей / поиска целей вместо перебора всех юнитов */
  spatial: true,
  /** кэш результатов поиска цели (0,1 с) для ожидающих воинов, стражей и крестьян */
  acq: true,
  /** обновления карты теней от движения камеры / смены набора деревьев — не чаще 30 раз в секунду */
  shadowCap: true,
  /** отражение воды при неподвижной камере — через кадр (при движении камеры — каждый кадр, как раньше) */
  reflectStill: true,
  /** пересчёт цветов деревьев при смене сезона растягивается на несколько кадров (раньше — всё за один) */
  seasonSlice: true,
  /** отражение воды на «Высоком»: каждый 2-й кадр при движении камеры и каждый 3-й в покое (+ запас по краям кадра вместо перерисовки каждый кадр) */
  reflectLess: true,
  /** LOD зданий: LOD1 / LOD2 (упрощённые сетки с теми же текстурами), дальние дома одного типа — одним InstancedMesh */
  bldLod: true,
  /** тени по дистанции: в карту теней идут только юниты / дома в зоне карты (и не дальше LOD1) */
  shadowDist: true,
  /** программное отсечение закрытого: объекты за горой (рельеф) или за большим зданием не отправляются на GPU */
  occlusion: true,
  /** HDR-буферы постобработки в R11G11B10F / RG16F вместо RGBA16F (вдвое меньше памяти и трафика MSAA, resolve и чтения в post-проходах) */
  hdrPacked: true,
  /** матрицы: статичные модели зданий и аксессуары юнитов не пересчитываются каждый кадр; скрытые / вне кадра поддеревья пропускаются */
  matFreeze: true,
  /** костные матрицы и текстура костей пересчитываются один раз за игровой кадр (раньше — отдельно для отражения воды и основного прохода) */
  skelOnce: true,
  /** мелочь на юнитах (пряжки, наконечники, мелкие детали, < 2 текселей карты теней) не бросает тень: меньше draw call'ов в проходе теней */
  tinyShadow: true,
};
export type OptKey = keyof typeof opt;
const OPT_KEY = 'veles-opt-v1';
try { const raw = localStorage.getItem(OPT_KEY); if (raw) Object.assign(opt, JSON.parse(raw)); } catch { /* ignore */ }
const saveOpt = () => { try { localStorage.setItem(OPT_KEY, JSON.stringify(opt)); } catch { /* ignore */ } };
export const optAllOn = () => (Object.keys(opt) as OptKey[]).every(k => opt[k]);
export function setAllOpt(on: boolean) { for (const k of Object.keys(opt) as OptKey[]) opt[k] = on; saveOpt(); }

/** Идентификаторы CPU-секций */
export const S = { Frame: 0, Sim: 1, AI: 2, Units: 3, Anim: 4, Flora: 5, World: 6, Render: 7, Reflect: 8, Shadow: 9, Scene: 10, Ssao: 11, Bloom: 12, Final: 13, Sfx: 14, N: 15 } as const;
const S_NAMES = ['frame', 'sim', 'ai', 'units', 'anim', 'flora', 'world', 'render', 'reflect', 'shadow', 'scene', 'ssao', 'bloom', 'final', 'sfx'];

/* ---------------------------------------------------------------- GPU timer queries */
class GpuTimer {
  supported = false; reason = 'не инициализировано';
  private gl: WebGL2RenderingContext | null = null; private ext: any = null;
  private cur: WebGLQuery | null = null; private curLabel = ''; private stack: string[] = [];
  private pool: WebGLQuery[] = [];
  private pending: { q: WebGLQuery; label: string; frame: number }[] = [];
  private frames = new Map<number, { sum: Record<string, number>; left: number; closed: boolean }>();
  private frame = 0; private open = false;
  /** сглаженные мс на кадр по меткам и их сумма */
  ms: Record<string, number> = {}; total = 0; has = false; disjoint = 0;

  init(renderer: THREE.WebGLRenderer) {
    try {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (this.gl === gl) return;
      if (this.gl) this.reset(); // новая партия — новый WebGL-контекст: запросы прежнего недействительны
      if (!gl || typeof (gl as any).createQuery !== 'function') { this.reason = 'нужен WebGL2'; return; }
      const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      if (!ext) { this.reason = 'браузер не даёт EXT_disjoint_timer_query_webgl2'; return; }
      this.gl = gl; this.ext = ext; this.supported = true; this.reason = '';
    } catch (e) { this.reason = String(e); }
  }
  /** Забыть контекст и все запросы (смена игры / выход в меню) */
  reset() {
    this.gl = null; this.ext = null; this.supported = false; this.reason = 'не инициализировано';
    this.cur = null; this.stack.length = 0; this.pool.length = 0; this.pending.length = 0; this.frames.clear(); this.open = false;
    this.ms = {}; this.total = 0; this.has = false;
  }
  private sw(label: string | null) {
    const gl = this.gl!, ext = this.ext;
    if (this.cur) {
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      this.pending.push({ q: this.cur, label: this.curLabel, frame: this.frame });
      const f = this.frames.get(this.frame); if (f) f.left++;
      this.cur = null;
    }
    if (label) {
      const q = this.pool.pop() ?? gl.createQuery()!;
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q); this.cur = q; this.curLabel = label;
    }
  }
  begin() { if (!this.supported) return; this.frame++; this.open = true; this.frames.set(this.frame, { sum: {}, left: 0, closed: false }); }
  push(label: string) { if (!this.supported || !this.open) return; this.stack.push(label); this.sw(label); }
  pop() { if (!this.supported || !this.open) return; this.stack.pop(); this.sw(this.stack.length ? this.stack[this.stack.length - 1] : null); }
  end() {
    if (!this.supported || !this.open) return;
    this.stack.length = 0; this.sw(null); this.open = false;
    const f = this.frames.get(this.frame); if (f) f.closed = true;
    this.poll();
  }
  private poll() {
    const gl = this.gl!, ext = this.ext;
    let dis = false;
    try { dis = !!gl.getParameter(ext.GPU_DISJOINT_EXT); } catch { /* ignore */ }
    while (this.pending.length) {
      const p = this.pending[0];
      if (!dis && !gl.getQueryParameter(p.q, gl.QUERY_RESULT_AVAILABLE)) break;
      this.pending.shift();
      const f = this.frames.get(p.frame);
      if (!dis) { const ns = gl.getQueryParameter(p.q, gl.QUERY_RESULT) as number; if (f) f.sum[p.label] = (f.sum[p.label] ?? 0) + ns / 1e6; } else this.disjoint++;
      if (f) f.left--;
      this.pool.push(p.q);
    }
    for (const [id, f] of this.frames) {
      if (f.closed && f.left <= 0) {
        this.frames.delete(id);
        let tot = 0; for (const k in f.sum) tot += f.sum[k];
        if (tot > 0) {
          for (const k in f.sum) this.ms[k] = this.has && this.ms[k] !== undefined ? this.ms[k] + (f.sum[k] - this.ms[k]) * 0.1 : f.sum[k];
          for (const k in this.ms) if (!(k in f.sum)) this.ms[k] *= 0.9;
          this.total = this.has ? this.total + (tot - this.total) * 0.1 : tot; this.has = true;
        }
      } else if (this.frames.size > 40) this.frames.delete(id); // страховка: незакрытые кадры не копятся
    }
    if (this.pending.length > 96) { for (const p of this.pending.splice(0, this.pending.length - 48)) this.pool.push(p.q); }
  }
}

/* ---------------------------------------------------------------- монитор */
interface Capture { name: string; seconds: number; text: string }

class Perf {
  enabled = false; game: Game | null = null; gpu = new GpuTimer();
  /** времена кадра (мс) последних 600 кадров, по кругу */
  private ft = new Float32Array(600); private fn = 0; private fi = 0; private last = 0; sessionMin = 1e9; private worstEver = 0;
  private acc = new Float64Array(S.N); private avg = new Float64Array(S.N); private mx = new Float64Array(S.N);
  /** счётчики последнего кадра */
  calls = 0; tris = 0; geos = 0; texs = 0;
  /** счётчики с редкого обхода сцены */
  cnt = { visObjs: 0, treeInst: 0, vegInst: 0, treesTotal: 0, units: 0, unitsDead: 0, buildings: 0, drawables: 0 };
  captures: Capture[] = [];
  private cap: null | { name: string; t0: number; frames: number[]; cpu: number[]; gpu: number[]; calls: number[]; tris: number[]; units: number[]; bld: number[]; objs: number[] } = null;
  private el: HTMLDivElement | null = null; private pre: HTMLPreElement | null = null; private btnOpt: HTMLButtonElement | null = null; private btnCap: HTMLButtonElement | null = null; private tmr = 0; private toast = '';
  private gpuInfo = '';

  /* ---------- инструментация (почти бесплатна, пока панель закрыта) ---------- */
  /** начало замера секции; 0 — панель закрыта */
  t() { return this.enabled ? performance.now() : 0; }
  add(id: number, t0: number) { if (t0 !== 0) this.acc[id] += performance.now() - t0; }
  gpuPush(label: string) { if (this.enabled) this.gpu.push(label); }
  gpuPop() { if (this.enabled) this.gpu.pop(); }

  /** начало кадра игры (в Game.loop, после проверки hideScene). now — performance.now() */
  frameStart(now: number) {
    if (!this.last) { this.last = now; return 0; }
    const dt = now - this.last; this.last = now;
    if (dt > 0 && dt < 1000) { this.ft[this.fi] = dt; this.fi = (this.fi + 1) % this.ft.length; if (this.fn < this.ft.length) this.fn++; if (dt < this.sessionMin) this.sessionMin = dt; if (dt > this.worstEver) this.worstEver = dt; }
    return this.enabled ? performance.now() : 0;
  }
  /** сброс при выходе в меню: следующий интервал между кадрами не считается */
  idle() { this.last = 0; }

  /** конец кадра игры: фиксируем секции, счётчики renderer.info */
  frameEnd(t0: number) {
    if (!this.enabled || !t0) { return; }
    const a = this.acc; a[S.Frame] = performance.now() - t0;
    const rawCpu = a[S.Frame];
    for (let i = 0; i < S.N; i++) { const v = a[i]; this.avg[i] += (v - this.avg[i]) * 0.08; if (v > this.mx[i]) this.mx[i] = v; else this.mx[i] *= 0.995; a[i] = 0; }
    const g = this.game;
    if (g) { const inf = g.renderer.info; this.calls = inf.render.calls; this.tris = inf.render.triangles; this.geos = inf.memory.geometries; this.texs = inf.memory.textures; }
    if (this.cap) {
      const c = this.cap, dt = this.ft[(this.fi + this.ft.length - 1) % this.ft.length];
      c.frames.push(dt); c.cpu.push(rawCpu); c.gpu.push(this.gpu.supported && this.gpu.has ? this.gpu.total : NaN);
      c.calls.push(this.calls); c.tris.push(this.tris); c.units.push(this.cnt.units); c.bld.push(this.cnt.buildings); c.objs.push(this.cnt.visObjs);
    }
  }
  attach(g: Game) {
    this.game = g;
    if (!this.installed) { this.installed = true; window.addEventListener('keydown', this.onKey, true); (window as any).__velesPerf = this; (window as any).__velesOpt = opt; }
    if (this.enabled) this.gpu.init(g.renderer);
  }
  detach(g: Game) { if (this.game === g) { this.game = null; this.hide(); this.gpu.reset(); } }
  private installed = false;
  private onKey = (e: KeyboardEvent) => {
    if (e.code === 'F3') { e.preventDefault(); e.stopPropagation(); this.toggle(); }
    else if (e.code === 'F4' && this.enabled) { e.preventDefault(); e.stopPropagation(); setAllOpt(!optAllOn()); this.say(optAllOn() ? 'Оптимизации ВКЛ' : 'Оптимизации ВЫКЛ (прежнее поведение)'); this.refresh(); }
  };

  toggle() { if (this.enabled) this.hide(); else this.show(); }
  show() {
    if (!this.game) return;
    this.enabled = true; this.gpu.init(this.game.renderer); this.worstEver = 0; this.sessionMin = 1e9;
    if (!this.gpuInfo) { try { const gl = this.game.renderer.getContext(); const e = gl.getExtension('WEBGL_debug_renderer_info'); this.gpuInfo = e ? String(gl.getParameter(e.UNMASKED_RENDERER_WEBGL)) : 'скрыто браузером'; } catch { this.gpuInfo = '?'; } }
    this.build(); this.refresh(); this.tmr = window.setInterval(() => this.refresh(), 250);
  }
  hide() {
    this.enabled = false; if (this.tmr) { clearInterval(this.tmr); this.tmr = 0; }
    this.el?.remove(); this.el = null; this.pre = null; this.cap = null;
  }
  private say(t: string) { this.toast = t; setTimeout(() => { if (this.toast === t) { this.toast = ''; this.refresh(); } }, 2500); }

  private build() {
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;left:8px;top:8px;z-index:100000;font:11px/1.35 ui-monospace,Consolas,Menlo,monospace;color:#d8e4ee;background:rgba(6,10,14,.82);border:1px solid rgba(160,190,210,.25);border-radius:6px;padding:6px 8px;max-width:440px;pointer-events:none;user-select:none;white-space:pre';
    const pre = document.createElement('pre'); pre.style.cssText = 'margin:0;font:inherit;white-space:pre'; el.appendChild(pre);
    const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:6px;margin-top:6px;pointer-events:auto;flex-wrap:wrap';
    const mk = (label: string, fn: () => void) => { const b = document.createElement('button'); b.textContent = label; b.style.cssText = 'font:inherit;color:#d8e4ee;background:#1b2a36;border:1px solid #3a5468;border-radius:4px;padding:1px 7px;cursor:pointer'; b.addEventListener('click', e => { e.stopPropagation(); fn(); }); b.addEventListener('mousedown', e => e.stopPropagation()); b.addEventListener('pointerdown', e => e.stopPropagation()); row.appendChild(b); return b; };
    mk('Копировать отчёт', () => { void this.copy(); });
    this.btnOpt = mk('', () => { setAllOpt(!optAllOn()); this.say(optAllOn() ? 'Оптимизации ВКЛ' : 'Оптимизации ВЫКЛ'); this.refresh(); });
    this.btnCap = mk('', () => { if (this.cap) this.finishCapture(); else this.startCapture(); this.refresh(); });
    mk('✕', () => this.hide());
    el.appendChild(row); document.body.appendChild(el); this.el = el; this.pre = pre;
  }

  /* ---------- захват: усреднённые значения за интервал в одинаковых условиях ---------- */
  startCapture() { this.cap = { name: `захват ${this.captures.length + 1}`, t0: performance.now(), frames: [], cpu: [], gpu: [], calls: [], tris: [], units: [], bld: [], objs: [] }; }
  private finishCapture() {
    const c = this.cap; if (!c) return; this.cap = null;
    const n = c.frames.length; if (n < 5) { this.say('захват слишком короткий'); return; }
    const sec = (performance.now() - c.t0) / 1000, mean = (a: number[]) => { let s = 0, k = 0; for (const v of a) if (Number.isFinite(v)) { s += v; k++; } return k ? s / k : NaN; };
    const sorted = [...c.frames].sort((a, b) => a - b), pct = (p: number) => sorted[Math.min(n - 1, Math.floor(n * p))];
    const worst = sorted.slice(Math.floor(n * 0.99)), low1 = 1000 / mean(worst.length ? worst : [sorted[n - 1]]);
    const avgFt = mean(c.frames), f = (v: number, d = 2) => Number.isFinite(v) ? v.toFixed(d) : 'N/A';
    const text = `${c.name}: ${sec.toFixed(0)} с, ${n} кадров · FPS ${f(1000 / avgFt, 1)} · кадр ср. ${f(avgFt)} мс · p95 ${f(pct(0.95))} мс · p99 ${f(pct(0.99))} мс · 1% low ${f(low1, 1)} FPS · макс ${f(sorted[n - 1])} мс`
      + ` · CPU ${f(mean(c.cpu))} мс · GPU ${f(mean(c.gpu))} мс · dc ${f(mean(c.calls), 0)} · △ ${f(mean(c.tris) / 1000, 0)}k · юнитов ${f(mean(c.units), 0)} · зданий ${f(mean(c.bld), 0)} · объектов в кадре ${f(mean(c.objs), 0)} · opt=${optAllOn() ? 'ВКЛ' : opt.fixed || opt.spatial ? 'частично' : 'ВЫКЛ'}`;
    this.captures.push({ name: c.name, seconds: sec, text }); if (this.captures.length > 12) this.captures.shift();
    this.say('захват сохранён — он попадёт в отчёт');
  }

  /* ---------- статистика кадра ---------- */
  private stats() {
    const n = this.fn; if (!n) return null;
    const a = Array.from(this.ft.subarray(0, n)), s = [...a].sort((x, y) => x - y);
    let sum = 0; for (const v of a) sum += v;
    const avg = sum / n, p95 = s[Math.min(n - 1, Math.floor(n * 0.95))], p99 = s[Math.min(n - 1, Math.floor(n * 0.99))];
    const worstN = Math.max(1, Math.ceil(n * 0.01)); let ws = 0; for (let i = n - worstN; i < n; i++) ws += s[i];
    const recent = Array.from({ length: Math.min(n, 12) }, (_, i) => this.ft[(this.fi - 1 - i + this.ft.length * 2) % this.ft.length]);
    const cur = recent.reduce((p, c) => p + c, 0) / recent.length;
    return { n, fps: 1000 / cur, ft: cur, avgFps: 1000 / avg, avg, minFps: 1000 / s[n - 1], low1: 1000 / (ws / worstN), p95, p99, max: s[n - 1] };
  }

  /** обход сцены: видимые объекты, экземпляры деревьев и прочей растительности */
  private scan() {
    const g = this.game; if (!g) return;
    const c = this.cnt, fr = g.frustum; c.visObjs = 0; c.treeInst = 0; c.vegInst = 0; c.drawables = 0;
    const w = g.world as any, trees = new Set<unknown>([...(w.tMesh ?? []), ...(w.fMesh ?? []), ...(w.fSh ?? [])]);
    const walk = (o: THREE.Object3D) => {
      if (!o.visible) return;
      const m = o as THREE.Mesh & { isInstancedMesh?: boolean; count?: number };
      if (m.isMesh || (o as any).isSprite || (o as any).isPoints || (o as any).isLine) {
        c.drawables++;
        let inView = true;
        if (o.frustumCulled) { try { inView = fr.intersectsObject(o as any); } catch { inView = true; } }
        if (inView) {
          if (m.isInstancedMesh) { const k = m.count ?? 0; if (k > 0) { c.visObjs++; if (trees.has(o)) c.treeInst += k; else c.vegInst += k; } }
          else c.visObjs++;
        }
      }
      for (let i = 0; i < o.children.length; i++) walk(o.children[i]);
    };
    walk(g.scene);
    c.treesTotal = (w.trees?.length ?? 0); c.units = 0; c.unitsDead = 0;
    for (const u of g.units) { if (u.dead) c.unitsDead++; else c.units++; }
    c.buildings = g.buildings.filter(b => !b.dead).length + g.enemyBuildings.length;
  }

  private f(v: number, d = 2) { return Number.isFinite(v) ? v.toFixed(d) : 'N/A'; }
  /** текст панели (он же — основа отчёта) */
  private text(full: boolean): string {
    const g = this.game, st = this.stats(), f = (v: number, d = 2) => this.f(v, d), pad = (s: string, n: number) => (s + ' '.repeat(n)).slice(0, n), a = this.avg, gp = this.gpu;
    const L: string[] = [];
    if (!g || !st) return 'Нет данных (игра не запущена)';
    L.push(`VELES RTS · Performance Monitor${this.toast ? '   ★ ' + this.toast : ''}`);
    L.push(`FPS ${f(st.fps, 0)}  (ср. ${f(st.avgFps, 0)} · мин ${f(st.minFps, 0)} · 1% low ${f(st.low1, 0)})`);
    L.push(`Кадр ${f(st.ft)} мс  (ср. ${f(st.avg)} · p95 ${f(st.p95)} · p99 ${f(st.p99)} · макс ${f(st.max)})  окно ${st.n} кадров`);
    L.push('— CPU (игровой кадр, мс; ср. / пик) —');
    const row = (name: string, id: number) => L.push(`${pad(name, 22)}${pad(f(a[id]), 7)} / ${f(this.mx[id])}`);
    row('Весь кадр (CPU)', S.Frame); row('Симуляция (шаги)', S.Sim); row('  AI + движение + бой', S.AI); row('  объекты мира (шаг)', S.World);
    row('Юниты (визуал, всего)', S.Units); row('  из них анимации (rig)', S.Anim); row('Растительность/лес', S.Flora); row('Звук (sfx.update)', S.Sfx); row('Отправка рендера (CPU)', S.Render);
    L.push(`— GPU${gp.supported ? '' : ' (N/A: ' + gp.reason + ')'} / отправка команд CPU, мс —`);
    const gm = (k: string) => gp.supported && gp.has ? f(gp.ms[k] ?? 0) : 'N/A';
    const prow = (name: string, k: string, cpuId: number) => L.push(`${pad(name, 22)}GPU ${pad(gm(k), 6)} │ CPU-submit ${f(a[cpuId])}`);
    prow('Water reflection', 'reflect', S.Reflect); prow('Shadow pass', 'shadow', S.Shadow); prow('Основной рендер*', 'scene', S.Scene);
    prow('SSAO (3 прохода)', 'ssao', S.Ssao); prow('Bloom (7 проходов)', 'bloom', S.Bloom); prow('Финальный post', 'final', S.Final);
    L.push(`${pad('GPU кадр (сумма)', 22)}${gp.supported && gp.has ? f(gp.total) + ' мс' : 'N/A'}${gp.disjoint ? `  (сбоев таймера: ${gp.disjoint})` : ''}`);
    L.push('  * основной рендер = сцена в MSAA-буфер + resolve (тени — отдельной строкой)');
    const c = this.cnt, pr = g.renderer.getPixelRatio();
    L.push('— Рендер —');
    L.push(`Draw calls ${this.calls} · Triangles ${(this.tris / 1000).toFixed(0)}k · Геометрий ${this.geos} · Текстур ${this.texs}`);
    if (g.usePost && g.post) { const ps = g.post.stats(); if (ps) L.push(`Post-буферы: ${ps.mb.toFixed(0)} МБ видеопамяти (${ps.fmt}, сцена ${ps.w}×${ps.h}, MSAA ×${ps.samples}${ps.ao ? ', SSAO' : ''})`); }
    L.push(`Объектов в кадре ${c.visObjs} (из ${c.drawables}) · деревьев ${c.treeInst} (в мире ${c.treesTotal}) · трава/флора/камни ${c.vegInst}`);
    L.push(`Юнитов ${c.units}${c.unitsDead ? ` (+${c.unitsDead} павших)` : ''} · зданий ${c.buildings} · pixelRatio ${pr.toFixed(2)} · ${g.renderer.domElement.width}×${g.renderer.domElement.height}`);
    L.push(`Шаг симуляции: ${opt.fixed ? '30 Гц + интерполяция' : 'прежний (2 подшага/кадр)'} · скорость ×${g.speed}${g.paused ? ' · ПАУЗА' : ''}`);
    L.push(`Opt: fixed ${+opt.fixed} spatial ${+opt.spatial} acq ${+opt.acq} shadowCap ${+opt.shadowCap} reflStill ${+opt.reflectStill} seasonSlice ${+opt.seasonSlice} reflLess ${+opt.reflectLess} bldLod ${+opt.bldLod} shadowDist ${+opt.shadowDist} occl ${+opt.occlusion} hdrPacked ${+opt.hdrPacked} matFreeze ${+opt.matFreeze} skelOnce ${+opt.skelOnce} tinyShadow ${+opt.tinyShadow}`);
    // журнал ошибок (errors.ts, localStorage veles-errlog): в панели — счётчик и две последние, в отчёте («Копировать отчёт») — все 30
    const errs = getErrLog();
    L.push(`— Ошибки: ${errs.length} в журнале (за сессию ${sessionErrors.count}) · сохранения: ${storageMode()}${saveHealth.failed ? ' · ⚠ ЗАПИСЬ НЕ УДАЛАСЬ' : ''} —`);
    if (!full) for (const e of errs.slice(-2)) L.push(`  ${e.kind}${e.where ? ' @' + e.where : ''}${e.n && e.n > 1 ? ' ×' + e.n : ''}: ${e.msg}`.slice(0, 74));
    if (full) {
      L.push(errReport());
      L.push(`GPU: ${this.gpuInfo}`); L.push(`UA: ${navigator.userAgent}`); L.push(`Время: ${new Date().toISOString()}`);
      if (this.captures.length) { L.push('— Захваты —'); for (const k of this.captures) L.push(k.text); }
    }
    if (this.cap) L.push(`● идёт захват: ${((performance.now() - this.cap.t0) / 1000).toFixed(0)} с, ${this.cap.frames.length} кадров`);
    return L.join('\n');
  }
  private refresh() {
    if (!this.enabled || !this.pre) return;
    this.scan(); this.pre.textContent = this.text(false);
    if (this.btnOpt) this.btnOpt.textContent = optAllOn() ? 'Opt: ВКЛ' : 'Opt: ВЫКЛ';
    if (this.btnCap) this.btnCap.textContent = this.cap ? 'Стоп захват' : 'Захват';
  }
  async copy() {
    this.scan(); const t = this.text(true);
    try { await navigator.clipboard.writeText(t); this.say('отчёт скопирован'); }
    catch { const ta = document.createElement('textarea'); ta.value = t; ta.style.cssText = 'position:fixed;left:-9999px'; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); this.say('отчёт скопирован'); } catch { this.say('не удалось скопировать — см. консоль'); console.log(t); } ta.remove(); }
    this.refresh();
  }
  /** для консоли / автотестов */
  report() { this.scan(); return this.text(true); }
  sectionAvg(id: number) { return this.avg[id]; }
  names() { return S_NAMES; }
}

export const perf = new Perf();
