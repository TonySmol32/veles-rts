import * as THREE from 'three';

/* =====================================================================
   «ЛУК» МИРА — общие шейдерные доработки всех освещаемых материалов (в стилистике Northgard).

   Подключается одной строкой из патча тумана (fog.ts → applyLook), поэтому достаётся ВСЕМ материалам сцены
   (здания, деревья, камни, юниты) без правки каждого по отдельности и без единой лишней текстуры/меша:

   • ТЕНЬ У ОСНОВАНИЯ. Карта высот земли лежит в маленькой текстуре (R8, 161×111). Шейдер знает, на какой высоте
     над землёй находится фрагмент, и темнит нижнюю часть домов, стволов, камней и ног юнитов — «контактная» тень
     без декалей и без дополнительных draw-call'ов (+1 выборка текстуры).
   • RIM / FRESNEL. Холодный «небесный» контровой свет по краю силуэта (сверху сильнее) + тёплая подсветка
     со стороны солнца — модели отделяются от фона и читаются на расстоянии.
   • РИСОВАННЫЕ ТЕКСТУРЫ. У материалов с картой цвета (GLB-дома, юниты) цвет чуть «растушёван» (выборка с
     mip-смещением), насыщеннее, тона слегка сгруппированы, по поверхности идут крупные мягкие «мазки кисти»,
     света — тёплые, тени — холоднее.
   Управление — через lookU (меняется раз в кадр из game.ts → updateLighting).
   ===================================================================== */
/* Чёткость текстур под наклонным взглядом (земля, крыши, стены): по умолчанию у всех текстур анизотропия 1 — под углом камеры они «мылятся».
   8× даёт практически ту же чёткость, что и 16× (разница заметна только на самых пологих углах), но заметно дешевле по выборкам текстур; видеокарта при необходимости зажмёт значение сама. Модуль подключается раньше, чем создаются текстуры мира. */
THREE.Texture.DEFAULT_ANISOTROPY = 8;

export const lookU = {
  uHeightTex: { value: null as unknown as THREE.Texture },
  uHWorld: { value: new THREE.Vector2(160, 110) },
  uHRange: { value: new THREE.Vector2(-2.5, 16) },
  /** цвет контрового «небесного» света (линейный RGB, уже с учётом времени суток) */
  uRimCol: { value: new THREE.Color(0.2, 0.28, 0.4) },
  uSunW: { value: new THREE.Vector3(0.3, 0.8, 0.3) },
  uSunC: { value: new THREE.Color(1, 0.85, 0.6) },
  /** сила тени у основания (0 — выкл.) */
  uAoK: { value: 1 },
  /** сила «рисованности» текстур */
  uPaint: { value: 1 },
  /** сила брызг дождя 0…1 (rain.ts): на крышах, стенах и юнитах вспыхивают маленькие полупрозрачные капли. Цвет поверхностей дождь НЕ меняет. */
  uSplash: { value: 0 },
  /** время для анимации брызг, сек */
  uSplT: { value: 0 },
};
const blank = new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType);
blank.needsUpdate = true;
lookU.uHeightTex.value = blank;

