import { settings, onSettings } from './settings';
import { LOAD_KEY } from './saveStore';

/* =====================================================================
   МУЗЫКА (OST «Велеса»)

   • Главное меню: «veles-main-theme.mp3» играет по кругу с момента открытия игры.
   • Как только начинается загрузка («Новая игра», «Продолжить», «Загрузить») — startGameMusic():
     главная тема плавно затихает, а OST стартует со СЛУЧАЙНОГО трека из четырёх (veles-ost-1…4);
     дальше треки идут по кругу по порядку — с того, с которого началось (3 → 4 → 1 → 2 …).
   • СТЫК ТРЕКОВ без тишины. У OST две «деки» (два <audio>): пока играет одна, вторая заранее подгружает следующий трек.
     За XFADE секунд до конца первая плавно (по равной мощности) уходит, а вторая так же плавно входит — музыка не прерывается.
     Если следующий трек вдруг не успел загрузиться, текущий продолжает звучать на полной громкости, пока тот не заиграет
     (и стык начнётся заранее, на LOAD_MARGIN секунд раньше). Если трек закончился сам (ended) — следующий стартует сразу.
   • САМОВОССТАНОВЛЕНИЕ. Раз в WATCHDOG_MS «сторож» проверяет, что музыка, которая должна играть, действительно звучит:
     – элемент в ошибке (сеть, 5xx) → перезагрузка того же трека с того же места, на третий раз — следующий трек
       (повторы с нарастающей паузой 0.6 → 15 с; игрок кликнул / вернулся на вкладку — пробуем сразу);
     – время не идёт STALL_LIMIT секунд (зависший запрос, обрыв сети) → то же самое;
     – следующий трек не заиграл за PENDING_LIMIT секунд → стык пересоздаётся;
     – элемент на паузе / закончился, хотя музыка включена и вкладка видна → запускаем;
     – контекст Web Audio уснул (Safari «interrupted», автозапуск) → будим; громкость «залипла» на нуле → возвращаем.
   • Все плавные переходы (затухание, нарастание, стык) расписаны на аудио-потоке Web Audio (GainNode):
     они идут ровно, даже когда основной поток занят созданием мира и экран «замирает».
   • Браузеры запрещают звук до первого действия игрока: сначала пробуем сразу, если не вышло — стартуем с первого
     клика / касания / нажатия клавиши. Если игрок нажал «Новая игра» раньше, чем заиграла главная тема, — сразу OST.
   • Включение и громкость — в настройках (settings.music / settings.musicVolume). Вкладка скрыта — пауза.
   • Адреса файлов — относительно страницы (document.baseURI): работает и в подпапке (GitHub Pages).
   ===================================================================== */

const MUSIC_VER = '2'; // поднимать при замене файлов (иначе браузер отдаст старые из кэша)
const MENU_TRACK = 'audio/music/veles-main-theme.mp3';
const OST_TRACKS = [1, 2, 3, 4].map(i => `audio/music/veles-ost-${i}.mp3`);
const NEW_KEY = 'veles-new-game'; // как в App.tsx / GameApp.tsx: страница перезапущена «Новой игрой» — меню пропущено

const MENU_FADE_IN = 0.04;    // нарастание главной темы при открытии, сек: практически мгновенно — вступление звучит сразу и целиком (раньше 0.45 с «съедали» тихое начало)
const MENU_START = 2.565;     // в самом файле главной темы ≈2.574 с тишины в начале (и столько же в конце) — пропускаем её до первого звука, музыка начинается сразу
const MENU_TAIL = 2.55;       // тишина в конце файла: на круге перепрыгиваем её
const TITLE_AT = 143;         // с какой секунды главной темы начинается припев (2:23) — звучит на заставке с названием игры
const TITLE_FADE_IN = 1.4;
const TITLE_OST_OUT = 1.8;
const MAP_FADE_IN = 0.7;      // карта земель: тема поднимается мягко, OST поселения к этому времени уже ушёл
const MENU_FADE_OUT = 3.2;    // затихание главной темы, когда началась загрузка
const OST_DELAY = 1.1;        // OST начинает нарастать, когда главная тема уже наполовину стихла
const OST_FADE_IN = 4.0;      // первое нарастание OST
const RESUME_FADE_IN = 1.2;   // нарастание после паузы (вкладка снова видна / музыку включили)
const XFADE = 4.0;            // перекрытие двух треков на стыке, сек
const XFADE_MIN = 0.3;        // «аварийный» стык (трек закончился, а следующий ещё не играет): короткое нарастание, чтобы не щёлкнуло
const PRELOAD_AFTER = 10;     // текущий трек сыграл столько секунд — начинаем подгружать следующий (не мешаем загрузке игры на старте)
const LOAD_MARGIN = 8;        // следующий трек ещё не подгружен — начинаем стык на столько секунд раньше
const WATCHDOG_MS = 1500;     // период проверки «сторожа»
const STALL_LIMIT = 10;       // секунд без движения времени → считаем, что трек завис
const PENDING_LIMIT = 8;      // секунд ожидания старта следующего трека → пробуем заново
const RETRY_MIN = 600;        // пауза перед повторной попыткой после сбоя, мс; дальше растёт ×1.7 до RETRY_MAX (не долбим сервер, но и не сдаёмся)
const RETRY_MAX = 15000;
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'] as const;

