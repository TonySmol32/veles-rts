import * as THREE from 'three';

/* =====================================================================
   СВЕТОВОЙ СТОЛБ-УКАЗАТЕЛЬ.
   Прозрачный светящийся луч с неба: мягкие края, медленно бегущие по лучу полосы света, внутри — взвесь пылинок
   и несколько светлячков. У земли — полупрозрачное кольцо с расходящейся волной.
   Всё считается в шейдерах (время — одна uniform), на процессоре за кадр — только обновление uniform-ов.
   ===================================================================== */

const GLSL_NOISE = /* glsl */`
  float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
`;

export interface BeamOpts {
  /** радиус луча у земли */
  radius?: number;
  /** высота луча */
  height?: number;
  /** радиус кольца на земле (0 — без кольца) */
  ring?: number;
  /** сколько пылинок и светлячков */
  dust?: number; flies?: number;
  /** цвет света */
  color?: number;
  /** высота рельефа относительно центра луча в точке (dx, dz): кольцо ложится на землю, а не висит плоской плоскостью (на склоне берега плоское кольцо наполовину уходило в землю — выглядело обрезанным) */
  ground?: (dx: number, dz: number) => number;
}

export class LightBeam {
  group = new THREE.Group();
  private uni = { uTime: { value: 0 }, uK: { value: 1 }, uScale: { value: 600 }, uColor: { value: new THREE.Color(0xffd98a) } };
  private disposables: { dispose(): void }[] = [];
  readonly radius: number; readonly height: number;

