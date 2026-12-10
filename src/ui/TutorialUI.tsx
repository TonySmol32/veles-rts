import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, FastForward } from 'lucide-react';
import type { Game } from '../game/game';
import { SKIP_TUT_KEY, WHO_TITLE, type Who } from '../game/tutorial';
import { autosaveGuard } from '../game/save';
import { OrnBand, SvgDefs } from './MainMenu';
import woodcutter from '../assets/woodcutter.webp';
import woman from '../assets/woman.webp';
import druzhinnik from '../assets/druzhinnik.webp';
import bandit from '../assets/bandit.webp';
import militia from '../assets/militia.jpg';

const NEW_KEY = 'veles-new-game';
const PORTRAIT: Record<Who, string> = { peasant: woodcutter, lumberjack: woodcutter, militia, druzhinnik, bandit };

/** Страница перезагружается и открывает основную карту с брифингом текущей миссии (обучение пропускается). */
export function leaveTutorial() {
  autosaveGuard.off = true;
  try { sessionStorage.setItem(NEW_KEY, '1'); sessionStorage.setItem(SKIP_TUT_KEY, '1'); } catch { /* ignore */ }
  location.reload();
}

/** Список заданий обучения (вместо обычных целей миссии) */
export function TutorialTask({ g }: { g: Game }) {
  const [open, setOpen] = useState(true);
  const t = g.tut?.task;
  return (
    <div className="vm-obj pointer-events-auto" style={{ maxWidth: 340 }}>
      <button className="vm-obj-head" onClick={() => setOpen(!open)}>
        <span style={{ color: '#f0c050' }}>◆</span><span className="flex-1 text-left">Обучение: «Высадка»</span>{open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {open && (
        <div className="vm-obj-body">
          {t ? (
            <div>
              <div className="stage">{t.title}</div>
              {t.items.map((it, i) => <div key={i} className={`it ${it.done ? 'done' : ''}`}><i /><span>{it.text}</span></div>)}
              {t.hint && <div className="mt-2 text-[11.5px] leading-snug text-amber-100/75 italic border-t border-amber-200/15 pt-1.5">{t.hint}</div>}
            </div>
          ) : <div className="text-[12px] text-amber-100/60">Осмотритесь…</div>}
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
            {d.name && d.who !== 'bandit' && <span className="text-[13px] text-slate-300/80">· {d.name}</span>}
          </div>
          <div className="text-[17px] leading-relaxed text-amber-50 whitespace-pre-line flex-1" style={{ textShadow: '0 1px 2px #000', minHeight: 62 }}>
            «{d.text.slice(0, shown)}<span className="opacity-0">{d.text.slice(shown)}</span>{done ? '»' : ''}
          </div>
          <div className="flex items-center justify-between text-[11.5px] text-slate-300/70 mt-1">
            <span>{d.n > 1 ? `${d.i + 1} / ${d.n}` : ''}</span>
            <span className={done ? 'animate-pulse text-amber-200' : ''}>{done ? 'Нажмите или Пробел — далее ▸' : 'Нажмите, чтобы пропустить анимацию'}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function Finale({ g }: { g: Game }) {
  const [step, setStep] = useState(0);
  useEffect(() => { const a = window.setTimeout(() => setStep(1), 5200), b = window.setTimeout(() => setStep(2), 8200); return () => { window.clearTimeout(a); window.clearTimeout(b); }; }, []);
  void g;
  // Название — большое и строго по центру экрана; когда звучание припева разгорится, оно поднимается выше и под ним проявляется описание миссии.
  return (
    <div className="vm-intro pointer-events-auto" style={{ zIndex: 90, animation: 'none', cursor: 'default', '--col': 'min(94vw, 1180px)', background: 'radial-gradient(ellipse at 50% 50%, rgba(26,16,10,.72), rgba(4,3,3,.95) 75%)' } as React.CSSProperties}>
      <SvgDefs />
      <div className="relative" style={{ width: 'var(--col)', transform: step >= 1 ? 'translateY(-15vh)' : 'none', transition: 'transform 1.4s cubic-bezier(.3,.7,.2,1)' }}>
        <div className="vm-intro-in" style={{ width: '100%' }}>
          <OrnBand cls="top" />
          <div className="vm-title-glow" />
          <div className="vm-title-shadow"><span className="vm-title" style={{ fontSize: 'calc(var(--col) * .245)', textAlign: 'center', letterSpacing: '.05em', paddingLeft: '.05em', width: '100%' }}>ВЕЛЕС</span></div>
          <OrnBand cls="bot" mini />
        </div>
        <div className="absolute left-1/2 top-full w-[min(760px,92vw)] text-center transition-all duration-1000 flex flex-col items-center" style={{ opacity: step >= 1 ? 1 : 0, transform: `translateX(-50%) ${step >= 1 ? '' : 'translateY(14px)'}`, marginTop: '2vh' }}>
          <div className="font-title text-amber-300 text-[15px] tracking-[.35em] uppercase mb-3">Миссия выполнена</div>
          <p className="text-[17px] leading-relaxed text-amber-50/95" style={{ textShadow: '0 2px 4px #000' }}>
            Князь направил свою дружину за широкие воды — осваивать новые земли. Здесь, где лес встречается с морем, предстоит заложить град,
            прокормить людей, добыть камень и дерево и отстоять свой удел от разбойников и лесных тварей.
            <br />Выживайте, развивайтесь — и да не оставит вас Велес.
          </p>
          <button onClick={leaveTutorial} className="mt-7 font-title text-xl tracking-widest px-11 py-2.5 rounded-lg border border-amber-300/70 text-amber-100 cursor-pointer transition hover:brightness-125 hover:scale-[1.03] active:scale-95"
            style={{ opacity: step >= 2 ? 1 : 0, pointerEvents: step >= 2 ? 'auto' : 'none', transition: 'opacity .9s, transform .15s, filter .15s', background: 'linear-gradient(180deg,#b3302a,#7c1612)', boxShadow: '0 0 22px rgba(220,60,40,.45), inset 0 1px 0 rgba(255,255,255,.25)' }}>
            Далее ▸
          </button>
        </div>
      </div>
    </div>
  );
}

/** Слой обучения: затемнение, чёрные полосы заставок, диалог, финальный логотип, кнопка «Пропустить» */
export function TutorialLayer({ g }: { g: Game }) {
  const t = g.tut; if (!t) return null;
  return (
    <>
      <div className="absolute inset-x-0 top-0 bg-black pointer-events-none" style={{ height: t.cine ? '11vh' : 0, transition: 'height .8s ease', zIndex: 70 }} />
      <div className="absolute inset-x-0 bottom-0 bg-black pointer-events-none" style={{ height: t.cine ? '11vh' : 0, transition: 'height .8s ease', zIndex: 70 }} />
      {t.dlg && <Dialogue g={g} />}
      {!t.logo && (
        <button className="absolute left-2 top-[58px] pointer-events-auto flex items-center gap-1.5 text-[11.5px] text-slate-300/80 hover:text-amber-200 px-3 py-1 rounded-full bg-black/45 hover:bg-black/65 transition cursor-pointer"
          style={{ zIndex: 85, opacity: t.dlg || t.cine ? 0.85 : 0.6 }}
          onClick={() => { if (window.confirm('Пропустить обучение и сразу перейти к основной миссии?')) leaveTutorial(); }}>
          <FastForward size={12} /> Пропустить обучение
        </button>
      )}
      <div className="absolute inset-0 bg-black pointer-events-none" style={{ opacity: t.fade, transition: `opacity ${t.fadeMs}ms ease`, zIndex: 75 }} />
      {t.logo && <Finale g={g} />}
    </>
  );
}
