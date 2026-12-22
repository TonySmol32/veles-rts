import { useEffect, useState, type ReactNode } from 'react';
import type { Game } from '../game/game';
import { Bar, CostRow, ModalShell, Portrait, fmtTime } from './common';
import {
  BRIBES, FUR_GIFTS, LESHY_HONEY, LESHY_SPIRIT, PRINCE_NAME, RETINUE, appeaseLeshy, banditsGone, banditsKnown, bribeBandits, giftFur, giftLeshyHoney,
  giftLeshySpirit, leshyKnown, princeTier, requestRetinue, retinueBlock, retinuePrice, talkLeshy, truceLeft,
} from '../game/diplomacy';
import { Handshake } from 'lucide-react';
import { MAPCFG, RES_LIST, type Res } from '../game/defs';
import { writeMap, type Sid } from '../game/mapState';
import { convoysOf, dispatchWagon, fmtLeft, loadText, nowClock, resLabel, tradePartners, tradeView, wagonLeft } from '../game/trade';
import { villageName } from '../game/worldSim';
import { _t } from '../i18n';

function Card({ portrait, title, sub, badge, badgeColor, children }: { portrait: ReactNode; title: string; sub: string; badge: string; badgeColor: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-3">
      <div className="flex gap-3">
        <div className="shrink-0">{portrait}</div>
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline gap-2 flex-wrap"><div className="font-title text-xl text-amber-200 leading-none">{title}</div><span className="text-[11px] px-2 py-0.5 rounded-full font-bold" style={{ background: `${badgeColor}22`, color: badgeColor, border: `1px solid ${badgeColor}66` }}>{badge}</span></div>
          <div className="text-xs text-slate-300 mt-1 leading-snug">{sub}</div>
        </div>
      </div>
      <div className="mt-3 space-y-2">{children}</div>
    </div>
  );
}
function Act({ title, desc, cost, g, onClick, disabled, note, gold }: { title: string; desc: string; cost?: Parameters<typeof CostRow>[0]['cost']; g: Game; onClick: () => void; disabled?: boolean; note?: string | null; gold?: boolean }) {
  return (
    <button className={`btn !justify-between !items-start text-left w-full !py-1.5 ${gold ? 'gold' : ''} ${disabled ? 'off' : ''}`} onClick={onClick}>
      <span className="min-w-0"><b className="text-[13px]">{title}</b><span className={`block text-[11px] font-normal leading-snug ${gold ? 'text-black/70' : 'text-slate-300'}`}>{desc}</span>{note && <span className="block text-[10px] font-normal text-red-300">{note}</span>}</span>
      {cost && <span className="shrink-0 ml-2"><CostRow cost={cost} g={g} /></span>}
    </button>
  );
}
const Sect = ({ children }: { children: ReactNode }) => <div className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">{children}</div>;

function Prince({ g }: { g: Game }) {
  const t = princeTier(g.princeRel);
  return (
    <Card portrait={<Portrait kind="bogatyr" size={76} gold />} title={PRINCE_NAME} sub={t.text} badge={t.name} badgeColor={t.color}>
      <div><div className="flex justify-between text-[11px] text-slate-400 mb-0.5"><span>{_t('Расположение князя')}</span><b style={{ color: t.color }}>{Math.round(g.princeRel)}/100</b></div><Bar v={g.princeRel / 100} color={t.color} h={9} /></div>
      <Sect>{_t('Поднести дар')}</Sect>
      <div className="grid grid-cols-2 gap-1.5">
        {FUR_GIFTS.map((o, i) => <Act key={i} g={g} title={_t('Меха × {0}', o.n)} desc={_t('Расположение +{0}', o.rel)} cost={{ fur: o.n }} disabled={g.res.fur < o.n} onClick={() => { giftFur(g, i); g.emit(); }} />)}
      </div>
      <Sect>{_t('Попросить дружину за серебро')} {g.princeRel >= 70 && <span className="text-emerald-300 normal-case">{_t('· скидка 20%')}</span>}</Sect>
      <div className="space-y-1.5">
        {RETINUE.map(r => { const err = retinueBlock(g, r); return <Act key={r.id} g={g} title={r.name} desc={_t('{0} · просьба снижает расположение на {1}', r.desc, r.relCost)} cost={{ silver: retinuePrice(g, r) }} disabled={!!err} note={err} onClick={() => { requestRetinue(g, r); g.emit(); }} />; })}
      </div>
    </Card>
  );
}

