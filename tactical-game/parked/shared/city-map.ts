import type { Box } from './collision.ts';
import { CollisionWorld } from './collision.ts';
import { Rng } from './math.ts';
import { NavGrid } from './nav.ts';

// The generator uses only + - * / sqrt and integer maths. Trigonometric functions may differ in the last
// bits between JavaScript engines, and the server and every client must build exactly the same level.

export const HALF = 100;
export const FLOOR_H = 3.1;
export const TUNNEL_CELL = 1.25;
export const TUNNEL_H = 2.3;
export const STEP_RISE = 0.31;
export const STEP_RUN = 0.32;
export const STAIR_W = 1.15;
export const PARAPET = 0.85;

export type PropKind =
  | 'car' | 'wreck' | 'van' | 'barrier' | 'sandbags' | 'dumpster' | 'crate' | 'rubble' | 'tree' | 'palm'
  | 'pole' | 'stall' | 'apc' | 'tank' | 'headhouse' | 'ac' | 'launcher' | 'barrel' | 'tires'
  | 'hesco' | 'jeep' | 'sofa' | 'shelf' | 'table' | 'bed' | 'generator' | 'utility';

/** Collision size [x, height, z] of each prop before the optional quarter turn. */
export const PROP_SIZE: Readonly<Record<PropKind, readonly [number, number, number]>> = {
  car: [1.8, 1.35, 4.3], wreck: [1.8, 1.25, 4.3], van: [2, 2.1, 4.5], barrier: [1.75, 0.95, 0.7], sandbags: [3, 1.05, 0.75],
  dumpster: [1.9, 1.25, 1.1], crate: [1.1, 1.1, 1.1], rubble: [3.2, 0.85, 2.6], tree: [0.4, 3, 0.4], palm: [0.36, 5, 0.36],
  pole: [0.28, 8, 0.28], stall: [2.6, 1, 1.4], apc: [2.9, 2.4, 6.4], tank: [1.1, 1.35, 1.1], headhouse: [2.4, 2.4, 2.9],
  ac: [0.95, 0.8, 0.7], launcher: [2, 1.3, 3.2], barrel: [0.6, 0.9, 0.6], tires: [1.2, 0.7, 1.2],
  hesco: [1.2, 1.4, 1.2], jeep: [1.9, 2, 4.2], sofa: [1.8, 0.7, 0.85], shelf: [1.1, 2.1, 0.5], table: [1.2, 0.8, 0.75], bed: [0.95, 0.6, 2],
  generator: [0.65, 0.65, 0.9], utility: [0.95, 1.15, 0.5],
};

export interface Prop {
  k: PropKind;
  x: number;
  y: number;
  z: number;
  /** 1 = turned by 90 degrees. */
  r: 0 | 1;
  /** Visual variation in [0, 1). */
  v: number;
}
export interface Stairs {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  axis: 'x' | 'z';
  dir: 1 | -1;
  steps: number;
}
export interface Building {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  floors: number;
  h: number;
  /** `open` = the ground floor can be entered, the floors above are solid. */
  kind: 'block' | 'open' | 'shell' | 'clinic';
  seed: number;
  stairs: Stairs | null;
  /** Ground floor walls of enterable buildings. */
  walls: Box[];
  openings: Opening[];
  /** Floor slab and front wall of each balcony, two boxes per balcony. */
  balconies: Box[];
}
/** Door or window in a ground floor wall: the box fills the hole. */
export interface Opening extends Box {
  door: boolean;
  /** Direction the wall faces, 0 for inner walls. */
  nx: -1 | 0 | 1;
  nz: -1 | 0 | 1;
}
export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}
export interface Shaft {
  id: number;
  x: number;
  z: number;
}
export interface Post {
  x: number;
  y: number;
  z: number;
  yaw: number;
}
export interface GameMap {
  seed: number;
  half: number;
  buildings: Building[];
  /** Yard and perimeter walls. */
  yardWalls: Box[];
  props: Prop[];
  streets: Rect[];
  shafts: Shaft[];
  /** Open tunnel cells, row-major on a TUNNEL_CELL grid covering the level. */
  tunnelOpen: Uint8Array;
  tunnelN: number;
  boxes: Box[];
  tunnelBoxes: Box[];
  coll: CollisionWorld;
  tunnelColl: CollisionWorld;
  nav: NavGrid;
  tunnelNav: NavGrid;
  blueSpawns: Post[];
  /** Rooftop positions with a long view, best first. */
  perches: Post[];
  /** Street-level ambush positions, best first. */
  ambushes: Post[];
  junction: { x: number; z: number; r: number };
  launcher: { x: number; z: number };
  /** No-fire area around the clinic. */
  nfa: { x: number; z: number; r: number };
}

const V_STREETS: readonly (readonly [number, number])[] = [[-67, 7], [-33, 5], [0, 10], [33, 5], [67, 7]];
const H_STREETS: readonly (readonly [number, number])[] = [[56, 8], [24, 6], [-9, 9], [-43, 5], [-76, 7]];
const COLS: readonly (readonly [number, number])[] = [[-96, -70.5], [-63.5, -35.5], [-30.5, -5], [5, 30.5], [35.5, 63.5], [70.5, 96]];
const ROWS: readonly (readonly [number, number])[] = [[27, 52], [-4.5, 21], [-40.5, -13.5], [-72.5, -45.5], [-96, -79.5]];

