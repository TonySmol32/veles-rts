import { _t } from '../i18n';
export type Res = 'food' | 'wood' | 'stone' | 'iron' | 'silver' | 'honey' | 'fur' | 'spirit' | 'tools';
export type Cost = Partial<Record<Res, number>>;
export type Season = 0 | 1 | 2 | 3;

export const RES_LIST: { id: Res; name: string; color: string; hint: string }[] = [
  { id: 'food', name: _t('Еда'), color: '#f2b34a', hint: _t('Кормит жителей и воинов. Зимой расход выше.') },
  { id: 'wood', name: _t('Дерево'), color: '#b9824a', hint: _t('Стройка, инструменты, укрепления.') },
  { id: 'stone', name: _t('Камень'), color: '#aab4c0', hint: _t('Улучшение зданий, крепкие постройки.') },
  { id: 'iron', name: _t('Железо'), color: '#8fa6c9', hint: _t('Оружие, броня, инструменты.') },
  { id: 'silver', name: _t('Серебро'), color: '#e6edf5', hint: _t('Захват земель, торговля, содержание дружины.') },
  { id: 'honey', name: _t('Мёд'), color: '#ffc928', hint: _t('Торговый ресурс и угощение для духов.') },
  { id: 'fur', name: _t('Меха'), color: '#c98f68', hint: _t('Торговля и улучшения.') },
  { id: 'spirit', name: _t('Дух'), color: '#9fe3ff', hint: _t('Духовная сила: обряды и духовный путь.') },
  { id: 'tools', name: _t('Орудия'), color: '#d6c28a', hint: _t('Инструменты ремесленников для добывающих построек.') },
];
export const RES_NAME: Record<Res, string> = Object.fromEntries(RES_LIST.map(r => [r.id, r.name])) as any;

export const START_RES: Record<Res, number> = {
  food: 80, wood: 100, stone: 30, iron: 10, silver: 70, honey: 5, fur: 0, spirit: 0, tools: 3,
};
export const BASE_CAP = 200;

export type ProfId = 'free' | 'farmer' | 'lumberjack' | 'hunter' | 'fisher' | 'mason' | 'miner' | 'craftsman' | 'trader' | 'volkhv' | 'sentry' | 'warrior';
export const PROFS: Record<ProfId, { name: string; color: string; hat: string; desc: string }> = {
  free: { name: _t('Крестьянин'), color: '#e8e1cf', hat: '#c9b99a', desc: _t('Свободный житель: строит и ждёт назначения.') },
  farmer: { name: _t('Земледелец'), color: '#e9dcb0', hat: '#d4b45c', desc: _t('Растит хлеб на ферме, собирает мёд на пасеке.') },
  lumberjack: { name: _t('Лесоруб'), color: '#cdbfa0', hat: '#7a5a3a', desc: _t('Рубит деревья вокруг лесопилки.') },
  hunter: { name: _t('Охотник'), color: '#7d8a5a', hat: '#5b4630', desc: _t('Выслеживает дичь, приносит мясо и шкуры.') },
  fisher: { name: _t('Рыбак'), color: '#7aa3b8', hat: '#c9b06a', desc: _t('Ловит рыбу у воды.') },
  mason: { name: _t('Каменщик'), color: '#b8b8c0', hat: '#8a8a92', desc: _t('Добывает камень в каменоломне.') },
  miner: { name: _t('Рудокоп'), color: '#8d7a6a', hat: '#4a4a52', desc: _t('Добывает железную руду.') },
  craftsman: { name: _t('Ремесленник'), color: '#b87a4a', hat: '#6a4a2a', desc: _t('Делает орудия из дерева и железа.') },
  trader: { name: _t('Торговец'), color: '#a64a4a', hat: '#d9b44a', desc: _t('Торгует на рынке, приносит серебро.') },
  volkhv: { name: _t('Волхв'), color: '#e8e8f0', hat: '#cfd8e6', desc: _t('Общается с духами, добывает духовную силу.') },
  sentry: { name: _t('Часовой'), color: '#7d8a62', hat: '#5a4a3a', desc: _t('Несёт службу в дозорной башне. Только с часовым башня стреляет из лука.') },
  warrior: { name: _t('Воин'), color: '#9a2f2f', hat: '#8a929c', desc: _t('Защищает землю.') },
};

export type Need = 'tree' | 'iron' | 'stone' | 'water' | 'game' | 'fertile' | 'flowers' | 'herbs';
export const NEED_TEXT: Record<Need, string> = {
  tree: _t('Нужен лес поблизости'), iron: _t('Нужна железная жила поблизости'), stone: _t('Нужны каменные россыпи поблизости'),
  water: _t('Нужен берег водоёма'), game: _t('В районе должна водиться дичь'), fertile: _t('Нужна плодородная земля'),
  flowers: _t('Нужны цветущие луга района'), herbs: _t('Нужна земля'),
};