type Mode = 'menu' | 'game' | 'title' | 'map';
interface Chan {
  el: HTMLAudioElement;
  gain: GainNode | null;
  idx: number;       // какой трек OST загружен в эту деку (−1 — никакой)
  level: number;     // целевой уровень 0…1
  rampEnd: number;   // performance.now(), когда закончится текущее плавное изменение уровня
  timer: number;     // запасной путь без Web Audio: таймер плавного изменения громкости
  badUntil: number;  // дека не смогла подгрузить трек — до этого момента не пробуем снова
}

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let menuCh: Chan;
let osts: Chan[] = [];  // две деки OST
let cur = 0;            // какая из них «текущая»
let mode: Mode = 'menu';
let failures = 0;       // подряд не удавшихся запусков / восстановлений
let nextTryAt = 0;      // performance.now(), раньше которого повторную попытку после сбоя не делаем
let inited = false;
const learned: number[] = []; // настоящая длительность трека, узнанная по ended (на случай неверного duration у браузера)
/** стык треков: active — идёт (ждём старта следующего или перекрытие), begun — следующий уже заиграл и перекрытие началось */
const xf = { active: false, begun: false, since: 0, token: 0 };

const url = (p: string) => new URL(`${p}?v=${MUSIC_VER}`, document.baseURI).href;
/** временное приглушение сюжетом (вступительная катсцена): множитель к громкости по ползунку, 1 — без приглушения */
let duck = 1;
/** громкость по ползунку: квадратичная кривая — на слух ползунок ведёт себя равномерно */
const userGain = () => (settings.music ? Math.pow(Math.max(0, Math.min(1, settings.musicVolume)), 2) * duck : 0);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const N = OST_TRACKS.length;
const norm = (i: number) => ((i % N) + N) % N;
const nextIdx = (i: number) => norm(i + 1);
const deck = () => osts[cur];
const idle = () => osts[1 - cur];
const active = () => (mode === 'game' ? deck() : menuCh);
const allChans = () => [menuCh, ...osts];
const canTry = () => performance.now() >= nextTryAt;
const backoff = () => Math.min(RETRY_MAX, RETRY_MIN * Math.pow(1.7, Math.min(failures, 10)));
function noteFailure() { failures++; nextTryAt = performance.now() + backoff(); }
function clearFailures() { failures = 0; nextTryAt = 0; }
/** музыка сейчас должна звучать */
let hushed = false; // музыка нарочно приглушена сюжетом (заставка обучения): «сторож» её не возобновляет
const wanted = () => inited && settings.music && !document.hidden && !hushed;

function makeChan(loop: boolean): Chan {
  const el = new Audio();
  el.loop = loop; el.preload = 'auto';
  let gain: GainNode | null = null;
  if (ctx && master) {
    try { const src = ctx.createMediaElementSource(el); gain = ctx.createGain(); gain.gain.value = 0; src.connect(gain); gain.connect(master); } catch { gain = null; }
  }
  if (!gain) el.volume = 0; // запасной путь без Web Audio: громкость самого элемента
  return { el, gain, idx: -1, level: 0, rampEnd: 0, timer: 0, badUntil: 0 };
}

