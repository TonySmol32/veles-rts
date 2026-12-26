import { BookOpen, Compass, DoorOpen, FolderOpen, House, Map as MapIcon, Play, Save, Settings, Swords } from 'lucide-react';

/* Пункт главного меню (левая рейка): без рамок — чтобы живая картина дышала. Выбранный пункт заливается киноварью и золотом,
   перед ним загорается ромб-маркер, значок и подпись чуть сдвигаются вправо. Только transform/opacity — без «прыжков» вёрстки. */

export type ItemIcon = 'continue' | 'new' | 'sandbox' | 'load' | 'save' | 'settings' | 'credits' | 'exit' | 'map' | 'home';

function Glyph({ k, on }: { k: ItemIcon; on: boolean }) {
  const sw = on ? 2 : 1.65;
  switch (k) {
    case 'continue': return <Play strokeWidth={sw} fill={on ? 'currentColor' : 'none'} />;
    case 'new': return <Swords strokeWidth={sw} />;
    case 'sandbox': return <Compass strokeWidth={sw} />;
    case 'load': return <FolderOpen strokeWidth={sw} />;
    case 'save': return <Save strokeWidth={sw} />;
    case 'settings': return <Settings strokeWidth={sw} />;
    case 'credits': return <BookOpen strokeWidth={sw} />;
    case 'exit': return <DoorOpen strokeWidth={sw} />;
    case 'map': return <MapIcon strokeWidth={sw} />;
    case 'home': return <House strokeWidth={sw} />;
  }
}

export interface MenuItemProps {
  label: string;
  icon: ItemIcon;
  /** выбран (наведение / клавиатура) */
  on?: boolean;
  /** главный пункт («Продолжить» / «Новая игра», если продолжать нечего) */
  primary?: boolean;
  disabled?: boolean;
  /** порядковый номер — для задержки появления */
  index?: number;
  onClick?: () => void;
  onMouseEnter?: () => void;
  onFocus?: () => void;
}

export function MenuItem({ label, icon, on, primary, disabled, index = 0, onClick, onMouseEnter, onFocus }: MenuItemProps) {
  return (
    <button type="button" className={`mm-item ${on ? 'on' : ''} ${primary ? 'primary' : ''}`} style={{ ['--i' as string]: index }}
      disabled={disabled} onClick={onClick} onMouseEnter={onMouseEnter} onFocus={onFocus}>
      <span className="mk" aria-hidden />
      <span className="in">
        <span className="ic" aria-hidden><Glyph k={icon} on={!!on && !disabled} /></span>
        <span className="lbl">{label}</span>
      </span>
    </button>
  );
}