function Leshy({ g }: { g: Game }) {
  const st = g.flags.leshy as string;
  const label: Record<string, [string, string]> = { unmet: [_t('Не знакомы'), '#b8c0cc'], friendly: [_t('Договор заключён'), '#7ee08a'], wary: [_t('Недоволен'), '#ffb36a'], hostile: [_t('Враждебен'), '#ff7a6a'], dead: [_t('Пал'), '#8a8f98'] };
  const [badge, color] = label[st] ?? label.unmet;
  const sub = ({
    unmet: _t('Хозяин древней чащи ещё не говорил с вами. Подойдите к нему или заговорите отсюда.'),
    friendly: _t('Хозяин Рощи доволен и принимает дары. Мёд ускоряет рост деревьев, духовная сила — плодородие.'),
    wary: _t('Хозяин Рощи терпит вас, но лесорубам в чаще лучше не показываться. Умилостивьте его мёдом или заключите договор.'),
    hostile: _t('Хозяин Рощи разъярён и бьёт всех на своей земле. Можно успокоить его силой духа.'),
    dead: _t('Хозяина леса больше нет. Лес помнит это, но дары принимать некому.'),
  } as any)[st];
  const woodLeft = g.woodBoostUntil - g.time, fertLeft = g.fertileUntil - g.time;
  return (
    <Card portrait={<Portrait kind="leshy" size={76} />} title={_t('Хозяин Рощи')} sub={sub} badge={badge} badgeColor={color}>
      {st === 'unmet' && <Act g={g} gold title={_t('Заговорить с Хозяином Рощи')} desc={_t('Выслушать его условия и принять решение.')} onClick={() => { talkLeshy(g); g.emit(); }} />}
      {st === 'wary' && (<>
        <Act g={g} gold title={_t('Умилостивить мёдом')} desc={_t('Хозяин Рощи заключит договор: +25% дерева в чаще, лес снова добр к вам.')} cost={{ honey: 8 }} disabled={g.res.honey < 8} onClick={() => { appeaseLeshy(g); g.emit(); }} />
        <Act g={g} title={_t('Начать переговоры')} desc={_t('Выслушать условия договора ещё раз.')} onClick={() => { talkLeshy(g); g.emit(); }} />
      </>)}
      {st === 'hostile' && <Act g={g} gold title={_t('Успокоить силой духа')} desc={_t('Хозяин Рощи перестанет нападать (станет «недоволен»).')} cost={{ spirit: 30 }} disabled={g.res.spirit < 30} onClick={() => { appeaseLeshy(g); g.emit(); }} />}
      {st === 'friendly' && (<>
        <Sect>{_t('Дар мёда — рост дерева')}</Sect>
        <div className="grid grid-cols-2 gap-1.5">{LESHY_HONEY.map(o => <Act key={o.id} g={g} title={o.name} desc={o.desc} cost={o.cost} disabled={!g.canAfford(o.cost)} onClick={() => { giftLeshyHoney(g, o); g.emit(); }} />)}</div>
        {woodLeft > 0 && <div className="text-[11px] text-emerald-300">{_t('🌲 Лесной дар действует: +')}{Math.round((g.woodBoostMul - 1) * 100)}{_t('% дерева ещё')} {fmtTime(woodLeft)}</div>}
        <Sect>{_t('Дар духа — плодородие почвы')}</Sect>
        <div className="grid grid-cols-2 gap-1.5">{LESHY_SPIRIT.map(o => <Act key={o.id} g={g} title={o.name} desc={o.desc} cost={o.cost} disabled={!g.canAfford(o.cost)} onClick={() => { giftLeshySpirit(g, o); g.emit(); }} />)}</div>
        {fertLeft > 0 && <div className="text-[11px] text-emerald-300">{_t('🌾 Благословение полей: +')}{Math.round((g.fertileMul - 1) * 100)}{_t('% еды с ферм ещё')} {fmtTime(fertLeft)}</div>}
      </>)}
    </Card>
  );
}

