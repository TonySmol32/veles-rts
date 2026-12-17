export type Res = 'food' | 'wood' | 'stone' | 'iron' | 'silver' | 'honey' | 'fur' | 'spirit' | 'tools';
export type Cost = Partial<Record<Res, number>>;
export type Season = 0 | 1 | 2 | 3;

export const RES_LIST: { id: Res; name: string; color: string; hint: string }[] = [
  { id: 'food', name: 'Еда', color: '#f2b34a', hint: 'Кормит жителей и воинов. Зимой расход выше.' },
  { id: 'wood', name: 'Дерево', color: '#b9824a', hint: 'Стройка, инструменты, укрепления.' },
  { id: 'stone', name: 'Камень', color: '#aab4c0', hint: 'Улучшение зданий, крепкие постройки.' },
  { id: 'iron', name: 'Железо', color: '#8fa6c9', hint: 'Оружие, броня, инструменты.' },
  { id: 'silver', name: 'Серебро', color: '#e6edf5', hint: 'Захват земель, торговля, содержание дружины.' },
  { id: 'honey', name: 'Мёд', color: '#ffc928', hint: 'Торговый ресурс и угощение для духов.' },
  { id: 'fur', name: 'Меха', color: '#c98f68', hint: 'Торговля и улучшения.' },
  { id: 'spirit', name: 'Дух', color: '#9fe3ff', hint: 'Духовная сила: обряды и духовный путь.' },
  { id: 'tools', name: 'Орудия', color: '#d6c28a', hint: 'Инструменты ремесленников для добывающих построек.' },
];
export const RES_NAME: Record<Res, string> = Object.fromEntries(RES_LIST.map(r => [r.id, r.name])) as any;

export const START_RES: Record<Res, number> = {
  food: 80, wood: 100, stone: 30, iron: 10, silver: 50, honey: 5, fur: 0, spirit: 0, tools: 3,
};
export const BASE_CAP = 200;

export type ProfId = 'free' | 'farmer' | 'lumberjack' | 'hunter' | 'fisher' | 'mason' | 'miner' | 'craftsman' | 'trader' | 'volkhv' | 'sentry' | 'warrior';
export const PROFS: Record<ProfId, { name: string; color: string; hat: string; desc: string }> = {
  free: { name: 'Крестьянин', color: '#e8e1cf', hat: '#c9b99a', desc: 'Свободный житель: строит и ждёт назначения.' },
  farmer: { name: 'Земледелец', color: '#e9dcb0', hat: '#d4b45c', desc: 'Растит хлеб на ферме, собирает мёд на пасеке.' },
  lumberjack: { name: 'Лесоруб', color: '#cdbfa0', hat: '#7a5a3a', desc: 'Рубит деревья вокруг лесопилки.' },
  hunter: { name: 'Охотник', color: '#7d8a5a', hat: '#5b4630', desc: 'Выслеживает дичь, приносит мясо и шкуры.' },
  fisher: { name: 'Рыбак', color: '#7aa3b8', hat: '#c9b06a', desc: 'Ловит рыбу у воды.' },
  mason: { name: 'Каменщик', color: '#b8b8c0', hat: '#8a8a92', desc: 'Добывает камень в каменоломне.' },
  miner: { name: 'Рудокоп', color: '#8d7a6a', hat: '#4a4a52', desc: 'Добывает железную руду.' },
  craftsman: { name: 'Ремесленник', color: '#b87a4a', hat: '#6a4a2a', desc: 'Делает орудия из дерева и железа.' },
  trader: { name: 'Торговец', color: '#a64a4a', hat: '#d9b44a', desc: 'Торгует на рынке, приносит серебро.' },
  volkhv: { name: 'Волхв', color: '#e8e8f0', hat: '#cfd8e6', desc: 'Общается с духами, добывает духовную силу.' },
  sentry: { name: 'Часовой', color: '#7d8a62', hat: '#5a4a3a', desc: 'Несёт службу в дозорной башне. Только с часовым башня стреляет из лука.' },
  warrior: { name: 'Воин', color: '#9a2f2f', hat: '#8a929c', desc: 'Защищает землю.' },
};

export type Need = 'tree' | 'iron' | 'stone' | 'water' | 'game' | 'fertile' | 'flowers' | 'herbs';
export const NEED_TEXT: Record<Need, string> = {
  tree: 'Нужен лес поблизости', iron: 'Нужна железная жила поблизости', stone: 'Нужны каменные россыпи поблизости',
  water: 'Нужен берег водоёма', game: 'В районе должна водиться дичь', fertile: 'Нужна плодородная земля',
  flowers: 'Нужны цветущие луга района', herbs: 'Нужна земля',
};

export type BCat = 'housing' | 'economy' | 'military' | 'magic';
export const CAT_NAME: Record<BCat, string> = { housing: 'Жильё', economy: 'Хозяйство', military: 'Воинское дело', magic: 'Магия' };

