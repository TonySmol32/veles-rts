/* =====================================================================
   ОФЛАЙН-СБОРКА ДЕРЕВЬЕВ  (node tools/build-trees.mjs)

   Берёт исходные GLB (tools/tree-src: ель, берёза, дуб — с тремя текстурами 512×512
   и ~2 тыс. треугольников каждая) и делает из них лёгкие деревья БЕЗ ТЕКСТУР:
     1. делит модель на крону и ствол (по цвету исходной текстуры — только здесь, на этапе сборки);
     2. выкидывает «мусор» у корней (камешки и пучки травы, запечённые в модель);
     3. заново раскрашивает вершины своей палитрой (градиент «тёмный низ → светлая макушка»,
        пятна света, затенение внутри кроны — как рисованные кроны в Northgard);
     4. строит 3 уровня детализации (LOD0 / LOD1 / LOD2) упрощением сетки (meshoptimizer).
   Результат — src/assets/models/{elka,bereza,dub}.glb: меши foliage0..2 и trunk0..2,
   атрибуты POSITION / NORMAL / COLOR_0, один материал без текстур. Высота дерева = 1.
   Зависимости (не входят в игру): @gltf-transform/core, @gltf-transform/extensions, meshoptimizer, sharp.
   ===================================================================== */
import { NodeIO, Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(here, 'tree-src'), OUT = path.join(here, '..', 'src', 'assets', 'models');
await MeshoptDecoder.ready; await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

/* ---------- палитра (sRGB hex) ---------- */
const lin = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const hex = h => [(h >> 16) & 255, (h >> 8) & 255, h & 255].map(v => lin(v / 255));
const PAL = {
  // крона: от тени у основания к освещённой макушке
  elka: { fol: [0x15301f, 0x23542d, 0x387a3b, 0x58994a, 0x82b261], trunk: 0x4a3626, blot: 0.12 },
  bereza: { fol: [0x2c5a18, 0x47801f, 0x669f2f, 0x88b942, 0xa4ca5c], trunk: 0xe9e4d4, blot: 0.17 },
  dub: { fol: [0x214a16, 0x376f20, 0x57922c, 0x7fb23d, 0x9cc455], trunk: 0x5b4029, blot: 0.15 },
};
/* бюджет треугольников по уровням: [крона, ствол] */
const BUDGET = [[900, 220], [250, 56], [64, 12]];

/* ---------- шум ---------- */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function h3(x, y, z) { let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 1442695041); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function vn3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const L = (a, b, t) => a + (b - a) * t;
  return L(L(L(h3(ix, iy, iz), h3(ix + 1, iy, iz), u), L(h3(ix, iy + 1, iz), h3(ix + 1, iy + 1, iz), u), v),
    L(L(h3(ix, iy, iz + 1), h3(ix + 1, iy, iz + 1), u), L(h3(ix, iy + 1, iz + 1), h3(ix + 1, iy + 1, iz + 1), u), v), w);
}

/* ---------- классификация по цвету исходной текстуры (только при сборке) ---------- */
const isLeaf = c => c[1] > c[0] * 1.06 && c[1] > c[2] * 1.3 && c[1] > 28;
function makeSampler(rgb, S) {
  return (u, v, flip) => {
    u -= Math.floor(u); v -= Math.floor(v); if (flip) v = 1 - v;
    const x = Math.min(S - 1, Math.floor(u * S)), y = Math.min(S - 1, Math.floor(v * S)), i = (y * S + x) * 3;
    return [rgb[i], rgb[i + 1], rgb[i + 2]];
  };
}

