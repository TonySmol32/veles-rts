import * as THREE from 'three';
import { GLSL_NOISE } from './stylize';
import { smooth } from './util';
import { opt } from './perf';

/* =====================================================================
   Вода. Две части:

   1) WaterReflection — плоское отражение. Сцена ещё раз рисуется «зеркальной» камерой (отражение камеры относительно уровня воды, наклонная плоскость отсечения
      убирает всё, что ниже воды) в буфер 1/2 разрешения (на «Среднем» — 0.35 и через кадр). Рисуется ТОЛЬКО когда в кадре есть вода (сетка «мокрых» клеток карты
      проверяется пирамидой видимости) и камера не слишком далеко; без этого отражение плавно гаснет, а вода показывает градиент неба. Тени во втором проходе не пересчитываются.
      Матрица проекции запоминается в момент отрисовки, поэтому при кадровом пропуске отражение остаётся согласованным.

   2) waterShader — патч MeshStandardMaterial воды (освещение, тени и туман остаются от three):
      • глубина из карты дна (как раньше: прибой, пена на урезе, прозрачное мелководье) → цвет от бирюзового мелководья к тёмно-синей глубине;
      • бегущие волны (4 синусоиды + шум, домен «плывёт»): нормаль искажает и блики, и отражение; издали рябь сглаживается — без мерцания;
      • отражение: Френель, смешанное с градиентом неба, блик солнца, лёгкое размытие (4 отсчёта);
      • каустика (светлая сеточка) на мелководье;
      • ЛЁД: озёра замерзают целиком, море — полосой у берега (граница льда идёт от берега вглубь по мере похолодания, у неё неровный край и шуга);
        на льду — иней, трещины (рёбра ячеек Вороного), пятна снега; волн и пены нет, отражение слабое и размытое.
   ===================================================================== */
const V = new THREE.Vector3(), N = new THREE.Vector3(0, 1, 0), LA = new THREE.Vector3(), TG = new THREE.Vector3(), RP = new THREE.Vector3(), RM = new THREE.Matrix4();
const CP = new THREE.Plane(), CL = new THREE.Vector4(), Q = new THREE.Vector4();

export class WaterReflection {
  rt: THREE.WebGLRenderTarget | null = null;
  private cam = new THREE.PerspectiveCamera();
  /** общие uniform'ы шейдера воды */
  U = { uRefl: { value: null as THREE.Texture | null }, uReflVP: { value: new THREE.Matrix4() }, uReflK: { value: 0 }, uReflOv: { value: 1 } };
  private wet: THREE.Box3[] = [];
  /** сколько кадров прошло с последней отрисовки отражения */
  private since = 99; private camKey = new Float64Array(18);
  private sz = new THREE.Vector2();
  constructor(private level: number) {}

  /** клетки карты, где есть вода: [x0, z0, x1, z1] */
  setWet(cells: [number, number, number, number][]) {
    this.wet = cells.map(c => new THREE.Box3(new THREE.Vector3(c[0], -3, c[1]), new THREE.Vector3(c[2], this.level + 0.6, c[3])));
  }
  private waterVisible(fr: THREE.Frustum) { for (const b of this.wet) if (fr.intersectsBox(b)) return true; return false; }

