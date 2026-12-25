import type { Box } from './collision.ts';
import { CollisionWorld } from './collision.ts';
import { CONFIG, CORE_HALF, FLOOR_H, MAP_HALF } from './config.ts';
import { DOOR_H, DOOR_W, Doors } from './doors.ts';
import { Fleet } from './fleet.ts';
import { Rng } from './math.ts';
import { NavGrid } from './nav.ts';
import type { Outskirts } from './outskirts.ts';
import { outskirts, START_CAR } from './outskirts.ts';
import type { Mound } from './terrain.ts';
import { GATES, Terrain } from './terrain.ts';
import type { CarBox, VehicleKind } from './vehicles.ts';
import { BESIDE_DOOR, SHAPES } from './vehicles.ts';

// Only + - * / sqrt and integer maths: the browser must build exactly the village whose light was baked.

export const STEP_RISE = 0.31;
export const STEP_RUN = 0.32;
export const STAIR_W = 1.15;
export const PARAPET = 0.85;

export type PropKind =
  | 'car' | 'wreck' | 'van' | 'barrier' | 'sandbags' | 'dumpster' | 'crate' | 'rubble' | 'tree' | 'palm' | 'pole' | 'stall' | 'tank' | 'headhouse' | 'ac' | 'barrel' | 'tires'
  | 'hesco' | 'sofa' | 'shelf' | 'table' | 'bed' | 'generator' | 'utility' | 'twall' | 'well' | 'tower' | 'boulder';

/** Collision size [x, height, z] in metres before the optional quarter turn. */
export const PROP_SIZE: Readonly<Record<PropKind, readonly [number, number, number]>> = {
  car: [1.8, 1.35, 4.3], wreck: [1.8, 1.25, 4.3], van: [2, 2.1, 4.5], barrier: [1.75, 0.95, 0.7], sandbags: [3, 1.05, 0.75], dumpster: [1.9, 1.25, 1.1], crate: [1.1, 1.1, 1.1],
  rubble: [3.2, 0.85, 2.6], tree: [0.4, 3, 0.4], palm: [0.36, 5, 0.36], pole: [0.28, 8, 0.28], stall: [2.6, 1, 1.4], tank: [1.1, 1.35, 1.1], headhouse: [2.4, 2.4, 2.9],
  ac: [0.95, 0.8, 0.7], barrel: [0.6, 0.9, 0.6], tires: [1.2, 0.7, 1.2], hesco: [1.2, 1.4, 1.2], sofa: [1.8, 0.7, 0.85], shelf: [1.1, 2.1, 0.5], table: [1.2, 0.8, 0.75],
  bed: [0.95, 0.6, 2], generator: [0.65, 0.65, 0.9], utility: [0.95, 1.15, 0.5], twall: [1.5, 3.4, 0.5], well: [1.9, 0.95, 1.9], tower: [2.9, 13.5, 2.9], boulder: [2.4, 1.3, 1.9],
};
const FURNITURE: ReadonlySet<PropKind> = new Set(['sofa', 'shelf', 'table', 'bed']);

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
export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}
export interface Street extends Rect {
  kind: 'asphalt' | 'dirt';
}
export interface Stairs extends Rect {
  axis: 'x' | 'z';
  dir: 1 | -1;
  steps: number;
}
/** `open` walk through, `window` see and shoot through, `locked` steel door and `weak` bricked-up hole can be breached. */
export type OpeningKind = 'open' | 'window' | 'locked' | 'weak';
export interface Opening extends Box {
  kind: OpeningKind;
  door: boolean;
  /** Direction the wall faces, 0 for inner walls. */
  nx: -1 | 0 | 1;
  nz: -1 | 0 | 1;
}
export interface Building extends Rect {
  id: number;
  floors: number;
  h: number;
  /** `open` = the ground floor can be entered, `shell` = ruin, `block` = sealed. */
  kind: 'block' | 'open' | 'shell';
  seed: number;
  stairs: Stairs | null;
  walls: Box[];
  openings: Opening[];
  /** Floor slab and front wall of each balcony. */
  balconies: Box[];
}
export interface Post {
  x: number;
  y: number;
  z: number;
  yaw: number;
}
/** Door or weak wall that a charge can open. */
export interface Breach {
  id: number;
  kind: 'DOOR' | 'WALL';
  box: Box;
  /** Direction from the wall to the outside. */
  nx: number;
  nz: number;
  /** Index of its solid in `boxes`. */
  solid: number;
}
/** What a solid is made of, for impacts, sounds and dust. */
export const MAT = { PLASTER: 0, METAL: 1, WOOD: 2, SAND: 3, STONE: 4, CLOTH: 5, RUBBER: 6, GLASS: 7 } as const;
const PROP_MAT: Partial<Record<PropKind, number>> = {
  car: MAT.METAL, wreck: MAT.METAL, van: MAT.METAL, dumpster: MAT.METAL, ac: MAT.METAL, barrel: MAT.METAL, generator: MAT.METAL, utility: MAT.METAL, tower: MAT.METAL, tank: MAT.METAL,
  crate: MAT.WOOD, tree: MAT.WOOD, palm: MAT.WOOD, pole: MAT.WOOD, stall: MAT.WOOD, shelf: MAT.WOOD, table: MAT.WOOD, sandbags: MAT.SAND, hesco: MAT.SAND, sofa: MAT.CLOTH, bed: MAT.CLOTH, tires: MAT.RUBBER,
};
export interface Vehicle {
  id: number;
  kind: VehicleKind;
  x: number;
  y: number;
  z: number;
  /** Quarter turns to the left. 0 = front to the north. */
  r: 0 | 1 | 2 | 3;
  /** 0-1, picks the colour, the dust and how the front wheels stand. */
  look: number;
  /** Solids in `boxes`: the engine cover on its own, then the rest. */
  engine: number;
  body: number[];
}
/** One sheet of glass in a window of an open house. Bullets go through and break it. */
export interface Pane {
  id: number;
  box: Box;
  nx: number;
  nz: number;
}
export interface Village {
  half: number;
  buildings: Building[];
  yardWalls: Box[];
  props: Prop[];
  streets: Street[];
  square: Rect;
  mounds: Mound[];
  breaches: Breach[];
  boxes: Box[];
  /** The first so many solids are walls, floors and stairs that look exactly like their box. */
  walls: number;
  /** Material of every solid, see MAT. */
  mats: Uint8Array;
  vehicles: Vehicle[];
  panes: Pane[];
  /** Objects in the dunes around the village. Their solids are part of `boxes`. */
  outside: Outskirts;
  terrain: Terrain;
  coll: CollisionWorld;
  /** Paths lead through doors, whoever follows them opens them. */
  nav: NavGrid;
  doors: Doors;
  /** The vehicles once they move. */
  fleet: Fleet;
  /** Rooftops with a long view, street corners with cover and places behind windows, best first. */
  perches: Post[];
  ambushes: Post[];
  windows: Post[];
}