/* ---------- сетка: сварка вершин, упрощение, сжатие ---------- */
function weld(tris, pos, nor) {
  const map = new Map(), P = [], N = [], idx = [];
  for (const t of tris) for (let j = 0; j < 3; j++) {
    const i = t[j], x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    const key = `${Math.round(x * 3000)},${Math.round(y * 3000)},${Math.round(z * 3000)}`;
    let k = map.get(key);
    if (k === undefined) { k = P.length / 3; map.set(key, k); P.push(x, y, z); N.push(0, 0, 0); }
    N[k * 3] += nor[i * 3]; N[k * 3 + 1] += nor[i * 3 + 1]; N[k * 3 + 2] += nor[i * 3 + 2];
    idx.push(k);
  }
  for (let k = 0; k < N.length / 3; k++) { const l = Math.hypot(N[k * 3], N[k * 3 + 1], N[k * 3 + 2]) || 1; N[k * 3] /= l; N[k * 3 + 1] /= l; N[k * 3 + 2] /= l; }
  // убираем вырожденные треугольники
  const clean = [];
  for (let q = 0; q < idx.length; q += 3) if (idx[q] !== idx[q + 1] && idx[q + 1] !== idx[q + 2] && idx[q] !== idx[q + 2]) clean.push(idx[q], idx[q + 1], idx[q + 2]);
  return { pos: new Float32Array(P), nor: new Float32Array(N), idx: new Uint32Array(clean) };
}
function compact(m, idx) {
  const remap = new Map(), P = [], N = [], I = [];
  for (const i of idx) {
    let k = remap.get(i);
    if (k === undefined) { k = P.length / 3; remap.set(i, k); P.push(m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]); N.push(m.nor[i * 3], m.nor[i * 3 + 1], m.nor[i * 3 + 2]); }
    I.push(k);
  }
  return { pos: new Float32Array(P), nor: new Float32Array(N), idx: new Uint32Array(I) };
}
function reduce(m, target) {
  if (m.idx.length / 3 <= target) return m;
  let [dst] = MeshoptSimplifier.simplify(m.idx, m.pos, 3, target * 3, 0.25, ['Permissive']);
  if (dst.length / 3 > target * 1.3) [dst] = MeshoptSimplifier.simplifySloppy(dst, m.pos, 3, null, target * 3, 0.5);
  return compact(m, dst);
}

/* ---------- прокси-кроны для дальнего LOD2: простые правильные формы вместо «рваного» упрощения ---------- */
function ellipsoidAt(cx, cy, cz, rx, ry, rz, seg = 7, rings = 4) {
  const P = [], N = [], I = [];
  for (let j = 0; j <= rings; j++) { const th = (j / rings) * Math.PI; for (let i = 0; i <= seg; i++) {
    const ph = (i / seg) * Math.PI * 2, nx = Math.sin(th) * Math.cos(ph), ny = Math.cos(th), nz = Math.sin(th) * Math.sin(ph);
    P.push(cx + nx * rx, cy + ny * ry, cz + nz * rz); N.push(nx / rx, ny / ry, nz / rz);
  } }
  for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) { const a = j * (seg + 1) + i, b = a + seg + 1; if (j > 0) I.push(a, a + 1, b); if (j < rings - 1) I.push(a + 1, b + 1, b); }
  for (let k = 0; k < N.length; k += 3) { const l = Math.hypot(N[k], N[k + 1], N[k + 2]) || 1; N[k] /= l; N[k + 1] /= l; N[k + 2] /= l; }
  return compact({ pos: new Float32Array(P), nor: new Float32Array(N) }, I);
}
/** крона лиственного: основной «ком» и три поменьше — живой силуэт вместо гладкого шара */
function ellipsoid(ext) {
  const H = ext.y1 - ext.y0, R = ext.R, parts = [
    ellipsoidAt(ext.cx, ext.y0 + H * 0.52, ext.cz, R * 0.78, H * 0.44, R * 0.78),
    ellipsoidAt(ext.cx + R * 0.45, ext.y0 + H * 0.36, ext.cz + R * 0.1, R * 0.55, H * 0.3, R * 0.55),
    ellipsoidAt(ext.cx - R * 0.36, ext.y0 + H * 0.42, ext.cz - R * 0.3, R * 0.5, H * 0.28, R * 0.5),
    ellipsoidAt(ext.cx + R * 0.06, ext.y0 + H * 0.78, ext.cz - R * 0.12, R * 0.48, H * 0.22, R * 0.48)];
  const P = [], N = [], I = []; let off = 0;
  for (const p of parts) { P.push(...p.pos); N.push(...p.nor); for (const i of p.idx) I.push(i + off); off += p.pos.length / 3; }
  return { pos: new Float32Array(P), nor: new Float32Array(N), idx: new Uint32Array(I) };
}
function coneStack(ext, seg = 8) {
  const P = [], N = [], I = [], H = ext.y1 - ext.y0;
  for (const [f0, fh, fr] of [[0.0, 0.52, 1.0], [0.3, 0.42, 0.74], [0.58, 0.42, 0.46]]) {
    const y0 = ext.y0 + H * f0, h = H * fh, r = ext.R * fr, base = P.length / 3;
    P.push(ext.cx, y0 + h, ext.cz); N.push(0, 1, 0);
    for (let i = 0; i <= seg; i++) { const ph = (i / seg) * Math.PI * 2, c = Math.cos(ph), s = Math.sin(ph), l = Math.hypot(h, r);
      P.push(ext.cx + c * r, y0, ext.cz + s * r); N.push((c * h) / l, r / l, (s * h) / l); }
    for (let i = 0; i < seg; i++) I.push(base, base + 2 + i, base + 1 + i);
  }
  return compact({ pos: new Float32Array(P), nor: new Float32Array(N) }, I);
}

