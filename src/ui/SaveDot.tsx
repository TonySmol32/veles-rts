import { useSyncExternalStore } from 'react';
import { saveFailedSnapshot, saveHealth, subscribeSaveHealth } from '../game/saveStore';
import { _t } from '../i18n';

/** Красная точка на кнопке меню: автосохранение не удалось (обычно — не хватает места в хранилище). Кнопка должна быть position: relative. */
export function SaveDot() {
  const failed = useSyncExternalStore(subscribeSaveHealth, saveFailedSnapshot);
  if (!failed) return null;
  return <span className="save-dot" role="status" aria-label={_t('Автосохранение не удалось: освободите место')} title={saveHealth.error || _t('Автосохранение не удалось: освободите место')} />;
}