export type BCat = 'housing' | 'economy' | 'military' | 'magic';
export const CAT_NAME: Record<BCat, string> = { housing: _t('Жильё'), economy: _t('Хозяйство'), military: _t('Воинское дело'), magic: _t('Магия') };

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
  townhall: { id: 'townhall', name: _t('Градница'), cat: 'main', desc: _t('Сердце поселения. Здесь живут первые поселенцы, хранятся припасы и рождаются новые жители.'), cost: {}, time: 1, size: [4, 4], slots: 0, housing: 6, storage: 200, hp: 1000, vision: 22 },
  hut: { id: 'hut', name: _t('Крестьянская изба'), cat: 'housing', desc: _t('Простой бревенчатый дом. +4 места для жителей.'), cost: { wood: 25 }, time: 14, size: [2, 2], slots: 0, housing: 4, hp: 220, vision: 10 },
  manor: { id: 'manor', name: _t('Усадьба'), cat: 'housing', desc: _t('Большой двор зажиточной семьи. +8 мест, немного серебра в казну.'), cost: { wood: 60, stone: 20 }, time: 32, size: [3, 3], slots: 0, housing: 8, hp: 380, vision: 12 },
  craft: { id: 'craft', name: _t('Дом ремесленника'), cat: 'housing', desc: _t('Мастерская и жильё (+3). Ремесленник делает орудия. Здесь изучается ХОЗЯЙСТВО.'), cost: { wood: 50, stone: 10 }, time: 26, size: [2, 3], slots: 1, prof: 'craftsman', housing: 3, hp: 300, research: 'farm', output: _t('Орудия'), vision: 10 },

  farm: { id: 'farm', name: _t('Ферма'), cat: 'economy', desc: _t('Поле и амбар. Земледельцы выращивают еду. Зависит от плодородия района и сезона.'), cost: { wood: 30 }, time: 18, size: [4, 3], slots: 2, prof: 'farmer', needs: 'fertile', hp: 200, output: _t('Еда'), vision: 10 },
  lodge: { id: 'lodge', name: _t('Охотничий двор'), cat: 'economy', desc: _t('Охотники добывают мясо и шкуры. Нужна дичь в районе.'), cost: { wood: 35 }, time: 16, size: [2, 3], slots: 2, prof: 'hunter', needs: 'game', hp: 220, output: _t('Еда, меха'), vision: 14 },
  sawmill: { id: 'sawmill', name: _t('Лесопилка'), cat: 'economy', desc: _t('Лесорубы валят деревья рядом. Нужен лес.'), cost: { wood: 40 }, time: 16, size: [2, 3], slots: 3, prof: 'lumberjack', needs: 'tree', hp: 220, output: _t('Дерево'), vision: 10 },
  pier: { id: 'pier', name: _t('Рыбацкая пристань'), cat: 'economy', desc: _t('Рыбаки ловят рыбу. Строится у воды.'), cost: { wood: 40 }, time: 18, size: [2, 3], slots: 2, prof: 'fisher', needs: 'water', hp: 200, output: _t('Еда'), vision: 12 },
  quarry: { id: 'quarry', name: _t('Каменоломня'), cat: 'economy', desc: _t('Каменщики добывают камень из россыпей. Нужны орудия.'), cost: { wood: 35, tools: 2 }, time: 22, size: [3, 3], slots: 2, prof: 'mason', needs: 'stone', hp: 260, output: _t('Камень'), vision: 10 },
  mine: { id: 'mine', name: _t('Рудник'), cat: 'economy', desc: _t('Рудокопы добывают железную руду. Нужны орудия.'), cost: { wood: 45, tools: 3 }, time: 26, size: [3, 2], slots: 2, prof: 'miner', needs: 'iron', hp: 260, output: _t('Железо'), vision: 10 },
  apiary: { id: 'apiary', name: _t('Пасека'), cat: 'economy', desc: _t('Колоды с пчёлами. Мёд — ценный торговый товар. Нужны цветущие луга.'), cost: { wood: 30 }, time: 16, size: [2, 2], slots: 1, prof: 'farmer', needs: 'flowers', hp: 160, output: _t('Мёд'), vision: 8 },
  market: { id: 'market', name: _t('Рынок'), cat: 'economy', desc: _t('Торговцы приносят немного серебра. Здесь можно менять товары. Строится на побережье (в Первом Граде — на золотой отметке рядом с будущей торговой пристанью, в песочнице — где угодно) и работает не только у воды. Только один на град.'), cost: { wood: 60, stone: 10 }, time: 28, size: [3, 3], slots: 2, prof: 'trader', needs: 'water', shoreZone: true, unique: true, hp: 280, output: _t('Серебро'), vision: 12 },
  tradepier: { id: 'tradepier', name: _t('Торговая пристань'), cat: 'economy', desc: _t('Большая пристань с рынком и постоялым двором: к ней причаливают ладьи заморских гостей. Рынок приносит втрое больше серебра, а казна вмещает больше. Строится вручную: ресурсы нужно свозить на стройку самим.'), cost: { iron: 200, wood: 600, stone: 300 }, time: 1, size: [5, 4], slots: 0, unique: true, hp: 900, vision: 22, output: _t('Серебро') },
  warehouse: { id: 'warehouse', name: _t('Склад'), cat: 'economy', desc: _t('+150 к вместимости запасов. Рабочие района сдают добычу сюда без потерь.'), cost: { wood: 40, stone: 5 }, time: 18, size: [2, 3], slots: 0, storage: 150, hp: 260, vision: 10 },

  barracks: { id: 'barracks', name: _t('Казармы'), cat: 'military', desc: _t('Здесь обучают ополченцев, копейщиков и лучников. Каждый воин — бывший житель.'), cost: { wood: 70, stone: 15 }, time: 30, size: [4, 2], slots: 0, hp: 420, trains: ['militia', 'spearman', 'archer'], vision: 12 },
  armory: { id: 'armory', name: _t('Оружейная'), cat: 'military', desc: _t('Куют мечи и бронь. Обучает мечников. Здесь изучается ВОЕННОЕ ДЕЛО.'), cost: { wood: 60, stone: 20, iron: 10 }, time: 32, size: [3, 3], slots: 0, hp: 380, trains: ['swordsman'], research: 'war', vision: 10 },
  stable: { id: 'stable', name: _t('Терем'), cat: 'military', desc: _t('Княжий терем. Здесь является на службу Богатырь.'), cost: { wood: 80, stone: 20, iron: 15 }, time: 36, size: [2, 3], slots: 0, hp: 380, trains: ['bogatyr'], vision: 12 },
  tower: { id: 'tower', name: _t('Дозорная башня'), cat: 'military', desc: _t('Открывает обзор и сообщает о врагах поблизости.'), cost: { wood: 40, stone: 15 }, time: 22, size: [2, 2], slots: 1, prof: 'sentry', hp: 360, tower: true, vision: 24, output: _t('Охрана'), research: 'signal' },
  palisade: { id: 'palisade', name: _t('Частокол'), cat: 'military', desc: _t('Звено ограды. Враги вынуждены ломать его.'), cost: { wood: 6 }, time: 4, size: [1, 1], slots: 0, hp: 160, wall: true, vision: 3 },
  gate: { id: 'gate', name: _t('Крепостные ворота'), cat: 'military', desc: _t('Проход в ограде для ваших; враги вынуждены ломать.'), cost: { wood: 25, stone: 5 }, time: 10, size: [2, 1], slots: 0, hp: 260, gate: true, vision: 6 },

  /* ---- лагерь разбойников (public/models/razboi-camp.glb режется на узлы, см. tools/camp/split-camp.mjs и camp.ts) ---- */
  campTowerL: { id: 'campTowerL', name: _t('Вышка разбойников'), cat: 'camp', desc: _t('Дозорная вышка шайки: лучник на площадке видит дальше, чем кажется. Стрелка могут снять только лучники, вышку — только огонь.'), cost: {}, time: 1, size: [2, 2], slots: 0, hp: 420, vision: 16, enemy: true, ignite: 4 },
  campTowerR: { id: 'campTowerR', name: _t('Вышка разбойников'), cat: 'camp', desc: _t('Дозорная вышка шайки: лучник на площадке прикрывает лагерь. Стрелка могут снять только лучники, вышку — только огонь.'), cost: {}, time: 1, size: [2, 2], slots: 0, hp: 420, vision: 16, enemy: true, ignite: 4 },
  campTentA: { id: 'campTentA', name: _t('Палатка разбойников'), cat: 'camp', desc: _t('Полотняная палатка шайки. Горит хорошо.'), cost: {}, time: 1, size: [2, 2], slots: 0, hp: 260, enemy: true, ignite: 3 },
  campTentB: { id: 'campTentB', name: _t('Палатка разбойников'), cat: 'camp', desc: _t('Полотняная палатка шайки. Горит хорошо.'), cost: {}, time: 1, size: [2, 2], slots: 0, hp: 260, enemy: true, ignite: 3 },
  campFire: { id: 'campFire', name: _t('Костёр разбойников'), cat: 'camp', desc: _t('Лагерный костёр.'), cost: {}, time: 1, size: [1, 1], slots: 0, hp: 9999, enemy: true, decor: true },
  campTable: { id: 'campTable', name: _t('Стол'), cat: 'camp', desc: _t('Лагерный стол.'), cost: {}, time: 1, size: [1, 1], slots: 0, hp: 9999, enemy: true, decor: true },
  campCrates: { id: 'campCrates', name: _t('Ящики'), cat: 'camp', desc: _t('Награбленное добро.'), cost: {}, time: 1, size: [1, 1], slots: 0, hp: 9999, enemy: true, decor: true },
  campProps: { id: 'campProps', name: _t('Лагерный скарб'), cat: 'camp', desc: _t('Бочки, стойка с оружием, знамя.'), cost: {}, time: 1, size: [1, 1], slots: 0, hp: 9999, enemy: true, decor: true },

  idol: { id: 'idol', name: _t('Капище'), cat: 'magic', desc: _t('Резные идолы богов. Волхв приносит дары — духовная сила.'), cost: { wood: 40, stone: 10 }, time: 20, size: [2, 2], slots: 1, prof: 'volkhv', hp: 200, output: _t('Дух'), vision: 10 },
  shrine: { id: 'shrine', name: _t('Святилище'), cat: 'magic', desc: _t('Священное место. Много духовной силы. Здесь изучается ДУХОВНЫЙ ПУТЬ.'), cost: { wood: 60, stone: 40, silver: 20 }, time: 34, size: [3, 3], slots: 2, prof: 'volkhv', hp: 320, research: 'spirit', spiritCap: 100, output: _t('Дух'), vision: 12 },
  volkhvhut: { id: 'volkhvhut', name: _t('Изба волхва'), cat: 'magic', desc: _t('Жильё волхва и ведьмин двор: зелья, обереги, редкие рецепты.'), cost: { wood: 45, silver: 15 }, time: 24, size: [2, 2], slots: 2, prof: 'volkhv', housing: 1, hp: 240, output: _t('Дух, зелья'), vision: 10 },
};
export const BUILD_ORDER: string[] = ['hut', 'manor', 'craft', 'farm', 'lodge', 'sawmill', 'pier', 'quarry', 'mine', 'apiary', 'market', 'warehouse', 'barracks', 'armory', 'stable', 'tower', 'palisade', 'gate', 'idol', 'shrine', 'volkhvhut'];

