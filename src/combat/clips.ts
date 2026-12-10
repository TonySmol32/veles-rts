/* =====================================================================
   ТАБЛИЦА БОЕВЫХ АНИМАЦИЙ (клипы из krestyan.glb / krestyan2.glb).

   Времена (from / to / hits[].t) — в секундах КЛИПА, измерены по скорости правой кисти в самих файлах.
   ts — скорость воспроизведения (1 = как в файле). Реальная длительность удара = (to - from) / ts.
   w — доля урона, которую несёт этот удар внутри серии (сумма нормируется в 1).
   rootK — какая доля «выпада вперёд» из клипа (смещение бёдер) применяется к модели. 0 — бить на месте.

   Что менять, если нужно подправить бой:
     • «слишком быстро / медленно» — ts;
     • «удар попадает не в тот момент» — hits[].t;
     • «обрезается/затягивается концовка» — to;
     • «выпад слишком сильный» — rootK.
   ===================================================================== */
export interface HitSpec { t: number; w: number }
export interface SwingClip {
  id: string;            // короткое имя для лога
  clip: string;          // имя клипа в GLB
  from: number; to: number; ts: number;
  hits: HitSpec[];
  rootK: number;
  /** клип есть только у мужской модели (krestyan) */
  maleOnly?: boolean;
}

/** Обычные удары — идут по очереди в стойке лицом к лицу */
export const NORMAL_SWINGS: SwingClip[] = [
  { id: 'charged_upward', clip: 'Charged_Upward_Slash', from: 0.1, to: 2.3, ts: 1.35, rootK: 0.3, hits: [{ t: 1.03, w: 1 }] },
  { id: 'double_combo', clip: 'Double_Combo_Attack', from: 0.05, to: 2.0, ts: 1.2, rootK: 0.35, hits: [{ t: 0.67, w: 0.5 }, { t: 1.2, w: 0.5 }] },
  { id: 'triple_combo', clip: 'Triple_Combo_Attack', from: 0.1, to: 3.1, ts: 1.4, rootK: 0.25, maleOnly: true, hits: [{ t: 0.77, w: 0.3 }, { t: 1.53, w: 0.3 }, { t: 2.27, w: 0.4 }] },
  { id: 'axe_spin_attack', clip: 'Axe_Spin_Attack', from: 0.15, to: 1.6, ts: 1.0, rootK: 0.2, hits: [{ t: 0.9, w: 1 }] },
  { id: 'left_slash', clip: 'Left_Slash', from: 0.25, to: 1.7, ts: 1.0, rootK: 0.2, hits: [{ t: 0.77, w: 0.5 }, { t: 1.33, w: 0.5 }] },
  { id: 'weapon_combo', clip: 'Weapon_Combo', from: 0.2, to: 3.4, ts: 1.5, rootK: 0.2, hits: [{ t: 0.6, w: 0.2 }, { t: 1.23, w: 0.25 }, { t: 2.23, w: 0.25 }, { t: 2.9, w: 0.3 }] },
];

/** Тяжёлые удары: ПОСЛЕДНИЙ удар серии отбрасывает противника (добивание или «просто так»). Весь урон ложится в последние удары. */
export const HEAVY_SWINGS: SwingClip[] = [
  { id: 'double_blade', clip: 'Double_Blade_Spin', from: 0.2, to: 2.4, ts: 1.25, rootK: 0.15, hits: [{ t: 0.43, w: 0.1 }, { t: 0.83, w: 0.2 }, { t: 1.5, w: 0.7 }] },
  { id: 'weapon_combo_1', clip: 'Weapon_Combo_1', from: 0.1, to: 3.0, ts: 1.4, rootK: 0.15, hits: [{ t: 0.73, w: 0.1 }, { t: 1.13, w: 0.1 }, { t: 1.4, w: 0.1 }, { t: 1.73, w: 0.2 }, { t: 2.43, w: 0.5 }] },
];

/** Стрельба: выстрел в момент hits[0] (отпускание тетивы). У мужской модели есть длинный Archery_Shot, у женской — только Archery_Shot_1. */
export const SHOT_MALE: SwingClip = { id: 'archery_shot', clip: 'Archery_Shot', from: 0.1, to: 2.0, ts: 1.3, rootK: 0, hits: [{ t: 1.2, w: 1 }] };
export const SHOT_FEMALE: SwingClip = { id: 'archery_shot_1', clip: 'Archery_Shot_1', from: 0, to: 1.0, ts: 0.8, rootK: 0, hits: [{ t: 0.5, w: 1 }] };

/** Смерть (любая из): у каждого пола свой набор */
export const DEATH_MALE = ['Dead', 'Shot_and_Fall_Backward', 'Shot_in_the_Back_and_Fall'];
export const DEATH_FEMALE = ['Shot_and_Blown_Back', 'Shot_and_Fall_Backward', 'Shot_in_the_Back_and_Fall'];
/** Отлёт (живой противник после тяжёлого удара / удара большого существа) */
export const FLY_MALE = 'Shot_and_Fall_Backward';
export const FLY_FEMALE = 'Shot_and_Blown_Back';
export const STANCE_CLIP = 'Combat_Stance';

/** Длительность удара у существ без скелета (волки, медведи, кабаны, Хозяин Рощи): сек. */
export const BEAST_SWING: Record<string, number> = { wolf: 0.85, boar: 1.0, bear: 1.2, leshy: 1.5 };

/** Параметры «очереди» — подбираются под баланс и темп боя */
export const TUNING = {
  /** пауза между ходами (сек) */
  gap: 0.4,
  /** первая пауза после схождения: враги стоят лицом к лицу в стойке */
  faceOff: [0.6, 1.4] as [number, number],
  /** шанс, что обычный удар заменяется тяжёлым с отлётом */
  heavyChance: 0.12,
  /** дальность отлёта (ед. мира): обычный тяжёлый удар / удар большого существа */
  flyDist: 2.0, flyDistBig: 3.2,
  flyTime: 0.6,
  /** сколько лежит сбитый перед подъёмом */
  downTime: [0.3, 0.6] as [number, number],
  /** скорость стрелы */
  arrowSpeed: 26,
};
