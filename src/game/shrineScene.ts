import * as THREE from 'three';
import { add, boxG, cylG, sphG, coneG, cm, M } from './models';
import { gltfOf, onModelLoaded } from './assets';
import { extractKapishColumns, stoneMaterial } from './shrineCols';
import { LightBeam } from './lightBeam';

/* =====================================================================
   Древнее капище (особое место на карте, район 8): круг из пяти каменных тотемов (вырезаны из модели «Капище», перекрашены под камень и
   увеличены), в центре — ступенчатый постамент с резьбой и рунами, а над ним — Шар духов.
   Шар в сюжете изначально скрыт: он появляется, когда Изба волхва построена и волхв нанят (story.ts → setOrb(true)).
   Всё свечение — спрайты, аддитивные шейдеры и частицы, БЕЗ источников света: новый PointLight заставил бы перекомпилировать все шейдеры сцены
   (это и вызывало подвисание, когда из тумана войны появлялся костёр).
   ===================================================================== */

export const SHRINE_COL_SCALE = 4.8;
/** радиус круга тотемов и порядок: Велес — на востоке (лицом к городу), остальные по кругу */
const RING_R = 8.6;
const RING: { name: string; a: number }[] = [
  { name: 'veles', a: 0 }, { name: 'bear', a: 1.2566 }, { name: 'ram', a: 2.5133 }, { name: 'horse', a: -2.5133 }, { name: 'eagle', a: -1.2566 },
];
const ORB_Y = 4.75, ORB_R = 0.66;