const V = CONFIG.village;
const MAIN = V.mainStreetM / 2;
const CROSS = V.crossStreetM / 2;
const SIDE = V.sideStreetM / 2;
const EDGE = CORE_HALF - 12;
export const SQUARE: Rect = { x0: -20, z0: -15, x1: 20, z1: 16 };

/** Main roads are offset at the square, so nobody can look or shoot through the whole village along one line. */
export const STREETS: readonly Street[] = [
  { x0: GATES.south - MAIN, x1: GATES.south + MAIN, z0: SQUARE.z1, z1: CORE_HALF, kind: 'asphalt' },
  { x0: GATES.north - MAIN, x1: GATES.north + MAIN, z0: -CORE_HALF, z1: SQUARE.z0, kind: 'asphalt' },
  { x0: SQUARE.x1, x1: CORE_HALF, z0: GATES.east - CROSS, z1: GATES.east + CROSS, kind: 'asphalt' },
  { x0: -CORE_HALF, x1: SQUARE.x0, z0: GATES.west - CROSS, z1: GATES.west + CROSS, kind: 'asphalt' },
  { x0: -64 - SIDE, x1: -64 + SIDE, z0: GATES.west + CROSS, z1: EDGE, kind: 'dirt' },
  { x0: -70 - SIDE, x1: -70 + SIDE, z0: -EDGE, z1: GATES.west - CROSS, kind: 'dirt' },
  { x0: 60 - SIDE, x1: 60 + SIDE, z0: GATES.east + CROSS, z1: EDGE, kind: 'dirt' },
  { x0: 70 - SIDE, x1: 70 + SIDE, z0: -EDGE, z1: GATES.east - CROSS, kind: 'dirt' },
  { x0: -EDGE, x1: GATES.south - MAIN, z0: 66 - SIDE, z1: 66 + SIDE, kind: 'dirt' },
  { x0: GATES.south + MAIN, x1: EDGE, z0: 57 - SIDE, z1: 57 + SIDE, kind: 'dirt' },
  { x0: -EDGE, x1: GATES.north - MAIN, z0: -62 - SIDE, z1: -62 + SIDE, kind: 'dirt' },
  { x0: GATES.north + MAIN, x1: EDGE, z0: -70 - SIDE, z1: -70 + SIDE, kind: 'dirt' },
];
/** Building land between the streets. */
const BLOCKS: readonly (readonly [number, number, number, number])[] = [
  [-EDGE, GATES.west + CROSS, -64 - SIDE, 66 - SIDE], [-64 + SIDE, SQUARE.z1, GATES.south - MAIN, 66 - SIDE], [-EDGE, 66 + SIDE, -64 - SIDE, EDGE], [-64 + SIDE, 66 + SIDE, GATES.south - MAIN, EDGE],
  [GATES.south + MAIN, SQUARE.z1, 60 - SIDE, 57 - SIDE], [60 + SIDE, GATES.east + CROSS, EDGE, 57 - SIDE], [GATES.south + MAIN, 57 + SIDE, 60 - SIDE, EDGE], [60 + SIDE, 57 + SIDE, EDGE, EDGE],
  [-EDGE, -62 + SIDE, -70 - SIDE, GATES.west - CROSS], [-70 + SIDE, -62 + SIDE, GATES.north - MAIN, SQUARE.z0], [-EDGE, -EDGE, -70 - SIDE, -62 - SIDE], [-70 + SIDE, -EDGE, GATES.north - MAIN, -62 - SIDE],
  [GATES.north + MAIN, -70 + SIDE, 70 - SIDE, SQUARE.z0], [70 + SIDE, -70 + SIDE, EDGE, GATES.east - CROSS], [GATES.north + MAIN, -EDGE, 70 - SIDE, -70 - SIDE], [70 + SIDE, -EDGE, EDGE, -70 - SIDE],
  // Between the square and the side streets.
  [-70 + SIDE, SQUARE.z0 + 3, SQUARE.x0, GATES.west - CROSS], [SQUARE.x1, GATES.east + CROSS, 60 - SIDE, SQUARE.z1 - 3], [SQUARE.x1, SQUARE.z0 + 3, 70 - SIDE, GATES.east - CROSS],
];

export const overlaps = (a: Rect, b: Rect, pad = 0): boolean => a.x0 < b.x1 + pad && a.x1 > b.x0 - pad && a.z0 < b.z1 + pad && a.z1 > b.z0 - pad;
type Side = 'n' | 's' | 'w' | 'e';
const SIDES: readonly Side[] = ['s', 'n', 'e', 'w'];
const OUT: Readonly<Record<Side, readonly [-1 | 0 | 1, -1 | 0 | 1]>> = { n: [0, -1], s: [0, 1], w: [-1, 0], e: [1, 0] };

class Builder {
  readonly rng: Rng;
  readonly buildings: Building[] = [];
  readonly yardWalls: Box[] = [];
  readonly weakYard: { box: Box; nx: number; nz: number }[] = [];
  readonly props: Prop[] = [];
  readonly keepOut: Rect[] = [];
  private readonly clutter: number;

  constructor(seed: number, clutter: number) {
    this.rng = new Rng(seed);
    this.clutter = clutter;
  }

  private footprint(k: PropKind, x: number, z: number, r: 0 | 1): Rect {
    const [w, , d] = PROP_SIZE[k];
    const hx = (r ? d : w) / 2;
    const hz = (r ? w : d) / 2;
    return { x0: x - hx, z0: z - hz, x1: x + hx, z1: z + hz };
  }

  prop(k: PropKind, x: number, z: number, r: 0 | 1 = 0, opts: { y?: number; force?: boolean; pad?: number; v?: number } = {}): boolean {
    const v = opts.v ?? this.rng.next();
    if (!opts.force && this.rng.next() >= this.clutter) return false;
    const y = opts.y ?? 0;
    if (!opts.force && y === 0) {
      const f = this.footprint(k, x, z, r);
      const pad = opts.pad ?? 0.15;
      if (this.buildings.some((b) => overlaps(f, b, pad) || (b.stairs !== null && overlaps(f, b.stairs, 0.7)))) return false;
      if (this.yardWalls.some((w) => overlaps(f, w, pad)) || this.keepOut.some((q) => overlaps(f, q))) return false;
      if (this.buildings.some((b) => b.openings.some((o) => o.kind !== 'window' && overlaps(f, o, 1.5)))) return false;
      if (this.props.some((p) => p.y === 0 && overlaps(f, this.footprint(p.k, p.x, p.z, p.r), pad))) return false;
    }
    this.props.push({ k, x, y, z, r, v });
    return true;
  }

  block(x0: number, z0: number, x1: number, z1: number, floors: number, kind: Building['kind'] = 'block'): Building {
    const b: Building = { id: this.buildings.length, x0, z0, x1, z1, floors, h: floors * FLOOR_H, kind, seed: this.rng.int(1, 1 << 30), stairs: null, walls: [], openings: [], balconies: [] };
    this.buildings.push(b);
    return b;
  }

