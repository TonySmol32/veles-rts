import { WOOD_FRAG } from './woodTint';
import * as THREE from 'three';
import { add, boxG, cylG, sphG, coneG, prismG, M, cm } from './models';
import { gltfOf, loadModel, isModelLoaded, isModelFailed } from './assets';
import { setSceneryFactory } from './mountain';
import { makeGlass, windowNight } from './windows';
import { BDEFS } from './defs';
import { CS } from './world';
import { FX, applySnow } from './fx';
import { shadowProxyOf, SHADOW_LAYER } from './lod';
import { collectBl, type Bl } from './bldLod';
import { makeYardDeck } from './yardDeck';

type G = THREE.Group;
const PI = Math.PI;

function cabin(g: G, w: number, d: number, wh: number, x = 0, z = 0, roof: THREE.Material = M.thatch, alongX = false, y0 = 0, door = true) {
  add(g, boxG(w, wh, d), M.log, x, y0 + wh / 2, z);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(g, cylG(0.17, 0.17, wh + 0.15, 6), M.dark, x + sx * w / 2, y0 + wh / 2, z + sz * d / 2);
  add(g, boxG(w + 0.1, 0.12, d + 0.1), M.stoneDk, x, y0 + 0.06, z);
  const rh = Math.min(w, d) * 0.7 + 0.2;
  if (alongX) { const r = add(g, prismG(d + 0.8, rh, w + 1.0), roof, x, y0 + wh, z); r.rotation.y = PI / 2; add(g, cylG(0.1, 0.1, w + 1.2, 5), M.dark, x, y0 + wh + rh, z, 0, 0, PI / 2); }
  else { add(g, prismG(w + 0.8, rh, d + 1.0), roof, x, y0 + wh, z); add(g, cylG(0.1, 0.1, d + 1.2, 5), M.dark, x, y0 + wh + rh, z, PI / 2, 0, 0); }
  if (door) {
    add(g, boxG(Math.min(0.95, w * 0.3), 1.35, 0.14), M.dark, x, y0 + 0.72, z + d / 2 + 0.04);
    add(g, boxG(0.5, 0.45, 0.14), M.win, x + w * 0.3, y0 + wh * 0.6, z + d / 2 + 0.03);
    add(g, boxG(0.14, 0.45, 0.5), M.win, x + w / 2 + 0.03, y0 + wh * 0.6, z);
    add(g, boxG(0.7, 0.07, 0.18), M.dark, x + w * 0.3, y0 + wh * 0.6 - 0.28, z + d / 2 + 0.08);
  }
  houseDetails(g, w, d, wh, x, z, alongX, y0, door, rh);
  return y0 + wh + rh;
}
/** Резные причелины, коньки, ставни, венцы, труба, крылечко — общие детали для всех срубов */
function houseDetails(g: G, w: number, d: number, wh: number, x: number, z: number, alongX: boolean, y0: number, door: boolean, rh: number) {
  const trim = cm(0xe6d8b0, 0.8), shut = cm(0xd9822c, 0.8), flowerP = cm(0xc23a5a, 0.7), leaf = cm(0x4f8a35, 0.9);
  // швы между венцами
  for (let i = 1; i < 5; i++) add(g, boxG(w + 0.03, 0.035, d + 0.03), M.dark, x, y0 + (wh * i) / 5, z);
  // кровля: причелины по скатам и конёк-«коник» (локальная группа повёрнута вдоль конька)
  const W = alongX ? d : w, D = alongX ? w : d;
  const gr = new THREE.Group(); gr.position.set(x, y0 + wh, z); gr.rotation.y = alongX ? PI / 2 : 0; g.add(gr);
  const half = (W + 0.8) / 2, L = Math.hypot(half, rh), ang = Math.atan2(rh, half);
  for (const sz of [-1, 1]) for (const sx of [-1, 1]) {
    add(gr, boxG(L + 0.05, 0.1, 0.07), trim, sx * half / 2, rh / 2 + 0.02, sz * ((D + 1.0) / 2 + 0.02), 0, 0, -sx * ang);
    add(gr, boxG(0.06, 0.08, 0.09), M.dark, sx * (half - 0.05), 0.05, sz * ((D + 1.0) / 2 + 0.03));
  }
  for (const sz of [-1, 1]) {
    const zz = sz * ((D + 1.0) / 2 + 0.05);
    add(gr, boxG(0.12, 0.4, 0.1), M.dark, 0, rh + 0.02, zz, sz * -0.45, 0, 0);
    add(gr, sphG(0.1, 1), M.dark, 0, rh + 0.22, zz + sz * 0.1); add(gr, boxG(0.05, 0.05, 0.18), M.dark, 0, rh + 0.2, zz + sz * 0.26);
    add(gr, boxG(0.7, 0.05, 0.05), trim, 0, rh * 0.45, zz).rotation.z = 0;
    add(gr, boxG(0.05, 0.4, 0.05), trim, 0, rh * 0.25, zz);
  }
  if (!door) return;
  // окно, ставни, наличники, ящик с цветами
  const fz = z + d / 2, wx = x + w * 0.3, wy = y0 + wh * 0.6;
  for (const sx of [-1, 1]) add(g, boxG(0.2, 0.52, 0.05), shut, wx + sx * 0.38, wy, fz + 0.05);
  add(g, boxG(0.7, 0.07, 0.1), trim, wx, wy + 0.32, fz + 0.06); add(g, boxG(0.8, 0.06, 0.16), trim, wx, wy - 0.3, fz + 0.1);
  add(g, boxG(0.05, 0.5, 0.06), M.dark, wx, wy, fz + 0.04);
  add(g, boxG(0.55, 0.12, 0.14), M.wood, wx, wy - 0.4, fz + 0.14);
  for (let i = 0; i < 4; i++) { add(g, sphG(0.07, 0), i % 2 ? flowerP : cm(0xf2d23a, 0.6), wx - 0.2 + i * 0.13, wy - 0.28, fz + 0.15); add(g, boxG(0.05, 0.1, 0.05), leaf, wx - 0.2 + i * 0.13, wy - 0.33, fz + 0.15); }
  // дверь: косяки, наличник, ручка, ступени
  const dx = x, dw = Math.min(0.95, w * 0.3);
  for (const sx of [-1, 1]) add(g, boxG(0.1, 1.5, 0.16), trim, dx + sx * (dw / 2 + 0.06), y0 + 0.78, fz + 0.06);
  add(g, boxG(dw + 0.34, 0.12, 0.18), trim, dx, y0 + 1.5, fz + 0.07); add(g, boxG(dw + 0.5, 0.06, 0.24), shut, dx, y0 + 1.6, fz + 0.1);
  add(g, sphG(0.05, 0), M.gold, dx + dw * 0.32, y0 + 0.72, fz + 0.13);
  add(g, boxG(dw + 0.3, 0.1, 0.5), M.plank, dx, y0 + 0.05, fz + 0.32); add(g, boxG(dw + 0.5, 0.1, 0.4), M.stone, dx, y0 - 0.02, fz + 0.65);
  // труба
  const cx = x - w * 0.28, cz = z - d * 0.2;
  add(g, boxG(0.5, rh + 0.7, 0.5), M.stoneDk, cx, y0 + wh + rh * 0.55, cz); add(g, boxG(0.64, 0.1, 0.64), M.stone, cx, y0 + wh + rh + 0.28, cz);
  // дрова у стены и кадка
  for (let i = 0; i < 3; i++) add(g, cylG(0.08, 0.08, 0.7, 5), M.wood, x + w / 2 + 0.2, 0.1 + i * 0.15, z + d * 0.1 + (i % 2) * 0.12, PI / 2, 0, 0);
  add(g, cylG(0.22, 0.2, 0.4, 8), M.wood, x - w / 2 - 0.35, 0.2, fz - 0.1); add(g, cylG(0.22, 0.22, 0.04, 8), M.iron, x - w / 2 - 0.35, 0.3, fz - 0.1);
}
function fence(g: G, x1: number, z1: number, x2: number, z2: number, h = 0.8) {
  const L = Math.hypot(x2 - x1, z2 - z1), n = Math.max(2, Math.round(L / 0.8));
  const ang = Math.atan2(x2 - x1, z2 - z1);
  for (let i = 0; i <= n; i++) add(g, cylG(0.06, 0.07, h, 5), M.wood, x1 + (x2 - x1) * i / n, h / 2, z1 + (z2 - z1) * i / n);
  for (const y of [h * 0.35, h * 0.75]) add(g, boxG(0.06, 0.06, L), M.wood, (x1 + x2) / 2, y, (z1 + z2) / 2, 0, ang, 0);
}
function barrel(g: G, x: number, z: number, s = 1) { add(g, cylG(0.3 * s, 0.3 * s, 0.6 * s, 8), M.wood, x, 0.3 * s, z); add(g, cylG(0.31 * s, 0.31 * s, 0.05, 8), M.iron, x, 0.15 * s, z); add(g, cylG(0.31 * s, 0.31 * s, 0.05, 8), M.iron, x, 0.45 * s, z); }
function crate(g: G, x: number, y: number, z: number, s = 0.6, ry = 0) { add(g, boxG(s, s, s), M.plank, x, y + s / 2, z, 0, ry, 0); add(g, boxG(s + 0.02, 0.06, s + 0.02), M.dark, x, y + s / 2, z, 0, ry, 0); }
function logPile(g: G, x: number, z: number, rows = 3, len = 1.6) {
  for (let r = 0; r < rows; r++) for (let i = 0; i < rows - r; i++) add(g, cylG(0.14, 0.14, len, 6), M.wood, x + (i - (rows - r - 1) / 2) * 0.3, 0.14 + r * 0.26, z, 0, 0, PI / 2);
}
function flame(g: G, x: number, y: number, z: number, s = 1) { const f = add(g, coneG(0.2 * s, 0.55 * s, 5), M.fire, x, y + 0.3 * s, z); f.castShadow = false; return f; }
function posts(g: G, w: number, d: number, h: number, x = 0, z = 0, y0 = 0) { for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(g, cylG(0.15, 0.17, h, 6), M.wood, x + sx * w / 2, y0 + h / 2, z + sz * d / 2); }