function stopTimer(ch: Chan) { if (ch.timer) { window.clearInterval(ch.timer); ch.timer = 0; } }

/** плавное изменение уровня канала (0…1) за sec секунд; расписывается на аудио-часах и не зависит от кадров страницы.
    equalPower — кривая «равной мощности» для стыков (сумма громкостей двух треков не проседает и не «горбатится») */
function ramp(ch: Chan, to: number, sec: number, o: { delay?: number; from?: number; equalPower?: boolean } = {}) {
  const delay = o.delay ?? 0, eq = !!o.equalPower, dur = Math.max(0.02, sec);
  stopTimer(ch);
  const from = o.from ?? (ch.gain ? ch.gain.gain.value : ch.level);
  ch.level = to; ch.rampEnd = performance.now() + (delay + dur) * 1000;
  const shape = (x: number) => (!eq ? x : to >= from ? Math.sin((x * Math.PI) / 2) : 1 - Math.cos((x * Math.PI) / 2));
  if (ch.gain && ctx) {
    const p = ch.gain.gain, now = ctx.currentTime, t0 = now + delay, steps = eq ? 32 : 1;
    p.cancelScheduledValues(now);
    p.setValueAtTime(from, now);
    if (delay > 0) p.setValueAtTime(from, t0);
    for (let i = 1; i <= steps; i++) p.linearRampToValueAtTime(from + (to - from) * shape(i / steps), t0 + (dur * i) / steps);
  } else {
    const t0 = performance.now() + delay * 1000;
    const step = () => {
      const x = clamp01((performance.now() - t0) / (dur * 1000));
      ch.el.volume = clamp01((from + (to - from) * shape(x)) * userGain());
      if (x >= 1) stopTimer(ch);
    };
    ch.timer = window.setInterval(step, 50); step();
  }
}
/** мгновенно выставить уровень канала */
function setLevel(ch: Chan, v: number) {
  stopTimer(ch); ch.level = v; ch.rampEnd = 0;
  if (ch.gain && ctx) { const p = ch.gain.gain; p.cancelScheduledValues(ctx.currentTime); p.setValueAtTime(v, ctx.currentTime); }
  else ch.el.volume = clamp01(v * userGain());
}

function applyMaster() {
  const g = userGain();
  if (master && ctx) { master.gain.cancelScheduledValues(ctx.currentTime); master.gain.setTargetAtTime(g, ctx.currentTime, 0.08); }
  else for (const ch of allChans()) if (!ch.timer) ch.el.volume = clamp01(ch.level * g);
}

const resumeCtx = () => { if (ctx && ctx.state !== 'running') ctx.resume().catch(() => { /* ждём жеста */ }); };

/** запускает воспроизведение канала с нарастанием; если браузер не разрешает — тихо ждём жеста игрока */
function startChan(ch: Chan, fadeSec: number, delay = 0) {
  resumeCtx();
  setLevel(ch, 0);
  ramp(ch, 1, fadeSec, { delay, from: 0 });
  ch.el.play().catch(() => { /* автозапуск запрещён — повторим с первого жеста (слушатели остаются) */ });
}

/* ---------- предзагрузка треков целиком ---------- */
const blobs = new Map<number, string>();   // номер трека → blob:-адрес уже скачанного файла
const fetching = new Set<number>();
const fetchBad = new Map<number, number>(); // трек не скачался — до этого момента не пробуем снова
const trackSrc = (i: number) => blobs.get(norm(i)) ?? url(OST_TRACKS[norm(i)]);
/** Скачивает трек целиком в память. Готовый blob подставляется в свободную деку — стык не зависит от сети. */
async function prefetch(i: number) {
  i = norm(i);
  if (blobs.has(i) || fetching.has(i) || performance.now() < (fetchBad.get(i) ?? 0)) return;
  fetching.add(i);
  try {
    const r = await fetch(url(OST_TRACKS[i]));
    if (!r.ok) throw new Error(String(r.status));
    const b = new Blob([await r.arrayBuffer()], { type: 'audio/mpeg' });
    blobs.set(i, URL.createObjectURL(b));
    // дека, которая ждёт именно этот трек и ещё не играет, переключается на локальную копию
    const nx = osts.length ? idle() : null;
    if (nx && mode === 'game' && nx.idx === i && nx.el.paused && !xf.active) { nx.el.src = blobs.get(i)!; }
  } catch { fetchBad.set(i, performance.now() + 15000); /* сеть подвела — трек доиграется потоком, попробуем ещё раз позже */ }
  finally { fetching.delete(i); }
}