  /** quality: 'high' | 'medium' | 'low'. Возвращает true, если отражение перерисовано в этом кадре. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, fr: THREE.Frustum, hide: THREE.Object3D[], camDist: number, quality: string, shadowBusy = false): boolean {
    const k = 1 - smooth(70, 98, camDist);
    if (quality === 'low' || k <= 0.01 || !this.wet.length || !this.waterVisible(fr)) { this.U.uReflK.value = 0; return false; }
    this.U.uReflK.value = k;
    this.since++;
    // На «Высоком» отражение рисуется каждый кадр, пока камера движется (иначе у края картинки могла бы открываться необновлённая полоса).
    // Когда камера стоит (положение, поворот, зум и пропорции те же, что в прошлом кадре), отражение обновляется через кадр — 30 раз/с:
    // отражённые ветер и юниты «отстают» не больше чем на 1/60 с, а полный повторный проход всей сцены дешевеет вдвое. Матрица отражения (uReflVP) запоминается в момент отрисовки.
    camera.updateMatrixWorld();
    const ce = camera.matrixWorld.elements, ck = this.camKey; let still = ck[16] === camera.projectionMatrix.elements[5] && ck[17] === camera.projectionMatrix.elements[0];
    for (let i = 0; i < 16; i++) { if (ck[i] !== ce[i]) still = false; ck[i] = ce[i]; }
    ck[16] = camera.projectionMatrix.elements[5]; ck[17] = camera.projectionMatrix.elements[0];
    /* reflectLess: на «Высоком» отражение обновляется каждый 2-й кадр при движении камеры и каждый 3-й в покое (≈20 Гц; рябь и размытие в шейдере скрывают разницу).
       Чтобы при редком обновлении у края кадра не открывалась необновлённая полоса, буфер рисуется с запасом OV по полю зрения (камера за 2 кадра сдвигается на доли процента);
       размер буфера растёт в OV раз — плотность текселей прежняя, а затухание у края в шейдере считается по «экранной» части (uReflOv). */
    const less = quality === 'high' && opt.reflectLess, OV = less ? 1.12 : 1;
    const every = quality === 'high' ? (less ? (still ? 3 : 2) : opt.reflectStill && still ? 2 : 1) : 2, scale = (quality === 'high' ? 0.5 : 0.35) * OV;
    this.U.uReflOv.value = OV;
    renderer.getDrawingBufferSize(this.sz);
    const w = Math.max(64, Math.floor(this.sz.x * scale)), h = Math.max(64, Math.floor(this.sz.y * scale));
    if (!this.rt || this.rt.width !== w || this.rt.height !== h) {
      this.rt?.dispose();
      this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: true, stencilBuffer: false, samples: 0 });
      this.rt.texture.minFilter = this.rt.texture.magFilter = THREE.LinearFilter; this.rt.texture.generateMipmaps = false;
      this.U.uRefl.value = this.rt.texture; this.since = 99;
    }
    if (this.since < every) return false;
    // Карта теней и отражение — два самых тяжёлых прохода кадра. Если они «срабатывают» в одном и том же кадре, время кадра рваное (то 8 мс, то 20).
    // Когда отражение можно отложить (рисуется через кадр), а тени в этом кадре обновляются — сдвигаем отражение на следующий кадр; дальше они идут вразбежку.
    // Отложить можно один раз подряд — отражение не отстанет больше чем на кадр.
    if (every > 1 && shadowBusy && this.since <= every) return false;
    this.since = 0;

    // зеркальная камера (как в three/examples Reflector)
    camera.updateMatrixWorld();
    RP.set(0, this.level, 0);
    V.setFromMatrixPosition(camera.matrixWorld);
    const view = V.clone().sub(RP).reflect(N).negate().add(RP);
    RM.extractRotation(camera.matrixWorld);
    LA.set(0, 0, -1).applyMatrix4(RM).add(V);
    TG.subVectors(RP, LA).reflect(N).negate().add(RP);
    const vc = this.cam;
    vc.position.copy(view); vc.up.set(0, 1, 0).applyMatrix4(RM).reflect(N); vc.lookAt(TG);
    vc.near = camera.near; vc.far = camera.far; vc.fov = camera.fov; vc.aspect = camera.aspect;
    vc.updateMatrixWorld(); vc.matrixWorldInverse.copy(vc.matrixWorld).invert();
    vc.projectionMatrix.copy(camera.projectionMatrix);
    vc.projectionMatrix.elements[8] *= -1; vc.projectionMatrix.elements[12] *= -1;
    vc.projectionMatrix.elements[0] /= OV; vc.projectionMatrix.elements[5] /= OV; // запас по краям (см. выше); OV = 1 — как раньше
    vc.projectionMatrixInverse.copy(vc.projectionMatrix).invert();
    // матрица для шейдера воды: мир → uv буфера (до наклонной плоскости: она меняет только глубину)
    const m = this.U.uReflVP.value;
    m.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);
    // наклонная ближняя плоскость: всё под водой отсекается без отдельных вариантов шейдеров
    CP.setFromNormalAndCoplanarPoint(N, RP).applyMatrix4(vc.matrixWorldInverse);
    CL.set(CP.normal.x, CP.normal.y, CP.normal.z, CP.constant);
    const pm = vc.projectionMatrix.elements;
    Q.x = (Math.sign(CL.x) + pm[8]) / pm[0]; Q.y = (Math.sign(CL.y) + pm[9]) / pm[5]; Q.z = -1; Q.w = (1 + pm[10]) / pm[14];
    CL.multiplyScalar(2 / CL.dot(Q));
    pm[2] = CL.x; pm[6] = CL.y; pm[10] = CL.z + 1 - 0.003; pm[14] = CL.w;

    const prevRT = renderer.getRenderTarget(), prevBg = scene.background, prevSh = renderer.shadowMap.autoUpdate, prevAC = renderer.autoClear;
    const prevCol = renderer.getClearColor(new THREE.Color()), prevA = renderer.getClearAlpha();
    const vis = hide.map(o => o.visible); hide.forEach(o => { o.visible = false; });
    scene.background = null; renderer.shadowMap.autoUpdate = false; renderer.autoClear = true; renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.rt); renderer.render(scene, vc);
    renderer.setRenderTarget(prevRT); renderer.setClearColor(prevCol, prevA); renderer.autoClear = prevAC; renderer.shadowMap.autoUpdate = prevSh; scene.background = prevBg;
    hide.forEach((o, i) => { o.visible = vis[i]; });
    return true;
  }
  dispose() { this.rt?.dispose(); this.rt = null; }
}