export interface BDef {
  id: string; name: string; cat: BCat | 'main' | 'camp'; desc: string; cost: Cost; time: number;
  size: [number, number]; slots: number; prof?: ProfId; housing?: number; storage?: number;
  needs?: Need; hp: number; research?: 'farm' | 'war' | 'spirit' | 'signal'; trains?: string[]; vision?: number;
  /** здание вражеского лагеря (см. camp.ts): не входит в g.buildings, не строится игроком */
  enemy?: boolean; /** неразрушаемая «мебель» лагеря: костёр, стол, ящики */ decor?: boolean; /** сколько факелов нужно, чтобы здание загорелось (по умолчанию — от прочности) */ ignite?: number;
  tower?: boolean; wall?: boolean; gate?: boolean; output?: string; spiritCap?: number; key?: string;
  /** в поселении может стоять только одна такая постройка (рынок) */
  unique?: boolean;
  /** условие «нужна вода» выполнено на всей земле района побережья, а не только у самой кромки воды (рынок) */
  shoreZone?: boolean;
}
/** районы-побережья: «Каменистый берег» большого мира и «Побережье» Первого Града */
export const SHORE_ZONE_KEYS = ['shore', 'beach'];

export const BDEFS: Record<string, BDef> = {
  townhall: { id: 'townhall', name: 'Градница', cat: 'main', desc: 'Сердце поселения. Здесь живут первые поселенцы, хранятся припасы и рождаются новые жители.', cost: {}, time: 1, size: [4, 4], slots: 0, housing: 6, storage: 200, hp: 1000, vision: 22 },
  hut: { id: 'hut', name: 'Крестьянская изба', cat: 'housing', desc: 'Простой бревенчатый дом. +4 места для жителей.', cost: { wood: 25 }, time: 14, size: [2, 2], slots: 0, housing: 4, hp: 220, vision: 10 },
  manor: { id: 'manor', name: 'Усадьба', cat: 'housing', desc: 'Большой двор зажиточной семьи. +8 мест, немного серебра в казну.', cost: { wood: 60, stone: 20 }, time: 32, size: [3, 3], slots: 0, housing: 8, hp: 380, vision: 12 },
  craft: { id: 'craft', name: 'Дом ремесленника', cat: 'housing', desc: 'Мастерская и жильё (+3). Ремесленник делает орудия. Здесь изучается ХОЗЯЙСТВО.', cost: { wood: 50, stone: 10 }, time: 26, size: [2, 3], slots: 1, prof: 'craftsman', housing: 3, hp: 300, research: 'farm', output: 'Орудия', vision: 10 },

  farm: { id: 'farm', name: 'Ферма', cat: 'economy', desc: 'Поле и амбар. Земледельцы выращивают еду. Зависит от плодородия района и сезона.', cost: { wood: 30 }, time: 18, size: [4, 3], slots: 2, prof: 'farmer', needs: 'fertile', hp: 200, output: 'Еда', vision: 10 },
  lodge: { id: 'lodge', name: 'Охотничий двор', cat: 'economy', desc: 'Охотники добывают мясо и шкуры. Нужна дичь в районе.', cost: { wood: 35 }, time: 16, size: [2, 3], slots: 2, prof: 'hunter', needs: 'game', hp: 220, output: 'Еда, меха', vision: 14 },
  sawmill: { id: 'sawmill', name: 'Лесопилка', cat: 'economy', desc: 'Лесорубы валят деревья рядом. Нужен лес.', cost: { wood: 40 }, time: 16, size: [2, 3], slots: 3, prof: 'lumberjack', needs: 'tree', hp: 220, output: 'Дерево', vision: 10 },
  pier: { id: 'pier', name: 'Рыбацкая пристань', cat: 'economy', desc: 'Рыбаки ловят рыбу. Строится у воды.', cost: { wood: 40 }, time: 18, size: [2, 3], slots: 2, prof: 'fisher', needs: 'water', hp: 200, output: 'Еда', vision: 12 },
  quarry: { id: 'quarry', name: 'Каменоломня', cat: 'economy', desc: 'Каменщики добывают камень из россыпей. Нужны орудия.', cost: { wood: 35, tools: 2 }, time: 22, size: [3, 3], slots: 2, prof: 'mason', needs: 'stone', hp: 260, output: 'Камень', vision: 10 },
  mine: { id: 'mine', name: 'Рудник', cat: 'economy', desc: 'Рудокопы добывают железную руду. Нужны орудия.', cost: { wood: 45, tools: 3 }, time: 26, size: [3, 2], slots: 2, prof: 'miner', needs: 'iron', hp: 260, output: 'Железо', vision: 10 },
  apiary: { id: 'apiary', name: 'Пасека', cat: 'economy', desc: 'Колоды с пчёлами. Мёд — ценный торговый товар. Нужны цветущие луга.', cost: { wood: 30 }, time: 16, size: [2, 2], slots: 1, prof: 'farmer', needs: 'flowers', hp: 160, output: 'Мёд', vision: 8 },
  market: { id: 'market', name: 'Рынок', cat: 'economy', desc: 'Торговцы приносят немного серебра. Здесь можно менять товары. Строится в любом месте района побережья (в песочнице — где угодно) и работает не только у воды. Только один на град.', cost: { wood: 60, stone: 10 }, time: 28, size: [3, 3], slots: 2, prof: 'trader', needs: 'water', shoreZone: true, unique: true, hp: 280, output: 'Серебро', vision: 12 },
  warehouse: { id: 'warehouse', name: 'Склад', cat: 'economy', desc: '+150 к вместимости запасов. Рабочие района сдают добычу сюда без потерь.', cost: { wood: 40, stone: 5 }, time: 18, size: [2, 3], slots: 0, storage: 150, hp: 260, vision: 10 },

  barracks: { id: 'barracks', name: 'Казармы', cat: 'military', desc: 'Здесь обучают ополченцев, копейщиков и лучников. Каждый воин — бывший житель.', cost: { wood: 70, stone: 15 }, time: 30, size: [4, 2], slots: 0, hp: 420, trains: ['militia', 'spearman', 'archer'], vision: 12 },
  armory: { id: 'armory', name: 'Оружейная', cat: 'military', desc: 'Куют мечи и бронь. Обучает мечников. Здесь изучается ВОЕННОЕ ДЕЛО.', cost: { wood: 60, stone: 20, iron: 10 }, time: 32, size: [3, 3], slots: 0, hp: 380, trains: ['swordsman'], research: 'war', vision: 10 },
  stable: { id: 'stable', name: 'Терем', cat: 'military', desc: 'Княжий терем. Здесь является на службу Богатырь.', cost: { wood: 80, stone: 20, iron: 15 }, time: 36, size: [2, 3], slots: 0, hp: 380, trains: ['bogatyr'], vision: 12 },
  tower: { id: 'tower', name: 'Дозорная башня', cat: 'military', desc: 'Открывает обзор и сообщает о врагах поблизости.', cost: { wood: 40, stone: 15 }, time: 22, size: [2, 2], slots: 1, prof: 'sentry', hp: 360, tower: true, vision: 24, output: 'Охрана', research: 'signal' },
  palisade: { id: 'palisade', name: 'Частокол', cat: 'military', desc: 'Звено ограды. Враги вынуждены ломать его.', cost: { wood: 6 }, time: 4, size: [1, 1], slots: 0, hp: 160, wall: true, vision: 3 },
  gate: { id: 'gate', name: 'Крепостные ворота', cat: 'military', desc: 'Проход в ограде для ваших; враги вынуждены ломать.', cost: { wood: 25, stone: 5 }, time: 10, size: [2, 1], slots: 0, hp: 260, gate: true, vision: 6 },

  /* ---- лагерь разбойников (public/models/razboi-camp.glb режется на узлы, см. tools/camp/split-camp.mjs и camp.ts) ---- */
  campTowerL: { id: 'campTowerL', name: 'Вышка разбойников', cat: 'camp', desc: 'Дозорная вышка шайки: лучник на площадке видит дальше, чем кажется. Стрелка могут снять только лучники, вышку — только огонь.', cost: {}, time: 1, size: [2, 2], slots: 0, hp: 420, vision: 16, enemy: true, ignite: 4 },
  campTowerR: { id: 'campTowerR', name: 'Вышка разбойников', cat: 'camp', desc: 'Дозорная вышка шайки: лучник на площадке прикрывает лагерь. Стрелка могут снять только лучники, вышку — только огонь.', cost: {}, time: 1, size: [2, 2], slots: 0, hp: 420, vision: 16, enemy: true, ignite: 4 },
  campTentA: { id: 'campTentA', name: 'Палатка разбойников', cat: 'camp', desc: 'Полотняная палатка шайки. Горит хорошо.', cost: {}, time: 1, size: [2, 2], slots: 0, hp: 260, enemy: true, ignite: 3 },
  campTentB: { id: 'campTentB', name: 'Палатка разбойников', cat: 'camp', desc: 'Полотняная палатка шайки. Горит хорошо.', cost: {}, time: 1, size: [2, 2], slots: 0, hp: 260, enemy: true, ignite: 3 },
  campFire: { id: 'campFire', name: 'Костёр разбойников', cat: 'camp', desc: 'Лагерный костёр.', cost: {}, time: 1, size: [1, 1], slots: 0, hp: 9999, enemy: true, decor: true },
  campTable: { id: 'campTable', name: 'Стол', cat: 'camp', desc: 'Лагерный стол.', cost: {}, time: 1, size: [1, 1], slots: 0, hp: 9999, enemy: true, decor: true },
  campCrates: { id: 'campCrates', name: 'Ящики', cat: 'camp', desc: 'Награбленное добро.', cost: {}, time: 1, size: [1, 1], slots: 0, hp: 9999, enemy: true, decor: true },
  campProps: { id: 'campProps', name: 'Лагерный скарб', cat: 'camp', desc: 'Бочки, стойка с оружием, знамя.', cost: {}, time: 1, size: [1, 1], slots: 0, hp: 9999, enemy: true, decor: true },

  idol: { id: 'idol', name: 'Капище', cat: 'magic', desc: 'Резные идолы богов. Волхв приносит дары — духовная сила.', cost: { wood: 40, stone: 10 }, time: 20, size: [2, 2], slots: 1, prof: 'volkhv', hp: 200, output: 'Дух', vision: 10 },
  shrine: { id: 'shrine', name: 'Святилище', cat: 'magic', desc: 'Священное место. Много духовной силы. Здесь изучается ДУХОВНЫЙ ПУТЬ.', cost: { wood: 60, stone: 40, silver: 20 }, time: 34, size: [3, 3], slots: 2, prof: 'volkhv', hp: 320, research: 'spirit', spiritCap: 100, output: 'Дух', vision: 12 },
  volkhvhut: { id: 'volkhvhut', name: 'Изба волхва', cat: 'magic', desc: 'Жильё волхва и ведьмин двор: зелья, обереги, редкие рецепты.', cost: { wood: 45, silver: 15 }, time: 24, size: [2, 2], slots: 2, prof: 'volkhv', housing: 1, hp: 240, output: 'Дух, зелья', vision: 10 },
};
export const BUILD_ORDER: string[] = ['hut', 'manor', 'craft', 'farm', 'lodge', 'sawmill', 'pier', 'quarry', 'mine', 'apiary', 'market', 'warehouse', 'barracks', 'armory', 'stable', 'tower', 'palisade', 'gate', 'idol', 'shrine', 'volkhvhut'];

