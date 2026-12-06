/* =====================================================================
   СБОРКА СТЁКОЛ ОКОН  (node tools/window-glass/detect.mjs [имя ...])      V=1 — подробный список окон

   Берёт исходные модели из tools/models-src/<имя>.glb (без стёкол) и кладёт готовые в public/models/<имя>.glb.
   Для зданий без окон ничего не пишется (в public остаётся исходный файл).

   Как находит окна (в моделях стекло «запечено» в атлас, цвета у стёкол разные — по цвету искать ненадёжно):
     1. Красные вертикальные ставни (кластеры красных граней нужного размера и пропорций).
     2. Пара ставен на одной стене, на одной высоте, с зазором не больше двух высот ставни → прямоугольник окна.
     3. Внутри прямоугольника ищется стекло: тёмные/синие (у кузницы — тёплые) плоские грани на одной глубине;
        если стекла не опознано, но в зазоре есть рама/решётка — берётся сам зазор (запасной вариант).
     4. Для каждого окна в модель добавляется чистый прямоугольник с материалом `WindowGlass`
        (позиция — чуть перед стеклом и позади резной рамы; COLOR_0 = локальные u, v окна и фаза мерцания).
        Рантайм (src/game/windows.ts) подменяет этот материал на светящийся шейдер.
   Окна, у которых нет ставен, детектор не найдёт — их можно добавить вручную: см. CFG и функцию write().

   Зависимости (не входят в игру): @gltf-transform/core, @gltf-transform/extensions, meshoptimizer, sharp.
   ===================================================================== */
import { readModel, uvSamples, sampleImg, MODELS, OUT, io } from './lib.mjs';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import fs from 'fs';

export const CFG = { default: { shW: [0.010, 0.13], shH: [0.03, 0.24], shAsp: [1.15, 9], gap: [0.02, 0.36], hRatio: 0.68, recess: [-0.09, 0.012], minPane: 0.03, off: 0.0025, redR: 120, redK: 2.0, glassLum: 150, glassBR: 6, glassGR: 30, reach: 0.30, warm: false, minPane: 0.028, maxPane: 0.32, fill: 0.3 }, remes: { warm: true },
  // градница: у левого слухового окна (сторона +X, второй этаж) опознана только одна ставня из пары — окно добавляем вручную
  grad: { manual: [{ n: [1, 0, 0], c: [0.535, -0.066, 0.2325], w: 0.085, h: 0.116 }] } };
const cfgOf = n => ({ ...CFG.default, ...(CFG[n] || {}) });
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];

