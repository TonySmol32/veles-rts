import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
/* Портреты — из общего списка (game/portraits.ts): они скачиваются и декодируются заранее (imageWarmup.ts), поэтому в диалоге лицо появляется сразу. */
import { PORTRAITS } from '../game/portraits';

/* =====================================================================
   Диалоговое окно сюжета: портрет, имя говорящего, реплика (печатается по буквам) и варианты ответа.
   Один компонент на всё: события в поселении (HUD.tsx → EventDialog) и подсказки на карте мира (WorldMap.tsx).
   Лёгкий модуль — без three.js, поэтому карта мира тоже может его использовать.
   Камеру диалог не трогает: он рисуется поверх сцены, а Пробел / Enter / цифры перехватываются, чтобы игровые горячие клавиши
   (Пробел — «к выбранному», цифры — скорость) не сдвинули вид, пока идёт разговор.
   ===================================================================== */

export type DlgWho = 'peasant' | 'bandit' | 'leshy' | 'volkhv';
export const DLG_WHO: Record<DlgWho, { title: string; img: string; evil?: boolean }> = {
  peasant: { title: 'Крестьянин', img: PORTRAITS.woodcutter },
  bandit: { title: 'Посланец разбойников', img: PORTRAITS.bandit, evil: true },
  leshy: { title: 'Хозяин Рощи', img: PORTRAITS.leshy },
  volkhv: { title: 'Волхв', img: PORTRAITS.volkhv },
};

export interface DlgOption { label: string; sub?: string; cost?: ReactNode; disabled?: boolean; onPick: () => void }

export function DialogueBox({ who, name, kicker, text, options, bottom = 16, z = 60 }: {
  who: DlgWho; name?: string; kicker?: string; text: string; options: DlgOption[]; bottom?: number; z?: number;
}) {
  const meta = DLG_WHO[who], evil = !!meta.evil;
  const [shown, setShown] = useState(0);
  useEffect(() => {
    setShown(0);
    const id = window.setInterval(() => setShown(s => s + 1), 16);
    return () => window.clearInterval(id);
  }, [text]);
  const done = shown >= text.length;
  const doneRef = useRef(done), optRef = useRef(options);
  doneRef.current = done; optRef.current = options;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const k = e.code;
      const num = /^(Digit|Numpad)([1-9])$/.exec(k);
      if (!(k === 'Space' || k === 'Enter' || k === 'NumpadEnter' || num)) return;
      e.preventDefault(); e.stopImmediatePropagation(); // игровые горячие клавиши (камера, скорость) — мимо
      if (e.repeat) return;
      if (!doneRef.current) { setShown(9999); return; }
      const opts = optRef.current;
      if (num) { const o = opts[Number(num[2]) - 1]; if (o && !o.disabled) o.onPick(); }
      else if (opts.length === 1 && !opts[0].disabled) opts[0].onPick();
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, []);

  const box = (
    <div data-ui className="fixed inset-x-0 flex justify-center px-3 pointer-events-none" style={{ bottom, zIndex: z }}>
      <div className={`panel ${evil ? '' : 'panel-gold'} pop-in pointer-events-auto flex gap-3.5 items-start p-3.5 w-[min(860px,96vw)] select-none`}
        style={evil ? { borderColor: 'rgba(190,60,50,.7)', boxShadow: '0 0 28px rgba(160,30,20,.35)' } : undefined}
        onMouseDown={e => e.stopPropagation()} onContextMenu={e => { e.preventDefault(); e.stopPropagation(); }}
        onClick={() => { if (!done) setShown(9999); }}>
        <div className={`wc-frame ${evil ? '' : 'gold'} shrink-0`} style={{ width: 'clamp(72px, 14vw, 112px)', height: 'clamp(72px, 14vw, 112px)' }}>
          <img src={meta.img} alt={meta.title} draggable={false} decoding="sync" />
        </div>
        <div className="flex-1 min-w-0 flex flex-col">
          <div className="flex items-baseline gap-2 mb-1 flex-wrap">
            <span className="font-title text-[19px] tracking-wide" style={{ color: evil ? '#ff9a8a' : '#f3d27a' }}>{meta.title}</span>
            {name && <span className="font-title text-[16px] text-amber-50/95">— {name}</span>}
            {kicker && <span className="ml-auto text-[11px] uppercase tracking-[.16em] text-slate-300/60">{kicker}</span>}
          </div>
          <div className="text-[15.5px] leading-relaxed text-amber-50" style={{ textShadow: '0 1px 2px #000', minHeight: 48 }}>
            «{text.slice(0, shown)}<span className="opacity-0">{text.slice(shown)}</span>{done ? '»' : ''}
          </div>
          <div className="mt-2 flex flex-col gap-1.5" style={{ visibility: done ? 'visible' : 'hidden' }}>
            {options.map((o, i) => (
              <button key={i} disabled={o.disabled} onClick={e => { e.stopPropagation(); if (!o.disabled && done) o.onPick(); }}
                className={`btn !justify-between !items-start text-left !py-1.5 ${o.disabled ? 'off' : ''}`}>
                <span><b className="text-[13.5px]"><span className="text-amber-300/80 mr-1.5">{i + 1}.</span>{o.label}</b>{o.sub && <span className="block text-[11px] font-normal text-slate-300 leading-snug">{o.sub}</span>}</span>
                {o.cost}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
  return createPortal(box, document.body);
}
