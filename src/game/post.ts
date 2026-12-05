import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/* =====================================================================
   Постобработка («рисованная» мягкость):
   • сцена рендерится в HDR-буфер с MSAA — без «лесенок», яркие окна и огонь выходят за 1.0;
   • мягкое свечение (bloom): тёплый ореол вокруг окон, огня, солнечных бликов; ночью сильнее;
   • цветокоррекция: тени чуть холоднее и бирюзовее, света — тёплые, насыщенность выше, лёгкая «замыленность»;
   • виньетка и тонкий дизеринг (без полос в градиентах); потом — тонмаппинг ACES (OutputPass).
   ===================================================================== */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uVig: { value: 0.32 }, uSat: { value: 1.14 }, uSoft: { value: 0.22 }, uNight: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uVig, uSat, uSoft, uNight, uTime; uniform vec2 uRes; varying vec2 vUv;
    float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    void main(){
      vec2 px = 1.0 / uRes;
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      // лёгкое смягчение (4 соседних пикселя) — убирает «компьютерную» резкость
      vec3 b = (texture2D(tDiffuse, vUv + vec2(px.x, 0.0) * 1.2).rgb + texture2D(tDiffuse, vUv - vec2(px.x, 0.0) * 1.2).rgb
              + texture2D(tDiffuse, vUv + vec2(0.0, px.y) * 1.2).rgb + texture2D(tDiffuse, vUv - vec2(0.0, px.y) * 1.2).rgb) * 0.25;
      c = mix(c, min(b, c * 1.6 + 0.02), uSoft);
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      vec3 shT = mix(vec3(0.88, 0.98, 1.12), vec3(0.84, 0.94, 1.2), uNight);
      vec3 ltT = vec3(1.07, 1.02, 0.9);
      c *= mix(shT, ltT, smoothstep(0.03, 0.85, l));
      c = mix(vec3(l), c, uSat);
      vec2 d = (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
      c *= mix(1.0 - uVig, 1.0, smoothstep(1.0, 0.26, length(d)));
      c += (hash(vUv * uRes + fract(uTime)) - 0.5) * 0.004;
      gl_FragColor = vec4(max(c, 0.0), 1.0);
    }`,
};

export class Post {
  composer: EffectComposer; bloom: UnrealBloomPass; grade: ShaderPass;
  constructor(private renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, samples = 4) {
    const s = renderer.getSize(new THREE.Vector2()), pr = renderer.getPixelRatio();
    const rt = new THREE.WebGLRenderTarget(Math.max(1, s.x * pr), Math.max(1, s.y * pr), { type: THREE.HalfFloatType, samples });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(s.x, s.y), 0.26, 0.75, 0.82);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());
  }
  setSize(w: number, h: number) {
    const pr = this.renderer.getPixelRatio();
    this.composer.setPixelRatio(pr); this.composer.setSize(w, h);
    this.grade.uniforms.uRes.value.set(w * pr, h * pr);
  }
  /** night 0..1 — ночью свечение сильнее и тени холоднее */
  update(night: number, t: number) {
    // ночью ореол вокруг окон и огня заметно мягче прежнего (было 0.24 + 0.5·ночь и порог 0.84 − 0.2·ночь)
    this.bloom.strength = 0.24 + night * 0.2;
    this.bloom.threshold = 0.84 - night * 0.05;
    this.grade.uniforms.uNight.value = night;
    this.grade.uniforms.uTime.value = t % 10;
  }
  render(dt: number) { this.composer.render(dt); }
  dispose() { this.composer.dispose(); }
}
