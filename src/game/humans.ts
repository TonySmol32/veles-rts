import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng } from './util';
import { plankTex, buildTool, makeCarry, cm, type Parts, type HumanOpts } from './models';
import { makeRigHuman, charactersReady, HAIR_PALETTE } from './rig';

/* =====================================================================
   Люди: сглаженные «органичные» формы, процедурные текстуры, волосы, бороды.
   Все примитивы каждой части тела сливаются в один меш на материал —
   деталей много, а вызовов отрисовки мало.
   ===================================================================== */
const R = rng(4242);
function ctex(size: number, draw: (c: CanvasRenderingContext2D, s: number) => void) {
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  draw(cv.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
const skinTex = ctex(64, (c, s) => {
  c.fillStyle = '#f3f3f3'; c.fillRect(0, 0, s, s);
  for (let i = 0; i < 700; i++) { const v = 205 + R() * 50; c.fillStyle = `rgba(${v},${v - 8},${v - 14},.55)`; c.fillRect(R() * s, R() * s, 1 + R() * 2, 1 + R() * 2); }
});
const clothTex = ctex(64, (c, s) => {
  c.fillStyle = '#f2f2f2'; c.fillRect(0, 0, s, s);
  for (let i = 0; i < s; i += 3) { c.fillStyle = 'rgba(0,0,0,.09)'; c.fillRect(0, i, s, 1); c.fillRect(i, 0, 1, s); }
  for (let i = 0; i < 260; i++) { const v = 190 + R() * 65; c.fillStyle = `rgba(${v},${v},${v},.5)`; c.fillRect(R() * s, R() * s, 2, 1); }
});
const embTex = ctex(64, (c, s) => {
  c.fillStyle = '#bdbdbd'; c.fillRect(0, 0, s, s);
  for (let y = 0; y < s; y += 16) for (let x = 0; x < s; x += 16) {
    c.fillStyle = '#ffffff'; c.strokeStyle = '#4a4a4a'; c.lineWidth = 1.6;
    c.beginPath(); c.moveTo(x + 8, y + 1); c.lineTo(x + 15, y + 8); c.lineTo(x + 8, y + 15); c.lineTo(x + 1, y + 8); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#3a3a3a'; c.fillRect(x + 6, y + 6, 4, 4);
  }
});
const leatherTex = ctex(64, (c, s) => {
  c.fillStyle = '#d4d4d4'; c.fillRect(0, 0, s, s);
  for (let i = 0; i < 500; i++) { const v = 150 + R() * 105; c.fillStyle = `rgba(${v},${v},${v},.6)`; c.fillRect(R() * s, R() * s, 1 + R() * 3, 1 + R() * 3); }
  c.strokeStyle = 'rgba(40,40,40,.35)'; c.lineWidth = 1;
  for (let i = 0; i < 9; i++) { c.beginPath(); const x = R() * s, y = R() * s; c.moveTo(x, y); c.lineTo(x + (R() - 0.5) * 18, y + (R() - 0.5) * 18); c.stroke(); }
});
const hairTex = ctex(64, (c, s) => {
  c.fillStyle = '#b0b0b0'; c.fillRect(0, 0, s, s);
  for (let x = 0; x < s; x += 2) { const v = 120 + R() * 135; c.fillStyle = `rgb(${v},${v},${v})`; c.fillRect(x, 0, 2, s); }
  for (let i = 0; i < 40; i++) { c.fillStyle = `rgba(255,255,255,${0.1 + R() * 0.2})`; c.fillRect(R() * s, R() * s, 1, 8 + R() * 20); }
});
const furTex = ctex(64, (c, s) => {
  c.fillStyle = '#d8d8d8'; c.fillRect(0, 0, s, s);
  for (let i = 0; i < 900; i++) { const v = 130 + R() * 125; c.strokeStyle = `rgba(${v},${v},${v},.8)`; c.lineWidth = 1; const x = R() * s, y = R() * s; c.beginPath(); c.moveTo(x, y); c.lineTo(x + (R() - 0.5) * 3, y + 3 + R() * 4); c.stroke(); }
});
const mailTex = ctex(64, (c, s) => {
  c.fillStyle = '#c8ccd2'; c.fillRect(0, 0, s, s);
  c.strokeStyle = '#4a4e56'; c.lineWidth = 1.2;
  for (let y = 0; y < s; y += 5) for (let x = (y / 5) % 2 ? 2.5 : 0; x < s; x += 5) { c.beginPath(); c.arc(x + 2.5, y + 2.5, 2.1, 0, 6.3); c.stroke(); }
});

const mm = (map: THREE.Texture | null, rough = 0.8, metal = 0.02) => new THREE.MeshStandardMaterial({ map: map ?? undefined, vertexColors: true, roughness: rough, metalness: metal });
const MAT = {
  skin: mm(skinTex, 0.6), cloth: mm(clothTex, 0.92), emb: mm(embTex, 0.85), leather: mm(leatherTex, 0.7), hair: mm(hairTex, 0.5),
  fur: mm(furTex, 1), mail: mm(mailTex, 0.4, 0.55), plate: mm(null, 0.32, 0.65), plain: mm(null, 0.5), wood: mm(plankTex, 0.85),
};
type Mat = THREE.MeshStandardMaterial;
type V3 = [number, number, number];

const colCache = new Map<string, THREE.Color>();
const col = (c: string | number) => { const k = String(c); let v = colCache.get(k); if (!v) { v = new THREE.Color(c); colCache.set(k, v); } return v; };
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();

class Part {
  items = new Map<Mat, THREE.BufferGeometry[]>();
  constructor(public target: THREE.Object3D) {}
  put(geo: THREE.BufferGeometry, mat: Mat, color: string | number, pos: V3 = [0, 0, 0], rot?: V3, sc?: V3, uv = 1) {
    if (uv !== 1) { const a = geo.attributes.uv as THREE.BufferAttribute; for (let i = 0; i < a.count; i++) a.setXY(i, a.getX(i) * uv, a.getY(i) * uv); }
    _e.set(rot?.[0] ?? 0, rot?.[1] ?? 0, rot?.[2] ?? 0);
    _m.compose(_p.set(pos[0], pos[1], pos[2]), _q.setFromEuler(_e), _s.set(sc?.[0] ?? 1, sc?.[1] ?? 1, sc?.[2] ?? 1));
    geo.applyMatrix4(_m);
    const c = col(color), n = geo.attributes.position.count, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    const l = this.items.get(mat); if (l) l.push(geo); else this.items.set(mat, [geo]);
  }
  raw(geo: THREE.BufferGeometry, mat: THREE.Material, pos: V3) {
    const m = new THREE.Mesh(geo, mat); m.position.set(...pos); this.target.add(m); return m;
  }
  finish() {
    for (const [mat, geos] of this.items) {
      const g = mergeGeometries(geos, false); if (!g) continue;
      const m = new THREE.Mesh(g, mat); m.castShadow = true; m.receiveShadow = true; this.target.add(m);
    }
    this.items.clear();
  }
}

const S = (r: number, w = 10, h = 7) => new THREE.SphereGeometry(r, w, h);
const Cy = (rt: number, rb: number, h: number, seg = 9, open = false) => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
const Bx = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const Cn = (r: number, h: number, seg = 8) => new THREE.ConeGeometry(r, h, seg);
const Tr = (r: number, t: number, seg = 14) => new THREE.TorusGeometry(r, t, 6, seg);
const Lt = (pts: number[][], seg = 14) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);
const inflate = (pts: number[][], k: number) => pts.map(([r, y]) => [r * k + (r > 0.01 ? 0.002 : 0), y]);

const MALE_TORSO = [[0.001, 0.44], [0.235, 0.44], [0.225, 0.52], [0.208, 0.62], [0.2, 0.76], [0.225, 0.92], [0.262, 1.06], [0.268, 1.14], [0.215, 1.205], [0.1, 1.235], [0.001, 1.24]];
const FEM_TORSO = [[0.001, 0.5], [0.2, 0.5], [0.215, 0.62], [0.185, 0.78], [0.185, 0.9], [0.205, 1.02], [0.205, 1.12], [0.2, 1.17], [0.15, 1.215], [0.085, 1.235], [0.001, 1.24]];
const SARAFAN = [[0.2, 1.13], [0.196, 1.07], [0.188, 0.96], [0.19, 0.84], [0.21, 0.7], [0.27, 0.5], [0.34, 0.3], [0.395, 0.12], [0.4, 0.06]];

export function makeHumanoid(o: HumanOpts): Parts {
  // основной путь — собственные модели krestyan / krestyan2 на скелете Mixamo; процедурный человечек — запасной
  if (charactersReady()) { const rg = makeRigHuman(o); if (rg) return rg; }
  const seed = o.seed ?? 0, rs = rng(seed * 31 + 11);
  const fem = !!o.female, ch = o.chunky ?? 1;
  const skinC = o.skin ?? '#e8b890', shirtC = o.shirt, pantsC = o.pants, trimC = o.trim ?? '#b3302a';
  const hairC = o.hair ?? '#6a4424';
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const bootC = ['#4a3220', '#3a2818', '#5a4026'][seed % 3];
  const hk = o.hatKind ?? 'none', hatC = o.hat ?? '#7a5a3a';
  const eyeC = ['#3a5a8a', '#4a6a3a', '#5a3a1a', '#6a8aa0'][seed % 4];

  /* ---------- ноги ---------- */
  const mkLeg = (side: number) => {
    const l = new THREE.Group(); l.position.set(side * (fem ? 0.1 : 0.12) * Math.min(ch, 1.2), 0.62, 0); body.add(l);
    const P = new Part(l), w = (fem ? 0.9 : 1) * ch;
    P.put(Cy(0.098 * w, 0.078 * w, 0.34), MAT.cloth, pantsC, [0, -0.17, 0], undefined, [1, 1, 1.05], 2);
    P.put(S(0.08 * w), MAT.cloth, pantsC, [0, -0.335, 0.005]);
    P.put(Cy(0.075 * w, 0.058 * w, 0.28), MAT.cloth, pantsC, [0, -0.46, 0]);
    for (let k = 0; k < 3; k++) P.put(Cy(0.066 * w, 0.066 * w, 0.034), MAT.cloth, '#d9d0b8', [0, -0.34 - k * 0.04, 0], [0, 0, k % 2 ? 0.14 : -0.14]);
    P.put(Cy(0.07 * w, 0.076 * w, 0.2), MAT.leather, bootC, [0, -0.52, 0]);
    P.put(Cy(0.08 * w, 0.08 * w, 0.03), MAT.leather, '#2a1c10', [0, -0.425, 0]);
    P.put(S(0.075 * w), MAT.leather, bootC, [0, -0.585, 0.05], undefined, [1, 0.65, 1.9]);
    P.put(Bx(0.1 * w, 0.045, 0.1), MAT.leather, '#2a1c10', [0, -0.6, -0.04]);
    P.finish(); return l;
  };
  const legL = mkLeg(-1), legR = mkLeg(1);

  /* ---------- торс ---------- */
  const Pb = new Part(body), cw = ch * (fem ? 0.95 : 1), cz = fem ? 0.66 : 0.64;
  const tp = fem ? FEM_TORSO : MALE_TORSO;
  Pb.put(Lt(tp), MAT.cloth, shirtC, [0, 0, 0], undefined, [cw, 1, cz], 2);
  // шея, воротник и вышивка
  Pb.put(Cy(0.062, 0.075, 0.16), MAT.skin, skinC, [0, 1.27, 0]);
  Pb.put(Tr(0.092, 0.02), MAT.emb, trimC, [0, 1.225, 0.01], [Math.PI / 2, 0, 0], [1, 1, 1.0]);
  if (!fem) Pb.put(Bx(0.05, 0.22, 0.012), MAT.emb, trimC, [0.035, 1.1, 0.172 * cz / 0.64], [0, 0, -0.08]);
  if (fem) { for (const s of [-1, 1]) Pb.put(S(0.078), MAT.cloth, shirtC, [s * 0.075 * cw, 1.03, 0.115], undefined, [1, 0.95, 0.95], 2); }
  // подол и пояс
  if (!fem) {
    Pb.put(Lt([[0.236, 0.44], [0.242, 0.442], [0.232, 0.52], [0.227, 0.52]]), MAT.emb, trimC, [0, 0, 0], undefined, [cw, 1, cz]);
    Pb.put(Lt([[0.205, 0.672], [0.218, 0.676], [0.218, 0.726], [0.205, 0.73]]), MAT.leather, '#3a2818', [0, 0, 0], undefined, [cw, 1, cz]);
    Pb.put(Bx(0.07, 0.07, 0.025), MAT.plate, '#e0b04a', [0, 0.7, 0.14 * cw + 0.045]);
    Pb.put(Bx(0.1, 0.1, 0.05), MAT.leather, '#5a3a22', [0.17 * cw, 0.62, 0.06]);
    Pb.put(Cy(0.012, 0.012, 0.18, 4), MAT.cloth, '#d9d0b8', [-0.04, 0.6, 0.15], [0.1, 0, 0.1]);
  } else {
    Pb.put(Lt([[0.19, 0.855], [0.2, 0.86], [0.2, 0.9], [0.19, 0.905]]), MAT.emb, trimC, [0, 0, 0], undefined, [cw, 1, cz]);
  }
  let skirt: THREE.Object3D | undefined;
  if (fem) {
    const sk = new THREE.Group(); sk.position.set(0, 0.62, 0); body.add(sk); skirt = sk;
    const Ps = new Part(sk);
    Ps.put(Lt(SARAFAN, 16), MAT.cloth, pantsC, [0, -0.62, 0], undefined, [1.0, 1, 0.86], 2);
    Ps.put(Lt([[0.401, 0.06], [0.409, 0.062], [0.396, 0.17], [0.389, 0.17]], 16), MAT.emb, trimC, [0, -0.62, 0], undefined, [1.0, 1, 0.86]);
    Ps.put(Lt([[0.286, 0.5], [0.292, 0.502], [0.281, 0.55], [0.276, 0.55]], 16), MAT.emb, '#e8d9b8', [0, -0.62, 0], undefined, [1.0, 1, 0.86]);
    for (const s of [-1, 1]) Ps.put(Bx(0.05, 0.2, 0.014), MAT.cloth, pantsC, [s * 0.1, 0.5, 0.1], [0, 0, s * 0.2]);
    if (o.apron) {
      Ps.put(Bx(0.36, 0.5, 0.02), MAT.cloth, o.apron, [0, -0.62 + 0.55, 0.25], [-0.2, 0, 0]);
      Ps.put(Bx(0.2, 0.2, 0.02), MAT.cloth, o.apron, [0, 0.38, 0.14]);
    }
    Ps.finish();
  } else if (o.apron) {
    Pb.put(Bx(0.36, 0.56, 0.025), MAT.leather, o.apron, [0, 0.82, 0.145], [-0.02, 0, 0]);
    Pb.put(Bx(0.2, 0.22, 0.025), MAT.leather, o.apron, [0, 1.1, 0.17]);
    Pb.put(Bx(0.1, 0.1, 0.03), MAT.leather, '#3a2818', [0.08, 0.7, 0.16]);
    for (const s of [-1, 1]) Pb.put(Bx(0.025, 0.28, 0.012), MAT.leather, '#3a2818', [s * 0.12, 1.2, 0.01], [0, 0, s * -0.1]);
  }
  // доспех
  if (o.armor) {
    Pb.put(Lt(inflate(tp, 1.035)), MAT.mail, '#8f98a4', [0, 0, 0], undefined, [cw, 1, cz], 2);
    Pb.put(Lt([[0.232, 0.78], [0.248, 0.92], [0.276, 1.06], [0.282, 1.14], [0.262, 1.18]]), MAT.plate, '#a9b2be', [0, 0, 0], undefined, [cw, 1, cz]);
    Pb.put(Lt([[0.226, 0.7], [0.234, 0.7], [0.236, 0.8], [0.228, 0.8]]), MAT.plate, '#6a7480', [0, 0, 0], undefined, [cw, 1, cz]);
    Pb.put(Tr(0.1, 0.03, 12), MAT.mail, '#8f98a4', [0, 1.24, 0], [Math.PI / 2, 0, 0]);
    Pb.put(S(0.045), MAT.plate, '#e0b04a', [0, 1.02, 0.17 * cz / 0.64 + 0.01]);
  }
  if (hk === 'fur' || o.cloak) Pb.put(Tr(0.14, 0.055, 12), MAT.fur, hk === 'fur' ? '#e8e0d0' : '#8a6a44', [0, 1.215, -0.005], [Math.PI / 2, 0, 0], [1, 1.1, 1]);
  if (o.cloak) {
    const g = new THREE.PlaneGeometry(0.56, 0.95, 4, 6); g.rotateY(Math.PI);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) { const x = pos.getX(i), y = pos.getY(i); pos.setZ(i, -(0.17 + 0.12 * ((0.475 - y) / 0.95)) + 0.07 * (x / 0.28) ** 2); }
    g.computeVertexNormals();
    Pb.put(g, MAT.cloth, o.cloak, [0, 0.78, -0.01], undefined, undefined, 2);
    Pb.put(S(0.035), MAT.plate, '#e0b04a', [0, 1.2, 0.14]);
  }
  if (o.quiver) {
    Pb.put(Cy(0.06, 0.05, 0.5), MAT.leather, '#6a4424', [0.1, 1.0, -0.21], [0.2, 0, 0.1]);
    for (let i = 0; i < 3; i++) { Pb.put(Cy(0.008, 0.008, 0.22, 4), MAT.cloth, '#d9d0b8', [0.07 + i * 0.03, 1.33, -0.26], [0.2, 0, 0]); Pb.put(Bx(0.03, 0.05, 0.01), MAT.cloth, '#c23a2a', [0.07 + i * 0.03, 1.42, -0.28]); }
    Pb.put(Bx(0.04, 0.72, 0.014), MAT.leather, '#4a3220', [0, 0.98, 0.0], [0, 0, 0.62], [1, 1, 1.0]);
  }
  Pb.finish();

  /* ---------- голова ---------- */
  const head = new THREE.Group(); head.position.set(0, 1.5, 0); body.add(head);
  const H = new Part(head), Rk = 0.16;
  H.put(S(Rk, 12, 9), MAT.skin, skinC, [0, 0.01, 0], undefined, [1, 1.15, 1.08], 2);
  H.put(S(0.13, 10, 7), MAT.skin, skinC, [0, -0.09, 0.03], undefined, [fem ? 0.9 : 1, 0.85, 0.95], 2);
  H.put(S(0.045), MAT.skin, skinC, [0, -0.15, 0.1]);
  H.put(S(0.034), MAT.skin, skinC, [0, -0.02, 0.172], undefined, [0.8, 1.4, 1.3]);
  H.put(S(0.025), MAT.skin, skinC, [0, -0.045, 0.19]);
  for (const s of [-1, 1]) {
    H.put(S(0.035), MAT.skin, skinC, [s * 0.165, -0.005, -0.005], undefined, [0.45, 1.1, 0.8]);
    H.put(S(0.03, 8, 6), MAT.plain, '#fbf6ec', [s * 0.062, 0.03, 0.148], undefined, [1, 0.75, 0.5]);
    H.put(S(0.017, 8, 6), MAT.plain, eyeC, [s * 0.062, 0.03, 0.158], undefined, [1, 1, 0.6]);
    H.put(S(0.008, 6, 5), MAT.plain, '#0a0a0a', [s * 0.062, 0.03, 0.162]);
    H.put(Bx(fem ? 0.06 : 0.075, fem ? 0.011 : 0.017, 0.02), MAT.hair, fem ? '#3a2a1a' : hairC, [s * 0.062, 0.077, 0.157], [0, 0, s * 0.14]);
    if (fem) H.put(S(0.026), MAT.skin, '#e89a8a', [s * 0.1, -0.05, 0.12], undefined, [1, 0.8, 0.5]);
  }
  H.put(Bx(fem ? 0.056 : 0.06, fem ? 0.017 : 0.011, 0.014), MAT.plain, fem ? '#b4504a' : '#7a3a30', [0, -0.095, 0.158]);

  /* ---------- волосы ---------- */
  const noHair = hk === 'helmet' || hk === 'goldhelm';
  if (!noHair) {
    H.put(S(0.172, 10, 8), MAT.hair, hairC, [0, 0.05, -0.03], undefined, [1.04, 0.98, 1.08], 3);
    for (let i = 0; i < 4; i++) H.put(S(0.05), MAT.hair, hairC, [-0.075 + i * 0.05, 0.125, 0.105], undefined, [1, 0.6, 0.8]);
    if (!fem) {
      for (const s of [-1, 1]) H.put(Bx(0.03, 0.1, 0.045), MAT.hair, hairC, [s * 0.15, -0.02, 0.06]);
      if (rs() < 0.55) H.put(S(0.14), MAT.hair, hairC, [0, -0.05, -0.1], undefined, [1.05, 1, 0.8], 3);
    }
  }
  if (fem) {
    const style = seed % 3;
    if (style === 0) { // распущенные
      H.put(Cy(0.15, 0.1, 0.62, 10), MAT.hair, hairC, [0, -0.3, -0.115], [0.08, 0, 0], undefined, 3);
      H.put(S(0.1), MAT.hair, hairC, [0, -0.6, -0.14], undefined, [1, 0.7, 0.8], 3);
      for (const s of [-1, 1]) H.put(Cy(0.045, 0.03, 0.4), MAT.hair, hairC, [s * 0.16, -0.2, 0.075], [0, 0, s * -0.06], undefined, 3);
    } else if (style === 1) { // две косы вперёд
      H.put(Cy(0.15, 0.1, 0.3, 10), MAT.hair, hairC, [0, -0.12, -0.1], [0.08, 0, 0], undefined, 3);
      for (const s of [-1, 1]) {
        for (let i = 0; i < 8; i++) H.put(S(0.044 - i * 0.002, 7, 5), MAT.hair, hairC, [s * (0.15 - i * 0.002), -0.15 - i * 0.065, 0.1 + (i > 3 ? 0.012 : 0)], undefined, [1, 0.9, 1], 2);
        H.put(S(0.03, 6, 5), MAT.emb, trimC, [s * 0.14, -0.15 - 8 * 0.065, 0.11]);
        H.put(Cn(0.025, 0.1, 5), MAT.cloth, trimC, [s * 0.14, -0.7, 0.11], [Math.PI, 0, 0]);
      }
    } else { // одна толстая коса за спиной
      H.put(Cy(0.15, 0.08, 0.32, 10), MAT.hair, hairC, [0, -0.13, -0.12], [0.08, 0, 0], undefined, 3);
      for (let i = 0; i < 10; i++) H.put(S(0.054 - i * 0.0025, 7, 5), MAT.hair, hairC, [Math.sin(i * 1.6) * 0.012, -0.2 - i * 0.065, -0.19], undefined, [1, 0.9, 1], 2);
      H.put(S(0.035, 6, 5), MAT.emb, trimC, [0, -0.2 - 10 * 0.065, -0.19]);
    }
  }
  /* ---------- борода ---------- */
  if (o.beard && !fem) {
    const bc = o.beard, st = rs();
    H.put(S(0.14, 10, 8), MAT.hair, bc, [0, -0.1, 0.045], undefined, [1.08, 0.85, 1.0], 3);
    for (const s of [-1, 1]) H.put(S(0.04, 8, 6), MAT.hair, bc, [s * 0.042, -0.068, 0.17], [0, 0, s * -0.25], [1.9, 0.7, 0.8], 2);
    if (st < 0.4) H.put(S(0.07), MAT.hair, bc, [0, -0.17, 0.12], undefined, [1, 1.25, 0.9], 3);
    else {
      H.put(Cn(0.115, 0.38, 9), MAT.hair, bc, [0, -0.36, 0.14], [Math.PI + 0.08, 0, 0], undefined, 3);
      if (st > 0.8) for (let i = 0; i < 3; i++) H.put(S(0.05 - i * 0.008, 7, 5), MAT.hair, bc, [0, -0.5 - i * 0.06, 0.15], undefined, [1, 1.1, 1], 2);
    }
  }

  /* ---------- головные уборы ---------- */
  const hc = hatC;
  switch (hk) {
    case 'band': H.put(Tr(0.152, 0.016, 16), MAT.emb, trimC, [0, 0.085, 0], [Math.PI / 2, 0, 0], [1, 1.05, 1]); break;
    case 'kerchief':
      H.put(S(0.185, 10, 8), MAT.cloth, '#f2ecdc', [0, 0.045, -0.035], undefined, [1.02, 0.95, 1.08], 2);
      H.put(Tr(0.152, 0.014, 16), MAT.emb, trimC, [0, 0.092, 0], [Math.PI / 2, 0, 0], [1, 1.05, 1]);
      H.put(S(0.045), MAT.cloth, '#f2ecdc', [0, 0.0, -0.2]);
      for (const s of [-1, 1]) H.put(Cn(0.04, 0.16, 5), MAT.cloth, '#f2ecdc', [s * 0.03, -0.08, -0.2], [Math.PI, 0, s * 0.2]);
      break;
    case 'fur':
      H.put(Cy(0.172, 0.19, 0.12, 12), MAT.fur, '#e8e0d0', [0, 0.14, 0]);
      H.put(Cy(0.14, 0.17, 0.14, 12), MAT.cloth, hc, [0, 0.26, 0]); H.put(S(0.045), MAT.fur, '#e8e0d0', [0, 0.34, 0]);
      break;
    case 'hood':
      H.put(S(0.19, 10, 8), MAT.cloth, hc, [0, 0.04, -0.075], undefined, [1.02, 1, 1.0], 2);
      H.put(Cn(0.1, 0.22, 6), MAT.cloth, hc, [0, 0.2, -0.17], [-0.9, 0, 0], undefined, 2);
      H.put(Cy(0.17, 0.22, 0.12, 10), MAT.cloth, hc, [0, -0.17, -0.02], undefined, [1, 1, 0.9], 2);
      break;
    case 'straw':
      H.put(Cy(0.34, 0.34, 0.025, 14), MAT.cloth, '#d6b856', [0, 0.12, 0], undefined, undefined, 3);
      H.put(Cy(0.14, 0.17, 0.12, 12), MAT.cloth, '#d6b856', [0, 0.19, 0], undefined, undefined, 3);
      H.put(Tr(0.15, 0.012, 14), MAT.cloth, '#8a3a2a', [0, 0.14, 0], [Math.PI / 2, 0, 0]);
      break;
    case 'cap':
      H.put(Cy(0.17, 0.18, 0.09, 12), MAT.cloth, hc, [0, 0.13, 0], undefined, undefined, 2); H.put(S(0.17, 10, 6), MAT.cloth, hc, [0, 0.15, -0.01], undefined, [1, 0.5, 1.05], 2);
      H.put(Bx(0.2, 0.014, 0.09), MAT.leather, hc, [0, 0.09, 0.17], [0.1, 0, 0]);
      break;
    case 'helmet':
      H.put(Cn(0.19, 0.3, 10), MAT.plate, '#a9b2be', [0, 0.24, 0]); H.put(Cy(0.185, 0.19, 0.04, 12), MAT.plate, '#6a7480', [0, 0.09, 0]);
      H.put(Bx(0.025, 0.16, 0.02), MAT.plate, '#a9b2be', [0, 0.01, 0.18]);
      H.put(Cy(0.17, 0.2, 0.2, 10, true), MAT.mail, '#8f98a4', [0, -0.06, -0.07], undefined, undefined, 2);
      H.put(S(0.04), MAT.plain, '#b3302a', [0, 0.4, 0]); H.put(Cn(0.03, 0.14, 5), MAT.cloth, '#b3302a', [0, 0.47, 0]);
      break;
    case 'goldhelm':
      H.put(Cn(0.2, 0.34, 10), MAT.plate, '#e0b04a', [0, 0.26, 0]); H.put(Cy(0.195, 0.2, 0.05, 12), MAT.plate, '#b88a2a', [0, 0.09, 0]);
      H.put(Bx(0.03, 0.18, 0.02), MAT.plate, '#e0b04a', [0, 0.0, 0.19]);
      H.put(Cy(0.17, 0.2, 0.2, 10, true), MAT.mail, '#c8a860', [0, -0.06, -0.07], undefined, undefined, 2);
      H.put(Bx(0.02, 0.1, 0.34), MAT.plate, '#e0b04a', [0, 0.38, 0]); H.put(S(0.05), MAT.plain, '#b3302a', [0, 0.46, 0]);
      for (const s of [-1, 1]) H.put(Cn(0.05, 0.22, 4), MAT.plate, '#e0b04a', [s * 0.2, 0.2, 0], [0, 0, s * -1.1]);
      break;
    case 'miner':
      H.put(S(0.18, 10, 7), MAT.plate, '#55555e', [0, 0.05, -0.01], undefined, [1, 0.8, 1.04]); H.put(Cy(0.19, 0.19, 0.03, 12), MAT.plate, '#3a3a42', [0, 0.065, 0]);
      H.raw(S(0.035, 8, 6), cm(0xffe08a, 0.3, 0xffcc44, 1), [0, 0.12, 0.17]);
      break;
    case 'wizard':
      H.put(S(0.185, 10, 8), MAT.cloth, '#cfd8e6', [0, 0.05, -0.04], undefined, [1, 0.9, 1.06], 2); H.put(Tr(0.15, 0.016, 14), MAT.plate, '#e0b04a', [0, 0.1, 0], [Math.PI / 2, 0, 0]);
      H.raw(S(0.025, 8, 6), cm(0x9fe3ff, 0.3, 0x3aaaff, 1), [0, 0.1, 0.16]);
      break;
    case 'merchant':
      H.put(Cy(0.17, 0.19, 0.14, 12), MAT.cloth, hc, [0, 0.17, 0], undefined, undefined, 2); H.put(Tr(0.185, 0.035, 12), MAT.fur, '#6a1e1e', [0, 0.1, 0], [Math.PI / 2, 0, 0]);
      H.put(Cy(0.1, 0.12, 0.05, 10), MAT.fur, '#6a1e1e', [0, 0.26, 0]);
      break;
    case 'iron':
      H.put(S(0.18, 10, 7), MAT.plate, '#7a8490', [0, 0.06, -0.01], undefined, [1, 0.82, 1.05]); H.put(Cy(0.185, 0.185, 0.03, 12), MAT.plate, '#5a636e', [0, 0.065, 0]);
      H.put(Bx(0.025, 0.15, 0.02), MAT.plate, '#7a8490', [0, 0.01, 0.18]);
      break;
  }
  H.finish();

  /* ---------- руки ---------- */
  const mkArm = (side: number, right: boolean) => {
    const a = new THREE.Group(); a.position.set(side * ((fem ? 0.245 : 0.283) * ch + 0.012), 1.16, 0); body.add(a);
    const P = new Part(a), t = (fem ? 0.86 : 1) * ch;
    const slM = o.armor ? MAT.mail : MAT.cloth, slC = o.armor ? '#8f98a4' : shirtC;
    P.put(S(0.092 * t), MAT.cloth, shirtC, [0, -0.01, 0], undefined, [1, 1.05, 1], 2);
    P.put(Cy(0.078 * t, 0.062 * t, 0.3), slM, slC, [0, -0.16, 0], undefined, undefined, 2);
    P.put(S(0.062 * t), slM, slC, [0, -0.31, 0]);
    P.put(Cy(0.062 * t, 0.046 * t, 0.24), MAT.cloth, shirtC, [0, -0.41, 0], undefined, undefined, 2);
    P.put(Cy(0.05 * t, 0.05 * t, 0.045), MAT.emb, trimC, [0, -0.5, 0]);
    P.put(S(0.052), MAT.skin, skinC, [0, -0.565, 0], undefined, [0.95, 1.2, 0.8]);
    P.put(S(0.02), MAT.skin, skinC, [-side * 0.04, -0.55, 0.025]);
    if (o.armor) P.put(S(0.115 * t), MAT.plate, '#a9b2be', [0, 0.0, 0], undefined, [1.05, 0.75, 1.05]);
    if (o.cloak && !o.armor) P.put(S(0.1 * t), MAT.cloth, o.cloak, [0, 0.02, -0.01], undefined, [1.05, 0.85, 1.05], 2);
    P.finish();
    if (right) { const hand = new THREE.Group(); hand.position.set(0, -0.56, 0.02); a.add(hand); if (o.tool) buildTool(o.tool, hand); }
    return a;
  };
  const armL = mkArm(-1, false), armR = mkArm(1, true);
  if (o.shield) {
    const s = new THREE.Group(); s.position.set(-0.1, -0.38, 0.1); armL.add(s);
    const Q = new Part(s), Z = Math.PI / 2;
    Q.put(Cy(0.34, 0.34, 0.05, 20), MAT.wood, o.shield, [0, 0, 0], [0, 0, Z], undefined, 2);
    Q.put(Tr(0.34, 0.026, 24), MAT.plate, '#6a7480', [-0.02, 0, 0], [0, Z, 0]);
    Q.put(S(0.085, 10, 7), MAT.plate, '#e0b04a', [-0.05, 0, 0], undefined, [0.5, 1, 1]);
    Q.put(Bx(0.02, 0.62, 0.045), MAT.emb, '#e0b04a', [-0.03, 0, 0]); Q.put(Bx(0.02, 0.045, 0.62), MAT.emb, '#e0b04a', [-0.03, 0, 0]);
    Q.finish();
  }
  const carry = makeCarry(); body.add(carry);
  root.scale.setScalar((o.scale ?? 1) * (fem ? 0.94 : 1) * (0.97 + rs() * 0.07));
  return { root, body, head, armL, armR, legL, legR, carry, tool: o.tool, skirt };
}

