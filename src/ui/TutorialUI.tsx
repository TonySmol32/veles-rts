import { useEffect, useRef, useState } from 'react';
import { IcFir } from './hudIcons';
import { ChevronDown, ChevronUp, FastForward } from 'lucide-react';
import type { Game } from '../game/game';
import { WHO_TITLE, type Who } from '../game/tutorial';
import { finishTutorial } from '../game/nav';
import { OrnBand, SvgDefs } from './MainMenu';
import { confirmDialog } from './dialog';
/* Портреты из src/assets (общий список — game/portraits.ts): Vite сам собирает их и ставит верные адреса,
   а imageWarmup.ts скачивает их заранее, поэтому в диалоге обучения портрет появляется сразу. */
import { PORTRAITS } from '../game/portraits';
import { _t } from '../i18n';
const { woodcutter, woman, druzhinnik, bandit, militia } = PORTRAITS;

const PORTRAIT: Record<Who, string> = { peasant: woodcutter, lumberjack: woodcutter, militia, druzhinnik, bandit };

/** Обучение окончено: лагерь сохраняется как Первый Град, открывается карта мира (там игрок даёт Граду имя). */
export function leaveTutorial(g: Game | null) { finishTutorial(g); }

/** Список заданий обучения (вместо обычных целей миссии) */
export function TutorialTask({ g }: { g: Game }) {
  const [open, setOpen] = useState(true);
  const t = g.tut?.task;
  return (
    <div className="vm-obj pointer-events-auto" style={{ maxWidth: 340 }}>
      <button className="vm-obj-head" onClick={() => setOpen(!open)}>
        <IcFir size={24} className="oh-ico" /><span className="flex-1 text-left">{_t('Обучение: «Высадка»')}</span>{open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {open && (
        <div className="vm-obj-body">
          {t ? (
            <div>
              <div className="stage">{t.title}</div>
              {t.items.map((it, i) => <div key={i} className={`it ${it.done ? 'done' : ''}`}><i /><span>{it.text}</span></div>)}
              {t.hint && <div className="mt-2 text-[11.5px] leading-snug text-amber-100/75 italic border-t border-amber-200/15 pt-1.5">{t.hint}</div>}
            </div>
          ) : <div className="text-[12px] text-amber-100/60">{_t('Осмотритесь…')}</div>}
        </div>
      )}
    </div>
  );
}

function Dialogue({ g }: { g: Game }) {
  const tut = g.tut!, d = tut.dlg!;
  const [shown, setShown] = useState(0);
  const key = `${d.i}|${d.text}|${d.who}`;
  useEffect(() => { setShown(0); const id = window.setInterval(() => setShown(s => s + 1), 20); return () => window.clearInterval(id); }, [key]);
  const done = shown >= d.text.length;
  const next = () => { if (!done) setShown(d.text.length); else tut.advance(); };
  const nx = useRef(next); nx.current = next;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'ArrowRight') { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) nx.current(); }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, []);
  const src = d.who === 'peasant' || d.who === 'lumberjack' ? (d.female ? woman : PORTRAIT[d.who]) : PORTRAIT[d.who];
  const evil = d.who === 'bandit';
  return (
    <div className="absolute inset-x-0 bottom-0 flex justify-center pb-5 px-3 pointer-events-auto" style={{ zIndex: 80 }} onClick={next}>
      <div key={d.i} className={`panel ${evil ? '' : 'panel-gold'} pop-in flex gap-4 items-stretch p-3.5 w-[min(900px,96vw)] cursor-pointer select-none`} style={evil ? { borderColor: 'rgba(190,60,50,.7)', boxShadow: '0 0 28px rgba(160,30,20,.35)' } : undefined}>
        <div className={`wc-frame ${evil ? '' : 'gold'} shrink-0 self-center`} style={{ width: 132, height: 132 }}>
          <img src={src} alt={d.name} draggable={false} />
        </div>
        <div className="flex-1 min-w-0 flex flex-col">
          <div className="flex items-baseline gap-2 mb-1.5">
            <span className="font-title text-[21px] tracking-wide" style={{ color: evil ? '#ff9a8a' : '#f3d27a' }}>{WHO_TITLE[d.who]}</span>
            {d.name && d.who !== 'bandit' && <span className="font-title text-[18px] text-amber-50/95" style={{ textShadow: '0 1px 2px #000' }}>— {d.name}</span>}
          </div>
          <div className="text-[17px] leading-relaxed text-amber-50 whitespace-pre-line flex-1" style={{ textShadow: '0 1px 2px #000', minHeight: 62 }}>
            «{d.text.slice(0, shown)}<span className="opacity-0">{d.text.slice(shown)}</span>{done ? '»' : ''}
          </div>
          <div className="flex items-center justify-between text-[11.5px] text-slate-300/70 mt-1">
            <span>{d.n > 1 ? `${d.i + 1} / ${d.n}` : ''}</span>
            <span className={done ? 'animate-pulse text-amber-200' : ''}>{done ? _t('Нажмите или Пробел — далее ▸') : _t('Нажмите, чтобы пропустить анимацию')}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Заставка «ВЕЛЕС»: без затемнения — надпись и узоры проявляются прямо поверх сцены, где осталась камера. Через несколько секунд внизу появляется кнопка. */
function Finale({ g }: { g: Game }) {
  const [btn, setBtn] = useState(false), [veil, setVeil] = useState(false);
  useEffect(() => { const v = window.setTimeout(() => setVeil(true), 30), a = window.setTimeout(() => setBtn(true), 6500); return () => { window.clearTimeout(v); window.clearTimeout(a); }; }, []);
  return (
    <div className="vm-intro" style={{ zIndex: 90, animation: 'none', cursor: 'default', pointerEvents: 'none', '--col': 'min(94vw, 1180px)', background: 'none' } as React.CSSProperties}>
      <SvgDefs />
      {/* лёгкая подсветка-тень за надписью (читаемость), сцена остаётся видимой */}
      <div className="absolute inset-0" style={{ background: 'radial-gradient(ellipse 62% 40% at 50% 50%, rgba(8,5,3,.42), rgba(8,5,3,0) 100%)', opacity: veil ? 1 : 0, transition: 'opacity 2.4s ease' }} />
      <div className="relative" style={{ width: 'var(--col)' }}>
        <div className="vm-intro-in" style={{ width: '100%' }}>
          <OrnBand cls="top" />
          <div className="vm-title-glow" />
          <div className="vm-title-shadow"><span className="vm-title" style={{ fontSize: 'calc(var(--col) * .245)', textAlign: 'center', letterSpacing: '.05em', paddingLeft: '.05em', width: '100%' }}>{_t('ВЕЛЕС')}</span></div>
          <div className="flex justify-center" style={{ margin: 'calc(var(--col) * .004) 0 calc(var(--col) * .03)', position: 'relative', zIndex: 2 }}>
            <button onClick={() => leaveTutorial(g)} className="font-title tracking-widest rounded-lg border border-amber-300/70 text-amber-100 cursor-pointer hover:brightness-125 hover:scale-[1.03] active:scale-95 whitespace-nowrap"
              style={{ fontSize: 'clamp(15px, calc(var(--col) * .03), 28px)', padding: '.5em 2em', opacity: btn ? 1 : 0, pointerEvents: btn ? 'auto' : 'none', transform: btn ? 'none' : 'translateY(12px)', transition: 'opacity 1.2s, transform 1.2s, filter .15s', background: 'linear-gradient(180deg,#b3302a,#7c1612)', boxShadow: '0 0 22px rgba(220,60,40,.45), inset 0 1px 0 rgba(255,255,255,.25)' }}>
              {_t('Начать приключение')}</button>
          </div>
          <OrnBand cls="bot" mini />
        </div>
      </div>
    </div>
  );
}

/** Слой обучения: затемнение, чёрные полосы заставок (на время диалога убираются — кадр не сужается), диалог, финальный логотип, кнопка «Пропустить» */
export function TutorialLayer({ g }: { g: Game }) {
  const t = g.tut; if (!t) return null;
  return (
    <>
      <div className="absolute inset-x-0 top-0 bg-black pointer-events-none" style={{ height: t.cine && !t.dlg ? '11vh' : 0, transition: 'height .8s ease', zIndex: 70 }} />
      <div className="absolute inset-x-0 bottom-0 bg-black pointer-events-none" style={{ height: t.cine && !t.dlg ? '11vh' : 0, transition: 'height .8s ease', zIndex: 70 }} />
      {t.dlg && <Dialogue g={g} />}
      {!t.logo && (
        <button className="absolute left-2 top-[58px] pointer-events-auto flex items-center gap-1.5 text-[11.5px] text-slate-300/80 hover:text-amber-200 px-3 py-1 rounded-full bg-black/45 hover:bg-black/65 transition cursor-pointer"
          style={{ zIndex: 85, opacity: t.dlg || t.cine ? 0.85 : 0.6 }}
          onClick={() => { void confirmDialog({ title: _t('Пропустить обучение?'), text: _t('Вы перейдёте к карте земель Велеса. Лагерь сохранится как Первый Град, но рассказ о высадке останется непройденным.'), yes: _t('Пропустить'), no: _t('Остаться') }).then(ok => { if (ok) leaveTutorial(null); }); }}>
          <FastForward size={12} />  {_t('Пропустить обучение')}</button>
      )}
      <div className="absolute inset-0 bg-black pointer-events-none" style={{ opacity: t.fade, transition: `opacity ${t.fadeMs}ms ease`, zIndex: 75 }} />
      {t.logo && <Finale g={g} />}
    </>
  );
}
