import { useEffect, useMemo, useRef, useState } from 'react';
import './intro.css';
import { _t } from '../i18n';
import { ownFontReady } from '../fonts';
import { createIntroAudio } from '../game/introAudio';

/* =====================================================================
   Вступительная катсцена новой игры. Играет между экраном загрузки и обучением «Высадка».

   1. Экран загрузки уходит в чёрный. На чёрном проступает древнерусский узор (линии «вышиваются» от центра, ромбы
      расцветают, поднимаются искры), внизу по слову проявляется надпись шрифтом Monomakh. Издалека начинает шуметь море.
   2. Узор и надпись гаснут, из черноты проявляется видео — ладья в шторме (public/video). Над ним — шум моря, дождь, ветер,
      музыка игры набирает силу, сверху и снизу выезжают кинематографические полосы, камера медленно «наезжает».
      Три надписи поверх видео сменяют друг друга по времени самого ролика (если видео не загрузилось — по часам).
   3. В конце всё медленно уходит в чёрный (звук стихает), и обучение начинается из затемнения — оно уже чёрное, шва нет.

   «Пропустить» (кнопка или Esc) — быстрое затемнение и сразу обучение.
   Тексты проходят через _t(): у английского и древнерусского языка свои надписи (locales/en.json, orv.json).
   ===================================================================== */

/* ---------- видео: WebM (VP9) там, где браузер его умеет, иначе MP4 (H.264) ---------- */
const VIDEOS = [
  { src: 'video/ladya.webm', type: 'video/webm; codecs="vp9"' },
  { src: 'video/ladya.mp4', type: 'video/mp4' },
];
function pickVideo(): string {
  let v: HTMLVideoElement | null = null;
  try { v = document.createElement('video'); } catch { /* ignore */ }
  const hit = (v && VIDEOS.find(x => v!.canPlayType(x.type) !== '')) || VIDEOS[1];
  return new URL(hit.src, document.baseURI).href;
}
let pre: HTMLVideoElement | null = null;
/** Начать скачивать ролик заранее (пока грузится мир) — к чёрному экрану он уже будет в кэше */
export function preloadIntroVideo(): void {
  if (pre || typeof document === 'undefined') return;
  try { pre = document.createElement('video'); pre.preload = 'auto'; pre.muted = true; pre.src = pickVideo(); pre.load(); } catch { pre = null; }
}

/* ---------- сроки (мс — для чёрного экрана, секунды — по времени видео) ---------- */
const COVER_MS = 900;       // экран загрузки гаснет в чёрный
const ORN_LEAD = 1700;      // узор рисуется, потом начинает проявляться надпись
const TEXT_HOLD = 6800;     // надпись на экране (от начала её проявления): слова появляются ≈ 2,5 с, дальше она держится
const BLACK_OUT = 1900;     // узор и надпись гаснут, затем — видео
const FALLBACK_DUR = 23.9;  // длина ролика, если браузер её не сообщил
const OUTRO = 2.4;          // с.: затемнение начинается за столько секунд до конца видео
/** надписи поверх видео: от и до — секунды видео (последняя доходит почти до конца) */
const CAPS = [
  { from: 1.8, to: 8.6, key: 'По приказу князя ладьи отправились к неизведанным берегам.' },
  { from: 9.6, to: 17.6, key: 'Искать новые земли, богатые угодья и места, где народ сможет обрести новый дом.' },
  { from: 18.4, to: Infinity, key: 'Так начался путь' },
] as const;
const BLACK_TEXT = 'За лесами дремучими и морями неведомыми лежат земли, доселе не хоженые человеком';

/** слова проявляются по очереди (animation-delay): пробелы — снаружи span, чтобы inline-block их не съел */
function Words({ text, step = 230, base = 0 }: { text: string; step?: number; base?: number }) {
  const words = text.split(' ');
  return <>{words.map((w, i) => <span key={i}><span className="ic-w" style={{ animationDelay: `${base + i * step}ms` }}>{w}</span>{i < words.length - 1 ? ' ' : ''}</span>)}</>;
}

