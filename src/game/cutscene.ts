import type { Game } from './game';
import type { Building, Unit } from './entities';
import { face, orderMove } from './ai';
import { dist } from './util';
import { CS } from './world';
import { tryAttack, die } from '../combat/combat';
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

export type CutWho = 'bandit' | 'beekeeper' | 'peasant';
export interface CutDlg { who: CutWho; name: string; text: string; i: number; n: number; female: boolean; live: boolean }
interface Line { who: CutWho; text: string; live?: boolean }
interface P2 { x: number; z: number }

/** план кадра: куда встают пасечник и разбойники, откуда шайка приходит и куда смотрит камера */
interface Plan { a: number; keeper: P2; bandits: P2[]; spawn: P2; cam: P2 }

const CAM_TD = 17, CAM_TP = 0.6;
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
  private bandits: Unit[] = [];
  private plan: Plan | null = null;
  private throws: { u: Unit; t: number; threw: boolean }[] = [];
  private dolly: { from: number; to: number; t: number; dur: number } | null = null;
  private saved = { speed: 1, td: 30, tp: 0.78, ty: 0.55 };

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
  advance() { const cb = this.advanceCb; if (cb) { this.advanceCb = null; cb(); } }
  /** «Пропустить»: сцена домотается до итогового состояния */
  skip() { this.skipped = true; this.advance(); }

  /** Реплики: каждая ждёт клика / пробела; «живая» (live) не ставит игру на паузу и закрывается сама. */
  private async say(lines: Line[]) {
    const g = this.g;
    for (let i = 0; i < lines.length && !this.skipped; i++) {
      const l = lines[i], k = l.who === 'beekeeper' ? this.keeper : l.who === 'peasant' ? this.speaker : null;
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
    // сцена «Дань»: разбойники бьют крестьянина (боевая система: настоящий замах и падение)
    const sp = this.speaker;
    if (this.strikers.length && sp && !sp.dead) {
      for (const u of this.strikers) { face(u, sp.x, sp.z, 0.3); u.state = 'attack'; tryAttack(g.chost, u, sp); }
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
    this.bandits.forEach((u, i) => { u.flags.scriptState = null; orderMove(g, u, pl.bandits[i].x, pl.bandits[i].z, true); });
    await this.until(() => this.bandits.every(u => !u.path.length), 18);
    if (this.skipped) this.bandits.forEach((u, i) => { u.x = pl.bandits[i].x; u.z = pl.bandits[i].z; u.path = []; });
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
    this.bandits.forEach(u => { u.flags.scriptAlt = null; u.flags.scriptState = null; u.flags.bld = false; orderMove(g, u, pl.spawn.x, pl.spawn.z, true); });
    await this.say([{ who: 'bandit', text: _t('Мы ещё воротимся…'), live: true }]);
    await this.until(() => this.bandits.every(u => dist(u.x, u.z, ap.x, ap.z) > 15), 9);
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

  private async scriptTribute(th: Building) {
    const g = this.g;
    this.begin();
    await this.wait(0.15);
    await this.fadeTo(1, 1900);
    this.stageTribute(th);
    await this.wait(0.8);
    await this.fadeTo(0, 1800);
    await this.wait(1.0);
    const pl = this.plan!, sp = this.speaker, lead = this.bandits[4];
    const talk = dir(pl.keeper, pl.a, 1.7);
    // 1. шайка входит в град и встаёт перед жителями
    this.bandits.forEach((u, i) => { u.flags.scriptState = null; const t = i < 4 ? pl.bandits[i] : dir(pl.keeper, pl.a, 4.8); orderMove(g, u, t.x, t.z, true); });
    await this.wait(0.3);
    await this.until(() => this.bandits.every(u => !u.path.length), 18);
    if (this.skipped) this.bandits.forEach((u, i) => { const t = i < 4 ? pl.bandits[i] : dir(pl.keeper, pl.a, 4.8); u.x = t.x; u.z = t.z; u.path = []; });
    this.faceOff();
    await this.wait(0.7);
    // 2. требуют дань
    this.dolly = { from: CAM_TD, to: CAM_TD - 2.2, t: 0, dur: 60 };
    await this.say([
      { who: 'bandit', text: _t('Здорово, мужички! Срок вышел — мы пришли за данью.') },
      { who: 'bandit', text: _t('Слыхали мы, серебро у вас нынче завелось. Ну-ка, выкладывайте, да поживее!') },
    ]);
    // 3. один из крестьян выходит вперёд и отдаёт то, что у жителей есть
    if (sp && !sp.dead && !this.skipped) {
      sp.flags.hold = false; sp.flags.fleeing = false;
      orderMove(g, sp, talk.x, talk.z, true);
      await this.wait(0.3);
      await this.until(() => !sp.path.length, 8);
      sp.path = []; sp.state = 'idle'; sp.flags.hold = true;
      sp.rot = Math.atan2(lead.x - sp.x, lead.z - sp.z); sp.pr = sp.rr = sp.rot;
    }
    await this.say([{ who: 'peasant', text: _t('Не гневайтесь, люди добрые. Вот, берите — всё, что мы смогли собрать миром: тридцать монет.') }]);
    this.payTribute();
    await this.say([
      { who: 'bandit', text: _t('Что?! Тридцать монет?! Да это не дань, а подачка!') },
      { who: 'bandit', text: _t('Коли хотите жить — платите куда больше. А не то пеняйте на себя!') },
      { who: 'peasant', text: _t('Помилуйте… Нам ведь тоже надобно на что-то жить. Мы здесь и сами едва концы с концами сводим.') },
    ]);
    // 4. разбойники бьют крестьянина — он падает
    if (sp && !sp.dead && !this.skipped) {
      sp.hp = 1;
      this.strikers = [this.bandits[1], this.bandits[2]];
      for (const u of this.strikers) u.flags.scriptState = 'attack';
      await this.until(() => sp.dead, 7);
      await this.wait(this.skipped ? 0 : 1.6);
    }
    this.strikers = [];
    // 5. уходят, пообещав вернуться
    this.bandits.forEach(u => { u.flags.scriptAlt = null; u.flags.scriptState = null; u.state = 'idle'; orderMove(g, u, pl.spawn.x, pl.spawn.z, true); });
    await this.say([{ who: 'bandit', text: _t('Вот так-то! Мы ещё воротимся — и чтоб к тому часу у вас было что нам отдать!'), live: true }]);
    await this.until(() => this.bandits.every(u => dist(u.x, u.z, pl.keeper.x, pl.keeper.z) > 15), 9);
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
    this.bandits = [];
    for (let i = 0; i < 5; i++) {
      const x = pl.spawn.x + Math.cos(pl.a + Math.PI / 2) * (i - 2) * 1.5, z = pl.spawn.z + Math.sin(pl.a + Math.PI / 2) * (i - 2) * 1.5;
      const u = g.spawnUnit(i === 4 ? 'ataman' : 'bandit', 'enemy', x, z);
      u.order = { type: 'none' }; u.home = { x, z }; u.maxHp = u.hp = 999;
      u.flags.scripted = true; u.flags.immortal = true; u.flags.noBar = true; u.bar.visible = false;
      u.rot = Math.atan2(-Math.cos(pl.a), -Math.sin(pl.a)); u.pr = u.rr = u.rot; u.group.rotation.y = u.rot;
      this.bandits.push(u);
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
    this.waiters = []; this.advanceCb = null; this.dolly = null;
    this.cine = false; this.active = false; this.dlg = null; this.fade = 0; this.fadeMs = 400;
    g.cut = null;
    g.emit();
  }

  /** подготовка: ввод закрыт, свои стоят на месте, скорость ×1 */
  private begin() {
    const g = this.g, c = g.cam;
    this.saved = { speed: g.speed, td: c.td, tp: c.tp, ty: c.ty };
    g.speed = 1; g.paused = false; g.mapPrompt = false; g.overviewOpen = false;
    g.input.clearSel(); g.input.cancelPlacing();
    this.cine = true; this.fade = 0;
    for (const u of g.units) if (!u.dead && u.team === 'player') { u.flags.hold = true; u.path = []; u.state = 'idle'; }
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
      u.order = { type: 'none' }; u.home = { x, z }; u.maxHp = u.hp = 999;
      u.flags.scripted = true; u.flags.immortal = true; u.flags.noBar = true; u.bar.visible = false;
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
    if (k && this.bandits[1]) { const l = this.bandits[1]; k.rot = Math.atan2(l.x - k.x, l.z - k.z); k.pr = k.rr = k.rot; }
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
    this.waiters = []; this.advanceCb = null; this.dolly = null;
    this.cine = false; this.active = false; this.dlg = null; this.fade = 0; this.fadeMs = 400;
    g.cut = null;
    if (ap && !ap.dead) g.notify(_t('Разбойники подожгли пасеку! Нажмите на здание и потушите огонь, пока оно не сгорело.'), 'bad', true, { x: ap.x, z: ap.z });
    g.emit();
  }
}