const SHAFTS: readonly (readonly [number, number])[] = [[-49, 40], [-18, 8], [49, 8], [18, -27], [-50, -59], [43, -51]];
/** Tunnel corridor centre lines, axis aligned. */
export const CORRIDORS: readonly (readonly [number, number, number, number])[] = [
  [-49, 40, -49, 8], [-49, 8, -18, 8], [-18, 8, 49, 8], [-18, 8, -18, -27], [-18, -27, 18, -27], [18, 8, 18, -27],
  [18, -27, 18, -51], [18, -51, 49, -51], [49, 8, 49, -51], [-18, -27, -18, -59], [-18, -59, -50, -59],
];
const ROOMS: readonly (readonly [number, number, number])[] = [[-18, -27, 3.8], [18, 8, 3.2], [18, -51, 3.2], [-18, 8, 2.6], [49, -20, 2.6]];

const overlaps = (a: Rect, b: Rect, pad = 0): boolean =>
  a.x0 < b.x1 + pad && a.x1 > b.x0 - pad && a.z0 < b.z1 + pad && a.z1 > b.z0 - pad;

class Builder {
  readonly rng: Rng;
  readonly buildings: Building[] = [];
  readonly yardWalls: Box[] = [];
  readonly props: Prop[] = [];
  readonly keepOut: Rect[] = [];
  private readonly clutter: number;

  constructor(seed: number, clutter: number) {
    this.rng = new Rng(seed);
    this.clutter = clutter;
    for (const [x, z] of SHAFTS) this.keepOut.push({ x0: x - 2.2, z0: z - 2.2, x1: x + 2.2, z1: z + 2.2 });
    this.keepOut.push({ x0: -5, z0: 76, x1: 5, z1: 93 });
  }

  private footprint(k: PropKind, x: number, z: number, r: 0 | 1): Rect {
    const [w, , d] = PROP_SIZE[k];
    const hx = (r ? d : w) / 2;
    const hz = (r ? w : d) / 2;
    return { x0: x - hx, z0: z - hz, x1: x + hx, z1: z + hz };
  }

  prop(k: PropKind, x: number, z: number, r: 0 | 1 = 0, opts: { y?: number; force?: boolean; pad?: number } = {}): boolean {
    const v = this.rng.next();
    const keep = opts.force || this.rng.next() < this.clutter;
    if (!keep) return false;
    const y = opts.y ?? 0;
    if (!opts.force && y === 0) {
      const f = this.footprint(k, x, z, r);
      const pad = opts.pad ?? 0.15;
      if (this.buildings.some((b) => overlaps(f, b, pad) || (b.stairs !== null && overlaps(f, b.stairs, 0.6)))) return false;
      if (this.yardWalls.some((w) => overlaps(f, w, pad))) return false;
      if (this.keepOut.some((q) => overlaps(f, q))) return false;
      if (this.props.some((p) => p.y === 0 && overlaps(f, this.footprint(p.k, p.x, p.z, p.r), pad))) return false;
    }
    this.props.push({ k, x, y, z, r, v });
    return true;
  }

  block(x0: number, z0: number, x1: number, z1: number, floors: number, kind: Building['kind'] = 'block'): Building {
    const b: Building = { x0, z0, x1, z1, floors, h: floors * FLOOR_H, kind, seed: this.rng.int(1, 1 << 30), stairs: null, walls: [], openings: [], balconies: [] };
    this.buildings.push(b);
    return b;
  }

  /** Wall with one slot every 3.2 m: a door in one of them, windows in the others. */
  private side(b: Building, along: 'x' | 'z', a0: number, a1: number, c0: number, c1: number, door: boolean, face: -1 | 0 | 1, windows = true): void {
    const H = FLOOR_H;
    const box = (s0: number, s1: number, y0: number, y1: number): Box => (along === 'x' ? { x0: s0, x1: s1, y0, y1, z0: c0, z1: c1 } : { x0: c0, x1: c1, y0, y1, z0: s0, z1: s1 });
    const put = (s0: number, s1: number, y0: number, y1: number): void => {
      if (s1 - s0 >= 0.05) b.walls.push(box(s0, s1, y0, y1));
    };
    const len = a1 - a0;
    const slots = Math.max(1, Math.floor(len / 3.2));
    const step = len / slots;
    const doorSlot = door ? this.rng.int(0, slots - 1) : -1;
    for (let i = 0; i < slots; i++) {
      const s0 = a0 + i * step;
      const s1 = s0 + step;
      if (i !== doorSlot && !windows) {
        put(s0, s1, 0, H);
        continue;
      }
      const mid = (s0 + s1) / 2;
      const isDoor = i === doorSlot;
      const w = isDoor ? 1.7 : 1.25;
      put(s0, mid - w / 2, 0, H);
      put(mid + w / 2, s1, 0, H);
      const y0 = isDoor ? 0 : 1;
      const y1 = isDoor ? 2.25 : 2.15;
      if (y0) put(mid - w / 2, mid + w / 2, 0, y0);
      put(mid - w / 2, mid + w / 2, y1, H);
      b.openings.push({ ...box(mid - w / 2, mid + w / 2, y0, y1), door: isDoor, nx: along === 'z' ? face : 0, nz: along === 'x' ? face : 0 });
    }
  }