function setTrack(ch: Chan, i: number) {
  ch.idx = norm(i); ch.badUntil = 0;
  ch.el.src = trackSrc(ch.idx);
}
/** загрузить тот же файл заново (после ошибки / зависания), по возможности продолжив с места at */
function reload(ch: Chan, at = 0) {
  ch.el.src = ch === menuCh ? url(MENU_TRACK) : trackSrc(ch.idx);
  if (at > 1) {
    const want = ch.el.src;
    ch.el.addEventListener('loadedmetadata', () => { if (ch.el.src === want) { try { ch.el.currentTime = at; } catch { /* ignore */ } } }, { once: true });
  }
}
/** настоящая длительность трека: узнанная по ended, иначе от браузера (если это число); 0 — не знаем */
function trackDur(ch: Chan): number {
  const known = learned[ch.idx]; if (known) return known;
  const d = ch.el.duration;
  return isFinite(d) && d > 20 ? d : 0;
}

/** подгрузить в свободную деку следующий трек (preload = 'auto': браузер качает файл заранее) */
function prepareNext() {
  const nx = idle(), want = nextIdx(deck().idx);
  void prefetch(want);
  if ((nx.idx !== want || nx.el.error) && performance.now() >= nx.badUntil && (blobs.has(want) || !fetching.has(want))) setTrack(nx, want);
}

/* ---------- стык треков ---------- */
function abortXfade() { xf.token++; xf.active = false; xf.begun = false; }

function finishXfade(out: Chan) {
  xf.active = false; xf.begun = false;
  if (out !== deck()) { out.el.pause(); setLevel(out, 0); } // ушедшая дека свободна — в неё подгрузится следующий трек
}

/** переход к следующему треку. sec — длина перекрытия */
function advance(sec: number) {
  if (xf.active || mode !== 'game' || !canTry()) return;
  const out = deck(), inn = idle(), want = nextIdx(out.idx);
  if (inn.idx !== want || inn.el.error) setTrack(inn, want);
  else if (inn.el.currentTime > 0.1) { try { inn.el.currentTime = 0; } catch { /* ignore */ } } // начатый и брошенный трек — с начала
  if (!wanted()) { // музыка выключена / вкладка скрыта: просто переключаемся, играть начнём позже (tryPlay)
    out.el.pause(); setLevel(out, 0); cur = 1 - cur; return;
  }
  const token = ++xf.token;
  xf.active = true; xf.begun = false; xf.since = performance.now();
  setLevel(inn, 0);
  // перекрытие начинается, когда следующий трек РЕАЛЬНО заиграл: до этого текущий звучит как обычно — тишины не будет, даже если сеть тормозит
  const begin = () => {
    if (token !== xf.token) return;
    xf.begun = true; clearFailures();
    const outAlive = !out.el.paused && !out.el.ended && !out.el.error;
    const s = outAlive ? sec : XFADE_MIN;
    cur = 1 - cur; // теперь текущая — входящая дека
    ramp(inn, 1, s, { from: 0, equalPower: true });
    if (outAlive) ramp(out, 0, s, { equalPower: true });
    window.setTimeout(() => { if (token === xf.token) finishXfade(out); }, (s + 0.4) * 1000);
  };
  inn.el.addEventListener('playing', begin, { once: true });
  resumeCtx();
  inn.el.play().catch(err => {
    if (token !== xf.token) return;
    if (err && err.name !== 'NotAllowedError') { noteFailure(); inn.badUntil = performance.now() + 3000; }
    abortXfade(); // не вышло — текущая дека доиграет сама, к стыку вернёмся по timeupdate / ended / «сторожу»
  });
}

/** текущий трек «умер» (ошибка / завис): сперва тот же трек с того же места, с третьей попытки — следующий */
function recover(why: 'error' | 'stall') {
  if (!canTry()) return;
  const ch = deck();
  failures++;
  if (failures % 3 !== 0 && ch.idx >= 0) {
    nextTryAt = performance.now() + backoff();
    reload(ch, ch.el.currentTime);
    startChan(ch, 1.5);
  } else {
    if (why === 'stall') ch.el.pause();
    advance(XFADE_MIN); // при неудаче noteFailure() внутри увеличит паузу
  }
}

