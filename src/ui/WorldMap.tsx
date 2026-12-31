import { useEffect, useMemo, useRef, useState } from 'react';
import { Mountain, Waves } from 'lucide-react';
import { CLIFFS_NAME, IDLE_LIMIT, availableReveals, groveVisitedIn, readMap, writeMap, yearOf, type MapState, type Reveal, type Sid } from '../game/mapState';
import { hasSettlementSave } from '../game/enter';
import { activeVillages, cancelConvoy, endYear, neighbors } from '../game/worldSim';
import type { WorldReport } from '../game/worldTypes';
import { ConvoyLayer, DeliveryQueue, HelpModal, ReportModal, TransferBanner, TransferDialog, VillageWindow, YearPanel, useAlive } from './worldmap/WorldGame';
import { isDialogOpen } from './dialog';
import { fontsReady } from '../fonts';
import { describeMeta, readMeta } from '../game/saveStore';
import { villageName } from '../game/worldSim';
import { readWorldStats } from '../game/worldStats';
import { OrnBand, SvgDefs } from './MainMenu';
import { MARKET_TALK } from '../game/dialogTexts';
import { CouncilTalk } from './worldmap/CouncilTalk';
import { DialogueBox } from './DialogueBox';
import { Treasury } from './worldmap/Treasury';
import { Journal } from './worldmap/Journal';
import { JOURNAL_NOTES, addJournal, closeJournal } from '../game/journal';
import { TITLE_MAIN, TITLE_PRE } from './ornaments';
import { CLEAR_R, DUR, FALL, FOCUS, H, IMG_W, NAME_IDEAS, POINTS, POINT_LIST, POINT_VILLAGE, ROADS, TEXT, URLS, VILLAGE_POINT, W, cleanName, smooth, type Place, type PlaceId, type PointDef, type PtState, type RoadId } from './worldmap/data';
import { loadImg, makeCloudTile, makeRippleTile, makeSprite, mod, rand, samplePoints } from './worldmap/textures';
import { createWaterfall } from './worldmap/waterfall';
import { PERSPECTIVE_K, TILT_DEG, TILT_DEG_NARROW, overscan, project, readTilt, unproject, writeTilt } from './worldmap/tilt';
import { Veil } from './worldmap/Veil';
import { bootDone } from '../boot';
import './worldmap.css';
import './gamewin.css';
import { _t } from '../i18n';

/* =====================================================================
   Карта земель Велеса — большая, живая, перетаскиваемая. Лёгкий экран (без three.js).
   Мир живёт в системе координат 1400×925. Камера: translate + scale на одном элементе, управление — через rAF без перерисовок React.
   Слои (снизу вверх): картинка 7552×4992 (средняя копия + 4 HD-плитки) → рябь воды (по маске) → водопад → тени облаков → дымка над дымом и облаками (по маскам) →
   завеса тумана над неоткрытыми землями → тропы → световые пятна → точки; поверх — холст эффектов (клубы дыма, светляки, блики, искры, птицы),
   параллакс-облака, солнечный свет, виньетка. Места открываются по очереди (mapState.availableReveals), каждое со своей анимацией.
   ===================================================================== */

/** Во сколько раз камера карты земель может приблизиться относительно вписанного в экран вида.
    Карта собрана из четырёх HD-плиток (размер файлов — IMG_W / IMG_H в data.ts), поэтому приближать её можно заметно ближе, чем прежнюю одиночную картинку (там было ×1.4). */
const MAX_ZOOM = 2.6;
/** HD-плитки (в полном разрешении 4 × 3776×2496 ≈ 150 МБ видеопамяти) грузим только там, где это безопасно: не на экономии трафика и не на слабых телефонах */
const HI_RES = (() => {
  const n = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  return !n.connection?.saveData && (n.deviceMemory ?? 8) >= 4;
})();

/** Название на карте (раньше было нарисовано на картинке): живой текст в углу океана, вместе с подписями моря и девизом */
function WorldTitle() {
  return (
    <div className="wm-title" aria-hidden>
      <div className="wm-t-pre">{TITLE_PRE}</div>
      <div className="wm-t-main">{TITLE_MAIN}</div>
      <div className="wm-t-rule"><i /><b /><i /></div>
      <div className="wm-t-sub">{_t('Построй новый мир')}</div>
      <div className="wm-sea">{_t('Северный океан')}</div>
      <div className="wm-motto">{_t('Туда, где начинаются новые истории')}</div>
    </div>
  );
}

/** HD-плитка карты: проявляется поверх средней копии, когда скачалась и декодировалась */
function MapTile({ src, cls }: { src: string; cls: string }) {
  const [on, setOn] = useState(false);
  return <img className={`wm-tile ${cls} ${on ? 'on' : ''}`} src={src} alt="" draggable={false} decoding="async"
    onLoad={e => { const im = e.currentTarget, done = () => setOn(true); if (im.decode) im.decode().then(done).catch(done); else done(); }} />;
}

/* ---------- значки мест ----------
   Каждое место — это ДВЕ части (так карта выглядит объёмной, когда её наклоняют):
   • Ground — «печать» на земле: кольцо, руна-орнамент, волны. Лежит внутри карты и наклоняется вместе с ней;
   • Stand — сам знак: гранёный камень в золотой оправе на тонкой ножке, а под ним — подпись. Он стоит над картой лицом к игроку
     (положение и размер считаются в кадре камеры по проекции — см. placeStands в эффекте камеры и tilt.ts). */
type EmbSkin = { rim: string; f: [string, string, string, string]; glyph: string };
/** грани камня: слева-сверху (самая светлая), справа-сверху, слева-снизу, справа-снизу (самая тёмная) */
const SKINS: Record<'settled' | 'open' | 'locked', EmbSkin> = {
  settled: { rim: 'url(#em-gold)', f: ['#ff8272', '#e24c40', '#a3261d', '#6c120e'], glyph: '#ffeec2' },
  open: { rim: 'url(#em-gold)', f: ['#ffe8a6', '#f7c352', '#c98a22', '#8b5912'], glyph: '#fff7dc' },
  locked: { rim: 'url(#em-silver)', f: ['#aeadde', '#8584bf', '#5a598f', '#37365f'], glyph: '#f3f1ff' },
};

/** общие градиенты знаков (один раз на карту): SVG-ссылки url(#…) работают только если defs лежат в документе */
function EmblemDefs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
      <defs>
        <linearGradient id="em-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff3c4" /><stop offset=".38" stopColor="#e9c46c" /><stop offset=".7" stopColor="#b98a34" /><stop offset="1" stopColor="#7a5316" /></linearGradient>
        <linearGradient id="em-silver" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f2f1ff" /><stop offset=".4" stopColor="#bdbbe3" /><stop offset=".75" stopColor="#7f7cae" /><stop offset="1" stopColor="#4a4875" /></linearGradient>
        <linearGradient id="em-ice" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f0fdff" /><stop offset=".4" stopColor="#a8dcea" /><stop offset=".75" stopColor="#5b98ad" /><stop offset="1" stopColor="#2f5c6f" /></linearGradient>
        <radialGradient id="em-water" cx=".36" cy=".3" r=".85"><stop offset="0" stopColor="#9be4f5" /><stop offset=".5" stopColor="#367f9b" /><stop offset="1" stopColor="#10303f" /></radialGradient>
        <linearGradient id="em-stem" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#7a5316" /><stop offset=".5" stopColor="#f1d27e" /><stop offset="1" stopColor="#7a5316" /></linearGradient>
      </defs>
    </svg>
  );
}

