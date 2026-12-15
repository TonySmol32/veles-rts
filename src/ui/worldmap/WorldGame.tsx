import { useEffect, useMemo, useRef, useState } from 'react';
import { RES_LIST, SEASONS, UDEFS, type Res } from '../../game/defs';
import { IDLE_LIMIT, readMap, seasonOf, yearOf, type MapState, type Sid } from '../../game/mapState';
import { cancelConvoy, findPath, neighbors, planConvoy, resName, unitName, villageName, viewVillage, type VillageView } from '../../game/worldSim';
import { readMeta } from '../../game/saveStore';
import type { Convoy, MoveRep, WorldReport } from '../../game/worldTypes';
import { ForecastTable, fmtSpan, signed } from '../ForecastTable';
import { ROADS, roadBetween, smooth } from './data';

/* =====================================================================
   Интерфейс глобальной стратегии на карте земель: год и «Конец года», окно деревни, отправка обоза и дружины,
   отчёт года с анимацией, «Вашей деревне требуется помощь». Подсчёт — в game/worldSim.ts.
   ===================================================================== */

const SEASON_ICON = ['🌱', '☀️', '🍂', '❄️'];
const resColor = (r: Res) => RES_LIST.find(x => x.id === r)!.color;

function Shell({ title, children, onClose, width = 640, foot }: { title: string; children: React.ReactNode; onClose?: () => void; width?: number; foot?: React.ReactNode }) {
  return (
    <div data-ui className="vm-modal-bg wm-modal-bg" onClick={onClose}>
      <div className="vm-modal" style={{ width: `min(${width}px, 100%)` }} onClick={e => e.stopPropagation()}>
        <div className="vm-modal-head"><h2>{title}</h2>{onClose && <button className="vm-x" onClick={onClose} aria-label="Закрыть">✕</button>}</div>
        <div className="vm-modal-body">{children}</div>
        {foot && <div className="wm-foot">{foot}</div>}
      </div>
    </div>
  );
}

/* ---------- верхняя панель: календарь мира и «Конец года» ---------- */
export function YearPanel({ map, busy, planned, onEnd, onHelp }: { map: MapState; busy: boolean; planned: number; onEnd: () => void; onHelp: () => void }) {
  const y = yearOf(map.clock), s = seasonOf(map.clock);
  const blocked = map.idle >= IDLE_LIMIT;
  return (
    <div data-ui className="wm-ui wm-year">
      <div className="wm-year-cal"><span className="wm-year-ico">{SEASON_ICON[s]}</span><b>Год {y}</b><span>· {SEASONS[s]}</span></div>
      <div className="wm-year-sub" title="Сколько лет подряд вы пролистали на карте, не заходя ни в одну деревню">
        Без вас: {map.idle} из {IDLE_LIMIT} лет{planned > 0 ? ` · обозов в плане: ${planned}` : ''}
      </div>
      <button className={`wm-btn wm-end ${blocked ? 'warn' : ''}`} disabled={busy} onClick={blocked ? onHelp : onEnd}>
        {blocked ? 'Деревня просит помощи' : `Конец года ${y}`}
      </button>
    </div>
  );
}

/* ---------- окно «Вашей деревне требуется помощь» ---------- */
export function HelpModal({ sid, onEnter, onClose }: { sid: Sid; onEnter: () => void; onClose: () => void }) {
  return (
    <Shell title="Вашей деревне требуется помощь" onClose={onClose} width={520}>
      <p className="wm-lead">Вы уже {IDLE_LIMIT} лет подряд листаете годы на карте. Дальше без хозяина не обойтись: в граде «{villageName(sid)}» нужен ваш совет и ваша рука.</p>
      <p className="wm-namehint">Зайдите в игру — после этого годы снова можно будет листать.</p>
      <div style={{ textAlign: 'right', marginTop: 14 }}><button className="vm-cbtn wm-ok" onClick={onEnter}>Войти в «{villageName(sid)}»</button></div>
    </Shell>
  );
}

/* ---------- окно деревни ---------- */
const troopsText = (t: Record<string, number>) => Object.entries(t).filter(([, n]) => n > 0).map(([k, n]) => `${unitName(k)} ×${n}`).join(', ');
const resText = (r: Partial<Record<Res, number>>) => RES_LIST.filter(x => (r[x.id] ?? 0) > 0).map(x => `${x.name} ${r[x.id]}`).join(', ');

