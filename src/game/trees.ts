import * as THREE from 'three';
import { applySnow, TREE_U, type SnowOpts } from './fx';
import { TREE_HEIGHT, TREE_SNOW } from './palette';
import { deadTrunkGeo } from './nature';
import { firParts, oakParts, birchParts, type TreeParts } from './treegen';
import { GLSL_NOISE } from './stylize';
import { leafAtlas } from './leaves';

/* =====================================================================
   Деревья: ель (elka), берёза (bereza), дуб (dub) + сухое дерево.

   • Формы строятся кодом (treegen.ts): ель — ярусы-«юбки», дуб и берёза — крона из «листовых кластеров»-подушек на ветвях (купол + веер карточек
     с UV в атласе листьев leaves.ts, нормали — сфера кластера), по пять форм на породу, три уровня детализации. Цвет и AO запечены в вершины.
   • Материал «живой» (softPlant): на кроне рисованные пятна листвы, лёгкое покачивание на ветру,
     просвет на контровом свете и мягкая кромка — как в рисованных играх.
   • У каждого уровня — два меша: крона (меняет цвет по сезонам, зимой у лиственных
     уменьшается) и ствол. Оттенок каждого дерева задаётся instanceColor.
   • Выбор уровня по расстоянию и отсечение невидимых деревьев — в world.ts (updateForestView).
   • У берёзы белая кора с чёрными «штрихами» рисуется маленьким шейдером (без текстуры).
   ===================================================================== */
export type Species = 'elka' | 'bereza' | 'dub' | 'dead';
export interface TreeLod { foliage: THREE.BufferGeometry | null; trunk: THREE.BufferGeometry;
  /** упрощённая крона для карты теней (у лиственных; у ели тень бросает сама крона) */
  shadow?: THREE.BufferGeometry | null }