/* ---------- узор: Алатырь — восьмилепестковая розетка с кольцами, по бокам — вышитые полосы из ромбов ---------- */
const RED = '#a8261e', DRED = '#7e1510', GOLD = '#d9b45a', PALE = '#ead9b4';
function Emblem() {
  const k8 = [0, 1, 2, 3, 4, 5, 6, 7];
  const rh = [0, 1, 2, 3, 4, 5, 6, 7];
  return (
    <svg viewBox="-320 -150 640 300" aria-hidden>
      <defs>
        <radialGradient id="ic-aura" cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#c8321f" stopOpacity=".42" /><stop offset=".55" stopColor="#7a1812" stopOpacity=".16" /><stop offset="1" stopColor="#000" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle className="ic-breathe" r="150" fill="url(#ic-aura)" />
      {/* вышитые полосы по бокам: две линии и цепочка ромбов между ними */}
      {[1, -1].map(s => (
        <g key={s} transform={`scale(${s} 1)`}>
          <path className="ic-draw" style={{ animationDelay: '1.1s' }} pathLength={1} d="M128 -11 L304 -11" stroke={RED} strokeWidth="2.2" fill="none" />
          <path className="ic-draw" style={{ animationDelay: '1.1s' }} pathLength={1} d="M128 11 L304 11" stroke={RED} strokeWidth="2.2" fill="none" />
          {rh.map(i => {
            const x = 146 + i * 20, d = 1.5 + i * 0.13;
            return i % 2 === 0
              ? <path key={i} className="ic-pop" style={{ animationDelay: `${d}s` }} d={`M${x - 8.5} 0 L${x} -8.5 L${x + 8.5} 0 L${x} 8.5 Z`} fill={DRED} stroke={GOLD} strokeWidth=".9" />
              : <circle key={i} className="ic-pop" style={{ animationDelay: `${d}s` }} cx={x} cy="0" r="2.2" fill={GOLD} />;
          })}
          <path className="ic-pop" style={{ animationDelay: '2.7s' }} d="M304 -9 L313 0 L304 9 L295 0 Z" fill={RED} stroke={GOLD} strokeWidth="1" />
        </g>
      ))}
      {/* внешнее кольцо: зубчики и тонкая линия, вращается медленно */}
      <g className="ic-spin rev ic-fade" style={{ animationDelay: '.4s' }}>
        <circle r="116" fill="none" stroke={GOLD} strokeOpacity=".75" strokeWidth="5" strokeDasharray="1.4 9.6" />
        <circle r="108" fill="none" stroke={RED} strokeWidth="1.3" />
        {k8.map(i => <path key={i} transform={`rotate(${i * 45 + 22.5}) translate(0 -124)`} d="M0 -6 L5 0 L0 6 L-5 0 Z" fill={GOLD} />)}
      </g>
      {/* крупные лепестки-ромбы: контур прорисовывается, потом заливается */}
      <g className="ic-spin">
        {k8.map(i => (
          <g key={i} transform={`rotate(${i * 45})`}>
            <path className="ic-fill" style={{ animationDelay: `${1.7 + i * 0.1}s` }} fill={DRED} d="M0 -14 L16 -58 L0 -102 L-16 -58 Z" />
            <path className="ic-draw" style={{ animationDelay: `${0.25 + i * 0.12}s` }} pathLength={1} d="M0 -14 L16 -58 L0 -102 L-16 -58 Z" fill="none" stroke={GOLD} strokeWidth="1.7" strokeLinejoin="round" />
            <path className="ic-pop" style={{ animationDelay: `${2.0 + i * 0.1}s` }} d="M0 -42 L6.5 -58 L0 -74 L-6.5 -58 Z" fill={PALE} />
          </g>
        ))}
      </g>
      {/* малые лепестки между большими */}
      <g className="ic-spin rev">
        {k8.map(i => (
          <path key={i} className="ic-draw" style={{ animationDelay: `${0.9 + i * 0.1}s` }} pathLength={1} transform={`rotate(${i * 45 + 22.5})`}
            d="M0 -12 L9 -36 L0 -66 L-9 -36 Z" fill="none" stroke={RED} strokeWidth="1.6" strokeLinejoin="round" />
        ))}
      </g>
      {/* сердцевина */}
      <circle className="ic-pop" style={{ animationDelay: '1.2s' }} r="16" fill="#140806" stroke={GOLD} strokeWidth="1.5" />
      <path className="ic-pop" style={{ animationDelay: '1.5s' }} d="M0 -10 L10 0 L0 10 L-10 0 Z" fill="#e8b84a" />
      <path className="ic-pop" style={{ animationDelay: '1.8s' }} d="M0 -4 L4 0 L0 4 L-4 0 Z" fill="#7e1510" />
    </svg>
  );
}

