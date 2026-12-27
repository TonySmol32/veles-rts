import type { Game } from './game';
import type { Building, Unit } from './entities';
import { face, orderMove } from './ai';
import { dist } from './util';
import { CS } from './world';
import { tryAttack, die, knockDown } from '../combat/combat';
import { ANCIENT_AT, spawnAncientShrine } from './shrine';
import * as THREE from 'three';
import { noticeDialog } from '../ui/dialog';
import { GUEST_KINDS, guestQueue, retireGuest, spawnGuest } from './guests';
import { findPierSite, makeShip, pierBuilding, poseShip, sailPose, shipToWorld, startPierSite, SHIP_DECK_Y, type Demolished } from './harbor';
import { _t } from '../i18n';

/* =====================================================================
   Игровая кат-сцена сюжета «Новая земля»: разбойники приходят на пасеку.

   Когда построены рыбацкая пристань и пасека и на них назначены рыбак и пасечник (см. story.ts → updateStory), экран медленно уходит
   в затемнение. Пока он чёрный, камера ставится на пасеку (крупный план), пасечник встаёт у своих ульев, а со стороны Железных гор
   выходит шайка. Затем свет возвращается: разбойники подходят к пасечнику, идёт разговор, шайка бросает факелы в пасеку (те же факелы
   и тот же огонь, что в обычном бою — burn.ts), пасека загорается, разбойники уходят со словами «Мы ещё воротимся…».
   После этого управление возвращается игроку: миссия «Потушите пожар» (story.ts).

   Как это устроено. Сценарий — один async-метод script(): он ждёт реальных событий (until) и показывает реплики (say). Всё, что нужно
   интерфейсу (затемнение, реплика), лежит в полях класса, рисует это ui/CutsceneUI.tsx. Сцену можно пропустить кнопкой — тогда
   finish() ставит всё в то же итоговое состояние (пасека горит, разбойников нет, управление у игрока). Пока сцена идёт, автосохранение
   выключено (save.ts): записывать посреди постановки нечего, а после загрузки сцена просто проиграется заново.
   ===================================================================== */

export type CutWho = 'volkhv' | 'bandit' | 'ataman' | 'beekeeper' | 'peasant' | 'druzhinnik' | 'soldier' | 'merchant' | 'traveler' | 'traveler2' | 'fisher';
export interface CutDlg { who: CutWho; name: string; text: string; i: number; n: number; female: boolean; live: boolean }
interface Line { who: CutWho; text: string; live?: boolean }
interface P2 { x: number; z: number }
/** куда идёт постановочный разбойник и как у него дела с дорогой (см. Cutscene.goTo) */
interface Goal { x: number; z: number; lx: number; lz: number; stuck: number; tries: number }

/** план кадра: куда встают пасечник и разбойники, откуда шайка приходит и куда смотрит камера */
interface Plan { a: number; keeper: P2; bandits: P2[]; spawn: P2; cam: P2 }

const CAM_TD = 17, CAM_TP = 0.6;
/** сцена «Дань»: на каком расстоянии от крестьянина стоит атаман, пока говорит, и на каком останавливается, подойдя, чтобы ударить */
const TRIBUTE_LEAD = 3.8, TRIBUTE_STRIKE = 1.25;
const dir = (o: P2, a: number, r: number): P2 => ({ x: o.x + Math.cos(a) * r, z: o.z + Math.sin(a) * r });

export class Cutscene {
  g: Game;
  /** сцена идёт (автосохранение и случайные события на это время выключены) */
  active = false;
  /** ввод закрыт, игровой интерфейс скрыт */
  cine = false;
  /** затемнение экрана (1 — чёрный) и его длительность */
  fade = 0; fadeMs = 1200;
  dlg: CutDlg | null = null;
  get locked() { return this.cine; }
  get cinematic() { return this.cine; }

  private clock = 0;
  private liveEnd = 0;
  private skipped = false;
  private waiters: { cond: () => boolean; res: () => void }[] = [];
  private advanceCb: (() => void) | null = null;
  private apiary: Building | null = null;
  private keeper: Unit | null = null;
  /** крестьянин, который говорит с разбойниками в сцене «Дань» */
  private speaker: Unit | null = null;
  private strikers: Unit[] = [];
  private paid = false;
  /** наши воины, спрятанные на время сцены: в кадре с беззащитными селянами им не место (иначе непонятно, почему они не защищают людей) */
  private hidden: Unit[] = [];
  private bandits: Unit[] = [];
  /** разбойник, который убегает в сцене «Каменные скалы» */
  private runner: Unit | null = null;
  /** атаман шайки (сцена «Дань»): он говорит за разбойников и сам бьёт крестьянина */
  private lead: Unit | null = null;
  /** пункты назначения шайки: следим, чтобы никто не застрял у дома (см. goTo / watchGoals) */
  private goals = new Map<Unit, Goal>();
  private plan: Plan | null = null;
  private throws: { u: Unit; t: number; threw: boolean }[] = [];
  private dolly: { from: number; to: number; t: number; dur: number } | null = null;
  private saved = { speed: 1, td: 30, tp: 0.78, ty: 0.55 };
  /** сцена «Ладья с гостями»: кто говорит (торговец, путники, рыбак), ладья, гости, за кем едет камера */
  private cast: Partial<Record<CutWho, Unit>> = {};
  private shipV: THREE.Group | null = null;
  private plankC: THREE.Mesh | null = null;
  private guestsC: Unit[] = [];
  private shipAnim: { from: P2; to: P2; yaw: number; t: number; dur: number } | null = null;
  private shipAt: { x: number; z: number; yaw: number } | null = null;
  private follow: Unit | null = null;

  constructor(g: Game) { this.g = g; }

  /* ===================================================================== служебное ===== */
  /** Ждать, пока cond не станет истинным (но не дольше maxSec секунд сцены). При пропуске сцены возвращается сразу. */
  private until(cond: () => boolean, maxSec = 30) {
    const end = this.clock + maxSec;
    return new Promise<void>(res => {
      this.waiters.push({ cond: () => { try { return cond(); } catch { return true; } }, res });
      this.waiters.push({ cond: () => this.clock >= end, res });
    });
  }
  private wait(sec: number) { const end = this.clock + sec; return this.until(() => this.clock >= end, sec + 1); }
  private fadeTo(v: number, ms: number) { this.fade = v; this.fadeMs = ms; this.g.emit(); return this.wait(ms / 1000 + 0.05); }
  /* ----- движение шайки: дойти до своей точки обязательно ----- */
  /** Точка, где можно стоять: сама, если проходима, иначе ближайшая свободная клетка (вдруг там уже стоит дом) */
  private spot(p: P2): P2 {
    const g = this.g, w = g.world;
    if (w.heightAt(p.x, p.z) > 0.45 && !g.blockedFor(p.x, p.z, false)) return p;
    const c = g.nearestPassable(Math.floor(p.x / CS), Math.floor(p.z / CS), false);
    return c ? { x: (c[0] + 0.5) * CS, z: (c[1] + 0.5) * CS } : p;
  }
  /** Проложить путь до t. Ищем его как для наших (дома и стены — препятствия), а не как для налётчика, который «прорубается» сквозь постройки:
   *  так шайка обходит любой дом на дороге. Пути нет вовсе (ход закрыт полностью) — идём напрямик, дальше подстрахует watchGoals. */
  private route(u: Unit, t: P2): boolean {
    const p = this.g.findPath(u.x, u.z, t.x, t.z, false);
    u.flags.blockedBy = null;
    if (p) { u.path = p.length ? p : [{ x: t.x, z: t.z }]; u.pi = 0; return true; }
    u.path = [{ x: t.x, z: t.z }]; u.pi = 0; return false;
  }
  /** Отправить постановочного разбойника в точку */
  private goTo(u: Unit, p: P2) {
    const t = this.spot(p);
    this.goals.set(u, { x: t.x, z: t.z, lx: u.x, lz: u.z, stuck: 0, tries: 0 });
    u.flags.ghost = false; u.state = 'walk';
    this.route(u, t);
  }
  /** Если юнит упёрся (врезался в дом, зажат) — строим путь заново с того места, где он стоит; не помогло трижды — идёт сквозь препятствие (ghost). Сцена не зависнет. */
  private watchGoals(real: number) {
    if (this.g.paused) return; // на паузе (реплика) никто не идёт — это не «застрял»
    for (const [u, k] of this.goals) {
      if (u.dead || !u.path.length) continue;
      if (Math.hypot(u.x - k.lx, u.z - k.lz) > 0.25) { k.lx = u.x; k.lz = u.z; k.stuck = 0; continue; }
      k.stuck += real;
      if (k.stuck < 0.9) continue;
      k.stuck = 0; k.tries++; k.lx = u.x; k.lz = u.z;
      if (k.tries <= 2) this.route(u, k);
      else { u.flags.ghost = true; u.flags.blockedBy = null; u.path = [{ x: k.x, z: k.z }]; u.pi = 0; }
    }
  }
  /** Все шагнули на место? */
  private marched() { for (const u of this.goals.keys()) if (!u.dead && u.path.length) return false; return true; }
  /** Поставить на место тех, кто так и не дошёл (или всех сразу, если сцену пропустили) */
  private snapToGoals() {
    const g = this.g;
    for (const [u, k] of this.goals) {
      if (u.dead) continue;
      if (this.skipped || u.path.length || Math.hypot(u.x - k.x, u.z - k.z) > 1.5) {
        u.x = k.x; u.z = k.z; u.path = []; u.pi = 0; u.y = Math.max(0, g.world.heightAt(u.x, u.z));
        u.group.position.set(u.x, u.y, u.z);
      }
      u.flags.ghost = false; u.flags.blockedBy = null;
    }
  }
  /** Ждать, пока шайка дойдёт (не дольше maxSec); кто не дошёл — оказывается на месте */
  private async march(maxSec: number) {
    await this.until(() => this.marched(), maxSec);
    this.snapToGoals();
  }
  /** постановочный разбойник: не цель для градницы и башен, тревоги не поднимает, в бою не участвует */
  private makeActor(u: Unit) {
    u.order = { type: 'none' }; u.maxHp = u.hp = 999;
    u.flags.scripted = true; u.flags.immortal = true; u.flags.noBar = true; u.flags.cutscene = true; u.bar.visible = false;
  }