/** Постройки, доступные с самого начала. Остальные открывает сюжет (пристань и пасеку — захват земель, рынок — Первый Град); закрытые остаются в меню серыми. */
export const BASE_BUILDINGS: string[] = ['hut', 'farm', 'sawmill', 'quarry', 'barracks', 'tower'];

export interface UDef {
  id: string; name: string; hp: number; dmg: number; range: number; speed: number; armor: number; cd: number; vision: number;
  upkeep: number; silverUp: number; cost: Cost; train: number; at?: string; ranged?: boolean; desc: string; portrait: string; beast?: boolean; scale?: number;
}
export const UDEFS: Record<string, UDef> = {
  villager: { id: 'villager', name: 'Крестьянин', hp: 25, dmg: 2, range: 1.6, speed: 3.1, armor: 0, cd: 1.2, vision: 11, upkeep: 1, silverUp: 0, cost: {}, train: 0, desc: 'Житель поселения.', portrait: 'woman' },
  militia: { id: 'militia', name: 'Ополченец', hp: 45, dmg: 6, range: 1.8, speed: 3.3, armor: 1, cd: 1.0, vision: 12, upkeep: 1.2, silverUp: 0.002, cost: { wood: 15, food: 10 }, train: 9, at: 'barracks', desc: 'Крестьянин с вилами и щитом. Дёшев.', portrait: 'woodcutter' },
  spearman: { id: 'spearman', name: 'Копейщик', hp: 60, dmg: 8, range: 2.4, speed: 3.3, armor: 2, cd: 1.1, vision: 12, upkeep: 1.3, silverUp: 0.004, cost: { wood: 25, iron: 5, food: 10 }, train: 12, at: 'barracks', beast: true, desc: 'Длинное копьё: +40% урона по зверям.', portrait: 'druzhinnik' },
  archer: { id: 'archer', name: 'Лучник', hp: 36, dmg: 7, range: 11, speed: 3.3, armor: 0.5, cd: 1.4, vision: 15, upkeep: 1.2, silverUp: 0.004, cost: { wood: 30, fur: 1, food: 10 }, train: 12, at: 'barracks', ranged: true, desc: 'Бьёт издалека. Хрупкий.', portrait: 'hunter' },
  swordsman: { id: 'swordsman', name: 'Мечник', hp: 80, dmg: 11, range: 1.9, speed: 3.2, armor: 3.5, cd: 1.0, vision: 12, upkeep: 1.4, silverUp: 0.006, cost: { iron: 25, silver: 10, food: 10 }, train: 15, at: 'armory', desc: 'Тяжёлая пехота в кольчуге.', portrait: 'druzhinnik' },
  bogatyr: { id: 'bogatyr', name: 'Богатырь', hp: 200, dmg: 20, range: 2.2, speed: 4.0, armor: 5, cd: 1.1, vision: 14, upkeep: 2, silverUp: 0.012, cost: { iron: 40, silver: 40, honey: 5, food: 20 }, train: 22, at: 'stable', desc: 'Могучий витязь на коне: сметает врагов.', portrait: 'bogatyr', scale: 1.25 },
  druzhinnik: { id: 'druzhinnik', name: 'Княжий дружинник', hp: 95, dmg: 11, range: 1.9, speed: 3.4, armor: 3, cd: 1.0, vision: 14, upkeep: 1.3, silverUp: 0, cost: {}, train: 0, desc: 'Верный воин князя.', portrait: 'druzhinnik' },
  wolf: { id: 'wolf', name: 'Волк', hp: 34, dmg: 5, range: 1.6, speed: 4.6, armor: 0, cd: 0.9, vision: 11, upkeep: 0, silverUp: 0, cost: {}, train: 0, beast: true, desc: 'Серый хищник лесов.', portrait: 'wolf' },
  bear: { id: 'bear', name: 'Медведь', hp: 170, dmg: 16, range: 2.0, speed: 3.6, armor: 2, cd: 1.3, vision: 11, upkeep: 0, silverUp: 0, cost: {}, train: 0, beast: true, desc: 'Хозяин горных пещер. Опасен.', portrait: 'bear', scale: 1.4 },
  deer: { id: 'deer', name: 'Олень', hp: 30, dmg: 0, range: 0, speed: 5, armor: 0, cd: 1, vision: 12, upkeep: 0, silverUp: 0, cost: {}, train: 0, beast: true, desc: 'Пугливая дичь.', portrait: 'deer' },
  boar: { id: 'boar', name: 'Кабан', hp: 50, dmg: 7, range: 1.6, speed: 4.2, armor: 1, cd: 1.2, vision: 8, upkeep: 0, silverUp: 0, cost: {}, train: 0, beast: true, desc: 'Свирепеет, если его ранить.', portrait: 'boar' },
  bandit: { id: 'bandit', name: 'Разбойник', hp: 48, dmg: 7, range: 1.8, speed: 3.4, armor: 1.5, cd: 1.0, vision: 12, upkeep: 0, silverUp: 0, cost: {}, train: 0, desc: 'Лихой человек с топором.', portrait: 'bandit' },
  banditarcher: { id: 'banditarcher', name: 'Разбойник-стрелок', hp: 32, dmg: 6, range: 10, speed: 3.3, armor: 0.5, cd: 1.5, vision: 14, upkeep: 0, silverUp: 0, cost: {}, train: 0, ranged: true, desc: 'Стреляет из засады.', portrait: 'bandit' },
  ataman: { id: 'ataman', name: 'Атаман', hp: 150, dmg: 14, range: 2, speed: 3.4, armor: 3, cd: 1.0, vision: 14, upkeep: 0, silverUp: 0, cost: {}, train: 0, desc: 'Предводитель шайки.', portrait: 'bandit', scale: 1.2 },
  totem: { id: 'totem', name: 'Тотем разбойников', hp: 320, dmg: 0, range: 0, speed: 0, armor: 2, cd: 1, vision: 0, upkeep: 0, silverUp: 0, cost: {}, train: 0, desc: 'Проклятый столб шайки. Пока он стоит, лагерь не захватить — разрушьте его.', portrait: 'totem' },
  leshy: { id: 'leshy', name: 'Хозяин Рощи', hp: 450, dmg: 22, range: 2.6, speed: 3.2, armor: 4, cd: 1.5, vision: 14, upkeep: 0, silverUp: 0, cost: {}, train: 0, desc: 'Хозяин леса. С ним можно договориться.', portrait: 'leshy', scale: 2.3 },
};
export const PORTRAIT_FALLBACK: Record<string, string> = { deer: '🦌', boar: '🐗' };

