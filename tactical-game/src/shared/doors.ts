import type { CollisionWorld, Solid } from './collision.ts';
import type { Building } from './village.ts';

/** Clear opening of doors and breaches. */
export const DOOR_W = 1.7;
export const DOOR_H = 2.25;
/** Jamb on both sides and above, see door_frame in tools/kit.py. */
export const JAMB = 0.05;
/** One leaf of a double door: thickness, distance of the hinge from the middle of the doorway, bottom and top above the floor. */
export const LEAF = { thick: 0.045, hinge: DOOR_W / 2 - JAMB - 0.0275, low: 0.022, high: DOOR_H - JAMB - 0.008 } as const;
/** The leaf reaches a little behind its hinge and nearly to the middle of the doorway. */
const TAIL = 0.0245;
const REACH = LEAF.hinge - 0.0025;
export const LEAF_HALF = (REACH + TAIL) / 2;
/** Way from the hinge to the middle of the leaf. */
export const LEAF_MID = (REACH - TAIL) / 2;
const QUARTER = Math.PI / 2;
/** Swing of a leaf, shares of a quarter turn: how quickly it follows, and below which share and speed it falls into the lock. */
const SWING = { fast: 8.4, quiet: 3.4, latch: 0.012 } as const;
/** From this far a hand gets to a leaf, metres from the body. */
export const DOOR_REACH = 1.75;

/**
 * Two leaves in a doorway that can be walked through. They turn about hinges in the middle of the wall, so they open to both sides: away from the person who
 * opens. That is a choice for the game, a real door only opens one way. Where a wall between rooms ends right behind the doorway they only open to the outside.
 */
export interface Door {
  id: number;
  building: number;
  /** Middle of the doorway: on the floor and in the middle of the wall. */
  x: number;
  y: number;
  z: number;
  /** Direction through the wall to the outside, for walls between rooms towards the larger x or z. */
  nx: number;
  nz: number;
  /** Thickness of the wall. */
  wall: number;
  inner: boolean;
  /** The leaves have room to open towards the outside and towards the inside. */
  out: boolean;
  in: boolean;
  /** 0-1, picks the paint. */
  look: number;
  /** Share of the full swing now and one tick ago: 0 = closed, 1 = open towards the outside, -1 = towards the inside. */
  at: number;
  was: number;
  to: -1 | 0 | 1;
  v: number;
  quiet: boolean;
  /** Seen from the outside: left, right. */
  leaves: [Solid, Solid];
}

/** Place of a leaf in the axes of its doorway (x to the right seen from outside, z to the outside) and its turn to the left. side: -1 = left, 1 = right. */
export function leafAt(side: -1 | 1, at: number, out: { x: number; z: number; turn: number }): { x: number; z: number; turn: number } {
  const a = at * QUARTER;
  out.x = side * (LEAF.hinge - Math.cos(a) * LEAF_MID);
  out.z = Math.sin(a) * LEAF_MID;
  out.turn = side * a;
  return out;
}
/** Turn of a doorway to the left. */
export const doorYaw = (q: { nx: number; nz: number }): number => Math.atan2(q.nx, q.nz);

export class Doors {
  readonly list: Door[] = [];
  private readonly coll: CollisionWorld;
  private readonly bySolid = new Map<number, Door>();
  /** Doors that are on their way. */
  private readonly moving = new Set<Door>();

