import { useEffect, useRef, useState } from 'react';
import { IcFir } from './hudIcons';
import { ChevronDown, ChevronUp, FastForward } from 'lucide-react';
import type { Game } from '../game/game';
import { WHO_TITLE, type Who } from '../game/tutorial';
import { finishTutorial } from '../game/nav';
import { SvgDefs } from './MainMenu';
import { OrnBandDraw, TitleText } from './ornaments';
import { ownFontReady } from '../fonts';
import { confirmDialog } from './dialog';
import { useObjOpen } from './common';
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
  const [open, toggleOpen] = useObjOpen(false, 'tutorial'); // задания обучения раскрыты по умолчанию
  const t = g.tut?.task;
  return (
    <div className={`vm-obj pointer-events-auto ${open ? '' : 'closed'}`} style={{ maxWidth: 340 }}>
      <button className="vm-obj-head" onClick={toggleOpen}>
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

/** Слово за словом: пробелы — снаружи span, чтобы inline-block их не съел */
function CtaWords({ text, base = 0, step = 260 }: { text: string; base?: number; step?: number }) {
  const words = text.split(' ');
  return <>{words.map((w, i) => <span key={i}><span className="vf-w" style={{ animationDelay: `${base + i * step}ms` }}>{w}</span>{i < words.length - 1 ? ' ' : ''}</span>)}</>;
}

/** Заставка «ВЕЛЕС»: без затемнения — узоры «вышиваются» (как в катсцене), название проявляется, а под нижним узором появляется
 *  надпись «Начать приключение». Это не кнопка, а резная надпись: слова выплывают из дымки, потом она мягко «дышит».
 *  Когда надпись проявилась, продолжить можно кликом (по надписи или в любом месте), Пробелом или Enter. */
function Finale({ g }: { g: Game }) {
  const [veil, setVeil] = useState(false), [cta, setCta] = useState(false), [live, setLive] = useState(false);
  const text = _t('Начать приключение');
  useEffect(() => {
    // шрифт надписи грузим заранее, чтобы слова не мигнули запасным
    const font = ownFontReady('Monomakh', text);
    const v = window.setTimeout(() => setVeil(true), 30);
    const a = window.setTimeout(() => { void font.then(() => setCta(true)); }, 3600);
    const b = window.setTimeout(() => setLive(true), 5800);
    return () => { window.clearTimeout(v); window.clearTimeout(a); window.clearTimeout(b); };
  }, [text]);
  const go = () => { if (live) leaveTutorial(g); };
  const goRef = useRef(go); goRef.current = go;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter') { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) goRef.current(); }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, []);
  return (
    <div className="vm-intro vm-fin" onClick={go} style={{ zIndex: 90, animation: 'none', cursor: live ? 'pointer' : 'default', pointerEvents: live ? 'auto' : 'none', '--col': 'min(94vw, 1180px, 128vh)', background: 'none' } as React.CSSProperties}>
      <SvgDefs />
      {/* лёгкая подсветка-тень за надписью (читаемость), сцена остаётся видимой */}
      <div className="absolute inset-0 pointer-events-none" style={{ background: 'radial-gradient(ellipse 62% 40% at 50% 50%, rgba(8,5,3,.42), rgba(8,5,3,0) 100%)', opacity: veil ? 1 : 0, transition: 'opacity 2.4s ease' }} />
      <div className="relative" style={{ width: 'var(--col)' }}>
        <div style={{ width: '100%' }}>
          <OrnBandDraw cls="top" delay={0.2} />
          <div className="vm-title-glow" />
          <div className="vm-fin-title">
            <div className="vm-title-shadow"><span className="vm-title" style={{ fontSize: 'calc(var(--col) * .3)', textAlign: 'center', letterSpacing: '.05em', paddingLeft: '.05em', width: '100%' }} aria-label={_t('ЗЕМЛИ ВЕЛЕСА')}><TitleText /></span></div>
          </div>
          <OrnBandDraw cls="bot" mini delay={1.3} />
          <div className={`vf-cta ${live ? 'live' : ''}`} role={live ? 'button' : undefined} tabIndex={live ? 0 : -1} aria-label={text} style={{ minHeight: '1.3em' }}>
            {cta && <span className="vf-t"><CtaWords text={text} /></span>}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Слой обучения: затемнение, диалог (чёрных полос в заставках нет — кадр не сужается), финальный логотип, кнопка «Пропустить» */
export function TutorialLayer({ g }: { g: Game }) {
  const t = g.tut; if (!t) return null;
  return (
    <>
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