export interface TechDef { id: string; branch: 'farm' | 'war' | 'spirit' | 'signal'; name: string; desc: string; cost: Cost; time: number; req?: string; icon: string }
export const TECHS: TechDef[] = [
  { id: 'plow', branch: 'farm', name: 'Железный плуг', desc: '+25% еды с ферм', cost: { wood: 40, tools: 2 }, time: 45, icon: '🌾' },
  { id: 'barns', branch: 'farm', name: 'Просторные амбары', desc: '+150 к вместимости запасов', cost: { wood: 60, stone: 15 }, time: 50, icon: '🏚️' },
  { id: 'hunt', branch: 'farm', name: 'Охотничьи луки', desc: '+30% добычи охотников', cost: { wood: 30, tools: 2 }, time: 45, icon: '🏹' },
  { id: 'thrift', branch: 'farm', name: 'Запасливость', desc: '−15% потребления еды', cost: { food: 40, wood: 30 }, time: 55, req: 'barns', icon: '🍞' },
  { id: 'weapons', branch: 'war', name: 'Закалённое оружие', desc: '+20% урона воинов', cost: { iron: 15, tools: 1 }, time: 50, icon: '⚔️' },
  { id: 'armor', branch: 'war', name: 'Кольчужная броня', desc: '+2 к броне воинов', cost: { iron: 20, wood: 20 }, time: 55, icon: '🛡️' },
  { id: 'vigor', branch: 'war', name: 'Крепкие ратники', desc: '+25% здоровья воинов', cost: { food: 40, iron: 10 }, time: 50, icon: '❤️' },
  { id: 'drill', branch: 'war', name: 'Дружинная выучка', desc: '+10% скорости, −25% содержания дружины', cost: { silver: 30, iron: 10 }, time: 55, req: 'weapons', icon: '🚩' },
  { id: 'respect', branch: 'spirit', name: 'Почтение духов', desc: '+40% духовной силы', cost: { silver: 25, honey: 2 }, time: 45, icon: '🕯️' },
  { id: 'ancestors', branch: 'spirit', name: 'Благословение предков', desc: '+10% ко всей добыче', cost: { spirit: 15, honey: 2 }, time: 55, req: 'respect', icon: '☀️' },
  { id: 'peace', branch: 'spirit', name: 'Договор с лесом', desc: 'Звери и духи менее агрессивны (−40% радиус)', cost: { spirit: 10 }, time: 40, icon: '🌲' },
  { id: 'beacon', branch: 'signal', name: 'Сигнальный огонь', desc: 'Когда враги входят на нашу землю, на башне вспыхивает огонь, и все воины на ваших землях спешат на защиту', cost: { wood: 50, stone: 15 }, time: 40, icon: '🔥' },
  { id: 'rites', branch: 'spirit', name: 'Тайные обряды', desc: 'Открывает ритуал «Покровительство духов»', cost: { spirit: 20, silver: 20 }, time: 60, req: 'respect', icon: '🔮' },
];

