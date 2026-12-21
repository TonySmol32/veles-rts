import * as THREE from 'three';
import { applyLook } from './look';
import { noiseTex, NOISE_CELLS } from './noiseTex';

/* =====================================================================
   ТУМАН ВОЙНЫ.

   Не чёрная заливка, а живая дымка:
   • у границы открытой области она светлее, полупрозрачная и холодного серо-синего тона —
     сквозь неё чуть угадывается земля; вглубь неизведанного темнеет до глубокого сине-чёрного;
   • дымка медленно плывёт (два слоя шума), края «дышат» клочьями;
   • открытие и закрытие клеток плавное (не «щёлкает»), поле сглажено — без квадратных краёв;
   • ночью дымка темнее вместе со всей сценой.

   Текстура тумана (RGBA8, 1 тексель = 1 ед. карты):
     R — яркость сцены (1 — видно сейчас, ≈0.47 — разведано, но не видно),
     G — «глубина» неизвестности (0 у границы разведанного → 1 далеко внутри),
     B — покрытие дымкой (0 — разведано, 1 — неизвестно).
   ===================================================================== */
/** «материк» на востоке (только картинка): где начинается подъём суши и насколько далеко за краем карты рисуется лес */
export const EAST_X1 = 104, EAST_X2 = 132, EXT_X = 64, EXT_Z = 48;
/** Большая карта (Град у рощи): сколько единиц за западным краем рисуется картинный мир (кратно 16 — границы чанков леса те же) */
export const EXT_W = 48;
/** Край карты — это край мира. Разведанная земля за границей не уходит в бесконечность: текстура тумана за краем «зажата» (значение крайней клетки тянется наружу),
 *  поэтому после разведки у границы лес и озеро за ней раньше оставались чистыми на десятки единиц. Теперь за краем лежит лишь узкая полоса картинного мира:
 *  дымка начинается почти от самой границы (OUT_A ед. за краем) и к OUT_B ед. становится сплошной — дальше ничего не видно и ничего не рисуется (см. genTrees). */
export const OUT_A = 1.5, OUT_B = 22;
const open = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1);
open.needsUpdate = true;
export const fogU = {
  fogTex: { value: open as THREE.Texture },
  fogSize: { value: new THREE.Vector2(160, 110) },
  /** время для движения дымки */
  fogTime: { value: 0 },
  /** общая яркость дымки: днём 1, ночью темнее */
  fogLum: { value: 1 },
  /** сила облачных теней и тёплого «солнечного» света (0 ночью, 1 днём) */
  cloud: { value: 0 },
  /** 1 — «материк» со всех сторон (большая карта): край карты не обрамляется тёмной кромкой, а лес/озеро вдали растворяются в дымке; 0 — обучающая карта (море на западе) */
  mainland: { value: 0 },
};