export interface TreeKit {
  sp: Species; group: 'conifer' | 'broad' | 'dead';
  /** уровни детализации: 0 — ближний, дальше — всё проще */
  lods: TreeLod[];
  /** варианты формы (разные деревья одной породы): vars[v] — три уровня детализации; lods === vars[0] */
  vars: TreeLod[][];
  fMat: THREE.Material | null;
  /** материал «теневого двойника» кроны (лиственные): невидим в кадре, геометрия — упрощённая крона; null — крона отбрасывает тень сама */
  sMat: THREE.Material | null;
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

/** Общая «мягкая» доработка шейдера растений. leaf — рисованные пятна листвы и просвет; sway — амплитуда ветра;
 *  crown — крона лиственных (листовые кластеры): мягкие крупные пятна вместо мелких, а контровой свет и рим считает сам leafCut. */
export function softPlant(mat: THREE.Material, leaf: boolean, sway: number, crown = false) {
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
        ${leaf && crown ? `{
          vec3 q_ = vWPos * 1.5;
          float dab_ = vn3_(q_) * 0.65 + vn3_(q_ * 2.7 + 11.3) * 0.35;
          diffuseColor.rgb *= 0.88 + 0.26 * dab_;
        }` : leaf ? `{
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
          ${leaf && crown ? `` : leaf ? `outgoingLight += diffuseColor.rgb * uSunCol_ * (0.16 + 0.55 * back_) * rim_ * (0.5 + 0.5 * wrap_);
          outgoingLight += diffuseColor.rgb * vec3(0.05, 0.075, 0.05) * (1.0 - wrap_) * 0.6;` : `outgoingLight += diffuseColor.rgb * uSunCol_ * 0.08 * rim_;`}
        }
        #include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => key + `|soft${leaf ? 'L' : 'T'}${crown ? 'C' : ''}${sway}`;
  mat.needsUpdate = true;
  return mat;
}

/** Крона лиственных — «листовые кластеры» (treegen.ts) с настоящими UV в атласе листьев (leaves.ts): вырез по альфе (alpha-to-coverage по MSAA),
 *  у каждого листа свой оттенок и яркость; тёплые кончики и холодная глубина нарисованы в самом атласе.
 *  Листья осыпаются по одному: uLeaf (1 → 0) убирает листья с номером выше порога, зимой остаются голые ветви.
 *  Шейдинг (всё считается от альбедо, поэтому осенние цвета и оттенок дерева сохраняются):
 *   • нормали — сфера кластера, поэтому свет читается «подушками»; низ подушки получает холодный сине-зелёный заполняющий свет,
 *     верх и центр — тёплый жёлто-зелёный;
 *   • подповерхностное рассеяние на контровом свете: окрашенное в жёлто-зелёный, сильнее на тонких слоях (карточки, кромка) и снаружи кроны (AO);
 *   • AO запечён в вершины (aCr.x) — от центра кроны; пол яркости не даёт теням стать чёрными.
 *  Крона не отбрасывает тень сама (карточки с вырезом дали бы квадраты) — вместо неё работает упрощённая крона (kit.sMat, см. attachShadowProxy). */
export function leafCut(mat: THREE.MeshStandardMaterial) {
  mat.side = THREE.DoubleSide; mat.alphaTest = 0.5; mat.alphaToCoverage = true;
  const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = function (this: THREE.Material, shader: any, renderer: any) {
    prev.call(this, shader, renderer);
    shader.uniforms.uLeafTex = { value: leafAtlas() }; shader.uniforms.uLeaf_ = TREE_U.uLeaf;
    shader.vertexShader = 'attribute vec2 aLeafUv; attribute vec3 aCr; varying vec2 vLUv; varying vec3 vCr; varying float vAut;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vLUv = aLeafUv; vCr = aCr; vAut = 0.0;
      #ifdef USE_INSTANCING_COLOR
        vAut = clamp((instanceColor.r - 2.0) / 4.0, 0.0, 1.0); // осенние множители цвета (r ≥ 7) — летом r ≈ 1
      #endif`);
    shader.fragmentShader = 'uniform sampler2D uLeafTex; uniform float uLeaf_; varying vec2 vLUv; varying vec3 vCr; varying float vAut;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec4 lt_ = texture2D(uLeafTex, vLUv);
        // у силуэта листья выпадают ПО ОДНОМУ (по номеру листа в атласе): контур кроны и подушек собран из настоящих листьев, а не гладких сфер
        // издали листья выпадают на кромке слабее (иначе контур дерева «рваный»), а покрытие мип-уровней компенсируется: мелкие листья не тают в дымку и не мерцают
        vec2 dxl_ = dFdx(vLUv) * 1024.0, dyl_ = dFdy(vLUv) * 1024.0;
        float lod_ = max(0.0, 0.5 * log2(max(max(dot(dxl_, dxl_), dot(dyl_, dyl_)), 1.0)));
        lt_.a = min(1.0, lt_.a * (1.0 + 0.2 * lod_));
        float far_ = smoothstep(24.0, 60.0, length(vViewPosition));
        float ed_ = smoothstep(0.22, 1.0, 1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition)))) * (1.0 - far_);
        diffuseColor.a *= lt_.a * smoothstep(lt_.g - 0.1, lt_.g, uLeaf_ * 1.08 * (1.0 - 0.38 * ed_));
        // R — яркость листа, B — оттенок: холодная глубина (синевато-зелёный) → тёплые кончики (жёлто-зелёный)
        // оттенок листа — лишь лёгкий сдвиг (раньше от синего до жёлтого: крона «горела» кислотными пятнами)
        diffuseColor.rgb *= mix(0.44, 1.48, lt_.r) * mix(vec3(0.9, 0.98, 1.03), vec3(1.1, 1.04, 0.8), lt_.b);
        // осенью холодный сине-зелёный низ подушек не остаётся зелёным: он уходит в тёмную красно-бурую глубину
        diffuseColor.rgb *= mix(vec3(1.0), vec3(1.9, 0.4, 0.34), vAut * vCr.z) * mix(1.0, 0.5, vAut); // и общая яркость ниже: множители осени (×8) иначе пережигают светлые верха в кремовый
        if (!gl_FrontFacing) diffuseColor.rgb *= 0.88; // изнанка подушки (видна сквозь просветы) чуть темнее, но без чёрных «дыр»
      }`)
      .replace('#include <opaque_fragment>', `{
          vec3 Vw_ = normalize(cameraPosition - vWPos);
          vec3 Nw_ = normalize(inverseTransformDirection(normal, viewMatrix));
          vec3 Ls_ = normalize(uSunDir_);
          float ao_ = vCr.x, thin_ = vCr.y;
          float day_ = smoothstep(0.08, 0.55, max(uSunCol_.r, max(uSunCol_.g, uSunCol_.b)));
          float lit_ = clamp(dot(Nw_, Ls_) * 0.5 + 0.5, 0.0, 1.0);
          // низ подушки и тень: холодный сине-зелёный заполняющий свет вместо серо-чёрного
          float under_ = smoothstep(0.1, -0.75, Nw_.y);
          outgoingLight += diffuseColor.rgb * vec3(0.05, 0.085, 0.08) * (0.4 + 0.9 * under_) * (1.0 - 0.55 * lit_) * (0.3 + 0.7 * day_);
          // верх и центр освещённой стороны подушки: тёплый золотистый оттенок (мягкий)
          float top_ = smoothstep(0.3, 0.95, Nw_.y) * smoothstep(0.35, 1.0, lit_) * (0.4 + 0.6 * ao_);
          outgoingLight += diffuseColor.rgb * uSunCol_ * vec3(0.8, 0.76, 0.3) * 0.13 * top_;
          // подповерхностное рассеяние: солнце позади листвы (если смотреть с камеры) просвечивает её жёлто-зелёным
          vec3 Hs_ = normalize(Ls_ + Nw_ * 0.3);
          float tr_ = pow(clamp(dot(Vw_, -Hs_), 0.0, 1.0), 2.2);
          float sss_ = tr_ * (0.3 + 0.7 * thin_) * (0.35 + 0.65 * ao_) * (1.0 - 0.45 * lit_);
          outgoingLight += diffuseColor.rgb * mix(vec3(1.0), vec3(0.88, 1.1, 0.5), 0.7) * uSunCol_ * sss_ * 1.45;
          // пол яркости: самые тёмные места — глубокий зелёный, не чёрный
          outgoingLight = max(outgoingLight, diffuseColor.rgb * vec3(0.1, 0.12, 0.1) * (0.25 + 0.75 * day_));
        }
        #include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => key + '|leafcut3';
  mat.needsUpdate = true;
  return mat;
}