function radialTex(stops: [number, string][], size = 128): THREE.CanvasTexture {
  const cv = document.createElement('canvas'); cv.width = cv.height = size; const c = cv.getContext('2d')!;
  const g = c.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) g.addColorStop(o, col);
  c.fillStyle = g; c.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class ShrineScene {
  readonly group: THREE.Group;
  /** всё, что скрыто до открытия капища (кроме купола-завесы) */
  readonly orbG = new THREE.Group();
  private colsG = new THREE.Group();
  private runeMat = new THREE.MeshBasicMaterial({ color: 0x20262a });
  private orbMat: THREE.ShaderMaterial;
  private halo: THREE.Sprite; private halo2: THREE.Sprite; private flare: THREE.Sprite;
  private rings: THREE.Mesh[] = [];
  private pts: THREE.Points; private pdata: { r: number; a: number; s: number; y: number; ph: number }[] = [];
  private floorGlow: THREE.Mesh; private floorGlow2: THREE.Mesh;
  private beam: LightBeam;
  private colH = { value: 1.2 };
  private stoneMats: THREE.Material[] = [];
  /** 0 — шара нет, 1 — шар во всей красе */
  orbK = 0; private orbTarget = 0; private flash = 0;
  /** духи говорят (кат-сцена): шар разгорается ярче */
  talk = 0; private talkT = 0;
  private forced = false;
  private fog: { explored: Uint8Array } | null = null;
  private cell = 0;
  private disposeModel: (() => void) | null = null;
  private colsDone = false;

  constructor(group: THREE.Group, private hAt: (dx: number, dz: number) => number) {
    this.group = group;
    this.buildPedestal();
    group.add(this.colsG);
    this.tryColumns();
    if (!this.colsDone) this.disposeModel = onModelLoaded(n => { if (n === 'kapish') this.tryColumns(); });

    /* ---------- шар ---------- */
    this.orbMat = new THREE.ShaderMaterial({
      fog: false,
      uniforms: { uT: { value: 0 }, uK: { value: 1 } },
      vertexShader: /* glsl */`
        varying vec3 vN; varying vec3 vV; varying vec3 vP;
        void main() { vP = position; vec4 wp = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - wp.xyz); gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: /* glsl */`
        uniform float uT; uniform float uK; varying vec3 vN; varying vec3 vV; varying vec3 vP;
        float h(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
        float vn(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z); }
        void main() {
          vec3 p = normalize(vP) * 2.2;
          float n = vn(p + vec3(0.0, uT * 0.35, uT * 0.2)) * 0.55 + vn(p * 2.3 - vec3(uT * 0.5, 0.0, uT * 0.3)) * 0.3 + vn(p * 5.1 + uT * 0.4) * 0.15;
          float fr = pow(1.0 - clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0), 2.2);
          vec3 deep = vec3(0.05, 0.32, 0.8), mid = vec3(0.25, 0.85, 1.0), hot = vec3(0.95, 1.0, 1.0);
          vec3 c = mix(deep, mid, smoothstep(0.2, 0.75, n));
          c = mix(c, hot, smoothstep(0.62, 0.92, n) * 0.8);
          c += vec3(0.4, 0.9, 1.0) * fr * 1.6;
          c *= (1.25 + 0.35 * sin(uT * 2.1)) * uK;
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    const orb = new THREE.Mesh(new THREE.SphereGeometry(ORB_R, 40, 24), this.orbMat); orb.frustumCulled = false;
    this.orbG.add(orb);
    // внутреннее ядро: яркая точка, «бьётся» вместе с шаром
    const core = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTex([[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(210,245,255,0.9)'], [1, 'rgba(120,220,255,0)']]), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false, fog: false }));
    core.scale.setScalar(1.5); core.renderOrder = 12; this.orbG.add(core); this.flare = core;
    const mkHalo = (size: number, col: string, op: number, ro: number) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTex([[0, col.replace('A', String(op))], [0.35, col.replace('A', String(op * 0.35))], [0.7, col.replace('A', String(op * 0.08))], [1, col.replace('A', '0')]], 256), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
      s.scale.setScalar(size); s.renderOrder = ro; this.orbG.add(s); return s;
    };
    this.halo = mkHalo(7.5, 'rgba(90,200,255,A)', 0.9, 10);
    this.halo2 = mkHalo(16, 'rgba(60,140,255,A)', 0.4, 9);
    // два светящихся кольца вокруг шара
    const rm = (c: number) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const r1 = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.022, 6, 64), rm(0x9fe8ff)), r2 = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.016, 6, 64), rm(0x6fb8ff)), r3 = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.012, 6, 64), rm(0xb8f0ff));
    for (const r of [r1, r2, r3]) { r.frustumCulled = false; r.renderOrder = 11; this.orbG.add(r); this.rings.push(r); }
    // искры, кружащие вокруг шара
    const N = 46, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) this.pdata.push({ r: 0.95 + Math.random() * 1.5, a: Math.random() * 6.28, s: (0.25 + Math.random() * 0.6) * (Math.random() < 0.5 ? -1 : 1), y: (Math.random() - 0.5) * 1.8, ph: Math.random() * 6.28 });
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.pts = new THREE.Points(pg, new THREE.PointsMaterial({ map: radialTex([[0, 'rgba(255,255,255,1)'], [0.4, 'rgba(160,230,255,0.6)'], [1, 'rgba(100,200,255,0)']], 64), size: 0.34, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xbfeeff, fog: false }));
    this.pts.frustumCulled = false; this.pts.renderOrder = 11; this.orbG.add(this.pts);
    this.orbG.position.set(0, ORB_Y, 0);
    group.add(this.orbG);
    // луч вверх и мягкие пятна света на камне
    this.beam = new LightBeam({ radius: 0.85, height: 10, ring: 0, dust: 50, flies: 8, color: 0x9fe0ff });
    this.beam.group.position.set(0, ORB_Y - 0.4, 0); this.beam.group.visible = false; group.add(this.beam.group);
    const glowT = radialTex([[0, 'rgba(120,210,255,0.85)'], [0.4, 'rgba(70,150,255,0.35)'], [1, 'rgba(40,100,255,0)']], 128);
    const gm = () => new THREE.MeshBasicMaterial({ map: glowT, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0, fog: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    this.floorGlow = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 7.2).rotateX(-Math.PI / 2), gm()); this.floorGlow.position.y = 1.29; this.floorGlow.renderOrder = 8; this.floorGlow.frustumCulled = false;
    this.floorGlow2 = new THREE.Mesh(new THREE.PlaneGeometry(20, 20).rotateX(-Math.PI / 2), gm()); this.floorGlow2.position.y = 0.5; this.floorGlow2.renderOrder = 8; this.floorGlow2.frustumCulled = false;
    group.add(this.floorGlow, this.floorGlow2);
    this.floorGlow.visible = this.floorGlow2.visible = false;
    this.orbG.visible = false;
  }

  bindFog(fog: { explored: Uint8Array }, cell: number) { this.fog = fog; this.cell = cell; }

  /* ---------- колонны из модели «Капище» ---------- */
  private tryColumns() {
    if (this.colsDone) return;
    const gl = gltfOf('kapish'); if (!gl) return;
    const { cols, material } = extractKapishColumns(gl.scene);
    if (!cols.length) return;
    this.colsDone = true; this.disposeModel?.(); this.disposeModel = null;
    const stone = stoneMaterial(material, 0xcfcdc4, this.colH); this.stoneMats.push(stone);
    for (const def of RING) {
      const c = cols.find(k => k.name === def.name); if (!c) continue;
      const px = Math.cos(def.a) * RING_R, pz = Math.sin(def.a) * RING_R;
      const m = new THREE.Mesh(c.geo, stone);
      m.scale.setScalar(SHRINE_COL_SCALE);
      m.position.set(px, this.hAt(px, pz) - 0.18, pz);
      m.rotation.y = Math.atan2(-px, -pz);
      m.castShadow = true; m.receiveShadow = true;
      this.colsG.add(m);
      // каменная плита-основание под каждым тотемом
      const slab = add(this.colsG, cylG(1.7, 1.95, 0.5, 8), cm(0x7b807c), px, this.hAt(px, pz) + 0.02, pz);
      slab.rotation.y = def.a;
    }
  }

  /* ---------- постамент ---------- */
  private buildPedestal() {
    const g = this.group;
    const st = cm(0x8a8f8a), stD = cm(0x666b68), stL = cm(0xa5a9a2), moss = cm(0x4d6a3a, 0.95), gold = cm(0xc9a24a, 0.45);
    const rune = this.runeMat;
    // 1. три ступени-восьмиугольника (нижняя уходит в землю: на склоне постамент не «висит»)
    add(g, cylG(5.0, 5.3, 1.3, 10), stD, 0, -0.1, 0);
    add(g, cylG(4.3, 4.6, 0.42, 10), st, 0, 0.76, 0);
    add(g, cylG(3.55, 3.85, 0.42, 10), stL, 0, 1.18, 0);
    // 2. мох по краю нижней ступени и каменные «клыки» по кругу
    for (let i = 0; i < 20; i++) { const a = i * Math.PI / 10 + 0.1; add(g, sphG(0.34 + (i % 3) * 0.1, 0), moss, Math.cos(a) * 4.9, 0.62, Math.sin(a) * 4.9).scale.set(1.2, 0.5, 1); }
    // 3. кольцо рун на средней ступени (тусклые — оживают вместе с шаром)
    for (let i = 0; i < 24; i++) { const a = i * Math.PI / 12; const r = add(g, boxG(0.16, 0.2 + (i % 3) * 0.07, 0.05), rune, Math.cos(a) * 4.44, 0.78, Math.sin(a) * 4.44, 0, -a + Math.PI / 2, 0); r.castShadow = false; }
    for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8 + 0.2; const r = add(g, boxG(0.12, 0.16, 0.05), rune, Math.cos(a) * 3.7, 1.2, Math.sin(a) * 3.7, 0, -a + Math.PI / 2, 0); r.castShadow = false; }
    // 4. восемь низких столбиков с пирамидками по верхней кромке нижней ступени
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4 + Math.PI / 8, x = Math.cos(a) * 4.0, z = Math.sin(a) * 4.0;
      add(g, boxG(0.5, 1.0, 0.5), st, x, 1.45, z, 0, -a, 0);
      add(g, coneG(0.42, 0.4, 4), stL, x, 2.15, z, 0, Math.PI / 4 - a, 0);
      const r = add(g, boxG(0.1, 0.34, 0.04), rune, Math.cos(a) * 3.73, 1.5, Math.sin(a) * 3.73, 0, -a + Math.PI / 2, 0); r.castShadow = false;
    }
    // 5. цоколь, стебель, угловые пилястры, резные грани
    add(g, cylG(2.05, 2.3, 0.55, 8), stD, 0, 1.68, 0);
    add(g, cylG(1.75, 1.95, 0.22, 8), stL, 0, 2.06, 0);
    add(g, cylG(0.82, 1.2, 2.0, 8), st, 0, 3.15, 0);
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + Math.PI / 4, x = Math.cos(a) * 1.0, z = Math.sin(a) * 1.0;
      add(g, boxG(0.46, 1.9, 0.46), stL, x, 3.1, z, 0, -a, 0);
      add(g, boxG(0.62, 0.16, 0.62), stD, x, 4.12, z, 0, -a, 0);
      add(g, boxG(0.6, 0.14, 0.6), stD, x, 2.14, z, 0, -a, 0);
    }
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2, x = Math.cos(a) * 0.98, z = Math.sin(a) * 0.98;
      add(g, boxG(0.8, 1.1, 0.1), stD, x, 3.1, z, 0, -a + Math.PI / 2, 0);
      // ромб-оберег и солнечный знак на грани
      const d = add(g, boxG(0.3, 0.3, 0.05), rune, x * 1.06, 3.25, z * 1.06, 0, -a + Math.PI / 2, Math.PI / 4); d.castShadow = false;
      const l1 = add(g, boxG(0.05, 0.5, 0.05), rune, x * 1.06, 2.7, z * 1.06, 0, -a + Math.PI / 2, 0); l1.castShadow = false;
      const l2 = add(g, boxG(0.5, 0.05, 0.05), rune, x * 1.06, 2.7, z * 1.06, 0, -a + Math.PI / 2, 0); l2.castShadow = false;
    }
    // 6. венец: широкий карниз, золотое кольцо, чаша-колыбель с «когтями», удерживающими шар
    add(g, cylG(1.5, 1.05, 0.34, 8), stD, 0, 4.3, 0);
    add(g, cylG(1.55, 1.55, 0.08, 8), gold, 0, 4.5, 0);
    const tor = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.1, 6, 24), gold); tor.rotation.x = Math.PI / 2; tor.position.y = 4.55; tor.castShadow = true; g.add(tor);
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3, x = Math.cos(a) * 0.86, z = Math.sin(a) * 0.86;
      const claw = add(g, cylG(0.05, 0.12, 1.3, 5), stL, x, 4.95, z); claw.rotation.set(Math.sin(a) * 0.3, 0, -Math.cos(a) * 0.3);
      add(g, coneG(0.08, 0.28, 5), gold, Math.cos(a) * 0.62, 5.67, Math.sin(a) * 0.62);
    }
  }

  /** показать / спрятать шар (instant — без анимации появления: загрузка сохранения, песочница) */
  setOrb(on: boolean, instant = false) {
    this.orbTarget = on ? 1 : 0;
    if (instant) { this.orbK = this.orbTarget; this.flash = 0; }
    else if (on && this.orbK < 0.01) this.flash = 1;
  }
  get orbOn() { return this.orbTarget > 0; }
  /** на время прогрева шейдеров под экраном загрузки: всё видно, чтобы шейдеры шара не компилировались при первом появлении в игре */
  forceVisible(on: boolean) {
    this.forced = on;
    if (on) { this.orbG.visible = true; this.beam.group.visible = true; this.floorGlow.visible = this.floorGlow2.visible = true; this.update(0); }
    else this.apply();
  }

  private apply() {
    const seen = this.forced || (!!this.fog && this.fog.explored[this.cell] > 0) || !this.fog;
    const vis = this.orbK > 0.002 && seen;
    this.orbG.visible = vis; this.beam.group.visible = vis; this.floorGlow.visible = this.floorGlow2.visible = vis;
  }

  private lastT = -1;
  update(t: number) {
    const dtn = this.lastT < 0 || t < this.lastT || t - this.lastT > 0.25 ? 1 / 60 : t - this.lastT; this.lastT = t;
    // плавное появление: ease-out с лёгким «выбросом» яркости
    this.orbK += (this.orbTarget - this.orbK) * Math.min(1, dtn * 1.3);
    if (Math.abs(this.orbTarget - this.orbK) < 0.003) this.orbK = this.orbTarget;
    this.flash = Math.max(0, this.flash - dtn * 0.6);
    this.talkT += ((this.talk ? 1 : 0) - this.talkT) * Math.min(1, dtn * 4);
    this.apply();
    const k = this.orbK, appear = k * k * (3 - 2 * k), fl = this.flash;
    // рунные знаки на постаменте оживают вместе с шаром
    const rk = Math.min(1, appear * 1.2), pulse = 0.85 + 0.15 * Math.sin(t * 2.2);
    this.runeMat.color.setRGB(0.12 + rk * 0.35 * pulse + fl * 0.5, 0.15 + rk * 1.0 * pulse + fl * 0.5, 0.17 + rk * 1.5 * pulse + fl * 0.5);
    if (!this.orbG.visible && !this.forced) return;
    const boost = 1 + this.talkT * 0.7 + fl * 1.6, bob = Math.sin(t * 1.6) * 0.1;
    this.orbG.position.y = ORB_Y + bob + (1 - appear) * -0.9;
    this.orbG.scale.setScalar(0.2 + appear * 0.8 + fl * 0.12);
    this.orbMat.uniforms.uT.value = t; this.orbMat.uniforms.uK.value = boost;
    const breath = 0.9 + 0.1 * Math.sin(t * 2.3) + 0.04 * Math.sin(t * 7.1);
    (this.halo.material as THREE.SpriteMaterial).opacity = Math.min(1, appear * breath * (0.8 + 0.25 * this.talkT) + fl * 0.4); this.halo.scale.setScalar(7.5 * breath * (1 + this.talkT * 0.25 + fl * 0.6));
    (this.halo2.material as THREE.SpriteMaterial).opacity = Math.min(1, appear * (0.7 + 0.3 * Math.sin(t * 1.3)) + fl * 0.3); this.halo2.scale.setScalar(16 * (1 + this.talkT * 0.2));
    (this.flare.material as THREE.SpriteMaterial).opacity = Math.min(1, appear * (0.8 + 0.2 * Math.sin(t * 3.4)) + fl);
    this.flare.scale.setScalar(1.5 * (1 + this.talkT * 0.4 + fl) * breath);
    this.rings[0].rotation.set(t * 0.5, t * 0.3, 0); this.rings[1].rotation.set(1.2, t * -0.42, t * 0.2); this.rings[2].rotation.set(-0.6 + Math.sin(t * 0.4) * 0.3, t * 0.25, 1.1);
    for (const r of this.rings) (r.material as THREE.MeshBasicMaterial).opacity = 0.85 * appear;
    const pa = this.pts.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < this.pdata.length; i++) {
      const p = this.pdata[i], a = p.a + t * p.s * (1 + this.talkT * 0.8), rr = p.r * (0.7 + 0.3 * appear) * (1 + 0.08 * Math.sin(t * 1.7 + p.ph));
      pa.setXYZ(i, Math.cos(a) * rr, p.y + Math.sin(t * 0.9 + p.ph) * 0.35, Math.sin(a) * rr);
    }
    pa.needsUpdate = true;
    (this.pts.material as THREE.PointsMaterial).opacity = appear;
    this.beam.update(t, appear * (0.4 + 0.1 * Math.sin(t * 1.1)) * (1 + this.talkT * 0.4 + fl));
    const fo = appear * (0.55 + 0.2 * Math.sin(t * 2.0)) * (1 + this.talkT * 0.3);
    (this.floorGlow.material as THREE.MeshBasicMaterial).opacity = Math.min(1, fo + fl * 0.4);
    (this.floorGlow2.material as THREE.MeshBasicMaterial).opacity = Math.min(1, fo * 0.55 + fl * 0.3);
    void M;
  }
}
