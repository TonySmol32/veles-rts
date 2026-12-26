import { useEffect, useRef, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { HelpCircle, TriangleAlert } from 'lucide-react';
import './menu.css';
import './gamewin.css';
import { _t } from '../i18n';

/* =====================================================================
   Игровые окна подтверждения — замена браузерным window.confirm / alert.

   Раньше «Пропустить обучение?» и «Начать новую игру?» вызывали системное окно браузера: серое, с чужим шрифтом,
   останавливающее игру и музыку. Теперь это такое же окно, как остальные в игре (камень, красная шапка, золотые
   уголки — стили vm-* из menu.css). Работает отовсюду — из меню, карты и поселения: окно само монтируется в <body>.

   confirmDialog({...}) возвращает обещание: true — игрок согласился, false — отказался (кнопка «Отмена», Esc, клик мимо).
   isDialogOpen() — «сейчас открыто игровое окно»: по нему остальные обработчики Esc / Enter понимают, что клавиша не им.
   ===================================================================== */
export interface ConfirmOpts {
  title: string;
  text: ReactNode;
  /** подпись главной кнопки */
  yes?: string;
  /** подпись кнопки отказа; null — кнопки отказа нет (простое сообщение) */
  no?: string | null;
  /** опасное действие: главная кнопка тёмно-красная, значок предупреждения */
  danger?: boolean;
}

let depth = 0;
export const isDialogOpen = () => depth > 0;

function Dialog({ o, done }: { o: ConfirmOpts; done: (v: boolean) => void }) {
  const yes = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    yes.current?.focus();
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) done(false); return; }
      if (e.key === 'Enter') {
        // на кнопке Enter нажимает её сам; в остальных случаях — «да»
        if ((document.activeElement as HTMLElement | null)?.closest?.('.gd-host button')) { e.stopImmediatePropagation(); return; }
        e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) done(true); return;
      }
      // пока окно открыто, клавиши не должны управлять игрой под ним
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key !== 'Tab') e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [done]);

  const hasNo = o.no !== null;
  return (
    <div className="vm-modal-bg" data-ui onClick={() => done(false)} onContextMenu={e => e.preventDefault()}>
      <div className="vm-modal gd-modal" role="alertdialog" aria-modal="true" aria-label={o.title} onClick={e => e.stopPropagation()}>
        <div className="vm-modal-head"><h2>{o.title}</h2><button className="vm-x" onClick={() => done(false)} aria-label={_t('Закрыть')}>✕</button></div>
        <div className="vm-modal-body">
          <div className="gd-row">
            <span className={`gd-ico ${o.danger ? 'danger' : ''}`}>{o.danger ? <TriangleAlert size={26} /> : <HelpCircle size={26} />}</span>
            <div className="gd-text">{o.text}</div>
          </div>
          <div className="gd-sep" />
          <div className="gd-btns">
            {hasNo && <button className="vm-cbtn dark" onClick={() => done(false)}>{o.no ?? _t('Отмена')}</button>}
            <button ref={yes} className={`vm-cbtn ${o.danger ? 'danger' : ''}`} onClick={() => done(true)}>{o.yes ?? _t('Да')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Показать игровое окно подтверждения. Не отклоняется: закрытие любым способом, кроме «Да», — false. */
export function confirmDialog(o: ConfirmOpts): Promise<boolean> {
  return new Promise(resolve => {
    const host = document.createElement('div');
    host.className = 'gd-host';
    document.body.appendChild(host);
    const root = createRoot(host);
    depth++;
    let closed = false;
    const done = (v: boolean) => {
      if (closed) return;
      closed = true;
      resolve(v);
      // размонтируем уже после текущего события, чтобы тот же Enter / клик не дошёл до окон под нами
      window.setTimeout(() => { depth = Math.max(0, depth - 1); root.unmount(); host.remove(); }, 60);
    };
    root.render(<Dialog o={o} done={done} />);
  });
}

/** Игровое окно-сообщение с одной кнопкой («Понятно»). */
export function noticeDialog(title: string, text: ReactNode, ok = _t('Понятно')): Promise<void> {
  return confirmDialog({ title, text, yes: ok, no: null }).then(() => undefined);
}
