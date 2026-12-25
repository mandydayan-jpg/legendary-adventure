import type { Box, CollisionWorld } from './collision.ts';
import { STEP_UP } from './collision.ts';

const SQRT2 = Math.SQRT2;

/** Uniform walkability grid with A*. One instance for the surface and one for the tunnels. */
export class NavGrid {
  readonly n: number;
  readonly cell: number;
  readonly half: number;
  readonly blocked: Uint8Array;
  /** The same as it was built, before anything was blown open. Only kept once something changes. */
  private plan: Uint8Array | null = null;
  /** 1 where solid cover at least 0.9 m high stands within arm's reach. */
  readonly cover: Uint8Array;
  /** Connected component id per cell, 0 for blocked cells. */
  readonly comp: Int16Array;
  /** Id of the largest connected component. */
  mainComp = 0;
  /** Cells of each component, by its id. */
  private size: number[] = [0];
  private readonly g: Float32Array;
  private readonly f: Float32Array;
  private readonly parent: Int32Array;
  private readonly state: Uint32Array;
  private gen = 0;
  private readonly heap: Int32Array;
  private readonly heapPos: Int32Array;
  private heapLen = 0;

  constructor(half: number, cell: number, blocked: Uint8Array, cover: Uint8Array) {
    this.half = half;
    this.cell = cell;
    this.n = Math.round((half * 2) / cell);
    this.blocked = blocked;
    this.cover = cover;
    const size = this.n * this.n;
    this.comp = new Int16Array(size);
    this.g = new Float32Array(size);
    this.f = new Float32Array(size);
    this.parent = new Int32Array(size);
    this.state = new Uint32Array(size);
    this.heap = new Int32Array(size);
    this.heapPos = new Int32Array(size);
    this.label();
  }

