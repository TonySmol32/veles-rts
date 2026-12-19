import { _t } from '../i18n';
/* Песочница — лёгкая часть (без three.js): ключ запуска и описания карт для окна выбора в меню. Сама логика — game/sandbox.ts. */
export type SbMap = 'grad' | 'grove';
/** sessionStorage: какую карту песочницы запускать в новой партии */
export const SB_KEY = 'veles-sandbox';

export const isSbMap = (v: unknown): v is SbMap => v === 'grad' || v === 'grove';

export interface SbMapInfo {
  id: SbMap; title: string; sub: string; desc: string; tasks: string[]; img: string;
}
export const SB_MAPS: SbMapInfo[] = [
  {
    id: 'grad', title: _t('Первый Град'), sub: _t('Побережье, поляна и дремучие леса'),
    desc: _t('Небольшой материк с морем на западе. Вокруг поляны — леса, и в двух из них засели враги: шайка разбойников и волчья стая.'),
    tasks: [_t('Развить град и построить рынок'), _t('Очистить Волчью пещеру и занять её'), _t('Разрушить тотем и разбить лагерь разбойников')],
    img: 'sandbox/grad.jpg',
  },
  {
    id: 'grove', title: _t('Участок с рощей'), sub: _t('Новая земля: роща, болото и горы'),
    desc: _t('Большая карта с девятью районами: Железные горы, болото, священная роща и лагерь разбойников. Все земли открыты для захвата.'),
    tasks: [_t('Занять ближние земли'), _t('Разбить лагерь разбойников'), _t('Решить судьбу Хозяина Рощи'), _t('Занять древнее капище')],
    img: 'sandbox/grove.jpg',
  },
];
