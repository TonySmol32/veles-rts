import { useSyncExternalStore } from 'react';
import { Music, VolumeX, Volume2, VolumeOff } from 'lucide-react';
import { settings, onSettings, updateSettings } from '../game/settings';
import { _t } from '../i18n';

/** подписка на настройку «музыка включена» (интерфейс обновляется сразу, не дожидаясь тика игры) */
export function useMusicOn(): boolean {
  return useSyncExternalStore(onSettings, () => settings.music);
}

/** подписка на настройку «звуковые эффекты включены» */
export function useSfxOn(): boolean {
  return useSyncExternalStore(onSettings, () => settings.sfx);
}

/** Быстрое включение / выключение звуковых эффектов (стройка, бой, шаги…) */
export function SfxToggle({ row = false, bare = false, onDone }: { row?: boolean; bare?: boolean; onDone?: () => void }) {
  const on = useSfxOn();
  const Icon = on ? Volume2 : VolumeOff;
  const toggle = () => { updateSettings({ sfx: !on }); onDone?.(); };
  if (row) return <button className="mrow" onClick={toggle}><Icon size={18} />  {_t('Звуки:')} {on ? _t('вкл') : _t('выкл')}</button>;
  if (bare) return <button className={`tb-btn dim ${on ? '' : 'opacity-50'}`} title={on ? _t('Выключить звуковые эффекты') : _t('Включить звуковые эффекты')} aria-pressed={on} onClick={toggle}><Icon size={16} /></button>;
  return <button className={`btn !p-1.5 ${on ? '' : 'off'}`} title={on ? _t('Выключить звуковые эффекты') : _t('Включить звуковые эффекты')} aria-pressed={on} onClick={toggle}><Icon size={15} /></button>;
}

/** Быстрое включение / выключение фоновой музыки: кнопка в верхней панели и строка в мобильном меню «Ещё» */
export function MusicToggle({ row = false, bare = false, className = '!p-1.5', onDone }: { row?: boolean; bare?: boolean; className?: string; onDone?: () => void }) {
  const on = useMusicOn();
  const Icon = on ? Music : VolumeX;
  const toggle = () => { updateSettings({ music: !on }); onDone?.(); };
  if (row) return <button className="mrow" onClick={toggle}><Icon size={18} />  {_t('Музыка:')} {on ? _t('вкл') : _t('выкл')}</button>;
  if (bare) return <button className={`tb-btn dim ${on ? '' : 'opacity-50'}`} title={on ? _t('Выключить музыку') : _t('Включить музыку')} aria-pressed={on} onClick={toggle}><Icon size={16} /></button>;
  return (
    <button className={`btn ${className} ${on ? '' : 'off'}`} title={on ? _t('Выключить музыку') : _t('Включить музыку')} aria-pressed={on} onClick={toggle}>
      <Icon size={15} />
    </button>
  );
}
