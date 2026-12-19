import type { ReactNode } from 'react';
import type { Game } from '../game/game';
import { Bar, CostRow, ModalShell, Portrait, fmtTime } from './common';
import {
  BRIBES, FUR_GIFTS, LESHY_HONEY, LESHY_SPIRIT, PRINCE_NAME, RETINUE, appeaseLeshy, banditsGone, banditsKnown, bribeBandits, giftFur, giftLeshyHoney,
  giftLeshySpirit, leshyKnown, princeTier, requestRetinue, retinueBlock, retinuePrice, talkLeshy, truceLeft,
} from '../game/diplomacy';
import { Handshake } from 'lucide-react';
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

export function DiplomacyModal({ g, onClose }: { g: Game; onClose: () => void }) {
  const les = leshyKnown(g), ban = banditsKnown(g);
  return (
    <ModalShell onClose={onClose} width={1000} icon={<Handshake size={22} className="text-amber-200" />} title={_t('Дипломатия')}
      footer={<div className="text-[11px] text-slate-400">{_t('Новые стороны появятся здесь, когда вы встретите их на карте.')}{!les && _t(' Хозяин древней чащи — где-то на востоке.')}{!ban && _t(' Разбойники — в лагере на северо-востоке.')}</div>}>
      <div className={`grid gap-3 ${les && ban ? 'grid-cols-3' : les || ban ? 'grid-cols-2' : 'grid-cols-1'}`}>
        <Prince g={g} />
        {les && <Leshy g={g} />}
        {ban && <Bandits g={g} />}
      </div>
    </ModalShell>
  );
}