/** Загрузить карту высот земли ((w+1)×(h+1) значений) в текстуру для «теней у основания». */
export function setHeightField(hv: Float32Array, w: number, h: number) {
  const mn = lookU.uHRange.value.x, rg = lookU.uHRange.value.y, n = (w + 1) * (h + 1), data = new Uint8Array(n);
  for (let i = 0; i < n; i++) data[i] = Math.max(0, Math.min(255, Math.round(((hv[i] - mn) / rg) * 255)));
  const t = new THREE.DataTexture(data, w + 1, h + 1, THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.generateMipmaps = false; t.unpackAlignment = 1; t.needsUpdate = true;
  lookU.uHeightTex.value = t; lookU.uHWorld.value.set(w, h);
}

const GLSL_LOOK = `
uniform sampler2D uHeightTex; uniform vec2 uHWorld; uniform vec2 uHRange; uniform vec3 uRimCol; uniform vec3 uSunW; uniform vec3 uSunC; uniform float uAoK; uniform float uPaint; uniform float uSplash; uniform float uSplT;
float lkH_(vec2 p){ p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
float lkH3_(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float lkN_(vec2 x){ vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(lkH_(i), lkH_(i + vec2(1.0, 0.0)), f.x), mix(lkH_(i + vec2(0.0, 1.0)), lkH_(i + vec2(1.0, 1.0)), f.x), f.y); }
`;

const PAINT = `#include <map_fragment>
#ifdef USE_MAP
{
  // Раньше здесь была ещё одна выборка текстуры (с mip-смещением) ради растушёвки на 13 % — разницы на глаз нет, а выборка шла в каждом пикселе каждого здания и юнита.
  vec3 p_ = sampledDiffuseColor.rgb;
  float L_ = dot(p_, vec3(0.2126, 0.7152, 0.0722));
  p_ = mix(vec3(L_), p_, 1.0 - 0.05 * uPaint); // чуть спокойнее по насыщенности: цвета резьбы и черепицы мягче, без «кислоты»
  float Lq_ = floor(L_ * 7.0 + 0.5) / 7.0;
  p_ *= mix(1.0, (Lq_ + 0.02) / (L_ + 0.02), 0.12 * uPaint);
  // «мазки кисти» — две октавы шума из общей текстуры (2 выборки вместо 8 хэшей)
  float br_ = texture2D(uNoiseT, (vWPos.xz * 1.1 + vWPos.y * 0.8) * 0.03125).b * 0.62 + texture2D(uNoiseT, (vWPos.xz * 3.3 - vWPos.y * 1.9) * 0.03125).a * 0.38;
  p_ *= 1.0 + (br_ - 0.5) * 0.2 * uPaint;
  p_ *= mix(vec3(0.96, 0.985, 1.03), vec3(1.05, 1.015, 0.93), smoothstep(0.06, 0.5, L_));
  diffuseColor.rgb = diffuse * p_;
}
#endif`;

const RIM_AO = `{
  float gh_ = texture2D(uHeightTex, (vWPos.xz + 0.5) / (uHWorld + 1.0)).r * uHRange.y + uHRange.x;
  float hy_ = vWPos.y - gh_;
  float up0_ = smoothstep(-0.1, 1.6, hy_);
  float ao_ = mix(0.66, 1.0, up0_); // мягкая контактная тень
  outgoingLight *= mix(1.0, ao_, uAoK);
  vec3 Vw_ = normalize(cameraPosition - vWPos);
  vec3 Nw_ = inverseTransformDirection(normal, viewMatrix);
  float fr_ = pow(1.0 - clamp(dot(Nw_, Vw_), 0.0, 1.0), 3.0);
  float sunSide_ = clamp(dot(Nw_, uSunW) * 0.5 + 0.5, 0.0, 1.0);
  // Контровой «небесный» свет — только на расстоянии (силуэты вдали читаются). Рядом с камерой, и особенно на кровлях, его нет:
  // голубоватый налёт на крышах переднего плана выглядел как чужое отражение.
  float rimD_ = smoothstep(82.0, 158.0, distance(cameraPosition, vWPos));
  float rimK_ = mix(0.4, 1.0, rimD_) * mix(1.0, rimD_, smoothstep(0.3, 0.75, Nw_.y));
  vec3 rim_ = uRimCol * (0.5 + 0.4 * Nw_.y * rimD_) + uSunC * (sunSide_ * sunSide_ * 0.14);
  outgoingLight += fr_ * rim_ * (0.3 + 0.7 * diffuseColor.rgb) * mix(0.3, 1.0, up0_) * rimK_;
  // дождь: цвет поверхностей не меняется — только мелкие полупрозрачные брызги капель, вспыхивающие на крышах, стенах и земле у построек
  if (uSplash > 0.01) {
    float sdst_ = distance(cameraPosition, vWPos);
    float sk_ = uSplash * (1.0 - smoothstep(34.0, 80.0, sdst_)) * (0.4 + 0.6 * clamp(Nw_.y, 0.0, 1.0)) * smoothstep(-0.05, 0.25, hy_);
    if (sk_ > 0.01) {
      vec3 q_ = vWPos * 3.4, id_ = floor(q_), f_ = fract(q_);
      float a1_ = lkH3_(id_), a2_ = lkH3_(id_ + 7.31), a3_ = lkH3_(id_ + 15.77);
      float ph_ = fract(uSplT * (0.9 + 0.7 * a1_) + a2_);
      vec3 c_ = vec3(0.25) + 0.5 * vec3(a1_, a2_, a3_);
      float d_ = length(f_ - c_);
      float rr_ = 0.05 + ph_ * 0.2;
      float ring_ = smoothstep(0.045, 0.0, abs(d_ - rr_)) * (1.0 - ph_) * (1.0 - ph_);
      float dot_ = smoothstep(0.1, 0.0, d_) * smoothstep(0.22, 0.0, ph_);
      float on_ = step(a3_, 0.2 + 0.4 * uSplash);
      outgoingLight += vec3(0.78, 0.88, 1.0) * (ring_ * 0.5 + dot_ * 0.7) * on_ * sk_ * 0.55;
    }
  }
}
#include <opaque_fragment>`;

/** Подмешивает «лук» в шейдер материала. Вызывается из патча тумана (после того, как vWPos уже объявлен). */
export function applyLook(shader: any, mat: THREE.Material) {
  const fs: string = shader.fragmentShader;
  if ((mat.userData && mat.userData.noLook) || !fs.includes('normal_fragment_begin') || !fs.includes('#include <opaque_fragment>')) return;
  for (const k in lookU) shader.uniforms[k] = (lookU as any)[k];
  let f = GLSL_LOOK + fs;
  if (f.includes('#include <map_fragment>')) f = f.replace('#include <map_fragment>', PAINT);
  f = f.replace('#include <opaque_fragment>', RIM_AO);
  shader.fragmentShader = f;
}

/** Матовый материал: дерево / камень / земля / ткань не должны блестеть как пластик. */
export function makeMatte(m: any, rough = 0.9) {
  if (!m || !m.isMeshStandardMaterial) return m;
  m.metalness = 0; m.metalnessMap = null; m.roughnessMap = null;
  m.roughness = Math.max(0.85, Math.min(0.95, rough));
  m.envMapIntensity = 0;
  return m;
}