/** Постройки, доступные с самого начала. Остальные открывает сюжет (пристань и пасеку — захват земель, рынок — Первый Град); закрытые остаются в меню серыми. */
export const BASE_BUILDINGS: string[] = ['hut', 'farm', 'sawmill', 'quarry'];

export interface UDef {
  id: string; name: string; hp: number; dmg: number; range: number; speed: number; armor: number; cd: number; vision: number;
  upkeep: number; silverUp: number; cost: Cost; train: number; at?: string; ranged?: boolean; desc: string; portrait: string; beast?: boolean; scale?: number;
}
export const UDEFS: Record<string, UDef> = {
  villager: { id: 'villager', name: _t('Крестьянин'), hp: 25, dmg: 2, range: 1.6, speed: 3.1, armor: 0, cd: 1.2, vision: 11, upkeep: 1, silverUp: 0, cost: {}, train: 0, desc: _t('Житель поселения.'), portrait: 'woman' },
  militia: { id: 'militia', name: _t('Ополченец'), hp: 45, dmg: 6, range: 1.8, speed: 3.3, armor: 1, cd: 1.0, vision: 12, upkeep: 1.2, silverUp: 0.002, cost: { wood: 15, food: 10 }, train: 9, at: 'barracks', desc: _t('Крестьянин с вилами и щитом. Дёшев.'), portrait: 'woodcutter' },
  spearman: { id: 'spearman', name: _t('Копейщик'), hp: 60, dmg: 8, range: 2.4, speed: 3.3, armor: 2, cd: 1.1, vision: 12, upkeep: 1.3, silverUp: 0.004, cost: { wood: 25, iron: 5, food: 10 }, train: 12, at: 'barracks', beast: true, desc: _t('Длинное копьё: +40% урона по зверям.'), portrait: 'druzhinnik' },
  archer: { id: 'archer', name: _t('Лучник'), hp: 36, dmg: 7, range: 11, speed: 3.3, armor: 0.5, cd: 1.4, vision: 15, upkeep: 1.2, silverUp: 0.004, cost: { wood: 30, fur: 1, food: 10 }, train: 12, at: 'barracks', ranged: true, desc: _t('Бьёт издалека. Хрупкий.'), portrait: 'hunter' },
  swordsman: { id: 'swordsman', name: _t('Мечник'), hp: 80, dmg: 11, range: 1.9, speed: 3.2, armor: 3.5, cd: 1.0, vision: 12, upkeep: 1.4, silverUp: 0.006, cost: { iron: 25, silver: 10, food: 10 }, train: 15, at: 'armory', desc: _t('Тяжёлая пехота в кольчуге.'), portrait: 'druzhinnik' },
  bogatyr: { id: 'bogatyr', name: _t('Богатырь'), hp: 200, dmg: 20, range: 2.2, speed: 4.0, armor: 5, cd: 1.1, vision: 14, upkeep: 2, silverUp: 0.012, cost: { iron: 40, silver: 40, honey: 5, food: 20 }, train: 22, at: 'stable', desc: _t('Могучий витязь на коне: сметает врагов.'), portrait: 'bogatyr', scale: 1.25 },
  druzhinnik: { id: 'druzhinnik', name: _t('Княжий дружинник'), hp: 95, dmg: 11, range: 1.9, speed: 3.4, armor: 3, cd: 1.0, vision: 14, upkeep: 1.3, silverUp: 0, cost: {}, train: 0, desc: _t('Верный воин князя.'), portrait: 'druzhinnik' },
  wolf: { id: 'wolf', name: _t('Волк'), hp: 34, dmg: 5, range: 1.6, speed: 4.6, armor: 0, cd: 0.9, vision: 11, upkeep: 0, silverUp: 0, cost: {}, train: 0, beast: true, desc: _t('Серый хищник лесов.'), portrait: 'wolf' },
  bear: { id: 'bear', name: _t('Медведь'), hp: 170, dmg: 16, range: 2.0, speed: 3.6, armor: 2, cd: 1.3, vision: 11, upkeep: 0, silverUp: 0, cost: {}, train: 0, beast: true, desc: _t('Хозяин горных пещер. Опасен.'), portrait: 'bear', scale: 1.4 },
  deer: { id: 'deer', name: _t('Олень'), hp: 30, dmg: 0, range: 0, speed: 5, armor: 0, cd: 1, vision: 12, upkeep: 0, silverUp: 0, cost: {}, train: 0, beast: true, desc: _t('Пугливая дичь.'), portrait: 'deer' },
  boar: { id: 'boar', name: _t('Кабан'), hp: 50, dmg: 7, range: 1.6, speed: 4.2, armor: 1, cd: 1.2, vision: 8, upkeep: 0, silverUp: 0, cost: {}, train: 0, beast: true, desc: _t('Свирепеет, если его ранить.'), portrait: 'boar' },
  bandit: { id: 'bandit', name: _t('Разбойник'), hp: 48, dmg: 7, range: 1.8, speed: 3.4, armor: 1.5, cd: 1.0, vision: 12, upkeep: 0, silverUp: 0, cost: {}, train: 0, desc: _t('Лихой человек с топором.'), portrait: 'bandit' },
  banditarcher: { id: 'banditarcher', name: _t('Разбойник-стрелок'), hp: 32, dmg: 6, range: 10, speed: 3.3, armor: 0.5, cd: 1.5, vision: 14, upkeep: 0, silverUp: 0, cost: {}, train: 0, ranged: true, desc: _t('Стреляет из засады.'), portrait: 'bandit' },
  ataman: { id: 'ataman', name: _t('Атаман'), hp: 150, dmg: 14, range: 2, speed: 3.4, armor: 3, cd: 1.0, vision: 14, upkeep: 0, silverUp: 0, cost: {}, train: 0, desc: _t('Предводитель шайки.'), portrait: 'bandit', scale: 1.2 },
  totem: { id: 'totem', name: _t('Тотем разбойников'), hp: 320, dmg: 0, range: 0, speed: 0, armor: 2, cd: 1, vision: 0, upkeep: 0, silverUp: 0, cost: {}, train: 0, desc: _t('Проклятый столб шайки. Пока он стоит, лагерь не захватить — разрушьте его.'), portrait: 'totem' },
  leshy: { id: 'leshy', name: _t('Хозяин Рощи'), hp: 450, dmg: 22, range: 2.6, speed: 3.2, armor: 4, cd: 1.5, vision: 14, upkeep: 0, silverUp: 0, cost: {}, train: 0, desc: _t('Хозяин леса. С ним можно договориться.'), portrait: 'leshy', scale: 2.3 },
};
export const PORTRAIT_FALLBACK: Record<string, string> = { deer: '🦌', boar: '🐗' };

