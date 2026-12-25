import * as THREE from 'three';
import { lookU } from './look';
import { opt, perf, S } from './perf';

/* =====================================================================
   Постобработка («рисованная» мягкость). Конвейер — 1 + 1 + 3 + 3 + 1 проходов вместо EffectComposer:

     сцена  → HDR-буфер (half-float) с MSAA          ← единственный буфер с MSAA (раньше MSAA 4× было на ВСЕХ буферах композера)
     bloom  → «яркое» 1/4 разрешения (предфильтр по 4 билинейным отсчётам) → вниз 1/8, 1/16, 1/32 (dual-filter) → вверх обратно
     финал  → ОДИН проход прямо на экран: сцена (1 отсчёт) + bloom (1 отсчёт) → цветокоррекция → виньетка → дизеринг → тонмаппинг ACES → sRGB
              (раньше: Grade с 5 отсчётами в отдельный буфер + отдельный OutputPass)

   Видеопамять и пропускная способность (opt.hdrPacked, по умолчанию включено):
     • буфер сцены и все bloom-буферы — R11G11B10F (4 байта на пиксель) вместо RGBA16F (8 байт): MSAA-цвет, resolve и чтение в post-проходах вдвое легче.
       Знака и альфы в этих буферах не нужно (сцена пишет только положительный HDR-цвет), точность 6/6/5 бит мантиссы — уровня bloom и тонмаппинга ACES с дизерингом;
     • AO-буферы — RG16F (ao + линейная глубина, 4 байта вместо 8) с прежней точностью half-float: глубина для размытия «с учётом краёв» не теряет разрядов;
     • полноэкранные проходы рисуются ОДНИМ треугольником (а не двумя): нет дублирования пикселей вдоль диагонали (helper-lanes) и лишней вершины.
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
    // NaN / Inf из буфера сцены (вырожденная геометрия, деление на ноль в шейдере) не должны попасть в блюр: он растащил бы их в чёрные квадраты
    if (!(c.r + c.g + c.b < 3.0e4)) c = vec3(0.0);
    c = min(c, vec3(12.0));
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    gl_FragColor = vec4(c * smoothstep(uThr, uThr + 0.4, l), 1.0);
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
  uniform sampler2D tScene, tBloom, tAO; uniform float uVig, uSat, uSoft, uNight, uTime, uBloom, uAoK, uSharp; uniform vec2 uRes; varying vec2 vUv;
  uniform mat4 uVP; uniform mat4 uInvVP; uniform vec3 uCam; uniform vec4 uWA[3]; uniform vec4 uWB[3]; // волны-искажения: A = центр + радиус, B = ширина, сила, подсветка, активна
  float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float shGlow = 0.0;
  // битый (NaN / Inf / запредельно яркий) пиксель HDR-буфера: на одних видеокартах он даёт чёрную точку, на других — белую вспышку
  bool badPx(vec3 v){ float s = v.r + v.g + v.b; return !(s < 3.0e4); }
  // Волна-искажение на земле: луч пикселя → точка земли → расстояние до центра → смещение по радиусу (в мировых единицах) → обратно на экран.
  vec2 shock(vec2 uv){
    vec2 off = vec2(0.0);
    if (uWB[0].w + uWB[1].w + uWB[2].w < 0.5) return off;
    vec4 f = uInvVP * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
    vec3 rd = normalize(f.xyz / f.w - uCam);
    if (rd.y > -0.003) return off;
    for (int i = 0; i < 3; i++) {
      if (uWB[i].w < 0.5) continue;
      vec3 P = uCam + rd * ((uWA[i].y - uCam.y) / rd.y);
      vec2 v = P.xz - uWA[i].xz;
      float d = length(v);
      float x = (d - uWA[i].w) / uWB[i].x;
      if (abs(x) > 3.2) continue;
      shGlow += exp(-x * x * 2.4) * uWB[i].z;
      vec3 dir = vec3(v.x, 0.0, v.y) / max(d, 1e-3);
      vec4 c = uVP * vec4(P + dir * (uWB[i].y * x * exp(-x * x)), 1.0);
      off += c.xy / c.w * 0.5 + 0.5 - uv;
    }
    return off;
  }
  void main(){
    vec2 suv = vUv + shock(vUv);
    // ЧЁТКОСТЬ: отсчёт точно по центру пикселя (без прежнего сдвига на ¼ пикселя, который мягко размывал всю картинку) + адаптивная резкость.
    // Резкость зажата в локальный диапазон [min, max] четырёх соседей — это убирает «ореолы» вокруг контуров, края получаются чистыми.
    vec2 px = 1.0 / uRes;
    vec3 c = texture2D(tScene, suv + uSoft * px).rgb;
    {
      vec3 n_ = texture2D(tScene, suv + vec2(0.0, px.y)).rgb, s_ = texture2D(tScene, suv - vec2(0.0, px.y)).rgb;
      vec3 e_ = texture2D(tScene, suv + vec2(px.x, 0.0)).rgb, w_ = texture2D(tScene, suv - vec2(px.x, 0.0)).rgb;
      if (badPx(c)) { // берём среднее по исправным соседям
        vec3 a_ = vec3(0.0); float k_ = 0.0;
        if (!badPx(n_)) { a_ += n_; k_ += 1.0; } if (!badPx(s_)) { a_ += s_; k_ += 1.0; }
        if (!badPx(e_)) { a_ += e_; k_ += 1.0; } if (!badPx(w_)) { a_ += w_; k_ += 1.0; }
        c = k_ > 0.0 ? a_ / k_ : vec3(0.0);
      }
      if (badPx(n_)) n_ = c; if (badPx(s_)) s_ = c; if (badPx(e_)) e_ = c; if (badPx(w_)) w_ = c;
      vec3 lo_ = min(c, min(min(n_, s_), min(e_, w_))), hi_ = max(c, max(max(n_, s_), max(e_, w_)));
      vec3 sh_ = c + (c - (n_ + s_ + e_ + w_) * 0.25) * uSharp;
      c = clamp(sh_, lo_, hi_);
    }
    float ao_ = texture2D(tAO, suv).r; if (!(ao_ >= 0.0 && ao_ <= 1.0)) ao_ = 1.0; // NaN из AO — «нет затенения», а не чёрная точка
    c *= mix(1.0, ao_, uAoK); // SSAO: глубина в стыках и углах (до bloom — светящиеся окна не затемняются)
    vec3 bl_ = texture2D(tBloom, vUv).rgb; if (badPx(bl_)) bl_ = vec3(0.0);
    c += bl_ * uBloom;
    c += vec3(1.0, 0.86, 0.56) * shGlow * 0.1; // гребень волны слегка светится тёплым
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    vec3 shT = mix(vec3(0.945, 0.99, 1.06), vec3(0.88, 0.95, 1.14), uNight); // тени — мягкий прохладный оттенок
    vec3 ltT = vec3(1.04, 1.015, 0.955); // света — тёплые, но без «жёлтизны»
    c *= mix(shT, ltT, smoothstep(0.03, 0.85, l));
    // виброанс: слабо насыщенные цвета (дерево, камень, земля) подтягиваются слегка, уже «кислотные» (трава, хвоя, осенняя листва) — заметно успокаиваются
    float sv_ = (max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b))) / (max(c.r, max(c.g, c.b)) + 1e-4);
    c = mix(vec3(l), c, uSat * mix(1.1, 0.82, smoothstep(0.22, 0.75, sv_)));
    vec2 d = (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
    c *= mix(1.0 - uVig, 1.0, smoothstep(1.0, 0.26, length(d)));
    c += (hash(vUv * uRes + fract(uTime)) - 0.5) * 0.004;
    gl_FragColor = vec4(max(c, 0.0), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // после тонмаппинга (в экранном пространстве): мягкая S-кривая контраста и «приподнятые» тени с холодным оттенком —
    // чёрное не проваливается в ноль, а светлые места остаются чистыми
    vec3 o_ = gl_FragColor.rgb;
    o_ = mix(o_, o_ * o_ * (3.0 - 2.0 * o_), 0.1); // контраст мягче (было 0.2)
    o_ = o_ * (1.0 - 0.03) + vec3(0.016, 0.018, 0.026) * (1.0 - 0.5 * uNight);
    gl_FragColor.rgb = o_;
  }`;


/** SSAO (полуразрешение): позиция и нормаль восстанавливаются из буфера глубины, 12 выборок по полусфере; в G — линейная глубина для размытия */
const AO_FRAG = `
  uniform sampler2D tDepth; uniform mat4 uProj; uniform mat4 uProjInv; uniform vec2 uPx; uniform vec3 uKernel[8]; uniform float uRadius, uStrength, uFar; varying vec2 vUv;
  uniform mat4 uCamW; uniform sampler2D uHeightTex; uniform vec2 uHWorld; uniform vec2 uHRange;
  vec3 vpos(vec2 uv){ float d = texture2D(tDepth, uv).x; vec4 p = uProjInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
  float hsh(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main(){
    float d0 = texture2D(tDepth, vUv).x;
    if (d0 >= 0.99999) { gl_FragColor = vec4(1.0, 1000.0, 0.0, 1.0); return; }
    vec3 P = vpos(vUv); float vz = -P.z;
    if (vz > uFar) { gl_FragColor = vec4(1.0, vz, 0.0, 1.0); return; }
    // Высота точки над землёй — ДО всей остальной математики. Всё, что ниже ≈0.7 ед. (земля, трава, цветы, грибы, папоротники),
    // AO не получает совсем: тонкая растительность в буфере глубины даёт вырожденные нормали (cross → 0, normalize → NaN),
    // а NaN проходит даже через mix(1.0, ao, 0.0), расплывается размытием и превращается в чёрные точки и квадраты (на части видеокарт — сразу).
    // Заодно это самая дешёвая ветка шейдера: большая часть кадра — земля.
    vec3 wp = (uCamW * vec4(P, 1.0)).xyz;
    float gh = texture2D(uHeightTex, (wp.xz + 0.5) / (uHWorld + 1.0)).r * uHRange.y + uHRange.x;
    float hh = wp.y - gh;
    if (hh < 0.7) { gl_FragColor = vec4(1.0, vz, 0.0, 1.0); return; }
    vec3 Pr = vpos(vUv + vec2(uPx.x, 0.0)), Pl = vpos(vUv - vec2(uPx.x, 0.0)), Pu = vpos(vUv + vec2(0.0, uPx.y)), Pd = vpos(vUv - vec2(0.0, uPx.y));
    vec3 dx = abs(Pr.z - P.z) < abs(P.z - Pl.z) ? Pr - P : P - Pl;
    vec3 dy = abs(Pu.z - P.z) < abs(P.z - Pd.z) ? Pu - P : P - Pd;
    vec3 cr = cross(dx, dy);
    vec3 N = cr / max(length(cr), 1e-8);
    if (dot(N, P) > 0.0) N = -N;
    float a = hsh(gl_FragCoord.xy) * 6.2831853;
    vec3 rv = vec3(cos(a), sin(a), 0.0);
    vec3 Tt = rv - N * dot(rv, N);
    vec3 T = Tt / max(length(Tt), 1e-4); vec3 B = cross(N, T);
    float occ = 0.0, bias = 0.025 + 0.0016 * vz;
    for (int i = 0; i < 8; i++) {
      vec3 k = uKernel[i];
      vec3 S = P + (T * k.x + B * k.y + N * k.z) * uRadius;
      vec4 c = uProj * vec4(S, 1.0);
      vec2 suv = c.xy / c.w * 0.5 + 0.5;
      float sz = vpos(suv).z;
      float rc = smoothstep(0.0, 1.0, uRadius / max(abs(P.z - sz), 1e-3));
      occ += step(S.z + bias, sz) * rc;
    }
    float ao = 1.0 - uStrength * occ / 8.0;
    ao = mix(ao, 1.0, smoothstep(uFar * 0.55, uFar, vz));
    // плавный вход AO выше 0.7 ед. над землёй (ниже — выход выше, см. ранний return). Контактную тень у зданий, стволов и камней даёт look.ts.
    ao = mix(1.0, ao, smoothstep(0.7, 1.7, hh));
    if (!(ao >= 0.0 && ao <= 1.0)) ao = 1.0; // NaN → «нет затенения»
    gl_FragColor = vec4(ao, vz, 0.0, 1.0);
  }`;
