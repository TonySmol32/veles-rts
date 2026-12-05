import * as THREE from 'three';
import { applySnow, TREE_U, type SnowOpts } from './fx';
import { TREE_HEIGHT, TREE_SNOW } from './palette';
import { deadTrunkGeo } from './nature';
import { firParts, oakParts, birchParts, type TreeParts } from './treegen';
import { GLSL_NOISE } from './stylize';

/* =====================================================================
   Деревья: ель (elka), берёза (bereza), дуб (dub) + сухое дерево.

   • Формы строятся кодом (treegen.ts): мягкие «облачные» кроны со сглаженными нормалями,
     раскраска запечена в вершины (тень → свет), три уровня детализации.
   • Материал «живой» (softPlant): на кроне рисованные пятна листвы, лёгкое покачивание на ветру,
     просвет на контровом свете и мягкая кромка — как в рисованных играх.
   • У каждого уровня — два меша: крона (меняет цвет по сезонам, зимой у лиственных
     уменьшается) и ствол. Оттенок каждого дерева задаётся instanceColor.
   • Выбор уровня по расстоянию и отсечение невидимых деревьев — в world.ts (updateForestView).
   • У берёзы белая кора с чёрными «штрихами» рисуется маленьким шейдером (без текстуры).
   ===================================================================== */
export type Species = 'elka' | 'bereza' | 'dub' | 'dead';
export interface TreeLod { foliage: THREE.BufferGeometry | null; trunk: THREE.BufferGeometry }
export interface TreeKit {
  sp: Species; group: 'conifer' | 'broad' | 'dead';
  /** уровни детализации: 0 — ближний, дальше — всё проще */
  lods: TreeLod[];
  fMat: THREE.Material | null;
  /** материал ствола ближнего уровня и дальних уровней */
  tMat: THREE.Material; tMatFar: THREE.Material;
  /** высота центра кроны — вокруг неё крона сжимается зимой */
  cy: number;
  /** радиус кроны и высота дерева при масштабе 1 — для отсечения по камере */
  radius: number; height: number;
  /** базовый цвет (цвет «запечён» в вершины, поэтому белый) */
  base: THREE.Color;
  glb: boolean;
}

/** Общая «мягкая» доработка шейдера растений. leaf — рисованные пятна листвы и просвет; sway — амплитуда ветра. */
export function softPlant(mat: THREE.Material, leaf: boolean, sway: number) {
  const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = function (this: THREE.Material, shader: any, renderer: any) {
    prev.call(this, shader, renderer);
    shader.uniforms.uTime = TREE_U.uTime; shader.uniforms.uSunDir_ = TREE_U.uSunDir; shader.uniforms.uSunCol_ = TREE_U.uSunCol;
    shader.vertexShader = 'uniform float uTime;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      {
        #ifdef USE_INSTANCING
          vec3 ip_ = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #else
          vec3 ip_ = vec3(0.0);
        #endif
        float ph_ = uTime * 1.15 + ip_.x * 0.31 + ip_.z * 0.23;
        float hh_ = max(transformed.y, 0.0);
        float g_ = (sin(ph_) + 0.55 * sin(ph_ * 2.3 + 1.7)) * ${sway.toFixed(4)} * hh_;
        float fl_ = ${leaf ? '1.0' : '0.0'} * 0.018 * sin(uTime * 2.6 + transformed.x * 3.1 + transformed.z * 2.7 + ip_.x);
        transformed.x += g_ + fl_;
        transformed.z += g_ * 0.55 + fl_ * 0.7;
        transformed.y += fl_ * 0.4;
      }`);
    shader.fragmentShader = 'uniform vec3 uSunDir_; uniform vec3 uSunCol_;\n' + shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + GLSL_NOISE)
      .replace('#include <color_fragment>', `#include <color_fragment>
        ${leaf ? `{
          vec3 q_ = vWPos * 2.7;
          float a_ = vn3_(q_), b_ = vn3_(q_ * 2.6 + 11.3);
          float dab_ = a_ * 0.6 + b_ * 0.4;
          diffuseColor.rgb *= 0.78 + 0.5 * dab_;
          diffuseColor.rgb *= mix(vec3(1.0), vec3(1.14, 1.07, 0.74), smoothstep(0.6, 0.86, b_) * 0.8);
        }` : ''}`)
      .replace('#include <opaque_fragment>', `{
          vec3 Vw_ = normalize(cameraPosition - vWPos);
          vec3 Nw_ = inverseTransformDirection(normal, viewMatrix);
          float rim_ = pow(1.0 - clamp(dot(Nw_, Vw_), 0.0, 1.0), 2.4);
          float back_ = pow(clamp(dot(-Vw_, uSunDir_), 0.0, 1.0), 1.6);
          float wrap_ = clamp(dot(Nw_, uSunDir_) * 0.5 + 0.5, 0.0, 1.0);
          ${leaf ? `outgoingLight += diffuseColor.rgb * uSunCol_ * (0.16 + 0.55 * back_) * rim_ * (0.5 + 0.5 * wrap_);
          outgoingLight += diffuseColor.rgb * vec3(0.05, 0.075, 0.05) * (1.0 - wrap_) * 0.6;` : `outgoingLight += diffuseColor.rgb * uSunCol_ * 0.08 * rim_;`}
        }
        #include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => key + `|soft${leaf ? 'L' : 'T'}${sway}`;
  mat.needsUpdate = true;
  return mat;
}