export interface ZoneDef {
  id: number; key: string; name: string; cx: number; cz: number; weight: number; color: [number, number, number];
  treeDensity: number; treeKind: 'pine' | 'broad' | 'mixed' | 'dead'; fertility: number; game: boolean; flowers: boolean;
  slots: number; cost: number; needsClear: boolean; magic: number; desc: string; threat: string; features: string[];
  treeClear: number;
}
export const ZONES: ZoneDef[] = [
  { id: 0, key: 'start', name: 'Стоянка переселенцев', cx: 40, cz: 62, weight: 1.15, color: [0.43, 0.62, 0.24], treeDensity: 0.14, treeKind: 'mixed', fertility: 1, game: true, flowers: false, slots: 16, cost: 0, needsClear: false, magic: 1, desc: 'Холм с ключом у леса. Здесь вы основали новое поселение.', threat: 'Тихо', features: ['Плодородная земля', 'Немного дичи', 'Камни'], treeClear: 12 },
  { id: 1, key: 'berry', name: 'Ягодная поляна', cx: 38, cz: 24, weight: 1, color: [0.56, 0.74, 0.28], treeDensity: 0.12, treeKind: 'broad', fertility: 1.4, game: false, flowers: true, slots: 6, cost: 30, needsClear: false, magic: 1, desc: 'Цветущий луг с ягодниками, грибами и дикими пчёлами. Поля здесь плодороднее.', threat: 'Безопасно', features: ['Плодородие ×1.4', 'Цветы для пасеки', 'Ягоды и грибы'], treeClear: 6 },
  { id: 2, key: 'pine', name: 'Сосновый бор', cx: 78, cz: 72, weight: 1.15, color: [0.22, 0.45, 0.24], treeDensity: 0.62, treeKind: 'pine', fertility: 0, game: true, flowers: false, slots: 6, cost: 40, needsClear: true, magic: 1, desc: 'Густой бор, богатый дичью. В глубине слышен волчий вой.', threat: 'Волчья стая', features: ['Много дерева', 'Олени и кабаны', 'Волчье логово'], treeClear: 0 },
  { id: 3, key: 'iron', name: 'Железные горы', cx: 80, cz: 28, weight: 1, color: [0.5, 0.46, 0.4], treeDensity: 0.1, treeKind: 'pine', fertility: 0, game: false, flowers: false, slots: 6, cost: 50, needsClear: true, magic: 1, desc: 'Скалистые кряжи с рудными жилами. В пещере хозяйничает медведь.', threat: 'Медведь', features: ['Железная руда', 'Камень', 'Пещера медведя'], treeClear: 0 },
  { id: 4, key: 'shore', name: 'Каменистый берег', cx: 34, cz: 92, weight: 1, color: [0.62, 0.6, 0.48], treeDensity: 0.07, treeKind: 'mixed', fertility: 0, game: false, flowers: false, slots: 6, cost: 40, needsClear: false, magic: 1, desc: 'Галечный берег залива, много валунов и рыбы.', threat: 'Безопасно', features: ['Рыба', 'Камень', 'Залив'], treeClear: 0 },
  { id: 5, key: 'swamp', name: 'Мшистое болото', cx: 122, cz: 92, weight: 0.95, color: [0.36, 0.42, 0.22], treeDensity: 0.18, treeKind: 'dead', fertility: 0, game: false, flowers: false, slots: 4, cost: 60, needsClear: false, magic: 1.6, desc: 'Топи, туман и огоньки. Здесь растут редкие травы для зелий.', threat: 'Кикимора (дремлет)', features: ['Алхимические травы', 'Духовная сила ×1.6'], treeClear: 0 },
  { id: 6, key: 'leshy', name: 'Древняя чаща', cx: 114, cz: 56, weight: 1.05, color: [0.12, 0.34, 0.26], treeDensity: 0.5, treeKind: 'broad', fertility: 0, game: true, flowers: false, slots: 3, cost: 70, needsClear: true, magic: 1.4, desc: 'Исполинские дубы и священная роща. Это владения Хозяина Рощи.', threat: 'Хозяин Рощи', features: ['Священная роща', 'Дерево', 'Духовная сила ×1.4'], treeClear: 0 },
  { id: 7, key: 'bandits', name: 'Лагерь разбойников', cx: 116, cz: 20, weight: 0.95, color: [0.5, 0.4, 0.28], treeDensity: 0.1, treeKind: 'pine', fertility: 0, game: false, flowers: false, slots: 6, cost: 80, needsClear: true, magic: 1, desc: 'Укреплённая стоянка шайки, что промышляет на тропах.', threat: 'Разбойники', features: ['Шайка атамана', 'Награбленное', 'Тотем разбойников'], treeClear: 0 },
  { id: 8, key: 'shrine', name: 'Заброшенное капище', cx: 146, cz: 62, weight: 0.85, color: [0.42, 0.5, 0.4], treeDensity: 0.14, treeKind: 'broad', fertility: 0, game: false, flowers: false, slots: 3, cost: 0, needsClear: false, magic: 2, desc: 'Древние идолы и алтарь, скрытые за волшебной завесой.', threat: 'Запечатано', features: ['Древний алтарь', 'Артефакт'], treeClear: 0 },
];

