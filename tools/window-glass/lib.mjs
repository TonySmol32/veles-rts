import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'fs';
await MeshoptDecoder.ready; await MeshoptEncoder.ready;
import path from 'path';
import { fileURLToPath } from 'url';
const ROOT = process.env.VELES_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** исходные GLB (без стёкол) и куда класть готовые */
export const MODELS = path.join(ROOT, 'tools/models-src') + '/';
export const OUT = path.join(ROOT, 'public/models') + '/';
export const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
export async function readModel(name, src = MODELS) {
  const doc = await io.read(src + name + '.glb');
  const root = doc.getRoot();
  const mesh = root.listMeshes()[0];
  const prims = mesh.listPrimitives();
  const prim = prims[0];
  const node = root.listNodes().find(n => n.getMesh());
  const M = node.getWorldMatrix();
  const P = prim.getAttribute('POSITION'), N = prim.getAttribute('NORMAL'), T = prim.getAttribute('TEXCOORD_0');
  const nv = P.getCount(); const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
  const tmp = [0, 0, 0];
  for (let i = 0; i < nv; i++) {
    P.getElement(i, tmp); const [x, y, z] = tmp;
    pos[i*3] = M[0]*x + M[4]*y + M[8]*z + M[12]; pos[i*3+1] = M[1]*x + M[5]*y + M[9]*z + M[13]; pos[i*3+2] = M[2]*x + M[6]*y + M[10]*z + M[14];
    N.getElement(i, tmp); const [a, b, c] = tmp;
    let nx = M[0]*a + M[4]*b + M[8]*c, ny = M[1]*a + M[5]*b + M[9]*c, nz = M[2]*a + M[6]*b + M[10]*c; const l = Math.hypot(nx, ny, nz) || 1;
    nrm[i*3] = nx/l; nrm[i*3+1] = ny/l; nrm[i*3+2] = nz/l;
    T.getElement(i, tmp); uv[i*2] = tmp[0]; uv[i*2+1] = tmp[1];
  }
  const idx = prim.getIndices().getArray();
  const mat = prim.getMaterial();
  const tex = mat.getBaseColorTexture();
  const { data, info } = await sharp(Buffer.from(tex.getImage())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { doc, root, mesh, prim, prims, node, mat, pos, nrm, uv, idx, nv, nt: idx.length / 3, tex: { data, w: info.width, h: info.height } };
}
export async function readMask(name) {
  try { const { data, info } = await sharp(MODELS + name + '.win.webp').greyscale().raw().toBuffer({ resolveWithObject: true }); return { data, w: info.width, h: info.height }; } catch { return null; }
}
/** точки внутри треугольника в UV (барицентрическая сетка) */
export function uvSamples(m, t, n = 5) {
  const i0 = m.idx[t*3], i1 = m.idx[t*3+1], i2 = m.idx[t*3+2];
  const pts = [];
  for (let a = 0; a <= n; a++) for (let b = 0; b <= n - a; b++) {
    const c = n - a - b, wa = (a + 0.33) / (n + 1), wb = (b + 0.33) / (n + 1), wc = 1 - wa - wb; void c;
    pts.push([m.uv[i0*2]*wa + m.uv[i1*2]*wb + m.uv[i2*2]*wc, m.uv[i0*2+1]*wa + m.uv[i1*2+1]*wb + m.uv[i2*2+1]*wc]);
  }
  return pts;
}
export function sampleImg(img, u, v, ch = 4) {
  const x = Math.min(img.w - 1, Math.max(0, Math.floor(u * img.w))), y = Math.min(img.h - 1, Math.max(0, Math.floor(v * img.h)));
  const o = (y * img.w + x) * (img.data.length / (img.w * img.h));
  return [img.data[o], img.data[o+1], img.data[o+2]];
}
export function triNormal(m, t) {
  const i0 = m.idx[t*3], i1 = m.idx[t*3+1], i2 = m.idx[t*3+2]; const p = m.pos;
  const ax = p[i1*3]-p[i0*3], ay = p[i1*3+1]-p[i0*3+1], az = p[i1*3+2]-p[i0*3+2], bx = p[i2*3]-p[i0*3], by = p[i2*3+1]-p[i0*3+1], bz = p[i2*3+2]-p[i0*3+2];
  const nx = ay*bz-az*by, ny = az*bx-ax*bz, nz = ax*by-ay*bx; const l = Math.hypot(nx, ny, nz) || 1; return [nx/l, ny/l, nz/l, l / 2];
}
/** связные компоненты по общим (с точностью до eps) вершинам */
export function components(m, tris, eps = 1e-4) {
  const key = i => `${Math.round(m.pos[i*3]/eps)},${Math.round(m.pos[i*3+1]/eps)},${Math.round(m.pos[i*3+2]/eps)}`;
  const parent = tris.map((_, i) => i); const find = x => parent[x] === x ? x : (parent[x] = find(parent[x]));
  const owner = new Map();
  tris.forEach((t, k) => { for (let c = 0; c < 3; c++) { const kk = key(m.idx[t*3+c]); if (owner.has(kk)) parent[find(k)] = find(owner.get(kk)); else owner.set(kk, k); } });
  const groups = new Map(); tris.forEach((t, k) => { const r = find(k); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(t); });
  return [...groups.values()];
}
export function bboxOf(m, tris) {
  const mn = [1e9,1e9,1e9], mx = [-1e9,-1e9,-1e9];
  for (const t of tris) for (let c = 0; c < 3; c++) { const i = m.idx[t*3+c]; for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], m.pos[i*3+k]); mx[k] = Math.max(mx[k], m.pos[i*3+k]); } }
  return { mn, mx };
}
/** Разделяет примитив на «остальное» и «стекло» (общие вершины, разные индексы); стеклу — отдельный материал WindowGlass */
export async function writeSplit(m, glassTris, outPath) {
  const { doc, mesh, prim, mat } = m;
  const isGlass = new Uint8Array(m.nt); for (const t of glassTris) isGlass[t] = 1;
  const rest = [], gl = [];
  for (let t = 0; t < m.nt; t++) { const a = [m.idx[t*3], m.idx[t*3+1], m.idx[t*3+2]]; (isGlass[t] ? gl : rest).push(...a); }
  const IdxArr = m.nv > 65535 ? Uint32Array : Uint16Array;
  prim.getIndices().setArray(new IdxArr(rest));
  if (gl.length) {
    const g = doc.createPrimitive();
    for (const s of prim.listSemantics()) g.setAttribute(s, prim.getAttribute(s));
    g.setIndices(doc.createAccessor().setType('SCALAR').setArray(new IdxArr(gl)).setBuffer(prim.getIndices().getBuffer()));
    const gm = mat.clone().setName('WindowGlass');
    g.setMaterial(gm); mesh.addPrimitive(g);
  }
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  await io.write(outPath, doc);
}