function ConvoyRow({ c, onCancel }: { c: Convoy; onCancel: () => void }) {
  const years = c.path.length - 1 - c.leg;
  return (
    <div className="wm-conv">
      <div>
        <b>{villageName(c.from)} → {villageName(c.to)}</b>
        <div className="wm-conv-sub">{[resText(c.res), troopsText(c.troops)].filter(Boolean).join(' · ') || '—'}</div>
        <div className="wm-conv-sub">{c.loaded ? `В пути. Прибудет через ${years} ${years === 1 ? 'год' : 'года'}` : `Отправится в конце года · дорога ${c.path.length - 1} ${c.path.length - 1 === 1 ? 'год' : 'года'}`}</div>
      </div>
      {!c.loaded && <button className="vm-cbtn dark sm" onClick={onCancel}>Отменить</button>}
    </div>
  );
}

export function VillageModal({ sid, map, onClose, onSend, onEnter, refresh }: { sid: Sid; map: MapState; onClose: () => void; onSend: (mode: 'cart' | 'squad') => void; onEnter: () => void; refresh: () => void }) {
  const view = useMemo<VillageView | null>(() => viewVillage(sid, map), [sid, map]);
  const mine = map.convoys.filter(c => c.from === sid || c.to === sid);
  const name = villageName(sid), canSend = !!view && neighbors(sid).some(n => !!readMeta(n));
  const army = view ? Object.entries(view.v.army).filter(([, n]) => n > 0) : [];
  const s = seasonOf(map.clock);
  return (
    <Shell title={`Град «${name}»`} onClose={onClose} width={760}
      foot={<div className="wm-foot-row">
        <button className="vm-cbtn dark" disabled={!canSend} onClick={() => onSend('cart')}>🛒 Отправить обоз</button>
        <button className="vm-cbtn dark" disabled={!canSend || !army.length} onClick={() => onSend('squad')}>⚔ Отправить дружину</button>
        <button className="vm-cbtn wm-ok" onClick={onEnter}>Войти в град</button>
      </div>}>
      {!view ? <p className="wm-lead">Град ещё не основан.</p> : (
        <>
          <p className="wm-namehint" style={{ marginTop: 0 }}>{SEASON_ICON[s]} Год {yearOf(map.clock)}, {SEASONS[s].toLowerCase()}. Так вы оставили град: ресурсы и люди меняются раз в год, когда вы нажимаете «Конец года».</p>
          <div className="wm-vgrid">
            <div><span>Жителей</span><b>{view.v.pop}</b><i>/ жилья {view.v.housing}</i></div>
            <div><span>Воинов</span><b>{army.reduce((a, [, n]) => a + n, 0)}</b><i>{army.length ? army.map(([k, n]) => `${unitName(k)} ×${n}`).join(', ') : 'нет'}</i></div>
          </div>
          <h3 className="wm-h3">Что будет за год</h3>
          <ForecastTable f={view.forecast} stock={view.v.res} />
          {mine.length > 0 && <>
            <h3 className="wm-h3">Обозы и дружины</h3>
            {mine.map(c => <ConvoyRow key={c.id} c={c} onCancel={() => { cancelConvoy(c.id); refresh(); }} />)}
          </>}
          {!canSend && <p className="wm-namehint">Пока не с кем обмениваться: соседний град ещё не основан.</p>}
        </>
      )}
    </Shell>
  );
}