/** Патч шейдеров всех материалов сцены (не шейдеров постобработки). */
export function installFogPatch() {
  (THREE.Material.prototype as any).onBeforeCompile = function (shader: any) {
    if (!shader.vertexShader.includes('#include <project_vertex>') || !shader.fragmentShader.includes('#include <dithering_fragment>')) return;
    shader.uniforms.fogTex = fogU.fogTex;
    shader.uniforms.fogSize = fogU.fogSize;
    shader.uniforms.fogTime = fogU.fogTime;
    shader.uniforms.fogLum = fogU.fogLum;
    shader.uniforms.uCloud = fogU.cloud;
    shader.uniforms.uMainland = fogU.mainland;
    shader.uniforms.uNoiseT = { value: noiseTex };
    shader.vertexShader = 'varying vec3 vWPos;\n' + shader.vertexShader.replace('#include <project_vertex>',
      `#include <project_vertex>
       vec4 _wp = vec4(transformed, 1.0);
       #ifdef USE_INSTANCING
       _wp = instanceMatrix * _wp;
       #endif
       vWPos = (modelMatrix * _wp).xyz;`);
    shader.fragmentShader = `uniform sampler2D fogTex; uniform vec2 fogSize; uniform float fogTime; uniform float fogLum; uniform float uCloud; uniform float uMainland; uniform sampler2D uNoiseT; varying vec3 vWPos;
      float fgH_(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float fgN_(vec2 x){ vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(fgH_(i), fgH_(i + vec2(1.0, 0.0)), f.x), mix(fgH_(i + vec2(0.0, 1.0)), fgH_(i + vec2(1.0, 1.0)), f.x), f.y); }
      // value-noise вместе с ГРАДИЕНТОМ из одной решётки (x — значение, yz — производная): микро-рельеф земли без конечных разностей (в 3 раза меньше хэшей)
        vec3 fgND_(vec2 x){ vec2 i = floor(x), f = fract(x); vec2 u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
          float a = fgH_(i), b = fgH_(i + vec2(1.0, 0.0)), c = fgH_(i + vec2(0.0, 1.0)), d = fgH_(i + vec2(1.0, 1.0));
          return vec3(mix(mix(a, b, u.x), mix(c, d, u.x), u.y), du.x * mix(b - a, d - c, u.y), du.y * mix(c - a, d - b, u.x)); }
      ` + shader.fragmentShader.replace('#include <dithering_fragment>',
      `#include <dithering_fragment>
       if (uCloud > 0.004) {
         // ОБЛАЧНЫЕ ТЕНИ: две октавы мягкого шума медленно плывут по миру (шум — из общей текстуры noiseTex: 2 выборки вместо 16 хэшей на пиксель).
         // Под облаком свет чуть прохладнее и темнее, на открытых местах — тёплый «солнечный» оттенок. Эффект намеренно лёгкий и с широкой мягкой кромкой:
         // оживляет большие ровные поляны, но не рябит и не давит на глаз.
         vec4 nA_ = texture2D(uNoiseT, (vWPos.xz * 0.017 + vec2(fogTime * 0.013, fogTime * 0.006)) * ${(1 / NOISE_CELLS).toFixed(6)});
         vec4 nB_ = texture2D(uNoiseT, (vWPos.xz * 0.042 + vec2(-fogTime * 0.02, fogTime * 0.004) + 4.7) * ${(1 / NOISE_CELLS).toFixed(6)});
         float cl_ = nA_.r * 0.6 + nB_.g * 0.4;
         float cs_ = smoothstep(0.4, 0.8, cl_) * uCloud;
         gl_FragColor.rgb *= mix(vec3(1.0), vec3(0.9, 0.93, 0.985), cs_) * mix(vec3(1.0), vec3(1.025, 1.008, 0.975), (1.0 - cs_) * uCloud);
       }
       {
         vec4 fs_ = texture2D(fogTex, vec2(vWPos.x / fogSize.x, vWPos.z / fogSize.y));
         // затемнение от самых краёв карты: на границе — глубокая тьма (того же цвета, что фон за картой), к центру плавно проясняется —
         // прямоугольник карты нигде не читается ни днём, ни ночью; за краем текстура тумана «продолжается» тем же значением
         // запад обучающей карты — как было; на востоке за краем лежит картинный материк (лес), но он не «бесконечный»: разведанная земля за границей
         // растворяется в той же тёмной дымке уже в нескольких единицах от края (OUT_A…OUT_B), а не на сотню единиц, как раньше
         float zIn_ = min(vWPos.z, fogSize.y - vWPos.z);
         float wL_ = smoothstep(${EAST_X1.toFixed(1)}, ${EAST_X2.toFixed(1)}, vWPos.x);
         float eW_ = 1.0 - smoothstep(0.0, 12.0, vWPos.x);
         float eZ_ = 1.0 - smoothstep(0.0, 12.0, zIn_);
         float eZc_ = smoothstep(${OUT_A.toFixed(1)}, ${OUT_B.toFixed(1)}, -zIn_);
         float eE_ = smoothstep(fogSize.x + ${OUT_A.toFixed(1)}, fogSize.x + ${OUT_B.toFixed(1)}, vWPos.x);
         float eK_ = max(eW_, max(mix(eZ_, eZc_, wL_), eE_));
         if (uMainland > 0.5) {
           // большая карта: тёмной кромки внутри карты нет, но за каждым краем (север, юг, запад, восток) мир обрывается дымкой: лес и озеро за границей видны лишь узкой полосой
           float eN_ = smoothstep(${OUT_A.toFixed(1)}, ${OUT_B.toFixed(1)}, -vWPos.z);
           float eS_ = smoothstep(${OUT_A.toFixed(1)}, ${OUT_B.toFixed(1)}, vWPos.z - fogSize.y);
           float eV_ = smoothstep(${OUT_A.toFixed(1)}, ${OUT_B.toFixed(1)}, -vWPos.x);
           eK_ = max(max(eN_, eS_), max(eV_, eE_));
         }
         fs_.b = max(fs_.b, eK_); fs_.g = max(fs_.g, eK_);
         vec3 sc_ = gl_FragColor.rgb * fs_.r;
         if (fs_.b > 0.004) {
           vec2 p_ = vWPos.xz;
           // три слоя шума + «закрутка» (domain warp): дымка течёт клубами, а не ползёт плоским пятном
           vec2 w_ = vec2(fgN_(p_ * 0.045 + vec2(fogTime * 0.021, 0.0)), fgN_(p_ * 0.045 + 9.1 - vec2(0.0, fogTime * 0.017))) - 0.5;
           vec2 q_ = p_ + w_ * 10.0;
           float n1_ = fgN_(q_ * 0.075 + vec2(fogTime * 0.03, fogTime * 0.017));
           float n2_ = fgN_(q_ * 0.18 + vec2(-fogTime * 0.05, fogTime * 0.027) + 7.3);
           float n3_ = fgN_(q_ * 0.43 + vec2(fogTime * 0.07, -fogTime * 0.04) + 3.1);
           float n_ = n1_ * 0.5 + n2_ * 0.32 + n3_ * 0.18;
           float d_ = smoothstep(0.0, 1.0, fs_.g);
           // клочья на кромке: шум двигает границу только внутри полосы перехода
           float cov_ = clamp(fs_.b + (n_ - 0.5) * 0.9 * fs_.b * (1.0 - fs_.b) * 4.0, 0.0, 1.0);
           // дымка стелется низко: верхушки деревьев и крыши на границе проступают сквозь неё
           float hgt_ = clamp((vWPos.y - 0.6) / 7.0, 0.0, 1.0);
           cov_ *= 1.0 - 0.3 * hgt_ * (1.0 - d_);
           vec3 lightM_ = mix(vec3(0.075, 0.12, 0.165), vec3(0.1, 0.115, 0.15), n2_);
           vec3 mist_ = mix(lightM_, vec3(0.011, 0.015, 0.032), pow(d_, 0.7));
           mist_ *= (0.62 + 0.76 * n_) * fogLum;
           // рассеянный свет на самой кромке — граница тумана «светится», а не обрезана тёмным кругом
           float edge_ = smoothstep(0.08, 0.5, cov_) * (1.0 - smoothstep(0.55, 0.95, cov_)) * (1.0 - d_);
           mist_ += vec3(0.085, 0.1, 0.115) * edge_ * fogLum * (0.4 + n3_);
           mist_ += sc_ * 0.1 * (1.0 - d_);
           mist_ = linearToOutputTexel(vec4(mist_, 1.0)).rgb;
           gl_FragColor.rgb = mix(sc_, mist_, cov_);
         } else gl_FragColor.rgb = sc_;
       }`);
    applyLook(shader, this as THREE.Material);
  };
}

