/* =====================================================================
   Древнее капище (сюжет «Новой земли», после победы над разбойниками).
   Капище — особое здание (модель «Капище», флаг g.flags.ancientB): его можно выделить и свезти к нему дань древним богам —
   шкуры, мёд и серебро. Привезённое хранится в g.flags.tributeHave; когда привезено всё — задание выполнено (flags.tributeDone).
   ===================================================================== */
import type { Game } from './game';
import { Building } from './entities';
import { GW, GH } from './world';
import type { Res } from './defs';
import { _t } from '../i18n';

/** сколько чего нужно древним богам */
export const TRIBUTE: Partial<Record<Res, number>> = { fur: 15, honey: 10, silver: 60 };
export const TRIBUTE_RES: Res[] = ['fur', 'honey', 'silver'];
export const ANCIENT_AT = { x: 146, z: 62 };

export const tributeHave = (g: Game): Record<string, number> => (g.flags.tributeHave ??= { fur: 0, honey: 0, silver: 0 });
export const tributeLeft = (g: Game, r: Res) => Math.max(0, (TRIBUTE[r] ?? 0) - (tributeHave(g)[r] ?? 0));
export function tributeTotals(g: Game) {
  let need = 0, got = 0; const have = tributeHave(g);
  for (const r of TRIBUTE_RES) { need += TRIBUTE[r] ?? 0; got += Math.min(TRIBUTE[r] ?? 0, have[r] ?? 0); }
  return { need, got, frac: need ? got / need : 1 };
}
export const tributeText = (g: Game) => {
  const h = tributeHave(g);
  return _t('Принесите дань древним богам: шкуры {0} из {1}, мёд {2} из {3}, серебро {4} из {5}', Math.min(TRIBUTE.fur!, h.fur ?? 0), TRIBUTE.fur, Math.min(TRIBUTE.honey!, h.honey ?? 0), TRIBUTE.honey, Math.min(TRIBUTE.silver!, h.silver ?? 0), TRIBUTE.silver);
};
export function ancientShrine(g: Game): Building | null {
  const b = g.flags.ancientB;
  return b instanceof Building && !b.dead && g.buildings.includes(b) ? b : null;
}

/** Привезти дар к капищу из запасов града. Возвращает, сколько реально привезли. */
export function depositToShrine(g: Game, r: Res, n: number): number {
  const b = ancientShrine(g); if (!b || g.flags.tributeDone) return 0;
  const take = Math.floor(Math.min(n, tributeLeft(g, r), g.res[r]));
  if (take <= 0) { g.notify(g.res[r] < 1 ? _t('На складе нет нужного ресурса') : _t('Этого дара богам больше не нужно'), 'warn'); return 0; }
  g.pay({ [r]: take } as Partial<Record<Res, number>>, 'tribute');
  tributeHave(g)[r] = (tributeHave(g)[r] ?? 0) + take;
  g.puff(b.x, 2, b.z, 'gold', 10);
  if (TRIBUTE_RES.every(k => tributeLeft(g, k) <= 0)) { g.flags.tributeDone = true; g.puff(b.x, 3, b.z, 'gold', 40); }
  g.emit();
  return take;
}

/** Ставит само капище — здание рядом с алтарём. Дальше его выделяют и свозят дары. */
export function spawnAncientShrine(g: Game): Building | null {
  const ex = ancientShrine(g); if (ex) return ex;
  const w = g.world;
  const ok = (cx: number, cz: number) => {
    if (cx < 1 || cz < 1 || cx + 3 > GW || cz + 3 > GH) return false;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const k = (cz + j) * GW + cx + i; if (!w.landGrid[k] || w.block[k] || g.occ[k] || w.heightAt((cx + i + 0.5) * 2, (cz + j + 0.5) * 2) < 0.3) return false; }
    return true;
  };
  const c0x = Math.floor((ANCIENT_AT.x + 4.2) / 2), c0z = Math.floor(ANCIENT_AT.z / 2) - 1;
  let best: { cx: number; cz: number } | null = null, bd = 1e9;
  for (let dz = -9; dz <= 9; dz++) for (let dx = -9; dx <= 9; dx++) {
    const cx = c0x + dx, cz = c0z + dz; if (!ok(cx, cz)) continue;
    const d = Math.hypot((cx + 1) * 2 - ANCIENT_AT.x - 4.2, (cz + 1) * 2 - ANCIENT_AT.z) + (Math.hypot((cx + 1) * 2 - ANCIENT_AT.x, (cz + 1) * 2 - ANCIENT_AT.z) < 4.6 ? 50 : 0);
    if (d < bd) { bd = d; best = { cx, cz }; }
  }
  if (!best) return null;
  const b = g.spawnBuilding('idol', best.cx, best.cz, true, 3);
  b.maxHp = b.hp = 4000;
  g.flags.ancientB = b;
  g.puff(b.x, 2, b.z, 'gold', 24);
  return b;
}