const plantMat = (o: SnowOpts, leaf: boolean, sway: number) =>
  softPlant(applySnow(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: leaf ? 0.88 : 0.95, metalness: 0 }), o), leaf, sway);

/** Белая кора берёзы с тёмными горизонтальными штрихами — процедурно, по мировым координатам. */
function birchBark(mat: THREE.Material) {
  const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = function (this: THREE.Material, shader: any, renderer: any) {
    prev.call(this, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      {
        float by_ = vWPos.y * 9.0, row_ = floor(by_);
        float cr_ = fract(sin(dot(vec2(row_, floor((vWPos.x + vWPos.z) * 8.0)), vec2(12.9898, 78.233))) * 43758.5453);
        float band_ = smoothstep(0.12, 0.3, fract(by_)) * (1.0 - smoothstep(0.42, 0.62, fract(by_)));
        float mk_ = step(0.58, cr_) * band_;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.026, 0.022), mk_ * 0.85);
      }`);
  };
  mat.customProgramCacheKey = () => key + '|birch';
  mat.needsUpdate = true;
  return mat;
}

const SEEDS = 3;
function kitFor(sp: 'elka' | 'bereza' | 'dub'): TreeKit {
  const H = TREE_HEIGHT[sp], build = sp === 'elka' ? firParts : sp === 'dub' ? oakParts : birchParts;
  const lods: TreeLod[] = [];
  let cy = 0, radius = 0;
  for (let l = 0; l < 3; l++) {
    const p: TreeParts = build(H, l, 3 + SEEDS * (l === 0 ? 1 : 1)); // одинаковый seed на всех уровнях — форма не «прыгает» при смене LOD
    if (l === 0) { cy = p.cy; radius = p.radius; }
    lods.push({ foliage: p.foliage, trunk: p.trunk });
  }
  const group = sp === 'elka' ? 'conifer' : 'broad';
  const tMat = plantMat(TREE_SNOW.trunk, false, 0.0016), tMatFar = plantMat(TREE_SNOW.trunk, false, 0.0016);
  return {
    sp, group, lods, fMat: plantMat(group === 'conifer' ? TREE_SNOW.conifer : TREE_SNOW.broad, true, group === 'conifer' ? 0.0042 : 0.0058),
    tMat: sp === 'bereza' ? birchBark(tMat) : tMat, tMatFar: sp === 'bereza' ? birchBark(tMatFar) : tMatFar,
    cy, radius, height: H, base: new THREE.Color(1, 1, 1), glb: false,
  };
}

function deadKit(): TreeKit {
  const trunk = deadTrunkGeo().scale(0.85, 0.85, 0.85);
  const tm = softPlant(applySnow(new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true, vertexColors: true }), TREE_SNOW.trunk), false, 0.001);
  return {
    sp: 'dead', group: 'dead', lods: [{ foliage: null, trunk }], fMat: null, tMat: tm, tMatFar: tm,
    base: new THREE.Color(1, 1, 1), cy: 2, radius: 1.3, height: 3.4 * 0.85, glb: false,
  };
}

export function makeKits(): Record<Species, TreeKit> {
  return { elka: kitFor('elka'), bereza: kitFor('bereza'), dub: kitFor('dub'), dead: deadKit() };
}
