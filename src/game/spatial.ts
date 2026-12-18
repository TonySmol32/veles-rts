import type { Unit } from './entities';

/* =====================================================================
   SPATIAL HASH — равномерная сетка для поиска соседей среди юнитов.

   Раньше расталкивание, поиск врагов (acquire), угрозы для крестьян, пугливость оленей и т. п. перебирали ВСЕ юниты на каждом подшаге
   симуляции: O(N²). Теперь юнит попадает в ячейку 4×4 ед., и поиск смотрит только ячейки, которые пересекает окно (x ± r).

   Корректность — «ничего не пропустить»:
   • сетка перестраивается один раз в начале каждого шага симуляции (Game.step), до обновления юнитов;
   • за шаг юнит сдвигается не больше чем на ~0,75 ед. (скорость × dt, плюс отброс боевой системы), поэтому окно запроса расширено на MARGIN;
     точная проверка расстояния остаётся в вызывающем коде и идёт по ЖИВЫМ координатам — результат тот же, что у полного перебора;
   • юнит, появившийся посреди шага (спавн), попадёт в сетку со следующего шага.
   Порядок обхода соседей отличается от порядка в g.units — на результат это влияет только при точном равенстве расстояний.
   ===================================================================== */
const CELL = 4, MARGIN = 1.0;

export class SpatialHash {
  private cols: number; private rows: number; private heads: Int32Array; private next: Int32Array = new Int32Array(256); private items: Unit[] = [];
  /** сколько юнитов в сетке (для диагностики) */
  count = 0;
  constructor(w: number, h: number) {
    this.cols = Math.ceil(w / CELL) + 1; this.rows = Math.ceil(h / CELL) + 1;
    this.heads = new Int32Array(this.cols * this.rows).fill(-1);
  }
  private cx(x: number) { const c = Math.floor(x / CELL); return c < 0 ? 0 : c >= this.cols ? this.cols - 1 : c; }
  private cz(z: number) { const c = Math.floor(z / CELL); return c < 0 ? 0 : c >= this.rows ? this.rows - 1 : c; }

  /** Перестроить по текущим координатам (вызывать один раз в начале шага). */
  rebuild(units: Unit[]) {
    const n = units.length;
    if (this.next.length < n) this.next = new Int32Array(Math.max(n, this.next.length * 2));
    this.heads.fill(-1); this.items = units; this.count = n;
    const nx = this.next, hd = this.heads;
    for (let i = 0; i < n; i++) { const u = units[i], c = this.cz(u.z) * this.cols + this.cx(u.x); nx[i] = hd[c]; hd[c] = i; }
  }

  /** Заполняет out кандидатами в окне (x ± r) × (z ± r) (с запасом MARGIN на смещение юнитов за шаг). Точную проверку расстояния делает вызывающий. */
  query(x: number, z: number, r: number, out: Unit[]): Unit[] {
    out.length = 0;
    const rr = r + MARGIN, x0 = this.cx(x - rr), x1 = this.cx(x + rr), z0 = this.cz(z - rr), z1 = this.cz(z + rr), nx = this.next, hd = this.heads, it = this.items;
    for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) for (let k = hd[j * this.cols + i]; k >= 0; k = nx[k]) out.push(it[k]);
    return out;
  }
}
