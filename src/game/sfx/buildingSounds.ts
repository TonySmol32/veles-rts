import { jit, rand, type Recipe } from './recipe';
import { sample, seq } from './samples';

/* Звук выделенного здания — настоящая запись для каждого типа (нарезки из ваших файлов, public/audio/sfx).
   Каждый раз высота чуть «плавает» (±3 %), чтобы повтор не звучал как заевшая пластинка. */

const s = (id: Parameters<typeof sample>[0], vol = 1, rate = 1): Recipe => sample(id, { vol, rate: jit(rate, 0.03) });

/** Каменоломня: три удара кирки по камню */
const quarry = (): Recipe => seq(
  [sample('kirka', { vol: 1, rate: jit(1, 0.03) }), 0],
  [sample('kirka', { vol: 0.92, rate: jit(0.97, 0.03) }), 0.42 + rand(-0.03, 0.03)],
  [sample('kirka', { vol: 0.85, rate: jit(1.03, 0.03) }), 0.84 + rand(-0.03, 0.03)],
);

export function buildingSelect(type: string, done: boolean): Recipe {
  if (!done) return s('stroika_sel'); // идёт стройка — стук молотков
  switch (type) {
    case 'hut': return s('izba');                  // Изба
    case 'manor': return s('izba', 1, 0.9);        // Усадьба
    case 'townhall': return s('izba', 1, 0.82);    // Градница (отдельной записи нет — тяжёлая «большая» дверь)
    case 'craft': return s('craft');               // Дом ремесленника
    case 'tower': return s('tower');               // Дозорная башня
    case 'farm': return s('farm');                 // Ферма
    case 'lodge': return s('lodge');               // Охотничьи угодья
    case 'sawmill': return s('sawmill');           // Лесопилка
    case 'pier': return s('pier');                 // Рыбацкая пристань
    case 'quarry': return quarry();                // Каменоломня
    case 'mine': return s('mine');                 // Рудник
    case 'armory': return s('armory');             // Оружейная
    case 'apiary': return s('apiary');             // Пасека
    case 'market': return s('market');             // Рынок
    case 'barracks': return s('barracks');         // Казармы
    case 'stable': return s('stable');             // Конюшня (отдельной записи нет — другой кусок казарменной)
    case 'idol': return s('idol');                 // Капище
    case 'shrine': return s('shrine');             // Святилище
    case 'volkhvhut': return s('volkhv');          // Изба волхва
    case 'warehouse': return s('knock', 1, 0.85);  // Склад (отдельной записи нет — стук по дереву)
    case 'palisade': return s('knock', 1, 1.1);    // Частокол
    case 'gate': return s('knock', 1, 0.75);       // Ворота
    default: return s('izba');
  }
}

/** тихая «жизнь» зданий: звучит изредка, если камера рядом (интервал в секундах, громкость, дальность) */
export const BUILDING_AMBIENT: Record<string, { every: [number, number]; rec: () => Recipe; vol: number; range: number; night?: boolean; day?: boolean }> = {
  apiary: { every: [14, 26], rec: () => sample('apiary', { rate: jit(1, 0.03) }), vol: 0.5, range: 0.5, day: true },
};