  static fromBoxes(boxes: readonly Box[], half: number, cell: number, radius: number): NavGrid {
    const n = Math.round((half * 2) / cell);
    const blocked = new Uint8Array(n * n);
    const cover = new Uint8Array(n * n);
    const paint = (b: Box, grow: number, out: Uint8Array): void => {
      const ix0 = Math.max(0, Math.ceil((b.x0 - grow + half) / cell - 0.5));
      const ix1 = Math.min(n - 1, Math.floor((b.x1 + grow + half) / cell - 0.5));
      const iz0 = Math.max(0, Math.ceil((b.z0 - grow + half) / cell - 0.5));
      const iz1 = Math.min(n - 1, Math.floor((b.z1 + grow + half) / cell - 0.5));
      for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) out[iz * n + ix] = 1;
    };
    for (const b of boxes) {
      if (b.y0 < 1.6 && b.y1 > STEP_UP) paint(b, radius, blocked);
      if (b.y0 < 0.3 && b.y1 >= 0.9) paint(b, radius + 1.1, cover);
    }
    for (let i = 0; i < n; i++) {
      blocked[i] = blocked[(n - 1) * n + i] = blocked[i * n] = blocked[i * n + n - 1] = 1;
    }
    return new NavGrid(half, cell, blocked, cover);
  }

  private label(): void {
    const { n, blocked, comp } = this;
    comp.fill(0);
    const queue = new Int32Array(n * n);
    const size = (this.size = [0]);
    let id = 0;
    let bestSize = 0;
    for (let s = 0; s < n * n; s++) {
      if (blocked[s] || comp[s]) continue;
      id++;
      let head = 0;
      let tail = 0;
      queue[tail++] = s;
      comp[s] = id;
      while (head < tail) {
        const c = queue[head++]!;
        const x = c % n;
        for (const o of [x > 0 ? c - 1 : -1, x < n - 1 ? c + 1 : -1, c - n, c + n]) {
          if (o >= 0 && o < n * n && !blocked[o] && !comp[o]) {
            comp[o] = id;
            queue[tail++] = o;
          }
        }
      }
      size[id] = tail;
      if (tail > bestSize) {
        bestSize = tail;
        this.mainComp = id;
      }
    }
  }

  /** Looks again at the cells around solids that are gone: blown away or driven off. */
  refresh(coll: CollisionWorld, ...gone: readonly Box[]): void {
    this.plan ??= Uint8Array.from(this.blocked);
    for (const b of gone)
      for (let z = b.z0 - 1.2; z <= b.z1 + 1.2; z += this.cell)
        for (let x = b.x0 - 1.2; x <= b.x1 + 1.2; x += this.cell) {
          const i = this.idx(x, z);
          // Doors do not count, people on a path open them.
          if (this.blocked[i] && !coll.blocked(this.px(i), coll.terrain?.at(this.px(i), this.pz(i)) ?? 0, this.pz(i), 0.4, 1.6, false)) this.free(i);
        }
  }
  /** A cell that has become free connects what lies around it. Only the smaller pieces are counted again, so this takes no time that could be seen. */
  private free(c: number): void {
    const { n, comp, size } = this;
    this.blocked[c] = 0;
    const x = c % n;
    const near = [x > 0 ? c - 1 : -1, x < n - 1 ? c + 1 : -1, c - n, c + n].filter((o) => o >= 0 && o < n * n && comp[o]);
    let id = size.length;
    for (const o of near) if (id === size.length || size[comp[o]!]! > size[id]!) id = comp[o]!;
    comp[c] = id;
    size[id] = (size[id] ?? 0) + 1;
    for (const o of near) {
      const old = comp[o]!;
      if (old === id) continue;
      size[id]! += size[old]!;
      size[old] = 0;
      const todo = [o];
      comp[o] = id;
      while (todo.length) {
        const q = todo.pop()!;
        const qx = q % n;
        for (const r of [qx > 0 ? q - 1 : -1, qx < n - 1 ? q + 1 : -1, q - n, q + n]) {
          if (r < 0 || r >= n * n || comp[r] !== old) continue;
          comp[r] = id;
          todo.push(r);
        }
      }
    }
    if (size[id]! > size[this.mainComp]!) this.mainComp = id;
  }
  /** Back to the grid as it was built. */
  restore(): void {
    if (!this.plan) return;
    this.blocked.set(this.plan);
    this.plan = null;
    this.label();
  }

  idx(x: number, z: number): number {
    const ix = Math.min(this.n - 1, Math.max(0, Math.floor((x + this.half) / this.cell)));
    const iz = Math.min(this.n - 1, Math.max(0, Math.floor((z + this.half) / this.cell)));
    return iz * this.n + ix;
  }
  px(i: number): number {
    return ((i % this.n) + 0.5) * this.cell - this.half;
  }
  pz(i: number): number {
    return (Math.floor(i / this.n) + 0.5) * this.cell - this.half;
  }
  isFree(x: number, z: number): boolean {
    return this.blocked[this.idx(x, z)] === 0;
  }

  /** Nearest walkable cell in the main component, or -1. */
  nearest(x: number, z: number, maxR = 12): number {
    const c = this.idx(x, z);
    if (this.comp[c] === this.mainComp) return c;
    const cx = c % this.n;
    const cz = Math.floor(c / this.n);
    let best = -1;
    let bestD = Infinity;
    const rMax = Math.ceil(maxR / this.cell);
    for (let r = 1; r <= rMax && best < 0; r++) {
      for (let dz = -r; dz <= r; dz++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const ix = cx + dx;
          const iz = cz + dz;
          if (ix < 0 || iz < 0 || ix >= this.n || iz >= this.n) continue;
          const i = iz * this.n + ix;
          if (this.comp[i] !== this.mainComp) continue;
          const d = dx * dx + dz * dz;
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
    }
    return best;
  }

  /** Straight walk test on the grid (samples every half cell). */
  walkable(ax: number, az: number, bx: number, bz: number): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    const steps = Math.ceil(Math.hypot(dx, dz) / (this.cell * 0.5));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (this.blocked[this.idx(ax + dx * t, az + dz * t)]) return false;
    }
    return true;
  }

  private up(i: number): void {
    const { heap, heapPos, f } = this;
    const v = heap[i]!;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (f[heap[p]!]! <= f[v]!) break;
      heap[i] = heap[p]!;
      heapPos[heap[i]!] = i;
      i = p;
    }
    heap[i] = v;
    heapPos[v] = i;
  }
  private pop(): number {
    const { heap, heapPos, f } = this;
    const top = heap[0]!;
    const v = heap[--this.heapLen]!;
    let i = 0;
    for (;;) {
      let c = i * 2 + 1;
      if (c >= this.heapLen) break;
      if (c + 1 < this.heapLen && f[heap[c + 1]!]! < f[heap[c]!]!) c++;
      if (f[heap[c]!]! >= f[v]!) break;
      heap[i] = heap[c]!;
      heapPos[heap[i]!] = i;
      i = c;
    }
    heap[i] = v;
    heapPos[v] = i;
    return top;
  }

  /**
   * A* from start to target. With hug = true cells away from cover cost more, so routes follow walls.
   * Returns world points [x0, z0, x1, z1, ...] including the target, or null when unreachable.
   */
  findPath(sx: number, sz: number, tx: number, tz: number, hug = false): number[] | null {
    const start = this.nearest(sx, sz);
    const goal = this.nearest(tx, tz);
    if (start < 0 || goal < 0) return null;
    if (start === goal) return [tx, tz];
    const { n, blocked, cover, g, f, parent, state } = this;
    this.gen += 2;
    const open = this.gen;
    const closed = this.gen + 1;
    const gx = goal % n;
    const gz = Math.floor(goal / n);
    const h = (i: number): number => {
      const dx = Math.abs((i % n) - gx);
      const dz = Math.abs(Math.floor(i / n) - gz);
      return (dx > dz ? dx + (SQRT2 - 1) * dz : dz + (SQRT2 - 1) * dx) * 1.05;
    };
    this.heapLen = 0;
    g[start] = 0;
    f[start] = h(start);
    parent[start] = -1;
    state[start] = open;
    this.heap[this.heapLen++] = start;
    this.heapPos[start] = 0;
    while (this.heapLen) {
      const c = this.pop();
      if (c === goal) return this.trace(goal, tx, tz, hug);
      state[c] = closed;
      const cx = c % n;
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          if (cx + dx < 0 || cx + dx >= n) continue;
          const o = c + dz * n + dx;
          if (o < 0 || o >= n * n || blocked[o] || state[o] === closed) continue;
          if (dx && dz && (blocked[c + dx] || blocked[c + dz * n])) continue;
          const cost = (dx && dz ? SQRT2 : 1) * (hug && !cover[o] ? 1.7 : 1);
          const ng = g[c]! + cost;
          if (state[o] !== open) {
            state[o] = open;
            g[o] = ng;
            f[o] = ng + h(o);
            parent[o] = c;
            this.heap[this.heapLen] = o;
            this.heapPos[o] = this.heapLen;
            this.up(this.heapLen++);
          } else if (ng < g[o]!) {
            g[o] = ng;
            f[o] = ng + h(o);
            parent[o] = c;
            this.up(this.heapPos[o]!);
          }
        }
    }
    return null;
  }

  private trace(goal: number, tx: number, tz: number, hug: boolean): number[] {
    const cells: number[] = [];
    for (let c = goal; c >= 0; c = this.parent[c]!) cells.push(c);
    cells.reverse();
    const out: number[] = [];
    const maxSkip = hug ? 6 : 24;
    let i = 0;
    while (i < cells.length - 1) {
      let j = Math.min(cells.length - 1, i + maxSkip);
      while (j > i + 1 && !this.walkable(this.px(cells[i]!), this.pz(cells[i]!), this.px(cells[j]!), this.pz(cells[j]!))) j--;
      out.push(this.px(cells[j]!), this.pz(cells[j]!));
      i = j;
    }
    if (this.isFree(tx, tz) && out.length) {
      out[out.length - 2] = tx;
      out[out.length - 1] = tz;
    }
    return out;
  }
}

/** Convenience used by tests and the generator: can a unit stand here? */
export const standable = (w: CollisionWorld, x: number, z: number): boolean => !w.blocked(x, 0, z, 0.35, 1.75);
