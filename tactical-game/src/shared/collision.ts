import type { Terrain } from './terrain.ts';

/** Axis-aligned solid. All level geometry that blocks movement, bullets or sight is made of these. */
export interface Box {
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
}

export interface Mover {
  x: number;
  y: number;
  z: number;
}

const CELL = 8;
export const STEP_UP = 0.45;

/** Boxes in a uniform grid on top of the terrain. Shared by the simulation, the opponents and the camera. */
export class CollisionWorld {
  readonly count: number;
  readonly data: Float32Array;
  readonly terrain: Terrain | null;
  /** Boxes that were blown away. They stay in the grid and are skipped. */
  readonly gone: Uint8Array;
  private readonly n: number;
  private readonly half: number;
  private readonly start: Int32Array;
  private readonly items: Int32Array;
  private readonly stamp: Uint32Array;
  private stampId = 0;
  /** Surface normal of the last raycast hit. */
  nx = 0;
  ny = 0;
  nz = 0;
  /** Index of the box hit by the last raycast, -1 for ground or a miss. */
  hitBox = -1;

  constructor(boxes: readonly Box[], half: number, terrain: Terrain | null = null) {
    this.half = half;
    this.terrain = terrain;
    this.gone = new Uint8Array(boxes.length);
    this.count = boxes.length;
    this.n = Math.ceil((half * 2) / CELL);
    this.data = new Float32Array(boxes.length * 6);
    this.stamp = new Uint32Array(boxes.length);
    const lists: number[][] = Array.from({ length: this.n * this.n }, () => []);
    boxes.forEach((b, i) => {
      this.data.set([b.x0, b.y0, b.z0, b.x1, b.y1, b.z1], i * 6);
      const ix0 = this.cellOf(b.x0);
      const ix1 = this.cellOf(b.x1);
      const iz0 = this.cellOf(b.z0);
      const iz1 = this.cellOf(b.z1);
      for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) lists[iz * this.n + ix]!.push(i);
    });
    this.start = new Int32Array(this.n * this.n + 1);
    let total = 0;
    lists.forEach((l, i) => {
      this.start[i] = total;
      total += l.length;
    });
    this.start[this.n * this.n] = total;
    this.items = new Int32Array(total);
    let k = 0;
    for (const l of lists) for (const i of l) this.items[k++] = i;
  }

  private cellOf(v: number): number {
    const c = Math.floor((v + this.half) / CELL);
    return c < 0 ? 0 : c >= this.n ? this.n - 1 : c;
  }

  /** Distance to the first solid along a unit direction, or maxDist when nothing is hit. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): number {
    let best = maxDist;
    this.hitBox = -1;
    this.nx = this.ny = this.nz = 0;
    if (this.terrain) {
      const t = this.terrain.raycast(ox, oy, oz, dx, dy, dz, maxDist);
      if (t < best) {
        best = t;
        [this.nx, this.ny, this.nz] = this.terrain.normal(ox + dx * t, oz + dz * t);
      }
    } else if (dy < -1e-9) {
      const t = -oy / dy;
      if (t >= 0 && t < best) {
        best = t;
        this.ny = 1;
      }
    }
    const id = ++this.stampId;
    const d = this.data;
    const inv = (v: number): number => (Math.abs(v) < 1e-9 ? (v < 0 ? -1e9 : 1e9) : 1 / v);
    const ix = inv(dx);
    const iy = inv(dy);
    const iz = inv(dz);
    let cx = this.cellOf(ox);
    let cz = this.cellOf(oz);
    const sx = dx > 0 ? 1 : -1;
    const sz = dz > 0 ? 1 : -1;
    let tx = Math.abs(dx) < 1e-9 ? Infinity : ((cx + (dx > 0 ? 1 : 0)) * CELL - this.half - ox) * ix;
    let tz = Math.abs(dz) < 1e-9 ? Infinity : ((cz + (dz > 0 ? 1 : 0)) * CELL - this.half - oz) * iz;
    const stepX = Math.abs(CELL * ix);
    const stepZ = Math.abs(CELL * iz);
    for (;;) {
      const c = cz * this.n + cx;
      const end = this.start[c + 1]!;
      for (let k = this.start[c]!; k < end; k++) {
        const i = this.items[k]!;
        if (this.stamp[i] === id) continue;
        this.stamp[i] = id;
        if (this.gone[i]) continue;
        const o = i * 6;
        const x0 = (d[o]! - ox) * ix;
        const x1 = (d[o + 3]! - ox) * ix;
        const y0 = (d[o + 1]! - oy) * iy;
        const y1 = (d[o + 4]! - oy) * iy;
        const z0 = (d[o + 2]! - oz) * iz;
        const z1 = (d[o + 5]! - oz) * iz;
        const nearX = x0 < x1 ? x0 : x1;
        const nearY = y0 < y1 ? y0 : y1;
        const nearZ = z0 < z1 ? z0 : z1;
        const near = Math.max(nearX, nearY, nearZ);
        const far = Math.min(x0 > x1 ? x0 : x1, y0 > y1 ? y0 : y1, z0 > z1 ? z0 : z1);
        if (far < 0 || near > far || near >= best || near < 0) continue;
        best = near;
        this.hitBox = i;
        this.nx = this.ny = this.nz = 0;
        if (near === nearX) this.nx = -sx;
        else if (near === nearZ) this.nz = -sz;
        else this.ny = dy > 0 ? -1 : 1;
      }
      const next = tx < tz ? tx : tz;
      if (next >= best) break;
      if (tx < tz) {
        cx += sx;
        tx += stepX;
      } else {
        cz += sz;
        tz += stepZ;
      }
      if (cx < 0 || cz < 0 || cx >= this.n || cz >= this.n) break;
    }
    return best;
  }

  /** True when the straight segment between two points is unobstructed. */
  clear(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1e-4) return true;
    return this.raycast(ax, ay, az, dx / len, dy / len, dz / len, len) >= len - 1e-3;
  }

  /** Moves a vertical cylinder and slides along walls. Boxes no higher than STEP_UP are walked onto. */
  move(m: Mover, dx: number, dz: number, radius: number, height: number): void {
    const lim = this.half - radius - 0.5;
    m.x = Math.min(lim, Math.max(-lim, m.x + dx));
    m.z = Math.min(lim, Math.max(-lim, m.z + dz));
    const d = this.data;
    for (let iter = 0; iter < 3; iter++) {
      let pushed = false;
      const ix0 = this.cellOf(m.x - radius);
      const ix1 = this.cellOf(m.x + radius);
      const iz0 = this.cellOf(m.z - radius);
      const iz1 = this.cellOf(m.z + radius);
      for (let iz = iz0; iz <= iz1; iz++)
        for (let ix = ix0; ix <= ix1; ix++) {
          const c = iz * this.n + ix;
          const end = this.start[c + 1]!;
          for (let k = this.start[c]!; k < end; k++) {
            const o = this.items[k]! * 6;
            if (this.gone[this.items[k]!]) continue;
            if (d[o + 4]! <= m.y + STEP_UP || d[o + 1]! >= m.y + height) continue;
            const x0 = d[o]!;
            const z0 = d[o + 2]!;
            const x1 = d[o + 3]!;
            const z1 = d[o + 5]!;
            const px = m.x < x0 ? x0 : m.x > x1 ? x1 : m.x;
            const pz = m.z < z0 ? z0 : m.z > z1 ? z1 : m.z;
            const ex = m.x - px;
            const ez = m.z - pz;
            const e2 = ex * ex + ez * ez;
            if (e2 >= radius * radius) continue;
            if (e2 > 1e-8) {
              const e = Math.sqrt(e2);
              const push = (radius - e) / e;
              m.x += ex * push;
              m.z += ez * push;
            } else {
              const l = m.x - x0;
              const r = x1 - m.x;
              const t = m.z - z0;
              const b = z1 - m.z;
              const min = Math.min(l, r, t, b);
              if (min === l) m.x = x0 - radius;
              else if (min === r) m.x = x1 + radius;
              else if (min === t) m.z = z0 - radius;
              else m.z = z1 + radius;
            }
            pushed = true;
          }
        }
      if (!pushed) break;
    }
  }

  /** Highest walkable surface under a small footprint that can be stepped onto from height y. */
  ground(x: number, y: number, z: number, radius = 0.2): number {
    let g = this.terrain ? this.terrain.at(x, z) : 0;
    const d = this.data;
    const ix0 = this.cellOf(x - radius);
    const ix1 = this.cellOf(x + radius);
    const iz0 = this.cellOf(z - radius);
    const iz1 = this.cellOf(z + radius);
    for (let iz = iz0; iz <= iz1; iz++)
      for (let ix = ix0; ix <= ix1; ix++) {
        const c = iz * this.n + ix;
        const end = this.start[c + 1]!;
        for (let k = this.start[c]!; k < end; k++) {
          const o = this.items[k]! * 6;
          const top = d[o + 4]!;
          if (this.gone[this.items[k]!]) continue;
          if (top <= g || top > y + STEP_UP) continue;
          if (x + radius > d[o]! && x - radius < d[o + 3]! && z + radius > d[o + 2]! && z - radius < d[o + 5]!) g = top;
        }
      }
    return g;
  }

  /** True when a vertical cylinder standing at y overlaps any solid. */
  blocked(x: number, y: number, z: number, radius: number, height: number): boolean {
    const d = this.data;
    const c0 = this.cellOf(x - radius);
    const c1 = this.cellOf(x + radius);
    const r0 = this.cellOf(z - radius);
    const r1 = this.cellOf(z + radius);
    for (let iz = r0; iz <= r1; iz++)
      for (let ix = c0; ix <= c1; ix++) {
        const c = iz * this.n + ix;
        const end = this.start[c + 1]!;
        for (let k = this.start[c]!; k < end; k++) {
          const o = this.items[k]! * 6;
          if (this.gone[this.items[k]!]) continue;
          if (d[o + 4]! <= y + STEP_UP || d[o + 1]! >= y + height) continue;
          if (x + radius > d[o]! && x - radius < d[o + 3]! && z + radius > d[o + 2]! && z - radius < d[o + 5]!) return true;
        }
      }
    return false;
  }

  /** True when any solid lies above the point (roofs hide units from aerial observation). */
  covered(x: number, y: number, z: number): boolean {
    return this.raycast(x, y, z, 0, 1, 0, 60) < 60;
  }
}
