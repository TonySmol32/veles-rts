import type { Reveal, Sid } from '../../game/mapState';

/* Данные карты земель Велеса: координаты, тропы, тексты. Всё в системе координат мира 1400×781
   (картинка 3358×1874 вписана в неё целиком, поэтому точки всегда стоят на своих местах). */
export const W = 1400, H = 781;
/** размер исходной картинки карты (px) — по нему считается предел приближения, чтобы карта не «мылилась» */
export const IMG_W = 3358, IMG_H = 1874;

/* ссылки на файлы из public/map — через document.baseURI, чтобы работало на подпути GitHub Pages (/veles-rts/) */
const asset = (f: string) => new URL(`map/${f}`, document.baseURI).href;
export const URLS = {
  hd: asset('veles-map-hd.webp'),
  /** запасная картинка, если HD не декодировалась (слабые устройства/старые браузеры) */
  mid: asset('veles-map.webp'),
  mini: asset('veles-map-mini.webp'),
  water: asset('water-mask.png'),
  fogBottom: asset('fog-bottom.png'),
  fogTop: asset('fog-top.png'),
  fall: asset('waterfall-mask.png'),
};

export type PlaceId = 'p1' | 'p2' | 'p3' | 'mt' | 'wf';
export type PtState = 'settled' | 'open' | 'locked' | 'known';

export interface PointDef { id: PlaceId; x: number; y: number }
export const POINTS: Record<PlaceId, PointDef> = {
  p1: { id: 'p1', x: 414, y: 366 },    // песчаный берег у моря
  p2: { id: 'p2', x: 650, y: 458 },    // поляна с рощей
  p3: { id: 'p3', x: 872, y: 566 },    // скалы у самого тумана
  mt: { id: 'mt', x: 1150, y: 118 },   // снежные пики на северо-востоке
  wf: { id: 'wf', x: 1316, y: 372 },   // лес над обрывом у водопада (сам водопад справа — его не закрываем)
};
export const POINT_LIST = Object.values(POINTS);

/** тропы идут по нарисованным на карте дорожкам */
export const ROADS: Record<'r12' | 'r23', [number, number][]> = {
  r12: [[414, 366], [468, 371], [526, 378], [584, 404], [626, 430], [650, 458]],
  r23: [[650, 458], [690, 488], [742, 514], [804, 540], [872, 566]],
};

/** водопад на правом краю: рамка (в системе мира), внутри — холст с падающей водой; форму задаёт waterfall-mask.png */
export const FALL = { x: (3200 / IMG_W) * W, y: (925 / IMG_H) * H, w: (158 / IMG_W) * W, h: (270 / IMG_H) * H };

/** куда направить камеру, когда открывается очередное место */
export const FOCUS: Record<Reveal, { x: number; y: number; k: number }> = {
  p1: { x: 440, y: 380, k: 1.9 },
  r12: { x: 535, y: 410, k: 1.85 },
  p2: { x: 650, y: 458, k: 2.0 },
  mt: { x: 1060, y: 150, k: 1.6 },
  r23: { x: 765, y: 515, k: 1.85 },
  p3: { x: 872, y: 566, k: 2.0 },
  wf: { x: 1250, y: 420, k: 1.8 },
};
/** сколько длится каждое раскрытие (мс), прежде чем оно считается «показанным» */
export const DUR: Record<Reveal, number> = { p1: 2400, r12: 3800, p2: 2600, mt: 2600, r23: 3800, p3: 2800, wf: 2800 };

/** Радиус «просвета» в завесе тумана вокруг открытых мест (px мира) */
export const CLEAR_R: Record<PlaceId, number> = { p1: 390, p2: 370, p3: 370, mt: 290, wf: 250 };

export const TEXT = {
  p1: 'Первый град на землях Велеса. Сюда ладья принесла путников; здесь они высадились, отбились от лихих людей и заложили Градницу. Песчаный берег, лесная поляна, лесопилка, ферма и каменоломня — с этого началась наша история.',
  p2Open: 'Участок с рощей. Среди речных излучин раскинулась могучая дубрава, а над ней — слухи: старики говорят, что в роще живёт Хозяин. В чащах за ней бродят лихие люди, а в глуши стоит древнее капище, запертое завесой. Земля богатая, но осваивать её придётся с оглядкой.',
  p2Done: 'Град, основанный у рощи. Хозяин Рощи решил свою судьбу, разбойники разбиты, а древнее капище открыло тайну. Здесь можно жить дальше — строить, торговать и крепить дружину.',
  p3: 'Земли за туманом. Разведчики видели там чёрные скалы и огни, но вернулись не все. Путь пока закрыт — тропа теряется в седой дымке. Продолжение следует.',
  mt: 'Белый Хребет. За верховьями рек поднимаются снежные пики — охотники говорят, что именно там берут начало все воды Велеса. Перевалы занесены снегом, и дорога туда откроется нескоро.',
  wf: 'Гремучий Порог. Река, что поит землю Велеса, обрывается с каменного уступа и падает в туман — грохот слышен за много вёрст. Что лежит за водопадом, пока никто не знает.',
};

export const NAME_IDEAS = ['Светлоград', 'Новоград', 'Велеславль', 'Ладогор', 'Зарево', 'Радогощь', 'Берегиня', 'Сварожье', 'Купавино', 'Яснопольск', 'Дубовица', 'Перунов Яр', 'Лесногорск', 'Мирослав', 'Заречье', 'Ратиборье', 'Дубрава'];
export const cleanName = (s: string) => s.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24);

/** гладкая кривая (Catmull-Rom → Безье) через опорные точки */
export function smooth(pts: [number, number][]): string {
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    d += ` C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)}, ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)}, ${p2[0]} ${p2[1]}`;
  }
  return d;
}

export interface Place {
  id: PlaceId; kind: 'city' | 'landmark'; state: PtState; name: string; sub: string; labeled: boolean;
  kicker: string; text: string; sid?: Sid; action?: string; hint?: string;
  /** место стоит у правого края карты: подпись и карточку рисуем слева, чтобы не закрывать нарисованное рядом (водопад) */
  leftSide?: boolean;
}

/* ---------- глобальная стратегия: связь деревень с точками и тропами карты ----------
   МНОГО-ДЕРЕВЕНЬ: новая деревня = новая точка в POINTS + запись здесь + тропа в ROADS + пара в mapState.LINKS. */
export const VILLAGE_POINT: Record<Sid, PlaceId> = { s1: 'p1', s2: 'p2' };
export const POINT_VILLAGE: Partial<Record<PlaceId, Sid>> = { p1: 's1', p2: 's2' };
const ROAD_BETWEEN: { a: Sid; b: Sid; road: 'r12' | 'r23' }[] = [{ a: 's1', b: 's2', road: 'r12' }];
/** тропа между соседними деревнями; rev — если идём от конца тропы к началу */
export function roadBetween(from: Sid, to: Sid): { id: 'r12' | 'r23'; rev: boolean } | null {
  for (const r of ROAD_BETWEEN) { if (r.a === from && r.b === to) return { id: r.road, rev: false }; if (r.b === from && r.a === to) return { id: r.road, rev: true }; }
  return null;
}