  constructor(buildings: readonly Building[], coll: CollisionWorld) {
    this.coll = coll;
    for (const b of buildings)
      b.openings.forEach((o, i) => {
        if (o.kind !== 'open' || !o.door) return;
        const inner = !o.nx && !o.nz;
        const alongX = inner ? o.x1 - o.x0 > o.z1 - o.z0 : o.nz !== 0;
        const leaf = (): Solid => coll.addSolid(LEAF_HALF, LEAF.thick / 2, o.y0 + LEAF.low, o.y0 + LEAF.high);
        const q: Door = {
          id: this.list.length, building: b.id, x: (o.x0 + o.x1) / 2, y: o.y0, z: (o.z0 + o.z1) / 2, nx: inner ? (alongX ? 0 : 1) : o.nx, nz: inner ? (alongX ? 1 : 0) : o.nz, wall: alongX ? o.z1 - o.z0 : o.x1 - o.x0, inner, out: true, in: true,
          look: (((b.seed >>> 3) + i * 37) % 97) / 97, at: 0, was: 0, to: 0, v: 0, quiet: false, leaves: [leaf(), leaf()],
        };
        q.out = this.room(q, 1);
        q.in = this.room(q, -1);
        this.list.push(q);
        for (const s of q.leaves) this.bySolid.set(s.id, q);
      });
    this.reset();
  }

  /** Closes every door of the village at once. */
  reset(): void {
    this.moving.clear();
    for (const q of this.list) {
      q.at = q.was = q.to = q.v = 0;
      q.quiet = false;
      for (const s of q.leaves) s.on = true;
      this.hang(q, 0);
    }
  }

  /** Door of a solid that a ray has hit. */
  of(solid: number): Door | null {
    return this.bySolid.get(solid) ?? null;
  }

  /** Nothing that stands still is in the way of the leaves. */
  private room(q: Door, way: 1 | -1): boolean {
    for (let k = 0; k <= 20; k++) {
      this.hang(q, (way * k) / 20);
      for (const s of q.leaves)
        for (let a = -1; a <= 1; a += 0.125) if (this.coll.blocked(s.x + s.c * a * s.hx, q.y, s.z - s.s * a * s.hx, 0.012, LEAF.high, false)) return false;
    }
    return true;
  }

  /** Puts the solids of both leaves where they belong at a share of the swing. */
  private hang(q: Door, at: number): void {
    const yaw = doorYaw(q);
    q.leaves.forEach((s, i) => {
      leafAt(i ? 1 : -1, at, SPOT);
      this.coll.place(s, q.x + q.nz * SPOT.x + q.nx * SPOT.z, q.z - q.nx * SPOT.x + q.nz * SPOT.z, yaw + SPOT.turn);
    });
  }

  /** Sends a door on its way: opens a closed one, away from the point x, z if there is room, and closes an open one. */
  swing(q: Door, x: number, z: number, quiet: boolean): void {
    const outside = (x - q.x) * q.nx + (z - q.z) * q.nz >= 0;
    q.to = q.to ? 0 : (outside && q.in) || !q.out ? -1 : 1;
    q.quiet = quiet;
    this.moving.add(q);
  }

  /** Something heavy leans against a leaf that stands open: it goes shut, fast. */
  shove(q: Door): void {
    q.to = 0;
    q.quiet = false;
    this.moving.add(q);
  }

  /**
   * One tick. `busy` tells whether somebody stays in the way of a leaf: it stops there and goes on when the way is free.
   * `shut` is called when a door falls into its lock.
   */
  step(dt: number, busy: (s: Solid, q: Door) => boolean, shut: (q: Door) => void): void {
    for (const q of this.moving) {
      q.was = q.at;
      // A damped spring without overshoot: the leaf starts softly and comes to rest softly.
      const w = q.quiet ? SWING.quiet : SWING.fast;
      q.v += (w * w * (q.to - q.at) - 2 * w * q.v) * dt;
      let at = Math.min(1, Math.max(-1, q.at + q.v * dt));
      const done = Math.abs(at - q.to) < SWING.latch;
      if (done) at = q.to;
      const held = (): boolean => q.leaves.some((s) => busy(s, q));
      this.hang(q, at);
      if (held()) {
        this.hang(q, q.at);
        // Only a leaf that was free before is stopped, so nobody gets locked in who already touches it.
        if (!held()) {
          q.v = 0;
          continue;
        }
        this.hang(q, at);
      }
      q.at = at;
      if (!done) continue;
      q.v = 0;
      if (q.was === q.at) {
        this.moving.delete(q);
        if (q.at === 0) shut(q);
      }
    }
  }
}
const SPOT = { x: 0, z: 0, turn: 0 };
