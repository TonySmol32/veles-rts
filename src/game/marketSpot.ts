/* =====================================================================
   Рынок Первого Града: где его строить.

   Квест «Постройте рынок» (story.ts, S1_STAGES) раньше позволял поставить рынок в любом месте района побережья. Из-за этого его
   могли поставить ровно туда, где потом встанет торговая пристань (harbor.ts → startPierSite сносит всё в границах стройки + клетка запаса).

   Теперь, пока рынка нет, в Первом Граде он строится только на одном месте:
     • в районе побережья (SHORE_ZONE_KEYS), на суше, а не у самой воды;
     • рядом с будущей пристанью — на GAP клеток восточнее неё, напротив её середины, дверью к морю (rot 3);
     • вне зоны сноса пристани: пристань стоит на клетках findPierSite() ± 1 клетка, рынок — минимум на клетку дальше.
   Место показывает золотая отметка (MarketMark): призрак рынка, свечение на земле и световой столб, плюс кольцо на миникарте.
   В других местах рынок поставить нельзя (Input.check → marketPlacementError). Пока рынка нет, это место и одна свободная ячейка района
   зарезервированы: другие здания их не займут (иначе игрок мог бы застроить отмеченное место и застрять).

   Если место по какой-то причине стало недоступно (сохранение старой версии, где на нём уже что-то стоит), выбирается ближайшее подходящее;
   если подходящих нет вовсе — ограничение снимается, чтобы квест нельзя было заблокировать.
   ===================================================================== */
import * as THREE from 'three';
import type { Game } from './game';
import { MAPCFG, SHORE_ZONE_KEYS, ZONES, type BDef } from './defs';
import { CS, GW, GH } from './world';
import { findPierSite, pierBuilding } from './harbor';
import { LightBeam } from './lightBeam';
import { _t } from '../i18n';

export interface MarketSpot { cx: number; cz: number; rot: number }
/** клетки [x0, x1) × [z0, z1) */
interface Rect { x0: number; x1: number; z0: number; z1: number }

/** рынок — 3×3 клетки */
const M = 3;
/** пристань после поворота лицом к морю — 4×5 клеток (то же, что harbor.ts) */
const PIER_W = 4, PIER_H = 5;
/** сколько клеток свободной земли между зоной пристани и рынком по замыслу */
const GAP = 3;

/** Первый Град — не обучение и не песочница */
const inFirstCity = (g: Game) => g.sid === 's1' && MAPCFG.tutorial && MAPCFG.free && !MAPCFG.sandbox && !g.tut;
const marketExists = (g: Game) => g.buildings.some(b => b.type === 'market' && !b.dead);

/** Идёт квест «Постройте рынок»: Первый Град, рынок ещё ни разу не строили и сейчас его нет (ни готового, ни стройки) */
export function marketQuest(g: Game): boolean {
  return inFirstCity(g) && !((g.stats.built.market ?? 0) > 0) && !marketExists(g);
}

/** Клетки, которые торговая пристань займёт и снесёт (с запасом в клетку, как в harbor.startPierSite); null — места ещё нет */
export function pierRect(g: Game): Rect | null {
  const b = pierBuilding(g);
  if (b) return { x0: b.cx - 1, x1: b.cx + b.w + 1, z0: b.cz - 1, z1: b.cz + b.h + 1 };
  const s = findPierSite(g);
  return s ? { x0: s.cx - 1, x1: s.cx + PIER_W + 1, z0: s.cz - 1, z1: s.cz + PIER_H + 1 } : null;
}
const hits = (cx: number, cz: number, w: number, h: number, r: Rect, pad = 0) => cx < r.x1 + pad && cx + w > r.x0 - pad && cz < r.z1 + pad && cz + h > r.z0 - pad;

/** Подходит ли клетка (cx, cz) как левый верхний угол рынка: суша берега, не у самой воды, ровная, свободная, вне зоны пристани */
function spotOk(g: Game, cx: number, cz: number, pr: Rect | null): boolean {
  const w = g.world;
  if (cx < 1 || cz < 1 || cx + M > GW - 1 || cz + M > GH - 1) return false;
  if (pr && hits(cx, cz, M, M, pr, 1)) return false;
  let zone = -1, hmin = 99, hmax = -99;
  for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
    const idx = (cz + j) * GW + cx + i;
    if (!w.landGrid[idx] || w.block[idx] || g.occ[idx]) return false;
    const zi = w.zoneGrid[idx];
    if (zone < 0) zone = zi; else if (zone !== zi) return false;
    const h = w.heightAt((cx + i + 0.5) * CS, (cz + j + 0.5) * CS); hmin = Math.min(hmin, h); hmax = Math.max(hmax, h);
  }
  if (!SHORE_ZONE_KEYS.includes(ZONES[zone].key) || g.zones[zone].owner !== 1) return false;
  return hmin >= 0.4 && hmax - hmin <= 1.2;
}