/** Невидимый в основном проходе материал для «упрощённой кроны» теней: все вершины уходят за пределы экрана (в основной кадр ничего не попадает),
 *  а карта теней рисует эту геометрию своим depth-материалом (side = FrontSide → в карту пишутся задние грани, как у одностороннего меша). */
export function shadowProxyMat() {
  const m = new THREE.ShaderMaterial({ vertexShader: 'void main() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }', fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }' });
  m.colorWrite = false; m.depthWrite = false; m.userData.noLook = true;
  return m;
}
/** Прицепляет к инстанс-мешу кроны «теневой» двойник: общий буфер матриц и общее число экземпляров, но геометрия — упрощённая крона.
 *  Сам меш кроны тени не бросает (castShadow = false), бросает двойник. */
export function attachShadowProxy(fm: THREE.InstancedMesh, shadow: THREE.BufferGeometry, mat: THREE.Material, cast: boolean) {
  const sm = new THREE.InstancedMesh(shadow, mat, 1);
  sm.instanceMatrix = fm.instanceMatrix;
  Object.defineProperty(sm, 'count', { get: () => fm.count, set: () => { /* число экземпляров ведёт крона */ }, configurable: true });
  sm.castShadow = cast; sm.receiveShadow = false; sm.frustumCulled = false; sm.matrixAutoUpdate = false;
  fm.castShadow = false; fm.add(sm);
  return sm;
}

export const plantMat = (o: SnowOpts, leaf: boolean, sway: number) =>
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
/** сколько разных форм у каждой породы (у сухого дерева — одна) */
export const NVAR = 5;
function kitFor(sp: 'elka' | 'bereza' | 'dub'): TreeKit {
  const H = TREE_HEIGHT[sp], build = sp === 'elka' ? firParts : sp === 'dub' ? oakParts : birchParts;
  const vars: TreeLod[][] = [];
  let cy = 0, radius = 0;
  for (let v = 0; v < NVAR; v++) {
    const lods: TreeLod[] = [];
    for (let l = 0; l < 3; l++) {
      const p: TreeParts = build(H, l, 3 + SEEDS + v * 19, v); // одинаковый seed на всех уровнях одного варианта — форма не «прыгает» при смене LOD
      if (l === 0) { if (v === 0) cy = p.cy; radius = Math.max(radius, p.radius); }
      lods.push({ foliage: p.foliage, trunk: p.trunk, shadow: p.shadow ?? null });
    }
    vars.push(lods);
  }
  const lods = vars[0];
  const group = sp === 'elka' ? 'conifer' : 'broad';
  const tMat = plantMat(TREE_SNOW.trunk, false, 0.0016), tMatFar = plantMat(TREE_SNOW.trunk, false, 0.0016);
  return {
    sp, group, lods, vars, fMat: group === 'conifer' ? plantMat(TREE_SNOW.conifer, true, 0.0042) : leafCut(softPlant(applySnow(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 }), TREE_SNOW.broad), true, 0.0058, true) as THREE.MeshStandardMaterial),
    sMat: group === 'conifer' ? null : shadowProxyMat(),
    tMat: sp === 'bereza' ? birchBark(tMat) : tMat, tMatFar: sp === 'bereza' ? birchBark(tMatFar) : tMatFar,
    cy, radius, height: H, base: new THREE.Color(1, 1, 1), glb: false,
  };
}

