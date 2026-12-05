import * as THREE from 'three';

/* =====================================================================
   Постобработка («рисованная» мягкость). Конвейер — 1 + 1 + 3 + 3 + 1 проходов вместо EffectComposer:

     сцена  → HDR-буфер (half-float) с MSAA          ← единственный буфер с MSAA (раньше MSAA 4× было на ВСЕХ буферах композера)
     bloom  → «яркое» 1/4 разрешения (предфильтр по 4 билинейным отсчётам) → вниз 1/8, 1/16, 1/32 (dual-filter) → вверх обратно
     финал  → ОДИН проход прямо на экран: сцена (1 отсчёт) + bloom (1 отсчёт) → цветокоррекция → виньетка → дизеринг → тонмаппинг ACES → sRGB
              (раньше: Grade с 5 отсчётами в отдельный буфер + отдельный OutputPass)

   Внешний вид прежний: тёплый ореол вокруг окон и огня (ночью сильнее), тени чуть холоднее и бирюзовее, света — тёплые,
   насыщенность выше, лёгкая «замыленность», виньетка и тонкий дизеринг.
   ===================================================================== */
const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** яркое → 1/4 разрешения: 4 билинейных отсчёта (каждый покрывает 2×2 пикселя) = ровно блок 4×4, без мерцания мелких бликов */
const PRE_FRAG = `
  uniform sampler2D tSrc; uniform vec2 uPx; uniform float uThr; varying vec2 vUv;
  void main(){
    vec3 c = (texture2D(tSrc, vUv + uPx * vec2(-1.0, -1.0)).rgb + texture2D(tSrc, vUv + uPx * vec2(1.0, -1.0)).rgb
            + texture2D(tSrc, vUv + uPx * vec2(-1.0, 1.0)).rgb + texture2D(tSrc, vUv + uPx * vec2(1.0, 1.0)).rgb) * 0.25;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    gl_FragColor = vec4(c * smoothstep(uThr, uThr + 0.06, l), 1.0);
  }`;
/** dual-filter вниз: 5 отсчётов, вдвое меньше разрешение */
const DOWN_FRAG = `
  uniform sampler2D tSrc; uniform vec2 uHalf; varying vec2 vUv; // uHalf = 0.5 / разрешение приёмника
  void main(){
    vec3 s = texture2D(tSrc, vUv).rgb * 4.0;
    s += texture2D(tSrc, vUv - uHalf).rgb + texture2D(tSrc, vUv + uHalf).rgb
       + texture2D(tSrc, vUv + vec2(uHalf.x, -uHalf.y)).rgb + texture2D(tSrc, vUv - vec2(uHalf.x, -uHalf.y)).rgb;
    gl_FragColor = vec4(s * 0.125, 1.0);
  }`;
/** dual-filter вверх: 8 отсчётов нижнего уровня + свой уровень (с весом) */
const UP_FRAG = `
  uniform sampler2D tCur, tLow; uniform vec2 uHalf; uniform float uWCur, uWLow; varying vec2 vUv; // uHalf = 0.5 / разрешение НИЖНЕГО уровня
  void main(){
    vec3 s = texture2D(tLow, vUv + vec2(-uHalf.x * 2.0, 0.0)).rgb + texture2D(tLow, vUv + vec2(0.0, uHalf.y * 2.0)).rgb
           + texture2D(tLow, vUv + vec2(uHalf.x * 2.0, 0.0)).rgb + texture2D(tLow, vUv + vec2(0.0, -uHalf.y * 2.0)).rgb;
    s += (texture2D(tLow, vUv + vec2(-uHalf.x, uHalf.y)).rgb + texture2D(tLow, vUv + vec2(uHalf.x, uHalf.y)).rgb
        + texture2D(tLow, vUv + vec2(uHalf.x, -uHalf.y)).rgb + texture2D(tLow, vUv + vec2(-uHalf.x, -uHalf.y)).rgb) * 2.0;
    gl_FragColor = vec4(texture2D(tCur, vUv).rgb * uWCur + s * (uWLow / 12.0), 1.0);
  }`;