/** Лучшее место: ближе всего к «идеальной» точке напротив середины пристани */
function pickSpot(g: Game): MarketSpot | null {
  const pb = pierBuilding(g), site = pb ? { cx: pb.cx, cz: pb.cz, w: pb.w, h: pb.h } : (f => (f ? { cx: f.cx, cz: f.cz, w: PIER_W, h: PIER_H } : null))(findPierSite(g));
  const pr = pierRect(g);
  const ix = site ? site.cx + site.w + GAP : 18, iz = site ? site.cz + Math.round((site.h - M) / 2) : 31;
  let best: MarketSpot | null = null, bs = 1e9;
  for (let cz = 1; cz < GH - M; cz++) for (let cx = 1; cx < GW - M; cx++) {
    if (!spotOk(g, cx, cz, pr)) continue;
    const s = Math.hypot(cx - ix, (cz - iz) * 1.25);
    if (s < bs) { bs = s; best = { cx, cz, rot: 3 }; }
  }
  return best;
}

/** Место рынка. Запоминается в сохранении (flags.marketSpot) и пересчитывается, только если стало недоступным. null — подходящего места нет */
export function marketSpot(g: Game): MarketSpot | null {
  const c = g.flags.marketSpot as MarketSpot | undefined;
  if (c && Number.isFinite(c.cx) && Number.isFinite(c.cz) && spotOk(g, c.cx, c.cz, pierRect(g))) return c;
  const s = pickSpot(g);
  if (s) g.flags.marketSpot = s; else delete g.flags.marketSpot;
  return s;
}
/** центр места в мире (для камеры и миникарты) */
export const spotCenter = (s: MarketSpot) => ({ x: (s.cx + M / 2) * CS, z: (s.cz + M / 2) * CS });

/** Отметка видна (и миникарта рисует кольцо): квест идёт — сюжет уже поручил его игроку (s1Mission) или игрок выбрал рынок в меню */
export function marketMarkAt(g: Game): { x: number; z: number } | null {
  if (!marketQuest(g) || !(g.flags.s1Mission || g.input.placing?.id === 'market')) return null;
  const s = marketSpot(g);
  return s ? spotCenter(s) : null;
}

/** Показать место игроку: камера плавно едет к нему, на экране — уведомление с переходом по клику */
export function showMarketSpot(g: Game, notify = false) {
  const s = marketQuest(g) ? marketSpot(g) : null; if (!s) return;
  const c = spotCenter(s);
  g.centerOn(c.x, c.z);
  if (notify) g.notify(_t('Место для рынка отмечено золотым лучом на берегу — рядом с будущей торговой пристанью'), 'info', true, c);
}
/** камера уже смотрит туда? (если нет — при выборе рынка в меню её стоит подвести) */
export function focusMarketSpot(g: Game) {
  const s = marketQuest(g) ? marketSpot(g) : null; if (!s) return;
  const c = spotCenter(s);
  if (Math.hypot(g.cam.tx - c.x, g.cam.tz - c.z) > 16) g.centerOn(c.x, c.z);
}

/* ------------------------------------------------------------ правила постановки (Input.check) ------------------------------------------------------------ */
/** Ошибка постановки, связанная с рынком и его местом (null — к рынку это не относится / всё в порядке). cx, cz, w, h — габарит ставимого здания в клетках */
export function marketPlacementError(g: Game, def: BDef, cx: number, cz: number, w: number, h: number): string | null {
  if (!inFirstCity(g) || def.wall || def.gate) return null;
  if (def.id === 'market') {
    if (marketQuest(g)) {
      const s = marketSpot(g);
      if (s && (cx !== s.cx || cz !== s.cz)) return _t('Рынок строится на золотой отметке на берегу — рядом с будущей торговой пристанью');
      return null;
    }
    // рынок строят заново (прежний разрушен): место пристани всё равно занимать нельзя — она его снесёт
    const pr = pierBuilding(g) ? null : pierRect(g);
    if (pr && hits(cx, cz, w, h, pr)) return _t('Здесь встанет торговая пристань — рынок стройте рядом');
    return null;
  }
  // другие здания не занимают отмеченное место
  if (marketQuest(g) && g.flags.s1Mission) {
    const s = marketSpot(g);
    if (s && cx < s.cx + M && cx + w > s.cx && cz < s.cz + M && cz + h > s.cz) return _t('Это место отведено под рынок');
  }
  return null;
}
/** Сколько зданий вмещает район, пока рынок не построен: одно место района (побережья) оставлено рынку */
export function marketSlotLimit(g: Game, def: BDef, zone: number, slots: number): number {
  if (!inFirstCity(g) || def.wall || def.gate || !marketQuest(g)) return slots;
  if (def.id === 'market') return Infinity; // рынку на его месте район не откажет
  const s = g.flags.s1Mission ? marketSpot(g) : null;
  return s && g.world.zoneGrid[s.cz * GW + s.cx] === zone ? Math.max(0, slots - 1) : slots;
}
/** Куда «прилипает» призрак рынка (как светящееся место в обучении) */
export function marketSnap(g: Game, id: string): { cx: number; cz: number } | null {
  if (id !== 'market' || !marketQuest(g)) return null;
  return marketSpot(g);
}