  private outerWalls(b: Building, doors: string): void {
    const T = 0.3;
    const { x0, z0, x1, z1 } = b;
    this.side(b, 'x', x0, x1, z0, z0 + T, doors.includes('n'), -1);
    this.side(b, 'x', x0, x1, z1 - T, z1, doors.includes('s'), 1);
    this.side(b, 'z', z0 + T, z1 - T, x0, x0 + T, doors.includes('w'), -1);
    this.side(b, 'z', z0 + T, z1 - T, x1 - T, x1, doors.includes('e'), 1);
  }

  /** Enterable single storey ruin: four walls with doors and windows and a partial roof slab. */
  shell(x0: number, z0: number, x1: number, z1: number, doors: string): Building {
    const b = this.block(x0, z0, x1, z1, 1, 'shell');
    this.outerWalls(b, doors);
    // Two thirds of the roof slab survive.
    const cut = z0 + (z1 - z0) * 0.66;
    b.walls.push({ x0, x1, y0: FLOOR_H, y1: FLOOR_H + 0.25, z0, z1: cut });
    return b;
  }

  /** Turns the ground floor of an ordinary house into rooms with furniture. */
  open(b: Building): void {
    b.kind = 'open';
    const { rng } = this;
    const { x0, z0, x1, z1 } = b;
    const w = x1 - x0;
    const d = z1 - z0;
    // Doors on two opposite sides keep the house a route and never a dead end.
    this.outerWalls(b, rng.chance(0.5) ? 'ns' : 'we');
    const T = 0.18;
    if (w >= d) this.side(b, 'z', z0 + 0.3, z1 - 0.3, (x0 + x1) / 2 - T / 2, (x0 + x1) / 2 + T / 2, true, 0, false);
    else this.side(b, 'x', x0 + 0.3, x1 - 0.3, (z0 + z1) / 2 - T / 2, (z0 + z1) / 2 + T / 2, true, 0, false);
    // Furniture stands in the room corners, away from the doors in the middle of the wall slots.
    const put = (k: PropKind, x: number, z: number, r: 0 | 1): void => {
      const f = this.footprint(k, x, z, r);
      if (b.openings.some((o) => o.door && overlaps(f, o, 1.1)) || b.walls.some((q) => overlaps(f, q, 0.02))) return;
      this.props.push({ k, x, y: 0, z, r, v: rng.next() });
    };
    for (const [sx, sz] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      const cx = sx ? x1 : x0;
      const cz = sz ? z1 : z0;
      const ix = sx ? -1 : 1;
      const iz = sz ? -1 : 1;
      const k = rng.pick(['sofa', 'shelf', 'bed', 'table', 'crate', 'shelf'] as const);
      const [pw, , pd] = PROP_SIZE[k];
      put(k, cx + ix * (0.4 + pw / 2), cz + iz * (0.4 + pd / 2), 0);
    }
  }

  /** Splits a city block into building lots separated by alleys. */
  fill(x0: number, z0: number, x1: number, z1: number, depth = 0): void {
    const w = x1 - x0;
    const d = z1 - z0;
    const { rng } = this;
    const splitX = w >= d;
    const len = splitX ? w : d;
    if (depth < 2 && len > 19 && (depth === 0 || rng.chance(0.8))) {
      const gap = rng.range(2.7, 3.6);
      const c = len * rng.range(0.44, 0.56);
      if (splitX) {
        this.fill(x0, z0, x0 + c - gap / 2, z1, depth + 1);
        this.fill(x0 + c + gap / 2, z0, x1, z1, depth + 1);
      } else {
        this.fill(x0, z0, x1, z0 + c - gap / 2, depth + 1);
        this.fill(x0, z0 + c + gap / 2, x1, z1, depth + 1);
      }
      return;
    }
    const i = (): number => rng.range(0, 0.9);
    const lot = { x0: x0 + i(), z0: z0 + i(), x1: x1 - i(), z1: z1 - i() };
    if (this.keepOut.some((q) => overlaps(q, lot, 0.8))) {
      this.yard(lot);
      return;
    }
    const roll = rng.next();
    if (roll < 0.09) this.yard(lot);
    else if (roll < 0.17) this.collapsed(lot);
    else this.block(lot.x0, lot.z0, lot.x1, lot.z1, roll < 0.27 ? 1 : roll < 0.58 ? 2 : roll < 0.88 ? 3 : 4);
  }