  /** One wall made of slots about 3.2 m wide. `plan` names the kind of single slots, the others get windows or stay solid. */
  private side(b: Building, along: 'x' | 'z', a0: number, a1: number, c0: number, c1: number, plan: Map<number, OpeningKind>, face: -1 | 0 | 1, windows: boolean): void {
    const box = (s0: number, s1: number, y0: number, y1: number): Box => (along === 'x' ? { x0: s0, x1: s1, y0, y1, z0: c0, z1: c1 } : { x0: c0, x1: c1, y0, y1, z0: s0, z1: s1 });
    const put = (s0: number, s1: number, y0: number, y1: number): void => {
      if (s1 - s0 >= 0.05) b.walls.push(box(s0, s1, y0, y1));
    };
    const slots = Math.max(1, Math.floor((a1 - a0) / 3.2));
    const step = (a1 - a0) / slots;
    for (let i = 0; i < slots; i++) {
      const s0 = a0 + i * step;
      const s1 = s0 + step;
      const kind = plan.get(i) ?? (windows ? 'window' : null);
      if (!kind) {
        put(s0, s1, 0, FLOOR_H);
        continue;
      }
      const mid = (s0 + s1) / 2;
      const door = kind !== 'window';
      const w = door ? DOOR_W : 1.25;
      put(s0, mid - w / 2, 0, FLOOR_H);
      put(mid + w / 2, s1, 0, FLOOR_H);
      const y0 = door ? 0 : 1;
      const y1 = door ? DOOR_H : 2.15;
      if (y0) put(mid - w / 2, mid + w / 2, 0, y0);
      put(mid - w / 2, mid + w / 2, y1, FLOOR_H);
      b.openings.push({ ...box(mid - w / 2, mid + w / 2, y0, y1), kind, door, nx: along === 'z' ? face : 0, nz: along === 'x' ? face : 0 });
    }
  }

  private outerWalls(b: Building, plan: Readonly<Record<Side, Map<number, OpeningKind>>>): void {
    const T = 0.3;
    const { x0, z0, x1, z1 } = b;
    this.side(b, 'x', x0, x1, z0, z0 + T, plan.n, -1, true);
    this.side(b, 'x', x0, x1, z1 - T, z1, plan.s, 1, true);
    this.side(b, 'z', z0 + T, z1 - T, x0, x0 + T, plan.w, -1, true);
    this.side(b, 'z', z0 + T, z1 - T, x1 - T, x1, plan.e, 1, true);
  }

  /** Slots of one side where a person can walk out: nothing stands within reach of the opening. */
  private exits(b: Building, side: Side, reach: number): number[] {
    const [nx, nz] = OUT[side];
    const a0 = nx ? b.z0 + 0.3 : b.x0;
    const a1 = nx ? b.z1 - 0.3 : b.x1;
    const slots = Math.max(1, Math.floor((a1 - a0) / 3.2));
    const step = (a1 - a0) / slots;
    const out: number[] = [];
    for (let i = 0; i < slots; i++) {
      const m = a0 + (i + 0.5) * step;
      const c = nx ? (nx > 0 ? b.x1 : b.x0) : nz > 0 ? b.z1 : b.z0;
      const f: Rect = nx ? { x0: Math.min(c, c + nx * reach), x1: Math.max(c, c + nx * reach), z0: m - 0.95, z1: m + 0.95 } : { z0: Math.min(c, c + nz * reach), z1: Math.max(c, c + nz * reach), x0: m - 0.95, x1: m + 0.95 };
      if (this.buildings.some((o) => o !== b && (overlaps(f, o) || (o.stairs !== null && overlaps(f, o.stairs)))) || this.yardWalls.some((w) => overlaps(f, w)) || (b.stairs && overlaps(f, b.stairs, 0.2))) continue;
      out.push(i);
    }
    return out;
  }

  private emptyPlan(): Record<Side, Map<number, OpeningKind>> {
    return { n: new Map(), s: new Map(), w: new Map(), e: new Map() };
  }

  /** Enterable single storey ruin: walls with openings and part of the roof slab. */
  shell(x0: number, z0: number, x1: number, z1: number): Building {
    const b = this.block(x0, z0, x1, z1, 1, 'shell');
    const plan = this.emptyPlan();
    let n = 0;
    for (const s of SIDES) {
      const e = this.exits(b, s, 1.6);
      if (e.length && (n < 2 || this.rng.chance(0.4))) {
        plan[s].set(this.rng.pick(e), 'open');
        n++;
      }
    }
    this.outerWalls(b, plan);
    b.walls.push({ x0, x1, y0: FLOOR_H, y1: FLOOR_H + 0.25, z0, z1: z0 + (z1 - z0) * 0.66 });
    return b;
  }

  /** Turns the ground floor of a house into rooms with furniture. Every such house has a way in, some also have a locked door or a weak wall. */
  open(b: Building, style: 'plain' | 'locked' | 'weak'): boolean {
    const { rng } = this;
    const plan = this.emptyPlan();
    const sides = SIDES.map((s) => ({ s, e: this.exits(b, s, 1.7) })).filter((q) => q.e.length);
    if (sides.length < 2) return false;
    const i0 = rng.int(0, sides.length - 1);
    const first = sides[i0]!;
    const rest = sides.filter((_, i) => i !== i0);
    const second = rest[rng.int(0, rest.length - 1)]!;
    plan[first.s].set(rng.pick(first.e), style === 'locked' ? 'locked' : 'open');
    plan[second.s].set(rng.pick(second.e), style === 'weak' ? 'weak' : 'open');
    if (style !== 'plain' && rest.length > 1 && rng.chance(0.6)) {
      const third = rest.find((q) => q !== second)!;
      plan[third.s].set(rng.pick(third.e), 'open');
    }
    b.kind = 'open';
    this.outerWalls(b, plan);
    const { x0, z0, x1, z1 } = b;
    const w = x1 - x0;
    const d = z1 - z0;
    const T = 0.18;
    const inner = new Map<number, OpeningKind>();
    const len = (w >= d ? d : w) - 0.6;
    inner.set(rng.int(0, Math.max(1, Math.floor(len / 3.2)) - 1), 'open');
    if (w >= d) this.side(b, 'z', z0 + 0.3, z1 - 0.3, (x0 + x1) / 2 - T / 2, (x0 + x1) / 2 + T / 2, inner, 0, false);
    else this.side(b, 'x', x0 + 0.3, x1 - 0.3, (z0 + z1) / 2 - T / 2, (z0 + z1) / 2 + T / 2, inner, 0, false);
    const put = (k: PropKind, x: number, z: number): void => {
      const f = this.footprint(k, x, z, 0);
      if (b.openings.some((o) => o.door && overlaps(f, o, 1.15)) || b.walls.some((q) => overlaps(f, q, 0.02))) return;
      this.props.push({ k, x, y: 0, z, r: 0, v: rng.next() });
    };
    for (const [sx, sz] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      const k = rng.pick(['sofa', 'shelf', 'bed', 'table', 'crate', 'shelf'] as const);
      const [pw, , pd] = PROP_SIZE[k];
      put(k, (sx ? x1 : x0) + (sx ? -1 : 1) * (0.4 + pw / 2), (sz ? z1 : z0) + (sz ? -1 : 1) * (0.4 + pd / 2));
    }
    return true;
  }

