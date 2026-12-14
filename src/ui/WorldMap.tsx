import { useEffect, useMemo, useRef, useState } from 'react';
import { availableReveals, readMap, writeMap, type MapState, type Reveal, type Sid } from '../game/mapState';
import { hasSettlementSave } from '../game/enter';
import { describeMeta, readMeta } from '../game/saveStore';
import { OrnBand, SvgDefs } from './MainMenu';
import './worldmap.css';

/* =====================================================================
   Карта земель Велеса. Лёгкий экран (без three.js): картинка, точки, тропы, дымка и окна.
   Места открываются по очереди — каждое со своей анимацией:
     p1 Первый Град → (даём имя) → r12 путь → p2 Град с Рощей → (проходим уровень, даём имя) → r23 путь → p3 неведомые земли.
   Координаты точек — в долях картинки (она вписана целиком, поэтому точки всегда стоят на своих местах).
   ===================================================================== */
// через document.baseURI — как и остальные ассеты, работает на подпути GitHub Pages (/veles-rts/)
const MAP_SRC = new URL('map/veles-map.webp', document.baseURI).href;
const VB_W = 1400, VB_H = 781; // система координат точек и троп (px картинки 1400×781)

interface PointDef { id: 'p1' | 'p2' | 'p3'; x: number; y: number }
const POINTS: Record<PointDef['id'], PointDef> = {
  p1: { id: 'p1', x: 414, y: 366 },   // песчаный берег у моря
  p2: { id: 'p2', x: 650, y: 458 },   // поляна с рощей
  p3: { id: 'p3', x: 872, y: 566 },   // скалы у самого тумана
};
/** тропы идут по нарисованным на карте дорожкам */
const ROADS: Record<'r12' | 'r23', [number, number][]> = {
  r12: [[414, 366], [468, 371], [526, 378], [584, 404], [626, 430], [650, 458]],
  r23: [[650, 458], [690, 488], [742, 514], [804, 540], [872, 566]],
};
/** гладкая кривая (Catmull-Rom → Безье) через опорные точки */
function smooth(pts: [number, number][]): string {
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    d += ` C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)}, ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)}, ${p2[0]} ${p2[1]}`;
  }
  return d;
}

/** сколько длится каждое раскрытие (мс), прежде чем оно считается «показанным» */
const DUR: Record<Reveal, number> = { p1: 2200, r12: 3600, p2: 2400, r23: 3600, p3: 2600 };

const NAME_IDEAS = ['Светлоград', 'Новоград', 'Велеславль', 'Ладогор', 'Зарево', 'Радогощь', 'Берегиня', 'Сварожье', 'Купавино', 'Яснопольск', 'Дубовица', 'Перунов Яр', 'Лесногорск', 'Мирослав', 'Заречье', 'Ратиборье', 'Дубрава'];
const clean = (s: string) => s.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24);

/* ---------- облачная дымка: бесшовная текстура шума, нарисованная один раз ---------- */
function makeHazeTexture(seed: number, size = 256): string {
  const rnd = (() => { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); })();
  const octs = [4, 8, 16, 32].map(p => ({ p, g: Array.from({ length: p * p }, rnd) }));
  const sm = (t: number) => t * t * (3 - 2 * t);
  const noise = (o: { p: number; g: number[] }, u: number, v: number) => {
    const x = u * o.p, y = v * o.p, x0 = Math.floor(x), y0 = Math.floor(y), fx = sm(x - x0), fy = sm(y - y0), P = o.p;
    const a = o.g[(y0 % P) * P + (x0 % P)], b = o.g[(y0 % P) * P + ((x0 + 1) % P)], c = o.g[(((y0 + 1) % P) * P) + (x0 % P)], d = o.g[(((y0 + 1) % P) * P) + ((x0 + 1) % P)];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const ctx = cv.getContext('2d'); if (!ctx) return '';
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let n = 0, amp = 0.5, tot = 0;
    for (const o of octs) { n += noise(o, x / size, y / size) * amp; tot += amp; amp *= 0.55; }
    n /= tot;
    const a = Math.pow(Math.min(1, Math.max(0, (n - 0.44) * 2.6)), 1.35);
    const i = (y * size + x) * 4;
    img.data[i] = 226; img.data[i + 1] = 233; img.data[i + 2] = 238; img.data[i + 3] = Math.round(a * 255);
  }
  ctx.putImageData(img, 0, 0);
  return cv.toDataURL('image/png');
}
function Haze() {
  const tex = useMemo(() => [makeHazeTexture(7), makeHazeTexture(31), makeHazeTexture(97)], []);
  return (
    <div className="wm-haze" aria-hidden>
      <div className="wm-hz a" style={{ backgroundImage: `url(${tex[0]})` }} />
      <div className="wm-hz b" style={{ backgroundImage: `url(${tex[1]})` }} />
      <div className="wm-hz c" style={{ backgroundImage: `url(${tex[2]})` }} />
    </div>
  );
}