  /** Open lot with low walls, a parked vehicle and vegetation. */
  yard(r: Rect): void {
    const { rng } = this;
    const T = 0.28;
    const wall = (x0: number, z0: number, x1: number, z1: number): void => {
      this.yardWalls.push({ x0, z0, x1, z1, y0: 0, y1: rng.chance(0.6) ? 1.15 : 2.1 });
    };
    const gx = (r.x0 + r.x1) / 2;
    const gz = (r.z0 + r.z1) / 2;
    const g = 1.5;
    wall(r.x0, r.z0, gx - g, r.z0 + T);
    wall(gx + g, r.z0, r.x1, r.z0 + T);
    wall(r.x0, r.z1 - T, gx - g, r.z1);
    wall(gx + g, r.z1 - T, r.x1, r.z1);
    if (rng.chance(0.55)) wall(r.x0, r.z0 + T, r.x0 + T, gz - g);
    if (rng.chance(0.55)) wall(r.x1 - T, gz + g, r.x1, r.z1 - T);
    this.prop(rng.pick(['tree', 'palm', 'tree'] as const), r.x0 + 2, r.z1 - 2);
    this.prop('palm', r.x1 - 1.8, r.z0 + 1.9);
    this.prop(rng.pick(['car', 'wreck', 'van'] as const), r.x1 - 3, gz + 2, 0);
    this.prop('crate', r.x0 + 1.4, r.z0 + 1.6);
    this.prop('barrel', r.x0 + 2.4, r.z0 + 1.2);
  }

  collapsed(r: Rect): void {
    const { rng } = this;
    for (let i = 0; i < 9; i++) this.prop('rubble', rng.range(r.x0 + 1.7, r.x1 - 1.7), rng.range(r.z0 + 1.5, r.z1 - 1.5), rng.chance(0.5) ? 1 : 0, { pad: -0.5 });
    const T = 0.3;
    this.yardWalls.push({ x0: r.x0, z0: r.z0, x1: r.x0 + (r.x1 - r.x0) * 0.6, z1: r.z0 + T, y0: 0, y1: 2.4 });
    this.yardWalls.push({ x0: r.x0, z0: r.z0 + T, x1: r.x0 + T, z1: r.z0 + (r.z1 - r.z0) * 0.45, y0: 0, y1: 1.7 });
  }

  /** Balconies on the upper floors, only where nothing stands within 2.2 m of the facade. */
  balconies(b: Building): void {
    const { rng } = this;
    const D = 1.15;
    for (const [nx, nz] of [[0, 1], [0, -1], [1, 0], [-1, 0]] as const) {
      const a0 = nx ? b.z0 : b.x0;
      const a1 = nx ? b.z1 : b.x1;
      const bays = Math.max(1, Math.floor((a1 - a0 - 0.6) / 3));
      const gap = (a1 - a0) / bays;
      const c = nx ? (nx > 0 ? b.x1 : b.x0) : nz > 0 ? b.z1 : b.z0;
      const free: Rect = nx ? { x0: Math.min(c, c + nx * 2.2), x1: Math.max(c, c + nx * 2.2), z0: a0, z1: a1 } : { x0: a0, x1: a1, z0: Math.min(c, c + nz * 2.2), z1: Math.max(c, c + nz * 2.2) };
      if (this.buildings.some((o) => o !== b && overlaps(free, o)) || (b.stairs && overlaps(free, b.stairs))) continue;
      const bay = rng.int(0, bays - 1);
      const wide = bays > 2 && rng.chance(0.4) ? 2 : 1;
      for (let k = 1; k < b.floors; k++) {
        if (!rng.chance(0.62)) continue;
        const m0 = a0 + bay * gap + 0.35;
        const m1 = Math.min(a1 - 0.35, m0 + gap * wide - 0.7);
        const y = k * FLOOR_H;
        const o = c + (nx + nz) * D;
        const part = (p0: number, p1: number, y0: number, y1: number): Box =>
          nx ? { x0: Math.min(p0, p1), x1: Math.max(p0, p1), z0: m0, z1: m1, y0, y1 } : { z0: Math.min(p0, p1), z1: Math.max(p0, p1), x0: m0, x1: m1, y0, y1 };
        b.balconies.push(part(c, o, y - 0.16, y), part(o - (nx + nz) * 0.12, o, y, y + 0.95));
      }
    }
  }

  /** Adds an exterior staircase when one side has room for it. */
  stairs(b: Building): boolean {
    const steps = Math.ceil(b.h / STEP_RISE);
    const run = steps * STEP_RUN;
    const cand: Stairs[] = [];
    const wx = b.x1 - b.x0;
    const wz = b.z1 - b.z0;
    if (wz >= run + 1.6) {
      const z = b.z0 + (wz - run) / 2;
      cand.push({ x0: b.x0 - STAIR_W, x1: b.x0, z0: z, z1: z + run, axis: 'z', dir: 1, steps });
      cand.push({ x0: b.x1, x1: b.x1 + STAIR_W, z0: z, z1: z + run, axis: 'z', dir: -1, steps });
    }
    if (wx >= run + 1.6) {
      const x = b.x0 + (wx - run) / 2;
      cand.push({ z0: b.z0 - STAIR_W, z1: b.z0, x0: x, x1: x + run, axis: 'x', dir: 1, steps });
      cand.push({ z0: b.z1, z1: b.z1 + STAIR_W, x0: x, x1: x + run, axis: 'x', dir: -1, steps });
    }
    const first = this.rng.int(0, 3);
    for (let i = 0; i < cand.length; i++) {
      const s = cand[(i + first) % cand.length]!;
      const free = { x0: s.x0 - 1.1, z0: s.z0 - 1.1, x1: s.x1 + 1.1, z1: s.z1 + 1.1 };
      if (this.buildings.some((o) => o !== b && (overlaps(free, o) || (o.stairs !== null && overlaps(free, o.stairs))))) continue;
      if (this.keepOut.some((q) => overlaps(free, q)) || this.yardWalls.some((w) => overlaps(free, w))) continue;
      b.stairs = s;
      return true;
    }
    return false;
  }
}