  /** Поставить юнита ровно в точку (без пути): положение, высота, модель */
  private put(u: Unit, p: P2) {
    const g = this.g;
    u.x = p.x; u.z = p.z; u.y = Math.max(0, g.world.heightAt(p.x, p.z)); u.path = []; u.pi = 0;
    u.group.position.set(u.x, u.y, u.z);
  }
  /** Наши воины уходят из кадра на всё время сцены (прячем модели — их положение и приказы не трогаем) */
  private hideArmy() {
    for (const u of this.g.units) {
      if (u.dead || u.team !== 'player' || !(u.isSoldier || u.prof === 'warrior')) continue;
      u.flags.cutHidden = true; u.group.visible = false; u.bar.visible = false; this.hidden.push(u);
    }
  }
  private showArmy() {
    for (const u of this.hidden) { u.flags.cutHidden = false; if (!u.dead) u.group.visible = true; }
    this.hidden = [];
  }

  advance() { const cb = this.advanceCb; if (cb) { this.advanceCb = null; cb(); } }
  /** «Пропустить»: сцена домотается до итогового состояния */
  skip() { this.skipped = true; this.advance(); }

  /** Реплики: каждая ждёт клика / пробела; «живая» (live) не ставит игру на паузу и закрывается сама. */
  private async say(lines: Line[]) {
    const g = this.g;
    for (let i = 0; i < lines.length && !this.skipped; i++) {
      const l = lines[i], k = this.cast[l.who] ?? (l.who === 'beekeeper' ? this.keeper : l.who === 'peasant' || l.who === 'druzhinnik' || l.who === 'soldier' ? this.speaker : l.who === 'ataman' ? this.lead : l.who === 'bandit' && this.runner ? this.runner : null);
      this.dlg = { who: l.who, name: k?.name ?? '', text: l.text, i, n: lines.length, female: !!k?.female, live: !!l.live };
      if (l.live) { g.paused = false; this.liveEnd = this.clock + 3.8; } else { g.paused = true; this.liveEnd = 0; }
      g.emit();
      await new Promise<void>(res => { this.advanceCb = res; });
    }
    this.dlg = null; this.liveEnd = 0; g.paused = false; g.emit();
  }

  /* ===================================================================== каждый кадр ===== */
  tick(real: number) {
    if (!this.active) return;
    const g = this.g;
    this.clock += real;
    for (let i = this.waiters.length - 1; i >= 0; i--) {
      const w = this.waiters[i];
      if (this.skipped || w.cond()) { this.waiters.splice(i, 1); w.res(); }
    }
    if (this.dlg?.live && this.liveEnd > 0 && this.clock >= this.liveEnd) this.advance();
    // очень медленный «наезд» камеры во время разговора
    if (this.dolly) { const d = this.dolly; d.t += real; g.cam.td = d.from + (d.to - d.from) * Math.min(1, d.t / d.dur); if (d.t >= d.dur) this.dolly = null; }
    // бросок факелов: клип attack:torch (1.3 с), факел вылетает на ≈0.65 с — как в бою (ai.ts → engage)
    const ap = this.apiary;
    for (const t of this.throws) {
      t.t += real;
      if (t.t < 0 || !ap || ap.dead) continue;
      face(t.u, ap.x, ap.z, 0.3);
      if (t.t >= 0.65 && !t.threw) { t.threw = true; if (!ap.burning) g.burn.throwTorch(t.u, ap); }
      if (t.t >= 1.3) { t.u.flags.scriptAlt = null; t.u.flags.scriptState = null; }
    }
    this.tickTrade(real);
    this.watchGoals(real);
    // сцена «Дань»: атаман бьёт крестьянина (боевая система: настоящий замах и отлёт)
    const sp = this.speaker;
    if (this.strikers.length && sp && !sp.dead) {
      for (const u of this.strikers) {
        face(u, sp.x, sp.z, 0.3); u.state = 'attack';
        if (tryAttack(g.chost, u, sp) && u.cb.plan) { u.cb.plan.finisher = true; u.cb.plan.launch = true; } // удар атамана всегда тяжёлый: промежуточные попадания щадят, последний отбрасывает
      }
    }
    if (this.clock > 240 && !this.skipped) this.skip(); // страховка: сцена не должна затянуться навсегда
  }

  /* ===================================================================== сценарий ===== */
  async playBandits() {
    if (this.active) return;
    const g = this.g;
    const ap = g.buildings.find(b => b.type === 'apiary' && b.done && !b.dead);
    if (!ap) { g.cut = null; return; }
    this.active = true; this.apiary = ap;
    try { await this.script(ap); } catch (e) { console.error('кат-сцена прервана ошибкой', e); } finally { this.finish(); }
  }

  private async script(ap: Building) {
    const g = this.g;
    this.begin();
    await this.wait(0.15);
    // 1. камера медленно уходит в затемнение
    await this.fadeTo(1, 1900);
    // 2. пока экран чёрный: ставим кадр — крупный план пасеки и пасечника, шайка ещё за краем кадра
    this.stage(ap);
    await this.wait(0.8);
    await this.fadeTo(0, 1800);
    await this.wait(1.0);
    // 3. разбойники выходят со стороны Железных гор и подходят к пасечнику
    const pl = this.plan!;
    this.bandits.forEach((u, i) => { u.flags.scriptState = null; this.goTo(u, pl.bandits[i]); });
    await this.march(26); // дойдут обязательно: дома на пути обходят, а кто всё же застрял — окажется на месте
    this.faceOff();
    await this.wait(0.7);
    // 4. разговор
    this.dolly = { from: CAM_TD, to: CAM_TD - 2.4, t: 0, dur: 40 };
    await this.say([
      { who: 'bandit', text: _t('Эй, ты! Кто тут за старшего?') },
      { who: 'beekeeper', text: _t('Здравы будьте, люди добрые! Мне было неведомо, что здесь ещё кто-то обитает!') },
      { who: 'bandit', text: _t('Цыц!') },
      { who: 'bandit', text: _t('Так слушай, что скажу. Пришли вы на наши земли, рубите наш лес, ставите свои неказистые избы.') },
      { who: 'bandit', text: _t('Не спустим мы вам такого!') },
      { who: 'beekeeper', text: _t('Простите, люди добрые, моё дело — за пчёлами ходить. Коли желаете, угощу вас мёдом — иного добра у меня нет.') },
      { who: 'bandit', text: _t('Не мёд нам надобен! Слушай меня в оба уха.') },
      { who: 'bandit', text: _t('Коли не хотите, чтобы мы пришли и спалили вашу деревню, платите дань. С вас — 500 серебра. А не то…') },
      { who: 'beekeeper', text: _t('О, Велес-батюшка! Да где ж нам такие деньжищи взять?') },
      { who: 'bandit', text: _t('Не наша то печаль! И вот ещё: путь дальше вам заказан. А чтоб запомнили накрепко…') },
    ]);
    // 5. шайка бросает факелы в пасеку, пасечник в страхе убегает к Граднице
    this.runKeeper();
    this.bandits.forEach((u, i) => {
      u.flags.scriptAlt = 'torch'; u.flags.scriptState = 'attack'; u.flags.bld = true;
      this.throws.push({ u, t: -i * 0.4, threw: false });
    });
    await this.until(() => ap.burning, 8);
    if (!ap.burning && !ap.dead) g.burn.ignite(ap);
    await this.wait(this.skipped ? 0 : 1.6);
    // 6. уходят, бросив напоследок угрозу
    this.throws = [];
    this.bandits.forEach(u => { u.flags.scriptAlt = null; u.flags.scriptState = null; u.flags.bld = false; this.goTo(u, pl.spawn); });
    await this.say([{ who: 'bandit', text: _t('Мы ещё воротимся…'), live: true }]);
    await this.until(() => this.bandits.every(u => dist(u.x, u.z, ap.x, ap.z) > 15), 9);
  }