/* ---------- знак на точке: «рога Велеса» ---------- */
function HornGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="wm-glyph" aria-hidden>
      <path d="M12 21V9.5M5.2 4.6c-.4 5 2.6 8 6.8 8s7.2-3 6.8-8M12 5.2v1.8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="12" cy="3.4" r="1.3" fill="currentColor" />
    </svg>
  );
}

type PtState = 'settled' | 'open' | 'locked';
function Marker({ p, state, label, sub, fresh, selected, onClick }: { p: PointDef; state: PtState; label?: string | null; sub?: string; fresh: boolean; selected: boolean; onClick: () => void }) {
  return (
    <div className={`wm-pt ${state} ${fresh ? 'fresh' : ''} ${selected ? 'sel' : ''}`} style={{ left: `${(p.x / VB_W) * 100}%`, top: `${(p.y / VB_H) * 100}%` }}>
      <button className="wm-hit" onClick={onClick} aria-label={label ?? sub ?? 'Место на карте'}>
        <span className="wm-ring r1" /><span className="wm-ring r2" />
        <span className="wm-dia"><span className="wm-dia-in">{state === 'locked' ? <b className="wm-q">?</b> : <HornGlyph />}</span></span>
      </button>
      {(label || sub) && (
        <div className="wm-label" onClick={onClick}>
          {label ? <span className="wm-name">{label}</span> : null}
          {sub ? <span className="wm-sub">{sub}</span> : null}
        </div>
      )}
    </div>
  );
}

/* ---------- тропа: линия «прорастает» от одного града к другому, по ней бежит огонёк ---------- */
function Road({ id, drawing }: { id: 'r12' | 'r23'; drawing: boolean }) {
  const d = useMemo(() => smooth(ROADS[id]), [id]);
  return (
    <g className={`wm-road ${drawing ? 'draw' : ''}`}>
      <defs>
        <mask id={`m-${id}`} maskUnits="userSpaceOnUse" x="0" y="0" width={VB_W} height={VB_H}>
          <path d={d} fill="none" stroke="#fff" strokeWidth="26" strokeLinecap="round" pathLength={1} className="wm-mask" />
        </mask>
      </defs>
      <g mask={`url(#m-${id})`}>
        <path d={d} fill="none" className="wm-road-glow" strokeLinecap="round" />
        <path d={d} fill="none" className="wm-road-line" strokeLinecap="round" />
      </g>
      {drawing && (
        <g className="wm-ember">
          <circle r="11" fill="url(#wm-ember-g)" />
          <circle r="3.2" fill="#fff3c8" />
          <animateMotion dur="3.2s" begin="0.1s" fill="freeze" path={d} keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines="0.45 0 0.55 1" />
        </g>
      )}
    </g>
  );
}

/* ---------- окна ---------- */
function ModalShell({ title, children, onClose, width = 520 }: { title: string; children: React.ReactNode; onClose?: () => void; width?: number }) {
  return (
    <div className="vm-modal-bg wm-modal-bg" onClick={onClose}>
      <div className="vm-modal" style={{ width: `min(${width}px, 100%)` }} onClick={e => e.stopPropagation()}>
        <div className="vm-modal-head"><h2>{title}</h2>{onClose && <button className="vm-x" onClick={onClose} aria-label="Закрыть">✕</button>}</div>
        <div className="vm-modal-body">{children}</div>
      </div>
    </div>
  );
}

function NameDialog({ title, lead, onDone }: { title: string; lead: string; onDone: (name: string) => void }) {
  const [v, setV] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { const t = window.setTimeout(() => ref.current?.focus(), 350); return () => window.clearTimeout(t); }, []);
  const idea = () => { const pool = NAME_IDEAS.filter(n => n !== v); setV(pool[Math.floor(Math.random() * pool.length)]); };
  const ok = clean(v).length >= 2;
  const submit = () => { if (ok) onDone(clean(v)); };
  return (
    <ModalShell title={title} width={540}>
      <div className="wm-orn"><OrnBand cls="bot" mini /></div>
      <p className="wm-lead">{lead}</p>
      <form onSubmit={e => { e.preventDefault(); submit(); }}>
        <div className="wm-input-row">
          <input ref={ref} className="wm-input" value={v} maxLength={24} placeholder="Как назовём град?" onChange={e => setV(e.target.value)} spellCheck={false} />
          <button type="button" className="vm-cbtn dark wm-dice" title="Подсказать имя" onClick={idea}>🎲</button>
        </div>
        <div className="wm-hint">Имя будет вписано на карту, а затем звучать в летописи вашего поселения.</div>
        <div style={{ textAlign: 'right', marginTop: 14 }}>
          <button type="submit" className="vm-cbtn wm-ok" disabled={!ok}>Наречь этим именем</button>
        </div>
      </form>
    </ModalShell>
  );
}