/* ---------- раскраска вершин ---------- */
function ramp(stops, t) {
  const f = clamp(t, 0, 1) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(f)), u = f - i;
  return stops[i].map((c, k) => c + (stops[i + 1][k] - c) * u);
}
function paintFoliage(sp, m, ext, boost = 1) {
  const stops = PAL[sp].fol.map(hex), blot = PAL[sp].blot, n = m.pos.length / 3, out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = m.pos[i * 3], y = m.pos[i * 3 + 1], z = m.pos[i * 3 + 2], ny = m.nor[i * 3 + 1];
    const t = (y - ext.y0) / (ext.y1 - ext.y0);
    const c = ramp(stops, Math.pow(clamp(t, 0, 1), 0.9));
    const n1 = vn3(x * 3.4 + 11, y * 3.4, z * 3.4) * 2 - 1, n2 = vn3(x * 9 + 3, y * 9 + 7, z * 9) * 2 - 1;
    let k = 1 + n1 * blot + n2 * 0.05;
    k *= 0.84 + 0.2 * clamp(ny, -1, 1);                       // верх светлее, низ темнее
    const rad = Math.hypot(x - ext.cx, z - ext.cz) / ext.R;
    k *= 0.74 + 0.26 * clamp(rad * 1.15, 0, 1);               // внутри кроны темнее (мягкая окклюзия)
    k *= boost;
    out[i * 3] = c[0] * k * (1 + n1 * 0.07); out[i * 3 + 1] = c[1] * k; out[i * 3 + 2] = c[2] * k * (1 - n1 * 0.12);
  }
  return out;
}
function paintTrunk(sp, m, ext) {
  const base = hex(PAL[sp].trunk), n = m.pos.length / 3, out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = m.pos[i * 3], y = m.pos[i * 3 + 1], z = m.pos[i * 3 + 2];
    let k = 0.8 + 0.3 * clamp(y / 0.5, 0, 1);                 // у земли темнее
    k *= y > ext.y0 ? 0.82 : 1;                               // ветви внутри кроны — в тени
    k *= 1 + (vn3(x * 14, y * 9, z * 14) * 2 - 1) * 0.1;
    out[i * 3] = base[0] * k; out[i * 3 + 1] = base[1] * k; out[i * 3 + 2] = base[2] * k;
  }
  return out;
}

