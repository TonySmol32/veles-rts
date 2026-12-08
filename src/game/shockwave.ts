import * as THREE from 'three';

/* =====================================================================
   Волна-искажение после захвата земли.

   Раньше от идола расходилось плотное золотое кольцо (RingGeometry, при росте — всё толще). Теперь это тонкая «рябь» самого воздуха:
   • при включённой постобработке волну рисует финальный проход (post.ts): для каждого пикселя луч камеры пересекает землю, считается
     расстояние до центра волны, и вблизи гребня картинка смещается по радиусу (в мировых единицах, потом проецируется обратно —
     искажение честно следует перспективе). Гребень чуть подсвечен тёплым;
   • на «Низком» качестве (постобработки нет) остаётся тонкое мягкое кольцо-свечение постоянной толщины.
   Толщина гребня растёт медленно (0.3 → ≈ 0.6 ед.), сила гаснет вместе с радиусом.
   ===================================================================== */

export interface ShockWave { x: number; y: number; z: number; t: number; dur: number; maxR: number; mesh: THREE.Mesh }
/** то, что нужно финальному проходу: центр, радиус, ширина гребня, сила смещения (ед. мира), яркость подсветки */
export interface ShockParams { x: number; y: number; z: number; r: number; w: number; s: number; a: number }

const VERT = `varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FRAG = `
  uniform float uR, uW, uA; varying vec2 vP;
  void main(){
    float x = (length(vP) - uR) / uW;
    float ring = exp(-x * x * 2.2) + 0.35 * exp(-x * x * 0.35) * smoothstep(0.0, 1.0, 1.0 - abs(x) * 0.18);
    gl_FragColor = vec4(vec3(1.0, 0.9, 0.66) * ring * uA * 0.5, 1.0);
  }`;

const easeOut = (k: number) => 1 - Math.pow(1 - k, 2.2);
const radius = (s: ShockWave) => 0.8 + (s.maxR - 0.8) * easeOut(Math.min(1, s.t / s.dur));
const width = (r: number) => 0.3 + 0.011 * r;
const fade = (s: ShockWave) => { const k = Math.min(1, s.t / s.dur); return Math.pow(1 - k, 1.25) * Math.min(1, s.t * 6); };

export class Shockwaves {
  list: ShockWave[] = [];
  private geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  constructor(private scene: THREE.Scene) {}

  add(x: number, y: number, z: number, maxR = 26, dur = 3.6) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uR: { value: 1 }, uW: { value: 0.4 }, uA: { value: 1 } }, vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
    });
    const mesh = new THREE.Mesh(this.geo, mat);
    mesh.scale.set(maxR * 2 + 6, 1, maxR * 2 + 6); mesh.position.set(x, y + 0.35, z); mesh.renderOrder = 8; mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.list.push({ x, y, z, t: 0, dur, maxR, mesh });
  }

  /** postOn: постобработка рисует искажение сама — запасное кольцо скрыто */
  update(dt: number, postOn: boolean) {
    let w = 0;
    for (const s of this.list) {
      s.t += dt;
      if (s.t >= s.dur) { this.scene.remove(s.mesh); (s.mesh.material as THREE.Material).dispose(); continue; }
      const r = radius(s), u = (s.mesh.material as THREE.ShaderMaterial).uniforms;
      u.uR.value = r; u.uW.value = width(r) * 0.8; u.uA.value = fade(s);
      s.mesh.visible = !postOn;
      this.list[w++] = s;
    }
    this.list.length = w;
  }

  /** параметры для финального прохода (не больше трёх самых свежих волн) */
  forPost(): ShockParams[] {
    return this.list.slice(-3).map(s => {
      const r = radius(s), f = fade(s);
      return { x: s.x, y: s.y + 0.2, z: s.z, r, w: width(r), s: 1.3 * width(r) * f, a: f };
    });
  }

  clear() { for (const s of this.list) { this.scene.remove(s.mesh); (s.mesh.material as THREE.Material).dispose(); } this.list = []; }
}