/** Сам знак. viewBox 40×52: камень сверху, ножка вниз; нижняя точка ножки (20, 49.6) — это и есть место на карте. */
function Emblem({ place }: { place: Place }) {
  const stem = (
    <>
      <path d="M20 34.6V48.6" stroke="#2b0c07" strokeWidth="3" strokeLinecap="round" />
      <path d="M20 34.6V48.6" stroke="url(#em-stem)" strokeWidth="1.5" strokeLinecap="round" />
      <ellipse cx="20" cy="49.6" rx="3.6" ry="1.4" fill="url(#em-gold)" stroke="#2b0c07" strokeWidth=".7" />
    </>
  );
  if (place.kind === 'landmark') {
    const wf = place.id === 'wf';
    return (
      <svg className="wm-emb" viewBox="0 0 40 52" width="30" height="39" aria-hidden>
        {stem}
        <circle cx="20" cy="18" r="16.4" fill="url(#em-ice)" stroke="#0a1c26" strokeWidth="1" />
        <circle cx="20" cy="18" r="13.2" fill="#0a1c26" />
        <circle cx="20" cy="18" r="12.2" fill="url(#em-water)" />
        <circle cx="20" cy="18" r="9.4" fill="none" stroke="#d4f4ff" strokeOpacity=".22" strokeWidth=".7" strokeDasharray="1.6 2.2" />
        <path d="M11.6 13.2C13.4 9.8 16.6 7.8 20.4 7.6" stroke="#fff" strokeOpacity=".5" strokeWidth="1.5" strokeLinecap="round" fill="none" />
        {wf ? <Waves x={13} y={11} width={14} height={14} stroke="#e4f9ff" strokeWidth={2.2} /> : <Mountain x={13} y={11} width={14} height={14} stroke="#e4f9ff" strokeWidth={2.2} />}
        {[[20, 1.6], [36.4, 18], [3.6, 18]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1.7" fill="url(#em-ice)" stroke="#0a1c26" strokeWidth=".6" />)}
      </svg>
    );
  }
  const sk = SKINS[place.state === 'open' ? 'open' : place.state === 'locked' ? 'locked' : 'settled'];
  return (
    <svg className="wm-emb" viewBox="0 0 40 52" width="30" height="39" aria-hidden>
      {stem}
      {/* золотая оправа, бороздка, четыре грани камня */}
      <path d="M20 .8 37.2 18 20 35.2 2.8 18Z" fill={sk.rim} stroke="#2b0c07" strokeWidth="1" strokeLinejoin="round" />
      <path d="M20 4.3 33.7 18 20 31.7 6.3 18Z" fill="#2b0c07" />
      <path d="M20 6.2 8.2 18H20Z" fill={sk.f[0]} />
      <path d="M20 6.2 31.8 18H20Z" fill={sk.f[1]} />
      <path d="M20 29.8 8.2 18H20Z" fill={sk.f[2]} />
      <path d="M20 29.8 31.8 18H20Z" fill={sk.f[3]} />
      <path d="M12.4 13.4 18.6 8.6V10.9L14.2 14.6Z" fill="#fff" fillOpacity=".34" />
      <path d="M4.6 16.4 20 2.2" stroke="#fff8d6" strokeOpacity=".85" strokeWidth=".9" strokeLinecap="round" fill="none" />
      {/* бусины по углам — как в узоре «ромб с точками» */}
      {[[20, .8], [37.2, 18], [2.8, 18]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1.9" fill="url(#em-gold)" stroke="#2b0c07" strokeWidth=".7" />)}
      <circle cx="20" cy="18" r="5.6" fill="#1c0806" fillOpacity=".5" stroke={sk.glyph} strokeOpacity=".55" strokeWidth=".6" />
      {place.state === 'settled' && (
        <g transform="translate(14 12.2) scale(.3)" fill="none" stroke={sk.glyph} strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 31C11 31 6 24 6 15C6 11 8 8 10 6C9.5 11 12 16 17 18.5" /><path d="M20 31C29 31 34 24 34 15C34 11 32 8 30 6C30.5 11 28 16 23 18.5" /><path d="M20 13V33" />
        </g>
      )}
      {place.state === 'open' && <path d="M20 12.2 21.5 16.5 25.8 18 21.5 19.5 20 23.8 18.5 19.5 14.2 18 18.5 16.5Z" fill={sk.glyph} />}
      {place.state === 'locked' && (
        <>
          <path d="M17.2 15.4C17.2 13.6 18.4 12.6 20 12.6S22.8 13.6 22.8 15.1C22.8 17.4 20 17.5 20 19.8" fill="none" stroke={sk.glyph} strokeWidth="1.5" strokeLinecap="round" />
          <circle cx="20" cy="22.4" r=".95" fill={sk.glyph} />
        </>
      )}
    </svg>
  );
}

/** «Печать» на земле: лежит внутри карты, поэтому при наклоне становится эллипсом; медленно вращается руна-кольцо, расходятся волны */
function Ground({ p, place, fresh, xfer }: { p: PointDef; place: Place; fresh: boolean; xfer?: 'from' | 'dst' | 'dim' }) {
  return (
    <div className={`wm-ground ${place.state} ${place.kind} ${fresh ? 'fresh' : ''} ${xfer ? `xf-${xfer}` : ''}`} style={{ left: p.x, top: p.y }}>
      <div className="wm-ground-in">
        <span className="wm-wave" />
        <span className="wm-ring" /><span className="wm-ring r2" />
        <span className="wm-seal" />
      </div>
    </div>
  );
}

/** Знак со своей подписью. Положение (translate) и размер (scale) пишет кадр камеры — через reg() элемент попадает в список. */
function Stand({ place, fresh, selected, xfer, onClick, reg }: { place: Place; fresh: boolean; selected: boolean; xfer?: 'from' | 'dst' | 'dim'; onClick: () => void; reg: (el: HTMLDivElement | null) => void }) {
  return (
    <div ref={reg} className={`wm-stand ${place.state} ${place.kind} ${fresh ? 'fresh' : ''} ${selected ? 'sel' : ''} ${xfer ? `xf-${xfer}` : ''} ${place.leftSide ? 'lab-l' : ''}`} style={{ transform: 'translate3d(-999px,-999px,0)' }}>
      <button className="wm-hit" onClick={onClick} aria-label={place.name}>
        <span className="wm-drop"><span className="wm-bob"><span className="wm-glow" /><Emblem place={place} /></span></span>
      </button>
      {place.labeled && (
        <div className="wm-label" onClick={onClick}>
          <span className="wm-name">{place.name}</span>
          <span className="wm-sub">{place.sub}</span>
        </div>
      )}
    </div>
  );
}

/* ---------- тропа: линия «прорастает» от одного места к другому, по ней бежит огонёк ---------- */
function Road({ id, drawing }: { id: RoadId; drawing: boolean }) {
  const d = useMemo(() => smooth(ROADS[id]), [id]);
  return (
    <g className={`wm-road ${drawing ? 'draw' : ''}`}>
      <defs>
        <mask id={`m-${id}`} maskUnits="userSpaceOnUse" x="0" y="0" width={W} height={H}>
          <path d={d} fill="none" stroke="#fff" strokeWidth="30" strokeLinecap="round" pathLength={1} className="wm-mask" />
        </mask>
      </defs>
      <g mask={`url(#m-${id})`}>
        <path d={d} className="wm-road-glow" vectorEffect="non-scaling-stroke" />
        <path d={d} className="wm-road-glow2" vectorEffect="non-scaling-stroke" />
        <path d={d} className="wm-road-line" vectorEffect="non-scaling-stroke" />
      </g>
      {drawing ? (
        <g className="wm-ember">
          <circle r="11" fill="url(#wm-ember-g)" /><circle r="3.2" fill="#fff3c8" />
          <animateMotion dur="3.2s" begin="0.1s" fill="freeze" path={d} keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines="0.45 0 0.55 1" />
        </g>
      ) : (
        <g className="wm-trav">
          <circle r="9" fill="rgba(255,190,90,.3)"><animateMotion dur={id === 'r12' ? '7s' : id === 'r24' ? '8s' : '9s'} repeatCount="indefinite" path={d} /></circle>
          <circle r="3.2" fill="#fff1c4"><animateMotion dur={id === 'r12' ? '7s' : id === 'r24' ? '8s' : '9s'} repeatCount="indefinite" path={d} /></circle>
        </g>
      )}
    </g>
  );
}

/* ---------- слой дымки: 2–3 дрейфующих слоя шума внутри маски нарисованного дыма / облаков ---------- */
function Mist({ kind, mask, tiles }: { kind: 'bottom' | 'top'; mask: string; tiles: string[] }) {
  const m = { WebkitMaskImage: `url(${mask})`, maskImage: `url(${mask})` };
  return (
    <div className={`wm-mist ${kind}`} style={m} aria-hidden>
      {tiles.map((t, i) => (
        <div key={i} className={`wm-bil b${i + 1}`}><div className={`wm-mz m${i + 1}`} style={{ backgroundImage: `url(${t})` }} /></div>
      ))}
    </div>
  );
}

/* ---------- окна ---------- */
function ModalShell({ title, children, onClose, width = 520 }: { title: string; children: React.ReactNode; onClose?: () => void; width?: number }) {
  return (
    <div data-ui className="vm-modal-bg wm-modal-bg" onClick={onClose}>
      <div className="vm-modal" style={{ width: `min(${width}px, 100%)` }} onClick={e => e.stopPropagation()}>
        <div className="vm-modal-head"><h2>{title}</h2>{onClose && <button className="vm-x" onClick={onClose} aria-label={_t('Закрыть')}>✕</button>}</div>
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
  const ok = cleanName(v).length >= 2;
  const submit = () => { if (ok) onDone(cleanName(v)); };
  return (
    <ModalShell title={title} width={540}>
      <div className="wm-orn"><OrnBand cls="bot" mini /></div>
      <p className="wm-lead">{lead}</p>
      <form onSubmit={e => { e.preventDefault(); submit(); }}>
        <div className="wm-input-row">
          <input ref={ref} className="wm-input" value={v} maxLength={24} placeholder={_t('Как назовём град?')} onChange={e => setV(e.target.value)} spellCheck={false} />
          <button type="button" className="vm-cbtn dark wm-dice" title={_t('Подсказать имя')} onClick={idea}>🎲</button>
        </div>
        <div className="wm-namehint">{_t('Имя будет вписано на карту, а затем звучать в летописи вашего поселения.')}</div>
        <div style={{ textAlign: 'right', marginTop: 14 }}>
          <button type="submit" className="vm-cbtn wm-ok" disabled={!ok}>{_t('Наречь этим именем')}</button>
        </div>
      </form>
    </ModalShell>
  );
}

/* ---------- камера и эффекты ---------- */
interface Cam {
  tx: number; ty: number; k: number; kt: number; vx: number; vy: number;
  ax: number; ay: number; wx: number; wy: number; zoomActive: boolean;
  flight: null | { tx: number; ty: number; k: number; rate: number };
  cover: number; kMin: number; kMax: number;
}
interface Api {
  flyTo: (wx: number, wy: number, kRel: number, sx?: number, sy?: number, rate?: number) => void;
  zoomBy: (f: number) => void;
  jumpTo: (wx: number, wy: number) => void;
  /** включить / выключить наклон карты (3D) */
  set3d: (on: boolean) => void;
  /** карта нарисована — можно «опрокинуть» её в наклон */
  arm: () => void;
}
interface FxPts { water: [number, number][]; forest: [number, number][]; smokeB: [number, number][]; smokeT: [number, number][] }
const NO_TILES: string[] = [];
type Tex = { bottom: string[]; top: string[]; veil: string[]; rip: string[] };

/** выполнить тяжёлую работу в простое — чтобы генерация текстур и разбор масок не превращались в один длинный кадр */
const whenIdle = (fn: () => void, timeout = 800) => {
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  return ric ? ric(fn, { timeout }) : window.setTimeout(fn, 32);
};
const cancelWhenIdle = (id: number) => {
  const cic = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
  if (cic) cic(id); else window.clearTimeout(id);
};

/** места для эффектов, найденные по самим маскам и картинке: вода, зелёные леса, дым и облака */
async function samplePlaces(): Promise<FxPts> {
  const [water, fb, ft, mini] = await Promise.all([loadImg(URLS.water), loadImg(URLS.fogBottom), loadImg(URLS.fogTop), loadImg(URLS.mini)]);
  const mc = document.createElement('canvas'); mc.width = water.naturalWidth; mc.height = water.naturalHeight;
  const mx = mc.getContext('2d', { willReadFrequently: true })!; mx.drawImage(water, 0, 0);
  const md = mx.getImageData(0, 0, mc.width, mc.height).data;
  const SW = 420, SH = Math.round(420 * mini.naturalHeight / mini.naturalWidth);
  const gc = document.createElement('canvas'); gc.width = SW; gc.height = SH;
  const gx = gc.getContext('2d', { willReadFrequently: true })!; gx.drawImage(mini, 0, 0, SW, SH);
  const gd = gx.getImageData(0, 0, SW, SH).data, forest: [number, number][] = [];
  for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
    const i = (y * SW + x) * 4, r = gd[i], g = gd[i + 1], b = gd[i + 2];
    const ma = md[((Math.floor(y / SH * mc.height)) * mc.width + Math.floor(x / SW * mc.width)) * 4 + 3];
    if (ma < 15 && g > b + 10 && g >= r - 4 && g > 45) forest.push([(x + Math.random()) / SW * W, (y + Math.random()) / SH * H]);
  }
  const pick = <T,>(a: T[], n: number) => { const o: T[] = []; for (let i = 0; i < n && a.length; i++) o.push(a[Math.floor(Math.random() * a.length)]); return o; };
  return { water: samplePoints(water, W, H, 175, 2, 320), forest: pick(forest, 150), smokeB: samplePoints(fb, W, H, 140, 2, 500), smokeT: samplePoints(ft, W, H, 140, 2, 300) };
}

const introFocus = (m: MapState) => m.shown.includes('p3') || m.shown.includes('wf') ? { x: 790, y: 560, k: 1.1 } : m.shown.includes('p2') ? { x: 610, y: 500, k: 1.2 } : { x: 530, y: 440, k: 1.25 };

/* ---------- сама карта ---------- */
export function WorldMap({ onBack, onEnter }: { onBack: () => void; onEnter: (sid: Sid) => void }) {
  const [map, setMap] = useState<MapState>(() => readMap());
  /* ---------- глобальная стратегия: годы, обозы, отчёты (game/worldSim.ts, ui/worldmap/WorldGame.tsx) ---------- */
  const [statsKey, setStatsKey] = useState(0);
  const stats = useMemo(() => readWorldStats(), [statsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [dlg, setDlg] = useState<null | { k: 'village'; sid: Sid } | { k: 'send'; sid: Sid; to?: Sid; tab: 'cart' | 'squad'; back: boolean } | { k: 'help'; sid: Sid }>(null);
  /* режим передачи: игрок выбирает на карте, откуда (шаг 1) и куда (шаг 2) отправить припасы и воинов */
  const [xfer, setXfer] = useState<null | { step: 'from' | 'to'; from?: Sid; note?: string }>(null);
  const [report, setReport] = useState<WorldReport | null>(null);
  const [anim, setAnim] = useState<WorldReport | null>(null);
  /** град, в который игрок идёт: пока в пути проходит год, а отчёт закрыт — входим (см. go / runYear) */
  const afterReport = useRef<Sid | null>(null);
  const alive = useAlive();
  const refreshWorld = () => { setMap(readMap()); setStatsKey(k => k + 1); };
  const [loaded, setLoaded] = useState(false);
  const [imgReady, setImgReady] = useState(false);
  const [imgSrc, setImgSrc] = useState(URLS.mid);
  const [tilesOn, setTilesOn] = useState(false);
  const [playing, setPlaying] = useState<Reveal | null>(null);
  const [sel, setSel] = useState<PlaceId | null>(null);
  const [leaving, setLeaving] = useState(false);
  const busy = !!anim || !!report;
  const [touched, setTouched] = useState(false);
  const [tex, setTex] = useState<Tex | null>(null);
  const timer = useRef<number | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const horizonRef = useRef<HTMLDivElement>(null);
  const standEls = useRef(new Map<PlaceId, HTMLDivElement>());
  const placeRef = useRef<() => void>(() => {});
  const [tilt3d, setTilt3d] = useState(readTilt);
  const worldRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fallRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const ptsRef = useRef<HTMLDivElement>(null);
  const par1 = useRef<HTMLDivElement>(null);
  const par2 = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);
  const fxPts = useRef<FxPts | null>(null);
  const touchedRef = useRef(false);
  const justDragged = useRef(false);
  const statesRef = useRef<Record<PlaceId, PtState | null>>({ p1: null, p2: null, p3: null, p4: null, mt: null, wf: null });
  const pausedRef = useRef(false);

  const markTouched = () => { if (!touchedRef.current) { touchedRef.current = true; setTouched(true); } };

  /* ---------- прогресс: места и тропы открываются строго по очереди ---------- */
  const pending = availableReveals(map).filter(r => !map.shown.includes(r));
  const vis = (r: Reveal) => map.shown.includes(r) || playing === r;
  const fresh = (r: Reveal) => playing === r;
  const pKey = pending.join();
  useEffect(() => {
    if (!loaded || playing || !pending.length) return;
    const r = pending[0];
    const t = window.setTimeout(() => {
      setPlaying(r);
      // первый град после обучения проявляется на месте: камера не приближается (она уже стоит на обзорном виде)
      if (r !== 'p1') { const f = FOCUS[r]; api.current?.flyTo(f.x, f.y, f.k, 0.5, 0.5, 1.5); }
      timer.current = window.setTimeout(() => { setMap(writeMap({ shown: [...readMap().shown, r] })); setPlaying(null); timer.current = null; }, DUR[r]);
    }, r === 'p1' ? 700 : 800);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, playing, pKey]);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  const settled1 = !!map.s1Name, settled2 = !!map.s2Name;
  /* Очередь сообщений при выходе на карту — строго по порядку: 1) имя града, 2) «пока вас не было», 3) «можно построить рынок».
     Каждое следующее ждёт, пока закрыто предыдущее (раньше имя и сводка выскакивали одновременно, а сообщение про рынок терялось). */
  const calm = loaded && !playing && pending.length === 0;
  /* Побывал ли игрок на участке с рощей. Пока нет — карта молчит про рынок; как только вышли из рощи — сразу просим назвать град (диалога об этом в самой роще нет). */
  const groveSeen = useMemo(() => groveVisitedIn(map, hasSettlementSave('s2')), [map]);
  const needName1 = calm && map.tutorialDone && !map.s1Name && map.shown.includes('p1');
  const needName2 = calm && groveSeen && !map.s2Name && map.shown.includes('p2'); // сперва доигрывается раскрытие Белого Хребта, потом просим имя
  const needNameAny = needName1 || needName2;
  const reportDue = calm && !needNameAny && !!map.report && !report;
  const tipMarket = calm && map.tutorialDone && map.shown.includes('p1') && groveSeen && !!map.councilDone && !map.marketTip && !needNameAny && !map.report && !report && !anim;
  /* крестьянин соседнего града благодарит за серебро (первая задача первого города) — после сводки года, когда обоз дошёл */
  const tipHelp = calm && !!map.helpTalk && !needNameAny && !tipMarket && !map.report && !report && !anim;
  const naming = needNameAny || tipMarket || tipHelp;

  const metaLine = (sid: Sid) => { const m = readMeta(sid); return m ? describeMeta(m).stats : undefined; };
  const places = useMemo<Record<PlaceId, Place>>(() => {
    const has2 = hasSettlementSave('s2'), has3 = hasSettlementSave('s3');
    return {
      p1: { id: 'p1', kind: 'city', state: 'settled', name: map.s1Name ?? _t('Первый Град'), sub: _t('Первый град'), labeled: settled1, kicker: _t('Первый град на землях Велеса'), text: TEXT.p1, sid: 's1', action: _t('Продолжить развитие града'), hint: metaLine('s1') },
      p2: settled2
        ? { id: 'p2', kind: 'city', state: 'settled', name: map.s2Name!, sub: _t('Град у рощи'), labeled: true, kicker: _t('Град у рощи'), text: TEXT.p2Done, sid: 's2', action: _t('Вернуться в град'), hint: metaLine('s2') }
        : { id: 'p2', kind: 'city', state: 'open', name: _t('Участок с рощей'), sub: _t('Земли для освоения'), labeled: true, kicker: _t('Земли для освоения'), text: TEXT.p2Open, sid: 's2', action: has2 ? _t('Вернуться в град') : _t('Основать град'), hint: has2 ? metaLine('s2') : _t('Побывайте здесь — когда вы выйдете на карту, месту можно будет дать имя и сделать его градом. Дальше: договориться с Хозяином Рощи, разбить разбойников, посетить древнее капище.') },
      p3: has3
        ? { id: 'p3', kind: 'city', state: 'settled', name: CLIFFS_NAME(), sub: _t('Град в скалах'), labeled: true, kicker: _t('Град в скалах'), text: TEXT.p3Done, sid: 's3', action: _t('Вернуться в град'), hint: metaLine('s3') }
        : { id: 'p3', kind: 'city', state: 'open', name: _t('Тёмные скалы'), sub: _t('Земли для освоения'), labeled: true, kicker: _t('Земли для освоения'), text: TEXT.p3, sid: 's3', action: _t('Основать град'), hint: _t('Скудная земля, камень и железо. Без помощи соседей и запасов на зиму здесь не прожить.') },
      p4: { id: 'p4', kind: 'city', state: 'locked', name: _t('Широкие поля'), sub: _t('Путь к полям'), labeled: true, kicker: _t('Тропа к полям'), text: TEXT.p4, hint: _t('Заглушка: земли ещё не готовы к заселению — продолжение следует.') },
      mt: { id: 'mt', kind: 'landmark', state: 'known', name: _t('Белый Хребет'), sub: _t('Весть от богов'), labeled: true, kicker: _t('Открыто на древнем капище'), text: TEXT.mt, hint: _t('Путь в горы закрыт — продолжение следует.') },
      wf: { id: 'wf', kind: 'landmark', state: 'known', name: _t('Гремучий Порог'), sub: _t('Водопад'), labeled: true, kicker: _t('Достопримечательность'), text: TEXT.wf, hint: _t('За водопадом лежат земли, куда ещё не ступала нога поселенца.'), leftSide: true },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);
  const shown = (id: PlaceId) => vis(id);
  const visible = POINT_LIST.filter(p => shown(p.id)).map(p => places[p.id]);
  statesRef.current = Object.fromEntries(POINT_LIST.map(p => [p.id, shown(p.id) ? places[p.id].state : null])) as Record<PlaceId, PtState | null>;

  const veilR = Object.fromEntries(POINT_LIST.map(p => [p.id, shown(p.id) ? CLEAR_R[p.id] : 0])) as Record<PlaceId, number>;

  /* Текстуры дымки рисуем не одним куском (это был один длинный кадр на ~0.3–1 с, из-за него карта «висла» при входе),
     а по одной в простое браузера: каждая плитка — отдельная порция работы. Пока их нет, слои просто не показаны.
     Размер облачных плиток 128 px вместо 256: на экране они всё равно размыты и растянуты, а работы вчетверо меньше. */
  useEffect(() => {
    let dead = false, handle = 0;
    const jobs: [keyof Tex, () => string][] = [
      ['rip', () => makeRippleTile(5)],
      ['rip', () => makeRippleTile(19)],
      ['bottom', () => makeCloudTile(7, [218, 209, 200], [122, 114, 110], 128, 1.1)],
      ['bottom', () => makeCloudTile(31, [206, 198, 190], [112, 106, 104], 128)],
      ['bottom', () => makeCloudTile(97, [226, 218, 210], [134, 126, 122], 128, 0.9)],
      ['top', () => makeCloudTile(13, [244, 246, 250], [158, 168, 184], 128, 1.05)],
      ['top', () => makeCloudTile(59, [236, 240, 246], [150, 160, 178], 128)],
      ['veil', () => makeCloudTile(23, [208, 220, 232], [120, 138, 160], 128, 1.1)],
      ['veil', () => makeCloudTile(71, [196, 210, 224], [110, 128, 150], 128)],
    ];
    let i = 0;
    const step = () => {
      if (dead || i >= jobs.length) return;
      const [key, make] = jobs[i++];
      const url = make();
      if (dead) return;
      setTex(prev => {
        const cur: Tex = prev ?? { bottom: [], top: [], veil: [], rip: [] };
        return { ...cur, [key]: [...cur[key], url] };
      });
      handle = whenIdle(step);
    };
    handle = whenIdle(step, 500);
    return () => { dead = true; cancelWhenIdle(handle); };
  }, []);
  const maskStyle = useMemo(() => ({ WebkitMaskImage: `url(${URLS.water})`, maskImage: `url(${URLS.water})` }), []);

  /* ---------- камера, ввод и холст эффектов ---------- */
  useEffect(() => {
    const root = rootRef.current!, view = viewRef.current!, stage = stageRef.current!, horizon = horizonRef.current, world = worldRef.current!, canvas = canvasRef.current!, pts = ptsRef.current;
    /* контекст может не создаться (нет памяти / слишком большой холст). Раньше на этом падал весь кадр:
       карта оставалась чёрной. Теперь эффекты просто отключаются, а карта, камера и точки работают. */
    const ctx = canvas.getContext('2d');
    const c: Cam = { tx: 0, ty: 0, k: 1, kt: 1, vx: 0, vy: 0, ax: 0, ay: 0, wx: 0, wy: 0, zoomActive: false, flight: null, cover: 1, kMin: 1, kMax: 3 };
    /* vw × vh — размер СЦЕНЫ (камера считает всё в её координатах); rw × rh — размер экрана.
       Без наклона они равны; с наклоном сцена больше экрана (запас под сжатый дальний край — см. tilt.ts). */
    let vw = 1, vh = 1, rw = 1, rh = 1, inited = false, raf = 0, last = performance.now(), lastK = -1;
    /* наклон: cur — текущий угол (плавно едет к цели), maxA — полный угол, P — расстояние перспективы.
       on3d — выбор игрока; dims3d — сцена пока имеет запас (при выключении сжимается только когда карта легла обратно). */
    const tilt = { cur: 0, maxA: 0, P: 1000, armed: false };
    let on3d = readTilt(), dims3d = on3d;
    const D2R = Math.PI / 180;
    /* Позиция камеры, с которой рисуется кадр: translate слоя карты притянут к физическому пикселю. Дробный сдвиг у масштабированного слоя
       заставляет видеокарту каждый кадр пересэмплировать текстуру карты — мелкие детали и подписи «плывут» и мерцают, пока камера едет.
       Холст эффектов считает от тех же rx/ry, поэтому частицы не «дрожат» относительно карты. */
    let rx = 0, ry = 0;
    /* Движение камеры: пока она едет, тяжёлые декоративные слои (дымка, рябь, тени облаков) гаснут (.cam в worldmap.css) и возвращаются,
       когда камера встала. Движение определяем по самому смещению — так учтены и перетаскивание, и инерция, и зум, и «полёты» камеры. */
    let camMoving = false, camUntil = 0, pTx = NaN, pTy = NaN, pK = NaN;
    const svgEl = world.querySelector('svg.wm-svg') as SVGSVGElement | null;
    /* плотность частиц: на маленьких экранах нет смысла рисовать столько же искр, бликов и светляков —
       их всё равно не видно по отдельности, а кадр они грузят заметно */
    let q = 1;
    /* «Регулятор качества» (см. frame): если кадры стабильно долгие, слои эффектов отключаются по ступеням — 0 полный вид, 1 легче, 2 минимум.
       Ступень живёт в sessionStorage, чтобы после входа в град и возврата карта не начинала снова с самого тяжёлого. */
    let lvl = 0;
    try { lvl = Math.max(0, Math.min(2, Number(sessionStorage.getItem('veles-fx')) || 0)); } catch { /* ignore */ }
    let gAcc = 0, gN = 0, goodMs = 0, holdUntil = 0, upWait = 0;
    /* холст эффектов — это мягкие пятна и искры: 1.5 физического пикселя на CSS-пиксель достаточно.
       Раньше на retina он был 2× и каждый кадр заливался блендом 'lighter' по 8+ млн пикселей — отсюда тормоза и артефакты. */
    const maxDpr = () => Math.min(lvl >= 1 ? 1 : 1.5, window.devicePixelRatio || 1);
    let dpr = maxDpr();
    const PAR = [
      { el: par1.current, tile: 900, par: 1.35, sx: 16, sy: 4 },
      { el: par2.current, tile: 1500, par: 1.9, sx: -24, sy: 6 },
    ].filter((L): L is { el: HTMLDivElement; tile: number; par: number; sx: number; sy: number } => !!L.el);

    const clampK = (k: number) => Math.min(c.kMax, Math.max(c.kMin, k));
    const clampPos = () => {
      const minX = vw - W * c.k, minY = vh - H * c.k;
      if (c.tx > 0) { c.tx = 0; c.vx = 0; } else if (c.tx < minX) { c.tx = minX; c.vx = 0; }
      if (c.ty > 0) { c.ty = 0; c.vy = 0; } else if (c.ty < minY) { c.ty = minY; c.vy = 0; }
    };
    const resize = () => {
      rw = root.clientWidth; rh = root.clientHeight; dpr = maxDpr();
      tilt.P = rh * PERSPECTIVE_K; tilt.maxA = (rw <= 760 ? TILT_DEG_NARROW : TILT_DEG) * D2R;
      if (dims3d) { const o = overscan(tilt.maxA, tilt.P, rw, rh); vw = Math.ceil(rw * o.ox); vh = Math.ceil(rh * o.oy); } else { vw = rw; vh = rh; }
      view.style.perspective = `${tilt.P.toFixed(0)}px`;
      stage.style.width = `${vw}px`; stage.style.height = `${vh}px`; stage.style.left = `${(rw - vw) / 2}px`; stage.style.top = `${(rh - vh) / 2}px`;
      q = (rw * rh >= 1_100_000 ? 1 : 0.6) * (lvl >= 1 ? 0.5 : 1);
      canvas.width = Math.round(vw * dpr); canvas.height = Math.round(vh * dpr);
      /* cover — «вписанный в экран вид» (от него считаются полёты камеры и размер значков), kMin — самый дальний вид: сцена должна быть закрыта картой целиком */
      c.cover = Math.max(rw / W, rh / H); c.kMin = Math.max(vw / W, vh / H);
      /* Предел приближения по разрешению картинки: nativeK — масштаб, при котором один пиксель картинки (IMG_W px на 1400 единиц мира)
         равен одному физическому пикселю экрана. Дальше увеличивать нельзя — карта начнёт «мылиться». Небольшой запас (×1.1) незаметен глазу;
         на очень плотных экранах оставляем хотя бы ×1.25 от самого дальнего вида, чтобы карту всё же можно было рассмотреть. */
      const nativeK = ((HI_RES ? IMG_W : IMG_W / 2) / W) / (window.devicePixelRatio || 1);
      /* Второй предел — «не слишком близко»: на больших экранах предел по резкости (nativeK) пускал камеру почти вдвое ближе вписанного вида, и карта
         превращалась в крупные куски без общей картины. Теперь ближе чем в MAX_ZOOM раза от самого дальнего вида камера не подъезжает. */
      c.kMax = Math.max(c.kMin * 1.25, Math.min(nativeK * 1.1, c.kMin * MAX_ZOOM));
      for (const L of PAR) { L.el.style.left = `${-L.tile}px`; L.el.style.top = `${-L.tile}px`; L.el.style.width = `${rw + L.tile}px`; L.el.style.height = `${rh + L.tile}px`; }
      if (!inited) { inited = true; c.k = c.kt = c.kMin; c.tx = (vw - W * c.k) / 2; c.ty = (vh - H * c.k) / 2; }
      c.k = clampK(c.k); c.kt = clampK(c.kt); clampPos();
    };
    /** пересчитать размеры, оставив в центре экрана ту же точку мира (включение / выключение 3D меняет размер сцены) */
    const reframe = () => {
      const wcx = (vw / 2 - c.tx) / c.k, wcy = (vh / 2 - c.ty) / c.k;
      resize();
      c.tx = vw / 2 - wcx * c.k; c.ty = vh / 2 - wcy * c.k; clampPos();
    };
    /** экранная точка → точка сцены (обратная проекция наклона): по ней считаются перетаскивание и зум */
    const toStage = (cx: number, cy: number) => {
      const r = root.getBoundingClientRect(), p = unproject(cx - r.left - rw / 2, cy - r.top - rh / 2, tilt.cur, tilt.P);
      return { x: p.u + vw / 2, y: p.v + vh / 2 };
    };
    const setLvl = () => {
      root.classList.toggle('fx1', lvl >= 1); root.classList.toggle('fx2', lvl >= 2);
      try { sessionStorage.setItem('veles-fx', String(lvl)); } catch { /* ignore */ }
      resize();
    };
    resize();
    root.classList.toggle('fx1', lvl >= 1); root.classList.toggle('fx2', lvl >= 2);
    window.addEventListener('resize', resize);

    api.current = {
      flyTo(wx, wy, kRel, sx = 0.5, sy = 0.5, rate = 2.6) {
        const k = clampK(c.cover * kRel);
        const tx = Math.min(0, Math.max(vw - W * k, vw * sx - wx * k)), ty = Math.min(0, Math.max(vh - H * k, vh * sy - wy * k));
        c.flight = { tx, ty, k, rate }; c.zoomActive = false; c.vx = c.vy = 0;
      },
      zoomBy(f) {
        c.flight = null; c.kt = clampK(c.kt * f); c.ax = vw / 2; c.ay = vh / 2;
        c.wx = (c.ax - c.tx) / c.k; c.wy = (c.ay - c.ty) / c.k; c.zoomActive = true;
      },
      jumpTo(wx, wy) {
        c.flight = null; c.zoomActive = false; c.vx = c.vy = 0;
        c.tx = vw / 2 - wx * c.k; c.ty = vh / 2 - wy * c.k; clampPos();
      },
      set3d(on) {
        if (on === on3d) return;
        on3d = on; c.flight = null; c.zoomActive = false; c.vx = c.vy = 0;
        if (on && !dims3d) { dims3d = true; reframe(); }
        tilt.armed = true; // при выключении сцена сожмётся в frame(), когда карта уже легла
      },
      arm() {
        tilt.armed = true;
        // «меньше движения» в системе: без плавного наклона — карта сразу ложится как надо
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { tilt.cur = on3d ? tilt.maxA : 0; applyTilt(); }
      },
    };

    /* --- ввод: перетаскивание, инерция, колесо, щипок, клавиши --- */
    const ptrs = new Map<number, { x: number; y: number }>();
    let drag: null | { id: number; sx: number; sy: number; lx: number; ly: number; lt: number; moved: boolean } = null;
    let pinch: null | { d0: number; k0: number; wx: number; wy: number } = null;
    const stopAuto = () => { c.flight = null; c.zoomActive = false; c.kt = c.k; };
    const inUi = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('[data-ui]');

    const onDown = (e: PointerEvent) => {
      if ((e.pointerType === 'mouse' && e.button !== 0) || inUi(e.target)) return;
      const P0 = toStage(e.clientX, e.clientY);
      ptrs.set(e.pointerId, P0);
      stopAuto();
      if (ptrs.size === 1) { drag = { id: e.pointerId, sx: P0.x, sy: P0.y, lx: P0.x, ly: P0.y, lt: performance.now(), moved: false }; c.vx = c.vy = 0; }
      else if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()]; const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, k0: c.k, wx: (mx - c.tx) / c.k, wy: (my - c.ty) / c.k };
        drag = null; root.classList.add('drag'); markTouched();
        try { root.setPointerCapture(e.pointerId); } catch { /* noop */ }
      }
    };
    const onMove = (e: PointerEvent) => {
      if (!ptrs.has(e.pointerId)) return;
      const P1 = toStage(e.clientX, e.clientY);
      ptrs.set(e.pointerId, P1);
      if (pinch && ptrs.size >= 2) {
        const [a, b] = [...ptrs.values()]; const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        c.k = c.kt = clampK(pinch.k0 * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d0));
        c.tx = mx - pinch.wx * c.k; c.ty = my - pinch.wy * c.k; clampPos(); justDragged.current = true; return;
      }
      if (drag && drag.id === e.pointerId) {
        const now = performance.now();
        if (!drag.moved && Math.hypot(P1.x - drag.sx, P1.y - drag.sy) > 5) {
          drag.moved = true; root.classList.add('drag'); markTouched();
          try { root.setPointerCapture(e.pointerId); } catch { /* noop */ }
        }
        if (drag.moved) {
          const dx = P1.x - drag.lx, dy = P1.y - drag.ly, dtm = Math.max(0.008, (now - drag.lt) / 1000);
          c.tx += dx; c.ty += dy; c.vx = c.vx * 0.55 + (dx / dtm) * 0.45; c.vy = c.vy * 0.55 + (dy / dtm) * 0.45;
          clampPos(); justDragged.current = true;
        }
        drag.lx = P1.x; drag.ly = P1.y; drag.lt = now;
      }
    };
    const onUp = (e: PointerEvent) => {
      if (!ptrs.has(e.pointerId)) return;
      ptrs.delete(e.pointerId);
      if (drag && drag.id === e.pointerId) { if (performance.now() - drag.lt > 90) { c.vx = c.vy = 0; } drag = null; }
      if (pinch && ptrs.size < 2) {
        pinch = null; c.vx = c.vy = 0;
        const rest = [...ptrs.entries()][0];
        if (rest) drag = { id: rest[0], sx: rest[1].x, sy: rest[1].y, lx: rest[1].x, ly: rest[1].y, lt: performance.now(), moved: true };
      }
      if (!ptrs.size) { root.classList.remove('drag'); window.setTimeout(() => { justDragged.current = false; }, 60); }
    };
    const onWheel = (e: WheelEvent) => {
      if (inUi(e.target)) return;
      e.preventDefault(); markTouched();
      const dy = Math.max(-240, Math.min(240, e.deltaY * (e.deltaMode === 1 ? 16 : 1)));
      c.flight = null; c.kt = clampK(c.kt * Math.exp(-dy * 0.0017));
      const A = toStage(e.clientX, e.clientY);
      c.ax = A.x; c.ay = A.y; c.wx = (c.ax - c.tx) / c.k; c.wy = (c.ay - c.ty) / c.k; c.zoomActive = true;
    };
    const onDbl = (e: MouseEvent) => {
      if (inUi(e.target) || (e.target as HTMLElement).closest('button')) return;
      const A = toStage(e.clientX, e.clientY);
      c.flight = null; c.kt = clampK(c.kt * 1.5); c.ax = A.x; c.ay = A.y; c.wx = (c.ax - c.tx) / c.k; c.wy = (c.ay - c.ty) / c.k; c.zoomActive = true; markTouched();
    };
    const keys = new Set<string>();
    const MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('input,textarea')) return; // при вводе имени города клавиши не двигают карту
      if (MOVE_KEYS.includes(e.code)) { keys.add(e.code); c.flight = null; markTouched(); e.preventDefault(); }
      else if (e.code === 'Equal' || e.code === 'NumpadAdd') api.current!.zoomBy(1.35);
      else if (e.code === 'Minus' || e.code === 'NumpadSubtract') api.current!.zoomBy(1 / 1.35);
    };
    const onKeyUp = (e: KeyboardEvent) => { keys.delete(e.code); };
    root.addEventListener('pointerdown', onDown);
    root.addEventListener('pointermove', onMove);
    root.addEventListener('pointerup', onUp);
    root.addEventListener('pointercancel', onUp);
    root.addEventListener('wheel', onWheel, { passive: false });
    root.addEventListener('dblclick', onDbl);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    /* --- эффекты на холсте --- */
    const sp = {
      gold: makeSprite([255, 214, 120]), ember: makeSprite([255, 140, 60]), cyan: makeSprite([190, 235, 255]),
      violet: makeSprite([175, 155, 255]), pale: makeSprite([255, 240, 205]), known: makeSprite([150, 225, 240]),
      smoke: makeSprite([206, 197, 189], 96), cloud: makeSprite([240, 244, 250], 96),
    };
    const flies = Array.from({ length: 150 }, () => ({ i: Math.floor(Math.random() * 1e6), ph: rand(0, 6.28), sp: rand(0.4, 1.1), s: rand(7, 15), r: rand(4, 11) }));
    const glints = Array.from({ length: 220 }, () => ({ ph: rand(0, 6.28), sp: rand(0.5, 1.6), s: rand(5, 11) }));
    const bokeh = Array.from({ length: 16 }, () => ({ u: Math.random(), v: Math.random(), s: rand(40, 110), sp: rand(6, 18), ph: rand(0, 6.28), a: rand(0.03, 0.07) }));
    const flocks = [{ y0: 150, sp: 26, off: 0, n: 5 }, { y0: 430, sp: 19, off: 760, n: 4 }, { y0: 640, sp: 31, off: 330, n: 3 }, { y0: 60, sp: 23, off: 1100, n: 3 }];
    type Ember = { x: number; y: number; vx: number; vy: number; life: number; max: number; s: number; kind: PtState; ph: number };
    const embers: Ember[] = []; const acc: Record<PlaceId, number> = { p1: 0, p2: 0, p3: 0, p4: 0, mt: 0, wf: 0 };
    type Puff = { x: number; y: number; vx: number; vy: number; life: number; max: number; s: number; a: number; top: boolean; ph: number };
    const puffs: Puff[] = [];
    const spawnPuff = (pts: FxPts, top: boolean, initial: boolean) => {
      const src = top ? pts.smokeT : pts.smokeB; if (!src.length) return;
      const b = src[Math.floor(Math.random() * src.length)], max = rand(16, 32);
      puffs.push({ x: b[0], y: b[1], vx: rand(3, 8) * (top ? 0.7 : 1), vy: -rand(0.3, 2.2), life: initial ? rand(0, max) : 0, max, s: rand(80, 170), a: rand(0.07, 0.13), top, ph: rand(0, 6.28) });
    };
    let fall: ((t: number, dt: number) => void) | null = null;

    const drawBird = (x: number, y: number, s: number, f: number) => {
      if (!ctx) return;
      ctx.beginPath();
      ctx.moveTo(x - s, y + f * s * 0.7);
      ctx.quadraticCurveTo(x - s * 0.45, y - s * 0.35 - f * s * 0.2, x, y);
      ctx.quadraticCurveTo(x + s * 0.45, y - s * 0.35 - f * s * 0.2, x + s, y + f * s * 0.7);
      ctx.stroke();
    };
    const smooth01 = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

    const drawFx = (t: number, dt: number) => {
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, vw, vh);
      const zf = c.k / c.cover, pts = fxPts.current, st = statesRef.current;
      const X = (wx: number) => rx + wx * c.k, Y = (wy: number) => ry + wy * c.k; // rx/ry — та же позиция, что у слоя карты (см. frame)
      const nFlies = Math.round(flies.length * q), nGlints = Math.round(glints.length * q), nBokeh = Math.round(bokeh.length * q);

      // клубы дыма и облаков: плывут над нарисованным дымом, обходят значки мест
      ctx.globalCompositeOperation = 'source-over';
      if (pts) {
        const puffCap = lvl >= 2 ? 0 : lvl >= 1 ? 22 : 54;
        for (let n = 0; n < 2 && puffs.length < puffCap; n++) {
          // счётчик «верхних» клубов без создания массива на каждый кадр
          let tops = 0; for (const q of puffs) if (q.top) tops++;
          const top = tops < 16 && Math.random() < 0.4;
          spawnPuff(pts, top, puffs.length < 40);
        }
        for (let i = puffs.length - 1; i >= 0; i--) {
          const p = puffs[i]; p.life += dt;
          if (p.life >= p.max) { puffs.splice(i, 1); continue; }
          p.x += (p.vx + Math.sin(t * 0.25 + p.ph) * 2.5) * dt; p.y += p.vy * dt;
          const l = p.life / p.max, s = Math.min(420, p.s * (0.75 + 0.55 * l) * c.k), sx = X(p.x), sy = Y(p.y); // крупный клуб на сильном приближении — огромная заливка: ограничиваем
          if (sx < -s || sx > vw + s || sy < -s || sy > vh + s) continue;
          let a = p.a * Math.sin(Math.PI * l);
          for (const q of POINT_LIST) if (st[q.id]) a *= smooth01(26, 80, Math.hypot(p.x - q.x, p.y - q.y));
          if (a < 0.004) continue;
          ctx.globalAlpha = a; ctx.drawImage(p.top ? sp.cloud : sp.smoke, sx - s / 2, sy - s / 2, s, s);
        }
        ctx.globalAlpha = 1;
      }
      ctx.globalCompositeOperation = 'lighter';

      if (pts) {
        // светляки в лесах
        const fz = Math.pow(zf, 0.6);
        for (let n = 0; n < nFlies && pts.forest.length; n++) {
          const f = flies[n], base = pts.forest[f.i % pts.forest.length];
          const sx = X(base[0] + Math.sin(t * f.sp + f.ph) * f.r), sy = Y(base[1] + Math.cos(t * f.sp * 0.8 + f.ph * 1.3) * f.r * 0.7);
          if (sx < -30 || sx > vw + 30 || sy < -30 || sy > vh + 30) continue;
          const tw = Math.pow(0.5 + 0.5 * Math.sin(t * 1.4 * f.sp + f.ph * 3), 2.2), s = f.s * fz * (0.6 + tw * 0.7);
          ctx.globalAlpha = 0.25 + tw * 0.75;
          ctx.drawImage(sp.gold, sx - s / 2, sy - s / 2, s, s);
        }
        // блики на воде
        for (let n = 0; n < nGlints && pts.water.length; n++) {
          const g = glints[n], w = pts.water[n % pts.water.length];
          const tw = Math.pow(Math.max(0, Math.sin(t * g.sp + g.ph)), 5);
          if (tw < 0.04) continue;
          const sx = X(w[0]), sy = Y(w[1]);
          if (sx < -20 || sx > vw + 20 || sy < -20 || sy > vh + 20) continue;
          const s = g.s * Math.pow(zf, 0.7) * (0.5 + tw);
          ctx.globalAlpha = tw * 0.75;
          ctx.drawImage(sp.cyan, sx - s, sy - s, s * 2, s * 2);
          ctx.globalAlpha = tw * 0.7;
          const L = s * 0.6; ctx.fillStyle = '#fff'; ctx.fillRect(sx - L, sy - 0.5, L * 2, 1); ctx.fillRect(sx - 0.5, sy - L * 0.6, 1, L * 1.2);
        }
      }

      // искры и огоньки над открытыми местами
      for (const p of POINT_LIST) {
        const s0 = st[p.id]; if (!s0) continue;
        acc[p.id] += (s0 === 'settled' ? 9 : s0 === 'open' ? 4 : s0 === 'locked' ? 3.5 : 2) * dt;
        while (acc[p.id] >= 1 && embers.length < 300 * q) {
          acc[p.id] -= 1;
          embers.push({ x: p.x + rand(-6, 6), y: p.y + rand(-4, 6), vx: rand(-4, 4), vy: -rand(14, 36), life: 0, max: rand(2.2, 4.6), s: rand(6, 13), kind: s0, ph: rand(0, 6.28) });
        }
        if (acc[p.id] > 3) acc[p.id] = 0;
      }
      for (let i = embers.length - 1; i >= 0; i--) {
        const e = embers[i]; e.life += dt;
        if (e.life >= e.max) { embers.splice(i, 1); continue; }
        e.x += (e.vx + Math.sin(t * 2 + e.ph) * 7) * dt; e.y += e.vy * dt;
        const l = e.life / e.max, a = Math.min(1, e.life * 5) * (1 - l) * (1 - l * 0.3);
        const s = e.s * Math.pow(zf, 0.6) * (1 - l * 0.5);
        ctx.globalAlpha = a * 0.95;
        ctx.drawImage(e.kind === 'settled' ? sp.ember : e.kind === 'open' ? sp.gold : e.kind === 'locked' ? sp.violet : sp.known, X(e.x) - s / 2, Y(e.y) - s / 2, s, s);
      }

      // крупные «боке»-пылинки на переднем плане — глубина и эффект приближения
      for (let bi = 0; bi < nBokeh; bi++) {
        const b = bokeh[bi];
        const x = mod(b.u * (vw + 400) + rx * 1.6 + t * b.sp, vw + 400) - 200, y = mod(b.v * (vh + 400) + ry * 1.6 + Math.sin(t * 0.2 + b.ph) * 30, vh + 400) - 200;
        const s = b.s * (0.85 + 0.15 * Math.sin(t * 0.7 + b.ph));
        ctx.globalAlpha = b.a * (0.7 + 0.3 * Math.sin(t * 0.5 + b.ph * 2));
        ctx.drawImage(sp.pale, x - s / 2, y - s / 2, s, s);
      }

      // птицы с тенью на земле
      ctx.globalCompositeOperation = 'source-over'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      const bs = 6.5 * Math.pow(zf, 0.85);
      flocks.forEach((fl, fi) => {
        const lead = mod(t * fl.sp + fl.off, W + 500) - 250, yy = fl.y0 + Math.sin(t * 0.3 + fi) * 24;
        for (let j = 0; j < fl.n; j++) {
          const q = Math.ceil(j / 2), x = X(lead - q * 15), y = Y(yy + (j % 2 ? 1 : -1) * q * 8 + Math.sin(t * 1.1 + j) * 2);
          if (x < -40 || x > vw + 40 || y < -40 || y > vh + 40) continue;
          const f = Math.sin(t * 8 + j * 1.7 + fi);
          ctx.strokeStyle = 'rgba(6,10,14,.18)'; ctx.lineWidth = Math.max(1.6, bs * 0.3);
          drawBird(x + bs * 3.2, y + bs * 5.5, bs * 0.9, f);
          ctx.strokeStyle = 'rgba(14,12,10,.82)'; ctx.lineWidth = Math.max(1.2, bs * 0.2);
          drawBird(x, y, bs, f);
        }
      });
      ctx.globalAlpha = 1;

      // водопад рисуем, только пока он в кадре
      if (fall && X(FALL.x + FALL.w) > 0 && X(FALL.x) < vw && Y(FALL.y + FALL.h) > 0 && Y(FALL.y) < vh) fall(t, dt);
    };

    /* --- наклон: плавно едет к цели; сцена, значки и дымка на горизонте обновляются только пока угол меняется --- */
    const applyTilt = () => {
      const deg = (tilt.cur / D2R).toFixed(3), on = tilt.cur > 0.0004;
      stage.style.transform = on ? `rotateX(${deg}deg)` : 'none';
      if (horizon) horizon.style.opacity = (tilt.maxA ? Math.min(1, tilt.cur / tilt.maxA) : 0).toFixed(3);
      root.classList.toggle('tilted', on);
    };
    const stepTilt = (dt: number) => {
      if (!tilt.armed) return;
      const goal = on3d ? tilt.maxA : 0;
      if (tilt.cur === goal) return;
      tilt.cur += (goal - tilt.cur) * (1 - Math.exp(-dt * 3.2));
      if (Math.abs(goal - tilt.cur) < 0.0006) {
        tilt.cur = goal;
        if (!on3d && dims3d) { dims3d = false; reframe(); } // карта легла: сцене больше не нужен запас
      }
      applyTilt();
    };

    /* Знаки мест стоят над картой лицом к игроку: берём точку на сцене, проецируем на экран (как это сделает CSS для самой карты)
       и ставим знак туда, с масштабом перспективы — дальние чуть меньше, ближние чуть больше. Размер от зума — как раньше: корень от приближения. */
    const dpr0 = () => window.devicePixelRatio || 1;
    const placeStands = () => {
      const zs = Math.sqrt(c.k / c.cover);
      for (const [id, el] of standEls.current) {
        const pt = POINTS[id];
        const p = project(rx + pt.x * c.k - vw / 2, ry + pt.y * c.k - vh / 2, tilt.cur, tilt.P);
        const x = Math.round((rw / 2 + p.x) * dpr0()) / dpr0(), y = Math.round((rh / 2 + p.y) * dpr0()) / dpr0();
        el.style.transform = `translate3d(${x}px,${y}px,0) scale(${(zs * p.s).toFixed(3)})`;
        el.style.zIndex = String(2000 + Math.round(y)); // ближние (ниже на экране) — поверх дальних
      }
    };
    placeRef.current = placeStands;

    /* --- главный цикл --- */
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const raw = now - last;
      const dt = Math.min(0.05, raw / 1000); last = now; const t = now / 1000;
      /* регулятор качества: средняя длина кадра за ~1.5 с. Долго (> 28 мс) — отключаем самые дорогие слои (ступень +1);
         долго и стабильно хорошо — возвращаем (ступень −1), причём каждое следующее возвращение ждёт вдвое дольше, чтобы не мигало. */
      if (raw > 0 && raw < 250 && !document.hidden) { gAcc += raw; gN++; }
      if (gN >= 90) {
        const avg = gAcc / gN; gAcc = 0; gN = 0;
        if (avg > 28 && lvl < 2 && now > holdUntil) { lvl++; holdUntil = now + 4000; goodMs = 0; upWait = upWait ? Math.min(upWait * 2, 240000) : 30000; setLvl(); }
        else if (avg < 19 && lvl > 0) { goodMs += avg * 90; if (goodMs >= upWait && now > holdUntil) { lvl--; goodMs = 0; holdUntil = now + 4000; setLvl(); } }
        else if (avg >= 19) goodMs = 0;
      }

      if (keys.size) {
        const sp2 = 760 * dt, l = keys.has('KeyA') || keys.has('ArrowLeft'), r = keys.has('KeyD') || keys.has('ArrowRight'), u = keys.has('KeyW') || keys.has('ArrowUp'), d = keys.has('KeyS') || keys.has('ArrowDown');
        c.tx += ((l ? 1 : 0) - (r ? 1 : 0)) * sp2; c.ty += ((u ? 1 : 0) - (d ? 1 : 0)) * sp2; c.vx = c.vy = 0;
      }
      if (c.flight) {
        const f = 1 - Math.exp(-dt * c.flight.rate), F = c.flight;
        c.k += (F.k - c.k) * f; c.tx += (F.tx - c.tx) * f; c.ty += (F.ty - c.ty) * f; c.kt = c.k;
        if (Math.abs(F.k - c.k) < 0.002 && Math.abs(F.tx - c.tx) < 0.6 && Math.abs(F.ty - c.ty) < 0.6) { c.k = F.k; c.tx = F.tx; c.ty = F.ty; c.flight = null; }
      } else if (c.zoomActive) {
        c.k += (c.kt - c.k) * (1 - Math.exp(-dt * 9));
        if (Math.abs(c.kt - c.k) < 0.0005) { c.k = c.kt; c.zoomActive = false; }
        c.tx = c.ax - c.wx * c.k; c.ty = c.ay - c.wy * c.k;
      } else if (!drag?.moved && !pinch && (Math.abs(c.vx) > 2 || Math.abs(c.vy) > 2)) {
        c.tx += c.vx * dt; c.ty += c.vy * dt; const damp = Math.exp(-dt * 3.6); c.vx *= damp; c.vy *= damp;
      }
      stepTilt(dt);
      clampPos();

      const dprS = window.devicePixelRatio || 1;
      rx = Math.round(c.tx * dprS) / dprS; ry = Math.round(c.ty * dprS) / dprS;
      const shifted = Math.abs(c.tx - pTx) > 0.25 || Math.abs(c.ty - pTy) > 0.25 || Math.abs(c.k - pK) > 0.0004;
      pTx = c.tx; pTy = c.ty; pK = c.k;
      if (shifted) camUntil = now + 220;
      const mv = now < camUntil;
      if (mv !== camMoving) {
        camMoving = mv; root.classList.toggle('cam', mv);
        // бегущий огонёк на тропе (SMIL) каждый кадр перерисовывает слой троп — на время движения камеры ставим его на паузу
        try { if (mv) svgEl?.pauseAnimations?.(); else svgEl?.unpauseAnimations?.(); } catch { /* ignore */ }
      }

      world.style.transform = `translate3d(${rx.toFixed(2)}px,${ry.toFixed(2)}px,0) scale(${c.k.toFixed(4)})`;
      if (c.k !== lastK) { lastK = c.k; pts?.style.setProperty('--ms', (Math.pow(c.k / c.cover, 0.5) / c.k).toFixed(4)); }
      placeStands();
      for (const L of PAR) L.el.style.transform = `translate3d(${mod(rx * L.par + t * L.sx, L.tile).toFixed(1)}px,${mod(ry * L.par + t * L.sy, L.tile).toFixed(1)}px,0)`;
      if (!pausedRef.current) drawFx(t, dt); // пока поверх карты открыто окно, эффекты под ним не рисуем
    };
    applyTilt();
    raf = requestAnimationFrame(frame);

    let dead = false;
    /* разбор масок — это чтение миллионов пикселей; делаем его в простое, уже после того как карта показана */
    const sampleHandle = whenIdle(() => {
      samplePlaces().then(r => { if (!dead) fxPts.current = r; }).catch(() => { /* эффекты необязательны */ });
    }, 1500);
    loadImg(URLS.fall).then(m => { if (!dead && fallRef.current) fall = createWaterfall(fallRef.current, m); }).catch(() => { /* без водопада карта тоже живёт */ });

    return () => {
      dead = true; cancelAnimationFrame(raf); cancelWhenIdle(sampleHandle); root.classList.remove('cam');
      window.removeEventListener('resize', resize); window.removeEventListener('keydown', onKeyDown); window.removeEventListener('keyup', onKeyUp);
      root.removeEventListener('pointerdown', onDown); root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerup', onUp); root.removeEventListener('pointercancel', onUp);
      root.removeEventListener('wheel', onWheel); root.removeEventListener('dblclick', onDbl);
    };
  }, []);

  /* вступление: камера «подлетает» ближе к землям */
  useEffect(() => {
    if (imgRef.current?.complete && imgRef.current.naturalWidth) { setImgReady(true); setLoaded(true); }
  }, []);
  /* Страховка: если картинка почему-то не пришла (медленная сеть, кэш, сбой декодирования) — интерфейс всё равно
     открываем, под ним уже лежит мини-копия карты. Раньше экран мог висеть на «Земли Велеса…» бесконечно. */
  useEffect(() => { const id = window.setTimeout(() => setLoaded(true), 1600); return () => window.clearTimeout(id); }, []);
  /* HD-плитки — когда экран уже открыт и браузер свободен: основная картинка (средняя копия) не должна ждать десятка мегабайт */
  useEffect(() => {
    if (!loaded || !HI_RES) return;
    const id = whenIdle(() => setTilesOn(true), 2500);
    return () => cancelWhenIdle(id);
  }, [loaded]);
  /* карта нарисована — убираем заставку загрузки из index.html (см. src/boot.ts):
     пока игрок ждал, он видел «ВЕЛЕС» и полосу, а не пустой экран с колесиком браузера */
  useEffect(() => {
    if (!loaded) return;
    let id = 0, on = true;
    void fontsReady().then(() => { if (on) id = requestAnimationFrame(() => requestAnimationFrame(bootDone)); });
    return () => { on = false; cancelAnimationFrame(id); };
  }, [loaded]);
  useEffect(() => {
    if (!loaded) return;
    const f = introFocus(readMap());
    const id = window.setTimeout(() => api.current?.flyTo(f.x, f.y, f.k, 0.5, 0.5, 0.9), 250);
    const id2 = window.setTimeout(() => api.current?.arm(), 500); // вместе с подлётом камеры карта плавно «ложится» в наклон
    return () => { window.clearTimeout(id); window.clearTimeout(id2); };
  }, [loaded]);

  /* Esc: закрыть карточку, иначе назад */
  const esc = useRef<() => void>(() => {});
  esc.current = () => {
    if (isDialogOpen() || naming || anim) return;
    if (report) { closeReport(); return; }
    if (dlg) { if (dlg.k === 'send') setDlg(dlg.back ? { k: 'village', sid: dlg.sid } : null); else closeVillage(); return; }
    if (xfer) { setXfer(null); return; }
    if (sel) setSel(null); else onBack();
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.repeat) { e.preventDefault(); esc.current(); } };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, []);

  const closeVillage = () => { setDlg(null); setSel(null); };
  const liveV = xfer ? activeVillages() : [];
  const note = (text: string) => { setXfer(x => (x ? { ...x, note: text } : x)); window.setTimeout(() => setXfer(x => (x && x.note === text ? { ...x, note: undefined } : x)), 3200); };
  /** режим передачи: клик по точке — выбор града «откуда», затем «куда» */
  const pickTransfer = (id: PlaceId) => {
    const sid = places[id].state === 'settled' ? POINT_VILLAGE[id] : undefined;
    if (!xfer || !sid || !liveV.includes(sid)) { note(_t('Здесь нет града, с которым можно обмениваться.')); return; }
    if (xfer.step === 'from') {
      if (!neighbors(sid).some(n => liveV.includes(n))) { note(_t('От «{0}» пока нет тропы к другому граду.', villageName(sid))); return; }
      setXfer({ step: 'to', from: sid }); markTouched();
      return;
    }
    if (sid === xfer.from) { setXfer({ step: 'from' }); return; }
    if (!neighbors(xfer.from!).includes(sid)) { note(_t('Между этими градами нет прямой тропы — выберите соседний.')); return; }
    const from = xfer.from!; setXfer(null); setSel(null);
    setDlg({ k: 'send', sid: from, to: sid, tab: 'cart', back: false });
  };
  const startTransfer = () => {
    if (busy || naming || playing) return;
    if (xfer) { setXfer(null); return; }
    setSel(null); setDlg(null); setXfer({ step: 'from' });
    api.current?.flyTo(520, 420, 1.45, 0.5, 0.5, 1.6); // обзор сразу обоих градов
  };
  /** ref знака места: элемент попадает в список, который ведёт кадр камеры, и сразу встаёт на своё место */
  const regStand = (id: PlaceId) => (el: HTMLDivElement | null) => {
    if (el) { standEls.current.set(id, el); placeRef.current(); } else standEls.current.delete(id);
  };
  const toggle3d = () => { const v = !tilt3d; setTilt3d(v); writeTilt(v); api.current?.set3d(v); };
  const select = (id: PlaceId) => {
    if (naming) return;
    if (xfer) { pickTransfer(id); return; }
    const vsid = places[id].state === 'settled' ? POINT_VILLAGE[id] : undefined;
    if (vsid) { // град: одно большое окно вместо карточки и отдельных «Дел града»
      setSel(id); markTouched(); setDlg({ k: 'village', sid: vsid });
      const pt = POINTS[id]; api.current?.flyTo(pt.x, pt.y, 1.9, 0.5, 0.45, 2.4);
      return;
    }
    if (sel === id) { setSel(null); return; }
    setSel(id); markTouched();
    const narrow = window.innerWidth <= 760, p = POINTS[id];
    api.current?.flyTo(p.x, p.y, 2.15, narrow ? 0.5 : 0.34, narrow ? 0.28 : 0.5, 2.4);
  };
  const enterNow = (sid: Sid) => { setLeaving(true); window.setTimeout(() => onEnter(sid), 650); };
  /** В любой град можно войти сразу: время на карте стоит, пока вы сами не пустите год. Исключение — поставки: если в очереди есть обоз или дружина,
   *  перед входом сначала проходит анимация поставки и «год» (грады живут, обозы доезжают, смотрим отчёт), и только потом входим.
   *  Если лет без игры уже предел (IDLE_LIMIT) — вход без года: именно этого от нас и просят. */
  const needsYear = (_sid: Sid): boolean => { const m = readMap(); return m.convoys.length > 0 && m.idle < IDLE_LIMIT; };
  const go = (sid: Sid) => {
    if (busy || playing) return;
    if (needsYear(sid)) { runYear(sid); return; }
    enterNow(sid);
  };
  /* «Пока вас не было»: отчёт о том, что изменилось в других градах, пока игрок был в поселении (его кладёт worldSim.leaveSettlement).
     Показывается после того, как граду дано имя (если это нужно), и до сообщения про рынок. */
  useEffect(() => {
    if (!reportDue) return;
    const t = window.setTimeout(() => { const r = readMap().report; if (!r) return; setReport(r); setMap(writeMap({ report: null })); }, 700);
    return () => window.clearTimeout(t);
  }, [reportDue]);
  /** «Конец года»: обозы выезжают, деревни проживают год; на карте — анимация, потом отчёт с цифрами */
  const pressEnd = () => { if (busy || naming || playing) return; runYear(); };
  /** Год проходит: обозы выезжают, грады живут. then — в какой град войти, когда игрок закроет отчёт (дорога в другой град) */
  const runYear = (then?: Sid) => {
    const r = endYear();
    if (!r.ok) { if (then) enterNow(then); else { setDlg({ k: 'help', sid: r.help }); refreshWorld(); } return; }
    afterReport.current = then ?? null;
    setSel(null); setDlg(null); setXfer(null); refreshWorld();
    const mv = r.report.moves.find(m => !!m.hopFrom);
    if (mv) { const a = POINTS[VILLAGE_POINT[mv.hopFrom]], b = POINTS[VILLAGE_POINT[mv.hopTo]]; api.current?.flyTo((a.x + b.x) / 2, (a.y + b.y) / 2, 1.9, 0.5, 0.5, 1.6); }
    setAnim(r.report);
    window.setTimeout(() => { if (!alive.current) return; setAnim(null); setReport(r.report); }, r.report.moves.length ? 4600 : 1300);
  };
  /** отчёт закрыт: если мы шли в другой град — теперь входим в него */
  const closeReport = () => {
    setReport(null);
    const to = afterReport.current; afterReport.current = null;
    if (to) enterNow(to);
  };
  const nameDone = (name: string) => {
    if (needName1) setMap(writeMap({ s1Name: name }));
    else if (needName2) { closeJournal('nameTalk:s2', _t('Назван: «{0}»', name)); setMap(writeMap({ s2Name: name })); }
  };
  const marketTold = () => {
    const n = JOURNAL_NOTES.marketIntro;
    addJournal({ id: 'marketIntro:s1', sid: 's1', kind: n.kind, title: n.title, who: 'peasant2', said: MARKET_TALK.map, meaning: n.meaning, build: n.build });
    setMap(writeMap({ marketTip: true }));
  };

  const isVillage = (pl: Place) => pl.state === 'settled' && !!POINT_VILLAGE[pl.id];
  const card = sel && shown(sel) && !isVillage(places[sel]) ? places[sel] : null;
  const roads = (['r12', 'r23', 'r24'] as const).filter(r => vis(r));
  pausedRef.current = !!(dlg || report || naming);
  const xferOf = (pl: Place): 'from' | 'dst' | 'dim' | undefined => {
    if (!xfer) return undefined;
    const sid = pl.state === 'settled' ? POINT_VILLAGE[pl.id] : undefined;
    if (!sid || !liveV.includes(sid)) return 'dim';
    if (xfer.step === 'from') return neighbors(sid).some(n => liveV.includes(n)) ? 'dst' : 'dim';
    if (sid === xfer.from) return 'from';
    return neighbors(xfer.from!).includes(sid) ? 'dst' : 'dim';
  };
  const idle = loaded && !naming && !playing && pending.length === 0;

  return (
    <div
      ref={rootRef}
      className={`wm-root ${loaded ? 'ready' : ''} ${leaving ? 'leaving' : ''} ${xfer ? 'xfer-on' : ''} ${dlg || report || naming ? 'frozen' : ''} ${playing ? 'wm-busy' : ''}`}
      onContextMenu={e => e.preventDefault()}
      onClick={e => { if (justDragged.current) return; if ((e.target as HTMLElement).closest('button,[data-ui],.wm-label')) return; setSel(null); }}
    >
      <SvgDefs />
      {/* сцена: карта + холст эффектов лежат на одной плоскости, и она наклоняется целиком (перспектива — на .wm-view; см. worldmap/tilt.ts) */}
      <div ref={viewRef} className="wm-view"><div ref={stageRef} className="wm-stage">
      <div ref={worldRef} className="wm-world" style={{ backgroundImage: `url(${URLS.mini})` }}>
        {/* три ступени: HD → средняя → мини; если HD не декодировалась (слабый телефон/старый браузер), карта всё равно будет */}
        <img ref={imgRef} className={`wm-img ${imgReady ? 'on' : ''}`} src={imgSrc} alt={_t('Карта земель Велеса')} draggable={false} decoding="async"
          onLoad={e => {
            /* показываем только после декодирования: иначе браузер декодирует 6 Мп прямо во время проявления
               и карта дёргается на первые полсекунды */
            const im = e.currentTarget, done = () => { setImgReady(true); setLoaded(true); };
            if (im.decode) im.decode().then(done).catch(done); else done();
          }}
          onError={() => { setImgReady(false); setImgSrc(s => s === URLS.mid ? URLS.mini : s); }} />

        {/* HD: четыре плитки (запас 8 px на стыках, под ними — средняя копия, поэтому швов не видно) */}
        {tilesOn && URLS.tiles.map((u, i) => <MapTile key={u} src={u} cls={['tl', 'tr', 'bl', 'br'][i]} />)}

        {/* вода: дыхание света + два слоя ряби, только по маске воды */}
        <div className="wm-water breath" style={maskStyle} />
        {tex?.rip[0] && <div className="wm-water ripA" style={maskStyle}><div className="wm-rip r1" style={{ backgroundImage: `url(${tex.rip[0]})` }} /></div>}
        {tex?.rip[1] && <div className="wm-water ripB" style={maskStyle}><div className="wm-rip r2" style={{ backgroundImage: `url(${tex.rip[1]})` }} /></div>}

        {/* падающая вода водопада */}
        <canvas ref={fallRef} className="wm-fall" style={{ left: FALL.x, top: FALL.y, width: FALL.w, height: FALL.h }} />

        {/* тени облаков */}
        <div className="wm-layer wm-shadows">
          <div className="wm-sh" style={{ ['--y' as string]: '40px', animationDelay: '-20s' }} />
          <div className="wm-sh" style={{ ['--y' as string]: '330px', animationDelay: '-85s', width: 800 }} />
          <div className="wm-sh" style={{ ['--y' as string]: '520px', animationDelay: '-135s', height: 260 }} />
        </div>

        {/* анимированная дымка поверх нарисованного дыма (низ) и облаков (верх) */}
        {tex && <Mist kind="bottom" mask={URLS.fogBottom} tiles={tex.bottom} />}
        {tex && <Mist kind="top" mask={URLS.fogTop} tiles={tex.top} />}

        {/* завеса тумана над неоткрытыми землями: «просветы» растут вокруг открытых мест */}
        <Veil radii={veilR} tiles={tex?.veil ?? NO_TILES} paused={!!playing || !!dlg || !!report || naming} />

        <WorldTitle />

        {/* тропы */}
        <svg className="wm-svg" viewBox={`0 0 ${W} ${H}`}>
          <defs>
            <radialGradient id="wm-ember-g"><stop offset="0" stopColor="#ffe9a6" stopOpacity="1" /><stop offset=".5" stopColor="#ffb040" stopOpacity=".7" /><stop offset="1" stopColor="#ff7a20" stopOpacity="0" /></radialGradient>
          </defs>
          {roads.map(id => <Road key={id} id={id} drawing={fresh(id)} />)}
          {anim && <ConvoyLayer moves={anim.moves} dur={3.6} />}
        </svg>

        {/* --ms (обратный масштаб значков) живёт на этой обёртке: при зуме пересчитываются стили пяти точек,
            а не всего мира с дымкой, завесой и масками — именно это давало рывки при приближении */}
        <div ref={ptsRef} className="wm-pts">
          {visible.map(pl => <div key={pl.id} className={`wm-pool ${pl.state}`} style={{ left: POINTS[pl.id].x, top: POINTS[pl.id].y }} />)}
          {visible.map(pl => <Ground key={pl.id} p={POINTS[pl.id]} place={pl} fresh={fresh(pl.id)} xfer={xferOf(pl)} />)}
        </div>
      </div>
      <canvas ref={canvasRef} className="wm-fx" />
      </div></div>

      {/* экранные слои */}
      {/* маска-виньетка — на неподвижной обёртке: раньше она лежала на самом движущемся слое и на каждом обороте плитки (mod) «перепрыгивала» на 900–1500 px */}
      <div className="wm-parbox n1"><div ref={par1} className="wm-par" style={{ backgroundImage: tex?.top[1] ? `url(${tex.top[1]})` : undefined, backgroundSize: '900px 900px', opacity: 0.11 }} /></div>
      <div className="wm-parbox n1"><div ref={par2} className="wm-par" style={{ backgroundImage: tex?.bottom[2] ? `url(${tex.bottom[2]})` : undefined, backgroundSize: '1500px 1500px', opacity: 0.08 }} /></div>
      <div className="wm-sun" />
      <div className="wm-rays" />
      <div className="wm-grade" />
      {/* дымка у горизонта: дальний край наклонённой карты тонет в тумане (виден только в 3D) */}
      <div ref={horizonRef} className="wm-horizon" />
      {/* знаки и подписи мест: стоят над картой (не наклоняются), положение пишет кадр камеры */}
      <div className="wm-stands">
        <EmblemDefs />
        {visible.map(pl => <Stand key={pl.id} place={pl} fresh={fresh(pl.id)} selected={sel === pl.id} xfer={xferOf(pl)} onClick={() => select(pl.id)} reg={regStand(pl.id)} />)}
      </div>

      {/* интерфейс */}
      <button data-ui className="wm-ui wm-btn wm-back" onClick={onBack}><kbd>Esc</kbd>  {_t('Назад')}</button>

      <Journal entries={map.journal ?? []} names={{ s1: map.s1Name ?? _t('Первый Град'), s2: map.s2Name ?? _t('Град у рощи'), s3: CLIFFS_NAME() }} hide={!!card} />

      <Treasury stats={stats} names={{ s1: map.s1Name, s2: map.s2Name, s3: CLIFFS_NAME() }} hide={!!card && window.innerWidth <= 760} />

      <div data-ui className={`wm-ui wm-zoom ${card ? 'hide' : ''}`}>
        <button className="wm-btn" title={_t('Приблизить (+)')} onClick={() => api.current?.zoomBy(1.4)}>+</button>
        <button className="wm-btn" title={_t('Отдалить (−)')} onClick={() => api.current?.zoomBy(1 / 1.4)}>−</button>
        <button className="wm-btn" title={_t('К землям')} onClick={() => { setSel(null); const f = introFocus(map); api.current?.flyTo(f.x, f.y, f.k); }}>⌂</button>
        <button className={`wm-btn wm-3d ${tilt3d ? 'on' : ''}`} title={tilt3d ? _t('Плоская карта') : _t('Объёмная карта (3D)')} aria-pressed={tilt3d} onClick={toggle3d}>3D</button>
      </div>

      <div data-ui className="wm-ui wm-nav">
        {visible.map(p => <button key={p.id} className={`wm-btn ${p.state}`} onClick={() => select(p.id)}><i />{p.name}</button>)}
      </div>

      <div className={`wm-ui wm-hint ${touched || card || !idle ? 'off' : ''}`}>{_t('Зажмите кнопку мыши и тяните карту · Колесо — масштаб · WASD — движение')}</div>

      {card && !naming && (
        <div data-ui key={card.id} className={`wm-ui wm-card ${card.state} ${card.leftSide ? 'left' : ''}`}>
          <button className="wm-btn wm-x" onClick={() => setSel(null)} aria-label={_t('Закрыть')}>✕</button>
          <div className="wm-kicker">{card.kicker}</div>
          <h2>{card.name}</h2>
          <p>{card.text}</p>
          {card.hint && <div className="wm-hintline">{card.hint}</div>}
          {card.sid && needsYear(card.sid) && <div className="wm-hintline">{_t('📦 В очереди есть поставки: перед входом они доедут — пройдёт год, и вы увидите, как изменились грады.')}</div>}
          <div className="wm-card-actions">
            {card.sid ? <button className="wm-btn primary" onClick={() => go(card.sid!)}>{card.action}</button> : <button className="wm-btn" disabled={card.state === 'locked'} onClick={() => setSel(null)}>{card.state === 'locked' ? _t('Путь закрыт') : _t('Закрыть')}</button>}
          </div>
        </div>
      )}

      {tipHelp && <DialogueBox who="peasant" name={_t('из «{0}»', map.s2Name ?? _t('Град у рощи'))} kicker={_t('Весть из соседнего града')} z={95} bottom={28}
        text={_t('Добре, добре! Сего серебра нам станет и откупиться на первое время, и дружину снабдить. Благодарствуем, братие!')}
        options={[{ label: _t('Славно'), onPick: () => setMap(writeMap({ helpTalk: false })) }]} />}
      {tipMarket && <CouncilTalk s1={map.s1Name ?? _t('Первый Град')} s2={map.s2Name ?? _t('Град у рощи')} onDone={marketTold} />}
      {needName1 && <NameDialog title={_t('Имя первого града')} lead={_t('Путники высадились, лагерь поставлен, Градница стоит. Как назовём наше первое поселение? Имя будет вписано на карту земель Велеса.')} onDone={nameDone} />}
      {needName2 && <NameDialog title={_t('Имя нового града')} lead={_t('Мы побывали на новых землях — место обжито. Дадим ему имя, и оно станет градом: между градами можно будет передавать припасы и людей. По тропам бродят лихие люди, так что соседям скоро понадобится помощь.')} onDone={nameDone} />}

      {loaded && map.tutorialDone && !naming && (
        <YearPanel map={map} busy={busy || !!playing} planned={map.convoys.length} onEnd={pressEnd} onHelp={() => setDlg({ k: 'help', sid: map.help ?? map.current ?? 's1' })} onTransfer={startTransfer} transferOn={!!xfer} />
      )}
      {xfer && !anim && <TransferBanner step={xfer.step} from={xfer.from} note={xfer.note} onCancel={() => setXfer(null)} />}
      {anim && <div className="wm-yearbanner" key={anim.toClock}><span>{_t('Конец года')}</span><b>{_t('Год')} {yearOf(anim.fromClock)} → {yearOf(anim.toClock)}</b></div>}
      {dlg?.k === 'village' && !anim && <VillageWindow sid={dlg.sid} place={places[VILLAGE_POINT[dlg.sid]]} map={map} onClose={closeVillage} onTransfer={tab => setDlg({ k: 'send', sid: dlg.sid, tab, back: true })} onEnter={() => { setDlg(null); setSel(null); go(dlg.sid); }} refresh={refreshWorld} travel={needsYear(dlg.sid)} />}
      {dlg?.k === 'send' && <TransferDialog from={dlg.sid} to={dlg.to} tab={dlg.tab} onClose={() => setDlg(dlg.back ? { k: 'village', sid: dlg.sid } : null)}
        onDone={() => {
          refreshWorld();
          if (dlg.back) { setDlg({ k: 'village', sid: dlg.sid }); return; }
          /* пришли из режима «Передача»: поставка в очереди — режим закончен (ещё одна передача — нажать «Передача» снова) */
          setDlg(null); setXfer(null); setSel(null);
        }} />}
      <DeliveryQueue map={map} hide={!!card || !!naming || !!dlg || !!report || !!anim} onCancel={id => { cancelConvoy(id); refreshWorld(); }} />
      {dlg?.k === 'help' && <HelpModal sid={dlg.sid} onClose={() => setDlg(null)} onEnter={() => { setDlg(null); go(dlg.sid); }} />}
      {report && <ReportModal report={report} onClose={closeReport} nextLabel={afterReport.current ? _t('Войти в «{0}»', villageName(afterReport.current)) : undefined} />}

      <div className="wm-loader"><span>{_t('Земли Велеса…')}</span></div>
      <div className="wm-fade" />
    </div>
  );
}