function Bandits({ g }: { g: Game }) {
  const gone = banditsGone(g), left = truceLeft(g);
  const badge = gone ? _t('Разбиты') : left > 0 ? _t('Откуп · {0}', fmtTime(left)) : _t('Враждебны');
  const color = gone ? '#8a8f98' : left > 0 ? '#9fe08a' : '#ff7a6a';
  const sub = gone ? _t('Шайка Кудеяра разбита или лагерь взят — откупаться больше не от кого.') :
    left > 0 ? _t('Атаман принял серебро. Пока откуп действует, налётов не будет, а идущая шайка вернётся в лагерь.') :
      _t('Атаман Кудеяр промышляет на тропах. За серебро он придержит своих людей — но лишь на время.');
  return (
    <Card portrait={<Portrait kind="ataman" size={76} />} title={_t('Атаман Кудеяр')} sub={sub} badge={badge} badgeColor={color}>
      {!gone && (<>
        <Sect>{_t('Откупиться серебром')}</Sect>
        <div className="grid grid-cols-2 gap-1.5">{BRIBES.map(b => <Act key={b.id} g={g} title={b.name} desc={b.desc} cost={{ silver: b.silver }} disabled={g.res.silver < b.silver} onClick={() => { bribeBandits(g, b); g.emit(); }} />)}</div>
        {left > 0 && <Bar v={left / 900} color="#9fe08a" h={9} label={_t('Откуп действует ещё {0}', fmtTime(left))} />}
        <div className="text-[10px] text-slate-500 leading-snug">{_t('Откуп откладывает и сюжетный набег, и мелкие налёты. Когда он закончится, шайка вернётся — разбить её окончательно можно только силой.')}</div>
      </>)}
    </Card>
  );
}

