import * as THREE from 'three';
import type { Game } from './game';
import type { Unit } from './entities';
import { BDEFS, type BDef } from './defs';
import { CS, GW, GH } from './world';
import { orderMove, orderAttack } from './ai';
import { dist, lerp, clamp, rng } from './util';
import { makeLadya, LADYA_WATERLINE, makePlank, makeBarrel, makeSack } from './tutorialProps';
import { makeScaffold } from './scaffold';
import { releaseName, reserveName } from './names';
import { sfx } from './sfx';
import { hushMusic } from './music';
import { playStory, type StoryVoice } from './storySound';
import { DragonShadow } from './dragon';
import { LightBeam } from './lightBeam';
import { Quake } from './sfx/quake';
import { _t } from '../i18n';

/* =====================================================================
   Обучающий уровень «Высадка»: сценарий, заставки, подсказки и «режиссёр» боя.
   Сценарий — один async-метод run(): он ждёт реальных действий игрока (until) и показывает диалоги (say).
   Состояние для интерфейса (диалог, задание, затемнение, логотип) лежит в полях класса, интерфейс — src/ui/TutorialUI.tsx.
   ===================================================================== */

export const SKIP_TUT_KEY = 'veles-skip-tutorial';

export type Who = 'peasant' | 'militia' | 'druzhinnik' | 'bandit' | 'lumberjack';
export interface Line { who: Who; text: string }
export const WHO_TITLE: Record<Who, string> = { peasant: _t('Крестьянин'), militia: _t('Ополченец'), druzhinnik: _t('Дружинник'), bandit: _t('Разбойник'), lumberjack: _t('Лесоруб') };
export interface TaskItem { text: string; done: boolean }
export interface TaskState { title: string; items: TaskItem[]; hint?: string }
interface Spot { cx: number; cz: number; rot: number }
interface Glow { obj: THREE.Object3D; mats: { m: THREE.Material & { opacity: number }; base: number }[]; fx?: LightBeam }

/** цели по ресурсам для последнего задания */
const GOAL = { wood: 60, stone: 20, food: 70 };
const START_RES = { food: 40, wood: 125, stone: 0, iron: 0, silver: 0, honey: 0, fur: 0, spirit: 0, tools: 3 };

/** стандартный план камеры (как при старте уровня): расстояние и наклон */
const STD_TD = 30, STD_TP = 0.78;

const easeIO = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

export class Tutorial {
  g: Game;
  /* ---- состояние для интерфейса ---- */
  dlg: { who: Who; name: string; text: string; i: number; n: number; female?: boolean } | null = null;
  task: TaskState | null = null;
  cine = false;               // идёт заставка: чёрные полосы, игровой интерфейс скрыт
  fade = 1; fadeMs = 1200;    // затемнение экрана (1 — чёрный)
  logo = false;               // финал: логотип и описание миссии
  allowed = new Set<string>(); highlight: string | null = null;
  spots: Record<string, Spot> = {};
  allowCapture = false;
  /** ввод игрока заблокирован: заставка, диалог или финальный экран */
  get locked() { return this.cine || !!this.dlg || this.logo; }
  get cinematic() { return this.locked; }

  /* ---- внутреннее ---- */
  private clock = 0;
  private waiters: { cond: () => boolean; res: () => void }[] = [];
  private advanceCb: (() => void) | null = null;
  private names: Partial<Record<Who, string>> = {};
  private pan: { pts: [number, number][]; t: number; dur: number } | null = null;
  private follow: (() => { x: number; z: number } | null) | null = null;
  private plan: Record<string, Spot> = {};
  private glows: Glow[] = [];
  private spotObj: Record<string, Glow> = {};
  /** строительные леса на месте будущей Градницы (появляются после установки идола, пропадают, когда Градница встаёт) */
  private scaf: { grp: THREE.Group; t: number; to: number } | null = null;
  private idolP = { x: 84, z: 57 };
  private campP = { x: 92, z: 50 }; // место будущей Градницы
  private shoreX = 26;
  private holdCapture = false;
  private bandits: Unit[] = []; private militia: Unit[] = []; private villagers: Unit[] = []; private druz!: Unit;
  private fightOn = false; private fightAcc = 0; private fightStart = 0;
  /** жители, отбегающие от места схватки (после остановки замирают до конца боя) */
  private retreat: { u: Unit; t: number }[] = [];
  private counters: { wood: number; stone: number; food: number } | null = null;
  private smokeSaved: number[][] = [];
  private started = false;
  private dragon: DragonShadow | null = null;
  private quake: Quake | null = null;
  title: StoryVoice | null = null; // музыка заставки «ВЕЛЕС»
  private spotGhost: Record<string, THREE.Object3D> = {};

  constructor(g: Game) { this.g = g; }

  /* ===================================================================== мир ===== */
  /** Вместо spawnWorld основной карты: берег, ладья, павшие, отряд, скрытая градница-«лагерь». Вызывается из Game.spawnWorld. */
  spawnWorld() {
    const g = this.g, w = g.world, r = rng(77);
    // береговая линия на высоте z = 56
    let xs = 26; for (let x = 12; x < 70; x += 0.5) if (w.heightAt(x, 56) > 0.3) { xs = x; break; }
    this.shoreX = xs;
    g.res = { ...g.res, ...START_RES };
    // точка идола (до установки барьера: zonePoint ищет проходимую клетку)
    this.idolP = g.zonePoint(1);
    // будущая градница — скрыта, пока идёт обучение; её «лагерь» стоит на её месте
    const th = g.spawnBuilding('townhall', 44, 23, true);
    g.townhall = th; this.campP = { x: th.x, z: th.z };
    th.group.visible = false; th.cd = 1e9; this.smokeSaved = th.smokeAt.map(p => [...p]); th.smokeAt = [];
    this.clearBorderTrees();
    this.planSpots();
    // барьер: пока не разрешено, дальше берега не пройти (враги сквозь него ходят)
    for (let i = 0; i < GW * GH; i++) if (w.landGrid[i] && w.zoneGrid[i] !== 0) w.block[i] |= 4;
    this.buildShore(r);
    // отряд на берегу
    const cx = xs + 9, cz = 56;
    const put = (kind: string, i: number, female = false) => {
      const a = i * 0.9, rr = 1.2 + (i % 3) * 1.1;
      const u = g.spawnUnit(kind, 'player', cx + Math.cos(a) * rr * 1.5, cz + Math.sin(a) * rr, female);
      u.flags.park = { x: u.x, z: u.z }; u.rot = g.cam.ty + ((i % 3) - 1) * 0.14; return u; // лицом к камере (камера стоит «за» точкой обзора по направлению yaw)
    };
    this.villagers = [0, 1, 2, 3].map(i => { const u = put('villager', i, i % 2 === 1); u.flags.born = true; u.flags.immortal = true; return u; });
    this.militia = [4, 5].map(i => { const u = put('militia', i); u.prof = 'warrior'; return u; });
    this.druz = put('druzhinnik', 6); this.druz.prof = 'warrior';
    // у каждого — своё, заранее заданное имя (в диалогах, карточке выбора и списке отряда)
    const NAMES = { villagerM: [_t('Ждан'), _t('Первуша')], villagerF: [_t('Любава'), _t('Забава')], militia: [_t('Ратибор'), _t('Милован')], druz: _t('Добрыня') };
    let vm = 0, vf = 0;
    this.villagers.forEach(u => this.rename(u, u.female ? NAMES.villagerF[vf++ % 2] : NAMES.villagerM[vm++ % 2]));
    this.militia.forEach((u, i) => this.rename(u, NAMES.militia[i % 2]));
    this.rename(this.druz, NAMES.druz);
    this.names.peasant = (this.villagers.find(u => !u.female) ?? this.villagers[0]).name;
    this.names.militia = this.militia[0].name; this.names.druzhinnik = this.druz.name;
    g.recalcCaps();
  }
  /** «Первый Град»: та же карта, но без сценария. Видимая градница, берег с ладьёй, стартовый отряд, захваченная поляна.
   *  Если поселение загружается из сохранения, applySave заменит юнитов и здания; ландшафт, ладья и невидимые стены остаются. */
  spawnFreeWorld(sandbox = false) {
    const g = this.g, w = g.world;
    let xs = 26; for (let x = 12; x < 70; x += 0.5) if (w.heightAt(x, 56) > 0.3) { xs = x; break; }
    this.shoreX = xs;
    const th = g.spawnBuilding('townhall', 44, 23, true);
    g.townhall = th;
    this.buildShore(rng(77));
    // дальше поляны не пройти: вокруг дремучий лес
    if (!sandbox) for (let i = 0; i < GW * GH; i++) if (w.landGrid[i] && w.zoneGrid[i] > 1) w.block[i] |= 4; // в песочнице леса открыты
    // поляна — уже наша (идол Велеса)
    const z = g.zones[1], p = g.zonePoint(1);
    z.owner = 1; z.ownBlend = 1; z.capT = 1;
    if (!z.banner) z.banner = g.makeBanner(p.x, p.z, false);
    g.res = { ...g.res, ...START_RES, wood: 200, food: 90, stone: 40 };
    for (let i = 0; i < 4; i++) { const u = g.spawnUnit('villager', 'player', th.x - 4 + i * 2, th.z + 7 + (i % 2), i % 2 === 1); u.flags.born = true; }
    for (let i = 0; i < 2; i++) { const u = g.spawnUnit('militia', 'player', th.x + 1 + i * 2, th.z + 9); u.prof = 'warrior'; }
    const d = g.spawnUnit('druzhinnik', 'player', th.x + 2, th.z + 8, false); d.prof = 'warrior';
    g.recalcCaps();
  }
  private rename(u: Unit, name: string) { if (u.name === name) return; releaseName(u.name); u.name = name; reserveName(name); }
  /** Убирает деревья на краю границы, откуда выходят наши люди (чтобы выход на поляну был открытым). */
  private clearBorderTrees() {
    const g = this.g, w = g.world, bp = this.borderPoint(), cx = bp.x + 1.6, cz = bp.z;
    for (const t of w.trees) if (!t.scn && t.amt > 0 && dist(t.x, t.z, cx, cz) < 9.5) { t.amt = 0; w.updateTree(t, g.seasonF % 4); }
  }
  initCamera() {
    const g = this.g;
    g.cam.td = g.cam.dist = STD_TD; g.cam.tp = g.cam.pitch = STD_TP;
    g.centerOn(this.shoreX + 9, 56, true);
  }

