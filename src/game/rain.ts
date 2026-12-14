import * as THREE from 'three';
import { lookU } from './look';

/* =====================================================================
   ДОЖДЬ.
   Идёт нечасто: чаще всего осенью, реже весной и летом, зимой — никогда (там снег). Каждый ливень — плавное начало (≈15 с),
   1–2 минуты основной силы и такое же плавное затишье. Что меняется:
     • небо темнеет и затягивается серой дымкой, солнце тусклее (applyLighting);
     • струи дождя — один instanced-меш из лент, обращённых к камере (на любом зуме, привязаны к миру, а не к экрану);
     • МОКРОТА (uWet): темнеет только земля и трава (шейдер земли). Здания, деревья и юниты цвет НЕ меняют — на них (и на земле) вспыхивают
       маленькие полупрозрачные брызги капель (look.ts, шейдер земли). Земля высыхает медленно (≈1.5 мин);
     • ЛУЖИ (uPud): на ровной земле в низинах растут тёмные «зеркальные» пятна с кругами от капель (шейдер земли, world.ts), после дождя усыхают.
   Всё считается шейдерами: 1 draw-call на струи, без новых источников света и текстур.
   ===================================================================== */
export const RAIN_U = {
  /** мокрота поверхностей 0…1 */
  uWet: { value: 0 },
  /** размер луж 0…1 */
  uPud: { value: 0 },
  uTime: { value: 0 },
  /** «идёт ли дождь прямо сейчас» 0…1 — круги на лужах рисуются только пока он идёт; после ливня лужи гладкие */
  uRing: { value: 0 },
};