function onTime(ch: Chan) {
  if (mode !== 'game' || xf.active || ch !== deck()) return;
  const el = ch.el;
  if (el.currentTime > PRELOAD_AFTER) prepareNext();
  const dur = trackDur(ch);
  if (!dur) return;
  const left = dur - el.currentTime, nx = idle();
  const ready = nx.idx === nextIdx(ch.idx) && nx.el.readyState >= 3 && !nx.el.error;
  if (left <= XFADE + (ready ? 0 : LOAD_MARGIN)) advance(Math.min(XFADE, Math.max(XFADE_MIN, left - 0.15)));
}

function wire(ch: Chan) {
  const el = ch.el;
  el.addEventListener('timeupdate', () => onTime(ch));
  el.addEventListener('playing', clearFailures);
  el.addEventListener('ended', () => {
    if (mode !== 'game' || ch !== deck()) return;
    if (isFinite(el.duration)) learned[ch.idx] = el.duration;
    if (!xf.active) advance(XFADE_MIN); // дошёл до конца, а стык не начинался (например, длительность была неизвестна) — без паузы к следующему
  });
  el.addEventListener('error', () => { if (ch !== deck()) ch.badUntil = performance.now() + 4000; }); // запасная дека: повторим позже; текущую лечит «сторож»
}

/** Главная тема: пропускаем тишину в начале файла и сами зацикливаем без паузы на стыке. */
function wireMenu(ch: Chan) {
  const el = ch.el;
  const toStart = () => { try { el.currentTime = MENU_START; } catch { /* ignore */ } };
  el.addEventListener('loadedmetadata', () => { if (mode !== 'title' && el.currentTime < MENU_START) toStart(); });
  el.addEventListener('timeupdate', () => { if (isFinite(el.duration) && el.duration > 20 && el.currentTime >= el.duration - MENU_TAIL && !el.paused) toStart(); });
  el.addEventListener('ended', () => { if (mode === 'game') return; toStart(); el.play().catch(() => { /* ждём жеста */ }); });
}

/** запускает нужный канал, если музыка включена и браузер разрешил */
function tryPlay() {
  if (!wanted()) return;
  resumeCtx();
  if (mode === 'game' && deck().idx < 0) return; // OST ещё не выбран
  const ch = active();
  if (ch.el.error) {
    if (mode === 'game') recover('error');
    else if (canTry()) { noteFailure(); reload(ch); startChan(ch, MENU_FADE_IN); }
    return;
  }
  if (!ch.el.paused && !ch.el.ended) return;
  if (mode === 'game' && ch.el.ended) { advance(XFADE_MIN); return; } // play() у закончившегося элемента начал бы трек заново
  startChan(ch, mode === 'menu' ? MENU_FADE_IN : RESUME_FADE_IN);
}

function pauseAll() {
  abortXfade();
  for (const ch of allChans()) if (!ch.el.paused) ch.el.pause();
  if (osts.length) setLevel(idle(), 0);
}

/* ---------- «сторож» ---------- */
let lastT = -1, lastCh: Chan | null = null, stuck = 0;
function watchdog() {
  if (!wanted()) { stuck = 0; return; }
  if (ctx && ctx.state !== 'running') { // ждём жеста / будим (до первого действия игрока resume() всё равно не сработает — не дёргаем зря)
    if (!navigator.userActivation || navigator.userActivation.hasBeenActive) resumeCtx();
    stuck = 0; return;
  }
  const now = performance.now();
  if (mode === 'game') {
    if (deck().idx < 0) return;
    if (xf.active) {
      if (!xf.begun && now - xf.since > PENDING_LIMIT * 1000) { // следующий трек так и не заиграл — запрос завис или упал
        const inn = idle(); abortXfade(); inn.el.pause(); noteFailure(); reload(inn);
      }
      stuck = 0; return;
    }
  }
  const ch = active();
  if (ch.el.error || ch.el.paused || ch.el.ended) { stuck = 0; if (canTry()) tryPlay(); return; }
  // играет: время должно идти
  const t = ch.el.currentTime;
  if (ch === lastCh && t === lastT) stuck += WATCHDOG_MS / 1000; else { stuck = 0; lastCh = ch; lastT = t; }
  if (stuck >= STALL_LIMIT) {
    stuck = 0;
    if (mode === 'game') recover('stall'); else if (canTry()) { noteFailure(); reload(ch, t); startChan(ch, 1.5); }
    return;
  }
  // громкость «залипла» на нуле, хотя канал должен звучать (потерянное нарастание) — возвращаем
  if (ch.gain && ch.level >= 0.99 && now > ch.rampEnd + 600 && ch.gain.gain.value < 0.5) ramp(ch, 1, 0.8);
}

