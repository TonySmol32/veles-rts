import { settings, onSettings } from './settings';

/* =====================================================================
   Сюжетные звуки обучения (public/audio/story/*.mp3): рёв/полёт змея и музыка заставки «ВЕЛЕС».
   Играются обычным <audio>: это разовые «киношные» звуки без привязки к месту в мире.
   Громкость — по ползункам настроек (музыка — по ползунку музыки, звук — по ползунку эффектов), кривая квадратичная, как везде.
   ===================================================================== */
const VER = '1';
const url = (name: string) => new URL(`audio/story/${name}?v=${VER}`, document.baseURI).href;

type Kind = 'sfx' | 'music';
const live = new Set<{ el: HTMLAudioElement; kind: Kind; k: number }>();
const level = (kind: Kind) => {
  const on = kind === 'music' ? settings.music : settings.sfx, v = kind === 'music' ? settings.musicVolume : settings.sfxVolume;
  return on ? Math.pow(Math.max(0, Math.min(1, v)), 2) : 0;
};
onSettings(() => { for (const a of live) a.el.volume = Math.min(1, level(a.kind) * a.k); });

export interface StoryVoice { el: HTMLAudioElement; stop(fade?: number): void }

/** играет файл один раз. k — множитель громкости, fadeIn — плавное нарастание, сек */
export function playStory(name: string, kind: Kind, o: { k?: number; fadeIn?: number } = {}): StoryVoice {
  const el = new Audio(url(name)), k = o.k ?? 1, rec = { el, kind, k };
  el.preload = 'auto'; live.add(rec);
  const target = () => Math.min(1, level(kind) * k);
  el.volume = o.fadeIn ? 0 : target();
  let timer = 0;
  const done = () => { live.delete(rec); if (timer) window.clearInterval(timer); };
  el.addEventListener('ended', done); el.addEventListener('error', done);
  el.play().catch(() => { /* автозапуск запрещён — звук пропускаем */ });
  if (o.fadeIn) {
    const t0 = performance.now();
    timer = window.setInterval(() => {
      const x = Math.min(1, (performance.now() - t0) / (o.fadeIn! * 1000));
      el.volume = target() * x; if (x >= 1) { window.clearInterval(timer); timer = 0; }
    }, 50);
  }
  return {
    el,
    stop(fade = 0.4) {
      if (timer) { window.clearInterval(timer); timer = 0; }
      const v0 = el.volume, t0 = performance.now();
      const id = window.setInterval(() => {
        const x = Math.min(1, (performance.now() - t0) / (fade * 1000));
        el.volume = v0 * (1 - x); if (x >= 1) { window.clearInterval(id); el.pause(); done(); }
      }, 40);
    },
  };
}