/* ---------- обработка одной породы ---------- */
async function processTree(sp) {
  const doc = await io.read(path.join(SRC, sp + '.glb'));
  const node = doc.getRoot().listNodes().find(n => n.getMesh());
  const prim = node.getMesh().listPrimitives()[0], M = node.getWorldMatrix();
  const pa = prim.getAttribute('POSITION'), na = prim.getAttribute('NORMAL'), ua = prim.getAttribute('TEXCOORD_0');
  const n = pa.getCount(), pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), v = [0, 0, 0];
  let minY = 1e9, maxY = -1e9;
  for (let i = 0; i < n; i++) {
    pa.getElement(i, v); const [x, y, z] = v;
    pos[i * 3] = M[0] * x + M[4] * y + M[8] * z + M[12]; pos[i * 3 + 1] = M[1] * x + M[5] * y + M[9] * z + M[13]; pos[i * 3 + 2] = M[2] * x + M[6] * y + M[10] * z + M[14];
    na.getElement(i, v); const [a, b, c] = v, l = Math.hypot(a, b, c) || 1;
    nor[i * 3] = (M[0] * a + M[4] * b + M[8] * c) / l; nor[i * 3 + 1] = (M[1] * a + M[5] * b + M[9] * c) / l; nor[i * 3 + 2] = (M[2] * a + M[6] * b + M[10] * c) / l;
    ua.getElement(i, v); uv[i * 2] = v[0]; uv[i * 2 + 1] = v[1];
    minY = Math.min(minY, pos[i * 3 + 1]); maxY = Math.max(maxY, pos[i * 3 + 1]);
  }
  // основание в (0,0,0), высота = 1
  const H0 = maxY - minY; let bx = 0, bz = 0, bn = 0;
  for (let i = 0; i < n; i++) if (pos[i * 3 + 1] < minY + 0.06 * H0) { bx += pos[i * 3]; bz += pos[i * 3 + 2]; bn++; }
  bx /= Math.max(1, bn); bz /= Math.max(1, bn);
  for (let i = 0; i < n; i++) { pos[i * 3] = (pos[i * 3] - bx) / H0; pos[i * 3 + 1] = (pos[i * 3 + 1] - minY) / H0; pos[i * 3 + 2] = (pos[i * 3 + 2] - bz) / H0; }

  const idxA = prim.getIndices().getArray(), tc = idxA.length / 3;
  const tex = prim.getMaterial().getBaseColorTexture();
  const S = 256, rgb = await sharp(Buffer.from(tex.getImage())).resize(S, S, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  const samp = makeSampler(rgb, S);
  const tri = t => [idxA[t * 3], idxA[t * 3 + 1], idxA[t * 3 + 2]];
  const classify = flip => {
    const leaf = new Uint8Array(tc), grass = new Uint8Array(tc); let sl = 0, nl = 0, st = 0, nt = 0;
    for (let t = 0; t < tc; t++) {
      const [a, b, c] = tri(t);
      const votes = [a, b, c].reduce((s, q) => s + (isLeaf(samp(uv[q * 2], uv[q * 2 + 1], flip)) ? 1 : 0), 0)
        + (isLeaf(samp((uv[a * 2] + uv[b * 2] + uv[c * 2]) / 3, (uv[a * 2 + 1] + uv[b * 2 + 1] + uv[c * 2 + 1]) / 3, flip)) ? 1 : 0);
      const y = (pos[a * 3 + 1] + pos[b * 3 + 1] + pos[c * 3 + 1]) / 3;
      if (votes >= 2 && y > 0.13) { leaf[t] = 1; sl += y; nl++; } else { if (votes >= 2) grass[t] = 1; st += y; nt++; }
    }
    return { leaf, grass, sep: (nl ? sl / nl : 0) - (nt ? st / nt : 0) };
  };
  const A = classify(false), B = classify(true), cl = A.sep >= B.sep ? A : B;

  const leafT = []; let trunkT = []; const radii = [];
  const cen = t => { const [a, b, c] = tri(t); return [(pos[a * 3] + pos[b * 3] + pos[c * 3]) / 3, (pos[a * 3 + 1] + pos[b * 3 + 1] + pos[c * 3 + 1]) / 3, (pos[a * 3 + 2] + pos[b * 3 + 2] + pos[c * 3 + 2]) / 3]; };
  for (let t = 0; t < tc; t++) {
    if (cl.leaf[t]) { leafT.push(tri(t)); continue; }
    const [x, y, z] = cen(t); if (y > 0.2 && y < 0.4) radii.push(Math.hypot(x, z));
  }
  radii.sort((a, b) => a - b); const rt = radii.length ? radii[Math.floor(radii.length / 2)] : 0.03;
  let dropped = 0;
  for (let t = 0; t < tc; t++) {
    if (cl.leaf[t]) continue;
    const [x, y, z] = cen(t), r = Math.hypot(x, z);
    // камешки и трава у корней — выкидываем (дерево красим сами, без «мусора»)
    if (cl.grass[t] || (y < 0.16 && r > rt * 2.0)) { dropped++; continue; }
    trunkT.push(tri(t));
  }

  // обломки веток внутри кроны (в исходнике они коричневые и торчали «треугольничками» сквозь листву) — относим к кроне
  const lys = leafT.map(q => (pos[q[0] * 3 + 1] + pos[q[1] * 3 + 1] + pos[q[2] * 3 + 1]) / 3).sort((a, b) => a - b);
  const yc = lys.length ? lys[Math.floor(lys.length * 0.05)] : 0.3, keep = []; let moved = 0;
  for (const q of trunkT) {
    const cy = (pos[q[0] * 3 + 1] + pos[q[1] * 3 + 1] + pos[q[2] * 3 + 1]) / 3, cr = Math.hypot((pos[q[0] * 3] + pos[q[1] * 3] + pos[q[2] * 3]) / 3, (pos[q[0] * 3 + 2] + pos[q[1] * 3 + 2] + pos[q[2] * 3 + 2]) / 3);
    if (cy > 0.62 || (cy > yc + 0.04 && cr > rt * 2.2)) { leafT.push(q); moved++; } else keep.push(q);
  }
  trunkT = keep; console.log(sp, 'веток перенесено в крону:', moved);
  const full = { foliage: weld(leafT, pos, nor), trunk: weld(trunkT, pos, nor) };
  // габариты кроны — общие для всех LOD, чтобы цвета совпадали
  let y0 = 1e9, y1 = -1e9, cx = 0, cz = 0, R = 0;
  const fp = full.foliage.pos, fn = fp.length / 3;
  for (let i = 0; i < fn; i++) { y0 = Math.min(y0, fp[i * 3 + 1]); y1 = Math.max(y1, fp[i * 3 + 1]); cx += fp[i * 3]; cz += fp[i * 3 + 2]; }
  cx /= fn; cz /= fn; for (let i = 0; i < fn; i++) R = Math.max(R, Math.hypot(fp[i * 3] - cx, fp[i * 3 + 2] - cz));
  const ext = { y0, y1, cx, cz, R: R || 0.3 };

  const out = new Document(); const buf = out.createBuffer();
  const mat = out.createMaterial('tree').setBaseColorFactor([1, 1, 1, 1]).setRoughnessFactor(0.9).setMetallicFactor(0).setDoubleSided(true);
  const scene = out.createScene(); const info = [];
  const acc = (type, arr) => out.createAccessor().setType(type).setArray(arr).setBuffer(buf);
  const add = (name, m, col) => {
    const idx = m.pos.length / 3 < 65535 ? Uint16Array.from(m.idx) : m.idx;
    const p = out.createPrimitive().setAttribute('POSITION', acc('VEC3', m.pos)).setAttribute('NORMAL', acc('VEC3', m.nor)).setAttribute('COLOR_0', acc('VEC3', col))
      .setIndices(acc('SCALAR', idx)).setMaterial(mat);
    scene.addChild(out.createNode(name).setMesh(out.createMesh(name).addPrimitive(p)));
    info.push(`${name}:${m.idx.length / 3}t/${m.pos.length / 3}v`);
  };
  BUDGET.forEach(([bf, bt], lod) => {
    const f = lod === 2 ? (sp === 'elka' ? coneStack(ext) : ellipsoid(ext)) : reduce(full.foliage, bf), t = reduce(full.trunk, bt);
    add('foliage' + lod, f, paintFoliage(sp, f, ext, (sp === 'elka' ? [1, 1.2, 0.85] : [1, 1.08, 0.95])[lod])); add('trunk' + lod, t, paintTrunk(sp, t, ext));
  });
  await io.write(path.join(OUT, sp + '.glb'), out);
  console.log(sp, `src ${tc}t → leaf ${leafT.length} trunk ${trunkT.length} dropped ${dropped} | rt=${rt.toFixed(3)} canopy y ${y0.toFixed(2)}..${y1.toFixed(2)} R=${R.toFixed(2)} | ${info.join(' ')}`);
}
for (const sp of ['elka', 'bereza', 'dub']) await processTree(sp);
