import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
/* Портреты — из общего списка (game/portraits.ts): они скачиваются и декодируются заранее (imageWarmup.ts), поэтому в диалоге лицо появляется сразу. */
import { PORTRAITS } from '../game/portraits';
import { _t } from '../i18n';

/* =====================================================================
   Диалоговое окно сюжета: портрет, имя говорящего, реплика (печатается по буквам) и варианты ответа.
   Выглядит так же, как диалоги людей в обучении (ui/TutorialUI.tsx): золотая рамка, крупный портрет, заголовок и текст в кавычках.
   Один компонент на всё: события в поселении (HUD.tsx → EventDialog) и подсказки на карте мира (WorldMap.tsx).
   • dock — окно встаёт внизу экрана на место информационной панели (где обычно данные о районе, здании, человеке);
     без dock — плавает поверх экрана (карта мира, телефон).
   • Если ответ один — это просто «согласие», пояснение под кнопкой не пишется. Пояснения (sub) показываются только там, где есть выбор.
   Камеру диалог не трогает: Пробел / Enter / цифры перехватываются, чтобы игровые горячие клавиши
   (Пробел — «к выбранному», цифры — скорость) не сдвинули вид, пока идёт разговор.
   Лёгкий модуль — без three.js, поэтому карта мира тоже может его использовать.
   ===================================================================== */

export type DlgWho = 'peasant' | 'peasant2' | 'militia' | 'druzhinnik' | 'bandit' | 'leshy' | 'volkhv' | 'messenger';
export const DLG_WHO: Record<DlgWho, { title: string; img: string; evil?: boolean }> = {
  peasant: { title: _t('Крестьянин'), img: PORTRAITS.woodcutter },
  peasant2: { title: _t('Крестьянин'), img: PORTRAITS.hunter },
  militia: { title: _t('Ополченец'), img: PORTRAITS.militia },
  druzhinnik: { title: _t('Дружинник'), img: PORTRAITS.druzhinnik },
  bandit: { title: _t('Посланец разбойников'), img: PORTRAITS.bandit, evil: true },
  leshy: { title: _t('Хозяин Рощи'), img: PORTRAITS.leshy },
  volkhv: { title: _t('Волхв'), img: PORTRAITS.volkhv },
  messenger: { title: _t('Гонец'), img: PORTRAITS.militia },
};

export interface DlgOption { label: string; sub?: string; cost?: ReactNode; disabled?: boolean; onPick: () => void }

export function DialogueBox({ who, name, kicker, text, options, bottom = 16, z = 60, dock = false }: {
  who: DlgWho; name?: string; kicker?: string; text: string; options: DlgOption[]; bottom?: number; z?: number; dock?: boolean;
}) {
  const meta = DLG_WHO[who], evil = !!meta.evil;
  const [shown, setShown] = useState(0);
  useEffect(() => {
    setShown(0);
    const id = window.setInterval(() => setShown(s => s + 1), 20);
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

  const choice = options.length > 1; // пояснения и номера — только когда есть из чего выбирать
  const pic = dock ? 'clamp(92px, 12vw, 124px)' : 'clamp(80px, 14vw, 132px)';
  const card = (
    <div className={`panel ${evil ? '' : 'panel-gold'} pop-in pointer-events-auto flex gap-4 items-stretch p-3.5 select-none ${dock ? 'flex-1 min-w-0 max-w-[780px]' : 'w-[min(900px,96vw)]'}`}
      style={{ ...(evil ? { borderColor: 'rgba(190,60,50,.7)', boxShadow: '0 0 28px rgba(160,30,20,.35)' } : null), ...(dock ? { minHeight: 172 } : null) }}
      data-ui onMouseDown={e => e.stopPropagation()} onContextMenu={e => { e.preventDefault(); e.stopPropagation(); }}
      onClick={() => { if (!done) setShown(9999); }}>
      <div className={`wc-frame ${evil ? '' : 'gold'} shrink-0 self-center`} style={{ width: pic, height: pic }}>
        <img src={meta.img} alt={meta.title} draggable={false} decoding="sync" />
      </div>
      <div className="flex-1 min-w-0 flex flex-col">
        <div className="flex items-baseline gap-2 mb-1.5 flex-wrap">
          <span className="font-title text-[21px] tracking-wide" style={{ color: evil ? '#ff9a8a' : '#f3d27a' }}>{meta.title}</span>
          {name && <span className="font-title text-[18px] text-amber-50/95" style={{ textShadow: '0 1px 2px #000' }}>— {name}</span>}
          {kicker && <span className="ml-auto text-[11px] uppercase tracking-[.16em] text-slate-300/60">{kicker}</span>}
        </div>
        <div className={`${dock ? 'text-[16px]' : 'text-[17px]'} leading-relaxed text-amber-50 whitespace-pre-line flex-1`} style={{ textShadow: '0 1px 2px #000', minHeight: 48 }}>
          «{text.slice(0, shown)}<span className="opacity-0">{text.slice(shown)}</span>{done ? '»' : ''}
        </div>
        <div className="mt-2 flex flex-col gap-1.5" style={{ visibility: done ? 'visible' : 'hidden' }}>
          {options.map((o, i) => (
            <button key={i} disabled={o.disabled} onClick={e => { e.stopPropagation(); if (!o.disabled && done) o.onPick(); }}
              className={`btn dlg-opt !justify-between !items-start text-left !py-1.5 ${o.disabled ? 'off' : ''}`}>
              {/* ответы — древнерусским шрифтом (роль --ff-head: в «Стандартном» и «Старинном» режимах Ponomar, в «Классическом» — Philosopher) */}
              <span className="font-title"><b className="text-[20px] leading-tight font-normal tracking-wide">{choice && <span className="text-amber-300/80 mr-1.5">{i + 1}.</span>}{o.label}</b>{choice && o.sub && <span className="block text-[14px] font-normal text-slate-300 leading-snug">{o.sub}</span>}</span>
              {o.cost}
            </button>
          ))}
        </div>
        {!done && <div className="text-right text-[11.5px] text-slate-300/60 mt-1">{_t('Нажмите, чтобы пропустить анимацию')}</div>}
      </div>
    </div>
  );
  if (dock) return card; // на месте информационной панели: её родитель — нижний «док» (GameApp)
  return createPortal(
    <div data-ui className="fixed inset-x-0 flex justify-center px-3 pointer-events-none" style={{ bottom, zIndex: z }}>{card}</div>,
    document.body,
  );
}