export const SEASONS = ['Весна', 'Лето', 'Осень', 'Зима'];
/* Время идёт быстрее: сутки = 2 минуты, сезон = 3 суток (раньше сутки были 24 минуты, а сезон всего 4.5 — сезоны менялись быстрее дней). */
export const DAY_LEN = 120; // секунд на сутки
export const SEASON_DAYS = 3; // суток в сезоне
export const SEASON_LEN = DAY_LEN * SEASON_DAYS; // 6 минут на сезон, год — 24 минуты
export const START_HOUR = 8;
/** Год = 4 сезона (24 минуты реального времени на скорости ×1). Календарь мира — в секундах от прибытия: год 1 — обучение. */
export const YEAR_LEN = SEASON_LEN * 4;
/** Сезонные множители добычи и расхода (одни и те же для игры и для подсчёта годов на карте земель — worldSim.ts).
 *  Порядок сезонов: весна, лето, осень, зима. */
export type SeasonKind = 'farm' | 'wood' | 'hunt' | 'fish' | 'eat' | 'grow' | 'move';
export function seasonMulOf(kind: SeasonKind, season: number): number {
  const s = ((Math.floor(season) % 4) + 4) % 4;
  switch (kind) {
    case 'farm': return [1.0, 1.35, 1.0, 0.18][s];
    case 'wood': return [1, 1.1, 1, 0.8][s];
    case 'hunt': return [1, 1, 1.1, 0.9][s];
    case 'fish': return [1, 1.1, 1, 0.7][s];
    case 'eat': return [1, 0.95, 1, 1.5][s];
    case 'grow': return [1.2, 1, 0.9, 0.45][s];
    case 'move': return [1, 1, 1, 0.9][s];
  }
}

