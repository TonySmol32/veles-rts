import { ensureBuildingModel } from '../game/buildings';
import { useEffect, useRef, useState } from 'react';
import type { Game } from '../game/game';
import type { Building, Unit } from '../game/entities';
import { BDEFS, BUILD_ORDER, CAT_NAME, NEED_TEXT, PROFS, TECHS, TRADE_PRICES, UDEFS, ZONES, RES_LIST, type BCat, type ProfId, type Res } from '../game/defs';
import { offerLeshy } from '../game/story';
import { orderMove } from '../game/ai';
import { sfx } from '../game/sfx';
import { Bar, CostRow, Portrait, PROF_EMOJI, ResIcon, Tip, UnitPortrait } from './common';
import { GW, GH, W, H, CS } from '../game/world';
import { Crosshair, Shield, Swords, Sword, Hand, Wheat, ArrowUpCircle, Trash2, X, Plus, Minus, Flag, ChevronDown, ChevronUp, Heart, Footprints } from 'lucide-react';
import { _t } from '../i18n';
import { HaulPanel } from './Haul';
import { haulSpec } from '../game/haul';
import { ancientShrine } from '../game/shrine';
import { marketMarkAt } from '../game/marketSpot';
import settlementArt from '../assets/hud/settlement-field.webp';
import { CompassMark, HouseEmblem, IcFirGreen, IcHammer, IcHouse, IcLeaf, IcPeople, IcSwords } from './hudIcons';

/** высота нижних карточек (миникарта, выбор, строительство) — у всех одна */
export const DOCK_H = 172;

/* ---------------- Миникарта ---------------- */
const MM_W = 232, MM_H = 160;

/** Бесшовная текстура дымки: fbm-шум на периодических решётках. Создаётся один раз. */
let mistTile: HTMLCanvasElement | null = null;
function getMistTile(): HTMLCanvasElement {
  if (mistTile) return mistTile;
  const S = 128, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d')!, img = c.createImageData(S, S);
  let seed = 90210; const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const amp = [0.5, 0.28, 0.14, 0.08];
  const octs = [4, 8, 16, 32].map(n => ({ n, a: Array.from({ length: n * n }, rnd) }));
  const sm = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let v = 0;
    octs.forEach((o, k) => {
      const fx = (x / S) * o.n, fy = (y / S) * o.n, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = sm(fx - x0), ty = sm(fy - y0);
      const X0 = x0 % o.n, Y0 = y0 % o.n, X1 = (x0 + 1) % o.n, Y1 = (y0 + 1) % o.n;
      const p00 = o.a[Y0 * o.n + X0], p10 = o.a[Y0 * o.n + X1], p01 = o.a[Y1 * o.n + X0], p11 = o.a[Y1 * o.n + X1];
      v += amp[k] * (p00 + (p10 - p00) * tx + (p01 - p00) * ty + (p00 - p10 - p01 + p11) * tx * ty);
    });
    v = Math.max(0, Math.min(1, (v - 0.3) * 2.2)); // облака с просветами между ними
    const o = (y * S + x) * 4; img.data[o] = 170; img.data[o + 1] = 198; img.data[o + 2] = 222; img.data[o + 3] = Math.round(v * 255);
  }
  c.putImageData(img, 0, 0); mistTile = cv; return cv;
}

