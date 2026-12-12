import type { Game } from './game';
import type { Building } from './entities';
import { DAY_LEN } from './defs';
import { clamp, smooth } from './util';

/* =====================================================================
   ТРОПЫ МЕЖДУ ДОМАМИ

   Со временем в деревне протаптываются дорожки между постройками. Это не слежение за людьми в реальном времени, а ещё один слой
   текстуры земли (та же карта утоптанности, что рисует двор у зданий — см. World.stampPath):
   • соседние постройки соединяются «деревенским графом»: каждый дом — со своими двумя ближайшими соседями + минимальное остовное дерево
     (так деревня всегда связна), только в пределах деревни (≤ 30 ед. между дверями);
   • тропа кривится (дуга со своим изгибом у каждой пары), вода ей не помеха — через воду тропы не прокладываются;
   • крепнет по мере «возраста» связи: сначала едва заметные вытоптанные пятна, через ~4 игровых дня — плотная тропа; трава на ней исчезает.
   Возраст считается от времени достройки здания (Building.doneAt, оно сохраняется в сейве), поэтому после загрузки тропы стоят как были.
   ===================================================================== */
const MAX_LINK = 30, NEAR_LINK = 24, GROW = DAY_LEN * 4, LAG = 20, STEPS = 10;
interface Edge { key: string; a: Building; b: Building; pts: [number, number][]; birth: number; level: number }

const hash2 = (a: number, b: number) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };

export class VillagePaths {
  private edges: Edge[] = [];
  private sig = '';
  private acc = 1e9;

  tick(g: Game, real: number) {
    this.acc += real;
    if (this.acc < 1.5) return;
    this.acc = 0;
    const list = g.buildings.filter(b => b.done && !b.dead && !b.def.wall && !b.def.gate && b.type !== 'pier');
    for (const b of list) if (b.doneAt < 0) b.doneAt = g.time;
    const sig = list.map(b => b.id).join(',');
    if (sig !== this.sig) { this.sig = sig; this.rebuild(g, list); }
    for (const e of this.edges) {
      const age = (g.time - e.birth - LAG) / GROW;
      const lv = age <= 0 ? 0 : Math.min(STEPS, 1 + Math.floor(smooth(0, 1, clamp(age, 0, 1)) * (STEPS - 1) + 0.0001));
      if (lv > e.level) { e.level = lv; g.world.stampPath(e.pts, lv / STEPS, hash2(e.a.id, e.b.id) * 50); }
    }
  }

  private rebuild(g: Game, list: Building[]) {
    const pos = (b: Building): [number, number] => (Math.hypot(b.door.x, b.door.z) > 0.01 ? [b.door.x, b.door.z] : [b.x, b.z]);
    const pairs: { i: number; j: number; d: number }[] = [];
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const A = pos(list[i]), B = pos(list[j]), d = Math.hypot(A[0] - B[0], A[1] - B[1]);
      if (d <= MAX_LINK) pairs.push({ i, j, d });
    }
    pairs.sort((p, q) => p.d - q.d);
    const chosen = new Set<number>();
    // ближайшие соседи каждого дома
    const cnt = new Array(list.length).fill(0);
    pairs.forEach((p, k) => { if (p.d <= NEAR_LINK && (cnt[p.i] < 2 || cnt[p.j] < 2)) { chosen.add(k); cnt[p.i]++; cnt[p.j]++; } });
    // остов: деревня связна
    const uf = list.map((_, i) => i), find = (x: number): number => (uf[x] === x ? x : (uf[x] = find(uf[x])));
    pairs.forEach((p, k) => { const a = find(p.i), b = find(p.j); if (a !== b) { uf[a] = b; chosen.add(k); } });
    const old = new Map(this.edges.map(e => [e.key, e]));
    const next: Edge[] = [];
    chosen.forEach(k => {
      const p = pairs[k], A = list[p.i], B = list[p.j], key = A.id < B.id ? `${A.id}-${B.id}` : `${B.id}-${A.id}`, prev = old.get(key);
      if (prev) { next.push(prev); return; }
      const pa = pos(A), pb = pos(B), dx = pb[0] - pa[0], dz = pb[1] - pa[1], len = Math.hypot(dx, dz) || 1, nx = -dz / len, nz = dx / len;
      const bow = (hash2(A.id, B.id) - 0.5) * Math.min(3.2, len * 0.22), n = Math.max(3, Math.ceil(len / 0.8)), pts: [number, number][] = [];
      let wet = false;
      for (let s = 0; s <= n; s++) {
        const t = s / n, o = bow * 4 * t * (1 - t);
        const x = pa[0] + dx * t + nx * o, z = pa[1] + dz * t + nz * o;
        if (g.world.heightAt(x, z) < 0.45) wet = true;
        pts.push([x, z]);
      }
      if (wet) return; // через воду тропа не идёт
      next.push({ key, a: A, b: B, pts, birth: Math.max(A.doneAt, B.doneAt), level: 0 });
    });
    this.edges = next;
  }
}