export const TRADE_PRICES: Partial<Record<Res, { buy: number; sell: number }>> = {
  food: { buy: 1.4, sell: 0.5 }, wood: { buy: 1.2, sell: 0.4 }, stone: { buy: 2, sell: 0.8 }, iron: { buy: 3.5, sell: 1.6 },
  honey: { buy: 6, sell: 3 }, fur: { buy: 5, sell: 2.5 },
};

/* ---------- женские формы названий ---------- */
export const PROF_F: Record<ProfId, string> = {
  free: 'Крестьянка', farmer: 'Земледелка', lumberjack: 'Лесорубка', hunter: 'Охотница', fisher: 'Рыбачка', mason: 'Каменщица',
  miner: 'Рудокопка', craftsman: 'Ремесленница', trader: 'Торговка', volkhv: 'Ведунья', sentry: 'Часовая', warrior: 'Воительница',
};
export const UNIT_F: Record<string, string> = {
  militia: 'Ополченка', spearman: 'Копейщица', archer: 'Лучница', swordsman: 'Мечница', bogatyr: 'Поляница', druzhinnik: 'Княжья дружинница',
};
export function profTitle(prof: ProfId, female: boolean) { return female ? PROF_F[prof] : PROFS[prof].name; }
export function unitTitle(kind: string, prof: ProfId, female: boolean) {
  if (kind === 'villager') return profTitle(prof, female);
  return female && UNIT_F[kind] ? UNIT_F[kind] : UDEFS[kind].name;
}

/* ---------- Обучающая карта ----------
   Мир один и тот же (160×110), но «обучающий» режим подменяет список районов на месте (ZONES — общий массив, его читают все модули)
   и включает MAPCFG.tutorial: берег моря на западе, поле с редкими деревьями в центре и сплошной лес вокруг. */
/** tutorial — карта обучения (берег + поляна); free — та же карта, но без сценария обучения: «Первый Град», в котором можно играть дальше */
export const MAPCFG: { tutorial: boolean; free: boolean; sandbox: null | 'grad' | 'grove' } = { tutorial: false, free: false, sandbox: null };
const tz = (id: number, key: string, name: string, cx: number, cz: number, weight: number, color: [number, number, number], o: Partial<ZoneDef> = {}): ZoneDef => ({
  id, key, name, cx, cz, weight, color, treeDensity: 0.62, treeKind: 'pine', fertility: 0, game: false, flowers: false, slots: 0, cost: 0, needsClear: false, magic: 1,
  desc: 'Дремучий лес. Пройти здесь пока нельзя.', threat: 'Неизвестно', features: ['Лес'], treeClear: 0, ...o,
});
export const TUT_ZONES: ZoneDef[] = [
  tz(0, 'beach', 'Побережье', 40, 56, 1.0, [0.7, 0.64, 0.45], { treeDensity: 0.03, treeKind: 'mixed', slots: 8, desc: 'Песчаный берег, куда вас вынесло течением.', threat: 'Тихо', features: ['Море', 'Ладья'] }),
  tz(1, 'field', 'Лесная поляна', 84, 56, 1.1, [0.5, 0.69, 0.25], { treeDensity: 0.22, treeKind: 'broad', fertility: 1.2, game: true, flowers: true, slots: 12, treeClear: 9, desc: 'Широкая поляна среди леса: плодородная земля, редкие дубы и россыпи камня.', threat: 'Тихо', features: ['Плодородная земля', 'Камень', 'Лес'] }),
  tz(2, 'forestN', 'Северная чаща', 66, 14, 1.0, [0.16, 0.4, 0.22]),
  tz(3, 'forestS', 'Южная чаща', 66, 98, 1.0, [0.16, 0.4, 0.22]),
  tz(4, 'forestE', 'Восточный бор', 140, 56, 1.0, [0.18, 0.4, 0.24]),
  tz(5, 'forestNE', 'Северо-восточный бор', 114, 14, 1.0, [0.17, 0.38, 0.22]),
  tz(6, 'forestSE', 'Юго-восточный бор', 114, 98, 1.0, [0.17, 0.38, 0.22]),
  tz(7, 'forestNW', 'Прибрежная чаща (север)', 34, 12, 1.0, [0.2, 0.42, 0.24], { treeKind: 'mixed' }),
  tz(8, 'forestSW', 'Прибрежная чаща (юг)', 34, 100, 1.0, [0.2, 0.42, 0.24], { treeKind: 'mixed' }),
];
/* ---------- Песочница ----------
   «grad» — карта Первого Града (побережье, поляна и лес вокруг), все районы открыты для захвата; в лесах — лагерь разбойников (район 5) и пещера волков (район 6).
   «grove» — большая карта с рощей (Новая земля): те же районы, что в сюжетной игре, но без сюжета, только задачи. */