  /** Splits building land into lots separated by alleys. */
  fill(x0: number, z0: number, x1: number, z1: number, depth = 0): void {
    const w = x1 - x0;
    const d = z1 - z0;
    const { rng } = this;
    const splitX = w >= d;
    const len = splitX ? w : d;
    if (len > 29 || (len > 25 && rng.chance(0.5))) {
      const gap = rng.range(V.alleyMinM, V.alleyMaxM);
      const c = len * rng.range(0.42, 0.58);
      if (splitX) {
        this.fill(x0, z0, x0 + c - gap / 2, z1, depth + 1);
        this.fill(x0 + c + gap / 2, z0, x1, z1, depth + 1);
      } else {
        this.fill(x0, z0, x1, z0 + c - gap / 2, depth + 1);
        this.fill(x0, z0 + c + gap / 2, x1, z1, depth + 1);
      }
      return;
    }
    if (Math.min(w, d) < 6.5) return;
    this.lot({ x0: x0 + rng.range(0, 0.7), z0: z0 + rng.range(0, 0.7), x1: x1 - rng.range(0, 0.7), z1: z1 - rng.range(0, 0.7) });
  }

  private lot(r: Rect): void {
    const { rng } = this;
    const w = r.x1 - r.x0;
    const d = r.z1 - r.z0;
    const cx = (r.x0 + r.x1) / 2;
    const cz = (r.z0 + r.z1) / 2;
    const out = Math.max(Math.abs(cx), Math.abs(cz));
    const roll = rng.next();
    // Towards the edge the village thins out into groves and empty lots.
    if (out > 78 && roll < 0.2) return this.grove(r);
    if (out > 60 && roll < 0.28) return this.collapsed(r);
    if (Math.min(w, d) > 13 && roll > 0.9) return this.ruin(r);
    const floors = (): number => {
      const q = rng.next();
      return out < 48 ? (q < 0.3 ? 1 : q < 0.85 ? 2 : 3) : q < 0.6 ? 1 : 2;
    };
    if (w < 13.5 && d < 13.5) {
      this.block(r.x0, r.z0, r.x1, r.z1, floors());
      return;
    }
    // House in one corner of the lot, the rest is a walled yard.
    const hw = Math.min(w < 13.5 ? w : w - 5.5, rng.range(9, 14));
    const hd = Math.min(d < 13.5 ? d : d - 5.5, rng.range(8.6, 12.5));
    const sx = rng.chance(0.5);
    const sz = rng.chance(0.5);
    const h: Rect = { x0: sx ? r.x1 - hw : r.x0, x1: sx ? r.x1 : r.x0 + hw, z0: sz ? r.z1 - hd : r.z0, z1: sz ? r.z1 : r.z0 + hd };
    this.block(h.x0, h.z0, h.x1, h.z1, floors());
    // A second, smaller house or shed across the yard on large lots.
    const rw = w - hw;
    const rd = d - hd;
    if (rw > 9.5 && d > 12 && rng.chance(0.45)) {
      const ww = Math.min(rw - 4.2, rng.range(5.5, 8.5));
      const dd = rng.range(6, 9);
      this.block(sx ? r.x0 : r.x1 - ww, sz ? r.z0 : r.z1 - dd, sx ? r.x0 + ww : r.x1, sz ? r.z0 + dd : r.z1, 1);
    } else if (rd > 9.5 && w > 12 && rng.chance(0.45)) {
      const dd = Math.min(rd - 4.2, rng.range(5.5, 8.5));
      const ww = rng.range(6, 9);
      this.block(sx ? r.x0 : r.x1 - ww, sz ? r.z0 : r.z1 - dd, sx ? r.x0 + ww : r.x1, sz ? r.z0 + dd : r.z1, 1);
    }
    this.fence(r, rng.chance(0.72) ? 2.1 : rng.chance(0.6) ? 1.1 : 0);
    this.yardThings(r);
  }

  /** Wall around a lot wherever no house closes it, with a gate on two sides. */
  private fence(r: Rect, h: number): void {
    if (!h) return;
    const { rng } = this;
    const T = 0.28;
    const own = this.buildings.filter((b) => overlaps(b, r, -0.1));
    const gates = new Set<number>([rng.int(0, 3)]);
    gates.add((([...gates][0] ?? 0) + rng.int(1, 3)) % 4);
    let weakLeft = h > 2 && rng.chance(0.24) ? 1 : 0;
    const edges: [Side, 'x' | 'z', number, number, number][] = [['n', 'x', r.z0, r.x0, r.x1], ['s', 'x', r.z1 - T, r.x0, r.x1], ['w', 'z', r.x0, r.z0, r.z1], ['e', 'z', r.x1 - T, r.z0, r.z1]];
    edges.forEach(([side, axis, c, a, b], i) => {
      // Free stretches along this edge.
      let runs: [number, number][] = [[a, b]];
      for (const q of own) {
        const touch = side === 'n' ? q.z0 < r.z0 + T : side === 's' ? q.z1 > r.z1 - T : side === 'w' ? q.x0 < r.x0 + T : q.x1 > r.x1 - T;
        if (!touch) continue;
        const [p0, p1] = axis === 'x' ? [q.x0, q.x1] : [q.z0, q.z1];
        runs = runs.flatMap(([u, v]): [number, number][] => (p1 <= u || p0 >= v ? [[u, v]] : [[u, p0], [p1, v]]));
      }
      const put = (u: number, v: number): void => {
        if (v - u > 0.25) this.yardWalls.push(axis === 'x' ? { x0: u, x1: v, z0: c, z1: c + T, y0: 0, y1: h } : { z0: u, z1: v, x0: c, x1: c + T, y0: 0, y1: h });
      };
      for (const [u, v] of runs) {
        if (v - u < 0.6) continue;
        if (gates.has(i) && v - u > 4.4) {
          const g = rng.range(1.7, 3.1);
          const m = rng.range(u + g / 2 + 0.6, v - g / 2 - 0.6);
          put(u, m - g / 2);
          put(m + g / 2, v);
          gates.delete(i);
        } else if (weakLeft && v - u > 5) {
          const m = rng.range(u + 1.6, v - 1.6);
          put(u, m - DOOR_W / 2);
          put(m + DOOR_W / 2, v);
          const [nx, nz] = OUT[side];
          this.weakYard.push({ box: axis === 'x' ? { x0: m - DOOR_W / 2, x1: m + DOOR_W / 2, z0: c, z1: c + T, y0: 0, y1: h } : { z0: m - DOOR_W / 2, z1: m + DOOR_W / 2, x0: c, x1: c + T, y0: 0, y1: h }, nx, nz });
          weakLeft = 0;
        } else put(u, v);
      }
    });
  }