/** 1 тексель текстуры на 1 ед. карты при CS = 2 → 2×2 текселя на клетку. */
const FS = 2;

export class Fog {
  explored: Uint8Array;
  visible: Uint8Array;
  data: Uint8Array;
  tex: THREE.DataTexture;
  private gw: number; private gh: number; private fw: number; private fh: number;
  private tR: Float32Array; private tG: Float32Array; private tB: Float32Array;
  private cR: Float32Array; private cG: Float32Array; private cB: Float32Array;
  private tmp: Float32Array; private dist: Float32Array;
  private moving = false;
  /** «подпись» прошлого состояния клеток — если не изменилась, поле не пересчитывается */
  private sig: Uint8Array;

  constructor(gw: number, gh: number, ww: number, hh: number) {
    this.gw = gw; this.gh = gh; this.fw = gw * FS; this.fh = gh * FS;
    this.explored = new Uint8Array(gw * gh); this.visible = new Uint8Array(gw * gh);
    const n = this.fw * this.fh;
    this.data = new Uint8Array(n * 4);
    this.tR = new Float32Array(n); this.tG = new Float32Array(n); this.tB = new Float32Array(n);
    this.cR = new Float32Array(n); this.cG = new Float32Array(n); this.cB = new Float32Array(n);
    this.tmp = new Float32Array(n); this.dist = new Float32Array(gw * gh); this.sig = new Uint8Array(gw * gh).fill(255);
    this.tex = new THREE.DataTexture(this.data, this.fw, this.fh, THREE.RGBAFormat);
    this.tex.magFilter = THREE.LinearFilter; this.tex.minFilter = THREE.LinearFilter; this.tex.generateMipmaps = false;
    this.tex.wrapS = this.tex.wrapT = THREE.ClampToEdgeWrapping;
    fogU.fogSize.value.set(ww, hh);
    this.refresh(true);
  }

