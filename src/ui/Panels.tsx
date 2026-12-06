import { ensureBuildingModel } from '../game/buildings';
import { useEffect, useRef, useState } from 'react';
import type { Game } from '../game/game';
import type { Building, Unit } from '../game/entities';
import { BDEFS, BUILD_ORDER, CAT_NAME, NEED_TEXT, PROFS, TECHS, TRADE_PRICES, UDEFS, ZONES, RES_LIST, type BCat, type ProfId, type Res } from '../game/defs';
import { offerLeshy } from '../game/story';
import { orderMove } from '../game/ai';
import { Bar, CostRow, Portrait, PROF_EMOJI, ResIcon, Tip, UnitPortrait } from './common';
import { GW, GH, W, H, CS } from '../game/world';
import { Crosshair, Hammer, Shield, Swords, Hand, ArrowUpCircle, Trash2, X, Plus, Minus, Flag, ChevronDown, ChevronUp } from 'lucide-react';

/* ---------------- Миникарта ---------------- */
export function Minimap({ g, compact }: { g: Game; compact?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const fogCv = useRef<HTMLCanvasElement | null>(null);
  const ownCv = useRef<HTMLCanvasElement | null>(null);
  const drag = useRef(false);
  const Wp = 232, Hp = 160;
  useEffect(() => {
    const draw = () => {
      const cv = ref.current; if (!cv) return;
      const c = cv.getContext('2d')!;
      c.imageSmoothingEnabled = true;
      c.clearRect(0, 0, Wp, Hp);
      c.fillStyle = '#05080c'; c.fillRect(0, 0, Wp, Hp);
      c.drawImage(g.minimapBase, 0, 0, Wp, Hp);
      if (!ownCv.current) { ownCv.current = document.createElement('canvas'); ownCv.current.width = GW; ownCv.current.height = GH; }
      if (!fogCv.current) { fogCv.current = document.createElement('canvas'); fogCv.current.width = GW; fogCv.current.height = GH; }
      const oc = ownCv.current.getContext('2d')!, fc = fogCv.current.getContext('2d')!;
      const oi = oc.createImageData(GW, GH), fi = fc.createImageData(GW, GH);
      const f = g.world.fog;
      for (let i = 0; i < GW * GH; i++) {
        const z = g.world.zoneGrid[i], own = g.zones[z].owner === 1 && g.world.landGrid[i];
        oi.data[i * 4] = 255; oi.data[i * 4 + 1] = 215; oi.data[i * 4 + 2] = 90; oi.data[i * 4 + 3] = own ? 55 : 0;
        fi.data[i * 4 + 3] = f.visible[i] ? 0 : f.explored[i] ? 120 : 245; fi.data[i * 4] = 4; fi.data[i * 4 + 1] = 8; fi.data[i * 4 + 2] = 12;
      }
      oc.putImageData(oi, 0, 0); fc.putImageData(fi, 0, 0);
      c.drawImage(ownCv.current, 0, 0, Wp, Hp);
      // границы зон
      c.strokeStyle = 'rgba(255,255,255,0.18)'; c.lineWidth = 1;
      c.fillStyle = 'rgba(0,0,0,0)';
      c.drawImage(fogCv.current, 0, 0, Wp, Hp);
      const sx = Wp / W, sy = Hp / H;
      for (const b of g.buildings) { if (b.dead) continue; c.fillStyle = '#d8c08a'; c.fillRect(b.x * sx - 2, b.z * sy - 2, 4, 4); }
      for (const z of g.zones) { if (z.explored > 0.1 && z.owner === 0 && z.hostile > 0) { c.fillStyle = 'rgba(255,60,50,.9)'; c.beginPath(); c.arc(z.def.cx * sx, z.def.cz * sy, 3, 0, 7); c.fill(); } }
      for (const u of g.units) {
        if (u.dead) continue;
        if (u.team === 'player') { c.fillStyle = u.isSoldier ? '#ffe08a' : '#8ff0a8'; c.fillRect(u.x * sx - 1.5, u.z * sy - 1.5, 3, 3); }
        else if (g.cellVisible(u.x, u.z) && (u.team === 'enemy' || u.flags.hostile)) { c.fillStyle = '#ff4a3a'; c.fillRect(u.x * sx - 1.5, u.z * sy - 1.5, 3, 3); }
        else if (u.kind === 'leshy' && g.cellVisible(u.x, u.z)) { c.fillStyle = '#6aff8a'; c.fillRect(u.x * sx - 2, u.z * sy - 2, 4, 4); }
      }
      // камера
      const cm = g.cam, hw = cm.dist * 0.75, hh = cm.dist * 0.5;
      const pts = [[-hw, -hh], [hw, -hh], [hw * 1.3, hh * 1.1], [-hw * 1.3, hh * 1.1]].map(([x, z]) => {
        const cy = Math.cos(cm.yaw), sn = Math.sin(cm.yaw);
        return [(cm.x + x * cy + z * sn) * sx, (cm.z - x * sn + z * cy) * sy];
      });
      c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.stroke();
    };
    draw();
    const id = setInterval(draw, 250);
    return () => clearInterval(id);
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
    <div className="panel panel-gold p-1.5 pointer-events-auto" onContextMenu={e => e.preventDefault()}>
      <div className="wc-frame" style={{ width: compact ? 200 : Wp, height: compact ? 138 : Hp }}>
        <canvas ref={ref} width={Wp} height={Hp} className="block cursor-crosshair" style={{ width: '100%', height: '100%', touchAction: 'none' }}
          onPointerDown={e => { drag.current = true; (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); handle(e as any); }} onPointerMove={e => { if (drag.current && (e.buttons === 1 || e.pointerType === 'touch')) handle(e as any); }}
          onPointerUp={() => (drag.current = false)} onPointerCancel={() => (drag.current = false)} onContextMenu={e => { if ((e.nativeEvent as any).pointerType !== 'touch') handle(e); else e.preventDefault(); }} />
      </div>
    </div>
  );
}

/* ---------------- Меню строительства ---------------- */
const BUILD_COLLAPSE_KEY = 'veles-build-collapsed';
export function BuildPanel({ g }: { g: Game }) {
  const [cat, setCat] = useState<BCat>('housing');
  // окно можно свернуть до маленькой кнопки; состояние помним между сессиями
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(BUILD_COLLAPSE_KEY) === '1'; } catch { return false; } });
  const setCol = (v: boolean) => { setCollapsed(v); try { localStorage.setItem(BUILD_COLLAPSE_KEY, v ? '1' : '0'); } catch { /* ignore */ } };
  const cats: BCat[] = ['housing', 'economy', 'military', 'magic'];
  const catIcon: Record<BCat, string> = { housing: '🏠', economy: '🌾', military: '⚔️', magic: '🔮' };
  const list = BUILD_ORDER.filter(id => BDEFS[id].cat === cat);
  const placing = g.input.placing?.id;
  // внешняя обёртка держит прежнюю ширину, чтобы центральная панель не «ездила» при сворачивании; сама обёртка клики не ловит
  return (
    <div className="w-[344px] shrink-0 flex justify-end items-end">
      {collapsed ? (
        <button onClick={() => setCol(false)} title="Развернуть меню строительства"
          className="panel panel-gold pop-in pointer-events-auto flex items-center gap-1.5 pl-3 pr-2.5 py-1.5 font-title text-amber-200 text-sm tracking-wide cursor-pointer hover:brightness-125 transition">
          <Hammer size={14} /> Строительство
          {placing && <span className="inline-block w-2 h-2 rounded-full bg-emerald-300 animate-pulse" title="Выбрано здание для постройки" />}
          <ChevronUp size={16} className="text-amber-200/80" />
        </button>
      ) : (
        <div className="panel panel-gold pop-in p-2 pointer-events-auto w-full">
          <div className="flex items-center justify-between gap-2 px-0.5 pb-1">
            <div className="font-title text-amber-200 text-sm tracking-wide flex items-center gap-1.5 shrink-0"><Hammer size={14} /> Строительство</div>
            <div className="text-[9.5px] text-slate-400 truncate min-w-0 ml-auto">ЛКМ — поставить · Shift — серия</div>
            <button onClick={() => setCol(true)} title="Свернуть" aria-label="Свернуть меню строительства"
              className="shrink-0 w-6 h-6 -mr-0.5 flex items-center justify-center rounded-md border border-white/10 bg-white/5 text-slate-200 hover:bg-white/15 hover:border-amber-200/50 transition cursor-pointer"><ChevronDown size={16} /></button>
          </div>
          <div className="flex gap-1 mb-1.5">
            {cats.map(c => (
              <button key={c} onClick={() => setCat(c)} className={`flex-1 rounded-md py-1 text-[11px] font-semibold border transition ${cat === c ? 'bg-amber-400/20 border-amber-300/70 text-amber-100' : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'}`}>
                <div className="text-sm leading-none">{catIcon[c]}</div>{CAT_NAME[c]}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-4 gap-1.5 content-start overflow-y-auto overflow-x-hidden h-[180px]">
            {list.map(id => {
              const d = BDEFS[id];
              const afford = g.canAfford(d.cost);
              return (
                <Tip key={id} tip={<BuildTip id={id} g={g} />} side="top">
                  <button onPointerEnter={() => void ensureBuildingModel(id)} onClick={() => (placing === id ? g.input.cancelPlacing() : g.input.startPlacing(id))}
                    className={`relative w-full rounded-md overflow-hidden border text-left transition ${placing === id ? 'border-emerald-300 ring-2 ring-emerald-300/60' : 'border-amber-200/25 hover:border-amber-200/80'} ${afford ? '' : 'opacity-60'}`}
                    style={{ background: 'linear-gradient(180deg,#2a3b2a,#17231a)' }}>
                    {g.icons[id] ? <img src={g.icons[id]} className="w-full aspect-[4/3] object-cover" draggable={false} /> : <div className="aspect-[4/3] flex items-center justify-center text-xl">🏠</div>}
                    <div className="absolute bottom-0 inset-x-0 bg-black/70 px-0.5 py-[2px] text-[9.5px] leading-[1.1] text-center line-clamp-2 font-semibold">{d.name}</div>
                  </button>
                </Tip>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
function BuildTip({ id, g }: { id: string; g: Game }) {
  const d = BDEFS[id];
  return (
    <div className="space-y-1.5">
      <div className="font-title text-amber-200 text-sm">{d.name}</div>
      <div className="text-slate-300">{d.desc}</div>
      <div><CostRow cost={d.cost} g={g} /></div>
      <div className="text-slate-400 flex flex-wrap gap-x-3">
        <span>⏱ {d.time} с</span>
        {d.slots > 0 && <span>👥 мест: {d.slots}</span>}
        {d.housing ? <span>🏠 жильё +{d.housing}</span> : null}
        {d.storage ? <span>📦 склад +{d.storage}</span> : null}
        {d.output ? <span>→ {d.output}</span> : null}
      </div>
      {d.needs && <div className="text-amber-300">Условие: {NEED_TEXT[d.needs]}</div>}
    </div>
  );
}

/* ---------------- Панель выбора ---------------- */
export function taskText(u: Unit): string {
  if (u.dead) return 'Мёртв';
  if (u.order.type === 'build') return u.flags.building ? 'Строит' : 'Идёт на стройку';
  if (u.order.type === 'capture') return u.flags.capturing ? 'Занимает землю' : 'Идёт занимать землю';
  if (u.state === 'attack') return 'В бою!';
  if (u.job) {
    const b = u.job; const nm = b.def.name;
    switch (u.ws) {
      case 'seek': return `Ищет работу · ${nm}`;
      case 'go': return u.job.type === 'lodge' ? 'Идёт на охоту' : 'Идёт на место работы';
      case 'gather': return ({ farm: 'Работает в поле', sawmill: 'Рубит дерево', quarry: 'Колет камень', mine: 'Добывает руду', pier: 'Ловит рыбу', apiary: 'Собирает мёд', craft: 'Мастерит орудия', market: 'Торгует', idol: 'Приносит дары духам', shrine: 'Молится', volkhvhut: 'Варит травы' } as any)[b.type] ?? 'Работает';
      case 'hunt': return 'Выслеживает дичь';
      case 'butcher': return 'Разделывает добычу';
      case 'return': return 'Несёт добычу';
      case 'wait': return b.stallMsg || 'Ждёт';
    }
  }
  if (u.state === 'walk') return 'В пути';
  return u.isSoldier ? (u.stance === 'hold' ? 'Держит позицию' : 'На страже') : 'Свободен';
}

function UnitStats({ u, g }: { u: Unit; g: Game }) {
  const dmg = (u.def.dmg * g.dmgMul(u)).toFixed(0), armor = g.armorOf(u).toFixed(1);
  return (
    <div className="grid grid-cols-4 gap-1 text-[11px]">
      {[['❤️', `${Math.ceil(u.hp)}/${Math.ceil(u.maxHp)}`, 'Здоровье'], ['⚔️', u.def.dmg ? dmg : '—', 'Урон'], ['🛡', armor, 'Броня'], ['👣', (u.def.speed * u.speedMul).toFixed(1), 'Скорость']].map(([i, v, t]) => (
        <div key={t as string} className="chip px-1.5 py-1 text-center" title={t as string}><div>{i}</div><div className="font-semibold">{v}</div></div>
      ))}
    </div>
  );
}

export function selectionTitle(g: Game): { title: string; sub?: string } | null {
  const inp = g.input;
  if (inp.selBuilding && !inp.selBuilding.dead) return { title: inp.selBuilding.def.name, sub: inp.selBuilding.done ? `ур. ${inp.selBuilding.level}` : 'строится' };
  const us = inp.selUnits.filter(u => !u.dead);
  if (us.length === 1) return { title: us[0].name, sub: us[0].title };
  if (us.length > 1) return { title: `Выбрано: ${us.length}` };
  if (inp.selOther && !inp.selOther.dead) return { title: inp.selOther.name || inp.selOther.def.name };
  if (inp.selZone !== null) { const z = g.zones[inp.selZone]; return { title: z.explored > 0.05 ? z.def.name : 'Неизведанная земля', sub: z.owner ? 'ваша земля' : 'нейтральная' }; }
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
export function SelectionPanel({ g }: { g: Game }) {
  return <div className="panel panel-gold pointer-events-auto w-[640px] max-w-[48vw] h-[196px] p-3 overflow-y-auto @container"><SelectionContent g={g} /></div>;
}

function Overview({ g }: { g: Game }) {
  const counts: Record<string, number> = {};
  for (const u of g.units) if (!u.dead && u.team === 'player' && u.kind === 'villager') counts[u.prof] = (counts[u.prof] ?? 0) + 1;
  const sold = g.units.filter(u => !u.dead && u.isSoldier);
  const th = g.townhall;
  return (
    <div className="flex flex-col @lg:flex-row gap-3 @lg:h-full">
      <div className="flex-1 min-w-0">
        <div className="font-title text-amber-200 text-lg leading-none mb-1">Поселение «Новая земля»</div>
        <div className="text-xs text-slate-400 mb-2">ЛКМ — выбрать жителя, здание или район · ПКМ — приказ · Рамка — группа (воины в приоритете, Shift — все)</div>
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(PROFS) as ProfId[]).filter(p => p !== 'warrior' && counts[p]).map(p => (
            <button key={p} className="btn !py-1 !px-2 !text-xs" onClick={() => g.input.selectUnits(g.units.filter(u => !u.dead && u.team === 'player' && u.kind === 'villager' && u.prof === p))}>
              {PROF_EMOJI[p]} {PROFS[p].name} <b className="text-amber-300">{counts[p]}</b>
            </button>
          ))}
          {sold.length > 0 && <button className="btn !py-1 !px-2 !text-xs" onClick={() => g.input.selectUnits(sold)}>⚔️ Дружина <b className="text-amber-300">{sold.length}</b></button>}
        </div>
      </div>
      <div className="w-full @lg:w-52 @lg:shrink-0 space-y-1.5 text-xs">
        <div className="chip p-2">
          <div className="flex justify-between"><span>Жители</span><b>{g.pop} / {g.housing}</b></div>
          <div className="text-slate-400">Свободных: {g.free} · Работают: {g.working} · Воинов: {g.military}</div>
          <div className="mt-1"><Bar v={g.pop < g.housing && g.res.food >= 15 ? g.growT / 26 : 0} color="#7ee08a" h={10} label={g.pop >= g.housing ? 'Нужно жильё!' : g.res.food < 15 ? 'Нужна еда' : 'Новый житель'} /></div>
        </div>
        <button className="btn w-full" onClick={() => g.centerOn(th.x, th.z)}><Crosshair size={14} /> К поселению (Пробел)</button>
      </div>
    </div>
  );
}

function ProfPicker({ g, units }: { g: Game; units: Unit[] }) {
  const profs = (Object.keys(PROFS) as ProfId[]).filter(p => p !== 'warrior');
  const set = (p: ProfId) => {
    let err: string | null = null, okc = 0;
    for (const u of units) { if (u.kind !== 'villager') continue; const e = g.setProfession(u, p); if (e) err = e; else okc++; }
    if (err && !okc) g.notify(err, 'warn'); else if (okc) g.notify(`Назначено: ${PROFS[p].name} × ${okc}${err ? ` (остальным: ${err})` : ''}`, 'good');
    g.emit();
  };
  return (
    <div>
      <div className="text-[11px] text-slate-400 mb-1">Профессия (или ПКМ по профессиональному зданию):</div>
      <div className="flex flex-wrap gap-1">
        {profs.map(p => {
          const free = g.buildings.filter(b => b.done && b.def.prof === p).reduce((a, b) => a + b.slots - b.workers.length, 0);
          const has = g.buildings.some(b => b.done && b.def.prof === p);
          return (
            <Tip key={p} tip={<div><b className="text-amber-200">{PROFS[p].name}</b><div className="text-slate-300">{PROFS[p].desc}</div><div className="text-slate-400 mt-1">{p === 'free' ? 'Вернуть в Градницу' : has ? `Свободных мест: ${free}` : `Нужно здание: ${g.profBuilding(p).map(i => BDEFS[i].name).join(' / ')}`}</div></div>}>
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
    <div className="flex gap-3 h-full">
      <div className="shrink-0 flex flex-col gap-1">
        <UnitPortrait u={u} size={units.length > 1 ? 70 : 96} hp />
        {units.length > 1 && <div className="text-center text-xs text-amber-200 font-bold">× {units.length}</div>}
      </div>
      <div className="flex-1 min-w-0 space-y-1.5">
        {units.length === 1 ? (
          <>
            <div className="flex items-baseline gap-2">
              <div className="font-title text-amber-200 text-lg leading-none">{u.name}</div>
              <div className="text-xs text-sky-200">{u.female ? '♀' : '♂'} {u.title}</div>
              <div className="text-xs text-emerald-300">{taskText(u)}</div>
              {g.isCapturer(u) && <button className="btn red !py-0.5 !px-2 !text-[11px]" onClick={() => { const z = g.zones.find(zz => zz.capUnit === u); if (z) g.cancelCapture(z.def.id); }}>✕ Отменить захват</button>}
            </div>
            <UnitStats u={u} g={g} />
            {u.job && <div className="text-[11px] text-slate-400">Работает: <b className="text-slate-200">{u.job.def.name}</b> · {u.def.desc}</div>}
          </>
        ) : (
          <div className="flex flex-wrap gap-1">
            {units.slice(0, 18).map(x => <button key={x.id} title={`${x.name} — ${x.title}`} onClick={() => g.input.selectUnits([x])}><UnitPortrait u={x} size={34} hp /></button>)}
            {units.length > 18 && <div className="text-xs self-center">+{units.length - 18}</div>}
          </div>
        )}
        {allVill && <ProfPicker g={g} units={units} />}
        {hasSold && (
          <div className="flex gap-1.5 flex-wrap">
            <button className="btn !text-xs" onClick={() => g.input.stop()}><Hand size={13} /> Стоять <kbd className="opacity-60">X</kbd></button>
            <button className="btn !text-xs" onClick={() => g.input.hold()}><Shield size={13} /> Держать позицию <kbd className="opacity-60">H</kbd></button>
            <button className={`btn !text-xs ${g.input.attackMode ? 'gold' : ''}`} onClick={() => g.input.toggleAttackMove()}><Swords size={13} /> Атака-марш <kbd className="opacity-60">F</kbd></button>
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
    <div className="flex gap-3">
      <UnitPortrait u={u} size={96} hp />
      <div className="flex-1 space-y-1.5">
        <div className="flex items-baseline gap-2"><div className="font-title text-xl text-amber-200">{u.name || u.def.name}</div>{u.name && <div className="text-xs text-slate-300">{u.def.name}</div>}
          <div className={`text-xs ${u.team === 'enemy' ? 'text-red-400' : 'text-yellow-300'}`}>{u.team === 'enemy' ? 'Враг' : u.flags.hostile ? 'Разъярён' : 'Нейтрален'}</div></div>
        <div className="text-xs text-slate-300">{u.def.desc}</div>
        <UnitStats u={u} g={g} />
        {lesh && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-300">Отношение: <b className="text-amber-200">{({ unmet: 'не знакомы', friendly: 'договор заключён', wary: 'недоволен', hostile: 'враждебен', dead: 'пал' } as any)[st]}</b></span>
            {(st === 'wary' || st === 'unmet') && <button className="btn gold !text-xs" onClick={() => offerLeshy(g)}>🤝 Договориться</button>}
          </div>
        )}
        <div className="text-[11px] text-slate-400">Выделите воинов и кликните ПКМ по цели, чтобы атаковать.</div>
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
          <div className="font-title text-xl text-amber-200 leading-none">{known ? d.name : 'Неизведанная земля'}</div>
          <span className={`text-xs ${z.owner ? 'text-emerald-300' : 'text-slate-400'}`}>{z.owner ? 'Ваша земля' : 'Нейтральная'}</span>
        </div>
        {known ? (
          <>
            <div className="text-xs text-slate-300">{d.desc}</div>
            <div className="flex flex-wrap gap-1">{d.features.map(f => <span key={f} className="chip px-2 py-0.5 text-[11px]">{f}</span>)}</div>
            <div className="grid grid-cols-3 gap-1.5 text-[11px]">
              <div className="chip p-1.5">Разведано <b>{Math.round(z.explored * 100)}%</b></div>
              <div className="chip p-1.5">Места <b>{used}/{d.slots}</b></div>
              <div className={`chip p-1.5 ${z.hostile ? 'text-red-300' : ''}`}>Угроза: <b>{z.explored > 0.12 ? (z.hostile ? `враги: ${z.hostile}` : d.id === 8 && !g.flags.shrineUnlocked ? 'печать' : 'нет') : '?'}</b></div>
            </div>
          </>
        ) : <div className="text-xs text-slate-400">Отправьте юнитов на разведку (ПКМ по карте), чтобы узнать, что здесь.</div>}
      </div>
      {!z.owner && known && (
        <div className="w-full @lg:w-52 @lg:shrink-0 space-y-1.5">
          <div className="text-xs flex justify-between"><span>Цена захвата</span><b className="inline-flex items-center gap-1"><ResIcon r="silver" size={14} />{d.cost}</b></div>
          <div className="text-[11px] text-slate-400">Нужен свободный поселенец. Лимит земель: {g.zonesOwned()}/{g.expansionLimit()}</div>
          {z.capUnit && <Bar v={z.capT} color="#e8c26a" h={14} label="Захват…" />}
          <button className={`btn gold w-full ${err ? 'off' : ''}`} onClick={() => g.startCapture(zi)}><Flag size={14} /> Захватить</button>
          {z.capUnit && <button className="btn red w-full" onClick={() => g.cancelCapture(zi)}>✕ Отменить захват</button>}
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
  const canUp = b.done && b.level < 3;
  const dem = () => { if (b.type === 'townhall') return; g.refund(d.cost, 0.5); g.destroyBuilding(b, true); };
  return (
    <div className="flex gap-3 h-full">
      <div className="shrink-0 space-y-1">
        <div className="wc-frame gold" style={{ width: 92, height: 92 }}>{g.icons[b.type] ? <img src={g.icons[b.type]} draggable={false} /> : null}</div>
        <div className="text-center text-[11px] text-amber-200">Уровень {b.level}/3</div>
      </div>
      <div className="flex-1 min-w-0 space-y-1.5">
        <div className="flex items-baseline gap-2"><div className="font-title text-lg text-amber-200 leading-none">{d.name}</div>
          <span className="text-xs text-slate-400">{Math.ceil(b.hp)}/{Math.ceil(b.maxHp)} ❤</span></div>
        {!b.done ? (
          <div className="space-y-1">
            <div className="text-xs text-slate-300">{d.desc}</div>
            <Bar v={b.progress} color="#e8c26a" h={14} label={`Строится ${Math.floor(b.progress * 100)}%`} />
            <button className="btn red !py-1 !px-2.5 !text-xs" onClick={() => g.cancelBuild(b)}>✕ Отменить стройку</button>
            <div className="text-xs text-slate-400">Строителей: {b.builders.filter(u => u.flags.building).length}. {g.free === 0 && !b.builders.length ? <span className="text-red-300">Нет свободных крестьян!</span> : 'Свободные крестьяне придут сами; или ПКМ по стройке.'}</div>
          </div>
        ) : (
          <>
            <div className="text-xs text-slate-300 line-clamp-2">{d.desc}</div>
            {b.type === 'townhall' && <div className="text-xs">Население: <b>{g.pop}/{g.housing}</b> · Запасы до <b>{Math.floor(g.cap.food)}</b> · <span className="text-emerald-300">Новый житель: {g.pop >= g.housing ? 'нет жилья' : g.res.food < 15 ? 'нет еды' : `${Math.floor(g.growT / 26 * 100)}%`}</span></div>}
            {d.housing && b.type !== 'townhall' && <div className="text-xs text-slate-300">Даёт жилья: <b>{Math.floor(d.housing * (1 + (b.level - 1) * 0.25))}</b></div>}
            {d.storage && b.type !== 'townhall' && <div className="text-xs text-slate-300">Расширяет склад: <b>+{d.storage}</b></div>}
            {b.slots > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] text-slate-400">Работники {b.workers.length}/{b.slots}:</span>
                {Array.from({ length: b.slots }).map((_, i) => {
                  const w = b.workers[i];
                  return w ? (
                    <button key={i} title={`${w.name}: освободить`} onClick={() => { g.unassign(w); orderMove(g, w, g.townhall.door.x + Math.random() * 3, g.townhall.door.z + 2); g.emit(); }} className="relative group"><UnitPortrait u={w} size={34} hp /><span className="absolute inset-0 hidden group-hover:flex items-center justify-center bg-black/70 text-red-300"><Minus size={16} /></span></button>
                  ) : (
                    <button key={i} title="Назначить ближайшего свободного" onClick={() => { if (free[0]) { g.assign(free[0], b); } else g.notify('Нет свободных жителей', 'warn'); g.emit(); }}
                      className="w-[34px] h-[34px] rounded border border-dashed border-amber-300/50 text-amber-200 flex items-center justify-center hover:bg-amber-300/20"><Plus size={16} /></button>
                  );
                })}
                {b.stallMsg && <span className="text-[11px] text-red-300">⚠ {b.stallMsg}</span>}
              </div>
            )}
            {/* обучение */}
            {d.trains && (
              <div className="flex gap-1.5 flex-wrap items-center">
                {d.trains.map(k => {
                  const ud = UDEFS[k]; const can = g.canAfford(ud.cost) && g.free > b.queue.length && b.queue.length < 4;
                  return (
                    <Tip key={k} tip={<div className="space-y-1"><b className="text-amber-200">{ud.name}</b><div className="text-slate-300">{ud.desc}</div><CostRow cost={ud.cost} g={g} /><div className="text-slate-400">❤ {ud.hp} · ⚔ {ud.dmg} · 🛡 {ud.armor} · ⏱ {ud.train}с · {ud.range > 5 ? 'дальний бой' : 'ближний бой'}</div><div className="text-slate-400">Берёт 1 свободного жителя. Содержание: еда + серебро.</div></div>}>
                      <button className={`flex items-center gap-1.5 btn !p-1 !pr-2 ${can ? '' : 'off'}`} onClick={() => {
                        if (!g.canAfford(ud.cost)) return g.notify('Не хватает ресурсов', 'warn');
                        if (g.free <= b.queue.length) return g.notify('Нужен свободный житель — освободите работника (ПКМ по Граднице)', 'warn');
                        if (b.queue.length >= 4) return;
                        g.pay(ud.cost, 'train'); b.queue.push({ kind: k, t: 0, total: ud.train }); g.emit();
                      }}><Portrait kind={k} size={34} /><span className="text-left text-[11px] leading-tight"><b>{ud.name}</b><br /><CostRow cost={ud.cost} g={g} size={11} /></span></button>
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
              {b.hp < b.maxHp * 0.99 && (() => {
                const repairCost: Record<string, number> = {};
                const damageFrac = 1 - b.hp / b.maxHp;
                for (const [k, v] of Object.entries(d.cost)) repairCost[k] = Math.ceil((v as number) * damageFrac * 0.5);
                if (Object.values(repairCost).every(v => v === 0)) repairCost.wood = 1;
                return (
                  <Tip tip={<div>Восстановить здоровье здания до максимума<div className="mt-1"><CostRow cost={repairCost} g={g} /></div></div>}>
                    <button className={`btn !text-xs ${g.canAfford(repairCost) ? '' : 'off'}`} onClick={() => {
                      if (!g.canAfford(repairCost)) return g.notify('Не хватает ресурсов для ремонта', 'warn');
                      g.pay(repairCost); b.hp = b.maxHp; g.puff(b.x, 2, b.z, 'gold', 8); g.notify(`${d.name} отремонтировано`, 'good'); g.emit();
                    }}>🔧 Ремонт <CostRow cost={repairCost} g={g} size={11} /></button>
                  </Tip>
                );
              })()}
              {canUp && (
                <Tip tip={<div>Улучшение до уровня {b.level + 1}: +30% к добыче, +1 место, +30% прочности{d.housing ? ', больше жилья' : ''}<div className="mt-1"><CostRow cost={up} g={g} /></div></div>}>
                  <button className={`btn gold !text-xs ${g.canAfford(up) ? '' : 'off'}`} onClick={() => {
                    if (!g.canAfford(up)) return g.notify('Не хватает ресурсов для улучшения', 'warn');
                    g.pay(up); b.level++; b.maxHp *= 1.3; b.hp = b.maxHp; g.recalcCaps(); g.puff(b.x, 3, b.z, 'gold', 16); g.notify(`${d.name}: уровень ${b.level}`, 'good'); g.emit();
                  }}><ArrowUpCircle size={14} /> Улучшить <CostRow cost={up} g={g} size={11} /></button>
                </Tip>
              )}
              {b.type !== 'townhall' && <button className="btn red !text-xs" onClick={dem}><Trash2 size={13} /> Разобрать (50%)</button>}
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
  const title = { farm: 'Хозяйство', war: 'Военное дело', spirit: 'Духовный путь' }[branch];
  return (
    <div>
      <div className="text-[11px] text-amber-200 font-semibold mb-0.5">Развитие: {title}</div>
      <div className="grid grid-cols-2 gap-1">
        {list.map(t => {
          const done = g.techs.has(t.id), busy = b.research?.id === t.id, locked = !!t.req && !g.techs.has(t.req);
          const can = !done && !b.research && !locked && g.canAfford(t.cost);
          return (
            <Tip key={t.id} tip={<div className="space-y-1"><b className="text-amber-200">{t.name}</b><div className="text-slate-300">{t.desc}</div><CostRow cost={t.cost} g={g} /><div className="text-slate-400">⏱ {t.time} с{t.req ? ` · нужно: ${TECHS.find(x => x.id === t.req)!.name}` : ''}</div></div>}>
              <button className={`btn !justify-start !text-[11px] !px-1.5 !py-1 w-full ${done ? 'green' : ''} ${(!can && !done && !busy) ? 'off' : ''}`} onClick={() => {
                if (done || busy) return;
                if (b.research) return g.notify('Здесь уже идёт исследование', 'warn');
                if (locked) return g.notify('Сначала изучите предыдущее', 'warn');
                if (!g.canAfford(t.cost)) return g.notify('Не хватает ресурсов', 'warn');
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
      <div className="text-[11px] text-amber-200 font-semibold mb-0.5">Торговля (партия ×10)</div>
      <div className="grid grid-cols-3 gap-1">
        {rows.map(([r, p]) => {
          const buy = Math.ceil(p.buy * 10), sell = Math.floor(p.sell * 10);
          return (
            <div key={r} className="chip px-1.5 py-1 flex items-center gap-1 text-[11px]">
              <ResIcon r={r} size={14} />
              <button className={`btn !px-1 !py-0 !text-[10px] ${g.res.silver >= buy ? '' : 'off'}`} title={`Купить 10 за ${buy} серебра`} onClick={() => { if (g.res.silver < buy) return; g.addRes('silver', -buy, undefined, undefined, 'trade'); g.addRes(r, 10, undefined, undefined, 'trade'); g.emit(); }}>+10 · {buy}🪙</button>
              <button className={`btn !px-1 !py-0 !text-[10px] ${g.res[r] >= 10 ? '' : 'off'}`} title={`Продать 10 за ${sell} серебра`} onClick={() => { if (g.res[r] < 10) return; g.addRes(r, -10, undefined, undefined, 'trade'); g.addRes('silver', sell, undefined, undefined, 'trade'); g.emit(); }}>−10 · {sell}🪙</button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Abilities({ g, kind }: { g: Game; kind: 'hut' | 'shrine' }) {
  const act = (cost: Partial<Record<Res, number>>, fn: () => void) => { if (!g.canAfford(cost)) return g.notify('Не хватает духовной силы или мёда', 'warn'); g.pay(cost, 'magic'); fn(); g.emit(); };
  return (
    <div className="flex gap-1.5 flex-wrap items-center">
      {kind === 'hut' && (
        <>
          <Tip tip={<div>Ведьмин отвар: полностью лечит всех ваших жителей и воинов.<div className="mt-1"><CostRow cost={{ spirit: 10 }} g={g} /></div></div>}>
            <button className="btn !text-xs" onClick={() => act({ spirit: 10 }, () => { g.units.forEach(u => { if (!u.dead && u.team === 'player') { u.hp = u.maxHp; g.puff(u.x, 1.5, u.z, 'heal', 4); } }); g.notify('Отвар исцелил всех!', 'good'); })}>🧪 Отвар здоровья <CostRow cost={{ spirit: 10 }} g={g} size={11} /></button>
          </Tip>
          <Tip tip={<div>Оберег отпугивает волков и медведей на 3 минуты: звери не нападают первыми.<div className="mt-1"><CostRow cost={{ spirit: 15, honey: 1 }} g={g} /></div></div>}>
            <button className="btn !text-xs" onClick={() => act({ spirit: 15, honey: 1 }, () => { g.wardUntil = g.time + 180; g.notify('Оберег защищает вас от зверей 3 минуты', 'good'); })}>🪶 Оберег от зверей <CostRow cost={{ spirit: 15, honey: 1 }} g={g} size={11} /></button>
          </Tip>
          {g.wardUntil > g.time && <span className="text-[11px] text-emerald-300">Оберег: {Math.ceil(g.wardUntil - g.time)}с</span>}
        </>
      )}
      {kind === 'shrine' && (
        <>
          <Tip tip={<div>Ритуал «Покровительство духов»: +25% ко всей добыче на 2 минуты. Нужно исследование «Тайные обряды».<div className="mt-1"><CostRow cost={{ spirit: 25 }} g={g} /></div></div>}>
            <button className={`btn gold !text-xs ${g.techs.has('rites') ? '' : 'off'}`} onClick={() => { if (!g.techs.has('rites')) return g.notify('Изучите «Тайные обряды» в Святилище', 'warn'); act({ spirit: 25 }, () => { g.blessUntil = g.time + 120; g.notify('Духи благословили ваш труд на 2 минуты', 'good'); }); }}>🔮 Покровительство духов <CostRow cost={{ spirit: 25 }} g={g} size={11} /></button>
          </Tip>
          {g.blessUntil > g.time && <span className="text-[11px] text-emerald-300">Благословение: {Math.ceil(g.blessUntil - g.time)}с</span>}
        </>
      )}
    </div>
  );
}
export { RES_LIST, CS, ZONES };