/** искры над узором: расположение и сроки заданы один раз (псевдослучайно, но одинаково при каждой отрисовке) */
function Embers() {
  const list = useMemo(() => {
    let s = 7; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    return Array.from({ length: 22 }, () => ({ x: 22 + r() * 56, dx: (r() - 0.5) * 90, s: 2 + r() * 3, d: 6 + r() * 6, w: r() * 7 }));
  }, []);
  return <>{list.map((e, i) => <i key={i} className="ic-ember" style={{ ['--x' as any]: `${e.x}%`, ['--dx' as any]: `${e.dx}px`, ['--s' as any]: `${e.s}px`, ['--d' as any]: `${e.d}s`, ['--w' as any]: `${e.w}s` }} />)}</>;
}

/** ждём, пока видео сможет играть (или не выйдет за ms) */
function canPlay(v: HTMLVideoElement, ms: number): Promise<boolean> {
  return new Promise(res => {
    if (v.readyState >= 3) { res(true); return; }
    let done = false;
    const fin = (ok: boolean) => { if (done) return; done = true; v.removeEventListener('canplay', onOk); v.removeEventListener('error', onErr); window.clearTimeout(id); res(ok); };
    const onOk = () => fin(true), onErr = () => fin(false);
    v.addEventListener('canplay', onOk); v.addEventListener('error', onErr);
    const id = window.setTimeout(() => fin(false), ms);
  });
}

