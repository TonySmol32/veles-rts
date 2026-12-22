import { useEffect, useMemo, useRef, useState } from 'react';
import { RES_LIST, SEASONS, UDEFS, YEAR_LEN, type Res } from '../../game/defs';
import { IDLE_LIMIT, readMap, seasonOf, yearOf, type MapState, type Sid } from '../../game/mapState';
import { activeVillages, cancelConvoy, deliveryQueue, etaLeft, findPath, neighbors, planConvoy, resName, sendLimits, unitName, villageName, viewVillage, type QueueItem, type VillageView } from '../../game/worldSim';
import { ArrowLeftRight, ChevronDown } from 'lucide-react';
import { CartIcon, HornIcon, SquadIcon } from './icons';
import { readMeta } from '../../game/saveStore';
import type { Convoy, MoveRep, VillageSeg, WorldReport } from '../../game/worldTypes';
import { fmtLeft } from '../../game/trade';
import { ForecastTable, fmtSpan, signed } from '../ForecastTable';
import { ROADS, roadBetween, smooth, type Place } from './data';
import { _t, plural } from '../../i18n';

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
        <div className="vm-modal-head"><h2>{title}</h2>{onClose && <button className="vm-x" onClick={onClose} aria-label={_t('Закрыть')}>✕</button>}</div>
        <div className="vm-modal-body">{children}</div>
        {foot && <div className="wm-foot">{foot}</div>}
      </div>
    </div>
  );
}

/* ---------- верхняя панель: календарь мира и «Конец года» ---------- */
export function YearPanel({ map, busy, planned, onEnd, onHelp, onTransfer, transferOn }: { map: MapState; busy: boolean; planned: number; onEnd: () => void; onHelp: () => void; onTransfer: () => void; transferOn: boolean }) {
  const y = yearOf(map.clock), s = seasonOf(map.clock);
  const blocked = map.idle >= IDLE_LIMIT;
  return (
    <div data-ui className="wm-ui wm-year">
      <div className="wm-year-cal"><span className="wm-year-ico">{SEASON_ICON[s]}</span><b>{_t('Год')} {y}</b><span>· {SEASONS[s]}</span></div>
      <div className="wm-year-sub" title={_t('Сколько лет подряд вы пролистали на карте, не заходя ни в одну деревню')}>
        {_t('Без вас:')} {map.idle}  {_t('из')} {IDLE_LIMIT}  {_t('лет')}{planned > 0 ? _t(' · поставок в очереди: {0}', planned) : ''}
      </div>
      <button className={`wm-btn wm-end ${blocked ? 'warn' : ''}`} disabled={busy} onClick={blocked ? onHelp : onEnd}>
        {blocked ? _t('Деревня просит помощи') : _t('Промотать год {0} → {1}', y, y + 1)}
      </button>
      <button className={`wm-btn wm-xfer ${transferOn ? 'on' : ''}`} disabled={busy || !canTransfer()} onClick={onTransfer}
        title={canTransfer() ? _t('Режим передачи: выберите на карте, откуда и куда отправить припасы, крестьян и воинов') : _t('Появится, когда на карте будет два соединённых града')}>
        <CartIcon size={20} /><SquadIcon size={20} /> {transferOn ? _t('Передача включена') : _t('Передача')}
      </button>
    </div>
  );
}

/* ---------- окно «Вашей деревне требуется помощь» ---------- */
export function HelpModal({ sid, onEnter, onClose }: { sid: Sid; onEnter: () => void; onClose: () => void }) {
  return (
    <Shell title={_t('Вашей деревне требуется помощь')} onClose={onClose} width={520}>
      <p className="wm-lead">{_t('Вы уже')} {IDLE_LIMIT}  {_t('лет подряд листаете годы на карте. Дальше без хозяина не обойтись: в граде «')}{villageName(sid)}{_t('» нужен ваш совет и ваша рука.')}</p>
      <p className="wm-namehint">{_t('Зайдите в игру — после этого годы снова можно будет листать.')}</p>
      <div style={{ textAlign: 'right', marginTop: 14 }}><button className="vm-cbtn wm-ok" onClick={onEnter}>{_t('Войти в «')}{villageName(sid)}»</button></div>
    </Shell>
  );
}

