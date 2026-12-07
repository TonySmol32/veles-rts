import type { Spat } from './spatialMath';

/* Пространственная цепочка одного звука: вход → срез верхов (воздух) → PannerNode (направление) → [баланс для колонок] → выход.
   Вынесена отдельно от engine.ts, чтобы тот же код проверялся в автономном тесте (tools/sfx/webaudio-check.mjs). */

function place(p: PannerNode, x: number, y: number, z: number) {
  if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else p.setPosition(x, y, z);
}

/** PannerNode, в который отдаётся только НАПРАВЛЕНИЕ (расстояние уже учтено громкостью и фильтром) */
export function makePanner(c: BaseAudioContext, sp: Spat, hrtf: boolean, swap = false): PannerNode {
  const p = c.createPanner();
  p.panningModel = hrtf ? 'HRTF' : 'equalpower';
  p.distanceModel = 'linear'; p.refDistance = 1; p.maxDistance = 10; p.rolloffFactor = 0; // без собственного спада: единичный вектор
  p.coneInnerAngle = 360; p.coneOuterAngle = 360; p.coneOuterGain = 1;
  place(p, swap ? -sp.px : sp.px, sp.py, sp.pz); // swap — зеркало лево/право (настройка «Поменять каналы»)
  return p;
}

/**
 * input → lowpass(sp.lp) → panner(sp.px,py,pz) → [balance] → dest. Возвращает lowpass (от него в движке берётся отправка в эхо).
 * Баланс: HRTF рассчитан на наушники, на колонках боковой сдвиг слабее — добавляем лёгкую подстраховку (≤ 0.3).
 */
export function connectSpatial(c: BaseAudioContext, input: AudioNode, sp: Spat, hrtf: boolean, dest: AudioNode, swap = false): BiquadFilterNode {
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = sp.lp; lp.Q.value = 0.5;
  input.connect(lp);
  const pn = makePanner(c, sp, hrtf, swap);
  lp.connect(pn);
  let head: AudioNode = pn;
  if (hrtf && c.createStereoPanner) {
    const bal = c.createStereoPanner(); bal.pan.value = Math.max(-1, Math.min(1, (swap ? -sp.lat : sp.lat) * 0.3));
    pn.connect(bal); head = bal;
  }
  head.connect(dest);
  return lp;
}