  /** ладья, останки на берегу, обломки */
  private buildShore(r: () => number) {
    const g = this.g, w = g.world, sc = g.scene, xs = this.shoreX;
    const boat = makeLadya();
    // ладья стоит на воде, в нескольких шагах от берега, — не сливается с песком и обломками
    let bx = xs - 6, bz = 47;
    for (let x = xs; x > 6; x -= 0.5) if (w.heightAt(x, bz) < -0.7) { bx = x - 3.2; break; }
    const WATER = 0.23;
    boat.position.set(bx, WATER - LADYA_WATERLINE, bz);
    boat.rotation.set(0.02, Math.PI / 2 + 0.16, -0.05);
    sc.add(boat);
    const ground = (x: number, z: number) => w.heightAt(x, z);
    const onLand = (x: number, z: number) => ground(x, z) > 0.32;
    // обломки досок, бочки, мешки
    for (let i = 0; i < 26; i++) {
      const x = xs - 1.5 + r() * 12, z = 36 + r() * 40; if (!onLand(x, z) && r() > 0.25) continue;
      const p = makePlank(0.8 + r() * 1.8); p.position.set(x, Math.max(ground(x, z), 0.05) + 0.07, z); p.rotation.set((r() - 0.5) * 0.25, r() * 6.28, (r() - 0.5) * 0.2); sc.add(p);
    }
    for (let i = 0; i < 4; i++) { const x = xs + 2 + r() * 5, z = 38 + r() * 30, b = makeBarrel(); b.position.set(x, ground(x, z), z); if (i % 2) { b.rotation.z = Math.PI / 2; b.position.y += 0.3; } b.rotation.y = r() * 6; sc.add(b); }
    for (let i = 0; i < 6; i++) { const x = xs + 1 + r() * 8, z = 40 + r() * 28, s = makeSack(); s.position.set(x, ground(x, z) + 0.2, z); s.rotation.y = r() * 6; sc.add(s); }
    // павшие: крестьяне и разбойники лежат на песке
    const corpse = (kind: string, team: 'wild' | 'enemy', x: number, z: number) => {
      const u = g.spawnUnit(kind, team, x, z, kind === 'villager' && r() < 0.4);
      u.dead = true; u.state = 'dead'; u.hp = 0; u.deadT = 1; u.bar.visible = false; u.flags.corpse = true; u.rot = r() * 6.28; u.flags.immortal = true;
      return u;
    };
    const spots: [string, number, number][] = [['villager', xs + 3.5, 41], ['villager', xs + 5.5, 44.5], ['villager', xs + 2.6, 57], ['villager', xs + 6.8, 66], ['bandit', xs + 4.2, 50], ['bandit', xs + 7.5, 47.5], ['bandit', xs + 3.4, 62], ['bandit', xs + 8.8, 40]];
    for (const [k, x, z] of spots) { if (!onLand(x, z)) continue; corpse(k, k === 'bandit' ? 'enemy' : 'wild', x, z); }
  }

  /* ===================================================================== места под здания ===== */
  private spotValid(def: BDef, cx: number, cz: number): boolean {
    const g = this.g, w = g.world, [fw, fh] = def.size;
    if (cx < 0 || cz < 0 || cx + fw > GW || cz + fh > GH) return false;
    let hmin = 99, hmax = -99;
    for (let j = 0; j < fh; j++) for (let i = 0; i < fw; i++) {
      const idx = (cz + j) * GW + cx + i;
      if (!w.landGrid[idx] || w.block[idx] || g.occ[idx] || w.zoneGrid[idx] !== 1) return false;
      const h = w.heightAt((cx + i + 0.5) * CS, (cz + j + 0.5) * CS); hmin = Math.min(hmin, h); hmax = Math.max(hmax, h);
    }
    if (hmax - hmin > 1.4) return false;
    const x = (cx + fw / 2) * CS, z = (cz + fh / 2) * CS;
    return dist(x, z, this.campP.x, this.campP.z) > 10 && dist(x, z, this.idolP.x, this.idolP.z) > 6.5;
  }
  /** подбирает по одному месту для лесопилки, фермы и каменоломни на поляне (поле — район 1) */
  private planSpots() {
    const g = this.g, w = g.world;
    const trees = w.trees.filter(t => t.amt > 0 && t.zone === 1);
    const overlaps = (def: BDef, cx: number, cz: number) => Object.entries(this.plan).some(([oid, o]) => {
      const od = BDEFS[oid]; return cx < o.cx + od.size[0] + 1 && cx + def.size[0] + 1 > o.cx && cz < o.cz + od.size[1] + 1 && cz + def.size[1] + 1 > o.cz;
    });
    const find = (id: string, ideal: [number, number], score: (x: number, z: number) => number) => {
      const def = BDEFS[id]; let best: Spot | null = null, bs = -1e9;
      for (let cz = 0; cz < GH; cz++) for (let cx = 0; cx < GW; cx++) {
        if (!this.spotValid(def, cx, cz) || overlaps(def, cx, cz)) continue;
        const x = (cx + def.size[0] / 2) * CS, z = (cz + def.size[1] / 2) * CS;
        const s = score(x, z) - dist(x, z, ideal[0], ideal[1]) * 0.25;
        if (s > bs) { bs = s; best = { cx, cz, rot: 0 }; }
      }
      this.plan[id] = best ?? { cx: 40, cz: 20, rot: 0 };
    };
    const forestScore = (x: number, z: number) => { let n = 0; for (const t of trees) if (dist(x, z, t.x, t.z) < 12) n++; return Math.min(n, 14) * 1.2; };
    // ферма — на опушке, у леса (раньше здесь стояла лесопилка); лесопилка — рядом с идолом, в центре поляны (раньше здесь стояла ферма)
    find('farm', [80, 40], forestScore);
    find('sawmill', [this.idolP.x - 5, this.idolP.z + 9], () => 0);
    find('quarry', [96, 64], (x, z) => (w.nodes.some(n => n.kind === 'stone' && dist(n.x, n.z, x, z) < 11) ? 50 : 0));
    // на местах будущих построек деревьев быть не должно: вырубаем всё в границах здания с небольшим запасом
    for (const id of Object.keys(this.plan)) {
      const s = this.plan[id], [fw, fh] = BDEFS[id].size, x0 = (s.cx + fw / 2) * CS, z0 = (s.cz + fh / 2) * CS;
      for (const t of w.trees) if (!t.scn && t.amt > 0 && Math.abs(t.x - x0) < fw * CS / 2 + 1.6 && Math.abs(t.z - z0) < fh * CS / 2 + 1.6) { t.amt = 0; w.updateTree(t, g.seasonF % 4); }
    }
  }
  /** Проверка постановки здания для Input.check: в обучении — только на светящееся место */
  placementError(def: BDef, cx: number, cz: number): string | null {
    const s = this.spots[def.id];
    if (!s) return _t('Сейчас это здание строить не нужно');
    if (cx !== s.cx || cz !== s.cz) return _t('Ставьте здание на светящееся место');
    return null;
  }
  captureGate(zi: number): string | null {
    if (zi !== 1) return _t('Здесь пока нечего захватывать — идите на поляну');
    if (!this.allowCapture) return _t('Сначала осмотритесь');
    return null;
  }

