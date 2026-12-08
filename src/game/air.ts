import * as THREE from 'three';
import { smooth } from './util';
import { FALL_COLORS, leafSprite } from './leaves';
import { snowfall } from './snow';

/* =====================================================================
   ЧАСТИЦЫ В ВОЗДУХЕ: снег, лепестки, падающие и летающие листья, светлячки.

   Два вида слоёв:
   • «на земле» (anchored) — светлячки и летающие осенью листья. Их положение привязано к МИРУ: камера едет — частицы остаются на местах.
     Хранятся в «периодической коробке» вокруг камеры: шейдер выбирает ближайшую копию частицы к камере, а у границы коробки
     частица гаснет, поэтому бесконечный мир выглядит заполненным, хотя частиц немного.
   • «на фоне» (camera) — падающий снег, лепестки, листопад с высоты. Они летят в кубе вокруг камеры и двигаются вместе с ней.
   У всех слоёв: частица гаснет вблизи камеры (не заслоняет экран), размер ограничен в пикселях и мал.
   ===================================================================== */

const rnd = Math.random;
const BOX = 150; // сторона «периодической коробки» слоёв на земле, ед.
const HALF = 50; // полуразмер куба слоёв на фоне, ед.

function sprite(draw: (c: CanvasRenderingContext2D, S: number) => void, S = 64) {
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  draw(cv.getContext('2d')!, S);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}
/** мягкое свечение (светлячок) */
const glowTex = () => sprite((c, S) => {
  const g = c.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.16, 'rgba(255,255,255,0.9)'); g.addColorStop(0.45, 'rgba(255,255,255,0.2)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
});
/** мягкая снежинка */
const flakeTex = () => sprite((c, S) => {
  const g = c.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.5, 'rgba(255,255,255,0.85)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
});
/** лепесток */
const petalTex = () => sprite((c, S) => {
  c.translate(S / 2, S / 2); c.rotate(0.5); c.fillStyle = '#fff';
  c.beginPath(); c.ellipse(0, 0, S * 0.2, S * 0.36, 0, 0, Math.PI * 2); c.fill();
});

interface LayerOpts {
  n: number; map: THREE.Texture; size: number; anchored: boolean; maxPx: number; near: [number, number];
  additive?: boolean; spin?: boolean; twinkle?: boolean; yFade?: [number, number, number, number];
}