export interface TechDef { id: string; branch: 'farm' | 'war' | 'spirit' | 'signal'; name: string; desc: string; cost: Cost; time: number; req?: string; icon: string }
export const TECHS: TechDef[] = [
  { id: 'plow', branch: 'farm', name: _t('Железный плуг'), desc: _t('+25% еды с ферм'), cost: { wood: 40, tools: 2 }, time: 45, icon: '🌾' },
  { id: 'barns', branch: 'farm', name: _t('Просторные амбары'), desc: _t('+150 к вместимости запасов'), cost: { wood: 60, stone: 15 }, time: 50, icon: '🏚️' },
  { id: 'hunt', branch: 'farm', name: _t('Охотничьи луки'), desc: _t('+30% добычи охотников'), cost: { wood: 30, tools: 2 }, time: 45, icon: '🏹' },
  { id: 'thrift', branch: 'farm', name: _t('Запасливость'), desc: _t('−15% потребления еды'), cost: { food: 40, wood: 30 }, time: 55, req: 'barns', icon: '🍞' },
  { id: 'weapons', branch: 'war', name: _t('Закалённое оружие'), desc: _t('+20% урона воинов'), cost: { iron: 15, tools: 1 }, time: 50, icon: '⚔️' },
  { id: 'armor', branch: 'war', name: _t('Кольчужная броня'), desc: _t('+2 к броне воинов'), cost: { iron: 20, wood: 20 }, time: 55, icon: '🛡️' },
  { id: 'vigor', branch: 'war', name: _t('Крепкие ратники'), desc: _t('+25% здоровья воинов'), cost: { food: 40, iron: 10 }, time: 50, icon: '❤️' },
  { id: 'drill', branch: 'war', name: _t('Дружинная выучка'), desc: _t('+10% скорости, −25% содержания дружины'), cost: { silver: 30, iron: 10 }, time: 55, req: 'weapons', icon: '🚩' },
  { id: 'respect', branch: 'spirit', name: _t('Почтение духов'), desc: _t('+40% духовной силы'), cost: { silver: 25, honey: 2 }, time: 45, icon: '🕯️' },
  { id: 'ancestors', branch: 'spirit', name: _t('Благословение предков'), desc: _t('+10% ко всей добыче'), cost: { spirit: 15, honey: 2 }, time: 55, req: 'respect', icon: '☀️' },
  { id: 'peace', branch: 'spirit', name: _t('Договор с лесом'), desc: _t('Звери и духи менее агрессивны (−40% радиус)'), cost: { spirit: 10 }, time: 40, icon: '🌲' },
  { id: 'beacon', branch: 'signal', name: _t('Сигнальный огонь'), desc: _t('Когда враги входят на нашу землю, на башне вспыхивает огонь, и все воины на ваших землях спешат на защиту'), cost: { wood: 50, stone: 15 }, time: 40, icon: '🔥' },
  { id: 'rites', branch: 'spirit', name: _t('Тайные обряды'), desc: _t('Открывает ритуал «Покровительство духов»'), cost: { spirit: 20, silver: 20 }, time: 60, req: 'respect', icon: '🔮' },
];