/** Solids of one staircase: each step is filled down to the ground. */
function stairBoxes(s: Stairs): Box[] {
  const out: Box[] = [];
  for (let i = 0; i < s.steps; i++) {
    const k = s.dir === 1 ? i : s.steps - 1 - i;
    const y1 = (i + 1) * STEP_RISE;
    if (s.axis === 'z') out.push({ x0: s.x0, x1: s.x1, z0: s.z0 + k * STEP_RUN, z1: s.z0 + (k + 1) * STEP_RUN, y0: 0, y1 });
    else out.push({ z0: s.z0, z1: s.z1, x0: s.x0 + k * STEP_RUN, x1: s.x0 + (k + 1) * STEP_RUN, y0: 0, y1 });
  }
  return out;
}

/** Roof edge walls, open for 1.7 m where the staircase arrives. */
export function parapetBoxes(b: Building): Box[] {
  const T = 0.25;
  const y0 = b.h;
  const y1 = b.h + PARAPET;
  const s = b.stairs;
  const out: Box[] = [];
  const top = s ? (s.dir === 1 ? (s.axis === 'z' ? s.z1 : s.x1) : s.axis === 'z' ? s.z0 : s.x0) : 0;
  const g0 = s ? (s.dir === 1 ? top - 1.7 : top) : 0;
  const g1 = g0 + 1.7;
  const seg = (axis: 'x' | 'z', a0: number, a1: number, c0: number, c1: number, open: boolean): void => {
    const put = (p: number, q: number): void => {
      if (q - p > 0.05) out.push(axis === 'x' ? { x0: p, x1: q, z0: c0, z1: c1, y0, y1 } : { z0: p, z1: q, x0: c0, x1: c1, y0, y1 });
    };
    if (open) {
      put(a0, g0);
      put(g1, a1);
    } else put(a0, a1);
  };
  seg('z', b.z0, b.z1, b.x0, b.x0 + T, s?.axis === 'z' && s.dir === 1);
  seg('z', b.z0, b.z1, b.x1 - T, b.x1, s?.axis === 'z' && s.dir === -1);
  seg('x', b.x0, b.x1, b.z0, b.z0 + T, s?.axis === 'x' && s.dir === 1);
  seg('x', b.x0, b.x1, b.z1 - T, b.z1, s?.axis === 'x' && s.dir === -1);
  return out;
}

function propBox(p: Prop): Box {
  const [w, h, d] = PROP_SIZE[p.k];
  const hx = (p.r ? d : w) / 2;
  const hz = (p.r ? w : d) / 2;
  return { x0: p.x - hx, x1: p.x + hx, y0: p.y, y1: p.y + h, z0: p.z - hz, z1: p.z + hz };
}

function carveTunnels(): { open: Uint8Array; n: number; boxes: Box[] } {
  const n = (HALF * 2) / TUNNEL_CELL;
  const open = new Uint8Array(n * n);
  const carve = (x0: number, z0: number, x1: number, z1: number): void => {
    for (let iz = 0; iz < n; iz++)
      for (let ix = 0; ix < n; ix++) {
        const cx = (ix + 0.5) * TUNNEL_CELL - HALF;
        const cz = (iz + 0.5) * TUNNEL_CELL - HALF;
        if (cx > x0 && cx < x1 && cz > z0 && cz < z1) open[iz * n + ix] = 1;
      }
  };
  const w = TUNNEL_CELL;
  for (const [ax, az, bx, bz] of CORRIDORS) carve(Math.min(ax, bx) - w, Math.min(az, bz) - w, Math.max(ax, bx) + w, Math.max(az, bz) + w);
  for (const [x, z, r] of ROOMS) carve(x - r, z - r, x + r, z + r);
  // Every closed cell touching an open one becomes wall, merged into horizontal runs.
  const boxes: Box[] = [];
  const isWall = (ix: number, iz: number): boolean => {
    if (open[iz * n + ix]) return false;
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const x = ix + dx;
        const z = iz + dz;
        if (x >= 0 && z >= 0 && x < n && z < n && open[z * n + x]) return true;
      }
    return false;
  };
  for (let iz = 0; iz < n; iz++)
    for (let ix = 0; ix < n; ix++) {
      if (!isWall(ix, iz)) continue;
      let e = ix;
      while (e + 1 < n && isWall(e + 1, iz)) e++;
      boxes.push({ x0: ix * TUNNEL_CELL - HALF, x1: (e + 1) * TUNNEL_CELL - HALF, y0: 0, y1: TUNNEL_H, z0: iz * TUNNEL_CELL - HALF, z1: (iz + 1) * TUNNEL_CELL - HALF });
      ix = e;
    }
  boxes.push({ x0: -HALF, z0: -HALF, x1: HALF, z1: HALF, y0: TUNNEL_H, y1: TUNNEL_H + 1 });
  return { open, n, boxes };
}