  /** Расстояние (в клетках) от каждой неизвестной клетки до ближайшей разведанной — два прохода «фаски». */
  private distance() {
    const { gw, gh, dist: d, explored: ex, visible: vis } = this, INF = 1e4, D = 1.4142;
    for (let i = 0; i < gw * gh; i++) d[i] = ex[i] || vis[i] ? 0 : INF;
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const i = y * gw + x; let v = d[i]; if (v === 0) continue;
      if (x > 0) v = Math.min(v, d[i - 1] + 1);
      if (y > 0) {
        v = Math.min(v, d[i - gw] + 1);
        if (x > 0) v = Math.min(v, d[i - gw - 1] + D);
        if (x < gw - 1) v = Math.min(v, d[i - gw + 1] + D);
      }
      d[i] = v;
    }
    for (let y = gh - 1; y >= 0; y--) for (let x = gw - 1; x >= 0; x--) {
      const i = y * gw + x; let v = d[i]; if (v === 0) continue;
      if (x < gw - 1) v = Math.min(v, d[i + 1] + 1);
      if (y < gh - 1) {
        v = Math.min(v, d[i + gw] + 1);
        if (x < gw - 1) v = Math.min(v, d[i + gw + 1] + D);
        if (x > 0) v = Math.min(v, d[i + gw - 1] + D);
      }
      d[i] = v;
    }
  }

  /** Сглаживание поля ядром [1 2 3 2 1]/9 по обеим осям (края — зажаты). */
  private blur(a: Float32Array) {
    const { fw, fh, tmp } = this;
    for (let y = 0; y < fh; y++) {
      const o = y * fw;
      for (let x = 0; x < fw; x++) {
        const x0 = Math.max(0, x - 2), x1 = Math.max(0, x - 1), x3 = Math.min(fw - 1, x + 1), x4 = Math.min(fw - 1, x + 2);
        tmp[o + x] = (a[o + x0] + a[o + x1] * 2 + a[o + x] * 3 + a[o + x3] * 2 + a[o + x4]) / 9;
      }
    }
    for (let y = 0; y < fh; y++) {
      const y0 = Math.max(0, y - 2) * fw, y1 = Math.max(0, y - 1) * fw, y2 = y * fw, y3 = Math.min(fh - 1, y + 1) * fw, y4 = Math.min(fh - 1, y + 2) * fw;
      for (let x = 0; x < fw; x++) a[y2 + x] = (tmp[y0 + x] + tmp[y1 + x] * 2 + tmp[y2 + x] * 3 + tmp[y3 + x] * 2 + tmp[y4 + x]) / 9;
    }
  }

  /** Пересчитать целевое поле по visible / explored. snap — без плавного перехода (старт игры). */
  refresh(snap = false) {
    const { gw, fw, fh, tR, tG, tB, visible, explored, sig } = this;
    let same = true;
    for (let i = 0; i < sig.length; i++) { const v = (visible[i] ? 1 : 0) | (explored[i] ? 2 : 0); if (sig[i] !== v) { sig[i] = v; same = false; } }
    if (same && !snap) return;
    this.distance();
    const DEPTH = 9; // клеток до полной «глубины» тумана (≈ 18 ед. карты)
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
      const c = (y >> 1) * gw + (x >> 1), o = y * fw + x;
      if (visible[c]) { tR[o] = 1; tG[o] = 0; tB[o] = 0; }
      else if (explored[c]) { tR[o] = 0.47; tG[o] = 0; tB[o] = 0; }
      else { tR[o] = 0.47; tG[o] = Math.min(1, this.dist[c] / DEPTH); tB[o] = 1; }
    }
    this.blur(tR); this.blur(tG); this.blur(tB);
    if (snap) { this.cR.set(tR); this.cG.set(tG); this.cB.set(tB); this.write(); }
    else this.moving = true;
  }

  private write() {
    const { cR, cG, cB, data } = this, n = cR.length;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      data[o] = cR[i] * 255 + 0.5; data[o + 1] = cG[i] * 255 + 0.5; data[o + 2] = cB[i] * 255 + 0.5; data[o + 3] = 255;
    }
    this.tex.needsUpdate = true;
  }

  /** Плавное приближение текущего поля к целевому; загружает текстуру только пока что-то меняется. */
  tick(dt: number) {
    if (!this.moving) return;
    const { cR, cG, cB, tR, tG, tB } = this, n = cR.length, k = Math.min(1, dt * 5);
    let m = 0;
    for (let i = 0; i < n; i++) {
      const a = tR[i] - cR[i], b = tG[i] - cG[i], c = tB[i] - cB[i];
      cR[i] += a * k; cG[i] += b * k; cB[i] += c * k;
      const e = Math.max(Math.abs(a), Math.abs(b), Math.abs(c)); if (e > m) m = e;
    }
    if (m < 0.004) { cR.set(tR); cG.set(tG); cB.set(tB); this.moving = false; }
    this.write();
  }

  dispose() { this.tex.dispose(); }
}