const TEXT = {
  p1: 'Первый град на землях Велеса. Сюда ладья принесла путников; здесь они высадились, отбились от лихих людей и заложили Градницу. Песчаный берег, лесная поляна, лесопилка, ферма и каменоломня — с этого началась наша история.',
  p2Open: 'Участок с рощей. Среди речных излучин раскинулась могучая дубрава, а над ней — слухи: старики говорят, что в роще живёт Хозяин. В чащах за ней бродят лихие люди, а в глуши стоит древнее капище, запертое завесой. Земля богатая, но осваивать её придётся с оглядкой.',
  p2Done: 'Град, основанный у рощи. Хозяин Рощи решил свою судьбу, разбойники разбиты, а древнее капище открыло тайну. Здесь можно жить дальше — строить, торговать и крепить дружину.',
  p3: 'Земли за туманом. Разведчики видели там чёрные скалы и огни, но вернулись не все. Путь пока закрыт — тропа теряется в седой дымке. Продолжение следует.',
};

interface CardInfo { id: 'p1' | 'p2' | 'p3'; title: string; kicker: string; text: string; sid?: Sid; action?: string; hint?: string }

/* ---------- сама карта ---------- */
export function WorldMap({ onBack, onEnter }: { onBack: () => void; onEnter: (sid: Sid) => void }) {
  const [map, setMap] = useState<MapState>(() => readMap());
  const [loaded, setLoaded] = useState(false);
  const [playing, setPlaying] = useState<Reveal | null>(null);
  const [sel, setSel] = useState<'p1' | 'p2' | 'p3' | null>(null);
  const timer = useRef<number | null>(null);
  const [leaving, setLeaving] = useState(false);

  const pending = availableReveals(map).filter(r => !map.shown.includes(r));
  const vis = (r: Reveal) => map.shown.includes(r) || playing === r;
  const fresh = (r: Reveal) => playing === r;

  // раскрытия идут строго по очереди
  const pKey = pending.join();
  useEffect(() => {
    if (!loaded || playing || !pending.length) return;
    const r = pending[0];
    const t = window.setTimeout(() => {
      setPlaying(r);
      timer.current = window.setTimeout(() => { setMap(writeMap({ shown: [...readMap().shown, r] })); setPlaying(null); timer.current = null; }, DUR[r]);
    }, r === 'p1' ? 700 : 500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, playing, pKey]);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  const settled1 = !!map.s1Name, settled2 = !!map.s2Name;
  const needName1 = loaded && map.tutorialDone && !map.s1Name && map.shown.includes('p1') && !playing;
  const needName2 = loaded && map.s2Won && !map.s2Name && map.shown.includes('p2') && !playing;
  const naming = needName1 || needName2;

  // Esc: закрыть карточку, иначе назад в меню
  const esc = useRef<() => void>(() => {});
  esc.current = () => { if (naming) return; if (sel) setSel(null); else onBack(); };
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.repeat) { e.preventDefault(); esc.current(); } };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, []);

  const metaLine = (sid: Sid) => { const m = readMeta(sid); return m ? describeMeta(m).stats : undefined; };
  const card: CardInfo | null = !sel ? null
    : sel === 'p1' ? { id: 'p1', title: map.s1Name ?? 'Первый Град', kicker: 'Первый град на землях Велеса', text: TEXT.p1, sid: 's1', action: 'Продолжить развитие града', hint: metaLine('s1') }
    : sel === 'p2' ? (map.s2Name
      ? { id: 'p2', title: map.s2Name, kicker: 'Град у рощи', text: TEXT.p2Done, sid: 's2', action: 'Вернуться в град', hint: metaLine('s2') }
      : { id: 'p2', title: 'Участок с рощей', kicker: 'Земли для освоения', text: TEXT.p2Open, sid: 's2', action: hasSettlementSave('s2') ? 'Вернуться в град' : 'Основать град', hint: hasSettlementSave('s2') ? metaLine('s2') : 'Цель: договориться с Хозяином Рощи, разбить разбойников и посетить древнее капище.' })
      : { id: 'p3', title: 'Неведомые земли', kicker: 'Туман над горами', text: TEXT.p3, hint: 'Эти земли пока недоступны.' };

  const go = (sid: Sid) => { setLeaving(true); window.setTimeout(() => onEnter(sid), 650); };
  const nameDone = (name: string) => {
    if (needName1) setMap(writeMap({ s1Name: name }));
    else if (needName2) setMap(writeMap({ s2Name: name }));
  };

  return (
    <div className={`wm-root ${loaded ? 'ready' : ''} ${leaving ? 'leaving' : ''}`} onContextMenu={e => e.preventDefault()}>
      <SvgDefs />
      <div className="wm-sea" />
      <div className="wm-frame">
        <div className="wm-stage">
          <div className="wm-kb">
            <img className="wm-img" src={MAP_SRC} alt="Карта земель Велеса" draggable={false} onLoad={() => setLoaded(true)} onError={() => setLoaded(true)} />
            <Haze />
            <svg className="wm-svg" viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none" aria-hidden>
              <defs>
                <radialGradient id="wm-ember-g"><stop offset="0" stopColor="#ffe9a6" stopOpacity="1" /><stop offset=".5" stopColor="#ffb040" stopOpacity=".7" /><stop offset="1" stopColor="#ff7a20" stopOpacity="0" /></radialGradient>
              </defs>
              {vis('r12') && <Road id="r12" drawing={fresh('r12')} />}
              {vis('r23') && <Road id="r23" drawing={fresh('r23')} />}
            </svg>
            {vis('p1') && <Marker p={POINTS.p1} state="settled" fresh={fresh('p1')} selected={sel === 'p1'} label={settled1 ? map.s1Name : null} sub={settled1 ? 'Первый град' : undefined} onClick={() => !naming && setSel(sel === 'p1' ? null : 'p1')} />}
            {vis('p2') && <Marker p={POINTS.p2} state={settled2 ? 'settled' : 'open'} fresh={fresh('p2')} selected={sel === 'p2'} label={settled2 ? map.s2Name : 'Участок с рощей'} sub={settled2 ? 'Град у рощи' : 'Земли для освоения'} onClick={() => !naming && setSel(sel === 'p2' ? null : 'p2')} />}
            {vis('p3') && <Marker p={POINTS.p3} state="locked" fresh={fresh('p3')} selected={sel === 'p3'} label="Неведомые земли" onClick={() => !naming && setSel(sel === 'p3' ? null : 'p3')} />}
            {/* «Назад»: надпись нарисована на самой карте — поверх неё живая кнопка */}
            <button className="wm-back" onClick={onBack} aria-label="Назад в меню" />
          </div>
        </div>
      </div>
      <div className="wm-vig" />

      {!card && !naming && loaded && pending.length === 0 && !playing && <div className="wm-tip">{map.s2Won && map.s2Name ? 'Выберите град — или загляните в неведомые земли' : 'Выберите место на карте'}</div>}

      {card && !naming && (
        <div className="wm-cardwrap" onClick={() => setSel(null)}>
          <div className="vm-modal wm-card" key={card.id} onClick={e => e.stopPropagation()}>
            <div className="vm-modal-head"><h2>{card.title}</h2><button className="vm-x" onClick={() => setSel(null)} aria-label="Закрыть">✕</button></div>
            <div className="vm-modal-body">
              <div className="wm-kicker">{card.kicker}</div>
              <p className="wm-text">{card.text}</p>
              {card.hint && <div className="wm-meta">{card.hint}</div>}
              <div className="wm-acts">
                <button className="vm-cbtn dark" onClick={() => setSel(null)}>Закрыть</button>
                {card.sid ? <button className="vm-cbtn wm-go" onClick={() => go(card.sid!)}>{card.action}</button> : <button className="vm-cbtn dark" disabled>Путь закрыт</button>}
              </div>
            </div>
          </div>
        </div>
      )}

      {needName1 && <NameDialog title="Имя первого града" lead="Путники высадились, лагерь поставлен, Градница стоит. Как назовём наше первое поселение? Имя будет вписано на карту земель Велеса." onDone={nameDone} />}
      {needName2 && <NameDialog title="Имя нового града" lead="Хозяин Рощи сказал своё слово, разбойники разбиты, древнее капище открыло тайну. Земля у рощи теперь наша — дайте ей имя." onDone={nameDone} />}
      <div className="wm-fade" />
    </div>
  );
}
