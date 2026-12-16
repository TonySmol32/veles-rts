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
    id: 'grad', title: 'Первый Град', sub: 'Побережье, поляна и дремучие леса',
    desc: 'Небольшой материк с морем на западе. Вокруг поляны — леса, и в двух из них засели враги: шайка разбойников и волчья стая.',
    tasks: ['Развить град и построить рынок', 'Очистить Волчью пещеру и занять её', 'Разрушить тотем и разбить лагерь разбойников'],
    img: 'sandbox/grad.jpg',
  },
  {
    id: 'grove', title: 'Участок с рощей', sub: 'Новая земля: роща, болото и горы',
    desc: 'Большая карта с девятью районами: Железные горы, болото, священная роща и лагерь разбойников. Все земли открыты для захвата.',
    tasks: ['Занять ближние земли', 'Разбить лагерь разбойников', 'Решить судьбу Хозяина Рощи', 'Занять древнее капище'],
    img: 'sandbox/grove.jpg',
  },
];
