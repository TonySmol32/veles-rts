/* Первый Град: окрестные земли после возвращения с совета деревень.
   Пока игрок не вернулся с карты мира, вокруг поляны стоит дремучий лес — пройти нельзя (tutorial.ts ставит на лес барьер, бит 4).
   Леса открываются, когда во втором граде (Град у рощи) занят Сосновый бор (MapState.s2Forest) — это проверяет story.showFirstCityIntro при входе в град: их можно разведать и занять.
   Что в этих землях (описание районов — defs.S1_ZONES): много леса и дичи (она медленно восстанавливается — game.econTick), камня и железа нет (каменного биома нет),
   места под пасеку нет, разбойников нет; зато в юго-восточном бору — волчья стая, в северо-восточном — медведь.
   Волки и медведь появляются ОДИН раз (fresh), при загрузке сохранения они приходят из самого сохранения — тогда открывается только проход. */
import type { Game } from './game';
import { MAPCFG, S1_BEAR, S1_DEN, ZONES } from './defs';
import { GW, GH } from './world';
import { rng } from './util';
import { _t } from '../i18n';

const WOLVES = 5;

/** Первый Град (не обучение и не песочница) */
export const isFirstCity = () => MAPCFG.tutorial && MAPCFG.free && !MAPCFG.sandbox;

/** расставить зверей в круге вокруг точки: только суша своего района и проходимое место */
function scatter(g: Game, kind: string, team: 'enemy' | 'wild', n: number, cx: number, cz: number, rad: number, zone: number, r: () => number) {
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 40; k++) {
      const a = r() * 6.28, rr = r() * rad, x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
      if (g.world.heightAt(x, z) < 0.35 || g.world.zoneAt(x, z) !== zone || g.blockedFor(x, z, false)) continue;
      const u = g.spawnUnit(kind, team, x, z); u.home = { x: cx, z: cz };
      if (team === 'enemy') u.order = { type: 'guard' };
      break;
    }
  }
}

/** у логова и берлоги стоят деревья — расчищаем пятачок (сохраняется как срубленные деревья) */
function clearAround(g: Game, x: number, z: number, r: number) {
  const w = g.world, sf = g.seasonF % 4;
  for (const t of w.trees) if (t.amt > 0 && !t.prot && Math.hypot(t.x - x, t.z - z) < r) { t.amt = 0; w.updateTree(t, sf); }
}

/** Открыть окрестные земли Первого Града. fresh — первое открытие (появляются звери); false — загрузка сохранения (звери уже в сохранении). */
export function openFirstCityLands(g: Game, fresh: boolean) {
  if (!isFirstCity() || g.tut) return;
  const w = g.world;
  for (let i = 0; i < GW * GH; i++) if (w.landGrid[i] && w.zoneGrid[i] > 1) w.block[i] &= ~4; // лес больше не стена
  g.flags.s1Open = true;
  const den = w.specials.wolfDen, cave = w.specials.bearCave;
  if (den) den.visible = true;
  if (cave) cave.visible = true;
  if (fresh) {
    clearAround(g, S1_DEN.x, S1_DEN.z, 4.5);
    clearAround(g, S1_BEAR.x, S1_BEAR.z, 4.2);
    const r = rng(8841);
    scatter(g, 'wolf', 'enemy', WOLVES, S1_DEN.x, S1_DEN.z, 7, 6, r); // волчья стая — юго-восточный бор (район 6)
    scatter(g, 'bear', 'wild', 1, S1_BEAR.x, S1_BEAR.z, 3, 5, r);      // медведь — северо-восточный бор (район 5)
    for (const zi of [2, 3, 4, 7, 8]) { const d = ZONES[zi]; scatter(g, 'deer', 'wild', 2, d.cx, d.cz, 12, zi, r); } // в лесах водится дичь; убитая, она понемногу восстанавливается (game.econTick)
    g.notify(_t('Окрестные леса открыты: их можно разведать и занять. Берегитесь волков и медведя!'), 'info', true);
  }
  g.updateFog(true);
  g.emit();
}