export async function detect(name, extra = {}) {
  const m = await readModel(name); const c = { ...cfgOf(name), ...extra }; const nt = m.nt, P = m.pos;
  const nrm = [], cen = [], area = new Float32Array(nt), col = [], isRed = new Uint8Array(nt);
  for (let t = 0; t < nt; t++) {
    const i0 = m.idx[t*3], i1 = m.idx[t*3+1], i2 = m.idx[t*3+2];
    const ax = P[i1*3]-P[i0*3], ay = P[i1*3+1]-P[i0*3+1], az = P[i1*3+2]-P[i0*3+2], bx = P[i2*3]-P[i0*3], by = P[i2*3+1]-P[i0*3+1], bz = P[i2*3+2]-P[i0*3+2];
    let nx = ay*bz-az*by, ny = az*bx-ax*bz, nz = ax*by-ay*bx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l; area[t] = l / 2;
    const vx = m.nrm[i0*3]+m.nrm[i1*3]+m.nrm[i2*3], vy = m.nrm[i0*3+1]+m.nrm[i1*3+1]+m.nrm[i2*3+1], vz = m.nrm[i0*3+2]+m.nrm[i1*3+2]+m.nrm[i2*3+2];
    if (nx*vx + ny*vy + nz*vz < 0) { nx = -nx; ny = -ny; nz = -nz; }
    nrm.push([nx, ny, nz]); cen.push([(P[i0*3]+P[i1*3]+P[i2*3])/3, (P[i0*3+1]+P[i1*3+1]+P[i2*3+1])/3, (P[i0*3+2]+P[i1*3+2]+P[i2*3+2])/3]);
    const pts = uvSamples(m, t, 2); let r = 0, g = 0, b = 0; for (const [u, v] of pts) { const s = sampleImg(m.tex, u, v); r += s[0]; g += s[1]; b += s[2]; }
    r /= pts.length; g /= pts.length; b /= pts.length; col.push([r, g, b]);
    isRed[t] = (r >= c.redR && r >= c.redK * g && r >= c.redK * b) ? 1 : 0;
  }
  // 1) красные вертикальные грани → кластеры (ставни)
  const reds = []; for (let t = 0; t < nt; t++) if (isRed[t] && Math.abs(nrm[t][1]) < 0.5) reds.push(t);
  const par = reds.map((_, i) => i); const find = x => par[x] === x ? x : (par[x] = find(par[x]));
  for (let i = 0; i < reds.length; i++) for (let j = i + 1; j < reds.length; j++) {
    const a = reds[i], b = reds[j]; if (dot(nrm[a], nrm[b]) < 0.9) continue;
    if (Math.hypot(cen[a][0]-cen[b][0], cen[a][1]-cen[b][1], cen[a][2]-cen[b][2]) > 0.05) continue;
    if (Math.abs(dot(nrm[a], cen[a]) - dot(nrm[a], cen[b])) > 0.02) continue; par[find(i)] = find(j);
  }
  const groups = new Map(); reds.forEach((t, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(t); });
  const sh = [];
  for (const tris of groups.values()) {
    let n = [0, 0, 0], A = 0; for (const t of tris) { for (let k = 0; k < 3; k++) n[k] += nrm[t][k] * area[t]; A += area[t]; } const nl = Math.hypot(...n) || 1; n = n.map(x => x / nl);
    let up = [-n[0]*n[1], 1 - n[1]*n[1], -n[2]*n[1]]; const ul = Math.hypot(...up) || 1; up = up.map(x => x / ul);
    const right = [up[1]*n[2] - up[2]*n[1], up[2]*n[0] - up[0]*n[2], up[0]*n[1] - up[1]*n[0]];
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9, d = 0, dn = 0;
    for (const t of tris) for (let k = 0; k < 3; k++) { const vi = m.idx[t*3+k], p = [P[vi*3], P[vi*3+1], P[vi*3+2]]; const u = dot(p, right), v = dot(p, up); u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); d += dot(p, n); dn++; }
    const w = u1 - u0, h = v1 - v0;
    if (w < c.shW[0] || w > c.shW[1] || h < c.shH[0] || h > c.shH[1] || h / w < c.shAsp[0] || h / w > c.shAsp[1]) continue;
    const uc = (u0 + u1) / 2, vc = (v0 + v1) / 2, dm = d / dn; sh.push({ n, up, right, u0, u1, v0, v1, w, h, uc, vc, d: dm, A, ctr: [0,1,2].map(k => right[k]*uc + up[k]*vc + n[k]*dm) });
  }
  // 2) пары ставен → прямоугольник окна; стекло внутри него
  const glassOk = t => { const [r, g, bl] = col[t]; const l = .3*r + .59*g + .11*bl; return (l <= c.glassLum && bl >= r - c.glassBR && g - r <= c.glassGR) || (c.warm && r > 150 && g > 100 && bl < 130 && r - bl > 60); };
  const out = []; let pairs = 0;
  // подгонка стекла внутри прямоугольника окна w (в плоскости ставен, глубина w.d); Ld — глубина плоскости ставен
  const fit = (w, Ld) => {
      const rectA = (w.uHi - w.uLo) * (w.vHi - w.vLo); const inR = [];
      for (let t = 0; t < nt; t++) {
        if (area[t] < 1e-6 || dot(nrm[t], w.n) < 0.9) continue; const u = dot(cen[t], w.right), v = dot(cen[t], w.up), dd = dot(cen[t], w.n) - w.d;
        if (u < w.uLo || u > w.uHi || v < w.vLo - 0.005 || v > w.vHi + 0.005 || dd < -0.10 || dd > 0.05) continue; inR.push({ t, dd, a: area[t] });
      }
      const pickBin = (arr, minA, deepest) => { const bins = new Map(); for (const q of arr) { const k = Math.round(q.dd / 0.006); bins.set(k, (bins.get(k) || 0) + q.a); }
        const ks = [...bins.keys()].sort((x, y) => deepest ? x - y : (bins.get(y) - bins.get(x))); for (const k of ks) { const A2 = (bins.get(k) || 0) + (bins.get(k-1) || 0) + (bins.get(k+1) || 0); if (A2 >= minA) return k; } return null; };
      let tris = null; const G = inR.filter(q => glassOk(q.t)); let kind = 'glass';
      if (G.reduce((s2, q) => s2 + q.a, 0) >= rectA * 0.05) { const k = pickBin(G, rectA * 0.04, false); if (k !== null) tris = G.filter(q => Math.abs(q.dd / 0.006 - k) <= 1.5); }
      if (!tris) { kind = 'deep'; const k = pickBin(inR.filter(q => q.dd < 0.012), rectA * 0.12, true); if (k !== null) { tris = inR.filter(q => Math.abs(q.dd / 0.006 - k) <= 1.5); let r2 = 0, g2 = 0, b2 = 0, aa = 0, red = 0; for (const q of tris) { r2 += col[q.t][0]*q.a; g2 += col[q.t][1]*q.a; b2 += col[q.t][2]*q.a; aa += q.a; if (isRed[q.t]) red += q.a; }
        if (red > aa * 0.3 || (!c.warm && b2 / aa < r2 / aa - 14)) tris = null; } }
      if (!tris || !tris.length) {
        // запасной вариант: в зазоре между ставнями есть геометрия (рама/решётка), но не опознано стекло — ставим стекло по размеру зазора
        let A3 = 0, red3 = 0, wood3 = 0; for (const q of inR) { A3 += q.a; if (isRed[q.t]) red3 += q.a; const cc = col[q.t]; if (cc[0] > cc[2] + 25 && !(cc[0] < 60)) wood3 += q.a; }
        const rawGap = (w.uHi - w.uLo) * (w.vHi - w.vLo);
        if (A3 < rawGap * 0.07 || red3 > A3 * 0.3 || wood3 > A3 * 0.75) return;
        const mu = (w.uHi - w.uLo) * 0.12, mv = (w.vHi - w.vLo) * 0.12;
        out.push({ n: w.n, up: w.up, right: w.right, u0: w.uLo + mu, u1: w.uHi - mu, v0: w.vLo + mv, v1: w.vHi - mv, d: Ld - 0.010, w: (w.uHi - w.uLo) * 0.76, h: (w.vHi - w.vLo) * 0.76, color: [0, 0, 0], ntri: 0, kind: 'rect' });
        return;
      }
      let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9, dsum = 0, dw = 0, mc = [0, 0, 0];
      for (const q of tris) { for (let k = 0; k < 3; k++) { const vi = m.idx[q.t*3+k], p = [P[vi*3], P[vi*3+1], P[vi*3+2]]; const u = dot(p, w.right), v = dot(p, w.up); u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); } dsum += q.dd * q.a; dw += q.a; for (let k = 0; k < 3; k++) mc[k] += col[q.t][k] * q.a; }
      u0 = Math.max(u0, w.uLo); u1 = Math.min(u1, w.uHi); v0 = Math.max(v0, w.vLo); v1 = Math.min(v1, w.vHi);
      if ((u1 - u0) * (v1 - v0) < rectA * 0.5) { const mu = (w.uHi - w.uLo) * 0.08, mv = (w.vHi - w.vLo) * 0.08; u0 = w.uLo + mu; u1 = w.uHi - mu; v0 = w.vLo + mv; v1 = w.vHi - mv; }
      if (u1 - u0 < c.minPane || v1 - v0 < c.minPane) return;
      out.push({ n: w.n, up: w.up, right: w.right, u0, u1, v0, v1, d: w.d + dsum / dw, w: u1 - u0, h: v1 - v0, color: mc.map(x => Math.round(x / dw)), ntri: tris.length, kind });
  };
  for (let i = 0; i < sh.length; i++) for (let j = 0; j < sh.length; j++) {
    if (i === j) continue; const L = sh[i], R = sh[j]; if (dot(L.n, R.n) < 0.95) continue;
    const dc = [R.ctr[0]-L.ctr[0], R.ctr[1]-L.ctr[1], R.ctr[2]-L.ctr[2]]; const du = dot(dc, L.right), dv = dot(dc, L.up), dd0 = dot(dc, L.n);
    if (du <= 0 || Math.abs(dd0) > 0.04 || Math.abs(dv) > 0.03) continue; if (Math.min(L.h, R.h) / Math.max(L.h, R.h) < c.hRatio) continue;
    const gap = du - (L.w + R.w) / 2, hh = (L.h + R.h) / 2; if (gap < c.gap[0] || gap > c.gap[1] || gap > 2.0 * hh || gap > 6 * Math.max(L.w, R.w)) continue;
    pairs++;
    const w = { n: L.n, up: L.up, right: L.right }; const uL = dot(L.ctr, L.right); w.uLo = uL + L.w / 2; w.uHi = uL + du - R.w / 2;
    const vc = dot(L.ctr, L.up) + dv / 2; w.vLo = vc - hh / 2; w.vHi = vc + hh / 2; w.d = dot(L.ctr, L.n) + dd0 / 2;
    fit(w, L.d);
  }
  // окна, которые детектор не находит сам (одна ставня из пары не опознана, ставен нет вовсе) — CFG[имя].manual:
  //   { n: нормаль наружу, c: центр зазора между ставнями в плоскости ставен (мировые координаты модели), w, h: размеры зазора }
  // Стекло внутри прямоугольника подбирается по геометрии модели тем же кодом, что и у автоматически найденных окон.
  for (const mw of c.manual || []) {
    const nl = Math.hypot(...mw.n), n = mw.n.map(x => x / nl);
    let up = [-n[0]*n[1], 1 - n[1]*n[1], -n[2]*n[1]]; const ul = Math.hypot(...up) || 1; up = up.map(x => x / ul);
    const right = [up[1]*n[2] - up[2]*n[1], up[2]*n[0] - up[0]*n[2], up[0]*n[1] - up[1]*n[0]];
    const uc = dot(mw.c, right), vc = dot(mw.c, up), dp = dot(mw.c, n);
    pairs++; fit({ n, up, right, uLo: uc - mw.w / 2, uHi: uc + mw.w / 2, vLo: vc - mw.h / 2, vHi: vc + mw.h / 2, d: dp }, dp);
  }
  const ms = { length: pairs };
  // дубликаты (одно окно из нескольких пар)
  const uniq = []; for (const o of out) { const cc = [0,0,0].map((_, k) => (o.right[k] * (o.u0 + o.u1) / 2 + o.up[k] * (o.v0 + o.v1) / 2 + o.n[k] * o.d)); o.c = cc; if (!uniq.some(q => Math.hypot(q.c[0]-cc[0], q.c[1]-cc[1], q.c[2]-cc[2]) < 0.03)) uniq.push(o); }
  return { m, shutters: sh.length, wins: ms.length, panes: uniq };
}