/* ---------- окно деревни ---------- */
const troopsText = (t: Record<string, number>) => Object.entries(t).filter(([, n]) => n > 0).map(([k, n]) => `${unitName(k)} ×${n}`).join(', ');
const resText = (r: Partial<Record<Res, number>>) => RES_LIST.filter(x => (r[x.id] ?? 0) > 0).map(x => `${x.name} ${r[x.id]}`).join(', ');

function ConvoyRow({ c, onCancel, clock }: { c: Convoy; onCancel: () => void; clock: number }) {
  const years = c.path.length - 1 - c.leg, left = c.loaded ? etaLeft(c, clock) : undefined;
  return (
    <div className="wm-conv">
      <div>
        <b>{villageName(c.from)} → {villageName(c.to)}</b>
        <div className="wm-conv-sub">{[resText(c.res), troopsText(c.troops)].filter(Boolean).join(' · ') || '—'}</div>
        <div className="wm-conv-sub">{c.loaded ? _t('В пути. Прибудет через {0}', left !== undefined ? fmtLeft(left) : yearsWord(years)) : _t('Отправится в конце года · дорога {0}', yearsWord(c.path.length - 1))}</div>
      </div>
      {!c.loaded && <button className="vm-cbtn dark sm" onClick={onCancel}>{_t('Отменить')}</button>}
    </div>
  );
}

/** «1 год», «2 года», «5 лет» */
export const yearsWord = (n: number) => `${n} ${plural(n, [_t('год'), _t('года'), _t('лет')], ['year', 'years'])}`;

/* ---------- очередь поставок: что, откуда и куда приедет ---------- */
const loadText = (c: Pick<Convoy, 'res' | 'troops'>) => [resText(c.res), troopsText(c.troops)].filter(Boolean).join(' · ') || '—';
const statusOf = (i: QueueItem, year: number) => {
  const { c, yearsLeft, left } = i;
  if (c.loaded && left !== undefined) return _t('В пути · прибудет через {0}', fmtLeft(left));
  if (c.loaded) return yearsLeft <= 1 ? _t('В пути · прибудет в конце года {0}', year) : _t('В пути · прибудет через {0}', yearsWord(yearsLeft));
  return yearsLeft <= 1 ? _t('Выедет и прибудет в конце года {0}', year) : _t('Выедет в конце года {0} · дорога {1}', year, yearsWord(yearsLeft));
};
function QueueRow({ i, year, onCancel, showTo }: { i: QueueItem; year: number; onCancel?: (id: number) => void; showTo?: boolean }) {
  const { c } = i;
  return (
    <div className={`wm-dq-row ${c.loaded ? 'going' : ''}`}>
      <span className="wm-dq-ico">{Object.keys(c.res).length > 0 && <CartIcon size={20} />}{Object.keys(c.troops).length > 0 && <SquadIcon size={20} />}</span>
      <div className="wm-dq-txt">
        <b>{showTo ? <>«{villageName(c.from)}» → «{villageName(c.to)}»</> : <>{_t('из «')}{villageName(c.from)}»</>}</b>
        <div className="wm-conv-sub">{loadText(c)}</div>
        <div className="wm-conv-sub">{statusOf(i, year)}</div>
      </div>
      {!c.loaded && onCancel && <button className="vm-cbtn dark sm" onClick={() => onCancel(c.id)} title={_t('Убрать поставку из очереди')}>{_t('Отменить')}</button>}
    </div>
  );
}