  constructor(o: BeamOpts = {}) {
    const R = this.radius = o.radius ?? 1.1, H = this.height = o.height ?? 20, ringR = o.ring ?? 0;
    const nDust = o.dust ?? 70, nFly = o.flies ?? 12;
    this.uni.uColor.value.set(o.color ?? 0xffd98a);
    const U = this.uni;

    /* ---- сам луч: два вложенных цилиндра (широкое мягкое сияние и тонкое яркое ядро) ---- */
    const beamMat = (core: boolean) => new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
      uniforms: { ...U, uCore: { value: core ? 1 : 0 } },
      vertexShader: /* glsl */`
        varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main() {
          vUv = uv; vec4 wp = modelMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */`
        uniform float uTime; uniform float uK; uniform float uCore; uniform vec3 uColor;
        varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main() {
          float v = vUv.y;                                                   // 0 — земля, 1 — небо
          float face = abs(dot(normalize(vN), normalize(vV)));               // 1 — центр луча (по взгляду), 0 — край
          float soft = pow(clamp(face, 0.0, 1.0), uCore > 0.5 ? 1.2 : 2.1);  // прозрачные размытые края
          float fade = smoothstep(0.0, 0.05, v) * pow(1.0 - v, uCore > 0.5 ? 1.5 : 1.05);
          float a = vUv.x * 6.2831853;
          float streak = 0.78 + 0.22 * sin(a * 3.0 + uTime * 0.55 + v * 2.2) * sin(a * 5.0 - uTime * 0.37 + v * 3.1);
          float band = 0.86 + 0.14 * sin(v * 22.0 - uTime * 1.25) * sin(v * 7.0 + uTime * 0.4);
          float k = soft * fade * streak * band;
          vec3 col = mix(uColor, vec3(1.0, 0.97, 0.86), uCore > 0.5 ? 0.65 : 0.25);
          float amp = uCore > 0.5 ? 0.20 : 0.13;
          gl_FragColor = vec4(col * (1.0 + 0.5 * uCore), k * amp * uK);
        }`,
    });
    const outer = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.45, R * 1.0, H, 40, 1, true), beamMat(false)); outer.position.y = H / 2;
    const core = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.5, R * 0.36, H, 28, 1, true), beamMat(true)); core.position.y = H / 2;
    for (const m of [outer, core]) { m.frustumCulled = false; m.renderOrder = 10; this.disposables.push(m.geometry, m.material as THREE.Material); }
    this.group.add(outer, core);

    /* ---- пылинки и светлячки ---- */
    const n = nDust + nFly, seed = new Float32Array(n * 4), kind = new Float32Array(n), pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      seed[i * 4] = Math.random() * 6.2832; seed[i * 4 + 1] = Math.sqrt(Math.random()); seed[i * 4 + 2] = Math.random(); seed[i * 4 + 3] = 0.6 + Math.random() * 0.8;
      kind[i] = i < nDust ? 0 : 1;
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); pg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4)); pg.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
    const pm = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      uniforms: { uTime: U.uTime, uK: U.uK, uScale: U.uScale, uR: { value: R }, uH: { value: H * 0.62 }, uColor: U.uColor },
      vertexShader: /* glsl */`
        ${GLSL_NOISE}
        attribute vec4 aSeed; attribute float aKind;
        uniform float uTime; uniform float uScale; uniform float uR; uniform float uH;
        varying float vA; varying float vKind; varying float vGlow;
        void main() {
          float ang = aSeed.x, rad = aSeed.y, ph = aSeed.z, sp = aSeed.w;
          vec3 p; float size, alpha;
          if (aKind < 0.5) {                                   // пылинка: медленно всплывает вдоль луча, чуть кружит
            float t = fract(uTime * 0.035 * sp + ph);
            float y = t * uH;
            float rr = uR * (0.2 + rad * 0.85) * (1.0 + y / uH * 0.35);
            float a = ang + uTime * 0.18 * sp + sin(uTime * 0.7 + ph * 20.0) * 0.5;
            p = vec3(cos(a) * rr, y, sin(a) * rr);
            p.x += sin(uTime * 0.9 + ph * 40.0) * 0.07; p.z += cos(uTime * 0.8 + ph * 31.0) * 0.07;
            size = 0.035 + 0.04 * hash11(ph * 91.0);
            alpha = smoothstep(0.0, 0.08, t) * smoothstep(1.0, 0.55, t) * (0.45 + 0.55 * sin(uTime * 1.7 + ph * 50.0) * sin(uTime * 1.1 + ph * 13.0));
            vGlow = 0.0;
          } else {                                             // светлячок: плавает по петле низко над землёй, мигает
            float w = 0.28 * sp;
            float a = ang + uTime * w * 0.9;
            float rr = uR * (0.35 + rad * 1.0) * (0.85 + 0.25 * sin(uTime * 0.6 * sp + ph * 17.0));
            p = vec3(cos(a) * rr + sin(uTime * 0.5 + ph * 30.0) * 0.25, 0.5 + (0.5 + 0.5 * sin(uTime * 0.33 * sp + ph * 25.0)) * uH * 0.36 + sin(uTime * 1.6 + ph * 9.0) * 0.12, sin(a) * rr + cos(uTime * 0.45 + ph * 21.0) * 0.25);
            size = 0.11 + 0.05 * hash11(ph * 53.0);
            float blink = 0.5 + 0.5 * sin(uTime * (1.6 + sp) + ph * 40.0);
            alpha = 0.25 + 0.75 * pow(blink, 2.0);
            vGlow = 1.0;
          }
          vA = alpha; vKind = aKind;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp(size * uScale / max(0.1, -mv.z), 1.0, 48.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        uniform float uK; uniform vec3 uColor;
        varying float vA; varying float vKind; varying float vGlow;
        void main() {
          vec2 q = gl_PointCoord - 0.5; float d = length(q) * 2.0;
          if (d > 1.0) discard;
          float f = vKind < 0.5 ? smoothstep(1.0, 0.2, d) : pow(1.0 - d, 1.8) + 0.55 * smoothstep(0.35, 0.0, d);
          vec3 col = vKind < 0.5 ? mix(uColor, vec3(1.0), 0.55) : vec3(1.0, 0.95, 0.5);
          gl_FragColor = vec4(col * (vKind < 0.5 ? 0.9 : 1.5), f * vA * uK * (vKind < 0.5 ? 0.8 : 1.0));
        }`,
    });
    const pts = new THREE.Points(pg, pm); pts.frustumCulled = false; pts.renderOrder = 11;
    this.group.add(pts); this.disposables.push(pg, pm);

    /* ---- кольцо на земле: полупрозрачное, мягкое, с медленной расходящейся волной ---- */
    if (ringR > 0) {
      const rm = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide,
        uniforms: { uTime: U.uTime, uK: U.uK, uColor: U.uColor },
        vertexShader: /* glsl */`varying vec2 vP; void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */`
          uniform float uTime; uniform float uK; uniform vec3 uColor; varying vec2 vP;
          void main() {
            float r = length(vP) / ${ringR.toFixed(3)};                 // 0 — центр, 1 — край кольца
            float ring = smoothstep(0.62, 0.9, r) * smoothstep(1.0, 0.9, r);   // мягкое кольцо
            float wave = fract(uTime * 0.22);
            float rip = smoothstep(0.14, 0.0, abs(r - wave)) * (1.0 - wave) * step(r, 1.0);
            float fill = smoothstep(1.0, 0.0, r) * 0.1;
            float a = ring * 0.34 + rip * 0.2 + fill;
            gl_FragColor = vec4(mix(uColor, vec3(1.0, 0.96, 0.8), 0.35), a * uK);
          }`,
      });
      const SEG = o.ground ? 36 : 1;
      const rg = new THREE.PlaneGeometry(ringR * 2.1, ringR * 2.1, SEG, SEG).rotateX(-Math.PI / 2);
      if (o.ground) { // каждая вершина кольца идёт по рельефу + небольшой запас, чтобы не «тонуть» в неровностях
        const pa = rg.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < pa.count; i++) pa.setY(i, o.ground(pa.getX(i), pa.getZ(i)) + 0.22);
        rg.computeBoundingSphere();
      }
      const ring = new THREE.Mesh(rg, rm);
      ring.position.y = o.ground ? 0 : 0.2; ring.renderOrder = 9; ring.frustumCulled = false;
      this.group.add(ring); this.disposables.push(ring.geometry, rm);
    }
  }

  /** t — время сцены (сек), k — общая яркость (0…1+; пульсация), camera нужна для размера точек */
  update(t: number, k: number, cam?: THREE.PerspectiveCamera, viewportH = 800) {
    this.uni.uTime.value = t; this.uni.uK.value = k;
    if (cam) this.uni.uScale.value = viewportH / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2));
  }
  dispose() { this.group.parent?.remove(this.group); for (const d of this.disposables) d.dispose(); }
}
