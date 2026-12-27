import { useEffect, useRef, useState } from 'react';
import { FastForward } from 'lucide-react';
import type { Game } from '../game/game';
import { PORTRAITS } from '../game/portraits';
import { _t } from '../i18n';

/* Интерфейс игровой кат-сцены (game/cutscene.ts): затемнение экрана, реплика с портретом и кнопка «Пропустить».
   Реплика выглядит так же, как в обучении (ui/TutorialUI.tsx): золотая рамка, портрет, текст печатается по буквам;
   у разбойников — красная рамка. Дальше — клик или Пробел / Enter. «Живая» реплика (последняя угроза) закрывается сама. */
const { woodcutter, woman, bandit, ataman, druzhinnik, militia, merchant, hunter, volkhv } = PORTRAITS;

function CutLine({ g }: { g: Game }) {
  const c = g.cut!, d = c.dlg!;
  const [shown, setShown] = useState(0);
  const key = `${d.i}|${d.text}|${d.who}`;
  useEffect(() => { setShown(0); const id = window.setInterval(() => setShown(s => s + 1), 20); return () => window.clearInterval(id); }, [key]);
  const done = shown >= d.text.length;
  const next = () => { if (!done) setShown(d.text.length); else c.advance(); };
  const nx = useRef(next); nx.current = next;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'ArrowRight') { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) nx.current(); }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, []);
  const boss = d.who === 'ataman'; // атаман говорит от лица шайки: свой портрет, титул и имя (Кудеяр)
  const evil = d.who === 'bandit' || boss;
  const traveler = d.who === 'traveler' || d.who === 'traveler2';
  const src = d.who === 'volkhv' ? volkhv : d.who === 'merchant' ? merchant : d.who === 'fisher' ? hunter : boss ? ataman : evil ? bandit : d.who === 'druzhinnik' ? druzhinnik : d.who === 'soldier' ? militia : d.female ? woman : woodcutter;
  const title = d.who === 'volkhv' ? _t('Волхв') : d.who === 'merchant' ? _t('Заморский торговец') : d.who === 'fisher' ? _t('Рыбак') : traveler ? (d.female ? _t('Гостья из-за моря') : _t('Гость из-за моря')) : boss ? _t('Атаман') : evil ? _t('Разбойник') : d.who === 'druzhinnik' ? _t('Дружинник') : d.who === 'soldier' ? _t('Воин') : d.who === 'peasant' ? (d.female ? _t('Крестьянка') : _t('Крестьянин')) : d.female ? _t('Пасечница') : _t('Пасечник');
  return (
    <div className="absolute inset-x-0 bottom-0 flex justify-center pb-5 px-3 pointer-events-auto" style={{ zIndex: 80 }} onClick={next}>
      <div key={d.i} className={`panel ${evil ? '' : 'panel-gold'} pop-in flex gap-4 items-stretch p-3.5 w-[min(900px,96vw)] cursor-pointer select-none`}
        style={evil ? { borderColor: 'rgba(190,60,50,.7)', boxShadow: '0 0 28px rgba(160,30,20,.35)' } : undefined}>
        <div className={`wc-frame ${evil ? '' : 'gold'} shrink-0 self-center`} style={{ width: 132, height: 132 }}>
          <img src={src} alt={title} draggable={false} />
        </div>
        <div className="flex-1 min-w-0 flex flex-col">
          <div className="flex items-baseline gap-2 mb-1.5">
            <span className="font-title text-[21px] tracking-wide" style={{ color: evil ? '#ff9a8a' : '#f3d27a' }}>{title}</span>
            {d.name && (!evil || boss) && <span className="font-title text-[18px] text-amber-50/95" style={{ textShadow: '0 1px 2px #000' }}>— {d.name}</span>}
          </div>
          <div className="text-[17px] leading-relaxed text-amber-50 whitespace-pre-line flex-1" style={{ textShadow: '0 1px 2px #000', minHeight: 62 }}>
            «{d.text.slice(0, shown)}<span className="opacity-0">{d.text.slice(shown)}</span>{done ? '»' : ''}
          </div>
          <div className="flex items-center justify-between text-[11.5px] text-slate-300/70 mt-1">
            <span>{d.n > 1 && !d.live ? `${d.i + 1} / ${d.n}` : ''}</span>
            {!d.live && <span className={done ? 'animate-pulse text-amber-200' : ''}>{done ? _t('Нажмите или Пробел — далее ▸') : _t('Нажмите, чтобы пропустить анимацию')}</span>}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Слой кат-сцены: затемнение, реплика, «Пропустить» */
export function CutsceneLayer({ g }: { g: Game }) {
  const c = g.cut; if (!c || !c.active) return null;
  return (
    <>
      {c.dlg && <CutLine g={g} />}
      {c.cine && (
        <button className="absolute left-2 top-[58px] pointer-events-auto flex items-center gap-1.5 text-[11.5px] text-slate-300/80 hover:text-amber-200 px-3 py-1 rounded-full bg-black/45 hover:bg-black/65 transition cursor-pointer"
          style={{ zIndex: 85, opacity: 0.7 }} onClick={() => c.skip()}>
          <FastForward size={12} />  {_t('Пропустить сцену')}</button>
      )}
      <div className="absolute inset-0 bg-black pointer-events-none" style={{ opacity: c.fade, transition: `opacity ${c.fadeMs}ms ease`, zIndex: 75 }} />
    </>
  );
}