const makers: Record<string, (g: G) => void> = {
  townhall(g) {
    add(g, boxG(7.8, 0.35, 7.8), M.stone, 0, 0.17, 0);
    const top = cabin(g, 5.0, 5.4, 2.5, 0, -0.6, M.shingle, false, 0.35, false);
    // тёмные балки, резной конёк
    add(g, boxG(0.18, 1.1, 0.18), M.dark, 0.35, top + 0.15, 2.2, 0, 0, 0.55); add(g, boxG(0.18, 1.1, 0.18), M.dark, -0.35, top + 0.15, 2.2, 0, 0, -0.55);
    add(g, sphG(0.22, 1), M.gold, 0, top + 0.6, 2.2);
    for (const sx of [-1, 1]) add(g, boxG(0.12, 0.9, 0.12), M.dark, sx * 1.5, 1.2, 2.2 + 0.5);
    add(g, boxG(1.3, 1.9, 0.16), M.dark, 0, 1.3, 2.17); add(g, boxG(1.5, 0.12, 0.2), M.gold, 0, 2.3, 2.2);
    for (const sx of [-1, 1]) { add(g, boxG(0.7, 0.6, 0.12), M.win, sx * 1.8, 1.9, 2.15); add(g, boxG(0.12, 0.6, 0.7), M.win, sx * 2.55, 1.9, 0.5); add(g, boxG(0.12, 0.6, 0.7), M.win, sx * 2.55, 1.9, -1.5); }
    // крыльцо
    for (const sx of [-1, 1]) add(g, cylG(0.17, 0.2, 2.2, 7), M.wood, sx * 1.6, 1.45, 3.4);
    const pr = add(g, prismG(4.2, 0.9, 1.9), M.shingle, 0, 2.55, 3.2); pr.castShadow = true;
    add(g, boxG(3.6, 0.15, 1.8), M.plank, 0, 0.45, 3.2);
    // знамя
    add(g, cylG(0.07, 0.09, 5.2, 6), M.dark, 3.3, 2.6, 3.0);
    const flag = new THREE.Group(); flag.position.set(3.3, 4.6, 3.0); g.add(flag);
    add(flag, boxG(1.3, 1.0, 0.05), M.cloth, 0.7, 0, 0); add(flag, cylG(0.28, 0.28, 0.06, 10), M.gold, 0.7, 0, 0.03, PI / 2);
    // костёр
    for (let i = 0; i < 8; i++) add(g, sphG(0.18, 0), cm(0x888e98), Math.cos(i * PI / 4) * 0.55 + 0, 0.15, 5.2 + Math.sin(i * PI / 4) * 0.55 - 1.0 + 0.0);
    flame(g, 0, 0.1, 4.2, 1.2);
    const li = new THREE.PointLight(0xff9a40, 0.0, 14); li.position.set(0, 1.3, 4.2); g.add(li);
    g.userData.light = li;
    barrel(g, -3.2, 3.2); barrel(g, -3.7, 2.6, 0.9); crate(g, 3.0, 0.35, -3, 0.7); crate(g, -3.2, 0.35, -3, 0.7, 0.4);
    g.userData.smoke = [[1.6, top - 0.5, -1.8]];
    g.userData.update = (t: number) => { flag.rotation.y = Math.sin(t * 2) * 0.25; li.intensity = li.userData.base * (0.85 + Math.sin(t * 17) * 0.1 + Math.sin(t * 7.3) * 0.08); };
    li.userData.base = 0;
  },
  hut(g) {
    /* Русская изба в стиле low-poly: сруб с выпущенными «в обло» брёвнами, тёсовая крыша,
       сени с крылечком, резные наличники, оранжевые ставни, каменный дымарь. */
    const root = new THREE.Group(); root.position.set(0, 0, -0.35); g.add(root);
    const logA = cm(0xa8703c, 0.9), logB = cm(0x8f5c30, 0.9), logC = cm(0xb98048, 0.9);
    const trim = cm(0xe6d8b0, 0.8), shut = cm(0xe8962c, 0.8), roofM = cm(0x77716a, 0.95), roofD = cm(0x5f5a54, 0.95);
    const logs = [logA, logB, logC, logB];
    const MX = 3.4, MZ = 2.4, MZc = -0.3, y0 = 0.25, rows = 6, rl = 0.14;
    const wallH = rows * rl * 1.8 + 0.1;
    // каменный подклет
    add(root, boxG(MX + 0.25, y0, MZ + 0.25), M.stone, 0, y0 / 2, MZc);
    // сердцевина сруба (чтобы не было щелей)
    add(root, boxG(MX - 0.1, wallH, MZ - 0.1), M.dark, 0, y0 + wallH / 2, MZc);
    // венцы: длинные стены вдоль X и торцы вдоль Z, концы выпущены
    for (let i = 0; i < rows; i++) {
      const y = y0 + rl + i * rl * 1.8;
      const mat = logs[i % 4];
      for (const sz of [-1, 1]) add(root, cylG(rl, rl, MX + 0.5, 6), mat, 0, y, MZc + sz * MZ / 2, 0, 0, Math.PI / 2);
      for (const sx of [-1, 1]) add(root, cylG(rl, rl, MZ + 0.5, 6), logs[(i + 2) % 4], sx * MX / 2, y + rl * 0.9, MZc, Math.PI / 2, 0, 0);
    }
    const eaveY = y0 + wallH + 0.2;
    // двускатная тёсовая крыша, конёк вдоль X
    const rh = 1.35;
    const roof = add(root, prismG(MZ + 1.2, rh, MX + 0.7), roofM, 0, eaveY, MZc); roof.rotation.y = Math.PI / 2;
    // фронтоны (брёвна под крышей)
    for (const sx of [-1, 1]) {
      const gab = add(root, prismG(MZ + 0.2, rh * 0.82, 0.3), logB, sx * (MX / 2 - 0.05), eaveY - 0.02, MZc); gab.rotation.y = Math.PI / 2;
      // резные причелины по скату
      const L = Math.hypot((MZ + 1.2) / 2, rh);
      for (const sz of [-1, 1]) add(root, boxG(0.07, 0.11, L + 0.1), trim, sx * (MX / 2 + 0.38), eaveY + rh / 2, MZc + sz * (MZ + 1.2) / 4, sz * Math.atan2(rh, (MZ + 1.2) / 2), 0, 0);
      // окошко в фронтоне
      add(root, boxG(0.08, 0.42, 0.34), M.win, sx * (MX / 2 + 0.2), eaveY + 0.4, MZc);
      for (const sz of [-1, 1]) add(root, boxG(0.06, 0.42, 0.14), shut, sx * (MX / 2 + 0.2), eaveY + 0.4, MZc + sz * 0.26);
    }
    // охлупень — резной конёк
    add(root, cylG(0.07, 0.07, MX + 0.9, 5), M.dark, 0, eaveY + rh + 0.02, MZc, 0, 0, Math.PI / 2);
    add(root, cylG(0.1, 0.1, 0.5, 5), trim, MX / 2 + 0.5, eaveY + rh + 0.18, MZc, 0, 0, 0.2);
    for (const sz of [-1, 1]) add(root, boxG(0.1, 0.34, 0.1), trim, MX / 2 + 0.52, eaveY + rh + 0.45, MZc + sz * 0.1, sz * 0.5, 0, 0);
    // нижний козырёк над окнами лицевой стены
    const zf = MZc + MZ / 2;
    const vis = add(root, boxG(2.4, 0.07, 0.95), roofD, 0.55, y0 + wallH - 0.12, zf + 0.35); vis.rotation.x = 0.28;
    add(root, boxG(2.4, 0.06, 0.05), trim, 0.55, y0 + wallH - 0.34, zf + 0.78).rotation.x = 0.28;
    // окна с наличниками и ставнями (лицевая сторона +Z)
    for (const wx of [0.25, 1.15]) {
      const wy = y0 + wallH * 0.52;
      add(root, boxG(0.46, 0.5, 0.06), M.win, wx, wy, zf + 0.15);
      add(root, boxG(0.58, 0.07, 0.07), trim, wx, wy + 0.32, zf + 0.17);
      add(root, boxG(0.7, 0.05, 0.14), shut, wx, wy - 0.3, zf + 0.2);
      for (const sx of [-1, 1]) add(root, boxG(0.2, 0.5, 0.05), shut, wx + sx * 0.37, wy, zf + 0.17);
      add(root, boxG(0.05, 0.5, 0.06), M.dark, wx, wy, zf + 0.19);
    }
    // окно на задней стене
    add(root, boxG(0.46, 0.5, 0.06), M.win, 0.3, y0 + wallH * 0.52, MZc - MZ / 2 - 0.15);
    // сени (крыльцо) в левой части лицевой стены
    const px = -1.0, pw = 1.25, pz0 = zf, pd = 1.15, pcz = pz0 + pd / 2;
    add(root, boxG(pw + 0.35, 0.3, pd + 0.45), M.stone, px, 0.15, pcz + 0.1);
    const ph = wallH - 0.15;
    add(root, boxG(pw - 0.1, ph, pd - 0.1), M.dark, px, 0.3 + ph / 2, pcz);
    for (let i = 0; i < 5; i++) {
      const y = 0.3 + 0.14 + i * 0.25, mat = logs[(i + 1) % 4];
      for (const sx of [-1, 1]) add(root, cylG(0.12, 0.12, pd + 0.35, 6), mat, px + sx * pw / 2, y, pcz, Math.PI / 2, 0, 0);
      add(root, cylG(0.12, 0.12, pw + 0.35, 6), mat, px, y + 0.12, pz0 + pd, 0, 0, Math.PI / 2);
    }
    // крыша сеней (ридж вдоль Z)
    add(root, prismG(pw + 0.9, 0.7, pd + 0.8), roofM, px, 0.3 + ph + 0.1, pcz + 0.2);
    for (const sx of [-1, 1]) add(root, boxG(0.06, 0.1, 1.0), trim, px + sx * (pw + 0.9) / 4, 0.3 + ph + 0.1 + 0.35, pz0 + pd + 0.62, 0, 0, sx * -0.67).castShadow = false;
    add(root, boxG(0.5, 0.2, 0.06), trim, px, 0.3 + ph + 0.55, pz0 + pd + 0.62);
    // дверь
    const dz = pz0 + pd + 0.06;
    add(root, boxG(0.62, 1.15, 0.07), cm(0xc98a2c, 0.8), px, 0.3 + 0.6, dz);
    add(root, boxG(0.74, 0.07, 0.08), trim, px, 0.3 + 1.24, dz); for (const sx of [-1, 1]) add(root, boxG(0.06, 1.2, 0.08), trim, px + sx * 0.36, 0.3 + 0.62, dz);
    add(root, sphG(0.04, 0), M.dark, px + 0.2, 0.3 + 0.6, dz + 0.05);
    // ступени и перильца
    for (let i = 0; i < 3; i++) add(root, boxG(0.95, 0.1, 0.3), M.plank, px, 0.22 - i * 0.07, dz + 0.3 + i * 0.28);
    for (const sx of [-1, 1]) {
      const rx = px + sx * 0.55;
      add(root, cylG(0.04, 0.04, 0.75, 4), shut, rx, 0.62, dz + 0.2); add(root, cylG(0.04, 0.04, 0.55, 4), shut, rx, 0.3, dz + 0.95);
      add(root, boxG(0.06, 0.05, 0.9), shut, rx, 0.6, dz + 0.6, 0.38, 0, 0);
    }
    // каменная труба
    add(root, boxG(0.5, 1.1, 0.5), M.stoneDk, 1.0, eaveY + 0.95, MZc - 0.55); add(root, boxG(0.62, 0.1, 0.62), M.stone, 1.0, eaveY + 1.55, MZc - 0.55);
    // дровишки у стены
    add(root, cylG(0.08, 0.08, 0.7, 5), M.wood, 1.2, 0.3, zf + 0.8, 0, 0, Math.PI / 2); add(root, cylG(0.08, 0.08, 0.7, 5), M.wood, 1.2, 0.46, zf + 0.8, 0, 0, Math.PI / 2);
    g.userData.smoke = [[1.0, eaveY + 1.8, MZc - 0.55 - 0.35]];
  },
  manor(g) {
    cabin(g, 4.6, 3.0, 1.9, -0.3, -0.8, M.thatch, true);
    const top = cabin(g, 2.6, 2.6, 2.7, 1.5, 1.2, M.shingle, false, 0);
    add(g, boxG(2.8, 0.14, 0.9), M.plank, 1.5, 1.6, 2.7); add(g, boxG(0.2, 0.2, 0.2), M.dark, 1.5, 2.2, 2.55);
    add(g, boxG(0.8, 0.5, 0.12), M.win, 1.5, 2.2, 2.55);
    fence(g, -2.7, 2.6, -0.2, 2.6); fence(g, -2.7, 2.6, -2.7, -2.4); fence(g, 2.7, -2.4, 2.7, 0.0);
    barrel(g, -1.9, 1.9); crate(g, -1.2, 0, 2.0);
    add(g, boxG(0.5, 1.6, 0.5), M.stoneDk, -1.4, 2.3, -1.2);
    g.userData.smoke = [[-1.4, 3.1, -1.2]];
    void top;
  },
  craft(g) {
    const top = cabin(g, 3.2, 3.0, 1.8, -0.9, -0.4, M.thatch, true);
    // навес кузни
    posts(g, 2.0, 2.2, 1.6, 2.0, 0.6);
    const r = add(g, prismG(2.6, 0.8, 3.0), M.shingle, 2.0, 1.6, 0.6); r.rotation.y = PI / 2;
    add(g, boxG(0.9, 0.5, 0.7), M.stoneDk, 2.3, 0.25, -0.2); add(g, boxG(0.5, 0.1, 0.4), M.fire, 2.3, 0.52, -0.2);
    add(g, boxG(0.4, 0.4, 0.3), M.iron, 1.6, 0.75, 1.1); add(g, cylG(0.2, 0.25, 0.55, 6), M.wood, 1.6, 0.28, 1.1);
    const stone = add(g, cylG(0.4, 0.4, 0.14, 10), M.stoneDk, -1.6, 0.6, 1.6, 0, 0, PI / 2); stone.rotation.set(0, 0, PI / 2);
    add(g, boxG(0.1, 0.6, 0.1), M.wood, -1.6, 0.3, 1.6);
    barrel(g, 0.8, 2.0); crate(g, 0.2, 0, 2.1, 0.5);
    g.userData.smoke = [[2.3, 2.4, -0.2]]; void top;
  },
  farm(g) {
    add(g, boxG(5.6, 0.12, 5.6), M.soil, 0, 0.06, 0);
    const crops: THREE.MeshStandardMaterial[] = [];
    for (let i = 0; i < 7; i++) {
      const cmat = new THREE.MeshStandardMaterial({ color: 0x6aa83a, roughness: 0.9, flatShading: true }); crops.push(cmat);
      add(g, boxG(3.9, 0.42, 0.34), cmat, 0.6, 0.3, -2.3 + i * 0.75);
      for (let j = 0; j < 6; j++) add(g, coneG(0.12, 0.4, 4), cmat, -1.1 + j * 0.65, 0.65, -2.3 + i * 0.75);
    }
    cabin(g, 1.6, 1.8, 1.2, -2.2, -2.0, M.thatch, false, 0.1);
    add(g, cylG(0.05, 0.05, 1.5, 4), M.wood, 2.5, 0.8, 2.3); add(g, boxG(1.0, 0.07, 0.07), M.wood, 2.5, 1.2, 2.3); add(g, sphG(0.17, 1), M.hay, 2.5, 1.65, 2.3); add(g, coneG(0.25, 0.3, 6), M.dark, 2.5, 1.9, 2.3);
    fence(g, -2.7, 2.7, 1.9, 2.7); fence(g, -2.7, 2.7, -2.7, 0.0);
    g.userData.crops = crops;
  },
  lodge(g) {
    cabin(g, 3.6, 3.0, 1.8, -0.6, -0.3, M.thatch, false);
    for (const s of [-1, 1]) add(g, cylG(0.05, 0.05, 1.0, 4), M.white, -0.6 + s * 0.3, 3.2, 1.25, 0, 0, -s * 0.5);
    add(g, sphG(0.2, 1), M.white, -0.6, 2.7, 1.3);
    posts(g, 1.4, 1.0, 1.7, 2.3, 0.9);
    add(g, boxG(1.6, 0.08, 0.08), M.wood, 2.3, 1.65, 0.4);
    for (let i = 0; i < 3; i++) add(g, boxG(0.4, 0.6, 0.04), cm([0x9a6a44, 0xb8865a, 0x7a7f88][i]), 1.8 + i * 0.5, 1.3, 0.4);
    barrel(g, -2.4, 1.8); add(g, boxG(0.9, 0.6, 0.05), cm(0x7a7f88), -2.5, 1.2, 1.2, 0, PI / 2, 0);
    g.userData.smoke = [[0.5, 3.2, -1.0]];
  },
  sawmill(g) {
    posts(g, 4.6, 3.0, 2.2, 0, 0);
    const r = add(g, prismG(4.0, 1.2, 5.4), M.thatch, 0, 2.2, 0); r.rotation.y = PI / 2;
    add(g, boxG(3.6, 0.3, 0.7), M.plank, 0, 0.7, 0.2); add(g, boxG(0.4, 0.5, 1.6), M.wood, -1.4, 0.35, 0.2); add(g, boxG(0.4, 0.5, 1.6), M.wood, 1.4, 0.35, 0.2);
    const saw = add(g, cylG(0.7, 0.7, 0.05, 14), M.iron, 0.3, 1.2, 0.2, 0, 0, PI / 2); saw.rotation.set(0, 0, PI / 2);
    saw.rotation.order = 'XYZ';
    add(g, cylG(0.14, 0.14, 0.7, 8), M.wood, 0, 0.95, 0.2, 0, 0, PI / 2);
    logPile(g, 0, 2.3, 4, 2.2); logPile(g, -2.8, -1.8, 3, 1.4);
    add(g, boxG(1.4, 0.3, 0.7), M.hay, 2.2, 0.2, 1.8);
    g.userData.update = (t: number) => { saw.rotation.x = t * 8; };
  },
  pier(g) {
    cabin(g, 2.4, 2.2, 1.5, -1.6, -0.9, M.thatch, false);
    add(g, boxG(1.8, 0.16, 4.6), M.plank, 1.2, 0.2, 0.8);
    for (let i = 0; i < 4; i++) { add(g, cylG(0.1, 0.1, 0.9, 5), M.dark, 0.4, 0.25, -1.0 + i * 1.3); add(g, cylG(0.1, 0.1, 0.9, 5), M.dark, 2.0, 0.25, -1.0 + i * 1.3); }
    const boat = add(g, boxG(0.9, 0.3, 2.1), M.wood, 2.7, 0.15, 1.8); add(g, boxG(0.7, 0.1, 1.8), M.dark, 2.7, 0.3, 1.8); boat.rotation.y = 0.1;
    posts(g, 1.4, 0.2, 1.7, -1.6, 1.4); add(g, boxG(1.4, 1.0, 0.04), cm(0x8aa070), -1.6, 1.2, 1.4);
    barrel(g, -0.2, 1.5); crate(g, -0.4, 0, 2.0, 0.5);
    g.userData.smoke = [[-1.0, 2.8, -1.4]];
  },
  quarry(g) {
    cabin(g, 2.0, 2.0, 1.3, -1.9, -0.9, M.thatch, false);
    for (let i = 0; i < 3; i++) add(g, boxG(1.0, 0.5, 0.7), M.stone, 1.0 + (i % 2) * 0.2, 0.25 + i * 0.5, 0.6 - i * 0.1, 0, i * 0.1, 0);
    add(g, boxG(1.4, 0.5, 0.9), M.stone, 1.9, 0.25, -1.4, 0, 0.3, 0);
    // кран
    add(g, cylG(0.08, 0.1, 3.0, 5), M.wood, 0.4, 1.5, 2.0, 0, 0, 0.3); add(g, cylG(0.08, 0.1, 3.0, 5), M.wood, 1.4, 1.5, 2.0, 0, 0, -0.3);
    add(g, boxG(2.6, 0.14, 0.14), M.dark, 0.9, 2.9, 2.0); add(g, cylG(0.015, 0.015, 1.3, 3), M.white, 1.5, 2.2, 2.0); add(g, boxG(0.6, 0.45, 0.45), M.stone, 1.5, 1.35, 2.0);
    for (let i = 0; i < 6; i++) add(g, sphG(0.2 + (i % 3) * 0.08, 0), cm(0x93a2b6), -0.5 + i * 0.35, 0.2, 2.4 + (i % 2) * 0.3);
  },
  mine(g) {
    const m = add(g, sphG(2.6, 1), cm(0x7a6e66), 0, 0.2, -0.7); m.scale.set(1.3, 0.85, 1); m.rotation.y = 0.5;
    add(g, sphG(1.3, 0), cm(0x6a5e56), 2.2, 0.4, -1.2).scale.set(1, 0.8, 1);
    add(g, boxG(1.5, 1.5, 0.5), cm(0x120e0c), 0, 0.85, 1.35);
    for (const s of [-1, 1]) add(g, boxG(0.2, 1.7, 0.2), M.wood, s * 0.85, 0.85, 1.55);
    add(g, boxG(2.2, 0.22, 0.28), M.wood, 0, 1.75, 1.55); add(g, boxG(1.0, 0.12, 0.2), M.wood, 0, 1.55, 1.6, 0, 0, 0.5);
    add(g, boxG(0.9, 0.5, 0.7), M.iron, 1.9, 0.5, 2.2); for (const s of [-1, 1]) add(g, cylG(0.17, 0.17, 0.08, 8), M.dark, 1.9 + s * 0.2, 0.2, 2.6, PI / 2, 0, 0);
    for (let i = 0; i < 3; i++) add(g, sphG(0.2, 0), cm(0xc86a2c, 0.5, 0x5a2008, 0.4), 1.8 + i * 0.15, 0.85, 2.2);
    add(g, cylG(0.05, 0.05, 1.6, 4), M.wood, -1.6, 0.8, 2.2); add(g, sphG(0.14, 1), M.fire, -1.6, 1.65, 2.2);
    add(g, boxG(2, 0.1, 0.3), M.dark, 0, 0.08, 2.4);
  },
  apiary(g) {
    fence(g, -1.8, 1.8, 1.8, 1.8); fence(g, -1.8, -1.8, 1.8, -1.8); fence(g, -1.8, -1.8, -1.8, 1.8); fence(g, 1.8, -1.8, 1.8, 0.4);
    for (const [x, z] of [[-0.9, -0.6], [0.7, -0.7], [-0.7, 0.8], [0.9, 0.7]]) {
      add(g, cylG(0.35, 0.4, 0.9, 7), cm(0xc8903a), x, 0.55, z); add(g, coneG(0.5, 0.35, 7), M.hay, x, 1.18, z);
      add(g, cylG(0.04, 0.04, 0.3, 4), M.dark, x, 0.18, z + 0.35); add(g, boxG(0.5, 0.05, 0.15), M.wood, x, 0.12, z + 0.3);
      add(g, cylG(0.06, 0.08, 0.2, 4), M.wood, x, 0.1, z);
    }
    for (let i = 0; i < 9; i++) add(g, sphG(0.1, 0), cm([0xf05a8a, 0xffd23a, 0xffffff][i % 3]), -1.5 + (i % 3) * 1.5, 0.15, 1.3 + (i % 3) * 0.1 - Math.floor(i / 3) * 2.5);
  },
  market(g) {
    add(g, boxG(5.6, 0.25, 5.6), M.plank, 0, 0.12, 0);
    const stall = (x: number, z: number, ry: number, a: number, b: number) => {
      const s = new THREE.Group(); s.position.set(x, 0.25, z); s.rotation.y = ry; g.add(s);
      posts(s, 2.0, 1.2, 2.0, 0, 0);
      for (let i = 0; i < 6; i++) add(s, boxG(0.34, 0.08, 1.7), cm(i % 2 ? a : b), -0.85 + i * 0.34, 2.05 + 0.0, 0, -0.25, 0, 0).rotation.set(0.0, 0, 0);
      add(s, boxG(2.0, 0.6, 0.6), M.plank, 0, 0.5, 0.2);
      for (let i = 0; i < 4; i++) add(s, sphG(0.14, 0), cm([0xd8402a, 0xf2b33a, 0x8aba3a, 0xb88a58][i]), -0.6 + i * 0.4, 0.9, 0.2);
    };
    stall(-1.6, -1.6, 0, 0xb3302a, 0xeee6d4); stall(1.7, -1.6, 0, 0x2a5aa0, 0xeee6d4); stall(0, 2.0, PI, 0xd0a030, 0xeee6d4);
    barrel(g, -2.2, 1.2); barrel(g, 2.3, 0.8); crate(g, 2.3, 0.25, 1.6, 0.5); crate(g, -2.3, 0.25, 2.2, 0.6, 0.3);
    add(g, cylG(0.3, 0.3, 0.6, 8), M.stone, 0, 0.55, 0); add(g, cylG(0.05, 0.05, 1.3, 5), M.wood, 0, 1.0, 0); add(g, boxG(0.6, 0.4, 0.05), M.cloth, 0.3, 1.5, 0);
  },
  warehouse(g) {
    cabin(g, 4.8, 3.0, 2.0, -0.2, -0.3, M.thatch, true);
    add(g, boxG(1.8, 1.6, 0.14), M.dark, 0, 0.9, 1.25); add(g, boxG(0.1, 1.6, 0.16), M.iron, 0, 0.9, 1.28);
    crate(g, 2.2, 0, 1.9, 0.7); crate(g, 2.2, 0.7, 1.9, 0.55, 0.3); crate(g, 1.5, 0, 2.2, 0.6); barrel(g, -2.2, 2.0); barrel(g, -2.7, 1.5, 0.9);
    for (let i = 0; i < 3; i++) add(g, sphG(0.3, 1), cm(0xc8b890), -1.2 + i * 0.5, 0.25, 2.3);
    logPile(g, -2.8, -1.5, 2, 1.2);
  },
  barracks(g) {
    cabin(g, 5.0, 3.0, 2.0, 0, -0.8, M.shingle, true);
    for (const x of [-1.6, 1.6]) {
      add(g, cylG(0.07, 0.07, 1.7, 5), M.wood, x, 0.85, 2.3); add(g, boxG(0.9, 0.08, 0.08), M.wood, x, 1.4, 2.3);
      add(g, sphG(0.22, 1), M.hay, x, 1.85, 2.3); add(g, cylG(0.2, 0.2, 0.05, 8), cm(0x8a5a30), x + 0.0, 1.2, 2.4, PI / 2, 0, 0);
    }
    for (let i = 0; i < 4; i++) { add(g, cylG(0.03, 0.03, 2.0, 4), M.wood, -2.6 + i * 0.2, 1.0, 2.2, 0, 0, -0.18); add(g, coneG(0.06, 0.2, 4), M.iron, -2.6 + i * 0.2 - 0.18, 2.0, 2.2, 0, 0, 0.18); }
    add(g, cylG(0.07, 0.09, 3.6, 6), M.dark, 2.7, 1.8, -2.3); add(g, boxG(0.95, 1.3, 0.05), M.cloth, 3.2, 3.0, -2.3); add(g, cylG(0.22, 0.22, 0.06, 8), M.gold, 3.2, 3.0, -2.27, PI / 2, 0, 0);
    fence(g, -2.8, 2.9, 2.8, 2.9, 1.0);
    g.userData.smoke = [[1.5, 3.4, -0.8]];
  },
  armory(g) {
    const top = cabin(g, 3.4, 3.0, 1.9, -0.7, -0.5, M.shingle, true);
    add(g, boxG(0.7, 2.8, 0.7), M.stoneDk, 0.4, 1.4, -1.6); add(g, boxG(0.5, 0.3, 0.1), M.fire, 0.4, 0.5, -1.2);
    add(g, boxG(0.9, 0.5, 0.6), M.stoneDk, 2.1, 0.25, -0.4); add(g, boxG(0.6, 0.12, 0.4), M.fire, 2.1, 0.55, -0.4);
    add(g, cylG(0.22, 0.28, 0.5, 6), M.wood, 1.7, 0.25, 1.4); add(g, boxG(0.5, 0.18, 0.28), M.iron, 1.7, 0.6, 1.4); add(g, coneG(0.14, 0.4, 4), M.iron, 2.05, 0.6, 1.4, 0, 0, -PI / 2);
    for (let i = 0; i < 3; i++) { add(g, cylG(0.4, 0.4, 0.06, 9), cm([0xb3302a, 0x2a5aa0, 0xd0a030][i]), -2.5 + i * 0.5, 1.0, 1.7, PI / 2, 0, 0); add(g, boxG(0.06, 1.0, 0.06), M.wood, -2.5 + i * 0.5, 0.5, 1.5); }
    add(g, boxG(1.6, 0.1, 0.1), M.wood, -2.0, 0.3, 1.5);
    barrel(g, -0.5, 1.9); g.userData.smoke = [[0.4, 2.95, -1.6]]; void top;
  },
  stable(g) {
    cabin(g, 4.6, 3.0, 1.8, 0, -1.4, M.thatch, true);
    add(g, boxG(2.2, 1.4, 0.1), cm(0x120e0c), 0, 0.8, 0.05);
    fence(g, -2.7, 0.3, -2.7, 3.0); fence(g, 2.7, 0.3, 2.7, 3.0); fence(g, -2.7, 3.0, 2.7, 3.0);
    const horse = new THREE.Group(); horse.position.set(0.6, 0, 1.9); horse.rotation.y = 0.5; g.add(horse);
    add(horse, boxG(0.5, 0.55, 1.3), cm(0x6a3a1e), 0, 1.1, 0); add(horse, boxG(0.28, 0.65, 0.3), cm(0x6a3a1e), 0, 1.6, 0.6, 0.4); add(horse, boxG(0.22, 0.25, 0.5), cm(0x6a3a1e), 0, 1.85, 0.85);
    for (const [x, z] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) add(horse, boxG(0.12, 0.85, 0.12), cm(0x4a2a14), x * 0.18, 0.42, z * 0.5);
    add(horse, boxG(0.12, 0.5, 0.2), cm(0x1a1008), 0, 1.65, 0.45, 0.4); add(horse, boxG(0.1, 0.1, 0.5), cm(0x1a1008), 0, 1.1, -0.8, -0.8);
    add(g, boxG(1.2, 0.7, 0.9), M.hay, -1.8, 0.35, 2.0); add(g, boxG(0.9, 0.5, 0.7), M.hay, -1.6, 0.95, 2.0);
    g.userData.smoke = [];
    g.userData.update = (t: number) => { horse.children[2].rotation.x = Math.sin(t * 0.8) * 0.1; };
  },
  tower(g) {
    add(g, boxG(2.4, 0.5, 2.4), M.stone, 0, 0.25, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(g, cylG(0.14, 0.2, 5.4, 6), M.wood, sx * 0.85, 3.1, sz * 0.85, -sz * 0.04, 0, sx * 0.04);
    for (const y of [1.5, 3.0]) { add(g, boxG(1.9, 0.12, 0.12), M.dark, 0, y, 0.8); add(g, boxG(1.9, 0.12, 0.12), M.dark, 0, y, -0.8); add(g, boxG(0.12, 0.12, 1.9), M.dark, 0.8, y, 0); add(g, boxG(0.12, 0.12, 1.9), M.dark, -0.8, y, 0); }
    add(g, boxG(2.5, 0.22, 2.5), M.plank, 0, 5.5, 0);
    for (const [x, z, w, d] of [[0, 1.2, 2.5, 0.1], [0, -1.2, 2.5, 0.1], [1.2, 0, 0.1, 2.5], [-1.2, 0, 0.1, 2.5]]) add(g, boxG(w, 0.75, d), M.log, x, 5.95, z);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(g, cylG(0.1, 0.1, 1.5, 5), M.dark, sx * 1.1, 6.2, sz * 1.1);
    add(g, coneG(2.0, 1.4, 4), M.shingle, 0, 7.6, 0, 0, PI / 4, 0);
    add(g, cylG(0.04, 0.04, 1.0, 4), M.dark, 0, 8.6, 0); add(g, boxG(0.7, 0.4, 0.04), M.cloth, 0.38, 8.8, 0);
    add(g, boxG(0.12, 5, 0.5), M.wood, 0, 2.8, 0.95, 0.1, 0, 0);
  },
  palisade(g) {
    for (let i = 0; i < 5; i++) { const h = 2.1 + (i % 2) * 0.25; add(g, cylG(0.2, 0.22, h + 0.5, 6), M.log, -0.8 + i * 0.4, (h - 0.5) / 2, 0); /* столбы врыты в землю на 0,5 — на склоне не «висят» */ add(g, coneG(0.2, 0.4, 6), M.log, -0.8 + i * 0.4, h + 0.2, 0); }
    add(g, boxG(2.0, 0.1, 0.1), M.dark, 0, 0.8, 0.22); add(g, boxG(2.0, 0.1, 0.1), M.dark, 0, 1.5, 0.22);
  },
  gate(g) {
    for (const s of [-1, 1]) { add(g, cylG(0.28, 0.3, 3.9, 7), M.log, s * 1.75, 1.45, 0); add(g, coneG(0.28, 0.5, 7), M.log, s * 1.75, 3.65, 0); }
    add(g, boxG(3.9, 0.38, 0.38), M.dark, 0, 3.0, 0);
    add(g, sphG(0.22, 1), cm(0xe8e0d0), 0, 3.5, 0);
    add(g, prismG(4.0, 0.7, 0.9), M.shingle, 0, 3.1, 0).rotation.set(0, 0, 0);
    for (const s of [-1, 1]) { const d = add(g, boxG(1.3, 2.4, 0.14), M.plank, s * 0.75, 1.3, 0.35, 0, -s * 0.5, 0); add(g, boxG(1.3, 0.1, 0.16), M.iron, s * 0.75, 0.6, 0.38, 0, -s * 0.5, 0); void d; }
  },
  idol(g) {
    for (let i = 0; i < 8; i++) add(g, sphG(0.35, 0), cm(0x8f959c), Math.cos(i * PI / 4) * 1.75, 0.25, Math.sin(i * PI / 4) * 1.75).scale.set(1, 0.7, 1);
    const cols = [0xb3302a, 0xd0a030, 0x2a5aa0, 0x3a8a4a];
    for (let i = 0; i < 4; i++) {
      const a = i * PI / 2 + PI / 4, x = Math.cos(a) * 1.2, z = Math.sin(a) * 1.2;
      const id = add(g, cylG(0.22, 0.28, 2.0 + (i % 2) * 0.5, 6), M.wood, x, 1.0 + (i % 2) * 0.25, z); id.rotation.y = -a + PI / 2;
      add(g, boxG(0.3, 0.3, 0.2), cm(0x6a4424), x, 2.1 + (i % 2) * 0.5, z); add(g, coneG(0.25, 0.35, 4), M.dark, x, 2.45 + (i % 2) * 0.5, z, 0, PI / 4, 0);
      add(g, boxG(0.34, 0.1, 0.3), cm(cols[i]), x, 1.5, z); add(g, boxG(0.34, 0.1, 0.3), cm(cols[(i + 1) % 4]), x, 1.0, z);
      add(g, sphG(0.05, 0), M.rune, x * 1.0, 2.2 + (i % 2) * 0.5, z + 0.12);
    }
    flame(g, 0, 0.05, 0, 1.3);
    for (let i = 0; i < 6; i++) add(g, sphG(0.15, 0), cm(0x777e88), Math.cos(i * 1.05) * 0.5, 0.12, Math.sin(i * 1.05) * 0.5);
    const rune = add(g, sphG(0.1, 0), M.rune, 0, 3.2, 0);
    g.userData.update = (t: number) => { rune.position.y = 3.2 + Math.sin(t * 2) * 0.2; };
  },
  shrine(g) {
    add(g, boxG(5.8, 0.3, 5.8), M.stone, 0, 0.15, 0); add(g, boxG(4.6, 0.3, 4.6), M.stone, 0, 0.45, 0);
    add(g, cylG(1.6, 1.8, 2.0, 8), M.log, 0, 1.6, 0); add(g, boxG(0.9, 1.4, 0.14), M.dark, 0, 1.3, 1.72); add(g, boxG(0.9, 0.12, 0.2), M.gold, 0, 2.0, 1.72);
    for (let i = 0; i < 8; i++) add(g, boxG(0.12, 0.5, 0.05), M.rune, Math.cos(i * PI / 4 + 0.4) * 1.7, 1.9, Math.sin(i * PI / 4 + 0.4) * 1.7).rotation.y = -(i * PI / 4 + 0.4) + PI / 2;
    add(g, coneG(2.1, 2.8, 8), M.shingle, 0, 3.9, 0); add(g, cylG(2.1, 2.1, 0.12, 8), M.dark, 0, 2.62, 0);
    add(g, coneG(0.8, 0.9, 8), M.shingle, 0, 5.3, 0); add(g, sphG(0.2, 1), M.gold, 0, 5.9, 0); add(g, boxG(0.06, 0.6, 0.06), M.gold, 0, 6.3, 0); add(g, boxG(0.4, 0.06, 0.06), M.gold, 0, 6.35, 0);
    for (const s of [-1, 1]) { add(g, cylG(0.2, 0.25, 1.2, 6), M.stoneDk, s * 2.2, 1.1, 2.3); add(g, cylG(0.3, 0.2, 0.2, 7), M.iron, s * 2.2, 1.8, 2.3); flame(g, s * 2.2, 1.85, 2.3, 0.9); }
    const orb = add(g, sphG(0.16, 1), M.rune, 0, 3.2, 1.9);
    g.userData.update = (t: number) => { orb.position.y = 3.2 + Math.sin(t * 2) * 0.12; };
  },
  volkhvhut(g) {
    const hutG = new THREE.Group(); g.add(hutG);
    for (const s of [-1, 1]) {
      add(hutG, cylG(0.14, 0.18, 1.5, 5), cm(0xd8a84a), s * 0.7, 0.85, 0, 0, 0, s * 0.1);
      for (let i = -1; i <= 1; i++) add(hutG, boxG(0.1, 0.1, 0.5), cm(0xd8a84a), s * 0.75 + i * 0.1, 0.1, 0.25, 0, i * 0.4, 0);
    }
    cabin(hutG, 2.4, 2.4, 1.5, 0, 0, M.thatch, false, 1.6);
    add(hutG, boxG(0.8, 1.4, 0.1), M.plank, 0, 1.0, 1.9, -0.6, 0, 0);
    for (let i = 0; i < 3; i++) add(g, cylG(0.04, 0.05, 0.9 - i * 0.2, 4), M.wood, 0, 0.3, 0);
    add(g, cylG(0.4, 0.5, 0.5, 8), M.iron, 1.8, 0.4, 1.8); add(g, cylG(0.36, 0.36, 0.06, 8), cm(0x5aff7a, 0.3, 0x2aff4a, 1), 1.8, 0.66, 1.8);
    for (let i = 0; i < 3; i++) add(g, boxG(0.08, 0.4, 0.08), M.wood, 1.5 + i * 0.3, 0.2, 1.4);
    for (const [x, z] of [[-1.5, 1.8], [-1.0, 1.9], [-2.0, 1.4]]) { add(g, cylG(0.04, 0.04, 1.2, 4), M.wood, x, 0.6, z); add(g, sphG(0.14, 1), M.white, x, 1.3, z); }
    for (let i = 0; i < 4; i++) add(hutG, boxG(0.06, 0.4, 0.06), cm(0x4a8a3a), -0.9 + i * 0.4, 2.0, 1.25);
    g.userData.smoke = [[0.7, 4.0, -0.5]];
    g.userData.update = (t: number) => { hutG.position.y = Math.abs(Math.sin(t * 1.2)) * 0.05; };
  },
};

const extras: Record<string, (g: G) => void> = {
  townhall(g) {
    const trim = cm(0xe6d8b0, 0.8);
    // резные «кони» на коньке, красные стяги по фасаду, факелы и резные столбы
    for (const sz of [-1, 1]) {
      const z = -0.6 + sz * 3.0, y = 3.7;
      add(g, boxG(0.22, 0.9, 0.2), M.dark, 0, y + 0.35, z, sz * -0.4, 0, 0);
      add(g, sphG(0.22, 1), M.dark, 0, y + 0.85, z + sz * 0.22).scale.set(0.8, 1, 1.5);
      add(g, boxG(0.1, 0.1, 0.3), M.dark, 0, y + 0.82, z + sz * 0.55);
      add(g, boxG(0.06, 0.2, 0.06), M.gold, 0, y + 1.1, z + sz * 0.18, 0.3, 0, 0);
    }
    for (const sx of [-1.3, 1.3]) { add(g, boxG(0.5, 1.5, 0.05), M.cloth, sx, 1.7, 2.22); add(g, boxG(0.2, 0.2, 0.06), trim, sx, 1.9, 2.25, 0, 0, PI / 4); add(g, boxG(0.56, 0.06, 0.08), M.dark, sx, 2.48, 2.24); }
    for (const sx of [-1, 1]) { add(g, cylG(0.05, 0.05, 1.4, 5), M.wood, sx * 2.9, 0.9, 4.9); flame(g, sx * 2.9, 1.5, 4.9, 0.6); }
    for (let i = 0; i < 5; i++) add(g, boxG(0.25, 0.12, 0.22), M.dark, -1.6 + i * 0.8, 2.52, 2.4);
    for (let i = 0; i < 4; i++) add(g, boxG(3.2 - i * 0.2, 0.12, 0.35), M.stone, 0, 0.1 + 0.1 * (3 - i) + 0.0, 4.35 + i * 0.3 - 0.2);
  },
  hut(g) {
    // грядка, колодец-журавль и сушёные травы — обжитой двор
    add(g, boxG(1.3, 0.12, 0.7), M.soil, 1.35, 0.06, 1.55);
    for (let i = 0; i < 5; i++) { add(g, coneG(0.1, 0.35, 4), M.green, 0.9 + i * 0.22, 0.28, 1.55); }
    add(g, cylG(0.05, 0.05, 1.5, 4), M.wood, -2.1, 0.75, 1.3); add(g, boxG(1.4, 0.05, 0.05), M.wood, -1.8, 1.45, 1.3, 0, 0, 0.18); add(g, cylG(0.12, 0.1, 0.2, 6), M.wood, -1.15, 1.2, 1.3);
    for (let i = 0; i < 4; i++) add(g, cylG(0.02, 0.02, 0.28, 3), cm([0x6a8a3a, 0xb8a050, 0x8a6a9a, 0x6a8a3a][i]), -0.55 + i * 0.12, 1.55, 0.88);
  },
  manor(g) {
    const trim = cm(0xe6d8b0, 0.8);
    // галерея-гульбище с резными столбами на башенной части, стяг, колодец
    for (let i = 0; i < 6; i++) add(g, cylG(0.05, 0.05, 0.6, 4), trim, 0.3 + i * 0.48, 1.9, 2.9);
    add(g, boxG(2.8, 0.07, 0.07), trim, 1.5, 2.22, 2.9); add(g, boxG(2.8, 0.07, 0.07), trim, 1.5, 1.62, 2.9);
    for (const sx of [0.1, 2.9]) add(g, cylG(0.1, 0.12, 2.2, 6), M.dark, sx, 1.1, 2.9);
    add(g, boxG(0.5, 1.2, 0.05), M.cloth, 2.7, 4.0, 1.2); add(g, cylG(0.04, 0.04, 2.0, 4), M.dark, 2.4, 3.8, 1.2);
    add(g, cylG(0.4, 0.45, 0.5, 8), M.stone, -2.4, 0.25, 2.1); for (const sx of [-1, 1]) add(g, cylG(0.04, 0.04, 1.0, 4), M.wood, -2.4 + sx * 0.4, 0.9, 2.1);
    add(g, boxG(1.0, 0.06, 0.9), M.wood, -2.4, 1.45, 2.1, 0.4, 0, 0);
    for (let i = 0; i < 6; i++) add(g, sphG(0.14, 0), cm([0xd8402a, 0xf2b33a, 0xf05a8a][i % 3]), -0.8 + i * 0.35, 0.15, 3.0);
  },
  craft(g) {
    for (let i = 0; i < 3; i++) add(g, boxG(0.9, 0.05, 0.05), M.wood, -2.5, 0.5 + i * 0.4, 1.9);
    for (const sx of [-1, 1]) add(g, cylG(0.04, 0.04, 1.3, 4), M.wood, -2.5 + sx * 0.45, 0.65, 1.9);
    add(g, boxG(0.9, 0.5, 0.05), cm(0xb8865a), -2.5, 0.95, 1.9); add(g, boxG(0.7, 0.05, 0.4), M.plank, 2.0, 0.9, 1.7);
    for (let i = 0; i < 4; i++) add(g, boxG(0.06, 0.3, 0.06), M.iron, 1.8 + i * 0.12, 1.1, 1.7, 0.2, 0, i * 0.2);
    add(g, boxG(0.9, 0.5, 0.05), M.dark, 0.2, 2.35, 1.6); add(g, boxG(0.3, 0.12, 0.06), M.gold, 0.2, 2.35, 1.64);
  },
};
/* ---------- собственные GLB-здания ---------- */
const GLB_FILE: Record<string, string> = {
  townhall: 'grad', hut: 'izba', manor: 'usad', craft: 'remes', farm: 'ferma', lodge: 'ohot', sawmill: 'lesop', pier: 'ribak', warehouse: 'sklad', barracks: 'kazar', armory: 'oruj',
  stable: 'konush', market: 'rinok', quarry: 'kamenol', mine: 'rudn', apiary: 'paseka', tower: 'dozor',
  // магия: Капище, Святилище, Изба волхва (public/models/kapish.glb, svyat.glb, volhv.glb)
  idol: 'kapish', shrine: 'svyat', volkhvhut: 'volhv',
  // ограда на границах районов (public/models/chastokol.glb, vorota.glb)
  palisade: 'chastokol', gate: 'vorota',
  // лагерь разбойников: один GLB, разрезанный на узлы (см. campPiece)
  tradepier: 'rinok',
  campTowerL: 'razboi-camp', campTowerR: 'razboi-camp', campTentA: 'razboi-camp', campTentB: 'razboi-camp', campFire: 'razboi-camp', campTable: 'razboi-camp', campCrates: 'razboi-camp', campProps: 'razboi-camp',
};
const CAMP_NODE: Record<string, string> = { campTowerL: 'towerL', campTowerR: 'towerR', campTentA: 'tentA', campTentB: 'tentB', campFire: 'fire', campTable: 'table', campCrates: 'crates', campProps: 'props' };
/** Кусок лагеря разбойников: узел razboi-camp.glb со своим материалом (зимой — снег на крышах, как у остальных зданий). Пивот — центр куска на земле. */
function campPiece(id: string): G | null {
  const gl = gltfOf('razboi-camp'); if (!gl) return null;
  const src = gl.scene.getObjectByName(CAMP_NODE[id]); if (!src) return null;
  const g = new THREE.Group(), m = src.clone(true); m.position.set(0, 0, 0); g.add(m);
  g.traverse(o => {
    const me = o as THREE.Mesh; if (!me.isMesh) return;
    const mat = (me.material as THREE.MeshStandardMaterial).clone(); mat.emissiveMap = null; mat.emissiveIntensity = 0; patchGlbMaterial(mat, false);
    me.material = mat; me.castShadow = true; me.receiveShadow = true;
  });
  addShadowTwins(g);
  return g;
}
/** Часть декорации карты «Тёмные Скалы» (гора рудника без дерева / её деревянные детали) — масштаб k, пивот в центре по x/z и посередине по высоте (см. mountain.ts) */
setSceneryFactory((file, k) => {
  const gl = gltfOf(file); if (!gl) return null;
  const g = new THREE.Group(), m = gl.scene.clone(true); m.scale.multiplyScalar(k); g.add(m);
  g.traverse(o => {
    const me = o as THREE.Mesh; if (!me.isMesh) return;
    const mat = (me.material as THREE.MeshStandardMaterial).clone(); mat.emissiveMap = null; mat.emissiveIntensity = 0; patchGlbMaterial(mat, false);
    me.material = mat; me.castShadow = true; me.receiveShadow = true;
  });
  addShadowTwins(g);
  return g;
});
/** Растяжение модели по высоте относительно «родных» пропорций файла (1 — без растяжения).
 *  Ограда стала заметно ниже прежней процедурной (частокол был ≈ 2.9 ед., ворота ≈ 4.1): теперь частокол ≈ 1.5, ворота ≈ 2.3 ед.
 *  (крестьянин ≈ 1.05). Хотите ещё ниже / выше — меняйте эти числа. */
const GLB_HEIGHT_MUL: Record<string, number> = { palisade: 1.2, gate: 1.0 };
/** дымоходы: [x, y, z] в долях габарита (ширина, высота, глубина) от центра, у основания — y=0 */
const GLB_SMOKE: Record<string, number[][]> = {
  townhall: [[-0.12, 0.92, -0.2]], hut: [[-0.1, 0.98, -0.12]], manor: [[-0.12, 0.95, -0.1]], craft: [[0.0, 0.95, -0.12]], farm: [[-0.3, 0.9, -0.12]],
  lodge: [[-0.05, 0.95, -0.1]], sawmill: [], pier: [[-0.05, 0.92, -0.1]], warehouse: [], barracks: [[-0.3, 0.92, -0.05], [0, 0.92, -0.05], [0.3, 0.92, -0.05]], armory: [[0.0, 0.92, -0.12]],
  stable: [], market: [], quarry: [[0.04, 0.9, -0.02]], mine: [], apiary: [], tower: [],
  idol: [], shrine: [], volkhvhut: [[0.0, 0.9, -0.1]],
};
/** башня, с которой стреляет здание: [x, y, z] в долях габарита от центра (y — от основания); градница стреляет, как дозорная башня */
const GLB_TOWER: Record<string, number[]> = { townhall: [0.232, 0.93, -0.353] };
/** Тёплое пятно света от окон на земле перед зданием — один общий материал и одна геометрия (вместо лишних PointLight). */
let _poolMat: THREE.MeshBasicMaterial | null = null, _poolGeo: THREE.PlaneGeometry | null = null;
function lightPool() {
  if (!_poolMat) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128; const c = cv.getContext('2d')!;
    const gr = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.7, 'rgba(255,255,255,0.14)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = gr; c.fillRect(0, 0, 128, 128);
    _poolMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), color: new THREE.Color(1, 0.55, 0.2), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    _poolGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  }
  return { mat: _poolMat, geo: _poolGeo! };
}
/** общий uniform: 0 — день, 1 — ночь (панели окон в шейдере уходят в тёплый свет, чёрных пятен в стёклах нет) */
const WIN_U = { value: 0 };
const glbCache = new Map<string, THREE.Group>();
function glbBuilding(id: string): THREE.Group | null {
  const file = GLB_FILE[id]; if (!file) return null;
  let base = glbCache.get(id);
  if (!base) {
    const gl = gltfOf(file); if (!gl) return null;
    const src = gl.scene.clone(true);
    const box = new THREE.Box3().setFromObject(src);
    const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
    const def = BDEFS[id];
    const fw = def.size[0] * CS, fd = def.size[1] * CS;
    const k = Math.min(fw / size.x, fd / size.z) * 1.04, hm = GLB_HEIGHT_MUL[id] ?? 1;
    // градница: пол дворика в текстуре модели закрыт красным ковром — кладём на него деревянные доски (yardDeck.ts); габарит уже посчитан, настил его не меняет
    if (id === 'townhall') src.add(makeYardDeck());
    const inner = new THREE.Group();
    inner.add(src); src.position.set(-ctr.x, -box.min.y - 0.02 / k, -ctr.z);
    inner.scale.set(k, k * hm, k);
    base = new THREE.Group(); base.add(inner);
    base.userData.size = new THREE.Vector3(size.x * k, size.y * k * hm, size.z * k);
    glbCache.set(id, base);
  }
  const g = base.clone(true);
  const sz = base.userData.size as THREE.Vector3;
  g.userData.smoke = (GLB_SMOKE[id] ?? []).map(p => [p[0] * sz.x, p[1] * sz.y, p[2] * sz.z]);
  const tw = GLB_TOWER[id]; if (tw) g.userData.tower = [tw[0] * sz.x, tw[1] * sz.y, tw[2] * sz.z];
  // у каждого здания свои материалы: зимой на крыше лежит снег, а стёкла (примитив WindowGlass в GLB) светятся ночью — см. windows.ts
  const ph = Math.random() * 100;
  const glass: ReturnType<typeof makeGlass>[] = [], glassMeshes: THREE.Mesh[] = [];
  g.traverse(o => {
    const me = o as THREE.Mesh; if (!me.isMesh) return;
    const src = me.material as THREE.MeshStandardMaterial;
    if (src.name === 'WindowGlass') {
      // стекло окна: свой материал на здание (своя фаза мерцания), не отбрасывает тень, днём невидим
      const gl = makeGlass(ph); glass.push(gl); glassMeshes.push(me);
      me.material = gl.mat; me.userData.glass = true; me.castShadow = false; me.receiveShadow = false; me.renderOrder = 3; me.visible = false;
      return;
    }
    const mat = src.clone(); mat.emissiveMap = null; mat.emissiveIntensity = 0;
    patchGlbMaterial(mat, false);
    me.material = mat;
  });
  const bl = collectBl(g, id); if (bl) g.userData.bl = bl; // описание LOD / инстансинга (bldLod.ts); теневые двойники допишет addShadowTwins
  let li: THREE.PointLight | null = null;
  if (id === 'townhall') {
    // тёплый свет у крыльца градницы — вечером и ночью разгорается (яркость задаёт game.ts)
    li = new THREE.PointLight(0xff9a40, 0.0, 16); li.position.set(0, 1.6, sz.z * 0.5 + 0.6); g.add(li);
    li.userData.base = 0; g.userData.light = li;
  }
  // свет из окон ложится на землю вокруг здания (ночью) — «обжитой» вид без дорогих источников света
  let poolMat: THREE.MeshBasicMaterial | null = null;
  if (glass.length) {
    const p = lightPool(); poolMat = p.mat;
    const pm = new THREE.Mesh(p.geo, p.mat); pm.position.set(0, 0.1, 0); pm.scale.set(sz.x * 1.5, 1, sz.z * 1.5); pm.renderOrder = 2; pm.userData.flat = true; pm.matrixAutoUpdate = false; pm.updateMatrix();
    g.add(pm);
  }
  g.userData.update = (t: number) => {
    // лёгкое «дрожание» живого огня на земле: несколько несинхронных синусов (само мерцание окон — в шейдере windows.ts)
    const fl = 0.9 + Math.sin(t * 8.3 + ph) * 0.06 + Math.sin(t * 21.7 + ph * 1.7) * 0.045 + Math.sin(t * 3.1 + ph * 0.6) * 0.05;
    const n = windowNight(FX.night);
    const on = n > 0.004;
    for (let i = 0; i < glass.length; i++) { glassMeshes[i].visible = on; if (on) glass[i].tick(t, n); }
    if (poolMat) poolMat.opacity = Math.min(0.1, n * fl * 0.07);
    if (li) li.intensity = li.userData.base * (0.85 + Math.sin(t * 17) * 0.1 + Math.sin(t * 7.3) * 0.08);
  };
  return g;
}