export function Minimap({ g, compact }: { g: Game; compact?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drag = useRef(false);
  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const c = cv.getContext('2d')!;
    const mk = (w: number, h: number) => { const k = document.createElement('canvas'); k.width = w; k.height = h; return k; };
    const ownCv = mk(GW, GH), maskCv = mk(GW, GH), mist = mk(MM_W, MM_H);
    const oc = ownCv.getContext('2d')!, kc = maskCv.getContext('2d')!, mc = mist.getContext('2d')!;
    const own = oc.createImageData(GW, GH), mask = kc.createImageData(GW, GH);
    const A = new Float32Array(GW * GH), B = new Float32Array(GW * GH);
    const pat = mc.createPattern(getMistTile(), 'repeat')!;
    const TILE = 128;

    /* раз в 250 мс: что принадлежит нам и где лежит дымка (неизведано — густая, изведано, но не видно — лёгкая) */
    const rebuild = () => {
      const f = g.world.fog;
      for (let i = 0; i < GW * GH; i++) {
        const z = g.world.zoneGrid[i], mine = g.zones[z].owner === 1 && g.world.landGrid[i];
        own.data[i * 4] = 255; own.data[i * 4 + 1] = 215; own.data[i * 4 + 2] = 90; own.data[i * 4 + 3] = mine ? 52 : 0;
        A[i] = f.visible[i] ? 0 : f.explored[i] ? 0.4 : 0.94;
      }
      for (let pass = 0; pass < 2; pass++) { // размытие 3×3: края дымки мягкие, без «пикселей» карты
        for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
          let sum = 0, n = 0;
          for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= GH) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= GW) continue; sum += A[yy * GW + xx]; n++; } }
          B[y * GW + x] = sum / n;
        }
        A.set(B);
      }
      for (let i = 0; i < GW * GH; i++) { mask.data[i * 4] = 255; mask.data[i * 4 + 1] = 255; mask.data[i * 4 + 2] = 255; mask.data[i * 4 + 3] = Math.round(A[i] * 255); }
      oc.putImageData(own, 0, 0); kc.putImageData(mask, 0, 0);
    };

    /* живая дымка: тёмно-синяя основа и два слоя облаков, плывущие в разные стороны */
    const drawMist = (sec: number) => {
      mc.globalCompositeOperation = 'source-over'; mc.setTransform(1, 0, 0, 1, 0, 0); mc.clearRect(0, 0, MM_W, MM_H);
      const base = mc.createLinearGradient(0, 0, MM_W, MM_H); base.addColorStop(0, '#243746'); base.addColorStop(1, '#172532');
      mc.fillStyle = base; mc.fillRect(0, 0, MM_W, MM_H);
      const layer = (scale: number, vx: number, vy: number, alpha: number) => {
        const span = TILE * scale, ox = (vx * sec) % span, oy = (vy * sec) % span;
        mc.globalAlpha = alpha * (0.88 + 0.12 * Math.sin(sec * 0.45 + scale * 3));
        mc.setTransform(scale, 0, 0, scale, ox, oy); mc.fillStyle = pat;
        mc.fillRect(-ox / scale - TILE, -oy / scale - TILE, MM_W / scale + TILE * 2, MM_H / scale + TILE * 2);
      };
      layer(1.55, 4.5, 1.2, 0.78); layer(0.9, -3, 2.6, 0.5);
      mc.setTransform(1, 0, 0, 1, 0, 0); mc.globalAlpha = 1;
      mc.globalCompositeOperation = 'destination-in'; mc.imageSmoothingEnabled = true; mc.drawImage(maskCv, 0, 0, MM_W, MM_H);
      mc.globalCompositeOperation = 'source-over';
    };

    const diamond = (x: number, y: number, r: number) => { c.beginPath(); c.moveTo(x, y - r); c.lineTo(x + r, y); c.lineTo(x, y + r); c.lineTo(x - r, y); c.closePath(); c.fill(); };
    const draw = (now: number) => {
      c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
      c.drawImage(g.minimapBase, 0, 0, MM_W, MM_H);
      c.drawImage(ownCv, 0, 0, MM_W, MM_H);
      drawMist(now / 1000);
      c.drawImage(mist, 0, 0);
      const sx = MM_W / W, sy = MM_H / H;
      c.fillStyle = '#e6cf94';
      for (const b of g.buildings) { if (b.dead) continue; diamond(b.x * sx, b.z * sy, 2.6); }
      const mk = marketMarkAt(g); // Первый Град: место рынка — пульсирующее золотое кольцо
      if (mk) {
        const k = 0.5 + 0.5 * Math.sin(now / 260), px = mk.x * sx, py = mk.z * sy;
        c.save(); c.strokeStyle = `rgba(255,214,110,${0.5 + 0.45 * k})`; c.lineWidth = 1.6; c.shadowColor = 'rgba(0,0,0,.7)'; c.shadowBlur = 3;
        c.beginPath(); c.arc(px, py, 4.4 + k * 2.4, 0, 7); c.stroke();
        c.fillStyle = '#ffd66e'; diamond(px, py, 2.8); c.restore();
      }
      for (const z of g.zones) { if (z.explored > 0.1 && z.owner === 0 && z.hostile > 0) { c.fillStyle = 'rgba(255,60,50,.9)'; c.beginPath(); c.arc(z.def.cx * sx, z.def.cz * sy, 3, 0, 7); c.fill(); } }
      const dot = (x: number, y: number, r: number, col: string) => { c.fillStyle = col; c.beginPath(); c.arc(x * sx, y * sy, r, 0, 7); c.fill(); };
      for (const u of g.units) {
        if (u.dead) continue;
        if (u.team === 'player') dot(u.x, u.z, 1.7, u.isSoldier ? '#ffe08a' : '#8ff0a8');
        else if (g.cellVisible(u.x, u.z) && (u.team === 'enemy' || u.flags.hostile)) dot(u.x, u.z, 1.8, '#ff4a3a');
        else if (u.kind === 'leshy' && g.cellVisible(u.x, u.z)) dot(u.x, u.z, 2.2, '#6aff8a');
      }
      // камера
      const cm = g.cam, hw = cm.dist * 0.75, hh = cm.dist * 0.5;
      const pts = [[-hw, -hh], [hw, -hh], [hw * 1.3, hh * 1.1], [-hw * 1.3, hh * 1.1]].map(([x, z]) => {
        const cy = Math.cos(cm.yaw), sn = Math.sin(cm.yaw);
        return [(cm.x + x * cy + z * sn) * sx, (cm.z - x * sn + z * cy) * sy];
      });
      c.save(); c.strokeStyle = 'rgba(255,255,255,.92)'; c.lineWidth = 1.3; c.shadowColor = 'rgba(0,0,0,.7)'; c.shadowBlur = 3; c.lineJoin = 'round';
      c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.stroke(); c.restore();
    };

    let raf = 0, lastDraw = 0, lastBuild = -1e9;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - lastDraw < 66) return; // ~15 кадров/с — медленной дымке хватает, а каждая перерисовка — лишняя работа главного потока и композитора
      lastDraw = now;
      if (now - lastBuild > 250) { lastBuild = now; rebuild(); }
      draw(now);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [g]);
  const handle = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W, z = ((e.clientY - r.top) / r.height) * H;
    if (e.type === 'contextmenu' || e.button === 2) {
      e.preventDefault();
      const sel = g.input.selUnits.filter(u => u.team === 'player' && !u.dead);
      if (sel.length) g.input.moveGroup(sel, x, z);
    } else g.centerOn(x, z, true);
  };
  return (
    <div className={`panel panel-big mm-panel pointer-events-auto ${compact ? 'p-2' : 'w-full p-2.5'}`} style={compact ? undefined : { height: DOCK_H }} onContextMenu={e => e.preventDefault()}>
      <span className="mm-north">N</span>
      <div className="mm-frame" style={{ width: compact ? 200 : '100%', height: compact ? 138 : '100%' }}>
        <span className="mm-compass"><CompassMark size={24} /></span>
        <canvas ref={ref} width={MM_W} height={MM_H} className="block cursor-crosshair" style={{ width: '100%', height: '100%', touchAction: 'none' }}
          onPointerDown={e => { drag.current = true; (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); handle(e as any); }} onPointerMove={e => { if (drag.current && (e.buttons === 1 || e.pointerType === 'touch')) handle(e as any); }}
          onPointerUp={() => (drag.current = false)} onPointerCancel={() => (drag.current = false)} onContextMenu={e => { if ((e.nativeEvent as any).pointerType !== 'touch') handle(e); else e.preventDefault(); }} />
      </div>
    </div>
  );
}

/* ---------------- Меню строительства ----------------
   Одно квадратное окно без вкладок: здания идут списком, разделённым на группы (Жильё, Хозяйство, Воинское дело, Магия) —
   заголовок группы «прилипает» к верху окна, пока группа прокручивается. Сторона квадрата зависит от высоты экрана. */
const BUILD_COLLAPSE_KEY = 'veles-build-collapsed';
export const BUILD_SIDE = 'clamp(256px, 31vh, 320px)';
/** ширина окна строительства: шире высоты (раньше — квадрат), чтобы плитки зданий и подписи под ними были крупнее */
export const BUILD_W = 'clamp(320px, 39vh, 420px)';
/** высота нижней строки с описанием — примерно как одна плитка здания */
export const BUILD_INFO_H = `calc(${BUILD_SIDE} * 0.29)`;
const BUILD_GROUPS: BCat[] = ['housing', 'economy', 'military', 'magic'];
const GROUP_ICON: Record<BCat, React.ComponentType<{ size?: number }>> = { housing: IcHouse, economy: IcLeaf, military: IcSwords, magic: IcFirGreen };

const PROVERBS = [
  _t('Всякий дом хозяином держится.'),
  _t('Дом крепок не укладом, а ладом.'),
  _t('Дом вести – не лапти плести.'),
  _t('Дом построить – не шапку на голову надеть.'),
  _t('Дома и стены помогают.'),
  _t('И малый дом большим трудом славится.'),
  _t('Порядок в доме есть – хозяину честь.'),
  _t('Что в поле родится, всё в доме пригодится.'),
];
const pickProverb = (prev: number) => { let i = Math.floor(Math.random() * PROVERBS.length); if (PROVERBS.length > 1 && i === prev) i = (i + 1 + Math.floor(Math.random() * (PROVERBS.length - 1))) % PROVERBS.length; return i; };

