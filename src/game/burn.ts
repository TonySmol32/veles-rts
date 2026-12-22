import * as THREE from 'three';
import type { Game } from './game';
import type { Building, Unit } from './entities';
import { CS } from './world';
import { dist } from './util';
import { sfx } from './sfx';
import { _t } from '../i18n';

/* =====================================================================
   Горение зданий. Мечами и стрелами здания не ломаются — только огонь:
   • боец с факелом в руке (клип attack:torch в rig.ts) бросает его в здание с расстояния TORCH_RANGE;
   • когда на здание упало torchNeed(b) факелов, оно загорается: пламя поверх модели и медленная потеря прочности;
   • уже горящее (и «обречённое» — факелов в полёте хватает) здание больше не поджигают: боец идёт дальше;
   • горящее здание игрока тушат свободные крестьяне с вёдрами (кнопка «Потушить» в панели здания); пока горит — не ремонтируется;
   • вражеские здания (лагерь разбойников) горят, пока не сгорят дотла.
   ===================================================================== */

export const TORCH_RANGE = 6.5;
/** сколько факелов нужно, чтобы здание загорелось */
export const torchNeed = (b: Building) => b.def.ignite ?? Math.max(3, Math.min(8, Math.round(b.maxHp / 90)));
/** в здание ещё имеет смысл бросать факелы */
export const canTorch = (b: Building) => !b.dead && !b.burning && !b.def.decor && !b.def.wall && b.torches + b.torchIn < torchNeed(b);
/** потеря прочности горящего здания в секунду: медленно — 2–3 минуты на целое здание */
export const burnRate = (b: Building) => Math.max(1.4, b.maxHp / 150);
const douseTime = (b: Building) => 7 + b.maxHp / 90;

let flameTex: THREE.CanvasTexture | null = null, glowTex: THREE.CanvasTexture | null = null;
function flameTexture() {
  if (flameTex) return flameTex;
  const S = 128, cv = document.createElement('canvas'); cv.width = S; cv.height = S * 2;
  const c = cv.getContext('2d')!;
  // язык пламени: капля, широкая внизу, острая вверху
  const g = c.createRadialGradient(S / 2, S * 1.45, 4, S / 2, S * 1.35, S * 0.62);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.8)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.beginPath(); c.moveTo(S * 0.5, 2); c.bezierCurveTo(S * 0.62, S * 0.5, S * 0.98, S * 0.95, S * 0.86, S * 1.5); c.bezierCurveTo(S * 0.78, S * 1.95, S * 0.22, S * 1.95, S * 0.14, S * 1.5); c.bezierCurveTo(S * 0.02, S * 0.95, S * 0.38, S * 0.5, S * 0.5, 2); c.fill();
  flameTex = new THREE.CanvasTexture(cv); flameTex.colorSpace = THREE.SRGBColorSpace; return flameTex;
}
function glowTexture() {
  if (glowTex) return glowTex;
  const S = 64, cv = document.createElement('canvas'); cv.width = cv.height = S; const c = cv.getContext('2d')!;
  const g = c.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2); g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(0.4, 'rgba(255,255,255,0.28)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, S, S); glowTex = new THREE.CanvasTexture(cv); glowTex.colorSpace = THREE.SRGBColorSpace; return glowTex;
}