export function IntroCutscene({ onCovered, onDone }: { onCovered: () => void; onDone: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const cb = useRef({ onCovered, onDone }); cb.current = { onCovered, onDone };
  const skipRef = useRef<() => void>(() => {});
  const src = useMemo(pickVideo, []);

  const [blackOn, setBlackOn] = useState(false); // узор и надпись на чёрном экране (видимость)
  const [orn, setOrn] = useState(false);         // узор смонтирован — его анимации начались
  const [txt, setTxt] = useState(false);         // надпись смонтирована — слова начали проявляться
  const [vidOn, setVidOn] = useState(false);     // видео проявляется
  const [cap, setCap] = useState(-1);            // какая надпись над видео видна сейчас
  const [seen, setSeen] = useState(-1);          // до какой надписи дошли (её слова уже смонтированы)
  const [out, setOut] = useState(false);         // затемнение в конце
  const [fast, setFast] = useState(false);       // быстрое затемнение (пропуск)
  const [skipBtn, setSkipBtn] = useState(false);

  useEffect(() => {
    let dead = false, skipped = false, finished = false, raf = 0;
    const cancels = new Set<() => void>();
    const timers: number[] = [];
    const wait = (ms: number) => new Promise<void>(res => {
      const id = window.setTimeout(done, ms);
      function done() { window.clearTimeout(id); cancels.delete(done); res(); }
      cancels.add(done);
    });
    const audio = createIntroAudio();
    skipRef.current = () => { if (skipped || finished) return; skipped = true; cancels.forEach(f => f()); }; // цикл видео сам заметит skipped на следующем кадре

    const finish = async (quick: boolean) => {
      if (finished) return; finished = true;
      if (quick) { setFast(true); setOut(true); audio.end(0.7); await new Promise<void>(r => window.setTimeout(r, 700)); }
      else { audio.end(1.0); await new Promise<void>(r => window.setTimeout(r, 350)); }
      if (!dead) cb.current.onDone();
    };

    const run = async () => {
      // шрифт надписи готов заранее, чтобы слова не мигнули запасным шрифтом
      await Promise.all([ownFontReady('Monomakh', [BLACK_TEXT, ...CAPS.map(c => c.key)].map(k => _t(k)).join(' ')), wait(COVER_MS)]);
      if (dead) return;
      cb.current.onCovered(); // под непрозрачным чёрным экран загрузки можно убрать
      timers.push(window.setTimeout(() => setSkipBtn(true), 1600));
      if (skipped) return finish(true);

      /* ---- 1. чёрный экран ---- */
      audio.begin();
      setBlackOn(true); setOrn(true);
      await wait(ORN_LEAD); if (skipped) return finish(true);
      setTxt(true);
      await wait(TEXT_HOLD); if (skipped) return finish(true);
      setBlackOn(false);
      const v = videoRef.current;
      const ready = v ? canPlay(v, 7000) : Promise.resolve(false); // за время чёрного экрана ролик обычно уже скачан
      await Promise.all([wait(BLACK_OUT), ready]); if (skipped || dead) return skipped ? finish(true) : undefined;

      /* ---- 2. видео ---- */
      let playing = false;
      if (v) { try { await v.play(); playing = true; } catch { playing = false; } }
      if (skipped) return finish(true);
      audio.toVideo();
      setVidOn(true);
      const t0 = performance.now();
      const dur = playing && v && isFinite(v.duration) && v.duration > 3 ? v.duration : FALLBACK_DUR;
      let outStarted = false, lastCap = -2;
      await new Promise<void>(resolve => {
        const tick = () => {
          if (dead || skipped) { resolve(); return; }
          const live = !!v && playing && !v.paused && v.readyState >= 2 && !v.error;
          const t = live ? v!.currentTime : (performance.now() - t0) / 1000;
          let c = -1; for (let i = 0; i < CAPS.length; i++) if (t >= CAPS[i].from && t < Math.min(CAPS[i].to, dur - OUTRO + 1.0)) c = i;
          if (c !== lastCap) { lastCap = c; setCap(c); if (c >= 0) setSeen(s => Math.max(s, c)); }
          if (!outStarted && t >= dur - OUTRO) { outStarted = true; setOut(true); audio.toOutro(); }
          if ((v && playing && v.ended) || t >= dur + 0.05) { resolve(); return; }
          raf = requestAnimationFrame(tick);
        };
        tick();
      });
      if (dead) return;
      if (skipped) return finish(true);

      /* ---- 3. тишина в чёрном — и обучение ---- */
      await wait(450);
      return finish(false);
    };
    void run().catch(e => { console.error('intro', e); void finish(true); });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.repeat) { e.preventDefault(); e.stopImmediatePropagation(); skipRef.current(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      dead = true; cancelAnimationFrame(raf); cancels.forEach(f => f()); timers.forEach(clearTimeout);
      window.removeEventListener('keydown', onKey, true);
      try { videoRef.current?.pause(); } catch { /* ignore */ }
      audio.end(0.25);
    };
  }, []);

  return (
    <div className="ic-root" onContextMenu={e => e.preventDefault()}>
      <div className="ic-bg" />

      {/* чёрный экран: узор + искры + надпись внизу */}
      <div className="ic-black" style={{ opacity: blackOn ? 1 : 0 }}>
        {orn && <div className="ic-emblem"><Emblem /></div>}
        {orn && <Embers />}
        {txt && <div className="ic-line"><Words text={_t(BLACK_TEXT)} /></div>}
      </div>

      {/* видео ладьи */}
      <div className={`ic-video ${vidOn ? 'on' : ''}`} style={{ opacity: vidOn ? 1 : 0 }}>
        <div className="ic-zoom">
          <video ref={videoRef} src={src} muted playsInline preload="auto" disablePictureInPicture aria-hidden />
        </div>
        <div className="ic-vig" />
        <div className="ic-scrim" />
        <div className="ic-bar t" style={{ height: vidOn ? '9vh' : 0 }} />
        <div className="ic-bar b" style={{ height: vidOn ? '9vh' : 0 }} />
        <div className="ic-caps">
          {CAPS.map((c, i) => (
            <div key={i} className={`ic-cap ${i === CAPS.length - 1 ? 'big' : ''}`} style={{ opacity: cap === i ? 1 : 0 }}>
              {seen >= i && <><Words text={_t(c.key)} step={i === CAPS.length - 1 ? 260 : 150} /><div className="ic-rule" /></>}
            </div>
          ))}
        </div>
      </div>

      <div className={`ic-cover ${fast ? 'fast' : ''}`} style={{ opacity: out ? 1 : 0 }} />
      <button className="ic-skip" style={{ opacity: skipBtn && !out ? 1 : 0, pointerEvents: skipBtn && !out ? 'auto' : 'none' }} title={_t('Esc — пропустить')} onClick={() => skipRef.current()}>
        {_t('Пропустить')} ▸
      </button>
    </div>
  );
}