/** Общие uniform'ы воды (дополняют карту дна из world.ts) */
export function makeWaterUniforms(ponds: { x: number; z: number; r: number }[], snow: { value: number }, sunDir: { value: THREE.Vector3 }, sunCol: { value: THREE.Color }) {
  const pv = [0, 1, 2].map(i => ponds[i] ? new THREE.Vector4(ponds[i].x, ponds[i].z, ponds[i].r, 1) : new THREE.Vector4(-999, -999, 0, 0));
  return {
    uIce: { value: 0 }, uPonds: { value: pv }, uSnowW: snow, uSunDirW: sunDir, uSunColW: sunCol,
    uSkyH: { value: new THREE.Color(0.56, 0.68, 0.8) }, uSkyZ: { value: new THREE.Color(0.35, 0.5, 0.8) },
    uWShallow: { value: new THREE.Color(0.04, 0.3, 0.3) }, uWDeep: { value: new THREE.Color(0.01, 0.09, 0.2) },
  };
}

/** Фрагментный патч воды. Подставляется вместо прежнего блока в world.ts → buildWater. */
export const WATER_HEAD = `uniform sampler2D uSea; uniform vec4 uSeaDom; uniform float uWTime, uAmp, uLevel, uIce, uSnowW, uReflK, uReflOv;
uniform vec4 uPonds[3]; uniform vec3 uSunDirW, uSunColW, uSkyH, uSkyZ, uWShallow, uWDeep; uniform sampler2D uRefl; uniform mat4 uReflVP;
${GLSL_NOISE}
vec2 h22_(vec2 p){ return vec2(h21_(p), h21_(p + 17.31)); }
// градиент высоты волн (наклон поверхности): бегущие волны + «плывущий» шум против периодичности
vec2 wGrad_(vec2 p, float t){
  vec2 w = vec2(vn2_(p * 0.21 + t * 0.03), vn2_(p * 0.21 + 7.7 - t * 0.025)) - 0.5;
  vec2 q = p + w * 3.2;
  vec2 g = vec2(1.3, 0.9) * cos(dot(q, vec2(1.3, 0.9)) + t * 1.1) * 0.075
         + vec2(-0.8, 1.7) * cos(dot(q, vec2(-0.8, 1.7)) + t * 1.35 + 1.3) * 0.06
         + vec2(2.7, -1.9) * cos(dot(q, vec2(2.7, -1.9)) + t * 1.9 + 2.1) * 0.035
         + vec2(-3.6, -2.9) * cos(dot(q, vec2(-3.6, -2.9)) + t * 2.4 + 0.4) * 0.022;
  vec2 r = p * 4.3 + vec2(t * 0.35, -t * 0.28); float n0 = vn2_(r);
  g += vec2(vn2_(r + vec2(0.06, 0.0)) - n0, vn2_(r + vec2(0.0, 0.06)) - n0) * (1.0 / 0.06) * 0.018;
  return g;
}
`;

