import type { ReactNode } from 'react';
import { BookOpen, DoorOpen, Map as MapIcon, Mountain, Save, Settings, House } from 'lucide-react';

/* Кнопка главного меню: тёмный камень с золотой окантовкой, остриё справа, резной узел у острия
   и ромб-медальон со значком слева (красный — для выбранной кнопки). Градиенты (#vm-bt-*, #vm-bd-*, #vm-gold)
   лежат в SvgDefs (MainMenu.tsx), цвета переключаются классом `.on` в menu.css. */

export type MenuIcon = 'continue' | 'new' | 'sandbox' | 'load' | 'save' | 'settings' | 'credits' | 'exit' | 'map' | 'home';

const S = { strokeWidth: 1.6 };

function Glyph({ k }: { k: MenuIcon }) {
  switch (k) {
    case 'continue': // ромб с руной-звездой
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round">
          <path d="M12 1.5 L22.5 12 L12 22.5 L1.5 12Z" />
          <path d="M12 7 L13.6 10.4 L17 12 L13.6 13.6 L12 17 L10.4 13.6 L7 12 L10.4 10.4Z" fill="currentColor" fillOpacity=".85" />
        </svg>
      );
    case 'new': // два скрещённых топора
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
          <path d="M5 21 L16.5 8.5" /><path d="M19 21 L7.5 8.5" />
          <path d="M12.6 4.6 C15.6 3.4 19.2 4.6 20.4 8 L17.4 10.6Z" fill="currentColor" fillOpacity=".25" />
          <path d="M11.4 4.6 C8.4 3.4 4.8 4.6 3.6 8 L6.6 10.6Z" fill="currentColor" fillOpacity=".25" />
        </svg>
      );
    case 'sandbox': return <Mountain {...S} />;
    case 'load': return <Save {...S} />;
    case 'save': return <Save {...S} />;
    case 'settings': return <Settings {...S} />;
    case 'credits': return <BookOpen {...S} />;
    case 'exit': return <DoorOpen {...S} />;
    case 'map': return <MapIcon {...S} />;
    case 'home': return <House {...S} />;
  }
}

/** резной узел справа: два переплетённых лепестка в ромбе */
function Knot() {
  return (
    <svg className="vm-btn-knot" viewBox="0 0 40 40" fill="none" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
      <path d="M20 1.5 L38.5 20 L20 38.5 L1.5 20Z" />
      <ellipse cx="20" cy="20" rx="15.5" ry="6.2" transform="rotate(45 20 20)" />
      <ellipse cx="20" cy="20" rx="15.5" ry="6.2" transform="rotate(-45 20 20)" />
      <path d="M20 14.2 L25.8 20 L20 25.8 L14.2 20Z" />
    </svg>
  );
}

export interface MenuButtonProps {
  label: ReactNode;
  icon: MenuIcon;
  /** выбрана (наведение / клавиатура) — красная */
  on?: boolean;
  disabled?: boolean;
  /** порядковый номер — для задержки появления */
  index?: number;
  onClick?: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
}

export function MenuButton({ label, icon, on, disabled, index = 0, onClick, onMouseEnter, onMouseLeave, onFocus, onBlur }: MenuButtonProps) {
  return (
    <button
      type="button"
      className={`vm-btn ${on ? 'on' : ''}`}
      style={{ ['--i' as string]: index }}
      disabled={disabled}
      onClick={onClick} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave} onFocus={onFocus} onBlur={onBlur}
    >
      <span className="vm-btn-body">
        <svg viewBox="0 0 640 100" preserveAspectRatio="none" aria-hidden>
          <path className="fill" d="M0 2 H606 L638 50 L606 98 H0 Z" />
          <path className="edge" d="M0 2 H606 L638 50 L606 98 H0 Z" />
          <path className="inner" d="M0 8 H602 L628 50 L602 92 H0 Z" />
        </svg>
        <span className="vm-btn-shine" />
      </span>
      <Knot />
      <span className="vm-btn-badge" aria-hidden>
        <svg viewBox="0 0 100 100" className="shape">
          <path className="fill" d="M50 1.5 L98.5 50 L50 98.5 L1.5 50Z" />
          <path className="edge" d="M50 1.5 L98.5 50 L50 98.5 L1.5 50Z" />
          <path className="inner" d="M50 10 L90 50 L50 90 L10 50Z" />
        </svg>
        <span className="glyph"><Glyph k={icon} /></span>
      </span>
      <span className="vm-btn-txt">{label}</span>
    </button>
  );
}