/** Главная тема → OST. Вызывается, когда началась загрузка игры (из меню нажали «Новая игра» / «Продолжить» / «Загрузить»). */
export function startGameMusic() {
  if (!inited) return;
  /* Сюжетное приглушение (hushMusic) — это пауза на время заставки обучения, а не выключатель.
     Раньше флаг hushed не сбрасывался никем и жил до перезагрузки страницы: после заставки
     в первом граде музыка молчала уже во втором. Теперь вход в поселение его снимает. */
  const wasHushed = hushed;
  hushed = false;
  if (mode === 'game') {
    if (wasHushed) { clearFailures(); tryPlay(); }
    return;
  }
  mode = 'game';
  // 1. главная тема плавно затихает (если она вообще успела заиграть)
  ramp(menuCh, 0, MENU_FADE_OUT);
  window.setTimeout(() => { if (mode === 'game') menuCh.el.pause(); }, (MENU_FADE_OUT + 0.3) * 1000);
  // 2. OST: случайный первый трек, дальше — по кругу
  setTrack(deck(), Math.floor(Math.random() * N));
  if (wanted()) startChan(deck(), OST_FADE_IN, menuCh.el.paused ? 0 : OST_DELAY);
}

/** Карта земель: главная тема вместо OST. Вызывается из App, когда показана карта, —
    в том числе после возврата из поселения: там страница перезагружается (VIEW_KEY),
    модуль музыки стартует с чистого листа, и тему приходится запускать заново. */
export function startMapMusic(at = MENU_START) {
  if (!inited) return;
  hushed = false; // карта после заставки обучения снова звучит
  if (mode === 'map') {
    if (menuCh.el.paused) { clearFailures(); tryPlay(); }
    return;
  }
  abortXfade();
  mode = 'map';
  // OST поселения плавно уходит, пока карта проявляется
  for (const ch of osts) {
    if (ch.el.paused) continue;
    ramp(ch, 0, TITLE_OST_OUT, { equalPower: true });
    window.setTimeout(() => { if (mode === 'map') ch.el.pause(); }, (TITLE_OST_OUT + 0.3) * 1000);
  }
  const m = menuCh;
  stopTimer(m);
  if (!m.el.paused) { setLevel(m, 1); return; } // тема уже звучит — не дёргаем позицию
  try { m.el.currentTime = at; } catch { /* метаданные ещё не пришли — выставит wireMenu */ }
  if (wanted()) startChan(m, MAP_FADE_IN);
  else { clearFailures(); tryPlay(); } // автозапуск запрещён — тему поднимет первый жест на карте
}

/** Музыка плавно затихает: сюжетная пауза на время заставки обучения. Приглушение снимается
    само при входе в поселение (startGameMusic) или на карту (startMapMusic) — раньше оно
    держалось до перезагрузки страницы, и во втором граде было тихо. */
export function hushMusic(sec = 3) {
  if (!inited) return;
  hushed = true; abortXfade();
  for (const ch of allChans()) {
    if (ch.el.paused) continue;
    ramp(ch, 0, sec);
    window.setTimeout(() => { if (hushed) ch.el.pause(); }, (sec + 0.3) * 1000);
  }
}

/** Плавно приглушает (level < 1) или возвращает (level = 1) общую громкость музыки, не останавливая треки: так вступительная катсцена
    опускает OST под шум моря на чёрном экране, поднимает на видео и отпускает перед обучением. Ползунок громкости в настройках
    остаётся главным — это лишь множитель поверх него. Переход идёт на аудио-часах Web Audio (ровно, даже когда страница занята). */