function deadKit(): TreeKit {
  const trunk = deadTrunkGeo().scale(0.85, 0.85, 0.85);
  const tm = softPlant(applySnow(new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true, vertexColors: true }), TREE_SNOW.trunk), false, 0.001);
  return {
    sp: 'dead', group: 'dead', lods: [{ foliage: null, trunk }], vars: [[{ foliage: null, trunk }]], fMat: null, sMat: null, tMat: tm, tMatFar: tm,
    base: new THREE.Color(1, 1, 1), cy: 2, radius: 1.3, height: 3.4 * 0.85, glb: false,
  };
}

export function makeKits(): Record<Species, TreeKit> {
  return { elka: kitFor('elka'), bereza: kitFor('bereza'), dub: kitFor('dub'), dead: deadKit() };
}

/** Дуб Священной рощи (один большой, не из инстансов): те же листовые кластеры и тот же материал кроны, что у обычных дубов. */
export function groveOak() {
  const op = oakParts(4.6, 0, 21);
  const trunk = new THREE.Mesh(op.trunk, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, color: new THREE.Color(0.85, 0.9, 0.9) }));
  const fm = leafCut(softPlant(applySnow(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 }), TREE_SNOW.broad), true, 0.0058, true) as THREE.MeshStandardMaterial);
  fm.color.setRGB(0.74, 1.05, 1.0);
  const fol = new THREE.Mesh(op.foliage, fm);
  const sh = new THREE.Mesh(op.shadow!, shadowProxyMat()); sh.castShadow = true; sh.frustumCulled = false; sh.matrixAutoUpdate = false;
  fol.add(sh);
  return { trunk, fol };
}