/* ---------- отправка обоза / дружины ---------- */
export function SendDialog({ from, mode, onClose, onDone }: { from: Sid; mode: 'cart' | 'squad'; onClose: () => void; onDone: () => void }) {
  const map = readMap();
  const targets = neighbors(from).filter(n => !!readMeta(n));
  const [to, setTo] = useState<Sid>(targets[0]);
  const [res, setRes] = useState<Partial<Record<Res, number>>>({});
  const [troops, setTroops] = useState<Record<string, number>>({});
  const [err, setErr] = useState('');
  const a = useMemo(() => viewVillage(from, map), [from, map]);
  const b = useMemo(() => (to ? viewVillage(to, map) : null), [to, map]);
  if (!a || !b) return null;
  const nTroops = Object.values(troops).reduce((x, y) => x + y, 0);
  const warn: string[] = [];
  for (const r of RES_LIST) if ((res[r.id] ?? 0) > b.room[r.id]) warn.push(`В «${b.name}» нет места: «${r.name}» — не больше ${b.room[r.id]}.`);
  if (nTroops > b.roomPeople) warn.push(`В «${b.name}» негде расселить людей (свободно ${b.roomPeople}) — отправка дружины невозможна.`);
  const years = Math.max(1, (findPath(from, to)?.length ?? 2) - 1);
  const send = () => {
    const r = planConvoy({ from, to, res: mode === 'cart' ? res : {}, troops: mode === 'squad' ? troops : {} });
    if (!r.ok) { setErr(r.error); return; }
    onDone();
  };
  return (
    <Shell title={mode === 'cart' ? 'Отправить обоз' : 'Отправить дружину'} onClose={onClose} width={640}
      foot={<div className="wm-foot-row"><button className="vm-cbtn dark" onClick={onClose}>Отмена</button><button className="vm-cbtn wm-ok" onClick={send}>{mode === 'cart' ? 'Снарядить обоз' : 'Отправить дружину'}</button></div>}>
      <div className="wm-send-route">
        <b>«{a.name}»</b><span>→</span>
        {targets.length > 1 ? <select className="wm-input" value={to} onChange={e => { setTo(e.target.value as Sid); setErr(''); }}>{targets.map(t => <option key={t} value={t}>{villageName(t)}</option>)}</select> : <b>«{b.name}»</b>}
      </div>
      <p className="wm-namehint" style={{ marginTop: 6 }}>Ничего не уходит сразу: обоз выедет, когда вы нажмёте «Конец года». Дорога — {years} {years === 1 ? 'год' : 'года'}.</p>

      {mode === 'cart' ? (
        <div className="wm-sendgrid">
          {RES_LIST.filter(r => a.give[r.id] > 0).map(r => {
            const v = res[r.id] ?? 0;
            return (
              <div key={r.id} className="wm-sendrow">
                <span className="wm-sr-name"><i style={{ background: r.color }} />{r.name}</span>
                <input type="range" min={0} max={a.give[r.id]} step={a.give[r.id] > 300 ? 10 : a.give[r.id] > 60 ? 5 : 1} value={v} onChange={e => { setRes({ ...res, [r.id]: +e.target.value }); setErr(''); }} />
                <input className="wm-num" type="number" min={0} max={a.give[r.id]} value={v} onChange={e => { setRes({ ...res, [r.id]: Math.max(0, Math.min(a.give[r.id], Math.floor(+e.target.value || 0))) }); setErr(''); }} />
                <span className="wm-sr-av">из {a.give[r.id]} · там место: {b.room[r.id]}</span>
              </div>
            );
          })}
          {RES_LIST.every(r => a.give[r.id] <= 0) && <p className="wm-namehint">На складах пусто.</p>}
        </div>
      ) : (
        <div className="wm-sendgrid">
          {Object.entries(a.giveTroops).filter(([, n]) => n > 0).map(([k, n]) => {
            const v = troops[k] ?? 0;
            return (
              <div key={k} className="wm-sendrow">
                <span className="wm-sr-name"><i style={{ background: '#b8372d' }} />{UDEFS[k]?.name ?? k}</span>
                <input type="range" min={0} max={n} step={1} value={v} onChange={e => { setTroops({ ...troops, [k]: +e.target.value }); setErr(''); }} />
                <input className="wm-num" type="number" min={0} max={n} value={v} onChange={e => { setTroops({ ...troops, [k]: Math.max(0, Math.min(n, Math.floor(+e.target.value || 0))) }); setErr(''); }} />
                <span className="wm-sr-av">из {n}</span>
              </div>
            );
          })}
          <p className="wm-namehint">Свободного жилья в «{b.name}»: {b.roomPeople}.</p>
        </div>
      )}
      {warn.map((w, i) => <div key={i} className="wm-warn">⚠ {w}</div>)}
      {err && <div className="wm-warn strong">⛔ {err}</div>}
    </Shell>
  );
}