export interface ZoneDef {
  id: number; key: string; name: string; cx: number; cz: number; weight: number; color: [number, number, number];
  treeDensity: number; treeKind: 'pine' | 'broad' | 'mixed' | 'dead'; fertility: number; game: boolean; flowers: boolean;
  slots: number; cost: number; needsClear: boolean; magic: number; desc: string; threat: string; features: string[];
  treeClear: number;
}
export const ZONES: ZoneDef[] = [
  { id: 0, key: 'start', name: _t('Стоянка переселенцев'), cx: 40, cz: 62, weight: 1.15, color: [0.43, 0.62, 0.24], treeDensity: 0.14, treeKind: 'mixed', fertility: 1, game: true, flowers: false, slots: 16, cost: 0, needsClear: false, magic: 1, desc: _t('Холм с ключом у леса. Здесь вы основали новое поселение.'), threat: _t('Тихо'), features: [_t('Плодородная земля'), _t('Немного дичи'), _t('Камни')], treeClear: 12 },
  { id: 1, key: 'berry', name: _t('Ягодная поляна'), cx: 38, cz: 24, weight: 1, color: [0.56, 0.74, 0.28], treeDensity: 0.12, treeKind: 'broad', fertility: 1.4, game: false, flowers: true, slots: 6, cost: 30, needsClear: false, magic: 1, desc: _t('Цветущий луг с ягодниками, грибами и дикими пчёлами. Поля здесь плодороднее.'), threat: _t('Безопасно'), features: [_t('Плодородие ×1.4'), _t('Цветы для пасеки'), _t('Ягоды и грибы')], treeClear: 6 },
  { id: 2, key: 'pine', name: _t('Сосновый бор'), cx: 78, cz: 72, weight: 1.15, color: [0.22, 0.45, 0.24], treeDensity: 0.62, treeKind: 'pine', fertility: 0, game: true, flowers: false, slots: 6, cost: 40, needsClear: true, magic: 1, desc: _t('Густой бор, богатый дичью. В глубине слышен волчий вой.'), threat: _t('Волчья стая'), features: [_t('Много дерева'), _t('Олени и кабаны'), _t('Волчье логово')], treeClear: 0 },
  { id: 3, key: 'iron', name: _t('Железные горы'), cx: 80, cz: 28, weight: 1, color: [0.5, 0.46, 0.4], treeDensity: 0.1, treeKind: 'pine', fertility: 0, game: false, flowers: false, slots: 6, cost: 50, needsClear: true, magic: 1, desc: _t('Скалистые кряжи с рудными жилами. В пещере хозяйничает медведь.'), threat: _t('Медведь'), features: [_t('Железная руда'), _t('Камень'), _t('Пещера медведя')], treeClear: 0 },
  { id: 4, key: 'shore', name: _t('Каменистый берег'), cx: 34, cz: 92, weight: 1, color: [0.62, 0.6, 0.48], treeDensity: 0.07, treeKind: 'mixed', fertility: 0, game: false, flowers: false, slots: 6, cost: 40, needsClear: false, magic: 1, desc: _t('Галечный берег залива, много валунов и рыбы.'), threat: _t('Безопасно'), features: [_t('Рыба'), _t('Камень'), _t('Залив')], treeClear: 0 },
  { id: 5, key: 'swamp', name: _t('Мшистое болото'), cx: 122, cz: 92, weight: 0.95, color: [0.36, 0.42, 0.22], treeDensity: 0.18, treeKind: 'dead', fertility: 0, game: false, flowers: false, slots: 4, cost: 60, needsClear: false, magic: 1.6, desc: _t('Топи, туман и огоньки. Здесь растут редкие травы для зелий.'), threat: _t('Кикимора (дремлет)'), features: [_t('Алхимические травы'), _t('Духовная сила ×1.6')], treeClear: 0 },
  { id: 6, key: 'leshy', name: _t('Древняя чаща'), cx: 114, cz: 56, weight: 1.05, color: [0.12, 0.34, 0.26], treeDensity: 0.5, treeKind: 'broad', fertility: 0, game: true, flowers: false, slots: 3, cost: 70, needsClear: true, magic: 1.4, desc: _t('Исполинские дубы и священная роща. Это владения Хозяина Рощи.'), threat: _t('Хозяин Рощи'), features: [_t('Священная роща'), _t('Дерево'), _t('Духовная сила ×1.4')], treeClear: 0 },
  { id: 7, key: 'bandits', name: _t('Лагерь разбойников'), cx: 116, cz: 20, weight: 0.95, color: [0.5, 0.4, 0.28], treeDensity: 0.1, treeKind: 'pine', fertility: 0, game: false, flowers: false, slots: 6, cost: 80, needsClear: true, magic: 1, desc: _t('Укреплённая стоянка шайки, что промышляет на тропах.'), threat: _t('Разбойники'), features: [_t('Шайка атамана'), _t('Награбленное'), _t('Тотем разбойников')], treeClear: 0 },
  { id: 8, key: 'shrine', name: _t('Заброшенное капище'), cx: 146, cz: 62, weight: 0.85, color: [0.42, 0.5, 0.4], treeDensity: 0.14, treeKind: 'broad', fertility: 0, game: false, flowers: false, slots: 3, cost: 0, needsClear: false, magic: 2, desc: _t('Древние идолы и алтарь, скрытые за волшебной завесой.'), threat: _t('Запечатано'), features: [_t('Древний алтарь'), _t('Артефакт')], treeClear: 0 },
];