  private yardThings(r: Rect): void {
    const { rng } = this;
    const spot = (m: number): [number, number] => [rng.range(r.x0 + m, r.x1 - m), rng.range(r.z0 + m, r.z1 - m)];
    for (let i = 0, n = rng.int(1, 3); i < n; i++) {
      const [x, z] = spot(1.6);
      this.prop(rng.pick(['tree', 'palm', 'tree'] as const), x, z, 0, { pad: 0.9 });
    }
    if (rng.chance(0.35)) {
      const [x, z] = spot(2.6);
      this.prop(rng.pick(['car', 'wreck', 'van', 'car'] as const), x, z, rng.chance(0.5) ? 1 : 0, { pad: 0.3 });
    }
    for (const k of ['crate', 'barrel', 'tank', 'tires', 'generator', 'barrel'] as const)
      if (rng.chance(0.3)) {
        const [x, z] = spot(1);
        this.prop(k, x, z, 0, { pad: 0.2 });
      }
  }

  /** Orchard with a low wall. */
  private grove(r: Rect): void {
    const { rng } = this;
    this.fence(r, rng.chance(0.6) ? 1.1 : 0);
    const kind = rng.chance(0.55) ? 'palm' : 'tree';
    const step = kind === 'palm' ? 5.2 : 4.6;
    for (let x = r.x0 + 2.4; x < r.x1 - 1.6; x += step) for (let z = r.z0 + 2.4; z < r.z1 - 1.6; z += step) if (rng.chance(0.82)) this.prop(kind, x + rng.range(-0.5, 0.5), z + rng.range(-0.5, 0.5), 0, { pad: 0.6 });
    this.prop('tank', r.x0 + 1.6, r.z1 - 1.6);
  }

  private collapsed(r: Rect): void {
    const { rng } = this;
    for (let i = 0; i < 8; i++) this.prop('rubble', rng.range(r.x0 + 1.9, r.x1 - 1.9), rng.range(r.z0 + 1.7, r.z1 - 1.7), rng.chance(0.5) ? 1 : 0, { pad: -0.4 });
    const T = 0.3;
    this.yardWalls.push({ x0: r.x0, z0: r.z0, x1: r.x0 + (r.x1 - r.x0) * 0.55, z1: r.z0 + T, y0: 0, y1: 2.4 });
    this.yardWalls.push({ x0: r.x0, z0: r.z0 + T, x1: r.x0 + T, z1: r.z0 + (r.z1 - r.z0) * 0.45, y0: 0, y1: 1.7 });
    this.prop('wreck', rng.range(r.x0 + 3, r.x1 - 3), r.z1 - 2.6, 1);
  }

  private ruin(r: Rect): void {
    const { rng } = this;
    const w = Math.min(r.x1 - r.x0 - 3, rng.range(9.5, 13));
    const d = Math.min(r.z1 - r.z0 - 3, rng.range(9, 12));
    const x = rng.range(r.x0 + 1.5, r.x1 - 1.5 - w);
    const z = rng.range(r.z0 + 1.5, r.z1 - 1.5 - d);
    this.shell(x, z, x + w, z + d);
    for (let i = 0; i < 4; i++) this.prop('rubble', rng.range(r.x0 + 1.7, r.x1 - 1.7), rng.range(r.z0 + 1.5, r.z1 - 1.5), rng.chance(0.5) ? 1 : 0, { pad: 0.1 });
    this.yardThings(r);
  }