/* ---------- отчёт года: числа «пересчитываются» на глазах ---------- */
function useSeq(vals: number[], delay = 300, seg = 1100): number {
  const [v, setV] = useState(vals[0]);
  const key = vals.join('|');
  useEffect(() => {
    let raf = 0; const t0 = performance.now() + delay; setV(vals[0]);
    const tick = (now: number) => {
      const t = Math.max(0, now - t0), i = Math.min(vals.length - 2, Math.floor(t / seg)), f = Math.min(1, (t - i * seg) / seg), e = f * f * (3 - 2 * f);
      setV(vals.length < 2 ? vals[0] : vals[i] + (vals[i + 1] - vals[i]) * e);
      if (t < seg * (vals.length - 1)) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return v;
}
function Num({ vals, plain }: { vals: number[]; plain?: boolean }) { const v = useSeq(vals); return <b className="tabular-nums">{plain ? Math.round(v) : Math.floor(v + 0.001)}</b>; }

export function ReportModal({ report, onClose }: { report: WorldReport; onClose: () => void }) {
  const away = report.kind === 'away';
  const y0 = yearOf(report.fromClock), y1 = yearOf(report.toClock - 1);
  const title = away ? `Пока вас не было: ${fmtSpan(report.years).replace('≈ ', '')}` : `Год ${y0} завершён — наступает год ${yearOf(report.toClock)}`;
  return (
    <Shell title={title} onClose={onClose} width={820} foot={<div className="wm-foot-row"><button className="vm-cbtn wm-ok" onClick={onClose}>Дальше</button></div>}>
      {away && <p className="wm-namehint" style={{ marginTop: 0 }}>Прошли годы {y0 === y1 ? y0 : `${y0}–${y1}`}. Другие грады жили сами по себе — вот что в них изменилось.</p>}
      {report.moves.length > 0 && (
        <div className="wm-moves">
          {report.moves.map(m => (
            <div key={m.id} className="wm-move">
              <span>{Object.keys(m.res).length ? '🛒' : ''}{Object.keys(m.troops).length ? '⚔' : ''}</span>
              <div><b>{villageName(m.hopFrom)} → {villageName(m.hopTo)}</b>{!m.arrived && <i> (в пути до «{villageName(m.to)}»)</i>}
                <div className="wm-conv-sub">{[resText(m.res), troopsText(m.troops)].filter(Boolean).join(' · ')}{m.arrived ? ' — доставлено' : ''}</div>
                {m.note && <div className="wm-warn">{m.note}</div>}</div>
            </div>
          ))}
        </div>
      )}
      {report.villages.map(v => {
        const rows = RES_LIST.filter(r => Math.round(v.before.res[r.id]) !== Math.round(v.after.res[r.id]) || v.gain[r.id] > 0.5 || v.spend[r.id] > 0.5);
        return (
          <div key={v.sid} className="wm-rep-vil">
            <h3 className="wm-h3">Град «{villageName(v.sid)}»</h3>
            <div className="wm-vgrid">
              <div><span>Жителей</span><Num vals={[v.before.pop, v.mid.pop, v.after.pop]} /> <i className={v.after.pop - v.before.pop >= 0 ? 'up' : 'down'}>{signed(v.after.pop - v.before.pop)}</i></div>
              <div><span>Воинов</span><Num vals={[v.before.army, v.mid.army, v.after.army]} /> <i className={v.after.army - v.before.army >= 0 ? 'up' : 'down'}>{signed(v.after.army - v.before.army)}</i></div>
            </div>
            <div className="wm-reptable">
              <div className="hd">Ресурс</div><div className="hd r">Было</div><div className="hd r">Привезли / увезли</div><div className="hd r">Приход</div><div className="hd r">Расход</div><div className="hd r">Стало</div>
              {rows.map(r => {
                const dm = v.mid.res[r.id] - v.before.res[r.id];
                return (
                  <div key={r.id} className="contents">
                    <div><i className="dot" style={{ background: resColor(r.id) }} />{resName(r.id)}</div>
                    <div className="r">{Math.round(v.before.res[r.id])}</div>
                    <div className={`r ${dm > 0.5 ? 'up' : dm < -0.5 ? 'down' : ''}`}>{Math.abs(dm) > 0.5 ? signed(dm) : '—'}</div>
                    <div className="r up">+{Math.round(v.gain[r.id])}</div>
                    <div className="r down">−{Math.round(v.spend[r.id])}</div>
                    <div className="r strong"><Num vals={[v.before.res[r.id], v.mid.res[r.id], v.after.res[r.id]]} /></div>
                  </div>
                );
              })}
            </div>
            {v.notes.map((n, i) => <div key={i} className="wm-warn">⚠ {n}</div>)}
          </div>
        );
      })}
      {!report.villages.length && <p className="wm-lead">Пока в землях Велеса нет градов, которые можно считать.</p>}
    </Shell>
  );
}

/* ---------- анимация обозов на самой карте (внутри <svg class="wm-svg">, координаты мира) ---------- */
function Cart() {
  return (
    <g>
      <rect x="-9" y="-9" width="18" height="9" rx="2" fill="#8b5a2b" stroke="#2b1a0b" strokeWidth="1.4" />
      <rect x="-7" y="-14" width="14" height="6" rx="1.5" fill="#c98f4a" stroke="#2b1a0b" strokeWidth="1" />
      <circle cx="-5.5" cy="1" r="3.6" fill="#3a2713" stroke="#e8c26a" strokeWidth="1" /><circle cx="5.5" cy="1" r="3.6" fill="#3a2713" stroke="#e8c26a" strokeWidth="1" />
      <path d="M-9 -4 L-15 -7" stroke="#2b1a0b" strokeWidth="1.8" strokeLinecap="round" />
    </g>
  );
}
function Banner() {
  return (
    <g>
      <path d="M0 3 V-17" stroke="#2b1a0b" strokeWidth="2" strokeLinecap="round" />
      <path d="M0 -17 H11 L8 -12 L11 -7 H0 Z" fill="#b8372d" stroke="#f1cf86" strokeWidth="1" />
      <circle cx="0" cy="4" r="2.4" fill="#e8c26a" />
    </g>
  );
}
/** значок, идущий по тропе. SMIL-анимацию запускаем вручную (beginElementAt) — иначе «begin» отсчитывается от загрузки всей карты, а не от появления обоза */
function Traveler({ d, keyPoints, dur, delay, children }: { d: string; keyPoints: string; dur: number; delay: number; children: React.ReactNode }) {
  const ref = useRef<SVGAnimateMotionElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current as (SVGAnimateMotionElement & { beginElementAt?: (t: number) => void }) | null;
    el?.beginElementAt?.(delay);
    const t = window.setTimeout(() => setOn(true), delay * 1000);
    return () => window.clearTimeout(t);
  }, [delay]);
  return (
    <g style={{ opacity: on ? 1 : 0, transition: 'opacity .25s' }}>
      {children}
      <animateMotion ref={ref} dur={`${dur}s`} begin="indefinite" fill="freeze" path={d} keyPoints={keyPoints} keyTimes="0;1" calcMode="linear" rotate="0" />
    </g>
  );
}
export function ConvoyLayer({ moves, dur }: { moves: MoveRep[]; dur: number }) {
  return (
    <g className="wm-convoys" style={{ pointerEvents: 'none' }}>
      {moves.map(m => {
        const rb = roadBetween(m.hopFrom, m.hopTo); if (!rb) return null;
        const d = smooth(ROADS[rb.id]), kp = rb.rev ? '1;0' : '0;1', hasRes = Object.keys(m.res).length > 0;
        return (
          <g key={m.id}>
            {hasRes && <Traveler d={d} keyPoints={kp} dur={dur} delay={0.2}><Cart /></Traveler>}
            {Object.keys(m.troops).length > 0 && <Traveler d={d} keyPoints={kp} dur={dur} delay={hasRes ? 0.7 : 0.2}><Banner /></Traveler>}
          </g>
        );
      })}
    </g>
  );
}

/** помощник: следит за размонтированием (таймеры анимации не должны трогать состояние после выхода с карты) */
export function useAlive() { const r = useRef(true); useEffect(() => () => { r.current = false; }, []); return r; }