/* ---------- профессии и воины ---------- */
export function makeVillagerModel(prof: string, seed: number, female = false): Parts {
  const skin = ['#e8b890', '#dba67a', '#efc7a0'][seed % 3];
  const hair = HAIR_PALETTE[(seed + (female ? 5 : 0)) % HAIR_PALETTE.length];
  const base: HumanOpts = { shirt: '#ece4d0', pants: '#4a6a9a', skin, hair, hatKind: 'band', beard: seed % 3 !== 1 ? hair : undefined, seed };
  const fem = (o: HumanOpts): HumanOpts => {
    if (!female) return o;
    const r: HumanOpts = { ...o, female: true, beard: undefined, shirt: o.shirt === '#ece4d0' ? '#f2ecdc' : o.shirt, pants: o.pants === '#4a6a9a' || o.pants === '#6a4a30' ? ['#8a3a2c', '#9a4a30', '#3a5a8a', '#6a3a6a'][seed % 4] : o.pants };
    if (r.hatKind === 'band' || (r.hatKind === 'straw' && prof === 'farmer')) r.hatKind = seed % 2 ? 'kerchief' : 'band';
    return r;
  };
  switch (prof) {
    case 'free': return makeHumanoid(fem(female ? { ...base, tool: 'basket', keepClothes: true } : { ...base, pants: '#6a4a30', tool: undefined, keepClothes: true }));
    case 'farmer': return makeHumanoid(fem(female ? { ...base, pants: '#9a4a30', tool: 'scythe', apron: '#e8dcc0' } : { ...base, shirt: '#e9dcb0', pants: '#6a4a30', hatKind: 'straw', tool: 'fork' }));
    case 'lumberjack': return makeHumanoid(fem({ ...base, hatKind: 'fur', hat: '#7a5a3a', tool: 'axe', beard: '#7a4a24', chunky: 1.12, shirt: '#d9c9a8', trim: '#3a5a8a' }));
    case 'hunter': return makeHumanoid(fem({ ...base, shirt: '#6a7a4a', pants: '#4a3a28', hatKind: 'hood', hat: '#4a5a34', tool: 'bow', quiver: true, cloak: '#5a4630', beard: seed % 2 ? hair : undefined, trim: '#d9d0b8' }));
    case 'fisher': return makeHumanoid(fem({ ...base, shirt: '#7aa3b8', pants: '#3a4a5a', hatKind: 'straw', tool: 'rod' }));
    case 'mason': return makeHumanoid(fem({ ...base, shirt: '#b8b8c0', pants: '#5a5a62', hatKind: 'cap', hat: '#8a8a92', tool: 'hammer', apron: '#6a5a4a', chunky: 1.1 }));
    case 'miner': return makeHumanoid(fem({ ...base, shirt: '#8d7a6a', pants: '#3a3a42', hatKind: 'miner', tool: 'pick', chunky: 1.08 }));
    case 'craftsman': return makeHumanoid(fem({ ...base, shirt: '#d8b88a', pants: '#5a3a24', hatKind: 'cap', hat: '#6a4a2a', tool: 'hammer', apron: '#5a3a24', beard: hair }));
    case 'trader': return makeHumanoid(fem({ ...base, shirt: '#a64a4a', pants: '#3a2a4a', hatKind: 'merchant', tool: 'sack', trim: '#e0b04a', beard: hair }));
    case 'sentry': return makeHumanoid(fem({ ...base, shirt: '#7d8a62', pants: '#4a3a28', hatKind: 'iron', tool: 'bow', quiver: true, cloak: '#6a5a44', trim: '#d9d0b8' }));
    case 'volkhv': return makeHumanoid(fem({ ...base, shirt: '#e8e8f0', pants: '#cfd8e6', hatKind: 'wizard', tool: 'staff', beard: '#e8e8e8', hair: '#e0e0e6', cloak: '#6a7a9a', trim: '#4aa0c8' }));
  }
  return makeHumanoid(fem(base));
}