/* ------------------------------------------------------------ золотая отметка на земле ------------------------------------------------------------ */
/** Призрак рынка, свечение земли и световой столб — как светящееся место в обучении (tutorial.showSpot). Живёт, пока идёт квест. */
export class MarketMark {
  private g: Game;
  private grp: THREE.Group | null = null;
  private ghost: THREE.Object3D | null = null;
  private ghostMat: THREE.MeshStandardMaterial | null = null;
  private mats: { m: THREE.Material & { opacity: number }; base: number }[] = [];
  private fx: LightBeam | null = null;
  private tex: THREE.CanvasTexture | null = null;
  private geo: THREE.BufferGeometry | null = null;
  private key = ''; private clock = 0; private chk = 0;
  constructor(g: Game) { this.g = g; }

  /** раз в кадр: пульсация и поворот световых лучей; раз в полсекунды — проверка, нужна ли отметка и там ли она */
  update(real: number) {
    const g = this.g;
    this.clock += real; this.chk -= real;
    if (this.chk <= 0) { this.chk = 0.5; this.sync(); }
    if (!this.grp) return;
    const t = this.clock, k = 0.72 + 0.28 * Math.sin(t * 3.2);
    for (const o of this.mats) o.m.opacity = o.base * k;
    this.fx?.update(t, 0.88 + 0.12 * Math.sin(t * 1.7), g.camera, g.renderer.domElement.height || 800);
    if (this.ghost) this.ghost.visible = g.input.placing?.id !== 'market'; // когда игрок уже держит свой рынок — золотой призрак не нужен
  }

  private sync() {
    const g = this.g, c = marketMarkAt(g), s = c ? marketSpot(g) : null;
    if (!c || !s) { this.drop(); return; }
    const key = `${s.cx},${s.cz}`;
    if (key !== this.key) { this.drop(); this.build(s); this.key = key; }
    else if (!this.ghost) this.addGhost(s);
  }

  private addGhost(s: MarketSpot) {
    const g = this.g, grp = this.grp; if (!grp) return;
    const ghost = g.input.ghostFor('market'); if (!ghost) return; // модель ещё не загружена — попробуем позже
    const c = spotCenter(s);
    const gm = new THREE.MeshStandardMaterial({ color: 0xffe08a, emissive: 0xffa928, emissiveIntensity: 0.75, transparent: true, opacity: 0.5, depthWrite: false });
    ghost.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.material = gm; m.castShadow = false; m.receiveShadow = false; m.renderOrder = 9; } });
    ghost.position.set(c.x, g.world.heightAt(c.x, c.z), c.z); ghost.rotation.y = (s.rot * Math.PI) / 2;
    grp.add(ghost); this.ghost = ghost; this.ghostMat = gm; this.mats.push({ m: gm, base: 0.52 });
  }

  private build(s: MarketSpot) {
    const g = this.g, c = spotCenter(s), y0 = g.world.heightAt(c.x, c.z), grp = new THREE.Group();
    this.grp = grp;
    // свечение на земле: плоскость по рельефу с мягкими краями
    const ext = M * CS * 1.5;
    const geo = this.geo = new THREE.PlaneGeometry(ext, ext, 14, 14).rotateX(-Math.PI / 2);
    const p = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setY(i, g.world.heightAt(c.x + p.getX(i), c.z + p.getZ(i)) + 0.14);
    const tex = this.tex = this.glowTex();
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.8 });
    const mesh = new THREE.Mesh(geo, mat); mesh.position.set(c.x, 0, c.z); mesh.renderOrder = 8; mesh.frustumCulled = false;
    grp.add(mesh); this.mats.push({ m: mat, base: 0.85 });
    // световой столб с небес: виден издалека
    const fx = this.fx = new LightBeam({ radius: M * CS * 0.3, height: 20, dust: 60, flies: 10 });
    fx.group.position.set(c.x, y0, c.z); grp.add(fx.group);
    g.scene.add(grp);
    this.addGhost(s);
  }

  private glowTex(): THREE.CanvasTexture {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128; const c = cv.getContext('2d')!;
    const grd = c.createRadialGradient(64, 64, 4, 64, 64, 62);
    grd.addColorStop(0, 'rgba(255,226,140,.55)'); grd.addColorStop(0.55, 'rgba(255,200,90,.28)'); grd.addColorStop(1, 'rgba(255,180,60,0)');
    c.fillStyle = grd; c.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
  }

  private drop() {
    if (this.grp) this.g.scene.remove(this.grp);
    this.fx?.dispose(); this.tex?.dispose(); this.geo?.dispose(); this.ghostMat?.dispose();
    for (const o of this.mats) if (o.m !== this.ghostMat) o.m.dispose();
    this.grp = null; this.ghost = null; this.ghostMat = null; this.fx = null; this.tex = null; this.geo = null; this.mats = []; this.key = '';
  }
  dispose() { this.drop(); }
}
