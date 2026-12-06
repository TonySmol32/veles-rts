import * as THREE from 'three';

/* =====================================================================
   СВЕЧЕНИЕ ОКОН НОЧЬЮ

   В каждой GLB-модели здания стёкла вынесены в отдельный примитив с материалом `WindowGlass`
   (это делает tools/build-window-glass.mjs): по одному чистому прямоугольнику на окно, поставленному
   чуть перед стеклом и позади резной рамы и решётки. Вершинный цвет прямоугольника (COLOR_0) хранит
   локальные координаты окна u, v (0…1) и случайную фазу — по ним шейдер рисует свет.

   Что делает материал:
     • днём он полностью прозрачен — видно родное стекло модели;
     • к вечеру окно «зажигается»: тёплый мягкий свет, плотнее в центре и чуть ниже середины (как от свечи),
       к краям рамы свет растворяется в стекле;
     • у каждого окна своя фаза: едва заметное дрожание яркости, лёгкое «блуждание» центра пламени
       и редкое короткое колыхание — как от живой свечки. Окна одного дома не мигают синхронно;
     • тонкий крестовый переплёт перекрывает свет, поэтому окно читается и издали;
     • яркость в HDR выше порога bloom (post.ts), поэтому вокруг окон появляется мягкий ореол.
   Один общий шейдер и по одному маленькому материалу на здание — лишних draw-call почти нет.
   ===================================================================== */

/** сила свечения (множитель HDR-яркости в центре окна) */
export const WINDOW_GAIN = 1.45;
/** амплитуда дрожания пламени (1 = стандартная; очень лёгкое) */
export const WINDOW_FLICKER = 1.0;

const PARS = /* glsl */ `
uniform float uWN;   // ночь 0…1
uniform float uWT;   // время, с
uniform float uWS;   // сдвиг фазы здания
uniform float uWG;   // усиление
uniform float uWF;   // амплитуда дрожания
`;

const BODY = /* glsl */ `
#include <emissivemap_fragment>
{
  vec2 p_ = vColor.rg;
  float ph_ = vColor.b;
  float t_ = uWT + uWS + ph_ * 173.0;
  // свеча: несколько несинхронных колебаний (около ±5 %) + медленный дрейф + редкое короткое колыхание
  float fl_ = 0.026 * sin(t_ * 6.9) + 0.020 * sin(t_ * 11.7 + 1.3) + 0.012 * sin(t_ * 19.3 + 2.9) + 0.018 * sin(t_ * 1.9 + ph_ * 40.0);
  fl_ -= 0.035 * smoothstep(0.93, 1.0, sin(t_ * 0.83 + ph_ * 17.0));
  fl_ = 1.0 + fl_ * uWF;
  // центр пламени чуть ниже середины окна и едва заметно «гуляет»
  vec2 hs_ = vec2(0.5 + 0.035 * sin(t_ * 4.3) * uWF, 0.38 + 0.025 * sin(t_ * 7.1 + 2.0) * uWF);
  float r_ = length((p_ - hs_) * vec2(1.0, 0.9));
  float core_ = 1.0 - smoothstep(0.0, 0.80, r_);
  float edge_ = smoothstep(0.0, 0.27, min(min(p_.x, 1.0 - p_.x), min(p_.y, 1.0 - p_.y)));
  // тонкий крестовый переплёт
  float bar_ = (1.0 - smoothstep(0.018, 0.048, abs(p_.x - 0.5))) + (1.0 - smoothstep(0.018, 0.048, abs(p_.y - 0.5)));
  float mull_ = 1.0 - 0.40 * clamp(bar_, 0.0, 1.0);
  vec3 warm_ = mix(vec3(1.0, 0.36, 0.07), vec3(1.0, 0.64, 0.26), core_);
  // чем слабее пламя — тем теплее (краснее) свет
  warm_ = mix(warm_, warm_ * vec3(1.0, 0.86, 0.7), clamp(-(fl_ - 1.0) * 6.0, 0.0, 1.0));
  float lum_ = (0.52 + 0.88 * core_) * fl_ * mull_;
  totalEmissiveRadiance = warm_ * lum_ * uWG;
  diffuseColor.a = uWN * (0.22 + 0.74 * edge_);
}
`;

export interface GlassInstance {
  mat: THREE.MeshStandardMaterial;
  /** t — время в секундах, night — 0…1 (общая «ночность» окон) */
  tick(t: number, night: number): void;
}

/** Материал стёкол одного здания (свои uniform'ы → своя фаза мерцания; шейдерная программа общая). */
export function makeGlass(seed: number): GlassInstance {
  const U = { uWN: { value: 0 }, uWT: { value: 0 }, uWS: { value: seed }, uWG: { value: WINDOW_GAIN }, uWF: { value: WINDOW_FLICKER } };
  const mat = new THREE.MeshStandardMaterial({
    name: 'WindowGlass', color: 0x000000, roughness: 1, metalness: 0, vertexColors: true,
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = function (this: THREE.Material, shader: any, renderer: any) {
    prev.call(this, shader, renderer);
    Object.assign(shader.uniforms, U);
    shader.fragmentShader = PARS + shader.fragmentShader.replace('#include <emissivemap_fragment>', BODY);
  };
  mat.customProgramCacheKey = () => 'window-glass-v1';
  return {
    mat,
    tick(t: number, night: number) { U.uWT.value = t; U.uWN.value = night; },
  };
}

/** 0 — день, 1 — ночь: окна начинают теплеть на закате и горят в полную силу уже в глубоких сумерках */
export function windowNight(night: number): number {
  const k = Math.min(1, Math.max(0, (night - 0.08) / 0.5));
  return k * k * (3 - 2 * k);
}
