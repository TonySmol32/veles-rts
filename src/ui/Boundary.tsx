import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportBoundaryError } from '../game/errors';
import { _t } from '../i18n';

/* Граница ошибок React. Исключение при рендере одной панели раньше размонтировало весь интерфейс: игра шла и звучала под пустым экраном,
   сохраниться было нельзя. Теперь HUD, каждая панель и каждое окно обёрнуты отдельно — сломанная часть заменяется запасным экраном,
   остальное живёт. Игровой цикл вообще не зависит от React и продолжает работать.

   Запасной экран: «Сохранить», «В меню», «Продолжить» (перемонтировать поддерево). Первое срабатывание границы за сессию
   делает автосохранение (errors.ts → crashHooks.boundary). Игровые действия приходят пропсами — компонент ничего не знает об игре
   и поэтому годится и для лёгких экранов (меню, карта), где код игры ещё не загружен. */
interface Props {
  name: string;
  /** screen — по центру с затемнением (HUD, окна); panel — компактная плашка на месте панели */
  variant?: 'screen' | 'panel';
  onSave?: () => Promise<boolean> | boolean;
  onMenu?: () => void;
  /** вызывается при срабатывании границы (например, закрыть окно или снять скрытие сцены) */
  onCatch?: () => void;
  /** для окон: кнопка «Закрыть» вместо тихого исчезновения */
  onClose?: () => void;
  children?: ReactNode;
}
interface State { err: Error | null; epoch: number; saved: 'none' | 'busy' | 'ok' | 'fail' }

export class Boundary extends Component<Props, State> {
  state: State = { err: null, epoch: 0, saved: 'none' };
  static getDerivedStateFromError(err: unknown): Partial<State> { return { err: err instanceof Error ? err : new Error(String(err)), saved: 'none' }; }
  componentDidCatch(err: Error, info: ErrorInfo) {
    console.error(`[Boundary ${this.props.name}]`, err, info.componentStack);
    reportBoundaryError(this.props.name, err);
    try { this.props.onCatch?.(); } catch { /* ignore */ }
  }
  private save = async () => {
    if (!this.props.onSave) return;
    this.setState({ saved: 'busy' });
    let ok = false;
    try { ok = !!(await this.props.onSave()); } catch { ok = false; }
    this.setState({ saved: ok ? 'ok' : 'fail' });
  };
  private menu = () => { if (this.props.onMenu) this.props.onMenu(); else location.reload(); };
  private retry = () => this.setState(s => ({ err: null, epoch: s.epoch + 1, saved: 'none' })); // новый key — поддерево монтируется заново

  render() {
    const { err, epoch, saved } = this.state, { name, variant = 'panel', onSave, onClose } = this.props;
    if (!err) return <div key={epoch} style={{ display: 'contents' }}>{this.props.children}</div>;
    const msg = String(err.message || err).split('\n')[0].slice(0, 140);
    const btn = 'vm-cbtn sm';
    const card = (
      <div className="panel panel-slim pointer-events-auto flex flex-col gap-2 px-3 py-2.5 text-left" style={{ maxWidth: variant === 'screen' ? 420 : 290, color: '#f1e6c8' }} role="alert">
        <div className="font-title text-base text-amber-200">{_t('Сбой интерфейса: {0}', name)}</div>
        <div className="text-xs text-slate-300 break-words" style={{ opacity: .85 }}>{_t('Игра продолжается. Можно сохраниться и вернуться в меню или попробовать продолжить.')}</div>
        <div className="text-[11px] text-slate-400 break-words font-mono">{msg}</div>
        <div className="flex flex-wrap gap-1.5">
          {onSave && <button className={btn} disabled={saved === 'busy'} onClick={this.save}>{saved === 'ok' ? _t('✓ Сохранено') : saved === 'fail' ? _t('✗ Не удалось') : _t('Сохранить')}</button>}
          <button className={`${btn} dark`} onClick={this.menu}>{_t('В меню')}</button>
          {onClose && <button className={`${btn} dark`} onClick={onClose}>{_t('Закрыть')}</button>}
          <button className={btn} onClick={this.retry}>{_t('Продолжить')}</button>
        </div>
      </div>
    );
    if (variant === 'panel') return card;
    return <div className="absolute inset-0 flex items-center justify-center pointer-events-auto" style={{ background: 'rgba(4,6,9,.55)', zIndex: 60 }}>{card}</div>;
  }
}