/** доля осени, с которой в небе появляются первые снежинки (см. snow.ts: snowfall) */
const SNOWFALL_FROM = 0.86;
const N = 9000;
const VS = /* glsl */`
attribute vec3 aOff; attribute vec4 aSeed;
uniform float uTime, uSize, uHeight, uI, uSlant; uniform vec3 uCenter;
uniform sampler2D uHeightTex; uniform vec2 uHWorld; uniform vec2 uHRange;
varying float vA; varying float vU;
void main() {
  vec3 b = aSeed.xyz;
  float vis = step(fract(b.x * 13.7 + b.z * 7.3 + b.y * 3.1), uI);
  float fall = 24.0 + aSeed.w * 9.0;
  float y = fract(b.y - uTime * fall / uHeight);
  vec3 p;
  p.x = (fract(b.x - uCenter.x / uSize) - 0.5) * uSize + uCenter.x - (y - 0.5) * uHeight * uSlant;
  p.z = (fract(b.z - uCenter.z / uSize) - 0.5) * uSize + uCenter.z;
  p.y = uCenter.y + y * uHeight;
  vec3 dir = normalize(vec3(-uSlant, -1.0, 0.0));
  vec3 toCam = cameraPosition - p; float dist = length(toCam);
  vec3 right = normalize(cross(dir, toCam));
  float len = (0.31 + aSeed.w * 0.27) * (1.0 + dist * 0.008);
  float wd = max(0.008, dist * 0.00058);
  vec3 wp = p + dir * len * aOff.y + right * wd * aOff.x * 2.0;
  vU = aOff.x * 2.0;
  vA = vis * (0.085 + 0.25 * aOff.y) * smoothstep(2.5, 11.0, dist) * smoothstep(0.0, 0.06, y) * (1.0 - smoothstep(130.0, 260.0, dist) * 0.7);
  // у самой земли струи гаснут: на поверхности нет резких светлых «чёрточек-брызг»
  float gh_ = texture2D(uHeightTex, (p.xz + 0.5) / (uHWorld + 1.0)).r * uHRange.y + uHRange.x;
  vA *= mix(0.4, 1.0, smoothstep(gh_, gh_ + 2.2, wp.y));
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;
const FS = /* glsl */`
uniform vec3 uCol; uniform float uOpacity;
varying float vA; varying float vU;
void main() {
  float a = vA * (1.0 - abs(vU)) * uOpacity;
  if (a < 0.004) discard;
  gl_FragColor = vec4(uCol, a);
}`;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const _c = new THREE.Color();

export class Rain {
  /** сила дождя 0…1 (плавно растёт и затихает) и целевая сила */
  intensity = 0; target = 0;
  wet = 0; pud = 0; ring = 0;
  /** густота струй в воздухе 0…1: за последние ~10 с ливня плавно редеет до нуля, и когда дождь закончился, с неба не падает ничего */
  drops = 0;
  private timer = 0; private left = 0;
  private mesh: THREE.Mesh;
  private season: () => number;
  private U = {
    uTime: { value: 0 }, uSize: { value: 60 }, uHeight: { value: 40 }, uI: { value: 0 }, uSlant: { value: 0.12 },
    uCenter: { value: new THREE.Vector3() }, uCol: { value: new THREE.Color(0.75, 0.82, 0.9) }, uOpacity: { value: 1 },
    uHeightTex: lookU.uHeightTex, uHWorld: lookU.uHWorld, uHRange: lookU.uHRange,
  };
  constructor(scene: THREE.Scene, season: () => number) {
    this.season = season;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3)); // шейдером не используется, но нужен three
    g.setAttribute('aOff', new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const seed = new Float32Array(N * 4); let s = 12345; const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    for (let i = 0; i < seed.length; i++) seed[i] = r();
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    g.instanceCount = N;
    const mat = new THREE.ShaderMaterial({ uniforms: this.U, vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide, fog: false });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 50; this.mesh.visible = false;
    scene.add(this.mesh);
    this.schedule(true);
  }

  /** Когда следующий дождь: осень — каждые 2.5–5.5 минут, весна / лето — 9–18 минут; зимой не бывает. */
  private schedule(first = false) {
    const a = Math.floor(this.season()) % 4;
    const [lo, hi] = a === 2 ? [150, 330] : a === 3 ? [600, 900] : [540, 1100];
    this.timer = (first ? 0.6 : 1) * (lo + Math.random() * (hi - lo));
  }
  /** Запустить ливень сразу (для отладки: `__game.rain.start()`). */
  start(sec = 80 + Math.random() * 60) { this.left = sec; this.target = 0.75 + Math.random() * 0.25; }
  stop() { this.left = 0; this.target = 0; this.drops = 0; this.ring = 0; this.timer = 400; }
  get raining() { return this.target > 0; }

  /** Каждый кадр. dtGame — игровое время (0 на паузе), dtReal — реальное; camTarget — точка, на которую смотрит камера. */
  update(dtReal: number, dtGame: number, camTarget: THREE.Vector3, camDist: number, snow: number) {
    const sf = this.season(), a = Math.floor(sf) % 4, fr = sf - Math.floor(sf);
    // первый снег: с начала снегопада (конец осени) и всю зиму дождя нет; дождь, который шёл, обрывается сразу
    const snowing = a === 3 || (a === 2 && fr >= SNOWFALL_FROM) || snow > 0.02;
    // под конец осени новый ливень уже не начинаем — чтобы он не оборвался через минуту
    const lateAutumn = a === 2 && fr >= SNOWFALL_FROM - 0.04;
    if (this.target > 0) {
      this.left -= dtGame;
      if (this.left <= 0 || snowing) { this.target = 0; this.schedule(); }
    } else if (!snowing && !lateAutumn && dtGame > 0) {
      this.timer -= dtGame;
      if (this.timer <= 0) this.start();
    }
    // небо и мокрота меняются плавно (затишье), а вот струи в воздухе прекращаются раньше
    const k = Math.min(1, dtReal * (snowing ? 0.5 : 0.09));
    this.intensity += (this.target - this.intensity) * k;
    if (this.target === 0 && this.intensity < 0.004) this.intensity = 0;
    const rain = this.intensity;
    this.wet = rain > 0.02 ? Math.min(1, this.wet + dtReal * 0.05 * rain) : Math.max(0, this.wet - dtReal * 0.011);
    this.pud = rain > 0.05 ? Math.min(1, this.pud + dtReal * 0.018 * rain) : Math.max(0, this.pud - dtReal * 0.0075);
    if (snow > 0.05) { this.wet = Math.max(0, this.wet - dtReal * 0.1); this.pud = Math.max(0, this.pud - dtReal * 0.1); }
    // струи: пока дождь идёт — по силе ливня, к концу (последние 10 с) редеют; кончился — за ~1 с исчезают совсем
    if (this.target > 0) {
      const want = this.intensity * Math.min(1, Math.max(0, this.left) / 10);
      this.drops += (want - this.drops) * Math.min(1, dtReal * 1.5);
    } else this.drops = Math.max(0, this.drops - dtReal * 1.2);
    if (this.target === 0 && this.drops < 0.02) this.drops = 0;
    if (this.drops < 0.004) this.drops = 0;
    // круги на лужах, воде и брызги — только пока идут струи: стоит дождю кончиться, они пропадают сразу
    if (this.target > 0 && this.drops > 0) this.ring += (this.drops - this.ring) * Math.min(1, dtReal * 2.5); else this.ring = 0;
    if (this.ring < 0.004) this.ring = 0;
    RAIN_U.uRing.value = this.ring;
    RAIN_U.uWet.value = this.wet; RAIN_U.uPud.value = this.pud;
    RAIN_U.uTime.value = (RAIN_U.uTime.value + dtReal) % 3000;
    lookU.uSplash.value = this.ring; lookU.uSplT.value = RAIN_U.uTime.value;
    const U = this.U;
    this.mesh.visible = this.drops > 0;
    if (this.mesh.visible) {
      U.uTime.value = RAIN_U.uTime.value; U.uI.value = Math.min(0.62, this.drops * 0.65);
      U.uSize.value = Math.min(135, Math.max(46, camDist * 1.35)); U.uHeight.value = 30 + camDist * 0.35;
      U.uCenter.value.set(camTarget.x, Math.max(0, camTarget.y) - 1, camTarget.z);
    }
  }

  /** Серое небо, тусклое солнце, плотная дымка. Вызывается после updateLighting() каждый кадр. day — 0 (ночь) … 1 (день). */
  applyLighting(sun: THREE.DirectionalLight, hemi: THREE.HemisphereLight, fog: THREE.FogExp2, day: number) {
    const i = this.intensity; if (i <= 0.002) return;
    sun.intensity *= 1 - 0.62 * i;
    hemi.intensity *= 1 - 0.12 * i;
    const g = lerp(0.1, 0.5, day);
    fog.color.lerp(_c.setRGB(g * 0.92, g, g * 1.06), 0.5 * i);
    fog.density *= 1 + 0.45 * i;
    this.U.uCol.value.setRGB(lerp(0.2, 0.74, day), lerp(0.24, 0.8, day), lerp(0.32, 0.88, day));
    this.U.uOpacity.value = lerp(0.7, 1.0, day);
  }
}