/** Анимированное пламя: набор «языков» (два слоя — оранжевый и жёлтый), которые колышутся и мерцают, плюс мягкое свечение у земли. */
export class FlameFx {
  group = new THREE.Group();
  private t: { out: THREE.Sprite; inn: THREE.Sprite; x: number; y: number; z: number; ph: number; sz: number }[] = [];
  private glow: THREE.Sprite;
  light: THREE.PointLight | null = null;
  constructor(pts: [number, number, number][], size: number, glowR = 0) {
    for (const [x, y, z] of pts) {
      const mk = (col: number) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: flameTexture(), color: col, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); s.renderOrder = 6; this.group.add(s); return s; };
      this.t.push({ out: mk(0xff5a14), inn: mk(0xffc860), x, y, z, ph: Math.random() * 20, sz: size * (0.75 + Math.random() * 0.5) });
    }
    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xff8a30, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
    this.glow.scale.setScalar(Math.max(4, glowR || size * 5)); this.glow.renderOrder = 5;
    const n = Math.max(1, pts.length), cy = pts.reduce((a, p) => a + p[1], 0) / n;
    this.glow.position.set(pts.reduce((a, p) => a + p[0], 0) / n, cy + size * 0.4, pts.reduce((a, p) => a + p[2], 0) / n);
    this.group.add(this.glow);
  }
  /** k — сила огня 0…1 (гаснет при тушении), night — 0…1: ночью свечение ярче */
  update(time: number, k: number, night = 0) {
    for (const f of this.t) {
      const a = time * 9 + f.ph, fl = 0.72 + 0.2 * Math.sin(a) + 0.1 * Math.sin(a * 2.3 + 1.3) + 0.06 * Math.sin(a * 5.1);
      const h = f.sz * (0.25 + 0.95 * k) * fl, w = h * (0.52 + 0.06 * Math.sin(a * 1.7));
      const sway = Math.sin(a * 0.8) * 0.06 * h;
      f.out.position.set(f.x + sway, f.y + h * 0.5, f.z); f.out.scale.set(w, h, 1);
      f.inn.position.set(f.x + sway * 0.6, f.y + h * 0.36, f.z); f.inn.scale.set(w * 0.55, h * 0.62, 1);
      (f.out.material as THREE.SpriteMaterial).opacity = Math.min(1, 0.15 + k * 1.1) * 0.95;
      (f.inn.material as THREE.SpriteMaterial).opacity = Math.min(1, 0.1 + k * 1.2) * 0.95;
      (f.out.material as THREE.SpriteMaterial).rotation = Math.sin(a * 0.6) * 0.08;
    }
    (this.glow.material as THREE.SpriteMaterial).opacity = Math.min(0.55, (0.16 + night * 0.4) * k * (0.85 + 0.15 * Math.sin(time * 11 + this.t.length)));
    if (this.light) this.light.intensity = (0.8 + night * 2.6) * k * (0.85 + 0.12 * Math.sin(time * 13) + 0.08 * Math.sin(time * 31.7));
  }
  dispose() { for (const f of this.t) { (f.out.material as THREE.Material).dispose(); (f.inn.material as THREE.Material).dispose(); } (this.glow.material as THREE.Material).dispose(); this.group.removeFromParent(); }
}

interface Flying { m: THREE.Group; fl: THREE.Sprite; from: THREE.Vector3; to: THREE.Vector3; t: number; dur: number; b: Building; spin: number }
const _v = new THREE.Vector3();

export class Burn {
  private fly: Flying[] = [];
  private acc = 0; private waterT = 0;
  constructor(private g: Game) {}