  /* ===================================================================== визуальные метки ===== */
  /** мягкое свечение на земле под местом стройки (радиальный градиент вместо жёсткой рамки) */
  private glowTex(): THREE.CanvasTexture {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128; const c = cv.getContext('2d')!;
    const grd = c.createRadialGradient(64, 64, 4, 64, 64, 62);
    grd.addColorStop(0, 'rgba(255,226,140,.55)'); grd.addColorStop(0.55, 'rgba(255,200,90,.28)'); grd.addColorStop(1, 'rgba(255,180,60,0)');
    c.fillStyle = grd; c.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  private glow(obj: THREE.Object3D, mats: Glow['mats'], fx?: LightBeam): Glow { const o: Glow = { obj, mats, fx }; this.glows.push(o); return o; }
  private dropGlow(o: Glow | undefined) { if (!o) return; this.g.scene.remove(o.obj); o.fx?.dispose(); this.glows = this.glows.filter(x => x !== o); }
  /** Место стройки: золотой «призрак» самого здания на нужной клетке + мягкое свечение земли и световой столб. */
  private showSpot(id: string) {
    const def = BDEFS[id], s = this.spots[id], g = this.g;
    const [fw, fh] = def.size, x0 = (s.cx + fw / 2) * CS, z0 = (s.cz + fh / 2) * CS, y0 = g.world.heightAt(x0, z0);
    const grp = new THREE.Group(), mats: Glow['mats'] = [];
    // призрак здания (та же модель, что при установке, только золотая)
    const ghost = g.input.ghostFor(id);
    if (ghost) {
      const gm = new THREE.MeshStandardMaterial({ color: 0xffe08a, emissive: 0xffa928, emissiveIntensity: 0.75, transparent: true, opacity: 0.5, depthWrite: false });
      ghost.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.material = gm; m.castShadow = false; m.receiveShadow = false; m.renderOrder = 9; } });
      ghost.position.set(x0, y0, z0); grp.add(ghost); this.spotGhost[id] = ghost; mats.push({ m: gm, base: 0.52 });
    }
    // свечение на земле: плоскость по рельефу, мягкие края
    const ext = Math.max(fw, fh) * CS * 1.5;
    const geo = new THREE.PlaneGeometry(ext, ext, 14, 14).rotateX(-Math.PI / 2);
    const p = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setY(i, g.world.heightAt(x0 + p.getX(i), z0 + p.getZ(i)) + 0.14);
    const mat = new THREE.MeshBasicMaterial({ map: this.glowTex(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.8 });
    const mesh = new THREE.Mesh(geo, mat); mesh.position.set(x0, 0, z0); mesh.renderOrder = 8; mesh.frustumCulled = false;
    grp.add(mesh); mats.push({ m: mat, base: 0.85 });
    // световой столб с небес: прозрачный луч с пылинками и светлячками (размер — по размеру здания)
    const fx = new LightBeam({ radius: Math.max(fw, fh) * CS * 0.3, height: 20, dust: 60, flies: 10 });
    fx.group.position.set(x0, y0, z0); grp.add(fx.group);
    g.scene.add(grp);
    this.spotObj[id] = this.glow(grp, mats, fx);
  }
  private hideSpot(id: string) { this.dropGlow(this.spotObj[id]); delete this.spotObj[id]; delete this.spotGhost[id]; }
  private beam(x: number, z: number): Glow {
    const g = this.g, grp = new THREE.Group();
    const h0 = g.world.heightAt(x, z), WATER = 0.3; // кольцо стелется по склону берега и не уходит ни под землю, ни под воду
    const fx = new LightBeam({ radius: 1.05, height: 22, ring: 2.7, dust: 80, flies: 14, ground: (dx, dz) => Math.max(g.world.heightAt(x + dx, z + dz), WATER) - h0 });
    grp.add(fx.group); grp.position.set(x, h0, z); g.scene.add(grp);
    return this.glow(grp, [], fx);
  }
  /* ===================================================================== асинхронные помощники ===== */
  private until(cond: () => boolean, timeout = 0): Promise<void> {
    const end = timeout > 0 ? this.clock + timeout : 0;
    return new Promise<void>(res => { this.waiters.push({ cond: () => cond() || (end > 0 && this.clock >= end), res }); });
  }
  private wait(sec: number) { const end = this.clock + sec; return this.until(() => this.clock >= end); }
  private unitOf(w: Who): Unit | null {
    switch (w) {
      case 'peasant': return this.villagers.find(u => !u.dead && !u.female && u.prof === 'free') ?? this.villagers.find(u => !u.dead) ?? null;
      case 'militia': return this.militia.find(u => !u.dead) ?? this.druz;
      case 'druzhinnik': return this.druz && !this.druz.dead ? this.druz : null;
      case 'bandit': return this.bandits.find(u => !u.dead) ?? null;
      case 'lumberjack': return this.villagers.find(u => !u.dead && u.prof === 'lumberjack') ?? null;
    }
  }
  private nameOf(w: Who) {
    const u = this.unitOf(w);
    if (w === 'bandit') return u?.name ?? _t('Разбойник');
    if (w === 'lumberjack') return u?.name ?? this.names.peasant ?? '';
    return u && !u.dead ? u.name : (this.names[w] ?? '');
  }
  /** Диалог: строка за строкой, каждая ждёт клика / пробела. На время диалога игра стоит. */
  private async say(lines: Line[]) {
    const g = this.g;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i], u = this.unitOf(l.who);
      this.dlg = { who: l.who, name: this.nameOf(l.who), text: l.text, i, n: lines.length, female: !!u?.female && l.who !== 'bandit' };
      g.paused = true; g.emit();
      await new Promise<void>(res => { this.advanceCb = res; });
    }
    this.dlg = null; g.paused = false; g.emit();
  }
  advance() { const cb = this.advanceCb; if (cb) { this.advanceCb = null; cb(); } }
  private setTask(title: string, items: string[], hint?: string) {
    this.task = { title, items: items.map(text => ({ text, done: false })), hint };
    this.g.notify(_t('Новое задание: {0}', title), 'info', true); this.g.emit();
  }
  private tick1(i: number, text?: string) { if (this.task?.items[i]) { this.task.items[i].done = true; if (text) this.task.items[i].text = text; } this.g.emit(); }
  private panTo(pts: [number, number][], dur: number) { this.pan = { pts, t: 0, dur }; return this.until(() => !this.pan); }
  private fadeTo(v: number, ms: number) { this.fade = v; this.fadeMs = ms; this.g.emit(); return this.wait(ms / 1000 + 0.05); }
  /** «Замри»: войска и жители стоят там, где стояли (кроме except). Нужно на время заставок. */
  private holdUnits(on: boolean, except?: Unit | null) {
    for (const u of this.g.units) if (!u.dead && u.team === 'player' && u !== except) { u.flags.hold = on; if (on) { u.path = []; u.state = 'idle'; } }
  }
  private stopAll() { for (const u of this.g.units) if (!u.dead && u.team === 'player' && !this.g.isCapturer(u)) { u.path = []; u.order = { type: 'none' }; u.state = 'idle'; } }

  /* ===================================================================== каждый кадр ===== */
  tick(real: number) {
    const g = this.g;
    this.clock += real;
    // камера: полёт по точкам или слежение за юнитом
    if (this.pan) {
      const p = this.pan; p.t += real; const k = easeIO(clamp(p.t / p.dur, 0, 1));
      const n = p.pts.length - 1; const f = k * n, i = Math.min(n - 1, Math.floor(f)), u = f - i;
      const a = p.pts[i], b = p.pts[i + 1];
      g.cam.tx = lerp(a[0], b[0], u); g.cam.tz = lerp(a[1], b[1], u);
      if (p.t >= p.dur) this.pan = null;
    } else if (this.follow) {
      const f = this.follow(); if (f) { g.cam.tx = f.x; g.cam.tz = f.z; }
    }
    // пульсация светящихся меток
    const t = this.clock;
    const vh = g.renderer.domElement.height || 800;
    for (const o of this.glows) {
      const k = 0.72 + 0.28 * Math.sin(t * 3.2); for (const m of o.mats) m.m.opacity = m.base * k;
      o.fx?.update(t, 0.88 + 0.12 * Math.sin(t * 1.7), g.camera, vh);
    }
    for (const id in this.spotGhost) this.spotGhost[id].visible = g.input.placing?.id !== id; // когда игрок уже держит своё здание — золотой призрак не нужен
    if (this.quake) this.quake.update(real, g.shake);
    if (this.dragon) { this.dragon.update(real); if (this.dragon.done) this.dragon = null; }
    if (this.scaf) { const sc = this.scaf; sc.t = clamp(sc.t + Math.sign(sc.to - sc.t) * Math.min(Math.abs(sc.to - sc.t), real / 4.5), 0, 1); (sc.grp.userData.setAssembly as (k: number) => void)(sc.t); }
    // удержание захвата до конца схватки
    if (this.holdCapture) { const z = g.zones[1]; if (z.capT > 0.5) z.capT = 0.5; }
    // счётчики последнего задания
    if (this.counters && this.task) {
      const c = this.counters, it = this.task.items;
      const set = (i: number, label: string, cur: number, goal: number) => { if (it[i]) { it[i].text = `${label}: ${Math.floor(cur)} / ${goal}`; it[i].done = cur >= goal; } };
      set(1, _t('Дерево'), g.res.wood, c.wood); set(2, _t('Камень'), g.res.stone, c.stone); set(3, _t('Еда'), g.res.food, c.food);
    }
    this.fightTick(real); this.retreatTick();
    // ожидания сценария
    if (this.waiters.length) {
      const ready = this.waiters.filter(w => { try { return w.cond(); } catch { return true; } });
      if (ready.length) { this.waiters = this.waiters.filter(w => !ready.includes(w)); for (const w of ready) w.res(); }
    }
  }

  /** «Режиссёр» боя: бой настоящий (удары, отлёты, смерти), режиссёр лишь подталкивает исход —
   *  ополченцы гибнут, дружинник выживает (его нельзя сбить с ног и убить), разбойники падают только после ополченцев. */
  private fightTick(real: number) {
    if (!this.fightOn) return;
    this.fightAcc += real; if (this.fightAcc < 0.5) return;
    const dt = this.fightAcc; this.fightAcc = 0;
    const g = this.g; if (g.paused) return;
    const bandits = this.bandits.filter(b => !b.dead), militia = this.militia.filter(m => !m.dead), druz = this.druz;
    if (druz && !druz.dead && druz.hp < druz.maxHp * 0.3) druz.hp = druz.maxHp * 0.3; // сюжетная броня
    // бойцы без цели берут ближайшего противника — схватка не «замирает»
    const nearest = (u: Unit, list: Unit[]) => list.filter(x => !x.dead).sort((a, b) => dist(a.x, a.z, u.x, u.z) - dist(b.x, b.z, u.x, u.z))[0] ?? null;
    for (const u of [...militia, druz]) {
      if (!u || u.dead || u.cb.phase === 'fly' || u.cb.phase === 'down' || u.cb.phase === 'getup') continue;
      const t = u.target as Unit | null;
      if (!t || t.dead || t.team === 'player') { const n = nearest(u, bandits); if (n) orderAttack(g, u, n); }
    }
    if (militia.length) {
      for (const b of bandits) b.flags.minHp = b.maxHp * 0.4; // пока живы ополченцы, разбойников не «добить»
      for (const m of militia) {
        const foe = bandits.find(b => dist(b.x, b.z, m.x, m.z) < 3.4);
        if (!foe) continue;
        m.flags.engT = (m.flags.engT ?? 0) + dt;
        if (m.flags.engT > 3.5) g.damage(foe, m, 8); // затянувшийся бой ополченцы не выдерживают (бой короткий)
      }
    } else if (druz && !druz.dead) {
      for (const b of bandits) { delete b.flags.minHp; if (dist(b.x, b.z, druz.x, druz.z) < 3.8) g.damage(druz, b, 12); } // дружинник добивает шайку быстро
    }
    if (this.clock - this.fightStart > 40) { // страховка: бой не должен тянуться вечно
      for (const m of militia) g.damage(bandits[0] ?? null, m, 999);
      for (const b of bandits) { delete b.flags.minHp; g.damage(druz ?? null, b, 999); }
    }
  }

  /* ===================================================================== сценарий ===== */
  start() {
    if (this.started) return; this.started = true;
    const g = this.g;
    g.started = true; g.paused = false; g.hideScene = false;
    this.initCamera();
    this.run().catch(e => console.error('tutorial', e));
  }

  private async run() {
    const g = this.g, w = g.world;
    this.cine = true;
    this.holdUnits(true); // в начале все стоят на месте, лицом к камере
    this.fade = 1; g.emit(); await this.wait(0.5);
    this.fade = 0; this.fadeMs = 2200; g.emit(); await this.wait(1.4);

    /* ---------- 1. Высадка ---------- */
    await this.say([
      { who: 'peasant', text: _t('Вот и добрались, слава богам... Долго же нас по водам несло. Куда ж теперь путь держать?') },
      { who: 'militia', text: _t('Куда князь велел, туда и пришли. Сказывают, за этими водами земли тучные: леса зверем полны, реки — рыбой.') },
      { who: 'peasant', text: _t('Сказывать-то всякое можно. А что нас тут ждёт — один Велес ведает.') },
      { who: 'druzhinnik', text: _t('Сперва оглядим окрестности. Сыщем место для села, поглядим, есть ли окрест лес да камень. Без припасов долго нам не протянуть.') },
    ]);
    this.cine = false;
    this.holdUnits(false); // камера остаётся на том же стандартном плане, что и в начале (без отдаления)

    /* ---------- 2. Исследуйте новые земли ---------- */
    const bp = this.borderPoint();
    const mark = this.beam(bp.x, bp.z);
    this.setTask(_t('Исследуйте новые земли'), [_t('Дойдите до границы побережья (светящийся столб)')],
      _t('Выделите отряд (ЛКМ или рамкой) и правой кнопкой мыши отправьте к светящемуся столбу. Колесо — масштаб, WASD или края экрана — камера.'));
    await this.until(() => g.units.some(u => !u.dead && u.team === 'player' && dist(u.x, u.z, bp.x, bp.z) < 5.5));
    this.tick1(0); this.dropGlow(mark);
    // заставка: войска замерли на месте, камера медленно и прямо плывёт к месту будущей Градницы
    this.cine = true; this.stopAll(); this.holdUnits(true); g.input.clearSel(); g.input.cancelPlacing();
    this.task = null; g.emit();
    await this.wait(0.3);
    const fire = this.campP;
    await this.wait(1.0);
    await this.panTo([[g.cam.tx, g.cam.tz], [fire.x, fire.z]], 9); // быстрее прежних 14 с
    this.gatherAtBorder(bp); // пока камера далеко, отряд встаёт у самой границы — до поляны идти недалеко
    await this.wait(0.8);
    await this.say([{ who: 'druzhinnik', text: _t('Вот здесь и встанет наш первый Град. Отсюда и пойдёт Велес!') }]);
    // барьер у поляны снят
    for (let i = 0; i < GW * GH; i++) if (w.zoneGrid[i] === 1) w.block[i] &= ~4;
    g.cam.ty = 0.55; g.centerOn(bp.x + 2, bp.z, false);
    await this.wait(1.6);
    this.holdUnits(false);
    this.cine = false;

    /* ---------- 3. Захват участка ---------- */
    this.allowCapture = true;
    this.setTask(_t('Захватите новый участок'), [_t('Выбрать поляну и начать захват')],
      _t('Щёлкните ЛКМ по поляне за границей — откроется карточка района. Нажмите «Захватить»: поселенец пойдёт ставить идола Велеса.'));
    await this.until(() => !!g.zones[1].capUnit);
    this.tick1(0);
    await this.captureScene();

    /* ---------- 4. Бой: воины сами бросаются в схватку (это сцена, а не задание), жизней не видно ---------- */
    this.beginFight();
    await this.until(() => this.bandits.every(b => b.dead));
    this.fightOn = false; this.follow = null; this.retreat = [];
    for (const u of g.units) if (u.flags.noBar) u.flags.noBar = false;
    delete this.druz.flags.minHp; this.druz.flags.noKnock = false; this.holdUnits(false);
    await this.wait(2.5);
    this.holdCapture = false;
    await this.until(() => g.zones[1].owner === 1, 25);
    for (const m of this.militia) m.flags.engT = 0;
    if (this.druz && !this.druz.dead) this.druz.hp = Math.max(this.druz.hp, this.druz.maxHp * 0.65);
    this.cine = true; g.input.clearSel(); this.stopAll(); // камера остаётся на месте, к говорящему не прыгает
    g.cam.td = STD_TD; g.cam.tp = STD_TP; // после схватки — снова обычный план (без приближения)
    await this.say([{ who: 'druzhinnik', text: _t('Ну, будет! Что стали, как вкопанные? Беритесь за дело! Здесь и срубим Градницу!') }]);
    this.cine = false;
    g.cam.td = STD_TD; g.cam.tp = STD_TP;

    /* ---------- 5. Лесопилка ---------- */
    this.setTask(_t('Построить лесопилку и назначить лесоруба'), [_t('Построить лесопилку'), _t('Назначить лесоруба')],
      _t('Откройте «Строительство» → «Лесопилка» и поставьте её на светящееся место. Затем выделите крестьянина и назначьте его лесорубом (кнопка профессии в карточке или ПКМ по лесопилке).'));
    await this.buildOne('sawmill', 0);
    await this.until(() => g.units.some(u => !u.dead && u.team === 'player' && u.prof === 'lumberjack' && u.job?.type === 'sawmill'));
    this.tick1(1); await this.wait(1.2);
    this.cine = true; // на стройке камера принадлежит игроку: к говорящим не приближается
    await this.say([{ who: 'lumberjack', text: _t('Зима у порога, а харчи на исходе. Что ж делать-то станем?') }]);
    this.cine = false;

    /* ---------- 6. Ферма ---------- */
    this.setTask(_t('Построить ферму'), [_t('Построить ферму'), _t('Назначить фермера')],
      _t('В меню строительства появилась «Ферма» — поставьте её на светящееся место, потом назначьте земледельца (ПКМ по ферме или профессия в карточке жителя).'));
    await this.buildOne('farm', 0);
    await this.until(() => g.units.some(u => !u.dead && u.team === 'player' && u.prof === 'farmer' && u.job?.type === 'farm'));
    this.tick1(1); await this.wait(1.2);
    this.cine = true; 
    await this.say([{ who: 'druzhinnik', text: _t('Ну вот и почин сделан. Дай-то боги, чтобы и дальше так шло.') }]);
    this.cine = false;

    /* ---------- 7. Градница ---------- */
    this.counters = { ...GOAL };
    this.setTask(_t('Построить Градницу'), [_t('Построить каменоломню и назначить каменщика'), '', '', ''],
      _t('Для Градницы нужны запасы. Поставьте каменоломню на светящееся место, назначьте работников и дождитесь, пока счётчики наполнятся. Если долго — ускорьте время кнопками слева внизу.'));
    this.cine = true; 
    await this.say([{ who: 'peasant', text: _t('Надобно нам больше камня, хлеба и дерева!') }]);
    this.cine = false;
    await this.buildOne('quarry', 0);
    await this.until(() => g.units.some(u => !u.dead && u.team === 'player' && u.prof === 'mason' && u.job?.type === 'quarry'));
    this.tick1(0);
    await this.until(() => g.res.wood >= GOAL.wood && g.res.stone >= GOAL.stone && g.res.food >= GOAL.food);
    this.counters = null; this.highlight = null;
    g.notify(_t('Припасов достаточно — можно закладывать Градницу!'), 'good');
    await this.wait(2.5);

    /* ---------- 8. Финал: градница встаёт на место ---------- */
    this.cine = true; g.input.clearSel(); g.input.cancelPlacing(); this.task = null;
    await this.fadeTo(1, 1600);
    if (this.scaf) { g.scene.remove(this.scaf.grp); this.scaf = null; } // леса уходят — на их месте встаёт Градница
    const th = g.townhall;
    th.group.visible = true; th.cd = 0; th.smokeAt = this.smokeSaved;
    g.puff(th.x, 1.5, th.z, 'dust', 26); g.shock.add(th.x, th.group.position.y, th.z, 24, 3.2);
    // пока экран чёрный, все собираются вместе на площади у градницы и дальше стоят на месте
    const plaza = this.gatherOnPlaza(th);
    // камера — близко: градница и её жители перед ней, взгляд обычный (как в игре), без высоты «с орбиты»
    const c = g.cam; c.ty = c.yaw = 0.55; c.td = c.dist = 31; c.tp = c.pitch = 0.74;
    g.centerOn(lerp(th.x, plaza.x, 0.62), lerp(th.z, plaza.z, 0.62), true);
    await this.wait(0.8); sfx.onBuilt(th);
    await this.fadeTo(0, 2000); await this.wait(1.2);
    
    await this.say([
      { who: 'druzhinnik', text: _t('Вот и начался наш сказ — сказ о новом Граде.') },
      { who: 'peasant', text: _t('Слава Велесу!') },
    ]);
    // музыка затихает; тишина, потом дрожь земли и полёт змея
    hushMusic(3.2);
    await this.wait(0.6);
    await this.dragonScene();
    await this.wait(0.8);
    await this.say([
      { who: 'peasant', text: _t('Ох, чует сердце моё — ждёт нас лихо великое...') },
      { who: 'druzhinnik', text: _t('Ждёт нас путь дальний да дела славные!') },
    ]);
    // заставка с названием: без затемнения — надпись проявляется прямо поверх сцены, где остановилась камера
    this.title = playStory('veles-title.mp3', 'music', { fadeIn: 1.2 });
    this.logo = true; g.emit();
  }

  /** Все живые жители и воины встают кучкой на площади перед градницей — со стороны камеры, лицом к ней — и замирают. */
  private gatherOnPlaza(th: { x: number; z: number }): { x: number; z: number } {
    const g = this.g, yaw = g.cam.ty, dx = Math.sin(yaw), dz = Math.cos(yaw); // от градницы в сторону камеры
    const units = g.units.filter(u => !u.dead && u.team === 'player');
    const free = (x: number, z: number, taken: { x: number; z: number }[]) =>
      !g.blockedFor(x, z, false) && g.world.heightAt(x, z) > 0.35 && taken.every(t => dist(t.x, t.z, x, z) > 1.25);
    // центр площади: первая свободная точка на луче «градница → камера»
    let plaza = { x: th.x + dx * 8.5, z: th.z + dz * 8.5 };
    for (const k of [8.5, 9.5, 10.5, 7.5, 11.5, 12.5]) { const x = th.x + dx * k, z = th.z + dz * k; if (free(x, z, [])) { plaza = { x, z }; break; } }
    const taken: { x: number; z: number }[] = [];
    const order = [...units].sort((a, b) => (a.kind === 'villager' ? 1 : 0) - (b.kind === 'villager' ? 1 : 0)); // воины — в первом ряду
    order.forEach((u, i) => {
      let placed = false;
      for (let ring = 0; ring < 6 && !placed; ring++) {
        for (let tryN = 0; tryN < 14 && !placed; tryN++) {
          const a = (i * 2.4 + tryN * 0.9) + ring * 0.7, r = 1.4 + ring * 1.25 + (i % 3) * 0.35;
          const x = plaza.x + Math.cos(a) * r * 1.35, z = plaza.z + Math.sin(a) * r;
          if (!free(x, z, taken)) continue;
          taken.push({ x, z }); u.x = x; u.z = z; u.y = Math.max(0, g.world.heightAt(x, z)); placed = true;
        }
      }
      u.path = []; u.pi = 0; u.order = { type: 'none' }; u.state = 'idle'; u.target = null; u.flags.hold = true; u.flags.capturing = false;
      u.rot = yaw + ((i % 4) - 1.5) * 0.12; u.home = { x: u.x, z: u.z }; u.flags.park = { x: u.x, z: u.z };
      u.group.position.set(u.x, u.y, u.z); u.group.rotation.y = u.rot;
    });
    return plaza;
  }

  /** Тишина → дрожь земли и камеры (с грохотом землетрясения) → звучит dragon-fly.mp3 и над Градницей, ровно посередине экрана, пролетает огромная тень змея. */
  private async dragonScene() {
    const g = this.g, th = g.townhall, cam = g.camera;
    // камера плавно ставит Градницу в центр кадра: тень пройдёт прямо над ней
    const c = g.cam;
    await this.panTo([[c.tx, c.tz], [th.x, th.z]], 3.0);
    await this.wait(0.7);
    c.x = c.tx; c.z = c.tz; c.dist = c.td; c.yaw = c.ty; c.pitch = c.tp; g.updateCamera(0); // камера уже встала — фиксируем её для расчёта
    cam.updateMatrixWorld(true);
    // экранные «вправо» (на земле) — из матрицы камеры; тень летит строго поперёк экрана, слева направо
    const e = cam.matrixWorld.elements; let rx = e[0], rz = e[2]; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
    const Y = 12;
    // точка плоскости тени, которая на экране совпадает с центром Градницы (по горизонтали — середина кадра)
    const v = new THREE.Vector3();
    const hit = (nx: number, ny: number) => {
      v.set(nx, ny, 0.5).unproject(cam); const d = v.sub(cam.position).normalize();
      const t = (Y - cam.position.y) / d.y; return { x: cam.position.x + d.x * t, z: cam.position.z + d.z * t };
    };
    const thTop = v.set(th.x, th.group.position.y + Math.min(5, th.top) * 0.45, th.z).project(cam);
    const ny = clamp(thTop.y, -0.25, 0.35);
    const mid = hit(0, ny), l = hit(-1, ny), r = hit(1, ny);
    const screenW = dist(l.x, l.z, r.x, r.z);
    const W = clamp(screenW * 1.5, 28, 120);           // тень крупнее экрана: голова и хвост уходят за края кадра
    const L = W * 0.5 + screenW * 0.5 + 6, DUR = (2 * L) / 7.2;
    // нарастающая дрожь камеры (землетрясение) и грохот
    const quake = Quake.create();
    const ease = async (to: number, sec: number) => {
      const from = g.shake, t0 = this.clock;
      await this.until(() => { const k = clamp((this.clock - t0) / sec, 0, 1); g.shake = lerp(from, to, k); return k >= 1; });
    };
    this.quake = quake;
    await ease(0.22, 1.1);
    const snd = playStory('dragon-fly.mp3', 'sfx', { k: 1 }), tSnd = this.clock;
    await this.wait(0.6);
    this.dragon = new DragonShadow(g.scene, [mid.x - rx * L, mid.z - rz * L], [mid.x + rx * L, mid.z + rz * L], DUR, Y, W);
    // дрожь сильнее всего, когда змей над головой, потом стихает
    await this.wait(Math.max(1, DUR * 0.5 - 2.4)); await ease(0.42, 2.4);
    await this.until(() => !this.dragon, 40);
    await ease(0, 2.0);
    g.shake = 0;
    const left = 18.4 - (this.clock - tSnd); // запись ≈ 18 с — даём ей договорить, потом идут реплики
    if (left > 0) await this.wait(Math.min(left, 4));
    snd.stop(0.8);
    quake?.stop(1.4); this.quake = null;
  }

  /** Один круг «показать место — дождаться постановки — дождаться завершения» (стройку можно отменить — тогда место снова светится). */
  private async buildOne(id: string, itemIdx: number) {
    const g = this.g;
    this.allowed.add(id); this.highlight = id;
    const exists = () => g.buildings.find(b => b.type === id && !b.dead);
    for (;;) {
      this.spots[id] = this.plan[id]; this.showSpot(id);
      const s = this.spots[id], x = (s.cx + BDEFS[id].size[0] / 2) * CS, z = (s.cz + BDEFS[id].size[1] / 2) * CS;
      // камера остаётся под управлением игрока: к месту стройки её не уводим (место подсвечено светящимся столбом)
      void x; void z; g.emit();
      await this.until(() => !!exists());
      this.hideSpot(id); delete this.spots[id]; this.highlight = null; g.input.cancelPlacing();
      await this.until(() => { const b = exists(); return !b || b.done; });
      const b = exists(); if (b && b.done) break;
      this.highlight = id;
    }
    this.tick1(itemIdx); g.emit();
  }

  /** Точка на границе побережья с полем: ближайшая к центру пути между районами */
  private borderPoint(): { x: number; z: number } {
    const w = this.g.world; let best = { x: 58, z: 56 }, bd = 1e9;
    for (let cz = 1; cz < GH - 1; cz++) for (let cx = 1; cx < GW - 1; cx++) {
      const i = cz * GW + cx; if (w.zoneGrid[i] !== 0 || !w.landGrid[i] || w.block[i] & 1) continue;
      if (![i + 1, i - 1, i + GW, i - GW].some(j => w.zoneGrid[j] === 1 && w.landGrid[j])) continue;
      const x = (cx + 0.5) * CS, z = (cz + 0.5) * CS, d = dist(x, z, 58, 56);
      if (d < bd) { bd = d; best = { x: x - 1.6, z }; }
    }
    return best;
  }

  /** Заставка захвата: поселенец у идола, остальные рядом, из леса выбегает шайка */
  private async captureScene() {
    const g = this.g, z = g.zones[1], p = g.zonePoint(1);
    this.cine = true; g.input.clearSel(); g.input.cancelPlacing(); this.task = null; this.holdCapture = true; g.emit();
    const capper = z.capUnit!;
    this.villagers = [capper, ...this.villagers.filter(v => v !== capper)];
    this.names.peasant = capper.name;
    this.follow = () => ({ x: capper.x, z: capper.z });
    // остальные подходят к идолу и стоят рядом
    const others = g.units.filter(u => !u.dead && u.team === 'player' && u !== capper);
    // справа от идола (поселенец строит его слева): дуга вокруг, чтобы не толпиться у мастера
    others.forEach((u, i) => { const a = -0.55 + (i / Math.max(1, others.length - 1) - 0.5) * 2.4, r = 4.2 + (i % 2) * 1.3; u.flags.hold = false; orderMove(g, u, p.x + Math.cos(a) * r, p.z + Math.sin(a) * r); });
    await this.until(() => capper.flags.capturing, 45);
    if (!z.banner) z.banner = g.makeBanner(p.x, p.z, true);
    this.follow = null; g.cam.tx = p.x; g.cam.tz = p.z;
    await this.until(() => others.every(u => dist(u.x, u.z, p.x, p.z) < 7.5), 14);
    this.holdUnits(true, capper); // дальше все стоят на месте: на разбойников не бегут, пока не кончится разговор
    await this.until(() => z.capT >= 0.45, 8); // идол вырастает
    await this.wait(0.8);
    await this.townScene(); // небольшая сценка: затемнение, леса на месте Градницы, реплика крестьянина
    // шайка выходит из тумана с верхней части карты и останавливается на открытом месте напротив наших
    const spot = this.openApproach(p);
    this.bandits = [];
    for (let i = 0; i < 4; i++) {
      const u = g.spawnUnit('bandit', 'enemy', spot.sx + (i % 2) * 1.6 - 0.8, spot.sz + Math.floor(i / 2) * 1.6 - 0.8);
      u.maxHp = u.hp = 52; u.order = { type: 'none' }; u.flags.scripted = true; u.home = { x: p.x, z: p.z };
      u.group.visible = g.cellVisible(u.x, u.z); // пока шайка в тумане — её не видно
      const side = (i - 1.5) * 1.9; // стоят шеренгой, лицом к нашим
      orderMove(g, u, spot.ex + spot.px * side, spot.ez + spot.pz * side, true);
      this.bandits.push(u);
    }
    g.notify(_t('На поляну выходят вооружённые люди!'), 'bad', true);
    this.follow = () => { const b = this.bandits[0]; return b ? { x: (b.x + p.x) / 2, z: (b.z + p.z) / 2 } : null; };
    await this.until(() => this.bandits.every(b => !b.path.length), 24);
    this.follow = null; this.stopBandits();
    // кадр: обычный масштаб, в нём — и наши (у идола), и разбойники; камера больше не двигается до конца разговора
    const mineNow = g.units.filter(u => !u.dead && u.team === 'player');
    const all = [...mineNow, ...this.bandits];
    let mx = 0, mz = 0; for (const u of all) { mx += u.x; mz += u.z; } mx /= all.length; mz /= all.length;
    const yaw = g.cam.ty; // сдвиг к камере: действующие лица оказываются выше панели диалога
    g.cam.td = STD_TD; g.cam.tp = STD_TP; g.cam.tx = mx + Math.sin(yaw) * 2.6; g.cam.tz = mz + Math.cos(yaw) * 2.6;
    
    await this.say([
      { who: 'bandit', text: _t('Эй, ты! А ну, стой!') },
      { who: 'militia', text: _t('Кто такие будете? Назовитесь!') },
      { who: 'bandit', text: _t('Тут мы спрашиваем! Кто вам дозволил наш лес рубить?') },
      { who: 'peasant', text: _t('Не ведали мы, что здесь кто живёт!') },
      { who: 'druzhinnik', text: _t('Мы здесь по княжьему слову! Велено нам Град тут поставить! Не чините нам помех!') },
      { who: 'bandit', text: _t('Князь? Ха! Далече ваш князь отсель. Здесь его слово — что ветер в поле.') },
      { who: 'druzhinnik', text: _t('Мы ссоры не ищем. Земля нам надобна, чтобы селиться. Не тронем вас, коли и вы нас не тронете.') },
      { who: 'bandit', text: _t('А нам, стало быть, глядеть, как вы тут обживаетесь? Оставьте припасы все до крохи, а сами ступайте восвояси, к своему Князю!') },
      { who: 'druzhinnik', text: _t('Негоже так с людьми речи вести!') },
      { who: 'bandit', text: _t('Слыхали, братцы? Гости-то по-хорошему разуметь не желают.') },
      { who: 'peasant', text: _t('Что же теперь станется с нами?!') },
      { who: 'druzhinnik', text: _t('Делайте своё дело да держитесь купно. Эти земли нам ещё отстаивать придётся!') },
    ]);
    // кино продолжается: сразу за разговором — схватка (камера приблизится в beginFight)
  }
  /** Сценка перед появлением шайки: экран темнеет, на месте будущей Градницы — строительные леса (как при стройке зданий),
   *  крестьянин говорит о будущем Граде, затем камера возвращается к идолу. */
  private async townScene() {
    const g = this.g, th = g.townhall, c = g.cam;
    this.follow = null;
    const back = { x: c.tx, z: c.tz };
    await this.fadeTo(1, 1100);
    const grp = makeScaffold(th.w * CS * 0.95, th.h * CS * 0.95, Math.min(7.5, Math.max(2.2, th.top * 0.85)));
    grp.position.set(th.x, th.group.position.y, th.z);
    g.scene.add(grp); this.scaf = { grp, t: 0, to: 1 };
    c.td = STD_TD; c.tp = STD_TP; g.centerOn(th.x, th.z, true);
    await this.wait(0.6);
    await this.fadeTo(0, 1300);
    await this.wait(1.6); // леса поднимаются на глазах
    await this.say([{ who: 'peasant', text: _t('Красен будет наш Град!') }]);
    await this.fadeTo(1, 900);
    g.centerOn(back.x, back.z, true);
    await this.wait(0.5);
    await this.fadeTo(0, 1300);
    await this.wait(0.8);
  }

  /** Весь отряд встаёт кучкой у самой границы поляны (на стороне побережья): до идола идти недалеко. Вызывается, пока камера далеко. */
  private gatherAtBorder(bp: { x: number; z: number }) {
    const g = this.g, w = g.world, cx = bp.x - 0.4, cz = bp.z;
    const taken: { x: number; z: number }[] = [];
    const free = (x: number, z: number) => !g.blockedFor(x, z, false) && w.heightAt(x, z) > 0.35 && w.zoneAt(x, z) === 0 && taken.every(t => dist(t.x, t.z, x, z) > 1.2);
    g.units.filter(u => !u.dead && u.team === 'player').forEach((u, i) => {
      let placed = false;
      for (let ring = 0; ring < 8 && !placed; ring++) for (let k = 0; k < 14 && !placed; k++) {
        const a = i * 2.4 + k * 0.9 + ring * 0.7, r = 0.6 + ring * 1.1;
        const x = cx + Math.cos(a) * r * 1.2, z = cz + Math.sin(a) * r;
        if (!free(x, z)) continue;
        taken.push({ x, z }); u.x = x; u.z = z; u.y = Math.max(0, w.heightAt(x, z)); placed = true;
      }
      u.path = []; u.pi = 0; u.order = { type: 'none' }; u.state = 'idle'; u.target = null;
      u.rot = Math.PI / 2 + ((i % 4) - 1.5) * 0.12; // лицом к поляне
      u.home = { x: u.x, z: u.z }; u.flags.park = { x: u.x, z: u.z };
      u.group.position.set(u.x, u.y, u.z); u.group.rotation.y = u.rot;
    });
  }

  /** Выход шайки из тумана: идёт с верхней части карты (сверху экрана). Точка появления — в тумане за краем открытой земли,
   *  точка остановки — на открытом месте напротив наших, «вдоль строя» — (px, pz). Деревья на пути шайки вырубаются. */
  private openApproach(p: { x: number; z: number }) {
    const g = this.g, w = g.world, yaw = g.cam.ty;
    const rx = Math.cos(yaw), rz = -Math.sin(yaw), ux = -Math.sin(yaw), uz = -Math.cos(yaw); // экранные «вправо» и «вверх» на земле
    const want = Math.atan2(uz * 0.95 + rz * 0.2, ux * 0.95 + rx * 0.2);                    // вверх по экрану, чуть правее центра
    const trees = w.trees.filter(t => t.amt > 0 && !t.scn);
    const clear = (x: number, z: number, r: number) => !trees.some(t => Math.abs(t.x - x) < r && Math.abs(t.z - z) < r && dist(t.x, t.z, x, z) < r);
    const walk = (x: number, z: number) => !g.blockedFor(x, z, true) && w.heightAt(x, z) > 0.45;
    const seen = (x: number, z: number) => g.cellVisible(x, z);
    type Ap = { sx: number; sz: number; ex: number; ez: number; px: number; pz: number };
    let best: Ap | null = null, bs = 1e9;
    for (let da = 0; da <= 1.5; da += 0.08) for (const sg of [1, -1]) {
      const a = want + da * sg, ca = Math.cos(a), sa = Math.sin(a);
      const ex = p.x + ca * 12.5, ez = p.z + sa * 12.5;      // остановка: на ≈12 ед. от идола
      if (!walk(ex, ez) || !seen(ex, ez) || !clear(ex, ez, 4.5)) continue;
      let d0 = 0; for (let d = 14; d <= 56; d += 1) { const x = p.x + ca * d, z = p.z + sa * d; if (!seen(x, z)) { d0 = d; break; } }
      if (!d0) continue;
      const D = Math.min(58, d0 + 5), sx = p.x + ca * D, sz = p.z + sa * D;
      if (!walk(sx, sz)) continue;
      let ok = true;
      for (let d = 13; d <= D && ok; d += 1.5) { const x = p.x + ca * d, z = p.z + sa * d; ok = walk(x, z) && (!seen(x, z) || clear(x, z, 2.4)); }
      for (let k = -2; k <= 2 && ok; k++) { const x = ex - sa * k * 1.9, z = ez + ca * k * 1.9; ok = walk(x, z) && clear(x, z, 1.6); } // место под шеренгу
      if (!ok) continue;
      if (da < bs) { bs = da; best = { sx, sz, ex, ez, px: -sa, pz: ca }; }
    }
    if (!best) { // запасной вариант: прямо «сверху», как есть
      const ca = Math.cos(want), sa = Math.sin(want); let D = 44;
      for (let d = 44; d > 14; d -= 1) if (walk(p.x + ca * d, p.z + sa * d)) { D = d; break; }
      best = { sx: p.x + ca * D, sz: p.z + sa * D, ex: p.x + ca * 12.5, ez: p.z + sa * 12.5, px: -sa, pz: ca };
    }
    // расчищаем дорогу шайки: деревья вдоль пути (в том числе в тумане, у кромки) исчезают
    const len = dist(best.sx, best.sz, best.ex, best.ez), n = Math.ceil(len / 1.5);
    for (let k = 0; k <= n; k++) {
      const x = lerp(best.sx, best.ex, k / n), z = lerp(best.sz, best.ez, k / n);
      for (const t of trees) if (t.amt > 0 && Math.abs(t.x - x) < 2.2 && Math.abs(t.z - z) < 2.2 && dist(t.x, t.z, x, z) < 2.2) { t.amt = 0; w.updateTree(t, g.seasonF % 4); }
    }
    return best;
  }

  /** Когда начинается схватка, жители (все, кроме воинов — в том числе мастер у идола) немного отбегают от неё и там замирают. */
  private scatterCivilians(fighters: Unit[]) {
    const g = this.g, w = g.world;
    const civ = g.units.filter(u => !u.dead && u.team === 'player' && !fighters.includes(u));
    const foes = this.bandits.filter(b => !b.dead);
    if (!civ.length || !foes.length) return;
    let bx = 0, bz = 0; for (const b of foes) { bx += b.x; bz += b.z; } bx /= foes.length; bz /= foes.length;
    const taken: { x: number; z: number }[] = [];
    const ok = (x: number, z: number) => !g.blockedFor(x, z, false) && w.heightAt(x, z) > 0.45 && w.zoneAt(x, z) <= 1 && taken.every(t => dist(t.x, t.z, x, z) > 1.3);
    civ.forEach((u, i) => {
      let ax = u.x - bx, az = u.z - bz; const l = Math.hypot(ax, az) || 1; ax /= l; az /= l; // направление «от драки»
      let spot: { x: number; z: number } | null = null;
      for (const d of [6 + (i % 3) * 0.9, 5, 4, 7.5, 3]) {
        for (const da of [0, 0.45, -0.45, 0.9, -0.9]) {
          const ca = Math.cos(da), sa = Math.sin(da), x = u.x + (ax * ca - az * sa) * d, z = u.z + (ax * sa + az * ca) * d;
          if (ok(x, z)) { spot = { x, z }; break; }
        }
        if (spot) break;
      }
      u.flags.hold = false; u.flags.capturing = false; u.flags.fleeing = false;
      if (spot) { taken.push(spot); orderMove(g, u, spot.x, spot.z); this.retreat.push({ u, t: this.clock }); }
      else u.flags.hold = true;
    });
  }
  /** отбежавшие жители, дойдя до места, встают и смотрят на схватку */
  private retreatTick() {
    if (!this.retreat.length) return;
    const foes = this.bandits.filter(b => !b.dead); let bx = 0, bz = 0;
    for (const b of foes) { bx += b.x; bz += b.z; } if (foes.length) { bx /= foes.length; bz /= foes.length; }
    this.retreat = this.retreat.filter(r => {
      const u = r.u; if (u.dead) return false;
      if (u.path.length && this.clock - r.t < 8) return true;
      u.flags.hold = true; u.path = []; u.state = 'idle';
      if (foes.length) u.rot = Math.atan2(bx - u.x, bz - u.z);
      return false;
    });
  }

  private stopBandits() { for (const b of this.bandits) { b.path = []; b.order = { type: 'none' }; b.state = 'idle'; } }
  private beginFight() {
    const g = this.g;
    for (const m of this.militia) { m.maxHp = 34; m.hp = Math.min(m.hp, 34); }
    const mine = [...this.militia, this.druz].filter(u => u && !u.dead);
    for (const u of mine) u.flags.hold = false; // в бой идут только воины, жители стоят на месте
    // Дружинник — стойкий: его нельзя сбить с ног, а здоровье не падает ниже четверти — он обязан дожить до конца схватки
    this.druz.flags.noKnock = true; this.druz.flags.minHp = this.druz.maxHp * 0.25;
    // настоящая схватка: наши бегут на разбойников, разбойники — на ближайшего нашего воина (flags.duel, см. ai.ts), здания их не интересуют; жизни над головами скрыты
    const nearest = (u: Unit, list: Unit[]) => list.filter(x => !x.dead).sort((a, b) => dist(a.x, a.z, u.x, u.z) - dist(b.x, b.z, u.x, u.z))[0] ?? null;
    for (const b of this.bandits) {
      b.flags.scripted = false; b.flags.noBar = true; b.flags.duel = true; b.order = { type: 'none' }; b.home = { x: this.idolP.x, z: this.idolP.z };
      b.target = nearest(b, mine);
    }
    for (const m of mine) { m.flags.noBar = true; m.selected = false; const t = nearest(m, this.bandits); if (t) orderAttack(g, m, t); }
    this.scatterCivilians(mine);
    this.fightOn = true; this.fightAcc = 0; this.fightStart = this.clock;
    // камера приближается к месту битвы и следит за ней
    this.cine = true; this.task = null; g.emit();
    g.cam.td = 20; g.cam.tp = 0.74;
    this.follow = () => {
      const all = [...this.bandits, ...mine].filter(u => !u.dead);
      if (!all.length) return null;
      let x = 0, z = 0; for (const u of all) { x += u.x; z += u.z; }
      return { x: x / all.length, z: z / all.length };
    };
  }
}