function build(seed: number, clutter: number): GameMap {
  const b = new Builder(seed, clutter);
  const { rng } = b;
  const launcher = { x: 50, z: -60 };
  const nfa = { x: -49.5, z: -27, r: 19 };

  // Named blocks first.
  const clinic = b.block(-58, -34, -41, -20, 2, 'clinic');
  b.yardWalls.push({ x0: -63, z0: -14.4, x1: -52, z1: -14.1, y0: 0, y1: 1.15 }, { x0: -47, z0: -14.4, x1: -36, z1: -14.1, y0: 0, y1: 1.15 });
  b.shell(-24, 1, -11.5, 14.5, 'nse');
  b.shell(-29.5, -3.5, -26.5 + 0.5, 9, 'n');
  b.shell(11, -33.5, 25, -20.5, 'nsw');
  b.shell(38.5, -70, 46.5, -63, 'e');
  // Launch compound perimeter with gates on the south and west.
  const pw = (x0: number, z0: number, x1: number, z1: number): void => void b.yardWalls.push({ x0, z0, x1, z1, y0: 0, y1: 2.2 });
  pw(36, -46.6, 46, -46.3);
  pw(50, -46.6, 63, -46.3);
  pw(36, -72, 63, -71.7);
  pw(62.7, -71.7, 63, -46.6);
  pw(36, -71.7, 36.3, -61);
  pw(36, -56.5, 36.3, -46.6);
  b.prop('launcher', launcher.x, launcher.z, 0, { force: true });
  b.keepOut.push({ x0: launcher.x - 3, z0: launcher.z - 3.4, x1: launcher.x + 3, z1: launcher.z + 3.4 });
  for (const [x, z, r] of [[54.5, -56, 0], [45.5, -57, 1], [57, -64, 1]] as const) b.prop('sandbags', x, z, r, { force: true });
  for (const [x, z] of [[57, -50], [58.3, -50], [57.6, -51.3], [39, -59], [60.5, -68]] as const) b.prop('crate', x, z, 0, { force: true });
  b.prop('van', 59.5, -58, 0, { force: true });

  // Ordinary blocks.
  ROWS.forEach(([z0, z1], r) =>
    COLS.forEach(([x0, x1], c) => {
      if (r === 2 && c === 1) return; // clinic
      if (r === 3 && c === 4) return; // launch compound
      if (r === 1 && c === 2) return; // ruins
      if (r === 1 && c === 3) {
        // Market square: stalls give low cover, one building closes the east side.
        for (let iz = 0; iz < 4; iz++) for (let ix = 0; ix < 3; ix++) if (!(ix === 1 && iz === 1)) b.prop('stall', 8.6 + ix * 5.1, -1.2 + iz * 5.6, 0);
        b.block(23.2, -4, 30.2, 8.2, 2);
        b.block(22.6, 11.6, 30.2, 20.4, 3);
        return;
      }
      if (r === 2 && c === 3) {
        b.block(5.6, -18, 16.4, -14, 1);
        b.block(6, -40, 17, -36.5, 1);
        b.block(20.2, -40, 30, -36.8, 2);
        return;
      }
      b.fill(x0, z0, x1, z1);
    }),
  );

  // Exterior stairs on a third of the mid-rise buildings.
  let withStairs = 0;
  for (const bl of b.buildings) if (bl.kind === 'block' && bl.floors >= 2 && bl.floors <= 3 && withStairs < 16 && rng.chance(0.55) && b.stairs(bl)) withStairs++;
  b.stairs(clinic);

  // Every third ordinary house gets an enterable ground floor, and most facades get balconies.
  for (const bl of b.buildings) {
    if (bl.kind !== 'block') continue;
    const w = bl.x1 - bl.x0;
    const d = bl.z1 - bl.z0;
    if (!bl.stairs && Math.min(w, d) > 7.5 && Math.max(w, d) < 20 && rng.chance(0.42)) b.open(bl);
    if (bl.floors >= 2) b.balconies(bl);
  }

  // Roof clutter.
  for (const bl of b.buildings) {
    if (bl.kind === 'shell' || bl.x1 - bl.x0 < 7 || bl.z1 - bl.z0 < 7) continue;
    const cx = (bl.x0 + bl.x1) / 2;
    const cz = (bl.z0 + bl.z1) / 2;
    b.prop('headhouse', cx + rng.range(-0.8, 0.8), cz + rng.range(-0.8, 0.8), 0, { y: bl.h, force: true });
    for (let i = 0, k = rng.int(1, 3); i < k; i++) b.prop('tank', bl.x0 + 1.6 + i * 1.5, bl.z0 + 1.8, 0, { y: bl.h, force: true });
    if (rng.chance(0.7)) b.prop('ac', bl.x1 - 1.7, bl.z0 + 2.2, 0, { y: bl.h, force: true });
  }

  // Streets: parked vehicles, barriers, rubble, poles.
  for (let z = 48; z > -72; z -= rng.range(6.5, 11)) {
    const side = rng.chance(0.5) ? 1 : -1;
    b.prop(rng.pick(['car', 'wreck', 'car', 'van'] as const), side * 3.7, z);
    if (rng.chance(0.4)) b.prop('barrier', -side * rng.range(1.6, 3.2), z - 3, 0);
  }
  for (const [c, w] of V_STREETS) {
    if (c === 0) continue;
    for (let z = 50; z > -90; z -= rng.range(11, 20)) {
      if (w > 6) b.prop(rng.pick(['car', 'wreck', 'dumpster', 'utility', 'van'] as const), c + (rng.chance(0.5) ? 1 : -1) * (w / 2 - 1.1), z);
      else if (rng.chance(0.45)) b.prop('rubble', c + rng.range(-0.6, 0.6), z, 1, { pad: -0.4 });
    }
  }
  for (const [c, w] of H_STREETS)
    for (let x = -88; x < 88; x += rng.range(9, 17)) {
      const s = (rng.chance(0.5) ? 1 : -1) * (w / 2 - 1.2);
      b.prop(rng.pick(['car', 'wreck', 'dumpster', 'tires', 'barrier'] as const), x, c + s, 1);
    }
  for (const [x, z, r] of [[-7, -5, 0], [7.2, -13, 0], [-3.4, -16, 0], [3.4, -2, 0], [-8, -12.6, 1], [0, 29, 0], [-3, 53, 0], [3.4, 57, 0]] as const) b.prop('sandbags', x, z, r, { force: true });
  for (const [x, z] of [[-1.6, -8], [1.8, -10.6], [-6, 61], [7, 62], [-13, 66], [14, 68], [-24, 70], [26, 72]] as const) b.prop('barrier', x, z, 0, { force: true });
  b.prop('apc', -10, 80, 0, { force: true });
  b.prop('apc', 11, 84, 0, { force: true });
  b.prop('jeep', -5.5, 88, 0, { force: true });
  for (let i = 0; i < 9; i++) if (i < 3 || i > 5) b.prop('hesco', -25 + i * 6.2, 90.5, 0, { force: true });
  for (const [x, z] of [[-16, 84], [-14.6, 84.4], [16.4, 80], [16.6, 81.4], [6.2, 90]] as const) b.prop('crate', x, z, 0, { force: true });
  b.prop('generator', 15.6, 86.5, 0, { force: true });
  // Blast walls hide the staging area from the rooftops to the north. Troops leave around either side.
  for (const [x0, x1, z] of [[-6, 6, 73], [-17, -9.5, 75.5], [9.5, 17, 75.5]] as const) b.yardWalls.push({ x0, x1, z0: z, z1: z + 0.45, y0: 0, y1: 3.4 });
  for (const [cx] of V_STREETS) for (const [cz] of H_STREETS) b.prop('pole', cx + (cx < 0 ? 4.4 : -4.4) * (cx === 0 ? 1.25 : 0.75), cz + 5, 0);
  for (let i = 0; i < 26; i++) b.prop(rng.pick(['tree', 'palm'] as const), rng.range(-90, 90), rng.range(64, 95));
  for (let i = 0; i < 9; i++) b.prop('rubble', rng.range(-80, 80), rng.range(62, 74), 0);

  // Perimeter.
  const P = 98.4;
  b.yardWalls.push(
    { x0: -P, x1: P, z0: -P, z1: -P + 0.5, y0: 0, y1: 3.4 },
    { x0: -P, x1: -P + 0.5, z0: -P, z1: P, y0: 0, y1: 3.4 },
    { x0: P - 0.5, x1: P, z0: -P, z1: P, y0: 0, y1: 3.4 },
    { x0: -P, x1: P, z0: P - 1.5, z1: P, y0: 0, y1: 2.2 },
  );

  const boxes: Box[] = [];
  for (const bl of b.buildings) {
    if (bl.kind === 'shell') {
      boxes.push(...bl.walls);
      continue;
    }
    const open = bl.kind === 'open';
    if (open) boxes.push(...bl.walls);
    // The ceiling slab of an enterable floor is the bottom of the solid part.
    boxes.push({ x0: bl.x0, z0: bl.z0, x1: bl.x1, z1: bl.z1, y0: open ? FLOOR_H - 0.12 : 0, y1: bl.h }, ...parapetBoxes(bl), ...bl.balconies);
    if (bl.stairs) boxes.push(...stairBoxes(bl.stairs));
  }
  boxes.push(...b.yardWalls, ...b.props.map(propBox));
  const coll = new CollisionWorld(boxes, HALF);
  const nav = NavGrid.fromBoxes(boxes, HALF, 1, 0.42);

  const t = carveTunnels();
  const tunnelColl = new CollisionWorld(t.boxes, HALF);
  const tBlocked = new Uint8Array(t.n * t.n);
  for (let i = 0; i < tBlocked.length; i++) tBlocked[i] = t.open[i] ? 0 : 1;
  const tunnelNav = new NavGrid(HALF, TUNNEL_CELL, tBlocked, new Uint8Array(t.n * t.n));

  // Watch points along the two main axes, used to rate rooftops and ambush positions.
  const watch: [number, number][] = [];
  for (let z = 72; z > -60; z -= 9) watch.push([0, z]);
  for (let x = -60; x <= 60; x += 12) watch.push([x, -9]);
  const rate = (x: number, y: number, z: number): { n: number; dx: number; dz: number } => {
    let n = 0;
    let dx = 0;
    let dz = 0;
    for (const [wx, wz] of watch) {
      if (!coll.clear(x, y, z, wx, 1.2, wz)) continue;
      n++;
      dx += wx - x;
      dz += wz - z;
    }
    return { n, dx, dz };
  };
  /** Quarter-turn facing without trigonometry: 0 north, 1 west, 2 south, 3 east (multiples of PI/2). */
  const facing = (dx: number, dz: number): number => (Math.abs(dx) > Math.abs(dz) ? (dx < 0 ? 1 : 3) : dz < 0 ? 0 : 2) * (Math.PI / 2);
  const spread = (list: { p: Post; n: number }[], gap: number, max: number): Post[] => {
    list.sort((a, c) => c.n - a.n || a.p.x - c.p.x || a.p.z - c.p.z);
    const out: Post[] = [];
    for (const { p } of list) {
      if (out.length >= max) break;
      if (out.every((o) => (o.x - p.x) * (o.x - p.x) + (o.z - p.z) * (o.z - p.z) >= gap * gap)) out.push(p);
    }
    return out;
  };
  const blueSpawns: Post[] = [];
  for (let i = 0; i < 8; i++) blueSpawns.push({ x: i % 2 ? 2 : -2, y: 0, z: 77 + Math.floor(i / 2) * 2.6, yaw: 0 });
  /** Nobody may start with a view into the staging area. */
  const fair = (x: number, y: number, z: number): boolean => blueSpawns.every((q) => !coll.clear(x, y, z, q.x, 1.3, q.z));

  const roofs: { p: Post; n: number }[] = [];
  for (const bl of b.buildings) {
    if ((bl.kind !== 'block' && bl.kind !== 'open') || bl.floors < 2 || bl.z0 > 26 || bl.x1 - bl.x0 < 5 || bl.z1 - bl.z0 < 5) continue;
    const mx = (bl.x0 + bl.x1) / 2;
    const mz = (bl.z0 + bl.z1) / 2;
    for (const [x, z] of [[mx, bl.z1 - 0.85], [bl.x0 + 0.85, mz], [bl.x1 - 0.85, mz], [mx, bl.z0 + 0.85]] as const) {
      if (coll.blocked(x, bl.h, z, 0.35, 1.7)) continue;
      const r = rate(x, bl.h + 1.55, z);
      if (r.n >= 3 && fair(x, bl.h + 1.55, z)) roofs.push({ p: { x, y: bl.h, z, yaw: facing(r.dx, r.dz) }, n: r.n });
    }
  }
  const spots: { p: Post; n: number }[] = [];
  for (let i = 0; i < nav.n * nav.n; i++) {
    if (nav.comp[i] !== nav.mainComp || !nav.cover[i]) continue;
    const x = nav.px(i);
    const z = nav.pz(i);
    if (z > 30 || z < -48 || Math.abs(x) > 62 || (Math.floor(x) + Math.floor(z)) % 3 !== 0) continue;
    if (Math.abs(x) < 6 || Math.abs(z + 9) < 5.5) continue;
    if ((x - nfa.x) * (x - nfa.x) + (z - nfa.z) * (z - nfa.z) < (nfa.r + 2) * (nfa.r + 2)) continue;
    const r = rate(x, 1.4, z);
    if (r.n >= 3) spots.push({ p: { x, y: 0, z, yaw: facing(r.dx, r.dz) }, n: r.n });
  }

  return {
    seed, half: HALF, buildings: b.buildings, yardWalls: b.yardWalls, props: b.props,
    streets: [
      ...V_STREETS.map(([c, w]) => ({ x0: c - w / 2, x1: c + w / 2, z0: -97, z1: 60 })),
      ...H_STREETS.map(([c, w]) => ({ x0: -97, x1: 97, z0: c - w / 2, z1: c + w / 2 })),
    ],
    shafts: SHAFTS.map(([x, z], id) => ({ id, x, z })),
    tunnelOpen: t.open, tunnelN: t.n, boxes, tunnelBoxes: t.boxes, coll, tunnelColl, nav, tunnelNav, blueSpawns,
    perches: spread(roofs, 20, 8), ambushes: spread(spots, 11, 14),
    junction: { x: 0, z: -9, r: 9 }, launcher, nfa,
  };
}

/** True when every spawn, shaft and objective can be reached on foot. */
export function isConnected(m: GameMap): boolean {
  const ok = (x: number, z: number, r: number): boolean => m.nav.nearest(x, z, r) >= 0;
  return (
    m.blueSpawns.every((s) => m.nav.comp[m.nav.idx(s.x, s.z)] === m.nav.mainComp) &&
    m.shafts.every((s) => ok(s.x, s.z, 1.6) && m.tunnelNav.comp[m.tunnelNav.idx(s.x, s.z)] === m.tunnelNav.mainComp) &&
    ok(m.junction.x, m.junction.z, 2) &&
    ok(m.launcher.x, m.launcher.z, 3) &&
    m.perches.length >= 4 &&
    m.ambushes.length >= 5
  );
}

/** Builds the level for a seed. If clutter ever blocks a route the same seed is retried with less of it. */
export function generateMap(seed: number): GameMap {
  let map = build(seed, 1);
  for (let c = 0.7; c >= 0 && !isConnected(map); c -= 0.35) map = build(seed, c);
  return map;
}