/** Идол Велеса — метка захваченной земли (вместо прежнего флага). Файл public/models/idol-veles.glb, грузится на экране загрузки.
 *  Возвращает null, пока модель не загрузилась (тогда игра ставит запасной флаг и заменяет его, когда файл придёт — см. Game.refreshModels). */
export const IDOL_FILE = 'idol-veles';
export function makeVelesIdol(height = 4.6): THREE.Group | null {
  const gl = gltfOf(IDOL_FILE); if (!gl) return null;
  const src = gl.scene.clone(true);
  const box = new THREE.Box3().setFromObject(src);
  const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
  const k = height / Math.max(0.001, size.y);
  const inner = new THREE.Group();
  inner.add(src); src.position.set(-ctr.x, -box.min.y - 0.03 / k, -ctr.z); // чуть врыт в землю: на неровном месте не «висит»
  inner.scale.setScalar(k);
  const g = new THREE.Group(); g.add(inner);
  g.traverse(o => {
    const me = o as THREE.Mesh; if (!me.isMesh) return;
    const mat = (me.material as THREE.MeshStandardMaterial).clone(); mat.emissiveMap = null; mat.emissiveIntensity = 0;
    patchGlbMaterial(mat, false); me.material = mat; me.castShadow = true; me.receiveShadow = true;
  });
  g.userData.idol = true;
  return g;
}