/* ---------- соседний град: обоз с ресурсами ---------- */
function Neighbor({ g, sid, bump }: { g: Game; sid: Sid; bump: () => void }) {
  const [mode, setMode] = useState<'send' | 'ask'>('send');
  const [res, setRes] = useState<Res>('stone');
  const [amount, setAmount] = useState(0);
  const [err, setErr] = useState('');
  const v = tradeView(g, sid); if (!v) return null;
  const busy = wagonLeft(g), now = nowClock(g);
  const cap = (r: Res) => (mode === 'send' ? Math.min(v.canGive[r], v.theirRoom[r]) : Math.min(v.canAsk[r], v.myRoom[r]));
  const max = cap(res), n = Math.max(0, Math.min(max, Math.floor(amount || 0)));
  const mine = convoysOf(g);
  const go = () => {
    if (busy > 0) { setErr(_t('Обоз ещё не вернулся: ждать ещё {0}.', fmtLeft(busy))); return; }
    const r = dispatchWagon(g, sid, mode, res, n);
    if (!r.ok) { setErr(r.error); return; }
    setErr(''); setAmount(0); bump();
  };
  const badge = busy > 0 ? _t('Обоз в пути · ещё {0}', fmtLeft(busy)) : _t('Обоз свободен');
  return (
    <Card portrait={<Portrait kind="villager" prof="free" size={76} />} title={v.name} sub={_t('Соседний град. Обоз идёт до него год, и за год у вас один обоз: отправленный или полученный.')} badge={badge} badgeColor={busy > 0 ? '#ffb36a' : '#9fe08a'}>
      <div className="grid grid-cols-2 gap-1.5">
        <button className={`btn ${mode === 'send' ? 'gold' : ''}`} onClick={() => { setMode('send'); setErr(''); }}>{_t('Отправить им')}</button>
        <button className={`btn ${mode === 'ask' ? 'gold' : ''}`} onClick={() => { setMode('ask'); setErr(''); }}>{_t('Попросить у них')}</button>
      </div>
      <Sect>{mode === 'send' ? _t('Что отправить') : _t('Что попросить')}</Sect>
      <div className="rounded-lg border border-white/10 overflow-hidden text-[12px]">
        <div className="grid grid-cols-[1fr_64px_64px] gap-2 px-2 py-1 bg-white/5 text-[10px] uppercase tracking-wider text-slate-400 font-bold"><span>{_t('Ресурс')}</span><span className="text-right">{_t('У нас')}</span><span className="text-right">{_t('У них')}</span></div>
        {RES_LIST.map(r => {
          const m = cap(r.id), on = res === r.id;
          return (
            <button key={r.id} className={`grid grid-cols-[1fr_64px_64px] gap-2 px-2 py-1 w-full text-left border-t border-white/5 ${on ? 'bg-amber-300/15' : 'hover:bg-white/5'} ${m <= 0 && !on ? 'opacity-45' : ''}`}
              onClick={() => { setRes(r.id); setAmount(0); setErr(''); }}>
              <span className="flex items-center gap-1.5"><i className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: r.color }} />{r.name}{m > 0 && <em className="not-italic text-[10px] text-emerald-300/80">{_t('можно: {0}', m)}</em>}</span>
              <b className="text-right tabular-nums">{Math.floor(g.res[r.id])}</b><b className="text-right tabular-nums">{v.theirs[r.id]}</b>
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-2">
        <span className="text-[12px] text-slate-300 shrink-0">{resLabel(res)}:</span>
        <input type="range" className="flex-1" min={0} max={max} step={max > 300 ? 10 : max > 60 ? 5 : 1} value={n} disabled={max <= 0} onChange={e => { setAmount(+e.target.value); setErr(''); }} />
        <input type="number" className="w-20 rounded bg-black/40 border border-white/15 px-2 py-1 text-right text-[13px]" min={0} max={max} value={n} disabled={max <= 0} onChange={e => { setAmount(Math.max(0, Math.min(max, Math.floor(+e.target.value || 0)))); setErr(''); }} />
      </div>
      <div className="text-[10px] text-slate-400 leading-snug">
        {mode === 'send'
          ? _t('Можно отправить не больше {0}: у нас — {1}, «{2}» вместит — {3}.', max, v.canGive[res], v.name, v.theirRoom[res])
          : _t('Можно попросить не больше {0}: у них — {1}, наш склад вместит — {2}.', max, v.canAsk[res], v.myRoom[res])}
      </div>
      <Act g={g} gold title={mode === 'send' ? _t('Отправить обоз') : _t('Отправить обоз за грузом')} desc={busy > 0 ? _t('Обоз ещё не вернулся: ждать ещё {0}.', fmtLeft(busy)) : n > 0 ? `${resLabel(res)} × ${n} · ${_t('в пути год')}` : _t('Выберите ресурс и количество.')} disabled={busy > 0 || n <= 0} note={err} onClick={go} />
      {mine.length > 0 && (<>
        <Sect>{_t('Обозы в пути')}</Sect>
        <div className="space-y-1">
          {mine.map(c => {
            const left = c.eta !== undefined ? c.eta - now : undefined, out = c.from === g.sid;
            return (
              <div key={c.id} className="rounded-lg bg-black/25 border border-white/10 px-2 py-1 text-[11px] leading-snug">
                <b>{out ? _t('Мы → «{0}»', villageName(c.to)) : _t('«{0}» → нам', villageName(c.from))}</b> · {loadText(c.res) || '—'}
                <span className="block text-slate-400">{!c.loaded ? _t('Выедет в конце года') : left !== undefined && left > 0 ? _t('Прибудет через {0}', fmtLeft(left)) : out ? _t('Доставлен') : _t('Доехал')}</span>
              </div>
            );
          })}
        </div>
      </>)}
    </Card>
  );
}

export function DiplomacyModal({ g, onClose }: { g: Game; onClose: () => void }) {
  const [, setTick] = useState(0);
  const bump = () => { setTick(x => x + 1); g.emit(); };
  const sandbox = !!MAPCFG.sandbox;
  // игрок открыл вкладку — подсветка на кнопке гаснет
  useEffect(() => { if (g.dipNew) { writeMap({ dipSeen: true }); g.dipNew = false; g.emit(); } }, [g]);
  const les = leshyKnown(g), ban = banditsKnown(g), partners = sandbox ? [] : tradePartners(g);
  const cards = (sandbox ? 1 : 0) + partners.length + (les ? 1 : 0) + (ban ? 1 : 0);
  return (
    <ModalShell onClose={onClose} width={cards > 2 ? 1000 : 640} icon={<Handshake size={22} className="text-amber-200" />} title={_t('Дипломатия')}
      footer={<div className="text-[11px] text-slate-400">{sandbox ? <>{_t('Новые стороны появятся здесь, когда вы встретите их на карте.')}{!les && _t(' Хозяин древней чащи — где-то на востоке.')}{!ban && _t(' Разбойники — в лагере на северо-востоке.')}</> : _t('Новые стороны появятся здесь по ходу истории. Обоз идёт год; если выйдете на карту мира, он будет в списке «Поставки».')}</div>}>
      <div className={`grid gap-3 ${cards >= 3 ? 'grid-cols-3' : cards === 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {sandbox && <Prince g={g} />}
        {partners.map(sid => <Neighbor key={sid} g={g} sid={sid} bump={bump} />)}
        {les && <Leshy g={g} />}
        {ban && <Bandits g={g} />}
        {cards === 0 && <div className="text-sm text-slate-300">{_t('Соседний град ещё не основан: отправлять обоз пока некому.')}</div>}
      </div>
    </ModalShell>
  );
}