export const WATER_MAP = `#include <map_fragment>
  float th_ = texture2D(uSea, (vWPos.xz - uSeaDom.xy + 0.5) / uSeaDom.zw).r;      // высота дна / суши под этой точкой
  float dp0_ = uLevel - th_;                                                        // глубина в покое
  float cd_ = distance(cameraPosition, vWPos);
  // ---- лёд: озёра замерзают целиком, море — полосой у берега; граница растёт от берега вглубь и неровная
  float lake_ = 0.0;
  for (int i = 0; i < 3; i++) lake_ = max(lake_, (1.0 - smoothstep(uPonds[i].z + 1.5, uPonds[i].z + 4.5, distance(vWPos.xz, uPonds[i].xy))) * uPonds[i].w);
  float inz_ = vn2_(vWPos.xz * 0.45 + 3.1) * 0.6 + vn2_(vWPos.xz * 1.3) * 0.4;
  float frz_ = uIce > 0.001 ? smoothstep(0.0, 0.22, uIce * mix(0.95, 3.2, lake_) * 1.15 - dp0_ + (inz_ - 0.5) * 0.45 - 0.05) : 0.0;
  float ph_ = vWPos.x * 0.06 + vWPos.z * 0.045;                                      // фаза зависит от места — урез не ходит ровной полосой
  float sw_ = (0.16 * sin(uWTime * 0.55 + ph_) + 0.05 * sin(uWTime * 1.3 + ph_ * 2.7 + 1.7)) * (1.0 - frz_);
  float dp_ = dp0_ + sw_ * uAmp;                                                      // глубина воды над дном
  if (dp_ < 0.0) discard;
  float e_ = smoothstep(0.0, 0.2, dp_);
  float fn_ = 0.55 + 0.45 * sin(vWPos.x * 2.1 + uWTime * 0.9) * sin(vWPos.z * 1.7 - uWTime * 0.7);
  float foam_ = (1.0 - smoothstep(0.0, 0.075, dp_)) * (0.6 + 0.4 * fn_) * uAmp * (1.0 - frz_);
  // ---- цвет воды: бирюзовое мелководье → тёмно-синяя глубина; прозрачность растёт с глубиной
  float deep_ = smoothstep(0.05, 1.45, dp_);
  vec3 body_ = mix(uWShallow, uWDeep, deep_);
  float a_ = mix(0.42, 0.86, deep_);
  // рябь: сглаживается с расстоянием (без мерцания), на мелководье и у льда слабее
  vec2 gr_ = wGrad_(vWPos.xz, uWTime) * (1.0 - 0.7 * smoothstep(14.0, 90.0, cd_)) * mix(0.55, 1.0, deep_) * (1.0 - frz_);
  // ---- лёд
  float snowM_ = 0.0, crack_ = 0.0;
  if (frz_ > 0.001) {
    vec2 ip_ = vWPos.xz;
    float fr1_ = vn2_(ip_ * 0.9) * 0.55 + vn2_(ip_ * 2.7 + 5.0) * 0.45;
    vec2 cp_ = ip_ * 0.38, ci_ = floor(cp_), cf_ = fract(cp_); float d1_ = 8.0, d2_ = 8.0;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { vec2 g_ = vec2(float(i), float(j)); vec2 r_ = g_ + h22_(ci_ + g_) - cf_; float dd_ = dot(r_, r_); if (dd_ < d1_) { d2_ = d1_; d1_ = dd_; } else if (dd_ < d2_) d2_ = dd_; }
    float edge_ = sqrt(d2_) - sqrt(d1_);
    crack_ = (1.0 - smoothstep(0.0, 0.06, edge_)) * smoothstep(0.18, 0.4, h21_(floor(ip_ * 0.19) + 3.7)); // трещины не везде, а «длинными» пучками
    vec3 iceDeep_ = vec3(0.1, 0.23, 0.33), iceFrost_ = vec3(0.42, 0.56, 0.66);
    vec3 iceC_ = mix(iceDeep_, iceFrost_, smoothstep(0.3, 0.85, fr1_) * 0.75);
    iceC_ = mix(iceC_, vec3(0.03, 0.07, 0.12), crack_ * 0.8);
    iceC_ += vec3(0.5, 0.58, 0.64) * (1.0 - smoothstep(0.05, 0.12, abs(edge_ - 0.085))) * 0.12 * smoothstep(0.18, 0.4, h21_(floor(ip_ * 0.19) + 3.7)); // светлая кромка трещины
    snowM_ = smoothstep(0.55, 0.78, vn2_(ip_ * 0.55 + 9.0) * 0.7 + vn2_(ip_ * 2.2) * 0.3) * smoothstep(0.0, 0.5, uSnowW);
    iceC_ = mix(iceC_, vec3(0.6, 0.66, 0.74), snowM_ * 0.75);
    iceC_ = mix(iceC_, vec3(0.58, 0.66, 0.72), (1.0 - smoothstep(0.1, 0.55, frz_)) * 0.6); // шуга на кромке льда
    body_ = mix(body_, iceC_, frz_); a_ = mix(a_, 0.97, frz_);
  }
  diffuseColor.rgb = mix(body_, vec3(0.9, 0.95, 1.0), foam_ * 0.85);
  diffuseColor.a = mix(a_ * 0.2, a_, e_);
`;