/** Нижняя строка окна строительства: сведения о здании (под курсором или выбранном для постройки) либо случайная поговорка */
function BuildInfo({ id, g, proverb }: { id: string | null; g: Game; proverb: string }) {
  const d = id ? BDEFS[id] : null;
  return (
    <div className="shrink-0 mt-2 build-info px-2.5 py-1.5 overflow-y-auto build-scroll" style={{ height: BUILD_INFO_H }}>
      {d ? (
        <div className="text-[11.5px] leading-[1.25] text-slate-300">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-title text-[13.5px] text-amber-200 truncate">{d.name}</span>
            <span className="shrink-0 text-slate-400 whitespace-nowrap">
              ⏱ {d.time}  {_t('с')}{d.slots > 0 ? ` · 👥 ${d.slots}` : ''}{d.housing ? ` · 🏠 +${d.housing}` : ''}{d.storage ? ` · 📦 +${d.storage}` : ''}
            </span>
          </div>
          <div>{d.desc}{d.output ? <span className="text-slate-400">  {_t('Даёт:')} {d.output}.</span> : null}</div>
          <div className="mt-px flex flex-wrap items-center gap-x-2.5 gap-y-0">
            <span className="[&_span]:!text-[11.5px]"><CostRow cost={d.cost} g={g} size={14} /></span>
            {d.needs && <span className="text-amber-300">{_t('Условие:')} {NEED_TEXT[d.needs]}</span>}
          </div>
        </div>
      ) : (
        <div className="proverb h-full flex items-center justify-center text-center leading-snug px-1">{proverb}</div>
      )}
    </div>
  );
}