/** Шейдерные правки материала GLB-здания (вместо перекраски текстур на процессоре):
 *  • цветокоррекция: «лавово»-красные и оранжевые участки (ковры, ставни, полосы) приглушаются и чуть темнеют;
 *    дерево, кровля и камень почти не меняются. Раньше это делалось на canvas при загрузке (getImageData по всему атласу
 *    + вторая копия текстуры в видеопамяти) — теперь 1 строка в шейдере, текстура одна;
 *  • дерево: стены → светлый дуб / тайский орех с разнородными оттенками, кровля → глубокий орех (woodTint.ts, те же текстуры);
 *  • окна: свет берётся из маски (emissiveMap), здесь он дополнительно гасится на гранях «вверх/вниз» —
 *    на крышах, коньках, карнизах и ступенях эмиссии нет, даже если маска там что-то зацепила. Цвет пикселя для окон НЕ анализируется. */
function patchGlbMaterial(mat: THREE.MeshStandardMaterial, lit: boolean) {
  applySnow(mat, { lo: 0.5, hi: 0.76 });
  const snow = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = function (this: THREE.Material, shader: any, renderer: any) {
    snow.call(this, shader, renderer);
    let fs: string = shader.fragmentShader;
    if (mat.map) fs = fs.replace('#include <map_fragment>', `#include <map_fragment>
      {
        vec3 s_ = pow(max(diffuseColor.rgb, vec3(0.0)), vec3(1.0 / 2.2)) * 255.0;
        float mx_ = max(s_.r, max(s_.g, s_.b));
        float k_ = clamp((s_.r / max(1.0, s_.g) - 1.5) / 0.9, 0.0, 1.0) * clamp((mx_ - 95.0) / 80.0, 0.0, 1.0) * step(s_.b * 1.8, s_.r);
        float l_ = 0.3 * s_.r + 0.59 * s_.g + 0.11 * s_.b;
        s_ = (s_ + (vec3(l_) - s_) * (0.5 * k_)) * (1.0 - 0.2 * k_);
        diffuseColor.rgb = pow(s_ / 255.0, vec3(2.2));
      }` + WOOD_FRAG); // + перекраска дерева в дуб / тайский орех (woodTint.ts): тот же шейдер, без новых текстур и проходов
    if (lit) { shader.uniforms.uWin = WIN_U; fs = 'uniform float uWin;\n' + fs; }
    if (lit) fs = fs.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      {
        float wl_ = 1.0 - smoothstep(0.4, 0.7, abs(inverseTransformDirection( nonPerturbedNormal, viewMatrix ).y));
        totalEmissiveRadiance *= wl_;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.31, 0.12), clamp(emissiveColor.r * wl_ * uWin * 1.5, 0.0, 1.0));
      }`);
    shader.fragmentShader = fs;
  };
  mat.customProgramCacheKey = () => key + (lit ? '|glbw' : '|glb');
  mat.needsUpdate = true;
}

/** Файл GLB для здания (нет — здание процедурное) и состояние загрузки: модели грузятся по требованию. */
export const buildingFile = (id: string): string | undefined => GLB_FILE[id];
/** модель здания готова к показу: у процедурных зданий — всегда, у GLB — только когда файл загружен (раньше «неудача» тоже считалась «готово» и подсовывала запасную модель) */
export const buildingModelReady = (id: string) => { const f = GLB_FILE[id]; return !f || isModelLoaded(f); };
/** файл модели не удалось загрузить: идут фоновые повторы, здание пока показывается заглушкой и подменится само */
export const buildingModelFailed = (id: string) => { const f = GLB_FILE[id]; return !!f && isModelFailed(f); };
/** все GLB-файлы зданий — они грузятся на экране загрузки, чтобы призрак и стройка не ждали сеть */
export const allBuildingFiles = (): string[] => [...new Set(Object.values(GLB_FILE))];
export function ensureBuildingModel(id: string): Promise<void> { const f = GLB_FILE[id]; return f ? loadModel(f) : Promise.resolve(); }

/** снежные копии процедурных материалов (для зданий без GLB) */
const snowCache = new Map<THREE.Material, THREE.Material>();
function snowy(m: THREE.Material) {
  let c = snowCache.get(m);
  if (!c) { c = m.clone(); applySnow(c, { lo: 0.5, hi: 0.76 }); snowCache.set(m, c); }
  return c;
}

/** Теневые двойники: меш здания сам тень не бросает — вместо него в карту теней идёт упрощённая копия на слое SHADOW_LAYER (см. lod.ts → prepareShadowProxies) */
const shadowMats = new Map<number, THREE.MeshBasicMaterial>();
function addShadowTwins(root: THREE.Object3D) {
  const list: THREE.Mesh[] = [];
  root.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && m.castShadow && !m.userData.glass && !m.userData.shadowTwin) list.push(m); });
  for (const m of list) {
    const pg = shadowProxyOf(m.geometry); if (!pg) continue;
    const side = (m.material as THREE.Material).side;
    let mat = shadowMats.get(side); if (!mat) { mat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side }); shadowMats.set(side, mat); }
    const tw = new THREE.Mesh(pg, mat);
    tw.userData.shadowTwin = true; tw.castShadow = true; tw.receiveShadow = false; tw.layers.mask = 1 << SHADOW_LAYER; tw.matrixAutoUpdate = false;
    m.castShadow = false; m.add(tw);
    (root.userData.bl as Bl | undefined)?.twins.push(tw);
  }
}


/* ---------- Торговая пристань (сюжет «Торговый Град») ----------
   Уникальное здание, собранное из готовых моделей: Рынок (rinok.glb), Усадьба (usad.glb) и две палатки из лагеря разбойников (razboi-camp.glb);
   к ним дорисованы пристань, уходящая в воду, причальные тумбы, ящики, бочки, кран и фонари.
   Система координат: «лицо» (+Z) смотрит в море, пристань идёт от берега по +Z. Здание ставится с поворотом 3 — лицом на запад (в море). */
function gltfFit(file: string, maxDim: number, node?: string): G | null {
  const gl = gltfOf(file); if (!gl) return null;
  const root0 = node ? gl.scene.getObjectByName(node) : gl.scene; if (!root0) return null;
  const src = root0.clone(true); src.position.set(0, 0, 0);
  const box = new THREE.Box3().setFromObject(src);
  const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
  const k = maxDim / Math.max(size.x, size.z, 0.001);
  const inner = new THREE.Group(); inner.add(src); src.position.set(-ctr.x, -box.min.y, -ctr.z); inner.scale.setScalar(k);
  const out = new THREE.Group(); out.add(inner);
  out.traverse(o => {
    const me = o as THREE.Mesh; if (!me.isMesh) return;
    const m0 = me.material as THREE.MeshStandardMaterial;
    if (m0.name === 'WindowGlass') { me.visible = false; return; }
    const mat = m0.clone(); mat.emissiveMap = null; mat.emissiveIntensity = 0; patchGlbMaterial(mat, false);
    me.material = mat; me.castShadow = true; me.receiveShadow = true;
  });
  out.userData.size = size.clone().multiplyScalar(k);
  return out;
}
function makeTradePier(): G {
  const g = new THREE.Group();
  const mk = gltfFit('rinok', 5.6), mn = gltfFit('usad', 5.4), ta = gltfFit('razboi-camp', 3.4, 'tentA'), tb = gltfFit('razboi-camp', 3.2, 'tentB');
  if (!mk || !mn || !ta || !tb) { g.userData.standin = true; }
  // каменная площадка под постройками
  add(g, boxG(10, 0.3, 8.2), M.stoneDk, 0, 0.1, 0);
  add(g, boxG(9.6, 0.1, 7.8), M.plank, 0, 0.27, 0);
  const place = (o: G | null, x: number, z: number, ry: number) => { if (!o) return; o.position.set(x, 0.3, z); o.rotation.y = ry; g.add(o); };
  place(mk, -2.7, -1.5, 0); place(mn, 2.6, -1.7, 0);
  place(ta, -3.9, 2.3, 0.5); place(tb, 3.8, 2.2, -0.45);
  // пристань: настил, свайные опоры, поручни
  const L0 = 3.6, L1 = 19.0, W = 3.4, cz = (L0 + L1) / 2, len = L1 - L0, DY = 0.5;
  add(g, boxG(W, 0.16, len), M.plank, 0, DY, cz);
  for (let i = 0; i < len / 0.9; i++) add(g, boxG(W + 0.1, 0.03, 0.05), M.dark, 0, DY + 0.1, L0 + 0.45 + i * 0.9);
  for (const sx of [-1, 1]) add(g, boxG(0.22, 0.2, len), M.wood, sx * (W / 2 + 0.02), DY - 0.14, cz);
  for (let z = L0 + 0.8; z < L1; z += 2.7) for (const sx of [-1, 1]) {
    add(g, cylG(0.17, 0.2, 3.4, 7), M.dark, sx * (W / 2 - 0.05), DY - 1.2, z);
    add(g, boxG(W + 0.3, 0.12, 0.26), M.wood, 0, DY - 0.1, z);
  }
  // поручни у берега и причальные тумбы по краям
  for (const sx of [-1, 1]) {
    for (let z = L0 + 0.4; z < 9; z += 1.6) add(g, cylG(0.07, 0.07, 0.95, 5), M.wood, sx * (W / 2 - 0.1), DY + 0.55, z);
    add(g, boxG(0.07, 0.07, 5.2), M.wood, sx * (W / 2 - 0.1), DY + 0.95, 6.1);
    for (let z = 10; z < L1; z += 3.2) { add(g, cylG(0.2, 0.24, 0.55, 7), M.dark, sx * (W / 2 - 0.1), DY + 0.35, z); add(g, cylG(0.24, 0.24, 0.07, 7), M.iron, sx * (W / 2 - 0.1), DY + 0.65, z); }
  }
  // конец пристани: широкая площадка, кран, фонарь, флаг
  add(g, boxG(W + 2.2, 0.16, 3.0), M.plank, 0, DY, L1 + 1.0);
  for (const sx of [-1, 1]) for (const dz of [-0.6, 2.5]) add(g, cylG(0.19, 0.22, 3.4, 7), M.dark, sx * (W / 2 + 0.9), DY - 1.2, L1 + dz);
  add(g, cylG(0.12, 0.14, 3.2, 6), M.dark, 1.9, DY + 1.6, L1 + 1.4);
  const arm = add(g, boxG(0.16, 0.16, 3.2), M.wood, 1.9, DY + 3.1, L1 + 0.1); void arm;
  add(g, boxG(0.05, 1.6, 0.05), M.iron, 1.9, DY + 2.3, L1 - 1.3); add(g, boxG(0.5, 0.45, 0.5), M.plank, 1.9, DY + 1.4, L1 - 1.3);
  add(g, cylG(0.06, 0.08, 3.2, 5), M.dark, -1.9, DY + 1.6, L1 + 1.9);
  const flag = add(g, boxG(0.05, 0.7, 1.1), cm(0xb8302a, 0.8), -1.9, DY + 2.9, L1 + 2.5); void flag;
  add(g, sphG(0.16, 1), M.gold, -1.9, DY + 3.3, L1 + 1.9);
  // тюки, ящики, бочки на пристани и у палаток
  for (const [x, z, s] of [[-1.0, 6.5, 0.7], [-0.4, 6.6, 0.55], [1.0, 12.2, 0.65], [-1.1, 14.6, 0.6]] as number[][]) crate(g, x, DY + 0.08, z, s, x * 2);
  barrel(g, 1.1, 7.4); barrel(g, 1.2, 8.2, 0.9); barrel(g, -1.2, 11.0);
  for (const [x, z] of [[-1.0, 9.6], [1.1, 9.8]]) { add(g, sphG(0.4, 1), cm(0xcdb98a, 0.95), x, DY + 0.38, z); }
  barrel(g, 0.0, 3.6 - 1.2 + 0.4, 1); crate(g, 4.4, 0.3, 0.1, 0.7, 0.3); crate(g, -4.5, 0.3, 0.6, 0.65, 0.2);
  // навес с весами у входа на пристань
  for (const sx of [-1, 1]) add(g, cylG(0.1, 0.12, 2.2, 6), M.wood, sx * 1.0, 1.4, 3.2);
  add(g, boxG(2.6, 0.12, 1.3), M.thatch, 0, 2.55, 3.2); add(g, boxG(0.9, 0.06, 0.05), M.iron, 0, 2.2, 3.2);
  // фонари вдоль настила
  for (const z of [6.5, 12.5, 18.2]) for (const sx of [-1, 1]) { add(g, cylG(0.06, 0.07, 1.6, 5), M.dark, sx * (W / 2 + 0.05), DY + 0.9, z); add(g, boxG(0.22, 0.28, 0.22), cm(0xffc860, 0.5), sx * (W / 2 + 0.05), DY + 1.8, z); }
  g.userData.size = new THREE.Vector3(10, 4, 8);
  return g;
}

export function makeBuildingModel(id: string): G {
  if (id === 'tradepier') { const t = makeTradePier(); t.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; const mm = m.material as THREE.MeshStandardMaterial; if (mm.isMeshStandardMaterial && !mm.map && mm !== M.win) m.material = snowy(mm); } }); return t; }
  if (CAMP_NODE[id]) { const c = campPiece(id); if (c) return c; const s = new THREE.Group(); s.userData.standin = true; return s; }
  const glb = glbBuilding(id);
  if (glb) {
    glb.traverse(o => { if ((o as THREE.Mesh).isMesh && !o.userData.glass) { o.castShadow = !o.userData.noCast; o.receiveShadow = true; } }); // noCast — тонкий настил дворика градницы: тень от него не нужна
    addShadowTwins(glb);
    glb.userData.staticModel = true; // части модели не двигаются (анимируются только материалы окон) — см. matfreeze.ts
    return glb;
  }
  const g = new THREE.Group();
  if (GLB_FILE[id]) g.userData.standin = true; // GLB ещё не загружен: это временная заглушка, её заменит настоящая модель (Building.swapModel)
  const fn = makers[id];
  if (fn) fn(g);
  const x = extras[id]; if (x) x(g);
  const crops = (g.userData.crops ?? []) as THREE.Material[];
  g.traverse(o => {
    const me = o as THREE.Mesh; if (!me.isMesh) return;
    o.castShadow = true; o.receiveShadow = true;
    const m = me.material as THREE.MeshStandardMaterial;
    if (m.isMeshStandardMaterial && m !== M.win && !crops.includes(m) && !(m.emissiveIntensity > 0)) me.material = snowy(m);
  });
  return g;
}
export { makeScaffold, emptyScaffold } from './scaffold';