function inv4(M) { // обратная аффинная матрица (column-major 4x4)
  const a = M, det = a[0]*(a[5]*a[10]-a[6]*a[9]) - a[4]*(a[1]*a[10]-a[2]*a[9]) + a[8]*(a[1]*a[6]-a[2]*a[5]);
  const r = new Array(16).fill(0);
  r[0] = (a[5]*a[10]-a[6]*a[9])/det; r[4] = -(a[4]*a[10]-a[6]*a[8])/det; r[8] = (a[4]*a[9]-a[5]*a[8])/det;
  r[1] = -(a[1]*a[10]-a[2]*a[9])/det; r[5] = (a[0]*a[10]-a[2]*a[8])/det; r[9] = -(a[0]*a[9]-a[1]*a[8])/det;
  r[2] = (a[1]*a[6]-a[2]*a[5])/det; r[6] = -(a[0]*a[6]-a[2]*a[4])/det; r[10] = (a[0]*a[5]-a[1]*a[4])/det;
  r[12] = -(r[0]*a[12] + r[4]*a[13] + r[8]*a[14]); r[13] = -(r[1]*a[12] + r[5]*a[13] + r[9]*a[14]); r[14] = -(r[2]*a[12] + r[6]*a[13] + r[10]*a[14]); r[15] = 1; return r;
}
/** Записывает GLB: добавляет примитив WindowGlass — по прямоугольнику на каждое окно (COLOR_0 = локальные u, v и фаза мерцания) */
export async function write(det, outPath, off = 0.0025) {
  const { m, panes } = det; const { doc, mesh, prim, node } = m; if (!panes.length) return 0;
  const Mi = inv4(node.getWorldMatrix());
  const toLocal = p => [Mi[0]*p[0] + Mi[4]*p[1] + Mi[8]*p[2] + Mi[12], Mi[1]*p[0] + Mi[5]*p[1] + Mi[9]*p[2] + Mi[13], Mi[2]*p[0] + Mi[6]*p[1] + Mi[10]*p[2] + Mi[14]];
  const pos = [], nor = [], colr = [], idx = [];
  panes.forEach((o, k) => {
    const phase = (k + 1) / (panes.length + 1), base = pos.length / 3;
    const corner = (u, v) => [0,1,2].map(a => o.right[a] * u + o.up[a] * v + o.n[a] * (o.d + off));
    const cs = [[o.u0, o.v0, 0, 0], [o.u1, o.v0, 1, 0], [o.u1, o.v1, 1, 1], [o.u0, o.v1, 0, 1]];
    for (const [u, v, lu, lv] of cs) { pos.push(...toLocal(corner(u, v))); const nl = [Mi[0]*o.n[0] + Mi[4]*o.n[1] + Mi[8]*o.n[2], Mi[1]*o.n[0] + Mi[5]*o.n[1] + Mi[9]*o.n[2], Mi[2]*o.n[0] + Mi[6]*o.n[1] + Mi[10]*o.n[2]]; const ll = Math.hypot(...nl); nor.push(nl[0]/ll, nl[1]/ll, nl[2]/ll); colr.push(lu, lv, phase); }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  const buf = prim.getIndices().getBuffer();
  const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buf);
  const g = doc.createPrimitive().setAttribute('POSITION', acc('VEC3', new Float32Array(pos))).setAttribute('NORMAL', acc('VEC3', new Float32Array(nor))).setAttribute('COLOR_0', acc('VEC3', new Float32Array(colr))).setIndices(acc('SCALAR', new Uint16Array(idx)));
  g.setMaterial(doc.createMaterial('WindowGlass').setBaseColorFactor([0.03, 0.05, 0.08, 1]).setRoughnessFactor(0.25).setMetallicFactor(0));
  mesh.addPrimitive(g);
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  await io.write(outPath, doc); return panes.length;
}

if (/detect2?\.mjs$/.test(process.argv[1] || '')) {
  const names = process.argv.slice(2).length ? process.argv.slice(2) : fs.readdirSync(MODELS).filter(f => f.endsWith('.glb') && !f.startsWith('krest')).map(f => f.replace('.glb', ''));
  for (const n of names) {
    const det = await detect(n); const k = await write(det, OUT + n + '.glb');
    console.log(`${n.padEnd(8)} shutters ${String(det.shutters).padStart(3)} pairs ${String(det.wins).padStart(2)} -> windows ${k}`);
    if (process.env.V) for (const p of det.panes) console.log(`     c=${p.c.map(x=>x.toFixed(2))} n=${p.n.map(x=>x.toFixed(2))} ${p.w.toFixed(3)}x${p.h.toFixed(3)} rgb=${p.color} tris=${p.ntri}`);
  }
}