  /** боец бросает факел в здание (вызывается в момент замаха из ai.ts) */
  throwTorch(u: Unit, b: Building) {
    if (b.dead || b.burning) return;
    b.torchIn++;
    const m = new THREE.Group();
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.55, 5), new THREE.MeshStandardMaterial({ color: 0x4a2f18, roughness: 0.9 })); m.add(stick);
    const fl = new THREE.Sprite(new THREE.SpriteMaterial({ map: flameTexture(), color: 0xff9a30, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); fl.scale.set(0.45, 0.8, 1); fl.position.y = 0.45; m.add(fl);
    const fr = new THREE.Vector3(u.x + Math.sin(u.rot) * 0.3, u.y + u.bodyH * 0.9, u.z + Math.cos(u.rot) * 0.3);
    const top = Math.max(1.2, b.top * 0.55);
    const to = new THREE.Vector3(b.x + (Math.random() - 0.5) * b.w * CS * 0.5, b.group.position.y + top * (0.5 + Math.random() * 0.5), b.z + (Math.random() - 0.5) * b.h * CS * 0.5);
    this.g.scene.add(m); m.position.copy(fr);
    this.fly.push({ m, fl, from: fr, to, t: 0, dur: Math.max(0.45, fr.distanceTo(to) / 11), b, spin: 8 + Math.random() * 6 });
    sfx.onShoot(u);
  }

  private land(f: Flying) {
    const b = f.b; b.torchIn = Math.max(0, b.torchIn - 1);
    this.g.puff(f.to.x, f.to.y, f.to.z, 'spark', 5); this.g.puff(f.to.x, f.to.y, f.to.z, 'smoke', 1);
    if (b.dead || b.burning) return;
    b.torches++; b.torchT = 0;
    if (b.torches >= torchNeed(b)) this.ignite(b);
  }

  ignite(b: Building) {
    if (b.burning || b.dead) return;
    const g = this.g;
    b.burning = true; b.burnT = 0; b.douseP = 0; b.torches = torchNeed(b); b.torchIn = 0;
    const box = new THREE.Box3().setFromObject(b.model);
    const gy = b.group.position.y, sx = Math.max(1.2, box.max.x - box.min.x), sz = Math.max(1.2, box.max.z - box.min.z), top = Math.max(1.5, box.max.y - gy);
    const n = Math.max(5, Math.min(15, Math.round(sx * sz / 2.4)));
    const pts: [number, number, number][] = [];
    for (let i = 0; i < n; i++) {
      const hy = i < n * 0.45 ? 0.1 + Math.random() * 0.5 : 0.4 + Math.random() * top * 0.7;
      pts.push([(Math.random() - 0.5) * sx * 0.7 + (box.min.x + box.max.x) / 2 - b.x, hy, (Math.random() - 0.5) * sz * 0.7 + (box.min.z + box.max.z) / 2 - b.z]);
    }
    b.flames = new FlameFx(pts, 1.5 + Math.min(2.2, top * 0.22), Math.max(sx, sz) * 1.8);
    b.group.add(b.flames.group);
    if (b.team === 'enemy') g.notify(_t('{0} загорелась!', b.def.name), 'good', false, { x: b.x, z: b.z });
    else g.notify(_t('«{0}» горит! Потушите огонь, пока оно не сгорело', b.def.name), 'bad', false, { x: b.x, z: b.z });
    g.emit();
  }

  /** огонь погас (потушили) */
  stop(b: Building, quiet = false) {
    if (!b.burning) return;
    b.burning = false; b.torches = 0; b.torchIn = 0; b.douseReq = false; b.douseP = 0;
    for (const u of b.dousers) { if (u.order.type === 'douse') u.order = { type: 'none' }; u.flags.dousing = false; }
    b.dousers = [];
    if (b.flames) { b.flames.dispose(); b.flames = null; }
    this.g.puff(b.x, b.group.position.y + 1.5, b.z, 'smoke', 8);
    if (!quiet) this.g.notify(_t('«{0}»: огонь потушен', b.def.name), 'good');
    this.g.emit();
  }

  /** заказать тушение: идёт свободный крестьянин с ведром; возвращает текст ошибки или null */
  requestDouse(b: Building): string | null {
    const g = this.g;
    if (b.dead || !b.burning) return _t('Здание не горит');
    if (b.douseReq) return _t('Тушение уже идёт');
    const v = g.units.filter(u => !u.dead && u.team === 'player' && u.kind === 'villager' && u.prof === 'free' && !g.isCapturer(u)).sort((a, c) => dist(a.x, a.z, b.x, b.z) - dist(c.x, c.z, b.x, b.z))[0];
    if (!v) return _t('Нет свободных крестьян: освободите работника — он придёт тушить');
    b.douseReq = true;
    v.order = { type: 'douse', target: b }; v.path = []; v.flags.building = false; v.flags.fleeing = false; v.ws = 'seek';
    g.notify(_t('{0} бежит тушить «{1}»', v.name, b.def.name), 'info');
    return null;
  }

  /** снять «горит» без уведомлений (загрузка, снос) */
  clear(b: Building) { if (b.flames) { b.flames.dispose(); b.flames = null; } b.burning = false; }

  update(dt: number) {
    const g = this.g, now = performance.now() / 1000, night = 1 - g.lightLevel;
    // факелы в полёте
    let w = 0;
    for (const f of this.fly) {
      f.t += dt; const k = Math.min(1, f.t / f.dur);
      _v.lerpVectors(f.from, f.to, k); _v.y += Math.sin(k * Math.PI) * (0.6 + f.from.distanceTo(f.to) * 0.12);
      f.m.position.copy(_v); f.m.rotation.x += dt * f.spin; f.m.rotation.z += dt * f.spin * 0.4;
      f.fl.scale.set(0.4 + Math.random() * 0.1, 0.7 + Math.random() * 0.2, 1);
      if (k >= 1) { this.land(f); g.scene.remove(f.m); f.m.traverse(o => { const me = o as THREE.Mesh; if (me.isMesh) { me.geometry.dispose(); (me.material as THREE.Material).dispose(); } }); }
      else this.fly[w++] = f;
    }
    this.fly.length = w;
    this.acc += dt; this.waterT -= dt;
    const slow = this.acc >= 0.25; const sdt = this.acc; if (slow) this.acc = 0;
    for (const list of [g.buildings, g.enemyBuildings]) for (const b of list.slice()) {
      if (b.dead) continue;
      if (!b.burning) {
        if (slow && b.torches > 0 && b.torchIn === 0) { b.torchT += sdt; if (b.torchT > 25) { b.torches--; b.torchT = 12; } } // потухшие факелы «остывают»
        continue;
      }
      b.burnT += dt;
      const grow = Math.min(1, b.burnT / 3);
      b.dousers = b.dousers.filter(u => !u.dead && u.order.type === 'douse' && u.order.target === b);
      const act = b.dousers.filter(u => u.flags.dousing).length;
      if (act > 0) b.douseP = Math.min(1, b.douseP + dt * Math.pow(Math.min(act, 4), 0.85) / douseTime(b));
      else if (!b.dousers.length) b.douseP = Math.max(0, b.douseP - dt * 0.03);
      const kFire = Math.max(0.12, 1 - b.douseP * 0.88) * grow;
      b.flames?.update(now, kFire, night);
      if (b.douseP >= 1) { this.stop(b); continue; }
      // потеря прочности — медленно; чем сильнее потушено, тем слабее горит
      b.hp -= burnRate(b) * dt * (1 - b.douseP * 0.8);
      // сюжетный пожар (cutscene.ts): подожжённая разбойниками пасека не сгорает дотла — её можно потушить и починить
      const keep = g.flags.fireBid === b.id ? b.maxHp * 0.12 : 0;
      if (keep > 0 && b.hp < keep) b.hp = keep;
      else if (b.hp <= 0) { b.hp = 0; g.destroyBuilding(b); continue; }
      if (slow) {
        const gy = b.group.position.y, top = Math.max(2, b.top);
        if (Math.random() < 0.7) g.puff(b.x + (Math.random() - 0.5) * b.w * CS * 0.7, gy + top * (0.5 + Math.random() * 0.5), b.z + (Math.random() - 0.5) * b.h * CS * 0.7, 'smoke', 1);
        if (Math.random() < 0.35 * kFire) g.puff(b.x + (Math.random() - 0.5) * b.w * CS * 0.6, gy + top * Math.random() * 0.8, b.z + (Math.random() - 0.5) * b.h * CS * 0.6, 'spark', 1);
      }
      // вода из вёдер
      if (this.waterT <= 0) for (const u of b.dousers) if (u.flags.dousing) {
        const dx = b.x - u.x, dz = b.z - u.z, d = Math.hypot(dx, dz) || 1;
        for (let i = 0; i < 2; i++) g.puff(u.x + dx / d * (0.9 + Math.random() * 0.9), u.y + 1.0 + Math.random() * 0.5, u.z + dz / d * (0.9 + Math.random() * 0.9), 'water', 1);
      }
    }
    if (this.waterT <= 0) this.waterT = 0.09;
  }
}