function soldierBase(kind: string): HumanOpts {
  switch (kind) {
    case 'militia': return { shirt: '#c9b38a', pants: '#6a4a30', hatKind: 'iron', tool: 'fork', shield: '#8a5a30', beard: '#6a4424' };
    case 'spearman': return { shirt: '#a8402e', pants: '#4a3a2a', hatKind: 'helmet', tool: 'spear', shield: '#b3302a', armor: true, beard: '#4a3424' };
    case 'swordsman': return { shirt: '#8a929c', pants: '#3a3a44', hatKind: 'helmet', tool: 'sword', shield: '#b3302a', armor: true, cloak: '#7a2a2a', beard: '#7a4a24', chunky: 1.08 };
    case 'archer': return { shirt: '#5a7a46', pants: '#4a3a28', hatKind: 'hood', hat: '#3f5a34', tool: 'bow', quiver: true, cloak: '#3f5a34', beard: '#5a3a1a' };
    case 'bogatyr': return { shirt: '#c8a040', pants: '#6a2a2a', hatKind: 'goldhelm', tool: 'bigsword', shield: '#e0b04a', armor: true, cloak: '#a8302a', beard: '#b0602a', chunky: 1.3, scale: 1.25 };
    case 'druzhinnik': return { shirt: '#8a929c', pants: '#3a3a44', hatKind: 'helmet', tool: 'sword', shield: '#2a5aa0', armor: true, cloak: '#2a5aa0', beard: '#5a3a1a', chunky: 1.1, scale: 1.08 };
    case 'bandit': return { shirt: '#5a3a3a', pants: '#2a2a2a', hatKind: 'hood', hat: '#3a2a2a', tool: 'axe', skin: '#c8987a', trim: '#2a2a2a', beard: '#2a1a0a' };
    case 'banditarcher': return { shirt: '#4a4a3a', pants: '#2a2a2a', hatKind: 'hood', hat: '#2f2a22', tool: 'bow', quiver: true, skin: '#c8987a', trim: '#2a2a2a' };
    case 'ataman': return { shirt: '#7a2a2a', pants: '#2a2a2a', hatKind: 'fur', hat: '#2a2a2a', tool: 'bigsword', armor: true, cloak: '#2a2020', beard: '#2a1a0a', chunky: 1.25, scale: 1.2, trim: '#d0a030' };
  }
  return { shirt: '#cccccc', pants: '#555555' };
}
const BANDIT_SHIRTS: [string, string?][] = [['#3a2415'], ['#241216', '#7a1418'], ['#4a2c18'], ['#2b0d10', '#9a1c1c'], ['#1a0c0e', '#a82020'], ['#33200f']];
export function makeSoldierModel(kind: string, female = false, seed = 0): Parts {
  const p = soldierBase(kind);
  if (kind === 'bandit' || kind === 'banditarcher' || kind === 'ataman') { // рубахи разбойников: тёмно-коричневые и чёрно-красные
    const sh = kind === 'ataman' ? BANDIT_SHIRTS[4] : BANDIT_SHIRTS[seed % BANDIT_SHIRTS.length];
    p.shirt = sh[0]; if (sh[1]) p.trim = sh[1];
  }
  const skin = p.skin ?? ['#e8b890', '#dba67a', '#efc7a0'][seed % 3];
  const hair = HAIR_PALETTE[(seed * 3 + 1) % HAIR_PALETTE.length];
  const o: HumanOpts = { ...p, seed, skin, hair, combat: true }; // солдаты (и разбойники) стоят в боевой стойке
  return makeHumanoid(female ? { ...o, female: true, beard: undefined, chunky: Math.min(o.chunky ?? 1, 1.1) } : o);
}