class Layer {
  pts: THREE.Points; p: Float32Array; v: Float32Array; col: Float32Array; seed: Float32Array; n: number;
  mat: THREE.PointsMaterial;
  u = {
    uAnchor: { value: new THREE.Vector3() }, uBox: { value: BOX }, uAnch: { value: 0 }, uNear: { value: new THREE.Vector2() },
    uMaxPx: { value: 10 }, uTime: { value: 0 }, uSpin: { value: 0 }, uTwinkle: { value: 0 }, uYf: { value: new THREE.Vector4(0, 0.5, 99, 100) },
  };
  constructor(public o: LayerOpts) {
    const n = this.n = o.n;
    this.p = new Float32Array(n * 3); this.v = new Float32Array(n * 3); this.col = new Float32Array(n * 3); this.seed = new Float32Array(n);
    for (let i = 0; i < n; i++) { this.seed[i] = rnd(); this.v[i * 3] = rnd(); this.v[i * 3 + 1] = 0.6 + rnd() * 0.8; this.v[i * 3 + 2] = rnd(); this.col[i * 3] = this.col[i * 3 + 1] = this.col[i * 3 + 2] = 1; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(this.seed, 1));
    const mat = this.mat = new THREE.PointsMaterial({
      map: o.map, size: o.size, sizeAttenuation: true, vertexColors: true, transparent: true, depthWrite: false, fog: !o.additive,
      blending: o.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    const u = this.u; u.uAnch.value = o.anchored ? 1 : 0; u.uNear.value.set(o.near[0], o.near[1]); u.uSpin.value = o.spin ? 1 : 0; u.uTwinkle.value = o.twinkle ? 1 : 0;
    if (o.yFade) u.uYf.value.set(...o.yFade);
    mat.onBeforeCompile = (shader: any) => {
      Object.assign(shader.uniforms, u);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          uniform vec3 uAnchor; uniform float uBox; uniform float uAnch; uniform vec2 uNear; uniform float uMaxPx; uniform float uTime; uniform float uSpin; uniform float uTwinkle; uniform vec4 uYf;
          attribute float aSeed; varying float vFade; varying float vRot; varying float vTumble;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float edge_ = 1.0;
          if (uAnch > 0.5) {
            vec2 d_ = transformed.xz - uAnchor.xz;
            d_ = mod(d_ + uBox * 0.5, uBox) - uBox * 0.5;
            transformed.xz = uAnchor.xz + d_;
            edge_ = 1.0 - smoothstep(0.36, 0.5, max(abs(d_.x), abs(d_.y)) / uBox);
          }
          edge_ *= smoothstep(uYf.x, uYf.y, transformed.y) * (1.0 - smoothstep(uYf.z, uYf.w, transformed.y));`)
        .replace('#include <logdepthbuf_vertex>', `
          {
            float dc_ = length(mvPosition.xyz);
            vFade = smoothstep(uNear.x, uNear.y, dc_) * edge_;
            vFade *= mix(1.0, 0.45 + 0.55 * sin(uTime * (1.3 + fract(aSeed * 5.1) * 2.2) + aSeed * 40.0), uTwinkle);
            gl_PointSize = clamp(gl_PointSize * (0.7 + 0.6 * fract(aSeed * 91.7)), 1.3, uMaxPx);
            vRot = aSeed * 6.2831 + uTime * (0.5 + fract(aSeed * 17.3) * 1.2) * uSpin * 0.0;
            vTumble = mix(1.0, max(0.26, abs(cos(uTime * (1.2 + fract(aSeed * 13.1) * 1.6) + aSeed * 9.0))), uSpin);
            vRot += uSpin * sin(uTime * (0.7 + aSeed) + aSeed * 20.0) * 0.9;
          }
          #include <logdepthbuf_vertex>`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vFade; varying float vRot; varying float vTumble;')
        .replace('#include <map_particle_fragment>', `
          {
            vec2 pc_ = gl_PointCoord - 0.5;
            float cs_ = cos(vRot), sn_ = sin(vRot);
            pc_ = vec2(cs_ * pc_.x + sn_ * pc_.y, -sn_ * pc_.x + cs_ * pc_.y);
            pc_.x /= vTumble;
            vec2 uv_ = pc_ + 0.5;
            if (uv_.x < 0.0 || uv_.x > 1.0 || uv_.y < 0.0 || uv_.y > 1.0) discard;
            diffuseColor *= texture2D(map, vec2(uv_.x, 1.0 - uv_.y));
            diffuseColor.a *= vFade;
          }`);
    };
    mat.customProgramCacheKey = () => 'sky-points-v1';
    this.pts = new THREE.Points(g, mat);
    this.pts.frustumCulled = false; this.pts.visible = false; this.pts.renderOrder = 8;
    // положения: коробка на земле — мировые координаты в [0, BOX); куб на фоне — локальные в ±HALF
    for (let i = 0; i < n; i++) {
      if (o.anchored) { this.p[i * 3] = rnd() * BOX; this.p[i * 3 + 2] = rnd() * BOX; this.p[i * 3 + 1] = 0.5 + rnd() * 5; }
      else { this.p[i * 3] = (rnd() - 0.5) * 2 * HALF; this.p[i * 3 + 2] = (rnd() - 0.5) * 2 * HALF; this.p[i * 3 + 1] = 3 + rnd() * 30; }
    }
  }
  /** выставляет число видимых частиц, общую прозрачность и привязку к камере */
  prep(count: number, opacity: number, t: number, camX: number, camZ: number, pr: number) {
    const c = Math.max(0, Math.min(this.n, Math.floor(count)));
    this.pts.visible = c > 2 && opacity > 0.01;
    if (!this.pts.visible) return 0;
    this.pts.geometry.setDrawRange(0, c); this.mat.opacity = opacity;
    this.u.uTime.value = t; this.u.uMaxPx.value = this.o.maxPx * pr;
    if (this.o.anchored) { this.u.uAnchor.value.set(camX, 0, camZ); this.pts.position.set(0, 0, 0); }
    else this.pts.position.set(camX, 0, camZ);
    return c;
  }
  done() { (this.pts.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true; }
  /** держит координату в [0, BOX) (слои на земле) либо в ±HALF (слои на фоне) */
  wrap(i: number) {
    const p = this.p, k = i * 3;
    if (this.o.anchored) { p[k] = ((p[k] % BOX) + BOX) % BOX; p[k + 2] = ((p[k + 2] % BOX) + BOX) % BOX; }
    else { if (p[k] > HALF) p[k] -= HALF * 2; else if (p[k] < -HALF) p[k] += HALF * 2; if (p[k + 2] > HALF) p[k + 2] -= HALF * 2; else if (p[k + 2] < -HALF) p[k + 2] += HALF * 2; }
  }
}

export interface SkyCtx {
  dt: number; camX: number; camZ: number; seasonF: number; season: 0 | 1 | 2 | 3; night: number; leafFall: number; pixelRatio: number;
}

export class Sky {
  private clock = 0;
  private snow: Layer; private petals: Layer; private fall: Layer; private fire: Layer; private drift: Layer;
  constructor(scene: THREE.Scene) {
    const fl = flakeTex(), pt = petalTex(), lf = leafSprite(), gl = glowTex();
    // на фоне: падающее сверху (вместе с камерой)
    this.snow = new Layer({ n: 1500, map: fl, size: 0.17, anchored: false, maxPx: 9, near: [11, 26], yFade: [0, 0.8, 99, 100] });
    this.petals = new Layer({ n: 260, map: pt, size: 0.2, anchored: false, maxPx: 9, near: [11, 26], spin: true, yFade: [0, 0.8, 99, 100] });
    this.fall = new Layer({ n: 560, map: lf, size: 0.32, anchored: false, maxPx: 12, near: [11, 26], spin: true, yFade: [0, 0.8, 99, 100] });
    // над землёй: остаются на местах мира
    this.fire = new Layer({ n: 640, map: gl, size: 0.2, anchored: true, maxPx: 10, near: [9, 22], additive: true, twinkle: true, yFade: [0.15, 0.7, 5.2, 6.4] });
    this.drift = new Layer({ n: 560, map: lf, size: 0.3, anchored: true, maxPx: 10, near: [9, 22], spin: true, yFade: [0.2, 0.9, 6.2, 7.4] });
    const fc = new THREE.Color();
    for (let i = 0; i < this.fire.n; i++) { fc.setRGB(0.8 + rnd() * 0.2, 1, 0.3 + rnd() * 0.25); this.fire.col.set([fc.r, fc.g, fc.b], i * 3); }
    for (let i = 0; i < this.snow.n; i++) { const k = 0.86 + rnd() * 0.14; this.snow.col.set([k, k, k * 1.02], i * 3); }
    for (let i = 0; i < this.petals.n; i++) { const k = 0.85 + rnd() * 0.25; this.petals.col.set([1 * k, 0.72 * k, 0.82 * k], i * 3); }
    for (const L of [this.fall, this.drift]) for (let i = 0; i < L.n; i++) {
      const c = FALL_COLORS[Math.floor(rnd() * FALL_COLORS.length)], k = 0.85 + rnd() * 0.3; L.col.set([c.r * k, c.g * k, c.b * k], i * 3);
    }
    for (const L of [this.snow, this.petals, this.fall, this.fire, this.drift]) scene.add(L.pts);
  }

  update(c: SkyCtx) {
    const dt = c.dt, t = (this.clock += dt), s = c.season;
    const { camX, camZ, pixelRatio: pr } = c;

    /* --- снег: падает сверху, на фоне --- */
    {
      const L = this.snow, cnt = L.prep(L.n * snowfall(c.seasonF, t), 0.92, t, camX, camZ, pr);
      if (cnt) {
        const p = L.p, v = L.v, wind = 0.7 + Math.sin(t * 0.21) * 0.5;
        for (let i = 0; i < cnt; i++) {
          const k = i * 3;
          p[k + 1] -= (0.8 + v[k + 1] * 0.9) * 2.0 * dt;
          p[k] += (Math.sin(t * 0.8 + i) * 0.5 + wind * 0.55) * dt; p[k + 2] += Math.cos(t * 0.7 + i * 1.3) * 0.5 * dt;
          if (p[k + 1] < 0) p[k + 1] = 26 + rnd() * 8;
          L.wrap(i);
        }
        L.done();
      }
    }
    /* --- лепестки весной --- */
    {
      const L = this.petals, cnt = L.prep(s === 0 ? L.n : 0, 0.95, t, camX, camZ, pr);
      if (cnt) {
        const p = L.p, v = L.v;
        for (let i = 0; i < cnt; i++) {
          const k = i * 3;
          p[k + 1] -= v[k + 1] * 0.9 * dt;
          p[k] += (Math.sin(t * 0.8 + i) * 1.1 + 0.5) * dt; p[k + 2] += Math.cos(t * 0.7 + i * 1.3) * 0.6 * dt;
          if (p[k + 1] < 0) p[k + 1] = 28 + rnd() * 5;
          L.wrap(i);
        }
        L.done();
      }
    }
    /* --- листопад: падают с высоты (в конце осени), на фоне --- */
    {
      const L = this.fall, cnt = L.prep(s === 2 ? L.n * c.leafFall : 0, 1, t, camX, camZ, pr);
      if (cnt) {
        const p = L.p, v = L.v;
        for (let i = 0; i < cnt; i++) {
          const k = i * 3;
          p[k + 1] -= v[k + 1] * 1.15 * dt;
          p[k] += (Math.sin(t * 1.1 + i * 1.7) * 1.5 + 0.7) * dt; p[k + 2] += Math.cos(t * 0.9 + i * 2.3) * 0.9 * dt;
          if (p[k + 1] < 0) { p[k + 1] = 24 + rnd() * 6; p[k] = (rnd() - 0.5) * 2 * HALF; p[k + 2] = (rnd() - 0.5) * 2 * HALF; }
          L.wrap(i);
        }
        L.done();
      }
    }
    /* --- светлячки: летним вечером и ночью, остаются на местах --- */
    {
      const L = this.fire, k0 = s === 1 ? smooth(0.2, 0.6, c.night) : 0, cnt = L.prep(L.n * k0, Math.min(1, c.night * 1.3), t, camX, camZ, pr);
      if (cnt) {
        const p = L.p, v = L.v;
        for (let i = 0; i < cnt; i++) {
          const k = i * 3, f = 0.6 + v[k] * 0.9;
          p[k] += Math.sin(t * 0.7 * f + i) * dt * 1.1; p[k + 2] += Math.cos(t * 0.6 * f + i * 1.7) * dt * 1.1;
          p[k + 1] += Math.cos(t * 0.5 * f + i * 2) * dt * 0.55;
          if (p[k + 1] < 0.6) p[k + 1] = 0.6; else if (p[k + 1] > 4.8) p[k + 1] = 4.8;
          L.wrap(i);
        }
        L.done();
      }
    }
    /* --- осенние листья, плывущие по воздуху (как светлячки): появляются в конце лета, густеют к середине осени, к снегу исчезают --- */
    {
      const L = this.drift, fr = c.seasonF - Math.floor(c.seasonF);
      const k0 = s === 1 ? smooth(0.9, 1, fr) * 0.35 : s === 2 ? (0.35 + 0.65 * smooth(0, 0.3, fr)) * (1 - smooth(0.9, 0.99, fr)) : 0;
      const cnt = L.prep(L.n * k0, 1, t, camX, camZ, pr);
      if (cnt) {
        const p = L.p, v = L.v, gust = 0.9 + Math.sin(t * 0.33) * 0.5;
        for (let i = 0; i < cnt; i++) {
          const k = i * 3, f = 0.6 + v[k] * 0.9;
          p[k] += (Math.sin(t * 0.55 * f + i * 1.3) * 0.8 + gust * 0.55) * dt; p[k + 2] += Math.cos(t * 0.45 * f + i * 1.9) * 0.8 * dt;
          p[k + 1] += (Math.sin(t * 0.9 * f + i * 2.1) * 0.55 - 0.16) * dt;
          if (p[k + 1] < 0.3) p[k + 1] = 3.6 + rnd() * 2.6; else if (p[k + 1] > 6.6) p[k + 1] = 6.6;
          L.wrap(i);
        }
        L.done();
      }
    }
  }
}
