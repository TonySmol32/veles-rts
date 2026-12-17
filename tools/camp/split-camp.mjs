// Режет «razboi-camp-source.glb» на отдельные узлы-постройки лагеря разбойников, опускает модель в землю
// (плита под объектами уходит под землю), запекает масштаб и считает проходимость. Запуск: node split.mjs
import { NodeIO } from '@gltf-transform/core';
import { EXTTextureWebP, KHRMeshQuantization, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import fs from 'fs';
await MeshoptDecoder.ready;
// нужны пакеты: npm i @gltf-transform/core @gltf-transform/extensions meshoptimizer (в отдельной папке)
const SRC = process.argv[2] || 'tools/camp/razboi-camp-source.glb';
const OUT = process.argv[3] || 'public/models/razboi-camp.glb';
const OUTTS = process.argv[4] || 'src/game/campData.ts';
const io = new NodeIO().registerExtensions([EXTTextureWebP, KHRMeshQuantization, EXTMeshoptCompression]).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(SRC); const root = doc.getRoot();
const node = root.listNodes()[0]; const nt = node.getTranslation(), ns = node.getScale()[0];
const K = 10, S = ns * K;           // 1 ед. модели = S игровых единиц
const G = -0.285, TH = -0.27;       // «земля» (верх плиты) и порог «над плитой» в исходных координатах
const prim = root.listMeshes()[0].listPrimitives()[0];
const pos = prim.getAttribute('POSITION'), idxA = prim.getIndices();
const attrs = {}; for (const sem of prim.listSemantics()) attrs[sem] = prim.getAttribute(sem);
const N = pos.getCount(); const P = []; for (let i = 0; i < N; i++) P.push(pos.getElement(i, []));
const I = idxA.getArray(); const T = I.length / 3;
const key = p => p.map(v => v.toFixed(3)).join(',');
const wmap = new Map(); const wid = P.map(p => { const k = key(p); if (!wmap.has(k)) wmap.set(k, wmap.size); return wmap.get(k); });
const mk = () => { const par = Array.from({ length: wmap.size }, (_, i) => i); const f = x => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; }; return { par, f, un: (a, b) => { par[f(b)] = f(a); } }; };
const U1 = mk(), U2 = mk();
const ymaxT = [], cen = [];
for (let t = 0; t < T; t++) { const a = I[t * 3], b = I[t * 3 + 1], c = I[t * 3 + 2]; U1.un(wid[a], wid[b]); U1.un(wid[a], wid[c]); const ym = Math.max(P[a][1], P[b][1], P[c][1]); ymaxT.push(ym); cen.push([(P[a][0] + P[b][0] + P[c][0]) / 3, (P[a][1] + P[b][1] + P[c][1]) / 3, (P[a][2] + P[b][2] + P[c][2]) / 3]); if (ym > TH) { U2.un(wid[a], wid[b]); U2.un(wid[a], wid[c]); } }
const full = new Map(), above = new Map();
const bbox = () => ({ n: 0, min: [9, 9, 9], max: [-9, -9, -9] });
const grow = (bb, p) => { bb.n += 1 / 3; for (let d = 0; d < 3; d++) { bb.min[d] = Math.min(bb.min[d], p[d]); bb.max[d] = Math.max(bb.max[d], p[d]); } };
const fc = [], ac = [];
for (let t = 0; t < T; t++) {
  const r = U1.f(wid[I[t * 3]]); fc.push(r); if (!full.has(r)) full.set(r, bbox()); for (let k = 0; k < 3; k++) grow(full.get(r), P[I[t * 3 + k]]);
  if (ymaxT[t] > TH) { const r2 = U2.f(wid[I[t * 3]]); ac.push(r2); if (!above.has(r2)) above.set(r2, bbox()); for (let k = 0; k < 3; k++) grow(above.get(r2), P[I[t * 3 + k]]); } else ac.push(-1);
}
const bigFull = [...full.entries()].sort((a, b) => b[1].n - a[1].n);
const plateRoots = new Set(bigFull.slice(0, 2).map(e => e[0]));
const bigAbove = [...above.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 4);
// кто есть кто (по положению в исходной модели): башня слева (x<-.4,z>0), башня справа (x>.4), палатки: левая (x<-.3, z<0), средняя (x -.1..0.4, z<-.4)
const who = {};
for (const [r, bb] of bigAbove) {
  const cx = (bb.min[0] + bb.max[0]) / 2, cz = (bb.min[2] + bb.max[2]) / 2, tall = bb.max[1] > 0.2;
  const nm = tall ? (cx < 0 ? 'towerL' : 'towerR') : (cx < -0.3 ? 'tentA' : 'tentB'); who[r] = nm;
}
console.log('pieces', Object.values(who));
const bbOf = nm => { for (const [r, n] of Object.entries(who)) if (n === nm) return above.get(+r); };
// свободные компоненты (не плита): костёр, стол, ящики и мелочь
const free = bigFull.filter(([r]) => !plateRoots.has(r)).map(([r, bb]) => ({ r, bb }));
const fireR = free.find(f => f.bb.n > 300 && f.bb.n < 500 && f.bb.min[2] > -0.3 && f.bb.max[2] < 0.1).r;
const tableR = free.find(f => f.bb.n > 60 && f.bb.n < 130 && f.bb.min[2] < -0.25 && f.bb.max[2] > -0.45 && f.bb.max[0] < 0.3 && f.bb.min[0] > -0.2)?.r;
const cartR = free.filter(f => f.bb.n > 500)[0]?.r;
console.log('fire', fireR, 'table', tableR, 'cart', cartR, 'free', free.map(f => f.bb.n).join(','));
const piece = new Array(T).fill(null); const baseY = {};
const inBox = (c, bb, e) => c[0] >= bb.min[0] - e && c[0] <= bb.max[0] + e && c[2] >= bb.min[2] - e && c[2] <= bb.max[2] + e;
for (let t = 0; t < T; t++) {
  const r = fc[t];
  if (!plateRoots.has(r)) {
    piece[t] = r === fireR ? 'fire' : r === tableR ? 'table' : r === cartR ? 'crates' : 'props';
    if (piece[t] === 'props') piece[t] = 'props:' + r; // у каждого куска своя «земля»
    continue;
  }
  const a = ac[t];
  if (a >= 0 && who[a]) { piece[t] = who[a]; continue; }
  if (a >= 0) { piece[t] = 'props:p'; continue; }         // мелочь на плите (стойка с оружием, бочки, ящики)
  // ниже порога: плита. Остаётся только под самими зданиями (внутри габарита) и выше «земли» — иначе плита отбрасывается
  if (ymaxT[t] <= G + 0.004) continue;
  for (const nm of ['towerL', 'towerR', 'tentA', 'tentB']) if (inBox(cen[t], bbOf(nm), 0.012)) { piece[t] = nm; break; }
}
const groups = {}; // имя узла → список треугольников
for (let t = 0; t < T; t++) { if (!piece[t]) continue; const nm = piece[t].startsWith('props') ? 'props' : piece[t]; (groups[nm] ??= []).push(t); }
// высота «земли» для каждого куска-подгруппы: плита → G, свободные компоненты → их минимум по Y
const shiftOf = t => { const p = piece[t]; if (p.startsWith('props:')) { const r = p.slice(6); if (r === 'p') return G; const bb = full.get(+r); return bb.min[1]; } if (['fire', 'table', 'crates'].includes(p)) return full.get(p === 'fire' ? fireR : p === 'table' ? tableR : cartR).min[1]; return G; };
for (const e of root.listExtensionsUsed()) if (e.extensionName === 'EXT_meshopt_compression' || e.extensionName === 'KHR_mesh_quantization') e.dispose();
const outDoc = doc; const buf = root.listBuffers()[0]; const mat = prim.getMaterial();
for (const m of root.listMeshes()) m.dispose(); node.dispose(); for (const s of root.listScenes()) s.dispose();
const scene = outDoc.createScene('camp'); const meta = {};
const pivotSolid = ['towerL', 'towerR', 'tentA', 'tentB'];
for (const [nm, tris] of Object.entries(groups)) {
  // пивот по XZ — центр габарита кусочка (в мировых единицах, относительно начала лагеря)
  const mn = [9, 9], mx = [-9, -9];
  for (const t of tris) for (let k = 0; k < 3; k++) { const p = P[I[t * 3 + k]]; mn[0] = Math.min(mn[0], p[0]); mx[0] = Math.max(mx[0], p[0]); mn[1] = Math.min(mn[1], p[2]); mx[1] = Math.max(mx[1], p[2]); }
  const pvx = ((mn[0] + mx[0]) / 2 * ns + nt[0]) * K, pvz = ((mn[1] + mx[1]) / 2 * ns + nt[2]) * K;
  const vmap = new Map(); const outAttr = {}; for (const s of Object.keys(attrs)) outAttr[s] = []; const outIdx = [];
  const wp = []; // мировые вершины для расчёта проходимости
  for (const t of tris) {
    const sh = shiftOf(t);
    for (let k = 0; k < 3; k++) {
      const vi = I[t * 3 + k]; const sk = vi + '|' + sh;
      let ni = vmap.get(sk);
      if (ni === undefined) {
        ni = vmap.size; vmap.set(sk, ni);
        for (const [s, acc] of Object.entries(attrs)) {
          const e = acc.getElement(vi, []);
          if (s === 'POSITION') { outAttr[s].push((e[0] * ns + nt[0]) * K - pvx, (e[1] - sh) * S, (e[2] * ns + nt[2]) * K - pvz); }
          else outAttr[s].push(...e);
        }
      }
      outIdx.push(ni);
    }
  }
  const mesh = outDoc.createMesh(nm); const pr = outDoc.createPrimitive(); pr.setMaterial(mat);
  for (const [s, acc] of Object.entries(attrs)) {
    const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[acc.getType()];
    const na = outDoc.createAccessor(nm + '_' + s, buf).setType(acc.getType()).setArray(new Float32Array(outAttr[s]));
    pr.setAttribute(s, na); void comps;
  }
  pr.setIndices(outDoc.createAccessor(nm + '_i', buf).setType('SCALAR').setArray(new Uint32Array(outIdx)));
  mesh.addPrimitive(pr);
  const nd = outDoc.createNode(nm).setMesh(mesh).setTranslation([pvx, 0, pvz]); scene.addChild(nd);
  // габариты и проходимость
  const ar = outAttr.POSITION; let maxY = 0, minY = 9; for (let i = 1; i < ar.length; i += 3) { maxY = Math.max(maxY, ar[i]); minY = Math.min(minY, ar[i]); }
  // покрытие: растр 0.25 ед.; в мировых координатах относительно начала лагеря
  const cover = new Map(); const RES = 0.25;
  for (let q = 0; q < outIdx.length; q += 3) {
    const v = [0, 1, 2].map(k => { const i = outIdx[q + k] * 3; return [ar[i] + pvx, ar[i + 1], ar[i + 2] + pvz]; });
    if (Math.max(v[0][1], v[1][1], v[2][1]) < (['fire','table','crates'].includes(nm) ? 0.12 : 0.35)) continue;      // ниже колена — не мешает ходить
    const x0 = Math.min(v[0][0], v[1][0], v[2][0]), x1 = Math.max(v[0][0], v[1][0], v[2][0]), z0 = Math.min(v[0][2], v[1][2], v[2][2]), z1 = Math.max(v[0][2], v[1][2], v[2][2]);
    for (let gx = Math.floor(x0 / RES); gx <= Math.ceil(x1 / RES); gx++) for (let gz = Math.floor(z0 / RES); gz <= Math.ceil(z1 / RES); gz++) {
      const px = (gx + 0.5) * RES, pz = (gz + 0.5) * RES;
      const d = (v[1][2] - v[2][2]) * (v[0][0] - v[2][0]) + (v[2][0] - v[1][0]) * (v[0][2] - v[2][2]); if (Math.abs(d) < 1e-9) continue;
      const a = ((v[1][2] - v[2][2]) * (px - v[2][0]) + (v[2][0] - v[1][0]) * (pz - v[2][2])) / d, b = ((v[2][2] - v[0][2]) * (px - v[2][0]) + (v[0][0] - v[2][0]) * (pz - v[2][2])) / d, c = 1 - a - b;
      if (a >= -0.05 && b >= -0.05 && c >= -0.05) cover.set(gx + ',' + gz, 1);
    }
  }
  meta[nm] = { x: +pvx.toFixed(3), z: +pvz.toFixed(3), h: +maxY.toFixed(2), minY: +minY.toFixed(2), cover, tris: tris.length, w: +((mx[0] - mn[0]) * S).toFixed(2), d: +((mx[1] - mn[1]) * S).toFixed(2) };
}
// клетки сетки CS=2: доля занятых отсчётов ≥ порога → клетка закрыта. Начало лагеря стоит в углу клетки (чётные координаты).
const CELL = 2, thr = { towerL: 0.2, towerR: 0.2, tentA: 0.2, tentB: 0.2, fire: 0.1, table: 0.1, crates: 0.1, props: 9 };
for (const [nm, m] of Object.entries(meta)) {
  const cnt = new Map();
  for (const k of m.cover.keys()) { const [gx, gz] = k.split(',').map(Number); const cx = Math.floor((gx + 0.5) * 0.25 / CELL), cz = Math.floor((gz + 0.5) * 0.25 / CELL); const kk = cx + ',' + cz; cnt.set(kk, (cnt.get(kk) || 0) + 1); }
  const per = (CELL / 0.25) ** 2; m.cells = [...cnt.entries()].filter(([, n]) => n / per >= (thr[nm] ?? 9)).map(([k]) => k.split(',').map(Number)); delete m.cover;
}
// площадка лучника: самые большие горизонтальные площади в верхней половине башни
const floors = {};
for (const nm of ['towerL', 'towerR']) {
  const g = groups[nm], hist = new Map();
  for (const t of g) { const a = P[I[t * 3]], b = P[I[t * 3 + 1]], c = P[I[t * 3 + 2]]; const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]; const L = Math.hypot(...n); if (L < 1e-12 || Math.abs(n[1]) / L < 0.95) continue; const y = Math.round((a[1] + b[1] + c[1]) / 3 * 100) / 100; hist.set(y, (hist.get(y) || 0) + L / 2); }
  floors[nm] = [...hist.entries()].filter(([y]) => y > -0.2).sort((x, y) => y[1] - x[1]).slice(0, 8).map(([y, a]) => [+((y - G) * S).toFixed(2), +(a * S * S).toFixed(2)]);
}
console.log('floors', JSON.stringify(floors));
for (const [nm, m] of Object.entries(meta)) console.log(nm, JSON.stringify({ ...m, cells: m.cells.length }));
const g0 = ((-1 * ns + nt[0]) * K);
fs.writeFileSync('/tmp/gt/meta.json', JSON.stringify({ meta, floors }, null, 1));
await io.write(OUT, outDoc);
console.log('size', fs.statSync(OUT).size);
fs.writeFileSync(OUTTS, `// Авто-файл: node tools/camp/split-camp.mjs — не править вручную.\n// Куски лагеря разбойников (узлы public/models/razboi-camp.glb): положение центра относительно начала лагеря, высота, клетки сетки (CS=2) относительно клетки начала.\nexport interface CampPieceData { x: number; z: number; h: number; cells: [number, number][] }\nexport const CAMP_PIECES: Record<string, CampPieceData> = ${JSON.stringify(Object.fromEntries(Object.entries(meta).map(([k, m]) => [k, { x: m.x, z: m.z, h: m.h, cells: m.cells }])))};\nexport const CAMP_FLOORS: Record<string, [number, number][]> = ${JSON.stringify(floors)};\n`);
void g0;
