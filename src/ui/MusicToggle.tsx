import { useSyncExternalStore } from 'react';
import { Music, VolumeX } from 'lucide-react';
import { settings, onSettings, updateSettings } from '../game/settings';

/** подписка на настройку «музыка включена» (интерфейс обновляется сразу, не дожидаясь тика игры) */
export function useMusicOn(): boolean {
  return useSyncExternalStore(onSettings, () => settings.music);
}

/** Быстрое включение / выключение фоновой музыки: кнопка в верхней панели и строка в мобильном меню «Ещё» */
export function MusicToggle({ row = false, bare = false, className = '!p-1.5', onDone }: { row?: boolean; bare?: boolean; className?: string; onDone?: () => void }) {
  const on = useMusicOn();
  const Icon = on ? Music : VolumeX;
  const toggle = () => { updateSettings({ music: !on }); onDone?.(); };
  if (row) return <button className="mrow" onClick={toggle}><Icon size={18} /> Музыка: {on ? 'вкл' : 'выкл'}</button>;
  if (bare) return <button className={`tb-btn dim ${on ? '' : 'opacity-50'}`} title={on ? 'Выключить музыку' : 'Включить музыку'} aria-pressed={on} onClick={toggle}><Icon size={16} /></button>;
  return (
    <button className={`btn ${className} ${on ? '' : 'off'}`} title={on ? 'Выключить музыку' : 'Включить музыку'} aria-pressed={on} onClick={toggle}>
      <Icon size={15} />
    </button>
  );
}