export function BuildPanel({ g }: { g: Game }) {
  // окно можно свернуть до маленькой кнопки; состояние помним между сессиями
  const [collapsed, setCollapsed] = useState(() => { if (g.tut) return false; try { return localStorage.getItem(BUILD_COLLAPSE_KEY) === '1'; } catch { return false; } });
  const setCol = (v: boolean) => { setCollapsed(v); try { localStorage.setItem(BUILD_COLLAPSE_KEY, v ? '1' : '0'); } catch { /* ignore */ } };
  const placing = g.input.placing?.id;
  const [hover, setHover] = useState<string | null>(null);
  // поговорка меняется на случайную после каждого выбора здания (и после отмены выбора)
  const [proverb, setProverb] = useState(() => pickProverb(-1));
  const seen = useRef<string | undefined>(placing);
  useEffect(() => { if (seen.current !== placing) { seen.current = placing; setProverb(p => pickProverb(p)); } }, [placing]);
  const info = hover ?? placing ?? null;
  // внешняя обёртка держит ширину окна, чтобы центральная панель не «ездила» при сворачивании; сама обёртка клики не ловит
  return (
    <div className="shrink-0 flex justify-end items-end" style={{ width: BUILD_W }}>
      {collapsed ? (
        <button onClick={() => setCol(false)} title={_t('Развернуть меню строительства')}
          className={`${g.hasHighlight ? 'tut-pulse' : ''} panel panel-slim pop-in pointer-events-auto flex items-center gap-2 pl-3.5 pr-3 py-1.5 font-title text-amber-100 text-[15px] tracking-wide cursor-pointer hover:brightness-125 transition`}>
          <IcHammer size={16} />  {_t('Строительство')}{g.hasHighlight && <span className="text-[11px] font-sans font-semibold text-amber-100/90">{_t('· новая постройка')}</span>}
          {placing && <span className="inline-block w-2 h-2 rounded-full bg-emerald-300 animate-pulse" />}
          <ChevronUp size={16} className="text-amber-200/80" />
        </button>
      ) : (
        <div className="panel panel-big leaves-br relative pop-in p-3 pointer-events-auto w-full flex flex-col" style={{ height: `calc(${BUILD_SIDE} + ${BUILD_INFO_H} + 6px)` }}>
          <div className="bp-head flex items-center justify-between shrink-0">
            <div className="bp-title"><IcHammer size={24} />  {_t('Строительство')}{placing && <span className="inline-block w-2 h-2 rounded-full bg-emerald-300 animate-pulse" />}
            </div>
            <button onClick={() => setCol(true)} aria-label={_t('Свернуть меню строительства')}
              className="bp-toggle shrink-0 w-6 h-6 flex items-center justify-center rounded-md hover:bg-white/10 hover:!text-amber-100 transition cursor-pointer"><ChevronDown size={16} /></button>
          </div>
          <div className="build-scroll flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain pr-1.5" onWheel={e => e.stopPropagation()} onPointerLeave={() => setHover(null)}>
            {g.tut && g.tut.allowed.size === 0 && <div className="px-2 py-6 text-center text-[12px] text-amber-100/70 font-title">{_t('Здания пока недоступны.')}<br />{_t('Сначала осмотритесь и обживите землю.')}</div>}
            {BUILD_GROUPS.map(cat => {
              const ids = BUILD_ORDER.filter(id => BDEFS[id].cat === cat && (g.tut ? g.tut.allowed.has(id) : g.isUnlocked(id))); if (!ids.length) return null;
              const GI = GROUP_ICON[cat];
              return (
                <section key={cat} className="mb-2 last:mb-0">
                  <h3 className="build-group sticky top-0 z-10 flex items-center gap-1.5 px-1 pt-1 pb-1 mb-1 font-title text-[12.5px] tracking-wide text-amber-200/95">
                    <GI size={20} /> {CAT_NAME[cat]}<i />
                  </h3>
                  <div className="grid grid-cols-3 gap-1.5">
                    {ids.map(id => {
                      const d = BDEFS[id];
                      const locked = false; // закрытых построек в меню нет вовсе — они появляются, только когда открыты
                      const afford = !locked && g.canAfford(d.cost);
                      return (
                        <button key={id} onPointerEnter={() => { setHover(id); void ensureBuildingModel(id); }} onPointerLeave={() => setHover(h => (h === id ? null : h))}
                          onClick={() => { g.seeBuilding(id); if (locked) g.notify(_t('Эта постройка пока недоступна'), 'warn'); else if (placing === id) g.input.cancelPlacing(); else g.input.startPlacing(id); }}
                          className={`${g.tut?.highlight === id || g.isHighlighted(id) ? 'tut-pulse' : ''} bcard ${placing === id ? 'sel' : ''} ${locked ? 'opacity-40 grayscale cursor-not-allowed' : afford && !g.uniqueMsg(id) ? '' : 'opacity-55 saturate-50'}`}>
                          {g.icons[id] ? <img src={g.icons[id]} className="absolute inset-0 w-full h-full object-cover" draggable={false} /> : <div className="absolute inset-0 flex items-center justify-center text-xl">🏠</div>}
                          <div className="bc-name line-clamp-2">{d.name}</div>
                          {locked && <div className="bc-mark">🔒</div>}
                          {!locked && g.uniqueMsg(id) && <div className="bc-mark text-emerald-200" title={_t('Уже построено')}>✔</div>}
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
          <BuildInfo id={info} g={g} proverb={PROVERBS[proverb]} />
        </div>
      )}
    </div>
  );
}

/* ---------------- Панель выбора ---------------- */
export function taskText(u: Unit): string {
  if (u.dead) return _t('Мёртв');
  if (u.order.type === 'build') return u.flags.building ? _t('Строит') : _t('Идёт на стройку');
  if (u.order.type === 'capture') return u.flags.capturing ? _t('Занимает землю') : _t('Идёт занимать землю');
  if (u.state === 'attack') return _t('В бою!');
  if (u.job) {
    const b = u.job; const nm = b.def.name;
    switch (u.ws) {
      case 'seek': return _t('Ищет работу · {0}', nm);
      case 'go': return u.job.type === 'lodge' ? _t('Идёт на охоту') : _t('Идёт на место работы');
      case 'gather': return ({ farm: _t('Работает в поле'), sawmill: _t('Рубит дерево'), quarry: _t('Колет камень'), mine: _t('Добывает руду'), pier: _t('Ловит рыбу'), apiary: _t('Собирает мёд'), craft: _t('Мастерит орудия'), market: _t('Торгует'), idol: _t('Приносит дары духам'), shrine: _t('Молится'), volkhvhut: _t('Варит травы') } as any)[b.type] ?? _t('Работает');
      case 'hunt': return _t('Выслеживает дичь');
      case 'butcher': return _t('Разделывает добычу');
      case 'return': return _t('Несёт добычу');
      case 'wait': return b.stallMsg || _t('Ждёт');
    }
  }
  if (u.state === 'forage') return ZONES[u.zone]?.key === 'berry' ? _t('Собирает ягоды на поляне') : _t('Собирает ягоды');
  if (u.state === 'walk') return _t('В пути');
  return u.isSoldier ? (u.stance === 'hold' ? _t('Держит позицию') : _t('На страже')) : _t('Свободен');
}

function UnitStats({ u, g }: { u: Unit; g: Game }) {
  const dmg = (u.def.dmg * g.dmgMul(u)).toFixed(0), armor = g.armorOf(u).toFixed(1);
  const items: [typeof Heart, string, string, string][] = [
    [Heart, '#ff8a8a', `${Math.ceil(u.hp)}/${Math.ceil(u.maxHp)}`, _t('Здоровье')], [Sword, '#ffd27a', u.def.dmg ? dmg : '—', _t('Урон')],
    [Shield, '#9fd0ff', armor, _t('Броня')], [Footprints, '#a8e6a0', (u.def.speed * u.speedMul).toFixed(1), _t('Скорость')],
  ];
  return (
    <div className="flex items-center gap-3.5 text-[12px] text-slate-100">
      {items.map(([I, col, v, t]) => <span key={t} className="inline-flex items-center gap-1" title={t}><I size={13} color={col} /><b className="font-semibold tabular-nums">{v}</b></span>)}
    </div>
  );
}

export function selectionTitle(g: Game): { title: string; sub?: string } | null {
  const inp = g.input;
  if (inp.selBuilding && !inp.selBuilding.dead) return { title: inp.selBuilding.def.name, sub: inp.selBuilding.done ? _t('ур. {0}', inp.selBuilding.level) : _t('строится') };
  const us = inp.selUnits.filter(u => !u.dead);
  if (us.length === 1) return { title: us[0].name, sub: us[0].title };
  if (us.length > 1) return { title: _t('Выбрано: {0}', us.length) };
  if (inp.selOther && !inp.selOther.dead) return { title: inp.selOther.name || inp.selOther.def.name };
  if (inp.selZone !== null) { const z = g.zones[inp.selZone]; return { title: z.explored > 0.05 ? z.def.name : _t('Неизведанная земля'), sub: z.owner ? _t('ваша земля') : _t('нейтральная') }; }
  return null;
}
export function SelectionContent({ g }: { g: Game }) {
  const inp = g.input;
  if (inp.selBuilding && !inp.selBuilding.dead) return <BuildingInfo g={g} b={inp.selBuilding} />;
  if (inp.selUnits.length) return <UnitsInfo g={g} units={inp.selUnits.filter(u => !u.dead)} />;
  if (inp.selOther && !inp.selOther.dead) return <OtherInfo g={g} u={inp.selOther} />;
  if (inp.selZone !== null) return <ZoneInfo g={g} zi={inp.selZone} />;
  return <Overview g={g} />;
}
/** «Обзор поселения» показывается, когда ничего не выбрано (то же условие, что в SelectionContent) */
const isOverviewSel = (g: Game) => { const inp = g.input; return !((inp.selBuilding && !inp.selBuilding.dead) || inp.selUnits.length || (inp.selOther && !inp.selOther.dead) || inp.selZone !== null); };
export function SelectionPanel({ g }: { g: Game }) {
  const ov = isOverviewSel(g);
  // «Поселение» — только по клику на сезон в левом верхнем углу (g.overviewOpen); пока оно закрыто и ничего не выбрано, на его месте пусто
  if (ov && !g.overviewOpen) return <div className="flex-1 min-w-0 max-w-[640px] pointer-events-none" style={{ height: DOCK_H }} />;
  return (
    <div className={`sel-wrap ${ov ? 'leaves-tr' : ''} flex-1 min-w-0 max-w-[640px] pointer-events-none`} style={{ height: DOCK_H }}>
      <div className={`panel panel-big pointer-events-auto h-full w-full overflow-y-auto @container ${ov ? 'sel-ov' : 'px-4 py-3'}`}><SelectionContent g={g} /></div>
      {ov && <div className="medal sel-medal"><HouseEmblem size={36} /></div>}
      {ov && <button className="ov-close pointer-events-auto" title={_t('Закрыть')} aria-label={_t('Закрыть')} onClick={() => { g.overviewOpen = false; g.emit(); }}><X size={15} /></button>}
    </div>
  );
}

function Overview({ g }: { g: Game }) {
  const counts: Record<string, number> = {};
  for (const u of g.units) if (!u.dead && u.team === 'player' && u.kind === 'villager') counts[u.prof] = (counts[u.prof] ?? 0) + 1;
  const sold = g.units.filter(u => !u.dead && u.isSoldier);
  const th = g.townhall;
  const txtOnly = (t: string) => t.replace(/^[^\p{L}]+/u, '');
  return (
    <div className="ov">
      <div className="ov-head"><h3>{_t('Поселение «Новая земля»')}</h3></div>
      <div className="ov-body">
        <div className="ov-art" style={{ backgroundImage: `url(${settlementArt})` }}>
          {(Object.keys(PROFS) as ProfId[]).filter(p => p !== 'warrior' && counts[p]).map(p => (
            <button key={p} className="btn inline-flex items-center gap-1.5" onClick={() => g.input.selectUnits(g.units.filter(u => !u.dead && u.team === 'player' && u.kind === 'villager' && u.prof === p))}>
              {p === 'free' ? <IcPeople size={16} /> : <span>{PROF_EMOJI[p]}</span>} {PROFS[p].name} <b>{counts[p]}</b>
            </button>
          ))}
          {sold.length > 0 && <button className="btn inline-flex items-center gap-1.5" onClick={() => g.input.selectUnits(sold)}><IcSwords size={16} /> {txtOnly(_t('⚔️ Дружина'))} <b>{sold.length}</b></button>}
        </div>
        <div className="ov-info">
          <div className="ov-row"><span>{_t('Жители')}</span><b>{g.pop} / {g.housing}</b></div>
          <div className="ov-sub">{_t('Свободных')} {g.free}  {_t('· заняты')} {g.working}  {_t('· воинов')} {g.military}</div>
          <Bar v={g.pop < g.housing && g.res.food >= 15 ? g.growT / 26 : 0} color="#4f86c6" h={15} label={g.pop >= g.housing ? _t('Нужно жильё!') : g.res.food < 15 ? _t('Нужна еда') : _t('Новый житель')} />
          <button className="btn" onClick={() => g.centerOn(th.x, th.z)}><Crosshair size={15} />  {_t('К поселению')}</button>
        </div>
      </div>
    </div>
  );
}

function ProfPicker({ g, units }: { g: Game; units: Unit[] }) {
  const profs = (Object.keys(PROFS) as ProfId[]).filter(p => p !== 'warrior');
  const set = (p: ProfId) => {
    let err: string | null = null, okc = 0;
    for (const u of units) { if (u.kind !== 'villager') continue; const e = g.setProfession(u, p); if (e) err = e; else okc++; }
    if (err && !okc) g.notify(err, 'warn'); else if (okc) g.notify(_t('Назначено: {0} × {1}{2}', PROFS[p].name, okc, err ? _t(' (остальным: {0})', err) : ''), 'good');
    g.emit();
  };
  return (
    <div>
      <div className="text-[11px] text-slate-500 mb-1">{_t('Профессия')}</div>
      <div className="flex flex-wrap gap-1">
        {profs.map(p => {
          const free = g.buildings.filter(b => b.done && b.def.prof === p).reduce((a, b) => a + b.slots - b.workers.length, 0);
          const has = g.buildings.some(b => b.done && b.def.prof === p);
          return (
            <Tip key={p} tip={<div><b className="text-amber-200">{PROFS[p].name}</b><div className="text-slate-300">{PROFS[p].desc}</div><div className="text-slate-400 mt-1">{p === 'free' ? _t('Вернуть в Градницу') : has ? _t('Свободных мест: {0}', free) : _t('Нужно здание: {0}', g.profBuilding(p).map(i => BDEFS[i].name).join(' / '))}</div></div>}>
              <button onClick={() => set(p)} className={`btn !px-1.5 !py-1 !text-[11px] ${p !== 'free' && (!has || !free) ? 'off' : ''}`}>{PROF_EMOJI[p]} {PROFS[p].name}</button>
            </Tip>
          );
        })}
      </div>
    </div>
  );
}

function UnitsInfo({ g, units }: { g: Game; units: Unit[] }) {
  if (!units.length) return null;
  const u = units[0];
  const allVill = units.every(x => x.kind === 'villager');
  const hasSold = units.some(x => x.isSoldier);
  return (
    <div className="flex gap-3.5 h-full">
      <div className="shrink-0 flex flex-col gap-1">
        <UnitPortrait u={u} size={units.length > 1 ? 52 : 68} hp />
        {units.length > 1 && <div className="text-center text-xs text-amber-200 font-bold">× {units.length}</div>}
      </div>
      <div className="flex-1 min-w-0 space-y-1.5">
        {units.length === 1 ? (
          <>
            <div className="flex items-baseline flex-wrap gap-x-2.5 gap-y-0.5">
              <div className="font-title text-amber-200 text-[17px] leading-none">{u.name}</div>
              <div className="text-xs text-sky-200">{u.female ? '♀' : '♂'} {u.title}</div>
              <div className="text-xs text-emerald-300">{taskText(u)}</div>
              {g.isCapturer(u) && <button className="btn red !py-0.5 !px-2 !text-[11px]" onClick={() => { const z = g.zones.find(zz => zz.capUnit === u); if (z) g.cancelCapture(z.def.id); }}>{_t('✕ Отменить захват')}</button>}
            </div>
            <UnitStats u={u} g={g} />
            {u.job && <div className="text-[11px] text-slate-400">{_t('Работает:')} <b className="text-slate-200">{u.job.def.name}</b> · {u.def.desc}</div>}
          </>
        ) : (
          <div className="flex flex-wrap gap-1">
            {units.slice(0, 18).map(x => <button key={x.id} title={`${x.name} — ${x.title}`} onClick={() => g.input.selectUnits([x])}><UnitPortrait u={x} size={32} hp /></button>)}
            {units.length > 18 && <div className="text-xs self-center">+{units.length - 18}</div>}
          </div>
        )}
        {allVill && <ProfPicker g={g} units={units} />}
        {hasSold && (
          <div className="flex gap-1.5 flex-wrap">
            <button className="btn !text-xs" onClick={() => g.input.stop()}><Hand size={13} />  {_t('Стоять')} <kbd className="opacity-60">X</kbd></button>
            <button className="btn !text-xs" onClick={() => g.input.hold()}><Shield size={13} />  {_t('Держать позицию')} <kbd className="opacity-60">H</kbd></button>
            <button className={`btn !text-xs ${g.input.attackMode ? 'gold' : ''}`} onClick={() => g.input.toggleAttackMove()}><Swords size={13} />  {_t('Атака-марш')} <kbd className="opacity-60">F</kbd></button>
            <button className="btn !text-xs" disabled={!!g.tut} title={_t('Воины сложат оружие и снова станут свободными крестьянами')} onClick={() => g.disbandToPeasants(units.filter(x => x.isSoldier))}><Wheat size={13} />  {_t('В крестьяне')}</button>
          </div>
        )}
        {!allVill && !hasSold && null}
      </div>
    </div>
  );
}

function OtherInfo({ g, u }: { g: Game; u: Unit }) {
  const lesh = u.kind === 'leshy';
  const st = g.flags.leshy as string;
  return (
    <div className="flex gap-3.5">
      <UnitPortrait u={u} size={68} hp />
      <div className="flex-1 space-y-1.5">
        <div className="flex items-baseline flex-wrap gap-x-2.5 gap-y-0.5"><div className="font-title text-[17px] leading-none text-amber-200">{u.name || u.def.name}</div>{u.name && <div className="text-xs text-slate-300">{u.def.name}</div>}
          <div className={`text-xs ${u.team === 'enemy' ? 'text-red-400' : 'text-yellow-300'}`}>{u.team === 'enemy' ? _t('Враг') : u.flags.hostile ? _t('Разъярён') : _t('Нейтрален')}</div></div>
        <div className="text-xs text-slate-300">{u.def.desc}</div>
        <UnitStats u={u} g={g} />
        {lesh && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-300">{_t('Отношение:')} <b className="text-amber-200">{({ unmet: _t('не знакомы'), friendly: _t('договор заключён'), wary: _t('недоволен'), hostile: _t('враждебен'), dead: _t('пал') } as any)[st]}</b></span>
            {(st === 'wary' || st === 'unmet') && <button className="btn gold !text-xs" onClick={() => offerLeshy(g)}>{_t('🤝 Договориться')}</button>}
          </div>
        )}
      </div>
    </div>
  );
}

function ZoneInfo({ g, zi }: { g: Game; zi: number }) {
  const z = g.zones[zi], d = z.def;
  const known = z.explored > 0.05;
  const err = g.captureCheck(zi);
  const used = g.buildings.filter(b => b.zone === zi && !b.def.wall && !b.def.gate && b.type !== 'townhall' && !b.dead).length;
  return (
    <div className="flex flex-col @lg:flex-row gap-3 @lg:h-full">
      <div className="flex-1 min-w-0 space-y-1.5">
        <div className="flex items-baseline gap-2">
          <div className="font-title text-[17px] text-amber-200 leading-none">{known ? d.name : _t('Неизведанная земля')}</div>
          <span className={`text-xs ${z.owner ? 'text-emerald-300' : 'text-slate-400'}`}>{z.owner ? _t('Ваша земля') : g.zoneLocked(zi) ? _t('Закрыто') : _t('Нейтральная')}</span>
        </div>
        {known ? (
          <>
            <div className="text-xs text-slate-300">{d.desc}</div>
            <div className="text-[11px] text-amber-100/70">{d.features.join(' · ')}</div>
            <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[11.5px] text-slate-400">
              <span>{_t('Разведано')} <b className="text-slate-100">{Math.round(z.explored * 100)}%</b></span>
              <span>{_t('Места')} <b className="text-slate-100">{used}/{d.slots}</b></span>
              <span className={z.hostile ? 'text-red-300' : ''}>{_t('Угроза:')} <b className={z.hostile ? '' : 'text-slate-100'}>{z.explored > 0.12 ? (z.hostile ? _t('враги: {0}', z.hostile) : d.id === 8 && !g.flags.shrineUnlocked ? _t('печать') : _t('нет')) : '?'}</b></span>
            </div>
          </>
        ) : <div className="text-xs text-slate-400">{_t('Отправьте юнитов на разведку (ПКМ по карте), чтобы узнать, что здесь.')}</div>}
      </div>
      {!z.owner && known && (
        <div className="w-full @lg:w-52 @lg:shrink-0 space-y-1.5">
          <div className="text-xs flex justify-between"><span>{_t('Цена захвата')}</span><b className="inline-flex items-center gap-1"><ResIcon r="silver" size={14} />{d.cost}</b></div>
          <div className="text-[11px] text-slate-400">{_t('Нужен свободный поселенец. Лимит земель:')} {g.zonesOwned()}/{g.expansionLimit()}</div>
          {z.capUnit && <Bar v={z.capT} color="#e8c26a" h={14} label={_t('Захват…')} />}
          <button className={`btn gold w-full ${err ? 'off' : ''}`} onClick={() => g.startCapture(zi)}><Flag size={14} />  {_t('Захватить')}</button>
          {z.capUnit && <button className="btn red w-full" onClick={() => g.cancelCapture(zi)}>{_t('✕ Отменить захват')}</button>}
          {err && !z.capUnit && <div className="text-[11px] text-red-300 leading-tight">{err}</div>}
        </div>
      )}
    </div>
  );
}

/* ---------------- Здания ---------------- */
function BuildingInfo({ g, b }: { g: Game; b: Building }) {
  const d = b.def;
  const free = g.units.filter(u => !u.dead && u.team === 'player' && u.kind === 'villager' && u.prof === 'free').sort((a, c) => Math.hypot(a.x - b.x, a.z - b.z) - Math.hypot(c.x - b.x, c.z - b.z));
  const up = { wood: 40 * b.level, stone: 20 * b.level } as Record<Res, number>;
  const canUp = b.done && b.level < 3 && !g.tut; // в обучении улучшения зданий недоступны
  const haul = haulSpec(g, b), ancient = b === ancientShrine(g);
  const dem = () => { if (b.type === 'townhall' || g.tut || ancient) return; /* в обучении здания не разбирают */ g.refund(d.cost, 0.5); g.destroyBuilding(b, true); };
  return (
    <div className="flex gap-3.5 h-full">
      <div className="shrink-0 space-y-1">
        <div className="wc-frame gold" style={{ width: 84, height: 63 }}>{g.icons[b.type] ? <img src={g.icons[b.type]} draggable={false} /> : null}</div>
        <div className="text-center text-[11px] text-amber-200/90">{_t('Уровень')} {b.level}/3</div>
      </div>
      <div className="flex-1 min-w-0 space-y-1.5">
        <div className="flex items-baseline gap-2"><div className="font-title text-[17px] text-amber-200 leading-none">{ancient ? _t('Древнее капище') : d.name}</div>
          <span className="text-xs text-slate-400">{Math.ceil(b.hp)}/{Math.ceil(b.maxHp)} ❤</span></div>
        {!b.done ? (
          <div className="space-y-1">
            {!haul && <div className="text-xs text-slate-300">{d.desc}</div>}
            <Bar v={b.progress} color="#e8c26a" h={14} label={_t('Строится {0}%', Math.floor(b.progress * 100))} />
            {haul ? <HaulPanel g={g} spec={haul} /> : !g.tut && <button className="btn red !py-1 !px-2.5 !text-xs" onClick={() => g.cancelBuild(b)}>{_t('✕ Отменить стройку')}</button>}
            {!haul && <div className="text-xs text-slate-400">{_t('Строителей:')} {b.builders.filter(u => u.flags.building).length}. {g.free === 0 && !b.builders.length ? <span className="text-red-300">{_t('Нет свободных крестьян!')}</span> : _t('Свободные крестьяне придут сами; или ПКМ по стройке.')}</div>}
          </div>
        ) : (
          <>
            <div className="text-xs text-slate-300 line-clamp-2">{ancient ? _t('Древнее место силы: волхв сказал, что боги ждут даров — шкур, мёда и серебра.') : d.desc}</div>
            {haul && <HaulPanel g={g} spec={haul} />}
            {ancient && !haul && g.flags.tributeDone && <div className="text-xs text-emerald-300">{_t('✓ Дань принесена: боги приняли дары.')}</div>}
            {b.type === 'townhall' && <div className="text-xs">{_t('Население:')} <b>{g.pop}/{g.housing}</b>  {_t('· Запасы до')} <b>{Math.floor(g.cap.food)}</b> · <span className="text-emerald-300">{_t('Новый житель:')} {g.pop >= g.housing ? _t('нет жилья') : g.res.food < 15 ? _t('нет еды') : `${Math.floor(g.growT / 26 * 100)}%`}</span></div>}
            {d.housing && b.type !== 'townhall' && <div className="text-xs text-slate-300">{_t('Даёт жилья:')} <b>{Math.floor(d.housing * (1 + (b.level - 1) * 0.25))}</b></div>}
            {d.storage && b.type !== 'townhall' && <div className="text-xs text-slate-300">{_t('Расширяет склад:')} <b>+{d.storage}</b></div>}
            {b.slots > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] text-slate-400">{b.type === 'tower' ? _t('Часовой') : _t('Работники')} {b.workers.length}/{b.slots}:</span>
                {Array.from({ length: b.slots }).map((_, i) => {
                  const w = b.workers[i];
                  return w ? (
                    <button key={i} title={_t('{0}: освободить', w.name)} onClick={() => { g.unassign(w); orderMove(g, w, g.townhall.door.x + Math.random() * 3, g.townhall.door.z + 2); g.emit(); }} className="relative group"><UnitPortrait u={w} size={34} hp /><span className="absolute inset-0 hidden group-hover:flex items-center justify-center bg-black/70 text-red-300"><Minus size={16} /></span></button>
                  ) : (
                    <button key={i} title={_t('Назначить ближайшего свободного')} onClick={() => { if (free[0]) { g.assign(free[0], b); } else g.notify(_t('Нет свободных жителей'), 'warn'); g.emit(); }}
                      className="w-[34px] h-[34px] rounded border border-dashed border-amber-300/50 text-amber-200 flex items-center justify-center hover:bg-amber-300/20"><Plus size={16} /></button>
                  );
                })}
                {b.stallMsg && <span className="text-[11px] text-red-300">⚠ {b.stallMsg}</span>}
              </div>
            )}
            {b.type === 'tower' && (() => {
              const on = b.workers.filter(w => w.flags.inTower === b).length;
              return on ? <div className="text-xs text-emerald-300">{_t('🏹 На посту:')} {on}  {_t('— башня стреляет по врагам на вашей земле и чуть за границей района.')}</div>
                : b.workers.length ? <div className="text-xs text-amber-300">{_t('⏳ Часовой поднимается на башню…')}</div>
                : <div className="text-xs text-red-300">{_t('⚠ В башне нет часового — стрелять она не будет. Нажмите «+» или ПКМ жителем по башне.')}</div>;
            })()}
            {/* обучение */}
            {d.trains && (
              <div className="flex gap-1.5 flex-wrap items-center">
                {d.trains.map(k => {
                  const ud = UDEFS[k]; const can = g.canAfford(ud.cost) && g.free > b.queue.length && b.queue.length < 4;
                  return (
                    <Tip key={k} tip={<div className="space-y-1"><b className="text-amber-200">{ud.name}</b><div className="text-slate-300">{ud.desc}</div><CostRow cost={ud.cost} g={g} /><div className="text-slate-400">❤ {ud.hp} · ⚔ {ud.dmg} · 🛡 {ud.armor} · ⏱ {ud.train}{_t('с ·')} {ud.range > 5 ? _t('дальний бой') : _t('ближний бой')}</div><div className="text-slate-400">{_t('Берёт 1 свободного жителя. Содержание: еда + серебро.')}</div></div>}>
                      <button className={`flex items-center gap-1.5 btn !p-1 !pr-2 ${can ? '' : 'off'}`} onClick={() => {
                        if (!g.canAfford(ud.cost)) return g.notify(_t('Не хватает ресурсов'), 'warn');
                        if (g.free <= b.queue.length) return g.notify(_t('Нужен свободный житель — освободите работника (ПКМ по Граднице)'), 'warn');
                        if (b.queue.length >= 4) return;
                        g.pay(ud.cost, 'train'); b.queue.push({ kind: k, t: 0, total: ud.train }); g.emit();
                      }}><Portrait kind={k} size={30} /><span className="text-left text-[11px] leading-tight"><b>{ud.name}</b><br /><CostRow cost={ud.cost} g={g} size={11} /></span></button>
                    </Tip>
                  );
                })}
                {b.queue.length > 0 && (
                  <div className="flex-1 min-w-[140px] space-y-0.5">
                    {b.queue.map((q, i) => (
                      <div key={i} className="flex items-center gap-1"><Bar v={q.t / q.total} color={i ? '#6a7a8a' : '#7ee08a'} h={11} label={UDEFS[q.kind].name} />
                        <button className="text-red-300 hover:text-red-200" onClick={() => { g.refund(UDEFS[q.kind].cost); b.queue.splice(i, 1); g.emit(); }}><X size={14} /></button></div>
                    ))}
                    {b.stallMsg && <div className="text-[11px] text-red-300">⚠ {b.stallMsg}</div>}
                  </div>
                )}
              </div>
            )}
            {/* исследования */}
            {d.research && <Research g={g} b={b} />}
            {b.type === 'market' && <Market g={g} />}
            {b.type === 'volkhvhut' && <Abilities g={g} kind="hut" />}
            {b.type === 'shrine' && <Abilities g={g} kind="shrine" />}
            <div className="flex gap-1.5 pt-0.5 flex-wrap">
              {b.burning && (
                <Tip tip={<div>{_t('Здание горит — прочность падает. Свободный крестьянин прибежит с ведром и зальёт огонь (чем больше крестьян, тем быстрее). Пока здание горит, ремонтировать его нельзя.')}</div>}>
                  <button className={`btn !text-xs ${b.douseReq ? 'off' : ''}`} onClick={() => {
                    if (b.douseReq) return g.notify(_t('Тушение уже идёт'), 'warn');
                    const e = g.burn.requestDouse(b); if (e) g.notify(e, 'warn'); g.emit();
                  }}>{b.douseReq ? <>{_t('💧 Тушим…')} {Math.round(b.douseP * 100)}%</> : <>{_t('🔥 Потушить')}</>}</button>
                </Tip>
              )}
              {!b.burning && b.hp < b.maxHp * 0.99 && (() => {
                const repairCost: Record<string, number> = {};
                const damageFrac = 1 - b.hp / b.maxHp;
                for (const [k, v] of Object.entries(d.cost)) repairCost[k] = Math.ceil((v as number) * damageFrac * 0.5);
                if (Object.values(repairCost).every(v => v === 0)) repairCost.wood = 1;
                return (
                  <Tip tip={<div>{_t('Свободный крестьянин придёт к зданию и починит его — не мгновенно. Ресурсы уходят сразу.')}<div className="mt-1"><CostRow cost={repairCost} g={g} /></div></div>}>
                    <button className={`btn !text-xs ${b.repairReq || !g.canAfford(repairCost) ? 'off' : ''}`} onClick={() => {
                      if (b.repairReq) return g.notify(_t('Ремонт уже идёт'), 'warn');
                      const e = g.requestRepair(b); if (e) g.notify(e, 'warn'); g.emit();
                    }}>{b.repairReq ? <>{_t('🔧 Идёт ремонт…')}</> : <>{_t('🔧 Ремонт')} <CostRow cost={repairCost} g={g} size={11} /></>}</button>
                  </Tip>
                );
              })()}
              {canUp && (
                <Tip tip={<div>{_t('Улучшение до уровня')} {b.level + 1}{_t(': +30% к добыче, +1 место, +30% прочности')}{d.housing ? _t(', больше жилья') : ''}<div className="mt-1"><CostRow cost={up} g={g} /></div></div>}>
                  <button className={`btn gold !text-xs ${g.canAfford(up) ? '' : 'off'}`} onClick={() => {
                    if (!g.canAfford(up)) return g.notify(_t('Не хватает ресурсов для улучшения'), 'warn');
                    g.pay(up); b.level++; b.maxHp *= 1.3; b.hp = b.maxHp; g.recalcCaps(); g.puff(b.x, 3, b.z, 'gold', 16); sfx.onBuilt(b); g.notify(_t('{0}: уровень {1}', d.name, b.level), 'good'); g.emit();
                  }}><ArrowUpCircle size={14} />  {_t('Улучшить')} <CostRow cost={up} g={g} size={11} /></button>
                </Tip>
              )}
              {b.type !== 'townhall' && !g.tut && <button className="btn red !text-xs" onClick={dem}><Trash2 size={13} />  {_t('Разобрать (50%)')}</button>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Research({ g, b }: { g: Game; b: Building }) {
  const branch = b.def.research!;
  const list = TECHS.filter(t => t.branch === branch);
  const title = { farm: _t('Хозяйство'), war: _t('Военное дело'), spirit: _t('Духовный путь'), signal: _t('Дозор') }[branch];
  return (
    <div>
      <div className="text-[11px] text-amber-200 font-semibold mb-0.5">{_t('Развитие:')} {title}</div>
      <div className="grid grid-cols-2 gap-1">
        {list.map(t => {
          const done = g.techs.has(t.id), busy = b.research?.id === t.id, locked = !!t.req && !g.techs.has(t.req);
          const can = !done && !b.research && !locked && g.canAfford(t.cost);
          return (
            <Tip key={t.id} tip={<div className="space-y-1"><b className="text-amber-200">{t.name}</b><div className="text-slate-300">{t.desc}</div><CostRow cost={t.cost} g={g} /><div className="text-slate-400">⏱ {t.time}  {_t('с')}{t.req ? _t(' · нужно: {0}', TECHS.find(x => x.id === t.req)!.name) : ''}</div></div>}>
              <button className={`btn !justify-start !text-[11px] !px-1.5 !py-1 w-full ${done ? 'green' : ''} ${(!can && !done && !busy) ? 'off' : ''}`} onClick={() => {
                if (done || busy) return;
                if (b.research) return g.notify(_t('Здесь уже идёт исследование'), 'warn');
                if (locked) return g.notify(_t('Сначала изучите предыдущее'), 'warn');
                if (!g.canAfford(t.cost)) return g.notify(_t('Не хватает ресурсов'), 'warn');
                g.pay(t.cost, 'research'); b.research = { id: t.id, t: 0, total: t.time }; g.emit();
              }}><span>{t.icon}</span><span className="truncate">{done ? '✓ ' : locked ? '🔒 ' : ''}{t.name}</span>
                {busy && b.research && <span className="ml-auto text-emerald-200">{Math.floor(b.research.t / b.research.total * 100)}%</span>}</button>
            </Tip>
          );
        })}
      </div>
    </div>
  );
}

export function Market({ g }: { g: Game }) {
  const rows = Object.entries(TRADE_PRICES) as [Res, { buy: number; sell: number }][];
  return (
    <div>
      <div className="text-[11px] text-amber-200 font-semibold mb-0.5">{_t('Торговля (партия ×10)')}</div>
      <div className="grid grid-cols-3 gap-1">
        {rows.map(([r, p]) => {
          const buy = Math.ceil(p.buy * 10), sell = Math.floor(p.sell * 10);
          return (
            <div key={r} className="chip px-1.5 py-1 flex items-center gap-1 text-[11px]">
              <ResIcon r={r} size={14} />
              <button className={`btn !px-1 !py-0 !text-[10px] ${g.res.silver >= buy ? '' : 'off'}`} title={_t('Купить 10 за {0} серебра', buy)} onClick={() => { if (g.res.silver < buy) return; g.addRes('silver', -buy, undefined, undefined, 'trade'); g.addRes(r, 10, undefined, undefined, 'trade'); g.emit(); }}>+10 · {buy}🪙</button>
              <button className={`btn !px-1 !py-0 !text-[10px] ${g.res[r] >= 10 ? '' : 'off'}`} title={_t('Продать 10 за {0} серебра', sell)} onClick={() => { if (g.res[r] < 10) return; g.addRes(r, -10, undefined, undefined, 'trade'); g.addRes('silver', sell, undefined, undefined, 'trade'); g.emit(); }}>−10 · {sell}🪙</button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Abilities({ g, kind }: { g: Game; kind: 'hut' | 'shrine' }) {
  const act = (cost: Partial<Record<Res, number>>, fn: () => void) => { if (!g.canAfford(cost)) return g.notify(_t('Не хватает духовной силы или мёда'), 'warn'); g.pay(cost, 'magic'); fn(); g.emit(); };
  return (
    <div className="flex gap-1.5 flex-wrap items-center">
      {kind === 'hut' && (
        <>
          <Tip tip={<div>{_t('Ведьмин отвар: полностью лечит всех ваших жителей и воинов.')}<div className="mt-1"><CostRow cost={{ spirit: 10 }} g={g} /></div></div>}>
            <button className="btn !text-xs" onClick={() => act({ spirit: 10 }, () => { g.units.forEach(u => { if (!u.dead && u.team === 'player') { u.hp = u.maxHp; g.puff(u.x, 1.5, u.z, 'heal', 4); } }); g.notify(_t('Отвар исцелил всех!'), 'good'); })}>{_t('🧪 Отвар здоровья')} <CostRow cost={{ spirit: 10 }} g={g} size={11} /></button>
          </Tip>
          <Tip tip={<div>{_t('Оберег отпугивает волков и медведей на 3 минуты: звери не нападают первыми.')}<div className="mt-1"><CostRow cost={{ spirit: 15, honey: 1 }} g={g} /></div></div>}>
            <button className="btn !text-xs" onClick={() => act({ spirit: 15, honey: 1 }, () => { g.wardUntil = g.time + 180; g.notify(_t('Оберег защищает вас от зверей 3 минуты'), 'good'); })}>{_t('🪶 Оберег от зверей')} <CostRow cost={{ spirit: 15, honey: 1 }} g={g} size={11} /></button>
          </Tip>
          {g.wardUntil > g.time && <span className="text-[11px] text-emerald-300">{_t('Оберег:')} {Math.ceil(g.wardUntil - g.time)}{_t('с')}</span>}
        </>
      )}
      {kind === 'shrine' && (
        <>
          <Tip tip={<div>{_t('Ритуал «Покровительство духов»: +25% ко всей добыче на 2 минуты. Нужно исследование «Тайные обряды».')}<div className="mt-1"><CostRow cost={{ spirit: 25 }} g={g} /></div></div>}>
            <button className={`btn gold !text-xs ${g.techs.has('rites') ? '' : 'off'}`} onClick={() => { if (!g.techs.has('rites')) return g.notify(_t('Изучите «Тайные обряды» в Святилище'), 'warn'); act({ spirit: 25 }, () => { g.blessUntil = g.time + 120; g.notify(_t('Духи благословили ваш труд на 2 минуты'), 'good'); }); }}>{_t('🔮 Покровительство духов')} <CostRow cost={{ spirit: 25 }} g={g} size={11} /></button>
          </Tip>
          {g.blessUntil > g.time && <span className="text-[11px] text-emerald-300">{_t('Благословение:')} {Math.ceil(g.blessUntil - g.time)}{_t('с')}</span>}
        </>
      )}
    </div>
  );
}
export { RES_LIST, CS, ZONES };