/** Панель «Поставки» на карте: очередь обозов и дружин — что, откуда и куда приедет в этом году, и что ещё в дороге. Отправлять можно сколько угодно, из разных градов. */
export function DeliveryQueue({ map, hide, onCancel }: { map: MapState; hide?: boolean; onCancel: (id: number) => void }) {
  const q = useMemo(() => deliveryQueue(map), [map]);
  /* свёрнута, пока пуста; когда в очереди появилась первая поставка — раскрывается сама (на широком экране), чтобы игрок увидел, что она встала в очередь */
  const [open, setOpen] = useState(() => q.length > 0 && typeof window !== 'undefined' && window.innerWidth > 1100);
  const prevN = useRef(q.length);
  useEffect(() => { if (prevN.current === 0 && q.length > 0 && window.innerWidth > 1100) setOpen(true); prevN.current = q.length; }, [q.length]);
  const year = yearOf(map.clock);
  const now = q.filter(i => i.thisYear), later = q.filter(i => !i.thisYear);
  /* приезжающее в этом году — по получателям, с итогом: «в град X приедет ...» */
  const dsts = Array.from(new Set(now.map(i => i.c.to)));
  const total = (list: QueueItem[]) => {
    const res: Partial<Record<Res, number>> = {}, troops: Record<string, number> = {};
    for (const { c } of list) { for (const r of RES_LIST) if (c.res[r.id]) res[r.id] = (res[r.id] ?? 0) + (c.res[r.id] ?? 0); for (const k in c.troops) troops[k] = (troops[k] ?? 0) + c.troops[k]; }
    return loadText({ res, troops });
  };
  return (
    <div data-ui className={`wm-ui wm-dq ${open ? 'open' : ''} ${hide ? 'hide' : ''}`}>
      <button className={`wm-dq-head ${q.length ? 'has' : ''}`} onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <span className="wm-dq-hico"><CartIcon size={22} /></span>
        <span className="wm-dq-title"><b>{_t('Поставки')}</b><i>{q.length ? _t('в очереди: {0} · приедет в этом году: {1}', q.length, now.length) : _t('очередь пуста')}</i></span>
        {q.length > 0 && <span className="wm-dq-count">{q.length}</span>}
        <ChevronDown size={18} className="wm-dq-chev" />
      </button>
      {open && (
        <div className="wm-dq-body" onWheel={e => e.stopPropagation()}>
          {q.length === 0 && <p className="wm-dq-empty">{_t('Здесь будет очередь поставок: что, откуда и куда приедет за год. Нажмите «Передача» и отправляйте обозы и дружины — хоть из нескольких градов сразу: все они уйдут в конце года.')}</p>}
          {now.length > 0 && (
            <>
              <h4>{_t('Приедет в течение года')} {year}</h4>
              {dsts.map(d => {
                const list = now.filter(i => i.c.to === d);
                return (
                  <section key={d} className="wm-dq-dst">
                    <header><span>{_t('В град «')}{villageName(d)}»</span><em>{total(list)}</em></header>
                    {list.map(i => <QueueRow key={i.c.id} i={i} year={year} onCancel={onCancel} />)}
                  </section>
                );
              })}
            </>
          )}
          {later.length > 0 && (
            <>
              <h4>{_t('Ещё в дороге')}</h4>
              <section className="wm-dq-dst">{later.map(i => <QueueRow key={i.c.id} i={i} year={year} onCancel={onCancel} showTo />)}</section>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Одно большое окно града: описание места, состояние, прогноз на год, обозы — и все действия (обоз, дружина, вход в град). */
export function VillageWindow({ sid, place, map, onClose, onTransfer, onEnter, refresh, travel }: {
  sid: Sid; place: Place; map: MapState; onClose: () => void; onTransfer: (tab: 'cart' | 'squad') => void; onEnter: () => void; refresh: () => void;
  /** в очереди есть поставки: перед входом они доедут — пройдёт год */
  travel?: boolean;
}) {
  const view = useMemo<VillageView | null>(() => viewVillage(sid, map), [sid, map]);
  const mine = map.convoys.filter(c => c.from === sid || c.to === sid);
  const canSend = !!view && neighbors(sid).some(n => !!readMeta(n));
  const army = view ? Object.entries(view.v.army).filter(([, n]) => n > 0) : [];
  const armyN = army.reduce((a, [, n]) => a + n, 0);
  const peopleN = view ? Object.values(view.giveTroops).reduce((a, n) => a + n, 0) : 0; // крестьяне и воины, которых можно отправить
  const meta = readMeta(sid);
  const s = seasonOf(map.clock);
  return (
    <div data-ui className="vm-modal-bg wm-modal-bg" onClick={onClose}>
      <div className="vm-modal wv" onClick={e => e.stopPropagation()}>
        <div className="wv-hero">
          <span className="wv-crest"><HornIcon size={34} /></span>
          <div className="wv-title">
            <span className="wv-kicker">{place.kicker}</span>
            <h2>{place.name}</h2>
          </div>
          <span className="wv-cal" title={_t('Календарь мира: идёт, пока вы играете в градах, и когда на карте проматывается год')}>{SEASON_ICON[s]}  {_t('Год')} {yearOf(map.clock)} · {SEASONS[s]}</span>
          <button className="vm-x" onClick={onClose} aria-label={_t('Закрыть')}>✕</button>
        </div>

        <div className="wv-body">
          <div className="wv-left">
            <p className="wv-lore">{place.text}</p>
            {view ? (
              <div className="wv-tiles">
                <div><span>{_t('Жителей')}</span><b>{view.v.pop}</b><i>{_t('жилья на')} {view.v.housing}</i></div>
                <div><span>{_t('Дружина')}</span><b>{armyN}</b><i>{army.length ? army.map(([k, n]) => `${unitName(k)} ×${n}`).join(', ') : _t('воинов нет')}</i></div>
                <div><span>{_t('Построек')}</span><b>{meta?.buildings ?? '—'}</b><i>{meta ? _t('земель: {0}', meta.zones) : ''}</i></div>
              </div>
            ) : <p className="wm-lead">{_t('Град ещё не основан.')}</p>}
            {view?.extinct && <div className="wm-warn strong" style={{ marginBottom: 8 }}>☠ {_t('Вся деревня сгинула. Чтобы восстановить её, пришлите крестьян из соседних деревень (кнопка «Отправить людей» в соседнем граде).')}</div>}
            {view?.doom && !view.extinct && <div className="wm-warn strong" style={{ marginBottom: 8 }}>🌾 {_t('Беда: без помощи соседей все жители умрут от голода раньше, чем град оправится. Отправьте сюда обоз с едой!')}</div>}
            {place.hint && <div className="wv-hint">{place.hint}</div>}
            {mine.length > 0 && <>
              <h3 className="wm-h3">{_t('Обозы и дружины в пути')}</h3>
              {mine.map(c => <ConvoyRow key={c.id} clock={map.clock} c={c} onCancel={() => { cancelConvoy(c.id); refresh(); }} />)}
            </>}
            {!canSend && <p className="wm-namehint">{_t('Обоз и людей отправлять пока некуда: соседний град ещё не основан.')}</p>}
          </div>

          <div className="wv-right">
            <h3 className="wm-h3" style={{ marginTop: 0 }}>{_t('Что будет за год')}</h3>
            <p className="wm-namehint" style={{ marginTop: 0 }}>{_t('Так вы оставили град. Запасы и люди меняются, пока вы играете в другом граде и когда на карте проматывается год — на ту же цифру в таблице ниже.')}</p>
            {view && <ForecastTable f={view.forecast} stock={view.v.res} compact />}
          </div>
        </div>

        <div className="wv-foot">
          <button className="vm-cbtn dark wv-act" disabled={!canSend} onClick={() => onTransfer('cart')} title={_t('Отправить припасы в другой град — выедут в конце года')}><CartIcon size={24} />  {_t('Отправить обоз')}</button>
          <button className="vm-cbtn dark wv-act" disabled={!canSend || !peopleN} onClick={() => onTransfer('squad')} title={_t('Отправить крестьян и воинов в другой град — выступят в конце года')}><SquadIcon size={24} />  {_t('Отправить людей')}</button>
          <span className="wv-grow" />
          {travel && <span className="wv-travel" title={_t('В очереди есть поставки: сначала они доедут — пройдёт год, все грады проживут его, обозы придут, и только потом вы войдёте')}>{_t('📦 Сначала доедут поставки: пройдёт год')}</span>}
          <button className="vm-cbtn wm-ok wv-enter" onClick={onEnter}>{place.action ?? _t('Войти в град')}</button>
        </div>
      </div>
    </div>
  );
}

/* ---------- передача ресурсов и воинов между градами ---------- */
const linksOf = (s: Sid) => neighbors(s).filter(n => !!readMeta(n));
export const canTransfer = (): boolean => activeVillages().some(v => linksOf(v).length > 0);

/** Одно окно передачи: «Обоз» (ресурсы) и «Дружина» (воины) отправляются вместе, одним приказом. Откуда/куда можно поменять местами.
 *  Больше, чем есть в отправляющем граде (за вычетом уже запланированного), и больше, чем поместится в принимающем, выбрать нельзя:
 *  ползунки и числа ограничены, а кнопка «Отправить» гаснет, если что-то не сходится. Окно можно открывать снова и снова —
 *  поставок в очереди может быть сколько угодно, из любых градов (см. DeliveryQueue). */
export function TransferDialog({ from: from0, to: to0, tab: tab0, onClose, onDone }: { from: Sid; to?: Sid; tab?: 'cart' | 'squad'; onClose: () => void; onDone: () => void }) {
  const map = useMemo(() => readMap(), []);
  const [from, setFrom] = useState<Sid>(from0);
  const [to, setTo] = useState<Sid>(to0 ?? linksOf(from0)[0]);
  const [tab, setTab] = useState<'cart' | 'squad'>(tab0 ?? 'cart');
  const [res, setRes] = useState<Partial<Record<Res, number>>>({});
  const [troops, setTroops] = useState<Record<string, number>>({});
  const [err, setErr] = useState('');
  const a = useMemo(() => viewVillage(from, map), [from, map]);
  const b = useMemo(() => (to ? viewVillage(to, map) : null), [to, map]);
  const lim = useMemo(() => (to ? sendLimits(from, to, map) : null), [from, to, map]);
  if (!a || !b || !lim) return null;
  /* что реально уйдёт: выбранное, но не больше предела (предел мог сузиться, если игрок сменил «куда») */
  const effRes: Partial<Record<Res, number>> = {};
  for (const r of RES_LIST) { const n = Math.min(Math.max(0, Math.floor(res[r.id] ?? 0)), lim.res[r.id]); if (n > 0) effRes[r.id] = n; }
  const effTroops: Record<string, number> = {};
  let left = lim.people;
  for (const k of Object.keys(lim.troops)) { const n = Math.min(Math.max(0, Math.floor(troops[k] ?? 0)), lim.troops[k], left); if (n > 0) { effTroops[k] = n; left -= n; } }
  const nRes = RES_LIST.reduce((x, r) => x + (effRes[r.id] ?? 0), 0);
  const nTroops = Object.values(effTroops).reduce((x, y) => x + y, 0);
  const years = Math.max(1, (findPath(from, to)?.length ?? 2) - 1);
  const canSwap = linksOf(to).includes(from);
  const swap = () => { if (!canSwap) return; setFrom(to); setTo(from); setRes({}); setTroops({}); setErr(''); };
  const send = () => {
    const r = planConvoy({ from, to, res: effRes, troops: effTroops });
    if (!r.ok) { setErr(r.error); return; }
    onDone();
  };
  const targets = linksOf(from);
  const queue = deliveryQueue(map);
  const year = yearOf(map.clock);
  return (
    <Shell title={_t('Передача между градами')} onClose={onClose} width={680}
      foot={<div className="wm-foot-row"><button className="vm-cbtn dark" onClick={onClose}>{_t('Отмена')}</button><button className="vm-cbtn wm-ok wv-act" disabled={!nRes && !nTroops} onClick={send}>{nTroops && !nRes ? <SquadIcon size={22} /> : <CartIcon size={22} />}  {_t('Отправить')}{nRes ? _t(' · ресурсов {0}', nRes) : ''}{nTroops ? _t(' · людей {0}', nTroops) : ''}</button></div>}>
      <div className="wm-send-route">
        <div className="wm-xroute-end"><span>{_t('Откуда')}</span><b>«{a.name}»</b></div>
        <button className="wm-swap" onClick={swap} disabled={!canSwap} title={_t('Поменять направление')} aria-label={_t('Поменять направление')}><ArrowLeftRight size={20} /></button>
        <div className="wm-xroute-end">
          <span>{_t('Куда')}</span>
          {targets.length > 1 ? <select className="wm-input" value={to} onChange={e => { setTo(e.target.value as Sid); setErr(''); }}>{targets.map(t => <option key={t} value={t}>{villageName(t)}</option>)}</select> : <b>«{b.name}»</b>}
        </div>
      </div>
      <p className="wm-namehint" style={{ marginTop: 8 }}>{_t('Ничего не уходит сразу: обоз и дружина выступят, когда пройдёт год («Конец года»). Дорога —')} {yearsWord(years)}{_t('. Поставок можно отправить сколько угодно, из разных градов — они встанут в очередь.')}</p>

      <div className="wm-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'cart'} className={`wm-tab ${tab === 'cart' ? 'on' : ''}`} onClick={() => setTab('cart')}><CartIcon size={22} />  {_t('Обоз')}{nRes > 0 && <em>{nRes}</em>}</button>
        <button role="tab" aria-selected={tab === 'squad'} className={`wm-tab ${tab === 'squad' ? 'on' : ''}`} onClick={() => setTab('squad')}><SquadIcon size={22} />  {_t('Люди и дружина')}{nTroops > 0 && <em>{nTroops}</em>}</button>
      </div>

      {tab === 'cart' ? (
        <div className="wm-sendgrid">
          {RES_LIST.filter(r => a.give[r.id] > 0).map(r => {
            const max = lim.res[r.id], v = effRes[r.id] ?? 0, noRoom = b.room[r.id] < a.give[r.id];
            const set = (n: number) => { setRes({ ...res, [r.id]: Math.max(0, Math.min(max, Math.floor(n || 0))) }); setErr(''); };
            return (
              <div key={r.id} className="wm-sendrow">
                <span className="wm-sr-name"><i style={{ background: r.color }} />{r.name}</span>
                <input type="range" min={0} max={max} step={max > 300 ? 10 : max > 60 ? 5 : 1} value={v} disabled={max <= 0} onChange={e => set(+e.target.value)} />
                <input className="wm-num" type="number" min={0} max={max} value={v} disabled={max <= 0} onChange={e => set(+e.target.value)} />
                <span className={`wm-sr-av ${noRoom ? 'lim' : ''}`}>
                  {_t('в наличии')} {a.give[r.id]}{a.give[r.id] !== a.v.res[r.id] ? _t(' (ещё {0} уже в очереди)', Math.floor(a.v.res[r.id]) - a.give[r.id]) : ''} · «{b.name}{_t('» примет не больше')} {b.room[r.id]}{noRoom ? _t(' — места не хватает') : ''}
                </span>
              </div>
            );
          })}
          {RES_LIST.every(r => a.give[r.id] <= 0) && <p className="wm-namehint">{_t('В «')}{a.name}{_t('» нечего отправлять: всё на складе уже занято другими поставками или склад пуст.')}</p>}
        </div>
      ) : (
        <div className="wm-sendgrid">
          {Object.entries(a.giveTroops).filter(([, n]) => n > 0).map(([k, n]) => {
            const v = effTroops[k] ?? 0, others = nTroops - v, max = Math.min(n, Math.max(0, lim.people - others));
            const set = (x: number) => { setTroops({ ...troops, [k]: Math.max(0, Math.min(max, Math.floor(x || 0))) }); setErr(''); };
            return (
              <div key={k} className="wm-sendrow">
                <span className="wm-sr-name"><i style={{ background: k === 'villager' ? '#7fae5a' : '#b8372d' }} />{UDEFS[k]?.name ?? k}</span>
                <input type="range" min={0} max={max} step={1} value={v} disabled={max <= 0} onChange={e => set(+e.target.value)} />
                <input className="wm-num" type="number" min={0} max={max} value={v} disabled={max <= 0} onChange={e => set(+e.target.value)} />
                <span className="wm-sr-av">{_t('в наличии')} {n}</span>
              </div>
            );
          })}
          {Object.values(a.giveTroops).every(n => n <= 0) && <p className="wm-namehint">{_t('В «')}{a.name}{_t('» нет людей, которых можно отправить.')}</p>}
          <p className={`wm-namehint ${lim.people <= 0 ? 'lim' : ''}`}>{_t('Свободного жилья в «')}{b.name}»: {lim.people}{lim.people <= 0 ? _t(' — расселить людей негде') : ''}.</p>
        </div>
      )}
      {err && <div className="wm-warn strong">⛔ {err}</div>}

      {queue.length > 0 && (
        <div className="wm-dq-inline">
          <h3 className="wm-h3">{_t('Уже в очереди поставок (')}{queue.length})</h3>
          {queue.map(i => <QueueRow key={i.c.id} i={i} year={year} showTo />)}
        </div>
      )}
    </Shell>
  );
}

/** Плашка режима передачи на карте: подсказывает шаг и позволяет выйти */
export function TransferBanner({ step, from, note, onCancel }: { step: 'from' | 'to'; from?: Sid; note?: string; onCancel: () => void }) {
  return (
    <div data-ui className="wm-ui wm-xbanner" role="status">
      <span className="wm-xb-ico"><CartIcon size={26} /><SquadIcon size={26} /></span>
      <div className="wm-xb-txt">
        <b>{_t('Передача между градами · шаг')} {step === 'from' ? 1 : 2}  {_t('из 2')}</b>
        <span>{step === 'from' ? _t('Нажмите на град на карте, ОТКУДА отправить припасы, крестьян и воинов.') : _t('Теперь выберите град назначения — отсюда: «{0}». Доступные подсвечены.', villageName(from!))}</span>
        {note && <em>{note}</em>}
      </div>
      <button className="vm-cbtn dark sm" onClick={onCancel}>{_t('Отмена')} <kbd>Esc</kbd></button>
    </div>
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

/** Хронология деревни за период, когда в нём был обоз: что тратили ДО поставки → поставка → что тратили ПОСЛЕ неё */
const whenText = (t: number) => `${SEASONS[seasonOf(t - 1)]} · ${_t('год')} ${yearOf(t - 1)}`;
function Timeline({ segs }: { segs: VillageSeg[] }) {
  const list = segs.filter(x => x.kind !== 'life' || x.to - x.from >= 1);
  const lifeTotal = list.filter(x => x.kind === 'life').length;
  return (
    <div className="wm-timeline">
      {list.map((sg, i) => {
        if (sg.kind !== 'life') {
          const arrive = sg.kind === 'arrive', stuff = [resText(sg.res ?? {}), troopsText(sg.troops ?? {})].filter(Boolean).join(' · ') || '—';
          return (
            <div key={i} className={`wm-seg-ev ${arrive ? 'in' : 'out'}`}>
              <span><CartIcon size={20} /></span>
              <div>
                <b>{arrive ? _t('Прибыл обоз из «{0}»', villageName(sg.other!)) : _t('Ушёл обоз в «{0}»', villageName(sg.other!))}</b> · {whenText(sg.to)}
                <div className={arrive ? 'up' : 'down'}>{arrive ? '+' : '−'} {stuff}</div>
                {sg.note && <div className="wm-warn">{sg.note}</div>}
              </div>
            </div>
          );
        }
        const rows = RES_LIST.filter(r => Math.round(sg.before.res[r.id]) !== Math.round(sg.after.res[r.id]) || sg.gain[r.id] > 0.5 || sg.spend[r.id] > 0.5);
        const hasEv = lifeTotal > 1;
        const prevEv = i > 0 && list[i - 1].kind === 'arrive', nextEv = i < list.length - 1 && list[i + 1].kind === 'arrive';
        return (
          <div key={i} className="wm-seg-life">
            <div className="wm-seg-hd">
              {hasEv && prevEv ? _t('После поставки') : hasEv && nextEv ? _t('До поставки: расход без привезённого груза') : _t('Жизнь града')} <em>· {fmtSpan((sg.to - sg.from) / YEAR_LEN).replace('≈ ', '')}</em>
              <i>{whenText(sg.from + 1)} → {whenText(sg.to)}</i>
            </div>
            {rows.length === 0 ? <div className="wm-conv-sub">{_t('Запасы не менялись.')}</div> : (
              <div className="wm-reptable wm-reptable-seg">
                <div className="hd">{_t('Ресурс')}</div><div className="hd r">{_t('Было')}</div><div className="hd r">{_t('Приход')}</div><div className="hd r">{_t('Расход')}</div><div className="hd r">{_t('Стало')}</div>
                {rows.map(r => (
                  <div key={r.id} className="contents">
                    <div><i className="dot" style={{ background: resColor(r.id) }} />{resName(r.id)}</div>
                    <div className="r">{Math.round(sg.before.res[r.id])}</div>
                    <div className="r up">+{Math.round(sg.gain[r.id])}</div>
                    <div className="r down">−{Math.round(sg.spend[r.id])}</div>
                    <div className="r strong">{Math.round(sg.after.res[r.id])}</div>
                  </div>
                ))}
              </div>
            )}
            {(sg.births > 0 || sg.deaths > 0) && <div className="wm-conv-sub">{sg.births > 0 ? _t('Родилось: {0}. ', sg.births) : ''}{sg.deaths > 0 ? _t('Умерло: {0}.', sg.deaths) : ''}</div>}
          </div>
        );
      })}
    </div>
  );
}

export function ReportModal({ report, onClose, nextLabel }: { report: WorldReport; onClose: () => void; nextLabel?: string }) {
  const away = report.kind === 'away';
  const y0 = yearOf(report.fromClock), y1 = yearOf(report.toClock - 1);
  const title = away ? _t('Пока вас не было: {0}', fmtSpan(report.years).replace('≈ ', '')) : _t('Прошёл год: {0} → {1}', y0, yearOf(report.toClock));
  return (
    <Shell title={title} onClose={onClose} width={820} foot={<div className="wm-foot-row"><button className="vm-cbtn wm-ok" onClick={onClose}>{nextLabel ?? _t('Дальше')}</button></div>}>
      {away && <p className="wm-namehint" style={{ marginTop: 0 }}>{_t('Прошли годы')} {y0 === y1 ? y0 : `${y0}–${y1}`}{_t('. Другие грады жили сами по себе — вот что в них изменилось.')}</p>}
      {report.moves.length > 0 && (
        <div className="wm-moves">
          {report.moves.map(m => (
            <div key={m.id} className="wm-move">
              <span className="wm-move-ico">{Object.keys(m.res).length > 0 && <CartIcon size={22} />}{Object.keys(m.troops).length > 0 && <SquadIcon size={22} />}</span>
              <div><b>{villageName(m.hopFrom)} → {villageName(m.hopTo)}</b>{!m.arrived && <i>  {_t('(в пути до «')}{villageName(m.to)}»)</i>}
                <div className="wm-conv-sub">{[resText(m.res), troopsText(m.troops)].filter(Boolean).join(' · ')}{m.arrived ? (m.at !== undefined ? _t(' — доставлено · {0} года {1}', SEASONS[seasonOf(m.at - 1)], yearOf(m.at - 1)) : _t(' — доставлено')) : ''}</div>
                {m.note && <div className="wm-warn">{m.note}</div>}</div>
            </div>
          ))}
        </div>
      )}
      {report.villages.map(v => {
        const rows = RES_LIST.filter(r => Math.round(v.before.res[r.id]) !== Math.round(v.after.res[r.id]) || v.gain[r.id] > 0.5 || v.spend[r.id] > 0.5);
        return (
          <div key={v.sid} className="wm-rep-vil">
            <h3 className="wm-h3">{_t('Град «')}{villageName(v.sid)}»</h3>
            <div className="wm-vgrid">
              <div><span>{_t('Жителей')}</span><Num vals={[v.before.pop, v.mid.pop, v.after.pop]} /> <i className={v.after.pop - v.before.pop >= 0 ? 'up' : 'down'}>{signed(v.after.pop - v.before.pop)}</i></div>
              <div><span>{_t('Воинов')}</span><Num vals={[v.before.army, v.mid.army, v.after.army]} /> <i className={v.after.army - v.before.army >= 0 ? 'up' : 'down'}>{signed(v.after.army - v.before.army)}</i></div>
            </div>
            {v.segs ? <Timeline segs={v.segs} /> : (
            <div className="wm-reptable">
              <div className="hd">{_t('Ресурс')}</div><div className="hd r">{_t('Было')}</div><div className="hd r">{_t('Привезли / увезли')}</div><div className="hd r">{_t('Приход')}</div><div className="hd r">{_t('Расход')}</div><div className="hd r">{_t('Стало')}</div>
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
            </div>)}
            {v.segs && (
              <div className="wm-seg-total">
                <b>{_t('Итого за время:')}</b>{' '}
                {rows.map(r => <span key={r.id}><i className="dot" style={{ background: resColor(r.id) }} />{resName(r.id)} {Math.round(v.before.res[r.id])} → <b>{Math.round(v.after.res[r.id])}</b></span>)}
              </div>
            )}
            {v.notes.map((n, i) => <div key={i} className="wm-warn">⚠ {n}</div>)}
          </div>
        );
      })}
      {!report.villages.length && <p className="wm-lead">{_t('Пока в землях Велеса нет градов, которые можно считать.')}</p>}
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