export const WATER_NORMAL = `#include <normal_fragment_maps>
  vec2 gn_ = gr_ + (frz_ > 0.001 ? (vec2(vn2_(vWPos.xz * 3.1), vn2_(vWPos.xz * 3.1 + 7.0)) - 0.5) * 0.12 * frz_ : vec2(0.0));
  vec3 Nw_ = normalize(vec3(-gn_.x, 1.0, -gn_.y));
  normal = normalize((viewMatrix * vec4(Nw_, 0.0)).xyz);
`;

export const WATER_FINAL = `{
    vec3 Vw_ = normalize(cameraPosition - vWPos);
    vec3 Rw_ = reflect(-Vw_, Nw_); Rw_.y = abs(Rw_.y);
    float cosT_ = clamp(dot(Nw_, Vw_), 0.0, 1.0);
    float F_ = 0.1 + 0.9 * pow(1.0 - cosT_, 4.0);                                    // стилизованный Френель: отражение заметно и сверху
    vec3 sky_ = mix(uSkyH, uSkyZ, pow(clamp(Rw_.y, 0.0, 1.0), 0.55));
    vec3 Ls_ = normalize(uSunDirW);
    // экранные координаты отражения; рябь искажает их, с расстоянием слабее
    vec4 rc_ = uReflVP * vec4(vWPos, 1.0);
    vec2 ruv_ = rc_.xy / rc_.w + gn_ * (0.07 / (1.0 + 0.03 * cd_));
    vec3 refl_ = sky_;
    if (uReflK > 0.01) {
      vec2 bl_ = vec2(0.0035, 0.0035) * (1.0 + 3.0 * frz_);
      vec4 r0_ = texture2D(uRefl, ruv_) * 0.4 + texture2D(uRefl, ruv_ + bl_) * 0.15 + texture2D(uRefl, ruv_ - bl_) * 0.15 + texture2D(uRefl, ruv_ + bl_ * vec2(1.0, -1.0)) * 0.15 + texture2D(uRefl, ruv_ - bl_ * vec2(1.0, -1.0)) * 0.15;
      vec2 iu_ = (ruv_ - 0.5) * uReflOv + 0.5;   // затухание у края — по экранной части буфера (запас uReflOv за кадром не считается)
      float ins_ = smoothstep(0.0, 0.03, iu_.x) * smoothstep(1.0, 0.97, iu_.x) * smoothstep(0.0, 0.03, iu_.y) * smoothstep(1.0, 0.97, iu_.y);
      refl_ = mix(sky_, r0_.rgb, clamp(r0_.a, 0.0, 1.0) * ins_ * uReflK);
    }
    float Fw_ = min(F_, 0.5) * mix(0.6, 1.0, deep_);
    // лёд отражает слабо (матовый, с инеем и снегом), открытая вода — заметно
    Fw_ = mix(Fw_, F_ * 0.2 * (1.0 - snowM_), frz_) * e_;
    float glint_ = (pow(max(dot(Rw_, Ls_), 0.0), 300.0) * 3.5 + pow(max(dot(Rw_, Ls_), 0.0), 40.0) * 0.06) * (1.0 - frz_ * 0.8) * (1.0 - foam_);
    // каустика на мелководье: светлая подвижная сеточка
    vec2 cq_ = vWPos.xz * 1.9 + vec2(uWTime * 0.25, -uWTime * 0.2) + gr_ * 1.5;
    float c1_ = 1.0 - abs(2.0 * vn2_(cq_) - 1.0), c2_ = 1.0 - abs(2.0 * vn2_(cq_ * 1.7 + vec2(-uWTime * 0.3, uWTime * 0.22) + 4.0) - 1.0);
    float cs_ = pow(c1_ * c2_, 5.0) * (1.0 - smoothstep(0.15, 1.25, dp_)) * (1.0 - frz_) * (1.0 - smoothstep(30.0, 70.0, cd_));
    vec3 sunC_ = uSunColW;
    outgoingLight = mix(outgoingLight, refl_, Fw_);
    outgoingLight += sunC_ * glint_ * 0.5 + sunC_ * vec3(0.8, 1.0, 0.85) * cs_ * 0.22;
    diffuseColor.a = max(diffuseColor.a, Fw_ * 0.92 + glint_ * 0.4 + cs_ * 0.25);
    diffuseColor.a = max(diffuseColor.a, foam_ * 0.9);
  }
  #include <opaque_fragment>`;