export function duckMusic(level: number, sec = 2) {
  duck = clamp01(level);
  if (master && ctx) { const now = ctx.currentTime; master.gain.cancelScheduledValues(now); master.gain.setTargetAtTime(userGain(), now, Math.max(0.05, sec / 3)); }
  else for (const ch of allChans()) if (!ch.timer) ch.el.volume = clamp01(ch.level * userGain());
}

/** Заставка с названием игры (конец обучения): OST плавно уходит, главная тема включается с припева (≈ 2:23). */
export function startTitleMusic(at = TITLE_AT) {
  if (!inited || mode === 'title') return;
  abortXfade();
  mode = 'title';
  for (const ch of osts) {
    if (ch.el.paused) continue;
    ramp(ch, 0, TITLE_OST_OUT, { equalPower: true });
    window.setTimeout(() => { if (mode === 'title') ch.el.pause(); }, (TITLE_OST_OUT + 0.3) * 1000);
  }
  const m = menuCh;
  stopTimer(m);
  try { m.el.currentTime = at; } catch { /* метаданные ещё не пришли — currentTime применится после загрузки */ }
  const want = m.el.src;
  if (m.el.readyState < 1) m.el.addEventListener('loadedmetadata', () => { if (mode === 'title' && m.el.src === want && m.el.currentTime < at - 1) { try { m.el.currentTime = at; } catch { /* ignore */ } } }, { once: true });
  if (wanted()) startChan(m, TITLE_FADE_IN);
}

/* ---------- подсказка заставке: браузер не пускает звук без жеста ---------- */
let unlockGesture = false;
/** Музыка должна играть, но браузер ещё не разрешил звук (нужен первый клик / нажатие клавиши). */
export function musicNeedsGesture(): boolean {
  if (!inited || !wanted()) return false;
  if (ctx && ctx.state !== 'running') return true;
  const ch = active();
  return ch.el.paused && !ch.el.error;
}
/** true, если жест, который сейчас обрабатывается, только что включил заблокированную музыку (его не считаем «пропуском» заставки) */
export function consumeUnlockGesture(): boolean { const v = unlockGesture; unlockGesture = false; return v; }

/** вызывается один раз при старте приложения (main.tsx) */
export function initMusic() {
  if (inited || typeof window === 'undefined') return;
  inited = true;
  try {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = userGain(); master.connect(ctx.destination);
    ctx.addEventListener('statechange', () => { if (ctx && ctx.state !== 'running' && wanted()) ctx.resume().catch(() => { /* ждём жеста */ }); });
  } catch { ctx = null; master = null; }
  menuCh = makeChan(false); // зацикливаем сами (wireMenu): у файла тишина в начале и в конце, штатный loop давал бы паузу на круге
  osts = [makeChan(false), makeChan(false)];
  menuCh.el.src = url(MENU_TRACK);
  try { menuCh.el.currentTime = MENU_START; } catch { /* ignore */ } // позиция старта задаётся ещё до загрузки метаданных: play() начнёт сразу со звука, без тишины
  wireMenu(menuCh);
  osts.forEach(wire);

  // страница перезапущена «Новой игрой» / загрузкой сохранения: главного меню не было — сразу OST
  let direct = false;
  try { direct = sessionStorage.getItem(NEW_KEY) === '1' || sessionStorage.getItem(LOAD_KEY) !== null; } catch { /* ignore */ }
  if (direct) { mode = 'game'; setTrack(deck(), Math.floor(Math.random() * N)); }

  const onGesture = () => {
    if (!settings.music) return;
    const ch = active();
    if (!ch.el.paused && !ch.el.error && (!ctx || ctx.state === 'running')) return;
    // этот жест «разбудил» заблокированный браузером звук — заставка не должна принимать его за «пропустить»
    unlockGesture = true; window.setTimeout(() => { unlockGesture = false; }, 0);
    clearFailures(); tryPlay();
  };
  for (const e of GESTURES) window.addEventListener(e, onGesture, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pauseAll(); else { clearFailures(); tryPlay(); }
  });
  onSettings(() => {
    applyMaster();
    if (!settings.music) window.setTimeout(() => { if (!settings.music) pauseAll(); }, 450);
    else tryPlay();
  });
  window.setInterval(watchdog, WATCHDOG_MS);
  tryPlay();
}