/** размытие AO с учётом глубины (раздельное, 7 отсчётов) */
const AOB_FRAG = `
  uniform sampler2D tSrc; uniform vec2 uDir; varying vec2 vUv;
  void main(){
    vec2 c0 = texture2D(tSrc, vUv).rg; if (!(c0.x >= 0.0 && c0.x <= 1.0)) c0.x = 1.0; float sum = c0.x, ws = 1.0;
    for (int i = -3; i <= 3; i++) {
      if (i == 0) continue;
      vec2 s = texture2D(tSrc, vUv + uDir * float(i)).rg; if (!(s.x >= 0.0 && s.x <= 1.0)) s.x = 1.0;
      float w = exp(-abs(s.y - c0.y) * 2.5) * (1.0 - abs(float(i)) / 4.5);
      sum += s.x * w; ws += w;
    }
    gl_FragColor = vec4(sum / ws, c0.y, 0.0, 1.0);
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
  private aoA!: THREE.WebGLRenderTarget; private aoB!: THREE.WebGLRenderTarget; private mAO: THREE.ShaderMaterial; private mAOB: THREE.ShaderMaterial;
  private white = (() => { const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); t.needsUpdate = true; return t; })();
  /** SSAO включается настройкой качества (см. game.applySettings) */
  aoOn = true; aoRadius = 1.4; aoStrength = 1.8;
  private w = 1; private h = 1;
  bloomStrength = 0.24; bloomThreshold = 0.84;
  /** 0 — камера близко, 1 — самый дальний зум (задаёт game.renderFrame): адаптивная резкость на дали подчёркивает «лесенки» и мерцание травы, там её ослабляем */
  farK = 0;

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.Camera, private samples = 4) {
    const mk = (frag: string, uniforms: Record<string, THREE.IUniform>) => new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: frag, depthTest: false, depthWrite: false, toneMapped: false });
    this.mPre = mk(PRE_FRAG, { tSrc: { value: null }, uPx: { value: new THREE.Vector2() }, uThr: { value: 0.84 } });
    this.mDown = mk(DOWN_FRAG, { tSrc: { value: null }, uHalf: { value: new THREE.Vector2() } });
    this.mUp = mk(UP_FRAG, { tCur: { value: null }, tLow: { value: null }, uHalf: { value: new THREE.Vector2() }, uWCur: { value: 1 }, uWLow: { value: 1 } });
    const kernel: THREE.Vector3[] = [];
    for (let i = 0; i < 8; i++) {
      const u = (Math.sin(i * 91.7 + 1.3) * 43758.5453) % 1, v = (Math.sin(i * 57.3 + 7.1) * 24634.6345) % 1, q = (Math.sin(i * 13.9 + 3.7) * 12345.6789) % 1;
      const k = new THREE.Vector3(Math.abs(u) * 2 - 1, Math.abs(v) * 2 - 1, 0.25 + Math.abs(q) * 0.75).normalize();
      const f = i / 8; k.multiplyScalar(0.18 + 0.82 * f * f); kernel.push(k);
    }
    this.mAO = mk(AO_FRAG, { tDepth: { value: null }, uProj: { value: new THREE.Matrix4() }, uProjInv: { value: new THREE.Matrix4() }, uPx: { value: new THREE.Vector2() }, uKernel: { value: kernel }, uRadius: { value: 1.4 }, uStrength: { value: 1.8 }, uFar: { value: 150 }, uCamW: { value: new THREE.Matrix4() }, uHeightTex: lookU.uHeightTex, uHWorld: lookU.uHWorld, uHRange: lookU.uHRange });
    this.mAOB = mk(AOB_FRAG, { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } });
    this.mFinal = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: null }, tBloom: { value: null }, tAO: { value: null }, uAoK: { value: 1 }, uRes: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 },
        uVig: { value: 0.26 }, uSat: { value: 1.03 }, uSoft: { value: 0.0 }, uSharp: { value: 0.6 }, uNight: { value: 0 }, uBloom: { value: 0.24 },
        toneMappingExposure: { value: 1 },
        uVP: { value: new THREE.Matrix4() }, uInvVP: { value: new THREE.Matrix4() }, uCam: { value: new THREE.Vector3() },
        uWA: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] }, uWB: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
      },
      vertexShader: VERT, fragmentShader: FINAL_FRAG, depthTest: false, depthWrite: false,
    });
    // один «большой» треугольник вместо двух (покрывает экран целиком; uv 0..1 внутри экрана)
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    tri.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    this.quad = new THREE.Mesh(tri, this.mFinal);
    this.quad.frustumCulled = false;
    // буферы создаются при первом setSize (на «Низком» постобработка не используется — память не тратится)
  }

  /** kind: 'hdr' — цвет сцены / bloom (R11G11B10F при opt.hdrPacked, иначе RGBA16F); 'rg' — AO (RG16F при opt.hdrPacked, иначе RGBA16F) */
  private rt(w: number, h: number, samples = 0, depth = false, kind: 'hdr' | 'rg' = 'hdr') {
    const pk = this.packed;
    const fmt = !pk ? { format: THREE.RGBAFormat, type: THREE.HalfFloatType } : kind === 'rg' ? { format: THREE.RGFormat, type: THREE.HalfFloatType } : { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type };
    const t = new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), { ...fmt, samples, depthBuffer: depth, stencilBuffer: false });
    if (depth && this.aoOn) { t.depthTexture = new THREE.DepthTexture(Math.max(1, w), Math.max(1, h)); t.depthTexture.type = THREE.UnsignedIntType; t.depthTexture.minFilter = t.depthTexture.magFilter = THREE.NearestFilter; }
    t.texture.minFilter = t.texture.magFilter = THREE.LinearFilter; t.texture.generateMipmaps = false;
    return t;
  }
  /** упакованные форматы: нужны EXT_color_buffer_float (в WebGL2 он обычно есть) и включённый opt.hdrPacked */
  private wantPacked() { return opt.hdrPacked && this.renderer.extensions.has('EXT_color_buffer_float'); }
  private packed = false; private cssW = 1; private cssH = 1;
  private freeTargets() { this.sceneRT?.depthTexture?.dispose(); this.sceneRT?.dispose(); this.aoA?.dispose(); this.aoB?.dispose(); for (const t of [...this.down, ...this.up]) t.dispose(); this.down = []; this.up = []; }

  setSize(cssW: number, cssH: number) {
    const pr = this.renderer.getPixelRatio();
    const w = Math.max(1, Math.floor(cssW * pr)), h = Math.max(1, Math.floor(cssH * pr));
    this.cssW = cssW; this.cssH = cssH;
    const pk = this.wantPacked();
    if (w === this.w && h === this.h && this.sceneRT && pk === this.packed) return;
    this.w = w; this.h = h; this.packed = pk;
    this.freeTargets();
    // MSAA только на буфере сцены; на очень больших экранах (4K и выше) — 2×: 4× half-float там стоит сотни мегабайт
    const px = w * h, ms = px > 3.2e6 ? Math.min(2, this.samples) : this.samples;
    this.sceneRT = this.rt(w, h, ms, true);
    const aw = Math.max(1, w >> 1), ah = Math.max(1, h >> 1);
    this.aoA = this.rt(aw, ah, 0, false, 'rg'); this.aoB = this.rt(aw, ah, 0, false, 'rg');
    for (let i = 0; i < LEVELS; i++) {
      const dw = Math.max(1, w >> (i + 2)), dh = Math.max(1, h >> (i + 2));
      this.down.push(this.rt(dw, dh)); if (i < LEVELS - 1) this.up.push(this.rt(dw, dh));
    }
    this.mFinal.uniforms.uRes.value.set(w, h);
  }

  /** оценка видеопамяти буферов постобработки (для панели F3): MSAA-буфер + resolve-текстура, глубина, AO, bloom */
  stats() {
    if (!this.sceneRT) return null;
    const px = this.w * this.h, ms = this.sceneRT.samples, col = this.packed ? 4 : 8, aoB = this.packed ? 4 : 8, k = ms > 1 ? ms + 1 : 1;
    let bytes = px * col * k + px * 4 * k * (this.aoOn ? 1 : 0.5);
    if (this.aoOn) bytes += (this.aoA.width * this.aoA.height) * aoB * 2;
    for (const t of [...this.down, ...this.up]) bytes += t.width * t.height * col;
    return { mb: bytes / 1048576, fmt: this.packed ? 'R11G11B10F + RG16F' : 'RGBA16F', w: this.w, h: this.h, samples: ms, ao: this.aoOn };
  }

  /** освободить буферы (постобработка выключена) */
  release() { this.freeTargets(); this.w = 0; this.sceneRT = undefined as any; }

  /** волны-искажения на земле (захват территории): до трёх штук; пустой список — ничего не рисуется и ничего не считается */
  setShocks(list: { x: number; y: number; z: number; r: number; w: number; s: number; a: number }[]) {
    const u = this.mFinal.uniforms;
    for (let i = 0; i < 3; i++) {
      const s = list[i];
      if (s) { u.uWA.value[i].set(s.x, s.y, s.z, s.r); u.uWB.value[i].set(s.w, s.s, s.a, 1); } else u.uWB.value[i].set(1, 0, 0, 0);
    }
  }

  /** SSAO нужен буфер глубины — при смене режима буферы пересоздаются при следующем setSize */
  setAO(on: boolean) { if (on === this.aoOn) return; this.aoOn = on; this.w = 0; }

  /** число MSAA-выборок буфера сцены; вступит в силу при следующем setSize */
  setSamples(n: number) { if (n === this.samples) return; this.samples = n; this.w = 0; }

  /** night 0..1 — ночью свечение сильнее и тени холоднее */
  update(night: number, t: number) {
    // ночью ореол вокруг окон и огня заметно мягче прежнего (было 0.24 + 0.5·ночь и порог 0.84 − 0.2·ночь)
    this.bloomStrength = 0.34 + night * 0.26;
    this.bloomThreshold = 0.72 - night * 0.04;
    this.mFinal.uniforms.uNight.value = night;
    this.mFinal.uniforms.uTime.value = t % 10;
  }

  private pass(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = mat; this.renderer.setRenderTarget(target); this.renderer.render(this.quad, this.cam);
  }

  render(_dt: number) {
    void _dt;
    if (this.sceneRT && this.wantPacked() !== this.packed) this.setSize(this.cssW, this.cssH); // переключатель opt.hdrPacked (F4 / __velesOpt) — буферы пересоздаются
    const r = this.renderer, prevAuto = r.autoClear, prevRT = r.getRenderTarget();
    // 1) сцена → MSAA-буфер (resolve в текстуру делает three)
    const tSc = perf.t(); perf.gpuPush('scene');
    r.setRenderTarget(this.sceneRT); r.autoClear = true; r.render(this.scene, this.camera);
    r.autoClear = false;
    perf.gpuPop(); perf.add(S.Scene, tSc);
    // 2a) SSAO в полуразрешении: глубина → AO → размытие по X → по Y (с учётом глубины)
    const useAO = this.aoOn && !!this.sceneRT.depthTexture;
    const tAo = perf.t(); if (useAO) perf.gpuPush('ssao');
    if (useAO) {
      const cam = this.camera as THREE.PerspectiveCamera, u = this.mAO.uniforms;
      u.tDepth.value = this.sceneRT.depthTexture; u.uProj.value.copy(cam.projectionMatrix); u.uProjInv.value.copy(cam.projectionMatrixInverse);
      u.uPx.value.set(1 / this.aoA.width, 1 / this.aoA.height); u.uRadius.value = this.aoRadius; u.uStrength.value = this.aoStrength; u.uFar.value = Math.min(160, cam.far); u.uCamW.value.copy(cam.matrixWorld);
      this.pass(this.mAO, this.aoA);
      this.mAOB.uniforms.tSrc.value = this.aoA.texture; this.mAOB.uniforms.uDir.value.set(1 / this.aoA.width, 0); this.pass(this.mAOB, this.aoB);
      this.mAOB.uniforms.tSrc.value = this.aoB.texture; this.mAOB.uniforms.uDir.value.set(0, 1 / this.aoA.height); this.pass(this.mAOB, this.aoA);
    }
    if (useAO) { perf.gpuPop(); perf.add(S.Ssao, tAo); }
    // 2b) bloom: предфильтр (1/4) → вниз → вверх
    const tBl = perf.t(); perf.gpuPush('bloom');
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
    perf.gpuPop(); perf.add(S.Bloom, tBl);
    // 3) финал — прямо на экран
    const tFn = perf.t(); perf.gpuPush('final');
    const f = this.mFinal.uniforms;
    f.tScene.value = this.sceneRT.texture; f.tBloom.value = U[0].texture; f.uBloom.value = this.bloomStrength;
    f.tAO.value = useAO ? this.aoA.texture : this.white; f.uAoK.value = useAO ? 1 : 0;
    f.toneMappingExposure.value = r.toneMappingExposure;
    f.uSharp.value = 0.6 * (1 - 0.7 * this.farK);
    const cam = this.camera as THREE.PerspectiveCamera;
    f.uVP.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); f.uInvVP.value.copy(f.uVP.value).invert(); f.uCam.value.setFromMatrixPosition(cam.matrixWorld);
    this.pass(this.mFinal, null);
    perf.gpuPop(); perf.add(S.Final, tFn);
    r.autoClear = prevAuto; r.setRenderTarget(prevRT);
  }

  dispose() {
    this.freeTargets();
    for (const m of [this.mPre, this.mDown, this.mUp, this.mFinal, this.mAO, this.mAOB]) m.dispose();
    this.white.dispose();
    this.quad.geometry.dispose();
  }
}
