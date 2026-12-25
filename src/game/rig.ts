import { freezeAccessories, skipWhenHidden } from './matfreeze';
import { MOVE_K } from './scale';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { gltfOf } from './assets';
import { add, boxG, buildTool, coneG, cylG, makeCarry, sphG, type HumanOpts, type Parts } from './models';
import { rng } from './util';
import { simplifyGeometry, UNIT_LOD1_TRIS, SHADOW_LAYER } from './lod';

/* =====================================================================
   Крестьяне из krestyan.glb (муж.) и krestyan2.glb (жен.) — скелет Mixamo.
   В файлах есть только Walking/Running, поэтому остальные анимации
   (покой, работа с разными орудиями, бой, танец) собираются здесь из
   поворотов костей поверх «нейтральной» позы шага.
   Профессии отличаются предметами в руках, шапками, бронёй, плащами и
   перекраской рубахи / штанов / волос прямо в шейдере.
   ===================================================================== */

const BONES = {
  hips: 'mixamorigHips', spine: 'mixamorigSpine', spine1: 'mixamorigSpine1', spine2: 'mixamorigSpine2', neck: 'mixamorigNeck', head: 'mixamorigHead',
  lSh: 'mixamorigLeftShoulder', lArm: 'mixamorigLeftArm', lFore: 'mixamorigLeftForeArm', lHand: 'mixamorigLeftHand',
  rSh: 'mixamorigRightShoulder', rArm: 'mixamorigRightArm', rFore: 'mixamorigRightForeArm', rHand: 'mixamorigRightHand',
  lUp: 'mixamorigLeftUpLeg', lLeg: 'mixamorigLeftLeg', lFoot: 'mixamorigLeftFoot',
  rUp: 'mixamorigRightUpLeg', rLeg: 'mixamorigRightLeg', rFoot: 'mixamorigRightFoot',
} as const;
type K = keyof typeof BONES;
const KEYS = Object.keys(BONES) as K[];
type V3 = [number, number, number];
type Pose = Partial<Record<K, V3>>;

interface CharData {
  name: string; src: THREE.Object3D; mesh: THREE.SkinnedMesh;
  walk: THREE.AnimationClip; run: THREE.AnimationClip;
  nq: Record<K, THREE.Quaternion>;      // нейтральные локальные повороты
  pwq: Record<K, THREE.Quaternion>;     // мировой поворот родителя в нейтральной позе
  wq: Record<K, THREE.Quaternion>;      // мировой поворот кости
  wp: Record<K, THREE.Vector3>;         // мировое положение кости
  allNq: Map<string, THREE.Quaternion>; // все кости (пальцы и т.п.)
  hipsPos: THREE.Vector3;
  crown: number; crownZ: number;
  headY: number; braid: boolean;
  clips: Map<string, THREE.AnimationClip>;
  /** все анимации из GLB (Combat_Stance, Weapon_Combo, Dead …) */
  anims: THREE.AnimationClip[];
  mats: Map<string, THREE.Material>;
  /** упрощённое тело для LOD1 (~700 тр.): те же вершинные атрибуты и скиннинг, привязывается к скелету полной модели */
  lowGeo: THREE.BufferGeometry | null;
}
const chars = new Map<string, CharData | null>();

/* ---------------- подготовка модели ---------------- */
function prep(name: string): CharData | null {
  const gl = gltfOf(name); if (!gl) return null;
  const src = gl.scene; src.updateMatrixWorld(true);
  let mesh: THREE.SkinnedMesh | null = null;
  src.traverse(o => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o as THREE.SkinnedMesh; });
  if (!mesh) return null;
  const sm = mesh as THREE.SkinnedMesh;
  sm.skeleton.update();
  // положение вершин в T-позе → для масок перекраски (волосы / рубаха / штаны)
  const geo = sm.geometry, n = geo.attributes.position.count, arr = new Float32Array(n * 3), v = new THREE.Vector3();
  for (let i = 0; i < n; i++) { sm.getVertexPosition(i, v); arr[i * 3] = v.x; arr[i * 3 + 1] = v.y; arr[i * 3 + 2] = v.z; }
  geo.setAttribute('aRest', new THREE.BufferAttribute(arr, 3));
  const lowGeo = simplifyGeometry(geo, UNIT_LOD1_TRIS);
  const byName = new Map<string, THREE.Object3D>(); sm.skeleton.bones.forEach(b => byName.set(b.name, b));
  const walk = gl.animations.find(a => a.name === 'Walking') ?? gl.animations[0];
  const run = gl.animations.find(a => a.name === 'Running') ?? walk;
  // нейтральная поза: кадр шага, где ноги сведены
  const mixer = new THREE.AnimationMixer(src), act = mixer.clipAction(walk); act.play();
  const lf = byName.get(BONES.lFoot)!, rf = byName.get(BONES.rFoot)!, a = new THREE.Vector3(), b = new THREE.Vector3();
  let best = 0, bd = 1e9;
  for (let i = 0; i <= 48; i++) {
    act.time = (walk.duration * i) / 48; mixer.update(0); src.updateMatrixWorld(true);
    lf.getWorldPosition(a); rf.getWorldPosition(b);
    const d = Math.abs(a.z - b.z) + Math.abs(a.y - b.y) * 0.6; if (d < bd) { bd = d; best = act.time; }
  }
  act.time = best; mixer.update(0); src.updateMatrixWorld(true);
  const nq = {} as CharData['nq'], pwq = {} as CharData['pwq'], wq = {} as CharData['wq'], wp = {} as CharData['wp'];
  for (const k of KEYS) {
    const bone = byName.get(BONES[k])!;
    nq[k] = bone.quaternion.clone(); wq[k] = bone.getWorldQuaternion(new THREE.Quaternion()); wp[k] = bone.getWorldPosition(new THREE.Vector3());
    pwq[k] = bone.parent ? bone.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
  }
  const allNq = new Map<string, THREE.Quaternion>(); sm.skeleton.bones.forEach(bn => allNq.set(bn.name, bn.quaternion.clone()));
  const hipsPos = (byName.get(BONES.hips) as THREE.Object3D).position.clone();
  const top = byName.get('mixamorigHeadTop_End')!.getWorldPosition(new THREE.Vector3());
  mixer.stopAllAction(); mixer.uncacheRoot(src);
  const female = name === 'krestyan2';
  return {
    name, src, mesh: sm, walk, run, nq, pwq, wq, wp, allNq, hipsPos,
    crown: top.y - wp.head.y, crownZ: top.z - wp.head.z,
    headY: female ? 1.33 : 1.25, braid: female,
    clips: new Map(), anims: gl.animations, mats: new Map(), lowGeo,
  };
}
function data(name: string) { if (!chars.has(name)) chars.set(name, prep(name)); return chars.get(name) ?? null; }
export function charactersReady() { return !!(gltfOf('krestyan') && gltfOf('krestyan2')); }

/* ---------------- перекраска волос / рубахи / штанов ---------------- */
const baseCol = (hex?: string) => new THREE.Color(hex ?? '#ffffff');
const lumOf = (c: THREE.Color) => c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;