export const SB_GRAD_BANDITS = { x: 114, z: 16 };
export const SB_GRAD_DEN = { x: 112, z: 96 };
export const SB_GRAD_ZONES: ZoneDef[] = [
  tz(0, 'beach', 'Побережье', 40, 56, 1.0, [0.7, 0.64, 0.45], { treeDensity: 0.03, treeKind: 'mixed', slots: 10, desc: 'Песчаный берег, у которого стоит Первый Град. Здесь можно ловить рыбу и торговать.', threat: 'Тихо', features: ['Море', 'Рыба', 'Рынок'] }),
  tz(1, 'field', 'Лесная поляна', 84, 56, 1.1, [0.5, 0.69, 0.25], { treeDensity: 0.22, treeKind: 'broad', fertility: 1.2, game: true, flowers: true, slots: 12, treeClear: 9, desc: 'Широкая поляна среди леса: плодородная земля, редкие дубы и россыпи камня.', threat: 'Тихо', features: ['Плодородная земля', 'Камень', 'Лес'] }),
  tz(2, 'forestN', 'Северная чаща', 66, 14, 1.0, [0.16, 0.4, 0.22], { slots: 6, cost: 30, game: true, desc: 'Густой лес с каменными россыпями. Много дерева и дичи.', threat: 'Тихо', features: ['Много дерева', 'Дичь', 'Камень'] }),
  tz(3, 'forestS', 'Южная чаща', 66, 98, 1.0, [0.16, 0.4, 0.22], { slots: 6, cost: 30, game: true, flowers: true, treeDensity: 0.4, treeKind: 'broad', desc: 'Светлый лиственный лес с полянами цветов и дичью.', threat: 'Тихо', features: ['Дерево', 'Дичь', 'Цветущие луга'] }),
  tz(4, 'forestE', 'Восточный бор', 140, 56, 1.0, [0.18, 0.4, 0.24], { slots: 6, cost: 50, desc: 'Бор у подножия скал: железная руда и камень.', threat: 'Тихо', features: ['Железная руда', 'Камень'] }),
  tz(5, 'bandits', 'Лагерь разбойников', 114, 16, 1.0, [0.5, 0.4, 0.28], { treeDensity: 0.1, treeKind: 'pine', slots: 6, cost: 60, needsClear: true, treeClear: 0, desc: 'Укреплённая стоянка шайки, что промышляет на тропах. Пока цел их тотем, лагерь не взять.', threat: 'Разбойники', features: ['Шайка атамана', 'Тотем разбойников'] }),
  tz(6, 'wolves', 'Волчья пещера', 112, 96, 1.0, [0.17, 0.38, 0.22], { treeDensity: 0.3, slots: 5, cost: 50, needsClear: true, game: true, desc: 'Глухой бор с пещерой, где обосновалась волчья стая.', threat: 'Волчья стая', features: ['Волчье логово', 'Дичь', 'Дерево'] }),
  tz(7, 'forestNW', 'Прибрежная чаща (север)', 34, 12, 1.0, [0.2, 0.42, 0.24], { treeKind: 'mixed', treeDensity: 0.3, slots: 5, cost: 30, game: true, desc: 'Лес у северного берега: дерево и звери.', threat: 'Тихо', features: ['Дерево', 'Дичь'] }),
  tz(8, 'forestSW', 'Прибрежная чаща (юг)', 34, 100, 1.0, [0.2, 0.42, 0.24], { treeKind: 'mixed', treeDensity: 0.3, slots: 5, cost: 30, desc: 'Лес у южного берега с галечными отмелями.', threat: 'Тихо', features: ['Дерево', 'Камень'] }),
];
/** район лагеря разбойников и пещеры волков / Хозяина Рощи: на большой карте — 7 и 6, на карте Первого Града в песочнице — 5 и 6 */
export const banditZoneId = () => (MAPCFG.sandbox === 'grad' ? 5 : 7);
export const leshyZoneId = () => (MAPCFG.tutorial ? -1 : 6);
export function enableSandbox(map: 'grad' | 'grove') {
  if (map === 'grad') { MAPCFG.tutorial = true; MAPCFG.free = true; ZONES.splice(0, ZONES.length, ...SB_GRAD_ZONES); }
  else { MAPCFG.tutorial = false; MAPCFG.free = false; ZONES.splice(0, ZONES.length, ...BASE_ZONES); }
  MAPCFG.sandbox = map;
}

/** подменить районы обучающими (вызывать до создания Game) */
export function enableTutorialMap(free = false) { MAPCFG.sandbox = null; MAPCFG.tutorial = true; MAPCFG.free = free; ZONES.splice(0, ZONES.length, ...TUT_ZONES); }

/** Снимок большого мира, каким он был при загрузке модуля. Обстановка обучения подменяет ZONES
 *  НА МЕСТЕ, поэтому, когда в том же окне потом играют обычное поселение (вход с карты земель
 *  без перезагрузки страницы), её нужно вернуть — иначе большой мир построится по карте обучения. */
const BASE_ZONES = ZONES.slice();

/** Обычный большой мир: снимаем настройки обучающего лагеря. */
export function resetMapConfig() {
  MAPCFG.tutorial = false; MAPCFG.free = false; MAPCFG.sandbox = null;
  ZONES.splice(0, ZONES.length, ...BASE_ZONES);
}
