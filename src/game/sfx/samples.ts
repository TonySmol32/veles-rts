import type { Recipe } from './recipe';

/* =====================================================================
   ЗАПИСАННЫЕ ЗВУКИ (public/audio/sfx/*.mp3)

   Исходники нарезаны и перекодированы скриптом tools/sfx/build.py: моно, 32–44 кГц, VBR MP3, плавные входы и затухания,
   одинаковая средняя громкость (≈ −21 дБFS по звучащим кадрам) и потолок пиков −1,5 дБFS. Вся пачка весит < 0,8 МБ.
   Удары молотка hit1…hit10 — одиночные удары, нарезанные из записей стройки (tools/sfx/slice_hits.py).
   Звуки декодируются в AudioBuffer один раз, после первого жеста пользователя (когда создаётся AudioContext).
   ===================================================================== */

const VER = '3'; // поднимать при замене файлов (иначе браузер отдаст старые из кэша)

/** одиночные удары молотка (каждый рабочий выбирает свой, см. constructionSounds) */
export const HIT_IDS = ['hit1', 'hit2', 'hit3', 'hit4', 'hit5', 'hit6', 'hit7', 'hit8', 'hit9', 'hit10'] as const;

export const SAMPLE_IDS = [
  // бой
  'attack', 'mah', 'mah2', 'mah_bog', 'kope', 'strela', 'swords',
  // стройка
  ...HIT_IDS, 'stroika_sel', 'knock',
  // интерфейс
  'tap',
  // время суток
  'rooster', 'wolf',
  // здания
  'izba', 'craft', 'tower', 'farm', 'lodge', 'sawmill', 'pier', 'kirka', 'mine', 'armory', 'apiary', 'market',
  'barracks', 'stable', 'idol', 'shrine', 'volkhv',
] as const;
export type SampleId = (typeof SAMPLE_IDS)[number];

/* ---------- БАЛАНС УРОВНЕЙ (дБ к записи; сами записи выровнены, ≈ −21 дБFS) ----------
   Общая громкость и ползунки — в engine.ts (MASTER_K, BUS_DB). Здесь — относительный баланс событий.
   Приблизительно относительно прежней версии (на стандартном зуме, ползунки по умолчанию):
     обычные эффекты (удары молотка, взмахи, выстрелы) ≈ −9 дБ · кличи ≈ −12 дБ · интерфейс ≈ −6 дБ ·
     выбор здания ≈ −13 дБ · старт стройки ≈ −12 дБ · петух и волк ≈ −11 дБ (раньше они были громче музыки). */
export const TRIM_DB: Partial<Record<SampleId, number>> = {
  // бой
  // (бой тише ещё на 7 дБ: взмахи и выстрелы −8,5, лязг −10,5; боевой клич — громче остальных: −6,5, это сигнал «сейчас начнётся бой»)
  attack: -6.5, mah: -8.5, mah2: -8.5, mah_bog: -8.5, kope: -8.5, strela: -8.5, swords: -10.5,
  // стройка: удары молотков строителей тише на 7 дБ (их бывает 3–4 одновременно); выбор недостроенного здания — как остальные здания
  hit1: -7, hit2: -7, hit3: -7, hit4: -7, hit5: -7, hit6: -7, hit7: -7, hit8: -7, hit9: -7, hit10: -7,
  knock: -4.5, stroika_sel: -8,
  // время суток: ярко выраженные «кукареку» и вой были громче музыки — теперь тихий фон
  rooster: 3, wolf: 3,
  // выбор зданий
  // выбор зданий: тише на 7 дБ
  izba: -8, craft: -8, tower: -8, farm: -8, lodge: -8, sawmill: -8, pier: -8, kirka: -8, mine: -8, armory: -8, apiary: -9,
  market: -8, barracks: -8, stable: -8, idol: -8, shrine: -8, volkhv: -8,
};
const trim = (id: string) => Math.pow(10, ((TRIM_DB as Record<string, number>)[id] ?? 0) / 20);

const bufs = new Map<string, AudioBuffer>();
let started = false;

/** загружает и декодирует все звуки (один раз) */
export function loadSamples(c: AudioContext) {
  if (started) return;
  started = true;
  for (const id of SAMPLE_IDS) {
    fetch(new URL(`audio/sfx/${id}.mp3?v=${VER}`, document.baseURI).href)
      .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); })
      .then(ab => new Promise<AudioBuffer>((res, rej) => c.decodeAudioData(ab, res, rej)))
      .then(b => { bufs.set(id, b); })
      .catch(() => { /* нет файла — этот звук просто не играет */ });
  }
}

export const bufferOf = (id: SampleId): AudioBuffer | undefined => bufs.get(id);
export const lengthOf = (id: SampleId): number => bufs.get(id)?.duration ?? 1;

export interface SampleOpts {
  /** громкость 0…1+ (поверх баланса TRIM_DB) */
  vol?: number;
  /** скорость (высота): 1 — как записано */
  rate?: number;
  /** сдвиг начала внутри записи, сек */
  offset?: number;
  /** сдвиг запуска, сек */
  delay?: number;
}

/** рецепт воспроизведения записи */
export const sample = (id: SampleId, o: SampleOpts = {}): Recipe => (c, out, t) => {
  const b = bufs.get(id);
  if (!b) return;
  const s = c.createBufferSource();
  s.buffer = b;
  s.playbackRate.value = o.rate ?? 1;
  const g = c.createGain();
  g.gain.value = (o.vol ?? 1) * trim(id);
  s.connect(g); g.connect(out);
  s.onended = () => { s.disconnect(); g.disconnect(); };
  const t0 = t + (o.delay ?? 0), off = Math.min(o.offset ?? 0, Math.max(0, b.duration - 0.01));
  // короткое затухание в самом конце записи (30 мс): обрезанные по кадру хвосты (knock, stroika_sel) никогда не «щёлкают»
  const rate = Math.max(0.1, o.rate ?? 1), end = t0 + (b.duration - off) / rate, v = (o.vol ?? 1) * trim(id);
  g.gain.setValueAtTime(v, Math.max(t0, end - 0.03)); g.gain.linearRampToValueAtTime(0, end);
  s.start(t0, off);
};

/** несколько записей подряд */
export const seq = (...parts: [Recipe, number][]): Recipe => (c, out, t) => { for (const [r, d] of parts) r(c, out, t + d); };