/** финал: сцена + bloom → грейд → виньетка → дизеринг → тонмаппинг → sRGB (в ShaderMaterial three сам подставляет toneMapping() и linearToOutputTexel()) */
const FINAL_FRAG = `
  uniform sampler2D tScene, tBloom; uniform float uVig, uSat, uSoft, uNight, uTime, uBloom; uniform vec2 uRes; varying vec2 vUv;
  float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  void main(){
    // один отсчёт сцены со сдвигом на ¼ пикселя: билинейный фильтр сам даёт лёгкое смягчение вместо прежних 4 соседних отсчётов
    vec3 c = texture2D(tScene, vUv + (0.25 + uSoft) / uRes).rgb;
    c += texture2D(tBloom, vUv).rgb * uBloom;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    vec3 shT = mix(vec3(0.88, 0.98, 1.12), vec3(0.84, 0.94, 1.2), uNight);
    vec3 ltT = vec3(1.07, 1.02, 0.9);
    c *= mix(shT, ltT, smoothstep(0.03, 0.85, l));
    c = mix(vec3(l), c, uSat);
    vec2 d = (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
    c *= mix(1.0 - uVig, 1.0, smoothstep(1.0, 0.26, length(d)));
    c += (hash(vUv * uRes + fract(uTime)) - 0.5) * 0.004;
    gl_FragColor = vec4(max(c, 0.0), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

const LEVELS = 4;
/** вес каждого уровня bloom (1/4, 1/8, 1/16, 1/32): те же пропорции, что были у UnrealBloom при radius 0.75 */
const LEVEL_W = [0.5, 0.6, 0.7, 0.8];

export class Post {
  private sceneRT!: THREE.WebGLRenderTarget;
  private down: THREE.WebGLRenderTarget[] = [];
  private up: THREE.WebGLRenderTarget[] = [];
  private quad: THREE.Mesh; private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mPre: THREE.ShaderMaterial; private mDown: THREE.ShaderMaterial; private mUp: THREE.ShaderMaterial; private mFinal: THREE.ShaderMaterial;
  private w = 1; private h = 1;
  bloomStrength = 0.24; bloomThreshold = 0.84;

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.Camera, private samples = 4) {
    const mk = (frag: string, uniforms: Record<string, THREE.IUniform>) => new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: frag, depthTest: false, depthWrite: false, toneMapped: false });
    this.mPre = mk(PRE_FRAG, { tSrc: { value: null }, uPx: { value: new THREE.Vector2() }, uThr: { value: 0.84 } });
    this.mDown = mk(DOWN_FRAG, { tSrc: { value: null }, uHalf: { value: new THREE.Vector2() } });
    this.mUp = mk(UP_FRAG, { tCur: { value: null }, tLow: { value: null }, uHalf: { value: new THREE.Vector2() }, uWCur: { value: 1 }, uWLow: { value: 1 } });
    this.mFinal = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: null }, tBloom: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 },
        uVig: { value: 0.32 }, uSat: { value: 1.14 }, uSoft: { value: 0.0 }, uNight: { value: 0 }, uBloom: { value: 0.24 },
        toneMappingExposure: { value: 1 },
      },
      vertexShader: VERT, fragmentShader: FINAL_FRAG, depthTest: false, depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mFinal);
    this.quad.frustumCulled = false;
    // буферы создаются при первом setSize (на «Низком» постобработка не используется — память не тратится)
  }

  private rt(w: number, h: number, samples = 0, depth = false) {
    const t = new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), { type: THREE.HalfFloatType, samples, depthBuffer: depth, stencilBuffer: false });
    t.texture.minFilter = t.texture.magFilter = THREE.LinearFilter; t.texture.generateMipmaps = false;
    return t;
  }
  private freeTargets() { this.sceneRT?.dispose(); for (const t of [...this.down, ...this.up]) t.dispose(); this.down = []; this.up = []; }

  setSize(cssW: number, cssH: number) {
    const pr = this.renderer.getPixelRatio();
    const w = Math.max(1, Math.floor(cssW * pr)), h = Math.max(1, Math.floor(cssH * pr));
    if (w === this.w && h === this.h && this.sceneRT) return;
    this.w = w; this.h = h;
    this.freeTargets();
    // MSAA только на буфере сцены; на очень больших экранах (4K и выше) — 2×: 4× half-float там стоит сотни мегабайт
    const px = w * h, ms = px > 3.2e6 ? Math.min(2, this.samples) : this.samples;
    this.sceneRT = this.rt(w, h, ms, true);
    for (let i = 0; i < LEVELS; i++) {
      const dw = Math.max(1, w >> (i + 2)), dh = Math.max(1, h >> (i + 2));
      this.down.push(this.rt(dw, dh)); if (i < LEVELS - 1) this.up.push(this.rt(dw, dh));
    }
    this.mFinal.uniforms.uRes.value.set(w, h);
  }

  /** освободить буферы (постобработка выключена) */
  release() { this.freeTargets(); this.w = 0; this.sceneRT = undefined as any; }

  /** число MSAA-выборок буфера сцены; вступит в силу при следующем setSize */
  setSamples(n: number) { if (n === this.samples) return; this.samples = n; this.w = 0; }

  /** night 0..1 — ночью свечение сильнее и тени холоднее */
  update(night: number, t: number) {
    // ночью ореол вокруг окон и огня заметно мягче прежнего (было 0.24 + 0.5·ночь и порог 0.84 − 0.2·ночь)
    this.bloomStrength = 0.26 + night * 0.2;
    this.bloomThreshold = 0.84 - night * 0.05;
    this.mFinal.uniforms.uNight.value = night;
    this.mFinal.uniforms.uTime.value = t % 10;
  }

  private pass(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = mat; this.renderer.setRenderTarget(target); this.renderer.render(this.quad, this.cam);
  }

  render(_dt: number) {
    void _dt;
    const r = this.renderer, prevAuto = r.autoClear, prevRT = r.getRenderTarget();
    // 1) сцена → MSAA-буфер (resolve в текстуру делает three)
    r.setRenderTarget(this.sceneRT); r.autoClear = true; r.render(this.scene, this.camera);
    r.autoClear = false;
    // 2) bloom: предфильтр (1/4) → вниз → вверх
    const D = this.down, U = this.up;
    this.mPre.uniforms.tSrc.value = this.sceneRT.texture; this.mPre.uniforms.uThr.value = this.bloomThreshold;
    this.mPre.uniforms.uPx.value.set(1 / this.w, 1 / this.h);
    this.pass(this.mPre, D[0]);
    for (let i = 1; i < LEVELS; i++) {
      this.mDown.uniforms.tSrc.value = D[i - 1].texture; this.mDown.uniforms.uHalf.value.set(0.5 / D[i].width, 0.5 / D[i].height);
      this.pass(this.mDown, D[i]);
    }
    for (let i = LEVELS - 2; i >= 0; i--) {
      const low = i === LEVELS - 2 ? D[i + 1] : U[i + 1], u = this.mUp.uniforms;
      u.tCur.value = D[i].texture; u.tLow.value = low.texture; u.uHalf.value.set(0.5 / low.width, 0.5 / low.height);
      u.uWCur.value = LEVEL_W[i]; u.uWLow.value = i === LEVELS - 2 ? LEVEL_W[i + 1] : 1;
      this.pass(this.mUp, U[i]);
    }
    // 3) финал — прямо на экран
    const f = this.mFinal.uniforms;
    f.tScene.value = this.sceneRT.texture; f.tBloom.value = U[0].texture; f.uBloom.value = this.bloomStrength;
    f.toneMappingExposure.value = r.toneMappingExposure;
    this.pass(this.mFinal, null);
    r.autoClear = prevAuto; r.setRenderTarget(prevRT);
  }

  dispose() {
    this.freeTargets();
    for (const m of [this.mPre, this.mDown, this.mUp, this.mFinal]) m.dispose();
    this.quad.geometry.dispose();
  }
}
