import { SB_MAPS, type SbMap } from '../game/sandboxInfo';
import { _t } from '../i18n';

/* Окно «Песочница»: выбор одной из двух карт. Игра без сюжета — все постройки открыты, все районы можно захватывать, на карте есть задачи. */
const imgUrl = (p: string) => { try { return new URL(p, document.baseURI).href; } catch { return p; } };

export function SandboxPicker({ onClose, onPick }: { onClose: () => void; onPick: (m: SbMap) => void }) {
  return (
    <div className="vm-modal-bg" onClick={onClose}>
      <div className="vm-modal" style={{ width: 'min(1120px, 100%)' }} onClick={e => e.stopPropagation()}>
        <div className="vm-modal-head"><h2>{_t('Песочница')}</h2><button className="vm-x" onClick={onClose} aria-label={_t('Закрыть')}>✕</button></div>
        <div className="vm-modal-body">
          <p className="sb-lead">{_t('Игра без сюжета: все постройки открыты, любой район можно захватить, а рынок ставится где угодно. Выберите карту и выполняйте задачи — выполнены все, и уровень пройден.')}</p>
          <div className="sb-grid">
            {SB_MAPS.map(m => (
              <button key={m.id} className="sb-card" onClick={() => onPick(m.id)}>
                <span className="sb-img" style={{ backgroundImage: `url(${imgUrl(m.img)})` }}><span className="sb-shade" /></span>
                <span className="sb-body">
                  <span className="sb-title">{m.title}</span>
                  <span className="sb-sub">{m.sub}</span>
                  <span className="sb-desc">{m.desc}</span>
                  <span className="sb-tasks">{m.tasks.map(t => <span key={t} className="sb-task"><i />{t}</span>)}</span>
                  <span className="sb-go">{_t('Начать на этой карте ›')}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