  /* ===================================================================== сцена «Ладья с гостями» ===== */
  private tickTrade(real: number) {
    const g = this.g;
    if (this.shipV) {
      const a = this.shipAnim;
      if (a) {
        a.t += real / a.dur; const p = sailPose(a.from, a.to, a.yaw, Math.min(1, a.t));
        poseShip(this.shipV, p.x, p.z, p.yaw, this.clock); this.shipAt = p;
        if (a.t >= 1) this.shipAnim = null;
      } else if (this.shipAt) poseShip(this.shipV, this.shipAt.x, this.shipAt.z, this.shipAt.yaw, this.clock, true);
    }
    const f = this.follow;
    if (f && !f.dead && !f.flags.cutHidden) { const k = Math.min(1, real * 2.2); g.cam.tx += (f.x - g.cam.tx) * k; g.cam.tz += (f.z - g.cam.tz) * k; }
  }

  async playTradeShip() {
    if (this.active) return;
    this.active = true;
    try { await this.scriptTrade(); } catch (e) { console.error('кат-сцена прервана ошибкой', e); } finally { this.finishTrade(); }
  }

  private async scriptTrade() {
    const g = this.g, w = g.world;
    const market = g.buildings.find(b => b.type === 'market' && b.done && !b.dead) ?? null;
    this.begin();
    await this.wait(0.15);
    await this.fadeTo(1, 1800);
    // ---- место: берег напротив будущей стройки (рядом с нашей ладьёй) ----
    const site = findPierSite(g);
    const rowZ = site ? (site.cz + 2.5) * CS : (market?.z ?? 58);
    let shoreX = 26; for (let x = 2; x < 90; x += 0.5) if (w.heightAt(x, rowZ) > 0.3) { shoreX = x; break; }
    let deepX = shoreX - 4; for (let x = shoreX; x > 3; x -= 0.5) if (w.heightAt(x, rowZ) < -0.45) { deepX = x; break; }
    const dockX = Math.max(4, deepX - 1.2), yaw = -Math.PI / 2;
    const dock = { x: dockX, z: rowZ };
    const ship = this.shipV = makeShip(0);
    const from = { x: Math.max(-8, dockX - 22), z: rowZ - 26 };
    const p0 = sailPose(from, dock, yaw, 0); poseShip(ship, p0.x, p0.z, p0.yaw, 0); this.shipAt = p0;
    g.scene.add(ship);
    // сходни на берег
    const pa = shipToWorld(dockX, rowZ, yaw, 0, -1.25), land = { x: shoreX + 0.9, z: rowZ };
    const ly = Math.max(0.3, w.heightAt(land.x, land.z));
    {
      const dx = land.x - pa.x, dz = land.z - pa.z, d = Math.hypot(dx, dz);
      const pl = this.plankC = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.08, d), new THREE.MeshStandardMaterial({ color: 0x8a6a42, roughness: 0.9 }));
      pl.position.set((pa.x + land.x) / 2, (SHIP_DECK_Y + ly) / 2 - 0.02, (pa.z + land.z) / 2); pl.rotation.y = Math.atan2(dx, dz); pl.rotation.x = -Math.atan2(ly - SHIP_DECK_Y, d) * 0.9; pl.castShadow = true; pl.visible = false;
      g.scene.add(pl);
    }
    g.fogExtra = [{ x: shoreX, z: rowZ, r: 34 }, ...(market ? [{ x: market.x, z: market.z, r: 24 }] : [])];
    g.updateFog(true);
    g.cam.tx = shoreX - 2; g.cam.tz = rowZ - 3; g.cam.ty = this.saved.ty; g.cam.td = 26; g.cam.tp = 0.62; g.snapCamera(); g.emit();
    await this.wait(0.8);
    await this.fadeTo(0, 1600);
    await this.wait(0.6);
    // ---- ладья причаливает ----
    this.shipAnim = { from, to: dock, yaw, t: 0, dur: 10 };
    await this.until(() => !this.shipAnim, 16);
    this.shipAnim = null; this.shipAt = { x: dockX, z: rowZ, yaw };
    if (this.plankC) this.plankC.visible = true;
    await this.wait(this.skipped ? 0 : 0.8);
    // ---- гости сходят на берег ----
    const kinds = [GUEST_KINDS[0], ...GUEST_KINDS.slice(1).sort(() => Math.random() - 0.5).slice(0, 3)];
    const door = market ? market.door : { x: shoreX + 14, z: rowZ };
    kinds.forEach((k, i) => {
      const lp = shipToWorld(dockX, rowZ, yaw, -2.6 + i * 1.7, 0.1);
      const u = spawnGuest(g, k, lp.x, lp.z, SHIP_DECK_Y); this.guestsC.push(u);
      const q = guestQueue(u), edge = shipToWorld(dockX, rowZ, yaw, 0, -1.25);
      q.push({ k: 'wait', t: i * 1.5 + 0.3 }, { k: 'free', x: edge.x, z: edge.z, y: SHIP_DECK_Y }, { k: 'free', x: land.x, z: land.z + (i - 1.5) * 0.7, y: ly },
        { k: 'go', x: door.x + (i - 1.5) * 1.6, z: door.z + 1.5 + (i % 2) * 0.9 });
    });
    this.cast.merchant = this.guestsC[0]; this.cast.traveler = this.guestsC[1]; this.cast.traveler2 = this.guestsC[2];
    this.follow = this.guestsC[0];
    g.cam.td = 22;
    // идут от ладьи к рынку (камера едет за торговцем); если дорога долгая — переносим
    await this.until(() => this.guestsC.every(u => guestQueue(u).length <= 1) && Math.hypot(this.guestsC[0].x - door.x, this.guestsC[0].z - door.z) < 9, 22);
    await this.fadeTo(1, 900);
    this.follow = null;
    // ---- кадр у рынка: торговец нахваливает товар ----
    const ring = [{ a: 0.0, r: 1.8 }, { a: -0.9, r: 3.0 }, { a: 0.9, r: 3.0 }, { a: 2.2, r: 3.4 }];
    this.guestsC.forEach((u, i) => {
      const gq = guestQueue(u); gq.length = 0; u.flags.gS = false; u.flags.cutHidden = false; u.group.visible = true;
      const p = this.spot(dir(door, 1.57 + ring[i].a, ring[i].r + 1.2));
      this.put(u, p); u.state = 'idle'; u.flags.hold = true;
    });
    const mer = this.guestsC[0];
    for (const u of this.guestsC.slice(1)) { const a = Math.atan2(mer.x - u.x, mer.z - u.z); u.rot = a; u.pr = u.rr = a; }
    { const a = Math.atan2(this.guestsC[1].x - mer.x, this.guestsC[1].z - mer.z); mer.rot = a; mer.pr = mer.rr = a; }
    if (this.plankC) this.plankC.visible = false;
    g.scene.remove(ship); this.shipV = null; this.shipAt = null;
    g.fogExtra = [{ x: door.x, z: door.z, r: 26 }]; g.updateFog(true);
    g.cam.tx = door.x; g.cam.tz = door.z + 1; g.cam.td = 17; g.cam.tp = 0.58; g.snapCamera(); g.emit();
    await this.wait(0.6);
    await this.fadeTo(0, 1200);
    await this.wait(0.5);
    this.dolly = { from: 17, to: 14.5, t: 0, dur: 50 };
    await this.say([
      { who: 'merchant', text: _t('Эй, честной народ! Подходи, не робей! Меха соболиные, ткани узорные, соль да пряности заморские, янтарь, что солнышко, бусы цветные — всё для вас, всё по доброй цене!') },
      { who: 'merchant', text: _t('Вот так рынок — загляденье! Берите, пока не разобрали: такого товара в Велесе днём с огнём не сыщешь!') },
      { who: 'traveler', text: _t('Ох, и намучились мы, пока до вас добрались! Берег у вас мелкий да каменистый — ладью едва к песку пристроили, чуть днище не пропороли.') },
      { who: 'traveler2', text: _t('И не говори. Мешки на руках таскали, по шатким сходням бегали. Подплыть сюда — одно мучение: ни причала, ни пристани!') },
      { who: 'traveler', text: _t('Град у вас славный, торговый, а добраться до него трудно. Попомните: кто построит пристань — к тому весь Велес поплывёт.') },
      { who: 'merchant', text: _t('Правду люди говорят! Будь у вас настоящая торговая пристань — я бы сюда каждую седмицу ладьи гнал со всем заморским товаром.') },
      { who: 'merchant', text: _t('Слушай, хозяин града: построй торговую пристань! Дело не дешёвое: двести железа, шестьсот дерева да триста камня. Зато купцы со всего моря потянутся, серебро рекой польётся, а казна вместит куда больше.') },
    ]);
    // ---- стройка на берегу: снос старого, жалоба рыбака ----
    await this.fadeTo(1, 1100);
    for (const u of this.guestsC.slice(1)) retireGuest(g, u);
    this.guestsC = [mer];
    const res = startPierSite(g);
    const b = res.b;
    let fisher: Unit | null = null; const lost: Demolished | undefined = res.removed.find(r => r.type === 'pier') ?? res.removed[0];
    if (b) {
      const front = dir({ x: b.x, z: b.z }, 0, b.w * CS / 2 + 2.2);
      const p = this.spot(front); this.put(mer, p); mer.state = 'idle';
      if (lost) {
        fisher = lost.worker && !lost.worker.dead ? lost.worker : g.units.find(u => !u.dead && u.team === 'player' && u.kind === 'villager' && !u.female) ?? null;
        if (fisher) { const q = this.spot(dir(p, 2.4, 2.0)); this.put(fisher, q); fisher.state = 'idle'; fisher.flags.hold = true; fisher.flags.fleeing = false; fisher.fleeT = 0; this.cast.fisher = fisher; const a = Math.atan2(mer.x - fisher.x, mer.z - fisher.z); fisher.rot = a; fisher.pr = fisher.rr = a; const a2 = Math.atan2(fisher.x - mer.x, fisher.z - mer.z); mer.rot = a2; mer.pr = mer.rr = a2; }
      }
      g.fogExtra = [{ x: b.x, z: b.z, r: 30 }]; g.updateFog(true);
      g.cam.tx = b.x + 1; g.cam.tz = b.z; g.cam.td = 24; g.cam.tp = 0.6; g.snapCamera();
    }
    g.emit();
    await this.wait(0.7);
    await this.fadeTo(0, 1400);
    await this.wait(0.6);
    this.dolly = { from: 24, to: 21, t: 0, dur: 40 };
    const lines: Line[] = [];
    if (fisher && lost) {
      lines.push({ who: 'fisher', text: _t('Постой, постой! Что же это деется? Избу мою рыбацкую снесли! Всю жизнь тут сети чинил, кормился с моря — а теперь без угла и без дела остался!') });
      lines.push({ who: 'merchant', text: _t('Не горюй, добрый человек. Дело это нужное: пристань всему граду богатство принесёт, а там и для тебя работа найдётся — не одна лодка у причала будет.') });
    }
    lines.push({ who: 'merchant', text: _t('Видишь, хозяин, уже и место расчистили. Свозите на стройку железо, дерево и камень — и вырастет здесь пристань на загляденье. Дело за вами!') });
    await this.say(lines);
  }

  /** итог сцены «Ладья с гостями»: стройка стоит, гости и ладьи нет, открыт квест «Торговая пристань», управление у игрока */
  private finishTrade() {
    const g = this.g;
    let site: Building | null = null;
    try {
      for (const u of this.guestsC) retireGuest(g, u);
      this.guestsC = []; this.cast = {};
      if (this.shipV) { g.scene.remove(this.shipV); this.shipV = null; }
      if (this.plankC) { g.scene.remove(this.plankC); this.plankC.geometry.dispose(); this.plankC = null; }
      this.shipAnim = null; this.shipAt = null; this.follow = null;
      g.fogExtra = [];
      site = pierBuilding(g) ?? startPierSite(g).b;
      g.flags.pierQuest = true; g.flags.tradeCut = true;
      this.showArmy();
      for (const u of g.units) if (u.team === 'player') u.flags.hold = false;
      g.speed = this.saved.speed; g.paused = false;
      const c = g.cam; c.td = this.saved.td; c.tp = this.saved.tp; c.ty = this.saved.ty;
      if (site) g.centerOn(site.x, site.z);
      g.notify(_t('Новый квест: «Торговая пристань»'), 'info', true);
    } catch (e) { console.error('кат-сцена: сбой при завершении', e); }
    this.waiters = []; this.advanceCb = null; this.dolly = null;
    this.cine = false; this.active = false; this.dlg = null; this.fade = 0; this.fadeMs = 400;
    g.cut = null;
    g.emit();
    const was = g.paused; g.paused = true; g.emit();
    void noticeDialog(
      _t('Торговая пристань'),
      _t('На берегу, у вашей ладьи, расчищена большая стройка. Торговая пристань — уникальное здание, и строится оно не обычными строителями: ресурсы на неё нужно свозить самим. Нужно: 200 железа, 600 дерева и 300 камня. Щёлкните по стройке — в её окне нажимайте «Довезти»: ресурсы спишутся с вашего склада. Не хватает — добывайте, покупайте на рынке или просите у соседних градов обозом (вкладка «Дипломатия»). Как только привезёте всё, пристань будет готова: рынок станет приносить втрое больше серебра, казна вместит больше, а к пирсу начнут причаливать ладьи с гостями.'),
    ).then(() => { if (!g.events.some(e => e.who)) g.paused = was; g.emit(); });
  }

  /* ===================================================================== сцена «Дань» ===== */
  /** Вторая глава Новой земли: разбойники приходят в град за данью. Серебро есть (его прислал Первый Град), и шайка требует больше, чем ей дали;
   *  крестьянин перечит — и падает от удара. После сцены story.ts открывает разговор о том, что терпеть больше нельзя. */
  async playTribute() {
    if (this.active) return;
    const g = this.g, th = g.townhall;
    if (!th || th.dead) { g.cut = null; return; }
    this.active = true;
    try { await this.scriptTribute(th); } catch (e) { console.error('кат-сцена прервана ошибкой', e); } finally { this.finishTribute(); }
  }

  /** Где стоит шайка в сцене «Дань»: атаман — впереди, по центру (он говорит за всех), четверо — за ним полукругом */
  private tributeSpots(pl: Plan): { lead: P2; others: P2[] } {
    const K = pl.keeper, a = pl.a;
    return {
      lead: dir(K, a, TRIBUTE_LEAD), // крестьянин всё время стоит на месте (K); атаман говорит с ним с небольшого расстояния, а перед ударом сам подходит вплотную
      others: [dir(K, a - 0.62, 4.7), dir(K, a - 0.32, 4.3), dir(K, a + 0.32, 4.3), dir(K, a + 0.62, 4.7)],
    };
  }

  private async scriptTribute(th: Building) {
    const g = this.g;
    this.begin();
    await this.wait(0.15);
    await this.fadeTo(1, 1900);
    this.stageTribute(th);
    await this.wait(0.8);
    await this.fadeTo(0, 1800);
    await this.wait(1.0);
    const pl = this.plan!, sp = this.speaker, lead = this.lead!;
    const sp4 = this.tributeSpots(pl);
    // 1. шайка входит в град и встаёт перед жителями. Дома на пути обходят; кто не дошёл — окажется на своём месте (иначе сцена могла бы зависнуть)
    this.bandits.forEach((u, i) => { u.flags.scriptState = null; this.goTo(u, u === lead ? sp4.lead : sp4.others[i]); });
    await this.wait(0.3);
    await this.march(26);
    this.faceOff();
    await this.wait(0.7);
    // 2. атаман требует дань
    this.dolly = { from: CAM_TD, to: CAM_TD - 2.2, t: 0, dur: 60 };
    await this.say([
      { who: 'ataman', text: _t('Здорово, мужички! Срок вышел — мы пришли за данью.') },
      { who: 'ataman', text: _t('Слыхали мы, серебро у вас нынче завелось. Ну-ка, выкладывайте, да поживее!') },
    ]);
    // 3. один из крестьян отдаёт то, что у жителей есть. Он НЕ сходит с места: стоит там же, где стоял, лицом к атаману (атаман подойдёт к нему сам — см. шаг 4)
    if (sp && !sp.dead && !this.skipped) {
      sp.path = []; sp.state = 'idle'; sp.flags.hold = true; sp.flags.fleeing = false;
      sp.rot = Math.atan2(lead.x - sp.x, lead.z - sp.z); sp.pr = sp.rr = sp.rot;
    }
    await this.say([{ who: 'peasant', text: _t('Не гневайтесь, люди добрые. Вот, берите — всё, что мы смогли собрать миром: тридцать монет.') }]);
    this.payTribute();
    await this.say([
      { who: 'ataman', text: _t('Что?! Тридцать монет?! Да это не дань, а подачка!') },
      { who: 'ataman', text: _t('Коли хотите жить — платите куда больше. А не то пеняйте на себя!') },
      { who: 'peasant', text: _t('Помилуйте… Нам ведь тоже надобно на что-то жить. Мы здесь и сами едва концы с концами сводим.') },
      { who: 'ataman', text: _t('Перечить мне вздумал, смерд?!') },
    ]);
    // 4. атаман сам подходит к крестьянину (тот стоит на месте) и бьёт — крестьянин отлетает. Крестьянина не двигаем никогда:
    //    если атаман не дошёл (дома на пути), его ставим вплотную к крестьянину
    if (sp && !sp.dead && !this.skipped) {
      sp.hp = 1;
      this.goTo(lead, dir(sp, pl.a, TRIBUTE_STRIKE));
      await this.march(8);
      lead.path = []; lead.state = 'idle';
      if (dist(lead.x, lead.z, sp.x, sp.z) > 2.0) {
        const p = this.spot(dir(sp, pl.a, TRIBUTE_STRIKE));
        this.put(lead, dist(sp.x, sp.z, p.x, p.z) < 2.0 ? p : dir(sp, pl.a, TRIBUTE_STRIKE - 0.05));
      }
      lead.rot = Math.atan2(sp.x - lead.x, sp.z - lead.z); lead.pr = lead.rr = lead.rot;
      sp.rot = Math.atan2(lead.x - sp.x, lead.z - sp.z); sp.pr = sp.rr = sp.rot;
      this.strikers = [lead];
      lead.flags.scriptState = 'attack';
      await this.until(() => sp.dead, 7);
      if (!sp.dead && !this.skipped) { sp.hp = 0; die(g.chost, sp, lead, true); } // удар не достал — всё равно отбрасываем
      await this.wait(this.skipped ? 0 : 1.6);
    }
    this.strikers = [];
    // 5. шайка уходит, атаман бросает напоследок угрозу
    this.bandits.forEach(u => { u.flags.scriptAlt = null; u.flags.scriptState = null; u.state = 'idle'; this.goTo(u, pl.spawn); });
    await this.say([{ who: 'ataman', text: _t('Вот так-то! Мы ещё воротимся — и чтоб к тому часу у вас было что нам отдать!'), live: true }]);
    await this.until(() => this.bandits.every(u => dist(u.x, u.z, pl.keeper.x, pl.keeper.z) > 15), 9);
  }


  /* ===================================================================== сцена «Каменные скалы» ===== */
  /** Шайка у костра на каменных скалах разбита. Наши воины стоят у погасшего боя; последний разбойник кричит, что атаман обо всём узнает, и бежит к лагерю.
   *  Дружинник (если жив; иначе любой воин, а если воинов нет — крестьянин) говорит, что шайка вернётся: надо закрепиться и ставить дозорные башни. */
  async playStoneVictory(fire: P2) {
    if (this.active) return;
    this.active = true;
    try { await this.scriptStone(fire); } catch (e) { console.error('кат-сцена прервана ошибкой', e); } finally { this.finishStone(fire); }
  }

  private async scriptStone(fire: P2) {
    const g = this.g, w = g.world;
    this.begin(false);
    await this.wait(0.15);
    await this.fadeTo(1, 1500);
    // кадр: камера у погасшего костра, наши воины стоят полукругом со стороны града, у костра — последний разбойник
    const cd = g.zones[7]?.def ?? { cx: 116, cz: 20 }, camp = { x: cd.cx, z: cd.cz }; // лагерь разбойников — на востоке
    const th = g.townhall;
    const toTown = th ? Math.atan2(th.z - fire.z, th.x - fire.x) : Math.PI;
    const toCamp = Math.atan2(camp.z - fire.z, camp.x - fire.x);
    const ok = (p: P2) => w.heightAt(p.x, p.z) > 0.3 && !g.blockedFor(p.x, p.z, false);
    const place = (u: Unit, p0: P2, lookAt: P2) => {
      const p = ok(p0) ? p0 : this.spot(p0);
      u.x = p.x; u.z = p.z; u.y = Math.max(0, w.heightAt(p.x, p.z)); u.path = []; u.pi = 0; u.state = 'idle'; u.flags.hold = true; u.target = null; u.order = { type: 'none' };
      u.rot = Math.atan2(lookAt.x - p.x, lookAt.z - p.z); u.pr = u.rr = u.rot;
      u.group.position.set(u.x, u.y, u.z); u.group.rotation.y = u.rot;
    };
    const mine = g.units.filter(u => !u.dead && u.team === 'player');
    const soldiers = mine.filter(u => u.isSoldier || u.prof === 'warrior');
    const hero = soldiers.find(u => u.kind === 'druzhinnik') ?? soldiers[0] ?? mine.find(u => u.kind === 'villager' && !u.female) ?? mine[0] ?? null;
    this.speaker = hero;
    const squad = [hero, ...soldiers.filter(u => u !== hero)].filter((u): u is Unit => !!u).slice(0, 7);
    squad.forEach((u, i) => {
      const side = i === 0 ? 0 : (i % 2 ? 1 : -1) * Math.ceil(i / 2);
      place(u, dir(dir(fire, toTown, 5.2 + (i === 0 ? 0 : Math.abs(side) * 0.35)), toTown + Math.PI / 2, side * 1.7), fire);
    });
    // последний разбойник — по другую сторону от костра, лицом к нашим
    const bp = this.spot(dir(fire, toCamp, 3.2));
    const b = g.spawnUnit('bandit', 'enemy', bp.x, bp.z);
    this.makeActor(b); b.home = { x: bp.x, z: bp.z };
    b.rot = Math.atan2(fire.x - bp.x + Math.cos(toTown) * 4, fire.z - bp.z + Math.sin(toTown) * 4); b.pr = b.rr = b.rot; b.group.rotation.y = b.rot;
    this.runner = b; this.bandits = [b];
    g.fogExtra = [{ x: fire.x, z: fire.z, r: 30 }];
    g.updateFog(true);
    const cp = dir(fire, toTown, 2.4);
    g.cam.tx = cp.x; g.cam.tz = cp.z; g.cam.ty = -toTown + Math.PI / 2; g.cam.td = CAM_TD + 3; g.cam.tp = CAM_TP;
    g.snapCamera(); g.emit();
    await this.wait(0.8);
    await this.fadeTo(0, 1500);
    await this.wait(0.8);
    // 1. разбойник кричит угрозу и бежит к лагерю
    this.dolly = { from: CAM_TD + 3, to: CAM_TD + 1, t: 0, dur: 30 };
    await this.say([
      { who: 'bandit', text: _t('Радуйтесь, пока можете! Атаман обо всём узнает — и вам не поздоровится! Слышите?! Не поздоровится вам!') },
    ]);
    const far = dir(b, Math.atan2(camp.z - b.z, camp.x - b.x), 34);
    b.flags.ghost = true; b.speedMul = 1.7; b.state = 'walk'; b.path = [{ x: far.x, z: far.z }]; b.pi = 0;
    for (const u of squad) { const a = Math.atan2(b.x - u.x, b.z - u.z); u.rot = a; u.pr = u.rr = a; }
    await this.until(() => dist(b.x, b.z, fire.x, fire.z) > 15 || !b.path.length, 8);
    await this.wait(this.skipped ? 0 : 0.7);
    // 2. дружинник: они вернутся — надо закрепиться
    if (hero && !hero.dead) { const a = Math.atan2(fire.x - hero.x, fire.z - hero.z); hero.rot = a; hero.pr = hero.rr = a; }
    const who: CutWho = hero?.kind === 'druzhinnik' ? 'druzhinnik' : hero && hero.kind !== 'villager' ? 'soldier' : 'peasant';
    await this.say([
      { who, text: _t('Не гонитесь за ним — один он нам не страшен. Страшно, что он вернётся, и не один: атаман соберёт всю шайку и пойдёт мстить.') },
      { who, text: _t('Закрепиться нам надобно и держать оборону наших земель. Станем строить дозорные башни — чтоб ворога видеть издали и встречать его во всеоружии!') },
    ]);
  }

  /** итог сцены «Каменные скалы»: разбойника нет, воины на ногах и свободны, управление у игрока, камера у места боя */
  private finishStone(fire: P2) {
    const g = this.g;
    try {
      for (const u of this.bandits) if (!u.dead) {
        u.flags.retired = true; u.dead = true; u.state = 'dead'; u.hp = 0; u.path = []; u.target = null; u.order = { type: 'none' };
        try { u.bar.visible = false; g.scene.remove(u.group); u.dispose(); } catch { /* ignore */ }
        (u as unknown as { gone: boolean }).gone = true;
      }
      this.bandits = []; this.runner = null;
      g.fogExtra = [];
      for (const u of g.units) if (u.team === 'player') u.flags.hold = false;
      g.flags.stoneCut = true; g.flags.seen_bandit = true;
      g.speed = this.saved.speed; g.paused = false;
      const c = g.cam; c.td = this.saved.td; c.tp = this.saved.tp; c.ty = this.saved.ty;
      g.centerOn(fire.x, fire.z);
    } catch (e) { console.error('кат-сцена: сбой при завершении', e); }
    this.goals.clear(); this.speaker = null;
    this.waiters = []; this.advanceCb = null; this.dolly = null;
    this.cine = false; this.active = false; this.dlg = null; this.fade = 0; this.fadeMs = 400;
    g.cut = null;
    g.emit();
  }

  /* ===================================================================== сцена «Атаман» ===== */
  /** Лагерь сожжён, земли заняты. Раненый атаман лежит среди пепелища и говорит, что это ошибка: его люди — по всем лесам. Падает замертво. */
  async playCampFall() {
    if (this.active) return;
    this.active = true;
    try { await this.scriptCamp(); } catch (e) { console.error('кат-сцена прервана ошибкой', e); } finally { this.finishCamp(); }
  }
  private async scriptCamp() {
    const g = this.g, w = g.world;
    this.begin(false);
    await this.wait(0.15);
    await this.fadeTo(1, 1500);
    const cd = g.zones[7]?.def ?? { cx: 116, cz: 20 }, c0 = { x: cd.cx, z: cd.cz };
    const th = g.townhall;
    const toTown = th ? Math.atan2(th.z - c0.z, th.x - c0.x) : Math.PI;
    const ok = (p: P2) => w.heightAt(p.x, p.z) > 0.3 && !g.blockedFor(p.x, p.z, false);
    const place = (u: Unit, p0: P2, lookAt: P2) => {
      const p = ok(p0) ? p0 : this.spot(p0);
      u.x = p.x; u.z = p.z; u.y = Math.max(0, w.heightAt(p.x, p.z)); u.path = []; u.pi = 0; u.state = 'idle'; u.flags.hold = true; u.target = null; u.order = { type: 'none' };
      u.rot = Math.atan2(lookAt.x - p.x, lookAt.z - p.z); u.pr = u.rr = u.rot;
      u.group.position.set(u.x, u.y, u.z); u.group.rotation.y = u.rot;
    };
    // настоящих разбойников лагеря, если кто остался, убираем: в кадре — только атаман
    for (const u of g.units) if (!u.dead && u.team === 'enemy' && ['bandit', 'banditarcher', 'ataman'].includes(u.kind) && dist(u.x, u.z, c0.x, c0.z) < 40) {
      u.flags.retired = true; u.dead = true; u.state = 'dead'; u.hp = 0; u.path = []; u.target = null; u.order = { type: 'none' };
      try { u.bar.visible = false; g.scene.remove(u.group); u.dispose(); } catch { /* ignore */ }
      (u as unknown as { gone: boolean }).gone = true;
    }
    const ap = this.spot(dir(c0, toTown, 2.5));
    const at = g.spawnUnit('ataman', 'enemy', ap.x, ap.z);
    this.makeActor(at); at.name = 'Кудеяр'; at.home = { x: ap.x, z: ap.z }; at.speedMul = 1;
    this.lead = at; this.bandits = [at];
    const mine = g.units.filter(u => !u.dead && u.team === 'player');
    const soldiers = mine.filter(u => u.isSoldier || u.prof === 'warrior');
    const hero = soldiers.find(u => u.kind === 'druzhinnik') ?? soldiers[0] ?? mine.find(u => u.kind === 'villager' && !u.female) ?? mine[0] ?? null;
    this.speaker = hero;
    const squad = [hero, ...soldiers.filter(u => u !== hero)].filter((u): u is Unit => !!u).slice(0, 6);
    squad.forEach((u, i) => {
      const side = i === 0 ? 0 : (i % 2 ? 1 : -1) * Math.ceil(i / 2);
      place(u, dir(dir(ap, toTown, 4.6 + (i === 0 ? 0 : Math.abs(side) * 0.3)), toTown + Math.PI / 2, side * 1.7), ap);
    });
    const a2 = toTown + Math.PI / 2; // лежит головой к своим, лицом вверх по камере
    at.rot = a2; at.pr = at.rr = a2; at.group.rotation.y = a2;
    // атаман повержен: лежит на земле и не встаёт
    knockDown(g.chost, at, hero && !hero.dead ? hero : null); at.cb.downT = 9999;
    g.fogExtra = [{ x: c0.x, z: c0.z, r: 32 }];
    g.updateFog(true);
    const cp = dir(ap, toTown, 1.8);
    g.cam.tx = cp.x; g.cam.tz = cp.z; g.cam.ty = -toTown + Math.PI / 2; g.cam.td = CAM_TD + 1; g.cam.tp = CAM_TP;
    g.snapCamera(); g.emit();
    await this.wait(1.4);
    await this.fadeTo(0, 1500);
    await this.wait(0.8);
    this.dolly = { from: CAM_TD + 1, to: CAM_TD - 2, t: 0, dur: 40 };
    const who: CutWho = hero?.kind === 'druzhinnik' ? 'druzhinnik' : hero && hero.kind !== 'villager' ? 'soldier' : 'peasant';
    await this.say([
      { who, text: _t('Кончено, Кудеяр. Стан твой сожжён дотла, шайка разбита, а эти земли отныне наши.') },
      { who: 'ataman', text: _t('Ха… Радуйтесь, пока можете. Вы совершили ошибку, чужаки.') },
      { who: 'ataman', text: _t('Наши люди — по всем лесам. Вы пришли на наши земли, и так просто мы вам этого не оставим…') },
      { who: 'ataman', text: _t('Помните мои слова… Мы… ещё… вернёмся…') },
    ]);
    if (!at.dead) die(g.chost, at, null, false); // атаман падает замертво
    await this.wait(this.skipped ? 0 : 2.2);
  }
  private finishCamp() {
    const g = this.g;
    try {
      const at = this.lead; if (at && !at.dead) die(g.chost, at, null, false);
      this.bandits = []; this.runner = null; this.lead = null;
      g.fogExtra = [];
      for (const u of g.units) if (u.team === 'player') u.flags.hold = false;
      g.flags.campCut = true; g.flags.seen_bandit = true;
      g.speed = this.saved.speed; g.paused = false;
      const c = g.cam; c.td = this.saved.td; c.tp = this.saved.tp; c.ty = this.saved.ty;
      const cd = g.zones[7]?.def; if (cd) g.centerOn(cd.cx, cd.cz);
    } catch (e) { console.error('кат-сцена: сбой при завершении', e); }
    this.goals.clear(); this.speaker = null;
    this.waiters = []; this.advanceCb = null; this.dolly = null;
    this.cine = false; this.active = false; this.dlg = null; this.fade = 0; this.fadeMs = 400;
    g.cut = null;
    g.emit();
  }

  /* ===================================================================== сцена «Древнее капище» ===== */
  /** Капище захвачено. Наш волхв стоит посреди капища и говорит, что это место древней силы и богам нужна дань: шкуры, мёд и серебро.
   *  В конце появляется само капище — здание, к которому свозят дары. */
  async playShrine() {
    if (this.active) return;
    this.active = true;
    try { await this.scriptShrine(); } catch (e) { console.error('кат-сцена прервана ошибкой', e); } finally { this.finishShrine(); }
  }
  private tempVol: Unit | null = null;
  private async scriptShrine() {
    const g = this.g, w = g.world, c0 = ANCIENT_AT;
    this.begin(false);
    await this.wait(0.15);
    await this.fadeTo(1, 1500);
    const th = g.townhall;
    const toTown = th ? Math.atan2(th.z - c0.z, th.x - c0.x) : Math.PI;
    let vol = g.units.find(u => !u.dead && u.team === 'player' && u.prof === 'volkhv' && !u.flags.cutHidden) ?? null;
    const sp = this.spot(dir(c0, toTown, 4.8));
    if (!vol) {
      const kind = GUEST_KINDS.find(k => k.id === 'pilgrim') ?? GUEST_KINDS[0];
      vol = spawnGuest(g, kind, sp.x, sp.z); vol.name = _t('Волхв'); this.tempVol = vol;
    }
    vol.x = sp.x; vol.z = sp.z; vol.y = Math.max(0, w.heightAt(sp.x, sp.z)); vol.path = []; vol.pi = 0; vol.state = 'idle'; vol.flags.hold = true; vol.target = null;
    const ang = Math.atan2(c0.x - sp.x, c0.z - sp.z); vol.rot = ang; vol.pr = vol.rr = ang; vol.group.position.set(vol.x, vol.y, vol.z); vol.group.rotation.y = ang; vol.group.visible = true;
    this.cast.volkhv = vol; this.speaker = vol;
    g.fogExtra = [{ x: c0.x, z: c0.z, r: 30 }];
    g.updateFog(true);
    const cp = dir(c0, toTown, 2.6);
    g.cam.tx = cp.x; g.cam.tz = cp.z; g.cam.ty = -toTown + Math.PI / 2; g.cam.td = CAM_TD + 5; g.cam.tp = CAM_TP;
    g.snapCamera(); g.emit();
    await this.wait(0.9);
    await this.fadeTo(0, 1500);
    await this.wait(0.8);
    this.dolly = { from: CAM_TD + 5, to: CAM_TD + 1, t: 0, dur: 40 };
    await this.say([
      { who: 'volkhv', text: _t('Вот оно, место древней силы. Здесь ещё до наших дедов люди склоняли колени пред богами. Чуете, как земля гудит под ногами?') },
      { who: 'volkhv', text: _t('Забыли мы старые обряды, а боги помнят всё. Мы пришли на их землю — и должны отдать дань древним богам.') },
      { who: 'volkhv', text: _t('Принесите им шкуры лесных зверей, мёд пасечный да серебро. Выделите древнее капище — и свозите к нему дары. Примут боги дань — откроется нам их воля.') },
    ]);
  }
  private finishShrine() {
    const g = this.g;
    try {
      g.fogExtra = [];
      for (const u of g.units) if (u.team === 'player') u.flags.hold = false;
      if (this.tempVol) { retireGuest(g, this.tempVol); this.tempVol = null; }
      delete this.cast.volkhv;
      const b = spawnAncientShrine(g);
      g.flags.shrineCut = true; g.flags.tributeQuest = true;
      g.speed = this.saved.speed; g.paused = false;
      const c = g.cam; c.td = this.saved.td; c.tp = this.saved.tp; c.ty = this.saved.ty;
      g.centerOn(ANCIENT_AT.x, ANCIENT_AT.z);
      g.notify(_t('Новая цель: принесите дань древним богам — выделите древнее капище и свезите шкуры, мёд и серебро'), 'info', true);
      if (b) { try { g.input.selectBuilding(b); } catch { /* ignore */ } }
    } catch (e) { console.error('кат-сцена: сбой при завершении', e); }
    this.goals.clear(); this.speaker = null;
    this.waiters = []; this.advanceCb = null; this.dolly = null;
    this.cine = false; this.active = false; this.dlg = null; this.fade = 0; this.fadeMs = 400;
    g.cut = null;
    g.emit();
  }

  /** жители отдают серебро (не больше 30) */
  private payTribute() {
    if (this.paid) return;
    this.paid = true;
    const g = this.g, n = Math.min(30, Math.floor(g.res.silver));
    if (n > 0) { g.addRes('silver', -n, undefined, undefined, 'tribute'); g.notify(_t('Жители отдали разбойникам серебра: {0}', n), 'warn'); }
  }

  /** кадр: жители стоят у градницы, говорит один из них (мужчина, если есть); шайка за краем кадра */
  private stageTribute(th: Building) {
    const g = this.g, w = g.world;
    const pl = this.plan = this.makePlan(th);
    pl.cam = dir(pl.keeper, pl.a, 1.4);
    const ok = (p: P2) => w.heightAt(p.x, p.z) > 0.45 && !g.blockedFor(p.x, p.z, false);
    const face0 = Math.atan2(Math.cos(pl.a), Math.sin(pl.a));
    const place = (u: Unit, p: P2) => {
      u.x = p.x; u.z = p.z; u.y = Math.max(0, w.heightAt(p.x, p.z));
      u.path = []; u.state = 'idle'; u.flags.hold = true; u.flags.fleeing = false; u.fleeT = 0; u.order = { type: 'none' };
      u.rot = face0; u.pr = u.rr = face0;
      u.group.position.set(u.x, u.y, u.z); u.group.rotation.y = u.rot;
    };
    const vs = g.units.filter(u => !u.dead && u.team === 'player' && u.kind === 'villager');
    const sp = this.speaker = this.keeper = vs.find(u => !u.female) ?? vs[0] ?? null;
    if (sp) place(sp, pl.keeper);
    vs.filter(u => u !== sp).slice(0, 6).forEach((u, i) => {
      const side = i % 2 ? 1 : -1, k = Math.floor(i / 2) + 1;
      let p = dir(dir(pl.keeper, pl.a + Math.PI, 0.5 * k), pl.a + side * Math.PI / 2, k * 1.3);
      if (!ok(p)) p = dir(pl.keeper, pl.a + side * Math.PI / 2, 1.0);
      if (!ok(p)) p = pl.keeper;
      place(u, p);
    });
    // шайка: четверо и атаман
    this.bandits = []; this.lead = null;
    for (let i = 0; i < 5; i++) {
      const x = pl.spawn.x + Math.cos(pl.a + Math.PI / 2) * (i - 2) * 1.5, z = pl.spawn.z + Math.sin(pl.a + Math.PI / 2) * (i - 2) * 1.5;
      const u = g.spawnUnit(i === 4 ? 'ataman' : 'bandit', 'enemy', x, z);
      this.makeActor(u); u.home = { x, z };
      u.rot = Math.atan2(-Math.cos(pl.a), -Math.sin(pl.a)); u.pr = u.rr = u.rot; u.group.rotation.y = u.rot;
      this.bandits.push(u);
      if (i === 4) this.lead = u;
    }
    g.fogExtra = [{ x: pl.keeper.x, z: pl.keeper.z, r: 28 }];
    g.updateFog(true);
    g.cam.tx = pl.cam.x; g.cam.tz = pl.cam.z; g.cam.ty = -pl.a; g.cam.td = CAM_TD; g.cam.tp = CAM_TP;
    g.snapCamera();
    g.emit();
  }

  /** итог сцены «Дань»: серебро отдано, крестьянин погиб, шайки нет, управление у игрока */
  private finishTribute() {
    const g = this.g, th = g.townhall;
    try {
      this.showArmy();
      this.strikers = [];
      this.payTribute();
      const sp = this.speaker;
      if (sp && !sp.dead) { sp.flags.hold = false; sp.hp = 0; die(g.chost, sp, null, false); }
      for (const u of this.bandits) if (!u.dead) {
        u.flags.retired = true; u.dead = true; u.state = 'dead'; u.hp = 0; u.path = []; u.target = null; u.order = { type: 'none' };
        try { u.bar.visible = false; g.scene.remove(u.group); u.dispose(); } catch { /* ignore */ }
        (u as unknown as { gone: boolean }).gone = true;
      }
      this.bandits = [];
      g.fogExtra = [];
      for (const u of g.units) if (u.team === 'player') u.flags.hold = false;
      g.flags.tributeCut = true; g.flags.seen_bandit = true;
      g.speed = this.saved.speed; g.paused = false;
      const c = g.cam; c.td = this.saved.td; c.tp = this.saved.tp; c.ty = this.saved.ty;
      if (th) g.centerOn(th.x, th.z);
    } catch (e) { console.error('кат-сцена: сбой при завершении', e); }
    this.goals.clear(); this.lead = null; this.strikers = [];
    this.waiters = []; this.advanceCb = null; this.dolly = null;
    this.cine = false; this.active = false; this.dlg = null; this.fade = 0; this.fadeMs = 400;
    g.cut = null;
    g.emit();
  }

  /** подготовка: ввод закрыт, свои стоят на месте, скорость ×1 */
  private begin(hideSoldiers = true) {
    const g = this.g, c = g.cam;
    this.saved = { speed: g.speed, td: c.td, tp: c.tp, ty: c.ty };
    g.speed = 1; g.paused = false; g.mapPrompt = false; g.overviewOpen = false;
    g.input.clearSel(); g.input.cancelPlacing();
    this.cine = true; this.fade = 0;
    for (const u of g.units) if (!u.dead && u.team === 'player') { u.flags.hold = true; u.path = []; u.state = 'idle'; }
    if (hideSoldiers) this.hideArmy();
    g.emit();
  }

  /** Куда встать. Шайка приходит со стороны Железных гор (район 3): ищем у пасеки свободное место с этой стороны. */
  private makePlan(ap: Building): Plan {
    const g = this.g, w = g.world;
    const iron = g.zones[3]?.def ?? { cx: 80, cz: 28 };
    const base = Math.atan2(iron.cz - ap.z, iron.cx - ap.x);
    const hw = Math.max(ap.w, ap.h) * CS / 2;
    const ok = (p: P2) => w.heightAt(p.x, p.z) > 0.45 && !g.blockedFor(p.x, p.z, false);
    const mk = (a: number, strict: boolean): Plan | null => {
      const keeper = dir(ap, a, hw + 1.5);
      const bandits = [-0.5, -0.17, 0.17, 0.5].map((o, i) => dir(keeper, a + o, i === 1 || i === 2 ? 3.0 : 3.7));
      if (strict && (!ok(keeper) || !bandits.every(ok))) return null;
      let spawn: P2 | null = null;
      for (let r = 21; r >= 10 && !spawn; r -= 1.5) { const p = dir(keeper, a, r); if (!strict || ok(p)) spawn = p; }
      if (!spawn) return null;
      return { a, keeper, bandits, spawn, cam: dir(ap, a, hw + 3) };
    };
    for (const da of [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.7, -1.7, 2.3, -2.3, Math.PI]) { const p = mk(base + da, true); if (p) return p; }
    return mk(base, false)!;
  }

  /** кадр: крупный план пасеки; пасечник у ульев, шайка за краем кадра (камеру ставим, пока экран чёрный) */
  private stage(ap: Building) {
    const g = this.g, w = g.world;
    const pl = this.plan = this.makePlan(ap);
    // пасечник: тот, кто на пасеке работает
    const keeper = this.keeper = ap.workers.find(u => !u.dead) ?? g.units.find(u => !u.dead && u.team === 'player' && u.kind === 'villager') ?? null;
    if (keeper) {
      keeper.x = pl.keeper.x; keeper.z = pl.keeper.z; keeper.y = Math.max(0, w.heightAt(keeper.x, keeper.z));
      keeper.path = []; keeper.state = 'idle'; keeper.flags.hold = true; keeper.flags.fleeing = false; keeper.fleeT = 0;
      keeper.rot = Math.atan2(Math.cos(pl.a), Math.sin(pl.a)); keeper.pr = keeper.rr = keeper.rot;
      keeper.group.position.set(keeper.x, keeper.y, keeper.z); keeper.group.rotation.y = keeper.rot;
    }
    // шайка
    this.bandits = [];
    for (let i = 0; i < 4; i++) {
      const x = pl.spawn.x + Math.cos(pl.a + Math.PI / 2) * (i - 1.5) * 1.5, z = pl.spawn.z + Math.sin(pl.a + Math.PI / 2) * (i - 1.5) * 1.5;
      const u = g.spawnUnit('bandit', 'enemy', x, z);
      this.makeActor(u); u.home = { x, z };
      u.rot = Math.atan2(-Math.cos(pl.a), -Math.sin(pl.a)); u.pr = u.rr = u.rot; u.group.rotation.y = u.rot;
      this.bandits.push(u);
    }
    // место действия видно целиком (иначе шайка «вырастала» бы из тумана посреди кадра)
    g.fogExtra = [{ x: pl.keeper.x, z: pl.keeper.z, r: 26 }];
    g.updateFog(true);
    // камера: крупный план; шайка приходит справа (камера смотрит вдоль линии «пасека → Железные горы»)
    g.cam.tx = pl.cam.x; g.cam.tz = pl.cam.z; g.cam.ty = -pl.a; g.cam.td = CAM_TD; g.cam.tp = CAM_TP;
    g.snapCamera();
    g.emit();
  }

  /** все лицом друг к другу */
  private faceOff() {
    const k = this.keeper;
    for (const u of this.bandits) { u.path = []; u.state = 'idle'; if (k) u.rot = Math.atan2(k.x - u.x, k.z - u.z); u.pr = u.rr = u.rot; }
    const l = this.lead ?? this.bandits[1]; // жители смотрят на атамана (в сцене «Пасека» его нет — на среднего разбойника)
    if (k && l) { k.rot = Math.atan2(l.x - k.x, l.z - k.z); k.pr = k.rr = k.rot; }
  }

  /** пасечник в страхе бежит к Граднице; через пару секунд замирает снова (до конца сцены) */
  private runKeeper() {
    const k = this.keeper, g = this.g; if (!k || k.dead) return;
    const th = g.townhall;
    k.flags.hold = false; k.flags.fleeing = true; k.fleeT = 3.2;
    orderMove(g, k, th.door.x - 1.5, th.door.z + 1.5, true);
    void this.wait(3.4).then(() => { if (this.active) { k.path = []; k.state = 'idle'; k.flags.fleeing = false; k.flags.hold = true; } });
  }

  /** итог сцены (и при обычном окончании, и при пропуске): шайки нет, пасека горит, управление у игрока */
  private finish() {
    const g = this.g, ap = this.apiary;
    try {
      this.showArmy();
      for (const u of this.bandits) if (!u.dead) {
        u.flags.retired = true; u.dead = true; u.state = 'dead'; u.hp = 0; u.path = []; u.target = null; u.order = { type: 'none' };
        try { u.bar.visible = false; g.scene.remove(u.group); u.dispose(); } catch { /* ignore */ }
        (u as unknown as { gone: boolean }).gone = true;
      }
      this.bandits = []; this.throws = [];
      g.fogExtra = [];
      for (const u of g.units) if (u.team === 'player') u.flags.hold = false;
      if (this.keeper && !this.keeper.dead) { this.keeper.flags.fleeing = false; this.keeper.fleeT = 0; }
      if (ap && !ap.dead) {
        if (!ap.burning) g.burn.ignite(ap);
        g.flags.fireBid = ap.id; g.flags.fireStarted = true;
      }
      g.flags.banditCut = true; g.flags.seen_bandit = true;
      g.speed = this.saved.speed; g.paused = false;
      const c = g.cam; c.td = this.saved.td; c.tp = this.saved.tp; c.ty = this.saved.ty;
      if (ap) g.centerOn(ap.x, ap.z);
    } catch (e) { console.error('кат-сцена: сбой при завершении', e); }
    this.goals.clear(); this.lead = null; this.strikers = [];
    this.waiters = []; this.advanceCb = null; this.dolly = null;
    this.cine = false; this.active = false; this.dlg = null; this.fade = 0; this.fadeMs = 400;
    g.cut = null;
    if (ap && !ap.dead) g.notify(_t('Разбойники подожгли пасеку! Нажмите на здание и потушите огонь, пока оно не сгорело.'), 'bad', true, { x: ap.x, z: ap.z });
    g.emit();
  }
}