function charMaterial(d: CharData, hair?: string, shirt?: string, pants?: string): THREE.Material {
  const key = `${hair ?? ''}|${shirt ?? ''}|${pants ?? ''}`;
  let m = d.mats.get(key); if (m) return m;
  const mat = (d.mesh.material as THREE.MeshStandardMaterial).clone();
  mat.roughness = 1; mat.metalness = 0.0; mat.metalnessMap = null as any;
  const U = {
    uHair: { value: baseCol(hair) }, uShirt: { value: baseCol(shirt) }, uPants: { value: baseCol(pants) },
    uFlags: { value: new THREE.Vector3(hair ? 1 : 0, shirt ? 1 : 0, pants ? 1 : 0) },
    uHeadY: { value: d.headY }, uBraid: { value: d.braid ? 1 : 0 },
  };
  mat.customProgramCacheKey = () => 'rigchar';
  mat.onBeforeCompile = function (shader: any, renderer: any) {
    (THREE.Material.prototype as any).onBeforeCompile?.call(this, shader, renderer);
    Object.assign(shader.uniforms, U);
    shader.vertexShader = 'attribute vec3 aRest;\nvarying vec3 vRest;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = aRest;');
    shader.fragmentShader = 'uniform vec3 uHair; uniform vec3 uShirt; uniform vec3 uPants; uniform vec3 uFlags; uniform float uHeadY; uniform float uBraid; varying vec3 vRest;\n' +
      shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      {
        vec3 c0 = diffuseColor.rgb, c = c0;
        float lum = dot(c0, vec3(0.2126, 0.7152, 0.0722));
        float mx = max(c0.r, max(c0.g, c0.b)), mn = min(c0.r, min(c0.g, c0.b));
        float sat = (mx - mn) / max(mx, 1e-4);
        if (uFlags.x > 0.5) {
          float reg = step(uHeadY, vRest.y);
          reg = max(reg, uBraid * step(0.86, vRest.y) * step(abs(vRest.x), 0.2) * step(vRest.z, -0.03));
          float cls = (1.0 - smoothstep(0.10, 0.19, lum)) * smoothstep(0.10, 0.30, c0.g / max(c0.r, 1e-4));
          c = mix(c, uHair * clamp(lum / 0.05, 0.35, 1.9), reg * cls);
        }
        if (uFlags.y > 0.5) {
          float reg = step(vRest.y, 1.32) * step(0.3, vRest.y);
          float gr = c0.g / max(c0.r, 1e-4);
          float cls = smoothstep(0.22, 0.38, lum) * smoothstep(0.64, 0.78, gr);
          c = mix(c, uShirt * clamp(lum / 0.55, 0.5, 1.3), reg * cls);
        }
        if (uFlags.z > 0.5) {
          float reg = step(vRest.y, 0.95) * step(0.2, vRest.y);
          float cls = (1.0 - smoothstep(0.07, 0.13, lum)) * (1.0 - smoothstep(0.22, 0.34, sat));
          c = mix(c, uPants * clamp(lum / 0.035, 0.4, 1.7), reg * cls);
        }
        diffuseColor.rgb = c;
      }`);
  };
  d.mats.set(key, mat);
  return mat;
}

/* ---------------- генератор клипов ---------------- */
const sm = (x: number) => x * x * (3 - 2 * x);
function kf(u: number, pts: number[][]): number {
  if (u <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (u <= pts[i][0]) { const [u0, v0] = pts[i - 1], [u1, v1] = pts[i]; return v0 + (v1 - v0) * sm((u - u0) / Math.max(1e-6, u1 - u0)); }
  return pts[pts.length - 1][1];
}
const S = (u: number, k = 1, ph = 0) => Math.sin((u * k + ph) * Math.PI * 2);

interface PP { a: number; f: number; pitch: number; lean: number; twist: number; la: number; lf: number; lOut: number; rOut: number; crouch: number; hx: number; hy: number; roll: number; hipY: number; lWrist: number }
const DEF: PP = { a: 0.3, f: 1.1, pitch: 0, lean: 0.04, twist: 0, la: 0.05, lf: 0.2, lOut: 0.1, rOut: 0.12, crouch: 0, hx: 0, hy: 0, roll: 0, hipY: 0, lWrist: 0 };
/** параметры → позы костей. a/f — подъём плеча и сгиб локтя вперёд; pitch — желаемый наклон орудия (0 — вертикально) */
function mkPose(p: Partial<PP>): { P: Pose; hip: number } {
  const o = { ...DEF, ...p }, P: Pose = {};
  P.rArm = [-o.a, 0, -o.rOut]; P.rFore = [-o.f, 0, 0]; P.rHand = [o.pitch + o.a + o.f - o.lean, 0, 0];
  P.lArm = [-o.la, 0, o.lOut]; P.lFore = [-o.lf, 0, 0]; P.lHand = [o.lWrist, 0, 0];
  P.spine = [o.lean * 0.35, o.twist / 3, o.roll * 0.3]; P.spine1 = [o.lean * 0.35, o.twist / 3, o.roll * 0.3]; P.spine2 = [o.lean * 0.3, o.twist / 3, o.roll * 0.4];
  P.head = [o.hx - o.lean * 0.55, o.hy, -o.roll * 0.4];
  let hip = o.hipY;
  if (o.crouch) { const c = o.crouch * 0.6; P.lUp = [-c, 0, 0]; P.rUp = [-c, 0, 0]; P.lLeg = [c * 2, 0, 0]; P.rLeg = [c * 2, 0, 0]; P.lFoot = [-c, 0, 0]; P.rFoot = [-c, 0, 0]; hip -= 0.65 * (1 - Math.cos(c)); }
  return { P, hip };
}

function quatsFor(d: CharData, P: Pose): Map<K, THREE.Quaternion> {
  const out = new Map<K, THREE.Quaternion>(), e = new THREE.Euler(), D = new THREE.Quaternion();
  for (const k of KEYS) {
    const dl = P[k]; if (!dl) continue;
    e.set(dl[0], dl[1], dl[2], 'XYZ'); D.setFromEuler(e);
    out.set(k, d.pwq[k].clone().invert().multiply(D).multiply(d.pwq[k]).multiply(d.nq[k]));
  }
  return out;
}

function buildClip(d: CharData, name: string, dur: number, fn: (u: number) => { P: Pose; hip: number }): THREE.AnimationClip {
  const N = Math.max(10, Math.round(dur * 24)), times: number[] = [], vals = new Map<K, number[]>(), hv: number[] = [];
  KEYS.forEach(k => vals.set(k, []));
  for (let i = 0; i <= N; i++) {
    const u = i / N; times.push(u * dur);
    const r = fn(u), qs = quatsFor(d, r.P);
    for (const k of KEYS) { const q = qs.get(k) ?? d.nq[k]; vals.get(k)!.push(q.x, q.y, q.z, q.w); }
    hv.push(d.hipsPos.x, d.hipsPos.y + r.hip, d.hipsPos.z);
  }
  const tracks: THREE.KeyframeTrack[] = [];
  const keyNames = new Set<string>(KEYS.map(k => BONES[k]));
  for (const k of KEYS) tracks.push(new THREE.QuaternionKeyframeTrack(`${BONES[k]}.quaternion`, times, vals.get(k)!));
  tracks.push(new THREE.VectorKeyframeTrack(`${BONES.hips}.position`, times, hv));
  d.allNq.forEach((q, bn) => { if (!keyNames.has(bn)) tracks.push(new THREE.QuaternionKeyframeTrack(`${bn}.quaternion`, [0, dur], [q.x, q.y, q.z, q.w, q.x, q.y, q.z, q.w])); });
  return new THREE.AnimationClip(name, dur, tracks);
}

const GRIP: Record<string, number> = { sword: 0.8, bigsword: 0.35, axe: 0.3, hammer: 0.3, pick: 0.3, fork: 0, spear: 0, bow: 0, staff: 0, rod: -0.3, basket: 0, sack: 0, scythe: 0.15, torch: 0.25, bucket: 0 };
const LOWHOLD = new Set(['basket', 'sack', 'bucket']);
const gripP = (tool?: string): Partial<PP> => !tool ? {} : LOWHOLD.has(tool) ? { a: 0.12, f: 0.5, pitch: 0 } : { a: 0.3, f: 1.1, pitch: GRIP[tool] ?? 0 };

function clipFor(d: CharData, key: string): THREE.AnimationClip {
  let c = d.clips.get(key); if (c) return c;
  const [kind, t] = key.split(':'); const tool = t && t !== 'none' ? t : undefined;
  const gp = gripP(tool);
  switch (kind) {
    case 'stance': c = nativeClip(d, 'Combat_Stance') ?? clipFor(d, 'idle'); break;
    case 'idle':
      /* Руки в покое: раньше плечи отводились наружу на ≈0.1 рад поверх «шагового» нейтрального положения — руки висели слишком широко.
         Теперь плечи слегка прижаты к корпусу (rOut / lOut < 0 — внутрь), с тем же лёгким «дыханием». */
      if (tool) c = buildClip(d, key, 3.6, u => mkPose({ ...gp, rOut: 0.0, lOut: -0.08, a: (gp.a ?? 0.05) + 0.02 * S(u), la: 0.04 + 0.03 * S(u, 1, 0.25), lean: 0.03 + 0.012 * S(u), hy: 0.3 * S(u) * (0.5 + 0.5 * S(u, 2)), hx: 0.03 * S(u, 2), roll: 0.02 * S(u), twist: 0.04 * S(u), hipY: 0.004 * S(u, 2) }));
      else c = buildClip(d, key, 3.6, u => mkPose({ rOut: -0.08, lOut: -0.08, a: 0.04 + 0.03 * S(u, 1, 0.5), f: 0.18 + 0.03 * S(u), la: 0.04 + 0.03 * S(u, 1, 0.25), lean: 0.03 + 0.012 * S(u), hy: 0.3 * S(u) * (0.5 + 0.5 * S(u, 2)), hx: 0.03 * S(u, 2), roll: 0.02 * S(u), twist: 0.04 * S(u), hipY: 0.004 * S(u, 2) }));
      break;
    case 'walk': {
      if (!tool) { c = d.walk; break; }
      const clip = d.walk.clone(); clip.name = key;
      const { P } = mkPose({ ...gp, lean: 0.03 }); const qs = quatsFor(d, P);
      const drop = new Set<string>(['rSh', 'rArm', 'rFore', 'rHand'].map(k => `${BONES[k as K]}.quaternion`));
      clip.tracks = clip.tracks.filter(tr => !drop.has(tr.name));
      for (const k of ['rArm', 'rFore', 'rHand'] as K[]) { const q = qs.get(k)!; clip.tracks.push(new THREE.QuaternionKeyframeTrack(`${BONES[k]}.quaternion`, [0, clip.duration], [q.x, q.y, q.z, q.w, q.x, q.y, q.z, q.w])); }
      c = clip; break;
    }
    case 'run': c = d.run; break;
    case 'work':
      switch (tool) {
        case 'axe': c = buildClip(d, key, 1.15, u => mkPose({
          a: kf(u, [[0, 0.3], [0.45, 2.3], [0.55, 2.35], [0.64, 0.4], [0.78, 0.45], [1, 0.3]]), f: kf(u, [[0, 1.1], [0.45, 0.6], [0.55, 0.55], [0.64, 0.05], [0.78, 0.2], [1, 1.1]]),
          pitch: kf(u, [[0, 0.3], [0.45, -0.6], [0.55, -0.7], [0.64, 1.3], [0.78, 1.1], [1, 0.3]]), lean: kf(u, [[0, 0.05], [0.45, -0.12], [0.55, -0.12], [0.64, 0.5], [0.8, 0.4], [1, 0.05]]),
          la: kf(u, [[0, 0.1], [0.5, 1.5], [0.64, 0.5], [1, 0.1]]), lf: kf(u, [[0, 0.3], [0.5, 1.0], [0.64, 0.3], [1, 0.3]]), crouch: kf(u, [[0, 0.1], [0.55, 0.0], [0.64, 0.6], [0.85, 0.3], [1, 0.1]]), twist: kf(u, [[0, 0], [0.5, -0.3], [0.64, 0.25], [1, 0]]),
        })); break;
        case 'pick': c = buildClip(d, key, 1.3, u => mkPose({
          a: kf(u, [[0, 0.3], [0.5, 2.0], [0.6, 2.0], [0.7, 0.7], [0.85, 0.7], [1, 0.3]]), f: kf(u, [[0, 1.1], [0.5, 0.8], [0.6, 0.8], [0.7, 0.1], [1, 1.1]]),
          pitch: kf(u, [[0, 0.3], [0.5, -0.4], [0.6, -0.5], [0.7, 1.5], [0.85, 1.3], [1, 0.3]]), lean: kf(u, [[0, 0.05], [0.5, -0.05], [0.6, -0.05], [0.7, 0.6], [0.88, 0.5], [1, 0.05]]),
          la: kf(u, [[0, 0.1], [0.55, 1.4], [0.7, 0.6], [1, 0.1]]), lf: 0.6, crouch: kf(u, [[0, 0.1], [0.6, 0.0], [0.7, 0.7], [0.9, 0.4], [1, 0.1]]),
        })); break;
        case 'hammer': c = buildClip(d, key, 0.8, u => mkPose({
          a: kf(u, [[0, 0.4], [0.4, 1.2], [0.5, 1.3], [0.6, 0.5], [0.8, 0.55], [1, 0.4]]), f: kf(u, [[0, 1.2], [0.4, 1.7], [0.5, 1.7], [0.6, 1.1], [1, 1.2]]),
          pitch: kf(u, [[0, 0.3], [0.4, -0.1], [0.5, -0.2], [0.6, 1.0], [1, 0.3]]), lean: kf(u, [[0, 0.2], [0.5, 0.15], [0.6, 0.35], [1, 0.2]]), la: 0.7, lf: 1.2, crouch: 0.35,
        })); break;
        case 'fork': case 'scythe': case 'basket': case 'sack': c = buildClip(d, key, 2.2, u => mkPose({
          a: 0.7 + 0.4 * S(u, 1, 0.25), f: 0.25 + 0.2 * S(u), pitch: 0.6 + 0.5 * S(u, 1, 0.25), lean: 0.5 + 0.25 * S(u), la: 0.6 + 0.4 * S(u, 1, 0.25), lf: 0.3, hx: 0.2, crouch: 0.4, twist: 0.2 * S(u, 1, 0.25),
        })); break;
        case 'rod': c = buildClip(d, key, 3.6, u => mkPose({
          a: 0.9, f: 0.8, pitch: 0.35 + kf(u, [[0, 0], [0.55, 0], [0.62, -0.45], [0.72, 0.1], [0.8, 0], [1, 0]]) + 0.04 * S(u, 3), lean: 0.05, la: 0.45, lf: 1.0, hx: 0.22, hy: 0.15 * S(u), roll: 0.015 * S(u), hipY: 0.003 * S(u, 2),
        })); break;
        case 'staff': c = buildClip(d, key, 3.2, u => mkPose({
          a: 0.3, f: 1.1, pitch: 0, lean: -0.05, la: 1.9 + 0.2 * S(u), lf: 0.3, lOut: 0.45, hx: -0.3, hy: 0.15 * S(u), hipY: 0.015 * S(u, 2), roll: 0.03 * S(u), twist: 0.08 * S(u),
        })); break;
        case 'bucket': c = buildClip(d, key, 2.4, u => mkPose({ // тушение: зачерпнул у ног, поднял, выплеснул воду вперёд (≈1.3–1.7 с), выпрямился
          a: kf(u, [[0, 0.25], [0.15, 0.15], [0.3, 0.9], [0.45, 1.35], [0.7, 1.35], [0.85, 0.5], [1, 0.25]]), f: kf(u, [[0, 0.5], [0.15, 0.3], [0.3, 0.8], [0.45, 0.35], [0.7, 0.35], [0.85, 0.7], [1, 0.5]]),
          pitch: kf(u, [[0, 0], [0.3, 0], [0.45, 0], [0.55, 1.5], [0.72, 1.5], [0.85, 0], [1, 0]]), lean: kf(u, [[0, 0.1], [0.15, 0.55], [0.3, 0.2], [0.5, 0.2], [1, 0.1]]),
          la: kf(u, [[0, 0.1], [0.15, 0.9], [0.4, 0.4], [1, 0.1]]), lf: 0.4, crouch: kf(u, [[0, 0.1], [0.15, 0.6], [0.35, 0.1], [0.8, 0.1], [1, 0.1]]),
        })); break;
        case 'bow': c = buildClip(d, key, 2.4, u => mkPose({
          a: 1.45, f: 0.1, pitch: 0, lean: 0.0, la: kf(u, [[0, 0.4], [0.3, 1.4], [0.7, 1.4], [0.76, 0.5], [1, 0.4]]), lf: kf(u, [[0, 1.0], [0.3, 2.2], [0.7, 2.2], [0.76, 1.0], [1, 1.0]]), lOut: kf(u, [[0, 0.1], [0.3, -0.55], [0.7, -0.55], [0.76, 0.1], [1, 0.1]]), hy: -0.25, twist: -0.15,
        })); break;
        default: c = buildClip(d, key, 0.9, u => mkPose({
          a: kf(u, [[0, 0.4], [0.35, 1.3], [0.5, 1.3], [0.62, 0.4], [1, 0.4]]), f: kf(u, [[0, 1.0], [0.35, 1.2], [0.5, 1.2], [0.62, 0.9], [1, 1.0]]),
          pitch: 0, lean: kf(u, [[0, 0.3], [0.5, 0.3], [0.62, 0.5], [1, 0.3]]), la: 0.9, lf: 1.1, crouch: 0.3, hx: 0.15,
        }));
      }
      break;
    case 'attack': {
      const bowT = tool === 'bow', spear = tool === 'spear';
      if (bowT) c = buildClip(d, key, 1.5, u => mkPose({
        a: 1.45, f: 0.1, pitch: 0, la: kf(u, [[0, 0.5], [0.4, 1.4], [0.7, 1.4], [0.76, 0.6], [1, 0.5]]), lf: kf(u, [[0, 1.0], [0.4, 2.2], [0.7, 2.2], [0.76, 1.0], [1, 1.0]]), lOut: kf(u, [[0, 0.1], [0.4, -0.55], [0.7, -0.55], [0.76, 0.1], [1, 0.1]]), twist: -0.2, hy: -0.25, crouch: 0.1,
      }));
      else if (spear) c = buildClip(d, key, 0.9, u => mkPose({
        a: kf(u, [[0, 0.5], [0.35, 0.3], [0.5, 1.2], [0.65, 1.25], [1, 0.5]]), f: kf(u, [[0, 1.2], [0.35, 1.8], [0.5, 0.2], [0.65, 0.2], [1, 1.2]]), pitch: kf(u, [[0, 1.2], [0.35, 1.3], [0.5, 1.4], [1, 1.2]]),
        lean: kf(u, [[0, 0.1], [0.35, -0.05], [0.5, 0.3], [0.65, 0.3], [1, 0.1]]), la: 0.9, lf: 1.2, crouch: 0.4, twist: kf(u, [[0, 0.2], [0.4, 0.3], [0.5, -0.2], [1, 0.2]]),
      }));
      else if (tool === 'torch') c = buildClip(d, key, 1.3, u => mkPose({ // бросок факела: замах за голову, выпад вперёд на 0.5 (≈0.65 с — момент броска), возврат
        a: kf(u, [[0, 0.5], [0.38, 2.4], [0.5, 2.0], [0.6, 1.1], [0.8, 0.6], [1, 0.5]]), f: kf(u, [[0, 1.1], [0.38, 0.6], [0.5, 0.1], [0.6, 0.05], [0.8, 0.6], [1, 1.1]]),
        pitch: kf(u, [[0, 0], [0.38, -0.4], [0.5, 0.6], [0.6, 0.8], [1, 0]]), lean: kf(u, [[0, 0.05], [0.38, -0.18], [0.5, 0.3], [0.62, 0.4], [1, 0.05]]),
        la: kf(u, [[0, 0.1], [0.4, 1.3], [0.6, 0.4], [1, 0.1]]), lf: 0.4, crouch: kf(u, [[0, 0.1], [0.4, 0], [0.55, 0.4], [1, 0.1]]), twist: kf(u, [[0, 0], [0.38, -0.3], [0.55, 0.3], [1, 0]]),
      }));
      else if (tool) c = buildClip(d, key, 0.85, u => mkPose({
        a: kf(u, [[0, 0.4], [0.35, 2.2], [0.45, 2.2], [0.56, 0.5], [0.75, 0.55], [1, 0.4]]), f: kf(u, [[0, 1.1], [0.35, 0.7], [0.45, 0.7], [0.56, 0.1], [1, 1.1]]), pitch: kf(u, [[0, 0.5], [0.35, -0.5], [0.45, -0.6], [0.56, 1.3], [0.75, 1.1], [1, 0.5]]),
        lean: kf(u, [[0, 0.08], [0.4, -0.1], [0.56, 0.45], [0.8, 0.3], [1, 0.08]]), la: 0.8, lf: 1.3, crouch: kf(u, [[0, 0.2], [0.56, 0.5], [1, 0.2]]), twist: kf(u, [[0, 0], [0.4, -0.35], [0.56, 0.35], [1, 0]]),
      }));
      else c = buildClip(d, key, 0.8, u => mkPose({
        a: kf(u, [[0, 0.4], [0.3, 0.2], [0.45, 1.5], [0.6, 1.5], [1, 0.4]]), f: kf(u, [[0, 1.3], [0.3, 1.8], [0.45, 0.1], [0.6, 0.1], [1, 1.3]]), pitch: 0, lean: kf(u, [[0, 0.1], [0.3, 0.0], [0.45, 0.35], [1, 0.1]]), la: 0.8, lf: 1.4, crouch: 0.3, twist: kf(u, [[0, 0.15], [0.3, 0.3], [0.45, -0.25], [1, 0.15]]),
      }));
      break;
    }
    case 'forage': { // сбор ягод: нагибается, левой рукой несколько раз срывает с земли, выпрямляется и смотрит, что набрал (3,4 с — как в ai.ts → beginForage)
      const win = (u: number) => kf(u, [[0, 0], [0.22, 0], [0.3, 1], [0.72, 1], [0.8, 0]]);
      const pick = (u: number) => win(u) * (0.5 + 0.5 * Math.sin(Math.PI * 2 * 3 * ((u - 0.22) / 0.58) - Math.PI / 2));
      c = buildClip(d, key, 3.4, u => mkPose({
        lean: kf(u, [[0, 0.04], [0.2, 1.05], [0.82, 1.0], [1, 0.04]]), crouch: kf(u, [[0, 0], [0.2, 0.7], [0.82, 0.68], [1, 0]]),
        a: kf(u, [[0, 0.05], [0.2, -0.85], [0.82, -0.85], [1, 0.05]]) + 0.08 * S(u, 3), f: kf(u, [[0, 0.2], [0.2, 0.35], [0.82, 0.35], [1, 0.2]]), pitch: 0,
        la: kf(u, [[0, 0.05], [0.2, -0.78], [0.82, -0.78], [0.9, 0.9], [1, 0.05]]) + 0.34 * pick(u), lf: kf(u, [[0, 0.2], [0.2, 0.5], [0.82, 0.5], [0.9, 1.7], [1, 0.2]]) + 0.55 * pick(u), lOut: 0.18,
        hx: kf(u, [[0, 0], [0.2, 0.2], [0.82, 0.2], [0.92, -0.1], [1, 0]]), hy: 0.2 * win(u) * S(u, 1.5), twist: 0.14 * win(u) * S(u, 3, 0.25), roll: 0.03 * win(u) * S(u, 3),
      })); break;
    }
    case 'dance': c = buildClip(d, key, 1.6, u => mkPose({
      a: 2.2 + 0.4 * S(u, 2), f: 0.4, rOut: 0.5, la: 2.2 + 0.4 * S(u, 2, 0.5), lf: 0.4, lOut: 0.5, hipY: 0.05 * Math.abs(S(u, 2)) - 0.04, roll: 0.14 * S(u), twist: 0.3 * S(u), hy: 0.3 * S(u), crouch: 0.2 * Math.abs(S(u, 2)),
    })); break;
    default: c = clipFor(d, 'idle');
  }
  d.clips.set(key, c!); return c!;
}

/* ---------------- нативные клипы боя из GLB (Mixamo) ---------------- */
/** Корневое смещение клипа (в единицах модели): положение бёдер минус положение в первом кадре. Используется для выпадов и (опционально) отлёта. */
interface RootCurve { dt: number; x: Float32Array; z: Float32Array }
const rootCurves = new Map<string, RootCurve>();

/** Клип из GLB «на месте»: смещение бёдер по X/Z убрано (персонажем двигает симуляция), высота бёдер (Y) сохранена.
 *  Смещение сохраняется отдельно (rootCurves) — Rig может подмешивать его как выпад (rootK). */
function nativeClip(d: CharData, name: string): THREE.AnimationClip | null {
  const key = `native:${name}`;
  let c = d.clips.get(key); if (c) return c;
  const src = d.anims.find(a => a.name === name); if (!src) return null;
  const clip = src.clone(); clip.name = key;
  const hipsName = `${BONES.hips}.position`;
  const tr = clip.tracks.find(t => t.name === hipsName);
  if (tr) {
    const v = tr.values, n = tr.times.length, x0 = v[0], z0 = v[2];
    const cx = new Float32Array(n), cz = new Float32Array(n);
    for (let i = 0; i < n; i++) { cx[i] = v[i * 3] - x0; cz[i] = v[i * 3 + 2] - z0; v[i * 3] = d.hipsPos.x; v[i * 3 + 2] = d.hipsPos.z; }
    rootCurves.set(`${d.name}|${name}`, { dt: n > 1 ? (tr.times[n - 1] - tr.times[0]) / (n - 1) : 1, x: cx, z: cz });
  }
  d.clips.set(key, clip);
  return clip;
}
/** Список нативных клипов персонажа (для интерфейса и выбора анимаций) */
export function nativeClipNames(female: boolean): string[] { const d = data(female ? 'krestyan2' : 'krestyan'); return d ? d.anims.map(a => a.name) : []; }
export function hasNativeClip(female: boolean, name: string) { const d = data(female ? 'krestyan2' : 'krestyan'); return !!d && d.anims.some(a => a.name === name); }

export interface ClipOpts {
  /** окно клипа в секундах КЛИПА (по умолчанию — весь клип) */
  from?: number; to?: number;
  /** скорость воспроизведения (1 — как в файле) */
  ts?: number;
  /** время перекрёстного перехода от предыдущей анимации */
  fade?: number;
  /** true — после окончания замереть на последнем кадре (лежащее тело); false — вернуться к стойке/ходьбе */
  hold?: boolean;
  /** доля корневого смещения клипа, применяемая как выпад (0 — на месте) */
  rootK?: number;
}
interface Override { act: THREE.AnimationAction; from: number; to: number; dir: 1 | -1; hold: boolean; done: boolean; name: string; curve: RootCurve | null; rootK: number; ts: number }

/* ---------------- проигрыватель ---------------- */
export class Rig {
  mixer: THREE.AnimationMixer; cur: THREE.AnimationAction | null = null; curKey = ''; acts = new Map<string, THREE.AnimationAction>();
  /** модель на скелете (к ней применяется смещение выпада) */
  model: THREE.Object3D | null = null;
  ov: Override | null = null;
  rootOff = new THREE.Vector3();
  /** временный предмет в руке (факел / ведро): прячет основное орудие и меняет набор клипов */
  alt: string | null = null; items: { main?: THREE.Object3D; torch?: THREE.Object3D; bucket?: THREE.Object3D } = {}; flameT = Math.random() * 9;
  setAlt(a: string | null) {
    if (a === this.alt) return; this.alt = a;
    if (this.items.main) this.items.main.visible = !a;
    if (this.items.torch) this.items.torch.visible = a === 'torch';
    if (this.items.bucket) this.items.bucket.visible = a === 'bucket';
  }
  constructor(public d: CharData, root: THREE.Object3D, public tool?: string, public combat = false) { this.mixer = new THREE.AnimationMixer(root); }
  /** Освобождает то, что держит юнит вне общих кэшей: кэш миксера и костную текстуру скелета (создаётся при первой отрисовке — иначе утекает на каждого погибшего / пересобранного юнита).
   *  Геометрии и материалы общие, их не трогаем. */
  dispose() {
    this.mixer.stopAllAction();
    const m = this.model;
    if (m) { this.mixer.uncacheRoot(m); m.traverse(o => { const sk = (o as THREE.SkinnedMesh).skeleton; if (sk) sk.dispose(); }); }
    this.acts.clear(); this.cur = null;
  }
  play(key: string, ts: number) {
    let a = this.acts.get(key);
    if (!a) { a = this.mixer.clipAction(clipFor(this.d, key)); a.setLoop(THREE.LoopRepeat, Infinity); this.acts.set(key, a); }
    if (a === this.cur) { a.setEffectiveTimeScale(ts); return; }
    a.reset().setEffectiveWeight(1).setEffectiveTimeScale(ts).play();
    const idle = key.startsWith('idle') || key.startsWith('walk') || key === 'run' || key === 'stance';
    if (idle || !this.cur) a.time = Math.random() * a.getClip().duration;
    if (this.cur) this.cur.crossFadeTo(a, 0.22, false);
    this.cur = a; this.curKey = key;
  }
  /** Проиграть нативный клип один раз (удар, падение, смерть, подъём — timeScale < 0 играет клип задом наперёд).
   *  Возвращает реальную длительность в секундах. Для окна [from,to] при ts<0 играется от to к from. */
  playClip(name: string, o: ClipOpts = {}): number {
    const clip = nativeClip(this.d, name); if (!clip) return 0;
    const ts = o.ts ?? 1, from = o.from ?? 0, to = o.to ?? clip.duration;
    const key = 'ov:' + name; let a = this.acts.get(key);
    if (!a) { a = this.mixer.clipAction(clip); this.acts.set(key, a); }
    a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true;
    const dir: 1 | -1 = ts >= 0 ? 1 : -1;
    const prev = this.cur;
    a.reset(); a.enabled = true; a.paused = false; a.setEffectiveWeight(1); a.setEffectiveTimeScale(ts);
    a.time = dir > 0 ? from : to; a.play();
    if (prev && prev !== a) prev.crossFadeTo(a, o.fade ?? 0.2, false);
    this.cur = a; this.curKey = key;
    this.ov = { act: a, from, to, dir, hold: !!o.hold, done: false, name, curve: rootCurves.get(`${this.d.name}|${name}`) ?? null, rootK: o.rootK ?? 0, ts };
    return Math.abs(to - from) / Math.max(1e-3, Math.abs(ts));
  }
  /** позиция внутри клипа (сек клипа) или -1, если нативный клип не играет */
  clipTime() { return this.ov ? this.ov.act.time : -1; }
  clipName() { return this.ov ? this.ov.name : this.curKey; }
  busy() { return !!this.ov && (!this.ov.done || this.ov.hold); }
  /** сбросить удерживаемый клип и вернуться к стойке */
  release() { this.ov = null; }
  step(dt: number, mode: string, speed: number) {
    const ov = this.ov;
    if (ov) {
      const t = ov.act.time;
      if (!ov.done && (ov.dir > 0 ? t >= ov.to - 1e-3 : t <= ov.from + 1e-3)) {
        ov.done = true;
        if (ov.hold) { ov.act.paused = true; ov.act.time = ov.dir > 0 ? ov.to : ov.from; }
      }
      if (ov.done && !ov.hold) this.ov = null;
    }
    if (!this.ov) {
      const tl = this.alt ?? this.tool, t = tl ? ':' + tl : '';
      let key = this.combat && !this.alt ? 'stance' : 'idle' + t, ts = 1;
      if (mode === 'walk') {
        // фигурки стали мельче (≈ в 2.4 раза) — шаг короче, поэтому темп анимации чуть выше, чтобы ноги не «скользили»
        if (speed > 3.9) { key = 'run'; ts = Math.min(1.9, Math.max(0.9, (speed / 5.4) * 1.25)); }
        else { key = tl ? 'walk:' + tl : 'walk:none'; ts = Math.min(2.3, Math.max(0.7, (speed / 2.1) * 1.25)); if (!tl) key = 'walk'; }
      } else if (mode === 'work') key = 'work:' + (tl ?? 'none');
      else if (mode === 'attack') key = 'attack:' + (tl ?? 'none');
      else if (mode === 'forage') key = 'forage:' + (tl ?? 'none');
      else if (mode === 'dance') key = 'dance';
      if (mode === 'walk') ts *= MOVE_K; // шаг синхронно с замедленным движением
      this.play(key, ts);
    }
    this.mixer.update(dt);
    if (this.alt === 'torch') { const fl = (this.items.torch as any)?.userData.flame as THREE.Object3D | undefined; if (fl) { this.flameT += dt * 14; fl.scale.set(1 + 0.12 * Math.sin(this.flameT), 1 + 0.28 * Math.sin(this.flameT * 1.7 + 1), 1 + 0.12 * Math.cos(this.flameT)); } }
    // выпад: корневое смещение клипа (в осях модели: +Z — вперёд)
    if (this.model) {
      const o = this.ov; let tx = 0, tz = 0;
      if (o && o.curve && o.rootK > 0) {
        const c = o.curve, n = c.x.length, f = (tt: number) => Math.max(0, Math.min(n - 1, tt / c.dt)), at = (arr: Float32Array, i: number) => { const i0 = Math.floor(i), i1 = Math.min(n - 1, i0 + 1); return arr[i0] + (arr[i1] - arr[i0]) * (i - i0); };
        const i = f(o.act.time), j = f(o.dir > 0 ? o.from : o.to);
        tx = (at(c.x, i) - at(c.x, j)) * o.rootK; tz = (at(c.z, i) - at(c.z, j)) * o.rootK;
        const m = Math.hypot(tx, tz), mx = 0.8; if (m > mx) { tx *= mx / m; tz *= mx / m; }
      }
      const k = 1 - Math.exp(-14 * dt);
      this.rootOff.x += (tx - this.rootOff.x) * k; this.rootOff.z += (tz - this.rootOff.z) * k;
      this.model.position.set(this.rootOff.x, 0, this.rootOff.z);
    }
  }
}

/* ---------------- предметы: шапки, броня, плащи ---------------- */
const pmCache = new Map<string, THREE.MeshStandardMaterial>();
function pm(color: string | number, rough = 0.75, metal = 0.0, emissive?: number, ei = 0) {
  const k = `${color}|${rough}|${metal}|${emissive}|${ei}`; let m = pmCache.get(k);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, side: THREE.DoubleSide }); if (emissive !== undefined) { m.emissive = new THREE.Color(emissive); m.emissiveIntensity = ei; } pmCache.set(k, m); }
  return m;
}
const torusG = new Map<string, THREE.BufferGeometry>();
function tor(r: number, t: number, seg = 18) { const k = `${r}_${t}_${seg}`; let g = torusG.get(k); if (!g) { g = new THREE.TorusGeometry(r, t, 6, seg); torusG.set(k, g); } return g; }
const openCyl = new Map<string, THREE.BufferGeometry>();
function oCyl(rt: number, rb: number, h: number, seg = 20) { const k = `${rt}_${rb}_${h}_${seg}`; let g = openCyl.get(k); if (!g) { g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, true); openCyl.set(k, g); } return g; }

function buildHat(kind: string, hc: string, g: THREE.Group) {
  const A = (geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => add(g, geo, m, x, y, z, rx, ry, rz);
  switch (kind) {
    case 'straw': A(cylG(0.34, 0.34, 0.025, 20), pm('#d6b856', 0.95), 0, -0.07, 0); A(cylG(0.15, 0.19, 0.13, 18), pm('#d6b856', 0.95), 0, 0.0, 0); A(tor(0.17, 0.012), pm('#8a3a2a'), 0, -0.05, 0).rotation.x = Math.PI / 2; break;
    case 'fur': A(cylG(0.2, 0.215, 0.14, 18), pm('#e8e0d0', 1), 0, -0.05, 0); A(cylG(0.16, 0.19, 0.12, 18), pm(hc, 0.9), 0, 0.05, 0); A(sphG(0.05, 1), pm('#e8e0d0', 1), 0, 0.12, 0); break;
    case 'hood': A(sphG(0.2, 2), pm(hc, 0.95), 0, -0.07, -0.05).scale.set(1, 0.95, 1.0); A(coneG(0.1, 0.24, 8), pm(hc, 0.95), 0, 0.02, -0.19, -0.9, 0, 0); break;
    case 'cap': A(cylG(0.19, 0.2, 0.08, 18), pm(hc, 0.9), 0, -0.05, 0); A(sphG(0.2, 2), pm(hc, 0.9), 0, -0.02, 0).scale.set(1, 0.55, 1.05); A(boxG(0.24, 0.016, 0.1), pm(hc, 0.7), 0, -0.08, 0.2, 0.15, 0, 0); break;
    case 'helmet': A(coneG(0.2, 0.3, 14), pm('#a9b2be', 0.35, 0.7), 0, 0.07, 0); A(cylG(0.2, 0.205, 0.045, 18), pm('#6a7480', 0.4, 0.7), 0, -0.07, 0); A(boxG(0.026, 0.17, 0.02), pm('#a9b2be', 0.35, 0.7), 0, -0.17, 0.2); A(oCyl(0.19, 0.24, 0.2), pm('#8f98a4', 0.5, 0.6), 0, -0.2, -0.06); A(sphG(0.04, 1), pm('#b3302a'), 0, 0.24, 0); A(coneG(0.03, 0.14, 6), pm('#b3302a'), 0, 0.31, 0); break;
    case 'goldhelm': A(coneG(0.21, 0.34, 14), pm('#e0b04a', 0.3, 0.8), 0, 0.09, 0); A(cylG(0.21, 0.215, 0.05, 18), pm('#b88a2a', 0.35, 0.8), 0, -0.07, 0); A(boxG(0.03, 0.18, 0.02), pm('#e0b04a', 0.3, 0.8), 0, -0.17, 0.21); A(oCyl(0.2, 0.25, 0.2), pm('#c8a860', 0.45, 0.6), 0, -0.2, -0.06); A(boxG(0.02, 0.1, 0.36), pm('#e0b04a', 0.3, 0.8), 0, 0.22, 0); A(sphG(0.05, 1), pm('#b3302a'), 0, 0.3, 0); for (const s of [-1, 1]) A(coneG(0.05, 0.24, 6), pm('#e0b04a', 0.3, 0.8), s * 0.22, 0.05, 0, 0, 0, s * -1.1); break;
    case 'miner': A(sphG(0.2, 2), pm('#55555e', 0.45, 0.5), 0, -0.03, 0).scale.set(1, 0.8, 1.04); A(cylG(0.21, 0.21, 0.03, 18), pm('#3a3a42', 0.5, 0.4), 0, -0.07, 0); A(sphG(0.04, 1), pm('#ffe08a', 0.3, 0, 0xffcc44, 1), 0, 0.01, 0.2); break;
    case 'wizard': A(sphG(0.2, 2), pm('#cfd8e6', 0.9), 0, -0.03, -0.02).scale.set(1, 0.85, 1.05); A(tor(0.17, 0.018), pm('#e0b04a', 0.3, 0.8), 0, -0.06, 0).rotation.x = Math.PI / 2; A(sphG(0.03, 1), pm('#9fe3ff', 0.3, 0, 0x3aaaff, 1), 0, -0.06, 0.18); break;
    case 'merchant': A(cylG(0.18, 0.2, 0.16, 18), pm(hc, 0.9), 0, 0.01, 0); A(tor(0.2, 0.04, 16), pm('#6a1e1e', 1), 0, -0.06, 0).rotation.x = Math.PI / 2; A(cylG(0.11, 0.13, 0.06, 14), pm('#6a1e1e', 1), 0, 0.1, 0); break;
    case 'iron': A(sphG(0.2, 2), pm('#7a8490', 0.4, 0.7), 0, -0.04, 0).scale.set(1, 0.85, 1.05); A(cylG(0.2, 0.2, 0.03, 18), pm('#5a636e', 0.4, 0.7), 0, -0.08, 0); A(boxG(0.026, 0.16, 0.02), pm('#7a8490', 0.4, 0.7), 0, -0.16, 0.2); break;
  }
}

function buildArmor(g: THREE.Group, kind: 'mail') { void kind; add(g, oCyl(0.3, 0.33, 0.58, 24), pm('#8f98a4', 0.45, 0.6), 0, 0, 0).scale.set(1.05, 1, 0.82); add(g, oCyl(0.31, 0.3, 0.22, 24), pm('#a9b2be', 0.32, 0.7), 0, 0.2, 0).scale.set(1.05, 1, 0.84); add(g, tor(0.29, 0.03, 20), pm('#6a7480', 0.4, 0.7), 0, -0.27, 0).rotation.x = Math.PI / 2; }

/* ---------------- LOD2: спрайты ---------------- */
/* «Двойник» для тени вблизи рисуется ТОЛЬКО в карту теней: он лежит на слое SHADOW_LAYER, который основная камера и камера отражения воды не видят,
   а камера теней (см. Game: sun.shadow.camera.layers.enable) — видит. Раньше он рисовался невидимым материалом (colorWrite: false) в основном проходе
   и в отражении воды — впустую, но с полным скиннингом. */
const SHADOW_MASK = 1 << SHADOW_LAYER;
const SHADOW_ONLY = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
let figTex: THREE.CanvasTexture | null = null;
function figure() {
  if (figTex) return figTex;
  const cv = document.createElement('canvas'); cv.width = 32; cv.height = 64; const c = cv.getContext('2d')!;
  c.fillStyle = '#d8d0c4'; c.beginPath(); c.arc(16, 9, 6.5, 0, 7); c.fill();                      // голова
  const g = c.createLinearGradient(0, 17, 0, 62); g.addColorStop(0, '#f2f2f2'); g.addColorStop(0.5, '#cfcfcf'); g.addColorStop(0.52, '#7a7a7a'); g.addColorStop(1, '#5a5a5a');
  c.fillStyle = g; c.beginPath(); c.moveTo(7, 20); c.lineTo(25, 20); c.lineTo(23, 38); c.lineTo(22, 62); c.lineTo(17, 62); c.lineTo(16, 42); c.lineTo(15, 62); c.lineTo(10, 62); c.lineTo(9, 38); c.closePath(); c.fill(); // тело и ноги
  figTex = new THREE.CanvasTexture(cv); figTex.colorSpace = THREE.SRGBColorSpace; figTex.magFilter = THREE.LinearFilter; return figTex;
}
const spriteMats = new Map<string, { m: THREE.SpriteMaterial; base: THREE.Color }>();
function spriteMat(hex: string) {
  let e = spriteMats.get(hex);
  if (!e) { const base = new THREE.Color(hex).lerp(new THREE.Color('#8a7a5a'), 0.35); e = { m: new THREE.SpriteMaterial({ map: figure(), color: base.clone(), alphaTest: 0.45, fog: false }), base }; spriteMats.set(hex, e); }
  return e.m;
}
/** освещённость спрайтов (1 — день, 0 — ночь): они не освещаются сценой, поэтому подстраиваем цвет вручную */
export function setSpriteLight(k: number) { const f = 0.22 + 0.7 * k; for (const e of spriteMats.values()) e.m.color.copy(e.base).multiplyScalar(f); }

/* ---------------- сборка персонажа ---------------- */
export function makeRigHuman(o: HumanOpts): Parts | null {
  const d = data(o.female ? 'krestyan2' : 'krestyan'); if (!d) return null;
  const seed = o.seed ?? 0, rs = rng(seed * 31 + 11);
  const model = cloneSkinned(d.src) as THREE.Group;
  const bones = new Map<string, THREE.Object3D>();
  model.traverse(ob => { if ((ob as THREE.Bone).isBone) bones.set(ob.name, ob); });
  // нейтральная поза у клона (пальцы и т.д.)
  d.allNq.forEach((q, n) => bones.get(n)?.quaternion.copy(q));
  // перекраска
  const hexOn = (hex?: string) => hex ? new THREE.Color(hex) : null;
  const shirtC = hexOn(o.shirt);
  const hairTint = o.hair && o.hair.toLowerCase() !== '#6a4424' ? o.hair : undefined;
  const shirtTint = !o.keepClothes && shirtC && lumOf(shirtC) < 0.55 ? o.shirt : undefined;
  const pantsTint = !o.keepClothes ? o.pants : undefined;
  const mat = charMaterial(d, hairTint, shirtTint, pantsTint);
  let hi: THREE.SkinnedMesh | null = null;
  model.traverse(ob => { const m = ob as THREE.SkinnedMesh; if (m.isSkinnedMesh) { m.material = mat; m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; hi = m; } });
  // LOD1: то же тело, но ~700 треугольников, на том же скелете. Он же — «двойник» для теней вблизи (полное тело 5–6 тыс. тр. в карту теней не идёт)
  let lo: THREE.SkinnedMesh | null = null;
  const hiMesh = hi as THREE.SkinnedMesh | null;
  if (hiMesh && d.lowGeo && hiMesh.parent) {
    lo = new THREE.SkinnedMesh(d.lowGeo, mat);
    lo.position.copy(hiMesh.position); lo.quaternion.copy(hiMesh.quaternion); lo.scale.copy(hiMesh.scale);
    lo.bind(hiMesh.skeleton, hiMesh.bindMatrix);
    lo.frustumCulled = false; lo.receiveShadow = true; lo.castShadow = true; lo.visible = false; lo.layers.mask = SHADOW_MASK;
    hiMesh.parent.add(lo);
  }
  /** всё, что надето и носится (шапки, орудия, броня, щиты, плащи, колчаны, фартуки, груз) — на LOD1+ не рисуется */
  const acc: THREE.Object3D[] = [];

  const root = new THREE.Group(), body = new THREE.Group(); root.add(model);
  /** держатель на кости: в нейтральной позе его оси совпадают с осями модели, offset — в осях модели от начала кости */
  const hold = (k: K, off: V3 = [0, 0, 0]) => {
    const g = new THREE.Group(), inv = d.wq[k].clone().invert();
    g.quaternion.copy(inv); g.position.set(off[0], off[1], off[2]).applyQuaternion(inv);
    bones.get(BONES[k])!.add(g); acc.push(g); return g;
  };
  /** то же, но точка задана абсолютной координатой в нейтральной позе */
  const at = (k: K, x: number, y: number, z: number) => hold(k, [x - d.wp[k].x, y - d.wp[k].y, z - d.wp[k].z]);

  // орудие в правой руке
  let mainTool: THREE.Object3D | null = null;
  if (o.tool) { const h = o.tool === 'bow' && o.combat ? hold('lHand', [0, -0.09, 0.02]) : hold('rHand', [0, -0.09, 0.02]); const tg = new THREE.Group(); mainTool = tg; h.add(tg); buildTool(o.tool, tg); tg.scale.setScalar(1.0); tg.traverse(m => { (m as THREE.Mesh).castShadow = true; }); }
  // временные предметы в правой руке: факел (бросают в здания) и ведро (тушат огонь) — показываются по требованию (Rig.setAlt)
  const altH = hold('rHand', [0, -0.09, 0.02]), torchG = new THREE.Group(), bucketG = new THREE.Group();
  buildTool('torch', torchG); buildTool('bucket', bucketG); torchG.visible = false; bucketG.visible = false; altH.add(torchG, bucketG);
  torchG.traverse(m => { (m as THREE.Mesh).castShadow = false; });
  // шапка
  const hk = o.hatKind ?? 'none';
  if (['straw', 'fur', 'hood', 'cap', 'helmet', 'goldhelm', 'miner', 'wizard', 'merchant', 'iron'].includes(hk)) {
    const h = hold('head', [0, d.crown - 0.04, d.crownZ]); h.scale.setScalar(d.crown / 0.31); buildHat(hk, o.hat ?? '#7a5a3a', h);
  }
  // броня
  if (o.armor) {
    buildArmor(at('spine1', 0, 1.1, -0.04), 'mail');
    for (const s of [-1, 1]) { const sh = hold(s < 0 ? 'rArm' : 'lArm', [s * 0.03, 0.02, 0]); add(sh, sphG(0.15, 2), pm('#a9b2be', 0.32, 0.7), 0, 0, 0).scale.set(1.1, 0.75, 1.1); }
  }
  // щит на левом предплечье
  if (o.shield) {
    const sh = hold('lFore', [0.16, -0.13, 0.02]);
    add(sh, cylG(0.32, 0.32, 0.045, 24), pm(o.shield, 0.8), 0, 0, 0, 0, 0, Math.PI / 2);
    add(sh, tor(0.32, 0.026, 28), pm('#6a7480', 0.4, 0.7), 0.02, 0, 0, 0, Math.PI / 2, 0);
    add(sh, sphG(0.085, 2), pm('#e0b04a', 0.3, 0.8), 0.05, 0, 0).scale.set(0.5, 1, 1);
  }
  // плащ
  if (o.cloak) {
    const cg = at('spine2', 0, 1.0, -0.2);
    const geo = new THREE.PlaneGeometry(0.62, 0.95, 4, 6); geo.rotateY(Math.PI);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) { const x = pos.getX(i), y = pos.getY(i); pos.setZ(i, -(0.04 + 0.1 * ((0.475 - y) / 0.95)) + 0.07 * (x / 0.31) ** 2); }
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, pm(o.cloak, 0.95)); m.castShadow = true; cg.add(m);
    add(at('spine2', 0, 1.34, 0.08), sphG(0.035, 1), pm('#e0b04a', 0.3, 0.8));
  }
  // колчан
  if (o.quiver) {
    const q = at('spine2', 0.1, 1.15, -0.3);
    add(q, cylG(0.06, 0.05, 0.5, 10), pm('#6a4424', 0.8), 0, 0, 0, 0.2, 0, 0.12);
    for (let i = 0; i < 3; i++) add(q, cylG(0.008, 0.008, 0.24, 4), pm('#d9d0b8'), -0.02 + i * 0.03, 0.3, -0.03, 0.2, 0, 0.12);
    add(at('spine2', 0, 1.15, 0.0), boxG(0.04, 0.9, 0.012), pm('#4a3220', 0.8), 0, 0, 0.0, 0, 0, 0.55).scale.set(1, 1, 1);
  }
  // фартук
  if (o.apron) {
    const ag = at('hips', 0, 0.9, 0.2), cl = pm(o.apron, 0.9);
    add(ag, boxG(0.3, 0.42, 0.02), cl, 0, 0, 0, -0.05, 0, 0);
  }
  // груз на спине
  const carry = makeCarry(); carry.position.set(0, 0, 0); carry.scale.setScalar(1.15);
  at('spine1', 0, 1.02, -0.36).add(carry);

  const ch = o.chunky ?? 1;
  const sc = (o.scale ?? 1) * (o.female ? 0.95 : 1) * (0.97 + rs() * 0.07) * 1.03;
  root.scale.set(sc * Math.pow(ch, 0.45), sc, sc * Math.pow(ch, 0.45));
  // LOD2: плоский спрайт-«силуэт» цвета рубахи (дальше ~80 ед. фигурка — несколько пикселей; скелет не анимируется)
  const spr = new THREE.Sprite(spriteMat(o.shirt ?? '#9a8a6a')); spr.center.set(0.5, 0); spr.scale.set(0.72, 1.95, 1); spr.visible = false; root.add(spr);
  let level = -1;
  /** режим отсечения: 0 — рисуется везде; 1 — только в карту теней (сам юнит вне кадра, но его тень может падать в кадр); 2 — не рисуется вовсе */
  let cull = 0, shadowOnly = false;
  /** тень юнита: выключается, когда он вне зоны карты теней (game.ts → visuals, opt.shadowDist): в карту теней он зря отправлялся бы каждый её пересчёт */
  let shOn = true;
  const setLod = (l: number) => {
    if (l === level) return; level = l;
    if (lo) {
      hiMesh!.visible = l === 0; hiMesh!.castShadow = false;
      lo.visible = l <= 1; lo.castShadow = l <= 1 && shOn; lo.material = l === 0 ? SHADOW_ONLY : mat;
      lo.layers.mask = shadowOnly || l === 0 ? SHADOW_MASK : 1; // вблизи «двойник» только отбрасывает тень (слой карты теней), на экран не рисуется
    } else if (hiMesh) { hiMesh.visible = l <= 1; hiMesh.castShadow = l <= 1 && shOn; }
    for (const g of acc) g.visible = l === 0;
    spr.visible = l === 2;
  };
  setLod(0);
  /* Отсечение юнита по кадру. У тел на скелете frustumCulled выключен (границы анимированной сетки у three.js неточны), поэтому без этого
     каждый юнит на карте уходил на GPU в трёх проходах (тени, отражение воды, основной) — даже далеко за краем экрана. */
  const setCull = (c: number) => {
    if (c === cull) return; cull = c; root.visible = c !== 2;
    const so = c === 1;
    if (so === shadowOnly || c === 2) return;
    shadowOnly = so;
    root.traverse(o => { if ((o as THREE.Mesh).isMesh || (o as THREE.Sprite).isSprite) o.layers.mask = so ? SHADOW_MASK : 1; });
    if (lo) lo.layers.mask = so || level === 0 ? SHADOW_MASK : 1;
  };
  const setShadow = (on: boolean) => {
    if (on === shOn) return; shOn = on;
    root.traverse(ob => {
      const m = ob as THREE.Mesh; if (!m.isMesh) return;
      if (!on) { if (m.castShadow) { m.userData._cs = 1; m.castShadow = false; } }
      else if (m.userData._cs) { m.userData._cs = 0; m.castShadow = true; }
    });
    if (on) { const l = level; level = -1; setLod(l); } // уровень мог смениться, пока тень была выключена: правило «тень только на LOD0–1» применяем заново
  };
  // матрицы (см. matfreeze.ts): аксессуары на костях неподвижны относительно кости — локальные матрицы считаются один раз (пламя факела анимируется — исключено);
  // скрытые поддеревья (аксессуары на LOD1+, факел / ведро / груз, весь юнит вне кадра) при обходе сцены пропускаются
  freezeAccessories(acc, [torchG.userData.flame as THREE.Object3D | undefined]);
  for (const g of acc) skipWhenHidden(g);
  skipWhenHidden(root);
  const dummy = () => new THREE.Group();
  const rig = new Rig(d, model, o.tool, !!o.combat); rig.model = model;
  rig.items = { main: mainTool ?? undefined, torch: torchG, bucket: bucketG };
  return { root, body, head: dummy(), armL: dummy(), armR: dummy(), legL: dummy(), legR: dummy(), carry, tool: o.tool, rig, setLod, setCull, setShadow };
}

export const HAIR_PALETTE = ['#6a4424', '#6a4424', '#2a1d14', '#171210', '#8a5a2c', '#b98a3c', '#d9bb6e', '#a8441c', '#7a2e1e', '#4a3020', '#c9c4b8'];