export const SEASONS = [_t('Весна'), _t('Лето'), _t('Осень'), _t('Зима')];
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
  free: _t('Крестьянка'), farmer: _t('Земледелка'), lumberjack: _t('Лесорубка'), hunter: _t('Охотница'), fisher: _t('Рыбачка'), mason: _t('Каменщица'),
  miner: _t('Рудокопка'), craftsman: _t('Ремесленница'), trader: _t('Торговка'), volkhv: _t('Ведунья'), sentry: _t('Часовая'), warrior: _t('Воительница'),
};
export const UNIT_F: Record<string, string> = {
  militia: _t('Ополченка'), spearman: _t('Копейщица'), archer: _t('Лучница'), swordsman: _t('Мечница'), bogatyr: _t('Поляница'), druzhinnik: _t('Княжья дружинница'),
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
export const MAPCFG: { tutorial: boolean; free: boolean; sandbox: null | 'grad' | 'grove' | 'rocks'; cliffs: boolean } = { tutorial: false, free: false, sandbox: null, cliffs: false };
/** настоящая песочница (без сюжета). «Скальный Град» (третий град кампании) играется на той же карте, что песочница «Тёмные Скалы» (MAPCFG.sandbox === 'rocks'), но с сюжетом — у него MAPCFG.cliffs */
export const isSandbox = () => !!MAPCFG.sandbox && !MAPCFG.cliffs;
const tz = (id: number, key: string, name: string, cx: number, cz: number, weight: number, color: [number, number, number], o: Partial<ZoneDef> = {}): ZoneDef => ({
  id, key, name, cx, cz, weight, color, treeDensity: 0.62, treeKind: 'pine', fertility: 0, game: false, flowers: false, slots: 0, cost: 0, needsClear: false, magic: 1,
  desc: _t('Дремучий лес. Пройти здесь пока нельзя.'), threat: _t('Неизвестно'), features: [_t('Лес')], treeClear: 0, ...o,
});
export const TUT_ZONES: ZoneDef[] = [
  tz(0, 'beach', _t('Побережье'), 40, 56, 1.0, [0.7, 0.64, 0.45], { treeDensity: 0.03, treeKind: 'mixed', slots: 8, desc: _t('Песчаный берег, куда вас вынесло течением.'), threat: _t('Тихо'), features: [_t('Море'), _t('Ладья')] }),
  tz(1, 'field', _t('Лесная поляна'), 84, 56, 1.1, [0.5, 0.69, 0.25], { treeDensity: 0.22, treeKind: 'broad', fertility: 1.2, game: true, flowers: true, slots: 12, treeClear: 9, desc: _t('Широкая поляна среди леса: плодородная земля, редкие дубы и россыпи камня.'), threat: _t('Тихо'), features: [_t('Плодородная земля'), _t('Камень'), _t('Лес')] }),
  tz(2, 'forestN', _t('Северная чаща'), 66, 14, 1.0, [0.16, 0.4, 0.22]),
  tz(3, 'forestS', _t('Южная чаща'), 66, 98, 1.0, [0.16, 0.4, 0.22]),
  tz(4, 'forestE', _t('Восточный бор'), 140, 56, 1.0, [0.18, 0.4, 0.24]),
  tz(5, 'forestNE', _t('Северо-восточный бор'), 114, 14, 1.0, [0.17, 0.38, 0.22]),
  tz(6, 'forestSE', _t('Юго-восточный бор'), 114, 98, 1.0, [0.17, 0.38, 0.22]),
  tz(7, 'forestNW', _t('Прибрежная чаща (север)'), 34, 12, 1.0, [0.2, 0.42, 0.24], { treeKind: 'mixed' }),
  tz(8, 'forestSW', _t('Прибрежная чаща (юг)'), 34, 100, 1.0, [0.2, 0.42, 0.24], { treeKind: 'mixed' }),
];
/* ---------- Первый Град после возвращения с совета деревень ----------
   Та же карта, что и в обучении, но окрестные леса уже можно занимать (g.flags.s1Open — см. game/s1lands.ts).
   Что в этих землях: леса — много дерева и дичь (она медленно восстанавливается — game.econTick); камня и каменных россыпей в лесах нет; железа нет; цветущих лугов под пасеку нет;
   разбойников нет; в юго-восточном бору живёт волчья стая, в северо-восточном — медведь (оба района надо сначала очистить). */
export const S1_DEN = { x: 108, z: 94 };
export const S1_BEAR = { x: 106, z: 20 };
export const S1_ZONES: ZoneDef[] = TUT_ZONES.map(z => {
  const forest = (o: Partial<ZoneDef>): ZoneDef => ({ ...z, game: true, ...o });
  switch (z.id) {
    case 2: return forest({ slots: 6, cost: 30, desc: _t('Густой северный лес. Много дерева и дичи: олени и кабаны понемногу возвращаются сюда сами. Камня и разбойников нет.'), threat: _t('Тихо'), features: [_t('Много дерева'), _t('Олени и кабаны')] });
    case 3: return { ...z, name: _t('Южное поле'), color: [0.55, 0.72, 0.26], treeDensity: 0.1, treeKind: 'broad', treeClear: 11, fertility: 1.8, game: true, slots: 8, cost: 30, desc: _t('Раздольное поле на юге: чернозём, редкие дубки и простор. Здесь можно строить фермы — урожай вдвое богаче, чем на поляне.'), threat: _t('Тихо'), features: [_t('Плодородие ×1.8'), _t('Простор для ферм'), _t('Олени и кабаны')] };
    case 4: return forest({ slots: 6, cost: 40, desc: _t('Дремучий бор на востоке: дерево и дичь, которая понемногу восстанавливается. Железа и камня здесь нет.'), threat: _t('Тихо'), features: [_t('Много дерева'), _t('Олени и кабаны')] });
    case 5: return forest({ slots: 5, cost: 50, needsClear: true, desc: _t('Глухой бор с медвежьей берлогой. Пока зверь жив, здесь не пройти. Дерева много, дичь водится.'), threat: _t('Медведь'), features: [_t('Много дерева'), _t('Медвежья берлога')] });
    case 6: return forest({ slots: 5, cost: 50, needsClear: true, desc: _t('Тёмный бор с волчьим логовом. Пока стая жива, занять эти земли нельзя. Дерева много, дичь водится.'), threat: _t('Волчья стая'), features: [_t('Много дерева'), _t('Волчье логово')] });
    case 7: return forest({ slots: 5, cost: 30, desc: _t('Лес у северного берега: много дерева и дичи, которая понемногу возвращается.'), threat: _t('Тихо'), features: [_t('Много дерева'), _t('Олени и кабаны')] });
    case 8: return forest({ slots: 5, cost: 30, desc: _t('Лес у южного берега: много дерева и дичи, которая понемногу возвращается. Камня нет.'), threat: _t('Тихо'), features: [_t('Много дерева'), _t('Олени и кабаны')] });
    default: return z;
  }
});
/* ---------- Песочница ----------
   «grad» — карта Первого Града (побережье, поляна и лес вокруг), все районы открыты для захвата; в лесах — лагерь разбойников (район 5) и пещера волков (район 6).
   «grove» — большая карта с рощей (Новая земля): те же районы, что в сюжетной игре, но без сюжета, только задачи. */
export const SB_GRAD_BANDITS = { x: 114, z: 16 };
export const SB_GRAD_DEN = { x: 112, z: 96 };
export const SB_GRAD_ZONES: ZoneDef[] = [
  tz(0, 'beach', _t('Побережье'), 40, 56, 1.0, [0.7, 0.64, 0.45], { treeDensity: 0.03, treeKind: 'mixed', slots: 10, desc: _t('Песчаный берег, у которого стоит Первый Град. Здесь можно ловить рыбу и торговать.'), threat: _t('Тихо'), features: [_t('Море'), _t('Рыба'), _t('Рынок')] }),
  tz(1, 'field', _t('Лесная поляна'), 84, 56, 1.1, [0.5, 0.69, 0.25], { treeDensity: 0.22, treeKind: 'broad', fertility: 1.2, game: true, flowers: true, slots: 12, treeClear: 9, desc: _t('Широкая поляна среди леса: плодородная земля, редкие дубы и россыпи камня.'), threat: _t('Тихо'), features: [_t('Плодородная земля'), _t('Камень'), _t('Лес')] }),
  tz(2, 'forestN', _t('Северная чаща'), 66, 14, 1.0, [0.16, 0.4, 0.22], { slots: 6, cost: 30, game: true, desc: _t('Густой лес с каменными россыпями. Много дерева и дичи.'), threat: _t('Тихо'), features: [_t('Много дерева'), _t('Дичь'), _t('Камень')] }),
  tz(3, 'forestS', _t('Южная чаща'), 66, 98, 1.0, [0.16, 0.4, 0.22], { slots: 6, cost: 30, game: true, flowers: true, treeDensity: 0.4, treeKind: 'broad', desc: _t('Светлый лиственный лес с полянами цветов и дичью.'), threat: _t('Тихо'), features: [_t('Дерево'), _t('Дичь'), _t('Цветущие луга')] }),
  tz(4, 'forestE', _t('Восточный бор'), 140, 56, 1.0, [0.18, 0.4, 0.24], { slots: 6, cost: 50, desc: _t('Бор у подножия скал: железная руда и камень.'), threat: _t('Тихо'), features: [_t('Железная руда'), _t('Камень')] }),
  tz(5, 'bandits', _t('Лагерь разбойников'), 114, 16, 1.0, [0.5, 0.4, 0.28], { treeDensity: 0.1, treeKind: 'pine', slots: 6, cost: 60, needsClear: true, treeClear: 0, desc: _t('Укреплённая стоянка шайки, что промышляет на тропах. Пока цел их тотем, лагерь не взять.'), threat: _t('Разбойники'), features: [_t('Шайка атамана'), _t('Тотем разбойников')] }),
  tz(6, 'wolves', _t('Волчья пещера'), 112, 96, 1.0, [0.17, 0.38, 0.22], { treeDensity: 0.3, slots: 5, cost: 50, needsClear: true, game: true, desc: _t('Глухой бор с пещерой, где обосновалась волчья стая.'), threat: _t('Волчья стая'), features: [_t('Волчье логово'), _t('Дичь'), _t('Дерево')] }),
  tz(7, 'forestNW', _t('Прибрежная чаща (север)'), 34, 12, 1.0, [0.2, 0.42, 0.24], { treeKind: 'mixed', treeDensity: 0.3, slots: 5, cost: 30, game: true, desc: _t('Лес у северного берега: дерево и звери.'), threat: _t('Тихо'), features: [_t('Дерево'), _t('Дичь')] }),
  tz(8, 'forestSW', _t('Прибрежная чаща (юг)'), 34, 100, 1.0, [0.2, 0.42, 0.24], { treeKind: 'mixed', treeDensity: 0.3, slots: 5, cost: 30, desc: _t('Лес у южного берега с галечными отмелями.'), threat: _t('Тихо'), features: [_t('Дерево'), _t('Камень')] }),
];
/* ---------- Песочница: «Тёмные Скалы» ----------
   Карта 3×3 районов (160×110). Слева вверху — стоянка у озера (земля, ферма, пристань), под ней — волчий лес с восполняемой дичью,
   в центре — Тёмная Гора с рудником (вокруг неё 4 волчьи пещеры). Остальные районы — камень и железо.
   Север и северо-восток карты закрыты гигантской скалой-стеной, запад, юг и восток (ниже скалы) — бескрайний лес. */
export const SB_ROCKS = {
  town: { x: 20, z: 25 },                 // градница
  lake: { x: 42, z: 10, r: 6.6 },         // озеро стоянки
  mountain: { x: 80, z: 51, k: 11 },      // центр горы и масштаб модели (рудник → только скала, без дерева)
  wolfwood: { x: 24, z: 62 },             // пещера волков в лесу
  caves: [{ x: 62, z: 42 }, { x: 99, z: 41 }, { x: 61, z: 69 }, { x: 100, z: 70 }], // 4 пещеры у горы
};
/** районы-«скалы»: камень и железо, без леса */
export const ROCKS_STONY = [1, 2, 4, 5, 6, 7, 8];
export const SB_ROCKS_ZONES: ZoneDef[] = [
  tz(0, 'camp', _t('Стоянка у озера'), 27, 19, 1.0, [0.43, 0.62, 0.24], { treeDensity: 0.1, treeKind: 'mixed', fertility: 1.1, slots: 14, treeClear: 7, desc: _t('Зелёный уступ над тёмным озером: хорошая земля под пашню, место для пристани и для целого посёлка. С севера нависает чёрная скала, с запада — вековой лес.'), threat: _t('Тихо'), features: [_t('Плодородная земля'), _t('Озеро и рыба'), _t('Место для фермы')] }),
  tz(1, 'cliffN', _t('Чёрный утёс'), 80, 18, 1.0, [0.46, 0.44, 0.43], { treeDensity: 0.015, treeKind: 'dead', slots: 6, cost: 40, desc: _t('Голый каменный склон под северной стеной. Камень и железная руда.'), threat: _t('Тихо'), features: [_t('Камень'), _t('Железная руда')] }),
  tz(2, 'ridgeNE', _t('Грозовой кряж'), 133, 18, 1.0, [0.43, 0.41, 0.41], { treeDensity: 0.015, treeKind: 'dead', slots: 6, cost: 50, desc: _t('Острые гряды у самой скалы-стены. Много железа.'), threat: _t('Тихо'), features: [_t('Железная руда'), _t('Камень')] }),
  tz(3, 'wolfwood', _t('Волчий лес'), 27, 55, 1.0, [0.14, 0.36, 0.2], { treeDensity: 0.55, treeKind: 'pine', game: true, slots: 6, cost: 40, needsClear: true, desc: _t('Тёмный бор у подножия скал. В лесу полно дичи — олени и кабаны возвращаются сюда сами, — но в глубине слышен волчий вой: там пещера стаи.'), threat: _t('Волчья пещера'), features: [_t('Много дерева'), _t('Дичь восстанавливается'), _t('Волчья пещера')] }),
  tz(4, 'mountain', _t('Тёмная Гора'), 80, 55, 1.2, [0.47, 0.45, 0.43], { treeDensity: 0.012, treeKind: 'dead', slots: 8, cost: 80, needsClear: true, treeClear: 0, desc: _t('Огромная гора с пещерой, а в ней — богатейшие рудные жилы. Здесь будет шахта. Вокруг горы четыре волчьи пещеры: пока стаи живы, эти земли не занять.'), threat: _t('Четыре волчьи стаи'), features: [_t('Гора с пещерой'), _t('Место для шахты'), _t('Четыре волчьи пещеры')] }),
  tz(5, 'ironRidge', _t('Железная гряда'), 133, 55, 1.0, [0.45, 0.42, 0.4], { treeDensity: 0.015, treeKind: 'dead', slots: 6, cost: 60, desc: _t('Рыжие от ржавчины уступы: железо лежит прямо на поверхности.'), threat: _t('Тихо'), features: [_t('Железная руда'), _t('Камень')] }),
  tz(6, 'scree', _t('Каменная осыпь'), 27, 91, 1.0, [0.5, 0.48, 0.45], { treeDensity: 0.02, treeKind: 'dead', slots: 6, cost: 50, desc: _t('Россыпи валунов и серый щебень. Камня — на сто лет вперёд.'), threat: _t('Тихо'), features: [_t('Камень'), _t('Железная руда')] }),
  tz(7, 'gorge', _t('Рудный овраг'), 80, 91, 1.0, [0.44, 0.42, 0.42], { treeDensity: 0.015, treeKind: 'dead', slots: 6, cost: 60, desc: _t('Глубокий овраг, вымытый ручьями: по склонам видны рудные жилы.'), threat: _t('Тихо'), features: [_t('Железная руда'), _t('Камень')] }),
  tz(8, 'spurs', _t('Тёмные отроги'), 133, 91, 1.0, [0.42, 0.4, 0.4], { treeDensity: 0.015, treeKind: 'dead', slots: 6, cost: 70, desc: _t('Отроги тёмных скал, уходящие в южные леса.'), threat: _t('Тихо'), features: [_t('Камень'), _t('Железная руда')] }),
];
/** район лагеря разбойников и пещеры волков / Хозяина Рощи: на большой карте — 7 и 6, на карте Первого Града в песочнице — 5 и 6 */
export const banditZoneId = () => (MAPCFG.sandbox === 'grad' ? 5 : MAPCFG.sandbox === 'rocks' ? -1 : 7);
export const leshyZoneId = () => (MAPCFG.tutorial ? -1 : 6);
/** Скальный Град: те же скалы, но у озера почти нет плодородной земли — зерном здесь сыт не будешь, нужны склады и помощь соседей */
export const CLIFFS_ZONES: ZoneDef[] = SB_ROCKS_ZONES.map(z => z.id === 0
  ? { ...z, fertility: 0.3, desc: _t('Зелёный уступ над тёмным озером. Плодородной земли почти нет — тонкий слой почвы над камнем: поле даёт совсем мало. Зато здесь есть вода, камень рядом и место для складов.') }
  : z);
export function enableSandbox(map: 'grad' | 'grove' | 'rocks', cliffs = false) {
  MAPCFG.cliffs = map === 'rocks' && cliffs;
  if (map === 'rocks') { MAPCFG.tutorial = true; MAPCFG.free = true; ZONES.splice(0, ZONES.length, ...(cliffs ? CLIFFS_ZONES : SB_ROCKS_ZONES)); }
  else if (map === 'grad') { MAPCFG.tutorial = true; MAPCFG.free = true; ZONES.splice(0, ZONES.length, ...SB_GRAD_ZONES); }
  else { MAPCFG.tutorial = false; MAPCFG.free = false; ZONES.splice(0, ZONES.length, ...BASE_ZONES); }
  MAPCFG.sandbox = map;
}

/** подменить районы обучающими (вызывать до создания Game) */
export function enableTutorialMap(free = false) { MAPCFG.cliffs = false; MAPCFG.sandbox = null; MAPCFG.tutorial = true; MAPCFG.free = free; ZONES.splice(0, ZONES.length, ...(free ? S1_ZONES : TUT_ZONES)); }

/** Снимок большого мира, каким он был при загрузке модуля. Обстановка обучения подменяет ZONES
 *  НА МЕСТЕ, поэтому, когда в том же окне потом играют обычное поселение (вход с карты земель
 *  без перезагрузки страницы), её нужно вернуть — иначе большой мир построится по карте обучения. */
const BASE_ZONES = ZONES.slice();
/** Районы сюжетной «Новой земли». Хозяина Рощи и древнего капища в кампании пока нет, поэтому районы 6 и 8 описаны без них;
 *  в песочнице «Участок с рощей» остаются полные описания (BASE_ZONES). */
const CAMPAIGN_ZONES: ZoneDef[] = BASE_ZONES.map(z => z.id === 6
  ? { ...z, desc: _t('Исполинские дубы и тенистая чаща. Много дерева, но вглубь леса без нужды лучше не ходить.'), threat: _t('Тихо'), features: [_t('Дубрава'), _t('Дерево'), _t('Духовная сила ×1.4')] }
  : z.id === 8
    ? { ...z, name: _t('Закрытые земли'), desc: _t('Земли за плотной завесой тумана. Путь туда пока закрыт.'), threat: _t('Путь закрыт'), features: [_t('Туман')] }
    : z);

/** Районы «Новой земли», закрытые до поры (дальше их будет открывать сюжет — g.flags.zoneOpen[id] = true): Железные горы (скалы), Древняя чаща (роща), Мшистое болото и Лагерь разбойников.
 *  Захватить их нельзя; в песочнице и обучении закрытых районов нет. */
export const STORY_LOCKED_ZONES = [3, 5, 6, 7];

/** Обычный большой мир: снимаем настройки обучающего лагеря. */
export function resetMapConfig() {
  MAPCFG.tutorial = false; MAPCFG.free = false; MAPCFG.sandbox = null; MAPCFG.cliffs = false;
  ZONES.splice(0, ZONES.length, ...CAMPAIGN_ZONES);
}