  /** Balconies on the upper floors, only where nothing stands close to the facade. */
  balconies(b: Building): void {
    const { rng } = this;
    const D = 1.15;
    for (const s of SIDES) {
      const [nx, nz] = OUT[s];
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
        if (!rng.chance(0.4)) continue;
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

  /** Outside staircase to the roof where one side has room for it. */
  stairs(b: Building): boolean {
    const steps = Math.ceil(b.h / STEP_RISE);
    const run = steps * STEP_RUN;
    const cand: Stairs[] = [];
    if (b.z1 - b.z0 >= run + 1.6) {
      const z = b.z0 + (b.z1 - b.z0 - run) / 2;
      cand.push({ x0: b.x0 - STAIR_W, x1: b.x0, z0: z, z1: z + run, axis: 'z', dir: 1, steps }, { x0: b.x1, x1: b.x1 + STAIR_W, z0: z, z1: z + run, axis: 'z', dir: -1, steps });
    }
    if (b.x1 - b.x0 >= run + 1.6) {
      const x = b.x0 + (b.x1 - b.x0 - run) / 2;
      cand.push({ z0: b.z0 - STAIR_W, z1: b.z0, x0: x, x1: x + run, axis: 'x', dir: 1, steps }, { z0: b.z1, z1: b.z1 + STAIR_W, x0: x, x1: x + run, axis: 'x', dir: -1, steps });
    }
    const first = this.rng.int(0, 3);
    for (let i = 0; i < cand.length; i++) {
      const s = cand[(i + first) % cand.length]!;
      const free = { x0: s.x0 - 1.1, z0: s.z0 - 1.1, x1: s.x1 + 1.1, z1: s.z1 + 1.1 };
      if (this.buildings.some((o) => o !== b && (overlaps(free, o) || (o.stairs !== null && overlaps(free, o.stairs))))) continue;
      if (this.keepOut.some((q) => overlaps(free, q)) || this.yardWalls.some((w) => overlaps(free, w)) || STREETS.some((q) => q.kind === 'asphalt' && overlaps(s, q))) continue;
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

export function propBoxes(p: Prop): Box[] {
  const [w, h, d] = PROP_SIZE[p.k];
  const hx = (p.r ? d : w) / 2;
  const hz = (p.r ? w : d) / 2;
  if (p.k === 'tower') {
    // Four legs, the tank stands high above.
    const L = 0.16;
    const out: Box[] = [{ x0: p.x - 1.6, x1: p.x + 1.6, z0: p.z - 1.6, z1: p.z + 1.6, y0: 9.6, y1: h }];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) out.push({ x0: p.x + sx * (hx - L) - L, x1: p.x + sx * (hx - L) + L, z0: p.z + sz * (hz - L) - L, z1: p.z + sz * (hz - L) + L, y0: 0, y1: 9.6 });
    return out;
  }
  return [{ x0: p.x - hx, x1: p.x + hx, y0: p.y, y1: p.y + h, z0: p.z - hz, z1: p.z + hz }];
}

/** A box in the axes of a vehicle at its place in the world. r: quarter turns to the left. */
export function turned([x0, x1, y0, y1, z0, z1]: CarBox, x: number, y: number, z: number, r: 0 | 1 | 2 | 3): Box {
  const [c, s] = ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const)[r];
  const ax = x + x0 * c + z0 * s;
  const bx = x + x1 * c + z1 * s;
  const az = z - x0 * s + z0 * c;
  const bz = z - x1 * s + z1 * c;
  return { x0: Math.min(ax, bx), x1: Math.max(ax, bx), y0: y + y0, y1: y + y1, z0: Math.min(az, bz), z1: Math.max(az, bz) };
}

/** Where a vehicle fits whose middle should be at x, z: moved a little along its axis or turned round, if possible with room to open the driver's door. */
function parking(kind: VehicleKind, x: number, z: number, r: 0 | 1 | 2 | 3, slide: readonly number[], solids: readonly Box[]): { x: number; z: number; r: 0 | 1 | 2 | 3 } | null {
  const { front, back, side } = SHAPES[kind];
  const near = solids.filter((b) => b.x0 < x + 6 && b.x1 > x - 6 && b.z0 < z + 6 && b.z1 > z - 6 && b.y0 < 1.9 && b.y1 > 0.3);
  const free = (q: Box): boolean => !near.some((b) => overlaps(b, q));
  let best: { x: number; z: number; r: 0 | 1 | 2 | 3 } | null = null;
  let most = 0;
  for (const s of slide)
    for (const turn of [0, 2]) {
      const q = ((r + turn) % 4) as 0 | 1 | 2 | 3;
      // The origin lies between the axles, not in the middle of the body.
      const mid = turned([0, 0, 0, 0, (front + back) / 2, (front + back) / 2], 0, 0, 0, q);
      const px = x - mid.x0 + (q % 2 ? s : 0);
      const pz = z - mid.z0 + (q % 2 ? 0 : s);
      if (!free(turned([-side - 0.1, side + 0.1, 0.3, 1.8, front - 0.1, back + 0.1], px, 0, pz, q))) continue;
      const door = free(turned([-1.85, -side, 0.3, 1.8, -0.9, BESIDE_DOOR.z + 0.4], px, 0, pz, q));
      const worth = (door ? 2 : 1) - Math.abs(s) * 0.5 - (turn ? 0.1 : 0);
      if (worth <= most) continue;
      most = worth;
      best = { x: px, z: pz, r: q };
    }
  return best;
}

function build(seed: number, clutter: number): Village {
  const b = new Builder(seed, clutter);
  const { rng } = b;
  for (const [x0, z0, x1, z1] of BLOCKS) b.fill(x0, z0, x1, z1);

  const mid = (q: Rect): number => Math.max(Math.abs((q.x0 + q.x1) / 2), Math.abs((q.z0 + q.z1) / 2));
  // Stairs first, because they take away possible doors.
  let withStairs = 0;
  for (const bl of b.buildings) if (bl.kind === 'block' && bl.floors <= 2 && withStairs < 26 && rng.chance(0.42) && b.stairs(bl)) withStairs++;
  // Enterable houses, closest to the square first. Every third one hides behind a locked door, every fourth one has a weak wall.
  const houses = b.buildings.filter((q) => q.kind === 'block' && Math.min(q.x1 - q.x0, q.z1 - q.z0) > 7.4 && Math.max(q.x1 - q.x0, q.z1 - q.z0) < 19).sort((p, q) => mid(p) + (p.seed % 23) - mid(q) - (q.seed % 23) || p.id - q.id);
  let opened = 0;
  for (const h of houses) {
    if (opened >= V.enterableHouses) break;
    if (b.open(h, opened % 3 === 1 ? 'locked' : opened % 4 === 2 ? 'weak' : 'plain')) opened++;
  }
  for (const bl of b.buildings) if (bl.kind !== 'shell' && bl.floors >= 2) b.balconies(bl);

  // Roofs.
  for (const bl of b.buildings) {
    if (bl.kind === 'shell' || bl.x1 - bl.x0 < 7 || bl.z1 - bl.z0 < 7) continue;
    if (bl.floors > 1 && rng.chance(0.55)) b.prop('headhouse', (bl.x0 + bl.x1) / 2 + rng.range(-0.8, 0.8), (bl.z0 + bl.z1) / 2 + rng.range(-0.8, 0.8), 0, { y: bl.h, force: true });
    for (let i = 0, k = rng.int(0, 2); i < k; i++) b.prop('tank', bl.x0 + 1.6 + i * 1.5, bl.z0 + 1.8, 0, { y: bl.h, force: true });
    if (rng.chance(0.3)) b.prop('ac', bl.x1 - 1.7, bl.z0 + 2.2, 0, { y: bl.h, force: true });
  }

  // The square: well, tree, market stalls and fighting positions.
  const F = { force: true } as const;
  b.prop('well', -6, 5, 0, F);
  b.prop('tree', 5.5, 2.5, 0, { force: true, v: 0.05 });
  for (const [x, z, r] of [[-15, -8, 0], [-11.6, -8, 0], [-15, -3.4, 0], [14.6, 9.6, 0], [11.2, 9.6, 0]] as const) b.prop('stall', x, z, r, F);
  b.prop('tower', 15.6, -9.4, 0, F);
  for (const [x, z, r] of [[-1.5, 12.6, 0], [3.4, 12.2, 0], [13, -13.6, 0], [-17.6, 5, 1], [17.2, 1.5, 1], [-3, -11.8, 0]] as const) b.prop('sandbags', x, z, r, F);
  for (const [x, z, r] of [[7.4, -4.2, 0], [0.4, -4.6, 1], [-10.5, 11.6, 1], [9.6, 14, 0]] as const) b.prop('barrier', x, z, r, F);
  b.prop('van', -10.6, 1.6, 0, F);
  b.prop('wreck', 8.6, -9.5, 1, F);
  for (const [x, z] of [[-5.2, -13.2], [-4, -12.9], [18, 12.6]] as const) b.prop('crate', x, z, 0, F);

  // Entrances: concrete walls and sandbags leave a gap of about four metres.
  const G = CORE_HALF - 7;
  for (const [c, s, axis] of [[GATES.south, 1, 'z'], [GATES.north, -1, 'z'], [GATES.east, 1, 'x'], [GATES.west, -1, 'x']] as const) {
    const at = (k: PropKind, along: number, across: number, turned: boolean): void => {
      const r = (axis === 'x') !== turned ? 1 : 0;
      if (axis === 'z') b.prop(k, c + across, s * along, r, F);
      else b.prop(k, s * along, c + across, r, F);
    };
    for (const k of [-6.4, -4.85, -3.3]) at('twall', G, k, false);
    for (const k of [3.3, 4.85, 6.4]) at('twall', G - 6, k, false);
    at('sandbags', G - 3.4, -4.4, false);
    at('sandbags', G - 9.6, 4.2, false);
    at('barrier', G - 5.4, 0.2, false);
    at('barrier', G - 12, -2.2, false);
    at('hesco', G - 0.4, 5.6, false);
    at('hesco', G - 0.4, 6.9, false);
    at('tires', G - 8.2, -5.6, false);
  }

  // Streets: parked vehicles, wrecks, rubble, bins and power poles.
  for (const q of STREETS) {
    const long = q.z1 - q.z0 > q.x1 - q.x0;
    const [a0, a1, c, w] = long ? [q.z0, q.z1, (q.x0 + q.x1) / 2, q.x1 - q.x0] : [q.x0, q.x1, (q.z0 + q.z1) / 2, q.z1 - q.z0];
    const at = (k: PropKind, a: number, o: number, r: 0 | 1, pad?: number): void => {
      b.prop(k, long ? c + o : a, long ? a : c + o, r, pad === undefined ? {} : { pad });
    };
    const lo = Math.abs(a0) > EDGE - 1 ? a0 + (a0 < 0 ? 20 : 0) : a0 + 3;
    const hi = Math.abs(a1) > EDGE - 1 ? a1 - (a1 > 0 ? 20 : 0) : a1 - 3;
    for (let a = lo; a < hi; a += rng.range(8, 17)) {
      const side = rng.chance(0.5) ? 1 : -1;
      const k = rng.pick(['car', 'wreck', 'van', 'dumpster', 'tires', 'barrier', 'utility', 'car', 'rubble', 'barrel'] as const);
      const size = PROP_SIZE[k];
      const wide = size[2] > size[0];
      at(k, a, side * (w / 2 - Math.min(size[0], size[2]) / 2 - 0.3), long === wide ? 0 : 1);
    }
    if (q.kind === 'asphalt') for (let a = lo + 6; a < hi; a += 27) at('pole', a, w / 2 + 0.35, long ? 0 : 1, -0.2);
  }
  for (const [x, z] of [[6.6, 36], [-7, 74], [7, 92], [5.2, -40], [21, -58], [21, -96], [44, -6], [92, 6.4], [-46, 1.8], [-90, 14]] as const) b.prop('sandbags', x, z, 0);
  // Loose trees, rocks and rubble around the houses.
  for (let i = 0; i < 70; i++) {
    const e = rng.range(CORE_HALF - 11, CORE_HALF - 2);
    const t = rng.range(-CORE_HALF + 3, CORE_HALF - 3);
    const [x, z] = [[t, e], [t, -e], [e, t], [-e, t]][rng.int(0, 3)] as [number, number];
    if (Math.abs(x) < 24 || Math.abs(z) < 20) continue;
    b.prop(rng.pick(['palm', 'tree', 'boulder', 'rubble', 'boulder', 'tires', 'wreck'] as const), x, z, rng.chance(0.5) ? 1 : 0, { pad: 0.8 });
  }

  // Solids. The first ones belong to the panels that can be breached.
  const breaches: Breach[] = [];
  const boxes: Box[] = [];
  const mats: number[] = [];
  const add = (mat: number, ...list: Box[]): void => {
    for (const q of list) {
      boxes.push(q);
      mats.push(mat);
    }
  };
  const addBreach = (kind: Breach['kind'], q: Box, nx: number, nz: number): void => {
    breaches.push({ id: breaches.length, kind, box: { x0: q.x0, y0: q.y0, z0: q.z0, x1: q.x1, y1: q.y1, z1: q.z1 }, nx, nz, solid: boxes.length });
    add(kind === 'DOOR' ? MAT.METAL : MAT.STONE, breaches[breaches.length - 1]!.box);
  };
  for (const bl of b.buildings) for (const o of bl.openings) if (o.kind === 'locked' || o.kind === 'weak') addBreach(o.kind === 'locked' ? 'DOOR' : 'WALL', o, o.nx, o.nz);
  for (const w of b.weakYard) addBreach('WALL', w.box, w.nx, w.nz);
  for (const bl of b.buildings) {
    if (bl.kind === 'shell') {
      add(MAT.PLASTER, ...bl.walls);
      continue;
    }
    const open = bl.kind === 'open';
    if (open) add(MAT.PLASTER, ...bl.walls);
    // The ceiling of an enterable floor is the bottom of the solid part.
    add(MAT.PLASTER, { x0: bl.x0, z0: bl.z0, x1: bl.x1, z1: bl.z1, y0: open ? FLOOR_H - 0.12 : 0, y1: bl.h }, ...parapetBoxes(bl), ...bl.balconies);
    if (bl.stairs) add(MAT.STONE, ...stairBoxes(bl.stairs));
  }
  add(MAT.PLASTER, ...b.yardWalls);
  const plain = boxes.length;
  // Simple cars and vans are still in the baked map, but no longer drawn or solid: real vehicles stand in their places, see below.
  const old = b.props.filter((q) => q.k === 'car' || q.k === 'van');
  for (const q of b.props) if (!old.includes(q)) add(PROP_MAT[q.k] ?? MAT.STONE, ...propBoxes(q));

  // Sand collects in corners that catch the wind and along some walls, never in front of an opening.
  const mounds: Mound[] = [];
  const doors: Rect[] = [...b.buildings.flatMap((q) => q.openings.filter((o) => o.door)), ...b.weakYard.map((q) => q.box)];
  const mound = (m: Mound): void => {
    const f = { x0: m.x - m.rx * 0.8, x1: m.x + m.rx * 0.8, z0: m.z - m.rz * 0.8, z1: m.z + m.rz * 0.8 };
    if (doors.some((d) => overlaps(f, d, 0.7)) || b.buildings.some((q) => (q.kind !== 'block' && overlaps(f, q)) || (q.stairs && overlaps(f, q.stairs, 0.2)))) return;
    if (Math.abs(m.x) + m.rx > CORE_HALF || Math.abs(m.z) + m.rz > CORE_HALF) return;
    mounds.push(m);
  };
  const walls: Rect[] = [...b.buildings, ...b.yardWalls.filter((w) => Math.max(w.x1 - w.x0, w.z1 - w.z0) > 2.4)];
  for (const w of walls) {
    const lx = w.x1 - w.x0;
    const lz = w.z1 - w.z0;
    if (rng.chance(0.3) && lz > 2.4) mound({ x: w.x0 - 0.1, z: rng.range(w.z0 + 0.6, w.z1 - 0.6), rx: rng.range(1.3, 2.4), rz: rng.range(1.8, 4.6), h: rng.range(0.22, 0.6) });
    if (rng.chance(0.22) && lx > 2.4) mound({ x: rng.range(w.x0 + 0.6, w.x1 - 0.6), z: w.z0 - 0.1, rx: rng.range(1.8, 4.2), rz: rng.range(1.1, 2), h: rng.range(0.18, 0.45) });
    if (rng.chance(0.13) && lz > 2.4) mound({ x: w.x1 + 0.1, z: rng.range(w.z0 + 0.6, w.z1 - 0.6), rx: rng.range(1, 1.7), rz: rng.range(1.6, 3.2), h: rng.range(0.15, 0.35) });
  }
  // Tongues of sand that reach into the streets from the open side.
  for (const q of STREETS) {
    const long = q.z1 - q.z0 > q.x1 - q.x0;
    const [a0, a1, c, w] = long ? [q.z0, q.z1, (q.x0 + q.x1) / 2, q.x1 - q.x0] : [q.x0, q.x1, (q.z0 + q.z1) / 2, q.z1 - q.z0];
    for (let a = a0 + 4; a < a1 - 4; a += rng.range(9, 19)) {
      const o = (rng.chance(0.5) ? 1 : -1) * (w / 2 - rng.range(0.2, 1));
      const ra = rng.range(2.2, 5.5);
      const rc = rng.range(1.2, 2.3);
      mound(long ? { x: c + o, z: a, rx: rc, rz: ra, h: rng.range(0.12, 0.34) } : { x: a, z: c + o, rx: ra, rz: rc, h: rng.range(0.12, 0.34) });
    }
  }

  const terrain = new Terrain(mounds);
  const outside = outskirts(seed, terrain);
  add(MAT.STONE, ...outside.boxes);
  outside.mats.forEach((q, i) => (mats[mats.length - outside.mats.length + i] = q));
  const vehicles: Vehicle[] = [];
  const park = (kind: VehicleKind, x: number, z: number, r: 0 | 1 | 2 | 3, look: number, slide: readonly number[]): void => {
    const place = parking(kind, x, z, r, slide, boxes);
    if (!place) return;
    const { wheel, engine, body } = SHAPES[kind];
    const at = (q: CarBox): Box => turned(q, place.x, y, place.z, place.r);
    let y = 0;
    for (const wx of [-wheel.x, wheel.x]) for (const wz of [wheel.front, wheel.rear]) {
      const q = turned([wx, wx, 0, 0, wz, wz], place.x, 0, place.z, place.r);
      y += terrain.at(q.x0, q.z0) / 4;
    }
    const first = boxes.length;
    add(MAT.METAL, at(engine), ...body.map(at));
    vehicles.push({ id: vehicles.length, kind, x: place.x, y, z: place.z, r: place.r, look, engine: first, body: body.map((_, i) => first + 1 + i) });
  };
  park('PICKUP', START_CAR.x, START_CAR.z, START_CAR.r, START_CAR.look, [0]);
  for (const q of old) park('PICKUP', q.x, q.z, (q.r + (q.v > 0.5 ? 2 : 0)) as 0 | 1 | 2 | 3, q.v, [0, 0.25, -0.25, 0.5, -0.5]);
  const coll = new CollisionWorld(boxes, MAP_HALF, terrain);
  const nav = NavGrid.fromBoxes(boxes, CORE_HALF + 25, 0.5, 0.42);

  // Watch points along the main roads, used to rate rooftops, corners and windows.
  const watch: [number, number][] = [];
  for (let z = 112; z > 16; z -= 9) watch.push([GATES.south, z]);
  for (let z = -112; z < -14; z += 11) watch.push([GATES.north, z]);
  for (let x = -112; x < -20; x += 11) watch.push([x, GATES.west]);
  for (let x = 28; x < 118; x += 11) watch.push([x, GATES.east]);
  for (const x of [-12, 0, 12]) for (const z of [-9, 9]) watch.push([x, z]);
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
  const roofs: { p: Post; n: number }[] = [];
  const windows: { p: Post; n: number }[] = [];
  for (const bl of b.buildings) {
    if (bl.kind === 'open')
      for (const o of bl.openings) {
        if (o.kind !== 'window' || (!o.nx && !o.nz)) continue;
        const x = (o.x0 + o.x1) / 2 - o.nx * 0.75;
        const z = (o.z0 + o.z1) / 2 - o.nz * 0.75;
        if (coll.blocked(x, 0.05, z, 0.33, 1.7)) continue;
        const r = rate(x, 1.5, z);
        if (r.n >= 1) windows.push({ p: { x, y: 0, z, yaw: facing(o.nx, o.nz) }, n: r.n });
      }
    if (bl.kind === 'shell' || !bl.stairs || bl.x1 - bl.x0 < 5 || bl.z1 - bl.z0 < 5) continue;
    const mx = (bl.x0 + bl.x1) / 2;
    const mz = (bl.z0 + bl.z1) / 2;
    for (const [x, z] of [[mx, bl.z1 - 0.85], [bl.x0 + 0.85, mz], [bl.x1 - 0.85, mz], [mx, bl.z0 + 0.85]] as const) {
      if (coll.blocked(x, bl.h + 0.05, z, 0.35, 1.7)) continue;
      const r = rate(x, bl.h + 1.55, z);
      if (r.n >= 2) roofs.push({ p: { x, y: bl.h, z, yaw: facing(r.dx, r.dz) }, n: r.n });
    }
  }
  const spots: { p: Post; n: number }[] = [];
  for (let i = 0; i < nav.n * nav.n; i += 3) {
    if (nav.comp[i] !== nav.mainComp || !nav.cover[i]) continue;
    const x = nav.px(i);
    const z = nav.pz(i);
    if (Math.abs(x) > 104 || Math.abs(z) > 104 || (Math.floor(x) + Math.floor(z)) % 3 !== 0) continue;
    if (STREETS.some((q) => q.kind === 'asphalt' && x > q.x0 + 2 && x < q.x1 - 2 && z > q.z0 + 2 && z < q.z1 - 2)) continue;
    const r = rate(x, 1.4, z);
    if (r.n >= 3) spots.push({ p: { x, y: 0, z, yaw: facing(r.dx, r.dz) }, n: r.n });
  }
  return {
    half: CORE_HALF, buildings: b.buildings, yardWalls: b.yardWalls, props: b.props, streets: [...STREETS], square: SQUARE, mounds, breaches, boxes, walls: plain, mats: Uint8Array.from(mats), vehicles, panes: [], outside, terrain, coll, nav,
    // Hung last: the places above were chosen with open doorways, like the light was baked.
    doors: new Doors(b.buildings, coll),
    fleet: new Fleet(vehicles, boxes, coll),
    perches: spread(roofs, 24, 8), ambushes: spread(spots, 15, 22), windows: spread(windows, 9, 14),
  };
}

/** True when the square, the entrances and enough fighting positions can be reached on foot. */
export function isConnected(m: Village): boolean {
  const ok = (x: number, z: number, r: number): boolean => m.nav.nearest(x, z, r) >= 0;
  const G = CORE_HALF - 2;
  return ok(0, 9, 3) && ok(GATES.south, G, 3) && ok(GATES.north, -G, 3) && ok(G, GATES.east, 3) && ok(-G, GATES.west, 3) && m.perches.length >= 3 && m.ambushes.length >= 12 && m.windows.length >= 4;
}

/** Builds the village. If clutter ever blocks a route the same seed is tried again with less of it. */
export function generateVillage(seed: number = CONFIG.seed): Village {
  let v = build(seed, 1);
  for (let c = 0.7; c >= 0 && !isConnected(v); c -= 0.35) v = build(seed, c);
  return v;
}

export const isFurniture = (k: PropKind): boolean => FURNITURE.has(k);
